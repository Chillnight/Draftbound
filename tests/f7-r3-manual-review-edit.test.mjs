import assert from 'node:assert/strict';
import { createAuthorJobEngine } from '../public/author-job-engine.mjs';
import { applySafeIssues } from '../public/review-tools.mjs';
import { commitReviewCandidate, removeAppliedFindings, undoReviewCommit } from '../public/review-state.mjs';
import { syncChapterFromScenes } from '../public/project-tools.mjs';
import { MANUAL_REVIEW_EDIT_INTENT, validateManualReviewEdit } from '../public/manual-review-edit.mjs';
import { createSourceTracker } from '../language-engine/context/source-client.mjs';
import { verifyBeforeApply } from '../language-engine/context/apply-guard.mjs';

function textOfBlock(block) {
  return block.runs.map((run) => run.text).join('');
}

function makeProject(blockTexts) {
  const chapter = {
    id: 'chapter-1',
    title: 'Chapter 1',
    scenes: [
      {
        id: 'scene-1',
        title: 'Scene 1',
        blocks: blockTexts.map((text) => ({ runs: [{ text }] })),
      },
    ],
    blocks: [],
  };
  syncChapterFromScenes(chapter);
  return { id: 'project-1', language: 'de-DE', writingMode: 'chapter', chapters: [chapter] };
}

function makeFinding(project, expected, { hint = true } = {}) {
  const chapter = project.chapters[0],
    scene = chapter.scenes[0],
    blockIndex = scene.blocks.findIndex((block) => textOfBlock(block).includes(expected));
  assert.notEqual(blockIndex, -1, `expected source text: ${expected}`);
  const blockText = textOfBlock(scene.blocks[blockIndex]),
    start = blockText.indexOf(expected),
    end = start + expected.length,
    sceneStartOffset = scene.blocks.slice(0, blockIndex).reduce((offset, block) => offset + textOfBlock(block).length + 2, 0) + start,
    kind = hint ? 'hint' : 'formatting';
  return {
    id: hint ? 'hint-1' : 'format-1',
    kind,
    findingKind: hint ? 'hint' : 'error',
    canApply: !hint,
    safeAutoApply: false,
    chapterId: chapter.id,
    sceneId: scene.id,
    sceneBlockIndex: blockIndex,
    blockIndex,
    start,
    end,
    sceneStartOffset,
    sceneEndOffset: sceneStartOffset + expected.length,
    expected,
    sourceExpected: expected,
    contextBefore: blockText.slice(Math.max(0, start - 16), start),
    contextAfter: blockText.slice(end, end + 16),
    ruleId: hint ? 'manual-hint-test' : 'format-test',
  };
}

function validate(issue, project, replacement, intent = MANUAL_REVIEW_EDIT_INTENT) {
  return validateManualReviewEdit(issue, { replacement, intent, project });
}

const phrase = 'Das braune Bergziegel',
  edit = 'Die braunen Bergziegel',
  source = 'A😀. Das braune Bergziegel steht hier.';
let project = makeProject([source]),
  hint = makeFinding(project, phrase);

assert.equal(validate(hint, project, edit, null).reason, 'manual-intent-required');
assert.equal(validate(hint, project, edit).ok, true, 'an explicit manual intent accepts an exact single-block hint span');
assert.equal(hint.canApply, false, 'manual validation never changes the engine applicability flag');
assert.equal(hint.safeAutoApply, false, 'manual validation never changes safe-auto eligibility');
assert.equal(validate(hint, project, '').reason, 'invalid-replacement', 'empty replacements are rejected');
assert.equal(validate(hint, project, phrase).reason, 'invalid-replacement', 'no-op replacements are rejected');
assert.equal(validate(hint, project, 'x'.repeat(10001)).reason, 'invalid-replacement', 'replacement bounds are enforced');
assert.equal(validate({ ...hint, kind: 'formatting' }, project, edit).reason, 'not-advisory-hint');

const staleContextProject = makeProject([source]),
  staleContextHint = makeFinding(staleContextProject, phrase);
staleContextProject.chapters[0].scenes[0].blocks[0].runs[0].text = source.replace('A😀.', 'Z😀.');
syncChapterFromScenes(staleContextProject.chapters[0]);
assert.equal(validate(staleContextHint, staleContextProject, edit).reason, 'span-text-changed', 'stale surrounding context is rejected');

const staleSpanProject = makeProject([source]),
  staleSpanHint = makeFinding(staleSpanProject, phrase);
staleSpanProject.chapters[0].scenes[0].blocks[0].runs[0].text = source.replace(phrase, 'Die braunen Bergziegel');
syncChapterFromScenes(staleSpanProject.chapters[0]);
assert.equal(validate(staleSpanHint, staleSpanProject, edit).reason, 'span-text-changed', 'changed anchor text is rejected');

