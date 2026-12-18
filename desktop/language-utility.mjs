import { Worker, parentPort as nodeWorkerPort, workerData } from 'node:worker_threads';
import { createLanguageEngine, ENGINE_VERSION, MAX_ISSUES_PER_CHECK } from '../language-engine/index.mjs';
import { boundStyleResponse } from './style-transport-bounds.mjs';
import { normalizeCheckScope } from '../language-engine/rules.mjs';
import {
  STYLE_PIECE_MAX_UNITS,
  createStyleSessions,
  normalizeStyleSession,
} from '../language-engine/style-session.mjs';
// W6-Nacharbeit-3: an F7 style pass (checkScope 'style') sends a scene in pieces of at most 500,000 units with a styleSession
// { id, index, count, totalUnits }. This process collects the pieces in order and evaluates the whole scene once after the
// last piece, so runs and chains across piece boundaries are counted exactly and anchored to the scene text. The sessions
// live here, in the background process (Electron utility process or browser worker), never in the renderer or the HTTP
// thread. Other checks stay at 12,000 units.
const MAX_STYLE_PIECE_UNITS = STYLE_PIECE_MAX_UNITS;
const styleSessions = createStyleSessions();
// No timer is needed for idle sessions: createStyleSessions lazily expires them on the next piece and bounds retention to
// STYLE_SESSION_MAX_OPEN scenes, each with a declared maximum of 16,000,000 UTF-16 units. Configure, reset and shutdown
// also clear them explicitly.
import { checkSpelling, spellingSuggestions } from '../spell.mjs';
import {
  normalizeLanguageSettings,
  validateLanguageLexicons,
  projectLanguageLexicons,
  MAX_LANGUAGE_CONFIGURATION_UNITS,
  LANGUAGE_CONFIGURATION_CHUNK_UNITS,
} from '../language-project.mjs';
import { randomUUID } from 'node:crypto';
import { analyzeBlock, legacyCorrectionCovered } from '../review.mjs';
import { spansWithin } from '../language-engine/chat-context.mjs';
import { decideSpellingContext } from '../language-engine/spelling-context.mjs';
import { loadLexiconDelta } from './lexicon-delta.mjs';
import { loadSpellingPolicyBundle } from './spelling-policy-loader.mjs';
import { buildLexicon, normalizeLanguage, stripWordFormatCharacters } from '../language-engine/lexicons.mjs';
import { createAgreementRunner } from '../language-engine/agreement.mjs';
import { createSpellingPolicyRunner, rankSpellingSuggestions } from '../language-engine/spelling-policy.mjs';
import { createSpellingBatchRunner } from './spelling-batch.mjs';
import {
  addLanguageComponentDiagnostics,
  lexiconStatusFields,
  spellingPolicyStatusFields,
  morphologyStatusFields,
} from './language-diagnostics.mjs';
import { loadMorphologyArtifact } from './morphology-loader.mjs';
import { loadThesaurusArtifact } from './thesaurus-loader.mjs';
import { loadOrthosArtifact, ORTHOS_ARTIFACT_PINS } from './orthos-loader.mjs';
import { createGermanSpelling, germanSpellingModeFromEnv, isGermanLanguage } from './german-spelling.mjs';
import { MORPHOLOGY as SEED_MORPHOLOGY } from '../language-engine/lexicon-runtime.mjs';
// PG-3 (G-3/G-4): Orthos grammar in the utility. The core is loaded once per process (orthos-grammar-loader.mjs).
import { createOrthosGrammarProvider } from '../language-engine/orthos-grammar/provider.mjs';
import { loadOrthosGrammarKernel } from './orthos-grammar-loader.mjs';
import {
  collectDeclaredEntries,
  declaredBuffer,
  declaredRevision,
  assertDeclaredBufferSize,
} from '../language-engine/context/declared.mjs';
import { createConfigurationInterner, stableStringify } from '../language-engine/context/configuration-revision.mjs';
import { validateContextRequest } from '../language-engine/context/request.mjs';
import { answerFormsRequest, isFormsRequest } from '../language-engine/context/forms-view.mjs';
import { answerAlternativesRequest, isAlternativesRequest } from '../language-engine/context/alternatives-view.mjs';
import { LEXICAL_DATA_PINS } from '../language-engine/context/lexical-data.mjs';
import { istQuellidentitaet } from '../language-engine/context/contract.mjs';
import { normalizeOldSpellingEvidence } from '../language-engine/old-spelling-evidence.mjs';
import { languageFailureDetails } from './language-error.mjs';

const port =
  process.parentPort ??
  (nodeWorkerPort
    ? {
        postMessage: (message) => nodeWorkerPort.postMessage(message),
        on: (event, listener) => {
          if (event === 'message') nodeWorkerPort.on('message', (data) => listener({ data }));
          else nodeWorkerPort.on(event, listener);
          return port;
        },
      }
    : null);
if (!port) throw Error('Language service requires an owned parent port');
const startConfiguration = process.parentPort ? JSON.parse(process.argv[2]) : workerData?.config;
if (!startConfiguration || typeof startConfiguration !== 'object')
  throw Error('Language service configuration is missing');
// M5: start configurations of earlier versions carried the Java runtime selection. These keys are ignored explicitly; any other
// unknown key is rejected, so a misspelled option can never pass silently.
const DEPRECATED_START_KEYS = Object.freeze(['runtimeMode', 'systemJava', 'fallbackAllowed', 'java']);
if (Object.keys(startConfiguration).some((key) => !DEPRECATED_START_KEYS.includes(key)))
  throw Error('Unknown language service configuration key');
let stopping = false;
const tasks = new Map();
// PG-3 (G-3): every utility start creates a new incarnation; cfg-<n> is valid only within this incarnation (CONTEXT-DATENVERTRAG §10).
const utilityIncarnation = randomUUID();
const configurationRevisions = createConfigurationInterner();
const OFF_DECLARED = Object.freeze({ status: 'off', revision: 'off', buffer: new Uint8Array(0), entries: 0 });
let declaredState = OFF_DECLARED,
  configurationRevision = '',
  orthosLoaded = null;
// Loading the core starts at process start without delaying the readiness step; a failure yields a reason. There is no automatic
// retry: the restart button of the language settings replaces the whole process, which loads the core again.
let orthosLoading = null;
function kernelLaden() {
  if (!orthosLoading)
    orthosLoading = loadOrthosGrammarKernel()
      .catch(() => ({ status: 'unavailable', reason: 'loader', kernel: null }))
      .then((result) => {
        orthosLoaded = result;
        return result;
      });
  return orthosLoading;
}
kernelLaden();
let lexicons = { world: [], projectWords: [], personalWords: [] },
  settings = normalizeLanguageSettings(),
  configurationId = '';
