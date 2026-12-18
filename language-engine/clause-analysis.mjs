// Shared sentence analysis for context rules (W6.3, agent SA). Pure, deterministic, browser-safe: this module never
// reads files. The host injects the morphology dictionary (createMorphologyDictionary from ./morphology-fsa.mjs over
// lexicon/runtime/morphology-de/german.dict, CC BY-SA 4.0) and optionally an Orthos engine (validity of unknown words).
// Offsets are UTF-16 indexes into the analysed text.
//
// Pipeline: tokens -> sentences -> readings per token -> best reading (small context rules) -> clause segments
// (strong and weak subordinators, relative pronouns after a comma, main coordination after a comma, quotation marks)
// -> clause type and topological fields -> noun-phrase case/number/gender candidates.
// Precision first: a clause that cannot be typed with confidence gets type 'unclear' and context rules stay silent.
// Closed-class lists below are hand-written for this module. No treebank data is used or shipped.

export const CLAUSE_ANALYSIS_REVISION = 'clause-analysis-2026-10-11-v1';

// ------------------------------------------------------------------ closed-class lists
// Strong subordinators start a clause on their own. Weak ones only after a comma or at sentence start.
export const STRONG_SUBORDINATORS = new Set([
  'dass',
  'daß',
  'weil',
  'obwohl',
  'obgleich',
  'obschon',
  'nachdem',
  'bevor',
  'sodass',
  'sodaß',
  'sobald',
  'solange',
  'indem',
  'falls',
  'sofern',
  'ob',
  'seitdem',
]);
// Weak: a subordinator only after a comma. wenn, als and während may also open a sentence.
// (seit and da are left out: seit is mostly a preposition, da followed by V2 is an ordinary main clause.)
export const WEAK_SUBORDINATORS = new Set(['wenn', 'als', 'während', 'bis', 'wie', 'damit']);
// "Während der Haft" is a preposition at sentence start, so während opens a clause only after a comma.
const WEAK_SENTENCE_INITIAL = new Set(['wenn', 'als']);
// Interrogative and relative words that open an embedded clause after a comma ("…, was er will").
const WH_AFTER_COMMA = new Set([
  'wer',
  'was',
  'wo',
  'wann',
  'warum',
  'weshalb',
  'wieso',
  'wohin',
  'woher',
  'wozu',
  'womit',
]);
export const RELATIVE_WORDS = new Set([
  'der',
  'die',
  'das',
  'den',
  'dem',
  'dessen',
  'deren',
  'denen',
  'welche',
  'welcher',
  'welches',
  'welchen',
  'welchem',
]);
export const MAIN_COORDINATORS = new Set(['und', 'oder', 'aber', 'sondern', 'denn', 'doch', 'jedoch']);
export const MODAL_OR_ZU = new Set([
  'zu',
  'müssen',
  'muss',
  'musste',
  'wollen',
  'will',
  'wollte',
  'können',
  'kann',
  'konnte',
  'sollen',
  'soll',
  'sollte',
  'dürfen',
  'darf',
  'durfte',
  'mögen',
  'mag',
  'möchte',
  'möchten',
]);
const PRONOUN_SUBJECTS = new Set(['ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'man']);
// Adverbs that the dictionary also lists as conjunctions (KON) or particles; the adverb reading is preferred.
const ADV_PREFERRED = new Set(['auch', 'nur', 'noch', 'so', 'schon', 'ja', 'eben', 'halt', 'mal', 'bloß']);
// Particles that are unambiguous verb prefixes. Not included: über, unter, um, durch, hinter, wider, wieder.
export const SEPARABLE_PARTICLES = [
  'an',
  'auf',
  'aus',
  'ab',
  'bei',
  'ein',
  'fest',
  'fort',
  'her',
  'hin',
  'los',
  'mit',
  'nach',
  'vor',
  'weg',
  'zu',
  'zurück',
  'zusammen',
  'frei',
  'hoch',
  'vorbei',
  'heim',
  'teil',
];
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
  'bzgl',
  'min',
  'std',
  'sek',
  'mr',
  'mrs',
  'dipl',
  'ing',
]);
const SENTENCE_END = new Set(['.', '!', '?', '…']);
const OPEN_QUOTES = new Set(['„', '«', '‚', '‹']);
const CLOSE_QUOTES = new Set(['“', '”', '»', '’', '‘', '›']);
const STRAIGHT_QUOTE = '"';
const CASES = new Set(['NOM', 'GEN', 'DAT', 'AKK']);
const NUMBERS = new Set(['SIN', 'PLU']);
const GENDERS = new Set(['MAS', 'FEM', 'NEU']);
const FINITE_TAG = /^VER:(?:AUX:|MOD:)?([123]):(SIN|PLU):(PRÄ|PRT|KJ1|KJ2)/u;
const IMPERATIVE_TAG = /^VER:(?:AUX:|MOD:)?IMP:/u;

