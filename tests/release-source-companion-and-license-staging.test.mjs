import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { prepareLanguageLicenseStaging } from '../scripts/prepare-language-license-staging.mjs';
import { prepareReleaseCompanion } from '../scripts/prepare-release-companion.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function tempDirectory(t, prefix) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test('license staging copies only license texts and npm notices and fails closed on drift', async t => {
  const root = await tempDirectory(t, 'draftbound-license-stage-');
  const inputs = {
    'LICENSES/text/MIT.txt': 'MIT text\n',
    'LICENSES/npm-original-notices/sample/NOTICE.txt': 'Original notice\n',
    'LICENSES/source-jars/should-not-stage.zip': 'source archive',
  };
  for (const [relative, value] of Object.entries(inputs)) {
    const file = path.join(root, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, value);
  }

  const staged = await prepareLanguageLicenseStaging({ projectRoot: root, write: true });
  assert.equal(staged.passed, true);
  assert.equal(staged.files, 2);
  assert.equal(staged.wrote, true);
  assert.equal(await fs.readFile(path.join(staged.target, 'text/MIT.txt'), 'utf8'), 'MIT text\n');
  assert.equal(await fs.readFile(path.join(staged.target, 'npm-original-notices/sample/NOTICE.txt'), 'utf8'), 'Original notice\n');
  assert.deepEqual(await fs.readdir(staged.target), ['npm-original-notices', 'text']);

  await fs.writeFile(path.join(root, 'LICENSES/text/MIT.txt'), 'changed\n');
  await assert.rejects(prepareLanguageLicenseStaging({ projectRoot: root, write: true }), { code: 'LICENSE_STAGING_TARGET_DRIFT' });
  const check = await prepareLanguageLicenseStaging({ projectRoot: root });
  assert.equal(check.passed, false);
  assert.deepEqual(check.mismatched, ['text/MIT.txt']);
});

test('license staging rejects an archive placed among legal texts', async t => {
  const root = await tempDirectory(t, 'draftbound-license-input-');
  const legal = path.join(root, 'LICENSES', 'text');
  await fs.mkdir(legal, { recursive: true });
  await fs.writeFile(path.join(legal, 'source.zip'), 'archive');
  await assert.rejects(prepareLanguageLicenseStaging({ projectRoot: root }), /only accepts legal texts and notices, not archives/u);
});

test('source companion is copied and verified as an exact separately delivered set', async t => {
  const root = await tempDirectory(t, 'draftbound-source-root-');
  const output = await tempDirectory(t, 'draftbound-source-output-');
  const frozenW6 = await tempDirectory(t, 'draftbound-frozen-w6-');
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '0.3.2' }));
  const archive = Buffer.from('corresponding source bytes');
  const recipe = Buffer.from('build recipe');
  const sourceExport = Buffer.from('original source export');
  const sourceFiles = [
    { path: 'sources/archives/example-source.zip', sourcePath: 'LICENSES/source-jars/example-source.zip', name: 'Example source', kind: 'source-archive', size: archive.length, sha256: sha256(archive), packaged: false },
    { path: 'sources/recipes/build.ps1', sourcePath: 'scripts/build-example.ps1', name: 'Example recipe', kind: 'build-recipe', size: recipe.length, sha256: sha256(recipe), packaged: false },
    { path: 'sources/archives/openthesaurus.zip', sourcePath: 'data/external/openthesaurus/OpenThesaurus-Textversion.zip', sourceRoot: 'frozen-w6', name: 'OpenThesaurus source export', kind: 'source-archive', size: sourceExport.length, sha256: sha256(sourceExport), packaged: false },
  ];
  for (const [relative, bytes] of [['LICENSES/source-jars/example-source.zip', archive], ['scripts/build-example.ps1', recipe]]) {
    const file = path.join(root, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, bytes);
  }
  const externalSource = path.join(frozenW6, 'data/external/openthesaurus/OpenThesaurus-Textversion.zip');
  await fs.mkdir(path.dirname(externalSource), { recursive: true });
  await fs.writeFile(externalSource, sourceExport);
  await fs.writeFile(path.join(root, 'language-resource-manifest.json'), JSON.stringify({
    product: { name: 'Draftbound', version: '0.3.2', buildVersion: '0.3.2.0' },
    sourceArtifacts: { separateSourceCompanion: { delivery: 'separate-from-application-and-installer', files: sourceFiles } },
  }));

  await assert.rejects(prepareReleaseCompanion({ projectRoot: root, outputDirectory: path.join(output, 'missing-root') }), /explicit --source-root frozen-w6/u);
  const staged = await prepareReleaseCompanion({ projectRoot: root, outputDirectory: path.join(output, 'release-companion'), sourceRoots: { 'frozen-w6': frozenW6 }, write: true });
  assert.equal(staged.passed, true);
  assert.equal(staged.files, 3);
  assert.equal(staged.wrote, true);
  assert.equal(await fs.readFile(path.join(output, 'release-companion', 'sources/archives/example-source.zip'), 'utf8'), archive.toString());
  const inventory = JSON.parse(await fs.readFile(path.join(output, 'release-companion', 'SOURCE-CONTENTS.json'), 'utf8'));
  assert.equal(inventory.delivery, 'separate-from-application-and-installer');
  assert.equal(inventory.files.length, 3);
  assert.ok(inventory.files.every(file => file.packaged === false));
  assert.equal(inventory.files.find(file => file.path === 'sources/archives/openthesaurus.zip').sourceRoot, 'frozen-w6');
  assert.equal(await fs.readFile(path.join(output, 'release-companion', 'sources/archives/openthesaurus.zip'), 'utf8'), sourceExport.toString());

  await fs.writeFile(path.join(output, 'release-companion', 'sources/archives/example-source.zip'), 'changed');
  await assert.rejects(prepareReleaseCompanion({ projectRoot: root, outputDirectory: path.join(output, 'release-companion'), sourceRoots: { 'frozen-w6': frozenW6 }, write: true }), { code: 'SOURCE_COMPANION_TARGET_DRIFT' });
  const check = await prepareReleaseCompanion({ projectRoot: root, outputDirectory: path.join(output, 'release-companion'), sourceRoots: { 'frozen-w6': frozenW6 } });
  assert.equal(check.passed, false);
  assert.deepEqual(check.mismatched, ['sources/archives/example-source.zip']);
});

