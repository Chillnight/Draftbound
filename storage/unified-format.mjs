// Full projects share v2 scene bodies and descriptor pages with the sectional
// editor. A raw layout preserves legacy envelopes that cannot be projected.
import { isDeepStrictEqual } from 'node:util';
import { constants } from 'node:buffer';
import { setImmediate } from 'node:timers/promises';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../public/project-format.mjs';
import { checkProjectCapacity, isProjectCapacityError, projectCapacityBytes } from './project-capacity.mjs';
import { moduleRoot, publishPart, isUnifiedProject, checkReadBudget, checkProjectPartStamps, partPath } from './project-modules.mjs';
import { diskConflict, projectRevision } from './project-revision.mjs';
import { StorageError } from './storage-error.mjs';
import { PART_LIMIT, appendSections, bodyVerifier, checkCatalogBudget, corrupt, createWriter, decodeJson, invalid, keys, limit, opsFor,
  partBytes, readPages, readRoot, ref, sha384, writePages } from './paged-format.mjs';
import { checkEnvelopeSize, checkLayout, decodeEnvelope, headerFor, projectView, renderEnvelope, skeletonFor } from './unified-envelope.mjs';
import { parallelEditorBodies } from './editor-bodies.mjs';
import { attachContainers, containerBinding, containerLayout, containerReader, validateDirectory, writeContainers } from './body-containers.mjs';

const skeletons = new WeakMap();
const sectionRef = section => ({ bytes:section.bytes, sha384:section.hash });
const unavailable = () => new StorageError('E_STORAGE_UNSUPPORTED_VERSION',
  'Dieses Projekt kann nur im vollständigen Editor geöffnet werden.');

function parseEnvelope(text) {
  try { return JSON.parse(text); } catch { throw corrupt(); }
}

function physicalRoot(version, projectId, index, { logicalBytes, logicalSha384 }) {
  return JSON.stringify({ format:'draftbound-modular', formatVersion:2, profile:'full',
    version, projectId, logicalBytes, logicalSha384, index });
}

function stateFor(root, project, sections, skeleton) {
  const physicalText = JSON.stringify(root);
  const revision = projectRevision(physicalText);
  const { projectId, version, logicalBytes } = root;
  const catalog = { projectId, version, logicalBytes, profile:'full', rootHash:revision.digest, project, sections };
  skeletons.set(catalog, skeleton);
  return { physicalText, revision, catalog };
}

function checkHeader(root, index, envelope) {
  const { title, seriesId } = headerFor(envelope);
  if (root.projectId !== envelope.project.id || index.title !== title || index.seriesId !== seriesId) throw corrupt();
}

async function sourceFor(directory, root, options) {
  const ops = opsFor(options);
  const folder = await moduleRoot(directory, ops, false, options.stamps);
  const load = descriptor => partBytes(folder, descriptor, ops, options);
  checkReadBudget(root.index.bytes, options.maxCatalogBytes);
  const index = decodeJson(await load(root.index));
  const raw = Object.hasOwn(index ?? {}, 'raw');
  const layout = raw ? ['raw'] : ['shell','pages'];
  const packed = !raw && index?.version === 3;
  if (packed) layout.push('binding', 'containers');
  if (!keys(index, ['version','title','seriesId',...layout]) || !packed && index.version !== 2 ||
      typeof index.title !== 'string' || index.title.length > 500 ||
      index.seriesId !== null && (typeof index.seriesId !== 'string' || index.seriesId.length > 100) ||
      !raw && (!Array.isArray(index.pages) || !index.pages.length || !index.pages.every(ref))) throw corrupt();
  if (packed) validateDirectory(index, root);
  const parts = raw ? index.raw : index.shell;
  if (!Array.isArray(parts) || !parts.length || parts.length > Math.ceil(root.logicalBytes / PART_LIMIT)) throw corrupt();
  let length = 0;
  for (const [position, part] of parts.entries()) {
    if (!ref(part) || position + 1 < parts.length && part.bytes !== PART_LIMIT) throw corrupt();
    length += part.bytes;
  }
  if (length > root.logicalBytes || raw && length !== root.logicalBytes) throw corrupt();
  if (!raw && !options.headerOnly)
    checkCatalogBudget(root.index.bytes, length, index.pages,
      options.maxCatalogBytes ?? options.maxProjectBytes, options.admitBytes);
  if (!options.headerOnly) {
    checkProjectCapacity(length, raw ? options.maxProjectBytes : options.maxCatalogBytes ?? options.maxProjectBytes);
    if (raw) options.admitBytes?.(length);
  }
  return { folder, load, index, parts, length, raw };
}

