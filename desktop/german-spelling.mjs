// German spelling adapter (de-DE, de-AT, de-CH) on Draftbound Orthos.
// Used by the utility process (desktop/language-utility.mjs), the backend worker thread (backend-worker.mjs) and the
// lexicon coverage worker (lexicon/coverage/worker.mjs). Never imported by the renderer.
// English stays on spell.mjs in every caller.
// A missing, corrupt or incompatible Orthos artifact never falls back to Hunspell: German then reports no
// misspellings and no suggestions, and the artifact status is shown in diagnostics.
//
// TEMPORARY QA SWITCH (native QA only, to be removed with the German Hunspell path, see reviews/I/report.txt step 6):
// the environment variable DRAFTBOUND_SPELLER_DE=hunspell routes German back to spell.mjs (Hunspell) for side-by-side
// QA. Unset or any other value means Orthos. It is not exposed in the UI.
import { loadOrthosArtifact, ORTHOS_ARTIFACT_PINS } from './orthos-loader.mjs';
// W6-N2 project words: generated forms and compounds with a project first part (see language-engine/project-forms.mjs).
import { rankTypoSuggestions } from '../language-engine/providers.mjs';
import {
  buildProjectOverlay,
  editDistance,
  FREQUENT_RANK,
  neighbourCollision,
  overlayCompoundSuggestions,
  projectInputRevision,
} from '../language-engine/project-forms.mjs';
// W6.3 (agent H): historische Schreibung (settings.historicalSpelling) on the word-level paths (batch, review).
import {
  historicalAccepts,
  normalizeHistoricalSpelling,
  orderHistoricalSuggestions,
} from '../language-engine/historical-spelling.mjs';
// W7 GL-7c: Kürzel mit Punkt („Dr.“) sind die einzige Eingabe mit Satzzeichen (der Punkt folgt im Text, Basis ohne Punkt).
import { kuerzelBasis, kuerzelBasisGross } from '../language-engine/orthos/gl7c-regeln.mjs';
import { createWordPattern, stripWordFormatCharacters } from '../language-engine/lexicons.mjs';

export const GERMAN_SPELLING_ENGINE = 'Draftbound Orthos';
export const MAX_GERMAN_SPELLING_WORDS = 15000;
// Regional hints per check (W6-R): soft 'info' verdicts for words valid only in another German region.
export const MAX_GERMAN_REGIONAL_HINTS = 5000;
const REGION_BY_LANGUAGE = new Map([
  ['de-DE', 'DE'],
  ['de-AT', 'AT'],
  ['de-CH', 'CH'],
]);
const UNAVAILABLE_ARTIFACT_STATUSES = new Set(['missing', 'corrupt', 'incompatible']);
// Same word rules as spell.mjs (checkSpelling / spellingSuggestions), so both engines see the same input contract.
const WORD = createWordPattern({ whole: true });
// W6-Stressfix F3: word length limits of this adapter. Over 100 units a word is not checked; over 80 no suggestion is asked.
const MAX_GERMAN_CHECK_WORD_UNITS = 100;
const MAX_GERMAN_SUGGESTION_WORD_UNITS = 80;
const MAX_ORTHOS_SUGGESTION_CACHE_ENTRIES = 4096;

export function isGermanLanguage(language) {
  return REGION_BY_LANGUAGE.has(language);
}

/** 'hunspell' only for the exact QA value; everything else is Orthos. */
export function germanSpellingModeFromEnv(env = process.env) {
  return env?.DRAFTBOUND_SPELLER_DE === 'hunspell' ? 'hunspell' : 'orthos';
}

function abortError() {
  const error = new Error('German spelling cancelled.');
  error.name = 'AbortError';
  return error;
}

// One regional hint of a verdict row: { word, regions, preferred? } (preferred only when the engine names one).
// A-R1: an advisory 'rare-word' verdict (valid word with a more usual neighbour, reason 'rare-word') carries kind: 'rare-word'.
// Regional hints keep the W6-R format without a kind field, so a missing kind means 'regional'.
function regionalHintOf(row) {
  const hint = { word: row.word, regions: [...row.validRegions] };
  if (row.preferred !== undefined) hint.preferred = row.preferred;
  if (row.reason === 'rare-word') hint.kind = 'rare-word';
  return hint;
}

