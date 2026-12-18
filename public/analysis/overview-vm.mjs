// Overview of the panel: the counts of the scope, the sentence lengths, the dialogue share, the distribution per chapter
// and the writing progress from the existing statistics. Pure view model: it asks the analysis for figures and keeps
// the answers; it never counts words itself and never shows a number for a figure that is not current (EX-G03).

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { RequestSequence, isStatisticReply, replyStatus } from './query-support.mjs';

/** Metrics per group, in display order. */
export const OVERVIEW_GROUPS = Object.freeze([
  {
    group: 'counts',
    metricIds: [
      'overview.words',
      'overview.characters',
      'overview.charactersNoSpaces',
      'overview.sentences',
      'overview.paragraphs',
      'overview.scenes',
      'overview.chapters',
    ],
  },
  {
    group: 'sentences',
    metricIds: [
      'sentences.lengthMedian',
      'sentences.lengthP90',
      'sentences.lengthMean',
      'sentences.lengthDeviation',
      'sentences.longest',
    ],
  },
  { group: 'speech', metricIds: ['speech.share'] },
]);

/** How a figure is shown: whole numbers, one decimal, or a percentage with one decimal. */
const FORMATS = Object.freeze({
  'sentences.lengthMedian': 'decimal',
  'sentences.lengthMean': 'decimal',
  'sentences.lengthDeviation': 'decimal',
  'speech.share': 'percent',
});

/** @returns {string[]} all overview metric ids */
export const overviewMetricIds = () => OVERVIEW_GROUPS.flatMap((item) => item.metricIds);

/**
 * Text of one figure. Only a current or partial figure shows its number; every other status shows its own word.
 * @param {{status?:string, value?:number|null, metricId?:string}|undefined} result
 * @param {'de'|'en'} language
 */
export function valueTextOf(result, language) {
  if (!result) return analysisText('value.none', language);
  if ((result.status === 'current' || result.status === 'partial') && typeof result.value === 'number') {
    const format = FORMATS[result.metricId] ?? 'count';
    if (format === 'percent') return `${formatNumber(result.value * 100, language, 1)} %`;
    if (format === 'decimal') return formatNumber(result.value, language, 1);
    return formatNumber(result.value, language);
  }
  if (result.reason === 'empty-scope') return analysisText('value.emptyScope', language);
  switch (result.status) {
    case 'updating':
      return analysisText('value.updating', language);
    case 'stale':
      return analysisText('value.stale', language);
    case 'budget-limited':
      return analysisText('value.budgetLimited', language);
    case 'corrupt':
      return analysisText('value.corrupt', language);
    case 'unsupported':
      return analysisText('value.unsupported', language);
    case 'unavailable':
      return analysisText('value.unavailable', language);
    default:
      return analysisText('value.none', language);
  }
}

/**
 * Distribution per chapter: the words of each chapter from the per-scene values, as shares of the total.
 * A scene that is not in the list is not counted anywhere (it is outside the scope).
 * @param {{sceneId:string, value:number}[]|undefined} perScene
 * @param {{chapterId:string, title:string, sceneIds:string[]}[]} chapters
 * @returns {{chapterId:string, title:string, words:number, share:number}[]}
 */
export function chapterBarsOf(perScene = [], chapters = []) {
  const valueBy = new Map((perScene ?? []).map((item) => [item.sceneId, item.value]));
  const rows = chapters.map((chapter) => ({
    chapterId: chapter.chapterId,
    title: chapter.title,
    words: chapter.sceneIds.reduce((sum, sceneId) => sum + (valueBy.get(sceneId) ?? 0), 0),
    share: 0,
  }));
  const total = rows.reduce((sum, row) => sum + row.words, 0);
  return rows.map((row) => ({ ...row, share: total > 0 ? Math.round((row.words * 1000) / total) / 10 : 0 }));
}

