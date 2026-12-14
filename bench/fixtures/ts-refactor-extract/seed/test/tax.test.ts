import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { invoiceTotal } from '../src/invoice.ts';
import { reportLine } from '../src/report.ts';

test('behaviour is unchanged', () => {
  assert.equal(invoiceTotal(100), 114);
  assert.equal(reportLine('A', 10.5), 'A: net 10.5, tax 1.47');
});
test('computeTax lives in src/tax.ts and both files use it', async () => {
  const mod = await import('../src/tax.ts');
  assert.equal(mod.computeTax(10.5), 1.47);
  for (const f of ['src/invoice.ts', 'src/report.ts']) {
    const src = fs.readFileSync(f, 'utf8');
    assert.match(src, /computeTax/, f);
    assert.doesNotMatch(src, /0\.14/, f);
  }
});
