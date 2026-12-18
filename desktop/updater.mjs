import { randomUUID } from 'node:crypto';
import { open, link, realpath, rm, lstat } from 'node:fs/promises';
import path from 'node:path';

export const MAX_INSTALLER_BYTES = 768 * 1024 * 1024;
export const MAX_CHANGELOG_BYTES = 64 * 1024;

export class UpdaterError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'UpdaterError';
    this.code = code;
  }
}

// The signed payload and package metadata have already passed canonical validation.
export function compareVersions(leftVersion, rightVersion) {
  const left = leftVersion.split('.').map(Number);
  const right = rightVersion.split('.').map(Number);
  for (let i = 0; i < 4; i++) {
    const delta = (left[i] ?? 0) - (right[i] ?? 0);
    if (delta !== 0) return Math.sign(delta);
  }
  return 0;
}

export function expectedInstallerName(version) {
  return `Draftbound-${version}-Setup.exe`;
}

export async function writeInstallerChunk(fileHandle, bytes) {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await fileHandle.write(bytes, offset, bytes.length - offset, null);
    if (bytesWritten <= 0) throw new UpdaterError('DOWNLOAD_WRITE_FAILED', 'The installer could not be saved.');
    offset += bytesWritten;
  }
}

function sameDirectory(left, right) {
  const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
  return normalize(left) === normalize(right);
}

/** Write into an exclusive temporary file and publish without overwriting an installer. */
export async function writeInstallerAtomically(destinationDirectory, installerName, writeInstaller, { canonicalDestination = false } = {}) {
  let destination;
  try {
    const resolved = path.resolve(destinationDirectory);
    const info = await lstat(resolved);
    if (!info.isDirectory()) throw new Error('Destination is not a directory.');
    destination = await realpath(resolved);
    if (canonicalDestination && (!sameDirectory(resolved, destination) || Number(info.attributes || 0) & 0x400)) {
      throw new Error('Destination is a reparse point.');
    }
  } catch (error) {
    throw new UpdaterError('INVALID_DESTINATION', 'Choose an existing folder for the installer.', { cause: error });
  }
  const targetPath = path.join(destination, installerName);
  const temporaryPath = path.join(destination, '.' + installerName + '.' + randomUUID() + '.part');
  let fileHandle;
  let temporaryCreated = false;
  let linkedTarget = false;
  const stillCanonical = async () => {
    if (!canonicalDestination) return true;
    const info = await lstat(destination);
    return info.isDirectory() && !(Number(info.attributes || 0) & 0x400) &&
      sameDirectory(destination, await realpath(destination));
  };
  try {
    fileHandle = await open(temporaryPath, 'wx', 0o600);
    temporaryCreated = true;
    const metadata = await writeInstaller(fileHandle);
    await fileHandle.sync();
    await fileHandle.close();
    fileHandle = null;
    if (!(await stillCanonical())) throw new UpdaterError('INVALID_DESTINATION', 'The installer folder changed during the download.');
    try {
      await link(temporaryPath, targetPath);
      linkedTarget = true;
    } catch (error) {
      if (error?.code === 'EEXIST') throw new UpdaterError('FILE_EXISTS', 'An installer with this name already exists in the selected folder.');
      throw error;
    }
    await rm(temporaryPath, { force: true });
    return { ...metadata, path: targetPath, fileName: installerName };
  } catch (error) {
    if (fileHandle) await fileHandle.close().catch(() => {});
    if (await stillCanonical().catch(() => false)) {
      if (temporaryCreated) await rm(temporaryPath, { force: true }).catch(() => {});
      if (linkedTarget) await rm(targetPath, { force: true }).catch(() => {});
    }
    throw error;
  }
}
