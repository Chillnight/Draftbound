import { estimateCopyBytes } from './editor-memory.mjs';

// Copy mutable block metadata while sharing immutable manuscript strings.
// A structured clone serializes a second copy of every run in the book.
export function copyBlockValue(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyBlockValue);
  const result = { ...value };
  for (const key of Object.keys(result)) {
    if (typeof result[key] === 'object') result[key] = copyBlockValue(result[key]);
  }
  return result;
}

function requirePack(condition) {
  if (!condition) throw new Error('Invalid project scene pack.');
}

// Private, negotiated response. The verified dictionary never has to be
// assembled as one long renderer string or cloned back from a worker.
// Larger individual values stay on the ordinary persistence worker.
export const sceneFrameBytes = 1024 * 1024;
export const prefixStreamType = 'application/vnd.draftbound.scene-prefix-v1';
export const sceneStreamType = 'application/vnd.draftbound.scenes-v1';

export async function readSceneStream(response, allowance, current) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true });
  let chunk, cursor = 0;
  async function fill() {
    while (!chunk || cursor === chunk.length) {
      const result = await reader.read();
      requirePack(!result.done);
      chunk = result.value;
      cursor = 0;
    }
  }
  async function take(size) {
    await fill();
    if (chunk.length - cursor >= size) {
      cursor += size;
      return chunk.subarray(cursor - size, cursor);
    }
    const value = new Uint8Array(size);
    for (let offset = 0; offset < size;) {
      await fill();
      const count = Math.min(size - offset, chunk.length - cursor);
      value.set(chunk.subarray(cursor, cursor + count), offset);
      offset += count;
      cursor += count;
    }
    return value;
  }
  try {
    const header = Number(response.headers.get('X-Draftbound-Metadata-Bytes'));
    const total = Number(response.headers.get('Content-Length'));
    requirePack(Number.isSafeInteger(header) && header > 0 && header <= sceneFrameBytes &&
      Number.isSafeInteger(total) && total > header && total <= allowance);
    const data = JSON.parse(decoder.decode(await take(header)));
    const pack = data.scenePack;
    const sizes = pack?.bodyLengths;
    requirePack(data.projectView === 'scenes-pack-v1' && Number.isSafeInteger(data.projectBytes) && data.projectBytes > 0 &&
      Array.isArray(sizes) && sizes.length > 0 && sizes.length <= 100_000 && !Object.hasOwn(pack, 'bodies') &&
      Array.isArray(pack.metrics) && pack.metrics.length === sizes.length);
    let bytes = 1;
    for (const size of sizes) {
      requirePack(Number.isSafeInteger(size) && size > 0 && size <= sceneFrameBytes);
      bytes += size + 1;
    }
    requirePack(header + bytes === total && bytes <= data.projectBytes + 3 * sizes.length + 2);
    pack.bodies = [];
    let deadline = performance.now() + 6;
    for (const size of sizes) {
      await fill();
      requirePack(chunk[cursor++] === (pack.bodies.length ? 44 : 91));
      const body = JSON.parse(decoder.decode(await take(size)));
      requirePack(Array.isArray(body) && body.length > 0 && body.length <= 256);
      pack.bodies.push(body);
      if (performance.now() > deadline) {
        if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
        else await new Promise(resolve => setTimeout(resolve, 0));
        if (current && !current()) throw new Error('Project changed during transfer.');
        deadline = performance.now() + 6;
      }
    }
    await fill();
    requirePack(chunk[cursor++] === 93 && cursor === chunk.length && (await reader.read()).done);
    // Verified metrics are mandatory on this path. No full text counting here.
    return prepareScenePack(data);
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}

function measureBody(blocks, verified, countWords) {
  requirePack(Array.isArray(blocks) && blocks.length > 0 && blocks.length <= 256);
  let length = 0, words = 0;
  for (const block of blocks) {
    requirePack(Array.isArray(block?.runs));
    for (const run of block.runs) {
      requirePack(typeof run?.text === 'string');
      length += run.text.length;
    }
    if (!verified) {
      const text = block.runs.length === 1 ? block.runs[0].text : block.runs.map(run => run.text).join('');
      words += countWords(text);
    }
  }
  if (verified) {
    requirePack(verified.length === length && Number.isSafeInteger(verified.words) &&
      verified.words >= 0 && verified.words <= length);
    words = verified.words;
  }
  return { length, words };
}

