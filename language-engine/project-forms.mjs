// Draftbound project forms (W6 N2): inflected and compound forms of project and world words.
//
// PURE and browser-safe: no I/O, no Node APIs, no engine imports (lexicons.mjs imports this module, so it must not import it back).
//
// projectForms(word, { kind, plural, forms }) returns the forms an author writes for an invented word:
//   name     person or place name (default for capitalised words): genitive -s, or -' after a final s, ß, x or z.
//   place    world category 'place': the name rules plus inhabitant forms -er, -erin, -erinnen (consonant ending only,
//            not s, ß, x, z or h). "Goldheim" -> "Goldheimer", "Goldheimerin", "Goldheimerinnen".
//            Adjectives ("goldheimerisch") are NOT generated.
//   people   world category 'group' (invented peoples): the genitive, plural -n after a final e, otherwise -en.
//            "Zirkone" -> "Zirkonen".
//   noun     default for lower-case words and categories lore and event: genitive -s (and -es), plural -s.
//            After a final e only -s; after s, ß, x, z only -es in the genitive and no plural.
//   adjective, verb   only when the author marks the kind explicitly. Adjective: -e, -en, -em, -er, -es (after a final e:
//            -n, -m, -r, -s). Verb: weak conjugation of the infinitive (-en, -ern, -eln). Strong verbs need explicit forms.
// Author-given `plural` and `forms` are used as written (rule 'explicit...'); the collision rule never drops them.
// A form with a trailing or inner apostrophe is also produced with the other apostrophe (' and ’).
// Compound forms are not generated here: a project word may be the first part of a compound (BEGIN part in the Orthos
// overlay, see orthos/compound.mjs) and any part of a hyphen compound (exact overlay, see orthos/engine.mjs).
//
// Collision rule (masking): a generated form that is one edit away from a frequent valid word (rank >= FREQUENT_RANK)
// is dropped and reported, because a typo of that word would then be accepted as the generated form. The probe is
// injected (the German adapter passes Orthos rankOf and check); without a probe nothing is dropped.
//
// buildProjectOverlay(lexicons, { language, formGuard }) returns, for German languages only, the overlay:
//   { revision, language, exact: Set, begin: Set, entries, rankLexicon, dropped, bases }
//   exact  every accepted project form as a whole word (bases and generated forms)
//   begin  bases usable as the FIRST part of a compound (nominal kinds, >= MIN_COMPOUND_BASE_UNITS units, one token)
//   entries generated forms as lexicon entries (source and priority of their base), for buildLexicon
//   rankLexicon { entries } for rankTypoSuggestions (bases and generated forms as single-token candidates)
// Returns null when there are no project words, so the no-project path stays unchanged.
// Size: derived forms are generated for at most MAX_FORM_BASES bases (world entries first); every base is still accepted
// as a whole word and as a compound head. overlay.basesWithoutForms counts the rest.

export const PROJECT_FORMS_RULES = 'project-forms-1';
export const FREQUENT_RANK = 5;
export const PROJECT_PRIORITY = 400;
export const WORLD_PRIORITY = 500;
export const MIN_COMPOUND_BASE_UNITS = 4;
// Derived forms (and their collision probes, about 1 ms per base) are generated for at most this many bases, in input order
// (world entries first). Every base is still accepted as a whole word and as a compound head; only the derived forms of the
// later bases are not generated (overlay.basesWithoutForms counts them).
export const MAX_FORM_BASES = 1000;
export const PROJECT_KINDS = Object.freeze(['name', 'place', 'people', 'noun', 'adjective', 'verb']);
export const CATEGORY_KINDS = Object.freeze({
  character: 'name',
  place: 'place',
  group: 'people',
  lore: 'noun',
  event: 'noun',
});

const NOMINAL_KINDS = new Set(['name', 'place', 'people', 'noun']);
const LETTER_SEGMENT = String.raw`\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*`;
const BASE_RE = new RegExp(`^${LETTER_SEGMENT}(?:-${LETTER_SEGMENT})*$`, 'u');
const SIBILANT_END = /[sßxz]$/iu;
const VOWEL_END = /[aeiouyäöü]$/iu;
const E_END = /e$/iu;
const H_END = /h$/iu;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyzäöüß';
const MAX_BASE_UNITS = 40;

