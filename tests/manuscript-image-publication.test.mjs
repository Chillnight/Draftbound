import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { createProject } from '../project.mjs';
import { bookProjection } from '../book-projection.mjs';
import { makeExport } from '../export.mjs';
import { makePrintDocument } from '../print.mjs';
import { normalizeManuscriptImage } from '../public/manuscript-image-model.mjs';

// Two synthetic 16x8 swatches (no source filenames, EXIF or user data).
const png = 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAIAAAB/FOjAAAAAGElEQVR4nGNcK3+YgRTARJJqhlENDEQBAG2qAZ8ESnx7AAAAAElFTkSuQmCC';
const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUEBAQEAwUEBAQGBQUGCA0ICAcHCBALDAkNExAUExIQEhIUFx0ZFBYcFhISGiMaHB4fISEhFBkkJyQgJh0gISD/2wBDAQUGBggHCA8ICA8gFRIVICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICD/wAARCAAIABADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAB//EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AIUAul1//9k=';
const img = (layout, data = png) => ({ src: `data:image/${data === png ? 'png' : 'jpeg'};base64,${data}`,
  widthPx: 16, heightPx: 8, widthPct: 40, layout, align: 'center', alt: 'Form <A> & "B"', authorNote: 'DO-NOT-PUBLISH' });
const block = (text, rest = {}) => ({ runs: [{ text }], ...rest });

test('JPEG dimensions remain readable after a large APP1 metadata segment', () => {
  const data = Buffer.from(jpeg, 'base64');
  const segment = Buffer.alloc(50_000);
  segment[0] = 0xff;
  segment[1] = 0xe1;
  segment.writeUInt16BE(segment.length - 2, 2);
  segment.write('Exif\0\0', 4);
  const bytes = Buffer.concat([data.subarray(0, 2), segment, data.subarray(2)]);
  const candidate = img('block', bytes.toString('base64'));
  assert.equal(normalizeManuscriptImage(candidate).src, candidate.src);
  assert.throws(() => normalizeManuscriptImage({ ...candidate, widthPx: 15 }), /Manuskriptbild/);
});

function example() {
  const project = createProject(), chapter = project.chapters[0], scene = chapter.scenes[0];
  Object.assign(project.compileSettings, { titlePage: false, chapterHeadings: false, typography: true });
  chapter.blocks = scene.blocks = [block('Alpha'), block('', { image: img('wrap-left') }), block('Bravo'),
    block('', { image: img('block', jpeg) }), block('', { image: img('wrap-right') }), block('Ende')];
  const hidden = { ...scene, id: 'excluded-fixture', include: false, blocks: [block('', { image: { ...img('block'), alt: 'DO-NOT-PUBLISH' } })] };
  chapter.scenes.push(hidden);
  project.comments = [{ text: 'DO-NOT-PUBLISH' }];
  return project;
}
function packageParts(data) {
  const parts = new Map();
  let offset = 0;
  while (data.readUInt32LE(offset) === 0x04034b50) {
    assert.equal(data.readUInt16LE(offset + 8), 0);
    const size = data.readUInt32LE(offset + 18), nameLength = data.readUInt16LE(offset + 26);
    const start = offset + 30, body = start + nameLength + data.readUInt16LE(offset + 28);
    const name = data.toString('utf8', start, start + nameLength);
    assert.ok(!parts.has(name), name);
    parts.set(name, data.subarray(body, body + size));
    offset = body + size;
  }
  assert.equal(data.readUInt32LE(offset), 0x02014b50);
  return parts;
}
function parse(parts, name) {
  const fail = msg => { throw new Error(msg); };
  return new DOMParser({errorHandler: {warning: fail, error: fail, fatalError: fail}}).parseFromString(parts.get(name).toString('utf8'), 'application/xml');
}
const all = (node, name) => Array.from(node.getElementsByTagName(name));

