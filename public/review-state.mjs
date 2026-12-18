import { syncChapterFromScenes } from './project-tools.mjs';

/** Stable, text-free identity for a finding passed through the review apply worker. */
export function reviewFindingKey(issue) {
  if (!issue || typeof issue !== 'object') return '';
  return [
    issue.chapterId ?? '',
    issue.sceneId ?? '',
    issue.ruleId ?? issue.rule ?? '',
    issue.startOffset ?? '',
    issue.endOffset ?? '',
    issue.blockIndex ?? '',
    issue.start ?? '',
    issue.end ?? '',
    issue.id ?? '',
  ].join('\u001f');
}

/** Restore only the provider's original span text for the apply guard; request ownership stamps remain untouched. */
export function findingForVerification(issue) {
  if (!issue || typeof issue !== 'object' || typeof issue.sourceExpected !== 'string') return issue;
  return { ...issue, expected: issue.sourceExpected };
}

/** Remove only findings that the worker confirms it actually applied. */
export function removeAppliedFindings(items, appliedFindings) {
  const applied = new Set(
    (Array.isArray(appliedFindings) ? appliedFindings : []).map((issue) => reviewFindingKey(issue)).filter(Boolean)
  );
  if (!applied.size) return items;
  return items.filter((issue) => !applied.has(reviewFindingKey(issue)));
}

/** Replace the stale findings for the reviewed scenes while retaining every other scene's findings. */
export function mergeReviewedScenes(items, sceneIds, result) {
  const targets = new Set((Array.isArray(sceneIds) ? sceneIds : []).filter((id) => typeof id === 'string' && id));
  if (!targets.size) return items;
  const merged = items.filter((issue) => !targets.has(issue?.sceneId));
  for (const chapter of result?.chapters ?? []) {
    for (const issue of chapter?.issues ?? []) if (targets.has(issue?.sceneId)) merged.push(issue);
  }
  return merged;
}

/** Keep the combined list in the same chapter and block order as the manuscript. */
export function orderReviewItems(items, chapters) {
  const chapterOrder = new Map((chapters ?? []).map((chapter, index) => [chapter.id, index]));
  return items
    .map((issue, index) => ({ issue, index }))
    .sort(
      (a, b) =>
        (chapterOrder.get(a.issue.chapterId) ?? Number.MAX_SAFE_INTEGER) -
          (chapterOrder.get(b.issue.chapterId) ?? Number.MAX_SAFE_INTEGER) ||
        (a.issue.blockIndex ?? 0) - (b.issue.blockIndex ?? 0) ||
        (a.issue.start ?? 0) - (b.issue.start ?? 0) ||
        a.index - b.index
    )
    .map(({ issue }) => issue);
}

