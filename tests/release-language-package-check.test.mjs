// Small isolated fixtures only; the real resource trees are never hashed here. Since M5 the package carries no Java and no
// LanguageTool: the fixture uses the license notices plus one neutral second directory to exercise the generic inventory logic.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { summarizeChecks } from '../scripts/release-package-checks.mjs';
import { verifyLanguagePackage, compareExtraResourceMappings, LANGUAGE_RESOURCE_MAPPINGS } from '../scripts/release-language-package-check.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceFiles = {
  'resources/language/sample/data/added.txt': Buffer.from('Ork\n'),
  'resources/language/sample/Sample.bin': Buffer.from('bin'),
  'resources/language/licenses/text/MIT.txt': Buffer.from('MIT'),
  'resources/language/licenses/npm-original-notices/sample/LICENSE': Buffer.from('sample notice'),
};
const mappings = [
  { kind: 'directory', from: 'resources/language/sample', to: 'language/sample', manifestGroup: 'sample', manifestPrefix: 'resources/language/sample/' },
  { kind: 'directory', from: 'resources/language/licenses', to: 'language/licenses', manifestGroup: 'language-license-notices', manifestPrefix: 'resources/language/licenses/' },
];
const group = prefix => Object.entries(sourceFiles).filter(([file]) => file.startsWith(prefix)).map(([file, bytes]) => ({ path: file, size: bytes.length, sha256: sha(bytes) }));
const total = prefix => group(prefix).reduce((sum, record) => sum + record.size, 0);
const pins = {
  groups: { sample: { files: 2, bytes: total('resources/language/sample/') }, 'language-license-notices': { files: 2, bytes: total('resources/language/licenses/') } },
};
const builder = { buildVersion: '0.3.2.0', files: ['desktop/**/*'], extraResources: mappings.map(({ from, to }) => ({ from, to })) };
const manifest = () => ({
  schemaVersion: 1, product: { name: 'Draftbound', version: '0.3.2', buildVersion: '0.3.2.0' },
  fileGroups: [['sample', 'resources/language/sample/'], ['language-license-notices', 'resources/language/licenses/']]
    .map(([id, prefix]) => ({ id, files: group(prefix) })),
  sourceArtifacts: { separateSourceCompanion: {
    delivery: 'separate-from-application-and-installer',
    files: [{ path: 'sources/source-jars/sample-source.zip', sourcePath: 'LICENSES/source-jars/sample-source.zip', size: 3, sha256: sha(Buffer.from('zip')), packaged: false }],
  } },
  packaging: { files: [...builder.files], extraResources: builder.extraResources },
});

async function fixture(t, { packaged = true } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-language-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const [file, bytes] of Object.entries(sourceFiles)) {
    await fs.mkdir(path.join(root, path.dirname(file)), { recursive: true });
    await fs.writeFile(path.join(root, file), bytes);
  }
  const resources = path.join(root, 'release', 'win-unpacked', 'resources');
  if (packaged) {
    for (const mapping of mappings) {
      const from = path.join(root, mapping.from), to = path.join(resources, mapping.to);
      await fs.mkdir(path.dirname(to), { recursive: true });
      await fs.cp(from, to, { recursive: true });
    }
  }
  const run = (overrides = {}) => verifyLanguagePackage({ root, packagedResourcesDir: resources, manifest: manifest(), builder, packageVersion: '0.3.2', mappings, pins, ...overrides });
  return { root, resources, run };
}
const byId = result => Object.fromEntries(result.checks.map(item => [item.id, item]));

test('valid package matches manifest, sources and pins', async t => {
  const result = await (await fixture(t)).run();
  assert.equal(summarizeChecks(result.checks, result.requiredIds), 'passed', JSON.stringify(result.checks.filter(item => !item.passed), null, 1));
  assert.equal(byId(result)['package-no-java-or-languagetool'].status, 'passed');
});

test('missing final package is not_run and incomplete, never passed', async t => {
  const result = await (await fixture(t, { packaged: false })).run();
  const checks = byId(result);
  assert.equal(checks['package-manifest-inventory'].status, 'not_run');
  assert.equal(checks['package-no-java-or-languagetool'].status, 'not_run');
  assert.equal(checks['manifest-schema'].status, 'passed');
  assert.equal(summarizeChecks(result.checks, result.requiredIds), 'incomplete');
});

