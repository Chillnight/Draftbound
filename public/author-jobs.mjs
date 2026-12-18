import { estimateCopyBytes } from './editor-memory.mjs';
import { hasLargeManuscript, projectForStorage } from './project-format.mjs';

const PROJECT_JOBS = new Set([
  'analysis:order', 'review-apply', 'import-prepare', 'snapshot-create', 'snapshot-restore',
  'serialize-project', 'measure-save-payload', 'recovery-units',
]);

const INDEX_TYPES = ['sync', 'search', 'search-page', 'backlinks', 'collections', 'forget'];
const INDEX_READS = ['search', 'search-page', 'backlinks', 'collections'];

/** Bounded long-lived workers for indexes, calculations and persistence. No CPU-heavy UI-thread fallback. */
export function createAuthorJobs({ onStatus = () => {}, WorkerClass = globalThis.Worker } = {}) {
  const lanes = new Map(),
    pending = new Map(),
    bookRefs = new Map();
  let nextId = 0,
    closed = false;
  let releaseTimer, memory, unsubscribe, memoryMessage;
  function releaseIdleIndex() {
    if (closed || !lanes.has('index') || memory?.current().idleBytes !== 0) return;
    for (const job of pending.values()) if (job.lane === 'index') return;
    lanes.get('index').terminate();
    lanes.delete('index');
    bookRefs.clear();
  }
  function observeMemory(source, message = () => 'Not enough memory to build the search index.') {
    unsubscribe?.();
    memory = source;
    memoryMessage = message;
    unsubscribe = source.subscribe(releaseIdleIndex);
  }
  function lane(name) {
    if (lanes.has(name)) return lanes.get(name);
    if (!WorkerClass) throw Error('Background workers are unavailable.');
    const worker = new WorkerClass(new URL('./author-worker.mjs', import.meta.url), {
      type: 'module',
      name: 'Draftbound ' + name,
    });
    worker.onmessage = ({ data }) => {
      const job = pending.get(data.id);
      if (!job) return;
      endJob(data.id, job);
      const state = data.name === 'AbortError' ? 'cancelled' : data.error ? 'failed' : 'done';
      onStatus({ id: data.id, type: job.type, state, error: state === 'failed' ? data.error : undefined });
      if (data.name === 'AbortError') job.reject(new DOMException(data.error, 'AbortError'));
      else if (data.error && data.name === 'RangeError' && memoryMessage)
        job.reject(Object.assign(Error(memoryMessage()), { code: 'E_EDITOR_MEMORY' }));
      else if (data.error) job.reject(Error(data.error));
      else job.resolve(data.result);
    };
    worker.onerror = (event) => {
      for (const [id, job] of pending)
        if (job.lane === name) {
          endJob(id, job);
          onStatus({ id, type: job.type, state: 'failed', error: event.message });
          job.reject(Error(event.message || 'Background worker stopped.'));
        }
      worker.terminate();
      lanes.delete(name);
      if (name === 'index') bookRefs.clear();
      onStatus({ state: 'failed', error: event.message });
    };
    lanes.set(name, worker);
    return worker;
  }
  function endJob(id, job) {
    pending.delete(id);
    clearTimeout(job.timer);
    job.signal?.removeEventListener('abort', job.cancel);
    if (job.lane === 'index' && memory?.current().idleBytes === 0) {
      // Let the pending search consume its just-built index before releasing it.
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(releaseIdleIndex, 250);
    }
  }
  // Start loading the persistence module graph during an explicit project
  // open. No project data is sent until the normal guarded GET has completed.
  function prepareProjectRead() {
    if (closed || lanes.has('persistence') || (memory && !memory.current().idleBytes)) return;
    try {
      lane('persistence');
    } catch {
      // The actual read reports an unavailable worker through the normal path.
    }
  }
  function run(type, payload, { signal, asBlob = false } = {}) {
    if (closed) return Promise.reject(Error('Background jobs are closed.'));
    if (signal?.aborted) return Promise.reject(signal.reason);
    let reservation = 0;
    if (memory && memory.current().operationBytes !== Infinity) {
      let available = memory.current().operationBytes;
      for (const job of pending.values()) available -= job.reservation;
      const refused = () => Promise.reject(Object.assign(Error(memoryMessage()), { code: 'E_EDITOR_MEMORY' }));
      if (type === 'analysis:open') {
        if (available < 1024 * 1024) return refused();
        const limits = payload.limits ?? {};
        payload = { ...payload, limits: { ...limits, cacheBytes: Math.min(available, limits.cacheBytes ?? Infinity) } };
      } else if (type === 'analysis:index-scene') {
        payload = { ...payload, availableBytes: Math.max(0, available) };
      } else if (PROJECT_JOBS.has(type)) {
        if (available <= 0) return refused();
        // A journal can never replay a derived chapter mirror. Avoid cloning that graph.
        if (payload.project && type === 'recovery-units') {
          const chapters = payload.project.chapters.map(({ blocks: _mirror, ...chapter }) => chapter);
          payload = { ...payload, project: { ...payload.project, chapters } };
        } else if ((type === 'measure-save-payload' || type === 'serialize-project') &&
            Array.isArray(payload.project?.chapters) && hasLargeManuscript(payload.project)) {
          payload = { ...payload, project: projectForStorage(payload.project) };
        }
        reservation = 2 * estimateCopyBytes(payload, available / 2);
        if (reservation > available) return refused();
      }
    }
    const cancellable = type === 'search-page' || type === 'search-text';
    const channel = type === 'search-page' ? JSON.stringify([payload.id, payload.sessionId, payload.channel]) : null;
    const generation = payload?.generation;
    if (channel) {
      for (const job of pending.values()) {
        if (job.channel !== channel) continue;
        if (job.generation > generation) return Promise.reject(new DOMException('Search superseded.', 'AbortError'));
        if (job.generation < generation) job.cancel();
      }
    }
    if (pending.size >= 24) return Promise.reject(Error('Background queue is busy. Please try again shortly.'));
    const name = type.startsWith('analysis:')
        ? 'authorAnalysis'
        : INDEX_TYPES.includes(type)
          ? 'index'
          : type === 'search-text'
            ? 'textSearch'
            : ['serialize', 'serialize-project', 'measure-save-payload', 'parse', 'parse-project', 'rebase-comments'].includes(type)
              ? 'persistence'
              : 'analysis',
      id = ++nextId;
    if (type === 'forget') bookRefs.delete(payload.id);
    if (INDEX_READS.includes(type) && bookRefs.has(payload.id)) {
      const refs = bookRefs.get(payload.id);
      bookRefs.delete(payload.id);
      bookRefs.set(payload.id, refs);
    }
    return new Promise((resolve, reject) => {
      let worker;
      try {
        worker = lane(name);
      } catch (error) {
        reject(error);
        return;
      }
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        worker.onerror({ message: 'Background operation timed out.' });
      }, 120000);
      const job = { resolve, reject, timer, lane: name, type, signal, channel, generation, reservation };
      job.cancel = () => {
        if (!pending.has(id)) return;
        endJob(id, job);
        reject(signal?.reason ?? new DOMException('Search superseded.', 'AbortError'));
        if (cancellable && job.posted) {
          try {
            worker.postMessage({ id, type: 'cancel-search' });
          } catch {
            // A worker that has stopped cannot continue the cancelled search.
          }
        }
        onStatus({ id, type, state: 'cancelled' });
      };
      pending.set(id, job);
      signal?.addEventListener('abort', job.cancel, { once: true });
      onStatus({ id, type, state: 'working' });
      if (!pending.has(id)) return;
      try {
        job.posted = true;
        const transfer = (type === 'parse-project' || type === 'parse') && payload instanceof ArrayBuffer ? [payload] : [];
        worker.postMessage({ id, type, payload, asBlob }, transfer);
      } catch (error) {
        endJob(id, job);
        onStatus({ id, type, state: 'failed', error: error.message });
        reject(error);
      }
    });
  }
  async function syncProject(project, worldEntries = project.world, { metadata = true, speculative = false } = {}) {
    const policy = memory?.current();
    const available = (speculative ? policy?.idleBytes : policy?.operationBytes) ?? Infinity;
    function checkSize(value) {
      // Include the worker's copy, plain text, folded search fields and index records.
      if (available !== Infinity && (!available || 4 * estimateCopyBytes(value, available / 4) > available))
        throw Object.assign(Error(memoryMessage()), { code: 'E_EDITOR_MEMORY' });
    }
    let refs = bookRefs.get(project.id),
      payload = { id: project.id },
      next = new Map();
    if (!refs) {
      checkSize(project.chapters);
      payload.full = {
        id: project.id,
        title: project.title,
        language: project.language,
        world: worldEntries,
        relationships: project.relationships,
        notes: project.notes,
        research: project.research,
        timeline: project.timeline,
        chapters: project.chapters.map((c) => ({ ...c, blocks: undefined })),
      };
      refs = { scenes: new Map() };
    } else {
      payload.scenes = [];
      for (const chapter of project.chapters)
        for (const scene of chapter.scenes)
          if (refs.scenes.get(scene.id) !== scene.blocks) payload.scenes.push({ chapterId: chapter.id, scene });
      if (metadata) {
        payload.metadata = {
          id: project.id,
          title: project.title,
          language: project.language,
          world: worldEntries,
          relationships: project.relationships,
          notes: project.notes,
          timeline: project.timeline,
          research: project.research,
          chapters: project.chapters.map((c) => ({
            ...c,
            blocks: undefined,
            scenes: c.scenes.map((s) => ({ ...s, blocks: undefined })),
          })),
        };
      }
    }
    checkSize(payload);
    for (const chapter of project.chapters) for (const scene of chapter.scenes) next.set(scene.id, scene.blocks);
    // postMessage clones synchronously, so references represent the exact snapshot sent, not a later edit.
    const request = run('sync', payload);
    const nextRefs = { scenes: next, ready: false };
    bookRefs.delete(project.id);
    bookRefs.set(project.id, nextRefs);
    while (bookRefs.size > 4) bookRefs.delete(bookRefs.keys().next().value);
    try {
      const result = await request;
      nextRefs.ready = true;
      return result;
    } catch (error) {
      if (bookRefs.get(project.id) === nextRefs) bookRefs.delete(project.id);
      throw error;
    }
  }
  function close() {
    closed = true;
    unsubscribe?.();
    clearTimeout(releaseTimer);
    for (const worker of lanes.values()) worker.terminate();
    lanes.clear();
    for (const [id, job] of pending) {
      endJob(id, job);
      onStatus({ id, type: job.type, state: 'failed', error: 'Background jobs closed.' });
      job.reject(Error('Background jobs closed.'));
    }
    pending.clear();
    bookRefs.clear();
  }
  return {
    run,
    prepareProjectRead,
    syncProject,
    observeMemory,
    hasProjectIndex(id) {
      return bookRefs.get(id)?.ready === true;
    },
    close,
    get pendingCount() {
      return pending.size;
    },
  };
}
