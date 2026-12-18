// Spelling suggestions: ranking of the candidates the adapters return, and the parallel collection of suggestion lists for the misspelled words.
import {
  getLexiconSuggestionCandidates,
  isAuthorSource,
  languageFold,
  normalizeLanguage,
  stripWordFormatCharacters,
  toHunspellLanguage,
} from '../lexicons.mjs';
import { assertNotAborted, spellingKey } from './common.mjs';
import { orderHistoricalSuggestions } from '../historical-spelling.mjs';
import { hasPendingReplacements } from '../model.mjs';
import {
  applyContextualSpellingOrder,
  applyVerifiedContextOrder,
  isProjectSpellingCandidate,
  withBothCaseSpellings,
} from './contextual-ranking.mjs';

export function levenshteinDistance(left, right, cutoff = Infinity) {
  const a = [...String(left).normalize('NFC')];
  const b = [...String(right).normalize('NFC')];
  if (Math.abs(a.length - b.length) > cutoff) return cutoff + 1;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      const value = Math.min(previous[j] + 1, current[j - 1] + 1, substitution);
      current[j] = value;
      rowMin = Math.min(rowMin, value);
    }
    if (rowMin > cutoff) return cutoff + 1;
    previous = current;
  }
  return previous[b.length];
}

/**
 * The region equivalent of a typed word in a region that writes ß: the same word with ß, typed with ss (the Swiss spelling, RW 2024 § 25
 * E2). The property belongs to the value and the typed word, not to the source: the speller, the reviewed lexicon, an author source or
 * several of them may hold the value. It stands first in every list, and no merge, cut or contextual reorder moves it. In de-CH ss is
 * the spelling itself, so a form with ß is no equivalent there.
 */
function isRegionEquivalent(value, word, language) {
  return (
    language !== 'de-CH' &&
    value !== word &&
    /[ßẞ]/u.test(value) &&
    value.replaceAll('ß', 'ss').replaceAll('ẞ', 'SS') === word
  );
}

/**
 * With the speller's order kept: a lexicon entry that stands ahead of the speller's own ranked proposals. That is an entry of the author
 * (lexicons.mjs, isAuthorSource) or a reviewed product entry one edit away from the typed word. A reviewed entry further away ranks after
 * the speller's proposals: it is no author-defined name, and ahead of them it displaced the speller's first proposal by an unrelated word.
 */
function standsAhead(item) {
  return item.priority > 0 && (isAuthorSource(item.source) || (item.source === 'reviewed' && item.distance <= 1));
}

