// Use the structure tree for boundaries and the PDF.js text stream for order.
export function pdfTextGroups(items, tree) {
  const untagged = { role: null, items };
  if (!tree) return [untagged];
  const byId = new Map(), pending = [[tree, null]];
  let visited = 0;
  while (pending.length) {
    const [node, parent] = pending.pop();
    if (++visited > 100_000) return [untagged];
    if (node?.type === 'content' && typeof node.id === 'string') {
      if (!byId.has(node.id)) byId.set(node.id, parent);
      else if (byId.get(node.id) !== parent) byId.set(node.id, null);
      continue;
    }
    const paragraph = /^(?:P|H[1-6])$/.test(node?.role) ? { role: node.role } : parent;
    for (const child of node?.children || []) pending.push([child, paragraph]);
  }
  if (!byId.size) return [untagged];
  const groups = [], marked = [];
  let current, hasParagraphScope = false;
  const enter = paragraph => {
    if (!current || current.paragraph !== paragraph) {
      current = { paragraph, role: paragraph?.role ?? null, items: [] };
      groups.push(current);
    }
    return current;
  };
  for (const item of items) {
    if (item?.type === 'beginMarkedContent' || item?.type === 'beginMarkedContentProps') {
      const paragraph = byId.get(item.id) || marked.at(-1) || null;
      marked.push(paragraph);
      if (paragraph) {
        hasParagraphScope = true;
        enter(paragraph);
      }
    } else if (item?.type === 'endMarkedContent') marked.pop();
    else if (typeof item?.str === 'string') {
      const paragraph = marked.at(-1) || null;
      if (item.str.trim() || current?.paragraph === paragraph) enter(paragraph).items.push(item);
    }
  }
  return hasParagraphScope ? groups : [untagged];
}


// PDF.js exposes the Artifact tag but not its optional Pagination subtype in
// TextContent. Require both the tag and strong geometric/numbering evidence.
export function taggedPdfPageNumberItems(items, viewport, pageNumber, pageLabel) {
  const expected = typeof pageLabel === 'string' && pageLabel.trim()
    ? pageLabel.trim() : String(pageNumber);
  const candidates = new Set();
  if (!/^[0-9]{1,6}$/u.test(expected)) return candidates;

  const marked = [];
  for (const item of items) {
    if (item?.type === 'beginMarkedContent' || item?.type === 'beginMarkedContentProps') {
      marked.push(item.tag === 'Artifact' || marked.at(-1) === true);
    } else if (item?.type === 'endMarkedContent') {
      marked.pop();
    } else if (marked.at(-1) && item?.str?.trim() === expected) {
      const t = item.transform;
      if (!Array.isArray(t) || t.length !== 6 || !t.every(Number.isFinite) ||
          !(item.height > 0 && item.height < viewport.height * 0.06)) continue;
      const [x, y] = viewport.convertToViewportPoint(t[4], t[5]);
      const [, axisY] = viewport.convertToViewportPoint(t[4] + t[0], t[5] + t[1]);
      if (Math.abs(axisY - y) > 1 || x < 0 || x >= viewport.width || y < 0 || y > viewport.height) continue;
      if (Math.min(y, viewport.height - y) <= viewport.height * 0.11) candidates.add(item);
    }
  }
  // Structure groups and PDF paint order can split a visually continuous label.
  // Ambiguous pages with many matching artifacts are cheaper and safer to retain.
  if (!candidates.size || candidates.size > 16) return new Set();
  const spans = [];
  for (const item of items) {
    if (!item?.str?.trim() || !(item.width > 0) || !Array.isArray(item.transform)) continue;
    const [a, b, , , originX, originY] = item.transform;
    const length = Math.hypot(a, b);
    if (!length) continue;
    const [x, y] = viewport.convertToViewportPoint(originX, originY);
    const [endX, endY] = viewport.convertToViewportPoint(originX + a * item.width / length, originY + b * item.width / length);
    if (Math.abs(endY - y) > 1 || Math.min(y, viewport.height - y) > viewport.height * .17) continue;
    spans.push({ item, y, left: Math.min(x, endX), right: Math.max(x, endX) });
  }
  for (const span of spans) {
    if (!candidates.has(span.item)) continue;
    const size = span.item.height;
    const hasNeighbor = spans.some(other => other !== span &&
      Math.abs(other.y - span.y) <= Math.max(1, size * .4) &&
      Math.max(other.left - span.right, span.left - other.right) <= size * 2);
    if (hasNeighbor) candidates.delete(span.item);
  }
  return candidates;
}
