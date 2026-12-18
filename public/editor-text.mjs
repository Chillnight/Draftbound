export const PAGE_BREAK_SELECTOR = 'a[data-draftbound-page-break="true"]';

export function isPageBreakMarker(element) {
  return element?.tagName === 'A' && element.getAttribute?.('data-draftbound-page-break') === 'true' &&
    element.childNodes.length === 1 && element.firstChild?.nodeType === 3 && element.firstChild.data === '\u2060';
}

// Caret font placeholders are runtime-only. Ordinary user joiners outside these
// explicitly marked spans remain real content. Map back to DOM offsets for ranges.
export function editorTextNode(node) {
  const raw = String(node.data ?? node.textContent ?? '');
  if (isPageBreakMarker(node.parentElement)) {
    return { text: '\f', toDom: (offset) => offset, toText: (offset) => offset, pageBreak: node.parentElement };
  }
  if (!raw.includes('\u2060')) return { text: raw, toDom: (offset) => offset, toText: (offset) => offset };
  const hasMarker = !!node.parentElement?.closest('[data-draftbound-caret-style^="draftbound-caret-"]');
  if (!hasMarker) return { text: raw, toDom: (offset) => offset, toText: (offset) => offset };
  const ignored = [];
  for (let i = 0; i < raw.length; i++) if (raw[i] === '\u2060') ignored.push(i);
  const toText = (offset) => offset - ignored.filter((i) => i < offset).length;
  const toDom = (offset, bias = 'start') => {
    let value = offset;
    for (const i of ignored) if (i < value || (bias === 'start' && i === value)) value++;
    return Math.min(raw.length, value);
  };
  return { text: raw.replaceAll('\u2060', ''), toDom, toText };
}
