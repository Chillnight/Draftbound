// German book typography for export (e-book and print PDF). Agent TY (W6.3).
//
// typesetGerman(text, { region, quoteStyle, ligatures, softHyphens, numbers: { grouping }, orthos })
//   -> { text, changes: [{ offset, before, after, kind }] }
//
// The function changes typography only. Letters, digits and their order never change; the author's words stay.
// Deterministic and idempotent: typesetGerman(typesetGerman(x).text).changes is empty.
// PURE: no fs, no Node-only APIs. Hyphenation (soft hyphens) is delegated to hyphenate.mjs.
//
// Rules, in the order they are applied (each rule reads the original text; edits never overlap):
//  1. Protected spans are never touched: fenced code blocks, inline code, URLs, e-mail addresses, Windows paths, HTML tags.
//  2. Quotation marks (quoteStyle): outer and inner marks by nesting depth. Roles (opening or closing) come from the
//     neighbouring characters and a stack that is reset at each blank line. Apostrophes (geht’s, Hans’, '90) become U+2019.
//     Default style: german („…“, ‚…‘) for DE and AT; swiss («…», ‹…›) for CH. guillemets: »…«, ›…‹.
//  3. Dashes: " - " and " -- " become " – " (U+2013), "--" between letters becomes "–". Hyphens in compounds stay.
//  4. Ranges of numbers: 10-12 and 10 - 12 become 10–12 (no spaces). Dates and ISO strings (2026-10-11), phone numbers
//     (leading 0), times (12:30) and anything with a letter or sign next to it are left alone.
//  5. Ellipsis: "..." becomes "…"; no space before it when it closes a clause; spaces are inserted only between two letters.
//  6. Abbreviation spacing: z. B., d. h., u. a., u. Ä., u. U., o. Ä., s. o., v. a., d. i., i. d. R. take U+202F between
//     their parts; "S. 12" takes U+202F; Nr., Abs., Art., Kap., Ziff., Anh., Abb., Tab. and § take U+00A0 before the number.
//  7. Numbers and units: U+00A0 between a number and a unit or currency (5 km, 3 €, 20 °C, 10 %; % only for DE and AT,
//     as DIN 5008 asks). Dates: 3. Mai 2026 keeps day, month and year together (U+00A0); 3.Mai gets its space.
//  8. Digit grouping (numbers.grouping): only integers of 5 to 9 digits (numbers.minDigits, default 5, may be raised to 7),
//     never years (4 digits), never IDs, phone numbers, or codes (leading 0, or a preceding word such as Nr., ISBN, PLZ,
//     Tel., Nummer, Satz, Passwort). A 5-digit number is grouped only when a lower-case word, a unit or a punctuation mark
//     follows (10000 Menschen: yes; 10115 Berlin: no). Known gaps: IDs and passwords written in quotes, and postcodes
//     followed by a lower-case word, are still grouped (see reviews/TY/report.txt).
//     'dots' (default): "." for DE and AT, U+2019 for CH. 'cldr': CLDR 48 separators (AT U+00A0, CH U+0027).
//     'thin': U+202F everywhere. 'none': no grouping.
//  9. Ligature suppression (ligatures, default true): ZWNJ (U+200C) between f and the next letter at a morpheme
//     boundary: Orthos compound parts (Kauf|leute, Schaf|fell, Dorf|teich) and the prefixes in LIGATURE_PREFIXES when the
//     rest of the word is a valid Orthos word (Auf|lage, auf|fallen). Never inside a morpheme (Pfiff, Waffe, Affe).
//     Needs an Orthos engine for both sources; without one no ZWNJ is inserted.
// 10. Soft hyphens (softHyphens, default false): U+00AD at the breaks of hyphenate.mjs (with Orthos when given).
//
// Changes are listed by kind: quote, apostrophe, dash, range, ellipsis, space-abbrev, space-ref, space-unit,
// date-space, number-group, ligature, soft-hyphen.

import { hyphenate, SOFT_HYPHEN } from './hyphenate.mjs';
import {
  SPACED_ABBREVIATIONS,
  REFERENCE_WORDS,
  UNITS,
  MONTHS,
  ID_GUARD_WORDS,
  LIGATURE_NEXT,
  LIGATURE_PREFIXES,
  QUOTE_STYLES,
} from './typography-data.mjs';

export const TYPOGRAPHY_VERSION = '1.1.0';