function nfc(value) {
  return String(value).normalize('NFC');
}

function otherApostrophe(text) {
  if (text.includes("'")) return text.replaceAll("'", '’');
  if (text.includes('’')) return text.replaceAll('’', "'");
  return null;
}

// Rows [form, rule] for one stem (the base or its other-apostrophe variant), by kind.
function rowsFor(stem, kind) {
  const sibilant = SIBILANT_END.test(stem);
  const vowel = VOWEL_END.test(stem);
  const endsE = E_END.test(stem);
  if (kind === 'name' || kind === 'place' || kind === 'people') {
    const rows = sibilant ? [[`${stem}'`, 'genitive-apostrophe']] : [[`${stem}s`, 'genitive']];
    if (kind === 'place' && !vowel && !sibilant && !H_END.test(stem)) {
      rows.push(
        [`${stem}er`, 'inhabitant'],
        [`${stem}erin`, 'inhabitant-feminine'],
        [`${stem}erinnen`, 'inhabitant-feminine-plural']
      );
    }
    if (kind === 'people') rows.push([endsE ? `${stem}n` : `${stem}en`, 'plural']);
    return rows;
  }
  if (kind === 'noun') {
    if (endsE)
      return [
        [`${stem}s`, 'genitive'],
        [`${stem}s`, 'plural'],
      ];
    if (sibilant) return [[`${stem}es`, 'genitive']];
    return [
      [`${stem}s`, 'genitive'],
      [`${stem}es`, 'genitive-es'],
      [`${stem}s`, 'plural'],
    ];
  }
  if (kind === 'adjective') {
    const endings = endsE ? ['n', 'm', 'r', 's'] : ['e', 'en', 'em', 'er', 'es'];
    return endings.map((ending) => [`${stem}${ending}`, 'adjective-ending']);
  }
  return [];
}

// Weak conjugation of an infinitive (-en, or -n after -er / -el). Strong verbs are not generated.
function verbStemOf(base) {
  if (/(?:er|el)n$/iu.test(base)) return base.slice(0, -1);
  if (/en$/iu.test(base)) return base.slice(0, -2);
  return null;
}

function verbRowsFor(base) {
  const stem = verbStemOf(base);
  if (stem === null || stem.length < 2) return { rows: [], reason: 'not-a-weak-infinitive' };
  const needsE = /[dtmn]$/iu.test(stem);
  const ge = /^(be|ent|er|ge|ver|zer|miss)/iu.test(base) ? null : `ge${stem}`;
  const rows = [
    [`${stem}e`, 'verb-present-1sg'],
    [needsE ? `${stem}et` : `${stem}t`, 'verb-present-3sg'],
    [needsE ? `${stem}est` : `${stem}st`, 'verb-present-2sg'],
    [needsE ? `${stem}et` : `${stem}t`, 'verb-present-2pl'],
    [needsE ? `${stem}ete` : `${stem}te`, 'verb-past-1sg'],
    [needsE ? `${stem}etest` : `${stem}test`, 'verb-past-2sg'],
    [needsE ? `${stem}eten` : `${stem}ten`, 'verb-past-plural'],
    [needsE ? `${stem}etet` : `${stem}tet`, 'verb-past-2pl'],
  ];
  if (ge) rows.push([`${ge}${needsE ? 'et' : 't'}`, 'verb-participle']);
  return { rows, reason: null };
}

function validForm(form, base) {
  return typeof form === 'string' && form !== base && form.length <= MAX_BASE_UNITS && BASE_RE.test(form);
}

/**
 * Generated forms of one word. Returns { base, kind, forms: [{ form, rule }], skipped: [{ rule, reason }] }.
 * Pure and deterministic; the order of `forms` follows the rules above (first rule wins for a repeated form).
 */
