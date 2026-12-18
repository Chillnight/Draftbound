import { FREE_IMAGE_POSITION_SCALE, FREE_IMAGE_Y_LIMIT, IMAGE_FIGURE_SELECTOR } from './manuscript-image-model.mjs';

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export function freeImagePosition(surface, image, { left, top, anchorTop }, scale) {
  const horizontalTravel = Math.max(0, surface.width - image.width);
  const x = horizontalTravel ? clamp((left - surface.left) / horizontalTravel, 0, 1) : 0;
  return {
    x: Math.round(x * FREE_IMAGE_POSITION_SCALE),
    y: clamp(Math.round((top - anchorTop) / scale), -FREE_IMAGE_Y_LIMIT, FREE_IMAGE_Y_LIMIT),
  };
}

function directChild(root, node) {
  let element = node?.nodeType === 1 ? node : node?.parentElement;
  while (element && element.parentElement !== root) element = element.parentElement;
  return element;
}

function readCandidate(doc, state, y, viewport) {
  const { root, figure, x } = state;
  const outer = root.getBoundingClientRect();
  const tapY = clamp(y, Math.max(outer.top, viewport.top) + 1, Math.min(outer.bottom, viewport.bottom) - 1);
  const tapX = clamp(x, outer.left + 2, outer.right - 2);
  const check = element => element && element !== figure && element.matches('p,div,h2,h3,h4,h5,h6,blockquote,ul,ol,figure') &&
    !element.closest('[hidden],.book-chapter-title');
  let block = directChild(root, doc.elementFromPoint(tapX, tapY));
  if (!check(block)) block = directChild(root, doc.caretRangeFromPoint?.(tapX, tapY)?.startContainer);
  if (!check(block)) {
    // A caret can resolve to the root itself in the margin between blocks.
    // Probe nearby rendered boundaries rather than jumping to the scene end.
    let nearest, distance = Infinity;
    const probe = element => {
      if (!check(element)) return;
      const rect = element.getBoundingClientRect();
      if (rect.bottom < viewport.top || rect.top > viewport.bottom) return;
      const delta = Math.min(Math.abs(y - rect.top), Math.abs(y - rect.bottom));
      if (delta < distance) { nearest = element; distance = delta; }
    };
    for (const offset of [-4, 4, -12, 12, -24, 24, -48, 48, -96, 96]) {
      const probeY = tapY + offset;
      if (probeY > viewport.top && probeY < viewport.bottom)
        probe(directChild(root, doc.elementFromPoint(tapX, probeY)));
    }
    if (!nearest) {
      // The visible empty region at a scene edge may be taller than the probes.
      // Bound the search on very long manuscripts; a missed drop is safer than
      // guessing an unrelated paragraph invisible to the writer.
      if (root.childElementCount > 300) return null;
      for (const element of root.children) probe(element);
    }
    if (!(block = nearest)) return null;
  }
  const rect = block.getBoundingClientRect();
  const before = y < rect.top + rect.height / 2;
  return { block, before, line: before ? rect.top : rect.bottom };
}

const dropBlockSelector = 'p,div,h2,h3,h4,h5,h6,blockquote,ul,ol,figure';
const containsPoint = (rect, x, y) => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;

function intersectsPage(rect, page) {
  return Math.min(rect.right, page.right) - Math.max(rect.left, page.left) > 1 &&
    Math.min(rect.bottom, page.bottom) - Math.max(rect.top, page.top) > .25;
}

// Use a fragmented block's outer start/end only. A rectangle for the middle
// of a paragraph continuing on another sheet isn't a valid insertion anchor.
export function pageImageDropBoundaries(rects, page) {
  const fragments = [...rects].filter(rect => rect.width > 0 && rect.height > .25);
  const first = fragments[0], last = fragments.at(-1), endpoints = [];
  if (first && intersectsPage(first, page)) endpoints.push({ before: true, line: first.top });
  if (last && intersectsPage(last, page)) endpoints.push({ before: false, line: last.bottom });
  return endpoints;
}

