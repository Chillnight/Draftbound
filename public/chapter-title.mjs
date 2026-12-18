function oneLine(value) {
  return String(value ?? '').replace(/\r\n?|\n/g, ' ');
}

export function normalizeChapterTitleValue(value, selectionStart, selectionEnd = selectionStart) {
  const source = String(value ?? ''),
    start = Number.isInteger(selectionStart) ? Math.max(0, Math.min(source.length, selectionStart)) : source.length;
  const end = Number.isInteger(selectionEnd) ? Math.max(start, Math.min(source.length, selectionEnd)) : start;
  return {
    value: oneLine(source),
    selectionStart: oneLine(source.slice(0, start)).length,
    selectionEnd: oneLine(source.slice(0, end)).length,
  };
}

export function shouldAdvanceChapterTitle(event) {
  return event?.key === 'Enter' && !event.isComposing && event.keyCode !== 229;
}

export function createChapterTitleResizeHandler(resize) {
  if (typeof resize !== 'function') throw new TypeError('resize must be a function');
  let observedWidth;
  return (entries) => {
    const width = entries?.[0]?.contentRect?.width;
    if (typeof width !== 'number' || !Number.isFinite(width) || width === observedWidth) return false;
    observedWidth = width;
    resize();
    return true;
  };
}
const titleOf = node => (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.book-chapter-title');

/** Resolve only a selection held entirely by one editable chapter heading. */
export function bookChapterTitleForRange(range, editor) {
  if (!range) return null;
  let title = titleOf(range.startContainer);
  if (!title || title !== titleOf(range.endContainer)) {
    if (range.startContainer !== range.endContainer || range.endOffset !== range.startOffset + 1) return null;
    title = range.startContainer.childNodes[range.startOffset];
  }
  return title?.matches?.('.book-chapter-title[contenteditable="plaintext-only"]') &&
    editor.contains(title) && !title.closest('[hidden],.book-opening-continuation') ? title : null;
}

/** Chromium can include the final paragraph separator when triple-clicking a title. */
export function bookChapterTitleForFormattingRange(range, editor) {
  const exact = bookChapterTitleForRange(range, editor);
  if (exact || !range || range.endOffset !== 0) return exact;
  const title = titleOf(range.startContainer);
  if (!title) return null;
  const titleSlice = range.cloneRange();
  titleSlice.setEnd(title, title.childNodes.length);
  if (!titleSlice.toString() || !bookChapterTitleForRange(titleSlice, editor)) return null;

  const chapter = title.parentElement;
  const following = chapter.classList.contains('book-opening-title-only') ? chapter.nextElementSibling : chapter;
  const scene = following?.querySelector(':scope > section[data-scene-id]');
  if (!scene || !scene.contains(range.endContainer)) return null;
  for (let node = range.endContainer; node !== scene; node = node.parentNode) {
    if (node.previousSibling) return null;
  }
  return title;
}

