// The attribution of speakers to the spans of speech of a scene, stage "sure" (package M3-1, guide §4.4, definition
// `speaker-attribution-1`). One result per span of speech: the speaker (a world id) or `null`, the stage (`sure` or `unknown`), the rule
// and the evidence. The evidence is made of ranges of the scene text (`verbStart`, `verbEnd`, `subjectStart`, `subjectEnd`; flat, so that a
// project of 450,000 words stays small) or the id of an assignment, never of copied text; the
// panel builds "sagte Anna" from them.
//
// With the option `heuristic` the spans that stay `unknown` are read once more by the rules of the stage "heuristic" (package M3-2,
// `heuristic.mjs`, stage `heuristic`, "vermutlich"); a sure result is never changed by it, and without the option nothing of it runs.
//
// Sources, in this order:
//   1. an assignment of the author (project field `authorSpeakers`, package M3-0a) whose anchor is `current` and lies on exactly this
//      span; it is always sure and has precedence over the tag;
//   2. the dialog tag of the span (`findDialogTags`, package M3-0b) read against the directory of the characters (`attribution-rules.mjs`);
//   3. otherwise `unknown`.
//
// An anchor lies on a span when its start is inside the span and no other span overlaps it. An anchor over two spans, over a quotation
// mark only, or over narration is `unplaced`; an anchor that does not find its place any more is `stale` (never moved). Both are
// reported, so the panel can say "text changed, check the assignment".
//
// Pure and deterministic: the same text, characters and assignments give the same result, in any order of the input. No clock, no state.
// Spans are those of `classifySpeechRegions` (`speech-spans-2`, also speech without quotation marks); a quotation it cannot judge
// (state `unknown`) is no span. UTF-16 offsets of the text that is given.

import { findDialogTags, prepareNames } from '../dialog-tags-reader.mjs';
import { stableHash } from '../hash.mjs';
import { classifySpeechRegions } from '../speech-spans.mjs';
import { resolveAssignment } from './assignments.mjs';
import { readTag } from './attribution-rules.mjs';
import { buildCharacterDirectory } from './character-directory.mjs';
import { findSenderLines } from './chat-lines.mjs';
import { applyHeuristics } from './heuristic.mjs';
import { buildMentionIndex } from './mentions.mjs';

export const SPEAKER_ATTRIBUTION_VERSION = 'speaker-attribution-1';

/**
 * @typedef {Object} SpeakerContext
 * @property {import('./character-directory.mjs').CharacterDirectory} directory
 * @property {ReadonlySet<string>} names every surface of the directory (name, aliases, listed forms, parts) in the form the tag reader looks
 *   them up (`prepareNames`), built once for all scenes
 * @property {import('./mentions.mjs').MentionIndex} mentionIndex the words that surfaces start and end with (the stage "heuristic")
 * @property {ReadonlySet<string>} ids the world ids of the characters
 * @property {Readonly<Record<string,string|null>>} pronouns the pronouns the author gave
 */

/**
 * The directory and the names of the characters, built once for many scenes.
 * @param {{world:unknown, pronouns?:Record<string,string|null>}} input `world`: the entries of `project.world` (or entries of the same
 *   shape: `id`, `category: 'character'`, `title`, `aliases`, `forms`)
 * @returns {SpeakerContext}
 */
export function createSpeakerContext({ world, pronouns = {} }) {
  const directory = buildCharacterDirectory(world);
  const names = [];
  let index = null;
  for (const character of directory.characters)
    names.push(character.name, ...character.aliases, ...character.forms, ...character.parts);
  return Object.freeze({
    directory,
    // Made when the stage "heuristic" first needs it: without the option nothing of it is built.
    get mentionIndex() {
      index ??= buildMentionIndex(directory);
      return index;
    },
    names: prepareNames(names.filter((name) => name !== '')),
    ids: new Set(directory.characters.map((character) => character.worldId)),
    pronouns,
  });
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The index of the first span whose end is behind `offset`. */
function firstEndingAfter(spans, offset) {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (spans[mid].end > offset) high = mid;
    else low = mid + 1;
  }
  return low;
}

/**
 * Puts the assignments of the author on the spans.
 * @returns {{placed:Map<number, object[]>, stale:string[], unplaced:string[]}} `placed`: span index to assignments
 */
