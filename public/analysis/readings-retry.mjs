// "An ask ran while the readings were reported complete": the one helper for it (package M2-1, Nacharbeit 7d).
//
// A section that reads the words (a board, the compass, the gestures, the places of a figure) is answered "readings missing" or
// "readings pending" while the bridge loads the readings, and is asked again when the bridge reports them complete. The report can
// come while an ask of the section is still on its way (the heavy requests of the worker queue, so an ask can take longer than the
// loading): the section does not wait yet, so the report asks nothing, and the ask then ends waiting for readings that are there
// and nothing asks again. `createReadingsRetry` closes that gap for every section the same way:
//   - `track(name, run, options)` runs an ask and counts it as on its way;
//   - `overtake(name)` is called by the follow-up of the section when a report finds the section not waiting: the ask on its way
//     is marked as overtaken;
//   - when the last ask of a name ends overtaken and the section is waiting, it is asked once more, with `{retry: true}`.
// At most one more ask per report (the mark is taken before the retry runs; the retry itself is overtaken only by a new report); the
// newest ask is the only one that retries, so an older answer never overwrites a newer one (the sections keep their own token for
// that); nothing is retried after `dispose`, while the host is inactive, or when the section is off (`canRetry`); a retry that fails
// goes to `onError` and leaves the count right, so the next ask is not held back.

/** The reasons of an answer that waits for the readings of word forms, as the service says them. */
export const READINGS_REASONS = Object.freeze(['readings-pending', 'lemma-unavailable']);

/** Does the reason (as the service says it, or as a model keeps it: `reason.…`) say that the readings are missing? */
export const isReadingsReason = (reason) =>
  typeof reason === 'string' && READINGS_REASONS.includes(reason.startsWith('reason.') ? reason.slice(7) : reason);

/**
 * @param {{isActive?:()=>boolean, onError?:(error:unknown)=>void}} [options]
 *   isActive: false while nothing may be asked (another view is shown, the panel is closing)
 */
/**
 * Is the report of the bridge one that says the readings are complete? A progress report without forms waiting, or an idle bridge.
 * @param {{type:string, pending?:number, status?:string}} event
 */
export const isCompleteReport = (event) => (event.type === 'progress' ? !(event.pending > 0) : event.status === 'idle');

export function createReadingsRetry({ isActive = () => true, onError = () => {} } = {}) {
  const inFlight = new Map();
  const overtaken = new Set();
  let disposed = false;

  /**
   * @template T
   * @param {string} name the section (one count per name)
   * @param {(call:{retry:boolean})=>Promise<T>} run the ask
   * @param {{isWaiting:()=>boolean, canRetry?:()=>boolean}} options isWaiting: the answers of the section wait for the readings;
   *   canRetry: false while the section is off or closed
   * @returns {Promise<T>} the result of the ask that was called (not of a retry)
   */
  const track = (name, run, options, retry = false) => {
    inFlight.set(name, (inFlight.get(name) ?? 0) + 1);
    overtaken.delete(name);
    const finish = () => {
      inFlight.set(name, inFlight.get(name) - 1);
      if (inFlight.get(name) !== 0 || !overtaken.delete(name)) return;
      const { isWaiting, canRetry = () => true } = options;
      if (disposed || !isActive() || !canRetry() || !isWaiting()) return;
      track(name, run, options, true).catch(onError);
    };
    let result;
    try {
      result = Promise.resolve(run({ retry })); // started at once, as an ask without the helper
    } catch (error) {
      result = Promise.reject(error);
    }
    return result.finally(finish);
  };

  return {
    track,
    /** A report of the readings found the section not waiting: the ask that is on its way (if any) is asked again when it ends waiting. */
    overtake(name) {
      if (inFlight.get(name) > 0) overtaken.add(name);
    },
    /** No ask is on its way for the section (for tests and for a section that is closed). */
    idle: (name) => !(inFlight.get(name) > 0),
    /** Nothing is retried any more. */
    dispose() {
      disposed = true;
      overtaken.clear();
    },
  };
}