// ------------------------------------------------------------------ tokens and sentences
const WORD_RE = /\p{L}[\p{L}\p{M}]*(?:[’'\-][\p{L}\p{M}]+)*/uy;
const NUMBER_RE = /\p{N}+(?:[.,]\p{N}+)*/uy;

export function tokenizeText(text) {
  const tokens = [];
  for (let i = 0; i < text.length; ) {
    WORD_RE.lastIndex = i;
    let m = WORD_RE.exec(text);
    if (m) {
      tokens.push({ kind: 'word', text: m[0], start: i, end: i + m[0].length });
      i += m[0].length;
      continue;
    }
    NUMBER_RE.lastIndex = i;
    m = NUMBER_RE.exec(text);
    if (m) {
      tokens.push({ kind: 'number', text: m[0], start: i, end: i + m[0].length });
      i += m[0].length;
      continue;
    }
    const ch = text[i];
    if (ch === '\n') {
      if (text[i + 1] === '\n') tokens.push({ kind: 'break', text: '\n\n', start: i, end: i + 2 });
      i += 1;
      continue;
    }
    if (/\s/u.test(ch)) {
      i += 1;
      continue;
    }
    const size = text.codePointAt(i) > 0xffff ? 2 : 1;
    tokens.push({ kind: 'punct', text: text.slice(i, i + size), start: i, end: i + size });
    i += size;
  }
  return tokens;
}

// Sentences end at . ! ? … and at paragraph breaks. A dot after a number, an abbreviation or a single letter does not
// end a sentence. Closing quotes and brackets directly after the end mark stay in the sentence.
export function splitSentences(tokens) {
  const out = [];
  let current = [];
  const flush = () => {
    if (current.length) out.push(current);
    current = [];
  };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'break') {
      flush();
      continue;
    }
    current.push(t);
    if (t.kind === 'punct' && SENTENCE_END.has(t.text)) {
      const prev = tokens[i - 1];
      if (
        t.text === '.' &&
        prev &&
        (prev.kind === 'number' ||
          (prev.kind === 'word' && (ABBREVIATIONS.has(prev.text.toLowerCase()) || prev.text.length === 1)))
      )
        continue;
      while (
        tokens[i + 1] &&
        tokens[i + 1].kind === 'punct' &&
        ['“', '”', '"', '»', '«', '’', ')', '›'].includes(tokens[i + 1].text)
      )
        current.push(tokens[++i]);
      flush();
    }
  }
  flush();
  return out;
}

// ------------------------------------------------------------------ readings
function isCapitalised(word) {
  const first = word.charAt(0);
  return first !== first.toLocaleLowerCase('de') && first === first.toLocaleUpperCase('de');
}
function lowerFirst(word) {
  return word.charAt(0).toLocaleLowerCase('de') + word.slice(1);
}

// Maps one morphology tag (german-pos-dict tagset) to a UPOS-like class and verb and case features.
export function readingFromTag(lemma, tag) {
  const segs = tag.split(':');
  const cases = [];
  const c = segs.find((s) => CASES.has(s)),
    n = segs.find((s) => NUMBERS.has(s)),
    g = segs.find((s) => GENDERS.has(s));
  if (c || n) cases.push(`${c ?? '*'}|${n ?? '*'}|${g ?? '*'}`);
  const r = {
    lemma,
    tag,
    upos: 'X',
    finite: false,
    verbal: false,
    nonfinite: false,
    person: null,
    number: null,
    tense: null,
    mood: null,
    cases,
    source: 'morphology',
  };
  // UD tags modal verbs as AUX when they take a verb complement (GSD/HDT), so VER:MOD is AUX here.
  if (tag.startsWith('VER:AUX:') || tag.startsWith('VER:MOD:')) r.upos = 'AUX';
  else if (tag.startsWith('VER:')) r.upos = 'VERB';
  // "PA2:PRD:GRU:VER" is the participle of a verb ("gepackt", "vorbereitet"); a plain PA2:PRD reading is an adjective.
  else if (tag.startsWith('PA2:PRD') && !tag.endsWith(':VER')) r.upos = 'ADJ';
  else if (tag.startsWith('PA1') || tag.startsWith('PA2')) r.upos = 'VERB';
  else if (tag.startsWith('SUB')) r.upos = 'NOUN';
  else if (tag.startsWith('EIG')) r.upos = 'PROPN';
  else if (tag.startsWith('ART')) r.upos = 'DET';
  else if (tag.startsWith('PRO:POS')) r.upos = 'DET';
  else if (tag.startsWith('PRO')) r.upos = 'PRON';
  else if (tag.startsWith('ADJ')) r.upos = 'ADJ';
  else if (tag.startsWith('ADV')) r.upos = 'ADV';
  else if (tag.startsWith('KON:UNT')) r.upos = 'SCONJ';
  else if (tag.startsWith('KON')) r.upos = 'CCONJ';
  else if (tag.startsWith('PRP')) r.upos = 'ADP';
  else if (tag.startsWith('ZAL')) r.upos = 'NUM';
  else if (tag.startsWith('ZUS') || tag.startsWith('NEG')) r.upos = 'PART';
  else if (tag.startsWith('INT')) r.upos = 'INTJ';
  else if (tag.startsWith('PKT')) r.upos = 'PUNCT';
  if (r.upos === 'VERB' || r.upos === 'AUX') {
    r.verbal = true;
    const fin = FINITE_TAG.exec(tag);
    if (fin) {
      r.finite = true;
      r.person = fin[1];
      r.number = fin[2];
      r.tense = fin[3];
      r.mood = fin[3].startsWith('KJ') ? 'sub' : 'ind';
    } else if (IMPERATIVE_TAG.test(tag)) {
      r.finite = true;
      r.mood = 'imp';
      r.person = '2';
    } else r.nonfinite = true;
  }
  return r;
}

// Closed-class readings used only when the dictionary has no analysis for a word.
const MANUAL_SCONJ = [...STRONG_SUBORDINATORS, ...WEAK_SUBORDINATORS];

