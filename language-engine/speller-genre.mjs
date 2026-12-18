// W7-GrammatikEngine package GENRE (Sonnet 5.5, 2026-10-28): admission rules of the spelling path for genre features.
// Caller: providers.mjs, runHunspellProvider (German only). Pure file: no input or output, no Node APIs.
// All lists are our own work (Q-S03, G36); nothing was imported mechanically. The purpose of each group is stated at its list.
//
// Groups:
//   (a) INTERJECTIONS_ANYWHERE   Interjektionen and Lautmalerei that have no typo neighbour: admitted everywhere, never with a suggestion.
//   (b) INTERJECTIONS_IN_SPEECH_ONLY   short forms and typo neighbours (hä, ey, ups, ok): only in direct speech (with the setting dialectInDialogue) or in a chat line.
//   (c) CHAT             chat and SMS abbreviations (lol, omg, hdl, lg ...): only in direct speech or a chat line. In narration the finding stays.
//   (d) ITERATIV         repetition with hyphen (Hu-huuu, tock-tock): all parts are equal after shortening the Dehnung and the part is an admitted base.
//   (e) DEHNUNG          stylistic device: runs of three or more equal letters; shortened to one letter this gives a valid word (or an admitted Interjektion).
//   (f) DIALECT_EXTRA    (Mundart) only in direct speech (with the setting): closed extra list and two formation patterns (ee for ei, j for g) with a validity check of the full form.
//   (g) CASE_NUMBER      court case numbers (Aktenzeichen): "[Az.] number register number/yy" (12 Js 3456/26); register from a closed list or after the prefix Az.
//   (h) DOTTED_ABBREVIATIONS  abbreviations whose full stop follows directly (Az., lt.).
//   (i) LEXICON_GAPS     words and abbreviations missing in the dictionary, each with its source.
//   (k) ENGLISH_SPAN     GENRE-2: candidates for coherent English passages (plan.english, english-spans.mjs). The provider decides the spans with the dictionaries and
//                        checks the reported words with the English dictionary; the German rest of the paragraph stays German.
//   (l) CHAT_LOWERCASE   RK24o: in a chat span whose message is written in lower case (spans handed in by the caller, chat-context.mjs) a lower case word whose capitalised
//                        form the speller accepts is no finding (kaffee, nacht): lower case writing is the convention of the genre there.
//   (m) ABBREVIATION_EVIDENCE   RK24o: an abbreviation word that the caller proved with dictionary evidence (abbreviation-evidence.mjs), without its full stop.
//                        F7b R1: not the capitalised spelling of a lower case data abbreviation inside a sentence (speller-kontext.mjs); the speller judges it.
//   (j) SHAPES           GENRE-2: admission by shape with the neighbour guard (genre-patterns.mjs): capital-letter abbreviations (anywhere), intensifier
//                        prefixes (speech or chat line), letter-digit and vowel-less chat forms (chat line only). Needs the option `dictionary`.
// Real typos stay findings: group (a) only holds words that are no German form; (b) and (f) apply in direct speech only; (e) and (f)
// require that the speller accepts the full form.
// The caller checks the extra words (see genreExtraWords) with the speller in a separate call (like speller-spfa.mjs).
import { directSpeechSpans } from './dialect-dialogue.mjs';
import { createTypoNeighbourGuard } from './typo-neighbour.mjs';
import { isAbbreviationShape, isIntensifierForm, isChatForm, alphanumericRun } from './genre-patterns.mjs';
import { englishSpanPlan } from './english-spans.mjs';
import { capitalisedAbbreviationInSentence } from './speller-kontext.mjs';

const lower = (word) => String(word).normalize('NFC').toLocaleLowerCase('de-DE');

