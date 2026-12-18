// Morphology-backed German clause checks: mandatory commas and subject-verb agreement.
// Data: the injected morphology/synthesis dictionaries (german-pos-dict 1.2.4, CC BY-SA 4.0) plus reviewed Draftbound
// morphology records. This module never reads files; the Utility loads and verifies the artifact.
// Principle: report only when the clause structure is unambiguous for these heuristics. Ambiguity means NO finding.
// Rule references: Amtliches Regelwerk 2024 (Rat für deutsche Rechtschreibung, CC BY 4.0): § 70 (Reihung, gereihte
// Sätze), § 71 E2 (Komma vor aber/doch/jedoch/sondern), § 71 E3 (fakultatives Komma bei und/oder – never reported),
// § 73 E1 (Nebensätze, infinite Nebensätze mit einleitendem Ausdruck). Offsets are UTF-16 indexes.
import { resolveLexiconEntry } from './lexicons.mjs';

export const GERMAN_SYNTAX_REVISION = 'german-syntax-2026-10-11-w63';
const PROFILES = ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'];
const REF = 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf';
const rule = (id, category, severity, description, explanation, source, extra = {}) =>
  Object.freeze({
    id,
    version: 1,
    language: 'de',
    category,
    severity,
    profiles: PROFILES,
    description,
    explanation,
    source,
    documentationId: id,
    autoFixSafety: 'REVIEW_REQUIRED',
    reference: REF,
    requiresMorphology: true,
    ...extra,
  });
export const GERMAN_SYNTAX_RULES = Object.freeze([
  rule(
    'DB-DE-COMMA-0001',
    'PUNCTUATION',
    'warning',
    'Komma vor „denn“ zwischen Hauptsätzen',
    'Verbindet „denn“ zwei vollständige Hauptsätze, steht davor ein Komma. Die Prüfung meldet nur Sätze mit erkennbarem Verb links und einem neuen Hauptsatz rechts; Partikelgebrauch in Fragen, „es sei denn“ und Vergleiche („mehr denn je“) bleiben unberührt.',
    'Amtliches Regelwerk 2024 § 70 (gereihte Sätze; „denn“ ist keine wiederholbare Konjunktion nach § 71); Draftbound clause heuristic'
  ),
  rule(
    'DB-DE-COMMA-0002',
    'PUNCTUATION',
    'warning',
    'Komma vor „aber“/„jedoch“',
    'Vor den entgegensetzenden Konjunktionen „aber“ und „jedoch“ steht ein Komma, wenn sie Sätze oder gleichrangige Adjektive verbinden. Als Partikel („Das ist aber schön“) bleibt „aber“ unberührt.',
    'Amtliches Regelwerk 2024 § 71 E2; Draftbound clause heuristic'
  ),
  rule(
    'DB-DE-COMMA-0003',
    'PUNCTUATION',
    'warning',
    'Komma vor „sondern“',
    'Nach einer Verneinung leitet „sondern“ den Gegensatz ein; davor steht ein Komma.',
    'Amtliches Regelwerk 2024 § 71 E2; Draftbound negation heuristic'
  ),
  rule(
    'DB-DE-COMMA-0004',
    'PUNCTUATION',
    'warning',
    'Komma vor Nebensatz',
    'Ein mit „dass“, „weil“, „obwohl“ und ähnlichen Konjunktionen eingeleiteter Nebensatz wird mit Komma abgegrenzt. Gemeldet wird nur, wenn der Nebensatz mit einem gebeugten Verb endet; Verbindungen wie „so dass“, „ohne dass“ oder „und dass“ bleiben ausgenommen.',
    'Amtliches Regelwerk 2024 § 73 E1; Draftbound clause heuristic'
  ),
  rule(
    'DB-DE-COMMA-0005',
    'PUNCTUATION',
    'warning',
    'Komma nach vorangestelltem Nebensatz',
    'Steht ein Nebensatz am Satzanfang, folgt nach seinem gebeugten Verb ein Komma vor dem Hauptsatz. Gemeldet wird nur, wenn zwei eindeutig gebeugte Verben direkt aufeinandertreffen.',
    'Amtliches Regelwerk 2024 § 73 E1; Draftbound clause heuristic'
  ),
  rule(
    'DB-DE-COMMA-0006',
    'PUNCTUATION',
    'warning',
    'Komma bei Infinitiv mit „um“, „ohne“, „(an)statt“',
    'Ein mit „um“, „ohne“, „statt“ oder „anstatt“ eingeleiteter zu-Infinitiv ist ein infiniter Nebensatz und wird mit Komma abgegrenzt.',
    'Amtliches Regelwerk 2024 § 73 E1 (infinite Nebensätze mit einleitendem Ausdruck); Draftbound heuristic'
  ),
  rule(
    'DB-DE-AGREE-0001',
    'GRAMMAR',
    'warning',
    'Subjekt und Verb stimmen nicht überein',
    'Ein eindeutig bestimmtes Subjekt am Satzanfang (Artikel/Pronomen mit Nomen) passt in der Zahl nicht zum direkt folgenden gebeugten Verb. Bei Objekt am Satzanfang, Aufzählungen, Namen oder unklarer Form erfolgt keine Meldung.',
    'Draftbound morphology agreement heuristic (german-pos-dict 1.2.4 analyses)'
  ),
  rule(
    'DB-DE-AGREE-0002',
    'GRAMMAR',
    'warning',
    'Pronomen und Verbform stimmen nicht überein',
    'Die Personalpronomen „ich“, „du“, „er“ und „wir“ verlangen eine passende Verbform in Person und Zahl.',
    'Draftbound morphology agreement heuristic (german-pos-dict 1.2.4 analyses)'
  ),
  rule(
    'DB-DE-AGREE-0003',
    'GRAMMAR',
    'warning',
    'Verbform bei gemeinsamem Subjekt',
    'Folgt nach „und“/„oder“ direkt ein zweites gebeugtes Verb ohne eigenes Subjekt, gilt das Subjekt des ersten Verbs weiter; beide Verben müssen dann in Person und Zahl übereinstimmen. Das Tempus wählt der Autor.',
    'Draftbound morphology coordination heuristic (german-pos-dict 1.2.4 analyses)'
  ),
]);
const RULE = new Map(GERMAN_SYNTAX_RULES.map((r) => [r.id, r]));

