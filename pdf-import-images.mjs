import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, MAX_MANUSCRIPT_IMAGE_DATA_CHARS } from './public/manuscript-image-model.mjs';

// Bound source decoding, rendered area, encoded payload and placement count separately.
// PDF.js enforces the source limit before allocating a decoded image.
export const MAX_PDF_IMAGE_PIXELS = 16_000_000;
const MAX_PAGE_PIXELS = 2_500_000;
const MAX_DOCUMENT_PIXELS = 96_000_000;
const MAX_PLACEMENTS = 256;
const MAX_RENDER_EDGE = 2500;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function countPlacements({ fnArray, argsArray }, ops) {
  let count = 0;
  for (let i = 0; i < fnArray.length; i++) {
    switch (fnArray[i]) {
      case ops.paintImageXObject: case ops.paintInlineImageXObject:
      case ops.paintImageMaskXObject: case ops.paintSolidColorImageMask: count++; break;
      case ops.paintImageXObjectRepeat: count += argsArray[i][3].length / 2; break;
      case ops.paintImageMaskXObjectRepeat: count += argsArray[i].at(-1).length / 2; break;
      case ops.paintInlineImageXObjectGroup: count += argsArray[i][1].length; break;
      case ops.paintImageMaskXObjectGroup: count += argsArray[i][0].length; break;
    }
  }
  return count;
}

function placementPolygons(coords, width, height) {
  const placements = [];
  for (let i = 0; i + 5 < coords.length && placements.length < MAX_PLACEMENTS; i += 6) {
    const [ax, ay, bx, by, cx, cy] = coords.slice(i, i + 6);
    const points = [[ax, ay], [bx, by], [bx + cx - ax, by + cy - ay], [cx, cy]].map(([x,y]) => [x * width, y * height]);
    const xs = points.map(([x]) => x), ys = points.map(([,y]) => y);
    const left = clamp(Math.round(Math.min(...xs)), 0, width), right = clamp(Math.round(Math.max(...xs)), 0, width);
    const top = clamp(Math.round(Math.min(...ys)), 0, height), bottom = clamp(Math.round(Math.max(...ys)), 0, height);
    if (right > left && bottom > top) placements.push({ left, right, top, bottom, points });
  }
  return placements;
}

// PDF.js coalesces long runs of the same symbol in its display list. Its image
// tracker does not record optimized batches. For simple, unclipped pages, recover
// those placements from the renderer's live transform, not raw object dimensions.
// In nested, clipped or optional-content groups we explicitly report an omission
// rather than manufacture a rectangle from an uncertain coordinate system.
function repeatTracker(list, ops, canvas, coords) {
  const complex = new Set([ops.clip, ops.eoClip, ops.beginGroup, ops.beginAnnotation, ops.paintFormXObjectBegin, ops.beginMarkedContentProps, ops.setGState, ops.shadingFill]);
  if (list.fnArray.some(op => complex.has(op))) return undefined;
  const ctx = canvas.getContext('2d');
  const record = (a,b,c,d,e,f) => {
    if (coords.length >= MAX_PLACEMENTS * 6) return;
    const transform = ctx.getTransform();
    for (const [x, y] of [[e+c,f+d],[e,f],[e+a+c,f+b+d]]) {
      coords.push((transform.a*x + transform.c*y + transform.e) / canvas.width, (transform.b*x + transform.d*y + transform.f) / canvas.height);
    }
  };
  return (index, display) => {
    const op = display.fnArray[index], args = display.argsArray[index];
    if (op === ops.paintImageXObjectRepeat) {
      const [, sx, sy, positions] = args;
      for (let i=0; i+1<positions.length && coords.length < MAX_PLACEMENTS*6; i+=2) record(sx,0,0,sy,positions[i],positions[i+1]);
    } else if (op === ops.paintInlineImageXObjectGroup) {
      for (const item of args[1]) { if (coords.length >= MAX_PLACEMENTS*6) break; record(...item.transform); }
    }
    return true;
  };
}

function textBounds(items, viewport) {
  return items.filter(item => item.str?.trim() && item.transform).map(item => {
    const [a,b,,,x,y] = item.transform, length = Math.hypot(a,b) || 1;
    const dx = a / length, dy = b / length, w = item.width || 0, h = item.height || length;
    const points = [[0,-0.3*h],[0,1.15*h],[w,-0.3*h],[w,1.15*h]]
      .map(([u,v]) => viewport.convertToViewportPoint(x + dx*u - dy*v, y + dy*u + dx*v));
    const xs = points.map(([px]) => px), ys = points.map(([,py]) => py);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  });
}

