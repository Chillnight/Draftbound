// W8 M3-7 narrator-person markers: grammatical classes, speech and thought tags, and governed descriptions.
// Word forms use NFC and lower case for comparison. Capitalization and source offsets come from the original index.
import { GESTURE_PARTS } from '../clusters/gesture-lexicon.mjs';
import { SPEECH_VERB_FORMS } from '../clusters/speech-verbs.mjs';
import { PREPOSITIONS as TAG_PREPOSITIONS } from '../dialog-tag-clause.mjs';
import { CAPITALIZED, SENTENCE_INITIAL } from '../contracts.mjs';
import { THOUGHT_VERB_FORMS } from './person-thought-verbs.mjs';

/** First person singular pronouns. The possessive forms count only before a capitalised word (see `isFirstPerson`). */
const FIRST_SINGULAR = new Set(['ich', 'mich', 'mir']);
const FIRST_POSSESSIVE = new Set(['mein', 'meine', 'meinen', 'meinem', 'meiner', 'meines']);
/** First person plural: a narration by a group; such a sentence is never a first person singular sentence. */
const FIRST_PLURAL = new Set(['wir', 'uns', 'unser', 'unsere', 'unseren', 'unserem', 'unserer', 'unseres']);
/** Third person pronouns that name a person (not `es`, not `ihr`, which are also dative and polite forms). */
const THIRD = new Set(['er', 'sie', 'ihn', 'ihm', 'seine', 'seinen', 'seinem', 'seiner', 'seines']);
/** Second person forms: a narrator who addresses somebody (the reader). `Sie` and `Ihnen` are read by position. */
const SECOND = new Set([
  'du',
  'dich',
  'dir',
  'dein',
  'deine',
  'deinen',
  'deinem',
  'deiner',
  'deines',
  'euch',
  'euer',
  'eure',
  'euren',
  'eurem',
  'eurer',
  'eures',
]);
const POLITE_FORMS = new Set(['sie', 'ihnen']);
/** The generalising pronoun: a sentence with `man` states something general. */
const GENERAL = new Set(['man']);

/** Adverbs of the present time: they put a sentence into the moment of speaking or thinking (free speech, a thought). */
const PRESENT_ADVERBS = new Set(['jetzt', 'heute', 'hier', 'nun', 'heutzutage', 'derzeit', 'momentan']);
/** Discourse particles, typical for thoughts and speech and not for narration. */
const PARTICLES = new Set(['ja', 'doch', 'wohl', 'eben', 'halt', 'also', 'eigentlich', 'bloß']);

/** Finite auxiliary and modal verb forms that are unambiguous present tense, and the same for the preterite. */
const PRESENT_AUXILIARIES = new Set([
  'bin',
  'ist',
  'sind',
  'habe',
  'hat',
  'haben',
  'werde',
  'wird',
  'muss',
  'kann',
  'will',
  'soll',
  'darf',
  'mag',
  'weiß',
  'möchte',
]);
const PRETERITE_AUXILIARIES = new Set([
  'war',
  'waren',
  'hatte',
  'hatten',
  'wurde',
  'wurden',
  'musste',
  'mussten',
  'konnte',
  'konnten',
  'wollte',
  'wollten',
  'durfte',
  'durften',
  'wusste',
  'wussten',
]);

const TAG_VERBS = new Set([...SPEECH_VERB_FORMS, ...THOUGHT_VERB_FORMS]);

/**
 * Words that stand in front of a noun (articles, possessives, demonstratives, quantifiers, contracted prepositions): a
 * capitalised word behind one of them is a noun, a capitalised word without one may be a name.
 */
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
  'dieses',
  'diesen',
  'diesem',
  'jener',
  'jene',
  'jenes',
  'jenen',
  'jenem',
  'jede',
  'jeder',
  'jedes',
  'jeden',
  'jedem',
  'alle',
  'allen',
  'aller',
  'alles',
  'viele',
  'vielen',
  'vieler',
  'einige',
  'einigen',
  'manche',
  'manchen',
  'mancher',
  'welche',
  'welcher',
  'welches',
  'welchen',
  'zum',
  'zur',
  'im',
  'am',
  'vom',
  'beim',
  'ins',
  'ans',
  'aufs',
  'ums',
  'durchs',
  'fürs',
  'etwas',
  'nichts',
  'mehr',
  'wenig',
  'genug',
]);
/**
 * Prepositions (closed class). A preposition directly in front of a capitalised word without a determiner makes an
 * adverbial phrase ("nach Hause", "in Eile", "mit Absicht", "aus Angst", "bei Nacht"): the word is a noun of the phrase and
 * no reference to a figure, unless the word also begins a sentence elsewhere in the scene (a name used as a subject).
 */
