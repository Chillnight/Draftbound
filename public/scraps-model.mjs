import {sliceRuns} from './word-formatting.mjs';
import {manuscriptRunsFitProject} from './format-tools.mjs';

export const SCRAPS_SCHEMA = 8;
export const SCRAP_STATUS_SCHEMA = 9;
export const MAX_SCRAPS = 10000;
export const MAX_SCRAP_TEXT = 1000000;
const blockText = block => block.runs.map(run => run.text).join('');
export const passageText = blocks => blocks.map(blockText).join('\n\n');
const nonempty = runs => runs.length ? runs : [{text:''}];

/** Unmarked entries keep the original archive format and are open by default. */
export function requiredScrapSchema(project) {
  if (!Object.hasOwn(project, 'scraps')) return 0;
  return Array.isArray(project.scraps) && project.scraps.some((entry) => entry?.incorporated === true)
    ? SCRAP_STATUS_SCHEMA : SCRAPS_SCHEMA;
}

/** Change only the selected entry's flag. Its text, formatting and origin are untouched. */
export function setScrapIncorporated(entries, entryId, incorporated) {
  if (!Array.isArray(entries) || typeof incorporated !== 'boolean') return null;
  const index = entries.findIndex((entry) => entry.id === entryId);
  if (index < 0 || (entries[index].incorporated === true) === incorporated) return null;
  // An explicit status decision closes any interrupted move for this entry.
  const { incorporated: _previous, pendingMove: _pending, ...fields } = entries[index];
  return entries.with(index, incorporated ? { ...fields, incorporated: true } : fields);
}

// Only accept an exact text selection inside a single scene. Never absorb attached images or
// structural chapter/scene boundaries whose removal cannot be represented by a text scrap.
export function selectedPassage(blocks, start, end, expected) {
  if (!start || !end || !Array.isArray(blocks) || !expected?.trim() || expected.length > MAX_SCRAP_TEXT ||
      start.sceneId !== end.sceneId ||
      !Number.isInteger(start.index) || !Number.isInteger(end.index) || start.index < 0 ||
      end.index < start.index || end.index >= blocks.length) return null;
  const source = blocks.slice(start.index, end.index + 1);
  if (source.some(block => block.image) || !Number.isInteger(start.offset) || !Number.isInteger(end.offset) ||
      start.offset < 0 || end.offset < 0 || start.offset > blockText(source[0]).length ||
      end.offset > blockText(source.at(-1)).length) return null;
  const splitsPair = (text, offset) => /[\uD800-\uDBFF]/.test(text[offset-1]) && /[\uDC00-\uDFFF]/.test(text[offset]);
  if (splitsPair(blockText(source[0]),start.offset) || splitsPair(blockText(source.at(-1)),end.offset)) return null;
  const selected = source.map((block, i) => ({...block, runs:nonempty(sliceRuns(block.runs,
    i === 0 ? start.offset : 0, i === source.length - 1 ? end.offset : Infinity))}));
  if (passageText(selected) !== expected) return null;
  let position = start.offset;
  for (let index = 0; index < start.index; index++) position += blockText(blocks[index]).length + 2;
  const edit = {start:position, end:position + expected.length, expected, replacement:''};
  return {selected, edit};
}

export function planScrap(blocks, start, end, expected) {
  const selection = selectedPassage(blocks, start, end, expected);
  if (!selection) return null;
  const {selected, edit} = selection;
  const first = blocks[start.index], last = blocks[end.index];
  const runs = [...sliceRuns(first.runs,0,start.offset), ...sliceRuns(last.runs,end.offset)];
  if (!manuscriptRunsFitProject(runs)) return null;
  const merged = {...(start.offset === 0 && end.offset < blockText(last).length ? last : first), runs:nonempty(runs)};
  return {selected, remaining:[...blocks.slice(0,start.index), merged, ...blocks.slice(end.index + 1)], edit};
}

/**
 * Keep a retry key only on the archive-first snapshot. The second snapshot clears it
 * together with the cut. A later Undo or a legacy entry therefore cannot consume a new move.
 * The key binds an exact UTF-16 occurrence and scene revision without storing another copy.
 */
export async function prepareScrapArchive(project, chapter, scene, {selected, edit}) {
  const source = JSON.stringify([project.id, chapter.id, scene.id, scene.modifiedAt || '',
    edit.start, edit.end, passageText(scene.blocks)]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  const pendingMove = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('');
  const entries = project.scraps || [];
  // Both sides come from the same canonical block validator after a restart.
  const index = entries.findIndex(entry => entry.pendingMove === pendingMove && !entry.incorporated &&
    entry.text === edit.expected && JSON.stringify(entry.blocks) === JSON.stringify(selected));
  if (index < 0 && entries.length >= MAX_SCRAPS) return null;
  const pending = index >= 0 ? entries : [{
    id:crypto.randomUUID(), createdAt:new Date().toISOString(), chapterTitle:chapter.title,
    sceneTitle:scene.title, text:edit.expected, blocks:selected, pendingMove,
  }, ...entries];
  const slot = index >= 0 ? index : 0;
  const {pendingMove: _key, ...completed} = pending[slot];
  return {pending, completed:pending.with(slot, completed)};
}

// Ideas use ordinary book notes so links, recovery and search have a single source.
export function buildNoteUpdate(notes, original, id, title, content) {
  const index = notes.findIndex(note => note.id === id);
  if (notes[index] !== original) return { error: 'stale' };
  if (!original && notes.length >= 10000) return { error: 'full' };
  title = title.trim();
  if (!title || title.length > 500) return { error: 'title' };
  if (content.length > 1000000) return { error: 'content' };
  if (original?.title === title && original.content === content) return { notes };
  const entry = { links: [], ...original, id, title, content };
  return { notes: original ? notes.with(index, entry) : [...notes, entry] };
}

export function ideaPinCount(graph, id) {
  let count = 0;
  for (const board of graph?.boards || []) {
    for (const { ref } of board.nodes) {
      if (ref?.owner === 'book' && ref.kind === 'note' && ref.id === id) count++;
    }
  }
  return count;
}

export function collectionPage(project, tab, { query = '', incorporated = false, id, visible = 30 }) {
  const ideas = tab === 'ideas';
  const all = ideas ? project.notes || [] :
    (project.scraps || []).filter(row => (row.incorporated === true) === incorporated);
  const term = query.trim().toLocaleLowerCase();
  const matches = term ? all.filter(row => {
    const fields = ideas ? [row.title, row.content] : [row.text, row.chapterTitle, row.sceneTitle];
    return fields.some(field => field?.toLocaleLowerCase().includes(term));
  }) : all;
  const index = Math.max(0, matches.findIndex(row => row.id === id));
  // Reveal even the last note in a large collection without mounting every preceding row.
  const items = matches.slice(0, visible);
  if (index >= items.length && matches[index]) items.push(matches[index]);
  return { row: matches[index], items, total: all.length, matches: matches.length };
}
