import { registerTranslation, uiLanguage } from './i18n.mjs';
import { sortTimelineEvents, timelineValue } from './author-tools.mjs';
import { createWindowedList } from './windowed-list.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const tr = (de, en) => {
  registerTranslation(de, en);
  return uiLanguage() === 'en' ? en : de;
};
const CATEGORIES = [
  ['character', 'Figur', 'Character'],
  ['place', 'Ort', 'Place'],
  ['group', 'Gruppe', 'Group'],
  ['lore', 'Wissen & Regeln', 'Lore & rules'],
  ['event', 'Ereignis', 'Event'],
];
const TIME_MODELS = [
  ['real', 'Reale Zeit', 'Real time'],
  ['relative', 'Relative Zeit', 'Relative time'],
  ['fictional', 'Fiktive Zeit', 'Fictional time'],
];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgElement(tag, attributes = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function actionButton(label, onClick, className = 'quiet-button') {
  const button = element('button', className);
  button.type = 'button';
  button.setAttribute('translate', 'no');
  button.append(userText(element('span'), label));
  button.addEventListener('click', onClick);
  return button;
}

function userText(node, value) {
  node.classList.add('user-text', 'user-content');
  node.setAttribute('translate', 'no');
  node.textContent = value == null ? '' : String(value);
  return node;
}

function normalizeId(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function finiteValue(value) {
  if (value === '' || value === undefined || value === null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function timelineEventDisplayLabel(event, language = uiLanguage()) {
  const explicitLabel = event?.label || event?.date;
  if (explicitLabel) return explicitLabel;

  const model = event?.timeModel || 'fictional';
  const start = timelineValue(event?.start, model);
  if (start === null) return language === 'en' ? 'No time label' : 'Ohne Zeitangabe';

  const formatValue = value => model === 'real' && Math.abs(value) >= 100_000_000_000
    ? new Date(value).toLocaleDateString(language === 'en' ? 'en-GB' : 'de-AT')
    : String(value);
  const end = timelineValue(event?.end, model);
  return end !== null && end > start ? `${formatValue(start)} – ${formatValue(end)}` : formatValue(start);
}

function references(value) {
  return [...new Set((Array.isArray(value) ? value : []).filter((item) => typeof item === 'string' && item.trim()))];
}

function parseReferences(value) {
  return [
    ...new Set(
      String(value || '')
        .split(/[\n,;]/u)
        .map((item) => item.trim())
        .filter(Boolean)
    ),
  ];
}

function buildSpatialIndex(items, boundsFor, cellSize = 320) {
  const cells = new Map();
  const bounds = new Array(items.length);
  items.forEach((item, index) => {
    const box = boundsFor(item, index);
    bounds[index] = box;
    const left = Math.floor(box.left / cellSize),
      right = Math.floor(box.right / cellSize);
    const top = Math.floor(box.top / cellSize),
      bottom = Math.floor(box.bottom / cellSize);
    for (let y = top; y <= bottom; y += 1)
      for (let x = left; x <= right; x += 1) {
        const key = `${x},${y}`;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(index);
      }
  });
  return { cells, bounds, cellSize };
}

function querySpatialIndex(index, box) {
  const candidates = new Set();
  const { cells, cellSize } = index;
  const left = Math.floor(box.left / cellSize),
    right = Math.floor(box.right / cellSize);
  const top = Math.floor(box.top / cellSize),
    bottom = Math.floor(box.bottom / cellSize);
  for (let y = top; y <= bottom; y += 1)
    for (let x = left; x <= right; x += 1) {
      for (const candidate of cells.get(`${x},${y}`) || []) candidates.add(candidate);
    }
  return [...candidates].filter((candidate) => {
    const bounds = index.bounds[candidate];
    return bounds.left <= box.right && bounds.right >= box.left && bounds.top <= box.bottom && bounds.bottom >= box.top;
  });
}

function unionBounds(a, b) {
  return {
    left: Math.min(a.left, b.left),
    right: Math.max(a.right, b.right),
    top: Math.min(a.top, b.top),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

function boundsOverlap(a, b) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}

/** A median-split bounding-volume hierarchy lets pans find crossing edges without scanning all edges. */
function buildBoundsHierarchy(items, boundsFor, leafSize = 12) {
  const entries = items.map((item, index) => ({ item, index, bounds: boundsFor(item, index) }));
  function build(partition) {
    if (!partition.length) return null;
    let bounds = partition[0].bounds;
    for (let index = 1; index < partition.length; index += 1) bounds = unionBounds(bounds, partition[index].bounds);
    if (partition.length <= leafSize) return { bounds, entries: partition };
    const axis = bounds.right - bounds.left >= bounds.bottom - bounds.top ? 'x' : 'y';
    partition.sort((a, b) =>
      axis === 'x'
        ? a.bounds.left + a.bounds.right - (b.bounds.left + b.bounds.right)
        : a.bounds.top + a.bounds.bottom - (b.bounds.top + b.bounds.bottom)
    );
    const middle = Math.floor(partition.length / 2);
    return { bounds, left: build(partition.slice(0, middle)), right: build(partition.slice(middle)) };
  }
  return { root: build(entries), size: entries.length };
}

function queryBoundsHierarchy(hierarchy, box) {
  const found = [];
  const pending = hierarchy.root ? [hierarchy.root] : [];
  while (pending.length) {
    const node = pending.pop();
    if (!boundsOverlap(node.bounds, box)) continue;
    if (node.entries) {
      for (const entry of node.entries) if (boundsOverlap(entry.bounds, box)) found.push(entry.index);
    } else {
      pending.push(node.left, node.right);
    }
  }
  return found;
}

/** Deterministic grid positions for a graph. Existing session positions remain stable. */
export function layoutGraphNodes(
  nodes,
  retainedPositions = new Map(),
  { columns = 5, cellWidth = 188, cellHeight = 150, paddingX = 112, paddingY = 82 } = {}
) {
  const ordered = [...(nodes || [])].sort((a, b) => String(a?.id ?? '').localeCompare(String(b?.id ?? '')));
  const count = ordered.length;
  const columnCount = Math.min(Math.max(1, Math.floor(columns) || 5), Math.max(1, count));
  const rowCount = Math.max(1, Math.ceil(count / columnCount));
  const width = Math.max(680, (columnCount - 1) * cellWidth + paddingX * 2);
  const height = Math.max(390, (rowCount - 1) * cellHeight + paddingY * 2);
  const positions = new Map();
  ordered.forEach((node, index) => {
    const old = retainedPositions.get(node.id);
    const point =
      old && Number.isFinite(old.x) && Number.isFinite(old.y)
        ? { x: old.x, y: old.y }
        : {
            x: columnCount === 1 ? width / 2 : paddingX + (index % columnCount) * cellWidth,
            y: paddingY + Math.floor(index / columnCount) * cellHeight,
          };
    retainedPositions.set(node.id, point);
    positions.set(node.id, point);
  });
  return { positions, width, height };
}

/** Apply the six timeline facets without interpreting display labels as values. */
export function timelineMatchesFilters(event, filters = {}) {
  if (filters.actorId && !references(event?.characterIds).includes(filters.actorId)) return false;
  if (filters.placeId && event?.placeId !== filters.placeId) return false;
  if (filters.pov && (event?.pov || '') !== filters.pov) return false;
  if (filters.storyline && (event?.storyline || '') !== filters.storyline) return false;
  if (filters.eventType && (event?.eventType || '') !== filters.eventType) return false;
  if (filters.groupId && !references(event?.groupIds).includes(filters.groupId)) return false;
  return true;
}

export function createVisualPlanning(ctx) {
  const rememberedPositions = new Map();
  let relationshipMode = 'graph';
  let relationshipCategory = 'all';
  let relationshipType = 'all';
  let selectedWorldId = '';
  let selectedRelationshipId = '';
  let graphZoom = 1;
  let graphCenter = null;
  let relationshipRenderToken = 0;
  let timelineRenderToken = 0;
  let timelineFilters = { actorId: '', placeId: '', pov: '', storyline: '', eventType: '', groupId: '' };

  const getProject = () => ctx.getProject?.() || {};
  const getBookProject = () => ctx.getBookProject?.() || getProject();
  const getWorld = () => ctx.getWorld?.() || getProject().world || [];
  const worldIndex = () => new Map(getWorld().map((entry) => [entry.id, entry]));
  const chapters = () => getBookProject().chapters || [];
  const isSeriesAttached = () => {
    const series = getBookProject().series;
    return Boolean(series && (typeof series === 'string' || series.id || series.seriesId));
  };

  function setDirtyClosed() {
    ctx.clearModalDirty?.();
    if (typeof ctx.closeModalDirect === 'function') ctx.closeModalDirect();
    else document.querySelector('#modal')?.close?.();
  }

  function addField(form, label, tag = 'input', value = '', options) {
    if (typeof ctx.field === 'function') {
      const control = ctx.field(form, label, tag, value, options);
      if (tag === 'select')
        for (const option of control.options || []) {
          option.classList.add('user-content', 'user-text');
          option.setAttribute('translate', 'no');
        }
      return control;
    }
    const wrapper = element('label');
    const control = document.createElement(tag);
    if (tag === 'select' && options) {
      for (const [key, text] of Object.entries(options)) {
        const option = element('option', '', text);
        option.value = key;
        option.classList.add('user-content', 'user-text');
        option.setAttribute('translate', 'no');
        control.append(option);
      }
    }
    if (tag === 'input') control.type = 'text';
    control.value = value ?? '';
    wrapper.append(document.createTextNode(label), control);
    form.append(wrapper);
    return control;
  }

  function addHelp(form, text, tooltip) {
    const helper = element('p', 'vp-help', text);
    if (tooltip) helper.title = tooltip;
    form.append(helper);
    return helper;
  }

  function buildOptions(entries, labelOf = (entry) => entry.title || entry.id, missingIds = []) {
    const options = { '': tr('— Keine Auswahl —', '— None —') };
    for (const entry of entries || []) {
      if (entry?.id) options[entry.id] = labelOf(entry);
    }
    for (const id of missingIds) {
      if (id && !Object.hasOwn(options, id)) options[id] = `${tr('Fehlender Link', 'Missing link')}: ${id}`;
    }
    return options;
  }

  function relationRows() {
    const project = getProject();
    return Array.isArray(project.relationships) ? project.relationships : [];
  }

  function worldEntries() {
    return Array.isArray(getWorld()) ? getWorld() : [];
  }

  function relationTypeChoices(relations) {
    return [...new Set(relations.map((item) => (item.type || '').trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b)
    );
  }

  function relationTypeFilter(form) {
    const values = { all: tr('Alle Beziehungstypen', 'All relationship types') };
    for (const type of relationTypeChoices(relationRows())) values[type] = type;
    if (relationshipType !== 'all' && !Object.hasOwn(values, relationshipType))
      values[relationshipType] = `${tr('Nicht mehr vorhanden', 'No longer available')}: ${relationshipType}`;
    const select = addField(form, tr('Beziehungstyp', 'Relationship type'), 'select', relationshipType, values);
    select.classList.add('vp-filter-control');
    select.closest('label')?.classList.add('vp-filter');
    select.addEventListener('change', () => {
      relationshipType = select.value;
      relationships();
    });
  }

  function categoryFilter(form) {
    const values = { all: tr('Alle Kategorien', 'All categories') };
    for (const [id, de, en] of CATEGORIES) values[id] = tr(de, en);
    const select = addField(form, tr('Kategorie', 'Category'), 'select', relationshipCategory, values);
    select.classList.add('vp-filter-control');
    select.closest('label')?.classList.add('vp-filter');
    select.addEventListener('change', () => {
      relationshipCategory = select.value;
      relationships();
    });
  }

  function setRelationshipSelection({ worldId = '', relationId = '' } = {}) {
    selectedWorldId = worldId;
    selectedRelationshipId = relationId;
    relationships();
  }

  function graphNodeDetails(host, entry) {
    const panel = element('section', 'vp-selection');
    panel.setAttribute('aria-live', 'polite');
    panel.append(element('h2', '', tr('Ausgewählter Eintrag', 'Selected entry')));
    if (!entry) {
      panel.append(
        element(
          'p',
          'vp-muted',
          tr('Wähle einen Eintrag oder eine Verbindung aus.', 'Select an entry or relationship.')
        )
      );
      host.append(panel);
      return;
    }
    const title = element('h3');
    userText(title, entry.title || entry.id);
    panel.append(title);
    const category = CATEGORIES.find(([id]) => id === entry.category);
    panel.append(
      element('small', 'vp-kind', category ? tr(category[1], category[2]) : tr('Welteintrag', 'World entry'))
    );
    if (entry.summary || entry.details)
      panel.append(userText(element('p', 'vp-description'), entry.summary || entry.details));
    panel.append(actionButton(tr('Welteintrag öffnen', 'Open world entry'), () => ctx.editWorld?.(entry.id)));
    host.append(panel);
  }

  function relationDetails(host, relationship, from, to) {
    const panel = element('section', 'vp-selection');
    panel.setAttribute('aria-live', 'polite');
    panel.append(element('h2', '', tr('Ausgewählte Verbindung', 'Selected relationship')));
    if (!relationship) {
      panel.append(
        element(
          'p',
          'vp-muted',
          tr('Wähle einen Eintrag oder eine Verbindung aus.', 'Select an entry or relationship.')
        )
      );
      host.append(panel);
      return;
    }
    const heading = element('h3');
    userText(heading, relationship.type || tr('Unbenannte Beziehung', 'Untitled relationship'));
    panel.append(heading);
    const sourceName = from?.title || `${tr('Fehlender Eintrag', 'Missing entry')}: ${relationship.fromId || '—'}`;
    const targetName = to?.title || `${tr('Fehlender Eintrag', 'Missing entry')}: ${relationship.toId || '—'}`;
    const endpoints = element('p', 'vp-endpoints');
    userText(endpoints, `${sourceName} ${relationship.directed ? '→' : '↔'} ${targetName}`);
    panel.append(endpoints);
    if (relationship.description) panel.append(userText(element('p', 'vp-description'), relationship.description));
    panel.append(
      element(
        'small',
        'vp-kind',
        relationship.scope === 'series' ? tr('Serie', 'Series') : tr('Dieses Buch', 'This book')
      )
    );
    panel.append(
      actionButton(
        tr('Beziehung bearbeiten', 'Edit relationship'),
        () => editRelationship(relationship),
        'primary-button'
      )
    );
    host.append(panel);
  }

  function categoryMatches(entry) {
    return relationshipCategory === 'all' || entry?.category === relationshipCategory;
  }

  function createRelationshipGraph(host, entries, relations) {
    const { positions, width, height } = layoutGraphNodes(entries, rememberedPositions);
    const nodeById = new Map(entries.map((entry) => [entry.id, entry]));
    const visibleNodes = entries.filter(categoryMatches);
    const visibleIds = new Set(visibleNodes.map((entry) => entry.id));
    const typeFiltered = relations.filter(
      (relation) => relationshipType === 'all' || (relation.type || '').trim() === relationshipType
    );
    const visibleEdges = typeFiltered.filter(
      (relation) => visibleIds.has(relation.fromId) && visibleIds.has(relation.toId)
    );
    const spatial = buildSpatialIndex(visibleNodes, (entry) => {
      const point = positions.get(entry.id) || { x: 0, y: 0 };
      return { left: point.x - 48, right: point.x + 48, top: point.y - 48, bottom: point.y + 48 };
    });
    const pairTotals = new Map();
    const pairIndexes = new Array(visibleEdges.length);
    const pairSeen = new Map();
    visibleEdges.forEach((relation, index) => {
      const pair = [relation.fromId, relation.toId].sort().join('\u0000');
      pairTotals.set(pair, (pairTotals.get(pair) || 0) + 1);
      pairIndexes[index] = { pair, index: pairSeen.get(pair) || 0 };
      pairSeen.set(pair, pairIndexes[index].index + 1);
    });
    const edgeGeometry = visibleEdges.map((relation, index) => {
      const from = positions.get(relation.fromId),
        to = positions.get(relation.toId);
      if (!from || !to) return { d: '', bounds: { left: 0, right: 0, top: 0, bottom: 0 } };
      const pairInfo = pairIndexes[index],
        total = pairTotals.get(pairInfo.pair) || 1;
      const offset = (pairInfo.index - (total - 1) / 2) * 18;
      let d;
      let points;
      if (relation.fromId === relation.toId) {
        points = [
          { x: from.x + 23, y: from.y - 30 },
          { x: from.x + 86, y: from.y - 80 },
          { x: from.x + 86, y: from.y + 80 },
          { x: from.x + 22, y: from.y + 34 },
        ];
        d = `M ${points[0].x} ${points[0].y} C ${points[1].x} ${points[1].y}, ${points[2].x} ${points[2].y}, ${points[3].x} ${points[3].y}`;
      } else {
        const dx = to.x - from.x,
          dy = to.y - from.y,
          length = Math.max(1, Math.hypot(dx, dy));
        const ux = dx / length,
          uy = dy / length,
          px = -uy,
          py = ux;
        const start = { x: from.x + ux * 40, y: from.y + uy * 40 };
        const end = { x: to.x - ux * 42, y: to.y - uy * 42 };
        const control = { x: (start.x + end.x) / 2 + px * offset, y: (start.y + end.y) / 2 + py * offset };
        points = [start, control, end];
        d = `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`;
      }
      const xs = points.map((point) => point.x),
        ys = points.map((point) => point.y);
      // Bezier curves stay inside the control-point hull; padding includes stroke and arrowhead extents.
      const padding = relation.directed ? 14 : 5;
      return {
        d,
        bounds: {
          left: Math.min(...xs) - padding,
          right: Math.max(...xs) + padding,
          top: Math.min(...ys) - padding,
          bottom: Math.max(...ys) + padding,
        },
      };
    });
    const edgeSpatial = buildBoundsHierarchy(visibleEdges, (_relation, index) => edgeGeometry[index].bounds);
    const selectedRelation = relations.find((item) => item.id === selectedRelationshipId);
    const baseWidth = Math.max(width, 960);
    const baseHeight = Math.max(390, baseWidth * 0.56);
    const panel = element('div', 'vp-graph-scroll');
    const svg = svgElement('svg', {
      class: 'vp-graph',
      viewBox: '0 0 ' + baseWidth + ' ' + baseHeight,
      role: 'group',
      'aria-label': tr(
        'Beziehungsgraph. Mit Plus und Minus zoomen. Leere Fläche ziehen zum Verschieben.',
        'Relationship graph. Zoom with plus and minus. Drag empty space to pan.'
      ),
      tabindex: '0',
    });
    svg.style.width = '100%';
    const defs = svgElement('defs');
    const marker = svgElement('marker', {
      id: 'vp-arrow',
      markerWidth: 9,
      markerHeight: 8,
      refX: 8,
      refY: 4,
      orient: 'auto',
      markerUnits: 'strokeWidth',
    });
    marker.append(svgElement('path', { d: 'M0,0 L9,4 L0,8 z', class: 'vp-arrowhead' }));
    defs.append(marker);
    const edgeLayer = svgElement('g', { class: 'vp-edges' });
    const nodeLayer = svgElement('g', { class: 'vp-nodes' });
    const count = element('p', 'vp-graph-count');
    count.setAttribute('role', 'status');
    svg.append(defs, edgeLayer, nodeLayer);

    function boxForView() {
      const viewWidth = baseWidth / graphZoom,
        viewHeight = baseHeight / graphZoom;
      graphCenter ||= { x: width / 2, y: Math.min(height / 2, viewHeight / 2) };
      return {
        x: graphCenter.x - viewWidth / 2,
        y: graphCenter.y - viewHeight / 2,
        width: viewWidth,
        height: viewHeight,
      };
    }

    function addEdge(relation, index) {
      const d = edgeGeometry[index]?.d;
      if (!d) return null;
      const fromName = nodeById.get(relation.fromId)?.title || relation.fromId;
      const toName = nodeById.get(relation.toId)?.title || relation.toId;
      const edge = svgElement('g', {
        class: 'vp-edge user-content' + (selectedRelationshipId === relation.id ? ' is-selected' : ''),
        role: 'button',
        tabindex: '0',
        translate: 'no',
        'data-relation-id': relation.id,
        'aria-label':
          fromName +
          ' ' +
          tr(relation.directed ? 'zu' : 'und', relation.directed ? 'to' : 'and') +
          ' ' +
          toName +
          ': ' +
          (relation.type || tr('Beziehung', 'relationship')),
      });
      const path = svgElement('path', { d, class: 'vp-edge-path' });
      if (relation.directed) path.setAttribute('marker-end', 'url(#vp-arrow)');
      edge.append(path);
      const title = svgElement('title');
      title.textContent =
        fromName +
        ' ' +
        (relation.directed ? '→' : '↔') +
        ' ' +
        toName +
        ' · ' +
        (relation.type || tr('Beziehung', 'relationship'));
      title.classList.add('user-content');
      title.setAttribute('translate', 'no');
      edge.append(title);
      const edit = () => {
        setRelationshipSelection({ relationId: relation.id });
        editRelationship(relation);
      };
      edge.addEventListener('click', edit);
      edge.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          edit();
        }
      });
      return edge;
    }

    function addNode(entry) {
      const point = positions.get(entry.id);
      if (!point) return null;
      const category = CATEGORIES.find(([id]) => id === entry.category);
      const node = svgElement('g', {
        class: 'vp-node user-content' + (selectedWorldId === entry.id ? ' is-selected' : ''),
        role: 'button',
        tabindex: '0',
        translate: 'no',
        'data-world-id': entry.id,
        'aria-label':
          (entry.title || entry.id) +
          ' · ' +
          (category ? tr(category[1], category[2]) : tr('Welteintrag', 'world entry')),
        transform: 'translate(' + point.x + ' ' + point.y + ')',
      });
      node.append(svgElement('circle', { r: 40, class: 'vp-node-circle category-' + (entry.category || 'other') }));
      const fullTitle = entry.title || entry.id;
      const titleLine = svgElement('text', { class: 'vp-node-title', x: 0, y: -1, 'text-anchor': 'middle' });
      titleLine.textContent = fullTitle.length > 20 ? fullTitle.slice(0, 19) + '…' : fullTitle;
      titleLine.classList.add('user-content');
      titleLine.setAttribute('translate', 'no');
      const kindLine = svgElement('text', { class: 'vp-node-kind', x: 0, y: 17, 'text-anchor': 'middle' });
      kindLine.textContent = category ? tr(category[1], category[2]) : tr('Welt', 'World');
      const title = svgElement('title');
      title.textContent = fullTitle;
      title.classList.add('user-content');
      title.setAttribute('translate', 'no');
      node.append(titleLine, kindLine, title);
      const edit = () => {
        setRelationshipSelection({ worldId: entry.id });
        ctx.editWorld?.(entry.id);
      };
      node.addEventListener('click', edit);
      node.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          edit();
        }
      });
      return node;
    }

    function renderVisible() {
      if (!svg.isConnected) return;
      const box = boxForView();
      svg.setAttribute('viewBox', box.x + ' ' + box.y + ' ' + box.width + ' ' + box.height);
      const candidates = querySpatialIndex(spatial, {
        left: box.x,
        right: box.x + box.width,
        top: box.y,
        bottom: box.y + box.height,
      });
      const nodes = candidates.map((index) => visibleNodes[index]).filter(Boolean);
      const edgeIndexes = queryBoundsHierarchy(edgeSpatial, {
        left: box.x,
        right: box.x + box.width,
        top: box.y,
        bottom: box.y + box.height,
      });
      const edges = [];
      for (const index of edgeIndexes) {
        const edge = addEdge(visibleEdges[index], index);
        if (edge) edges.push(edge);
      }
      edgeLayer.replaceChildren(...edges);
      nodeLayer.replaceChildren(...nodes.map(addNode).filter(Boolean));
      panel.dataset.nodesInView = String(nodes.length);
      panel.dataset.edgesInView = String(edges.length);
      count.textContent = tr(
        'Ansicht: ' +
          nodes.length +
          ' von ' +
          visibleNodes.length +
          ' Welteinträgen, ' +
          edges.length +
          ' von ' +
          visibleEdges.length +
          ' Verbindungen.',
        'View: ' +
          nodes.length +
          ' of ' +
          visibleNodes.length +
          ' world entries, ' +
          edges.length +
          ' of ' +
          visibleEdges.length +
          ' relationships.'
      );
    }

    let pan = null,
      frame = 0;
    const queueRender = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        renderVisible();
      });
    };
    svg.addEventListener('pointerdown', (event) => {
      if (event.target.closest?.('.vp-node,.vp-edge')) return;
      const box = boxForView();
      pan = { x: event.clientX, y: event.clientY, center: { ...graphCenter }, width: box.width, height: box.height };
      svg.setPointerCapture?.(event.pointerId);
    });
    svg.addEventListener('pointermove', (event) => {
      if (!pan) return;
      const rect = svg.getBoundingClientRect();
      graphCenter = {
        x: pan.center.x - ((event.clientX - pan.x) * pan.width) / Math.max(1, rect.width),
        y: pan.center.y - ((event.clientY - pan.y) * pan.height) / Math.max(1, rect.height),
      };
      queueRender();
    });
    svg.addEventListener('pointerup', () => {
      pan = null;
    });
    svg.addEventListener('pointercancel', () => {
      pan = null;
    });
    svg.addEventListener('keydown', (event) => {
      if (event.target !== svg || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      graphCenter ||= { x: width / 2, y: Math.min(height / 2, baseHeight / 2) };
      const step = 90 / graphZoom;
      if (event.key === 'ArrowLeft') graphCenter.x -= step;
      if (event.key === 'ArrowRight') graphCenter.x += step;
      if (event.key === 'ArrowUp') graphCenter.y -= step;
      if (event.key === 'ArrowDown') graphCenter.y += step;
      renderVisible();
    });
    svg.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        graphZoom = Math.min(18, Math.max(0.55, graphZoom * (event.deltaY < 0 ? 1.12 : 0.89)));
        renderVisible();
      },
      { passive: false }
    );

    panel.append(svg, count);
    host.append(panel);
    const controls = element('div', 'vp-zoom-controls');
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', tr('Graph vergrößern oder verschieben', 'Zoom or pan the graph'));
    controls.append(
      actionButton(tr('− Verkleinern', '− Zoom out'), () => {
        graphZoom = Math.max(0.55, graphZoom / 1.2);
        renderVisible();
      }),
      actionButton(tr('+ Vergrößern', '+ Zoom in'), () => {
        graphZoom = Math.min(18, graphZoom * 1.2);
        renderVisible();
      }),
      actionButton(tr('Ansicht zurücksetzen', 'Reset view'), () => {
        graphZoom = 1;
        graphCenter = null;
        renderVisible();
      })
    );
    host.insertBefore(controls, panel);
    const missing = typeFiltered.filter((edge) => !nodeById.has(edge.fromId) || !nodeById.has(edge.toId));
    if (missing.length) appendMissingRelations(host, missing, nodeById);
    const detailColumns = element('div', 'vp-detail-columns');
    graphNodeDetails(detailColumns, nodeById.get(selectedWorldId));
    relationDetails(
      detailColumns,
      selectedRelation,
      nodeById.get(selectedRelation?.fromId),
      nodeById.get(selectedRelation?.toId)
    );
    host.append(detailColumns);
    renderVisible();
    return { nodes: visibleNodes, edges: visibleEdges };
  }
  function endpointButton(host, entry, id, missingLabel) {
    const label = entry?.title || (id ? `${missingLabel}: ${id}` : tr('Fehlender Eintrag', 'Missing entry'));
    const button = actionButton(label, () => (entry ? ctx.editWorld?.(entry.id) : undefined), 'vp-endpoint-button');
    if (!entry) {
      button.classList.add('is-missing');
      button.disabled = true;
    }
    host.append(button);
  }

  function appendMissingRelations(host, missing, nodeById) {
    const section = element('section', 'vp-missing');
    section.append(element('h2', '', tr('Verbindungen mit fehlenden Einträgen', 'Relationships with missing entries')));
    section.append(
      element(
        'p',
        'vp-help',
        tr(
          'Diese Verbindungen bleiben gespeichert und sind hier sichtbar, bis die verknüpften Welteinträge wieder vorhanden sind.',
          'These relationships remain saved and visible here until their linked world entries are available again.'
        )
      )
    );
    const list = element('div', 'vp-missing-list');
    const renderRow = (relation) => {
      const row = element('article', 'vp-relation-row is-missing');
      const endpoints = element('div', 'vp-relation-endpoints');
      endpointButton(endpoints, nodeById.get(relation.fromId), relation.fromId, tr('Fehlt', 'Missing'));
      const type = userText(
        element('span', 'vp-relation-type'),
        `${relation.directed ? '→' : '↔'} ${relation.type || tr('Beziehung', 'relationship')}`
      );
      endpoints.append(type);
      endpointButton(endpoints, nodeById.get(relation.toId), relation.toId, tr('Fehlt', 'Missing'));
      row.append(endpoints);
      if (relation.description) row.append(userText(element('p', 'vp-description'), relation.description));
      row.append(actionButton(tr('Bearbeiten', 'Edit'), () => editRelationship(relation)));
      return row;
    };
    createWindowedList({
      container: list,
      items: missing,
      keyFor: (relation) => relation.id,
      maxHeight: 380,
      estimateHeight: (relation) => (relation.description ? 140 : 92),
      overscan: 4,
      threshold: 40,
      renderItem: renderRow,
    });
    section.append(list);
    host.append(section);
  }

  function createRelationshipList(host, entries, relations) {
    const nodeById = new Map(entries.map((entry) => [entry.id, entry]));
    const visibleIds = new Set(entries.filter(categoryMatches).map((entry) => entry.id));
    const filtered = relations.filter(
      (relation) =>
        (relationshipType === 'all' || (relation.type || '').trim() === relationshipType) &&
        (!nodeById.has(relation.fromId) ||
          !nodeById.has(relation.toId) ||
          (visibleIds.has(relation.fromId) && visibleIds.has(relation.toId)))
    );
    const list = element('div', 'vp-relation-list');
    if (!filtered.length)
      list.append(
        element('p', 'vp-empty', tr('Keine Beziehungen in dieser Auswahl.', 'No relationships match these filters.'))
      );
    const renderRow = (relation) => {
      const row = element('article', `vp-relation-row${selectedRelationshipId === relation.id ? ' is-selected' : ''}`);
      const endpoints = element('div', 'vp-relation-endpoints');
      endpointButton(endpoints, nodeById.get(relation.fromId), relation.fromId, tr('Fehlt', 'Missing'));
      endpoints.append(
        userText(
          element('span', 'vp-relation-type'),
          `${relation.directed ? '→' : '↔'} ${relation.type || tr('Beziehung', 'relationship')}`
        )
      );
      endpointButton(endpoints, nodeById.get(relation.toId), relation.toId, tr('Fehlt', 'Missing'));
      row.append(endpoints);
      if (relation.description) row.append(userText(element('p', 'vp-description'), relation.description));
      const actions = element('div', 'vp-row-actions');
      actions.append(
        actionButton(tr('Details', 'Details'), () => setRelationshipSelection({ relationId: relation.id })),
        actionButton(tr('Bearbeiten', 'Edit'), () => editRelationship(relation))
      );
      row.append(actions);
      row.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        setRelationshipSelection({ relationId: relation.id });
      });
      return row;
    };
    if (filtered.length)
      createWindowedList({
        container: list,
        items: filtered,
        keyFor: (relation) => relation.id,
        scrollElement: host.closest('.collection-view'),
        estimateHeight: (relation) => (relation.description ? 150 : 100),
        overscan: 5,
        threshold: 40,
        renderItem: renderRow,
      });
    host.append(list);
    const selected = relations.find((item) => item.id === selectedRelationshipId);
    const detailColumns = element('div', 'vp-detail-columns');
    graphNodeDetails(
      detailColumns,
      entries.find((entry) => entry.id === selectedWorldId)
    );
    relationDetails(detailColumns, selected, nodeById.get(selected?.fromId), nodeById.get(selected?.toId));
    host.append(detailColumns);
  }

  function relationships() {
    const host = document.querySelector('#relationships-content');
    if (!host) return;
    const renderToken = ++relationshipRenderToken;
    host.replaceChildren();
    const project = getProject();
    const entries = worldEntries();
    const relations = relationRows();
    const heading = element('div', 'vp-heading');
    heading.append(
      element('h1', '', tr('Beziehungsübersicht', 'Relationships')),
      actionButton(tr('+ Beziehung', '+ Relationship'), () => editRelationship(), 'primary-button')
    );
    host.append(heading);

    const controls = element('div', 'vp-controls');
    const modeButtons = element('div', 'vp-mode-buttons');
    modeButtons.setAttribute('role', 'group');
    modeButtons.setAttribute('aria-label', tr('Darstellung', 'View'));
    for (const [mode, de, en] of [
      ['graph', 'Graph', 'Graph'],
      ['list', 'Liste', 'List'],
    ]) {
      const button = actionButton(
        tr(de, en),
        () => {
          relationshipMode = mode;
          relationships();
        },
        relationshipMode === mode ? 'primary-button' : 'quiet-button'
      );
      button.setAttribute('aria-pressed', String(relationshipMode === mode));
      modeButtons.append(button);
    }
    controls.append(modeButtons);
    const filters = element('div', 'vp-filter-row');
    categoryFilter(filters);
    relationTypeFilter(filters);
    controls.append(filters);
    host.append(controls);

    if (!entries.length) {
      host.append(
        element(
          'p',
          'vp-empty',
          tr(
            'Lege Figuren oder Gruppen im Weltbau an, um Beziehungen darzustellen.',
            'Create characters or groups in Worldbuilding to map relationships.'
          )
        )
      );
      if (relations.length) createRelationshipList(host, entries, relations);
    } else if (relationshipMode === 'graph') {
      const renderGraph = async () => {
        let graph = null;
        if (typeof ctx.background?.run === 'function')
          graph = await ctx.background.run('graph', { project, worldEntries: entries });
        if (renderToken !== relationshipRenderToken || host.closest('.view')?.hidden) return;
        const graphEntries = Array.isArray(graph?.nodes) ? graph.nodes : entries;
        const graphRelations = Array.isArray(graph?.edges)
          ? graph.edges.map((edge) => edge.relationship || edge)
          : relations;
        createRelationshipGraph(host, graphEntries, graphRelations);
      };
      renderGraph().catch((error) => {
        if (renderToken !== relationshipRenderToken || host.closest('.view')?.hidden) return;
        ctx.toast?.(error?.message || String(error));
        if (entries.length + relations.length <= 500) createRelationshipGraph(host, entries, relations);
        else {
          const message = element(
            'p',
            'vp-empty vp-background-error',
            tr(
              'Der Graph konnte im Hintergrund nicht vorbereitet werden. Bitte erneut versuchen.',
              'The graph could not be prepared in the background. Please try again.'
            )
          );
          message.append(actionButton(tr('Erneut versuchen', 'Try again'), () => relationships()));
          host.append(message);
        }
      });
    } else createRelationshipList(host, entries, relations);
  }

  function saveRelationship(next) {
    if (typeof ctx.saveRelationships === 'function') return ctx.saveRelationships(next);
    const book = getBookProject();
    book.relationships = next;
    ctx.changed?.();
    ctx.refresh?.();
    return undefined;
  }

  function editRelationship(existing) {
    const project = getProject();
    const entries = worldEntries();
    if (!entries.length) {
      const body = ctx.openModal(tr('Beziehung', 'Relationship'));
      body?.append?.(
        element(
          'p',
          'vp-help',
          tr(
            'Lege zuerst Figuren, Gruppen oder andere Welteinträge im Weltbau an.',
            'Create characters, groups or other world entries in Worldbuilding first.'
          )
        )
      );
      return;
    }
    const relation = existing ? { ...existing } : null;
    const form = element('form', 'modal-form vp-modal-form');
    const body = ctx.openModal(
      tr(existing ? 'Beziehung bearbeiten' : 'Neue Beziehung', existing ? 'Edit relationship' : 'New relationship'),
      form
    );
    if (body?.append && !form.parentNode) body.append(form);
    const ids = entries.map((entry) => entry.id);
    const fromOptions = buildOptions(entries);
    const toOptions = buildOptions(entries);
    if (relation?.fromId && !ids.includes(relation.fromId))
      fromOptions[relation.fromId] = `${tr('Fehlender Link', 'Missing link')}: ${relation.fromId}`;
    if (relation?.toId && !ids.includes(relation.toId))
      toOptions[relation.toId] = `${tr('Fehlender Link', 'Missing link')}: ${relation.toId}`;
    const fromId = addField(form, tr('Von', 'From'), 'select', relation?.fromId || entries[0].id, fromOptions);
    const toId = addField(form, tr('Zu', 'To'), 'select', relation?.toId || entries[1]?.id || entries[0].id, toOptions);
    const type = addField(form, tr('Beziehungstyp', 'Relationship type'), 'input', relation?.type || '');
    type.maxLength = 500;
    type.required = true;
    const directedWrap = element('label', 'vp-checkbox-field');
    const directed = document.createElement('input');
    directed.type = 'checkbox';
    directed.checked = relation?.directed === true;
    directedWrap.append(directed, element('span', '', tr('Gerichtete Beziehung', 'Directed relationship')));
    form.append(directedWrap);
    const description = addField(form, tr('Notizen', 'Notes'), 'textarea', relation?.description || '');
    description.maxLength = 30000;
    let scope;
    if (isSeriesAttached()) {
      const choices = { book: tr('Dieses Buch', 'This book'), series: tr('Ganze Serie', 'Entire series') };
      scope = addField(form, tr('Gültigkeitsbereich', 'Scope'), 'select', relation?.scope || 'book', choices);
      addHelp(
        form,
        tr(
          'Serienbeziehungen werden in der Serienbibel gespeichert und mit den Büchern der Serie geteilt.',
          'Series relationships are stored in the series bible and shared by its books.'
        )
      );
    } else if (relation?.scope === 'series') {
      addHelp(
        form,
        tr(
          'Diese Serienbeziehung wird beibehalten. Ein Serienbereich kann bearbeitet werden, wenn die Serienbibel verfügbar ist.',
          'This series relationship will be preserved. Its scope can be edited when the series bible is available.'
        )
      );
    } else {
      addHelp(form, tr('Diese Beziehung gehört nur zu diesem Buch.', 'This relationship belongs to this book.'));
    }
    const onSave = async () => {
      const record = {
        ...relation,
        id: relation?.id || crypto.randomUUID(),
        fromId: fromId.value,
        toId: toId.value,
        type: type.value.trim(),
        directed: directed.checked,
        description: description.value,
        scope: scope?.value || relation?.scope || 'book',
      };
      const next = relationRows().map((item) => (item.id === record.id ? record : item));
      if (!relation) next.push(record);
      await saveRelationship(next);
      setDirtyClosed();
      render('relationships');
    };
    const onDelete = relation
      ? async () => {
          await saveRelationship(relationRows().filter((item) => item.id !== relation.id));
          setDirtyClosed();
          render('relationships');
        }
      : undefined;
    if (typeof ctx.formActions === 'function') ctx.formActions(form, onSave, onDelete);
  }

  function selectFilter(label, selected, options, onChange) {
    const wrapper = element('label', 'vp-filter');
    wrapper.append(element('span', '', label));
    const select = document.createElement('select');
    select.className = 'vp-filter-control';
    select.setAttribute('aria-label', label);
    for (const [id, title] of options) {
      const option = element('option', '', title);
      option.value = id;
      option.classList.add('user-content', 'user-text');
      option.setAttribute('translate', 'no');
      select.append(option);
    }
    select.value = selected;
    select.addEventListener('change', () => onChange(select.value));
    wrapper.append(select);
    return wrapper;
  }

  function idsForWorld(entries, category) {
    return entries.filter((entry) => entry.category === category);
  }

  function facetOptions(events, fieldName, labelForValue) {
    const values = [
      ...new Set(events.map((event) => event[fieldName]).filter((value) => typeof value === 'string' && value.trim())),
    ];
    return values.sort((a, b) => a.localeCompare(b)).map((value) => [value, labelForValue?.(value) || value]);
  }

  function filterOptions(events, entries) {
    const actors = new Map(idsForWorld(entries, 'character').map((entry) => [entry.id, entry.title || entry.id]));
    const places = new Map(idsForWorld(entries, 'place').map((entry) => [entry.id, entry.title || entry.id]));
    const groups = new Map(idsForWorld(entries, 'group').map((entry) => [entry.id, entry.title || entry.id]));
    for (const event of events) {
      for (const id of references(event.characterIds))
        if (!actors.has(id)) actors.set(id, `${tr('Fehlender Link', 'Missing link')}: ${id}`);
      for (const id of references(event.groupIds))
        if (!groups.has(id)) groups.set(id, `${tr('Fehlender Link', 'Missing link')}: ${id}`);
      if (event.placeId && !places.has(event.placeId))
        places.set(event.placeId, `${tr('Fehlender Link', 'Missing link')}: ${event.placeId}`);
    }
    const toPairs = (map) => [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    return {
      actors: toPairs(actors),
      places: toPairs(places),
      groups: toPairs(groups),
      povs: facetOptions(events, 'pov'),
      storylines: facetOptions(events, 'storyline'),
      types: facetOptions(events, 'eventType'),
    };
  }

  function makeTimelineFilters(host, events, entries) {
    const options = filterOptions(events, entries);
    const filters = element('div', 'vp-filter-row vp-timeline-filters');
    const facets = [
      ['actorId', tr('Figur', 'Character'), options.actors],
      ['placeId', tr('Ort', 'Place'), options.places],
      ['pov', 'POV', options.povs],
      ['storyline', tr('Handlungsstrang', 'Storyline'), options.storylines],
      ['eventType', tr('Ereignistyp', 'Event type'), options.types],
      ['groupId', tr('Gruppe', 'Group'), options.groups],
    ];
    for (const [key, label, values] of facets) {
      const all = tr('Alle', 'All');
      const choices = [['', all], ...values];
      if (timelineFilters[key] && !values.some(([value]) => value === timelineFilters[key])) {
        choices.push([
          timelineFilters[key],
          `${tr('Nicht mehr vorhanden', 'No longer available')}: ${timelineFilters[key]}`,
        ]);
      }
      filters.append(
        selectFilter(label, timelineFilters[key], choices, (value) => {
          timelineFilters[key] = value;
          timeline();
        })
      );
    }
    host.append(filters);
  }

  function eventKnownTime(event) {
    const model = event?.timeModel || 'fictional';
    if (finiteValue(event?.sortKey) !== null) return finiteValue(event.sortKey);
    const start = timelineValue(event?.start, model);
    if (start !== null) return start;
    return timelineValue(event?.date, model);
  }

  function timelineGroups(sortedEvents) {
    const order = ['real', 'relative', 'fictional'];
    const result = [];
    for (const model of order) {
      const subset = sortedEvents.filter((event) => (event.timeModel || 'fictional') === model);
      if (!subset.length) continue;
      const ordered = subset.filter((event) => eventKnownTime(event) !== null);
      const known = ordered.filter((event) => timelineAxisValue(event) !== null);
      const orderOnly = ordered.filter((event) => timelineAxisValue(event) === null);
      const unknown = subset.filter((event) => eventKnownTime(event) === null);
      result.push({ model, known, orderOnly, unknown });
    }
    const other = sortedEvents.filter((event) => !order.includes(event.timeModel || 'fictional'));
    if (other.length) result.push({ model: 'fictional', known: [], orderOnly: [], unknown: other });
    return result;
  }

  function eventLabel(event) {
    return timelineEventDisplayLabel(event);
  }

  function timelineAxisValue(event) {
    const model = event.timeModel || 'fictional';
    const start = timelineValue(event?.start, model);
    if (start !== null) return start;
    return timelineValue(event?.date, model);
  }

  function eventEndValue(event, start) {
    const end = timelineValue(event?.end, event?.timeModel || 'fictional');
    return end !== null && end >= start ? end : start;
  }

  function axisValueLabel(value, model) {
    if (model === 'real' && Math.abs(value) >= 100_000_000_000) {
      const date = new Date(value);
      if (Number.isFinite(date.getTime())) return date.toLocaleDateString(uiLanguage() === 'en' ? 'en-GB' : 'de-AT');
    }
    return String(value);
  }

  function createTimelineAxisRow(event, model, min, span) {
    const start = timelineAxisValue(event);
    const end = eventEndValue(event, start);
    const startPercent = span ? Math.max(0, Math.min(100, ((start - min) / span) * 100)) : 50;
    const endPercent = span ? Math.max(startPercent, Math.min(100, ((end - min) / span) * 100)) : startPercent;
    const row = element('div', 'vp-axis-row');
    row.setAttribute('role', 'listitem');
    const eventButton = actionButton('', () => editTimeline(event.id), 'vp-axis-event');
    eventButton.setAttribute(
      'aria-label',
      `${event.title || tr('Unbenanntes Ereignis', 'Untitled event')} · ${eventLabel(event)}`
    );
    eventButton.append(
      userText(element('strong'), event.title || tr('Unbenanntes Ereignis', 'Untitled event')),
      userText(element('small'), eventLabel(event))
    );
    const lane = element('div', 'vp-axis-lane');
    const range = element('span', 'vp-axis-range');
    range.style.left = `${startPercent}%`;
    range.style.width = `${Math.max(0, endPercent - startPercent)}%`;
    if (end > start) range.title = `${axisValueLabel(start, model)} – ${axisValueLabel(end, model)}`;
    const dot = element('span', 'vp-axis-dot');
    dot.style.left = `${startPercent}%`;
    lane.append(range, dot);
    row.append(eventButton, lane);
    return row;
  }

  function createUnorderedEventTile(event) {
    const item = actionButton('', () => editTimeline(event.id), 'vp-unknown-event');
    item.append(
      userText(element('strong'), event.title || tr('Unbenanntes Ereignis', 'Untitled event')),
      userText(element('span'), eventLabel(event))
    );
    return item;
  }

  function appendUnorderedEvents(host, events) {
    const tiles = element('div', `vp-unknown-events${events.length > 40 ? ' vp-unknown-events-virtual' : ''}`);
    if (events.length > 40) {
      createWindowedList({
        container: tiles,
        items: events,
        keyFor: (event) => event.id,
        mode: 'grid',
        maxHeight: 300,
        estimateHeight: 78,
        overscan: 3,
        threshold: 40,
        columnMinWidth: 180,
        renderItem: createUnorderedEventTile,
      });
    } else for (const event of events) tiles.append(createUnorderedEventTile(event));
    host.append(tiles);
  }

  function renderTimelineTrack(host, group) {
    const section = element('section', 'vp-timeline-group');
    const model = TIME_MODELS.find(([id]) => id === group.model);
    const title = model ? tr(model[1], model[2]) : tr('Zeitachse', 'Timeline');
    const heading = element('div', 'vp-group-heading');
    heading.append(element('h2', '', title));
    const help = element('span', 'vp-tooltip', 'i');
    help.tabIndex = 0;
    help.setAttribute('role', 'img');
    help.setAttribute(
      'aria-label',
      tr(
        'Die Achse nutzt nur numerische Start-/Endwerte oder echte ISO-Daten. Sortierschlüssel ordnen Ereignisse ohne Intervall; Anzeigenamen werden nie in Zeiten umgewandelt.',
        'The axis uses only numeric start/end values or real ISO dates. Sort keys order events without an interval; display labels are never converted into times.'
      )
    );
    help.title = help.getAttribute('aria-label');
    heading.append(help);
    section.append(heading);
    if (group.known.length) {
      let min = Infinity,
        max = -Infinity;
      for (const event of group.known) {
        const start = timelineAxisValue(event);
        min = Math.min(min, start, eventEndValue(event, start));
        max = Math.max(max, start, eventEndValue(event, start));
      }
      const span = max - min;
      const axis = element('div', 'vp-axis-scroll');
      const scale = element('div', 'vp-axis-scale');
      scale.append(
        userText(element('small'), axisValueLabel(min, group.model)),
        userText(element('small'), axisValueLabel(max, group.model))
      );
      axis.append(scale);
      const rows = element('div', 'vp-axis-rows');
      rows.setAttribute('role', 'list');
      rows.setAttribute('aria-label', `${title} · ${tr('Zeitachse', 'Timeline axis')}`);
      axis.append(rows);
      createWindowedList({
        container: rows,
        items: group.known,
        keyFor: (event) => event.id,
        mode: 'list',
        scrollElement: axis,
        estimateHeight: 43,
        overscan: 5,
        threshold: 40,
        renderItem: (event) => createTimelineAxisRow(event, group.model, min, span),
      });
      section.append(axis);
    }
    if (group.orderOnly?.length) {
      const ordered = element('div', 'vp-order-only');
      ordered.append(
        element('h3', '', tr('Sortierschlüssel ohne Zeitintervall', 'Sort-key order without a time interval'))
      );
      ordered.append(
        element(
          'p',
          'vp-help',
          tr(
            'Diese Ereignisse folgen ihrem Sortierschlüssel. Auf der Zeitachse erhalten sie keinen erfundenen Zeitpunkt.',
            'These events follow their sort key. They are not assigned an invented time on the axis.'
          )
        )
      );
      appendUnorderedEvents(ordered, group.orderOnly);
      section.append(ordered);
    }
    if (group.unknown.length) {
      const unknownWrap = element('div', 'vp-unknown-group');
      unknownWrap.append(element('h3', '', tr('Ungeordnete Zeitangaben', 'Unordered time labels')));
      unknownWrap.append(
        element(
          'p',
          'vp-help',
          tr(
            'Diese Angaben bleiben in ihrer gespeicherten Reihenfolge. Es wird keine Zeit aus dem Text abgeleitet.',
            'These labels stay in their saved order. No time is inferred from their text.'
          )
        )
      );
      appendUnorderedEvents(unknownWrap, group.unknown);
      section.append(unknownWrap);
    }
    host.append(section);
  }

  function appendWorldLink(container, world, id, label) {
    const entry = world.get(id);
    if (!id) return;
    const button = actionButton(
      entry ? entry.title || label : `${tr('Fehlender Link', 'Missing link')} (${label}): ${id}`,
      () => entry && ctx.editWorld?.(entry.id),
      'vp-link-chip'
    );
    if (!entry) {
      button.classList.add('is-missing');
      button.disabled = true;
    }
    container.append(button);
  }

  function openOriginalScene(chapterId, sceneId) {
    if (chapterId && typeof ctx.openScene === 'function') {
      ctx.openScene(chapterId, sceneId || undefined);
      return;
    }
    if (sceneId) {
      for (const chapter of chapters()) {
        if ((chapter.scenes || []).some((scene) => scene.id === sceneId)) {
          ctx.openScene?.(chapter.id, sceneId);
          return;
        }
      }
    }
  }

  function appendEventLinks(container, event, world) {
    const links = element('div', 'vp-event-links');
    if (event.placeId) appendWorldLink(links, world, event.placeId, tr('Ort', 'Place'));
    for (const id of references(event.characterIds)) appendWorldLink(links, world, id, tr('Figur', 'Character'));
    for (const id of references(event.groupIds)) appendWorldLink(links, world, id, tr('Gruppe', 'Group'));
    if (event.eventId) appendWorldLink(links, world, event.eventId, tr('Ereignis', 'Event'));
    const sceneIds = references(event.sceneIds);
    if (event.chapterId) {
      const chapter = chapters().find((item) => item.id === event.chapterId);
      const chapterButton = actionButton(
        chapter?.title || `${tr('Fehlendes Kapitel', 'Missing chapter')}: ${event.chapterId}`,
        () => chapter && openOriginalScene(event.chapterId, sceneIds[0]),
        'vp-link-chip'
      );
      if (!chapter) {
        chapterButton.classList.add('is-missing');
        chapterButton.disabled = true;
      }
      links.append(chapterButton);
    }
    for (const sceneId of sceneIds) {
      let parent;
      for (const chapter of chapters())
        if ((chapter.scenes || []).some((scene) => scene.id === sceneId)) {
          parent = chapter;
          break;
        }
      const scene = parent?.scenes?.find((item) => item.id === sceneId);
      const button = actionButton(
        scene?.title || `${tr('Fehlende Szene', 'Missing scene')}: ${sceneId}`,
        () => parent && openOriginalScene(parent.id, sceneId),
        'vp-link-chip'
      );
      if (!scene) {
        button.classList.add('is-missing');
        button.disabled = true;
      }
      links.append(button);
    }
    for (const id of references(event.links)) {
      if (
        world.has(id) ||
        chapters().some((chapter) => chapter.id === id) ||
        chapters().some((chapter) => (chapter.scenes || []).some((scene) => scene.id === id))
      ) {
        if (world.has(id)) appendWorldLink(links, world, id, tr('Verknüpfung', 'Link'));
        else {
          const chapter = chapters().find((chapter) => chapter.id === id);
          const targetChapter =
            chapter || chapters().find((chapter) => (chapter.scenes || []).some((scene) => scene.id === id));
          const scene = targetChapter?.scenes?.find((scene) => scene.id === id);
          links.append(
            actionButton(
              chapter?.title || scene?.title || id,
              () => targetChapter && openOriginalScene(targetChapter.id, scene?.id),
              'vp-link-chip'
            )
          );
        }
      } else {
        const missing = element('span', 'vp-link-chip is-missing');
        userText(missing, `${tr('Fehlender Link', 'Missing link')}: ${id}`);
        links.append(missing);
      }
    }
    if (links.childElementCount) container.append(links);
  }

  function validConflictRows(events, workerConflicts = []) {
    const world = worldIndex();
    const eventsById = new Map(events.map((event) => [event.id, event]));
    return workerConflicts.filter((conflict) => {
      if (!conflict || typeof conflict !== 'object') return false;
      const actor = world.get(conflict.actorId);
      const placeIds = Array.isArray(conflict.placeIds) ? conflict.placeIds : [];
      const eventIds = Array.isArray(conflict.eventIds) ? conflict.eventIds : [];
      const [placeA, placeB] = placeIds;
      const [eventA, eventB] = eventIds.map((id) => eventsById.get(id));
      return (
        actor?.category === 'character' &&
        Boolean(placeA && placeB && placeA !== placeB) &&
        world.get(placeA)?.category === 'place' &&
        world.get(placeB)?.category === 'place' &&
        Boolean(eventA && eventB) &&
        references(eventA.characterIds).includes(conflict.actorId) &&
        references(eventB.characterIds).includes(conflict.actorId) &&
        Number.isFinite(conflict.start) &&
        Number.isFinite(conflict.end) &&
        conflict.start < conflict.end
      );
    });
  }

  function renderConflictWarnings(host, events, workerConflicts = [], paging = null, isCurrent = () => true) {
    const initialConflicts = validConflictRows(events, workerConflicts);
    const canPage = Boolean(paging?.key && Array.isArray(paging.nextCursor));
    if (!initialConflicts.length && !canPage) return;
    const eventsById = new Map(events.map((event) => [event.id, event]));
    const world = worldIndex();
    const section = element('section', 'vp-conflicts');
    section.setAttribute('role', 'status');
    section.append(element('h2', '', tr('Mögliche Ortskonflikte', 'Possible location conflicts')));
    const list = element('div', 'vp-conflict-list');
    list.setAttribute('role', 'list');
    const controls = element('div', 'vp-conflict-pagination');
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', tr('Seiten der Konfliktliste', 'Conflict list pages'));
    const previous = actionButton(tr('Zurück', 'Previous'), () => move(-1));
    const pageLabel = element('span', 'vp-conflict-page');
    pageLabel.setAttribute('aria-live', 'polite');
    const next = actionButton(tr('Weiter', 'Next'), () => move(1));
    const error = element('span', 'vp-conflict-page-error');
    error.setAttribute('role', 'status');
    const listWindow = { current: null };
    const history = [{ cursor: [0, 1, 0], nextCursor: canPage ? [...paging.nextCursor] : null }];
    let pageIndex = 0;
    let requestPending = false;
    let retry = null;

    function updateControls() {
      const paginated = history.length > 1 || history[pageIndex]?.nextCursor;
      controls.hidden = !paginated;
      previous.disabled = requestPending || pageIndex <= 0;
      next.disabled = requestPending || !history[pageIndex]?.nextCursor;
      pageLabel.textContent = tr(`Seite ${pageIndex + 1}`, `Page ${pageIndex + 1}`);
      error.replaceChildren();
      if (retry) {
        error.append(document.createTextNode(tr('Seite konnte nicht geladen werden. ', 'Could not load page. ')));
        error.append(actionButton(tr('Erneut versuchen', 'Retry'), () => retry()));
      }
    }

    function showConflicts(pageConflicts) {
      if (listWindow.current) {
        listWindow.current.dispose();
        listWindow.current = null;
      }
      list.replaceChildren();
      const conflicts = validConflictRows(events, pageConflicts);
      if (!conflicts.length) {
        list.append(
          element(
            'p',
            'vp-muted',
            tr(
              'Auf dieser Seite gibt es keine gültigen Ortskonflikte.',
              'There are no valid location conflicts on this page.'
            )
          )
        );
        return;
      }
      listWindow.current = createWindowedList({
        container: list,
        items: conflicts,
        keyFor: (conflict, index) => conflict.eventIds.join(':') + ':' + conflict.actorId + ':' + index,
        maxHeight: 280,
        estimateHeight: 42,
        overscan: 4,
        threshold: 40,
        renderItem: (conflict) => {
          const eventA = eventsById.get(conflict.eventIds[0]);
          const eventB = eventsById.get(conflict.eventIds[1]);
          const actor = world.get(conflict.actorId)?.title || conflict.actorId;
          const placeA = world.get(conflict.placeIds[0])?.title || conflict.placeIds[0];
          const placeB = world.get(conflict.placeIds[1])?.title || conflict.placeIds[1];
          const row = element('p', 'vp-conflict-item');
          row.setAttribute('role', 'listitem');
          userText(
            row,
            `${actor}: ${eventA?.title || conflict.eventIds[0]} (${placeA}) · ${eventB?.title || conflict.eventIds[1]} (${placeB})`
          );
          return row;
        },
      });
    }

    async function loadPage(index, cursor) {
      if (requestPending || !paging?.key || !isCurrent()) return;
      requestPending = true;
      retry = null;
      updateControls();
      try {
        const page = await ctx.background.run('timeline-conflicts-page', { key: paging.key, cursor: [...cursor] });
        if (!isCurrent()) return;
        if (!Array.isArray(page?.conflicts) || page.conflicts.length > 200) {
          throw new Error(
            tr(
              'Die Hintergrundverarbeitung lieferte eine ungültige Konfliktseite.',
              'Background processing returned an invalid conflict page.'
            )
          );
        }
        const row = { cursor: [...cursor], nextCursor: Array.isArray(page.nextCursor) ? [...page.nextCursor] : null };
        history.splice(index);
        history.push(row);
        pageIndex = index;
        showConflicts(page.conflicts);
      } catch (cause) {
        if (!isCurrent()) return;
        const message = cause?.message || String(cause);
        retry = () => timeline();
        ctx.toast?.(message);
      } finally {
        if (isCurrent()) {
          requestPending = false;
          updateControls();
        }
      }
    }

    function move(direction) {
      if (requestPending) return;
      if (direction < 0 && pageIndex > 0) {
        const target = pageIndex - 1;
        loadPage(target, history[target].cursor);
      } else if (direction > 0) {
        const target = pageIndex + 1;
        const cursor = history[pageIndex]?.nextCursor;
        if (cursor) loadPage(target, cursor);
      }
    }

    controls.append(previous, pageLabel, next, error);
    section.append(controls, list);
    host.append(section);
    showConflicts(initialConflicts);
    updateControls();
  }

  function createTimelineEventCard(event, world) {
    const card = element('article', 'vp-event-card');
    const top = element('div', 'vp-event-heading');
    const title = actionButton(
      event.title || tr('Unbenanntes Ereignis', 'Untitled event'),
      () => editTimeline(event.id),
      'vp-event-title'
    );
    const label = userText(element('small', 'vp-event-label'), eventLabel(event));
    top.append(
      title,
      label,
      actionButton(tr('Bearbeiten', 'Edit'), () => editTimeline(event.id))
    );
    card.append(top);
    if (event.description) card.append(userText(element('p', 'vp-description'), event.description));
    const facts = element('div', 'vp-event-facts');
    for (const [de, en, value] of [
      ['Typ', 'Type', event.eventType],
      ['POV', 'POV', event.pov],
      ['Handlungsstrang', 'Storyline', event.storyline],
    ])
      if (value) facts.append(userText(element('span', 'vp-fact'), `${tr(de, en)}: ${value}`));
    if (facts.childElementCount) card.append(facts);
    appendEventLinks(card, event, world);
    return card;
  }

  async function timeline() {
    const host = document.querySelector('#timeline-content');
    if (!host) return;
    const renderToken = ++timelineRenderToken;
    const projectId = getBookProject()?.id;
    const isCurrent = () =>
      renderToken === timelineRenderToken &&
      host.isConnected &&
      getBookProject()?.id === projectId &&
      !host.closest('.view')?.hidden;
    host.replaceChildren();
    const book = getBookProject();
    const source = Array.isArray(book.timeline) ? book.timeline : [];
    const world = worldIndex();
    const entries = worldEntries();
    const heading = element('div', 'vp-heading');
    heading.append(
      element('h1', '', tr('Timeline', 'Timeline')),
      actionButton(tr('+ Ereignis', '+ Event'), () => editTimeline(), 'primary-button')
    );
    host.append(heading);
    makeTimelineFilters(host, source, entries);
    const filtered = source.filter((event) => timelineMatchesFilters(event, timelineFilters));
    const status = element(
      'p',
      'vp-muted vp-timeline-status',
      tr('Zeitachse wird vorbereitet …', 'Preparing timeline …')
    );
    host.append(status);
    try {
      let result;
      if (typeof ctx.background?.run === 'function')
        result = await ctx.background.run('timeline', {
          events: filtered,
          knownActors: idsForWorld(entries, 'character').map((entry) => entry.id),
          knownPlaces: idsForWorld(entries, 'place').map((entry) => entry.id),
        });
      else if (filtered.length <= 500) result = { sortedEvents: sortTimelineEvents(filtered), conflicts: [] };
      else throw new Error(tr('Hintergrundverarbeitung ist nicht verfügbar.', 'Background processing is unavailable.'));
      if (!isCurrent()) return;
      const sorted = Array.isArray(result?.sortedEvents) ? result.sortedEvents : null;
      if (!sorted)
        throw new Error(
          tr(
            'Die Hintergrundverarbeitung lieferte keine sortierte Zeitachse.',
            'Background processing did not return a sorted timeline.'
          )
        );
      status.remove();
      const groups = timelineGroups(sorted);
      if (!filtered.length)
        host.append(
          element('p', 'vp-empty', tr('Keine Ereignisse passen zu diesen Filtern.', 'No events match these filters.'))
        );
      for (const group of groups) renderTimelineTrack(host, group);
      renderConflictWarnings(
        host,
        filtered,
        Array.isArray(result.conflicts) ? result.conflicts : [],
        result.conflictPage,
        isCurrent
      );

      const list = element('section', 'vp-timeline-list');
      list.append(element('h2', '', tr('Ereignisse', 'Events')));
      const cards = element('div', 'vp-event-cards');
      if (sorted.length)
        createWindowedList({
          container: cards,
          items: sorted,
          keyFor: (event) => event.id,
          scrollElement: host.closest('.collection-view'),
          estimateHeight: (event) => (event.description ? 190 : 112),
          overscan: 5,
          threshold: 40,
          renderItem: (event) => createTimelineEventCard(event, world),
        });
      list.append(cards);
      host.append(list);
    } catch (error) {
      if (!isCurrent()) return;
      status.className = 'vp-empty vp-background-error';
      status.textContent = tr(
        'Die Zeitachse konnte nicht im Hintergrund vorbereitet werden.',
        'The timeline could not be prepared in the background.'
      );
      status.append(actionButton(tr('Erneut versuchen', 'Try again'), () => timeline()));
      ctx.toast?.(error?.message || String(error));
    }
  }

  function timelineFieldChoices(entries, category, currentId) {
    const available = idsForWorld(entries, category);
    const missing = currentId && !available.some((entry) => entry.id === currentId) ? [currentId] : [];
    return buildOptions(available, (entry) => entry.title || entry.id, missing);
  }

  function addMultiSelect(form, label, entries, selectedIds, emptyLabel = tr('Keine Auswahl', 'No selection')) {
    const wrapper = element('label', 'vp-multiselect-field');
    wrapper.append(element('span', '', label));
    const select = document.createElement('select');
    select.multiple = true;
    select.size = Math.min(Math.max(entries.length, 3), 7);
    select.setAttribute('aria-label', label);
    if (!entries.length) {
      const option = element('option', '', emptyLabel);
      option.disabled = true;
      select.append(option);
    }
    for (const entry of entries) {
      const option = element('option', '', entry.title || entry.id);
      option.value = entry.id;
      option.selected = selectedIds.includes(entry.id);
      option.classList.add('user-content', 'user-text');
      option.setAttribute('translate', 'no');
      if (entry.missing) option.textContent = `${tr('Fehlender Link', 'Missing link')}: ${entry.id}`;
      select.append(option);
    }
    for (const id of selectedIds) {
      if (entries.some((entry) => entry.id === id)) continue;
      const option = element('option', '', `${tr('Fehlender Link', 'Missing link')}: ${id}`);
      option.value = id;
      option.selected = true;
      option.classList.add('user-content', 'user-text');
      option.setAttribute('translate', 'no');
      select.append(option);
    }
    wrapper.append(select);
    form.append(wrapper);
    return select;
  }

  function allSceneEntries() {
    return chapters().flatMap((chapter) =>
      (chapter.scenes || []).map((scene) => ({
        id: scene.id,
        title: `${chapter.title || tr('Kapitel', 'Chapter')} · ${scene.title || scene.id}`,
        chapterId: chapter.id,
      }))
    );
  }

  function editTimeline(id) {
    const book = getBookProject();
    const current = (book.timeline || []).find((event) => event.id === id);
    const event = current ? { ...current } : null;
    const entries = worldEntries();
    const form = element('form', 'modal-form vp-modal-form vp-timeline-modal');
    const body = ctx.openModal(
      tr(event ? 'Ereignis bearbeiten' : 'Neues Ereignis', event ? 'Edit event' : 'New event'),
      form
    );
    if (body?.append && !form.parentNode) body.append(form);
    const title = addField(form, tr('Titel', 'Title'), 'input', event?.title || '');
    title.required = true;
    title.maxLength = 500;
    const date = addField(
      form,
      tr('Zeitangabe / bisheriges Datum', 'Time label / legacy date'),
      'input',
      event?.date || ''
    );
    date.maxLength = 100;
    const description = addField(form, tr('Beschreibung', 'Description'), 'textarea', event?.description || '');
    description.maxLength = 100000;
    const links = addField(
      form,
      tr(
        'Weitere Verknüpfungen (IDs, durch Komma oder neue Zeile getrennt)',
        'Other links (IDs, comma or newline separated)'
      ),
      'textarea',
      references(event?.links).join('\n')
    );
    links.maxLength = 100000;
    const model = addField(
      form,
      tr('Zeitmodell', 'Time model'),
      'select',
      event?.timeModel || 'fictional',
      Object.fromEntries(TIME_MODELS.map(([id, de, en]) => [id, tr(de, en)]))
    );
    model.title = tr(
      'Reale Zeit akzeptiert ISO-Daten; relative und fiktive Zeit akzeptieren Zahlen. Freie Anzeigenamen werden nie als Zeiten interpretiert.',
      'Real time accepts ISO dates; relative and fictional time accept numbers. Free display labels are never interpreted as dates.'
    );
    const label = addField(
      form,
      tr('Anzeigename der Zeit', 'Display label'),
      'input',
      event?.label ?? event?.date ?? ''
    );
    label.maxLength = 200;
    const start = addField(
      form,
      tr('Beginn (ISO-Datum oder Zahl)', 'Start (ISO date or number)'),
      'input',
      event?.start || ''
    );
    start.maxLength = 100;
    const end = addField(form, tr('Ende (ISO-Datum oder Zahl)', 'End (ISO date or number)'), 'input', event?.end || '');
    end.maxLength = 100;
    const sortKey = addField(
      form,
      tr('Expliziter Sortierschlüssel (optional)', 'Explicit sort key (optional)'),
      'input',
      event?.sortKey ?? ''
    );
    sortKey.type = 'number';
    sortKey.step = 'any';
    addHelp(
      form,
      tr(
        'Reale Zeit: ISO-Datum. Relative und fiktive Zeit: numerischer Beginn und optionales Ende. Unbekannte Anzeigenamen bleiben ungeordnet; aus Namen wird keine Zeit abgeleitet.',
        'Real time: ISO date. Relative and fictional time: numeric start and optional end. Unknown labels remain unordered; names are never used to infer time.'
      ),
      model.title
    );

    const placeId = addField(
      form,
      tr('Ort', 'Place'),
      'select',
      event?.placeId || '',
      timelineFieldChoices(entries, 'place', event?.placeId)
    );
    const characterIds = addMultiSelect(
      form,
      tr('Figuren', 'Characters'),
      idsForWorld(entries, 'character'),
      references(event?.characterIds)
    );
    const groupIds = addMultiSelect(
      form,
      tr('Gruppen', 'Groups'),
      idsForWorld(entries, 'group'),
      references(event?.groupIds)
    );
    const chapterOptions = { '': tr('— Kein Kapitel —', '— No chapter —') };
    for (const chapter of chapters()) chapterOptions[chapter.id] = chapter.title || chapter.id;
    if (event?.chapterId && !Object.hasOwn(chapterOptions, event.chapterId))
      chapterOptions[event.chapterId] = `${tr('Fehlendes Kapitel', 'Missing chapter')}: ${event.chapterId}`;
    const chapterId = addField(form, tr('Kapitel', 'Chapter'), 'select', event?.chapterId || '', chapterOptions);
    const sceneIds = addMultiSelect(form, tr('Szenen', 'Scenes'), allSceneEntries(), references(event?.sceneIds));
    const eventId = addField(
      form,
      tr('Verknüpftes Weltereignis', 'Linked world event'),
      'select',
      event?.eventId || '',
      timelineFieldChoices(entries, 'event', event?.eventId)
    );
    const eventType = addField(form, tr('Ereignistyp', 'Event type'), 'input', event?.eventType || '');
    eventType.maxLength = 500;
    const pov = addField(form, tr('Perspektive / POV', 'Point of view'), 'input', event?.pov || '');
    pov.maxLength = 2000;
    const storyline = addField(form, tr('Handlungsstrang', 'Storyline'), 'input', event?.storyline || '');
    storyline.maxLength = 2000;

    const onSave = async () => {
      const record = {
        ...event,
        id: event?.id || crypto.randomUUID(),
        title: title.value.trim(),
        date: date.value,
        description: description.value,
        links: parseReferences(links.value),
        timeModel: model.value,
        label: label.value,
        start: start.value.trim(),
        end: end.value.trim(),
        sortKey: finiteValue(sortKey.value),
        placeId: normalizeId(placeId.value),
        characterIds: [...characterIds.selectedOptions].map((option) => option.value).filter(Boolean),
        groupIds: [...groupIds.selectedOptions].map((option) => option.value).filter(Boolean),
        chapterId: normalizeId(chapterId.value),
        sceneIds: [...sceneIds.selectedOptions].map((option) => option.value).filter(Boolean),
        eventId: normalizeId(eventId.value),
        eventType: eventType.value,
        pov: pov.value,
        storyline: storyline.value,
      };
      const next = Array.isArray(book.timeline) ? [...book.timeline] : [];
      const index = next.findIndex((item) => item.id === record.id);
      if (index >= 0) next[index] = record;
      else next.push(record);
      if (typeof ctx.saveTimeline === 'function') await ctx.saveTimeline(next);
      else {
        book.timeline = next;
        ctx.changed?.();
        ctx.refresh?.();
      }
      setDirtyClosed();
      render('timeline');
    };
    const onDelete = event
      ? async () => {
          const next = (book.timeline || []).filter((item) => item.id !== event.id);
          if (typeof ctx.saveTimeline === 'function') await ctx.saveTimeline(next);
          else {
            book.timeline = next;
            ctx.changed?.();
            ctx.refresh?.();
          }
          setDirtyClosed();
          render('timeline');
        }
      : undefined;
    if (typeof ctx.formActions === 'function') ctx.formActions(form, onSave, onDelete);
    return { title, date, description, label, start, end, eventType, pov, storyline };
  }

  function render(view) {
    if (view === 'relationships') relationships();
    if (view === 'timeline') timeline();
  }

  return { render, editTimeline };
}
