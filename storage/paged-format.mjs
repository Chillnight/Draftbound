// Storage version 2. Only a verified catalog is kept alive across body reads.
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isExternalizedProjectSchema, validateBlocks, validateProject } from '../project.mjs';
import { canonicalSceneText } from '../language-engine/analysis/text-source.mjs';
import { countWords } from '../language-engine/analysis/word-pattern.mjs';
import { manuscriptImageDataChars, MAX_MANUSCRIPT_IMAGE_DATA_CHARS, requiredManuscriptImageSchema } from '../public/manuscript-image-model.mjs';
import { defaultFs, StorageError } from './storage-error.mjs';
import { containerLayout, packedSectionBytes } from './body-containers.mjs';
import { moduleRoot, checkedBytes, readPart, publishPart, safeAncestors, partPath, MODULE_ROOT_BYTES, isUnifiedProject, checkReadBudget } from './project-modules.mjs';

export const MiB = 1024 * 1024;
const PART_LIMIT = 8 * MiB;
const PAGE_LIMIT = 16 * MiB;
const COUNT_LIMIT = 100_000;
const PAGE_SIZE = 256;
const TARGET = 64 * 1024;
const FORMAT = 'draftbound-modular';
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
export const sha384 = bytes => createHash('sha384').update(bytes).digest('hex');
export const digest = value => typeof value === 'string' && /^[a-f0-9]{96}$/.test(value);
export const invalid = () => new StorageError('E_STORAGE_INVALID_INPUT', 'Ungültige Angaben für das abschnittsweise Speichern.');
export const corrupt = () => new StorageError('E_STORAGE_CORRUPT', 'Die gespeicherten Abschnitte des Projekts stimmen nicht überein.');
export const limit = () => Object.assign(new StorageError('E_STORAGE_LIMIT', 'Ein Projektabschnitt oder der Katalog ist zu groß.'), { statusCode: 413 });
export const opsFor = options => ({ ...defaultFs, ...options?.fsOps });
const isId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
const count = (value, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const keys = (value, names) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === names.length && names.every(key => Object.hasOwn(value, key));
const ref = value => keys(value, ['bytes', 'sha384']) && count(value.bytes, PART_LIMIT) && value.bytes > 0 && digest(value.sha384);
const sectionRef = section => ({ bytes: section.bytes, sha384: section.hash });
const summaryFields = ['bytes', 'hash', 'blockCount', 'textLength', 'words', 'preview'];
const descriptorFields = ['id', 'chapterId', 'sceneId', ...summaryFields];
const sameSummary = (left, right) => summaryFields.every(key => left[key] === right[key]);
const verifyGroups = new WeakMap();

export function decodeJson(data) {
  try {
    const text = typeof data === 'string' ? data : decoder.decode(data);
    const value = JSON.parse(text);
    if (JSON.stringify(value) !== text) throw corrupt();
    return value;
  } catch { throw corrupt(); }
}

function parseRoot(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MODULE_ROOT_BYTES) throw corrupt();
  const root = decodeJson(text);
  if (root?.profile === 'full' && isUnifiedProject(text)) return root;
  if (!keys(root, ['format', 'formatVersion', 'version', 'projectId', 'logicalBytes', 'index']) ||
      root.format !== FORMAT || root.formatVersion !== 2 || !isId(root.projectId) || !count(root.version) ||
      !count(root.logicalBytes) || !ref(root.index)) throw corrupt();
  return root;
}

/** Never buffer a large legacy file when probing the storage version. */
export async function readRoot(directory, { previous = false, ...options } = {}) {
  const ops = opsFor(options);
  options.signal?.throwIfAborted();
  const file = path.join(directory, previous ? 'project.previous.json' : 'project.json');
  const stat = await ops.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw corrupt();
  if (stat.size > MODULE_ROOT_BYTES) return null;
  await safeAncestors(directory, ops);
  const bytes = await checkedBytes(file, stat.size, ops);
  let text, root;
  try {
    text = decoder.decode(bytes);
    root = JSON.parse(text);
  } catch {
    if (bytes.includes(FORMAT)) throw corrupt();
    return null;
  }
  if (root?.format !== FORMAT || root?.formatVersion !== 2) return null;
  parseRoot(text);
  return text;
}

