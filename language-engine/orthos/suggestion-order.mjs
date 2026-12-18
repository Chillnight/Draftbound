// Order of the corrections that engine.mjs suggest() puts in front of the suggester's list for a word the compound rules refuse.
// fugenVorschlaege (engine.mjs) gives either the forms with the missing linking element ("Liebebrief": "Liebesbrief") or the
// split into two words ("Diesertisch": "Dieser Tisch"). The split is the right correction when the word is two words written
// together. When a word of the dictionary is spelled with exactly the typed letters, one of them typed too much or two of them
// swapped, that word is the more likely correction ("Sondernangebot": "Sonderangebot", "Zahnbrüste": "Zahnbürste"), so it comes
// before the split. A word that needs a letter the writer did not type ("Diesertisch": "Dieseltisch", "Unserhaus": "Unterhaus")
// stays behind the split. The linking forms keep their place in front.

/** A correction of two or more words ("Dieser Tisch"). */
const isPhrase = (text) => text.includes(' ');

const lowerFirst = (text) => text.charAt(0).toLocaleLowerCase('de-DE') + text.slice(1);

/**
 * True when `candidate` is `typed` with one UTF-16 unit left out or with two adjacent units swapped: the candidate uses the typed
 * letters only. Equal strings are no slip.
 * @param {string} typed
 * @param {string} candidate
 * @returns {boolean}
 */
export function isTypingSlipOf(typed, candidate) {
  if (typed === candidate) return false;
  let start = 0;
  while (start < candidate.length && typed[start] === candidate[start]) start++;
  if (typed.length === candidate.length + 1) return typed.slice(start + 1) === candidate.slice(start); // one typed unit too much
  return (
    typed.length === candidate.length &&
    start + 1 < typed.length &&
    typed[start] === candidate[start + 1] &&
    typed[start + 1] === candidate[start] &&
    typed.slice(start + 2) === candidate.slice(start + 2)
  ); // two adjacent units swapped
}

/**
 * The suggestion list of engine.mjs suggest(): the engine's own corrections in front of the suggester's list, without
 * duplicates. When the own corrections are splits into words, the dictionary words of the list that are a typing slip of
 * `word` (isTypingSlipOf, case of the first letter ignored) come first, in the order of the list. At most `limit` entries, but
 * never fewer than the own corrections and the words in front of them.
 * @param {string} word the checked word
 * @param {string[]} own the corrections of fugenVorschlaege, in their order
 * @param {string[]} list the suggester's list, in its order
 * @param {(candidate: string) => boolean} isDictionaryWord a word of the dictionary in the region: an entry or a compound that the
 *   dictionary's own compound roles build (first stage), not a compound of the linker or locker stage
 * @param {number} limit
 * @returns {string[]}
 */
export function orderCorrections(word, own, list, isDictionaryWord, limit = Number.POSITIVE_INFINITY) {
  const rest = list.filter((candidate) => !own.includes(candidate));
  const key = lowerFirst(word);
  const near = own.some(isPhrase)
    ? rest.filter(
        (candidate) => !isPhrase(candidate) && isTypingSlipOf(key, lowerFirst(candidate)) && isDictionaryWord(candidate)
      )
    : [];
  const ordered = [...near, ...own, ...rest.filter((candidate) => !near.includes(candidate))];
  return ordered.slice(0, Math.max(limit, near.length + own.length));
}
