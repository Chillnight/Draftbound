// Context rules built on clause-analysis.mjs (W6.3, agent SA). Same definition and runner convention as runW6RrRules in
// additional-rules.mjs: a frozen definition per rule id, and a runner that returns issues with UTF-16 offsets.
// The runner needs the injected morphology dictionary (and synthesis dictionary for DB-DE-CTX-0001). It never reads files.
// Precision gate: a finding is reported only for a clause whose type is unambiguous; dialogue is excluded from
// DB-DE-CTX-0001; DB-DE-CTX-0002 tolerates dialogue (colloquial "weil" + V2 in speech is not reported there).
import { analyzeSentences, SEPARABLE_PARTICLES, readingFromTag } from './clause-analysis.mjs';
import { normalizeRedeStart, redeZustandBei } from './dialect-dialogue.mjs';
import { isWordKnown } from './lexicons.mjs';

// v4: DB-DE-ORTHO-0024/0025 take the state of direct speech from the one speech run (it ends at the line end); DB-DE-ORTHO-0025 is silent on a pair formula
export const CONTEXT_RULE_REVISION = 'context-rules-2026-11-22-v5';
const PROFILES = ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'];
const definition = (id, category, severity, description, explanation, source, extra = {}) =>
  Object.freeze({
    id,
    version: 1,
    language: 'de',
    category,
    severity,
    profiles: PROFILES,
    description,
    explanation,
    source,
    documentationId: id,
    autoFixSafety: 'REVIEW_REQUIRED',
    requiresMorphology: true,
    requiresClauseAnalysis: true,
    ...extra,
  });

// A2 (W6-Nacharbeit-2): DB-DE-ORTHO-0024 (lower-case noun after an article) and DB-DE-ORTHO-0025 (capitalised finite
// verb mid-sentence). Merged into this file so that the browser language graph needs no new module (server.mjs allowlist).

export const NOUN_CASING_RULE_ID = 'DB-DE-ORTHO-0024';
export const NOUN_CASING_REVISION = 'noun-casing-2026-10-12-v1';

export const NOUN_CASING_RULE = Object.freeze({
  id: NOUN_CASING_RULE_ID,
  version: 2, // v2: the state of direct speech comes from the one speech run (every pair of marks; it ends at the line end)
  language: 'de',
  category: 'ORTHOGRAPHY',
  severity: 'warning',
  profiles: PROFILES,
  description: 'Kleingeschriebenes Nomen nach Artikel',
  explanation:
    'Ein Nomen wird großgeschrieben. Steht ein kleingeschriebenes Wort direkt nach einem Artikel oder Determinativ (gegebenenfalls mit Adjektiven) und ist die großgeschriebene Form ein Nomen, schlägt die Regel die Großschreibung vor: „die windeln“ wird zu „die Windeln“. Die Regel meldet nicht, wenn das Wort auch anders gelesen werden kann: vor dem Artikel steht ein Komma (Relativsatz), vor dem Wort steht „zu“, das Wort steht in Anführungszeichen oder am Ende eines Nebensatzes, oder das Wort ist ein Adjektiv, Pronomen oder Zahlwort.',
  source: 'Amtliches Regelwerk 2024 (Groß- und Kleinschreibung, Substantive); Draftbound context rule (agent A2)',
  documentationId: NOUN_CASING_RULE_ID,
  autoFixSafety: 'REVIEW_REQUIRED',
  requiresMorphology: true,
  requiresClauseAnalysis: false,
});

// Articles and determiners (lower case). The relative subset is used for the comma exclusion.
const DETERMINERS = new Set([
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'eines',
  'kein',
  'keine',
  'keinen',
  'keinem',
  'keiner',
  'keines',
  'mein',
  'meine',
  'meinen',
  'meinem',
  'meiner',
  'meines',
  'dein',
  'deine',
  'deinen',
  'deinem',
  'deiner',
  'deines',
  'sein',
  'seine',
  'seinen',
  'seinem',
  'seiner',
  'seines',
  'ihr',
  'ihre',
  'ihren',
  'ihrem',
  'ihrer',
  'ihres',
  'unser',
  'unsere',
  'unseren',
  'unserem',
  'unserer',
  'unseres',
  'euer',
  'eure',
  'euren',
  'eurem',
  'eurer',
  'eures',
  'dieser',
  'diese',
  'diesen',
  'diesem',
  'dieses',
  'jener',
  'jene',
  'jenen',
  'jenem',
  'jenes',
  'jeder',
  'jede',
  'jedem',
  'jeden',
  'jedes',
  'welcher',
  'welche',
  'welchen',
  'welchem',
  'welches',
  'alle',
  'viele',
  'einige',
  'mehrere',
  'all',
  'allen',
  'allem',
  'aller',
]);
// Fixed indefinite numerals written in lower case ("ein paar", "ein bißchen"); the noun reading is not meant here.
const NUMERAL_WORDS = new Set(['paar', 'bißchen', 'bisschen']);
// Number words (lemmas, lower case). A capitalised number word used as a noun is a numeral, not a noun to capitalise.
const NUMBER_LEMMAS = new Set([
  'eins',
  'zwei',
  'drei',
  'vier',
  'fünf',
  'sechs',
  'sieben',
  'acht',
  'neun',
  'zehn',
  'elf',
  'zwölf',
  'zwanzig',
  'dreißig',
  'vierzig',
  'fünfzig',
  'sechzig',
  'siebzig',
  'achtzig',
  'neunzig',
  'hundert',
  'tausend',
  'million',
  'milliarde',
]);
const RELATIVE = new Set(['der', 'die', 'das', 'den', 'dem', 'denen', 'deren']);
const SUBORDINATORS = new Set([
  'weil',
  'dass',
  'daß',
  'ob',
  'wenn',
  'als',
  'obwohl',
  'obgleich',
  'während',
  'bevor',
  'nachdem',
  'damit',
  'falls',
  'sobald',
  'bis',
  'indem',
  'sodass',
  'sofern',
  'solange',
  'da',
  'wie',
  'weshalb',
  'weswegen',
  'wodurch',
  'wobei',
  'worauf',
]);
// Readings that make a lower-case word a non-noun: closed classes and adjectives. Verbs are tested in the loop (see below).
const NON_NOUN_UPOS = new Set(['ADJ', 'DET', 'PRON', 'NUM', 'ADV', 'ADP', 'SCONJ', 'CCONJ', 'PART', 'INTJ', 'AUX']);

