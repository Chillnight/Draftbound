import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const registryKey = 'Software\\8c55f84a-ae34-57ff-a229-a6be0db60f1b';
const execFileAsync = promisify(execFile);

export async function readRegisteredPath(hive) {
  const executable = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const name = hive === 'HKCU' ? 'CurrentUser' : 'LocalMachine';
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [Text.UTF8Encoding]::new()',
    '$base = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::' + name + ', [Microsoft.Win32.RegistryView]::Registry64)',
    "$key = $base.OpenSubKey('" + registryKey + "')",
    "if ($null -ne $key) { [Console]::Write([string]$key.GetValue('InstallLocation', '')); $key.Dispose() }",
    '$base.Dispose()',
  ].join('\n');
  const { stdout } = await execFileAsync(executable, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script,
  ], { windowsHide: true, timeout: 8000, maxBuffer: 16 * 1024 });
  if (!stdout) return null;
  if (!path.win32.isAbsolute(stdout)) throw new Error('Invalid Draftbound installation registration.');
  return stdout;
}
