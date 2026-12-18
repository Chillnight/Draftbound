import { parentPort } from 'node:worker_threads';
import { loadOrthosArtifact } from './orthos-loader.mjs';
import { findNameVariants } from '../language-engine/name-consistency.mjs';
import { directSpeechSpans } from '../language-engine/dialect-dialogue.mjs';

export const NAME_INDEX_LIMITS = Object.freeze({
  documents: 10_000,
  documentBytes: 4 * 1024 * 1024,
  totalBytes: 20 * 1024 * 1024,
  registeredWords: 110_000,
  approvedPairs: 10_000,
  totalWords: 500_000,
  issues: 2_000,
});

const SUPPORTED_LANGUAGES = new Set(['de-AT', 'de-DE', 'de-CH']);
const bytesOf = (value) => Buffer.byteLength(value, 'utf8');
const validId = (value) => typeof value === 'string' && value.length > 0 && value.length <= 200;

function validateKnownWords(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Array.isArray(value.world) ||
    value.world.length > 20_000 ||
    !Array.isArray(value.projectWords) ||
    value.projectWords.length > 70_000 ||
    !Array.isArray(value.personalWords) ||
    value.personalWords.length > 20_000
  ) {
    throw Object.assign(new Error('Invalid registered name words'), { code: 'INVALID_NAME_WORDS' });
  }
  const total = value.world.length + value.projectWords.length + value.personalWords.length;
  if (total > NAME_INDEX_LIMITS.registeredWords)
    throw Object.assign(new Error('Registered name words exceed the limit'), { code: 'NAME_INDEX_LIMIT' });
  return {
    world: value.world.map((entry) => {
      if (
        !entry ||
        typeof entry !== 'object' ||
        Array.isArray(entry) ||
        typeof entry.title !== 'string' ||
        entry.title.length > 500 ||
        typeof (entry.aliases ?? '') !== 'string' ||
        (entry.aliases ?? '').length > 5000 ||
        (entry.plural !== undefined && (typeof entry.plural !== 'string' || entry.plural.length > 100)) ||
        (entry.forms !== undefined &&
          (!Array.isArray(entry.forms) ||
            entry.forms.length > 100 ||
            entry.forms.some((form) => typeof form !== 'string' || form.length > 100)))
      ) {
        throw Object.assign(new Error('Invalid world name entry'), { code: 'INVALID_NAME_WORDS' });
      }
      return {
        title: entry.title,
        aliases: entry.aliases ?? '',
        ...(entry.kind ? { kind: entry.kind } : {}),
        ...(entry.plural === undefined ? {} : { plural: entry.plural }),
        ...(entry.forms === undefined ? {} : { forms: [...entry.forms] }),
      };
    }),
    projectWords: validateWordList(value.projectWords),
    personalWords: validateWordList(value.personalWords),
  };
}

function validateWordList(words) {
  if (words.some((word) => typeof word !== 'string' || word.length > 100)) {
    throw Object.assign(new Error('Invalid registered name words'), { code: 'INVALID_NAME_WORDS' });
  }
  return [...words];
}

function validateApprovedPairs(value) {
  if (
    !Array.isArray(value) ||
    value.length > NAME_INDEX_LIMITS.approvedPairs ||
    value.some(
      (pair) =>
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        pair.some((word) => typeof word !== 'string' || !word || word.length > 100 || word !== word.normalize('NFC'))
    )
  ) {
    throw Object.assign(new Error('Invalid approved name pairs'), { code: 'INVALID_NAME_PAIRS' });
  }
  return value.map((pair) => [...pair]);
}

function regionFor(language) {
  return { 'de-AT': 'AT', 'de-DE': 'DE', 'de-CH': 'CH' }[language];
}

