// W7-BackupRecovery: desktop session project in <configDir>/Session3/ (DATENVERTRAG §1.6, Codex-Antwort 2 B3; M2 P-1).
// <configDir>/Session/ (0.3.2.4) is only ever read. The first takeover builds Session3.staging-<uuid>/, migrates it
// through the §1.5 transaction, copies the referenced research files byte-exactly, writes session-origin.json inside
// the staging folder and publishes it with one rename, so Session3/ never exists half-built.
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { projectFileSha256 } from '../migrations.mjs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { StorageError, toStorageError, writeFileAtomic, renameWithRetry } from './storage-error.mjs';
import { inspectConversion } from './conversion-inspect.mjs';
import { changedSource, readConversionFile } from './conversion-files.mjs';
import { materializeConversionCheckpoint, verifyConversionCheckpoint } from './conversion-checkpoint.mjs';
import { upgradeStagedProject } from './conversion-upgrade.mjs';

export const SESSION_LEGACY_DIR = 'Session';
export const SESSION3_DIR = 'Session3';
export const SESSION_ORIGIN_FILE = 'session-origin.json';
export const SESSION_ORIGIN_FORMAT = 'draftbound-session-origin';
const STAGING_PREFIX = 'Session3.staging-';
const RESEARCH_SOURCE_RE = /^research\/[\w-]+\.(pdf|png|jpg|jpeg|gif|webp)$/;
const DECISIONS = Object.freeze(['imported', 'declined']);
const SHA256_RE = /^[0-9a-f]{64}$/;
const MAX_DECISIONS = 200;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const invalid = (message, detail) => new StorageError('E_STORAGE_INVALID_INPUT', message, { detail });

async function readOptional(file) {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw toStorageError(error, 'read');
  }
}

async function exists(file) {
  try {
    await fs.lstat(file);
    return true;
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw toStorageError(error, 'stat');
  }
}

/** W7-BackupRecovery: validates a session-origin.json body; returns null for anything malformed. */
export function parseSessionOrigin(bytes) {
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || value.format !== SESSION_ORIGIN_FORMAT || value.formatVersion !== 1) return null;
  if (value.sourceSha256 !== null && !(typeof value.sourceSha256 === 'string' && SHA256_RE.test(value.sourceSha256))) return null;
  if (typeof value.migratedAt !== 'string' || Number.isNaN(Date.parse(value.migratedAt))) return null;
  const decisions = value.decisions === undefined ? [] : value.decisions;
  if (!Array.isArray(decisions) || decisions.length > MAX_DECISIONS) return null;
  for (const entry of decisions) {
    if (!entry || typeof entry !== 'object' || !SHA256_RE.test(entry.sha256 ?? '') || !DECISIONS.includes(entry.decision)
      || typeof entry.decidedAt !== 'string' || Number.isNaN(Date.parse(entry.decidedAt))) return null;
  }
  return { ...value, decisions };
}

function divergenceOf(origin, currentSha256) {
  if (currentSha256 === null || origin === null) return null;
  if (currentSha256 === origin.sourceSha256) return null;
  if (origin.decisions.some(entry => entry.sha256 === currentSha256)) return null;
  return { sourceSha256: origin.sourceSha256, currentSha256 };
}

async function removeStaleStaging(configDir) {
  let names;
  try {
    names = await fs.readdir(configDir);
  } catch (error) {
    throw toStorageError(error, 'readdir');
  }
  for (const name of names) {
    if (!name.startsWith(STAGING_PREFIX)) continue;
    const full = path.join(configDir, name);
    const info = await fs.lstat(full).catch(() => null);
    if (info?.isDirectory() && !info.isSymbolicLink()) await fs.rm(full, { recursive: true, force: true });
  }
}

