import { LOOKUP, LEXICON_VERSION } from './lexicon-runtime.mjs';
import { buildProjectOverlay } from './project-forms.mjs';
export const REVIEWED_LEXICON_REVISION = LEXICON_VERSION;
export const FANTASY_LEXICON_REVISION = 'draftbound-fantasy-de-en-1';

// Original, deliberately small forms list. It contains no imported dictionary
// data; inflections are listed explicitly so the engine never guesses suffixes.
const fantasyEntries = [
  {
    lemma: 'Ork',
    forms: ['Ork', 'Orks', 'Orke', 'Orken', 'Orkin', 'Orkinnen'],
    category: 'fantasy-creature',
    language: 'de',
  },
  { lemma: 'Zwerg', forms: ['Zwerg', 'Zwerge', 'Zwergen', 'Zwergs'], category: 'fantasy-creature', language: 'de' },
  {
    lemma: 'Magier',
    forms: ['Magier', 'Magiers', 'Magiern', 'Magierin', 'Magierinnen'],
    category: 'fantasy-role',
    language: 'de',
  },
  {
    lemma: 'Paladin',
    forms: ['Paladin', 'Paladine', 'Paladins', 'Paladinen', 'Paladinin', 'Paladininnen'],
    category: 'fantasy-role',
    language: 'de',
  },
  { lemma: 'Druide', forms: ['Druide', 'Druiden', 'Druidin', 'Druidinnen'], category: 'fantasy-role', language: 'de' },
  {
    lemma: 'Nekromant',
    forms: ['Nekromant', 'Nekromanten', 'Nekromantin', 'Nekromantinnen'],
    category: 'fantasy-role',
    language: 'de',
  },
  { lemma: 'Goblin', forms: ['Goblin', 'Goblins'], category: 'fantasy-creature', language: 'de' },
  { lemma: 'Troll', forms: ['Troll', 'Trolle', 'Trollen'], category: 'fantasy-creature', language: 'de' },
  { lemma: 'Drache', forms: ['Drache', 'Drachen'], category: 'fantasy-creature', language: 'de' },
  { lemma: 'Elfe', forms: ['Elfe', 'Elfen'], category: 'fantasy-creature', language: 'de' },
  { lemma: 'Dämon', forms: ['Dämon', 'Dämonen'], category: 'fantasy-creature', language: 'de' },
  { lemma: 'Werwolf', forms: ['Werwolf', 'Werwölfe', 'Werwölfen'], category: 'fantasy-creature', language: 'de' },
  { lemma: 'Vampir', forms: ['Vampir', 'Vampire', 'Vampiren'], category: 'fantasy-creature', language: 'de' },
  {
    lemma: 'Hexenmeister',
    forms: ['Hexenmeister', 'Hexenmeisters', 'Hexenmeisterin', 'Hexenmeisterinnen'],
    category: 'fantasy-role',
    language: 'de',
  },
  {
    lemma: 'Zauberer',
    forms: ['Zauberer', 'Zauberers', 'Zauberin', 'Zauberinnen'],
    category: 'fantasy-role',
    language: 'de',
  },
  { lemma: 'Runenmagie', forms: ['Runenmagie'], category: 'fantasy-magic', language: 'de' },
  {
    lemma: 'Zauberstab',
    forms: ['Zauberstab', 'Zauberstabs', 'Zauberstäbe', 'Zauberstäben'],
    category: 'fantasy-item',
    language: 'de',
  },
  {
    lemma: 'Runenstein',
    forms: ['Runenstein', 'Runensteins', 'Runensteine', 'Runensteinen'],
    category: 'fantasy-item',
    language: 'de',
  },
  {
    lemma: 'Zauberspruch',
    forms: ['Zauberspruch', 'Zauberspruchs', 'Zaubersprüche', 'Zaubersprüchen'],
    category: 'fantasy-magic',
    language: 'de',
  },
  {
    lemma: 'Totenbeschwörer',
    forms: ['Totenbeschwörer', 'Totenbeschwörers', 'Totenbeschwörerin', 'Totenbeschwörerinnen'],
    category: 'fantasy-role',
    language: 'de',
  },
  { lemma: 'Einhorn', forms: ['Einhorn', 'Einhörner', 'Einhörnern'], category: 'fantasy-creature', language: 'de' },
  {
    lemma: 'Drachenreiter',
    forms: ['Drachenreiter', 'Drachenreiters', 'Drachenreiterin', 'Drachenreiterinnen'],
    category: 'fantasy-role',
    language: 'de',
  },
  { lemma: 'orc', forms: ['orc', 'orcs'], category: 'fantasy-creature', language: 'en-US' },
  { lemma: 'goblin', forms: ['goblin', 'goblins'], category: 'fantasy-creature', language: 'en-US' },
  { lemma: 'druid', forms: ['druid', 'druids'], category: 'fantasy-role', language: 'en-US' },
  { lemma: 'paladin', forms: ['paladin', 'paladins'], category: 'fantasy-role', language: 'en-US' },
  { lemma: 'necromancer', forms: ['necromancer', 'necromancers'], category: 'fantasy-role', language: 'en-US' },
  { lemma: 'runecraft', forms: ['runecraft'], category: 'fantasy-magic', language: 'en-US' },
];

