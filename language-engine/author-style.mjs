// Optional, default-off author-style checks for German text (Draftbound).
// Every rule is a soft heuristic hint: no replacements, no certainty claims.
// All offsets are JavaScript UTF-16 indexes into the original text.
import { tokenizeWords, resolveLexiconEntry } from './lexicons.mjs';

export const AUTHOR_STYLE_REVISION = 'author-style-2026-10-09-v3';

const PROFILES = ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'];
const define = (id, category, description, explanation, limits, extra = {}) =>
  Object.freeze({
    id,
    version: 1,
    language: 'de',
    category,
    severity: 'suggestion',
    profiles: Object.freeze([...PROFILES]),
    description,
    explanation,
    source: 'Draftbound author-style heuristic (optional)',
    documentationId: id,
    autoFixSafety: 'NO_AUTOFIX',
    optIn: 'authorStyle',
    defaultEnabled: false,
    limits,
    ...extra,
  });

export const AUTHOR_STYLE_RULES = Object.freeze([
  define(
    'DB-AUTHOR-STYLE-0001',
    'STYLE',
    'Stark verschachtelter Satz',
    'Ein Satz mit mindestens 30 Wörtern enthält mindestens vier mögliche Nebensatz-Einleitungen. Lange, verschachtelte Sätze können ein bewusstes Stilmittel sein.',
    'Die Regel erkennt keine Satzstruktur, sondern nur Kommas vor typischen Einleitewörtern; Aufzählungen mit Artikeln können mitgezählt werden.'
  ),
  define(
    'DB-AUTHOR-STYLE-0002',
    'FICTION_STYLE',
    'Gleiche Satzanfänge in Folge',
    'Vier oder mehr aufeinanderfolgende Erzählsätze beginnen mit demselben Pronomen oder denselben ersten zwei Wörtern. Eine solche Anapher kann bewusst gesetzt sein.',
    'Dialogsätze unterbrechen eine Folge; sehr kurze Sätze (unter drei Wörtern) zählen nicht und beenden sie ebenfalls. Ein Hinweis je Folge mit der Anzahl.',
    { checkScope: 'review' }
  ),
  define(
    'DB-AUTHOR-STYLE-0003',
    'STYLE',
    'Gehäufte Passivsätze',
    'In fünf aufeinanderfolgenden Sätzen enthalten mindestens drei ein mögliches werden-Passiv. Das Passiv kann gewollt sein, etwa um das Geschehen in den Vordergrund zu stellen.',
    'Partizipien werden nur an der Form ge…t/ge…en/…iert erkannt; Partizipien mit ver-, be-, ent-, zer- oder abtrennbarem Präfix und Zustandspassiv bleiben unerkannt. Partizip und werden müssen im selben Teilsatz stehen; Futur mit Nebensatzperfekt zählt nicht.'
  ),
  define(
    'DB-AUTHOR-STYLE-0004',
    'STYLE',
    'Nominalstil',
    'Ein Satz enthält mindestens vier großgeschriebene Wörter auf -ung, -heit, -keit, -ion, -ität, -ismus oder -nis, und sie machen mindestens ein Viertel der Wörter aus. Verben wirken oft direkter; Fachtexte brauchen Nomen.',
    'Die Endungen sagen nichts darüber, ob ein Nomen eine Handlung benennt; auch konkrete Nomen wie „Wohnung“ werden mitgezählt.'
  ),
  define(
    'DB-AUTHOR-STYLE-0005',
    'STYLE',
    'Mögliche Doppelung (Pleonasmus)',
    'Eine kleine, von Draftbound kuratierte Liste von Wortfolgen, in denen beide Wörter fast dasselbe ausdrücken. Als Betonung kann die Doppelung bewusst sein.',
    'Die Liste ist eine eigene redaktionelle Einschätzung und keine amtliche Norm; sie ist bewusst klein und kennt keinen Zusammenhang.'
  ),
  define(
    'DB-AUTHOR-STYLE-0006',
    'STYLE',
    'Häufung von -weise-Adverbien',
    'Mindestens drei Adverbien auf -weise stehen im selben Satz. Das ist nur ein weicher Hinweis auf eine mögliche Häufung.',
    'Erkannt wird nur die Endung; ein Nomen auf -weise (etwa am Satzanfang) kann fälschlich mitgezählt werden.'
  ),
]);