// The backend must admit this cost before switching writers. Reuse the same
// calculation on the renderer side against the latest operation allowance.
export function measureSceneCopies({ bodies, scenes }) {
  const uses = new Array(bodies.length).fill(0);
  for (const row of scenes) for (const index of row) uses[index]++;
  let copyBytes = 0;
  for (const [index, count] of uses.entries()) {
    requirePack(count > 0);
    if (count > 1) copyBytes += (count - 1) * estimateCopyBytes(bodies[index]);
  }
  requirePack(Number.isSafeInteger(copyBytes));
  return { uses, copyBytes };
}

/**
 * Validate the complete scenes-pack-v1 envelope before publication.
 * Each scene row references whole paragraph arrays, in manuscript order.
 * Verified body lengths exclude paragraph separators. Scene lengths include them.
 * The same checks apply to staged and ordinary responses.
 */
export function prepareScenePack(data, countWords) {
  const { project, projectBytes, scenePack } = data;
  const { bodies, scenes, blockCounts, metrics } = scenePack ?? {};
  requirePack(data.projectView === 'scenes-pack-v1' && Number.isSafeInteger(projectBytes) && projectBytes > 0 &&
    Array.isArray(project?.chapters) && Array.isArray(bodies) && bodies.length > 0 &&
    Array.isArray(scenes) && Array.isArray(blockCounts) && scenes.length === blockCounts.length &&
    (metrics === undefined || (Array.isArray(metrics) && metrics.length === bodies.length)));
  const measurements = bodies.map((blocks, index) => {
    if (metrics) requirePack(metrics[index] && typeof metrics[index] === 'object');
    return measureBody(blocks, metrics?.[index], countWords);
  });
  const sceneMetrics = [];
  let remaining = projectBytes;
  for (const chapter of project.chapters) {
    requirePack(Array.isArray(chapter?.scenes) && chapter.scenes.length > 0 && chapter.blocks === undefined);
    for (const scene of chapter.scenes) {
      const row = sceneMetrics.length, refs = scenes[row];
      requirePack(Array.isArray(scene?.blocks) && scene.blocks.length === 0 && Array.isArray(refs) && refs.length > 0);
      let length = 0, words = 0, blocks = 0;
      for (const index of refs) {
        requirePack(Number.isSafeInteger(index) && index >= 0 && index < bodies.length);
        const body = measurements[index];
        blocks += bodies[index].length;
        length += body.length;
        words += body.words;
        // Even empty paragraphs need representation in the verified logical project.
        remaining -= body.length + bodies[index].length;
        requirePack(remaining >= 0);
      }
      requirePack(blocks === blockCounts[row] && blocks <= 50_000);
      sceneMetrics.push({ length: length + 2 * (blocks - 1), words });
    }
  }
  requirePack(sceneMetrics.length === scenes.length);
  data.sceneMetrics = sceneMetrics;
  data.scenePack = { bodies, scenes, ...measureSceneCopies(scenePack) };
  return data;
}

/**
 * Consume the worker result before publishing the project. Give each occurrence
 * its own mutable graph. The last occurrence takes ownership of the original.
 */
export function unpackSceneBodies(data, allowance) {
  const { bodies, scenes, uses, copyBytes } = data.scenePack;
  if (!(copyBytes <= allowance)) throw new RangeError('Insufficient memory to expand the project.');
  let row = 0;
  for (const chapter of data.project.chapters) {
    for (const scene of chapter.scenes) {
      for (const index of scenes[row++]) {
        const copy = --uses[index] > 0;
        for (const block of bodies[index]) scene.blocks.push(copy ? copyBlockValue(block) : block);
      }
    }
  }
  delete data.scenePack;
}
