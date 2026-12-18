// Browser-mode checks reuse the same language utility as Electron, in an owned
// Node worker so a synchronous dictionary/grammar pass never blocks HTTP work.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { normalizeLanguageSettings } from '../language-project.mjs';
import { STYLE_PIECE_MAX_UNITS, normalizeStyleSession } from '../language-engine/style-session.mjs';
import { sanitizeStyleIssueTransport } from './style-transport-bounds.mjs';
import { validateContextRequest } from '../language-engine/context/request.mjs';
import { istQuellidentitaet } from '../language-engine/context/contract.mjs';

const LANGUAGES = new Set(['de-AT', 'de-DE', 'de-CH', 'en', 'en-US']);
const SAFE_REQUEST_ID = /^[A-Za-z0-9:_-]{1,100}$/;
const MAX_BATCHES = 4;
const MAX_JOBS = 12;
const MAX_TEXT_UNITS = 11_000;
const MAX_STYLE_TEXT_UNITS = STYLE_PIECE_MAX_UNITS; // checkScope 'style' only: one style piece of an F7 scene (style-session.mjs)
const CHECK_SCOPES = ['inline', 'review', 'style'];
const MAX_ISSUES_PER_JOB = 100;
const MAX_STYLE_ISSUES_PER_JOB = 2_000;
const safeError = (message, code, statusCode) => Object.assign(new Error(message), { code, statusCode });

function abortError() {
  return safeError('The language check was cancelled.', 'BROWSER_LANGUAGE_CANCELLED', 499);
}
function normalizeJob(job, projectId, maxTextUnits = MAX_TEXT_UNITS) {
  if (
    !job ||
    typeof job !== 'object' ||
    Array.isArray(job) ||
    !SAFE_REQUEST_ID.test(job.id ?? '') ||
    typeof job.sceneId !== 'string' ||
    !job.sceneId ||
    job.sceneId.length > 200 ||
    typeof job.text !== 'string' ||
    job.text.length > maxTextUnits ||
    !Number.isSafeInteger(job.offset) ||
    job.offset < 0 ||
    !Number.isSafeInteger(job.coreStart) ||
    job.coreStart < 0 ||
    job.coreStart > job.text.length ||
    !Number.isSafeInteger(job.coreEnd) ||
    job.coreEnd < job.coreStart ||
    job.coreEnd > job.text.length
  ) {
    throw safeError('Invalid browser language job.', 'INVALID_LANGUAGE_JOB', 400);
  }
  return {
    id: job.id,
    sceneId: job.sceneId,
    text: job.text,
    offset: job.offset,
    coreStart: job.coreStart,
    coreEnd: job.coreEnd,
    projectId,
  };
}

function publicIssues(value, { textUnits = MAX_TEXT_UNITS, maxIssues = MAX_ISSUES_PER_JOB } = {}) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, maxIssues).flatMap((issue) => {
    if (
      !issue ||
      typeof issue !== 'object' ||
      !Number.isSafeInteger(issue.startOffset) ||
      !Number.isSafeInteger(issue.endOffset) ||
      issue.startOffset < 0 ||
      issue.endOffset <= issue.startOffset ||
      issue.endOffset > textUnits
    )
      return [];
    const result = {
      ruleId: typeof issue.ruleId === 'string' ? issue.ruleId.slice(0, 200) : 'LANGUAGE',
      category: typeof issue.category === 'string' ? issue.category.slice(0, 40) : '',
      severity: typeof issue.severity === 'string' ? issue.severity.slice(0, 40) : '',
      provider: typeof issue.provider === 'string' ? issue.provider.slice(0, 40) : '',
      message: String(issue.message ?? issue.title ?? '').slice(0, 1_000),
      startOffset: issue.startOffset,
      endOffset: issue.endOffset,
      expected: typeof issue.expected === 'string' ? issue.expected.slice(0, 2_000) : '',
    };
    const replacements = [
      ...new Set(
        (Array.isArray(issue.replacements) ? issue.replacements : [])
          .map((row) => (typeof row === 'string' ? row : row?.value))
          .filter((row) => typeof row === 'string' && row.length > 0 && row.length <= 500 && row !== result.expected)
      ),
    ].slice(0, 8);
    if (replacements.length) result.replacements = replacements;
    const alternatives = [
      ...new Set(
        (Array.isArray(issue.alternatives) ? issue.alternatives : []).filter(
          (row) => typeof row === 'string' && row.length > 0 && row.length <= 100
        )
      ),
    ].slice(0, 4);
    if (alternatives.length) result.alternatives = alternatives;
    return [result];
  });
}