// Analysed-word caches are shared per morphology dictionary (the dictionary itself is immutable).
const RAW_CACHES = new WeakMap();
export function createReadingResolver({ morphology, orthos = null, region = 'DE', language = 'de-AT' } = {}) {
  if (!morphology?.lookup) throw new TypeError('morphology dictionary with lookup() required');
  let cache = RAW_CACHES.get(morphology);
  if (!cache) {
    cache = new Map();
    RAW_CACHES.set(morphology, cache);
  }
  const raw = (word) => {
    let hit = cache.get(word);
    if (hit) return hit;
    // ":SFT" readings are Stammform entries of the dictionary ("eine", "bestellt" as verb stems): used only as a fallback.
    const all = (morphology.lookup(word) ?? []).map((e) => readingFromTag(e.lemma, e.tag));
    const kept = all.filter((r) => !r.tag.endsWith(':SFT') && !r.tag.includes(':SFT:'));
    hit = kept.length ? kept : all;
    if (cache.size >= 50000) cache.clear();
    cache.set(word, hit);
    return hit;
  };
  return function readingsOf(word, sentenceInitial) {
    let list = raw(word);
    if (sentenceInitial && isCapitalised(word)) {
      // Lowercase analyses for a capitalised word at sentence start: "Sie", "Kommt", "Die".
      const extra = raw(lowerFirst(word)).filter((r) => !list.some((x) => x.lemma === r.lemma && x.tag === r.tag));
      list = [...list, ...extra.map((r) => ({ ...r, source: 'lowercase' }))];
    }
    if (!list.length && MANUAL_SCONJ.includes(word.toLowerCase())) {
      list = [
        {
          lemma: word.toLowerCase(),
          tag: 'MANUAL:SCONJ',
          upos: 'SCONJ',
          finite: false,
          verbal: false,
          nonfinite: false,
          person: null,
          number: null,
          tense: null,
          mood: null,
          cases: [],
          source: 'manual',
        },
      ];
    }
    if (!list.length && orthos?.analyze) {
      if (orthos.analyze(word, region)?.valid) {
        list = [
          {
            lemma: word,
            tag: 'UNKNOWN',
            upos: 'X',
            finite: false,
            verbal: false,
            nonfinite: false,
            person: null,
            number: null,
            tense: null,
            mood: null,
            cases: [],
            source: 'orthos',
          },
        ];
      }
    }
    // Capitalised words that the dictionary lacks are nouns or names (compounds, Eigennamen). Lowercase unknowns stay X.
    if (!list.length && isCapitalised(word) && /\p{L}{3,}/u.test(word)) {
      list = [
        {
          lemma: word,
          tag: 'FALLBACK:NOUN',
          upos: 'NOUN',
          finite: false,
          verbal: false,
          nonfinite: false,
          person: null,
          number: null,
          tense: null,
          mood: null,
          cases: [],
          source: 'fallback',
        },
      ];
    }
    return list;
  };
}

// ------------------------------------------------------------------ disambiguation
// A non-finite verb (participle or infinitive) among the next words before a clause break: the auxiliary test.
function verbalAhead(toks, k) {
  let seen = 0;
  for (let j = k + 1; j < toks.length && seen < 12; j++) {
    const t = toks[j];
    if (t.kind === 'punct' && [',', '.', '!', '?', '…', ';', ':'].includes(t.text)) return false;
    if (t.kind !== 'word') continue;
    seen++;
    if (t.readings.some((r) => r.verbal && r.nonfinite)) return true;
  }
  return false;
}

const CLAUSE_MARKS = [',', '.', '!', '?', '…', ';', ':'];
const isWordLike = (t) => t.kind === 'word' || t.kind === 'number';

// W6-Nacharbeit R2: the facts that disambiguate reads about the rest of the sentence, computed in one reverse pass (they
// were rescanned for every ambiguous token, quadratic on long runs). They depend on the readings only, not on the chosen
// readings, so they do not change while the loop assigns them.
//   nextWord[j]     first word or number token at or after j
//   nextNoun[j]     the noun test of the first word or number at or after j without an ADJ reading; false at punctuation
//   restFinite[j]   a word with a finite reading at or after j before a clause mark
//   prevWord[k]     nearest word or number token before k
function sentenceFacts(toks) {
  const n = toks.length;
  const nextWord = new Array(n + 1).fill(null),
    nextNoun = new Array(n + 1).fill(false),
    restFinite = new Array(n + 1).fill(false);
  for (let j = n - 1; j >= 0; j--) {
    const t = toks[j];
    nextWord[j] = isWordLike(t) ? t : nextWord[j + 1];
    if (!isWordLike(t)) nextNoun[j] = t.kind === 'punct' ? false : nextNoun[j + 1];
    else if (t.readings.some((r) => r.upos === 'ADJ')) nextNoun[j] = nextNoun[j + 1];
    else nextNoun[j] = t.readings.some((r) => r.upos === 'NOUN' || r.upos === 'PROPN');
    if (t.kind === 'punct' && CLAUSE_MARKS.includes(t.text)) restFinite[j] = false;
    else if (t.kind === 'word' && t.readings.some((r) => r.finite)) restFinite[j] = true;
    else restFinite[j] = restFinite[j + 1];
  }
  const prevWord = new Array(n).fill(null);
  for (let k = 1; k < n; k++) prevWord[k] = isWordLike(toks[k - 1]) ? toks[k - 1] : prevWord[k - 1];
  return { nextWord, nextNoun, restFinite, prevWord };
}