export function rankTypoSuggestions(
  word,
  candidates,
  lexicon,
  language = 'de-AT',
  { limit = 5, preserveProviderOrder = false, context, contextualOrder } = {}
) {
  const normalizedLanguage = normalizeLanguage(language);
  const typed = languageFold(word, normalizedLanguage);
  const maxDistance = typed.length <= 4 ? 1 : typed.length <= 10 ? 2 : 3;
  const combined = new Map();
  const candidateValue = (candidate) =>
    typeof candidate === 'string' ? candidate : (candidate?.word ?? candidate?.value);
  const fromSpeller = (Array.isArray(candidates) ? candidates : []).map((candidate) => ({ candidate, native: true }));
  const fromLexicon = getLexiconSuggestionCandidates(lexicon).map((candidate) => ({ candidate, native: false }));
  const sourceCandidates = [...fromSpeller, ...fromLexicon].slice(0, 1000);
  // The bound of 1000 cuts the lexicon, not the region equivalent: an equivalent of the lexicon beyond it joins at the end.
  for (const item of fromLexicon.slice(Math.max(0, 1000 - fromSpeller.length))) {
    const value = candidateValue(item.candidate);
    if (typeof value === 'string' && isRegionEquivalent(value, String(word), normalizedLanguage))
      sourceCandidates.push(item);
  }
  for (const [order, { candidate, native }] of sourceCandidates.entries()) {
    const value = candidateValue(candidate);
    if (typeof value !== 'string' || !value.trim() || value.length > 100) continue;
    const key = languageFold(value, normalizedLanguage);
    if (value === String(word)) continue;
    const equivalent = isRegionEquivalent(value, String(word), normalizedLanguage);
    // Adjacent transpositions are common typing errors; preserve the spelling
    // provider's phonetic/capitalization proposals even beyond our name radius.
    const left = [...typed],
      right = [...key],
      mismatch =
        left.length === right.length
          ? left.map((letter, index) => (letter !== right[index] ? index : -1)).filter((index) => index >= 0)
          : [];
    const transposed =
      mismatch.length === 2 &&
      mismatch[1] === mismatch[0] + 1 &&
      left[mismatch[0]] === right[mismatch[1]] &&
      left[mismatch[1]] === right[mismatch[0]];
    const distance = transposed ? 1 : levenshteinDistance(typed, key, maxDistance);
    // A lexicon entry beyond the radius is left out, the region equivalent never (ss for ß is two edits).
    if (!native && !equivalent && distance > (candidate?.derived === true ? Math.min(1, maxDistance) : maxDistance))
      continue;
    const source = typeof candidate === 'object' ? candidate.source : 'hunspell';
    const priority = Number.isFinite(candidate?.priority)
      ? candidate.priority
      : source === 'world'
        ? 500
        : source === 'project'
          ? 400
          : source === 'personal'
            ? 300
            : 0;
    const previous = combined.get(key);
    // One entry per word: the region equivalent holds it against any other spelling of the word, whichever source comes first;
    // otherwise the nearer entry, then the one with the higher priority.
    if (previous?.equivalent && !equivalent) continue;
    if (
      !previous ||
      (equivalent && !previous.equivalent) ||
      distance < previous.distance ||
      (distance === previous.distance && priority > previous.priority)
    ) {
      combined.set(key, { value, distance, priority, order, source: source || 'hunspell', native, equivalent });
    }
  }
  // The front group, which no contextual reorder touches: with the speller's order kept, the entries that stand ahead of it; otherwise
  // every lexicon entry, as before.
  const inFront = (item) => (preserveProviderOrder ? standsAhead(item) : !item.native || item.priority > 0);
  const sorted = [...combined.values()].sort((a, b) => {
    if (a.equivalent !== b.equivalent) return a.equivalent ? -1 : 1;
    if (preserveProviderOrder) {
      // Author-defined names (and reviewed entries one edit away) remain available ahead of generic guesses; the
      // speller's own ranked proposals retain their relative order.
      const group = (item) => (standsAhead(item) ? 0 : item.native ? 1 : 2);
      const difference = group(a) - group(b);
      if (difference) return difference;
      if (a.native && b.native && group(a) === 1) return a.order - b.order;
    }
    return a.distance - b.distance || b.priority - a.priority || a.order - b.order;
  });
  const boundedLimit = Math.max(0, Math.min(8, limit));
  // F12: before the cut the two case spellings of one word take their places (contextual-ranking.mjs).
  const offered = new Set(fromSpeller.map(({ candidate }) => candidateValue(candidate)));
  const merged = sorted.map((item) => item.value);
  const spellings = normalizedLanguage.startsWith('de-')
    ? withBothCaseSpellings(String(word), merged, offered, context)
    : merged;
  const values = spellings.slice(0, Math.max(boundedLimit, 5));
  if (!normalizedLanguage.startsWith('de-') || (!contextualOrder && !(preserveProviderOrder && context?.contextText))) {
    return values.slice(0, boundedLimit);
  }
  const isProtectedCandidate = (value) => {
    const item = combined.get(languageFold(value, normalizedLanguage));
    return item.equivalent || inFront(item) || isProjectSpellingCandidate(value, lexicon?.projectOverlay);
  };
  const ranked = contextualOrder
    ? applyVerifiedContextOrder(values, contextualOrder, isProtectedCandidate)
    : applyContextualSpellingOrder(word, values, { ...context, isProtectedCandidate });
  return ranked.slice(0, boundedLimit);
}

/**
 * The replacement list of one reported word as the finding carries it: ranked with the word's own spelling (limit 5), with the accepted old form
 * first when historical spelling is on. The window path (spelling.mjs) and the on-demand fill (completePendingDuplicates) use this one function.
 * `orthosOrder`: the dictionary is Draftbound Orthos, so its own proposals keep their order.
 */
