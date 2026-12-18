// The filter "Sprecher" as the word list and the occurrences of word forms send it (package M3-4, EX-S03). The view keeps only the figure the
// author chose (`{worldId}`); the ranges of that figure come from the held distribution at the moment of the request. The worker accepts the
// filter only in the list and in the occurrences, so the status request leaves it out. Pure functions: no DOM, no request, no state.

/**
 * The filters of a status request: the filter "Sprecher" is not part of it.
 * @param {object} filters the filters of the view
 * @returns {object} a copy without `speaker`
 */
export function statusFiltersOf(filters) {
  const { speaker, ...rest } = filters;
  return rest;
}

/**
 * The filters of a list or occurrences request: with the figure of the filter "Sprecher" and its ranges from the distribution.
 * @param {object} filters the filters of the view
 * @param {{rangesOf:(worldId:string)=>[string,number,number,string][]|null}|null} provider the distribution, or null when none is attached
 * @returns {object|null} the filters to send; null while the figure is chosen but its ranges are not available (outdated, incomplete, missing)
 */
export function listFiltersOf(filters, provider) {
  if (filters.speaker === undefined) return filters;
  const ranges = provider?.rangesOf(filters.speaker.worldId) ?? null;
  return ranges === null ? null : { ...filters, speaker: { worldId: filters.speaker.worldId, ranges } };
}

/** The reason of a reply that asks for no list because the figure's ranges are not available (a key of the catalogue). */
export const SPEAKER_MISSING_REASON = 'distribution.missing';