function disambiguate(toks) {
  const wordIdx = toks.map((t, k) => (t.kind === 'word' || t.kind === 'number' ? k : -1)).filter((k) => k >= 0);
  const facts = sentenceFacts(toks);
  const prevWordOf = (k) => facts.prevWord[k];
  const nextWordOf = (k) => facts.nextWord[k + 1];
  for (const k of wordIdx) {
    const t = toks[k];
    const rs = t.readings;
    if (rs.length === 0) {
      t.reading = {
        lemma: t.text,
        tag: 'NONE',
        upos: t.kind === 'number' ? 'NUM' : 'X',
        finite: false,
        verbal: false,
        nonfinite: false,
        cases: [],
        source: 'none',
      };
      continue;
    }
    if (rs.length === 1) {
      t.reading = rs[0];
      continue;
    }
    const prevWord = prevWordOf(k),
      prevTok = toks[k - 1];
    const comma = prevTok && prevTok.kind === 'punct' && prevTok.text === ',';
    // Next word after an optional adjective chain: a noun there makes a determiner reading likely.
    const nextNoun = facts.nextNoun[k + 1];
    const restFinite = facts.restFinite[k + 1];
    const scored = rs.map((r, idx) => {
      let s = 0;
      const isNounCap = isCapitalised(t.text);
      if (r.upos === 'NOUN' || r.upos === 'PROPN') {
        if (isNounCap && !t.sentenceInitial) s += 10;
        if (!isNounCap && !t.sentenceInitial) s -= 4;
        if (prevWord?.reading && (prevWord.reading.upos === 'DET' || prevWord.reading.upos === 'ADJ')) s += 6;
        if (r.source === 'lowercase') s -= 6;
        // A capitalised dictionary noun at sentence start ("Eintritt frei") beats the lowercase verb analysis of the same form,
        // unless the lowercase form is a closed-class word ("Ich", "Die", "Sie").
        const closedLower = t.readings.some(
          (x) => x.source === 'lowercase' && !['NOUN', 'VERB', 'AUX', 'PROPN', 'X'].includes(x.upos)
        );
        if (isNounCap && t.sentenceInitial && r.source === 'morphology' && !closedLower) s += 6;
      } else if (r.upos === 'DET') {
        if (nextNoun) s += 6;
        if (comma) s -= 2;
      } else if (r.upos === 'PRON') {
        if (RELATIVE_WORDS.has(t.lower) && comma && restFinite) s += 5;
        if (!nextNoun && t.sentenceInitial) s += 1;
        if (r.source === 'lowercase' && t.sentenceInitial && isCapitalised(t.text)) s += 4;
      } else if (r.upos === 'ADJ') {
        if (prevWord?.reading?.upos === 'DET' && nextNoun) s += 3;
      } else if (r.upos === 'AUX') {
        // Copula, passive and modal auxiliaries: AUX in UD. haben is AUX only before a participle or infinitive.
        const nextVerbal = verbalAhead(toks, k);
        if (r.lemma === 'sein' || r.lemma === 'werden') s += 4;
        if (nextVerbal) s += 6;
        if (r.lemma === 'haben' && !nextVerbal) s -= 2;
      } else if (r.upos === 'VERB' && r.verbal && r.finite && ['sein', 'werden', 'haben'].includes(r.lemma)) {
        if (verbalAhead(toks, k)) s -= 4;
      } else if (r.verbal && r.finite) {
        if (prevWord && MODAL_OR_ZU.has(prevWord.lower)) s -= 4;
        // Subjunctive 1st/3rd plural forms coincide with infinitives and imperatives; prefer the infinitive reading.
        if (/^VER:[13]:(PLU|SIN):KJ1/u.test(r.tag) && !(prevWord && PRONOUN_SUBJECTS.has(prevWord.lower))) s -= 3;
        s += 2;
        // A finite reading directly after a determiner, noun or adjective is a participle ("den Umzug vorbereitet").
        if (
          prevWord &&
          ['DET', 'NOUN', 'PROPN', 'ADJ'].includes(prevWord.reading?.upos) &&
          t.readings.some((x) => x.nonfinite)
        )
          s -= 2;
        // A finite verb cannot follow a determiner or preposition directly ("ein paar Stunden", "zur gleichen Zeit").
        if (prevWord && ['DET', 'ADP'].includes(prevWord.reading?.upos)) s -= 4;
        if (r.source === 'lowercase' && t.sentenceInitial && isNounCap) s -= 4;
      } else if (r.verbal && r.nonfinite) {
        if (prevWord && (MODAL_OR_ZU.has(prevWord.lower) || prevWord.reading?.upos === 'AUX')) s += 6;
        if (r.tag.startsWith('VER:PA2') || r.tag.startsWith('PA2')) s += 3;
      } else if (r.upos === 'X') s -= 5;
      // Closed-class preferences (dictionary priorities differ for these words).
      if (ADV_PREFERRED.has(t.lower) && r.upos === 'ADV') s += 6;
      if (t.lower === 'zu') {
        const nv = !!nextWordOf(k)?.readings?.some((x) => x.verbal && x.nonfinite);
        if (r.upos === 'PART') s += nv ? 6 : -2;
        if (r.upos === 'ADP') s += nv ? -4 : 3;
      }
      if (['ohne', 'statt', 'um', 'seit'].includes(t.lower) && r.upos === 'ADP') {
        const nz = nextWordOf(k)?.lower;
        if (nz !== 'zu' && nz !== 'dass') s += 4;
      }
      if (['ADP', 'SCONJ', 'CCONJ'].includes(r.upos)) s += 1;
      if (r.upos === 'SCONJ' && (STRONG_SUBORDINATORS.has(t.lower) || WEAK_SUBORDINATORS.has(t.lower))) s += 8;
      if (r.mood === 'imp' && !t.sentenceInitial) s -= 6;
      return { r, s, idx };
    });
    scored.sort((a, b) => b.s - a.s || a.idx - b.idx);
    t.reading = scored[0].r;
  }
}

