import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, normalizeManuscriptImage, readRasterHeader } from './manuscript-image-model.mjs';

export const MANUSCRIPT_IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/bmp,.png,.jpg,.jpeg,.webp,.bmp';
export const MANUSCRIPT_IMAGE_CLIPBOARD_TYPE = 'application/x-draftbound-manuscript-image+json';
const FILE_BYTES_LIMIT = 16 * 1024 * 1024;
const PIXEL_LIMIT = 40_000_000;
const candidateName = /\.(png|jpe?g|webp|bmp)$/i;

export function manuscriptImageFiles(transfer) {
  const fileList = [...(transfer?.files || [])];
  const files = fileList.length ? fileList : [...(transfer?.items || [])]
    .filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
  return files.filter(file => file.type?.startsWith('image/') || candidateName.test(file.name));
}

export function readManuscriptImageClipboard(raw) {
  // Allow the largest canonical bitmap plus escaped metadata such as alt text.
  if (typeof raw !== 'string' || raw.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4096) return null;
  try {
    const image = normalizeManuscriptImage(JSON.parse(raw));
    // Free coordinates belong to the original placement. Anchor the copy at the paste target.
    delete image.position;
    return image;
  } catch {
    return null;
  }
}

function failed(code) { return Object.assign(new Error(code), { code }); }

async function encodedCanvas(bitmap, doc, type, scale) {
  const canvas = doc.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw failed('decode');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.88));
  const { width, height } = canvas;
  canvas.width = canvas.height = 1;
  return { blob, width, height };
}

function blobAsDataUrl(blob, view) {
  return new Promise((resolve, reject) => {
    const reader = new view.FileReader();
    reader.addEventListener('load', () => resolve(reader.result));
    reader.addEventListener('error', () => reject(failed('decode')));
    reader.readAsDataURL(blob);
  });
}

export async function decodeManuscriptImage(file, doc = document, availableBytes = () => Infinity) {
  if (!file?.size || file.size > FILE_BYTES_LIMIT) throw failed('size');
  if (Math.min(file.size, 524288) > availableBytes()) throw failed('E_EDITOR_MEMORY');
  const header = readRasterHeader(new Uint8Array(await file.slice(0, 524288).arrayBuffer()));
  if (!header || header.width < 1 || header.height < 1) throw failed('type');
  if (header.width * header.height > PIXEL_LIMIT) throw failed('size');
  const cost = file.size + 8 * header.width * header.height;
  if (cost > availableBytes()) throw failed('E_EDITOR_MEMORY');
  const view = doc.defaultView;
  let bitmap;
  try {
    bitmap = await view.createImageBitmap(file.slice(0, file.size, header.type));
    if (bitmap.width * bitmap.height > PIXEL_LIMIT) throw failed('size');
    const mime = header.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    let scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    while (scale > 0) {
      if (cost > availableBytes()) throw failed('E_EDITOR_MEMORY');
      const encoded = await encodedCanvas(bitmap, doc, mime, scale);
      if (!encoded.blob || encoded.blob.type !== mime) throw failed('decode');
      if (encoded.blob.size <= MAX_IMAGE_BYTES) {
        const src = await blobAsDataUrl(encoded.blob, view);
        return normalizeManuscriptImage({
          src, widthPx: encoded.width, heightPx: encoded.height,
          widthPct: 60, layout: 'block', align: 'center', alt: '',
        });
      }
      if (Math.max(encoded.width, encoded.height) <= 256) break;
      scale *= 0.75;
    }
    throw failed('size');
  } finally { bitmap?.close(); }
}

// A bitmap occupies its own manuscript block. It never replaces a text
// selection or splits a word, heading, or list item at an arbitrary offset.
export function insertManuscriptImageBlocks(blocks, index, images, before) {
  if (!Array.isArray(blocks) || !Number.isInteger(index) || !blocks[index] || !images.length) return null;
  const empty = block => !block.image && !block.heading && !block.kind && !block.list && !block.ruleBelow &&
    block.runs.every(run => !run.text);
  const indexToInsert = manuscriptImageBoundary(blocks, index, before || empty(blocks[index]));
  const copies = images.map(image => ({ runs: [{ text: '' }], image }));
  const next = [...blocks.slice(0, indexToInsert), ...copies, ...blocks.slice(indexToInsert)];
  // An editable landing paragraph survives at the end of an image-only scene.
  if (next.at(-1)?.image) next.push({ runs: [{ text: '' }] });
  let landing = indexToInsert + copies.length;
  while (next[landing]?.image) landing++;
  return { blocks: next, landing, indexToInsert };
}

