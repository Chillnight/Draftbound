import { createLanguageParagraphCache } from './language-paragraph-cache.mjs';

export const MAX_PARAGRAPH_WORKER_SOURCE_CODE_UNITS = 2_000_000;
export const MAX_PARAGRAPH_WORKER_SOURCE_BYTES = MAX_PARAGRAPH_WORKER_SOURCE_CODE_UNITS * 2;
export const MAX_PARAGRAPH_WORKER_RETAINED_BYTES = 20 * 1024 * 1024;
export const MAX_PARAGRAPH_WORKER_PENDING_BATCHES = 16;
export const MAX_PARAGRAPH_WORKER_PENDING_WINDOW_BYTES = 6 * 1024 * 1024;

const MAX_OWNER_TOKENS = 32;
const MAX_SCENES = 32;
const MAX_PENDING_BATCHES = MAX_PARAGRAPH_WORKER_PENDING_BATCHES;
const MAX_PENDING_WINDOW_BYTES = MAX_PARAGRAPH_WORKER_PENDING_WINDOW_BYTES;
const MAX_JOBS_PER_BATCH = 12;
const MAX_WINDOW_CODE_UNITS = 11_000;

function boundedSource(input) {
  if (typeof input?.text !== 'string' || (input.previousText !== undefined && typeof input.previousText !== 'string'))
    return false;
  const previousLength = typeof input.previousText === 'string' ? input.previousText.length : 0;
  return input.text.length + previousLength <= MAX_PARAGRAPH_WORKER_SOURCE_CODE_UNITS;
}

function assertToken(value, name) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 200)
    throw new TypeError(`Invalid paragraph worker ${name}.`);
  return value;
}

function withoutOwner(value) {
  const { owner, ...rest } = value;
  return rest;
}

/**
 * Worker-side protocol runtime. It keeps the existing pure cache off the UI
 * thread while accepting only cloneable owner tokens from the renderer.
 */