// ------------------------------------------------------------------ clause boundaries
// W6-Nacharbeit R2: the scans of boundariesOf as arrays over the chosen readings, one pass each (they were rescanned per
// token; toks.slice(k + 1).find(...) copied the rest of the sentence for every word).
//   segmentFinite[k]  a finite verb at or after k before the next punctuation mark (any mark: commas, colons, dashes,
//                     quotes, brackets, sentence ends) or break
//   leftFinite[j]     a finite verb at or before j after the last clause mark
//   verbalUpTo[j]     a verbal word at or before j
//   wordUpTo[j]       nearest word or number token at or before j
//   nextWord[j]       first word or number token at or after j
function boundaryFacts(toks) {
  const n = toks.length;
  const segmentFinite = new Array(n + 1).fill(false),
    nextWord = new Array(n + 1).fill(null);
  for (let k = n - 1; k >= 0; k--) {
    const t = toks[k];
    if (t.kind === 'punct' || t.kind === 'break') segmentFinite[k] = false;
    else if (t.kind === 'word' && t.reading?.finite) segmentFinite[k] = true;
    else segmentFinite[k] = segmentFinite[k + 1];
    nextWord[k] = isWordLike(t) ? t : nextWord[k + 1];
  }
  const leftFinite = new Array(n).fill(false),
    verbalUpTo = new Array(n).fill(false),
    wordUpTo = new Array(n).fill(null);
  for (let j = 0; j < n; j++) {
    const t = toks[j];
    if (t.kind === 'punct' && CLAUSE_MARKS.includes(t.text)) leftFinite[j] = false;
    else if (t.kind === 'word' && t.reading?.finite) leftFinite[j] = true;
    else leftFinite[j] = j > 0 ? leftFinite[j - 1] : false;
    verbalUpTo[j] = (t.kind === 'word' && isVerbal(t)) || (j > 0 && verbalUpTo[j - 1]);
    wordUpTo[j] = isWordLike(t) ? t : j > 0 ? wordUpTo[j - 1] : null;
  }
  return { segmentFinite, leftFinite, verbalUpTo, wordUpTo, nextWord };
}
function segmentHasFinite(facts, from) {
  return from < facts.segmentFinite.length ? facts.segmentFinite[from] : false;
}

// Nearest word token before index j (j itself included) and the verbal and antecedent tests on it.
function previousWord(facts, j) {
  return j >= 0 ? facts.wordUpTo[j] : null;
}
function antecedentBefore(facts, j) {
  const w = previousWord(facts, j);
  if (!w) return false;
  // Only dictionary nouns and pronouns count; a capitalised word the dictionary lacks ("Wow") does not.
  const dictNoun = w.readings.some((r) => (r.upos === 'NOUN' || r.upos === 'PROPN') && r.source !== 'fallback');
  return dictNoun || w.reading?.upos === 'PRON';
}
function nounBefore(facts, j) {
  const w = previousWord(facts, j);
  return (
    !!w &&
    w.readings.some((r) => (r.upos === 'NOUN' || r.upos === 'PROPN') && r.source !== 'fallback') &&
    !!w.reading &&
    (w.reading.upos === 'NOUN' || w.reading.upos === 'PROPN')
  );
}
function nounAfter(facts, k) {
  const w = facts.nextWord[k + 1];
  return (
    !!w &&
    w.readings.some((r) => r.upos === 'NOUN' || r.upos === 'PROPN' || r.upos === 'ADJ') &&
    !w.readings.some((r) => r.upos === 'VERB' || r.upos === 'AUX' || r.upos === 'PRON')
  );
}
function whQuestionAt(facts, k) {
  const after = facts.nextWord[k + 1];
  return !!after && !!after.reading?.finite;
}
function verbalBefore(facts, j) {
  return j >= 0 ? facts.verbalUpTo[j] : false;
}

function leftSegmentHasFinite(facts, k) {
  return k > 0 ? facts.leftFinite[k - 1] : false;
}

