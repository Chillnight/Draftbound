// The subject and the person spoken to behind or in front of a verb of saying (package M3-0b). The words are read from the text
// around the verb; closed classes only (pronouns, determiners, prepositions, conjunctions, negations), no lexicon. A reading that is
// not safe gives no subject (precision before recall). Used by `dialog-tags-reader.mjs`; the definitions of the tag are in
// `dialog-tags.mjs`.

import { COORDINATORS, DETERMINERS, OBLIQUE_ARTICLES, SUBJECT_PRONOUNS, isSubjectForm, words } from './dialog-tags.mjs';
import { isConjectural, NEGATIONS } from './dialog-tag-modality.mjs';
import {
  CONJUNCTIONS,
  FRONTED,
  PREPOSITIONS,
  isFrontedPhrase,
  lastClause,
  stripFronted,
} from './dialog-tag-clause.mjs';

/**
 * The subject of a tag. `kind` is the FORM of the subject, not its identity (Form, nicht Identität): `pronoun` (er sie es ich
 * wir ihr du man), `noun` (a determiner with its noun, a genitive attribute, a title or role: "der Hauptmann", "Annas Bruder"),
 * `name` (one capitalised word without a determiner; whether a figure stands behind it is decided by the caller), `other` (two
 * or more capitalised words in a row: a full name or a title with a name).
 * @typedef {{start:number, end:number, kind:'name'|'pronoun'|'noun'|'other'}} TagSubject
 */

