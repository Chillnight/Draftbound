import { spawnSync } from 'node:child_process';
import { createPrivateKey } from 'node:crypto';
import path from 'node:path';

// Maintainer tooling only. Keep private bytes off the command line, disk and console.
function windowsProtection(input, protect) {
  if (process.platform !== 'win32' || !Buffer.isBuffer(input) || !input.length || input.length > 16 * 1024) {
    throw new Error('Invalid Windows publisher input.');
  }
  const command = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Security',
    '$memory = [System.IO.MemoryStream]::new()',
    'try {',
    '  [Console]::OpenStandardInput().CopyTo($memory)',
    '  $bytes = $memory.ToArray()',
    "  $purpose = [Text.Encoding]::UTF8.GetBytes('Draftbound publisher ML-DSA-87 v1')",
    '  $scope = [Security.Cryptography.DataProtectionScope]::CurrentUser',
    protect
      ? '  $result = [Security.Cryptography.ProtectedData]::Protect($bytes, $purpose, $scope)'
      : '  $result = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $purpose, $scope)',
    '  [Console]::OpenStandardOutput().Write($result, 0, $result.Length)',
    '} finally {',
    '  if ($null -ne $result) { [Array]::Clear($result, 0, $result.Length) }',
    '  if ($null -ne $bytes) { [Array]::Clear($bytes, 0, $bytes.Length) }',
    '  [Array]::Clear($memory.GetBuffer(), 0, $memory.Capacity)',
    '  $memory.Dispose()',
    '}',
  ].join('\n');
  const engine = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const child = spawnSync(engine, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
    input, windowsHide: true, timeout: 20_000, maxBuffer: 16 * 1024, stdio: ['pipe', 'pipe', 'ignore'],
  });
  if (child.error || child.status !== 0 || !child.stdout?.length) {
    child.stdout?.fill(0);
    throw new Error('Windows publisher key protection failed.');
  }
  return child.stdout;
}

export function protectPublisherKey(key) {
  if (key?.type !== 'private' || key.asymmetricKeyType !== 'ml-dsa-87') throw new TypeError('Expected ML-DSA-87.');
  const der = key.export({ type: 'pkcs8', format: 'der' });
  try {
    return windowsProtection(der, true);
  } finally {
    der.fill(0);
  }
}

export function openPublisherKey(input) {
  const der = windowsProtection(input, false);
  try {
    const key = createPrivateKey({ key: der, type: 'pkcs8', format: 'der' });
    if (key.asymmetricKeyType !== 'ml-dsa-87') throw new TypeError('Expected ML-DSA-87.');
    return key;
  } finally {
    der.fill(0);
  }
}
