import { createHash } from 'node:crypto';
import { BOARD_JOURNAL_VERSION } from '../public/project-format.mjs';
import { CREATIVE_CORKBOARD_LIMITS, validateBoardCollection } from '../public/corkboard-creative-model.mjs';
import { BLOB_CHUNK_BYTES } from './object-store.mjs';
import { StorageError } from './storage-error.mjs';

const digest = /^[0-9a-f]{64}$/;
const positive = value => Number.isSafeInteger(value) && value > 0;
const exact = (value, names) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
const damaged = () => new StorageError('E_STORAGE_CORRUPT', 'The recovery board set is incomplete or invalid.');

/** Validate the entire manifest and sum every reference before opening objects.
 * Earlier workspace units carry an ordinary numeric layout version. */
export function boardSetBytes(workspace) {
  const graph = workspace?.corkboard;
  if (typeof graph?.version !== 'string') return 0;
  if (graph.version !== BOARD_JOURNAL_VERSION ||
      !exact(graph, ['version', 'graphVersion', 'nextId', 'entries', 'sha384']) ||
      graph.graphVersion !== 2 || !positive(graph.nextId) ||
      !Array.isArray(graph.entries) || !graph.entries.length || graph.entries.length > CREATIVE_CORKBOARD_LIMITS.boards ||
      typeof graph.sha384 !== 'string' || !/^[0-9a-f]{96}$/.test(graph.sha384)) throw damaged();
  const ids = new Set();
  let total = 0;
  for (const entry of graph.entries) {
    if (!exact(entry, ['id', 'blob']) || !positive(entry.id) || ids.has(entry.id) || entry.id >= graph.nextId) throw damaged();
    ids.add(entry.id);
    const blob = entry.blob;
    if (!exact(blob, ['size', 'sha256', 'chunks']) || !positive(blob.size) || typeof blob.sha256 !== 'string' ||
        !digest.test(blob.sha256) || !Array.isArray(blob.chunks) ||
        blob.chunks.length !== Math.ceil(blob.size / BLOB_CHUNK_BYTES) ||
        !blob.chunks.every(id => typeof id === 'string' && digest.test(id))) throw damaged();
    total += blob.size;
    if (total > CREATIVE_CORKBOARD_LIMITS.bytes) throw damaged();
  }
  return total;
}

/** Read in manifest order. The existing ObjectStore verifies the W7 chunk and
 * blob hashes. The whole digest also binds workspace metadata, order and IDs. */
export async function resolveBoardSet(workspace, readBoard) {
  if (!boardSetBytes(workspace)) return workspace;
  const { corkboard: manifest, ...metadata } = workspace;
  const boards = [];
  for (const entry of manifest.entries) {
    let board;
    try { board = await readBoard(entry.blob); }
    catch (error) {
      if (error.code === 'E_STORAGE_NOT_FOUND') throw damaged();
      throw error;
    }
    if (board?.id !== entry.id) throw damaged();
    boards.push(board);
  }
  const corkboard = { version: 2, nextId: manifest.nextId, boards };
  const result = { ...metadata, corkboard };
  if (createHash('sha384').update(JSON.stringify(result)).digest('hex') !== manifest.sha384) throw damaged();
  try { result.corkboard = validateBoardCollection(corkboard); }
  catch { throw damaged(); }
  return result;
}