test('source companion rejects unsafe, installer-packaged, PDF, and in-tree pins', async t => {
  const root = await tempDirectory(t, 'draftbound-source-pin-');
  const output = await tempDirectory(t, 'draftbound-source-output-');
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ version: '0.3.2' }));
  const writeManifest = files => fs.writeFile(path.join(root, 'language-resource-manifest.json'), JSON.stringify({
    product: { name: 'Draftbound', version: '0.3.2', buildVersion: '0.3.2.0' },
    sourceArtifacts: { separateSourceCompanion: { delivery: 'separate-from-application-and-installer', files } },
  }));
  const base = { path: 'sources/a.zip', sourcePath: 'LICENSES/source-jars/a.zip', size: 1, sha256: 'a'.repeat(64), packaged: false };
  for (const [record, pattern] of [
    [{ ...base, sourcePath: '../outside.zip' }, /RELEASE_UNSAFE_PATH/u],
    [{ ...base, packaged: true }, /packaged/u],
    [{ ...base, path: 'sources/reference.pdf' }, /PDFs are not permitted/u],
    [{ ...base, path: 'SOURCE-CONTENTS.json' }, /reserved inventory path/u],
    [{ ...base, path: 'source-contents.JSON' }, /reserved inventory path/u],
    [{ ...base, path: 'sources/NUL.zip' }, /RELEASE_UNSAFE_PATH/u],
    [{ ...base, path: 'sources/a.zip:stream' }, /RELEASE_UNSAFE_PATH/u],
  ]) {
    await writeManifest([record]);
    await assert.rejects(prepareReleaseCompanion({ projectRoot: root, outputDirectory: path.join(output, 'release-companion') }), pattern);
  }
  await writeManifest([{ ...base, sourcePath: 'missing/source.zip' }]);
  await assert.rejects(prepareReleaseCompanion({ projectRoot: root, outputDirectory: path.join(output, 'release-companion') }), { code: 'ENOENT' });
  await assert.rejects(prepareReleaseCompanion({ projectRoot: root, outputDirectory: path.join(root, 'resources/language/sources') }), /outside the application source tree/u);
});

