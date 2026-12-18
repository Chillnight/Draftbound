const MAX_QUEUED_OPERATIONS = 64;
const MAX_SOURCE_CODE_UNITS = 2_000_000;
const MAX_QUEUED_SOURCE_BYTES = MAX_SOURCE_CODE_UNITS * 2;

function supersededPlan() {
  return { status: 'stale', reason: 'superseded', jobs: [], cachedIssues: [], complete: false, partial: true };
}

function listen(worker, type, handler) {
  if (typeof worker.addEventListener === 'function') worker.addEventListener(type, handler);
  else if (typeof worker.on === 'function') worker.on(type, handler);
  else throw new TypeError('Paragraph worker does not support events.');
}

/**
 * Serialize requests to a dedicated worker and keep only the newest queued plan.
 * Text itself is never inspected on this thread; only its UTF-16 length is read
 * before postMessage so oversized snapshots fail before structured cloning.
 */
export function createLanguageParagraphWorkerClient({
  workerFactory,
  WorkerCtor = globalThis.Worker,
  workerUrl = new URL('./language-paragraph-worker.mjs', import.meta.url),
} = {}) {
  const worker =
    typeof workerFactory === 'function'
      ? workerFactory()
      : typeof WorkerCtor === 'function'
        ? new WorkerCtor(workerUrl, { type: 'module' })
        : undefined;
  if (!worker || typeof worker.postMessage !== 'function')
    throw new Error('A module Worker is required for paragraph checks.');

  let nextId = 1,
    active,
    closed = false,
    queuedSourceBytes = 0;
  const queue = [];

  const staleApply = () => ({ accepted: false, status: 'stale', complete: false, issues: [], providerStatus: null });
  function sourceBytes(type, payload) {
    if (type === 'plan') {
      const input = payload?.input;
      return (
        (typeof input?.text === 'string' ? input.text.length : 0) * 2 +
        (typeof input?.previousText === 'string' ? input.previousText.length : 0) * 2
      );
    }
    if (type === 'apply') return (typeof payload?.current?.text === 'string' ? payload.current.text.length : 0) * 2;
    return 0;
  }

  function discardQueued(index, result = supersededPlan()) {
    const [item] = queue.splice(index, 1);
    if (!item) return;
    queuedSourceBytes -= item.sourceBytes;
    item.resolve(result);
  }

  function failAll(error) {
    closed = true;
    if (active) active.reject(error);
    active = undefined;
    for (const item of queue.splice(0)) item.reject(error);
    queuedSourceBytes = 0;
    try {
      void worker.terminate?.();
    } catch {}
  }

  function pump() {
    if (closed || active || !queue.length) return;
    active = queue.shift();
    queuedSourceBytes -= active.sourceBytes;
    try {
      worker.postMessage({ id: active.id, type: active.type, ...active.payload });
    } catch (error) {
      const failed = active;
      active = undefined;
      failed.reject(error);
      pump();
    }
  }

  listen(worker, 'message', (event) => {
    const data = event?.data ?? event;
    if (!active || data?.id !== active.id) return;
    const finished = active;
    active = undefined;
    if (finished.superseded) finished.resolve(supersededPlan());
    else if (data?.ok === false) {
      const error = new Error(String(data.error?.message ?? 'Paragraph worker failed.'));
      error.code = String(data.error?.code ?? 'PARAGRAPH_WORKER_ERROR');
      finished.reject(error);
    } else finished.resolve(data?.result);
    pump();
  });
  listen(worker, 'error', (event) => failAll(event?.error ?? new Error(event?.message ?? 'Paragraph worker failed.')));
  listen(worker, 'messageerror', () => failAll(new Error('Paragraph worker returned an unreadable message.')));

  function enqueue(type, payload = {}) {
    if (closed) return Promise.reject(new Error('Paragraph worker client is closed.'));
    return new Promise((resolve, reject) => {
      const entry = { id: nextId++, type, payload, resolve, reject, superseded: false };
      if (type === 'plan') {
        if (active?.type === 'plan') active.superseded = true;
        const queuedPlanIndex = queue.findIndex((item) => item.type === 'plan');
        if (queuedPlanIndex >= 0) {
          const [oldPlan] = queue.splice(queuedPlanIndex, 1);
          queuedSourceBytes -= oldPlan.sourceBytes;
          oldPlan.resolve(supersededPlan());
        }
        for (let index = queue.length - 1; index >= 0; index--)
          if (queue[index].type === 'apply') discardQueued(index, staleApply());
      } else if (
        type === 'apply' &&
        ((active?.type === 'plan' && active.superseded) || queue.some((item) => item.type === 'plan'))
      ) {
        resolve(staleApply());
        return;
      }
      entry.sourceBytes = sourceBytes(type, payload);
      if (type === 'apply' && entry.sourceBytes > MAX_QUEUED_SOURCE_BYTES) {
        resolve(staleApply());
        return;
      }
      while (type === 'plan' && queuedSourceBytes + entry.sourceBytes > MAX_QUEUED_SOURCE_BYTES) {
        const discardIndex = queue.findIndex((item) => item.type === 'apply');
        if (discardIndex < 0) break;
        discardQueued(discardIndex, staleApply());
      }
      if (queue.length >= MAX_QUEUED_OPERATIONS || queuedSourceBytes + entry.sourceBytes > MAX_QUEUED_SOURCE_BYTES) {
        reject(new Error('Paragraph worker request queue is full.'));
        return;
      }
      queuedSourceBytes += entry.sourceBytes;
      queue.push(entry);
      pump();
    });
  }

  function plan(input) {
    if (!input || typeof input !== 'object' || typeof input.text !== 'string')
      return Promise.reject(new TypeError('Paragraph worker text is required.'));
    const previousLength = typeof input.previousText === 'string' ? input.previousText.length : 0;
    if (input.text.length + previousLength > MAX_SOURCE_CODE_UNITS) {
      return enqueue('invalidate', { ownerToken: input.ownerToken, sceneId: input.sceneId }).then(() => ({
        status: 'partial',
        reason: 'source-size-limit',
        jobs: [],
        cachedIssues: [],
        complete: false,
        partial: true,
      }));
    }
    const snapshot = { ...input };
    if (input.configuration && typeof input.configuration === 'object')
      snapshot.configuration = { ...input.configuration };
    return enqueue('plan', { input: snapshot });
  }

  function apply(batch, response, current) {
    if (!batch || !Number.isSafeInteger(batch.batchId))
      return Promise.resolve({
        accepted: false,
        status: 'stale',
        complete: false,
        issues: [],
        providerStatus: response?.providerStatus ?? null,
      });
    return enqueue('apply', { batchId: batch.batchId, response: response ?? {}, current: current ?? {} });
  }

  function cancel(batchOrId) {
    const batchId = Number.isSafeInteger(batchOrId) ? batchOrId : batchOrId?.batchId;
    return enqueue('cancel', { batchId });
  }

  function invalidate(options = {}) {
    return enqueue('invalidate', { ...options });
  }
  function stats() {
    return enqueue('stats');
  }

  async function close() {
    if (closed) return;
    closed = true;
    const error = new Error('Paragraph worker client was closed.');
    if (active) active.reject(error);
    active = undefined;
    for (const item of queue.splice(0)) item.reject(error);
    queuedSourceBytes = 0;
    try {
      await worker.terminate?.();
    } catch {}
  }

  return { plan, apply, cancel, invalidate, stats, close };
}
