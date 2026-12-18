import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { assertNoSymlinkComponents } from '../series.mjs';
import { SCRAPS_SCHEMA, SCRAP_STATUS_SCHEMA } from '../public/scraps-model.mjs';
import { FREE_MANUSCRIPT_IMAGE_SCHEMA, MANUSCRIPT_IMAGE_SCHEMA } from '../public/manuscript-image-model.mjs';
import { writeFileAtomic } from './storage-error.mjs';

const DO_NOT_REPLACE = { exclusive: true };
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hashPattern = /^[0-9a-f]{64}$/;
const areaName = '.draftbound-corkboard-upgrade';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const problem = message => Object.assign(new Error(message), { code: 'E_STORAGE_CONFLICT' });

export function validCorkboardActivationId(id) { return typeof id === 'string' && idPattern.test(id); }

async function ensureFolder(folder) {
  await assertNoSymlinkComponents(folder, { allowMissing: true });
  await fs.mkdir(folder, { recursive: true });
  await assertNoSymlinkComponents(folder, { allowMissing: false });
}

async function readRecord(filename) {
  try {
    await assertNoSymlinkComponents(filename, { allowMissing: true });
    const info = await fs.stat(filename);
    if (!info.isFile() || info.size > 4096) throw problem('Ungültiger Corkboard-Sicherungsbeleg.');
    return JSON.parse(await fs.readFile(filename, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function fileDigest(filename) {
  await assertNoSymlinkComponents(filename, { allowMissing: false });
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

function readPaths(directory, id) {
  if (!validCorkboardActivationId(id)) throw problem('Ungültige Corkboard-Aktualisierungskennung.');
  const base = path.join(directory, areaName);
  const folder = path.join(base, id);
  return { base, folder, record: path.join(folder, 'receipt.json'), project: path.join(folder, 'project.json'),
    archive: path.join(folder, 'Before-Creative-Corkboard.draftbound'), pending: path.join(base, 'pending.json') };
}

function validateReceipt(record, id) {
  if (!record || record.id !== id || ![3, 4, MANUSCRIPT_IMAGE_SCHEMA, FREE_MANUSCRIPT_IMAGE_SCHEMA, SCRAPS_SCHEMA, SCRAP_STATUS_SCHEMA].includes(record.schemaVersion) || !Number.isSafeInteger(record.revision) || record.revision < 0 ||
      (record.physicalSha256 !== undefined && (typeof record.physicalSha256 !== 'string' || !hashPattern.test(record.physicalSha256))) ||
      ![record.original, record.target, record.archive, record.graph].every(value => typeof value === 'string' && hashPattern.test(value))) {
    throw problem('Ungültiger Corkboard-Sicherungsbeleg.');
  }
  return record;
}

async function verifyCheckpoint(paths, receipt) {
  if (await fileDigest(paths.project) !== receipt.original || await fileDigest(paths.archive) !== receipt.archive) {
    throw problem('Die Corkboard-Rückfallsicherung stimmt nicht mit ihrem Prüfbeleg überein.');
  }
}

// All callers hold the project writer lock. A completed archive without a pending
// marker is harmless. Publish the marker only after both rollback files exist.
export async function prepareCorkboardActivation({ directory, id, source, nextText, graph, capturedBytes, physicalSha256, writeArchive }) {
  const paths = readPaths(directory, id);
  await ensureFolder(paths.folder);
  const archivePath = path.join(paths.folder, 'staging.draftbound');
  const receipt = {
    id, revision: source.version, schemaVersion: source.project.schemaVersion,
    original: digest(capturedBytes), target: digest(nextText), graph: digest(JSON.stringify(graph)),
    ...(physicalSha256 ? { physicalSha256 } : {}),
  };
  const prior = await readRecord(paths.record);
  if (prior) {
    validateReceipt(prior, id);
    for (const key of Object.keys(receipt)) if (prior[key] !== receipt[key]) throw problem('Der vorbereitete Corkboard-Stand hat sich geändert.');
    receipt.archive = prior.archive;
    const published = await fs.stat(paths.archive).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!published) {
      if (await fileDigest(archivePath) !== receipt.archive) throw problem('Das vorbereitete Rückfallarchiv stimmt nicht mit seinem Prüfbeleg überein.');
      await fs.rename(archivePath, paths.archive);
    }
  } else {
    const staged = await fs.stat(paths.project).catch(error => { if (error.code !== 'ENOENT') throw error; });
    if (!staged) await writeFileAtomic(paths.project, capturedBytes, DO_NOT_REPLACE);
    if (await fileDigest(paths.project) !== receipt.original) throw problem('Die vorbereitete Projektkopie stimmt nicht überein.');
    await assertNoSymlinkComponents(archivePath, { allowMissing: true });
    await fs.unlink(archivePath).catch(error => { if (error.code !== 'ENOENT') throw error; });
    let receiptPublished = false;
    try {
      const result = await writeArchive(archivePath);
      if (Object.values(result.missingAreas ?? {}).some(Boolean)) {
        throw problem('Das Rückfallarchiv wäre unvollständig. Prüfe die Projektdateien und versuche es erneut.');
      }
      receipt.archive = await fileDigest(archivePath);
      await assertNoSymlinkComponents(paths.archive, { allowMissing: true });
      if (await fs.stat(paths.archive).catch(error => { if (error.code !== 'ENOENT') throw error; })) {
        // No receipt is published yet. A prior completed staging run cannot be
        // verified against this capture, so retain it and ask for a new request.
        throw problem('Ein Rückfallarchiv ist bereits vorbereitet. Wiederhole die Aktualisierung mit einem neuen Auftrag.');
      }
      await writeFileAtomic(paths.record, JSON.stringify(receipt), DO_NOT_REPLACE);
      receiptPublished = true;
      await fs.rename(archivePath, paths.archive);
    } finally {
      if (!receiptPublished) await fs.unlink(archivePath).catch(() => {});
    }
  }
  await verifyCheckpoint(paths, receipt);
  if (await fileDigest(path.join(directory, 'project.json')) !== (receipt.physicalSha256 ?? receipt.original)) throw problem('Das Projekt wurde während der Sicherung geändert.');
  await writeFileAtomic(paths.pending, JSON.stringify({ id }));
  return receipt;
}

export async function inspectPendingCorkboardActivation(filename) {
  const directory = path.dirname(filename);
  const marker = path.join(directory, areaName, 'pending.json');
  const pending = await readRecord(marker);
  if (!pending) return;
  const paths = readPaths(directory, pending.id);
  const receipt = validateReceipt(await readRecord(paths.record), pending.id);
  await verifyCheckpoint(paths, receipt);
  const active = await fileDigest(filename);
  if (active !== (receipt.physicalSha256 ?? receipt.original) && active !== receipt.target) throw problem('Der Stand nach der Corkboard-Aktualisierung kann nicht eindeutig bestimmt werden. Die Rückfallsicherung bleibt erhalten.');
  return { paths, receipt, active, marker };
}

export async function recoverCorkboardActivation(filename) {
  const pending = await inspectPendingCorkboardActivation(filename);
  if (!pending) return;
  const { paths, receipt, active, marker } = pending;
  if (active === receipt.target) await writeFileAtomic(path.join(paths.folder, 'committed.json'), JSON.stringify({ id: receipt.id }));
  await fs.unlink(marker);
}

export async function findCorkboardRollback(directory, { verify = true } = {}) {
  const base = path.join(directory, areaName);
  await assertNoSymlinkComponents(base, { allowMissing: true });
  const entries = await fs.readdir(base, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  let selected;
  for (const entry of entries) {
    if (!entry.isDirectory() || !validCorkboardActivationId(entry.name)) continue;
    const paths = readPaths(directory, entry.name);
    if ((await readRecord(path.join(paths.folder, 'committed.json')))?.id !== entry.name) continue;
    const receipt = validateReceipt(await readRecord(paths.record), entry.name);
    if (!selected || selected.receipt.revision < receipt.revision) selected = { paths, receipt };
  }
  if (!selected) return null;
  if (verify) await verifyCheckpoint(selected.paths, selected.receipt);
  return selected.paths.archive;
}

export async function checkCorkboardActivationRetry(directory, id, graph, state) {
  const paths = readPaths(directory, id);
  const stored = await readRecord(paths.record);
  if (!stored) return false;
  const receipt = validateReceipt(stored, id);
  if (state.version !== receipt.revision + 1 || receipt.graph !== digest(JSON.stringify(graph))) return false;
  await verifyCheckpoint(paths, receipt);
  return await fileDigest(path.join(directory, 'project.json')) === receipt.target;
}