export async function readUnifiedHeader(directory, options = {}) {
  const physicalText = await readRoot(directory, options);
  if (!physicalText || !isUnifiedProject(physicalText)) return null;
  const root = JSON.parse(physicalText);
  const { raw, index } = await sourceFor(directory, root, { ...options, headerOnly: !options.checkCatalogSize });
  if (await readRoot(directory, options) !== physicalText) throw diskConflict();
  const { projectId, version, logicalBytes } = root;
  return { projectId, title:index.title, ...(index.seriesId ? { seriesId:index.seriesId } : {}),
    version, logicalBytes, sectional:!raw };
}

async function joined({ parts, length, load }) {
  if (parts.length === 1) return load(parts[0]);
  const result = Buffer.allocUnsafe(length);
  let offset = 0;
  for (const part of parts) {
    const bytes = await load(part);
    bytes.copy(result, offset);
    offset += bytes.length;
  }
  if (offset !== length) throw corrupt();
  return result;
}

async function openSkeleton(root, source) {
  if (source.raw) throw unavailable();
  const skeleton = parseEnvelope(decodeEnvelope(await joined(source)));
  checkHeader(root, source.index, skeleton);
  return skeleton;
}

async function openSections(root, source, suppliedSkeleton) {
  const { index, load } = source;
  const skeleton = suppliedSkeleton ?? await openSkeleton(root, source);
  const project = projectView(skeleton);
  const sections = await readPages(index.pages, async descriptor => decodeJson(await load(descriptor)));
  const groups = checkLayout(skeleton, project, sections, root.version);
  const opened = stateFor(root, project, sections, skeleton);
  if (index.containers) attachContainers(opened.catalog, index.containers);
  return { opened, groups, skeleton };
}

// A single traversal may reference the same immutable object thousands of
// times. Keep only repeated bodies, always feed the complete ordered byte
// stream to renderEnvelope and recheck every reused file before returning.
function bodyReader(folder, sections, options) {
  const ops = opsFor(options);
  const references = new Map();
  for (const {hash} of sections) references.set(hash, (references.get(hash) ?? 0) + 1);
  const cache = new Map(), reused = new Map();
  const stamps = options.stamps ?? new Map();
  const tracked = { ...options, stamps };
  const allowance = () => Math.min(PART_LIMIT, Math.floor(Math.min(projectCapacityBytes(),
    options.maxProjectBytes ?? Infinity, options.maxCatalogBytes ?? Infinity) / 8));
  // Generic observers see each physical read. Only an explicit immutable
  // graph copy is allowed to publish one object for many references.
  let budget = options.onPart && !options.copyUniqueParts ? 0 : allowance();
  let retained = 0, processed = 0;
  async function load(section) {
    const { hash, bytes } = section;
    const ref = sectionRef(section);
    if (!budget || references.get(hash) === 1 || bytes > budget) return partBytes(folder, ref, ops, options);
    if (processed >= PART_LIMIT) {
      await setImmediate();
      processed = 0;
      budget = Math.min(budget, allowance());
      if (retained > budget) { cache.clear(); retained = 0; }
    }
    options.signal?.throwIfAborted();
    processed += bytes;
    const cached = cache.get(hash);
    if (cached) {
      if (cached.bytes.length !== bytes) throw corrupt();
      reused.set(cached.file, cached.stamp);
      return cached.bytes;
    }
    const body = await partBytes(folder, ref, ops, tracked);
    if (retained + bytes <= budget) {
      const file = partPath(folder, hash);
      cache.set(hash, { file, stamp:stamps.get(file), bytes:body });
      retained += bytes;
    }
    return body;
  }
  return { load, check: () => checkProjectPartStamps(reused) };
}