const splitProject = makeProject(['Das braune', 'Bergziegel']),
  splitHint = makeFinding(splitProject, 'Das braune');
splitHint.sourceExpected = 'Das braune\n\nBergziegel';
splitHint.sceneEndOffset = splitHint.sceneStartOffset + splitHint.sourceExpected.length;
assert.equal(validate(splitHint, splitProject, edit).reason, 'invalid-anchor', 'cross-block source spans are rejected');

const surrogateProject = makeProject(['A😀B']),
  surrogateText = textOfBlock(surrogateProject.chapters[0].scenes[0].blocks[0]),
  splitSurrogate = makeFinding(surrogateProject, surrogateText.slice(2, 3));
assert.equal(validate(splitSurrogate, surrogateProject, 'x').reason, 'invalid-anchor', 'UTF-16 surrogate boundaries are preserved');

const trackerProject = makeProject(['unchanged scene text']),
  trackerScene = trackerProject.chapters[0].scenes[0];
let sessionEpoch = 'session-1', projectGeneration = 1, projectIncarnation = 'incarnation-1';
const tracker = createSourceTracker({
  getSessionEpoch: () => sessionEpoch,
  getProjectGeneration: () => projectGeneration,
  getSavedRevision: () => 1,
  getProjectIncarnation: () => projectIncarnation,
});
const identity = tracker.identityFor(trackerProject, trackerScene);
assert.equal(tracker.isCurrent(identity, trackerProject, trackerScene), true, 'the actual source tracker accepts the current scene identity');
tracker.noteWrite(`scene:${trackerScene.id}`, 'manual-review-test');
assert.equal(tracker.isCurrent(identity, trackerProject, trackerScene), false, 'a scene write invalidates its prior identity');
tracker.dispose('project-replaced');
projectIncarnation = 'incarnation-2';
const replacementTracker = createSourceTracker({
  getSessionEpoch: () => sessionEpoch,
  getProjectGeneration: () => projectGeneration,
  getSavedRevision: () => 1,
  getProjectIncarnation: () => projectIncarnation,
});
assert.equal(replacementTracker.isCurrent(identity, trackerProject, trackerScene), false, 'a replaced project incarnation rejects the old identity');
replacementTracker.dispose('test-complete');

assert.equal(
  verifyBeforeApply(hint, {
    tracker: {},
    project,
    scene: project.chapters[0].scenes[0],
    sceneText: source,
    current: { configurationId: 'id', configurationRevision: 'revision', utilityIncarnation: 'utility' },
  }).reason,
  'not-applicable',
  'the unchanged engine guard still denies a canApply=false advisory hint'
);
assert.equal(applySafeIssues(project, [{ ...hint, replacement: edit }]), 0, 'manual hints are excluded from safe automatic application');

const mixedProject = makeProject(['Das braune Bergziegel. wieder wieder']),
  mixedText = textOfBlock(mixedProject.chapters[0].scenes[0].blocks[0]),
  manualHint = makeFinding(mixedProject, phrase),
  formatIssue = makeFinding(mixedProject, 'wieder wieder', { hint: false }),
  workerProject = structuredClone(mixedProject),
  worker = createAuthorJobEngine(),
  candidate = await worker('review-apply', {
    project: workerProject,
    selected: [
      { issue: manualHint, replacement: edit },
      { issue: formatIssue, replacement: 'wieder' },
    ],
  });
assert.equal(candidate.count, 2, 'the existing worker accepts an explicit mixed manual and regular batch');
assert.equal(textOfBlock(candidate.chapters[0].scenes[0].blocks[0]), 'Die braunen Bergziegel. wieder');
assert.equal(manualHint.canApply, false, 'the mixed worker batch leaves the hint classification contract untouched');

const committed = commitReviewCandidate(mixedProject, candidate, { allowScoped: true });
assert.equal(committed.mode, 'scoped', 'the existing scoped commit path handles manual and regular edits');
assert.equal(textOfBlock(mixedProject.chapters[0].scenes[0].blocks[0]), 'Die braunen Bergziegel. wieder');
assert.equal(removeAppliedFindings([manualHint, formatIssue], candidate.appliedFindings).length, 0, 'applied findings are removed by their original identities');
const reverted = undoReviewCommit(mixedProject, committed.undo);
assert.equal(reverted.mode, 'scoped', 'the existing scoped undo path restores the whole mixed batch');
assert.equal(textOfBlock(mixedProject.chapters[0].scenes[0].blocks[0]), mixedText);

console.log('PASS manual review edit regression checks');
