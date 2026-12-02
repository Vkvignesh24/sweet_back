import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { connect } from '../src/config.js';
import { User } from '../src/models.js';
const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase(),
  password = process.env.ADMIN_PASSWORD || '';
if (
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
  password.length < 12 ||
  Buffer.byteLength(password) > 72
)
  throw Error('Set ADMIN_EMAIL and a unique ADMIN_PASSWORD of 12–72 bytes');
await connect();
try {
  const exists = await User.findOne({ email });
  if (exists)
    throw Error('Email already exists. No existing account was changed.');
  await User.create({
    name:
      (process.env.ADMIN_NAME || 'Store administrator').trim().slice(0, 100) ||
      'Store administrator',
    email,
    password: await bcrypt.hash(password, 12),
    role: 'admin',
  });
  console.log('Admin created. Remove ADMIN_PASSWORD from .env.');
} finally {
  await mongoose.disconnect();
}