// Pipeline expensive open/stat/read/close operations. Only the authoritative
// editor job uses this path. Observers and backup copies keep their ordering.
function editorReadAhead(reader, sections, options) {
  const pending = new Map(), scheduled = new Set();
  let cursor = 0, queuedBytes = 0, processed = 0;
  const allowance = () => Math.min(PART_LIMIT, Math.floor(Math.min(projectCapacityBytes(),
    options.maxProjectBytes ?? Infinity) / 16));
  let budget = allowance();
  function fill() {
    while (cursor < sections.length && pending.size < 16) {
      const section = sections[cursor];
      if (scheduled.has(section.hash) || section.bytes > budget) { cursor++; continue; }
      if (queuedBytes + section.bytes > budget) break;
      cursor++;
      scheduled.add(section.hash);
      queuedBytes += section.bytes;
      const task = reader.load(section).then(bytes => ({ bytes }), error => ({ error }));
      pending.set(section.hash, task);
    }
  }
  async function load(section) {
    options.signal?.throwIfAborted();
    if (processed >= PART_LIMIT) {
      processed = 0;
      budget = Math.min(budget, allowance());
    }
    processed += section.bytes;
    if (!pending.size && cursor < sections.length) fill();
    const task = pending.get(section.hash);
    if (!task) return reader.load(section);
    const { bytes, error } = await task;
    if (error) throw error;
    if (bytes.length !== section.bytes) throw corrupt();
    pending.delete(section.hash);
    queuedBytes -= bytes.length;
    fill();
    return bytes;
  }
  return { load, check: reader.check, settle: () => Promise.all(pending.values()) };
}

async function verifySections(root, source, graph, options, assemble, acceptBody, parallel) {
  const { opened, groups, skeleton } = graph;
  const layout = containerLayout(opened.catalog);
  const packed = layout && !parallel ? containerReader(source.folder, layout, options) : undefined;
  const verification = layout ? {...options, stamps:undefined, reuseStamps:undefined} : options;
  const verify = bodyVerifier(source.folder, opened, opsFor(options), verification, (packed ?? parallel)?.decodeBody);
  const direct = packed ?? parallel ?? bodyReader(source.folder, opened.catalog.sections, options);
  const reader = !packed && !parallel && options.captureEditorPack && !options.onPart
    ? editorReadAhead(direct, opened.catalog.sections, options) : direct;
  const seen = new Set();
  const load = async section => {
    const bytes = await reader.load(section);
    // A mirrored chapter repeats its scenes in the portable byte stream only.
    if (!seen.has(section.id)) {
      await verify(section, bytes);
      acceptBody?.(section, bytes);
      seen.add(section.id);
    }
    return bytes;
  };
  try {
    const result = await renderEnvelope(skeleton, groups, root.version, load, root, assemble, Boolean(acceptBody));
    await reader.check();
    return result;
  } finally { await reader.settle?.(); }
}

export async function readUnifiedGraph(directory, root, options) {
  const source = await sourceFor(directory, root, options);
  const graph = await openSections(root, source);
  if (!options.catalogOnly) await verifySections(root, source, graph, options, false);
  return graph.opened;
}

async function verifyRaw(root, source) {
  const bytes = await joined(source);
  if (sha384(bytes) !== root.logicalSha384) throw corrupt();
  const text = decodeEnvelope(bytes);
  const envelope = parseEnvelope(text);
  checkHeader(root, source.index, envelope);
  if (envelope.version !== root.version) throw corrupt();
  return { text, envelope };
}

// Public inspections verify the entire graph and release each body. A managed
// editor preflight is always followed by the authoritative locked model read.
export async function verifyUnifiedModel(directory, root, metadataOnly, options) {
  const source = await sourceFor(directory, root, options);
  if (source.raw) return (await verifyRaw(root, source)).envelope;
  const skeleton = await openSkeleton(root, source);
  const inspect = metadataOnly && skeleton.project.schemaVersion === CURRENT_PROJECT_SCHEMA_VERSION;
  // Only an internal preflight followed by a mandatory locked editor read may
  // postpone page and body checks. Ordinary inspections verify every byte.
  if (inspect && options.onEditorPreflight) {
    projectView(skeleton);
    options.onEditorPreflight();
    return { ...skeleton, version: root.version };
  }
  const graph = await openSections(root, source, skeleton);
  if (!metadataOnly && options.captureEditorPack && skeleton.project.schemaVersion === CURRENT_PROJECT_SCHEMA_VERSION)
    return readEditorModel(root, source, graph, options);
  const bodies = new Map();
  const acceptBody = (section, bytes) => {
    let blocks = bodies.get(section.sceneId);
    if (!blocks) {
      blocks = [];
      bodies.set(section.sceneId, blocks);
    }
    blocks.push(...decodeJson(bytes));
  };
  await verifySections(root, source, graph, options, false, inspect ? undefined : acceptBody);
  if (inspect) return { ...skeleton, version: root.version };
  const chapters = skeleton.project.chapters.map(({ blocks: _mirror, scenes, ...chapter }) =>
    ({ ...chapter, scenes: scenes.map(scene => ({ ...scene, blocks: bodies.get(scene.id) })) }));
  return { ...skeleton, version: root.version, project: { ...skeleton.project, chapters } };
}