function manuscriptImageBoundary(blocks, index, before) {
  let boundary = before ? index : index + 1;
  // A figure in the middle of a numbered list would restart its numbering.
  if (blocks[index]?.list) {
    if (before) while (blocks[boundary - 1]?.list) boundary--;
    else while (blocks[boundary]?.list) boundary++;
  }
  return boundary;
}

function imageCaretLanding(blocks, figureIndex) {
  const editable = block => !block.image && !block.runs.every(run => /^\f+$/.test(run.text));
  for (let cursor = figureIndex + 1; cursor < blocks.length; cursor++)
    if (editable(blocks[cursor])) return cursor;
  for (let cursor = figureIndex - 1; cursor >= 0; cursor--)
    if (editable(blocks[cursor])) return cursor;
  return figureIndex;
}

export function relocateManuscriptImageBlock(blocks, index, targetIndex, before, image, { preserveParagraphs = false } = {}) {
  if (!blocks[index]?.image || !blocks[targetIndex]) return null;
  let to = manuscriptImageBoundary(blocks, targetIndex, before);
  if (to > index) to--;
  const next = blocks.slice();
  next.splice(index, 1);
  next.splice(to, 0, { runs: [{ text: '' }], image });
  if (!preserveParagraphs && next.at(-1)?.image) next.push({ runs: [{ text: '' }] });
  return { blocks: next, landing: imageCaretLanding(next, to), index: to };
}

function imageSceneOffset(blocks, index) {
  let offset = 0;
  for (let cursor = 0; cursor < index && cursor < blocks.length; cursor++)
    offset += blocks[cursor].runs.reduce((total, run) => total + run.text.length, 0) +
      (cursor + 1 < blocks.length ? 2 : 0);
  return offset;
}

/** Transfer the same picture and supply exact UTF-16 separator edits for both
 * comment namespaces. Nothing inside an authored run or style is rewritten. */
export function transferManuscriptImageBlock(source, sourceIndex, destination, targetIndex, before) {
  const block = source[sourceIndex];
  if (!block?.image || !destination[targetIndex] || source === destination) return null;
  let index = manuscriptImageBoundary(destination, targetIndex, before);
  if (!before && index === destination.length && destination.at(-1)?.runs.every(run => !run.text) &&
      !destination.at(-1)?.image && !destination.at(-1)?.list && !destination.at(-1)?.heading) index--;
  const sourceBlocks = source.slice();
  sourceBlocks.splice(sourceIndex, 1);
  if (!sourceBlocks.length) sourceBlocks.push({ runs: [{ text: '' }] });
  const destinationBlocks = destination.slice();
  destinationBlocks.splice(index, 0, block);
  // An empty visual block contributes only the ordinary paragraph separator.
  const sourceOffset = imageSceneOffset(source, sourceIndex) - (sourceIndex === source.length - 1 ? 2 : 0);
  const destinationOffset = imageSceneOffset(destination, index);
  return {
    sourceBlocks, destinationBlocks, landing: imageCaretLanding(destinationBlocks, index), index,
    sourceEdit: source.length > 1 ? { start: sourceOffset, end: sourceOffset + 2, expected: '\n\n', replacement: '' } : undefined,
    destinationEdit: { start: destinationOffset, end: destinationOffset, expected: '', replacement: '\n\n' },
  };
}

export function moveManuscriptImageBlock(blocks, index, image, direction) {
  if (!blocks[index]?.image || ![-1, 1].includes(direction) || !blocks[index + direction]) return null;
  let to = index + direction;
  if (blocks[to].list) while (blocks[to + direction]?.list) to += direction;
  const next = blocks.slice();
  next.splice(index, 1);
  next.splice(to, 0, { runs: [{ text: '' }], image });
  if (next.at(-1)?.image) next.push({ runs: [{ text: '' }] });
  let landing = to + 1;
  while (next[landing]?.image) landing++;
  return { blocks: next, landing };
}
