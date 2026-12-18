// A manuscript picture occupies a paragraph with zero text. The separators around
// it still count in a scene's UTF-16 offsets. Map unchanged authored paragraphs
// by order, including empty paragraphs and duplicate text with different styles.
function authoredParagraphs(blocks) {
  const paragraphs = [];
  let start = 0;
  for (const block of blocks) {
    const text = block.runs.map(run => run.text).join('');
    if (!block.image) paragraphs.push({ start, text });
    start += text.length + 2;
  }
  return paragraphs;
}

/** Text edits carry their own exact offsets. Only image moves need a paragraph map. */
export function imageParagraphsForMutation(changes, imageOperation) {
  if (!imageOperation) return undefined;
  return new Map(changes.map(change => [change.sceneId,
    imageParagraphAnchorMap(change.beforeBlocks, change.afterBlocks)]));
}

export function imageParagraphAnchorMap(beforeBlocks, afterBlocks) {
  const before = authoredParagraphs(beforeBlocks);
  const after = authoredParagraphs(afterBlocks);
  // An image-only scene and an image at the end can acquire one editable landing paragraph.
  const longer = before.length > after.length ? before : after;
  if (before.length !== after.length && (Math.abs(before.length - after.length) !== 1 || longer.at(-1)?.text !== ''))
    throw new Error('An image operation changed authored paragraphs.');
  const segments = [];
  for (let index = 0; index < Math.min(before.length, after.length); index++) {
    const source = before[index], target = after[index];
    if (source.text !== target.text) throw new Error('An image operation changed manuscript text.');
    const previous = segments.at(-1);
    // Runs of paragraphs with identical displacement can include their unchanged separators.
    if (previous && target.start - source.start === previous.to - previous.from) {
      previous.length = source.start + source.text.length - previous.from;
    } else {
      segments.push({ from: source.start, to: target.start, length: source.text.length });
    }
  }
  return segments;
}

export function imageAnchorOffset(offset, segments, newLength) {
  if (!segments.length) return Math.min(offset, newLength);
  let low = 0, high = segments.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (segments[middle].from <= offset) low = middle + 1;
    else high = middle;
  }
  if (low === 0) return Math.max(0, segments[0].to - (segments[0].from - offset));
  const previous = segments[low - 1];
  // A point in a moved separator stays between its adjacent authored paragraphs.
  return Math.min(previous.to + (offset - previous.from), segments[low]?.to ?? newLength);
}
