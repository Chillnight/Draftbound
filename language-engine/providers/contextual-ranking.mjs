import { preferredUmlautPlural } from './compound-plural-ranking.mjs';
import { rankNounContext } from './noun-context-ranking.mjs';

const VISIBLE_SUGGESTIONS = 5;

// Project compound proposals can arrive from the adapter as ordinary strings.
export function isProjectSpellingCandidate(value, overlay) {
  if (overlay?.exact?.has(value)) return true;
  if (!overlay?.begin?.size) return false;
  for (let end = 1; end < value.length; end++) {
    if (overlay.begin.has(value.slice(0, end))) return true;
  }
  return false;
}

// F12: the two case spellings of one word on the suggestion list. Closed classes of form words, read right before and right behind the word.
// A preposition fused with its article: only a noun can follow it.
const FUSED_PREPOSITION = /(?:^|[^\p{L}])(?:beim|zum|vom|im|am|ans|ins|fürs|durchs|übers|ums|aufs)[ \t\u00A0]+$/iu;
// A determiner with a neuter form in front and a genitive article or „von“ behind: „Das Versenden der Kataloge“.
const NEUTER_DETERMINER =
  /(?:^|[^\p{L}])(?:das|dem|des|dies|dieses|diesem|ein|einem|eines|kein|keinem|jedes|jedem|mein|dein|sein|ihr|unser|euer)[ \t\u00A0]+$/iu;
const GENITIVE_BEHIND = /^[ \t\u00A0]+(?:der|des|von|vom|eines|einer)(?![\p{L}])/iu;

const lowerFirst = (value) => value.charAt(0).toLowerCase() + value.slice(1);
const upperFirst = (value) => value.charAt(0).toUpperCase() + value.slice(1);

/** Only a noun fits at the place of the word. */
function isNounPlace(word, { contextText, startOffset } = {}) {
  if (typeof contextText !== 'string' || !Number.isSafeInteger(startOffset)) return false;
  const before = contextText.slice(0, startOffset);
  const behind = contextText.slice(startOffset + word.length);
  return FUSED_PREPOSITION.test(before) || (NEUTER_DETERMINER.test(before) && GENITIVE_BEHIND.test(behind));
}

/**
 * The capital spelling is nothing but the nominalised infinitive of the other one („Versenden“, „versenden“): they are one word. Without the
 * dictionary the answer is no.
 */
function isNominalisedInfinitive(capital, dialectCheck) {
  if (typeof dialectCheck?.lesarten !== 'function') return false;
  if (!dialectCheck.lesarten(lowerFirst(capital)).some((tag) => tag.startsWith('VER:INF'))) return false;
  const nouns = dialectCheck.lesarten(capital).filter((tag) => /^(?:SUB|EIG)/u.test(tag) && !tag.endsWith(':ADJ'));
  return nouns.length > 0 && nouns.every((tag) => tag.startsWith('SUB:') && tag.endsWith(':INF'));
}

/**
 * F12: the list merges a word without regard to case, so of „Fahrt“ and „fahrt“ one was lost. Where the slip hit the first letter of a word typed
 * in lower case, the typed word does not tell the case of the wanted one: both spellings stay, the second right behind the first. The
 * nominalised infinitive is the same word as its verb and takes one place: the verb, or the noun where only a noun fits; when that replaces the
 * first entry, the old one stays second. Pure; without a dictionary (browser renderer) both spellings stay in the speller's order.
 * @param {string} word the typed word
 * @param {string[]} values the sorted list, one entry per word
 * @param {ReadonlySet<string>} offered the spellings the speller itself proposed
 * @param {{ contextText?: string, startOffset?: number, dialectCheck?: object }} [context]
 * @returns {string[]}
 */
export function withBothCaseSpellings(word, values, offered, context = {}) {
  if (!/^\p{Ll}/u.test(word)) return values;
  const output = [];
  for (const value of values) {
    const lower = lowerFirst(value);
    const capital = upperFirst(value);
    const pair = lower !== capital && offered.has(lower) && offered.has(capital);
    if (!pair || word.charAt(0) === lower.charAt(0)) {
      output.push(value);
    } else if (isNominalisedInfinitive(capital, context.dialectCheck)) {
      const chosen = isNounPlace(word, context) ? capital : lower;
      output.push(chosen);
      if (output.length === 1 && chosen !== value) output.push(value);
    } else {
      output.push(value, value === lower ? capital : lower);
    }
  }
  return output;
}

function eligibleRange(values, isProtectedCandidate) {
  const end = Math.min(VISIBLE_SUGGESTIONS, values.length);
  let start = 0;
  if (isProtectedCandidate) {
    for (let index = 0; index < end; index++) {
      if (isProtectedCandidate(values[index])) start = index + 1;
    }
  }
  return { start, end };
}

/** Reorder only the first visible generic proposals for this particular occurrence. */
export function applyContextualSpellingOrder(word, values, context) {
  if (
    values.length < 2 ||
    !context?.contextText ||
    !/^\p{Lu}\p{Ll}+$/u.test(word) ||
    !context.dialectCheck?.isUnlistedMisspelling?.(word)
  )
    return values;
  const { start, end } = eligibleRange(values, context.isProtectedCandidate);
  if (end - start < 2) return values;
  const generic = values.slice(start, end);
  const plural = preferredUmlautPlural(word, generic, context);
  if (plural === generic[0]) return values;
  const ordered = plural
    ? [plural, ...generic.filter((value) => value !== plural)]
    : rankNounContext(word, generic, context);
  return ordered === generic ? values : [...values.slice(0, start), ...ordered, ...values.slice(end)];
}

/** The browser worker has the dictionary, while the renderer owns the final list including author entries. */
export function applyVerifiedContextOrder(values, proposal, isProtectedCandidate) {
  if (!Array.isArray(proposal?.before) || !Array.isArray(proposal.after)) return values;
  const { start, end } = eligibleRange(values, isProtectedCandidate);
  const { before, after } = proposal;
  if (
    before.length !== end - start ||
    after.length !== before.length ||
    before.length < 2 ||
    before.some((value, index) => value !== values[start + index]) ||
    new Set(after).size !== before.length ||
    !after.every((value) => before.includes(value))
  )
    return values;
  return [...values.slice(0, start), ...after, ...values.slice(end)];
}
