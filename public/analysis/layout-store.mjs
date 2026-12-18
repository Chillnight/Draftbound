// Per-project presentation preferences in localStorage. Legacy dock preferences have no window geometry.
import { validWordVisibility } from './word-visibility.mjs';

export const LAYOUT_KEY_PREFIX = 'draftbound-analysis-layout:';
export const SECTIONS = Object.freeze([
  'overview', 'workComparison', 'words', 'ngrams', 'repetition', 'rhythm', 'style', 'compass', 'findings', 'names', 'dialogs', 'voices',
]);
export const DEFAULT_LAYOUT = Object.freeze({ section:'overview', popupBounds:null });

export function normalizeLayout(value) {
  const source = value && typeof value === 'object' ? value : {};
  const candidate = source.popupBounds;
  let popupBounds = null;
  if (candidate && [candidate.x, candidate.y, candidate.width, candidate.height].every(Number.isFinite) &&
      candidate.x >= 0 && candidate.y >= 0 && candidate.width > 0 && candidate.height > 0) {
    const {x,y,width,height} = candidate;
    popupBounds = {x,y,width,height};
  }
  return {
    section: SECTIONS.includes(source.section) ? source.section : DEFAULT_LAYOUT.section,
    popupBounds,
    ...(validWordVisibility(source.wordVisibility) ? { wordVisibility: source.wordVisibility } : {}),
  };
}

export function readLayout(storage, projectId) {
  try {
    const raw = storage?.getItem(LAYOUT_KEY_PREFIX + projectId);
    return normalizeLayout(raw ? JSON.parse(raw) : undefined);
  } catch {
    return normalizeLayout(undefined);
  }
}

export function writeLayout(storage, projectId, layout) {
  try {
    storage?.setItem(LAYOUT_KEY_PREFIX + projectId, JSON.stringify(normalizeLayout(layout)));
    return true;
  } catch {
    return false;
  }
}