export const FANTASY_LEXICON_METADATA = Object.freeze({
  revision: FANTASY_LEXICON_REVISION,
  entryCount: fantasyEntries.length,
  formCount: fantasyEntries.reduce((count, entry) => count + entry.forms.length, 0),
  source: 'Draftbound-authored curated forms',
  thirdPartySource: null,
  licenseReview: 'No external lexicon resource is redistributed; the listed forms are Draftbound-authored.',
  notes: 'Explicitly listed forms; no guessed suffixes or fuzzy acceptance.',
});

export const FANTASY_LEXICON = Object.freeze(
  fantasyEntries.map((entry) =>
    Object.freeze({
      ...entry,
      forms: Object.freeze([...entry.forms]),
      source: 'fantasy',
    })
  )
);

export const LANGUAGE_VARIANTS = Object.freeze(['de-AT', 'de-DE', 'de-CH', 'en-US']);

export function normalizeLanguage(language = 'de-AT') {
  if (language === 'en') return 'en-US';
  if (LANGUAGE_VARIANTS.includes(language)) return language;
  throw new TypeError(`Unsupported language: ${String(language)}`);
}

export function toHunspellLanguage(language = 'de-AT') {
  const normalized = normalizeLanguage(language);
  return normalized === 'en-US' ? 'en' : normalized;
}

export function languageFold(value, language = 'de-AT') {
  normalizeLanguage(language);
  return String(value).normalize('NFC').toLowerCase();
}

// Invisible format characters that may stand inside a word without changing it: soft hyphen (U+00AD), zero width space, zero width non-joiner and
// zero width joiner (U+200B to U+200D), word joiner (U+2060) and zero width no-break space (U+FEFF). Exports, pasted PDF and web text carry them.
// The one source of this closed class: the members as the body of a regular expression character class. The three patterns are built from it.
const WORD_FORMAT_CLASS = String.raw`\u00AD\u200B-\u200D\u2060\uFEFF`;
const WORD_FORMAT_CHARACTERS = new RegExp(`[${WORD_FORMAT_CLASS}]+`, 'gu');
const HAS_WORD_FORMAT_CHARACTER = new RegExp(`[${WORD_FORMAT_CLASS}]`, 'u');
// A word: letter runs joined by one apostrophe or hyphen, or by format characters. A joiner needs a letter on both sides, so a format character at
// the edge of a word (a byte order mark at the start of a text, a mark before a space) and one between two emoji belong to no word.
const WORD_PATTERN = new RegExp(String.raw`[\p{L}\p{M}]+(?:(?:[’'-]|[${WORD_FORMAT_CLASS}]+)[\p{L}\p{M}]+)*`, 'gu');

/**
 * A word of a text as tokenizeWords returns it.
 * @typedef {{ word: string, startOffset: number, endOffset: number }} WordToken
 */

