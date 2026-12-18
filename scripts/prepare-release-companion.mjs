import fs from 'node:fs/promises';
import { constants, createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { canonicalPackagePath } from './release-package-checks.mjs';
import versioning from '../release-version.cjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWithin = (base, candidate) => {
  const relative = path.relative(path.resolve(base), path.resolve(candidate));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
};

export function companionName(version) {
  return `Draftbound-${version}-Sources`;
}

function assertSafeSegment(segment) {
  if (/[\u0000-\u001f<>:"/\\|?*]|[. ]$/u.test(segment) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(segment)) {
    throw new Error('RELEASE_UNSAFE_PATH');
  }
}

// Reject links even above the supplied roots. Check each existing component's real
// spelling too, so Windows short paths cannot hide overlap at a missing leaf.
export async function assertRegularPath(target, type = 'directory', allowMissing = false) {
  if (!path.isAbsolute(target) || /^\\\\[?.]\\/u.test(target)) throw new Error('RELEASE_UNSAFE_PATH');
  const { root } = path.parse(target);
  const parts = target.slice(root.length).split(path.sep).filter(Boolean);
  for (const part of parts) assertSafeSegment(part);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    let info;
    try { info = await fs.lstat(current); }
    catch (error) {
      if (allowMissing && error.code === 'ENOENT') return false;
      throw error;
    }
    const file = type === 'file' && index === parts.length - 1;
    if (info.isSymbolicLink() || (file ? !info.isFile() || info.nlink !== 1 : !info.isDirectory()) ||
        path.relative(current, await fs.realpath(current)) !== '') {
      throw new Error(`Source companion rejects links, aliases and unexpected types: ${current}`);
    }
  }
  return true;
}

async function fileHash(file) {
  const digest = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    digest.update(chunk);
  }
  return { size, sha256: digest.digest('hex') };
}

async function walkFiles(directory, expectedPaths, prefix = '') {
  const files = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    const stat = await fs.lstat(absolute);
    if (stat.isSymbolicLink()) throw new Error(`Source companion rejects symlinks: ${relative}`);
    if (stat.isDirectory()) {
      if (![...expectedPaths].some(name => name.startsWith(`${relative}/`))) files.push({ relative: `${relative}/` });
      else files.push(...await walkFiles(absolute, expectedPaths, relative));
    }
    else if (stat.isFile() && stat.nlink === 1) files.push({ relative, absolute });
    else throw new Error(`Source companion rejects special entries: ${relative}`);
  }
  return files.sort((a, b) => a.relative.localeCompare(b.relative, 'en'));
}

function resolveSource(root, sourcePath, sourceRoot, sourceRoots) {
  canonicalPackagePath(sourcePath);
  if (sourceRoot) {
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/iu.test(sourceRoot)) throw new Error(`Source companion has an invalid source-root label: ${sourceRoot}`);
    const mappedRoot = Object.hasOwn(sourceRoots, sourceRoot) && sourceRoots[sourceRoot];
    if (!mappedRoot) throw new Error(`Source companion needs an explicit --source-root ${sourceRoot}=<path> mapping.`);
    if (!path.isAbsolute(mappedRoot)) throw new Error(`Source root mapping ${sourceRoot} must use an absolute path.`);
    const base = path.resolve(mappedRoot);
    const direct = path.resolve(base, ...sourcePath.split('/'));
    if (!isWithin(base, direct)) throw new Error(`Source companion input escapes its mapped source root: ${sourcePath}`);
    return direct;
  }
  const direct = path.resolve(root, ...sourcePath.split('/'));
  if (isWithin(root, direct)) return direct;
  throw new Error(`Source companion input escapes its source root: ${sourcePath}`);
}