function stripViews(project) {
  return { ...project, chapters: project.chapters.map(({ blocks, scenes, ...chapter }) =>
    ({ ...chapter, scenes: scenes.map(({ blocks, ...scene }) => scene) })) };
}

export function projectShell(project) {
  if (!isExternalizedProjectSchema(project?.schemaVersion)) {
    throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION', 'Dieses Projekt benötigt eine gültige aktuelle Projektversion.');
  }
  try {
    const shell = stripViews(project);
    if (!shell.chapters.length) throw invalid();
    const validated = stripViews(validateProject(shell));
    // Public storage accepts validated project metadata, never a partial
    // renderer replacement that silently drops fields, IDs or author data.
    if (!isDeepStrictEqual(shell, validated)) throw invalid();
    return validated;
  } catch { throw invalid(); }
}

function checkCatalog(project, sections, version) {
  if (!count(version) || !sections.length || sections.length > COUNT_LIMIT) throw corrupt();
  const seen = new Set();
  let total = Buffer.byteLength(JSON.stringify({version, project})), index = 0;
  for (const chapter of project.chapters) {
    for (const scene of chapter.scenes) {
      const first = index;
      total += 12; // ,"blocks":[] added to every scene
      while (index < sections.length && sections[index]?.sceneId === scene.id) {
        const part = sections[index];
        if (!keys(part, descriptorFields) || !isId(part.id) || seen.has(part.id) ||
            part.chapterId !== chapter.id || !ref(sectionRef(part)) ||
            !count(part.blockCount, 256) || part.blockCount < 1 ||
            !count(part.textLength, part.bytes) || !count(part.words, part.textLength) ||
            typeof part.preview !== 'string' || part.preview.length > 64 || part.bytes < 3) throw corrupt();
        total += part.bytes - 2 + (index > first ? 1 : 0);
        seen.add(part.id);
        index++;
      }
      if (first === index) throw corrupt();
    }
  }
  if (index !== sections.length || !count(total)) throw corrupt();
  return total;
}

function openedState(physicalText, project, sections) {
  const { projectId, version, logicalBytes } = parseRoot(physicalText);
  if (project.id !== projectId || checkCatalog(project, sections, version) !== logicalBytes) throw corrupt();
  const rootHash = sha384(physicalText);
  return { physicalText, revision: { bytes: Buffer.byteLength(physicalText), digest: rootHash },
    catalog: { projectId, version, rootHash, project, sections, logicalBytes } };
}

async function partBytes(folder, descriptor, ops, options) {
  options.signal?.throwIfAborted();
  try {
    const bytes = await readPart(folder, descriptor.bytes, descriptor.sha384, ops, options.stamps);
    await options.onPart?.(bytes, descriptor);
    return bytes;
  } catch (error) {
    if (error.code === 'ENOENT') throw new StorageError('E_STORAGE_INCOMPLETE', 'Ein benötigter Projektabschnitt fehlt.');
    throw error;
  }
}

function summary(blocks, bytes, hash) {
  const text = canonicalSceneText(blocks);
  const end = /[\uD800-\uDBFF]/.test(text[63] ?? '') ? 63 : 64;
  // A sliced V8 string can keep a whole decoded section alive in the catalog.
  // Copy exactly the selected UTF-16 code units, including unpaired surrogates.
  const preview = Buffer.from(text.slice(0, end), 'utf16le').toString('utf16le');
  return { bytes, hash, blockCount: blocks.length, textLength: text.length, words: countWords(text), preview };
}

