// Draftbound Orthos: compound split over the DAFSA (PURE: no fs, no Node-only APIs).
//
// A compound is a split of the spelling into >= 2 dictionary keys: the first part needs the BEGIN bit,
// middle parts MIDDLE, the last part END (per region, via payload.mjs compoundRole, which also refuses
// FORBIDDEN and KNOWN_MISSPELLING forms). Extra rules, decided for Hunspell compatibility:
//  - every part has at least options.compoundMin code units and at most options.maxParts parts in total;
//  - parts never contain a break character (hyphen words are handled by the hyphen step only);
//  - at every internal boundary neither neighbouring character is uppercase (CHECKCOMPOUNDCASE-like:
//    "Haus" + "Tür" is rejected, "Haus" + "tür" is accepted);
//  - in CH (r === 2) a part containing ß is never used (CH has no ß).
// Result: the split with the fewest parts; among those the longest first part; then longest next parts.
//
// W6-P: the usable dictionary prefixes of each start are kept in flat typed arrays (no object per prefix) and read by
// index in the same order as before; the choices and their order are unchanged.
//
// W7 Paket 6b (compoundAnalyze, in this order; the first stage that succeeds decides):
//  1. compoundSplit (above), plus Tier 1: a non-initial part also matches its capitalised dictionary form
//     ("Tisch" for "tisch" in "Granittisch", "Stoffen" in "Brokatstoffen"). The roles of both entries are merged.
//  2. searchParts 'fuge': the same role rules, with a linking element (Fugenelement: s, es, en; FUGEN_NEU) between parts
//     ("Eides|sprache", "Gefühls|warm", "Zwerg|en|ingenieur"). The linker belongs to the part before it.
//  3. searchParts 'locker': every part is a valid word of the region (adjectives and participles included, as in
//     "graublond", "begriffsreich", "arkanmechanische"), at least LOCKER_MIN letters, no particle or function word
//     (LOCKER_STOP, "Eisenfast" is not a compound), at most LOCKER_MAX_PARTS parts, linking elements allowed.
//     Only reached when stages 1 and 2 fail, so no word accepted before changes status.
//  Stages 2 and 3 ask the word formation rules of compound-first-part.mjs at every boundary they build (boundaryAdmissible): the part of speech
//  of the first part, the linking s after a suffix, and the linking s of a feminine noun that the dictionary proves. A split that fails them is
//  not built, so another split of the same word can still succeed. options.skipBoundaryRules turns them off (fugenVarianten needs the split of a
//  wrong word). The rules need the part-of-speech readings (options.tagsOf); without them the stages decide as before.

import { BEGIN, MIDDLE, END, STANDALONE, compoundRole, has, isCompoundFreeMarked, set, validForm } from './payload.mjs';
// W7 6b: number words (numerals.mjs) are not compound parts of the linker and locker stages.
import { numeralRegions } from './numerals.mjs';
import { isDegreeFirstPart, isVerbParticle } from './compound-classes.mjs';
import {
  hasReadings,
  isAdmissibleFirstPart,
  isFeminineNoun,
  isKnownWord,
  isVerbFormHead,
  lacksLinkingS,
} from './compound-first-part.mjs';
import { isResultativePair } from './resultative-pairs.mjs';
// W7 GL-7c: Berufs- und Personennomen als Erstglied (BEGIN, nur wenn das Wort in der Region eigenständig gilt).
import { BERUF_ERSTGLIED, beginErlaubt } from './gl7c-regeln.mjs';
// W7 RP-S: Nationalsprach-Adjektive als Erstglied („Polnischkenntnisse“), über erstgliedRegel (unten) mit Endteil-Mindestlänge.
import { SPRACHE_ENDTEIL_MIN, SPRACHE_ERSTGLIED } from './rps-regeln.mjs';

const CH = 2;

// W7 6b: Fugenelemente zwischen zwei Teilen (dieselbe Liste wie suggest.mjs LINKERS).
export const FUGEN = Object.freeze(['s', 'es', 'n', 'en', 'e', 'er']);
// W7 6b: the linking elements the new stages use: s, es and en cover the sample ("Gefühls|warm", "Eides|sprache",
// "Zwergen|ingenieur"). e, er and n would accept typos such as "Netzwerkekarrte" and are left out.
export const FUGEN_NEU = Object.freeze(['s', 'es', 'en']);
// W7 6b: the linker stage (fuge) builds at most this many parts ("Seefahrts|register" has three).
export const FUGE_MAX_PARTS = 3;
// W7 6b, Lockerstufe: Mindestlänge eines Teils, höchstens so viele Teile, Partikel und Funktionswörter, die nie als Teil zählen.
export const LOCKER_MIN = 4;
export const LOCKER_MAX_PARTS = 2;
// W7 6b: a compound (fuge or locker stage) is not accepted when one edit away from a frequent valid word of the same kind
// (rank class >= this value, as in project-forms.mjs): "vieleicht" is a typo of "vielleicht", "Grossmeister" of "Großmeister".
export const TIPP_NACHBAR_RANG = 5;

// W7 6b: a compound that starts in lower case is an adjective (German nouns are capitalised), so its last part must be an
// adjective element: a closed list of adjective roots, or an adjective suffix, each with an optional inflection ending.
// "erinnerungsstark", "gefühlswarm", "begriffsreich", "silberblondes", "arkanmechanische" qualify; "hausmeister" and
// "nahrungsquelle" do not (their last parts are nouns).
const ADJEKTIV_WURZELN = new Set([
  'stark',
  'warm',
  'kalt',
  'heiß',
  'blond',
  'blau',
  'grau',
  'rot',
  'weiß',
  'grün',
  'gelb',
  'schwarz',
  'braun',
  'bunt',
  'hell',
  'dunkel',
  'rein',
  'klar',
  'frei',
  'reich',
  'arm',
  'los',
  'voll',
  'leer',
  'nah',
  'fern',
  'tief',
  'hoch',
  'breit',
  'lang',
  'kurz',
  'groß',
  'klein',
  'jung',
  'alt',
  'neu',
  'gut',
  'schlecht',
  'schön',
  'hart',
  'weich',
  'leicht',
  'schwer',
  'fest',
  'dicht',
  'dünn',
  'dick',
  'eng',
  'weit',
  'wild',
  'zahm',
  'still',
  'stumm',
  'taub',
  'blind',
  'krank',
  'gesund',
  'stolz',
  'glatt',
  'sicher',
  'wert',
  'eigen',
  'fremd',
  'gleich',
  'ähnlich',
  'recht',
  'treu',
  'wahr',
  'echt',
  'nackt',
  'roh',
  'zart',
  'sanft',
  'mild',
  'scharf',
  'spitz',
  'flach',
  'rund',
  'schmal',
  'steil',
  'schnell',
  'langsam',
  'ruhig',
  'laut',
  'leise',
  'genau',
  'kühl',
  'feucht',
  'trocken',
  'bitter',
  'süß',
  'sauer',
  'salzig',
  'herb',
  'fleißig',
  'rot',
  'magisch',
  'mächtig',
]);
const ADJEKTIV_SUFFIX =
  /(isch|lich|ig|bar|sam|haft|los|voll|mäßig|artig|förmig|würdig|kundig|fähig|wert|frei|reich|arm|gleich)$/u;
