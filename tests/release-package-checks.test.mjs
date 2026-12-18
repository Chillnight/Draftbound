import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  canonicalPackagePath, canonicalArchiveEntry, asarLookupPath, LEXICON_RUNTIME_FILES, LEXICON_SOURCE_FILES,
  evaluateSourceLexiconRuntime, evaluateArchiveBoundaries, parseBuilderConfig, checkReleaseVersionAlignment,
  summarizeChecks, createReleaseRunReport, inspectPeFile,
} from '../scripts/release-package-checks.mjs';

const rootFiles = ['README.md', 'server.mjs'];
const lexicon = [...LEXICON_RUNTIME_FILES, ...LEXICON_SOURCE_FILES];
const sources = ['desktop/main.mjs', 'public/app.js', 'LICENSES/text/MIT.txt', ...lexicon, ...rootFiles];
const validListing = () => ({
  files: ['/package.json', '/README.md', '/server.mjs', '/desktop/main.mjs', '/public/app.js', '/LICENSES/text/MIT.txt',
    '/node_modules/dictionary-en/index.dic', ...lexicon.map(file => `/${file}`)],
  directories: ['/desktop', '/public', '/LICENSES', '/LICENSES/text', '/node_modules', '/node_modules/dictionary-en',
    '/lexicon', '/lexicon/runtime', '/lexicon/runtime/spelling-policy-v1', '/lexicon/sources'],
  links: [],
});
const boundaries = listing => evaluateArchiveBoundaries({ ...listing, rootFiles, expectedSourceFiles: sources });

test('canonical package paths reject absolute, traversing and ambiguous input', () => {
  assert.equal(canonicalPackagePath('lexicon/runtime/delta.json'), 'lexicon/runtime/delta.json');
  for (const bad of ['', '/abs', 'C:/x', 'c:x', '../x', 'a/../b', './a', 'a//b', 'a/', 'a\\b', 'a\0b', 42]) {
    assert.throws(() => canonicalPackagePath(bad), /RELEASE_UNSAFE_PATH/, String(bad));
  }
  assert.equal(canonicalArchiveEntry('\\lexicon\\runtime\\delta.json'), '/lexicon/runtime/delta.json');
  assert.equal(asarLookupPath('/lexicon/runtime/delta.json', '\\'), 'lexicon\\runtime\\delta.json');
  assert.equal(asarLookupPath('lexicon/runtime/delta.json', '/'), 'lexicon/runtime/delta.json');
  assert.throws(() => asarLookupPath('//lexicon/x', '\\'), /RELEASE_UNSAFE_PATH/);
  assert.throws(() => asarLookupPath('/lexicon/../x', '\\'), /RELEASE_UNSAFE_PATH/);
});

test('allowed package content passes the boundary', () => {
  const result = boundaries(validListing());
  assert.equal(result.passed, true, JSON.stringify(result));
  assert.match(result.limitation, /node_modules/);
  const withVersionHelper = validListing(); withVersionHelper.files.push('/release-version.cjs');
  assert.equal(boundaries(withVersionHelper).passed, true);
});

test('rejected, raw, master, PDF and SQLite content fails including directory-only branches', () => {
  for (const entry of ['/lexicon/rejected/x.json', '/lexicon/raw/duden.html', '/lexicon/generated/frami-master.sqlite',
    '/LICENSES/source-jars/lt-sources.zip',
    '/lexicon/candidates/a.json', '/lexicon/sources/phase23-targeted/official-rulebook-2024.pdf', '/public/cache.sqlite', '/desktop/notes.pdf', '/node_modules/x/data.db']) {
    const listing = validListing(); listing.files.push(entry);
    const result = boundaries(listing);
    assert.equal(result.passed, false, entry);
    assert.ok(result.forbidden.some(item => item.entry === entry), entry);
  }
  const emptyBranch = validListing(); emptyBranch.directories.push('/lexicon/rejected');
  const result = boundaries(emptyBranch);
  assert.equal(result.passed, false);
  assert.deepEqual(result.forbiddenDirectories.map(item => item.entry), ['/lexicon/rejected']);
});

