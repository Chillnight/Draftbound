const RAIL_WIDTH = 7;
const MAX_MARKERS = 160;

/** Retain one representative per text band so dense results have bounded layout cost. */
export function searchOverviewIndexes(positions, textLength, limit = MAX_MARKERS) {
  if (!positions.length || textLength <= 0) return [];
  const count = positions.length / 2;
  if (count <= limit) return Array.from({ length: count }, (_, index) => index);
  const indexes = [];
  let previousBand = -1;
  for (let index = 0; index < count; index++) {
    const band = Math.min(limit - 1, Math.floor(positions[index * 2] / textLength * limit));
    if (band === previousBand) continue;
    indexes.push(index);
    previousBand = band;
  }
  return indexes;
}

function markerFraction(range, contentTop, contentHeight) {
  const start = range?.startContainer;
  const element = start?.nodeType === 1 ? start : start?.parentElement;
  // Measuring a skipped chapter can force layout on an otherwise hidden subtree.
  if (!element || element.checkVisibility?.({ contentVisibilityAuto: true }) === false) return null;
  const rect = [...range.getClientRects()].find(item => item.height > 0 && Number.isFinite(item.top));
  if (!rect) return null;
  return Math.max(0, Math.min(1, (rect.top + rect.height / 2 - contentTop) / contentHeight));
}

/** Draw on the native scrollbar track without intercepting pointer or keyboard input. */
export function createEditorSearchOverview(viewport) {
  const doc = viewport.ownerDocument, win = doc.defaultView, host = viewport.parentElement;
  const canvas = doc.createElement('canvas');
  canvas.className = 'document-find-overview';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  host.append(canvas);
  const context = canvas.getContext('2d');
  let results, positions, contentHeightAtPaint, markers = [];
  let dirty = true, frame = null, disposed = false;
  let measureMarkers = false;
  let activeIndex = -1, activeFraction = null;

  function paint() {
    frame = null;
    if (!context || !results?.positions.length || disposed) return;
    const viewportHeight = viewport.clientHeight, contentHeight = viewport.scrollHeight;
    const rect = viewport.getBoundingClientRect(), parentRect = host.getBoundingClientRect();
    const clientRight = rect.left + viewport.clientLeft + viewport.clientWidth;
    const borderRight = Number.parseFloat(win.getComputedStyle(viewport).borderRightWidth) || 0;
    const gutter = rect.right - clientRight - borderRight;
    // Keep the native arrow areas clear at either end of the track.
    const inset = Math.round(Math.max(0, gutter));
    const height = viewportHeight - 2 * inset;
    const railWidth = Math.min(RAIL_WIDTH, Math.floor(gutter));
    if (height <= 0 || railWidth < 3 || contentHeight <= viewportHeight + 1) {
      canvas.hidden = true;
      return;
    }
    const top = rect.top + viewport.clientTop;
    canvas.style.top = `${top - parentRect.top - host.clientTop + inset}px`;
    canvas.style.left = `${clientRight - parentRect.left - host.clientLeft + (gutter - railWidth) / 2}px`;
    canvas.style.width = `${railWidth}px`;
    canvas.style.height = `${height}px`;
    const scale = win.devicePixelRatio || 1;
    const width = Math.round(railWidth * scale), scaledHeight = Math.round(height * scale);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== scaledHeight) canvas.height = scaledHeight;
    const contentTop = top - viewport.scrollTop;
    const measure = index => markerFraction(results.rangeAt(index), contentTop, contentHeight);
    const estimate = index => Math.min(1, results.positions[index * 2] / results.textLength);
    if (dirty || positions !== results.positions || contentHeight !== contentHeightAtPaint) {
      positions = results.positions;
      contentHeightAtPaint = contentHeight;
      markers = searchOverviewIndexes(positions, results.textLength).map(index => ({ index, fraction: estimate(index) }));
      activeFraction = null;
      dirty = false;
      measureMarkers = true;
    }
    if (measureMarkers) {
      for (const marker of markers) {
        marker.fraction = measure(marker.index) ?? marker.fraction;
      }
      measureMarkers = false;
    }
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, railWidth, height);
    const draw = (fraction, size, color) => {
      const top = Math.round(fraction * (height - size));
      context.fillStyle = '#352912';
      context.fillRect(0, top, railWidth, size);
      context.fillStyle = color;
      context.fillRect(1, top, railWidth - 2, size);
    };
    for (const { index, fraction } of markers) {
      if (index !== results.currentIndex) draw(fraction, 2, '#ffe36e');
    }
    if (activeIndex !== results.currentIndex) {
      activeIndex = results.currentIndex;
      activeFraction = null;
    }
    if (activeIndex >= 0) {
      activeFraction = measure(activeIndex) ?? activeFraction;
      draw(activeFraction ?? estimate(activeIndex), 4, '#ff9f43');
    }
    canvas.hidden = false;
  }

  function queue() {
    if (frame === null && results?.positions.length && !disposed) frame = win.requestAnimationFrame(paint);
  }
  function geometryChanged() {
    dirty = true;
    queue();
  }
  function onScroll() {
    if (activeFraction === null) queue();
  }
  function onContentVisibilityChange(event) {
    if (event.skipped) return;
    // A reveal can provide real match rectangles without changing the total scroll height.
    measureMarkers = true;
    queue();
  }

  const resize = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(geometryChanged) : null;
  resize?.observe(viewport);
  const paper = viewport.querySelector('.paper');
  if (paper) resize?.observe(paper);
  viewport.addEventListener('scroll', onScroll, { passive: true });
  viewport.addEventListener('contentvisibilityautostatechange', onContentVisibilityChange, true);
  win.addEventListener('draftbound-editor-geometry', geometryChanged);
  win.addEventListener('resize', geometryChanged);
  doc.fonts?.addEventListener('loadingdone', geometryChanged);
  return {
    update(next) {
      results = next;
      if (!next?.positions.length) canvas.hidden = true;
      else queue();
    },
    dispose() {
      disposed = true;
      if (frame !== null) win.cancelAnimationFrame(frame);
      resize?.disconnect();
      viewport.removeEventListener('scroll', onScroll);
      viewport.removeEventListener('contentvisibilityautostatechange', onContentVisibilityChange, true);
      win.removeEventListener('draftbound-editor-geometry', geometryChanged);
      win.removeEventListener('resize', geometryChanged);
      doc.fonts?.removeEventListener('loadingdone', geometryChanged);
      canvas.remove();
    },
  };
}
