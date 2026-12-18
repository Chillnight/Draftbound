import { Worker } from 'node:worker_threads';
import { PART_LIMIT, readRoot } from '../storage/paged-format.mjs';
import { readUnifiedMetadata } from '../storage/project-modules.mjs';

/**
 * One transient read-only worker. A preview never enters the authoring queue
 * and cannot authorize a switch, a recovery decision or a model update.
 */
export function createProjectPreview({ getLibrary, getRecoveryRoot, projectMemory }) {
  let latest;
  function cancel() {
    const previous = latest;
    latest = undefined;
    previous?.worker?.terminate().catch(() => {});
  }
  async function read(id) {
    cancel();
    const library = getLibrary();
    if (!library || typeof id !== 'string' || !id || /[\\/:\0]/.test(id) || id === '.' || id === '..') return null;
    const request = latest = {};
    const recoveryRoot = getRecoveryRoot();
    const current = () => latest === request && getLibrary() === library && getRecoveryRoot() === recoveryRoot;
    let reservation;
    try {
      const directory = await library.resolveDirectory(id);
      if (!current()) return null;
      const limit = projectMemory.limit('open');
      if (!limit) return null;
      const physicalText = await readRoot(directory);
      if (!physicalText || JSON.parse(physicalText).profile !== 'full') return null;
      let maxCatalogBytes;
      const header = await readUnifiedMetadata(directory, { checkCatalogSize:true, maxCatalogBytes:limit,
        admitBytes: bytes => { maxCatalogBytes = bytes; } });
      if (!current() || !header?.sectional || !maxCatalogBytes) return null;
      // Leave space for the actual open. A speculative read must never force
      // an otherwise affordable full book into a different editor.
      const spare = limit - (header.logicalBytes <= limit ? header.logicalBytes : 0);
      const maxBodyBytes = Math.min(PART_LIMIT, header.logicalBytes, Math.floor(spare / 2) - maxCatalogBytes);
      if (maxBodyBytes <= 0) return null;
      reservation = projectMemory.begin('open', maxCatalogBytes + maxBodyBytes);
      if (!current() || header.logicalBytes <= limit && header.logicalBytes > projectMemory.limit('open')) return null;
      const worker = request.worker = new Worker(new URL('./project-preview-worker.mjs', import.meta.url), {
        workerData:{ directory, physicalText, maxCatalogBytes, maxBodyBytes, recoveryRoot },
      });
      const result = await new Promise(resolve => {
        let response = null;
        worker.once('message', data => { response = data; });
        worker.once('error', () => { response = null; });
        worker.once('exit', code => resolve(code === 0 ? response : null));
      });
      if (!result || !current() || await readRoot(directory) !== physicalText || !current()) return null;
      return result;
    } catch {
      // Admission and diagnostics always belong to the authoritative open.
      return null;
    } finally {
      reservation?.release();
      if (latest === request) latest = undefined;
    }
  }
  return { read, cancel };
}
