// import { config, connect } from './config.js';
// import { createApp } from './app.js';
// import * as models from './models.js';
// import mongoose from 'mongoose';
// try {
//   if (
//     !config.secret ||
//     config.secret.length < 32 ||
//     config.secret.startsWith('replace-')
//   )
//     throw Error('Set a strong JWT_SECRET in backend/.env');
//   if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535)
//     throw Error('PORT must be between 1 and 65535');
//   await connect();
//   await Promise.all(Object.values(models).map((m) => m.init()));
//   const server = createApp().listen(
//     config.port,
//     process.env.HOST ||
//       (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1'),
//     () => console.log(`Barathi API listening on ${config.port}`)
//   );
//   server.on('error', async (error) => {
//     console.error(
//       error.code === 'EADDRINUSE'
//         ? `Port ${config.port} is already in use. Stop the other backend first.`
//         : error.message
//     );
//     await mongoose.disconnect();
//     process.exitCode = 1;
//   });
//   const stop = () =>
//     server.close(async () => {
//       await mongoose.disconnect();
//       process.exit(0);
//     });
//   process.once('SIGINT', stop);
//   process.once('SIGTERM', stop);
// } catch (error) {
//   console.error('Backend startup failed:', error.message);
//   await mongoose.disconnect().catch(() => {});
//   process.exitCode = 1;
// }


import { config, connect } from './config.js';
import { createApp } from './app.js';
import * as models from './models.js';
import mongoose from 'mongoose';

try {
  // Validate authentication configuration
  if (
    !config.secret ||
    config.secret.length < 32 ||
    config.secret.startsWith('replace-')
  ) {
    throw new Error(
      'Set a strong JWT_SECRET in backend/.env'
    );
  }

  // Server configuration
  const PORT = Number(process.env.PORT || 4000);

  const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.RENDER === 'true';

  const HOST = isProduction
    ? '0.0.0.0'
    : process.env.HOST || '127.0.0.1';

  if (
    !Number.isInteger(PORT) ||
    PORT < 1 ||
    PORT > 65535
  ) {
    throw new Error('PORT must be between 1 and 65535');
  }

  console.log('Starting Barathi Nutrition API...');

  // Connect MongoDB
  await connect();

  console.log('MongoDB connected successfully');

  // Initialize database indexes
  await Promise.all(
    Object.values(models).map((model) => model.init())
  );

  // Initialize Express application
  const app = createApp();

  // Start HTTP server
  const server = app.listen(PORT, HOST, () => {
    console.log('Barathi API started successfully');
    console.log(`Host: ${HOST}`);
    console.log(`Port: ${PORT}`);
    console.log(
      `Environment: ${process.env.NODE_ENV || 'development'}`
    );
    console.log(`Server listening on http://${HOST}:${PORT}`);
  });

  // Handle server errors
  server.on('error', async (error) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? `Port ${PORT} is already in use`
        : error.message
    );

    await mongoose.disconnect();
    process.exitCode = 1;
  });

  // Graceful shutdown
  const shutdown = () => {
    console.log('Shutting down Barathi API...');

    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

} catch (error) {
  console.error('Backend startup failed:', error.message);

  await mongoose.disconnect().catch(() => {});

  process.exitCode = 1;
}