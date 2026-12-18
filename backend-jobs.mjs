import { Worker } from 'node:worker_threads';
import { getHeapStatistics } from 'node:v8';
import { isProjectCapacityError, projectCapacityBytes, projectCapacityError, projectWorkerLimits } from './storage/project-capacity.mjs';
import { receiveOpeningBatches } from './storage/opening-batches.mjs';
import { randomUUID } from 'node:crypto';

export const backendJobIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const labels = Object.freeze({
  'archive-create': 'archive-export',
  'archive-parse': 'archive-import',
  'archive-preview': 'archive-preview',
  'archive-extract': 'archive-import',
  'document-import': 'document-import',
  'make-export': 'document-export',
  'text-flow': 'document-export',
  'print-html': 'print-html',
  'review-project': 'text-review',
  'spell-check': 'spelling-check',
  'spell-suggest': 'spelling-suggestions',
  'json-parse': 'project-data',
  'project-compact-legacy': 'project-data',
  'project-stage-modules': 'project-data',
  'project-verify-modules': 'project-data',
  'project-open-unified': 'project-data',
  'project-read-save': 'project-validation',
  'json-stringify': 'project-data',
  'project-validate': 'project-validation',
  'chapter-salvage': 'project-validation',
  'project-migrate-validate': 'project-migration',
  'series-validate': 'series-validation',
  'series-bible-validate': 'series-bible-validation',
  'series-normalize': 'series-bible-validation'
});

const terminalStates = new Set(['completed', 'failed']);

function workerExecArgv(args) {
  const filtered = [];
  const valueOptions = new Set(['--conditions', '--import', '--require', '-r', '--loader', '--experimental-loader']);
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--input-type' || arg === '-e' || arg === '--eval' || arg === '-p' || arg === '--print') {
      if (index + 1 < args.length && !args[index + 1].startsWith('-')) index++;
      continue;
    }
    if (/^--(?:input-type|eval|print)(?:=|$)/.test(arg)) continue;
    const option = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg;
    if (!valueOptions.has(option)) continue;
    filtered.push(arg);
    if (arg === option && index + 1 < args.length) filtered.push(args[++index]);
  }
  return filtered;
}

