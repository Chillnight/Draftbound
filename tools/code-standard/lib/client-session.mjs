// Measuring net: the real renderer client (public/language-client.mjs) on top of the real language utility (desktop/language-utility.mjs), without
// Electron. Every verdict comes from product code of the tree given as `root`:
//   F7             client.review() (windows, redeStart, lineStart, scene evidence, ownership by anchor, style pass)
//   live spelling  the sequence of public/annotations.js refresh(): word findings (client.spellBatch), 'spellingRanges', client.spellContext
//   live grammar   paragraph worker runtime plan -> client.checkParagraphJobs -> runtime apply -> normalizeInlineFindings (the worker branch of
//                  schedule(); schedule() itself needs the editor and its DOM), the follow-up steps of schedule() on the same cache (F10), or
//                  the window fallback of schedule() when the plan asks for it; userSteps() runs a script of user steps on one cache (F10 R1)
// Between client and utility sits the real host of the tree (desktop/language-host.mjs with its request validation, its queue limits and the
// utility process manager). Electron is replaced at two seams only: ipcMain (a map of the handlers the host binds) and utilityProcess.fork (a
// worker thread that runs desktop/language-utility.mjs, which supports both).
// Stand-ins, not product code: the channel names of desktop/preload.cjs and the order of the live calls named above (the editor and its DOM are
// not available). lib/driver-source.mjs pins the product source of every stretch repeated here; the run header says whether the tree still
// matches (driverSource). When it reports drift, this file has to follow the product before a number of the run is trusted.
// Not driven: the browser mode (server.mjs), an editor text of several scenes (chapter mode), edits while a check runs (stale answers).
// No text is logged. The caller owns the texts.
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { checkDriverSource } from './driver-source.mjs';
import { tally } from './findings.mjs';

const SCENE_ID = 's1';
const PROJECT_ID = 'p1';
const SESSION_EPOCH = 'measure-session';
const PROJECT_INCARNATION = 'measure-incarnation';
/** Distance of two carets inside a paragraph that is longer than one live window (the window is 11,000 units, 60 % of it before the caret). */
const LONG_PARAGRAPH_CARET_STEP = 5000;
/** Entries of the paragraph cache in the product (public/language-paragraph-worker.mjs, maxEntries); the runtime reports it as stats().maxEntries. */
const PARAGRAPH_CACHE_ENTRIES = 96;

/** What this driver does not drive; every run header repeats it, so no number is read as covering these ways. */
const NOT_MEASURED = Object.freeze([
  'browser mode (server.mjs, paragraph check over HTTP)',
  'editor text of several scenes (chapter mode: several scenes in one spellContext call)',
  'answers that arrive after an edit (stale requests), composition input',
  'the separate refresh of visible name-consistency hints',
  'native app (Electron windows, IPC transport)',
]);

/**
 * The window of the fallback reaches this far past the caret, and a window is never longer than WINDOW_MAX_UNITS
 * (inlineParagraphWindowBounds in public/language-paragraph-cache.mjs; pinned in driver-source.mjs).
 */
const WINDOW_REACH_AFTER_CARET = 800;
const WINDOW_MAX_UNITS = 11_000;

/** Checks the client sends side by side (mapWithConcurrency in checkParagraphJobs); the utility refuses more than eight queued requests. */
const CLIENT_CHECK_CONCURRENCY = 4;

/** Runs `task` over `items` with at most `limit` running at once; the results keep the order of the items. */
async function mapLimited(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await task(items[index], index);
      }
    })
  );
  return results;
}

const importFrom = (root, relative) => import(pathToFileURL(path.join(root, relative)).href);
const toBlocks = (text) => text.split('\n\n').map((part) => ({ runs: [{ text: part }] }));

/** Stands in for Electron's utilityProcess: the utility of the tree runs as a worker thread and speaks the same port protocol. */
const workerUtilityProcess = {
  fork(entryPoint, args) {
    const worker = new Worker(pathToFileURL(entryPoint), { workerData: { config: JSON.parse(args[0] ?? '{}') } });
    worker.kill = () => worker.terminate();
    return worker;
  },
};

/**
 * Starts the real language host of the tree without Electron and returns what desktop/preload.cjs exposes as window.writingDesktop.language.
 * Every request passes the validation and the queue of the host, like in the app.
 */
async function startHost(root) {
  const hostModule = await importFrom(root, 'desktop/language-host.mjs');
  const handlers = new Map();
  const host = hostModule.createLanguageHost({
    utilityProcess: workerUtilityProcess,
    sourceRoot: root,
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    trusted: () => {},
    getPreferences: () => ({ personalDictionary: [] }),
    setPreferences: async () => {},
    sendProgress: () => {},
  });
  const invoke = (name) => (payload) => handlers.get(`writing:language-${name}`)({}, payload);
  // 'restart' starts the utility and answers with its health; from then on the status holds the metadata of the running utility.
  await invoke('restart')();
  const status = await invoke('status')();
  return {
    api: {
      configure: invoke('configure'),
      check: invoke('check'),
      spellBatch: invoke('spell-batch'),
      cancel: invoke('cancel'),
      status: invoke('status'),
    },
    metadata: status?.service?.metadata ?? {},
    stop: () => host.shutdown(),
  };
}