// W6-Stressfix F3: a word over 100 units is not checked: it is neither a finding nor a confirmed word, and it is counted
// (skippedLongWords), so the other words of the passage are still checked. Strict callers keep the old rejection.
function validWords(words, { allowLong = false } = {}) {
  if (!Array.isArray(words) || words.length > MAX_GERMAN_SPELLING_WORDS)
    throw new Error('Maximal 15.000 Wörter pro Prüfung.');
  const checkable = new Set(),
    overlong = new Set();
  for (const word of words) {
    const lookupWord = typeof word === 'string' ? stripWordFormatCharacters(word).normalize('NFC') : word;
    // W7 GL-7c: Punktform („Dr.“) nur für Kürzel mit Punkt (kuerzelBasis); jede andere Form mit Punkt bleibt ungültig.
    if (
      typeof word !== 'string' ||
      (!WORD.test(word) && kuerzelBasis(word) === null && kuerzelBasisGross(word) === null) || // OT3 S2: „Evtl.“ am Satzanfang
      (word.length > MAX_GERMAN_CHECK_WORD_UNITS && !allowLong)
    )
      throw new Error('Ungültiges Wort.');
    if (lookupWord.length > MAX_GERMAN_CHECK_WORD_UNITS) overlong.add(lookupWord);
    else checkable.add(lookupWord);
  }
  return { words: [...checkable], skippedLongWords: overlong.size };
}

function morphologyTags(morphology, word) {
  const tags = new Set();
  for (const form of new Set([word, word.toLocaleLowerCase('de-DE')])) {
    for (const analysis of morphology.lookup(form)) tags.add(analysis.tag);
  }
  return [...tags];
}

function unavailableArtifactStatus(status) {
  return UNAVAILABLE_ARTIFACT_STATUSES.has(status) ? status : 'incompatible';
}

/**
 * @param {object} options
 * @param {object|null} options.orthos        Orthos engine (createOrthos result) or null when unavailable.
 * @param {string} options.status             Artifact status: 'ok' | 'missing' | 'corrupt' | 'incompatible'.
 * @param {string} options.artifactVersion    Pinned artifact version, for the engine label.
 * @param {'orthos'|'hunspell'} [options.mode] See germanSpellingModeFromEnv.
 * @param {{ checkSpelling: Function, spellingSuggestions: Function }} options.hunspell  spell.mjs functions (QA path only).
 */
