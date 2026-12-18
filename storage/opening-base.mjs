// An opening base is a self-contained recovery snapshot of an already verified
// full V2 graph. The old portable base remains the fallback for other writers.
import path from 'node:path';
import { promisify } from 'node:util';
import { availableParallelism } from 'node:os';
import { deflateRaw, inflateRawSync } from 'node:zlib';
import { StorageError } from './storage-error.mjs';
import { projectRevision, diskConflict } from './project-revision.mjs';
import { checkProjectPartStamps } from './project-modules.mjs';
import { checkProjectCapacity, decodeProjectText, throwIfProjectCapacityError } from './project-capacity.mjs';
import { readRoot, PART_LIMIT } from './paged-format.mjs';
import { renderEnvelope } from './unified-envelope.mjs';
import { validateProject } from '../project.mjs';

import { expandPrefixGroups } from '../public/scene-prefix.mjs';

const format = 'draftbound-recovery-v2-graph';
const invalid = () => new StorageError('E_STORAGE_CORRUPT', 'Invalid recovery graph.');
function requireGraph(ok) {
  if (!ok) throw invalid();
}

function checkHeader(root, skeleton, projectId, version, limit) {
  requireGraph(root?.format === 'draftbound-modular' && root.formatVersion === 2 && root.profile === 'full' &&
    root.projectId === projectId && root.version === version && /^[a-f0-9]{96}$/.test(root.logicalSha384) &&
    Number.isSafeInteger(root.logicalBytes) && root.logicalBytes > 0 &&
    skeleton?.version === version && skeleton.project?.id === projectId && Array.isArray(skeleton.project.chapters));
  checkProjectCapacity(root.logicalBytes, limit);
}

// Verify reference counts and the total size before allocating any expanded
// representation. On replay renderEnvelope additionally checks both the exact
// portable byte count and ordered digest, including any chapter mirrors.
function graphParts(root, skeleton, bodies, scenes) {
  requireGraph(Array.isArray(scenes) && Array.isArray(bodies) && bodies.length > 0);
  const bytes = bodies.map(blocks => {
    requireGraph(Array.isArray(blocks) && blocks.length > 0 && blocks.length <= 256);
    const value = Buffer.from(JSON.stringify(blocks));
    requireGraph(value.length <= PART_LIMIT);
    return value;
  });
  const groups = new Map(), used = new Set();
  let total = 0, index = 0;
  for (const chapter of skeleton.project.chapters) {
    requireGraph(Array.isArray(chapter?.scenes) && chapter.scenes.length > 0 &&
      (chapter.blocks === undefined || Array.isArray(chapter.blocks) && !chapter.blocks.length));
    for (const scene of chapter.scenes) {
      const row = scenes[index++];
      requireGraph(typeof scene?.id === 'string' && !groups.has(scene.id) && Array.isArray(row) && row.length > 0 &&
        Array.isArray(scene.blocks) && !scene.blocks.length);
      let count = 0;
      const descriptors = [];
      for (const key of row) {
        requireGraph(Number.isSafeInteger(key) && key >= 0 && key < bytes.length);
        count += bodies[key].length;
        total += bytes[key].length - 2;
        requireGraph(count <= 50_000 && total <= root.logicalBytes);
        descriptors.push({ key, bytes:bytes[key].length });
        used.add(key);
      }
      groups.set(scene.id, descriptors);
    }
  }
  requireGraph(index === scenes.length && used.size === bodies.length);
  return { groups, bytes };
}

const compress = promisify(deflateRaw);
// Compress disjoint slices on libuv's existing pool. Only keep compressed
// graphs when the reduction also pays for the base64 and object framing.
async function encodeSharedGraph(header, encoded, limit) {
  requireGraph(encoded instanceof Uint8Array && encoded.buffer instanceof SharedArrayBuffer &&
    encoded[0] === 91 && encoded.at(-1) === 93);
  const length = encoded.byteLength;
  checkProjectCapacity(length, limit);
  const direct = () => {
    const head = Buffer.from(JSON.stringify(header).slice(0, -1) + ',"bodies":');
    checkProjectCapacity(head.length + length + 1, limit);
    return Buffer.concat([head, encoded, Buffer.from('}')]);
  };
  const chunks = [];
  const width = Math.min(4, availableParallelism());
  let size = 0;
  for (let offset = 0; offset < length; offset += width * PART_LIMIT) {
    const tasks = [];
    for (let i = offset; i < Math.min(offset + width * PART_LIMIT, length); i += PART_LIMIT)
      tasks.push(compress(encoded.subarray(i, i + PART_LIMIT), { level:1 }));
    for (const result of await Promise.all(tasks)) {
      size += result.byteLength;
      if (size > length / 2) return direct();
      chunks.push(result.toString('base64'));
    }
  }
  return Buffer.from(JSON.stringify({ ...header, deflated:{ length, chunks } }));
}