test('missing, manipulated and extra packaged resources fail against the manifest', async t => {
  const { resources, run } = await fixture(t);
  await fs.rm(path.join(resources, 'language/sample/Sample.bin'));
  await fs.writeFile(path.join(resources, 'language/sample/data/added.txt'), 'Elf\n');
  await fs.writeFile(path.join(resources, 'language/licenses/extra.txt'), 'x');
  const checks = byId(await run());
  const inventory = checks['package-manifest-inventory'];
  assert.equal(inventory.status, 'failed');
  assert.deepEqual(inventory.missing, ['language/sample/Sample.bin']);
  assert.deepEqual(inventory.mismatched, ['language/sample/data/added.txt']);
  assert.deepEqual(inventory.unexpected, ['language/licenses/extra.txt']);
  assert.equal(checks['package-source-parity'].status, 'failed');
  assert.equal(checks['package-pinned-counts'].status, 'failed');
});

test('drift of the source copy is caught because the package is compared with the manifest directly', async t => {
  const { root, resources, run } = await fixture(t);
  for (const base of [root, resources]) await fs.writeFile(path.join(base, base === root ? 'resources/language/sample/Sample.bin' : 'language/sample/Sample.bin'), 'BIN');
  const checks = byId(await run());
  assert.equal(checks['package-source-parity'].status, 'passed');
  assert.deepEqual(checks['package-manifest-inventory'].mismatched, ['language/sample/Sample.bin']);
});

test('unknown schema, wrong product version and invalid manifest paths fail closed', async t => {
  const { run } = await fixture(t);
  const unknown = byId(await run({ manifest: { ...manifest(), schemaVersion: 2 } }));
  assert.equal(unknown['manifest-schema'].status, 'failed');
  assert.equal(unknown['package-manifest-inventory'].status, 'failed');
  const wrongVersion = byId(await run({ manifest: { ...manifest(), product: { name: 'Draftbound', version: '0.3.1', buildVersion: '0.3.1.0' } } }));
  assert.match(wrongVersion['manifest-schema'].problems.join(';'), /0\.3\.1/);
  const traversal = manifest(); traversal.fileGroups[0].files.push({ path: 'resources/language/sample/../../secret', size: 1, sha256: '0'.repeat(64) });
  assert.match(byId(await run({ manifest: traversal }))['manifest-schema'].problems.join(';'), /invalid records/);
  const incomplete = manifest(); delete incomplete.fileGroups[0].files[0].sha256;
  assert.equal(byId(await run({ manifest: incomplete }))['manifest-schema'].status, 'failed');
  assert.equal(byId(await run({ manifest: null }))['manifest-schema'].status, 'failed');
});

