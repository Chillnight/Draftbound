import { parentPort } from 'node:worker_threads';
import { createPagedSession } from './paged-session.mjs';

const session = createPagedSession((phase, percent) => parentPort.postMessage({phase, percent}));
const operations = new Map();
let queue = Promise.resolve();
parentPort.on('message', ({id, method, args, cancel, maxCatalogBytes}) => {
  if (cancel) {
    for (const job of operations.values()) if (job.method === cancel || cancel === '*') job.controller.abort();
    return;
  }
  const controller = new AbortController();
  operations.set(id, {method, controller});
  queue = queue.then(async () => {
    try {
      controller.signal.throwIfAborted();
      parentPort.postMessage({id, result: await session.run(method, args, controller.signal, maxCatalogBytes)});
    } catch (error) {
      parentPort.postMessage({id, error: {code: error.code, reason: error.detail?.reason, message: error.message, name: error.name}});
    } finally { operations.delete(id); }
  });
});