export function createLanguageParagraphWorkerRuntime(options = {}) {
  const cache = createLanguageParagraphCache({
    maxEntries: 96,
    maxScenes: MAX_SCENES,
    maxTextBytes: 512 * 1024,
    maxIssueBytes: 256 * 1024,
    maxJobs: MAX_JOBS_PER_BATCH,
    maxWindowCodeUnits: MAX_WINDOW_CODE_UNITS,
    maxDirtyParagraphs: 128,
  });
  const owners = new Map();
  const pending = new Map();
  let pendingWindowBytes = 0;
  let closed = false;

  function ownerFor(token) {
    assertToken(token, 'owner token');
    let owner = owners.get(token);
    if (owner) {
      owners.delete(token);
      owners.set(token, owner);
      return owner;
    }
    if (owners.size >= MAX_OWNER_TOKENS) {
      const oldestToken = owners.keys().next().value;
      const oldest = owners.get(oldestToken);
      cache.invalidate({ owner: oldest });
      owners.delete(oldestToken);
      for (const [batchId, row] of pending) if (row.ownerToken === oldestToken) removePending(batchId, true);
    }
    owner = Object.freeze({ workerOwnerToken: token });
    owners.set(token, owner);
    return owner;
  }

  function removePending(batchId, cancel = false) {
    const row = pending.get(batchId);
    if (!row) return false;
    pending.delete(batchId);
    pendingWindowBytes -= row.windowBytes;
    if (cancel) cache.cancel(row.batch);
    return true;
  }

  function scopeKey(row) {
    return `${row.ownerToken}\u0000${row.projectId}\u0000${row.sceneId}`;
  }

  function discardOlderBatches(scope) {
    for (const [batchId, row] of [...pending]) if (scopeKey(row) === scope) removePending(batchId, true);
  }

  function retainBatch(batch, ownerToken) {
    if (!Array.isArray(batch.jobs) || batch.jobs.length === 0) return;
    const windowBytes = batch.jobs.reduce(
      (sum, job) => sum + (typeof job.text === 'string' ? job.text.length * 2 : 0),
      0
    );
    if (windowBytes > MAX_PENDING_WINDOW_BYTES) {
      cache.cancel(batch);
      return;
    }
    pending.set(batch.batchId, {
      batch,
      ownerToken,
      projectId: batch.projectId,
      sceneId: batch.sceneId,
      windowBytes,
      insertedAt: Date.now(),
    });
    pendingWindowBytes += windowBytes;
    while (pending.size > MAX_PENDING_BATCHES || pendingWindowBytes > MAX_PENDING_WINDOW_BYTES) {
      const oldestBatchId = pending.keys().next().value;
      removePending(oldestBatchId, true);
    }
  }

  function decoratePlan(batch, ownerToken) {
    const result = withoutOwner(batch);
    result.ownerToken = ownerToken;
    return result;
  }

  function parsePlan(input) {
    if (!input || typeof input !== 'object') throw new TypeError('Paragraph worker plan input is required.');
    const ownerToken = assertToken(input.ownerToken, 'owner token');
    const projectId = assertToken(input.projectId, 'project ID');
    const sceneId = assertToken(input.sceneId, 'scene ID');
    const owner = ownerFor(ownerToken);
    return { ownerToken, projectId, sceneId, owner, input };
  }

  function plan(input) {
    const scope = parsePlan(input);
    const key = scopeKey(scope);
    discardOlderBatches(key);
    if (!boundedSource(input)) {
      cache.invalidate({ owner: scope.owner, sceneId: scope.sceneId });
      return {
        status: 'partial',
        reason: 'source-size-limit',
        ownerToken: scope.ownerToken,
        projectId: scope.projectId,
        sceneId: scope.sceneId,
        jobs: [],
        cachedIssues: [],
        complete: false,
        partial: true,
      };
    }
    const batch = cache.plan({ ...input, owner: scope.owner });
    if (batch.invalidation === 'configuration-change' || batch.invalidation === 'history-change') {
      for (const [batchId, row] of [...pending]) if (row.ownerToken === scope.ownerToken) removePending(batchId, true);
    }
    retainBatch(batch, scope.ownerToken);
    return decoratePlan(batch, scope.ownerToken);
  }

  function apply(input) {
    const batchId = input?.batchId;
    const row = pending.get(batchId);
    const currentInput = input?.current;
    const providerResponse = input?.response && typeof input.response === 'object' ? input.response : {};
    if (!row) {
      return {
        accepted: false,
        status: 'stale',
        complete: false,
        issues: [],
        providerStatus: providerResponse.providerStatus ?? null,
      };
    }
    if (!currentInput || typeof currentInput !== 'object') {
      removePending(batchId, true);
      return {
        accepted: false,
        status: 'stale',
        complete: false,
        issues: [],
        providerStatus: providerResponse.providerStatus ?? null,
      };
    }
    let ownerToken;
    try {
      ownerToken = assertToken(currentInput.ownerToken, 'owner token');
    } catch {
      removePending(batchId, true);
      return {
        accepted: false,
        status: 'stale',
        complete: false,
        issues: [],
        providerStatus: providerResponse.providerStatus ?? null,
      };
    }
    if (ownerToken !== row.ownerToken || !boundedSource(currentInput)) {
      removePending(batchId, true);
      return {
        accepted: false,
        status: 'stale',
        complete: false,
        issues: [],
        providerStatus: providerResponse.providerStatus ?? null,
      };
    }
    const owner = ownerFor(ownerToken);
    const current = { ...currentInput, owner };
    const result = cache.apply(row.batch, providerResponse, current);
    removePending(batchId);
    return result;
  }

  function cancel(input) {
    const batchId = input?.batchId;
    return { cancelled: removePending(batchId, true) };
  }

  function invalidate(input = {}) {
    if (input.ownerToken === undefined) {
      cache.invalidate();
      pending.clear();
      pendingWindowBytes = 0;
      owners.clear();
      return { invalidated: true, all: true };
    }
    const ownerToken = assertToken(input.ownerToken, 'owner token');
    const owner = owners.get(ownerToken);
    if (!owner) return { invalidated: false, all: false };
    cache.invalidate({ owner, sceneId: input.sceneId });
    for (const [batchId, row] of [...pending]) {
      if (row.ownerToken === ownerToken && (input.sceneId === undefined || row.sceneId === input.sceneId))
        removePending(batchId, true);
    }
    if (input.dropOwner === true) {
      cache.invalidate({ owner });
      for (const [batchId, row] of [...pending]) if (row.ownerToken === ownerToken) removePending(batchId, true);
      owners.delete(ownerToken);
    }
    return { invalidated: true, all: false };
  }

  function stats() {
    const retainedCache = cache.stats();
    const retainedBytes = retainedCache.textBytes + retainedCache.issueBytes + pendingWindowBytes;
    return {
      ...retainedCache,
      owners: owners.size,
      pendingBatches: pending.size,
      pendingWindowBytes,
      retainedBytes,
      maxSourceCodeUnits: MAX_PARAGRAPH_WORKER_SOURCE_CODE_UNITS,
      maxPendingBatches: MAX_PENDING_BATCHES,
      maxPendingWindowBytes: MAX_PENDING_WINDOW_BYTES,
      maxRetainedBytes: MAX_PARAGRAPH_WORKER_RETAINED_BYTES,
    };
  }

  function close() {
    if (closed) return;
    closed = true;
    cache.invalidate();
    pending.clear();
    pendingWindowBytes = 0;
    owners.clear();
  }

  async function handle(message) {
    if (closed) throw new Error('Paragraph worker is closed.');
    switch (message?.type) {
      case 'plan':
        return plan(message.input);
      case 'apply':
        return apply(message);
      case 'cancel':
        return cancel(message);
      case 'invalidate':
        return invalidate(message);
      case 'stats':
        return stats();
      case 'close':
        close();
        return { closed: true };
      default:
        throw new TypeError('Unknown paragraph worker operation.');
    }
  }

  return { handle, close, stats };
}

function workerReply(runtime, port, message) {
  return Promise.resolve()
    .then(() => runtime.handle(message))
    .then(
      (result) => port.postMessage({ id: message?.id, ok: true, result }),
      (error) =>
        port.postMessage({
          id: message?.id,
          ok: false,
          error: {
            message: String(error?.message ?? 'Paragraph worker failed.').slice(0, 500),
            code: typeof error?.code === 'string' ? error.code.slice(0, 100) : 'PARAGRAPH_WORKER_ERROR',
          },
        })
    );
}

if (
  typeof globalThis.addEventListener === 'function' &&
  typeof globalThis.postMessage === 'function' &&
  typeof globalThis.document === 'undefined'
) {
  const runtime = createLanguageParagraphWorkerRuntime();
  globalThis.addEventListener('message', (event) => {
    void workerReply(runtime, globalThis, event.data);
  });
} else if (typeof process !== 'undefined' && process.versions?.node) {
  const { isMainThread, parentPort } = await import('node:worker_threads');
  if (!isMainThread && parentPort) {
    const runtime = createLanguageParagraphWorkerRuntime();
    parentPort.on('message', (message) => {
      void workerReply(runtime, parentPort, message);
    });
  }
}
