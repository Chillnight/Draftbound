// The cluster engine (package M1b-A, architecture 4.3): runs the cluster strategies over the scene views of a scope and
// applies the review decisions centrally. A strategy has two parts:
//   collect(ctx)                  all places that may belong to a cluster, grouped by key (slices of a fixed number of words)
//   evaluate(key, hits, ctx)      the cluster of a key from the places that are left after the decisions, or null
//   refine(records)  (optional)   removes records that another record makes redundant (word groups inside longer ones)
// The engine hides places by decision between the two parts, so a strategy never sees a decision. The result lists the
// clusters in a fixed order and, apart from them, the clusters a decision removed ("excepted"), so that the author can
// see and undo what was allowed. Pure of the clock and of the host: same views and same decisions, same clusters.

import { createWordSelectors } from '../aggregate.mjs';
import { runSliced, DEFAULT_SLICE_WORDS, macrotaskYield } from '../slicing.mjs';
import { ALL_CLUSTER_KINDS, byPlace, CLUSTER_AREAS, CLUSTER_KINDS, clusterKeyOf } from './cluster-kinds.mjs';
import { DecisionMatcher } from './decision-matcher.mjs';
import { createGrouping } from './grouping.mjs';
import { dialogTagStrategy } from './strategies/dialog-tag.mjs';
import { favoriteStrategy } from './strategies/favorite.mjs';
import { gestureStrategy } from './strategies/gesture.mjs';
import { immediateStrategy } from './strategies/immediate.mjs';
import { phraseStrategy } from './strategies/phrase.mjs';
import { sentenceStartStrategy } from './strategies/sentence-start.mjs';
import { windowStrategy } from './strategies/proximity.mjs';
import { ViewWalk } from './walk.mjs';
import { WordClasses } from './word-classes.mjs';

/**
 * @typedef {Object} ClusterStrategy
 * @property {import('./cluster-kinds.mjs').ClusterKind} kind
 * @property {string} definitionVersion
 * @property {import('../contracts.mjs').ConfidenceKind} confidenceKind
 * @property {(ctx:RunContext)=>{ok:boolean, reason?:string}} [applicable]
 * @property {(ctx:RunContext)=>Promise<Map<string, import('./cluster-kinds.mjs').Hit[]>>} collect
 * @property {(key:string, hits:import('./cluster-kinds.mjs').Hit[], ctx:RunContext)=>import('./cluster-kinds.mjs').EvaluatedCluster|null} evaluate
 * @property {(records:{key:string, members:object[]}[])=>{key:string, members:object[]}[]} [refine]
 */

/**
 * What a strategy may use during a run.
 * @typedef {Object} RunContext
 * @property {object[]} views @property {import('../string-interner.mjs').StringInterner} interner
 * @property {WordClasses} words @property {ReturnType<typeof createGrouping>} grouping
 * @property {{windowWords:number, minCount:number, minLength:number, minNgram:number, maxNgram:number}} settings
 * @property {object} filters @property {string} scopeKind @property {string} language
 * @property {number} minLength  the larger of the minimum length of the settings and of the filters
 * @property {(view:object, i:number)=>boolean} inScope
 * @property {{count:number, chapterOf:Int32Array, words:number[]}} chapters
 * @property {()=>ViewWalk} newWalk @property {(step:(budget:number)=>object)=>Promise<any>} sliced
 * @property {{ready:boolean, reason?:string, label:(lemmaId:number)=>(string|undefined), port:object|null}|undefined} readings  the
 *   readings of the words, for a strategy that needs the base forms (gestures); `ready`: all of them are there, else `reason`
 */

export function createDefaultStrategies() {
  return [
    immediateStrategy,
    windowStrategy,
    sentenceStartStrategy,
    phraseStrategy,
    dialogTagStrategy,
    favoriteStrategy,
    gestureStrategy,
  ];
}

/** Chapters of the views in manuscript order: index per view and the words of the scope per chapter. */
function chaptersOf(views, inScope) {
  const index = new Map();
  const chapterOf = new Int32Array(views.length);
  const words = [];
  views.forEach((view, v) => {
    if (!index.has(view.chapterId)) {
      index.set(view.chapterId, index.size);
      words.push(0);
    }
    const c = index.get(view.chapterId);
    chapterOf[v] = c;
    for (let i = 0; i < view.index.count; i++) if (inScope(view, i)) words[c]++;
  });
  return { count: index.size, chapterOf, words };
}

/**
 * @typedef {Object} ClusterRecord
 * @property {import('./cluster-kinds.mjs').ClusterKind} kind @property {string} key @property {string} clusterKey
 * @property {import('./cluster-kinds.mjs').Hit[]} members @property {number} scenes
 * @property {number} [density] @property {number} [windowWords] @property {object} [detail] @property {string} [findingKind]
 * @property {number} hidden  places hidden by decisions
 * @property {boolean} pinned @property {import('../contracts.mjs').ReviewDecision} [decision]  the decision that removed an excepted cluster
 * @property {string} definitionVersion @property {import('../contracts.mjs').ConfidenceKind} confidenceKind
 */

export class ClusterEngine {
  #strategies;