/** Characters that end the clause of a tag (a comma does not: it can belong to a list). */
const HARD_BOUNDARY = /[.!?…:;\n„»“”«"–—()[\]]/u;
/** A word: letters with inner hyphens and apostrophes ("Anna's", a name with an apostrophe), or a name that ends in one ("Max'"). */
const TOKEN = /[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*(?:['’][\p{L}\p{M}]+)*(?:['’](?![\p{L}\p{M}]))?/gu;
const MAX_CLAUSE = 200;
const MAX_TOKENS_AFTER_SUBJECT = 5;

/** Pronouns in the dative or accusative: where they stand behind a verb of saying they name the person spoken to. */
const OBJECT_PRONOUNS = words('ihn ihm ihnen uns euch mir dir dich mich');
/** Personal pronouns that exist only in the nominative: behind a verb of saying they are the subject. */
const NOMINATIVE_ONLY = words('er ich wir du man');

/** Abbreviations of titles whose full stop does not end a sentence ("Dr. Berg"). */
const ABBREVIATIONS = words('dr prof hr fr');
/** Titles in front of a name: the span of the subject covers the title and the name. */
const TITLES = words('herr frau fräulein dr prof doktor professor hr fr');
const TITLE_PREFIX = /^(?:herr|frau|fräulein|dr\.?|prof\.?|doktor|professor|hr\.?|fr\.?)\s+/u;
/** Particles of a name in lower case that stand in front of its last part ("Anna von Berg", "Lena de Vries"). */
const NAME_PARTICLES = words('von van de di da del ter ten');
const NAME_PARTICLE_ARTICLES = words('der den dem la le de');
/** Adverbs of direction that continue a prepositional phrase in lower case: "von der Tür her" is no name. */
const DIRECTION_WORDS = words(
  'her herab herauf heraus herein herüber herunter hin hinab hinauf hinaus hinein hinüber hinunter aus'
);

export const fold = (value) => value.normalize('NFC').toLocaleLowerCase('de');
/** A name as the caller's list holds it: folded, blanks collapsed. */
export const normalizeName = (value) => fold(value).replace(/\s+/gu, ' ').trim();
/**
 * A capitalised word that can carry a genitive "s" ("Annas", "Maria's", "Max'"): an apostrophe form, or an ending in s, ß, x or z
 * behind a vowel. A name that ends in a consonant and s ("Hans", "Franz") is not read as a genitive.
 */
const GENITIVE_END = /(?:[aeiouäöüy][sßxz]|['’]s?)$/u;
const isGenitiveName = (token) => token.capital && token.form.length > 2 && GENITIVE_END.test(token.form);

/** Whether the full stop at `at` closes an abbreviation of a title and is followed by a capitalised word ("Dr. Berg"). */
export function isAbbreviationStop(text, at) {
  if (text[at] !== '.') return false;
  let from = at;
  while (from > 0 && /\p{L}/u.test(text[from - 1])) from--;
  return ABBREVIATIONS.has(fold(text.slice(from, at))) && /^[ \t]+\p{Lu}/u.test(text.slice(at + 1, at + 8));
}

/** Whether the text of the span is a name of the caller's list, or the name without its title ("Dr. Berg" for "Berg"). */
function knownName(text, span, known) {
  if (!known) return false;
  const name = normalizeName(text.slice(span.start, span.end));
  return known.has(name) || (TITLE_PREFIX.test(name) && known.has(name.replace(TITLE_PREFIX, '')));
}

/**
 * The words of a stretch of text with their offsets. A comma between two words is noted on the second (`comma`). Anything else
 * between two words (a digit, a bracket, ...) breaks the stretch: `first` keeps the words before the break, `last` those after it.
 * In `last` mode the first word behind a break carries what was dropped in front of it: `dropped` (how many words) and `lead` (the
 * first of them), so that the clause is not mistaken for a short one ("Er öffnete Paul 1989 dann fragte Paul:").
 * @returns {{form:string, start:number, end:number, capital:boolean, comma:boolean}[]}
 */
export function tokensIn(text, from, to, keep = 'first') {
  let tokens = [];
  const part = text.slice(from, to);
  let previousEnd = 0;
  let seen = 0;
  let lead = null;
  // `exec` on the shared pattern instead of `matchAll`: no iterator and no copy of the pattern per call (the function is not re-entrant).
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(part); match !== null; match = TOKEN.exec(part)) {
    const gap = part.slice(previousEnd, match.index);
    // The full stop of an abbreviated title does not break the stretch ("Dr. Berg").
    const abbreviated = gap.startsWith('.') && /^\.[ \t]+$/u.test(gap) && isAbbreviationStop(text, from + previousEnd);
    if (!abbreviated && !/^[\s,]*$/u.test(gap)) {
      if (keep === 'first') break;
      tokens = [];
    }
    const token = {
      form: fold(match[0]),
      start: from + match.index,
      end: from + match.index + match[0].length,
      capital: /^\p{Lu}/u.test(match[0]),
      comma: gap.includes(','),
    };
    if (seen === 0) lead = token.form;
    else if (token.comma && tokens.length > 0) lead = null; // a comma among the words that a later break drops
    if (seen > 0 && tokens.length === 0) {
      token.dropped = seen;
      token.lead = lead;
    }
    tokens.push(token);
    seen++;
    previousEnd = match.index + match[0].length;
  }
  return tokens;
}

/** The end of the clause that starts at `from`: the first hard boundary, at most MAX_CLAUSE characters on. */
export function clauseEndFrom(text, from) {
  const limit = Math.min(text.length, from + MAX_CLAUSE);
  for (let at = from; at < limit; at++) if (HARD_BOUNDARY.test(text[at]) && !isAbbreviationStop(text, at)) return at;
  return limit;
}

/** A word of a closed class (pronoun, determiner, preposition, conjunction, negation, "sich"): it never stands for a manner or a name. */
export const isClosed = (token) =>
  SUBJECT_PRONOUNS.has(token.form) ||
  DETERMINERS.has(token.form) ||
  OBJECT_PRONOUNS.has(token.form) ||
  OBLIQUE_ARTICLES.has(token.form) ||
  PREPOSITIONS.has(token.form) ||
  CONJUNCTIONS.has(token.form) ||
  NEGATIONS.has(token.form) ||
  token.form === 'sich';

/** The run of capitalised words without a comma that starts at `from`. */
function capitalRun(tokens, from) {
  let to = from;
  while (to + 1 < tokens.length && tokens[to + 1].capital && !tokens[to + 1].comma && to - from < 3) to++;
  return to;
}

/** `{start, end}` of tokens[from..to]. */
const spanOf = (tokens, from, to) => ({ start: tokens[from].start, end: tokens[to].end });

/** The noun phrase of a person that stands behind `zu` or a verb of saying: a pronoun, a determiner with its noun, or a name. */
function nounPhraseAt(tokens, from) {
  const token = tokens[from];
  if (!token || token.comma) return null;
  if (OBJECT_PRONOUNS.has(token.form)) return spanOf(tokens, from, from);
  // "zu ihr" (the dative); "ihr Bruder" is a possessive.
  if (token.form === 'ihr' && !tokens[from + 1]?.capital) return spanOf(tokens, from, from);
  if (DETERMINERS.has(token.form) || OBLIQUE_ARTICLES.has(token.form)) {
    for (let at = from + 1; at < tokens.length && at <= from + 3; at++) {
      if (tokens[at].comma || isClosed(tokens[at])) return null;
      // An oblique phrase ends at its noun: a capitalised word behind it may be the subject ("den Paul Anna").
      if (tokens[at].capital)
        return spanOf(tokens, from, OBLIQUE_ARTICLES.has(token.form) ? at : capitalRun(tokens, at));
    }
    return null;
  }
  if (token.capital && !isClosed(token)) return spanOf(tokens, from, capitalRun(tokens, from));
  return null;
}

/**
 * The person spoken to in the words that follow the subject: "zu Anna", "zu ihm", "ihr", and a name behind a pronoun
 * ("fragte sie Anna"). Behind a noun phrase a capitalised word may be an apposition, so it is no addressee there.
 */
export function addresseeIn(tokens, from, subjectKind) {
  for (let at = from; at < tokens.length && at < from + MAX_TOKENS_AFTER_SUBJECT; at++) {
    const token = tokens[at];
    if (token.comma) return null;
    // "zu Wort" ("meldete sich Anna zu Wort") is a fixed phrase, not a person.
    if (token.form === 'zu') return tokens[at + 1]?.form === 'wort' ? null : nounPhraseAt(tokens, at + 1);
    if (OBJECT_PRONOUNS.has(token.form)) return spanOf(tokens, at, at);
    // An oblique article starts the person spoken to: "sagte die Anna dem Paul".
    if (OBLIQUE_ARTICLES.has(token.form)) return nounPhraseAt(tokens, at);
    // "ihr" is the dative here unless a noun follows ("ihr Bruder").
    if (token.form === 'ihr' && !tokens[at + 1]?.capital) return spanOf(tokens, at, at);
    if (token.form === 'sich') return null;
    if (token.capital && at === from && subjectKind === 'pronoun' && !isClosed(token))
      return spanOf(tokens, at, capitalRun(tokens, at));
    if (token.capital || isClosed(token)) return null;
  }
  return null;
}

/** Whether a coordinator or a comma behind the subject starts a list of persons ("Anna und Paul", "Anna, Paul und Maria"). */
function startsList(tokens, at) {
  const next = tokens[at];
  const after = tokens[at + 1];
  if (!next) return false;
  if (COORDINATORS.has(next.form) && !next.comma)
    return after !== undefined && !after.comma && (after.capital || isSubjectForm(after.form, false));
  if (next.comma && (next.capital || SUBJECT_PRONOUNS.has(next.form)))
    return after !== undefined && ((COORDINATORS.has(after.form) && !after.comma) || after.comma);
  return false;
}

/**
 * The form of a run of capitalised words `tokens[from..to]` without a determiner. A name of the caller's list (the whole run, or
 * the run without its title) comes first and is a `name`; only then the genitive: "Annas Bruder" is a `noun` also when "Anna" is
 * in the list. A title with a name is `other` unless the list holds it.
 */
function classifyRun(text, tokens, from, to, known) {
  const span = spanOf(tokens, from, to);
  if (from === to || knownName(text, span, known)) return { ...span, kind: 'name' };
  for (let at = from; at <= to; at++)
    if (isGenitiveName(tokens[at]) && !TITLES.has(tokens[from].form)) return { ...span, kind: 'noun' };
  return { ...span, kind: 'other' };
}

/**
 * The end of a name with a particle that starts at `tokens[at]`: "von Berg", "van der Berg", "de Vries". The particle is in lower
 * case and a capitalised word follows. -1 when there is none, or when a direction word continues the phrase ("von der Tür her").
 */
function particleNameEnd(tokens, at) {
  const particle = tokens[at];
  if (!particle || particle.comma || particle.capital || !NAME_PARTICLES.has(particle.form)) return -1;
  let name = at + 1;
  const article = tokens[name];
  if (article && !article.comma && !article.capital && NAME_PARTICLE_ARTICLES.has(article.form)) name++;
  if (!tokens[name] || tokens[name].comma || !tokens[name].capital) return -1;
  const last = capitalRun(tokens, name);
  const next = tokens[last + 1];
  return next && !next.comma && DIRECTION_WORDS.has(next.form) ? -1 : last;
}

/** Articles of a noun phrase that is safely the subject behind an object pronoun: "der" and "ein" (not "die", "das", "eine": accusative objects). */
const SUBJECT_ARTICLES_BEHIND_OBJECT = words('der ein');

/**
 * The subject behind an object pronoun: exactly one bare name, or one noun phrase with "der" or "ein". Two groups, an oblique group, a
 * comma, a second capitalised word or anything but words of manner behind it give no subject ("fragte ihn Anna Paul", "fragte ihn den
 * Paul", "fragte ihn Anna und Paul").
 * @returns {TagSubject|null}
 */
function subjectBehindObjectPronoun(tokens, from) {
  const head = tokens[from];
  if (!head || head.comma) return null;
  let end;
  let subject;
  if (SUBJECT_ARTICLES_BEHIND_OBJECT.has(head.form)) {
    for (let at = from + 1; at < tokens.length && at <= from + 3; at++) {
      if (tokens[at].comma || (!tokens[at].capital && isClosed(tokens[at]))) return null;
      if (tokens[at].capital) {
        end = at;
        break;
      }
    }
    if (end === undefined) return null;
    subject = { ...spanOf(tokens, from, end), kind: 'noun' };
  } else if (head.capital && !isClosed(head)) {
    end = from;
    subject = { ...spanOf(tokens, from, from), kind: 'name' };
  } else return null;
  if (startsList(tokens, end + 1)) return null;
  const behind = [];
  for (let at = end + 1; at < tokens.length && !tokens[at].comma; at++) behind.push(tokens[at]);
  return behind.length <= 2 && behind.every((token) => !token.capital && !isClosed(token)) ? subject : null;
}

/**
 * Reads the subject (and the person spoken to) from the words behind a verb of saying.
 * @returns {null | {subject:TagSubject|null, addressee:{start:number,end:number}|null}} null when no subject-like word follows
 */
export function readSubjectAfter(text, tokens, known) {
  // "laut Nela" can identify the source of a report ("sagte laut Nela der Fahrer").
  // In front of a noun or a name it cannot establish the speaker.
  if (tokens[0]?.form === 'laut' && (tokens[1]?.capital || DETERMINERS.has(tokens[1]?.form)))
    return { subject: null, addressee: null };
  let at = 0;
  // One word of manner in front of a capitalised subject: "sagte leise Anna".
  if (tokens[0] && !tokens[0].comma && !tokens[0].capital && !isClosed(tokens[0]) && tokens[1] && !tokens[1].comma) {
    if ((tokens[1].capital && !isClosed(tokens[1])) || DETERMINERS.has(tokens[1].form)) at = 1;
  }
  const first = tokens[at];
  if (!first || first.comma) return null;
  // A phrase that starts with an oblique article or an object pronoun is the object or the person spoken to, never the subject: no
  // subject, whatever follows it ("fragte den Paul die Anna", "sagte ihm die Anna"); the phrase is the addressee.
  if (OBJECT_PRONOUNS.has(first.form)) {
    // An unstressed object pronoun right behind the verb and the subject after it: "fragte ihn Anna". ihn, ihm, ihnen and the other
    // object pronouns are never nominative, so one name or one noun phrase with an article that can be nominative behind it is the subject.
    return { subject: subjectBehindObjectPronoun(tokens, at + 1), addressee: spanOf(tokens, at, at) };
  }
  if (OBLIQUE_ARTICLES.has(first.form)) {
    const phrase = nounPhraseAt(tokens, at);
    return phrase ? { subject: null, addressee: phrase } : null;
  }
  if (!isSubjectForm(first.form, first.capital)) return null;
  let subject;
  let end;
  let addressee = null;
  if (SUBJECT_PRONOUNS.has(first.form)) {
    const next = tokens[at + 1];
    if (first.form === 'ihr' && next && next.capital && !next.comma && !isClosed(next)) {
      subject = { ...spanOf(tokens, at, at + 1), kind: 'noun' };
      end = at + 2;
    } else {
      subject = { ...spanOf(tokens, at, at), kind: 'pronoun' };
      end = at + 1;
    }
  } else if (DETERMINERS.has(first.form)) {
    let noun = -1;
    for (let k = at + 1; k < tokens.length && k <= at + 3; k++) {
      if (tokens[k].comma || (!tokens[k].capital && isClosed(tokens[k]))) break;
      if (tokens[k].capital) {
        noun = k;
        break;
      }
    }
    if (noun < 0) return null;
    const last = capitalRun(tokens, noun);
    subject = { ...spanOf(tokens, at, last), kind: 'noun' };
    end = last + 1;
  } else {
    if (isClosed(first)) return null;
    const last = capitalRun(tokens, at);
    end = last + 1;
    const particle = particleNameEnd(tokens, end);
    if (particle >= 0) {
      // A name with a particle ("Anna von Berg"): the whole name or no subject, never its first part alone.
      const span = spanOf(tokens, at, particle);
      if (!knownName(text, span, known)) return { subject: null, addressee: null };
      subject = { ...span, kind: 'name' };
      end = particle + 1;
    } else {
      subject = classifyRun(text, tokens, at, last, known);
      if (
        subject.kind === 'other' &&
        last === at + 1 &&
        !TITLES.has(first.form) &&
        known?.has(first.form) &&
        known.has(tokens[last].form)
      ) {
        // Two names of the list: the first is the subject, the second the person spoken to.
        subject = { ...spanOf(tokens, at, at), kind: 'name' };
        addressee = spanOf(tokens, last, last);
      }
    }
  }
  // A postposition makes the preceding name the source of the report, not its speaker.
  if (tokens[end]?.form === 'zufolge' || startsList(tokens, end)) return { subject: null, addressee: null };
  return { subject, addressee: addressee ?? addresseeIn(tokens, end, subject.kind) };
}

/** The noun phrase that fills the whole of `tokens` ("Anna", "Der alte Mann", "Annas Bruder", "er"), or null. */
function wholeSubject(text, tokens, known) {
  if (tokens.length === 0) return null;
  const last = tokens.length - 1;
  if (tokens.length === 1 && SUBJECT_PRONOUNS.has(tokens[0].form)) return { ...spanOf(tokens, 0, 0), kind: 'pronoun' };
  if (tokens.slice(1).some((token) => token.comma)) return null;
  // A phrase with an oblique article in it is an object ("Den Paul fragte Anna:"), never the subject.
  if (tokens.some((token) => OBLIQUE_ARTICLES.has(token.form))) return null;
  // A name of the caller's list that fills the whole clause part, also one with a particle ("Anna von Berg").
  if (knownName(text, spanOf(tokens, 0, last), known)) return { ...spanOf(tokens, 0, last), kind: 'name' };
  if (!tokens[last].capital) return null;
  let run = last;
  while (run > 0 && tokens[run - 1].capital) run--;
  let start = run;
  // A determiner leads the phrase: it is the first word of the capitalised run ("Der Hauptmann") or stands in front of up to
  // two adjectives ("der alte Mann").
  if (!(DETERMINERS.has(tokens[run].form) && run < last)) {
    for (let at = run - 1; at >= 0 && run - at <= 3; at--) {
      if (tokens[at].capital || isClosed(tokens[at])) {
        if (DETERMINERS.has(tokens[at].form)) start = at;
        break;
      }
    }
  }
  if (start !== 0) return null;
  if (DETERMINERS.has(tokens[0].form)) return last > 0 ? { ...spanOf(tokens, 0, last), kind: 'noun' } : null;
  return classifyRun(text, tokens, 0, last, known);
}

/**
 * Subject and addressee of a tag in front of the speech, from the words of its clause (the words up to the colon).
 * @param {{form:string,start:number,end:number,capital:boolean,comma:boolean}[]} tokens
 * @param {number} verbAt index of the verb of saying in `tokens`
 * @returns {{abstain:string} | {subject:TagSubject|null, addressee:{start:number,end:number}|null}}
 */
export function resolveBefore(text, tokens, verbAt, known) {
  const verb = tokens[verbAt];
  const left = lastClause(tokens.slice(0, verbAt), verb);
  const right = tokens.slice(verbAt + 1);
  if (right.length > MAX_TOKENS_AFTER_SUBJECT || right.some((token) => token.comma))
    return { subject: null, addressee: null, unreadable: true };
  if (tokens.some((token) => NEGATIONS.has(token.form))) return { abstain: 'negation' };
  if (isConjectural(left) || isConjectural(right)) return { abstain: 'conjecture' };
  const fromRight = readSubjectAfter(text, right, known);
  const frontedLeft =
    left.length > 0 &&
    (PREPOSITIONS.has(left[0].form) || (CONJUNCTIONS.has(left[0].form) && !FRONTED.has(left[0].form)));
  const rest = frontedLeft ? [] : stripFronted(left);
  const rawLeft = tokens.slice(0, verbAt);
  const leftEmpty = isFrontedPhrase(rawLeft, verb);
  const own = wholeSubject(text, rest, known);
  let subject = null;
  let addressee = null;
  if (own && (own.kind === 'pronoun' || own.kind === 'noun')) {
    subject = own;
    addressee = addresseeIn(right, 0, own.kind);
  } else if (own) {
    // A name (or a title with a name) in front of the verb. A subject-like word behind the verb makes the order unclear
    // ("Anna fragte Paul:"); only a name the caller knows settles it.
    if (!fromRight || fromRight.subject === null) {
      subject = own;
      addressee = addresseeIn(right, 0, own.kind);
    } else if (
      fromRight.subject.kind === 'pronoun' &&
      text.slice(fromRight.subject.start, fromRight.subject.end) === 'ihr'
    ) {
      // "ihr" behind a verb of the third person is the dative: "Anna sagte ihr:".
      subject = own;
      addressee = fromRight.subject;
    } else if (
      fromRight.subject.kind === 'pronoun' &&
      NOMINATIVE_ONLY.has(text.slice(fromRight.subject.start, fromRight.subject.end).toLowerCase())
    ) {
      // A pronoun that has no other case behind the verb is the subject; the capitalised word in front is a fronted word.
      subject = fromRight.subject;
      addressee = fromRight.addressee;
    } else if (knownName(text, own, known)) {
      subject = { ...own, kind: 'name' };
      addressee = fromRight.subject;
    }
  } else if (fromRight && leftEmpty) {
    // Nothing stands in front of the verb but a fronted word or phrase ("Dann sagte Anna:", "Am Morgen sagte Anna:", "Sagte Anna:"):
    // the subject is behind the verb. With anything else in front ("Anna lächelte und fragte Paul:") the word behind the verb
    // is more likely the person spoken to: no subject.
    subject = fromRight.subject;
    addressee = fromRight.addressee;
  }
  return { subject, addressee };
}