function expectedCompanion(manifest) {
  const companion = manifest?.sourceArtifacts?.separateSourceCompanion;
  if (companion?.delivery !== 'separate-from-application-and-installer' || !Array.isArray(companion.files) || !companion.files.length) {
    throw new Error('Language manifest does not pin a separate source companion.');
  }
  const seen = new Set();
  const sources = new Set();
  return companion.files.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Source companion pin is not an object.');
    const relative = canonicalPackagePath(item.path);
    const sourcePath = canonicalPackagePath(item.sourcePath);
    for (const segment of [...relative.split('/'), ...sourcePath.split('/')]) assertSafeSegment(segment);
    const key = relative.normalize('NFC').toLowerCase();
    if (key.split('/')[0] === 'source-contents.json') throw new Error('Source companion pin uses the reserved inventory path.');
    if ([...seen].some(other => other === key || other.startsWith(key + '/') || key.startsWith(other + '/'))) throw new Error(`Duplicate source companion destination: ${relative}`);
    seen.add(key);
    if (item.sourceRoot !== undefined && typeof item.sourceRoot !== 'string') throw new Error('Invalid source-root label.');
    const sourceRoot = item.sourceRoot ?? null;
    if (sourceRoot !== null && !/^[a-z0-9][a-z0-9-]{0,63}$/iu.test(sourceRoot)) throw new Error(`Invalid source-root label for ${relative}`);
    const sourceKey = `${sourceRoot ?? ''}/${sourcePath}`.normalize('NFC').toLowerCase();
    if (sources.has(sourceKey)) throw new Error('Duplicate source companion input.');
    sources.add(sourceKey);
    if (!Number.isSafeInteger(item.size) || item.size <= 0 || typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(item.sha256) || item.packaged !== false) {
      throw new Error(`Invalid or installer-packaged source companion pin: ${relative}`);
    }
    if (/\.pdf$/iu.test(relative)) throw new Error(`PDFs are not permitted in the source companion: ${relative}`);
    return { path: relative, sourcePath, ...(sourceRoot ? {sourceRoot} : {}), ...(typeof item.sourceUrl === 'string' ? {sourceUrl: item.sourceUrl} : {}), role: String(item.kind ?? 'source'), name: String(item.name ?? path.basename(relative)), size: item.size, sha256: item.sha256, packaged: false };
  }).sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

function inventoryDocument(manifest, files) {
  return `${JSON.stringify({
    schemaVersion: 1,
    product: { name: 'Draftbound', version: manifest.product?.version, buildVersion: manifest.product?.buildVersion },
    delivery: 'separate-from-application-and-installer',
    files: files.map(({ path: filePath, sourcePath, sourceRoot, sourceUrl, role, name, size, sha256: hash, packaged }) => ({ path: filePath, sourcePath, ...(sourceRoot ? {sourceRoot} : {}), ...(sourceUrl ? {sourceUrl} : {}), role, name, size, sha256: hash, packaged })),
  }, null, 2)}\n`;
}

export async function checkCompanion({ outputDirectory, manifest }) {
  const expected = expectedCompanion(manifest);
  const inventoryPath = 'SOURCE-CONTENTS.json';
  const expectedPaths = new Set([...expected.map(item => item.path), inventoryPath]);
  const exists = await assertRegularPath(outputDirectory, 'directory', true);
  const actual = exists ? await walkFiles(outputDirectory, expectedPaths) : [];
  const actualByPath = new Map(actual.map(file => [file.relative, file]));
  const missing = [...expectedPaths].filter(relative => !actualByPath.has(relative)).sort();
  const unexpected = [...actualByPath.keys()].filter(relative => !expectedPaths.has(relative)).sort();
  const mismatched = [];
  for (const item of expected) {
    const file = actualByPath.get(item.path);
    if (!file) continue;
    const measured = await fileHash(file.absolute);
    if (measured.size !== item.size || measured.sha256 !== item.sha256) mismatched.push(item.path);
  }
  const inventoryFile = actualByPath.get(inventoryPath);
  if (inventoryFile) {
    const bytes = Buffer.from(inventoryDocument(manifest, expected));
    if ((await fs.stat(inventoryFile.absolute)).size !== bytes.length || !(await fs.readFile(inventoryFile.absolute)).equals(bytes)) mismatched.push(inventoryPath);
  }
  const forbiddenPdf = actual.filter(file => /\.pdf$/iu.test(file.relative)).map(file => file.relative);
  for (const file of forbiddenPdf) if (!mismatched.includes(file)) mismatched.push(file);
  return { passed: !missing.length && !unexpected.length && !mismatched.length, missing, unexpected, mismatched };
}

