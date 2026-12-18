// Rule P of the stage "heuristic" (package M3-2, guide §4.4; local and strict since rework 1): the tag of a span of speech has a pronoun ("sagte
// sie") and the sentence right in front of the speech names ONE character as its subject. Pure functions; nothing is stored.
//
// The pronoun is the subject of the tag (package M3-0b: the person spoken to is never read as subject). A pronoun that looks back over a window
// can stand for a person the directory does not know ("Dann kam die Wirtin herein.", "Annas Mutter trat ein."), so the rule looks only at the
// sentence that stands directly in front of the speech, and reads it only when that sentence has no sign of a second person at all:
//   1. the span is the first speech of the sentence it stands in: the sentence in front of the opening mark is in the same paragraph, ends with a
//      sentence mark, and nothing but blanks stands between it and the opening mark (a tag in front of the speech, a comma, a colon: no reading);
//   2. that sentence BEGINS with a bare, unambiguous name of one character of the directory (a name, a part of the name or a listed form, no
//      article, no genitive, no inflected form), the subject of the sentence;
//   3. the pronoun of the tag is the pronoun the author gave this character;
//   4. in the rest of that sentence there is no sign of another person that could fit the pronoun (`person-signs.mjs`: an article, a possessive or a
//      demonstrative with a noun, a capitalised word without an article, an indefinite pronoun, the same personal pronoun: in doubt `unknown`);
//   5. the clause of the tag holds no noun group at all: no article, possessive, demonstrative, no capitalised word, no indefinite pronoun
//      ("sagte sie leise." is read, "sagte sie zu Paul." and "sagte sie mit der Hand." are not);
//   6. the character is not named in the speech itself ("Anna, komm", sagte sie).
// Everything else is `unknown`. The cost in hits is wanted.

import { PERSONAL_FORMS, isDeterminerWord, personSign } from './person-signs.mjs';
import { firstEndingAfter, mentionsBetween } from './mentions.mjs';