// ------------------------------------------------------------------ tokens, sentences, clauses
// A word starts with a letter: a lone combining mark (e.g. the emoji variation selector U+FE0F) is not a word.
const WORD = /\p{L}[\p{L}\p{M}]*(?:[’'\-][\p{L}\p{M}]+)*/uy;
const OPEN_QUOTES = new Set(['„', '“', '«', '»', '"', '‚', '‹', '›']);
const CLAUSE_BREAK = new Set([',', ';', ':', '–', '—', '(', ')', '[', ']', '/']);
const SENTENCE_END = new Set(['.', '!', '?', '…']);
const ABBREVIATIONS = new Set([
  'z',
  'b',
  'u',
  'a',
  'd',
  'h',
  'bzw',
  'ca',
  'etc',
  'usw',
  'dr',
  'prof',
  'nr',
  'str',
  'vgl',
  'ggf',
  'evtl',
  'inkl',
  'bspw',
  'sog',
  'o',
  'ä',
  's',
  'f',
  'ff',
  'hr',
  'fr',
  'st',
  'jh',
  'mio',
  'mrd',
  'abs',
  'art',
  'kap',
  'usf',
]);
// F4: the classes of the listed abbreviations, mirrors of core/src/segment/lists.rs (reasons there). Continuing
// abbreviations never stand at the end of a sentence; closing ones can; a noun homograph written with a capital is the
// noun („die Art“, „das Kap“, „der Sog“) unless its position shows the abbreviation („Sog.“ as the first word of its
// sentence; „Art.“ and „Kap.“ wherever no new start follows the stop).
const CONTINUING_ABBREVIATIONS = new Set([
  'bzw',
  'ca',
  'vgl',
  'ggf',
  'evtl',
  'inkl',
  'bspw',
  'sog',
  'dr',
  'prof',
  'hr',
  'fr',
  'nr',
]);
const CLOSING_ABBREVIATIONS = new Set([
  'usw',
  'etc',
  'usf',
  'ff',
  'jh',
  'mio',
  'mrd',
  'str',
  'abs',
  'st',
  'art',
  'kap',
]);
const NOUN_HOMOGRAPHS = new Set(['art', 'kap', 'sog']);
// Marks that still belong to the sentence when they directly follow its end.
const SENTENCE_CLOSERS = new Set(['“', '”', '"', '»', '«', '‘', '’', ')']);
// A chain of letters with stops („u. dgl. m.“) has at most this many parts of at most this many UTF-16 units each.
const CHAIN_PARTS = 4;
const CHAIN_PART_UNITS = 3;
const FINITE_FORM = /^VER:(?:AUX:|MOD:)?[123]:/u;
// A number written in Roman numerals („Kap. IV“): „Art.“ and „Kap.“ are the abbreviation before it, as before digits.
const ROMAN_NUMERAL = /^[IVXLCDM]+$/u;
const OPENING_BRACKETS = new Set(['(', '[']);
const CLOSING_BRACKETS = new Set([')', ']']);

/**
 * Tags of a word form exactly as written, from the dictionary alone (no declared words, no reviewed records, no region):
 * the readings `sentences()` asks for the boundary behind a dotted token. Mirror of `Lexicon::dictionary_tags`.
 * @param {{lookup: (form: string) => {tag: string}[]}} morphology
 * @returns {(form: string) => string[]}
 */
export function dictionaryTagsOf(morphology) {
  return (form) => morphology.lookup(form).map((analysis) => analysis.tag);
}

const startsWithCapital = (text) => /^\p{Lu}/u.test(text);
const isStop = (token) => token?.type === 'punct' && token.text === '.';
const tagClass = (tag) => tag.split(':', 1)[0];

// The dotted token before a stop: a number, a single letter or a listed abbreviation; null for any other token.
function dottedKind(token) {
  if (token?.type === 'number') return 'number';
  if (token?.type !== 'word') return null;
  if (token.text.length === 1) return 'letter';
  return ABBREVIATIONS.has(token.text.toLowerCase()) ? 'abbreviation' : null;
}

// Index of the first token behind the stop that is neither a closing mark of the sentence nor a single line break.
function followingIndex(tokens, stop) {
  let n = stop + 1;
  while (tokens[n]?.type === 'punct' && SENTENCE_CLOSERS.has(tokens[n].text)) n++;
  if (tokens[n]?.type === 'newline' && tokens[n + 1] && tokens[n + 1].type !== 'newline') n++;
  return n;
}

// Rule W for „Art“ and „Kap“ (boundary.rs, is_noun): the word is the noun only where what follows the stop (at index
// `at`) shows a new start: a capitalised word that is no Roman numeral, a mark that opens a quotation or a bracket, or
// the end of the paragraph. Before a lower-case word, a single letter, a number and every other mark („Kap. zwei“,
// „Art.-Nr.“, „Art. 5“) it is the abbreviation. A number alone in brackets is a label („Art. (3)“).
function newStartBehindStop(tokens, at) {
  const next = tokens[at];
  if (!next || next.type === 'newline') return true;
  const { type, text } = next;
  if (type === 'word') return text.length > 1 && startsWithCapital(text) && !ROMAN_NUMERAL.test(text);
  if (type !== 'punct') return false;
  if (!OPENING_BRACKETS.has(text)) return OPEN_QUOTES.has(text);
  const inner = tokens[at + 1];
  const number = inner?.type === 'number' || (inner?.type === 'word' && ROMAN_NUMERAL.test(inner.text));
  const close = tokens[at + 2];
  return !(number && close?.type === 'punct' && CLOSING_BRACKETS.has(close.text));
}

// The single letter at index `last` closes a chain of letters that starts in lower case („z. B.“, „d. h.“, „u. a.“). Only
// parts inside the sentence count (`sentenceStart` is the offset of its first token), so that the reading of a sentence does
// not depend on the text before it.
function closesLowerCaseChain(tokens, last, sentenceStart) {
  let first = last;
  let parts = 1;
  while (parts < CHAIN_PARTS) {
    const part = tokens[first - 2];
    if (!isStop(tokens[first - 1]) || part?.type !== 'word' || part.text.length > CHAIN_PART_UNITS) break;
    if (part.start < sentenceStart) break;
    first -= 2;
    parts++;
  }
  return parts > 1 && !startsWithCapital(tokens[first].text);
}

// Rules 2 to 4: the capitalised word behind the stop starts a sentence (readings as in boundary.rs, starts_sentence).
function startsSentence(word, dictionaryTags) {
  const form = word.normalize('NFC');
  const written = dictionaryTags(form);
  if (written.some((tag) => tagClass(tag) === 'PRO')) return true;
  const head = String.fromCodePoint(form.codePointAt(0));
  const lowered = dictionaryTags(head.toLowerCase() + form.slice(head.length));
  if (lowered.some((tag) => ['ART', 'PRO'].includes(tagClass(tag)) || tag.startsWith('KON:NEB'))) return true;
  if (written.some((tag) => ['SUB', 'EIG'].includes(tagClass(tag)))) return false;
  return lowered.some((tag) => ['PRP', 'KON', 'ADV'].includes(tagClass(tag)) || FINITE_FORM.test(tag));
}

/**
 * F4, mirror of core/src/segment/boundary.rs (ends_sentence): does the stop at index `stop` behind a dotted token (a
 * number, a single letter or a listed abbreviation) end the sentence? RW 2024 § 82 E1, § 67 E4: the stop of an
 * abbreviation or of an ordinal number at the end of a sentence is also its full stop.
 *   rule W  the dotted word is a noun of the language (NOUN_HOMOGRAPHS)                  boundary, as behind any word
 *           („Sog“ unless it starts its sentence; „Art“, „Kap“ only where a new start follows: newStartBehindStop)
 *   rule 0  the text or the paragraph ends behind the stop                              boundary
 *   rule 1  a lower-case word, a number, a punctuation mark or a single letter follows  none
 *   rule C  continuing abbreviation, or a chain of letters that starts in lower case    none
 *   rule 2  a capitalised function word follows a token that can end a sentence         boundary
 *   rules 3, 4  a noun, a name, any other known word or an unknown word follows         none
 * @param {object[]} tokens all tokens of the text (tokenize)
 * @param {number} stop index of the stop
 * @param {object[]} sentence tokens of the sentence so far
 * @param {((form: string) => string[]) | null} dictionaryTags readings; null reads every word as unknown
 * @returns {boolean | null} null when the token before the stop is no dotted token
 */
export function endsSentenceAfterDottedToken(tokens, stop, sentence, dictionaryTags = null) {
  const dotted = tokens[stop - 1];
  const kind = dottedKind(dotted);
  if (!kind) return null;
  const following = followingIndex(tokens, stop);
  const next = tokens[following];
  if (kind === 'abbreviation') {
    const lower = dotted.text.toLowerCase();
    if (startsWithCapital(dotted.text) && NOUN_HOMOGRAPHS.has(lower)) {
      const noun = CONTINUING_ABBREVIATIONS.has(lower)
        ? sentence.some((token) => token !== dotted && token.type === 'word')
        : newStartBehindStop(tokens, following);
      if (noun) return true;
    }
  }
  if (!next || next.type === 'newline') return true;
  if (next.type !== 'word' || next.text.length === 1 || !startsWithCapital(next.text)) return false;
  const continuing =
    kind === 'letter'
      ? closesLowerCaseChain(tokens, stop - 1, sentence[0]?.start ?? dotted.start)
      : kind === 'abbreviation' && !CLOSING_ABBREVIATIONS.has(dotted.text.toLowerCase());
  if (continuing || !dictionaryTags) return false;
  return startsSentence(next.text, dictionaryTags);
}

export function tokenize(text) {
  const tokens = [];
  for (let i = 0; i < text.length; ) {
    WORD.lastIndex = i;
    const m = WORD.exec(text);
    if (m) {
      // A trailing apostrophe marks an elided form ("wollt'", "hab'"): such words are never agreement targets.
      tokens.push({
        type: 'word',
        text: m[0],
        start: i,
        end: i + m[0].length,
        elided: text[i + m[0].length] === "'" || text[i + m[0].length] === '’',
      });
      i += m[0].length;
      continue;
    }
    const ch = text[i];
    const code = text.codePointAt(i),
      size = code > 0xffff ? 2 : 1;
    if (ch === '\n') tokens.push({ type: 'newline', text: ch, start: i, end: i + 1 });
    else if (/\s/u.test(ch)) {
      /* spaces incl. NBSP are skipped */
    } else if (/\p{N}/u.test(ch)) {
      let j = i;
      while (j < text.length && /[\p{N}]/u.test(text[j])) j++;
      tokens.push({ type: 'number', text: text.slice(i, j), start: i, end: j });
      i = j;
      continue;
    } else tokens.push({ type: 'punct', text: text.slice(i, i + size), start: i, end: i + size });
    i += size;
  }
  return tokens;
}

// Sentences end at . ! ? … and at paragraph breaks ("\n\n"). Behind a number, a single letter or a listed abbreviation the
// stop ends the sentence only where endsSentenceAfterDottedToken() says so (F4); `dictionaryTags` gives the readings of the
// word behind the stop (dictionaryTagsOf), without it every such word is unknown and the sentence stays open.
// A single "\n" is a soft line break (Shift+Enter) inside a paragraph and does not end a sentence.
// A sentence that ends at the stop behind a dotted token carries `dottedStop`, the offset of that stop.
export function sentences(tokens, dictionaryTags = null) {
  const out = [];
  let current = [];
  const flush = (terminal = null, dottedStop = null) => {
    if (current.length)
      out.push(dottedStop === null ? { tokens: current, terminal } : { tokens: current, terminal, dottedStop });
    current = [];
  };
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'newline') {
      if (tokens[i + 1]?.type === 'newline' || tokens[i - 1]?.type === 'newline') flush(null);
      continue;
    }
    current.push(token);
    if (token.type === 'punct' && SENTENCE_END.has(token.text)) {
      const behindDotted = token.text === '.' ? endsSentenceAfterDottedToken(tokens, i, current, dictionaryTags) : null;
      if (behindDotted === false) continue;
      // Keep a closing quote that directly follows the sentence end in the same sentence.
      while (
        tokens[i + 1]?.type === 'punct' &&
        (SENTENCE_END.has(tokens[i + 1].text) || SENTENCE_CLOSERS.has(tokens[i + 1].text))
      )
        current.push(tokens[++i]);
      flush(token.text, behindDotted ? token.start : null);
    }
  }
  flush(null);
  return out;
}

/**
 * Offsets of the full stops behind a dotted token (a number, a single letter or a listed abbreviation) that end a sentence
 * in the cut of sentences(). For rules outside this module that read a sentence end on their own (DB-DE-DIALOG-0003).
 * @param {string} text
 * @param {((form: string) => string[]) | null} dictionaryTags
 * @returns {Set<number>}
 */
export function dottedSentenceEnds(text, dictionaryTags = null) {
  const ends = new Set();
  for (const sentence of sentences(tokenize(String(text)), dictionaryTags))
    if (sentence.dottedStop !== undefined) ends.add(sentence.dottedStop);
  return ends;
}

// Clauses: maximal runs of words between clause breaks or quote marks. Quoted spans of at most three words are
// mentions ("Das Wort „denn“ …") and are removed from analysis.
function clauses(sentence) {
  const out = [];
  let current = [];
  const flush = (boundary) => {
    if (current.length) out.push({ words: current, endBoundary: boundary });
    current = [];
  };
  const tokens = sentence.tokens;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'word' || token.type === 'number') {
      current.push(token);
      continue;
    }
    if (OPEN_QUOTES.has(token.text) || token.text === '”') {
      // Look ahead for a short quoted mention.
      let j = i + 1,
        words = 0;
      while (
        j < tokens.length &&
        !(tokens[j].type === 'punct' && (OPEN_QUOTES.has(tokens[j].text) || tokens[j].text === '”'))
      ) {
        if (tokens[j].type === 'word') words++;
        j++;
      }
      if (
        j < tokens.length &&
        words > 0 &&
        words <= 3 &&
        !tokens.slice(i + 1, j).some((t) => t.type === 'punct' && SENTENCE_END.has(t.text))
      ) {
        flush('quote');
        for (let k = i + 1; k < j; k++) if (tokens[k].type === 'word') tokens[k].mention = true;
        i = j;
        continue;
      }
      flush('quote');
      continue;
    }
    if (CLAUSE_BREAK.has(token.text) || token.text === '-') {
      flush(token.text);
      continue;
    }
    if (SENTENCE_END.has(token.text)) {
      flush(token.text);
      continue;
    }
    flush(token.text);
  }
  flush(null);
  for (const clause of out) clause.words = clause.words.filter((w) => !w.mention);
  return out.filter((c) => c.words.length);
}