/** Fresh matchers share the tokenizer word definition without mutable lastIndex state. */
export function createWordPattern({ whole = false } = {}) {
  return new RegExp(whole ? `^(?:${WORD_PATTERN.source})$` : WORD_PATTERN.source, whole ? 'u' : 'gu');
}

/**
 * The spelling of a word without invisible format characters: the form every lookup uses.
 * @param {string} word a word as it stands in a text (any value is read as a string)
 * @returns {string} the word without the characters of the format class; the same string when it has none
 */
export function stripWordFormatCharacters(word) {
  const value = String(word);
  return HAS_WORD_FORMAT_CHARACTER.test(value) ? value.replace(WORD_FORMAT_CHARACTERS, '') : value;
}

/**
 * The words of a text. `word` is the lookup form: format characters between two letters belong to the word and are removed from it.
 * `startOffset` and `endOffset` are the UTF-16 anchors of the whole word in the text, format characters included, so a replacement covers all of it.
 * @param {string} text
 * @returns {WordToken[]} the words in text order
 */
export function tokenizeWords(text) {
  const out = [];
  for (const match of String(text).matchAll(WORD_PATTERN)) {
    if (!/\p{L}/u.test(match[0])) continue; // W7 GENRE: a token without letters (e.g. the variation selector U+FE0F after an emoji) is no word
    out.push({
      word: stripWordFormatCharacters(match[0]),
      startOffset: match.index,
      endOffset: match.index + match[0].length,
    });
  }
  return out;
}

/**
 * True when format characters stand inside the word in the text: its span is then longer than its lookup form.
 * @param {WordToken} token
 * @returns {boolean}
 */
export function hasInnerFormatCharacters(token) {
  return token.endOffset - token.startOffset !== token.word.length;
}

function splitAliasList(value) {
  if (Array.isArray(value)) return value.flatMap(splitAliasList);
  if (typeof value !== 'string') return [];
  return value
    .split(/[;,\r\n]+/u)
    .map((item) => item.trim())
    .filter(Boolean);
}

function toWordList(value) {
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
  if (typeof value === 'string') return splitAliasList(value);
  return [];
}

const commonPhraseTokens = new Set([
  'a',
  'an',
  'and',
  'at',
  'by',
  'for',
  'from',
  'in',
  'of',
  'on',
  'or',
  'the',
  'to',
  'with',
  'aber',
  'an',
  'auf',
  'aus',
  'bei',
  'das',
  'der',
  'die',
  'ein',
  'eine',
  'einer',
  'eines',
  'im',
  'in',
  'mit',
  'oder',
  'und',
  'von',
  'zu',
  'zur',
  'zum',
]);

/**
 * Sources of lexicon entries the author defined (world, project and personal words) or switched on (the fantasy lexicon). The reviewed
 * product lexicon (source 'reviewed') is none of them. The one definition of this closed class (spelling policy and suggestion ranking).
 */
const AUTHOR_SOURCES = new Set(['world', 'project', 'personal', 'fantasy']);
/** True for an entry source of the author (AUTHOR_SOURCES). */
export function isAuthorSource(source) {
  return AUTHOR_SOURCES.has(source);
}

function pushEntry(out, phrase, source, priority, language, caseSensitive = false) {
  const clean = typeof phrase === 'string' ? phrase.normalize('NFC').trim() : '';
  if (!clean || clean.length > 160) return;
  const tokens = tokenizeWords(clean);
  if (!tokens.length || tokens.length > 12) return;
  const normalizedLanguage = normalizeLanguage(language || 'de-AT');
  const normalizedTokens = tokens.map((token) => languageFold(token.word, normalizedLanguage));
  out.push({ phrase: clean, source, priority, language: normalizedLanguage, tokens: normalizedTokens, caseSensitive });
}

