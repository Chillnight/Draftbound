// W7-BackupRecovery: HTTP client for the manual snapshot endpoints (SCHNITTSTELLEN §12, §14a).
// Browser module: no Node APIs, no hashing. Every call sends sessionId, projectId and storeId; every answer must repeat
// projectId and storeId, otherwise it belongs to another project or store and is rejected as E_STORAGE_CONFLICT.
// Failed requests reject with an Error whose `code` is an E_STORAGE_* code (response field `code`, otherwise
// E_STORAGE_UNAVAILABLE) and whose `status` is the HTTP status. Errors never carry manuscript content.
// Large records never pass through here as objects: the background worker builds the request body (createPrepared).

export const SNAPSHOT_PAGE_LIMIT = 200;
export const SNAPSHOT_BODY_LIMIT = 20 * 1024 * 1024;
export const SNAPSHOT_RECORD_LIMIT = 256 * 1024;
const ID_PATTERN = /^[\w-]{1,100}$/u;
const CODE_PATTERN = /^E_STORAGE_[A-Z_]{1,40}$/u;
const ORIGINS = ['user', 'restore-safety'];
const REMINDER_ACTIONS = ['dismiss', 'snooze10'];

function storageError(code, { status = null, cause } = {}) {
  const error = new Error(code);
  error.code = code;
  error.status = status;
  if (cause !== undefined) error.cause = cause;
  return error;
}

/** The storage code of an error: its `code` field, or the `E_STORAGE_<CODE>:` prefix of the message (worker errors). */
export function storageCodeOf(error) {
  if (typeof error?.code === 'string' && CODE_PATTERN.test(error.code)) return error.code;
  const match = typeof error?.message === 'string' ? /^(E_STORAGE_[A-Z_]{1,40})(?::|$)/u.exec(error.message) : null;
  return match ? match[1] : undefined;
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isText = (value) => typeof value === 'string' && value.length > 0;

function checkId(value) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw storageError('E_STORAGE_INVALID_INPUT');
  return value;
}

/**
 * Lower bound of the UTF-8 size of JSON.stringify(value). It walks the value without serializing it and stops as soon
 * as `limit` is exceeded, so a large record is refused without a single JSON.stringify call on the renderer thread.
 */
function jsonSizeAtLeast(value, limit) {
  let total = 0;
  const walk = (item) => {
    if (total > limit) return;
    if (typeof item === 'string') {
      total += item.length + 2;
      return;
    }
    if (item === null || typeof item === 'number' || typeof item === 'boolean') {
      total += 1;
      return;
    }
    if (typeof item !== 'object') return; // undefined, functions and symbols are omitted by JSON.stringify
    total += 2;
    if (Array.isArray(item)) {
      for (const child of item) {
        walk(child);
        if (total > limit) return;
      }
    } else {
      for (const key of Object.keys(item)) {
        total += key.length + 3;
        walk(item[key]);
        if (total > limit) return;
      }
    }
  };
  walk(value);
  return total;
}

function checkReminder(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    typeof value.show !== 'boolean' ||
    !isCount(value.userSnapshots) ||
    !isCount(value.userCreated) ||
    typeof value.snoozed !== 'boolean' ||
    !isCount(value.generation)
  ) {
    throw storageError('E_STORAGE_CORRUPT');
  }
  return {
    show: value.show,
    userSnapshots: value.userSnapshots,
    userCreated: value.userCreated,
    snoozed: value.snoozed,
    generation: value.generation,
  };
}

