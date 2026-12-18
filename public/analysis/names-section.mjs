// Names section: the name-check hints of the project, grouped by name, with their places. It draws what NameHintsView
// built and decides nothing itself. A place is a button; pressing it asks the controller to jump there, and the
// controller's navigator checks the place against the text first (a changed place moves nothing). The groups are a
// windowed list of the host (M2-0). While the analysis index is being built and no hint is there, the section says that
// the names are checked (status 'pending', M2-0). A repaint keeps the keyboard focus (M2-0); the focus keys name a name and a
// place by their identity, not by their position in the list (review M1).

import { analysisText } from './analysis-i18n.mjs';
import { element } from './dom-helpers.mjs';
import { createListFocusKeeper, repaintKeepingState, sectionFallback } from './section-repaint.mjs';

const ROW_HEIGHT = 140;
const MAX_HEIGHT = 'min(50vh, 420px)';

/**
 * @typedef {Object} NamesSection
 * @property {HTMLElement} element
 * @property {(result: {status:string, groups:object[], truncated:boolean, total?:number}) => void} render
 * @property {() => void} dispose
 */

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {(anchor: object) => void} options.onJump asks for the jump to a place (the controller checks it)
 * @param {(sceneId: string) => ({chapterTitle?: string, title?: string}|undefined)} options.describeScene
 * @param {Function} options.createWindowedList the host's list factory
 * @returns {NamesSection}
 */
export function createNamesSection({ document: doc, language, onJump, describeScene, createWindowedList }) {
  const root = element(doc, 'div', { className: 'analysis-names' });
  const head = element(doc, 'div', { className: 'analysis-names-head' });
  const listHost = element(doc, 'div', { className: 'analysis-names-list' });
  const foot = element(doc, 'div', { className: 'analysis-names-foot' });
  root.append(head, listHost, foot);
  const keeper = createListFocusKeeper({ document: doc, container: listHost, fallback: () => sectionFallback(root) });
  const list = createWindowedList({
    container: listHost,
    items: [],
    renderItem: (group) => groupNode(doc, group, { language, onJump, describeScene }),
    keyFor: (group) => group.groupId,
    estimateHeight: ROW_HEIGHT,
    maxHeight: MAX_HEIGHT,
    onRangeChange: () => keeper.settle(),
  });
  const end = element(doc, 'p', { className: 'analysis-muted analysis-list-end', attrs: { hidden: true } });

  /** Draws the answer; the groups go through the windowed list, the notes around it stay in the section. */
  function paintResult(result) {
    const groups = result.groups;
    const headNodes = [
      element(doc, 'h2', { className: 'analysis-heading', text: analysisText('section.names', language) }),
      element(doc, 'p', { className: 'analysis-muted', text: analysisText('names.intro', language) }),
    ];
    if (result.status === 'partial')
      headNodes.push(
        element(doc, 'p', { className: 'analysis-warning', text: analysisText('names.partial', language) })
      );
    if (groups.length === 0) {
      const key = result.status === 'pending' ? 'names.checking' : 'names.empty';
      headNodes.push(element(doc, 'p', { className: 'analysis-muted', text: analysisText(key, language) }));
    }
    head.replaceChildren(...headNodes);
    keeper.remember();
    list.update(groups);
    const footNodes = [];
    if (result.truncated) {
      footNodes.push(
        element(doc, 'p', {
          className: 'analysis-muted',
          text: analysisText('names.truncated', language, { count: result.total }),
        })
      );
    }
    end.hidden = groups.length === 0;
    end.textContent = groups.length > 0 ? analysisText('list.end', language, { count: groups.length }) : '';
    foot.replaceChildren(...footNodes, end);
  }

  return {
    element: root,
    render(result) {
      repaintKeepingState(root, () => paintResult(result));
    },
    dispose() {
      list.dispose();
      root.replaceChildren();
    },
  };
}

/**
 * One group: its heading, its count, its variants and its places (one button each). A place's focus key is built from the
 * group's id and the place's own identity (scene, position in the scene, ordinal), so it does not change when other names move.
 */
function groupNode(doc, group, { language, onJump, describeScene }) {
  const heading =
    group.status === 'proposal'
      ? analysisText('names.proposal', language, { canonical: group.canonical })
      : analysisText('names.unresolved', language);
  const section = element(doc, 'section', { className: 'analysis-group', attrs: { 'data-status': group.status } });
  section.append(
    element(doc, 'h3', { text: heading }),
    element(doc, 'p', {
      className: 'analysis-muted',
      text: analysisText('names.count', language, { count: group.count }),
    })
  );
  const variants = element(doc, 'ul', { className: 'analysis-variants' });
  for (const variant of group.variants) {
    variants.append(
      element(doc, 'li', {}, [
        element(doc, 'span', { className: 'analysis-value', text: variant.form }),
        ' ',
        element(doc, 'span', {
          className: 'analysis-muted',
          text: analysisText('names.variant', language, { count: variant.count }),
        }),
        variant.replacement === null
          ? null
          : element(doc, 'span', {
              className: 'analysis-muted',
              text: ` ${analysisText('names.replace', language, { replacement: variant.replacement })}`,
            }),
      ])
    );
  }
  const places = element(doc, 'ul', { className: 'analysis-places' });
  for (const anchor of group.anchors) {
    const scene = describeScene(anchor.sceneId);
    const place = [scene?.chapterTitle, scene?.title].filter(Boolean).join(' · ');
    places.append(
      element(doc, 'li', {}, [
        element(doc, 'button', {
          className: 'analysis-name-place',
          text: anchor.quote,
          attrs: {
            type: 'button',
            'aria-label': `${anchor.quote} – ${place}`.trim(),
            'data-focus-key': `place:${group.groupId}:${anchor.sceneId}:${anchor.start}:${anchor.ordinal}`,
          },
          on: { click: () => onJump(anchor) },
        }),
        element(doc, 'span', { className: 'analysis-muted', text: ` ${place}` }),
      ])
    );
  }
  section.append(variants, places);
  return section;
}