export function checkedBody(bytes, section) {
  try {
    const blocks = decodeJson(bytes);
    if (!Array.isArray(blocks) || blocks.length !== section.blockCount ||
        !isDeepStrictEqual(blocks, validateBlocks(blocks)) ||
        !sameSummary(section, summary(blocks, bytes.length, section.hash))) throw corrupt();
    return blocks;
  } catch { throw corrupt(); }
}

const sectionIndexes = new WeakMap();
export async function readPagedSection(directory, opened, id, options = {}) {
  let index = sectionIndexes.get(opened);
  if (!index) {
    index = new Map(opened.catalog.sections.map(section => [section.id, section]));
    sectionIndexes.set(opened, index);
  }
  const section = index.get(id);
  if (!section || !ref(sectionRef(section))) throw invalid();
  const ops = opsFor(options);
  const folder = await moduleRoot(directory, ops, false);
  return readSectionAt(folder, opened, section, ops, options);
}

export async function readSectionAt(folder, opened, section, ops, options) {
  const { id, hash } = section;
  const layout = containerLayout(opened.catalog);
  const bytes = layout ? await packedSectionBytes(folder, layout, section, options) :
    await partBytes(folder, sectionRef(section), ops, options);
  return { rootHash: opened.catalog.rootHash, id, hash, blocks: checkedBody(bytes, section) };
}

// Retain only active verified body stamps. The guarded writer rechecks physical
// identity, length, mtime and ctime at nanosecond precision before every rename.
export function activeProof(folder, sections, previous) {
  const stamps = new Map(), summaries = new Map();
  const checked = verifyGroups.get(previous);
  for (const section of sections) {
    const file = partPath(folder, section.hash);
    if (!previous.has(file) || !checked?.has(file)) throw corrupt();
    stamps.set(file, previous.get(file));
    summaries.set(file, checked.get(file));
  }
  verifyGroups.set(stamps, summaries);
  return stamps;
}

// Keep verification scoped to the exact path, including the independent copy.
export function bodyVerifier(folder, opened, ops, options, decodeBody = checkedBody) {
  const { project } = opened.catalog;
  const packed = containerLayout(opened.catalog);
  const cache = verifyGroups.get(options.stamps) ?? new Map();
  const reusable = verifyGroups.get(options.reuseStamps);
  if (options.stamps) verifyGroups.set(options.stamps, cache);
  let imageChars = manuscriptImageDataChars(project);
  return async (section, supplied) => {
    options.signal?.throwIfAborted();
    const file = packed ? section.hash : partPath(folder, section.hash);
    let verified = cache.get(file);
    if (!verified && reusable?.has(file)) {
      const initial = options.reuseStamps.get(file);
      if (!initial) throw corrupt();
      options.stamps.set(file, initial);
      verified = reusable.get(file);
      cache.set(file, verified);
    }
    if (!verified) {
      const bytes = supplied ?? await partBytes(folder, sectionRef(section), ops, options);
      const blocks = decodeBody(bytes, section);
      const imageSource = { chapters: [{ blocks }] };
      verified = { section, chars: manuscriptImageDataChars(imageSource), schema: requiredManuscriptImageSchema(imageSource) };
      // Sectional readers retain bounded summaries. An admitted full editor
      // can retain its one dictionary entry per unique verified body.
      if (options.onVerifiedBlocks) await options.onVerifiedBlocks(section.hash, blocks);
      cache.set(file, verified);
    }
    imageChars += verified.chars;
    if (!sameSummary(section, verified.section) || imageChars > MAX_MANUSCRIPT_IMAGE_DATA_CHARS ||
        verified.schema > project.schemaVersion) throw corrupt();
  };
}

async function verifyBodies(folder, opened, ops, options) {
  const check = bodyVerifier(folder, opened, ops, options);
  for (const section of opened.catalog.sections) await check(section);
}

