// An independent graph and durable intent protect a staged sectional save.
// project.json remains the only live commit point. Never repair a suspect book in place.
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { StorageError, writeFileAtomic } from './storage-error.mjs';
import { safeConversionPath, overlaps } from './conversion-files.mjs';
import { assertProjectWriter, diskConflict } from './project-revision.mjs';
import { moduleRoot, checkedBytes, publishPart, readPart, optionalStat, checkProjectPartStamps, isUnifiedProject } from './project-modules.mjs';
import { activeProof, corrupt, decodeJson, digest, openPagedProject, opsFor, readGraph, readRoot, sha384 } from './paged-format.mjs';
import { containerLayout } from './body-containers.mjs';

const recoveryDirectory = directory => path.join(directory, 'project.paged-recovery');
const projectFile = directory => path.join(directory, 'project.json');
const intentFile = directory => path.join(directory, 'pending.json');
const roots = new WeakMap();
const unknown = () => new StorageError('E_STORAGE_UNSAFE_PATH', 'Der Sicherungsordner ist nicht eindeutig zugeordnet.');
const recoveryConflict = () => new StorageError('E_STORAGE_CONFLICT', 'Bitte prüfe zuerst den ausstehenden Speicherstand.',
  { detail: { reason: 'paged-recovery-pending' } });

async function readRecord(file, ops) {
  const stat = await optionalStat(file, ops);
  if (!stat) return null;
  if (!stat.isFile() || stat.size > 64n * 1024n) throw corrupt();
  const record = decodeJson(await checkedBytes(file, Number(stat.size), ops));
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw corrupt();
  return record;
}

async function ownedRecovery(directory, projectId, options) {
  const ops = opsFor(options);
  const target = recoveryDirectory(directory);
  await safeConversionPath(directory);
  const expected = { format: 'draftbound-paged-recovery', version: 1, projectId };
  const marker = path.join(target, 'format.json');
  if (!await optionalStat(target, ops)) {
    await ops.mkdir(target);
    await writeFileAtomic(marker, Buffer.from(JSON.stringify(expected)), { exclusive:true, copyOnly:true, fsOps:ops });
  }
  await safeConversionPath(target);
  if (!isDeepStrictEqual(await readRecord(marker, ops), expected)) throw unknown();
  return target;
}

async function keepRoot(target, opened, ops) {
  const file = path.join(target, opened.catalog.rootHash + '.json');
  const bytes = Buffer.from(opened.physicalText);
  if (!await optionalStat(file, ops)) {
    await writeFileAtomic(file, bytes, { exclusive:true, copyOnly:true, fsOps:ops });
  }
  if (!(await checkedBytes(file, bytes.length, ops)).equals(bytes)) throw corrupt();
}

async function copyGraph(directory, physicalText, target, options) {
  const ops = opsFor(options);
  const destination = await moduleRoot(target, ops, true);
  const published = new Set();
  const onPart = async (bytes, reference) => {
    if (published.has(reference.sha384)) return;
    await publishPart(destination, bytes, reference.sha384, ops);
    published.add(reference.sha384);
  };
  return readGraph(directory, physicalText, { ...options, onPart, copyUniqueParts:true, catalogOnly:false });
}

export async function assertHead(directory, opened, options) {
  options.signal?.throwIfAborted();
  await assertProjectWriter(options.lock);
  if (await readRoot(directory, options) !== opened.physicalText ||
      sha384(opened.physicalText) !== opened.catalog.rootHash ||
      opened.revision.digest !== opened.catalog.rootHash ||
      opened.revision.bytes !== Buffer.byteLength(opened.physicalText)) throw diskConflict();
}

async function pendingRecord(target, current, options) {
  const record = await readRecord(intentFile(target), opsFor(options));
  if (!record) return null;
  if (record.format !== 'draftbound-paged-save' || record.version !== 1 ||
      Object.keys(record).length !== 5 || !digest(record.predecessor) ||
      !digest(record.rootHash) || typeof record.physicalText !== 'string' ||
      sha384(record.physicalText) !== record.rootHash) throw corrupt();
  if (![record.predecessor, record.rootHash].includes(current.catalog.rootHash)) throw recoveryConflict();
  const successor = await readGraph(target, record.physicalText, options);
  const committed = current.catalog.rootHash === record.rootHash;
  if (successor.catalog.profile !== current.catalog.profile || successor.catalog.projectId !== current.catalog.projectId ||
      successor.catalog.version !== current.catalog.version + (committed ? 0 : 1)) throw corrupt();
  return { record, successor, committed };
}

