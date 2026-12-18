// Unquoted first-person speech or thought followed by a nominal reporting clause.
// The shared dialogue reader parses the subject. In unmarked narration a comma may
// also coordinate two verbs with the same narrator and a direct or indirect object.
import { CONJUNCTIONS } from '../dialog-tag-clause.mjs';
import { FUNCTION_WORD_CLASSES } from '../function-words.mjs';
import { readSubjectAfter, tokensIn } from '../dialog-tag-subjects.mjs';
import { formsOfStem } from './person-thought-verbs.mjs';
import { formAt } from './person-markers.mjs';

// Singular preterite can also continue the narrator's actions with the same
// implicit "ich". In particular, a bare person may be the object of "fragte",
// "rief" or "erkannte". These verb frames distinguish those readings.
const REPORTING = new Map();
function addPredicate(past, plural, present, frame) {
  REPORTING.set(past, { number: 'singular', narratorForm: true, frame });
  REPORTING.set(plural, { number: 'plural', narratorForm: false, frame });
  REPORTING.set(present, { number: 'singular', narratorForm: false, frame });
}
addPredicate('dachte', 'dachten', 'denkt', 'thought');
addPredicate('rief', 'riefen', 'ruft', 'person-object');
for (const [frame, stems] of [
  ['utterance', ['sag', 'flüster', 'wisper', 'murmel', 'erwider', 'erzähl', 'bericht', 'überleg']],
  ['dative', ['antwort', 'entgegne']],
  ['thought', ['grübel', 'hoff', 'seufz']],
  ['person-object', ['frag', 'mein', 'bemerk', 'warn']],
]) {
  for (const stem of stems) addPredicate(...formsOfStem(stem), frame);
}
addPredicate('erkannte', 'erkannten', 'erkennt', 'person-object');

// Keep this lexical evidence narrow: a sentence-initial proper name can otherwise be a fronted object.
const FEMININE_INTRANSITIVE = new Set(formsOfStem('hust'));

const COMMA = /^[^\S\r\n]*,[^\S\r\n]*$/u;
const RELATIVE_OPENERS = new Set(FUNCTION_WORD_CLASSES.relativeAndInterrogative.split(' '));
const SUBORDINATORS = new Set(
  'bevor bis da ehe falls indem indes indessen nachdem ob obgleich obschon obwohl obzwar seit seitdem sobald sodass sofern solange soweit sooft während währenddessen weil wenn wenngleich zumal'.split(
    ' '
  )
);
// Coordinating conjunctions may introduce another complete assertion. A
// subordinator or relative word immediately before the subject makes the
// first-person clause dependent on the predicate after the comma.
const COORDINATORS = new Set(['und', 'oder', 'aber', 'denn', 'sondern']);
const FOCUS_PARTICLES = new Set([
  'auch',
  'ausgerechnet',
  'eben',
  'eigentlich',
  'genau',
  'gerade',
  'noch',
  'nur',
  'selbst',
  'sogar',
]);
const SPACE = /^[^\S\r\n]+$/u;
const MANNER = new Set(['leise', 'lautlos', 'langsam', 'zögernd', 'flüsternd', 'trocken']);
const ARTICLES = new Set(['der', 'die', 'das', 'ein', 'eine']);
const TEMPORAL_HEAD = /(?:zeit|weile|nacht|stunde|minute|sekunde|tag|monat|jahr)$/u;
const CAUSAL_QUESTION_WORDS = new Set(['warum', 'weshalb', 'wieso', 'weswegen']);
const QUESTION_VERBS = new Set(formsOfStem('frag'));
const WANT_FORMS = new Set(['will', 'willst', 'wollen', 'wollt', 'wollte', 'wolltest', 'wollten', 'wolltet']);
const NEGATIVE_QUESTION_CONTEXT =
  /^(?:nicht|nie|niemals|keineswegs|niemand(?:em|en)?|kein(?:e|er|es|em|en)?|weder|ohne|sich)$/u;
const DIRECT_QUESTION_OPENERS = new Set(['und', 'aber', 'also', 'doch', 'denn']);

// Positive gender and animacy evidence for the *ambiguous* preterite only.
// A feminine person after "sagte" would need a dative article to be the
// addressee. Masculine agent forms with -er also have feminine homographs.
const FEMININE_ACTOR = /(?:\p{L}{2,}in|frau|mutter|tochter|schwester|tante|oma|dame)$/u;
const MASCULINE_ACTOR =
  /(?:\p{L}{2,}(?:er|ist|ant|ent|ling|eur|ör|ig)|mann|vater|sohn|bruder|onkel|opa|freund|gast|wirt|knecht)$/u;
const FEMININE_ER_HEAD =
  /(?:mutter|tochter|schwester|leiter|feder|mauer|dauer|feier|steuer|kammer|nummer|folter|trauer)$/u;
