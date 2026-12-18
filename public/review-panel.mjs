import { listenForOtherDock, requestDualDock } from './dual-divider.mjs';
const panels = new WeakMap();
const GAP = 14;
const MIN_WIDTH = 320;
const MIN_HEIGHT = 220;

export function clampPanelPosition({ x, y, width, height, viewportWidth, viewportHeight, viewportTop = 0, gap = GAP }) {
  const edgeX = Math.min(gap, Math.max(0, viewportWidth / 2)),
    edgeY = Math.min(gap, Math.max(0, (viewportHeight - viewportTop) / 2));
  const minY = viewportTop + edgeY;
  return {
    x: Math.max(edgeX, Math.min(Number.isFinite(x) ? x : edgeX, Math.max(edgeX, viewportWidth - width - edgeX))),
    y: Math.max(minY, Math.min(Number.isFinite(y) ? y : minY, viewportHeight - height - edgeY)),
  };
}

export function clampPanelBounds({
  x,
  y,
  width,
  height,
  viewportWidth,
  viewportHeight,
  viewportTop = 0,
  gap = GAP,
  minWidth = MIN_WIDTH,
  minHeight = MIN_HEIGHT,
}) {
  const maxWidth = Math.max(1, viewportWidth - 2 * Math.min(gap, viewportWidth / 2));
  const maxHeight = Math.max(1, viewportHeight - viewportTop - 2 * gap);
  const boundedWidth = Math.min(
    maxWidth,
    Math.max(Math.min(minWidth, maxWidth), Number.isFinite(width) ? width : maxWidth)
  );
  const boundedHeight = Math.min(
    maxHeight,
    Math.max(Math.min(minHeight, maxHeight), Number.isFinite(height) ? height : maxHeight)
  );
  return {
    ...clampPanelPosition({ x, y, width: boundedWidth, height: boundedHeight, viewportWidth, viewportHeight, viewportTop, gap }),
    width: boundedWidth,
    height: boundedHeight,
  };
}

function clampPanelResizeBounds({ right, y, width, height, ...viewport }) {
  const bounds = clampPanelBounds({ x: right - width, y, width, height, ...viewport });
  const position = clampPanelPosition({
    x: right - bounds.width,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    ...viewport,
  });
  return { ...bounds, x: position.x, y: position.y };
}

export function detachReviewPanel(dialog) {
  panels.get(dialog)?.();
}

/** The review owns the shared modal. Other workspaces can use the same geometry on their own surface. */
export function attachReviewPanel(dialog, { onDispose, en = false } = {}) {
  if (!dialog) return () => {};
  detachReviewPanel(dialog);
  const header = dialog.querySelector?.('.modal-header');
  if (!header) return () => {};
  dialog.classList.add('language-review-panel');
  const doc = dialog.ownerDocument;
  const host = doc.querySelector?.('#manuscript-view');
  const canDock = host && !host.hidden && doc.defaultView?.CSS?.supports('position-anchor', '--f7-dock');
  let toggle, slot, observer, popupBounds, disposed = false;
  const attachPopup = () => attachFloatingPanel(dialog, {
    header,
    isOpen: () => dialog.open,
    initialBounds: popupBounds,
    resizeClass: 'review-resize-handle',
    resizeLabel: en ? 'Resize review window' : 'F7-Fenstergröße ändern',
    resizeHint: en ? 'Drag or use arrow keys to resize' : 'Ziehen oder mit den Pfeiltasten die Größe ändern',
    moveHint: en
      ? 'Drag to move; arrow keys move the focused header.'
      : 'Zum Verschieben ziehen; bei fokussierter Kopfzeile mit Pfeiltasten verschieben.',
  });
  let detachPopup = attachPopup();
  const stopListening = listenForOtherDock(host, 'review', () => { if (slot) setDocked(false); });
  function setDocked(docked) {
    if (docked) {
      requestDualDock(host, 'review');
      const { left: x, top: y, width, height } = dialog.getBoundingClientRect();
      popupBounds = { x, y, width, height };
      detachPopup();
      slot = doc.createElement('div');
      slot.className = 'review-dock-slot';
      slot.setAttribute('aria-hidden', 'true');
      host.append(slot);
    } else {
      slot?.remove();
      slot = undefined;
    }
    host.classList.toggle('review-dual', docked);
    dialog.classList.toggle('review-docked', docked);
    toggle.setAttribute('aria-pressed', String(docked));
    if (!docked) detachPopup = attachPopup();
  }
  if (canDock) {
    toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.className = 'quiet-button review-dual-toggle';
    toggle.textContent = en ? 'Side-by-side' : 'Dualansicht';
    toggle.setAttribute('aria-pressed', 'false');
    toggle.onclick = () => setDocked(!slot);
    header.insertBefore(toggle, header.querySelector('#modal-close'));
    observer = new doc.defaultView.MutationObserver(() => {
      if (dialog.open && (host.hidden || doc.body.classList.contains('library-open'))) dialog.close();
    });
    observer.observe(host, { attributes: true, attributeFilter: ['hidden'] });
    observer.observe(doc.body, { attributes: true, attributeFilter: ['class'] });
  }
  const closed = () => { if (!dialog.open) dispose(); };
  function dispose() {
    if (disposed) return;
    disposed = true;
    stopListening();
    observer?.disconnect();
    dialog.removeEventListener('close', closed);
    detachPopup();
    slot?.remove();
    toggle?.remove();
    host?.classList.remove('review-dual');
    dialog.classList.remove('review-docked');
    dialog.classList.remove('language-review-panel');
    panels.delete(dialog);
    onDispose?.();
  }
  dialog.addEventListener('close', closed);
  panels.set(dialog, dispose);
  return dispose;
}

