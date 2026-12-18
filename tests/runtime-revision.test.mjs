import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import releaseVersions from '../release-version.cjs';

const metadata = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');

test('desktop runtime derives one full application version from shared metadata', () => {
  const expectedVersion = releaseVersions.releaseVersion(metadata);
  const revision = metadata.draftboundBuildRevision ?? 0;
  assert.equal(expectedVersion, revision === 0 ? metadata.version : `${metadata.version}.${revision}`);
  assert.equal(releaseVersions.windowsBuildVersion(metadata), `${metadata.version}.${revision}`);
  assert.equal(releaseVersions.releaseVersion({ ...metadata, draftboundBuildRevision: 7 }), `${metadata.version}.7`);
  assert.equal(releaseVersions.windowsBuildVersion({ ...metadata, draftboundBuildRevision: 7 }), `${metadata.version}.7`);
  assert.match(main, /const applicationMetadata = JSON\.parse\(await fs\.readFile\(path\.join\(sourceRoot, 'package\.json'\), 'utf8'\)\);/);
  assert.equal((main.match(/path\.join\(sourceRoot, 'package\.json'\)/g) || []).length, 1);
  assert.match(main, /const applicationVersion = releaseVersions\.releaseVersion\(applicationMetadata\);/);
  assert.doesNotMatch(main, /app\.getVersion\(\)/);
  assert.match(main, /appVersion:\s*applicationVersion/);
});
