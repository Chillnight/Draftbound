// The spelling provider: sends the words that the acceptance plan leaves open to the injected spelling adapter, asks for suggestions, runs the
// supplementary checks (compound parts, genre forms, English spans) and decides for every open token whether it is a finding, a hint or nothing.
import {
  AUTO_FIX_SAFETY,
  REPLACEMENT_STATE_PENDING,
  SUGGESTION_MODE_ON_DEMAND,
  createUnifiedIssue,
  normalizeSuggestionMode,
} from '../model.mjs';
import { hasInnerFormatCharacters, resolveLexiconEntry, toHunspellLanguage } from '../lexicons.mjs';
import { kontextGilt } from '../speller-kontext.mjs';
import { spfaFremdwort, spfaGilt } from '../speller-spfa.mjs';
import { createNameGuards } from '../typo-neighbour.mjs';
import { genreApplies, genreExtraWords, genreIsHint, genreNormalForms } from '../speller-genre.mjs';
import { prepareEnglishCheck } from '../english-spans.mjs';
import { checkSupplementaryWords } from '../supplementary-check.mjs';
import { kompositumPaare } from '../speller-kompositum.mjs';
import { oldSpellingForms } from '../speller-old-spelling.mjs';
import { normalizeOldSpellingEvidence } from '../old-spelling-evidence.mjs';
import { STRONG_CUES, hasCapitalNeighbour, nameCandidates } from '../speller-names.mjs';
import { buildAcceptancePlan } from './acceptance-plan.mjs';
import { collectSuggestions, getSuggestions, suggestionsForWord, windowReplacementList } from './suggestions.mjs';
import {
  GERMAN_ARTIFACT_STATES,
  MAX_HUNSPELL_SUGGESTION_WORDS,
  MAX_HUNSPELL_WORD_UNITS,
  MAX_HUNSPELL_WORDS_PER_BATCH,
  ORTHOS_ENGINE_LABELS,
  assertNotAborted,
  spellingKey,
  wordsFromResult,
} from './common.mjs';

const DEFAULT_SOURCE = 'Hunspell spelling dictionary';

function orthosUnavailableError(result, language) {
  const artifactStatus = GERMAN_ARTIFACT_STATES.has(result?.artifactStatus) ? result.artifactStatus : 'incompatible';
  const engine = [result?.engine, result?.engineLabel].find((value) => ORTHOS_ENGINE_LABELS.has(value));
  const diagnostic = typeof result?.diagnostic === 'string' ? result.diagnostic.trim().slice(0, 240) : '';
  const error = new Error(
    diagnostic || 'German spelling dictionary is ' + artifactStatus + '; dictionary words were not checked.'
  );
  error.code = 'ORTHOS_UNAVAILABLE';
  error.artifactStatus = artifactStatus;
  error.checked = false;
  error.language = language;
  error.germanSpelling = {
    status: artifactStatus,
    artifactStatus,
    ...(engine ? { engine: engine.slice(0, 120) } : {}),
    diagnostic: error.message,
  };
  return error;
}

function spellingEngineLabel(result, language) {
  if (!language.startsWith('de-') || !ORTHOS_ENGINE_LABELS.has(result?.engine)) return DEFAULT_SOURCE;
  return result.engine;
}

/** One unified issue of the spelling provider; `context` carries text, language, scene, revision, project and the dictionary source. */
function spellingIssue(
  context,
  {
    ruleId = 'DB-LEX-SPELL-0001',
    category = 'SPELLING',
    severity,
    message,
    shortMessage,
    startOffset,
    endOffset,
    replacements,
    confidence,
    autoFixSafety = AUTO_FIX_SAFETY.REVIEW_REQUIRED,
  }
) {
  return createUnifiedIssue(
    {
      ruleId,
      provider: 'hunspell',
      category,
      severity,
      message,
      shortMessage,
      startOffset,
      endOffset,
      replacements,
      language: context.language,
      confidence,
      source: context.source,
      autoFixSafety,
      documentationId: ruleId,
    },
    {
      text: context.text,
      language: context.language,
      sceneId: context.sceneId,
      revision: context.revision,
      projectId: context.projectId,
    }
  );
}

