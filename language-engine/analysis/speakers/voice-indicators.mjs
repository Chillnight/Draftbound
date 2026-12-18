// The style figures of the speech of a figure (package M3-5, guide §4.5): passive, function verb constructions, nominal style and fillers
// (definitions of package M2-K), each per 1,000 words of the figure's speech. The figures are the ones of the style boards: the same
// strategies run through the analysis provider, with the speaker filter (the ranges of the figure) in place of the dialogue filter. A figure
// that needs the readings of word forms says `updating` (`readings-pending`: words were queued) or `unavailable` (no bridge), never a zero.
// No verdict: the number says how often a construct stands in the speech of the figure.

import { CONTRACT_VERSION } from '../contracts.mjs';
import { VOICE_INDICATORS } from './voice-minimum.mjs';

/** The filter of one figure for the metrics: its ranges, the digest only matters to the caches of the lists. */
export const speakerFilterOf = (worldId, ranges) => ({ speaker: { worldId, ranges, digest: '' } });

/**
 * @param {{analyse:Function}} provider the rules provider of the session
 * @param {{epoch:number, language:string, scope:object, filters:object}} request
 * @returns {Promise<{status:'current'|'updating'|'unavailable', reason?:string, rows:object[]}>}
 */
export async function indicatorsOf(provider, { epoch, language, scope, filters }) {
  const rows = [];
  let waiting = null;
  let missing = null;
  for (const metricId of VOICE_INDICATORS) {
    const answer = await provider.analyse({
      contract: CONTRACT_VERSION,
      epoch,
      requestId: 'voices',
      language,
      scope,
      features: [metricId],
      filters,
      params: {},
    });
    const result = answer.result ?? {};
    if (result.status === 'current' || result.status === 'partial') {
      rows.push({
        id: metricId,
        count: result.numerator ?? 0,
        words: result.denominator ?? 0,
        perThousand: result.value,
        unclassified: result.unclassifiedCount ?? 0,
      });
    } else if (result.reason === 'readings-pending' || result.status === 'updating')
      waiting = waiting ?? result.reason ?? 'readings-pending';
    else missing = missing ?? result.reason ?? result.status ?? 'unavailable';
  }
  if (waiting !== null) return { status: 'updating', reason: waiting, rows: [] };
  if (missing !== null) return { status: 'unavailable', reason: missing, rows: [] };
  return { status: 'current', rows };
}
