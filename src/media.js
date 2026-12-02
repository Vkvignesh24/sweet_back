import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fail } from './domain.js';

export function imageFormat(buffer) {
  if (!Buffer.isBuffer(buffer)) fail('Select an image');
  if (
    buffer.length >= 12 &&
    buffer[0] === 255 &&
    buffer[1] === 216 &&
    buffer[2] === 255
  )
    return ['jpg', 'image/jpeg'];
  if (
    buffer.length >= 24 &&
    buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return ['png', 'image/png'];
  if (
    buffer.length >= 16 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  )
    return ['webp', 'image/webp'];
  fail('Only JPEG, PNG and WebP are accepted');
}
export async function storeImage(
  buffer,
  { env = process.env, fetcher = fetch } = {}
) {
  const [ext, mime] = imageFormat(buffer);
  const provider = env.IMAGE_STORAGE || 'local';
  if (provider === 'cloudinary') {
    const {
      CLOUDINARY_CLOUD_NAME: cloud,
      CLOUDINARY_API_KEY: key,
      CLOUDINARY_API_SECRET: secret,
    } = env;
    if (!cloud || !/^[a-zA-Z0-9_-]+$/.test(cloud) || !key || !secret)
      fail('Cloudinary credentials are not configured', 503);
    const form = new FormData();
    form.append('file', new Blob([buffer], { type: mime }), `image.${ext}`);
    const publicId = 'barathi/' + crypto.randomUUID();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signedParams =
      'overwrite=false&public_id=' + publicId + '&timestamp=' + timestamp;
    const signature = crypto
      .createHash('sha256')
      .update(signedParams + secret)
      .digest('hex');
    form.append('public_id', publicId);
    form.append('overwrite', 'false');
    form.append('timestamp', timestamp);
    form.append('api_key', key);
    form.append('signature', signature);
    let response;
    try {
      response = await fetcher(
        `https://api.cloudinary.com/v1_1/${cloud}/image/upload`,
        { method: 'POST', body: form, signal: AbortSignal.timeout(45000) }
      );
    } catch {
      fail('Image storage is temporarily unavailable. Please retry.', 502);
    }
    let data;
    try {
      data = await response.json();
    } catch {
      fail('Invalid response from image storage', 502);
    }
    if (
      !response.ok ||
      !data.secure_url ||
      !data.secure_url.startsWith(`https://res.cloudinary.com/${cloud}/`)
    )
      fail(
        'Cloudinary could not save the image. Check your storage settings.',
        502
      );
    return {
      url: data.secure_url,
      publicId: data.public_id,
      provider: 'cloudinary',
    };
  }
  if (provider !== 'local') fail('Invalid image storage configuration', 503);
  const directory = path.resolve(env.UPLOAD_DIR || 'uploads');
  await fs.mkdir(directory, { recursive: true });
  const name = crypto.randomUUID() + '.' + ext;
  await fs.writeFile(path.join(directory, name), buffer, { flag: 'wx' });
  return { url: '/uploads/' + name, provider: 'local' };
}
