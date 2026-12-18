// W7-GrammatikEngine: the sender check of chat lines (Anna: ...), shared by the spelling provider and the context decision (spelling-context.mjs).
import { resolveLexiconEntry } from './lexicons.mjs';
import * as personNameData from './person-names-data.mjs';

/** A project word (character names of the project lexicon) or a name of the name lists. */
export function knownNameWord(word, lexicon, language) {
  return (
    Boolean(resolveLexiconEntry(word, lexicon, language)) ||
    Boolean(
      personNameData.NAMES_TIER1?.has(word) ||
        personNameData.NAMES_TIER2?.has(word) ||
        personNameData.NAMES_KNOWN?.has(word)
    )
  );
}

/**
 * Can this capitalised word be the sender of a chat line (Anna: ...)? A project word or a name of the name lists can. Any other word can only if the
 * dictionary knows neither the word nor its lower case form: a known common noun, adjective or ordinal word (Wichtig:, Kapitel 3:) is no sender.
 * Without a dictionary check no unknown word is accepted.
 */
export function chatSenderLooksLikeName(word, lexicon, language, dialectCheck) {
  if (resolveLexiconEntry(word, lexicon, language)) return true;
  if (
    personNameData.NAMES_TIER1?.has(word) ||
    personNameData.NAMES_TIER2?.has(word) ||
    personNameData.NAMES_KNOWN?.has(word)
  )
    return true;
  if (typeof dialectCheck?.valid !== 'function') return false;
  return !dialectCheck.valid(word) && !dialectCheck.valid(word.toLocaleLowerCase(language));
}
