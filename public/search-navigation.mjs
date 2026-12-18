import { editorMapping } from './editor-mapping.mjs';
import { createEditorSearch } from './editor-search.mjs';
import { hasSearchGraphemeRange } from './search-matcher.mjs';

export {
  findSearchRanges,
  findTextMatches,
  foldSearchText,
  hasSearchGraphemeRange,
} from './search-matcher.mjs';
export { createEditorSearch } from './editor-search.mjs';

/** Runtime-only CSS Highlights for search and review navigation. Never edits editor DOM. */
export function createSearchHighlighter({
  editor,
  highlights = globalThis.CSS?.highlights,
  HighlightClass = globalThis.Highlight,
  MutationObserverImpl = globalThis.MutationObserver,
  maxVisibleRanges = 250,
  viewport,
  getVisibleTextRange,
  onInvalidate,
} = {}) {
  if (!editor) throw new TypeError('An editor root is required.');
  let findingRange;
  let activeController;
  const controllers = new Map();

  function controllerFor(root) {
    let controller = controllers.get(root);
    if (!controller) {
      controller = createEditorSearch({
        editor: root,
        highlights,
        HighlightClass,
        MutationObserverImpl,
        maxVisibleRanges,
        viewport,
        getVisibleTextRange,
        onInvalidate,
      });
      controllers.set(root, controller);
    }
    activeController = controller;
    return controller;
  }

  function setFinding(range) {
    if (!highlights || !HighlightClass) return;
    if (!range) {
      highlights.delete('draftbound-finding');
      return;
    }
    const highlight = new HighlightClass();
    highlight.add(range);
    highlights.set('draftbound-finding', highlight);
  }

  function applySearch(query, currentIndex = 0, root = editor, options = {}) {
    const controller = controllerFor(root);
    const result = controller.searchSync(query, { currentIndex, options });
    return { count: result.count, ranges: result.ranges, currentIndex: result.currentIndex };
  }

  function selectSearchMatch(index) {
    return activeController?.select(index) ?? -1;
  }

  function applyFinding(range) {
    findingRange = range;
    setFinding(range);
  }

  function clearSearch() {
    for (const controller of controllers.values()) controller.searchSync('');
    activeController = controllers.get(editor);
  }

  function clearFinding() {
    findingRange = undefined;
    setFinding(undefined);
  }

  function clear() {
    clearSearch();
    clearFinding();
  }

  function dispose() {
    for (const controller of controllers.values()) controller.dispose();
    controllers.clear();
    activeController = undefined;
    clearFinding();
  }

  return {
    applySearch,
    selectSearchMatch,
    applyFinding,
    clearSearch,
    clearFinding,
    clear,
    dispose,
    get searchRanges() {
      return activeController?.ranges ?? [];
    },
    get findingRange() {
      return findingRange;
    },
  };
}

/** Resolve scene-local UTF-16 offsets against the exact rendered scene, including rich text. */
export function sceneFindingRange(editor, sceneId, start, end, expectedSource, { renderedSceneId } = {}) {
  if (
    !editor ||
    typeof sceneId !== 'string' ||
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start
  )
    return undefined;
  const scene =
    renderedSceneId === sceneId
      ? editor
      : [...editor.querySelectorAll('section[data-scene-id]')].find((node) => node.dataset.sceneId === sceneId);
  if (!scene) return undefined;
  const mapping = editorMapping(scene);
  if (
    end > mapping.text.length ||
    !hasSearchGraphemeRange(mapping.text, start, end) ||
    typeof expectedSource !== 'string' ||
    mapping.text.slice(start, end).replaceAll('\u00a0', ' ') !== expectedSource.replaceAll('\u00a0', ' ')
  )
    return undefined;
  return mapping.range(start, end);
}
