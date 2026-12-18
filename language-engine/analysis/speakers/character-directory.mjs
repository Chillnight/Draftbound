// The directory of the characters (package M3-0a, guide §4.1): which names, aliases and word forms belong to which character of the
// world, and which of them belong to more than one. Read only: the input is the list `project.world`, nothing is stored and nothing
// is written back. Browser-safe: the host hands the world list in.
//
// Rules (they are the contract of the later packages, which decide on the attribution of a speaker with this directory):
//   - Only entries with `category === 'character'` count, from the book and from the series. Used are `id`, `title`, `aliases`
//     (separators `,` `;` and line break) and `forms`.
//   - Normalisation is the folded form of the token index (`foldForm`): NFC, lower case, typographic apostrophe unified, blanks
//     collapsed. No diacritic is dropped (Zoe is not Zoë). The result does not depend on the order of the entries.
//   - A key that belongs to more than one character is ambiguous. The candidates are all kept; no caller may take it as sure.
//   - Genitive and flexion: `Annas`, `Anna's` (and `Hans'`) are produced from every name and marked `inflection: 'genitive'`; a form
//     of the author's list that equals such a genitive is a genitive too, any other listed form is `'listed'` (its case is not
//     guessed). A genitive attribute ("Annas Bruder sagte") is not the speaker Anna: `lookup(word, { subject: true })` leaves
//     genitives out, so that only a place where a subject is expected can name the character through it.
//   - Parts of the title of several words (`Anna Berg` -> `Anna`, `Berg`) are found with `via: 'part'`. A part that is written in
//     lower case (particle: von, van, de) or has fewer than 2 letters is no name. Parts are taken from the title only: an alias
//     is a surface the author wrote down and is not split. A part is unique only when it is unique over the whole directory (book
//     and series alike): when any other entry has it as a name, alias, listed form or part, it is ambiguous (`ambiguous` of the
//     answer, `ambiguousSurfaces` of the character). A family name that several characters share is never unique. Whether a unique
//     part is enough for a sure attribution is decided by the caller (package M3-1), never here.
//   - Contract for a subject: a genitive is never a subject. A listed form of the author counts as a subject only through
//     `lookup(word, { subject: true })` (a place where the sentence expects a subject); a candidate says it with `inflection`
//     (`base` and `listed` can be a subject, `genitive` cannot).

import { foldForm } from '../scene-indexer.mjs';

/** Longest surface that is indexed (a name longer than this is not a name; the validator allows 500 for a title). */
export const MAX_SURFACE = 100;

const ALIAS_SEPARATOR = /[,;\n]+/u;
const BLANKS = /\s+/gu;
const EDGE_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const SIBILANT_END = /[sßxz]$/u;

/** The strength of a match, smaller is stronger: first the kind of the form, then where the surface comes from. */
const INFLECTION_RANK = Object.freeze({ base: 0, listed: 1, genitive: 2 });
const VIA_RANK = Object.freeze({ name: 0, alias: 1, form: 2, part: 3 });

/** @typedef {{worldId:string, via:'name'|'alias'|'form'|'part', inflection:'base'|'listed'|'genitive'}} SpeakerCandidate */
/** @typedef {{candidates:readonly SpeakerCandidate[], ambiguous:boolean}} DirectoryAnswer */
/**
 * @typedef {Object} DirectoryCharacter
 * @property {string} worldId
 * @property {string} name the title of the world entry (empty when it has none)
 * @property {readonly string[]} aliases
 * @property {readonly string[]} forms the forms of the author's list that are not the name or an alias
 * @property {readonly string[]} parts parts of the title of several words
 * @property {readonly string[]} ambiguousSurfaces surfaces of this character (name, alias, form, part) that belong to another one too
 */
/**
 * @typedef {Object} CharacterDirectory
 * @property {readonly DirectoryCharacter[]} characters in the order of the ids
 * @property {readonly {worldId:string, reason:'invalid-id'|'duplicate-id'}[]} skipped entries that could not be taken
 * @property {(surface:unknown, options?:{subject?:boolean})=>DirectoryAnswer} lookup word form to candidates; with `subject: true`
 *   the genitive is left out (a place where a subject is expected)
 */

const keyOf = (surface) => foldForm(surface).replace(BLANKS, ' ').trim();
const cleanSurface = (value) => (typeof value === 'string' ? value.normalize('NFC').replace(BLANKS, ' ').trim() : '');
const indexable = (surface) => surface !== '' && surface.length <= MAX_SURFACE;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The genitive keys of a folded name: `anna` -> `annas`, `anna's`; `hans` -> `hans'`, `hans's`. */
function genitiveKeys(key) {
  return SIBILANT_END.test(key) ? [`${key}'`, `${key}'s`] : [`${key}s`, `${key}'s`];
}

/** The parts of a title of several words that can stand for the person (a capital letter, at least 2 letters). */
function partsOf(name) {
  const tokens = name.split(' ');
  if (tokens.length < 2) return [];
  const parts = [];
  for (const token of tokens) {
    const part = token.replace(EDGE_PUNCTUATION, '');
    if (part === '' || [...part].length < 2) continue;
    const first = part.codePointAt(0);
    const letter = String.fromCodePoint(first);
    if (letter === letter.toLowerCase()) continue;
    parts.push(part);
  }
  return parts;
}

