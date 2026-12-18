// A worker can exit between any two awaits. Its parent holds the existing on-disk session
// lock so even a crash during claim creation can finish the ordinary cleanup.
import { MessageChannel } from 'node:worker_threads';
import { ObjectStore } from './object-store.mjs';
import { StorageError, toStorageError } from './storage-error.mjs';

function receive(port) {
  return new Promise((resolve, reject) => {
    function closed() {
      port.off('message', message);
      reject(new StorageError('E_STORAGE_UNAVAILABLE', 'The journal lock coordinator stopped.'));
    }
    function message(value) {
      port.off('close', closed);
      if (value?.code) reject(new StorageError(value.code, value.message, { detail: value.detail }));
      else resolve(value);
    }
    port.once('close', closed);
    port.once('message', message);
  });
}

export async function withWorkerJournalLock(parent, directory, task, id) {
  const { port1, port2 } = new MessageChannel();
  try {
    parent.postMessage({ type: 'journal-lock', id, directory, reply: port2 }, [port2]);
    if (await receive(port1) !== 'granted') throw new StorageError('E_STORAGE_CORRUPT', 'Invalid journal lock reply.');
    try {
      return await task();
    } finally {
      port1.postMessage('release');
      if (await receive(port1) !== 'released') throw new StorageError('E_STORAGE_CORRUPT', 'Invalid journal unlock reply.');
    }
  } finally {
    port1.close();
  }
}

/** One coordinator per worker instance. A closed reply port alone never releases a granted lock. */
export function createJournalLockHost({ fsOps } = {}) {
  const requests = new Set();
  let exited = false;

  function acquire(directory, reply, timeoutMs, controller = new AbortController()) {
    if (exited) { reply.close(); return; }
    let release;
    const held = new Promise(resolve => { release = resolve; });
    const request = { controller, release, done: null };
    requests.add(request);
    reply.on('message', message => { if (message === 'release') release(); });
    request.done = (async () => {
      try {
        await new ObjectStore(directory, { create: true, fsOps }).withLock(async () => {
          if (exited) return;
          reply.postMessage('granted');
          await held;
        }, { timeoutMs, signal: controller.signal });
        if (!exited) reply.postMessage('released');
      } catch (error) {
        const failure = toStorageError(error, 'journal-lock');
        if (!exited) reply.postMessage({ code: failure.code, message: failure.message, detail: failure.detail });
      } finally {
        reply.close();
        requests.delete(request);
      }
    })();
  }

  function workerExited() {
    exited = true;
    for (const request of requests) {
      request.controller.abort();
      request.release();
    }
  }
  return { acquire, workerExited, drained: () => Promise.all([...requests].map(request => request.done)) };
}
