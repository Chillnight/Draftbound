import { AsyncLocalStorage } from 'node:async_hooks';
import { constants } from 'node:buffer';
import os from 'node:os';
import { getHeapStatistics } from 'node:v8';
import { StorageError } from './storage-error.mjs';

const MiB = 1024 ** 2;
const size = value => Number.isSafeInteger(value) && value >= 0;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Incremental room for one portable representation including decoding and parsing.
 * Electron also checks the tighter, shared allowance across all app processes. */
export function projectCapacityFor({ total, free, used, heap }) {
  if (![total, free, used, heap].every(size)) return 0;
  const reserve = Math.min(1024 * MiB, Math.floor(total / 10));
  const available = Math.min(Math.floor(total / 4) - used, free - reserve);
  // Up to three encoded bytes per UTF-16 unit. The actual unit count is
  // checked before decoding, so multi-byte text gets its full engine range.
  return Math.max(0, Math.floor(Math.min((available - 8 * MiB) / 6, (heap - 8 * MiB) / 4,
    constants.MAX_LENGTH, constants.MAX_STRING_LENGTH * 3)));
}

// Per-dispatch allowance from the desktop host. Overlapping worker jobs must
// never change one another's allowance or turn pressure into a format limit.
const hostAllowance = new AsyncLocalStorage();
export function withProjectAllowance(limit, task) {
  if (limit === undefined) return task();
  return hostAllowance.run(size(limit) ? limit : 0, task);
}

export function projectCapacityBytes() {
  return Math.min(hostAllowance.getStore() ?? Infinity, projectCapacityFor({ total: os.totalmem(), free: os.freemem(), used: process.memoryUsage.rss(),
    heap: getHeapStatistics().total_available_size }));
}

/** Isolate limits grow on demand. A worker may use up to half of the
 * application's physical RAM budget. Current OS and process headroom is
 * checked separately for each operation even if V8 clamps the supplied hint. */
export function projectWorkerLimits() {
  const maxOldGenerationSizeMb = Math.floor(os.totalmem() / 8 / MiB);
  return maxOldGenerationSizeMb > 0 ? { maxOldGenerationSizeMb } : {};
}

export function projectCapacityError() {
  return Object.assign(new StorageError('E_STORAGE_LIMIT',
    'Für die vollständige Verarbeitung reicht der verfügbare Speicher nicht aus. Gib Speicher frei und versuche es erneut.',
    { detail: { reason: 'memory-pressure' } }), { statusCode: 503 });
}

export function isProjectCapacityError(error) {
  return error?.detail?.reason === 'memory-pressure' ||
    ['ERR_STRING_TOO_LONG', 'ERR_BUFFER_TOO_LARGE', 'ERR_WORKER_OUT_OF_MEMORY',
      'ERR_MEMORY_ALLOCATION_FAILED', 'ENOMEM', 'Z_MEM_ERROR'].includes(error?.code) ||
    error instanceof RangeError && /Invalid string length|Array buffer allocation failed|Invalid typed array length/i.test(error.message);
}

// Before interpreting unreadable data as missing or corrupt, preserve the
// distinction between a resource refusal and a failed integrity check.
export function throwIfProjectCapacityError(error) {
  if (isProjectCapacityError(error) || isProjectCapacityError(error?.cause)) throw projectCapacityError();
}

export function checkProjectCapacity(bytes, maxProjectBytes) {
  if (!size(bytes) || maxProjectBytes !== undefined && (!size(maxProjectBytes) || bytes > maxProjectBytes) ||
      bytes > projectCapacityBytes()) throw projectCapacityError();
}

/** Reject unrepresentable UTF-16 before creating the single string. A short
 * streaming pass is only needed when the UTF-8 byte count alone cannot decide. */
export function decodeProjectText(bytes) {
  try {
    if (bytes.byteLength > constants.MAX_STRING_LENGTH) {
      const counter = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
      let units = 0;
      for (let offset = 0; offset < bytes.byteLength; offset += MiB) {
        units += counter.decode(bytes.subarray(offset, offset + MiB), { stream: true }).length;
        if (units > constants.MAX_STRING_LENGTH) throw projectCapacityError();
      }
      if (units + counter.decode().length > constants.MAX_STRING_LENGTH) throw projectCapacityError();
    }
    return decoder.decode(bytes);
  } catch (error) {
    if (isProjectCapacityError(error)) throw projectCapacityError();
    throw new StorageError('E_STORAGE_CORRUPT', 'Die Projektdatei enthält ungültiges UTF-8.');
  }
}