export async function readPages(pages, load) {
  if (!Array.isArray(pages) || !pages.length || pages.length > Math.ceil(COUNT_LIMIT / PAGE_SIZE)) throw corrupt();
  const sections = [];
  let pageBytes = 0;
  for (const page of pages) {
    if (!ref(page) || (pageBytes += page.bytes) > PAGE_LIMIT) throw corrupt();
    const data = await load(page);
    if (!Array.isArray(data) || !data.length || data.length > PAGE_SIZE ||
        data.length !== PAGE_SIZE && page !== pages.at(-1)) throw corrupt();
    sections.push(...data);
  }
  return sections;
}

export function checkCatalogBudget(indexBytes, shellBytes, pages, ceiling, admitBytes) {
  if (ceiling === undefined && !admitBytes) return;
  if (!Array.isArray(pages) || !pages.length || pages.length > Math.ceil(COUNT_LIMIT / PAGE_SIZE) ||
      !pages.every(ref)) throw corrupt();
  const bytes = pages.reduce((sum, page) => sum + page.bytes, indexBytes + shellBytes);
  checkReadBudget(bytes, ceiling);
  admitBytes?.(bytes);
}

export async function readGraph(directory, physicalText, options = {}) {
  const root = parseRoot(physicalText);
  if (root.profile === 'full') {
    const { readUnifiedGraph } = await import('./unified-format.mjs');
    return readUnifiedGraph(directory, root, options);
  }
  const ops = opsFor(options);
  const folder = await moduleRoot(directory, ops, false, options.stamps);
  const load = async descriptor => decodeJson(await partBytes(folder, descriptor, ops, options));
  checkReadBudget(root.index.bytes, options.maxCatalogBytes);
  const index = await load(root.index);
  if (!keys(index, ['version','shell','pages']) || index.version !== 2 || !ref(index.shell)) throw corrupt();
  checkCatalogBudget(root.index.bytes, index.shell.bytes, index.pages, options.maxCatalogBytes);
  let project;
  const shell = await load(index.shell);
  try { project = projectShell(shell); } catch { throw corrupt(); }
  if (!isDeepStrictEqual(shell, project)) throw corrupt();
  const sections = await readPages(index.pages, load);
  const opened = openedState(physicalText, project, sections);
  if (!options.catalogOnly) await verifyBodies(folder, opened, ops, options);
  return opened;
}

export async function verifyPagedParts(directory, physicalText, options) {
  await readGraph(directory, physicalText, options);
}

async function readCurrent(directory, options) {
  const text = await readRoot(directory, options);
  if (text === null || !options.includeFull && isUnifiedProject(text)) return null;
  const opened = await readGraph(directory, text, options);
  if (await readRoot(directory, options) !== text) throw new StorageError('E_STORAGE_CONFLICT', 'Die Projektdatei wurde inzwischen geändert.');
  return opened;
}

export const readPagedCatalog = (directory, options) => readCurrent(directory, { ...options, catalogOnly: true });
export const openPagedProject = (directory, options) => readCurrent(directory, { ...options, catalogOnly: false });

export function createWriter(folder, options) {
  const ops = opsFor(options);
  const known = new Set();
  return async value => {
    options.signal?.throwIfAborted();
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > PART_LIMIT) throw limit();
    const hash = sha384(bytes);
    if (!known.has(hash)) {
      await publishPart(folder, bytes, hash, ops);
      known.add(hash);
    }
    return { bytes: bytes.length, sha384: hash };
  };
}

export function checkedBlocks(blocks) {
  try {
    const normalized = validateBlocks(blocks);
    // Merging adjacent styles can create an overlong text run. An accepted
    // body must remain valid on its next read, without any further changes.
    if (!isDeepStrictEqual(normalized, validateBlocks(normalized))) throw invalid();
    return normalized;
  } catch { throw invalid(); }
}

