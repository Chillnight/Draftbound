// The rhythm figures as metric strategies (package M2-K, definition `rhythm-2`, descriptive statistics): series of sentences of
// one length band, contrasts, paragraph lengths and the class of the first word of a sentence. Every figure is asked once per
// register through the dialog filter of the request ('narration' or 'speech'); the sentences are told apart by their register
// (`style/sentence-table.mjs`). The places of a figure are the word ranges the collector found; the number is their count.

import { createClassOfWord, describeHistogram, round3 } from '../aggregate.mjs';
import { WORD_CLASS_IDS } from '../word-class.mjs';
import { RHYTHM_DEFINITION_VERSION } from '../style/definitions.mjs';
import { collectContrasts, collectParagraphs, collectRuns, collectStarts } from '../style/rhythm.mjs';
import { PlacedMetric, noData } from './placed-metric.mjs';

const dialogOf = (ctx) => ctx.filters.dialog ?? 'all';
/** Unknown sentences are reported for a register filter, where they are in neither register; for 'all' they are part of the figure. */
const unknownOf = (ctx, unknown) => (dialogOf(ctx) === 'all' ? 0 : unknown);

const runsMetric = () =>
  new PlacedMetric({
    id: 'rhythm.runs',
    definitionVersion: RHYTHM_DEFINITION_VERSION,
    unit: 'series',
    collect: (ctx) => collectRuns(ctx.views, dialogOf(ctx)),
    outcome: (found, ctx) =>
      found.considered === 0
        ? noData('no-sentences')
        : {
            value: found.spans.length,
            numerator: found.inSeries,
            denominator: found.considered,
            sampleSize: found.considered,
            unclassifiedCount: unknownOf(ctx, found.unknown),
            occurrences: { total: found.spans.length },
          },
  });

const contrastsMetric = () =>
  new PlacedMetric({
    id: 'rhythm.contrasts',
    definitionVersion: RHYTHM_DEFINITION_VERSION,
    unit: 'contrasts',
    collect: (ctx) => collectContrasts(ctx.views, dialogOf(ctx)),
    outcome: (found, ctx) =>
      found.considered === 0
        ? noData('no-sentences')
        : {
            value: found.spans.length,
            denominator: found.considered,
            sampleSize: found.considered,
            unclassifiedCount: unknownOf(ctx, found.unknown),
            occurrences: { total: found.spans.length },
          },
  });

const PARAGRAPH_STATS = Object.freeze({
  paragraphMedian: (described) => described.median,
  paragraphP90: (described) => described.p90,
  paragraphLongest: (described) => described.longest,
});

const paragraphMetric = (name) =>
  new PlacedMetric({
    id: `rhythm.${name}`,
    definitionVersion: RHYTHM_DEFINITION_VERSION,
    unit: 'words per paragraph',
    collect: (ctx) => collectParagraphs(ctx.views, dialogOf(ctx)),
    outcome: (found, ctx) => {
      const described = describeHistogram(found.histogram);
      if (!described) return noData('no-paragraphs');
      const outcome = {
        value: PARAGRAPH_STATS[name](described),
        sampleSize: found.count,
        unclassifiedCount: unknownOf(ctx, found.unknown),
      };
      if (name === 'paragraphLongest') outcome.occurrences = { total: 1 };
      return outcome;
    },
    // Only the longest paragraph has a place (the median and the 90th percentile are no place of the text).
    spansOf: (found) => (name === 'paragraphLongest' && found.longest ? [found.longest] : []),
  });

const startsMetric = (classId) =>
  new PlacedMetric({
    id: `rhythm.starts.${classId}`,
    definitionVersion: RHYTHM_DEFINITION_VERSION,
    unit: 'share of sentences',
    needs: ['lemma'],
    collect: (ctx) => {
      const classOfWord = createClassOfWord(
        ctx.readings.classBit,
        () => ctx.readings.noteMissing(),
        ctx.readings.candidateClassMask,
      );
      return collectStarts(ctx.views, dialogOf(ctx), classOfWord);
    },
    outcome: (found, ctx) => {
      if (found.considered === 0) return noData('no-sentences');
      const count = found.spans[classId].length;
      return {
        value: round3(count / found.considered),
        numerator: count,
        denominator: found.considered,
        sampleSize: found.considered,
        unclassifiedCount: unknownOf(ctx, found.unknown),
        occurrences: { total: count },
      };
    },
    spansOf: (found) => found.spans[classId],
  });

export const createRhythmMetrics = () => [
  runsMetric(),
  contrastsMetric(),
  ...Object.keys(PARAGRAPH_STATS).map(paragraphMetric),
  ...WORD_CLASS_IDS.map(startsMetric),
];