/** (a) Lautmalerei and Interjektionen, admitted everywhere. Only words missing in the dictionary and without a common typo neighbour. */
export const INTERJECTIONS_ANYWHERE = Object.freeze(
  new Set([
    // Lautmalerei: noises
    'tock',
    'tack',
    'ratsch',
    'schlurf',
    'plitsch',
    'plopp',
    'bumm',
    'wumm',
    'klong',
    'dong',
    'tapp',
    'trapp',
    'stampf',
    'knirsch',
    'zisch',
    'rums',
    'rumms',
    'peng',
    'tropf',
    'klack',
    'klirr',
    'klatsch',
    'schnapp',
    'schwupp',
    'schwupps',
    'wusch',
    'fauch',
    'zack',
    'knack',
    'bamm',
    'boing',
    'klapper',
    'rattatta',
    'tatütata',
    'schnauf',
    'hechel',
    'keuch',
    'ächz',
    'stöhn',
    'seufz',
    'schluchz',
    'schnarch',
    'gluck',
    'gluckgluck',
    'wuff',
    'quak',
    'krah',
    'kikeriki',
    'miau',
    // Lautmalerei: silence and hissing
    'psst',
    'pssst',
    'ssst',
    'sssst',
    'pscht',
    'scht',
    'sss',
    'zzz',
    'grrr',
    'brr',
    'brrr',
    'knurr',
    // Interjektionen
    'mhm',
    'mmh',
    'hmm',
    'hmmm',
    'pff',
    'pfff',
    'pffft',
    'pah',
    'tsk',
    'tsss',
    'boah',
    'bäh',
    'bääh',
    'igitt',
    'iih',
    'iiih',
    'oha',
    'juhu',
    'hehe',
    'hihi',
    'hoho',
    'huhu',
    'hach',
    'oje',
    'ohje',
    'ojemine',
    'ätsch',
    'aah',
    'ooh',
    'ohh',
    'uhh',
    'juchhu',
    'hurrah',
    'heissa',
    'hopsa',
    'holla',
  ])
);

/** One neighbour guard per dictionary function (the guard caches its answers). */
const GUARDS = new WeakMap();
function guardFor(dictionary) {
  if (!GUARDS.has(dictionary.valid))
    GUARDS.set(dictionary.valid, createTypoNeighbourGuard({ valid: dictionary.valid, rank: dictionary.rank ?? null }));
  return GUARDS.get(dictionary.valid);
}

/** (b) Short forms and typo neighbours: only in direct speech or a chat line. */
export const INTERJECTIONS_IN_SPEECH_ONLY = Object.freeze(
  new Set([
    'hä',
    'ey',
    'öh',
    'äh',
    'mh',
    'tz',
    'ph',
    'pst',
    'sst',
    'sch',
    'ups',
    'jo',
    'joa',
    'ne',
    'ok',
    'hui',
    'bam',
    'zick',
    'ole',
    'wau',
    'uh',
    'ui',
    'nöö',
    'neee',
    'jaja',
    'chill',
    'digga',
    'jou',
  ])
);

/** (c) Chat and SMS abbreviations: only in direct speech or a chat line. */
export const CHAT = Object.freeze(
  new Set([
    'hdl',
    'lol',
    'omg',
    'lg',
    'vg',
    'mfg',
    'btw',
    'rofl',
    'wtf',
    'bb',
    'thx',
    'tbh',
    'imo',
    'idk',
    'gn8',
    'gg',
    'asap',
    'hdgdl',
    'hdf',
    'ok',
  ])
);

/** Bases for Iterativa (d): short sound syllables that only make sense repeated. */
const ITERATIV_BASE = Object.freeze(
  new Set(['hu', 'ha', 'he', 'hi', 'ho', 'ju', 'tu', 'ti', 'ta', 'to', 'tick', 'tack', 'tock'])
);

/** (f) Mundart in direct speech, closed extra list (Bavarian, Austrian): woar = war, ko = kann, nia = nie, nimma = nicht mehr. */
export const DIALECT_EXTRA = Object.freeze(new Set(['woar', 'ko', 'nia', 'nimma']));

/** (h) Abbreviations whose full stop follows directly in the text: Az. (Aktenzeichen), lt. (laut). */
export const DOTTED_ABBREVIATIONS = Object.freeze(new Set(['az', 'lt']));

/**
 * (i) Lexicon gaps: words and abbreviations missing in the dictionary. Spelling admission only (no word class, gender or case data for the grammar),
 * each entry with its source (facts, retrieved 2026-10-28; no text copied). An entry in lower case admits the lower case form and the capitalised
 * form at the start of a sentence, any other entry admits exactly the given spelling. Only forms that a source attests.
 */