/**
 * Sends the words in batches to the adapter. Returns the misspelled words and the suggestions that came with the answers, both under the exact
 * spelling (spellingKey), and the dictionary source.
 */
async function checkWordBatches({
  uniqueWords,
  skippedLongWords,
  hunspell,
  language,
  overlay,
  signal,
  sceneId,
  revision,
}) {
  const misspelled = new Set();
  const suggestions = new Map();
  let spellingSource = DEFAULT_SOURCE;
  // Only overlong words in this check: one call with an empty list still reports an unavailable dictionary, as before.
  for (
    let start = 0;
    start < uniqueWords.length || (start === 0 && skippedLongWords > 0);
    start += MAX_HUNSPELL_WORDS_PER_BATCH
  ) {
    assertNotAborted(signal);
    const words = uniqueWords.slice(start, start + MAX_HUNSPELL_WORDS_PER_BATCH);
    const result = await hunspell(words, {
      language: toHunspellLanguage(language),
      draftboundLanguage: language,
      signal,
      sceneId,
      revision,
      ...(overlay ? { overlay } : {}),
    });
    assertNotAborted(signal);
    if (language.startsWith('de-') && (result?.status === 'unavailable' || result?.checked === false)) {
      throw orthosUnavailableError(result, language);
    }
    if (Number.isSafeInteger(result?.skippedLongWords)) skippedLongWords += result.skippedLongWords; // W6-Stressfix F3
    const currentSource = spellingEngineLabel(result, language);
    if (currentSource === 'Draftbound Orthos') spellingSource = currentSource;
    const localMisspelled = wordsFromResult(result);
    for (const word of localMisspelled) misspelled.add(spellingKey(word));
    for (const word of words) {
      const candidates = suggestionsForWord(result, word);
      if (candidates.length) suggestions.set(spellingKey(word), candidates.slice(0, 30));
    }
  }
  return { misspelled, suggestions, spellingSource, skippedLongWords };
}

/** Compound parts (SP-FA), genre forms and English spans: separate adapter calls, only for places where the speller reports the word. */
async function runSupplementaryChecks({
  text,
  plan,
  hunspell,
  suggest,
  dialectCheck,
  misspelled,
  spellingSource,
  maxSuggestionWords,
  signal,
  sceneId,
  revision,
  projectId,
  nurUrteil,
  onDemand,
}) {
  const { overlay, normalizedLanguage, spfa, genre, unapproved } = plan;
  // W7 SP-FA: the parts of the compound rules are checked in a call of their own, not in the word set of the text words. A part such as the
  // lower-case "seite" (from "beiseite") is no word of the text; its verdict is kept apart from the verdicts of the text words.
  const spfaWords = spfa !== null ? [...new Set(spfa.extraWords)] : [];
  let failures = 0;
  const supplementaryOptions = {
    language: toHunspellLanguage(normalizedLanguage),
    draftboundLanguage: normalizedLanguage,
    signal,
    sceneId,
    revision,
    ...(overlay ? { overlay } : {}),
  };
  // SP-FA parts: only checked and unreported parts release a compound or rule form (an unavailable run keeps the finding).
  const supplementaryCheck = (words) =>
    checkSupplementaryWords(words, {
      check: (batch) => hunspell(batch, supplementaryOptions),
      signal,
      maxBatchSize: MAX_HUNSPELL_WORDS_PER_BATCH,
      maxWordUnits: MAX_HUNSPELL_WORD_UNITS,
    });
  const spfaCheck = await supplementaryCheck(spfaWords);
  if (spfaCheck.failed) failures += 1;
  // W7 GENRE: parts of the conditional genre rules (Dehnung, Mundart), only at places where the speller reports the word; separate call like SP-FA.
  const unapprovedByOffset = new Map(unapproved.map((x) => [x.startOffset, x]));
  const reportedAt = (offset) => {
    const tok = unapprovedByOffset.get(offset);
    return !!tok && misspelled.has(spellingKey(tok.word));
  };
  const genreWords = genre !== null ? genreExtraWords(genre, reportedAt) : [];
  const genreCheck = await supplementaryCheck(genreWords);
  if (genreCheck.failed) failures += 1;
  // GENRE-2: words of English spans (english-spans.mjs) that the German speller reports are checked with the English dictionary.
  const germanNeighbour =
    dialectCheck && typeof dialectCheck.valid === 'function' ? createNameGuards(dialectCheck).hasValidNeighbour : null;
  const english = await prepareEnglishCheck({
    plan: genre !== null ? genre.english : { candidates: [], has: () => false, size: 0 },
    isGermanValid: dialectCheck && typeof dialectCheck.valid === 'function' ? dialectCheck.valid : null,
    isReported: reportedAt,
    hunspell,
    hunspellOptions: { language: toHunspellLanguage('en-US'), draftboundLanguage: 'en-US', signal, sceneId, revision },
    suggest: suggest && !onDemand ? (word, options) => getSuggestions(suggest, word, 'en-US', signal, null) : null,
    suggestionsPending: onDemand,
    hasGermanNeighbour: germanNeighbour,
    signal,
    maxBatchSize: MAX_HUNSPELL_WORDS_PER_BATCH,
    maxWordUnits: MAX_HUNSPELL_WORD_UNITS,
    maxSuggestionWords,
    nurUrteil,
    issueContext: {
      text: String(text ?? ''),
      language: normalizedLanguage,
      sceneId,
      revision,
      projectId,
      source: spellingSource,
    },
  });
  if (english.failed) failures += 1;
  return {
    english,
    failures,
    genreValid: (word) => genreCheck.valid.has(word),
    spfaValid: (word) => spfaCheck.valid.has(word),
  };
}

