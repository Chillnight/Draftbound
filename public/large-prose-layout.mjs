import { isParagraphLineHeight } from './format-tools.mjs';

const DEFAULT_MIN_PARAGRAPHS = 501;
const DEFAULT_IDLE_BATCH_SIZE = 64;
const BLOCK_ATTRIBUTE = 'data-draftbound-large-prose-block';
const SIZE_PROPERTY = '--draftbound-large-prose-intrinsic-block-size';
const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'UL', 'OL', 'LI']);
const BLOCK_KEYS = new Set(['runs', 'align', 'indent', 'lineHeight', 'ruleBelow']);
const RUN_KEYS = new Set(['text', 'bold', 'italic', 'underline', 'strike', 'script', 'fontFamily', 'fontSize']);

function finiteSize(value) {
  return Number.isFinite(value) && value > 0;
}

function logicalBlockSize(entry) {
  const box = Array.isArray(entry?.borderBoxSize) ? entry.borderBoxSize[0] : entry?.borderBoxSize;
  return Number(box?.blockSize);
}

function asElement(node) {
  return node?.nodeType === 1 ? node : undefined;
}

function paragraphFromNode(node, root) {
  const element = asElement(node) || asElement(node?.parentElement);
  const paragraph = element?.closest?.('p');
  return paragraph?.parentElement === root ? paragraph : undefined;
}

function containsBlockElement(node) {
  const element = asElement(node);
  if (!element) return false;
  if (BLOCK_TAGS.has(String(element.tagName || '').toUpperCase())) return true;
  return Boolean(element.querySelector?.('p,div,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,li'));
}

function plainParagraphLike(node) {
  const element = asElement(node);
  if (!element) return false;
  return (
    String(element.tagName).toUpperCase() === 'P' &&
    !element.querySelector?.('p,div,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,li') &&
    !element.hasAttribute?.('contenteditable')
  );
}

function supportedBlock(block) {
  if (
    !block ||
    typeof block !== 'object' ||
    block.kind != null ||
    block.heading != null ||
    block.list != null ||
    !Array.isArray(block.runs) ||
    Object.keys(block).some((key) => !BLOCK_KEYS.has(key))
  )
    return false;
  if (block.align != null && !['left', 'center', 'right', 'justify'].includes(block.align)) return false;
  if (block.indent != null && (!Number.isFinite(block.indent) || block.indent < 0 || block.indent > 50)) return false;
  if (block.lineHeight !== undefined && !isParagraphLineHeight(block.lineHeight)) return false;
  if (block.ruleBelow !== undefined && block.ruleBelow !== true) return false;
  return block.runs.every(
    (run) =>
      run &&
      typeof run === 'object' &&
      typeof run.text === 'string' &&
      Object.keys(run).every((key) => RUN_KEYS.has(key)) &&
      ['bold', 'italic', 'underline', 'strike'].every((key) => run[key] == null || typeof run[key] === 'boolean') &&
      (run.script == null || run.script === 'super' || run.script === 'sub') &&
      (run.fontFamily == null || typeof run.fontFamily === 'string') &&
      (run.fontSize == null || (Number.isFinite(run.fontSize) && run.fontSize >= 6 && run.fontSize <= 72))
  );
}

function restoreAttribute(element, name, prior) {
  if (prior.present) element.setAttribute(name, prior.value ?? '');
  else element.removeAttribute(name);
}

function restoreStyle(element, property, prior) {
  if (prior.value) element.style.setProperty(property, prior.value, prior.priority || '');
  else element.style.removeProperty(property);
}

function authorStyleSignature(element) {
  const style = element?.style;
  if (!style) return '';
  const names = [];
  if (Number.isInteger(style.length) && typeof style.item === 'function') {
    for (let index = 0; index < style.length; index++) names.push(style.item(index));
  } else if (style.values instanceof Map) {
    names.push(...style.values.keys());
  }
  return names
    .filter((name) => name && name !== SIZE_PROPERTY)
    .sort()
    .map((name) => `${name}:${style.getPropertyValue(name)}!${style.getPropertyPriority(name)}`)
    .join(';');
}

