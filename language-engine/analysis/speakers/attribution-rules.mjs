// The rules of the stage "sure" (package M3-1, guide §4.4): who speaks a span of speech, read from its dialog tag and the directory of
// the characters. Pure functions, nothing is stored. Precision before recall: a reading that is not clear gives `unknown` with the rule
// that says why; there is no guess and no heuristic here (that is stage "heuristic", package M3-2).
//
// Sure is only:
//   - `tag-name`      the subject of the tag is one capitalised form (or a full name) that the directory knows as the name, an alias or
//                     a listed form of exactly ONE character, and that form is not a genitive;
//   - `tag-name-part` the same through a part of the title ("Berg" for "Anna Berg") that no other entry has;
//   - `tag-alias-phrase` the whole subject (a determiner and a noun: "der Schmied") is an alias the author wrote down AND the tag ends right
//                     behind it (punctuation, the end, a particle of the verb, or the person spoken to with "zu"): a word that follows
//                     a noun phrase can be an attribute that names another person ("der Hauptmann der Wache", "der Bruder von Paul");
//   - `chat-sender`   a line "Name: text" whose sender is a character of the directory (`readSender`, used by `chat-lines.mjs`);
//   - `tag-title`     "Herr/Frau/Fräulein X": X is unique AND the author gave the pronoun of the character AND it fits the title
//                     (Herr: er, Frau and Fräulein: sie). "Dr." and "Prof." say nothing about the gender: unique is enough.
// Never sure: a pronoun, a subject that is not read, two or more candidates, a form that can be a genitive (also the genitive of
// another name: the directory lookup without the subject filter shows every such candidate), a name that is not in the directory,
// a subject that names the person the tag speaks to, and two bare names behind the verb ("fragte Anna Paul": nominative and accusative of a
// name look alike, `tag-two-names`).

import { SPEECH_VERB_PAIRS } from '../clusters/speech-verbs.mjs';
import { DETERMINERS, words } from '../dialog-tags.mjs';
import { FUNCTION_WORD_CLASSES } from '../function-words.mjs';

/** @typedef {import('./character-directory.mjs').CharacterDirectory} CharacterDirectory */
/**
 * @typedef {Object} TagReading
 * @property {string|null} speakerId
 * @property {'sure'|'unknown'} stage
 * @property {string} rule
 * @property {string[]} [candidates] the world ids of an ambiguous name, ascending
 */

const TITLE = /^(herr|hr\.?|frau|fr\.?|fräulein|dr\.?|prof\.?|doktor|professor)\s+(\S.*)$/iu;
/** The pronoun a title with a gender implies; a title that is not here says nothing about the gender. */
const TITLE_PRONOUN = Object.freeze({ herr: 'er', hr: 'er', frau: 'sie', fr: 'sie', fräulein: 'sie' });

const sure = (speakerId, rule) => ({ speakerId, stage: 'sure', rule });
const unknown = (rule, candidates) => ({
  speakerId: null,
  stage: 'unknown',
  rule,
  ...(candidates ? { candidates } : {}),
});

/**
 * What a surface is in the directory. It is looked up WITHOUT the subject filter, so every candidate shows, also the one for which the
 * surface is the genitive of another name.
 * @returns {{state:'none'|'ambiguous'|'genitive'|'one', candidate?:object, ids?:string[]}}
 */
function lookupOne(directory, surface) {
  const { candidates } = directory.lookup(surface);
  if (candidates.length === 0) return { state: 'none' };
  if (candidates.length > 1) return { state: 'ambiguous', ids: candidates.map((candidate) => candidate.worldId) };
  const [candidate] = candidates;
  return candidate.inflection === 'genitive' ? { state: 'genitive', candidate } : { state: 'one', candidate };
}

/** The same with a title in front: `{ title, hit }` where the title is the lower case word without its full stop, or null. */
function lookupWithTitle(directory, surface) {
  const direct = lookupOne(directory, surface);
  if (direct.state !== 'none') return { title: null, hit: direct };
  const match = TITLE.exec(surface.trim());
  if (!match) return { title: null, hit: direct };
  return { title: match[1].toLowerCase().replace(/\.$/u, ''), hit: lookupOne(directory, match[2]) };
}

/** The title decides nothing about WHO, only whether the reading may stand: a gendered title needs the author's matching pronoun. */
function titleReading(title, worldId, pronouns, hit) {
  const wanted = TITLE_PRONOUN[title];
  if (wanted !== undefined) {
    const given = Object.hasOwn(pronouns, worldId) ? pronouns[worldId] : undefined;
    if (given === undefined || given === null) return unknown('title-unconfirmed');
    if (given !== wanted) return unknown('title-conflict');
  }
  return sure(worldId, hit.candidate.via === 'part' ? 'tag-title-part' : 'tag-title');
}

