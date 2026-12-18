import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createUpdateStaging } from '../desktop/update-staging.mjs';

const VERSION = '0.3.30.4';
const FILE_NAME = `Draftbound-${VERSION}-Setup.exe`;
const digest = bytes => createHash('sha384').update(bytes).digest('hex');

function syntheticInstaller() {
  const bytes = Buffer.alloc(256, 0x41);
  bytes.write('MZ', 0, 'ascii');
  bytes.writeUInt32LE(128, 0x3c);
  bytes.write('PE\0\0', 128, 'binary');
  bytes.writeUInt16LE(0x8664, 132);
  return bytes;
}

function releaseFor(bytes = syntheticInstaller(), edits = {}) {
  return {
    fileName: FILE_NAME,
    assetSize: bytes.length,
    sha384: digest(bytes),
    latestVersion: VERSION,
    ...edits,
  };
}

async function fixture(t) {
  const outer = await mkdtemp(path.join(os.tmpdir(), 'draftbound-update-staging-'));
  const root = path.join(outer, 'cache');
  await mkdir(root);
  t.after(() => rm(outer, { recursive: true, force: true }));
  return { outer, root };
}

async function writeAttempt(attempt, bytes = syntheticInstaller()) {
  const filePath = path.join(attempt.directory, FILE_NAME);
  await writeFile(filePath, bytes, { flag: 'wx' });
  return filePath;
}

async function markStale(attempt) {
  const markerPath = path.join(attempt.directory, '.draftbound-update-attempt');
  const marker = JSON.parse(await readFile(markerPath, 'utf8'));
  marker.createdAt = Date.now() - 8 * 24 * 60 * 60 * 1000;
  await writeFile(markerPath, `${JSON.stringify(marker)}\n`);
}

test('creates a fresh attempt and verifies signed size, SHA-384, and MZ/PE headers', async t => {
  const { root } = await fixture(t);
  const staging = createUpdateStaging(root);
  const attempt = await staging.create();
  const bytes = syntheticInstaller();
  const release = releaseFor(bytes);
  const filePath = await writeAttempt(attempt, bytes);

  assert.equal(path.dirname(attempt.directory).toLowerCase(), root.toLowerCase());
  assert.match(path.basename(attempt.directory), /^draftbound-update-[0-9a-f-]{36}$/u);
  assert.equal(await staging.verify(attempt, release), filePath);
  assert.equal(path.isAbsolute(filePath), true);
  assert.equal((await lstat(filePath)).nlink, 1);
});

test('prune is a no-op before the per-user staging root exists', async t => {
  const { root } = await fixture(t);
  const missingRoot = path.join(root, 'not-created-yet');
  assert.equal(await createUpdateStaging(missingRoot).prune(), 0);
});

test('rejects signed size, digest, PE header, and unsafe filename mismatches', async t => {
  const { root } = await fixture(t);
  const staging = createUpdateStaging(root);

  const sizeAttempt = await staging.create();
  const bytes = syntheticInstaller();
  await writeAttempt(sizeAttempt, bytes);
  const release = releaseFor(bytes);
  await assert.rejects(staging.verify(sizeAttempt, { ...release, assetSize: bytes.length + 1 }), { code: 'SIZE_MISMATCH' });
  assert.equal(await staging.discard(sizeAttempt, release), true);

  const hashAttempt = await staging.create();
  await writeAttempt(hashAttempt, bytes);
  await assert.rejects(staging.verify(hashAttempt, { ...release, sha384: '0'.repeat(96) }), { code: 'CHECKSUM_MISMATCH' });
  assert.equal(await staging.discard(hashAttempt, release), true);

  const peAttempt = await staging.create();
  const invalidPe = Buffer.alloc(256, 0x41);
  const invalidPeRelease = releaseFor(invalidPe);
  await writeAttempt(peAttempt, invalidPe);
  await assert.rejects(staging.verify(peAttempt, invalidPeRelease), { code: 'INVALID_PE' });
  assert.equal(await staging.discard(peAttempt, invalidPeRelease), true);

  const unsafeAttempt = await staging.create();
  await assert.rejects(staging.verify(unsafeAttempt, { ...release, fileName: '../outside.exe' }), { code: 'INVALID_RELEASE' });
  assert.equal(await staging.discard(unsafeAttempt), true);
});

test('rejects forged attempt handles and preserves unknown attempt entries', async t => {
  const { root } = await fixture(t);
  const staging = createUpdateStaging(root);
  const attempt = await staging.create();
  const bytes = syntheticInstaller();
  const release = releaseFor(bytes);
  const filePath = await writeAttempt(attempt, bytes);
  await assert.rejects(staging.verify({ directory: attempt.directory }, release), { code: 'UNSAFE_ATTEMPT' });
  assert.equal(await staging.discard({ directory: attempt.directory }, release), false);

  const unknownPath = path.join(attempt.directory, 'keep-this-note.txt');
  await writeFile(unknownPath, 'synthetic unknown entry');
  await assert.rejects(staging.verify(attempt, release), { code: 'UNSAFE_ATTEMPT' });
  assert.equal(await staging.discard(attempt, release), false);
  assert.equal(await readFile(filePath, 'hex'), bytes.toString('hex'));
  assert.equal(await readFile(unknownPath, 'utf8'), 'synthetic unknown entry');
});

