export const MANUSCRIPT_IMAGE_SCHEMA = 6;
export const FREE_MANUSCRIPT_IMAGE_SCHEMA = 7;
export const FREE_IMAGE_POSITION_SCALE = 10000;
export const FREE_IMAGE_Y_LIMIT = 4096;
export const MANUSCRIPT_IMAGE_LAYOUTS = Object.freeze(['block', 'wrap-left', 'wrap-right']);
export const MANUSCRIPT_IMAGE_ALIGNS = Object.freeze(['left', 'center', 'right']);
export const MAX_IMAGE_BYTES = 1_500_000;
export const MAX_MANUSCRIPT_IMAGE_DATA_CHARS = 6_000_000;
export const MAX_IMAGE_EDGE = 2048;
export const IMAGE_FIGURE_SELECTOR = 'figure[data-draftbound-manuscript-image="true"]';

const png = [137, 80, 78, 71, 13, 10, 26, 10];
const has = (bytes, signature, at = 0) => signature.every((value, index) => bytes[at + index] === value);
const ascii = (bytes, at, length) => String.fromCharCode(...bytes.slice(at, at + length));

export function readRasterHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && has(bytes, png) && ascii(bytes, 12, 4) === 'IHDR') {
    return { type: 'image/png', width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (has(bytes, [0xff, 0xd8])) {
    const sof = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
    let offset = 2;
    while (offset + 8 < bytes.length && bytes[offset] === 0xff) {
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2) break;
      if (sof.has(marker) && length >= 8) {
        return { type: 'image/jpeg', width: view.getUint16(offset + 5), height: view.getUint16(offset + 3) };
      }
      offset += length;
    }
  }
  if (bytes.length >= 30 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    const chunk = ascii(bytes, 12, 4);
    if (chunk === 'VP8X') {
      const dimension = at => 1 + bytes[at] + bytes[at + 1] * 256 + bytes[at + 2] * 65536;
      return { type: 'image/webp', width: dimension(24), height: dimension(27) };
    }
    if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const size = view.getUint32(21, true);
      return { type: 'image/webp', width: 1 + (size & 0x3fff), height: 1 + ((size >>> 14) & 0x3fff) };
    }
    if (chunk === 'VP8 ' && has(bytes, [0x9d, 0x01, 0x2a], 23)) {
      return { type: 'image/webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
  }
  if (bytes.length >= 26 && ascii(bytes, 0, 2) === 'BM' && view.getUint32(14, true) >= 40) {
    return { type: 'image/bmp', width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) };
  }
  return null;
}

function invalidImage() {
  return Object.assign(new Error('Ungültiges Manuskriptbild.'), { code: 'E_MANUSCRIPT_IMAGE' });
}

// Browser input is decoded and re-encoded before publication. Only local
// PNG/JPEG bytes can survive the canonical project and snapshot boundary.
export function normalizeManuscriptImage(image) {
  if (!image || typeof image !== 'object' || Array.isArray(image)) throw invalidImage();
  const { src, widthPx, heightPx, widthPct, layout, align, alt, position } = image;
  if (typeof src !== 'string' || src.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 30 ||
      !Number.isInteger(widthPx) || widthPx < 1 || widthPx > MAX_IMAGE_EDGE ||
      !Number.isInteger(heightPx) || heightPx < 1 || heightPx > MAX_IMAGE_EDGE ||
      !Number.isInteger(widthPct) || widthPct < 10 || widthPct > 100 ||
      !MANUSCRIPT_IMAGE_LAYOUTS.includes(layout) || !MANUSCRIPT_IMAGE_ALIGNS.includes(align) ||
      typeof alt !== 'string' || alt.length > 500) throw invalidImage();
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  if (!match || match[2].length % 4) throw invalidImage();
  let decoded;
  try { decoded = atob(match[2]); } catch { throw invalidImage(); }
  if (decoded.length > MAX_IMAGE_BYTES || btoa(decoded.slice(-((decoded.length - 1) % 3 + 1))) !== match[2].slice(-4)) throw invalidImage();
  // PNG stores both dimensions at fixed offsets; only JPEG may place them behind metadata segments.
  const headerBytes = match[1] === 'image/png' ? 24 : 524288;
  const head = Uint8Array.from(decoded.slice(0, headerBytes), char => char.charCodeAt(0));
  const raster = readRasterHeader(head);
  if (!raster || raster.type !== match[1] || raster.width !== widthPx || raster.height !== heightPx) throw invalidImage();
  if (raster.type === 'image/png' && !decoded.endsWith('\x00\x00\x00\x00IEND\xaeB\x60\x82')) throw invalidImage();
  if (raster.type === 'image/jpeg' && !decoded.endsWith('\xff\xd9')) throw invalidImage();
  return { src, widthPx, heightPx, widthPct, layout, align, alt,
    ...(position === undefined ? {} : { position: normalizeFreeImagePosition(position) }) };
}

export function normalizeFreeImagePosition(position) {
  if (!position || Object.getPrototypeOf(position) !== Object.prototype ||
      Object.keys(position).length !== 2 ||
      !Number.isInteger(position.x) || position.x < 0 || position.x > FREE_IMAGE_POSITION_SCALE ||
      !Number.isInteger(position.y) || Math.abs(position.y) > FREE_IMAGE_Y_LIMIT) {
    throw invalidImage();
  }
  return { x: position.x, y: position.y };
}

export function sameManuscriptImage(left, right) {
  return left === right || !!left && !!right && ['src', 'widthPx', 'heightPx', 'widthPct', 'layout', 'align', 'alt']
    .every(key => left[key] === right[key]) && left.position?.x === right.position?.x && left.position?.y === right.position?.y;
}

function visitManuscriptImages(project, visit) {
  const add = blocks => {
    for (const block of blocks || []) if (block?.image) visit(block.image);
  };
  const addChapter = chapter => {
    if (Array.isArray(chapter.scenes)) for (const scene of chapter.scenes) add(scene.blocks);
    else add(chapter.blocks);
  };
  for (const chapter of project.chapters || []) addChapter(chapter);
  for (const record of project.trash || []) {
    if (record.type === 'chapter') addChapter(record.item);
    else add(record.item.blocks);
  }
}

export function manuscriptImageDataChars(project) {
  let total = 0;
  visitManuscriptImages(project, image => { total += image.src?.length || 0; });
  return total;
}

export function requiredManuscriptImageSchema(project) {
  let schema = 0;
  visitManuscriptImages(project, image => {
    schema = image.position !== undefined ? FREE_MANUSCRIPT_IMAGE_SCHEMA : Math.max(schema, MANUSCRIPT_IMAGE_SCHEMA);
  });
  return schema;
}

export function requiredSnapshotImageSchema(record) {
  let minimum = 0;
  const inspect = blocks => {
    for (const block of blocks || []) {
      if (block?.image) minimum = Math.max(minimum,
        block.image.position === undefined ? MANUSCRIPT_IMAGE_SCHEMA : FREE_MANUSCRIPT_IMAGE_SCHEMA);
    }
  };
  inspect(record.blocks);
  for (const scene of record.scenes || []) inspect(scene.blocks);
  return minimum;
}
