// Marks the places of the chosen cluster or figure in the editor (package M2-M, EX-UI06). The marking is a CSS Custom Highlight with a name
// of its own: it adds no node to the editor, writes nothing into the project and never touches the selection, the caret, the comment
// anchors, undo or the export. It is off until the author switches it on, shows at most MAX_MARKS places, and only places of scenes the
// editor shows right now.
//
// Two levels keep a mark honest. A build takes the places of the chosen source, lets the occurrence navigator check each place against the
// current text of its scene (`check`), and keeps only the places that are `current` and whose range reads exactly the text of the place.
// After that the marks follow the editing through their live ranges: a mark stays while its range still reads what it read, and goes as soon
// as it does not. A place is never moved or searched again (like the navigator, no re-anchoring); a new answer of the analysis builds again.
//
// The work is planned, not done, inside the mutation callback: a validation of the live ranges in the next frame, a build after a pause
// (debounced) and in slices of SLICE_MS, so that no keystroke starts a rebuild. The class knows nothing of the panel; everything it needs
// comes in as a function (see marks-wiring.mjs), which keeps it testable without a DOM.

/** Name of the highlight; it is the only entry of `CSS.highlights` this module ever sets or deletes. */
export const MARK_NAME = 'draftbound-analysis-mark';
/** Below the default (0) of every other highlight, so Orthos, the search and the review navigation win where they overlap. */
export const MARK_PRIORITY = -1;
/** The most places marked at once (the page size of the places list). */
export const MAX_MARKS = 200;
/** The most scenes a single build resolves ranges in. */
export const MAX_SCENES = 20;
/** The most places a build looks at. */
export const MAX_SCAN = 2000;
/** Longest stretch of one slice of a build, in milliseconds. */
export const SLICE_MS = 8;
/** Pause after the last structural change of the editor before the marks are built again. */
export const REBUILD_DELAY_MS = 150;

/**
 * @typedef {Object} MarkSource the places of the chosen source
 * @property {ReadonlyArray<object>} items places with `sceneId`, `start`, `end` (UTF-16 offsets in the scene)
 * @property {number} total how many places the source has in all
 * @property {number} selected index of the selected place, -1 for none
 */

/**
 * @typedef {Object} PendingSource the answer for the chosen source is on its way (the places list asks again): not "no source"
 * @property {true} pending
 * @property {boolean} keep true: the marks that stand stay (the same source is asked again); false: another source was chosen, the old
 *   marks go and nothing is said until the answer is there
 */

/**
 * @typedef {Object} MarkState
 * @property {'off'|'unsupported'|'no-source'|'pending'|'failed'|'marked'} phase
 * @property {number} marked places marked now
 * @property {number} total places of the chosen source
 * @property {number} limit
 */

const sameState = (a, b) => a.phase === b.phase && a.marked === b.marked && a.total === b.total;

/**
 * The text a range reads, as the scene text has it: `editorMapping` and `readBlocks` read a no-break space of the editor as a space (the
 * only character they change besides the caret placeholders), `Range.toString()` returns the real character.
 */
const readsAs = (text) => text.replaceAll(' ', ' ');

/** A mark is valid while its range is whole, in the document and reads what it read when it was made. */
function stillReads(entry) {
  const { range } = entry;
  if (!range || range.collapsed) return false;
  if (range.startContainer?.isConnected === false || range.endContainer?.isConnected === false) return false;
  return readsAs(range.toString()) === entry.expected;
}

export class TextMarks {
  #highlights;
  #HighlightClass;
  #source;
  #check;
  #scene;
  #observe;
  #schedule;
  #now;
  #onState;
  #enabled = false;
  #suspended = false;
  #disposed = false;
  /** place -> {range, sceneId, expected}: the marks that stand now. */
  #live = new Map();
  #published = false;
  #disconnect = null;
  #frame = null;
  #timer = null;
  #flags = { validate: false, rebuild: false };
  #epoch = 0;
  #state = Object.freeze({ phase: 'off', marked: 0, total: 0, limit: MAX_MARKS });