/** State machine used only inside the dedicated WorkerThread. */
export function createNameIndexState({ orthos = null, orthosStatus = 'missing' } = {}) {
  let projectId = '',
    configurationId = '',
    projectRevision = -1,
    indexVersion = 0,
    language = 'de-AT';
  let knownWords = { world: [], projectWords: [], personalWords: [] },
    approvedPairs = [];
  let documents = new Map(),
    staged,
    indexResult,
    generation = 0,
    dialogueOnly = new Set();

  function currentKey(payload) {
    return payload?.projectId === projectId && payload?.configurationId === configurationId;
  }
  function reset() {
    generation++;
    projectId = '';
    configurationId = '';
    projectRevision = -1;
    indexVersion = 0;
    knownWords = { world: [], projectWords: [], personalWords: [] };
    approvedPairs = [];
    documents = new Map();
    staged = undefined;
    indexResult = undefined;
    dialogueOnly = new Set();
    return { reset: true };
  }
  function begin(payload) {
    if (
      !validId(payload.projectId) ||
      !validId(payload.configurationId) ||
      !Number.isSafeInteger(payload.projectRevision) ||
      payload.projectRevision < 0 ||
      !Number.isSafeInteger(payload.indexVersion) ||
      payload.indexVersion < 0 ||
      !SUPPORTED_LANGUAGES.has(payload.language) ||
      !Number.isSafeInteger(payload.documentCount) ||
      payload.documentCount < 0 ||
      payload.documentCount > NAME_INDEX_LIMITS.documents
    ) {
      throw Object.assign(new Error('Invalid name index owner'), { code: 'INVALID_NAME_INDEX' });
    }
    const words = validateKnownWords(payload.knownWords);
    const pairs = validateApprovedPairs(payload.approvedNamePairs);
    generation++;
    projectId = payload.projectId;
    configurationId = payload.configurationId;
    projectRevision = payload.projectRevision;
    indexVersion = payload.indexVersion;
    language = payload.language;
    knownWords = words;
    approvedPairs = pairs;
    documents = new Map();
    staged = { expected: payload.documentCount, docs: new Map(), bytes: 0 };
    indexResult = undefined;
    dialogueOnly = new Set();
    return { staged: true };
  }
  function addDocument(target, payload) {
    if (
      !validId(payload.sceneId) ||
      typeof payload.text !== 'string' ||
      !Number.isSafeInteger(payload.revision) ||
      payload.revision < 0
    ) {
      throw Object.assign(new Error('Invalid name index document'), { code: 'INVALID_NAME_DOCUMENT' });
    }
    const size = bytesOf(payload.text);
    if (size > NAME_INDEX_LIMITS.documentBytes)
      throw Object.assign(new Error('Name index document exceeds the limit'), { code: 'NAME_INDEX_LIMIT' });
    const previous = target.docs.get(payload.sceneId);
    const nextBytes = target.bytes - (previous?.bytes ?? 0) + size;
    if (nextBytes > NAME_INDEX_LIMITS.totalBytes)
      throw Object.assign(new Error('Name index project exceeds the limit'), { code: 'NAME_INDEX_LIMIT' });
    if (!previous && target.docs.size >= NAME_INDEX_LIMITS.documents)
      throw Object.assign(new Error('Too many name index documents'), { code: 'NAME_INDEX_LIMIT' });
    target.docs.set(payload.sceneId, {
      id: payload.sceneId,
      text: payload.text,
      revision: payload.revision,
      bytes: size,
    });
    target.bytes = nextBytes;
  }
  function compute() {
    generation++;
    const token = generation,
      owner = { projectId, configurationId, projectRevision, indexVersion, language };
    indexResult = undefined;
    if (!SUPPORTED_LANGUAGES.has(language) || !orthos || orthosStatus !== 'ok') {
      const value = {
        ...owner,
        status: SUPPORTED_LANGUAGES.has(language) ? 'unavailable' : 'disabled',
        consistencyRevision: `name:${configurationId}:${projectRevision}:${indexVersion}:${token}`,
        issues: [],
      };
      indexResult = value;
      return { token, value };
    }
    let wordCount = 0;
    for (const doc of documents.values()) {
      const matches = doc.text.matchAll(/[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*/gu);
      for (const _match of matches) {
        if (++wordCount > NAME_INDEX_LIMITS.totalWords)
          throw Object.assign(new Error('Name index word limit exceeded'), { code: 'NAME_INDEX_LIMIT' });
      }
    }
    const region = regionFor(language);
    const all = new Map(),
      dialogue = new Map();
    for (const doc of documents.values()) {
      const spans = directSpeechSpans(doc.text);
      let spanIndex = 0;
      for (const match of doc.text.matchAll(/[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*/gu)) {
        while (spanIndex < spans.length && spans[spanIndex].end <= match.index) spanIndex++;
        const word = match[0].normalize('NFC');
        all.set(word, (all.get(word) ?? 0) + 1);
        if (spanIndex < spans.length && match.index >= spans[spanIndex].start && match.index < spans[spanIndex].end)
          dialogue.set(word, (dialogue.get(word) ?? 0) + 1);
      }
    }
    dialogueOnly = new Set([...dialogue].filter(([word, count]) => count === all.get(word)).map(([word]) => word));
    const result = findNameVariants({
      documents: [...documents.values()].map(({ id, text }) => ({ id, text })),
      knownWords,
      isValidWord: (word, _region) => orthos.verdict(word, region).verdict !== 'error',
      options: { region: language, regions: [language], approvedPairs, maxIssues: NAME_INDEX_LIMITS.issues },
    });
    if (token !== generation) return { token, value: undefined };
    const value = {
      ...owner,
      status: 'ok',
      consistencyRevision: `name:${configurationId}:${projectRevision}:${indexVersion}:${token}`,
      issues: result.issues.map((issue) => ({
        ruleId: issue.ruleId,
        category: issue.category,
        severity: issue.severity,
        message: issue.message,
        shortMessage: issue.shortMessage,
        startOffset: issue.startOffset,
        endOffset: issue.endOffset,
        replacements: issue.replacements.map((row) => ({ value: row.value })),
        documentId: issue.documentId,
        expected: issue.expected,
        groupId: issue.groupId,
      })),
    };
    indexResult = value;
    return { token, value };
  }
  function commit(payload) {
    if (
      !staged ||
      !currentKey(payload) ||
      !Number.isSafeInteger(payload.projectRevision) ||
      payload.projectRevision < projectRevision ||
      !Number.isSafeInteger(payload.indexVersion) ||
      payload.indexVersion <= indexVersion
    ) {
      throw Object.assign(new Error('Stale name index commit'), { code: 'STALE_NAME_INDEX' });
    }
    if (staged.docs.size !== staged.expected)
      throw Object.assign(new Error('Incomplete name index'), { code: 'INCOMPLETE_NAME_INDEX' });
    documents = new Map([...staged.docs].map(([id, row]) => [id, { ...row }]));
    staged = undefined;
    projectRevision = payload.projectRevision;
    indexVersion = payload.indexVersion;
    generation++;
    return {
      accepted: true,
      status: 'pending',
      consistencyRevision: `pending:${configurationId}:${projectRevision}:${indexVersion}:${generation}`,
    };
  }
  function update(payload) {
    if (
      !currentKey(payload) ||
      !Number.isSafeInteger(payload.projectRevision) ||
      payload.projectRevision < projectRevision ||
      !Number.isSafeInteger(payload.indexVersion) ||
      payload.indexVersion <= indexVersion
    ) {
      throw Object.assign(new Error('Stale name index update'), { code: 'STALE_NAME_INDEX' });
    }
    const next = {
      docs: new Map([...documents].map(([id, row]) => [id, { ...row }])),
      bytes: [...documents.values()].reduce((sum, row) => sum + row.bytes, 0),
    };
    if (payload.action === 'remove') {
      if (!validId(payload.sceneId))
        throw Object.assign(new Error('Invalid name index scene'), { code: 'INVALID_NAME_DOCUMENT' });
      const old = next.docs.get(payload.sceneId);
      if (old) {
        next.docs.delete(payload.sceneId);
        next.bytes -= old.bytes;
      }
    } else addDocument(next, payload);
    documents = next.docs;
    projectRevision = payload.projectRevision;
    indexVersion = payload.indexVersion;
    generation++;
    return {
      accepted: true,
      status: 'pending',
      consistencyRevision: `pending:${configurationId}:${projectRevision}:${indexVersion}:${generation}`,
    };
  }
  function apply(payload) {
    if (!payload || typeof payload !== 'object')
      throw Object.assign(new Error('Invalid name index request'), { code: 'INVALID_NAME_INDEX' });
    if (payload.action === 'reset') return reset();
    if (payload.action === 'begin') return begin(payload);
    if (payload.action === 'document') {
      if (!staged || !currentKey(payload))
        throw Object.assign(new Error('Name index is not staging'), { code: 'STALE_NAME_INDEX' });
      addDocument(staged, payload);
      return { staged: true, documents: staged.docs.size };
    }
    if (payload.action === 'commit') return commit(payload);
    if (payload.action === 'update' || payload.action === 'remove') return update(payload);
    if (payload.action === 'cancel') {
      generation++;
      staged = undefined;
      indexResult = undefined;
      return { cancelled: true };
    }
    if (payload.action === 'check') {
      if (!currentKey(payload) || !validId(payload.sceneId))
        return { status: 'disabled', issues: [], consistencyRevision: 'none' };
      if (payload.projectRevision !== projectRevision || payload.indexVersion !== indexVersion)
        return {
          status: 'pending',
          issues: [],
          consistencyRevision: `pending:${configurationId}:${projectRevision}:${indexVersion}`,
        };
      if (!indexResult || indexResult.projectRevision !== projectRevision || indexResult.indexVersion !== indexVersion)
        return {
          status: 'pending',
          issues: [],
          consistencyRevision: `pending:${configurationId}:${projectRevision}:${indexVersion}`,
        };
      return {
        status: indexResult.status,
        consistencyRevision: indexResult.consistencyRevision,
        issues: indexResult.issues.filter((issue) => issue.documentId === payload.sceneId),
      };
    }
    if (payload.action === 'dialogue-words') {
      if (
        !currentKey(payload) ||
        payload.projectRevision !== projectRevision ||
        payload.indexVersion !== indexVersion ||
        !indexResult ||
        indexResult.projectRevision !== projectRevision ||
        indexResult.indexVersion !== indexVersion
      )
        return { status: 'pending', dialogueOnlyWords: [] };
      if (indexResult.status !== 'ok') return { status: indexResult.status, dialogueOnlyWords: [] };
      const words = Array.isArray(payload.words) ? payload.words : [];
      if (
        words.length > 5000 ||
        words.some((word) => typeof word !== 'string' || word.length > 100 || word !== word.normalize('NFC'))
      )
        throw Object.assign(new Error('Invalid dialogue word request'), { code: 'INVALID_NAME_INDEX' });
      return { status: 'ok', dialogueOnlyWords: words.filter((word) => dialogueOnly.has(word)) };
    }
    throw Object.assign(new Error('Unknown name index action'), { code: 'INVALID_NAME_INDEX' });
  }
  return Object.freeze({
    apply,
    compute,
    get owner() {
      return { projectId, configurationId, projectRevision, language };
    },
  });
}

if (parentPort) {
  let state,
    computeTimer,
    computeEpoch = 0,
    orthos = null,
    orthosStatus = 'missing';
  const initialized = loadOrthosArtifact()
    .then((result) => {
      orthosStatus = result.status;
      orthos = result.status === 'ok' ? result.engine : null;
      state = createNameIndexState({ orthos, orthosStatus });
    })
    .catch(() => {
      state = createNameIndexState({ orthos: null, orthosStatus: 'corrupt' });
    });
  parentPort.on('message', async (message) => {
    if (!message || typeof message.id !== 'string') return;
    try {
      await initialized;
      const { id, payload } = message;
      const result = state.apply(payload);
      parentPort.postMessage({ type: 'response', id, result });
      if (['begin', 'cancel', 'reset'].includes(payload.action)) {
        clearTimeout(computeTimer);
        computeTimer = undefined;
        computeEpoch++;
      }
      if (payload.action === 'commit' || payload.action === 'update' || payload.action === 'remove') {
        clearTimeout(computeTimer);
        const token = ++computeEpoch;
        const owner = state.owner;
        computeTimer = setTimeout(() => {
          try {
            const computed = state.compute();
            if (token === computeEpoch && computed.value)
              parentPort.postMessage({ type: 'index-result', result: computed.value });
          } catch (error) {
            if (token === computeEpoch)
              parentPort.postMessage({
                type: 'index-result',
                result: {
                  ...owner,
                  status: 'unavailable',
                  consistencyRevision: `unavailable:${owner.configurationId}:${owner.projectRevision}:${token}`,
                  issues: [],
                  errorCode: /^[A-Z][A-Z0-9_]{0,47}$/.test(error?.code ?? '') ? error.code : 'NAME_INDEX_FAILED',
                },
              });
          }
        }, 0);
      }
    } catch (error) {
      parentPort.postMessage({
        type: 'response',
        id: message.id,
        error: { code: /^[A-Z][A-Z0-9_]{0,47}$/.test(error?.code ?? '') ? error.code : 'NAME_INDEX_FAILED' },
      });
    }
  });
}