/**
 * Paket 8b (K34, DB-DE-ORTHO-0027): zwei Substantive, getrennt geschrieben, deren Zusammenschreibung der Speller als gültiges
 * Wort annimmt (Hinweis, nur Deutsch, nur mit compoundHints). Ohne gültige Antwort des Spellers kein Befund.
 * Appends the options to `issueList`.
 */
async function addCompoundHints({
  plan,
  lexicon,
  hunspell,
  misspelled,
  issueList,
  context,
  maxIssues,
  signal,
  sceneId,
  revision,
}) {
  const { overlay, normalizedLanguage, normalizedText, tokens, uniqueWords } = plan;
  try {
    const checked = new Set(uniqueWords);
    // Nur nicht deklarierte Wörter, die der Speller geprüft und als gültig angenommen hat: deklarierte Projektwörter sind
    // Namen oder Weltbegriffe und bleiben außen vor (Vorgabe Paket 8b: Namen/Titel strikt ausnehmen).
    const validWord = (word) =>
      !resolveLexiconEntry(word, lexicon, normalizedLanguage) &&
      checked.has(spellingKey(word)) &&
      !misspelled.has(spellingKey(word));
    const pairs = kompositumPaare(normalizedText, tokens, { gueltigWort: validWord });
    if (pairs.length) {
      const joinedCandidates = [...new Set(pairs.map((pair) => pair.zusammen))];
      const joinedResult = await hunspell(joinedCandidates, {
        language: toHunspellLanguage(normalizedLanguage),
        draftboundLanguage: normalizedLanguage,
        signal,
        sceneId,
        revision,
        ...(overlay ? { overlay } : {}),
      });
      assertNotAborted(signal);
      const answerList = Array.isArray(joinedResult) ? joinedResult : joinedResult?.misspelled;
      const complete =
        Array.isArray(answerList) &&
        answerList.every((item) => typeof item === 'string' || typeof item?.word === 'string') &&
        (joinedResult?.status === undefined || joinedResult.status === 'ok') &&
        joinedResult?.checked !== false &&
        joinedResult?.partial !== true &&
        !(joinedResult?.skippedLongWords > 0);
      if (complete) {
        const invalidWords = new Set([...wordsFromResult(joinedResult)].map((word) => spellingKey(word)));
        for (const pair of pairs) {
          if (issueList.length >= maxIssues) break;
          if (invalidWords.has(spellingKey(pair.zusammen))) continue;
          const option = spellingIssue(context, {
            ruleId: 'DB-DE-ORTHO-0027',
            category: 'ORTHOGRAPHY',
            severity: 'info',
            message: `Prüfe, ob „${pair.t1} ${pair.t2}“ hier als Zusammensetzung „${pair.zusammen}“ gemeint ist.`,
            shortMessage: 'Getrennt geschriebenes Kompositum',
            startOffset: pair.start,
            endOffset: pair.end,
            replacements: [pair.zusammen],
            confidence: 0.8,
          });
          issueList.push({ ...option, findingKind: 'option' });
        }
      }
    }
  } catch (error) {
    // Paket 8b: ein Fehler in der Zusammenschreibungsprüfung nimmt nur diese Befunde weg, nicht die übrigen Speller-Befunde.
    if (error?.name === 'AbortError') throw error;
  }
}

