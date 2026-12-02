export function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}
export function whole(value, label, min = 0, max = 1000000) {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < min ||
    value > max
  )
    fail(`${label} must be an integer from ${min} to ${max}`);
  return value;
}
export function string(value, label, max = 500, required = true) {
  if (
    typeof value !== 'string' ||
    (required && !value.trim()) ||
    value.length > max
  )
    fail(`Invalid ${label}`);
  return value.trim();
}
export function slug(value) {
  const s = string(value, 'slug', 100)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (!s) fail('Invalid slug');
  return s;
}
export function addDemand(map, id, qty) {
  map.set(String(id), (map.get(String(id)) || 0) + qty);
}
export function bundleAvailability(parts) {
  return parts.length
    ? Math.max(
        0,
        Math.min(
          ...parts.map((p) =>
            p.active === false ||
            !Number.isSafeInteger(p.quantity) ||
            p.quantity < 1 ||
            !Number.isSafeInteger(p.stock) ||
            p.stock < 0
              ? 0
              : Math.floor(p.stock / p.quantity)
          )
        )
      )
    : 0;
}
export function transition(from, to) {
  return (
    (from === 'PLACED' && ['CONFIRMED', 'CANCELLED'].includes(to)) ||
    (from === 'CONFIRMED' && ['DELIVERED', 'CANCELLED'].includes(to))
  );
}
export function couponDiscount(c, subtotal) {
  if (!c || subtotal < c.minimum) return 0;
  return Math.min(
    subtotal,
    c.type === 'percent' ? Math.floor((subtotal * c.value) / 100) : c.value,
    c.maximum || Infinity
  );
}

// Pure, shared checkout calculation; all prices originate from server catalog records.
export function resolveCart(rows, products, combos) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 100)
    fail('Your cart is empty or too large');
  const singles = new Map(products.map((p) => [String(p._id), p])),
    bundles = new Map(combos.map((p) => [String(p._id), p]));
  const demand = new Map(),
    items = [];
  for (const row of rows) {
    if (!row || !['single', 'combo'].includes(row.type))
      fail('Invalid cart item type');
    const qty = whole(row.quantity, 'Quantity', 1, 100),
      p = (row.type === 'combo' ? bundles : singles).get(row.id);
    if (!p) fail('A cart item is no longer available', 409);
    if (p.type === 'combo') {
      if (
        !Number.isSafeInteger(p.price) ||
        p.price <= 0 ||
        p.stock < qty ||
        !p.parts.length ||
        p.parts.some(
          (x) =>
            !x.active || !Number.isSafeInteger(x.quantity) || x.quantity < 1
        )
      )
        fail(`${p.name} has insufficient stock`, 409);
      for (const part of p.parts)
        addDemand(demand, part.variant, part.quantity * qty);
      items.push({
        id: String(p._id),
        type: 'combo',
        name: p.name,
        sku: p.sku,
        image: p.images?.[0],
        quantity: qty,
        price: p.price,
        parts: p.parts.map(
          ({ variant, name, weight, sku, quantity, price }) => ({
            variant,
            name,
            weight,
            sku,
            quantity,
            price,
          })
        ),
      });
    } else {
      const v = p.variants.find((v) => String(v._id) === row.variant);
      if (
        !v ||
        !v.active ||
        !Number.isSafeInteger(v.price) ||
        v.price <= 0 ||
        v.stock < qty
      )
        fail(`${p.name} has insufficient stock`, 409);
      addDemand(demand, v._id, qty);
      items.push({
        id: String(p._id),
        type: 'single',
        name: p.name,
        image: p.images?.[0],
        variant: String(v._id),
        sku: v.sku,
        weight: v.weight,
        quantity: qty,
        price: v.price,
      });
    }
  }
  const variants = new Map(
    products.flatMap((p) => p.variants).map((v) => [String(v._id), v])
  );
  for (const [id, qty] of demand)
    if (!variants.get(id)?.active || (variants.get(id)?.stock || 0) < qty)
      fail('Combined cart quantities exceed available stock', 409);
  const subtotal = items.reduce((n, i) => n + i.price * i.quantity, 0);
  return {
    items,
    demand: [...demand].map(([variant, quantity]) => ({ variant, quantity })),
    subtotal,
  };
}
