import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPublicFeedConfig, loadPublicFeedConfig } from '../desktop/public-update-config.mjs';
import { checkGitHubVersion, createUpdateChecks, startupCheckEnabled } from '../desktop/update-checks.mjs';

const version = '0.3.31.2';
const github = createPublicFeedConfig({ feedBaseURL: '', publisherSpki: '' });
const release = { tag_name: 'v0.3.31.10', draft: false, prerelease: false, published_at: '2026-12-18T05:17:55Z' };
const response = fields => Response.json({ ...release, ...fields });
const advisory = { status: 'available', currentVersion: version, latestVersion: '0.3.31.10', source: 'github', canInstall: false };

function checks(overrides = {}) {
  return createUpdateChecks({
    version, config: github, packaged: true, enabled: () => true,
    updater: { cancel: () => true }, request: () => response(), ...overrides,
  });
}

test('launch default respects explicit opt-out, legacy manual mode and unreadable preferences', () => {
  assert.equal(startupCheckEnabled({}), true);
  assert.equal(startupCheckEnabled({ updateCheckMode: 'manual' }), false);
  assert.equal(startupCheckEnabled({ updateCheckMode: 'manual', checkForUpdatesOnStartup: true }), true);
  assert.equal(startupCheckEnabled({ checkForUpdatesOnStartup: true }, true), false);
  for (const value of [false, null, 1, 'true', {}]) {
    assert.equal(startupCheckEnabled({ checkForUpdatesOnStartup: value }), false);
  }
});

test('GitHub supplies only a numeric version, never an install offer, link or release text', async () => {
  const result = await checkGitHubVersion(version, undefined, () => response({
    body: 'ignored', assets: ['ignored'], html_url: 'https://other.invalid/', canInstall: true, offerId: 'ignored',
  }));
  assert.deepEqual(result, advisory);
  for (const tag_name of ['v0.3.31.2', 'v0.3.31', 'v0.3.30.99']) {
    assert.equal((await checkGitHubVersion(version, undefined, () => response({ tag_name }))).status, 'current');
  }
  assert.equal((await checkGitHubVersion(version, undefined, () => response({ tag_name: 'v0.3.32' }))).status, 'available');
});

test('reject unpublished, noncanonical and invalid release data', async () => {
  for (const fields of [
    { draft: true }, { prerelease: true }, { draft: undefined }, { published_at: null }, { published_at: '1' },
    ...[null, 3, '0.3.32', 'v0.3.032', 'v0.3.32.0', 'v0.3.32-beta', 'v0.3.32 ', 'v0.3.31.3.1'].map(tag_name => ({ tag_name })),
  ]) {
    assert.equal((await checkGitHubVersion(version, undefined, () => response(fields))).code, 'INVALID_RELEASE');
  }
});

