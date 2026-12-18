// Dialog tags of a scene text: the tag that belongs to each span of speech, with verb, subject and addressee (package M3-0b,
// definition `dialog-tags-1`). The shared definitions (classes of subjects, shapes of the gaps) and `dialogTagAt` are in
// `dialog-tags.mjs`; this module reads whole tags on top of them.
//
// Norm (Amtliche Regelung 2024, https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf): § 79 (1) and E1: the
// carrier clause before the speech has a colon (§ 75 E2/E3), after the speech a comma follows the closing mark, also after a
// question or exclamation mark; an inserted carrier clause has a comma on both sides; the first word after the closing mark is
// lower case (§ 54 (3)). The speech with a dash in front of a line is not regulated there; it is the construct of `speech-spans-2`.
//
// Precision before recall: what cannot be read safely is no tag or has no subject. The module reads no lexicon; whether a word
// is a figure is decided by the caller (it may pass `names`, which only settles the order of two capitalised words).
// The functions are pure; all offsets are those of the text they are given.

import { isConjectural, isNegated } from './dialog-tag-modality.mjs';
import { AFTER_SPEECH } from './dialog-tags.mjs';
import { coordinatedSubjectBefore } from './dialog-tag-coordination.mjs';
import {
  completeVerb,
  extrasAreManner,
  isTightKind,
  perfectBefore,
  startsWithObliqueArticle,
  tightAddresseeOk,
  verbKind,
} from './dialog-tag-verbs.mjs';
import {
  addresseeIn,
  clauseEndFrom,
  isAbbreviationStop,
  normalizeName,
  readSubjectAfter,
  resolveBefore,
  tokensIn,
} from './dialog-tag-subjects.mjs';

export const DIALOG_TAGS_VERSION = 'dialog-tags-1';

/** @typedef {import('./dialog-tag-subjects.mjs').TagSubject} TagSubject */
/**
 * The tag of one span of speech (package M3-0b, definition `dialog-tags-1`). `speechIndex` counts the regions with state `speech`
 * only. `inside`: the tag stands between two spans of speech and belongs to both (one entry for each). `subject` is null when the
 * tag has a verb of saying but no single speaker can be read (a list of persons, an unclear order of two names, no subject).
 * `addressee` is only set where the text says it: "zu Anna", a pronoun in the dative or accusative, a name behind a pronoun.
 * @typedef {{speechIndex:number, position:'before'|'after'|'inside', verb:{start:number,end:number},
 *   subject:TagSubject|null, addressee:{start:number,end:number}|null, coordinatedSubject?:TagSubject}} DialogTag
 * `coordinatedSubject` (rework 9) is set only in front of the speech, only when `subject` is null and only when everything is safe (see
 * `dialog-tag-coordination.mjs`): the subject of the first clause of a compound sentence that the second clause leaves out ("Anna lächelte
 * und sagte:"). Its kind is `name` or `noun`. A name behind the verb is the addressee and never one of the two.
 */

const QUOTE_OPENERS = '„»“"«';
const DASHES = '–—';
const MAX_LOOK_BACK = 160;

/**
 * What stands directly in front of a region of speech: a quotation mark (`quote`), a dash (`dash`), a colon (`colon`: speech
 * after a colon without marks) or nothing the tags read (`other`). `index` is the place of the mark.
 */
function openingOf(text, region) {
  let at = region.start - 1;
  if (at >= 0 && QUOTE_OPENERS.includes(text[at])) return { kind: 'quote', index: at };
  while (at >= 0 && /[ \t\p{Zs}]/u.test(text[at])) at--;
  if (at >= 0 && DASHES.includes(text[at])) return { kind: 'dash', index: at };
  if (at >= 0 && text[at] === ':') return { kind: 'colon', index: at };
  return { kind: 'other', index: at };
}

