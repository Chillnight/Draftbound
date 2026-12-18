import { CREATIVE_CORKBOARD_LIMITS, readBoardCollection, virtualScenePosition } from './public/corkboard-creative-model.mjs';
import { corkboardReferenceKey, listCorkboardSources, matchesCorkboardFilter, normalizeCorkboardFilter } from './public/corkboard-sources.mjs';
import { bounds as extents, edgePoints, groupBox, itemBox, RELATION } from './public/corkboard-geometry.mjs';

const paperSizes = { A4: [210, 297], A3: [297, 420], Letter: [215.9, 279.4] };
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[character]));
const number = value => Number(value.toFixed(3));
const touches = (a, b) => a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
const contains = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const scopeId = id => Number.isSafeInteger(id) && id > 0 || typeof id === 'string' && /^scene:[\w.-]{1,200}$/.test(id);

function intersection(left, right) {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const width = Math.min(left.x + left.width, right.x + right.width) - x;
  const height = Math.min(left.y + left.height, right.y + right.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : undefined;
}

export function validateBoardOutputOptions(input) {
  if (!input || !Number.isSafeInteger(input.boardId) || input.boardId < 1 || !['view', 'selection', 'board'].includes(input.scope) ||
      !['pdf', 'svg', 'print'].includes(input.format)) throw new Error('Ungültige Corkboard-Ausgabe.');
  const { boardId, scope, format, view, ids, paper = 'A4', filter = '', landscape = true, poster = false, monochrome = false } = input;
  if (!Object.hasOwn(paperSizes, paper) || typeof filter !== 'string' || filter.length > 600 ||
      [landscape, poster, monochrome].some(value => typeof value !== 'boolean')) throw new Error('Ungültige Druckeinstellungen.');
  if (scope === 'view' && (!view || !['x', 'y', 'width', 'height'].every(key => typeof view[key] === 'number' && Number.isFinite(view[key]) && Math.abs(view[key]) <= 3_000_000) || view.width <= 0 || view.height <= 0)) {
    throw new Error('Ungültiger Corkboard-Ausschnitt.');
  }
  const selected = {};
  for (const key of ['nodes', 'groups', 'edges']) {
    const list = ids?.[key] ?? [];
    if (!Array.isArray(list) || list.length > CREATIVE_CORKBOARD_LIMITS[key] || !list.every(scopeId)) throw new Error('Ungültige Corkboard-Auswahl.');
    selected[key] = new Set(list);
  }
  return { boardId, scope, format, view, selected, paper, filter, landscape, poster, monochrome };
}

function projectedSceneNodes(project, board) {
  if (board.mode !== 'scenes') return [];
  const pinned = new Set(board.nodes.filter(node => node.managed).map(node => node.ref.id));
  const starter = project.workspace?.corkboard === undefined;
  let chapterRow = 0;
  let stagedIndex = 0;
  const projected = [];
  for (const chapter of project.chapters) {
    for (const [index, scene] of chapter.scenes.entries()) {
      if (pinned.has(scene.id)) continue;
      const { x, y } = virtualScenePosition(starter, starter ? index : stagedIndex, chapterRow);
      projected.push({ id: `scene:${scene.id}`, kind: 'reference', ref: { owner: 'book', kind: 'scene', id: scene.id }, x, y, managed: true });
      stagedIndex++;
    }
    chapterRow += Math.max(1, Math.ceil(chapter.scenes.length / 4)) + 1;
  }
  return projected;
}

function padded(box, margin) {
  return box && { x: box.x - margin, y: box.y - margin, width: Math.max(1, box.width) + 2 * margin, height: Math.max(1, box.height) + 2 * margin };
}

function wrappedLines(text, limit, count) {
  if (!text || count < 1) return [];
  const lines = [];
  for (const paragraph of String(text ?? '').split(/\r?\n/u)) {
    const parts = Array.from(paragraph);
    if (!parts.length) lines.push('');
    for (let start = 0; start < parts.length; start += limit) lines.push(parts.slice(start, start + limit).join(''));
    if (lines.length > count) break;
  }
  if (lines.length > count) return [...lines.slice(0, count - 1), `${lines[count - 1]}…`];
  return lines;
}

function glyphWidth(character) {
  if (/\p{Mark}/u.test(character)) return 0;
  if (/[\s.,;:!iIl']/u.test(character)) return 0.3;
  if (/[MWmw]/u.test(character)) return 0.88;
  if (/[A-Z]/u.test(character)) return 0.67;
  return character.codePointAt(0) <= 0x024f ? 0.56 : 1;
}

function textLine(text, x, baseline, fontSize, { bold = false, centered = false, maxWidth = Infinity } = {}) {
  const advance = Math.min(maxWidth, Math.max(1, Array.from(text).reduce((sum, character) => sum + glyphWidth(character), 0) * fontSize));
  const left = centered ? x - advance / 2 : x;
  const guard = fontSize * 0.4;
  // Fix the advance in SVG so platform font substitution cannot change which lines cross a crop.
  const box = { x: left - guard, y: baseline - fontSize - guard, width: advance + 2 * guard, height: fontSize + 2 * guard };
  return { text, x, baseline, fontSize, advance, box, bold, centered };
}

function nodePanel(node, source, titleOnly = false) {
  const box = itemBox(node);
  const sourceTitle = source?.title || '—';
  const title = node.kind === 'local' ? node.title : (titleOnly ? sourceTitle : node.caption || sourceTitle);
  const titleLines = wrappedLines(title, Math.floor((box.width - 24) / 8), 3);
  if (titleOnly) {
    const height = 17 * titleLines.length + 15;
    box.y += (box.height - height) / 2;
    box.height = height;
  }
  const body = !titleOnly && node.kind === 'local' ? node.body : '';
  const bodyLines = wrappedLines(body, Math.floor((box.width - 24) / 6.5), Math.floor((box.height - 56 - 14 * titleLines.length) / 16));
  const maxWidth = box.width - 24;
  return {
    ...box, kind: 'panel', color: node.color,
    lines: [
      ...titleLines.map((line, index) => textLine(line, box.x + 12, box.y + 23 + index * 17, 15, { bold: true, maxWidth })),
      ...bodyLines.map((line, index) => textLine(line, box.x + 12, box.y + 27 + titleLines.length * 17 + index * 16, 13, { maxWidth })),
    ],
  };
}

export function prepareBoardOutput(project, bible, options) {
  const board = readBoardCollection(project).boards.find(entry => entry.id === options.boardId);
  if (!board) throw new Error('Das Corkboard ist nicht mehr verfügbar.');
  const sources = new Map(listCorkboardSources(project, bible).map(source => [corkboardReferenceKey(source.ref), source]));
  const selection = options.scope === 'selection';
  const includedGroups = board.groups.filter(group => !selection || options.selected.groups.has(group.id));
  const selectedNodeIds = new Set(options.selected.nodes);
  if (selection) for (const group of includedGroups) for (const id of group.members) selectedNodeIds.add(id);
  const search = options.scope === 'board' ? '' : normalizeCorkboardFilter(options.filter);
  const visible = new Map();
  const nodes = new Map();
  for (const node of [...board.nodes, ...projectedSceneNodes(project, board)]) {
    const source = node.ref && sources.get(corkboardReferenceKey(node.ref));
    if ((node.managed && !source) || !matchesCorkboardFilter(node, source, search)) continue;
    visible.set(node.id, { node, source });
    if (!selection || selectedNodeIds.has(node.id) || (node.managed && selectedNodeIds.has(`scene:${node.ref.id}`))) {
      nodes.set(node.id, nodePanel(node, source));
    }
  }
  const groups = includedGroups.flatMap(group => {
    const box = groupBox(group.members.map(id => nodes.get(id)));
    if (!box) return [];
    const line = textLine(group.name, box.x + 8, box.y + 14, 13);
    return [{ kind: 'group', ...extents([box, line.box]), frame: box, lines: [line], color: group.color }];
  });
  const stubs = new Map();
  function endpoint(id, explicitEdge) {
    if (nodes.has(id)) return nodes.get(id);
    if (!explicitEdge) return undefined;
    if (!stubs.has(id)) {
      const { node, source } = visible.get(id);
      stubs.set(id, nodePanel(node, source, true));
    }
    return stubs.get(id);
  }

  const edges = [];
  for (const edge of board.edges) {
    if (!visible.has(edge.from) || !visible.has(edge.to)) continue;
    const explicitEdge = selection && options.selected.edges.has(edge.id);
    const left = endpoint(edge.from, explicitEdge), right = endpoint(edge.to, explicitEdge);
    if (!left || !right) continue;
    const points = edgePoints(edge, left, right);
    const first = points[0], last = points.at(-1);
    const style = RELATION[edge.relation];
    const color = options.monochrome ? '#242424' : edge.color ?? style.color;
    const dash = { solid: '', dash: '8 5', dot: '2 5' }[edge.line ?? style.line];
    const middleX = number((first.x + last.x) / 2), middleY = number((first.y + last.y) / 2);
    const lines = edge.label ? [textLine(edge.label, middleX, middleY - 7, 13, { centered: true })] : [];
    const path = points.map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'} ${number(x)} ${number(y)}`).join(' ');
    const pathBox = padded(extents(points.map(point => ({ ...point, width: 0, height: 0 }))), 14);
    edges.push({ kind: 'edge', ...extents([pathBox, ...lines.map(line => line.box)]),
      path, dash, color, lines, direction: edge.direction ?? style.direction });
  }
  const elements = [...groups, ...edges, ...nodes.values(), ...stubs.values()];
  const bounds = options.scope === 'view' ? options.view : padded(extents(elements), 24);
  if (!bounds || !elements.some(element => touches(element, bounds))) throw new Error('In diesem Ausschnitt sind keine Corkboard-Inhalte sichtbar.');
  return { elements, bounds };
}

function svgText(line, clip, outputBounds) {
  // Redact at the scope boundary. An authorized line may continue on the next poster sheet.
  if (!line.text || !contains(outputBounds, line.box) || !touches(clip, line.box)) return '';
  const { x, baseline, fontSize, advance } = line;
  const style = line.centered ? ' text-anchor="middle" paint-order="stroke" stroke="white" stroke-width="3"' : line.bold ? ' font-weight="600"' : '';
  return `<text x="${x}" y="${baseline}" font-size="${fontSize}" textLength="${advance}" lengthAdjust="spacingAndGlyphs"${style}>${escape(line.text)}</text>`;
}

function svgElement(element, monochrome, clip, outputBounds, arrowId) {
  const { x, y, width, height } = element;
  const text = element.lines.map(line => svgText(line, clip, outputBounds)).join('');
  if (element.kind === 'edge') {
    const color = escape(element.color);
    const dash = element.dash ? ` stroke-dasharray="${escape(element.dash)}"` : '';
    const front = element.direction === 'forward' || element.direction === 'both' ? ` marker-end="url(#${arrowId})"` : '';
    const back = element.direction === 'both' ? ` marker-start="url(#${arrowId})"` : '';
    return `<path d="${element.path}" fill="none" stroke="${color}" stroke-width="2"${dash}${front}${back}/>${text}`;
  }
  const accent = monochrome ? '#383838' : element.color ?? '#54786f';
  if (element.kind === 'group') return `<rect ${rectAttributes(element.frame)} rx="9" fill="${escape(accent)}" fill-opacity="0.07" stroke="${escape(accent)}" stroke-dasharray="5 4"/>${text}`;
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="white" stroke="${escape(accent)}"/>${text}`;
}

function rectAttributes({ x, y, width, height }) {
  return `x="${x}" y="${y}" width="${width}" height="${height}"`;
}

export function boardSvg(projection, options, page = projection.bounds, sheet = 0) {
  const viewport = [page.x, page.y, page.width, page.height].join(' ');
  const clip = intersection(page, projection.bounds);
  const arrowId = `arrow-${sheet}`;
  const clipId = `content-${sheet}`;
  const visible = clip ? projection.elements.filter(item => touches(item, clip)) : [];
  const clipping = clip ? `<clipPath id="${clipId}"><rect ${rectAttributes(clip)}/></clipPath>` : '';
  const content = visible.length ? `<g clip-path="url(#${clipId})">${visible.map(item => svgElement(item, options.monochrome, clip, projection.bounds, arrowId)).join('')}</g>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewport}" overflow="hidden" font-family="Segoe UI, sans-serif" fill="#172520" aria-label="Corkboard"><defs><marker id="${arrowId}" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse"><path d="M 0 0 L 6 3 L 0 6 Z" fill="context-stroke"/></marker>${clipping}</defs><rect ${rectAttributes(page)} fill="white"/>${content}</svg>`;
}

export function boardPrintHtml(projection, options, nonce) {
  const [short, long] = paperSizes[options.paper];
  const [width, height] = options.landscape ? [long, short] : [short, long];
  const pxPerMm = 96 / 25.4;
  const printable = [(width - 24) * pxPerMm, (height - 24) * pxPerMm];
  const overlap = 5 * pxPerMm;
  const strides = printable.map(size => size - overlap);
  const { bounds } = projection;
  const columns = options.poster ? Math.max(1, Math.ceil((bounds.width - overlap) / strides[0])) : 1;
  const rows = options.poster ? Math.max(1, Math.ceil((bounds.height - overlap) / strides[1])) : 1;
  if (rows * columns > 100 || rows * columns * projection.elements.length > 250_000) throw new Error('Der Posterdruck ist zu groß. Wähle einen Ausschnitt oder passe das Corkboard auf eine Seite ein.');
  const sheets = [];
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const viewport = options.poster
      ? { x: bounds.x + column * strides[0], y: bounds.y + row * strides[1], width: printable[0], height: printable[1] }
      : bounds;
    const label = options.poster ? `<footer>${row + 1}/${rows} · ${column + 1}/${columns}</footer>` : '';
    // Keep poster coordinates at full paper size. boardSvg clips the content to the captured bounds.
    const svg = boardSvg(projection, options, viewport, sheets.length);
    sheets.push(`<section>${svg}${label}</section>`);
  }
  const controls = options.browserPreview ? '<div class="print-controls"><button type="button" id="print-board">Drucken / Print</button></div><script defer src="/corkboard-print.js"></script>' : '';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Corkboard</title><style nonce="${escape(nonce)}">@page{size:${width}mm ${height}mm;margin:12mm}*{box-sizing:border-box}body{margin:0;background:white}section{height:${height - 24}mm;width:${width - 24}mm;position:relative;break-after:page}section:last-child{break-after:auto}svg{width:100%;height:100%;display:block}footer{position:absolute;right:2mm;bottom:1mm;font:10px sans-serif;color:#303030}.print-controls{padding:8px;position:sticky;top:0;background:white;z-index:1}@media print{.print-controls{display:none}}</style></head><body data-board-ready>${controls}${sheets.join('')}</body></html>`;
}
