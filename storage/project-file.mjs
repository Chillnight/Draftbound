import { constants } from 'node:buffer';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { backendJobs } from '../backend-jobs.mjs';
import { defaultFs, StorageError } from './storage-error.mjs';
import { checkedBytes, isModularProject, verifyProjectStorage } from './project-modules.mjs';
import { diskConflict, projectRevision } from './project-revision.mjs';
import { SINGLE_FILE_PROJECT_BYTES } from '../public/project-format.mjs';
import { checkProjectCapacity, decodeProjectText, projectCapacityBytes, projectCapacityError } from './project-capacity.mjs';

export function checkedProjectText(text, maxProjectBytes) {
  checkProjectCapacity(Buffer.byteLength(text, 'utf8'), maxProjectBytes);
  return text;
}

export async function serializeProjectFile(value) {
  const text = await backendJobs.run('json-stringify', { value, space: 0, projectFile: true });
  return checkedProjectText(text);
}

export async function serializeProjectRevision(value) {
  const result = await backendJobs.run('json-stringify', { value, projectFile: true, projectRevision: true });
  checkedProjectText(result.text);
  return result;
}

export function serializeProjectBackup(envelope, reason) {
  return serializeProjectFile({ ...envelope, backupReason: reason });
}

/** Read a physical conversion source without trusting a file size across
 * open. Preserve the digest of the original bytes when compacting legacy input. */
export async function readProjectSource(filename, stat, { signal, maxProjectBytes } = {}) {
  signal?.throwIfAborted();
  const capacity = Math.min(maxProjectBytes ?? Infinity, projectCapacityBytes());
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw projectCapacityError();
  if (stat.size > capacity || stat.size > constants.MAX_STRING_LENGTH) {
    const compacted = await compactLegacyProjectFile(filename, { signal, maxProjectBytes: capacity });
    if (isModularProject(compacted.text)) throw new StorageError('E_STORAGE_CORRUPT', 'Die modulare Projektdatei ist zu groß.');
    return compacted;
  }
  checkProjectCapacity(stat.size, maxProjectBytes);
  const bytes = await checkedBytes(filename, stat.size, defaultFs);
  signal?.throwIfAborted();
  return { text: decodeProjectText(bytes), bytes };
}

/** text is portable. physicalText and revision bind the exact live commit.
 * Historical whitespace compaction keeps its original streaming SHA-256 guard. */
export async function readProjectFile(filename, stat, { maxProjectBytes, fsOps, signal, stamps, admitBytes } = {}) {
  signal?.throwIfAborted();
  const ops = { ...defaultFs, ...fsOps };
  stat ??= await ops.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Die project.json muss eine normale Datei sein.');
  // A whitespace-heavy historical file is compacted as a stream before a full read is considered.
  const capacity = Math.min(maxProjectBytes ?? Infinity, projectCapacityBytes());
  if (!Number.isSafeInteger(capacity) || capacity < 0 || !Number.isSafeInteger(stat.size) || stat.size < 0)
    throw projectCapacityError();
  if (stat.size > capacity || stat.size > constants.MAX_STRING_LENGTH) {
    admitBytes?.(capacity);
    const legacy = await backendJobs.run('project-compact-legacy', { filename, maxProjectBytes: capacity });
    const logicalBytes = Buffer.byteLength(legacy.text);
    checkProjectCapacity(logicalBytes, maxProjectBytes);
    admitBytes?.(logicalBytes);
    if (isModularProject(legacy.text)) throw new StorageError('E_STORAGE_CORRUPT', 'Die modulare Projektdatei ist zu groß.');
    return { ...legacy, modular: false, logicalBytes,
      revision: { bytes: stat.size, algorithm: 'sha256', digest: legacy.identity } };
  }
  admitBytes?.(stat.size);
  const disappeared = error => {
    if (['ENOENT', 'ELOOP', 'ENOTDIR'].includes(error.code)) throw diskConflict();
    throw error;
  };
  const readPhysical = () => checkedBytes(filename, stat.size, ops);
  const bytes = await readPhysical().catch(disappeared);
  if (bytes.length !== stat.size) throw diskConflict();
  const physicalText = decodeProjectText(bytes);
  const modular = isModularProject(physicalText);
  if (modular && !['project.json', 'project.previous.json'].includes(path.basename(filename))) {
    throw new StorageError('E_STORAGE_CORRUPT', 'Die Sicherung benötigt eine eigenständige Projektdatei.');
  }
  const revision = projectRevision(physicalText);
  let text = physicalText;
  let compacted = false;
  if (modular) {
    text = await verifyProjectStorage(path.dirname(filename), physicalText, { fsOps, signal, stamps, maxProjectBytes, admitBytes });
    const current = await ops.lstat(filename).catch(disappeared);
    if (!current.isFile() || current.size !== bytes.length ||
        !(await readPhysical().catch(disappeared)).equals(bytes)) throw diskConflict();
  } else if (bytes.length > SINGLE_FILE_PROJECT_BYTES &&
      /^\{?\s/.test(physicalText)) {
    // Older writers indented the envelope. Avoid a compaction pass on every
    // modern compact portable envelope above the old single-file threshold.
    const legacy = await backendJobs.run('project-compact-legacy', { filename, maxProjectBytes: capacity });
    if (legacy.identity !== createHash('sha256').update(bytes).digest('hex')) throw diskConflict();
    text = legacy.text;
    compacted = true;
  }
  const identity = compacted ? createHash('sha256').update(bytes).digest('hex') : physicalText;
  return { text, physicalText, revision, modular, logicalBytes: Buffer.byteLength(text), identity, compacted };
}

// Older writers indented the envelope after checking its request size. Recover these
// files without buffering their unbounded whitespace or changing any string contents.
// A space between primitive tokens must survive so invalid JSON cannot become valid.
export async function compactLegacyProjectFile(filename, { signal, maxProjectBytes } = {}) {
  const capacity = Math.min(projectCapacityBytes(), maxProjectBytes ?? Infinity);
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw projectCapacityError();
  let output = Buffer.allocUnsafe(Math.min(64 * 1024, capacity));
  const digest = createHash('sha256');
  let length = 0, quoted = false, escaped = false, pendingSpace = false;
  const append = byte => {
    if (length === output.length) {
      if (length === capacity) throw projectCapacityError();
      const next = Math.min(capacity, length * 2);
      checkProjectCapacity(next, capacity);
      const larger = Buffer.allocUnsafe(next);
      output.copy(larger);
      output = larger;
    }
    output[length++] = byte;
  };
  const boundary = byte => byte === 34 || byte === 44 || byte === 58 ||
    byte === 91 || byte === 93 || byte === 123 || byte === 125;
  for await (const chunk of createReadStream(filename, { signal })) {
    digest.update(chunk);
    for (const byte of chunk) {
      if (!quoted && (byte === 32 || byte === 9 || byte === 10 || byte === 13)) {
        pendingSpace = true;
        continue;
      }
      if (pendingSpace && length && !boundary(output[length - 1]) && !boundary(byte)) append(32);
      pendingSpace = false;
      append(byte);
      if (escaped) escaped = false;
      else if (quoted && byte === 92) escaped = true;
      else if (byte === 34) quoted = !quoted;
    }
  }
  const text = decodeProjectText(output.subarray(0, length));
  return { text, identity: digest.digest('hex'), compacted: true };
}