function hasPredecessorOnPage(block, page) {
  let predecessor = block.previousElementSibling;
  while (predecessor?.classList.contains('manuscript-image-drag-source-page')) predecessor = predecessor.previousElementSibling;
  if (!predecessor) return false;
  const fragments = [...predecessor.getClientRects()].filter(rect => rect.height > .25);
  return !!fragments.length && intersectsPage(fragments.at(-1), page);
}

function readPageCandidate(doc, editor, state, page, imageHeight) {
  const { x, y, figure } = state;
  const { text, sheet } = page;
  const rawHit = doc.elementFromPoint(x, y);
  const rawBlock = rawHit?.closest(dropBlockSelector);
  const hasTextHit = !!rawBlock && editor.contains(rawBlock) && rawBlock !== editor &&
    !!rawBlock.textContent.replaceAll('\u2060', '').trim() &&
    [...rawBlock.getClientRects()].some(rect => containsPoint(rect, x, y));
  // Chromium can put real glyphs above the nominal content inset after a
  // hard break. Honor a real, visible hit before clamping a blank-margin drop.
  const clipped = hasTextHit ? { ...page.clipped, top: sheet.top, bottom: sheet.bottom } : page.clipped;
  const physicalPage = hasTextHit ? { ...text, top: Math.min(text.top, sheet.top) } : text;
  const padX = Math.min(7, (clipped.right - clipped.left) / 4);
  const tapX = clamp(x, clipped.left + padX, clipped.right - padX);
  const tapY = hasTextHit ? y : clamp(y, clipped.top + 1, clipped.bottom - 1);
  if (!Number.isFinite(tapX) || clipped.bottom - clipped.top < 3) return null;
  const hit = hasTextHit ? rawHit : doc.elementFromPoint(tapX, tapY);
  const preferredRoot = editor.contains(hit) ? hit.closest('section[data-scene-id]') : null;
  let best, closest = Infinity, earliest;
  const visited = new Set();
  // Never aim at an endpoint which will immediately send the image to the
  // next sheet. Page CSS bounds a too-tall image to one text area.
  const limit = Math.max(text.top, text.bottom - Math.min(text.bottom - text.top, imageHeight + 10));
  const probeNode = node => {
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    if (!element || !editor.contains(element) || element.closest('[hidden],.book-chapter-title')) return;
    const root = element.closest('section[data-scene-id]') || editor;
    if (preferredRoot && root !== preferredRoot) return;
    const block = directChild(root, element);
    if (!block || block === figure || !block.matches(dropBlockSelector) || visited.has(block)) return;
    // A book/chapter wrapper is not itself a model paragraph.
    if (root === editor && block.matches('[data-scene-id],[data-chapter-id]')) return;
    if (block.querySelector('[data-draftbound-page-break="true"]') && !block.textContent.replaceAll('\u2060', '').trim()) return;
    visited.add(block);
    for (const boundary of pageImageDropBoundaries(block.getClientRects(), physicalPage)) {
      if (boundary.line < clipped.top - 2 || boundary.line > clipped.bottom + 2) continue;
      const candidate = { block, ...boundary, paged: true };
      if (!earliest || boundary.line < earliest.line) earliest = candidate;
      if (boundary.line > limit + 2) continue;
      // At an automatic top-of-page boundary, inserting *before* the first
      // block can fit in the preceding column. Prefer the first boundary
      // after text already occupying this page, if there is room.
      const canSlipBack = boundary.before && !hasPredecessorOnPage(block, physicalPage);
      const distance = Math.abs(tapY - boundary.line) + (canSlipBack ? 46 : 0);
      if (distance < closest) {
        closest = distance;
        best = candidate;
      }
    }
  };
  const probe = (px, py) => {
    if (!containsPoint(clipped, px, py)) return;
    probeNode(doc.elementFromPoint(px, py));
    const caret = doc.caretRangeFromPoint?.(px, py);
    if (caret) probeNode(caret.startContainer);
  };
  const midX = (clipped.left + clipped.right) / 2;
  for (const gap of [0, -5, 5, -12, 12, -24, 24, -45, 45, -80, 80]) {
    probe(tapX, tapY + gap);
    if (closest <= Math.abs(gap)) break;
  }
  if (!best || closest > 34) {
    // Includes blank page margins, the title above the first scene, soft
    // column boundaries and a drop near the foot of a full page.
    const probes = 20;
    for (let index = 0; index <= probes; index++) {
      const probeY = clipped.top + 1 + (clipped.bottom - clipped.top - 2) * index / probes;
      if (probeY > limit + 40) break;
      probe(midX, probeY);
      if (Math.abs(tapX - midX) > 8) probe(tapX, probeY);
    }
  }
  return best || earliest;
}

