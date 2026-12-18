import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { planReleaseMetadata, writeReleaseMetadata } from '../scripts/sync-release-metadata.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'draftbound-release-metadata-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const files = {
    'package.json': JSON.stringify({ name: 'draftbound', version: '0.3.2', draftboundBuildRevision: 9 }, null, 2),
    'package-lock.json': JSON.stringify({ name: 'draftbound', version: '0.3.2', lockfileVersion: 3,
      packages: { '': { name: 'draftbound', version: '0.3.2' }, 'node_modules/example': { version: '0.3.2', integrity: 'unchanged' } } }, null, 2),
    'electron-builder.yml': "buildVersion: 0.3.2.9\nbuildNumber: '9'\ndirectories:\n  output: release/0.3.2.9\nportable:\n  artifactName: Draftbound-0.3.2.9-Windows.exe\nnsis:\n  artifactName: Draftbound-0.3.2.9-Setup.exe\n",
    'desktop/installer-version.nsh': '!define DB_RELEASE_VERSION "0.3.2.9"\n!define DB_WINDOWS_BUILD_VERSION "0.3.2.9"\n',
    'language-resource-manifest.json': JSON.stringify({ product: { version: '0.3.2.9', buildVersion: '0.3.2.9' },
      components: [{ version: '0.3.2.9', licenseExpression: 'EXAMPLE' }] }, null, 2),
  };
  for (const [relative, text] of Object.entries(files)) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  return root;
}

test('new releases migrate from corrective versions to SemVer without rewriting dependency or component versions', t => {
  const root = fixture(t);
  const plan = planReleaseMetadata({ root, version: '0.3.3' });
  assert.equal(plan.release, '0.3.3');
  assert.equal(plan.windows, '0.3.3.0');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version, '0.3.2', 'preview has no side effects');
  writeReleaseMetadata(plan, root);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).draftboundBuildRevision, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'))).packages['node_modules/example'].version, '0.3.2');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'language-resource-manifest.json'))).components[0].version, '0.3.2.9');
  assert.equal(planReleaseMetadata({ root }).files.some(file => file.changed), false, 'generated metadata is stable');
});

test('downgrades and invalid target versions leave all metadata unchanged', t => {
  const root = fixture(t);
  for (const version of ['0.3.1', '0.3.2', '0.3.3.1', 'v0.3.3', '0.3.3-beta']) assert.throws(() => planReleaseMetadata({ root, version }));
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).draftboundBuildRevision, 9);
});

test('a concurrent edit is detected before the first metadata write', t => {
  const root = fixture(t);
  const plan = planReleaseMetadata({ root, version: '0.3.3' });
  fs.appendFileSync(path.join(root, 'electron-builder.yml'), '# independent edit\n');
  assert.throws(() => writeReleaseMetadata(plan, root), /METADATA_BASE_CHANGED/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version, '0.3.2');
});

test('the offline language manifest tracks version changes and rejects unrelated edits', t => {
  const root = fixture(t);
  const source = path.join(root, 'language-resource-manifest.json');
  const target = path.join(root, 'LICENSES/offline/language-resource-manifest.json');
  const manifest = JSON.parse(fs.readFileSync(source));
  manifest.packaging = {offlineNotices: []};
  fs.mkdirSync(path.dirname(target), {recursive:true});
  for (const file of [source,target]) fs.writeFileSync(file, JSON.stringify(manifest,null,2));
  writeReleaseMetadata(planReleaseMetadata({root, version:'0.3.9'}),root);
  assert.equal(fs.readFileSync(target,'utf8'), fs.readFileSync(source,'utf8'));
  fs.appendFileSync(target,' ');
  assert.throws(() => planReleaseMetadata({root}), /OFFLINE_MANIFEST_DRIFT/);
});