async function settle(target, opened, record, options) {
  const ops = opsFor(options);
  if (!record || record.rootHash !== opened.catalog.rootHash ||
      !isDeepStrictEqual(record, await readRecord(intentFile(target), ops))) throw recoveryConflict();
  const text = await readRoot(target, options);
  if (!text || ![record.predecessor, record.rootHash].includes(sha384(text))) throw recoveryConflict();
  await assertProjectWriter(options.lock);
  if (text !== opened.physicalText) {
    await writeFileAtomic(projectFile(target), Buffer.from(opened.physicalText), { fsOps:ops });
  }
  if (await readRoot(target, options) !== opened.physicalText) throw corrupt();
  await assertProjectWriter(options.lock);
  if (!isDeepStrictEqual(record, await readRecord(intentFile(target), ops))) throw recoveryConflict();
  await ops.unlink(intentFile(target));
}

// A classic save advances the full-project root outside the paged session.
// Refresh only an older, verified backup of the same book, retaining history.
async function refreshFullBackup(directory, opened, target, previous, options, liveStamps) {
  const ops = opsFor(options);
  const stamps = new Map();
  if (!previous || !isUnifiedProject(previous)) throw recoveryConflict();
  const prior = await readGraph(target, previous, { ...options, stamps, onVerifiedBlocks:undefined });
  if (prior.catalog.projectId !== opened.catalog.projectId || prior.catalog.version >= opened.catalog.version) throw recoveryConflict();
  await keepRoot(target, prior, ops);
  await copyGraph(directory, opened.physicalText, target, { ...options, stamps:liveStamps });
  await readGraph(target, opened.physicalText, { ...options, stamps });
  await keepRoot(target, opened, ops);
  const rename = async (from, to) => {
    if (to !== projectFile(target) || await readRoot(target, options) !== previous ||
        await optionalStat(intentFile(target), ops) ||
        !(await checkedBytes(from, opened.revision.bytes, ops)).equals(Buffer.from(opened.physicalText))) throw recoveryConflict();
    await checkProjectPartStamps(liveStamps);
    await checkProjectPartStamps(stamps);
    await assertHead(directory, opened, options);
    return ops.rename(from, to);
  };
  await writeFileAtomic(projectFile(target), Buffer.from(opened.physicalText), { fsOps:{ ...ops, rename } });
}

/** Verify both the live and independent copies before admitting editing. */
export async function protectPagedProject(directory, opened, options = {}) {
  await assertHead(directory, opened, options);
  const ops = opsFor(options);
  const target = await ownedRecovery(directory, opened.catalog.projectId, options);
  const file = projectFile(target);
  const stamps = new Map(), liveStamps = new Map();
  if (!await optionalStat(file, ops)) {
    if (await optionalStat(intentFile(target), ops)) throw recoveryConflict();
    await copyGraph(directory, opened.physicalText, target, { ...options, stamps:liveStamps });
    await keepRoot(target, opened, ops);
    await assertHead(directory, opened, options);
    await writeFileAtomic(file, Buffer.from(opened.physicalText), { exclusive:true, copyOnly:true, fsOps:ops });
  } else {
    await readGraph(directory, opened.physicalText, { ...options, stamps:liveStamps });
  }
  const pending = await pendingRecord(target, opened, options);
  if (pending?.committed) {
    await assertHead(directory, opened, options);
    await settle(target, opened, pending.record, options);
  }
  const previous = await readRoot(target, options);
  if (!pending && opened.catalog.profile === 'full' && previous !== opened.physicalText) {
    await refreshFullBackup(directory, opened, target, previous, options, liveStamps);
  }
  if (await readRoot(target, options) !== opened.physicalText) throw recoveryConflict();
  await readGraph(target, opened.physicalText, { ...options, stamps });
  await assertHead(directory, opened, options);
  roots.set(opened, { target, stamps, liveStamps });
  return { pending: pending && !pending.committed
    ? { rootHash: pending.record.rootHash, version: pending.successor.catalog.version } : null };
}

