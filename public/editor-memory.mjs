const MiB = 1024 ** 2;
const bytes = value => Number.isSafeInteger(value) && value >= 0;
const constrained = Object.freeze({ pressure: 'critical', cacheBytes: 0, operationBytes: 0, idleBytes: 0 });
const browser = Object.freeze({ pressure: 'normal', cacheBytes: Infinity, operationBytes: Infinity, idleBytes: Infinity });

/** Leave half the headroom for active edits and persistence. Budget idle work per lane. */
export function editorPolicy(sample) {
  if (!sample || !['normal', 'elevated', 'critical'].includes(sample.pressure) ||
      ![sample.budgetBytes, sample.usedBytes, sample.availableBytes, sample.cacheBytes].every(bytes) ||
      !sample.budgetBytes || sample.usedBytes >= sample.budgetBytes) return constrained;
  const available = Math.min(sample.availableBytes, sample.budgetBytes - sample.usedBytes);
  if (!available) return constrained;
  const critical = sample.pressure === 'critical';
  return {
    pressure: sample.pressure,
    cacheBytes: critical ? 0 : Math.min(sample.cacheBytes, Math.floor(available / 4)),
    operationBytes: Math.floor(available / 2),
    idleBytes: sample.pressure === 'normal' ? Math.floor(available / 8) : 0,
  };
}

/** Subscribe first so a delayed initial IPC reply cannot overwrite a newer sample. */
export function createEditorMemory(desktop, onSample) {
  let policy = desktop ? constrained : browser;
  const listeners = new Set();
  function publish(sample) {
    const next = editorPolicy(sample);
    onSample?.(sample, next.pressure);
    if (Object.keys(next).every(key => next[key] === policy[key])) return;
    const previous = policy;
    policy = next;
    for (const listener of listeners) listener(next, previous);
  }
  function connect() {
    if (!desktop) return () => {};
    let active = true, pushed = false, unsubscribe;
    try {
      unsubscribe = desktop.memory.subscribe(sample => {
        pushed = true;
        if (active) publish(sample);
      });
      Promise.resolve(desktop.memory.current()).then(sample => {
        if (active && !pushed) publish(sample);
      }, () => { if (active && !pushed) publish(); });
    } catch { if (!pushed) publish(); }
    return () => { active = false; unsubscribe?.(); };
  }
  return {
    connect,
    current: () => policy,
    subscribe(listener) {
      listeners.add(listener);
      listener(policy);
      return () => listeners.delete(listener);
    },
  };
}

/** A weak memo never pins old block arrays or versions. Charges may overcount collected entries. */
export function createDerivedMemo() {
  let entries = new WeakMap(), retained = 0, limit = Infinity;
  function clear() { entries = new WeakMap(); retained = 0; }
  return {
    get: key => entries.get(key),
    set(key, value, cost) {
      if (cost > limit) return;
      if (retained + cost > limit) clear();
      entries.set(key, value);
      retained += cost;
    },
    setLimit(maximum) {
      limit = maximum;
      if (retained > limit) clear();
    },
    clear,
    get estimatedBytes() { return retained; },
  };
}

/** Block arrays are immutable snapshots shared by the model, history and comment rebasing. */
export function createSceneMetrics(countWords) {
  const counts = new WeakMap(), joined = createDerivedMemo();
  const plain = block => block.runs.length === 1 ? block.runs[0].text : block.runs.map(run => run.text).join('');
  function metrics(part) {
    const blocks = part?.blocks;
    if (!blocks) return { words: 0, length: 0 };
    let result = counts.get(blocks);
    if (!result) {
      const texts = blocks.map(plain);
      result = { words: countWords(texts), length: texts.reduce((sum, text) => sum + text.length, Math.max(0, texts.length - 1) * 2) };
      counts.set(blocks, result);
    }
    return result;
  }
  function textForBlocks(blocks) {
    if (!blocks) return undefined;
    const cached = joined.get(blocks);
    if (cached !== undefined) return cached;
    const text = blocks.length === 1 ? plain(blocks[0]) : blocks.map(plain).join('\n\n');
    joined.set(blocks, text, 96 + 2 * text.length);
    return text;
  }
  function seed(project, measured) {
    if (!Array.isArray(measured)) return;
    let index = 0;
    for (const chapter of project.chapters) {
      for (const scene of chapter.scenes) {
        const value = measured[index++];
        if (bytes(value?.length) && bytes(value?.words)) counts.set(scene.blocks, value);
      }
    }
  }
  return { metrics, textForBlocks, joined, seed };
}

/** JSON text, parse graph and a clone for the worker. Check before reading a user-selected file. */
export function importFits(length, allowance) {
  return bytes(length) && length > 0 && length * 8 <= allowance;
}

/** A temporary narrower DOM must not overwrite the user's saved view. */
export function createWritingViews() {
  const overrides = new WeakMap();
  return {
    prepare(project, chapter, available) {
      // The book controller bounds the live DOM while keeping the requested mode.
      if (project.writingMode === 'book') {
        overrides.delete(project);
        return false;
      }
      const current = overrides.get(project);
      const preference = current && current.mounted === project.writingMode ? current.requested : project.writingMode;
      const mode = writingView(project, chapter, project.writingMode, available);
      if (mode === preference) overrides.delete(project);
      else overrides.set(project, { requested: preference, mounted: mode });
      if (mode === project.writingMode) return false;
      project.writingMode = mode;
      return true;
    },
    select(project, mode) {
      overrides.delete(project);
      project.writingMode = mode;
    },
    durable(project) {
      const current = overrides.get(project);
      return current && current.mounted === project.writingMode ? { ...project, writingMode: current.requested } : project;
    },
  };
}