const WORD_AT = /^([\p{L}\p{M}][\p{L}\p{M}'’-]*)/u;
/** Particles that are no preposition and no article: behind a plain verb of saying they complete it ("fügte der Hauptmann hinzu"). */
const PLAIN_VERB_PARTICLES = new Set(['hinzu', 'fest', 'fort', 'hervor', 'dazwischen', 'weiter']);
/** Words that start an attribute or an apposition behind a noun phrase: determiners, prepositions, relative words. */
const ATTRIBUTE_STARTERS = new Set([
  ...DETERMINERS,
  ...words(FUNCTION_WORD_CLASSES.prepositions),
  ...words('dessen deren welcher welche welches wer wo'),
]);
const ZU_BEFORE_PERSON = /^[ \t]+zu[ \t]+$/iu;
/** An article, a possessive, a demonstrative or a quantifier in any case: the start of a noun phrase that can be an attribute (a genitive). */
const NOUN_PHRASE_START =
  /^(?:der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines|kein\p{L}*|(?:mein|dein|sein|ihr|unser|eu[er]r?)(?:e|en|em|er|es)?|dies\p{L}*|jen\p{L}*|welch\p{L}*|all\p{L}*|beid\p{L}*|einig\p{L}*|viel\p{L}*|manch\p{L}*|sämtlich\p{L}*|jed\p{L}*)$/u;
/**
 * Whether a lower case word behind a noun phrase can start an attribute that names ANOTHER person: an article, a possessive, a demonstrative,
 * a quantifier, a preposition or a relative word. An adverb, a conjunction or a verb cannot ("sagte der Hauptmann leise", "… und ging").
 */
const startsAttribute = (word) => NOUN_PHRASE_START.test(word) || ATTRIBUTE_STARTERS.has(word);

const NOMINATIVE_ARTICLE = /^(?:der|die|das)$/iu;
const WORDS_IN = /[\p{L}\p{M}'’-]+/gu;
/** An article or a possessive in a case that cannot be the subject of a name: accusative, dative, genitive. */
const OBJECT_FORM = /^(?:den|dem|des|einen|einem|eines|einer|(?:mein|dein|sein|ihr|unser|eu[er]r?)(?:en|em|er|es))$/u;
/**
 * A possessive right behind a subject, in any case, followed by a word of the same line ("der Anna ihr Mann", "der Paul sein Bruder",
 * "sagte Anna ihrem Mann"). The possessive dative of older and southern German makes the NOUN behind it the subject and the name its possessor.
 * Behind the possessive there has to be a word: "sagte Anna ihr:" is the personal pronoun "to her" and no possessive.
 */
const POSSESSIVE_BEHIND = /^[ \t]+(?:sein|ihr)(?:e|en|em|er|es)?[ \t]+\p{L}/iu;
/** The word right in front of an offset (lower case), `''` when there is none. */
const wordBefore = (text, at) =>
  /([\p{L}\p{M}'’-]+)[ \t]+$/u.exec(text.slice(Math.max(0, at - 20), at))?.[1].toLocaleLowerCase('de') ?? '';
/** Another noun phrase right behind the subject: an article (any case) and a capitalised word, or a capitalised word alone. */
const NEXT_PHRASE =
  /^[ \t]+(?:(?:der|die|das|den|dem|des|ein|eine|einen|einem|einer|seine|seiner|seinen|ihre|ihrer|ihren)[ \t]+)?\p{Lu}/u;

/**
 * A subject that is an article and a name of a character ("die Anna", "der alte Paul"): the HEAD of the noun phrase is the name, nothing
 * else. Sure only when the article is in the nominative, there is no capitalised word but the name (no noun, no second name), the name belongs
 * to exactly one character and is no genitive, and the article does not contradict the pronoun the author gave ("die" for "er"). An attribute
 * behind the name ("die Anna aus dem Dorf") does not change the head and is not looked at, except a bracket or a dash.
 */
function readArticleName(text, tag, subject, directory, pronouns) {
  const tokens = text.slice(subject.start, subject.end).match(WORDS_IN) ?? [];
  const name = tokens.at(-1);
  if (tokens.length < 2 || tokens.length > 4 || !NOMINATIVE_ARTICLE.test(tokens[0]) || !/^\p{Lu}/u.test(name))
    return unknown('tag-noun');
  if (tokens.slice(1, -1).some((token) => !/^\p{Ll}/u.test(token))) return unknown('tag-noun');
  const hit = lookupOne(directory, name);
  if (hit.state === 'none') return unknown('tag-noun');
  if (hit.state === 'ambiguous') return unknown('tag-ambiguous-name', hit.ids);
  if (hit.state === 'genitive') return unknown('tag-genitive-form');
  const worldId = hit.candidate.worldId;
  const given = Object.hasOwn(pronouns, worldId) ? pronouns[worldId] : undefined;
  if ((given === 'er' && /^die$/iu.test(tokens[0])) || (given === 'sie' && /^der$/iu.test(tokens[0])))
    return unknown('tag-article-conflict');
  if (/^[ \t]*[(–—/-]/u.test(text.slice(subject.end, subject.end + 8))) return unknown('tag-noun');
  // A word that the author listed as an alias or a form (not the name or a part of it) can be a role ("die Wirtin"): then, like any alias
  // phrase, an attribute behind it can name another person, so the tag has to end behind it.
  if (hit.candidate.via !== 'name' && hit.candidate.via !== 'part' && !tagEndsAfter(text, tag, subject))
    return unknown('tag-noun');
  return sure(worldId, 'tag-article-name');
}

/**
 * Whether another noun phrase follows the subject right away ("fragte die Anna den Paul", "sagte die Anna dem Wirt", "rief der Anna der Wirt zu"):
 * then the reader may have taken the person spoken to for the subject (nominative and accusative of an article and a name look alike), so
 * nobody is sure. The person spoken to behind "zu" or as a pronoun does not stand right behind the subject and is no obstacle.
 */
function followedByPhrase(text, subject) {
  return NEXT_PHRASE.test(text.slice(subject.end, subject.end + 40));
}

/**
 * Whether the tag ends right behind a subject that is a noun phrase: the end of the text, a sentence mark, a comma that is followed by the
 * next quotation, a particle of the verb ("fügte der Hauptmann hinzu") or the person spoken to ("sagte der Hauptmann zu Paul", read as such
 * by the reader). Anything else can be an attribute that names ANOTHER person than the alias ("der Hauptmann der Wache", "der Bruder von
 * Paul", "die Wirtin des Nachbarn"), also behind a mark: a bracket or a dash ("der Hauptmann (der von Brest)", "der Hauptmann – der von
 * Brest –"), a comma and an apposition ("der Hauptmann, der Bruder von Paul,"), a line break and a continuation in lower case. So the
 * subject is not read.
 */
function tagEndsAfter(text, tag, subject, start = subject.end) {
  const rest = text.slice(start, start + 60);
  let at = 0;
  while (at < rest.length && (rest[at] === ' ' || rest[at] === '\t')) at++;
  if (at >= rest.length) return true;
  // The verb of a tag in the perfect stands behind its subject ("hat der Hauptmann gesagt"): it belongs to the tag, the tag ends behind it.
  if (start === subject.end && start + at === tag.verb.start) return tagEndsAfter(text, tag, subject, tag.verb.end);
  const mark = rest[at];
  const wordFrom = (from) => WORD_AT.exec(rest.slice(from))?.[1].toLocaleLowerCase('de');
  if ('.!?…;:'.includes(mark)) return true;
  if (mark === ',') {
    let from = at + 1;
    while (from < rest.length && (rest[from] === ' ' || rest[from] === '\t')) from++;
    const word = wordFrom(from);
    return word === undefined || !ATTRIBUTE_STARTERS.has(word);
  }
  if (mark === '\n' || mark === '\r') {
    // A new paragraph ends the tag; a continuation in lower case or in brackets does not ("der Hauptmann\nder von Brest").
    let from = at;
    while (from < rest.length && /\s/u.test(rest[from])) from++;
    return from >= rest.length || !/[\p{Ll}([]/u.test(rest[from]);
  }
  if ('([–—-/'.includes(mark)) return false;
  const word = wordFrom(at);
  if (word === undefined) return true;
  // A capitalised word behind the phrase is a genitive, an apposition or a name ("der Hauptmann Berg", "der Hauptmann Pauls").
  if (/^\p{Lu}/u.test(rest.slice(at))) return false;
  const verb = text.slice(tag.verb.start, tag.verb.end).toLocaleLowerCase('de');
  if (PLAIN_VERB_PARTICLES.has(word) || SPEECH_VERB_PAIRS.get(verb)?.has(word)) return true;
  if (word === 'zu' && tag.addressee !== null && ZU_BEFORE_PERSON.test(text.slice(subject.end, tag.addressee.start)))
    return true;
  // Any other lower case word that cannot start an attribute (an adverb, a conjunction, a verb): "der Hauptmann leise".
  return !startsAttribute(word);
}

/**
 * The speaker of a chat or script line "Name: text" (package M3-1, `chat-lines.mjs`): sure when the sender is a name, alias or listed form
 * of exactly one character. `null` when the sender is no character of the directory (no contribution at all).
 * @param {string} text the scene text
 * @param {{start:number, end:number}} sender the range of the sender in front of the colon
 * @param {{directory:CharacterDirectory}} context
 * @returns {TagReading|null}
 */
export function readSender(text, sender, { directory }) {
  const hit = lookupOne(directory, text.slice(sender.start, sender.end));
  if (hit.state === 'one') return sure(hit.candidate.worldId, 'chat-sender');
  if (hit.state === 'ambiguous') return unknown('chat-sender-ambiguous', hit.ids);
  return null;
}

/**
 * The speaker of a tag.
 * @param {string} text the scene text
 * @param {{subject:{start:number,end:number,kind:string}|null, addressee:{start:number,end:number}|null}} tag a tag of `findDialogTags`
 * @param {{directory:CharacterDirectory, pronouns:Record<string,string|null>}} context
 * @returns {TagReading}
 */
export function readTag(text, tag, { directory, pronouns }) {
  const { subject, addressee } = tag;
  if (subject === null) return unknown('tag-no-subject');
  if (subject.kind === 'pronoun') return unknown('tag-pronoun');
  if (subject.kind === 'other') return unknown('tag-other');
  const surface = text.slice(subject.start, subject.end);
  // The reader takes a lower case word in front of a capitalised word for a word of manner ("sagte leise Anna"). An article or a possessive
  // in the accusative, dative or genitive is no such word: it marks an OBJECT ("fragte den Paul die Anna": Anna asks Paul).
  if (subject.kind === 'name' && OBJECT_FORM.test(wordBefore(text, subject.start)))
    return unknown('tag-object-article');
  // A possessive right behind a name or an article and a name ("sagte der Anna ihr Mann"): the subject may be the possessed noun. An alias
  // phrase is stopped by the same word through its own rule (it starts an attribute).
  const possessiveBehind = POSSESSIVE_BEHIND.test(text.slice(subject.end, subject.end + 40));
  if (subject.kind === 'name' && possessiveBehind) return unknown('tag-possessive-follows');
  let reading;
  // Two bare names behind the verb ("fragte Anna Paul", "rief Anna Paul zu"): nominative and accusative of a name look alike, so the text
  // does not say which of the two speaks. A subject in front of the verb ("Anna fragte Paul:") is clear.
  if (
    subject.kind === 'name' &&
    addressee &&
    /^[ \t]*$/u.test(text.slice(subject.end, addressee.start)) &&
    /^\p{Lu}/u.test(text.slice(addressee.start, addressee.end))
  )
    return unknown('tag-two-names');
  if (subject.kind === 'noun') {
    const hit = lookupOne(directory, surface);
    if (hit.state === 'one') {
      reading = tagEndsAfter(text, tag, subject)
        ? sure(hit.candidate.worldId, 'tag-alias-phrase')
        : unknown('tag-noun');
    } else {
      // An article and a name ("die Anna"): the head of the noun phrase is the name.
      reading = possessiveBehind
        ? unknown('tag-possessive-follows')
        : readArticleName(text, tag, subject, directory, pronouns);
      if (reading.stage === 'sure' && followedByPhrase(text, subject)) return unknown('tag-two-names');
    }
  } else {
    const { title, hit } = lookupWithTitle(directory, surface);
    if (hit.state === 'none') return unknown('tag-unlisted-name');
    if (hit.state === 'ambiguous') return unknown('tag-ambiguous-name', hit.ids);
    if (hit.state === 'genitive') return unknown('tag-genitive-form');
    const worldId = hit.candidate.worldId;
    reading =
      title === null
        ? sure(worldId, hit.candidate.via === 'part' ? 'tag-name-part' : 'tag-name')
        : titleReading(title, worldId, pronouns, hit);
  }
  // The person spoken to is never the speaker: a subject that names the same character as the addressee is not read.
  if (reading.stage === 'sure' && addressee) {
    const other = lookupWithTitle(directory, text.slice(addressee.start, addressee.end)).hit;
    if (other.state === 'one' && other.candidate.worldId === reading.speakerId)
      return unknown('tag-subject-is-addressee');
  }
  return reading;
}