  /**
   * @param {object} deps
   * @param {Map<string, unknown>|undefined} deps.highlights `CSS.highlights`; without it nothing can be marked
   * @param {Function|undefined} deps.HighlightClass the `Highlight` class
   * @param {()=>MarkSource|PendingSource|null} deps.source the places of the chosen source, a pending marker while they are asked again, or
   *   null when there is no source to show
   * @param {(place:object)=>string} deps.check state of a place against the current text (`current` is the only one marked)
   * @param {(sceneId:string)=>{text:string, range:(start:number, end:number)=>Range|null}|null} deps.scene the text of the scene and its ranges, or
   *   null when the editor does not show the scene
   * @param {(callback:(records?:Array<{type:string}>)=>void)=>()=>void} deps.observe starts observing the editor; returns the stop function
   * @param {(task:()=>void, delay?:number)=>()=>void} deps.schedule runs the task in the next frame (no delay) or after `delay` ms; returns a cancel function
   * @param {()=>number} [deps.now]
   * @param {(state:MarkState)=>void} [deps.onState]
   */
  constructor({ highlights, HighlightClass, source, check, scene, observe, schedule, now, onState }) {
    this.#highlights = highlights;
    this.#HighlightClass = HighlightClass;
    this.#source = source;
    this.#check = check;
    this.#scene = scene;
    this.#observe = observe;
    this.#schedule = schedule;
    this.#now = now ?? (() => globalThis.performance?.now?.() ?? Date.now());
    this.#onState = onState ?? (() => {});
    if (!this.supported) this.#state = Object.freeze({ ...this.#state, phase: 'unsupported' });
  }

  get supported() {
    return Boolean(this.#highlights && typeof this.#HighlightClass === 'function');
  }

  /** @returns {MarkState} */
  get state() {
    return this.#state;
  }

  /** Whether the author has switched the marking on (also while the view is hidden). */
  get enabled() {
    return this.#enabled;
  }

  /** Number of marks that stand (the places whose range still reads its text). */
  get liveCount() {
    return this.#live.size;
  }

  /** Switches the marking on or off. Off removes the own entry and stops observing the editor. */
  setEnabled(on) {
    if (this.#disposed || !this.supported) return;
    this.#enabled = on === true;
    if (!this.#enabled) {
      this.#stop();
      this.#set({ phase: 'off', marked: 0, total: 0 });
      return;
    }
    if (!this.#suspended) this.#start();
  }

  /** The manuscript view is hidden: no observer, no mark, no work (H7). `resume` takes it up again. */
  suspend() {
    if (this.#disposed || this.#suspended) return;
    this.#suspended = true;
    if (this.#enabled) this.#stop();
  }

  resume() {
    if (this.#disposed || !this.#suspended) return;
    this.#suspended = false;
    if (this.#enabled) this.#start();
  }

  /** The source changed (another list, a new answer, another selection, another section): build again in the next frame. */
  update() {
    if (!this.#enabled || this.#suspended || this.#disposed) return;
    this.#plan({ rebuild: true }, 0);
  }

  /** Removes the own entry, stops observing and ends all work; the object does nothing afterwards. */
  dispose() {
    if (this.#disposed) return;
    this.#stop();
    this.#disposed = true;
    this.#enabled = false;
  }

  #start() {
    this.#disconnect ??= this.#observe((records) => this.#onMutation(records));
    this.#plan({ rebuild: true }, 0);
  }

  /** Stops observing and planned work, drops every mark and deletes the own highlight (and only that one). */
  #stop() {
    this.#epoch += 1;
    this.#disconnect?.();
    this.#disconnect = null;
    this.#cancel();
    this.#live.clear();
    this.#publish();
  }

  #cancel() {
    this.#frame?.();
    this.#timer?.();
    this.#frame = null;
    this.#timer = null;
    this.#flags = { validate: false, rebuild: false };
  }

  /**
   * One call per batch of mutations: it only plans. Text changes ask for a validation of the live ranges in the next frame; a change of
   * the structure of the editor (nodes added or removed) asks for a build after a pause, which a further change pushes back.
   */
  #onMutation(records) {
    if (!this.#enabled || this.#suspended) return;
    const structural = !Array.isArray(records) || records.some((record) => record.type === 'childList');
    this.#plan({ validate: true }, 0);
    if (structural) this.#plan({ rebuild: true }, REBUILD_DELAY_MS);
  }

  #plan(flags, delay) {
    if (delay > 0) {
      // A late build is planned, not flagged: the flag is set when the pause has passed, so no frame builds early.
      this.#timer?.();
      this.#timer = this.#schedule(() => {
        this.#timer = null;
        this.#plan(flags, 0);
      }, delay);
      return;
    }
    if (flags.validate) this.#flags.validate = true;
    if (flags.rebuild) {
      this.#flags.rebuild = true;
      // An immediate build includes the validation and replaces a planned late one.
      this.#timer?.();
      this.#timer = null;
    }
    this.#frame ??= this.#schedule(() => {
      this.#frame = null;
      this.#tick();
    }, 0);
  }

  #tick() {
    if (!this.#enabled || this.#suspended || this.#disposed) return;
    const { rebuild, validate } = this.#flags;
    this.#flags = { validate: false, rebuild: false };
    if (rebuild) this.#build();
    else if (validate) this.#validate();
  }

  #validate() {
    try {
      let removed = 0;
      for (const [place, entry] of this.#live) {
        if (stillReads(entry)) continue;
        this.#live.delete(place);
        removed += 1;
      }
      if (removed > 0) this.#publish();
    } catch {
      this.#fail();
    }
  }