function collectWorldEntries(input, out, language) {
  const world = Array.isArray(input.world) ? input.world : [];
  const genericWorld = toWordList(input.worldTerms ?? input.aliases);
  for (const phrase of genericWorld) pushEntry(out, phrase, 'world', 500, language);
  for (const item of world) {
    if (typeof item === 'string') {
      pushEntry(out, item, 'world', 500, language);
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    for (const phrase of [item.title, item.name, ...splitAliasList(item.aliases)])
      pushEntry(out, phrase, 'world', 500, language);
    for (const tag of splitAliasList(item.tags)) pushEntry(out, tag, 'world', 500, language);
  }
}

/**
 * Build an exact-match lexicon for one check. Phrase aliases retain their
 * token sequence and are matched only as that phrase; there is no fuzzy path.
 */
export function buildLexicon(
  input = {},
  { language = 'de-AT', fantasyEnabled = true, reviewedLookup = [], formGuard = null } = {}
) {
  const normalizedLanguage = normalizeLanguage(language);
  const entries = [];
  if (normalizedLanguage.startsWith('de'))
    for (const item of [...LOOKUP, ...reviewedLookup]) {
      if (!item.regions.includes(normalizedLanguage.slice(3)) || (item.status === 'genre-specific' && !fantasyEnabled))
        continue;
      pushEntry(entries, item.surface, 'reviewed', 100, normalizedLanguage, true);
    }
  collectWorldEntries(input, entries, normalizedLanguage);
  for (const phrase of toWordList(input.projectWords ?? input.project ?? input.dictionaries)) {
    pushEntry(entries, phrase, 'project', 400, normalizedLanguage);
  }
  for (const phrase of toWordList(input.personalWords ?? input.personal ?? input.knownWords)) {
    pushEntry(entries, phrase, 'personal', 300, normalizedLanguage);
  }
  // W6-N2: generated forms of project and world words (German only). Entries keep the origin source and priority.
  const projectOverlay = buildProjectOverlay(input, { language: normalizedLanguage, formGuard });
  for (const form of projectOverlay?.entries ?? []) {
    const before = entries.length;
    pushEntry(entries, form.form, form.source, form.priority, normalizedLanguage);
    if (entries.length > before) entries[before].derived = true;
  }
  if (fantasyEnabled && normalizedLanguage !== 'en-US') {
    for (const item of FANTASY_LEXICON.filter((entry) => entry.language === 'de')) {
      for (const form of item.forms) pushEntry(entries, form, 'fantasy', 200, normalizedLanguage);
    }
  } else if (fantasyEnabled) {
    for (const item of FANTASY_LEXICON.filter((entry) => entry.language === 'en-US')) {
      for (const form of item.forms) pushEntry(entries, form, 'fantasy', 200, normalizedLanguage);
    }
  }

  const best = new Map();
  for (const entry of entries) {
    const key = entry.tokens.join('\u0001');
    if (!best.has(key) || best.get(key).priority < entry.priority) best.set(key, entry);
  }
  const orderedEntries = [...best.values()].sort(
    (a, b) => b.priority - a.priority || a.phrase.localeCompare(b.phrase, normalizedLanguage)
  );
  const singleWords = new Map();
  const phraseStarts = new Map();
  for (const entry of orderedEntries) {
    if (entry.tokens.length === 1) {
      const key = entry.tokens[0];
      if (!singleWords.has(key) || singleWords.get(key).priority < entry.priority) singleWords.set(key, entry);
    } else {
      const key = entry.tokens[0];
      if (!phraseStarts.has(key)) phraseStarts.set(key, []);
      phraseStarts.get(key).push(entry);
    }
  }
  return Object.freeze({
    language: normalizedLanguage,
    fantasyEnabled: fantasyEnabled !== false,
    entries: Object.freeze(orderedEntries),
    singleWords,
    phraseStarts,
    ...(projectOverlay ? { projectOverlay } : {}),
  });
}

export function resolveLexiconEntry(word, lexicon, language = lexicon?.language ?? 'de-AT') {
  if (!lexicon || typeof word !== 'string') return null;
  const entry = lexicon.singleWords.get(languageFold(word, language));
  return entry && (!entry.caseSensitive || word.normalize('NFC') === entry.phrase) ? entry : null;
}

export function isWordKnown(word, lexicon, language = lexicon?.language ?? 'de-AT') {
  return Boolean(resolveLexiconEntry(word, lexicon, language));
}

/** Returns exact whole-word forms only; phrase records are also available from getExactLexiconEntries. */
export function getExactLexiconWords(lexicons = {}, options = {}) {
  const lexicon = buildLexicon(lexicons, options);
  const words = new Map();
  for (const entry of lexicon.entries) {
    const surfaceWords = tokenizeWords(entry.phrase);
    for (const token of surfaceWords) {
      const key = languageFold(token.word, lexicon.language);
      if (entry.tokens.length > 1 && commonPhraseTokens.has(key)) continue;
      if (!words.has(key)) words.set(key, token.word);
    }
  }
  return [...words.values()].sort((a, b) => a.localeCompare(b, lexicon.language));
}

/** Curated fantasy forms for immediate renderer spelling overlays; never includes project or personal words. */
export function fantasyWords(language = 'de-AT', enabled = true) {
  if (!enabled) return [];
  const normalized = normalizeLanguage(language);
  const entryLanguage = normalized === 'en-US' ? 'en-US' : 'de';
  return [
    ...new Set(FANTASY_LEXICON.filter((entry) => entry.language === entryLanguage).flatMap((entry) => entry.forms)),
  ].sort((a, b) => a.localeCompare(b, normalized));
}

export function getExactLexiconEntries(lexicons = {}, options = {}) {
  return buildLexicon(lexicons, options).entries.map((entry) => ({
    phrase: entry.phrase,
    words: [...entry.tokens],
    source: entry.source,
    language: entry.language,
  }));
}

export function matchKnownLexiconRanges(text, lexicon, language = lexicon?.language ?? 'de-AT') {
  if (!lexicon) return [];
  const tokens = tokenizeWords(text);
  const normalized = normalizeLanguage(language);
  const foldedTokens = tokens.map((token) => languageFold(token.word, normalized));
  const ranges = [];
  for (let index = 0; index < tokens.length; index++) {
    const single = resolveLexiconEntry(tokens[index].word, lexicon, normalized);
    if (single) ranges.push({ ...tokens[index], source: single.source, phrase: single.phrase });
  }
  for (let index = 0; index < tokens.length; index++) {
    for (const entry of lexicon.phraseStarts.get(foldedTokens[index]) ?? []) {
      if (index + entry.tokens.length > tokens.length) continue;
      let matches = true;
      for (let offset = 0; offset < entry.tokens.length; offset++) {
        if (foldedTokens[index + offset] !== entry.tokens[offset]) {
          matches = false;
          break;
        }
        if (offset > 0) {
          const gap = String(text).slice(tokens[index + offset - 1].endOffset, tokens[index + offset].startOffset);
          if (!/^\s+$/u.test(gap)) {
            matches = false;
            break;
          }
        }
      }
      if (matches) {
        const first = tokens[index],
          last = tokens[index + entry.tokens.length - 1];
        ranges.push({
          startOffset: first.startOffset,
          endOffset: last.endOffset,
          source: entry.source,
          phrase: entry.phrase,
          tokenCount: entry.tokens.length,
        });
      }
    }
  }
  return ranges.sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);
}

export function getLexiconSuggestionCandidates(lexicon) {
  if (!lexicon) return [];
  const candidates = new Map();
  for (const entry of lexicon.entries) {
    if (entry.tokens.length === 1)
      candidates.set(entry.tokens[0], {
        word: entry.phrase,
        source: entry.source,
        priority: entry.priority,
        ...(entry.derived ? { derived: true } : {}),
      });
    else
      for (let index = 0; index < entry.tokens.length; index++) {
        const word = entry.phrase.split(/[\s]+/u)[index];
        const key = entry.tokens[index];
        if (
          !commonPhraseTokens.has(key) &&
          word &&
          (!candidates.has(key) || candidates.get(key).priority < entry.priority)
        ) {
          candidates.set(key, { word, source: entry.source, priority: entry.priority });
        }
      }
  }
  return [...candidates.values()];
}