const RULE_BY_ID = new Map(AUTHOR_STYLE_RULES.map((rule) => [rule.id, rule]));
const PER_RULE_LIMIT = 30;
const TOTAL_LIMIT = 100;

/* ------------------------------------------------------------------ */
/* Preparation: quotes, sentences, tokens (all linear in text length)  */
/* ------------------------------------------------------------------ */

// opener -> accepted closers. German „…“ / »…« / «…» and straight quotes.
const QUOTE_CLOSERS = new Map([
  ['„', '“”"'],
  ['“', '”'],
  ['»', '«'],
  ['«', '»'],
  ['"', '"'],
]);
const WS = /\s/u;
const TERMINAL = new Set(['.', '!', '?', '…']);
const CLOSING_AFTER_TERMINAL = new Set(['”', '"', '»', '’', "'", ')', ']', '“', '«']);

// Abbreviations after which a period is probably not a sentence end. Documented limit:
// "etc."/"usw." are left out on purpose because they often do end a sentence.
const ABBREVIATIONS = new Set([
  'bzw',
  'ca',
  'vgl',
  'ggf',
  'evtl',
  'dr',
  'prof',
  'nr',
  'str',
  'abb',
  'mio',
  'mrd',
  'sog',
  'inkl',
  'bspw',
  'hr',
  'hrsg',
  'ebd',
  'geb',
  'kap',
  'bd',
  'jh',
  'dipl',
  'ing',
  'mag',
]);
const MONTHS = new Set([
  'januar',
  'jänner',
  'februar',
  'märz',
  'april',
  'mai',
  'juni',
  'juli',
  'august',
  'september',
  'oktober',
  'november',
  'dezember',
]);

/** Marks quoted ranges (opening mark through closing mark). A quote never crosses a line break. */
function findQuotes(text) {
  const n = text.length;
  const quoted = new Uint8Array(n);
  const closeAt = [];
  let i = 0;
  while (i < n) {
    const closers = QUOTE_CLOSERS.get(text[i]);
    if (!closers) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && text[j] !== '\n' && text[j] !== '\r' && !closers.includes(text[j])) j++;
    const closed = j < n && text[j] !== '\n' && text[j] !== '\r';
    const end = closed ? j + 1 : j;
    quoted.fill(1, i, end);
    if (closed) closeAt.push([i, j]);
    i = end;
  }
  return { quoted, closeAt };
}

/** Same-length copy of the text where quoted units are blanked; a final .!?… inside a quote stays as a boundary. */
function maskQuotes(text, quoted, closeAt) {
  const units = text.split('');
  for (let k = 0; k < units.length; k++) if (quoted[k]) units[k] = ' ';
  for (const [open, close] of closeAt) {
    if (close - 1 > open && TERMINAL.has(text[close - 1])) units[close - 1] = text[close - 1];
  }
  return units.join('');
}

const isWordUnit = (ch) => /[\p{L}\p{N}]/u.test(ch);

function periodIsAbbreviation(m, i) {
  let a = i;
  while (a > 0 && isWordUnit(m[a - 1])) a--;
  if (a === i) return false;
  const word = m.slice(a, i);
  if (word.length === 1 && /\p{L}/u.test(word)) {
    return a === 0 || WS.test(m[a - 1]) || m[a - 1] === '.' || m[a - 1] === '(';
  }
  if (/^\d{1,2}$/u.test(word)) {
    let b = i + 1;
    while (b < m.length && WS.test(m[b])) b++;
    let e = b;
    while (e < m.length && /\p{L}/u.test(m[e])) e++;
    return MONTHS.has(m.slice(b, e).toLowerCase());
  }
  return ABBREVIATIONS.has(word.toLowerCase());
}