test('reject partial, oversized, malformed and unsuccessful responses and sanitize failures', async () => {
  for (const [body, code] of [
    [new Response(null, { status: 404 }), 'NO_RELEASE'],
    ...[302, 403, 429, 503].map(status => [new Response(null, { status }), 'HTTP_ERROR']),
    [new Response('{'), 'INVALID_RESPONSE'],
    [new Response(Uint8Array.of(0xff)), 'INVALID_RESPONSE'],
    [new Response('{}', { headers: { 'Content-Length': '300' } }), 'INVALID_RESPONSE'],
    [new Response(new Uint8Array(256 * 1024 + 1)), 'RESPONSE_TOO_LARGE'],
  ]) {
    assert.equal((await checkGitHubVersion(version, undefined, () => body)).code, code);
  }
  for (const code of ['TIMEOUT', 'NETWORK_ERROR', 'TLS_POLICY_UNAVAILABLE', 'unknown']) {
    const result = await checkGitHubVersion(version, undefined, () => { throw Object.assign(new Error('private'), { code }); });
    assert.equal(result.code, code === 'unknown' ? 'INVALID_RESPONSE' : code);
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
});

test('only an explicit empty pair selects GitHub, never missing, duplicate or invalid packaged settings', async t => {
  const sourceRoot = await mkdtemp(path.join(tmpdir(), 'draftbound-advisory-'));
  t.after(() => rm(sourceRoot, { recursive: true, force: true }));
  await mkdir(path.join(sourceRoot, 'desktop'));
  const file = path.join(sourceRoot, 'desktop/public-feed.json');
  let requests = 0;
  for (const content of [undefined, '{}', '{"feedBaseURL":"https://other.invalid/","feedBaseURL":"","publisherSpki":""}',
    '{"feedBaseURL":"","publisherSpki":"x"}', '{"feedBaseURL":"","publisherSpki":"","extra":true}']) {
    if (content !== undefined) await writeFile(file, content);
    const service = checks({ config: await loadPublicFeedConfig({ sourceRoot }), request: () => { requests++; } });
    assert.equal(service.source, 'unavailable');
    assert.equal((await service.startup()).status, 'skipped');
    assert.equal((await service.check()).status, 'unavailable');
  }
  assert.equal(requests, 0);
  assert.equal(checks({ config: { ...github } }).source, 'unavailable');
  await writeFile(file, '{ "publisherSpki": "",\n "feedBaseURL": "" }');
  assert.equal(checks({ config: await loadPublicFeedConfig({ sourceRoot }) }).source, 'github');
});

test('automatic checks run just once, only in enabled packaged builds, with no late opt-in', async () => {
  for (const [packaged, allowed] of [[true, true], [false, true], [true, false]]) {
    let requests = 0, enabled = allowed;
    const service = checks({ packaged, enabled: () => enabled, request: () => { requests++; return response(); } });
    enabled = true;
    const [first, second] = await Promise.all([service.startup(), service.startup()]);
    const expected = packaged && allowed ? 1 : 0;
    assert.equal(first.status, expected ? 'available' : 'skipped');
    assert.equal(second.status, 'skipped');
    assert.equal((await service.startup()).status, 'skipped');
    assert.equal(requests, expected);
    assert.deepEqual(await service.check(), advisory);
    assert.equal(requests, expected + 1);
  }
});

test('manual-first consumes the automatic check and shared requests have exactly one owner', async () => {
  const first = checks();
  assert.deepEqual(await first.check(), advisory);
  assert.equal((await first.startup()).status, 'skipped');
  const delayed = Promise.withResolvers();
  let requests = 0;
  const service = checks({ request: () => { requests++; return delayed.promise; } });
  const automatic = service.startup();
  const manual = service.check();
  assert.equal((await service.check()).code, 'BUSY');
  service.stopStartup();
  delayed.resolve(response());
  assert.equal((await automatic).status, 'skipped');
  assert.deepEqual(await manual, advisory);
  assert.equal(requests, 1);
});

test('opt-out aborts unclaimed requests and navigation cancels even a claimed check', async () => {
  for (const claimed of [false, true]) {
    const delayed = Promise.withResolvers();
    let signal;
    const service = checks({ request: controllerSignal => { signal = controllerSignal; return delayed.promise; } });
    const automatic = service.startup();
    const manual = claimed && service.check();
    if (claimed) service.cancel();
    else service.stopStartup();
    assert.equal(signal.aborted, true);
    delayed.resolve(response());
    assert.equal((await automatic).status, 'skipped');
    if (claimed) assert.equal((await manual).code, 'ABORTED');
    assert.equal((await service.startup()).status, 'skipped');
  }
});

test('a configured feed never falls back to GitHub and only explicit checks can create an offer', async () => {
  const { publicKey } = generateKeyPairSync('ml-dsa-87');
  const config = createPublicFeedConfig({
    feedBaseURL: 'https://updates.example.test/', publisherSpki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  });
  const offer = { status: 'available', latestVersion: '0.3.32', canInstall: true, offerId: 'signed-only' };
  let requests = 0, offers = 0;
  const service = result => checks({
    config, request: () => { requests++; },
    adapter: { fetchUpdateImpl: async () => result },
    updater: { check: () => { offers++; return offer; } },
  });
  const failure = { status: 'unavailable', code: 'INVALID_RELEASE' };
  assert.deepEqual(await service(failure).startup(), failure);
  assert.deepEqual(await service(offer).startup(), { status: 'available', latestVersion: '0.3.32', currentVersion: version,
    canInstall: false, source: 'signed' });
  assert.equal(offers, 0);
  const delayed = Promise.withResolvers();
  const signed = service(delayed.promise);
  const startup = signed.startup();
  const manual = signed.check();
  assert.equal((await signed.check()).code, 'BUSY');
  assert.equal(offers, 0);
  delayed.resolve(offer);
  assert.equal((await startup).status, 'skipped');
  assert.equal(await manual, offer);
  assert.equal(offers, 1);
  assert.equal(requests, 0);
});
