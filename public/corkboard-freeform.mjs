import { registerTranslation, uiLanguage } from './i18n.mjs';
import { matchShortcut, shortcutById, shortcutDisplay } from './shortcut-registry.mjs';
import { prepareBoardCommand, readBoardCollection, validateBoardCollection, boardCollectionUsage, boardBytes, CREATIVE_CORKBOARD_LIMITS, virtualScenePosition } from './corkboard-creative-model.mjs';
import { CORKBOARD_LIMITS } from './corkboard-model.mjs';
import { RELATION, bounds, itemBox, groupBox, edgePoints, projectBoardGeometry, overviewTransform, cameraReuse } from './corkboard-geometry.mjs';
import {
  CORKBOARD_LOCAL_ROLES as ROLE, CORKBOARD_REFERENCE_KINDS as KIND, corkboardReferenceKey as refKey,
  corkboardNodeKindLabels, corkboardSourceTitleLabels, listCorkboardSources, matchesCorkboardFilter, normalizeCorkboardFilter,
} from './corkboard-sources.mjs';
import { createWindowedList } from './windowed-list.mjs';

const GRID = 16;
const LIMIT = 1_000_000;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.5;
const DRAG_THRESHOLD = 4;
const SUBMENU_EXIT_DELAY = 240;
const SVG = 'http://www.w3.org/2000/svg';
const CELL = 640;
// Include one full Shift+Arrow step in each direction without growing the DOM budgets.
const VIEW_PADDING = 256;
const CAPACITY_LABELS = {
  boards: ['Boards', 'Boards'], nodes: ['Karten', 'Cards'], edges: ['Verbindungen', 'Connections'],
  groups: ['Gruppen', 'Groups'], memberships: ['Gruppenmitglieder', 'Group members'], bytes: ['Bytes', 'Bytes'],
};
const EDGE_LINE = { solid: ['Durchgezogen', 'Solid'], dash: ['Gestrichelt', 'Dashed'], dot: ['Gepunktet', 'Dotted'] };
const EDGE_DIRECTION = { none: ['Keine', 'None'], forward: ['Vorwärts', 'Forward'], both: ['Beide', 'Both'] };
const EDGE_ROUTE = { straight: ['Gerade', 'Straight'], 'horizontal-first': ['Horizontal zuerst', 'Horizontal first'], 'vertical-first': ['Vertikal zuerst', 'Vertical first'] };
const PALETTE = ['#55877b', '#24814d', '#bb5353', '#586ac4', '#9c6b41', '#9268a1', '#b68b36'];
const CARD_TEMPLATES = [
  {
    role: 'thought', label: ['Person', 'Person'], title: ['Gandalf', 'Gandalf'],
    body: ['Rolle: Berater der Gefährten\nMotivation: Den Einen Ring vernichten', 'Role: Adviser to the Fellowship\nMotivation: Destroy the One Ring'],
  },
  {
    role: 'thought', label: ['Ort', 'Place'], title: ['Hogwarts', 'Hogwarts'],
    body: ['Merkmale: Schloss mit beweglichen Treppen', 'Features: A castle with moving staircases'],
  },
  {
    role: 'thought', label: ['Aktion', 'Action'], title: ['Alice folgt dem weißen Kaninchen', 'Alice follows the White Rabbit'],
    body: ['Auslöser: Ein Kaninchen blickt auf seine Taschenuhr.\nFolge: Alice gelangt ins Wunderland.', 'Trigger: A rabbit checks its pocket watch.\nConsequence: Alice reaches Wonderland.'],
  },
  {
    role: 'question', title: ['Wer ist der Hund von Baskerville?', 'What is the Hound of the Baskervilles?'],
    body: ['Welche Spur könnte Sherlock Holmes zuerst verfolgen?', 'Which clue could Sherlock Holmes follow first?'],
  },
  {
    role: 'thought', title: ['Momo und die Zeitdiebe', 'Momo and the time thieves'],
    body: ['Die grauen Herren stehlen den Menschen ihre Zeit.', 'The Men in Grey steal people’s time.'],
  },
  {
    role: 'heading', title: ['Reise zum Mittelpunkt der Erde', 'Journey to the Centre of the Earth'],
    body: ['Die Reise unter der Erde beginnt.', 'The journey underground begins.'],
  },
];
const tr = (de, en) => {
  registerTranslation(de, en);
  return uiLanguage() === 'en' ? en : de;
};
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const svgEl = (tag, attrs) => {
  const node = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
};
const button = (label, run, className = 'quiet-button') => {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', run);
  return node;
};
const withShortcut = (control, id) => {
  control.title = shortcutDisplay(id, uiLanguage());
  control.setAttribute('aria-keyshortcuts', shortcutById(id).keys.join(' '));
  return control;
};
const option = (value, label) => {
  const node = el('option', '', label);
  node.value = value;
  return node;
};
const select = (labels, value) => {
  const node = el('select');
  for (const [key, words] of Object.entries(labels)) node.append(option(key, tr(...words)));
  node.value = value;
  return node;
};
const field = (label, control) => {
  const node = el('label', 'freeform-field');
  if (!control.hasAttribute('aria-label')) control.setAttribute('aria-label', label);
  node.append(el('span', '', label), control);
  return node;
};
const input = (value, maxLength, type = 'text') => {
  const node = el('input', 'user-content');
  node.type = type;
  node.value = value;
  if (maxLength !== undefined) node.maxLength = maxLength;
  return node;
};
const textTarget = (target) => Boolean(target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'));
const cardControl = (target) => textTarget(target) || Boolean(target.closest('button,a[href],label,summary,[role="button"],[draggable="true"]'));
const pairKey = (left, right) => left < right ? left + ':' + right : right + ':' + left;
const numericOrScene = (id) => id?.startsWith('scene:') ? id : Number(id);
const point = (x, y) => ({ x, y });
const center = (box) => point(box.x + box.width / 2, box.y + box.height / 2);
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const overlaps = (a, b) => a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
const translated = (box, dx, dy) => ({ ...box, x: box.x + dx, y: box.y + dy });
const equal = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

function spatialIndex(records) {
  const bins = new Map(), broad = [];
  const cells = (box) => [Math.floor(box.x / CELL), Math.floor(box.y / CELL),
    Math.floor((box.x + box.width) / CELL), Math.floor((box.y + box.height) / CELL)];
  for (const record of records) {
    const [left, top, right, bottom] = cells(record.box);
    if ((right - left + 1) * (bottom - top + 1) > 48) {
      broad.push(record);
      continue;
    }
    for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) {
      const key = x + ':' + y;
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push(record);
    }
  }
  return (view) => {
    const [left, top, right, bottom] = cells(view);
    const result = new Set(broad.filter((record) => overlaps(view, record.box)));
    for (let x = left; x <= right; x++) for (let y = top; y <= bottom; y++) {
      for (const record of bins.get(x + ':' + y) || []) if (overlaps(view, record.box)) result.add(record);
    }
    return result;
  };
}

function listDelta(before, after) {
  const oldById = new Map(before.map((item) => [item.id, item]));
  const newById = new Map(after.map((item) => [item.id, item]));
  const changedIds = [...new Set([...oldById.keys(), ...newById.keys()])].filter((id) => !equal(oldById.get(id), newById.get(id)));
  const formerOrder = before.map((item) => item.id);
  const nextOrder = after.map((item) => item.id);
  const reordered = !equal(formerOrder, nextOrder);
  if (!changedIds.length && !reordered) return null;
  return {
    ids: changedIds,
    before: changedIds.map((id) => oldById.get(id)),
    after: changedIds.map((id) => newById.get(id)),
    ...(reordered ? { formerOrder, nextOrder } : {}),
  };
}

function applyListDelta(items, delta, undo) {
  if (!delta) return items;
  const expected = undo ? delta.after : delta.before;
  const replacement = undo ? delta.before : delta.after;
  const expectedOrder = undo ? delta.nextOrder : delta.formerOrder;
  const order = undo ? delta.formerOrder : delta.nextOrder;
  const records = new Map(items.map((item) => [item.id, item]));
  if (expectedOrder && !equal([...records.keys()], expectedOrder)) throw Error(tr('Die Reihenfolge hat sich geändert.', 'The item order has changed.'));
  for (const [index, id] of delta.ids.entries()) {
    if (!equal(records.get(id), expected[index])) throw Error(tr('Ein geändertes Element stimmt nicht mehr überein.', 'A changed item no longer matches.'));
    if (replacement[index]) records.set(id, replacement[index]);
    else records.delete(id);
  }
  return (order || [...records.keys()]).map((id) => records.get(id));
}

function makeHistory(before, after, boardId, collection) {
  if (collection) {
    const boards = listDelta(before.boards, after.boards);
    return boards && { boards };
  }
  const previous = before.boards.find((board) => board.id === boardId);
  const next = after.boards.find((board) => board.id === boardId);
  const changes = {};
  if (previous.title !== next.title) changes.title = [previous.title, next.title];
  for (const key of ['nodes', 'edges', 'groups']) {
    const delta = listDelta(previous[key], next[key]);
    if (delta) changes[key] = delta;
  }
  return Object.keys(changes).length ? { boardId, ...changes } : null;
}

function applyHistory(graph, history, undo) {
  if (history.boards) return { ...graph, boards: applyListDelta(graph.boards, history.boards, undo) };
  const present = graph.boards.find((board) => board.id === history.boardId);
  if (!present || (history.title && present.title !== history.title[undo ? 1 : 0])) {
    throw Error(tr('Dieses Board hat sich geändert.', 'This board has changed.'));
  }
  const next = { ...present, title: history.title ? history.title[undo ? 0 : 1] : present.title };
  for (const key of ['nodes', 'edges', 'groups']) next[key] = applyListDelta(present[key], history[key], undo);
  return { ...graph, boards: graph.boards.map((board) => board === present ? next : board) };
}

