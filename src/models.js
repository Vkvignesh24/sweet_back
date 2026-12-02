import mongoose from 'mongoose';
const { Schema, model } = mongoose,
  O = Schema.Types.ObjectId;
const opts = { timestamps: true };
const make = (name, fields, indexes = []) => {
  const s = new Schema(fields, opts);
  for (const [keys, options] of indexes) s.index(keys, options);
  return model(name, s);
};
const status = {
  type: String,
  enum: ['draft', 'active', 'inactive', 'archived'],
  default: 'draft',
};
const ref = (name) => ({ type: O, ref: name, required: true });
export const User = make('User', {
  name: String,
  email: { type: String, unique: true, required: true },
  password: { type: String, select: false },
  role: { type: String, enum: ['customer', 'admin'], default: 'customer' },
  sessionVersion: { type: Number, default: 0 },
  createdBy: { type: O, ref: 'User' },
  resetHash: String,
  resetExpires: Date,
  addresses: [Schema.Types.Mixed],
  wishlist: [String],
  cart: [Schema.Types.Mixed],
});
export const Category = make('Category', {
  name: String,
  slug: { type: String, unique: true },
  description: String,
  image: String,
  status,
  sort: { type: Number, default: 0 },
  home: { type: Boolean, default: true },
  navigation: { type: Boolean, default: true },
});
export const Product = make('Product', {
  name: String,
  slug: { type: String, unique: true },
  category: ref('Category'),
  description: String,
  short: String,
  images: [String],
  ingredients: String,
  nutrition: String,
  allergens: String,
  shelfLife: String,
  storage: String,
  label: String,
  status,
  featured: Boolean,
  bestSeller: Boolean,
  newArrival: Boolean,
});
export const Variant = make(
  'Variant',
  {
    product: ref('Product'),
    sku: { type: String, unique: true },
    weight: String,
    price: Number,
    regular: Number,
    stock: { type: Number, min: 0 },
    threshold: { type: Number, default: 5 },
    active: { type: Boolean, default: true },
  },
  [[{ product: 1, active: 1 }, {}]]
);
export const Combo = make('Combo', {
  name: String,
  slug: { type: String, unique: true },
  sku: { type: String, unique: true },
  category: ref('Category'),
  description: String,
  short: String,
  images: [String],
  price: Number,
  parts: [{ variant: ref('Variant'), quantity: Number, _id: false }],
  status,
  featured: Boolean,
  bestSeller: Boolean,
  newArrival: Boolean,
  start: Date,
  end: Date,
});
export const Order = make(
  'Order',
  {
    number: { type: String, unique: true },
    owner: { type: O, ref: 'User' },
    guestHash: String,
    scope: String,
    key: String,
    customer: Schema.Types.Mixed,
    items: [Schema.Types.Mixed],
    demand: [Schema.Types.Mixed],
    subtotal: Number,
    discount: Number,
    shipping: Number,
    total: Number,
    coupon: String,
    status: {
      type: String,
      enum: ['PLACED', 'CONFIRMED', 'DELIVERED', 'CANCELLED'],
      default: 'PLACED',
    },
    paymentStatus: {
      type: String,
      enum: ['UNPAID', 'PAID'],
      default: 'UNPAID',
    },
    paymentMethod: { type: String, default: 'COD' },
    history: [Schema.Types.Mixed],
  },
  [
    [{ scope: 1, key: 1 }, { unique: true }],
    [{ owner: 1, createdAt: -1 }, {}],
    [{ status: 1, createdAt: -1 }, {}],
  ]
);
export const Coupon = make('Coupon', {
  code: { type: String, unique: true },
  type: { type: String, enum: ['percent', 'fixed'] },
  value: Number,
  minimum: Number,
  maximum: Number,
  limit: Number,
  used: { type: Number, default: 0 },
  active: Boolean,
  start: Date,
  end: Date,
});
export const Content = make('Content', {
  key: { type: String, unique: true },
  value: Schema.Types.Mixed,
});
export const InventoryLog = make('InventoryLog', {
  variant: ref('Variant'),
  delta: Number,
  reason: String,
  actor: O,
  order: O,
});
export const Contact = make('Contact', {
  name: String,
  email: String,
  message: String,
});
export const Review = make(
  'Review',
  {
    owner: ref('User'),
    item: String,
    name: String,
    rating: Number,
    comment: String,
    approved: { type: Boolean, default: false },
  },
  [
    [{ owner: 1, item: 1 }, { unique: true }],
    [{ item: 1, approved: 1, createdAt: -1 }, {}],
  ]
);

export const AuditLog = make('AuditLog', {
  actor: ref('User'),
  action: String,
  target: O,
  details: Schema.Types.Mixed,
});
