// The only elided fields are scene bodies and their byte-identical chapter
// projections. JSON keys, field order and opaque values stay in the skeleton.
import { constants } from 'node:buffer';
import { decodeProjectText, projectCapacityError } from './project-capacity.mjs';
import { createHash } from 'node:crypto';
import { isExternalizedProjectSchema, validateProject } from '../project.mjs';
import { projectForStorage } from '../public/project-format.mjs';
import { objectParts } from './project-modules.mjs';
import { checkCatalog, corrupt, limit, stripViews } from './paged-format.mjs';

const blankSeparator = ',{"runs":[{"text":""}]},';
const isEmpty = value => Array.isArray(value) && !value.length;
export { decodeProjectText as decodeEnvelope };

export function headerFor(envelope) {
  const { project } = envelope ?? {};
  if (!project || typeof project.id !== 'string' || !/^[\w-]{1,100}$/.test(project.id) ||
      typeof project.title !== 'string' || project.title.length > 500 ||
      !Number.isSafeInteger(envelope.version) || envelope.version < 0 ||
      Object.hasOwn(envelope, 'format') || Object.hasOwn(envelope, 'formatVersion')) throw corrupt();
  const seriesId = project.series?.id ?? null;
  if (seriesId !== null && (typeof seriesId !== 'string' || seriesId.length > 100)) throw corrupt();
  return { title:project.title, seriesId };
}

// A stored zero pins the location of the version key. Only the root assigns
// its value, so a sectional edit never rewrites unrelated large metadata.
export function skeletonFor(envelope) {
  const { project } = envelope;
  if (!isExternalizedProjectSchema(project.schemaVersion) || !project.chapters?.length ||
      !Array.isArray(project.chapters) || project.chapters.some(chapter =>
        !Array.isArray(chapter?.scenes) || !chapter.scenes.length ||
        chapter.scenes.some(scene => !Array.isArray(scene?.blocks) || !scene.blocks.length))) return null;
  if (projectForStorage(project).chapters.some(chapter => Object.hasOwn(chapter, 'blocks'))) return null;
  const chapters = project.chapters.map(chapter => ({
    ...chapter, ...(Object.hasOwn(chapter,'blocks') ? { blocks:[] } : {}),
    scenes:chapter.scenes.map(scene => ({ ...scene, blocks:[] })),
  }));
  return { ...envelope, version:0, project:{ ...project, chapters } };
}

export function projectView(skeleton) {
  try {
    const { project, version } = skeleton;
    if (version !== 0 || !isExternalizedProjectSchema(project.schemaVersion) || !project.chapters.length) throw corrupt();
    const validated = stripViews(validateProject(project));
    for (const [position, chapter] of project.chapters.entries()) {
      if (Object.hasOwn(chapter, 'blocks') && !isEmpty(chapter.blocks)) throw corrupt();
      for (const [index, scene] of chapter.scenes.entries()) {
        if (scene.id !== validated.chapters[position].scenes[index].id || !isEmpty(scene.blocks)) throw corrupt();
      }
    }
    return validated;
  } catch { throw corrupt(); }
}

/** Validate descriptor order and the full model limits before publication. */
export function checkLayout(skeleton, project, sections, version) {
  checkCatalog(project, sections, version);
  const groups = new Map();
  let current = 0;
  for (const chapter of skeleton.project.chapters) {
    let count = chapter.scenes.length - 1;
    for (const scene of chapter.scenes) {
      const first = current;
      let sceneCount = 0;
      while (current < sections.length && sections[current].sceneId === scene.id) {
        sceneCount += sections[current++].blockCount;
      }
      if (first === current) throw corrupt();
      if (sceneCount > 50_000) throw limit();
      count += sceneCount;
      groups.set(scene.id, sections.slice(first, current));
    }
    if (chapter.blocks && count > 50_000) throw limit();
  }
  if (current !== sections.length) throw corrupt();
  return groups;
}

function* array(items, render) {
  yield [null, '['];
  for (const [index, item] of items.entries()) {
    if (index) yield [null, ','];
    yield* render(item);
  }
  yield [null, ']'];
}

function* body(scenes, groups) {
  yield [null, '['];
  for (const [index, scene] of scenes.entries()) {
    if (index) yield [null, blankSeparator];
    for (const [position, section] of groups.get(scene.id).entries()) {
      if (position) yield [null, ','];
      yield [section, null];
    }
  }
  yield [null, ']'];
}

function envelopeParts(skeleton, version, groups) {
  const sceneParts = scene => objectParts(scene, null, key => key === 'blocks' && body([scene], groups));
  const chapterParts = chapter => objectParts(chapter, null, (key, value) => {
    if (key === 'scenes') return array(value, sceneParts);
    if (key === 'blocks') return body(chapter.scenes, groups);
  });
  return objectParts({ ...skeleton, version }, null, (key, project) => key === 'project' &&
    objectParts(project, null, (name, value) => name === 'chapters' && array(value, chapterParts)));
}

export function checkEnvelopeSize(skeleton, groups, version, expected) {
  let declared = 0;
  for (const [section, literal] of envelopeParts(skeleton, version, groups)) {
    declared += section ? section.bytes - 2 : Buffer.byteLength(literal);
    if (!Number.isSafeInteger(declared) || declared > expected.logicalBytes) throw corrupt();
  }
  if (declared !== expected.logicalBytes) throw corrupt();
}

/** A digest walk retains one body at a time. Only portable reads request a buffer. */
export async function renderEnvelope(skeleton, groups, version, load, expected, assemble = false, editor = false) {
  const digest = createHash('sha384');
  // Derive the exact size from the verified skeleton and page descriptors
  // before trusting a portable allocation requested by the root.
  if (assemble) checkEnvelopeSize(skeleton, groups, version, expected);
  const output = assemble ? Buffer.allocUnsafe(expected.logicalBytes) : null;
  let length = 0;
  const countUnits = editor && expected.logicalBytes > constants.MAX_STRING_LENGTH;
  let units = 0;
  for (const [section, literal] of envelopeParts(skeleton, version, groups)) {
    const bytes = section ? (await load(section)).subarray(1, -1) : Buffer.from(literal);
    if (expected && length + bytes.length > expected.logicalBytes) throw corrupt();
    // The full editor also needs a portable baseline. Check the actual UTF-16
    // length before a writer switch, without limiting a digest-only walk.
    if (countUnits) units += section ? decodeProjectText(bytes).length : literal.length;
    digest.update(bytes);
    if (output) bytes.copy(output, length);
    length += bytes.length;
  }
  const logicalSha384 = digest.digest('hex');
  if (expected && (length !== expected.logicalBytes || logicalSha384 !== expected.logicalSha384)) throw corrupt();
  if (units > constants.MAX_STRING_LENGTH) throw projectCapacityError();
  return output ? decodeProjectText(output) : { logicalBytes:length, logicalSha384 };
}
