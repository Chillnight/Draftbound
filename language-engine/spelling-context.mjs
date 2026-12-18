// W7-GrammatikEngine RK24l/RK24o: THE context decision of a text, made once and handed to every check that works on the same text.
//
// Where lower case or odd writing is intended (web and e-mail addresses, file names, the genre features of speller-genre.mjs, chat messages written in
// lower case, an abbreviation followed by a lower case word), the checks must not contradict each other: the Orthos grammar core, the spelling provider
// (providers/spelling.mjs, also its live judgement), the local typography rules (rules.mjs) and the legacy review rules of the F7 path (review.mjs, added by
// desktop/language-utility.mjs with legacy: true). This module composes the evidence modules that already exist and holds no word list and no rule of its own:
//   - chat lines (speller-genre.mjs: evidence at the START of a line) and lower case chat utterances (chat-context.mjs: all sentence starts lower case,
//     at least two, plus an independent chat feature). Only these spans count as chat, never a whole paragraph because a marker occurs somewhere in it;
//   - abbreviation words with dictionary evidence (abbreviation-evidence.mjs);
//   - addresses (speller-adressen.mjs) and the capitalisation-free places of the genre plan (speller-genre.mjs).
// The decision is a frozen value with UTF-16 offsets relative to `text`:
//   chatSpans             chat lines and chat utterances: handed to the core (set_chat_spans), the speller plan and the legacy rules;
//   lowercaseSpans        the chat spans written in lower case (kaffee, nacht are the convention there): the speller admits the lower case form of a word
//                         whose capitalised form it accepts (group (l) of speller-genre.mjs);
//   abbreviationSpans     abbreviation words with evidence (without the full stop): handed to the core (set_abbreviation_spans) and the speller plan;
//   punctuationExempt     emoticons inside chat spans: no punctuation or bracket finding;
//   speechSpans           the spans of direct speech ({ start, end, closed }) of the one speech run (dialect-dialogue.mjs) for this text and this
//                         redeStart: the speller plan, the responsibility of the JS rules and the JS rules that are silent in speech read them
//                         here; none of them runs on its own (F8);
//   sentenceStartExempt   word starts where a lower case sentence start is no finding (the legacy sentence-start hint): addresses, genre places, every word
//                         start of a chat span, the word behind an abbreviation, the words of a quotation written in lower case.
// A valid interjection of plain narration (sorry, oje) is exempt from the spelling finding, but its sentence start still wants the capital letter, so it is
// not part of sentenceStartExempt. Words that the genre rules admit only after a dictionary check (a stretched word with a valid full form, Mundart forms)
// are not part of it either: this module never asks the speller.
import { adressTokens } from './speller-adressen.mjs';
import { CHAT, chatLines, createSpanIndex, genrePlan } from './speller-genre.mjs';
import { chatSenderLooksLikeName, knownNameWord } from './chat-sender.mjs';
import { abbreviationWordSpans } from './abbreviation-evidence.mjs';
import {
  emoticonRanges,
  lowercaseChatUtterances,
  lowercaseConventionSpans,
  lowercaseQuoteSpans,
  mergeSpans,
} from './chat-context.mjs';
import { normalizeLanguage, tokenizeWords } from './lexicons.mjs';
import { directSpeechSpans, normalizeRedeStart } from './dialect-dialogue.mjs';

/**
 * @typedef {{ start: number, end: number }} Span
 * @typedef {{
 *   language: string, lexicon: string|null, dialect: boolean, redeStart: { ch: string, start: number }|null, lineStart: boolean, dialectCheck: string|null
 * }} DecisionKey  everything besides the text that the decision depends on, as plain values (RK24p P1)
 * @typedef {Readonly<{
 *   text: string, inputs: Readonly<DecisionKey>, chatSpans: Span[], lowercaseSpans: Span[], abbreviationSpans: Span[], punctuationExempt: Span[],
 *   speechSpans: (Span & { closed: boolean })[], sentenceStartExempt: Set<number>
 * }>} SpellingContext
 * The decision is plain data and survives structuredClone (it may cross a worker or IPC boundary): the key holds revisions and values, no object references.
 */

