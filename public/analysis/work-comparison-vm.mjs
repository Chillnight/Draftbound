import { editionById, EDITIONS, exactKey } from './work-comparison-data.mjs';

const EMPTY = Object.freeze({ status: 'idle' });
const metricScope = Object.freeze({ scope: { kind: 'project' }, filters: { manuscriptOnly: true } });

/** The book and its word/rhythm details share one session. At most one visible metric is in flight. */
export class WorkComparisonModel {
  #client;
  #active;
  #listeners = new Set();
  #pending;
  #retry;
  #textChanged = false;
  #polls = 0;
  #section = '';
  #details = { words: false, rhythm: false };
  primary = EDITIONS[0].id;
  secondary = '';
  word = 'licht';
  profile = EMPTY;
  exact = EMPTY;

  constructor(client, active) {
    this.#client = client;
    this.#active = active;
  }

  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify() { for (const listener of this.#listeners) listener(); }

  choose(slot, id) {
    if (!['primary', 'secondary'].includes(slot) || !(editionById(id) || (slot === 'secondary' && !id))) return;
    if (slot === 'secondary' && id === this.primary) return;
    if (slot === 'primary' && id === this.secondary) this.secondary = this.primary;
    this[slot] = id;
    this.#notify();
  }

  setWord(value) {
    const key = exactKey(value);
    if (this.word === key) return;
    this.word = key;
    this.#polls = 0;
    this.exact = EMPTY;
    if (this.#pending?.field === 'exact') this.#cancel();
    this.#notify();
    this.refresh();
  }

  showDetail(section, open) {
    if (this.#details[section] === open) return;
    this.#details[section] = open;
    this.showSection(this.#section);
  }

  showSection(section) {
    if (section !== this.#section) this.#polls = 0;
    this.#section = section;
    if (this.#pending && this.#pending.field !== this.#visibleField()) this.#cancel();
    this.refresh();
  }

  #visibleField() {
    if (this.#section === 'workComparison' || (this.#section === 'rhythm' && this.#details.rhythm)) return 'profile';
    if (this.#section === 'words' && this.#details.words && this.word) return 'exact';
    return null;
  }

  #cancel() {
    clearTimeout(this.#retry);
    if (!this.#pending) return;
    this.#pending.controller.abort();
    this[this.#pending.field] = EMPTY;
    this.#pending = null;
  }

  invalidate(status = 'stale') {
    this.#cancel();
    this.#textChanged = true;
    this.#polls = 0;
    this.profile = this.exact = { status };
    this.#notify();
  }

  refresh() {
    const field = this.#visibleField();
    if (!field || !this.#active() || this.#client.status.state !== 'current' || this.#pending ||
        this[field].status === 'current') return;
    const controller = new AbortController();
    const epoch = this.#client.status.epoch;
    const key = this.word;
    this.#pending = { field, controller };
    this[field] = { status: 'updating' };
    this.#notify();
    const payload = field === 'exact' ? { metricId: 'exactWordFrequency', params: { key } } : { metricId: 'wholeBookProfile' };
    const ready = this.#textChanged ? this.#client.whenIdle?.() : null;
    return Promise.resolve(ready).then(() => {
      if (controller.signal.aborted || !this.#active() || this.#client.status.state !== 'current') return { status: 'stale' };
      this.#textChanged = false;
      return this.#client.request('metric', { ...metricScope, ...payload }, { signal: controller.signal, maxPolls: 0 });
    })
      .catch(() => ({ status: 'unavailable' }))
      .then((reply) => {
        if (controller.signal.aborted || this.#pending?.controller !== controller) return;
        this.#pending = null;
        if (!this.#active() || this.#client.status.epoch !== epoch || this.#client.status.state !== 'current' ||
            (reply?.epoch !== undefined && reply.epoch !== epoch)) {
          this[field] = { status: 'stale' };
        } else if (reply?.status === 'current' && (field === 'exact' ? reply.key !== key : !reply.profile)) {
          this[field] = { status: 'unavailable' };
        } else {
          if (reply?.status === 'updating') this.#polls += 1;
          this[field] = reply?.status === 'updating' && this.#polls >= 240 ? { status: 'unavailable', reason: 'busy' } : reply ?? { status: 'unavailable' };
        }
        this.#notify();
        if (this[field].status === 'updating' && this.#active() && field === this.#visibleField()) {
          clearTimeout(this.#retry);
          this.#retry = setTimeout(() => this.refresh(), 500);
        }
      });
  }

  dispose() {
    this.#cancel();
    this.#listeners.clear();
  }
}
