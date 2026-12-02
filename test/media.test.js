import crypto from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { imageFormat, storeImage } from '../src/media.js';
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.alloc(24),
]);
test('rejects missing and non-image uploads', () => {
  assert.throws(() => imageFormat(undefined));
  assert.throws(() => imageFormat(Buffer.from('not image')));
  assert.equal(imageFormat(png)[1], 'image/png');
});
test('cloud upload requires credentials', async () => {
  await assert.rejects(
    storeImage(png, { env: { IMAGE_STORAGE: 'cloudinary' } }),
    /credentials/
  );
});
test('cloud upload sends backend-only credentials and returns secure URL', async () => {
  const env = {
    IMAGE_STORAGE: 'cloudinary',
    CLOUDINARY_CLOUD_NAME: 'test-cloud',
    CLOUDINARY_API_KEY: 'key',
    CLOUDINARY_API_SECRET: 'secret',
  };
  const url =
    'https://res.cloudinary.com/test-cloud/image/upload/v123/barathi/test.png';
  const result = await storeImage(png, {
    env,
    fetcher: async (endpoint, req) => {
      assert.equal(
        endpoint,
        'https://api.cloudinary.com/v1_1/test-cloud/image/upload'
      );
      assert.equal(req.body.get('api_key'), 'key');
      assert.ok(Number(req.body.get('timestamp')) > 0);
      assert.equal(
        req.body.get('signature'),
        crypto
          .createHash('sha256')
          .update(
            'overwrite=false&public_id=' +
              req.body.get('public_id') +
              '&timestamp=' +
              req.body.get('timestamp') +
              'secret'
          )
          .digest('hex')
      );
      assert.equal(req.body.get('file').type, 'image/png');
      assert.match(req.body.get('public_id'), /^barathi\//);
      return {
        ok: true,
        json: async () => ({ secure_url: url, public_id: 'barathi/test' }),
      };
    },
  });
  assert.equal(result.url, url);
  assert.equal(result.provider, 'cloudinary');
});
test('cloud upload does not silently fall back on provider failure', async () => {
  await assert.rejects(
    storeImage(png, {
      env: {
        IMAGE_STORAGE: 'cloudinary',
        CLOUDINARY_CLOUD_NAME: 'test',
        CLOUDINARY_API_KEY: 'key',
        CLOUDINARY_API_SECRET: 'secret',
      },
      fetcher: async () => ({
        ok: false,
        json: async () => ({ error: { message: 'bad credentials' } }),
      }),
    }),
    /could not save/
  );
});