test('rejects hard-linked installers and refuses to clean linked files', async t => {
  const { outer, root } = await fixture(t);
  const staging = createUpdateStaging(root);
  const attempt = await staging.create();
  const bytes = syntheticInstaller();
  const release = releaseFor(bytes);
  const filePath = await writeAttempt(attempt, bytes);
  const outsideLink = path.join(outer, 'preserved-installer-link.exe');
  try {
    await link(filePath, outsideLink);
  } catch (error) {
    if (error?.code === 'EPERM' || error?.code === 'ENOTSUP') {
      await t.skip(`Hard links are unavailable in this test environment (${error.code}).`);
      return;
    }
    throw error;
  }

  await assert.rejects(staging.verify(attempt, release), { code: 'UNSAFE_ATTEMPT' });
  assert.equal(await staging.discard(attempt, release), false);
  assert.equal((await lstat(filePath)).nlink, 2);
  assert.equal((await lstat(outsideLink)).nlink, 2);

  await unlink(outsideLink);
  assert.equal(await staging.discard(attempt, release), true);
});

test('discard removes only its verified installer and empty owned directory', async t => {
  const { root } = await fixture(t);
  const staging = createUpdateStaging(root);
  const sentinelPath = path.join(root, 'outside-attempt.txt');
  await writeFile(sentinelPath, 'preserve');
  const attempt = await staging.create();
  const bytes = syntheticInstaller();
  const release = releaseFor(bytes);
  await writeAttempt(attempt, bytes);
  assert.equal(await staging.verify(attempt, release), path.join(attempt.directory, FILE_NAME));

  assert.equal(await staging.discard(attempt, release), true);
  await assert.rejects(lstat(attempt.directory), { code: 'ENOENT' });
  assert.equal(await readFile(sentinelPath, 'utf8'), 'preserve');
  assert.equal(await staging.discard(attempt, release), false);
});

test('prunes only aged owned attempts with recognized regular single-link contents', async t => {
  const { outer, root } = await fixture(t);
  const firstStaging = createUpdateStaging(root);
  const stale = await firstStaging.create();
  const bytes = syntheticInstaller();
  await writeAttempt(stale, bytes);
  await markStale(stale);

  const unknown = await firstStaging.create();
  const unknownInstaller = await writeAttempt(unknown, bytes);
  const unknownEntry = path.join(unknown.directory, 'unrecognized.bin');
  await writeFile(unknownEntry, 'preserve');
  await markStale(unknown);

  const invalidMarker = await firstStaging.create();
  await writeAttempt(invalidMarker, bytes);
  await writeFile(path.join(invalidMarker.directory, '.draftbound-update-attempt'), 'not an ownership marker');

  const sentinelPath = path.join(outer, 'unrelated.txt');
  await writeFile(sentinelPath, 'preserve');
  const nextRun = createUpdateStaging(root);
  assert.equal(await nextRun.prune(), 1);
  await assert.rejects(lstat(stale.directory), { code: 'ENOENT' });
  assert.equal(await readFile(unknownInstaller, 'hex'), bytes.toString('hex'));
  assert.equal(await readFile(unknownEntry, 'utf8'), 'preserve');
  assert.equal(await readFile(sentinelPath, 'utf8'), 'preserve');
  assert.equal(await readdir(invalidMarker.directory).then(names => names.length), 2);
});

test('prune preserves stale hard links until they are no longer links', async t => {
  const { outer, root } = await fixture(t);
  const firstRun = createUpdateStaging(root);
  const attempt = await firstRun.create();
  const bytes = syntheticInstaller();
  const filePath = await writeAttempt(attempt, bytes);
  await markStale(attempt);
  const outsideLink = path.join(outer, 'stale-hard-link.exe');
  try {
    await link(filePath, outsideLink);
  } catch (error) {
    if (error?.code === 'EPERM' || error?.code === 'ENOTSUP') {
      await t.skip(`Hard links are unavailable in this test environment (${error.code}).`);
      return;
    }
    throw error;
  }

  const nextRun = createUpdateStaging(root);
  assert.equal(await nextRun.prune(), 0);
  assert.equal((await lstat(filePath)).nlink, 2);
  assert.equal((await lstat(outsideLink)).nlink, 2);

  await unlink(outsideLink);
  assert.equal(await nextRun.prune(), 1);
  await assert.rejects(lstat(filePath), { code: 'ENOENT' });
});

test('rejects a replaced staging root and preserves the moved attempt', async t => {
  const { outer, root } = await fixture(t);
  const staging = createUpdateStaging(root);
  const attempt = await staging.create();
  const bytes = syntheticInstaller();
  const release = releaseFor(bytes);
  const filePath = await writeAttempt(attempt, bytes);
  const movedRoot = path.join(outer, 'moved-cache');
  await rename(root, movedRoot);
  await mkdir(root);
  await writeFile(path.join(root, 'unrelated.txt'), 'preserve');

  await assert.rejects(staging.verify(attempt, release), { code: 'UNSAFE_ATTEMPT' });
  assert.equal(await staging.discard(attempt, release), false);
  assert.equal(await readFile(path.join(movedRoot, path.basename(attempt.directory), FILE_NAME), 'hex'), bytes.toString('hex'));
  assert.equal(await readFile(path.join(root, 'unrelated.txt'), 'utf8'), 'preserve');
});

test('rejects a directory link substituted for an owned attempt', async t => {
  const { outer, root } = await fixture(t);
  const staging = createUpdateStaging(root);
  const attempt = await staging.create();
  const bytes = syntheticInstaller();
  const release = releaseFor(bytes);
  await writeAttempt(attempt, bytes);
  const movedDirectory = path.join(outer, 'moved-attempt');
  await rename(attempt.directory, movedDirectory);
  try {
    await symlink(movedDirectory, attempt.directory, 'junction');
  } catch (error) {
    await t.skip(`Directory links are unavailable in this test environment (${error.code}).`);
    return;
  }

  await assert.rejects(staging.verify(attempt, release), { code: 'UNSAFE_ATTEMPT' });
  assert.equal(await staging.discard(attempt, release), false);
  assert.equal(await readFile(path.join(movedDirectory, FILE_NAME), 'hex'), bytes.toString('hex'));
});
