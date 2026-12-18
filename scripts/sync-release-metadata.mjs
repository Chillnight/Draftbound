import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import versioning from '../release-version.cjs';

const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { releaseVersion, windowsBuildVersion } = versioning;

function replaceOne(text, pattern, replacement, label) {
  const matches = [...text.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'))];
  if (matches.length !== 1) throw new Error(`METADATA_ANCHOR_NOT_UNIQUE:${label}`);
  return text.replace(pattern, replacement);
}

/** package.json is authoritative; the other version fields are generated build inputs. */
export function planReleaseMetadata({ root = defaultRoot, version } = {}) {
  const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
  const metadata = JSON.parse(read('package.json'));
  const next = { ...metadata };
  if (version !== undefined) {
    next.version = version;
    next.draftboundBuildRevision = 0;
    windowsBuildVersion(next);
    const before = windowsBuildVersion(metadata).split('.').map(Number);
    const after = windowsBuildVersion(next).split('.').map(Number);
    const firstDifference = after.findIndex((part, index) => part !== before[index]);
    if (firstDifference >= 0 && after[firstDifference] < before[firstDifference]) throw new Error('VERSION_DOWNGRADE_REJECTED');
  }
  const release = releaseVersion(next);
  const windows = windowsBuildVersion(next);
  const revision = next.draftboundBuildRevision ?? 0;
  const plans = [];
  const add = (relative, transform) => {
    const before = read(relative);
    const after = transform(before);
    plans.push({ path: relative, before, after, changed: before !== after });
  };
  add('package.json', text => {
    let output = replaceOne(text, /^(  "version": ")[^"\r\n]+(")/m, `$1${next.version}$2`, 'package version');
    output = replaceOne(output, /^(  "draftboundBuildRevision": )\d+/m, `$1${revision}`, 'build revision');
    return output;
  });
  add('package-lock.json', text => {
    const pattern = /("name":\s*"draftbound",\r?\n\s*"version":\s*")[^"\r\n]+(")/g;
    if ([...text.matchAll(pattern)].length !== 2) throw new Error('LOCK_PACKAGE_ANCHORS_INVALID');
    const output = text.replace(pattern, `$1${next.version}$2`);
    const expected = JSON.parse(text);
    expected.version = next.version;
    expected.packages[''].version = next.version;
    if (JSON.stringify(JSON.parse(output)) !== JSON.stringify(expected)) throw new Error('LOCK_DEPENDENCY_CHANGE_REJECTED');
    return output;
  });
  add('electron-builder.yml', text => {
    let output = replaceOne(text, /^buildVersion: [^\r\n]+/m, `buildVersion: ${windows}`, 'Windows version');
    output = replaceOne(output, /^buildNumber: [^\r\n]+/m, `buildNumber: '${revision}'`, 'build number');
    output = replaceOne(output, /^(  output: )[^\r\n]+/m, `$1release/${release}`, 'output');
    output = replaceOne(output, /^(  artifactName: )Draftbound-[^\r\n]+-Windows\.exe/m, `$1Draftbound-${release}-Windows.exe`, 'portable name');
    return replaceOne(output, /^(  artifactName: )Draftbound-[^\r\n]+-Setup\.exe/m, `$1Draftbound-${release}-Setup.exe`, 'setup name');
  });
  add('desktop/installer-version.nsh', text => {
    const output = replaceOne(text, /^!define DB_RELEASE_VERSION "[^"\r\n]+"/m, `!define DB_RELEASE_VERSION "${release}"`, 'NSIS release');
    return replaceOne(output, /^!define DB_WINDOWS_BUILD_VERSION "[^"\r\n]+"/m, `!define DB_WINDOWS_BUILD_VERSION "${windows}"`, 'NSIS Windows version');
  });
  const updateProduct = text => replaceOne(text, /"product":\s*\{[\s\S]*?\}/, block => {
    const output = replaceOne(block, /("version": ")[^"]+(")/, `$1${release}$2`, 'manifest release');
    return replaceOne(output, /("buildVersion": ")[^"]+(")/, `$1${windows}$2`, 'manifest Windows version');
  }, 'manifest product');
  add('language-resource-manifest.json', updateProduct);
  const manifest = plans.at(-1);
  if (JSON.parse(manifest.before).packaging?.offlineNotices) {
    add('LICENSES/offline/language-resource-manifest.json', text => {
      if (text !== manifest.before) throw new Error('OFFLINE_MANIFEST_DRIFT');
      return manifest.after;
    });
  }
  return { release, windows, files: plans };
}

export function writeReleaseMetadata(plan, root = defaultRoot) {
  for (const file of plan.files) {
    if (fs.readFileSync(path.join(root, file.path), 'utf8') !== file.before) throw new Error(`METADATA_BASE_CHANGED:${file.path}`);
  }
  for (const file of plan.files) if (file.changed) fs.writeFileSync(path.join(root, file.path), file.after);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const versionIndex = args.indexOf('--version');
    const version = versionIndex >= 0 ? args[versionIndex + 1] : undefined;
    if (versionIndex >= 0 && (!version || version.startsWith('--'))) throw new Error('VERSION_ARGUMENT_REQUIRED');
    if (args.some((arg, index) => !['--version', '--write', '--check'].includes(arg) && !(versionIndex >= 0 && index === versionIndex + 1))) throw new Error('UNKNOWN_ARGUMENT');
    if (args.includes('--write') && args.includes('--check')) throw new Error('CHOOSE_WRITE_OR_CHECK');
    const plan = planReleaseMetadata({ version });
    const changed = plan.files.filter(file => file.changed).map(file => file.path);
    if (args.includes('--check') && changed.length) throw new Error(`RELEASE_METADATA_DRIFT:${changed.join(',')}`);
    if (args.includes('--write')) writeReleaseMetadata(plan);
    console.log(JSON.stringify({ release: plan.release, windowsBuildVersion: plan.windows,
      status: args.includes('--write') ? 'SYNCHRONIZED' : args.includes('--check') ? 'PASS' : 'PREVIEW', changed }, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
