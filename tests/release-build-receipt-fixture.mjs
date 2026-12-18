// Test helper (not a test file): a consistent schema-2 build-run receipt plus matching measurements.
import { createHash } from 'node:crypto';

export const BUILD_ID = '20261008T050710Z-0123abcd-4567-89ab-cdef-0123456789ab';
export const OTHER_BUILD_ID = '20261007T235959Z-ffffffff-4567-89ab-cdef-0123456789ab';
export const sha256 = text => createHash('sha256').update(text).digest('hex');
export const sha512 = text => createHash('sha512').update(text).digest('hex');
export const base64Of = hex => Buffer.from(hex, 'hex').toString('base64');

export function validFixture({ buildId = BUILD_ID, version = '0.3.2', outputDirectory = 'release/0.3.2', sources, artifactsBytes } = {}) {
  const asar = { sha256: sha256('app.asar'), bytes: 4096 };
  const payloadSha512 = sha512('payload');
  const files = { nsis: `Draftbound-${version}-Setup.exe`, portable: `Draftbound-${version}-Windows.exe` };
  const artifactHashes = artifactsBytes ?? { [files.nsis]: { sha256: sha256('setup'), bytes: 1000 }, [files.portable]: { sha256: sha256('portable'), bytes: 900 } };
  const source = sources ?? { packageJsonSha256: sha256('p'), builderConfigSha256: sha256('y'), buildWrapperSha256: sha256('w'), receiptRecorderSha256: sha256('r') };
  const receipt = {
    schemaVersion: 2, kind: 'draftbound.build-run-receipt', state: 'complete', buildId, version,
    startedAt: '2026-10-08T05:07:10.000Z', completedAt: '2026-10-08T05:20:00.000Z',
    builder: { appBuilderLib: '26.15.3', argv: ['--win', 'nsis', 'portable', '--x64'], helperCompilations: 1, ignoredArtifacts: [] },
    source: { ...source }, outputDirectory,
    afterPack: [{ arch: 'x64', appAsarSha256: asar.sha256, appAsarBytes: asar.bytes }],
    payloads: [{ id: 'x64-1', arch: 'x64', file: `draftbound-${version}-x64.nsis.7z`, bytes: 5000, sha256: sha256('payload'), sha512: payloadSha512,
      builderSha512Base64: base64Of(payloadSha512), appAsar: { member: 'resources\\app.asar', bytes: asar.bytes, sha256: asar.sha256 } }],
    consumptions: [{ target: 'nsis', arch: 'x64', payloadId: 'x64-1' }, { target: 'portable', arch: 'x64', payloadId: 'x64-1' }],
    compilations: ['nsis', 'portable'].map(target => ({ target, arch: 'x64', file: files[target], payloadId: 'x64-1', app64Sha512: payloadSha512, payloadFile: `draftbound-${version}-x64.nsis.7z` })),
    artifacts: ['nsis', 'portable'].map(target => ({ target, arch: 'x64', file: files[target], ...artifactHashes[files[target]], payloadId: 'x64-1' })),
    finalCheck: { winUnpackedAppAsarSha256: asar.sha256, winUnpackedAppAsarBytes: asar.bytes, artifactsRecheckedAt: '2026-10-08T05:20:00.000Z' },
  };
  const measured = { ...source, outputDirectory, appAsarSha256: asar.sha256, appAsarBytes: asar.bytes,
    artifacts: Object.fromEntries(Object.entries(artifactHashes).map(([name, item]) => [name, { ...item }])) };
  const expected = { buildId, fileName: `draftbound-build-receipt-${buildId}.json`, version, outputDirectory,
    targets: [{ target: 'nsis', arch: 'x64', file: files.nsis }, { target: 'portable', arch: 'x64', file: files.portable }] };
  return { receipt, measured, expected };
}
