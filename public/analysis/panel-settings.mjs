// The panel's share of the project field `authorAnalysis` (architecture 6): switches, settings and pins. Every function
// returns a new, validated field object and never changes its input, so the caller decides when to store it. Invalid
// input throws the validator's error; the panel shows it instead of dropping it silently.

import { defaultAuthorAnalysis, validateAuthorAnalysis } from '../../language-engine/analysis/persist-schema.mjs';

/**
 * The validated field of a project. A missing field yields the defaults (everything off).
 * @param {{authorAnalysis?: unknown}|null|undefined} project
 */
export const readAuthorAnalysis = (project) => validateAuthorAnalysis(project?.authorAnalysis);

/** @param {ReturnType<typeof defaultAuthorAnalysis>} field */
export const isMainSwitchOn = (field) => field.switches.enabled === true;

/**
 * @param {ReturnType<typeof defaultAuthorAnalysis>} field
 * @param {boolean} enabled
 */
export function withMainSwitch(field, enabled) {
  return validateAuthorAnalysis({ ...field, switches: { ...field.switches, enabled: enabled === true } });
}

/** Set of the pinned keys (word forms and phrases). */
export const pinnedKeysOf = (field) => new Set(field.pins.map((pin) => pin.key));

/**
 * Replaces the pins with the given word forms (the list the words view holds after a toggle).
 * @param {ReturnType<typeof defaultAuthorAnalysis>} field
 * @param {string[]} keys folded word forms
 */
export function withPins(field, keys) {
  return validateAuthorAnalysis({ ...field, pins: keys.map((key) => ({ key, kind: 'word' })) });
}

/**
 * The field with the given review decisions (the list the decision store holds, validated like every field).
 * @param {ReturnType<typeof defaultAuthorAnalysis>} field
 * @param {Array<object>} decisions
 */
export function withDecisions(field, decisions) {
  return validateAuthorAnalysis({ ...field, decisions });
}

/**
 * The field with one hint rule switched on or off. Hint rules are off until the author switches them on.
 * @param {ReturnType<typeof defaultAuthorAnalysis>} field
 * @param {string} ruleId
 * @param {boolean} on
 */
export function withRuleSwitch(field, ruleId, on) {
  const rules = { ...field.switches.rules, [ruleId]: on === true };
  return validateAuthorAnalysis({ ...field, switches: { ...field.switches, rules } });
}

/**
 * The field with the switch of one section (the rhythm and style sections, package M2-K). A section is on unless its switch is
 * `false`, so a project without the entry has every section on (as soon as the main switch is on).
 * @param {ReturnType<typeof defaultAuthorAnalysis>} field
 * @param {string} name the section id
 * @param {boolean} on
 */
export function withSectionSwitch(field, name, on) {
  const sections = { ...field.switches.sections, [name]: on === true };
  return validateAuthorAnalysis({ ...field, switches: { ...field.switches, sections } });
}