test('default companion is versioned externally, deterministic and refuses drift or aliases before copying', async t => {
  const parent = await tempDirectory(t, 'draftbound-source-guard-');
  const root = path.join(parent, 'Main');
  const mapped = path.join(parent, 'mapped');
  for (const directory of [root, mapped]) await fs.mkdir(directory);
  const packageFile = path.join(root, 'package.json');
  const manifestFile = path.join(root, 'language-resource-manifest.json');
  await fs.writeFile(packageFile, JSON.stringify({ version: '0.3.8', draftboundBuildRevision: 1 }));
  const product = { name: 'Draftbound', version: '0.3.8.1', buildVersion: '0.3.8.1' };
  const writeManifest = files => fs.writeFile(manifestFile, JSON.stringify({
    product, sourceArtifacts: { separateSourceCompanion: { delivery: 'separate-from-application-and-installer', files } }
  }));
  const files = ['first', 'second'].map((value, index) => ({
    path: 'files/' + value + '.zip', sourcePath: value + '.zip', ...(index ? { sourceRoot: 'orthos-w6' } : {}),
    size: value.length, sha256: sha256(value), packaged: false
  }));
  const options = { projectRoot: root, sourceRoots: { 'orthos-w6': mapped }, write: true };
  const output = path.join(parent, 'release-companions', product.version, 'Draftbound-0.3.8.1-Sources');
  await writeManifest(files);
  await fs.writeFile(path.join(root, 'first.zip'), 'first');
  await assert.rejects(prepareReleaseCompanion(options), { code: 'ENOENT' });
  await fs.writeFile(path.join(mapped, 'second.zip'), 'tampered');
  await assert.rejects(prepareReleaseCompanion(options), /differs from manifest pin/);
  await assert.rejects(fs.stat(path.dirname(output)), {code:'ENOENT'});
  await fs.writeFile(path.join(mapped, 'second.zip'), 'second');
  await writeManifest([files[0], {...files[1], path:'files/FIRST.zip'}]);
  await assert.rejects(prepareReleaseCompanion(options), /Duplicate source companion destination/);
  await writeManifest(files);
  await assert.rejects(prepareReleaseCompanion({...options, outputDirectory:path.join(mapped,'output')}), /overlaps/);
  await assert.rejects(prepareReleaseCompanion({...options, outputDirectory:parent}), /without overlap/);
  const alias = path.join(parent, 'alias');
  await fs.symlink(root, alias, 'junction');
  await assert.rejects(prepareReleaseCompanion({...options, outputDirectory:path.join(alias,'missing','output')}), /links/);
  await fs.link(path.join(mapped,'second.zip'), path.join(mapped, 'link.zip'));
  await assert.rejects(prepareReleaseCompanion(options), /links/);
  await fs.unlink(path.join(mapped,'link.zip'));
  assert.equal((await prepareReleaseCompanion(options)).output, output);
  const inventory = path.join(output, 'SOURCE-CONTENTS.json');
  const exact = await fs.readFile(inventory);
  assert.equal((await prepareReleaseCompanion(options)).wrote, false);
  assert.deepEqual(await fs.readFile(inventory), exact);
  await fs.mkdir(path.join(output, 'extra'));
  await assert.rejects(prepareReleaseCompanion(options), {code:'SOURCE_COMPANION_TARGET_DRIFT'});
  await fs.rmdir(path.join(output, 'extra'));
  await fs.writeFile(inventory,'{}');
  await assert.rejects(prepareReleaseCompanion(options), {code:'SOURCE_COMPANION_TARGET_DRIFT'});
  assert.equal(await fs.readFile(inventory,'utf8'), '{}');
  await fs.writeFile(packageFile, JSON.stringify({version:'0.3.9'}));
  await assert.rejects(prepareReleaseCompanion(options), /version or build mismatch/);
});

test('license audit marks every OpenThesaurus input external and gates the generated companion inventory', async () => {
  const source = await fs.readFile(new URL('../scripts/audit-language-licenses.mjs', import.meta.url), 'utf8');
  const specsMatch = source.match(/const openThesaurusSourceSpecs=\[([\s\S]*?)\n  \];/u);
  assert.ok(specsMatch, 'OpenThesaurus companion source specs must exist');
  const specs = [...specsMatch[1].matchAll(/\{[^{}]*\}/gu)].map(match => match[0]);
  assert.equal(specs.length, 3);
  for (const spec of specs) {
    assert.match(spec, /sourceRoot:'orthos-w6'/u);
    assert.match(spec, /packaged:false/u);
  }

  const inventoryStart = source.indexOf('const sourceCompanionFiles=[');
  const externalGate = source.indexOf('if(sourceCompanionFiles.some(item=>item.packaged!==false))', inventoryStart);
  const manifestWrite = source.indexOf("await fs.writeFile(manifestPath, serialized, 'utf8')", externalGate);
  assert.ok(inventoryStart >= 0, 'source companion inventory must be generated');
  assert.ok(externalGate > inventoryStart, 'generated companion inventory must be checked');
  assert.ok(manifestWrite > externalGate, 'external-only assertion must run before manifest write');
});
