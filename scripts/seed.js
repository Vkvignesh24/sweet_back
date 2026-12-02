import mongoose from 'mongoose';
import { connect } from '../src/config.js';
import { importLeaflet } from '../src/import-leaflet.js';
import { Category, Product, Variant, Combo } from '../src/models.js';
import { slug } from '../src/domain.js';
try {
  if (process.env.NODE_ENV === 'production')
    throw Error('Sample seed is development only');
  await connect();
  console.log('Catalog:', await importLeaflet());
  const category = await Category.findOne({ slug: 'combo-packs' });
  if (category.status !== 'active')
    throw Error('Enable the Combo Packs category before seeding combos.');
  const bundles = [
    {
      name: 'Everyday Favourites Combo',
      slug: 'everyday-wellness-combo',
      sku: 'BN-COMBO-WELLNESS',
      names: [
        'Health Mix',
        'Dry Fruit Laddus',
        'Murungai Keerai Rice Mix Podi',
        'Sambar Masala',
      ],
      bestSeller: true,
    },
    {
      name: 'Breakfast Favourites Combo',
      slug: 'breakfast-favourites-combo',
      sku: 'BN-COMBO-BREAKFAST',
      names: ['Health Mix', 'Multimillet Dosa Mix', 'Peanut Laddus'],
      newArrival: true,
    },
  ];
  for (const b of bundles) {
    if (await Combo.exists({ slug: b.slug })) {
      console.log('Preserved combo:', b.name);
      continue;
    }
    const parts = [];
    let total = 0;
    for (const name of b.names) {
      const p = await Product.findOne({ slug: slug(name), status: 'active' });
      const v =
        p &&
        (await Variant.findOne({
          product: p._id,
          active: true,
          price: { $gt: 0 },
          stock: { $gt: 0 },
        }).sort({ createdAt: 1, _id: 1 }));
      if (!v) break;
      parts.push({ variant: v._id, quantity: 1 });
      total += v.price;
    }
    if (parts.length !== b.names.length) {
      console.log('Skipped combo with unavailable items:', b.name);
      continue;
    }
    const price = Math.max(1, Math.floor(total * 0.9));
    await Combo.updateOne(
      { slug: b.slug },
      {
        $setOnInsert: {
          name: b.name,
          slug: b.slug,
          sku: b.sku,
          category: category._id,
          description:
            'A selection from the Barathi pantry. See the included products and pack sizes below.',
          short: 'A convenient combination of everyday favourites.',
          images: [],
          price,
          parts,
          status: 'active',
          featured: true,
          bestSeller: !!b.bestSeller,
          newArrival: !!b.newArrival,
        },
      },
      { upsert: true, runValidators: true }
    );
    console.log('Created sample combo:', b.name);
  }
  console.log(
    'Sample catalog ready. Existing inventory and product prices were not reset.'
  );
} catch (error) {
  console.error('Seed failed:', error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
