// Glue between the navigator and the editor of the app: which element shows a scene, and how a span of a scene is
// selected (the same route as the existing jumps). This is the only part of the panel that reads the editor's DOM; the
// navigator behind it stays a plain class.

import { verifyOccurrence } from '../../language-engine/analysis/anchors.mjs';
import { OccurrenceNavigator } from './occurrence-navigator.mjs';

/**
 * @param {object} deps
 * @param {Document} deps.document
 * @param {(root:Element, options?:object)=>{text:string, range:(start:number,end:number)=>Range|null, position:(node:Node,offset:number)=>number|undefined}} deps.editorMapping
 * @param {()=>()=>boolean} [deps.beginEditorNavigation] starts a navigation shared with search and review
 * @param {(range:Range, isCurrent:()=>boolean)=>void} [deps.revealSelection] reveals the selected text in the paper viewport
 * @param {()=>object|undefined} deps.getProject
 * @param {()=>{id:string}|undefined} deps.getScene
 * @param {(chapterId:string, sceneId:string)=>void} deps.openScene
 * @param {(sceneId:string)=>string|null} deps.readSceneText
 * @param {(sceneId:string)=>string} deps.chapterIdOf
 * @param {(state:string)=>void} [deps.onUnreachable] the reason a deferred jump could not finish
 * @param {(place:object)=>void} [deps.onReachable] a place selected successfully in the editor
 */
export function createEditorBridge({
  document: doc,
  editorMapping,
  beginEditorNavigation,
  revealSelection,
  getProject,
  getScene,
  openScene,
  readSceneText,
  chapterIdOf,
  onUnreachable,
  onReachable,
}) {
  /** The element that shows a scene in the editor, or null when the editor does not show it (for instance the book view). */
  function sceneRoot(sceneId) {
    const editor = doc.querySelector('#editor');
    if (!editor) return null;
    if (getProject()?.writingMode === 'scenes') return getScene()?.id === sceneId ? editor : null;
    return [...editor.querySelectorAll('[data-scene-id]')].find((node) => node.dataset.sceneId === sceneId) ?? null;
  }

  /** Selects a span of a scene in the editor and brings it into view. */
  function selectRange(sceneId, start, end, place, isCurrent) {
    const root = sceneRoot(sceneId);
    if (!root) return false;
    const mapping = editorMapping(root);
    if (verifyOccurrence(mapping.text, place) !== 'current') {
      // Older rendered snapshots can contain ordinary spaces at the same offsets.
      const rendered = {
        ...place,
        prefix: place.prefix.replaceAll('\u00a0', ' '),
        quote: place.quote.replaceAll('\u00a0', ' '),
        suffix: place.suffix.replaceAll('\u00a0', ' '),
      };
      if (verifyOccurrence(mapping.text, rendered) !== 'current') return false;
    }
    const range = mapping.range(start, end);
    const selection = doc.defaultView?.getSelection?.();
    if (
      !range ||
      !selection ||
      mapping.position(range.startContainer, range.startOffset) !== start ||
      mapping.position(range.endContainer, range.endOffset) !== end
    )
      return false;
    selection.removeAllRanges();
    selection.addRange(range);
    const editor = doc.querySelector('#editor');
    editor?.focus({ preventScroll: true });
    if (revealSelection) {
      revealSelection(
        range,
        () =>
          isCurrent() && doc.activeElement === editor && selection.rangeCount === 1 && selection.getRangeAt(0) === range
      );
    } else {
      (range.startContainer.parentElement || root).scrollIntoView?.({ block: 'center' });
    }
    return true;
  }

  const navigator = new OccurrenceNavigator({
    beginNavigation: beginEditorNavigation,
    readSceneText,
    isSceneRendered: (sceneId) => sceneRoot(sceneId) !== null,
    openScene,
    selectRange,
    chapterIdOf,
    onUnreachable: (_place, state) => onUnreachable?.(state),
    onReachable,
  });
  return { navigator, sceneRoot };
}