// ------------------------------------------------------------------ morphology helpers
const FINITE = /^VER:(?:AUX:|MOD:)?([123]):(SIN|PLU):(PRÄ|PRT|KJ1|KJ2)/u;
const NONFINITE_VERB = /^(?:VER:(?:AUX:|MOD:)?(?:INF|PA1|PA2|EIZ)|PA2|PA1)/u;
const isFiniteTag = (tag) => FINITE.test(tag);
const finiteOf = (tag) => {
  const m = FINITE.exec(tag);
  return m ? { person: m[1], number: m[2], tense: m[3] } : null;
};

export function createGermanSyntaxChecker({ morphology, synthesis, reviewedRecords = [] } = {}) {
  if (!morphology?.lookup) throw new TypeError('morphology dictionary required');
  const dictionaryTags = dictionaryTagsOf(morphology);
  // Reviewed Draftbound records add analyses for words the external dictionary lacks (e.g. genre plurals).
  const reviewed = new Map();
  for (const record of reviewedRecords)
    for (const form of record.forms ?? []) {
      let tag = null;
      if (record.pos === 'noun' && form.number && form.case)
        tag = `SUB:${{ nominative: 'NOM', genitive: 'GEN', dative: 'DAT', accusative: 'AKK' }[form.case]}:${form.number === 'plural' ? 'PLU' : 'SIN'}:${{ masculine: 'MAS', feminine: 'FEM', neuter: 'NEU' }[form.gender] ?? 'ALG'}`;
      if (record.pos === 'verb' && form.person && form.number && form.tense)
        tag = `VER:${{ first: 1, second: 2, third: 3 }[form.person]}:${form.number === 'plural' ? 'PLU' : 'SIN'}:${{ present: 'PRÄ', past: 'PRT' }[form.tense] ?? 'PRÄ'}:REV`;
      if (!tag) continue;
      if (!reviewed.has(form.surface)) reviewed.set(form.surface, []);
      reviewed
        .get(form.surface)
        .push({ lemma: record.lemma, tag, status: record.status, regions: record.regions ?? [] });
    }

  function analyze(word, { sentenceInitial, language, settings, lexicon }) {
    const entry = lexicon ? resolveLexiconEntry(word.text, lexicon, language) : null;
    if (entry && ['world', 'project', 'personal'].includes(entry.source)) return { declared: true, analyses: [] };
    let analyses = morphology.lookup(word.text);
    if (sentenceInitial && /^\p{Lu}/u.test(word.text))
      analyses = [...analyses, ...morphology.lookup(word.text[0].toLowerCase() + word.text.slice(1))];
    const region = String(language).slice(3);
    for (const extra of reviewed.get(word.text) ?? []) {
      if (extra.regions.length && !extra.regions.includes(region)) continue;
      if (extra.status === 'genre-specific' && (settings.fantasyLexicon === false || lexicon?.fantasyEnabled === false))
        continue;
      analyses = [...analyses, { lemma: extra.lemma, tag: extra.tag }];
    }
    // Paket 10 (Punkt 7, Schweizer Schreibung): in de-CH steht „ss“ für „ß“. Ein Wort ohne jede Analyse wird mit „ß“ an einer oder
    // mehreren ss-Stellen nachgeschlagen (Spiegel von lexical/mod.rs, Funktion ch_ss_varianten; gleiche Reihenfolge und Mengen).
    if (region === 'CH' && analyses.length === 0 && word.text.includes('ss')) {
      const formen = schweizSsVarianten(word.text);
      if (sentenceInitial && /^\p{Lu}/u.test(word.text))
        formen.push(...schweizSsVarianten(word.text[0].toLowerCase() + word.text.slice(1)));
      for (const v of formen) analyses = [...analyses, ...morphology.lookup(v)];
    }
    return { declared: false, analyses };
  }

  // Paket 10 (Punkt 7): jede nichtleere Teilmenge der ss-Stellen (höchstens vier, nicht überlappend) wird durch „ß“ ersetzt.
  function schweizSsVarianten(text) {
    const stellen = [];
    for (let i = text.indexOf('ss'); i >= 0 && stellen.length < 4; i = text.indexOf('ss', i + 2)) stellen.push(i);
    const out = [];
    for (let maske = 1; maske < 2 ** stellen.length; maske++) {
      let s = '';
      let von = 0;
      stellen.forEach((p, k) => {
        if (maske & (1 << k)) {
          s += text.slice(von, p) + 'ß';
          von = p + 2;
        }
      });
      out.push(s + text.slice(von));
    }
    return out;
  }

  const hasTag = (w, re) => w.analyses.some((a) => re.test(a.tag));
  const finiteAnalyses = (w) => w.analyses.filter((a) => isFiniteTag(a.tag));
  // Unambiguously finite: at least one finite analysis and no non-finite verb, noun, adjective, article or pronoun reading.
  const clearlyFinite = (w) =>
    !w.declared &&
    finiteAnalyses(w).length > 0 &&
    !w.analyses.some((a) => NONFINITE_VERB.test(a.tag) || /^(?:SUB|ADJ|ART|PRO|EIG|ADV|KON|PRP|NEG|ZUS)/u.test(a.tag));
  const anyFinite = (w) => !w.declared && finiteAnalyses(w).length > 0;
  const lower = (w) => w.text.toLowerCase();
  // GR4: a subordinate clause must end in a clearly finite verb, or in an ambiguous plural/infinitive form after a
  // personal pronoun subject ("bis wir kommen"). "bis heute Abend hier bleiben", "während fünf Minuten sitzen" stay silent.
  const PERSONAL_SUBJECT = /^(?:ich|du|er|sie|es|wir|ihr|man)$/iu;
  // GR4: "bis", "während" and "ob" have prepositional readings: the clause must open with a subject-like word (pronoun,
  // article in the nominative, or a name), so "bis morgen", "bis dahin", "während fünf Minuten" stay silent.
  const clauseOpensWithSubject = (sub) => {
    const x = sub[0];
    if (!x) return false;
    if (PERSONAL_SUBJECT.test(x.text)) return true;
    // Possessives and demonstratives are excluded: the dictionary also lists nominative readings for "seiner", "ihrer", "dieser".
    return x.analyses.some((a) => /^(?:ART|PRO:(?:PER|IND)):(?:[A-Z]+:)?NOM/u.test(a.tag));
  };
  const clauseEndsFinite = (sub) => {
    const last = sub.at(-1);
    if (!last) return false;
    return clearlyFinite(last) || (anyFinite(last) && sub.slice(0, 2).some((x) => PERSONAL_SUBJECT.test(x.text)));
  };

  function forms(lemma, tag) {
    return synthesis?.forms ? synthesis.forms(lemma, tag) : [];
  }
  // Replace person/number in a finite tag and synthesize. Returns the unique surfaces only when all of them belong to
  // ONE lemma (spelling variants such as mache/mach or handele/handle are kept, at most three); several lemmas -> [].
  // Indicative readings win over subjunctive homographs ("liefen" PRT/KJ2 -> PRT).
  const preferredTense = (analyses) => {
    const tenses = new Set(analyses.map((a) => finiteOf(a.tag)?.tense));
    return ['PRÄ', 'PRT', 'KJ1', 'KJ2'].find((t) => tenses.has(t));
  };
  // `targetTense` (PRÄ/PRT/KJ1/KJ2) replaces the tense of the source analysis when given.
  function inflect(analyses, person, number, targetTense) {
    const out = new Set(),
      lemmas = new Set();
    for (const a of analyses) {
      // Reviewed Draftbound analyses (":REV") are evidence for the reading, not keys of the synthesis dictionary.
      const m = FINITE.exec(a.tag);
      if (!m || /:REV$/u.test(a.tag)) continue;
      const target = a.tag.replace(FINITE, (s) =>
        s.replace(/:[123]:(SIN|PLU):(PRÄ|PRT|KJ1|KJ2)$/u, (_, n, t) => `:${person}:${number}:${targetTense ?? t}`)
      );
      const produced = forms(a.lemma, target);
      if (produced.length) lemmas.add(a.lemma);
      for (const f of produced) out.add(f);
    }
    return lemmas.size === 1 && out.size <= 3 ? [...out] : [];
  }

  // dottedSentenceEndsInto (F4): a Set the caller passes to learn the cut of this checker; the offsets of dottedSentenceEnds() are
  // added to it, also when no rule of this module is allowed. The checker is the only holder of the dictionary on the engine side.
  function run(text, { language = 'de-AT', settings = {}, lexicon, allowedRules, dottedSentenceEndsInto } = {}) {
    if (!String(language).startsWith('de')) return [];
    if (dottedSentenceEndsInto instanceof Set)
      for (const offset of dottedSentenceEnds(text, dictionaryTags)) dottedSentenceEndsInto.add(offset);
    const enabled = (id) => {
      const r = RULE.get(id);
      if (!r || settings.disabledRules?.includes(id) || settings.disabledCategories?.includes(r.category)) return false;
      if (r.category === 'GRAMMAR' && settings.grammar === false) return false;
      return !allowedRules || allowedRules.has(id);
    };
    if (!GERMAN_SYNTAX_RULES.some((r) => enabled(r.id))) return [];
    const issues = [];
    const push = (id, word, message, replacements, confidence, extra = {}) => {
      if (!enabled(id) || issues.length >= 2000) return;
      const r = RULE.get(id);
      issues.push({
        ...r,
        ruleId: id,
        startOffset: word.start,
        endOffset: word.end,
        message,
        shortMessage: r.description,
        replacements,
        confidence,
        ...extra,
      });
    };
    const comma = (id, word, message, confidence) =>
      push(id, word, message, [`${word.text},`], confidence, { insertion: { offset: word.end, text: ',' } });

    for (const sentence of sentences(tokenize(String(text)), dictionaryTags)) {
      // The old per-focus-word scan asked only whether any later "sondern" exists.
      // One sentence-level position retains that exact predicate without rescanning.
      let lastSondernStart = -1;
      for (const token of sentence.tokens) {
        if (token.type === 'word' && token.text.toLowerCase() === 'sondern') lastSondernStart = token.start;
      }
      const isQuestion = sentence.terminal === '?';
      const cls = clauses(sentence);
      let first = true;
      for (const clause of cls)
        for (const w of clause.words) {
          Object.assign(w, analyze(w, { sentenceInitial: first, language, settings, lexicon }));
          first = false;
        }
      for (let ci = 0; ci < cls.length; ci++) {
        const words = cls[ci].words;
        const sentenceStart = ci === 0;
        let finiteBeforeFocus = false;
        for (let i = 1; i < words.length; i++) {
          // Equivalent to words.slice(0, i - 1).some(anyFinite), without repeated prefix copies.
          if (i > 1 && anyFinite(words[i - 2])) finiteBeforeFocus = true;
          const w = words[i],
            p = words[i - 1],
            lw = w.text;
          if (p.declared && w.declared) continue;
          // DB-DE-COMMA-0001: "denn" joining two main clauses.
          if (lw === 'denn' && !isQuestion) {
            const left = words.slice(0, i),
              right = words.slice(i + 1);
            const pl = lower(p);
            const particleContext =
              INTERROGATIVES.has(pl) ||
              ['geschweige', 'je', 'eher', 'als', 'wie', 'nun', 'so'].includes(pl) ||
              hasTag(p, /:KOM\b|:KOM:/u) ||
              (['sei', 'wäre'].includes(pl) && lower(words[i - 2] ?? { text: '' }) === 'es');
            if (!particleContext && left.length >= 2 && left.some(anyFinite) && startsMainOrSubClause(right, left))
              comma('DB-DE-COMMA-0001', p, 'Vor „denn“, das hier zwei Hauptsätze verbindet, steht ein Komma.', 0.86);
          }
          // DB-DE-COMMA-0002: "aber"/"jedoch" between clauses or coordinated adjectives.
          if ((lw === 'aber' || lw === 'jedoch') && !isQuestion) {
            const pl = lower(p),
              left = words.slice(0, i),
              right = words.slice(i + 1);
            if (['und', 'oder', 'sowie', 'nicht'].includes(pl) || INTERROGATIVES.has(pl)) continue;
            const reportingLeft = left.length && REPORTING.has(lower(left.at(-1))) && anyFinite(left.at(-1));
            if (!reportingLeft && left.length >= 2 && left.some(anyFinite) && startsMainClause(right, left))
              comma('DB-DE-COMMA-0002', p, `Vor „${lw}“, das hier zwei Sätze verbindet, steht ein Komma.`, 0.8);
            else if (left.length >= 2 && left.some(anyFinite) && parallelContrast(p, right, words.slice(0, i - 1)))
              comma('DB-DE-COMMA-0002', p, `Vor „${lw}“ zwischen gegensätzlichen Eigenschaften steht ein Komma.`, 0.78);
          }
          // DB-DE-COMMA-0003: "sondern" after a negation.
          if (lw === 'sondern' && !['und', 'oder'].includes(lower(p))) {
            const before = cls
              .slice(0, ci)
              .flatMap((c) => c.words)
              .concat(words.slice(0, i));
            if (before.some((x) => NEGATION.test(x.text.toLowerCase())))
              comma('DB-DE-COMMA-0003', p, 'Vor „sondern“ steht ein Komma.', 0.9);
          }
          // DB-DE-COMMA-0004: missing comma before a subordinate clause.
          const guarded = (GUARDED_SUBJUNCTIONS.has(lw) && hasTag(w, /^KON:UNT/u)) || INDIRECT_QUESTION_WORDS.has(lw);
          // GR4: fixed expressions and "wann immer" stay silent; indirect-question words are not commas in a direct question.
          const silentIntro =
            FIXED_INTRODUCERS.get(lower(p))?.includes(lw) === true ||
            lower(p) === 'jedesmal' ||
            (INDIRECT_QUESTION_WORDS.has(lw) && (isQuestion || lower(words[i + 1] ?? { text: '' }) === 'immer'));
          // The focus word belongs to the main clause (§ 73 E5); only then the KON/PRP guard and the NO_COMMA list are bypassed.
          const focusMain =
            isFocusWord(lower(p)) &&
            focusBelongsToMainClause(words, i, lw, lastSondernStart > w.start, finiteBeforeFocus);
          // Two-word introducers ("vor allem weil", "nicht zuletzt weil") take the comma before the whole expression: silent.
          const twoWord = `${lower(words[i - 2] ?? { text: '' })} ${lower(p)}`;
          // Not after an article/pronoun (relative clause: "der bis 1963 tätig war"), not after "erst recht", and
          // interrogatives never after a preposition ("ab wann", "seit wann").
          if (
            guarded &&
            !silentIntro &&
            (!NO_COMMA_BEFORE_SUBJUNCTION.has(lower(p)) || focusMain) &&
            !(hasTag(p, /^(?:PRP|KON)/u) && !hasTag(p, /^ZUS/u) && !focusMain) &&
            !INTERROGATIVES.has(lower(p)) &&
            !TWO_WORD_INTRODUCERS.has(twoWord) &&
            !hasTag(p, /^(?:ART|PRO)/u) &&
            !(lower(p) === 'recht' && lower(words[i - 2] ?? { text: '' }) === 'erst') &&
            !(INDIRECT_QUESTION_WORDS.has(lw) && hasTag(p, /^PRP/u))
          ) {
            const sub = words.slice(i + 1);
            const ok =
              sub.length >= 2 &&
              anyFinite(sub.at(-1)) &&
              (!CLAUSE_END_REQUIRED.has(lw) || clauseEndsFinite(sub)) &&
              (!['bis', 'während'].includes(lw) || clauseOpensWithSubject(sub)) &&
              !sub.some((x) => x.analyses.some((a) => /^KON:NEB/u.test(a.tag))) &&
              !sub.slice(0, -1).some((x) => SAFE_SUBJUNCTIONS.has(x.text) || GUARDED_SUBJUNCTIONS.has(x.text)) &&
              !(
                ['während', 'bis'].includes(lw) &&
                sub[0].analyses.some((a) => /^(?:PRP|ART:DEF:GEN|ART:IND:GEN)/u.test(a.tag))
              ) &&
              !(lw === 'damit' && anyFinite(p)) &&
              !(TEMPORAL_SUBJUNCTIONS.has(lw) && (TIME_MEASURE.test(p.text) || TIME_ADVERBS.has(lower(p))));
            if (ok) comma('DB-DE-COMMA-0004', p, `Vor dem Nebensatz mit „${lw}“ steht ein Komma.`, 0.8);
          }
          if (
            SAFE_SUBJUNCTIONS.has(lw) &&
            !silentIntro &&
            hasTag(w, /^KON:UNT/u) &&
            (!NO_COMMA_BEFORE_SUBJUNCTION.has(lower(p)) || focusMain) &&
            !(hasTag(p, /^(?:PRP|KON)/u) && !hasTag(p, /^ZUS/u) && !focusMain) &&
            !TWO_WORD_INTRODUCERS.has(twoWord) &&
            // "drei Tage nachdem", "kurz bevor", "zum Beispiel weil": the comma belongs before the whole expression.
            !(TEMPORAL_SUBJUNCTIONS.has(lw) && (TIME_MEASURE.test(p.text) || TIME_ADVERBS.has(lower(p)))) &&
            !(lower(p) === 'beispiel' && lower(words[i - 2] ?? { text: '' }) === 'zum')
          ) {
            const sub = words.slice(i + 1);
            if (
              sub.length >= 2 &&
              anyFinite(sub.at(-1)) &&
              (lw !== 'ob' || (clauseEndsFinite(sub) && clauseOpensWithSubject(sub))) &&
              !sub.slice(0, -1).some((x) => SAFE_SUBJUNCTIONS.has(x.text))
            )
              comma('DB-DE-COMMA-0004', p, `Vor dem Nebensatz mit „${lw}“ steht ein Komma.`, 0.84);
          }
          // DB-DE-COMMA-0006: um/ohne/(an)statt + zu-infinitive without comma.
          if (
            INFINITIVE_INTRODUCERS.has(lw) &&
            infinitiveIntroducerAt(
              words,
              i,
              cls.slice(0, ci).flatMap((c) => c.words)
            )
          ) {
            const rest = words.slice(i + 1);
            const end = zuInfinitiveEnd(rest);
            if (end >= 0 && end === rest.length - 1 && cleanInfinitiveGroup(rest.slice(0, end + 1)))
              comma('DB-DE-COMMA-0006', p, `Vor der Infinitivgruppe mit „${lw}“ steht ein Komma.`, 0.85);
          }
        }
        // DB-DE-COMMA-0005 and the closing comma after a fronted infinitive group (DB-DE-COMMA-0006).
        const head = words[0];
        if (
          head &&
          (sentenceStart || cls[ci - 1]?.endBoundary === 'quote') &&
          LEADING_SUBJUNCTIONS.has(head.text.toLowerCase()) &&
          hasTag(head, /^KON:UNT/u) &&
          clauseOpensWithSubject(words.slice(1))
        ) {
          for (let i = 2; i < words.length - 1; i++)
            if (finiteBoundary(words, i)) {
              comma(
                'DB-DE-COMMA-0005',
                words[i],
                'Nach dem vorangestellten Nebensatz steht vor dem Hauptsatz ein Komma.',
                0.83
              );
              break;
            }
        }
        if (
          head &&
          INFINITIVE_INTRODUCERS.has(head.text.toLowerCase()) &&
          !(head.text.toLowerCase() === 'um' && isTimeOrMeasure(words, 1))
        ) {
          const end = zuInfinitiveEnd(words.slice(1));
          // "müssen" is also an infinitive: a finite reading followed by a nominative subject is the main verb (verb-second).
          const mainVerb = end >= 0 ? words[end + 2] : undefined;
          const verbSecond =
            !!mainVerb &&
            (clearlyFinite(mainVerb) ||
              (anyFinite(mainVerb) &&
                !mainVerb.declared &&
                !/^\p{Lu}/u.test(mainVerb.text) &&
                nominativeAt(words, end + 3)));
          if (end >= 0 && verbSecond && cleanInfinitiveGroup(words.slice(1, end + 2)))
            comma(
              'DB-DE-COMMA-0006',
              words[end + 1],
              'Nach der vorangestellten Infinitivgruppe steht ein Komma.',
              0.83
            );
        }
        agreement(words, sentenceStart, cls[ci - 1]?.endBoundary, push, isQuestion);
      }
    }
    return issues;
  }

  // Length of one front-field constituent at the start of `ws` (0 if none): personal/demonstrative/indefinite pronoun,
  // declared or proper name, single adverb or negation, noun phrase [det] [adj]* noun, or preposition + noun phrase.
  function constituent(ws) {
    const x = ws[0];
    if (!x) return 0;
    if (x.declared || x.analyses.some((a) => /^EIG/u.test(a.tag))) {
      let k = 1;
      while (ws[k] && (ws[k].declared || ws[k].analyses.some((a) => /^EIG/u.test(a.tag)))) k++;
      return k;
    }
    if (x.analyses.some((a) => /^PRO:(?:PER|DEM|IND):NOM/u.test(a.tag)) && !/^\p{Lu}/u.test(ws[1]?.text ?? ''))
      return 1;
    // Noun head: a capitalized noun reading, or an unknown capitalized word (typically a compound noun) that is not
    // the first word of the right side's own sentence.
    const nounAt = (k) =>
      ws[k] &&
      /^\p{Lu}/u.test(ws[k].text) &&
      !ws[k].declared &&
      (ws[k].analyses.some((a) => /^SUB/u.test(a.tag)) || ws[k].analyses.length === 0);
    const bareNp = (start) => {
      let k = start;
      if (ws[k] && ws[k].analyses.some((a) => /^(?:ART|PRO:(?:POS|DEM|IND))/u.test(a.tag))) k++;
      while (ws[k] && ws[k].analyses.some((a) => /^ADJ/u.test(a.tag)) && !/^\p{Lu}/u.test(ws[k].text)) k++;
      return nounAt(k) ? k + 1 : 0;
    };
    // NP with up to two attached prepositional/genitive attributes: "die Luft im Zimmer", "das Haus des Nachbarn".
    const np = (start) => {
      let end = bareNp(start);
      if (!end) return 0;
      for (let n = 0; n < 2 && ws[end]; n++) {
        if (ws[end].analyses.some((a) => /^PRP/u.test(a.tag)) && !ws[end].analyses.some((a) => /^ZUS/u.test(a.tag))) {
          const pp = bareNp(end + 1);
          if (!pp) break;
          end = pp;
          continue;
        }
        if (ws[end].analyses.some((a) => /^(?:ART|PRO:POS):GEN/u.test(a.tag))) {
          const gen = bareNp(end);
          if (!gen) break;
          end = gen;
          continue;
        }
        break;
      }
      return end;
    };
    if (x.analyses.some((a) => /^PRP/u.test(a.tag))) {
      // Preposition + personal pronoun ("hinter ihm") or + noun phrase.
      if (ws[1]?.analyses.some((a) => /^PRO:PER:(?:DAT|AKK)/u.test(a.tag))) return 2;
      return np(1);
    }
    const n = np(0);
    if (n) return n;
    if (x.analyses.some((a) => /^(?:ADV|NEG)/u.test(a.tag)) && !x.analyses.some((a) => /^VER/u.test(a.tag))) return 1;
    return 0;
  }
  function startsMainClause(right, left = []) {
    // A new main clause: exactly one front-field constituent followed by a finite verb (verb-second).
    const k = constituent(right);
    const verb = right[k];
    if (!k || !verb || verb.declared || !anyFinite(verb) || /^\p{Lu}/u.test(verb.text)) return false;
    // An infinitive-ambiguous form (e.g. "bleiben") after a modal/auxiliary on the left belongs to the left clause.
    if (
      verb.analyses.some((a) => /^VER:(?:AUX:|MOD:)?INF/u.test(a.tag)) &&
      left.some((x) => x.analyses.some((a) => /^VER:(?:AUX|MOD):/u.test(a.tag)))
    )
      return false;
    return true;
  }
  // § 73 E5: a focus word directly before a subjunction belongs to the main clause when the comma follows it.
  // MAIN_CLAUSE_FOCUS ("Ich glaube nicht, dass …"): a finite verb must precede it in the same clause.
  // COMPLEMENT_FOCUS ("Ich weiß nur, dass …"): only with dass/ob/indirect question word and a complement-taking finite
  // verb directly before the focus word; "auch wenn" / "nur wenn" keep the comma before the whole expression (silent).
  // laterSondern: "nicht weil …, sondern weil …" is a correlative pair; the comma position is not clear -> false.
  function focusBelongsToMainClause(words, i, lw, laterSondern, hasFiniteBeforeFocus) {
    const pl = lower(words[i - 1]);
    if (MAIN_CLAUSE_FOCUS.has(pl)) return hasFiniteBeforeFocus && !(pl === 'nicht' && laterSondern);
    if (COMPLEMENT_FOCUS.has(pl)) {
      const verb = words[i - 2];
      return (
        (lw === 'dass' || lw === 'ob' || INDIRECT_QUESTION_WORDS.has(lw)) &&
        !!verb &&
        !verb.declared &&
        verb.analyses.some((a) => COMPLEMENT_VERBS.has(a.lemma) && isFiniteTag(a.tag))
      );
    }
    return false;
  }
  // "ist heiß aber köstlich": a finite copula (optionally followed by up to two adverbs/negations) makes p a predicative
  // adjective, even if p also has a finite verb reading.
  function copulaBefore(before) {
    let k = before.length - 1,
      skipped = 0;
    while (
      k >= 0 &&
      skipped < 2 &&
      before[k].analyses.length &&
      before[k].analyses.every((a) => /^(?:ADV|NEG)/u.test(a.tag))
    ) {
      k--;
      skipped++;
    }
    const v = before[k];
    return (
      !!v &&
      !v.declared &&
      !/^\p{Lu}/u.test(v.text) &&
      v.analyses.some((a) => COPULAS.has(a.lemma) && isFiniteTag(a.tag))
    );
  }
  // Nominative article, personal/demonstrative pronoun or noun directly at words[k] (subject of a verb-second clause).
  // subjectAt() is kept for its existing callers; it does not match "ART:DEF:NOM".
  const nominativeAt = (words, k) =>
    !!words[k] && words[k].analyses.some((a) => /^(?:ART|PRO:(?:PER|DEM|IND|POS)|SUB):(?:[A-Z]+:)?NOM/u.test(a.tag));
  // "X aber/jedoch Y" at the end of a clause with X and Y of the same kind (adjective/adverbial adjective or noun),
  // optionally with up to two adverbs/negations before Y: "heiß aber köstlich", "lang aber nie langweilig",
  // "oft Fisch aber selten Fleisch". Y must end the clause segment and nothing in it may be a clear finite verb.
  function parallelContrast(p, right, before = []) {
    if (!right.length || right.length > 3 || right.some(clearlyFinite) || right.some((x) => x.declared) || p.declared)
      return false;
    const kind = (w) => {
      if (/^\p{Lu}/u.test(w.text))
        return w.analyses.some((a) => /^SUB/u.test(a.tag)) || w.analyses.length === 0 ? 'SUB' : null;
      if (w.analyses.some((a) => /^(?:ADJ|PA2):PRD/u.test(a.tag))) return 'ADJ';
      return null;
    };
    const head = right.at(-1),
      pk = kind(p),
      hk = kind(head);
    if (!pk || pk !== hk) return false;
    if (
      pk === 'ADJ' &&
      finiteAnalyses(p).length &&
      !p.analyses.every((a) => !isFiniteTag(a.tag) || /:IMP/u.test(a.tag)) &&
      !copulaBefore(before)
    )
      return false;
    return right
      .slice(0, -1)
      .every(
        (x) =>
          x.analyses.some((a) => /^(?:ADV|NEG)/u.test(a.tag) || (/^PRO:IND:/u.test(a.tag) && /^kein/u.test(x.text))) &&
          !/^\p{Lu}/u.test(x.text)
      );
  }
  // Verbs that take a bare infinitive ("kommen wollen", "laufen gehen", "liegen lassen"): an infinitive-ambiguous form
  // before them belongs to the same verb cluster.
  const takesInfinitive = (w) => w.analyses.some((a) => /^VER:MOD:/u.test(a.tag) || BARE_INFINITIVE_VERBS.has(a.lemma));
  const subjectAt = (words, k) =>
    !!words[k] &&
    words[k].analyses.some((a) => /^PRO:(?:PER|IND|DEM):NOM/u.test(a.tag) || /^(?:ART|PRO:POS):[A-Z]*NOM/u.test(a.tag));
  // End of a fronted subordinate clause: its finite verb words[i] directly followed by the main clause's finite verb.
  function finiteBoundary(words, i) {
    const a = words[i],
      b = words[i + 1];
    if (!a || !b || /^\p{Lu}/u.test(a.text) || /^\p{Lu}/u.test(b.text) || a.declared || b.declared || a.elided)
      return false;
    // GR4: an adjective or adverb reading ("Wenn ich es mir recht überlege", "Da es heiß war") is not a finite verb here.
    if (a.analyses.some((x) => /^(?:ADJ|ADV)/u.test(x.tag))) return false;
    if (
      !anyFinite(b) ||
      !(
        nominativeAt(words, i + 2) ||
        subjectAt(words, i + 2) ||
        (words[i + 2]?.text === 'sich' && nominativeAt(words, i + 3))
      ) ||
      !anyFinite(a)
    )
      return false;
    // GR4: a participle reading is not the finite boundary ("Als besonders gefährdet gelten …"); nor an article or possessive
    // reading ("Wenn ich eine heiße Dusche nehme", "Seit ich meine Identität …").
    if (a.analyses.some((x) => /^(?:PA2|ART|PRO|PRP|KON)/u.test(x.tag))) return false;
    // A participle/infinitive followed by an auxiliary, or a zu-infinitive, is a verb cluster INSIDE the subordinate
    // clause ("bekommen hatte", "ausverkauft sind", "zu finden ist"), not the boundary between two clauses.
    const aNonFinite = a.analyses.some((x) => /^(?:VER:(?:AUX:|MOD:)?(?:INF|EIZ|PA2)|PA2)/u.test(x.tag));
    if (aNonFinite && b.analyses.some((x) => /^VER:AUX:/u.test(x.tag))) return false;
    if (words[i - 1]?.text === 'zu') return false;
    const aInfinitive = a.analyses.some((x) => /^VER:(?:AUX:|MOD:)?(?:INF|EIZ)/u.test(x.tag));
    // An infinitive-ambiguous form before a verb that takes a bare infinitive ("laufen gehen") is one cluster; and if
    // another finite verb follows b ("zum ausweinen suchst ist"), the boundary lies at the later pair.
    if (aInfinitive && words[i + 2] && anyFinite(words[i + 2]) && !/^\p{Lu}/u.test(words[i + 2].text)) return false;
    return !aInfinitive || (clearlyFinite(b) && !takesInfinitive(b));
  }
  function startsMainOrSubClause(right, left = []) {
    if (startsMainClause(right, left)) return true;
    return (
      right.length >= 3 &&
      LEADING_SUBJUNCTIONS.has(right[0].text) &&
      hasTag(right[0], /^KON:UNT/u) &&
      anyFinite(right.at(-1))
    );
  }
  // "um/ohne/(an)statt" introduces an infinitive clause only if it is not a preposition object ("sich um", "Sorgen um",
  // "um 8 Uhr", "rund um") and no earlier verb could govern the zu-infinitive (versuchen, beginnen, scheinen, haben …).
  function infinitiveIntroducerAt(words, i, earlierClauses) {
    const p = words[i - 1],
      next = words[i + 1],
      u = words[i].text;
    if (!p || hasTag(p, /^(?:PRP|KON)/u) || ['und', 'oder', 'rund', 'genau', 'gerade'].includes(lower(p))) return false;
    if (REFLEXIVES.has(lower(p))) return false;
    if (u === 'um' && (!next || isTimeOrMeasure(words, i + 1) || PREP_UM_NOUNS.has(p.text))) return false;
    const leftContext = [...earlierClauses, ...words.slice(0, i)];
    if (leftContext.some((x) => INFINITIVE_INTRODUCERS.has(lower(x)))) return false;
    if (leftContext.some((x) => x.analyses.some((a) => ZU_GOVERNORS.has(a.lemma) && /^(?:VER|SUB)/u.test(a.tag))))
      return false;
    return true;
  }
  // The group between the introducer and its zu-infinitive contains no finite verb and no coordination.
  function cleanInfinitiveGroup(group) {
    return !group
      .slice(0, -1)
      .some(
        (x) =>
          x.analyses.some((a) => /^KON:NEB/u.test(a.tag)) || clearlyFinite(x) || INFINITIVE_INTRODUCERS.has(lower(x))
      );
  }
  function zuInfinitiveEnd(words) {
    for (let k = 0; k < words.length; k++) {
      if (hasTag(words[k], /^VER:(?:AUX:|MOD:)?EIZ/u)) return k;
      if (words[k].text === 'zu' && words[k + 1] && hasTag(words[k + 1], /^VER:(?:AUX:|MOD:)?INF/u)) return k + 1;
    }
    return -1;
  }

  // ---------------------------------------------------------------- agreement
  function npNumber(np) {
    // np: determiner?, adjectives*, noun. Intersect NOM analyses for number and gender.
    const noun = np.at(-1);
    if (noun.declared || !/^\p{Lu}/u.test(noun.text)) return null;
    const nounTags = noun.analyses.filter((a) => /^SUB:NOM:(SIN|PLU):/u.test(a.tag));
    if (!nounTags.length || noun.analyses.some((a) => /^(?:EIG|VER)/u.test(a.tag))) return null;
    let options = nounTags.map((a) => {
      const [, , num, gen] = a.tag.split(':');
      return `${num}:${gen}`;
    });
    for (const part of np.slice(0, -1)) {
      const nom = part.analyses
        .filter((a) => /^(?:ART|PRO:(?:POS|DEM|IND)|ADJ):NOM:/u.test(a.tag))
        .map((a) => {
          const f = a.tag.split(':');
          const i = f.indexOf('NOM');
          return `${f[i + 1]}:${f[i + 2]}`;
        });
      if (!nom.length) return null;
      options = options.filter((o) =>
        nom.some((n) => n === o || (n.endsWith(':ALG') && n.startsWith(o.split(':')[0])))
      );
    }
    const numbers = new Set(options.map((o) => o.split(':')[0]));
    return numbers.size === 1 ? [...numbers][0] : null;
  }
  /**
   * Closed class of subjunctions that open a subordinate clause unambiguously (the lists of the comma rule). The safe ones only
   * subordinate; the guarded ones count only when a subject follows (adverb and preposition uses: "seitdem"). Homographs such as
   * "bis", "während", "seit", "als", "wie", "da" and "damit" never count.
   */
  const SAFE_CLOSING_SUBJUNCTIONS = new Set([
    'dass',
    'falls',
    'nachdem',
    'ob',
    'obgleich',
    'obschon',
    'obwohl',
    'sodass',
    'sofern',
    'weil',
    'wenngleich',
  ]);
  const GUARDED_CLOSING_SUBJUNCTIONS = new Set(['bevor', 'ehe', 'seitdem', 'sobald', 'solange', 'wenn']);
  const closingSubjunction = (words, k) => {
    const w = words[k];
    if (w.declared || !w.analyses.some((a) => a.tag.startsWith('KON:UNT'))) return false;
    const form = w.text.toLowerCase().replace(/ß/gu, 'ss');
    return (
      SAFE_CLOSING_SUBJUNCTIONS.has(form) ||
      (GUARDED_CLOSING_SUBJUNCTIONS.has(form) && clauseOpensWithSubject(words.slice(k + 1)))
    );
  };
  /**
   * Length of the word run that counts as the main clause for the agreement check: the subjunction behind the first word with a
   * finite reading closes it like a comma would (the subjunction stays as the last word). Without one, or when a subordinating reading stands
   * before it (leading or nested subordinate clause, homograph like "als"), the whole run counts.
   */
  function mainClauseLength(words) {
    const finite = words.findIndex((x) => finiteAnalyses(x).length > 0 && !/^\p{Lu}/u.test(x.text));
    if (finite < 0) return words.length;
    const close = words.findIndex((_, k) => k > finite && closingSubjunction(words, k));
    if (close < 0 || words.slice(0, close).some((x) => x.analyses.some((a) => a.tag.startsWith('KON:UNT'))))
      return words.length;
    return close + 1;
  }
  function subjectAfterVerb(rest) {
    for (let k = 0; k < rest.length; k++) {
      const x = rest[k];
      if (x.declared) return true;
      if (x.analyses.some((a) => /^PRO:(?:PER|IND|DEM):NOM/u.test(a.tag) || /^EIG:NOM/u.test(a.tag))) return true;
      if (x.analyses.some((a) => /^(?:ART|PRO:POS|PRO:DEM|PRO:IND):NOM/u.test(a.tag))) {
        const prev = rest[k - 1];
        if (!prev || !prev.analyses.some((a) => /^PRP/u.test(a.tag))) return true;
      }
      if (
        x.analyses.some((a) => /^SUB:NOM/u.test(a.tag)) &&
        !rest[k - 1]?.analyses.some((a) => /^(?:PRP|ART|PRO|ADJ)/u.test(a.tag))
      )
        return true;
    }
    return false;
  }
  function agreement(clauseWords, sentenceStart, previousBoundary, push, isQuestion) {
    const words = clauseWords;
    if (!words.length) return;
    // DB-DE-AGREE-0001: [Det] [Adj]* Noun + finite verb at clause start.
    if (sentenceStart || previousBoundary === ':' || previousBoundary === 'quote') {
      // NN-K (rule version 3): an unambiguous subjunction behind the finite verb ends the main clause, with or without a comma
      // ("Die Kinder läuft heim weil es regnet"). The subordinate clause is not a continuation of the main clause (subject after the verb).
      const words = clauseWords.slice(0, mainClauseLength(clauseWords));
      for (let n = 0; n < Math.min(words.length - 1, 5); n++) {
        if (
          !/^\p{Lu}/u.test(words[n].text) ||
          (n > 0 &&
            !words.slice(0, n).every((x) => x.analyses.some((a) => /^(?:ART|PRO:(?:POS|DEM|IND)|ADJ)/u.test(a.tag))))
        )
          continue;
        if (!words[n].analyses.some((a) => /^SUB:NOM/u.test(a.tag))) continue;
        const np = words.slice(0, n + 1),
          verb = words[n + 1];
        if (!verb || !clearlyFinite(verb) || /^\p{Lu}/u.test(verb.text)) break;
        const number = npNumber(np);
        if (!number || verb.elided) break;
        const fin = finiteAnalyses(verb);
        // Only 1st/2nd-person forms ("Ihr Mädchen seid …"): the noun phrase can be a vocative or apposition.
        if (!fin.some((a) => finiteOf(a.tag).person === '3')) break;
        if (fin.some((a) => finiteOf(a.tag).number === number && finiteOf(a.tag).person === '3')) break;
        if (subjectAfterVerb(words.slice(n + 2)) || isQuestion) break;
        const fix = inflect(fin, '3', number, preferredTense(fin));
        if (!fix.length) break;
        push(
          'DB-DE-AGREE-0001',
          verb,
          `Zum Subjekt „${np.map((x) => x.text).join(' ')}“ passt die ${number === 'PLU' ? 'Mehrzahl' : 'Einzahl'} „${fix[0]}“.`,
          fix,
          0.9
        );
        break;
      }
      // Coordinated subject "NP und NP" + 3rd person singular verb -> plural ("Der Ork und der Zwerg streitet").
      // Not for distributive determiners (jeder/kein/mancher), which may keep the singular.
      const und = words.findIndex((x, k) => k > 0 && k < 5 && x.text === 'und');
      if (und > 0) {
        const conjunct = (from, to) => {
          const part = words.slice(from, to);
          if (!part.length || part.length > 4 || part.some((x) => /^(?:jed|kein|manch)/u.test(x.text.toLowerCase())))
            return false;
          const head = part.at(-1);
          if (!/^\p{Lu}/u.test(head.text)) return false;
          if (head.declared || head.analyses.some((a) => /^EIG/u.test(a.tag))) return part.length === 1;
          return (
            head.analyses.some((a) => /^SUB:NOM/u.test(a.tag)) &&
            part.slice(0, -1).every((x) => x.analyses.some((a) => /^(?:ART|PRO:(?:POS|DEM)|ADJ):NOM/u.test(a.tag)))
          );
        };
        for (let end = und + 2; end < Math.min(words.length - 1, und + 6); end++) {
          const verb = words[end];
          if (!clearlyFinite(verb) || /^\p{Lu}/u.test(verb.text)) continue;
          if (!conjunct(0, und) || !conjunct(und + 1, end) || isQuestion || verb.elided) break;
          const fin = finiteAnalyses(verb);
          if (
            !fin.every((a) => finiteOf(a.tag).person === '3' && finiteOf(a.tag).number === 'SIN') &&
            !fin.some((a) => finiteOf(a.tag).person === '3' && finiteOf(a.tag).number === 'SIN')
          )
            break;
          if (
            fin.some((a) => finiteOf(a.tag).person === '3' && finiteOf(a.tag).number === 'PLU') ||
            subjectAfterVerb(words.slice(end + 1))
          )
            break;
          const fix = inflect(fin, '3', 'PLU', preferredTense(fin));
          if (fix.length)
            push(
              'DB-DE-AGREE-0001',
              verb,
              `Zwei durch „und“ verbundene Subjekte verlangen meist die Mehrzahl „${fix[0]}“.`,
              fix,
              0.82
            );
          break;
        }
      }
    }
    // DB-DE-AGREE-0002: ich/du/er/wir directly before or after a clearly finite verb.
    const PRON = { ich: ['1', 'SIN'], du: ['2', 'SIN'], er: ['3', 'SIN'], wir: ['1', 'PLU'], ihr: ['2', 'PLU'] };
    for (let i = 0; i < words.length; i++) {
      const spec = PRON[words[i].text.toLowerCase()];
      if (!spec || words[i].declared) continue;
      // "ihr" is also a possessive and a dative pronoun: only clause-initial directly before a lowercase verb.
      // ... and not when a personal subject pronoun follows the verb ("Ihr brauchst du nicht helfen": dative "ihr").
      if (
        words[i].text.toLowerCase() === 'ihr' &&
        (i !== 0 ||
          !words[1] ||
          /^\p{Lu}/u.test(words[1].text) ||
          words.slice(2, 4).some((x) => /^(?:du|er|sie|es|ich|wir|man)$/iu.test(x.text)))
      )
        continue;
      // Coordinated subjects ("du und Maria", "ich oder er") take other verb forms.
      if (
        ['und', 'oder', 'sowie'].includes(words[i + 1]?.text) ||
        ['und', 'oder', 'sowie'].includes(words[i - 1]?.text)
      )
        continue;
      const candidates = [];
      // A clause-initial pronoun counts only after a real clause start (not after "/", "(" or a dash: "Ich/wir wünsche/n").
      if (i === 0 && (sentenceStart || [',', ';', ':', 'quote'].includes(previousBoundary)))
        candidates.push(words[i + 1]);
      if (i === 1 || (i >= 1 && clearlyFinite(words[i - 1]) && i - 1 <= 2)) candidates.push(words[i - 1]);
      for (const verb of candidates) {
        if (!verb || verb.elided || !clearlyFinite(verb) || (/^\p{Lu}/u.test(verb.text) && verb !== words[0])) continue;
        const fin = finiteAnalyses(verb);
        // GR4: "Ihr wurde/gefiel/fehlten …" is the dative "ihr" (to her) when the verb has a third-person reading.
        if (words[i].text.toLowerCase() === 'ihr' && i === 0 && fin.some((a) => finiteOf(a.tag).person === '3'))
          continue;
        // GR4: a pronoun after a verb that is itself a subject of a clause ("Ich denke du bist", "Du denkst ich hätte") or an
        // imperative inversion ("Geh du", "So gehe du doch") is not a verb-person error.
        if (
          verb === words[i - 1] &&
          ((i >= 2 && (PERSONAL_SUBJECT.test(words[i - 2].text) || words[i - 2].text.toLowerCase() === 'das')) ||
            (spec[0] === '2' && fin.some((a) => finiteOf(a.tag).person === '1')))
        )
          continue;
        if (
          fin.some((a) => {
            const f = finiteOf(a.tag);
            return f.person === spec[0] && f.number === spec[1];
          })
        )
          continue;
        const fix = inflect(fin, spec[0], spec[1], preferredTense(fin));
        if (!fix.length) continue;
        push('DB-DE-AGREE-0002', verb, `Zu „${words[i].text}“ passt die Verbform „${fix[0]}“.`, fix, 0.88);
      }
    }
    // DB-DE-AGREE-0003: V1 ... und/oder V2 (no own subject) with disagreeing person/number.
    for (let i = 1; i < words.length - 1; i++) {
      if (!['und', 'oder'].includes(words[i].text)) continue;
      const v2 = words[i + 1];
      // An infinitive-ambiguous v2 ("und öffnen") counts only if nothing on the left could govern an infinitive and
      // the word before "und" is not itself an infinitive ("schließen und öffnen").
      const v2ok =
        clearlyFinite(v2) ||
        (anyFinite(v2) &&
          !v2.declared &&
          !/^\p{Lu}/u.test(v2.text) &&
          !words.slice(0, i).some((x) => anyFinite(x) && takesInfinitive(x)) &&
          !words[i - 1].analyses.some((a) => /^VER:(?:AUX:|MOD:)?INF/u.test(a.tag)));
      if (!v2ok) continue;
      // GR4: a determiner or number after "und"/"oder" starts a coordinated noun phrase ("eine Katze und einen Hund"); an
      // adjective or participle is a predicate ("ist klug und begabt"); a second subject makes a separate clause.
      const ownSubject =
        words[i + 2] &&
        words[i + 2].analyses.some((a) => /^(?:ART|PRO:(?:PER|DEM|IND|POS)):(?:[A-Z]+:)?NOM/u.test(a.tag));
      // "und bleiben muss" (modal cluster), "und vermittelst" (preposition), "gang und gäbe" (idiom) are not coordinated verbs.
      const modalAfter = !!words[i + 2] && words[i + 2].analyses.some((a) => /^VER:(?:AUX|MOD):/u.test(a.tag));
      if (
        DETERMINER_LIKE.test(v2.text.toLowerCase()) ||
        v2.analyses.some((a) => /^(?:ADJ|ADV|PA2|PRP|KON|PRO)/u.test(a.tag)) ||
        ownSubject ||
        modalAfter ||
        words[i - 1]?.text === 'gang'
      )
        continue;
      let v1 = null;
      // GR4: an adjective or adverb reading ("halt", "recht") is not the first verb.
      for (let k = i - 1; k >= 0; k--)
        if (clearlyFinite(words[k]) && !words[k].analyses.some((a) => /^(?:ADJ|ADV)/u.test(a.tag))) {
          v1 = words[k];
          break;
        }
      if (!v1 || words.slice(words.indexOf(v1) + 1, i).some((x) => x.analyses.some((a) => /^KON:UNT/u.test(a.tag))))
        continue;
      // GR4: a copula with a predicate after "und" at the end of the clause ("Ich bin müde und demotiviert.") is not a second verb.
      if (!words[i + 2] && v1.analyses.some((a) => a.lemma === 'sein')) continue;
      const p1 = new Set(
        finiteAnalyses(v1).map((a) => {
          const f = finiteOf(a.tag);
          return `${f.person}:${f.number}`;
        })
      );
      const p2 = finiteAnalyses(v2).map((a) => finiteOf(a.tag));
      if (p2.some((f) => p1.has(`${f.person}:${f.number}`))) continue;
      const numbers = new Set([...p1].map((s) => s.split(':')[1]));
      if (numbers.size !== 1) continue;
      const number = [...numbers][0];
      // Plural forms are identical for 1st and 3rd person; singular needs a known person. A personal pronoun next to
      // v1 ("Er schloss", "schloss er") fixes the person.
      let persons = new Set([...p1].map((s) => s.split(':')[0]));
      const v1Index = words.indexOf(v1);
      const neighbour = [words[v1Index - 1], words[v1Index + 1]]
        .map((x) => x && PRON[x.text.toLowerCase()])
        .find(Boolean);
      if (neighbour && neighbour[1] === number && persons.has(neighbour[0])) persons = new Set([neighbour[0]]);
      const t1 = preferredTense(finiteAnalyses(v1)),
        t2 = preferredTense(finiteAnalyses(v2));
      const fixFor = (person) => [
        ...new Set([
          ...inflect(finiteAnalyses(v2), person, number, t2),
          ...(t1 !== t2 ? inflect(finiteAnalyses(v2), person, number, t1) : []),
        ]),
      ];
      // Several possible persons (e.g. "lachte" = 1st or 3rd singular) are fine only if they yield identical forms.
      const variants = [...persons].filter((p) => p !== '2').map(fixFor);
      if (!variants.length || variants.some((v) => v.join('|') !== variants[0].join('|'))) continue;
      const fix = variants[0];
      if (!fix.length || fix.length > 4) continue;
      push(
        'DB-DE-AGREE-0003',
        v2,
        `„${v2.text}“ passt nicht zum gemeinsamen Subjekt von „${v1.text}“. Möglich: ${fix.map((f) => `„${f}“`).join(' oder ')}; prüfe das gewünschte Tempus.`,
        fix,
        0.84
      );
    }
  }

  return { run, rules: GERMAN_SYNTAX_RULES, revision: GERMAN_SYNTAX_REVISION };
}

