// The hints section (package M1b-B, part A): one switch per rule with its explanation and its limits; the hints of the
// switched-on rules, grouped by rule, each with its rationale, a jump and the exceptions "here", "scene" and "project";
// a notice when a rule failed; and the list of hidden hints with a revocation for each decision. It draws only; the
// switches and the decisions are the model's and the session's. A repaint keeps the keyboard focus and the open
// explanations (M2-0); the hidden hints are a windowed list (M2-0).

import { PERSON_RULE_ID } from '../../language-engine/analysis/findings/person-switch.mjs';
import { analysisText } from './analysis-i18n.mjs';
import { describeDecision } from './decision-label.mjs';
import { createDecisionList } from './decision-list.mjs';
import { clearNode, element } from './dom-helpers.mjs';
import { reasonKey } from './query-support.mjs';
import { repaintKeepingState, sectionFallback } from './section-repaint.mjs';

/**
 * @param {object} options
 * @param {Document} options.document
 * @param {'de'|'en'} options.language
 * @param {import('./findings-vm.mjs').FindingsViewModel} options.model
 * @param {(sceneId: string) => string|null|undefined} options.textOf the current text of a scene (state of exceptions)
 * @param {(sceneId: string) => {chapterTitle: string, title: string}|undefined} [options.describeScene] names a scene
 * @param {(ruleId: string, on: boolean) => unknown} options.onSwitch
 * @param {(error: unknown) => void} options.onError
 * @param {Function} options.createWindowedList the host's list factory
 */
