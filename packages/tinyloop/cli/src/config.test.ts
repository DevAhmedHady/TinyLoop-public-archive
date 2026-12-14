import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, connectionFor, DEFAULT_CONFIG, mergeConfig } from './config.js';
import { PREFIX } from './prefix.js';
import { Conversation } from './provider/chat.js';

test('apiKeyEnv: empty means no key; a set variable becomes the API key', () => {
  assert.deepEqual(connectionFor(DEFAULT_CONFIG), {});
  const config = mergeConfig({ apiKeyEnv: 'TL_TEST_KEY', baseUrl: 'https://api.example.com/v1' });
  assert.deepEqual(connectionFor(config, { TL_TEST_KEY: ' sk-test-1 ' }), { apiKey: 'sk-test-1' });
  assert.throws(() => connectionFor(config, {}), (err: unknown) => err instanceof ConfigError && /TL_TEST_KEY is not set/.test(err.message));
});

test('apiKeyEnv does not change the request body', () => {
  const plain = new Conversation({ ...DEFAULT_CONFIG }, PREFIX);
  const keyed = new Conversation(mergeConfig({ apiKeyEnv: 'TL_TEST_KEY' }), PREFIX, fetch, { apiKey: 'sk-test-1' });
  plain.addUser('hi');
  keyed.addUser('hi');
  assert.equal(keyed.body(), plain.body());
  assert.ok(!keyed.body().includes('sk-test-1'));
});
