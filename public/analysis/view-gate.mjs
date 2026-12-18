// The panel sits in the manuscript view. While another view is shown (the manuscript view is hidden) the panel stays open
// and keeps its index, but it starts no new job (decision H7). The gate reads the state from the view itself, so the app
// needs no further hook; `onActivate` is called when the manuscript view becomes visible again.

const HOST = '#manuscript-view';

/**
 * @param {Document} doc
 * @param {{onActivate?:()=>void, hostSelector?:string}} [options]
 */
export function createViewGate(doc, { onActivate = () => {}, hostSelector = HOST } = {}) {
  let observer = null;
  let was = true;
  const read = () => {
    const host = doc.querySelector(hostSelector);
    return host?.hidden !== true;
  };

  /** Compares with the last state and reports a change to visible. Called by the observer and by tests. */
  function check() {
    const now = read();
    const becameActive = now && !was;
    was = now;
    if (becameActive) onActivate();
    return now;
  }

  return {
    /** True while the manuscript view is the visible one (also without a host element: nothing to wait for). */
    get active() {
      return read();
    },
    check,
    start() {
      was = read();
      const host = doc.querySelector(hostSelector);
      const Observer = doc.defaultView?.MutationObserver;
      if (host && Observer && !observer) {
        observer = new Observer(() => check());
        observer.observe(host, { attributes: true, attributeFilter: ['hidden'] });
      }
    },
    stop() {
      observer?.disconnect();
      observer = null;
    },
  };
}
