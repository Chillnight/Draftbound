// The rows of the dialogue section (package M3-3): what the panel shows of one scene, built from the answer of `analysis:speakers` for
// that scene, the text of the scene and the author's assignments. Pure: no DOM, no state and no clock. The list gets cut texts; the
// offsets stay exact, so a jump and an assignment always use the whole span. The evidence is read from the text by its ranges, and the
// place of every row is the anchor of its span (`captureAnchor`), the same anchor the navigator checks.

import { captureAnchor } from '../../language-engine/analysis/anchors.mjs';
import { countWords } from '../../language-engine/analysis/word-pattern.mjs';
import { characterEntriesOf } from './dialogs-world.mjs';

export { countWords };

/** Characters of a contribution in the list. */
export const ROW_CUT = 120;
/** Characters of an evidence: the verb and the subject of a dialogue tag, or the sender of a chat line. */
export const EVIDENCE_CUT = 60;
/** Characters of the quote of an assignment in the list of assignments that do not apply. */
export const ISSUE_CUT = 80;

/** The share of the unknown contributions of a scene; nothing is counted yet. */
export const EMPTY_SHARE = Object.freeze({ contributions: 0, unknownContributions: 0, words: 0, unknownWords: 0 });
export const EMPTY_EXCLUDED = Object.freeze({ contributions: 0, words: 0 });

/**
 * A text cut to `limit` UTF-16 units; a cut never splits a surrogate pair.
 * @param {string} value
 * @param {number} limit
 * @returns {string}
 */
export function cutText(value, limit) {
  if (value.length <= limit) return value;
  let end = limit;
  const code = value.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return `${value.slice(0, end)}…`;
}

/**
 * @typedef {Object} SpeakerView
 * @property {'character'|'none'|'other'|'unknown'|'written'} kind
 * @property {string|null} id the world id of a character
 * @property {string} title the name of a character (its id when the directory lacks it)
 * @property {string|null} label the label of the kind `other`
 */

/**
 * The speaker of an assignment of the author, as the rows and the list of assignments show it.
 * @param {{kind:string, worldId?:string, label?:string}} speaker
 * @param {(worldId:string)=>string|undefined} titleOf
 * @returns {SpeakerView}
 */
export function speakerOfAssignment(speaker, titleOf) {
  if (speaker?.kind === 'character') {
    return { kind: 'character', id: speaker.worldId, title: titleOf(speaker.worldId) ?? speaker.worldId, label: null };
  }
  if (speaker?.kind === 'none') return { kind: 'none', id: null, title: '', label: null };
  if (speaker?.kind === 'written') return { kind: 'written', id: null, title: '', label: null };
  return { kind: 'other', id: null, title: '', label: typeof speaker?.label === 'string' ? speaker.label : '' };
}

/**
 * The speaker of a span of the answer. A span without a character, without "no figure" and without "other" has no speaker: unknown.
 * @param {number|null} speakerId
 * @param {string} rule
 * @param {object|null} evidence
 * @param {(worldId:string)=>string|undefined} titleOf
 * @returns {SpeakerView}
 */
function speakerOfSpan(speakerId, rule, evidence, titleOf) {
  if (typeof speakerId === 'string') {
    return { kind: 'character', id: speakerId, title: titleOf(speakerId) ?? speakerId, label: null };
  }
  if (rule === 'author-none') return { kind: 'none', id: null, title: '', label: null };
  if (rule === 'author-written') return { kind: 'written', id: null, title: '', label: null };
  if (rule === 'author-other') {
    return { kind: 'other', id: null, title: '', label: typeof evidence?.label === 'string' ? evidence.label : '' };
  }
  return { kind: 'unknown', id: null, title: '', label: null };
}

/**
 * The evidence of a span as text, read from the scene text by its ranges.
 * @param {object|null} evidence
 * @param {string} text
 * @returns {{kind: 'author'|'tag'|'chat'|null, text: string|null, assignmentId: string|null}}
 */
function evidenceOf(evidence, text) {
  if (evidence?.kind === 'author') return { kind: 'author', text: null, assignmentId: evidence.assignmentId ?? null };
  if (evidence?.kind === 'tag') {
    const starts = [evidence.verbStart];
    const ends = [evidence.verbEnd];
    if (Number.isInteger(evidence.subjectStart)) starts.push(evidence.subjectStart);
    if (Number.isInteger(evidence.subjectEnd)) ends.push(evidence.subjectEnd);
    const from = Math.min(...starts);
    const to = Math.max(...ends);
    return { kind: 'tag', text: from < to ? cutText(text.slice(from, to), EVIDENCE_CUT) : '', assignmentId: null };
  }
  if (evidence?.kind === 'chat') {
    const from = evidence.senderStart;
    const to = evidence.senderEnd;
    return { kind: 'chat', text: from < to ? cutText(text.slice(from, to), EVIDENCE_CUT) : '', assignmentId: null };
  }
  return { kind: null, text: null, assignmentId: null };
}

// Presentation only. Closed quotations keep their measured words and original UTF-16 anchors.
// A nearby object alone is insufficient. Require an explicit reading or inscription phrase.
const WRITTEN_LOCATION =
  /(?:^|[^\p{L}\p{N}])(?:auf|an|in) (?:dem|der|einem|einer) (?:schild|tafel|plakat|zettel|brief|notiz|anschlag|hinweisschild) (?:stand|steht|(?:war|ist) zu lesen)$/iu;
