// State of one analysis session in the worker: the scenes (structure and index), the configuration and the limits.
// A session belongs to one epoch (architecture 7.1); a newer epoch replaces it and frees everything. The session is
// the only owner of indexes; results are computed from it and never keep a reference beyond a request.

import { stableHash } from './hash.mjs';
import { AnalysisContractError, LIMITS } from './contracts.mjs';
import { FUNCTION_WORDS_DE } from './function-words.mjs';
import { IndexCache } from './index-cache.mjs';
import { configRevisions } from './revision.mjs';
import { SceneIndexer } from './scene-indexer.mjs';
import { selectScenes, compareCodeUnits } from './aggregate.mjs';
import { InternerFullError, StringInterner } from './string-interner.mjs';
import { DEFAULT_SLICE_WORDS, SliceCancelled, macrotaskYield } from './slicing.mjs';

/** @typedef {'pending'|'indexing'|'waiting-parts'|'ready'|'budget-limited'|'corrupt'} SceneState */

const baseAck = (meta) => ({
  status: 'current',
  sceneId: meta.sceneId,
  contentHash: meta.contentHash,
  words: 0,
  sentences: 0,
  paragraphs: 0,
  reused: false,
  bytes: 0,
});

/** Upper estimate of the memory of a scene while it is built: the text plus the columns twice (22 bytes per word, one word per 6 characters). */
const peakBytesOf = (text) => text.length * 2 + Math.ceil(text.length / 6) * 44;

export class AnalysisSessionState {
  #metas = new Map();
  #rowsCache = null;
  #parts = new Map();
  #builds = new Map();
  #disposed = false;
  #indexer;
  #lemma;
  #sliceWords;
  #yieldFn;

  /**
   * @param {{epoch:number, owner:object, language:string, indexVersion:number, config:object, limits?:object,
   *          segmentation:object, lemma:object, yieldFn?:()=>Promise<void>}} init
   */
  constructor({
    epoch,
    owner,
    language,
    indexVersion,
    config,
    limits = {},
    segmentation,
    lemma,
    yieldFn = macrotaskYield,
  }) {
    this.epochNumber = epoch;
    this.owner = owner;
    this.languageCode = language;
    this.indexVersionNumber = indexVersion;
    this.interner = new StringInterner();
    this.cache = new IndexCache({ maxBytes: limits.cacheBytes, maxEntries: limits.cacheEntries });
    this.#indexer = new SceneIndexer({ segmentation, lemma, interner: this.interner, indexVersion });
    this.#lemma = lemma;
    this.#sliceWords = limits.sliceWords ?? DEFAULT_SLICE_WORDS;
    this.#yieldFn = yieldFn;
    this.setConfig(config);
  }

  get disposed() {
    return this.#disposed;
  }

  /** @returns {Record<string,string>} revisions per family before the change */
  setConfig(config) {
    const before = this.revisions;
    this.config = config;
    this.revisions = configRevisions(config);
    this.sources = { functionWords: FUNCTION_WORDS_DE, projectWords: new Set(config.projectWords) };
    return before;
  }

  lemmaAvailable() {
    return this.#lemma.available;
  }

  /** How far the readings of all forms are (`{done, total}`), or null when none waits or the provider does not say. */
  lemmaLoading() {
    return this.#lemma.loading?.() ?? null;
  }

  /** The word class bit that all readings of a form share (see `FormLemmaResolver.wordClassBit`); `undefined` while it is not there or the provider has none. */
  lemmaClassBit(surface, sentenceInitial) {
    return this.#lemma.wordClassBit?.(surface, sentenceInitial);
  }

  lemmaClassCandidateMask(surface, sentenceInitial) {
    return this.#lemma.wordClassCandidateMask?.(surface, sentenceInitial);
  }

  /** The provider could not keep or queue all readings (a form is missing for good): the readings are not complete. */
  lemmaOverflowed() {
    return this.#lemma.overflowed === true;
  }

  /** Scene rows in manuscript order (cached until the structure changes). */
  rows() {
    if (!this.#rowsCache) {
      this.#rowsCache = [...this.#metas.values()]
        .sort((a, b) => a.order - b.order || compareCodeUnits(a.sceneId, b.sceneId))
        .map(({ sceneId, chapterId, order, include, chapterInclude, pseudo, contentHash }) => ({
          sceneId,
          chapterId,
          order,
          include,
          chapterInclude,
          pseudo,
          contentHash,
        }));
    }
    return this.#rowsCache;
  }