// Word tokens: letters, optionally joined by an apostrophe or a hyphen.
const TOKEN = /[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*/gu;
const PLAIN_GAP = /^[ \t\u00a0]+$/u;
const CLOSE_OR_OPEN_TYPO = /["„“”«»]/u;

function wordTokens(text) {
  const out = [];
  for (const match of text.matchAll(TOKEN)) {
    const value = match[0];
    out.push({ text: value, lower: value.toLowerCase(), start: match.index, end: match.index + value.length });
  }
  return out;
}

const isLowerWord = (word) => word === word.toLowerCase() && word !== word.toUpperCase();
const lowerFirst = (word) => {
  const first = String.fromCodePoint(word.codePointAt(0));
  return first.toLowerCase() + word.slice(first.length);
};
const upperFirst = (word) => {
  const first = String.fromCodePoint(word.codePointAt(0));
  return first.toUpperCase() + word.slice(first.length);
};

// Readings of an exact dictionary surface (case-sensitive), cached per call.
function readingsOf(cache, morphology, surface) {
  let value = cache.get(surface);
  if (value === undefined) {
    value = (morphology.lookup(surface) ?? []).map((entry) => readingFromTag(entry.lemma, entry.tag));
    cache.set(surface, value);
  }
  return value;
}

// True when the text between two tokens is spaces only (no comma, dash, quote or sentence end).
function plainGap(text, a, b) {
  return PLAIN_GAP.test(text.slice(a, b));
}

/**
 * State of direct speech at the positions of one text, from the one speech run of the engine (dialect-dialogue.mjs) instead of an own count of
 * quotation marks. The state ends at every line end, so an open mark in an earlier paragraph does not reach a later one, and the verdict of a
 * paragraph does not depend on the text checked before it. redeStart is the state at the start of the text (a window that begins inside a speech).
 * @param {string} text
 * @param {{ ch: string, start: number } | null} redeStart
 * @param {{ start: number, end: number }[] | null} [speechSpans] the speech spans of the context decision of this text (F8); with them no run is made
 * @returns {(pos: number) => boolean} True when a direct speech is open before pos. Ascending positions run in one pass; an earlier one restarts.
 */
function createSpeechStateAt(text, redeStart, speechSpans = null) {
  if (Array.isArray(speechSpans)) return (pos) => speechSpans.some((span) => pos >= span.start && pos < span.end);
  const initial = normalizeRedeStart(redeStart);
  let from = 0;
  let state = initial;
  return (pos) => {
    if (pos < from) {
      from = 0;
      state = initial;
    }
    state = redeZustandBei(text, pos, { von: from, zustand: state });
    from = pos;
    return state !== null;
  };
}

function precededByComma(text, pos) {
  let p = pos - 1;
  while (p >= 0 && (text[p] === ' ' || text[p] === '\u00a0')) p -= 1;
  return p >= 0 && text[p] === ',';
}

// The word ends a subordinate clause (nothing but punctuation or the end follows) and a subordinator opens that clause
// in the same sentence (scan back from the determiner to a sentence end).
function endsSubordinateClause(text, toks, i, k) {
  const next = toks[i + 1];
  const tail = next ? text.slice(toks[i].end, next.start) : '';
  const atEnd = !next || /[^\p{L}\p{M}\s]/u.test(tail);
  if (!atEnd) return false;
  for (let m = k - 1; m >= 0; m -= 1) {
    if (/[.!?;:…]/u.test(text.slice(toks[m].end, toks[m + 1].start))) break;
    if (SUBORDINATORS.has(toks[m].lower)) return true;
  }
  return false;
}

/**
 * Noun-casing findings of one text. morphology: createMorphologyDictionary(bytes) (lookup(surface) -> [{lemma, tag}]).
 * redeStart (optional): state of direct speech at the start of the text; the rule is silent inside direct speech.
 * Returns the issues in the shape of the context rules: { ...definition, ruleId, startOffset, endOffset, message, ... }.
 */
export function nounCasingIssues(text, morphology, { redeStart = null, speechSpans = null } = {}) {
  if (typeof text !== 'string' || !text || !morphology?.lookup) return [];
  const inSpeechAt = createSpeechStateAt(text, redeStart, speechSpans);
  const toks = wordTokens(text);
  const cache = new Map();
  const out = [];
  for (let i = 0; i < toks.length; i += 1) {
    const tok = toks[i];
    if (tok.text.length < 2 || !isLowerWord(tok.text) || DETERMINERS.has(tok.lower) || NUMERAL_WORDS.has(tok.lower))
      continue;
    // Optional adjectives (at most three) between the determiner and the word.
    let k = i - 1;
    let adjectives = 0;
    while (
      k >= 0 &&
      adjectives < 3 &&
      plainGap(text, toks[k].end, toks[k + 1].start) &&
      isLowerWord(toks[k].text) &&
      readingsOf(cache, morphology, toks[k].text).some((r) => r.upos === 'ADJ')
    ) {
      k -= 1;
      adjectives += 1;
    }
    if (k < 0 || !DETERMINERS.has(toks[k].lower) || !plainGap(text, toks[k].end, toks[k + 1].start)) continue;
    const det = toks[k];
    // A non-noun reading of the lower-case word excludes it. Imperatives do not (the dictionary reads "haus" as the
    // imperative of "hausen", and "ein neues haus" is the noun).
    if (
      readingsOf(cache, morphology, tok.text).some(
        (r) => NON_NOUN_UPOS.has(r.upos) || (r.upos === 'VERB' && !r.tag.includes(':IMP:'))
      )
    )
      continue;
    // The capitalised form must be a noun (SUB). Not when a noun reading is a substantivised adjective (tag ADJ, "den
    // Nächstbesten") or a number word used as a noun ("von den Dreien", "auf allen Vieren").
    const capital = upperFirst(tok.text);
    const nouns = readingsOf(cache, morphology, capital).filter((r) => r.upos === 'NOUN');
    if (nouns.length === 0) continue;
    if (nouns.some((r) => r.tag.split(':').includes('ADJ'))) continue;
    if (nouns.every((r) => NUMBER_LEMMAS.has(r.lemma.toLowerCase()))) continue;
    // A hyphen after the word makes it the first part of a compound ("Ost- und Mitteleuropa").
    if (text[tok.end] === '-') continue;
    // Context: relative clause, "zu" infinitive, quotation, subordinate clause end.
    if (RELATIVE.has(det.lower) && precededByComma(text, det.start)) continue;
    if (i > 0 && toks[i - 1].lower === 'zu' && plainGap(text, toks[i - 1].end, tok.start)) continue;
    if (CLOSE_OR_OPEN_TYPO.test(text.slice(det.start, tok.end)) || inSpeechAt(det.start)) continue;
    if (endsSubordinateClause(text, toks, i, k)) continue;
    // A capitalised word right after it is the head noun: the lower-case word is an attributive adjective ("den verlorenen Sohn").
    const next = toks[i + 1];
    if (next && plainGap(text, tok.end, next.start) && /^\p{Lu}/u.test(next.text)) continue;
    out.push({
      ...NOUN_CASING_RULE,
      ruleId: NOUN_CASING_RULE_ID,
      startOffset: tok.start,
      endOffset: tok.end,
      message: `„${tok.text}“ steht nach „${det.text}“ und ist hier ein Nomen. Nomen werden großgeschrieben: „${capital}“.`,
      shortMessage: NOUN_CASING_RULE.description,
      replacements: [capital],
      confidence: 0.6,
    });
  }
  return out;
}

// A2 (coordinator task, Stresstest 450k): DB-DE-ORTHO-0025, a capitalised finite verb in the middle of a sentence
// ("… und Sagte dann …", "als er Hatte …"). Reported when the word is not at a sentence, quotation or line start, the word
// before it is not capitalised (headings, titles, names), the lower-case form is a finite verb (not an imperative) in the
// dictionary, and the capitalised form is neither a noun nor a proper name (no SUB or EIG reading) and not a known word of
// the optional lexicon (project words). Suggestion: the lower-case form. Offsets are UTF-16.
export const FINITE_VERB_RULE_ID = 'DB-DE-ORTHO-0025';
export const FINITE_VERB_CASING_RULE = Object.freeze({
  id: FINITE_VERB_RULE_ID,
  // v2 (QG2): capitalised infinitives in a series of nominalised infinitives ("zwischen Hoffen, Bangen und Warten") are nouns
  // v3: the state of direct speech comes from the one speech run; the first member of a pair formula of two nouns ("Hab und Gut") is a noun
  version: 3,
  language: 'de',
  category: 'ORTHOGRAPHY',
  severity: 'warning',
  profiles: PROFILES,
  description: 'Großgeschriebenes Verb mitten im Satz',
  explanation:
    'Ein gebeugtes Verb wird kleingeschrieben, auch wenn es nicht am Satzanfang steht: „… und sagte dann …“, nicht „… und Sagte dann …“. Die Regel meldet nur Wörter mitten im Satz, deren kleingeschriebene Form ein gebeugtes Verb ist und deren großgeschriebene Form kein Nomen und kein Eigenname ist. Überschriften, Titel in Anführungszeichen, Wörter nach einem Wort mit großem Anfangsbuchstaben, Wörter nach Doppelpunkt, Satzzeichen oder Zeilenbeginn bleiben unberührt.',
  source:
    'Amtliches Regelwerk 2024 (Groß- und Kleinschreibung, Verben); Draftbound context rule (agent A2, coordinator task)',
  documentationId: FINITE_VERB_RULE_ID,
  autoFixSafety: 'REVIEW_REQUIRED',
  requiresMorphology: true,
  requiresClauseAnalysis: false,
});

// Words before a finite verb mid-sentence: conjunctions, subordinators, subject pronouns and common adverbs.
const VERB_CONTEXT = new Set([
  'und',
  'oder',
  'aber',
  'sondern',
  'denn',
  'als',
  'dass',
  'daß',
  'weil',
  'wenn',
  'ob',
  'da',
  'obwohl',
  'obgleich',
  'während',
  'bevor',
  'nachdem',
  'damit',
  'sodass',
  'bis',
  'sofern',
  'falls',
  'sobald',
  'solange',
  'indem',
  'wie',
  'er',
  'sie',
  'es',
  'ich',
  'du',
  'wir',
  'man',
  'nicht',
  'nie',
  'dann',
  'auch',
  'noch',
  'nur',
  'schon',
  'doch',
  'eben',
  'also',
  'so',
  'hier',
  'dort',
  'jetzt',
  'endlich',
  'plötzlich',
  'wieder',
  'immer',
]);
// Capitalised words that are titles or names in practice, not verb corrections ("in Sankt Petersburg").
// P6a (Beurteilung DB-DE-ORTHO-0025): „Esse“ (Schmiedeherd) ist ein Substantiv, keine Verbform.
const FINITE_EXCLUDED = new Set(['sankt', 'esse']);
const FORMS_OF_ADDRESS = new Set([
  'frau',
  'herr',
  'herrn',
  'fräulein',
  'dr',
  'prof',
  'sankt',
  'st',
  'mr',
  'mrs',
  'miss',
  'madame',
]);
// A line of at least three words, at least 70 % of them capitalised: a heading or title line.
function isTitleLine(text, pos) {
  const from = text.lastIndexOf('\n', pos - 1) + 1;
  const to = text.indexOf('\n', pos);
  const words = wordTokens(text.slice(from, to < 0 ? text.length : to));
  if (words.length < 3) return false;
  return words.filter((w) => /^\p{Lu}/u.test(w.text)).length / words.length >= 0.7;
}
const isTitleWord = (word) => /^\p{Lu}\p{Ll}+$/u.test(word);
// Coordinating words that join the members of a series ("Hoffen, Bangen und Warten", "das Hoffen und Bangen").
const SERIES_CONJUNCTIONS = new Set(['und', 'oder', 'sowie', 'bzw', 'beziehungsweise']);
/**
 * QG2: The word at index i is a capitalised infinitive form that stands in a series with another capitalised infinitive form
 * ("zwischen Hoffen, Bangen und Warten", "das Hoffen und Bangen"): a series of nominalised infinitives, so every member is a noun.
 * The partner is the neighbouring token, joined by a comma or by a coordinating conjunction ("und", "oder", "sowie", "bzw.").
 * A capitalised finite verb outside such a series ("und Sagte dann") is not touched.
 */
function inNominalInfinitiveSeries(text, toks, i, cache, morphology) {
  const infinitive = (token) =>
    token !== undefined &&
    /^\p{Lu}/u.test(token.text) &&
    readingsOf(cache, morphology, lowerFirst(token.text)).some((r) => r.nonfinite && r.tag.split(':').includes('INF'));
  if (!infinitive(toks[i])) return false;
  const partnerGap = (left, right) => {
    const gap = text.slice(left.end, right.start).trim();
    return gap === '' || gap === ',';
  };
  for (const step of [-1, 1]) {
    const near = toks[i + step];
    if (near === undefined) continue;
    const [left, right] = step < 0 ? [near, toks[i]] : [toks[i], near];
    const between = text.slice(left.end, right.start).trim();
    if (between === ',' && infinitive(near)) return true;
    if (between === '' && SERIES_CONJUNCTIONS.has(near.lower)) {
      const far = toks[i + 2 * step];
      if (far !== undefined && infinitive(far) && (step < 0 ? partnerGap(far, near) : partnerGap(near, far)))
        return true;
    }
  }
  return false;
}

/**
 * The word at index i stands in the second place of its clause, directly after a subject pronoun that opens the clause ("Er Lachte und …"): the
 * place of the finite verb of a main clause. The clause opens at the start of the text, after a punctuation mark or after a coordinating word.
 * The pronoun is one by the dictionary (a personal or indefinite pronoun with a nominative reading), not by a list.
 */
function followsClauseInitialSubject(text, toks, i, cache, morphology) {
  const subject = toks[i - 1];
  if (!plainGap(text, subject.end, toks[i].start)) return false;
  const before = toks[i - 2];
  const opensClause =
    before === undefined || !plainGap(text, before.end, subject.start) || SERIES_CONJUNCTIONS.has(before.lower);
  if (!opensClause) return false;
  return readingsOf(cache, morphology, subject.lower).some((reading) => {
    const parts = reading.tag.split(':');
    return parts.includes('PRO') && parts.includes('NOM');
  });
}

/**
 * The capitalised word at index i opens a pair formula of two nouns joined by "und" ("Hab und Gut"): the word after "und" is capitalised and a noun in
 * the dictionary. The first member of such a pair is a noun by its place, whatever its lower-case form can be. Only this direction counts: a noun,
 * "und" and then the word ("nahm das Buch und Ging davon") is the ordinary place of a wrongly capitalised verb.
 * A word in the place of the finite verb is no first member of a pair: after a subject pronoun that opens the clause, the noun after "und" starts
 * a second main clause ("Er Lachte und Tränen liefen ihm über das Gesicht.").
 */
function opensNounPair(text, toks, i, cache, morphology) {
  const conjunction = toks[i + 1];
  const partner = toks[i + 2];
  if (conjunction?.lower !== 'und' || partner === undefined) return false;
  if (followsClauseInitialSubject(text, toks, i, cache, morphology)) return false;
  if (!plainGap(text, toks[i].end, conjunction.start) || !plainGap(text, conjunction.end, partner.start)) return false;
  return isTitleWord(partner.text) && readingsOf(cache, morphology, partner.text).some((r) => r.upos === 'NOUN');
}

/**
 * Capitalised finite verbs mid-sentence. morphology: createMorphologyDictionary(bytes). lexicon (optional): the lexicon
 * object of lexicons.mjs; a known capitalised form (project word) is not reported. language: the rule language.
 * redeStart (optional): state of direct speech at the start of the text; the rule is silent inside direct speech.
 */
export function finiteVerbCapitalIssues(
  text,
  morphology,
  { lexicon = null, language = 'de-DE', redeStart = null, speechSpans = null } = {}
) {
  if (typeof text !== 'string' || !text || !morphology?.lookup) return [];
  const inSpeechAt = createSpeechStateAt(text, redeStart, speechSpans);
  const toks = wordTokens(text);
  const cache = new Map();
  const out = [];
  for (let i = 1; i < toks.length; i += 1) {
    const tok = toks[i];
    if (tok.text.length < 3 || !isTitleWord(tok.text) || FINITE_EXCLUDED.has(tok.lower) || DETERMINERS.has(tok.lower))
      continue;
    // A hyphen after the word makes it a compound's first part ("Sprach- und Sensorsteuerung"); a slash starts a verse line.
    if (text[tok.end] === '-' || text[tok.end] === '/') continue;
    // A word followed by a full stop is an abbreviation ("und Mag. obstet.") or a sentence end, not a verb to correct.
    if (text[tok.end] === '.') continue;
    const prev = toks[i - 1];
    // Start of a sentence, a quotation, a line, a heading or a title: no finding.
    const gap = text.slice(prev.end, tok.start);
    if (/[.!?:;…\n\r"„“”«»‚‘()\[\]\/]/u.test(gap)) continue;
    // A capitalised word before it is a subject ("Tom Sagte", "Sie Hatte") unless the whole line is a title or heading.
    const capitalPrev = /^\p{Lu}/u.test(prev.text);
    if (capitalPrev && isTitleLine(text, tok.start)) continue;
    // An article or a form of address before it ("Frau Fick", "Herr Schiele", "Der Sankt") makes a name or a noun phrase.
    if (capitalPrev && (DETERMINERS.has(prev.lower) || FORMS_OF_ADDRESS.has(prev.lower))) continue;
    // A finite verb follows a comma, a subject pronoun, a conjunction or an adverb. A noun phrase follows an article, a
    // possessive or a preposition ("in Sankt", "ein Schuft"), so the word before must be one of the first kind.
    // A lower-case verb or participle before it counts too ("leicht verletzt Wurde").
    const verbBefore =
      isLowerWord(prev.text) &&
      !DETERMINERS.has(prev.lower) &&
      readingsOf(cache, morphology, prev.text).some((r) => r.upos === 'VERB' || r.upos === 'AUX');
    if (!gap.includes(',') && !capitalPrev && !verbBefore && !VERB_CONTEXT.has(prev.lower)) continue;
    if (inSpeechAt(tok.start)) continue;
    const lower = lowerFirst(tok.text);
    const verbs = readingsOf(cache, morphology, lower).filter(
      (r) => (r.upos === 'VERB' || r.upos === 'AUX') && r.finite && r.mood !== 'imp'
    );
    if (verbs.length === 0) continue;
    if (inNominalInfinitiveSeries(text, toks, i, cache, morphology)) continue;
    if (opensNounPair(text, toks, i, cache, morphology)) continue;
    if (readingsOf(cache, morphology, tok.text).some((r) => r.upos === 'NOUN' || r.upos === 'PROPN')) continue;
    if (lexicon && isWordKnown(tok.text, lexicon, language)) continue;
    out.push({
      ...FINITE_VERB_CASING_RULE,
      ruleId: FINITE_VERB_RULE_ID,
      startOffset: tok.start,
      endOffset: tok.end,
      message: `„${tok.text}“ steht mitten im Satz und ist hier ein Verb. Verben werden kleingeschrieben: „${lower}“.`,
      shortMessage: FINITE_VERB_CASING_RULE.description,
      replacements: [lower],
      confidence: 0.6,
    });
  }
  return out;
}

export const CONTEXT_RULES = Object.freeze([
  definition(
    'DB-DE-CTX-0001',
    'GRAMMAR',
    'warning',
    'Zusammengeschriebenes trennbares Verb im Hauptsatz',
    'Im Hauptsatz wird das gebeugte Verb eines trennbaren Verbs getrennt geschrieben: „Sie zog sich schnell an.“ Die zusammengeschriebene Form „anzogen“ steht nur am Ende eines Nebensatzes („…, als sie sich anzogen“). Die Regel meldet nur Verben aus einer geprüften Liste und schlägt die Trennung vor, wenn die Partikel eindeutig ans Satzende gehört.',
    'Amtliches Regelwerk 2024 (Getrennt- und Zusammenschreibung, Verben); Draftbound clause analysis (agent SA)'
  ),
  definition(
    'DB-DE-CTX-0002',
    'GRAMMAR',
    'suggestion',
    'Verb im Nebensatz nicht am Satzende',
    'In einem Nebensatz mit „weil“, „dass“, „ob“ oder einem Relativpronomen steht das gebeugte Verb am Ende: „…, weil er keine Zeit hat.“ Die Regel meldet nur eindeutig erkannte Nebensätze mit einem einzigen gebeugten Verb, auf das ein Nicht-Verb folgt. Dialog wird nicht gemeldet, und koordinierte Nebensätze bleiben unberührt.',
    'Amtliches Regelwerk 2024 § 73 (Nebensätze); Draftbound clause analysis (agent SA)'
  ),
  NOUN_CASING_RULE,
  FINITE_VERB_CASING_RULE,
]);
const RULE = new Map(CONTEXT_RULES.map((r) => [r.id, r]));

// Separable verbs in the precision list (infinitive lemmas as the dictionary stores them). Compounds that can be
// separable or inseparable (übersetzen, umgehen, durchsuchen, unterhalten …) are deliberately absent.
export const SEPARABLE_LEMMAS = new Set([
  'anziehen',
  'ausziehen',
  'einziehen',
  'umziehen',
  'aufstehen',
  'anfangen',
  'aufhören',
  'ankommen',
  'abfahren',
  'abholen',
  'anrufen',
  'aufmachen',
  'zumachen',
  'aufpassen',
  'anmachen',
  'ausmachen',
  'aussehen',
  'einsteigen',
  'aussteigen',
  'einladen',
  'abreisen',
  'ansehen',
  'anschauen',
  'mitkommen',
  'mitnehmen',
  'mitgehen',
  'weggehen',
  'zurückkommen',
  'zurückgehen',
  'hinausgehen',
  'hineingehen',
  'herauskommen',
  'hereinkommen',
  'aufwachen',
  'einschlafen',
  'aufschreiben',
  'abschreiben',
  'anschreiben',
  'zuhören',
  'zurückrufen',
  'aufnehmen',
  'einkaufen',
  'vorbereiten',
  'vorstellen',
  'vorlesen',
  'abnehmen',
  'zunehmen',
  'abgeben',
  'ausgeben',
  'weitergeben',
  'ausgehen',
  'eingehen',
  'eintreten',
  'austreten',
  'ausbrechen',
  'aufbrechen',
  'anhalten',
  'festhalten',
  'auflegen',
  'abheben',
  'aufheben',
  'wegnehmen',
  'wegwerfen',
  'zurückgeben',
  'zurückbringen',
  'mitbringen',
  'anbieten',
  'auftreten',
  'aufregen',
  'ausruhen',
  'einfallen',
  'einreden',
  'einschalten',
  'ausschalten',
  'anschalten',
  'abschalten',
  'ausreden',
  'zuschauen',
  'zusehen',
  'zustimmen',
  'teilnehmen',
  'vorschlagen',
  'vorhaben',
  'vorkommen',
  'weiterkommen',
  'zugehen',
  'zuschlagen',
  'ausfallen',
  'abfallen',
  'anfassen',
  'auffallen',
  'aufgeben',
  'aufteilen',
  'einkehren',
  'einsetzen',
  'loslassen',
  'vorliegen',
  'vorgehen',
  'vorsehen',
  'mitteilen',
  'einfügen',
  'zurücklegen',
  'dazugehören',
  'dazukommen',
  'beibringen',
  'anpassen',
  'anmelden',
  'abmelden',
  'aufbauen',
  'abbauen',
  'aussuchen',
  'herausfinden',
  'hinstellen',
  'hinlegen',
  'hinsetzen',
  'zurückziehen',
  'zurückhalten',
  'abstellen',
  'anstellen',
  'einstellen',
  'aufstellen',
  'auslassen',
  'weglassen',
  'zulassen',
  'einlassen',
  'mitmachen',
  'nachmachen',
  'nachgehen',
  'nachdenken',
  'aufräumen',
  'ausräumen',
  'einräumen',
  'abräumen',
  'auszahlen',
  'einzahlen',
  'abzahlen',
  'weiterarbeiten',
  'herunterladen',
  'hochladen',
  'zurückschicken',
  'wegfahren',
  'vorfahren',
  'einfahren',
]);
// Particles for the precision list: the unambiguous ones plus the directional adverbs that begin the listed verbs.
const LIST_PARTICLES = [
  ...new Set([
    ...SEPARABLE_PARTICLES,
    'heraus',
    'herein',
    'hinaus',
    'hinein',
    'herunter',
    'hinunter',
    'hoch',
    'nieder',
    'weiter',
    'zurück',
    'zu',
    'hin',
    'her',
  ]),
].sort((a, b) => b.length - a.length);
const COORDINATORS = new Set(['und', 'oder', 'sowie', 'bzw']);
const SENTENCE_END = new Set(['.', '!', '?']);

// Splits a listed lemma into particle and stem ("anziehen" -> an + ziehen). Null when the lemma is not in the list.
export function splitSeparableLemma(lemma) {
  if (!SEPARABLE_LEMMAS.has(lemma)) return null;
  const particle = LIST_PARTICLES.find((p) => lemma.startsWith(p) && lemma.length > p.length + 2);
  return particle ? { particle, stem: lemma.slice(particle.length) } : null;
}

const capitalise = (w) => w.charAt(0).toLocaleUpperCase('de') + w.slice(1);

// Tag of the stem verb: the dictionary stores the separable compound with a trailing NEB segment; the stem does not.
function stemTags(tag) {
  const out = new Set([tag]);
  if (tag.endsWith(':NEB')) out.add(tag.slice(0, -4));
  return [...out];
}

// Surface forms of a token that replaces the joined form. Returns the new text for the span [verb start, last word end]
// or null when the particle placement is not unambiguous (particle to the clause end before . ! ? only).
function particleMove(text, sentence, clause, verbIdx, stemForm, particle) {
  const toks = sentence.tokens;
  const words = clause.words;
  const last = words[words.length - 1];
  if (last === undefined || last <= verbIdx) return null;
  for (let k = verbIdx + 1; k <= last; k++) if (toks[k].kind === 'punct' || toks[k].kind === 'break') return null;
  const after = toks[last + 1];
  if (!after || after.kind !== 'punct' || !SENTENCE_END.has(after.text)) return null;
  const verb = toks[verbIdx];
  const middle = text.slice(verb.end, toks[last].end);
  const head = verb.sentenceInitial ? capitalise(stemForm) : stemForm;
  return `${head}${middle}` + ` ${particle.toLocaleLowerCase('de')}`;
}

export function createContextRuleRunner({ morphology, synthesis = null, orthos = null, region = 'DE' } = {}) {
  if (!morphology?.lookup) throw new TypeError('morphology dictionary with lookup() required');
  return function runContextRules(
    text,
    { language = 'de-AT', settings = {}, lexicon, allowedRules, redeStart = null, speechSpans = null } = {}
  ) {
    if (!String(language).startsWith('de')) return [];
    const enabled = (id) => !settings.disabledRules?.includes(id) && (!allowedRules || allowedRules.has(id));
    const grammarEnabled = settings.grammar !== false && !settings.disabledCategories?.includes('GRAMMAR');
    const want1 = grammarEnabled && enabled('DB-DE-CTX-0001') && !!synthesis?.forms;
    const want2 = grammarEnabled && enabled('DB-DE-CTX-0002');
    const want3 = enabled(NOUN_CASING_RULE_ID) && !settings.disabledCategories?.includes('ORTHOGRAPHY');
    const want4 = enabled(FINITE_VERB_RULE_ID) && !settings.disabledCategories?.includes('ORTHOGRAPHY');
    if (!want1 && !want2 && !want3 && !want4) return [];
    // DB-DE-ORTHO-0024 and -0025 (A2) read the words directly and need no clause analysis.
    const out = [];
    if (want3) out.push(...nounCasingIssues(String(text), morphology, { redeStart, speechSpans }));
    if (want4)
      out.push(...finiteVerbCapitalIssues(String(text), morphology, { lexicon, language, redeStart, speechSpans }));
    if (!want1 && !want2) return out;
    const { sentences } = analyzeSentences(String(text), { morphology, orthos, language, region });
    for (const s of sentences) {
      for (const c of s.clauses) {
        // A clause span that contains a comma may run past the clause (e.g. "…, was er will"): no finding there.
        if (hasCommaInside(s, c)) continue;
        // DB-DE-CTX-0001 only for a main-clause V2 that starts a sentence or follows a coordinator. Resumed clauses after a
        // comma, V1 forms (which may be elliptical), dialogue and clauses opened by a wh-word (free relatives) are skipped.
        // V1 counts only for a sentence-initial yes/no question (ends with "?").
        const questionV1 = c.type === 'v1' && c.reason === 'sentence' && questionEnds(s, c);
        if (
          want1 &&
          c.dialogue === false &&
          (c.type === 'v2' || questionV1) &&
          (c.reason === 'sentence' || c.reason === 'coordination') &&
          !WH_OPENERS.has(s.tokens[c.start]?.lower)
        ) {
          const issue = joinedSeparableIssue(text, s, c, synthesis);
          if (issue) out.push(issue);
        }
        // Free relatives ("Was er sagt …", "Wer nicht fragt …") have no verb-final test here: their verb block is ambiguous.
        const freeRelative = WH_OPENERS.has(s.tokens[c.start]?.lower);
        // Copula clauses ("weil er ist müde") are the weil-verb position case of DB-DE-GRAMMAR-0002 (german-syntax.mjs):
        // not reported here, so the two rules do not duplicate each other.
        const copula = s.tokens[c.finite]?.lemma === 'sein';
        if (
          want2 &&
          c.type === 'sub-nonfinal' &&
          c.reason === 'subordinator' &&
          !freeRelative &&
          !copula &&
          !c.dialogue &&
          !coordinatedBefore(s, c) &&
          !verbFirstOrEllipsis(s, c)
        ) {
          const issue = verbNotFinalIssue(text, s, c);
          if (issue) out.push(issue);
        }
      }
    }
    return out;
  };
}

function joinedSeparableIssue(text, sentence, clause, synthesis) {
  const verbIdx = clause.finite;
  if (verbIdx === undefined || verbIdx < 0) return null;
  const verb = sentence.tokens[verbIdx];
  if (!verb?.finite || verb.upos !== 'VERB') return null;
  const split = splitSeparableLemma(verb.lemma);
  if (!split || verb.lower === verb.lemma.toLocaleLowerCase('de')) return null;
  if (!verb.lower.startsWith(split.particle)) return null;
  // The joined token must be a regular finite form of the lemma, and its remainder the stem form.
  const forms = synthesis.forms(verb.lemma, verb.tag);
  if (!forms.some((f) => f.toLocaleLowerCase('de') === verb.lower)) return null;
  const stemForms = new Set();
  for (const tag of stemTags(verb.tag)) for (const f of synthesis.forms(split.stem, tag)) stemForms.add(f);
  const rest = verb.text.slice(split.particle.length);
  const stemForm = [...stemForms].find((f) => f.toLocaleLowerCase('de') === rest.toLocaleLowerCase('de'));
  if (!stemForm) return null;
  const particleText = verb.text.slice(0, split.particle.length);
  const replacement = particleMove(text, sentence, clause, verbIdx, stemForm, particleText);
  const endIdx = replacement ? sentence.tokens[clause.words[clause.words.length - 1]] : verb;
  const shownStem = verb.sentenceInitial ? capitalise(stemForm) : stemForm;
  const message = replacement
    ? `„${verb.text}“ ist im Hauptsatz zusammengeschrieben. Trennbare Verben werden hier getrennt: „${shownStem} … ${split.particle}“.`
    : `„${verb.text}“ ist im Hauptsatz zusammengeschrieben. Im Hauptsatz wird das Verb getrennt, die Partikel gehört ans Satzende.`;
  const start = verb.start,
    end = endIdx.end;
  const replacements = replacement ? [replacement] : [];
  return {
    ...RULE.get('DB-DE-CTX-0001'),
    ruleId: 'DB-DE-CTX-0001',
    startOffset: start,
    endOffset: end,
    message,
    shortMessage: RULE.get('DB-DE-CTX-0001').description,
    replacements,
    confidence: replacement ? 0.8 : 0.7,
  };
}

// Any punctuation other than a sentence end inside the clause span (commas, colons, dashes, quotes, brackets) means the
// span may run past the clause. The token just before the next clause boundary may be the separating comma; it does not count.
function questionEnds(sentence, clause) {
  const after = sentence.tokens[clause.words[clause.words.length - 1] + 1];
  return !!after && after.kind === 'punct' && after.text === '?';
}

function hasCommaInside(sentence, clause) {
  for (let k = clause.start; k < clause.end - 1; k++) {
    const t = sentence.tokens[k];
    if (t.kind === 'punct' && !['.', '!', '?', '…'].includes(t.text)) return true;
    if (t.kind === 'break') return true;
  }
  return false;
}

// Subordinate clauses that are not verb-final by construction and are therefore outside DB-DE-CTX-0002:
// verb-first after the conjunction ("als wäre er krank"), comparative or elliptical "als"/"wie" after the finite verb,
// and a coordinated continuation after the finite verb ("…, dass ich das tue und nicht für Sie").
const ELLIPSIS_WORDS = new Set(['als', 'wie']);
const WH_OPENERS = new Set(['wer', 'was', 'wo', 'wann', 'warum', 'wohin', 'woher', 'wie', 'wieso', 'weshalb', 'wozu']);
const SUBJECT_PRONOUNS = new Set(['ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'man']);
function verbFirstOrEllipsis(sentence, clause) {
  const toks = sentence.tokens;
  const F = clause.finite;
  const words = clause.words;
  if (F === words[1]) return true; // the finite verb directly follows the conjunction
  for (const k of words) {
    if (k <= F) continue;
    const t = toks[k];
    if (ELLIPSIS_WORDS.has(t.lower) || COORDINATORS.has(t.lower)) return true;
    // A subject pronoun or wh-word after the verb signals a second clause (missing comma) or an indirect question.
    if (SUBJECT_PRONOUNS.has(t.lower) || WH_OPENERS.has(t.lower)) return true;
    // A preposition after the finite verb ("…, dass er schuldig sei an …") or an unknown word means no safe verb-final test.
    if (t.upos === 'ADP' || t.upos === 'X' || t.source === 'fallback' || t.source === 'orthos') return true;
  }
  // The clause must end in a word the dictionary knows; an unknown last word may itself be the verb ("herumzuschreien").
  const last = toks[words[words.length - 1]];
  if (!last || last.upos === 'X') return true;
  return false;
}

// A coordinated subordinate clause ("… und weil …") is outside DB-DE-CTX-0002.
function coordinatedBefore(sentence, clause) {
  const toks = sentence.tokens;
  for (let k = clause.start - 1; k >= 0; k--) {
    const t = toks[k];
    if (t.kind === 'break') return false;
    if (t.kind === 'punct') {
      if (t.text === ',') continue;
      return false;
    }
    return COORDINATORS.has(t.lower);
  }
  return false;
}

function verbNotFinalIssue(text, sentence, clause) {
  const verbIdx = clause.finite;
  if (verbIdx === undefined || verbIdx < 0) return null;
  const verb = sentence.tokens[verbIdx];
  const last = clause.words[clause.words.length - 1];
  if (last === undefined || last <= verbIdx) return null;
  // Replacement only when the verb can move to the clause end before a sentence-end mark (no punctuation inside).
  let move = null;
  const toks = sentence.tokens;
  const plainInside = (() => {
    for (let k = verbIdx + 1; k <= last; k++) if (toks[k].kind === 'punct' || toks[k].kind === 'break') return false;
    return true;
  })();
  const after = toks[last + 1];
  if (plainInside && after && after.kind === 'punct' && SENTENCE_END.has(after.text)) {
    const middle = text.slice(verb.end, toks[last].end).replace(/^\s+/u, '');
    move = `${middle} ${verb.text}`;
  }
  const rule = RULE.get('DB-DE-CTX-0002');
  const subord = toks[clause.start]?.text ?? '';
  return {
    ...rule,
    ruleId: rule.id,
    startOffset: verb.start,
    endOffset: toks[last].end,
    message: `Im Nebensatz „${subord} …“ steht das gebeugte Verb „${verb.text}“ nicht am Satzende. Im Nebensatz steht es standardsprachlich am Ende.`,
    shortMessage: rule.description,
    replacements: move ? [move] : [],
    confidence: move ? 0.6 : 0.55,
  };
}
