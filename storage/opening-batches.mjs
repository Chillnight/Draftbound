// Private worker protocol. The parent holds batches on just one pending job.
// Only its final successful result can turn them into an opening dictionary.
import { checkProjectCapacity, projectCapacityError, throwIfProjectCapacityError } from './project-capacity.mjs';
import { expandPrefixGroups } from '../public/scene-prefix.mjs';

const target = 1024 * 1024;
const partLimit = 8 * target;
const maxEntries = 100_000;

export function stageOpeningBatches(send) {
  let start = 0, bytes = 0, bodies = [];
  function flush() {
    if (!bodies.length) return;
    send({ start, bytes, bodies });
    start += bodies.length;
    bytes = 0;
    bodies = [];
  }
  return {
    add(blocks, length) {
      if (bodies.length >= 32 || bytes + length > target) flush();
      bodies.push(blocks);
      bytes += length;
    },
    finish() {
      flush();
      return start;
    },
  };
}

export function receiveOpeningBatches(limit, allowGroups = false) {
  const bodies = [], chunks = [];
  let groups = 0, remaining = limit;
  function addGroups({packed, expanded, offset}) {
    if (!allowGroups || offset !== groups || (!groups && bodies.length) || !(packed instanceof Uint8Array) ||
        packed.length < 3 || packed.length > partLimit + 2 * maxEntries || packed[0] !== 91 || packed.at(-1) !== 93 ||
        !Number.isSafeInteger(expanded) || expanded <= 0 || expanded > remaining || size + packed.length - 1 > limit) return false;
    try {
      const data = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(packed));
      const batch = expandPrefixGroups(data, expanded);
      if (bodies.length + batch.length > maxEntries) return false;
      for (const body of batch) bodies.push(body);
      chunks.push(packed);
      groups += data.length;
      remaining -= expanded;
      size += packed.length - 1;
      return true;
    } catch (error) {
      throwIfProjectCapacityError(error);
      return false;
    }
  }
  let size = 1; // opening bracket, then a separator or final bracket per body
  return {
    add(message) {
      if (message.packed !== undefined) return addGroups(message);
      if (groups) return false;
      const { start, bytes, bodies:batch } = message;
      if (start !== bodies.length || !Array.isArray(batch) || !batch.length || batch.length > 32 ||
          start + batch.length > maxEntries || !Number.isSafeInteger(bytes) || bytes < batch.length ||
          bytes > (batch.length === 1 ? partLimit : target) || size + bytes + batch.length > limit + 3 * maxEntries + 2 ||
          !batch.every(blocks => Array.isArray(blocks) && blocks.length && blocks.length <= 256)) return false;
      size += bytes + batch.length;
      bodies.push(...batch);
      return true;
    },
    bind(opening) {
      if (groups) {
        if (opening?.stagedGroups !== groups || opening.stagedCount !== undefined || opening.encodedBodies !== undefined ||
            opening.prefixBytes !== undefined || opening.scenePack?.metrics?.length !== bodies.length ||
            opening.scenePack.bodies !== undefined) return false;
        checkProjectCapacity(size, limit);
        let bytes;
        try { bytes = new Uint8Array(new SharedArrayBuffer(size)); }
        catch (error) {
          if (error instanceof RangeError) throw projectCapacityError();
          throw error;
        }
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          if (offset) bytes[offset] = 44; // replace adjacent array brackets with a comma
          offset += chunk.length - 1;
        }
        opening.prefixBytes = bytes;
        opening.scenePack.bodies = bodies;
        delete opening.stagedGroups;
        return true;
      }
      if (opening?.stagedGroups !== undefined) return false;
      if (!bodies.length) return opening?.stagedCount === undefined;
      if (opening?.stagedCount !== bodies.length || opening.scenePack?.metrics?.length !== bodies.length ||
          opening.scenePack.bodies !== undefined || !(opening.encodedBodies instanceof Uint8Array) ||
          !(opening.encodedBodies.buffer instanceof SharedArrayBuffer) || opening.encodedBodies.byteLength !== size) return false;
      opening.scenePack.bodies = bodies;
      delete opening.stagedCount;
      return true;
    },
  };
}