export const LEXICON_GAPS = Object.freeze({
  sorry: 'de.wiktionary.org/wiki/sorry (German: Interjektion, colloquial)',
  mega: 'duden.de/rechtschreibung/mega (Adjektiv, indeclinable, colloquial)',
  Crush: 'duden.de/rechtschreibung/Crush (Substantiv, masculine)',
  Babe: 'de.wiktionary.org/wiki/Baby (synonym Babe, salopp)',
  Glock: 'de.wiktionary.org/wiki/Glock (Substantiv, feminine; Glocks)',
  Glocks: 'de.wiktionary.org/wiki/Glock (plural)',
  LKA: 'de.wiktionary.org/wiki/LKA (abbreviation: Landeskriminalamt)',
  MP: 'de.wiktionary.org/wiki/MP (abbreviation: Maschinenpistole, Militärpolizei)',
  KTU: 'de.wikipedia.org/wiki/Liste_polizeilicher_Abkürzungen (Kriminaltechnische Untersuchung)',
  // GENRE-2: authority and organisation abbreviations that look like a typo of a short word (the neighbour guard of the shape rule keeps them out), each with its source.
  MEK: 'de.wikipedia.org/wiki/Liste_polizeilicher_Abkürzungen (Mobiles Einsatzkommando; (retrieved 2026-11-01))',
  GSG: 'de.wikipedia.org/wiki/Liste_polizeilicher_Abkürzungen (GSG 9, Grenzschutzgruppe 9; (retrieved 2026-11-01))',
  SOKO: 'de.wikipedia.org/wiki/Liste_polizeilicher_Abkürzungen (Sonderkommission; (retrieved 2026-11-01))',
  THW: 'de.wikipedia.org/wiki/Technisches_Hilfswerk (Bundesanstalt Technisches Hilfswerk; (retrieved 2026-11-01))',
  DLRG: 'de.wikipedia.org/wiki/Deutsche_Lebens-Rettungs-Gesellschaft ((retrieved 2026-11-01))',
  BAMF: 'de.wikipedia.org/wiki/Bundesamt_für_Migration_und_Flüchtlinge ((retrieved 2026-11-01))',
  BSI: 'de.wikipedia.org/wiki/Bundesamt_für_Sicherheit_in_der_Informationstechnik ((retrieved 2026-11-01))',
  GBA: 'de.wikipedia.org/wiki/Generalbundesanwalt (Generalbundesanwalt beim Bundesgerichtshof; (retrieved 2026-11-01))',
});
const LEXICON_GAPS_LOWERCASE = Object.freeze(new Set(Object.keys(LEXICON_GAPS).filter((key) => key === lower(key))));

/** Kinship and address nouns that are common nouns but plausible chat senders (Mama: lol). Closed list, our own work. */
export const SENDER_ADDRESS_WORDS = Object.freeze(
  new Set([
    'Mama',
    'Mami',
    'Mutti',
    'Papa',
    'Papi',
    'Vati',
    'Oma',
    'Opa',
    'Schatz',
    'Schatzi',
    'Liebling',
    'Chef',
    'Chefin',
    'Bruder',
    'Schwester',
    'Onkel',
    'Tante',
  ])
);

/** Register codes of German courts and prosecutors (Aktenzeichen), closed list; any other code needs the prefix Az. or Aktenzeichen. */
export const REGISTER_CODES = Object.freeze(
  new Set([
    'Js',
    'UJs',
    'Ks',
    'KLs',
    'Ls',
    'Ds',
    'Gs',
    'Cs',
    'Bs',
    'Ns',
    'Qs',
    'Ss',
    'VRs',
    'VRJs',
    'ARs',
    'BRs',
    'BJs',
    'OWi',
    'AR',
    'UR',
    'Ca',
  ])
);

/** Radio procedure word, only in direct speech or a chat line (typo neighbour of oder and Ober). Source: de.wikipedia.org/wiki/Mayday_(Notruf), sample procedure with "Over". */
export const RADIO_SPEECH_ONLY = Object.freeze(new Set(['over']));