const INTERROGATIVES = new Set([
  'wie',
  'was',
  'wo',
  'wann',
  'warum',
  'wieso',
  'weshalb',
  'weswegen',
  'wer',
  'wen',
  'wem',
  'wessen',
  'woher',
  'wohin',
  'womit',
  'wozu',
  'welche',
  'welcher',
  'welches',
  'welchen',
  'welchem',
]);
const REPORTING = new Set([
  'glaube',
  'glaubst',
  'glaubt',
  'glauben',
  'denke',
  'denkst',
  'denkt',
  'denken',
  'dachte',
  'dachten',
  'meine',
  'meinst',
  'meint',
  'meinen',
  'hoffe',
  'hoffst',
  'hofft',
  'hoffen',
  'weiß',
  'weißt',
  'wissen',
  'wusste',
  'sage',
  'sagst',
  'sagt',
  'sagen',
  'sagte',
  'finde',
  'findest',
  'findet',
  'finden',
  'fürchte',
  'fürchtet',
  'vermute',
  'vermutet',
  'schätze',
  'wette',
  'behaupte',
  'behauptet',
]);
const NEGATION = /^(?:nicht|kein|keine|keinen|keinem|keiner|keines|nie|niemals|nirgends|weder)$/u;
const SAFE_SUBJUNCTIONS = new Set([
  'dass',
  'weil',
  'obwohl',
  'obgleich',
  'obschon',
  'wenngleich',
  'nachdem',
  'falls',
  'sofern',
  'sodass',
  'ob',
]);
const LEADING_SUBJUNCTIONS = new Set([
  'dass',
  'weil',
  'obwohl',
  'obgleich',
  'obschon',
  'wenngleich',
  'nachdem',
  'falls',
  'sofern',
  'ob',
  'wenn',
  'als',
  'während',
  'bevor',
  'ehe',
  'seit',
  'seitdem',
  'sobald',
  'solange',
  'bis',
  'da',
  'damit',
  'indem',
]);
const NO_COMMA_BEFORE_SUBJUNCTION = new Set([
  'ausgerechnet',
  'spätestens',
  'vorzüglich',
  'überhaupt',
  'wie',
  'dann',
  'einfach',
  'insbesondere',
  'vor',
  'hauptsächlich',
  'und',
  'oder',
  'sowie',
  'bzw',
  'beziehungsweise',
  'aber',
  'sondern',
  'denn',
  'doch',
  'jedoch',
  'ohne',
  'statt',
  'anstatt',
  'außer',
  'als',
  'so',
  'nur',
  'gerade',
  'erst',
  'bloß',
  'eben',
  'besonders',
  'auch',
  'allein',
  'selbst',
  'schon',
  'je',
  'vor',
  'nicht',
  'also',
  'zumal',
  'noch',
  'vielleicht',
  'etwa',
  'sogar',
]);
const INFINITIVE_INTRODUCERS = new Set(['um', 'ohne', 'statt', 'anstatt']);
const BARE_INFINITIVE_VERBS = new Set([
  'lassen',
  'gehen',
  'bleiben',
  'werden',
  'helfen',
  'hören',
  'sehen',
  'lernen',
  'fahren',
  'kommen',
  'spüren',
  'fühlen',
  'heißen',
  'machen',
]);
const TEMPORAL_SUBJUNCTIONS = new Set([
  'nachdem',
  'bevor',
  'ehe',
  'seit',
  'seitdem',
  'sobald',
  'während',
  'bis',
  'wenn',
]);
// Subjunctions with a second reading (preposition/adverb) that need extra structural guards (see DB-DE-COMMA-0004).
// 'damit' is left out: as a pronominal adverb ("der damit 51 Prozent übernahm") it is far more frequent.
const GUARDED_SUBJUNCTIONS = new Set(['wenn', 'bevor', 'während', 'bis', 'ehe', 'sobald', 'solange', 'seitdem']);
// Interrogatives introducing indirect questions ('wie', 'was', 'wo', 'wer' are left out: too many other readings).
const INDIRECT_QUESTION_WORDS = new Set(['wann', 'warum', 'weshalb', 'wieso', 'weswegen']);
// GR4 (real-text precision): subjunctions after a fixed expression take the comma before the whole expression, so the
// comma is silent here: "egal ob", "egal wann", "immer wenn", "kaum dass", "auf dass". "Jedesmal" is handled in the rule.
const FIXED_INTRODUCERS = new Map([
  ['egal', ['ob', 'wann', 'wie', 'wo', 'wer', 'was']],
  ['immer', ['wenn', 'wann', 'wie', 'wo', 'wer', 'was']],
  ['kaum', ['dass']],
  ['auf', ['dass']],
  ['o', ['dass']],
]);
// Subjunctions whose subordinate clause must end in a finite verb (their prepositional readings are frequent: "bis morgen",
// "während fünf Minuten", "ob seiner Abwesenheit").
const CLAUSE_END_REQUIRED = new Set([
  'wenn',
  'bevor',
  'während',
  'bis',
  'ehe',
  'sobald',
  'solange',
  'seitdem',
  'ob',
  'wann',
]);
// Determiners and number words that also have verb readings ("einen" = vereinen, "meinen", "sieben"): after "und"/"oder"
// they start a coordinated noun phrase, not a second verb.
const DETERMINER_LIKE =
  /^(?:ein|eine|einen|einem|einer|eines|einig\p{L}*|mein\p{L}*|dein\p{L}*|sein\p{L}*|ihr\p{L}*|unser\p{L}*|euer\p{L}*|kein\p{L}*|sieben|acht|neun|zehn|sechs|fünf|vier|drei|zwei|elf|zwölf)$/u;