test('unauthorized roots and similar prefix names are rejected', () => {
  for (const entry of ['/FORTSETZUNG-0.3.0.md', '/test-output/r.json', '/desktopx/main.mjs', '/scripts/build.mjs', '/release-version-extra.cjs']) {
    const listing = validListing(); listing.files.push(entry);
    assert.ok(boundaries(listing).unexpectedRoots.includes(entry), entry);
  }
  const similar = validListing(); similar.files.push('/lexicon/runtime-old/delta.json', '/lexicon/sources/phase1.json.bak');
  const result = boundaries(similar);
  assert.ok(result.lexiconUnexpected.includes('/lexicon/runtime-old/delta.json'));
  assert.ok(result.lexiconUnexpected.includes('/lexicon/sources/phase1.json.bak'));
  const link = validListing(); link.links.push('/desktop/link.mjs');
  assert.deepEqual(boundaries(link).links, ['/desktop/link.mjs']);
});

test('missing runtime file and unexpected files are reported', () => {
  const missing = validListing(); missing.files = missing.files.filter(entry => entry !== '/lexicon/runtime/delta.json');
  assert.deepEqual(boundaries(missing).lexiconMissing, ['/lexicon/runtime/delta.json']);
  const extra = validListing(); extra.files.push('/public/debug-dump.js', '/lexicon/sources/new-raw.json');
  const result = boundaries(extra);
  assert.deepEqual(result.notInSource, ['/public/debug-dump.js']);
  assert.ok(result.lexiconUnexpected.includes('/lexicon/sources/new-raw.json'));
  const sourceTree = evaluateSourceLexiconRuntime([...LEXICON_RUNTIME_FILES, 'lexicon/runtime/candidate-dump.json'].filter(file => !file.endsWith('delta.json')));
  assert.deepEqual([sourceTree.passed, sourceTree.unexpected, sourceTree.missing], [false, ['lexicon/runtime/candidate-dump.json'], ['lexicon/runtime/delta.json']]);
  assert.equal(evaluateSourceLexiconRuntime([...LEXICON_RUNTIME_FILES]).passed, true);
});

const yml = [
  'buildVersion: 0.3.2.0', 'directories:', '  output: release/0.3.2', '  buildResources: desktop', 'files:', '  - desktop/**/*',
  '  - LICENSES/text/**/*', '  - LICENSES/npm-original-notices/**/*', 'extraResources:', '  - from: resources/language/licenses', '    to: language/licenses', 'portable:',
  '  artifactName: Draftbound-${version}-Windows.exe', 'nsis:', '  artifactName: Draftbound-${version}-Setup.exe', '  oneClick: false',
].join('\r\n');
const product = { name: 'Draftbound', version: '0.3.2', buildVersion: '0.3.2.0' };

test('builder config parses and the 0.3.2 alignment passes', () => {
  const builder = parseBuilderConfig(yml);
  assert.deepEqual(builder, { buildVersion: '0.3.2.0', buildNumber: null, output: 'release/0.3.2', files: ['desktop/**/*', 'LICENSES/text/**/*', 'LICENSES/npm-original-notices/**/*'],
    extraResources: [{ from: 'resources/language/licenses', to: 'language/licenses' }], artifactNames: { portable: 'Draftbound-${version}-Windows.exe', nsis: 'Draftbound-${version}-Setup.exe' } });
  const result = checkReleaseVersionAlignment({ packageVersion: '0.3.2', builder, manifestProduct: product, actualReleaseDir: 'release/0.3.2' });
  assert.equal(result.passed, true, result.problems.join('; '));
  assert.throws(() => parseBuilderConfig('appId: x\n'), /SCHEMA_UNKNOWN/);
});

