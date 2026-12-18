import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const UTILITY_PROCESS_PROTOCOL_VERSION = 1;
const PROTOCOL_VERSION = UTILITY_PROCESS_PROTOCOL_VERSION;
const DEFAULT_MAX_MESSAGE_BYTES = 2_000_000;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const OPERATION_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
const SAFE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,47}$/;
const METADATA_KEYS = new Set([
  'service',
  'engineVersion',
  'languageToolVersion',
  'languageToolBuild',
  'languageToolRevision',
  'javaVersion',
  'javaMajor',
  'javaArchitecture',
  'javaVendor',
  'languages',
  'protocol',
  'ruleBaseline',
  'dictionaryRevision',
  'fantasyLexiconRevision',
]);

const safeMessages = Object.freeze({
  UTILITY_PROCESS_CLOSED: 'The utility service is stopping.',
  UTILITY_PROCESS_UNAVAILABLE: 'The utility service is unavailable.',
  UTILITY_PROCESS_START_FAILED: 'The utility service could not start.',
  UTILITY_PROCESS_START_TIMEOUT: 'The utility service did not become ready in time.',
  UTILITY_PROCESS_CRASH: 'The utility service stopped unexpectedly.',
  UTILITY_PROCESS_PROTOCOL: 'The utility service returned an invalid response.',
  UTILITY_PROCESS_QUEUE_FULL: 'The utility service is busy.',
  UTILITY_PROCESS_TIMEOUT: 'The request took too long.',
  UTILITY_PROCESS_CANCELLED: 'The request was cancelled.',
  UTILITY_PROCESS_REQUEST_FAILED: 'The request could not be completed.',
  UTILITY_PROCESS_RESTART_LIMIT: 'The utility service stopped repeatedly.',
  LANGUAGE_CHECK_FAILED: 'The language check failed.',
  LANGUAGE_REQUEST_FAILED: 'The language request failed.',
  CONFIGURATION_CHANGED: 'The language configuration changed; run the check again.',
  STALE_NAME_INDEX: 'The language name index changed; run the check again.',
  INVALID_NAME_INDEX: 'The language name index request was invalid.',
});
const SAFE_ERROR_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;

export class UtilityProcessError extends Error {
  constructor(code, message, { causeName } = {}) {
    const safeCode = SAFE_CODE_PATTERN.test(code) ? code : 'UTILITY_PROCESS_UNAVAILABLE';
    const safeCauseName = typeof causeName === 'string' && SAFE_ERROR_NAME_PATTERN.test(causeName) ? causeName : null;
    const baseMessage = safeMessages[safeCode] || safeMessages.UTILITY_PROCESS_REQUEST_FAILED;
    const detail = `${safeCode}${safeCauseName ? `; ${safeCauseName}` : ''}`;
    super(message ?? `${baseMessage} [${detail}]`);
    this.name = 'UtilityProcessError';
    this.code = safeCode;
    if (safeCauseName) {
      this.causeName = safeCauseName;
      this.cause = Object.freeze({ name: safeCauseName });
    }
    this.statusCode =
      this.code === 'UTILITY_PROCESS_TIMEOUT'
        ? 408
        : this.code === 'UTILITY_PROCESS_QUEUE_FULL'
          ? 503
          : this.code === 'UTILITY_PROCESS_CANCELLED'
            ? 499
            : 503;
  }
}

