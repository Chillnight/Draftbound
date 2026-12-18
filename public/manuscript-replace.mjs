import { prepareSearchQuery, scanSearchRanges, createSearchTaskBudget } from './search-matcher.mjs';
import { manuscriptRunsFitProject, runStyleKey } from './format-tools.mjs';
import { minimalReplacement } from './review-tools.mjs';
import { prepareManuscriptPublication } from './manuscript-selection-format.mjs';

export const PREVIEW_LIMIT = 100_000;
const plain = block => block.runs.map(run => run.text).join('');
const invalid = code => Object.assign(new Error(code), { code });

// All offsets belong to the unmodified paragraph. A preview is never truncated.
export async function planReplacements(project, query, replacement, options, signal, workBudget) {
  if (!query || query.length > 10000 || replacement.length > 10000 || /[\r\n\f]/u.test(query + replacement))
    throw invalid('input');
  const budget = createSearchTaskBudget(signal);
  const search = { ...options, graphemeSafe: true };
  const target = prepareSearchQuery(query, search);
  if (!target) throw invalid('input');
  const rows = [];
  const scenes = [];
  function checkMemory() {
    if (workBudget && rows.length * 192 + scenes.length * 96 > workBudget()) throw invalid('E_EDITOR_MEMORY');
  }
  checkMemory();
  budget.check();
  for (const chapter of project.chapters) {
    for (const scene of chapter.scenes) {
      const blocks = scene.blocks;
      scenes.push({ chapter, scene, blocks });
      checkMemory();
      for (let index = 0; index < blocks.length; ++index) {
        if (budget.due()) await budget.yield();
        const block = blocks[index];
        if (block.image) continue;
        const text = plain(block);
        for (const range of scanSearchRanges(text, target, search)) {
          if (!range) {
            if (budget.due()) await budget.yield();
            continue;
          }
          const [start, end] = range;
          if (text.slice(start, end) === replacement) continue;
          if (rows.length === PREVIEW_LIMIT) throw invalid('limit');
          rows.push({ chapter, scene, index, block, text, start, end });
          checkMemory();
        }
      }
    }
  }
  budget.check();
  checkMemory();
  return { owner: project, rows, scenes, replacement };
}

export function previewIsCurrent(plan, owner) {
  if (owner !== plan.owner) return false;
  let index = 0;
  for (const chapter of owner.chapters) {
    for (const scene of chapter.scenes) {
      const previous = plan.scenes[index++];
      if (previous?.chapter !== chapter || previous.scene !== scene || previous.blocks !== scene.blocks) return false;
    }
  }
  if (index !== plan.scenes.length) return false;
  let last;
  for (const row of plan.rows) {
    if (row.block !== last && (row.scene.blocks[row.index] !== row.block || plain(row.block) !== row.text)) return false;
    last = row.block;
  }
  return true;
}

// Walk each run once. Keep unchanged prefixes and suffixes in their original style.
function rewrittenBlock(block, edits) {
  const runs = [];
  let runIndex = 0, offset = 0, lastStyle;
  function append(text, style) {
    if (!text) return;
    const key = runStyleKey(style);
    if (key === lastStyle) runs.at(-1).text += text;
    else runs.push({ ...style, text });
    lastStyle = key;
  }
  function advance(to, keep) {
    while (runIndex < block.runs.length) {
      const run = block.runs[runIndex];
      const length = Math.min(run.text.length, to - offset);
      if (keep && length > 0) append(run.text.slice(0, length), run);
      if (length < run.text.length) {
        offset += length;
        if (length > 0) block.runs[runIndex] = { ...run, text: run.text.slice(length) };
        return;
      }
      offset += run.text.length;
      runIndex++;
    }
  }
  block = { ...block, runs: block.runs.slice() };
  for (const edit of edits) {
    advance(edit.start.offset, true);
    const style = edit.start.offset === edit.end.offset && runs.length
      ? runs.at(-1) : block.runs[runIndex] ?? runs.at(-1);
    append(edit.replacement, style);
    advance(edit.end.offset, false);
  }
  advance(Infinity, true);
  if (!runs.length) runs.push({ text: '' });
  if (!manuscriptRunsFitProject(runs)) throw invalid('size');
  return { ...block, runs };
}

export function prepareReplacements(plan, omitted = new Set(), workBudget) {
  const overhead = plan.rows.length * 192 + (plan.rows.length - omitted.size) * 640 + plan.scenes.length * 96;
  if (workBudget && overhead > workBudget()) throw invalid('E_EDITOR_MEMORY');
  if (!previewIsCurrent(plan, plan.owner)) throw invalid('stale');
  const grouped = new Map();
  let growth = 0;
  for (const [position, row] of plan.rows.entries()) {
    if (omitted.has(position)) continue;
    const { scene, index, start, end, text } = row;
    let group = grouped.get(scene);
    if (!group) grouped.set(scene, group = new Map());
    let edits = group.get(index);
    if (!edits) group.set(index, edits = []);
    const expected = text.slice(start, end);
    const edit = minimalReplacement(expected, plan.replacement);
    growth += Math.max(0, plan.replacement.length - expected.length);
    if (workBudget && growth * 12 + overhead > workBudget()) throw invalid('E_EDITOR_MEMORY');
    edits.push({
      start: { index, offset: start + edit.start }, end: { index, offset: start + edit.end },
      expected: expected.slice(edit.start, edit.end), replacement: edit.text,
    });
  }
  const changes = [];
  for (const [scene, blocks] of grouped) {
    const afterBlocks = scene.blocks.slice();
    for (const [index, edits] of blocks) afterBlocks[index] = rewrittenBlock(scene.blocks[index], edits);
    changes.push({ sceneId: scene.id, beforeBlocks: scene.blocks, afterBlocks, edits: [...blocks.values()].flat() });
  }
  const owner = plan.owner;
  const publication = prepareManuscriptPublication(owner, changes);
  if (!publication) throw invalid('stale');
  const draft = { ...owner, chapters: owner.chapters.map(chapter => publication.chapters.get(chapter) ?? chapter) };
  return { changes, draft };
}

export function mapReplacementSelection(selection, changes) {
  if (!selection) return undefined;
  function mapped(point) {
    let offset = point.offset;
    const change = changes.find(item => item.sceneId === point.sceneId);
    for (const edit of change?.edits ?? []) {
      if (point.index !== edit.start.index || point.offset <= edit.start.offset) continue;
      offset += edit.replacement.length - (Math.min(point.offset, edit.end.offset) - edit.start.offset);
      if (point.offset < edit.end.offset) break;
    }
    return { ...point, offset };
  }
  return { anchor: mapped(selection.anchor), focus: mapped(selection.focus) };
}
