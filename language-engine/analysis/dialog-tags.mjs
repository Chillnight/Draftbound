// Dialog tags: the definition of a tag that the clusters and the alternatives share (package M3-0b).
//
//   - shared definitions: the closed classes of subjects, the shapes of the gap between speech and tag, the test of a subject.
//     `dialog-tag-2` (cluster strategy, works on the token index), `dialogTagAt` (alternatives, works on text) and the reader of
//     whole tags (`dialog-tags-reader.mjs`, `dialog-tags-1`) use them, so a tag is defined once;
//   - `dialogTagAt`: the dialog tag a word belongs to (package M2-A, construct of `dialog-tag-2`), moved here unchanged.
//
// Browser-safe and pure: no clock, no state; all offsets are those of the text the functions are given.

/** A set of the words of a list separated by blanks. */
export const words = (list) => new Set(list.split(' '));

// ---------------------------------------------------------------------------------------------------------------------
// Shared definitions

export const COORDINATORS = words('und oder sowie beziehungsweise bzw');
/** Articles that can only be oblique: their noun group cannot be the subject. */
export const OBLIQUE_ARTICLES = words('den dem des einen einem eines diesem diesen jenem jenen');
/** Personal pronouns and determiners that stand as the subject of a tag (closed classes, as in `dialog-tag-2`). */
export const SUBJECT_PRONOUNS = words('er sie es ich wir ihr du man');
export const DETERMINERS = words(
  'der die das ein eine einer mein meine dein deine sein seine ihre unser unsere euer eure'
);
/** The gap between the end of speech and the verb of a tag behind it: the closing mark, then a comma or not. */
export const AFTER_SPEECH = /^[.!?…]*\s*[“”«»"]\s*,?\s*$/u;
/** The start of the gap between the verb of a tag before speech and the speech: a colon and the opening mark. */
export const BEFORE_SPEECH = /^\s*:\s*[„»“"«]/u;
/** The same, but the whole gap (the text between the verb and the first word of the speech). */
export const BEFORE_SPEECH_GAP = /^\s*:\s*[„»“"«]\s*$/u;

/**
 * Whether a word can be the subject behind a verb of saying: capitalised (a name or a noun), a personal pronoun or a determiner.
 * @param {string} form the word, lower case
 * @param {boolean} capitalised whether it is written with a capital letter
 */
export const isSubjectForm = (form, capitalised) => capitalised || SUBJECT_PRONOUNS.has(form) || DETERMINERS.has(form);

const WORD = /^[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*$/u;

/** Is the text one word: letters and inner hyphens, at least two letters, not written in capitals only. */
export function isPlainWord(word) {
  if (typeof word !== 'string' || word.length < 2 || word.length > 60 || !WORD.test(word) || !/\p{L}/u.test(word))
    return false;
  return !/^\p{Lu}{2,}$/u.test(word);
}

// ---------------------------------------------------------------------------------------------------------------------
// dialogTagAt (package M2-A)

/** How far before the speech of a tag its predecessor may lie to count as what the tag replies to. */
const REPLY_DISTANCE = 600;
const WORD_AT = /^\s+([\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*)/u;
const WORD_BEFORE = /([\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*)\s*$/u;

const isSubject = (text, wordStart, wordEnd) => {
  const word = text.slice(wordStart, wordEnd);
  if (!word) return false;
  return isSubjectForm(word.toLocaleLowerCase('de'), /^\p{Lu}/u.test(word));
};

/** The word after `index` (white space skipped) as `{form,start,end}`, or null. */
function wordAfter(text, index) {
  const match = WORD_AT.exec(text.slice(index, index + 80));
  if (!match) return null;
  const start = index + match[0].length - match[1].length;
  return { form: match[1], start, end: start + match[1].length };
}

/** The speech region that ends the last before `index` with only `AFTER_SPEECH` text between it and `index`. */
function speechBefore(text, regions, index) {
  let found = null;
  for (const region of regions) {
    if (region.state !== 'speech' || region.end > index) continue;
    if (AFTER_SPEECH.test(text.slice(region.end, index)) && !text.slice(region.end, index).includes('\n'))
      found = region;
  }
  return found;
}

/** The nearest region of speech that ends before `index`, no further away than REPLY_DISTANCE. */
function previousSpeech(regions, before, index) {
  let found = null;
  for (const region of regions) {
    if (region.state !== 'speech' || region.end > before) continue;
    if (index - region.end <= REPLY_DISTANCE) found = region;
  }
  return found;
}

const endsWithQuestion = (text, region) => /\?[!?…]*$/u.test(text.slice(region.start, region.end).trimEnd());
const holdsQuestion = (text, region) => text.slice(region.start, region.end).includes('?');

/**
 * The dialog tag the word belongs to, or null. The word must be a lower case word in the narration.
 * @param {string} text the scene text
 * @param {{start:number,end:number,state:string}[]} regions `classifySpeechRegions(text)`
 * @returns {null|{position:'after'|'before', speech:{start:number,end:number}, previousQuestion:boolean, ownQuestion:boolean,
 *   subject:{form:string,start:number,end:number}|null, extra:{form:string,start:number,end:number}|null}}
 */
export function dialogTagAt(text, regions, start, end) {
  if (!isPlainWord(text.slice(start, end)) || /^\p{Lu}/u.test(text[start])) return null;
  let position = null;
  let speech = speechBefore(text, regions, start);
  let subject = null;
  let extra = null;
  if (speech) {
    const first = wordAfter(text, end);
    if (first && isSubject(text, first.start, first.end)) {
      position = 'after';
      subject = first;
      // A determiner takes its noun: "sagte die Frau" has the subject behind the determiner.
      const folded = first.form.toLocaleLowerCase('de');
      const tail = DETERMINERS.has(folded) ? wordAfter(text, first.end) : null;
      const last = tail && /^\p{Lu}/u.test(tail.form) ? tail : first;
      subject = { ...first, end: last.end };
      const next = wordAfter(text, last.end);
      const between = next ? text.slice(last.end, next.start) : '';
      if (next && !between.includes('\n') && /^\p{Ll}/u.test(next.form) && /^[\s]*$/u.test(between)) {
        const after = text.slice(next.end, next.end + 3);
        if (/^\s*([.!?…]|$)/u.test(after) || after.startsWith(',')) extra = next;
      }
    } else speech = null;
  }
  if (!position) {
    const colon = BEFORE_SPEECH.exec(text.slice(end, end + 12));
    let between = null;
    let wordEnd = end;
    if (colon) between = colon;
    else {
      const maybe = wordAfter(text, end);
      if (maybe && /^\p{Ll}/u.test(maybe.form) && BEFORE_SPEECH.test(text.slice(maybe.end, maybe.end + 12))) {
        extra = maybe;
        wordEnd = maybe.end;
        between = BEFORE_SPEECH.exec(text.slice(wordEnd, wordEnd + 12));
      }
    }
    const before = WORD_BEFORE.exec(text.slice(Math.max(0, start - 80), start));
    if (!between || !before) return null;
    const subjectStart = start - (before[0].length - before[0].trimEnd().length) - before[1].length;
    if (!isSubject(text, subjectStart, subjectStart + before[1].length)) return null;
    subject = { form: before[1], start: subjectStart, end: subjectStart + before[1].length };
    const open = wordEnd + between[0].length;
    speech = regions.find((region) => region.state === 'speech' && region.start === open) ?? null;
    if (!speech) return null;
    position = 'before';
  }
  const anchor = position === 'after' ? speech.start : start;
  const previous = previousSpeech(regions, anchor, anchor);
  return {
    position,
    speech: { start: speech.start, end: speech.end },
    previousQuestion: previous ? endsWithQuestion(text, previous) : false,
    ownQuestion: holdsQuestion(text, speech),
    subject,
    extra,
  };
}