const NBSP = ' ';
const NNBSP = ' ';
const ZWNJ = '‌';
const APOS = '’';
const EN_DASH = '–';
const ELLIPSIS = '…';

const DOUBLE_CHARS = new Set(['"', '“', '”', '„', '«', '»']);
const SINGLE_CHARS = new Set(["'", '‘', '’', '‚', '‹', '›']);
// quotation marks are not listed: their role can change between two runs (see quoteEdits)
const CLOSE_PUNCT = /[.,;:!?)\]}…]/u;
const LOWER_NEXT = /[\p{Ll}€%°.,;:!?)\]”“"»«’'\n\r\t]/u;
const OPEN_PREV = new Set(['edge', 'space', 'open', 'quote']);
const QUOTE_STYLE_NAMES = new Set(['german', 'guillemets', 'swiss']);
const GROUPING_NAMES = new Set(['dots', 'thin', 'cldr', 'none']);
const LIGATURE_SET = new Set(LIGATURE_NEXT);
const ID_GUARD = new Set(ID_GUARD_WORDS);
const MONTH_ALT = MONTHS.join('|');
const UNIT_ALT = [...UNITS]
  .sort((a, b) => b.length - a.length)
  .map(escapeRe)
  .join('|');
const ABBR_RES = SPACED_ABBREVIATIONS.map((abbr) => ({
  abbr,
  re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(abbr)}(?![\\p{L}\\p{N}])`, 'gu'),
}));
const REF_RE = new RegExp(`(?<![\\p{L}\\p{N}])(${REFERENCE_WORDS.map(escapeRe).join('|')})([ \\u00A0]?)(?=\\d)`, 'gu');
const UNIT_RE = new RegExp(
  `(?<![\\p{L}\\p{N}.,:/+_])(\\d+(?:[.,]\\d+)?)([ \\u00A0]?)(${UNIT_ALT})(?![\\p{L}\\p{N}])`,
  'gu'
);
const DATE_DAY_RE = new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})\\.([ \\u00A0]?)(${MONTH_ALT})(?!\\p{L})`, 'gu');
const DATE_MONTH_RE = new RegExp(`(?<!\\p{L})(${MONTH_ALT})([ \\u00A0]?)(\\d{4})(?!\\d)`, 'gu');

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function fail(message) {
  throw new TypeError(message);
}

// --- options -----------------------------------------------------------------------------------------------------

export function regionOf(region) {
  if (region === undefined || region === null) return 'DE';
  const r = String(region).trim().toUpperCase().replace('_', '-');
  if (r === 'DE' || r === 'DE-DE') return 'DE';
  if (r === 'AT' || r === 'DE-AT') return 'AT';
  if (r === 'CH' || r === 'DE-CH') return 'CH';
  return fail(`typesetGerman: unknown region ${String(region)}`);
}

function quoteStyleOf(name, region) {
  if (name === undefined || name === null) return QUOTE_STYLES[region === 'CH' ? 'swiss' : 'german'];
  if (!QUOTE_STYLE_NAMES.has(name)) fail(`typesetGerman: unknown quoteStyle ${String(name)}`);
  return QUOTE_STYLES[name];
}

function minDigitsOf(value) {
  if (value === undefined || value === null) return 5;
  if (!Number.isInteger(value) || value < 5 || value > 9)
    fail(`typesetGerman: numbers.minDigits must be 5 to 9, got ${String(value)}`);
  return value;
}

function groupingOf(name) {
  if (name === undefined || name === null) return 'dots';
  if (!GROUPING_NAMES.has(name)) fail(`typesetGerman: unknown numbers.grouping ${String(name)}`);
  return name;
}

function groupSeparator(region, grouping) {
  if (grouping === 'thin') return NNBSP;
  if (grouping === 'cldr') return region === 'AT' ? NBSP : region === 'CH' ? "'" : '.';
  return region === 'CH' ? APOS : '.';
}

// --- protected spans -----------------------------------------------------------------------------------------

// 1 for every character of code, URLs, e-mail addresses, Windows paths and HTML tags.
export function protectedMask(text) {
  const n = text.length;
  const mask = new Uint8Array(n);
  const mark = (s, e) => {
    for (let i = s; i < e; i++) mask[i] = 1;
  };
  // fenced code blocks (``` or ~~~), line by line
  let pos = 0;
  let fence = null;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (fence === null) {
      const open = /^(`{3,}|~{3,})/.exec(trimmed);
      if (open) {
        fence = open[1];
        mark(pos, pos + line.length);
      }
    } else {
      mark(pos, pos + line.length);
      if (trimmed.length >= fence.length && trimmed === fence[0].repeat(trimmed.length)) fence = null;
    }
    pos += line.length + 1;
  }
  for (const m of text.matchAll(/`[^`\n]+`/g)) mark(m.index, m.index + m[0].length);
  for (const m of text.matchAll(/\b(?:https?|ftp):\/\/[^\s<>]*[^\s<>.,;:!?)"'’»«“”„]/gi))
    mark(m.index, m.index + m[0].length);
  for (const m of text.matchAll(/\bwww\.[^\s<>]*[^\s<>.,;:!?)"'’»«“”„]/gi)) mark(m.index, m.index + m[0].length);
  for (const m of text.matchAll(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu))
    mark(m.index, m.index + m[0].length);
  for (const m of text.matchAll(/\b[A-Za-z]:\\[^\s]+/g)) mark(m.index, m.index + m[0].length);
  for (const m of text.matchAll(/<\/?[A-Za-z][^<>\n]*>/g)) mark(m.index, m.index + m[0].length);
  return mask;
}

function clear(mask, start, end) {
  for (let i = start; i < end; i++) if (mask[i]) return false;
  if (start === end) {
    if (start > 0 && mask[start - 1]) return false;
    if (start < mask.length && mask[start]) return false;
  }
  return true;
}

// --- edits -------------------------------------------------------------------------------------------------

function ctxClass(ch) {
  if (ch === undefined) return 'edge';
  if (/\s/u.test(ch)) return 'space';
  if (/[\p{L}\p{N}]/u.test(ch)) return 'word';
  if (DOUBLE_CHARS.has(ch) || SINGLE_CHARS.has(ch)) return 'quote';
  // dashes: their quotation role depends on the next character (Sol-« closes, –„Text“ opens; see quoteEdits)
  if (ch === '-' || ch === '–' || ch === '—') return 'dash';
  if ('([{'.includes(ch) || ch === '/') return 'open';
  if (/[.,;:!?…)\]}]/u.test(ch)) return 'punct';
  return 'other';
}

// Apostrophe family: the straight apostrophe and U+2019. Their role can be an apostrophe (geht’s), a closing single
// quote (inside ‚…‘) or an opener before digits ('90 is an apostrophe). All other quote characters are read as
// quotation marks. The family decides only from the context, so the output (apostrophe U+2019 or a quotation mark)
// is read the same way on a second run; that is what makes the function idempotent.
const APOS_FAMILY = new Set(["'", '’']);
const QUOTE_CHARS = new Set([...DOUBLE_CHARS, ...SINGLE_CHARS]);

function quoteEdits(text, mask, style, edits) {
  const n = text.length;
  const stack = []; // open quotes, outermost first: 'd' (outer double) or 's' (inner single)
  const roleAt = new Array(n); // role of each quote character decided so far: 'open' or 'close'
  const resetAt = new Set();
  for (const m of text.matchAll(/\n[ \t\r]*\n/g)) resetAt.add(m.index + m[0].length);
  const push = (i, glyph, kind) => {
    if (glyph !== text[i] && clear(mask, i, i + 1)) edits.push({ start: i, end: i + 1, text: glyph, kind });
  };
  for (let i = 0; i < n; i++) {
    if (resetAt.has(i)) stack.length = 0;
    if (mask[i]) continue;
    const ch = text[i];
    if (!QUOTE_CHARS.has(ch)) continue;
    const isApos = APOS_FAMILY.has(ch);
    const prevCh = i > 0 ? text[i - 1] : undefined;
    let prev;
    if (i > 0 && mask[i - 1]) prev = 'other';
    else if (roleAt[i - 1] !== undefined) prev = roleAt[i - 1] === 'open' ? 'open' : 'punct';
    else prev = ctxClass(prevCh);
    const nextCh = i + 1 < n ? text[i + 1] : undefined;
    const next = i + 1 < n && mask[i + 1] ? 'other' : ctxClass(nextCh);
    const top = stack[stack.length - 1];
    const after2 = i + 2 < n ? text[i + 2] : undefined;
    const digitNext = nextCh !== undefined && /\d/u.test(nextCh);
    const elision = nextCh !== undefined && /[sSn]/.test(nextCh) && (after2 === undefined || !/\p{L}/u.test(after2));
    let role;
    if (isApos) {
      const closes = top === 's' || top === 'sq';
      if (prev === 'word') role = next === 'word' ? 'apos' : closes ? 'close' : 'apos';
      else if (OPEN_PREV.has(prev)) role = digitNext || elision ? 'apos' : 'open';
      else role = closes ? 'close' : 'apos';
    } else if (OPEN_PREV.has(prev)) {
      role = 'open';
    } else if (prev === 'dash') {
      role = next === 'word' ? 'open' : 'close';
    } else if (next !== 'word') {
      role = 'close';
    } else {
      role = stack.length > 0 ? 'close' : 'open'; // between two words: a closing mark only inside a quotation
    }
    if (role === 'apos') {
      roleAt[i] = 'close';
      push(i, APOS, 'apostrophe');
      continue;
    }
    if (role === 'open') {
      // the outermost opening mark is „ whatever the input character; 'sq' (opened by ' or ’) closes with an
      // apostrophe-type input later, the others close with a closing double mark
      const outer = stack.length === 0;
      stack.push(outer ? (isApos ? 'sq' : 'd') : 's');
      roleAt[i] = 'open';
      push(i, outer ? style.outerOpen : style.innerOpen, 'quote');
      continue;
    }
    // close
    if (!isApos && prev === 'word' && /\d/u.test(prevCh) && stack.length === 0) continue; // 27" (inches): nothing open
    roleAt[i] = 'close';
    if (top === undefined) {
      push(i, style.outerClose, 'quote'); // stray closing quotation mark
      continue;
    }
    stack.pop();
    push(i, top === 's' ? style.innerClose : style.outerClose, 'quote');
  }
}

function dashEdits(text, mask, edits) {
  // " - " and " -- " between words: en dash, the spaces are kept. The trailing space is a lookahead, so that the next
  // dash of "- - -" is still seen (and the result is stable on a second run).
  for (const m of text.matchAll(/(?<=[^\s])[  ](--?)(?=[  ][^\s])/gu)) {
    const at = m.index + 1;
    if (clear(mask, at, at + m[1].length))
      edits.push({ start: at, end: at + m[1].length, text: EN_DASH, kind: 'dash' });
  }
  // "--" between letters or punctuation: Ja--nein
  for (const m of text.matchAll(/(?<=[\p{L}\p{N}.,;:!?)])--(?=[\p{L}„“"(])/gu)) {
    if (clear(mask, m.index, m.index + 2))
      edits.push({ start: m.index, end: m.index + 2, text: EN_DASH, kind: 'dash' });
  }
}

function rangeEdits(text, mask, edits) {
  const re = /(?<![\p{L}\d:.,/_+=\-–])([1-9]\d{0,3})([  ]?)[-–]([  ]?)([1-9]\d{0,3})(?![\d:/\-–+=*^]|[.,]\d)/gu;
  for (const m of text.matchAll(re)) {
    if (!clear(mask, m.index, m.index + m[0].length)) continue;
    // short numbers (1-2 digits on both sides), years (1849-1907, 1520-91); other digit groups are phone numbers,
    // model names or IDs (932-8647, 1-800, 737-800, 9876-5432)
    const year = (x) => /^(1\d{3}|20[0-2]\d)$/.test(x);
    const isRange =
      (m[1].length <= 2 && m[4].length <= 2) ||
      (m[1].length === 4 && m[4].length === 4 && year(m[1]) && year(m[4])) ||
      (m[1].length === 4 && m[4].length === 2 && year(m[1]));
    if (!isRange) continue;
    const replacement = `${m[1]}${EN_DASH}${m[4]}`;
    if (replacement !== m[0])
      edits.push({ start: m.index, end: m.index + m[0].length, text: replacement, kind: 'range' });
  }
}

function ellipsisEdits(text, mask, edits) {
  // "..." (exactly three dots) or "…": one ellipsis character; spacing per the rules in the header
  for (const m of text.matchAll(/(?<!\.)\.\.\.(?!\.)|…/gu)) {
    const s = m.index;
    const e = s + m[0].length;
    if (!clear(mask, s, e)) continue;
    if (m[0] !== ELLIPSIS) edits.push({ start: s, end: e, text: ELLIPSIS, kind: 'ellipsis' });
    const before = s > 0 ? text[s - 1] : undefined;
    const after = e < text.length ? text[e] : undefined;
    if (before !== undefined && after !== undefined && /\p{L}/u.test(before) && /\p{L}/u.test(after)) {
      // word…word: a space on both sides
      if (clear(mask, s, s)) edits.push({ start: s, end: s, text: ' ', kind: 'ellipsis' });
      if (clear(mask, e, e)) edits.push({ start: e, end: e, text: ' ', kind: 'ellipsis' });
      continue;
    }
    // word …,  or  word … at the end of a line or text: no space before the ellipsis
    if (
      (before === ' ' || before === NBSP) &&
      s >= 2 &&
      /\p{L}/u.test(text[s - 2]) &&
      (after === undefined || CLOSE_PUNCT.test(after) || after === '\n' || after === '\r')
    ) {
      if (clear(mask, s - 1, s)) edits.push({ start: s - 1, end: s, text: '', kind: 'ellipsis' });
    }
  }
}

function abbreviationEdits(text, mask, edits) {
  for (const { re } of ABBR_RES) {
    for (const m of text.matchAll(re)) {
      for (let k = 0; k < m[0].length; k++) {
        if (m[0][k] === ' ') {
          const at = m.index + k;
          if (clear(mask, at, at + 1)) edits.push({ start: at, end: at + 1, text: NNBSP, kind: 'space-abbrev' });
        }
      }
    }
  }
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])S\.([  ]?)(?=\d)/gu)) {
    const at = m.index + 2;
    if (m[1] === '') {
      if (clear(mask, at, at)) edits.push({ start: at, end: at, text: NNBSP, kind: 'space-abbrev' });
    } else if (m[1] === ' ' && clear(mask, at, at + 1))
      edits.push({ start: at, end: at + 1, text: NNBSP, kind: 'space-abbrev' });
  }
}

function referenceEdits(text, mask, edits) {
  for (const m of text.matchAll(REF_RE)) {
    const at = m.index + m[1].length;
    const sp = m[2];
    if (sp === ' ') {
      if (clear(mask, at, at + 1)) edits.push({ start: at, end: at + 1, text: NBSP, kind: 'space-ref' });
    } else if (sp === '' && clear(mask, at, at)) {
      edits.push({ start: at, end: at, text: NBSP, kind: 'space-ref' });
    }
  }
}

function unitEdits(text, mask, region, edits) {
  for (const m of text.matchAll(UNIT_RE)) {
    const unit = m[3];
    if (unit === '%' && region === 'CH') continue; // CLDR de-CH writes 10% without a space
    const numEnd = m.index + m[1].length;
    const sp = m[2];
    if (sp === ' ') {
      if (clear(mask, numEnd, numEnd + 1))
        edits.push({ start: numEnd, end: numEnd + 1, text: NBSP, kind: 'space-unit' });
    } else if (sp === '' && clear(mask, numEnd, numEnd)) {
      edits.push({ start: numEnd, end: numEnd, text: NBSP, kind: 'space-unit' });
    }
  }
}

function dateEdits(text, mask, edits) {
  for (const m of text.matchAll(DATE_DAY_RE)) {
    const at = m.index + m[1].length + 1; // after the dot
    const sp = m[2];
    if (sp === ' ') {
      if (clear(mask, at, at + 1)) edits.push({ start: at, end: at + 1, text: NBSP, kind: 'date-space' });
    } else if (sp === '' && clear(mask, at, at)) {
      edits.push({ start: at, end: at, text: NBSP, kind: 'date-space' });
    }
  }
  for (const m of text.matchAll(DATE_MONTH_RE)) {
    const at = m.index + m[1].length;
    const sp = m[2];
    if (sp === ' ') {
      if (clear(mask, at, at + 1)) edits.push({ start: at, end: at + 1, text: NBSP, kind: 'date-space' });
    } else if (sp === '' && clear(mask, at, at)) {
      edits.push({ start: at, end: at, text: NBSP, kind: 'date-space' });
    }
  }
}

function groupDigits(digits, sep) {
  const parts = [];
  for (let i = digits.length; i > 0; i -= 3) parts.unshift(digits.slice(Math.max(0, i - 3), i));
  return parts.join(sep);
}

function numberEdits(text, mask, region, grouping, minDigits, edits) {
  if (grouping === 'none') return;
  const sep = groupSeparator(region, grouping);
  const decimal = region === 'CH' ? '.' : ',';
  const re = new RegExp(String.raw`(?<![\p{L}\p{N}.,:/+_'’@#&\-–])(\d{${minDigits},9})(?!\d|\p{L})`, 'gu');
  for (const m of text.matchAll(re)) {
    const digits = m[1];
    const s = m.index;
    const e = s + digits.length;
    if (digits[0] === '0') continue; // codes, phone numbers
    if (digits.length === 8 && /^(19|20)/.test(digits)) continue; // 20261011: a date
    if (!clear(mask, s, e)) continue;
    // a separator followed by a digit: only the region's decimal mark is allowed (1234567,89); anything else is a
    // version, a range, a time or a number in another notation (1234567.89 in DE, 10000-20000): left alone
    const after = text[e];
    if (after !== undefined && /[.,:/\-–]/.test(after) && /\d/.test(text[e + 1] ?? '')) {
      if (!(after === decimal && /\d/.test(text[e + 1]))) continue;
    }
    const before = text.slice(Math.max(0, s - 30), s);
    if (/\+\d|\(0\d|\b0\d{1,4}[  /-]+$/u.test(before)) continue; // international or area-code context
    const prevWord = /(\p{L}+)\.?[ \u00A0\u201E\u201C"\u201D\u201A\u2018'\u00AB\u00BB(:]*$/u.exec(before);
    if (prevWord && (ID_GUARD.has(prevWord[1].toLowerCase()) || /(satz|nummer|passwort|paßwort)$/iu.test(prevWord[1])))
      continue;
    if (digits.length === 5) {
      const after = text.slice(e, e + 12);
      const mm = /^[  ]?(.?)/u.exec(after);
      const c = mm && mm[1] ? mm[1] : '';
      if (c !== '' && !LOWER_NEXT.test(c)) continue;
    }
    const grouped = groupDigits(digits, sep);
    if (grouped !== digits) edits.push({ start: s, end: e, text: grouped, kind: 'number-group' });
  }
}

// --- words: ligatures and soft hyphens -----------------------------------------------------------------------

function candidateLigature(lw) {
  for (let i = 0; i + 1 < lw.length; i++) if (lw[i] === 'f' && LIGATURE_SET.has(lw[i + 1])) return true;
  return false;
}

function orthosPartBoundaries(word, region, orthos) {
  // starts of the compound parts reported by Orthos (parts > 0), or []
  let result;
  try {
    result = orthos.analyze(word, region);
  } catch (error) {
    return [];
  }
  if (!result || !result.valid || !Array.isArray(result.parts) || result.parts.length < 2) return [];
  const lw = word.toLowerCase();
  const out = [];
  let cursor = 0;
  for (let p = 0; p < result.parts.length; p++) {
    const entry = result.parts[p];
    const part = typeof entry === 'string' ? entry : entry && entry.form;
    if (typeof part !== 'string' || part.length === 0) return [];
    const at = lw.indexOf(part.toLowerCase(), cursor);
    if (at < 0) return [];
    if (p > 0 && at > 0) out.push(at);
    cursor = at + part.length;
  }
  return cursor === lw.length ? out : [];
}

function prefixBoundaries(word, lw, region, orthos) {
  const out = [];
  for (const prefix of LIGATURE_PREFIXES) {
    if (!lw.startsWith(prefix) || lw.length < prefix.length + 3) continue;
    const rest = word.slice(prefix.length);
    const capital = rest[0].toUpperCase() + rest.slice(1);
    const restValid = orthos.check(rest, region) === true || orthos.check(capital, region) === true;
    if (restValid) out.push(prefix.length);
    break;
  }
  return out;
}

// Ligature boundaries of one word: offsets where a ZWNJ goes (f | next letter at a morpheme boundary). Needs Orthos.
export function ligatureBoundaries(word, { region = 'DE', orthos = null } = {}) {
  if (typeof word !== 'string') fail('ligatureBoundaries: word must be a string');
  const r = regionOf(region);
  const lw = word.toLowerCase();
  if (!orthos || !candidateLigature(lw)) return [];
  const raw = [...orthosPartBoundaries(word, r, orthos), ...prefixBoundaries(word, lw, r, orthos)];
  const out = [...new Set(raw)].filter((b) => b > 0 && b < lw.length && lw[b - 1] === 'f' && LIGATURE_SET.has(lw[b]));
  return out.sort((a, b) => a - b);
}

function wordEdits(text, mask, options, edits) {
  const { region, orthos, ligatures, softHyphens } = options;
  if (!ligatures && !softHyphens) return;
  for (const m of text.matchAll(/\p{L}+/gu)) {
    const word = m[0];
    const s = m.index;
    if (!clear(mask, s, s + word.length)) continue;
    const lig = ligatures && orthos ? ligatureBoundaries(word, { region, orthos }) : [];
    const shy = softHyphens ? hyphenate(word, { region, orthos }) : [];
    if (lig.length === 0 && shy.length === 0) continue;
    const at = new Map();
    for (const b of lig) at.set(b, { lig: true, shy: false });
    for (const b of shy) at.set(b, { lig: at.get(b)?.lig === true, shy: true });
    for (const [b, flags] of [...at.entries()].sort((a, c) => a[0] - c[0])) {
      const insert = (flags.lig ? ZWNJ : '') + (flags.shy ? SOFT_HYPHEN : '');
      const kind = flags.lig ? 'ligature' : 'soft-hyphen';
      edits.push({ start: s + b, end: s + b, text: insert, kind });
    }
  }
}

// --- assembly ------------------------------------------------------------------------------------------------

// Keeps the earlier edit (in rule order) when two edits overlap. Kept edits are disjoint, so their ends are
// non-decreasing in start order and the scan can stop at the first kept edit that ends before the candidate starts.
// Zero-length edits (insertions) conflict only strictly inside another edit.
function resolveEdits(edits) {
  const order = edits.map((e, i) => ({ e, i }));
  order.sort((a, b) => a.e.start - b.e.start || a.e.end - b.e.end || a.i - b.i);
  const kept = [];
  let dropped = 0;
  for (const { e } of order) {
    let clash = false;
    for (let k = kept.length - 1; k >= 0; k--) {
      const o = kept[k];
      if (o.end < e.start) break;
      const overlap =
        (e.start < o.end && o.start < e.end) ||
        (e.start === e.end && o.start < e.start && e.start < o.end) ||
        (o.start === o.end && e.start < o.start && o.start < e.end);
      if (overlap) {
        clash = true;
        break;
      }
    }
    if (clash) dropped += 1;
    else kept.push(e);
  }
  kept.sort((a, b) => a.start - b.start || a.end - b.end);
  return { kept, dropped };
}

// All candidate edits of the rules, in rule order (the order decides which edit wins a clash).
function collectEdits(text, options) {
  const region = regionOf(options.region);
  const style = quoteStyleOf(options.quoteStyle, region);
  const grouping = groupingOf(options.numbers?.grouping);
  const minDigits = minDigitsOf(options.numbers?.minDigits);
  const orthos = options.orthos && typeof options.orthos.analyze === 'function' ? options.orthos : null;
  const mask = protectedMask(text);
  const edits = [];
  quoteEdits(text, mask, style, edits);
  rangeEdits(text, mask, edits);
  dashEdits(text, mask, edits);
  ellipsisEdits(text, mask, edits);
  abbreviationEdits(text, mask, edits);
  referenceEdits(text, mask, edits);
  unitEdits(text, mask, region, edits);
  dateEdits(text, mask, edits);
  numberEdits(text, mask, region, grouping, minDigitsOf(options.numbers?.minDigits), edits);
  wordEdits(
    text,
    mask,
    {
      region,
      orthos,
      ligatures: options.ligatures !== false,
      softHyphens: options.softHyphens === true,
    },
    edits
  );
  return edits;
}

export function typesetGerman(text, options = {}) {
  if (typeof text !== 'string') fail('typesetGerman: text must be a string');
  if (text.length === 0) return { text, changes: [] };
  const { kept } = resolveEdits(collectEdits(text, options));
  let out = '';
  let last = 0;
  const changes = [];
  for (const e of kept) {
    out += text.slice(last, e.start) + e.text;
    const before = text.slice(e.start, e.end);
    if (before !== e.text) changes.push({ offset: e.start, before, after: e.text, kind: e.kind });
    last = e.end;
  }
  out += text.slice(last);
  return { text: out, changes };
}

// For the reports: the candidate edits, and how many of them lost a clash with an earlier rule (dropped).
export function typesetGermanDiagnostics(text, options = {}) {
  const edits = collectEdits(text, options);
  const { kept, dropped } = resolveEdits(edits);
  return { candidates: edits.length, kept: kept.length, dropped };
}
