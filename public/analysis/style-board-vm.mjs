// View model of the rhythm and style sections (package M2-K): which figures a board shows, how they are asked (once per
// register, through the dialog filter), and what a cell says. Pure: it asks the analysis and keeps the answers; it counts
// nothing itself and never shows a number for a figure that is not current (EX-G03). A figure that waits for the readings of
// word forms is shown as such, and the model says so (`waiting`) so that the panel asks again when the readings are there.

import { WORD_CLASS_IDS } from '../../language-engine/analysis/word-class.mjs';
import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { valueTextOf } from './overview-vm.mjs';
import { RequestSequence, isStatisticReply, replyStatus } from './query-support.mjs';

/** The two registers a figure is asked for; the dialog filter of the request carries them. */
export const REGISTERS = Object.freeze(['narration', 'speech']);

/** The boards by section id: groups of figures in display order. The section ids are also the keys of the section switches. */
export const BOARDS = Object.freeze({
  rhythm: Object.freeze([
    Object.freeze({ group: 'series', metricIds: Object.freeze(['rhythm.runs', 'rhythm.contrasts']) }),
    Object.freeze({
      group: 'paragraphs',
      metricIds: Object.freeze(['rhythm.paragraphMedian', 'rhythm.paragraphP90', 'rhythm.paragraphLongest']),
    }),
    Object.freeze({
      group: 'starts',
      metricIds: Object.freeze(WORD_CLASS_IDS.map((id) => `rhythm.starts.${id}`)),
    }),
  ]),
  style: Object.freeze([
    Object.freeze({
      group: 'indicators',
      metricIds: Object.freeze(['style.passive', 'style.functionVerb', 'style.nominal', 'style.filler']),
    }),
  ]),
});
export const BOARD_NAMES = Object.freeze(Object.keys(BOARDS));
export const isBoard = (name) => Object.hasOwn(BOARDS, name);
export const boardMetricIds = (board) => BOARDS[board].flatMap((item) => item.metricIds);
/** Does a figure read the readings of word forms (the style indicators and the classes of the sentence beginnings)? */
export const metricNeedsReadings = (metricId) =>
  typeof metricId === 'string' && (metricId.startsWith('style.') || metricId.startsWith('rhythm.starts.'));

/** How a figure is shown: whole numbers, one decimal, a percentage with one decimal, or a rate (one decimal, per 1,000 words). */
function formatOf(metricId) {
  if (metricId === 'rhythm.paragraphMedian') return 'decimal';
  if (metricId.startsWith('rhythm.starts.')) return 'percent';
  if (metricId.startsWith('style.')) return 'rate';
  return 'count';
}

/** Reasons of a figure that has nothing to count here (a register without sentences): a dash, not a failure. */
const NO_DATA_REASONS = new Set(['no-sentences', 'no-paragraphs', 'no-words', 'empty-scope']);

/**
 * Text of one cell. A current or partial figure shows its number; every other state shows its own words.
 * @param {{status?:string, reason?:string, value?:number|null, metricId?:string}|undefined} result
 * @param {'de'|'en'} language
 */
export function cellTextOf(result, language) {
  if (!result) return analysisText('value.none', language);
  if ((result.status === 'current' || result.status === 'partial') && typeof result.value === 'number') {
    const format = formatOf(result.metricId ?? '');
    if (format === 'percent') return `${formatNumber(result.value * 100, language, 1)} %`;
    if (format === 'decimal' || format === 'rate') return formatNumber(result.value, language, 1);
    return formatNumber(result.value, language);
  }
  if (result.status === 'updating')
    return analysisText(result.reason === 'readings-pending' ? 'value.reading' : 'value.updating', language);
  if (result.status === 'unavailable') {
    if (result.reason === 'lemma-unavailable') return analysisText('value.readingsOff', language);
    if (NO_DATA_REASONS.has(result.reason)) return analysisText('value.none', language);
  }
  return valueTextOf(result, language);
}

/** Does a figure wait for the readings of word forms (they are being read, or no bridge is ready yet)? */
const isWaiting = (result) =>
  (result?.status === 'updating' && result.reason === 'readings-pending') ||
  (result?.status === 'unavailable' && result.reason === 'lemma-unavailable');

/** Keeps a reply as a statistic; anything else (a status of the service) becomes an unavailable figure. */
function normalizeResult(metricId, reply) {
  if (isStatisticReply(reply)) return reply;
  const { status, reason } = replyStatus(reply);
  return { metricId, status: status === 'current' ? 'unavailable' : status, reason, value: null };
}

