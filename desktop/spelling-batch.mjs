import {
  createWordPattern,
  normalizeLanguage,
  resolveLexiconEntry,
  stripWordFormatCharacters,
  tokenizeWords,
} from '../language-engine/lexicons.mjs';
// W6.3 (agent H): historische Schreibung and dialect in direct speech. The batch has no token offsets, so the caller passes
// dialogueOnlyWords (words that occur only inside direct speech); see reviews/H/report.txt (coordinator wiring).
// RK24-Nacharbeit R2: dieser Wortlistenweg bleibt für Aufrufer ohne Text bestehen. Die Live-Unterstreichung (annotations.js) sendet stattdessen
// contextLines (Absätze mit Treffern); die Rede-, Adress- und Projektwortform-Entscheidung trifft dann je Textstelle runHunspellProvider (wie F7).
// RK24-Nacharbeit R2L: Absätze über 12000 Einheiten kommen als begrenzte Prüfstücke (public/spell-pieces.mjs); ein Prüfstück, das mitten in
// einer Rede beginnt, trägt seinen Rede-Zustand in contextStates (gleiche Redeerkennung wie F7, dialect-dialogue.redeZustandBei).
import { historicalAccepts, normalizeHistoricalSpelling } from '../language-engine/historical-spelling.mjs';
import {
  acceptedDialectWord,
  klitikonEntscheidung,
  normalizeDialectSetting,
  normalizeRedeStart,
} from '../language-engine/dialect-dialogue.mjs';
// RK24-Nacharbeit R2: Die Entscheidung je Textstelle trifft dieselbe Speller-Funktion wie der Volltext (F7), nicht eine zweite Fassung.
import { runHunspellProvider } from '../language-engine/providers.mjs';
import { evidenceFromCode } from '../language-engine/old-spelling-evidence.mjs';

export const MAX_SPELLING_BATCH_WORDS = 5000;
// Absätze mit Treffern des Live-Pfads (contextLines): höchstens so viele Absätze und Einheiten je Anfrage. Die Einheitengrenze
// entspricht dem Prüfstück der Inline-Prüfung (12000); ein längerer Absatz wird nicht gesendet und bleibt beim Wortbefund.
export const MAX_SPELLING_CONTEXT_LINES = 250;
export const MAX_SPELLING_CONTEXT_UNITS = 12000;
const SUPPORTED_LANGUAGES = new Set(['de-AT', 'de-DE', 'de-CH', 'en', 'en-US']);
const GERMAN_ARTIFACT_STATES = new Set(['missing', 'corrupt', 'incompatible']);
const ORTHOS_ENGINE_LABELS = new Set(['Draftbound Orthos']);
const SPELLING_WORD = createWordPattern({ whole: true });

function batchWords(input) {
  if (
    !Array.isArray(input) ||
    input.length > MAX_SPELLING_BATCH_WORDS ||
    input.some((word) => typeof word !== 'string' || !word || word.length > 100 || !SPELLING_WORD.test(word))
  ) {
    throw new TypeError('Invalid spelling batch words');
  }
  const unique = new Map();
  for (const word of input) {
    const normalized = stripWordFormatCharacters(word).normalize('NFC');
    if (!normalized || normalized.length > 100 || !SPELLING_WORD.test(normalized))
      throw new TypeError('Invalid spelling batch word');
    if (!unique.has(normalized)) unique.set(normalized, normalized);
  }
  return [...unique.values()];
}
function ignoredWords(input, label) {
  if (input === undefined) return new Set();
  if (
    !Array.isArray(input) ||
    input.length > 10000 ||
    input.some((word) => typeof word !== 'string' || word.length > 100 || word !== word.normalize('NFC'))
  )
    throw new TypeError(`Invalid ${label}`);
  return new Set(input);
}

function misspelledSet(result) {
  const values = Array.isArray(result) ? result : Array.isArray(result?.misspelled) ? result.misspelled : [];
  return new Set(
    values
      .map((value) => (typeof value === 'string' ? value : value?.word))
      .filter((value) => typeof value === 'string' && value)
      .map((value) => value.normalize('NFC'))
  );
}

function unavailableGermanSpelling(result) {
  const artifactStatus = GERMAN_ARTIFACT_STATES.has(result?.artifactStatus) ? result.artifactStatus : 'incompatible';
  const engine = [result?.engine, result?.engineLabel].find((value) => ORTHOS_ENGINE_LABELS.has(value));
  const sourceDiagnostic = typeof result?.diagnostic === 'string' ? result.diagnostic.trim() : '';
  const diagnostic =
    sourceDiagnostic.slice(0, 240) ||
    'German spelling dictionary is ' + artifactStatus + '; dictionary words were not checked.';
  return {
    status: artifactStatus,
    artifactStatus,
    ...(engine ? { engine: engine.slice(0, 120) } : {}),
    diagnostic,
  };
}

