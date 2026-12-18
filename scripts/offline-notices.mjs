// Electron Builder excludes direct extraResources inputs from app.asar.
// Keep the original application files and a separate, exact offline mirror.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRegularPath } from './prepare-release-companion.mjs';
import { renderLanguageNotices, supplementalSection } from './write-language-notices.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const catalogFile = 'LICENSES/notice-catalog.json';
const manifestFile = 'language-resource-manifest.json';
const catalogHash = '3aa6e8c27dfd03d83695f626843983ed1ecc38cb2df1d0d5dd07740f12396c7fe7c9feb7e794be7f80d78c15fc00388a';
const runtime = new Map([['LICENSE.electron.txt', 'LICENSE'], ['LICENSES.chromium.html', 'LICENSES.chromium.html']]);
const sha384 = bytes => createHash('sha384').update(bytes).digest('hex');
export const offlineMapping = Object.freeze({ from: 'LICENSES/offline', to: 'notices' });

async function readFile(file) {
  await assertRegularPath(file, 'file');
  const size = (await fs.stat(file)).size;
  if (size <= 0 || size > 32 * 1024 * 1024) throw new Error('Empty or oversized notice: ' + path.basename(file));
  return fs.readFile(file);
}

/** Use the reviewed catalog only. A path from a release report cannot expand the allowlist. */
export async function collectOfflineNotices(projectRoot) {
  const index = await readFile(path.join(projectRoot, catalogFile));
  if (sha384(index) !== catalogHash) throw new Error('Unreviewed offline notice catalog.');
  const result = [{ name: catalogFile, bytes: index, external: false }];
  for (const entry of JSON.parse(index)) {
    const name = entry.path;
    if (name === manifestFile) continue; // The generated manifest cannot include its own digest.
    const external = runtime.has(name);
    const source = external ? 'node_modules/electron/dist/' + runtime.get(name) : name;
    const bytes = await readFile(path.join(projectRoot, source));
    if (name.startsWith('LICENSES/runtime/')) {
      const original = name.replace('LICENSES/runtime/', 'node_modules/').replace('node_modules/canvas/', 'node_modules/@napi-rs/canvas/');
      if (!(await readFile(path.join(projectRoot, original))).equals(bytes)) throw new Error('Upstream notice changed: ' + name);
    }
    result.push({ name, bytes, external });
  }
  return result;
}

export function noticePins(records) {
  return records.map(({ name, bytes }) => ({ path: name, size: bytes.length, sha384: sha384(bytes) }));
}

async function assertInventory(directory, names, prefix = '') {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory() && names.some(name => name.startsWith(relative + '/'))) {
      await assertInventory(path.join(directory, entry.name), names, relative + '/');
    } else if (!entry.isFile() || !names.includes(relative)) {
      throw new Error('Unexpected offline notice entry: ' + relative);
    }
  }
}

/** Verify source pins, exact staging, and (when supplied) final unpacked copies. */
export async function verifyOfflineNotices({ projectRoot = root, packagedResourcesDir, write = false } = {}) {
  const records = await collectOfflineNotices(projectRoot);
  const bytes = await readFile(path.join(projectRoot, manifestFile));
  const manifest = JSON.parse(bytes);
  if (JSON.stringify(noticePins(records)) !== JSON.stringify(manifest.packaging?.offlineNotices)) {
    throw new Error('Offline notice pins differ from the language manifest.');
  }
  const language = records.find(item => item.name === 'THIRD_PARTY_NOTICES.md').bytes.toString('utf8');
  const tail = supplementalSection(language);
  if (!tail || language !== renderLanguageNotices(manifest, tail)) throw new Error('Language notices missing or stale.');
  records.push({ name: manifestFile, bytes, external: false });
  const names = records.filter(record => !record.external).map(record => record.name);
  const stage = path.join(projectRoot, offlineMapping.from);
  const destinations = [stage];
  if (packagedResourcesDir) destinations.push(path.join(packagedResourcesDir, offlineMapping.to));
  for (const destination of destinations) {
    await assertRegularPath(destination);
    await assertInventory(destination, names);
    for (const record of records) {
      if (record.external && destination === stage) continue;
      const file = path.join(record.external ? path.dirname(packagedResourcesDir) : destination, record.name);
      if (write && destination === stage && !await assertRegularPath(file, 'file', true)) {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await assertRegularPath(path.dirname(file));
        await fs.writeFile(file, record.bytes, { flag: 'wx' });
      }
      if (!(await readFile(file)).equals(record.bytes)) throw new Error('Offline copy differs: ' + record.name);
    }
    await assertInventory(destination, names);
  }
  return records.map(({ name, external }) => ({ name, external }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.slice(2).some(arg => arg !== '--write')) throw new Error('Usage: node scripts/offline-notices.mjs [--write]');
  const files = await verifyOfflineNotices({ write: process.argv.includes('--write') });
  console.log(JSON.stringify({ status: 'PASS', files: files.length, external: files.filter(item => item.external).length }));
}