/** Estimate copies from live JSON-shaped values without serializing them or duplicating a graph.
 * Count repeated projections conservatively. Stop early when the limit is already exceeded.
 */
export function estimateCopyBytes(value, limit = Infinity, depth = 0) {
  if (typeof value === 'string') return 24 + value.length * 2;
  if (!value || typeof value !== 'object') return 8;
  if (depth > 64) return Infinity;
  let total = 64;
  if (Array.isArray(value)) {
    total += value.length * 8;
    for (const item of value) {
      if (total > limit) break;
      total += estimateCopyBytes(item, limit - total, depth + 1);
    }
  } else {
    for (const key in value) {
      if (total > limit) break;
      if (Object.hasOwn(value, key)) total += 16 + estimateCopyBytes(value[key], limit - total, depth + 1);
    }
  }
  return total;
}

export function projectCopyCost(project, storedBytes = 0, allowance = Infinity) {
  if (allowance === Infinity) return 0;
  // Structured clone plus worker output. Count live edits even when the last save was small.
  return Math.max(bytes(storedBytes) ? storedBytes * 4 : 0, 2 * estimateCopyBytes(project, allowance / 2));
}

/** Chromium can expand short markup into many nodes. Include paragraph costs for plain text too. */
export function pasteFits(text, html, allowance) {
  if (allowance === Infinity) return true;
  let required = 4096 + text.length * 12 + html.length * 12;
  for (let index = 0; index < html.length && required <= allowance; index++)
    if (html.charCodeAt(index) === 60) required += 1536;
  for (let index = 0; index < text.length && required <= allowance; index++)
    if (text.charCodeAt(index) === 10) required += 2048;
  return required <= allowance;
}

// Keep only references to immutable strings from an escape-free transport.
// Replaced blocks, extra runs and changed text automatically take the full scan.
const unbrokenBlocks = new WeakMap();
export function seedUnbrokenBlocks(bodies) {
  for (const body of bodies) for (const block of body) {
    if (block.runs?.length === 1) unbrokenBlocks.set(block, block.runs[0].text);
  }
}

export function sceneLayoutEstimate(scene, unbroken = false) {
  let required = 2048, height = 0;
  for (const block of scene.blocks) {
    required += 2048;
    if (block.image) required += 4 * block.image.widthPx * block.image.heightPx + 2 * block.image.src.length;
    let characters = 0;
    for (const run of block.runs || []) {
      const text = run.text;
      characters += text.length;
      required += 1024 + text.length * 6;
      // A verified JSON dictionary without an escape cannot contain line
      // feeds or form feeds. Avoid flattening shared paragraph strings.
      if (unbroken === true || unbrokenBlocks.get(block) === text) continue;
      // Pre-wrapped newlines create layout fragments. A form feed also creates
      // a protected anchor, text nodes, attributes and a native column break.
      for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) {
        required += 384;
        height += 28;
      }
      for (let at = text.indexOf('\f'); at >= 0; at = text.indexOf('\f', at + 1)) {
        required += 3072;
        height += 1152;
      }
    }
    // Formatting splits a line across runs without resetting its width.
    height += (block.image?.heightPx || 36) + Math.floor(characters / 70) * 28;
  }
  return { required, height:Math.max(28, height) };
}

export function chapterLayoutCost(chapter) {
  let required = 64 * 1024;
  for (const scene of chapter.scenes || []) required += sceneLayoutEstimate(scene).required;
  return required;
}

// Keep margin for wrapping, fonts and zoom within one Blink scrolling surface.
// The estimate describes the DOM we mount, never the number of bytes in a project.
const scrollingHeight = 2 ** 24;
function layoutFits(chapters, available, unbroken) {
  let height = 0;
  for (const chapter of chapters) {
    available -= 64 * 1024;
    if (available < 0) return false;
    height += 96;
    for (const scene of chapter.scenes) {
      const estimate = sceneLayoutEstimate(scene, unbroken);
      height += 28 + estimate.height;
      available -= estimate.required;
      if (height >= scrollingHeight || available < 0) return false;
    }
  }
  return height < scrollingHeight;
}

/** Before writer handoff, route only an indivisible, unsafe scene to sectional editing. */
export function needsSectionEditing(project, availableBytes = Infinity, unbroken = false) {
  return project.chapters.some(chapter => {
    // A portable backup can contain only the flat, single-chapter representation.
    const scenes = chapter.scenes?.length ? chapter.scenes : [chapter];
    return scenes.some(scene => !layoutFits([{ scenes: [scene] }], availableBytes, unbroken));
  });
}

/** Largest unwindowed layout. A larger book uses a continuous scene window. */
export function writingView(project, chapter, mode, availableBytes) {
  if (mode === 'scenes' || !chapter) return mode;
  if (mode === 'book' && layoutFits(project.chapters, availableBytes)) return mode;
  return layoutFits([chapter], availableBytes) ? 'chapter' : 'scenes';
}

/** Keep all four memo ceilings within the common renderer share. */
export function cacheLimits(policy) {
  const portion = Math.floor(policy.cacheBytes / 4);
  return { words: Math.min(16 * MiB, portion), joined: portion, history: portion, estimates: portion };
}
