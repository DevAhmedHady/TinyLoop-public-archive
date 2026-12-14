import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as f from '../src/format.ts';

test('formatDate', () => assert.equal(f.formatDate(new Date(Date.UTC(2026, 0, 5))), '2026-01-05'));
test('formatMoney groups thousands and keeps two decimals', () => {
  const fm = (f as Record<string, unknown>).formatMoney as (a: number, c: string) => string;
  assert.equal(typeof fm, 'function');
  assert.equal(fm(1234.5, 'EGP'), 'EGP 1,234.50');
  assert.equal(fm(0, 'USD'), 'USD 0.00');
  assert.equal(fm(-9876543.219, 'EUR'), 'EUR -9,876,543.22');
});
