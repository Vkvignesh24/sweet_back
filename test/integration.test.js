import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
// Opt-in test using a disposable replica-set database; creates and drops its own random database.
test(
  'API: admin authorization, catalog CRUD, mixed checkout, stock, transitions and guest authorization',
  { skip: !process.env.TEST_MONGO_URI, timeout: 60000 },
  async () => {
    const dbName = 'bn_test_' + crypto.randomBytes(8).toString('hex');
    const uri = new URL(process.env.TEST_MONGO_URI);
    uri.pathname = '/' + dbName;
    process.env.MONGO_URI = uri.toString();
    process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
    process.env.NODE_ENV = 'test';
    const { connect } = await import('../src/config.js');
    const { createApp } = await import('../src/app.js');
    const models = await import('../src/models.js');
    const mongoose = (await import('mongoose')).default;
    const bcrypt = (await import('bcryptjs')).default;
    await connect();
    let server;
    try {
      await Promise.all(Object.values(models).map((m) => m.init()));
      await models.User.create({
        name: 'Test Admin',
        email: 'admin@example.test',
        role: 'admin',
        password: await bcrypt.hash('test-password-123', 4),
      });
      server = createApp().listen(0, '127.0.0.1');
      await new Promise((r) => server.once('listening', r));
      const base = `http://127.0.0.1:${server.address().port}/api`;
      let cookie = '';
      async function request(path, method = 'GET', body, headers = {}) {
        const r = await fetch(base + path, {
          method,
          headers: {
            'X-BN-Request': '1',
            'Content-Type': 'application/json',
            ...(cookie ? { Cookie: cookie } : {}),
            ...headers,
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        return {
          status: r.status,
          data: await r.json(),
          cookie: r.headers.get('set-cookie'),
        };
      }
      assert.equal((await request('/admin/catalog')).status, 401);
      const login = await request('/auth/admin/login', 'POST', {
        email: 'admin@example.test',
        password: 'test-password-123',
      });
      assert.equal(login.status, 200);
      cookie = login.cookie.split(';')[0];
      assert.equal(
        (
          await request('/admin/accounts', 'POST', {
            name: 'Second admin',
            email: 'second@example.test',
            password: 'unique-password-123',
            currentPassword: 'wrong',
          })
        ).status,
        403
      );
      assert.equal(
        (
          await request('/admin/accounts', 'POST', {
            name: 'Second admin',
            email: 'second@example.test',
            password: 'unique-password-123',
            currentPassword: 'test-password-123',
          })
        ).status,
        201
      );
      assert.equal((await request('/admin/accounts')).data.length, 2);
      assert.equal(
        await models.AuditLog.countDocuments({ action: 'ADMIN_CREATED' }),
        1
      );
      const { importLeaflet } = await import('../src/import-leaflet.js');
      assert.deepEqual(await importLeaflet(), {
        added: 21,
        kept: 0,
        variantAdds: 21,
        variantKept: 0,
      });
      assert.deepEqual(await importLeaflet(), {
        added: 0,
        kept: 21,
        variantAdds: 0,
        variantKept: 21,
      });
      const seeded = (await request('/catalog')).data.products.find(
        (p) => p.slug === 'health-mix'
      );
      await models.Review.insertMany([
        {
          owner: new mongoose.Types.ObjectId(),
          item: String(seeded._id),
          name: 'First buyer',
          rating: 4,
          comment: 'Good',
          approved: true,
        },
        {
          owner: new mongoose.Types.ObjectId(),
          item: String(seeded._id),
          name: 'Another buyer',
          rating: 1,
          comment: 'Pending',
          approved: false,
        },
      ]);
      const reviewPage = await request('/products/' + seeded._id + '/reviews');
      assert.equal(reviewPage.status, 200);
      assert.equal(reviewPage.data.total, 1);
      assert.equal(reviewPage.data.average, 4);
      assert.equal(reviewPage.data.items[0].name, 'First buyer');
      assert.equal(seeded.price, 22900);
      assert.equal(seeded.stock, 48);
      assert.equal(seeded.variants.length, 1);
      const seededQuote = await request('/quote', 'POST', {
        items: [
          {
            type: 'single',
            id: seeded._id,
            variant: seeded.variants[0]._id,
            quantity: 1,
          },
        ],
      });
      assert.equal(seededQuote.status, 200);
      assert.equal(seededQuote.data.subtotal, 22900);
      const c = (
        await request('/admin/categories', 'POST', {
          name: 'Nutrition',
          status: 'active',
          home: true,
          navigation: true,
        })
      ).data;
      assert.ok(c._id);
      const product = async (name, sku) => {
        const r = await request('/admin/products', 'POST', {
          name,
          category: c._id,
          status: 'active',
          variants: [
            {
              sku,
              weight: '250 g',
              price: 10000,
              regular: 12000,
              stock: 10,
              active: true,
            },
          ],
        });
        assert.equal(r.status, 200);
        return r.data;
      };
      const a = await product('Integration Health Mix', 'A');
      const b = await product('Nuts', 'B');
      let cat = (await request('/admin/catalog')).data;
      const va = cat.products.find((p) => p._id === a._id).variants[0],
        vb = cat.products.find((p) => p._id === b._id).variants[0];
      const itemPath = '/admin/products/' + a._id;
      await models.Product.updateOne(
        { _id: a._id },
        { ingredients: 'Previously saved', bestSeller: true }
      );
      const oldRows = cat.products.find((p) => p._id === a._id).variants;
      const edit = (row) => ({
        name: a.name,
        category: c._id,
        variants: [{ ...oldRows[0], ...row }],
      });
      assert.equal(
        (await request(itemPath, 'PUT', edit({ stock: 12, expectedStock: 10 })))
          .status,
        200
      );
      assert.equal(
        (await request(itemPath, 'PUT', edit({ stock: 20, expectedStock: 10 })))
          .status,
        409
      );
      assert.equal((await models.Variant.findById(va._id)).stock, 12);
      assert.equal(
        (await request(itemPath, 'PUT', edit({ stock: 10, expectedStock: 12 })))
          .status,
        200
      );
      const preserved = await models.Product.findById(a._id);
      assert.equal(preserved.ingredients, 'Previously saved');
      assert.equal(preserved.bestSeller, true);
      assert.equal((await request('/admin/coupons')).status, 404);
      assert.equal(
        (
          await request('/quote', 'POST', {
            coupon: 'OLD',
            items: [
              { type: 'single', id: a._id, variant: va._id, quantity: 1 },
            ],
          })
        ).status,
        400
      );
      const extra = await request(itemPath, 'PUT', {
        ...edit({}),
        variants: [{ ...va }, { weight: '1 kg', price: 30000, stock: 0 }],
      });
      assert.equal(extra.status, 200);
      const packs = (await request('/admin/catalog')).data.products.find(
        (p) => p._id === a._id
      ).variants;
      assert.equal(packs.length, 2);
      assert.ok(packs.some((v) => v._id === va._id && v.stock === 10));
      assert.ok(packs.some((v) => v.weight === '1 kg' && v.stock === 0));
      const bundle = await request('/admin/combos', 'POST', {
        name: 'Combo',
        category: c._id,
        status: 'active',
        price: 25000,
        parts: [
          { variant: va._id, quantity: 2 },
          { variant: vb._id, quantity: 1 },
        ],
      });
      assert.equal(bundle.status, 200);
      assert.match(bundle.data.sku, /^BN-COMBO-/);
      const guestSecret = crypto.randomUUID(),
        key = crypto.randomUUID(),
        body = {
          guestSecret,
          key,
          items: [
            { type: 'single', id: a._id, variant: va._id, quantity: 1 },
            { type: 'combo', id: bundle.data._id, quantity: 2 },
          ],
          customer: {
            name: 'Guest',
            phone: '9876543210',
            address: '1 Example Street',
            area: 'Sellur',
            city: 'Madurai',
            state: 'Tamil Nadu',
            pin: '625001',
          },
        };
      const order = await request('/orders', 'POST', body);
      assert.equal(order.status, 201);
      assert.equal(order.data.total, 60000);
      const repeated = await request('/orders', 'POST', body);
      assert.equal(repeated.data._id, order.data._id);
      assert.equal((await models.Variant.findById(va._id)).stock, 5);
      assert.equal((await models.Variant.findById(vb._id)).stock, 8);
      assert.equal((await request('/orders/' + order.data._id)).status, 404);
      assert.equal(
        (
          await request('/orders/' + order.data._id, 'GET', undefined, {
            'X-Guest-Secret': guestSecret,
          })
        ).status,
        200
      );
      const statusPath = '/admin/orders/' + order.data._id + '/status';
      assert.equal(
        (await request(statusPath, 'PATCH', { status: 'DELIVERED' })).status,
        409
      );
      assert.equal(
        (await request(statusPath, 'PATCH', { status: 'CONFIRMED' })).status,
        200
      );
      assert.equal(
        (
          await request(statusPath, 'PATCH', {
            status: 'CANCELLED',
            reason: 'Test cancellation',
          })
        ).status,
        200
      );
      assert.equal(
        (
          await request(statusPath, 'PATCH', {
            status: 'CANCELLED',
            reason: 'Retry',
          })
        ).status,
        200
      );
      assert.equal((await models.Variant.findById(va._id)).stock, 10);
      assert.equal((await models.Variant.findById(vb._id)).stock, 10);
      const next = await request('/orders', 'POST', {
        ...body,
        key: crypto.randomUUID(),
      });
      const path = '/admin/orders/' + next.data._id + '/status';
      assert.equal(
        (await request(path, 'PATCH', { status: 'CONFIRMED' })).status,
        200
      );
      assert.equal(
        (await request(path, 'PATCH', { status: 'DELIVERED' })).status,
        200
      );
      assert.equal(
        (
          await request(path, 'PATCH', {
            status: 'CANCELLED',
            reason: 'Invalid',
          })
        ).status,
        409
      );
    } finally {
      if (server) await new Promise((r) => server.close(r));
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
);
