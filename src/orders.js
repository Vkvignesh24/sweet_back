import crypto from 'node:crypto';
import { Order, Variant, Coupon, InventoryLog } from './models.js';
import { catalog, settings } from './catalog.js';
import { tx } from './config.js';
import {
  fail,
  string,
  resolveCart,
  couponDiscount,
  transition,
} from './domain.js';
export const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
export async function quote(body, session) {
  const { products, combos } = await catalog(session),
    cfg = await settings(session);
  const { items, demand, subtotal } = resolveCart(body.items, products, combos);
  let coupon = null,
    discount = 0;
  if (body.coupon) {
    const code = string(body.coupon, 'coupon', 50).toUpperCase();
    coupon = await Coupon.findOne({ code, active: true }).session(
      session || null
    );
    const now = Date.now();
    if (
      !coupon ||
      (coupon.start && +coupon.start > now) ||
      (coupon.end && +coupon.end <= now) ||
      (coupon.limit && coupon.used >= coupon.limit) ||
      subtotal < coupon.minimum
    )
      fail('Coupon is not available for this cart');
    discount = couponDiscount(coupon, subtotal);
  }
  const shipping =
    cfg.freeShipping && subtotal - discount >= cfg.freeShipping
      ? 0
      : cfg.shipping;
  return {
    items,
    demand,
    subtotal,
    discount,
    shipping,
    total: subtotal - discount + shipping,
    coupon: coupon?.code || '',
  };
}
function address(input) {
  const out = {};
  for (const f of ['name', 'phone', 'address', 'city', 'state', 'pin'])
    out[f] = string(input?.[f], f, 300);
  if (!/^\+?[0-9 ()-]{10,16}$/.test(out.phone) || !/^\d{6}$/.test(out.pin))
    fail('Enter a valid phone number and 6-digit PIN code');
  for (const f of ['email', 'instructions'])
    out[f] = string(input?.[f] || '', f, 300, false);
  return out;
}
export function publicOrder(o) {
  const { guestHash, scope, key, ...rest } = o.toObject ? o.toObject() : o;
  return rest;
}
export async function place(body, user) {
  const key = string(body.key, 'checkout key', 120),
    guest = user ? null : string(body.guestSecret, 'guest secret', 120);
  if (!user && !/^[a-f0-9-]{32,120}$/i.test(guest))
    fail('Invalid guest session');
  const scope = user ? String(user._id) : hash(guest);
  const customer = address(body.customer);
  const run = () =>
    tx(async (session) => {
      const previous = await Order.findOne({ scope, key }).session(session);
      if (previous) return previous;
      const q = await quote(body, session);
      for (const d of q.demand) {
        const updated = await Variant.updateOne(
          { _id: d.variant, active: true, stock: { $gte: d.quantity } },
          { $inc: { stock: -d.quantity } },
          { session }
        );
        if (!updated.modifiedCount)
          fail('Stock changed. Please review your cart.', 409);
      }
      if (q.coupon) {
        const c = await Coupon.findOne({ code: q.coupon }).session(session);
        if (!c || !c.active || (c.limit && c.used >= c.limit))
          fail('Coupon no longer available', 409);
        await Coupon.updateOne(
          { _id: c._id },
          { $inc: { used: 1 } },
          { session }
        );
      }
      const [o] = await Order.create(
        [
          {
            ...q,
            number: 'BN-' + crypto.randomBytes(6).toString('hex').toUpperCase(),
            owner: user?._id,
            guestHash: guest ? hash(guest) : undefined,
            scope,
            key,
            customer,
            history: [{ status: 'PLACED', at: new Date() }],
          },
        ],
        { session }
      );
      await InventoryLog.insertMany(
        q.demand.map((d) => ({
          variant: d.variant,
          delta: -d.quantity,
          reason: 'Order placed',
          order: o._id,
        })),
        { session }
      );
      return o;
    });
  try {
    return publicOrder(await run());
  } catch (e) {
    if (e.code === 11000) {
      const old = await Order.findOne({ scope, key });
      if (old) return publicOrder(old);
    }
    throw e;
  }
}
export async function updateStatus(id, to, reason, actor) {
  return tx(async (session) => {
    const o = await Order.findById(id).session(session);
    if (!o) fail('Order not found', 404);
    if (o.status === to) return publicOrder(o);
    if (!transition(o.status, to)) fail('Invalid order status transition', 409);
    if (to === 'CANCELLED') {
      reason = string(reason, 'cancellation reason', 300);
      if (o.paymentStatus === 'PAID')
        fail('Resolve collected payment before cancelling');
      for (const d of o.demand)
        await Variant.updateOne(
          { _id: d.variant },
          { $inc: { stock: d.quantity } },
          { session }
        );
      await InventoryLog.insertMany(
        o.demand.map((d) => ({
          variant: d.variant,
          delta: d.quantity,
          reason: 'Order cancelled',
          order: o._id,
          actor,
        })),
        { session }
      );
      if (o.coupon)
        await Coupon.updateOne(
          { code: o.coupon, used: { $gt: 0 } },
          { $inc: { used: -1 } },
          { session }
        );
    }
    o.status = to;
    o.history.push({ status: to, reason, actor, at: new Date() });
    await o.save({ session });
    return publicOrder(o);
  });
}