// Keep immutable text shared until validateProject creates independent blocks
// for each occurrence. Only verified whole bodies can cross the worker boundary.
async function readEditorModel(root, source, graph, options) {
  const { skeleton, groups } = graph;
  const bodies = [], metrics = [], scenes = [], blockCounts = [];
  const indices = new Map();
  const onVerifiedBlocks = (hash, blocks) => {
    indices.set(hash, bodies.length);
    bodies.push(blocks);
  };
  const {opened} = graph;
  const layout = containerLayout(opened.catalog);
  const compactLayout = layout && !options.onPart && root.logicalBytes <= constants.MAX_STRING_LENGTH &&
    layout.packedBytes <= layout.plainBytes / 2;
  const parallel = !compactLayout && parallelEditorBodies(source.folder, opened.catalog.sections, root.logicalBytes, options, layout);
  let prefixGroups;
  const measure = section => {
    const index = indices.get(section.hash);
    if (index === undefined) throw corrupt();
    if (metrics[index]) return;
    if (parallel) options.stageEditorBody?.(bodies[index], section.bytes);
    metrics[index] = { words:section.words, length:section.textLength - 2 * (section.blockCount - 1) };
  };
  if (compactLayout) {
    checkEnvelopeSize(skeleton, groups, root.version, root);
    const reader = containerReader(source.folder, layout, options);
    const compact = await reader.compact();
    // Prefix groups contain only validated plain paragraphs. Only a literal
    // group can add image data or require a higher project schema.
    const verify = compact.groups.some(group => group.bodies) && bodyVerifier(source.folder, opened, opsFor(options),
      {signal:options.signal, onVerifiedBlocks}, blocks => blocks);
    for (const section of opened.catalog.sections) {
      if (verify) await verify(section, compact.bodies[indices.get(section.hash) ?? bodies.length]);
      else if (!indices.has(section.hash)) onVerifiedBlocks(section.hash, compact.bodies[bodies.length]);
      measure(section);
    }
    if (bodies.length !== compact.bodies.length) throw corrupt();
    await reader.check();
    prefixGroups = compact.groups;
  } else {
    await verifySections(root, source, graph, { ...options, onVerifiedBlocks }, false, measure, parallel);
  }
  const chapters = skeleton.project.chapters.map(({ blocks: _mirror, scenes: chapterScenes, ...chapter }) =>
    ({ ...chapter, scenes:chapterScenes.map(scene => {
      const blocks = [], references = [];
      for (const section of groups.get(scene.id)) {
        const index = indices.get(section.hash);
        references.push(index);
        blocks.push(...bodies[index]);
      }
      scenes.push(references);
      blockCounts.push(blocks.length);
      return { ...scene, blocks };
    }) }));
  const original = { ...skeleton, version:root.version };
  // checkedBody uses decodeJson, which requires an exact JSON byte round trip.
  options.captureEditorPack({ skeleton:original, scenePack:{ bodies, scenes, metrics, blockCounts },
    ...(layout && { containerized:true }), ...(prefixGroups && { prefixGroups }),
    ...(parallel && { encodedBodies:parallel.encodedBodies, bodyLengths:parallel.bodyLengths }) });
  return { ...original, project:{ ...skeleton.project, chapters } };
}

export async function verifyUnifiedStorage(directory, root, assemble, options) {
  const source = await sourceFor(directory, root, options);
  if (source.raw) {
    const { text } = await verifyRaw(root, source);
    return assemble ? text : undefined;
  }
  const graph = await openSections(root, source);
  const result = await verifySections(root, source, graph, options, assemble);
  return assemble ? result : undefined;
}

async function writeChunks(folder, text, options) {
  const bytes = Buffer.from(text);
  const parts = [];
  for (let offset = 0; offset < bytes.length; offset += PART_LIMIT) {
    options.signal?.throwIfAborted();
    const chunk = bytes.subarray(offset, offset + PART_LIMIT);
    const hash = sha384(chunk);
    await publishPart(folder, chunk, hash, opsFor(options));
    parts.push({ bytes:chunk.length, sha384:hash });
  }
  return parts;
}

async function writeIndex(folder, write, skeleton, sections, options, packed) {
  const pages = await writePages(write, sections);
  const shell = await writeChunks(folder, JSON.stringify(skeleton), options);
  const index = {version:packed ? 3 : 2, ...headerFor(skeleton), shell, pages};
  if (packed) {
    index.containers = packed.containers;
    index.binding = containerBinding(packed.identity, index);
  }
  return write(index);
}

