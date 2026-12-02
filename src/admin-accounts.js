import bcrypt from 'bcryptjs';
import { User, AuditLog } from './models.js';
import { emailOf } from './auth.js';
import { fail, string } from './domain.js';
import { tx } from './config.js';
export function adminAccountRoutes(app, wrap, limiter) {
  const base = '/api/admin/accounts';
  app.get(
    base,
    wrap(async (req, res) =>
      res.json(
        await User.find({ role: 'admin' })
          .select('name email createdAt createdBy')
          .sort({ createdAt: 1 })
          .lean()
      )
    )
  );
  app.post(
    base,
    limiter,
    wrap(async (req, res) => {
      const name = string(req.body.name, 'name', 100),
        email = emailOf(req.body.email),
        password = req.body.password,
        current = req.body.currentPassword;
      if (
        typeof password !== 'string' ||
        password.length < 12 ||
        Buffer.byteLength(password) > 72
      )
        fail('Use a password of 12–72 bytes');
      if (typeof current !== 'string' || Buffer.byteLength(current) > 72)
        fail('Enter your current password');
      const actor = await User.findById(req.user._id).select('+password');
      if (!actor || !(await bcrypt.compare(current, actor.password)))
        fail('Current password is incorrect', 403);
      const hashed = await bcrypt.hash(password, 12);
      const created = await tx(async (session) => {
        const [u] = await User.create(
          [
            {
              name,
              email,
              password: hashed,
              role: 'admin',
              createdBy: actor._id,
            },
          ],
          { session }
        );
        await AuditLog.create(
          [
            {
              actor: actor._id,
              action: 'ADMIN_CREATED',
              target: u._id,
              details: { email },
            },
          ],
          { session }
        );
        return {
          _id: u._id,
          name: u.name,
          email: u.email,
          createdAt: u.createdAt,
        };
      });
      res.status(201).json(created);
    })
  );
}