export async function prepareReleaseCompanion({ projectRoot: root = projectRoot, outputDirectory, sourceRoots = {}, write = false } = {}) {
  const readJson = async name => {
    const file = path.join(root, name);
    await assertRegularPath(file, 'file');
    return JSON.parse(await fs.readFile(file, 'utf8'));
  };
  const manifest = await readJson('language-resource-manifest.json');
  const expected = expectedCompanion(manifest);
  const metadata = await readJson('package.json');
  const version = versioning.releaseVersion(metadata);
  if (manifest.product?.name !== 'Draftbound' || manifest.product.version !== version || manifest.product.buildVersion !== versioning.windowsBuildVersion(metadata)) {
    throw new Error('Source companion version or build mismatch.');
  }
  if (outputDirectory !== undefined && (typeof outputDirectory !== 'string' || !outputDirectory.trim() || outputDirectory.split(/[\\/]/u).includes('..'))) {
    throw new Error('RELEASE_UNSAFE_PATH');
  }
  const output = path.resolve(outputDirectory ?? path.join(path.dirname(root), 'release-companions', version, companionName(version)));
  if (isWithin(root, output) || isWithin(output, root)) {
    throw new Error('Source companion must be staged outside the application source tree without overlap.');
  }
  await assertRegularPath(output, 'directory', true);
  const inputs = [];
  for (const item of expected) {
    const source = resolveSource(root, item.sourcePath, item.sourceRoot, sourceRoots);
    const base = item.sourceRoot ? sourceRoots[item.sourceRoot] : root;
    if (isWithin(base, output) || isWithin(output, base)) throw new Error('Source companion output overlaps an input root.');
    await assertRegularPath(source, 'file');
    const measured = await fileHash(source);
    if (measured.size !== item.size || measured.sha256 !== item.sha256) throw new Error(`Source input differs from manifest pin: ${item.sourcePath}`);
    inputs.push({ item, source });
  }
  if (!write || await assertRegularPath(output, 'directory', true)) {
    const result = await checkCompanion({ outputDirectory: output, manifest });
    if (result.passed || !write) return { ...result, output, files: expected.length, wrote: false };
    throw Object.assign(new Error('Existing source companion differs from the pinned manifest; refusing to replace it.'), { code: 'SOURCE_COMPANION_TARGET_DRIFT', details: result });
  }

  const parent = path.dirname(output);
  await fs.mkdir(parent, { recursive: true });
  await assertRegularPath(parent);
  const stage = await fs.mkdtemp(path.join(parent, '.companion-'));
  try {
    for (const { item, source } of inputs) {
      await assertRegularPath(source, 'file');
      const destination = path.join(stage, ...item.path.split('/'));
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await assertRegularPath(path.dirname(destination));
      await fs.copyFile(source, destination, constants.COPYFILE_EXCL);
    }
    await fs.writeFile(path.join(stage, 'SOURCE-CONTENTS.json'), inventoryDocument(manifest, expected), { flag: 'wx' });
    const result = await checkCompanion({ outputDirectory: stage, manifest });
    if (!result.passed) throw Object.assign(new Error('Generated source companion did not match its manifest pins.'), { code: 'SOURCE_COMPANION_WRITE_MISMATCH', details: result });
    await assertRegularPath(parent);
    if (await assertRegularPath(output, 'directory', true)) throw new Error('Source companion target appeared during staging.');
    await fs.rename(stage, output);
    const verified = await checkCompanion({ outputDirectory: output, manifest });
    if (!verified.passed) throw new Error('Source companion changed during final verification.');
    return { ...verified, output, files: expected.length, wrote: true };
  } catch (error) {
    // Keep an incomplete stage separate for inspection. Never recursively remove a
    // potentially replaced tree or attempt to repair the intended destination.
    error.stage = stage;
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    let outputDirectory;
    let write = false;
    const sourceRoots = Object.create(null);
    const args = process.argv.slice(2);
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (arg === '--write' && !write) { write = true; continue; }
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error('Missing option value: ' + arg);
      if (arg === '--output' && outputDirectory === undefined) { outputDirectory = value; continue; }
      if (arg === '--source-root') {
        const match = /^([a-z0-9][a-z0-9-]{0,63})=(.+)$/iu.exec(value);
        if (!match || Object.hasOwn(sourceRoots,match[1])) throw new Error('Invalid or duplicate source mapping.');
        sourceRoots[match[1]] = match[2];
        continue;
      }
      throw new Error('Unknown or duplicate option: ' + arg);
    }
    const result = await prepareReleaseCompanion({ outputDirectory, sourceRoots, write });
    console.log(JSON.stringify({ status: result.passed ? 'PASS' : 'FAIL', files: result.files, wrote: result.wrote, output: result.output, missing: result.missing, unexpected: result.unexpected, mismatched: result.mismatched }, null, 2));
    if (!result.passed) process.exitCode = 1;
  } catch (error) {
    console.error(`release-source-companion: ${error.message}`);
    if (error.stage) console.error(`Check the private stage: ${error.stage}`);
    process.exitCode = 1;
  }
}