// Keep references to blocks already owned by the parsed model. Choosing the
// layout after deduplication avoids writing loose bodies as a side effect.
export function collectBodies(bodies) {
  return blocks => {
    const bytes = Buffer.from(JSON.stringify(blocks));
    if (bytes.length > PART_LIMIT) throw limit();
    const hash = sha384(bytes);
    bodies.set(hash, blocks);
    return {bytes:bytes.length, sha384:hash};
  };
}

// Projection may be inapplicable to a valid older envelope. Never turn
// storage or cancellation failures into a second attempt in a different layout.
async function projectSections(write, envelope, options) {
  const skeleton = skeletonFor(envelope);
  if (!skeleton) return null;
  let project;
  try { project = projectView(skeleton); } catch { return null; }
  const sections = [];
  const settings = { ...options, preserveBlockOrder:true };
  for (const chapter of envelope.project.chapters) {
    for (const scene of chapter.scenes) {
      const first = sections.length;
      try {
        await appendSections(sections, write, scene.blocks, chapter.id, scene.id, settings);
      } catch (error) {
        options.signal?.throwIfAborted();
        if (isProjectCapacityError(error)) throw error;
        if (error instanceof StorageError && ['E_STORAGE_INVALID_INPUT','E_STORAGE_LIMIT'].includes(error.code)) return null;
        throw error;
      }
      for (let index = first; index < sections.length; index++) {
        sections[index].id = sha384(JSON.stringify([scene.id, index - first])).slice(0, 32);
      }
    }
  }
  checkLayout(skeleton, project, sections, envelope.version);
  return { skeleton, sections };
}

/** Stage immutable parts only. The caller publishes the returned physical revision. */
export async function prepareUnifiedStorage(directory, logicalText, options) {
  const logicalBytes = Buffer.byteLength(logicalText);
  checkProjectCapacity(logicalBytes, options.maxProjectBytes);
  options.admitBytes?.(logicalBytes);
  const envelope = parseEnvelope(logicalText);
  const header = headerFor(envelope);
  const folder = await moduleRoot(directory, opsFor(options), true);
  const write = createWriter(folder, options);
  const bodies = logicalBytes >= PART_LIMIT ? new Map() : null;
  const graph = JSON.stringify(envelope) === logicalText ?
    await projectSections(bodies ? collectBodies(bodies) : write, envelope, options) : null;
  const identity = { logicalBytes, logicalSha384:sha384(logicalText) };
  let index, packed;
  if (graph) {
    try {
      if (bodies?.size >= 32) {
        const containers = await writeContainers(write, graph.sections, section => bodies.get(section.hash), null, options);
        packed = {identity:{version:envelope.version, projectId:envelope.project.id, ...identity}, containers};
      } else if (bodies) {
        for (const body of bodies.values()) await write(body);
      }
      index = await writeIndex(folder, write, graph.skeleton, graph.sections, options, packed);
    }
    catch (error) {
      options.signal?.throwIfAborted();
      if (isProjectCapacityError(error) || !(error instanceof StorageError) || error.code !== 'E_STORAGE_LIMIT') throw error;
    }
  }
  if (!index) {
    packed = undefined;
    const raw = await writeChunks(folder, logicalText, options);
    index = await write({ version:2, ...header, raw });
  }
  const physicalText = physicalRoot(envelope.version, envelope.project.id, index, identity);
  return { physicalText, revision:projectRevision(physicalText), modular:true, logicalBytes, ...(packed && {containerized:true}) };
}

async function packedSuccessor(folder, skeleton, project, previous, sections, version, changes, options) {
  const groups = checkLayout(skeleton, project, sections, version);
  const reader = containerReader(folder, previous, options);
  const getBody = section => changes.get(section.hash) ?? reader.blocks(section);
  const load = section => {
    options.signal?.throwIfAborted();
    const body = changes.get(section.hash);
    if (!body) return reader.load(section);
    const bytes = Buffer.from(JSON.stringify(body));
    if (bytes.length !== section.bytes || sha384(bytes) !== section.hash) throw corrupt();
    return bytes;
  };
  const identity = await renderEnvelope(skeleton, groups, version, load);
  const write = createWriter(folder, options);
  const containers = await writeContainers(write, sections, getBody, previous, options);
  const packed = {identity:{version, projectId:project.id, ...identity}, containers};
  const index = await writeIndex(folder, write, skeleton, sections, options, packed);
  await reader.check();
  const physicalText = physicalRoot(version, project.id, index, identity);
  const opened = stateFor(JSON.parse(physicalText), project, sections, skeleton);
  attachContainers(opened.catalog, containers);
  return opened;
}