export function projectForms(word, { kind = 'name', plural = null, forms = null } = {}) {
  const base = nfc(word ?? '').trim();
  const out = { base, kind, forms: [], skipped: [] };
  if (!PROJECT_KINDS.includes(kind)) {
    out.skipped.push({ rule: 'kind', reason: 'unknown-kind' });
    return out;
  }
  if (!BASE_RE.test(base) || base.length < 2 || base.length > MAX_BASE_UNITS) {
    out.skipped.push({ rule: 'base', reason: 'not-a-single-word' });
    return out;
  }
  const seen = new Map();
  const put = (form, rule) => {
    if (!validForm(form, base)) return;
    if (!seen.has(form)) seen.set(form, rule);
  };
  const stems = [base];
  const other = otherApostrophe(base);
  if (other !== null) stems.push(other);
  if (kind === 'verb') {
    const { rows, reason } = verbRowsFor(base);
    if (reason) out.skipped.push({ rule: 'verb', reason });
    for (const stem of stems)
      for (const [form, rule] of rows) put(stem === base ? form : (otherApostrophe(form) ?? form), rule);
  } else {
    for (const stem of stems) for (const [form, rule] of rowsFor(stem, kind)) put(form, rule);
  }
  // W7 Paket 6b (Punkt 2): ein deklariertes Wort auf -isch/-ische ist Stamm eines Adjektivs in Kleinschreibung
  // ("Halblingische" → halblingisch, halblingischer, halblingischen, halblingisches). Nicht für Adjektiv- und Verbarten.
  if (kind !== 'adjective' && kind !== 'verb') {
    const stamm = adjektivStammOf(base);
    if (stamm !== null)
      for (const ende of ['', 'e', 'en', 'em', 'er', 'es']) put(`${stamm}${ende}`, 'adjective-derived');
  }
  // Author-given forms: they win over a generated rule for the same spelling and are never dropped by the collision rule.
  const explicit = [];
  if (typeof plural === 'string') explicit.push([plural, 'explicit-plural']);
  else if (Array.isArray(plural))
    for (const value of plural) if (typeof value === 'string') explicit.push([value, 'explicit-plural']);
  if (Array.isArray(forms))
    for (const value of forms) if (typeof value === 'string') explicit.push([nfc(value).trim(), 'explicit-form']);
  for (const [form, rule] of explicit) {
    const clean = nfc(form);
    if (!validForm(clean, base)) {
      out.skipped.push({ rule, reason: 'invalid-form' });
      continue;
    }
    seen.set(clean, rule);
  }
  out.forms = [...seen].map(([form, rule]) => ({ form, rule }));
  return out;
}

// W7 Paket 6b: lower-case stem of a declared word that ends in -isch or -ische (null for other words).
function adjektivStammOf(base) {
  const low = base.toLocaleLowerCase('de-DE');
  if (/^\p{L}+isch$/u.test(low)) return low;
  if (/^\p{L}+ische$/u.test(low)) return low.slice(0, -1);
  return null;
}

/** One-edit variants of a lower-case word over the German alphabet (deletions, substitutions, insertions, transpositions). */
export function oneEditVariants(word) {
  const text = String(word);
  const out = new Set();
  const n = text.length;
  for (let i = 0; i < n; i++) {
    out.add(text.slice(0, i) + text.slice(i + 1));
    for (const letter of ALPHABET) if (letter !== text[i]) out.add(text.slice(0, i) + letter + text.slice(i + 1));
    if (i < n - 1 && text[i] !== text[i + 1]) out.add(text.slice(0, i) + text[i + 1] + text[i] + text.slice(i + 2));
  }
  for (let i = 0; i <= n; i++) for (const letter of ALPHABET) out.add(text.slice(0, i) + letter + text.slice(i));
  out.delete(text);
  out.delete('');
  return [...out];
}

/**
 * Collision probe for one generated form. `probe(variant)` must answer true for a frequent valid word (the adapter uses
 * orthos.rankOf(variant) >= FREQUENT_RANK and orthos.check(variant, region)). Returns the first colliding neighbour or null.
 */
export function neighbourCollision(form, probe) {
  if (typeof probe !== 'function') return null;
  const lower = nfc(form).toLowerCase();
  for (const variant of oneEditVariants(lower)) {
    if (probe(variant)) return variant;
  }
  return null;
}

/** Optimal-string-alignment distance (transposition counts 1). */
export function editDistance(left, right) {
  const a = [...String(left)];
  const b = [...String(right)];
  const rows = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) rows[i][0] = i;
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

