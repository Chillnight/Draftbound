import { SCRAP_STATUS_SCHEMA } from './scraps-model.mjs';

export const CURRENT_PROJECT_SCHEMA_VERSION = SCRAP_STATUS_SCHEMA;

const MiB = 1024 * 1024;
export const LEGACY_PROJECT_BYTES = 20 * MiB;
// This threshold selects the single-file compatibility format. The modular
// project's total length is independent of any one operation's RAM allowance.
export const SINGLE_FILE_PROJECT_BYTES = 48 * MiB;
export const BOARD_JOURNAL_VERSION = 'draftbound-board-set-v1';
export const BOARD_JOURNAL_THRESHOLD = MiB;

// Only omit a view that can be reconstructed byte for byte. In particular a
// single-scene legacy client may have edited just the chapter projection.
function matchesSceneBlocks(chapter) {
  const { blocks, scenes } = chapter;
  if (!Array.isArray(blocks) || !Array.isArray(scenes) || !scenes.length) return false;
  let index = 0;
  for (const scene of scenes) {
    if (!Array.isArray(scene?.blocks) || !scene.blocks.length) return false;
    if (index && JSON.stringify(blocks[index++]) !== '{"runs":[{"text":""}]}') return false;
    for (const block of scene.blocks) {
      const mirror = blocks[index++];
      if (mirror !== block && JSON.stringify(mirror) !== JSON.stringify(block)) return false;
    }
  }
  return index === blocks.length;
}

/** Project schema 3+ can derive active chapter blocks from scenes on validation.
 * The editor, trash and older embedded snapshot records keep both views.
 */
export function projectForStorage(project) {
  if (!(project?.schemaVersion >= 3) || !Array.isArray(project.chapters)) return project;
  const chapters = project.chapters.map(chapter => {
    if (!chapter || !Array.isArray(chapter.blocks) || !matchesSceneBlocks(chapter)) return chapter;
    const { blocks, ...stored } = chapter;
    return stored;
  });
  return { ...project, chapters };
}

// A lower bound avoids allocating the entire duplicate JSON string for long
// manuscripts. Escaping and UTF-8 can only increase the byte count.
export function hasLargeManuscript(project) {
  let length = 0;
  for (const chapter of project.chapters) {
    if (!Array.isArray(chapter?.blocks)) continue;
    for (const block of chapter.blocks) {
      if (!Array.isArray(block?.runs)) continue;
      for (const run of block.runs) {
        if (typeof run?.text === 'string') length += run.text.length;
        if (length > LEGACY_PROJECT_BYTES / 2) return true;
      }
    }
  }
  return false;
}

/** Preserve the old representation for small projects. Report the capacity
 * transition even when removing derived text makes a large file fit again. */
export function prepareProjectPayload(value) {
  const project = value?.project;
  if (!(project?.schemaVersion >= 3) || !Array.isArray(project.chapters))
    return { text: JSON.stringify(value), extended: false };
  if (!hasLargeManuscript(project)) {
    const text = JSON.stringify(value);
    if (text.length <= LEGACY_PROJECT_BYTES / 3 ||
        (text.length <= LEGACY_PROJECT_BYTES && new TextEncoder().encode(text).length <= LEGACY_PROJECT_BYTES))
      return { text, extended: false };
  }
  return { text: JSON.stringify({ ...value, project: projectForStorage(project) }), extended: true };
}

export function serializeProjectPayload(value) {
  return prepareProjectPayload(value).text;
}

export function projectPayloadBytes(value) {
  const text = serializeProjectPayload(value);
  const encoder = new TextEncoder();
  const windowSize = 64 * 1024;
  if (text.length <= windowSize) return encoder.encode(text).byteLength;
  // Measure only. Keep the extra allocation independent of the book length.
  const buffer = new Uint8Array(windowSize * 3);
  let length = 0;
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + windowSize, text.length);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    length += encoder.encodeInto(text.slice(start, end), buffer).written;
    start = end;
  }
  return length;
}