/** Commit a worker result while retaining every unaffected native scene and block reference. */
export function commitReviewCandidate(project, candidate, { allowScoped = true } = {}) {
  const count = candidate?.count;
  if (!project || !Array.isArray(project.chapters) || !Number.isSafeInteger(count) || count < 1)
    throw new TypeError('Invalid review apply result.');
  if (!Array.isArray(candidate.chapters) || candidate.chapters.length === 0)
    throw new TypeError('Review apply result has no chapters.');

  const appliedFindings = Array.isArray(candidate.appliedFindings) ? candidate.appliedFindings : [],
    sceneIds = [
      ...new Set(
        appliedFindings.map((issue) => issue?.sceneId).filter((id) => typeof id === 'string' && id.length > 0)
      ),
    ],
    hasCompleteSceneScope =
      allowScoped &&
      appliedFindings.length === count &&
      appliedFindings.every(
        (issue) =>
          typeof issue?.chapterId === 'string' &&
          issue.chapterId.length > 0 &&
          typeof issue?.sceneId === 'string' &&
          issue.sceneId.length > 0
      );

  if (hasCompleteSceneScope) {
    const grouped = new Map();
    for (const issue of appliedFindings) {
      const key = `${issue.chapterId}\u0000${issue.sceneId}`;
      if (!grouped.has(key)) grouped.set(key, { chapterId: issue.chapterId, sceneId: issue.sceneId });
    }
    const changes = [];
    for (const { chapterId, sceneId } of grouped.values()) {
      const chapter = project.chapters.find((item) => item.id === chapterId),
        workerChapter = candidate.chapters.find((item) => item.id === chapterId),
        scene = chapter?.scenes?.find((item) => item.id === sceneId),
        workerScene = workerChapter?.scenes?.find((item) => item.id === sceneId);
      if (!chapter || !Array.isArray(chapter.scenes) || !workerChapter || !scene || !Array.isArray(workerScene?.blocks))
        throw new Error('The worker result could not be matched to its original scene.');
      changes.push({ chapter, scene, beforeBlocks: scene.blocks, afterBlocks: workerScene.blocks });
    }

    const affectedChapters = new Set();
    for (const change of changes) {
      change.scene.blocks = change.afterBlocks;
      affectedChapters.add(change.chapter);
    }
    for (const chapter of affectedChapters) syncChapterFromScenes(chapter);

    const afterChapterBlocks = new Map([...affectedChapters].map((chapter) => [chapter, chapter.blocks]));
    return {
      mode: 'scoped',
      count,
      appliedFindings,
      sceneIds,
      chapterIds: [...new Set(changes.map((change) => change.chapter.id))],
      undo: {
        mode: 'scoped',
        sceneIds,
        changes,
        afterChapterBlocks,
      },
    };
  }

  const before = new Map(),
    seenChapters = new Set();
  for (const next of candidate.chapters) {
    const chapter = project.chapters.find((item) => item.id === next?.id);
    if (!chapter || !Array.isArray(next.blocks) || !Array.isArray(next.scenes))
      throw new Error('The worker result could not be matched to its original chapter.');
    if (seenChapters.has(chapter.id)) throw new Error('The worker returned a duplicate chapter.');
    seenChapters.add(chapter.id);
    if (!before.has(chapter.id)) before.set(chapter.id, { chapter, blocks: chapter.blocks, scenes: chapter.scenes });
    chapter.blocks = next.blocks;
    chapter.scenes = next.scenes;
  }
  return {
    mode: 'full',
    count,
    appliedFindings,
    sceneIds,
    chapterIds: [...before.keys()],
    undo: {
      mode: 'full',
      sceneIds,
      before,
      after: new Map(
        [...before].map(([id]) => {
          const chapter = project.chapters.find((item) => item.id === id);
          return [id, { chapter, blocks: chapter.blocks, scenes: chapter.scenes }];
        })
      ),
    },
  };
}

/** After a successful reversal, capture the opposite operation against the exact restored arrays. */
export function oppositeReviewCommit(undo) {
  if (undo.mode === 'full') return { ...undo, before: undo.after, after: undo.before };
  return {
    ...undo,
    changes: undo.changes.map(change => ({ ...change, beforeBlocks: change.afterBlocks, afterBlocks: change.beforeBlocks })),
    afterChapterBlocks: new Map([...undo.afterChapterBlocks.keys()].map(chapter => [chapter, chapter.blocks])),
  };
}

/** Restore only the scene arrays captured by the last F7 commit, if no later text commit replaced them. */
export function undoReviewCommit(project, undo) {
  if (!project || !undo) return null;
  if (undo.mode === 'scoped') {
    for (const change of undo.changes ?? []) {
      const chapter = project.chapters.find((item) => item.id === change.chapter.id),
        scene = chapter?.scenes?.find((item) => item.id === change.scene.id);
      if (
        chapter !== change.chapter ||
        scene !== change.scene ||
        scene.blocks !== change.afterBlocks ||
        chapter.blocks !== undo.afterChapterBlocks.get(chapter)
      )
        return null;
    }
    const chapters = new Set();
    for (const change of undo.changes) {
      change.scene.blocks = change.beforeBlocks;
      chapters.add(change.chapter);
    }
    for (const chapter of chapters) syncChapterFromScenes(chapter);
    return {
      mode: 'scoped',
      sceneIds: [...undo.sceneIds],
      chapterIds: [...new Set([...chapters].map((chapter) => chapter.id))],
    };
  }
  if (undo.mode === 'full') {
    for (const [id, after] of undo.after ?? []) {
      const chapter = project.chapters.find((item) => item.id === id);
      if (chapter !== after.chapter || chapter.blocks !== after.blocks || chapter.scenes !== after.scenes) return null;
    }
    for (const [id, before] of undo.before ?? []) {
      before.chapter.blocks = before.blocks;
      before.chapter.scenes = before.scenes;
    }
    return {
      mode: 'full',
      sceneIds: [...(undo.sceneIds ?? [])],
      chapterIds: [...(undo.before?.keys?.() ?? [])],
    };
  }
  return null;
}