/**
 * Chat line (a whole paragraph). A line is a chat line only when the evidence stands at the START of the line or the line consists of chat elements only:
 *   - time prefix at the line start (12:31 ..., [12:31] ...; a bracketed 10.30 as well), never a price, a plain number or a narrated time (12:30 Uhr);
 *   - sender at the line start: one or two capitalised words that look like a name (isNameLike), a colon, a lower case start of the message
 *     (Anna: ok ...), or a kinship or address word of the closed list SENDER_ADDRESS_WORDS (Mama: ok ...). Any other common noun, an adjective or an
 *     ordinal phrase before the colon (Wichtig: ..., Kapitel 3: ...) is no sender;
 *   - an emoticon (at a word boundary: xDrive is no emoticon) or emoji at the line start;
 *   - a line that consists only of chat abbreviations, short interjections, emoticons and emoji.
 * A colon in the middle of a narrated sentence, a price, a trademark sign or an emoticon inside normal prose make no chat line.
 * lineStart is false when the checked text begins in the middle of a line of the source: then its first line is a fragment, and prefix
 * evidence at its start proves nothing. isNameLike(word) decides whether a capitalised word can be a sender; without it no sender is accepted.
 */
const CHAT_TIME = /^\s*(?:[[(]\s*)?(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*[\])])?\s(?!\s*Uhr\b)/u;
const CHAT_TIME_BRACKET = /^\s*[[(]\s*(?:[01]?\d|2[0-3])\.[0-5]\d\s*[\])]\s/u;
const CHAT_SENDER = /^\s*(\p{Lu}[\p{L}_.-]{0,19}(?: \p{Lu}[\p{L}_.-]{0,19})?):\s+\p{Ll}/u;
const EMOTICON_SOURCE = String.raw`:-?[)(DPpOo/]|;-?[)D]|xD|XD|<3`;
const EMOJI_SOURCE = String.raw`(?![\u00A9\u00AE\u2122\u203C\u2049])\p{Extended_Pictographic}`;
const CHAT_START_ELEMENT = new RegExp(`^\\s*(?:(?:${EMOTICON_SOURCE})(?=$|[\\s.,!?)])|${EMOJI_SOURCE})`, 'u');
const CHAT_ELEMENT_ONLY = new RegExp(`^(?:${EMOTICON_SOURCE}|${EMOJI_SOURCE})+$`, 'u');

function isChatElementsOnly(line) {
  const tokens = line.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2) return false; // a single word on a line (a letter closing such as mfg) is no chat evidence
  return tokens.every((token) => {
    const core = lower(token.replace(/[.,!?…:;"„“”«»]+$/u, '').replace(/^["„“”«»]+/u, ''));
    return (
      CHAT_ELEMENT_ONLY.test(token) || (core.length > 0 && (CHAT.has(core) || INTERJECTIONS_IN_SPEECH_ONLY.has(core)))
    );
  });
}

/** Offsets of the chat lines: [{ start, end }]. */
export function chatLines(text, { lineStart = true, isNameLike = () => false } = {}) {
  const value = String(text ?? '');
  const lines = [];
  let start = 0;
  let first = true;
  while (start <= value.length) {
    let end = value.indexOf('\n', start);
    if (end < 0) end = value.length;
    const line = value.slice(start, end);
    const sender = CHAT_SENDER.exec(line);
    const senderEvidence =
      sender !== null && sender[1].split(' ').every((word) => SENDER_ADDRESS_WORDS.has(word) || isNameLike(word));
    const prefixEvidence =
      !(first && !lineStart) &&
      (CHAT_TIME.test(line) || CHAT_TIME_BRACKET.test(line) || senderEvidence || CHAT_START_ELEMENT.test(line));
    if (line.trim() && (prefixEvidence || isChatElementsOnly(line))) lines.push({ start, end });
    first = false;
    if (end >= value.length) break;
    start = end + 1;
  }
  return lines;
}

/**
 * Index over sorted, non-overlapping half-open intervals { start, end }. has(offset) is a binary search (O(log n) per query, any query order),
 * so a plan over many speech spans, chat lines and case numbers stays near linear. Empty intervals contain nothing and are dropped.
 * `stats.steps` (optional) counts the comparisons, for structural tests.
 */