function boundariesOf(toks) {
  const out = [{ at: 0, reason: 'sentence' }];
  const facts = boundaryFacts(toks);
  // Direct questions open with wh-words that are not subordinators: no wh-based clause boundaries inside them.
  const isQuestion = toks.some((t) => t.kind === 'punct' && t.text === '?');
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.kind === 'punct' && (OPEN_QUOTES.has(t.text) || CLOSE_QUOTES.has(t.text) || t.text === STRAIGHT_QUOTE)) {
      if (k > 0) out.push({ at: k, reason: 'quote' });
      continue;
    }
    if (t.kind === 'punct' && t.text === ',') {
      // A comma that closes a subordinate clause resumes the main clause after it.
      const last = out[out.length - 1];
      if (
        last &&
        (last.reason === 'subordinator' || last.reason === 'relative') &&
        k + 1 < toks.length &&
        segmentHasFinite(facts, k + 1) &&
        !(toks[k + 1].kind === 'word' && MAIN_COORDINATORS.has(toks[k + 1].lower))
      ) {
        out.push({ at: k + 1, reason: 'resume' });
      }
      continue;
    }
    if (t.kind !== 'word') continue;
    const prev = k > 0 ? toks[k - 1] : null;
    const comma = !!prev && prev.kind === 'punct' && prev.text === ',';
    if (STRONG_SUBORDINATORS.has(t.lower)) {
      out.push({ at: k, reason: 'subordinator' });
      continue;
    }
    // Sentence-initial als/wenn/während open a clause only before a pronoun or determiner ("Als sie kam", "Als die …").
    // Otherwise they are prepositions ("Als Zielgruppe sieht …").
    const nextWord = facts.nextWord[k + 1];
    const subjectLikeNext = !!nextWord && nextWord.readings.some((r) => r.upos === 'PRON' || r.upos === 'DET');
    // als and wie after a comma need a subject next ("…, als er kam"); "als nächster" and "wie wäre es" are not clauses.
    // Only a personal pronoun counts as the subject here: "als ein paar Sätze" (comparison) and "als Zielgruppe" are not clauses.
    const pronounNext = !!nextWord && nextWord.readings.some((r) => r.upos === 'PRON');
    const needsSubject = t.lower === 'als' || t.lower === 'wie';
    const subjectOk = t.lower === 'wie' ? pronounNext : subjectLikeNext;
    // Free relative at sentence start ("Wer nicht fragt, bleibt dumm."); a direct question ("Was machst du?") is excluded.
    if (
      (t.lower === 'wer' || t.lower === 'was') &&
      k === 0 &&
      !isQuestion &&
      !whQuestionAt(facts, k) &&
      segmentHasFinite(facts, k + 1)
    ) {
      out.push({ at: k, reason: 'subordinator' });
      continue;
    }
    // A weak subordinator needs a finite verb in its segment too ("im Park, als ein Fremder sich näherte").
    // Sentence-initial als needs a personal pronoun ("Als er kam"): "Als eine Erbengemeinschaft …" is a preposition phrase.
    const initialOk =
      k === 0 && WEAK_SENTENCE_INITIAL.has(t.lower) && !isQuestion && (t.lower === 'als' ? pronounNext : subjectOk);
    if (
      WEAK_SUBORDINATORS.has(t.lower) &&
      !(isQuestion && t.lower === 'wie') &&
      segmentHasFinite(facts, k + 1) &&
      ((comma && (!needsSubject || subjectOk)) || initialOk)
    ) {
      out.push({ at: k, reason: 'subordinator' });
      continue;
    }
    if (k === 0) continue;
    // An embedded wh-clause needs a verb before the comma ("Ich weiß nicht, was er will"); "Übrigens, wo wohnt er?" is a question.
    // A wh-word followed directly by a finite verb opens a direct question ("…, was machst du …?"), not an embedded clause.
    const afterWh = facts.nextWord[k + 1];
    const whQuestion = !!afterWh && !!afterWh.reading?.finite;
    if (
      WH_AFTER_COMMA.has(t.lower) &&
      comma &&
      !isQuestion &&
      !whQuestion &&
      segmentHasFinite(facts, k + 1) &&
      verbalBefore(facts, k - 1)
    ) {
      out.push({ at: k, reason: 'subordinator' });
      continue;
    }
    // A relative pronoun follows an antecedent noun or pronoun ("Der Mann, der …"), not a verb ("Ich vermute, das ist …").
    if (
      RELATIVE_WORDS.has(t.lower) &&
      comma &&
      t.reading?.upos === 'PRON' &&
      segmentHasFinite(facts, k + 1) &&
      antecedentBefore(facts, k - 1)
    ) {
      out.push({ at: k, reason: 'relative' });
      continue;
    }
    // Relative clause without a comma after a noun: the pronoun is not followed by a noun (else it is a determiner).
    if (
      RELATIVE_WORDS.has(t.lower) &&
      !comma &&
      t.reading?.upos === 'PRON' &&
      segmentHasFinite(facts, k + 1) &&
      nounBefore(facts, k - 1) &&
      !nounAfter(facts, k)
    ) {
      out.push({ at: k, reason: 'relative' });
      continue;
    }
    if (MAIN_COORDINATORS.has(t.lower) && segmentHasFinite(facts, k + 1)) {
      // With a comma, a following finite verb suffices. Without a comma, a finite verb must also precede the conjunction
      // in the same sentence (so "Hund und Katze" and verb-less coordination stay unmarked).
      if (comma || leftSegmentHasFinite(facts, k)) out.push({ at: k, reason: 'coordination' });
    }
  }
  return out;
}

// ------------------------------------------------------------------ clause typing
function isVerbal(t) {
  return !!t.reading && (t.reading.verbal || t.reading.upos === 'VERB' || t.reading.upos === 'AUX');
}

function constituentsBefore(toks, idxs) {
  let units = 0,
    prev = null;
  for (const k of idxs) {
    const u = toks[k].reading?.upos;
    const continues =
      prev !== null &&
      ((['DET', 'ADJ', 'NUM', 'ADP'].includes(prev) &&
        ['ADJ', 'NOUN', 'PROPN', 'NUM', 'DET'].includes(u) &&
        !(u === 'DET' && prev !== 'ADP')) ||
        (prev === 'ADJ' && (u === 'ADJ' || u === 'NOUN' || u === 'PROPN')) ||
        (prev === 'NOUN' && (u === 'NOUN' || u === 'PROPN')) ||
        (prev === 'ADV' && (u === 'NOUN' || u === 'PROPN')) ||
        (prev === 'ADP' && (u === 'DET' || u === 'ADJ' || u === 'NOUN' || u === 'PROPN')));
    if (!continues) units++;
    prev = u;
  }
  return units;
}

function particleOfVerb(lemma, particle) {
  return !!lemma && lemma.length > particle.length + 2 && lemma.toLocaleLowerCase('de').startsWith(particle);
}