  /** Scenes of a scope: rows plus the views of the indexed ones; the rest is counted as pending, limited or corrupt. */
  resolve(scope, filters) {
    const { rows, range } = selectScenes(this.rows(), scope, filters);
    const views = [];
    let pending = 0;
    let limited = 0;
    let corrupt = 0;
    for (const row of rows) {
      const meta = this.#metas.get(row.sceneId);
      if (meta.state === 'budget-limited') limited++;
      else if (meta.state === 'corrupt') corrupt++;
      else {
        const entry = this.cache.get(row.sceneId);
        if (!entry || entry.contentHash !== meta.contentHash || entry.indexVersion !== this.indexVersionNumber)
          pending++;
        else
          views.push({
            ...row,
            contentHash: entry.contentHash,
            index: entry.index,
            text: entry.text,
            range: range && range.sceneId === row.sceneId ? range : undefined,
          });
      }
    }
    return { rows, views, pending, limited, corrupt };
  }

  /** Counts for the status line. */
  summary() {
    const counts = { total: this.#metas.size, indexed: 0, pending: 0, limited: 0 };
    for (const meta of this.#metas.values()) {
      if (meta.state === 'ready') counts.indexed++;
      else if (meta.state === 'budget-limited' || meta.state === 'corrupt') counts.limited++;
      else counts.pending++;
    }
    return {
      scenes: counts,
      bytes: this.cache.bytes + this.interner.bytes,
      jobs: [...this.#builds.values()].map((b) => ({ kind: 'index', progress: b.progress })),
    };
  }

  #touchStructure() {
    this.#rowsCache = null;
  }

  /** Structure without text: order of the scenes, include flags. Scenes that are not listed are removed. */
  applyOrder(chapters) {
    const listed = new Set();
    let order = 0;
    for (const chapter of chapters) {
      chapter.sceneIds.forEach((sceneId, k) => {
        listed.add(sceneId);
        const meta = this.#metas.get(sceneId) ?? this.#stub(sceneId);
        Object.assign(meta, {
          chapterId: chapter.chapterId,
          order: order++,
          include: chapter.sceneIncludes ? chapter.sceneIncludes[k] : meta.include,
          chapterInclude: chapter.include,
        });
      });
    }
    for (const sceneId of [...this.#metas.keys()]) if (!listed.has(sceneId)) this.removeScene(sceneId);
    this.#touchStructure();
  }

  #stub(sceneId) {
    const meta = {
      sceneId,
      chapterId: '',
      order: 0,
      include: true,
      chapterInclude: true,
      pseudo: false,
      contentVersion: 0,
      contentHash: 'pending',
      state: 'pending',
      reason: undefined,
    };
    this.#metas.set(sceneId, meta);
    return meta;
  }

  removeScene(sceneId) {
    this.#builds.get(sceneId)?.cancel();
    this.#builds.delete(sceneId);
    this.#parts.delete(sceneId);
    this.cache.delete(sceneId);
    this.#touchStructure();
    return this.#metas.delete(sceneId);
  }

  /** Collects the parts of a large scene; returns the whole text when complete, else null. */
  #assemble(p) {
    if (!p.part) return p.text;
    const { index, count, text } = p.part;
    let entry = this.#parts.get(p.sceneId);
    if (
      !entry ||
      entry.contentHash !== p.contentHash ||
      entry.contentVersion !== p.contentVersion ||
      entry.count !== count ||
      index === 0
    ) {
      if (index !== 0) {
        this.#parts.delete(p.sceneId);
        throw new AnalysisContractError('part.index');
      }
      entry = { contentHash: p.contentHash, contentVersion: p.contentVersion, count, next: 0, chunks: [], units: 0 };
      this.#parts.set(p.sceneId, entry);
    }
    if (index !== entry.next) {
      this.#parts.delete(p.sceneId);
      throw new AnalysisContractError('part.index');
    }
    entry.chunks.push(text);
    entry.units += text.length;
    entry.next++;
    if (entry.units > LIMITS.sceneUnits) {
      this.#parts.delete(p.sceneId);
      return { tooLarge: true };
    }
    if (entry.next < count) return null;
    this.#parts.delete(p.sceneId);
    return entry.chunks.join('');
  }

  /**
   * Indexes a scene (or collects a part of it). Resolves when the index is stored or the scene is limited.
   * @returns {Promise<object>} the acknowledgement of `analysis:index-scene`
   */
  async indexScene(p) {
    const known = this.#metas.get(p.sceneId);
    // N8: per scene the younger version wins; a message with an older version than the one already known is dropped.
    if (known && p.contentVersion < known.contentVersion) {
      return {
        status: 'stale',
        reason: 'older-version',
        sceneId: p.sceneId,
        contentHash: known.contentHash,
        words: 0,
        sentences: 0,
        paragraphs: 0,
        reused: false,
        state: 'indexing',
        bytes: 0,
      };
    }
    const meta = known ?? this.#stub(p.sceneId);
    Object.assign(meta, {
      chapterId: p.chapterId,
      order: p.order,
      include: p.include,
      chapterInclude: p.chapterInclude,
      pseudo: p.pseudo,
    });
    const announce = () => {
      meta.contentVersion = p.contentVersion;
      meta.contentHash = p.contentHash;
      this.#touchStructure();
    };
    this.#touchStructure();
    if (p.part?.index === 0) announce();
    // H3: a series of parts that announces a scene beyond the limit is refused at its first part; the other parts are
    // acknowledged without being collected.
    if (
      p.part &&
      (p.part.count >= LIMITS.sceneParts ||
        (meta.state === 'budget-limited' && meta.reason === 'scene-too-large' && meta.contentHash === p.contentHash))
    ) {
      this.#parts.delete(p.sceneId);
      this.#markLimited(meta, p, 'scene-too-large');
      return { ...baseAck(meta), state: 'budget-limited', reason: 'scene-too-large' };
    }
    const ack = (state, extra = {}) => ({ ...baseAck(meta), state, ...extra });
    const text = this.#assemble(p);
    if (text === null) {
      meta.state = 'waiting-parts';
      return ack('waiting-parts');
    }
    if (typeof text === 'object' || text.length > LIMITS.sceneUnits) {
      this.#markLimited(meta, p, 'scene-too-large');
      return { ...ack('budget-limited'), reason: 'scene-too-large' };
    }
    // H1: a scene whose columns could not be held even at the byte limit is refused before anything is built.
    if (peakBytesOf(text) > (p.availableBytes ?? Infinity) || !this.cache.canHold(p.sceneId, peakBytesOf(text))) {
      this.#markLimited(meta, p, 'bytes');
      return { ...ack('budget-limited'), reason: 'bytes' };
    }
    const hash = stableHash(text);
    if (hash !== p.contentHash) throw new AnalysisContractError('contentHash');
    announce();
    meta.reason = undefined;

    const existing = this.cache.get(p.sceneId);
    if (
      existing &&
      existing.contentHash === hash &&
      existing.text.length === text.length &&
      existing.text === text &&
      existing.indexVersion === this.indexVersionNumber
    ) {
      meta.state = 'ready';
      return ack('indexed', {
        reused: true,
        words: existing.index.count,
        sentences: existing.index.sentenceStarts.length,
        paragraphs: existing.index.paragraphStarts.length,
        bytes: existing.bytes,
      });
    }
    this.#builds.get(p.sceneId)?.cancel();
    const build = {
      cancelled: false,
      progress: { done: 0, total: 1 },
      cancel() {
        this.cancelled = true;
      },
    };
    this.#builds.set(p.sceneId, build);
    meta.state = 'indexing';
    let index;
    try {
      index = await this.#indexer.build(p.sceneId, text, hash, {
        sliceWords: this.#sliceWords,
        yieldFn: this.#yieldFn,
        isCancelled: () => build.cancelled || this.#disposed,
        onSlice: ({ units }) => {
          build.progress = {
            done: build.progress.done + units,
            total: Math.max(build.progress.total, build.progress.done + units + 1),
          };
        },
      });
    } catch (error) {
      if (this.#builds.get(p.sceneId) === build) this.#builds.delete(p.sceneId);
      if (error instanceof SliceCancelled)
        return { ...ack('indexing'), status: 'stale', reason: this.#disposed ? 'epoch' : 'superseded' };
      if (error instanceof InternerFullError) {
        this.#markLimited(meta, p, 'forms');
        return { ...ack('budget-limited'), reason: 'forms' };
      }
      throw error;
    }
    if (this.#builds.get(p.sceneId) === build) this.#builds.delete(p.sceneId);
    if (build.cancelled || this.#disposed || this.#metas.get(p.sceneId) !== meta || meta.contentHash !== hash)
      return { ...ack('indexing'), status: 'stale', reason: 'superseded' };
    if (index.status === 'corrupt') {
      meta.state = 'corrupt';
      this.cache.delete(p.sceneId);
      return { ...ack('budget-limited'), status: 'corrupt', reason: 'corrupt-index' };
    }
    const bytes = SceneIndexer.bytesOf(index, text);
    const stored = this.cache.set({
      sceneId: p.sceneId,
      contentHash: hash,
      indexVersion: this.indexVersionNumber,
      index,
      text,
      bytes,
    });
    if (!stored.stored) {
      this.#markLimited(meta, p, stored.reason);
      return { ...ack('budget-limited'), reason: stored.reason };
    }
    meta.state = 'ready';
    return ack('indexed', {
      words: index.count,
      sentences: index.sentenceStarts.length,
      paragraphs: index.paragraphStarts.length,
      bytes,
    });
  }

  #markLimited(meta, p, reason) {
    meta.state = 'budget-limited';
    meta.reason = reason;
    meta.contentHash = p.contentHash;
    this.#touchStructure();
    this.cache.delete(p.sceneId);
  }

  dispose() {
    this.#disposed = true;
    for (const build of this.#builds.values()) build.cancel();
    this.#builds.clear();
    this.#parts.clear();
    this.#metas.clear();
    this.#rowsCache = null;
    this.cache.clear();
    this.interner.clear();
  }
}
