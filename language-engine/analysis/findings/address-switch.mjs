// W8 Teil A, A-1 (DB-ANALYSIS-0001): du/Sie switch inside one speech contribution (du-forms and Sie-forms, one hint).
// Precision before recall: unclear readings abstain. Rules are general (punctuation, capitalisation, position); word
// lists are the closed pronoun classes only. Input: the DetectorContext of contracts.mjs (addendum 1.2).
import { atSentenceStart } from '../../chat-context.mjs';
import {
  AnalysisContractError,
  CAPITALIZED,
  contractCheck,
  LIMITS,
  REVISION_PATTERN,
  RUN_STATUS,
  SENTENCE_INITIAL,
  SPEECH_MASK,
  SPEECH_STATE,
} from '../contracts.mjs';
import { stableHash } from '../hash.mjs';

/** @typedef {import('../contracts.mjs').DetectorContext} DetectorContext */
/** @typedef {import('../contracts.mjs').AnalysisFinding} AnalysisFinding */
/** @typedef {import('../contracts.mjs').FindingDetector} FindingDetector */

export const ADDRESS_RULE_ID = 'DB-ANALYSIS-0001';
export const ADDRESS_RULE_VERSION = 1;
export const ADDRESS_RATIONALE_KEY = 'address-switch.mixed-address';

// Closed pronoun classes. Lower case here; capitalisation and position decide the reading.
const DU_FORMS = new Set(['du', 'dich', 'dir', 'dein', 'deine', 'deinen', 'deinem', 'deiner', 'deines', 'deins']);
const SIE_FORMS = new Set(['sie', 'ihnen', 'ihr', 'ihre', 'ihren', 'ihrem', 'ihrer', 'ihres']);
// Second person plural: a group is addressed, so a du/Sie mix may concern different people.
const GROUP_FORMS = new Set(['euch', 'euer', 'eure', 'eurem', 'euren', 'eurer', 'eures']);
const PRONOUN_FORMS = new Set([...DU_FORMS, ...SIE_FORMS, ...GROUP_FORMS]);
// Possessive Sie-forms. Before a capitalised noun they are no address by themselves (Ihre Majestät).
const POSSESSIVE_SIE_FORMS = new Set(['ihr', 'ihre', 'ihren', 'ihrem', 'ihrer', 'ihres']);