export function createCorkboardFreeform({
  getProject, onCommit, getSources, onOpenSource, onCreateSource, onSceneEdit, onFilterChange, onGrouped,
  onOutput, setNativeFullscreen, onNativeFullscreenChange, toast,
}) {
  const projectPreferences = new WeakMap();
  const cards = new Map();
  const frames = new Map();
  const edgeChoices = new Map();
  let geometry, folded, routesByEdge, matchingMembers, cachedUsage, measuredGraph;
  let overviewDirty = true, overviewProjection;
  let host, project, graph, storedBoard, activeId, allRows, rowsByScene, sources, historyScenes;
  let camera, filterText, selected = new Set(), selectedEdge, selectedGroup, pendingLink, gesture, dragOffset;
  let draggedCardId;
  let snap = false, marqueeTool = false, spacePan = false;
  let lookup, groupsByNode, edgesByNode, nodeIndex, edgeIndex, groupIndex, visibleIds, stagedCount;
  let toolbar, boardSelect, search, status, viewport, plane, cardLayer, groupLayer, svg, staging, tools;
  let menu, dialog, itemList, observer, listeners, fullscreenDisposer, fullscreenMode, fullscreenTransition;
  let frame, busy = false, incarnation = 0, focusBeforeFullscreen, inertSiblings = [];
  let histories = new Map(), cameraSaveTimer, lastCamera, drawnCamera;
  const current = () => graph?.boards.find((board) => board.id === activeId);
  const preferences = () => projectPreferences.get(project);
  const activeHistory = (key = activeId) => {
    if (!histories.has(key)) histories.set(key, { undo: [], redo: [] });
    return histories.get(key);
  };
  const announce = (message) => { if (status) status.textContent = message; };
  const failure = (error) => {
    const message = error?.code === 'BOARD_CAPACITY' && CAPACITY_LABELS[error.resource]
      ? tr('Board-Kapazität überschritten', 'Board capacity exceeded') + ' · ' + tr(...CAPACITY_LABELS[error.resource]) + ' ' + error.used + ' / ' + error.limit
      : error?.message || String(error);
    announce(message);
    toast?.(message);
  };
  const locationSet = (callback) => {
    const expectedHost = host, expectedIncarnation = incarnation;
    requestAnimationFrame(() => { if (host === expectedHost && incarnation === expectedIncarnation) callback(); });
  };
  const listen = (target, event, callback, options) => target.addEventListener(event, callback, { ...options, signal: listeners.signal });
  const rounded = (value, bypass) => clamp(snap && !bypass ? Math.round(value / GRID) * GRID : Math.round(value), -LIMIT, LIMIT);
  const sourceOf = (node) => node.kind === 'reference' ? sources.get(refKey(node.ref)) : undefined;
  const sourceTitle = (source) => source?.title || tr(...corkboardSourceTitleLabels(source));
  const titleOf = (node) => node?.kind === 'local' ? node.title : node ? sourceTitle(sourceOf(node)) : tr('Karte nicht verfügbar', 'Card unavailable');
  const kindOf = (node) => tr(...corkboardNodeKindLabels(node));
  const edgeTitle = (edge) => titleOf(lookup.get(edge.from)) + ' ↔ ' + titleOf(lookup.get(edge.to));

  function getVirtualScenes(board) {
    if (board.mode !== 'scenes') return [];
    const present = new Set(board.nodes.filter((node) => node.managed).map((node) => node.ref.id));
    const firstLayout = !storedBoard;
    let chapterOffset = 0, column = 0, stage = 0, chapterId;
    const virtual = [];
    for (const row of allRows) {
      if (firstLayout && chapterId !== row.chapterId) {
        if (chapterId !== undefined) chapterOffset += Math.max(1, Math.ceil(column / 4)) + 1;
        chapterId = row.chapterId;
        column = 0;
      }
      const offset = firstLayout ? column++ : stage;
      if (present.has(row.sceneId)) continue;
      if (!firstLayout) stage++;
      virtual.push({
        id: 'scene:' + row.sceneId, kind: 'reference', managed: true, staged: !firstLayout,
        ref: { owner: 'book', kind: 'scene', id: row.sceneId },
        ...virtualScenePosition(firstLayout, offset, chapterOffset),
      });
    }
    return virtual;
  }

  function rebuildProjection({ refreshCards = false } = {}) {
    const board = current();
    if (!board) return;
    const projected = getVirtualScenes(board);
    const nodes = [...board.nodes, ...projected];
    lookup = new Map(nodes.map((node) => [node.id, node]));
    groupsByNode = new Map();
    edgesByNode = new Map();
    for (const group of board.groups) for (const id of group.members) groupsByNode.set(id, group);
    for (const edge of board.edges) for (const id of [edge.from, edge.to]) {
      if (!edgesByNode.has(id)) edgesByNode.set(id, []);
      edgesByNode.get(id).push(edge);
    }
    folded = preferences().folds;
    geometry = projectBoardGeometry(nodes, board.groups, board.edges, folded);
    routesByEdge = new Map();
    nodeIndex = spatialIndex(nodes.map((node, order) => ({ node, order, box: geometry.boxes.get(node.id) })));
    groupIndex = spatialIndex(board.groups.map((group) => ({ group, box: geometry.frames.get(group.id) })));
    edgeIndex = spatialIndex(geometry.routes.flatMap((route) => {
      for (const edge of route) routesByEdge.set(edge.id, route);
      const [edge] = route;
      const anchors = edgePoints(edge, geometry.endpoint(edge.from), geometry.endpoint(edge.to));
      return anchors.slice(1).map((end, index) => {
        const start = anchors[index];
        return { route, box: { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(start.x - end.x), height: Math.abs(start.y - end.y) } };
      });
    }));
    stagedCount = projected.filter((node) => node.staged).length;
    selected = new Set([...selected].filter((id) => lookup.has(id)));
    if (!board.edges.some((edge) => edge.id === selectedEdge)) selectedEdge = undefined;
    if (!board.groups.some((group) => group.id === selectedGroup)) selectedGroup = undefined;
    if (selectedGroup) selected = new Set(board.groups.find(group => group.id === selectedGroup).members);
    if (pendingLink !== undefined && geometry.summaries.has(pendingLink)) pendingLink = undefined;
    applyFilter();
    if (refreshCards) {
      const active = document.activeElement?.closest?.('.freeform-card')?.dataset.nodeId;
      clearCards();
      if (active && lookup.has(numericOrScene(active))) locationSet(() => cards.get(numericOrScene(active))?.grip.focus({ preventScroll: true }));
    }
  }

  function applyFilter() {
    const query = normalizeCorkboardFilter(filterText);
    visibleIds = new Set();
    for (const node of lookup.values()) {
      if (node.managed && !rowsByScene.has(node.ref.id)) continue;
      if (matchesCorkboardFilter(node, sourceOf(node), query)) visibleIds.add(node.id);
    }
    matchingMembers = new Map(current().groups.map(group =>
      [group.id, group.members.reduce((count, id) => count + Number(visibleIds.has(id)), 0)]));
    overviewDirty = true;
    if (staging) {
      staging.textContent = stagedCount ? tr('Neue oder noch nicht angeordnete Szenen · Staging-Bereich', 'New or unplaced scenes · staging area') : '';
      staging.hidden = !stagedCount;
    }
    scheduleFrame();
  }

  function clearCards() {
    for (const [id, entry] of cards) removeCard(id, entry);
  }

  function removeCard(id, entry) {
    if (gesture?.type === 'move' && gesture.primary === id) stopGesture(undefined, true);
    entry.element.remove();
    cards.delete(id);
  }

  function refreshSourceCards(previousSources) {
    if (gesture?.type === 'move' && gesture.moved) stopGesture(undefined, true);
    for (const [id, entry] of cards) {
      const node = lookup.get(id);
      if (node.kind !== 'reference') continue;
      const key = refKey(node.ref);
      const before = previousSources.get(key), after = sources.get(key);
      if (equal(before, after)) continue;
      if (entry.refreshScene && Boolean(before) === Boolean(after)) entry.refreshScene();
      else removeCard(id, entry);
    }
    applyFilter();
  }

  function worldAt(clientX, clientY) {
    const box = viewport.getBoundingClientRect();
    return point((clientX - box.left - viewport.clientLeft - camera.panX) / camera.zoom,
      (clientY - box.top - viewport.clientTop - camera.panY) / camera.zoom);
  }

  function viewBox(padding = 0) {
    return {
      x: (-camera.panX - padding) / camera.zoom, y: (-camera.panY - padding) / camera.zoom,
      width: (viewport.clientWidth + 2 * padding) / camera.zoom, height: (viewport.clientHeight + 2 * padding) / camera.zoom,
    };
  }

  function scheduleFrame({ cameraOnly = false } = {}) {
    if (!cameraOnly) drawnCamera = undefined;
    if (!viewport || frame) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (!viewport) return;
      const width = viewport.clientWidth, height = viewport.clientHeight;
      const transform = 'translate(' + camera.panX + 'px, ' + camera.panY + 'px) scale(' + camera.zoom + ')';
      plane.style.transform = transform;
      groupLayer.style.transform = transform;
      if (transform !== lastCamera) {
        lastCamera = transform;
        clearTimeout(cameraSaveTimer);
        cameraSaveTimer = setTimeout(savePreferences, 250);
      }
      const reuse = cameraReuse(drawnCamera, camera, width, height, VIEW_PADDING);
      if (reuse) {
        svg.style.transform = 'translate(' + reuse.x + 'px, ' + reuse.y + 'px) scale(' + reuse.scale + ')';
        drawOverview();
        return;
      }
      svg.style.transform = '';
      drawnCamera = { ...camera, width, height };
      renderCanvas();
    });
  }

  function setZoom(ratio, anchor = center(viewBox())) {
    const zoom = clamp(camera.zoom * ratio, MIN_ZOOM, MAX_ZOOM);
    camera.panX += anchor.x * (camera.zoom - zoom);
    camera.panY += anchor.y * (camera.zoom - zoom);
    camera.zoom = zoom;
    scheduleFrame({ cameraOnly: true });
  }

  function fit(ids = visibleIds) {
    const box = bounds([...ids].map(geometry.endpoint));
    if (!box) return;
    camera.zoom = clamp(Math.min((viewport.clientWidth - 80) / box.width, (viewport.clientHeight - 80) / box.height), MIN_ZOOM, 1.15);
    centerView(box);
  }

  function centerView(box) {
    const focus = center(box);
    camera.panX = viewport.clientWidth / 2 - focus.x * camera.zoom;
    camera.panY = viewport.clientHeight / 2 - focus.y * camera.zoom;
    scheduleFrame();
  }

  function locked(ids) {
    return ids.filter((id) => lookup.get(id)?.locked || groupsByNode.get(id)?.locked);
  }

  function dragBox(id) {
    const box = geometry.endpoint(id);
    if (!box) return undefined;
    return dragOffset?.ids.has(id) ? translated(box, dragOffset.x, dragOffset.y) : box;
  }

  const drawable = id => visibleIds.has(id) && !geometry.summaries.has(id);

  function renderCanvas() {
    const size = viewBox(VIEW_PADDING);
    const all = [...nodeIndex(size)].filter(({ node }) => drawable(node.id));
    const focusId = numericOrScene(document.activeElement?.closest?.('.freeform-card')?.dataset.nodeId);
    const forced = new Set([focusId, selected.values().next().value, gesture?.primary].filter(drawable));
    const middle = center(size);
    if (all.length > 200) {
      const distance = ({ box }) => (box.x + box.width / 2 - middle.x) ** 2 + (box.y + box.height / 2 - middle.y) ** 2;
      all.sort((left, right) => distance(left) - distance(right));
    }
    const drawn = new Map(all.slice(0, 200).map(({ node, order }) => [node.id, order]));
    for (const id of forced) if (!drawn.has(id)) drawn.set(id, lookup.size);
    for (const [id, entry] of cards) {
      if (drawn.has(id)) continue;
      removeCard(id, entry);
    }
    for (const [id, order] of drawn) {
      const node = lookup.get(id), box = dragBox(id);
      if (!cards.has(id)) {
        const entry = cardFor(node);
        cards.set(id, entry);
        cardLayer.append(entry.element);
      }
      const { element, grip, linkButton } = cards.get(id);
      element.style.left = box.x + 'px';
      element.style.top = box.y + 'px';
      element.style.width = box.width + 'px';
      element.style.height = box.height + 'px';
      element.style.zIndex = String(order + 1);
      element.classList.toggle('is-selected', selected.has(id));
      element.classList.toggle('is-link-target', pendingLink !== undefined && pendingLink !== id);
      element.classList.toggle('is-staged', Boolean(node.staged));
      element.classList.toggle('is-locked', Boolean(node.locked || groupsByNode.get(id)?.locked));
      grip.setAttribute('aria-pressed', String(selected.has(id)));
      const linkLabel = pendingLink === id ? tr('Abbrechen', 'Cancel') : tr('Verbinden', 'Connect');
      if (linkButton.textContent !== linkLabel) linkButton.textContent = linkLabel;
    }
    const omitted = all.reduce((count, item) => count + Number(!drawn.has(item.node.id)), 0) + drawEdges(size) + drawGroups(size);
    const detail = omitted ? omitted + ' ' + tr('weitere Objekte in der Objektliste', 'more items in the item list') : '';
    if (tools.condensed.textContent !== detail) tools.condensed.textContent = detail;
    drawOverview();
  }

  function drawEdges(size) {
    const routes = new Set([...edgeIndex(size)].map(record => record.route));
    if (dragOffset) for (const id of dragOffset.ids) for (const edge of edgesByNode.get(id) || []) {
      const route = routesByEdge.get(edge.id);
      if (route) routes.add(route);
    }
    edgeChoices.clear();
    const fragment = document.createDocumentFragment();
    let drawn = 0, omitted = 0;
    const screen = (p) => point(p.x * camera.zoom + camera.panX, p.y * camera.zoom + camera.panY);
    const ordered = [];
    for (const route of routes) {
      const edge = route[0];
      if (geometry.summaries.has(edge.from) || geometry.summaries.has(edge.to)) ordered.push(route);
    }
    for (const route of routes) {
      const edge = route[0];
      if (!geometry.summaries.has(edge.from) && !geometry.summaries.has(edge.to)) ordered.push(route);
    }
    for (const route of ordered) {
      const matching = route.length > 1 ? route.filter(edge => visibleIds.has(edge.from) && visibleIds.has(edge.to)) : route;
      const edge = (selectedEdge && matching.find(item => item.id === selectedEdge)) || matching[0];
      if (!edge || !visibleIds.has(edge.from) || !visibleIds.has(edge.to)) continue;
      if (drawn >= 640 && edge.id !== selectedEdge) { omitted += matching.length; continue; }
      if (matching.length > 1) edgeChoices.set(edge.id, matching);
      drawn++;
      const points = edgePoints(edge, dragBox(edge.from), dragBox(edge.to)).map(screen);
      const path = points.map((p, index) => (index ? 'L' : 'M') + p.x + ' ' + p.y).join(' ');
      const style = RELATION[edge.relation];
      const color = edge.color || style.color;
      const line = edge.line || style.line;
      const direction = edge.direction || style.direction;
      const title = matching.length > 1
        ? matching.length + ' ' + tr('Verbindungen · Einzeln anzeigen', 'connections · View individually')
        : (edge.label ? edge.label + ' · ' : '') + edgeTitle(edge) + ' · ' + tr(...style.label) + ' · ' + tr(...EDGE_DIRECTION[direction]) + ' · ' + color;
      const selectedClass = selectedEdge === edge.id ? ' is-selected' : '';
      const group = svgEl('g', { class: 'freeform-edge' + selectedClass, 'data-edge-id': edge.id });
      const desc = svgEl('title', {});
      desc.textContent = title;
      const lineElement = svgEl('path', { class: 'freeform-link freeform-link-ink', d: path, stroke: color, 'data-edge-id': edge.id, 'aria-label': title });
      lineElement.style.setProperty('--edge-color', color);
      if (line === 'dash' || line === 'dot') lineElement.setAttribute('stroke-dasharray', line === 'dash' ? '9 5' : '2 5');
      group.append(desc,
        svgEl('path', { class: 'freeform-link-halo', d: path }),
        svgEl('path', { class: 'freeform-link-hit', d: path, 'data-edge-id': edge.id }),
        lineElement,
      );
      let forward = direction !== 'none', backward = direction === 'both';
      for (const other of matching) {
        const way = other.direction || RELATION[other.relation].direction;
        if (way === 'none') continue;
        if (way === 'both') { forward = backward = true; break; }
        if (geometry.endpoint(other.from) === geometry.endpoint(edge.from)) forward = true;
        else backward = true;
      }
      if (forward) drawArrow(group, points, color);
      if (backward) drawArrow(group, points.slice().reverse(), color);
      if (matching.length > 1 || (edge.label && (camera.zoom >= 0.55 || edge.id === selectedEdge))) {
        const index = Math.floor((points.length - 1) / 2);
        const left = points[index], right = points[index + 1];
        const label = svgEl('text', { class: 'freeform-edge-label', x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 - 7, 'data-edge-id': edge.id });
        label.textContent = matching.length > 1 ? '×' + matching.length : edge.label;
        group.append(label);
      }
      fragment.append(group);
    }
    if (pendingLink !== undefined && gesture?.type === 'link' && dragBox(pendingLink)) {
      const start = screen(center(dragBox(pendingLink)));
      const end = screen(gesture.point);
      fragment.append(svgEl('path', { class: 'freeform-link is-pending', d: 'M' + start.x + ' ' + start.y + 'L' + end.x + ' ' + end.y }));
    }
    svg.replaceChildren(fragment);
    return omitted;
  }

  function drawArrow(parent, points, color) {
    const end = points.at(-1), previous = points.slice(0, -1).reverse().find((item) => item.x !== end.x || item.y !== end.y);
    if (!previous) return;
    const angle = Math.atan2(end.y - previous.y, end.x - previous.x) * 180 / Math.PI;
    parent.append(svgEl('path', {
      class: 'freeform-edge-arrow', fill: color, d: 'M0 0 L-11 -5 L-8 0 L-11 5 Z',
      transform: 'translate(' + end.x + ' ' + end.y + ') rotate(' + angle + ')',
    }));
  }

  function drawGroups(size) {
    const present = new Set([...groupIndex(size)].map(({ group }) => group));
    if (dragOffset) for (const id of dragOffset.ids) if (groupsByNode.has(id)) present.add(groupsByNode.get(id));
    const drawn = new Set();
    let omitted = 0;
    const ordered = [...present];
    if (ordered.length > 200 && folded.size) ordered.sort((a, b) => Number(folded.has(b.id)) - Number(folded.has(a.id)));
    for (const group of ordered) {
      const count = matchingMembers.get(group.id);
      if (!count) continue;
      const compact = folded.has(group.id);
      let box = geometry.frames.get(group.id);
      if (dragOffset && group.members.some(id => dragOffset.ids.has(id))) {
        box = compact ? translated(box, dragOffset.x, dragOffset.y) : groupBox(group.members.map(dragBox));
      }
      if (!overlaps(box, size)) continue;
      if (drawn.size >= 200 && group.id !== selectedGroup) { omitted++; continue; }
      const id = String(group.id);
      drawn.add(id);
      let frameElement = frames.get(id);
      if (!frameElement) {
        frameElement = el('div', 'freeform-group-frame');
        frameElement.dataset.groupId = id;
        frameElement.append(button(group.name, () => chooseGroup(group.id), 'freeform-group-title'),
          button('', () => toggleGroup(group.id), 'freeform-fold'));
        frames.set(id, frameElement);
        groupLayer.append(frameElement);
      }
      const label = frameElement.firstElementChild;
      const toggle = frameElement.lastElementChild;
      const name = group.name || tr('Gruppe', 'Group');
      const suffix = count === group.members.length ? count : count + '/' + group.members.length;
      const caption = name + (compact ? ' · ' + suffix : '') + (group.locked ? ' · ' + tr('gesperrt', 'locked') : '');
      if (label.textContent !== caption) label.textContent = caption;
      frameElement.classList.toggle('is-folded', compact);
      const glyph = compact ? '+' : '−';
      if (toggle.textContent !== glyph) toggle.textContent = glyph;
      toggle.setAttribute('aria-expanded', String(!compact));
      toggle.title = (compact ? tr('Gruppe ausklappen', 'Expand group') : tr('Gruppe einklappen', 'Collapse group')) + ' · ' + name;
      toggle.setAttribute('aria-label', toggle.title);
      label.setAttribute('aria-pressed', String(selectedGroup === group.id));
      const hidden = group.members.length - count;
      label.title = hidden ? hidden + ' ' + tr('ausgeblendete Karten', 'hidden cards') : group.name;
      frameElement.style.setProperty('--group-color', group.color || '#55877b');
      frameElement.style.left = box.x + 'px';
      frameElement.style.top = box.y + 'px';
      frameElement.style.width = box.width + 'px';
      frameElement.style.height = box.height + 'px';
      frameElement.classList.toggle('is-selected', selectedGroup === group.id);
      frameElement.classList.toggle('is-locked', Boolean(group.locked));
    }
    for (const [id, frameElement] of frames) if (!drawn.has(id)) { frameElement.remove(); frames.delete(id); }
    return omitted;
  }

  function cardFor(node) {
    const card = el('article', 'cork-card freeform-card');
    const id = node.id;
    card.dataset.nodeId = String(id);
    card.dataset.kind = node.kind === 'reference' ? node.ref.kind : node.role;
    if (node.color) card.style.setProperty('--card-color', node.color);
    if (node.kind === 'reference' && node.ref.kind === 'scene') card.dataset.scene = node.ref.id;
    const header = el('div', 'freeform-card-header');
    const grip = button('⠿', (event) => {
      if (event.detail === 0) chooseNode(id, event);
    }, 'freeform-grip');
    grip.title = tr('Ziehen oder mit Pfeiltasten verschieben', 'Drag or move with arrow keys');
    const source = sourceOf(node);
    const subtitle = el('span', 'freeform-chapter-label user-content');
    const refreshLabels = () => {
      const label = titleOf(node);
      card.setAttribute('aria-label', label);
      grip.setAttribute('aria-label', tr('Karte verschieben', 'Move card') + ' · ' + label);
      subtitle.textContent = sourceOf(node)?.subtitle || kindOf(node);
    };
    header.append(grip, subtitle);
    card.append(header);
    const row = node.managed && rowsByScene.get(node.ref.id);
    let refreshScene;
    if (row) {
      const title = input('', 500);
      title.setAttribute('aria-label', tr('Szenentitel', 'Scene title'));
      title.title = tr('Szenentitel im Manuskript bearbeiten', 'Edit scene title in manuscript');
      title.addEventListener('change', () => onSceneEdit?.(rowsByScene.get(node.ref.id), 'title', title.value));
      const synopsis = el('textarea', 'user-content');
      synopsis.maxLength = 50000;
      synopsis.setAttribute('aria-label', tr('Zusammenfassung', 'Synopsis'));
      synopsis.title = tr('Zusammenfassung im Manuskript bearbeiten', 'Edit manuscript synopsis');
      synopsis.addEventListener('change', () => onSceneEdit?.(rowsByScene.get(node.ref.id), 'synopsis', synopsis.value));
      card.append(title, synopsis);
      const metadata = [
        ['pov', tr('POV', 'POV')], ['place', tr('Ort', 'Place')], ['status', tr('Status', 'Status')],
        ['storyline', tr('Handlungsstrang', 'Storyline')], ['tags', tr('Tags', 'Tags')],
      ].map(([key, label]) => ({ key, label, element: el('p', 'card-meta') }));
      card.append(...metadata.map(field => field.element));
      refreshScene = () => {
        const scene = rowsByScene.get(node.ref.id).scene;
        refreshLabels();
        if (document.activeElement !== title && title.value !== (scene.title || '')) title.value = scene.title || '';
        if (document.activeElement !== synopsis && synopsis.value !== (scene.synopsis || '')) synopsis.value = scene.synopsis || '';
        for (const { key, label, element } of metadata) element.textContent = label + ' · ' + (scene[key] || '—');
      };
      refreshScene();
    } else {
      refreshLabels();
      card.append(el('strong', 'freeform-card-title user-content', titleOf(node)));
      const details = node.kind === 'local' ? node.body : node.caption || source?.category;
      if (details) card.append(el('p', 'freeform-card-body user-content', details));
    }
    const actions = el('div', 'freeform-card-actions');
    if (node.kind === 'local') actions.append(button(tr('Bearbeiten', 'Edit'), () => editLocal(id)));
    else if (source) actions.append(button(tr('Öffnen', 'Open'), () => openNode(id)));
    const linkButton = button(tr('Verbinden', 'Connect'), () => toggleLink(id));
    actions.append(linkButton);
    if (row) actions.append(button(tr('Nach vorn', 'Bring to front'), () => restack([id], 'front')),
      button(tr('Nach hinten', 'Send to back'), () => restack([id], 'back')));
    card.append(actions);
    const ignoreSurfaceClick = (event) => cardControl(event.target) || (event.detail > 0 && draggedCardId === id);
    card.addEventListener('click', (event) => {
      if (ignoreSurfaceClick(event) || gesture) return;
      if (pendingLink !== undefined) void connectNodes([pendingLink, id]);
      else {
        chooseNode(id, event);
        grip.focus({ preventScroll: true });
      }
    });
    card.addEventListener('dblclick', (event) => {
      if (ignoreSurfaceClick(event)) return;
      if (node.kind === 'local') editLocal(id);
      else void openNode(id);
    });
    return { element: card, grip, linkButton, refreshScene };
  }

  function chooseNode(id, event = {}) {
    if (!lookup.has(id)) return;
    selectedGroup = undefined;
    selectedEdge = undefined;
    if (event.ctrlKey || event.metaKey) {
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
    } else if (event.shiftKey) selected.add(id);
    else selected = new Set([id]);
    syncActionControls();
    scheduleFrame();
  }

  function chooseGroup(id) {
    const group = current().groups.find((item) => item.id === id);
    if (!group) return;
    selected = new Set(group.members);
    selectedGroup = id;
    selectedEdge = undefined;
    syncActionControls();
    scheduleFrame();
  }

  function toggleGroup(id, focus = true) {
    if (busy || gesture || !current().groups.some(group => group.id === id)) return;
    if (folded.has(id)) folded.delete(id);
    else folded.add(id);
    if (focus) chooseGroup(id);
    rebuildProjection();
    savePreferences();
    syncActionControls();
    if (focus) locationSet(() => frames.get(String(id))?.lastElementChild.focus({ preventScroll: true }));
  }

  function chooseEdge(id) {
    selectedEdge = id;
    selectedGroup = undefined;
    selected.clear();
    syncActionControls();
    scheduleFrame();
  }

  function reveal(id, focus = true) {
    if (!lookup.has(id)) return;
    if (geometry.summaries.has(id)) toggleGroup(geometry.summaries.get(id), false);
    if (!visibleIds.has(id) && filterText) clearBoardFilter();
    chooseNode(id);
    centerView(itemBox(lookup.get(id)));
    if (focus) locationSet(() => cards.get(id)?.grip.focus({ preventScroll: true }));
  }

  async function openNode(id) {
    const expected = incarnation;
    const node = lookup.get(id);
    if (!node || node.kind !== 'reference' || !sourceOf(node)) return;
    if (fullscreenMode) await changeFullscreen(false);
    if (expected === incarnation) onOpenSource?.(node.ref);
  }

  function clearBoardFilter() {
    search.value = '';
    setFilter('');
  }

  function setFilter(filter) {
    filterText = filter;
    preferences().filters.set(activeId, filter);
    onFilterChange?.(filter);
    applyFilter();
  }

  function hit(target) {
    const edge = target.closest?.('[data-edge-id]');
    if (edge) return { edgeId: Number(edge.dataset.edgeId) };
    const card = target.closest?.('.freeform-card');
    if (card) return { nodeId: numericOrScene(card.dataset.nodeId) };
    const group = target.closest?.('.freeform-group-title')?.closest?.('[data-group-id]');
    if (group) return { groupId: Number(group.dataset.groupId) };
    return {};
  }

  function beginGesture(event) {
    if (gesture || event.target.closest('.freeform-overview,.freeform-fold')) return;
    draggedCardId = undefined;
    if (busy || textTarget(event.target)) return;
    const target = hit(event.target);
    const grip = event.target.closest('.freeform-grip');
    if (target.nodeId !== undefined && !grip && cardControl(event.target)) return;
    const left = event.button === 0;
    const pan = event.button === 1 || (left && spacePan);
    if (!left && !pan) return;
    const start = worldAt(event.clientX, event.clientY);
    const background = !Object.keys(target).length && !event.target.closest('button');
    const clearOnClick = background && left && !pan && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey;
    const data = { pointer: event.pointerId, start, clientX: event.clientX, clientY: event.clientY, clearOnClick };
    if (pan) gesture = { ...data, type: 'pan', panX: camera.panX, panY: camera.panY };
    else if (target.edgeId !== undefined) {
      if (edgeChoices.has(target.edgeId)) listItems(edgeChoices.get(target.edgeId));
      else { chooseEdge(target.edgeId); showEdgeInspector(target.edgeId); }
      event.preventDefault();
      return;
    } else if (target.nodeId !== undefined) {
      if (!grip) {
        if (pendingLink !== undefined || event.ctrlKey || event.metaKey) return;
        // Keep the original click and double-click target until movement identifies a drag.
        gesture = { ...data, type: 'move', primary: target.nodeId, surface: event.target, additive: event.shiftKey };
        event.target.setPointerCapture(event.pointerId);
        return;
      }
      if (pendingLink !== undefined) {
        void connectNodes([pendingLink, target.nodeId]);
        event.preventDefault();
        return;
      }
      if (!selected.has(target.nodeId) || event.ctrlKey || event.metaKey || event.shiftKey) chooseNode(target.nodeId, event);
      grip.focus({ preventScroll: true });
      if (!selected.has(target.nodeId) || event.ctrlKey || event.metaKey) return;
      gesture = { ...data, type: 'move', ids: [...selected], primary: target.nodeId, moved: false };
    } else if (target.groupId !== undefined) {
      chooseGroup(target.groupId);
      event.target.closest('.freeform-group-title').focus({ preventScroll: true });
      gesture = { ...data, type: 'move', ids: [...selected], primary: [...selected][0], moved: false };
    } else if (event.target.closest('button')) return;
    else if (pendingLink !== undefined) gesture = { ...data, type: 'link', point: start };
    else if (event.shiftKey || marqueeTool) gesture = { ...data, type: 'marquee', point: start, additive: event.shiftKey };
    else gesture = { ...data, type: 'pan', panX: camera.panX, panY: camera.panY };
    viewport.setPointerCapture(event.pointerId);
    if (background) viewport.focus({ preventScroll: true });
    event.preventDefault();
  }

  function moveGesture(event) {
    if (gesture?.pointer !== event.pointerId) return;
    const x = event.clientX - gesture.clientX, y = event.clientY - gesture.clientY;
    if (gesture.clearOnClick && !gesture.moved) {
      if (Math.hypot(x, y) < DRAG_THRESHOLD) return;
      gesture.moved = true;
    }
    const world = worldAt(event.clientX, event.clientY);
    if (gesture.type === 'pan') {
      camera.panX = gesture.panX + x;
      camera.panY = gesture.panY + y;
    } else if (gesture.type === 'move') {
      if (!gesture.moved && Math.hypot(x, y) < DRAG_THRESHOLD) return;
      if (!gesture.moved && gesture.surface) {
        const card = cards.get(gesture.primary);
        draggedCardId = gesture.primary;
        if (!selected.has(gesture.primary)) chooseNode(gesture.primary, { shiftKey: gesture.additive });
        gesture.ids = [...selected];
        card?.grip.focus({ preventScroll: true });
      }
      if (!gesture.moved && locked(gesture.ids).length) {
        announce(tr('Gesperrte Karten oder Gruppen lassen sich erst nach dem Entsperren verschieben.', 'Unlock locked cards or groups before moving them.'));
        stopGesture(event, true);
        return;
      }
      gesture.moved = true;
      const primary = lookup.get(gesture.primary);
      dragOffset = {
        x: rounded(primary.x + world.x - gesture.start.x, event.shiftKey) - primary.x,
        y: rounded(primary.y + world.y - gesture.start.y, event.shiftKey) - primary.y,
        ids: new Set(gesture.ids),
      };
    } else {
      gesture.point = world;
      if (gesture.type === 'marquee') {
        const box = marqueeBounds(gesture);
        const marquee = tools.marquee;
        marquee.hidden = false;
        marquee.style.left = box.x * camera.zoom + camera.panX + 'px';
        marquee.style.top = box.y * camera.zoom + camera.panY + 'px';
        marquee.style.width = box.width * camera.zoom + 'px';
        marquee.style.height = box.height * camera.zoom + 'px';
      }
    }
    scheduleFrame({ cameraOnly: gesture.type === 'pan' });
  }

  function marqueeBounds(data) {
    return {
      x: Math.min(data.start.x, data.point.x), y: Math.min(data.start.y, data.point.y),
      width: Math.abs(data.start.x - data.point.x), height: Math.abs(data.start.y - data.point.y),
    };
  }

  function stopGesture(event, canceled = false) {
    if (!gesture || (event && gesture.pointer !== event.pointerId)) return;
    const data = gesture;
    gesture = undefined;
    tools.marquee.hidden = true;
    const captureTarget = data.surface || viewport;
    if (captureTarget.hasPointerCapture(data.pointer)) captureTarget.releasePointerCapture(data.pointer);
    if (data.type === 'move') void finishMove(canceled);
    if (!canceled) {
      const backgroundClick = data.clearOnClick && !data.moved && event &&
        Math.hypot(event.clientX - data.clientX, event.clientY - data.clientY) < DRAG_THRESHOLD;
      if (backgroundClick) {
        if (pendingLink !== undefined) cancelLink();
        selectMany([]);
      } else if (data.type === 'link' && event) {
        const target = document.elementFromPoint(event.clientX, event.clientY);
        const id = target && hit(target).nodeId;
        if (id !== undefined && id !== null) void connectNodes([pendingLink, id]);
      } else if (data.type === 'marquee') {
        selectMany(idsInBox(marqueeBounds(data)), data.additive);
      }
    }
    scheduleFrame();
  }

  function selectMany(ids, additive = false) {
    if (!additive) selected.clear();
    selectedGroup = undefined;
    selectedEdge = undefined;
    const ordered = ids.map((id) => lookup.get(id)).filter(Boolean).sort((a, b) => a.y - b.y || a.x - b.x || String(a.id).localeCompare(String(b.id), 'en', { numeric: true }));
    for (const node of ordered) selected.add(node.id);
    syncActionControls();
    scheduleFrame();
  }


  function materialize(ids = []) {
    const board = current();
    const virtual = getVirtualScenes(board);
    const wanted = new Set(ids);
    const added = virtual.filter((node) => !storedBoard || wanted.has(node.id));
    const mapping = new Map();
    if (!added.length) return { base: graph, mapping };
    let nextId = graph.nextId;
    const records = added.map(({ id, staged, ...node }) => {
      const persistentId = nextId++;
      mapping.set(id, persistentId);
      return { id: persistentId, ...node };
    });
    const boards = graph.boards.map((entry) => entry === board ? { ...entry, nodes: [...entry.nodes, ...records] } : entry);
    return { base: { ...graph, nextId, boards }, mapping };
  }

  function trimHistory() {
    const entries = [...histories.values()].flatMap((history) => ['undo', 'redo'].flatMap((side) =>
      history[side].map((item) => ({ history, side, item }))));
    let bytes = entries.reduce((sum, entry) => sum + entry.item.bytes, 0);
    entries.sort((a, b) => a.item.time - b.item.time);
    while (entries.length > 100 || bytes > 8 * 1024 * 1024) {
      const { history, side, item } = entries.shift();
      history[side].splice(history[side].indexOf(item), 1);
      bytes -= item.bytes;
    }
  }

  async function commit(candidate, message) {
    if (busy || !onCommit || getProject() !== project) return false;
    const expected = incarnation;
    busy = true;
    syncActionControls();
    try {
      const result = await onCommit(candidate);
      if (incarnation !== expected || getProject() !== project) return false;
      if (!result) {
        announce(tr('Boardänderung abgebrochen oder nicht gespeichert.', 'Board change canceled or not saved.'));
        return false;
      }
      graph = candidate;
      storedBoard = getProject()?.workspace?.corkboard;
      if (!current()) selectBoard(candidate.boards.find((board) => board.mode === 'scenes').id);
      else {
        rebuildProjection({ refreshCards: true });
        syncBoardControls();
      }
      announce(message);
      return true;
    } catch (error) {
      if (expected === incarnation) failure(error);
      return false;
    } finally {
      if (expected === incarnation) {
        busy = false;
        syncActionControls();
      }
    }
  }

  async function execute(prepare, {
    ids = [], message = tr('Board gespeichert.', 'Board saved.'), collection = false, afterCommit,
  } = {}) {
    if (busy || !current()) return false;
    const expected = incarnation, boardId = activeId, selectedBefore = [...selected];
    try {
      const { base, mapping } = materialize(ids);
      const remap = (id) => mapping.get(id) ?? id;
      // First-time starter cards are the compatible baseline. Staging insertions belong to the undoable action.
      const before = storedBoard ? graph : base;
      const next = prepare(base, remap);
      if (!next || equal(before, next)) return false;
      const delta = makeHistory(before, next, boardId, collection);
      if (!delta) return false;
      const bytes = new TextEncoder().encode(JSON.stringify(delta)).length;
      if (bytes > 8 * 1024 * 1024) {
        announce(tr('Diese Änderung überschreitet das Rückgängig-Limit.', 'This change exceeds the undo limit.'));
        return false;
      }
      if (!await commit(next, message) || expected !== incarnation) return false;
      const history = activeHistory(collection ? 'collection' : boardId);
      history.undo.push({ delta, bytes, time: performance.now() });
      history.redo = [];
      trimHistory();
      if (activeId === boardId && !selectedGroup) selected = new Set(selectedBefore.map(remap).filter((id) => lookup.has(id)));
      afterCommit?.(next, remap);
      syncActionControls();
      scheduleFrame();
      return true;
    } catch (error) {
      if (expected === incarnation) failure(error);
      return false;
    }
  }

  function command(kind, args, options = {}) {
    const id = activeId;
    return execute((base, remap) => prepareBoardCommand(base, {
      boardId: id, kind, args: typeof args === 'function' ? args(remap) : args,
    }).graph, options);
  }

  async function applyUndo(undo, key = activeId) {
    if (busy) return;
    const history = activeHistory(key);
    const from = undo ? history.undo : history.redo;
    const to = undo ? history.redo : history.undo;
    const entry = from.at(-1);
    if (!entry) return;
    try {
      const candidate = validateBoardCollection(applyHistory(graph, entry.delta, undo));
      const message = undo ? tr('Boardänderung rückgängig gemacht.', 'Board change undone.') : tr('Boardänderung wiederhergestellt.', 'Board change redone.');
      if (!await commit(candidate, message)) return;
      from.pop();
      to.push(entry);
      if (key === 'collection' && !current()) selectBoard(candidate.boards[0].id);
      else if (key === 'collection' && entry.delta.boards) {
        const retained = new Set((undo ? entry.delta.boards.after : entry.delta.boards.before).filter(Boolean).map((board) => board.id));
        const opened = (undo ? entry.delta.boards.before : entry.delta.boards.after).find((board) => board && !retained.has(board.id));
        if (opened) selectBoard(opened.id);
      }
      syncActionControls();
    } catch (error) {
      failure(error);
    }
  }

  async function finishMove(canceled) {
    const offset = dragOffset;
    if (!offset) return;
    try {
      if (canceled || (!offset.x && !offset.y)) return;
      const ids = [...offset.ids];
      if (locked(ids).length) return announce(tr('Entsperre die betroffenen Karten und Gruppen zuerst.', 'Unlock the affected cards and groups first.'));
      // Keep drawing the preview until the asynchronous commit replaces the geometry or declines the move.
      await command('move-nodes', (remap) => ({ nodeIds: ids.map(remap), dx: offset.x, dy: offset.y }),
        { ids, message: tr('Karten verschoben.', 'Cards moved.') });
    } finally {
      if (dragOffset === offset) {
        dragOffset = undefined;
        scheduleFrame();
      }
    }
  }

  function restack(ids, to) {
    if (locked(ids).length) return announce(tr('Entsperre die betroffenen Karten und Gruppen zuerst.', 'Unlock the affected cards and groups first.'));
    return command('restack-nodes', (remap) => ({ nodeIds: ids.map(remap), to }), { ids });
  }

  function toggleLink(id) {
    if (pendingLink === id) return cancelLink();
    if (pendingLink !== undefined) return void connectNodes([pendingLink, id]);
    pendingLink = id;
    chooseNode(id);
    announce(tr('Wähle die zweite Karte auf dem Board oder in der Objektliste.', 'Choose the second card on the board or in the item list.'));
  }

  function cancelLink() {
    pendingLink = undefined;
    syncActionControls();
    scheduleFrame();
    announce(tr('Verbindung abgebrochen.', 'Connection canceled.'));
  }

  function selectedPairs(ids, mode) {
    const existing = new Map(current().edges.map((edge) => [pairKey(edge.from, edge.to), edge.id]));
    const pairs = ids.slice(1).map((id, index) => ({
      from: ids[mode === 'chain' ? index : 0],
      to: id,
    }));
    return { pairs, added: pairs.filter(({ from, to }) => !existing.has(pairKey(from, to))), existing };
  }

  function connectNodes(ids) {
    ids = [...new Set(ids)].filter((id) => lookup.has(id));
    if (ids.length < 2) {
      announce(tr('Wähle mindestens zwei verschiedene Karten.', 'Choose at least two different cards.'));
      return;
    }
    pendingLink = undefined;
    if (ids.length > 2) return connectPreview(ids);
    const result = selectedPairs(ids, 'star');
    if (!result.added.length) {
      const id = result.existing.get(pairKey(...ids));
      chooseEdge(id);
      showEdgeInspector(id);
      return;
    }
    return saveConnections(result.added);
  }

  function saveConnections(pairs, style) {
    if (pairs.length > 100) {
      announce(tr('Ein Vorgang kann höchstens 100 neue Verbindungen anlegen.', 'One operation can create up to 100 new connections.'));
      return;
    }
    const ids = [...new Set(pairs.flatMap(({ from, to }) => [from, to]))];
    return command('connect-edges', (remap) => ({
      edges: pairs.map(({ from, to }) => ({ from: remap(from), to: remap(to), ...(style || {}) })),
    }), {
      ids, message: pairs.length + ' ' + tr('Verbindungen angelegt.', 'connections created.'),
      afterCommit: (_graph, remap) => {
        if (pairs.length !== 1) return;
        const edge = current().edges.find((entry) => pairKey(entry.from, entry.to) === pairKey(remap(pairs[0].from), remap(pairs[0].to)));
        if (edge) chooseEdge(edge.id);
      },
    });
  }

  function connectPreview(originalOrder) {
    const order = [...originalOrder];
    const { form, close } = modal(tr('Verbindungen prüfen', 'Review connections'), 'freeform-connect-preview');
    const mode = select({ star: ['Stern', 'Star'], chain: ['Kette', 'Chain'] }, 'star');
    const relation = select(Object.fromEntries(Object.entries(RELATION).map(([key, style]) => [key, style.label])), 'association');
    const direction = select(EDGE_DIRECTION, 'none');
    const color = colorField('');
    const rowOrder = el('ol', 'freeform-ordered-selection');
    const preview = el('ol', 'freeform-ordered-selection');
    const status = el('p', 'freeform-preview-count');
    status.setAttribute('role', 'status');
    const submit = formSubmit(tr('Verbindungen anlegen', 'Create connections'));
    const redraw = () => {
      const result = selectedPairs(order, mode.value);
      const parts = result.added.length + ' ' + tr('neu', 'new') + ' · ' + (result.pairs.length - result.added.length) + ' ' + tr('vorhanden', 'existing');
      status.textContent = parts + (result.added.length > 100 ? ' · ' + tr('Höchstens 100 neue Verbindungen pro Vorgang.', 'Up to 100 new connections per operation.') : '');
      submit.disabled = !result.added.length || result.added.length > 100;
      preview.replaceChildren(...result.pairs.slice(0, 100).map(({ from, to }) => el('li', 'user-content', titleOf(lookup.get(from)) + ' → ' + titleOf(lookup.get(to)))));
    };
    const rebuildOrder = (focusIndex) => {
      const items = order.slice(0, 101).map((id, index) => {
        const row = el('li', 'freeform-order-item');
        const controls = el('span', 'freeform-inline');
        const up = button('↑', () => {
          [order[index - 1], order[index]] = [order[index], order[index - 1]];
          rebuildOrder(index - 1);
        });
        const down = button('↓', () => {
          [order[index + 1], order[index]] = [order[index], order[index + 1]];
          rebuildOrder(index + 1);
        });
        up.setAttribute('aria-label', tr('In Auswahl nach oben', 'Move up in selection'));
        down.setAttribute('aria-label', tr('In Auswahl nach unten', 'Move down in selection'));
        up.disabled = index === 0;
        down.disabled = index === order.length - 1;
        controls.append(up, down);
        row.append(el('span', 'user-content', (index === 0 ? tr('Primär', 'Primary') + ' · ' : '') + titleOf(lookup.get(id))), controls);
        return row;
      });
      rowOrder.replaceChildren(...items);
      if (focusIndex !== undefined) rowOrder.children[focusIndex]?.querySelector('button:not(:disabled)')?.focus();
      redraw();
    };
    mode.addEventListener('change', redraw);
    relation.addEventListener('change', () => { direction.value = RELATION[relation.value].direction; });
    form.append(field(tr('Anordnung', 'Pattern'), mode), field(tr('Beziehung', 'Relation'), relation),
      field(tr('Pfeilrichtung', 'Direction'), direction), color.element,
      el('h3', '', tr('Auswahlreihenfolge', 'Selection order')), rowOrder, status,
      el('h3', '', tr('Verbindungsvorschau', 'Connection preview')), preview,
      actions(close, submit));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const result = selectedPairs(order, mode.value);
      if (!result.added.length || result.added.length > 100) return;
      close();
      void saveConnections(result.added, {
        relation: relation.value,
        ...(direction.value !== 'none' || RELATION[relation.value].direction !== 'none' ? { direction: direction.value } : {}),
        ...(color.control.value ? { color: color.control.value } : {}),
      });
    });
    rebuildOrder();
  }

  function editGroup(ids = [...selected], groupId = selectedGroup) {
    const previous = current().groups.find((item) => item.id === groupId);
    if (!previous && ids.length < 2) {
      announce(tr('Wähle mindestens zwei Karten für eine Gruppe.', 'Choose at least two cards for a group.'));
      return;
    }
    const transfers = previous ? [] : [...new Set(ids.map((id) => groupsByNode.get(id)).filter(Boolean))];
    if (transfers.some((group) => group.locked)) return announce(tr('Entsperre die betroffenen Gruppen zuerst.', 'Unlock the affected groups first.'));
    const { form, close } = modal(previous ? tr('Gruppe bearbeiten', 'Edit group') : tr('Gruppe anlegen', 'Create group'));
    const name = input(previous?.name || '', 240);
    name.required = true;
    name.autofocus = true;
    const color = colorField(previous?.color);
    form.append(field(tr('Gruppenname', 'Group name'), name), color.element);
    if (transfers.length) form.append(el('p', 'helper', tr('Bereits gruppierte Karten wechseln aus diesen Gruppen in die neue Gruppe.', 'Already grouped cards will move from these groups to the new group.')),
      el('p', 'user-content', transfers.map((group) => group.name).join(', ')));
    form.append(actions(close, formSubmit(tr('Speichern', 'Save'))));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = name.value.trim();
      if (!value) return name.focus();
      close();
      if (previous) {
        const patch = { name: value, color: color.control.value || undefined };
        void command('update-group', { groupId, patch }, { afterCommit: () => chooseGroup(groupId) });
        return;
      }
      const boardId = activeId;
      void execute((base, remap) => {
        return prepareBoardCommand(base, {
          boardId, kind: transfers.length ? 'regroup-nodes' : 'create-group',
          args: { nodeIds: ids.map(remap), name: value, color: color.control.value || undefined },
        }).graph;
      }, { ids, afterCommit: () => chooseGroup(current().groups.at(-1).id), message: tr('Gruppe angelegt.', 'Group created.') });
    });
  }

  function mergeGroups() {
    const groups = current().groups;
    const available = groups.filter(group => !group.locked && group.members.every(id => !lookup.get(id).locked));
    if (available.length < 2) return announce(tr('Entsperre zuerst mindestens zwei Gruppen und ihre Karten.', 'Unlock at least two groups and their cards first.'));
    const { form, close, binding } = modal(tr('Gruppen zusammenführen', 'Merge groups'));
    const target = el('select'), source = el('select');
    const name = group => (group.name || tr('Gruppe', 'Group')) + ' · ' + group.members.length + ' (#' + group.id + ')';
    target.append(...available.map(group => option(group.id, name(group))));
    if (available.some(group => group.id === selectedGroup)) target.value = String(selectedGroup);
    source.multiple = true;
    source.size = Math.min(7, available.length - 1);
    const preview = el('div', 'helper');
    preview.setAttribute('role', 'status');
    const submit = formSubmit(tr('Zusammenführen', 'Merge'));
    const ids = () => [...source.selectedOptions].map(item => Number(item.value));
    const updateCount = () => {
      const selectedGroups = new Set([Number(target.value), ...ids()]);
      const count = available.reduce((sum, group) => sum + (selectedGroups.has(group.id) ? group.members.length : 0), 0);
      preview.textContent = selectedGroups.size + ' ' + tr('Gruppen', 'groups') + ' · ' + count + ' ' + tr('Karten', 'cards');
      submit.disabled = selectedGroups.size < 2;
    };
    const updateSources = () => {
      source.replaceChildren(...available.filter(group => group.id !== Number(target.value)).map(group => option(group.id, name(group))));
      source.selectedIndex = 0;
      updateCount();
    };
    target.addEventListener('change', updateSources);
    source.addEventListener('change', updateCount);
    updateSources();
    form.append(field(tr('Zielgruppe mit Name und Farbe', 'Keep group name and color'), target),
      field(tr('Weitere Gruppen (Strg für Mehrfachauswahl)', 'Additional groups (Ctrl for multiple)'), source), preview,
      el('p', 'helper', tr('Karten, Texte und Verbindungen bleiben erhalten. Gesperrte Gruppen und Karten sind ausgenommen.',
        'Cards, text and connections are preserved. Locked groups and cards are excluded.')), actions(close, submit));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const targetGroupId = Number(target.value), sourceGroupIds = ids();
      if (busy || !sourceGroupIds.length || binding.incarnation !== incarnation || binding.boardId !== activeId || groups !== current().groups) return;
      close();
      void command('merge-groups', { targetGroupId, sourceGroupIds }, {
        message: tr('Gruppen zusammengeführt.', 'Groups merged.'),
        afterCommit: () => { chooseGroup(targetGroupId); fit(selected); },
      });
    });
  }

  function ungroup() {
    const group = current().groups.find((item) => item.id === selectedGroup);
    const common = group || ([...selected][0] !== undefined ? groupsByNode.get([...selected][0]) : undefined);
    if (!common) return;
    if (common.locked) return announce(tr('Entsperre die Gruppe zuerst.', 'Unlock the group first.'));
    return command('ungroup', { groupId: common.id }, { message: tr('Gruppe aufgelöst.', 'Group dissolved.') });
  }

  function duplicateSelection(ids = [...selected]) {
    if (!ids.length) return;
    const included = new Set(ids);
    const omitted = current().edges.filter(({ from, to }) => included.has(from) !== included.has(to)).length;
    const run = () => command('duplicate-nodes', (remap) => ({ nodeIds: ids.map(remap) }), {
      ids, message: tr('Auswahl dupliziert.', 'Selection duplicated.'),
      afterCommit: () => selectMany(current().nodes.slice(-ids.length).map((node) => node.id)),
    });
    if (!omitted) return run();
    confirmAction(tr('Auswahl duplizieren?', 'Duplicate selection?'),
      omitted + ' ' + tr('Verbindungen zu Karten außerhalb der Auswahl werden ausgelassen.', 'connections to cards outside the selection will be omitted.'),
      tr('Duplizieren', 'Duplicate'), run);
  }

  function deleteSelection(ids = [...selected]) {
    if (!ids.length) return;
    if (locked(ids).length) return announce(tr('Entsperre betroffene Karten und Gruppen zuerst.', 'Unlock all affected cards and groups first.'));
    const included = new Set(ids);
    const incident = current().edges.filter(({ from, to }) => included.has(from) || included.has(to)).length;
    const managed = ids.filter((id) => lookup.get(id)?.managed).length;
    const persisted = ids.filter((id) => typeof id === 'number');
    if (!persisted.length) return;
    const summary = persisted.length + ' ' + tr('Karten', 'cards') + ' · ' + incident + ' ' + tr('Verbindungen', 'connections') +
      (managed ? ' · ' + managed + ' ' + tr('Szenen zurück in den Staging-Bereich', 'scenes returned to staging') : '');
    confirmAction(tr('Auswahl vom Board entfernen?', 'Remove selection from the board?'), summary, tr('Entfernen', 'Remove'),
      () => command('remove-nodes', { nodeIds: persisted }, { ids: persisted, message: tr('Karten vom Board entfernt.', 'Cards removed from the board.') }));
  }


  function formSubmit(label) {
    const submit = el('button', 'primary-button', label);
    submit.type = 'submit';
    return submit;
  }

  function actions(close, ...buttons) {
    const row = el('div', 'modal-actions freeform-modal-actions');
    row.append(button(tr('Abbrechen', 'Cancel'), close), ...buttons);
    return row;
  }

  function modal(title, className) {
    closeMenu(false);
    const returnFocus = document.activeElement;
    if (dialog?.open) dialog.close();
    const instance = el('dialog', ['freeform-dialog', className].filter(Boolean).join(' '));
    const heading = el('h2', '', title);
    heading.id = 'freeform-dialog-title';
    instance.setAttribute('aria-labelledby', heading.id);
    const form = el('form', 'freeform-dialog-form');
    const close = () => { if (instance.open) instance.close(); };
    const header = el('div', 'modal-header');
    const dismiss = button('×', close, 'icon-button');
    dismiss.setAttribute('aria-label', tr('Schließen', 'Close'));
    header.append(heading, dismiss);
    instance.append(header, form);
    const binding = { project, boardId: activeId, incarnation };
    dialog = instance;
    host.append(instance);
    instance.addEventListener('close', () => {
      instance.remove();
      if (dialog !== instance) return;
      dialog = undefined;
      if (binding.incarnation === incarnation && returnFocus?.isConnected && !host?.querySelector('dialog[open]')) {
        returnFocus.focus({ preventScroll: true });
      }
    }, { once: true });
    instance.showModal();
    locationSet(() => {
      if (dialog !== instance || !instance.open) return;
      const target = form.querySelector('[autofocus], input:not([type="hidden"]), select, textarea, button:not(:disabled)');
      target?.focus({ preventScroll: true });
    });
    return { form, close, binding };
  }

  function confirmAction(title, message, label, run) {
    const { form, close } = modal(title);
    form.append(el('p', '', message), actions(close, formSubmit(label)));
    form.querySelector('button').autofocus = true;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      close();
      void run();
    });
  }

  function colorField(value, defaultColor = '') {
    const control = input(value || '', 7);
    control.pattern = '#[0-9A-Fa-f]{6}';
    control.placeholder = defaultColor || '#RRGGBB';
    control.spellcheck = false;
    const element = field(tr('Farbe · Hexwert', 'Color · hex value'), control);
    const palette = el('span', 'freeform-palette');
    for (const color of PALETTE) {
      const swatch = button(color, () => { control.value = color; });
      swatch.setAttribute('aria-label', tr('Farbe', 'Color') + ' ' + color);
      swatch.classList.add('freeform-swatch');
      swatch.style.setProperty('--swatch', color);
      palette.append(swatch);
    }
    palette.append(button(tr('Standard', 'Default'), () => { control.value = ''; }));
    element.append(palette);
    return { element, control };
  }

  function editLocal(id, anchor, template) {
    const existing = lookup.get(id);
    if (existing && (existing.kind !== 'local' || locked([id]).length)) {
      announce(tr('Entsperre die Karte zuerst.', 'Unlock the card first.'));
      return;
    }
    const titleText = existing ? tr('Karte bearbeiten', 'Edit card') :
      tr('Karte anlegen', 'Create card') + ' · ' + tr(...(template.label || ROLE[template.role]));
    const { form, close } = modal(titleText, 'freeform-creative-inspector');
    const title = input(existing?.title || '', 240);
    title.required = true;
    title.autofocus = true;
    const role = existing && select(ROLE, existing.role);
    const body = el('textarea', 'user-content');
    body.rows = 5;
    body.maxLength = 8000;
    body.value = existing?.body ?? '';
    if (template) {
      title.placeholder = tr(...template.title);
      body.placeholder = tr(...template.body);
    }
    const color = colorField(existing?.color);
    if (role) form.append(field(tr('Kartentyp', 'Card type'), role));
    form.append(field(tr('Titel', 'Title'), title), field(tr('Text', 'Text'), body),
      color.element, actions(close, formSubmit(tr('Speichern', 'Save'))));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const value = title.value.trim();
      if (!value) return title.focus();
      const patch = { title: value, role: role?.value ?? template.role, body: body.value, color: color.control.value || undefined };
      close();
      if (existing) void command('update-node', { nodeId: id, patch });
      else void command('insert-node', { node: { ...anchor, ...patch } }, {
        message: tr('Karte eingefügt.', 'Card inserted.'),
        afterCommit: () => {
          const inserted = current().nodes.at(-1);
          chooseNode(inserted.id);
          locationSet(() => cards.get(inserted.id)?.grip.focus({ preventScroll: true }));
        },
      });
    });
  }

  function editReference(id) {
    const existing = lookup.get(id);
    if (!existing || existing.kind !== 'reference') return;
    if (locked([id]).length) return announce(tr('Entsperre die Karte zuerst.', 'Unlock the card first.'));
    const { form, close } = modal(tr('Referenzkarte bearbeiten', 'Edit reference card'), 'freeform-creative-inspector');
    const caption = input(existing.caption || '', 240);
    const shade = colorField(existing.color);
    form.append(el('p', 'user-content', titleOf(existing)), field(tr('Kartenbeschriftung', 'Card caption'), caption),
      shade.element, actions(close, formSubmit(tr('Speichern', 'Save'))));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      close();
      void command('update-node', (remap) => ({
        nodeId: remap(id), patch: { caption: caption.value || undefined, color: shade.control.value || undefined },
      }), { ids: [id] });
    });
  }

  function showEdgeInspector(id = selectedEdge) {
    const edge = current().edges.find((item) => item.id === id);
    if (!edge) return;
    const { form, close } = modal(tr('Verbindung bearbeiten', 'Edit connection'), 'freeform-creative-inspector freeform-connection-controls');
    const relation = select(Object.fromEntries(Object.entries(RELATION).map(([name, style]) => [name, style.label])), edge.relation);
    const label = input(edge.label || '', 160);
    const line = select(EDGE_LINE, edge.line || RELATION[edge.relation].line);
    const direction = select(EDGE_DIRECTION, edge.direction || RELATION[edge.relation].direction);
    const route = select(EDGE_ROUTE, edge.route || 'straight');
    const color = colorField(edge.color, RELATION[edge.relation].color);
    const endpointHeading = el('p', 'user-content', edgeTitle(edge));
    const sourceSelect = (value) => {
      const control = el('select');
      const sorted = [...lookup.values()].filter((node) => !node.managed || rowsByScene.has(node.ref.id)).sort((left, right) => titleOf(left).localeCompare(titleOf(right)));
      if (!sorted.some((node) => node.id === value) && lookup.has(value)) sorted.unshift(lookup.get(value));
      for (const node of sorted) control.append(option(node.id, titleOf(node) + ' · ' + kindOf(node)));
      control.value = String(value);
      return control;
    };
    const from = sourceSelect(edge.from), to = sourceSelect(edge.to);
    const reverse = button(tr('Richtung umkehren', 'Reverse direction'), () => {
      const previous = from.value;
      from.value = to.value;
      to.value = previous;
      const fromNode = lookup.get(numericOrScene(from.value)), toNode = lookup.get(numericOrScene(to.value));
      endpointHeading.textContent = titleOf(fromNode) + ' ↔ ' + titleOf(toNode);
    });
    relation.addEventListener('change', () => {
      const style = RELATION[relation.value];
      line.value = style.line;
      direction.value = style.direction;
      color.control.placeholder = style.color;
    });
    const remove = button(tr('Verbindung entfernen', 'Remove connection'), () => {
      close();
      void removeConnection(id);
    }, 'quiet-button danger-text');
    form.append(endpointHeading, field(tr('Erstes Ende', 'First endpoint'), from), field(tr('Zweites Ende', 'Second endpoint'), to),
      field(tr('Beziehung', 'Relation'), relation), field(tr('Beschriftung', 'Label'), label),
      field(tr('Linienmuster', 'Line pattern'), line), field(tr('Pfeilrichtung', 'Direction'), direction), reverse,
      field(tr('Linienführung', 'Route'), route), color.element, actions(close, remove, formSubmit(tr('Speichern', 'Save'))));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const ids = [numericOrScene(from.value), numericOrScene(to.value)];
      if (ids[0] === ids[1] || current().edges.some((item) => item.id !== id && pairKey(item.from, item.to) === pairKey(...ids))) {
        to.setCustomValidity(tr('Wähle zwei verschiedene Karten ohne bestehende Verbindung.', 'Choose two different cards without an existing connection.'));
        to.reportValidity();
        return;
      }
      close();
      const style = RELATION[relation.value];
      void command('update-edge', (remap) => ({
        edgeId: id, patch: {
          from: remap(ids[0]), to: remap(ids[1]), relation: relation.value,
          label: label.value || undefined, color: color.control.value || undefined,
          line: line.value === style.line ? undefined : line.value,
          direction: direction.value === style.direction ? undefined : direction.value,
          route: route.value === 'straight' ? undefined : route.value,
        },
      }), { ids, message: tr('Verbindung gespeichert.', 'Connection saved.'), afterCommit: () => chooseEdge(id) });
    });
    for (const control of [from, to]) control.addEventListener('change', () => to.setCustomValidity(''));
  }

  function removeConnection(id = selectedEdge) {
    return command('remove-edges', { edgeIds: [id] }, { message: tr('Verbindung entfernt.', 'Connection removed.') });
  }

  function defaultAnchor() {
    const viewCenter = center(viewBox());
    return point(rounded(viewCenter.x), rounded(viewCenter.y));
  }

  function pinnedReference(ref, anchor, { copy = false, stagedId } = {}) {
    if (stagedId) {
      const node = lookup.get(stagedId);
      return command('move-nodes', (remap) => ({
        nodeIds: [remap(stagedId)], dx: anchor.x - node.x, dy: anchor.y - node.y,
      }), { ids: [stagedId], afterCommit: (_graph, remap) => reveal(remap(stagedId)) });
    }
    const managed = current().mode === 'scenes' && ref.owner === 'book' && ref.kind === 'scene' && !copy;
    return command('pin-reference', { ref, ...anchor, managed }, {
      message: tr('Quelle auf dem Board platziert.', 'Source placed on the board.'),
      afterCommit: () => reveal(current().nodes.at(-1).id),
    });
  }

  async function pinNote(ref) {
    const expected = incarnation;
    const valid = () => host?.isConnected && !busy && expected === incarnation && project === getProject() &&
      ref?.owner === 'book' && ref.kind === 'note' && sources.has(refKey(ref)) && project.notes.some(note => note.id === ref.id);
    if (!valid()) return false;
    if (graph.boards.length > 1) {
      const { form, close } = modal(tr('Idee anheften', 'Pin idea'));
      const destination = el('select');
      destination.append(...graph.boards.map(board => option(board.id, boardLabel(board))));
      destination.value = String(activeId);
      form.append(field(tr('Zielboard', 'Destination board'), destination), actions(close, formSubmit(tr('Anheften', 'Pin'))));
      const id = await new Promise(resolve => {
        form.closest('dialog').addEventListener('close', () => resolve(undefined), { once: true });
        form.addEventListener('submit', event => { event.preventDefault(); resolve(Number(destination.value)); close(); }, { once: true });
      });
      if (!valid() || !graph.boards.some(board => board.id === id)) return false;
      if (id !== activeId) selectBoard(id);
    }
    const existing = current().nodes.find(node => node.kind === 'reference' && refKey(node.ref) === refKey(ref));
    if (existing) {
      reveal(existing.id);
      announce(tr('Vorhandene Idee angezeigt.', 'Existing idea revealed.'));
      return true;
    }
    const origin = defaultAnchor();
    let anchor = origin;
    for (let radius = 0; radius <= 12; radius++) {
      let found = false;
      for (let col = -radius; col <= radius && !found; col++) {
        for (let row = -radius; row <= radius; row++) {
          if (Math.abs(col) !== radius && Math.abs(row) !== radius) continue;
          const x = rounded(origin.x + col * 280), y = rounded(origin.y + row * 170);
          if (nodeIndex({ x: x - 8, y: y - 8, width: 266, height: 156 }).size) continue;
          anchor = { x, y };
          found = true;
          break;
        }
      }
      if (found) break;
    }
    return pinnedReference(ref, anchor);
  }

  function sourcePicker(anchor = defaultAnchor()) {
    const { form, close, binding } = modal(tr('Bestehenden Eintrag einfügen', 'Insert existing entry'), 'freeform-creative-picker');
    const searchBox = input('', 240, 'search');
    searchBox.autofocus = true;
    const type = select({ all: ['Alle Quelltypen', 'All source types'], ...KIND }, 'all');
    const owner = select({ all: ['Alle Quellen', 'All sources'], book: ['Dieses Buch', 'This book'], series: ['Reihenbibel', 'Series Bible'] }, 'all');
    const results = el('div', 'freeform-source-results');
    const resultCount = el('p', 'freeform-preview-count');
    resultCount.setAttribute('role', 'status');
    const previous = button(tr('Zurück', 'Previous'), () => { page--; redraw(); });
    const next = button(tr('Weiter', 'Next'), () => { page++; redraw(); });
    const pages = el('div', 'freeform-inline');
    pages.append(previous, next);
    const indexedSources = [...sources.values()].sort((left, right) => sourceTitle(left).localeCompare(sourceTitle(right)));
    let page = 0;
    function redraw() {
      const find = searchBox.value.trim().toLocaleLowerCase();
      const matches = indexedSources.filter((source) => (type.value === 'all' || type.value === source.ref.kind) &&
        (owner.value === 'all' || owner.value === source.ref.owner) &&
        (!find || [sourceTitle(source), source.subtitle, tr(...KIND[source.ref.kind]), source.category].join(' ').toLocaleLowerCase().includes(find)));
      const offset = page * 40;
      resultCount.textContent = matches.length
        ? (offset + 1) + '–' + Math.min(offset + 40, matches.length) + ' / ' + matches.length
        : tr('Keine passenden Quellen.', 'No matching sources.');
      previous.disabled = page === 0;
      next.disabled = offset + 40 >= matches.length;
      pages.hidden = matches.length <= 40;
      const boardRefs = new Map();
      for (const node of lookup.values()) if (node.kind === 'reference') {
        const key = refKey(node.ref);
        if (!boardRefs.has(key)) boardRefs.set(key, node);
      }
      results.replaceChildren(...matches.slice(offset, offset + 40).map((source) => {
        const row = el('article', 'freeform-source-result');
        const name = el('strong', 'user-content', sourceTitle(source));
        const ownerLabel = source.ref.owner === 'series' ? tr('Reihenbibel', 'Series Bible') : tr('Buch', 'Book');
        const meta = el('small', 'user-content', [tr(...KIND[source.ref.kind]), ownerLabel, source.subtitle, source.category].filter(Boolean).join(' · '));
        const existing = boardRefs.get(refKey(source.ref));
        const choice = el('div', 'freeform-inline');
        if (existing) {
          choice.append(button(tr('Vorhandene Karte zeigen', 'Reveal existing'), () => { close(); reveal(existing.id); }));
          if (typeof existing.id === 'string') choice.append(button(tr('Hier platzieren', 'Place here'), () => {
            close(); void pinnedReference(source.ref, anchor, { stagedId: existing.id });
          }));
          choice.append(button(tr('Weitere Kopie platzieren', 'Place another copy'), () => {
            close(); void pinnedReference(source.ref, anchor, { copy: true });
          }));
        } else choice.append(button(tr('Platzieren', 'Place'), () => {
          close(); void pinnedReference(source.ref, anchor);
        }));
        row.append(name, meta, choice);
        return row;
      }));
    }
    for (const control of [searchBox, type, owner]) control.addEventListener('input', () => { page = 0; redraw(); });
    form.addEventListener('submit', (event) => event.preventDefault());
    form.append(field(tr('Quelle suchen', 'Search sources'), searchBox), field(tr('Typ', 'Type'), type), field(tr('Bereich', 'Owner'), owner),
      resultCount, results, pages);
    if (onCreateSource) {
      const newKind = select({ note: KIND.note, world: KIND.world }, 'note');
      form.append(field(tr('Neue Quelle', 'New source'), newKind), button(tr('In Quelle anlegen und platzieren', 'Create in source and pin'), async () => {
        const savedKind = newKind.value;
        close();
        try {
          if (fullscreenMode) await changeFullscreen(false);
          const ref = await onCreateSource(savedKind);
          if (ref && binding.incarnation === incarnation && project === binding.project && activeId === binding.boardId) {
            await pinnedReference(ref, anchor);
          }
        } catch (error) {
          if (binding.incarnation === incarnation) failure(error);
        }
      }));
    }
    form.append(actions(close));
    redraw();
  }

  function listItems(choices) {
    const { form, close } = modal(tr('Objekte auf dem Board', 'Board items'), 'freeform-item-dialog');
    const mode = select({ nodes: ['Karten', 'Cards'], edges: ['Verbindungen', 'Connections'], groups: ['Gruppen', 'Groups'] }, pendingLink !== undefined ? 'nodes' : selectedEdge ? 'edges' : 'nodes');
    const query = input('', 240, 'search');
    if (choices) { mode.value = 'edges'; mode.disabled = true; }
    query.autofocus = true;
    const list = el('div', 'freeform-item-list');
    const listStatus = el('p', 'freeform-preview-count');
    listStatus.setAttribute('role', 'status');
    const redraw = () => {
      const search = query.value.trim().toLocaleLowerCase();
      const catalog = mode.value === 'nodes'
        ? [...lookup.values()].filter((node) => !node.managed || rowsByScene.has(node.ref.id)).map((node) => ({ id: node.id, title: titleOf(node), type: kindOf(node), kind: 'node' }))
        : mode.value === 'edges'
          ? (choices || current().edges).map((edge) => ({ id: edge.id, title: (edge.label ? edge.label + ' · ' : '') + edgeTitle(edge), type: tr(...RELATION[edge.relation].label), kind: 'edge' }))
          : current().groups.map((group) => ({ id: group.id, title: group.name, type: tr('Gruppe', 'Group'), kind: 'group' }));
      const records = catalog.filter((item) => !search || (item.title + ' ' + item.type).toLocaleLowerCase().includes(search)).sort((a, b) => a.title.localeCompare(b.title));
      listStatus.textContent = records.length + ' ' + tr('Objekte', 'items');
      itemList?.dispose();
      list.replaceChildren();
      itemList = createWindowedList({
        container: list, items: records, threshold: 18, maxHeight: 'min(48vh, 34rem)', estimateHeight: 46,
        renderItem: (item) => {
          const row = el('div', 'freeform-list-row');
          const label = el('span', 'user-content', item.title + ' · ' + item.type);
          const choose = button(
            item.kind === 'node' && pendingLink !== undefined ? tr('Verbinden', 'Connect') : tr('Anzeigen', 'Reveal'),
            () => {
              close();
              if (item.kind === 'node') {
                if (pendingLink !== undefined) void connectNodes([pendingLink, item.id]);
                else reveal(item.id);
              } else if (item.kind === 'edge') {
                chooseEdge(item.id);
                showEdgeInspector(item.id);
              } else {
                if (!matchingMembers.get(item.id)) clearBoardFilter();
                chooseGroup(item.id);
                fit(selected);
              }
            },
          );
          row.append(label, choose);
          if (item.kind === 'group') {
            const toggle = button(folded.has(item.id) ? tr('Ausklappen', 'Expand') : tr('Einklappen', 'Collapse'), () => {
              close();
              if (!matchingMembers.get(item.id)) clearBoardFilter();
              toggleGroup(item.id);
              fit(selected);
            });
            row.append(toggle);
          }
          if (item.kind === 'node' && pendingLink === undefined) {
            const check = el('input');
            check.type = 'checkbox';
            check.checked = selected.has(item.id);
            check.setAttribute('aria-label', tr('Auswahl', 'Selection') + ' · ' + item.title);
            check.addEventListener('change', () => chooseNode(item.id, { ctrlKey: true }));
            row.prepend(check);
          }
          return row;
        },
      });
    };
    mode.addEventListener('input', redraw);
    query.addEventListener('input', redraw);
    form.addEventListener('submit', (event) => event.preventDefault());
    form.closest('dialog').addEventListener('close', () => {
      if (dialog?.open && dialog.classList.contains('freeform-item-dialog')) return;
      itemList?.dispose();
      itemList = undefined;
    }, { once: true });
    form.append(field(tr('Objekttyp', 'Item type'), mode), field(tr('Objekt suchen', 'Find item'), query), listStatus, list, actions(close));
    redraw();
  }

  function lockSelection() {
    const group = current().groups.find((entry) => entry.id === selectedGroup);
    if (group) return command('lock', { groupIds: [group.id], nodeIds: [], locked: !group.locked }, { afterCommit: () => chooseGroup(group.id) });
    const ids = [...selected];
    if (ids.some((id) => groupsByNode.get(id)?.locked)) return announce(tr('Entsperre die Gruppe über ihren Titel.', 'Unlock the group using its title.'));
    const state = !ids.every((id) => lookup.get(id)?.locked);
    return command('lock', (remap) => ({ nodeIds: ids.map(remap), locked: state }), { ids });
  }

  function selectBoard(id) {
    if (!graph.boards.some((board) => board.id === id)) return;
    const prefs = preferences();
    activeId = id;
    prefs.boardId = id;
    if (!prefs.cameras.has(id)) prefs.cameras.set(id, { panX: 48, panY: 48, zoom: 0.75 });
    camera = prefs.cameras.get(id);
    selected = new Set();
    selectedEdge = undefined;
    selectedGroup = undefined;
    pendingLink = undefined;
    filterText = prefs.filters.get(id) || '';
    if (search) search.value = filterText;
    if (viewport) {
      stopGesture(undefined, true);
      groupLayer.replaceChildren();
      frames.clear();
      svg.replaceChildren();
      rebuildProjection({ refreshCards: true });
      syncBoardControls();
    }
    savePreferences();
  }

  function savePreferences() {
    if (!project || !activeId) return;
    const prefs = preferences();
    const cameras = graph.boards.filter(board => prefs.cameras.has(board.id))
      .map(board => [board.id, prefs.cameras.get(board.id)]);
    const data = { boardId: activeId, cameras,
      folds: graph.boards.flatMap(board => board.groups.filter(group => prefs.folds.has(group.id)).map(group => group.id)) };
    try { localStorage.setItem('draftbound.corkboard.view.' + project.id, JSON.stringify(data)); } catch {}
  }

  function loadPreferences(id) {
    const record = { boardId: undefined, cameras: new Map(), filters: new Map(), folds: new Set() };
    try {
      const data = JSON.parse(localStorage.getItem('draftbound.corkboard.view.' + id));
      // The collection allocator guarantees globally unique group IDs, including across boards.
      if (Array.isArray(data?.folds)) for (const groupId of data.folds.slice(0, CREATIVE_CORKBOARD_LIMITS.groups)) {
        if (Number.isSafeInteger(groupId) && groupId > 0) record.folds.add(groupId);
      }
      if (Number.isSafeInteger(data?.boardId)) record.boardId = data.boardId;
      for (const entry of Array.isArray(data?.cameras) ? data.cameras.slice(-CREATIVE_CORKBOARD_LIMITS.boards) : []) {
        if (!Array.isArray(entry) || entry.length !== 2) continue;
        const [boardId, view] = entry;
        if (Number.isSafeInteger(boardId) && view && Number.isFinite(view.panX) && Number.isFinite(view.panY) && Number.isFinite(view.zoom)) {
          record.cameras.set(boardId, { panX: view.panX, panY: view.panY, zoom: clamp(view.zoom, MIN_ZOOM, MAX_ZOOM) });
        }
      }
    } catch {}
    return record;
  }

  function boardLabel(board) {
    return board.mode === 'scenes' && board.title === 'Scene board' ? tr('Szenenboard', 'Scene board') : board.title;
  }

  function createBoard(template) {
    const names = { blank: ['Neues Board', 'New board'], 'mind-map': ['Mindmap', 'Mind map'], 'relationship-map': ['Beziehungskarte', 'Relationship map'] };
    const { form, close } = modal(tr(...names[template]));
    const name = input(tr(...names[template]), 240);
    name.autofocus = true;
    name.required = true;
    form.append(field(tr('Boardname', 'Board name'), name), actions(close, formSubmit(tr('Board anlegen', 'Create board'))));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const title = name.value.trim();
      if (!title) return;
      close();
      void execute((base) => {
        let candidate = prepareBoardCommand(base, { kind: 'new-board', args: { title, template } }).graph;
        if (template === 'blank') return candidate;
        const boardId = candidate.boards.at(-1).id;
        const texts = template === 'mind-map'
          ? [tr('Zentrale Idee', 'Central idea'), tr('Erster Gedanke', 'First thought'), tr('Offene Frage', 'Open question')]
          : [tr('Figur A', 'Character A'), tr('Figur B', 'Character B'), tr('Ziel oder Konflikt', 'Goal or conflict')];
        const geometry = template === 'mind-map' ? [[0, 155], [350, 0], [350, 230]] : [[0, 0], [350, 0], [175, 240]];
        for (const [index, [x, y]] of geometry.entries()) {
          const role = index === 0 ? 'heading' : index === 2 ? 'question' : 'thought';
          candidate = prepareBoardCommand(candidate, { kind: 'insert-node', boardId, args: { node: { title: texts[index], body: '', role, x, y } } }).graph;
        }
        const [first, second, third] = candidate.boards.at(-1).nodes;
        return prepareBoardCommand(candidate, { kind: 'connect-edges', boardId, args: { edges: [
          { from: first.id, to: second.id, relation: 'association' },
          { from: first.id, to: third.id, relation: 'question' },
        ] } }).graph;
      }, {
        collection: true, message: tr('Board angelegt.', 'Board created.'),
        afterCommit: () => {
          selectBoard(graph.boards.at(-1).id);
          locationSet(() => fit());
        },
      });
    });
    locationSet(() => name.select());
  }

  function renameBoard(duplicate = false) {
    const board = current();
    const { form, close } = modal(duplicate ? tr('Board duplizieren', 'Duplicate board') : tr('Board umbenennen', 'Rename board'));
    const value = duplicate ? boardLabel(board) + ' · ' + tr('Kopie', 'Copy') : boardLabel(board);
    const name = input(value.slice(0, 240), 240);
    name.autofocus = true;
    name.required = true;
    form.append(field(tr('Boardname', 'Board name'), name), actions(close, formSubmit(tr('Speichern', 'Save'))));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const title = name.value.trim();
      if (!title) return;
      close();
      void command(duplicate ? 'duplicate-board' : 'rename-board', { title }, {
        collection: duplicate,
        afterCommit: duplicate ? () => { selectBoard(graph.boards.at(-1).id); locationSet(() => fit()); } : undefined,
      });
    });
    locationSet(() => name.select());
  }

  function deleteBoard() {
    if (current().mode === 'scenes') return;
    confirmAction(tr('Board entfernen?', 'Remove board?'), boardLabel(current()), tr('Entfernen', 'Remove'), () =>
      command('delete-board', {}, { collection: true, message: tr('Board entfernt.', 'Board removed.') }));
  }

  function outputSelection() {
    if (storedBoard?.version === 2) {
      return { nodes: [...selected], edges: selectedEdge ? [selectedEdge] : [], groups: selectedGroup ? [selectedGroup] : [] };
    }
    // The legacy file stores canonical scene IDs and placement order. Its graph IDs are assigned again on read.
    const saved = readBoardCollection(project).boards[0];
    const idsByScene = new Map(saved.nodes.map((node) => [node.ref.id, node.id]));
    const savedNodeId = (id) => idsByScene.get(lookup.get(id)?.ref?.id);
    const edge = current().edges.find((item) => item.id === selectedEdge);
    const matchingEdge = edge && saved.edges.find((item) =>
      pairKey(item.from, item.to) === pairKey(savedNodeId(edge.from), savedNodeId(edge.to)));
    const nodes = [...selected].map((id) => lookup.get(id)?.ref?.id).filter(Boolean).map((id) => 'scene:' + id);
    return { nodes, edges: matchingEdge ? [matchingEdge.id] : [], groups: [] };
  }

  function output(scope = 'board') {
    if (!onOutput) return;
    const { form, close } = modal(tr('Board exportieren oder drucken', 'Export or print board'), 'freeform-output-dialog');
    const region = select({ board: ['Ganzes Board', 'Entire board'], view: ['Aktueller Ausschnitt', 'Current view'], selection: ['Auswahl', 'Selection'] }, scope);
    region.querySelector('[value="selection"]').disabled = !selected.size && !selectedGroup && !selectedEdge;
    const format = select({ pdf: ['PDF', 'PDF'], svg: ['SVG', 'SVG'], print: ['Drucken', 'Print'] }, 'pdf');
    const paper = select({ A4: ['A4', 'A4'], A3: ['A3', 'A3'], Letter: ['Letter', 'Letter'] }, 'A4');
    const check = (name, value) => {
      const control = el('input');
      control.type = 'checkbox';
      control.checked = value;
      return [field(name, control), control];
    };
    const [landscapeField, landscape] = check(tr('Querformat', 'Landscape'), true);
    const [posterField, poster] = check(tr('Poster auf mehrere Seiten verteilen', 'Tile poster across pages'), false);
    const [monochromeField, monochrome] = check(tr('Einfarbig', 'Monochrome'), false);
    const runOutput = async (preview = false) => {
      const request = {
        boardId: activeId, scope: region.value,
        ...(region.value === 'selection' ? { ids: outputSelection() } : {}),
        view: viewBox(), filter: filterText, format: format.value, paper: paper.value,
        landscape: landscape.checked, poster: poster.checked, monochrome: monochrome.checked, preview,
      };
      const expected = incarnation;
      close();
      try {
        const result = await onOutput(request);
        if (expected !== incarnation) return;
        if (result) announce(tr('Boardausgabe geöffnet.', 'Board output opened.'));
      } catch (error) {
        if (expected === incarnation) failure(error);
      }
    };
    const preview = button(tr('Druckvorschau', 'Print preview'), () => runOutput(true));
    format.addEventListener('change', () => {
      paper.disabled = format.value === 'svg';
      landscape.disabled = paper.disabled;
      poster.disabled = paper.disabled;
      preview.hidden = paper.disabled;
    });
    if (geometry.summaries.size) form.append(el('p', 'helper', tr('Gruppen werden ausgeklappt ausgegeben.', 'Groups are printed and exported expanded.')));
    form.append(field(tr('Umfang', 'Scope'), region), field(tr('Ausgabeformat', 'Output format'), format),
      field(tr('Papierformat', 'Paper size'), paper), landscapeField, posterField, monochromeField,
      actions(close, preview, formSubmit(tr('Ausgabe öffnen', 'Open output'))));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      void runOutput();
    });
  }

  function closeMenu(restore = true) {
    if (!menu) return;
    const { node, focus, trigger } = menu;
    closeSubmenu(false);
    menu = undefined;
    node.remove();
    trigger?.setAttribute('aria-expanded', 'false');
    if (restore && focus?.isConnected) focus.focus({ preventScroll: true });
  }

  function closeSubmenu(restore = true) {
    const submenu = menu?.submenu;
    if (!submenu) return;
    const { node, trigger, exitTimer } = submenu;
    clearTimeout(exitTimer);
    menu.submenu = undefined;
    const hadFocus = node.contains(document.activeElement);
    node.remove();
    trigger.setAttribute('aria-expanded', 'false');
    if (restore && hadFocus) trigger.focus({ preventScroll: true });
  }

  function postponeSubmenuClose(trigger, event) {
    const submenu = menu?.submenu;
    if (event.pointerType !== 'mouse' || submenu?.trigger !== trigger) return;
    const next = event.relatedTarget;
    if (trigger.contains(next) || submenu.node.contains(next)) return;
    clearTimeout(submenu.exitTimer);
    submenu.exitTimer = setTimeout(closeSubmenu, SUBMENU_EXIT_DELAY);
  }

  function openSubmenu(trigger, label, entries, focusFirst = false) {
    if (menu.submenu?.trigger !== trigger) {
      closeSubmenu(false);
      const panel = createMenuPanel(entries, label);
      const submenu = { node: panel, trigger };
      menu.submenu = submenu;
      trigger.setAttribute('aria-expanded', 'true');
      host.append(panel);
      const parent = menu.node.getBoundingClientRect();
      const row = trigger.getBoundingClientRect();
      const spaceRight = window.innerWidth - parent.right - 8;
      const spaceLeft = parent.left - 8;
      const opensRight = spaceRight >= panel.offsetWidth || spaceRight >= spaceLeft;
      positionMenu(panel, opensRight ? parent.right : parent.left - panel.offsetWidth, row.top - 6);
      panel.addEventListener('pointerenter', () => clearTimeout(submenu.exitTimer));
      panel.addEventListener('pointerleave', (event) => postponeSubmenuClose(trigger, event));
    }
    clearTimeout(menu.submenu.exitTimer);
    if (focusFirst) menu.submenu.node.firstElementChild?.focus();
  }

  function createMenuPanel(entries, name) {
    const node = el('div', 'freeform-context-menu');
    node.setAttribute('role', 'menu');
    node.setAttribute('aria-label', name);
    for (const [label, run, shortcut] of entries) {
      if (!run) continue;
      const hasSubmenu = Array.isArray(run);
      const control = button(label, () => {
        if (hasSubmenu) return openSubmenu(control, label, run, true);
        closeMenu();
        void run();
      });
      control.setAttribute('role', 'menuitem');
      control.tabIndex = -1;
      if (hasSubmenu) {
        control.setAttribute('aria-haspopup', 'menu');
        control.setAttribute('aria-expanded', 'false');
        control.append(el('span', 'freeform-menu-hint', '›'));
        control.lastElementChild.setAttribute('aria-hidden', 'true');
        control.addEventListener('pointerenter', (event) => {
          if (event.pointerType === 'mouse') openSubmenu(control, label, run);
        });
        control.addEventListener('pointerleave', (event) => postponeSubmenuClose(control, event));
      } else if (shortcut) {
        withShortcut(control, shortcut);
        control.append(el('kbd', 'freeform-menu-hint', control.title));
        control.lastElementChild.setAttribute('aria-hidden', 'true');
      }
      node.append(control);
    }
    return node;
  }

  function positionMenu(node, x, y) {
    node.style.left = clamp(x, 8, Math.max(8, window.innerWidth - node.offsetWidth - 8)) + 'px';
    node.style.top = clamp(y, 8, Math.max(8, window.innerHeight - node.offsetHeight - 8)) + 'px';
  }

  function popover(entries, clientX, clientY, trigger, label = tr('Corkboard-Menü', 'Corkboard menu')) {
    closeMenu();
    const panel = createMenuPanel(entries, label);
    const previousFocus = document.activeElement;
    const focus = host.contains(previousFocus) ? previousFocus : viewport;
    menu = { node: panel, focus, trigger };
    trigger?.setAttribute('aria-expanded', 'true');
    host.append(panel);
    positionMenu(panel, clientX, clientY);
    panel.firstElementChild?.focus();
  }

  function activateMarquee(active = !marqueeTool) {
    marqueeTool = active;
    tools.marqueeButton.setAttribute('aria-pressed', String(active));
    viewport.classList.toggle('freeform-marquee-active', active);
  }

  function idsInBox(box) {
    const ids = [...nodeIndex(box)].map(({ node }) => node.id).filter(drawable);
    for (const { group } of groupIndex(box)) if (folded.has(group.id) && matchingMembers.get(group.id)) ids.push(...group.members);
    return ids;
  }

  function selectVisible() {
    selectMany(idsInBox(viewBox()));
  }

  function toggleFullscreen() {
    return changeFullscreen(!fullscreenMode);
  }

  function insertionMenu(anchor, x, y, trigger) {
    popover([
      [tr('Karte anlegen', 'Create card'), CARD_TEMPLATES.map((template) => [
        tr(...(template.label || ROLE[template.role])), () => editLocal(undefined, anchor, template),
      ])],
      [tr('Bestehenden Eintrag einfügen', 'Insert existing entry'), () => sourcePicker(anchor)],
      [tr('Bereich auswählen', 'Select area'), () => activateMarquee(), 'corkboard.marquee'],
      [tr('Sichtbare Karten auswählen', 'Select visible cards'), selectVisible, 'corkboard.selectVisible'],
      [tr('Board einpassen', 'Fit board'), () => fit(), 'corkboard.fit'],
      [tr('Board-Vollbild', 'Board fullscreen'), toggleFullscreen, 'corkboard.fullscreen'],
      [tr('Ausschnitt exportieren', 'Export this view'), onOutput && (() => output('view')), 'corkboard.exportView'],
    ], x, y, trigger, trigger ? tr('Einfügen', 'Insert') : undefined);
  }

  function openInsertMenu() {
    if (menu?.trigger === tools.insert) return closeMenu();
    const box = tools.insert.getBoundingClientRect();
    insertionMenu(defaultAnchor(), box.left, box.bottom + 6, tools.insert);
  }

  function contextMenu(target, clientX, clientY) {
    const { edgeId, groupId, nodeId } = hit(target);
    const anchor = worldAt(clientX, clientY);
    const x = clientX, y = clientY;
    if (edgeId !== undefined) {
      if (edgeChoices.has(edgeId)) return listItems(edgeChoices.get(edgeId));
      chooseEdge(edgeId);
      popover([
        [tr('Verbindung bearbeiten', 'Edit connection'), () => showEdgeInspector(edgeId)],
        [tr('Verbindung entfernen', 'Remove connection'), () => removeConnection(edgeId)],
      ], x, y);
    } else if (groupId !== undefined) {
      chooseGroup(groupId);
      const group = current().groups.find((entry) => entry.id === groupId);
      popover([
        [folded.has(groupId) ? tr('Gruppe ausklappen', 'Expand group') : tr('Gruppe einklappen', 'Collapse group'), () => toggleGroup(groupId)],
        [tr('Gruppen zusammenführen', 'Merge groups'), current().groups.length > 1 && mergeGroups],
        [tr('Gruppe bearbeiten', 'Edit group'), () => editGroup()],
        [group.locked ? tr('Gruppe entsperren', 'Unlock group') : tr('Gruppe sperren', 'Lock group'), lockSelection],
        [tr('Gruppe duplizieren', 'Duplicate group'), () => duplicateSelection()],
        [tr('Gruppierung aufheben', 'Ungroup'), ungroup],
        [tr('Gruppe einpassen', 'Fit group'), () => fit(selected)],
        [tr('Gruppe exportieren', 'Export group'), onOutput && (() => output('selection'))],
        [tr('Gruppe und Karten entfernen', 'Remove group and cards'), () => deleteSelection()],
      ], x, y);
    } else if (nodeId !== undefined) {
      if (!selected.has(nodeId)) chooseNode(nodeId);
      const node = lookup.get(nodeId);
      const multiple = selected.size > 1;
      popover([
        [tr('Quelle öffnen', 'Open source'), !multiple && sourceOf(node) && (() => openNode(nodeId))],
        [tr('Karte bearbeiten', 'Edit card'), !multiple && (() => node.kind === 'local' ? editLocal(nodeId) : editReference(nodeId))],
        [tr('Verbinden', 'Connect'), () => multiple ? connectNodes([...selected]) : toggleLink(nodeId)],
        [tr('Gruppe anlegen', 'Create group'), multiple && (() => editGroup())],
        [tr('Verbindungen anzeigen', 'Show connections'), !multiple && edgesByNode.has(nodeId) && (() => showIncident(nodeId))],
        [tr('Duplizieren', 'Duplicate'), () => duplicateSelection()],
        [tr('Sperre umschalten', 'Toggle lock'), lockSelection],
        [tr('Nach vorn', 'Bring to front'), () => restack([...selected], 'front')],
        [tr('Nach hinten', 'Send to back'), () => restack([...selected], 'back')],
        [tr('Auswahl einpassen', 'Fit selection'), () => fit(selected)],
        [tr('Auswahl exportieren', 'Export selection'), onOutput && (() => output('selection'))],
        [node.managed && !multiple ? tr('Zurück in den Staging-Bereich', 'Return to staging') : tr('Vom Board entfernen', 'Remove from board'), () => deleteSelection()],
      ], x, y);
    } else insertionMenu(point(rounded(anchor.x), rounded(anchor.y)), x, y);
  }

  function showIncident(nodeId) {
    const { form, close } = modal(tr('Verbindungen der Karte', 'Card connections'));
    for (const edge of edgesByNode.get(nodeId) || []) {
      form.append(button((edge.label ? edge.label + ' · ' : '') + edgeTitle(edge) + ' · ' + tr(...RELATION[edge.relation].label), () => {
        close();
        chooseEdge(edge.id);
        showEdgeInspector(edge.id);
      }));
    }
    form.append(actions(close));
  }


  function preserveOutsidePanes() {
    inertSiblings = [];
    let element = host;
    while (element?.parentElement) {
      for (const sibling of element.parentElement.children) {
        if (sibling === element || sibling.inert || ['DIALOG', 'SCRIPT', 'STYLE', 'LINK'].includes(sibling.tagName)) continue;
        sibling.inert = true;
        inertSiblings.push(sibling);
      }
      if (element.parentElement === document.body) break;
      element = element.parentElement;
    }
  }

  function clearFullscreenUi() {
    fullscreenMode = undefined;
    host?.classList.remove('freeform-immersive');
    for (const sibling of inertSiblings) sibling.inert = false;
    inertSiblings = [];
    syncActionControls();
    scheduleFrame();
  }

  async function changeFullscreen(active, { external = false } = {}) {
    if (!host) return false;
    if (active && fullscreenMode) return true;
    if (!active && !fullscreenMode) return true;
    const owner = host;
    const expected = incarnation;
    const transition = ++fullscreenTransition;
    if (active) {
      focusBeforeFullscreen = document.activeElement;
      fullscreenMode = 'window';
      owner.classList.add('freeform-immersive');
      preserveOutsidePanes();
      syncActionControls();
      tools.exitFullscreen.focus({ preventScroll: true });
      try {
        if (setNativeFullscreen && await setNativeFullscreen(true)) {
          if (expected === incarnation && transition === fullscreenTransition) fullscreenMode = 'desktop';
        } else if (!setNativeFullscreen && owner.requestFullscreen && !document.fullscreenElement) {
          await owner.requestFullscreen();
          if (expected === incarnation && transition === fullscreenTransition) fullscreenMode = 'browser';
          else if (document.fullscreenElement === owner) await document.exitFullscreen();
        }
      } catch {}
      if (expected === incarnation && transition === fullscreenTransition) syncActionControls();
      return expected === incarnation;
    }
    const previous = fullscreenMode;
    clearFullscreenUi();
    if (!external) {
      try {
        if (setNativeFullscreen && (previous === 'desktop' || previous === 'window')) await setNativeFullscreen(false);
        if (!setNativeFullscreen && document.fullscreenElement === owner) await document.exitFullscreen();
      } catch (error) {
        if (expected === incarnation) failure(error);
      }
    }
    if (expected === incarnation && transition === fullscreenTransition) {
      const focus = focusBeforeFullscreen?.isConnected ? focusBeforeFullscreen : boardSelect;
      focus?.focus({ preventScroll: true });
      focusBeforeFullscreen = undefined;
    }
    return true;
  }

  let nudge, nudgeTimer;
  function flushNudge(canceled = false) {
    clearTimeout(nudgeTimer);
    if (!nudge) return;
    nudge = undefined;
    void finishMove(canceled);
  }

  function nudgeCards(ids, key, step) {
    if (!ids.length || busy || gesture) return;
    if (locked(ids).length) {
      announce(tr('Entsperre die betroffenen Karten und Gruppen zuerst.', 'Unlock the affected cards and groups first.'));
      return;
    }
    nudge ||= { x: 0, y: 0, ids };
    nudge.x += key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
    nudge.y += key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
    dragOffset = { ...nudge, ids: new Set(nudge.ids) };
    scheduleFrame();
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(flushNudge, 420);
  }

  function handleShortcut(event) {
    if (!host?.contains(event.target) || event.defaultPrevented || event.isComposing || event.keyCode === 229) return false;
    const handle = (run) => {
      event.preventDefault();
      event.stopPropagation();
      run();
      return true;
    };
    if (event.key === 'Escape') {
      const anyDialog = document.querySelector('dialog[open]');
      if (anyDialog) {
        if (host.contains(anyDialog)) event.stopPropagation();
        return false;
      }
      if (menu) return handle(() => menu.submenu ? closeSubmenu() : closeMenu());
      if (gesture) return handle(() => stopGesture(undefined, true));
      if (nudge) return handle(() => flushNudge(true));
      if (pendingLink !== undefined) return handle(cancelLink);
      if (marqueeTool) return handle(() => activateMarquee(false));
      if (fullscreenMode) return handle(() => changeFullscreen(false));
      return false;
    }
    if (event.target.closest('dialog') || textTarget(event.target)) return false;
    const insideSubmenu = menu?.submenu?.node.contains(event.target);
    if (insideSubmenu || menu?.node.contains(event.target)) {
      const panel = insideSubmenu ? menu.submenu.node : menu.node;
      const items = [...panel.children];
      const index = items.indexOf(event.target);
      const focusItem = (item) => {
        if (!insideSubmenu && menu.submenu?.trigger !== item) closeSubmenu(false);
        item?.focus();
      };
      if (event.key === 'ArrowDown') return handle(() => focusItem(items[(index + 1) % items.length]));
      if (event.key === 'ArrowUp') return handle(() => focusItem(items[(index - 1 + items.length) % items.length]));
      if (event.key === 'Home') return handle(() => focusItem(items[0]));
      if (event.key === 'End') return handle(() => focusItem(items.at(-1)));
      if (event.key === 'ArrowRight' && event.target.hasAttribute('aria-haspopup')) return handle(() => event.target.click());
      if (event.key === 'ArrowLeft' && insideSubmenu) return handle(() => closeSubmenu());
      if (event.key === 'Tab') closeMenu();
      return false;
    }
    const shortcut = matchShortcut(event, 'corkboard')?.id;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (shortcut === 'corkboard.insert') return handle(openInsertMenu);
    if (shortcut === 'corkboard.marquee') return handle(() => activateMarquee());
    if (shortcut === 'corkboard.selectVisible') return handle(selectVisible);
    if (shortcut === 'corkboard.fit') return handle(() => fit());
    if (shortcut === 'corkboard.fullscreen') return handle(toggleFullscreen);
    if (shortcut === 'corkboard.exportView' && onOutput) return handle(() => output('view'));
    if (shortcut === 'corkboard.context' || event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') {
      return handle(() => {
        const bounds = event.target === viewport ? viewport.getBoundingClientRect() : event.target.getBoundingClientRect();
        const anchor = center({ x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height });
        contextMenu(event.target, anchor.x, anchor.y);
      });
    }
    if (shortcut === 'corkboard.connect') return handle(() => connectNodes([...selected]));
    if (shortcut === 'corkboard.group') return handle(() => editGroup());
    if (shortcut === 'corkboard.ungroup') return handle(ungroup);
    if (!ctrl && !event.altKey && key === 'x' && fullscreenMode) return handle(() => changeFullscreen(false));
    if (ctrl && !event.altKey && (key === 'z' || key === 'y')) return handle(() => applyUndo(key === 'z' && !event.shiftKey));
    if (event.key === 'Delete') {
      if (selectedEdge) return handle(() => removeConnection());
      if (selectedGroup) return handle(ungroup);
      if (selected.size) return handle(() => deleteSelection());
    }
    const focused = hit(event.target);
    if (event.key.startsWith('Arrow') && !ctrl && !event.altKey) {
      if (focused.nodeId !== undefined && event.target.closest('.freeform-grip')) {
        return handle(() => {
          if (!selected.has(focused.nodeId)) chooseNode(focused.nodeId);
          nudgeCards([...selected], event.key, event.shiftKey ? 80 : GRID);
        });
      }
      if (focused.groupId !== undefined) {
        return handle(() => {
          if (selectedGroup !== focused.groupId) chooseGroup(focused.groupId);
          nudgeCards([...selected], event.key, event.shiftKey ? 80 : GRID);
        });
      }
      if (event.target === viewport) return handle(() => {
        const step = event.shiftKey ? 240 : 80;
        camera.panX += event.key === 'ArrowLeft' ? step : event.key === 'ArrowRight' ? -step : 0;
        camera.panY += event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
        scheduleFrame({ cameraOnly: true });
      });
    }
    if (event.key === ' ' && event.target === viewport) return handle(() => { spacePan = true; });
    if (event.key === 'Enter' && event.target.closest('.freeform-grip') && focused.nodeId !== undefined) return handle(() => toggleLink(focused.nodeId));
    return false;
  }

  function showCapacity() {
    const { form, close } = modal(tr('Speicher und Kapazität', 'Storage and capacity'));
    const board = current();
    form.append(el('strong', 'user-content', boardLabel(board)),
      el('p', '', board.nodes.length + ' ' + tr('Karten', 'cards') + ' · ' + board.edges.length + ' ' + tr('Verbindungen', 'connections') +
        ' · ' + board.groups.length + ' ' + tr('Gruppen', 'groups')));
    const virtual = lookup.size - board.nodes.length;
    if (virtual) form.append(el('p', 'helper', virtual + ' ' + tr('noch nicht gespeicherte Szenenkarten', 'scene cards pending placement')));
    if (storedBoard?.version === 1) form.append(el('p', '', tr('Bisheriges Format', 'Legacy format') + ' · ' + boardBytes(storedBoard) + ' / ' + CORKBOARD_LIMITS.bytes + ' Bytes'));
    form.append(el('strong', '', storedBoard?.version === 2 ? tr('Alle Boards im Projekt', 'All boards in the project') :
      tr('Alle Boards im Kreativformat (Vorschau)', 'All boards in creative format (estimate)')));
    for (const [key, count] of Object.entries(cachedUsage)) {
      const label = tr(...CAPACITY_LABELS[key]);
      const meter = el('meter');
      meter.max = CREATIVE_CORKBOARD_LIMITS[key];
      meter.value = count;
      meter.setAttribute('aria-label', label);
      const row = el('div', 'freeform-usage-row');
      row.append(el('span', '', label), meter, el('span', '', count.toLocaleString() + ' / ' + meter.max.toLocaleString()));
      form.append(row);
    }
    form.append(el('p', 'helper', tr('Zusätzlich gilt die Größenbegrenzung der gesamten Projektdatei.', 'The overall project file size limit also applies.')), actions(close));
  }

  function syncBoardControls() {
    if (!tools || !current()) return;
    if (graph !== measuredGraph) {
      cachedUsage = boardCollectionUsage(graph);
      measuredGraph = graph;
    }
    const usedMiB = cachedUsage.bytes / (1024 * 1024);
    const storage = usedMiB < 0.1 ? Math.ceil(cachedUsage.bytes / 1024) + ' KiB' : usedMiB.toLocaleString(uiLanguage(), { maximumFractionDigits: 2 }) + ' MiB';
    tools.capacity.textContent = tr('Speicher', 'Storage') + ' · ' + storage + ' / ' + CREATIVE_CORKBOARD_LIMITS.bytes / (1024 * 1024) + ' MiB';
    tools.capacity.title = tr('Speicher aller Boards', 'All boards storage') + ' · ' + cachedUsage.bytes + ' / ' + CREATIVE_CORKBOARD_LIMITS.bytes + ' Bytes';
    tools.capacity.classList.toggle('is-near-limit', Object.keys(cachedUsage).some(key => cachedUsage[key] >= 0.9 * CREATIVE_CORKBOARD_LIMITS[key]));
    tools.merge.hidden = current().groups.length < 2;
    boardSelect.replaceChildren(...graph.boards.map((board) => option(board.id, boardLabel(board))));
    boardSelect.value = String(activeId);
    tools.finder.hidden = current().mode !== 'scenes' || allRows.length > 500;
    if (!tools.finder.hidden) {
      tools.finder.replaceChildren(option('', tr('Szene finden …', 'Find scene …')),
        ...allRows.map((row) => option(row.sceneId, row.chapter.title + ' / ' + (row.scene.title || tr('Unbenannte Szene', 'Untitled scene')))));
    }
    applyFilter();
    syncActionControls();
  }

  function syncActionControls() {
    if (!tools || !current()) return;
    boardSelect.disabled = busy;
    tools.undo.disabled = busy || !activeHistory().undo.length;
    tools.redo.disabled = busy || !activeHistory().redo.length;
    tools.connect.disabled = busy || selected.size < 2;
    tools.group.disabled = busy || selected.size < 2;
    tools.merge.disabled = busy;
    tools.inspect.hidden = !selectedEdge && !selectedGroup && selected.size !== 1;
    tools.inspect.disabled = busy;
    tools.mutation.disabled = busy;
    tools.insert.disabled = busy;
    tools.exitFullscreen.hidden = !fullscreenMode;
    tools.enterFullscreen.hidden = Boolean(fullscreenMode);
    tools.fullscreenState.textContent = fullscreenMode === 'window' ? tr('Board im Fenster', 'Board in window') : '';
    tools.cancelLink.hidden = pendingLink === undefined;
    const label = selected.size ? selected.size + ' ' + tr('ausgewählt', 'selected') : '';
    tools.selectionStatus.textContent = label;
    viewport.classList.toggle('freeform-has-selection', Boolean(selected.size || selectedGroup || selectedEdge));
    viewport.classList.toggle('freeform-can-move', !busy && pendingLink === undefined);
  }

  function buildUi() {
    listeners = new AbortController();
    host.replaceChildren();
    host.dataset.creativeCorkboard = 'true';
    toolbar = el('div', 'freeform-controls freeform-creative-toolbar');
    const main = el('div', 'freeform-tool-row');
    const secondary = el('div', 'freeform-tool-row freeform-tool-row-secondary');
    boardSelect = el('select');
    boardSelect.setAttribute('aria-label', tr('Boards', 'Boards'));
    boardSelect.addEventListener('change', () => selectBoard(Number(boardSelect.value)));
    const mutation = button(tr('Board verwalten', 'Manage boards'), () => {
      const box = mutation.getBoundingClientRect();
      popover([
        [tr('Neues leeres Board', 'New blank board'), () => createBoard('blank')],
        [tr('Neue Mindmap', 'New mind map'), () => createBoard('mind-map')],
        [tr('Neue Beziehungskarte', 'New relationship map'), () => createBoard('relationship-map')],
        [tr('Board umbenennen', 'Rename board'), () => renameBoard()],
        [tr('Board duplizieren', 'Duplicate board'), () => renameBoard(true)],
        [tr('Board entfernen', 'Remove board'), current().mode !== 'scenes' && deleteBoard],
        [tr('Boardverwaltung rückgängig', 'Undo board management'), activeHistory('collection').undo.length && (() => applyUndo(true, 'collection'))],
        [tr('Boardverwaltung wiederholen', 'Redo board management'), activeHistory('collection').redo.length && (() => applyUndo(false, 'collection'))],
      ], box.left, box.bottom + 6);
    });
    const insert = withShortcut(button(tr('Einfügen', 'Insert'), openInsertMenu, 'primary-button'), 'corkboard.insert');
    insert.setAttribute('aria-haspopup', 'menu');
    insert.setAttribute('aria-expanded', 'false');
    const connect = button(tr('Auswahl verbinden', 'Connect selection'), () => connectNodes([...selected]));
    connect.title = 'Ctrl+Shift+L';
    const group = button(tr('Gruppe', 'Group'), () => editGroup());
    const merge = button(tr('Gruppen zusammenführen', 'Merge groups'), mergeGroups, 'quiet-button freeform-merge');
    group.title = 'Ctrl+G';
    const inspect = button(tr('Bearbeiten', 'Edit'), () => {
      if (selectedEdge) showEdgeInspector();
      else if (selectedGroup) editGroup();
      else {
        const id = [...selected][0], node = lookup.get(id);
        if (node?.kind === 'local') editLocal(id);
        else if (node) editReference(id);
      }
    });
    inspect.classList.add('freeform-inspect-button');
    const cancelLinkButton = button(tr('Verbindung abbrechen', 'Cancel connection'), cancelLink);
    const enterFullscreen = withShortcut(button(tr('Board-Vollbild', 'Board fullscreen'), () => changeFullscreen(true)), 'corkboard.fullscreen');
    const exitFullscreen = button(tr('Vollbild verlassen', 'Exit fullscreen'), () => changeFullscreen(false));
    exitFullscreen.title = 'Escape · X';
    exitFullscreen.classList.add('freeform-exit');
    exitFullscreen.hidden = true;
    const fullscreenState = el('span', 'freeform-interaction-state');
    main.append(exitFullscreen, boardSelect, mutation, insert, connect, group, merge, inspect, cancelLinkButton,
      ...(onOutput ? [button(tr('Exportieren / Drucken', 'Export / Print'), () => output())] : []),
      enterFullscreen, fullscreenState);
    const zoomIn = button('+', () => setZoom(1.2));
    const zoomOut = button('−', () => setZoom(1 / 1.2));
    zoomIn.setAttribute('aria-label', tr('Vergrößern', 'Zoom in'));
    zoomOut.setAttribute('aria-label', tr('Verkleinern', 'Zoom out'));
    const zoomControls = el('span', 'freeform-inline');
    zoomControls.append(zoomOut, zoomIn, withShortcut(button(tr('Board einpassen', 'Fit board'), () => fit()), 'corkboard.fit'));
    const snapSwitch = el('input');
    snapSwitch.type = 'checkbox';
    snapSwitch.checked = snap;
    snapSwitch.addEventListener('change', () => { snap = snapSwitch.checked; });
    const snapLabel = el('label', 'freeform-snap');
    snapLabel.append(snapSwitch, el('span', '', tr('Am Raster ausrichten', 'Snap to grid')));
    const marqueeButton = withShortcut(button(tr('Bereich auswählen', 'Select area'), () => activateMarquee()), 'corkboard.marquee');
    search = input(filterText, 500, 'search');
    search.placeholder = tr('Karten filtern …', 'Filter cards …');
    search.setAttribute('aria-label', tr('Karten filtern', 'Filter cards'));
    search.addEventListener('input', () => setFilter(search.value));
    const finder = el('select');
    finder.className = 'freeform-finder';
    finder.setAttribute('aria-label', tr('Szene finden oder Verbindungsziel wählen', 'Find a scene or choose a connection target'));
    finder.addEventListener('change', () => {
      const sceneId = finder.value;
      if (!sceneId) return;
      const found = [...lookup.values()].find((node) => node.managed && node.ref.id === sceneId);
      finder.value = '';
      if (!found) return;
      if (pendingLink !== undefined) void connectNodes([pendingLink, found.id]);
      else reveal(found.id);
    });
    const history = el('span', 'freeform-history');
    const undo = button(tr('Rückgängig', 'Undo'), () => applyUndo(true));
    const redo = button(tr('Wiederholen', 'Redo'), () => applyUndo(false));
    history.append(undo, redo);
    const selectionStatus = el('span', 'freeform-interaction-state');
    const condensed = el('span', 'freeform-interaction-state');
    const capacity = button('', showCapacity, 'quiet-button freeform-capacity');
    const overview = button('', event => {
      if (!overviewProjection) return;
      if (!event.detail) return fit();
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const point = overviewProjection.world((event.clientX - box.x) * canvas.width / box.width, (event.clientY - box.y) * canvas.height / box.height);
      centerView({ ...point, width: 0, height: 0 });
    }, 'freeform-overview');
    overview.id = 'corkboard-overview';
    overview.hidden = true;
    overview.title = tr('Klicken zum Zentrieren · Pfeiltasten zum Verschieben · Eingabe zum Einpassen',
      'Click to center · Arrow keys to pan · Enter to fit');
    overview.setAttribute('aria-label', overview.title);
    const canvas = el('canvas');
    canvas.width = 360;
    canvas.height = 216;
    const outline = el('span', 'freeform-overview-focus');
    overview.append(canvas, outline);
    overview.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 0.9 : 0.35;
      camera.panX += (event.key === 'ArrowLeft' ? 1 : event.key === 'ArrowRight' ? -1 : 0) * viewport.clientWidth * step;
      camera.panY += (event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0) * viewport.clientHeight * step;
      scheduleFrame({ cameraOnly: true });
    });
    const overviewButton = button(tr('Übersichtskarte', 'Overview map'), () => {
      overview.hidden = !overview.hidden;
      overviewButton.setAttribute('aria-expanded', String(!overview.hidden));
      overviewButton.setAttribute('aria-pressed', String(!overview.hidden));
      overviewDirty = true;
      scheduleFrame();
    });
    overviewButton.setAttribute('aria-controls', overview.id);
    overviewButton.setAttribute('aria-expanded', 'false');
    overviewButton.setAttribute('aria-pressed', 'false');
    secondary.append(zoomControls, snapLabel, marqueeButton, history, search, finder,
      button(tr('Objektliste', 'Item list'), () => listItems()), overviewButton, capacity, selectionStatus, condensed);
    if (onGrouped) secondary.append(button(tr('Manuskriptreihenfolge bearbeiten · Gruppiert', 'Reorder manuscript · Grouped'), async () => {
      if (fullscreenMode) await changeFullscreen(false);
      onGrouped();
    }));
    toolbar.append(main, secondary);
    staging = el('p', 'freeform-staging-label');
    status = el('p', 'freeform-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    viewport = el('div', 'freeform-viewport');
    viewport.tabIndex = 0;
    viewport.setAttribute('aria-label', tr('Freies Szenenboard', 'Freeform scene board'));
    plane = el('div', 'freeform-plane');
    cardLayer = el('div', 'freeform-card-layer');
    groupLayer = el('div', 'freeform-group-layer');
    svg = svgEl('svg', { class: 'freeform-links', 'aria-label': tr('Verbindungen auf dem Board', 'Board connections') });
    const marquee = el('div', 'freeform-marquee');
    marquee.hidden = true;
    plane.append(cardLayer);
    viewport.append(groupLayer, svg, plane, marquee, overview);
    tools = { undo, redo, exitFullscreen, enterFullscreen, connect, group, merge, overview, canvas, outline, capacity, inspect, fullscreenState, selectionStatus, condensed, finder,
      marquee, marqueeButton, insert, mutation, cancelLink: cancelLinkButton };
    activateMarquee(marqueeTool);
    host.append(toolbar, staging, status, viewport);
    listen(viewport, 'pointerdown', (event) => { flushNudge(); beginGesture(event); });
    listen(viewport, 'pointermove', moveGesture);
    listen(viewport, 'pointerup', (event) => stopGesture(event));
    listen(viewport, 'pointercancel', (event) => stopGesture(event, true));
    listen(viewport, 'lostpointercapture', (event) => stopGesture(event, true));
    listen(viewport, 'contextmenu', (event) => {
      if (textTarget(event.target) || event.target.closest('.freeform-overview,.freeform-fold')) return;
      event.preventDefault();
      if (busy) return;
      contextMenu(event.target, event.clientX, event.clientY);
    });
    listen(viewport, 'wheel', (event) => {
      if (!setNativeFullscreen || (!event.ctrlKey && !event.metaKey) || textTarget(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      setZoom(event.deltaY < 0 ? 1.1 : 1 / 1.1, worldAt(event.clientX, event.clientY));
    }, { passive: false });
    listen(host, 'keydown', handleShortcut);
    listen(document, 'pointerdown', (event) => {
      if (menu && !menu.node.contains(event.target) && !menu.submenu?.node.contains(event.target) &&
        !menu.trigger?.contains(event.target)) closeMenu(false);
    }, { capture: true });
    listen(document, 'keyup', (event) => {
      if (event.key === ' ') spacePan = false;
      if (event.key.startsWith('Arrow') && nudge) flushNudge();
    });
    listen(window, 'blur', () => {
      spacePan = false;
      flushNudge(true);
      stopGesture(undefined, true);
    });
    listen(document, 'fullscreenchange', () => {
      if (fullscreenMode === 'browser' && document.fullscreenElement !== host) void changeFullscreen(false, { external: true });
    });
    fullscreenDisposer = onNativeFullscreenChange?.((active) => { if (!active && fullscreenMode === 'desktop') void changeFullscreen(false, { external: true }); });
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(scheduleFrame);
      observer.observe(viewport);
    }
  }

  function update({ target, currentRows, currentBoard, initialFilter = '' }) {
    const activeProject = getProject();
    if (!activeProject) return;
    if ((host && target !== host) || activeProject !== project) dispose();
    const changedProject = project !== activeProject;
    const nextSources = new Map((getSources?.() ?? listCorkboardSources(activeProject)).map((source) => [refKey(source.ref), source]));
    const previousSources = sources;
    const contentChanged = !equal([...previousSources?.values() || []], [...nextSources.values()]);
    allRows = currentRows;
    rowsByScene = new Map(allRows.map((row) => [row.sceneId, row]));
    sources = nextSources;
    const sceneSet = [...rowsByScene.keys()];
    const changedScenes = !equal(historyScenes, sceneSet);
    historyScenes = sceneSet;
    if (changedProject) {
      project = activeProject;
      histories = new Map();
      if (!projectPreferences.has(project)) projectPreferences.set(project, loadPreferences(project.id));
      activeId = undefined;
    } else if (changedScenes) histories.clear();
    const replace = changedProject || !graph || (!busy && currentBoard !== storedBoard);
    if (replace) {
      if (!changedProject && graph) histories.clear();
      storedBoard = currentBoard;
      try {
        graph = readBoardCollection(activeProject);
        const validGroups = new Set(graph.boards.flatMap(board => board.groups.map(group => group.id)));
        for (const id of preferences().folds) if (!validGroups.has(id)) preferences().folds.delete(id);
      } catch (error) {
        target.replaceChildren(el('p', 'freeform-status', error.message));
        return;
      }
    }
    if (!host) {
      host = target;
      const prefs = preferences();
      activeId = current()?.id ?? graph.boards.find((board) => board.id === prefs.boardId)?.id ?? graph.boards[0].id;
      camera = prefs.cameras.get(activeId) || { panX: 48, panY: 48, zoom: 0.75 };
      prefs.cameras.set(activeId, camera);
      filterText = prefs.filters.get(activeId) || (current().mode === 'scenes' ? initialFilter : '');
      frames.clear();
      buildUi();
      rebuildProjection();
      syncBoardControls();
      return;
    }
    if (!current()) selectBoard(graph.boards[0].id);
    else if (replace || changedScenes || contentChanged) {
      if (replace || changedScenes) rebuildProjection({ refreshCards: true });
      else refreshSourceCards(previousSources);
      syncBoardControls();
    }
  }

  function dispose() {
    if (!host) return;
    clearTimeout(cameraSaveTimer);
    savePreferences();
    if (fullscreenMode) void changeFullscreen(false);
    incarnation++;
    listeners?.abort();
    fullscreenDisposer?.();
    fullscreenDisposer = undefined;
    observer?.disconnect();
    observer = undefined;
    stopGesture(undefined, true);
    flushNudge(true);
    dragOffset = undefined;
    if (frame) cancelAnimationFrame(frame);
    frame = undefined;
    closeMenu(false);
    if (dialog?.open) dialog.close();
    dialog?.remove();
    dialog = undefined;
    itemList?.dispose();
    itemList = undefined;
    clearCards();
    frames.clear();
    edgeChoices.clear();
    draggedCardId = undefined;
    pendingLink = undefined;
    busy = false;
    spacePan = false;
    host = undefined;
    viewport = undefined;
    tools = undefined;
  }

  fullscreenTransition = 0;
  function drawOverview() {
    if (!tools.overview || tools.overview.hidden) return;
    const { overview, canvas, outline } = tools;
    if (overviewDirty) {
      overviewDirty = false;
      const context = canvas.getContext('2d');
      context.clearRect(0, 0, canvas.width, canvas.height);
      const marks = [...visibleIds].filter(drawable).map(id => geometry.boxes.get(id));
      const summaries = current().groups.filter(group => folded.has(group.id) && matchingMembers.get(group.id))
        .map(group => geometry.frames.get(group.id));
      overviewProjection = overviewTransform(bounds([...marks, ...summaries]), canvas.width, canvas.height);
      if (overviewProjection) {
        const style = getComputedStyle(overview);
        for (const [items, color] of [[marks, '--muted'], [summaries, '--accent']]) {
          context.fillStyle = style.getPropertyValue(color);
          for (const item of items) {
            const box = overviewProjection.map(item);
            context.fillRect(box.x, box.y, Math.max(2, box.width), Math.max(2, box.height));
          }
        }
      }
    }
    outline.hidden = !overviewProjection;
    if (!overviewProjection) return;
    const box = overviewProjection.map(viewBox());
    const low = (value, limit) => clamp(value, 0, limit - 4);
    const left = low(box.x, canvas.width), top = low(box.y, canvas.height);
    outline.style.left = left / canvas.width * 100 + '%';
    outline.style.top = top / canvas.height * 100 + '%';
    outline.style.width = clamp(box.x + box.width - left, 4, canvas.width - left) / canvas.width * 100 + '%';
    outline.style.height = clamp(box.y + box.height - top, 4, canvas.height - top) / canvas.height * 100 + '%';
  }
  return { update, pinNote, dispose, handleShortcut };
}