export function createGermanSpelling({
  orthos = null,
  status = 'missing',
  artifactVersion = '',
  mode = 'orthos',
  hunspell,
  morphology = null,
} = {}) {
  const useHunspell = mode === 'hunspell';
  if (
    useHunspell &&
    (typeof hunspell?.checkSpelling !== 'function' || typeof hunspell?.spellingSuggestions !== 'function')
  ) {
    throw new TypeError('German spelling: hunspell functions are required for the QA switch');
  }
  const available = !useHunspell && orthos !== null;
  // Result engine name (Utility contract) and the versioned label for diagnostics.
  const engine = GERMAN_SPELLING_ENGINE;
  const engineLabel = useHunspell
    ? 'Hunspell (DRAFTBOUND_SPELLER_DE=hunspell)'
    : `${GERMAN_SPELLING_ENGINE} ${artifactVersion}`;
  // The dictionary and morphology engine are fixed for this adapter's lifetime. Cache only complete raw Orthos lists;
  // project overlays and historical ordering are deliberately applied after lookup on every request.
  const orthosSuggestionCache = new Map();

  function suggestOrthos(word, region, { limit, signal, budgetMs } = {}) {
    if (signal?.aborted) throw abortError();
    const normalizedLimit = limit ?? 8;
    const budgetKey = budgetMs === undefined ? 'default' : budgetMs;
    const key = JSON.stringify([word, region, normalizedLimit, budgetKey]);
    if (orthosSuggestionCache.has(key)) {
      const suggestions = orthosSuggestionCache.get(key);
      orthosSuggestionCache.delete(key);
      orthosSuggestionCache.set(key, suggestions);
      return { suggestions: suggestions.slice(), budgetHit: false };
    }

    const suggestions = orthos.suggest(word, region, {
      limit: normalizedLimit,
      signal,
      ...(budgetMs === undefined ? {} : { budgetMs }),
    });
    if (signal?.aborted) throw abortError();
    const budgetHit = orthos.suggestLastStats?.()?.budgetHit === true;
    if (!budgetHit && Array.isArray(suggestions)) {
      orthosSuggestionCache.set(key, suggestions.slice());
      if (orthosSuggestionCache.size > MAX_ORTHOS_SUGGESTION_CACHE_ENTRIES)
        orthosSuggestionCache.delete(orthosSuggestionCache.keys().next().value);
    }
    return { suggestions: Array.isArray(suggestions) ? suggestions.slice() : suggestions, budgetHit };
  }

  // Words checked for one language. Returns { dictionary, engine, misspelled } and, with Orthos, the optional
  // regionalHints: [{ word, regions, preferred?, kind? }] (only when there is at least one hint; at most 5,000 entries;
  // kind 'rare-word' (A-R1) marks an advisory rare-neighbour hint, otherwise the row is a regional hint).
  // misspelled = verdict 'error' only: a word valid in another German region is not an error any more (W6-R).
  // The project language is the primary region (de-DE -> DE, de-AT -> AT, de-CH -> CH). With { strict: true } the result
  // is the strict per-region check instead (see below).
  // { strict: true } (lexicon maintenance, the coverage oracle): strict validity in the language's own region (checkMany,
  // the pre-W6-R semantics), no regional hints. The editor paths use the default (tolerant) mode.
  // W6.3: historical = settings.historicalSpelling ('off' default). With a mode on, an accepted old form is not an error.
  async function checkSpelling(words, { language, signal, strict = false, overlay = null, historical = 'off' } = {}) {
    if (!isGermanLanguage(language)) throw new TypeError('German spelling: not a German language');
    if (signal?.aborted) throw abortError();
    if (useHunspell)
      return hunspell.checkSpelling({
        words: words.map((word) => stripWordFormatCharacters(word).normalize('NFC')),
        language,
      });
    const { words: unique, skippedLongWords } = validWords(words, { allowLong: strict !== true });
    if (!available)
      return {
        dictionary: language,
        engine,
        misspelled: [],
        status: 'unavailable',
        artifactStatus: unavailableArtifactStatus(status),
        checked: false,
      };
    const mode = normalizeHistoricalSpelling(historical);
    const keep = (word) => mode === 'off' || !historicalAccepts(word, mode);
    if (strict === true) {
      const misspelled = (
        unique.length
          ? orthos.checkMany(unique, REGION_BY_LANGUAGE.get(language), { signal, ...(overlay ? { overlay } : {}) })
          : []
      ).filter(keep);
      return { dictionary: language, engine, misspelled };
    }
    const rows = unique.length
      ? orthos.verdictMany(unique, REGION_BY_LANGUAGE.get(language), { signal, ...(overlay ? { overlay } : {}) })
      : [];
    const misspelled = [];
    const regionalHints = [];
    for (const row of rows) {
      if (row.verdict === 'error') {
        if (keep(row.word)) misspelled.push(row.word);
      } else if (row.verdict === 'info' && regionalHints.length < MAX_GERMAN_REGIONAL_HINTS)
        regionalHints.push(regionalHintOf(row));
    }
    const result = { dictionary: language, engine, misspelled };
    if (regionalHints.length > 0) result.regionalHints = regionalHints;
    // W6-Stressfix F3: aggregated count of overlong words that were not checked (not a provider failure).
    if (skippedLongWords > 0) result.skippedLongWords = skippedLongWords;
    return result;
  }

  // Suggestions for one word: { word, suggestions } with at most 8 entries.
  // W6-X: budgetMs (optional) is the nominal suggestion budget in milliseconds on the reference machine; the engine counts work, not time (suggest.mjs,
  // WORK_UNITS_PER_MS), so a list never depends on load. Interactive callers omit it (engine default, 100 ms);
  // batch and report callers (review.mjs) pass a larger budget, so that the list is not cut for rare, expensive words.
  async function spellingSuggestions({ word, language, signal, budgetMs, overlay = null, historical = 'off' } = {}) {
    if (!isGermanLanguage(language)) throw new TypeError('German spelling: not a German language');
    if (signal?.aborted) throw abortError();
    if (typeof word !== 'string' || !WORD.test(word)) throw new Error('Ungültiges Wort.');
    const lookupWord = stripWordFormatCharacters(word).normalize('NFC');
    if (useHunspell) {
      const result = await hunspell.spellingSuggestions({ word: lookupWord, language });
      return { ...result, word };
    }
    if (!available)
      return {
        word,
        suggestions: [],
        status: 'unavailable',
        artifactStatus: unavailableArtifactStatus(status),
        checked: false,
      };
    if (budgetMs !== undefined && (typeof budgetMs !== 'number' || !(budgetMs >= 0)))
      throw new RangeError('budgetMs must be a number >= 0');
    // W6-Stressfix F3: an overlong word gets an empty list at once (no Orthos call, no error, so no repeated IPC failure).
    if (lookupWord.length > MAX_GERMAN_SUGGESTION_WORD_UNITS) return { word, suggestions: [] };
    const { suggestions, budgetHit: baseBudgetHit } = suggestOrthos(lookupWord, REGION_BY_LANGUAGE.get(language), {
      limit: 8,
      signal,
      ...(budgetMs === undefined ? {} : { budgetMs }),
    });
    // P20 (P3): Zeitbudget aufgebraucht (auch bei den Teilaufrufen für Projektwörter): die Liste kann unvollständig sein und wird so ausgewiesen.
    let budgetHit = baseBudgetHit;
    const list = overlay
      ? projectSuggestions(lookupWord, language, suggestions, overlay, budgetMs, () => {
          budgetHit = true;
        })
      : suggestions.slice(0, 8);
    // W6.3: historical mode puts an accepted old form one edit away first (historical-spelling.mjs).
    const mode = normalizeHistoricalSpelling(historical);
    return {
      word,
      suggestions: (mode === 'off' ? list : orderHistoricalSuggestions(lookupWord, list, mode)).slice(0, 8),
      ...(budgetHit ? { budgetHit: true } : {}),
    };
  }

  // W6.3: dialect automatic rule inputs (valid word, frequency rank) for one language; null without Orthos.
  // GENRE-2: one object per language for the life of the adapter (the dictionary state is fixed at creation), so the functions keep their identity
  // and caches keyed by them (the neighbour guard of typo-neighbour.mjs) survive from one check to the next.
  // FEHLALARM-RK24N: the compound analysis of the engine needs the part-of-speech readings of a first part (adjective or adverb, no pronoun or auxiliary).
  if (available && morphology && typeof orthos.setPartOfSpeech === 'function')
    orthos.setPartOfSpeech((word) => morphologyTags(morphology, word));
  const dialectChecks = new Map();
  function dialectCheck(language) {
    if (!dialectChecks.has(language)) dialectChecks.set(language, buildDialectCheck(language));
    return dialectChecks.get(language);
  }
  function buildDialectCheck(language) {
    const region = REGION_BY_LANGUAGE.get(language);
    if (!region || useHunspell || !available) return null;
    const guard = formGuard(language);
    return Object.freeze({
      valid: (word) => {
        const v = orthos.verdict(word, region).verdict;
        return v === 'ok' || v === 'info';
      },
      rank: (word) => orthos.rankOf(word),
      ...(typeof orthos.analyze === 'function'
        ? {
            usesLowercaseFallback: (word) => {
              const analysis = orthos.analyze(word, region);
              return (
                analysis?.valid === true &&
                analysis.via === 'lowercase' &&
                analysis.form === word.toLocaleLowerCase(language)
              );
            },
            isUnlistedMisspelling: (word) => {
              const analysis = orthos.analyze(word, region);
              return analysis?.valid === false && analysis.status === 'misspelled' && analysis.via === null;
            },
          }
        : {}),
      compoundHead: (word) => {
        const analysis = orthos.analyze?.(word, region);
        return analysis?.via === 'compound' ? (analysis.parts?.at(-1) ?? null) : null;
      },
      // FEHLALARM-RK24N: the word begins a longer dictionary word (evidence for abbreviations, abbreviation-evidence.mjs).
      hasLongerWord: (word) => orthos.hasLongerWord(word),
      // Name genitive collision (see formGuard): the colliding frequent noun or null. Lets the provider apply the same guard
      // to a name recognised independently of the project words (Wikidata lists), not only to project forms.
      genitiveCollision: (form) => guard(form, { nounOnly: true }),
      // RK24b §4: Wortarten-Tags der Morphologie für den Stamm wie geschrieben und in Kleinschreibung (ohne Morphologie fehlt die Auskunft).
      ...(morphology ? { lesarten: (word) => morphologyTags(morphology, word) } : {}),
    });
  }

  // W6-N2: project words and compounds with a project first part join the Orthos list. Project candidates come first at
  // equal cost (rankTypoSuggestions: distance, then priority).
  function projectSuggestions(word, language, native, overlay, budgetMs, markBudgetHit = () => {}) {
    const region = REGION_BY_LANGUAGE.get(language);
    const compounds = overlayCompoundSuggestions(word, {
      overlay,
      check: (candidate) => orthos.check(candidate, region, { overlay }),
      // P20 (P3): dasselbe Zeitbudget wie beim Hauptaufruf (ohne Angabe der Standard der Engine).
      suggest: (tail) => {
        const result = suggestOrthos(tail, region, { limit: 6, ...(budgetMs === undefined ? {} : { budgetMs }) });
        if (result.budgetHit) markBudgetHit();
        return result.suggestions;
      },
    });
    const projectWords = rankTypoSuggestions(word, compounds, overlay.rankLexicon, language, { limit: 8 });
    if (projectWords.length === 0) return native.slice(0, 8);
    // Orthos order is kept; a project candidate goes before the first Orthos candidate that is further away (equal cost: project first).
    const distance = (value) => editDistance(word.toLocaleLowerCase(language), value.toLocaleLowerCase(language));
    const out = [];
    const seen = new Set();
    const push = (value) => {
      if (!seen.has(value) && out.length < 8) {
        seen.add(value);
        out.push(value);
      }
    };
    let next = 0;
    for (const candidate of projectWords) {
      const cost = distance(candidate);
      while (next < native.length && distance(native[next]) < cost) push(native[next++]);
      push(candidate);
    }
    while (next < native.length) push(native[next++]);
    return out;
  }

  // Frequency guard of generated project forms (W6-N2): a form one edit away from a frequent valid word (rank >= FREQUENT_RANK)
  // is dropped. Null for non-German languages, the QA switch and a missing artifact.
  function formGuard(language) {
    const region = REGION_BY_LANGUAGE.get(language);
    if (!region || useHunspell || !available) return null;
    const probe = (variant) => orthos.rankOf(variant) >= FREQUENT_RANK && orthos.check(variant, region);
    // Name genitives (Mias, Lukas'): the form is capitalised, so only a frequent common noun is a collision. neighbourCollision
    // hands over lower-case variants. With the morphology: the capitalised variant is a lemma noun (a SUB reading whose lemma is
    // the form itself: Mais, Reis, Atlas) and no proper-name reading (EIG: Roms, Adams, Davos) exists; inflected forms of
    // a noun (Kindes) and proper names are no collision (RK24k review: Toms must stay valid). Without the morphology the
    // case test stands in: valid capitalised and not valid in lower case.
    const commonNoun = (capitalised) => {
      if (orthos.check(capitalised, region) !== true) return false;
      if (!morphology)
        return orthos.check(capitalised.charAt(0).toLocaleLowerCase(language) + capitalised.slice(1), region) !== true;
      const readings = morphology.lookup(capitalised);
      return (
        readings.some((reading) => reading.tag.startsWith('SUB:') && reading.lemma === capitalised) &&
        !readings.some((reading) => reading.tag.startsWith('EIG:'))
      );
    };
    const nounProbe = (variant) =>
      orthos.rankOf(variant) >= FREQUENT_RANK &&
      commonNoun(variant.charAt(0).toLocaleUpperCase(language) + variant.slice(1));
    return (form, options) => neighbourCollision(form, options?.nounOnly === true ? nounProbe : probe);
  }

  // Project overlay of one input, cached per input revision (at most 4 entries). Null without project words.
  const overlays = new Map();
  function projectOverlay(lexicons, language) {
    if (!isGermanLanguage(language) || useHunspell || !available) return null;
    const key = projectInputRevision(lexicons, language);
    if (overlays.has(key)) return overlays.get(key);
    const overlay = buildProjectOverlay(lexicons, { language, formGuard: formGuard(language) });
    overlays.set(key, overlay);
    while (overlays.size > 4) overlays.delete(overlays.keys().next().value);
    return overlay;
  }

  return Object.freeze({
    mode: useHunspell ? 'hunspell' : 'orthos',
    status,
    engineLabel,
    available,
    checkSpelling,
    spellingSuggestions,
    formGuard,
    projectOverlay,
    dialectCheck,
    // Worker-owned export/style consumers share the already loaded artifact.
    // This object never crosses IPC into the renderer.
    typographyEngine: () => (available ? orthos : null),
  });
}

