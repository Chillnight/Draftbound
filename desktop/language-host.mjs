import path from 'node:path';
import { UtilityProcessManager } from './utility-process-manager.mjs';
import { MAX_LANGUAGE_CONFIGURATION_UNITS, LANGUAGE_CONFIGURATION_CHUNK_UNITS } from '../language-project.mjs';
import { STYLE_PIECE_MAX_UNITS, normalizeStyleSession } from '../language-engine/style-session.mjs';
import { istQuellidentitaet } from '../language-engine/context/contract.mjs';
import { normalizeOldSpellingEvidence } from '../language-engine/old-spelling-evidence.mjs';
import { validateContextRequest } from '../language-engine/context/request.mjs';
import { createWordPattern } from '../language-engine/lexicons.mjs';
// PG-3 (G-3): Formgrenzen des Konfigurationseigentümers an der Host-Grenze (SCHNITTSTELLEN.md §3); die Gleichheit prüft die Utility.
const CONFIGURATION_REVISION_FORM = /^[A-Za-z0-9:_-]{1,80}$/;
const UTILITY_INCARNATION_FORM = /^[A-Za-z0-9-]{1,64}$/;

const SPELLING_BATCH_WORD = createWordPattern({ whole: true });
// Keep raw IPC inputs bounded before any regex or NFC normalization, even when long words will be skipped.
const MAX_RAW_SPELLING_WORD_UNITS = 500000;
function boundedRawWords(words) {
  if (!Array.isArray(words) || words.length > 5000) return false;
  let units = 0;
  for (const word of words) {
    if (typeof word !== 'string' || (units += word.length) > MAX_RAW_SPELLING_WORD_UNITS) return false;
  }
  return true;
}
// RK24-Nacharbeit R2: Absätze mit Treffern des Live-Pfads (Rede, Adresse, Projektwortform entscheidet die Utility je Textstelle).
// Höchstens 250 Absätze und 12000 Einheiten je Anfrage, wie das Prüfstück der Inline-Prüfung; kein Zeilenumbruch in einem Absatz.
function boundedContextLines(lines) {
  if (!Array.isArray(lines) || lines.length > 250) return false;
  let units = 0;
  for (const line of lines) {
    if (typeof line !== 'string' || line.includes('\n') || (units += line.length) > 12000) return false;
  }
  return true;
}
// RK24-Nacharbeit R2L: Rede-Zustand je Zeile (parallel zu contextLines): null oder { ch, start } mit ganzzahligem start < 0.
const CONTEXT_REDE_ZEICHEN = new Set(['„', '»', '«', '“', '"']);
function boundedContextStates(states, lines) {
  if (!Array.isArray(states) || !Array.isArray(lines) || states.length !== lines.length) return false;
  return states.every(
    (state) =>
      state === null ||
      (state &&
        typeof state === 'object' &&
        CONTEXT_REDE_ZEICHEN.has(state.ch) &&
        Number.isSafeInteger(state.start) &&
        state.start < 0 &&
        state.start >= -1000000)
  );
}
export function createLanguageHost({
  utilityProcess,
  sourceRoot,
  ipcMain,
  trusted,
  getPreferences,
  setPreferences,
  sendProgress,
}) {
  let manager,
    closed = false,
    lastConfiguration,
    configurationManager,
    configurationRestart = -1;
  const pending = new Map();
  let configurationQueue = Promise.resolve();
  async function applyConfiguration(service, payload) {
    if (payload.data.length <= LANGUAGE_CONFIGURATION_CHUNK_UNITS) return service.request('configure', payload);
    try {
      await service.request('configuration-begin', {
        configurationId: payload.configurationId,
        totalUnits: payload.data.length,
      });
      for (
        let offset = 0, index = 0;
        offset < payload.data.length;
        offset += LANGUAGE_CONFIGURATION_CHUNK_UNITS, index++
      )
        await service.request('configuration-chunk', {
          configurationId: payload.configurationId,
          index,
          data: payload.data.slice(offset, offset + LANGUAGE_CONFIGURATION_CHUNK_UNITS),
        });
      return await service.request('configuration-commit', { configurationId: payload.configurationId });
    } catch (error) {
      await service.request('configuration-cancel', { configurationId: payload.configurationId }).catch(() => {});
      throw error;
    }
  }
  function queueConfiguration(action) {
    const result = configurationQueue.then(action);
    configurationQueue = result.catch(() => {});
    return result;
  }
  function configurationIsCurrent(service) {
    return configurationManager === service && configurationRestart === service.getStatus().restartCount;
  }
  async function configureService(service, payload) {
    if (service !== manager || closed) throw Error('Language service was replaced');
    const result = await applyConfiguration(service, payload);
    if (service !== manager || closed) throw Error('Language service was replaced');
    lastConfiguration = payload;
    configurationManager = service;
    configurationRestart = service.getStatus().restartCount;
    return result;
  }
  async function ensureConfiguration(service) {
    await service.start();
    if (!lastConfiguration || configurationIsCurrent(service)) return;
    // A newer explicit configuration may already be queued for this incarnation.
    await queueConfiguration(() => {
      if (lastConfiguration && !configurationIsCurrent(service)) return configureService(service, lastConfiguration);
    });
  }
  function makeManager() {
    return new UtilityProcessManager({
      utilityProcess,
      entryPoint: path.join(sourceRoot, 'desktop/language-utility.mjs'),
      serviceName: 'Draftbound Language Engine',
      maxInFlight: 1,
      maxQueued: 8,
      maxMessageBytes: 5000000,
      defaultTimeoutMs: 60000,
      args: [JSON.stringify({})],
    });
  }
  function instance() {
    if (closed) throw Error('Language service is closed');
    manager ??= makeManager();
    return manager;
  }
  const bind = (name, handler) =>
    ipcMain.handle('writing:language-' + name, async (event, payload) => {
      trusted(event);
      return handler(payload);
    });
  bind('configure', async (payload) => {
    if (
      !payload ||
      typeof payload.configurationId !== 'string' ||
      payload.configurationId.length > 100 ||
      typeof payload.data !== 'string' ||
      payload.data.length > MAX_LANGUAGE_CONFIGURATION_UNITS
    )
      throw Error('Invalid language configuration');
    const service = instance();
    return queueConfiguration(() => configureService(service, payload));
  });
  bind('check', async (payload) => {
    // Teil 2: checkScope is a top-level enum (undefined | inline | review | style); anything else is rejected here.
    const checkScope = payload?.checkScope;
    if (checkScope !== undefined && !['inline', 'review', 'style'].includes(checkScope))
      throw Error('Invalid language request');
    if (
      !payload ||
      typeof payload.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(payload.id) ||
      typeof payload.text !== 'string' ||
      payload.text.length > (checkScope === 'style' ? STYLE_PIECE_MAX_UNITS : 12000) ||
      typeof payload.configurationId !== 'string' ||
      payload.configurationId.length > 100 ||
      !Number.isSafeInteger(payload.revision) ||
      payload.revision < 0 ||
      typeof payload.sceneId !== 'string' ||
      payload.sceneId.length > 200 ||
      !['de-AT', 'de-DE', 'de-CH', 'en', 'en-US'].includes(payload.language)
    )
      throw Error('Invalid language request');
    // W6-Nacharbeit-3: an F7 style piece carries styleSession { id, index, count, totalUnits }; the language utility collects the
    // pieces of one scene and evaluates the whole scene once (style-session.mjs). Only the style scope may carry one.
    if (payload.styleSession !== undefined) {
      if (checkScope !== 'style') throw Error('Invalid language request');
      try {
        normalizeStyleSession(payload.styleSession);
      } catch {
        throw Error('Invalid language request');
      }
    }
    // PG-3 (G-3): optionale Eigentümerfelder nur in gültiger Form; fremde Werte weist die Utility mit configuration-changed ab.
    if (payload.sourceIdentity !== undefined && !istQuellidentitaet(payload.sourceIdentity))
      throw Error('Invalid language request');
    if (
      payload.redeStart !== undefined &&
      (payload.redeStart === null || !boundedContextStates([payload.redeStart], ['']))
    )
      throw Error('Invalid language request'); // RK24-Nacharbeit R2L-b: Rede-Zustand am Fensteranfang
    if (payload.lineStart !== undefined && typeof payload.lineStart !== 'boolean')
      throw Error('Invalid language request'); // GENRE: false = der Text beginnt mitten in einer Zeile
    if (payload.oldSpellingEvidence !== undefined && normalizeOldSpellingEvidence(payload.oldSpellingEvidence) === null)
      throw Error('Invalid language request'); // DETERMINISMUS: Epochenevidenz der Szene
    if (
      payload.configurationRevision !== undefined &&
      (typeof payload.configurationRevision !== 'string' ||
        !CONFIGURATION_REVISION_FORM.test(payload.configurationRevision))
    )
      throw Error('Invalid language request');
    if (
      payload.utilityIncarnation !== undefined &&
      (typeof payload.utilityIncarnation !== 'string' || !UTILITY_INCARNATION_FORM.test(payload.utilityIncarnation))
    )
      throw Error('Invalid language request');
    if (pending.has(payload.id) || pending.size >= 8) throw Error('Language queue is busy');
    const controller = new AbortController();
    pending.set(payload.id, controller);
    try {
      const service = instance();
      await ensureConfiguration(service);
      return await service.request('check', checkScope === undefined ? payload : { ...payload, checkScope }, {
        id: payload.id,
        signal: controller.signal,
        onProgress: (status) => sendProgress(status),
      });
    } finally {
      pending.delete(payload.id);
    }
  });
  bind('cancel', (id) => {
    if (typeof id !== 'string' || id.length > 100) throw Error('Invalid cancellation');
    const task = pending.get(id);
    task?.abort();
    return { cancelled: !!task };
  });
  // PG-3 (G-3): ContextRequest über die Utility. Formgrenzen vor der Weiterleitung; die Antwort trägt den Eigentümer unverändert.
  bind('context', async (payload) => {
    if (!validateContextRequest(payload).ok) throw Error('Invalid context request');
    const service = instance();
    await service.start();
    return service.request('context-request', payload);
  });
  bind('name-index', async (payload) => {
    const actions = new Set(['begin', 'document', 'commit', 'update', 'remove', 'check', 'dialogue-words', 'cancel', 'reset']);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !actions.has(payload.action))
      throw Error('Invalid name index request');
    if (payload.action === 'reset') {
      if (payload.projectId !== undefined && (typeof payload.projectId !== 'string' || payload.projectId.length > 200))
        throw Error('Invalid name index owner');
    } else if (
      typeof payload.projectId !== 'string' ||
      payload.projectId.length > 200 ||
      typeof payload.configurationId !== 'string' ||
      payload.configurationId.length > 100 ||
      !Number.isSafeInteger(payload.projectRevision) ||
      payload.projectRevision < 0 ||
      !Number.isSafeInteger(payload.indexVersion) ||
      payload.indexVersion < 0
    )
      throw Error('Invalid name index owner');
    if (payload.action === 'check' && (typeof payload.sceneId !== 'string' || !payload.sceneId || payload.sceneId.length > 200))
      throw Error('Invalid name index scene');
    if (
      ['document', 'update'].includes(payload.action) &&
      (typeof payload.sceneId !== 'string' ||
        !payload.sceneId ||
        payload.sceneId.length > 200 ||
        typeof payload.text !== 'string' ||
        Buffer.byteLength(payload.text, 'utf8') > 4 * 1024 * 1024)
    )
      throw Error('Invalid name index document');
    if (
      payload.action === 'begin' &&
      (!['de-AT', 'de-DE', 'de-CH'].includes(payload.language) ||
        !Number.isSafeInteger(payload.documentCount) ||
        payload.documentCount < 0 ||
        payload.documentCount > 10000 ||
        !Array.isArray(payload.approvedNamePairs) ||
        payload.approvedNamePairs.length > 10000 ||
        !payload.knownWords ||
        Buffer.byteLength(JSON.stringify(payload), 'utf8') > 2_500_000)
    )
      throw Error('Invalid name index configuration');
    // W6-Stressfix F3: an overlong word is no dialogue-only spelling word (it is never checked), so it is left out here.
    if (
      payload.action === 'dialogue-words' &&
      (!Array.isArray(payload.words) ||
        payload.words.length > 5000 ||
        payload.words.some((word) => typeof word !== 'string') ||
        payload.words.reduce((sum, word) => sum + word.length, 0) > 500000)
    )
      throw Error('Invalid dialogue word request');
    if (payload.action === 'dialogue-words')
      payload = { ...payload, words: payload.words.filter((word) => word.length <= 100) };
    const service = instance();
    await ensureConfiguration(service);
    return service.request('name-index', payload, { timeoutMs: payload.action === 'document' ? 30000 : 60000 });
  });
  for (const operation of ['suggest', 'metadata'])
    bind(operation, async (payload) => {
      if (!payload || !['de-AT', 'de-DE', 'de-CH', 'en', 'en-US'].includes(payload.language))
        throw Error('Invalid language request');
      // W6-Stressfix F3: a word over 80 units with a valid form (any language) is answered below with an empty list, never sent on.
      if (
        operation === 'suggest' &&
        (typeof payload.word !== 'string' ||
          payload.word.length > MAX_RAW_SPELLING_WORD_UNITS ||
          (payload.word.length > 80 && !SPELLING_BATCH_WORD.test(payload.word)))
      )
        throw Error('Invalid suggestion');
      if (
        operation === 'suggest' &&
        ((payload.contextText !== undefined &&
          (typeof payload.contextText !== 'string' || payload.contextText.length > 1000)) ||
          (payload.startOffset !== undefined &&
            (!Number.isSafeInteger(payload.startOffset) ||
              payload.startOffset < 0 ||
              typeof payload.contextText !== 'string' ||
              payload.startOffset + payload.word.length > payload.contextText.length)) ||
          (payload.contextText !== undefined && payload.startOffset === undefined))
      )
        throw Error('Invalid suggestion context');
      if (operation === 'suggest' && payload.word.length > 80) return { word: payload.word, suggestions: [] }; // W6-Stressfix F3: early empty list, no Utility round trip
      if (
        operation === 'metadata' &&
        (!Array.isArray(payload.words) ||
          payload.words.length > 64 ||
          payload.words.some((word) => typeof word !== 'string' || word.length > 100))
      )
        throw Error('Invalid metadata');
      const service = instance();
      await ensureConfiguration(service);
      return service.request(
        operation,
        operation === 'suggest'
          ? {
              word: payload.word,
              language: payload.language,
              ...(payload.contextText !== undefined
                ? { contextText: payload.contextText, startOffset: payload.startOffset }
                : {}),
            }
          : { words: payload.words, language: payload.language }
      );
    });
  bind('spell-batch', async (payload) => {
    // W6-Stressfix F3: an overlong word (over 100 units raw or after NFC) is left out for every language; see below.
    const longWord = (word) => word.length > 100 || word.normalize('NFC').length > 100;
    if (
      !payload ||
      typeof payload.configurationId !== 'string' ||
      payload.configurationId.length > 100 ||
      payload.configurationId !== lastConfiguration?.configurationId ||
      !['de-AT', 'de-DE', 'de-CH', 'en', 'en-US'].includes(payload.language) ||
      typeof payload.fantasyEnabled !== 'boolean' ||
      !boundedRawWords(payload.words) ||
      payload.words.some((word) => !word || !SPELLING_BATCH_WORD.test(word)) ||
      (payload.dialogueOnlyWords !== undefined &&
        (!boundedRawWords(payload.dialogueOnlyWords) ||
          payload.dialogueOnlyWords.some((word) => !SPELLING_BATCH_WORD.test(word)))) ||
      (payload.contextLines !== undefined && !boundedContextLines(payload.contextLines)) || // RK24-Nacharbeit R2
      (payload.contextStates !== undefined &&
        (payload.contextLines === undefined || !boundedContextStates(payload.contextStates, payload.contextLines))) || // RK24-Nacharbeit R2L
      (payload.contextLineStarts !== undefined &&
        (payload.contextLines === undefined ||
          !Array.isArray(payload.contextLineStarts) ||
          payload.contextLineStarts.length !== payload.contextLines.length ||
          payload.contextLineStarts.some((value) => typeof value !== 'boolean'))) || // GENRE
      (payload.contextOldSpelling !== undefined &&
        (!Number.isInteger(payload.contextOldSpelling) ||
          payload.contextOldSpelling < 0 ||
          payload.contextOldSpelling > 7)) // speller-genre: evidenceCode of the scene
    )
      throw Error('Invalid spelling batch'); // Raw lists are bounded before long-word filtering.
    const service = instance();
    await ensureConfiguration(service);
    // W6-Stressfix F3: an overlong word is no spelling candidate in any language. It is left out before the bounded
    // Utility path and counted (skippedLongWords); the other words of the batch are checked as usual.
    const overlong = payload.words.filter(longWord);
    const skipped = new Set(overlong.map((word) => word.normalize('NFC'))).size;
    const dialogueOnly = payload.dialogueOnlyWords ?? [];
    const result = await service.request('spell-batch', {
      configurationId: payload.configurationId,
      language: payload.language,
      fantasyEnabled: payload.fantasyEnabled,
      words: payload.words.filter((word) => !longWord(word)),
      dialogueOnlyWords: dialogueOnly.filter((word) => !longWord(word)),
      ...(payload.contextLines !== undefined ? { contextLines: payload.contextLines } : {}),
      ...(payload.contextStates !== undefined ? { contextStates: payload.contextStates } : {}),
      ...(payload.contextLineStarts !== undefined ? { contextLineStarts: payload.contextLineStarts } : {}),
      ...(payload.contextOldSpelling !== undefined ? { contextOldSpelling: payload.contextOldSpelling } : {}),
    });
    return skipped ? { ...result, skippedLongWords: skipped } : result;
  });
  bind('status', async () => ({
    service: manager?.getStatus() ?? { state: 'stopped', ready: false },
    runtime: manager?.getStatus().ready ? await manager.request('status', {}) : null,
    preferences: {
      personalDictionary: getPreferences().personalDictionary ?? [],
    },
  }));
  // The restart replaces the utility process; the new process loads the grammar core again and 'health' reports its state.
  bind('restart', async () => {
    for (const task of pending.values()) task.abort();
    await manager?.shutdown();
    manager = undefined;
    const service = instance();
    return service.request('health', {});
  });
  bind('set-preferences', async (payload) => {
    if (
      !payload ||
      !Array.isArray(payload.personalDictionary) ||
      payload.personalDictionary.length > 20000 ||
      payload.personalDictionary.some((word) => typeof word !== 'string' || word.length > 100)
    )
      throw Error('Invalid language preferences');
    // Keys of earlier versions (languageRuntimeMode, languageJavaExecutable) stay inert in the stored preferences; they are neither read nor rewritten.
    // The renderer includes personal words in its next versioned project configuration.
    // Updating this preference does not change the utility's startup arguments.
    await setPreferences({ personalDictionary: [...new Set(payload.personalDictionary)] });
    return { saved: true };
  });
  return {
    async shutdown() {
      closed = true;
      for (const task of pending.values()) task.abort();
      await manager?.shutdown();
    },
    async suspend() {
      for (const task of pending.values()) task.abort();
      await manager?.shutdown();
      manager = undefined;
      lastConfiguration = undefined;
      configurationManager = undefined;
      configurationRestart = undefined;
    },
  };
}
