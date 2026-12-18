import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPublicFeedConfig, loadPublicFeedConfig } from '../desktop/public-update-config.mjs';
import {
  MAX_PUBLIC_ENVELOPE_BYTES, PUBLIC_METADATA_LIFETIME_MS, PUBLIC_UPDATE_POLICY,
  parsePublicUpdateEnvelope, signPublicUpdateEnvelope, verifyPublicUpdateEnvelope,
} from '../desktop/public-update-metadata.mjs';
import { MAX_INSTALLER_BYTES } from '../desktop/updater.mjs';

const now = 1_800_000_000_000;
const version = '0.3.27.10';
const fileName = 'Draftbound-' + version + '-Setup.exe';
const feedBaseURL = 'https://updates.example.test/draftbound/';
const { privateKey, publicKey } = generateKeyPairSync('ml-dsa-87');
const publisherSpki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const config = createPublicFeedConfig({ feedBaseURL, publisherSpki });
const bytes = Buffer.alloc(140, 32);
bytes.write('MZ');
bytes.writeUInt32LE(128, 60);
bytes.write('PE\0\0', 128);
bytes.writeUInt16LE(0x014c, 132);
const digest = value => createHash('sha384').update(value).digest('hex');
const defaultPayload = {
  ...PUBLIC_UPDATE_POLICY, sourceId: config.id, version, fileName, size: bytes.length, sha384: digest(bytes),
  publishedAt: now, expiresAt: now + 24 * 60 * 60 * 1000, changelog: 'Synthetic release <img src=private>',
};

function envelope(edits = {}, signingConfig = config) {
  return signPublicUpdateEnvelope({ ...defaultPayload, ...edits }, privateKey, signingConfig, now);
}

function rawSign(value, signingKey = privateKey) {
  const raw = Buffer.isBuffer(value) ? value : Buffer.from(typeof value === 'string' ? value : JSON.stringify(value));
  return { payload: raw.toString('base64'), signature: sign(null, raw, signingKey).toString('base64') };
}

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'draftbound-public-update-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('only canonical HTTPS directory and ML-DSA-87 settings become trusted', async t => {
  assert.equal(config.configured, true);
  assert.match(config.id, /^[0-9a-f]{96}$/);
  assert.equal(createPublicFeedConfig({ feedBaseURL: '', publisherSpki: '' }).code, 'FEED_NOT_CONFIGURED');
  for (const invalidURL of [
    'https://localhost/', 'https://localhost.localhost/', 'https://192.0.2.1/', 'https://127.1/',
    'https://[::1]/', 'https://updates.example.test:443/', 'https://updates.example.test:8443/',
    'https://UPDATES.example.test/', 'https://updates.example.test./', 'https://user@updates.example.test/',
    'https://updates.example.test/../', 'https://updates.example.test/%2e%2e/', 'https://updates.example.test/a%2fb/',
    'https://updates.example.test/a\\b/', 'https://updates.example.test/path', 'https://updates.example.test/?flag',
    'https://updates.example.test/#fragment', 'https://updates.example.test//', 'http://updates.example.test/',
  ]) {
    assert.equal(createPublicFeedConfig({ feedBaseURL: invalidURL, publisherSpki }).code, 'INVALID_FEED_CONFIG', invalidURL);
  }
  const wrongKey = generateKeyPairSync('ml-dsa-65').publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  for (const invalid of [
    { feedBaseURL, publisherSpki: wrongKey }, { feedBaseURL, publisherSpki: publisherSpki + '\n' },
    { feedBaseURL, publisherSpki, owner: 'Example' }, { feedBaseURL, publisherSpki: '' },
  ]) assert.equal(createPublicFeedConfig(invalid).configured, false);
  const directory = await fixture(t);
  await writeFile(path.join(directory, 'release-repository.json'), JSON.stringify({ owner: 'Example', repository: 'Draftbound' }));
  assert.equal((await loadPublicFeedConfig({ sourceRoot: directory, configDir: directory })).code, 'FEED_NOT_CONFIGURED');
  await mkdir(path.join(directory, 'desktop'));
  await writeFile(path.join(directory, 'desktop/public-feed.json'), JSON.stringify({ feedBaseURL, publisherSpki }));
  assert.equal((await loadPublicFeedConfig({ sourceRoot: directory })).id, config.id);
});

