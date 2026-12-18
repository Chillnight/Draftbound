// The subject of the first clause of a compound sentence in front of the speech (package M3-0b, rework 9, narrowed in rework 11):
// "Anna lächelte und sagte: „…“", "Anna lächelte, sagte: „…“", "Paul nickte langsam, dann fragte: „…“".
//
// Grammar of coordination: the subject that the second clause leaves out is the subject of the first. So the reader can name the
// speaker through the first clause. It does so in a field of its own, `coordinatedSubject`; `subject` stays null, as before, so that the
// contract does not change and the caller decides what the reading is worth. The field is set only when ALL of this holds:
//   1. The tag starts with one bare name that the caller's list `names` holds, no determiner. Without a list there is never a field; a
//      noun phrase with a determiner ("Der Hauptmann nickte und sagte:") gets none either (it costs recall, and it was wrong in
//      "Die Tür öffnete der Mann und sagte:", where the fronted object has the same form).
//   2. Between that name and the verb of saying stands exactly one binder (und, aber, doch, dann) or one comma, and a comma may
//      stand in front of the binder ("Paul nickte langsam, dann fragte:"). In front of the binder stands exactly one finite verb.
//   3. The first clause holds besides the name and its verb at most three words in lower case: no second capitalised word, no pronoun,
//      no determiner, no preposition or other closed class word, no number, no bracket, dash or semicolon, no comma inside.
//   4. Nothing stands between the binder and the verb of saying.
// A name behind the verb of saying is the person spoken to and is never read as the subject.
// Hard counter cases: "Die Tür öffnete der Mann und sagte:" (fronted object), "Anna lächelte und er nickte und sagte:" (a further
// subject in the chain), "Anna sah Paul an und fragte:" (a second name), "Anna lächelte und Paul fragte:" (another subject in
// front of the verb), "Anna lächelte, er fragte:" (a pronoun), "Anna lächelte und fragte Paul:" gives Anna, Paul is the addressee.

import { isClosed, normalizeName } from './dialog-tag-subjects.mjs';

/** The binders of the compound sentence besides the comma. */
const BINDERS = new Set(['und', 'aber', 'doch', 'dann']);
/** Brackets, dashes and the semicolon in the clause: no reading. */
const BARRED = /[()[\]–—;]/u;
/** The words in lower case besides the name and its verb. */
const MAX_EXTRA_WORDS = 3;

/**
 * @param {string} text
 * @param {{form:string, start:number, end:number, capital:boolean, comma:boolean}[]} tokens the words of the clause in front of the colon
 * @param {number} verbAt index of the verb of saying
 * @param {number} clauseStart where the clause starts in the text
 * @param {number} colon where the colon is
 * @param {ReadonlySet<string>|null} known the prepared names of the caller
 * @returns {null | {start:number, end:number, kind:'name'}}
 */
export function coordinatedSubjectBefore(text, tokens, verbAt, clauseStart, colon, known) {
  if (!known || verbAt < 2) return null;
  // The character in front of the clause too: a dash or a semicolon ends the clause before it.
  if (BARRED.test(text.slice(Math.max(0, clauseStart - 1), colon))) return null;
  // The connection: one comma right in front of the verb, or one binder right in front of it without a comma between.
  let firstEnd;
  if (tokens[verbAt].comma) {
    if (BINDERS.has(tokens[verbAt - 1].form)) return null;
    firstEnd = verbAt;
  } else {
    if (!BINDERS.has(tokens[verbAt - 1].form)) return null;
    firstEnd = verbAt - 1;
  }
  const first = tokens.slice(0, firstEnd);
  // The name, its verb and at most three more words.
  if (first.length < 2 || first.length > 2 + MAX_EXTRA_WORDS) return null;
  // The name starts the clause: nothing but blanks (and the comma behind the speech before) stands in front of it.
  if (!/^[\s,]*$/u.test(text.slice(clauseStart, first[0].start))) return null;
  if (first.some((token, at) => at > 0 && (token.comma || BINDERS.has(token.form)))) return null;
  const head = first[0];
  if (!head.capital || isClosed(head) || !known.has(normalizeName(text.slice(head.start, head.end)))) return null;
  // The verb and the words behind it are lower case words of an open class.
  if (first.slice(1).some((token) => token.capital || isClosed(token))) return null;
  return { start: head.start, end: head.end, kind: 'name' };
}
