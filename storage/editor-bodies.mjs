import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { corrupt, MiB } from './paged-format.mjs';
import { checkProjectCapacity, isProjectCapacityError, projectCapacityBytes, projectCapacityError, projectWorkerLimits } from './project-capacity.mjs';
import { checkProjectPartStamps, partPath } from './project-modules.mjs';
import { StorageError } from './storage-error.mjs';

const workerUrl = new URL('./editor-bodies-worker.mjs', import.meta.url);
const unavailable = () => new StorageError('E_STORAGE_UNAVAILABLE', 'Die Projektprüfung wurde unterbrochen.');

// The admitted envelope already budgets for the portable copy. When enough
// unique data is present, let that copy serve HTTP and recovery as well.
export function parallelEditorBodies(folder, sections, logicalBytes, options, layout) {
  if (!options.stamps || options.fsOps || options.onPart || logicalBytes < 8 * MiB) return;
  const entries = new Map();
  let length = 1;
  for (const section of sections) {
    if (entries.has(section.hash)) continue;
    entries.set(section.hash, { section, offset:length });
    length += section.bytes + 1;
    if (length > logicalBytes + sections.length * 3 + 2) throw corrupt();
  }
  const capacity = Math.min(projectCapacityBytes(), options.maxProjectBytes ?? Infinity);
  const lanes = Math.min(8, availableParallelism() - 1, Math.floor(capacity / (48 * MiB)),
    Math.floor(length / (8 * MiB)), layout?.groups.length ?? entries.size);
  if (lanes < 2) return;
  checkProjectCapacity(logicalBytes, options.maxProjectBytes);
  const shared = new SharedArrayBuffer(length);
  const output = Buffer.from(shared);
  output[0] = 91; // [
  const queues = Array.from({ length:lanes }, () => []);
  const batches = [], pending = new Map();
  let batch, size = 0;
  for (const [hash, entry] of entries) {
    const location = layout?.locations.get(hash);
    // A group is the verification unit. Splitting one across workers would
    // reread and revalidate the entire file for each slice.
    if (location ? location.index === 0 : !batch || size >= MiB || batch.entries.length >= 32) {
      batch = { id:batches.length, entries:[], ...(location && {part:location.group.part}) };
      queues[batch.id % lanes].push(batch);
      batches.push({ ...batch, ...Promise.withResolvers() });
      size = 0;
    }
    batch.entries.push(entry);
    pending.set(hash, batches[batch.id]);
    size += entry.section.bytes;
    output[entry.offset + entry.section.bytes] = 44; // ,
  }
  output[length - 1] = 93; // ]
  const workers = [];
  let failure, closing = false;
  function fail(error) {
    if (closing || failure) return;
    failure = error;
    for (const group of batches) group.resolve();
  }
  const abort = () => fail(options.signal.reason);
  options.signal?.addEventListener('abort', abort, { once:true });
  try {
    for (const assigned of queues) {
      if (!assigned.length) continue;
      const worker = new Worker(workerUrl, {
        name:'draftbound-book-parts', resourceLimits:projectWorkerLimits(), execArgv:[],
        workerData:{ folder, shared, batches:assigned },
      });
      workers.push(worker);
      let completed = 0;
      worker.on('message', ({ id, verified, code, pressure }) => {
        if (failure || closing) return;
        if (code) return fail(pressure ? projectCapacityError() : new StorageError(code, 'Ein Projektteil konnte nicht geprüft werden.'));
        const group = batches[id];
        if (!group || assigned[completed]?.id !== id || !Array.isArray(verified) ||
            verified.length !== (group.part ? 1 : group.entries.length))
          return fail(corrupt());
        for (const [index, stamp] of verified.entries()) {
          const file = partPath(folder, group.part?.sha384 ?? group.entries[index].section.hash);
          if (!stamp || options.stamps.has(file) && options.stamps.get(file) !== stamp) return fail(corrupt());
          options.stamps.set(file, stamp);
        }
        completed++;
        group.resolve();
      });
      worker.on('error', error => fail(isProjectCapacityError(error) ? projectCapacityError() : unavailable()));
      worker.on('exit', code => { if (code || completed !== assigned.length) fail(unavailable()); });
    }
  } catch (error) { fail(isProjectCapacityError(error) ? projectCapacityError() : unavailable()); }

  const decoder = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true });
  return {
    encodedBodies:new Uint8Array(shared),
    // Lengths follow the distinct dictionary, excluding its own brackets
    // and commas. Each length includes the individual body's JSON array.
    bodyLengths:Array.from(entries.values(), ({ section }) => section.bytes),
    async load(section) {
      options.signal?.throwIfAborted();
      const entry = entries.get(section.hash);
      if (entry.section.bytes !== section.bytes) throw corrupt();
      const group = pending.get(section.hash);
      if (group) {
        await group.promise;
        if (failure) throw failure;
        pending.delete(section.hash);
      }
      return output.subarray(entry.offset, entry.offset + section.bytes);
    },
    // checkedBody ran on exactly this immutable range before acknowledgement.
    // Decode its JSON locally instead of cloning every run from a second heap.
    decodeBody:bytes => JSON.parse(decoder.decode(bytes)),
    check() {
      if (failure) throw failure;
      if (pending.size) throw corrupt();
      if (layout) return checkProjectPartStamps(options.stamps);
    },
    async settle() {
      closing = true;
      options.signal?.removeEventListener('abort', abort);
      await Promise.all(workers.map(worker => worker.terminate()));
    },
  };
}
