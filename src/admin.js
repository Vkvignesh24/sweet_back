import crypto from 'node:crypto';
import {
  Category,
  Product,
  Variant,
  Combo,
  Order,
  User,
  Content,
  InventoryLog,
  Contact,
  Review,
} from './models.js';
import { catalog, settings } from './catalog.js';
import { tx } from './config.js';
import { fail, whole, string, slug } from './domain.js';
import { publicOrder, updateStatus } from './orders.js';
const state = (s) => {
  if (!['draft', 'active', 'inactive', 'archived'].includes(s))
    fail('Invalid status');
  return s;
};
const text = (v, k, max = 3000) => string(v ?? '', k, max, false);
const bool = (v) => v === true;
const img = (v) => {
  v = text(v, 'image', 1000);
  if (
    v &&
    !/^\/(uploads|images)\/[a-zA-Z0-9._-]+$/.test(v) &&
    !/^https:\/\/[^\s]+$/.test(v)
  )
    fail('Invalid image URL');
  return v;
};
const imgs = (v) => {
  if (!Array.isArray(v) || v.length > 10) fail('Invalid images');
  return v.map(img).filter(Boolean);
};
async function categoryId(id, session) {
  if (!(await Category.exists({ _id: id }).session(session || null)))
    fail('Category not found');
  return id;
}
async function base(b, session) {
  return {
    name: string(b.name, 'name', 150),
    slug: b.slug
      ? slug(b.slug)
      : /[a-z0-9]/i.test(b.name.slice(0, 100))
        ? slug(b.name.slice(0, 100))
        : 'item-' + crypto.randomBytes(8).toString('hex'),
    category: await categoryId(b.category, session),
    description: text(b.description, 'description', 10000),
    short: text(b.short, 'short description'),
    images: imgs(b.images || []),
    status: state(b.status || 'draft'),
    featured: bool(b.featured),
    bestSeller: bool(b.bestSeller),
    newArrival: bool(b.newArrival),
  };
}
const fields = (b) =>
  Object.fromEntries(
    [
      'ingredients',
      'nutrition',
      'allergens',
      'shelfLife',
      'storage',
      'label',
    ].map((k) => [k, text(b[k], k)])
  );