function defaultScheduleIdle(callback) {
  return { kind: 'timeout', id: setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), 0) };
}

/**
 * Experimental layout controller for very large, flat paragraph scenes.
 * It never wraps content or modifies the canonical block data. Callers must
 * supply provisional logical CSS-pixel estimates from the existing estimator.
 */
export function createLargeProseLayout({
  ResizeObserverImpl = globalThis.ResizeObserver,
  MutationObserverImpl = globalThis.MutationObserver,
  requestIdle = globalThis.requestIdleCallback,
  cancelIdle = globalThis.cancelIdleCallback,
  onMetric = () => {},
  withOwnedVisualChange = (_root, _node, _attributeName, write) => write(),
  minParagraphs = DEFAULT_MIN_PARAGRAPHS,
  idleBatchSize = DEFAULT_IDLE_BATCH_SIZE,
  suspendOnParagraphStructureChange = false,
} = {}) {
  const roots = new Map();
  const nodeOwners = new WeakMap();
  let generation = 0;
  let disposed = false;

  const metric = (value) => {
    try {
      onMetric(value);
    } catch {
      /* Diagnostics must not affect editing. */
    }
  };

  function mutateVisual(root, node, attributeName, write) {
    const getAuthorStyleSignature = attributeName === 'style' ? () => authorStyleSignature(node) : undefined;
    return withOwnedVisualChange(root, node, attributeName, write, getAuthorStyleSignature);
  }

  function createObserver(rootState, observerGeneration = rootState.generation) {
    if (typeof ResizeObserverImpl !== 'function') return undefined;
    let observer;
    try {
      observer = new ResizeObserverImpl((entries) => {
        if (
          roots.get(rootState.root) !== rootState ||
          rootState.disposed ||
          rootState.resizeObserver !== observer ||
          rootState.generation !== observerGeneration ||
          rootState.observerGeneration !== observerGeneration
        )
          return;
        for (const entry of entries || []) {
          const state = nodeOwners.get(entry.target);
          if (!state || state.rootState !== rootState || roots.get(state.root) !== rootState) continue;
          if (
            rootState.disposed ||
            !rootState.root.isConnected ||
            rootState.owner !== state.owner ||
            rootState.sceneId !== state.sceneId ||
            rootState.layoutSignature !== state.layoutSignature ||
            rootState.generation !== state.generation ||
            state.sourceRevision !== rootState.revision ||
            state.skipped !== false
          )
            continue;
          const size = logicalBlockSize(entry);
          if (!finiteSize(size)) continue;
          state.measuredSize = size;
          state.provisional = false;
          metric({
            type: 'measured',
            root: rootState.root,
            sceneId: state.sceneId,
            index: state.index,
            revision: state.revision,
            layoutSignature: state.layoutSignature,
            size,
            unit: 'logical-css-px',
          });
        }
      });
    } catch {
      return undefined;
    }
    rootState.resizeObserver = observer;
    rootState.observerGeneration = observerGeneration;
    return observer;
  }

  function capturePrior(node) {
    return {
      attribute: { present: node.hasAttribute(BLOCK_ATTRIBUTE), value: node.getAttribute(BLOCK_ATTRIBUTE) },
      sizeProperty: {
        value: node.style.getPropertyValue(SIZE_PROPERTY),
        priority: node.style.getPropertyPriority(SIZE_PROPERTY),
      },
    };
  }

  function createNodeState(state, node, index, estimate, prior) {
    const nodeState = {
      root: state.root,
      rootState: state,
      owner: state.owner,
      sceneId: state.sceneId,
      layoutSignature: state.layoutSignature,
      revision: state.revision,
      sourceRevision: state.revision,
      generation: state.generation,
      index,
      estimate,
      measuredSize: undefined,
      provisional: true,
      skipped: undefined,
      dirty: false,
      visibilityListener: undefined,
    };
    nodeState.visibilityListener = (event) => {
      if (roots.get(state.root) !== state || state.generation !== nodeState.generation) return;
      const skipped =
        typeof event?.skipped === 'boolean'
          ? event.skipped
          : typeof event?.detail?.skipped === 'boolean'
            ? event.detail.skipped
            : undefined;
      if (typeof skipped !== 'boolean') return;
      nodeState.skipped = skipped;
      if (skipped) {
        nodeState.measuredSize = undefined;
        nodeState.provisional = true;
      }
      metric({ type: 'visibility', root: state.root, sceneId: state.sceneId, index: nodeState.index, skipped });
    };
    prior.visibilityListener = nodeState.visibilityListener;
    return nodeState;
  }

  function createMutationObserver(state) {
    const root = state.root;
    return new MutationObserverImpl((records) => {
      if (roots.get(root) !== state || state.disposed) return;
      for (const record of records || []) {
        if (record.type === 'attributes' && record.target === root) {
          const attribute = record.attributeName || '';
          if (attribute === 'data-empty') continue;
          if (
            attribute === 'data-paragraph-mode' &&
            ['book', 'normal'].includes(root.getAttribute?.('data-paragraph-mode'))
          ) {
            invalidateStructure(state, 'root-style-context-changed');
          } else {
            invalidateStructure(state, 'unsupported-root-semantics-mutation');
          }
          return;
        }
        if (
          record.type === 'childList' &&
          record.target === root &&
          (record.addedNodes?.length || record.removedNodes?.length)
        ) {
          if (suspendOnParagraphStructureChange && [...(record.addedNodes || [])].every(plainParagraphLike)) {
            suspend(state, 'direct-child-structure-changed');
            return;
          }
          invalidateStructure(state, 'direct-child-structure-changed');
          return;
        }
        for (const node of [...(record.addedNodes || []), ...(record.removedNodes || [])]) {
          if (containsBlockElement(node)) {
            invalidateStructure(state, 'nested-block-structure-changed');
            return;
          }
        }
        const paragraph = paragraphFromNode(record.target, root);
        if (!paragraph || !state.nodes.has(paragraph)) continue;
        const item = nodeOwners.get(paragraph);
        if (!item || item.rootState !== state) continue;
        if (record.type === 'attributes') {
          const attribute = record.attributeName || 'attribute';
          if (
            record.target === paragraph &&
            attribute === BLOCK_ATTRIBUTE &&
            paragraph.getAttribute(BLOCK_ATTRIBUTE) !== ''
          ) {
            invalidateStructure(state, 'controller-marker-changed');
            return;
          }
          if (record.target === paragraph && attribute === 'style') {
            const next = authorStyleSignature(paragraph),
              previous = state.authorStyles.get(paragraph);
            if (paragraph.style.getPropertyValue(SIZE_PROPERTY) !== state.expectedSizeStyles.get(paragraph)) {
              invalidateStructure(state, 'controller-size-style-changed');
              return;
            }
            if (next === previous) continue;
            state.authorStyles.set(paragraph, next);
          }
          let safe = false;
          try {
            safe = state.semanticPolicy(state.blockRefs[item.index], item.index, paragraph) === true;
          } catch {
            safe = false;
          }
          if (!safe) {
            invalidateStructure(state, 'unsupported-paragraph-semantics-mutation');
            return;
          }
          markNodeDirty(state, paragraph, `${attribute}-mutation`);
        } else if (record.type === 'characterData') {
          markNodeDirty(state, paragraph, 'character-data-mutation');
        } else if (record.type === 'childList' && (record.addedNodes?.length || record.removedNodes?.length)) {
          let safe = false;
          try {
            safe = state.semanticPolicy(state.blockRefs[item.index], item.index, paragraph) === true;
          } catch {
            safe = false;
          }
          if (!safe) {
            invalidateStructure(state, 'unsupported-paragraph-semantics-mutation');
            return;
          }
          markNodeDirty(state, paragraph, 'inline-mutation');
        }
      }
    });
  }

  function cancelJob(state) {
    const job = state?.estimateJob;
    if (!job) return;
    try {
      if (job.kind === 'idle' && typeof cancelIdle === 'function') cancelIdle(job.id);
      else if (job.kind === 'timeout') clearTimeout(job.id);
    } catch {
      /* A failed scheduler cancellation cannot retain controller ownership. */
    }
    state.estimateJob = undefined;
  }

  function restoreNode(state, node) {
    const prior = state.prior.get(node);
    if (!prior) return;
    try {
      node.removeEventListener?.('contentvisibilityautostatechange', prior.visibilityListener);
    } catch {
      /* A detached node can still be forgotten. */
    }
    nodeOwners.delete(node);
    try {
      mutateVisual(state.root, node, BLOCK_ATTRIBUTE, () => restoreAttribute(node, BLOCK_ATTRIBUTE, prior.attribute));
    } catch {
      /* Continue restoring the remaining state. */
    }
    try {
      mutateVisual(state.root, node, 'style', () => restoreStyle(node, SIZE_PROPERTY, prior.sizeProperty));
    } catch {
      /* Continue restoring the remaining state. */
    }
    try {
      state.resizeObserver?.unobserve?.(node);
    } catch {
      /* A disconnected observer is already inactive. */
    }
    state.prior.delete(node);
    state.expectedSizeStyles?.delete(node);
    state.authorStyles?.delete(node);
  }

  function remove(root, reason = 'removed') {
    const state = roots.get(root);
    if (!state) return false;
    state.disposed = true;
    state.generation++;
    cancelJob(state);
    try {
      state.resizeObserver?.disconnect?.();
    } catch {
      /* Cleanup remains best-effort per observer. */
    }
    try {
      state.mutationObserver?.disconnect?.();
    } catch {
      /* Cleanup remains best-effort per observer. */
    }
    try {
      root.removeEventListener?.('input', state.inputListener);
    } catch {
      /* Detached roots can still be forgotten. */
    }
    for (const node of state.nodes) restoreNode(state, node);
    state.nodes.clear();
    state.prior.clear();
    roots.delete(root);
    metric({ type: 'disabled', root, sceneId: state.sceneId, reason });
    return true;
  }

  function prune() {
    for (const [root, state] of roots) {
      if (!root?.isConnected) remove(root, 'detached');
    }
  }

  function disable(root, reason) {
    remove(root, reason);
    return { enabled: false, reason, optimizedBlocks: 0 };
  }

  function validate(root, blocks, context, options) {
    if (disposed) return 'disposed';
    if (!root || !root.isConnected || !Array.isArray(blocks)) return 'invalid-root-or-blocks';
    if (
      !context ||
      context.owner == null ||
      !context.sceneId ||
      typeof context.layoutSignature !== 'string' ||
      !context.layoutSignature ||
      !Number.isInteger(context.revision) ||
      context.revision < 0
    )
      return 'invalid-context';
    if (context.mappingVerified !== true) return 'canonical-dom-mapping-unverified';
    if (blocks.length < options.minParagraphs) return 'below-large-scene-gate';
    if (root.children?.length !== blocks.length) return 'block-count-mismatch';
    if (
      !Array.isArray(context.estimatedSizes) ||
      context.estimatedSizes.length !== blocks.length ||
      context.estimatedSizes.some((size) => !finiteSize(size))
    )
      return 'invalid-estimates';
    if (typeof context.isParagraphSafe !== 'function') return 'missing-semantic-policy';
    if (typeof MutationObserverImpl !== 'function') return 'mutation-observer-unavailable';
    for (let index = 0; index < blocks.length; index++) {
      const block = blocks[index],
        node = root.children[index];
      if (!supportedBlock(block)) return 'unsupported-block-model';
      if (String(node?.tagName || '').toUpperCase() !== 'P' || node.parentElement !== root)
        return 'unsupported-dom-structure';
      let safe = false;
      try {
        safe = context.isParagraphSafe(block, index, node) === true;
      } catch {
        safe = false;
      }
      if (!safe) return 'unsupported-paragraph-semantics';
    }
    return '';
  }

  function markNodeDirty(state, node, source = 'input') {
    if (state.contextIncomplete) {
      metric({ type: 'context-update-canceled', root: state.root, sceneId: state.sceneId, source });
      remove(state.root, 'context-update-interrupted-by-edit');
      return true;
    }
    const item = nodeOwners.get(node);
    if (!item || item.rootState !== state || roots.get(state.root) !== state) return false;
    item.revision++;
    item.measuredSize = undefined;
    item.provisional = true;
    item.dirty = true;
    item.skipped = undefined;
    state.userEditEpoch++;
    cancelJob(state);
    metric({
      type: 'dirty',
      root: state.root,
      sceneId: item.sceneId,
      index: item.index,
      revision: item.revision,
      source,
    });
    return true;
  }

  function invalidateStructure(state, reason) {
    if (roots.get(state.root) === state) remove(state.root, reason);
  }

  function suspend(state, reason) {
    if (roots.get(state.root) !== state || state.disposed || state.suspended) return;
    state.suspended = true;
    state.generation = ++generation; // late RO/visibility/idle callbacks become stale
    cancelJob(state);
    state.contextIncomplete = false;
    state.resizeObserver?.disconnect?.();
    state.resizeObserver = undefined;
    for (const node of [...state.nodes]) {
      if (node.parentElement !== state.root) {
        restoreNode(state, node);
        state.nodes.delete(node);
      }
    }
    metric({ type: 'suspended', root: state.root, sceneId: state.sceneId, reason, retainedBlocks: state.nodes.size });
  }

  function canReconcileSuspended(state, root, context) {
    if (
      !state ||
      state.disposed ||
      !state.suspended ||
      state.owner !== context.owner ||
      state.sceneId !== context.sceneId ||
      state.layoutSignature !== context.layoutSignature ||
      !state.mutationObserver ||
      typeof state.mutationObserver.takeRecords !== 'function'
    )
      return false;
    for (const node of state.nodes) {
      if (!state.prior.has(node) || nodeOwners.get(node)?.rootState !== state) return false;
    }
    for (const node of root.children) {
      const item = nodeOwners.get(node);
      if (item?.rootState && (item.rootState !== state || !state.nodes.has(node))) return false;
    }
    return true;
  }

  function reconcileSuspended(state, blocks, context) {
    const root = state.root;
    const nodes = Array.from(root.children);
    const nextNodes = new Set(nodes);
    const retainedNodes = new Set(state.nodes);
    const plans = nodes.map((node, index) => {
      const priorNodeState = nodeOwners.get(node);
      const retained = retainedNodes.has(node) && priorNodeState?.rootState === state;
      const prior = retained ? state.prior.get(node) : capturePrior(node);
      if (!prior) throw new Error('Missing canonical prior state for a retained paragraph');
      const expectedSize = `${context.estimatedSizes[index]}px`;
      return {
        node,
        index,
        retained,
        prior,
        priorNodeState,
        estimate: context.estimatedSizes[index],
        expectedSize,
        wasDirty: !!priorNodeState?.dirty,
        writeMarker: !retained || !node.hasAttribute(BLOCK_ATTRIBUTE) || node.getAttribute(BLOCK_ATTRIBUTE) !== '',
        writeSize:
          !retained ||
          !!priorNodeState?.dirty ||
          node.style.getPropertyValue(SIZE_PROPERTY) !== expectedSize ||
          node.style.getPropertyPriority(SIZE_PROPERTY) !== '',
      };
    });

    // The full mapping validation supersedes queued edits from before this apply.
    // Preserve any accepted authored inline-style update in the existing signature cache.
    const pendingRecords = state.mutationObserver.takeRecords();
    for (const record of pendingRecords || []) {
      if (
        record.type === 'attributes' &&
        record.attributeName === 'style' &&
        state.nodes.has(record.target) &&
        nextNodes.has(record.target)
      ) {
        state.authorStyles.set(record.target, authorStyleSignature(record.target));
      }
    }

    for (const node of [...state.nodes]) {
      if (!nextNodes.has(node)) restoreNode(state, node);
    }
    try {
      state.resizeObserver?.disconnect?.();
    } catch {
      /* The new generation rejects any late entry. */
    }
    state.resizeObserver = undefined;
    cancelJob(state);

    state.generation = ++generation;
    state.userEditEpoch++;
    state.owner = context.owner;
    state.sceneId = context.sceneId;
    state.layoutSignature = context.layoutSignature;
    state.revision = context.revision;
    state.semanticPolicy = context.isParagraphSafe;
    state.blockRefs = [...blocks];
    state.nodes = nextNodes;
    state.nodeList = nodes;
    state.optimizedCount = blocks.length;
    state.contextIncomplete = false;
    state.suspended = false;
    state.estimateJob = undefined;

    for (const plan of plans) {
      const { node, index, retained, prior, priorNodeState, estimate, expectedSize } = plan;
      if (retained) {
        // Keep this object: its visibility listener closes over it and must see the new index.
        priorNodeState.owner = context.owner;
        priorNodeState.sceneId = context.sceneId;
        priorNodeState.layoutSignature = context.layoutSignature;
        priorNodeState.revision = context.revision;
        priorNodeState.sourceRevision = context.revision;
        priorNodeState.generation = state.generation;
        priorNodeState.index = index;
        priorNodeState.estimate = estimate;
        priorNodeState.measuredSize = undefined;
        priorNodeState.provisional = true;
        priorNodeState.dirty = false;
      } else {
        state.prior.set(node, prior);
        state.authorStyles.set(node, authorStyleSignature(node));
        const nodeState = createNodeState(state, node, index, estimate, prior);
        nodeOwners.set(node, nodeState);
        node.addEventListener?.('contentvisibilityautostatechange', nodeState.visibilityListener);
      }
      state.expectedSizeStyles.set(node, expectedSize);
    }

    const observer = createObserver(state, state.generation);
    if (!observer) return disable(root, 'resize-observer-unavailable');
    for (const plan of plans) {
      const { node, writeMarker, writeSize, expectedSize } = plan;
      if (writeMarker) mutateVisual(root, node, BLOCK_ATTRIBUTE, () => node.setAttribute(BLOCK_ATTRIBUTE, ''));
      if (writeSize) mutateVisual(root, node, 'style', () => node.style.setProperty(SIZE_PROPERTY, expectedSize));
      observer.observe(node);
    }

    metric({
      type: 'enabled',
      root,
      sceneId: state.sceneId,
      optimizedBlocks: state.optimizedCount,
      provisional: true,
      reconciled: true,
    });
    return { enabled: true, reason: 'resynced-in-place', optimizedBlocks: state.optimizedCount };
  }

  function sync(root, blocks, context, overrides = {}) {
    if (disposed) return { enabled: false, reason: 'disposed', optimizedBlocks: 0 };
    prune();
    const options = { minParagraphs: overrides.minParagraphs ?? minParagraphs };
    const reason = validate(root, blocks, context, options);
    if (reason) return disable(root, reason);
    if (typeof ResizeObserverImpl !== 'function') return disable(root, 'resize-observer-unavailable');

    for (const [otherRoot, otherState] of roots) {
      if (otherState.owner !== context.owner) remove(otherRoot, 'owner-change');
    }
    const current = roots.get(root);
    if (
      current &&
      !current.suspended &&
      current.owner === context.owner &&
      current.sceneId === context.sceneId &&
      current.layoutSignature === context.layoutSignature &&
      current.revision === context.revision &&
      current.nodes.size === blocks.length &&
      current.blockRefs.length === blocks.length &&
      blocks.every(
        (block, index) =>
          current.blockRefs[index] === block &&
          current.nodeList[index] === root.children[index] &&
          !nodeOwners.get(current.nodeList[index])?.dirty
      )
    ) {
      return { enabled: true, reason: 'already-synced', optimizedBlocks: current.optimizedCount };
    }
    if (
      current?.suspended &&
      current.owner === context.owner &&
      current.sceneId === context.sceneId &&
      current.layoutSignature === context.layoutSignature &&
      canReconcileSuspended(current, root, context)
    ) {
      try {
        return reconcileSuspended(current, blocks, context);
      } catch {
        return disable(root, 'resync-reconcile-failed');
      }
    }
    if (current) remove(root, 'resync');

    const state = {
      root,
      owner: context.owner,
      sceneId: context.sceneId,
      layoutSignature: context.layoutSignature,
      revision: context.revision,
      generation: ++generation,
      userEditEpoch: 0,
      disposed: false,
      nodes: new Set(),
      nodeList: [],
      prior: new Map(),
      estimateJob: undefined,
      blockRefs: [...blocks],
      semanticPolicy: context.isParagraphSafe,
      authorStyles: new Map(),
      expectedSizeStyles: new Map(),
      contextIncomplete: false,
      optimizedCount: blocks.length,
      mutationObserver: undefined,
      resizeObserver: undefined,
    };
    roots.set(root, state);
    try {
      if (!createObserver(state)) return disable(root, 'resize-observer-unavailable');

      for (let index = 0; index < blocks.length; index++) {
        const node = root.children[index];
        const prior = capturePrior(node);
        state.nodes.add(node);
        state.prior.set(node, prior);
        const nodeState = createNodeState(state, node, index, context.estimatedSizes[index], prior);
        nodeOwners.set(node, nodeState);
        state.nodeList.push(node);
        state.authorStyles.set(node, authorStyleSignature(node));
        state.expectedSizeStyles.set(node, `${nodeState.estimate}px`);
        mutateVisual(root, node, BLOCK_ATTRIBUTE, () => node.setAttribute(BLOCK_ATTRIBUTE, ''));
        mutateVisual(root, node, 'style', () => node.style.setProperty(SIZE_PROPERTY, `${nodeState.estimate}px`));
        node.addEventListener?.('contentvisibilityautostatechange', nodeState.visibilityListener);
        state.resizeObserver?.observe?.(node);
      }

      state.inputListener = (event) => {
        if (roots.get(root) !== state) return;
        let paragraph = paragraphFromNode(event.target, root);
        if (!paragraph && event.target === root) {
          const selection = root.ownerDocument?.getSelection?.();
          paragraph = paragraphFromNode(selection?.anchorNode, root);
        }
        if (!paragraph || !state.nodes.has(paragraph)) return;
        markNodeDirty(state, paragraph, event.inputType || 'input');
      };
      root.addEventListener?.('input', state.inputListener);
      state.mutationObserver = createMutationObserver(state);
      state.mutationObserver.observe(root, {
        attributes: true,
        attributeOldValue: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
    } catch {
      return disable(root, 'root-setup-failed');
    }

    metric({ type: 'enabled', root, sceneId: state.sceneId, optimizedBlocks: state.optimizedCount, provisional: true });
    return { enabled: true, reason: '', optimizedBlocks: state.optimizedCount };
  }

  function updateEstimates(root, update) {
    const state = roots.get(root);
    if (
      !state ||
      state.disposed ||
      state.suspended ||
      !update ||
      update.owner !== state.owner ||
      update.sceneId !== state.sceneId ||
      typeof update.layoutSignature !== 'string' ||
      !update.layoutSignature ||
      !Number.isInteger(update.revision) ||
      update.revision < 0 ||
      typeof update.estimateBlockSize !== 'function'
    )
      return false;
    cancelJob(state);
    const job = {
      generation: ++generation,
      index: 0,
      expectedUserEditEpoch: state.userEditEpoch,
      owner: update.owner,
      sceneId: update.sceneId,
      layoutSignature: update.layoutSignature,
      revision: update.revision,
      estimateBlockSize: update.estimateBlockSize,
      batchSize: Math.max(1, Math.min(256, Number(update.batchSize) || idleBatchSize)),
    };
    state.generation = job.generation;
    state.layoutSignature = job.layoutSignature;
    state.revision = job.revision;
    state.contextIncomplete = true;
    state.resizeObserver?.disconnect?.();
    state.resizeObserver = undefined;
    if (!createObserver(state, job.generation)) {
      remove(root, 'resize-observer-unavailable');
      return false;
    }
    const run = () => {
      if (
        roots.get(root) !== state ||
        state.disposed ||
        state.generation !== job.generation ||
        state.owner !== job.owner ||
        state.sceneId !== job.sceneId ||
        state.layoutSignature !== job.layoutSignature ||
        state.revision !== job.revision ||
        state.userEditEpoch !== job.expectedUserEditEpoch ||
        !root.isConnected
      )
        return;
      const start = job.index,
        end = Math.min(state.nodeList.length, start + job.batchSize);
      for (; job.index < end; job.index++) {
        const node = state.nodeList[job.index],
          item = nodeOwners.get(node);
        let estimate;
        try {
          estimate = Number(job.estimateBlockSize(job.index, node));
        } catch {
          estimate = NaN;
        }
        if (!item || item.rootState !== state || !finiteSize(estimate)) {
          remove(root, 'invalid-estimate-update');
          return;
        }
        item.generation = job.generation;
        item.layoutSignature = job.layoutSignature;
        item.revision = job.revision;
        item.sourceRevision = job.revision;
        item.estimate = estimate;
        item.measuredSize = undefined;
        item.provisional = true;
        item.skipped = undefined;
        try {
          state.expectedSizeStyles.set(node, `${estimate}px`);
          mutateVisual(root, node, 'style', () => node.style.setProperty(SIZE_PROPERTY, `${estimate}px`));
          state.resizeObserver?.observe?.(node);
        } catch {
          remove(root, 'estimate-update-failed');
          return;
        }
      }
      metric({
        type: 'estimate-batch',
        root,
        sceneId: state.sceneId,
        start,
        end,
        total: state.nodeList.length,
        provisional: true,
      });
      if (job.index >= state.nodeList.length) {
        state.estimateJob = undefined;
        state.contextIncomplete = false;
        metric({
          type: 'estimates-updated',
          root,
          sceneId: state.sceneId,
          total: state.nodeList.length,
          layoutSignature: state.layoutSignature,
          revision: state.revision,
        });
        return;
      }
      schedule();
    };
    const schedule = () => {
      if (roots.get(root) !== state || state.generation !== job.generation) return;
      try {
        if (typeof requestIdle === 'function') {
          const id = requestIdle(run, { timeout: 250 });
          state.estimateJob = { kind: 'idle', id };
        } else {
          state.estimateJob = { ...defaultScheduleIdle(run) };
        }
      } catch {
        remove(root, 'estimate-schedule-failed');
      }
    };
    schedule();
    return true;
  }

  function markDirty(root, target, source = 'programmatic') {
    const state = roots.get(root);
    if (!state || state.disposed) return false;
    const node =
      paragraphFromNode(target, root) ||
      (target?.parentElement === root && target?.tagName === 'P' ? target : undefined);
    return node ? markNodeDirty(state, node, source) : false;
  }

  function diagnostics(root) {
    const state = roots.get(root);
    if (!state) return { enabled: false, optimizedBlocks: 0 };
    let verified = 0,
      skipped = 0,
      unknown = 0,
      dirty = 0;
    for (const node of state.nodes) {
      const item = nodeOwners.get(node);
      if (!item) continue;
      if (
        item.generation === state.generation &&
        item.layoutSignature === state.layoutSignature &&
        item.sourceRevision === state.revision &&
        item.measuredSize !== undefined &&
        !item.provisional
      )
        verified++;
      else if (item.generation === state.generation && item.skipped === true) skipped++;
      else unknown++;
      if (item.dirty) dirty++;
    }
    return {
      enabled: true,
      sceneId: state.sceneId,
      layoutSignature: state.layoutSignature,
      revision: state.revision,
      optimizedBlocks: state.optimizedCount,
      verifiedLogicalSizes: verified,
      skippedBlocks: skipped,
      provisionalBlocks: unknown,
      dirtyBlocks: dirty,
      estimatesPending: Boolean(state.estimateJob) || state.contextIncomplete,
      ...(suspendOnParagraphStructureChange ? { suspended: Boolean(state.suspended) } : {}),
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const root of [...roots.keys()]) remove(root, 'disposed');
  }

  return { sync, updateEstimates, markDirty, remove, dispose, diagnostics };
}

export const largeProseLayoutConstants = Object.freeze({
  minParagraphs: DEFAULT_MIN_PARAGRAPHS,
  idleBatchSize: DEFAULT_IDLE_BATCH_SIZE,
  blockAttribute: BLOCK_ATTRIBUTE,
  sizeProperty: SIZE_PROPERTY,
});