/**
 * Stage a successor from complete metadata and explicitly changed scenes.
 * The server owns the validated project, generation, lock and publication.
 * Missing bodies are allowed only for a named scene from this exact root.
 */
export async function stageContainerChanges(directory, physicalText, envelope, changedSceneIds, options = {}) {
  if (!isUnifiedProject(physicalText) || await readRoot(directory, options) !== physicalText) throw diskConflict();
  const root = JSON.parse(physicalText);
  const {version, project} = envelope;
  headerFor(envelope);
  if (version !== root.version + 1 || project.id !== root.projectId) throw diskConflict();
  if (!Array.isArray(changedSceneIds) && !(changedSceneIds instanceof Set)) throw invalid();
  const changed = new Set(changedSceneIds);
  if (Array.isArray(changedSceneIds) && changed.size !== changedSceneIds.length) throw invalid();
  const source = await sourceFor(directory, root, options);
  const base = await openSections(root, source);
  const previous = containerLayout(base.opened.catalog);
  if (!previous || project.schemaVersion !== CURRENT_PROJECT_SCHEMA_VERSION ||
      base.skeleton.project.schemaVersion !== CURRENT_PROJECT_SCHEMA_VERSION) throw unavailable();
  if (!Array.isArray(project.chapters) || project.chapters.some(chapter => Object.hasOwn(chapter, 'blocks') ||
      !Array.isArray(chapter.scenes) || !chapter.scenes.length || chapter.scenes.some(scene =>
        !Array.isArray(scene.blocks) || Boolean(scene.blocks.length) !== changed.has(scene.id)))) throw invalid();
  const chapters = project.chapters.map(chapter => ({...chapter,
    scenes:chapter.scenes.map(scene => ({...scene, blocks:[]}))}));
  const skeleton = {...envelope, version:0, project:{...project, chapters}};
  const view = projectView(skeleton);
  const sections = [], changes = new Map(), write = collectBodies(changes);
  for (const chapter of project.chapters) {
    for (const scene of chapter.scenes) {
      options.signal?.throwIfAborted();
      if (changed.delete(scene.id)) {
        const first = sections.length;
        await appendSections(sections, write, scene.blocks, chapter.id, scene.id, {...options, preserveBlockOrder:true});
        for (let index = first; index < sections.length; index++)
          sections[index].id = sha384(JSON.stringify([scene.id, index - first])).slice(0, 32);
      } else {
        const existing = base.groups.get(scene.id);
        if (!existing) throw diskConflict();
        for (const section of existing) sections.push({...section, chapterId:chapter.id});
      }
    }
  }
  if (changed.size) throw invalid();
  const result = await packedSuccessor(source.folder, skeleton, view, previous, sections, version, changes, options);
  checkProjectCapacity(result.catalog.logicalBytes, options.maxProjectBytes);
  options.admitBytes?.(result.catalog.logicalBytes);
  if (await readRoot(directory, options) !== physicalText) throw diskConflict();
  return {physicalText:result.physicalText, revision:result.revision, modular:true,
    logicalBytes:result.catalog.logicalBytes, containerized:true};
}

/** Reuse the verified skeleton from a fresh catalog read, never renderer input. */
export async function writeUnifiedSuccessor(directory, catalog, sections, version, options, changes = new Map()) {
  const skeleton = skeletons.get(catalog);
  if (!skeleton || !isDeepStrictEqual(catalog.project, projectView(skeleton))) throw diskConflict();
  const groups = checkLayout(skeleton, catalog.project, sections, version);
  const ops = opsFor(options);
  const folder = await moduleRoot(directory, ops, false);
  const previous = containerLayout(catalog);
  if (previous) return packedSuccessor(folder, skeleton, catalog.project, previous, sections, version, changes, options);
  const reader = bodyReader(folder, sections, options);
  const identity = await renderEnvelope(skeleton, groups, version, reader.load);
  await reader.check();
  const index = await writeIndex(folder, createWriter(folder, options), skeleton, sections, options);
  const physicalText = physicalRoot(version, catalog.projectId, index, identity);
  return stateFor(JSON.parse(physicalText), catalog.project, sections, skeleton);
}