export class BackendJobQueueError extends Error {
  constructor(message, statusCode = 503, code = 'JOB_QUEUE_UNAVAILABLE') {
    super(message);
    this.name = 'BackendJobQueueError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Bounded, lazy worker pool for CPU-heavy backend work. Worker messages use
 * structured cloning. Only a dedicated HTTP save body is handed off by ownership.
 */
export class BackendJobQueue {
  #workerURL;
  #WorkerClass;
  #maxWorkers;
  #memoryPressure = false;
  #maxQueued;
  #defaultTimeoutMs;
  #maxRecords;
  #recordTtlMs;
  #queue = [];
  #slots = new Set();
  #records = new Map();
  #listeners = new Set();
  #closed = false;
  #closePromise;
  #idleWaiters = new Set();
  #peakActive = 0;
  #workerHeapSamples = 0;
  #workerHeapLastBytes = 0;
  #workerHeapPeakSampledBytes = 0;

  constructor({
    workerURL = new URL('./backend-worker.mjs', import.meta.url),
    WorkerClass = Worker,
    maxWorkers = 2,
    maxQueued = 16,
    defaultTimeoutMs = 120_000,
    maxRecords = 256,
    recordTtlMs = 10 * 60_000
  } = {}) {
    if (!Number.isSafeInteger(maxWorkers) || maxWorkers < 1 || maxWorkers > 8) throw new TypeError('maxWorkers must be between 1 and 8');
    if (!Number.isSafeInteger(maxQueued) || maxQueued < 0 || maxQueued > 128) throw new TypeError('maxQueued must be between 0 and 128');
    if (!Number.isSafeInteger(defaultTimeoutMs) || defaultTimeoutMs < 1) throw new TypeError('defaultTimeoutMs must be positive');
    if (!Number.isSafeInteger(maxRecords) || maxRecords < maxWorkers + 1) throw new TypeError('maxRecords is too small');
    this.#workerURL = workerURL;
    this.#WorkerClass = WorkerClass;
    this.#maxWorkers = maxWorkers;
    this.#maxQueued = maxQueued;
    this.#defaultTimeoutMs = defaultTimeoutMs;
    this.#maxRecords = maxRecords;
    this.#recordTtlMs = recordTtlMs;
  }

  get diagnostics() {
    const activeWorkers = [...this.#slots].filter(slot => slot.task && !slot.dead).length;
    return Object.freeze({
      workerCount: [...this.#slots].filter(slot => !slot.dead).length,
      activeWorkers,
      queuedJobs: this.#queue.length,
      maxWorkers: this.#maxWorkers,
      maxQueued: this.#maxQueued,
      peakActiveWorkers: this.#peakActive,
      workerHeapSamples: this.#workerHeapSamples,
      workerHeapLastBytes: this.#workerHeapLastBytes,
      workerHeapPeakSampledBytes: this.#workerHeapPeakSampledBytes,
      closed: this.#closed
    });
  }

  subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  getStatus(jobId) {
    if (typeof jobId !== 'string' || !backendJobIdPattern.test(jobId)) return null;
    this.#pruneRecords();
    const record = this.#records.get(jobId.toLowerCase());
    return record ? this.#publicStatus(record) : null;
  }

  trackArchive(jobId, execute) {
    return this.#track(jobId, execute, 'archive-create', 'capturing', 'ARCHIVE_FAILED');
  }

  trackTextExport(jobId, execute) {
    return this.#track(jobId, execute, 'text-flow', 'compiling-document', 'EXPORT_FAILED');
  }

  // Multi-step HTTP jobs have one status across all of their worker calls.
  async #track(jobId, execute, operation, phase, failureCode) {
    const id = jobId.toLowerCase();
    this.#pruneRecords();
    if (this.#records.has(id)) throw new BackendJobQueueError('Diese Verarbeitungs-ID wird bereits verwendet.', 409, 'DUPLICATE_JOB_ID');
    if (this.#closed || this.#records.size >= this.#maxRecords) throw new BackendJobQueueError('Die Verarbeitung ist derzeit ausgelastet.');
    const record = this.#newRecord(id, operation, 'running', 0, phase);
    this.#records.set(id, record);
    this.#publish(record);
    try {
      const result = await execute(event => {
        record.phase = event.phase;
        if (event.bytesTotal > 0) record.progress = Math.max(record.progress, Math.min(95, Math.floor(95 * event.bytesDone / event.bytesTotal)));
        this.#publish(record);
      });
      Object.assign(record, { state: 'completed', phase: 'completed', progress: 100 });
      return result;
    } catch (error) {
      Object.assign(record, { state: 'failed', phase: 'failed', errorCode: error.code || failureCode });
      throw error;
    } finally {
      this.#publish(record);
    }
  }

  run(operation, payload, { jobId = randomUUID(), timeoutMs = this.#defaultTimeoutMs, onStatus } = {}) {
    const canonicalId = typeof jobId === 'string' ? jobId.toLowerCase() : '';
    if (!labels[operation]) return Promise.reject(new BackendJobQueueError('Unbekannter Verarbeitungstyp.', 400, 'INVALID_JOB'));
    if (!backendJobIdPattern.test(canonicalId)) return Promise.reject(new BackendJobQueueError('Ungültige Verarbeitungs-ID.', 400, 'INVALID_JOB_ID'));
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) return Promise.reject(new BackendJobQueueError('Ungültiges Zeitlimit.', 400, 'INVALID_TIMEOUT'));
    if (this.#closed) return Promise.reject(new BackendJobQueueError('Die Verarbeitung wird beendet.', 503, 'JOB_QUEUE_CLOSED'));

    this.#pruneRecords();
    if (this.#records.has(canonicalId)) return Promise.reject(new BackendJobQueueError('Diese Verarbeitungs-ID wird bereits verwendet.', 409, 'DUPLICATE_JOB_ID'));
    const hasCapacity = [...this.#slots].some(slot => !slot.dead && !slot.task)
      || [...this.#slots].filter(slot => !slot.dead).length < this.#maxWorkers;
    if (this.#queue.length >= this.#maxQueued && !hasCapacity) {
      const record = this.#newRecord(canonicalId, operation, 'failed', 0, 'rejected', 'QUEUE_FULL');
      this.#records.set(canonicalId, record);
      this.#publish(record, onStatus);
      return Promise.reject(new BackendJobQueueError('Die Verarbeitung ist derzeit ausgelastet. Bitte versuche es erneut.', 503, 'QUEUE_FULL'));
    }

    const record = this.#newRecord(canonicalId, operation, 'queued', 0, 'queued');
    this.#records.set(canonicalId, record);
    const promise = new Promise((resolve, reject) => {
      const task = { id: canonicalId, operation, payload, timeoutMs, resolve, reject, onStatus, timer: null, settled: false };
      this.#queue.push(task);
      this.#publish(record, onStatus);
      this.#pump();
    });
    Object.defineProperty(promise, 'jobId', { value: canonicalId, enumerable: true });
    return promise;
  }

  async close({ timeoutMs = 30_000 } = {}) {
    if (this.#closePromise) return this.#closePromise;
    this.#closed = true;
    this.#closePromise = (async () => {
      if (!this.#isIdle()) {
        let timeout;
        const idle = new Promise(resolve => this.#idleWaiters.add(resolve));
        const timed = new Promise(resolve => { timeout = setTimeout(() => resolve(false), timeoutMs); });
        const drained = await Promise.race([idle.then(() => true), timed]);
        clearTimeout(timeout);
        if (!drained) {
          const error = new BackendJobQueueError('Die Verarbeitung wurde beim Beenden abgebrochen.', 503, 'JOB_QUEUE_CLOSED');
          for (const task of this.#queue.splice(0)) this.#failTask(task, error, 'JOB_QUEUE_CLOSED');
          await Promise.all([...this.#slots].map(slot => this.#retire(slot, error, 'JOB_QUEUE_CLOSED')));
        }
      }
      await Promise.all([...this.#slots].map(async slot => {
        if (slot.dead) return;
        slot.dead = true;
        this.#slots.delete(slot);
        await slot.worker.terminate().catch(() => {});
      }));
      this.#notifyIdle();
    })();
    return this.#closePromise;
  }

  #newRecord(id, operation, state, progress, phase, errorCode) {
    const now = Date.now();
    return { jobId: id, kind: labels[operation], state, progress, phase, createdAt: now, updatedAt: now, ...(errorCode ? { errorCode } : {}) };
  }

  #publicStatus(record) {
    return {
      jobId: record.jobId,
      state: record.state,
      kind: record.kind,
      progress: record.progress,
      phase: record.phase,
      createdAt: new Date(record.createdAt).toISOString(),
      updatedAt: new Date(record.updatedAt).toISOString(),
      ...(record.errorCode ? { errorCode: record.errorCode } : {})
    };
  }

  #publish(record, callback) {
    record.updatedAt = Date.now();
    const status = this.#publicStatus(record);
    for (const listener of this.#listeners) {
      try { listener(status); } catch {}
    }
    try { callback?.(status); } catch {}
  }

  #pruneRecords() {
    const now = Date.now();
    for (const [id, record] of this.#records) {
      if (terminalStates.has(record.state) && now - record.updatedAt > this.#recordTtlMs) this.#records.delete(id);
    }
    if (this.#records.size < this.#maxRecords) return;
    for (const [id, record] of this.#records) {
      if (this.#records.size < this.#maxRecords) break;
      if (terminalStates.has(record.state)) this.#records.delete(id);
    }
  }

  setMemoryPressure(constrained) {
    if (this.#memoryPressure === constrained) return;
    this.#memoryPressure = constrained;
    this.#pump();
  }

  #pump() {
    if (this.#closed && !this.#queue.length) { this.#notifyIdle(); return; }
    if (this.#memoryPressure) {
      for (const slot of [...this.#slots]) {
        if (this.#slots.size <= 1) break;
        if (!slot.dead && !slot.task) void this.#retire(slot);
      }
    }
    while (this.#queue.length) {
      if (this.#memoryPressure && [...this.#slots].some(slot => !slot.dead && slot.task)) break;
      let slot = [...this.#slots].find(candidate => !candidate.dead && !candidate.task);
      if (!slot && this.#slots.size < this.#maxWorkers) {
        try { slot = this.#spawn(); }
        catch (error) {
          const task = this.#queue.shift();
          this.#failTask(task, error, 'WORKER_START_FAILED');
          continue;
        }
      }
      if (!slot) break;
      const task = this.#queue.shift();
      slot.task = task;
      const record = this.#records.get(task.id);
      if (record) {
        record.state = 'running';
        record.progress = 5;
        record.phase = 'starting';
        this.#publish(record, task.onStatus);
      }
      this.#peakActive = Math.max(this.#peakActive, [...this.#slots].filter(candidate => candidate.task && !candidate.dead).length);
      slot.worker.ref();
      task.timer = setTimeout(() => {
        const error = new BackendJobQueueError('Die Verarbeitung hat zu lange gedauert. Bitte versuche es erneut.', 408, 'JOB_TIMEOUT');
        this.#failTask(task, error, 'JOB_TIMEOUT');
        void this.#retire(slot, error, 'JOB_TIMEOUT');
      }, task.timeoutMs);
      try {
        const bytes = task.operation === 'project-read-save' && task.payload.bytes;
        const transfer = bytes instanceof Uint8Array && bytes.byteLength >= 256 * 1024 &&
          bytes.byteOffset === 0 && bytes.buffer instanceof ArrayBuffer && bytes.buffer.byteLength === bytes.byteLength
          ? [bytes.buffer] : [];
        const streamOpening = task.operation === 'project-open-unified' && task.payload?.pack === true;
        if (streamOpening) task.opening = receiveOpeningBatches(task.payload.maxProjectBytes ?? projectCapacityBytes(), task.payload.streamGroups === true);
        slot.worker.postMessage({ id: task.id, operation: task.operation, payload: task.payload,
          ...(streamOpening && { streamOpening:true }) }, transfer);
        task.payload = null;
      }
      catch (error) {
        clearTimeout(task.timer);
        task.timer = null;
        slot.task = null;
        this.#failTask(task, error, 'WORKER_MESSAGE_FAILED');
        slot.worker.unref();
      }
    }
    this.#notifyIdle();
  }

  #spawn() {
    const worker = new this.#WorkerClass(this.#workerURL, { name: 'draftbound-backend', resourceLimits: projectWorkerLimits(), execArgv: workerExecArgv(process.execArgv) });
    const slot = { worker, task: null, dead: false };
    worker.unref();
    this.#slots.add(slot);
    worker.on('message', message => this.#onMessage(slot, message));
    worker.on('error', error => { void this.#retire(slot, error, 'WORKER_ERROR'); });
    worker.on('exit', code => {
      if (!slot.dead) void this.#retire(slot, new Error(`Worker exited (${code})`), 'WORKER_EXIT');
    });
    return slot;
  }

  #onMessage(slot, message) {
    const task = slot.task;
    if (!task || !message || message.id !== task.id) {
      void this.#retire(slot, new Error('Worker returned an unexpected message.'), 'WORKER_PROTOCOL_ERROR');
      return;
    }
    if (Number.isSafeInteger(message.workerHeapUsedBytes) && message.workerHeapUsedBytes >= 0) {
      this.#workerHeapSamples++;
      this.#workerHeapLastBytes = message.workerHeapUsedBytes;
      this.#workerHeapPeakSampledBytes = Math.max(this.#workerHeapPeakSampledBytes, message.workerHeapUsedBytes);
    }
    try {
      if (message.type === 'opening-bodies') {
        if (!task.opening?.add(message)) throw new Error('Unexpected opening batch.');
        return;
      }
      if (message.type === 'result' && task.opening && !task.opening.bind(message.result?.opening))
        throw new Error('Invalid opening response.');
    } catch (error) {
      // Retire the job on a refused allocation too. The task failure path
      // preserves typed memory pressure and releases every pending batch.
      void this.#retire(slot, error, 'WORKER_PROTOCOL_ERROR');
      return;
    }
    if (message.type === 'progress') {
      const record = this.#records.get(task.id);
      if (!record || record.state !== 'running') return;
      const progress = Number.isInteger(message.progress) ? Math.max(5, Math.min(95, message.progress)) : record.progress;
      const phase = typeof message.phase === 'string' && /^[a-z-]{1,40}$/.test(message.phase) ? message.phase : 'processing';
      if (progress !== record.progress || phase !== record.phase) {
        record.progress = progress;
        record.phase = phase;
        this.#publish(record, task.onStatus);
      }
      return;
    }
    if (!['result', 'error'].includes(message.type)) {
      void this.#retire(slot, new Error('Worker returned an invalid response.'), 'WORKER_PROTOCOL_ERROR');
      return;
    }
    clearTimeout(task.timer);
    task.timer = null;
    task.opening = null;
    slot.task = null;
    if (message.type === 'result') {
      const record = this.#records.get(task.id);
      if (record) {
        record.state = 'completed';
        record.progress = 100;
        record.phase = 'complete';
        delete record.errorCode;
        this.#publish(record, task.onStatus);
      }
      if (!task.settled) { task.settled = true; task.resolve(message.result); }
    } else if (message.type === 'error') {
      const error = message.code === 'E_STORAGE_LIMIT' && message.reason === 'memory-pressure'
        ? projectCapacityError() : new Error(typeof message.message === 'string' ? message.message : 'Die Verarbeitung ist fehlgeschlagen.');
      this.#failTask(task, error, typeof message.code === 'string' ? message.code : 'JOB_FAILED');
    }
    // Drop a large completed project isolate instead of retaining a full
    // manuscript graph until a later task creates enough GC pressure.
    const projectJob = task.operation.startsWith('project-') || task.operation === 'json-stringify' || task.operation === 'json-parse';
    if (projectJob && message.workerHeapUsedBytes > getHeapStatistics().heap_size_limit / 10) {
      void this.#retire(slot);
    } else {
      slot.worker.unref();
      this.#pump();
    }
  }

  #failTask(task, error, code) {
    task.opening = null;
    if (isProjectCapacityError(error)) {
      error = projectCapacityError();
      code = error.code;
    }
    if (task.timer) clearTimeout(task.timer);
    task.timer = null;
    const record = this.#records.get(task.id);
    if (record && !terminalStates.has(record.state)) {
      record.state = 'failed';
      record.progress = Math.min(record.progress, 99);
      record.phase = code === 'JOB_TIMEOUT' ? 'timed-out' : 'failed';
      record.errorCode = code;
      this.#publish(record, task.onStatus);
    }
    if (!task.settled) {
      task.settled = true;
      const failure = error instanceof Error ? error : new Error('Die Verarbeitung ist fehlgeschlagen.');
      failure.code ||= code;
      task.reject(failure);
    }
  }

  async #retire(slot, error, code) {
    if (!slot || slot.dead) return;
    slot.dead = true;
    this.#slots.delete(slot);
    const task = slot.task;
    slot.task = null;
    if (task) this.#failTask(task, error, code);
    const worker = slot.worker;
    slot.worker = null;
    await worker?.terminate().catch(() => {});
    this.#pump();
    this.#notifyIdle();
  }

  #isIdle() {
    return this.#queue.length === 0 && [...this.#slots].every(slot => !slot.task);
  }

  #notifyIdle() {
    if (!this.#isIdle()) return;
    for (const resolve of this.#idleWaiters) resolve();
    this.#idleWaiters.clear();
  }
}

export const backendJobs = new BackendJobQueue();