// A failed rename leaves its intent available after a crash. Only the exact
// live writer that staged it may supersede it with more recent input. Keep
// the original intent and its complete graph even after a successful retry.
async function archiveOwnIntent(directory, opened, target, pending, options) {
  const ops = opsFor(options);
  const prior = await pendingRecord(target, opened, options);
  if (!prior || prior.committed || !isDeepStrictEqual(prior.record, pending)) throw recoveryConflict();
  await keepRoot(target, prior.successor, ops);
  const archive = path.join(target, 'pending-' + pending.rootHash + '.json');
  if (!await optionalStat(archive, ops)) {
    await writeFileAtomic(archive, Buffer.from(JSON.stringify(pending)), { exclusive:true, copyOnly:true, fsOps:ops });
  }
  return async () => {
    await assertHead(directory, opened, options);
    if (!isDeepStrictEqual(pending, await readRecord(archive, ops)) ||
        !isDeepStrictEqual(pending, await readRecord(intentFile(target), ops)) ||
        await readRoot(target, options) !== opened.physicalText) throw recoveryConflict();
    await assertProjectWriter(options.lock);
  };
}

async function replaceOwnIntent(directory, opened, target, pending, record, options) {
  const ops = opsFor(options);
  const check = await archiveOwnIntent(directory, opened, target, pending, options);
  const rename = async (from, to) => {
    if (to !== intentFile(target) || !isDeepStrictEqual(record, await readRecord(from, ops))) throw recoveryConflict();
    await check();
    return ops.rename(from, to);
  };
  await writeFileAtomic(intentFile(target), Buffer.from(JSON.stringify(record)), { fsOps:{ ...ops, rename } });
}

/** Explicit clean close after undo. A new session never owns the old intent. */
export async function abandonPagedIntent(directory, opened, options = {}) {
  const base = roots.get(opened);
  if (!base?.staged) return false;
  if (base.staged.lock !== options.lock) throw recoveryConflict();
  await assertHead(directory, opened, options);
  const target = await ownedRecovery(directory, opened.catalog.projectId, options);
  if (target !== base.target) throw recoveryConflict();
  const check = await archiveOwnIntent(directory, opened, target, base.staged.record, options);
  await checkProjectPartStamps(base.liveStamps);
  await checkProjectPartStamps(base.stamps);
  await check();
  await opsFor(options).unlink(intentFile(target));
  delete base.staged;
  return true;
}

export async function prepareRecovery(directory, opened, successor, options, resumeHash) {
  if (!roots.has(opened)) await protectPagedProject(directory, opened, options);
  const ops = opsFor(options);
  const target = await ownedRecovery(directory, opened.catalog.projectId, options);
  const base = roots.get(opened);
  if (base.target !== target || await readRoot(target, options) !== opened.physicalText) throw recoveryConflict();
  const record = { format:'draftbound-paged-save', version:1, predecessor:opened.catalog.rootHash,
    rootHash:successor.catalog.rootHash, physicalText:successor.physicalText };
  const pending = await readRecord(intentFile(target), ops);
  const ownIntent = pending && base.staged?.lock === options.lock && isDeepStrictEqual(base.staged.record, pending);
  const resuming = resumeHash !== undefined;
  if (resuming && (!pending || pending.rootHash !== resumeHash || !isDeepStrictEqual(record, pending))) throw recoveryConflict();
  if (!resuming && (pending && !ownIntent || !pending && base.staged)) throw recoveryConflict();
  // Retain independently checked bodies. Only new digests cross between trees.
  await checkProjectPartStamps(base.stamps);
  const folder = await moduleRoot(target, ops, true);
  const live = await moduleRoot(directory, ops, false);
  const packed = containerLayout(opened.catalog) || containerLayout(successor.catalog);
  const liveStamps = packed ? new Map(base.liveStamps) : activeProof(live, opened.catalog.sections, base.liveStamps);
  const successorStamps = packed ? new Map() : liveStamps;
  await checkProjectPartStamps(liveStamps);
  if (packed) {
    // Body hashes need not have standalone paths. Copy the exact immutable
    // graph, retaining the current proof until the root has been published.
    await copyGraph(directory, successor.physicalText, target, {...options, stamps:successorStamps});
    for (const [file,stamp] of successorStamps) {
      if (liveStamps.has(file) && liveStamps.get(file) !== stamp) throw corrupt();
      liveStamps.set(file, stamp);
    }
  } else {
    const copy = async (bytes, reference) => publishPart(folder, bytes, reference.sha384, ops);
    const verified = await readGraph(directory, successor.physicalText, { ...options, catalogOnly:true, onPart:copy });
    const retained = new Set(opened.catalog.sections.map(section => section.hash));
    for (const section of verified.catalog.sections) {
      options.signal?.throwIfAborted();
      if (retained.has(section.hash)) continue;
      const bytes = await readPart(live, section.bytes, section.hash, ops);
      await publishPart(folder, bytes, section.hash, ops);
      retained.add(section.hash);
    }
  }
  const stamps = new Map();
  await readGraph(target, successor.physicalText, { ...options, stamps, reuseStamps:base.stamps });
  await keepRoot(target, successor, ops);
  await assertHead(directory, opened, options);
  if (!pending) {
    await writeFileAtomic(intentFile(target), Buffer.from(JSON.stringify(record)), { exclusive:true, copyOnly:true, fsOps:ops });
  } else if (!isDeepStrictEqual(record, pending)) {
    await replaceOwnIntent(directory, opened, target, pending, record, options);
  }
  if (!isDeepStrictEqual(record, await readRecord(intentFile(target), ops))) throw corrupt();
  base.staged = { lock:options.lock, record };
  return {
    liveStamps,
    async check() {
      if (!isDeepStrictEqual(record, await readRecord(intentFile(target), ops))) throw recoveryConflict();
      await checkProjectPartStamps(stamps);
    },
    async finish() {
      await settle(target, successor, record, options);
      roots.set(successor, { target, stamps, liveStamps:successorStamps });
    },
  };
}

