import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUser } from '../src/users.ts';
import { describeUser } from '../src/describe.ts';

test('createUser stores the email', () => {
  const u = (createUser as (n: string, e: string) => { email?: string })('Mona', 'mona@example.com');
  assert.equal(u.email, 'mona@example.com');
});
test('describeUser shows the email in angle brackets', () => {
  assert.equal(describeUser({ id: 7, name: 'Ali', email: 'ali@example.com' } as never), '#7 Ali <ali@example.com>');
});
