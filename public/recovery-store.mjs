let connection;
function database() {
  return (connection ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('draftbound-recovery', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      connection = undefined;
      reject(request.error);
    };
  }));
}
async function operation(mode, key, value) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('drafts', mode),
      store = transaction.objectStore('drafts');
    const request =
      mode === 'readonly' ? store.get(key) : value === undefined ? store.delete(key) : store.put(value, key);
    let result;
    request.onsuccess = () => {
      result = request.result;
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error || Error('Recovery storage failed.'));
  });
}
export const readRecovery = (key) => operation('readonly', key);
export const writeRecovery = (key, value) => operation('readwrite', key, value);
export const removeRecovery = (key) => operation('readwrite', key);

// An editing session owns only its active slot. Older slots remain available
// across reloads, even when another tab saves a newer project revision.
export const browserDraftPrefix = (legacyKey) => 'draftbound-session/' + encodeURIComponent(legacyKey) + '/';
export const browserDraftSessionKey = (legacyKey) => browserDraftPrefix(legacyKey) + crypto.randomUUID();

const indexedDrafts = {
  read: readRecovery,
  write: writeRecovery,
  async keys(prefix) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const request = db
        .transaction('drafts')
        .objectStore('drafts')
        .getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },
  async removeIfEqual(key, raw) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite');
      const store = transaction.objectStore('drafts');
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result === raw) store.delete(key);
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = transaction.onabort = () => reject(transaction.error || Error('Recovery storage failed.'));
    });
  },
};

export const removeRecoveryIfEqual = (key, raw) => indexedDrafts.removeIfEqual(key, raw);

function localDraftStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function withLocalDraftLock(key, run) {
  return globalThis.navigator?.locks?.request('draftbound-local/' + key, run) ?? run();
}

async function removeLocalDraft(local, key, raw) {
  return withLocalDraftLock(key, () => {
    if (local.getItem(key) === raw) local.removeItem(key);
  });
}

// Each page writes only to its own slot. Order clearing after any in-flight write,
// and compare the exact value on each medium before releasing it.
export function createBrowserDraftSlot(key, { indexed = indexedDrafts, local = localDraftStorage() } = {}) {
  let tail = Promise.resolve();
  let indexedValue, localValue;
  function enqueue(task) {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  }
  return {
    write(raw) {
      return enqueue(async () => {
        try {
          await indexed.write(key, raw);
          indexedValue = raw;
        } catch (error) {
          if (!local) throw error;
          await withLocalDraftLock(key, () => local.setItem(key, raw));
          localValue = raw;
          return 'local';
        }
        if (localValue !== undefined) {
          await removeLocalDraft(local, key, localValue);
          localValue = undefined;
        }
        return 'indexed';
      });
    },
    clear() {
      return enqueue(async () => {
        if (localValue !== undefined) {
          await removeLocalDraft(local, key, localValue);
          localValue = undefined;
        }
        if (indexedValue !== undefined) {
          await indexed.removeIfEqual(key, indexedValue);
          indexedValue = undefined;
        }
      });
    },
  };
}

export async function listBrowserDrafts(
  legacyKey,
  projectId,
  { parse = JSON.parse, indexed = indexedDrafts, local = localDraftStorage(), includeLegacy = true } = {}
) {
  const prefix = browserDraftPrefix(legacyKey);
  const entries = new Map();
  const retainedPrefix = prefix + 'restored/';
  async function add(key, raw, read, remove) {
    if (typeof raw !== 'string') return;
    let draft;
    try {
      draft = await parse(raw);
    } catch {
      return;
    }
    if (draft?.project?.id !== projectId) return;
    // Earlier releases rewrapped the same project with a new capture time.
    // Keep distinct base revisions, annotations and all other project fields.
    const { savedAt, project, baseVersion, ...metadata } = draft;
    const identity = JSON.stringify([baseVersion, project, metadata]);
    let entry = entries.get(identity);
    if (!entry) {
      entry = { draft, raw, locations: [] };
      entries.set(identity, entry);
    } else if (savedAt > (entry.draft.savedAt ?? 0)) {
      entry.draft = draft;
      entry.raw = raw;
    }
    entry.locations.push({ key, raw, read, remove: () => remove(key, raw) });
  }
  const keys = await indexed.keys(prefix).catch(() => []);
  if (includeLegacy) keys.push(legacyKey);
  for (const key of keys) {
    await add(
      key,
      await indexed.read(key).catch(() => null),
      () => indexed.read(key),
      (key, raw) => indexed.removeIfEqual(key, raw)
    );
  }
  if (local) {
    const localKeys = includeLegacy ? [legacyKey] : [];
    for (let i = 0; i < local.length; i++) {
      const key = local.key(i);
      if (key?.startsWith(prefix)) localKeys.push(key);
    }
    for (const key of localKeys) {
      await add(
        key,
        local.getItem(key),
        () => local.getItem(key),
        (key, raw) => removeLocalDraft(local, key, raw)
      );
    }
  }
  return [...entries.values()]
    .map(({ draft, raw, locations }) => {
      return {
        draft,
        async retain() {
          // Current tabs never write to legacy or retained keys. A live editor can
          // still replace its own session value while another tab is restoring it.
          for (const location of locations) {
            if (location.key !== legacyKey && !location.key.startsWith(retainedPrefix)) continue;
            try {
              if ((await location.read()) === location.raw) return;
            } catch {
              /* Try the next copy. */
            }
          }
          const key = retainedPrefix + crypto.randomUUID();
          const slot = createBrowserDraftSlot(key, { indexed, local });
          const medium = await slot.write(raw);
          locations.push({
            key,
            raw,
            remove: () => slot.clear(),
            read: medium === 'local' ? () => local.getItem(key) : () => indexed.read(key),
          });
          // Move mutable sources only after the separate copy is durable. A crash
          // between the two operations leaves equivalent, recoverable copies.
          const mutable = locations.filter(
            (location) => location.key.startsWith(prefix) && !location.key.startsWith(retainedPrefix)
          );
          await Promise.allSettled(mutable.map(async (location) => location.remove()));
        },
        remove: () => Promise.all(locations.map((location) => location.remove())),
      };
    })
    .sort((a, b) => (b.draft.savedAt || 0) - (a.draft.savedAt || 0));
}
