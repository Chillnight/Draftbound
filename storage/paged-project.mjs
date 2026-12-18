// Public backend API. Callers own the project writer lock and serialize mutations.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { canonicalSceneText } from '../language-engine/analysis/text-source.mjs';
import { MANUSCRIPT_RUN_LIMITS } from '../public/format-tools.mjs';
import { moduleRoot, optionalStat } from './project-modules.mjs';
import { assertProjectWriter, diskConflict, guardedPublish } from './project-revision.mjs';
import { pendingEmbeddedIndex, writeDurable, writeProjectSafetyCopies } from './project-save.mjs';
import { StorageError, renameWithRetry } from './storage-error.mjs';
import { MiB, appendSections, checkedBlocks, createWriter, invalid, limit, opsFor, readGraph,
  readRoot, readSectionAt, sha384, writeCatalog } from './paged-format.mjs';
import { assertHead, pendingSuccessor, prepareRecovery } from './paged-recovery.mjs';
import { collectBodies, writeUnifiedSuccessor } from './unified-format.mjs';
import { containerLayout } from './body-containers.mjs';

export { preparePagedProject, openPagedProject, readPagedCatalog, readPagedSection } from './paged-format.mjs';
export { abandonPagedIntent, copyPagedProject, protectPagedProject } from './paged-recovery.mjs';

async function baseForWrite(directory, opened, options) {
  await assertHead(directory, opened, options);
  const base = await readGraph(directory, opened.physicalText, { ...options, catalogOnly:true });
  if (!isDeepStrictEqual(base.catalog, opened.catalog)) throw diskConflict();
  if (base.catalog.version === Number.MAX_SAFE_INTEGER) throw limit();
  if (await optionalStat(pendingEmbeddedIndex(directory), opsFor(options))) throw diskConflict();
  return base.catalog;
}

async function publish(directory, opened, successor, options, resumeHash) {
  const ops = opsFor(options);
  const file = path.join(directory, 'project.json');
  const staged = file + '.' + randomUUID() + '.tmp';
  const recovery = await prepareRecovery(directory, opened, successor, options, resumeHash);
  const lock = {
    async assertOwned() {
      options.signal?.throwIfAborted();
      await recovery.check();
      if (await optionalStat(pendingEmbeddedIndex(directory), ops)) throw diskConflict();
      await assertProjectWriter(options.lock);
    },
  };
  let created = false;
  try {
    await writeDurable(staged, successor.physicalText, 'wx');
    created = true;
    await assertHead(directory, opened, options);
    const previous = await optionalStat(path.join(directory, 'project.previous.json'), ops);
    if (previous && (!previous.isFile() || previous.nlink !== 1n)) throw diskConflict();
    await writeProjectSafetyCopies(directory, opened.physicalText, false);
    await renameWithRetry(staged, file, {
      delays:options.delays,
      rename:guardedPublish(file, opened.revision, lock, successor.revision, ops.rename, recovery.liveStamps),
    });
  } catch (error) {
    // A replacement may have succeeded even if its acknowledgement was lost.
    if (await readRoot(directory) !== successor.physicalText) throw error;
    await readGraph(directory, successor.physicalText);
  } finally {
    if (created) await ops.unlink(staged).catch(() => {});
  }
  // The committed head wins. An interruption here is reconciled on the next
  // protected open using the independently verified intent and exact target.
  try { await recovery.finish(); }
  catch { successor.recoveryPending = true; }
  return successor;
}

function protectedEnds(project) {
  const bounds = new Map();
  for (const comment of project.comments) {
    if (comment.anchor.state === 'orphaned') continue;
    const end = comment.anchor.end + 32;
    bounds.set(comment.sceneId, Math.max(end, bounds.get(comment.sceneId) ?? 0));
  }
  return bounds;
}

function checkAnchors(before, after, offset, protectedEnd) {
  if (protectedEnd === undefined || offset > protectedEnd) return;
  if (before === after) return;
  const length = protectedEnd - offset + 1;
  if (before.length < length || after.length < length || before.slice(0, length) !== after.slice(0, length)) {
    throw new StorageError('E_STORAGE_CONFLICT', 'Diese Änderung würde einen Kommentaranker verschieben.',
      { detail: { reason:'paged-comment-anchor' } });
  }
}

// Charge a bounded record at a time. A caller may present a valid number of
// changes whose combined payload would exceed the runtime's string limit.
function replacementBytes(blocks) {
  if (!Array.isArray(blocks)) throw invalid();
  if (blocks.length > 8192) throw limit();
  let bytes = 2;
  for (const [index, block] of blocks.entries()) {
    if (!Array.isArray(block?.runs) || block.runs.length > MANUSCRIPT_RUN_LIMITS.segments) throw invalid();
    let textBytes = 0;
    for (const run of block.runs) {
      if (typeof run?.text !== 'string') throw invalid();
      if ((textBytes += run.text.length) > 8 * MiB - bytes) throw limit();
    }
    bytes += Buffer.byteLength(JSON.stringify(block)) + (index ? 1 : 0);
    if (bytes > 8 * MiB) throw limit();
  }
  return bytes;
}

