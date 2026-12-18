// Draftbound Orthos: German number words written together (PURE: no fs, no Node-only APIs). Agent SN, W6.3.
//
// numeralRegions(word) → bit mask of the regions in which the lower-case word is a valid number word:
//   bit 0 = DE, bit 1 = AT, bit 2 = CH (0 = not a number word). 0b011 = DE and AT, 0b100 = CH only, 0b111 = all regions.
// Scope (the dictionary and the compound engine handle everything else):
//   cardinals 1 to 999,999 written together ("zweiundzwanzigtausend", "achthunderttausend", "dreihunderteinundzwanzig",
//     "tausendeins", "hunderteins"); "Million(en)" and "Milliarde(n)" are separate words and are not read here;
//   ordinals of the same range with the endings -e, -en, -er, -es, -em ("viertausendster", "hunderterste",
//     "einundzwanzigste", "tausendste");
//   multiplicatives -mal and -fach ("zweimal", "tausendmal", "einmal", "dreifach", "einfach").
// Rules (all deterministic, no list of numbers):
//   units 2 to 9 are zwei ... neun; 1 is "eins" alone and as the last part after hundert/tausend ("hunderteins"), "ein" in
//   front of "und", "hundert" and "tausend" ("einundzwanzig", "einhundert", "eintausend");
//   21 to 99: unit + "und" + tens ("dreiundzwanzig"); 10 to 19: the teen words; 20 to 90: the tens words;
//   100 to 999: [multiplier 1 to 99 as a prefix: "ein", "zwei", ..., "zwölf", "neunzehn" (1900), "zwanzig" (2000)]
//     "hundert" [rest 1 to 99 written as above, standalone form for a single "eins"]; the bare "hundert" (100) only at the
//     start of a number word: "hunderttausend" yes, "tausendhundert" no ("tausendeinhundert");
//   1,000 to 999,999: [multiplier 1 to 999 or "ein"] "tausend" [rest 0 to 999, as above]; the multiplier is never "eins".
//   Ordinals: the last part is an ordinal stem (erst-, zweit-, ..., zehnt-, zwanzigst-, hundertst-, tausendst-) plus an ending;
//     the word is valid when the same word with the stem replaced by its cardinal (erst → eins, siebt → sieben) is a cardinal.
//   Multiplicatives: a cardinal (or "ein") plus -mal or -fach; a stem ending in "eins" is not one ("einsmal" invalid).
//   Spelling: the tens word 30 is "dreißig" in DE and AT (ß) and "dreissig" in CH (ss). ß is never written in CH (the engine's
//   sharp-s rule then reports dreißig in CH). Everything else is spelled the same in all regions.
// Malformed sequences are rejected by the structure: "zweizwanzig" (no "und"), "einundeins", "hunderthundert",
// "tausendtausend", "tausendhundert", "einsmal", "zweitausendtausend". The reader never accepts upper-case letters.

const UNITS_2_9 = Object.freeze(['zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun']);
// Unit prefix (1 to 9) of a compound: "ein" for 1.
const UNIT_PREFIX = Object.freeze(['ein', ...UNITS_2_9]);
const TEENS = Object.freeze(
  new Set(['zehn', 'elf', 'zwölf', 'dreizehn', 'vierzehn', 'fünfzehn', 'sechzehn', 'siebzehn', 'achtzehn', 'neunzehn'])
);
// Endings of an ordinal ("zweit" + "e" = "zweite"; the stems are listed in makeReader).
const ORDINAL_ENDINGS = Object.freeze(['e', 'en', 'er', 'es', 'em']);
// Word starts that every number word has (a fast reject for the rest of the dictionary-miss words).
const NUMBER_STARTS = Object.freeze([
  'ein',
  'zwei',
  'drei',
  'dritt',
  'vier',
  'fünf',
  'sechs',
  'sech',
  'sieb',
  'acht',
  'neun',
  'zehn',
  'elf',
  'zwölf',
  'zwanzig',
  'dreißig',
  'dreissig',
  'vierzig',
  'fünfzig',
  'sechzig',
  'siebzig',
  'achtzig',
  'neunzig',
  'hundert',
  'tausend',
  'erst',
]);
const WORD_RE = /^[a-zäöüß]+$/;
// The longest number word of the range (999,999 as an ordinal) has about 62 letters; the guard is above it.
const MAX_LENGTH = 90;

