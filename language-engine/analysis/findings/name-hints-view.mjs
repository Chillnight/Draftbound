// Name hints in the analysis view (W8-A-04, rule DB-NAME-0001). The hints come from the existing name check
// (name-consistency.mjs, passed on by the language client). This module only groups them, anchors them in the scene
// text and reads the spans; it decides nothing about names, changes no hint and keeps no state between calls.
// Browser-safe: no DOM, no file system, no Electron (architecture 4.3, H3).

import { captureAnchor } from '../anchors.mjs';

export const NAME_HINT_RULE_ID = 'DB-NAME-0001';
/** Most hints one view shows; more are cut and the result says so (`truncated`). */
export const MAX_NAME_HINTS = 2000;

const SEVERITIES = Object.freeze(['suggestion', 'info']);

/**
 * Port: the hints of one scene as the language client holds them (`getNameHints(sceneId)`).
 * @typedef {Object} NameHintSource
 * @property {(sceneId:string)=>Array<object>} getNameHints
 */

/**
 * A place of a hint: its content anchor (quote, context, ordinal) and the span in the scene text (UTF-16).
 * @typedef {Object} NameAnchor
 * @property {string} sceneId @property {string} quote @property {string} prefix @property {string} suffix
 * @property {number} ordinal @property {number} start @property {number} end
 * @property {string|null} replacement @property {'suggestion'|'info'} severity
 */

/**
 * @typedef {Object} NameGroup
 * @property {string} groupId
 * @property {'proposal'|'unresolved'} status 'proposal': the check names a spelling; 'unresolved': it does not
 * @property {string|null} canonical the suggested spelling (most frequent replacement), null when unresolved
 * @property {number} count places of the group
 * @property {{form:string, count:number, replacement:string|null}[]} variants
 * @property {NameAnchor[]} anchors in scene order, then text order
 */

/**
 * @typedef {Object} NameHintsResult
 * @property {'current'|'partial'} status `partial`: a scene could not be read from the check
 * @property {NameGroup[]} groups largest group first
 * @property {number} total places in all groups
 * @property {boolean} truncated more hints than MAX_NAME_HINTS
 */

export class NameHintsView {
  #source;
  #readSceneText;

  /**
   * @param {object} deps
   * @param {NameHintSource} deps.source the name check of the project
   * @param {(sceneId:string)=>string|null} deps.readSceneText canonical text of a scene, null if it does not exist
   */
  constructor({ source, readSceneText } = {}) {
    if (typeof source?.getNameHints !== 'function') throw new TypeError('E_ANALYSIS_INVALID:source');
    if (typeof readSceneText !== 'function') throw new TypeError('E_ANALYSIS_INVALID:readSceneText');
    this.#source = source;
    this.#readSceneText = readSceneText;
  }

  /**
   * Groups the hints of the given scenes. The scene order is the order given (duplicates are read once).
   * @param {string[]} sceneIds
   * @returns {NameHintsResult}
   */
  build(sceneIds) {
    const rank = new Map();
    for (const id of Array.isArray(sceneIds) ? sceneIds : []) {
      if (typeof id === 'string' && !rank.has(id)) rank.set(id, rank.size);
    }
    const collected = [];
    let partial = false;
    let truncated = false;
    for (const [sceneId, sceneRank] of rank) {
      let hints;
      try {
        hints = this.#source.getNameHints(sceneId);
      } catch {
        partial = true;
        continue;
      }
      if (!Array.isArray(hints) || hints.length === 0) continue;
      const text = this.#readSceneText(sceneId);
      if (typeof text !== 'string') continue;
      for (const hint of hints) {
        if (!isUsableHint(hint, sceneId, text)) continue;
        if (collected.length >= MAX_NAME_HINTS) {
          truncated = true;
          break;
        }
        collected.push({
          hint,
          rank: sceneRank,
          anchor: captureAnchor(text, sceneId, hint.startOffset, hint.endOffset),
        });
      }
      if (truncated) break;
    }
    const byGroup = new Map();
    for (const item of collected) {
      const key = groupKeyOf(item.hint);
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(item);
    }
    const groups = [...byGroup].map(([groupId, items]) => buildGroup(groupId, items));
    groups.sort((x, y) => y.count - x.count || compareText(x.groupId, y.groupId));
    return { status: partial ? 'partial' : 'current', groups, total: collected.length, truncated };
  }
}

/** A hint is used only when it names this rule and this scene, and its span reads the expected word in the text. */
function isUsableHint(hint, sceneId, text) {
  return (
    Boolean(hint) &&
    typeof hint === 'object' &&
    hint.ruleId === NAME_HINT_RULE_ID &&
    hint.sceneId === sceneId &&
    Number.isSafeInteger(hint.startOffset) &&
    Number.isSafeInteger(hint.endOffset) &&
    hint.startOffset >= 0 &&
    hint.endOffset > hint.startOffset &&
    hint.endOffset <= text.length &&
    typeof hint.expected === 'string' &&
    text.slice(hint.startOffset, hint.endOffset) === hint.expected
  );
}

function groupKeyOf(hint) {
  return typeof hint.groupId === 'string' && hint.groupId.length > 0 ? hint.groupId : `form:${hint.expected}`;
}

function buildGroup(groupId, items) {
  const ordered = [...items].sort((x, y) => x.rank - y.rank || x.anchor.start - y.anchor.start);
  const anchors = ordered.map(({ hint, anchor }) => ({
    sceneId: anchor.sceneId,
    quote: anchor.quote,
    prefix: anchor.prefix,
    suffix: anchor.suffix,
    ordinal: anchor.ordinal,
    start: anchor.start,
    end: anchor.end,
    replacement: replacementOf(hint),
    severity: SEVERITIES.includes(hint.severity) ? hint.severity : 'suggestion',
  }));
  const forms = new Map();
  const replacements = new Map();
  for (const anchor of anchors) {
    if (!forms.has(anchor.quote)) forms.set(anchor.quote, { count: 0, replacements: new Map() });
    const form = forms.get(anchor.quote);
    form.count++;
    if (anchor.replacement !== null) {
      countUp(form.replacements, anchor.replacement);
      countUp(replacements, anchor.replacement);
    }
  }
  const variants = [...forms]
    .map(([form, value]) => ({ form, count: value.count, replacement: mostFrequent(value.replacements) }))
    .sort((x, y) => y.count - x.count || compareText(x.form, y.form));
  const canonical = mostFrequent(replacements);
  return {
    groupId,
    status: canonical === null ? 'unresolved' : 'proposal',
    canonical,
    count: anchors.length,
    variants,
    anchors,
  };
}

function replacementOf(hint) {
  return typeof hint.replacement === 'string' && hint.replacement.length > 0 ? hint.replacement : null;
}

function countUp(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

/** Most frequent key; a tie goes to the smaller key, so the result does not depend on the order of the input. */
function mostFrequent(map) {
  let best = null;
  let bestCount = 0;
  for (const [key, count] of map) {
    if (count > bestCount || (count === bestCount && compareText(key, best) < 0)) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

/** Code-unit order (never localeCompare), so the same input gives the same order everywhere (H2). */
function compareText(x, y) {
  if (x === y) return 0;
  return x < y ? -1 : 1;
}
