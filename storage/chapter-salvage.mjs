import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createProject, hasConflictingManuscriptViews, validateProject } from '../project.mjs';
import { migrateProject } from '../migrations.mjs';
import { checkProjectCapacity, isProjectCapacityError, projectCapacityError } from './project-capacity.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, projectForStorage, serializeProjectPayload } from '../public/project-format.mjs';
import { MAX_MANUSCRIPT_IMAGE_DATA_CHARS, manuscriptImageDataChars } from '../public/manuscript-image-model.mjs';
import { safeConversionPath, sameFile } from './conversion-files.mjs';

const chapterLimit = 2000;
const invalidSource = () => new Error('Die beschädigte Projektdatei konnte nicht sicher gelesen werden.');
const changedSource = () => new Error('Die Projektdatei hat sich geändert. Prüfe sie erneut.');
const digest = bytes => createHash('sha384').update(bytes).digest('hex');
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

async function readSource(filename) {
  const file = await safeConversionPath(filename, { file: true });
  const stat = await fs.lstat(file);
  if (!stat.isFile()) throw invalidSource();
  checkProjectCapacity(stat.size);
  const handle = await fs.open(file, 'r');
  try {
    if (!sameFile(stat, await handle.stat())) throw changedSource();
    const bytes = Buffer.allocUnsafe(stat.size);
    for (let offset = 0; offset < stat.size;) {
      const { bytesRead } = await handle.read(bytes, offset, stat.size - offset, offset);
      if (!bytesRead) throw changedSource();
      offset += bytesRead;
    }
    if (!sameFile(stat, await handle.stat()) || !sameFile(stat, await fs.lstat(file))) throw changedSource();
    return bytes;
  } finally { await handle.close(); }
}

// For malformed JSON scan structural ASCII bytes only. Decode candidate objects
// independently so a truncated UTF-8 character cannot spoil earlier chapters.
function skipSpace(text, index) {
  while (index < text.length && ' \n\t\r'.includes(text[index])) index++;
  return index;
}

function valueEnd(text, start) {
  const stack = [];
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '\\') i++;
      else if (char === '"') {
        quoted = false;
        if (!stack.length) return i + 1;
      }
    } else if (char === '"') quoted = true;
    else if (char === '[' || char === '{') {
      if (stack.length === 128) return -1;
      stack.push(char === '[' ? ']' : '}');
    } else if (char === ']' || char === '}') {
      if (!stack.length) return i;
      if (stack.pop() !== char) return -1;
      if (!stack.length) return i + 1;
    } else if (char === ',' && !stack.length) return i;
  }
  return -1;
}

function fieldStart(text, start, key) {
  if (text[start] !== '{') return -1;
  let index = skipSpace(text, start + 1);
  while (text[index] === '"') {
    const end = valueEnd(text, index);
    if (end < 0 || end - index > 256) return -1;
    let name;
    try { name = JSON.parse(text.slice(index, end)); } catch { return -1; }
    index = skipSpace(text, end);
    if (text[index] !== ':') return -1;
    index = skipSpace(text, index + 1);
    if (name === key) return index;
    const next = valueEnd(text, index);
    if (next < 0) return -1;
    index = skipSpace(text, next);
    if (text[index] !== ',') return -1;
    index = skipSpace(text, index + 1);
  }
  return -1;
}

function scanChapters(bytes) {
  const text = bytes.toString('latin1');
  const project = fieldStart(text, skipSpace(text, 0), 'project');
  const schema = fieldStart(text, project, 'schemaVersion');
  if (schema >= 0) {
    const end = valueEnd(text, schema);
    if (end < 0 || Number(text.slice(schema, end)) > CURRENT_PROJECT_SCHEMA_VERSION) return null;
  }
  const start = fieldStart(text, project, 'chapters');
  if (text[start] !== '[') return null;
  const chapters = [];
  let index = skipSpace(text, start + 1);
  while (index < text.length && text[index] !== ']' && chapters.length < chapterLimit) {
    const end = valueEnd(text, index);
    if (end < 0) { chapters.push(null); break; }
    let chapter = null;
    if (text[index] === '{') {
      try { chapter = JSON.parse(decoder.decode(bytes.subarray(index, end))); } catch { /* Skip this damaged object. */ }
    }
    chapters.push(chapter);
    index = skipSpace(text, end);
    if (text[index] !== ',') break;
    index = skipSpace(text, index + 1);
  }
  return { chapters, partial: true };
}

