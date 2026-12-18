import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { readRegisteredPath } from './installation-path.mjs';

const runFile = promisify(execFile);
const checkAccount = [
  "$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())",
  '[Console]::Write($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))',
].join('; ');
const checkSignature = [
  "Import-Module -Name (Join-Path $PSHOME 'Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1')",
  '$signature = Get-AuthenticodeSignature -LiteralPath $env:DRAFTBOUND_AUTHENTICODE_PATH',
  "if ($signature.Status -eq 'Valid' -and $null -ne $signature.SignerCertificate) { [Console]::Write('VALID') }",
  "elseif ($signature.Status -eq 'NotSigned' -and $null -eq $signature.SignerCertificate) { [Console]::Write('NOT_SIGNED') }",
].join('\n');

async function inspect(script, options = {}) {
  const root = process.env.SystemRoot;
  if (!root || !path.win32.isAbsolute(root)) throw new Error('Windows is unavailable.');
  const executable = path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const { stdout } = await runFile(executable, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + script,
  ], { windowsHide: true, timeout: 20_000, maxBuffer: 4096, ...options });
  return stdout.trim();
}

export async function canHandOffUpdate({
  packaged, executable = process.execPath, platform = process.platform, arch = process.arch,
  portable = !!process.env.PORTABLE_EXECUTABLE_FILE, readPath = readRegisteredPath,
  account = () => inspect(checkAccount),
}) {
  if (!packaged || portable || platform !== 'win32' || arch !== 'x64' ||
      !/^[a-z]:\\/i.test(executable) || path.win32.basename(executable).toLowerCase() !== 'draftbound.exe') return false;
  const [user, machine] = await Promise.all([readPath('HKCU'), readPath('HKLM')]);
  if (!user || machine || !/^[a-z]:\\/i.test(user)) return false;
  const folder = path.win32.normalize(user).replace(/\\+$/, '').toLowerCase();
  return folder === path.win32.dirname(executable).toLowerCase() && await account() === 'False';
}

// Mandatory publisher metadata binds every byte. Reject a broken Windows signature as well.
export async function checkWindowsSignature(file) {
  const status = await inspect(checkSignature, { env: { ...process.env, DRAFTBOUND_AUTHENTICODE_PATH: file } });
  if (status !== 'VALID' && status !== 'NOT_SIGNED') throw new Error('Invalid Windows signature.');
}

export async function launchInteractiveSetup(executable, spawnProcess = spawn) {
  if (!path.isAbsolute(executable) || !/^Draftbound-\d+\.\d+\.\d+(?:\.\d+)?-Setup\.exe$/.test(path.basename(executable))) {
    throw new Error('Unexpected installer path.');
  }
  const child = spawnProcess(executable, [], {
    cwd: path.dirname(executable), detached: true, stdio: 'ignore', shell: false, windowsHide: false,
  });
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', resolve);
  });
  child.unref();
}