export function attachFloatingPanel(dialog, {
  header, isOpen, resizeClass, resizeLabel, resizeHint, moveHint,
  initialBounds = {}, gap = GAP, minWidth = MIN_WIDTH, minHeight = MIN_HEIGHT,
  onGeometry, onDispose,
}) {
  const win = dialog.ownerDocument?.defaultView ?? globalThis.window;
  const keys = ['left', 'top', 'right', 'bottom', 'margin', 'width', 'height'];
  const previous = Object.fromEntries(keys.map((key) => [key, dialog.style?.[key] ?? '']));
  const oldTab = header.getAttribute('tabindex'),
    oldTitle = header.getAttribute('title');
  let { x, y, width, height } = initialBounds;
  let drag,
    resize,
    frame,
    disposed = false;
  const titleBar = dialog.ownerDocument?.querySelector?.('.desktop-titlebar');
  const viewport = () => ({
    viewportTop: titleBar?.getBoundingClientRect?.().bottom ?? 0,
    viewportWidth: win?.innerWidth ?? 1024,
    viewportHeight: win?.innerHeight ?? 768,
    gap, minWidth, minHeight,
  });
  const resizeHandle = dialog.ownerDocument.createElement('button');
  resizeHandle.type = 'button';
  resizeHandle.className = resizeClass;
  resizeHandle.setAttribute('aria-label', resizeLabel);
  resizeHandle.title = resizeHint;
  resizeHandle.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight');
  dialog.append(resizeHandle);

  function place() {
    frame = undefined;
    if (disposed || !isOpen()) return;
    const rect = dialog.getBoundingClientRect?.() ?? { width: 560, height: 360, left: 0, top: 0 };
    const view = viewport();
    const next = clampPanelBounds({
      x: x ?? view.viewportWidth - rect.width - gap,
      y: y ?? 110,
      width: width ?? rect.width,
      height: height ?? rect.height,
      ...view,
    });
    x = next.x;
    y = next.y;
    width = next.width;
    height = next.height;
    if (dialog.style.left !== `${x}px`) dialog.style.left = `${x}px`;
    if (dialog.style.top !== `${y}px`) dialog.style.top = `${y}px`;
    if (width > 0 && dialog.style.width !== `${width}px`) dialog.style.width = `${width}px`;
    if (height > 0 && dialog.style.height !== `${height}px`) dialog.style.height = `${height}px`;
    dialog.style.right = 'auto';
    dialog.style.bottom = 'auto';
    dialog.style.margin = '0';
  }
  const requestPlace = () => {
    if (frame === undefined && !disposed) {
      if (win?.requestAnimationFrame) frame = win.requestAnimationFrame(place);
      else place();
    }
  };
  function down(event) {
    if (event.button !== 0 || event.target?.closest?.('button,a,input,select,textarea,summary')) return;
    place();
    drag = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, x, y };
    header.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  }
  function move(event) {
    if (drag && event.pointerId === drag.id) {
      x = drag.x + event.clientX - drag.clientX;
      y = drag.y + event.clientY - drag.clientY;
      requestPlace();
      return;
    }
    if (resize && event.pointerId === resize.id) {
      const view = viewport();
      const nextWidth = resize.width + resize.clientX - event.clientX;
      const next = clampPanelResizeBounds({
        right: resize.x + resize.width,
        y: resize.y,
        width: nextWidth,
        height: resize.height + event.clientY - resize.clientY,
        ...view,
      });
      x = next.x;
      y = next.y;
      width = next.width;
      height = next.height;
      requestPlace();
    }
  }
  function commitGeometry() {
    if (!onGeometry) return;
    if (frame !== undefined) win?.cancelAnimationFrame?.(frame);
    place();
    onGeometry({ x, y, width, height });
  }
  function up(event) {
    if (drag && event.pointerId === drag.id) {
      const id = drag.id;
      drag = undefined;
      try {
        header.releasePointerCapture?.(id);
      } catch {}
      requestPlace();
      commitGeometry();
    }
    if (resize && event.pointerId === resize.id) {
      const id = resize.id;
      resize = undefined;
      try {
        resizeHandle.releasePointerCapture?.(id);
      } catch {}
      requestPlace();
      commitGeometry();
    }
  }
  function moveKey(event) {
    if (event.target !== header || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    place();
    const step = event.shiftKey ? 40 : 10;
    x += event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    y += event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    event.preventDefault();
    requestPlace();
    commitGeometry();
  }
  function resizeDown(event) {
    if (event.button !== 0) return;
    place();
    resize = { id: event.pointerId, clientX: event.clientX, clientY: event.clientY, x, y, width, height };
    resizeHandle.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  }
  function resizeKey(event) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    place();
    const step = event.shiftKey ? 40 : 10;
    const nextWidth = width + (event.key === 'ArrowRight' ? -step : event.key === 'ArrowLeft' ? step : 0);
    const next = clampPanelResizeBounds({
      right: x + width,
      y,
      width: nextWidth,
      height: height + (event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0),
      ...viewport(),
    });
    x = next.x;
    y = next.y;
    width = next.width;
    height = next.height;
    event.preventDefault();
    requestPlace();
    commitGeometry();
  }
  const closed = () => {
    if (!isOpen()) dispose();
  };
  function dispose() {
    if (disposed) return;
    disposed = true;
    try { if (drag) header.releasePointerCapture?.(drag.id); } catch {}
    try { if (resize) resizeHandle.releasePointerCapture?.(resize.id); } catch {}
    if (frame !== undefined) win?.cancelAnimationFrame?.(frame);
    observer?.disconnect();
    win?.removeEventListener?.('resize', requestPlace);
    header.removeEventListener('pointerdown', down);
    header.removeEventListener('pointermove', move);
    header.removeEventListener('pointerup', up);
    header.removeEventListener('pointercancel', up);
    header.removeEventListener('keydown', moveKey);
    resizeHandle.removeEventListener('pointerdown', resizeDown);
    resizeHandle.removeEventListener('pointermove', move);
    resizeHandle.removeEventListener('pointerup', up);
    resizeHandle.removeEventListener('pointercancel', up);
    resizeHandle.removeEventListener('keydown', resizeKey);
    dialog.removeEventListener('close', closed);
    resizeHandle.remove();
    for (const property of keys) dialog.style[property] = previous[property];
    for (const [name, value] of [
      ['tabindex', oldTab],
      ['title', oldTitle],
    ]) {
      if (value == null) header.removeAttribute(name);
      else header.setAttribute(name, value);
    }
    onDispose?.();
  }
  header.setAttribute('tabindex', '0');
  header.setAttribute('title', moveHint);
  header.addEventListener('pointerdown', down);
  header.addEventListener('pointermove', move);
  header.addEventListener('pointerup', up);
  header.addEventListener('pointercancel', up);
  header.addEventListener('keydown', moveKey);
  resizeHandle.addEventListener('pointerdown', resizeDown);
  resizeHandle.addEventListener('pointermove', move);
  resizeHandle.addEventListener('pointerup', up);
  resizeHandle.addEventListener('pointercancel', up);
  resizeHandle.addEventListener('keydown', resizeKey);
  win?.addEventListener?.('resize', requestPlace);
  dialog.addEventListener('close', closed);
  const observer = typeof win?.ResizeObserver === 'function' ? new win.ResizeObserver(requestPlace) : null;
  observer?.observe(dialog);
  if (titleBar) observer?.observe(titleBar);
  requestPlace();
  return dispose;
}
