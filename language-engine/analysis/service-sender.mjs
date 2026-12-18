// Sending of one message to the analysis lane for the service (split out of service.mjs, behaviour unchanged): one send
// with the current epoch that never throws, and a send that waits on `busy`, stops on `closed` and `invalid`, and starts a
// rebuild on a loss (decision N1, architecture 7.3). The service keeps the state; the sender asks it through functions.

import { classifyRejection } from './service-support.mjs';

export class LaneSender {
  #port;
  #slots;
  #inflight;
  #epoch;
  #runId;
  #options;
  #sleep;
  #hooks;

  /**
   * @param {object} deps
   * @param {{send:(type:string, payload:object)=>Promise<any>}} deps.port
   * @param {import('./service-support.mjs').JobSlots} deps.slots bound on the own jobs open at the same time
   * @param {Set<Promise<any>>} deps.inflight the jobs in flight (the service waits for them in `whenIdle`)
   * @param {()=>number} deps.epoch @param {()=>number} deps.runId
   * @param {{busyRetryMs:number, busyMaxTries:number}} deps.options
   * @param {(ms:number)=>Promise<void>} deps.sleep
   * @param {{onLost:()=>void, onClosed:()=>void, onInvalid:()=>void}} deps.hooks reactions of the service to a loss, a closed rim, an invalid message
   */
  constructor({ port, slots, inflight, epoch, runId, options, sleep, hooks }) {
    this.#port = port;
    this.#slots = slots;
    this.#inflight = inflight;
    this.#epoch = epoch;
    this.#runId = runId;
    this.#options = options;
    this.#sleep = sleep;
    this.#hooks = hooks;
  }

  /** One send with the current epoch. Never throws: the result tells what happened. */
  async dispatch(type, payload) {
    const epoch = this.#epoch();
    await this.#slots.acquire();
    try {
      if (epoch !== this.#epoch()) return { ok: false, kind: 'stale' };
      const job = this.#port.send(type, { epoch, ...payload });
      this.#inflight.add(job);
      try {
        const value = await job;
        return epoch === this.#epoch() ? { ok: true, value, epoch } : { ok: false, kind: 'stale' };
      } finally {
        this.#inflight.delete(job);
      }
    } catch (error) {
      return epoch === this.#epoch()
        ? { ok: false, kind: classifyRejection(error), error }
        : { ok: false, kind: 'stale' };
    } finally {
      this.#slots.release();
    }
  }

  /** A send that waits on `busy`, stops on `closed` and `invalid`, and starts a rebuild on a loss. */
  async send(type, payload) {
    const runId = this.#runId();
    for (let attempt = 0; attempt < this.#options.busyMaxTries; attempt++) {
      const result = await this.dispatch(type, payload);
      if (result.ok && result.value?.status === 'unavailable' && result.value?.reason === 'session-unknown') {
        this.#hooks.onLost();
        return { ok: false, kind: 'lost' };
      }
      if (result.ok || result.kind === 'stale') return result;
      if (result.kind === 'busy') {
        await this.#sleep(this.#options.busyRetryMs * Math.min(attempt + 1, 8));
        if (runId !== this.#runId()) return { ok: false, kind: 'stale' };
        continue;
      }
      if (result.kind === 'closed') this.#hooks.onClosed();
      else if (result.kind === 'invalid') this.#hooks.onInvalid();
      else this.#hooks.onLost();
      return result;
    }
    return { ok: false, kind: 'busy' };
  }
}
