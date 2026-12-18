import { createHash, randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import { mkdir, open, readdir, realpath, lstat, unlink, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { MAX_INSTALLER_BYTES, expectedInstallerName } from './updater.mjs';

const ATTEMPT_PREFIX = 'draftbound-update-';
const MARKER_NAME = '.draftbound-update-attempt';
const MARKER_VERSION = 1;
const MAX_ATTEMPT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const HASH_CHUNK_BYTES = 1024 * 1024;
const REPARSE_POINT = 0x400;

function stagingError(code, message) {
  return Object.assign(new Error(message), { code });
}

function samePath(left, right) {
  const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
  return normalize(path.resolve(left)) === normalize(path.resolve(right));
}

function isReparsePoint(info) {
  return Boolean(Number(info.attributes || 0) & REPARSE_POINT);
}

function isRegularSingleLink(info) {
  return info.isFile() && !info.isSymbolicLink() && !isReparsePoint(info) && info.nlink === 1;
}

function sameIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function canonicalVersion(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\.([1-9]\d*))?$/.test(version)) return false;
  return version.split('.').every(part => Number.isSafeInteger(Number(part)) && Number(part) <= 65535);
}

function validateRelease(release) {
  if (!release || typeof release !== 'object' || Array.isArray(release) ||
      !canonicalVersion(release.latestVersion) || release.fileName !== expectedInstallerName(release.latestVersion) ||
      !Number.isSafeInteger(release.assetSize) || release.assetSize < 64 || release.assetSize > MAX_INSTALLER_BYTES ||
      typeof release.sha384 !== 'string' || !/^[0-9a-f]{96}$/.test(release.sha384)) {
    throw stagingError('INVALID_RELEASE', 'The signed installer details are invalid.');
  }
  return release;
}

function markerBytes(id, createdAt) {
  return Buffer.from(`${JSON.stringify({ version: MARKER_VERSION, id, createdAt })}\n`);
}

function parseMarker(bytes, expectedId) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const value = JSON.parse(text);
    if (!value || Array.isArray(value) || Object.keys(value).length !== 3 ||
        value.version !== MARKER_VERSION || value.id !== expectedId ||
        !Number.isSafeInteger(value.createdAt) || value.createdAt < 0 ||
        !bytes.equals(markerBytes(value.id, value.createdAt))) return null;
    return value;
  } catch {
    return null;
  }
}

function attemptIdFromName(name) {
  const match = new RegExp(`^${ATTEMPT_PREFIX}([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$`, 'u').exec(name);
  return match?.[1] ?? null;
}

function isInstallerName(name) {
  const match = /^Draftbound-(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\.([1-9]\d*))?-Setup\.exe$/u.exec(name);
  if (!match) return false;
  const version = name.slice('Draftbound-'.length, -'-Setup.exe'.length);
  return canonicalVersion(version) && name === expectedInstallerName(version);
}

function isAtomicPartName(name) {
  const match = /^\.(Draftbound-(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.[1-9]\d*)?-Setup\.exe)\.([0-9a-f-]{36})\.part$/u.exec(name);
  return Boolean(match && isInstallerName(match[1]) && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(match[2]));
}

async function assertDirectory(directory, expectedPath) {
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || isReparsePoint(info)) {
    throw stagingError('UNSAFE_ATTEMPT', 'The update staging folder changed.');
  }
  const actual = await realpath(directory);
  if (!samePath(actual, expectedPath)) throw stagingError('UNSAFE_ATTEMPT', 'The update staging path changed.');
  return info;
}

async function assertRegularFile(filePath, expectedPath) {
  const info = await lstat(filePath);
  if (!isRegularSingleLink(info)) throw stagingError('UNSAFE_ATTEMPT', 'The staged installer is not a regular single-link file.');
  const actual = await realpath(filePath);
  if (!samePath(actual, expectedPath)) throw stagingError('UNSAFE_ATTEMPT', 'The staged installer path changed.');
  return info;
}

