import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { importDocument } from '../import.mjs';
import { normalizeManuscriptImage } from '../public/manuscript-image-model.mjs';

function stream(attributes, bytes) {
  const data = Buffer.from(bytes);
  return Buffer.concat([Buffer.from(`<< ${attributes} /Length ${data.length} >>\nstream\n`), data, Buffer.from('\nendstream')]);
}

// Standalone binary PDF (no runtime generators). Red/green over blue/yellow
// quadrants make it possible to verify the actual picture and its orientation.
function makeDocument(pages, { rotate = 0, imageSize = 2 } = {}) {
  const colors = [215,20,20, 20,200,30, 30,30,220, 230,220,30];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_,i) => (7+i*2)+' 0 R').join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream(`/Type /XObject /Subtype /Image /Width ${imageSize} /Height ${imageSize} /ColorSpace /DeviceRGB /BitsPerComponent 8`, colors),
    stream('/Type /XObject /Subtype /Form /BBox [0 0 1 1] /Resources << /XObject << /FImage 4 0 R >> >>', '/FImage Do'),
    'null',
  ];
  pages.forEach((ops, i) => {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Rotate ${rotate} /Resources << /Font << /F1 3 0 R >> /XObject << /Pic 4 0 R /Form 5 0 R >> >> /Contents ${8+i*2} 0 R >>`, stream('', ops));
  });
  const parts = [Buffer.from('%PDF-1.4\n')], offsets = [0];
  let length = parts[0].length;
  for (const [i, object] of objects.entries()) {
    offsets.push(length);
    const part = Buffer.concat([Buffer.from((i+1)+' 0 obj\n'), Buffer.from(object), Buffer.from('\nendobj\n')]);
    parts.push(part); length += part.length;
  }
  parts.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(offset => String(offset).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const text = (value, x, y) => `BT /F1 14 Tf ${x} ${y} Td (${value}) Tj ET`;
const draw = (matrix, resource = 'Pic') => `q ${matrix} cm /${resource} Do Q`;
const importPages = async (pages, options) => importDocument(makeDocument(pages, options), 'illustrations.pdf');
const blocks = result => result.chapters.flatMap(chapter => chapter.blocks);
const summary = result => blocks(result).map(block => block.image ? 'IMAGE' : block.runs.map(run => run.text).join(''));

async function pixels(image) {
  assert.deepEqual(normalizeManuscriptImage(image), image);
  const decoded = await loadImage(Buffer.from(image.src.split(',')[1], 'base64'));
  const canvas = createCanvas(decoded.width, decoded.height), ctx = canvas.getContext('2d');
  ctx.drawImage(decoded,0,0);
  return { ctx, sample(x, y) { return [...ctx.getImageData(Math.floor(x*decoded.width), Math.floor(y*decoded.height), 1, 1).data]; } };
}

test('real binary image fits between both editable passages, not at the end of the page', async () => {
  const input = [text('Before the image.', 20, 365), draw('80 0 0 60 20 250'), text('After the image.', 20, 210)];
  const result = await importPages([input.join('\n')]);
  assert.deepEqual(summary(result), ['Before the image.', 'IMAGE', 'After the image.']);
  const {image} = blocks(result)[1]; assert.equal(image.align, 'left'); assert.equal(image.widthPct, 27);
  const {sample} = await pixels(image);
  assert.deepEqual(sample(.25,.25), [215,20,20,255]); assert.deepEqual(sample(.75,.75), [230,220,30,255]);
});

test('rotation in a nested form and repeated placement preserve visible colors and orientation', async () => {
  const result = await importPages([[text('Opening.', 10, 390), draw('0 70 -40 0 120 275','Form'), draw('50 0 0 50 200 175'), text('Ending.', 20, 100)].join('\n')]);
  assert.deepEqual(summary(result), ['Opening.', 'IMAGE', 'IMAGE', 'Ending.']);
  const [first, second] = blocks(result).filter(block => block.image);
  const {sample} = await pixels(first.image);
  assert.deepEqual(sample(.25,.25), [20,200,30,255]); assert.deepEqual(sample(.75,.75), [30,30,220,255]);
  assert.deepEqual((await pixels(second.image)).sample(.25,.25), [215,20,20,255]);
});

test('mixed documents retain image-only pages, leading and trailing images; all-scan still requires OCR', async () => {
  const picture = draw('50 0 0 50 100 200');
  const result = await importPages([picture, text('Only this is selectable.',20,340), picture]);
  assert.deepEqual(summary(result), ['IMAGE', 'Only this is selectable.', 'IMAGE']);
  assert.ok(result.warnings.some(w => w.code === 'PDF_NO_TEXT_PAGES'));
  await assert.rejects(importPages([picture,picture]), /OCR/);
});

test('vector-only PDFs never produce a page screenshot; ordinary text is preserved', async () => {
  const result = await importPages([text('Editable words.',20,355)+'\n0 0 1 rg 20 70 50 50 re f']);
  assert.deepEqual(summary(result), ['Editable words.']); assert.ok(!result.warnings.some(w=>w.code === 'PDF_IMAGES_OMITTED'));
});

test('text painted across artwork remains separate, never duplicated or revealed by importing hidden pixels', async () => {
  const result = await importPages([draw('150 0 0 100 30 180')+'\n'+text('Overlay',45,230)]);
  assert.ok(result.warnings.some(w => w.code === 'PDF_IMAGE_TEXT_OVERLAP')); assert.ok(summary(result).includes('Overlay'));
  const image = blocks(result).find(b => b.image).image;
  const {ctx} = await pixels(image); const data = ctx.getImageData(20,65,125,65).data;
  let transparent = 0; for (let i=3;i<data.length;i+=4) if (data[i] === 0) transparent++;
  assert.ok(transparent > 12, 'visible letters must not be baked into the image');
});

test('page clipping imports only the visible side of a partially off-page illustration', async () => {
  const result = await importPages([draw('100 0 0 100 -50 180')+'\n'+text('After.',30,100)]);
  const image = blocks(result)[0].image;
  assert.equal(image.widthPx,100); assert.equal(image.heightPx,200);
  const {sample} = await pixels(image);
  assert.deepEqual(sample(.5,.25),[20,200,30,255]); assert.deepEqual(sample(.5,.75),[230,220,30,255]);
});

test('oversized source reports incomplete decoding and retains the editable text', async () => {
  const result = await importPages([draw('80 0 0 80 20 180')+'\n'+text('Keep this sentence.',10,345)], { imageSize: 5000 });
  assert.deepEqual(summary(result), ['Keep this sentence.']);
  assert.ok(result.warnings.some(w => w.code === 'PDF_IMAGES_OMITTED' && w.englishMessage.includes('incomplete image evaluation: 1')), JSON.stringify(result.warnings));
});

test('optimized repeated symbol draws remain separate editable blocks', async () => {
  const draws = Array.from({length: 12}, (_,index) => draw('12 0 0 12 '+(25+index*17)+' 220'));
  const result = await importPages([[text('Opening.',20,380),...draws,text('Closing.',20,130)].join('\n')]);
  assert.deepEqual(summary(result), ['Opening.',...Array(12).fill('IMAGE'),'Closing.']);
  const images = blocks(result).flatMap(block => block.image ? [block.image] : []);
  // Small repeated symbols are interpolated by the PDF renderer.
  for (const image of images) {
    const [red,green,blue,alpha] = (await pixels(image)).sample(.25,.25);
    assert.ok(red > 185 && green < 45 && blue < 45 && alpha === 255);
  }
});