function publicProviderStatus(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const output = {};
  for (const [key, entry] of Object.entries(value).slice(0, 32)) {
    if (key === 'orthosGrammarEingeschraenkt') {
      if (entry === true) output[key] = true;
      continue;
    }
    if (key === 'orthosGrammarMissing') {
      const count = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry.count : undefined;
      if (Number.isSafeInteger(count) && count > 0 && count <= 1000000) output[key] = { count };
      continue;
    }
    if (key === 'hunspellVorschlaegeEingeschraenkt') {
      if (Number.isSafeInteger(entry) && entry > 0 && entry <= 1000000) output[key] = entry;
      continue;
    }
    if (key === 'skippedLongWords') {
      // W6-Stressfix F3: aggregated count of overlong words, a bounded integer and no provider status
      if (Number.isSafeInteger(entry) && entry > 0 && entry <= 1000000) output[key] = entry;
      continue;
    }
    if (/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(key) && typeof entry === 'string' && entry.length <= 80) output[key] = entry;
  }
  return output;
}

export function createBrowserLanguageHost({
  sourceRoot,
  workerFactory,
  readyTimeoutMs = 15_000,
  requestTimeoutMs = 60_000,
} = {}) {
  if (typeof sourceRoot !== 'string' || !path.isAbsolute(sourceRoot))
    throw new TypeError('An absolute browser language source root is required.');
  // The worker needs no start configuration: grammar comes from the in-process Orthos core.
  const workerConfig = {};
  let worker, ready, startupTimer, stoppedResolver, startupReject;
  let stopping = false,
    closed = false,
    queuedBatches = 0,
    configuredSignature = '';
  // PG-3 (G-4): Konfigurationseigentümer des Workers aus der letzten Konfiguration (configurationRevision, utilityIncarnation).
  let configuredOwner = null;
  const pending = new Map(),
    batchControllers = new Set();
  let serial = Promise.resolve();

  function fail(error) {
    if (closed || stopping) return;
    const failure = error instanceof Error ? error : new Error('Browser language worker stopped.');
    clearTimeout(startupTimer);
    startupTimer = undefined;
    startupReject?.(failure);
    startupReject = undefined;
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      entry.signal?.removeEventListener('abort', entry.abort);
      pending.delete(id);
      entry.reject(failure);
    }
    worker = undefined;
    ready = undefined;
    configuredSignature = '';
    configuredOwner = null;
  }

  function onMessage(message) {
    if (!message || message.protocol !== 1) return;
    if (message.type === 'ready') {
      clearTimeout(startupTimer);
      startupTimer = undefined;
      startupReject = undefined;
      return;
    }
    if (message.type === 'stopped') {
      stoppedResolver?.();
      stoppedResolver = undefined;
      return;
    }
    if (!['result', 'error'].includes(message.type) || typeof message.id !== 'string') return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    entry.signal?.removeEventListener('abort', entry.abort);
    if (message.type === 'result') entry.resolve(message.result);
    else
      entry.reject(
        safeError(
          'The language engine could not complete the check.',
          /^[A-Z][A-Z0-9_]{0,47}$/.test(message.code ?? '') ? message.code : 'LANGUAGE_CHECK_FAILED',
          503
        )
      );
  }

  function ensureReady() {
    if (closed)
      return Promise.reject(safeError('The browser language service is closed.', 'BROWSER_LANGUAGE_CLOSED', 503));
    if (ready) return ready;
    const current = workerFactory
      ? workerFactory(workerConfig)
      : new Worker(new URL('./language-utility.mjs', import.meta.url), {
          type: 'module',
          workerData: { config: workerConfig },
          resourceLimits: { maxOldGenerationSizeMb: 1024, maxYoungGenerationSizeMb: 128, stackSizeMb: 8 },
        });
    worker = current;
    ready = new Promise((resolve, reject) => {
      let settled = false;
      startupReject = (error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };
      const onReady = (message) => {
        if (message?.protocol === 1 && message.type === 'ready' && !settled) {
          settled = true;
          clearTimeout(startupTimer);
          startupTimer = undefined;
          startupReject = undefined;
          resolve();
        } else onMessage(message);
      };
      if (typeof current.on !== 'function')
        throw new TypeError('Browser language worker must expose Node Worker events.');
      current.on('message', onReady);
      current.on('error', (error) => fail(error));
      current.on('exit', (code) => {
        if (!stopping && !closed) fail(new Error(`Browser language worker exited (${code}).`));
      });
      startupTimer = setTimeout(() => {
        const error = safeError(
          'The browser language worker did not become ready.',
          'BROWSER_LANGUAGE_START_TIMEOUT',
          503
        );
        startupReject?.(error);
        startupReject = undefined;
        void current.terminate?.();
        fail(error);
      }, readyTimeoutMs);
      startupTimer.unref?.();
    }).catch((error) => {
      if (worker === current) {
        worker = undefined;
        ready = undefined;
      }
      throw error;
    });
    return ready;
  }

  async function request(operation, payload, { signal, timeoutMs = requestTimeoutMs } = {}) {
    await ensureReady();
    if (signal?.aborted) throw abortError();
    const current = worker;
    if (!current) throw safeError('The browser language worker is unavailable.', 'BROWSER_LANGUAGE_UNAVAILABLE', 503);
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const finishError = (error) => {
        const entry = pending.get(id);
        if (!entry) return;
        pending.delete(id);
        clearTimeout(entry.timer);
        entry.signal?.removeEventListener('abort', entry.abort);
        reject(error);
      };
      const abort = () => {
        try {
          current.postMessage({ protocol: 1, type: 'cancel', id });
        } catch {}
        finishError(abortError());
      };
      const timer = setTimeout(() => {
        try {
          current.postMessage({ protocol: 1, type: 'cancel', id });
        } catch {}
        finishError(safeError('The language check timed out.', 'BROWSER_LANGUAGE_TIMEOUT', 408));
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer, signal, abort });
      signal?.addEventListener('abort', abort, { once: true });
      try {
        current.postMessage({ protocol: 1, type: 'request', id, operation, payload });
      } catch (error) {
        finishError(error);
      }
    });
  }

  async function executeBatch(input) {
    if (closed) throw safeError('The browser language service is closed.', 'BROWSER_LANGUAGE_CLOSED', 503);
    if (input?.signal?.aborted) throw abortError();
    const { configurationId, projectId, language, projectRevision } = input ?? {};
    const checkScope = input?.checkScope;
    if (checkScope !== undefined && !CHECK_SCOPES.includes(checkScope))
      throw safeError('Invalid browser language batch.', 'INVALID_LANGUAGE_BATCH', 400);
    const maxTextUnits = checkScope === 'style' ? MAX_STYLE_TEXT_UNITS : MAX_TEXT_UNITS;
    // W6-Nacharbeit-3: a style piece may carry styleSession { id, index, count, totalUnits }; the worker collects the pieces
    // of one scene and evaluates the whole scene once. Pending pieces return an empty row with pending: true.
    let styleSession;
    try {
      styleSession = normalizeStyleSession(input?.styleSession);
    } catch {
      throw safeError('Invalid browser language batch.', 'INVALID_LANGUAGE_BATCH', 400);
    }
    if (styleSession && checkScope !== 'style')
      throw safeError('Invalid browser language batch.', 'INVALID_LANGUAGE_BATCH', 400);
    if (
      typeof configurationId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(configurationId) ||
      typeof projectId !== 'string' ||
      !projectId ||
      projectId.length > 200 ||
      !LANGUAGES.has(language) ||
      !Number.isSafeInteger(projectRevision) ||
      projectRevision < 0 ||
      !Array.isArray(input.jobs) ||
      input.jobs.length < 1 ||
      input.jobs.length > MAX_JOBS
    ) {
      throw safeError('Invalid browser language batch.', 'INVALID_LANGUAGE_BATCH', 400);
    }
    const jobs = input.jobs.map((job) => normalizeJob(job, projectId, maxTextUnits));
    if (
      new Set(jobs.map((job) => job.id)).size !== jobs.length ||
      new Set(jobs.map((job) => job.sceneId)).size !== 1 ||
      (checkScope === 'style' && jobs.length !== 1)
    ) {
      throw safeError('Browser language jobs must have unique IDs and one scene owner.', 'INVALID_LANGUAGE_BATCH', 400);
    }
    if (
      jobs.reduce((sum, job) => sum + job.text.length, 0) >
      (checkScope === 'style' ? MAX_STYLE_TEXT_UNITS : MAX_JOBS * MAX_TEXT_UNITS)
    ) {
      throw safeError('Browser language batch exceeds its bounded source window.', 'INVALID_LANGUAGE_BATCH', 400);
    }
    let settings;
    try {
      settings = normalizeLanguageSettings(input.settings ?? {});
    } catch {
      throw safeError('Invalid browser language settings.', 'INVALID_LANGUAGE_CONFIGURATION', 400);
    }
    const signature =
      typeof input.configurationKey === 'string' && input.configurationKey.length <= 500
        ? input.configurationKey
        : JSON.stringify({ configurationId, projectId, language, settings });
    // PG-3 (G-4): optionale Quellidentität (SCHNITTSTELLEN.md §3); ohne sie liefert der Orthos-Anbieter keine anwendbaren Befunde.
    const sourceIdentity = input?.sourceIdentity;
    if (sourceIdentity !== undefined && !istQuellidentitaet(sourceIdentity))
      throw safeError('Invalid browser language batch.', 'INVALID_LANGUAGE_BATCH', 400);
    let configurationData;
    if (configuredSignature !== signature) {
      const lexiconSource = input.lexiconSource;
      if (
        !lexiconSource ||
        typeof lexiconSource !== 'object' ||
        Array.isArray(lexiconSource) ||
        lexiconSource.projectId !== projectId ||
        !Array.isArray(lexiconSource.world) ||
        !Array.isArray(lexiconSource.personalWords) ||
        !Array.isArray(lexiconSource.dictionaries)
      ) {
        throw safeError('Invalid browser language dictionary.', 'INVALID_LANGUAGE_CONFIGURATION', 400);
      }
      // Pass the server-owned project arrays as-is; the utility worker validates and indexes them off the HTTP thread.
      configurationData = { settings, lexiconSource };
    }
    await ensureReady();
    if (input.signal?.aborted) throw abortError();
    if (configurationData !== undefined) {
      const configured = await request(
        'configure',
        { configurationId, data: configurationData },
        { signal: input.signal }
      );
      if (configured?.configurationId !== configurationId)
        throw safeError(
          'The language engine rejected the current configuration.',
          'BROWSER_LANGUAGE_CONFIGURATION',
          503
        );
      configuredSignature = signature;
      configuredOwner = {
        configurationRevision: configured.configurationRevision ?? null,
        utilityIncarnation: configured.utilityIncarnation ?? null,
      };
    }
    const rows = [];
    for (const job of jobs) {
      if (input.signal?.aborted) throw abortError();
      const result = await request(
        'check',
        {
          id: randomUUID(),
          text: job.text,
          sceneId: job.sceneId,
          revision: projectRevision,
          language,
          configurationId,
          projectId,
          projectRevision,
          indexVersion: 0,
          offset: job.offset,
          legacy: false,
          ...(checkScope === undefined ? {} : { checkScope }),
          ...(styleSession ? { styleSession } : {}),
          // PG-3 (G-4): Quellidentität mit dem Konfigurationseigentümer des Workers; die Utility prüft beides.
          ...(sourceIdentity !== undefined && configuredOwner
            ? {
                sourceIdentity,
                configurationRevision: configuredOwner.configurationRevision,
                utilityIncarnation: configuredOwner.utilityIncarnation,
              }
            : {}),
        },
        { signal: input.signal }
      );
      if (result?.configurationId !== undefined && result.configurationId !== configurationId) {
        throw safeError('The language engine returned a stale configuration.', 'BROWSER_LANGUAGE_STALE', 409);
      }
      if (styleSession && result?.styleSession?.pending === true) {
        rows.push({
          jobId: job.id,
          status: 'ok',
          pending: true,
          issues: [],
          providerStatus: publicProviderStatus(result?.providerStatus),
        });
        continue;
      }
      const issueTransport = checkScope === 'style' ? sanitizeStyleIssueTransport(result?.issueTransport) : undefined;
      rows.push({
        jobId: job.id,
        status: 'ok',
        issues: publicIssues(result?.issues, {
          // the last piece of a style session returns the issues of the whole scene (offsets from the scene start)
          textUnits: styleSession ? styleSession.totalUnits : job.text.length,
          maxIssues: checkScope === 'style' ? MAX_STYLE_ISSUES_PER_JOB : MAX_ISSUES_PER_JOB,
        }),
        providerStatus: publicProviderStatus(result?.providerStatus),
        ...(issueTransport ? { issueTransport } : {}),
      });
    }
    return {
      configurationId,
      projectId,
      projectRevision,
      jobs: rows,
      configurationRevision: configuredOwner?.configurationRevision ?? null,
      utilityIncarnation: configuredOwner?.utilityIncarnation ?? null,
    };
  }

  function checkBatch(input) {
    if (closed)
      return Promise.reject(safeError('The browser language service is closed.', 'BROWSER_LANGUAGE_CLOSED', 503));
    if (queuedBatches >= MAX_BATCHES)
      return Promise.reject(safeError('The browser language service is busy.', 'BROWSER_LANGUAGE_BUSY', 503));
    queuedBatches++;
    const controller = new AbortController();
    const forwardAbort = () => controller.abort();
    if (input?.signal?.aborted) controller.abort();
    else input?.signal?.addEventListener('abort', forwardAbort, { once: true });
    batchControllers.add(controller);
    const operation = serial.then(async () => {
      try {
        if (controller.signal.aborted) throw abortError();
        if (closed) throw safeError('The browser language service is closed.', 'BROWSER_LANGUAGE_CLOSED', 503);
        return await executeBatch({ ...input, signal: controller.signal });
      } finally {
        batchControllers.delete(controller);
        input?.signal?.removeEventListener('abort', forwardAbort);
      }
    });
    serial = operation.catch(() => {});
    return operation.finally(() => {
      queuedBatches--;
    });
  }

  async function close() {
    if (closed) return;
    closed = true;
    for (const controller of batchControllers) controller.abort();
    await serial.catch(() => {});
    if (!worker) return;
    stopping = true;
    const current = worker;
    const stopped = new Promise((resolve) => {
      stoppedResolver = resolve;
    });
    try {
      current.postMessage({ protocol: 1, type: 'shutdown' });
    } catch {}
    await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 3_000))]);
    if (worker === current) await current.terminate?.();
    worker = undefined;
    ready = undefined;
    stopping = false;
  }

  // PG-3 (G-4): ContextRequest im Server-Worker. Formprüfung vor der Weiterleitung; die Utility des Workers prüft den Eigentümer.
  async function contextRequest(input, { signal } = {}) {
    if (closed) throw safeError('The browser language service is closed.', 'BROWSER_LANGUAGE_CLOSED', 503);
    if (!validateContextRequest(input).ok)
      throw safeError('Invalid browser context request.', 'INVALID_CONTEXT_REQUEST', 400);
    if (signal?.aborted) throw abortError();
    return request('context-request', input, { signal });
  }

  return {
    checkBatch,
    contextRequest,
    close,
    getStatus: () => ({ queuedBatches, ready: !!ready && !!worker, closed }),
  };
}

export const BROWSER_LANGUAGE_LIMITS = Object.freeze({
  maxBatches: MAX_BATCHES,
  maxJobs: MAX_JOBS,
  maxTextUnits: MAX_TEXT_UNITS,
  maxStyleTextUnits: MAX_STYLE_TEXT_UNITS,
  maxIssuesPerJob: MAX_ISSUES_PER_JOB,
  maxStyleIssuesPerJob: MAX_STYLE_ISSUES_PER_JOB,
});
