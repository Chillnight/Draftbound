import { FREE_MANUSCRIPT_IMAGE_SCHEMA, requiredSnapshotImageSchema } from '../public/manuscript-image-model.mjs';
import { StorageError } from './storage-error.mjs';

const schemaByVerifiedBlob = new Map();
const maxCachedSchemas = 2048;

export function requireSnapshotSchema(record, schemaVersion) {
  requireMinimumSchema(requiredSnapshotImageSchema(record), schemaVersion);
}

function requireMinimumSchema(minimum, schemaVersion) {
  if (minimum > schemaVersion) {
    throw new StorageError('E_STORAGE_CONFLICT',
      'Ein Schnappschuss benötigt ein neueres Projektformat. Speichere zuerst das Projekt. Bei einem älteren gemischten Ordner erstelle über die Bibliothek eine neue Projektkopie.');
  }
}

// Inspect the exact leased blob referenced by the captured index, even if the live store changes.
export async function checkCapturedSnapshotSchema(store, blob, schemaVersion, signal) {
  if (schemaVersion >= FREE_MANUSCRIPT_IMAGE_SCHEMA) return;
  if (blob.size > 20 * 1024 * 1024) throw new StorageError('E_STORAGE_LIMIT', 'Der Schnappschuss ist zu groß.');
  const identity = blob.sha256 + ':' + blob.size;
  const cached = schemaByVerifiedBlob.get(identity);
  const parts = cached === undefined ? [] : null;
  // readBlob verifies chunks and the whole digest. Cache only the derived integer, never an integrity result.
  for await (const part of store.readBlob(blob, { kind:'snapshot-body', signal })) parts?.push(part);
  let minimum = cached;
  if (parts) {
    const record = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(Buffer.concat(parts)));
    if (!Array.isArray(record?.blocks)) throw new StorageError('E_STORAGE_CORRUPT', 'Ungültiger Schnappschuss.');
    minimum = requiredSnapshotImageSchema(record);
  }
  schemaByVerifiedBlob.delete(identity);
  schemaByVerifiedBlob.set(identity, minimum);
  if (schemaByVerifiedBlob.size > maxCachedSchemas) schemaByVerifiedBlob.delete(schemaByVerifiedBlob.keys().next().value);
  requireMinimumSchema(minimum, schemaVersion);
}