// Optional regionalHints of a checkSpelling result (W6-R): rows with a string word, unchanged otherwise.
function regionalHintsOf(result) {
  const rows = Array.isArray(result?.regionalHints) ? result.regionalHints : [];
  return rows.filter((row) => row && typeof row.word === 'string' && row.word);
}

function checkAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error('Spelling batch cancelled.');
  error.name = 'AbortError';
  throw error;
}

function contextLinesOf(input) {
  if (input === undefined) return [];
  let units = 0;
  if (
    !Array.isArray(input) ||
    input.length > MAX_SPELLING_CONTEXT_LINES ||
    input.some(
      (line) => typeof line !== 'string' || line.includes('\n') || (units += line.length) > MAX_SPELLING_CONTEXT_UNITS
    )
  ) {
    throw new TypeError('Invalid spelling context lines');
  }
  return input;
}

// R2L: Rede-Zustand je Zeile (parallel zu contextLines): null oder { ch, start } mit start < 0 (Rede öffnete vor dem Textanfang der Zeile).
function contextStatesOf(input, count) {
  if (input === undefined) return Array.from({ length: count }, () => null);
  if (
    !Array.isArray(input) ||
    input.length !== count ||
    input.some((state) => state !== null && (normalizeRedeStart(state) === null || state.start < -1000000))
  ) {
    throw new TypeError('Invalid spelling context states');
  }
  return input.map((state) => (state === null ? null : normalizeRedeStart(state)));
}

// GENRE: Zeilenanfang je Zeile (parallel zu contextLines): true (Standard) oder false, wenn die Zeile ein Prüfstück mitten in einem Absatz ist.
function contextLineStartsOf(input, count) {
  if (input === undefined) return Array.from({ length: count }, () => true);
  if (!Array.isArray(input) || input.length !== count || input.some((value) => typeof value !== 'boolean'))
    throw new TypeError('Invalid spelling context line starts');
  return input;
}

// speller-genre (GEN-ALT): Epochenevidenz der ganzen Szene (evidenceCode 0 bis 7), für jedes Prüfstück gleich und gleich dem F7-Wert; fehlt sie, gilt die des Absatztextes.
function contextOldSpellingOf(input) {
  if (input === undefined) return null;
  if (evidenceFromCode(input) === null) throw new TypeError('Invalid spelling context old spelling evidence');
  return input;
}

