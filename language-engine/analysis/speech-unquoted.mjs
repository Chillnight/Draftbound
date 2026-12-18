// Speech without quotation marks (`speech-spans-2`, package M2-R). Two general constructs. Whatever matches a construct
// only in part is `unknown`, never `speech`. Free indirect speech and thoughts without a marker stay narration (a stated
// limit of the statistic, not a missing feature).
//
// 1. Dash dialogue. A line that begins with an en or em dash and a space is a candidate. Candidates with at most two other
//    lines between them form a cluster. A cluster is speech only on strong evidence: a verb of saying in tag position, an
//    introduction (the line before it ends with a colon after a clause with a verb of saying, most lines end in a stop),
//    or evidence in at least two lines of at least two kinds. The kinds: a question or exclamation mark, a pronoun of the
//    first or second person, an answer particle at the start (a list of questions or of "I" sentences shows one kind).
//    Weaker evidence in a line (terminated line) gives at most `unknown`; a cluster without evidence reads as an
//    enumeration of items or sentences and stays narration. A line before the cluster that ends with a colon after a
//    clause without a verb of saying (introduction of a list or of a letter) makes the cluster narration unless a verb of
//    saying stands as a tag. All Unicode space separators count as the space behind the dash.
//    A single candidate line without introduction is at most `unknown`. A line framed by dashes (heading, page number) or without
//    a letter is no candidate. Inside a speech line, a piece between two spaced dashes with a verb of saying in its first
//    three words is narration (dash tag); a verb of saying in tag position after a comma, question mark or exclamation
//    mark starts a tag that runs to the next comma or stop, and what follows the tag is `unknown`.
//
// 2. Speech after a colon. A verb of saying (`clusters/speech-verbs.mjs`) in the clause before the colon, then one
//    capitalised sentence without opening quotation mark, up to the end of that sentence. `unknown` when the clause is
//    long, when the verb has an object noun phrase (an explanation, not speech) or a reflexive pronoun (a thought), when the sentence holds another colon or
//    reads as a list of short items, or when it does not end in a stop before the end of the line. Lower case after the
//    colon is indirect speech or an explanation: narration. An opening quotation mark or dash after the colon is left to
//    the quotation scan and the dash dialogue.
//
// A line that touches a region of the quotation scan is left to that scan. The functions are pure. The look back from a
// colon is bounded (MAX_INTRO_CHARS), so the cost per colon is constant; `tests/analysis-speech-unquoted.test.mjs` times it.

import { FUNCTION_WORD_CLASSES } from './function-words.mjs';
import { findSentenceBreaks } from './sentence-rule.mjs';
import { SPEECH_VERB_FORMS } from './clusters/speech-verbs.mjs';
import { matchWords } from './word-pattern.mjs';

