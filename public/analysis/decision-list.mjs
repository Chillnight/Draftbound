// A list of decisions (the hidden clusters and words of the repetition section, the hidden hints of the findings section) as
// a windowed list. The host's list factory draws only the rows in view; the rows keep their buttons, so the list is operated
// with the keyboard. A closing line after the list names its length. The rows are drawn by the caller. When a row leaves the
// list while it has the focus, the focus goes to the section's fallback (M2-0, review B1).

import { analysisText } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { createListFocusKeeper } from './section-repaint.mjs';

const ROW_HEIGHT = 56;
const MAX_HEIGHT = 'min(40vh, 360px)';

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {Function} options.createWindowedList the host's list factory
 * @param {(item: object) => HTMLElement} options.renderRow draws one entry, its buttons included
 * @param {(item: object) => string} options.keyFor the stable key of an entry
 * @param {() => HTMLElement} options.fallback where the focus goes when its row is gone (the section's heading or element)
 * @returns {{element: HTMLElement, update: (items: object[]) => void, dispose: () => void}}
 */
export function createDecisionList({ document: doc, language, createWindowedList, renderRow, keyFor, fallback }) {
  const host = element(doc, 'div', { className: 'analysis-decision-list' });
  const rows = element(doc, 'div', { className: 'analysis-decision-rows' });
  const end = element(doc, 'p', { className: 'analysis-muted analysis-list-end', attrs: { hidden: true } });
  host.append(rows, end);
  const keeper = createListFocusKeeper({ document: doc, container: rows, fallback });
  let windowed = null;
  return {
    element: host,
    update(items) {
      keeper.remember();
      if (windowed) windowed.update(items);
      else
        windowed = createWindowedList({
          container: rows,
          items,
          renderItem: renderRow,
          keyFor,
          estimateHeight: ROW_HEIGHT,
          maxHeight: MAX_HEIGHT,
          onRangeChange: () => keeper.settle(),
        });
      end.hidden = items.length === 0;
      end.textContent = items.length > 0 ? analysisText('list.end', language, { count: items.length }) : '';
    },
    dispose() {
      windowed?.dispose();
      windowed = null;
    },
  };
}
