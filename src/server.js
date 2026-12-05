import { config, connect } from './config.js';
import { createApp } from './app.js';
import * as models from './models.js';
import mongoose from 'mongoose';
try {
  if (
    !config.secret ||
    config.secret.length < 32 ||
    config.secret.startsWith('replace-')
  )
    throw Error('Set a strong JWT_SECRET in backend/.env');
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
    throw Error('PORT must be between 1 and 65535');
  await connect();
  await Promise.all(Object.values(models).map((m) => m.init()));
  const server = createApp().listen(
    config.port,
    process.env.HOST ||
      (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
    () => console.log(`Barathi API listening on ${config.port}`)
  );
  server.on('error', async (error) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? `Port ${config.port} is already in use. Stop the other backend first.`
        : error.message
    );
    await mongoose.disconnect();
    process.exitCode = 1;
  });
  const stop = () =>
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  console.error('Backend startup failed:', error.message);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
}