const PREPOSITIONS = new Set([
  'an', 'auf', 'hinter', 'in', 'neben', 'über', 'unter', 'vor', 'zwischen',
  'aus', 'bei', 'mit', 'nach', 'seit', 'von', 'zu', 'außer', 'gegenüber',
  'bis', 'durch', 'für', 'gegen', 'ohne', 'um', 'trotz', 'wegen', 'statt', 'anstatt',
]);
/** Third person pronouns for the observer test: the person pronouns and the possessive and dative forms of `sie`. */
const OBSERVED = new Set([...THIRD, 'ihr', 'ihre', 'ihren', 'ihrem', 'ihrer', 'ihres', 'ihnen']);

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const BLANK = /^[^\S\r\n]*$/u;

/** A word of the token index, read from the scene text. */
export const formAt = (text, index, i) => text.slice(index.start[i], index.end[i]).normalize('NFC').toLowerCase();
const isCapitalized = (index, i) => (index.flags[i] & CAPITALIZED) !== 0;
const isSentenceInitial = (index, i) => (index.flags[i] & SENTENCE_INITIAL) !== 0;

/** The nearest character before `position` that is no blank on the same line ('' at the start of the text or line). */
function charBefore(text, position) {
  let k = position - 1;
  while (k >= 0 && BLANK.test(text[k])) k--;
  return k >= 0 ? text[k] : '';
}

/**
 * Whether a capitalised pronoun stands where a pronoun can stand: at the start of a sentence or after a mark (colon,
 * dash, bracket), not after a letter (`das Ich`, `Sie` as a polite form in the middle of a clause is read separately).
 */
function pronounPosition(text, index, i) {
  if (!isCapitalized(index, i)) return true;
  return isSentenceInitial(index, i) || !LETTER_OR_DIGIT.test(charBefore(text, index.start[i]));
}

/** Word i is a first person singular form: ich, mich, mir, or mein- before a capitalised word. */
export function isFirstSingular(text, index, i, limit) {
  const form = formAt(text, index, i);
  if (FIRST_SINGULAR.has(form)) return pronounPosition(text, index, i);
  if (!FIRST_POSSESSIVE.has(form) || i + 1 >= limit) return false;
  const next = i + 1;
  return isCapitalized(index, next) && BLANK.test(text.slice(index.end[i], index.start[next]));
}

/** Word i is a first person plural form. */
export const isFirstPlural = (text, index, i) => FIRST_PLURAL.has(formAt(text, index, i));

/** Word i is a third person pronoun that names a person (`Sie` in the middle of a clause is the polite form). */
export function isThirdPerson(text, index, i) {
  return THIRD.has(formAt(text, index, i)) && pronounPosition(text, index, i);
}

/** Word i addresses somebody: du-forms, euch-forms, `Sie` and `Ihnen` in the middle of a clause, or `Leser`. */
export function isAddress(text, index, i) {
  const form = formAt(text, index, i);
  if (SECOND.has(form) || form.startsWith('leser')) return true;
  return POLITE_FORMS.has(form) && isCapitalized(index, i) && !isSentenceInitial(index, i);
}

export const isGeneralMan = (text, index, i) => GENERAL.has(formAt(text, index, i));
export const isPresentAdverbOrParticle = (text, index, i) => {
  const form = formAt(text, index, i);
  return PRESENT_ADVERBS.has(form) || PARTICLES.has(form);
};
export const isPresentAuxiliary = (text, index, i) => PRESENT_AUXILIARIES.has(formAt(text, index, i));
export const isPreteriteAuxiliary = (text, index, i) => PRETERITE_AUXILIARIES.has(formAt(text, index, i));

/** Words a and b (b = a + 1) are only separated by blanks: no comma, colon or quotation mark between them. */
const joined = (text, index, a, b) => BLANK.test(text.slice(index.end[a], index.start[b]));

// A fronted location or other prepositional complement can end immediately before the verb.
function hasPrepositionalGovernor(text, index, head, from) {
  for (let i = head - 1; i >= Math.max(from, head - 4); i--) {
    if (!joined(text, index, i, i + 1)) return false;
    const form = formAt(text, index, i);
    if (TAG_PREPOSITIONS.has(form) || PREPOSITIONS.has(form)) return true;
    if (isCapitalized(index, i) || !(DETERMINERS.has(form) || INFLECTED_MODIFIER.test(form))) return false;
  }
  return false;
}