const OPENING_MARKS = new Set(['„', '»', '«', '“', '"', '‚', '‹', '‘']);
const DASHES = new Set(['–', '—']);
/** Tab and every Unicode space separator (no-break space, narrow no-break space, thin space ...). */
const BLANK = /[\t\p{Zs}]/u;
const isBlank = (ch) => BLANK.test(ch);
const SPACED_DASH = /(?<=\s)[–—](?=\s)/gu;
const FINAL_STOP = /[.!?…]["“”»«’')\]]*$/u;
/** Longest clause (in words) before the colon that still counts as the introduction of a speech. */
const MAX_INTRO_WORDS = 9;
/** Longest look back from a colon for its introduction; a longer clause is none, so the cost per colon is constant. */
const MAX_INTRO_CHARS = 160;
/** A sentence after a colon that is longer is not looked at further (unknown). */
const MAX_SENTENCE_CHARS = 1200;
/** A colon that is not part of a time (10:30). */
const NESTED_COLON = /(?<!\p{Nd}):|:(?!\p{Nd})/u;
/** Lines between two candidates of one dash dialogue. */
const MAX_GAP_LINES = 2;
const CLOSING_MARKS = /["“”»«’')\]]+$/u;
/** Longest utterance (in words) of a line in a short dash dialogue recognised by its turn structure. */
const MAX_TURN_WORDS = 15;
/**
 * A written medium as the end of a word (closed semantic field, like the verbs of saying): a colon after "Der Brief
 * sagte" or "Das Schild warnte" introduces a quoted text, not a spoken word.
 */
const WRITTEN_MEDIUM =
  /(?:brief|zettel|karte|nachricht|notiz|schild|zeitung|buch|mail|inschrift|aufschrift|telegramm|plakat|eintrag|artikel|schrift)$/u;
/** The salutation of a letter at the start of the sentence after a colon: "Liebe Anna, ...", "Sehr geehrter Herr ...". */
const LETTER_SALUTATION = /^(?:Lieb(?:e[nrsm]?)?|Sehr\s+geehrt\p{L}*|Geehrt\p{L}*|Werte[rsnm]?)\s+\p{Lu}/u;

const words = (list) => list.split(' ');
/** Personal pronouns of the first and second person (closed class): speech names or addresses the speaker. */
const SPEAKER_PRONOUNS = new Set(words('ich du wir mich dich uns euch mir dir'));
/** Answer particles at the start of a line. */
const ANSWER_PARTICLES = new Set(words('ja nein doch'));
const CLASSES = FUNCTION_WORD_CLASSES;
const PERSONAL_PRONOUNS = new Set(words(CLASSES.personalPronouns));
const PREPOSITIONS = new Set(words(CLASSES.prepositions));
/** Words that can open an object noun phrase directly behind a verb of saying (closed classes). */
const DETERMINERS = new Set(
  [CLASSES.articles, CLASSES.demonstratives, CLASSES.possessivePronouns, CLASSES.indefinitePronouns].flatMap(words)
);
/** Words that can be the subject behind a verb of saying in a tag (closed classes) besides capitalised words. */
const SUBJECT_WORDS = new Set([CLASSES.personalPronouns, CLASSES.articles, CLASSES.possessivePronouns].flatMap(words));

/** @typedef {{start:number, end:number, state:'speech'|'unknown'}} Region */
/** @typedef {{start:number, end:number, form:string, capital:boolean}} Token */
/** @typedef {{start:number, end:number, content:string}} Candidate content of a dash line after the dash and its space */

/** @param {string} text @param {number} base offset of `text` in the scene text @returns {Token[]} */
function tokensOf(text, base = 0) {
  const tokens = [];
  for (const { start, end } of matchWords(text)) {
    const surface = text.slice(start, end);
    const first = String.fromCodePoint(surface.codePointAt(0));
    tokens.push({
      start: base + start,
      end: base + end,
      form: surface.normalize('NFC').toLowerCase(),
      capital: first !== first.toLowerCase(),
    });
  }
  return tokens;
}

/**
 * A verb of saying by its folded form. A capitalised word counts only at the start of a clause or sentence ("Sagte er:");
 * elsewhere capital letters mark a noun that happens to look like a verb form ("Auf der Flucht:").
 */
const isVerbOfSaying = (token, clauseStart = false) =>
  SPEECH_VERB_FORMS.has(token.form) && (!token.capital || clauseStart);
const isSubject = (token) => token.capital || SUBJECT_WORDS.has(token.form);

/** The last character before `index` that is no white space (a NUL character when there is none). */
function charBefore(text, index) {
  let at = index - 1;
  while (at >= 0 && /\s/u.test(text[at])) at--;
  return at >= 0 ? text[at] : '\u0000';
}

/** Index of the first region that ends after `position` (regions are ascending and disjoint). */
function firstRegionAfter(regions, position) {
  let low = 0;
  let high = regions.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (regions[mid].end > position) high = mid;
    else low = mid + 1;
  }
  return low;
}

/** Does any region touch the range [start, end)? */
function touchesRegion(regions, start, end) {
  const at = firstRegionAfter(regions, start);
  return at < regions.length && regions[at].start < end;
}

/** @returns {{start:number, end:number}[]} lines without their line break */
function splitLines(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const at = text.indexOf('\n', start);
    if (at < 0) {
      lines.push({ start, end: text.length });
      return lines;
    }
    lines.push({ start, end: at });
    start = at + 1;
  }
}

/**
 * Is the subject of the verb of saying a written medium ("Der alte Brief sagte:")? The medium must be the head of the noun
 * phrase directly before the verb, opened by an article, demonstrative or possessive at most two words before it. A medium
 * elsewhere in the clause ("Er las den Brief und sagte:") says nothing about the speaker.
 */
function isMediumSubject(tokens, at) {
  const head = at - 1;
  if (head < 1 || !WRITTEN_MEDIUM.test(tokens[head].form)) return false;
  for (let i = head - 1; i >= Math.max(0, head - 3); i--) if (DETERMINERS.has(tokens[i].form)) return true;
  return false;
}