async function readMarker(directory, id) {
  await assertDirectory(directory, directory);
  const markerPath = path.join(directory, MARKER_NAME);
  const before = await lstat(markerPath);
  if (!isRegularSingleLink(before) || before.size > 256) return null;
  if (!samePath(await realpath(markerPath), markerPath)) return null;
  const handle = await open(markerPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
  try {
    const opened = await handle.stat();
    if (!isRegularSingleLink(opened) || !sameIdentity(before, opened) || opened.size !== before.size) return null;
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (!sameIdentity(opened, after) || after.size !== opened.size) return null;
    return parseMarker(bytes, id);
  } finally {
    await handle.close();
  }
}

async function readAt(handle, offset, length) {
  const bytes = Buffer.alloc(length);
  let total = 0;
  while (total < length) {
    const { bytesRead } = await handle.read(bytes, total, length - total, offset + total);
    if (bytesRead <= 0) throw stagingError('INVALID_PE', 'The staged file is not a Windows installer.');
    total += bytesRead;
  }
  return bytes;
}

async function verifyPe(handle, fileSize) {
  if (fileSize < 64) throw stagingError('INVALID_PE', 'The staged file is not a Windows installer.');
  const dosHeader = await readAt(handle, 0, 64);
  if (dosHeader.toString('ascii', 0, 2) !== 'MZ') throw stagingError('INVALID_PE', 'The staged file is not a Windows installer.');
  const peOffset = dosHeader.readUInt32LE(0x3c);
  if (peOffset < 64 || peOffset > fileSize - 24) throw stagingError('INVALID_PE', 'The staged file is not a Windows installer.');
  const peHeader = await readAt(handle, peOffset, 24);
  if (peHeader.toString('binary', 0, 4) !== 'PE\0\0') throw stagingError('INVALID_PE', 'The staged file is not a Windows installer.');
}

async function hashFile(handle, length) {
  const hash = createHash('sha384');
  const buffer = Buffer.allocUnsafe(Math.min(HASH_CHUNK_BYTES, length));
  let position = 0;
  while (position < length) {
    const requested = Math.min(buffer.length, length - position);
    const { bytesRead } = await handle.read(buffer, 0, requested, position);
    if (bytesRead <= 0) throw stagingError('SIZE_MISMATCH', 'The staged installer size changed.');
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return hash.digest('hex');
}

/** Create isolated, owned staging attempts for signed public update installers. */
export function createUpdateStaging(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new TypeError('An absolute update staging root is required.');
  const requestedRoot = path.resolve(root);
  const states = new WeakMap();
  const liveDirectories = new Set();
  let canonicalRoot = null;
  let rootIdentity = null;

  async function getRoot({ create = false } = {}) {
    if (create) await mkdir(requestedRoot, { recursive: true, mode: 0o700 });
    const info = await lstat(requestedRoot);
    if (!info.isDirectory() || info.isSymbolicLink() || isReparsePoint(info)) {
      throw stagingError('UNSAFE_ATTEMPT', 'The update staging root is not a regular folder.');
    }
    const actual = await realpath(requestedRoot);
    if (canonicalRoot && !samePath(canonicalRoot, actual)) {
      throw stagingError('UNSAFE_ATTEMPT', 'The update staging root changed.');
    }
    if (rootIdentity && !sameIdentity(rootIdentity, info)) {
      throw stagingError('UNSAFE_ATTEMPT', 'The update staging root was replaced.');
    }
    canonicalRoot ||= actual;
    rootIdentity ||= { dev: info.dev, ino: info.ino };
    return canonicalRoot;
  }

  async function validateState(attempt) {
    const state = attempt && typeof attempt === 'object' ? states.get(attempt) : null;
    if (!state || state.status === 'discarded') throw stagingError('UNSAFE_ATTEMPT', 'The update attempt is not owned by this staging instance.');
    const rootPath = await getRoot();
    if (!samePath(rootPath, state.root) || !samePath(path.dirname(state.directory), rootPath) ||
        path.basename(state.directory) !== `${ATTEMPT_PREFIX}${state.id}`) {
      throw stagingError('UNSAFE_ATTEMPT', 'The update attempt path changed.');
    }
    const directoryInfo = await assertDirectory(state.directory, state.directory);
    if (!sameIdentity(state.directoryIdentity, directoryInfo)) throw stagingError('UNSAFE_ATTEMPT', 'The update attempt folder was replaced.');
    const marker = await readMarker(state.directory, state.id);
    if (!marker || marker.createdAt !== state.createdAt) throw stagingError('UNSAFE_ATTEMPT', 'The update attempt ownership marker changed.');
    return state;
  }

  async function inspectCleanupDirectory(directory, id, knownFileName) {
    const rootPath = await getRoot();
    if (!samePath(path.dirname(directory), rootPath) || path.basename(directory) !== `${ATTEMPT_PREFIX}${id}`) return null;
    let directoryInfo;
    try { directoryInfo = await assertDirectory(directory, directory); } catch { return null; }
    const marker = await readMarker(directory, id).catch(() => null);
    if (!marker) return null;
    const names = await readdir(directory);
    if (!names.includes(MARKER_NAME)) return null;
    const files = names.filter(name => name !== MARKER_NAME);
    const allowed = [];
    for (const name of files) {
      if (knownFileName && name === knownFileName) allowed.push(name);
      else if (!knownFileName && isInstallerName(name)) allowed.push(name);
      else if (knownFileName && isAtomicPartFor(name, knownFileName)) allowed.push(name);
      else if (!knownFileName && isAtomicPartName(name)) allowed.push(name);
      else return null;
    }
    if (allowed.length > 2 || new Set(allowed.map(name => isInstallerName(name) || name === knownFileName ? 'installer' : 'part')).size !== allowed.length) return null;
    const identities = new Map();
    for (const name of allowed) {
      const filePath = path.join(directory, name);
      try {
        const info = await assertRegularFile(filePath, filePath);
        identities.set(name, { dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs });
      } catch {
        return null;
      }
    }
    const markerPath = path.join(directory, MARKER_NAME);
    try {
      const info = await assertRegularFile(markerPath, markerPath);
      identities.set(MARKER_NAME, { dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs });
    } catch {
      return null;
    }
    return {
      rootPath, directory, id,
      directoryIdentity: { dev: directoryInfo.dev, ino: directoryInfo.ino },
      names: [...allowed, MARKER_NAME], identities,
    };
  }

  async function removeInspectedDirectory(inspected) {
    if (!inspected) return false;
    try {
      const rootPath = await getRoot();
      if (!samePath(rootPath, inspected.rootPath)) return false;
      const initialDirectory = await assertDirectory(inspected.directory, inspected.directory);
      if (!sameIdentity(inspected.directoryIdentity, initialDirectory)) return false;
      for (const name of inspected.names) {
        const directoryInfo = await assertDirectory(inspected.directory, inspected.directory);
        if (!sameIdentity(inspected.directoryIdentity, directoryInfo)) return false;
        const filePath = path.join(inspected.directory, name);
        const info = await assertRegularFile(filePath, filePath);
        const expected = inspected.identities.get(name);
        if (!expected || info.dev !== expected.dev || info.ino !== expected.ino || info.size !== expected.size ||
            info.mtimeMs !== expected.mtimeMs || info.ctimeMs !== expected.ctimeMs || info.nlink !== 1) return false;
        await unlink(filePath);
      }
      const finalDirectory = await assertDirectory(inspected.directory, inspected.directory);
      if (!sameIdentity(inspected.directoryIdentity, finalDirectory)) return false;
      await rmdir(inspected.directory);
      return true;
    } catch {
      return false;
    }
  }

  async function create() {
    const rootPath = await getRoot({ create: true });
    for (let attemptNumber = 0; attemptNumber < 4; attemptNumber += 1) {
      const id = randomUUID();
      const directory = path.join(rootPath, `${ATTEMPT_PREFIX}${id}`);
      try {
        await mkdir(directory, { mode: 0o700 });
      } catch (error) {
        if (error?.code === 'EEXIST') continue;
        throw error;
      }
      const createdAt = Date.now();
      const markerPath = path.join(directory, MARKER_NAME);
      let markerIdentity = null;
      let directoryIdentity = null;
      try {
        const directoryInfo = await assertDirectory(directory, directory);
        directoryIdentity = { dev: directoryInfo.dev, ino: directoryInfo.ino };
        const handle = await open(markerPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
        try {
          const markerInfo = await handle.stat();
          markerIdentity = { dev: markerInfo.dev, ino: markerInfo.ino };
          await handle.writeFile(markerBytes(id, createdAt));
          await handle.sync();
        } finally {
          await handle.close();
        }
        const attempt = Object.freeze({ directory });
        states.set(attempt, {
          id, root: rootPath, directory, createdAt,
          directoryIdentity: { dev: directoryInfo.dev, ino: directoryInfo.ino },
          status: 'created', fileName: null,
        });
        liveDirectories.add(directory);
        return attempt;
      } catch (error) {
        try {
          const currentDirectory = await assertDirectory(directory, directory);
          if (!directoryIdentity || !sameIdentity(directoryIdentity, currentDirectory)) throw new Error('Attempt directory changed.');
          const names = await readdir(directory);
          if (markerIdentity && names.length === 1 && names[0] === MARKER_NAME &&
              sameIdentity(markerIdentity, await lstat(markerPath))) {
            const markerInfo = await lstat(markerPath);
            if (isRegularSingleLink(markerInfo)) await unlink(markerPath);
          }
          if (names.length === 0 || (markerIdentity && (await readdir(directory)).length === 0)) {
            const currentAfterCleanup = await assertDirectory(directory, directory);
            if (sameIdentity(directoryIdentity, currentAfterCleanup)) await rmdir(directory);
          }
        } catch {
          // Leave changed or unrecognized paths untouched.
        }
        throw error;
      }
    }
    throw stagingError('BUSY', 'Could not reserve a unique update staging folder.');
  }

  async function verify(attempt, releaseValue) {
    const release = validateRelease(releaseValue);
    const state = await validateState(attempt);
    if (state.fileName && state.fileName !== release.fileName) {
      throw stagingError('INVALID_RELEASE', 'The staged installer does not match this update attempt.');
    }
    state.fileName = release.fileName;
    const directory = state.directory;
    const filePath = path.join(directory, release.fileName);
    const names = await readdir(directory);
    if (names.length !== 2 || !names.includes(MARKER_NAME) || !names.includes(release.fileName)) {
      throw stagingError('UNSAFE_ATTEMPT', 'The update attempt contains unexpected files.');
    }
    const directoryInfo = await assertDirectory(directory, directory);
    if (!sameIdentity(state.directoryIdentity, directoryInfo)) throw stagingError('UNSAFE_ATTEMPT', 'The update attempt folder was replaced.');
    const before = await assertRegularFile(filePath, filePath);
    if (before.size !== release.assetSize) throw stagingError('SIZE_MISMATCH', 'The staged installer size does not match the signed size.');
    const handle = await open(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
    try {
      const opened = await handle.stat();
      if (!isRegularSingleLink(opened) || !sameIdentity(before, opened) || opened.size !== release.assetSize) {
        throw stagingError('UNSAFE_ATTEMPT', 'The staged installer changed while it was opened.');
      }
      await verifyPe(handle, opened.size);
      const digest = await hashFile(handle, release.assetSize);
      const after = await handle.stat();
      if (!isRegularSingleLink(after) || !sameIdentity(opened, after) || after.size !== opened.size ||
          after.mtimeMs !== opened.mtimeMs || after.ctimeMs !== opened.ctimeMs) {
        throw stagingError('UNSAFE_ATTEMPT', 'The staged installer changed during verification.');
      }
      if (digest !== release.sha384) throw stagingError('CHECKSUM_MISMATCH', 'The staged installer SHA-384 does not match the signed digest.');
    } finally {
      await handle.close();
    }
    const finalDirectory = await assertDirectory(directory, directory);
    if (!sameIdentity(state.directoryIdentity, finalDirectory)) throw stagingError('UNSAFE_ATTEMPT', 'The update attempt folder was replaced.');
    const afterPath = await assertRegularFile(filePath, filePath);
    if (!sameIdentity(before, afterPath) || afterPath.size !== before.size || afterPath.mtimeMs !== before.mtimeMs || afterPath.ctimeMs !== before.ctimeMs) {
      throw stagingError('UNSAFE_ATTEMPT', 'The staged installer path changed during verification.');
    }
    await getRoot();
    state.status = 'verified';
    return filePath;
  }

  async function discard(attempt, releaseValue) {
    const state = attempt && typeof attempt === 'object' ? states.get(attempt) : null;
    if (!state || state.status === 'discarded') return false;
    let knownFileName = state.fileName;
    if (releaseValue !== undefined) {
      try {
        const release = validateRelease(releaseValue);
        if (knownFileName && knownFileName !== release.fileName) return false;
        knownFileName = release.fileName;
      } catch {
        return false;
      }
    }
    let inspected;
    try {
      await validateState(attempt);
      inspected = await inspectCleanupDirectory(state.directory, state.id, knownFileName);
    } catch {
      return false;
    }
    const removed = await removeInspectedDirectory(inspected);
    if (removed) {
      state.status = 'discarded';
      liveDirectories.delete(state.directory);
    }
    return removed;
  }

  async function prune() {
    let rootPath;
    try {
      rootPath = await getRoot();
    } catch (error) {
      if (error?.code === 'ENOENT') return 0;
      throw error;
    }
    const now = Date.now();
    const names = await readdir(rootPath);
    let removed = 0;
    for (const name of names) {
      const id = attemptIdFromName(name);
      if (!id) continue;
      const directory = path.join(rootPath, name);
      if (liveDirectories.has(directory)) continue;
      const marker = await readMarker(directory, id).catch(() => null);
      if (!marker || marker.createdAt > now + 5 * 60 * 1000 || now - marker.createdAt < MAX_ATTEMPT_AGE_MS) continue;
      const inspected = await inspectCleanupDirectory(directory, id, null);
      if (await removeInspectedDirectory(inspected)) removed += 1;
    }
    return removed;
  }

  return Object.freeze({ create, verify, discard, prune });
}

function isAtomicPartFor(name, fileName) {
  const escaped = fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^\\.${escaped}\\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\\.part$`, 'u').test(name);
}
