import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPublicFeedConfig } from '../desktop/public-update-config.mjs';
import { PUBLIC_UPDATE_POLICY, signPublicUpdateEnvelope } from '../desktop/public-update-metadata.mjs';
import { createPublicUpdateAdapter } from '../desktop/public-update-feed.mjs';
import { createUpdateChecks } from '../desktop/update-checks.mjs';

const now = 1_800_000_000_000;
const feedBaseURL = 'https://github.com/Chillnight/Draftbound/releases/download/';
const { privateKey, publicKey } = generateKeyPairSync('ml-dsa-87');
const publisherSpki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const config = createPublicFeedConfig({ feedBaseURL, publisherSpki });
const currentVersion = '0.3.32';
const version = '0.3.33.1';
const installerName = `Draftbound-${version}-Setup.exe`;
const installer = Buffer.alloc(140, 32);
installer.write('MZ');
installer.writeUInt32LE(128, 60);
installer.write('PE\0\0', 128);
installer.writeUInt16LE(0x014c, 132);
const sha384 = bytes => createHash('sha384').update(bytes).digest('hex');

function manifest(releaseVersion = version, edits = {}) {
  return signPublicUpdateEnvelope({
    ...PUBLIC_UPDATE_POLICY, sourceId: config.id, version: releaseVersion,
    fileName: `Draftbound-${releaseVersion}-Setup.exe`, size: installer.length,
    sha384: sha384(installer), publishedAt: now, expiresAt: now + 86_400_000, changelog: '', ...edits,
  }, privateKey, config, now);
}

const json = value => Response.json(value);
const binary = bytes => new Response(bytes, { headers: { 'content-length': String(bytes.length) } });

function fixture(releaseVersion = version, signed = manifest(releaseVersion)) {
  const urls = [];
  let latest = releaseVersion;
  const adapter = createPublicUpdateAdapter({
    request: async () => { throw new Error('direct request must not be used'); },
    requestRelease: async () => json({ tag_name: 'v' + latest, draft: false, prerelease: false,
      published_at: '2026-12-19T05:17:55Z', assets: [{ browser_download_url: 'https://ignored.invalid/' }] }),
    requestAsset: async (requestedVersion, kind) => {
      urls.push([requestedVersion, kind]);
      if (kind === 'manifest') return json(signed);
      return binary(installer);
    },
    now: () => now,
  });
  return { adapter, urls, moveLatest: next => { latest = next; } };
}

test('GitHub release tag must exactly match a valid signed manifest version', async () => {
  assert.equal(config.configured, true);
  const { adapter, urls } = fixture();
  const offer = await adapter.fetchUpdateImpl(currentVersion, { releaseConfig: config });
  assert.equal(offer.status, 'available');
  assert.equal(offer.latestVersion, version);
  assert.deepEqual(urls, [[version, 'manifest']]);

  for (const [tag, payloadVersion] of [['v0.3.33.1', '0.3.33.2'], ['v0.3.33.2', '0.3.33.1']]) {
    const mismatch = fixture(tag.slice(1), manifest(payloadVersion));
    assert.equal((await mismatch.adapter.fetchUpdateImpl(currentVersion, { releaseConfig: config })).code, 'INVALID_RELEASE');
  }
});

test('reject malformed or missing GitHub release data and missing manifest', async () => {
  for (const response of [new Response('{'), new Response(null, { status: 404 }),
    json({ tag_name: 'v0.3.33', draft: true, prerelease: false, published_at: '2026-12-19T05:17:55Z' })]) {
    const adapter = createPublicUpdateAdapter({ request: async () => assert.fail(), requestRelease: async () => response,
      requestAsset: async () => assert.fail(), now: () => now });
    assert.notEqual((await adapter.fetchUpdateImpl(currentVersion, { releaseConfig: config })).status, 'available');
  }
  const adapter = createPublicUpdateAdapter({ request: async () => assert.fail(),
    requestRelease: async () => json({ tag_name: `v${version}`, draft: false, prerelease: false,
      published_at: '2026-12-19T05:17:55Z' }),
    requestAsset: async (_releaseVersion, kind) => kind === 'manifest' ? new Response(null, { status: 404 }) : assert.fail(),
    now: () => now });
  assert.equal((await adapter.fetchUpdateImpl(currentVersion, { releaseConfig: config })).code, 'NO_RELEASE');
});

test('installer download remains pinned to the checked version when latest moves', async t => {
  const { adapter, urls, moveLatest } = fixture();
  const offer = await adapter.fetchUpdateImpl(currentVersion, { releaseConfig: config });
  moveLatest('0.3.33.2');
  const directory = await mkdtemp(path.join(os.tmpdir(), 'draftbound-update-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const result = await adapter.downloadUpdateImpl(offer, directory, { currentVersion, releaseConfig: config });
  assert.equal(result.fileName, installerName);
  assert.deepEqual(await readFile(result.path), installer);
  assert.deepEqual(urls, [[version, 'manifest'], [version, 'installer']]);
});

test('cancellation while reading the release is reported as aborted', async () => {
  const pending = Promise.withResolvers();
  const controller = new AbortController();
  const adapter = createPublicUpdateAdapter({ request: async () => assert.fail(),
    requestRelease: async signal => { signal.addEventListener('abort', () => pending.resolve(new Response(null, { status: 500 })), { once: true }); return pending.promise; },
    requestAsset: async () => assert.fail(), now: () => now });
  const check = adapter.fetchUpdateImpl(currentVersion, { releaseConfig: config, signal: controller.signal });
  controller.abort();
  assert.equal((await check).code, 'ABORTED');
});

test('startup reports an advisory only and explicit check reserves the signed offer', async () => {
  const { adapter } = fixture();
  let reservations = 0;
  const offer = { status: 'available', latestVersion: version, canInstall: true, offerId: 'ephemeral' };
  const checks = createUpdateChecks({ version: currentVersion, config, packaged: true, enabled: () => true,
    adapter, updater: { check: () => { reservations++; return offer; }, cancel: () => true } });
  const startup = await checks.startup();
  assert.equal(startup.source, 'github-signed');
  assert.equal(startup.offerId, undefined);
  assert.equal(startup.canInstall, false);
  assert.equal(reservations, 0);
  assert.equal(await checks.check(), offer);
  assert.equal(reservations, 1);
});