async function copyResearch(legacyDir, stagingDir, project) {
  const copied = [];
  const missing = [];
  const sources = new Set((Array.isArray(project?.research) ? project.research : [])
    .map(record => record?.source).filter(source => typeof source === 'string' && RESEARCH_SOURCE_RE.test(source)));
  for (const source of sources) {
    const from = path.join(legacyDir, ...source.split('/'));
    const info = await fs.lstat(from).catch(() => null);
    if (!info || !info.isFile()) {
      missing.push(source);
      continue;
    }
    const bytes = await fs.readFile(from);
    const to = path.join(stagingDir, ...source.split('/'));
    await fs.mkdir(path.dirname(to), { recursive: true });
    await writeFileAtomic(to, bytes, { exclusive: true });
    const back = await fs.readFile(to);
    if (sha256(back) !== sha256(bytes)) throw new StorageError('E_STORAGE_CORRUPT', 'A research file reads back different from its source.', { detail: { source } });
    copied.push(source);
  }
  return { copied, missing };
}

/**
 * W7-BackupRecovery: prepares <configDir>/Session3/ before the backend starts. `externalize(directory)` runs the §1.5
 * transaction (the main process passes the storage-worker operation; tests pass externalizeProjectFile directly).
 * Returns { status: 'existing' | 'migrated' | 'fresh', directory, divergence, originMissing, research }.
 * divergence = { sourceSha256, currentSha256 } when Session/project.json changed since the takeover (0.3.2.4 kept
 * working after a downgrade) and no decision for that hash is recorded yet; nothing is overwritten in that case.
 */
