// Measuring net: drift alarm for the product code the driver (client-session.mjs) has to repeat because it needs the editor and its DOM.
// Each entry pins one stretch of product source by its hash. When the product changes such a stretch, the driver may no longer do what the
// product does: bring client-session.mjs in line first, then pin the new hash here. The hash ignores line endings (CRLF and LF count the same).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

/**
 * @typedef {object} SourcePin
 * @property {string} name     what the driver repeats
 * @property {string} file     product file, relative to the tree
 * @property {string} from     first line of the stretch (text the line starts with after indentation)
 * @property {string} to       first line after the stretch
 * @property {string|readonly string[]} sha256  hash of the stretch; a list when the driver follows several versions of it (each one named)
 * @property {string} driver   where client-session.mjs repeats it
 */
/** @type {readonly SourcePin[]} */
export const DRIVER_SOURCE_PINS = Object.freeze([
  {
    name: 'annotations.js refresh(): order of the live spelling calls',
    file: 'public/annotations.js',
    from: 'async function refresh() {',
    to: 'function schedule(immediate = false,evidence) {',
    sha256: 'dd67e19a891f0d610980f26497561e2d239ab5ec35c408d68c175f2182c83330',
    driver: 'liveSpelling()',
  },
  {
    name: 'language-client.mjs schedule(): paragraph worker branch, follow-up steps, window fallback and normalisation of the live grammar check',
    file: 'public/language-client.mjs',
    from: 'function schedule(expectedOwner, target, editEvidence) {',
    // F10: the whole function, since the follow-up step is started at its end.
    to: 'async function setPersonalWords(',
    // F10 R1: the driver follows both versions: the tree before follow-up steps (F6-R1, equal to F5b-R1; its client has no
    // MAX_INLINE_FOLLOW_UP_STEPS) and F10-R1 (follow-up steps only with progress, window path for paragraphs longer than the job window).
    // F8: the third version is F8a (the status of a step without pieces, which changes no check, and redeStart at the window path).
    sha256: Object.freeze([
      'b6851638fd2db4cca40ecff8011bda1add8cc52ee06e1e41428e844e5aa29da5',
      '4636146bcdf31d2c1ad44f0562b25d616958711a1fcdba9d657d21806aa1c510',
      '6ebbbb0ed9fc69cb9897f777283684a891744ff6839d03946d5d4c18748abccd',
      // Delivery 4: the product client after delivery 3 (a separate refresh of visible name hints at the start of a step) and
      // that client with F10-R1 and F8a.
      'fae14047fc97bf28283ad6a9b21b1e37a2cebd0fbf396d4f40da342e9cfdc564',
      'c89c128099babfc0015a8766661adbbd70b6659f81ee9634ddcfe452b9086364',
    ]),
    driver: 'liveGrammar(), fallbackReasonOf() and wantsFollowUp()',
  },
  {
    name: 'language-client.mjs paragraphConfiguration(): cache key values of the paragraph worker',
    file: 'public/language-client.mjs',
    from: 'function paragraphConfiguration(owner, sceneText) {',
    to: 'if (editor?.addEventListener) {',
    sha256: '2e7bae7ddfa14c884ba2a6db652e31cffef11d5041d3e309d65f48e6f7fad25e',
    driver: 'paragraphInput()',
  },
  {
    name: 'language-client.mjs checkParagraphJobs(): one check per live piece (repeated only for trees without the export)',
    file: 'public/language-client.mjs',
    from: 'async function checkParagraphJobs(',
    to: '// RK24-Nacharbeit R2: options.contextual===true',
    // F8: the second version is F8a (redeStart as a guard for a piece that begins inside a line). The replica stays that of the old trees;
    // a tree with the guard has the export, and the driver calls it.
    sha256: Object.freeze(['59bf1e8019fe8aaa887a4211741af6e47836d58b34977ea34786ec81f44e39e2', 'dcb417d98278a7d0d352daaef275eaf023ea20dcddb0c4d90ba81a9615e55886']),
    driver: 'checkPieces (replica for old trees)',
  },
  {
    name: 'language-paragraph-cache.mjs inlineParagraphWindowBounds(): reach of the fallback window around the caret',
    file: 'public/language-paragraph-cache.mjs',
    from: 'export function inlineParagraphWindowBounds(',
    to: '// PG-5: Quellsitzung',
    sha256: '91ef44da55639436d7b302ce9a79e1cb9808eb40525d53a284f498cd4b286be0',
    driver: 'liveGrammar(), WINDOW_REACH_AFTER_CARET and WINDOW_MAX_UNITS',
  },
  {
    name: 'preload.cjs: the language entries behind window.writingDesktop.language',
    file: 'desktop/preload.cjs',
    from: 'language: {',
    to: 'onProgress: callback=>',
    sha256: '0b4ecef9881bf4adef52f11b3121bc87d8ab4d5adcf5afdbb7cd28d718eb1a25',
    driver: 'the api object (channel names of the host)',
  },
]);

/** The pinned stretch of `source`, or null when one of the two marker lines is missing or not unique. */
export function pinnedStretch(source, pin) {
  const lines = source.replaceAll('\r\n', '\n').split('\n');
  const starts = lines.flatMap((line, index) => (line.trimStart().startsWith(pin.from) ? [index] : []));
  if (starts.length !== 1) return null;
  const end = lines.findIndex((line, index) => index > starts[0] && line.trimStart().startsWith(pin.to));
  return end < 0 ? null : lines.slice(starts[0], end).join('\n');
}

export const stretchHash = (stretch) => createHash('sha256').update(stretch, 'utf8').digest('hex');

/**
 * Compares the product source of a tree with the pins.
 * @param {string} root  the tree
 * @param {readonly SourcePin[]} [pins]
 * @returns {{status: 'pinned'|'drift', drifted: {name: string, file: string, driver: string, found: string|null}[]}}
 *   found: the hash of the stretch as it is now (null: the marker lines were not found)
 */
export function checkDriverSource(root, pins = DRIVER_SOURCE_PINS) {
  const drifted = [];
  for (const pin of pins) {
    let stretch = null;
    try {
      stretch = pinnedStretch(fs.readFileSync(path.join(root, pin.file), 'utf8'), pin);
    } catch {
      stretch = null;
    }
    const found = stretch === null ? null : stretchHash(stretch);
    const accepted = Array.isArray(pin.sha256) ? pin.sha256 : [pin.sha256];
    if (!accepted.includes(found)) drifted.push({ name: pin.name, file: pin.file, driver: pin.driver, found });
  }
  return { status: drifted.length ? 'drift' : 'pinned', drifted };
}

/** The message of a red drift alarm: which stretch changed and what to do. */
export function driftMessage(result) {
  return result.drifted
    .map(
      (row) =>
        `${row.file}: "${row.name}" changed (${row.found ?? 'marker lines not found'}). The measuring driver repeats this code in ` +
        `tools/code-standard/lib/client-session.mjs, ${row.driver}: bring the driver in line with the product, then pin the new hash in ` +
        'tools/code-standard/lib/driver-source.mjs.'
    )
    .join('\n');
}