/**
 * Word i is a verb of saying or thinking whose subject is somebody else than the narrator: next to it stands `er`, `sie`,
 * `sich` or a capitalised word (a name or a noun), and no `ich` or `wir`. `thoughtOnly` leaves the verbs of saying out.
 * @param {number} from first word of the sentence
 * @param {number} to word after the last word of the sentence
 */
export function isTagWithOtherSubject(text, index, i, from, to, thoughtOnly = false) {
  const form = formAt(text, index, i);
  if (!(thoughtOnly ? THOUGHT_VERB_FORMS : TAG_VERBS).has(form)) return false;
  const before = i > from && joined(text, index, i - 1, i) ? i - 1 : -1;
  const after = i + 1 < to && joined(text, index, i, i + 1) ? i + 1 : -1;
  for (const k of [before, after]) {
    if (k < 0) continue;
    const near = formAt(text, index, k);
    if (near === 'ich' || near === 'wir') return false;
  }
  if (after >= 0) {
    const near = formAt(text, index, after);
    if (near === 'er' || near === 'sie' || near === 'sich') return true;
    if (isCapitalized(index, after) && !isSentenceInitial(index, after)) return true;
  }
  if (before >= 0) {
    const near = formAt(text, index, before);
    if (near === 'er' || near === 'sie') return true;
    if (isCapitalized(index, before) && near !== 'ich' && !hasPrepositionalGovernor(text, index, before, from)) return true;
  }
  return false;
}

/** Word i is a verb of saying (not of thinking): with `sich` in the sentence it reads as a thought ("fragte sich"). */
export const isSpeechVerb = (text, index, i) => SPEECH_VERB_FORMS.has(formAt(text, index, i));
export const isReflexive = (text, index, i) => formAt(text, index, i) === 'sich';

// A strong adjective alone cannot distinguish "mit treuer Freundin" from a description.
// Require independent evidence in the head as well: productive quality/process nominalizations
// or time-unit heads (including compounds). Each profile gives strong dative/accusative endings.
const FEMININE_DESCRIPTION = /(?:samkeit|barkeit|losigkeit|fähigkeit|stunde|minute|sekunde|zeit)$/u;
const PLURAL_TIME_UNIT = /(?:stunden|minuten|sekunden|zeiten)$/u;
const NEUTER_PROCESS = /^\p{L}{2,}ieren$/u;
const DATIVE_GOVERNORS = new Set(['aus', 'bei', 'mit', 'nach', 'seit', 'von', 'zu']);
const ACCUSATIVE_GOVERNORS = new Set(['durch', 'für', 'gegen', 'ohne', 'um']);
const TWO_WAY_GOVERNORS = new Set(['an', 'auf', 'hinter', 'in', 'neben', 'über', 'unter', 'vor', 'zwischen']);
const ADJECTIVE_GAP = /^[^\S\r\n]+$/u;
const BETWEEN_MODIFIERS = /^(?:[^\S\r\n]+|[^\S\r\n]*,[^\S\r\n]*)$/u;
const ACTIVE_PARTICIPLE_PLURAL = /(?:en|[lr]n)den$/u;
const INFLECTED_MODIFIER = /^\p{Ll}{2,}(em|en|er|es|e)$/u;

// Accept an instrumental body part only in an overt dative plural attested by the gesture inventory.
// Its entries contain both spelling variants and lemmas, so only a singular/plural inflection pair qualifies.
function instrumentalBodyParts() {
  const parts = new Map();
  const withoutUmlaut = (word) => word.normalize('NFD').replaceAll('\u0308', '');
  for (const [part, spellings] of Object.entries(GESTURE_PARTS)) {
    if (part === 'arm') continue; // "mit verletzten Armen" may also describe injured poor people.
    for (const plural of spellings) {
      let dative;
      if (plural.endsWith('n') && spellings.some((base) => plural === base + 'n' || plural === base + 'en')) {
        dative = plural;
      } else if (plural.endsWith('e') && spellings.some((base) => withoutUmlaut(plural) === withoutUmlaut(base) + 'e')) {
        dative = plural + 'n';
      }
      if (dative) {
        parts.set(dative, part);
        parts.set(dative.replaceAll('ß', 'ss'), part);
      }
    }
  }
  return parts;
}
const INSTRUMENTAL_BODY_PARTS = instrumentalBodyParts();