// The lexicon is keyed by its registered signature, otherwise by a fingerprint of its entries (FNV-1a over phrase, source, language, case flag). The
// fingerprint is cached only when the lexicon, its entry list, and the primitive fields read below are frozen; shallow freezing the array alone still
// leaves its entries mutable. Other lexicons are read again at every call. The dictionary questions (dialectCheck) are keyed by their `revision` when
// the adapter gives one, otherwise by object identity scoped to this module instance. The scope travels as plain data, but differs in another worker so
// a cloned decision with an unrevisioned dictionary is recomputed there.
const LEXICON_PRINTS = new WeakMap();
const DICTIONARY_IDS = new WeakMap();
const DICTIONARY_SCOPE =
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}:${Math.random().toString(36).slice(2)}`;
let nextDictionaryId = 1;

function canCacheLexicon(lexicon, entryList) {
  if (!Array.isArray(entryList) || !Object.isFrozen(lexicon) || !Object.isFrozen(entryList)) return false;
  const entries = Object.getOwnPropertyDescriptor(lexicon, 'entries');
  if (!entries || !Object.hasOwn(entries, 'value') || entries.value !== entryList) return false;
  return entryList.every((entry) => {
    if (entry === null || (typeof entry !== 'object' && typeof entry !== 'function')) return true;
    if (!Object.isFrozen(entry)) return false;
    return ['phrase', 'source', 'language', 'caseSensitive'].every((field) => {
      const descriptor = Object.getOwnPropertyDescriptor(entry, field);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) return false;
      return (
        descriptor.value === null || (typeof descriptor.value !== 'object' && typeof descriptor.value !== 'function')
      );
    });
  });
}

function lexiconKey(lexicon) {
  if (!lexicon || typeof lexicon !== 'object') return null;
  if (typeof lexicon.signature === 'string' && lexicon.signature !== '') return `sig:${lexicon.signature}`;
  const cached = LEXICON_PRINTS.get(lexicon);
  if (cached !== undefined) return cached;
  const entryList = lexicon.entries;
  const entries = Array.isArray(entryList) ? entryList : [];
  const stable = canCacheLexicon(lexicon, entryList);
  let hash = 0x811c9dc5;
  for (const entry of entries) {
    const value = `${entry?.phrase}\u0001${entry?.source}\u0001${entry?.language}\u0001${entry?.caseSensitive === true}\u0002`;
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  const print = `fp:${entries.length}:${hash.toString(16)}`;
  if (stable) LEXICON_PRINTS.set(lexicon, print);
  return print;
}

function dictionaryKey(dialectCheck) {
  if (!dialectCheck || typeof dialectCheck !== 'object') return null;
  if (typeof dialectCheck.revision === 'string' && dialectCheck.revision !== '') return `rev:${dialectCheck.revision}`;
  if (!DICTIONARY_IDS.has(dialectCheck)) DICTIONARY_IDS.set(dialectCheck, nextDictionaryId++);
  return `local:${DICTIONARY_SCOPE}:${DICTIONARY_IDS.get(dialectCheck)}`;
}

/**
 * The key of a decision in comparable and serialisable form (RK24p P1). The decision depends on the text, the language, the lexicon (names), the dialect
 * setting, the speech state and the line start of the text, and the dictionary questions (dialectCheck). A decision is only valid for exactly these values.
 * @returns {Readonly<DecisionKey>}
 */
function decisionKey({
  language,
  lexicon = null,
  dialect = false,
  redeStart = null,
  lineStart = true,
  dialectCheck = null,
} = {}) {
  return Object.freeze({
    language: normalizeLanguage(language),
    lexicon: lexiconKey(lexicon),
    dialect: dialect === true,
    redeStart: normalizeRedeStart(redeStart),
    lineStart: lineStart !== false,
    dialectCheck: dictionaryKey(dialectCheck),
  });
}

/** The decision of a text without any context evidence (not German, or nothing found). */
function emptyDecision(text, inputs) {
  return Object.freeze({
    text,
    inputs,
    chatSpans: [],
    lowercaseSpans: [],
    abbreviationSpans: [],
    punctuationExempt: [],
    speechSpans: [],
    sentenceStartExempt: new Set(),
  });
}

/** The word behind an abbreviation ("Insp. des"): the start of the lower case word after the full stop in the same line, or -1. */
function wordStartAfterAbbreviation(text, span) {
  const match = /^\.[ \t]+(?=\p{Ll})/u.exec(text.slice(span.end, span.end + 12));
  return match === null ? -1 : span.end + match[0].length;
}

/**
 * Makes the context decision of `text`.
 * @param {string} text
 * @param {{ language: string, lexicon?: object|null, dialect?: boolean, redeStart?: object|null, lineStart?: boolean, dialectCheck?: object|null }} options
 *   dialect: the setting dialectInDialogue; redeStart: the speech state at the start of the text (like the provider); lineStart: false when the text begins
 *   in the middle of a line of the source; dialectCheck: the dictionary questions of the German spelling adapter ({ valid, hasLongerWord }); without it
 *   there is no abbreviation evidence and no sender is accepted for a chat line.
 * @returns {SpellingContext}
 */
export function decideSpellingContext(
  text,
  { language, lexicon = null, dialect = false, redeStart = null, lineStart = true, dialectCheck = null } = {}
) {
  const value = String(text ?? '');
  const inputs = decisionKey({ language, lexicon, dialect, redeStart, lineStart, dialectCheck });
  const normalizedLanguage = inputs.language;
  if (!normalizedLanguage.startsWith('de')) return emptyDecision(value, inputs);
  const tokens = tokenizeWords(value);
  const isNameLike = (word) => chatSenderLooksLikeName(word, lexicon, normalizedLanguage, dialectCheck);
  const chatSpans = mergeSpans(
    chatLines(value, { lineStart, isNameLike }),
    lowercaseChatUtterances(value, { lineStart, isChatWord: (word) => CHAT.has(word) })
  );
  const abbreviationSpans = abbreviationWordSpans(value, dialectCheck, {
    isName: (word) => knownNameWord(word, lexicon, normalizedLanguage),
  });
  // F8: the speech spans of this text and this start state, from the one run. A pure function of the text and redeStart, which are in the key.
  const speechSpans = directSpeechSpans(value, { redeStart });
  // Only the legacy sentence-start hint needs the word starts, and the genre plan behind them is the dearest part: made on first use, once.
  let sentenceStartExempt = null;
  const decide = () => {
    const plan = genrePlan(value, tokens, { dialect, redeStart, lineStart, isNameLike, chatSpans, speechSpans });
    const starts = new Set(adressTokens(value, tokens).keys());
    for (const start of plan.capitalisationFree) starts.add(start);
    const inChat = createSpanIndex(chatSpans);
    const inLowercaseQuote = createSpanIndex(lowercaseQuoteSpans(value));
    for (const token of tokens) {
      if (inChat.has(token.startOffset) || inLowercaseQuote.has(token.startOffset)) starts.add(token.startOffset);
    }
    for (const span of abbreviationSpans) {
      const next = wordStartAfterAbbreviation(value, span);
      if (next >= 0) starts.add(next);
    }
    return starts;
  };
  return Object.freeze({
    text: value,
    inputs,
    chatSpans,
    lowercaseSpans: lowercaseConventionSpans(value, chatSpans),
    abbreviationSpans,
    punctuationExempt: emoticonRanges(value, chatSpans),
    speechSpans,
    get sentenceStartExempt() {
      sentenceStartExempt ??= decide();
      return sentenceStartExempt;
    },
  });
}

function sameRedeStart(a, b) {
  if (!a || !b) return !a && !b;
  return a.ch === b.ch && a.start === b.start;
}

/**
 * A decision handed in by a caller is only used for the inputs it was made for (RK24p P1). The text alone is not enough: the same text has another
 * decision with another language, dialect setting, lexicon, speech state at its start, line start or dictionary.
 * `inputs` are the values of the check that wants to use the decision (the options of decideSpellingContext). Without them only the text and the shape
 * are compared (a shape check for callers that do not use the decision for a check); every check path passes them and makes the decision itself otherwise.
 * @param {object|null} decision
 * @param {string} text
 * @param {Partial<Parameters<typeof decideSpellingContext>[1]>} [inputs]
 */
export function isDecisionFor(decision, text, inputs = undefined) {
  if (
    decision === null ||
    typeof decision !== 'object' ||
    decision.text !== text ||
    !Array.isArray(decision.chatSpans) ||
    !Array.isArray(decision.lowercaseSpans) ||
    !Array.isArray(decision.abbreviationSpans) ||
    !Array.isArray(decision.punctuationExempt) ||
    !Array.isArray(decision.speechSpans) ||
    !('sentenceStartExempt' in decision)
  )
    return false;
  if (inputs === undefined) return true;
  const made = decision.inputs;
  if (made === null || typeof made !== 'object') return false;
  let wanted;
  try {
    wanted = decisionKey(inputs);
  } catch {
    return false; // an unsupported language: no decision fits it
  }
  return (
    made.language === wanted.language &&
    made.dialect === wanted.dialect &&
    made.lineStart === wanted.lineStart &&
    made.dialectCheck === wanted.dialectCheck &&
    made.lexicon === wanted.lexicon &&
    sameRedeStart(made.redeStart, wanted.redeStart)
  );
}
