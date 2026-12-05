import { deliveryAddress } from './delivery.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { User } from './models.js';
import { config } from './config.js';
import { fail, string } from './domain.js';
import { hash } from './orders.js';
const cookieOpts = {
  httpOnly: true,
  secure: config.secure,
  sameSite: config.sameSite,
  path: '/api',
  maxAge: 8 * 3600 * 1000,
};
const cookieName = (role) => (role === 'admin' ? 'bn_admin' : 'bn_customer');
const view = (u) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  role: u.role,
  addresses: u.addresses,
  wishlist: u.wishlist,
  cart: u.cart,
});
function issue(res, u) {
  res.cookie(
    cookieName(u.role),
    jwt.sign(
      { sub: String(u._id), role: u.role, version: u.sessionVersion },
      config.secret,
      { expiresIn: '8h', algorithm: 'HS256' }
    ),
    cookieOpts
  );
  return view(u);
}
export async function getUser(req, role, optional = false) {
  try {
    const token = req.cookies[cookieName(role)];
    if (!token) throw Error();
    const d = jwt.verify(token, config.secret, { algorithms: ['HS256'] });
    const u = await User.findById(d.sub);
    if (
      !u ||
      u.role !== role ||
      d.role !== role ||
      d.version !== u.sessionVersion
    )
      throw Error();
    return u;
  } catch {
    if (optional) return null;
    fail('Please sign in', 401);
  }
}
export function auth(role) {
  return async (req, res, next) => {
    try {
      req.user = await getUser(req, role);
      next();
    } catch (e) {
      next(e);
    }
  };
}
export const emailOf = (e) => {
  e = string(e, 'email', 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) fail('Invalid email');
  return e;
};
function passwordOf(p) {
  p = string(p, 'password', 72);
  if (p.length < 8 || Buffer.byteLength(p) > 72)
    fail('Password must contain 8–72 bytes');
  return p;
}
export function authRoutes(app, wrap, limiter) {
  app.post(
    '/api/auth/register',
    limiter,
    wrap(async (req, res) => {
      const { name, email, password } = req.body;
      const u = await User.create({
        name: string(name, 'name', 100),
        email: emailOf(email),
        password: await bcrypt.hash(passwordOf(password), 12),
        role: 'customer',
      });
      res.status(201).json(issue(res, u));
    })
  );
  for (const role of ['customer', 'admin']) {
    const base = role === 'admin' ? '/api/auth/admin' : '/api/auth';
    app.post(
      base + '/login',
      limiter,
      wrap(async (req, res) => {
        const u = await User.findOne({
          email: emailOf(req.body.email),
          role,
        }).select('+password');
        if (
          !u ||
          typeof req.body.password !== 'string' ||
          Buffer.byteLength(req.body.password) > 72 ||
          !(await bcrypt.compare(
            role === 'admin'
              ? req.body.password
              : string(req.body.password, 'password', 72),
            u.password
          ))
        )
          fail('Invalid email or password', 401);
        res.json(issue(res, u));
      })
    );
    app.get(base + '/me', auth(role), (req, res) => res.json(view(req.user)));
    app.post(
      base + '/logout',
      auth(role),
      wrap(async (req, res) => {
        await User.updateOne(
          { _id: req.user._id },
          { $inc: { sessionVersion: 1 } }
        );
        const { maxAge, ...opts } = cookieOpts;
        res.clearCookie(cookieName(role), opts).json({ ok: true });
      })
    );
  }
  app.patch(
    '/api/auth/profile',
    auth('customer'),
    wrap(async (req, res) => {
      const u = req.user;
      if (req.body.name !== undefined)
        u.name = string(req.body.name, 'name', 100);
      if (req.body.addresses !== undefined) {
        if (
          !Array.isArray(req.body.addresses) ||
          req.body.addresses.length > 10
        )
          fail('Invalid addresses');
        // Existing legacy addresses remain readable/removable. New or edited
        // addresses must pass the same validation as checkout.
        const previous = (u.addresses || []).map(a => JSON.stringify(a));
        u.addresses = req.body.addresses.map(a =>
          previous.includes(JSON.stringify(a)) ? a : deliveryAddress(a)
        );
      }
      await u.save();
      res.json(view(u));
    })
  );
  app.post(
    '/api/auth/forgot',
    limiter,
    wrap(async (req, res) => {
      const email = emailOf(req.body.email);
      if (!process.env.SMTP_HOST || !process.env.SMTP_FROM)
        fail('Password recovery email is not configured', 503);
      const u = await User.findOne({ email, role: 'customer' });
      if (u) {
        const token = crypto.randomBytes(32).toString('hex');
        u.resetHash = hash(token);
        u.resetExpires = new Date(Date.now() + 1800000);
        await u.save();
        const mail = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: Number(process.env.SMTP_PORT || 587),
          secure: process.env.SMTP_PORT === '465',
          auth: process.env.SMTP_USER
            ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
            : undefined,
        });
        await mail.sendMail({
          from: process.env.SMTP_FROM,
          to: email,
          subject: 'Reset your Barathi Nutrition password',
          text: `Reset your password: ${process.env.CUSTOMER_URL}/reset-password?token=${token}`,
        });
      }
      res.json({
        message: 'If the account exists, a reset link has been sent.',
      });
    })
  );
  app.post(
    '/api/auth/reset',
    limiter,
    wrap(async (req, res) => {
      const token = string(req.body.token, 'reset token', 100),
        password = await bcrypt.hash(passwordOf(req.body.password), 12);
      const u = await User.findOneAndUpdate(
        {
          resetHash: hash(token),
          resetExpires: { $gt: new Date() },
          role: 'customer',
        },
        {
          $set: { password },
          $unset: { resetHash: 1, resetExpires: 1 },
          $inc: { sessionVersion: 1 },
        }
      );
      if (!u) fail('Reset link expired or invalid');
      res.json({ ok: true });
    })
  );
}
