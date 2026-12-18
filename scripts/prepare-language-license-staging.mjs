import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INPUTS = Object.freeze([
  ['LICENSES/text', 'text'],
  ['LICENSES/npm-original-notices', 'npm-original-notices'],
]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function walkFiles(base, prefix = '') {
  const records = [];
  for (const entry of await fs.readdir(base, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(base, entry.name);
    const stat = await fs.lstat(absolute);
    if (stat.isSymbolicLink()) throw new Error(`License staging rejects symlinks: ${relative}`);
    if (stat.isDirectory()) records.push(...await walkFiles(absolute, relative));
    else if (stat.isFile()) records.push({ relative, absolute });
    else throw new Error(`License staging rejects special entries: ${relative}`);
  }
  return records;
}

export async function collectLanguageLicenseInputs(projectRoot = root) {
  const records = [];
  for (const [sourcePrefix, outputPrefix] of INPUTS) {
    const sourceRoot = path.join(projectRoot, ...sourcePrefix.split('/'));
    const files = await walkFiles(sourceRoot);
    for (const file of files) {
      if (/\.(?:pdf|zip|jar|tar|tgz|tar\.gz|tar\.xz|tar\.bz2)$/iu.test(file.relative)) {
        throw new Error(`License staging only accepts legal texts and notices, not archives: ${sourcePrefix}/${file.relative}`);
      }
      const bytes = await fs.readFile(file.absolute);
      records.push({ path: `${outputPrefix}/${file.relative}`, source: `${sourcePrefix}/${file.relative}`, size: bytes.length, sha256: hash(bytes), bytes });
    }
  }
  records.sort((a, b) => a.path.localeCompare(b.path, 'en'));
  if (!records.length) throw new Error('No license texts or original npm notices were found.');
  return records;
}

async function inspectStaging(target, expected) {
  const actual = await walkFiles(target).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (actual === null) return { passed: false, reason: 'staging directory is missing', missing: expected.map(item => item.path), unexpected: [], mismatched: [] };
  const expectedByPath = new Map(expected.map(item => [item.path, item]));
  const actualByPath = new Map(actual.map(item => [item.relative, item]));
  const missing = [...expectedByPath.keys()].filter(name => !actualByPath.has(name)).sort();
  const unexpected = [...actualByPath.keys()].filter(name => !expectedByPath.has(name)).sort();
  const mismatched = [];
  for (const [name, record] of expectedByPath) {
    const targetFile = actualByPath.get(name);
    if (!targetFile) continue;
    const bytes = await fs.readFile(targetFile.absolute);
    if (bytes.length !== record.size || hash(bytes) !== record.sha256) mismatched.push(name);
  }
  return { passed: !missing.length && !unexpected.length && !mismatched.length, missing, unexpected, mismatched };
}

export async function prepareLanguageLicenseStaging({ projectRoot = root, write = false } = {}) {
  const records = await collectLanguageLicenseInputs(projectRoot);
  const target = path.join(projectRoot, 'resources', 'language', 'licenses');
  try {
    const stat = await fs.lstat(target);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('License staging target must be a regular directory.');
    const existing = await inspectStaging(target, records);
    if (existing.passed) return { ...existing, target, files: records.length, bytes: records.reduce((sum, item) => sum + item.size, 0), wrote: false };
    if (!write) return { ...existing, target, files: records.length, bytes: records.reduce((sum, item) => sum + item.size, 0), wrote: false };
    throw Object.assign(new Error('Existing license staging differs from the reviewed inputs; refusing to replace it.'), { code: 'LICENSE_STAGING_TARGET_DRIFT', details: existing });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (!write) return { ...(await inspectStaging(target, records)), target, files: records.length, bytes: records.reduce((sum, item) => sum + item.size, 0), wrote: false };

  await fs.mkdir(target, { recursive: true });
  try {
    for (const record of records) {
      const destination = path.join(target, ...record.path.split('/'));
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.copyFile(path.join(projectRoot, ...record.source.split('/')), destination, constants.COPYFILE_EXCL);
    }
    const result = await inspectStaging(target, records);
    if (!result.passed) throw Object.assign(new Error('Generated license staging did not match its input inventory.'), { code: 'LICENSE_STAGING_WRITE_MISMATCH', details: result });
    return { ...result, target, files: records.length, bytes: records.reduce((sum, item) => sum + item.size, 0), wrote: true };
  } catch (error) {
    // Keep partial generated output for inspection; a rerun will fail closed rather than overwrite it.
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const write = process.argv.includes('--write');
  if (process.argv.some(arg => arg !== process.argv[0] && arg !== process.argv[1] && arg !== '--write')) {
    console.error('Usage: node scripts/prepare-language-license-staging.mjs [--write]');
    process.exitCode = 2;
  } else {
    try {
      const result = await prepareLanguageLicenseStaging({ write });
      console.log(JSON.stringify({ status: result.passed ? 'PASS' : 'FAIL', files: result.files, bytes: result.bytes, wrote: result.wrote, missing: result.missing, unexpected: result.unexpected, mismatched: result.mismatched }, null, 2));
      if (!result.passed) process.exitCode = 1;
    } catch (error) {
      console.error(`language-license-staging: ${error.stack ?? error.message}`);
      process.exitCode = 1;
    }
  }
}