/** The tag behind a region of speech: a verb of saying right after the closing mark or the dash line text, with its subject. */
function tagAfter(text, region, opening, next, known) {
  const from = region.end;
  const letter = /[\p{L}\p{M}]/u.exec(text.slice(from, from + 40));
  if (!letter) return null;
  const verbStart = from + letter.index;
  const gap = text.slice(from, verbStart);
  if (gap.includes('\n')) return null;
  const spacedDash = /^[ \t]+[–—][ \t]+$/u.test(gap);
  const gapFits =
    opening.kind === 'quote'
      ? AFTER_SPEECH.test(gap)
      : opening.kind === 'dash' && gap !== '' && (/^[ \t]*,?[ \t]*$/u.test(gap) || spacedDash);
  if (!gapFits) return null;
  const verbTokens = tokensIn(text, verbStart, Math.min(text.length, verbStart + 60));
  const verb = verbTokens[0];
  const kind = verb && !verb.capital && verb.start === verbStart ? verbKind(verb.form) : null;
  if (!kind) return null;
  const clauseEnd = clauseEndFrom(text, verb.end);
  const tokens = tokensIn(text, verb.end, clauseEnd);
  // A separable or reflexive verb, or an auxiliary, is a verb of saying only with its particle, its pronoun or its participle:
  // "stellte Anna fest", "meldete sich Anna", "hatte Anna gesagt". Only then can the saying be negated ("sagte nichts").
  const completed = completeVerb(kind, verb.form, tokens);
  if (!completed) return null;
  if (isNegated(tokens)) return { abstain: 'negation' };
  if (isConjectural(tokens)) return { abstain: 'conjecture' };
  const read = readSubjectAfter(text, completed.tokens, known);
  if (!read) return null;
  if (kind === 'pair' && !extrasAreManner(completed.tokens, completed.segment, read.subject)) return null;
  // A tight verb (perfect, "versetzte", "schloss") has nothing but the subject, an addressee and words of manner behind it.
  if (isTightKind(kind) && !extrasAreManner(completed.tokens, completed.segment, read.subject, read.addressee))
    return null;
  // A strict verb with an object in the accusative or dative behind it ("versetzte Anna den Stuhl") is no tag.
  if (kind === 'strict' && startsWithObliqueArticle(completed.tokens, read.addressee)) return null;
  // In the perfect the verb of saying is the participle at the end of the tag.
  const shown = completed.participle ?? verb;
  // Inside: the clause ends in a comma and the next span of speech opens right after the mark (or the tag is closed by a dash).
  const lastEnd = tokens.length > 0 ? tokens[tokens.length - 1].end : verb.end;
  const tail = text.slice(lastEnd, clauseEnd);
  let inside = false;
  if (next) {
    if (opening.kind === 'quote' && QUOTE_OPENERS.includes(text[clauseEnd]) && /^\s*,\s*$/u.test(tail))
      inside = next.start === clauseEnd + 1;
    else if (DASHES.includes(text[clauseEnd] ?? '') && /^[ \t]*$/u.test(tail) && spacedDash) {
      let open = clauseEnd + 1;
      while (open < text.length && /[ \t\p{Zs}]/u.test(text[open])) open++;
      inside = next.start === open;
    }
  }
  return { verb: { start: shown.start, end: shown.end }, ...read, inside };
}

/**
 * The tag in front of a region of speech: a verb of saying in the clause before the colon. The subject stands in front of the
 * verb ("Anna sagte:") or behind it ("Dann sagte Anna:", "Sagte Anna:").
 */
