// The marking of places in the text for an open panel session (package M2-M, EX-UI06): the switch in the panel, the ties of `TextMarks` to the
// editor (its element, the scene directory, the navigator of the editor bridge) and to the two places lists of the panel. It is split out of the
// controller so that the controller does not grow, and it needs no hook in the app: it reads the editor through the services the panel
// already has and reports its own highlight to `CSS.highlights`. The switch is off at every start of a session and lives only in it: it is
// not in the project, not in the layout and not in the backup. The control is shown in the two sections that show places.

import { analysisText, formatNumber } from './analysis-i18n.mjs';
import { IDLE_DIALOG_MARKS } from './dialogs-marks.mjs';
import { element } from './dom-helpers.mjs';
import { MAX_MARKS, TextMarks } from './text-marks.mjs';

const HOST = '#manuscript-view';
const EDITOR = '#editor';
const FRAME_FALLBACK_MS = 16;

/**
 * The switch of a session that is built again inside the same session (a language change, a hint rule switched on or off): the old marking
 * leaves its state here, the new one takes it in the same tick, for the same project and incarnation. A closed panel or another project
 * never takes it: the entry is gone after the tick, and the incarnation differs.
 */
const handover = new WeakMap();

/** The specialised sections keep their own places lists; other sections may show the inline list. */
const MODEL_OF = Object.freeze({
  repetition: (session) => session.review.places,
  dialogs: (session) => session.dialogsMarks ?? IDLE_DIALOG_MARKS,
});

/**
 * @param {object} options
 * @param {{host?:object, highlightApi?:{highlights:Map, HighlightClass:Function}}} options.deps
 * @param {Document} options.doc
 * @param {'de'|'en'} options.language
 * @param {object} options.session the open session of the panel (its `view`, `places` and `review.places`)
 * @param {{navigator:object, sceneRoot:(sceneId:string)=>Element|null}} options.bridge the editor bridge
 * @param {{editorMapping:Function}} options.services
 * @param {()=>{textOf:(sceneId:string)=>string|null}} options.directory
 * @param {()=>boolean} [options.isEnabled] whether the main panel switch and manuscript view allow marks
 * @returns {{marks:TextMarks, dispose:()=>void}}
 */