function splitList(value) {
  if (Array.isArray(value)) return value.flatMap(splitList);
  if (typeof value !== 'string') return [];
  return value
    .split(/[;,\r\n]+/u)
    .map((item) => item.trim())
    .filter(Boolean);
}

// Same item shapes as lexicons.mjs toWordList (strings, or objects with word/value/title/name/forms/words).
function wordList(value) {
  if (Array.isArray(value))
    return value.flatMap((item) => {
      if (typeof item === 'string') return [item];
      if (!item || typeof item !== 'object') return [];
      const values = [
        item.word,
        item.value,
        item.title,
        item.name,
        ...(Array.isArray(item.forms) ? item.forms : []),
        ...(Array.isArray(item.words) ? item.words : []),
      ];
      return values.filter((candidate) => typeof candidate === 'string');
    });
  if (typeof value === 'string') return splitList(value);
  return [];
}

function defaultKind(phrase) {
  return /^\p{Lu}/u.test(phrase) ? 'name' : 'noun';
}

function validKind(value) {
  return typeof value === 'string' && PROJECT_KINDS.includes(value) ? value : null;
}

/** Candidate base words of the project and the world: { phrase, source, priority, kind, plural, forms }. */
export function collectProjectBases(input = {}) {
  const rows = [];
  const add = (phrase, source, priority, kind, extra = {}) => {
    if (typeof phrase !== 'string') return;
    const clean = nfc(phrase).trim();
    if (!clean) return;
    rows.push({ phrase: clean, source, priority, kind, plural: extra.plural ?? null, forms: extra.forms ?? null });
  };
  for (const phrase of wordList(input.worldTerms ?? input.aliases))
    add(phrase, 'world', WORLD_PRIORITY, defaultKind(nfc(phrase).trim()));
  const world = Array.isArray(input.world) ? input.world : [];
  for (const item of world) {
    if (typeof item === 'string') {
      add(item, 'world', WORLD_PRIORITY, defaultKind(nfc(item).trim()));
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const kind = validKind(item.kind) ?? CATEGORY_KINDS[item.category] ?? null;
    for (const phrase of [item.title, item.name, ...splitList(item.aliases)]) {
      add(phrase, 'world', WORLD_PRIORITY, kind ?? defaultKind(typeof phrase === 'string' ? nfc(phrase).trim() : ''), {
        plural: item.plural,
        forms: item.forms,
      });
    }
  }
  for (const phrase of wordList(input.projectWords ?? input.project ?? input.dictionaries)) {
    add(phrase, 'project', PROJECT_PRIORITY, defaultKind(nfc(phrase).trim()));
  }
  return rows;
}

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Revision of the project word input (cache key of the German adapter and of the overlay). */
export function projectInputRevision(lexicons = {}, language = 'de-AT') {
  const rows = collectProjectBases(lexicons && typeof lexicons === 'object' ? lexicons : {}).map((row) => [
    row.phrase,
    row.source,
    row.priority,
    row.kind,
    row.plural,
    row.forms,
  ]);
  return `${PROJECT_FORMS_RULES}:${fnv1a(JSON.stringify([language, rows]))}`;
}

/**
 * The project overlay of one check (German only). formGuard(form) returns a colliding neighbour or null (see
 * neighbourCollision); it is optional and defaults to no guard. Returns null without any project base.
 */
export function buildProjectOverlay(lexicons = {}, { language = 'de-AT', formGuard = null } = {}) {
  if (!String(language).startsWith('de')) return null;
  const input = lexicons && typeof lexicons === 'object' ? lexicons : {};
  const bases = new Map();
  for (const row of collectProjectBases(input)) {
    if (!BASE_RE.test(row.phrase) || row.phrase.length > MAX_BASE_UNITS) continue;
    const previous = bases.get(row.phrase);
    if (!previous || row.priority > previous.priority) bases.set(row.phrase, row);
  }
  if (bases.size === 0) return null;
  const exact = new Set();
  const begin = new Set();
  const entries = [];
  const rankEntries = [];
  const dropped = [];
  const fold = (form) => form.toLocaleLowerCase(language);
  for (const row of bases.values()) {
    exact.add(row.phrase);
    rankEntries.push({ phrase: row.phrase, tokens: [fold(row.phrase)], source: row.source, priority: row.priority });
    if (NOMINAL_KINDS.has(row.kind) && row.phrase.length >= MIN_COMPOUND_BASE_UNITS) begin.add(row.phrase);
  }
  let formBases = 0;
  for (const row of bases.values()) {
    if (formBases >= MAX_FORM_BASES) continue;
    formBases++;
    const generated = projectForms(row.phrase, { kind: row.kind, plural: row.plural, forms: row.forms }).forms;
    for (const { form, rule } of generated) {
      if (exact.has(form)) continue;
      const explicit = rule.startsWith('explicit');
      // Precedence (see person-names.mjs): an explicit form is never guarded; an automatic form must pass the guard, and a form it
      // drops goes to `dropped`, which the spelling provider treats as final (no later name filter accepts it again).
      // The genitive of a name (Mias, Lukas') is capitalised, so only a frequent noun as neighbour collides, not a lower-case word.
      const nameGenitive =
        (row.kind === 'name' || row.kind === 'place' || row.kind === 'people') &&
        (rule === 'genitive' || rule === 'genitive-apostrophe');
      const neighbour =
        !explicit && typeof formGuard === 'function'
          ? formGuard(form, nameGenitive ? { nounOnly: true } : undefined)
          : null;
      if (neighbour) {
        dropped.push({ form, base: row.phrase, rule, neighbour });
        continue;
      }
      exact.add(form);
      entries.push({ form, base: row.phrase, rule, source: row.source, priority: row.priority });
      rankEntries.push({ phrase: form, tokens: [fold(form)], source: row.source, priority: row.priority });
    }
  }
  return Object.freeze({
    revision: projectInputRevision(input, language),
    language,
    exact,
    begin,
    entries: Object.freeze(entries),
    rankLexicon: Object.freeze({ entries: Object.freeze(rankEntries) }),
    dropped: Object.freeze(dropped),
    basesWithoutForms: Math.max(0, bases.size - MAX_FORM_BASES),
    bases: Object.freeze([...bases.keys()]),
  });
}

/**
 * Compound suggestions for a misspelled word whose first part is a project base (for example "Goldheimkriger" ->
 * "Goldheimkrieger"). `check(word)` and `suggest(word)` are injected (the adapter passes Orthos check with the overlay,
 * and Orthos suggest for the tail). Returns [{ word, priority, source }] for candidates the check accepts.
 */
export function overlayCompoundSuggestions(word, { overlay, check, suggest, maxTails = 6 } = {}) {
  const text = nfc(word);
  if (
    !overlay ||
    !(overlay.begin instanceof Set) ||
    overlay.begin.size === 0 ||
    typeof check !== 'function' ||
    typeof suggest !== 'function'
  )
    return [];
  const found = new Map();
  const lowerFirst = (value) => value.charAt(0).toLocaleLowerCase('de') + value.slice(1);
  for (const base of [...overlay.begin].sort()) {
    const tolerance = base.length <= 4 ? 0 : base.length <= 8 ? 1 : 2;
    for (const cut of [base.length - 1, base.length, base.length + 1]) {
      if (cut < MIN_COMPOUND_BASE_UNITS || text.length - cut < 3) continue;
      const head = text.slice(0, cut);
      const tail = text.slice(cut);
      if (editDistance(head, base) > tolerance) continue;
      if (!/^\p{Ll}/u.test(tail)) continue;
      const tryTail = (candidateTail) => {
        const candidate = base + candidateTail;
        if (candidate === text || found.has(candidate)) return;
        if (check(candidate)) found.set(candidate, { word: candidate, priority: PROJECT_PRIORITY, source: 'project' });
      };
      tryTail(tail);
      if (found.has(base + tail)) continue;
      for (const suggestion of [...suggest(tail)].slice(0, maxTails)) {
        if (typeof suggestion !== 'string' || !suggestion) continue;
        tryTail(suggestion);
        tryTail(lowerFirst(suggestion));
      }
    }
  }
  return [...found.values()];
}