export function adminRoutes(app, wrap) {
  const route = (method, path, fn) =>
    app[method]('/api/admin' + path, wrap(fn));
  route('get', '/catalog', async (req, res) =>
    res.json(await catalog(null, true))
  );
  const categorySave = async (req, res) => {
    const b = req.body,
      d = {
        name: string(b.name, 'name', 100),
        slug: slug(b.slug || b.name),
        description: text(b.description, 'description'),
        image: img(b.image),
        status: state(b.status || 'draft'),
        sort: whole(b.sort ?? 0, 'sort'),
        home: bool(b.home),
        navigation: bool(b.navigation),
      };
    const result = req.params.id
      ? await Category.findByIdAndUpdate(req.params.id, d, {
          new: true,
          runValidators: true,
        })
      : await Category.create(d);
    if (!result) fail('Category not found', 404);
    res.json(result);
  };
  route('post', '/categories', categorySave);
  route('put', '/categories/:id', categorySave);
  const productSave = async (req, res) => {
    const b = req.body;
    if (!Array.isArray(b.variants) || b.variants.length > 50)
      fail('Invalid variants');
    const product = await tx(async (session) => {
      const previous =
        req.params.id &&
        (await Product.findById(req.params.id).session(session).lean());
      if (req.params.id && !previous) fail('Product not found', 404);
      const merged = { status: 'active', ...previous, ...b };
      const data = { ...(await base(merged, session)), ...fields(merged) };
      if (
        data.status === 'active' &&
        (!previous || String(previous.category) !== String(b.category)) &&
        !(await Category.exists({
          _id: data.category,
          status: 'active',
        }).session(session))
      )
        fail('Choose an active category');

      let p = req.params.id
        ? await Product.findByIdAndUpdate(req.params.id, data, {
            session,
            new: true,
            runValidators: true,
          })
        : (await Product.create([data], { session }))[0];
      if (!p) fail('Product not found', 404);
      const existing = await Variant.find({ product: p._id }).session(session);
      const seen = new Set();
      for (const row of b.variants) {
        const price = whole(row.price, 'price', 1, 100000000),
          regular = whole(
            row.regular ?? price,
            'regular price',
            price,
            100000000
          );
        const v = {
          sku: string(
            row.sku ||
              `${p.slug.slice(0, 45).toUpperCase()}-${crypto.randomBytes(5).toString('hex').toUpperCase()}`,
            'SKU',
            80
          ),
          weight: string(row.weight, 'weight', 80),
          price,
          regular,
          threshold: whole(row.threshold ?? 5, 'threshold'),
          active: row.active !== false,
        };
        if (row._id) {
          if (
            seen.has(row._id) ||
            !existing.some((x) => String(x._id) === row._id)
          )
            fail('Invalid variant');
          seen.add(row._id);
          const filter = { _id: row._id, product: p._id };
          if (row.expectedStock !== undefined) {
            filter.stock = whole(row.expectedStock, 'previous stock');
            v.stock = whole(row.stock, 'stock');
          }
          const result = await Variant.updateOne(
            filter,
            { $set: v },
            { session }
          );
          if (!result.matchedCount)
            fail(
              'Stock changed. Reload the product before editing the quantity.',
              409
            );
          if (v.stock !== undefined && v.stock !== filter.stock)
            await InventoryLog.create(
              [
                {
                  variant: row._id,
                  delta: v.stock - filter.stock,
                  reason: 'Product stock update',
                  actor: req.user._id,
                },
              ],
              { session }
            );
        } else {
          const stock = whole(row.stock ?? 0, 'stock');
          const [created] = await Variant.create(
            [{ ...v, stock, product: p._id }],
            { session }
          );
          if (stock)
            await InventoryLog.create(
              [
                {
                  variant: created._id,
                  delta: stock,
                  reason: 'Initial inventory',
                  actor: req.user._id,
                },
              ],
              { session }
            );
        }
      }
      for (const v of existing)
        if (!seen.has(String(v._id)))
          fail('Existing variants cannot be removed. Disable them instead.');
      return p;
    });
    res.json(product);
  };
  route('post', '/products', productSave);
  route('put', '/products/:id', productSave);
  const comboSave = async (req, res) => {
    const b = req.body;
    const combo = await tx(async (session) => {
      const data = await base(b, session);
      if (!Array.isArray(b.parts) || b.parts.length < 2 || b.parts.length > 50)
        fail('Select at least two variants');
      const seen = new Set(),
        parts = [];
      let comparison = 0;
      for (const row of b.parts) {
        const id = string(row.variant, 'variant', 30);
        if (seen.has(id)) fail('Duplicate combo variant');
        seen.add(id);
        const v = await Variant.findById(id).session(session);
        if (!v || !v.active || v.price <= 0)
          fail('Choose a priced, active variant');
        const quantity = whole(row.quantity, 'quantity', 1, 100);
        comparison += v.price * quantity;
        parts.push({ variant: id, quantity });
      }
      const price = whole(b.price, 'combo price', 1, 100000000);
      if (price > comparison)
        fail('Combo price cannot exceed current component total');
      const parseDate = (v) => {
        if (!v) return null;
        const d = new Date(v);
        if (!Number.isFinite(+d)) fail('Invalid offer date');
        return d;
      };
      const start = parseDate(b.start),
        end = parseDate(b.end);
      if (start && end && start >= end) fail('Offer end must follow start');
      const value = {
        ...data,
        sku: string(
          b.sku ||
            'BN-COMBO-' + crypto.randomBytes(6).toString('hex').toUpperCase(),
          'SKU',
          80
        ),
        price,
        parts,
        start,
        end,
      };
      const result = req.params.id
        ? await Combo.findByIdAndUpdate(req.params.id, value, {
            session,
            new: true,
            runValidators: true,
          })
        : (await Combo.create([value], { session }))[0];
      if (!result) fail('Combo not found', 404);
      return result;
    });
    res.json(combo);
  };
  route('post', '/combos', comboSave);
  route('put', '/combos/:id', comboSave);
  route('post', '/inventory/:id', async (req, res) => {
    const delta =
      whole(Math.abs(req.body.delta), 'stock change', 1) *
      Math.sign(req.body.delta);
    const reason = string(req.body.reason, 'reason', 300);
    res.json(
      await tx(async (session) => {
        const v = await Variant.findOneAndUpdate(
          { _id: req.params.id, stock: { $gte: Math.max(0, -delta) } },
          { $inc: { stock: delta } },
          { session, new: true }
        );
        if (!v) fail('Insufficient stock or invalid variant');
        await InventoryLog.create(
          [{ variant: v._id, delta, reason, actor: req.user._id }],
          { session }
        );
        return v;
      })
    );
  });
  route('get', '/inventory-logs', async (req, res) =>
    res.json(
      await InventoryLog.find().sort({ createdAt: -1 }).limit(500).lean()
    )
  );
  route('get', '/orders', async (req, res) =>
    res.json(
      (await Order.find().sort({ createdAt: -1 }).lean()).map(publicOrder)
    )
  );
  route('patch', '/orders/:id/status', async (req, res) =>
    res.json(
      await updateStatus(
        req.params.id,
        req.body.status,
        req.body.reason,
        req.user._id
      )
    )
  );
  route('patch', '/orders/:id/payment', async (req, res) => {
    if (!['PAID', 'UNPAID'].includes(req.body.status))
      fail('Invalid payment status');
    const o = await Order.findOneAndUpdate(
      { _id: req.params.id, status: { $ne: 'CANCELLED' } },
      {
        $set: { paymentStatus: req.body.status },
        $push: {
          history: {
            paymentStatus: req.body.status,
            actor: req.user._id,
            at: new Date(),
          },
        },
      },
      { new: true }
    );
    if (!o) fail('Order unavailable', 404);
    res.json(publicOrder(o));
  });
  route('get', '/customers', async (req, res) =>
    res.json(
      await User.find({ role: 'customer' })
        .select('name email createdAt')
        .lean()
    )
  );
  route('get', '/contacts', async (req, res) =>
    res.json(await Contact.find().sort({ createdAt: -1 }).lean())
  );
  route('get', '/reviews', async (req, res) =>
    res.json(await Review.find().sort({ createdAt: -1 }).lean())
  );
  route('patch', '/reviews/:id', async (req, res) => {
    const r = await Review.findByIdAndUpdate(
      req.params.id,
      { approved: bool(req.body.approved) },
      { new: true }
    );
    if (!r) fail('Review not found', 404);
    res.json(r);
  });
  route('get', '/settings', async (req, res) => res.json(await settings()));
  route('put', '/settings', async (req, res) => {
    const b = req.body,
      d = {};
    for (const k of [
      'announcement',
      'heroTitle',
      'heroText',
      'storyTitle',
      'storyText',
      'email',
      'phone',
      'whatsapp',
      'address',
    ])
      d[k] = text(b[k], k, 10000);
    d.heroImage = img(b.heroImage);
    d.storyImage = img(b.storyImage);
    d.shipping = whole(b.shipping || 0, 'shipping', 0, 10000000);
    d.freeShipping = whole(b.freeShipping || 0, 'free shipping', 0, 10000000);
    d.policies = {};
    for (const k of [
      'privacy',
      'terms',
      'shipping',
      'returns',
      'refunds',
      'cancellation',
      'food',
      'cookies',
    ])
      d.policies[k] = text(b.policies?.[k], k, 30000);
    d.faq = Array.isArray(b.faq)
      ? b.faq.slice(0, 30).map((x) => ({
          question: string(x.question, 'question', 300),
          answer: string(x.answer, 'answer', 3000),
        }))
      : [];
    await Content.findOneAndUpdate(
      { key: 'store' },
      { $set: { value: d } },
      { upsert: true }
    );
    res.json(d);
  });
  route('get', '/dashboard', async (req, res) => {
    const c = await catalog(null, true),
      orders = await Order.find().sort({ createdAt: -1 }).lean();
    const count = (s) => orders.filter((o) => o.status === s).length;
    const active = orders.filter((o) => o.status !== 'CANCELLED');
    res.json({
      revenue: active
        .filter((o) => o.paymentStatus === 'PAID')
        .reduce((s, o) => s + o.total, 0),
      orderValue: active.reduce((s, o) => s + o.total, 0),
      total: orders.length,
      placed: count('PLACED'),
      confirmed: count('CONFIRMED'),
      delivered: count('DELIVERED'),
      cancelled: count('CANCELLED'),
      products: c.products.length,
      combos: c.combos.length,
      categories: c.categories.length,
      customers: await User.countDocuments({ role: 'customer' }),
      low: c.products.flatMap((p) =>
        p.variants
          .filter((v) => v.active && v.stock <= v.threshold)
          .map((v) => ({ ...v, name: p.name }))
      ),
      recent: orders.slice(0, 8).map(publicOrder),
    });
  });
}