/**
 * @typedef {object} JobTrace  one live grammar piece as the paragraph cache planned it
 * @property {number} offset          start of the piece text in the scene
 * @property {number} length          length of the piece text
 * @property {number} paragraphStart  start of the paragraph the piece judges
 * @property {number} paragraphEnd    end of that paragraph
 * @property {boolean} complete       false: the piece does not hold the whole paragraph with both neighbours
 * @property {string|null} partialReason
 * @property {string|null} fallback   reason of the window fallback of schedule() when the piece is such a window, else null
 */

/**
 * Opens one measuring session: one utility process, one client, one project with one scene.
 * @param {{root: string, language?: string, languageSettings?: object, onCheck?: (payload: object) => void,
 *   replicaForOldTrees?: boolean}} options
 *   onCheck sees every payload the client hands to api.check (for contract tests).
 *   replicaForOldTrees forces the entry that trees without client.checkParagraphJobs get (a test compares it with the export).
 */
export async function openClientSession({ root, language = 'de-AT', languageSettings = {}, onCheck, replicaForOldTrees = false } = {}) {
  if (typeof root !== 'string' || !root) throw new TypeError('root (tree) is required');
  const [clientModule, jobEngineModule, projectModule, trackerModule, workerModule, cacheModule, chunkModule, dialogueModule, evidenceModule, kinds, statusModule] =
    await Promise.all([
      importFrom(root, 'public/language-client.mjs'),
      importFrom(root, 'public/author-job-engine.mjs'),
      importFrom(root, 'language-project.mjs'),
      importFrom(root, 'language-engine/context/source-client.mjs'),
      importFrom(root, 'public/language-paragraph-worker.mjs'),
      importFrom(root, 'public/language-paragraph-cache.mjs'),
      importFrom(root, 'public/language-chunks.mjs'),
      importFrom(root, 'language-engine/dialect-dialogue.mjs'),
      importFrom(root, 'language-engine/old-spelling-evidence.mjs'),
      importFrom(root, 'language-engine/orthos-grammar/gleichwertig.mjs'),
      importFrom(root, 'public/grammar-status.mjs'),
    ]);
  /** Follow-up steps the client of the tree runs after one user step (F10, MAX_INLINE_FOLLOW_UP_STEPS); 0 for a tree before them. */
  const FOLLOW_UP_STEPS = Number.isSafeInteger(clientModule.MAX_INLINE_FOLLOW_UP_STEPS) ? clientModule.MAX_INLINE_FOLLOW_UP_STEPS : 0;
  const [grammarLoader, spellerLoader] = await Promise.all([
    importFrom(root, 'desktop/orthos-grammar-loader.mjs'),
    importFrom(root, 'desktop/orthos-loader.mjs'),
  ]);
  const run = jobEngineModule.createAuthorJobEngine();
  const host = await startHost(root);
  const driverSource = checkDriverSource(root);
  const project = {
    id: PROJECT_ID,
    language,
    languageSettings: projectModule.normalizeLanguageSettings({ spelling: true, ...languageSettings }),
    personalWords: [],
    dictionaries: [],
    world: [],
    approvedNamePairs: [],
    chapters: [{ id: 'c1', title: 'c1', scenes: [{ id: SCENE_ID, title: SCENE_ID, blocks: toBlocks('') }] }],
  };
  const scene = project.chapters[0].scenes[0];
  let generation = 1;
  /** Spans the grammar provider reported as not checked since the last takeUnchecked() (scene coordinates). */
  let unchecked = [];
  const takeUnchecked = () => {
    const spans = unchecked;
    unchecked = [];
    return spans;
  };

  const api = {
    ...host.api,
    check: async (payload) => {
      onCheck?.(payload);
      const result = await host.api.check(payload);
      // The grammar provider names the spans it could not check (partial result); kept in scene coordinates for the classification.
      for (const span of result?.providerStatus?.orthosGrammarMissing?.spans ?? [])
        if (Number.isSafeInteger(span?.start) && Number.isSafeInteger(span?.end))
          unchecked.push({ start: (payload.offset ?? 0) + span.start, end: (payload.offset ?? 0) + span.end, reason: String(span.reason ?? '') });
      return result;
    },
  };
  // The client reads window.writingDesktop.language once, when it is created.
  const previousWindow = globalThis.window;
  globalThis.window = { writingDesktop: { language: api } };
  const tracker = trackerModule.createSourceTracker({
    getSessionEpoch: () => SESSION_EPOCH,
    getProjectGeneration: () => generation,
    getSavedRevision: () => 1,
    getProjectIncarnation: () => PROJECT_INCARNATION,
  });
  const client = clientModule.createLanguageClient({
    background: { run: (operation, payload) => run(operation, payload) },
    getProject: () => project,
    getGeneration: () => generation,
    getScene: () => scene,
    getWorld: () => [],
    editor: null,
    getSession: () => SESSION_EPOCH,
    getProjectIncarnation: () => PROJECT_INCARNATION,
    getSourceTracker: () => tracker,
  });
  globalThis.window = previousWindow;
  // A tree from before the client exposed checkParagraphJobs: the desktop branch of that function is repeated here (one check per piece with
  // lineStart and the scene evidence, no redeStart). The run header names which entry was used.
  const useExport = typeof client.checkParagraphJobs === 'function' && !replicaForOldTrees;
  // F8: from F8a on the window path of schedule() carries the start state of direct speech (redeStartAt of the tree); an older tree has
  // neither the function nor the client line, and its window is driven without the value, as its client does.
  const windowRedeStart = (text, offset) =>
    typeof dialogueModule.redeStartAt === 'function' ? { redeStart: dialogueModule.redeStartAt(text, offset) } : {};
  const liveGrammarEntry = useExport ? 'client.checkParagraphJobs' : 'replica (tree without the export)';
  const checkPieces = useExport
    ? (jobs, options) => client.checkParagraphJobs(jobs, options)
    : (jobs, { sceneId, revision, checkScope, sourceIdentity, sceneText }) =>
        mapLimited(jobs, CLIENT_CHECK_CONCURRENCY, async (job) => {
          const checked = await client.check(job.text, {
            sceneId,
            revision,
            offset: job.offset,
            skipNameStructureReconcile: true,
            checkScope,
            sourceIdentity,
            lineStart: chunkModule.windowStartsAtLine(sceneText, job.offset),
            oldSpellingEvidence: evidenceModule.oldSpellingEvidence(sceneText),
          });
          return checked && Array.isArray(checked.issues)
            ? { jobId: job.id, status: 'ok', issues: checked.issues, providerStatus: checked.providerStatus }
            : { jobId: job.id, status: 'unavailable', checked: false, issues: [], providerStatus: checked?.providerStatus };
        });

  function setScene(text) {
    if (typeof text !== 'string') throw new TypeError('scene text must be a string');
    scene.blocks = toBlocks(text);
    generation++;
  }

  /** Scene coordinates and the fields a verdict consists of, the correction safety included; the same shape for every path (findings.mjs). */
  function slim(issue, start, end) {
    const replacements = Array.isArray(issue.replacements) ? issue.replacements : [];
    const flag = (value) => (typeof value === 'boolean' ? value : null);
    // F7 issues carry the safety of each replacement in the replacement, live findings in a list beside the values (replacementEditSafety).
    const editSafety = Array.isArray(issue.replacementEditSafety) ? issue.replacementEditSafety : replacements.map((value) => value?.editSafety);
    return {
      ruleId: String(issue.ruleId ?? ''),
      start,
      end,
      kind: kinds.findingKindOf(issue),
      inline: clientModule.isAcceptedInlineIssue(issue),
      certainty: issue.certainty ?? null,
      category: String(issue.category ?? ''),
      provider: String(issue.provider ?? ''),
      suggestions: (issue.suggestions ?? replacements)
        .map((value) => (typeof value === 'string' ? value : value?.value))
        .filter((value) => typeof value === 'string'),
      editSafety: editSafety.map((value) => (typeof value === 'string' ? value : null)),
      safety: typeof issue.safety === 'string' ? issue.safety : null,
      autoFixSafety: typeof issue.autoFixSafety === 'string' ? issue.autoFixSafety : null,
      isAutoFixSafe: flag(issue.isAutoFixSafe),
      canApply: flag(issue.canApply),
      safeAutoApply: flag(issue.safeAutoApply),
      confidence: typeof issue.confidence === 'number' ? issue.confidence : null,
    };
  }

  /** What client.review() says about its own list: cut, scenes left out, total only a lower bound (findings.mjs SUMMARY_FLAGS). */
  const summaryFlags = (summary) => ({
    truncated: summary?.truncated === true,
    omittedIssues: Number.isSafeInteger(summary?.omittedIssues) ? summary.omittedIssues : 0,
    skippedScenes: Number.isSafeInteger(summary?.skippedScenes) ? summary.skippedScenes : 0,
    lowerBound: summary?.totalIsLowerBound === true,
  });
  const reviewed = (result) => ({
    findings: result.chapters.flatMap((chapter) => chapter.issues).map((issue) => slim(issue, issue.sceneStartOffset, issue.sceneEndOffset)),
    providerStatus: result.providerStatus,
    flags: summaryFlags(result.summary),
  });

  /** F7 over the scene `text`: every finding the review list shows. */
  async function review(text) {
    setScene(text);
    takeUnchecked();
    const result = await client.review({ sceneIds: [SCENE_ID] });
    if (!result) throw new Error('review returned no result');
    return { ...reviewed(result), unchecked: takeUnchecked() };
  }

  /** F7 on the scene as it is now (after an edit through setScene). */
  const reviewCurrent = async () => {
    const result = await client.review({ sceneIds: [SCENE_ID] });
    if (!result) throw new Error('review returned no result');
    return reviewed(result);
  };

  /**
   * Counter-check only (not a product path): one part of the current scene checked with the values an F7 window gets (review scope, legacy
   * rules, redeStart, lineStart, scene evidence). It answers one question: does a verdict depend on how much text was checked together?
   */
  async function probeAsWindow(text, offset, length) {
    const part = text.slice(offset, offset + length);
    const checked = await client.check(part, {
      sceneId: SCENE_ID,
      revision: generation,
      legacy: true,
      offset,
      isLast: offset + length === text.length,
      skipNameStructureReconcile: true,
      checkScope: 'review',
      sourceIdentity: tracker.identityFor(project, scene),
      redeStart: dialogueModule.redeStartFuer(dialogueModule.redeZustandBei(text, offset), offset),
      lineStart: chunkModule.windowStartsAtLine(text, offset),
      oldSpellingEvidence: evidenceModule.oldSpellingEvidence(text),
    });
    takeUnchecked();
    return (checked?.issues ?? []).map((issue) => slim(issue, offset + issue.startOffset, offset + issue.endOffset));
  }

  /** Live spelling like public/annotations.js refresh(): the underlined places and the number of places left unjudged by the context step. */
  async function liveSpelling(text) {
    setScene(text);
    const annotations = await run('annotations', { text, project: { language, world: [], personalWords: [], dictionaries: [] } });
    const misspelled = new Set();
    for (let index = 0; index < annotations.unique.length; index += 5000) {
      const answer = await client.spellBatch(annotations.unique.slice(index, index + 5000), { contextual: true });
      if (!answer) throw new Error('spellBatch returned no result');
      for (const word of answer.misspelled) misspelled.add(word);
      for (const policy of answer.policies ?? []) {
        const word = policy.word.normalize('NFC');
        if (policy.runtimePolicy === 'WARN') misspelled.delete(word);
        else if (policy.runtimePolicy === 'FORBIDDEN_STANDARD_SPELLING') misspelled.add(word);
      }
    }
    const list = [...misspelled];
    const candidateRanges = annotations.spellCandidateOffsets;
    let offsets = await run('spellingRanges', { text, misspelled: list, candidateRanges, lines: true });
    let contextLimited = 0;
    if (offsets.lines?.count) {
      // refresh() hands over the scene spans of the editor text; here the editor text is the one scene of the session.
      let exempt = null;
      try {
        exempt = await client.spellContext({ text, lines: offsets.lines, words: list, scenes: [{ start: 0, end: text.length, sceneId: SCENE_ID }] });
      } catch {
        exempt = null;
      }
      // Like refresh(): without an answer every place stays with the word verdict and counts as not judged in context.
      contextLimited = exempt === null ? offsets.count : Number.isSafeInteger(exempt.kontextBegrenzt) ? exempt.kontextBegrenzt : 0;
      if (exempt?.length) offsets = await run('spellingRanges', { text, misspelled: list, candidateRanges, exemptRanges: exempt });
    }
    const findings = Array.from({ length: offsets.count }, (_, index) => ({
      ruleId: 'DB-LEX-SPELL-0001',
      start: offsets.starts[index],
      end: offsets.ends[index],
      kind: 'error',
      certainty: null,
      category: 'SPELLING',
      provider: 'live-spelling',
      suggestions: [],
    })).sort((a, b) => a.start - b.start || a.end - b.end);
    return { findings, contextLimited };
  }

  /** Carets that make the paragraph cache judge every non-empty paragraph of the scene, long paragraphs in several windows. */
  function caretsFor(text, maxWindow) {
    const carets = [];
    let start = 0;
    for (const part of text.split('\n\n')) {
      if (part.length > 0) {
        if (part.length <= maxWindow) carets.push(start);
        else for (let inside = 0; inside < part.length; inside += LONG_PARAGRAPH_CARET_STEP) carets.push(start + inside);
      }
      start += part.length + 2;
    }
    return carets;
  }

  /**
   * What schedule() hands to the paragraph worker: paragraphConfiguration() plus the scene. The revisions and ids are cache keys of the worker,
   * not inputs of a verdict, and every step here plans with a fresh runtime, so fixed values stand in for them.
   */
  function paragraphInput(text, revision, evidence) {
    const settings = project.languageSettings;
    return {
      ownerToken: 'measure-owner',
      projectId: PROJECT_ID,
      sceneId: SCENE_ID,
      language,
      configurationId: 'measure-configuration',
      configurationVersion: 1,
      sessionEpoch: SESSION_EPOCH,
      projectIncarnation: PROJECT_INCARNATION,
      configurationRevision: 'measure-revision',
      utilityIncarnation: 'measure-utility',
      worldRevision: 1,
      dictionaryRevision: 1,
      ignoreRevision: 1,
      historyRevision: 1,
      dialect: settings.dialect ?? (settings.dialectInDialogue === true ? 'dialogue-tolerant' : 'standard'),
      profile: settings.profile ?? 'FICTION',
      ruleRevision: 'draftbound-w6-inline',
      oldSpellingEvidence: evidence ? evidenceModule.evidenceCode(evidence) : null,
      revision,
      fromRevision: revision,
      previousText: text,
      text,
    };
  }

  /**
   * The condition under which schedule() leaves the paragraph worker and checks one window around the caret instead; null: worker branch.
   * A tree with follow-up steps (F10) keeps the window for a coverage limit only when the visible paragraphs do not fit the cache; a tree
   * before them takes the window for every coverage limit.
   */
  function fallbackReasonOf(batch) {
    const coverageWindow = batch?.coverageLimited === true && (FOLLOW_UP_STEPS === 0 || batch?.visibleExceedsCache === true);
    if (
      batch?.reason === 'source-size-limit' ||
      coverageWindow ||
      // F10 R1-2: a paragraph longer than the job window is visible or next to a planned piece (the field is missing in older trees).
      batch?.paragraphExceedsWindow === true ||
      batch?.status === 'unavailable' ||
      (batch?.status === 'partial' && batch?.complete !== true && !batch?.jobs?.length)
    )
      return batch?.reason ?? (batch?.paragraphExceedsWindow === true ? 'paragraph-exceeds-window' : batch?.coverageLimited ? 'coverage-limit' : 'partial-plan');
    return null;
  }

  /**
   * After a worker step schedule() starts a follow-up step when the batch left visible paragraphs out, every piece could be checked and (F10 R1-1)
   * the step lowered the number of unchecked visible paragraphs; a step without progress ends the chain.
   */
  const wantsFollowUp = (batch, applied) =>
    batch.coverageLimited === true &&
    applied.status !== 'unavailable' &&
    statusModule.grammarStatusOf(applied.providerStatus) !== 'unavailable' &&
    Number.isSafeInteger(applied.visibleUnchecked) &&
    applied.visibleUnchecked < batch.visibleUnchecked;

  /**
   * Live grammar over the whole scene, cold: every caret gets a fresh paragraph runtime (product limits), as when the scene is opened with the
   * caret there. So the list is not cut by the cap of 100 findings per scene; `capReached` counts the steps whose own list hit that cap.
   * Per caret the plan decides like in schedule(): the worker branch (pieces through client.checkParagraphJobs), or the window fallback (one
   * check of the window around the caret, strict binding) when the plan cannot cover what is visible: in a tree with follow-up steps when the
   * visible paragraphs do not fit the paragraph cache (several hundred very short lines) or (F10 R1-2) a paragraph longer than the job window is
   * visible or next to a planned piece, in an older tree already for more than twelve short paragraphs around the caret. `fallbacks` counts
   * those steps by reason. A follow-up step follows only a step that lowered the number of unchecked visible paragraphs (F10 R1-1).
   * Follow-up steps (F10): after a worker step that left visible paragraphs out, schedule() plans again on the same paragraph cache with the same
   * caret, at most MAX_INLINE_FOLLOW_UP_STEPS times per user step; here the same runtime plans again. Every step, window or follow-up, counts
   * in `steps`.
   * redeStartProbe: counter-check only. Pieces that begin inside direct speech are judged again through client.check with the redeStart that an
   * F7 window gets at the same place. This is not what the product does; it measures what the missing value changes.
   * The fallback window reaches 800 units past the caret (to the end of the paragraph when another paragraph follows). Where it ends inside
   * the caret paragraph (the last paragraph of a scene), one more step puts the caret 800 units before the end of the paragraph, so the
   * next window ends with the paragraph and no part of it stays unvisited. The first window is kept: it is what the product checks with the
   * caret at the start of that paragraph.
   * origins: for each finding key the indexes of the pieces (jobs) that reported it.
   * @returns {Promise<{findings: object[], jobs: JobTrace[], origins: [string, number[]][], capReached: number, steps: number, fallbacks: object,
   *   unchecked: object[]}>}
   */
  async function liveGrammar(text, { redeStartProbe = false } = {}) {
    setScene(text);
    const sourceIdentity = tracker.identityFor(project, scene);
    const revision = generation;
    const evidence = evidenceModule.oldSpellingEvidence(text);
    const base = paragraphInput(text, revision, evidence);
    // N-09: the configuration owner is read after each check, as schedule() reads currentOwner() after configure(). A fresh session is
    // configured by its first check; an owner read before it holds no revision, and the strict binding of a window would drop every finding
    // that carries one.
    const ownerNow = () => client.configurationSnapshot().languageOwner;
    const covered = new Set();
    // normalizeInlineFindings merges findings with one key inside a step (product behaviour); overlapping steps report a finding again.
    const byKey = new Map();
    const origins = new Map();
    /** Per paragraph start: how far the fallback windows that began in this paragraph have reached. */
    const windowReach = new Map();
    const followUps = new Set();
    const jobs = [];
    const fallbacks = {};
    takeUnchecked();
    let capReached = 0,
      steps = 0;
    const carets = caretsFor(text, 11_000);

    /** The piece of a batch that judged the place of a hit: the window of a long paragraph, else the paragraph of the piece. */
    const pieceHolds = (job, hit) =>
      job.partialReason === 'paragraph-exceeds-window'
        ? hit.start >= job.offset && hit.start < job.offset + job.text.length
        : hit.start >= job.paragraphStart && hit.start <= job.paragraphEnd;

    /** Keeps the hits of one step; `originOf` names the piece that reported a hit. */
    function record(hits, originOf) {
      for (const hit of hits) {
        const finding = slim(hit, hit.start, hit.end);
        const key = `${finding.ruleId}\u0000${finding.start}\u0000${finding.end}`;
        byKey.set(key, finding);
        origins.set(key, [...new Set([...(origins.get(key) ?? []), originOf(hit)])]);
      }
    }

    /** The window fallback of schedule() for the caret at carets[next]. */
    async function windowStep(next, caret, paragraphStart, paragraphEnd, fallback) {
      steps++;
      tally(fallbacks, fallback);
      const bounds = cacheModule.inlineParagraphWindowBounds(text, caret);
      const windowText = text.slice(bounds.start, bounds.end);
      const checked = await client.check(windowText, {
        sceneId: SCENE_ID,
        revision,
        offset: bounds.start,
        skipNameStructureReconcile: false,
        checkScope: 'inline',
        sourceIdentity,
        ...windowRedeStart(text, bounds.start),
        lineStart: chunkModule.windowStartsAtLine(text, bounds.start),
        oldSpellingEvidence: evidence,
        // Counter-check only (see redeStartProbe): the value an F7 window gets at the same place.
        ...(redeStartProbe ? { redeStart: dialogueModule.redeStartFuer(dialogueModule.redeZustandBei(text, bounds.start), bounds.start) } : {}),
      });
      if (!checked || !Array.isArray(checked.issues)) throw new Error('the window fallback of the live grammar check was not answered');
      if (checked.issues.length >= clientModule.MAX_INLINE_ISSUES_PER_SCENE) capReached++;
      const hits = clientModule.normalizeInlineFindings(checked.issues, {
        windowText,
        windowOffset: bounds.start,
        sceneTextLength: text.length,
        sceneText: text,
        sourceIdentity,
        owner: ownerNow(),
        strict: true,
      });
      // The window judges every paragraph that lies in it as a whole. Where it ends inside the caret paragraph, the caret moves on to the
      // end of the window (the next step plans again), until the paragraph is covered.
      if (bounds.end < paragraphEnd && bounds.end > caret) {
        let followUp = Math.max(caret + 1, Math.min(bounds.end + WINDOW_MAX_UNITS - WINDOW_REACH_AFTER_CARET, paragraphEnd - WINDOW_REACH_AFTER_CARET));
        // F10 R1: the next caret is the farthest one whose window still begins where this one ends, so that no stretch stays unvisited. A
        // window reaches back to a paragraph start or 11,000 units, but in the first paragraph of a text (no paragraph break before it) only
        // 1,800 units; there the next caret is nearer. The start of a window does not fall when the caret moves on, so a halving search finds it.
        const meets = (candidate) => cacheModule.inlineParagraphWindowBounds(text, candidate).start <= bounds.end;
        if (!meets(followUp)) {
          let low = caret + 1;
          let high = followUp - 1;
          while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (meets(middle)) low = middle;
            else high = middle - 1;
          }
          followUp = low;
        }
        followUps.add(followUp);
        carets.splice(next + 1, 0, followUp);
      }
      windowReach.set(paragraphStart, Math.max(windowReach.get(paragraphStart) ?? 0, bounds.end));
      for (let start = bounds.start; start < bounds.end; ) {
        const end = text.indexOf('\n\n', start);
        if (end < 0 || end > bounds.end) break;
        covered.add(start);
        start = end + 2;
      }
      if (bounds.end === text.length) covered.add(text.lastIndexOf('\n\n', bounds.end - 1) < bounds.start ? bounds.start : text.lastIndexOf('\n\n', bounds.end - 1) + 2);
      jobs.push({
        offset: bounds.start,
        length: windowText.length,
        paragraphStart: bounds.start,
        paragraphEnd: bounds.end,
        complete: false,
        partialReason: windowText.length < text.length ? fallback : null,
        fallback,
      });
      const windowIndex = jobs.length - 1;
      record(hits, () => windowIndex);
    }

    /** The worker branch of schedule() for one planned batch; returns the answer of apply. */
    async function workerStep(runtime, batch, input) {
      steps++;
      let rows = await checkPieces(batch.jobs, { sceneId: SCENE_ID, revision, checkScope: 'inline', sourceIdentity, sceneText: text });
      if (redeStartProbe)
        rows = await mapLimited(batch.jobs, CLIENT_CHECK_CONCURRENCY, async (job, index) => {
          const redeStart = dialogueModule.redeStartFuer(dialogueModule.redeZustandBei(text, job.offset), job.offset);
          if (!redeStart) return rows[index];
          const checked = await client.check(job.text, {
            sceneId: SCENE_ID,
            revision,
            offset: job.offset,
            skipNameStructureReconcile: true,
            checkScope: 'inline',
            sourceIdentity,
            redeStart,
            lineStart: chunkModule.windowStartsAtLine(text, job.offset),
            oldSpellingEvidence: evidence,
          });
          return { jobId: job.id, status: 'ok', issues: checked?.issues ?? [], providerStatus: checked?.providerStatus };
        });
      if (rows.some((row) => row.status !== 'ok')) throw new Error('a live grammar piece was not checked (status unavailable)');
      const providerStatus = rows.reduce((merged, row) => clientModule.mergeProviderStatus(merged, row.providerStatus), {});
      const applied = await runtime.handle({ type: 'apply', batchId: batch.batchId, response: { results: rows, providerStatus }, current: { ...input } });
      if (!applied.accepted) throw new Error(`live grammar batch not accepted: ${applied.status}`);
      if ((applied.issues?.length ?? 0) >= clientModule.MAX_INLINE_ISSUES_PER_SCENE) capReached++;
      const hits = clientModule.normalizeInlineFindings(
        (applied.issues ?? []).map((issue) => ({ ...issue, startOffset: issue.start, endOffset: issue.end })),
        { windowText: text, windowOffset: 0, sceneTextLength: text.length, sceneText: text, sourceIdentity, owner: ownerNow(), strict: false }
      );
      const firstIndex = jobs.length;
      for (const job of batch.jobs) {
        if (job.partialReason !== 'paragraph-exceeds-window') covered.add(job.paragraphStart);
        jobs.push({
          offset: job.offset,
          length: job.text.length,
          paragraphStart: job.paragraphStart,
          paragraphEnd: job.paragraphEnd,
          complete: job.complete === true,
          partialReason: job.partialReason ?? null,
          fallback: null,
        });
      }
      // A hit of a follow-up step can come from the cache (a piece of an earlier step): it keeps the piece that first reported it.
      record(
        hits.filter((hit) => {
          const index = batch.jobs.findIndex((job) => pieceHolds(job, hit));
          return index >= 0 || !origins.has(`${hit.ruleId}\u0000${hit.start}\u0000${hit.end}`);
        }),
        (hit) => firstIndex + Math.max(0, batch.jobs.findIndex((job) => pieceHolds(job, hit)))
      );
      return applied;
    }

    for (let next = 0; next < carets.length; next++) {
      const caret = carets[next];
      const before = text.lastIndexOf('\n\n', caret - 1);
      const paragraphStart = before < 0 ? 0 : before + 2;
      const after = text.indexOf('\n\n', caret);
      const paragraphEnd = after < 0 ? text.length : after;
      if (covered.has(paragraphStart) && caret === paragraphStart) continue;
      // A caret inside text that a fallback window of this paragraph already checked adds nothing (the follow-up caret is exempt: it is
      // there for the text after that window).
      if (!followUps.has(caret) && (windowReach.get(paragraphStart) ?? -1) > caret) continue;
      const runtime = workerModule.createLanguageParagraphWorkerRuntime();
      const input = { ...base, activeOffset: caret };
      try {
        // The user step (round 0) and the follow-up steps of schedule() (F10; none in a tree before them).
        for (let round = 0; round <= FOLLOW_UP_STEPS; round++) {
          const batch = await runtime.handle({ type: 'plan', input });
          const fallback = fallbackReasonOf(batch);
          if (fallback) {
            await windowStep(next, caret, paragraphStart, paragraphEnd, fallback);
            break;
          }
          if (!batch.jobs?.length) break;
          const applied = await workerStep(runtime, batch, input);
          if (!wantsFollowUp(batch, applied)) break;
        }
      } finally {
        runtime.close();
      }
    }
    const findings = [...byKey.values()].sort((a, b) => a.start - b.start || a.end - b.end || (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0));
    return { findings, jobs, origins: [...origins], capReached, steps, fallbacks, unchecked: takeUnchecked() };
  }

  /**
   * The list the live path keeps for the scene when every paragraph was visited once in text order by one paragraph cache (cap of 100 findings
   * per scene). Only meaningful for scenes whose paragraphs all stay in the cache (96 entries) and (F10 R1-2) where no plan asks for the window
   * next to a paragraph longer than the job window (the client keeps nothing there); `evicted` says whether that held.
   */
  async function liveGrammarKept(text) {
    // More paragraphs than cache entries: the cache drops the oldest paragraphs (before F10 R1 it also marked them unchecked again), so no
    // stable list of the whole scene exists.
    const paragraphs = text.split('\n\n').filter((part) => part.length > 0).length;
    if (paragraphs > PARAGRAPH_CACHE_ENTRIES) return { findings: [], evicted: true };
    setScene(text);
    const sourceIdentity = tracker.identityFor(project, scene);
    const revision = generation;
    const evidence = evidenceModule.oldSpellingEvidence(text);
    const runtime = workerModule.createLanguageParagraphWorkerRuntime();
    const base = paragraphInput(text, revision, evidence);
    let kept = [];
    for (const caret of caretsFor(text, 11_000)) {
      const input = { ...base, activeOffset: caret };
      // Every round caches the pieces it checked, so the number of rounds is bounded by the number of paragraphs.
      for (let round = 0; round <= paragraphs; round++) {
        const batch = await runtime.handle({ type: 'plan', input });
        // F10 R1-2: the client checks the window here and keeps nothing, so no list of one cache exists for this scene.
        if (batch.paragraphExceedsWindow === true) {
          runtime.close();
          return { findings: [], evicted: true };
        }
        kept = batch.cachedIssues ?? kept;
        if (!batch.jobs?.length) break;
        const rows = await checkPieces(batch.jobs, { sceneId: SCENE_ID, revision, checkScope: 'inline', sourceIdentity, sceneText: text });
        const applied = await runtime.handle({ type: 'apply', batchId: batch.batchId, response: { results: rows }, current: { ...input } });
        if (!applied.accepted) throw new Error(`live grammar batch not accepted: ${applied.status}`);
        kept = applied.issues ?? [];
        if (batch.jobs.every((job) => !job.complete)) break; // partial pieces are never cached; planning again would repeat them
      }
    }
    runtime.close();
    return { findings: kept.map((issue) => slim(issue, issue.start, issue.end)), evicted: false };
  }

  /** Whether the visible area is checked after a worker step: the count of the cache (F10 R1), else no visible paragraph was left out. */
  const visibleCoveredOf = (result, batch) =>
    Number.isSafeInteger(result?.visibleUnchecked) ? result.visibleUnchecked === 0 : batch?.coverageLimited !== true;

  /**
   * F10 R1-4: user steps on ONE paragraph cache, as schedule() runs them in the editor (liveGrammar() and the gate plan every caret on a fresh
   * cache and so never see what a move back does to a filled cache). A script entry opens the scene with the caret at `offset`, moves the
   * caret there, or types one character in front of it (the edit evidence of the editor: the cache plans incrementally, as for a keystroke).
   * Per user step: the steps of schedule() (one window, or the batch and its follow-up steps), the checks, the units checked, the reason of a
   * window, and whether the visible area is checked at the end (null after a window). The decisions are those of liveGrammar()
   * (fallbackReasonOf, wantsFollowUp); the checks go through the real client and utility; the findings are not kept.
   * @param {string} text  the scene when the script starts
   * @param {{action: 'open'|'move'|'type', offset: number}[]} script  offsets in the scene as it is at that entry
   * @returns {Promise<{action: string, steps: number, calls: number, units: number, window: string|null, visibleCovered: boolean|null}[]>}
   */
  async function userSteps(text, script) {
    const runtime = workerModule.createLanguageParagraphWorkerRuntime();
    const rows = [];
    let current = text;
    setScene(current);
    let previous = { text: current, revision: generation };
    try {
      for (const { action, offset } of script) {
        if (action === 'type') {
          current = `${current.slice(0, offset)}a${current.slice(offset)}`;
          setScene(current);
        }
        const revision = generation;
        const caret = action === 'type' ? offset + 1 : offset;
        const evidence = evidenceModule.oldSpellingEvidence(current);
        const sourceIdentity = tracker.identityFor(project, scene);
        const edit = { ...paragraphInput(current, revision, evidence), fromRevision: previous.revision, previousText: previous.text, activeOffset: caret };
        const row = { action, steps: 0, calls: 0, units: 0, window: null, visibleCovered: null };
        for (let round = 0; round <= FOLLOW_UP_STEPS; round++) {
          // A follow-up step is no edit: it plans the text of its user step again.
          const input = round === 0 ? edit : { ...edit, fromRevision: revision, previousText: current };
          const batch = await runtime.handle({ type: 'plan', input });
          // Every run of the timer of schedule() is a step, also one that finds nothing to check.
          row.steps++;
          const fallback = fallbackReasonOf(batch);
          if (fallback) {
            if (Number.isSafeInteger(batch?.batchId)) await runtime.handle({ type: 'cancel', batchId: batch.batchId });
            const bounds = cacheModule.inlineParagraphWindowBounds(current, caret);
            const checked = await client.check(current.slice(bounds.start, bounds.end), {
              sceneId: SCENE_ID,
              revision,
              offset: bounds.start,
              skipNameStructureReconcile: false,
              checkScope: 'inline',
              sourceIdentity,
              ...windowRedeStart(current, bounds.start),
              lineStart: chunkModule.windowStartsAtLine(current, bounds.start),
              oldSpellingEvidence: evidence,
            });
            if (!checked || !Array.isArray(checked.issues)) throw new Error('the window of a user step was not answered');
            Object.assign(row, { calls: row.calls + 1, units: row.units + bounds.end - bounds.start, window: fallback, visibleCovered: null });
            break;
          }
          if (!batch.jobs?.length) {
            row.visibleCovered = visibleCoveredOf(batch, batch);
            break;
          }
          const pieces = await checkPieces(batch.jobs, { sceneId: SCENE_ID, revision, checkScope: 'inline', sourceIdentity, sceneText: current });
          if (pieces.some((piece) => piece.status !== 'ok')) throw new Error('a piece of a user step was not checked (status unavailable)');
          const providerStatus = pieces.reduce((merged, piece) => clientModule.mergeProviderStatus(merged, piece.providerStatus), {});
          const applied = await runtime.handle({ type: 'apply', batchId: batch.batchId, response: { results: pieces, providerStatus }, current: { ...input } });
          if (!applied.accepted) throw new Error(`a batch of a user step was not accepted: ${applied.status}`);
          row.calls += batch.jobs.length;
          row.units += batch.jobs.reduce((sum, job) => sum + job.text.length, 0);
          row.visibleCovered = visibleCoveredOf(applied, batch);
          if (!wantsFollowUp(batch, applied)) break;
        }
        rows.push(row);
        previous = { text: current, revision };
      }
    } finally {
      runtime.close();
    }
    return rows;
  }

  /** What a run must name: kernel pin, speller version, engine version (measuring protocol). */
  function header() {
    return {
      kernelPin: grammarLoader.ORTHOS_GRAMMAR_PINS?.buildRevision ?? null,
      kernelSha256: grammarLoader.ORTHOS_GRAMMAR_PINS?.sha256 ?? null,
      spellerVersion: spellerLoader.ORTHOS_ARTIFACT_PINS?.artifactVersion ?? null,
      engineVersion: host.metadata?.engineVersion ?? null,
      region: language,
      liveGrammarEntry,
      host: 'desktop/language-host.mjs (request validation and queue of the product)',
      // 'pinned': the product code this driver repeats is the code it was written against (driver-source.mjs).
      driverSource: driverSource.status === 'pinned' ? 'pinned' : `drift: ${driverSource.drifted.map((row) => row.file).join(', ')}`,
      notMeasured: NOT_MEASURED,
    };
  }

  return {
    client,
    project,
    language,
    setScene,
    review,
    reviewCurrent,
    liveSpelling,
    liveGrammar,
    liveGrammarKept,
    userSteps,
    probeAsWindow,
    header,
    languageChunks: chunkModule.languageChunks,
    windowStartsAtLine: chunkModule.windowStartsAtLine,
    redeStartAt: (text, offset) => dialogueModule.redeStartFuer(dialogueModule.redeZustandBei(text, offset), offset),
    close: () => host.stop(),
  };
}