test('version conflicts and a wrong default output fail', () => {
  const builder = parseBuilderConfig(yml);
  const wrongVersion = checkReleaseVersionAlignment({ packageVersion: '0.3.3', builder, manifestProduct: product, actualReleaseDir: 'release/0.3.3' });
  assert.equal(wrongVersion.passed, false);
  assert.ok(wrongVersion.problems.some(item => item.startsWith('buildVersion 0.3.2.0')));
  assert.ok(wrongVersion.problems.some(item => item.startsWith('manifest product.version')));
  const wrongOutput = checkReleaseVersionAlignment({ packageVersion: '0.3.2', builder: parseBuilderConfig(yml.replace('release/0.3.2', 'release/0.3.1')), manifestProduct: product, actualReleaseDir: 'release/0.3.2' });
  assert.deepEqual(wrongOutput.problems, ['directories.output release/0.3.1 != release/0.3.2']);
  const wrongArtifact = checkReleaseVersionAlignment({ packageVersion: '0.3.2', builder: parseBuilderConfig(yml.replace('-Setup.exe', '-Installer.exe')), manifestProduct: product, actualReleaseDir: 'release/0.3.2' });
  assert.deepEqual(wrongArtifact.problems, ['nsis.artifactName resolves to Draftbound-0.3.2-Installer.exe != Draftbound-0.3.2-Setup.exe']);
  assert.equal(checkReleaseVersionAlignment({ packageVersion: '0.3.2', builder, manifestProduct: null, actualReleaseDir: 'release/0.3.2' }).passed, false);
});

test('revision 1 uses the four-part release display, Windows build number and literal artifact names', () => {
  const revisedYml = yml
    .replace('buildVersion: 0.3.2.0', 'buildVersion: 0.3.2.1\nbuildNumber: \'1\'')
    .replaceAll('release/0.3.2', 'release/0.3.2.1')
    .replace('Draftbound-${version}-Windows.exe', 'Draftbound-0.3.2.1-Windows.exe')
    .replace('Draftbound-${version}-Setup.exe', 'Draftbound-0.3.2.1-Setup.exe');
  const builder = parseBuilderConfig(revisedYml);
  const manifestProduct = { name: 'Draftbound', version: '0.3.2.1', buildVersion: '0.3.2.1' };
  const aligned = checkReleaseVersionAlignment({ packageVersion: '0.3.2', packageRevision: 1, builder, manifestProduct, actualReleaseDir: 'release/0.3.2.1' });
  assert.equal(builder.buildNumber, '1');
  assert.equal(aligned.passed, true, aligned.problems.join('; '));
  assert.equal(aligned.configured.releaseVersion, '0.3.2.1');
  assert.deepEqual(aligned.configured.expectedArtifacts, { nsis: 'Draftbound-0.3.2.1-Setup.exe', portable: 'Draftbound-0.3.2.1-Windows.exe' });

  const wrongBuildNumber = checkReleaseVersionAlignment({ packageVersion: '0.3.2', packageRevision: 1,
    builder: { ...builder, buildNumber: '2' }, manifestProduct, actualReleaseDir: 'release/0.3.2.1' });
  assert.ok(wrongBuildNumber.problems.includes('buildNumber 2 != 1'));
  const baseVersionArtifacts = checkReleaseVersionAlignment({ packageVersion: '0.3.2', packageRevision: 1,
    builder: { ...builder, artifactNames: { portable: 'Draftbound-${version}-Windows.exe', nsis: 'Draftbound-${version}-Setup.exe' } },
    manifestProduct, actualReleaseDir: 'release/0.3.2.1' });
  assert.ok(baseVersionArtifacts.problems.some(item => item.includes('Draftbound-0.3.2-Windows.exe != Draftbound-0.3.2.1-Windows.exe')));
  assert.ok(baseVersionArtifacts.problems.some(item => item.includes('Draftbound-0.3.2-Setup.exe != Draftbound-0.3.2.1-Setup.exe')));
});

test('revision metadata must be a valid bounded integer; revision zero keeps the legacy config shape', () => {
  const builder = parseBuilderConfig(yml);
  const defaultRevision = checkReleaseVersionAlignment({ packageVersion: '0.3.2', builder, manifestProduct: product, actualReleaseDir: 'release/0.3.2' });
  assert.equal(defaultRevision.passed, true, defaultRevision.problems.join('; '));
  const badRevision = checkReleaseVersionAlignment({ packageVersion: '0.3.2', packageRevision: 65536, builder, manifestProduct: product, actualReleaseDir: 'release/0.3.2' });
  assert.equal(badRevision.passed, false);
  assert.ok(badRevision.problems.some(item => /Build revision must be an integer within 0\.\.65535/.test(item)));
  const badZeroBuildNumber = checkReleaseVersionAlignment({ packageVersion: '0.3.2', packageRevision: 0,
    builder: { ...builder, buildNumber: '1' }, manifestProduct: product, actualReleaseDir: 'release/0.3.2' });
  assert.ok(badZeroBuildNumber.problems.includes('buildNumber 1 != 0'));
});