/** A comma, stop, colon (not inside a time such as 10:30) or quotation mark ends the clause before it. */
function isClauseBoundary(text, at) {
  const ch = text[at];
  if (ch === ':') return !(/\p{Nd}/u.test(text[at - 1] ?? '') && /\p{Nd}/u.test(text[at + 1] ?? ''));
  return /[.!?…,;“”»«"„]/u.test(ch);
}

/**
 * The clause before a colon: from after the last comma, stop, colon or quotation mark of the line up to the colon.
 * Null when no verb of saying stands in the clause.
 * @returns {{clauseWords:number, verb:Token, object:boolean}|null}
 */
function introductionBefore(text, lineStart, colon) {
  const floor = Math.max(lineStart, colon - MAX_INTRO_CHARS);
  let from = colon;
  while (from > floor && !isClauseBoundary(text, from - 1)) from--;
  if (from === floor && floor > lineStart && !isClauseBoundary(text, from - 1)) return null;
  const tokens = tokensOf(text.slice(from, colon), from);
  const at = tokens.findIndex((token, i) => isVerbOfSaying(token, i === 0));
  if (at < 0 || tokens.length < 2 || isMediumSubject(tokens, at)) return null;
  const after = tokens[at + 1];
  const behind = tokens[at + 2];
  // An object noun phrase needs a subject before the verb; with an adverb or conjunction first ("Da sagten die Jünger zu
  // ihm:") the noun phrase behind the verb is the subject of an inverted tag.
  // Behind a fronted prepositional phrase ("Am Morgen sagte der Bauer:") a capitalised word is no subject.
  const fronted = PREPOSITIONS.has(tokens[0].form);
  const subjectBefore = tokens.some(
    (token, i) => i < at && (PERSONAL_PRONOUNS.has(token.form) || (token.capital && i > 0 && !fronted))
  );
  // A reflexive pronoun behind the verb ("fragte sich:") marks a thought, not a spoken word; after a preposition ("vor sich hin") it does not.
  const object =
    tokens.some((token, i) => i > at && token.form === 'sich' && !PREPOSITIONS.has(tokens[i - 1].form)) ||
    (subjectBefore &&
      after !== undefined &&
      (DETERMINERS.has(after.form) ||
        (PERSONAL_PRONOUNS.has(after.form) && behind !== undefined && DETERMINERS.has(behind.form))));
  return { clauseWords: tokens.length, verb: tokens[at], object };
}

/** 'speech' when the line ends with a colon after a clause with a verb of saying, 'other' for any other final colon. */
function introductionKind(text, line) {
  const content = text.slice(line.start, line.end).trimEnd();
  if (!content.endsWith(':')) return null;
  return introductionBefore(text, line.start, line.start + content.length - 1) ? 'speech' : 'other';
}

// ---------------------------------------------------------------------------------------------------------------------
// Dash dialogue

/** @returns {Candidate|null} */
function dashCandidate(text, line) {
  let at = line.start;
  while (at < line.end && isBlank(text[at])) at++;
  if (at >= line.end || !DASHES.has(text[at])) return null;
  const dash = at;
  at++;
  while (at < line.end && isBlank(text[at])) at++;
  if (at === dash + 1 || at >= line.end) return null; // a space must follow the dash, and some text
  let end = line.end;
  while (end > at && /\s/u.test(text[end - 1])) end--;
  const content = text.slice(at, end);
  if (DASHES.has(content[content.length - 1]) || !/\p{L}/u.test(content)) return null;
  return { start: at, end, content };
}

/**
 * Evidence of speech in one candidate line, from its own text. `kinds` lists the lexical evidence of a speaker: `tag` (a
 * verb of saying in tag position, strong), `speaker` (pronoun of the first or second person), `answer` (answer particle
 * at the start). A question or exclamation mark (`asks`) is punctuation, not evidence: lists of questions, stage
 * directions and minutes show it too. It only counts as variety of the final stops (turn structure).
 */
function lineFacts({ content }) {
  const tokens = tokensOf(content);
  const kinds = [];
  if (
    tokens.some(
      (token, i) =>
        i > 0 &&
        i + 1 < tokens.length &&
        isVerbOfSaying(token, '?!…–—'.includes(charBefore(content, token.start))) &&
        ',?!…–—'.includes(charBefore(content, token.start))
    )
  )
    kinds.push('tag');
  if (tokens.some((token) => SPEAKER_PRONOUNS.has(token.form))) kinds.push('speaker');
  if (
    tokens.length > 0 &&
    ANSWER_PARTICLES.has(tokens[0].form) &&
    /^\s*([,.!?…]|$)/u.test(content.slice(tokens[0].end))
  )
    kinds.push('answer');
  const terminated = FINAL_STOP.test(content);
  return {
    terminated,
    stop: terminated ? content.replace(CLOSING_MARKS, '').slice(-1) : '',
    words: tokens.length,
    first: tokens[0]?.form ?? '',
    asks: /[?!]/u.test(content),
    evidence: kinds.length > 0,
    kinds,
  };
}

/** Speech regions of one speech line; tags between dashes or after a comma are narration, what follows a tag is unknown. */
function splitSpeechLine({ start, end, content }) {
  const regions = [];
  const push = (from, to, state) => {
    let a = from;
    let b = to;
    while (a < b && /[\s,]/u.test(content[a - start])) a++;
    while (b > a && /[\s,]/u.test(content[b - 1 - start])) b--;
    if (b > a) regions.push({ start: a, end: b, state });
  };
  const pieces = [];
  let from = start;
  for (const match of content.matchAll(SPACED_DASH)) {
    pieces.push({ from, to: start + match.index });
    from = start + match.index + 1;
  }
  pieces.push({ from, to: end });
  pieces.forEach((piece, k) => {
    const tokens = tokensOf(content.slice(piece.from - start, piece.to - start), piece.from);
    if (k % 2 === 1 && tokens.slice(0, 3).some((token, i) => isVerbOfSaying(token, i === 0))) return; // dash tag: narration
    const at = tokens.findIndex((token, i) => {
      if (i === 0 || i + 1 >= tokens.length || !isSubject(tokens[i + 1])) return false;
      const before = charBefore(content, token.start - start);
      if (!isVerbOfSaying(token, '?!…'.includes(before))) return false;
      return ',?!…'.includes(before);
    });
    if (at < 0) return push(piece.from, piece.to, 'speech');
    push(piece.from, tokens[at].start, 'speech');
    let stop = tokens[at].end;
    while (stop < piece.to && !',.!?…'.includes(content[stop - start])) stop++;
    // A tag that ends in a comma may be followed by more speech of the same sentence (unknown); a tag that ends in a stop
    // is followed by a new sentence without a speech marker: narration.
    if (content[stop - start] === ',') push(stop + 1, piece.to, 'unknown');
  });
  return regions;
}

const wholeLine = ({ start, end }, state) => [{ start, end, state }];

/**
 * Regions of the candidate lines of one cluster.
 * @param {string} text @param {{start:number,end:number}[]} lines
 * @param {{line:number, candidate:Candidate}[]} cluster
 */
function classifyCluster(text, lines, cluster) {
  const facts = cluster.map(({ candidate }) => lineFacts(candidate));
  let introduction = null;
  for (let i = cluster[0].line - 1; i >= 0; i--) {
    if (lines[i].end === lines[i].start) continue;
    introduction = introductionKind(text, lines[i]);
    break;
  }
  const tagged = facts.some((fact) => fact.kinds.includes('tag'));
  // A list or a letter after a colon without a verb of saying is no dialogue, unless a verb of saying stands as a tag.
  if (introduction === 'other' && !tagged) return [];
  const introduced = introduction === 'speech';
  const unknownWhereEvidence = () =>
    cluster.flatMap(({ candidate }, i) =>
      facts[i].evidence && facts[i].terminated ? wholeLine(candidate, 'unknown') : []
    );
  if (cluster.length < 2 && !introduced) return unknownWhereEvidence();
  // Strong evidence: a verb of saying as tag, an introduction (most lines end in a stop), lexical evidence of at least two
  // kinds in at least two lines, or a turn structure with lexical evidence. Turn structure: final stops of at least two
  // kinds (a question and its answer), not all lines opening with the same word, and for three or more lines all short with
  // most of them ending in a stop. Turn structure without any lexical evidence (a shopping list with a question, stage
  // directions, minutes, verse) is narration; weaker lexical evidence gives at most `unknown`.
  const terminatedShare = facts.filter((fact) => fact.terminated).length / facts.length;
  const kinds = new Set(facts.flatMap((fact) => fact.kinds));
  const stops = new Set(facts.filter((fact) => fact.terminated).map((fact) => fact.stop));
  const turns =
    stops.size >= 2 &&
    new Set(facts.map((fact) => fact.first)).size > 1 &&
    (cluster.length >= 3
      ? facts.every((fact) => fact.words <= MAX_TURN_WORDS) && terminatedShare >= 2 / 3
      : facts.filter((fact) => fact.evidence || fact.asks).length >= 2);
  const lexical = facts.some((fact) => fact.evidence);
  if (turns && !lexical && !tagged && !introduced) return [];
  const strong =
    tagged ||
    (introduced && terminatedShare >= 0.5) ||
    (turns && lexical) ||
    (facts.filter((fact) => fact.evidence).length >= 2 && kinds.size >= 2);
  if (!strong) return unknownWhereEvidence();
  return cluster.flatMap(({ candidate }, i) =>
    facts[i].terminated || facts[i].evidence ? splitSpeechLine(candidate) : wholeLine(candidate, 'unknown')
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Speech after a colon

/** @returns {Region|null} the sentence after the colon, as speech or unknown */
function colonRegion(text, line, colon, quoteRegions) {
  const introduction = introductionBefore(text, line.start, colon);
  if (!introduction) return null;
  let start = colon + 1;
  if (start >= line.end || !isBlank(text[start])) return null;
  while (start < line.end && isBlank(text[start])) start++;
  if (start >= line.end || OPENING_MARKS.has(text[start]) || DASHES.has(text[start])) return null;
  const first = String.fromCodePoint(text.codePointAt(start));
  if (!/\p{Lu}/u.test(first)) return null;
  const limit = Math.min(line.end, start + MAX_SENTENCE_CHARS);
  const breaks = findSentenceBreaks(text.slice(start, limit));
  let end = breaks.length > 0 ? start + breaks[0] : limit;
  while (end > start && /\s/u.test(text[end - 1])) end--;
  if (touchesRegion(quoteRegions, start, end)) return null;
  const sentence = text.slice(start, end);
  const items = sentence.replace(/[.!?…]+["“”»«’')\]]*$/u, '').split(/[,;]/u);
  const listLike = items.length >= 3 && items.every((item) => tokensOf(item).length <= 2);
  const clear =
    introduction.clauseWords <= MAX_INTRO_WORDS &&
    !introduction.object &&
    FINAL_STOP.test(sentence) &&
    !listLike &&
    !NESTED_COLON.test(sentence) &&
    !LETTER_SALUTATION.test(sentence);
  return { start, end, state: clear ? 'speech' : 'unknown' };
}

/**
 * Regions of speech without quotation marks, ascending and disjoint, outside the regions of the quotation scan.
 * @param {string} text
 * @param {Region[]} quoteRegions regions of the quotation scan, ascending and disjoint
 * @returns {Region[]}
 */
export function findUnquotedSpeechRegions(text, quoteRegions) {
  const value = String(text ?? '');
  if (!/[:–—]/u.test(value)) return [];
  const lines = splitLines(value);
  const candidates = lines.map((line) =>
    touchesRegion(quoteRegions, line.start, line.end) ? null : dashCandidate(value, line)
  );
  const clusters = [];
  let current = null;
  let gap = 0;
  lines.forEach((line, i) => {
    if (candidates[i]) {
      if (!current || gap > MAX_GAP_LINES) {
        current = [];
        clusters.push(current);
      }
      current.push({ line: i, candidate: candidates[i] });
      gap = 0;
    } else if (line.end > line.start) gap++;
  });
  const regions = clusters.flatMap((cluster) => classifyCluster(value, lines, cluster));
  let colon = value.indexOf(':');
  for (let i = 0; i < lines.length && colon >= 0; i++) {
    const line = lines[i];
    while (colon >= 0 && colon < line.start) colon = value.indexOf(':', colon + 1);
    if (candidates[i]) continue;
    while (colon >= 0 && colon < line.end) {
      const region = touchesRegion(quoteRegions, colon, colon + 1)
        ? null
        : colonRegion(value, line, colon, quoteRegions);
      if (region) regions.push(region);
      colon = value.indexOf(':', region ? region.end : colon + 1);
    }
  }
  return regions.sort((a, b) => a.start - b.start);
}