function tagBefore(text, colon, known) {
  // The look back is bounded, so the cost of a colon does not grow with the length of the line.
  const window = Math.max(0, colon - MAX_LOOK_BACK);
  const lineBreak = text.slice(window, colon).lastIndexOf('\n');
  const lineStart = lineBreak >= 0 ? window + lineBreak + 1 : 0;
  let from = Math.max(lineStart, window);
  if (from > lineStart) {
    while (from < colon && !/\s/u.test(text[from - 1] ?? ' ')) from++;
  }
  // The clause starts after the last stop or quotation mark.
  let start = from;
  for (let at = colon - 1; at >= from; at--) {
    if (/[.!?…;„»“”«"–—]/u.test(text[at]) && !isAbbreviationStop(text, at)) {
      start = at + 1;
      break;
    }
  }
  // The comma behind the closing mark of the speech before is not a comma of the clause ("„Ja“, sagte Anna: ..."); a comma at the
  // start of the clause behind anything else ("ca., rief Anna:") is one.
  const quoteComma = /[„»“”«"]/u.test(text[start - 1] ?? '') ? /^\s*,/u.exec(text.slice(start, colon)) : null;
  const tokens = tokensIn(text, quoteComma ? start + quoteComma[0].length : start, colon, 'last');
  // The perfect: "Anna hatte gefragt:", "Dann hatte Anna gefragt:". The participle is the verb of saying; the auxiliary is left out.
  const perfect = perfectBefore(tokens);
  if (perfect) return tagBeforePerfect(text, tokens, perfect, known);
  // The last word that is a verb of saying with everything that belongs to it ("stellte Anna fest:", "Anna meldete sich:").
  let verbAt = -1;
  let completed = null;
  let kind = null;
  for (let at = tokens.length - 1; at >= 0 && verbAt < 0; at--) {
    const found = tokens[at].capital && at > 0 ? null : verbKind(tokens[at].form);
    const done = found ? completeVerb(found, tokens[at].form, tokens.slice(at + 1), true) : null;
    if (done) {
      verbAt = at;
      completed = done;
      kind = found;
    }
  }
  if (verbAt < 0) return null;
  const words = [...tokens.slice(0, verbAt + 1), ...completed.tokens];
  const resolved = resolveBefore(text, words, verbAt, known);
  if (resolved.unreadable) return null;
  if (resolved.abstain) return resolved;
  const { subject, addressee } = resolved;
  // A pair with words between the verb and the particle needs a safe subject, and these words must be manner or the subject:
  // "Anna stellte die Vase fest:" has an object and is no tag.
  if (
    kind === 'pair' &&
    completed.tokens.length > 0 &&
    (!subject || !extrasAreManner(completed.tokens, completed.segment, subject))
  )
    return null;
  if (
    isTightKind(kind) &&
    completed.tokens.length > 0 &&
    (!subject ||
      !extrasAreManner(completed.tokens, completed.segment, subject, addressee) ||
      !tightAddresseeOk(completed.tokens, addressee))
  )
    return null;
  const verb = tokens[verbAt];
  // The first clause of a compound sentence names the speaker whom the second clause leaves out: a field of its own.
  const coordinated = subject === null ? coordinatedSubjectBefore(text, words, verbAt, start, colon, known) : null;
  // A name behind the verb is the person spoken to: with the coordinated subject it is the addressee ("Anna lächelte und fragte Paul:").
  const right = words.slice(verbAt + 1);
  const spokenTo = coordinated ? (readSubjectAfter(text, right, known)?.subject ?? null) : null;
  const coordinatedAddressee = coordinated
    ? spokenTo && spokenTo.kind !== 'other'
      ? spokenTo
      : addresseeIn(right, 0, 'name')
    : null;
  return {
    verb: { start: verb.start, end: verb.end },
    subject,
    ...(coordinated ? { coordinatedSubject: coordinated } : {}),
    addressee:
      (addressee ?? coordinatedAddressee)
        ? { start: (addressee ?? coordinatedAddressee).start, end: (addressee ?? coordinatedAddressee).end }
        : null,
    inside: false,
  };
}

/** The tag in front of the speech in the perfect: the participle is the verb, the words between the auxiliary and it are read behind it. */
function tagBeforePerfect(text, tokens, perfect, known) {
  const participle = tokens[perfect.participleAt];
  const between = tokens.slice(perfect.auxAt + 1, perfect.participleAt);
  // The comma in front of the auxiliary is the comma in front of the verb group: it stays on the word that stands for the verb.
  const verbWord = { ...participle, comma: tokens[perfect.auxAt].comma };
  const words = [...tokens.slice(0, perfect.auxAt), verbWord, ...between];
  const resolved = resolveBefore(text, words, perfect.auxAt, known);
  if (resolved.unreadable) return null;
  if (resolved.abstain) return resolved;
  const { subject, addressee } = resolved;
  if (between.length > 0 && (!subject || !extrasAreManner(between, between.length, subject, addressee))) return null;
  return {
    verb: { start: participle.start, end: participle.end },
    subject,
    addressee: addressee ? { start: addressee.start, end: addressee.end } : null,
    inside: false,
  };
}

/**
 * A test whether a stretch of text overlaps one of the ranges. The ranges are sorted and merged once, the test is a bisection, so
 * a text with many spans and many ranges is read in linear time.
 * @param {{start:number,end:number}[]} ranges
 * @returns {(from:number, to:number)=>boolean}
 */
function overlapTest(ranges) {
  const merged = [];
  const sorted = ranges
    .filter((range) => range && Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start)
    .map((range) => ({ start: range.start, end: range.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push(range);
  }
  return (from, to) => {
    let low = 0;
    let high = merged.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (merged[mid].end > from) high = mid;
      else low = mid + 1;
    }
    return low < merged.length && merged[low].start < to;
  };
}

const PREPARED_NAMES = new WeakSet();

/**
 * The names of the caller in the form the reader looks them up (folded, blanks collapsed). A caller that reads many scenes with the same
 * names prepares them once and passes the result as `names`: a prepared set is taken as it is, anything else is prepared on the call.
 * The result is the same either way; only the work and the garbage per scene differ (package M3-1, taken over into M3-0b in rework 7).
 * @param {Iterable<string>} names
 * @returns {ReadonlySet<string>}
 */
export function prepareNames(names) {
  if (PREPARED_NAMES.has(names)) return names;
  const prepared = new Set([...names].filter((name) => typeof name === 'string').map(normalizeName));
  PREPARED_NAMES.add(prepared);
  return prepared;
}

/**
 * The dialog tags of a scene text, one per span of speech that has one (definition `dialog-tags-1`).
 * Supported: a carrier clause before the speech with a colon ("Anna sagte: „…“", "Dann fragte sie: „…“"), after the speech with
 * a comma ("„…“, sagte Anna"), inserted between two spans ("„…“, sagte Anna, „…“"), and the speech of a dash line ("– …, sagte Anna").
 * Not read: a verb in the narration without speech next to it, a tag across a paragraph break, chat lines, a negated saying.
 * @param {string} text the scene text
 * @param {{start:number,end:number,state:string}[]} regions `classifySpeechRegions(text)`
 * @param {{names?:Iterable<string>|ReadonlySet<string>, skip?:{start:number,end:number}[]}} [options] `names`: names and aliases that are figures (the
 *   caller folds nothing); they only settle the order of two capitalised words and the reading of a full name. `skip`: ranges in
 *   which no tag is read (chat lines); a span of speech or a verb inside one is left out, the span still counts in `speechIndex`
 * @returns {{version:string, speechCount:number, tags:DialogTag[], abstained:{speechIndex:number, reason:'negation'|'conjecture'|'conflict'}[]}}
 */
export function findDialogTags(text, regions, { names, skip = [] } = {}) {
  const skipped = overlapTest(skip);
  const known = names ? prepareNames(names) : null;
  const speech = regions.filter((region) => region.state === 'speech');
  const candidates = speech.map(() => []);
  const abstained = [];
  speech.forEach((region, index) => {
    if (skipped(region.start - 1, region.end + 1)) return;
    const opening = openingOf(text, region);
    if (opening.kind === 'other') return;
    if (opening.kind === 'quote' || opening.kind === 'colon') {
      let colon = opening.kind === 'colon' ? opening.index : opening.index - 1;
      while (opening.kind === 'quote' && colon >= 0 && /[ \t]/u.test(text[colon])) colon--;
      if ((opening.kind === 'colon' || text[colon] === ':') && colon >= 0) {
        const found = tagBefore(text, colon, known);
        if (found?.abstain) abstained.push({ speechIndex: index, reason: found.abstain });
        else if (found && !skipped(found.verb.start, found.verb.end))
          candidates[index].push({ position: 'before', ...found });
      }
    }
    if (opening.kind === 'colon') return;
    const found = tagAfter(text, region, opening, speech[index + 1], known);
    if (found?.abstain) abstained.push({ speechIndex: index, reason: found.abstain });
    else if (found && !skipped(found.verb.start, found.verb.end)) {
      const position = found.inside ? 'inside' : 'after';
      candidates[index].push({ position, ...found });
      if (found.inside) candidates[index + 1].push({ position, ...found });
    }
  });
  const tags = [];
  candidates.forEach((list, speechIndex) => {
    if (list.length === 0) return;
    if (list.length > 1) {
      abstained.push({ speechIndex, reason: 'conflict' });
      return;
    }
    const { position, verb, subject, addressee, coordinatedSubject } = list[0];
    tags.push({
      speechIndex,
      position,
      verb,
      subject,
      ...(coordinatedSubject ? { coordinatedSubject } : {}),
      addressee,
    });
  });
  abstained.sort((a, b) => a.speechIndex - b.speechIndex);
  return { version: DIALOG_TAGS_VERSION, speechCount: speech.length, tags, abstained };
}