let stagedConfiguration, configurationTimer;
let nameWorker,
  nameWorkerRequest = 0,
  nameWorkerOwner,
  nameWorkerSnapshot,
  nameWorkerTimer;
const nameWorkerRequests = new Map();

function clearNameIndexWorker() {
  clearTimeout(nameWorkerTimer);
  nameWorkerTimer = undefined;
  nameWorkerSnapshot = undefined;
  nameWorkerOwner = undefined;
  for (const [id, request] of nameWorkerRequests) {
    clearTimeout(request.timer);
    request.reject(Object.assign(Error('Name index reset'), { code: 'NAME_INDEX_RESET' }));
    nameWorkerRequests.delete(id);
  }
  const current = nameWorker;
  nameWorker = undefined;
  if (current) void current.terminate().catch(() => {});
}
function nameIndexWorker() {
  if (nameWorker) return nameWorker;
  const worker = new Worker(new URL('./name-index-worker.mjs', import.meta.url), {
    type: 'module',
    resourceLimits: { maxOldGenerationSizeMb: 512, maxYoungGenerationSizeMb: 64, stackSizeMb: 8 },
  });
  nameWorker = worker;
  worker.on('message', (message) => {
    if (message?.type === 'response' && typeof message.id === 'string') {
      const request = nameWorkerRequests.get(message.id);
      if (!request) return;
      nameWorkerRequests.delete(message.id);
      clearTimeout(request.timer);
      if (message.error)
        request.reject(
          Object.assign(Error('Name index request failed'), { code: message.error.code ?? 'NAME_INDEX_FAILED' })
        );
      else request.resolve(message.result);
      return;
    }
    if (message?.type === 'index-result' && message.result) {
      const result = message.result,
        owner = nameWorkerOwner;
      if (
        owner &&
        result.projectId === owner.projectId &&
        result.configurationId === owner.configurationId &&
        result.projectRevision === owner.projectRevision &&
        result.indexVersion === owner.indexVersion
      ) {
        clearTimeout(nameWorkerTimer);
        nameWorkerTimer = undefined;
        nameWorkerSnapshot = result;
      }
    }
  });
  const fail = () => {
    if (nameWorker !== worker) return;
    nameWorker = undefined;
    clearTimeout(nameWorkerTimer);
    nameWorkerTimer = undefined;
    for (const [id, request] of nameWorkerRequests) {
      clearTimeout(request.timer);
      request.reject(Object.assign(Error('Name index worker unavailable'), { code: 'NAME_INDEX_FAILED' }));
      nameWorkerRequests.delete(id);
    }
    if (nameWorkerOwner)
      nameWorkerSnapshot = {
        ...nameWorkerOwner,
        status: 'unavailable',
        consistencyRevision: `unavailable:${nameWorkerOwner.configurationId}:${nameWorkerOwner.projectRevision}:${nameWorkerOwner.indexVersion}`,
        issues: [],
      };
  };
  worker.on('error', fail);
  worker.on('exit', (code) => {
    if (code !== 0) fail();
  });
  return worker;
}
function requestNameIndexWorker(payload, { timeoutMs = 20_000 } = {}) {
  const worker = nameIndexWorker(),
    id = `n${++nameWorkerRequest}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      nameWorkerRequests.delete(id);
      reject(Object.assign(Error('Name index worker timed out'), { code: 'NAME_INDEX_TIMEOUT' }));
      if (nameWorker === worker) {
        nameWorker = undefined;
        clearTimeout(nameWorkerTimer);
        nameWorkerTimer = undefined;
        void worker.terminate().catch(() => {});
      }
      if (nameWorkerOwner)
        nameWorkerSnapshot = {
          ...nameWorkerOwner,
          status: 'unavailable',
          consistencyRevision: `unavailable:${nameWorkerOwner.configurationId}:${nameWorkerOwner.projectRevision}:${nameWorkerOwner.indexVersion}`,
          issues: [],
        };
    }, timeoutMs);
    timer.unref?.();
    nameWorkerRequests.set(id, { resolve, reject, timer });
    try {
      worker.postMessage({ id, payload });
    } catch (error) {
      clearTimeout(timer);
      nameWorkerRequests.delete(id);
      reject(error);
    }
  });
}
function armNameIndexWatchdog(owner) {
  clearTimeout(nameWorkerTimer);
  nameWorkerTimer = setTimeout(() => {
    if (nameWorkerOwner !== owner) return;
    const worker = nameWorker;
    nameWorker = undefined;
    nameWorkerSnapshot = {
      ...owner,
      status: 'unavailable',
      consistencyRevision: `unavailable:${owner.configurationId}:${owner.projectRevision}:${owner.indexVersion}`,
      issues: [],
    };
    if (worker) void worker.terminate().catch(() => {});
  }, 45_000);
  nameWorkerTimer.unref?.();
}
function currentNameIndexSnapshot(payload) {
  const owner = nameWorkerOwner;
  if (!owner || payload?.projectId !== owner.projectId || payload?.configurationId !== owner.configurationId)
    return { status: 'disabled', issues: [], consistencyRevision: 'none' };
  if (
    !nameWorkerSnapshot ||
    nameWorkerSnapshot.projectRevision !== payload.projectRevision ||
    nameWorkerSnapshot.indexVersion !== payload.indexVersion
  ) {
    return {
      status: 'pending',
      issues: [],
      consistencyRevision: `pending:${owner.configurationId}:${payload.projectRevision}:${payload.indexVersion}`,
    };
  }
  return nameWorkerSnapshot;
}
function nameIndexSceneIssues(payload) {
  const snapshot = currentNameIndexSnapshot(payload);
  if (snapshot.status !== 'ok') return { ...snapshot, issues: [] };
  return { ...snapshot, issues: snapshot.issues.filter((issue) => issue.documentId === payload.sceneId) };
}
async function readSceneNameHints(payload) {
  const owner = nameWorkerOwner, worker = nameWorker;
  const snapshot = currentNameIndexSnapshot(payload);
  if (snapshot.status === 'pending' && worker && owner?.projectRevision === payload.projectRevision && owner.indexVersion === payload.indexVersion) {
    // The commit acknowledges indexing before the worker publishes findings.
    // Wait for that publication without running another grammar or spelling pass.
    await new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        worker.off('message', published);
        worker.off('exit', finish);
        resolve();
      };
      const published = (message) => {
        if (nameWorkerOwner !== owner || (message?.type === 'index-result' &&
            message.result?.projectRevision === owner.projectRevision && message.result?.indexVersion === owner.indexVersion)) finish();
      };
      const timer = setTimeout(finish, 45_000);
      timer.unref?.();
      worker.on('message', published);
      worker.once('exit', finish);
    });
  }
  const result = nameIndexSceneIssues(payload);
  return { status: result.status, consistencyRevision: result.consistencyRevision, issues: result.issues.slice(0, 2000) };
}
async function nameIndexOperation(payload) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    !['begin', 'document', 'commit', 'update', 'remove', 'check', 'dialogue-words', 'cancel', 'reset'].includes(
      payload.action
    )
  )
    throw Object.assign(Error('Invalid name index request'), { code: 'INVALID_NAME_INDEX' });
  if (payload.action === 'reset') {
    clearNameIndexWorker();
    return { reset: true };
  }
  const currentProjectId = lexicons.projectId;
  if (
    typeof currentProjectId !== 'string' ||
    payload.projectId !== currentProjectId ||
    payload.configurationId !== configurationId
  )
    throw Object.assign(Error('Stale name index owner'), { code: 'STALE_NAME_INDEX' });
  if (
    !Number.isSafeInteger(payload.projectRevision) ||
    payload.projectRevision < 0 ||
    !Number.isSafeInteger(payload.indexVersion) ||
    payload.indexVersion < 0
  )
    throw Object.assign(Error('Invalid name index revision'), { code: 'INVALID_NAME_INDEX' });
  if (payload.action === 'cancel') {
    clearNameIndexWorker();
    return { cancelled: true };
  }
  if (payload.action === 'check') {
    if (typeof payload.sceneId !== 'string' || !payload.sceneId || payload.sceneId.length > 200)
      throw Object.assign(Error('Invalid name index scene'), { code: 'INVALID_NAME_INDEX' });
    return readSceneNameHints(payload);
  }
  if (payload.action === 'dialogue-words') {
    if (
      !Array.isArray(payload.words) ||
      payload.words.length > 5000 ||
      payload.words.some((word) => typeof word !== 'string' || word.length > 100)
    )
      throw Object.assign(Error('Invalid dialogue words'), { code: 'INVALID_NAME_INDEX' });
    return requestNameIndexWorker(payload);
  }
  if (payload.action === 'begin') {
    if (
      nameWorkerOwner?.projectId !== payload.projectId ||
      nameWorkerOwner?.configurationId !== payload.configurationId
    ) {
      clearNameIndexWorker();
    }
    nameWorkerOwner = {
      projectId: payload.projectId,
      configurationId: payload.configurationId,
      projectRevision: payload.projectRevision,
      indexVersion: payload.indexVersion,
      language: payload.language,
    };
    nameWorkerSnapshot = undefined;
  } else {
    if (
      !nameWorkerOwner ||
      nameWorkerOwner.projectId !== payload.projectId ||
      nameWorkerOwner.configurationId !== payload.configurationId
    )
      throw Object.assign(Error('Name index is not initialized'), { code: 'STALE_NAME_INDEX' });
    if (payload.action === 'commit' || payload.action === 'update' || payload.action === 'remove') {
      if (
        payload.projectRevision < nameWorkerOwner.projectRevision ||
        payload.indexVersion <= nameWorkerOwner.indexVersion
      )
        throw Object.assign(Error('Stale name index revision'), { code: 'STALE_NAME_INDEX' });
      nameWorkerOwner = {
        ...nameWorkerOwner,
        projectRevision: payload.projectRevision,
        indexVersion: payload.indexVersion,
      };
      nameWorkerSnapshot = undefined;
    }
  }
  const result = await requestNameIndexWorker(payload);
  if (payload.action === 'commit' || payload.action === 'update' || payload.action === 'remove')
    armNameIndexWatchdog(nameWorkerOwner);
  return result;
}

const delta = await loadLexiconDelta();
const spellingPolicyBundle = await loadSpellingPolicyBundle();
const spellingPolicyRunner = createSpellingPolicyRunner(spellingPolicyBundle);
// Morphology-backed comma/agreement rules; a missing/corrupt artifact leaves all other checks intact (status reported).
const morphologyArtifact = await loadMorphologyArtifact({
  reviewedRecords: [...SEED_MORPHOLOGY, ...(delta.morphology ?? [])],
});
// German spelling: Draftbound Orthos, loaded once. A missing/corrupt artifact leaves German spelling unavailable (no Hunspell fallback).
const orthosArtifact = await loadOrthosArtifact();
const registry = new Map();
let lexiconEpoch = 0;
const spellingLexicons = new Map();
function registeredLexicon(input, { language, fantasyEnabled = true }) {
  const key = language + '|' + fantasyEnabled;
  if (input !== lexicons)
    return buildLexicon(input, {
      language,
      fantasyEnabled,
      reviewedLookup: delta.lookup,
      formGuard: germanSpelling.formGuard(language),
    });
  if (!registry.has(key)) {
    const built = buildLexicon(input, {
      language,
      fantasyEnabled,
      reviewedLookup: delta.lookup,
      formGuard: germanSpelling.formGuard(language),
    });
    registry.set(key, Object.freeze({ ...built, signature: delta.runtimeVersion + '|' + lexiconEpoch + '|' + key }));
    while (registry.size > 4) registry.delete(registry.keys().next().value);
  }
  return registry.get(key);
}
function spellingLexicon(language, fantasyEnabled) {
  const key = language + '|' + fantasyEnabled;
  if (spellingLexicons.has(key)) {
    const cached = spellingLexicons.get(key);
    spellingLexicons.delete(key);
    spellingLexicons.set(key, cached);
    return cached;
  }
  const built = buildLexicon({}, { language, fantasyEnabled, reviewedLookup: delta.lookup });
  spellingLexicons.set(key, built);
  while (spellingLexicons.size > 10) spellingLexicons.delete(spellingLexicons.keys().next().value);
  return built;
}
const germanSpelling = createGermanSpelling({
  orthos: orthosArtifact.engine ?? null,
  status: orthosArtifact.status,
  artifactVersion: ORTHOS_ARTIFACT_PINS.artifactVersion,
  mode: germanSpellingModeFromEnv(process.env),
  hunspell: { checkSpelling, spellingSuggestions },
  morphology: morphologyArtifact.morphology ?? null,
});
// W6-Nacharbeit-2 (B): build the Orthos suggestion index in the background in slices (suggest.mjs prewarm); the utility
// process stays responsive, and a suggestion before the end builds on within its own time budget.
orthosArtifact.engine?.prewarmSuggest?.({ sliceMs: 8 })?.catch?.(() => {});
let thesaurusArtifactPromise;
const thesaurusFactory = () =>
  (thesaurusArtifactPromise ??= loadThesaurusArtifact({
    morphology: morphologyArtifact.morphology ?? null,
    synthesis: morphologyArtifact.synthesis ?? null,
    orthos: germanSpelling.typographyEngine(),
  }));
// English keeps spell.mjs (Hunspell); German goes to Orthos (or to Hunspell only under the temporary QA switch).
const nativeSpelling = {
  check: (words, { language, signal, overlay }) =>
    isGermanLanguage(language)
      ? germanSpelling.checkSpelling(words, { language, signal, overlay })
      : checkSpelling({ words, language }),
  suggest: ({ word, language, signal, overlay }) =>
    isGermanLanguage(language)
      ? germanSpelling.spellingSuggestions({ word, language, signal, overlay })
      : spellingSuggestions({ word, language }),
};
const runSpellingBatch = createSpellingBatchRunner({
  checkSpelling: async (words, { language, signal, overlay }) => {
    if (signal?.aborted) throw signal.reason ?? new DOMException('Cancelled', 'AbortError');
    return nativeSpelling.check(words, { language, signal, overlay });
  },
  lexiconFor: spellingLexicon,
  overlayFor: (language) =>
    isGermanLanguage(language)
      ? (registeredLexicon(lexicons, { language, fantasyEnabled: true }).projectOverlay ?? null)
      : null,
  dialectCheckFor: (language) => germanSpelling.dialectCheck(language),
  policyRunner: spellingPolicyRunner,
  revision: {
    lexicon: delta.runtimeVersion,
    spellingPolicy: spellingPolicyBundle.revision,
    germanSpelling: germanSpelling.engineLabel,
  },
});
function clearStagedConfiguration() {
  clearTimeout(configurationTimer);
  stagedConfiguration = undefined;
}
async function configure(payload) {
  styleSessions.clear(); // a new configuration ends every open F7 style session
  const data = typeof payload.data === 'string' ? JSON.parse(payload.data) : payload.data;
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    JSON.stringify(data).length > MAX_LANGUAGE_CONFIGURATION_UNITS
  )
    throw Error('Invalid configuration');
  const lexiconInput = data.lexiconSource
    ? { ...projectLanguageLexicons(data.lexiconSource), projectId: data.lexiconSource.projectId }
    : data.lexicons;
  const nextSettings = normalizeLanguageSettings(data.settings),
    nextLexicons = validateLanguageLexicons(lexiconInput),
    nextId = String(payload.configurationId).slice(0, 100);
  const projectChanged = lexicons.projectId !== nextLexicons.projectId;
  if (configurationId !== nextId || projectChanged) clearNameIndexWorker();
  // PG-3 (G-3): the core status is known before the revision is formed; on a project change the declaration buffer is released.
  await grammarKernelReady();
  if (projectChanged) releaseDeclared();
  declaredState = declaredFor(nextLexicons);
  settings = nextSettings;
  lexicons = nextLexicons;
  registry.clear();
  lexiconEpoch++;
  configurationId = nextId;
  engine?.updateConfiguration?.({ settings, lexicons });
  configurationRevision = configurationRevisions.revisionOf(
    stableStringify({
      contract: 2,
      settings: nextSettings,
      lexicons: nextLexicons,
      lexiconRevision: delta.runtimeVersion,
      spellingPolicy: spellingPolicyBundle.revision,
      kernel: kernelCanonical(),
      declared: declaredState.revision,
    })
  );
  return { configured: true, configurationId, configurationRevision, utilityIncarnation };
}
const send = (frame) => {
  if (!stopping || frame.type === 'stopped') port.postMessage({ protocol: 1, ...frame });
};
// PG-3 (G-3): Orthos grammar provider for the engine. The core loads in the background; until then the provider waits (status
// pending), afterwards it returns findings or the reason (unavailable). The declaration buffer is passed per call.
function createUtilityOrthosProvider(loading) {
  let inner = null,
    loaded = orthosLoaded;
  // PG-6: if the core is already loaded the provider is ready at once (the engine checks ready synchronously).
  const einrichten = (result) => {
    loaded = result;
    if (!inner && result.kernel) inner = createOrthosGrammarProvider({ kernel: result.kernel });
    return result;
  };
  if (orthosLoaded) einrichten(orthosLoaded);
  const ready = loading.then(einrichten);
  const unavailable = (reason) => ({
    status: 'unavailable',
    reason,
    partial: false,
    issues: [],
    missing: [],
    erklaerungFehlt: 0,
  });
  async function orthosGrammar(input = {}) {
    await ready;
    if (!inner) return unavailable(loaded?.reason ?? 'kernel');
    if (declaredState.status !== 'ok') return unavailable(`declared:${declaredState.status}`);
    return inner({ ...input, declared: declaredState.buffer });
  }
  Object.defineProperties(orthosGrammar, {
    ready: { enumerable: true, get: () => inner?.ready === true && declaredState.status === 'ok' },
    ruleIds: { enumerable: true, get: () => inner?.ruleIds ?? [] },
    revision: { enumerable: true, get: () => (inner ? `${inner.revision}|decl:${declaredState.revision}` : 'pending') },
    ruleTableHash: { enumerable: true, get: () => inner?.ruleTableHash ?? null },
  });
  return orthosGrammar;
}
let orthosProvider = null;
function orthosAnbieter() {
  if (!orthosProvider) orthosProvider = createUtilityOrthosProvider(kernelLaden());
  return orthosProvider;
}
// Deklarationspuffer des Projekts (declared.mjs): Grenzen je Eintrag, Gesamtzahl und Puffer; bei Überschreitung fail-closed.
function declaredFor(next) {
  try {
    const entries = collectDeclaredEntries(next);
    return {
      status: 'ok',
      revision: declaredRevision(entries),
      buffer: assertDeclaredBufferSize(declaredBuffer(entries)),
      entries: entries.length,
    };
  } catch (error) {
    return {
      status: error?.code ?? 'DECLARED_INVALID',
      revision: 'unavailable',
      buffer: new Uint8Array(0),
      entries: 0,
    };
  }
}
// Freigabe bei Projektwechsel: der Kern erhält einen leeren Deklarationspuffer, der alte Puffer wird im Kern verworfen.
function releaseDeclared() {
  orthosLoaded?.kernel?.releaseDeclared();
  declaredState = OFF_DECLARED;
}
async function grammarKernelReady() {
  return orthosLoading ? await orthosLoading : null;
}
function kernelCanonical() {
  const k = orthosLoaded?.kernel?.status;
  if (k?.ready)
    return { status: 'ok', abi: k.abi, buildRevision: k.buildRevision, ruleTableHash: k.ruleTable?.hash ?? null };
  return { status: orthosLoaded?.status ?? 'pending', reason: orthosLoaded?.reason ?? null };
}
function grammarStatus() {
  const k = orthosLoaded?.kernel?.status;
  return {
    utilityIncarnation,
    configurationRevision,
    orthosGrammar: {
      status: orthosLoaded ? (k?.ready ? 'ok' : 'unavailable') : 'pending',
      reason: orthosLoaded?.reason ?? null,
      abi: k?.abi ?? null,
      buildRevision: k?.buildRevision ?? null,
      ruleCount: k?.ruleTable?.count ?? null,
      memory: orthosLoaded?.kernel?.memory?.() ?? null,
    },
    declared: {
      status: declaredState.status,
      revision: declaredState.revision,
      bytes: declaredState.buffer.length,
      entries: declaredState.entries,
    },
  };
}
// Prüfung mit dem Konfigurationseigentümer: fremde Inkarnation oder Konfigurationsrevision ⇒ configuration-changed (F2-R01).
function assertCheckOwner(payload) {
  if (payload.sourceIdentity !== undefined && !istQuellidentitaet(payload.sourceIdentity)) throw Error('Invalid check');
  if (payload.utilityIncarnation !== undefined && payload.utilityIncarnation !== utilityIncarnation)
    throw Object.assign(Error('Configuration changed'), { code: 'CONFIGURATION_CHANGED' });
  if (payload.configurationRevision !== undefined && payload.configurationRevision !== configurationRevision)
    throw Object.assign(Error('Configuration changed'), { code: 'CONFIGURATION_CHANGED' });
}
// Antwort auf context-request (CONTEXT-DATENVERTRAG §5): der Kontextkern ist in dieser Stufe nicht eingebunden, daher meldet jede
// angeforderte Schicht „unavailable“ mit Grund. Keine Befunde, keine Rückfälle.
function contextResponse(request) {
  return {
    contract: 2,
    requestId: request.requestId,
    sourceIdentity: request.sourceIdentity,
    configurationId: request.configurationId,
    configurationRevision: request.configurationRevision,
    utilityIncarnation: request.utilityIncarnation,
    scope: { requested: request.scope.kind, delivered: 0 },
    layers: Object.fromEntries(
      request.layers.map((layer) => [layer, { status: 'unavailable', reason: 'context-core-not-integrated' }])
    ),
    views: {},
    diagnostics: { counts: {}, timingsMs: {} },
  };
}
// W8 M1-K: readings of word forms from the kernel of this process (no second instance). A pure read of the lexicon without
// project data (the kernel is asked without declared words); the source of the readings is the build of the core and the
// version of the dictionary.
async function answerForms(request, signal) {
  await grammarKernelReady();
  const kernel = orthosLoaded?.kernel ?? null;
  const source = `forms-1|${kernel?.status?.buildRevision ?? 'none'}|${LEXICAL_DATA_PINS.artifactVersion}`;
  return answerFormsRequest(request, {
    kernel,
    lexicalRevision: source.replace(/[^A-Za-z0-9|:._/+-]/gu, '_').slice(0, 200),
    signal,
  });
}
// W8 M2-A: readings, thesaurus and inflected forms for the alternatives of one word: a pure read, no project data. The thesaurus is
// loaded here on the first request of this scope (not tied to the author-style opt-in); the loader memoises it.
async function answerAlternatives(request, signal) {
  await grammarKernelReady();
  const kernel = orthosLoaded?.kernel ?? null;
  const source = `alternatives-1|${kernel?.status?.buildRevision ?? 'none'}|${LEXICAL_DATA_PINS.artifactVersion}`;
  return answerAlternativesRequest(request, {
    loadThesaurus: thesaurusFactory,
    kernel,
    lexicalRevision: source.replace(/[^A-Za-z0-9|:._/+-]/gu, '_').slice(0, 200),
    signal,
  });
}
function buildEngine() {
  return createLanguageEngine({
    lexiconFactory: registeredLexicon,
    agreementRunner: createAgreementRunner(delta.morphology),
    spellingPolicyRunner,
    syntaxChecker: morphologyArtifact.checker,
    thesaurusFactory,
    revisions: {
      hunspell:
        germanSpelling.mode === 'hunspell'
          ? 'draftbound-hunspell-de-en-20261005'
          : ORTHOS_ARTIFACT_PINS.artifactVersion + '|hunspell-en-20261005',
      reviewedLexicon: delta.runtimeVersion,
      spellingPolicy: spellingPolicyBundle.revision,
    },
    providers: {
      suggest: async (word, { language, signal, overlay }) => {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        return nativeSpelling.suggest({ word, language: language === 'en-US' ? 'en' : language, signal, overlay });
      },
      hunspell: async (words, { language, signal, overlay }) => {
        if (signal?.aborted) throw signal.reason;
        return nativeSpelling.check(words, { language: language === 'en-US' ? 'en' : language, signal, overlay });
      },
      dialectCheck: (language) => germanSpelling.dialectCheck(language),
      orthosGrammar: orthosAnbieter(),
    },
  });
}
// One engine per process, built on first use.
let engine = null;
function activeEngine() {
  engine ??= buildEngine();
  return engine;
}
async function execute(operation, payload, signal) {
  if (operation === 'configure') {
    clearStagedConfiguration();
    return configure(payload);
  }
  if (operation === 'configuration-begin') {
    if (
      typeof payload.configurationId !== 'string' ||
      payload.configurationId.length > 100 ||
      !Number.isSafeInteger(payload.totalUnits) ||
      payload.totalUnits < 1 ||
      payload.totalUnits > MAX_LANGUAGE_CONFIGURATION_UNITS
    )
      throw Error('Invalid configuration');
    clearStagedConfiguration();
    stagedConfiguration = { id: payload.configurationId, total: payload.totalUnits, length: 0, parts: [] };
    configurationTimer = setTimeout(clearStagedConfiguration, 30000);
    configurationTimer.unref();
    return { staged: true };
  }
  if (operation === 'configuration-chunk') {
    const staged = stagedConfiguration;
    if (
      !staged ||
      payload.configurationId !== staged.id ||
      payload.index !== staged.parts.length ||
      typeof payload.data !== 'string' ||
      payload.data.length > LANGUAGE_CONFIGURATION_CHUNK_UNITS ||
      staged.length + payload.data.length > staged.total
    )
      throw Error('Invalid configuration chunk');
    staged.parts.push(payload.data);
    staged.length += payload.data.length;
    clearTimeout(configurationTimer);
    configurationTimer = setTimeout(clearStagedConfiguration, 30000);
    configurationTimer.unref();
    return { staged: true };
  }
  if (operation === 'configuration-commit') {
    const staged = stagedConfiguration;
    if (!staged || payload.configurationId !== staged.id || staged.length !== staged.total)
      throw Error('Incomplete configuration');
    const data = staged.parts.join('');
    clearStagedConfiguration();
    return configure({ configurationId: payload.configurationId, data });
  }
  if (operation === 'configuration-cancel') {
    if (stagedConfiguration?.id === payload.configurationId) clearStagedConfiguration();
    return { cancelled: true };
  }
  if (operation === 'name-index') return nameIndexOperation(payload);
  if (operation === 'check') {
    // Teil 2: the scope is validated again at the worker boundary (undefined | inline | review | style).
    const checkScope = normalizeCheckScope(payload.checkScope);
    if (
      typeof payload.text !== 'string' ||
      payload.text.length > (checkScope === 'style' ? MAX_STYLE_PIECE_UNITS : 12000) ||
      !['de-AT', 'de-DE', 'de-CH', 'en', 'en-US'].includes(payload.language) ||
      typeof payload.sceneId !== 'string' ||
      payload.sceneId.length > 200 ||
      payload.configurationId !== configurationId
    )
      throw Error('Invalid check');
    if (
      !Number.isSafeInteger(payload.projectRevision) ||
      payload.projectRevision < 0 ||
      !Number.isSafeInteger(payload.indexVersion) ||
      payload.indexVersion < 0 ||
      payload.projectId !== lexicons.projectId ||
      (payload.offset !== undefined && (!Number.isSafeInteger(payload.offset) || payload.offset < 0))
    )
      throw Error('Invalid check revision');
    if (
      payload.redeStart !== undefined &&
      !(
        payload.redeStart &&
        typeof payload.redeStart === 'object' &&
        ['„', '»', '«', '“', '"'].includes(payload.redeStart.ch) &&
        Number.isSafeInteger(payload.redeStart.start) &&
        payload.redeStart.start < 0 &&
        payload.redeStart.start >= -1000000
      )
    )
      throw Error('Invalid check'); // RK24-Nacharbeit R2L-b
    if (payload.lineStart !== undefined && typeof payload.lineStart !== 'boolean') throw Error('Invalid check'); // GENRE: false = der Text beginnt mitten in einer Zeile
    if (payload.oldSpellingEvidence !== undefined && normalizeOldSpellingEvidence(payload.oldSpellingEvidence) === null)
      throw Error('Invalid check'); // DETERMINISMUS: Epochenevidenz der Szene (einmal je Szene bestimmt, wie redeStart ein Kontextwert des Aufrufers)
    assertCheckOwner(payload); // PG-3 (F2-R01): fremde Inkarnation oder Konfigurationsrevision wird abgewiesen
    if (payload.styleSession !== undefined) {
      if (checkScope !== 'style') throw Error('Invalid check');
      const piece = styleSessions.accept({
        owner: `${payload.configurationId}|${payload.projectId}`,
        sceneId: payload.sceneId,
        session: normalizeStyleSession(payload.styleSession),
        text: payload.text,
        offset: payload.offset ?? 0,
      });
      if (!piece.done)
        return {
          issues: [],
          providerStatus: { draftbound: 'ok' },
          styleSession: { pending: true, received: piece.received, count: piece.count },
        };
      const { styleSession: _session, ...scene } = payload;
      payload = { ...scene, text: piece.text, offset: 0 };
      if (signal.aborted) throw signal.reason ?? new DOMException('Cancelled', 'AbortError');
    }
    const nameSnapshot =
      checkScope === 'style'
        ? undefined
        : nameIndexSceneIssues({
            projectId: payload.projectId,
            configurationId: payload.configurationId,
            projectRevision: payload.projectRevision,
            indexVersion: payload.indexVersion,
            sceneId: payload.sceneId,
          });
    const windowStart = payload.offset ?? 0,
      windowEnd = windowStart + payload.text.length;
    const localNameIssues =
      nameSnapshot?.status === 'ok'
        ? nameSnapshot.issues
            .filter((issue) => issue.startOffset >= windowStart && issue.endOffset <= windowEnd)
            .map((issue) => ({
              ...issue,
              startOffset: issue.startOffset - windowStart,
              endOffset: issue.endOffset - windowStart,
            }))
        : [];
    // RK24o: THE context decision of this text (chat messages, abbreviation words, genre places), made once. The engine hands it to the grammar core, the
    // spelling provider and the local rules (input.contextDecision); the legacy rules below follow the same decision instead of a second opinion.
    const contextDecision =
      checkScope === 'style'
        ? null
        : decideSpellingContext(payload.text, {
            language: payload.language,
            lexicon: registeredLexicon(lexicons, {
              language: payload.language,
              fantasyEnabled: settings.fantasyLexicon !== false,
            }),
            dialect: settings.dialectInDialogue === true,
            redeStart: payload.redeStart ?? null,
            lineStart: payload.lineStart !== false,
            dialectCheck: isGermanLanguage(payload.language) ? germanSpelling.dialectCheck(payload.language) : null,
          });
    const enginePayload = { ...payload };
    delete enginePayload.windowBase;
    let result = await activeEngine().check({
      ...enginePayload,
      contextDecision, // always the decision made above (null in the style scope): a field of the request never survives
      profile: settings.profile,
      settings: { ...settings },
      checkScope,
      // Option A (G81 contract v2): only the live inline check (explicit scope, not legacy) leaves the spelling replacement lists to the suggestion request.
      // Always set here, so a field of the request never selects the mode.
      suggestionMode: checkScope === 'inline' && payload.legacy !== true ? 'on-demand' : 'eager',
      lexicons,
      consistencyIssues: localNameIssues,
      consistencyStatus: nameSnapshot?.status,
      consistencyRevision: nameSnapshot?.consistencyRevision,
      signal,
    });
    if (result?.providerStatus?.orthosGrammarPartial === true)
      result = {
        ...result,
        providerStatus: { ...result.providerStatus, orthosGrammarEingeschraenkt: true },
      };
    if (checkScope !== 'style')
      result = {
        ...result,
        consistencyRevision: nameSnapshot.consistencyRevision,
        nameHints: nameSnapshot.status === 'ok' ? nameSnapshot.issues : [],
      };
    result = addLanguageComponentDiagnostics(result, {
      reviewedLexicon: delta.status,
      spellingPolicy: spellingPolicyBundle.status,
      seedFallback: delta.status !== 'ok',
      grammarMorphology: morphologyArtifact.status,
      germanSpelling: isGermanLanguage(payload.language) ? germanSpelling.status : undefined,
      germanSpellingEngine: isGermanLanguage(payload.language) ? germanSpelling.engineLabel : undefined,
    });
    // Keep the engine's already selected findings (including spelling) first, and let legacy findings fill only the remaining budget.
    if (payload.legacy === true && checkScope !== 'style' && result.issues.length < MAX_ISSUES_PER_CHECK) {
      const paragraphs = payload.text.split('\n\n'),
        chapter = { id: payload.sceneId, title: '', blocks: paragraphs.map((text) => ({ runs: [{ text }] })) };
      let offset = 0;
      // RK24l/RK24o: the legacy rules follow the context decision made above (addresses, genre features, chat messages, abbreviations), not a second opinion.
      for (let index = 0; index < paragraphs.length && result.issues.length < MAX_ISSUES_PER_CHECK; index++) {
        const paragraphEnd = offset + paragraphs[index].length;
        const punctuationExempt = spansWithin(contextDecision.punctuationExempt, offset, paragraphEnd);
        for (const old of analyzeBlock(chapter, index, payload.language, { punctuationExempt })) {
          if (result.issues.length >= MAX_ISSUES_PER_CHECK) break;
          const ruleId = 'DB_LEGACY_' + old.rule.toUpperCase().replaceAll('-', '_'),
            category =
              old.kind === 'grammar'
                ? 'GRAMMAR'
                : old.kind === 'style'
                  ? 'STYLE'
                  : ['space-before-punctuation', 'space-after-punctuation', 'repeated-punctuation'].includes(old.rule)
                    ? 'PUNCTUATION'
                    : 'TYPOGRAPHY';
          const startOffset = offset + old.start,
            endOffset = offset + old.end;
          if (old.rule === 'sentence-start-capital' && contextDecision.sentenceStartExempt.has(startOffset)) continue;
          if (
            (index === 0 && payload.offset > 0 && old.rule === 'leading-space') ||
            (index === paragraphs.length - 1 && payload.isLast === false && old.rule === 'trailing-space')
          )
            continue;
          if (settings.profile === 'FICTION' && ['weil-word-order', 'repeated-punctuation'].includes(old.rule))
            continue;
          if (
            settings.disabledRules.includes(ruleId) ||
            settings.ignoredIssues.some(
              (row) =>
                row.ruleId === ruleId &&
                row.expected === old.expected &&
                (row.scope === 'project' || row.sceneId === payload.sceneId)
            )
          )
            continue;
          if (settings.disabledCategories.includes(category)) continue;
          if (category === 'STYLE' && !settings.styleChecks) continue;
          if (
            old.kind === 'grammar' &&
            legacyCorrectionCovered(result.issues, {
              startOffset,
              endOffset,
              expected: old.expected,
              suggestions: old.suggestions ?? (old.replacement === undefined ? [] : [old.replacement]),
            })
          )
            continue;
          if (
            result.issues.some(
              (item) => item.startOffset === startOffset && item.endOffset === endOffset && item.category === category
            )
          )
            continue;
          const isAutoFixSafe = false; // Existing spacing can be an intentional layout choice.
          result.issues.push({
            id: `${payload.sceneId}:${ruleId}:${startOffset}:${endOffset}`,
            ruleId,
            provider: 'draftbound-legacy',
            category,
            severity: 'suggestion',
            message: old.message,
            shortMessage: old.message,
            startOffset,
            endOffset,
            replacements: [...(old.suggestions ?? (old.replacement === undefined ? [] : [old.replacement]))].map(
              (value) => ({ value })
            ),
            language: payload.language,
            confidence: 0.65,
            source: 'Draftbound rule – contextual suggestion',
            isAutoFixSafe,
            safety: isAutoFixSafe ? 'SAFE' : old.replacement === undefined ? 'NO_AUTOFIX' : 'REVIEW_REQUIRED',
            canIgnore: true,
            canDisableRule: true,
            documentationId: 'legacy-' + old.rule,
            sceneId: payload.sceneId,
            revision: payload.revision,
          });
        }
        offset += paragraphs[index].length + 2;
      }
    }
    if (result.issues.length > MAX_ISSUES_PER_CHECK) result.issues.length = MAX_ISSUES_PER_CHECK;
    if (checkScope === 'style') result = boundStyleResponse(result);
    return result;
  }
  if (operation === 'context-request') {
    // PG-3 (G-3/G-4): Formprüfung und Konfigurationseigentümer vor jeder Antwort (CONTEXT-DATENVERTRAG §5, §11a).
    if (!validateContextRequest(payload).ok)
      throw Object.assign(Error('Invalid context request'), { code: 'INVALID_CONTEXT_REQUEST' });
    // W8 M1-K: the form list (scope word-forms) does not depend on the configuration, so it skips the owner check below;
    // it names the source of its readings in builds.lexical instead.
    if (isFormsRequest(payload)) return answerForms(payload, signal);
    // W8 M2-A: the alternatives of one word (scope alternatives) skip the owner check too; the thesaurus loads on the first request.
    if (isAlternativesRequest(payload)) return answerAlternatives(payload, signal);
    if (
      payload.utilityIncarnation !== utilityIncarnation ||
      payload.configurationId !== configurationId ||
      payload.configurationRevision !== configurationRevision
    )
      throw Object.assign(Error('Configuration changed'), { code: 'CONFIGURATION_CHANGED' });
    return contextResponse(payload);
  }
  if (operation === 'spell-batch') {
    if (
      typeof payload.configurationId !== 'string' ||
      payload.configurationId !== configurationId ||
      typeof payload.fantasyEnabled !== 'boolean' ||
      payload.fantasyEnabled !== (settings.fantasyLexicon !== false)
    )
      throw Object.assign(Error('Invalid spelling batch configuration'), { code: 'INVALID_SPELLING_BATCH' });
    return runSpellingBatch(
      {
        ...payload,
        historicalSpelling: settings.historicalSpelling,
        dialectInDialogue: settings.dialectInDialogue,
        ignoredSpellingWords: settings.ignoredSpellingWords,
        ignoredRegionalWords: settings.ignoredRegionalWords,
      },
      { signal, enabled: settings.spelling !== false && settings.spellCheck !== false }
    );
  }
  if (operation === 'suggest') {
    if (
      typeof payload.word !== 'string' ||
      payload.word.length > 100 ||
      !['de-AT', 'de-DE', 'de-CH', 'en', 'en-US'].includes(payload.language) ||
      (payload.contextText !== undefined &&
        (typeof payload.contextText !== 'string' || payload.contextText.length > 1000)) ||
      (payload.startOffset !== undefined &&
        (!Number.isSafeInteger(payload.startOffset) ||
          payload.startOffset < 0 ||
          typeof payload.contextText !== 'string' ||
          payload.startOffset + payload.word.length > payload.contextText.length)) ||
      (payload.contextText !== undefined && payload.startOffset === undefined)
    )
      throw Error('Invalid suggestion');
    const language = normalizeLanguage(payload.language),
      lookupWord = stripWordFormatCharacters(payload.word).normalize('NFC'),
      lexicon = registeredLexicon(lexicons, { language, fantasyEnabled: settings.fantasyLexicon !== false }),
      native = await nativeSpelling.suggest({
        word: lookupWord,
        language: language === 'en-US' ? 'en' : language,
        signal,
        overlay: lexicon.projectOverlay ?? null,
      });
    const policyTargets = spellingPolicyRunner.suggest(payload.word, {
      language,
      lexicon,
      contextText: payload.contextText,
      startOffset: payload.startOffset,
    });
    return {
      ...(native.status === 'unavailable'
        ? { status: 'unavailable', checked: false, artifactStatus: native.artifactStatus }
        : {}),
      word: payload.word,
      suggestions: rankSpellingSuggestions(lookupWord, policyTargets, native.suggestions, lexicon, language, {
        limit: 8,
        preserveProviderOrder: isGermanLanguage(language) && germanSpelling.mode !== 'hunspell',
        context: { contextText: payload.contextText, startOffset: payload.startOffset, dialectCheck: germanSpelling.dialectCheck(language) },
      }),
      // Option A: the work budget ran out, so the list may be incomplete (additive; only present when true).
      ...(native.budgetHit === true ? { budgetHit: true } : {}),
    };
  }
  if (operation === 'metadata') {
    if (
      !['de-AT', 'de-DE', 'de-CH', 'en', 'en-US'].includes(payload.language) ||
      !Array.isArray(payload.words) ||
      payload.words.length > 64 ||
      payload.words.some((word) => typeof word !== 'string' || word.length > 100)
    )
      throw Error('Invalid metadata request');
    return {
      runtimeVersion: delta.runtimeVersion,
      status: delta.status,
      words: delta.metadata(payload.words, {
        language: normalizeLanguage(payload.language),
        fantasyEnabled: settings.fantasyLexicon !== false,
      }),
    };
  }
  if (operation === 'health') {
    // The restart button replaces the whole process (language host), which loads the core again; health waits for that load.
    await grammarKernelReady();
    const { orthosGrammar } = grammarStatus();
    return {
      available: orthosGrammar.status === 'ok',
      grammar: { status: orthosGrammar.status, reason: orthosGrammar.reason },
    };
  }
  if (operation === 'status')
    return {
      grammarMorphology: morphologyStatusFields(morphologyArtifact),
      germanSpelling: {
        status: germanSpelling.status,
        engine: germanSpelling.engineLabel,
        artifactVersion: ORTHOS_ARTIFACT_PINS.artifactVersion,
      },
      utility: { rss: process.memoryUsage().rss, heapUsed: process.memoryUsage().heapUsed },
      configurationId,
      lexicon: { ...lexiconStatusFields(delta), revision: delta.runtimeVersion, registryEntries: registry.size },
      spellingPolicy: {
        ...spellingPolicyStatusFields(spellingPolicyBundle),
        revision: spellingPolicyBundle.revision,
        artifactVersion: spellingPolicyBundle.artifactVersion,
        policyCount: spellingPolicyBundle.policyCount,
        sourceCount: spellingPolicyBundle.sourceCount,
      },
      engineVersion: ENGINE_VERSION,
      grammarEngine: grammarStatus(),
    };
  if (operation === 'reset') {
    styleSessions.clear();
    clearNameIndexWorker();
    engine?.updateConfiguration?.({ settings, lexicons });
    return { reset: true };
  }
  throw Error('Unknown language operation');
}
port.on('message', async (event) => {
  const message = event.data;
  if (!message || message.protocol !== 1) return;
  if (message.type === 'shutdown') {
    stopping = true;
    styleSessions.clear();
    clearStagedConfiguration();
    clearNameIndexWorker();
    for (const controller of tasks.values()) controller.abort();
    port.postMessage({ protocol: 1, type: 'stopped' });
    process.exit(0);
    return;
  }
  if (message.type === 'cancel') {
    tasks.get(message.id)?.abort();
    return;
  }
  if (stopping || message.type !== 'request' || typeof message.id !== 'string') return;
  if (tasks.size >= 8) {
    send({ type: 'error', id: message.id, code: 'UTILITY_PROCESS_QUEUE_FULL' });
    return;
  }
  const controller = new AbortController();
  tasks.set(message.id, controller);
  send({ type: 'progress', id: message.id, progress: 0, phase: 'checking' });
  try {
    const result = await execute(message.operation, message.payload, controller.signal);
    if (!controller.signal.aborted) send({ type: 'result', id: message.id, result });
  } catch (error) {
    const failure = controller.signal.aborted
      ? { code: 'UTILITY_PROCESS_CANCELLED', causeName: 'AbortError' }
      : languageFailureDetails(error, message.operation);
    send({
      type: 'error',
      id: message.id,
      ...failure,
    });
  } finally {
    tasks.delete(message.id);
  }
});
send({
  type: 'ready',
  metadata: {
    service: 'Draftbound Language Engine',
    engineVersion: ENGINE_VERSION,
    protocol: 1,
    languages: ['de-AT', 'de-DE', 'de-CH', 'en-US'],
    ruleBaseline: 'Rat für deutsche Rechtschreibung 2024',
  },
});
