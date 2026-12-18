import test from 'node:test';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../public/project-format.mjs';
import assert from 'node:assert/strict';
import { crc32 } from '../archive-zip-safety.mjs';
import { createProject, validateProject, validateSnapshotRecord, wordCount, blocksText } from '../project.mjs';
import { insertManuscriptImageBlocks, moveManuscriptImageBlock, readManuscriptImageClipboard, relocateManuscriptImageBlock, transferManuscriptImageBlock } from '../public/manuscript-image-input.mjs';
import { FREE_MANUSCRIPT_IMAGE_SCHEMA, MANUSCRIPT_IMAGE_SCHEMA, normalizeManuscriptImage, sameManuscriptImage } from '../public/manuscript-image-model.mjs';
import { joinProjectUnits, splitProjectUnits } from '../public/recovery-journal-client.mjs';
import { freeImagePosition, pageImageDropBoundaries } from '../public/manuscript-image-drag.mjs';

const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yMAAAAASUVORK5CYII=';
const image = { src, widthPx: 1, heightPx: 1, widthPct: 60, layout: 'block', align: 'center', alt: 'Bitmap' };
const paragraph = text => ({ runs: [{ text }] });
const picture = () => ({ ...paragraph(''), image: { ...image } });
const seeded = (schemaVersion = MANUSCRIPT_IMAGE_SCHEMA) => {
  const project = createProject();
  project.schemaVersion = schemaVersion;
  const [chapter] = project.chapters;
  chapter.blocks = [paragraph('Vor dem Bild'), picture(), paragraph('Danach')];
  chapter.scenes[0].blocks = structuredClone(chapter.blocks);
  return project;
};

test('image layout and bytes survive JSON validation in both the scene and chapter, without adding words', () => {
  const project = JSON.parse(JSON.stringify(seeded()));
  const validated = validateProject(project);
  assert.deepEqual(validated.chapters[0].blocks, project.chapters[0].blocks);
  assert.deepEqual(validated.chapters[0].scenes[0].blocks, project.chapters[0].scenes[0].blocks);
  assert.equal(wordCount(blocksText(validated.chapters[0].blocks)), 4);
  assert.equal(validateProject(createProject()).schemaVersion, CURRENT_PROJECT_SCHEMA_VERSION);
  assert.throws(() => validateProject(seeded(5)), /Projektschema 6/);
  const mismatch = seeded();
  mismatch.chapters[0].blocks.splice(1, 1);
  assert.throws(() => validateProject(mismatch), /stimmt nicht/);
});

test('unsupported transports and nonsensical image metadata are rejected rather than being dropped', () => {
  for (const bad of [
    { ...image, widthPx: 2 },
    { ...image, heightPx: 80000 },
    { ...image, layout: 'behind-text' },
    { ...image, widthPct: 101 },
    { ...image, align: 'baseline' },
    { ...image, src: 'file:///local.png' },
    { ...image, src: 'https://example.com/image.jpg' },
    { ...image, src: src.replace('image/png', 'image/jpeg') },
    { ...image, src: src.replace('iVBO', 'abcd') },
  ]) assert.throws(() => normalizeManuscriptImage(bad), /Manuskriptbild/);
  assert.deepEqual(normalizeManuscriptImage(image), image);
});

test('clipboard copies preserve the bitmap and formatting while anchoring a freely placed image at its destination', () => {
  const floating = { ...image, widthPct: 35, layout: 'wrap-left', alt: 'Bitmap < & "', position: { x: 2600, y: 120 } };
  const copied = readManuscriptImageClipboard(JSON.stringify(floating));
  assert.deepEqual(copied, { ...image, widthPct: 35, layout: 'wrap-left', alt: 'Bitmap < & "' });
  const blocks = [paragraph('Before'), { ...picture(), image: floating }, paragraph('After')];
  assert.deepEqual(insertManuscriptImageBlocks(blocks, 1, [copied], false).blocks, [
    blocks[0], blocks[1], { ...picture(), image: copied }, blocks[2],
  ]);
});

test('clipboard rejects empty, oversized and forged image data before an edit can be prepared', () => {
  const invalid = ['', '{', 'null', '[]', ' '.repeat(2_004_097),
    JSON.stringify({ ...image, src: 'https://example.invalid/borrowed.png' }),
    JSON.stringify({ ...image, widthPx: 2 })];
  for (const payload of invalid) assert.equal(readManuscriptImageClipboard(payload), null);
});