const PRONOUNS = new Set(['er', 'sie', 'es']);
/** A plural verb or an auxiliary in the plural in front of "sie": "sie" is then the plural "they", never one character. */
const PLURAL_AUXILIARIES = new Set(['haben', 'hatten', 'sind', 'waren', 'werden', 'wurden']);
const OPENING_MARKS = '„»“"«‚›‹‘';
const SENTENCE_BOUNDARY = /[.!?…]["»«“”'’)\]]*\s+(?=\S)/gu;
const SENTENCE_END = /[.!?…]["»«“”'’)\]]*$/u;

/**
 * The pronoun of a tag whose subject is a pronoun of the third person singular, or null.
 * @param {string} text
 * @param {{subject:{start:number,end:number,kind:string}|null, verb:{start:number,end:number}}|undefined} tag
 * @returns {'er'|'sie'|'es'|null}
 */
export function pronounOf(text, tag) {
  if (tag?.subject?.kind !== 'pronoun') return null;
  const form = text.slice(tag.subject.start, tag.subject.end).toLocaleLowerCase('de');
  if (!PRONOUNS.has(form)) return null;
  if (form === 'sie') {
    const verb = text.slice(tag.verb.start, tag.verb.end).toLocaleLowerCase('de');
    if (verb.endsWith('n')) return null;
    const before = /(\p{L}+)[ \t]+$/u.exec(text.slice(Math.max(0, tag.subject.start - 14), tag.subject.start));
    if (before && PLURAL_AUXILIARIES.has(before[1].toLocaleLowerCase('de'))) return null;
  }
  return form;
}

/**
 * The sentence directly in front of the speech: `{ start, end }` in the text, or `null` when there is none (no opening mark, no sentence mark
 * in front of it, a tag or a comma in between, another speech right in front of it).
 */
function sentenceBefore(text, regions, span) {
  const open = span.start - 1;
  if (open < 0 || !OPENING_MARKS.includes(text[open])) return null;
  const k = firstEndingAfter(regions, span.start);
  const own = regions[k]?.start === span.start ? k : -1;
  const paragraph = text.lastIndexOf('\n', open) + 1;
  // Behind the closing mark of the speech before it, in the same paragraph, or from the start of the paragraph.
  const previous = own > 0 ? regions[own - 1] : null;
  const from = previous !== null && previous.end >= paragraph ? previous.end + 1 : paragraph;
  const trimmed = text.slice(from, open).trimEnd();
  if (trimmed === '' || !SENTENCE_END.test(trimmed)) return null;
  let start = 0;
  SENTENCE_BOUNDARY.lastIndex = 0;
  for (let match = SENTENCE_BOUNDARY.exec(trimmed); match !== null; match = SENTENCE_BOUNDARY.exec(trimmed))
    start = match.index + match[0].length;
  const lead = /^\s*/u.exec(trimmed.slice(start))[0].length;
  // A start that is no capital letter is the rest of a tag ("…«, sagte Anna.") and no sentence of narration.
  if (!/^\p{Lu}/u.test(trimmed.slice(start + lead, start + lead + 1))) return null;
  return { start: from + start + lead, end: from + trimmed.length };
}

/** The clause of the tag: from the closing mark of the speech to the sentence mark, the next opening mark or the end of the line. */
function tagClause(text, span, tag) {
  let end = tag.verb.end;
  while (end < text.length && text[end] !== '\n' && !'.!?…'.includes(text[end]) && !OPENING_MARKS.includes(text[end]))
    end++;
  return { start: span.end + 1, end };
}

/**
 * Reads the pronoun of the tag of one span.
 * @param {{text:string, context:{directory:object, pronouns:Record<string,string|null>}, regions:{start:number,end:number}[], mentions:object[]}} env
 *   `regions`: all regions of speech and of undecidable quotations of the text, ascending
 * @param {{start:number, end:number}} span
 * @param {object|undefined} tag the tag of the span (`findDialogTags`)
 * @returns {{speakerId:string, evidence:object}|{speakerId:null, reason:string}}
 */
export function readPronounSpan(env, span, tag) {
  const { text, context, regions } = env;
  const pronoun = pronounOf(text, tag);
  if (pronoun === null) return { speakerId: null, reason: 'pronoun-form' };
  if (tag.position === 'before') return { speakerId: null, reason: 'tag-before' };
  const sentence = sentenceBefore(text, regions, span);
  if (sentence === null) return { speakerId: null, reason: 'no-sentence' };
  const { mentions } = env;
  const [first] = mentionsBetween(mentions, sentence.start, sentence.start + 1);
  if (
    !first ||
    first.start !== sentence.start ||
    first.inflected ||
    first.ids.length !== 1 ||
    first.subjectIds.length !== 1
  )
    return { speakerId: null, reason: 'no-name' };
  // A bare name: no article, possessive or demonstrative in front of the noun ("die Wirtin" is a role, not a name).
  const [head] = text.slice(first.start, first.end).split(/\s+/u);
  if (isDeterminerWord(head.toLocaleLowerCase('de'))) return { speakerId: null, reason: 'no-name' };
  const speakerId = first.subjectIds[0];
  if (context.pronouns[speakerId] !== pronoun) return { speakerId: null, reason: 'pronoun-mismatch' };
  const second = personSign(text, first.end, sentence.end, { genus: pronoun, forms: PERSONAL_FORMS[pronoun] });
  if (second !== null) return { speakerId: null, reason: `second-person:${second}` };
  const clause = tagClause(text, span, tag);
  if (personSign(text, clause.start, clause.end, { genus: null }) !== null)
    return { speakerId: null, reason: 'tag-group' };
  if (mentionsBetween(mentions, span.start, span.end).some((mention) => mention.ids.includes(speakerId)))
    return { speakerId: null, reason: 'named-in-speech' };
  return {
    speakerId,
    evidence: {
      kind: 'pronoun',
      pronounStart: tag.subject.start,
      pronounEnd: tag.subject.end,
      verbStart: tag.verb.start,
      verbEnd: tag.verb.end,
      mentionStart: first.start,
      mentionEnd: first.end,
      sentenceStart: sentence.start,
      sentenceEnd: sentence.end,
    },
  };
}
