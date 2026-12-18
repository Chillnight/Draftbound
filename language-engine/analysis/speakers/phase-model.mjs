// The development phases of one figure (package M3-6, EX-R08; guide 10-LEITFADEN-W8-M3 §4.2 and §5). A phase is a range of chapters of
// the manuscript: it runs from the chapter `from` to the chapter `to` in the order of the chapters now (`to` null: to the end of the book,
// so an open end takes the chapters added later). A phase is computed only when its chapters exist, its range runs forward and no other
// phase of the same figure shares one of its chapters. Everything else is shown with its reason and is never computed.
//
// Pure functions, no state, no clock. The chapters come from the scene directory of the panel (manuscript order); the trashed chapters from
// the project. The input of `analysis:voices` for one phase is the input of M3-5 with the figure's own speech outside the phase taken out;
// the speech of the other figures stays the whole book (the same reference group as in the figure voices).

import { SPEAKERS_LIMITS } from './schema.mjs';
import { voiceInputOf } from './voice-input.mjs';

/** The states of a phase. Only `ok` is computed; the others say what is missing. */
export const PHASE_STATUS = Object.freeze({
  OK: 'ok',
  MISSING: 'missing',
  TRASHED: 'trashed',
  INVERTED: 'inverted',
  OVERLAP: 'overlap',
});

/**
 * @typedef {{chapterId:string, title?:string, sceneIds:string[]}} ChapterEntry a chapter in manuscript order (the directory of the panel)
 * @typedef {{id:string, worldId:string, label:string, from:{chapterId:string}, to:{chapterId:string}|null}} Phase
 * @typedef {{id:string, worldId:string, label:string, from:string, to:string|null, start:number|null, end:number|null,
 *   missing:string|null, status:string, chapterIds:string[], overlapWith:string|null}} PhaseEntry
 */

const positionsOf = (chapters) => new Map(chapters.map((chapter, position) => [chapter.chapterId, position]));

/** The start and the end of a phase on the chapters, and the chapter that is missing (the start is named first). */
function rangeOf(phase, chapters, positions) {
  const start = positions.get(phase.from.chapterId);
  if (start === undefined) return { start: null, end: null, missing: phase.from.chapterId };
  if (phase.to === null) return { start, end: chapters.length - 1, missing: null };
  const end = positions.get(phase.to.chapterId);
  if (end === undefined) return { start, end: null, missing: phase.to.chapterId };
  return { start, end, missing: null };
}

const hasValidRange = (entry) => entry.status === PHASE_STATUS.OK || entry.status === PHASE_STATUS.OVERLAP;

/**
 * The phases of one figure, resolved on the chapter order now. Sorted by the start, then by the id (the same input gives the same order).
 * @param {Phase[]} phases all phases of the field
 * @param {string} worldId
 * @param {ChapterEntry[]} chapters the chapters in manuscript order
 * @param {Set<string>} trashed the ids of the chapters in the trash of the project
 * @returns {PhaseEntry[]}
 */