test('large PNGs keep full Base64 and footer validation with a fixed-length header', () => {
  const png = Buffer.from(src.split(',')[1], 'base64');
  const text = Buffer.alloc(550_004, 'x');
  text.write('tEXtDescription\0', 0);
  const chunk = Buffer.alloc(text.length + 8);
  chunk.writeUInt32BE(text.length - 4, 0);
  text.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(text), chunk.length - 4);
  const large = Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
  const prefix = 'data:image/png;base64,';
  const data = large.toString('base64');
  const valid = { ...image, src: prefix + data };
  assert.deepEqual(normalizeManuscriptImage(valid), valid);
  assert.throws(() => normalizeManuscriptImage({ ...valid, src: prefix + data.slice(0, 60_000) + '*' + data.slice(60_001) }), /Manuskriptbild/);
  large[large.length - 1] ^= 1;
  assert.throws(() => normalizeManuscriptImage({ ...valid, src: prefix + large.toString('base64') }), /Manuskriptbild/);
});

test('legacy and creative Corkboards keep their separate representation after image opt-in', () => {
  const legacy = seeded();
  const id = legacy.chapters[0].scenes[0].id;
  legacy.workspace.corkboard = { version: 1, placements: [{ sceneId: id, x: 30, y: 70 }], links: [] };
  assert.deepEqual(validateProject(legacy).workspace.corkboard, legacy.workspace.corkboard);
  const creative = seeded();
  creative.workspace.corkboard = { version: 2, nextId: 2, boards: [{ id: 1, mode: 'scenes', title: 'Board', nodes: [], edges: [], groups: [] }] };
  assert.deepEqual(validateProject(creative).workspace.corkboard, creative.workspace.corkboard);
});

test('snapshot validates the same image payload; recovery promotes before legacy base validation', () => {
  const project = seeded();
  const [chapter] = project.chapters;
  const snapshot = validateSnapshotRecord({
    id: 'snapshot-image', createdAt: '2026-12-03T00:00:00Z', targetType: 'scene',
    chapterId: chapter.id, targetId: chapter.scenes[0].id, blocks: chapter.scenes[0].blocks,
  });
  assert.deepEqual(snapshot.blocks[1].image, image);
  const units = splitProjectUnits(project);
  const draft = joinProjectUnits({ ...project, schemaVersion: 3 }, units);
  assert.equal(draft.schemaVersion, 6);
  assert.deepEqual(validateProject(draft).chapters[0].blocks[1].image, image);
});

test('insertions preserve text integrity around a paragraph-relative anchor and keep an editable landing', () => {
  const left = { runs: [{ text: 'Original', italic: true }] };
  const blank = paragraph('');
  assert.deepEqual(insertManuscriptImageBlocks([blank], 0, [image], false), {
    blocks: [picture(), blank], landing: 1, indexToInsert: 0,
  });
  assert.deepEqual(insertManuscriptImageBlocks([left], 0, [image], false), {
    blocks: [left, picture(), blank], landing: 2, indexToInsert: 1,
  });
  assert.deepEqual(insertManuscriptImageBlocks([left], 0, [image], true), {
    blocks: [picture(), left], landing: 1, indexToInsert: 0,
  });
});

test('inserting or moving a picture leaves a numbered list visually contiguous', () => {
  const firstItem = { list: 'number', ...paragraph('First') };
  const secondItem = { list: 'number', ...paragraph('Second') };
  const next = paragraph('Next');
  assert.deepEqual(insertManuscriptImageBlocks([firstItem, secondItem, next], 0, [image], false).blocks,
    [firstItem, secondItem, picture(), next]);
  assert.deepEqual(insertManuscriptImageBlocks([firstItem, secondItem, next], 1, [image], true).blocks,
    [picture(), firstItem, secondItem, next]);
  assert.deepEqual(moveManuscriptImageBlock([picture(), firstItem, secondItem, next], 0, image, 1).blocks,
    [firstItem, secondItem, picture(), next]);
  assert.deepEqual(moveManuscriptImageBlock([firstItem, secondItem, picture(), next], 2, image, -1).blocks,
    [picture(), firstItem, secondItem, next]);
  assert.deepEqual(relocateManuscriptImageBlock([picture(), firstItem, secondItem, next], 0, 1, false, image).blocks,
    [firstItem, secondItem, picture(), next]);
  assert.deepEqual(relocateManuscriptImageBlock([firstItem, secondItem, picture(), next], 2, 1, true, image).blocks,
    [picture(), firstItem, secondItem, next]);
});