const TIME_MEASURE =
  /^(?:Sekunde|Minute|Stunde|Tag|Woche|Monat|Jahr|Jahrzehnt|Jahrhundert|Augenblick|Moment|Weile)(?:e|n|en|s|es)?$/u;
const TIME_ADVERBS = new Set([
  'kurz',
  'lange',
  'gleich',
  'bald',
  'unmittelbar',
  'direkt',
  'sofort',
  'schon',
  'erst',
  'kaum',
  'genau',
  'einfach',
  'insbesondere',
  'speziell',
  'hauptsächlich',
  'vornehmlich',
  'teilweise',
  'gerade',
]);
// "um" + clock time / measure is a preposition: "um 8 Uhr", "um halb acht", "um Mitternacht", "um zwei Grad",
// "um einige Tage". A number word alone ("um ein Haus zu kaufen") is NOT a time expression.
const TIME_WORD = /^(?:halb|viertel|Viertel|Mitternacht|Mittag|Uhr)$/u;
const NUMBER_WORD =
  /^(?:ein|eine|einen|einige|wenige|mehrere|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwanzig|dreißig|hundert|tausend|paar)$/u;
const MEASURE_NOUN =
  /^(?:Uhr|Grad|Prozent|Prozentpunkte?|Minuten?|Stunden?|Sekunden?|Tagen?|Tage|Wochen?|Monate?n?|Jahre?n?|Meter|Zentimeter|Kilometer|Euro|Franken|Cent|Kilo|Kilogramm|Punkte?)$/u;