/** Splits at .!?… (plus closing marks) before whitespace/end, at every line break, with a few abbreviation guards. */
function splitSentences(text, m) {
  const n = m.length;
  const ranges = [];
  const push = (s, e) => {
    while (s < e && WS.test(text[s])) s++;
    while (e > s && WS.test(text[e - 1])) e--;
    if (e > s) ranges.push({ start: s, end: e });
  };
  let start = 0;
  let i = 0;
  while (i < n) {
    const ch = m[i];
    if (ch === '\n' || ch === '\r') {
      push(start, i);
      start = i + 1;
      i++;
      continue;
    }
    if (!TERMINAL.has(ch)) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < n && TERMINAL.has(m[j + 1])) j++;
    let k = j + 1;
    while (k < n && CLOSING_AFTER_TERMINAL.has(m[k])) k++;
    if (k < n && !WS.test(m[k])) {
      i = j + 1;
      continue;
    }
    if (ch === '.' && j === i && periodIsAbbreviation(m, i)) {
      i = j + 1;
      continue;
    }
    push(start, i);
    start = k;
    i = k;
  }
  push(start, n);
  return ranges;
}

function arrayOf(value) {
  return Array.isArray(value) ? value : [];
}

function normalizedLexiconLanguage(language, lexicon) {
  if (['de-AT', 'de-DE', 'de-CH'].includes(language)) return language;
  return ['de-AT', 'de-DE', 'de-CH'].includes(lexicon?.language) ? lexicon.language : 'de-AT';
}

function prepare(text, language, lexicon) {
  const { quoted, closeAt } = findQuotes(text);
  const masked = maskQuotes(text, quoted, closeAt);
  const lexLanguage = normalizedLexiconLanguage(language, lexicon);
  const declaredCache = new Map();
  const declaredSources = new Set(['world', 'project', 'personal']);
  const isDeclared = lexicon
    ? (word) => {
        let value = declaredCache.get(word);
        if (value === undefined) {
          let entry = null;
          try {
            entry = resolveLexiconEntry(word, lexicon, lexLanguage);
          } catch {
            entry = null;
          }
          value = Boolean(entry && declaredSources.has(entry.source));
          declaredCache.set(word, value);
        }
        return value;
      }
    : () => false;

  const tokens = [];
  for (const token of tokenizeWords(text)) {
    if (quoted[token.startOffset]) continue;
    tokens.push({
      word: token.word,
      lower: token.word.toLowerCase(),
      startOffset: token.startOffset,
      endOffset: token.endOffset,
      declared: isDeclared(token.word),
    });
  }

  const sentences = splitSentences(text, masked);
  let p = 0;
  for (const sentence of sentences) {
    while (p < tokens.length && tokens[p].startOffset < sentence.start) p++;
    let q = p;
    while (q < tokens.length && tokens[q].startOffset < sentence.end) q++;
    sentence.tokens = tokens.slice(p, q);
    sentence.ledByQuote = quoted[sentence.start] === 1;
    p = q;
  }
  return { text, sentences, tokens };
}

/** True when text[a, b) holds only blanks (no line break), optionally with exactly one comma. */
function gapIs(text, a, b, withComma) {
  if (b - a > 12) return false;
  let commas = 0;
  for (let k = a; k < b; k++) {
    const ch = text[k];
    if (ch === ',') commas++;
    else if (ch !== ' ' && ch !== '\t' && ch !== ' ') return false;
  }
  return withComma ? commas === 1 : commas === 0;
}

/* ------------------------------------------------------------------ */
/* Rule 1: heavily nested sentence                                     */
/* ------------------------------------------------------------------ */

const SUBJUNCTIONS = new Set([
  'dass',
  'weil',
  'obwohl',
  'obgleich',
  'wenn',
  'falls',
  'als',
  'nachdem',
  'bevor',
  'während',
  'damit',
  'ob',
  'sodass',
  'indem',
  'seit',
  'seitdem',
  'sobald',
  'solange',
  'bis',
  'da',
  'wo',
  'wie',
  'warum',
  'wer',
  'was',
]);
const RELATIVES = new Set([
  'der',
  'die',
  'das',
  'dem',
  'den',
  'deren',
  'dessen',
  'denen',
  'welche',
  'welcher',
  'welches',
  'welchem',
  'welchen',
]);
const PREPOSITIONS = new Set([
  'an',
  'auf',
  'aus',
  'bei',
  'durch',
  'für',
  'gegen',
  'hinter',
  'in',
  'mit',
  'nach',
  'neben',
  'ohne',
  'über',
  'um',
  'unter',
  'von',
  'vor',
  'zu',
  'zwischen',
]);

