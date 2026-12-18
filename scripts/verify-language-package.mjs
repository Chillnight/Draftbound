// Verify packaged language resources outside the ASAR. Never builds, launches or starts Java.
// Paths resolve from this file, so the result is identical from any working directory.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import releaseVersionModule from '../release-version.cjs';
import { CHECK_STATUS, parseBuilderConfig, summarizeChecks, createReleaseRunReport } from './release-package-checks.mjs';
import { verifyLanguagePackage } from './release-language-package-check.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { releaseVersion } = releaseVersionModule;
const version = releaseVersion(JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')));
const releaseDirOverride = process.env.DRAFTBOUND_RELEASE_DIR || null;
const releaseDir = path.resolve(root, releaseDirOverride || path.join('release', version));
const reportDir = path.resolve(root, process.env.DRAFTBOUND_RELEASE_REPORT_DIR || 'test-output');
const packagedResourcesDir = path.join(releaseDir, 'win-unpacked', 'resources');

const run = await createReleaseRunReport({
  reportDir, baseName: `language-package-verification-${version}`, version,
  scope: 'Packaged language resources against the pinned manifest and their sources. Static; no Java or app start.',
});
try {
  await run.start();
} catch (error) {
  console.error(`Language package verification could not claim its report (${error.code ?? 'ERROR'}): ${error.message}`);
  process.exit(1);
}

let checks = [], requiredIds = ['verifier-inputs'];
try {
  const builder = parseBuilderConfig(await fs.readFile(path.join(root, 'electron-builder.yml'), 'utf8'));
  let manifest = null;
  try { manifest = JSON.parse(await fs.readFile(path.join(root, 'language-resource-manifest.json'), 'utf8')); }
  catch (error) { checks.push({ id: 'manifest-readable', name: 'Language manifest is readable JSON', status: CHECK_STATUS.FAILED, passed: false, error: error.message }); }
  const result = await verifyLanguagePackage({ root, packagedResourcesDir, manifest, builder, packageVersion: version });
  checks.push(...result.checks);
  requiredIds = result.requiredIds;
} catch (error) {
  checks.push({ id: 'verifier-inputs', name: 'Verifier inputs are readable', status: CHECK_STATUS.FAILED, passed: false, error: error.stack ?? error.message });
}

const report = {
  status: summarizeChecks(checks, requiredIds),
  packagedResources: path.relative(root, packagedResourcesDir).replaceAll(path.sep, '/'),
  isolatedReleaseDir: Boolean(releaseDirOverride),
  requiredChecks: requiredIds,
  checks,
};
const publication = await run.finish(report);
console.log(`${report.status.toUpperCase()}: ${run.latestPath}`);
if (!publication.latestUpdated) console.log(`Latest view not updated (${publication.reason}); this run is only in its history file.`);
for (const item of checks) console.log(`- ${item.status}: ${item.id}`);
console.log(`History: ${run.historyPath}`);
if (report.status !== 'passed') process.exitCode = 1;
