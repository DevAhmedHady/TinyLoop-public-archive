import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvLine } from '../lib/csv.js';

test('plain fields', () => assert.deepEqual(parseCsvLine('a,b,c'), ['a', 'b', 'c']));
test('quoted comma', () => assert.deepEqual(parseCsvLine('1,"Cairo, Egypt",3'), ['1', 'Cairo, Egypt', '3']));
test('doubled quote', () => assert.deepEqual(parseCsvLine('"say ""hi""",x'), ['say "hi"', 'x']));
test('empty fields', () => assert.deepEqual(parseCsvLine(',,'), ['', '', '']));
