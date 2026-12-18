import { createAuthorJobEngine } from './author-job-engine.mjs';

const run = createAuthorJobEngine();
const activeSearches = new Map();
self.onmessage = async ({ data }) => {
  const { id, type, payload } = data;
  if (type === 'cancel-search') {
    activeSearches.get(id)?.abort();
    return;
  }
  const controller = ['search-page', 'search-text'].includes(type) ? new AbortController() : undefined;
  if (controller) activeSearches.set(id, controller);
  try {
    const result = await run(type, payload, { signal: controller?.signal, asBlob: data.asBlob });
    if (!controller?.signal.aborted) {
      const transfer = type === 'search-text' ? [result.buffer] :
        type === 'recovery-units' ? [result.record.buffer, ...result.blobs.map(blob => blob.bytes.buffer)] : [];
      self.postMessage({ id, result }, transfer);
    }
  } catch (error) {
    if (!controller?.signal.aborted) self.postMessage({ id, error: error.message, name: error.name });
  } finally {
    if (controller) activeSearches.delete(id);
  }
};