function isTimeOrMeasure(words, k) {
  const x = words[k];
  if (!x) return false;
  if (x.type === 'number' || TIME_WORD.test(x.text)) return true;
  return NUMBER_WORD.test(x.text) && MEASURE_NOUN.test(words[k + 1]?.text ?? '');
}
const REFLEXIVES = new Set(['sich', 'mich', 'dich', 'uns', 'euch']);
const PREP_UM_NOUNS = new Set([
  'Sorge',
  'Sorgen',
  'Angst',
  'Bitte',
  'Kampf',
  'Streit',
  'Wettbewerb',
  'Frage',
  'Gedanken',
  'Bewerbung',
  'Grad',
  'Prozent',
  'Stück',
  'Haaresbreite',
  'Ecke',
]);
// Lemmas that can govern a zu-infinitive (verbs and nouns). Their presence before the introducer makes the
// attachment of the infinitive ambiguous, so the rule stays silent.
const ZU_GOVERNORS = new Set([
  'versuchen',
  'beginnen',
  'anfangen',
  'aufhören',
  'brauchen',
  'scheinen',
  'pflegen',
  'vermögen',
  'wagen',
  'vergessen',
  'planen',
  'beschließen',
  'vorhaben',
  'erlauben',
  'verbieten',
  'bitten',
  'empfehlen',
  'raten',
  'drohen',
  'versprechen',
  'verstehen',
  'wissen',
  'haben',
  'sein',
  'bleiben',
  'hoffen',
  'wünschen',
  'gelingen',
  'glauben',
  'Recht',
  'Zeit',
  'Lust',
  'Möglichkeit',
  'Gelegenheit',
  'Absicht',
  'Versuch',
  'Mut',
  'Kraft',
  'Pflicht',
  'Aufgabe',
  'Ziel',
  'Plan',
  'Wunsch',
  'Fähigkeit',
  'Chance',
]);