export function installManuscriptImageDrag({
  editor, captureFigure, commitDrag, mayFreePlace, describeDrag, visibleDropPages, onPageRefused,
}) {
  const doc = editor.ownerDocument, view = doc.defaultView;
  const scroll = editor.closest('.paper-scroll');
  let state, frame, lastEnd = -Infinity;
  const ghost = doc.createElement('img'), indicator = doc.createElement('span');
  ghost.className = 'manuscript-image-drag-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.alt = '';
  indicator.className = 'manuscript-image-drop-indicator';
  indicator.setAttribute('aria-hidden', 'true');

  function cleanup(event) {
    if (!state || event?.pointerId !== undefined && event.pointerId !== state.id) return;
    if (frame !== undefined) view.cancelAnimationFrame(frame);
    frame = undefined;
    const was = state;
    state = undefined;
    if (was.started) {
      lastEnd = view.performance.now();
      was.root.classList.remove('manuscript-image-free-drop-surface');
      was.figure.classList.remove('manuscript-image-drag-source', 'manuscript-image-drag-source-free', 'manuscript-image-drag-source-page');
      ghost.remove();
      ghost.removeAttribute('src');
      indicator.remove();
      if (editor.hasPointerCapture?.(was.id)) editor.releasePointerCapture(was.id);
    }
    return was;
  }

  function showGhost(rect, valid) {
    Object.assign(ghost.style, { position: 'fixed', left: rect.left + 'px', top: rect.top + 'px',
      width: rect.width + 'px', height: rect.height + 'px', opacity: valid ? '.82' : '.35' });
    ghost.classList.toggle('is-outside', !valid);
  }

  function update(allowScroll) {
    if (!state?.started) return null;
    const { x, y, root, free, picture, grabX, grabY } = state;
    const viewport = scroll?.getBoundingClientRect() || { top: 0, bottom: view.innerHeight, left: 0, right: view.innerWidth };
    if (allowScroll && scroll && containsPoint(viewport, x, y)) {
      const strip = 52;
      if (y < viewport.top + strip) scroll.scrollTop -= Math.ceil((viewport.top + strip - y) / 3);
      if (y > viewport.bottom - strip) scroll.scrollTop += Math.ceil((y - viewport.bottom + strip) / 3);
      if (state.paged && x < viewport.left + strip) scroll.scrollLeft -= Math.ceil((viewport.left + strip - x) / 3);
      if (state.paged && x > viewport.right - strip) scroll.scrollLeft += Math.ceil((x - viewport.right + strip) / 3);
    }
    if (state.paged) {
      const { width, height } = state.initialRect;
      const key = [x, y, scroll?.scrollLeft, scroll?.scrollTop, viewport.width, viewport.height].join(':');
      if (allowScroll && state.pagePoint?.key === key) return state.pagePoint?.target;
      const page = visibleDropPages?.()?.find(entry => containsPoint(entry.sheet, x, y));
      const target = page ? readPageCandidate(doc, editor, state, page, height) : null;
      state.pagePoint = { key, target, insideSheet: !!page };
      showGhost({ left: x - grabX * width, top: y - grabY * height, width, height }, !!target);
      indicator.hidden = !target;
      if (target) Object.assign(indicator.style, { position: 'fixed', left: page.clipped.left + 'px',
        top: target.line + 'px', width: (page.clipped.right - page.clipped.left) + 'px' });
      return target;
    }
    const rect = root.getBoundingClientRect(), bitmap = picture.getBoundingClientRect();
    const scale = rect.width / (root.offsetWidth || rect.width || 1) || 1;
    const width = bitmap.width || state.initialRect.width, height = bitmap.height || state.initialRect.height;
    const okay = x >= Math.max(rect.left, viewport.left) && x <= Math.min(rect.right, viewport.right) &&
      y >= Math.max(rect.top, viewport.top) && y <= Math.min(rect.bottom, viewport.bottom);
    const unbounded = { left: x - grabX * width, top: y - grabY * height, width, height };
    const placement = !free || !okay ? unbounded : { ...unbounded,
      left: clamp(unbounded.left, rect.left, Math.max(rect.left, rect.right - width)),
      top: clamp(unbounded.top, rect.top, Math.max(rect.top, rect.bottom - height)),
    };
    showGhost(placement, okay);
    const target = okay ? readCandidate(doc, state, free ? placement.top : y, viewport) : null;
    indicator.hidden = free || !target;
    if (!target) return null;
    if (!free) Object.assign(indicator.style, { position: 'fixed', left: rect.left + 'px', top: target.line + 'px', width: rect.width + 'px' });
    return { ...target,
      ...(free ? { position: freeImagePosition(rect, { width, height }, { ...placement, anchorTop: target.line }, scale) } : {}),
    };
  }

  function tick() {
    frame = undefined;
    if (!state?.started) return;
    update(true);
    frame = view.requestAnimationFrame(tick);
  }

  editor.addEventListener('pointerdown', event => {
    const figure = event.target.closest?.(IMAGE_FIGURE_SELECTOR);
    const picture = figure?.firstElementChild;
    if (!figure || picture?.tagName !== 'IMG' || !event.isPrimary || event.button !== 0 || state ||
        event.ctrlKey || event.shiftKey || event.metaKey) return;
    const source = captureFigure(figure, { method: 'drag' });
    const initialRect = picture.getBoundingClientRect();
    if (!source || initialRect.width <= 0 || initialRect.height <= 0) return;
    const wantsFree = !!source.blocks[source.index].image.position || event.altKey;
    state = {
      id: event.pointerId, x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY,
      root: source.root, source, figure, picture, initialRect, free: wantsFree && mayFreePlace(),
      paged: !!editor.closest('.is-paginated'),
      grabX: clamp((event.clientX - initialRect.left) / initialRect.width, 0, 1),
      grabY: clamp((event.clientY - initialRect.top) / initialRect.height, 0, 1),
    };
    event.preventDefault();
  });

  view.addEventListener('pointermove', event => {
    if (!state || event.pointerId !== state.id) return;
    state.x = event.clientX;
    state.y = event.clientY;
    if (!state.started) {
      if (Math.hypot(state.x - state.startX, state.y - state.startY) < 6) return;
      if (!state.source.current()) return void cleanup(event);
      state.started = true;
      state.figure.classList.add('manuscript-image-drag-source');
      if (state.paged) state.figure.classList.add('manuscript-image-drag-source-page');
      if (state.free) {
        state.root.classList.add('manuscript-image-free-drop-surface');
        state.figure.classList.add('manuscript-image-drag-source-free');
      }
      ghost.src = state.picture.getAttribute('src');
      doc.body.append(ghost, indicator);
      try { editor.setPointerCapture?.(state.id); } catch { /* window listeners still track mouse */ }
      describeDrag?.(state.free);
      tick();
    }
    if (event.cancelable) event.preventDefault();
  });

  view.addEventListener('pointerup', event => {
    if (!state || event.pointerId !== state.id) return;
    state.x = event.clientX;
    state.y = event.clientY;
    const target = state.started && state.source.current() ? update(false) : null;
    const ended = cleanup(event);
    if (target && ended.source.current()) commitDrag(ended.source, target);
    else if (ended.started && ended.paged && ended.pagePoint?.insideSheet && ended.source.current()) onPageRefused?.();
  });
  view.addEventListener('pointercancel', cleanup);
  view.addEventListener('blur', () => cleanup());
  editor.addEventListener('lostpointercapture', cleanup);
  doc.addEventListener('keydown', event => {
    if (state?.started && event.key === 'Escape') {
      event.preventDefault();
      event.stopImmediatePropagation();
      cleanup();
    }
  }, true);
  editor.addEventListener('click', event => {
    if (view.performance.now() - lastEnd < 400) {
      event.stopImmediatePropagation();
      event.preventDefault();
      lastEnd = -Infinity;
    }
  }, true);
}