const OBJECT_ARTICLES = new Set(['den', 'die', 'das', 'einen', 'eine', 'ein']);
function hasNearbyObject(text, index, from, to, governor, head) {
  for (let article = Math.max(from, governor - 6); article < Math.min(to - 1, head + 7); article++) {
    const noun = article + 1;
    if (article <= head && noun >= governor) continue;
    if (!isCapitalized(index, noun) || !OBJECT_ARTICLES.has(formAt(text, index, article))) continue;
    if (article > from && PREPOSITIONS.has(formAt(text, index, article - 1))) continue;
    if (!joined(text, index, article, noun)) continue;
    const between = article < governor
      ? text.slice(index.end[noun], index.start[governor])
      : text.slice(index.end[head], index.start[article]);
    if (!/[,;:.!?…–—\r\n]/u.test(between)) return true;
  }
  return false;
}

function descriptiveHeadEndings(form) {
  if (FEMININE_DESCRIPTION.test(form)) return ['er', 'e'];
  if (PLURAL_TIME_UNIT.test(form)) return ['en', 'e'];
  if (NEUTER_PROCESS.test(form)) return ['em', 'es'];
  return null;
}

/** A bare governed noun phrase with one or two parallel strong adjectives, within this sentence. */
function hasDescriptiveModifier(text, index, i, from, to, form) {
  if (i - 2 < from) return false;
  const endings = descriptiveHeadEndings(form);
  const bodyPart = INSTRUMENTAL_BODY_PARTS.get(form);
  if (!endings && !bodyPart) return false;
  const gap = (left, right) => text.slice(index.end[left], index.start[right]);
  if (!ADJECTIVE_GAP.test(gap(i - 1, i))) return false;
  let ending;
  let activeParticiple = false;
  for (let modifier = i - 1; modifier >= Math.max(from + 1, i - 2); modifier--) {
    if (isCapitalized(index, modifier)) return false;
    const word = formAt(text, index, modifier);
    // An active participle may denote the people acting (such as hands that help).
    if (bodyPart && ACTIVE_PARTICIPLE_PLURAL.test(word)) activeParticiple = true;
    const nextEnding = INFLECTED_MODIFIER.exec(word)?.[1];
    if (!nextEnding || (ending && ending !== nextEnding) || DETERMINERS.has(word) || PREPOSITIONS.has(word)) return false;
    ending = nextEnding;
    const governor = formAt(text, index, modifier - 1);
    const separator = gap(modifier - 1, modifier);
    if (PREPOSITIONS.has(governor)) {
      if (!ADJECTIVE_GAP.test(separator)) return false;
      if (bodyPart) {
        // With only subject and verb outside the phrase, mit may introduce the verb's argument.
        const outsidePhrase = (modifier - 1 - from) + (to - i - 1);
        if (governor !== 'mit' || ending !== 'en' || outsidePhrase <= 2) return false;
        // Hands can stand for helpers even with a separate object (people carrying a load).
        return !activeParticiple || (bodyPart !== 'hand' && hasNearbyObject(text, index, from, to, modifier - 1, i));
      }
      const twoWay = TWO_WAY_GOVERNORS.has(governor);
      return (ending === endings[0] && (twoWay || DATIVE_GOVERNORS.has(governor))) ||
        (ending === endings[1] && (twoWay || ACCUSATIVE_GOVERNORS.has(governor)));
    }
    if (!BETWEEN_MODIFIERS.test(separator)) return false;
  }
  return false;
}

/**
 * Classify potential witnesses separately from bare prepositional nouns. A bare noun can be an
 * unintroduced name. If another phrase in the sentence needs the descriptive exception, keep
 * this uncertainty available to the observer decision.
 */
export function figureReferenceKind(text, index, i, from, initialForms = new Set(), to = index.count) {
  const form = formAt(text, index, i);
  if (OBSERVED.has(form)) return pronounPosition(text, index, i) ? 'figure' : 'none';
  if (!isCapitalized(index, i) || isSentenceInitial(index, i) || i === from) return 'none';
  if (form === 'ich' || form === 'sie' || form === 'ihnen') return 'none';
  if (!initialForms.has(form)) {
    if (PREPOSITIONS.has(formAt(text, index, i - 1))) return 'bare-preposition';
    if (hasDescriptiveModifier(text, index, i, from, to, form)) return 'description';
  }
  for (let back = 1; back <= 2 && i - back >= from; back++) {
    if (DETERMINERS.has(formAt(text, index, i - back))) return 'none';
  }
  return 'figure';
}

/** Whether this word independently counts as a possible witness. */
export const isFigureReference = (text, index, i, from, initialForms) =>
  figureReferenceKind(text, index, i, from, initialForms, index.sentenceStarts?.find((start) => start > i) ?? index.count) === 'figure';
