// When the analysis runs (architecture 2.1): the main switch, the open panel and the project decide. With the switch off
// the lifecycle never calls `open`, so nothing is indexed and no worker job is created (Feature aus, N-01). The
// analysis client is the only thing it talks to; it has no DOM and no timers of its own.

/**
 * @typedef {Object} LifecycleClient the part of the analysis client the lifecycle uses
 * @property {(options?:object)=>Promise<any>} open @property {()=>void} close @property {()=>Promise<any>} configure
 * @property {(source:string, sceneId?:string)=>void} changed @property {()=>void} projectReplaced
 * @property {()=>void} projectClosed
 */

export class PanelLifecycle {
  #client;
  #readEnabled;
  #onError;
  #open = false;
  #started = false;
  #deferred = false;

  /**
   * @param {object} deps
   * @param {LifecycleClient} deps.client
   * @param {()=>boolean} deps.readEnabled reads the main switch of the current project (may throw for an invalid field)
   * @param {(error:unknown)=>void} [deps.onError]
   */
  constructor({ client, readEnabled, onError = () => {} }) {
    this.#client = client;
    this.#readEnabled = readEnabled;
    this.#onError = onError;
  }

  get isOpen() {
    return this.#open;
  }

  /** True only while the client holds a session (an index may exist). */
  get isStarted() {
    return this.#started;
  }

  #enabled() {
    try {
      return this.#readEnabled() === true;
    } catch (error) {
      this.#onError(error);
      return false;
    }
  }

  async #start() {
    this.#started = true;
    try {
      await this.#client.open();
    } catch (error) {
      this.#onError(error);
    }
  }

  #release() {
    if (!this.#started) return;
    this.#started = false;
    this.#client.close();
  }

  /** The panel was opened. With the switch off nothing is started. */
  async openPanel() {
    this.#open = true;
    this.#deferred = false;
    if (!this.#enabled()) return 'off';
    await this.#start();
    return 'started';
  }

  /** The panel was closed: the session and its memory are released at once. */
  closePanel() {
    this.#open = false;
    this.#deferred = false;
    this.#release();
  }

  /** The main switch changed in the project field. */
  async switchChanged() {
    if (!this.#enabled()) {
      this.#release();
      return 'off';
    }
    if (!this.#open) return 'idle';
    await this.#start();
    return 'started';
  }

  /** A change of the text. Ignored while nothing is started, which is always the case with the switch off. */
  changed(source, sceneId) {
    if (this.#started) this.#client.changed(source, sceneId);
  }

  /**
   * Another project was loaded: the old session is released; an open panel starts again for the new project.
   * With `startNow: false` (another view than the manuscript view is shown, H7) the start is held back: the result is
   * 'deferred' and `resume()` starts it.
   * @param {{startNow?:boolean}} [options]
   */
  async projectReplaced({ startNow = true } = {}) {
    this.#started = false;
    this.#deferred = false;
    this.#client.projectReplaced();
    if (this.#open && this.#enabled()) {
      if (!startNow) {
        this.#deferred = true;
        return 'deferred';
      }
      await this.#start();
      return 'started';
    }
    return 'idle';
  }

  /** Starts what `projectReplaced({ startNow: false })` held back. */
  async resume() {
    if (!this.#deferred) return 'idle';
    this.#deferred = false;
    if (!this.#open || !this.#enabled()) return 'idle';
    await this.#start();
    return 'started';
  }

  /** The project was closed (library): everything is released and the panel closes. */
  projectClosed() {
    this.#open = false;
    this.#deferred = false;
    this.#started = false;
    this.#client.projectClosed();
  }
}