function nestedSentences({ text, sentences }, out) {
  for (const sentence of sentences) {
    const toks = sentence.tokens;
    if (toks.length < 30) continue;
    let openers = 0;
    for (let k = 1; k < toks.length; k++) {
      if (!gapIs(text, toks[k - 1].endOffset, toks[k].startOffset, true)) continue;
      const current = toks[k];
      if (current.declared) continue;
      if (SUBJUNCTIONS.has(current.lower) || RELATIVES.has(current.lower)) {
        openers++;
        continue;
      }
      const next = toks[k + 1];
      if (
        PREPOSITIONS.has(current.lower) &&
        next &&
        !next.declared &&
        RELATIVES.has(next.lower) &&
        gapIs(text, current.endOffset, next.startOffset, false)
      )
        openers++;
    }
    if (openers < 4) continue;
    out.push({
      start: sentence.start,
      end: sentence.end,
      confidence: 0.45,
      message: `Dieser Satz hat ${toks.length} Wörter und vermutlich etwa ${openers} Nebensatz-Einleitungen. Lange, verschachtelte Sätze können gewollt sein; prüfe, ob er gut lesbar bleibt.`,
    });
    if (out.length >= PER_RULE_LIMIT) return;
  }
}

/* ------------------------------------------------------------------ */
/* Rule 2: same sentence openings in a row                             */
/* ------------------------------------------------------------------ */

const OPENING_PRONOUNS = new Set(['er', 'sie', 'es', 'ich', 'wir', 'du', 'ihr', 'man']);
// Copy of `repeatedStartStopWords` in rules.mjs (rule DB-FICTION-DE-0002). That rule already reports
// runs whose first word is identical, at least 4 letters long and not in this list.
const FICTION_DE_0002_STOP_WORDS = new Set([
  'a',
  'and',
  'but',
  'he',
  'i',
  'it',
  'she',
  'the',
  'they',
  'we',
  'you',
  'aber',
  'als',
  'das',
  'der',
  'die',
  'dann',
  'den',
  'ein',
  'eine',
  'er',
  'es',
  'ich',
  'sie',
  'und',
  'wir',
]);

function openingKey(text, sentence) {
  const toks = sentence.tokens;
  if (sentence.ledByQuote || toks.length < 3) return null;
  const first = toks[0];
  if (first.declared) return null;
  const initial = first.word[0];
  if (initial === initial.toLowerCase() && initial !== initial.toUpperCase()) return null; // continuation after a quote
  if (OPENING_PRONOUNS.has(first.lower)) return { key: `P:${first.lower}`, label: first.word, first };
  const second = toks[1];
  if (second.declared || !gapIs(text, first.endOffset, second.startOffset, false)) return null;
  return {
    key: `W:${first.lower} ${second.lower}`,
    label: `${first.word} ${second.word}`,
    first,
    duplicate: first.lower.length >= 4 && !FICTION_DE_0002_STOP_WORDS.has(first.lower),
  };
}

// W6-Nacharbeit R5: one finding per run of four or more equal openings, at the run's first sentence, with the count.
function sameOpenings({ text, sentences }, out) {
  let runKey = null,
    runLength = 0,
    runFirst = null;
  const report = () => {
    if (runFirst === null || runLength < 4 || runFirst.duplicate || out.length >= PER_RULE_LIMIT) return;
    out.push({
      start: runFirst.first.startOffset,
      end: runFirst.first.endOffset,
      confidence: 0.5,
      message: `${runLength} Sätze hintereinander beginnen mit „${runFirst.label}“. Eine solche Anapher kann ein bewusstes Stilmittel sein; prüfe nur, ob der Rhythmus gewollt ist.`,
    });
  };
  for (const sentence of sentences) {
    const info = openingKey(text, sentence);
    if (info && info.key === runKey) {
      runLength++;
      continue;
    }
    report();
    runKey = info ? info.key : null;
    runLength = info ? 1 : 0;
    runFirst = info;
  }
  report();
}