  /** An error while reading the editor never reaches the page: the own entry goes, the state says so, the next change tries again. */
  #fail() {
    this.#epoch += 1;
    this.#live.clear();
    this.#publish();
    this.#set({ phase: 'failed', marked: 0, total: 0 });
  }

  /** Starts a build; a build already running is dropped (its epoch is out of date). */
  #build() {
    let source;
    try {
      source = this.#source();
    } catch {
      this.#fail();
      return;
    }
    if (source?.pending) {
      // The places are asked again: a mark stays while its range reads its text; another source drops the old marks without a word.
      if (source.keep === true) {
        this.#validate();
        return;
      }
      this.#epoch += 1;
      this.#live.clear();
      this.#publish();
      this.#set({ phase: 'pending', marked: 0, total: 0 });
      return;
    }
    const epoch = ++this.#epoch;
    if (!source || source.items.length === 0) {
      this.#live.clear();
      this.#publish();
      this.#set({ phase: 'no-source', marked: 0, total: 0 });
      return;
    }
    const first = source.items[source.selected];
    const order = (first ? [first, ...source.items.filter((place) => place !== first)] : [...source.items]).slice(
      0,
      MAX_SCAN
    );
    this.#slice({ epoch, source, order, index: 0, keep: new Map(), mappings: new Map() });
  }

  /** Works through the places for at most SLICE_MS; the rest continues in the next frame, unless a newer build replaced this one. */
  #slice(job) {
    if (job.epoch !== this.#epoch || this.#disposed) return;
    const started = this.#now();
    while (job.index < job.order.length && job.keep.size < MAX_MARKS) {
      const place = job.order[job.index++];
      let entry;
      try {
        entry = this.#entryFor(place, job);
      } catch {
        this.#fail();
        return;
      }
      if (entry) job.keep.set(place, entry);
      if (job.index < job.order.length && this.#now() - started > SLICE_MS) {
        this.#schedule(() => this.#slice(job), 0);
        return;
      }
    }
    this.#live = job.keep;
    this.#publish();
    this.#set({ phase: 'marked', marked: this.#live.size, total: Math.max(job.source.total, job.source.items.length) });
  }

  /** The mark of a place: the one that stands and still reads its text, or a new one when the place is current and its scene is shown. */
  #entryFor(place, job) {
    const standing = this.#live.get(place);
    if (standing && stillReads(standing)) return standing;
    if (this.#check(place) !== 'current') return null;
    let mapping = job.mappings.get(place.sceneId);
    if (mapping === undefined) {
      if (job.mappings.size >= MAX_SCENES) return null;
      mapping = this.#scene(place.sceneId) ?? null;
      job.mappings.set(place.sceneId, mapping);
    }
    if (!mapping) return null;
    const expected = mapping.text.slice(place.start, place.end);
    const range = expected ? mapping.range(place.start, place.end) : null;
    if (!range || readsAs(range.toString()) !== expected) return null;
    return { range, sceneId: place.sceneId, expected };
  }

  /** Writes the live ranges into the own highlight; no range deletes the own entry. Nothing else of `CSS.highlights` is touched. */
  #publish() {
    if (!this.supported) return;
    if (this.#live.size === 0) {
      if (this.#published) this.#highlights.delete(MARK_NAME);
      this.#published = false;
    } else {
      const highlight = new this.#HighlightClass(...[...this.#live.values()].map((entry) => entry.range));
      highlight.priority = MARK_PRIORITY;
      this.#highlights.set(MARK_NAME, highlight);
      this.#published = true;
    }
    if (this.#state.phase === 'marked') this.#set({ marked: this.#live.size });
  }

  #set(patch) {
    const next = Object.freeze({ ...this.#state, ...patch });
    if (sameState(next, this.#state)) return;
    this.#state = next;
    this.#onState(next);
  }
}