async function changeSections(directory, opened, replacements, transform, options) {
  const catalog = await baseForWrite(directory, opened, options);
  const { project, sections, version } = catalog;
  const ops = opsFor(options);
  const folder = await moduleRoot(directory, ops, false);
  const changes = containerLayout(catalog) ? new Map() : undefined;
  const write = changes ? collectBodies(changes) : createWriter(folder, options);
  const output = [], bounds = protectedEnds(project);
  const remaining = new Set(project.chapters.flatMap(chapter => chapter.scenes.map(scene => scene.id)));
  let currentScene, offset = 0;
  for (const section of sections) {
    options.signal?.throwIfAborted();
    const { chapterId, sceneId, id } = section;
    if (sceneId !== currentScene) {
      currentScene = sceneId;
      offset = 0;
    }
    const start = offset;
    offset += section.textLength + 2;
    const replacement = replacements?.get(id);
    const protectedEnd = bounds.get(sceneId);
    let next;
    if (transform || replacement) {
      if (replacement && replacement.hash !== section.hash) throw diskConflict();
      const original = transform || protectedEnd !== undefined
        ? (await readSectionAt(folder, opened, section, ops, options)).blocks : null;
      const before = protectedEnd === undefined ? undefined : canonicalSceneText(original);
      next = transform ? await transform(original, { ...section }) : replacement.blocks;
      if (next !== undefined) {
        if (transform) replacementBytes(next);
        next = checkedBlocks(next);
        if (protectedEnd !== undefined) {
          if (!next.length && start <= protectedEnd + 2) throw new StorageError('E_STORAGE_CONFLICT',
            'Diese Änderung würde einen Kommentaranker verschieben.', { detail:{ reason:'paged-comment-anchor' } });
          checkAnchors(before, canonicalSceneText(next), start, protectedEnd);
        }
      }
      replacements?.delete(id);
    }
    if (next === undefined) {
      output.push(section);
      remaining.delete(sceneId);
    } else if (next.length) {
      remaining.delete(sceneId);
      await appendSections(output, write, next, chapterId, sceneId, options, id);
    }
  }
  if (replacements?.size) throw diskConflict();
  if (remaining.size) throw invalid();
  const successor = catalog.profile === 'full'
    ? await writeUnifiedSuccessor(directory, catalog, output, version + 1, options, changes)
    : await writeCatalog(write, project, output, version + 1);
  return publish(directory, opened, successor, options);
}

/** Apply one bounded optimistic transaction to the exact physical predecessor. */
export async function commitPagedProject(directory, opened, request, options = {}) {
  if (request?.rootHash !== opened.catalog.rootHash) throw diskConflict();
  const { changes } = request;
  if (!Array.isArray(changes) || !changes.length) throw invalid();
  if (changes.length > 512) throw limit();
  let bytes = Buffer.byteLength(JSON.stringify({ rootHash:request.rootHash, changes:[] }));
  const replacements = new Map();
  for (const change of changes) {
    if (!Array.isArray(change?.blocks) || typeof change.id !== 'string' || typeof change.hash !== 'string' ||
        change.id.length > 100 || change.hash.length > 96 || replacements.has(change.id) ||
        Object.keys(change).some(key => !['id','hash','blocks'].includes(key))) throw invalid();
    bytes += Buffer.byteLength(JSON.stringify({ ...change, blocks:[] })) - 2 +
      replacementBytes(change.blocks) + (replacements.size ? 1 : 0);
    if (bytes > 16 * MiB) throw limit();
    replacements.set(change.id, change);
  }
  return changeSections(directory, opened, replacements, null, options);
}

/** Trusted callbacks see one complete section at a time. Undefined retains it. */
export async function transformPagedProject(directory, opened, transform, options = {}) {
  if (typeof transform !== 'function') throw invalid();
  return changeSections(directory, opened, null, transform, options);
}

/** Only pass a root from the server's own authorized history for this session. */
export async function restorePagedRevision(directory, opened, oldPhysicalText, options = {}) {
  const current = await baseForWrite(directory, opened, options);
  const prior = await readGraph(directory, oldPhysicalText, { ...options, catalogOnly:true });
  if (prior.catalog.profile !== current.profile || prior.catalog.projectId !== current.projectId ||
      !isDeepStrictEqual(prior.catalog.project, current.project)) throw diskConflict();
  if (current.profile === 'full') {
    const successor = await writeUnifiedSuccessor(directory, prior.catalog, prior.catalog.sections, current.version + 1, options);
    return publish(directory, opened, successor, options);
  }
  const root = { ...JSON.parse(oldPhysicalText), version:current.version + 1 };
  root.logicalBytes += String(root.version).length - String(prior.catalog.version).length;
  const successor = await readGraph(directory, JSON.stringify(root), { ...options, catalogOnly:true });
  return publish(directory, opened, successor, options);
}

export async function resumePagedProject(directory, opened, pendingHash, options = {}) {
  await baseForWrite(directory, opened, options);
  const successor = await pendingSuccessor(directory, opened, pendingHash, options);
  if (sha384(successor.physicalText) !== pendingHash) throw diskConflict();
  return publish(directory, opened, successor, options, pendingHash);
}