export async function prepareSession3({ configDir, externalize, enforceFullProject = false, beforeLegacyCopy, beforeExisting, libraryRoot = configDir, recoveryRoot, owner, isProcessAlive, now = () => new Date() } = {}) {
  if (typeof configDir !== 'string' || !path.isAbsolute(configDir)) throw invalid('An absolute configDir is required.');
  if (typeof externalize !== 'function') throw invalid('externalize(directory) is required.');
  const legacyDir = path.join(configDir, SESSION_LEGACY_DIR);
  const directory = path.join(configDir, SESSION3_DIR);
  const legacyFile = path.join(legacyDir, 'project.json');
  const hasLegacy = await exists(legacyFile);
  const deferred = () => ({ status: 'deferred', directory: path.join(configDir, 'Library-Session'), divergence: null, originMissing: false, research: null });
  if (await exists(directory)) {
    const currentFile = path.join(directory, 'project.json');
    const originBytes = await readOptional(path.join(directory, SESSION_ORIGIN_FILE));
    const origin = originBytes === null ? null : parseSessionOrigin(originBytes);
    if (beforeExisting) {
      const hasCurrent=await exists(currentFile);
      const pristine=!hasCurrent && (originBytes===null||origin?.sourceSha256===null) &&
        (await fs.readdir(directory)).every(name=>name===SESSION_ORIGIN_FILE);
      if(!pristine && !await beforeExisting({directory,sourceHash:hasCurrent?await projectFileSha256(currentFile):null}))return deferred();
    }
    return { status: 'existing', directory, divergence: divergenceOf(origin, hasLegacy && origin ? await projectFileSha256(legacyFile) : null), originMissing: origin === null, research: null };
  }
  const confirmedHash = hasLegacy && beforeLegacyCopy ? await projectFileSha256(legacyFile) : null;
  const admission = confirmedHash ? await beforeLegacyCopy({directory:legacyDir, sourceHash:confirmedHash}) : null;
  if (confirmedHash && !admission) return deferred();
  await removeStaleStaging(configDir);
  const staging = path.join(configDir, `${STAGING_PREFIX}${randomUUID()}`);
  await fs.mkdir(staging);
  let book = staging;
  try {
    let research = { copied: [], missing: [] };
    let sourceVersion = null, sourceSha256 = null;
    const inspectOriginal = () => inspectConversion({directory:legacyDir, libraryRoot, recoveryRoot, includeInventory:true, enforceFullProject});
    let captured;
    if (admission) {
      captured = await inspectOriginal();
      if (captured.projectSha256 !== confirmedHash) throw changedSource();
      if (admission.id) {
        const checkpoint = await verifyConversionCheckpoint(admission);
        if (captured.kind !== 'legacy' || captured.identity !== checkpoint.identity ||
            captured.sourceSchema !== checkpoint.sourceSchema || captured.targetSchema !== checkpoint.targetSchema ||
            captured.projectId !== checkpoint.projectId) throw changedSource();
        const restored = await materializeConversionCheckpoint({...admission, destination:path.join(staging,'w')});
        book = restored.projectDirectory;
      } else {
        if (captured.kind !== 'ready') throw changedSource();
        book = path.join(staging,'book');
        await fs.mkdir(book);
        for (const entry of captured.inventory.filter(item => item.area === 'book')) {
          const output = path.join(book,entry.path);
          if (entry.kind === 'directory') await fs.mkdir(output);
          else if ((await readConversionFile(path.join(legacyDir,entry.path), {copyTo:output})).sha256 !== entry.sha256) throw changedSource();
        }
      }
      sourceSha256 = confirmedHash;
      sourceVersion = captured.sourceSchema;
      if (captured.kind === 'legacy') {
        if (!owner) throw invalid('A storage owner is required to upgrade the recovered session.');
        await upgradeStagedProject(book, {
          enforceFullProject,
          sourceSchema: captured.sourceSchema,
          targetSchema: captured.targetSchema,
          owner,
          isProcessAlive,
        });
      }
      const result = await inspectConversion({directory:book,libraryRoot,enforceFullProject});
      if (result.kind !== 'ready' || result.projectId !== captured.projectId || result.sourceSchema !== captured.targetSchema) throw changedSource();
    } else if (hasLegacy) {
      const staged = path.join(staging, 'project.json');
      await fs.copyFile(legacyFile, staged, fsConstants.COPYFILE_EXCL);
      await fs.chmod(staged, 0o600);
      const handle = await fs.open(staged, 'r+');
      try { await handle.sync(); } finally { await handle.close(); }
      sourceSha256 = await projectFileSha256(staged);
      if (confirmedHash && sourceSha256 !== confirmedHash) throw new StorageError('E_STORAGE_CONFLICT','The original session changed after confirmation.');
      const result = await externalize(staging);
      sourceVersion = result?.sourceVersion ?? null;
      research = await copyResearch(legacyDir, staging, result?.envelope?.project);
    }
    const origin = {
      format: SESSION_ORIGIN_FORMAT,
      formatVersion: 1,
      sourceSha256,
      sourceVersion,
      migratedAt: now().toISOString(),
      decisions: [],
    };
    await writeFileAtomic(path.join(book, SESSION_ORIGIN_FILE), Buffer.from(`${JSON.stringify(origin, null, 2)}\n`, 'utf8'), { exclusive: true });
    if (captured && (await inspectOriginal()).identity !== captured.identity) throw changedSource();
    if (await exists(directory)) throw new StorageError('E_STORAGE_CONFLICT', 'Session3 appeared during the takeover.', { detail: { reason: 'session3-exists' } });
    await renameWithRetry(book, directory);
    if (book !== staging) await fs.rm(staging, { recursive:true, force:true }).catch(() => {});
    return { status: hasLegacy ? 'migrated' : 'fresh', directory, divergence: null, originMissing: false, research };
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

/**
 * W7-BackupRecovery: records the user's one-time choice for a diverged Session/project.json ('imported' after the
 * older state was taken over as a new project, or 'declined'); the hash is remembered so the question is not repeated.
 */
export async function recordSessionDecision({ configDir, currentSha256, decision, now = () => new Date() } = {}) {
  if (typeof configDir !== 'string' || !path.isAbsolute(configDir)) throw invalid('An absolute configDir is required.');
  if (typeof currentSha256 !== 'string' || !SHA256_RE.test(currentSha256)) throw invalid('currentSha256 is invalid.');
  if (!DECISIONS.includes(decision)) throw invalid('decision is invalid.');
  const file = path.join(configDir, SESSION3_DIR, SESSION_ORIGIN_FILE);
  const bytes = await readOptional(file);
  const origin = bytes === null ? null : parseSessionOrigin(bytes);
  if (origin === null) throw new StorageError('E_STORAGE_CORRUPT', 'session-origin.json is missing or invalid.');
  if (origin.decisions.some(entry => entry.sha256 === currentSha256)) return origin;
  const decisions = [...origin.decisions, { sha256: currentSha256, decision, decidedAt: now().toISOString() }].slice(-MAX_DECISIONS);
  const next = { ...origin, decisions };
  await writeFileAtomic(file, Buffer.from(`${JSON.stringify(next, null, 2)}\n`, 'utf8'));
  return next;
}
