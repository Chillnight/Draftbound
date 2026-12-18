// M5-L: the license generators describe only the M5 inventory and reject any Java/LanguageTool/bridge/JAR payload.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  auditShippedPayload, buildManifest, createFrozenSourceReader, findJavaPayload, idList, serializeManifest, verifyFrozenSources,
} from '../scripts/audit-language-licenses.mjs';
import {npmNoticeFiles, renderLanguageNotices, supplementalSection} from '../scripts/write-language-notices.mjs';
import {verifyOfflineNotices} from '../scripts/offline-notices.mjs';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const manifestPath = path.join(projectRoot, 'language-resource-manifest.json');
const CODE = 'LANGUAGE_PAYLOAD_JAVA_FORBIDDEN';

async function tempRoot(t, files = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'draftbound-m5l-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  await fs.copyFile(path.join(projectRoot, 'electron-builder.yml'), path.join(root, 'electron-builder.yml'));
  await fs.mkdir(path.join(root, 'resources/language/licenses'), {recursive: true});
  await fs.mkdir(path.join(root, 'LICENSES/offline'), {recursive: true});
  await fs.writeFile(path.join(root, 'resources/language/licenses/MIT.txt'), 'MIT');
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({name: 'fixture', version: '1.0.0', dependencies: {'fixture-dep': '1.0.0'}}));
  await fs.mkdir(path.join(root, 'node_modules/fixture-dep'), {recursive: true});
  await fs.writeFile(path.join(root, 'node_modules/fixture-dep/package.json'), JSON.stringify({name: 'fixture-dep', version: '1.0.0'}));
  for (const [relative, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(root, ...relative.split('/'))), {recursive: true});
    await fs.writeFile(path.join(root, ...relative.split('/')), content);
  }
  return root;
}
async function writeBuilderConfig(root, replace) {
  const file = path.join(root, 'electron-builder.yml');
  const text = await fs.readFile(file, 'utf8');
  const next = replace(text);
  assert.notEqual(next, text, 'the test change must alter electron-builder.yml');
  await fs.writeFile(file, next);
}

test('the manifest is reproduced byte for byte from the current M5 files', async () => {
  const {manifest} = await buildManifest({projectRoot});
  const checkedIn = await fs.readFile(manifestPath, 'utf8');
  assert.equal(serializeManifest(manifest), checkedIn);
});

test('the manifest describes no Java, LanguageTool, bridge or JAR component but keeps the LanguageTool-derived attribution', async () => {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  assert.equal(manifest.components.some(c => /jar|java|bridge/iu.test(c.type) || /^LanguageTool/u.test(c.name)), false);
  assert.deepEqual(findJavaPayload(manifest.fileGroups.flatMap(g => g.files.map(f => f.path))), []);
  assert.equal(manifest.packaging.extraResources.length, 2);
  assert.deepEqual(manifest.packaging.extraResources[1], {from: 'LICENSES/offline', to: 'notices'});
  assert.deepEqual(manifest.packaging.extraResources[0], {from: 'resources/language/licenses', to: 'language/licenses'});
  const derived = manifest.upstreamPins.languageToolDerivedData;
  assert.equal(derived.licenseExpression, 'LGPL-2.1-or-later');
  assert.match(derived.commit, /^[0-9a-f]{40}$/u);
  await fs.access(path.join(projectRoot, 'LICENSES/text/LGPL-2.1.txt'));
  assert.ok(manifest.components.some(c => c.type === 'Extracted German morphology dictionaries' && /no longer shipped/u.test(c.derivedFrom)));
});