export function createFindingsSection({
  document: doc,
  language,
  model,
  textOf,
  describeScene,
  onSwitch,
  onError,
  createWindowedList,
}) {
  const t = (key, params) => analysisText(key, language, params);
  const run = (action) => Promise.resolve().then(action).catch(onError);
  const button = (key, onClick, focusKey) =>
    element(doc, 'button', {
      className: 'analysis-secondary',
      text: t(key),
      attrs: focusKey === undefined ? undefined : { 'data-focus-key': focusKey },
      on: { click: onClick },
    });
  const root = element(doc, 'section', { className: 'analysis-findings' });
  const notice = element(doc, 'p', { className: 'analysis-notice', attrs: { role: 'status' } });
  const rules = element(doc, 'div', { className: 'analysis-rules' });
  const groups = element(doc, 'div', { className: 'analysis-finding-groups' });
  const more = element(doc, 'button', {
    className: 'analysis-secondary',
    attrs: { type: 'button', hidden: true },
    on: { click: () => run(() => model.loadMore()) },
  });
  const hiddenHeading = element(doc, 'h3', { className: 'analysis-subheading' });
  const hiddenNone = element(doc, 'p', { className: 'analysis-muted', text: t('find.hiddenNone') });
  const hiddenRow = (item) => {
    const ruleTitle = item.ruleId ? analysisText(`rule.${item.ruleId}.title`, language) : '';
    const revokeButton = element(doc, 'button', {
      className: 'analysis-secondary',
      text: t('rep.revoke'),
      attrs: { 'data-focus-key': `hidden:${item.id}` },
      on: {
        click: () => {
          // Some activation methods do not move DOM focus. Retain the action's origin before removing its row.
          revokeButton.focus({ preventScroll: true });
          return run(() => model.revoke(item.id));
        },
      },
    });
    return element(doc, 'div', { className: 'analysis-decision' }, [
      element(doc, 'span', { text: describeDecision({ ...item, ruleTitle }, language, describeScene) }),
      item.reason ? element(doc, 'span', { className: 'analysis-muted', text: item.reason }) : false,
      revokeButton,
    ]);
  };
  const hiddenRows = createDecisionList({
    document: doc,
    language,
    createWindowedList,
    renderRow: hiddenRow,
    keyFor: (item) => item.id,
    fallback: () => sectionFallback(root),
  });
  const hidden = element(doc, 'div', { className: 'analysis-hidden-hints' }, [
    hiddenHeading,
    hiddenNone,
    hiddenRows.element,
  ]);
  root.append(notice, rules, groups, more, hidden);

  /**
   * Status line: a switch-off notice, every state that is not a plain result (unavailable, outdated, updating, incomplete, with
   * its reason), the rules that failed or cannot read yet, the counts of the answer, or nothing. A list is never silent about
   * why it is empty or short.
   */
  function noticeText(state) {
    if (state.notice) return t(state.notice);
    if (state.phase === 'off') return t('find.off');
    if (state.phase === 'disabled') return t('find.rulesOff');
    if (state.phase === 'loading') return t('rep.loading');
    const parts = [];
    if (['unavailable', 'stale', 'updating', 'unsupported'].includes(state.phase))
      parts.push(t(`find.phase.${state.phase}`, { reason: t(reasonKey(state.reason)) }));
    if (
      state.phase === 'partial' &&
      state.reason &&
      state.reason !== 'detector-failed' &&
      state.reason !== 'invalid-finding'
    )
      parts.push(t('find.phase.partial', { reason: t(reasonKey(state.reason)) }));
    if (state.failed > 0 || state.reason === 'detector-failed') {
      parts.push(t('find.ruleFailed', { count: Math.max(1, state.failed) }));
    }
    if (state.meta?.rulesUnavailable) parts.push(t('find.rulesUnavailable', { count: state.meta.rulesUnavailable }));
    if (state.phase === 'current' && state.items.length === 0) parts.push(t('find.none'));
    if (state.meta?.hidden) parts.push(t('find.hidden', { count: state.meta.hidden }));
    if (state.meta?.rejected) parts.push(t('find.rejected', { count: state.meta.rejected }));
    return parts.join(' · ');
  }

  function paintItem(item) {
    const person = item.ruleId === PERSON_RULE_ID;
    const quote = person ? item.anchor.prefix + item.quote + item.anchor.suffix : item.quote;
    const decide = (scope, generic) => run(() => person ? model.reviewPersonSwitch(item, scope, textOf) : generic());
    return element(doc, 'div', { className: 'analysis-finding' }, [
      element(doc, 'p', { text: item.rationale }),
      element(doc, 'p', { className: 'analysis-muted', text: `„${quote}“` }),
      button('rep.jump', () => run(() => model.jump(item.index)), `item:${item.index}:jump`),
      button(person ? 'person.here' : 'rep.here', () => decide('occurrence', () => model.exceptHere(item.index, textOf)), `item:${item.index}:here`),
      button(person ? 'person.scene' : 'rep.scene', () => decide('scene', () => model.exceptScene(item.index)), `item:${item.index}:scene`),
      button('rep.project', () => decide('project', () => model.exceptProject(item.index)), `item:${item.index}:project`),
    ]);
  }

  function paintHidden() {
    const list = model.hiddenHints(textOf);
    hiddenHeading.textContent = t('find.hiddenHeading', { count: list.length });
    hiddenNone.hidden = list.length > 0;
    hiddenRows.update(list);
  }

  function paintContent() {
    const state = model.state;
    notice.textContent = noticeText(state);
    clearNode(rules);
    clearNode(groups);
    for (const rule of model.rules(language)) {
      const input = element(doc, 'input', {
        attrs: { type: 'checkbox', checked: rule.on, 'data-focus-key': `rule-switch:${rule.ruleId}` },
        props: { checked: rule.on },
        on: { change: (event) => run(() => onSwitch(rule.ruleId, event.target.checked)) },
      });
      rules.append(
        element(doc, 'div', { className: 'analysis-rule' }, [
          element(doc, 'label', { className: 'analysis-field' }, [input, element(doc, 'span', { text: rule.title })]),
          element(doc, 'details', { attrs: { 'data-disclosure-key': `rule:${rule.ruleId}` } }, [
            element(doc, 'summary', {
              text: t('find.explain'),
              attrs: { 'data-focus-key': `rule-explain:${rule.ruleId}` },
            }),
            element(doc, 'p', { text: rule.explain }),
            element(doc, 'p', { className: 'analysis-limits', text: `${t('find.limits')}: ${rule.limits}` }),
          ]),
        ])
      );
      const items = state.items.filter((item) => item.ruleId === rule.ruleId);
      if (items.length === 0) continue;
      groups.append(element(doc, 'h3', { className: 'analysis-subheading', text: rule.title }));
      for (const item of items) groups.append(paintItem(item));
    }
    const rest = Math.max(0, (state.total ?? 0) - state.items.length);
    more.hidden = !(state.nextCursor && rest > 0);
    more.textContent = t('list.more', { count: rest, shown: state.items.length, total: state.total });
    paintHidden();
  }

  /** Repaints the section; the keyboard focus and the open explanations survive it (M2-0). */
  function paint() {
    repaintKeepingState(root, paintContent);
  }

  const unsubscribe = model.subscribe(paint);
  paint();
  return {
    element: root,
    dispose() {
      unsubscribe();
      hiddenRows.dispose();
      clearNode(root);
    },
  };
}
