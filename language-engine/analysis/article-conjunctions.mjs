// Conservative German word-list rule. Ambiguous forms stay visible without positive evidence.
// The rule reads native token boundaries and spelling only, independently of optional lemma data.
import { FUNCTION_WORD_CLASSES } from './function-words.mjs';
import { FLAG } from './token-index.mjs';

export const ARTICLE_CONJUNCTION_VERSION = 'article-conjunction-de-2';
export const ARTICLE = 4;
export const CONNECTOR = 8;
export const CLAUSE_CONNECTOR = 16;
const articles = new Set(FUNCTION_WORD_CLASSES.articles.split(' '));
const connectors = new Set('und oder sondern sowie weil wenn dass daß obwohl bevor nachdem falls indem sodass ob'.split(' '));
const quotedPairs = { '„': '“”"', '“': '”"', '»': '«', '«': '»', '›': '‹', '‹': '›', '‚': '‘', '"': '"', "'": "'" };
const personalSubjects = new Set('ich du er sie es wir ihr man'.split(' '));
// A finite positive list deliberately avoids treating an arbitrary noun or adjective as a finite verb.
const finitePredicates = new Set(('bin bist ist sind seid war warst waren wart wäre wären sei seien ' +
  'habe hast hat haben hatte hatten werde wirst wird werden wurde wurden kann kannst können konnte konnten ' +
  'muss müssen will wollen soll sollen kam kamen ging gingen kommt komme kommen geht gehe gehen ' +
  'sagt sage sagen sagte sagten sah sahen sieht sehe sehen blieb bleibt bleiben weiß wusste stand standest').split(' '));
const pronouns = new Set((FUNCTION_WORD_CLASSES.personalPronouns + ' ' + FUNCTION_WORD_CLASSES.demonstratives +
  ' ' + FUNCTION_WORD_CLASSES.possessivePronouns + ' ' + FUNCTION_WORD_CLASSES.relativeAndInterrogative).split(' '));
export const EXCLUSION_MASK = 31;
const PRONOUN = 32, ADJECTIVE = 64, SUBJECT = 128, FINITE = 256;
// Surface endings alone cannot distinguish "das erzählte Anna" from an attributive adjective.
// Only positive adjective stems license a look-ahead past a lower-case token.
const adjectiveForms = new Set(('alt älter jung jünger klein groß gross grösser größer gut neu schön hell dunkl ' +
  'lang kurz breit schmal hoch hoh tief schwer leicht stark schwach warm kalt kühl heiß heiss ' +
  'rot blau grün gelb weiß weiss schwarz grau braun golden silbern bunt blass müd ruhig leis laut ' +
  'winzig riesig schnell langsam klar nah fern fremd still offen sauber nass trocken weich hart').split(' ')
  .flatMap((stem) => ['e', 'en', 'er', 'em', 'es'].map((ending) => stem + ending)));

/** Lower-case contextual evidence is calculated once per interned form, even in a very long book. */
export function articleContextBits(form) {
  let bits = pronouns.has(form) ? PRONOUN : 0;
  if (personalSubjects.has(form)) bits |= SUBJECT;
  if (finitePredicates.has(form)) bits |= FINITE;
  if (adjectiveForms.has(form)) bits |= ADJECTIVE;
  return bits;
}

export function articleConjunctionBit(form) {
  if (articles.has(form)) return ARTICLE;
  if (connectors.has(form)) return CONNECTOR;
  return form === 'aber' || form === 'denn' ? CLAUSE_CONNECTOR : 0;
}

function decide(view, i, kind, evidence) {
  const { text, index } = view;
  const { start, end, flags, sentence, count } = index;
  const initial = (flags[i] & FLAG.SENTENCE_INITIAL) !== 0;
  if ((flags[i] & FLAG.CAPITALIZED) && !initial) return false;
  if (quotedPairs[text[start[i] - 1]]?.includes(text[end[i]])) return false;
  if (kind === CONNECTOR) return true;
  const connected = (at) => at < count && sentence[at] === sentence[i] && !(flags[at] & FLAG.BREAK_BEFORE);
  const commaBefore = i > 0 && (flags[i] & FLAG.BREAK_BEFORE) && /^,[\t \p{Zs}]*$/u.test(text.slice(end[i - 1], start[i]));
  if (kind === CLAUSE_CONNECTOR) {
    return commaBefore && sentence[i - 1] === sentence[i] && connected(i + 1) && connected(i + 2) &&
      (evidence[index.formId[i + 1]] & SUBJECT) && (evidence[index.formId[i + 2]] & FINITE);
  }
  // A relative pronoun introducing a clause can sit immediately before a capitalised subject.
  if (commaBefore && !initial) return false;
  for (let at = i + 1; at <= i + 3 && connected(at); at++) {
    const bits = evidence[index.formId[at]];
    if (flags[at] & FLAG.CAPITALIZED) return !(bits & PRONOUN);
    if (!(bits & ADJECTIVE)) break;
  }
  return false;
}

// Immutable token indexes own their decisions weakly. Two bits per token fit classification for every
// candidate. The same decision serves spelling, count, peak and places in every request on this index.
const decisions = new WeakMap();
export function excludeArticleConjunction(view, at, kind, evidence) {
  let packed = decisions.get(view.index);
  if (!packed) {
    packed = new Uint8Array(Math.ceil(view.index.count / 4));
    decisions.set(view.index, packed);
  }
  const slot = at >>> 2;
  const shift = (at & 3) * 2;
  const stored = (packed[slot] >>> shift) & 3;
  if (stored) return stored === 2;
  const excluded = decide(view, at, kind, evidence);
  packed[slot] |= (excluded ? 2 : 1) << shift;
  return excluded;
}
