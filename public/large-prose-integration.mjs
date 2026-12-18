// Connects the large-prose layout controller to the candidate app's render, settings, font, input and
// project-close paths. Estimates are logical CSS px derived from the canonical block model; this module
// performs no layout reads of any kind.
import { createLargeProseLayout, largeProseLayoutConstants } from './large-prose-layout.mjs';
import { readBlocks } from './editor-dom.mjs';
import { fonts } from './font-catalog.mjs';
import { isParagraphLineHeight } from './format-tools.mjs';

const ALLOWED_INLINE = new Set(['EM', 'STRONG', 'U', 'S', 'SUP', 'SUB', 'SPAN', 'BR']);
const RUN_FLAGS = ['bold', 'italic', 'underline', 'strike'];
const RUN_KEYS = new Set(['text', ...RUN_FLAGS, 'script', 'fontFamily', 'fontSize']);
const BLOCK_KEYS = new Set(['runs', 'align', 'indent', 'lineHeight', 'ruleBelow']);
const RESYNC_VERIFY_BATCH_SIZE = 256;
const RESYNC_REASONS = new Set([
  'direct-child-structure-changed',
  'nested-block-structure-changed',
  'context-update-interrupted-by-edit',
  'invalid-estimate-update',
  'root-style-context-changed',
]);

function attributeNames(node) {
  if (typeof node?.getAttributeNames === 'function') return node.getAttributeNames().map((name) => name.toLowerCase());
  if (node?.attributes instanceof Map) return [...node.attributes.keys()].map((name) => String(name).toLowerCase());
  if (Number.isInteger(node?.attributes?.length)) {
    return Array.from(node.attributes, (attribute) => String(attribute.name || '').toLowerCase());
  }
  return undefined;
}

function styleDeclarations(node) {
  const style = node?.style;
  if (!style) return undefined;
  if (Number.isInteger(style.length) && typeof style.item === 'function') {
    return Array.from({ length: style.length }, (_, index) => {
      const name = style.item(index);
      return [name, style.getPropertyValue(name), style.getPropertyPriority(name)];
    });
  }
  if (style.values instanceof Map) {
    return [...style.values].map(([name, value]) => [name, value, style.priorities?.get(name) || '']);
  }
  return attributeNames(node)?.includes('style') ? undefined : [];
}

function parseFontSizePt(value) {
  const match = String(value || '')
    .trim()
    .match(/^(\d+(?:\.\d+)?)(pt|px)$/i);
  if (!match) return undefined;
  const valuePt = Number(match[1]) * (match[2].toLowerCase() === 'px' ? 0.75 : 1);
  return Number.isFinite(valuePt) && valuePt >= 6 && valuePt <= 72 ? Math.round(valuePt * 100) / 100 : undefined;
}

function paragraphIndentMm(value) {
  const match = String(value || '')
    .trim()
    .match(/^((?:\d+\.?\d*|\.\d+))mm$/i);
  if (!match) return undefined;
  const mm = Number(match[1]);
  return Number.isFinite(mm) && mm > 0 && mm <= 50 ? mm : undefined;
}

