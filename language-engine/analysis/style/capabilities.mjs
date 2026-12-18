// What the readings of this build can tell (package M2-K). The passive needs to know whether a form can be a participle II or an
// infinitive. A candidate of the readings contract (`readings-contract.mjs`, addendum 1.4) carries them since Nacharbeit 1 as the
// list `verbForms`, and the contract exports the vocabulary `READING_VERB_FORMS`. A build whose readings carry no such list (the
// constant is missing) makes the passive figure abstain ("not available", reason `verb-forms-unavailable`, no place): nothing is
// guessed from the spelling of a participle and no second parser stands in for the missing field.

import * as readingsContract from '../readings-contract.mjs';

/** The verb forms of a candidate that the readings contract names, or null when it carries none. */
export const READING_VERB_FORMS = Array.isArray(readingsContract.READING_VERB_FORMS)
  ? readingsContract.READING_VERB_FORMS
  : null;

/**
 * @typedef {Object} StyleCapabilities
 * @property {boolean} verbForms   the readings carry the verb form of a candidate (needed for the passive)
 */

/** @returns {StyleCapabilities} */
export const defaultStyleCapabilities = () => ({ verbForms: READING_VERB_FORMS !== null });
