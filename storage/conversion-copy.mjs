import fs from 'node:fs/promises';
import path from 'node:path';
import { SeriesLibrary, ensureDirectory, validateSeries } from '../series.mjs';
import { StorageError, renameWithRetry, writeFileAtomic } from './storage-error.mjs';
import { SHA256, readConversionFile, safeConversionPath, sha256, statOrMissing,
  syncConversionDirectory, walkConversionTree } from './conversion-files.mjs';

const pendingSeries = '.draftbound-pending-copy-series';
const format = 'draftbound-library-copy';
const seriesFileLimit = 32 * 1024 * 1024;
const projectIdPattern = /^[a-f0-9-]{36}$/;
const libraryFolderPattern = /^(?:converted|recovered)-[a-f0-9]{24}-[a-f0-9]{8}$/;
const conflict = reason => new StorageError('E_STORAGE_CONFLICT', 'The prepared project copy is no longer consistent.', { detail: { reason } });

function copyFolder(key, kind) {
  return `${kind === 'recovery' ? 'recovered' : 'converted'}-${key.slice(0, 24)}-${key.slice(24, 32)}`;
}

/** A source-issued key survives regenerated storage IDs, timestamps and other staging implementation details. */
export function libraryCopyLocation(root, key, kind = 'conversion') {
  if (typeof key !== 'string' || !SHA256.test(key)) throw new StorageError('E_STORAGE_INVALID_INPUT', 'Invalid copy identity.');
  return { root, directory: path.join(root, copyFolder(key, kind)), key, kind, receiptName: `.draftbound-copy-${key}.json` };
}

/** Until its series publication, the otherwise complete book stays outside the library's visible results. */
export async function assertLibraryCopyVisible(directory) {
  if (libraryFolderPattern.test(path.basename(directory)) && await statOrMissing(path.join(directory, pendingSeries))) {
    throw conflict('copy-pending');
  }
}

/** Match the full receipt key before considering a hidden copy in this destination. */
export async function hasPendingLibraryCopy(location) {
  if (!await statOrMissing(location.directory)) return false;
  await safeConversionPath(location.directory);
  if (!await statOrMissing(path.join(location.directory, pendingSeries))) return false;
  if (!await statOrMissing(path.join(location.directory, location.receiptName))) throw conflict('copy-receipt-invalid');
  return true;
}

export async function resumePendingLibraryCopy(location, options) {
  if (!await hasPendingLibraryCopy(location)) return null;
  const receipt = await copyReceipt(location);
  return existingLibraryCopy(location, { ...options, title: receipt.title });
}

/** A root move would separate an unresolved external intent from the folders it protects. */
export async function assertNoPendingLibraryConversions(root) {
  if (!await statOrMissing(root)) return;
  await safeConversionPath(root);
  const coordinators = path.join(root, '.draftbound-conversions');
  if (await statOrMissing(coordinators)) {
    await safeConversionPath(coordinators);
    for (const name of await fs.readdir(coordinators)) {
      if (!/^[a-f0-9]{24}$/.test(name)) continue;
      const directory = await safeConversionPath(path.join(coordinators, name), { allowMissing: true });
      if (await statOrMissing(path.join(directory, 'intent.json'))) {
        throw new StorageError('E_STORAGE_BUSY', 'A project conversion must be resolved before moving the library.',
          { detail: { reason: 'conversion-pending' } });
      }
    }
  }
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.isSymbolicLink()) await assertLibraryCopyVisible(path.join(root, entry.name));
  }
}

async function copyReceipt(location) {
  const filename = path.join(location.directory, location.receiptName);
  const stat = await statOrMissing(filename);
  if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw conflict('copy-destination-occupied');
  let receipt;
  try { receipt = JSON.parse(await fs.readFile(filename, 'utf8')); }
  catch { throw conflict('copy-receipt-invalid'); }
  if (receipt?.format !== format || receipt.version !== 1 || receipt.key !== location.key ||
      receipt.kind !== location.kind || !projectIdPattern.test(receipt.projectId ?? '') ||
      typeof receipt.title !== 'string' || receipt.title.length > 500 || !SHA256.test(receipt.bookHash ?? '') ||
      !(receipt.series === null || (projectIdPattern.test(receipt.series?.id ?? '') && SHA256.test(receipt.series.hash ?? '')))) {
    throw conflict('copy-receipt-invalid');
  }
  return receipt;
}

function seriesLinksCopy(series, location, receipt) {
  const directory = path.basename(location.directory);
  return series.books.some(book => book.id === directory && book.directory === directory && book.projectId === receipt.projectId);
}