/** The single words and forms of the project lexicon (declared names, world entries, overlay forms), for the typo protection of the name candidates. */
function projectWordsOf(lexicon, overlay) {
  const words = new Set([...(overlay?.bases ?? []), ...(overlay?.exact ?? [])]);
  for (const entry of lexicon?.entries ?? []) {
    const phrase = typeof entry?.phrase === 'string' ? entry.phrase : '';
    if (phrase.length >= 3 && !/\s/u.test(phrase)) words.add(phrase);
  }
  return words;
}

/** Run the injected local spelling adapter and emit one issue per misspelled occurrence. */
export async function runHunspellProvider(
  text,
  {
    language = 'de-AT',
    lexicon,
    hunspell,
    suggest,
    sceneId = null,
    revision = null,
    projectId = null,
    signal,
    maxIssues = 2000,
    historical = 'off',
    dialect = false,
    dialectCheck = null, // W6.3: settings.historicalSpelling, settings.dialectInDialogue
    compoundHints = false, // Paket 8b (K34): Option settings.compoundHints, Standard aus (Präzision ohne Wortarten nicht ausreichend)
    nurUrteil = false, // RK24-Nacharbeit R2: nur das Urteil je Stelle (Live-Pfad): Fehler ohne Meldungstext und Vorschläge, keine Optionen und Hinweise
    redeStart = null, // RK24-Nacharbeit R2L: Rede-Zustand am Textanfang eines Prüfstücks (dialect-dialogue.redeZustandBei); null = Text beginnt außerhalb der Rede (F7)
    contextDecision = null, // RK24o: the context decision of the text (spelling-context.mjs) when the caller made it already; otherwise it is made here
    oldSpellingEvidence = null, // speller-genre (GEN-ALT): Epochenevidenz der Szene (old-spelling-evidence.mjs), vom Aufrufer einmal je Szene bestimmt; null = die des geprüften Textes
    lineStart = true, // GENRE: false, wenn der Text mitten in einem Absatz beginnt (F7-Fenster mit Versatz); dann beweist ein Präfix am Textanfang keine Chat-Zeile
    suggestionMode = 'eager', // Option A (G81 contract v2): 'on-demand' = the replacement lists are not calculated; the findings say so (replacementState 'pending'). See model.mjs.
  } = {}
) {
  if (typeof hunspell !== 'function') return { issues: [], status: 'unavailable' };
  // Fail-closed: only the exact value, a suggestion adapter and a full (not verdict-only) run select the on-demand mode.
  const onDemand =
    normalizeSuggestionMode(suggestionMode) === SUGGESTION_MODE_ON_DEMAND &&
    typeof suggest === 'function' &&
    !nurUrteil;
  const plan = buildAcceptancePlan(text, {
    language,
    lexicon,
    historical,
    dialect,
    dialectCheck,
    redeStart,
    lineStart,
    contextDecision,
  });
  const {
    overlay,
    normalizedLanguage,
    germanText,
    historicalMode,
    abbreviationPlan,
    spfa,
    genre,
    unapproved,
    uniqueWords,
  } = plan;
  let suggestionBudgetHits = 0; // P20 (P3): Vorschlagslisten, deren Arbeitsbudget (gezählte Arbeit, keine Uhr) aufgebraucht war
  const maxSuggestionWords = Math.min(MAX_HUNSPELL_SUGGESTION_WORDS, uniqueWords.length);
  const { misspelled, suggestions, spellingSource, skippedLongWords } = await checkWordBatches({
    uniqueWords,
    skippedLongWords: plan.skippedLongWords,
    hunspell,
    language: normalizedLanguage,
    overlay,
    signal,
    sceneId,
    revision,
  });

  // Vorschläge nur für Wörter des Textes; Punktformen und Ergänzungen, die nicht gelten, bekommen keine Liste (Zeitbudget).
  const tokenSpellings = new Set(unapproved.map((token) => spellingKey(token.word)));
  const reportedSpellings = uniqueWords.filter((word) => misspelled.has(word) && tokenSpellings.has(word));
  // On demand (Option A) a list is asked for later, with the text of the finding. That request takes no format character, so a word with format
  // characters inside gets its list in this check, from its lookup form; every other word waits for the request.
  const listedInCheck = onDemand
    ? new Set(unapproved.filter(hasInnerFormatCharacters).map((token) => spellingKey(token.word)))
    : null;
  const misspelledUnique = (
    listedInCheck === null ? reportedSpellings : reportedSpellings.filter((word) => listedInCheck.has(word))
  ).slice(0, maxSuggestionWords);
  if (suggest && misspelledUnique.length > 0) {
    await collectSuggestions({
      words: misspelledUnique,
      suggestions,
      suggest,
      language: normalizedLanguage,
      signal,
      overlay,
      onBudgetHit: () => {
        suggestionBudgetHits += 1;
      },
    });
  }

  const supplementary = await runSupplementaryChecks({
    text,
    plan,
    hunspell,
    suggest,
    dialectCheck,
    misspelled,
    spellingSource,
    maxSuggestionWords,
    signal,
    sceneId,
    revision,
    projectId,
    nurUrteil,
    onDemand,
  });
  const { english, genreValid, spfaValid } = supplementary;
  const supplementaryCheckFailures = supplementary.failures;
  const context = {
    text: String(text ?? ''),
    language: normalizedLanguage,
    sceneId,
    revision,
    projectId,
    source: spellingSource,
  };
  const issueList = [];
  // speller-genre: decisions about the reported words that need the dictionary questions of the caller (German only).
  const reportedTokens = unapproved.filter((token) => misspelled.has(spellingKey(token.word)));
  const reportedStarts = new Set(reportedTokens.map((token) => token.startOffset));
  const hasDictionary = germanText && typeof dialectCheck?.valid === 'function';
  // GEN-ALT: old spellings with evidence of the old epoch in their paragraph.
  const oldForms = hasDictionary
    ? oldSpellingForms(context.text, reportedTokens, dialectCheck, normalizeOldSpellingEvidence(oldSpellingEvidence))
    : new Map();
  // GEN-FANT and the name classes: capitalised unknown words in the place of a name.
  const nameCues = hasDictionary
    ? nameCandidates(
        context.text,
        plan.tokens,
        (offset) => reportedStarts.has(offset),
        dialectCheck,
        projectWordsOf(lexicon, overlay)
      )
    : new Map();
  // A word of the English dictionary is a real foreign word (Croatia), no invented name: the name hint does not apply to it.
  for (const token of reportedTokens)
    if (nameCues.has(token.startOffset) && english.isEnglishWord(token)) nameCues.delete(token.startOffset);
  // W7 RP-S: geprüfte Zusatzwörter (gültig = geprüft und ohne Befund); der Kontext hebt den Befund auf, wenn einer gilt.
  const checked = new Set(uniqueWords);
  const valid = (word) => checked.has(spellingKey(word)) && !misspelled.has(spellingKey(word));
  for (const token of unapproved) {
    if (abbreviationPlan?.exempt.has(token.startOffset)) continue;
    if (!misspelled.has(spellingKey(token.word))) continue;
    if (abbreviationPlan !== null && kontextGilt(abbreviationPlan, token.startOffset, valid)) continue;
    // GENRE-2: a word of an English span is no finding when the English dictionary knows it; otherwise it is an English misspelling.
    const englishDecision = english.decide(token);
    if (englishDecision?.skip) continue;
    if (englishDecision?.issue) {
      issueList.push(englishDecision.issue);
      if (issueList.length >= maxIssues) break;
      continue;
    }
    // W7 GENRE: a stretched word or Mundart form with a valid full form is no finding.
    if (genre !== null && genreApplies(genre, token.startOffset, genreValid) !== null) {
      // A stretched word in plain narration (no speech, chat line or !, ?, ellipsis after it) only gets a hint with the normal form.
      if (genreIsHint(genre, token.startOffset) && !nurUrteil) {
        // Several shortenings can be valid words (Kaffeee: Kaffe, Kaffee). The dictionary rank and the morphology order them; a tie offers all tied forms.
        const normalForms = genreNormalForms(genre, token.startOffset, genreValid, {
          rank: dialectCheck?.rank,
          readings: dialectCheck?.lesarten,
        });
        const meant = normalForms.map((form) => `„${form}“`).join(' oder ');
        issueList.push(
          spellingIssue(context, {
            severity: 'suggestion',
            message: `„${token.word}“ hat gedehnte Buchstaben. Gemeint ist vielleicht ${meant}. Ein Hinweis, keine Änderung.`,
            shortMessage: 'Gedehntes Wort',
            startOffset: token.startOffset,
            endOffset: token.endOffset,
            replacements: normalForms,
            confidence: 0.7,
          })
        );
        if (issueList.length >= maxIssues) break;
      }
      continue;
    }
    // W7 SP-FA: Zusammensetzung aus gültigen Teilen entfällt; ein eindeutig fremdes Einzelwort ist nur ein Hinweis.
    const planRule = spfa !== null ? spfaGilt(spfa, token.startOffset, spfaValid) : null;
    if (planRule !== null) {
      // W7 RK24-2 (T2): Der Apostroph-Genitiv eines Projektworts (Eva's) ist kein Rechtschreibfehler (die Zeichenregeln prüfen den Apostroph).
      // Als Option bleibt die Form ohne Apostroph sichtbar (Evas); so geht der frühere Befund bei Deppenapostroph an Projektnamen nicht verloren.
      if (planRule === 'PRJ-GEN-APOSTROPH' && !nurUrteil) {
        const stem = token.word.replace(/['’]s$/u, '');
        issueList.push(
          spellingIssue(context, {
            severity: 'info',
            message: `„${token.word}“ ist als Genitiv eines Namens zulässig. Option: „${stem}s“ ohne Apostroph.`,
            shortMessage: 'Option: Genitiv ohne Apostroph',
            startOffset: token.startOffset,
            endOffset: token.endOffset,
            replacements: [`${stem}s`],
            confidence: 0.85,
          })
        );
        if (issueList.length >= maxIssues) break;
      }
      continue;
    }
    if (spfa !== null && spfaFremdwort(spfa, token.startOffset) !== null) {
      if (nurUrteil) continue;
      issueList.push(
        spellingIssue(context, {
          severity: 'suggestion',
          message: `„${token.word}“ ist ein fremdsprachiges Wort. Ein Hinweis, keine Änderung.`,
          shortMessage: 'Fremdsprachiges Wort',
          startOffset: token.startOffset,
          endOffset: token.endOffset,
          replacements: [],
          confidence: 0.85,
          autoFixSafety: AUTO_FIX_SAFETY.NO_AUTOFIX,
        })
      );
      if (issueList.length >= maxIssues) break;
      continue;
    }
    // speller-genre (GEN-ALT): an old spelling in a paragraph with evidence of the old epoch is a hint with the modern form, no error.
    const modernForm = oldForms.get(token.startOffset);
    if (modernForm !== undefined) {
      if (nurUrteil) continue;
      issueList.push(
        spellingIssue(context, {
          severity: 'suggestion',
          message: `„${token.word}“ ist eine ältere Schreibung. Heutige Schreibung: „${modernForm}“. Ein Hinweis, keine Änderung.`,
          shortMessage: 'Ältere Schreibung',
          startOffset: token.startOffset,
          endOffset: token.endOffset,
          replacements: [modernForm],
          confidence: 0.7,
        })
      );
      if (issueList.length >= maxIssues) break;
      continue;
    }
    // speller-genre (names): a name candidate is a hint; with a capitalised dictionary word one edit away it stays a probable error (typo protection).
    let probable = false;
    if (nameCues.has(token.startOffset)) {
      if (hasCapitalNeighbour(token.word, dialectCheck, { strong: STRONG_CUES.has(nameCues.get(token.startOffset)) }))
        probable = true;
      else {
        if (nurUrteil) continue;
        issueList.push(
          spellingIssue(context, {
            severity: 'suggestion',
            message: `„${token.word}“ steht nicht im Wörterbuch. Wenn es ein Name ist, ist alles in Ordnung. Ein Hinweis, keine Änderung.`,
            shortMessage: 'Unbekanntes Wort, vielleicht ein Name',
            startOffset: token.startOffset,
            endOffset: token.endOffset,
            replacements: [],
            confidence: 0.6,
            autoFixSafety: AUTO_FIX_SAFETY.NO_AUTOFIX,
          })
        );
        if (issueList.length >= maxIssues) break;
        continue;
      }
    }
    if (nurUrteil) {
      issueList.push({
        ruleId: 'DB-LEX-SPELL-0001',
        severity: 'error',
        ...(probable ? { certainty: 'likely' } : {}),
        startOffset: token.startOffset,
        endOffset: token.endOffset,
      });
      if (issueList.length >= maxIssues) break;
      continue;
    }
    // W6.3: with historical spelling on, an accepted old form one edit away is offered first (see historical-spelling.mjs).
    // On demand (Option A) the list is not calculated here; the suggestion request answers it for the word the author opens. A word with format
    // characters inside is the exception (listedInCheck above): its finding carries the list and is not pending.
    const pendingList = onDemand && !hasInnerFormatCharacters(token);
    const replacements = pendingList
      ? []
      : windowReplacementList(token.word, suggestions.get(spellingKey(token.word)) ?? [], lexicon, normalizedLanguage, {
          historicalMode,
          orthosOrder: spellingSource === 'Draftbound Orthos',
          context: { contextText: context.text, startOffset: token.startOffset, dialectCheck },
        });
    const message =
      normalizedLanguage === 'en-US'
        ? `“${token.word}” is not in the selected spelling dictionary.`
        : `„${token.word}“ steht nicht im aktiven Wörterbuch.`;
    const issue = spellingIssue(context, {
      severity: 'error',
      message,
      shortMessage: normalizedLanguage === 'en-US' ? 'Possible spelling mistake' : 'Möglicher Rechtschreibfehler',
      startOffset: token.startOffset,
      endOffset: token.endOffset,
      replacements,
      confidence: probable ? 0.6 : 0.85,
    });
    const listState = pendingList ? { replacementState: REPLACEMENT_STATE_PENDING } : {};
    issueList.push(
      probable ? { ...issue, findingKind: 'error', certainty: 'likely', ...listState } : { ...issue, ...listState }
    );
    if (issueList.length >= maxIssues) break;
  }
  if (germanText && compoundHints === true) {
    await addCompoundHints({
      plan,
      lexicon,
      hunspell,
      misspelled,
      issueList,
      context,
      maxIssues,
      signal,
      sceneId,
      revision,
    });
  }
  return {
    issues: issueList,
    status: 'ok',
    ...(onDemand ? { suggestionMode: SUGGESTION_MODE_ON_DEMAND } : {}),
    misspelledWords: misspelled.size,
    ...(skippedLongWords > 0 ? { skippedLongWords } : {}),
    ...(suggestionBudgetHits > 0 ? { suggestionBudgetHits } : {}),
    ...(supplementaryCheckFailures > 0 ? { supplementaryCheckFailures } : {}),
  };
}