export async function appendSections(output, write, blocks, chapterId, sceneId, options, originalId) {
  let group = [], size = 2, id = originalId;
  async function flush() {
    if (!group.length) return;
    if (output.length >= COUNT_LIMIT) throw limit();
    const { bytes, sha384: hash } = await write(group);
    output.push({ id: id ?? randomUUID(), chapterId, sceneId, ...summary(group, bytes, hash) });
    id = undefined;
    group = [];
    size = 2;
  }
  if (originalId && blocks.length <= 256 && Buffer.byteLength(JSON.stringify(blocks)) <= 2 * TARGET &&
      !blocks.some(block => block.image)) {
    group = blocks;
    await flush();
    return;
  }
  for await (const raw of blocks) {
    options.signal?.throwIfAborted();
    let block = originalId ? raw : checkedBlocks([raw])[0];
    if (options.preserveBlockOrder) {
      if (!isDeepStrictEqual(raw, block)) throw invalid();
      block = raw;
    }
    const length = Buffer.byteLength(JSON.stringify(block));
    if (length + 2 > PART_LIMIT) throw limit();
    if (group.length && (block.image || group.length === 128 || size + length + 1 > TARGET)) await flush();
    size += length + (group.length ? 1 : 0);
    group.push(block);
    if (block.image) await flush();
  }
  await flush();
}

export async function writePages(write, sections) {
  if (sections.length > COUNT_LIMIT) throw limit();
  const pages = [];
  let pageBytes = 0;
  for (let index = 0; index < sections.length; index += PAGE_SIZE) {
    const page = await write(sections.slice(index, index + PAGE_SIZE));
    if ((pageBytes += page.bytes) > PAGE_LIMIT) throw limit();
    pages.push(page);
  }
  return pages;
}

export async function writeCatalog(write, project, sections, version) {
  if (sections.length > COUNT_LIMIT) throw limit();
  const logicalBytes = checkCatalog(project, sections, version);
  const shell = await write(project);
  const pages = await writePages(write, sections);
  const index = await write({ version: 2, shell, pages });
  const physicalText = JSON.stringify({ format: FORMAT, formatVersion: 2, version, projectId: project.id, logicalBytes, index });
  return openedState(physicalText, project, sections);
}

// Shared primitives keep full v2 and manuscript-only v2 on one section contract.
export { PART_LIMIT, keys, ref, partBytes, checkCatalog, stripViews };

function checkMirror(chapter) {
  if (chapter.blocks === undefined) return;
  if (!Array.isArray(chapter.blocks)) throw invalid();
  let index = 0;
  for (const [position, scene] of chapter.scenes.entries()) {
    if (position && !isDeepStrictEqual(chapter.blocks[index++], { runs: [{ text:'' }] })) throw invalid();
    for (const block of scene.blocks) {
      if (!isDeepStrictEqual(chapter.blocks[index++], block)) throw invalid();
    }
  }
  if (index !== chapter.blocks.length) throw invalid();
}

/** Stage an isolated version without ever constructing a flattened chapter or whole-book string. */
export async function preparePagedProject(directory, { version, project }, options = {}) {
  const shell = projectShell(project);
  if (!count(version)) throw invalid();
  const folder = await moduleRoot(directory, opsFor(options), true);
  const write = createWriter(folder, options), sections = [];
  for (const chapter of project.chapters) {
    if (!options.blocksForScene) checkMirror(chapter);
    for (const scene of chapter.scenes) {
      const blocks = options.blocksForScene ? await options.blocksForScene(scene, chapter) : scene.blocks;
      if (!blocks || !blocks[Symbol.iterator] && !blocks[Symbol.asyncIterator]) throw invalid();
      const start = sections.length;
      await appendSections(sections, write, blocks, chapter.id, scene.id, options);
      if (start === sections.length) throw invalid();
    }
  }
  const opened = await writeCatalog(write, shell, sections, version);
  return readGraph(directory, opened.physicalText, options);
}