const NEUTER_ACTOR = /(?:kind|mädchen)$/u;
const PARTICIPANT =
  /(?:reisend|wandernd|wartend|suchend|helfend|begleitend|studierend|anwesend|vorsitzend|vorsprechend|zuhörend|zuschauend)$/u;
const participle = (head, ending) => head.endsWith(ending) && PARTICIPANT.test(head.slice(0, -ending.length));

function subjectEnding(article, head, modifier, predicate, knownReporters) {
  if (!ARTICLES.has(article)) return null;
  if (predicate.number === 'plural') {
    return article === 'die' && !FEMININE_ACTOR.test(head) && /(?:e|en|er|el|s|n)$/u.test(head) ? 'en' : null;
  }
  // Masculine singular adjective agreement proves nominative regardless of the
  // noun or the verb's potential object: der alte / ein alter.
  if (article === 'der' && modifier?.endsWith('e')) return 'e';
  if (article === 'ein' && modifier?.endsWith('er')) return 'er';
  // A distinct third-person verb cannot be an additional predicate of "ich".
  if (!predicate.narratorForm) {
    if (article === 'ein') return modifier?.endsWith('es') ? 'es' : 'er';
    return 'e';
  }
  if (TEMPORAL_HEAD.test(head)) return null;
  // A preceding, complete reporting sentence can establish an opaque head as a
  // speaker and its gender. The same head with a dative article is still an object.
  const masculine =
    knownReporters.has('der ' + head) ||
    (!knownReporters.has('die ' + head) &&
      !knownReporters.has('das ' + head) &&
      MASCULINE_ACTOR.test(head) &&
      !FEMININE_ACTOR.test(head) &&
      !FEMININE_ER_HEAD.test(head));
  if (article === 'der' && (masculine || participle(head, 'e'))) return 'e';
  // An accusative person can be what the narrator recognized or asked. Even
  // independent evidence that the noun names a person cannot resolve that.
  if (predicate.frame === 'person-object') return null;
  if (article === 'die' || article === 'eine') {
    if (knownReporters.has('die ' + head) || FEMININE_ACTOR.test(head) || participle(head, 'e')) return 'e';
  }
  // After ein, an opaque -er noun may be neuter accusative (ein Abenteuer).
  if (article === 'ein' && (knownReporters.has('der ' + head) || participle(head, 'er'))) return 'er';
  if ((article === 'das' || article === 'ein') && (knownReporters.has('das ' + head) || NEUTER_ACTOR.test(head))) {
    return article === 'das' ? 'e' : 'es';
  }
  return null;
}

function hasActorSubject(text, index, verb, to, predicate, knownReporters) {
  const start = index.start[verb + 1];
  const end = index.end[to - 1];
  if (end - start > 120) return false;
  if (!/^[.!?…]/u.test(text.slice(end, end + 1))) return false;
  const tokens = tokensIn(text, start, end);
  if (!tokens.length || tokens.at(-1).end !== end || tokens[0].start !== start) return false;
  if (tokens.some((token, i) => i > 0 && !SPACE.test(text.slice(tokens[i - 1].end, token.start)))) return false;
  const subject = readSubjectAfter(text, tokens, null)?.subject;
  if (subject?.kind !== 'noun') return false;
  const first = MANNER.has(tokens[0].form) ? 1 : 0;
  const last = tokens.length - (MANNER.has(tokens.at(-1).form) ? 2 : 1);
  const article = tokens[first];
  const head = tokens[last];
  if (article.start !== subject.start || head.end !== subject.end || !head.capital || first >= last) return false;
  const modifiers = tokens.slice(first + 1, last);
  const ending = subjectEnding(article.form, head.form, modifiers[0]?.form, predicate, knownReporters);
  if (!ending) return false;
  return modifiers.every(
    (token) => !token.capital && token.form.length > ending.length + 1 && token.form.endsWith(ending)
  );
}

// Learn a gendered speaker only from a complete, readable subject-verb sentence.
// A dative recipient before the verb would need an additional nominative subject.
export function rememberNominalReporter(text, index, narration, from, to, knownReporters) {
  if (to - from !== 3 || narration.length !== 3) return;
  const article = formAt(text, index, from);
  if (!['der', 'die', 'das'].includes(article)) return;
  const surface = text.slice(index.start[from + 1], index.end[from + 1]);
  if (!/^\p{Lu}[\p{L}\p{M}-]*$/u.test(surface)) return;
  const verb = formAt(text, index, from + 2);
  const predicate = REPORTING.get(verb);
  if (
    (predicate?.number !== 'singular' || predicate.frame === 'person-object') &&
    !FEMININE_INTRANSITIVE.has(verb)
  ) return;
  if (
    !SPACE.test(text.slice(index.end[from], index.start[from + 1])) ||
    !SPACE.test(text.slice(index.end[from + 1], index.start[from + 2]))
  )
    return;
  if (!/^[.!?…]/u.test(text.slice(index.end[to - 1], index.end[to - 1] + 1))) return;
  knownReporters.add(article + ' ' + formAt(text, index, from + 1));
}

