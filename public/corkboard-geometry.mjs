export const RELATION = {
  association: { label: ['Verbindung', 'Association'], color: '#55877b', line: 'solid', direction: 'none' },
  ally: { label: ['Verbündet', 'Ally'], color: '#24814d', line: 'solid', direction: 'none' },
  enemy: { label: ['Verfeindet', 'Enemy'], color: '#bb5353', line: 'dash', direction: 'none' },
  influence: { label: ['Einfluss', 'Influence'], color: '#586ac4', line: 'solid', direction: 'forward' },
  question: { label: ['Frage', 'Question'], color: '#9c6b41', line: 'dot', direction: 'none' },
};

const point = (x, y) => ({ x, y });
const center = box => point(box.x + box.width / 2, box.y + box.height / 2);

// Edge paths are drawn in screen coordinates. Reuse the same drawing only
// while it covers the new viewport and the label visibility rule still holds.
export function cameraReuse(previous, next, width, height, padding) {
  if (!previous || !width || !height || !previous.width || !previous.height) return;
  const scale = next.zoom / previous.zoom;
  if (scale < 1 / 1.21 || scale > 1.21 || (previous.zoom < 0.55) !== (next.zoom < 0.55)) return;
  const x = next.panX - previous.panX * scale;
  const y = next.panY - previous.panY * scale;
  const margin = padding * scale;
  if (x > margin || y > margin || x + previous.width * scale + margin < width ||
      y + previous.height * scale + margin < height) return;
  return { x, y, scale };
}

export function bounds(boxes) {
  const extents = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const box of boxes) {
    if (!box) continue;
    extents.left = Math.min(extents.left, box.x);
    extents.top = Math.min(extents.top, box.y);
    extents.right = Math.max(extents.right, box.x + box.width);
    extents.bottom = Math.max(extents.bottom, box.y + box.height);
  }
  return Number.isFinite(extents.left)
    ? { x: extents.left, y: extents.top, width: extents.right - extents.left, height: extents.bottom - extents.top }
    : undefined;
}

export function itemBox(node) {
  const scene = node.kind === 'reference' && node.ref.kind === 'scene' && node.managed;
  const width = node.size === 'wide' ? 365 : node.size === 'small' ? 205 : scene ? 280 : 250;
  const height = node.size === 'small' ? 120 : scene ? 330 : node.kind === 'local' && node.role !== 'heading' ? 180 : 140;
  return { x: node.x, y: node.y, width, height };
}

export function groupBox(boxes) {
  const box = bounds(boxes);
  return box && { x: box.x - 20, y: box.y - 55, width: box.width + 40, height: box.height + 75 };
}

/** Project a fold into screen-independent geometry, retaining canonical node and edge IDs. */
export function projectBoardGeometry(nodes, groups, edges, folded) {
  const boxes = new Map(nodes.map(node => [node.id, itemBox(node)]));
  const frames = new Map(), summaries = new Map();
  for (const group of groups) {
    const box = groupBox(group.members.map(id => boxes.get(id)));
    if (folded.has(group.id)) {
      box.width = 250;
      box.height = 76;
      for (const id of group.members) summaries.set(id, group.id);
    }
    frames.set(group.id, box);
  }
  const endpoint = id => frames.get(summaries.get(id)) ?? boxes.get(id);
  const routes = [], shared = new Map();
  for (const edge of edges) {
    const from = summaries.get(edge.from), to = summaries.get(edge.to);
    if (from !== undefined && from === to) continue;
    if (from === undefined && to === undefined) {
      routes.push([edge]);
      continue;
    }
    // Board-wide ID uniqueness allows a group and node ID to share the same index.
    const a = from ?? edge.from, b = to ?? edge.to;
    const key = Math.min(a, b) + ':' + Math.max(a, b) + ':' + (edge.route ?? 'straight');
    let route = shared.get(key);
    if (!route) {
      route = [];
      shared.set(key, route);
      routes.push(route);
    }
    route.push(edge);
  }
  return { boxes, frames, summaries, endpoint, routes };
}

/** A padded, aspect-preserving transform with an inverse for overview navigation. */
export function overviewTransform(box, width, height, padding = 6) {
  if (!box || width <= padding * 2 || height <= padding * 2) return undefined;
  const scale = Math.min((width - padding * 2) / Math.max(1, box.width), (height - padding * 2) / Math.max(1, box.height));
  const x = (width - box.width * scale) / 2 - box.x * scale;
  const y = (height - box.height * scale) / 2 - box.y * scale;
  return {
    map: rect => ({ x: rect.x * scale + x, y: rect.y * scale + y, width: rect.width * scale, height: rect.height * scale }),
    world: (left, top) => ({ x: (left - x) / scale, y: (top - y) / scale }),
  };
}

export function edgePoints(edge, left, right) {
  const from = center(left), to = center(right);
  const anchors = [from];
  if (edge.route === 'horizontal-first') {
    const x = (from.x + to.x) / 2;
    anchors.push(point(x, from.y), point(x, to.y));
  }
  if (edge.route === 'vertical-first') {
    const y = (from.y + to.y) / 2;
    anchors.push(point(from.x, y), point(to.x, y));
  }
  anchors.push(to);
  const clip = (box, origin, target) => {
    const dx = target.x - origin.x, dy = target.y - origin.y;
    const ratio = Math.min(dx ? box.width / 2 / Math.abs(dx) : Infinity, dy ? box.height / 2 / Math.abs(dy) : Infinity, 1);
    return point(origin.x + dx * ratio, origin.y + dy * ratio);
  };
  anchors[0] = clip(left, from, anchors.find((item) => item.x !== from.x || item.y !== from.y) || to);
  const penultimate = anchors.slice(0, -1).reverse().find((item) => item.x !== to.x || item.y !== to.y) || from;
  anchors[anchors.length - 1] = clip(right, to, penultimate);
  return anchors;
}