export function resolveFigurePhases(phases, worldId, chapters, trashed) {
  const positions = positionsOf(chapters);
  const entries = phases
    .filter((phase) => phase.worldId === worldId)
    .map((phase) => {
      const { start, end, missing } = rangeOf(phase, chapters, positions);
      const base = {
        id: phase.id,
        worldId,
        label: phase.label,
        from: phase.from.chapterId,
        to: phase.to === null ? null : phase.to.chapterId,
        start,
        end,
        missing,
        chapterIds: [],
        overlapWith: null,
      };
      if (missing !== null)
        return { ...base, status: trashed.has(missing) ? PHASE_STATUS.TRASHED : PHASE_STATUS.MISSING };
      if (end < start) return { ...base, status: PHASE_STATUS.INVERTED };
      return { ...base, status: PHASE_STATUS.OK };
    });
  for (const entry of entries) {
    if (!hasValidRange(entry)) continue;
    for (const other of entries) {
      if (other === entry || !hasValidRange(other)) continue;
      if (entry.start > other.end || other.start > entry.end) continue;
      entry.status = PHASE_STATUS.OVERLAP;
      other.status = PHASE_STATUS.OVERLAP;
      entry.overlapWith ??= other.id;
      other.overlapWith ??= entry.id;
    }
  }
  for (const entry of entries) {
    if (entry.status === PHASE_STATUS.OK)
      entry.chapterIds = chapters.slice(entry.start, entry.end + 1).map((c) => c.chapterId);
  }
  const key = (entry) => (entry.start === null ? Infinity : entry.start);
  return entries.sort((a, b) => key(a) - key(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The signature of the chapter structure: the order of the chapters and their scenes. A result of a phase is current only with the same
 * signature; a title is not part of it (a renamed chapter changes no range).
 * @param {ChapterEntry[]} chapters
 * @returns {string}
 */
export function chapterSignatureOf(chapters) {
  return JSON.stringify(chapters.map((chapter) => [chapter.chapterId, chapter.sceneIds]));
}

/**
 * Checks a new or changed range of a figure before it is stored: its chapters must exist (or be in the trash), the end must not come before
 * the start, and no other valid phase of the figure may share a chapter with it.
 * @returns {null|{code:'missing'|'trashed'|'inverted'|'overlap', chapterId?:string, phaseId?:string}}
 */
export function rangeProblemOf({ phases, worldId, phaseId = null, from, to, chapters, trashed }) {
  const positions = positionsOf(chapters);
  for (const chapterId of to === null ? [from] : [from, to]) {
    if (positions.has(chapterId)) continue;
    return trashed.has(chapterId) ? { code: 'trashed', chapterId } : { code: 'missing', chapterId };
  }
  const start = positions.get(from);
  const end = to === null ? chapters.length - 1 : positions.get(to);
  if (end < start) return { code: 'inverted' };
  const others = resolveFigurePhases(
    phases.filter((phase) => phase.id !== phaseId),
    worldId,
    chapters,
    trashed
  );
  const clash = others.find((entry) => hasValidRange(entry) && start <= entry.end && entry.start <= end);
  return clash === undefined ? null : { code: 'overlap', phaseId: clash.id };
}

/**
 * The problem of a label: it is one to as many characters as the field allows (after trimming the spaces at both ends).
 * @param {string} label
 * @returns {null|'empty'|'too-long'}
 */
export function labelProblemOf(label) {
  const text = String(label).trim();
  if (text.length === 0) return 'empty';
  if (text.length > SPEAKERS_LIMITS.label) return 'too-long';
  return null;
}

/**
 * The input of `analysis:voices` for one phase (part `profile` or `places`): the spans of the figure outside the chapters of the phase are
 * left out, every other span stays as M3-5 takes it. Pure; the scenes are the held answers of the scenes (`chapterId` on each).
 * @param {{sceneId:string, chapterId:string, contentHash:string, spans:object[]}[]} scenes
 * @param {string} worldId
 * @param {string[]} chapterIds the chapters of the phase in manuscript order
 * @param {'profile'|'places'} part
 */
export function phaseVoiceInputOf(scenes, worldId, chapterIds, part) {
  const inside = new Set(chapterIds);
  const kept = scenes.map((scene) =>
    inside.has(scene.chapterId) ? scene : { ...scene, spans: scene.spans.filter((span) => span.speakerId !== worldId) }
  );
  return voiceInputOf(kept, [worldId], part);
}

/**
 * The scenes of the held answers on the chapters of the directory as they are now: each scene takes the chapter that the directory gives today
 * (a scene that moved takes its new chapter), and a scene the directory does not know is left out (it is not in the book any more).
 * @param {{sceneId:string, spans:object[]}[]} scenes the held answers of the scenes
 * @param {{chapterId:string, sceneIds:string[]}[]} chapters the chapters of the directory in manuscript order
 * @returns {{sceneId:string, chapterId:string, spans:object[]}[]}
 */
export function scenesOnChapters(scenes, chapters) {
  const chapterOf = new Map();
  for (const chapter of chapters) for (const sceneId of chapter.sceneIds) chapterOf.set(sceneId, chapter.chapterId);
  const out = [];
  for (const scene of scenes) {
    const chapterId = chapterOf.get(scene.sceneId);
    if (chapterId !== undefined) out.push({ ...scene, chapterId });
  }
  return out;
}