function cropPlacement(createCanvas, source, area, withoutText) {
  const width = area.right - area.left, height = area.bottom - area.top;
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height));
  const canvas = createCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const ctx = canvas.getContext('2d');
  // Clip rotated/sheared placements; their bounding rectangles can contain unrelated text.
  ctx.save();
  ctx.scale(canvas.width / width, canvas.height / height);
  ctx.translate(-area.left, -area.top);
  ctx.beginPath();
  area.points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath(); ctx.clip(); ctx.drawImage(source, 0, 0); ctx.restore();
  if (withoutText) {
    // Never import previously covered source pixels. Where visible glyphs really changed
    // a pixel, make it transparent instead of substituting the hidden artwork.
    const clean = cropPlacement(createCanvas, withoutText, area, null);
    const actual = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const reference = clean.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    for (let i = 0; i < actual.data.length; i += 4) {
      if (actual.data[i] !== reference[i] || actual.data[i+1] !== reference[i+1] ||
          actual.data[i+2] !== reference[i+2] || actual.data[i+3] !== reference[i+3]) actual.data.fill(0, i, i+4);
    }
    ctx.putImageData(actual, 0, 0);
    clean.width = 1;
  }
  return canvas;
}

function encodePlacement(createCanvas, source, area, withoutText, availableChars) {
  let canvas = cropPlacement(createCanvas, source, area, withoutText);
  try {
    const allowedBytes = Math.min(MAX_IMAGE_BYTES, Math.floor((availableChars - 22) / 4) * 3);
    if (allowedBytes < 96) return null;
    for (let pass = 0; pass < 4; pass++) {
      const buffer = canvas.toBuffer('image/png');
      if (buffer.length <= allowedBytes) return {
        src: 'data:image/png;base64,' + buffer.toString('base64'), widthPx: canvas.width, heightPx: canvas.height,
        widthPct: clamp(Math.round(100 * (area.right - area.left) / source.width), 10, 100),
        layout: 'block', align: area.right < source.width * 0.6 ? 'left' : area.left > source.width * 0.4 ? 'right' : 'center', alt: '',
      };
      // Avoid degrading images to a meaningless thumbnail just to fit the budget.
      if (pass === 3 || Math.max(canvas.width, canvas.height) < 128) break;
      const reduction = Math.max(0.5, Math.min(0.8, 0.9 * Math.sqrt(allowedBytes / buffer.length)));
      const next = createCanvas(Math.max(1, Math.round(canvas.width * reduction)), Math.max(1, Math.round(canvas.height * reduction)));
      next.getContext('2d').drawImage(canvas, 0, 0, next.width, next.height);
      canvas.width = 1; canvas = next;
    }
    return null;
  } finally { canvas.width = 1; }
}

/** Per-document raster extraction budget. Coordinates returned are normalized visual page coordinates. */
export class PdfImageImporter {
  #pixels = 0;
  #attempts = 0;
  #chars = 0;
  #omitted = 0;
  #unknownPages = 0;
  #overlaps = 0;
  #oversizePages = 0;