// Read only the governing clause immediately before the question complement.
// Another coordinated verb or intervening clause can change what was asked.
function questionGovernor(text, index, forms, from, complement) {
  let start = complement;
  while (start > 0) {
    const previous = start - 1;
    if (COORDINATORS.has(forms[previous])) break;
    if (start < complement && !SPACE.test(text.slice(index.end[from + previous], index.start[from + start]))) break;
    start = previous;
  }
  const clause = forms.slice(start, complement);
  return clause.some((form) => NEGATIVE_QUESTION_CONTEXT.test(form)) ? [] : clause;
}

/** Whether a readable, complete sentence explicitly asks why or asks for a reason. */
export function isPositiveCausalQuestion(text, index, narration, from, to) {
  if (to <= from || narration.length !== to - from) return false;
  const terminator = text[index.end[to - 1]];
  if (!['.', '!', '?', '…'].includes(terminator)) return false;
  const forms = Array.from({ length: to - from }, (_, offset) => formAt(text, index, from + offset));
  const causalQuestion = forms.findIndex((form) => CAUSAL_QUESTION_WORDS.has(form));
  if (causalQuestion >= 0) {
    const startsWithCausalQuestion =
      causalQuestion === 0 || (causalQuestion === 1 && DIRECT_QUESTION_OPENERS.has(forms[0]));
    if (terminator === '?' && startsWithCausalQuestion) return true;
    if (
      !causalQuestion ||
      !COMMA.test(text.slice(index.end[from + causalQuestion - 1], index.start[from + causalQuestion]))
    )
      return false;
    const governor = questionGovernor(text, index, forms, from, causalQuestion);
    return (
      governor.some((form) => QUESTION_VERBS.has(form)) ||
      (governor.at(-1) === 'wissen' && governor.some((form) => WANT_FORMS.has(form)))
    );
  }
  const nachAt = forms.lastIndexOf('nach');
  if (nachAt < 1 || !/^(?:dem grund|einem grund|gründen|den gründen)$/u.test(forms.slice(nachAt + 1).join(' ')))
    return false;
  return questionGovernor(text, index, forms, from, nachAt).some((form) => QUESTION_VERBS.has(form));
}

export function isEllipticalCausalAnswer(text, index, firstPerson, from) {
  const subject = firstPerson[0];
  if (subject <= from) return false;
  let lead = subject - 1;
  while (lead > from && FOCUS_PARTICLES.has(formAt(text, index, lead))) lead--;
  if (formAt(text, index, lead) !== 'weil') return false;
  for (let i = from; i < lead; i++) {
    if (!FOCUS_PARTICLES.has(formAt(text, index, i))) return false;
    if (!SPACE.test(text.slice(index.end[i], index.start[i + 1]))) return false;
  }
  return true;
}

export function hasNominalAttribution(
  text,
  index,
  narration,
  firstPerson,
  from,
  to,
  knownReporters,
  causalQuestionBefore = false
) {
  const causalAnswer = causalQuestionBefore && isEllipticalCausalAnswer(text, index, firstPerson, from);
  if (narration.length !== to - from || (CONJUNCTIONS.has(formAt(text, index, from)) && !causalAnswer)) return false;
  const subject = firstPerson[0];
  if (subject > from && formAt(text, index, subject) === 'ich') {
    let at = subject - 1;
    while (at > from && FOCUS_PARTICLES.has(formAt(text, index, at))) at--;
    const lead = formAt(text, index, at);
    if (
      (RELATIVE_OPENERS.has(lead) || SUBORDINATORS.has(lead) || (CONJUNCTIONS.has(lead) && !COORDINATORS.has(lead))) &&
      !causalAnswer
    )
      return false;
  }
  // A single, complete narrator clause followed by a short terminal tag. A
  // parenthesis, subordinate clause, intervening punctuation or another speaker
  // prevents the tag from swallowing unrelated narration.
  for (let verb = Math.max(from + 2, to - 7, firstPerson.at(-1) + 1); verb < to - 2; verb++) {
    const predicate = REPORTING.get(formAt(text, index, verb));
    if (!predicate) continue;
    if (!COMMA.test(text.slice(index.end[verb - 1], index.start[verb]))) continue;
    if (!SPACE.test(text.slice(index.end[verb], index.start[verb + 1]))) continue;
    if (!/^[\p{L}\p{M}\p{N}\p{Zs}\t’'-]+$/u.test(text.slice(index.start[from], index.end[verb - 1]))) continue;
    return hasActorSubject(text, index, verb, to, predicate, knownReporters);
  }
  return false;
}