test('an explicit isolated release directory is reported separately and not as a version error', () => {
  const builder = parseBuilderConfig(yml);
  const isolated = checkReleaseVersionAlignment({ packageVersion: '0.3.2', builder, manifestProduct: product, releaseDirOverride: '/tmp/qa', actualReleaseDir: '../tmp/qa' });
  assert.equal(isolated.passed, true);
  assert.deepEqual(isolated.run, { defaultReleaseDir: 'release/0.3.2', actualReleaseDir: '../tmp/qa', isolatedOverride: true });
  const unexpectedDir = checkReleaseVersionAlignment({ packageVersion: '0.3.2', builder, manifestProduct: product, actualReleaseDir: 'release/0.3.1' });
  assert.deepEqual(unexpectedDir.problems, ['verified release directory release/0.3.1 != release/0.3.2']);
});

test('overall status is fail-closed', () => {
  const ok = id => ({ id, status: 'passed' });
  assert.equal(summarizeChecks([ok('a'), ok('b')], ['a', 'b']), 'passed');
  assert.equal(summarizeChecks([ok('a')], ['a', 'b']), 'incomplete');
  assert.equal(summarizeChecks([ok('a'), { id: 'b', status: 'not_run' }], ['a', 'b']), 'incomplete');
  assert.equal(summarizeChecks([ok('a'), { id: 'b', status: 'failed' }, { id: 'c', status: 'not_run' }], ['a']), 'failed');
  assert.equal(summarizeChecks([], []), 'incomplete');
});

test('report lifecycle: running marker first, immutable history, preserved previous latest', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-report-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const latest = path.join(dir, 'release-verification-0.3.2.json');
  await fs.writeFile(latest, JSON.stringify({ status: 'passed', legacy: true }));
  const first = await createReleaseRunReport({ reportDir: dir, baseName: 'release-verification-0.3.2', version: '0.3.2', scope: 'test' });
  await first.start();
  assert.equal(JSON.parse(await fs.readFile(latest, 'utf8')).status, 'running');
  const history = path.join(dir, 'release-verification-history');
  assert.equal((await fs.readdir(history)).filter(name => name.includes('-preserved-')).length, 1);
  // An aborted run leaves only the running marker, never the previous PASS.
  const aborted = await createReleaseRunReport({ reportDir: dir, baseName: 'release-verification-0.3.2', version: '0.3.2', scope: 'test' });
  await aborted.start();
  assert.equal(JSON.parse(await fs.readFile(latest, 'utf8')).runId, aborted.runId);
  await first.finish({ status: 'failed', checks: [] });
  await assert.rejects(first.finish({ status: 'passed', checks: [] }), error => error.code === 'EEXIST');
  const stored = JSON.parse(await fs.readFile(first.historyPath, 'utf8'));
  assert.deepEqual([stored.status, stored.runId], ['failed', first.runId]);
  assert.notEqual(first.runId, aborted.runId);
});

test('PE inspection is bounded for short, corrupt and valid headers', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-pe-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const write = async (name, bytes) => { const file = path.join(dir, name); await fs.writeFile(file, bytes); return file; };
  const short = await inspectPeFile(await write('short.exe', Buffer.from('MZ')));
  assert.deepEqual([short.hasMz, short.hasPeSignature, short.peOffset], [false, false, -1]);
  const header = Buffer.alloc(64); header.write('MZ'); header.writeUInt32LE(0x7fffffff, 0x3c);
  const outOfRange = await inspectPeFile(await write('range.exe', header));
  assert.deepEqual([outOfRange.hasMz, outOfRange.hasPeSignature], [true, false]);
  const valid = Buffer.alloc(140); valid.write('MZ'); valid.writeUInt32LE(128, 0x3c); valid.write('PE\0\0', 128, 'latin1'); valid.writeUInt16LE(0x8664, 132);
  const pe = await inspectPeFile(await write('valid.exe', valid));
  assert.deepEqual([pe.hasMz, pe.hasPeSignature, pe.machine, pe.sizeBytes], [true, true, 0x8664, 140]);
  assert.match(pe.sha256, /^[0-9a-f]{64}$/);
});