export function createSpanIndex(spans, stats = null) {
  const sorted = spans.filter((span) => span.end > span.start).sort((a, b) => a.start - b.start);
  return {
    has(offset) {
      let low = 0;
      let high = sorted.length - 1;
      let found = -1;
      while (low <= high) {
        if (stats) stats.steps++;
        const middle = (low + high) >> 1;
        if (sorted[middle].start <= offset) {
          found = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      return found >= 0 && offset < sorted[found].end;
    },
  };
}

function capitalise(word) {
  return word.charAt(0).toLocaleUpperCase('de-DE') + word.slice(1);
}

/** Letters that may be stretched: vowels and the continuants m, n, s, h, r (Neiiin, Mmmh, Sssst, Aaah, Brrr). Triple f, l, t, d etc. (aufff) stay typos. */
const STRETCHABLE = /^[aeiouäöüymnshr]$/iu;

/**
 * Shorten runs of three or more equal stretchable letters to `keep` letters (1: Neiiin -> Nein; 2: Kaffeee -> Kaffee). Case-insensitive,
 * the run keeps its first letters.
 */
export function shortenDehnung(word, keep = 1) {
  return String(word).replace(/(\p{L})\1{2,}/giu, (run, letter) =>
    STRETCHABLE.test(letter) ? run.slice(0, keep) : run
  );
}

/** The word holds at least one Dehnung, and every triple run is made of stretchable letters. */
function hasDehnung(word) {
  const runs = [...String(word).matchAll(/(\p{L})\1{2,}/giu)];
  return runs.length > 0 && runs.every((run) => STRETCHABLE.test(run[1]));
}

/** Sentence start or speech start: only white space and opening marks before it, or a sentence end before it. */
function atSentenceStart(text, offset) {
  let i = offset - 1;
  while (i >= 0 && /[\s„“"«»‚‘(\[]/u.test(text[i])) i--;
  if (i < 0) return true;
  return /[.!?…:]/u.test(text[i]) || text[i] === '\n';
}

/**
 * Spans of the register codes of court case numbers (Aktenzeichen) in the text: "[Az.] number register number/yy". The register code needs the
 * prefix (Az., Aktenzeichen) or a place in the closed list of real register codes.
 */
export function caseNumberSpans(value) {
  const spans = [];
  const pattern =
    /(?<![\p{L}\d])(?:(Az\.?|Aktenzeichen:?)\s+)?\d{1,3}\s+(\p{Lu}[\p{L}]{0,3})\s+\d{1,5}\/(?:\d{2}|\d{4})(?![\p{L}\d])/dgu;
  for (const match of value.matchAll(pattern)) {
    if (match[1] === undefined && !REGISTER_CODES.has(match[2])) continue;
    const [start, end] = match.indices[2];
    spans.push({ start, end });
  }
  return spans;
}

/**
 * Plan for the words of a text. tokens: result of tokenizeWords(). Options: dialect (setting dialectInDialogue, the speech groups apply only with it),
 * redeStart (speech state at the start of a checked piece, like dialect-dialogue.redeZustandBei), lineStart (false when the text begins in the middle of a
 * line of the source), isNameLike (can this capitalised word be the sender name of a chat line?), dictionary ({ valid, rank }: the shape rules
 * of group (j) are off without it).
 * RK24o: the context spans can be handed in as ONE decision of the caller (spelling-context.mjs) instead of being derived here: chatSpans (chat lines and
 * lower case chat utterances, replaces chatLines), lowercaseSpans (chat spans written in lower case: group (l)), abbreviationSpans (group (m)).
 * Without chatSpans the chat lines are derived from the text, as before; the other two default to none.
 * Returns { english: { candidates, has, size }  - candidates for English spans (englishSpanPlan),
 *           direct: Map<startOffset, ruleName>  - apply without dictionary check,
 *           capitalisationFree: Set<startOffset>  - the places of `direct` where the context lifts the capital letter at a sentence start (Aktenzeichen, iterative word,
 *             direct speech or chat line); an interjection of plain narration is a valid word, but its sentence start still wants the capital letter,
 *           conditional: Map<startOffset, { rule, parts: string[], any?: boolean, hint?: boolean }>  - apply if the speller accepts every part (one part for alternatives) }.
 * The extra words come from genreExtraWords().
 */
export function genrePlan(
  text,
  tokens,
  {
    dialect = false,
    redeStart = null,
    lineStart = true,
    isNameLike = () => false,
    dictionary = null,
    chatSpans = null,
    lowercaseSpans = [],
    abbreviationSpans = [],
    speechSpans = null,
  } = {}
) {
  const value = String(text ?? '');
  const direct = new Map();
  const capitalisationFree = new Set();
  const conditional = new Map();
  const list = Array.isArray(tokens) ? tokens : [];
  // F8: the speech spans of the context decision of the caller; without them the one speech run is asked with redeStart.
  const allSpeechSpans = speechSpans ?? directSpeechSpans(value, { redeStart });
  const speechIndex = createSpanIndex(dialect ? allSpeechSpans : []);
  const allSpeechIndex = createSpanIndex(allSpeechSpans);
  const chatIndex = createSpanIndex(chatSpans ?? chatLines(value, { lineStart, isNameLike }));
  const lowercaseIndex = createSpanIndex(lowercaseSpans);
  const abbreviationStarts = new Set(abbreviationSpans.map((span) => span.start));
  const inContext = (offset) => speechIndex.has(offset) || chatIndex.has(offset);
  const english = englishSpanPlan(value, list);
  const shapeLexicon =
    typeof dictionary?.valid === 'function' ? { valid: dictionary.valid, guard: guardFor(dictionary) } : null;
  const caseNumberIndex = createSpanIndex(caseNumberSpans(value));
  for (const token of list) {
    const word = String(token.word ?? '').normalize('NFC');
    const small = lower(word);
    const begin = token.startOffset;
    if (small.length === 0) continue;
    // (g) Aktenzeichen
    if (caseNumberIndex.has(begin)) {
      direct.set(begin, 'GENRE-CASE-NUMBER');
      capitalisationFree.add(begin);
      continue;
    }
    // (h) abbreviation with a directly following full stop
    if (DOTTED_ABBREVIATIONS.has(small) && value[token.endOffset] === '.') {
      direct.set(begin, 'GENRE-ABBREVIATION');
      continue;
    }
    // (m) abbreviation word with dictionary evidence (the full stop stays outside the span). F7b R1: not the capitalised spelling of a lower case
    // data abbreviation inside a sentence ("Wir fahren Bzw. gehen", speller-kontext.mjs): the speller judges that word, while the span stays evidence
    // for the core and the sentence-start decision (spelling-context.mjs).
    if (abbreviationStarts.has(begin) && !capitalisedAbbreviationInSentence(value, token)) {
      direct.set(begin, 'GENRE-ABBREVIATION-EVIDENCE');
      continue;
    }
    // (i) lexicon gaps with source
    if (Object.hasOwn(LEXICON_GAPS, word) || (word === capitalise(small) && LEXICON_GAPS_LOWERCASE.has(small))) {
      direct.set(begin, 'GENRE-LEXICON');
      continue;
    }
    // (a) everywhere
    if (INTERJECTIONS_ANYWHERE.has(small)) {
      direct.set(begin, 'GENRE-INTERJEKTION');
      continue;
    }
    const inContextHere = inContext(begin);
    // (b), (c) and the radio word: only in direct speech or a chat line
    if (inContextHere && (INTERJECTIONS_IN_SPEECH_ONLY.has(small) || CHAT.has(small) || RADIO_SPEECH_ONLY.has(small))) {
      direct.set(begin, CHAT.has(small) ? 'GENRE-CHAT' : 'GENRE-INTERJEKTION-IN-SPEECH');
      capitalisationFree.add(begin);
      continue;
    }
    // (j) shapes with the neighbour guard (only with a dictionary)
    if (shapeLexicon !== null) {
      if (isAbbreviationShape(word, shapeLexicon)) {
        direct.set(begin, 'GENRE-ABBREVIATION-SHAPE');
        continue;
      }
      if (inContextHere && isIntensifierForm(word, shapeLexicon)) {
        direct.set(begin, 'GENRE-INTENSIFIER');
        capitalisationFree.add(begin);
        continue;
      }
      if (chatIndex.has(begin) && isChatForm(alphanumericRun(value, token), shapeLexicon)) {
        direct.set(begin, 'GENRE-CHAT-FORM');
        capitalisationFree.add(begin);
        continue;
      }
    }
    // (d) iterative with hyphen: equal parts after shortening the Dehnung, admitted base
    if (small.includes('-') && !small.includes("'") && !small.includes('’')) {
      const parts = small.split('-').map((part) => shortenDehnung(part));
      if (
        parts.length >= 2 &&
        parts.every((part) => part === parts[0] && part.length >= 2) &&
        (ITERATIV_BASE.has(parts[0]) ||
          INTERJECTIONS_ANYWHERE.has(parts[0]) ||
          (inContextHere && INTERJECTIONS_IN_SPEECH_ONLY.has(parts[0])))
      ) {
        direct.set(begin, 'GENRE-ITERATIV');
        capitalisationFree.add(begin);
        continue;
      }
    }
    // (e) Dehnung: the full form after shortening is valid or an admitted Interjektion
    if (!small.includes('-') && hasDehnung(small)) {
      const shortened = shortenDehnung(word);
      const shortenedSmall = lower(shortened);
      if (
        INTERJECTIONS_ANYWHERE.has(shortenedSmall) ||
        (inContextHere && (INTERJECTIONS_IN_SPEECH_ONLY.has(shortenedSmall) || CHAT.has(shortenedSmall)))
      ) {
        direct.set(begin, 'GENRE-DEHNUNG');
        if (inContextHere) capitalisationFree.add(begin);
        continue;
      }
      const allCaps = word === word.toLocaleUpperCase('de-DE') && word.length > 1;
      // Two candidates: runs shortened to one letter (Neiiin -> Nein) or to two (Kaffeee -> Kaffee); one valid form is enough.
      const parts = [
        ...new Set(
          [shortened, shortenDehnung(word, 2)].map((form) => (allCaps ? form.toLocaleLowerCase('de-DE') : form))
        ),
      ];
      // Signals of a stylistic stretch: direct speech, chat line, or directly before !, ? or an ellipsis. Without a signal (plain narration) the
      // word only gets a hint with the normal form (Kaffeee -> Kaffee?), so typed triple letters stay visible.
      const signal =
        inContextHere ||
        allSpeechIndex.has(begin) ||
        /^(?:[!?…]|\.\.\.)/u.test(value.slice(token.endOffset, token.endOffset + 3));
      // A capital letter inside a sentence marks a noun: the normal form must then be a noun (Heeer: Heer, not the adverb Her).
      const nounPosition = word !== small && !atSentenceStart(value, begin);
      conditional.set(begin, { rule: 'GENRE-DEHNUNG', parts, any: true, hint: !signal, nounPosition });
      continue;
    }
    // (f) Mundart in direct speech (setting): extra list, ee for ei, j for g
    if (dialect && speechIndex.has(begin)) {
      if (DIALECT_EXTRA.has(small)) {
        direct.set(begin, 'GENRE-MUNDART');
        capitalisationFree.add(begin);
        continue;
      }
      const capitalised = word.charAt(0) !== word.charAt(0).toLocaleLowerCase('de-DE');
      if (capitalised && !atSentenceStart(value, begin)) continue;
      const candidates = [];
      // ee for ei only in the Berlin forms of kein/mein/dein/sein/ein (keen, meene, eener ...) and weiß (weeß, weeßte);
      // j for g only between vowels (Wejen) and in jut-.
      if (/^[kmds]?een(?:e|en|em|er|es)?$/u.test(small) || /^wee(?:ß|ss)(?:t|te)?$/u.test(small))
        candidates.push(small.replace(/ee/u, 'ei'));
      if (/(?<=[aeiouäöü])j(?=[aeiouäöü])/u.test(small))
        candidates.push(small.replace(/(?<=[aeiouäöü])j(?=[aeiouäöü])/gu, 'g'));
      else if (/^jut(?:e|en|em|er|es)?$/u.test(small)) candidates.push(small.replace(/^j/u, 'g'));
      const fullForms = candidates
        .filter((candidate) => candidate !== small && candidate.length >= 3)
        .map((candidate) => (capitalised ? capitalise(candidate) : candidate));
      if (fullForms.length) conditional.set(begin, { rule: 'GENRE-MUNDART', parts: fullForms.slice(0, 1) });
    }
    // (l) lower case writing is the convention of this chat message: the capitalised form decides (the speller must accept it)
    if (!conditional.has(begin) && word === small && small.length >= 2 && lowercaseIndex.has(begin))
      conditional.set(begin, { rule: 'GENRE-CHAT-LOWERCASE', parts: [capitalise(small)] });
  }
  // Early admissions (for example an interjection or lexicon gap) still inherit their speech/chat context.
  // This also covers a quote opened before the checked piece; plain narration keeps its capitalization hint.
  for (const begin of direct.keys()) if (inContext(begin)) capitalisationFree.add(begin);
  return { direct, capitalisationFree, conditional, english };
}

/** Readings of an uninflected or base form: nominative singular noun, infinitive, predicative adjective and the uninflected word classes. */
const BASE_FORM_READING = /^(?:SUB:NOM:SIN|VER:INF|ADJ:PRD|ADV|KON|PRP|PTK|INT)/u;
const NOUN_READING = /^(?:SUB|EIG)/u;

/**
 * The valid normal forms of the conditional entry at this place, best first. When several shortenings are valid words (Kaffeee: Kaffe, Kaffee)
 * the order does not follow the shortening order but the information at hand:
 *   0. for a capitalised word inside a sentence (a noun position): a form with a noun reading before one without. The dictionary rank is the rank of
 *      the folded lower case word and cannot tell the noun Heer from the adverb Her, so the written capital letter is kept as evidence;
 *   1. the frequency rank of the dictionary (evidence.rank(word) -> number or undefined; a higher rank is the more common word);
 *   2. a base-form reading before an inflected-form reading (evidence.readings(word) -> tags or undefined).
 * An empty reading list means "unknown", not "no base form": it never decides.
 * Only forms tied at the best position are returned: one form when the evidence decides, several (best tie first) when it does not or when
 * the evidence is missing. Nothing is invented: a missing rank or reading ranks all forms alike. isValid(word) -> boolean releases a form.
 */
export function genreNormalForms(plan, begin, isValid, { rank = null, readings = null } = {}) {
  const entry = plan?.conditional.get(begin);
  const valid = (entry?.parts ?? []).filter((part) => isValid(part));
  const known = (value) => (Number.isFinite(value) ? value : null);
  const scored = valid.map((word) => {
    const tags = readings?.(word);
    const hasReadings = Array.isArray(tags) && tags.length > 0;
    return {
      word,
      rank: known(rank?.(word)),
      base: hasReadings ? tags.some((tag) => BASE_FORM_READING.test(tag)) : null,
      noun: hasReadings ? tags.some((tag) => NOUN_READING.test(tag)) : null,
    };
  });
  const better = (a, b) => {
    if (entry?.nounPosition === true && a.noun !== null && b.noun !== null && a.noun !== b.noun) return a.noun;
    if (a.rank !== null && b.rank !== null && a.rank !== b.rank) return a.rank > b.rank;
    if (a.base !== null && b.base !== null && a.base !== b.base) return a.base;
    return false;
  };
  const best = scored.filter((candidate) => !scored.some((other) => better(other, candidate)));
  return best.map((candidate) => candidate.word);
}

/** Extra words for the speller: the parts of the conditional entries at places where the speller reports the word (isFinding(startOffset)). */
export function genreExtraWords(plan, isFinding) {
  const extra = new Set();
  if (!plan) return [];
  for (const [begin, entry] of plan.conditional) if (isFinding(begin)) for (const part of entry.parts) extra.add(part);
  return [...extra];
}

/** The conditional entry at this place is a hint (stretched word in plain narration), not a silent admission. */
export function genreIsHint(plan, begin) {
  return plan?.conditional.get(begin)?.hint === true;
}

/** Rule that applies to the word (all parts valid, or one valid part for alternatives), otherwise null. isValid(word) -> boolean. */
export function genreApplies(plan, begin, isValid) {
  const entry = plan?.conditional.get(begin);
  if (!entry) return null;
  const valid = entry.any ? entry.parts.some((part) => isValid(part)) : entry.parts.every((part) => isValid(part));
  return valid ? entry.rule : null;
}