// Verbal tokens at the end of the clause that belong to the verb complex (participles, infinitives, separable particle).
function trailingVerbBlock(toks, words, F) {
  const rest = words.filter((k) => k > F);
  const out = [];
  for (let i = rest.length - 1; i >= 0; i--) {
    const t = toks[rest[i]];
    if (isVerbal(t) && t.reading.nonfinite) out.unshift(rest[i]);
    else if (SEPARABLE_PARTICLES.includes(t.lower) && particleOfVerb(toks[F].reading?.lemma, t.lower))
      out.unshift(rest[i]);
    else break;
  }
  return out;
}

// Quote depth before each token (W6-Nacharbeit R2: one pass per sentence; was rescanned from the start for every clause).
function quoteDepthBefore(toks) {
  const depthAt = new Array(toks.length + 1).fill(0);
  let depth = 0;
  for (let k = 0; k < toks.length; k++) {
    depthAt[k] = depth;
    const t = toks[k];
    if (t.kind !== 'punct') continue;
    if (OPEN_QUOTES.has(t.text)) depth++;
    else if (CLOSE_QUOTES.has(t.text)) depth = Math.max(0, depth - 1);
    else if (t.text === STRAIGHT_QUOTE) depth = depth ? 0 : 1;
  }
  depthAt[toks.length] = depth;
  return depthAt;
}

function classify(toks, clause, depthAt) {
  const { start, end, reason, words, sub } = clause;
  const out = {
    start,
    end,
    reason,
    words,
    sub,
    type: 'unclear',
    finite: -1,
    fields: null,
    dialogue: depthAt[start] > 0,
  };
  const finites = words.filter((k) => toks[k].reading?.finite);
  if (finites.length === 0) {
    out.type = words.some((k) => isVerbal(toks[k])) ? 'infinitive-group' : 'fragment';
    return out;
  }
  if (finites.length >= 2) {
    out.type = 'multi-finite';
    out.finite = finites[0];
    return out;
  }
  const F = finites[0];
  out.finite = F;
  const after = words.filter((k) => k > F);
  if (sub) {
    // Subordinate: final when the clause ends in a verb (the same test as the UD gold: last token is VERB/AUX).
    // Comma-separated adjuncts after the verb complex ("…, ohne … zu verstehen") do not change this.
    const finalVerb = isVerbal(toks[words[words.length - 1]]);
    out.type = finalVerb ? 'sub-final' : 'sub-nonfinal';
    out.fields = {
      vorfeld: [],
      konjunktion: [words[0]],
      linkeKlammer: [],
      mittelfeld: words.filter((k) => k > words[0] && k < F),
      rechte: words.filter((k) => k >= F && isVerbal(toks[k])),
    };
    return out;
  }
  // Main clause. A leading coordinator belongs to the clause boundary, not to the Vorfeld.
  const before = words.filter((k) => k < F && !(reason === 'coordination' && k === words[0]));
  // A resumed main clause ("…, regnete es") has the preceding subordinate clause as its Vorfeld: finite verb first = V2.
  if (before.length === 0) {
    out.type = reason === 'resume' ? 'v2' : 'v1';
  } else {
    const units = constituentsBefore(toks, before);
    out.type = units === 1 ? 'v2' : 'main-other';
  }
  if (out.type === 'v2' || out.type === 'v1') {
    const rechte = trailingVerbBlock(toks, words, F);
    out.fields = {
      vorfeld: before,
      linkeKlammer: [F],
      mittelfeld: after.filter((k) => !rechte.includes(k)),
      rechte,
      vorfeldIsSubordinateClause: reason === 'resume',
    };
  }
  return out;
}

// Verb clusters: runs of adjacent verbal words. A cluster keeps one finite verb: the last one in a subordinate clause
// (German verb-final order), the first one in a main clause. Other finite-capable members take their infinitive or
// participle reading, so "…, dass sie veräußert werden könnten" has one finite verb.
function resolveVerbClusters(toks, words, sub) {
  let block = [];
  const flush = () => {
    const capable = block.filter((k) => toks[k].readings.some((r) => r.finite && r.verbal));
    if (capable.length >= 2) {
      const keep = sub ? capable[capable.length - 1] : capable[0];
      for (const k of capable) {
        if (k === keep) continue;
        const nf = toks[k].readings.find((r) => r.nonfinite && r.verbal);
        if (nf) toks[k].reading = nf;
      }
    }
    block = [];
  };
  let last = -2;
  for (const k of words) {
    if (k !== last + 1) flush();
    if (toks[k].readings.some((r) => r.verbal)) block.push(k);
    else flush();
    last = k;
  }
  flush();
}

export function analyzeSentenceTokens(toks) {
  disambiguate(toks);
  const bounds = boundariesOf(toks).sort((a, b) => a.at - b.at);
  // One boundary per index; a later (more specific) reason replaces 'sentence' at index 0.
  const byAt = new Map();
  for (const b of bounds) byAt.set(b.at, b);
  const uniq = [...byAt.values()].sort((a, b) => a.at - b.at);
  const clauses = [];
  const depthAt = quoteDepthBefore(toks);
  let lastSub = false;
  for (let i = 0; i < uniq.length; i++) {
    const start = uniq[i].at,
      end = i + 1 < uniq.length ? uniq[i + 1].at : toks.length;
    const words = [];
    for (let k = start; k < end; k++) if (toks[k].kind === 'word' || toks[k].kind === 'number') words.push(k);
    if (!words.length) continue;
    const reason = uniq[i].reason;
    // A coordinated clause without a comma before the conjunction continues the verb-final status of the clause before it
    // ("…, dass er ging und sie ankam" – "ankam" stays inside the subordinate clause).
    const inherits =
      reason === 'coordination' &&
      start > 0 &&
      !(toks[start - 1].kind === 'punct' && toks[start - 1].text === ',') &&
      lastSub;
    const sub = reason === 'subordinator' || reason === 'relative' || inherits;
    resolveVerbClusters(toks, words, sub);
    const clause = classify(toks, { start, end, reason, words, sub }, depthAt);
    clauses.push(clause);
    lastSub = clause.sub;
  }
  return clauses;
}