// Urteil je Absatz (Zeilentext) und Konfiguration: Anfangsstellen der Wörter, die der Volltext-Speller dort als Fehler meldet.
// Das Urteil hängt nur vom Absatztext und der Konfiguration ab (Sprache, Fantasy, Rede-Einstellung, Schreibmodus, Projektlexikon);
// bei einer neuen Konfiguration ändert sich die Signatur, ein Eintrag wird nie für eine andere Konfiguration verwendet.
const MAX_CONTEXT_CACHE_UNITS = 2000000;
function createVerdictCache() {
  return { map: new Map(), units: 0, ids: new WeakMap(), nextId: 1 };
}
function objectId(cache, value) {
  if (!value || typeof value !== 'object') return 0;
  if (!cache.ids.has(value)) cache.ids.set(value, cache.nextId++);
  return cache.ids.get(value);
}
// R2L: Fingerabdruck des Projektlexikons (Basen des Overlays), je Overlay-Objekt einmal berechnet (FNV-1a, 32 Bit).
const OVERLAY_PRINTS = new WeakMap();
function overlayPrint(overlay) {
  if (!overlay || typeof overlay !== 'object') return '-';
  let print = OVERLAY_PRINTS.get(overlay);
  if (print === undefined) {
    let hash = 0x811c9dc5;
    const bases = Array.isArray(overlay.bases) ? overlay.bases : [];
    for (const base of bases) {
      const value = String(base);
      for (let i = 0; i < value.length; i++) {
        hash ^= value.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
      }
      hash ^= 0xff;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    print = bases.length + ':' + hash.toString(16);
    OVERLAY_PRINTS.set(overlay, print);
  }
  return print;
}
function cacheRemember(cache, key, value) {
  cache.map.set(key, value);
  cache.units += key.length;
  for (const [oldKey] of cache.map) {
    if (cache.units <= MAX_CONTEXT_CACHE_UNITS) break;
    cache.units -= oldKey.length;
    cache.map.delete(oldKey);
  }
}

/**
 * RK24-Nacharbeit R2: Stellen der Absätze, an denen ein Wort des Wortbefunds KEIN Rechtschreibfehler ist (Rede, Adresse,
 * Projektwortform, lateinisches Zitat, Punktform und Zusammensetzung). Die Entscheidung trifft runHunspellProvider, also dieselbe
 * Funktion wie die Volltextprüfung; hier laufen nur die Absätze mit Treffern, ein unveränderter Absatz kommt aus dem Urteilsspeicher.
 * R2L: Eine Zeile kann ein Prüfstück eines langen Absatzes sein; states[i] ist dann der Rede-Zustand an ihrem Anfang. Der Speicher
 * schlüsselt nach Konfiguration, Rede-Zustand und Text; Zeilen mit Rede-Zustand laufen einzeln, die übrigen gemeinsam.
 * Rückgabe: je Zeile eine flache Liste start,end,start,end,… (UTF-16-Stellen in der Zeile) oder null, wenn die Speller-Prüfung nicht
 * möglich war (dann bleibt der Wortbefund).
 */
async function contextExemptions(
  lines,
  states,
  lineStarts,
  targets,
  {
    cache,
    signature,
    language,
    lexicon,
    overlay,
    checkSpelling,
    historicalMode,
    dialectOn,
    dialectCheck,
    oldSpelling,
    signal,
  }
) {
  const keyOf = (line, state, lineStart) =>
    signature + '\n' + (state ? state.ch + state.start : '') + (lineStart ? '' : '\u0001') + '\n' + line;
  const items = lines.map((line, index) => ({
    line,
    state: states[index] ?? null,
    lineStart: lineStarts[index] !== false,
  }));
  const verdicts = new Map();
  const missing = new Map();
  for (const item of items) {
    const key = keyOf(item.line, item.state, item.lineStart);
    if (verdicts.has(key) || missing.has(key)) continue;
    if (cache.map.has(key)) {
      const known = cache.map.get(key);
      cache.map.delete(key);
      cache.map.set(key, known); // zuletzt benutzt
      verdicts.set(key, known);
    } else missing.set(key, item);
  }
  // Fehlerstellen (Anfangsoffsets) von text; null, wenn der Speller nicht antwortete.
  const judge = async (text, redeStart, lineStart = true) => {
    let result;
    try {
      result = await runHunspellProvider(text, {
        language,
        lexicon: overlay ? { ...lexicon, projectOverlay: overlay } : lexicon,
        hunspell: (words, options) =>
          checkSpelling(words, {
            language: options.draftboundLanguage === 'en-US' ? 'en' : options.draftboundLanguage,
            draftboundLanguage: options.draftboundLanguage,
            signal: options.signal,
            ...(options.overlay ? { overlay: options.overlay } : {}),
          }),
        historical: historicalMode,
        dialect: dialectOn,
        dialectCheck,
        ...(oldSpelling === null ? {} : { oldSpellingEvidence: evidenceFromCode(oldSpelling) }),
        maxIssues: 1000000,
        nurUrteil: true, // nur Fehler und Stellen, keine Meldungstexte und Vorschläge
        redeStart,
        lineStart,
        signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError' || signal?.aborted) throw error;
      return null;
    }
    // A supplementary run that failed (English, stretched words, SP-FA) released nothing: the judgment keeps the finding, exactly as F7 does (status
    // unavailable there), so live and F7 agree. It is incomplete, so it is used but not remembered (`complete` false): the next run checks again.
    if (result?.status !== 'ok') return null;
    const errors = new Set();
    for (const issue of result.issues ?? [])
      if (issue?.ruleId === 'DB-LEX-SPELL-0001' && issue.severity === 'error') errors.add(issue.startOffset);
    errors.complete = !(result.supplementaryCheckFailures > 0);
    return errors;
  };
  const startsOf = (line, errors, base) => {
    const starts = [];
    for (const token of tokenizeWords(line))
      if (errors.has(base + token.startOffset)) starts.push(token.startOffset);
    return starts;
  };
  const plain = [...missing].filter(([, item]) => !item.state && item.lineStart);
  if (plain.length) {
    const errors = await judge(plain.map(([, item]) => item.line).join('\n'), null);
    if (!errors) return null;
    let base = 0;
    for (const [key, item] of plain) {
      const starts = startsOf(item.line, errors, base);
      verdicts.set(key, starts);
      if (errors.complete) cacheRemember(cache, key, starts);
      base += item.line.length + 1;
    }
  }
  for (const [key, item] of missing) {
    if (!item.state && item.lineStart) continue;
    const errors = await judge(item.line, item.state, item.lineStart);
    if (!errors) return null;
    const starts = startsOf(item.line, errors, 0);
    verdicts.set(key, starts);
    if (errors.complete) cacheRemember(cache, key, starts);
  }
  return items.map((item) => {
    const errors = new Set(verdicts.get(keyOf(item.line, item.state, item.lineStart)));
    const row = [];
    for (const token of tokenizeWords(item.line)) {
      if (!targets.has(token.word.normalize('NFC')) || errors.has(token.startOffset)) continue;
      row.push(token.startOffset, token.endOffset);
    }
    return row;
  });
}

/**
 * Utility-owned raw spell pass. It consumes only normalized candidate words and static reviewed data.
 * W6.3: dialectCheckFor(language) (optional) gives { valid, rank } for the automatic apostrophe rule of dialect words.
 */
export function createSpellingBatchRunner({
  checkSpelling,
  lexiconFor,
  policyRunner,
  revision = {},
  overlayFor = null,
  dialectCheckFor = null,
} = {}) {
  if (typeof checkSpelling !== 'function' || typeof lexiconFor !== 'function' || typeof policyRunner !== 'function') {
    throw new TypeError('Spelling batch dependencies are required');
  }
  const verdictCache = createVerdictCache(); // RK24-Nacharbeit R2: Urteile je Absatz

  return async function runSpellingBatch(input = {}, { signal, enabled = true } = {}) {
    if (
      !input ||
      typeof input !== 'object' ||
      !SUPPORTED_LANGUAGES.has(input.language) ||
      typeof input.fantasyEnabled !== 'boolean'
    ) {
      throw new TypeError('Invalid spelling batch request');
    }
    checkAborted(signal);
    const language = normalizeLanguage(input.language);
    const words = batchWords(input.words);
    const ignoredSpelling = ignoredWords(input.ignoredSpellingWords, 'ignored spelling words');
    const ignoredRegional = ignoredWords(input.ignoredRegionalWords, 'ignored regional words');
    const contextLines = contextLinesOf(input.contextLines);
    const contextStates = contextStatesOf(input.contextStates, contextLines.length);
    const contextLineStarts = contextLineStartsOf(input.contextLineStarts, contextLines.length);
    const contextOldSpelling = contextOldSpellingOf(input.contextOldSpelling);
    if (!enabled) return { language, misspelled: [], policies: [], revision: { ...revision }, status: 'disabled' };
    if (!words.length && !language.startsWith('de-'))
      return { language, misspelled: [], policies: [], revision: { ...revision } };

    const lexicon = lexiconFor(language, input.fantasyEnabled);
    // W6-N2: the project overlay of the configured project (German), passed to the spelling check only when it exists.
    const overlay = typeof overlayFor === 'function' ? overlayFor(language) : null;
    // W6.3: settings of the project (German only). Optional input; absent input is the default (off).
    const german = language !== 'en-US' && language !== 'en';
    const historicalMode = german ? normalizeHistoricalSpelling(input.historicalSpelling) : 'off';
    const dialectOn = german && normalizeDialectSetting(input.dialectInDialogue);
    const dialogueOnly = dialectOn
      ? new Set(batchWords(Array.isArray(input.dialogueOnlyWords) ? input.dialogueOnlyWords : []))
      : new Set();
    const dialectCheck = german && typeof dialectCheckFor === 'function' ? dialectCheckFor(language) : null; // RK24b N1: auch ohne Schalter
    const historicallyAccepted = new Set(
      historicalMode === 'off' ? [] : words.filter((word) => historicalAccepts(word, historicalMode))
    );
    // RK24b N3b: Klitikon-Entscheidung je Wort, unabhängig von Schalter, Rede und Absatzlänge (wie F7).
    const klitikonAccepted =
      german && dialectCheck
        ? words.filter((word) => ['traeger', 'unklar'].includes(klitikonEntscheidung(word, dialectCheck)))
        : [];
    const dialectAccepted = new Set([
      ...klitikonAccepted,
      ...(dialectOn
        ? words.filter((word) => dialogueOnly.has(word) && acceptedDialectWord(word, { dialectCheck }))
        : []),
    ]);
    const policyWords = words.filter((word) => !ignoredSpelling.has(word));
    const policyIssues = policyRunner(policyWords.join('\n'), { language, lexicon, historical: historicalMode });
    const policies = new Map();
    for (const issue of policyIssues) {
      const word = String(issue?.expected ?? '').normalize('NFC');
      if (!words.includes(word) || !issue?.policyValidated || !issue.spellingPolicy) continue;
      policies.set(word, {
        word,
        status: issue.spellingPolicy.status,
        runtimePolicy: issue.spellingPolicy.runtimePolicy,
        ruleId: issue.ruleId,
      });
    }

    const forbidden = new Set(
      [...policies.values()].filter((row) => row.runtimePolicy === 'FORBIDDEN_STANDARD_SPELLING').map((row) => row.word)
    );
    const historical = new Set(
      [...policies.values()].filter((row) => row.runtimePolicy === 'WARN').map((row) => row.word)
    );
    const exempt = (word) => historicallyAccepted.has(word) || dialectAccepted.has(word);
    const dictionaryCandidates = words.filter(
      (word) =>
        !ignoredSpelling.has(word) &&
        !forbidden.has(word) &&
        !historical.has(word) &&
        !exempt(word) &&
        !resolveLexiconEntry(word, lexicon, language)
    );
    let rawMisspellings = new Set();
    let rawHints = [];
    let germanSpelling;
    if (dictionaryCandidates.length || language.startsWith('de-')) {
      checkAborted(signal);
      const checked = await checkSpelling(dictionaryCandidates, {
        language: language === 'en-US' ? 'en' : language,
        draftboundLanguage: language,
        signal,
        ...(overlay ? { overlay } : {}),
      });
      checkAborted(signal);
      if (language.startsWith('de-') && (checked?.status === 'unavailable' || checked?.checked === false)) {
        germanSpelling = unavailableGermanSpelling(checked);
      } else {
        rawMisspellings = misspelledSet(checked);
        rawHints = regionalHintsOf(checked);
      }
    }
    const misspelled = words.filter(
      (word) =>
        !ignoredSpelling.has(word) &&
        (forbidden.has(word) ||
          (!germanSpelling &&
            !historical.has(word) &&
            !exempt(word) &&
            !resolveLexiconEntry(word, lexicon, language) &&
            rawMisspellings.has(word)))
    );
    const wordSet = new Set(words);
    // A regional hint follows the same guards as a misspelling: lexicon-accepted, forbidden and historical words get none.
    const regionalHints = rawHints.filter(
      (row) =>
        wordSet.has(row.word) &&
        !ignoredSpelling.has(row.word) &&
        !ignoredRegional.has(row.word) &&
        !forbidden.has(row.word) &&
        !historical.has(row.word) &&
        !exempt(row.word) &&
        !resolveLexiconEntry(row.word, lexicon, language)
    );
    // RK24-Nacharbeit R2: Stellen, an denen derselbe Speller-Entscheid wie im Volltext keinen Fehler ergibt (nur Deutsch, nur Wörter
    // aus dem Speller-Befund; verbotene Schreibweisen bleiben immer Fehler).
    let contextExempt;
    let contextFailed = false;
    if (german && contextLines.length && !germanSpelling) {
      const targets = new Set(misspelled.filter((word) => !forbidden.has(word)));
      if (targets.size) {
        // R2L: Der Schlüssel des Urteilsspeichers enthält Sprache, Einstellungen (Fantasy, Rede, Schreibmodus), Versionen (revision),
        // Fingerabdruck des Projektlexikons (Basen des Overlays) und die Identität von Lexikon und Overlay (jede Konfiguration baut sie neu);
        // ein anderes Projektlexikon oder eine andere Einstellung erbt nie ein altes Urteil.
        const signature = [
          language,
          input.fantasyEnabled,
          dialectOn,
          historicalMode,
          JSON.stringify(revision),
          overlayPrint(overlay),
          objectId(verdictCache, lexicon),
          objectId(verdictCache, overlay),
          dialectCheck ? 1 : 0,
          contextOldSpelling ?? '-', // speller-genre: die Epochenevidenz der Szene wirkt im Urteil, also im Schlüssel
        ].join('|');
        const rows = await contextExemptions(contextLines, contextStates, contextLineStarts, targets, {
          cache: verdictCache,
          signature,
          language,
          lexicon,
          overlay,
          checkSpelling,
          historicalMode,
          dialectOn,
          dialectCheck,
          oldSpelling: contextOldSpelling,
          signal,
        });
        checkAborted(signal);
        if (rows) contextExempt = rows;
        else contextFailed = true;
      }
    }
    return {
      language,
      misspelled,
      policies: [...policies.values()],
      revision: { ...revision },
      ...(contextExempt ? { contextExempt } : {}),
      ...(contextFailed ? { contextFailed: true } : {}), // R2L: Speller-Urteil der Zeilen nicht möglich (Wortbefund bleibt, der Aufrufer zählt die Stellen als begrenzt)
      ...(regionalHints.length ? { regionalHints } : {}),
      ...(germanSpelling ? { status: 'unavailable', checked: false, germanSpelling } : {}),
    };
  };
}
