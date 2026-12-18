// One bounded, disposable verification lane. Use the existing checked reader
// on this thread without serializing every file stat through the libuv pool.
import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';
import { checkedBody, partBytes } from './paged-format.mjs';
import { verifyContainerBatch } from './body-containers.mjs';
import { partPath } from './project-modules.mjs';
import { isProjectCapacityError } from './project-capacity.mjs';
import { toStorageError } from './storage-error.mjs';

const ops = {
  lstat: lstatSync,
  open(file, flags) {
    const handle = openSync(file, flags);
    return {
      stat: options => fstatSync(handle, options),
      read: (...args) => ({ bytesRead:readSync(handle, ...args) }),
      close: () => closeSync(handle),
    };
  },
};

const { folder, shared, batches } = workerData;
const output = Buffer.from(shared);
try {
  for (const { id, entries, part } of batches) {
    const stamps = new Map(), verified = [];
    if (part) {
      await verifyContainerBatch(folder, part, entries, output, {stamps, fsOps:ops});
      verified.push(stamps.get(partPath(folder, part.sha384)));
    } else {
      for (const { section, offset } of entries) {
        const { hash, bytes } = section;
        const body = await partBytes(folder, { bytes, sha384:hash }, ops, { stamps });
        checkedBody(body, section);
        output.set(body, offset);
        verified.push(stamps.get(partPath(folder, hash)));
      }
    }
    // Each byte position has only one writer. No range is modified after
    // its acknowledgement and no worker survives an editor open.
    parentPort.postMessage({ id, verified });
  }
} catch (error) {
  parentPort.postMessage({ code:toStorageError(error).code, pressure:isProjectCapacityError(error) });
}