function decodeBodies(document, limit) {
  if (!Object.hasOwn(document, 'deflated')) return document.bodies;
  const { length, chunks } = document.deflated;
  requireGraph(!Object.hasOwn(document, 'bodies') && Number.isSafeInteger(length) && length > 0 &&
    Array.isArray(chunks) && chunks.length === Math.ceil(length / PART_LIMIT));
  checkProjectCapacity(length, limit);
  const output = Buffer.allocUnsafe(length);
  for (const [index, chunk] of chunks.entries()) {
    const offset = index * PART_LIMIT;
    const expected = Math.min(PART_LIMIT, length - offset);
    requireGraph(typeof chunk === 'string' && chunk.length <= 2 * PART_LIMIT);
    const compressed = Buffer.from(chunk, 'base64');
    requireGraph(compressed.toString('base64') === chunk);
    let result;
    try { result = inflateRawSync(compressed, { info:true, maxOutputLength:expected }); }
    catch (error) {
      if (error?.code === 'ERR_BUFFER_TOO_LARGE') throw invalid();
      throw error;
    }
    requireGraph(result.buffer.length === expected && result.engine.bytesWritten === compressed.length);
    result.buffer.copy(output, offset);
  }
  return JSON.parse(decodeProjectText(output));
}

/** Internal worker call only. Never accept this object from a client.
 * Authority is the locked server revision and its verified, canonical graph. */
export async function encodeOpeningBase(opening, {projectFile, projectId, expectedVersion, expectedDigest, limit}) {
  const { physicalText, skeleton, scenePack, stamps } = opening;
  if (!expectedDigest || typeof physicalText !== 'string' || projectRevision(physicalText).digest !== expectedDigest ||
      !(stamps instanceof Map) || !stamps.size || path.basename(projectFile) !== 'project.json') throw diskConflict();
  const directory = path.dirname(projectFile);
  const root = JSON.parse(physicalText);
  checkHeader(root, skeleton, projectId, expectedVersion, limit);
  const { bodies, scenes } = scenePack;
  const recheck = async () => {
    await checkProjectPartStamps(stamps);
    if (await readRoot(directory) !== physicalText) throw diskConflict();
  };
  const header = { format, formatVersion:1, root, skeleton, scenes };
  let data;
  if (opening.prefixBytes) {
    requireGraph(!opening.encodedBodies && bodies === undefined && Array.isArray(scenes));
    [data] = await Promise.all([encodeSharedGraph({ ...header, formatVersion:2 }, opening.prefixBytes, limit), recheck()]);
  } else if (opening.encodedBodies) {
    requireGraph(bodies === undefined && Array.isArray(scenes));
    [data] = await Promise.all([encodeSharedGraph(header, opening.encodedBodies, limit), recheck()]);
  } else {
    const { groups, bytes } = graphParts(root, skeleton, bodies, scenes);
    data = Buffer.from(JSON.stringify({ ...header, bodies }));
    // Preserve portable recovery for ordinary books when a graph would be
    // larger than the original. Recreate it from the very same verified parts.
    if (data.length >= root.logicalBytes) {
      const text = await renderEnvelope(skeleton, groups, expectedVersion, part => bytes[part.key], root, true);
      data = Buffer.from(text);
    }
    await recheck();
  }
  checkProjectCapacity(data.length, limit);
  return { data, recheck };
}

// Internal receipt from the server's guarded rename, never request JSON.
// The successor was verified against its full portable digest immediately
// before publication. Refuse replacement of either the root or any part.
export async function checkCommittedGraph(file, {physicalText, stamps}, projectId, version, limit) {
  requireGraph(typeof physicalText === 'string' && stamps instanceof Map && stamps.size &&
    typeof file === 'string' && path.basename(file) === 'project.json');
  const root = JSON.parse(physicalText);
  requireGraph(root.format === 'draftbound-modular' && root.formatVersion === 2 && root.profile === 'full' &&
    root.projectId === projectId && root.version === version);
  checkProjectCapacity(root.logicalBytes, limit);
  await checkProjectPartStamps(stamps);
  if (await readRoot(path.dirname(file)) !== physicalText) throw diskConflict();
}

export async function decodeOpeningBase(document, projectId, version, limit) {
  if (document?.format !== format) return document;
  try {
    requireGraph(document.formatVersion === 1 || document.formatVersion === 2);
    const {root, skeleton, scenes} = document;
    checkHeader(root, skeleton, projectId, version, limit);
    const values = decodeBodies(document, limit);
    const bodies = document.formatVersion === 2 ? expandPrefixGroups(values, root.logicalBytes) : values;
    const {groups, bytes} = graphParts(root, skeleton, bodies, scenes);
    const text = await renderEnvelope(skeleton, groups, version, part => bytes[part.key], root, true);
    const envelope = JSON.parse(text);
    validateProject(envelope.project);
    return envelope;
  } catch (error) {
    throwIfProjectCapacityError(error);
    throw invalid();
  }
}
