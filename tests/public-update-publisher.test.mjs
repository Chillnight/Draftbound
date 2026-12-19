import * as asar from '@electron/asar';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPublicFeedConfig } from '../desktop/public-update-config.mjs';
import { parsePublicUpdateEnvelope, verifyPublicUpdateEnvelope } from '../desktop/public-update-metadata.mjs';
import { runPublicUpdateFeedCli } from '../scripts/generate-public-update-feed.mjs';
import { protectPublisherKey } from '../scripts/windows-publisher-key.mjs';
import receiptTools from '../scripts/release-build-receipt.cjs';
import { BUILD_ID, OTHER_BUILD_ID, validFixture } from './release-build-receipt-fixture.mjs';

const releaseVersion = '0.3.27';
const fileName = 'Draftbound-' + releaseVersion + '-Setup.exe';
const portableName = 'Draftbound-' + releaseVersion + '-Windows.exe';
const feedBaseURL = 'https://updates.example.test/draftbound/';
const now = 1_800_000_000_000;
const { privateKey, publicKey } = generateKeyPairSync('ml-dsa-87');
const publicSettings = { feedBaseURL, publisherSpki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
const privatePem = privateKey.export({ format: 'pem', type: 'pkcs8' });
const sha256 = value => createHash('sha256').update(value).digest('hex');
const setup = Buffer.alloc(140, 0x7f);
setup.write('MZ');
setup.writeUInt32LE(128, 60);
setup.write('PE\0\0', 128);
setup.writeUInt16LE(0x014c, 132);
const portable = Buffer.from(setup);
portable[0x11] = 0xff;

async function publisherFixture(t, packagedSettings = JSON.stringify(publicSettings)) {
  const outer = await mkdtemp(path.join(os.tmpdir(), 'draftbound-feed-publisher-'));
  t.after(() => rm(outer, { recursive: true, force: true }));
  const projectRoot = path.join(outer, 'checkout');
  const options = { projectRoot, now: () => now };
  const output = path.join(projectRoot, 'release', releaseVersion);
  const receiptDir = path.join(projectRoot, 'release', 'build-receipts');
  const asarSource = path.join(outer, 'asar-input');
  const keyFile = path.join(outer, 'ephemeral-publisher-key.pem');
  const notesFile = path.join(outer, 'release-notes.txt');
  const receiptFile = path.join(receiptDir, 'draftbound-build-receipt-' + BUILD_ID + '.json');
  await Promise.all([path.join(output, 'win-unpacked', 'resources'), receiptDir, path.join(asarSource, 'desktop'), path.join(projectRoot, 'desktop'), path.join(projectRoot, 'scripts')]
    .map(directory => mkdir(directory, { recursive: true })));
  const packageJson = JSON.stringify({ version: releaseVersion });
  const builderYaml = 'directories:\n  output: release/' + releaseVersion + '\n  buildResources: desktop\n';
  await Promise.all([
    writeFile(path.join(projectRoot, 'package.json'), packageJson),
    writeFile(path.join(projectRoot, 'electron-builder.yml'), builderYaml),
    writeFile(path.join(projectRoot, 'desktop', 'installer-version.nsh'), '!define DB_RELEASE_VERSION "' + releaseVersion + '"\n!define DB_WINDOWS_BUILD_VERSION "' + releaseVersion + '.0"\n'),
    writeFile(path.join(projectRoot, 'scripts', 'build-windows.cjs'), 'synthetic wrapper'),
    writeFile(path.join(projectRoot, 'scripts', 'release-build-receipt.cjs'), 'synthetic recorder'),
    writeFile(path.join(projectRoot, 'desktop/public-feed.json'), JSON.stringify(publicSettings)),
    writeFile(path.join(asarSource, 'desktop/public-feed.json'), packagedSettings),
    writeFile(path.join(asarSource, 'package.json'), packageJson),
    writeFile(path.join(output, fileName), setup),
    writeFile(path.join(output, portableName), portable),
    writeFile(keyFile, privatePem, { mode: 0o600 }),
    writeFile(notesFile, 'Synthetic release notes.'),
  ]);
  const asarPath = path.join(output, 'win-unpacked', 'resources', 'app.asar');
  await asar.createPackage(asarSource, asarPath);
  const archive = await readFile(asarPath);
  const sources = Object.fromEntries(await Promise.all(Object.entries(receiptTools.SOURCE_FILES).map(async ([name, relative]) =>
    [name, sha256(await readFile(path.join(projectRoot, relative)))])));
  const { receipt } = validFixture({
    version: releaseVersion, outputDirectory: 'release/' + releaseVersion, sources,
    artifactsBytes: {
      [fileName]: { bytes: setup.length, sha256: sha256(setup) },
      [portableName]: { bytes: portable.length, sha256: sha256(portable) },
    },
  });
  const archiveDigest = sha256(archive);
  receipt.afterPack[0].appAsarSha256 = receipt.payloads[0].appAsar.sha256 = receipt.finalCheck.winUnpackedAppAsarSha256 = archiveDigest;
  receipt.afterPack[0].appAsarBytes = receipt.payloads[0].appAsar.bytes = receipt.finalCheck.winUnpackedAppAsarBytes = archive.length;
  await writeFile(receiptFile, JSON.stringify(receipt));
  const args = ['--build-id', BUILD_ID, '--key-file', keyFile, '--notes-file', notesFile, '--valid-days', '15'];
  return { outer, projectRoot, output, receipt, receiptFile, keyFile, notesFile, options, args };
}

test('publisher rejects duplicate packaged settings even when JSON.parse would select the correct public key', async t => {
  const duplicate = '{"publisherSpki":"ignored",' + JSON.stringify(publicSettings).slice(1);
  const { args, options } = await publisherFixture(t, duplicate);
  await assert.rejects(runPublicUpdateFeedCli(args, options), { code: 'PUBLIC_FEED_PACKAGED_CONFIG_MISMATCH' });
});

test('Windows publisher signs from a protected key and refuses damaged key material', { skip: process.platform !== 'win32' }, async t => {
  const { args, options, outer } = await publisherFixture(t);
  const keyFile = path.join(outer, 'test.dpapi');
  const protectedKey = protectPublisherKey(privateKey);
  const keyArgs = [...args];
  keyArgs[keyArgs.indexOf('--key-file') + 1] = keyFile;
  await writeFile(keyFile, protectedKey, { flag: 'wx' });
  const output = await runPublicUpdateFeedCli(keyArgs, options);
  const envelope = parsePublicUpdateEnvelope(await readFile(output));
  assert.equal(verifyPublicUpdateEnvelope(envelope, createPublicFeedConfig(publicSettings), now).version, releaseVersion);
  protectedKey[protectedKey.length - 1] ^= 1;
  await writeFile(keyFile, protectedKey);
  await assert.rejects(runPublicUpdateFeedCli(keyArgs, options), { code: 'INVALID_PUBLISHER_KEY' });
});

test('maintainer CLI writes a consumable envelope for the selected verified build', async t => {
  const { args, options, output } = await publisherFixture(t);
  const result = await runPublicUpdateFeedCli(args, options);
  assert.equal(result, path.join(output, 'latest.json'));
  const envelope = parsePublicUpdateEnvelope(await readFile(result));
  const config = createPublicFeedConfig(publicSettings);
  const payload = verifyPublicUpdateEnvelope(envelope, config, now);
  assert.equal(payload.size, setup.length);
  assert.equal(payload.sha384, createHash('sha384').update(setup).digest('hex'));
  assert.equal(payload.fileName, fileName);
  assert.equal(payload.expiresAt, now + 15 * 24 * 60 * 60 * 1000);
  assert.equal(payload.changelog, 'Synthetic release notes.');
  assert.deepEqual(await readFile(path.join(output, fileName)), setup);
  assert.deepEqual((await readdir(output)).sort(), [fileName, portableName, 'latest.json', 'win-unpacked'].sort());
});

test('maintainer CLI refuses invalid receipt, setup tampering, invalid PE, wrong key and key material as notes', async t => {
  const { args, options, output, receipt, receiptFile, keyFile, notesFile, projectRoot } = await publisherFixture(t);
  const attempt = (code, command = args) => assert.rejects(runPublicUpdateFeedCli(command, options), { code });
  await attempt('INVALID_FEED_OPTIONS', [...args, '--valid-days', '15']);
  await attempt('ENOENT', args.map(value => value === BUILD_ID ? OTHER_BUILD_ID : value));
  await attempt('PRIVATE_KEY_IN_RELEASE_NOTES', args.map(value => value === notesFile ? keyFile : value));
  await writeFile(notesFile, 'Synthetic notes\n' + privatePem);
  await attempt('PRIVATE_KEY_IN_RELEASE_NOTES');
  await writeFile(notesFile, 'Synthetic notes');
  const forbiddenKeyPath = path.join(projectRoot, 'local-publisher-key.pem');
  await writeFile(forbiddenKeyPath, privatePem);
  await attempt('EXTERNAL_KEY_FILE_REQUIRED', args.map(value => value === keyFile ? forbiddenKeyPath : value));
  const alteredSetup = Buffer.from(setup);
  alteredSetup[79] ^= 0x1;
  await writeFile(path.join(output, fileName), alteredSetup);
  await attempt('PUBLIC_FEED_RECEIPT_MISMATCH');
  await writeFile(path.join(output, fileName), Buffer.alloc(setup.length));
  await attempt('INVALID_RELEASE_EXECUTABLE');
  await writeFile(path.join(output, fileName), setup);
  receipt.artifacts[0].arch = 'arm64';
  await writeFile(receiptFile, JSON.stringify(receipt));
  await attempt('PUBLIC_FEED_RECEIPT_MISMATCH');
  receipt.artifacts[0].arch = 'x64';
  await writeFile(receiptFile, JSON.stringify(receipt));
  const wrongKey = generateKeyPairSync('ml-dsa-87').privateKey;
  await writeFile(keyFile, wrongKey.export({ format: 'der', type: 'pkcs8' }));
  await attempt('INVALID_RELEASE');
  assert.equal((await readdir(output)).includes('latest.json'), false);
});

test('maintainer CLI refuses a hardlink alias of the signing key as notes', async t => {
  const { args, options, keyFile, notesFile } = await publisherFixture(t);
  await rm(notesFile);
  try {
    await link(keyFile, notesFile);
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) {
      t.skip('This environment does not permit file hardlinks.');
      return;
    }
    throw error;
  }
  await assert.rejects(runPublicUpdateFeedCli(args, options), { code: 'PRIVATE_KEY_IN_RELEASE_NOTES' });
});
