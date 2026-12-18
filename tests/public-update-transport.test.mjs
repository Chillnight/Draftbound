import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requestPublicUpdate } from '../desktop/public-update-transport.mjs';

test('public update transport accepts only absolute HTTPS URLs without credentials, queries or fragments', async () => {
  for (const input of [
    'latest.json',
    'http://updates.invalid/latest.json',
    'https://owner:secret@updates.invalid/latest.json',
    'https://updates.invalid/latest.json?personal=true',
    'https://updates.invalid/latest.json#untrusted',
  ]) {
    await assert.rejects(requestPublicUpdate(input), { code: 'INVALID_RESPONSE' });
  }
});

test('public update requests require a bounded deadline', async () => {
  await assert.rejects(requestPublicUpdate('https://updates.invalid/latest.json', { timeoutMs: Infinity }), RangeError);
});

test('a cancelled public update request reports cancellation', async () => {
  const signal = AbortSignal.abort();
  await assert.rejects(requestPublicUpdate('https://updates.invalid/latest.json', { signal }), { code: 'ABORTED' });
});