test('free image placement opts into schema 7 and recovery retains bounded coordinates', () => {
  const project = seeded();
  const free = { ...image, position: { x: 8400, y: -27 } };
  project.chapters[0].blocks[1].image = free;
  project.chapters[0].scenes[0].blocks[1].image = free;
  assert.throws(() => validateProject(project), /Projektschema 7/);
  const draft = joinProjectUnits(project, splitProjectUnits(project));
  assert.equal(draft.schemaVersion, FREE_MANUSCRIPT_IMAGE_SCHEMA);
  assert.deepEqual(validateProject(draft).chapters[0].blocks[1].image, free);
  assert(!sameManuscriptImage(free, image));
  for (const position of [{ x: -1, y: 0 }, { x: 15000, y: 0 }, { x: 0.1, y: 0 }, { x: 0, y: 10000 }, { x: 0, y: 0, other: 1 }]) {
    assert.throws(() => normalizeManuscriptImage({ ...image, position }), /Manuskriptbild/);
  }
  assert(sameManuscriptImage(free, JSON.parse(JSON.stringify(free))));
});

test('pointer-to-document position is invariant under viewport zoom and scroll offsets', () => {
  const x = freeImagePosition({ left: 100, width: 800 }, { width: 200 }, { left: 400, top: 220, anchorTop: 200 }, 1);
  const zoomed = freeImagePosition({ left: 75, width: 400 }, { width: 100 }, { left: 225, top: 90, anchorTop: 80 }, .5);
  assert.deepEqual(x, { x: 5000, y: 20 });
  assert.deepEqual(zoomed, x);
});

test('a real multipage block supports only the outer anchor on its physical first or last sheet', () => {
  const page = (left, top = 0) => ({ left, top, right: left + 180, bottom: top + 280 });
  const piece = (left, top, height) => ({ ...page(left, top), width: 180, height, bottom: top + height });
  const first = piece(10, 52, 220), middle = piece(230, 0, 280), last = piece(10, 360, 20);
  assert.deepEqual(pageImageDropBoundaries([first, middle, last], page(10)), [{ before: true, line: 52 }]);
  assert.deepEqual(pageImageDropBoundaries([first, middle, last], page(230)), []);
  assert.deepEqual(pageImageDropBoundaries([first, middle, last], page(10, 350)), [{ before: false, line: 380 }]);
  assert.deepEqual(pageImageDropBoundaries([last], page(10, 350)), [{ before: true, line: 360 }, { before: false, line: 380 }]);
});

test('cross-scene image transfer keeps exact styled German text and stable UTF-16 separator coordinates', () => {
  const marker = paragraph('\f'), selected = picture();
  const source = [{ runs: [{ text: 'Über 🦉', bold: true }] }, selected, paragraph('Wort'), paragraph('Wort')];
  const destination = [paragraph('Wort'), marker, paragraph('Wort')];
  const plan = transferManuscriptImageBlock(source, 1, destination, 2, true);
  assert.equal(plan.destinationBlocks[2], selected, 'one original bitmap block moves without copying or resizing it');
  assert.deepEqual(plan.sourceBlocks, [source[0],source[2],source[3]]);
  assert.deepEqual(plan.destinationBlocks, [...destination.slice(0,2),selected,destination[2]]);
  const verifies = (before, after, edit) => {
    const full = blocksText(before);
    assert.equal(full.slice(edit.start, edit.end), edit.expected);
    assert.equal(full.slice(0, edit.start) + edit.replacement + full.slice(edit.end), blocksText(after));
  };
  verifies(source,plan.sourceBlocks,plan.sourceEdit);
  verifies(destination,plan.destinationBlocks,plan.destinationEdit);
  const append = transferManuscriptImageBlock([selected], 0, destination, 2, false);
  assert.deepEqual(append.sourceBlocks, [paragraph('')], 'the emptied source remains writable');
  assert.equal(append.sourceEdit, undefined);
  assert.deepEqual(append.destinationBlocks, [...destination, selected]);
  assert.equal(append.landing, destination.length - 1);
  verifies(destination, append.destinationBlocks, append.destinationEdit);
  const end = relocateManuscriptImageBlock(source, 1, source.length - 1, false, image, { preserveParagraphs: true });
  assert.deepEqual(end.blocks, [source[0],source[2],source[3],selected]);
  assert.equal(end.landing, 2);
});