  /** @param {{strategies?:ClusterStrategy[]}} [options] */
  constructor({ strategies = createDefaultStrategies() } = {}) {
    this.#strategies = [...strategies].sort(
      (a, b) => ALL_CLUSTER_KINDS.indexOf(a.kind) - ALL_CLUSTER_KINDS.indexOf(b.kind)
    );
  }

  get kinds() {
    return this.#strategies.map((strategy) => strategy.kind);
  }

  /** The definition versions of the strategies, for the revision of a result and for diagnostics. */
  definitions() {
    return Object.fromEntries(this.#strategies.map((strategy) => [strategy.kind, strategy.definitionVersion]));
  }

  /**
   * @param {{views:object[], interner:import('../string-interner.mjs').StringInterner,
   *          sources:{functionWords:Set<string>, projectWords:Set<string>},
   *          settings:object, filters?:object, scopeKind?:string, language?:string,
   *          decisions?:object[], pins?:{key:string, kind:string}[], kinds?:string[],
   *          lemmaLabel?:(id:number)=>string|undefined, readings?:object, isCancelled?:()=>boolean, yieldFn?:()=>Promise<void>,
   *          sliceWords?:number, onProgress?:(done:number, total:number)=>void}} input
   * @returns {Promise<{clusters:ClusterRecord[], excepted:ClusterRecord[], skipped:{kind:string, reason:string}[],
   *                    decisionStates:Map<string,string>, definitions:Record<string,string>}>}
   */
  async compute({
    views,
    interner,
    sources,
    settings,
    filters = {},
    scopeKind = 'project',
    language = 'de-DE',
    decisions = [],
    pins = [],
    kinds = CLUSTER_KINDS,
    lemmaLabel,
    readings,
    isCancelled = () => false,
    yieldFn = macrotaskYield,
    sliceWords = DEFAULT_SLICE_WORDS,
    onProgress,
  }) {
    const { inScope } = createWordSelectors({ dialog: filters.dialog }, null);
    const totalWords = views.reduce((sum, view) => sum + view.index.count, 0);
    let done = 0;
    const control = { budget: sliceWords, isCancelled, yieldFn };
    const ctx = {
      views,
      interner,
      words: new WordClasses(interner, sources),
      grouping: createGrouping(interner, lemmaLabel),
      readings,
      settings,
      filters,
      scopeKind,
      language,
      minLength: Math.max(settings.minLength ?? 1, filters.minLength ?? 1),
      inScope,
      chapters: chaptersOf(views, inScope),
      newWalk: () => new ViewWalk(views),
      sliced: (step) =>
        runSliced(step, {
          ...control,
          onSlice: (result) => {
            done += result.units ?? 0;
            onProgress?.(done, totalWords);
          },
        }),
    };
    const matcher = new DecisionMatcher(decisions, { scopeKind });
    matcher.prepare(views);
    const pinned = new Set(pins.map((pin) => pin.key));
    const clusters = [];
    const excepted = [];
    const skipped = [];
    for (const strategy of this.#strategies) {
      if (!kinds.includes(strategy.kind)) continue;
      const gate = strategy.applicable?.(ctx) ?? { ok: true };
      if (!gate.ok) {
        skipped.push({ kind: strategy.kind, reason: gate.reason });
        continue;
      }
      const candidates = await strategy.collect(ctx);
      const touched = new Set();
      const make = (key, hits, target) => {
        const evaluated = strategy.evaluate(key, hits, ctx);
        if (!evaluated || evaluated.members.length === 0) return null;
        evaluated.members.sort(byPlace);
        return {
          kind: strategy.kind,
          key,
          clusterKey: clusterKeyOf(strategy.kind, key, scopeKind),
          members: evaluated.members,
          scenes: new Set(evaluated.members.map((hit) => hit.v)).size,
          density: evaluated.density,
          windowWords: evaluated.windowWords,
          detail: evaluated.detail,
          findingKind: strategy.findingKind,
          hidden: target?.hidden ?? 0,
          pinned: Boolean(target?.pin) || (!CLUSTER_AREAS.includes(strategy.kind) && pinned.has(key)),
          definitionVersion: strategy.definitionVersion,
          confidenceKind: strategy.confidenceKind,
        };
      };
      const active = [];
      for (const [key, hits] of candidates) {
        const target = matcher.targetFor(strategy.kind, key);
        let kept = hits;
        if (target?.whole) {
          target.hideAll(hits.length);
          kept = [];
        } else if (target && (target.scenes.size > 0 || target.positions.size > 0)) {
          kept = hits.filter((hit) => !target.decisionFor(views[hit.v], hit));
        }
        if (target && (kept.length !== hits.length || target.whole)) touched.add(key);
        if (kept.length === 0) continue;
        const record = make(key, kept, target);
        if (record) active.push(record);
      }
      clusters.push(...(strategy.refine ? this.#refined(strategy, active) : active));
      // Excepted: clusters that would exist without the decisions of the author.
      const seen = new Set(active.map((record) => record.key));
      for (const key of [...touched].sort()) {
        if (seen.has(key)) continue;
        const target = matcher.targetFor(strategy.kind, key);
        const record = make(key, candidates.get(key), null);
        if (!record) continue;
        record.decision =
          target?.whole ?? [...(target?.scenes.values() ?? []), ...(target?.positions.values() ?? [])][0];
        record.hidden = record.members.length;
        excepted.push(record);
      }
    }
    return { clusters, excepted, skipped, decisionStates: matcher.states(), definitions: this.definitions() };
  }

  #refined(strategy, records) {
    const kept = new Set(strategy.refine(records.map(({ key, members }) => ({ key, members }))).map((r) => r.key));
    return records.filter((record) => kept.has(record.key));
  }
}
