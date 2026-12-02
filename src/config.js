import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });
import mongoose from 'mongoose';
import path from 'node:path';
export const config = {
  port: Number(process.env.PORT || 4000),
  mongo: process.env.MONGO_URI,
  secret: process.env.JWT_SECRET,
  origins: (
    process.env.ALLOWED_ORIGINS ||
    'http://localhost:5173,http://localhost:5174,http://127.0.0.1:5173,http://127.0.0.1:5174'
  )
    .split(',')
    .map((s) => s.trim()),
  secure: process.env.COOKIE_SECURE === 'true',
  sameSite: process.env.COOKIE_SAME_SITE || 'lax',
  upload: path.resolve(process.env.UPLOAD_DIR || 'uploads'),
};
export async function connect() {
  if (!config.mongo) throw new Error('Set MONGO_URI in backend/.env');
  await mongoose.connect(config.mongo, { serverSelectionTimeoutMS: 12000 });
}
export async function tx(work) {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}
