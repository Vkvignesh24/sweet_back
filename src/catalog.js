import { Category, Product, Variant, Combo, Content } from './models.js';
import { bundleAvailability } from './domain.js';
export const defaults = {
  announcement: 'Traditional taste. Everyday goodness.',
  heroTitle: 'Traditional taste. Everyday goodness.',
  heroText:
    'Explore traditional flour mixes, millet laddus, ready-mix podis and homemade masalas.',
  heroImage: '/images/hero.webp',
  storyTitle: 'The Barathi Nutrition promise',
  storyText:
    'From flour mixes for the morning to podis for a bowl of hot rice, our Madurai pantry brings familiar South Indian flavours to everyday meals.',
  storyImage: '/images/story.webp',
  email: '',
  phone: '95665 98142',
  whatsapp: '',
  address:
    'M4/149, TNHB Sector-6, Vaigai 1st Street, Koodalputhur, Madurai – 625 017.',
  shipping: 0,
  freeShipping: 0,
  policies: {},
  faq: [
    {
      question: 'Can I buy products and combos together?',
      answer: 'Yes. Add both to your cart and place one order.',
    },
    {
      question: 'How do I check my order?',
      answer:
        'Your account or private guest order link shows whether it is placed, confirmed or delivered.',
    },
  ],
};
export async function settings(session) {
  const row = await Content.findOne({ key: 'store' })
    .session(session || null)
    .lean();
  return { ...defaults, ...row?.value };
}
export async function catalog(session, admin = false) {
  const get = (M) =>
    M.find(admin ? {} : M === Variant ? { active: true } : { status: 'active' })
      .session(session || null)
      .lean(); // sequential reads safe inside transactions
  const [categories, products, variants, combos] = session
    ? [
        await get(Category),
        await get(Product),
        await get(Variant),
        await get(Combo),
      ]
    : await Promise.all([
        get(Category),
        get(Product),
        get(Variant),
        get(Combo),
      ]);
  const cats = new Map(categories.map((c) => [String(c._id), c]));
  const active = (p) =>
    p.status === 'active' && cats.get(String(p.category))?.status === 'active';
  const pm = new Map(products.map((p) => [String(p._id), p]));
  const vm = new Map(variants.map((v) => [String(v._id), v]));
  const grouped = new Map();
  for (const v of variants) {
    const k = String(v.product);
    if (!grouped.has(k)) grouped.set(k, []);
    grouped.get(k).push(v);
  }
  const publicImages = (p) => {
    const imgs = p.images || [];
    return admin
      ? imgs
      : imgs.filter(
          (im) =>
            !/^\/images\/(homemade|combo)\.webp$/.test(im) &&
            !/^\/images\/(instant-flour-mix|laddus|ready-mix-podi|homemade-masala|combo-packs)\.svg$/.test(
              im
            )
        );
  };
  const singles = products
    .filter((p) => admin || active(p))
    .map((p) => {
      const vs = (grouped.get(String(p._id)) || []).filter(
        (v) => admin || v.active
      );
      return {
        ...p,
        images: publicImages(p),
        type: 'single',
        categoryName: cats.get(String(p.category))?.name,
        variants: vs,
        price:
          (
            vs.find((v) => v.active && v.price > 0 && v.stock > 0) ||
            vs.find((v) => v.active && v.price > 0) ||
            vs[0]
          )?.price || 0,
        stock: vs.reduce(
          (n, v) => n + (v.active && v.price > 0 ? v.stock : 0),
          0
        ),
      };
    });
  const now = Date.now();
  const bundles = combos
    .filter(
      (c) =>
        admin ||
        (active(c) &&
          (!c.start || +new Date(c.start) <= now) &&
          (!c.end || +new Date(c.end) > now))
    )
    .map((c) => {
      const parts = c.parts.map((p) => {
        const v = vm.get(String(p.variant)),
          product = v && pm.get(String(v.product));
        return {
          variant: String(p.variant),
          quantity: p.quantity,
          name: product?.name || 'Unavailable product',
          image: product ? publicImages(product)[0] : undefined,
          allergens: product?.allergens,
          weight: v?.weight,
          sku: v?.sku,
          price: v?.price || 0,
          stock: v?.price > 0 ? v.stock || 0 : 0,
          active: !!(v?.active && v.price > 0 && product && active(product)),
        };
      });
      const comparison = parts.reduce((s, p) => s + p.price * p.quantity, 0);
      return {
        ...c,
        images: publicImages(c),
        type: 'combo',
        categoryName: cats.get(String(c.category))?.name,
        parts,
        comparison,
        pricingWarning: c.price > comparison,
        stock: bundleAvailability(parts),
        savings: Math.max(0, comparison - c.price),
      };
    });
  return {
    categories: categories
      .filter((c) => admin || c.status === 'active')
      .sort((a, b) => a.sort - b.sort),
    products: singles,
    combos: bundles,
  };
}
