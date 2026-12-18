// The distribution of the speech over the figures in the dialogue section (package M3-4, R-06): the rows under the list of the tab "Dialoge".
// The analysis answers the scenes of the whole project in one chain of `analysis:speakers` (every answer names the next scene); the result is
// held here until the author asks again. Nothing is asked on its own: "Berechnen" starts the chain. A change of a text, a figure, a pronoun or
// an assignment marks the held result as outdated and asks nothing. The view shows the project, one chapter or one scene of the result; the
// word filter "Sprecher" takes the ranges of a figure from the whole result. Only the stages "sure" and "author" are used, never a guess.
// No timer and no clock: the answers of an older chain are dropped, and a result is taken only for the text it was computed from.
//
// Participant contract (the dialogue section calls it through `dialogs-wiring.mjs`): `markChanged` after a refresh, `release` when the switch is off.

import { captureAnchor } from '../../language-engine/analysis/anchors.mjs';
import { stableHash } from '../../language-engine/analysis/hash.mjs';
import {
  figureRangesOf,
  figuresWithSpeech,
  fundstellenOf,
  speakerDistribution,
} from '../../language-engine/analysis/speakers/distribution.mjs';
import { SPEAKER_RANGE_LIMIT } from '../../language-engine/analysis/speakers/speaker-filter.mjs';
import { characterEntriesOf, payloadCharactersOf } from './dialogs-world.mjs';

/** The question of the chain: the same message as the dialogue section asks, for the whole project. */
export const DISTRIBUTION_REQUEST = 'speakers';
/** The scope of the whole project; the scopes of a chapter and a scene are `chapter:<id>` and `scene:<id>`. */
export const PROJECT_SCOPE = 'project';
/** Answers of one chain at most. A chain that needs more is unavailable, it is never shown as complete. */
export const CHAIN_LIMIT = 1000;

const hashOf = (text) => stableHash(text);
/** The digest of the figures as a chain sends them: a figure, an alias or a form that changes the speakers of the tags changes it. */
const charactersDigestOf = (project) => stableHash(payloadCharactersOf(project));

/** Ordered identities and chapter membership affect both the counts and the order of places. */
const sameStructure = (a, b) => a.length === b.length &&
  a.every((choice, index) => choice.key === b[index].key && choice.chapterId === b[index].chapterId);

/** Like the figure phases, use the directory for chapter membership. The worker
 * supplies text-checked spans and may still hold the order before a move. */
function orderedScenesOf(answers, choices) {
  const scenes = new Map();
  let expected = 0;
  for (const choice of choices) {
    if (choice.kind !== 'scene') continue;
    expected += 1;
    const scene = answers.get(choice.key.slice(6));
    if (scene) scenes.set(scene.sceneId, { ...scene, chapterId: choice.chapterId });
  }
  return { scenes, expected };
}

/** The part of a scope key: `['project', '']`, `['chapter', id]` or `['scene', id]`. */
function splitScope(key) {
  const cut = key.indexOf(':');
  return cut < 0 ? [key, ''] : [key.slice(0, cut), key.slice(cut + 1)];
}