export function windowReplacementList(
  word,
  candidates,
  lexicon,
  language,
  { historicalMode = 'off', orthosOrder = false, context } = {}
) {
  const ranked = rankTypoSuggestions(word, candidates, lexicon, language, {
    limit: 5,
    preserveProviderOrder: orthosOrder,
    context,
  });
  return historicalMode === 'off' ? ranked : orderHistoricalSuggestions(word, ranked, historicalMode).slice(0, 5);
}

/**
 * On-demand mode: a pending spelling finding that another finding of the same place would merge with (`isDuplicate`, the historical-spelling
 * duplicate of the engine) gets its list now, before the merge takes the replacements of both. Everything else stays pending. A failing request
 * leaves the finding pending; only a cancelled check is passed on. Returns the same array when nothing is to fill.
 */
export async function completePendingDuplicates(
  issues,
  { isDuplicate, suggest, lexicon, language, overlay, signal, historicalMode = 'off', contextText, dialectCheck }
) {
  if (typeof suggest !== 'function') return issues;
  const targets = issues.filter(
    (issue) => hasPendingReplacements(issue) && issues.some((other) => other !== issue && isDuplicate(other, issue))
  );
  if (!targets.length) return issues;
  const filled = new Map();
  const lists = new Map();
  for (const issue of targets) {
    assertNotAborted(signal);
    // `expected` is the text of the finding; the adapter gets the lookup form of the word (no invisible format characters).
    const word = stripWordFormatCharacters(issue.expected ?? '');
    if (!word) continue;
    const key = `${issue.source}\u001f${word}`;
    try {
      if (!lists.has(key)) {
        lists.set(key, await getSuggestions(suggest, word, language, signal, overlay));
      }
      const replacements = windowReplacementList(word, lists.get(key), lexicon, language, {
        historicalMode,
        orthosOrder: issue.source === 'Draftbound Orthos',
        context: { contextText, startOffset: issue.startOffset, dialectCheck },
      });
      const { replacementState: _pending, ...rest } = issue;
      filled.set(issue, { ...rest, replacements: replacements.map((value) => ({ value })) });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
    }
  }
  return filled.size ? issues.map((issue) => filled.get(issue) ?? issue) : issues;
}

export function suggestionsForWord(result, word) {
  const source = result?.suggestions;
  if (source instanceof Map)
    return source.get(word) ?? source.get(languageFold(word, result.language ?? 'de-AT')) ?? [];
  if (Array.isArray(source)) {
    const found = source.find((item) => item?.word === word);
    return Array.isArray(found?.suggestions) ? found.suggestions : [];
  }
  if (source && typeof source === 'object') return source[word] ?? [];
  return [];
}

export async function getSuggestions(provider, word, language, signal, overlay = null, onBudgetHit = () => {}) {
  if (typeof provider !== 'function') return [];
  assertNotAborted(signal);
  const value = await provider(word, {
    language: toHunspellLanguage(language),
    draftboundLanguage: language,
    signal,
    ...(overlay ? { overlay } : {}),
  });
  if (value?.budgetHit === true) onBudgetHit(); // P20 (P3)
  return Array.isArray(value) ? value : Array.isArray(value?.suggestions) ? value.suggestions : [];
}

/**
 * Asks the suggestion adapter for the listed words (up to four requests at a time) and stores the answers in `suggestions` under the exact spelling
 * of the word (spellingKey). A word that already has a list is skipped; a failing request leaves the word without list; only a cancelled check is
 * passed on.
 */
export async function collectSuggestions({ words, suggestions, suggest, language, signal, overlay, onBudgetHit }) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(4, words.length) }, async () => {
    while (cursor < words.length) {
      const word = words[cursor++];
      const key = spellingKey(word);
      if (suggestions.has(key)) continue;
      try {
        suggestions.set(key, await getSuggestions(suggest, word, language, signal, overlay, onBudgetHit));
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
      }
    }
  });
  await Promise.all(workers);
}