function assertBoundedInteger(value, name, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} must be between ${min} and ${max}`);
  }
}

function cloneJson(value, maxBytes) {
  let nodes = 0;
  const visit = (item, depth) => {
    if (++nodes > 100_000 || depth > 40) throw new TypeError('Message is too complex');
    if (item === null || typeof item === 'boolean') return item;
    if (typeof item === 'string') {
      if (item.length > maxBytes) throw new TypeError('Message string is too large');
      return item;
    }
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) throw new TypeError('Message contains a non-finite number');
      return item;
    }
    if (typeof item !== 'object') throw new TypeError('Message must contain JSON data only');
    if (Array.isArray(item)) {
      const keys = Reflect.ownKeys(item);
      if (keys.some((key) => key !== 'length' && (typeof key !== 'string' || !/^\d+$/.test(key)))) {
        throw new TypeError('Message array has unsupported properties');
      }
      const result = [];
      for (let index = 0; index < item.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(item, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, 'value'))
          throw new TypeError('Message array must be dense JSON data');
        result.push(visit(descriptor.value, depth + 1));
      }
      return result;
    }
    const prototype = Object.getPrototypeOf(item);
    if (prototype !== Object.prototype && prototype !== null)
      throw new TypeError('Message must contain plain JSON objects');
    if (Reflect.ownKeys(item).some((key) => typeof key !== 'string'))
      throw new TypeError('Message contains unsupported keys');
    const result = Object.create(null);
    for (const key of Object.keys(item)) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, 'value')) {
        throw new TypeError('Message must not contain getters or hidden values');
      }
      result[key] = visit(descriptor.value, depth + 1);
    }
    return result;
  };

  let copy;
  try {
    copy = visit(value, 0);
  } catch (error) {
    throw new UtilityProcessError('UTILITY_PROCESS_PROTOCOL', safeMessages.UTILITY_PROCESS_PROTOCOL);
  }
  let serialized;
  try {
    serialized = JSON.stringify(copy);
  } catch {
    throw new UtilityProcessError('UTILITY_PROCESS_PROTOCOL');
  }
  if (Buffer.byteLength(serialized, 'utf8') > maxBytes) throw new UtilityProcessError('UTILITY_PROCESS_PROTOCOL');
  return JSON.parse(serialized);
}

function safeMetadata(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return Object.freeze({});
  const metadata = {};
  for (const key of METADATA_KEYS) {
    const item = value[key];
    if (typeof item === 'string' && item.length <= 160) metadata[key] = item;
    else if (['protocol', 'javaMajor'].includes(key) && Number.isSafeInteger(item)) metadata[key] = item;
    else if (
      key === 'languages' &&
      Array.isArray(item) &&
      item.length <= 16 &&
      item.every((language) => typeof language === 'string' && language.length <= 16)
    ) {
      metadata[key] = [...item];
    }
  }
  return Object.freeze(metadata);
}

function canonicalEntryPoint(value) {
  const candidate = value instanceof URL ? fileURLToPath(value) : value;
  if (typeof candidate !== 'string' || !candidate || candidate.includes('\0') || !path.isAbsolute(candidate)) {
    throw new TypeError('entryPoint must be an absolute file path');
  }
  return path.normalize(candidate);
}

/**
 * Supervises one Electron Utility Process using JSON-only request messages.
 * Construct it in Electron main after app.ready and inject electron.utilityProcess.
 */
export class UtilityProcessManager {
  #utilityProcess;
  #entryPoint;
  #args;
  #serviceName;
  #env;
  #maxQueued;
  #maxInFlight;
  #maxMessageBytes;
  #startupTimeoutMs;
  #defaultTimeoutMs;
  #stopGraceMs;
  #forceGraceMs;
  #restartPolicy;
  #listeners = new Set();
  #queue = [];
  #active = new Map();
  #childRecord = null;
  #startPromise = null;
  #restartResolve = null;
  #restartReject = null;
  #restartTimer = null;
  #restartCount = 0;
  #restartTimes = [];
  #state = 'stopped';
  #metadata = Object.freeze({});
  #closed = false;
  #stopPromise = null;

  constructor({
    utilityProcess,
    entryPoint,
    args = [],
    serviceName = 'Draftbound Utility Service',
    env,
    maxQueued = 16,
    maxInFlight = 4,
    maxMessageBytes = DEFAULT_MAX_MESSAGE_BYTES,
    startupTimeoutMs = 15_000,
    defaultTimeoutMs = 60_000,
    stopGraceMs = 2_000,
    forceGraceMs = 1_000,
    restartPolicy = {},
  } = {}) {
    if (!utilityProcess || typeof utilityProcess.fork !== 'function')
      throw new TypeError('utilityProcess.fork is required');
    this.#utilityProcess = utilityProcess;
    this.#entryPoint = canonicalEntryPoint(entryPoint);
    if (
      !Array.isArray(args) ||
      args.some((value) => typeof value !== 'string' || value.includes('\0') || value.length > 4096)
    ) {
      throw new TypeError('args must be bounded strings');
    }
    if (typeof serviceName !== 'string' || !serviceName.trim() || serviceName.length > 80)
      throw new TypeError('serviceName is invalid');
    if (
      env !== undefined &&
      (!env ||
        typeof env !== 'object' ||
        Array.isArray(env) ||
        Object.entries(env).some(
          ([key, value]) =>
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ||
            typeof value !== 'string' ||
            value.includes('\0') ||
            value.length > 32_768
        ))
    ) {
      throw new TypeError('env must contain bounded environment strings');
    }
    assertBoundedInteger(maxQueued, 'maxQueued', 0, 128);
    assertBoundedInteger(maxInFlight, 'maxInFlight', 1, 32);
    assertBoundedInteger(maxMessageBytes, 'maxMessageBytes', 1024, 16_000_000);
    assertBoundedInteger(startupTimeoutMs, 'startupTimeoutMs', 1, 120_000);
    assertBoundedInteger(defaultTimeoutMs, 'defaultTimeoutMs', 1, 3_600_000);
    assertBoundedInteger(stopGraceMs, 'stopGraceMs', 1, 60_000);
    assertBoundedInteger(forceGraceMs, 'forceGraceMs', 1, 30_000);
    const { maxRestarts = 3, windowMs = 60_000, baseDelayMs = 250, maxDelayMs = 4_000 } = restartPolicy;
    assertBoundedInteger(maxRestarts, 'maxRestarts', 0, 20);
    assertBoundedInteger(windowMs, 'windowMs', 1000, 3_600_000);
    assertBoundedInteger(baseDelayMs, 'baseDelayMs', 0, 60_000);
    assertBoundedInteger(maxDelayMs, 'maxDelayMs', baseDelayMs, 120_000);
    this.#args = [...args];
    this.#serviceName = serviceName;
    this.#env = env ? { ...env } : undefined;
    this.#maxQueued = maxQueued;
    this.#maxInFlight = maxInFlight;
    this.#maxMessageBytes = maxMessageBytes;
    this.#startupTimeoutMs = startupTimeoutMs;
    this.#defaultTimeoutMs = defaultTimeoutMs;
    this.#stopGraceMs = stopGraceMs;
    this.#forceGraceMs = forceGraceMs;
    this.#restartPolicy = { maxRestarts, windowMs, baseDelayMs, maxDelayMs };
  }

  get status() {
    return Object.freeze({
      service: this.#serviceName,
      state: this.#state,
      ready: this.#state === 'ready',
      activeRequests: this.#active.size,
      queuedRequests: this.#queue.length,
      restartCount: this.#restartCount,
      metadata: this.#metadata,
      closed: this.#closed,
    });
  }

  getStatus() {
    return this.status;
  }

  subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async start() {
    if (this.#closed) throw new UtilityProcessError('UTILITY_PROCESS_CLOSED');
    if (this.#stopPromise) {
      await this.#stopPromise;
      if (this.#closed) throw new UtilityProcessError('UTILITY_PROCESS_CLOSED');
      return this.start();
    }
    if (this.#state === 'ready') return this.#metadata;
    if (this.#startPromise) return this.#startPromise;
    if (this.#state === 'failed') {
      this.#pruneRestartTimes();
      if (this.#restartTimes.length >= this.#restartPolicy.maxRestarts)
        throw new UtilityProcessError('UTILITY_PROCESS_RESTART_LIMIT');
    }
    const startPromise = this.#launch(false);
    this.#startPromise = startPromise;
    try {
      return await startPromise;
    } finally {
      if (this.#startPromise === startPromise) this.#startPromise = null;
    }
  }

  request(operation, payload, { id = randomUUID(), signal, timeoutMs = this.#defaultTimeoutMs, onProgress } = {}) {
    if (this.#closed) return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_CLOSED'));
    if (typeof operation !== 'string' || !OPERATION_PATTERN.test(operation))
      return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_PROTOCOL'));
    if (typeof id !== 'string' || !REQUEST_ID_PATTERN.test(id))
      return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_PROTOCOL'));
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 3_600_000)
      return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_PROTOCOL'));
    if (onProgress !== undefined && typeof onProgress !== 'function')
      return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_PROTOCOL'));
    if (
      signal &&
      (typeof signal.aborted !== 'boolean' ||
        typeof signal.addEventListener !== 'function' ||
        typeof signal.removeEventListener !== 'function')
    )
      return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_PROTOCOL'));
    if (signal?.aborted) return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_CANCELLED'));
    if (this.#active.has(id) || this.#queue.some((request) => request.id === id))
      return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_PROTOCOL'));
    const canDispatchImmediately = this.#state === 'ready' && this.#active.size < this.#maxInFlight;
    if (this.#queue.length >= this.#maxQueued && !canDispatchImmediately)
      return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_QUEUE_FULL'));

    let clonedPayload;
    try {
      clonedPayload = cloneJson(payload, this.#maxMessageBytes);
    } catch {
      return Promise.reject(new UtilityProcessError('UTILITY_PROCESS_PROTOCOL'));
    }
    const record = {
      id,
      operation,
      payload: clonedPayload,
      resolve: null,
      reject: null,
      onProgress,
      signal,
      timer: null,
      abortListener: null,
      settled: false,
    };
    const promise = new Promise((resolve, reject) => {
      record.resolve = resolve;
      record.reject = reject;
    });
    record.timer = setTimeout(() => this.#expireRequest(record), timeoutMs);
    if (typeof record.timer.unref === 'function') record.timer.unref();
    if (signal) {
      record.abortListener = () => this.cancel(id);
      signal.addEventListener('abort', record.abortListener, { once: true });
    }
    this.#queue.push(record);
    void this.start().catch((error) => this.#failQueued(error));
    this.#pump();
    return promise;
  }

  cancel(id) {
    const queuedIndex = this.#queue.findIndex((request) => request.id === id);
    if (queuedIndex >= 0) {
      const [record] = this.#queue.splice(queuedIndex, 1);
      this.#settle(record, false, new UtilityProcessError('UTILITY_PROCESS_CANCELLED'));
      this.#publish();
      return true;
    }
    const record = this.#active.get(id);
    if (!record) return false;
    try {
      this.#childRecord?.child.postMessage({ protocol: PROTOCOL_VERSION, type: 'cancel', id });
    } catch {
      /* The process exit path will settle it if the send failed. */
    }
    this.#active.delete(id);
    this.#settle(record, false, new UtilityProcessError('UTILITY_PROCESS_CANCELLED'));
    this.#pump();
    this.#publish();
    return true;
  }

  async stop({ graceMs = this.#stopGraceMs, forceGraceMs = this.#forceGraceMs } = {}) {
    assertBoundedInteger(graceMs, 'graceMs', 1, 60_000);
    assertBoundedInteger(forceGraceMs, 'forceGraceMs', 1, 30_000);
    if (this.#stopPromise) return this.#stopPromise;
    this.#cancelScheduledRestart(new UtilityProcessError('UTILITY_PROCESS_CLOSED'));
    this.#failAll(new UtilityProcessError('UTILITY_PROCESS_CLOSED'));
    this.#stopPromise = this.#stopChild(graceMs, forceGraceMs).finally(() => {
      this.#stopPromise = null;
      if (!this.#closed) this.#setState(this.#childRecord ? 'failed' : 'stopped');
    });
    return this.#stopPromise;
  }

  async shutdown(options) {
    if (this.#closed) return this.status;
    this.#closed = true;
    this.#cancelScheduledRestart(new UtilityProcessError('UTILITY_PROCESS_CLOSED'));
    this.#failAll(new UtilityProcessError('UTILITY_PROCESS_CLOSED'));
    await this.#stopChild(options?.graceMs ?? this.#stopGraceMs, options?.forceGraceMs ?? this.#forceGraceMs);
    this.#setState('closed');
    return this.status;
  }

  async #launch(isRestart) {
    if (this.#closed) throw new UtilityProcessError('UTILITY_PROCESS_CLOSED');
    this.#setState(isRestart ? 'restarting' : 'starting');
    let child;
    try {
      child = this.#utilityProcess.fork(this.#entryPoint, [...this.#args], {
        serviceName: this.#serviceName,
        stdio: 'ignore',
        execArgv: [],
        ...(this.#env ? { env: { ...this.#env } } : {}),
      });
      if (
        !child ||
        typeof child.on !== 'function' ||
        typeof child.postMessage !== 'function' ||
        typeof child.kill !== 'function'
      ) {
        throw new TypeError('Utility process module returned an invalid process handle');
      }
    } catch {
      this.#recordRestartFailure();
      this.#setState('failed');
      throw new UtilityProcessError('UTILITY_PROCESS_START_FAILED');
    }

    let resolveExit;
    const exitPromise = new Promise((resolve) => {
      resolveExit = resolve;
    });
    const record = {
      child,
      exitPromise,
      resolveExit,
      exited: false,
      intentional: false,
      startupTimer: null,
      message: null,
      exit: null,
      error: null,
    };
    this.#childRecord = record;
    record.message = (message) => this.#onMessage(record, message);
    record.exit = (code) => this.#onExit(record, code);
    record.error = () => this.#onProcessError(record);
    child.on('message', record.message);
    child.on('exit', record.exit);
    child.on('error', record.error);
    const readyPromise = new Promise((resolve, reject) => {
      record.readyResolve = resolve;
      record.readyReject = reject;
      record.startupTimer = setTimeout(() => {
        if (this.#childRecord !== record || this.#state === 'ready') return;
        record.readyReject(new UtilityProcessError('UTILITY_PROCESS_START_TIMEOUT'));
        this.#beginUnexpectedStop(record, 'UTILITY_PROCESS_START_TIMEOUT');
      }, this.#startupTimeoutMs);
      if (typeof record.startupTimer.unref === 'function') record.startupTimer.unref();
    });
    this.#publish();
    try {
      const metadata = await readyPromise;
      clearTimeout(record.startupTimer);
      record.startupTimer = null;
      if (this.#childRecord !== record || record.exited) throw new UtilityProcessError('UTILITY_PROCESS_CRASH');
      this.#metadata = metadata;
      this.#setState('ready');
      this.#pump();
      return metadata;
    } catch (error) {
      clearTimeout(record.startupTimer);
      record.startupTimer = null;
      if (!record.exited && this.#childRecord === record) await this.#stopRecord(record, 100, this.#forceGraceMs);
      this.#failQueued(error);
      throw error instanceof UtilityProcessError ? error : new UtilityProcessError('UTILITY_PROCESS_START_FAILED');
    }
  }

  #onMessage(record, rawMessage) {
    if (record !== this.#childRecord || record.exited) return;
    let message;
    try {
      message = cloneJson(rawMessage, this.#maxMessageBytes);
    } catch {
      this.#protocolFailure(record);
      return;
    }
    if (
      !message ||
      typeof message !== 'object' ||
      message.protocol !== PROTOCOL_VERSION ||
      typeof message.type !== 'string'
    ) {
      this.#protocolFailure(record);
      return;
    }
    if (message.type === 'ready') {
      if (this.#state !== 'starting' && this.#state !== 'restarting') {
        this.#protocolFailure(record);
        return;
      }
      const metadata = safeMetadata(message.metadata);
      if (metadata.protocol !== undefined && metadata.protocol !== PROTOCOL_VERSION) {
        this.#protocolFailure(record);
        return;
      }
      record.readyResolve(metadata);
      return;
    }
    if (message.type === 'stopped' && record.intentional) return;
    if (this.#state !== 'ready') {
      this.#protocolFailure(record);
      return;
    }
    if (message.type === 'progress') {
      const request = this.#active.get(message.id);
      if (!request) return;
      const progress = Number.isInteger(message.progress) ? Math.max(0, Math.min(100, message.progress)) : null;
      const phase =
        typeof message.phase === 'string' && /^[a-z0-9-]{1,40}$/.test(message.phase) ? message.phase : 'processing';
      if (progress === null) {
        this.#protocolFailure(record);
        return;
      }
      try {
        request.onProgress?.(Object.freeze({ id: request.id, progress, phase }));
      } catch {
        /* Isolate consumer callbacks. */
      }
      return;
    }
    if (message.type !== 'result' && message.type !== 'error') {
      this.#protocolFailure(record);
      return;
    }
    if (typeof message.id !== 'string' || !REQUEST_ID_PATTERN.test(message.id)) {
      this.#protocolFailure(record);
      return;
    }
    const request = this.#active.get(message.id);
    if (!request) return;
    if (message.type === 'result') {
      let result;
      try {
        result = cloneJson(message.result, this.#maxMessageBytes);
      } catch {
        this.#protocolFailure(record);
        return;
      }
      this.#active.delete(message.id);
      this.#settle(request, true, result);
    } else {
      const code =
        typeof message.code === 'string' && SAFE_CODE_PATTERN.test(message.code)
          ? message.code
          : 'UTILITY_PROCESS_REQUEST_FAILED';
      const causeName =
        typeof message.causeName === 'string' && SAFE_ERROR_NAME_PATTERN.test(message.causeName)
          ? message.causeName
          : undefined;
      this.#active.delete(message.id);
      this.#settle(request, false, new UtilityProcessError(code, undefined, { causeName }));
    }
    this.#pump();
    this.#publish();
  }

  #protocolFailure(record) {
    this.#beginUnexpectedStop(record, 'UTILITY_PROCESS_PROTOCOL');
  }

  #onProcessError(record) {
    this.#beginUnexpectedStop(record, 'UTILITY_PROCESS_CRASH');
  }

  #onExit(record) {
    if (record.exited) return;
    record.exited = true;
    clearTimeout(record.startupTimer);
    record.resolveExit?.();
    if (record.readyReject && this.#state !== 'ready')
      record.readyReject(new UtilityProcessError('UTILITY_PROCESS_CRASH'));
    if (record === this.#childRecord) this.#childRecord = null;
    if (!record.intentional && !this.#closed) this.#beginUnexpectedStop(record, 'UTILITY_PROCESS_CRASH');
    else if (record.intentional && !this.#closed) this.#setState('stopped');
    this.#publish();
  }

  #beginUnexpectedStop(record, code) {
    if (!record || record.intentional || record.failureHandled) return;
    record.failureHandled = true;
    clearTimeout(record.startupTimer);
    record.startupTimer = null;
    if (record.readyReject && this.#state !== 'ready') record.readyReject(new UtilityProcessError(code));
    if (record === this.#childRecord) this.#childRecord = null;
    for (const request of this.#active.values())
      this.#settle(
        request,
        false,
        new UtilityProcessError(code === 'UTILITY_PROCESS_PROTOCOL' ? code : 'UTILITY_PROCESS_CRASH')
      );
    this.#active.clear();
    try {
      record.child.kill();
    } catch {
      /* Only the exact owned utility process is targeted. */
    }
    if (this.#closed) return;
    const allowed = this.#recordRestartFailure();
    if (!allowed) {
      this.#setState('failed');
      this.#failQueued(new UtilityProcessError('UTILITY_PROCESS_RESTART_LIMIT'));
      return;
    }
    this.#setState('restarting');
    const delay = Math.min(
      this.#restartPolicy.maxDelayMs,
      this.#restartPolicy.baseDelayMs * 2 ** Math.max(0, this.#restartTimes.length - 1)
    );
    clearTimeout(this.#restartTimer);
    let resolveRestart;
    let rejectRestart;
    const restartPromise = new Promise((resolve, reject) => {
      resolveRestart = resolve;
      rejectRestart = reject;
      this.#restartResolve = resolve;
      this.#restartReject = reject;
    });
    this.#startPromise = restartPromise;
    restartPromise.catch(() => {});
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = null;
      this.#restartResolve = null;
      this.#restartReject = null;
      if (this.#closed) {
        rejectRestart(new UtilityProcessError('UTILITY_PROCESS_CLOSED'));
        if (this.#startPromise === restartPromise) this.#startPromise = null;
        return;
      }
      this.#launch(true)
        .then(resolveRestart, rejectRestart)
        .finally(() => {
          if (this.#startPromise === restartPromise) this.#startPromise = null;
        });
    }, delay);
    if (typeof this.#restartTimer.unref === 'function') this.#restartTimer.unref();
    this.#publish();
  }

  #recordRestartFailure() {
    const now = Date.now();
    this.#pruneRestartTimes(now);
    this.#restartTimes.push(now);
    this.#restartCount++;
    return this.#restartTimes.length <= this.#restartPolicy.maxRestarts;
  }

  #cancelScheduledRestart(error) {
    clearTimeout(this.#restartTimer);
    this.#restartTimer = null;
    const reject = this.#restartReject;
    this.#restartResolve = null;
    this.#restartReject = null;
    if (reject) reject(error);
    if (this.#startPromise && this.#state === 'restarting') this.#startPromise = null;
  }

  #pruneRestartTimes(now = Date.now()) {
    this.#restartTimes = this.#restartTimes.filter((time) => now - time <= this.#restartPolicy.windowMs);
  }

  #pump() {
    if (this.#state !== 'ready' || !this.#childRecord || this.#closed) return;
    while (this.#queue.length && this.#active.size < this.#maxInFlight) {
      const request = this.#queue.shift();
      if (request.settled) continue;
      this.#active.set(request.id, request);
      const message = {
        protocol: PROTOCOL_VERSION,
        type: 'request',
        id: request.id,
        operation: request.operation,
        payload: request.payload,
      };
      try {
        const bounded = cloneJson(message, this.#maxMessageBytes);
        this.#childRecord.child.postMessage(bounded);
      } catch {
        this.#active.delete(request.id);
        this.#settle(request, false, new UtilityProcessError('UTILITY_PROCESS_PROTOCOL'));
        this.#beginUnexpectedStop(this.#childRecord, 'UTILITY_PROCESS_PROTOCOL');
        return;
      }
    }
    this.#publish();
  }

  #expireRequest(request) {
    const queuedIndex = this.#queue.indexOf(request);
    if (queuedIndex >= 0) this.#queue.splice(queuedIndex, 1);
    if (this.#active.has(request.id)) {
      this.#active.delete(request.id);
      try {
        this.#childRecord?.child.postMessage({ protocol: PROTOCOL_VERSION, type: 'cancel', id: request.id });
      } catch {
        /* Failure will be reflected if the utility exits. */
      }
    }
    this.#settle(request, false, new UtilityProcessError('UTILITY_PROCESS_TIMEOUT'));
    this.#pump();
  }

  #settle(request, success, value) {
    if (!request || request.settled) return;
    request.settled = true;
    clearTimeout(request.timer);
    request.timer = null;
    if (request.abortListener) request.signal?.removeEventListener('abort', request.abortListener);
    if (success) request.resolve(value);
    else
      request.reject(
        value instanceof UtilityProcessError ? value : new UtilityProcessError('UTILITY_PROCESS_REQUEST_FAILED')
      );
  }

  #failQueued(error) {
    for (const request of this.#queue.splice(0)) this.#settle(request, false, error);
    this.#publish();
  }

  #failAll(error) {
    this.#failQueued(error);
    for (const request of this.#active.values()) this.#settle(request, false, error);
    this.#active.clear();
    this.#publish();
  }

  async #stopChild(graceMs, forceGraceMs) {
    const record = this.#childRecord;
    if (!record || record.exited) {
      this.#childRecord = null;
      return;
    }
    return this.#stopRecord(record, graceMs, forceGraceMs);
  }

  async #stopRecord(record, graceMs, forceGraceMs) {
    if (record.exited) return;
    record.intentional = true;
    this.#setState('stopping');
    try {
      record.child.postMessage({ protocol: PROTOCOL_VERSION, type: 'shutdown' });
    } catch {
      /* Fall through to bounded termination. */
    }
    const graceful = await Promise.race([record.exitPromise.then(() => true), delay(graceMs)]);
    if (!graceful && !record.exited) {
      try {
        record.child.kill();
      } catch {
        /* Only this exact owned utility process is targeted. */
      }
      await Promise.race([record.exitPromise, delay(forceGraceMs)]);
    }
    if (record === this.#childRecord && record.exited) this.#childRecord = null;
    if (!record.exited) this.#setState('failed');
  }

  #setState(state) {
    if (this.#state === state) return;
    this.#state = state;
    this.#publish();
  }

  #publish() {
    const status = this.status;
    for (const listener of this.#listeners) {
      try {
        listener(status);
      } catch {
        /* Status observers must not affect process lifecycle. */
      }
    }
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