export class DialogsDistributionViewModel {
  #analysis;
  #store;
  #directory;
  #project;
  #switchOn;
  #navigator;
  #onError;
  #listeners = new Set();
  #unsubscribeStore = null;
  #disposed = false;
  /**
   * The result of the last chain: `scenes` (scene id to the answer, in manuscript order), `texts` (the text each scene was computed from),
   * `structure` (ordered scope choices at the start of the chain), `pending` and `stale` (scenes without a result or changed meanwhile),
   * `outdated` (a text, figure, pronoun or assignment changed since). Null before the first chain and after a release.
   */
  #held = null;
  /** Counts the chains: an answer of an older chain is never taken. */
  #generation = 0;
  /** Counts the held results (a number for each new result: what a result of the phases keeps instead of the held object). */
  #results = 0;
  #seq = 0;
  #scope = PROJECT_SCOPE;
  #shownChoices = [];
  #version = 0;
  #state = Object.freeze({
    version: 0,
    phase: 'off',
    reason: null,
    scope: PROJECT_SCOPE,
    held: false,
    outdated: false,
    incomplete: false,
    pending: 0,
    stale: 0,
    scenes: 0,
    rows: Object.freeze([]),
    excluded: Object.freeze({ contributions: 0, words: 0 }),
    speechWords: 0,
    unclassifiedWords: 0,
    totalWords: 0,
  });

  /**
   * @param {object} options
   * @param {{request:(kind:string, payload:object)=>Promise<any>}} options.analysis the analysis client
   * @param {{subscribe:Function, value:()=>{pronouns:object, assignments:object[]}, isLocked:boolean}} options.store the speakers of the project
   * @param {{chapters:{chapterId:string, title?:string, sceneIds:string[]}[], scene:Function, textOf:(id:string)=>string|null}} options.directory
   * @param {()=>object|undefined} options.project the project the section belongs to (its figures)
   * @param {()=>boolean} options.switchOn true when the main switch and the switch of the section are on
   * @param {{navigator?:{jump:Function}}} [options.bridge] the editor navigator (a place is moved to through it)
   * @param {(error:unknown)=>void} [options.onError]
   */
  constructor({ analysis, store, directory, project, switchOn, navigator, onError = () => {} }) {
    this.#analysis = analysis;
    this.#store = store;
    this.#directory = directory;
    this.#project = project;
    this.#switchOn = switchOn;
    this.#navigator = navigator;
    this.#onError = onError;
    this.#unsubscribeStore = store.subscribe(() => this.#fieldChanged());
  }

  /** The state of the view (a snapshot, replaced on every change). */
  get state() {
    return this.#state;
  }

  /** @param {(state: object) => void} listener @returns {() => void} stops the listener */
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Asks the analysis for the whole project, in one chain of pages. The result replaces the held one only when the chain is complete for
   * the current generation; an older chain stops silently.
   * @returns {Promise<void>} settles when the chain has ended (or was overtaken)
   */
  async calculate() {
    if (this.#disposed) return undefined;
    if (!this.#switchOn()) return this.#release('off');
    if (this.#store.isLocked) return this.#release('locked');
    const generation = ++this.#generation;
    this.#render('loading');
    const directory = this.#directory();
    const structure = this.scopeChoices();
    // The inputs of the chain (assignments, pronouns, figures) are read once and sent with every page; at its end they are compared with the
    // inputs as they are then, so that a change on the way makes the result outdated.
    const field = this.#store.value();
    const characters = payloadCharactersOf(this.#project());
    const inputs = stableHash([field.pronouns, field.assignments, characters]);
    const answers = new Map();
    const texts = new Map();
    let pending = 0;
    let stale = 0;
    let from;
    try {
      for (let round = 0; ; round++) {
        if (round >= CHAIN_LIMIT) throw new Error('chain-limit');
        const payload = {
          scope: { kind: 'project' },
          seq: ++this.#seq,
          characters,
          pronouns: field.pronouns,
          assignments: field.assignments,
          ...(from === undefined ? {} : { from }),
        };
        const answer = await this.#analysis.request(DISTRIBUTION_REQUEST, payload);
        if (generation !== this.#generation || this.#disposed) return undefined;
        if (answer?.status !== 'current') {
          this.#fail(String(answer?.reason ?? answer?.status ?? 'unknown'));
          return undefined;
        }
        for (const scene of answer.scenes) {
          const text = directory.textOf(scene.sceneId);
          if (text === null || hashOf(text) !== scene.contentHash) {
            stale += 1;
          } else {
            answers.set(scene.sceneId, scene);
            texts.set(scene.sceneId, text);
          }
        }
        pending += answer.pending?.length ?? 0;
        if (answer.next === null || answer.next === undefined) break;
        from = answer.next;
      }
    } catch (error) {
      if (generation !== this.#generation || this.#disposed) return undefined;
      this.#onError(error);
      this.#fail('error');
      return undefined;
    }
    if (generation !== this.#generation || this.#disposed) return undefined;
    // An input that changed while the chain ran makes its result outdated: it is not shown as current; the author calculates again.
    const now = this.#store.value();
    const current = this.#directory();
    const { scenes, expected } = orderedScenesOf(answers, structure);
    const changed = stableHash([now.pronouns, now.assignments, payloadCharactersOf(this.#project())]) !== inputs ||
      scenes.size !== answers.size || scenes.size + pending + stale !== expected ||
      [...texts].some(([id, text]) => current.textOf(id) !== text);
    this.#held = {
      id: ++this.#results,
      scenes,
      texts,
      structure,
      pending,
      stale,
      outdated: changed,
      charactersDigest: stableHash(characters),
    };
    this.#render('ready');
    return undefined;
  }

  /**
   * The scope of the view: the project, a chapter or a scene of the held result.
   * @param {string} key `project`, `chapter:<id>` or `scene:<id>`; an unknown key changes nothing
   */
  selectScope(key) {
    if (this.#disposed || !this.scopeChoices().some((choice) => choice.key === key)) return;
    this.#scope = key;
    this.#render(this.#state.phase);
  }

  /** The scopes to choose from: the project, then every chapter with its scenes. */
  scopeChoices() {
    const directory = this.#directory();
    const choices = [{ key: PROJECT_SCOPE, kind: 'project', title: '', chapterId: null }];
    for (const chapter of directory.chapters) {
      choices.push({
        key: `chapter:${chapter.chapterId}`,
        kind: 'chapter',
        title: chapter.title ?? '',
        chapterId: chapter.chapterId,
      });
      for (const sceneId of chapter.sceneIds) {
        choices.push({
          key: `scene:${sceneId}`,
          kind: 'scene',
          title: directory.scene(sceneId)?.title || sceneId,
          chapterId: chapter.chapterId,
        });
      }
    }
    return choices;
  }

  /**
   * The places of a row in the scope of the view: its spans in manuscript order.
   * @param {string} rowKey a key of a row of the state
   * @returns {{sceneId:string, chapterId:string, start:number, end:number, words:number}[]}
   */
  placesOf(rowKey) {
    this.markChanged();
    return this.#held === null || this.#held.outdated ? [] : fundstellenOf(this.#scopedScenes(), rowKey);
  }

  /**
   * Moves the editor to a place (its offsets are checked against the text now, by the anchor of the place).
   * @returns {{state:string, opened:boolean}|null} null when the scene has no text any more
   */
  jump(place) {
    this.markChanged();
    if (!this.#held || this.#held.outdated) return null;
    const text = this.#directory().textOf(place.sceneId);
    if (text === null || this.#navigator === undefined) return null;
    return this.#navigator.jump(captureAnchor(text, place.sceneId, place.start, place.end));
  }

  /**
   * The figures the filter "Sprecher" of the word list can offer: those with a sure or author span in the held result.
   * @returns {{worldId:string, title:string}[]|null} null while the section is off or no result is held
   */
  figureChoices() {
    this.markChanged();
    if (this.#held === null || !this.#switchOn()) return null;
    const titles = new Map(characterEntriesOf(this.#project()).map((entry) => [entry.id, entry.title]));
    return figuresWithSpeech([...this.#held.scenes.values()]).map((worldId) => ({
      worldId,
      title: titles.get(worldId) ?? worldId,
    }));
  }

  /**
   * The ranges of one figure for the filter, taken from the whole held result. Null while the result is outdated, incomplete, missing,
   * or while the figure has more ranges than the worker accepts: the word list then asks for nothing.
   * @param {string} worldId
   * @returns {[string, number, number, 'sure'|'author'][]|null}
   */
  rangesOf(worldId) {
    // A text or a figure may have changed without anyone telling the model (the word list asks on its own): the held result is checked first.
    this.markChanged();
    const held = this.#held;
    if (held === null || held.outdated || held.pending > 0 || held.stale > 0 || !this.#switchOn()) return null;
    const ranges = figureRangesOf([...held.scenes.values()], worldId);
    return ranges.length <= SPEAKER_RANGE_LIMIT ? ranges : null;
  }

  /**
   * The held result for the voices (package M3-5): the answers of the scenes, a token that is another object after every new result, and
   * its `id`, a count that is another number for every new result (M3-G: results of the phases keep the number, never the object).
   * `usable` is false while the result is outdated or incomplete. Null while no result is held or the section is off.
   * @returns {{token:object, id:number, usable:boolean, scenes:object[]}|null}
   */
  heldScenes() {
    this.markChanged();
    const held = this.#held;
    if (held === null || !this.#switchOn()) return null;
    return {
      token: held,
      id: held.id,
      usable: !held.outdated && held.pending === 0 && held.stale === 0,
      scenes: [...held.scenes.values()],
    };
  }

  /** The section was switched off or the panel was released: the held result and the listeners are dropped. */
  release() {
    this.#release('off');
  }

  /** Participant contract: the section ends for good (the session is gone). */
  reset() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#generation += 1;
    this.#held = null;
    this.#unsubscribeStore?.();
    this.#unsubscribeStore = null;
    this.#listeners.clear();
  }

  /**
   * A text, a figure, a pronoun or an assignment may have changed: the held result is outdated when a scene text differs from the text it
   * was computed from, or when the scenes of the project differ. Nothing is asked.
   */
  markChanged() {
    const held = this.#held;
    if (this.#disposed) return;
    const choices = this.scopeChoices();
    const labelsChanged = !sameStructure(this.#shownChoices, choices) ||
      choices.some((choice, index) => choice.title !== this.#shownChoices[index].title);
    if (held === null || held.outdated) {
      if (labelsChanged) this.#render(this.#state.phase);
      return;
    }
    const directory = this.#directory();
    const changed =
      !sameStructure(held.structure, choices) ||
      [...held.texts].some(([id, text]) => directory.textOf(id) !== text) ||
      charactersDigestOf(this.#project()) !== held.charactersDigest;
    if (changed) held.outdated = true;
    if (changed || labelsChanged) this.#render(this.#state.phase);
  }

  // --- the work -----------------------------------------------------------------------------------------------------

  /** The field of the project changed: every held result is outdated (assignments and pronouns are inputs of the chain). */
  #fieldChanged() {
    if (this.#disposed || this.#held === null || this.#held.outdated) return;
    this.#held.outdated = true;
    this.#render(this.#state.phase);
  }

  #release(phase) {
    this.#generation += 1;
    this.#held = null;
    this.#render(phase);
  }

  #fail(reason) {
    this.#render('unavailable', reason);
  }

  /** The scenes of the scope of the view, in manuscript order (the chain answers them in that order). */
  #scopedScenes() {
    const all = [...this.#held.scenes.values()];
    const [kind, id] = splitScope(this.#scope);
    if (kind === 'project') return all;
    return kind === 'chapter'
      ? all.filter((scene) => scene.chapterId === id)
      : all.filter((scene) => scene.sceneId === id);
  }

  /** Builds the rows of the view from the held result and the scope, and emits the state. */
  #render(phase, reason = null) {
    const held = this.#held;
    this.#shownChoices = this.scopeChoices();
    if (!this.#shownChoices.some((choice) => choice.key === this.#scope)) this.#scope = PROJECT_SCOPE;
    // Check before notifying any listener, including when a move overtook a multi-page calculation.
    if (held && !sameStructure(held.structure, this.#shownChoices)) held.outdated = true;
    const scope = this.#scope;
    if (held === null) {
      this.#emit({
        phase,
        reason,
        scope,
        held: false,
        outdated: false,
        incomplete: false,
        pending: 0,
        stale: 0,
        scenes: 0,
        rows: Object.freeze([]),
        excluded: Object.freeze({ contributions: 0, words: 0 }),
        speechWords: 0,
        unclassifiedWords: 0,
        totalWords: 0,
      });
      return;
    }
    const scenes = this.#scopedScenes();
    const distribution = speakerDistribution(scenes);
    this.#emit({
      phase,
      reason,
      scope,
      held: true,
      outdated: held.outdated,
      incomplete: held.pending > 0 || held.stale > 0,
      pending: held.pending,
      stale: held.stale,
      scenes: scenes.length,
      rows: distribution.rows,
      excluded: distribution.excluded,
      speechWords: distribution.speechWords,
      unclassifiedWords: distribution.unclassifiedWords,
      totalWords: distribution.totalWords,
    });
  }

  #emit(patch) {
    this.#version += 1;
    this.#state = Object.freeze({ ...this.#state, ...patch, version: this.#version });
    for (const listener of [...this.#listeners]) {
      try {
        listener(this.#state);
      } catch (error) {
        this.#onError(error);
      }
    }
  }
}
