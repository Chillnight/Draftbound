import * as asar from '@electron/asar';
import { createPrivateKey, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { lstat, open, realpath, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parsePublicFeedConfig, loadPublicFeedConfig } from '../desktop/public-update-config.mjs';
import { PUBLIC_UPDATE_POLICY, signPublicUpdateEnvelope } from '../desktop/public-update-metadata.mjs';
import { expectedInstallerName, MAX_CHANGELOG_BYTES, MAX_INSTALLER_BYTES } from '../desktop/updater.mjs';
import releaseVersions from '../release-version.cjs';
import receiptTools from './release-build-receipt.cjs';
import { evaluateBuildRunReceipt, receiptFileName } from './release-build-receipt-check.mjs';
import { inspectPeFile, readArchiveFile } from './release-package-checks.mjs';
import { openPublisherKey } from './windows-publisher-key.mjs';

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_RECEIPT_BYTES = 256 * 1024;
const MAX_PRIVATE_KEY_BYTES = 16 * 1024;
const MAX_PACKAGED_CONFIG_BYTES = 8 * 1024;
const fatalUtf8 = new TextDecoder('utf-8', { fatal: true });

function failure(code) {
  return Object.assign(new Error(code), { code });
}

function samePath(left, right) {
  const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
  return normalize(left) === normalize(right);
}

function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative !== '' && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

async function safeEntry(filePath, kind, maxBytes = Number.MAX_SAFE_INTEGER) {
  const info = await lstat(filePath);
  if ((kind === 'directory' ? !info.isDirectory() : !info.isFile()) || info.isSymbolicLink() ||
      (Number(info.attributes || 0) & 0x400) || info.size > maxBytes || !samePath(filePath, await realpath(filePath))) {
    throw failure('UNSAFE_FEED_INPUT');
  }
  return info;
}

async function readLimited(filePath, limit, expectedInfo) {
  const info = await safeEntry(filePath, 'file', limit);
  if (expectedInfo && (info.ino !== expectedInfo.ino || info.dev !== expectedInfo.dev)) throw failure('UNSAFE_FEED_INPUT');
  const file = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
  try {
    const openedInfo = await file.stat();
    if (!openedInfo.isFile() || openedInfo.size !== info.size || openedInfo.ino !== info.ino || openedInfo.dev !== info.dev) {
      throw failure('UNSAFE_FEED_INPUT');
    }
    const bytes = Buffer.alloc(info.size + 1);
    let total = 0;
    while (total < bytes.length) {
      const { bytesRead } = await file.read(bytes, total, bytes.length - total, total);
      if (bytesRead === 0) break;
      total += bytesRead;
    }
    if (total !== info.size) throw failure('UNSAFE_FEED_INPUT');
    return bytes.subarray(0, total);
  } finally {
    await file.close();
  }
}

async function verifyPublicationArtifacts({ root, outputDirectory, version, buildId, config }) {
  const output = 'release/' + version;
  const receiptName = receiptFileName(buildId);
  const setupName = expectedInstallerName(version);
  const portableName = 'Draftbound-' + version + '-Windows.exe';
  const setupPath = path.join(outputDirectory, setupName);
  const portablePath = path.join(outputDirectory, portableName);
  const asarPath = path.join(outputDirectory, 'win-unpacked', 'resources', 'app.asar');
  await Promise.all([
    safeEntry(outputDirectory, 'directory'),
    safeEntry(setupPath, 'file', MAX_INSTALLER_BYTES),
    safeEntry(portablePath, 'file', MAX_INSTALLER_BYTES),
    safeEntry(asarPath, 'file', MAX_INSTALLER_BYTES),
  ]);
  const receipt = JSON.parse(fatalUtf8.decode(await readLimited(path.join(root, 'release', 'build-receipts', receiptName), MAX_RECEIPT_BYTES)));
  const [setupPe, portablePe, setup, portable, archive, sources] = await Promise.all([
    inspectPeFile(setupPath, { hash: false }),
    inspectPeFile(portablePath, { hash: false }),
    receiptTools.hashFile(setupPath, ['sha256', 'sha384']),
    receiptTools.hashFile(portablePath),
    receiptTools.hashFile(asarPath),
    Promise.all(Object.entries(receiptTools.SOURCE_FILES).map(async ([name, relative]) => {
      const file = path.join(root, relative);
      await safeEntry(file, 'file');
      return [name, (await receiptTools.hashFile(file)).sha256];
    })),
  ]);
  // NSIS wrappers can be x86. The x64 payload is bound by the validated receipt.
  if (!setupPe.hasPeSignature || setupPe.sizeBytes !== setup.bytes ||
      !portablePe.hasPeSignature || portablePe.sizeBytes !== portable.bytes) {
    throw failure('INVALID_RELEASE_EXECUTABLE');
  }
  const evaluation = evaluateBuildRunReceipt({
    receipt,
    expected: {
      buildId, fileName: receiptName, version, outputDirectory: output,
      targets: [
        { target: 'nsis', arch: 'x64', file: setupName },
        { target: 'portable', arch: 'x64', file: portableName },
      ],
    },
    measured: {
      ...Object.fromEntries(sources),
      outputDirectory: output,
      appAsarSha256: archive.sha256, appAsarBytes: archive.bytes,
      artifacts: { [setupName]: setup, [portableName]: portable },
    },
  });
  if (evaluation.status !== 'passed') throw failure('PUBLIC_FEED_RECEIPT_MISMATCH');
  const archiveConfig = readArchiveFile(asar, asarPath, 'desktop/public-feed.json');
  if (archiveConfig.length > MAX_PACKAGED_CONFIG_BYTES) throw failure('PUBLIC_FEED_PACKAGED_CONFIG_MISMATCH');
  const packagedConfig = parsePublicFeedConfig(archiveConfig);
  const metadata = JSON.parse(fatalUtf8.decode(readArchiveFile(asar, asarPath, 'package.json')));
  if (!packagedConfig.configured || packagedConfig.id !== config.id || releaseVersions.releaseVersion(metadata) !== version) {
    throw failure('PUBLIC_FEED_PACKAGED_CONFIG_MISMATCH');
  }
  return { setupName, setup };
}

async function externalKeyInput(root, keyFile) {
  if (typeof keyFile !== 'string' || !path.isAbsolute(keyFile)) throw failure('EXTERNAL_KEY_FILE_REQUIRED');
  const keyPath = path.resolve(keyFile);
  const keyLocation = await realpath(keyPath);
  if (samePath(root, keyLocation) || isWithin(root, keyLocation) || !samePath(keyPath, keyLocation)) {
    throw failure('EXTERNAL_KEY_FILE_REQUIRED');
  }
  return { keyPath, keyInfo: await safeEntry(keyPath, 'file', MAX_PRIVATE_KEY_BYTES) };
}

async function loadExternalKey({ keyPath, keyInfo }) {
  const bytes = await readLimited(keyPath, MAX_PRIVATE_KEY_BYTES, keyInfo);
  try {
    if (path.extname(keyPath).toLowerCase() === '.dpapi') return openPublisherKey(bytes);
    const pemPrefix = Buffer.from('-----BEGIN PRIVATE KEY-----');
    return bytes.subarray(0, pemPrefix.length).equals(pemPrefix)
      ? createPrivateKey({ key: bytes, format: 'pem' })
      : createPrivateKey({ key: bytes, type: 'pkcs8', format: 'der' });
  } catch {
    throw failure('INVALID_PUBLISHER_KEY');
  } finally {
    bytes.fill(0);
  }
}

async function publishLocalEnvelope(outputDirectory, envelope) {
  const outputPath = path.join(outputDirectory, 'latest.json');
  const temporaryPath = path.join(outputDirectory, '.latest-' + randomUUID() + '.tmp');
  let temporaryCreated = false;
  let file;
  try {
    await safeEntry(outputDirectory, 'directory');
    await safeEntry(outputPath, 'file').catch(error => {
      if (error?.code !== 'ENOENT') throw error;
    });
    file = await open(temporaryPath, 'wx', 0o600);
    temporaryCreated = true;
    await file.writeFile(JSON.stringify(envelope), 'utf8');
    await file.sync();
    await file.close();
    file = null;
    await safeEntry(outputDirectory, 'directory');
    await rename(temporaryPath, outputPath);
    temporaryCreated = false;
    return outputPath;
  } finally {
    if (file) await file.close().catch(() => {});
    if (temporaryCreated) await rm(temporaryPath, { force: true }).catch(() => {});
  }
}

/** Create a local envelope for an explicitly selected and still-matching Windows build. */
export async function generatePublicUpdateFeed({ projectRoot = REPO_ROOT, buildId, keyFile, notesFile, validDays = 90, now = Date.now } = {}) {
  if (typeof buildId !== 'string' || !receiptTools.BUILD_ID_PATTERN.test(buildId) || buildId.length !== 53 ||
      !Number.isInteger(validDays) || validDays < 1 || validDays > 90 || typeof notesFile !== 'string' || !notesFile) {
    throw failure('INVALID_FEED_OPTIONS');
  }
  const root = path.resolve(projectRoot);
  await safeEntry(root, 'directory');
  const config = await loadPublicFeedConfig({ sourceRoot: root });
  if (!config.configured) throw failure(config.code);
  const keyInput = await externalKeyInput(root, keyFile);
  const notesPath = path.resolve(notesFile);
  const notesInfo = await safeEntry(notesPath, 'file', MAX_CHANGELOG_BYTES);
  if (samePath(notesPath, keyInput.keyPath) || (notesInfo.dev === keyInput.keyInfo.dev && notesInfo.ino === keyInput.keyInfo.ino)) {
    throw failure('PRIVATE_KEY_IN_RELEASE_NOTES');
  }
  if (keyInput.keyInfo.nlink !== 1) throw failure('EXTERNAL_KEY_FILE_REQUIRED');
  const changelog = fatalUtf8.decode(await readLimited(notesPath, MAX_CHANGELOG_BYTES, notesInfo));
  if (/-----\s*(?:BEGIN|END)\s+[A-Z0-9 ]*PRIVATE KEY\s*-----/iu.test(changelog)) {
    throw failure('PRIVATE_KEY_IN_RELEASE_NOTES');
  }
  const { version, outputDirectory } = await receiptTools.verifyBuildInputs({ projectRoot: root });
  const { setupName, setup } = await verifyPublicationArtifacts({ root, outputDirectory, version, buildId, config });
  const key = await loadExternalKey(keyInput);
  const publishedAt = now();
  const envelope = signPublicUpdateEnvelope({
    ...PUBLIC_UPDATE_POLICY, sourceId: config.id, version, fileName: setupName,
    size: setup.bytes, sha384: setup.sha384, publishedAt, expiresAt: publishedAt + validDays * DAY_MS, changelog,
  }, key, config, publishedAt);
  return publishLocalEnvelope(outputDirectory, envelope);
}

export async function runPublicUpdateFeedCli(args, { projectRoot = REPO_ROOT, now = Date.now } = {}) {
  const { values, tokens } = parseArgs({
    args, tokens: true,
    options: {
      'build-id': { type: 'string' },
      'key-file': { type: 'string' },
      'notes-file': { type: 'string' },
      'valid-days': { type: 'string', default: '90' },
    },
  });
  if (new Set(tokens.map(token => token.name)).size !== tokens.length || !/^[1-9]\d?$/.test(values['valid-days'])) {
    throw failure('INVALID_FEED_OPTIONS');
  }
  return generatePublicUpdateFeed({
    projectRoot, now, buildId: values['build-id'], keyFile: values['key-file'],
    notesFile: values['notes-file'], validDays: Number(values['valid-days']),
  });
}

if (process.argv[1] && samePath(path.resolve(process.argv[1]), fileURLToPath(import.meta.url))) {
  try {
    const output = await runPublicUpdateFeedCli(process.argv.slice(2));
    console.log('Created ' + path.relative(REPO_ROOT, output));
  } catch (error) {
    const code = error?.code;
    console.error('Public update feed generation failed (' + (typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) ? code : 'INVALID_FEED_INPUT') + ').');
    console.error('Usage: node scripts/generate-public-update-feed.mjs --build-id <id> --key-file <absolute external path> --notes-file <path> [--valid-days <1..90>]');
    process.exitCode = 1;
  }
}
