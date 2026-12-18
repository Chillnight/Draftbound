// Coordinates the cache and large-prose controller around the same visible editor roots.
// Layout is always bound first; cache observation is removed before layout cleanup.
export function createEditorOptimizationLifecycle({
  inputCache,
  layout,
  getProject,
  getMode,
  getView,
  getEditor,
  getSceneId,
  isPageView,
} = {}) {
  let active;
  let generation = 0;

  function rootsFor(editor, mode) {
    if (mode === 'scenes') {
      const sceneId = getSceneId?.();
      return sceneId ? [{ root: editor, sceneId }] : [];
    }
    if (mode === 'chapter') {
      return [...(editor?.querySelectorAll?.(':scope > section.chapter-scene[data-scene-id]') || [])]
        .map((root) => ({ root, sceneId: root.dataset.sceneId }))
        .filter((item) => !!item.sceneId);
    }
    return [];
  }

  function isSameBinding(project, mode, editor, roots) {
    if (
      !active ||
      active.project !== project ||
      active.mode !== mode ||
      active.editor !== editor ||
      active.roots.length !== roots.length
    )
      return false;
    for (let index = 0; index < roots.length; index++) {
      const item = roots[index],
        prior = active.roots[index];
      const stats = inputCache?.stats?.(item.root);
      if (
        prior.root !== item.root ||
        prior.sceneId !== item.sceneId ||
        !item.root?.isConnected ||
        (prior.cacheGeneration === null ? !!stats?.bound : !stats?.bound || stats.generation !== prior.cacheGeneration)
      )
        return false;
    }
    return true;
  }

  function unbind(reason = 'unbind') {
    inputCache?.unbindAll?.(reason);
    layout?.unbindAll?.(reason);
    active = undefined;
    generation++;
  }

  function bind() {
    const project = getProject?.();
    const mode = getMode?.();
    const editor = getEditor?.();
    if (!project || getView?.() !== 'manuscript' || !editor || !['scenes', 'chapter'].includes(mode)) {
      unbind(mode === 'book' ? 'book-mode' : 'editor-not-visible');
      return { enabled: false, reason: mode === 'book' ? 'book-mode' : 'editor-not-visible' };
    }
    const roots = rootsFor(editor, mode);
    if (!roots.length) {
      unbind('no-editor-roots');
      return { enabled: false, reason: 'no-editor-roots' };
    }
    if (isSameBinding(project, mode, editor, roots))
      return { enabled: true, reason: 'already-bound', generation: active.generation };

    unbind('editor-owner-or-root-changed');
    try {
      const layoutResult = isPageView?.() ? undefined : layout?.bindRendered?.(editor);
      const boundRoots = [];
      for (const item of roots) {
        const bound = inputCache?.bind?.(item.root, { owner: project, sceneId: item.sceneId }) === true;
        const stats = inputCache?.stats?.(item.root);
        boundRoots.push({ ...item, cacheGeneration: bound && stats?.bound ? stats.generation : null });
      }
      active = { project, mode, editor, roots: boundRoots, generation: ++generation };
      if (boundRoots.some((item) => item.cacheGeneration === null)) {
        // Any unavailable observer leaves the canonical full-codec path available.
        return { enabled: false, reason: 'cache-bind-incomplete', generation: active.generation, layoutResult };
      }
      return { enabled: true, reason: 'bound', generation: active.generation, layoutResult };
    } catch {
      unbind('bind-failed');
      return { enabled: false, reason: 'bind-failed' };
    }
  }

  function stats() {
    return { bound: !!active, generation, roots: active?.roots.length || 0, mode: active?.mode };
  }

  return { bind, unbind, stats };
}
