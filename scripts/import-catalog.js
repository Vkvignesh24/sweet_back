import mongoose from 'mongoose';
import { connect } from '../src/config.js';
import { importLeaflet } from '../src/import-leaflet.js';
const sample = !process.argv.includes('--names-only');
try {
  if (sample && process.env.NODE_ENV === 'production')
    throw Error(
      'Use npm run import:names in production. Sample prices and stock are for development only.'
    );
  await connect();
  const result = await importLeaflet({ sample });
  console.log('Catalog import:', result);
  console.log(
    sample
      ? 'Development sample prices and stock are not actual business data. Existing variants were preserved.'
      : 'Product names and categories imported. Configure verified prices and photos in admin.'
  );
} catch (error) {
  console.error('Catalog import failed:', error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
