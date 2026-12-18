import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, blocksText } from '../project.mjs';
import { createComment, rebaseSceneComments } from '../public/author-tools.mjs';
import { imageParagraphAnchorMap } from '../public/manuscript-image-anchors.mjs';
import { relocateManuscriptImageBlock, transferManuscriptImageBlock } from '../public/manuscript-image-input.mjs';

const paragraph = (text, attributes = {}) => ({ runs: [{ text, ...attributes }] });
const picture = { runs: [{ text: '' }], image: {} };

function apply(project, id, before, after) {
  rebaseSceneComments(project, id, blocksText(before), blocksText(after), {
    imageParagraphs: imageParagraphAnchorMap(before, after),
  });
}

test('repeated styled text and UTF-16 cursors follow their authored paragraph through image move, undo and redo', () => {
  const project = createProject(), scene = project.chapters[0].scenes[0];
  const repeated = 'Same 😀 line';
  const before = [paragraph('A'), picture, paragraph(repeated, {bold:true}), paragraph(repeated, {italic:true}), paragraph('Z')];
  scene.blocks = before;
  const offset = blocksText(before).indexOf(repeated);
  const cursor = createComment(project, { sceneId:scene.id, start:offset+7, end:offset+7, text:'Cursor' });
  const quote = createComment(project, { sceneId:scene.id, start:offset, end:offset+4, text:'Range' });
  const spanning = createComment(project, { sceneId:scene.id, start:0, end:offset+4, text:'Spans image' });
  const states = () => project.comments.map(c => structuredClone(c.anchor));
  const original = states();
  const after = relocateManuscriptImageBlock(before, 1, 3, false, picture.image, { preserveParagraphs:true }).blocks;
  assert.deepEqual(after.filter(b => !b.image), before.filter(b => !b.image));
  apply(project, scene.id, before, after);
  const moved = states();
  assert.equal(quote.anchor.state,'attached');
  assert.equal(quote.anchor.quote,'Same');
  assert.equal(quote.anchor.start,offset-2);
  assert.equal(cursor.anchor.start,offset+5);
  assert.equal(spanning.anchor.quote,blocksText(after).slice(0,offset+2));
  apply(project, scene.id, after, before);
  assert.deepEqual(states(), original);
  apply(project, scene.id, before, after);
  assert.deepEqual(states(), moved);
});

test('cross-scene transfers retain authored ranges and do not touch unrelated comments or ordinary text deletion', () => {
  const project = createProject(), scene = project.chapters[0].scenes[0];
  const other = { ...scene, id: 'target', blocks: [paragraph('ABC'),paragraph('ABC')] };
  project.chapters[0].scenes.push(other);
  scene.blocks = [paragraph('One'), picture, paragraph('Two')];
  const first = createComment(project,{sceneId:scene.id,start:0,end:10,text:'Spanning'});
  const second = createComment(project,{sceneId:other.id,start:5,end:8,text:'Repeated'});
  const beforeSecond = structuredClone(second.anchor);
  const transfer = transferManuscriptImageBlock(scene.blocks,1,other.blocks,0,false);
  apply(project,scene.id,scene.blocks,transfer.sourceBlocks);
  assert.deepEqual(second.anchor,beforeSecond);
  assert.equal(first.anchor.state,'attached');
  assert.equal(first.anchor.quote,blocksText(transfer.sourceBlocks));
  apply(project,other.id,other.blocks,transfer.destinationBlocks);
  assert.equal(second.anchor.start,7);
  assert.equal(second.anchor.quote,'ABC');
  const before = blocksText(transfer.destinationBlocks), after = before.slice(0,7);
  rebaseSceneComments(project,other.id,before,after,{edit:{start:7,end:10,expected:'ABC',replacement:''}});
  assert.equal(second.anchor.state,'orphaned');
});

test('image-only changes cannot mask a genuine text mutation, and trailing landing paragraphs are supported', () => {
  assert.throws(() => imageParagraphAnchorMap([paragraph('a')],[paragraph('b')]), /changed manuscript text/);
  assert.throws(() => imageParagraphAnchorMap([paragraph('a')],[paragraph('a'),paragraph('b')]), /changed authored paragraphs/);
  assert.deepEqual(imageParagraphAnchorMap([picture], [paragraph('')]), []);
});