export class OverviewViewModel {
  #analysis;
  #sequence = new RequestSequence();
  #listeners = new Set();
  #state = Object.freeze({
    phase: 'idle',
    results: Object.freeze({}),
    chapterBars: Object.freeze([]),
    progress: null,
    scope: null,
  });

  /** @param {{request:(kind:string, payload:object)=>Promise<any>}} deps the analysis client */
  constructor({ analysis }) {
    this.#analysis = analysis;
  }

  /** @returns {{phase:'idle'|'loading'|'ready'|'stale', results:Record<string, any>, chapterBars:object[], progress:object|null, scope:object|null}} */
  get state() {
    return this.#state;
  }

  /** @param {(state:object)=>void} listener @returns {()=>void} */
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(patch) {
    this.#state = Object.freeze({ ...this.#state, ...patch });
    for (const listener of this.#listeners) listener(this.#state);
  }

  /** Drops numbers from the previous text while keeping the section marked for refresh when it is opened again. */
  markStale() {
    if (this.#state.phase === 'idle' || this.#state.phase === 'stale') return this.#state;
    this.#sequence.cancel();
    const results = Object.fromEntries(
      overviewMetricIds().map((metricId) => [metricId, { metricId, status: 'stale', reason: 'changed', value: null }])
    );
    this.#set({ phase: 'stale', results, chapterBars: Object.freeze([]) });
    return this.#state;
  }

  /**
   * Asks the analysis for every overview figure of the scope. A newer call makes an older answer disappear.
   * @param {{scope?:object, filters?:object, chapters?:object[], progress?:object|null}} input
   */
  async refresh({ scope = { kind: 'project' }, filters = {}, chapters = [], progress = null } = {}) {
    const token = this.#sequence.begin();
    this.#set({ phase: 'loading', scope, progress });
    const metricIds = overviewMetricIds();
    const replies = await Promise.all(
      metricIds.map((metricId) => this.#analysis.request('metric', { metricId, scope, filters, params: {} }))
    );
    if (!this.#sequence.isCurrent(token)) return this.#state;
    const results = Object.fromEntries(
      metricIds.map((metricId, index) => [metricId, normalizeResult(metricId, replies[index])])
    );
    this.#set({
      phase: 'ready',
      results,
      chapterBars: chapterBarsOf(results['overview.words']?.perScene, chapters),
    });
    return this.#state;
  }

  /** Rows of one group for the view: label key, text and status of each figure. */
  rowsOf(group, language) {
    const definition = OVERVIEW_GROUPS.find((item) => item.group === group);
    if (!definition) return [];
    return definition.metricIds.map((metricId) => {
      const result = this.#state.results[metricId];
      return {
        metricId,
        label: analysisText(`metric.${metricId}`, language),
        value: valueTextOf(result, language),
        status: result?.status ?? 'idle',
        reason: result?.reason,
        unclassified: unclassifiedTextOf(result, language),
      };
    });
  }

  /** Writing progress from the existing statistics (passed in by the host, never counted here). */
  progressRows(language) {
    const progress = this.#state.progress;
    if (!progress) return [];
    const rows = [];
    if (Number.isFinite(progress.today))
      rows.push(analysisText('overview.progressToday', language, { words: formatNumber(progress.today, language) }));
    if (Number.isFinite(progress.goal))
      rows.push(analysisText('overview.progressGoal', language, { goal: formatNumber(progress.goal, language) }));
    return rows;
  }
}

/** Keeps a reply as a statistic; anything else (a status of the service) becomes an unavailable figure. */
function normalizeResult(metricId, reply) {
  if (isStatisticReply(reply)) return reply;
  const { status, reason } = replyStatus(reply);
  return { metricId, status: status === 'current' ? 'unavailable' : status, reason, value: null };
}

function unclassifiedTextOf(result, language) {
  if (!result || !Number.isFinite(result.unclassifiedCount) || result.unclassifiedCount <= 0) return undefined;
  return analysisText('value.unclassified', language, { count: formatNumber(result.unclassifiedCount, language) });
}