test('the notice file and the copied npm notices are reproduced exactly from the manifest', async () => {
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const existing = await fs.readFile(path.join(projectRoot, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  assert.equal(renderLanguageNotices(manifest, supplementalSection(existing)), existing);
  assert.match(existing, /^# Draftbound — Language resource notices\n/u);
  assert.match(existing, /GPL-3\.0-only for the derived frami/u);
  assert.match(existing, /SCOWL-derived/u);
  assert.match(existing, /Daniel Naber/u);
  assert.match(existing, /Duden online lookup/u);
  assert.match(existing, /lgpl-2\.1 \/ GPL-2\.0 \/ MPL-1\.1/iu);
  const filesToRead = await verifyOfflineNotices({ projectRoot });
  assert.equal(filesToRead.length, 55);
  assert.ok(filesToRead.some(entry => entry.name === 'LICENSES/text/Wiktionary-credits.txt'));
  assert.equal(filesToRead.filter(item => item.external).length, 2);
  assert.match(existing, /^## LanguageTool-derived data$/mu);
  assert.match(existing, /LGPL-2\.1-or-later/u);
  const files = npmNoticeFiles(manifest);
  assert.ok(files.length >= 8);
  for (const item of files) {
    const copy = await fs.readFile(path.join(projectRoot, item.directory, item.name));
    assert.ok(copy.equals(await fs.readFile(path.join(projectRoot, item.source))), item.source);
  }
});

test('only the license staging directory exists under resources/language and nothing else is shipped from there', async () => {
  assert.deepEqual((await fs.readdir(path.join(projectRoot, 'resources/language'))).sort(), ['licenses']);
  await assert.rejects(fs.access(path.join(projectRoot, 'language-service')));
  const {shippedFileCount} = await auditShippedPayload(projectRoot);
  assert.ok(shippedFileCount > 100);
});

test('findJavaPayload flags Java, LanguageTool, bridge and JAR names but not ordinary Orthos files', () => {
  assert.deepEqual(findJavaPayload([
    'resources/language/languagetool/libs/guava.jar',
    'resources/language/runtime/bin/java.exe',
    'resources/language/bridge/DraftboundLtBridge.class',
    'x/Foo.java',
    'x/bin/javaw.exe',
    'x/bin/server/jvm.dll',
    'language-service/java-supervisor.mjs',
    'a/org/languagetool/resource/de/x.txt',
  ]).length, 8);
  assert.deepEqual(findJavaPayload([
    'language-engine/orthos-grammar/migration/lt-rule-map.json',
    'language-engine/orthos-grammar/core/dist/orthos_grammar_core.wasm',
    'lexicon/runtime/morphology-de/german.dict',
    'lexicon/runtime/orthos-de/NOTICE.txt',
    'node_modules/hunspell-asm/dist/cjs/index.js',
    'dictionaries/de_DE_frami.dic',
  ]), []);
});

test('a clean shipped payload passes and excluded build output is not treated as shipped', async t => {
  const root = await tempRoot(t, {
    'language-engine/orthos-grammar/core/target/debug/build-helper.jar': 'excluded from the package',
    'language-engine/orthos-grammar/core/dist/orthos_grammar_core.wasm': 'wasm',
    'desktop/main.mjs': '// app',
    'tests/old-fixture.jar': 'not part of the package',
  });
  const result = await auditShippedPayload(root);
  assert.ok(result.shippedFileCount >= 3);
});

test('old LanguageTool, Java and JAR dummies are rejected with a clear error and never selected', async t => {
  const root = await tempRoot(t, {
    'resources/language/languagetool/libs/guava.jar': 'dummy',
    'resources/language/runtime/bin/java.exe': 'dummy',
    'resources/language/bridge/DraftboundLtBridge.class': 'dummy',
  });
  await assert.rejects(auditShippedPayload(root), error => error.code === CODE && /resources\/language\/languagetool/u.test(error.message) && /resources\/language\/runtime/u.test(error.message));
  // the manifest builder stops at the same check before it reads anything else
  await assert.rejects(buildManifest({projectRoot: root}), error => error.code === CODE);
});

test('a Java file inside any shipped directory is an error, not a silent selection', async t => {
  for (const relative of ['dictionaries/stray.jar', 'public/helper/java.exe', 'language-engine/x/DraftboundLtBridge.js', 'lexicon/runtime/Thing.class', 'desktop/org/languagetool/x.txt', 'node_modules/fixture-dep/lib/helper.jar']) {
    const root = await tempRoot(t, {[relative]: 'dummy'});
    await assert.rejects(auditShippedPayload(root), error => error.code === CODE && error.message.includes(relative), relative);
  }
});

test('the retired language-service directory and an old resources layout are rejected', async t => {
  const leftover = await tempRoot(t, {'language-service/readme.txt': 'old'});
  await assert.rejects(auditShippedPayload(leftover), error => error.code === CODE && /language-service/u.test(error.message));

  const oldConfig = await tempRoot(t);
  await writeBuilderConfig(oldConfig, text => text.replace(
    /extraResources:\r?\n {2}- from: resources\/language\/licenses\r?\n {4}to: language\/licenses/u,
    'extraResources:\n  - from: resources/language/runtime\n    to: language/runtime\n  - from: resources/language/languagetool\n    to: language/languagetool\n  - from: resources/language/licenses\n    to: language/licenses'));
  await assert.rejects(auditShippedPayload(oldConfig), error => error.code === CODE && /extraResources/u.test(error.message));
});

test('source and package boundaries stay protected', async t => {
  const cases = [
    [text => text.replace('  - LICENSES/text/**/*', '  - LICENSES/text/**/*\n  - LICENSES/**/*'), /Overbroad license\/source include/u],
    [text => text.replace('  - LICENSES/text/**/*', '  - LICENSES/text/**/*\n  - LICENSES/source-jars/**/*'), /Overbroad license\/source include/u],
    [text => text.replace('  - language-resource-manifest.json', '  - package.json'), /Missing electron-builder files entry: language-resource-manifest\.json/u],
    [text => text.replace(/(extraResources:[\s\S]*?to: language\/licenses)/u, '$1\n  - from: dictionaries\n    to: language/dictionaries'), /extraResources must equal the reviewed license directories/u],
    [text => text.replace('  - public/**/*', '  - public/**/*\n  - resources/language/upstream/**/*'), /Full upstream\/runtime staging|Java, LanguageTool/u],
  ];
  for (const [change, pattern] of cases) {
    const root = await tempRoot(t);
    await writeBuilderConfig(root, change);
    await assert.rejects(auditShippedPayload(root), pattern);
  }
});

test('pinned external OpenThesaurus inputs are verified and a missing or altered input stops generation', async () => {
  await assert.rejects(buildManifest({projectRoot, readExternalSource: async () => Buffer.from('altered')}), /Pinned OpenThesaurus source changed/u);
  await assert.rejects(buildManifest({projectRoot, readExternalSource: async () => { throw Object.assign(new Error('missing'), {code: 'ENOENT'}); }}), {code: 'ENOENT'});
  await assert.rejects(createFrozenSourceReader(null)('data/external/x.zip'), /--w6-source-root/u);
  const reader = createFrozenSourceReader(path.join(os.tmpdir(), 'draftbound-no-such-root'));
  await assert.rejects(reader('../escape.zip'), /escapes its explicit root/u);
  await assert.rejects(verifyFrozenSources([{sourcePath: 'a', size: 1, sha256: '0'.repeat(64)}], async () => Buffer.from('b')), /Pinned OpenThesaurus source changed: a/u);
  const unverified = await buildManifest({projectRoot});
  assert.equal(unverified.externalSourcesVerified, false);
});

test('unknown license identifiers are still rejected, including the licenses of the removed Java libraries', () => {
  assert.deepEqual(idList('MIT AND (LGPL-2.1-only OR GPL-2.0-only OR MPL-1.1)'), ['MIT', 'LGPL-2.1-only', 'GPL-2.0-only', 'MPL-1.1']);
  for (const retired of ['Apache-2.0', 'EPL-1.0', 'EDL-1.0', 'CDDL-1.1', 'LGPL-3.0-only', 'LicenseRef-Microsoft-Visual-Cpp-Runtime', 'Something-Else-1.0']) {
    assert.throws(() => idList(retired), new RegExp(`Unknown license identifier: ${retired}`, 'u'), retired);
  }
});