export class StyleBoardViewModel {
  #analysis;
  #board;
  #switchOn;
  #sequence = new RequestSequence();
  #listeners = new Set();
  #state = Object.freeze({ phase: 'idle', results: Object.freeze({}), waiting: false, scope: null });

  /**
   * @param {object} deps
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} deps.analysis the analysis client
   * @param {keyof typeof BOARDS} deps.board
   * @param {()=>boolean} [deps.switchOn] the main switch and the switch of this section; off: nothing is asked
   */
  constructor({ analysis, board, switchOn = () => true }) {
    if (!isBoard(board)) throw new TypeError(`Unknown board: ${board}`);
    this.#analysis = analysis;
    this.#board = board;
    this.#switchOn = switchOn;
  }

  get board() {
    return this.#board;
  }

  /** @returns {{phase:'idle'|'off'|'loading'|'ready', results:Record<string, Record<string, any>>, waiting:boolean, scope:object|null}} */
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

  /** The section is switched on (the main switch and its own). */
  get isOn() {
    return this.#switchOn() === true;
  }

  /**
   * Asks every figure of the board for both registers. Off: nothing is asked and the answers of an earlier run are dropped. A newer
   * call makes an older answer disappear.
   * @param {{scope?:object, filters?:object}} [input]
   */
  async refresh({ scope = { kind: 'project' }, filters = {} } = {}) {
    const token = this.#sequence.begin();
    if (!this.isOn) {
      this.#set({ phase: 'off', results: Object.freeze({}), waiting: false, refreshing: false, scope });
      return this.#state;
    }
    this.#set({ phase: this.#state.phase === 'ready' ? 'ready' : 'loading', refreshing: true, scope });
    const ids = boardMetricIds(this.#board);
    const jobs = ids.flatMap((metricId) => REGISTERS.map((register) => ({ metricId, register })));
    const replies = await Promise.all(
      jobs.map(({ metricId, register }) =>
        this.#analysis
          .request('metric', { metricId, scope, filters: { ...filters, dialog: register }, params: {} })
          .catch(() => ({ status: 'unavailable', reason: 'lost' }))
      )
    );
    if (!this.#sequence.isCurrent(token)) return this.#state;
    const results = {};
    jobs.forEach(({ metricId, register }, k) => {
      results[metricId] ??= {};
      results[metricId][register] = normalizeResult(metricId, replies[k]);
    });
    this.#set({
      phase: 'ready',
      refreshing: false,
      results,
      waiting: jobs.some(({ metricId, register }) => isWaiting(results[metricId][register])),
    });
    return this.#state;
  }

  /** Drops every answer that is still on its way and the answers held (the panel closes or the project changes). */
  reset() {
    this.#sequence.cancel();
    this.#set({ phase: 'idle', results: Object.freeze({}), waiting: false, refreshing: false, scope: null });
  }

  /** Rows of one group for the view: the label and, per register, the text, status and number of places of the figure. */
  rowsOf(group, language) {
    const definition = BOARDS[this.#board].find((item) => item.group === group);
    if (!definition) return [];
    return definition.metricIds.map((metricId) => ({
      metricId,
      label: analysisText(`metric.${metricId}`, language),
      cells: REGISTERS.map((register) => {
        const result = this.#state.results[metricId]?.[register];
        const unclassified = Number.isFinite(result?.unclassifiedCount) ? result.unclassifiedCount : 0;
        return {
          register,
          text: cellTextOf(result, language),
          status: result?.status ?? 'idle',
          reason: result?.reason,
          places: Number.isFinite(result?.occurrences?.total) ? result.occurrences.total : 0,
          unclassified:
            unclassified > 0
              ? analysisText('board.unclassified', language, { count: formatNumber(unclassified, language) })
              : undefined,
        };
      }),
    }));
  }

  /** Which note the section shows below the heading: loading, reading the words, no readings, no verb forms, or none. */
  noteKey() {
    const { phase, results } = this.#state;
    if (phase === 'off' || !this.isOn) return 'board.off';
    if (phase === 'idle' || phase === 'loading') return 'board.loading';
    const all = Object.values(results).flatMap((byRegister) => Object.values(byRegister));
    if (all.some((result) => result.status === 'updating' && result.reason === 'readings-pending'))
      return 'board.reading';
    if (all.some((result) => result.reason === 'verb-forms-unavailable')) return 'board.noVerbForms';
    if (all.some((result) => result.reason === 'lemma-unavailable')) return 'board.noReadings';
    return undefined;
  }
}