function placeAssignments(text, sceneId, spans, assignments) {
  const placed = new Map();
  const stale = [];
  const unplaced = [];
  for (const assignment of [...assignments].sort(byId)) {
    if (assignment.anchor.sceneId !== sceneId) continue;
    const place = resolveAssignment(text, assignment);
    if (!place.applies) {
      stale.push(assignment.id);
      continue;
    }
    const first = firstEndingAfter(spans, place.start);
    const span = first < spans.length ? spans[first] : null;
    const next = first + 1 < spans.length ? spans[first + 1] : null;
    const onOne = span !== null && span.start <= place.start && span.start < place.end;
    if (!onOne || (next !== null && next.start < place.end)) {
      unplaced.push(assignment.id);
      continue;
    }
    // A letter can be much longer than its exact anchor. A changed or enlarged
    // contribution returns to the ordinary count until the author reviews it.
    const { speaker } = assignment;
    if (speaker.kind === 'written' && (
      place.start !== span.start || place.end > span.end || span.end - span.start !== speaker.length ||
      stableHash(text.slice(span.start, span.end)) !== speaker.fingerprint
    )) {
      stale.push(assignment.id);
      continue;
    }
    if (!placed.has(first)) placed.set(first, []);
    placed.get(first).push(assignment);
  }
  // Two distinct anchors can converge after edits near a scene boundary. Keep
  // every competing exclusion reviewable and count the contribution meanwhile.
  for (const [index, entries] of placed) {
    if (entries.length < 2 || !entries.some((entry) => entry.speaker.kind === 'written')) continue;
    for (const entry of entries) if (entry.speaker.kind === 'written') unplaced.push(entry.id);
    const remaining = entries.filter((entry) => entry.speaker.kind !== 'written');
    if (remaining.length) placed.set(index, remaining);
    else placed.delete(index);
  }
  return { placed, stale, unplaced };
}

/** What the author said about a span. Two different statements for one span are a conflict, never a choice. */
function authorReading(assignments, context) {
  const first = assignments[0];
  const evidence = { kind: 'author', assignmentId: first.id };
  const same = assignments.every((assignment) => JSON.stringify(assignment.speaker) === JSON.stringify(first.speaker));
  if (!same) return { speakerId: null, stage: 'unknown', rule: 'author-conflict', evidence: null };
  const { speaker } = first;
  if (speaker.kind === 'written') return { speakerId: null, stage: 'sure', rule: 'author-written', evidence };
  if (speaker.kind === 'none') return { speakerId: null, stage: 'sure', rule: 'author-none', evidence };
  if (speaker.kind === 'other')
    return { speakerId: null, stage: 'sure', rule: 'author-other', evidence: { ...evidence, label: speaker.label } };
  // A character that is not in the directory (deleted from the world): never another one.
  if (!context.ids.has(speaker.worldId))
    return { speakerId: null, stage: 'unknown', rule: 'author-character-missing', evidence };
  return { speakerId: speaker.worldId, stage: 'sure', rule: 'author-character', evidence };
}

/** Whether the reading of a sender (sure, or unknown with candidates) allows this speaker. */
const agrees = (sender, speakerId) =>
  sender.stage === 'sure' ? sender.speakerId === speakerId : (sender.candidates ?? []).includes(speakerId);

/**
 * The attribution of one scene.
 * @param {SpeakerContext} context
 * @param {{text:string, sceneId?:string, assignments?:object[], heuristic?:boolean}} scene `assignments`: the assignments of the field
 *   `authorSpeakers` (those of other scenes are skipped); `heuristic`: also read the spans that stay unknown with the rules of the stage "heuristic"
 *   (package M3-2, stage `heuristic`); without it the result is that of the stage "sure" alone
 * @returns {{version:string, spans:{index:number, start:number, end:number, speakerId:string|null, stage:'sure'|'heuristic'|'unknown', rule:string,
 *   evidence:object|null, candidates?:string[]}[], staleAssignments:string[], unplacedAssignments:string[]}}
 */
