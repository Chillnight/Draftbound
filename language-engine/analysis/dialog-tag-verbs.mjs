// The verb of a dialog tag and what belongs to it (package M3-0b, rework 2): a plain verb of saying ("sagte"), a separable verb
// with its particle at the end of the tag ("stellte Anna fest", "warf Paul ein") and a reflexive verb with its pronoun ("meldete
// sich Anna"). The classes are the curated tables of `clusters/speech-verbs.mjs` (version `speech-verbs-2`). A verb of the second
// and third kind is a verb of saying only when the whole construction holds; otherwise it is no tag ("stellte Anna die Vase hin",
// "meldete sich krank" without speech next to it). Used by `dialog-tags-reader.mjs`.

import {
  INQUIT_VERB_FORMS,
  REFLEXIVE_SPEECH_FORMS,
  SPEECH_VERB_FORMS,
  SPEECH_VERB_PAIRS,
} from './clusters/speech-verbs.mjs';
import { PERFECT_AUXILIARIES, SPEECH_PARTICIPLES, SPEECH_VERBS_STRICT } from './clusters/speech-participles.mjs';
import { isClosed } from './dialog-tag-subjects.mjs';

/** How many words behind the verb the reflexive pronoun may stand ("meldete sich Anna", "meldete Anna sich"). */
const MAX_REFLEXIVE_DISTANCE = 3;
/** Articles in the dative or accusative: a word group with one of them behind the subject is an object, not a manner. */
const OBJECT_ARTICLES = new Set(['den', 'dem', 'des']);
/** The longest stretch of words of manner between the subject and the particle ("fügte sie leise und bestimmt hinzu"). */
const MAX_ADVERBS = 2;

/**
 * The kind of a verb form: `plain` (a verb of saying by itself), `either` (a verb of saying that may also take "sich": "äußerte
 * sich Anna"), `strict` (a verb of saying that is also a common verb with an object: only read tightly), `pair` (needs its
 * particle), `reflexive` (needs "sich"), `aux` (an auxiliary of the perfect: needs the participle of a verb of saying at the end of
 * the tag), or null.
 * @param {string} form folded finite form
 * @returns {'plain'|'either'|'strict'|'pair'|'reflexive'|'aux'|null}
 */
export function verbKind(form) {
  if (SPEECH_VERBS_STRICT.has(form)) return 'strict';
  if (SPEECH_VERB_FORMS.has(form) || INQUIT_VERB_FORMS.has(form))
    return REFLEXIVE_SPEECH_FORMS.has(form) ? 'either' : 'plain';
  if (SPEECH_VERB_PAIRS.has(form)) return 'pair';
  if (REFLEXIVE_SPEECH_FORMS.has(form)) return 'reflexive';
  if (PERFECT_AUXILIARIES.has(form)) return 'aux';
  return null;
}

/**
 * Whether the person spoken to behind a tightly read verb in front of the speech is safe: only a pronoun or a phrase with "zu"
 * ("Anna schloss die Tür:" has an object and is no tag; "Anna versetzte zu Paul:" and "Anna versetzte ihm:" are).
 * @param {{form:string, start:number, end:number}[]} tokens the words behind the verb
 * @param {{start:number, end:number}|null} addressee
 */
export function tightAddresseeOk(tokens, addressee) {
  if (!addressee) return true;
  const inside = tokens.filter((token) => token.start >= addressee.start && token.end <= addressee.end);
  const at = tokens.indexOf(inside[0]);
  if (inside.length === 0) return false;
  return tokens[at - 1]?.form === 'zu' || (inside.length === 1 && isClosed(inside[0]));
}

/** Articles that start an object in the accusative or dative: "versetzte Anna den Stuhl" has an object, not a person spoken to. */
const OBLIQUE_STARTS = new Set(['den', 'dem', 'des', 'einen', 'einem', 'eines', 'diesem', 'diesen', 'jenem', 'jenen']);

/** Whether the person spoken to starts with an oblique article: for a strict verb that is an object ("schloss Anna die Tür", "versetzte Anna den Stuhl"). */
export function startsWithObliqueArticle(tokens, addressee) {
  const first = addressee ? tokens.find((token) => token.start >= addressee.start && token.end <= addressee.end) : null;
  return Boolean(first && OBLIQUE_STARTS.has(first.form));
}

/** The kinds that are read tightly: nothing but the subject, an addressee and words of manner between the verb and its end. */
export const isTightKind = (kind) => kind === 'strict' || kind === 'aux';