test('M5: a Java runtime, LanguageTool, a bridge or any jar in the packaged language resources fails the package', async t => {
  for (const [relative, bytes] of [
    ['language/runtime/bin/java.exe', 'MZ'],
    ['language/languagetool/libs/languagetool-core.jar', 'jar'],
    ['language/bridge/DraftboundLtBridge.class', 'class'],
    ['language/sample/lib/other.jar', 'jar'],
  ]) {
    const { resources, run } = await fixture(t);
    const target = path.join(resources, ...relative.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
    const result = await run();
    assert.equal(byId(result)['package-no-java-or-languagetool'].status, 'failed', relative);
    assert.equal(summarizeChecks(result.checks, result.requiredIds), 'failed', relative);
  }
});

test('packaging pin, extraResources mapping and source kinds are compared exactly', async t => {
  const { run } = await fixture(t);
  const pin = manifest(); pin.packaging.files = ['desktop/**/*', 'FORTSETZUNG-0.3.0.md'];
  const pinCheck = byId(await run({ manifest: pin }))['manifest-packaging-pin'];
  assert.deepEqual([pinCheck.status, pinCheck.onlyInPin], ['failed', ['FORTSETZUNG-0.3.0.md']]);
  const swapped = byId(await run({ builder: { ...builder, extraResources: [...builder.extraResources.slice(1), { from: 'resources/language/licenses', to: 'language/other' }] } }))['extra-resource-mappings'];
  assert.equal(swapped.status, 'failed');
  assert.deepEqual(swapped.unexpected, ['resources/language/licenses -> language/other']);
  const wrongKind = byId(await run({ mappings: mappings.map(item => item.from === 'resources/language/sample' ? { ...item, kind: 'file' } : item) }))['extra-resource-mappings'];
  assert.deepEqual(wrongKind.kindMismatches, [{ from: 'resources/language/sample', expected: 'file', actual: 'directory' }]);
});

test('production mapping table equals the current electron-builder.yml extraResources and names only the license notices', async () => {
  const { parseBuilderConfig } = await import('../scripts/release-package-checks.mjs');
  const text = await fs.readFile(new URL('../electron-builder.yml', import.meta.url), 'utf8');
  assert.equal(compareExtraResourceMappings(parseBuilderConfig(text).extraResources, LANGUAGE_RESOURCE_MAPPINGS).passed, true);
  assert.deepEqual(LANGUAGE_RESOURCE_MAPPINGS.map(item => item.to), ['language/licenses', 'notices']);
});

test('duplicate groups, duplicate companion artifacts, negative sizes and wrongly typed containers fail cleanly', async () => {
  const { validateLanguageManifest } = await import('../scripts/release-language-package-check.mjs');
  const run = value => validateLanguageManifest({ manifest: value, packageVersion: '0.3.2', buildVersion: '0.3.2.0', mappings, pins });
  assert.equal(run(manifest()).passed, true);
  const duplicateGroup = manifest(); duplicateGroup.fileGroups.push({ id: 'sample', files: [] });
  assert.match(run(duplicateGroup).problems.join(';'), /duplicate fileGroups id sample/);
  const duplicateSource = manifest(); duplicateSource.sourceArtifacts.separateSourceCompanion.files.push({ ...duplicateSource.sourceArtifacts.separateSourceCompanion.files[0] });
  assert.match(run(duplicateSource).problems.join(';'), /source companion has duplicate path/);
  const negativeSource = manifest(); negativeSource.sourceArtifacts.separateSourceCompanion.files[0].size = -1;
  assert.match(run(negativeSource).problems.join(';'), /source companion pin invalid/);
  const unsafeSource = manifest(); unsafeSource.sourceArtifacts.separateSourceCompanion.files[0].sourcePath = '../outside.zip';
  assert.match(run(unsafeSource).problems.join(';'), /unsafe path/);
  const unsafeSourceRoot = manifest(); unsafeSourceRoot.sourceArtifacts.separateSourceCompanion.files[0].sourceRoot = '../outside';
  assert.match(run(unsafeSourceRoot).problems.join(';'), /invalid sourceRoot label/);
  const negativeRecord = manifest(); negativeRecord.fileGroups[0].files[0].size = -5;
  assert.match(run(negativeRecord).problems.join(';'), /invalid records/);
  for (const [name, mutate] of Object.entries({
    fileGroupsString: value => { value.fileGroups = 'sample'; },
    groupFilesString: value => { value.fileGroups[0].files = 'x'; },
    groupWithoutId: value => { value.fileGroups.push({ files: [] }); },
    groupNull: value => { value.fileGroups.push(null); },
    sourceArtifactsArray: value => { value.sourceArtifacts = []; },
    sourceListObject: value => { value.sourceArtifacts.separateSourceCompanion.files = {}; },
    sourceRecordString: value => { value.sourceArtifacts.separateSourceCompanion.files.push('LICENSES/source-jars/sample-source.zip'); },
    productString: value => { value.product = 'Draftbound 0.3.2'; },
  })) {
    const value = manifest(); mutate(value);
    let result;
    assert.doesNotThrow(() => { result = run(value); }, name);
    assert.equal(result.passed, false, name);
  }
  assert.deepEqual(run([]).problems, ['unknown manifest schema']);
});

test('source archives and PDFs are rejected anywhere in packaged language resources', async t => {
  const { resources, run } = await fixture(t);
  const sourceFolder = path.join(resources, 'language', 'sources');
  await fs.mkdir(sourceFolder, { recursive: true });
  await fs.writeFile(path.join(sourceFolder, 'upstream.zip'), 'source');
  await fs.writeFile(path.join(sourceFolder, 'reference.pdf'), 'pdf');
  const checks = byId(await run());
  assert.equal(checks['package-source-archives-excluded'].status, 'failed');
  assert.deepEqual(checks['package-source-archives-excluded'].forbidden, ['sources/reference.pdf', 'sources/upstream.zip']);
});