async function publishPreparedSeries(location, receipt, options) {
  const source = path.join(location.directory, pendingSeries);
  const stat = await statOrMissing(source);
  if (!stat) return;
  if (stat.isSymbolicLink() || !stat.isDirectory() || !receipt.series) throw conflict('copy-series-invalid');
  try {
    if (await options.fingerprint(location.directory, [location.receiptName]) !== receipt.bookHash) throw conflict('copy-content-changed');
  } catch (error) {
    // A concurrent retry can have consumed the private series while reading this copy.
    if (!await statOrMissing(source)) return;
    throw error;
  }
  const serieFile = path.join(source, 'series.json');
  try {
    const file = await readConversionFile(serieFile);
    if (file.sha256 !== receipt.series.hash) throw conflict('copy-series-invalid');
    if (options.expectedSchema !== undefined) {
      if (file.size > seriesFileLimit) throw conflict('copy-series-invalid');
      const bytes = await fs.readFile(serieFile);
      if (sha256(bytes) !== receipt.series.hash) throw conflict('copy-series-invalid');
      let series;
      try { series = validateSeries(JSON.parse(bytes.toString('utf8')), receipt.series.id); }
      catch { throw conflict('copy-series-invalid'); }
      if (!seriesLinksCopy(series, location, receipt)) throw conflict('copy-series-link-changed');
    }
  } catch (error) {
    if (!await statOrMissing(source)) return;
    throw error;
  }
  const root = await ensureDirectory(path.join(location.root, '.draftbound-series'));
  const destination = path.join(root, receipt.series.id);
  if (await statOrMissing(destination)) {
    if (!await statOrMissing(source)) return;
    throw conflict('copy-series-destination-occupied');
  }
  try { await renameWithRetry(source, destination); }
  catch (error) {
    if (!await statOrMissing(source) && await statOrMissing(destination)) return;
    throw error;
  }
  await syncConversionDirectory(root);
  await syncConversionDirectory(location.directory);
}

/** Retry or recover a published book and its series. An edited but still linked copy keeps its identities. */
export async function existingLibraryCopy(location, options) {
  if (!await statOrMissing(location.directory)) return null;
  await safeConversionPath(location.directory);
  const receipt = await copyReceipt(location);
  if (receipt.title !== options.title) throw conflict('copy-title-changed');
  const state = await options.readState(location.directory);
  if (state.project.id !== receipt.projectId || (state.project.series?.id ?? null) !== (receipt.series?.id ?? null)) {
    throw conflict('copy-identity-changed');
  }
  if (options.expectedSchema !== undefined &&
      (state.project.schemaVersion !== options.expectedSchema || state.project.title !== receipt.title)) {
    throw conflict('copy-content-changed');
  }
  await publishPreparedSeries(location, receipt, options);
  if (receipt.series) {
    const series = await new SeriesLibrary(location.root).get(receipt.series.id);
    if (!seriesLinksCopy(series, location, receipt)) throw conflict('copy-series-link-changed');
  }
  return state;
}

/** The visible folder only appears after all book bytes, the receipt and its private series are complete. */
export async function publishLibraryCopy(location, { staging, projectId, series, hooks, ...options }) {
  let seriesReceipt = null;
  if (series) {
    const preparedSeries = path.join(staging, pendingSeries);
    await fs.mkdir(preparedSeries);
    const bytes = JSON.stringify(validateSeries(series, series.id));
    await writeFileAtomic(path.join(preparedSeries, 'series.json'), bytes, { exclusive: true });
    seriesReceipt = { id: series.id, hash: sha256(bytes) };
  }
  const bookHash = await options.fingerprint(staging);
  const receipt = { format, version: 1, key: location.key, kind: location.kind, title: options.title, projectId, bookHash, series: seriesReceipt };
  await writeFileAtomic(path.join(staging, location.receiptName), JSON.stringify(receipt), { exclusive: true });
  const directories = [staging];
  for await (const entry of walkConversionTree(staging)) if (entry.kind === 'directory') directories.push(entry.filename);
  for (const directory of directories.reverse()) await syncConversionDirectory(directory);
  if (await statOrMissing(location.directory)) return { state: await existingLibraryCopy(location, options), alreadyImported: true };
  try { await renameWithRetry(staging, location.directory); }
  catch (error) {
    const existing = await existingLibraryCopy(location, options);
    if (!existing) throw error;
    return { state: existing, alreadyImported: true };
  }
  await syncConversionDirectory(location.root);
  await hooks?.afterBookPublished?.(location.directory);
  const state = await existingLibraryCopy(location, options);
  await hooks?.afterPublished?.(location.directory);
  return { state, alreadyImported: false };
}
