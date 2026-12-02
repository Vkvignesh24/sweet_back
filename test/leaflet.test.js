import test from 'node:test';
import assert from 'node:assert/strict';
import { leafletCatalog } from '../scripts/catalog-data.js';
import { slug, bundleAvailability } from '../src/domain.js';
test('leaflet has four category groups and 21 unique product names', () => {
  assert.deepEqual(
    leafletCatalog.map((g) => g.products.length),
    [8, 6, 3, 4]
  );
  const names = leafletCatalog.flatMap((g) => g.products.map((p) => p.name));
  assert.equal(new Set(names.map(slug)).size, 21);
  for (const name of [
    'Black Urad Dal Kanji / Porridge Mix',
    'Sprouted Ragi Choco Malt',
    'Karuppu Ulunthu Rice Mix Podi',
  ])
    assert.ok(names.includes(name));
});
test('sample variant prices are integer paise and stock and sizes are valid', () => {
  for (const group of leafletCatalog)
    for (const p of group.products) {
      assert.ok(p.name && p.weight);
      assert.ok(Number.isSafeInteger(p.price) && p.price > 0);
      assert.ok(Number.isSafeInteger(p.regular) && p.regular >= p.price);
      assert.ok(Number.isSafeInteger(p.stock) && p.stock > 0);
    }
});
test('unavailable component prevents combo sale', () =>
  assert.equal(
    bundleAvailability([
      { quantity: 1, stock: 20, active: true },
      { quantity: 2, stock: 0, active: false },
    ]),
    0
  ));