// § 73 E5: focus words directly before a subjunction. MAIN_CLAUSE_FOCUS words belong to the main clause
// ("Ich glaube nicht, dass …", "Er blieb vielleicht, weil …"): the comma follows them.
const MAIN_CLAUSE_FOCUS = new Set([
  'nicht',
  'vielleicht',
  'wohl',
  'eigentlich',
  'sicher',
  'bestimmt',
  'natürlich',
  'wirklich',
]);
// Focus particles that can also form a compound introducer with the subjunction ("auch wenn", "nur wenn", "gerade weil",
// comma before the whole expression). They count as main-clause focus only before dass/ob/an indirect question word
// that is the object of a complement-taking verb directly before them ("Ich weiß nur, dass …"). Otherwise: silent.
const COMPLEMENT_FOCUS = new Set([
  'nur',
  'bloß',
  'auch',
  'schon',
  'eben',
  'gerade',
  'erst',
  'besonders',
  'allein',
  'selbst',
  'sogar',
  'etwa',
  'noch',
]);
const COMPLEMENT_VERBS = new Set([
  'wissen',
  'glauben',
  'denken',
  'meinen',
  'hoffen',
  'sagen',
  'finden',
  'fürchten',
  'vermuten',
  'behaupten',
  'ahnen',
  'merken',
  'bemerken',
  'sehen',
  'hören',
  'verstehen',
  'erkennen',
  'zeigen',
  'erklären',
  'erzählen',
  'fragen',
  'wünschen',
  'bezweifeln',
  'spüren',
  'fühlen',
  'vergessen',
  'überlegen',
]);
const COPULAS = new Set(['sein', 'werden', 'bleiben', 'scheinen', 'wirken']);
const isFocusWord = (s) => MAIN_CLAUSE_FOCUS.has(s) || COMPLEMENT_FOCUS.has(s);
// § 73 E5: two-word expressions that belong to the subordinate clause ("…, vor allem weil …"): the comma would go before
// the whole expression, which this rule does not propose – stay silent.
const TWO_WORD_INTRODUCERS = new Set([
  'vor allem',
  'unter anderem',
  'und zwar',
  'zum beispiel',
  'erst recht',
  'zum teil',
  'nicht zuletzt',
  'jedes mal',
]);
// A correlative "sondern" after the subjunction (see focusBelongsToMainClause).