function damagedChapters(bytes) {
  let envelope;
  try { envelope = JSON.parse(decoder.decode(bytes)); }
  catch (error) {
    if (isProjectCapacityError(error)) throw projectCapacityError();
    try { return scanChapters(bytes); }
    catch (scanError) {
      if (isProjectCapacityError(scanError)) throw projectCapacityError();
      throw scanError;
    }
  }
  const project = envelope?.project;
  if (!Array.isArray(project?.chapters) || project.schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) return null;
  if (Number.isSafeInteger(envelope.version) && envelope.version >= 0) {
    try {
      validateProject(migrateProject(project));
      return null;
    } catch { /* Only damaged projects are eligible for partial salvage. */ }
  }
  return { chapters: project.chapters, partial: false };
}

function recoverChapters(candidates, english) {
  const empty = validateProject({ ...createProject(), title: english ? 'Recovered chapters' : 'Gerettete Kapitel', chapters: [] });
  const chapters = [], used = new Set([empty.id]);
  let imageChars = 0, bytes = Buffer.byteLength(JSON.stringify({version:0, project:empty}));
  for (const raw of candidates.slice(0, chapterLimit)) {
    try {
      if (!raw || raw.scenes?.some(scene => !Array.isArray(scene?.blocks))) continue;
      if (hasConflictingManuscriptViews({ chapters:[raw] })) continue;
      const [chapter] = validateProject({ ...empty, chapters:[raw] }).chapters;
      const ids = [chapter.id, ...chapter.scenes.map(scene => scene.id)];
      if (ids.some(id => used.has(id))) continue;
      const images = manuscriptImageDataChars({ chapters:[chapter] });
      if (imageChars + images > MAX_MANUSCRIPT_IMAGE_DATA_CHARS) continue;
      // Discard references to the original world's records in this standalone copy.
      for (const scene of chapter.scenes) scene.links = [];
      const stored = projectForStorage({schemaVersion:empty.schemaVersion, chapters:[chapter]}).chapters[0];
      const size = Buffer.byteLength(JSON.stringify(stored)) + (chapters.length ? 1 : 0);
      checkProjectCapacity(bytes + size);
      bytes += size;
      imageChars += images;
      for (const id of ids) used.add(id);
      chapters.push(chapter);
    } catch (error) {
      // A low-memory attempt must not silently omit intact chapters.
      if (isProjectCapacityError(error)) throw projectCapacityError();
    }
  }
  return chapters.length ? validateProject({ ...empty, chapters }) : null;
}

/** Worker-only. Preview exposes counts and a revision. The explicit action returns a new standalone envelope. */
export async function inspectChapterSalvage({ filename, revision, english = false }) {
  const bytes = await readSource(filename);
  const actual = digest(bytes);
  if (revision !== undefined && revision !== actual) throw changedSource();
  const source = damagedChapters(bytes);
  if (!source) return null;
  const project = recoverChapters(source.chapters, english);
  if (!project) return null;
  const recovered = project.chapters.length;
  const preview = { revision:actual, recovered, skipped:source.chapters.length - recovered, partial:source.partial };
  if (revision === undefined) return preview;
  const text = serializeProjectPayload({ version:0, project });
  checkProjectCapacity(Buffer.byteLength(text));
  if (digest(await readSource(filename)) !== revision) throw changedSource();
  return { ...preview, title:project.title, projectId:project.id, text };
}
