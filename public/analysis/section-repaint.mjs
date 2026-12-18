// Keeps the keyboard focus and the open explanations of a section across a repaint (M2-0). A repaint rebuilds the elements of
// the section: a control that still exists (same `data-focus-key`) gets the focus back, an explanation that was open (same
// `data-disclosure-key`) opens again. A focus outside the section is left alone. When the focused control is gone, the focus
// goes to the heading of the section, or to the section element itself when it has no heading.
// A windowed list draws its rows in the next animation frame (review B1). `createListFocusKeeper` keeps the focus through that
// rebuild: the list calls `settle()` from its onRangeChange callback, after the rows are in place and without a timer.

const HEADING_SELECTOR = '.analysis-heading';

/** True when `node` is `root` or one of its descendants (works for the panel's stub and the browser alike). */
function isWithin(node, root) {
  for (let current = node; current; current = current.parentNode) if (current === root) return true;
  return false;
}

/** The control below `root` that carries `key` as its focus key, if it still exists. */
function findByKey(root, key) {
  if (key === null || key === undefined) return undefined;
  return [...root.querySelectorAll('[data-focus-key]')].find((node) => node.getAttribute('data-focus-key') === key);
}

/** Where the focus goes when its control is gone: the heading of the section, or the section element when it has none. */
export function sectionFallback(root) {
  return root.querySelector(HEADING_SELECTOR) ?? root;
}

/** Moves the focus to a fallback node; it is made focusable first (a heading or a section element has no tab stop). */
function focusFallback(node) {
  node.setAttribute('tabindex', '-1');
  node.focus({ preventScroll: true });
}

/**
 * Repaints a section: `paint` rebuilds the content of `root`. Focus and open explanations are carried over by their keys.
 * @param {HTMLElement} root the section element
 * @param {() => void} paint rebuilds the content of root
 */
export function repaintKeepingState(root, paint) {
  const doc = root.ownerDocument;
  const focusedBefore = doc.activeElement;
  const focusWasInside = isWithin(focusedBefore, root);
  const focusKey = focusWasInside ? focusedBefore.getAttribute('data-focus-key') : null;
  const openKeys = new Set(
    [...root.querySelectorAll('details[data-disclosure-key]')]
      .filter((node) => node.getAttribute('open') !== null)
      .map((node) => node.getAttribute('data-disclosure-key'))
  );
  paint();
  for (const node of root.querySelectorAll('details[data-disclosure-key]')) {
    if (openKeys.has(node.getAttribute('data-disclosure-key'))) node.setAttribute('open', '');
  }
  // A focus inside a windowed list may still be in place here; the list draws later and settles it (createListFocusKeeper).
  if (!focusWasInside || isWithin(focusedBefore, root)) return;
  const control = findByKey(root, focusKey);
  if (control) control.focus({ preventScroll: true });
  else focusFallback(sectionFallback(root));
}

/**
 * Keeps the focus of a windowed list through its asynchronous rebuild (review B1). The list draws its rows in the next animation
 * frame, so a focused row may leave the document after the repaint has returned. `remember()` runs before each update and notes a
 * focus inside the list. `settle()` runs from the list's onRangeChange callback, which the list calls after it has placed its rows
 * and before its own focus restore. A focus that the rebuild took goes to the control with the same key, else to the fallback. A
 * focus that moved elsewhere in the meantime is not taken.
 * @param {{document: Document, container: HTMLElement, fallback: () => HTMLElement}} options
 */
export function createListFocusKeeper({ document: doc, container, fallback }) {
  let remembered = null;
  return {
    remember() {
      const focused = doc.activeElement;
      remembered = isWithin(focused, container) ? { node: focused, key: focused.getAttribute('data-focus-key') } : null;
    },
    settle() {
      const snapshot = remembered;
      remembered = null;
      if (!snapshot) return;
      const current = doc.activeElement;
      const taken = !current || current === doc.body || (current === snapshot.node && !isWithin(current, container));
      if (!taken) return;
      const control = findByKey(container, snapshot.key);
      if (control) control.focus({ preventScroll: true });
      else focusFallback(fallback());
    },
  };
}