// Marks that open, close or nest a quotation. A gap between two words that holds one of them ends a contribution.
const QUOTE_GAP = /[„“”"‚‘’'»«‹›\n\r]/u;
const LINE_BREAK = /[\n\r]/u;
const BLANK = /^[^\S\r\n]*$/u;
const BLANK_COMMA = /^[^\S\r\n]*,[^\S\r\n]*$/u;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const UPPERCASE_LETTER = /\p{Lu}/u;
const LOWERCASE_LETTER = /\p{Ll}/u;
// Marks before a word that starts a unit: sentence end, colon, dash, closing bracket (opening: insertion).
const UNIT_BOUNDARY_BEFORE = /[.!?…:–—―\-()[\]]/u;

/** Boundary check against the DetectorContext of contracts.mjs. It names the first bad field and never any text. */
function assertContext(ctx) {
  contractCheck.object(ctx, 'context');
  contractCheck.string(ctx.sceneId, 200, 'sceneId', { min: 1 });
  contractCheck.string(ctx.text, LIMITS.sceneUnits, 'text');
  // The revision is required and has the form of the family revision (contracts.mjs, 1.2): without it, no run.
  contractCheck.string(ctx.revision, 16, 'revision', { min: 16, pattern: REVISION_PATTERN });
  contractCheck.oneOf(ctx.chatStatus, ['current', 'unavailable'], 'chatStatus');
  contractCheck.array(ctx.chatSpans, Number.MAX_SAFE_INTEGER, 'chatSpans');
  ctx.chatSpans.forEach((span, k) => {
    contractCheck.object(span, `chatSpans.${k}`);
    contractCheck.int(span.start, 0, LIMITS.sceneUnits, `chatSpans.${k}.start`);
    contractCheck.int(span.end, 0, LIMITS.sceneUnits, `chatSpans.${k}.end`);
  });
  if (typeof ctx.anchorAt !== 'function') throw new AnalysisContractError('anchorAt');
  contractCheck.object(ctx.index, 'index');
  contractCheck.oneOf(ctx.index.status, RUN_STATUS, 'index.status');
  contractCheck.int(ctx.index.count, 0, LIMITS.sceneUnits, 'index.count');
  for (const field of ['start', 'end', 'flags']) {
    if (!ArrayBuffer.isView(ctx.index[field]) || ctx.index[field].length < ctx.index.count) {
      throw new AnalysisContractError(`index.${field}`);
    }
  }
  if (ctx.config !== undefined) contractCheck.object(ctx.config, 'config');
}

const speechStateOf = (index, i) => index.flags[i] & SPEECH_MASK;
const isCapitalized = (index, i) => (index.flags[i] & CAPITALIZED) !== 0;
const isFlaggedSentenceStart = (index, i) => (index.flags[i] & SENTENCE_INITIAL) !== 0;
const surfaceOf = (text, index, i) => text.slice(index.start[i], index.end[i]);
const lowerFormOf = (surface) => surface.normalize('NFC').toLowerCase();
const isPronounWord = (text, index, i) => PRONOUN_FORMS.has(lowerFormOf(surfaceOf(text, index, i)));
const isFormWord = (text, index, i) => {
  const lower = lowerFormOf(surfaceOf(text, index, i));
  return DU_FORMS.has(lower) || SIE_FORMS.has(lower);
};
const isCapitalisedNonPronoun = (text, index, i) => isCapitalized(index, i) && !isPronounWord(text, index, i);

/** The nearest character before position that is not a blank, or '' at the start of the text. */
function charBefore(text, position) {
  let k = position - 1;
  while (k >= 0 && BLANK.test(text[k])) k--;
  return k >= 0 ? text[k] : '';
}

/** The nearest character from position on that is not a blank, or '' at the end of the text. */
function charAfter(text, position) {
  let k = position;
  while (k < text.length && BLANK.test(text[k])) k++;
  return k < text.length ? text[k] : '';
}

/** The word after word i if it belongs to the same contribution and only blanks lie between: otherwise -1. */
function nextWordIndex(text, index, i, to) {
  const j = i + 1;
  return j < to && BLANK.test(text.slice(index.end[i], index.start[j])) ? j : -1;
}

/** Start of a unit: first word of a contribution, index flag, chat-context sentence rule, dash or bracket before. */
function startsUnit(text, index, i, isFirst) {
  if (isFirst || isFlaggedSentenceStart(index, i)) return true;
  const start = index.start[i];
  return atSentenceStart(text, start) || UNIT_BOUNDARY_BEFORE.test(charBefore(text, start));
}

/** A du-form or Sie-form of word i, or null: capitalised du only at a unit start; Sie there may be third person. */
export function addressFormAt(text, index, i, isFirst) {
  const surface = surfaceOf(text, index, i);
  const lower = lowerFormOf(surface);
  const capitalized = isCapitalized(index, i);
  const unitStart = startsUnit(text, index, i, isFirst);
  if (DU_FORMS.has(lower) && (!capitalized || unitStart)) return { family: 'du', lower, surface, word: i };
  if (SIE_FORMS.has(lower) && capitalized && !unitStart) return { family: 'sie', lower, surface, word: i };
  return null;
}

/** Insertion mask: words inside a bracket pair. The bracket count resets at a line break. */
function insertionMask(text, index) {
  const inside = new Uint8Array(index.count);
  let depth = 0;
  for (let i = 0; i < index.count; i++) {
    if (i > 0) {
      const gap = text.slice(index.end[i - 1], index.start[i]);
      if (LINE_BREAK.test(gap)) depth = 0;
      for (const mark of gap) {
        if (mark === '(' || mark === '[') depth += 1;
        else if ((mark === ')' || mark === ']') && depth > 0) depth -= 1;
      }
    }
    inside[i] = depth > 0 ? 1 : 0;
  }
  return inside;
}

/** Words starting in a chat span: chat is not read by this rule, so such a word breaks a speech run. */
function chatWords(index, spans) {
  const inChat = new Uint8Array(index.count);
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let s = 0;
  for (let i = 0; i < index.count; i++) {
    while (s < sorted.length && sorted[s].end <= index.start[i]) s++;
    if (s < sorted.length && sorted[s].start <= index.start[i]) inChat[i] = 1;
  }
  return inChat;
}

/** Address-like run: not preceded by a letter, followed by , ! ? (or by . after a comma). */
function isAddressLike(text, index, run) {
  const before = charBefore(text, index.start[run.first]);
  if (LETTER_OR_DIGIT.test(before)) return false;
  const after = charAfter(text, index.end[run.last]);
  return after === ',' || after === '!' || after === '?' || (after === '.' && before === ',');
}

/** Runs of capitalised non-pronoun words, joined by blanks only, that read as an address (vocative suspicion). */
function addressLikeRuns(text, index, words) {
  const runs = [];
  let run = null;
  for (const i of words) {
    if (!isCapitalisedNonPronoun(text, index, i)) {
      run = null;
    } else if (run && BLANK.test(text.slice(index.end[run.last], index.start[i]))) {
      run.last = i;
      run.count += 1;
    } else {
      run = { first: i, last: i, count: 1 };
      runs.push(run);
    }
  }
  return runs.filter((candidate) => isAddressLike(text, index, candidate));
}

/** A form after a comma, followed to the end only by capitalised non-pronoun words (a letter sign-off). */
function endsInClosingPhrase(text, index, words, forms) {
  return forms.some((form) => {
    if (charBefore(text, index.start[form.word]) !== ',') return false;
    const tail = words.filter((i) => i > form.word);
    return (
      tail.length > 0 &&
      tail.every(
        (i, k) =>
          isCapitalisedNonPronoun(text, index, i) &&
          (k === 0 || BLANK.test(text.slice(index.end[tail[k - 1]], index.start[i])))
      )
    );
  });
}

/** Shouting (capitals only): capitalisation then carries no reading of its own, so the contribution is not read. */
function isShouting(text, index, from, to) {
  const shown = text.slice(index.start[from], index.end[to - 1]);
  return UPPERCASE_LETTER.test(shown) && !LOWERCASE_LETTER.test(shown);
}

/** A plural address of a group, with or without vocative: euch/euer-forms, Ihr at a unit start, ihr before a t-word. */
function addressesAGroup(text, index, from, to) {
  for (let i = from; i < to; i++) {
    const lower = lowerFormOf(surfaceOf(text, index, i));
    if (GROUP_FORMS.has(lower)) return true;
    if (lower !== 'ihr') continue;
    if (isCapitalized(index, i)) {
      if (startsUnit(text, index, i, i === from)) return true;
    } else {
      const j = nextWordIndex(text, index, i, to);
      if (j >= 0 && !isCapitalized(index, j)) {
        const verb = lowerFormOf(surfaceOf(text, index, j));
        if (verb.length >= 3 && verb.endsWith('t')) return true;
      }
    }
  }
  return false;
}

/** A Sie-form that settles the reading alone: Ihnen, or Sie before a plural verb form (Sie wissen, Sie kommen). */
function isStrongSie(text, index, form, to) {
  if (form.family !== 'sie') return false;
  if (form.lower === 'ihnen') return true;
  if (form.lower !== 'sie') return false;
  const j = nextWordIndex(text, index, form.word, to);
  if (j < 0 || isCapitalized(index, j)) return false;
  const verb = lowerFormOf(surfaceOf(text, index, j));
  return verb.length >= 4 && (verb.endsWith('en') || verb.endsWith('n'));
}

/** A possessive Sie-form before a capitalised noun (Ihre Majestät) counts only with a strong Sie-form beside it. */
function isPossessiveBeforeNoun(text, index, form, to) {
  if (form.family !== 'sie' || !POSSESSIVE_SIE_FORMS.has(form.lower)) return false;
  const j = nextWordIndex(text, index, form.word, to);
  return j >= 0 && isCapitalisedNonPronoun(text, index, j);
}

/** A lower-case du after a comma that follows a lower-case word (er erzählte, du seist müde): unclear clause. */
function startsEmbeddedClause(text, index, from, to) {
  for (let i = from + 1; i < to; i++) {
    const lower = lowerFormOf(surfaceOf(text, index, i));
    if (!DU_FORMS.has(lower) || isCapitalized(index, i)) continue;
    const gap = text.slice(index.end[i - 1], index.start[i]);
    if (BLANK_COMMA.test(gap) && !isCapitalized(index, i - 1)) return true;
  }
  return false;
}

/** A form named as a word (a one-word quotation, or a form after a capitalised noun: das Wort du): no reading. */
function namesAForm(text, index, from, to, contributions) {
  const quotedWord = contributions.some(
    ([b, e]) => contributions.length > 1 && e - b === 1 && isFormWord(text, index, b)
  );
  if (quotedWord) return true;
  for (let i = from + 1; i < to; i++) {
    if (!isFormWord(text, index, i) || !BLANK.test(text.slice(index.end[i - 1], index.start[i]))) continue;
    if (isCapitalisedNonPronoun(text, index, i - 1) && !startsUnit(text, index, i - 1, i - 1 === from)) return true;
  }
  return false;
}

/** Maximal runs [from, to) of word indices in direct speech; a chat word is never speech here. */
function speechRuns(index, inChat) {
  const runs = [];
  let from = -1;
  for (let i = 0; i <= index.count; i++) {
    const inSpeech = i < index.count && !inChat[i] && speechStateOf(index, i) === SPEECH_STATE.SPEECH;
    if (inSpeech && from < 0) {
      from = i;
    } else if (!inSpeech && from >= 0) {
      runs.push([from, i]);
      from = -1;
    }
  }
  return runs;
}

/** Splits a speech run at each gap with a quotation mark: a closing and an opening mark, or a nested quotation. */
function contributionsOf(text, index, from, to) {
  const contributions = [];
  let begin = from;
  for (let i = from + 1; i <= to; i++) {
    if (i === to || QUOTE_GAP.test(text.slice(index.end[i - 1], index.start[i]))) {
      contributions.push([begin, i]);
      begin = i;
    }
  }
  return contributions;
}

/**
 * Reads one contribution [from, to): null when a family is missing or the reading is unclear. A vocative that repeats
 * or follows the first form may change the addressee (abstain); one word before the first form does not.
 */
function evaluateContribution(text, index, inside, from, to) {
  if (isShouting(text, index, from, to) || addressesAGroup(text, index, from, to)) return null;
  if (startsEmbeddedClause(text, index, from, to)) return null;
  const counted = [];
  for (let i = from; i < to; i++) {
    if (inside[i]) continue;
    const form = addressFormAt(text, index, i, i === from);
    if (form) counted.push(form);
  }
  const strong = counted.some((form) => isStrongSie(text, index, form, to));
  const forms = counted.filter((form) => strong || !isPossessiveBeforeNoun(text, index, form, to));
  const du = forms.filter((form) => form.family === 'du');
  const sie = forms.filter((form) => form.family === 'sie');
  if (du.length === 0 || sie.length === 0) return null;
  const words = [];
  for (let i = from; i < to; i++) words.push(i);
  const firstForm = counted[0].word;
  const vocative = addressLikeRuns(text, index, words).some((run) => run.count >= 2 || run.first > firstForm);
  if (vocative || endsInClosingPhrase(text, index, words, counted)) return null;
  return { forms, du, sie };
}

/** One speech run: nothing if it holds a line break (verse, letter, chat layout) or names a form; else its readings. */
function readSpeech(text, index, inside, from, to) {
  if (LINE_BREAK.test(text.slice(index.start[from], index.end[to - 1]))) return [];
  const contributions = contributionsOf(text, index, from, to);
  if (namesAForm(text, index, from, to, contributions)) return [];
  const readings = [];
  for (const [begin, end] of contributions) {
    const reading = evaluateContribution(text, index, inside, begin, end);
    if (reading) readings.push(reading);
  }
  return readings;
}

/** One hint for a contribution: anchors from the context, evidence spans, counts and forms; no text beyond forms. */
function buildFinding(ctx, reading) {
  const { text, index, sceneId } = ctx;
  const { forms, du, sie } = reading;
  const firstWord = forms[0].word;
  const anchor = ctx.anchorAt(firstWord);
  const distinctSurfaces = (list) => [...new Set(list.map((form) => form.surface))];
  const duForms = distinctSurfaces(du);
  const sieForms = distinctSurfaces(sie);
  return {
    findingId: stableHash([
      ADDRESS_RULE_ID,
      ADDRESS_RULE_VERSION,
      sceneId,
      anchor.quote,
      anchor.prefix,
      anchor.suffix,
      anchor.ordinal,
    ]),
    engineId: 'analysis',
    ruleId: ADDRESS_RULE_ID,
    ruleVersion: ADDRESS_RULE_VERSION,
    kind: 'editorial_hint',
    revision: ctx.revision,
    primarySpan: { ...anchor, start: index.start[firstWord], end: index.end[firstWord] },
    relatedSpans: forms.slice(1).map((form) => ctx.anchorAt(form.word)),
    evidenceSpans: forms.map((form) => ({
      quote: text.slice(index.start[form.word], index.end[form.word]),
      start: index.start[form.word],
      end: index.end[form.word],
    })),
    evidence: { counts: { du: du.length, sie: sie.length }, forms: distinctSurfaces(forms) },
    rationaleKey: ADDRESS_RATIONALE_KEY,
    params: { duCount: du.length, sieCount: sie.length, duForms: duForms.join(', '), sieForms: sieForms.join(', ') },
    source: 'rules',
    confidenceKind: 'heuristic',
    status: 'computed',
    candidates: [],
  };
}

/**
 * A-1 detector (FindingDetector, contracts.mjs). Stateless. Off unless config.ruleSwitches[DB-ANALYSIS-0001] is true.
 * Without chat information (chatStatus 'unavailable') direct speech is read; chat spans, when given, exclude words.
 * @implements {FindingDetector}
 */
export class AddressSwitchDetector {
  id = 'address-switch';
  ruleId = ADDRESS_RULE_ID;
  ruleVersion = ADDRESS_RULE_VERSION;
  requires = Object.freeze(['speech', 'sentence']);

  /**
   * @param {DetectorContext} ctx
   * @returns {AnalysisFinding[]} hints in text order; [] when off, not current, or nothing reads clearly.
   */
  detect(ctx) {
    assertContext(ctx);
    if (ctx.config?.ruleSwitches?.[ADDRESS_RULE_ID] !== true) return [];
    if (ctx.index.status !== 'current') return [];
    const { text, index } = ctx;
    const inChat = chatWords(index, ctx.chatSpans);
    const inside = insertionMask(text, index);
    const findings = [];
    for (const [from, to] of speechRuns(index, inChat)) {
      for (const reading of readSpeech(text, index, inside, from, to)) findings.push(buildFinding(ctx, reading));
    }
    return findings;
  }
}
