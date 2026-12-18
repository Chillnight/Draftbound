import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, validateProject } from '../project.mjs';
import { createImportOutline } from '../public/import-outline.mjs';
import { prepareImportedChapters, schemaAfterChapterImport } from '../public/import-chapter-preparation.mjs';
import { MAX_MANUSCRIPT_IMAGE_DATA_CHARS, MANUSCRIPT_IMAGE_SCHEMA } from '../public/manuscript-image-model.mjs';

const image = {
  src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0yMAAAAASUVORK5CYII=',
  widthPx: 1, heightPx: 1, widthPct: 40, layout: 'block', align: 'center', alt: '',
};
const textBlock = (text) => ({ runs: [{ text, fontSize: 16 }] });
const imageBlock = () => ({ runs: [{ text: '' }], image: { ...image } });
const chapter = () => ({ title: 'Mixed PDF', status:'idea', synopsis:'', notes:'', include:true, blocks: [textBlock('Before'), imageBlock(), textBlock('After')] });

test('imported image survives chapter preparation and durable project validation in either formatting mode', () => {
  for (const mode of ['source', 'project']) {
    const project = { ...createProject(), schemaVersion: 3 }, source = chapter();
    const selected = createImportOutline({ chapters: [source], sourceFormat: 'pdf' }).selectedChapters();
    const chosen = prepareImportedChapters(project, selected, mode);
    assert.equal(project.schemaVersion, 3);
    assert.equal(project.chapters.length, 1);
    assert.equal(chosen[0].blocks[0].runs[0].fontSize, mode === 'source' ? 16 : undefined);
    const schemaVersion = schemaAfterChapterImport(project, chosen);
    assert.equal(schemaVersion, MANUSCRIPT_IMAGE_SCHEMA);
    const validated = validateProject({ ...project, schemaVersion, chapters: [...project.chapters, ...chosen] });
    assert.deepEqual(validated.chapters[1].scenes[0].blocks[1].image, image);
    assert.deepEqual(validated.chapters[1].scenes[0].blocks.map((block) => block.runs[0].text), ['Before', '', 'After']);
    assert.deepEqual(source, chapter());
  }
});

test('image-only sections are selectable but cannot accidentally become heading text', () => {
  const source = { title: 'Illustration', blocks: [imageBlock()] };
  const outline = createImportOutline({ chapters: [source], sourceFormat: 'pdf' });
  assert.throws(() => outline.toggleBoundary(0, 0), /Absatz mit Text/);
  assert.deepEqual(outline.selectedChapters()[0].blocks[0].image, image);
});

test('malformed images and excess durable image data are rejected without mutating the open project', () => {
  const project = { ...createProject(), schemaVersion: 3 }, invalid = chapter();
  invalid.blocks[1].image.src = 'https://example.invalid/unsafe.png';
  assert.throws(() => prepareImportedChapters(project, [invalid], 'source'));
  project.chapters[0].scenes[0].blocks = [{ image: { src: 'x'.repeat(MAX_MANUSCRIPT_IMAGE_DATA_CHARS) } }];
  assert.throws(() => prepareImportedChapters(project, [chapter()], 'source'), /Speicherlimit für Manuskriptbilder/);
  assert.equal(project.chapters.length, 1);
  assert.equal(project.schemaVersion, 3);
});

test('text-only imports do not upgrade and image imports cannot downgrade a Scrapped project', () => {
  assert.equal(schemaAfterChapterImport({ schemaVersion: 3 }, [{ blocks: [textBlock('Only text')] }]), 3);
  assert.equal(schemaAfterChapterImport({ schemaVersion: 8 }, [chapter()]), 8);
});
