// Only one tool can occupy the dock. A split reference behind a dock remains open.
const listeners = new WeakMap();
export function listenForOtherDock(host, owner, onOtherDock) {
  if (!host) return () => {};
  const callbacks = listeners.get(host) ?? new Set();
  listeners.set(host, callbacks);
  const notify = next => { if (next !== owner) onOtherDock(); };
  callbacks.add(notify);
  return () => callbacks.delete(notify);
}
export function requestDualDock(host, owner) {
  if (host) for (const notify of listeners.get(host) ?? []) notify(owner);
}

// Keep both columns usable. On small viewports, share the available width rather
// than enforcing a fixed minimum that pushes the second pane off the screen.
export function dividerLimits(width, mode = 'tool') {
  const available = Math.max(0, width);
  const minimum = Math.min(300, available * .36);
  const companionMinimum = mode === 'reference' ? Math.min(220, available * .36) : minimum;
  return { min: minimum, max: available - companionMinimum };
}
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const preferenceKey = mode => 'draftbound:workspace-divider:v1:' + mode;

/** Mount once on the manuscript host; never reparent or rewrite manuscript content. */
export function installDualDivider(host) {
  const doc = host.ownerDocument, win = doc.defaultView;
  const editor = host.querySelector(':scope > .editor-column');
  const inspector = host.querySelector(':scope > #inspector');
  if (!editor || !inspector) return () => {};
  const handle = doc.createElement('div');
  handle.className = 'manuscript-dual-divider';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-controls', 'editor');
  handle.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Home End Enter');
  handle.hidden = true;
  host.append(handle);

  const preferences = new Map();
  function preferred(mode) {
    if (!preferences.has(mode)) {
      let ratio;
      try {
        const stored = Number.parseFloat(win.localStorage.getItem(preferenceKey(mode)));
        if (Number.isFinite(stored) && stored > 0 && stored < 1) ratio = stored;
      } catch { /* Local preferences may be unavailable in private mode. */ }
      preferences.set(mode, ratio);
    }
    return preferences.get(mode);
  }
  function remember() {
    if (!mode) return;
    try {
      const ratio = preferred(mode);
      if (ratio == null) win.localStorage.removeItem(preferenceKey(mode));
      else win.localStorage.setItem(preferenceKey(mode), String(ratio));
    } catch { /* Resizing remains available without storage. */ }
  }
  let mode, pane, frame, drag, disposed;
  const cssWidth = '--manuscript-dual-right';
  function targetPane() {
    if (host.hidden) return;
    for (const [dockClass, selector] of [
      ['review-dual', '.review-dock-slot'],
      ['scrapped-dual', '.scrapped-panel[data-presentation="dual"]'],
      ['analysis-dual', '.analysis-panel[data-presentation="dual"]'],
    ]) if (host.classList.contains(dockClass)) return host.querySelector(':scope > ' + selector);
    // At phone widths the legacy reference is deliberately stacked below the editor.
    if (inspector.classList.contains('split-active') && win.innerWidth > 620 &&
        inspector.getClientRects().length) return inspector;
  }
  function geometry() {
    if (!pane) return;
    const left = editor.getBoundingClientRect(), right = pane.getBoundingClientRect();
    if (!left.width || !right.width || right.left < left.right - 1) return;
    const width = left.width + right.width;
    return { left, right, width, ...dividerLimits(width, mode) };
  }
  function endDrag(commit = true) {
    if (!drag) return;
    const { id, before } = drag;
    drag = undefined;
    if (!commit && mode) preferences.set(mode, before);
    if (handle.hasPointerCapture?.(id)) handle.releasePointerCapture(id);
    host.classList.remove('dragging-dual-divider');
    if (commit) remember();
  }
  function sync() {
    if (disposed) return;
    const target = targetPane();
    if (target !== pane) {
      endDrag();
      host.style.removeProperty(cssWidth);
      host.removeAttribute('data-dual-divider');
      host.removeAttribute('data-dual-custom');
      pane = target;
      mode = pane ? (pane === inspector ? 'reference' : 'tool') : undefined;
      if (mode) host.dataset.dualDivider = mode;
    }
    let g = geometry();
    if (!g) { handle.hidden = true; return; }
    const ratio = preferred(mode);
    host.toggleAttribute('data-dual-custom', ratio != null);
    if (ratio != null) {
      const rightPx = (g.width - clamp(ratio * g.width, g.min, g.max)).toFixed(2) + 'px';
      if (host.style.getPropertyValue(cssWidth) !== rightPx) host.style.setProperty(cssWidth, rightPx);
      g = geometry();
    } else if (host.style.getPropertyValue(cssWidth)) {
      host.style.removeProperty(cssWidth);
      g = geometry();
    }
    if (!g) { handle.hidden = true; return; }
    const en = doc.documentElement.lang.startsWith('en');
    handle.title = en
      ? 'Drag to resize. Use the arrow keys, or double-click to reset.'
      : 'Zum Anpassen ziehen. Pfeiltasten zum Verschieben, Doppelklick zum Zurücksetzen.';
    handle.setAttribute('aria-label', en ? 'Manuscript width' : 'Breite des Manuskripts');
    handle.setAttribute('aria-valuemin', String(Math.floor(100 * g.min / g.width)));
    handle.setAttribute('aria-valuemax', String(Math.ceil(100 * g.max / g.width)));
    const percent = Math.round(100 * g.left.width / g.width);
    handle.setAttribute('aria-valuenow', String(percent));
    handle.setAttribute('aria-valuetext', percent + (en ? '% manuscript' : ' % Manuskript'));
    handle.style.left = ((g.left.right + g.right.left) / 2 - host.getBoundingClientRect().left - host.clientLeft) + 'px';
    handle.hidden = false;
  }
  function schedule() {
    if (frame == null && !disposed) frame = win.requestAnimationFrame(() => { frame = undefined; sync(); });
  }
  function moveTo(px, g) { preferences.set(mode, clamp(px, g.min, g.max) / g.width); }
  handle.onpointerdown = event => {
    const g = geometry();
    if (!g || drag || event.button !== 0 || !event.isPrimary) return;
    drag = { id: event.pointerId, before: preferred(mode), startX: event.clientX, startWidth: g.left.width };
    handle.setPointerCapture(event.pointerId);
    handle.focus({ preventScroll: true });
    host.classList.add('dragging-dual-divider');
    event.preventDefault();
  };
  function applyPointer(event) {
    const g = geometry();
    if (!g || !drag || event.pointerId !== drag.id) return;
    if (event.clientX === drag.startX) {
      preferences.set(mode, drag.before); schedule(); return;
    }
    moveTo(drag.startWidth + event.clientX - drag.startX, g);
    schedule();
  }
  handle.onpointermove = applyPointer;
  handle.onpointerup = event => {
    if (event.pointerId === drag?.id) { applyPointer(event); endDrag(); }
  };
  handle.onpointercancel = handle.onlostpointercapture = event => {
    if (event.pointerId === drag?.id) { endDrag(false); schedule(); }
  };
  function reset() { preferences.set(mode, undefined); remember(); sync(); }
  handle.ondblclick = reset;
  handle.onkeydown = event => {
    const g = geometry();
    if (!g || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = event.shiftKey ? 64 : 16;
    switch (event.key) {
      case 'ArrowLeft': moveTo(g.left.width - step, g); break;
      case 'ArrowRight': moveTo(g.left.width + step, g); break;
      case 'Home': moveTo(g.min, g); break;
      case 'End': moveTo(g.max, g); break;
      case 'Enter': reset(); break;
      default: return;
    }
    event.preventDefault(); event.stopPropagation();
    remember(); sync();
  };
  const size = new win.ResizeObserver(schedule);
  size.observe(host); size.observe(editor); size.observe(inspector);
  const state = new win.MutationObserver(schedule);
  state.observe(host, { childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  state.observe(inspector, { attributes: true, attributeFilter: ['class', 'hidden'] });
  state.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
  state.observe(doc.documentElement, { attributes: true, attributeFilter: ['lang'] });
  win.addEventListener('resize', schedule, { passive: true });
  sync();
  return () => {
    disposed = true;
    endDrag();
    if (frame != null) win.cancelAnimationFrame(frame);
    size.disconnect(); state.disconnect(); win.removeEventListener('resize', schedule);
    handle.remove(); host.removeAttribute('data-dual-divider'); host.removeAttribute('data-dual-custom'); host.style.removeProperty(cssWidth);
  };
}