test('public image whitelist omits private fields and refuses remote or mislabeled image sources', () => {
  const project = example(), published = bookProjection(project);
  assert.equal(published.chapters[0].blocks.filter(b => b.image).length, 3);
  assert.doesNotMatch(JSON.stringify(published), /DO-NOT-PUBLISH/);
  const image = project.chapters[0].scenes[0].blocks[1].image;
  for (const src of ['https://example.invalid/a.png', 'data:image/svg+xml;base64,' + png, 'data:image/jpeg;base64,' + png]) {
    image.src = src;
    assert.throws(() => makePrintDocument(project), err => err.code === 'E_MANUSCRIPT_IMAGE');
  }
});
test('TXT omits media, not intentional blank lines; print HTML preserves wrap, size, order and escaped alt', () => {
  const project = example();
  assert.equal(makeExport('txt', project).data, 'Alpha\n\nBravo\n\nEnde');
  project.chapters[0].scenes[0].blocks.splice(2, 0, block(''));
  assert.equal(makeExport('txt', project).data, 'Alpha\n\n\n\nBravo\n\nEnde');
  const html = makePrintDocument(project, { styleNonce: 'testnonce' });
  assert.match(html, /Alpha<\/p><div class="book-picture wrap-left" style="width:40%;max-width:[\d.]+mm"/);
  assert.match(html, /class="book-picture block-center"/);
  assert.match(html, /class="book-picture wrap-right"/);
  assert.equal((html.match(/<img src="data:image\//g) || []).length, 3);
  assert.match(html, /alt="Form &lt;A&gt; &amp; &quot;B&quot;"/);
  assert.doesNotMatch(html, /DO-NOT-PUBLISH/);
});
test('free editor offset never replaces the embedded image or its author-chosen export fallback', () => {
  const project = example(), expected = bookProjection(project);
  project.schemaVersion = 7;
  project.chapters[0].scenes[0].blocks[1].image.position = { x: 8750, y: -79 };
  assert.deepEqual(bookProjection(project).chapters, expected.chapters);
  const html = makePrintDocument(project, { styleNonce: 'testnonce' });
  assert.match(html, /Alpha<\/p><div class="book-picture wrap-left"/);
  assert.match(html, /<img src="data:image\/png;base64,/);
  const epub = parse(packageParts(makeExport('epub', project).data), 'OEBPS/chapter-1.xhtml');
  assert.equal(all(epub, 'img')[0].parentNode.getAttribute('class'), 'book-picture wrap-left');
  assert.equal(all(epub, 'img')[0].getAttribute('src'), 'media/image1.png');
  const doc = parse(packageParts(makeExport('docx', project).data), 'word/document.xml');
  assert.equal(all(doc, 'wp:wrapSquare')[0].getAttribute('wrapText'), 'right');
  assert.equal(all(doc, 'a:blip')[0].getAttribute('r:embed'), 'image1');
  assert.equal(makeExport('txt', project).data, 'Alpha\n\nBravo\n\nEnde');
});
test('EPUB includes local bitmaps and matching manifest, placements and accessible text', async () => {
  const data = makeExport('epub', example()).data, parts = await packageParts(data);
  const opf = parse(parts, 'OEBPS/content.opf'), chapter = parse(parts, 'OEBPS/chapter-1.xhtml');
  for (const [index, mime, bytes] of [[1,'png',png],[2,'jpeg',jpeg]]) {
    const path = `media/image${index}.${mime}`, item = all(opf, 'item').find(i => i.getAttribute('href') === path);
    assert.equal(item.getAttribute('media-type'), 'image/' + mime);
    assert.deepEqual(parts.get('OEBPS/' + path), Buffer.from(bytes, 'base64'));
  }
  const images = all(chapter, 'img');
  assert.deepEqual(images.map(i => i.getAttribute('src')), ['media/image1.png','media/image2.jpeg','media/image1.png']);
  assert.deepEqual(images.map(i => i.parentNode.getAttribute('class')), ['book-picture wrap-left','book-picture block-center','book-picture wrap-right']);
  assert.ok(images.every(i => i.getAttribute('alt') === 'Form <A> & "B"'));
  assert.match(parts.get('OEBPS/book.css').toString(), /\.book-picture\.wrap-left\{float:left/);
  assert.ok(!data.includes(Buffer.from('DO-NOT-PUBLISH')));
});
test('book and Normseite DOCX connect each drawing to real binary media and preserve wrap, proportions and IDs', async () => {
  for (const opts of [{}, { profile:'manuscript', lines:30, columns:60 }]) {
    const data = makeExport('docx', example(), opts).data, parts = await packageParts(data);
    const doc = parse(parts, 'word/document.xml'), rels = parse(parts, 'word/_rels/document.xml.rels'), types = parse(parts, '[Content_Types].xml');
    const media = all(rels, 'Relationship').filter(r => r.getAttribute('Type').endsWith('/image'));
    assert.equal(media.length, 2);
    for (const [image, bytes] of media.map((r,i) => [r,i ? jpeg : png])) {
      const path = image.getAttribute('Target'), mime = 'image/' + path.split('.').at(-1);
      assert.deepEqual(parts.get('word/' + path), Buffer.from(bytes, 'base64'));
      assert.ok(all(types, 'Default').some(t => t.getAttribute('ContentType') === mime));
    }
    assert.deepEqual(all(doc, 'a:blip').map(b => b.getAttribute('r:embed')), ['image1','image2','image1']);
    assert.deepEqual(all(doc,'wp:wrapSquare').map(n => n.getAttribute('wrapText')), ['right','left']);
    assert.equal(all(doc,'wp:inline').length,1);
    assert.deepEqual(all(doc,'wp:docPr').map(n => n.getAttribute('id')), ['1','2','3']);
    assert.ok(all(doc,'wp:docPr').every(n => n.getAttribute('descr') === 'Form <A> & "B"'));
    for (const extent of all(doc,'wp:extent')) assert.ok(Math.abs(Number(extent.getAttribute('cx')) / Number(extent.getAttribute('cy')) - 2) < 0.00001);
    assert.ok(!data.includes(Buffer.from('DO-NOT-PUBLISH')));
  }
});
