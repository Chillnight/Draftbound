import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { checkAbort } from './conversion-files.mjs';
import { StorageError } from './storage-error.mjs';

const run = promisify(execFile);
const localDriveRoot = /^[a-z]:\\$/i;
const fixedDriveType = 3;
export const UNSAFE_CONVERSION_VOLUME = 'conversion-volume-unsafe';

async function windowsDriveType(root, signal) {
  const windows = process.env.SystemRoot || 'C:\\Windows';
  const powershell = path.win32.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = `([int]([System.IO.DriveInfo]::new('${root}').DriveType))`;
  const { stdout } = await run(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { windowsHide: true, timeout: 5000, maxBuffer: 1024, signal });
  // DriveType uses numeric, non-localized enum values. Only an unambiguous result can authorize in-place commit.
  return /^\d$/.test(stdout.trim()) ? Number(stdout.trim()) : null;
}

export async function checkConversionVolume(directory, { platform = process.platform, driveType = windowsDriveType, signal } = {}) {
  checkAbort(signal);
  if (platform !== 'win32') return true;
  const root = path.win32.parse(path.win32.normalize(directory)).root;
  if (!localDriveRoot.test(root)) return false;
  try {
    const type = await driveType(root, signal);
    checkAbort(signal);
    return type === fixedDriveType;
  }
  catch { checkAbort(signal); return false; }
}

export function unsafeConversionVolume() {
  return new StorageError('E_STORAGE_UNSAFE_PATH', 'Convert this project as a copy on a local fixed drive.',
    { detail: { reason: UNSAFE_CONVERSION_VOLUME } });
}