async function readJson(response) {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

export function createSnapshotClient({ fetchImpl = fetch, getSession } = {}) {
  if (typeof getSession !== 'function') throw new TypeError('createSnapshotClient requires getSession().');

  // The open session: sessionId, projectId and storeId. Without all three nothing is sent.
  function binding() {
    const value = getSession() || {};
    if (!isText(value.sessionId) || !isText(value.projectId) || !isText(value.storeId))
      throw storageError('E_STORAGE_CONFLICT');
    return { sessionId: value.sessionId, projectId: value.projectId, storeId: value.storeId };
  }

  // Answers of a well-formed request must repeat the bound project and store.
  function checkAnswer(payload, bound) {
    if (payload.projectId !== bound.projectId || payload.storeId !== bound.storeId)
      throw storageError('E_STORAGE_CONFLICT');
    return payload;
  }

  async function request(method, path, body) {
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = body;
    }
    let response;
    try {
      response = await fetchImpl(path, init);
    } catch (cause) {
      throw storageError('E_STORAGE_UNAVAILABLE', { cause });
    }
    const payload = await readJson(response);
    if (!response.ok) {
      const code =
        payload && typeof payload === 'object' && CODE_PATTERN.test(payload.code)
          ? payload.code
          : 'E_STORAGE_UNAVAILABLE';
      throw storageError(code, { status: response.status });
    }
    if (!payload || typeof payload !== 'object') throw storageError('E_STORAGE_CORRUPT', { status: response.status });
    return payload;
  }

  // Sends a body that was prepared elsewhere (worker) or was built here for a small record. The text is never changed.
  async function postPrepared(text, bound) {
    const payload = await request('POST', '/api/snapshots', text);
    if (!payload.entry || typeof payload.entry !== 'object' || !isCount(payload.generation))
      throw storageError('E_STORAGE_CORRUPT');
    const reminder = checkReminder(payload.reminder);
    checkAnswer(payload, bound);
    return { entry: payload.entry, generation: payload.generation, reminder };
  }

  return {
    /** The validated session of this client; throws E_STORAGE_CONFLICT when the project or store is not open. */
    binding,

    async validateRestore(validationBody) {
      const bound = binding();
      const answer = await request('POST', '/api/snapshots/validate-restore', validationBody);
      checkAnswer(answer, bound);
    },

    /** GET /api/snapshots?projectId&sessionId&storeId&offset&limit&targetId&chapterId → { generation, total, entries } */
    async list({ offset = 0, limit = SNAPSHOT_PAGE_LIMIT, targetId, chapterId } = {}) {
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > SNAPSHOT_PAGE_LIMIT
      ) {
        throw storageError('E_STORAGE_INVALID_INPUT');
      }
      const bound = binding();
      const query = new URLSearchParams({
        projectId: bound.projectId,
        sessionId: bound.sessionId,
        storeId: bound.storeId,
        offset: String(offset),
        limit: String(limit),
      });
      if (targetId !== undefined) query.set('targetId', checkId(targetId));
      if (chapterId !== undefined) query.set('chapterId', checkId(chapterId));
      const payload = await request('GET', `/api/snapshots?${query}`);
      if (!isCount(payload.generation) || !isCount(payload.total) || !Array.isArray(payload.entries))
        throw storageError('E_STORAGE_CORRUPT');
      checkAnswer(payload, bound);
      return { generation: payload.generation, total: payload.total, entries: payload.entries };
    },

    /** GET /api/snapshots/<id>?projectId&sessionId&storeId → SnapshotRecord */
    async get(id) {
      const expected = checkId(id);
      const bound = binding();
      const query = new URLSearchParams({
        projectId: bound.projectId,
        sessionId: bound.sessionId,
        storeId: bound.storeId,
      });
      const payload = await request('GET', `/api/snapshots/${encodeURIComponent(expected)}?${query}`);
      if (
        payload.id !== expected ||
        !['chapter', 'scene'].includes(payload.targetType) ||
        !Array.isArray(payload.blocks)
      ) {
        throw storageError('E_STORAGE_CORRUPT');
      }
      return checkAnswer(payload, bound);
    },

    /**
     * Sends the request body that the background worker built (SCHNITTSTELLE §14a: { text, bytes }).
     * The text is sent unchanged; the byte count is checked against the 20 MiB limit without encoding the text here.
     */
    async createPrepared(prepared) {
      if (!prepared || typeof prepared !== 'object' || typeof prepared.text !== 'string' || !isCount(prepared.bytes)) {
        throw storageError('E_STORAGE_INVALID_INPUT');
      }
      if (prepared.bytes > SNAPSHOT_BODY_LIMIT) throw storageError('E_STORAGE_LIMIT');
      if (prepared.bytes < prepared.text.length) throw storageError('E_STORAGE_CORRUPT');
      return postPrepared(prepared.text, binding());
    },

    /**
     * POST /api/snapshots for a small record (≤ 256 KiB, SCHNITTSTELLE §14a). The size is checked before anything is
     * serialized; the client assigns id (UUID) and createdAt when they are missing. origin travels beside the record.
     */
    async create(record, { origin = 'user' } = {}) {
      if (!ORIGINS.includes(origin) || !record || typeof record !== 'object' || Array.isArray(record))
        throw storageError('E_STORAGE_INVALID_INPUT');
      const fields = { ...record };
      delete fields.origin;
      if (jsonSizeAtLeast(fields, SNAPSHOT_RECORD_LIMIT) > SNAPSHOT_RECORD_LIMIT) throw storageError('E_STORAGE_LIMIT');
      const bound = binding();
      const body = {
        sessionId: bound.sessionId,
        projectId: bound.projectId,
        storeId: bound.storeId,
        record: {
          ...fields,
          id: fields.id ?? globalThis.crypto.randomUUID(),
          createdAt: fields.createdAt ?? new Date().toISOString(),
        },
        origin,
      };
      const text = JSON.stringify(body);
      const bytes = new TextEncoder().encode(text).byteLength;
      if (bytes > SNAPSHOT_RECORD_LIMIT) throw storageError('E_STORAGE_LIMIT');
      return postPrepared(text, bound);
    },

    /** DELETE /api/snapshots/<id> with { sessionId, projectId, storeId, expectedGeneration } → { generation } */
    async remove(id, { expectedGeneration } = {}) {
      if (!isCount(expectedGeneration)) throw storageError('E_STORAGE_INVALID_INPUT');
      const path = `/api/snapshots/${encodeURIComponent(checkId(id))}`;
      const bound = binding();
      const payload = await request('DELETE', path, JSON.stringify({ ...bound, expectedGeneration }));
      if (!isCount(payload.generation)) throw storageError('E_STORAGE_CORRUPT');
      checkAnswer(payload, bound);
      return { generation: payload.generation };
    },

    /** POST /api/snapshots/reminder → ReminderView incl. generation; action 'dismiss' | 'snooze10' */
    async reminder(action) {
      if (!REMINDER_ACTIONS.includes(action)) throw storageError('E_STORAGE_INVALID_INPUT');
      const bound = binding();
      const payload = await request('POST', '/api/snapshots/reminder', JSON.stringify({ ...bound, action }));
      const view = checkReminder(payload);
      checkAnswer(payload, bound);
      return view;
    },
  };
}
