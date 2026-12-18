import fs from 'node:fs/promises';
import { createReadStream, constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { createProject, hasConflictingManuscriptViews, normalizeProjectTitle, projectFolderPrefix, validateProject } from '../project.mjs';
import { migrateProject } from '../migrations.mjs';
import { MANUSCRIPT_RUN_LIMITS } from '../public/format-tools.mjs';
import { readProjectFile } from '../storage/project-file.mjs';
import { safeConversionPath } from '../storage/conversion-files.mjs';
import { writeFileAtomic } from '../storage/storage-error.mjs';
import { openPagedProject, preparePagedProject, readPagedSection } from '../storage/paged-project.mjs';

const changed = () => new Error('Die Quelle wurde während des Lesens geändert. Bitte erneut versuchen.');
const invalid = () => new Error('Ungültige Manuskriptquelle.');
const stamp = stat => [stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs].join('/');
async function regular(filename) {
  const stat = await fs.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink()) throw invalid();
  return stat;
}

export async function* textBlocks(filename, signal, progress) {
  const before = await regular(filename);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let carry = '', skipLF = false;
  function* decode(text) {
    if (!text) return;
    if (skipLF && text[0] === '\n') text = text.slice(1);
    skipLF = text.endsWith('\r');
    const parts = (carry + text).split(/\r\n?|\n/u);
    carry = parts.pop();
    if (carry.length > MANUSCRIPT_RUN_LIMITS.text || parts.some(line => line.length > MANUSCRIPT_RUN_LIMITS.text))
      throw new Error('Ein einzelner Absatz enthält mehr als eine Million Zeichen.');
    for (const line of parts) yield { runs: [{ text: line }] };
  }
  let read = 0, percent = -1;
  for await (const chunk of createReadStream(filename, { signal })) {
    yield* decode(decoder.decode(chunk, { stream: true }));
    read += chunk.length;
    const next = Math.min(100, Math.floor(100 * read / Math.max(before.size, 1)));
    if (next !== percent) progress?.('import', next);
    percent = next;
  }
  yield* decode(decoder.decode());
  if (stamp(before) !== stamp(await regular(filename))) throw changed();
  yield { runs: [{ text: carry }] };
}

async function digest(filename, signal) {
  const hash = createHash('sha384');
  for await (const chunk of createReadStream(filename, {signal})) hash.update(chunk);
  return hash.digest('hex');
}

// Copy the active manuscript only. Do not copy external file links or reuse a library identity.
async function legacySource(directory, project, signal, availableBytes) {
  const filename = path.join(directory, 'project.json');
  const before = await regular(filename);
  const admitBytes = bytes => {
    if (!Number.isSafeInteger(availableBytes) || bytes * 8 > availableBytes)
      throw new Error('Zu wenig freier Speicher für eine vollständige Projektkopie.');
  };
  admitBytes(before.size);
  const hash = await digest(filename, signal);
  const file = await readProjectFile(filename, before, {signal, admitBytes});
  const raw = JSON.parse(file.text);
  if (!Number.isSafeInteger(raw?.version) || raw.version < 0 || !raw.project ||
      hasConflictingManuscriptViews(raw.project)) throw invalid();
  const source = validateProject(migrateProject(raw.project));
  for (const key of ['chapters', 'comments', 'author', 'language', 'font', 'trim', 'editorSettings', 'compileSettings']) {
    project[key] = source[key];
  }
  for (const chapter of project.chapters) {
    for (const scene of chapter.scenes) scene.links = [];
  }
  return async () => {
    if (stamp(before) !== stamp(await regular(filename)) || hash !== await digest(filename, signal)) throw changed();
  };
}

export async function createManuscript({ root, action, title, source, language, availableBytes }, signal, progress) {
  let project = createProject();
  let confirmSource, blocksForScene;
  project.writingMode = 'book';
  project.title = normalizeProjectTitle(title);
  if (language === 'en') {
    project.language = 'en';
    project.chapters[0].title = 'Chapter 1';
    project.chapters[0].scenes[0].title = 'Scene 1';
  }
  if (action === 'restore') {
    const original = await openPagedProject(source, {signal});
    if (!original) throw invalid();
    const { catalog } = original;
    project = { ...catalog.project, id: project.id, title: project.title };
    let next = 0;
    blocksForScene = async function* (scene) {
      while (catalog.sections[next]?.sceneId === scene.id) {
        const part = await readPagedSection(source, original, catalog.sections[next++].id, {signal});
        yield* part.blocks;
      }
    };
  } else {
    if (action === 'copy') confirmSource = await legacySource(source, project, signal, availableBytes);
    else if (action === 'import') blocksForScene = () => textBlocks(source, signal, progress);
    else if (action !== 'new') throw invalid();
    project = validateProject(project);
  }
  signal?.throwIfAborted();
  const staging = path.join(root, '.draftbound-paged-' + randomUUID() + '.tmp');
  const destination = path.join(root, projectFolderPrefix(project.title) + '-' + randomUUID().slice(0, 8));
  await fs.mkdir(staging);
  const prepared = await preparePagedProject(staging, {version: 0, project}, {blocksForScene, signal});
  progress?.('verify');
  await writeFileAtomic(path.join(staging, 'project.json'), Buffer.from(prepared.physicalText), {exclusive: true});
  const verified = await openPagedProject(staging, {signal});
  if (verified.physicalText !== prepared.physicalText) throw changed();
  await confirmSource?.();
  signal?.throwIfAborted();
  // Only fully verified graphs become visible. Keep interrupted staging isolated.
  await fs.rename(staging, destination);
  return destination;
}

// Search and formatting use manuscript offsets. Plain-text export uses one newline per paragraph.
export function sectionText(blocks, separator = '\n\n') {
  return blocks.map(block => block.runs.map(run => run.text).join('')).join(separator);
}

export async function* manuscriptText(directory, opened, signal) {
  let first = true;
  for (const section of opened.catalog.sections) {
    const { blocks } = await readPagedSection(directory, opened, section.id, {signal});
    const text = sectionText(blocks, '\n');
    yield (first ? '' : '\n') + text;
    first = false;
  }
}

// Exclusive publication keeps an existing file intact even if it appeared after the dialog.
export async function exportManuscript(directory, opened, filename, signal) {
  if (!path.isAbsolute(filename) || path.extname(filename).toLowerCase() !== '.txt') throw invalid();
  await safeConversionPath(filename, {file:true, allowMissing:true});
  const temp = path.join(path.dirname(filename), '.draftbound-' + randomUUID() + '.tmp');
  const file = await fs.open(temp, 'wx');
  try {
    try {
      for await (const text of manuscriptText(directory, opened, signal)) await file.writeFile(text, 'utf8');
      await file.sync();
    } finally { await file.close(); }
    signal?.throwIfAborted();
    try { await fs.link(temp, filename); }
    catch (error) {
      if (!['EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS'].includes(error.code)) throw error;
      await fs.copyFile(temp, filename, constants.COPYFILE_EXCL);
    }
  } finally { await fs.unlink(temp).catch(() => {}); }
}