/* ------------------------------------------------------------------ */
/* Rule 3: clustered passive sentences                                 */
/* ------------------------------------------------------------------ */

const WERDEN_FORMS = new Set(['wird', 'werden', 'wurde', 'wurden', 'würde', 'würden', 'worden', 'geworden']);
// ge- words that are not participles (prepositions, common infinitives, adjectives).
// Infinitives of verbs with the inseparable prefix ge- (werden + infinitive = future); 'gefallen'/'geraten' are also participles of intransitive verbs, which form no werden-passive.
const NOT_PARTICIPLES = new Set([
  'gegen',
  'gehen',
  'geben',
  'gelten',
  'gelingen',
  'gewinnen',
  'gehören',
  'genug',
  'gesamt',
  'gerecht',
  'gescheit',
  'gebühren',
  'genehmigen',
  'genesen',
  'genießen',
  'geschehen',
  'gewöhnen',
  'gestehen',
  'gestatten',
  'gestalten',
  'gebrauchen',
  'gefallen',
  'gelangen',
  'geraten',
  'gewähren',
  'genügen',
  'gedenken',
  'gehorchen',
  'gebären',
  'gebieten',
  'gedeihen',
  'gefährden',
  'gewährleisten',
  'geleiten',
  'gesellen',
  'gewahren',
  'geloben',
  'gereichen',
  'getrauen',
  'gefrieren',
]);

function isLowercaseInitial(word) {
  const initial = word[0];
  return initial === initial.toLowerCase() && initial !== initial.toUpperCase();
}

function isParticipleCandidate(token) {
  const { lower, word } = token;
  if (
    token.declared ||
    lower.length < 5 ||
    WERDEN_FORMS.has(lower) ||
    NOT_PARTICIPLES.has(lower) ||
    !isLowercaseInitial(word)
  )
    return false;
  if (lower.endsWith('iert')) return true;
  return lower.startsWith('ge') && (lower.endsWith('t') || lower.endsWith('en'));
}