test('publisher and consumer share a strict, bounded signed payload', () => {
  const signed = envelope();
  assert.deepEqual(verifyPublicUpdateEnvelope(signed, config, now), defaultPayload);
  assert.deepEqual(parsePublicUpdateEnvelope(Buffer.from(JSON.stringify({ signature: signed.signature, payload: signed.payload }, null, 2))), signed);
  assert.throws(() => parsePublicUpdateEnvelope(Buffer.from(JSON.stringify({ ...signed, extra: true }))), { code: 'INVALID_RELEASE' });
  assert.throws(() => parsePublicUpdateEnvelope(Buffer.from('{"payload":"' + signed.payload + '","payload":"' + signed.payload + '"}')), { code: 'INVALID_RELEASE' });
  const differentKey = generateKeyPairSync('ml-dsa-87').privateKey;
  assert.throws(() => signPublicUpdateEnvelope(defaultPayload, differentKey, config, now), { code: 'INVALID_RELEASE' });
  const otherHost = createPublicFeedConfig({ feedBaseURL: 'https://other.example.test/', publisherSpki });
  const tampered = { ...signed, payload: Buffer.from(JSON.stringify({ ...defaultPayload, size: 200 })).toString('base64') };
  for (const candidate of [
    tampered, { ...signed, payload: signed.payload + '\n' }, { ...signed, signature: signed.signature.slice(4) },
    rawSign({ ...defaultPayload, sourceId: otherHost.id }), rawSign({ ...defaultPayload, product: 'alt' }),
    rawSign({ ...defaultPayload, target: 'linux-x64' }), rawSign({ ...defaultPayload, channel: 'beta' }),
    rawSign({ ...defaultPayload, fileName: '../' + fileName }), rawSign({ ...defaultPayload, fileName: 'https://evil.example.test/' + fileName }),
    rawSign({ ...defaultPayload, fileName: fileName + ':stream' }), rawSign({ ...defaultPayload, size: 63 }),
    rawSign({ ...defaultPayload, size: MAX_INSTALLER_BYTES + 1 }), rawSign({ ...defaultPayload, size: 140.5 }),
    rawSign({ ...defaultPayload, sha384: 'A'.repeat(96) }), rawSign({ ...defaultPayload, sha384: defaultPayload.sha384 + '\n' }),
    rawSign({ ...defaultPayload, expiresAt: now }), rawSign({ ...defaultPayload, publishedAt: now + 300_001 }),
    rawSign({ ...defaultPayload, expiresAt: now + PUBLIC_METADATA_LIFETIME_MS + 1 }), rawSign({ ...defaultPayload, changelog: 'a'.repeat(65_537) }),
    rawSign({ ...defaultPayload, changelog: '\n'.repeat(65_536) }), rawSign({ ...defaultPayload, changelog: '\ud800' }),
    rawSign({ ...defaultPayload, extra: true }), rawSign(JSON.stringify(defaultPayload, null, 2)),
    rawSign(JSON.stringify(defaultPayload).replace('"schemaVersion":1,', '"schemaVersion":1,"schemaVersion":1,')),
    rawSign(Buffer.from([0xc3, 0x28])),
    ...['v0.3.27', '0.03.27', '0.3.27.0', '0.3.27.01', '0.3.65536', '0.3.27\n', '0.3.27+other', '0.3.27-beta.1']
      .map(value => rawSign({ ...defaultPayload, version: value, fileName: 'Draftbound-' + value + '-Setup.exe' })),
  ]) assert.throws(() => verifyPublicUpdateEnvelope(candidate, config, now), { code: 'INVALID_RELEASE' });
  assert.throws(() => verifyPublicUpdateEnvelope(signed, otherHost, now), { code: 'INVALID_RELEASE' });
});
