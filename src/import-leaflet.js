import { Category, Product, Variant } from './models.js';
import { slug } from './domain.js';
import { leafletCatalog } from '../scripts/catalog-data.js';

// Preserve existing inventory, prices, descriptions, custom photos and visibility.
// Demo pricing is only added when a product has no variants at all.
const oldCategoryImages = new Set([
  '/images/instant-flour-mix.svg',
  '/images/laddus.svg',
  '/images/ready-mix-podi.svg',
  '/images/homemade-masala.svg',
  '/images/homemade.webp',
]);
const collectionCopy = {
  'instant-flour-mix':
    'A cupboard staple from our traditional flour mix collection.',
  laddus: 'A traditional sweet for an afternoon break or a box to share.',
  'ready-mix-podi': 'A pantry podi to pair with your favourite rice dishes.',
  'homemade-masala': 'A spice blend from our Madurai masala collection.',
};
export async function importLeaflet({ sample = true } = {}) {
  if (sample && process.env.NODE_ENV === 'production')
    throw Error(
      'Sample catalog is development only. Run npm run import:names for production.'
    );
  await Promise.all([Category.init(), Product.init(), Variant.init()]);
  let added = 0,
    kept = 0,
    variantAdds = 0,
    variantKept = 0;
  for (const [sort, group] of leafletCatalog.entries()) {
    const image =
      group.slug === 'instant-flour-mix'
        ? '/images/nutrition.webp'
        : group.slug === 'laddus'
          ? '/images/sweets.webp'
          : '';
    let category = await Category.findOneAndUpdate(
      { slug: group.slug },
      {
        $setOnInsert: {
          name: group.name,
          slug: group.slug,
          status: 'active',
          sort,
          home: true,
          navigation: true,
          image,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );
    if (oldCategoryImages.has(category.image))
      category =
        (await Category.findOneAndUpdate(
          { _id: category._id, image: category.image },
          { $set: { image } },
          { new: true }
        )) || category;
    for (const item of group.products) {
      const key = slug(item.name);
      let product = await Product.findOne({
        $or: [{ slug: key }, { name: item.name, category: category._id }],
      });
      if (!product) {
        const demo = sample
          ? {
              short: collectionCopy[group.slug],
              description:
                item.name +
                ' is available in a ' +
                item.weight +
                ' pack. Contact Barathi Nutrition for preparation directions and product information.',
              featured: !!item.featured,
              bestSeller: !!item.bestSeller,
              newArrival: !!item.newArrival,
            }
          : {};
        product = await Product.create({
          name: item.name,
          slug: key,
          category: category._id,
          status: 'active',
          images: [],
          ...demo,
        });
        added++;
      } else {
        kept++;
      }
      if (!sample) continue;
      const existing = await Variant.exists({ product: product._id });
      if (existing) {
        variantKept++;
        continue;
      }
      if (product.status !== 'active') {
        variantKept++;
        continue;
      }
      const sku = 'BN-' + group.slug.toUpperCase() + '-' + key.toUpperCase();
      await Variant.create({
        product: product._id,
        sku,
        weight: item.weight,
        price: item.price,
        regular: item.regular,
        stock: item.stock,
        active: true,
      });
      variantAdds++;
      // Fill only the empty sample description and never replace genuine metadata.
      if (!product.short)
        await Product.updateOne(
          {
            _id: product._id,
            $or: [{ short: { $exists: false } }, { short: '' }],
          },
          { $set: { short: collectionCopy[group.slug] } }
        );
    }
  }
  await Category.updateOne(
    { slug: 'combo-packs' },
    {
      $setOnInsert: {
        name: 'Combo Packs',
        slug: 'combo-packs',
        status: 'active',
        sort: 4,
        home: false,
        navigation: true,
        image: '',
      },
    },
    { upsert: true }
  );
  return { added, kept, variantAdds, variantKept };
}