export async function pendingSuccessor(directory, opened, hash, options) {
  await assertHead(directory, opened, options);
  const target = await ownedRecovery(directory, opened.catalog.projectId, options);
  const pending = await pendingRecord(target, opened, options);
  if (!pending || pending.committed || pending.record.rootHash !== hash) throw recoveryConflict();
  return pending.successor;
}

/** Copy an exact, pinned manuscript and optional previous revision to a fresh directory. */
export async function copyPagedProject(directory, opened, destination, options = {}) {
  if (isUnifiedProject(opened.physicalText)) {
    throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Sichere dieses Buch mit der vollständigen Projektsicherung.');
  }
  const ops = opsFor(options);
  const source = await safeConversionPath(directory);
  const target = await safeConversionPath(destination, { allowMissing:true });
  if (overlaps(source, target)) throw new StorageError('E_STORAGE_SAME_TARGET', 'Die Sicherung benötigt einen separaten Speicherort.');
  if (await optionalStat(target, ops)) throw diskConflict();
  if (await readRoot(source, options) !== opened.physicalText) throw diskConflict();
  const readPrevious = async () => {
    if (!await optionalStat(path.join(source, 'project.previous.json'), ops)) return null;
    const text = await readRoot(source, { ...options, previous:true });
    if (!text) throw corrupt();
    return text;
  };
  const previous = await readPrevious();
  await ops.mkdir(target);
  await safeConversionPath(target);
  const stamps = new Map();
  const exclusive = { exclusive:true, copyOnly:true, fsOps:ops };
  await copyGraph(source, opened.physicalText, target, { ...options, stamps });
  if (previous) {
    const prior = await copyGraph(source, previous, target, { ...options, stamps });
    if (prior.catalog.projectId !== opened.catalog.projectId) throw corrupt();
    await readGraph(target, previous, options);
    await writeFileAtomic(path.join(target, 'project.previous.json'), Buffer.from(previous), exclusive);
  }
  await checkProjectPartStamps(stamps);
  if (await readRoot(source, options) !== opened.physicalText || await readPrevious() !== previous) throw diskConflict();
  await writeFileAtomic(projectFile(target), Buffer.from(opened.physicalText), exclusive);
  const copy = await openPagedProject(target, options);
  if (copy?.physicalText !== opened.physicalText) throw corrupt();
  if (previous && (await openPagedProject(target, { ...options, previous:true }))?.physicalText !== previous) throw corrupt();
  return copy;
}
