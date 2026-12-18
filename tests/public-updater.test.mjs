import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createPublicFeedConfig, PUBLIC_UPDATE_POLICY } from '../desktop/public-update-config.mjs';
import { signPublicUpdateEnvelope } from '../desktop/public-update-metadata.mjs';
import { createPublicUpdateAdapter } from '../desktop/public-update-feed.mjs';
import { createPublicUpdater } from '../desktop/public-updater.mjs';
import { createUpdateCommit } from '../desktop/update-bridge.mjs';
import { createUpdateStaging } from '../desktop/update-staging.mjs';
import { canHandOffUpdate, launchInteractiveSetup } from '../desktop/update-launch.mjs';

const keys = generateKeyPairSync('ml-dsa-87');
const feedBaseURL = 'https://updates.example.test/stable/';
const config = createPublicFeedConfig({ feedBaseURL, publisherSpki: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') });
const version = '0.3.30.10';
const data = Buffer.alloc(512);
data.write('MZ');
data.writeUInt32LE(128, 60);
data.write('PE\0\0', 128);
data.writeUInt16LE(0x014c, 132);
const now = 1800000000000;
function sign(version) {
  return signPublicUpdateEnvelope({
    ...PUBLIC_UPDATE_POLICY, sourceId: config.id, version, fileName: 'Draftbound-' + version + '-Setup.exe',
    size: data.length, sha384: createHash('sha384').update(data).digest('hex'),
    publishedAt: now, expiresAt: now + 60_000, changelog: 'A new chapter.',
  }, keys.privateKey, config, now);
}

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'public-updates-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = path.join(root, 'cache');
  const log = [];
  const state = { allowed: true, project: 'book', now, busy: false, input: true, releases: [], paths: [] };
  const manifest = options.manifest ?? sign(options.latest ?? version);
  const adapter = createPublicUpdateAdapter({
    now: () => state.now,
    request: async (url, args) => {
      assert.deepEqual(Object.keys(args).sort(), ['signal', 'timeoutMs']);
      assert.ok(url.href.startsWith(feedBaseURL));
      if (url.pathname.endsWith('latest.json')) {
        log.push('check');
        return options.metadata?.() ?? new Response(JSON.stringify(manifest));
      }
      assert.equal(url.href, feedBaseURL + 'Draftbound-' + version + '-Setup.exe');
      log.push('download');
      return options.asset?.() ?? new Response(data);
    },
  });
  const control = createUpdateCommit({
    window: { isDestroyed: () => false, setEnabled: value => { state.input = value; } },
    serial: fn => Promise.resolve().then(() => { options.onQueue?.(state); return fn(); }),
    busy: () => state.busy,
    checkStorage: () => { log.push('storage'); },
    backup: reason => { assert.equal(reason, 'before-update'); log.push('save'); return options.backup?.(); },
    engineBackup: (reason, opts) => {
      assert.equal(reason, 'before-update');
      assert.deepEqual(opts, { required: true });
      log.push('backup');
      return options.engineBackup?.(state);
    },
    close: () => log.push('close'),
  });
  const updater = createPublicUpdater({
    currentVersion: '0.3.30.4', config: options.config ?? config, adapter, staging: createUpdateStaging(cache),
    canInstall: () => state.allowed, projectIdentity: () => state.project,
    commit: control.commit, now: () => state.now,
    checkSignature: async executable => { state.paths.push(executable); await options.windowsCheck?.(); },
    launch: async executable => {
      assert.equal(executable, state.paths[0]);
      assert.equal(state.input, false);
      log.push('launch');
      await options.launch?.();
    },
    progress: info => state.releases.push(info),
  });
  async function ready() {
    const offer = await updater.check();
    assert.equal(offer.status, 'available');
    const args = [offer.offerId, offer.latestVersion];
    assert.deepEqual(await updater.download(...args), { status: 'ready' });
    return args;
  }
  return { updater, state, log, ready, cache, control };
}

test('click, signed release, one installation action, required backups, spawn, then ordinary close', async t => {
  const { log, updater, state, ready, control } = await fixture(t);
  assert.deepEqual(log, []);
  const args = await ready();
  assert.equal(state.releases.at(-1).percent, 100);
  assert.equal(state.releases.at(-1).offerId, args[0]);
  const pending = updater.install(...args);
  assert.equal(control.preparing, true);
  assert.equal((await updater.install(...args)).code, 'BUSY');
  assert.equal((await updater.check()).code, 'BUSY');
  assert.equal((await pending).opened, true);
  assert.deepEqual(log, ['check', 'download', 'storage', 'save', 'backup', 'storage', 'launch']);
  await nextTurn();
  assert.equal(log.at(-1), 'close');
  assert.equal(control.restoreAfterVeto(), true);
  assert.equal(state.input, true);
  assert.equal((await updater.install(...args)).code, 'ALREADY_LAUNCHED');
  assert.equal(log.filter(v => v === 'launch').length, 1);
});

test('same-version recheck invalidates the first offer and hides all sensitive fields', async t => {
  const { updater, log } = await fixture(t);
  const first = await updater.check();
  const second = await updater.check();
  assert.notEqual(first.offerId, second.offerId);
  assert.deepEqual(Object.keys(first).sort(), ['assetSize','canInstall','changelog','currentVersion','latestVersion','offerId','status']);
  assert.equal(updater.cancel(first.offerId), false);
  assert.equal((await updater.download(first.offerId, version)).code, 'INVALID_RELEASE');
  assert.equal((await updater.download(second.offerId, '0.3.31')).code, 'INVALID_RELEASE');
  assert.equal((await updater.install(second.offerId, version)).opened, false);
  assert.deepEqual(log, ['check', 'check']);
});

test('a queued project switch or unfinished restore blocks the backup before any writes', async t => {
  for (const onQueue of [state => { state.project = 'changed'; }, state => { state.busy = true; }]) {
    const { updater, state, log, ready } = await fixture(t, { onQueue });
    const args = await ready();
    assert.equal((await updater.install(...args)).opened, false);
    assert.equal(state.input, true);
    assert.deepEqual(log, ['check', 'download']);
  }
});

test('dismissal during backup cancels dispatch without skipping the ordinary close path', async t => {
  const { updater, state, ready, log } = await fixture(t, { backup: () => updater.cancel() });
  const args = await ready();
  assert.equal((await updater.install(...args)).code, 'ABORTED');
  assert.equal(state.input, true);
  assert.ok(!log.includes('launch'));
  assert.ok(!log.includes('close'));
});

test('unconfigured sources, unsupported targets and non-newer offers never start a download', async t => {
  const empty = await fixture(t, { config: createPublicFeedConfig({ feedBaseURL: '', publisherSpki: '' }) });
  assert.equal((await empty.updater.check()).code, 'FEED_NOT_CONFIGURED');
  assert.deepEqual(empty.log, []);
  const unsupported = await fixture(t);
  unsupported.state.allowed = false;
  const offer = await unsupported.updater.check();
  assert.equal(offer.canInstall, false);
  assert.equal((await unsupported.updater.download(offer.offerId, version)).code, 'TARGET_UNAVAILABLE');
  for (const latest of ['0.3.30.4', '0.3.30', '0.3.29.99']) {
    const { updater } = await fixture(t, { latest });
    assert.equal((await updater.check()).status, 'current');
  }
});

test('missing, malformed and oversized metadata fail closed', async t => {
  for (const [metadata, expected] of [
    [() => new Response(null, { status: 404 }), 'NO_RELEASE'],
    [() => new Response('{}'), 'INVALID_RELEASE'],
    [() => new Response(Buffer.alloc(132000)), 'RESPONSE_TOO_LARGE'],
    [() => new Response('bad', { headers: { 'content-encoding': 'gzip' } }), 'INVALID_RESPONSE'],
  ]) {
    const { updater } = await fixture(t, { metadata });
    assert.equal((await updater.check()).code, expected);
  }
});

test('aborted check and interrupted download cannot leave an installable offer', async t => {
  const { updater } = await fixture(t);
  const checking = updater.check();
  updater.cancel();
  assert.equal((await checking).code, 'ABORTED');
  const offer = await updater.check();
  const pending = updater.download(offer.offerId, version);
  assert.equal((await updater.download(offer.offerId, version)).code, 'BUSY');
  updater.cancel(offer.offerId);
  assert.equal((await pending).code, 'ABORTED');
  assert.equal((await updater.install(offer.offerId, version)).opened, false);
});

test('invalid installer response, digest or Windows signature cleans the attempt', async t => {
  for (const options of [
    { asset: () => new Response(Buffer.alloc(data.length)) },
    { asset: () => new Response(data.subarray(5)) },
    { asset: () => new Response(data, { headers: { 'content-range': 'bytes 0-511/512' } }) },
    { windowsCheck: () => { throw new Error('Rejected'); } },
  ]) {
    const { updater, cache } = await fixture(t, options);
    const offer = await updater.check();
    assert.equal((await updater.download(offer.offerId, version)).status, 'unavailable');
    assert.deepEqual(await readdir(cache), []);
  }
});

for (const [name, options, change, reason] of [
  ['legacy save', { backup() { throw new Error(); } }, null, 'BACKUP_FAILED'],
  ['required backup', { engineBackup() { throw new Error(); } }, null, 'BACKUP_FAILED'],
  ['registration changed during backup', { engineBackup(state) { state.allowed = false; } }, null, 'TARGET_UNAVAILABLE'],
  ['project switch', {}, state => { state.project = 'other'; }, 'SAVE_FAILED'],
  ['expiration', {}, state => { state.now += 60_001; }, 'INVALID_RELEASE'],
  ['storage change', {}, state => { state.busy = true; }, 'BUSY'],
  ['staged bytes changed', {}, state => writeFile(state.paths[0], Buffer.alloc(data.length)), 'INVALID_RELEASE'],
  ['setup launch failed', { launch() { throw new Error(); } }, null, 'LAUNCH_FAILED'],
]) {
  test(name + ' keeps the editor open', async t => {
    const { updater, state, ready, log, control } = await fixture(t, options);
    const args = await ready();
    await change?.(state);
    assert.deepEqual(await updater.install(...args), { opened: false, code: reason });
    await nextTurn();
    assert.equal(control.locked, false);
    assert.equal(state.input, true);
    assert.ok(!log.includes('close'));
    if (reason !== 'LAUNCH_FAILED') assert.ok(!log.includes('launch'));
  });
}

test('launch uses a verified absolute setup without shell, silent switches or path overrides', async () => {
  const file = path.resolve('Draftbound-0.3.30.10-Setup.exe');
  const child = new EventEmitter();
  let detached = false;
  child.unref = () => { detached = true; };
  const pending = launchInteractiveSetup(file, (executable, args, settings) => {
    assert.equal(executable, file);
    assert.deepEqual(args, []);
    assert.deepEqual(settings, { cwd: path.dirname(file), detached: true, stdio: 'ignore', shell: false, windowsHide: false });
    return child;
  });
  assert.equal(detached, false);
  child.emit('spawn');
  await pending;
  assert.equal(detached, true);
  await assert.rejects(launchInteractiveSetup('relative.exe'));
  const failed = launchInteractiveSetup(file, () => child);
  child.emit('error', new Error('Blocked'));
  await assert.rejects(failed, /Blocked/);
});

test('only an unambiguous per-user install in its actual directory is eligible', async () => {
  for (const directory of ['C:\\Apps\\Draftbound', 'E:\\Draftbound', 'F:\\Writing Apps\\Draftbound']) {
    const options = { packaged: true, platform: 'win32', arch: 'x64', portable: false, executable: directory + '\\Draftbound.exe',
      readPath: hive => hive === 'HKCU' ? directory.toLowerCase() + '\\' : null, account: () => 'False' };
    assert.equal(await canHandOffUpdate(options), true);
    for (const invalid of [{ packaged:false }, { portable:true }, { arch:'arm64' }, { account: () => 'True' },
      { readPath: () => directory }, { readPath: () => null }, { readPath: hive => hive === 'HKCU' ? 'C:\\Elsewhere' : null }]) {
      assert.equal(await canHandOffUpdate({ ...options, ...invalid }), false);
    }
  }
});