// W6 nacharbeit R1: end parts of the -tein / -stein family that a compound may not end with (fuge and locker stages only).
const TEIN_ENDE = /^(tein|stein)(s|e|en|er|es)?$/u;
const ADJEKTIV_ENDUNGEN = ['', 'e', 'en', 'em', 'er', 'es', 'n', 's'];
// Nouns that end in the adjective suffix -isch (not adjectives).
const ADJEKTIV_KEINE = new Set(['tisch', 'fisch']);
/**
 * FEHLALARM-RK24N: verb forms that end a lower case compound of an adjective or adverb and a verb ("fein|mahlen", "viel|gelobt", "links|abbiegend").
 * RW 2024 §§ 34 and 36 list such pairs as variants ("fein mahlen / feinmahlen", "viel gelobt / vielgelobt"). The caller checks that the form is a valid word.
 *  - isInfinitiveEnding: an infinitive (-en, -ern, -eln). The rules name the pairs one by one (fein mahlen / feinmahlen, but auswendig lernen only
 *    separate), so an infinitive qualifies only as a resultative predicative of § 34 (2.1) that the rules list as a double spelling (see
 *    resultative-pairs.mjs); a manner adverbial ("laut lachen", "gut essen") or an unlisted pair stays an error.
 *  - isParticipleEnding: a participle II (ge-, an inseparable prefix, or a separable prefix before ge-, also with an adjective ending: "vielgelobte")
 *    or a participle I (-end). § 36 lets a first part that is neither extended nor compared stand together or apart with a participle.
 */
const INFINITIVE_ENDING = /^[a-zäöüß]{3,}(?:en|ern|eln)$/u;
// Separable verb particles before the ge- of a participle II ("an|ge|stellt", "her|aus|ge|nommen"): a closed grammatical class.
const VERB_PARTICLES =
  '(?:ab|an|auf|aus|bei|dar|durch|ein|empor|entgegen|fort|her|heran|herauf|heraus|herbei|herein|herum|herunter|hervor|hin|hinab|hinauf|hinaus|hinein|hinunter|hinweg|los|mit|nach|nieder|um|umher|vor|voran|voraus|vorbei|vorüber|weg|weiter|wieder|zu|zurück|zusammen)';
const PARTICIPLE_ENDING = new RegExp(
  `^(?:(?:${VERB_PARTICLES})?ge[a-zäöüß]{2,}(?:t|en)|(?:${VERB_PARTICLES})?(?:be|ent|emp|er|ver|zer|miss|über|unter|hinter|wider)[a-zäöüß]{3,}(?:t|en)|[a-zäöüß]{3,}(?:end|elnd|ernd))(?:e|er|en|es|em)?$`,
  'u'
);
const VARIANT_FIRST_PART_MAX_PARTICIPLE = 7;
export function isInfinitiveEnding(form) {
  return INFINITIVE_ENDING.test(String(form).toLocaleLowerCase('de-DE'));
}
export function isParticipleEnding(form) {
  return PARTICIPLE_ENDING.test(String(form).toLocaleLowerCase('de-DE'));
}
/**
 * The first part may stand together with the verb form `last` according to the rules' variants: valid as written in lower case, no linking element, and
 * by the part-of-speech readings (tagsOf) an adjective or adverb that is no pronoun, article, negation, conjunction, auxiliary, modal or finite or
 * infinite verb form ("wirgehen", "habegesagt", "kannsehen" stay wrong). Without tagsOf there is no variant.
 */
const FIRST_PART_FORBIDDEN_TAG = /^(?:PRO|ART|NEG|KON|VER:(?:AUX|MOD|INF|PA|[123]))/u;
const FIRST_PART_REQUIRED_TAG = /^(?:ADJ|ADV:(?:MOD|LOK))/u;
function isAdjectiveForm(form, tagsOf) {
  const tags = tagsOf(form.toLocaleLowerCase('de-DE')) ?? [];
  return tags.some((tag) => tag.startsWith('ADJ')) && !tags.some((tag) => tag.startsWith('VER'));
}
function hasInfinitiveReading(form, tagsOf) {
  const lower = form.toLocaleLowerCase('de-DE');
  const candidates = lower.startsWith('zu') ? [lower, lower.slice(2)] : [lower];
  return candidates.some((candidate) => (tagsOf(candidate) ?? []).some((tag) => /^VER:INF(?:$|:)/u.test(tag)));
}
function variantFirstPart(before, last, link, r, tagsOf) {
  if (link !== '' || typeof tagsOf !== 'function') return false;
  if (before.en.low === undefined || !validForm(before.en.low, r, before.form)) return false;
  const first = before.form.toLocaleLowerCase('de-DE');
  const tags = tagsOf(before.form) ?? tagsOf(first) ?? [];
  if (!tags.some((tag) => FIRST_PART_REQUIRED_TAG.test(tag)) || tags.some((tag) => FIRST_PART_FORBIDDEN_TAG.test(tag)))
    return false;
  if (first.length < 3 || /(?:en|ern|eln)$/u.test(first)) return false;
  if (isParticipleEnding(last)) return first.length <= VARIANT_FIRST_PART_MAX_PARTICIPLE;
  // § 36 (1.5), (2.2): a degree word before an adjective form (also inflected or superlative): "hochwichtigsten", "halbkahlen".
  if (isDegreeFirstPart(first) && isAdjectiveForm(last, tagsOf)) return true;
  if (!isInfinitiveEnding(last)) return false;
  const infinitive = last.toLocaleLowerCase('de-DE');
  if (isResultativePair(first, infinitive)) return true;
  return isVerbParticle(first) && hasInfinitiveReading(infinitive, tagsOf);
}

