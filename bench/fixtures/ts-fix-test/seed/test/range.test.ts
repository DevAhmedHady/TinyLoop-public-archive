import { test } from 'node:test';
import assert from 'node:assert/strict';
import { range } from '../src/range.ts';

test('range is inclusive', () => assert.deepEqual(range(1, 4), [1, 2, 3, 4]));
test('single value', () => assert.deepEqual(range(3, 3), [3]));
test('empty when start > end', () => assert.deepEqual(range(5, 2), []));