/**
 * The words behind a verb without the words that only complete it: the particle of a pair (the last word before the first comma),
 * the reflexive pronoun. `null` when the construction does not hold. `segment` is the number of words of the tag up to the comma,
 * without the particle, for `extrasAreManner`.
 * @param {'plain'|'either'|'strict'|'pair'|'reflexive'|'aux'} kind
 * @param {string} form folded verb form
 * @param {{form:string, comma:boolean}[]} tokens the words behind the verb
 * @param {boolean} [subjectBefore] the subject stands in front of the verb (a tag before the speech): the particle may then be the
 *   first word behind the verb ("Anna stellte fest:")
 * @returns {null | {tokens:object[], segment:number, participle?:object}} `participle` is the participle of a perfect tag (the verb of
 *   saying), taken out of `tokens`
 */
export function completeVerb(kind, form, tokens, subjectBefore = false) {
  if (kind === 'plain') return { tokens, segment: tokens.length };
  if (kind === 'either') {
    const at = tokens.findIndex(
      (token, index) => index <= MAX_REFLEXIVE_DISTANCE && !token.comma && token.form === 'sich'
    );
    return at < 0
      ? { tokens, segment: tokens.length }
      : { tokens: tokens.filter((_, index) => index !== at), segment: tokens.length - 1 };
  }
  if (kind === 'aux') {
    let end = 1;
    while (end < tokens.length && !tokens[end].comma) end++;
    const participle = tokens[end - 1];
    if (tokens.length === 0 || end < 2 || !SPEECH_PARTICIPLES.has(participle.form)) return null;
    return { tokens: tokens.filter((_, index) => index !== end - 1), segment: end - 1, participle };
  }
  if (kind === 'strict') {
    // A strict verb may also have its particle at the end ("schloss Anna an"); then it is read like a pair.
    let end = 1;
    while (end < tokens.length && !tokens[end].comma) end++;
    const last = tokens[end - 1];
    if (last && end >= (subjectBefore ? 1 : 2) && SPEECH_VERB_PAIRS.get(form)?.has(last.form))
      return { tokens: tokens.filter((_, index) => index !== end - 1), segment: end - 1 };
    return { tokens, segment: end };
  }
  if (kind === 'reflexive') {
    const at = tokens.findIndex(
      (token, index) => index <= MAX_REFLEXIVE_DISTANCE && !token.comma && token.form === 'sich'
    );
    return at < 0 ? null : { tokens: tokens.filter((_, index) => index !== at), segment: tokens.length - 1 };
  }
  if (tokens.length === 0) return null;
  let end = 1;
  while (end < tokens.length && !tokens[end].comma) end++;
  const particle = tokens[end - 1];
  if (end < (subjectBefore ? 1 : 2) || !SPEECH_VERB_PAIRS.get(form)?.has(particle.form)) return null;
  return { tokens: tokens.filter((_, index) => index !== end - 1), segment: end - 1 };
}

/**
 * Whether the words of a pair between the subject and the particle are words of manner only (at most two, lower case, no article
 * or pronoun): "stellte Anna trocken fest" is a tag, "warf Paul den Ball ein" has an object and is none.
 * @param {{form:string, start:number, capital:boolean}[]} tokens the words of the tag without the particle
 * @param {number} segment how many of them belong to the tag
 * @param {{end:number}|null} subject
 * @param {{start:number, end:number}|null} [addressee] the person spoken to: its words (and a "zu" in front of it) are no extras
 */
export function extrasAreManner(tokens, segment, subject, addressee = null) {
  if (!subject) return true;
  const behind = tokens.slice(0, segment).filter((token) => token.start >= subject.end);
  const inside = (token) => addressee !== null && token.start >= addressee.start && token.end <= addressee.end;
  // The words of the addressee and the "zu" in front of it are no extras.
  const rest = behind.filter(
    (token, at) => !inside(token) && !(token.form === 'zu' && behind[at + 1] && inside(behind[at + 1]))
  );
  return (
    rest.length <= MAX_ADVERBS &&
    rest.every((token) => !token.capital && !isClosed(token) && !OBJECT_ARTICLES.has(token.form))
  );
}

/** How many words may stand between the auxiliary and the participle of a perfect tag in front of the speech. */
const MAX_PERFECT_SPAN = 4;

/**
 * The perfect in the clause in front of the colon: the last word is the participle of a verb of saying and an auxiliary of the
 * perfect stands before it, without a comma in between ("Anna hatte gefragt", "Dann hatte Anna leise gefragt").
 * @param {{form:string, capital:boolean, comma:boolean}[]} tokens the words of the clause
 * @returns {null | {auxAt:number, participleAt:number}}
 */
export function perfectBefore(tokens) {
  const participleAt = tokens.length - 1;
  if (participleAt < 1 || !SPEECH_PARTICIPLES.has(tokens[participleAt].form) || tokens[participleAt].capital)
    return null;
  for (let at = participleAt - 1; at >= 0 && participleAt - at <= MAX_PERFECT_SPAN; at--) {
    if (tokens[at + 1].comma) return null;
    if (PERFECT_AUXILIARIES.has(tokens[at].form) && (!tokens[at].capital || at === 0))
      return { auxAt: at, participleAt };
  }
  return null;
}