export function istAdjektivEndglied(form) {
  const f = String(form).toLocaleLowerCase('de-DE');
  for (const ende of ADJEKTIV_ENDUNGEN) {
    if (!f.endsWith(ende)) continue;
    const wurzel = f.slice(0, f.length - ende.length);
    if (ADJEKTIV_KEINE.has(wurzel)) continue;
    if (wurzel.length >= 2 && (ADJEKTIV_WURZELN.has(wurzel) || ADJEKTIV_SUFFIX.test(wurzel))) return true;
  }
  return false;
}

// W7 6b: the spellings one edit away from `word` (deletion, substitution, insertion, transposition; alphabet of the German
// letters), the sharp-s spellings (ss ↔ ß) and the word with its first letter in the other case. Without the word itself.
const TIPP_ALPHABET = 'abcdefghijklmnopqrstuvwxyzäöüß';
export function tippNachbarn(word) {
  const out = new Set();
  const n = word.length;
  for (let i = 0; i < n; i++) {
    out.add(word.slice(0, i) + word.slice(i + 1));
    for (const ch of TIPP_ALPHABET) if (ch !== word[i]) out.add(word.slice(0, i) + ch + word.slice(i + 1));
    if (i < n - 1 && word[i] !== word[i + 1]) out.add(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
  }
  for (let i = 0; i <= n; i++) for (const ch of TIPP_ALPHABET) out.add(word.slice(0, i) + ch + word.slice(i));
  if (word.includes('ss')) out.add(word.replaceAll('ss', 'ß'));
  if (word.includes('ß')) out.add(word.replaceAll('ß', 'ss'));
  const flip = caseVariantAt(word, 0);
  if (flip !== null) out.add(flip);
  out.delete(word);
  out.delete('');
  return [...out];
}
export const LOCKER_STOP = Object.freeze(
  new Set([
    'fast',
    'sehr',
    'nicht',
    'auch',
    'nur',
    'noch',
    'schon',
    'dann',
    'doch',
    'sogar',
    'wohl',
    'also',
    'dort',
    'hier',
    'jetzt',
    'bald',
    'eben',
    'gern',
    'ganz',
    'mal',
    'immer',
    'nie',
    'kaum',
    'etwa',
    'gar',
    'zwar',
    'denn',
    'bis',
    'seit',
    'ohne',
    'gegen',
    'durch',
    'und',
    'oder',
    'aber',
    'als',
    'wie',
    'wenn',
    'weil',
    'dass',
    'das',
    'der',
    'die',
    'den',
    'dem',
    'des',
    'ist',
    'sind',
    'war',
    'hat',
    'bin',
    'sei',
    'für',
    'über',
    'unter',
    'nach',
    'vor',
    'von',
    'mit',
    'bei',
    'auf',
    'aus',
    'zum',
    'zur',
    'vom',
    'ein',
    'eine',
    'einen',
    'einer',
    'einem',
    'eines',
    'mehr',
    'weniger',
    'selbst',
    'zumal',
    'indes',
    'sowie',
  ])
);

// Erstglied-Regel (BEGIN) für ein Teilwort mit dem Payload des Teilwortes in Region r; endteilLaenge = Länge des Restes.
// Berufs- und Personennomen (GL-7c) nur, wenn sie eigenständig gelten (STANDALONE). Nationalsprach-Adjektive (RP-S) schon,
// wenn sie gültig sind (validForm, „Polnisch“ ist im Artefakt amtlich gelistet ohne STANDALONE-Bit) und der Endteil mindestens
// SPRACHE_ENDTEIL_MIN Buchstaben hat.
const erstgliedRegel = (part, payload, r, endteilLaenge) =>
  (BERUF_ERSTGLIED.has(part) && has(payload, STANDALONE, r)) ||
  (SPRACHE_ERSTGLIED.has(part) && endteilLaenge >= SPRACHE_ENDTEIL_MIN && validForm(payload, r, part));

// Scratch storage shared by calls (compoundSplit does not re-enter itself). Grown on demand, never shrunk.
const scratch = {
  size: 0,
  scanEnds: null, // merged prefixScan output (word.length entries at most)
  scanValues: null, // DAFSA value of the lower-case entry, -1 when the entry exists only as capitalised form (6b)
  scanExtra: null, // 6b: roles of the capitalised entry at the same end (0 when none)
  lowEnds: null, // prefixScan of the word itself
  lowValues: null,
  altEnds: null, // prefixScan of the word with its capitalised first letter (non-initial parts)
  altValues: null,
  listEnd: null, // flat usable prefixes of all starts: end boundary ...
  listPayload: null, // ... and payload
  listStart: null, // per start: first index in the flat lists, -1 = not built in this call
  listCount: null, // per start: number of usable prefixes
  scanMarks: null, // W6-N2: 1 = the scan entry is a project BEGIN part (options.overlayBegin)
  listOverlay: null, // W6-N2: 1 = the kept entry is a project BEGIN part
};

function ensureScratch(n) {
  if (scratch.size >= n) return;
  const size = Math.max(n, 2 * scratch.size);
  scratch.size = size;
  scratch.scanEnds = new Int32Array(size);
  scratch.scanValues = new Int32Array(size);
  scratch.scanExtra = new Uint32Array(size);
  scratch.lowEnds = new Int32Array(size);
  scratch.lowValues = new Int32Array(size);
  scratch.altEnds = new Int32Array(size);
  scratch.altValues = new Int32Array(size);
  // Starts 0..n-1 hold at most n - start prefixes each: n (n + 1) / 2 entries in all.
  const flat = (size * (size + 1)) / 2;
  scratch.listEnd = new Int32Array(flat);
  scratch.listPayload = new Uint32Array(flat);
  scratch.listStart = new Int32Array(size + 1);
  scratch.listCount = new Int32Array(size + 1);
  scratch.scanMarks = new Uint8Array(size);
  scratch.listOverlay = new Uint8Array(flat);
}

function isUpperUnit(ch) {
  return ch !== ch.toLowerCase();
}

// W7 6b: the word with its character at `start` capitalised (same length), or null when that changes nothing or not one unit.
function upperFirstAt(word, start) {
  const ch = word.charAt(start);
  const up = ch.toLocaleUpperCase('de-DE');
  if (up === ch || up.length !== 1) return null;
  return word.slice(0, start) + up + word.slice(start + 1);
}

// W7 6b: the word with its character at `start` in the other case (same length), or null when there is none.
function caseVariantAt(word, start) {
  const ch = word.charAt(start);
  const low = ch.toLocaleLowerCase('de-DE');
  const other = ch === low ? ch.toLocaleUpperCase('de-DE') : low;
  if (other === ch || other.length !== 1) return null;
  return word.slice(0, start) + other + word.slice(start + 1);
}

/**
 * @param dafsa      reader from createDafsa()
 * @param payloads   Uint32Array, index = DAFSA value
 * @param word       spelling to split (exact case)
 * @param r          region index
 * @param options    { compoundMin, maxParts, breakCodes: Set<number> }
 * @returns null or { parts: [{ form, payload }] }
 */
export function compoundSplit(dafsa, payloads, word, r, options) {
  const n = word.length;
  const minLen = options.compoundMin;
  const maxParts = options.maxParts;
  if (n < 2 * minLen || maxParts < 2) return null;
  const breakCodes = options.breakCodes;
  const noSharpS = r === CH;
  // W7 6b: a word that starts in lower case is an adjective or verb compound; its last part then uses its lower-case entry
  // only ("nahrungsquelle" is not "nahrungs" + "Quelle").
  const kleinerAnfangWort = word.charAt(0) !== word.charAt(0).toLocaleUpperCase('de-DE');

  ensureScratch(n);
  const {
    scanEnds,
    scanValues,
    scanExtra,
    lowEnds,
    lowValues,
    altEnds,
    altValues,
    listEnd,
    listPayload,
    listStart,
    listCount,
    scanMarks,
    listOverlay,
  } = scratch;
  listStart.fill(-1, 0, n + 1);
  let used = 0;

  // W6-N2: project BEGIN parts (options.overlayBegin: exact words of the project overlay) join the DAFSA prefixes of a start.
  // A DAFSA prefix wins at the same end. A project part has the BEGIN role only, so it can be the first part alone.
  const projectBegins = options.overlayBegin && options.overlayBegin.size ? options.overlayBegin : null;
  const projectBeginPayload = (1 << (BEGIN + r)) >>> 0;
  const mergeProjectBegins = (start, count) => {
    const byEnd = new Map();
    for (let k = 0; k < count; k++)
      byEnd.set(scanEnds[k], { value: scanValues[k], extra: scanExtra[k], project: false });
    for (const part of projectBegins) {
      if (!part || !word.startsWith(part, start)) continue;
      const end = start + part.length;
      if (end <= n && !byEnd.has(end)) byEnd.set(end, { value: -1, extra: 0, project: true });
    }
    const ends = [...byEnd.keys()].sort((a, b) => a - b);
    ends.forEach((end, k) => {
      const row = byEnd.get(end);
      scanEnds[k] = end;
      scanValues[k] = row.value;
      scanExtra[k] = row.extra;
      scanMarks[k] = row.project ? 1 : 0;
    });
    return ends.length;
  };

  // W7 6b (Tier 1): merges the prefixes of the word with those of its capitalised variant (both sorted by end).
  const payloadAt = (value) => (value >= 0 ? (payloads[value] ?? 0) : 0);
  // Only a valid capitalised form adds roles (a compound-only capital entry does not; see entriesAt).
  const altPayload = (value) => {
    const p = payloadAt(value);
    return validForm(p, r, '') ? p : 0;
  };
  const mergeScans = (lowCount, altCount) => {
    let i = 0;
    let j = 0;
    let k = 0;
    while (i < lowCount || j < altCount) {
      const eLow = i < lowCount ? lowEnds[i] : Infinity;
      const eAlt = j < altCount ? altEnds[j] : Infinity;
      if (eLow === eAlt) {
        scanEnds[k] = eLow;
        scanValues[k] = lowValues[i];
        scanExtra[k] = altPayload(altValues[j]);
        i++;
        j++;
      } else if (eLow < eAlt) {
        scanEnds[k] = eLow;
        scanValues[k] = lowValues[i];
        scanExtra[k] = 0;
        i++;
      } else {
        scanEnds[k] = eAlt;
        scanValues[k] = -1;
        scanExtra[k] = altPayload(altValues[j]);
        j++;
      }
      k++;
    }
    return k;
  };

  // Usable dictionary prefixes starting at `start`, in increasing end order. Built once per start (listStart).
  // Returns the start index of its list in the flat arrays (its count is listCount[start]).
  const partsFrom = (start) => {
    if (listStart[start] !== -1) return start;
    const base = used;
    const lowCount = dafsa.prefixScan(word, start, lowEnds, lowValues);
    // options.noAlt: the suggestion candidates are judged without the capitalised variants (the first stage as before 6b).
    const upper = start > 0 && options.noAlt !== true ? upperFirstAt(word, start) : null;
    const altCount = upper !== null ? dafsa.prefixScan(upper, start, altEnds, altValues) : 0;
    let count = mergeScans(lowCount, altCount);
    if (projectBegins !== null) count = mergeProjectBegins(start, count);
    let kept = 0;
    for (let k = 0; k < count; k++) {
      const end = scanEnds[k];
      if (end - start < minLen) continue;
      let usable = true;
      for (let i = start; i < end && usable; i++) {
        const code = word.charCodeAt(i);
        if (breakCodes.has(code)) usable = false;
        else if (noSharpS && code === 0xdf) usable = false;
      }
      if (!usable) continue;
      const project = projectBegins !== null && scanMarks[k] === 1;
      let payload;
      if (project) {
        payload = projectBeginPayload;
      } else {
        const low = scanValues[k] >= 0 ? payloads[scanValues[k]] : undefined;
        const extra = kleinerAnfangWort && end === n ? 0 : scanExtra[k];
        payload = low === undefined ? (extra !== 0 ? extra : undefined) : (low | extra) >>> 0;
      }
      if (payload === undefined) continue;
      // W7 GL-7c: Berufs- und Personennomen (Müller, Tischler, …) sind Erstglieder, wenn sie in dieser Region gelten.
      if (!project && erstgliedRegel(word.slice(start, end), payload, r, word.length - end) && beginErlaubt(word, end))
        payload = set(payload, BEGIN, r);
      listEnd[base + kept] = end;
      listPayload[base + kept] = payload;
      listOverlay[base + kept] = project ? 1 : 0;
      kept++;
    }
    used = base + kept;
    listStart[start] = base;
    listCount[start] = kept;
    return start;
  };

  const boundaryOk = (p) => !isUpperUnit(word[p - 1]) && !isUpperUnit(word[p]);
  const canBegin = (payload) => compoundRole(payload, BEGIN, r);
  const canMiddle = (payload) => compoundRole(payload, MIDDLE, r);
  const canEnd = (payload) => compoundRole(payload, END, r);

  // Forward layers: layers[k][p] = 1 when k parts (BEGIN, MIDDLE...) can end exactly at boundary p.
  // Finds the fewest total parts (k + 1, the last part being END).
  const layers = [null];
  const first = new Uint8Array(n + 1);
  let anyFirst = false;
  {
    const f = partsFrom(0);
    for (let q = listStart[f], qe = q + listCount[f]; q < qe; q++) {
      const end = listEnd[q];
      if (end < n && canBegin(listPayload[q])) {
        first[end] = 1;
        anyFirst = true;
      }
    }
  }
  if (!anyFirst) return null;
  layers.push(first);
  let total = 0;
  for (let k = 1; k <= maxParts - 1 && total === 0; k++) {
    const layer = layers[k];
    for (let p = 1; p < n && total === 0; p++) {
      if (layer[p] === 0 || !boundaryOk(p)) continue;
      const f = partsFrom(p);
      for (let q = listStart[f], qe = q + listCount[f]; q < qe; q++) {
        if (listEnd[q] === n && canEnd(listPayload[q])) {
          total = k + 1;
          break;
        }
      }
    }
    if (total !== 0 || k + 1 > maxParts - 1) break;
    const next = new Uint8Array(n + 1);
    let anyNext = false;
    for (let p = 1; p < n; p++) {
      if (layer[p] === 0 || !boundaryOk(p)) continue;
      const f = partsFrom(p);
      for (let q = listStart[f], qe = q + listCount[f]; q < qe; q++) {
        const end = listEnd[q];
        if (end < n && canMiddle(listPayload[q])) {
          next[end] = 1;
          anyNext = true;
        }
      }
    }
    if (!anyNext) break;
    layers.push(next);
  }
  if (total === 0) return null;

  // Backward flags for exactly `total` parts: back[k][p] = a completion from boundary p after k parts exists.
  const lastK = total - 1;
  const back = new Array(lastK + 1);
  for (let k = lastK; k >= 1; k--) {
    const flags = new Uint8Array(n + 1);
    for (let p = 1; p < n; p++) {
      if (!boundaryOk(p)) continue;
      const f = partsFrom(p);
      for (let q = listStart[f], qe = q + listCount[f]; q < qe; q++) {
        const end = listEnd[q];
        const payload = listPayload[q];
        const ok = k === lastK ? end === n && canEnd(payload) : end < n && canMiddle(payload) && back[k + 1][end] === 1;
        if (ok) {
          flags[p] = 1;
          break;
        }
      }
    }
    back[k] = flags;
  }

  // Longest admissible first part (the first one of the longest end wins, as before).
  let chosenFirst = -1;
  {
    const f = partsFrom(0);
    for (let q = listStart[f], qe = q + listCount[f]; q < qe; q++) {
      const end = listEnd[q];
      if (end < n && canBegin(listPayload[q]) && back[1][end] === 1) {
        if (chosenFirst === -1 || end > listEnd[chosenFirst]) chosenFirst = q;
      }
    }
  }
  if (chosenFirst === -1) return null;

  const parts = [
    {
      form: word.slice(0, listEnd[chosenFirst]),
      payload: listPayload[chosenFirst],
      ...(listOverlay[chosenFirst] === 1 ? { overlay: true } : {}),
    },
  ];
  let cur = listEnd[chosenFirst];
  for (let k = 1; k <= lastK - 1; k++) {
    let chosen = -1;
    const f = partsFrom(cur);
    for (let q = listStart[f], qe = q + listCount[f]; q < qe; q++) {
      const end = listEnd[q];
      if (end < n && canMiddle(listPayload[q]) && back[k + 1][end] === 1) {
        if (chosen === -1 || end > listEnd[chosen]) chosen = q;
      }
    }
    if (chosen === -1) return null;
    parts.push({
      form: word.slice(cur, listEnd[chosen]),
      payload: listPayload[chosen],
      ...(listOverlay[chosen] === 1 ? { overlay: true } : {}),
    });
    cur = listEnd[chosen];
  }
  let last = -1;
  {
    const f = partsFrom(cur);
    for (let q = listStart[f], qe = q + listCount[f]; q < qe; q++) {
      if (listEnd[q] === n && canEnd(listPayload[q])) {
        last = q;
        break;
      }
    }
  }
  if (last === -1) return null;
  parts.push({
    form: word.slice(cur, n),
    payload: listPayload[last],
    ...(listOverlay[last] === 1 ? { overlay: true } : {}),
  });
  return { parts };
}

// OT3 (compound-free marker, payload.mjs isCompoundFreeMarked): a form that the artifact build marked as a word of the speller only (K5/K6 forms, non-base forms of
// reviewed entries; MORPHOLOGY + NOSUGGEST in the region, no other payload has this pair) is read as it was before the import, without its STANDALONE bit. It is no
// valid part (locker), no standalone head of a linked compound (fuge) and adds or changes no role.
function compoundView(payload, r) {
  return isCompoundFreeMarked(payload, r) ? (payload & ~(1 << (STANDALONE + r))) >>> 0 : payload;
}

// W7 6b: usable entries of one part starting at `start` for the searches below: the word's own spelling and its capitalised
// variant (roles merged), and project BEGIN parts. altFirst: the capitalised variant is also used at the start of the word
// (adjective compounds such as "erinnerungsstark"; locker search only). Sorted by end; breakCodes and ß in CH are excluded.
function entriesAt(dafsa, payloads, word, start, r, options, minLen, altFirst) {
  const n = word.length;
  const cap = n - start;
  const lowE = new Int32Array(cap);
  const lowV = new Int32Array(cap);
  const lowCount = dafsa.prefixScan(word, start, lowE, lowV);
  // The other spelling of the first letter: capitalised inside a word (start > 0), and at the start of a word in the locker
  // search, where either case is possible ("Arkan" + "Magier" uses "arkan"; "erinnerungs" uses "Erinnerung").
  const upper = start > 0 ? upperFirstAt(word, start) : altFirst ? caseVariantAt(word, start) : null;
  const altE = new Int32Array(cap);
  const altV = new Int32Array(cap);
  const altCount = upper !== null ? dafsa.prefixScan(upper, start, altE, altV) : 0;
  // byEnd: roles of both spellings; lowByEnd: the spelling as written (used for a last part that stays lower-case).
  const lowByEnd = new Map();
  for (let k = 0; k < lowCount; k++) lowByEnd.set(lowE[k], compoundView(payloads[lowV[k]] ?? 0, r));
  // Only a valid capitalised form adds roles (a compound-only capital entry does not, "Karrte" in "Netzwerkekarrte").
  // standByEnd: the spelling as written or its capital is a standalone word (a linked compound needs such a head).
  const standByEnd = new Map();
  for (const [end, p] of lowByEnd) standByEnd.set(end, validForm(p, r, '') && has(p, STANDALONE, r));
  // capStandByEnd: the capitalised form is a standalone word (a noun such as "Hüter" or "Tisch"; not a verb form).
  const capStandByEnd = new Map();
  const byEnd = new Map(lowByEnd);
  for (let k = 0; k < altCount; k++) {
    const p = compoundView(payloads[altV[k]] ?? 0, r);
    if (!validForm(p, r, '')) continue;
    if (has(p, STANDALONE, r)) {
      standByEnd.set(altE[k], true);
      capStandByEnd.set(altE[k], true);
    }
    byEnd.set(altE[k], ((byEnd.get(altE[k]) ?? 0) | p) >>> 0);
  }
  const overlayEnds = new Set();
  const projectBegins = options.overlayBegin && options.overlayBegin.size ? options.overlayBegin : null;
  if (projectBegins !== null) {
    for (const part of projectBegins) {
      if (!part || !word.startsWith(part, start)) continue;
      const end = start + part.length;
      if (end <= n && !byEnd.has(end)) {
        byEnd.set(end, (1 << (BEGIN + r)) >>> 0);
        overlayEnds.add(end);
      }
    }
  }
  const breakCodes = options.breakCodes;
  const noSharpS = r === CH;
  const out = [];
  for (const end of [...byEnd.keys()].sort((a, b) => a - b)) {
    if (end - start < minLen) continue;
    let usable = true;
    for (let i = start; i < end && usable; i++) {
      const code = word.charCodeAt(i);
      if (breakCodes.has(code)) usable = false;
      else if (noSharpS && code === 0xdf) usable = false;
    }
    if (!usable) continue;
    out.push({
      end,
      payload: byEnd.get(end),
      low: lowByEnd.get(end),
      overlay: overlayEnds.has(end),
      standalone: standByEnd.get(end) === true || overlayEnds.has(end),
      capStandalone: capStandByEnd.get(end) === true,
    });
  }
  return out;
}

// The lookups the boundary rules need from the dictionary (compound-first-part.mjs has no dictionary access of its own).
function exactValid(dafsa, payloads, form, r) {
  const value = dafsa.lookup(form);
  return value >= 0 && validForm(payloads[value] ?? 0, r, form);
}
// First part of the first-stage split of `candidate` when that split has exactly two parts, else null. Judged like a suggestion candidate (noAlt).
function firstStageFirstPart(dafsa, payloads, candidate, r, options) {
  const split = compoundSplit(dafsa, payloads, candidate, r, { ...options, noAlt: true });
  return split !== null && split.parts.length === 2 ? split.parts[0].form : null;
}
// The dictionary gives the form the role of a first part, as written or with its first letter in the other case ("Sofort" for "sofort").
function beginRoleInEitherCase(dafsa, payloads, form, r) {
  for (const spelling of [form, caseVariantAt(form, 0)]) {
    if (spelling === null) continue;
    const value = dafsa.lookup(spelling);
    if (value >= 0 && compoundRole(payloads[value] ?? 0, BEGIN, r)) return true;
  }
  return false;
}
// The form is a noun of the dictionary: a valid word in the spelling with a capital first letter ("Stasis", "Gottes"; "Liebes" and "Arbeits" are
// linking forms only, "liebes" is an adjective form).
function isDictionaryNoun(dafsa, payloads, form, r) {
  return exactValid(dafsa, payloads, upperFirstAt(form, 0) ?? form, r);
}
// The correction of a missing linking s at one boundary, or null: `text` is the part before the boundary (without linking element), `rest` the
// word after it, `prefix` the word before the part. Rule 2 (after a suffix) applies at every boundary. Rule 3 applies at the first boundary: a
// feminine noun without a compound role of its own whose form in -s is the first part of a first-stage compound with the same rest. The form in
// -s must be the linking form of that noun: when it is a noun of the dictionary itself, the role is its own ("Stasis", "Gottes"), and the rule
// does not decide. Neither rule applies before an infinitive or a participle I ("Zeitung|lesen") or before a mere ending ("-liche" is no word).
function missingLinkingS(dafsa, payloads, r, options, { prefix, text, rest }) {
  const tagsOf = options.tagsOf;
  if (!hasReadings(tagsOf, text) || isVerbFormHead(rest, tagsOf) || !isKnownWord(rest, tagsOf)) return null;
  const candidate = `${prefix}${text}s${rest}`;
  if (lacksLinkingS(text, tagsOf)) return candidate;
  const byDictionary =
    prefix === '' &&
    isFeminineNoun(text, tagsOf) &&
    !beginRoleInEitherCase(dafsa, payloads, text, r) &&
    !isDictionaryNoun(dafsa, payloads, `${text}s`, r) &&
    firstStageFirstPart(dafsa, payloads, candidate, r, options) === `${text}s`;
  return byDictionary ? candidate : null;
}

// W7 6b: searches a split with linking elements. modus 'fuge': the roles of compoundSplit (BEGIN, MIDDLE, END) with an
// optional linker before each later part. modus 'locker': every part is a valid word (validForm), at least LOCKER_MIN
// letters (a capitalised three-letter first part such as "Eid" is allowed), not in LOCKER_STOP. Breadth-first over the end
// position of the parts, so the fewest parts win.
function searchParts(dafsa, payloads, word, r, options, modus) {
  const n = word.length;
  const locker = modus === 'locker';
  const minLen = locker ? Math.max(3, options.compoundMin) : options.compoundMin;
  const maxParts = locker ? Math.min(options.maxParts, LOCKER_MAX_PARTS) : Math.min(options.maxParts, FUGE_MAX_PARTS);
  const grossAnfang = word.charAt(0) !== word.charAt(0).toLocaleLowerCase('de-DE');
  if (n < 2 * minLen || maxParts < 2) return null;
  const cache = new Map();
  const teileAb = (start) => {
    let liste = cache.get(start);
    if (liste === undefined) {
      liste = entriesAt(dafsa, payloads, word, start, r, options, minLen, locker);
      cache.set(start, liste);
    }
    return liste;
  };
  // Locker, word with a lower-case first letter (an adjective compound such as "erinnerungsstark"): the last part must be
  // valid as written, so a noun written lower-case is not taken over by its capitalised entry ("hausmeister" stays wrong
  // only if "meister" were not valid as written; see the measurement). A capitalised word may use the capitalised last part.
  const kleinerAnfang = word.charAt(0) !== word.charAt(0).toLocaleUpperCase('de-DE');
  const partOk = (en, slot, form, before = null, link = '') => {
    if (en.overlay) return slot === 'first' || locker;
    // W6 nacharbeit R1: the -tein / -stein end part is no compound end ("Reichstein", "Lichtein" stay wrong; "Edelstein" is
    // a standalone dictionary word and is never reached here).
    if (slot === 'last' && TEIN_ENDE.test(form.toLocaleLowerCase('de-DE'))) return false;
    // Number words are read by numerals.mjs, never as parts of a linked or locker compound ("Lichteins").
    if (numeralRegions(form.toLocaleLowerCase('de-DE')) !== 0) return false;
    if (locker) {
      if (LOCKER_STOP.has(form.toLocaleLowerCase('de-DE'))) return false;
      // Short parts (below LOCKER_MIN letters) only as a capitalised first part of a capitalised word ("Eid", "Ort"), or as the first part of a lower case
      // compound with a verb form at its end ("fix|angestellt").
      if (
        form.length < LOCKER_MIN &&
        !(slot === 'first' && grossAnfang) &&
        !(
          slot === 'first' &&
          kleinerAnfang &&
          form.length >= 3 &&
          (isParticipleEnding(word.slice(en.end)) || isInfinitiveEnding(word.slice(en.end)))
        ) &&
        // A short adjective after a degree word ("super|gut", "extra|breit"), § 36 (1.5); variantFirstPart decides.
        !(
          slot === 'last' &&
          kleinerAnfang &&
          form.length >= 3 &&
          before !== null &&
          isDegreeFirstPart(before.form.toLocaleLowerCase('de-DE'))
        )
      )
        return false;
      if (slot === 'last' && kleinerAnfang) {
        if (en.low === undefined || !validForm(en.low, r, form)) return false;
        if (istAdjektivEndglied(form)) return true;
        // FEHLALARM-RK24N: a verb form after an adjective or adverb, only where the rules list such variants (see variantFirstPart): the first part is
        // valid as written in lower case (a noun is a dictionary word in capitals only: "tischstehen" stays wrong), short, and joined without a linking element
        // ("Sonnen|schien" for "Sonnenschein", "schwimmen|lernen", "auswendig|lernen" stay wrong).
        return before !== null && variantFirstPart(before, form, link, r, options.tagsOf);
      }
      // A capitalised word whose last part is written in lower case needs a noun of that spelling ("Liedhüter": Hüter) or
      // an adjective element ("Gnomenkundigen"); a verb form alone is no end part ("Netzwerkekarrte": karrte).
      const kleinStart =
        form.charAt(0) === form.charAt(0).toLocaleLowerCase('de-DE') &&
        form.charAt(0) !== form.charAt(0).toLocaleUpperCase('de-DE');
      if (slot === 'last' && kleinStart && !en.capStandalone && !istAdjektivEndglied(form)) return false;
      return validForm(en.payload, r, form);
    }
    if (slot === 'last' && kleinerAnfang && !istAdjektivEndglied(form)) return false;
    const payload = slot === 'last' && kleinerAnfang ? (en.low ?? 0) : en.payload;
    return compoundRole(payload, slot === 'first' ? BEGIN : slot === 'last' ? END : MIDDLE, r);
  };
  // The word formation rules at the boundary after the part `before` (its state), followed by `link` and the rest of the word from q
  // (compound-first-part.mjs). A project part keeps its role as before.
  const boundaryAdmissible = (before, p, link, q) => {
    if (options.skipBoundaryRules === true || before.en.overlay) return true;
    const text = word.slice(before.start, p);
    const isFirst = before.prev === -1;
    if (locker && isFirst && hasReadings(options.tagsOf, text)) {
      const hasBeginRole = beginRoleInEitherCase(dafsa, payloads, text, r);
      if (!isAdmissibleFirstPart(text, options.tagsOf, hasBeginRole, kleinerAnfang, word.slice(q))) return false;
    }
    if (link !== '') return true;
    const boundary = { prefix: word.slice(0, before.start), text, rest: word.slice(q) };
    return missingLinkingS(dafsa, payloads, r, options, boundary) === null;
  };
  // state by end position of a part: the part before (prev, -1 for the first part), the linker in front of it, its start.
  const state = new Map();
  let frontier = [];
  for (const en of teileAb(0)) {
    if (en.end >= n || !partOk(en, 'first', word.slice(0, en.end))) continue;
    state.set(en.end, { prev: -1, link: '', start: 0, en });
    frontier.push(en.end);
  }
  for (let k = 1; k < maxParts && frontier.length > 0; k++) {
    const next = [];
    for (const p of frontier) {
      for (const link of ['', ...FUGEN_NEU]) {
        if (link !== '' && !word.startsWith(link, p)) continue;
        // A linking element follows a standalone word only ("Lebens|mittel", "Gefühls|warm"; "Lern|s" is no head).
        if (link !== '' && state.get(p)?.en.standalone !== true) continue;
        // Fugen-s and -es do not follow a part in -er ("Winterszeit" is no compound of "Winter" and "Zeit").
        if (
          (link === 's' || link === 'es') &&
          /er$/u.test(word.slice(state.get(p).start, p).toLocaleLowerCase('de-DE'))
        )
          continue;
        const q = p + link.length;
        if (q >= n) continue;
        if (link && options.excludedProductiveLinkers?.[r]?.has(word.slice(state.get(p).start, q).toLowerCase()))
          continue;
        // No uppercase unit at the boundary: before the linker, in the linker, or at the start of the next part.
        let grenzeOk = true;
        for (let i = p - 1; i <= q && grenzeOk; i++) if (i >= 0 && isUpperUnit(word[i])) grenzeOk = false;
        if (!grenzeOk) continue;
        // Asked once per boundary, and only when a next part exists.
        let admissible;
        for (const en of teileAb(q)) {
          const form = word.slice(q, en.end);
          if (en.end === n) {
            const first = state.get(p);
            if (
              !partOk(
                en,
                'last',
                form,
                first === undefined ? null : { en: first.en, form: word.slice(first.start, p) },
                link
              )
            )
              continue;
            // A verb form after an adjective or adverb is licensed by variantFirstPart with its own reading of the first part (RW 2024 §§ 34, 36).
            const spellingVariant = locker && kleinerAnfang && !istAdjektivEndglied(form);
            if (!spellingVariant && !(admissible ??= boundaryAdmissible(first, p, link, q))) continue;
            return buildParts(word, state, p, { link, start: q, en, end: n });
          }
          if (!partOk(en, 'middle', form) || state.has(en.end)) continue;
          if (!(admissible ??= boundaryAdmissible(state.get(p), p, link, q))) continue;
          state.set(en.end, { prev: p, link, start: q, en });
          next.push(en.end);
        }
      }
    }
    frontier = next;
  }
  return null;
}

// Parts from the chain of states ending at p, plus the last part. A linker belongs to the part before it: the form of
// part i is its own spelling followed by the linker in front of part i+1, so the forms add up to the word.
function buildParts(word, state, p, last) {
  const chain = [];
  for (let s = p; s !== -1; ) {
    const z = state.get(s);
    chain.push({ start: z.start, end: s, link: z.link, en: z.en });
    s = z.prev;
  }
  chain.reverse();
  chain.push({ start: last.start, end: last.end, link: last.link, en: last.en });
  const parts = chain.map((item, i) => {
    const linkDanach = i + 1 < chain.length ? chain[i + 1].link : '';
    return {
      form: word.slice(item.start, item.end) + linkDanach,
      payload: item.en.payload,
      ...(item.en.overlay ? { overlay: true } : {}),
    };
  });
  // links[j]: the linking element between part j and part j + 1 (Paket 6b Nachrunde: fugenVarianten).
  return { parts, links: chain.slice(1).map((item) => item.link) };
}

/**
 * W7 6b, the complete compound analysis used by the engine (see the header): compoundSplit, then the linker search,
 * then the locker search. Returns null or { parts: [{ form, payload, overlay? }], modus: 'erst' | 'fuge' | 'locker' }.
 */
export function compoundAnalyze(dafsa, payloads, word, r, options) {
  const teil = compoundSplit(dafsa, payloads, word, r, options);
  if (teil !== null) return { ...teil, modus: 'erst', links: teil.parts.slice(1).map(() => '') };
  // options.noLocker: the suggestion candidates (engine.mjs suggest) are judged by the first stage only.
  if (options.noLocker === true) return null;
  const fuge = searchParts(dafsa, payloads, word, r, options, 'fuge');
  if (fuge !== null) return { ...fuge, modus: 'fuge' };
  const locker = searchParts(dafsa, payloads, word, r, options, 'locker');
  return locker === null ? null : { ...locker, modus: 'locker' };
}

/**
 * The corrections of a linking error of `word`: the forms with the linking s that the word formation rules require at a boundary of `split`
 * (see missingLinkingS). `split` is the analysis of the word without those rules (compoundAnalyze with options.skipBoundaryRules), because the
 * rules do not build the split of a wrong word. A first-stage split has no linking error: its parts carry their compound roles in the
 * dictionary. A correction is returned only when it is a word (an exact entry or a compound). Returns the forms in the order of the boundaries,
 * empty when there is none. Pure, read access to the DAFSA only.
 * @param dafsa     reader from createDafsa()
 * @param payloads  Uint32Array, index = DAFSA value
 * @param {string} word
 * @param {number} r region index
 * @param split     result of compoundAnalyze, or null
 * @param options   the options of compoundAnalyze (tagsOf: without the readings no linking error is known)
 * @returns {string[]}
 */
export function fugenVarianten(dafsa, payloads, word, r, split, options = {}) {
  if (!split || split.modus === 'erst') return [];
  const forms = [];
  const parts = split.parts ?? [];
  const links = split.links ?? [];
  let start = 0;
  for (let j = 0; j < parts.length - 1; j++) {
    const pos = start + parts[j].form.length; // start of part j + 1 (after the linker in front of it)
    if ((links[j] ?? '') === '' && parts[j].overlay !== true) {
      const boundary = { prefix: word.slice(0, start), text: word.slice(start, pos), rest: word.slice(pos) };
      const candidate = missingLinkingS(dafsa, payloads, r, options, boundary);
      const isWord =
        candidate !== null &&
        (exactValid(dafsa, payloads, candidate, r) || compoundAnalyze(dafsa, payloads, candidate, r, options) !== null);
      if (isWord && !forms.includes(candidate)) forms.push(candidate);
    }
    start = pos;
  }
  return forms;
}

/**
 * The places where a run-together spelling starts with a word that the word formation rules refuse as a first part ("Dieser|tisch",
 * "Dieses|jahr": a sentence word is no first part, see isAdmissibleFirstPart). Asked for a word that is a compound only without those rules.
 * Returns the first word and the rest as written for every such place; whether the two are words is left to the caller. The place where the
 * first part of `split` ends comes first: that is the boundary of the compound the rules refused ("Deshalb|tisch", not "Des|halbtisch"). The
 * other places follow, shortest first word first. Pure, read access to the DAFSA only.
 * @param dafsa     reader from createDafsa()
 * @param payloads  Uint32Array, index = DAFSA value
 * @param {string} word
 * @param {number} r region index
 * @param options   the options of compoundAnalyze (tagsOf: without the readings no first part is refused)
 * @param split     the analysis of the word without the rules (compoundAnalyze with options.skipBoundaryRules), or null
 * @returns {{ first: string, rest: string }[]}
 */
export function refusedFirstParts(dafsa, payloads, word, r, options = {}, split = null) {
  const tagsOf = options.tagsOf;
  const min = options.compoundMin ?? 2;
  const lowerStart = word.charAt(0) !== word.charAt(0).toLocaleUpperCase('de-DE');
  const places = [];
  for (let p = min; p <= word.length - min; p++) {
    const first = word.slice(0, p);
    if (!hasReadings(tagsOf, first)) continue;
    const hasBeginRole = beginRoleInEitherCase(dafsa, payloads, first, r);
    const rest = word.slice(p);
    if (!isAdmissibleFirstPart(first, tagsOf, hasBeginRole, lowerStart, rest)) places.push({ first, rest });
  }
  // The first part of the split without its linking element (buildParts appends the linking element to the part before it).
  const splitEnd = split ? split.parts[0].form.length - (split.links?.[0] ?? '').length : -1;
  const refused = places.findIndex((place) => place.first.length === splitEnd);
  if (refused > 0) places.unshift(...places.splice(refused, 1));
  return places;
}