/** Name, aliases, forms and parts of one world entry, every surface once (by key), the name first. */
function describe(entry) {
  const name = cleanSurface(entry.title);
  const seen = new Set();
  const take = (surface) => {
    const key = indexable(surface) ? keyOf(surface) : '';
    if (key === '' || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  if (name !== '') take(name);
  const aliases = (typeof entry.aliases === 'string' ? entry.aliases.split(ALIAS_SEPARATOR) : [])
    .map(cleanSurface)
    .filter(take);
  const parts = indexable(name) ? partsOf(name).filter(take) : [];
  const formCandidates = (Array.isArray(entry.forms) ? entry.forms : []).map(cleanSurface);
  // Forms are looked at after names, aliases and parts: a form that repeats one of them adds nothing.
  const forms = formCandidates.filter((surface) => (indexable(surface) ? take(surface) : false));
  return { name, aliases, forms, parts };
}

/**
 * @param {unknown} world the list `project.world` (anything else gives an empty directory)
 * @returns {CharacterDirectory}
 */
export function buildCharacterDirectory(world) {
  const skipped = [];
  const entriesById = new Map();
  for (const entry of Array.isArray(world) ? world : []) {
    if (entry === null || typeof entry !== 'object' || entry.category !== 'character') continue;
    if (typeof entry.id !== 'string' || entry.id === '') {
      skipped.push({ worldId: '', reason: 'invalid-id' });
      continue;
    }
    if (!entriesById.has(entry.id)) entriesById.set(entry.id, []);
    entriesById.get(entry.id).push(entry);
  }
  const worldIds = [...entriesById.keys()].sort(byText);

  /** key -> worldId -> the strongest match */
  const index = new Map();
  const add = (key, worldId, via, inflection) => {
    if (!index.has(key)) index.set(key, new Map());
    const found = index.get(key);
    const known = found.get(worldId);
    const better =
      !known ||
      INFLECTION_RANK[inflection] < INFLECTION_RANK[known.inflection] ||
      (inflection === known.inflection && VIA_RANK[via] < VIA_RANK[known.via]);
    if (better) found.set(worldId, { worldId, via, inflection });
  };

  const characters = [];
  const surfacesOf = new Map();
  for (const worldId of worldIds) {
    const entries = entriesById.get(worldId);
    if (entries.length > 1) {
      for (let n = 0; n < entries.length; n++) skipped.push({ worldId, reason: 'duplicate-id' });
      continue;
    }
    const { name, aliases, forms, parts } = describe(entries[0]);
    const named = [];
    if (indexable(name)) named.push([name, 'name']);
    for (const alias of aliases) named.push([alias, 'alias']);
    for (const part of parts) named.push([part, 'part']);
    const genitives = new Set();
    for (const [surface, via] of named) {
      const key = keyOf(surface);
      add(key, worldId, via, 'base');
      for (const genitive of genitiveKeys(key)) {
        genitives.add(genitive);
        add(genitive, worldId, via, 'genitive');
      }
    }
    for (const form of forms) {
      const key = keyOf(form);
      add(key, worldId, 'form', genitives.has(key) ? 'genitive' : 'listed');
    }
    const surfaces = [...(indexable(name) ? [name] : []), ...aliases, ...forms, ...parts];
    surfacesOf.set(worldId, surfaces);
    characters.push({ worldId, name, aliases, forms, parts });
  }

  const answer = (matches) =>
    Object.freeze({
      candidates: Object.freeze(matches.map((match) => Object.freeze(match))),
      ambiguous: matches.length > 1,
    });
  const EMPTY = answer([]);
  const answers = new Map();
  for (const [key, found] of index) {
    const all = [...found.values()].sort((a, b) => byText(a.worldId, b.worldId));
    const subject = all.filter((match) => match.inflection !== 'genitive');
    answers.set(key, { all: answer(all), subject: subject.length === all.length ? null : answer(subject) });
  }
  const ambiguousKeys = new Set();
  for (const [key, found] of index) if (found.size > 1) ambiguousKeys.add(key);

  const frozenCharacters = characters.map((character) =>
    Object.freeze({
      worldId: character.worldId,
      name: character.name,
      aliases: Object.freeze(character.aliases),
      forms: Object.freeze(character.forms),
      parts: Object.freeze(character.parts),
      ambiguousSurfaces: Object.freeze(surfacesOf.get(character.worldId).filter((s) => ambiguousKeys.has(keyOf(s)))),
    })
  );
  skipped.sort((a, b) => byText(a.reason, b.reason) || byText(a.worldId, b.worldId));

  return Object.freeze({
    characters: Object.freeze(frozenCharacters),
    skipped: Object.freeze(skipped.map((record) => Object.freeze(record))),
    lookup(surface, { subject = false } = {}) {
      if (typeof surface !== 'string') return EMPTY;
      const found = answers.get(keyOf(surface));
      if (!found) return EMPTY;
      if (!subject) return found.all;
      return found.subject ?? found.all;
    },
  });
}
