// W7-GrammatikEngine GENRE-2: the neighbour guard. Pure file: no input or output, no Node APIs.
//
// A pattern rule (abbreviation, chat form, name genitive ...) admits a word that the dictionary does not know. Without a guard it would also admit
// every typo of that shape. The guard answers one local question: does a valid word lie one edit away (deletion, insertion,
// substitution, transposition; also with a capital first letter)? If so, the unknown word is more likely a typo of that word than a new form,
// and the rule must not admit it. The answer depends on the word alone, never on the text around it, so the live check (one paragraph) and the
// full check (a scene) decide alike.
// Measured on synthetic typos of the words of the dev novels (rk24l dictionary): upper-case typos of short words 25,442 -> 66 admitted (0.26 %);
// doubled noun typos in a paragraph 58,165 -> 100 (0.17 %); lower-case chat-form typos 92,324 -> 0. The price: a real abbreviation that looks like a typo
// of a short word (LKA beside Lkw, MEK beside Sek) is not admitted by shape; such abbreviations go into the lexicon gaps with a source.

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzäöüß';
const MAX_LENGTH = 24;
const DEFAULT_MAX_CACHE_ENTRIES = 100000; // the guard lives as long as the dictionary function; the cache keeps the most recently used answers up to this size
// Any valid word counts as a neighbour: the sweep over minimum ranks 0, 1, 3, 5 (synthetic typos of all words of the dev novels) admitted
// 66, 79, 527 and 2,282 of 25,442 upper-case typos, and 100, 100, 3,437 and 10,398 of 58,165 doubled noun typos. Rarer words are typo targets as well.
const DEFAULT_MIN_RANK = 0;

const capitalise = (word) => word.charAt(0).toLocaleUpperCase('de-DE') + word.slice(1);

/**
 * @param {{ valid: (word: string) => boolean, rank?: ((word: string) => number|undefined)|null, minRank?: number, maxEntries?: number, capitalOnly?: boolean }} lexicon
 *   valid: the dictionary knows the word; rank (optional) with minRank: only words of at least that frequency rank count (default: every valid word).
 *   capitalOnly (speller-genre, names): only a neighbour that is valid with a capital first letter counts (a capitalised dictionary word, not a lower case one).
 * @returns {{ hasValidNeighbour: (word: string) => boolean }}
 */
export function createTypoNeighbourGuard({
  valid,
  rank = null,
  minRank = DEFAULT_MIN_RANK,
  maxEntries = DEFAULT_MAX_CACHE_ENTRIES,
  capitalOnly = false,
}) {
  const cache = new Map(); // insertion order = least recently used first
  const isFrequent = (word) => {
    if (word.length < 2) return false;
    for (const form of capitalOnly ? [capitalise(word)] : [word, capitalise(word)]) {
      if (!valid(form)) continue;
      if (typeof rank !== 'function') return true;
      const value = rank(form);
      if (!Number.isFinite(value) || value >= minRank) return true;
    }
    return false;
  };
  function compute(word) {
    const base = word.toLocaleLowerCase('de-DE');
    // A very long word has too many neighbours to enumerate: be conservative and treat it as having one.
    if (base.length > MAX_LENGTH) return true;
    for (let i = 0; i <= base.length; i++) {
      if (i < base.length) {
        if (isFrequent(base.slice(0, i) + base.slice(i + 1))) return true;
        for (const letter of ALPHABET)
          if (letter !== base[i] && isFrequent(base.slice(0, i) + letter + base.slice(i + 1))) return true;
        if (
          i < base.length - 1 &&
          base[i] !== base[i + 1] &&
          isFrequent(base.slice(0, i) + base[i + 1] + base[i] + base.slice(i + 2))
        )
          return true;
      }
      for (const letter of ALPHABET) if (isFrequent(base.slice(0, i) + letter + base.slice(i))) return true;
    }
    return false;
  }
  return {
    hasValidNeighbour(word) {
      const key = String(word ?? '')
        .normalize('NFC')
        .toLocaleLowerCase('de-DE');
      if (cache.has(key)) {
        const answer = cache.get(key);
        cache.delete(key); // a hit becomes the most recently used entry
        cache.set(key, answer);
        return answer;
      }
      const answer = compute(key);
      cache.set(key, answer);
      if (cache.size > maxEntries) cache.delete(cache.keys().next().value);
      return answer;
    },
  };
}

const NAME_GUARDS = new WeakMap();
/**
 * The two questions the name genitive asks (person-names.mjs): is the word unknown to the dictionary (as written and in lower case), and does it have
 * a valid neighbour. One guard per dictionary function, shared by all calls.
 */
export function createNameGuards(dictionary) {
  if (!NAME_GUARDS.has(dictionary.valid)) {
    const guard = createTypoNeighbourGuard({ valid: dictionary.valid, rank: dictionary.rank ?? null });
    NAME_GUARDS.set(dictionary.valid, {
      isUnknown: (word) => !dictionary.valid(word) && !dictionary.valid(String(word).toLocaleLowerCase('de-DE')),
      hasValidNeighbour: (word) => guard.hasValidNeighbour(word),
    });
  }
  return NAME_GUARDS.get(dictionary.valid);
}
