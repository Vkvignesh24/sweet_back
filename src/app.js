import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { storeImage } from './media.js';
import { auth, authRoutes, getUser, emailOf } from './auth.js';
import { adminAccountRoutes } from './admin-accounts.js';
import { adminRoutes } from './admin.js';
import { catalog, settings } from './catalog.js';
import { Order, User, Review, Contact } from './models.js';
import { place, quote, publicOrder, hash } from './orders.js';
import { fail, string, whole } from './domain.js';
const wrap = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);
export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

  const isRender = process.env.RENDER === 'true';

  const trustProxy =
    process.env.TRUST_PROXY !== undefined
      ? process.env.TRUST_PROXY === '1'
      : isRender;

  app.set('trust proxy', trustProxy ? 1 : false);

  console.log(
    '[Security] Trust proxy:',
    app.get('trust proxy')
  );

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: (origin, cb) =>
        cb(null, !origin || config.origins.includes(origin)),
      credentials: true,
      allowedHeaders: ['Content-Type', 'X-BN-Request', 'X-Guest-Secret'],
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(
    '/api',
    rateLimit({
      windowMs: 60000,
      limit: 250,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.get('origin') && !config.origins.includes(req.get('origin')))
        return next(
          Object.assign(new Error('Origin not permitted'), { status: 403 })
        );
      if (req.get('X-BN-Request') !== '1')
        return next(
          Object.assign(new Error('Invalid request header'), { status: 403 })
        );
    }
    next();
  });
  app.use(
    '/uploads',
    express.static(config.upload, {
      index: false,
      fallthrough: false,
      maxAge: '7d',
    })
  );
  app.use(
    '/images',
    express.static(fileURLToPath(new URL('../assets/', import.meta.url)), {
      index: false,
    })
  );
  app.get('/api/health', (req, res) => res.json({ ok: true }));
  const limiter = rateLimit({
    windowMs: 15 * 60000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
  });
  authRoutes(app, wrap, limiter);
  app.get(
    '/api/catalog',
    wrap(async (req, res) => res.json(await catalog()))
  );
  app.get(
    '/api/products/:id/reviews',
    wrap(async (req, res) => {
      const item = string(req.params.id, 'product ID', 100);
      const [result] = await Review.aggregate([
        { $match: { item, approved: true } },
        {
          $facet: {
            items: [
              { $sort: { createdAt: -1, _id: -1 } },
              { $limit: 30 },
              { $project: { name: 1, rating: 1, comment: 1, createdAt: 1 } },
            ],
            summary: [
              {
                $group: {
                  _id: null,
                  total: { $sum: 1 },
                  average: { $avg: '$rating' },
                },
              },
            ],
          },
        },
      ]);
      res.json({
        items: result.items,
        total: result.summary[0]?.total || 0,
        average: result.summary[0]?.average || 0,
      });
    })
  );
  app.get(
    '/api/settings',
    wrap(async (req, res) => res.json(await settings()))
  );
  app.post(
    '/api/quote',
    wrap(async (req, res) => res.json(await quote(req.body)))
  );
  app.post(
    '/api/orders',
    wrap(async (req, res) => {
      const u = await getUser(req, 'customer', true);
      if (req.body.accountExpected && !u)
        fail(
          'Your session expired. Sign in again before placing the order.',
          401
        );
      res.status(201).json(await place(req.body, u));
    })
  );
  app.get(
    '/api/orders/mine',
    auth('customer'),
    wrap(async (req, res) =>
      res.json(
        (
          await Order.find({ owner: req.user._id })
            .sort({ createdAt: -1 })
            .lean()
        ).map(publicOrder)
      )
    )
  );
  app.get(
    '/api/orders/:id',
    wrap(async (req, res) => {
      const u = await getUser(req, 'customer', true),
        secret = req.get('X-Guest-Secret'),
        order = await Order.findById(req.params.id);
      if (
        !order ||
        (!(u && String(order.owner) === String(u._id)) &&
          !(secret && order.guestHash === hash(secret)))
      )
        fail('Order not found', 404);
      res.json(publicOrder(order));
    })
  );
  app.get('/api/cart', auth('customer'), (req, res) =>
    res.json(req.user.cart || [])
  );
  app.put(
    '/api/cart',
    auth('customer'),
    wrap(async (req, res) => {
      if (!Array.isArray(req.body.items) || req.body.items.length > 100)
        fail('Invalid cart');
      const cart = req.body.items.map((i) => ({
        id: string(i.id, 'product ID', 50),
        type: i.type === 'combo' ? 'combo' : 'single',
        variant: string(i.variant || '', 'variant', 50, false),
        quantity: whole(i.quantity, 'quantity', 1, 100),
      }));
      await User.updateOne({ _id: req.user._id }, { cart });
      res.json(cart);
    })
  );
  app.put(
    '/api/wishlist',
    auth('customer'),
    wrap(async (req, res) => {
      if (!Array.isArray(req.body.items) || req.body.items.length > 200)
        fail('Invalid wishlist');
      const wishlist = req.body.items.map((s) => string(s, 'item', 100));
      await User.updateOne({ _id: req.user._id }, { wishlist });
      res.json(wishlist);
    })
  );
  app.post(
    '/api/contact',
    limiter,
    wrap(async (req, res) => {
      await Contact.create({
        name: string(req.body.name, 'name', 100),
        email: emailOf(req.body.email),
        message: string(req.body.message, 'message', 3000),
      });
      res.json({ ok: true });
    })
  );
  app.get(
    '/api/reviews',
    wrap(async (req, res) =>
      res.json(
        await Review.find({ approved: true })
          .select('item name rating comment createdAt')
          .sort({ createdAt: -1 })
          .limit(200)
          .lean()
      )
    )
  );
  app.post(
    '/api/reviews',
    auth('customer'),
    wrap(async (req, res) => {
      const item = string(req.body.item, 'item', 100);
      const order = await Order.exists({
        owner: req.user._id,
        status: 'DELIVERED',
        'items.id': item,
      });
      if (!order) fail('Reviews require a delivered purchase', 403);
      await Review.findOneAndUpdate(
        { owner: req.user._id, item },
        {
          $set: {
            name: req.user.name,
            rating: whole(req.body.rating, 'rating', 1, 5),
            comment: string(req.body.comment, 'review', 1500),
            approved: false,
          },
        },
        { upsert: true }
      );
      res.json({ ok: true });
    })
  );
  app.use('/api/admin', auth('admin'));
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
  });
  app.post(
    '/api/admin/upload',
    upload.single('image'),
    wrap(async (req, res) => {
      res.status(201).json(await storeImage(req.file?.buffer));
    })
  );
  adminRoutes(app, wrap);
  adminAccountRoutes(app, wrap, limiter);
  app.use((req, res) => res.status(404).json({ message: 'Not found' }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status =
      err.status ||
      err.statusCode ||
      (err.code === 11000
        ? 409
        : err.name === 'CastError' ||
          err.name === 'ValidationError' ||
          err instanceof multer.MulterError
          ? 400
          : 500);
    if (status >= 500) console.error(err);
    res
      .status(status)
      .json({
        message:
          status >= 500
            ? err.status && [502, 503].includes(status)
              ? err.message
              : 'Server could not complete the request'
            : err.code === 11000
              ? 'A record with this email, SKU or slug already exists'
              : err.message || 'Request failed',
      });
  });
  return app;
}
