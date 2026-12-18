// The way the style figures read the readings of word forms (package M2-K). The detectors ask for the reading of single words
// of a scene; the readings come from the resolver of the worker (`lemma-resolver.mjs`), which queues a form that it does not
// know yet and answers `null`. The handle of one request counts the words that had no answer: when it is more than zero, the
// figure is not computed but reported as `updating` (reason `readings-pending`), and the next request, after the bridge has
// delivered the forms, finds them. A figure never judges on part of the readings.
//
// A figure looks at the words its rule names (the filler forms, the capitalised words that may be abstract nouns, the words of a
// clause with a form of "werden") and asks for no others. With a running bridge the resolver holds the readings of all forms of
// the indexed scenes anyway (package M1-K, M2-1); what a figure adds are the readings at places the index does not cover (a
// capitalised word at the start of a sentence is read as it stands there).
//
// Browser-safe, no state beyond one request.

import { CAPITALIZED, SENTENCE_INITIAL } from '../contracts.mjs';

/**
 * The port to the readings, made from a lemma provider that has `readingOf` (the `FormLemmaResolver`). A provider without it (no
 * readings in this session) gives `null`.
 * @param {object|null|undefined} lemma
 * @returns {{available:boolean, reason?:string, readingOf:Function, classBit:Function, candidateClassMask:Function}|null}
 */
export function createReadingsPort(lemma) {
  if (typeof lemma?.readingOf !== 'function') return null;
  return {
    get available() {
      return lemma.available === true;
    },
    get reason() {
      return lemma.reason;
    },
    /** Changes whenever the readings change (new, voided or dropped answers); the answers kept for a request are valid for one version. */
    get version() {
      return lemma.version;
    },
    readingOf: (surface, options) => lemma.readingOf(surface, options),
    classBit: (surface, initial) => lemma.wordClassBit?.(surface, initial),
    candidateClassMask: (surface, initial) => lemma.wordClassCandidateMask?.(surface, initial),
  };
}

/**
 * @typedef {Object} ReadingsHandle
 * @property {boolean} available   the readings can be asked (a bridge is ready); false: the figure says `unavailable`
 * @property {string} [reason]
 * @property {number} missing      words asked for that had no answer yet (they are queued)
 * @property {(view:object, i:number)=>(object|null)} readingOf   the reading of word i, or null while it is queued
 * @property {(surface:string, initial:boolean)=>(number|undefined)} classBit
 * @property {(surface:string, initial:boolean)=>(number|undefined)} candidateClassMask
 */

/** Decoded readings kept between the requests of a session: by interner (the form ids belong to it) and version of the readings. */
const sharedKept = new WeakMap();

function keptFor(port, owner) {
  if (!owner || port?.version === undefined) return new Map();
  let entry = sharedKept.get(owner);
  if (!entry || entry.version !== port.version) {
    entry = { version: port.version, kept: new Map() };
    sharedKept.set(owner, entry);
  }
  return entry.kept;
}

/**
 * @param {ReturnType<typeof createReadingsPort>} port
 * @param {object} [owner] the interner of the session: with it the decoded readings are kept for the next request as long as the
 *   readings are the same (the eight style figures of a board ask for the same forms)
 * @returns {ReadingsHandle}
 */
export function createReadingsHandle(port, owner) {
  let missing = 0;
  const kept = keptFor(port, owner);
  return {
    available: port?.available === true,
    reason: port ? port.reason : 'no-bridge',
    get missing() {
      return missing;
    },
    readingOf(view, i) {
      const { index, text } = view;
      const flags = index.flags[i];
      // The reading of a form as written depends on the folded form, on capitalisation and on the start of a sentence only; one
      // request asks for the same form many times, so the answers are kept for the request (a stored reading is decoded on every ask).
      const key =
        index.formId[i] * 4 + ((flags & CAPITALIZED) !== 0 ? 1 : 0) + ((flags & SENTENCE_INITIAL) !== 0 ? 2 : 0);
      const known = kept.get(key);
      if (known !== undefined) return known;
      const reading = port.readingOf(text.slice(index.start[i], index.end[i]), {
        sentenceInitial: (flags & SENTENCE_INITIAL) !== 0,
      });
      if (reading === null || reading === undefined) {
        missing++;
        return null;
      }
      kept.set(key, reading);
      return reading;
    },
    classBit: (surface, initial) => port?.classBit(surface, initial),
    candidateClassMask: (surface, initial) => port?.candidateClassMask(surface, initial),
    /** Counts one word as missing (a class lookup that had no answer). */
    noteMissing() {
      missing++;
    },
  };
}

/** The candidates of a reading: its alternatives when it is ambiguous, otherwise the reading itself (one candidate). */
export const candidatesOf = (reading) =>
  reading.alternatives?.length ? reading.alternatives : reading.pos ? [reading] : [];

export const VERB_POS = Object.freeze(new Set(['VERB', 'AUX', 'MODAL']));
