import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bundleAvailability,
  addDemand,
  transition,
  couponDiscount,
  whole,
  slug,
  resolveCart,
} from '../src/domain.js';
test('combo stock uses limiting component', () =>
  assert.equal(
    bundleAvailability([
      { stock: 50, quantity: 1 },
      { stock: 30, quantity: 2 },
      { stock: 40, quantity: 1 },
    ]),
    15
  ));
test('inactive component blocks purchase', () =>
  assert.equal(
    bundleAvailability([{ stock: 20, quantity: 1, active: false }]),
    0
  ));
test('empty combo unavailable', () => assert.equal(bundleAvailability([]), 0));
test('single and combo demand aggregates', () => {
  const d = new Map();
  addDemand(d, 'a', 2);
  addDemand(d, 'a', 3);
  assert.equal(d.get('a'), 5);
});
test('status rules', () => {
  assert.equal(transition('PLACED', 'CONFIRMED'), true);
  assert.equal(transition('CONFIRMED', 'DELIVERED'), true);
  assert.equal(transition('PLACED', 'DELIVERED'), false);
  assert.equal(transition('DELIVERED', 'CANCELLED'), false);
  assert.equal(transition('CANCELLED', 'CONFIRMED'), false);
});
test('money discount cap and minimum', () => {
  assert.equal(
    couponDiscount(
      { minimum: 1000, type: 'percent', value: 10, maximum: 100 },
      2000
    ),
    100
  );
  assert.equal(
    couponDiscount({ minimum: 3000, type: 'fixed', value: 100 }, 2000),
    0
  );
});
test('reject invalid quantities', () => {
  assert.throws(() => whole(-1, 'qty', 1));
  assert.throws(() => whole('2', 'qty', 1));
  assert.throws(() => whole(1.5, 'qty', 1));
});
test('slug normalization', () =>
  assert.equal(slug(' Family Combo! '), 'family-combo'));

const singles = [
  {
    _id: 'mix',
    type: 'single',
    name: 'Health Mix',
    images: [],
    variants: [
      {
        _id: 'v1',
        sku: 'A',
        weight: '500 g',
        price: 22900,
        stock: 10,
        active: true,
      },
    ],
  },
  {
    _id: 'laddu',
    type: 'single',
    name: 'Laddus',
    images: [],
    variants: [
      {
        _id: 'v2',
        sku: 'B',
        weight: '250 g',
        price: 24900,
        stock: 10,
        active: true,
      },
    ],
  },
];
const combos = [
  {
    _id: 'combo',
    type: 'combo',
    name: 'Sample combo',
    sku: 'C',
    images: [],
    price: 40000,
    stock: 5,
    parts: [
      {
        variant: 'v1',
        name: 'Health Mix',
        quantity: 2,
        price: 22900,
        active: true,
      },
      {
        variant: 'v2',
        name: 'Laddus',
        quantity: 1,
        price: 24900,
        active: true,
      },
    ],
  },
];
test('mixed cart uses backend prices and aggregates shared variant stock', () => {
  const result = resolveCart(
    [
      { type: 'single', id: 'mix', variant: 'v1', quantity: 1, price: 1 },
      { type: 'combo', id: 'combo', quantity: 2, price: 1 },
    ],
    singles,
    combos
  );
  assert.equal(result.subtotal, 102900);
  assert.deepEqual(result.demand, [
    { variant: 'v1', quantity: 5 },
    { variant: 'v2', quantity: 2 },
  ]);
  assert.equal(result.items[1].parts[0].quantity, 2);
});
test('mixed cart rejects aggregated overselling', () =>
  assert.throws(
    () =>
      resolveCart(
        [
          { type: 'single', id: 'mix', variant: 'v1', quantity: 9 },
          { type: 'combo', id: 'combo', quantity: 1 },
        ],
        singles,
        combos
      ),
    /Combined cart/
  ));
test('cart rejects invalid quantity and unknown product or variant', () => {
  assert.throws(() =>
    resolveCart(
      [{ type: 'single', id: 'mix', variant: 'v1', quantity: 0 }],
      singles,
      combos
    )
  );
  assert.throws(() =>
    resolveCart(
      [{ type: 'single', id: 'mix', variant: 'bad', quantity: 1 }],
      singles,
      combos
    )
  );
  assert.throws(() =>
    resolveCart([{ type: 'combo', id: 'bad', quantity: 1 }], singles, combos)
  );
});
test('invalid combo component count cannot create availability', () =>
  assert.equal(bundleAvailability([{ stock: 10, quantity: 0 }]), 0));
