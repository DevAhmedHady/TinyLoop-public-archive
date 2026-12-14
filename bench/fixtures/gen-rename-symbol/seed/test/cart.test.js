import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as cart from '../lib/cart.js';
import { checkout } from '../lib/checkout.js';

test('calculateTotal exists', () => assert.equal(cart.calculateTotal([{ price: 2, qty: 3 }]), 6));
test('checkout still works', () => assert.equal(checkout([{ price: 1, qty: 1 }]).total, 1));
test('old name is gone', () => {
  for (const f of ['lib/cart.js', 'lib/checkout.js', 'lib/summary.js']) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /calcTotal/, f);
});