/**
 * One German adapter per process (worker thread): the artifact is loaded on the first German request and the result,
 * including a failed load, is cached for the lifetime of the process. There is no retry.
 * The options are injectable for tests; the defaults are the shipped artifact, process.env and spell.mjs (QA path only).
 */
export function createLazyGermanSpelling({
  env = process.env,
  load = loadOrthosArtifact,
  legacy = () => import('../spell.mjs'),
  // The compound rules of the speller read the part-of-speech readings (setPartOfSpeech), as in the utility process. Loaded with the artifact.
  loadMorphology = async () => (await import('./morphology-loader.mjs')).loadMorphologyArtifact(),
} = {}) {
  let pending;
  return function germanSpelling() {
    pending ??= (async () => {
      const mode = germanSpellingModeFromEnv(env);
      const hunspell = mode === 'hunspell' ? await legacy() : undefined;
      let artifact;
      try {
        artifact = await load();
      } catch {
        artifact = { status: 'corrupt' };
      }
      // Reuse the optional readings for compound decisions and contextual ranking.
      const morphology = artifact.engine
        ? ((await loadMorphology().catch(() => null))?.morphology ?? null)
        : null;
      const adapter = createGermanSpelling({
        orthos: artifact.engine ?? null,
        status: artifact.status ?? 'corrupt',
        artifactVersion: ORTHOS_ARTIFACT_PINS.artifactVersion,
        mode,
        hunspell: hunspell
          ? { checkSpelling: hunspell.checkSpelling, spellingSuggestions: hunspell.spellingSuggestions }
          : undefined,
        morphology,
      });
      async function contextualDialectCheck(language) {
        return morphology ? adapter.dialectCheck(language) : null;
      }
      return Object.freeze({ ...adapter, contextualDialectCheck });
    })();
    return pending;
  };
}

/**
 * The one process-wide German adapter (one per worker thread or utility process that imports this module).
 * Created at import, loads nothing until the first German request. The QA switch environment variable is read at that
 * first use (createLazyGermanSpelling keeps a reference to process.env and reads it inside the first call), not at import.
 * backend-worker.mjs and review.mjs use this instance, so the Orthos artifact is loaded once per worker thread.
 */
export const sharedGermanSpelling = createLazyGermanSpelling();