// Clause breaks inside a sentence: punctuation or quotation marks in the gap, or a conjunction/subjunction.
const CLAUSE_BREAK = /[,;:–—()\[\]„“”"«»‚‘’]/u;
const CLAUSE_STARTERS = new Set([
  ...SUBJUNCTIONS,
  'und',
  'oder',
  'aber',
  'sondern',
  'denn',
  // Predicate-local boundaries; do not broaden the separate nested-clause style heuristic.
  'obgleich',
  'obschon',
  'wenngleich',
  'falls',
  'sofern',
  'ehe',
  'seit',
  'seitdem',
  'sobald',
  'solange',
  'damit',
  'indem',
  'sodass',
  'wann',
  'weshalb',
  'wieso',
  'weswegen',
]);

/** Splits the tokens of one sentence into clauses; linear in tokens plus gap characters. */
function clausesOf(text, tokens) {
  const clauses = [];
  let current = [];
  for (let k = 0; k < tokens.length; k++) {
    if (
      k > 0 &&
      (CLAUSE_BREAK.test(text.slice(tokens[k - 1].endOffset, tokens[k].startOffset)) ||
        CLAUSE_STARTERS.has(tokens[k].lower))
    ) {
      clauses.push(current);
      current = [];
    }
    current.push(tokens[k]);
  }
  if (current.length) clauses.push(current);
  return clauses;
}

// Finite/infinite auxiliaries that may follow the participle at the end of a passive predicate
// ("gebaut werden muss", "gesehen worden ist", "gefragt werden kann").
const PASSIVE_TAIL = new Set([
  'werden',
  'worden',
  'wird',
  'wurde',
  'wurden',
  'würde',
  'würden',
  'sein',
  'ist',
  'sind',
  'war',
  'waren',
  'wäre',
  'wären',
  'kann',
  'können',
  'konnte',
  'konnten',
  'könnte',
  'könnten',
  'muss',
  'müssen',
  'musste',
  'mussten',
  'müsste',
  'müssten',
  'soll',
  'sollen',
  'sollte',
  'sollten',
  'darf',
  'dürfen',
  'durfte',
  'durften',
  'dürfte',
  'will',
  'wollen',
  'wollte',
  'wollten',
  'mag',
  'möchte',
  'möchten',
]);
const FINITE_WERDEN = new Set([
  'wird',
  'werden',
  'wurde',
  'wurden',
  'würde',
  'würden',
  'wirst',
  'werde',
  'werdet',
  'wurdest',
  'würdest',
]);

/** One clause without declared words: the werden token that marks a passive, or null. */
function passiveMarkInClause(words) {
  // (a) finite werden, then a participle, and only auxiliaries after it ("Das Haus wird morgen gebaut.").
  let lastOther = -1;
  for (let k = 0; k < words.length; k++) if (!PASSIVE_TAIL.has(words[k].lower)) lastOther = k;
  let finite = -1;
  for (let k = 0; k < words.length && finite < 0; k++) if (FINITE_WERDEN.has(words[k].lower)) finite = k;
  if (finite >= 0) {
    for (let p = Math.max(finite + 1, lastOther); p < words.length; p++) {
      if (isParticipleCandidate(words[p])) return words[finite];
    }
  }
  // (b) verb-final ("weil es gebaut wird") and (c) perfect passive ("gesehen worden"): participle + werden form.
  // geworden is left out: it is the perfect of werden as a full verb ("Er ist gereizt geworden").
  for (let p = 0; p + 1 < words.length; p++) {
    const next = words[p + 1];
    if (WERDEN_FORMS.has(next.lower) && next.lower !== 'geworden' && isParticipleCandidate(words[p])) return next;
  }
  return null;
}

/** The werden token that marks a passive in this sentence, or null. Only one clause counts at a time. */
function passiveMark(text, sentence) {
  for (const clause of clausesOf(text, sentence.tokens)) {
    const mark = passiveMarkInClause(clause.filter((token) => !token.declared));
    if (mark) return mark;
  }
  return null;
}

function passiveClusters({ text, sentences }, out) {
  let queue = [];
  for (let index = 0; index < sentences.length; index++) {
    const sentence = sentences[index];
    if (sentence.tokens.length < 3) continue;
    const mark = passiveMark(text, sentence);
    if (!mark) continue;
    queue = queue.filter((item) => index - item < 5);
    queue.push(index);
    if (queue.length < 3) continue;
    out.push({
      start: mark.startOffset,
      end: mark.endOffset,
      confidence: 0.4,
      message:
        'In kurzer Folge stehen mehrere Sätze, die nach Passiv aussehen. Das Passiv kann gewollt sein, etwa um das Geschehen zu betonen; die Erkennung ist nur eine Faustregel.',
    });
    queue = [];
    if (out.length >= PER_RULE_LIMIT) return;
  }
}

/* ------------------------------------------------------------------ */
/* Rule 4: nominal style                                               */
/* ------------------------------------------------------------------ */

const NOMINAL_ENDING = /(?:ung|heit|keit|ion|ität|ismus|nis)$/u;

function isNominal(token) {
  const { word, lower } = token;
  if (token.declared || word.length < 6 || !NOMINAL_ENDING.test(lower)) return false;
  const first = word[0],
    second = word[1];
  return first !== first.toLowerCase() && second === second.toLowerCase();
}

function nominalStyle({ sentences }, out) {
  for (const sentence of sentences) {
    const total = sentence.tokens.length;
    if (total < 4) continue;
    let nominal = 0;
    for (const token of sentence.tokens) if (isNominal(token)) nominal++;
    if (nominal < 4 || nominal / total < 0.25) continue;
    out.push({
      start: sentence.start,
      end: sentence.end,
      confidence: 0.4,
      message: `${nominal} von ${total} Wörtern enden auf typische Nomen-Endungen (-ung, -heit, -keit …). Verben wirken oft direkter; in Fachtexten sind Nomen dagegen passend.`,
    });
    if (out.length >= PER_RULE_LIMIT) return;
  }
}

/* ------------------------------------------------------------------ */
/* Rule 5: curated possible pleonasms (own editorial judgement)        */
/* ------------------------------------------------------------------ */

const PLEONASMS = Object.freeze(
  [
    ['bereits schon', 'beide Wörter bedeuten „vorher/früher als erwartet“'],
    ['schon bereits', 'beide Wörter bedeuten „vorher/früher als erwartet“'],
    ['weißer Schimmel', 'ein Schimmel ist als Pferd schon weiß (als Pilzbelag kann es dagegen passen)'],
    ['runde Kugel', 'eine Kugel ist schon rund'],
    ['neu renoviert', 'Renovieren heißt bereits „erneuern“'],
    ['nochmals wiederholen', 'Wiederholen enthält schon das „noch einmal“'],
    ['zusammen addieren', 'Addieren heißt schon „zusammenzählen“'],
    ['tote Leiche', 'eine Leiche ist schon ein toter Körper'],
    ['genau exakt', 'beide Wörter bedeuten „ohne Abweichung“'],
    ['gemeinsam zusammen', 'beide Wörter bedeuten „miteinander“'],
  ].map(([phrase, reason]) => Object.freeze({ words: Object.freeze(phrase.toLowerCase().split(' ')), reason }))
);
const PLEONASM_BY_FIRST = new Map();
for (const entry of PLEONASMS) {
  if (!PLEONASM_BY_FIRST.has(entry.words[0])) PLEONASM_BY_FIRST.set(entry.words[0], []);
  PLEONASM_BY_FIRST.get(entry.words[0]).push(entry);
}

function pleonasms({ text, tokens }, out) {
  for (let index = 0; index < tokens.length; index++) {
    const candidates = PLEONASM_BY_FIRST.get(tokens[index].lower);
    if (!candidates) continue;
    for (const entry of candidates) {
      if (index + entry.words.length > tokens.length) continue;
      let match = true;
      for (let offset = 0; offset < entry.words.length && match; offset++) {
        const token = tokens[index + offset];
        if (token.declared || token.lower !== entry.words[offset]) match = false;
        else if (offset > 0 && !gapIs(text, tokens[index + offset - 1].endOffset, token.startOffset, false))
          match = false;
      }
      if (!match) continue;
      const start = tokens[index].startOffset,
        end = tokens[index + entry.words.length - 1].endOffset;
      out.push({
        start,
        end,
        confidence: 0.55,
        message: `„${text.slice(start, end)}“ ist möglicherweise doppelt gesagt: ${entry.reason}. Als bewusste Betonung kann es dennoch passen.`,
      });
      if (out.length >= PER_RULE_LIMIT) return;
      break;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Rule 6: accumulation of -weise adverbs                              */
/* ------------------------------------------------------------------ */

function weiseAdverbs({ sentences }, out) {
  for (const sentence of sentences) {
    let count = 0,
      third = null;
    for (let position = 0; position < sentence.tokens.length; position++) {
      const token = sentence.tokens[position];
      if (token.declared || token.word.length < 8 || !token.word.endsWith('weise')) continue;
      // Capitalised words in mid-sentence are nouns (e.g. „Vorgehensweise“); sentence-initial ones may be adverbs.
      if (!isLowercaseInitial(token.word) && position !== 0) continue;
      count++;
      if (count === 3) {
        third = token;
        break;
      }
    }
    if (!third) continue;
    out.push({
      start: third.startOffset,
      end: third.endOffset,
      confidence: 0.35,
      message: 'Mehrere Adverbien auf -weise stehen in einem Satz. Nur ein leiser Hinweis: Prüfe, ob alle nötig sind.',
    });
    if (out.length >= PER_RULE_LIMIT) return;
  }
}

/* ------------------------------------------------------------------ */
/* Public entry point                                                  */
/* ------------------------------------------------------------------ */

const RUNNERS = Object.freeze({
  'DB-AUTHOR-STYLE-0001': nestedSentences,
  'DB-AUTHOR-STYLE-0002': sameOpenings,
  'DB-AUTHOR-STYLE-0003': passiveClusters,
  'DB-AUTHOR-STYLE-0004': nominalStyle,
  'DB-AUTHOR-STYLE-0005': pleonasms,
  'DB-AUTHOR-STYLE-0006': weiseAdverbs,
});

// OpenThesaurus suggestions (optional `thesaurus` option, see candidate/language-engine/thesaurus.mjs). Advisory only:
// the findings keep replacements: [] and the field `alternatives` is added only when a thesaurus is passed.
// DB-AUTHOR-STYLE-0002 reports function-word and short openers (the complement of DB-FICTION-DE-0002). Adverb openers
// ("dann") get synonyms; conjunctions, pronouns and other function words ("aber", "er") get none, because the
// thesaurus gives them only unrelated words.
const ALTERNATIVE_RULE_IDS = new Set(['DB-AUTHOR-STYLE-0002']);
const ALTERNATIVE_LIMIT = 4;
const ALTERNATIVE_CLASSES = new Set(['v', 'n', 'a', 'r', 'u']);

function attachAlternatives(issues, source, thesaurus) {
  for (const issue of issues) {
    if (!ALTERNATIVE_RULE_IDS.has(issue.ruleId)) continue;
    const word = source.slice(issue.startOffset, issue.endOffset);
    // Openers are sentence-initial, so the capital letter is not evidence of a noun.
    const wordClass =
      typeof thesaurus.wordClassOf === 'function' ? thesaurus.wordClassOf(word, { sentenceInitial: true }) : 'u';
    const suggestable = /^\p{L}+$/u.test(word) && ALTERNATIVE_CLASSES.has(wordClass);
    issue.alternatives = suggestable
      ? thesaurus.synonymsFor(word, { max: ALTERNATIVE_LIMIT, sentenceInitial: true }).map((synonym) => synonym.term)
      : [];
  }
}

/** Returns raw author-style issues; `[]` unless `settings.authorStyle === true`. Never rewrites text. */
export function runAuthorStyleRules(
  text,
  { language = 'de-AT', profile = 'FICTION', settings = {}, lexicon, allowedRules, thesaurus = null } = {}
) {
  const config = settings ?? {};
  if (config.authorStyle !== true) return [];
  if (!String(language).startsWith('de')) return [];
  const profileName = String(profile).toUpperCase();
  const disabledRules = new Set([...arrayOf(config.disabledRules), ...arrayOf(config.disabledRuleIds)]);
  const disabledCategories = new Set(arrayOf(config.disabledCategories));
  const allowed = (id) =>
    !allowedRules ||
    (typeof allowedRules.has === 'function'
      ? allowedRules.has(id)
      : Array.isArray(allowedRules) && allowedRules.includes(id));
  const active = AUTHOR_STYLE_RULES.filter(
    (rule) =>
      rule.profiles.includes(profileName) &&
      !(rule.category === 'STYLE' && config.styleChecks === false) &&
      !(rule.category === 'FICTION_STYLE' && config.fictionChecks === false) &&
      !disabledRules.has(rule.id) &&
      !disabledCategories.has(rule.category) &&
      allowed(rule.id)
  );
  if (!active.length) return [];
  const source = typeof text === 'string' ? text : String(text ?? '');
  if (!source.trim()) return [];

  const context = prepare(source, String(language), lexicon);
  const issues = [];
  for (const rule of active) {
    if (issues.length >= TOTAL_LIMIT) break;
    const found = [];
    RUNNERS[rule.id](context, found);
    for (const item of found.slice(0, PER_RULE_LIMIT)) {
      if (issues.length >= TOTAL_LIMIT) break;
      if (!(item.end > item.start)) continue;
      issues.push({
        ...RULE_BY_ID.get(rule.id),
        profiles: [...rule.profiles],
        ruleId: rule.id,
        startOffset: item.start,
        endOffset: item.end,
        message: item.message,
        shortMessage: rule.description,
        replacements: [],
        confidence: item.confidence,
      });
    }
  }
  if (thesaurus && typeof thesaurus.synonymsFor === 'function') attachAlternatives(issues, source, thesaurus);
  return issues.sort(
    (a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset || a.ruleId.localeCompare(b.ruleId)
  );
}