export function attributeScene(context, { text, sceneId = '', assignments = [], heuristic = false }) {
  const regions = classifySpeechRegions(text);
  const speech = regions.filter((region) => region.state === 'speech');
  const { tags, abstained } = findDialogTags(text, regions, { names: context.names });
  const tagAt = new Map(tags.map((tag) => [tag.speechIndex, tag]));
  const abstainedAt = new Map(abstained.map((entry) => [entry.speechIndex, entry.reason]));
  const { chat, quoted } = findSenderLines(text, regions, context);
  // The spans of speech and the lines "Name: text" in the order of the text (they never overlap).
  const spans = speech.map((region, speechIndex) => ({
    start: region.start,
    end: region.end,
    speechIndex,
    chat: null,
  }));
  if (chat.length > 0) {
    for (const line of chat) spans.push({ start: line.start, end: line.end, speechIndex: -1, chat: line });
    spans.sort((a, b) => a.start - b.start);
  }
  const { placed, stale, unplaced } = placeAssignments(text, sceneId, spans, assignments);
  const results = spans.map((span, index) => {
    const base = { index, start: span.start, end: span.end };
    if (placed.has(index)) {
      // The author decides the speaker; a line of chat stays a line of chat (`chat: true`, package M3-4, review K2).
      const reading = authorReading(placed.get(index), context);
      return { ...base, ...reading, ...(span.chat !== null ? { chat: true } : {}) };
    }
    // A line of chat of its own: `chat: true`, so that the sum without chat (`speech.share`) can leave it out (package M3-4).
    if (span.chat !== null) return { ...base, ...span.chat.reading, evidence: span.chat.evidence, chat: true };
    const tag = tagAt.get(span.speechIndex);
    const sender = quoted.get(span.start);
    if (tag === undefined) {
      const reason = abstainedAt.get(span.speechIndex);
      if (sender !== undefined && reason === undefined) {
        // A quotation behind "Name: " is the sender's, but only while the span has no tag of its own: a clause that follows the closing mark is
        // a tag that the reader could not read (it may name someone else: "Anna: „Ja“, sagte jemand."), so nobody is sure.
        if (/\p{L}/u.test(text.slice(span.end + 1, sender.lineEnd)))
          return { ...base, speakerId: null, stage: 'unknown', rule: 'chat-sender-tag-unreadable', evidence: null };
        return { ...base, ...sender.reading, evidence: sender.evidence };
      }
      return { ...base, speakerId: null, stage: 'unknown', rule: reason ? `tag-${reason}` : 'no-tag', evidence: null };
    }
    const { verb } = tag;
    // A subject that the second clause leaves out is the subject of the first ("Anna lächelte und sagte:"): the reader names it in
    // `coordinatedSubject` (a bare name of the list, set only when everything is safe) and leaves `subject` empty. It is read like any name
    // (unique, no genitive, no ambiguous part), with the rule `tag-coordinated-name`; a name behind the verb is the person spoken to.
    const coordinated = tag.subject === null && tag.coordinatedSubject ? tag.coordinatedSubject : null;
    const subject = coordinated ?? tag.subject;
    let reading = readTag(text, coordinated ? { ...tag, subject: coordinated } : tag, context);
    if (coordinated && reading.stage === 'sure')
      reading = { ...reading, rule: reading.rule.replace('tag-', 'tag-coordinated-') };
    // The own tag of the span goes first; when it says another person than the sender in front of the quotation, nobody is sure.
    if (sender !== undefined && reading.stage === 'sure' && !agrees(sender.reading, reading.speakerId))
      reading = { speakerId: null, stage: 'unknown', rule: 'chat-sender-conflict' };
    reading.evidence = {
      kind: 'tag',
      position: tag.position,
      verbStart: verb.start,
      verbEnd: verb.end,
      subjectStart: subject ? subject.start : null,
      subjectEnd: subject ? subject.end : null,
      ...(coordinated ? { coordinated: true } : {}),
    };
    return Object.assign(base, reading);
  });
  return {
    version: SPEAKER_ATTRIBUTION_VERSION,
    spans: heuristic
      ? applyHeuristics({ text, regions, context }, results, (index) => tagAt.get(spans[index].speechIndex))
      : results,
    staleAssignments: stale,
    unplacedAssignments: unplaced,
  };
}
