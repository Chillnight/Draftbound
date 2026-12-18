// The panel while another view than the manuscript view is shown (decision H7): it stays open and keeps its index, but it
// starts no new job. What would have happened is noted and done when the manuscript view is visible again:
//   - a text change: the next visit compares the text of every scene (source 'restore') and asks the figures again;
//   - a project replacement: the old session is released at once, the new one starts on return.
// The state is read from the manuscript view itself (`view-gate.mjs`); the app needs no further hook.

import { createViewGate } from './view-gate.mjs';

/**
 * @param {Document} doc
 * @param {object} hooks
 * @param {()=>object|null} hooks.session the open session, null while the panel is closed
 * @param {()=>boolean} hooks.busy a project replacement or an open is in progress
 * @param {()=>Promise<boolean>} hooks.resumeSession starts the session held back (true when the panel is open)
 * @param {()=>void} hooks.compareText asks the analysis to compare every scene
 * @param {()=>void} hooks.refresh the bridge is synchronised and the figures are asked again
 * @param {(error:unknown)=>void} hooks.report
 */
export function createViewReturn(doc, hooks) {
  let changed = false;
  let startHeld = false;

  async function onVisible() {
    if (hooks.busy()) return;
    try {
      if (startHeld && !hooks.session()) {
        startHeld = false;
        await hooks.resumeSession();
        return;
      }
      if (changed && hooks.session()) {
        changed = false;
        hooks.compareText();
      }
      hooks.refresh();
    } catch (error) {
      hooks.report(error);
    }
  }

  const gate = createViewGate(doc, { onActivate: onVisible });
  return {
    gate,
    /** The text changed while another view was shown. */
    holdChange() {
      changed = true;
    },
    /** The project was replaced while another view was shown: the new session starts when the manuscript view returns. */
    holdStart(held) {
      startHeld = held;
    },
    /** Forgets what was held (the panel is opened by hand, the project was closed or replaced). */
    clear() {
      changed = false;
      startHeld = false;
    },
  };
}