const WRITTEN_SOURCE =
  /(?:^|[^\p{L}\p{N}])(?:aufschrift|inschrift|schriftzug|schreiben|notiz|brief) (?:lautet|lautete)$/iu;

function isWrittenQuote(text, span) {
  if (span.stage !== 'unknown' || span.rule !== 'no-tag' || !/[„“»«›‹‚"']/u.test(text[span.start - 1])) return false;
  const lead = text
    .slice(Math.max(0, span.start - 160), span.start - 1)
    .replace(/[\t \p{Zs}]+/gu, ' ')
    .replace(/ ?:? ?$/u, '');
  return WRITTEN_LOCATION.test(lead) || WRITTEN_SOURCE.test(lead);
}

/**
 * One row of the list.
 * @param {object} span a span of the answer (`attribution.mjs`)
 * @param {number} index the position in the list
 * @param {{sceneId:string, text:string, titleOf:(worldId:string)=>string|undefined}} context
 */
function rowOf(span, index, { sceneId, text, titleOf }) {
  const quote = text.slice(span.start, span.end);
  const speaker = speakerOfSpan(span.speakerId ?? null, span.rule, span.evidence ?? null, titleOf);
  const evidence = evidenceOf(span.evidence ?? null, text);
  return {
    index,
    start: span.start,
    end: span.end,
    quote,
    cut: cutText(quote, ROW_CUT),
    words: span.words ?? countWords(quote),
    stage: span.stage === 'sure' ? 'sure' : span.stage === 'heuristic' ? 'likely' : 'unknown',
    writtenQuote: isWrittenQuote(text, span),
    speakerKind: speaker.kind,
    speakerId: speaker.id,
    speakerTitle: speaker.title,
    speakerLabel: speaker.label,
    rule: span.rule,
    evidenceKind: evidence.kind,
    evidenceText: evidence.text,
    assignmentId: evidence.assignmentId,
    place: captureAnchor(text, sceneId, span.start, span.end),
  };
}

/**
 * Builds the rows, the share of the unknown and the assignments that do not apply, for one scene.
 * @param {object} input
 * @param {string} input.sceneId
 * @param {string} input.text the canonical text of the scene now (the answer was checked against its hash)
 * @param {{spans: object[], staleAssignments: string[], unplacedAssignments: string[]}} input.scene the answer for the scene
 * @param {Map<string, {id:string, anchor:{quote:string}, speaker:object}>} input.assignments the author's assignments by id
 * @param {(worldId:string)=>string|undefined} input.titleOf the name of a character
 * @returns {{rows: object[], share: typeof EMPTY_SHARE, excluded: typeof EMPTY_EXCLUDED, issues: object[]}}
 */
export function dialogRowsOf({ sceneId, text, scene, assignments, titleOf }) {
  const rows = scene.spans.map((span, index) => rowOf(span, index, { sceneId, text, titleOf }));
  const share = { ...EMPTY_SHARE };
  const excluded = { ...EMPTY_EXCLUDED };
  for (const row of rows) {
    if (row.speakerKind === 'written') {
      excluded.contributions += 1;
      excluded.words += row.words;
      continue;
    }
    share.contributions += 1;
    share.words += row.words;
    if (row.stage !== 'sure') {
      share.unknownContributions += 1;
      share.unknownWords += row.words;
    }
  }
  const issues = [];
  for (const [kind, ids] of [
    ['stale', scene.staleAssignments ?? []],
    ['unplaced', scene.unplacedAssignments ?? []],
  ]) {
    for (const id of ids) {
      const assignment = assignments.get(id);
      if (assignment === undefined) continue;
      const speaker = speakerOfAssignment(assignment.speaker, titleOf);
      issues.push({
        assignmentId: id,
        kind,
        quote: cutText(assignment.anchor?.quote ?? '', ISSUE_CUT),
        speakerKind: speaker.kind,
        speakerId: speaker.id,
        speakerTitle: speaker.title,
        speakerLabel: speaker.label,
      });
    }
  }
  return { rows, share, excluded, issues };
}

/**
 * The state of the section for a scene whose held answer is current: its rows, share and issues; the contribution stays chosen while it exists.
 * @param {{sceneId:string, text:string, scene:object, project:object|undefined, assignments:Map<string, object>, previous:{sceneId:string|null, selected:number}}} input
 * @returns {{phase:'ready'|'empty', sceneId:string, reason:null, rows:object[], issues:object[], share:object, excluded:object, selected:number}}
 */
export function shownStateOf({ sceneId, text, scene, project, assignments, previous }) {
  const characters = new Map(characterEntriesOf(project).map((entry) => [entry.id, entry.title]));
  const { rows, share, excluded, issues } = dialogRowsOf({
    sceneId,
    text,
    scene,
    assignments,
    titleOf: (worldId) => characters.get(worldId),
  });
  const same = previous.sceneId === sceneId;
  const selected = same && previous.selected < rows.length ? previous.selected : -1;
  return { phase: rows.length > 0 ? 'ready' : 'empty', sceneId, reason: null, rows, issues, share, excluded, selected };
}