// Reader for one spelling of the tens word 30 ('ß' for DE and AT, 'ss' for CH).
function makeReader(thirty) {
  const TENS = new Set(['zwanzig', thirty, 'vierzig', 'fünfzig', 'sechzig', 'siebzig', 'achtzig', 'neunzig']);
  const ORDINAL_STEMS = [
    ['erst', 'eins'],
    ['zweit', 'zwei'],
    ['dritt', 'drei'],
    ['viert', 'vier'],
    ['fünft', 'fünf'],
    ['sechst', 'sechs'],
    ['siebt', 'sieben'],
    ['acht', 'acht'],
    ['neunt', 'neun'],
    ['zehnt', 'zehn'],
    ['elft', 'elf'],
    ['zwölft', 'zwölf'],
    ['dreizehnt', 'dreizehn'],
    ['vierzehnt', 'vierzehn'],
    ['fünfzehnt', 'fünfzehn'],
    ['sechzehnt', 'sechzehn'],
    ['siebzehnt', 'siebzehn'],
    ['achtzehnt', 'achtzehn'],
    ['neunzehnt', 'neunzehn'],
    ['zwanzigst', 'zwanzig'],
    [`${thirty}st`, thirty],
    ['vierzigst', 'vierzig'],
    ['fünfzigst', 'fünfzig'],
    ['sechzigst', 'sechzig'],
    ['siebzigst', 'siebzig'],
    ['achtzigst', 'achtzig'],
    ['neunzigst', 'neunzig'],
    ['hundertst', 'hundert'],
    ['tausendst', 'tausend'],
  ];

  // 1 to 99 (standalone: a single "eins" is allowed; as a prefix only "ein").
  function below100(s, standalone) {
    if (s.length === 0) return false;
    if (standalone && s === 'eins') return true;
    if (UNITS_2_9.includes(s) || TEENS.has(s) || TENS.has(s)) return true;
    for (const unit of UNIT_PREFIX) {
      if (s.length > unit.length + 3 && s.startsWith(`${unit}und`) && TENS.has(s.slice(unit.length + 3))) return true;
    }
    return false;
  }

  // 1 to 999. The multiplier of "hundert" is a number of 1 to 99 as a prefix ("neunzehnhundert", "zweihundert"); without one
  // ("hundert" = 100) only at the start of a number word (bareHundred), so "tausendhundert" is not written.
  function below1000(s, standalone, bareHundred) {
    const at = s.indexOf('hundert');
    if (at < 0) return below100(s, standalone);
    const multiplier = s.slice(0, at);
    const rest = s.slice(at + 'hundert'.length);
    const multiplierOk =
      multiplier === '' ? bareHundred : UNIT_PREFIX.includes(multiplier) || below100(multiplier, false);
    if (!multiplierOk) return false;
    return rest === '' || below100(rest, true);
  }

  // 1 to 999,999 written together.
  function cardinal(s) {
    const at = s.indexOf('tausend');
    if (at < 0) return below1000(s, true, true);
    const multiplier = s.slice(0, at);
    const rest = s.slice(at + 'tausend'.length);
    if (multiplier !== '' && multiplier !== 'ein' && !below1000(multiplier, false, true)) return false;
    return rest === '' || below1000(rest, true, false);
  }

  // Ordinal: the last part is an ordinal stem plus an ending; the word with the stem replaced by its cardinal must be a cardinal.
  function ordinal(s) {
    for (const ending of ORDINAL_ENDINGS) {
      if (!s.endsWith(ending)) continue;
      const stem0 = s.slice(0, s.length - ending.length);
      for (const [stem, cardinalWord] of ORDINAL_STEMS) {
        if (!stem0.endsWith(stem)) continue;
        const prefix = stem0.slice(0, stem0.length - stem.length);
        if (cardinal(prefix + cardinalWord)) return true;
      }
    }
    return false;
  }

  // Multiplicative: cardinal (or "ein") plus -mal or -fach. A stem that ends in "eins" is not one ("einsmal").
  function multiplicative(s) {
    for (const suffix of ['mal', 'fach']) {
      if (!s.endsWith(suffix) || s.length <= suffix.length) continue;
      const stem = s.slice(0, s.length - suffix.length);
      if (stem === 'ein') return true;
      if (stem.endsWith('eins')) continue;
      const reading = stem.endsWith('ein') ? `${stem.slice(0, -3)}eins` : stem;
      if (cardinal(reading)) return true;
    }
    return false;
  }

  return Object.freeze({
    accepts(word) {
      return cardinal(word) || ordinal(word) || multiplicative(word);
    },
  });
}

const READER_DE_AT = makeReader('dreißig');
const READER_CH = makeReader('dreissig');

// W6-Nacharbeit R3: the number starts by first letter. The engine asks for every dictionary miss of a lower-case or
// capitalised word, so the common answer "no" must be cheap: one map lookup on the first code unit rejects most words
// (every word not starting with a, d, e, f, h, n, s, t, v or z, and every capitalised word) before the regular expression.
const STARTS_BY_FIRST = (() => {
  const map = new Map();
  for (const start of NUMBER_STARTS) {
    const list = map.get(start.charCodeAt(0)) ?? [];
    list.push(start);
    map.set(start.charCodeAt(0), list);
  }
  return map;
})();

function startsLikeNumber(word) {
  const starts = STARTS_BY_FIRST.get(word.charCodeAt(0));
  if (starts === undefined) return false;
  for (const start of starts) if (word.startsWith(start)) return true;
  return false;
}

// Region mask of a lower-case word (see the header). 0 when the word is no number word. The ß reader decides DE and AT,
// the ss reader decides CH: a word without the tens word 30 is read the same in both.
export function numeralRegions(word) {
  if (typeof word !== 'string' || word.length < 3 || word.length > MAX_LENGTH) return 0;
  // the start test first (cheap, rejects most words), then the full letter test; both are required as before
  if (!startsLikeNumber(word) || !WORD_RE.test(word)) return 0;
  let mask = 0;
  if (READER_DE_AT.accepts(word)) mask |= 0b011;
  if (READER_CH.accepts(word)) mask |= 0b100;
  return mask;
}

// W7 6b (Paket 6b, Punkt 3): römische Zahlen I bis MMMM in kanonischer Schreibung mit Großbuchstaben (XV, XIX, XXII).
// Mindestens zwei Zeichen: Einzelbuchstaben (I, V, X) bleiben Befunde wie bisher. Gilt in allen Regionen.
const ROEMISCH_RE = /^M{0,4}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
export function isRomanNumeral(word) {
  return typeof word === 'string' && word.length >= 2 && word.length <= 20 && ROEMISCH_RE.test(word);
}

// True when the lower-case word is a number word valid in region r (0 DE, 1 AT, 2 CH), or a roman numeral (6b).
export function isNumeral(word, r) {
  return isRomanNumeral(word) || (numeralRegions(word) & (1 << r)) !== 0;
}
