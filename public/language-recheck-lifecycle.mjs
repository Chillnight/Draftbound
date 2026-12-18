export function sceneHasNonWhitespaceRuns(scene) {
  for (const block of Array.isArray(scene?.blocks) ? scene.blocks : []) {
    for (const run of Array.isArray(block?.runs) ? block.runs : []) {
      if (typeof run?.text === 'string' && /\S/u.test(run.text)) return true;
    }
  }
  return false;
}

/** Revisit a long scene after deliberate caret navigation, even without a text edit.
 * The existing scene queue owns all identity, visibility and revision checks.
 */
export function installCaretRecheck(editor, { read, request, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const keys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
  let pending;
  const cancel = () => {
    if (pending !== undefined) clearTimer(pending);
    pending = undefined;
  };
  const navigate = (event) => {
    if (
      !event.isTrusted ||
      event.isComposing ||
      event.shiftKey ||
      (event.type === 'pointerup' ? event.button !== 0 : !keys.has(event.key))
    )
      return;
    cancel();
    const state = read();
    if (!state?.owner) return;
    pending = setTimer(() => {
      pending = undefined;
      const current = read();
      if (
        current?.owner !== state.owner ||
        current.generation !== state.generation ||
        current.sceneId !== state.sceneId ||
        !current.ready
      )
        return;
      request(state.owner);
    }, 180);
  };
  const events = { pointerup: navigate, keyup: navigate, input: cancel, compositionstart: cancel, focusout: cancel };
  for (const [type, handler] of Object.entries(events)) editor.addEventListener(type, handler);
  return () => {
    cancel();
    for (const [type, handler] of Object.entries(events)) editor.removeEventListener(type, handler);
  };
}

function isCurrentActiveScene(state, owner) {
  if (!state || !owner || state.owner !== owner || state.projectId !== owner.id) return false;
  const { scene, sceneId, activeSceneId, root, editor } = state;
  if (!sceneId || sceneId !== activeSceneId || scene?.id !== sceneId) return false;
  if (state.visible !== true || state.inlineChecks === false || !sceneHasNonWhitespaceRuns(scene)) return false;
  if (!editor?.isConnected || !root?.isConnected) return false;
  if (root === editor) return state.writingMode === 'scenes';
  return root.dataset?.sceneId === sceneId && typeof editor.contains === 'function' && editor.contains(root);
}

export function createActiveSceneRecheckQueue({ readState, schedule, defer = queueMicrotask } = {}) {
  if (typeof readState !== 'function' || typeof schedule !== 'function' || typeof defer !== 'function') {
    throw new TypeError('A recheck queue needs readState, schedule, and defer functions.');
  }

  let queued = false;
  let pending;

  const flush = () => {
    queued = false;
    const request = pending;
    pending = undefined;
    if (!request) return false;
    const state = readState();
    if (!isCurrentActiveScene(state, request.owner)) return false;
    return schedule(request.owner, {
      sceneId: state.sceneId,
      scene: state.scene,
      blocks: state.scene.blocks,
      root: state.root,
      writingMode: state.writingMode,
      generation: state.generation,
    });
  };

  return {
    request(owner) {
      if (!owner) return false;
      const current = readState({ ownerOnly: true });
      if (current?.owner !== owner || current?.projectId !== owner.id) return false;
      pending = { owner };
      if (!queued) {
        queued = true;
        defer(flush);
      }
      return true;
    },
    invalidate() {
      pending = undefined;
      return true;
    },
    flush,
  };
}