export function createTextMarks({ deps, doc, language, session, bridge, services, directory, isEnabled = () => true }) {
  const host = deps.host ?? doc.defaultView ?? globalThis;
  const { highlights, HighlightClass } = deps.highlightApi ?? {
    highlights: host.CSS?.highlights ?? globalThis.CSS?.highlights,
    HighlightClass: host.Highlight ?? globalThis.Highlight,
  };

  const modelOf = () => {
    const section = session.view.section;
    if (MODEL_OF[section]) return MODEL_OF[section](session);
    return session.view.placesVisible === true && session.view.placesSection === section ? session.places : null;
  };
  // The source whose marks stand now (section and source). While its places are asked again the marks stay (their ranges still check their
  // text); another source, or another section, drops them without a word until its answer is there.
  let standing = null;
  const keyOf = (value, state) =>
    JSON.stringify([
      session.view.section,
      session.view.placesSection,
      value.clusterKey ?? null,
      value.metricId ?? null,
      value.key ?? null,
      state.scope ?? null,
      state.filters ?? null,
    ]);
  const source = () => {
    if (!isEnabled()) return null;
    const state = modelOf()?.state;
    if (!state?.source) return null;
    const key = keyOf(state.source, state);
    if (state.phase === 'ready' && (state.status === 'current' || state.status === 'partial')) {
      if (state.items.length === 0) return null;
      standing = key;
      return { items: state.items, total: state.total, selected: state.selected };
    }
    // Loading, or an answer that is not current: the answer is on its way. That is not "no source".
    return state.phase === 'loading' || state.phase === 'ready' ? { pending: true, keep: standing === key } : null;
  };
  const scene = (sceneId) => {
    const root = bridge.sceneRoot(sceneId);
    const text = directory().textOf(sceneId);
    if (!root || typeof text !== 'string') return null;
    const mapping = services.editorMapping(root);
    return { text, range: (start, end) => mapping.range(start, end) };
  };
  const observe = (callback) => {
    const editor = doc.querySelector(EDITOR);
    const Observer = host.MutationObserver ?? doc.defaultView?.MutationObserver;
    if (!editor || typeof Observer !== 'function') return () => {};
    const observer = new Observer(callback);
    observer.observe(editor, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  };
  const schedule = (task, delay = 0) => {
    if (delay <= 0 && typeof host.requestAnimationFrame === 'function') {
      const id = host.requestAnimationFrame(task);
      return () => host.cancelAnimationFrame?.(id);
    }
    const id = setTimeout(task, delay > 0 ? delay : FRAME_FALLBACK_MS);
    return () => clearTimeout(id);
  };

  // --- the control ---------------------------------------------------------------------------------------------
  const input = element(doc, 'input', {
    attrs: { type: 'checkbox', id: 'analysis-marks-switch', 'aria-describedby': 'analysis-marks-hint' },
  });
  const label = element(doc, 'label', { className: 'analysis-switch analysis-marks-switch' }, [
    input,
    element(doc, 'span', { text: analysisText('marks.label', language) }),
  ]);
  const hint = element(doc, 'p', {
    className: 'analysis-muted analysis-marks-hint',
    text: analysisText('marks.hint', language),
    attrs: { id: 'analysis-marks-hint' },
  });
  const status = element(doc, 'p', {
    className: 'analysis-muted analysis-marks-status',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const control = element(doc, 'div', { className: 'analysis-marks', attrs: { hidden: true } }, [label, hint, status]);

  const paint = (state) => {
    if (state.phase === 'unsupported') {
      status.textContent = analysisText('marks.unsupported', language);
    } else if (state.phase === 'failed') {
      status.textContent = analysisText('marks.failed', language);
    } else if (state.phase === 'no-source') {
      status.textContent = analysisText('marks.none', language);
    } else if (state.phase === 'marked') {
      const count = analysisText('marks.count', language, {
        marked: formatNumber(state.marked, language),
        total: formatNumber(state.total, language),
      });
      const more = state.marked < state.total ? ` ${analysisText('marks.more', language, { limit: MAX_MARKS })}` : '';
      status.textContent = count + more;
    } else {
      status.textContent = '';
    }
  };
  const marks = new TextMarks({
    highlights,
    HighlightClass,
    source,
    check: (place) => bridge.navigator.check(place).state,
    scene,
    observe,
    schedule,
    onState: paint,
  });
  if (!marks.supported) {
    input.disabled = true;
    paint(marks.state);
  }
  input.addEventListener('change', () => marks.setEnabled(input.checked));

  // --- ties to the panel and the app ---------------------------------------------------------------------------
  const showFor = () => {
    control.hidden = !modelOf();
    marks.update();
  };
  showFor();
  const unsubscribe = [session.view.onShow(showFor)];
  if (session.view.onPlacesVisibility) unsubscribe.push(session.view.onPlacesVisibility(showFor));
  const models = new Set([session.places, session.review.places, session.dialogsMarks].filter((model) => model?.subscribe));
  for (const model of models) {
    let last = {};
    unsubscribe.push(model.subscribe((state) => {
      const changed = ['items', 'source', 'selected', 'status', 'phase', 'scope', 'filters'].some((key) => state[key] !== last[key]);
      last = state;
      if (changed && model === modelOf()) marks.update();
    }));
  }
  // The manuscript view hidden: no observer and no mark until it shows again (the gate of the panel, H7, reads the same attribute).
  const viewHost = doc.querySelector(HOST);
  const ViewObserver = host.MutationObserver ?? doc.defaultView?.MutationObserver;
  let viewObserver = null;
  if (viewHost && typeof ViewObserver === 'function') {
    viewObserver = new ViewObserver(() => (viewHost.hidden === true ? marks.suspend() : marks.resume()));
    viewObserver.observe(viewHost, { attributes: true, attributeFilter: ['hidden'] });
  }
  // A switch taken over from the old session starts nothing while the view is hidden (H7): suspended first, resumed when the view shows.
  if (viewHost?.hidden === true) marks.suspend();
  const carried = handover.get(deps);
  handover.delete(deps);
  if (
    marks.supported &&
    carried?.project === deps.getProject()?.id &&
    carried?.incarnation === String(deps.getProjectIncarnation?.())
  ) {
    input.checked = true;
    marks.setEnabled(true);
  }

  session.view.mountMarks(control);
  const dispose = () => {
    if (marks.enabled) {
      handover.set(deps, { project: deps.getProject()?.id, incarnation: String(deps.getProjectIncarnation?.()) });
      setTimeout(() => handover.delete(deps), 0);
    }
    for (const stop of unsubscribe) stop();
    viewObserver?.disconnect();
    marks.dispose();
  };
  session.view.addDisposer(dispose);
  return { marks, dispose };
}