// ------------------------------------------------------------------ noun phrases (case/number/gender candidates)
function compatible(a, b) {
  const [ac, an, ag] = a.split('|'),
    [bc, bn, bg] = b.split('|');
  return (
    (ac === '*' || bc === '*' || ac === bc) &&
    (an === '*' || bn === '*' || an === bn) &&
    (ag === '*' || bg === '*' || ag === bg)
  );
}
function intersectFeatures(sets) {
  let cur = null;
  for (const s of sets) {
    if (!s.length) continue;
    if (cur === null) {
      cur = [...s];
      continue;
    }
    const next = [];
    for (const x of cur)
      for (const y of s)
        if (compatible(x, y)) {
          next.push(
            x
              .split('|')
              .map((p, i) => (p === '*' ? y.split('|')[i] : p))
              .join('|')
          );
        }
    cur = [...new Set(next)];
  }
  return cur ?? [];
}
function nounPhrasesOf(toks, words) {
  const out = [];
  let chain = [];
  const flush = () => {
    if (chain.length) {
      const head = [...chain].reverse().find((k) => ['NOUN', 'PROPN'].includes(toks[k].reading?.upos));
      if (head !== undefined) {
        out.push({
          start: toks[chain[0]].start,
          end: toks[chain[chain.length - 1]].end,
          head: toks[head].text,
          features: intersectFeatures(chain.map((k) => toks[k].reading?.cases ?? [])),
        });
      }
    }
    chain = [];
  };
  for (const k of words) {
    const u = toks[k].reading?.upos;
    if (['DET', 'ADJ', 'NOUN', 'PROPN', 'NUM'].includes(u)) {
      if (u === 'DET' && chain.length) flush();
      chain.push(k);
    } else flush();
  }
  flush();
  return out;
}

// ------------------------------------------------------------------ public API
// analyzeSentences(text, { morphology, orthos, language, region }) -> { sentences, revision }
// Sentence: { start, end, text, tokens, clauses }. Token: { index, text, start, end, kind, lower, sentenceInitial,
// readings, upos, lemma, tag, finite, verbal, inQuote, cases }. Clause: { start, end, reason, type, sub, dialogue,
// words, finite, fields, nounPhrases }. Clause.start/end and words are token indexes inside the sentence.
export function analyzeSentences(text, { morphology, orthos = null, language = 'de-AT', region = 'DE' } = {}) {
  const readingsOf = createReadingResolver({ morphology, orthos, region, language });
  const sentences = [];
  let quoteDepth = 0;
  for (const raw of splitSentences(tokenizeText(text))) {
    const toks = raw.map((t, index) => ({
      ...t,
      index,
      lower: t.text.toLocaleLowerCase(language),
      sentenceInitial: index === 0,
    }));
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      if (k > 0) {
        const p = toks[k - 1];
        if (p.kind === 'punct' && (SENTENCE_END.has(p.text) || OPEN_QUOTES.has(p.text))) t.sentenceInitial = true;
      }
      if (t.kind === 'word' || t.kind === 'number') {
        t.readings = readingsOf(t.text, t.sentenceInitial);
      } else {
        t.readings = [];
        if (OPEN_QUOTES.has(t.text)) quoteDepth++;
        else if (CLOSE_QUOTES.has(t.text)) quoteDepth = Math.max(0, quoteDepth - 1);
        else if (t.text === STRAIGHT_QUOTE) quoteDepth = quoteDepth ? 0 : 1;
      }
      t.inQuote = quoteDepth > 0 && t.kind !== 'punct' ? true : quoteDepth > 0;
    }
    const clauses = analyzeSentenceTokens(toks);
    for (const c of clauses) c.nounPhrases = nounPhrasesOf(toks, c.words);
    sentences.push({
      start: toks[0].start,
      end: toks[toks.length - 1].end,
      text: text.slice(toks[0].start, toks[toks.length - 1].end),
      tokens: toks.map(publicToken),
      clauses: clauses.map(publicClause),
    });
  }
  return { sentences, revision: CLAUSE_ANALYSIS_REVISION };
}

function publicToken(t) {
  const r = t.reading;
  return {
    index: t.index,
    text: t.text,
    start: t.start,
    end: t.end,
    kind: t.kind,
    lower: t.lower,
    sentenceInitial: t.sentenceInitial,
    readings: (t.readings ?? []).map((x) => ({ lemma: x.lemma, tag: x.tag, upos: x.upos })),
    upos: r?.upos ?? (t.kind === 'punct' ? 'PUNCT' : 'X'),
    lemma: r?.lemma ?? t.text,
    tag: r?.tag ?? null,
    finite: !!r?.finite,
    verbal: !!r?.verbal,
    inQuote: !!t.inQuote,
    cases: r?.cases ?? [],
    source: r?.source ?? null,
  };
}
function publicClause(c) {
  return {
    start: c.start,
    end: c.end,
    reason: c.reason,
    type: c.type,
    sub: c.sub,
    dialogue: c.dialogue,
    words: c.words,
    finite: c.finite,
    fields: c.fields,
    nounPhrases: c.nounPhrases,
  };
}