function safeInlineElement(element) {
  const tag = String(element?.tagName || '').toUpperCase();
  if (!ALLOWED_INLINE.has(tag)) return false;
  const names = attributeNames(element);
  if (!names) return false;
  if (tag !== 'SPAN') return names.length === 0 && (tag !== 'BR' || !element.childNodes?.length);
  if (names.length !== 1 || names[0] !== 'style') return false;
  const declarations = styleDeclarations(element);
  if (!declarations || declarations.length === 0) return false;
  let recognized = 0;
  for (const [rawName, rawValue, priority] of declarations) {
    const name = String(rawName).toLowerCase(),
      value = String(rawValue || '').trim();
    if (priority) return false;
    if (name === 'font-family') {
      const family = value
        .split(',')[0]
        .trim()
        .replace(/^(["'])(.*)\1$/, '$2');
      if (!fonts.includes(family)) return false;
    } else if (name === 'font-size') {
      if (parseFontSizePt(value) === undefined) return false;
    } else return false;
    recognized++;
  }
  return recognized > 0;
}

function isParagraphSafe(block, index, node) {
  if (String(node?.tagName || '').toUpperCase() !== 'P') return false;
  const names = attributeNames(node);
  if (!names) return false;
  const marker = largeProseLayoutConstants.blockAttribute;
  const sizeProperty = largeProseLayoutConstants.sizeProperty;
  const hasMarker = node.hasAttribute?.(marker) === true;
  if (names.some((name) => name !== 'style' && name !== 'data-draftbound-rule-below' && !(hasMarker && name === marker))) return false;
  if (node.hasAttribute?.('data-draftbound-rule-below') && node.getAttribute('data-draftbound-rule-below') !== 'true') return false;
  if (hasMarker && node.getAttribute?.(marker) !== '') return false;

  const declarations = styleDeclarations(node);
  if (!declarations) return false;
  for (const [rawName, rawValue, priority] of declarations) {
    const name = String(rawName).toLowerCase(),
      value = String(rawValue || '').trim();
    if (priority) return false;
    if (name === 'text-align') {
      if (!['left', 'center', 'right', 'justify'].includes(value.toLowerCase())) return false;
    } else if (name === 'margin-left') {
      if (paragraphIndentMm(value) === undefined) return false;
    } else if (name === 'line-height') {
      if (!isParagraphLineHeight(Number(value))) return false;
    } else if (name === sizeProperty.toLowerCase()) {
      if (!hasMarker || !/^\d+(?:\.\d+)?px$/i.test(value) || Number.parseFloat(value) <= 0) return false;
    } else return false;
  }

  for (const element of node.querySelectorAll?.('*') || []) {
    if (!safeInlineElement(element)) return false;
  }
  return true;
}

function canonicalBlock(block) {
  if (
    !block ||
    typeof block !== 'object' ||
    Object.keys(block).some((key) => !BLOCK_KEYS.has(key)) ||
    !Array.isArray(block.runs)
  )
    return undefined;
  if (block.align != null && !['left', 'center', 'right', 'justify'].includes(block.align)) return undefined;
  if (block.indent != null && (!Number.isFinite(block.indent) || block.indent < 0 || block.indent > 50))
    return undefined;
  if (block.lineHeight !== undefined && !isParagraphLineHeight(block.lineHeight)) return undefined;
  if (block.ruleBelow !== undefined && block.ruleBelow !== true) return undefined;
  const indent = block.indent == null ? 0 : Math.round(block.indent * 1000) / 1000;
  const runs = [];
  for (const run of block.runs) {
    if (
      !run ||
      typeof run !== 'object' ||
      Object.keys(run).some((key) => !RUN_KEYS.has(key)) ||
      typeof run.text !== 'string' ||
      RUN_FLAGS.some((flag) => run[flag] != null && typeof run[flag] !== 'boolean') ||
      (run.script != null && run.script !== 'super' && run.script !== 'sub') ||
      (run.fontFamily != null && !fonts.includes(run.fontFamily)) ||
      (run.fontSize != null && (!Number.isFinite(run.fontSize) || run.fontSize < 6 || run.fontSize > 72))
    )
      return undefined;
    const text = run.text;
    if (!text) continue;
    const normalized = {
      text,
      ...Object.fromEntries(RUN_FLAGS.filter((flag) => run[flag] === true).map((flag) => [flag, true])),
      ...(run.script ? { script: run.script } : {}),
      ...(run.fontFamily ? { fontFamily: run.fontFamily } : {}),
      ...(run.fontSize != null ? { fontSize: Math.round(run.fontSize * 100) / 100 } : {}),
    };
    const previous = runs.at(-1);
    if (
      previous &&
      RUN_FLAGS.every((flag) => !!previous[flag] === !!normalized[flag]) &&
      previous.script === normalized.script &&
      previous.fontFamily === normalized.fontFamily &&
      previous.fontSize === normalized.fontSize
    )
      previous.text += text;
    else runs.push(normalized);
  }
  return {
    ...(block.align ? { align: block.align } : {}),
    ...(indent > 0 ? { indent } : {}),
    ...(block.lineHeight === undefined ? {} : { lineHeight: block.lineHeight }),
    ...(block.ruleBelow ? { ruleBelow: true } : {}),
    runs: runs.length ? runs : [{ text: '' }],
  };
}

// Bind-time verification uses the editor's existing decoder on each read-only paragraph root.
// Delayed resync uses the same per-paragraph check in bounded task batches.
function verifyMappingEntry(blocks, index, child, initialSafety) {
  if (String(child?.tagName || '').toUpperCase() !== 'P') return false;
  const expected = canonicalBlock(blocks[index]);
  let decoded;
  try {
    decoded = readBlocks({ childNodes: [child] });
  } catch {
    return false;
  }
  if (decoded.length !== 1 || expected === undefined) return false;
  const actual = canonicalBlock(decoded[0]);
  if (actual === undefined || JSON.stringify(actual) !== JSON.stringify(expected)) return false;
  let safe = false;
  try {
    safe = isParagraphSafe(blocks[index], index, child);
  } catch {
    safe = false;
  }
  initialSafety.set(child, safe);
  return true;
}

function verifyMapping(root, blocks, initialSafety) {
  const children = root?.children;
  if (!children || children.length !== blocks.length) return false;
  for (let index = 0; index < blocks.length; index++) {
    if (!verifyMappingEntry(blocks, index, children[index], initialSafety)) return false;
  }
  return true;
}

export function createLargeProseIntegration({
  getProject,
  getMode,
  getActiveSceneId,
  getSceneBlocks,
  getContext,
  glyphWidthEm,
  withOwnedVisualChange,
  layoutFactory = createLargeProseLayout,
  MutationObserverImpl = typeof globalThis.MutationObserver === 'function' ? globalThis.MutationObserver : undefined,
  requestIdle = typeof globalThis.requestIdleCallback === 'function'
    ? globalThis.requestIdleCallback.bind(globalThis)
    : undefined,
  cancelIdle = typeof globalThis.cancelIdleCallback === 'function'
    ? globalThis.cancelIdleCallback.bind(globalThis)
    : undefined,
  setTimer = globalThis.setTimeout.bind(globalThis),
  clearTimer = globalThis.clearTimeout.bind(globalThis),
  resyncDelayMs = 700,
} = {}) {
  const bound = new Map();
  const needsResync = new Set();
  let revisionCounter = 0;
  let resyncTimer;
  let resyncIdle;
  let resyncGeneration = 0;
  let resyncRunning = false;
  let resyncRequested = false;
  let resyncYieldTimer;
  let resolveResyncYield;
  let activeResyncDomGuard;
  let compositionGeneration = 0;
  let compositionBinding;

  const signatureFor = (ctx) => JSON.stringify(['large-prose-v1', ctx.signature, getMode()]);

  function estimateBlock(block, index, ctx) {
    const base = Number(ctx?.fontSizePx);
    const width = Number(ctx?.widthPx);
    const lineHeight = block?.lineHeight ?? Number(ctx?.lineHeight);
    if (
      !Number.isFinite(base) ||
      base <= 0 ||
      !Number.isFinite(width) ||
      width <= 0 ||
      !Number.isFinite(lineHeight) ||
      lineHeight <= 0 ||
      typeof glyphWidthEm !== 'function'
    )
      return undefined;

    const blockIndent = ((Number(block?.indent) || 0) * 96) / 25.4;
    const contentWidth = width - blockIndent;
    const firstLineIndent =
      index > 0 && Number.isFinite(ctx.firstLineIndentPx) ? Math.max(0, ctx.firstLineIndentPx) : 0;
    if (!Number.isFinite(contentWidth) || contentWidth <= 0) return undefined;

    let segmentWidth = 0,
      lineCount = 0,
      largestFontPx = base,
      isFirstLine = true,
      pendingCR = false;
    const finishSegment = () => {
      const available = contentWidth - (isFirstLine ? firstLineIndent : 0);
      if (!Number.isFinite(available) || available <= 0) return false;
      const segmentLines = isFirstLine
        ? Math.ceil((segmentWidth + firstLineIndent) / contentWidth)
        : Math.ceil(segmentWidth / contentWidth);
      lineCount += Math.max(1, segmentLines);
      segmentWidth = 0;
      isFirstLine = false;
      return true;
    };
    const addTextWidth = (text, fontPx, em) => {
      if (text) segmentWidth += text.length * fontPx * em;
    };

    for (const run of Array.isArray(block?.runs) ? block.runs : []) {
      const text = typeof run?.text === 'string' ? run.text : undefined;
      if (text === undefined) return undefined;
      if (!text) continue;
      const sizePt = run.fontSize == null ? Number(ctx.fontSizePt) : Number(run.fontSize);
      if (!Number.isFinite(sizePt) || sizePt < 6 || sizePt > 72) return undefined;
      const fontPx = ((sizePt * 96) / 72) * (run.script === 'super' || run.script === 'sub' ? 0.75 : 1);
      let em;
      try {
        em = Number(glyphWidthEm(run.fontFamily || ctx.fontFamily, run.bold === true, run.italic === true));
      } catch {
        return undefined;
      }
      if (!Number.isFinite(em) || em <= 0) return undefined;
      largestFontPx = Math.max(largestFontPx, fontPx);

      let start = 0;
      for (let indexInRun = 0; indexInRun < text.length; indexInRun++) {
        const character = text[indexInRun];
        if (pendingCR) {
          pendingCR = false;
          if (character === '\n') {
            start = indexInRun + 1;
            continue;
          }
        }
        if (character !== '\r' && character !== '\n') continue;
        addTextWidth(text.slice(start, indexInRun), fontPx, em);
        if (!finishSegment()) return undefined;
        if (character === '\r') {
          if (text[indexInRun + 1] === '\n') indexInRun++;
          else pendingCR = true;
        }
        start = indexInRun + 1;
      }
      addTextWidth(text.slice(start), fontPx, em);
    }
    if (!finishSegment()) return undefined;
    return Math.max(1, Math.ceil(lineCount * largestFontPx * lineHeight)) + (block.ruleBelow ? 1 : 0);
  }

  // Continuous book scenes have a shorter lifetime than the persistent
  // chapter controller. Set provisional heights only on freshly rendered
  // paragraphs. Native layout replaces each estimate as it becomes visible.
  function prepareBookScene(root, blocks) {
    if (blocks.length < largeProseLayoutConstants.minParagraphs || root.children.length !== blocks.length) return;
    const context = getContext();
    for (let index = 1; index < blocks.length - 1; index++) {
      const paragraph = root.children[index], block = blocks[index];
      if (paragraph.tagName !== 'P' || block.runs.some(run => run.text.includes('\f'))) continue;
      const height = estimateBlock(block, index, context);
      if (height === undefined) continue;
      paragraph.style.setProperty(largeProseLayoutConstants.sizeProperty, height + 'px');
      paragraph.setAttribute(largeProseLayoutConstants.blockAttribute, '');
    }
  }

  function handleMetric(m) {
    if (m.type === 'dirty') {
      const info = bound.get(m.root);
      if (info) {
        info.dirty = true;
        info.domRevision = (info.domRevision || 0) + 1;
      }
    }
    if (m.type === 'suspended') {
      needsResync.add(m.root);
      scheduleResync();
    }
    if (m.type === 'disabled') {
      if (RESYNC_REASONS.has(m.reason) && bound.has(m.root)) {
        needsResync.add(m.root);
        scheduleResync();
      } else {
        bound.delete(m.root);
        needsResync.delete(m.root);
      }
    }
  }

  function releaseResyncYield() {
    const timer = resyncYieldTimer;
    const resolve = resolveResyncYield;
    resyncYieldTimer = undefined;
    resolveResyncYield = undefined;
    try {
      if (timer !== undefined) clearTimer(timer);
    } catch {
      /* A canceled task still resumes its guarded continuation. */
    }
    resolve?.();
  }

  function disconnectResyncDomGuard(guard) {
    if (!guard || guard.disconnected) return !!guard?.changed;
    const observer = guard.observer;
    try {
      if (observer?.takeRecords?.().length) guard.changed = true;
    } catch {
      guard.changed = true;
    }
    try {
      observer?.disconnect?.();
    } catch {
      guard.changed = true;
    }
    guard.observer = undefined;
    guard.disconnected = true;
    return guard.changed;
  }

  function releaseActiveResyncDomGuard() {
    const guard = activeResyncDomGuard;
    activeResyncDomGuard = undefined;
    disconnectResyncDomGuard(guard);
  }

  function createResyncDomGuard(root) {
    if (typeof MutationObserverImpl !== 'function') return undefined;
    const guard = { observer: undefined, changed: false, disconnected: false };
    try {
      guard.observer = new MutationObserverImpl((records) => {
        if (records?.length) guard.changed = true;
      });
      guard.observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
      return guard;
    } catch {
      disconnectResyncDomGuard(guard);
      return undefined;
    }
  }

  function resyncDomChanged(guard) {
    if (!guard) return false;
    try {
      if (guard.observer?.takeRecords?.().length) guard.changed = true;
    } catch {
      guard.changed = true;
    }
    return guard.changed;
  }

  function cancelResyncCallbacks() {
    const timer = resyncTimer,
      idle = resyncIdle;
    resyncTimer = undefined;
    resyncIdle = undefined;
    try {
      if (timer?.id !== undefined) clearTimer(timer.id);
    } catch {
      /* Cleanup must continue even if the scheduler is stale. */
    }
    try {
      if (idle !== undefined) {
        if (idle.kind === 'idle' && cancelIdle) cancelIdle(idle.id);
        else clearTimer(idle.id);
      }
    } catch {
      /* Late resync callbacks are owner guarded. */
    }
    releaseActiveResyncDomGuard();
    releaseResyncYield();
  }

  function queueResync() {
    if (resyncRunning || resyncTimer !== undefined || resyncIdle !== undefined) return;
    const generation = resyncGeneration;
    const timer = { generation, id: undefined };
    resyncTimer = timer;
    timer.id = setTimer(() => {
      if (resyncTimer !== timer) return;
      resyncTimer = undefined;
      if (generation !== resyncGeneration) return;
      const run = () => {
        if (resyncIdle?.generation === generation) resyncIdle = undefined;
        if (generation !== resyncGeneration) return;
        void runResync(generation);
      };
      resyncIdle = requestIdle
        ? { kind: 'idle', generation, id: requestIdle(run, { timeout: 1500 }) }
        : { kind: 'timeout', generation, id: setTimer(run, 0) };
    }, resyncDelayMs);
  }

  function scheduleResync() {
    resyncGeneration++;
    resyncRequested = true;
    cancelResyncCallbacks();
    queueResync();
  }

  function yieldResyncTask() {
    return new Promise((resolve) => {
      resolveResyncYield = resolve;
      resyncYieldTimer = setTimer(() => {
        resyncYieldTimer = undefined;
        const resume = resolveResyncYield;
        resolveResyncYield = undefined;
        resume?.();
      }, 0);
    });
  }

  function sameChildren(root, snapshot) {
    const children = root?.children;
    if (!children || children.length !== snapshot.length) return false;
    for (let index = 0; index < snapshot.length; index++) {
      if (children[index] !== snapshot[index]) return false;
    }
    return true;
  }

  function resyncCheckpoint(snapshot, generation) {
    if (generation !== resyncGeneration) return 'cancelled';
    if (resyncDomChanged(snapshot.domGuard)) return 'dom-changed';
    const currentProject = getProject();
    const currentMode = getMode();
    if (!currentProject || currentMode === 'book') return 'book-mode';
    if (
      currentProject !== snapshot.project ||
      currentProject.id !== snapshot.projectId ||
      snapshot.info.owner !== currentProject
    )
      return 'owner-changed';
    if (currentMode !== snapshot.mode) return 'mode-changed';
    if (bound.get(snapshot.root) !== snapshot.info || snapshot.info.sceneId !== snapshot.sceneId)
      return 'binding-changed';
    if ((snapshot.info.domRevision || 0) !== snapshot.domRevision) return 'dom-changed';
    if (!snapshot.root.isConnected) return 'detached';
    if (currentMode === 'scenes' && getActiveSceneId() !== snapshot.sceneId) return 'inactive-scene';
    if (getSceneBlocks(snapshot.sceneId) !== snapshot.blocks || snapshot.blocks.length !== snapshot.blockRefs.length)
      return 'blocks-changed';
    for (let index = 0; index < snapshot.blockRefs.length; index++) {
      if (snapshot.blocks[index] !== snapshot.blockRefs[index]) return 'blocks-changed';
    }
    if (signatureFor(getContext()) !== snapshot.signature) return 'signature-changed';
    const currentComposition = compositionBinding;
    if (
      currentComposition !== snapshot.composition ||
      (currentComposition && (!isCurrentComposition(currentComposition) || currentComposition.composing))
    )
      return 'composition';
    if (!sameChildren(snapshot.root, snapshot.children)) return 'children-changed';
    return '';
  }

  function handleStaleResync(snapshot, reason) {
    if (reason === 'cancelled') return;
    if (reason === 'detached') {
      layout.remove(snapshot.root, 'detached');
      bound.delete(snapshot.root);
      needsResync.delete(snapshot.root);
    } else if (['book-mode', 'owner-changed', 'mode-changed', 'binding-changed', 'inactive-scene'].includes(reason)) {
      needsResync.delete(snapshot.root);
    } else {
      // Model, DOM, context, or composition changed while checking. Keep this root queued
      // so a later pass validates the new stable state from its first paragraph.
      needsResync.add(snapshot.root);
      resyncRequested = true;
    }
  }

  function noteInput() {
    if (resyncTimer !== undefined || resyncIdle !== undefined || resyncRunning || resyncRequested) scheduleResync();
  }

  async function runResync(generation) {
    if (generation !== resyncGeneration) return;
    if (resyncRunning) {
      resyncRequested = true;
      return;
    }
    resyncRunning = true;
    resyncRequested = false;
    let activeRoot;
    try {
      const project = getProject();
      const mode = getMode();
      if (!project || mode === 'book') {
        needsResync.clear();
        return;
      }
      if (compositionBinding?.composing) {
        resyncRequested = true;
        return;
      }
      for (const root of [...needsResync]) {
        if (generation !== resyncGeneration) return;
        const info = bound.get(root);
        if (!root.isConnected) {
          bound.delete(root);
          needsResync.delete(root);
          continue;
        }
        if (!info || info.owner !== project) {
          needsResync.delete(root);
          continue;
        }
        if (mode === 'scenes' && info.sceneId !== getActiveSceneId()) {
          needsResync.delete(root);
          continue;
        }
        const blocks = getSceneBlocks(info.sceneId);
        if (!Array.isArray(blocks)) {
          needsResync.delete(root);
          continue;
        }
        activeRoot = root;
        const domGuard = createResyncDomGuard(root);
        if (!domGuard) {
          // Without MutationObserver, keep verification and application in one task so
          // user edits cannot interleave with a prepared mapping.
          needsResync.delete(root);
          bindRoot(root, info.sceneId, blocks, 'resync', true);
          activeRoot = undefined;
          continue;
        }
        activeResyncDomGuard = domGuard;
        const children = Array.from(root.children || []);
        const snapshot = {
          root,
          info,
          project,
          projectId: project.id,
          mode,
          sceneId: info.sceneId,
          blocks,
          blockRefs: blocks.slice(),
          children,
          signature: signatureFor(getContext()),
          composition: compositionBinding,
          domRevision: info.domRevision || 0,
          domGuard,
        };
        const initialSafety = new WeakMap();
        let mappingVerified = children.length === blocks.length;
        for (let start = 0; mappingVerified && start < blocks.length; start += RESYNC_VERIFY_BATCH_SIZE) {
          let stale = resyncCheckpoint(snapshot, generation);
          if (stale) {
            handleStaleResync(snapshot, stale);
            return;
          }
          const end = Math.min(blocks.length, start + RESYNC_VERIFY_BATCH_SIZE);
          for (let index = start; index < end; index++) {
            if (!verifyMappingEntry(blocks, index, children[index], initialSafety)) {
              mappingVerified = false;
              break;
            }
          }
          if (mappingVerified && end < blocks.length) {
            stale = resyncCheckpoint(snapshot, generation);
            if (stale) {
              handleStaleResync(snapshot, stale);
              return;
            }
            await yieldResyncTask();
            stale = resyncCheckpoint(snapshot, generation);
            if (stale) {
              handleStaleResync(snapshot, stale);
              return;
            }
          }
        }
        // Keep mapping verification and layout.sync in separate browser tasks. layout.sync
        // performs its own observer and style restoration work on the applying task.
        let stale = resyncCheckpoint(snapshot, generation);
        if (stale) {
          handleStaleResync(snapshot, stale);
          return;
        }
        await yieldResyncTask();
        stale = resyncCheckpoint(snapshot, generation);
        if (stale) {
          handleStaleResync(snapshot, stale);
          return;
        }
        const result = bindRoot(root, info.sceneId, blocks, 'resync', true, {
          mappingVerified,
          initialSafety,
          checkpoint: () => resyncCheckpoint(snapshot, generation),
          beforeApply: () => {
            const stale = resyncCheckpoint(snapshot, generation);
            const changed = disconnectResyncDomGuard(domGuard);
            if (activeResyncDomGuard === domGuard) activeResyncDomGuard = undefined;
            if (stale) return stale;
            if (changed) return 'dom-changed';
            needsResync.delete(root);
            return '';
          },
        });
        if (result.reason === 'resync-stale') handleStaleResync(snapshot, result.staleReason);
        if (activeResyncDomGuard === domGuard) activeResyncDomGuard = undefined;
        activeRoot = undefined;
      }
    } catch {
      // A broken getter, decoder, or layout application must not create an endless
      // delayed retry. Remove placeholder geometry and forget every queued root.
      resyncRequested = false;
      const failedRoots = new Set(needsResync);
      if (activeRoot) failedRoots.add(activeRoot);
      for (const root of failedRoots) {
        try {
          layout.remove(root, 'resync-error');
        } catch {
          /* Continue clearing other queued roots. */
        }
        bound.delete(root);
        needsResync.delete(root);
      }
    } finally {
      releaseActiveResyncDomGuard();
      resyncRunning = false;
      if (resyncRequested || needsResync.size) {
        resyncRequested = true;
        queueResync();
      } else {
        resyncRequested = false;
      }
    }
  }

  function isCurrentComposition(binding) {
    return compositionBinding === binding && compositionGeneration === binding.generation;
  }

  function detachComposition() {
    const binding = compositionBinding;
    compositionBinding = undefined;
    compositionGeneration++;
    if (!binding) return;
    binding.composing = false;
    binding.armed = false;
    try {
      binding.editor.removeEventListener?.('compositionstart', binding.startListener);
    } catch {
      /* Stale editor can be forgotten. */
    }
    try {
      binding.editor.removeEventListener?.('compositionend', binding.endListener);
    } catch {
      /* Stale editor can be forgotten. */
    }
  }

  function attachComposition(editor) {
    if (compositionBinding?.editor === editor && isCurrentComposition(compositionBinding)) return;
    detachComposition();
    const binding = { editor, generation: ++compositionGeneration, composing: false, armed: false };
    binding.startListener = () => {
      if (!isCurrentComposition(binding)) return;
      binding.composing = true;
      binding.armed = true;
    };
    binding.endListener = () => {
      if (!isCurrentComposition(binding) || !binding.armed || !binding.composing) return;
      binding.composing = false;
      binding.armed = false;
      if (needsResync.size) scheduleResync();
    };
    compositionBinding = binding;
    try {
      editor.addEventListener('compositionstart', binding.startListener);
      editor.addEventListener('compositionend', binding.endListener);
    } catch {
      detachComposition();
    }
  }

  function bindRoot(root, sceneId, blocks, origin, force = false, preparedMapping) {
    if (blocks.length < largeProseLayoutConstants.minParagraphs) {
      if (bound.has(root)) layout.remove(root, 'below-large-scene-gate');
      bound.delete(root);
      return {
        sceneId,
        paragraphs: blocks.length,
        origin,
        enabled: false,
        reason: 'below-large-scene-gate',
        optimizedBlocks: 0,
      };
    }
    const ctx = getContext();
    const signature = signatureFor(ctx);
    const project = getProject();
    const current = bound.get(root);
    if (
      !force &&
      current &&
      current.owner === project &&
      current.sceneId === sceneId &&
      current.signature === signature &&
      current.blocks === blocks &&
      root.isConnected &&
      !current.dirty &&
      !needsResync.has(root)
    ) {
      return {
        sceneId,
        paragraphs: blocks.length,
        origin,
        enabled: true,
        reason: 'already-bound',
        optimizedBlocks: current.optimizedBlocks,
      };
    }
    const initialSafety = preparedMapping?.initialSafety || new WeakMap();
    const mappingVerified = preparedMapping
      ? preparedMapping.mappingVerified === true
      : verifyMapping(root, blocks, initialSafety);
    const estimatedSizes = mappingVerified ? blocks.map((block, index) => estimateBlock(block, index, ctx)) : [];
    const stale = preparedMapping?.checkpoint?.();
    if (stale) {
      return {
        sceneId,
        paragraphs: blocks.length,
        origin,
        enabled: false,
        reason: 'resync-stale',
        optimizedBlocks: 0,
        staleReason: stale,
      };
    }
    const beforeApplyStale = preparedMapping?.beforeApply?.();
    if (beforeApplyStale) {
      return {
        sceneId,
        paragraphs: blocks.length,
        origin,
        enabled: false,
        reason: 'resync-stale',
        optimizedBlocks: 0,
        staleReason: beforeApplyStale,
      };
    }
    const revision = ++revisionCounter;
    const semanticPolicy = (block, index, node) => {
      if (initialSafety.has(node)) {
        const safe = initialSafety.get(node);
        initialSafety.delete(node);
        return safe;
      }
      return isParagraphSafe(block, index, node);
    };
    const result = layout.sync(root, blocks, {
      owner: project,
      sceneId,
      layoutSignature: signature,
      revision,
      mappingVerified,
      estimatedSizes,
      isParagraphSafe: semanticPolicy,
    });
    if (result.enabled)
      bound.set(root, {
        owner: project,
        sceneId,
        revision,
        signature,
        blocks,
        dirty: false,
        domRevision: 0,
        optimizedBlocks: result.optimizedBlocks,
      });
    else bound.delete(root);
    return { sceneId, paragraphs: blocks.length, origin, ...result };
  }

  function bindRendered(editor) {
    const result = { mode: getMode(), results: [] };
    const project = getProject();
    const mode = getMode();
    if (!project || !editor) {
      result.skipped = 'no-project';
      return result;
    }
    if (mode === 'book') {
      result.skipped = 'book-mode-support-boundary';
      return result;
    }
    if (compositionBinding?.editor === editor && compositionBinding.composing) {
      result.skipped = 'composition-active';
      return result;
    }
    attachComposition(editor);
    let targets = [];
    if (mode === 'scenes') {
      targets = [{ root: editor, sceneId: getActiveSceneId() }];
    } else if (mode === 'chapter') {
      targets = [...editor.children]
        .filter((node) => node.matches?.('section.chapter-scene[data-scene-id]'))
        .map((node) => ({ root: node, sceneId: node.dataset.sceneId }));
    }
    for (const target of targets) {
      const blocks = target.sceneId ? getSceneBlocks(target.sceneId) : undefined;
      if (!Array.isArray(blocks)) {
        result.results.push({
          sceneId: target.sceneId,
          enabled: false,
          reason: 'missing-scene-model',
          optimizedBlocks: 0,
        });
      } else {
        result.results.push(bindRoot(target.root, target.sceneId, blocks, 'render'));
      }
    }
    return result;
  }

  function refreshEstimates() {
    const project = getProject();
    if (!project || !bound.size) return;
    const ctx = getContext();
    const signature = signatureFor(ctx);
    for (const [root, info] of [...bound]) {
      if (!root.isConnected || info.owner !== project) {
        layout.remove(root, 'detached');
        bound.delete(root);
        continue;
      }
      if (signature === info.signature) continue;
      const blocks = getSceneBlocks(info.sceneId);
      if (!Array.isArray(blocks) || blocks.length !== root.children.length) {
        needsResync.add(root);
        scheduleResync();
        continue;
      }
      const ok = layout.updateEstimates(root, {
        owner: info.owner,
        sceneId: info.sceneId,
        layoutSignature: signature,
        revision: info.revision,
        estimateBlockSize: (index) => estimateBlock(blocks[index], index, ctx),
        // Keep estimate work in bounded batches and yield between idle callbacks.
        batchSize: 256,
      });
      if (ok) {
        info.signature = signature;
      } else {
        needsResync.add(root);
        scheduleResync();
      }
    }
  }

  function unbindAll(reason) {
    resyncGeneration++;
    resyncRequested = false;
    cancelResyncCallbacks();
    detachComposition();
    for (const root of [...bound.keys()]) layout.remove(root, reason);
    bound.clear();
    needsResync.clear();
  }

  function diagnostics() {
    return {
      boundRootCount: bound.size,
      needsResync: needsResync.size,
      pendingResync:
        resyncTimer !== undefined ||
        resyncIdle !== undefined ||
        resyncYieldTimer !== undefined ||
        resyncRunning ||
        resyncRequested,
      composing: !!compositionBinding?.composing,
    };
  }

  const layout = layoutFactory({
    onMetric: handleMetric,
    withOwnedVisualChange,
    suspendOnParagraphStructureChange: true,
  });

  return { bindRendered, prepareBookScene, unbindAll, refreshEstimates, noteInput, diagnostics };
}