  async readPage(page, pdfjs, items, recoveryPage) {
    let expected = 0, source, withoutText, recovered;
    const results = [];
    try {
      if (this.#attempts >= MAX_PLACEMENTS || this.#pixels >= MAX_DOCUMENT_PIXELS || this.#chars + 150 > MAX_MANUSCRIPT_IMAGE_DATA_CHARS) {
        this.#unknownPages++; return results;
      }
      let list = await page.getOperatorList();
      // Some PDF.js worker failures resolve the strict operator list as empty.
      // Distinguish a genuinely blank page from partial recovery without parsing
      // PDF syntax twice ourselves or dropping other usable images on the same page.
      if (!list.fnArray.length && recoveryPage) {
        recovered = await recoveryPage(page.pageNumber);
        const fallback = await recovered.getOperatorList();
        if (fallback.fnArray.length || items.some(item => item.str?.trim())) this.#unknownPages++;
        page = recovered; list = fallback;
      }
      expected = countPlacements(list, pdfjs.OPS);
      if (!expected) return results;
      const unit = page.getViewport({ scale: 1 });
      const scale = Math.min(2, MAX_RENDER_EDGE / Math.max(unit.width, unit.height), Math.sqrt(MAX_PAGE_PIXELS / (unit.width * unit.height)));
      if (!Number.isFinite(scale) || scale <= 0) return results;
      const view = page.getViewport({ scale });
      const width = Math.max(1, Math.ceil(view.width)), height = Math.max(1, Math.ceil(view.height));
      const pixels = width * height;
      if (this.#pixels + pixels > MAX_DOCUMENT_PIXELS) return results;
      this.#pixels += pixels;
      const { createCanvas } = await import('@napi-rs/canvas');
      source = createCanvas(width, height);
      const optimized = [];
      await page.render({ canvas: source, viewport: view, recordImages: true,
        operationsFilter: repeatTracker(list, pdfjs.OPS, source, optimized) }).promise;
      const placements = [...placementPolygons(page.imageCoordinates ?? [], width, height), ...placementPolygons(optimized, width, height)];
      const text = textBounds(items, view);
      const textOps = new Set([pdfjs.OPS.showText, pdfjs.OPS.showSpacedText, pdfjs.OPS.nextLineShowText, pdfjs.OPS.nextLineSetSpacingShowText]);
      for (const area of placements) {
        if (this.#attempts >= MAX_PLACEMENTS || this.#chars + 150 > MAX_MANUSCRIPT_IMAGE_DATA_CHARS) break;
        this.#attempts++;
        const overlaps = text.some(box => area.left < box.right && box.left < area.right && area.top < box.bottom && box.top < area.bottom);
        if (overlaps && !withoutText) {
          if (this.#pixels + pixels > MAX_DOCUMENT_PIXELS) continue;
          this.#pixels += pixels;
          withoutText = createCanvas(width, height);
          await page.render({ canvas: withoutText, viewport: view,
            operationsFilter: (index, operators) => !textOps.has(operators.fnArray[index]) }).promise;
        }
        const image = encodePlacement(createCanvas, source, area, overlaps ? withoutText : null, MAX_MANUSCRIPT_IMAGE_DATA_CHARS - this.#chars);
        if (!image) continue;
        if (overlaps) this.#overlaps++;
        this.#chars += image.src.length;
        results.push({ image, top: area.top / view.height, left: area.left / view.width });
      }
    } catch (error) {
      if (!expected) this.#unknownPages++;
      if (String(error?.message).includes('Image exceeded maximum allowed size')) this.#oversizePages++;
    } finally {
      this.#omitted += Math.max(0, expected - results.length);
      if (source) source.width = 1;
      if (withoutText) withoutText.width = 1;
      recovered?.cleanup();
    }
    return results.sort((a,b) => a.top - b.top || a.left - b.left);
  }

  get warnings() {
    const warnings = [];
    if (this.#oversizePages) warnings.push({ code: 'PDF_IMAGE_SOURCE_LIMIT',
      message: `Auf ${this.#oversizePages} Seite(n) konnte die Bildauswertung wegen eines Rasterbildes über 16 Megapixel nicht abgeschlossen werden. Der auswählbare Text bleibt erhalten.`,
      englishMessage: `Image handling could not complete on ${this.#oversizePages} page(s) containing a raster over 16 megapixels. Selectable text is retained.` });
    if (this.#omitted || this.#unknownPages) warnings.push({ code: 'PDF_IMAGES_OMITTED',
      message: `Nicht übernommene Rasterbild-Platzierungen: ${this.#omitted}. Seiten mit unvollständiger Bildauswertung: ${this.#unknownPages}. Mögliche Gründe sind Masken, unsichtbare Bilder, nicht unterstützte Platzierungen oder Größenlimits.`,
      englishMessage: `Raster placements not imported: ${this.#omitted}. Pages with incomplete image evaluation: ${this.#unknownPages}. Causes may include masks, hidden images, unsupported placements or size limits.` });
    if (this.#overlaps) warnings.push({ code: 'PDF_IMAGE_TEXT_OVERLAP',
      message: `Bei ${this.#overlaps} Bildplatzierung(en) überlagert sich das Bild mit auswählbarem Text. Der Text bleibt separat bearbeitbar; von Schrift bedeckte Bildpixel werden nicht rekonstruiert.`,
      englishMessage: `Selectable text overlaps ${this.#overlaps} image placement(s). Text stays separately editable; image pixels covered by lettering are not reconstructed.` });
    return warnings;
  }
}

/** Interleave images without reordering tagged text, including pages which only contain illustrations. */
export function placeImagesBetweenLines(images, lines, viewport) {
  const slots = new Map();
  const positions = lines.map(line => {
    if (!Number.isFinite(line.x) || !Number.isFinite(line.y)) return null;
    const [x, y] = viewport.convertToViewportPoint(line.x, line.y);
    return { x: x / viewport.width, y: (y - Math.max(0, line.height) * 0.5) / viewport.height };
  });
  for (const entry of images) {
    let slot = positions.findIndex(p => p && (p.y > entry.top + 0.005 || (Math.abs(p.y - entry.top) <= 0.005 && p.x >= entry.left)));
    if (slot < 0) slot = lines.length;
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot).push({ image: entry.image, runs: [{ text: '' }] });
  }
  return slots;
}
