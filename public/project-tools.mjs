import { countWords } from '../language-engine/analysis/word-pattern.mjs';
const clone = (value) => structuredClone(value);
const blankBlock = () => ({ runs: [{ text: '' }] });
const blockText = (block) => block.runs.map((run) => run.text).join('');
const wordCount = (text) => countWords(text);
export function flattenScenes(scenes, { copy = true } = {}) {
  const blocks = [];
  for (const [index, scene] of scenes.entries()) {
    if (index) blocks.push(blankBlock());
    blocks.push(...(copy ? clone(scene.blocks) : scene.blocks));
  }
  return blocks;
}

/** Rebuild only missing compatibility projections on trusted, compact editor data. */
export function restoreSceneProjections(project) {
  for (const chapter of project.chapters) {
    if (chapter.blocks === undefined && Array.isArray(chapter.scenes))
      chapter.blocks = flattenScenes(chapter.scenes, { copy: false });
  }
  return project;
}
const blankScene = (id, index, values = {}) => ({
  id,
  title: values.title || `Szene ${index + 1}`,
  status: values.status || 'idea',
  synopsis: values.synopsis || '',
  notes: values.notes || '',
  tags: values.tags || '',
  pov: values.pov || '',
  place: values.place || '',
  storyline: values.storyline || '',
  blocks: clone(values.blocks ?? [blankBlock()]),
  include: values.include !== false,
  wordGoal: values.wordGoal || 0,
  modifiedAt: values.modifiedAt || '',
  links: clone(values.links || []),
});
const textOfBlocks = (blocks) => blocks.map(blockText).join('\n\n');

export function findScene(project, sceneId) {
  for (const chapter of project.chapters) {
    const scene = chapter.scenes.find((item) => item.id === sceneId);
    if (scene)
      return {
        chapter,
        scene,
        chapterIndex: project.chapters.indexOf(chapter),
        sceneIndex: chapter.scenes.indexOf(scene),
      };
  }
  return undefined;
}

/** Return the selected editable scene object; chapter.blocks remains a projection. */
export function materializeScene(chapter, sceneId) {
  const scene = chapter.scenes.find((item) => item.id === sceneId);
  if (!scene) throw new Error('Szene nicht gefunden.');
  return scene;
}

export function sceneBlockMap(scenes) {
  const map = [];
  let flatIndex = 0;
  scenes.forEach((scene, sceneIndex) => {
    if (sceneIndex) map.push({ flatIndex: flatIndex++, sceneId: null, sceneBlockIndex: null, isSeparator: true });
    scene.blocks.forEach((_, sceneBlockIndex) =>
      map.push({ flatIndex: flatIndex++, sceneId: scene.id, sceneBlockIndex, isSeparator: false })
    );
  });
  return map;
}

/** Keep the legacy manuscript consumer view flattened, inserting a blank paragraph between scenes. */
export function syncChapterFromScenes(chapter, options) {
  chapter.blocks = flattenScenes(chapter.scenes, options);
  return sceneBlockMap(chapter.scenes);
}

export const synchronizeChapterBlocks = syncChapterFromScenes;

export function mapFlatBlockToScene(chapter, flatBlockIndex) {
  if (!Number.isInteger(flatBlockIndex) || flatBlockIndex < 0) return undefined;
  return sceneBlockMap(chapter.scenes)[flatBlockIndex];
}

/** Copy edits to the compatibility block array back into the same scene layout. */
export function syncScenesFromChapter(chapter) {
  const map = sceneBlockMap(chapter.scenes);
  if (!Array.isArray(chapter.blocks) || chapter.blocks.length !== map.length) {
    throw new Error(
      'Die Absatzstruktur wurde geändert. Synchronisiere die Szene direkt, bevor du den Flachtext zurückspielst.'
    );
  }
  for (const entry of map) {
    const block = chapter.blocks[entry.flatIndex];
    if (entry.isSeparator) {
      if (textOfBlocks([block]).trim())
        throw new Error('Ein Szenentrennabsatz kann nicht als Manuskripttext verwendet werden.');
    }
  }
  // Old arrays may still belong to history, editor text metrics or anchor rebases.
  let flatIndex = 0;
  for (const scene of chapter.scenes) {
    scene.blocks = scene.blocks.map(() => clone(chapter.blocks[flatIndex++]));
    flatIndex++;
  }
  syncChapterFromScenes(chapter);
  return map;
}

/** Replace one legacy flat block and write it through to its owning scene. */
export function updateFlatBlock(chapter, flatBlockIndex, block) {
  const mapping = mapFlatBlockToScene(chapter, flatBlockIndex);
  if (!mapping) throw new Error('Absatz nicht gefunden.');
  if (mapping.isSeparator) throw new Error('Ein Szenentrennabsatz kann nicht als Manuskripttext verwendet werden.');
  const scene = materializeScene(chapter, mapping.sceneId);
  scene.blocks = scene.blocks.with(mapping.sceneBlockIndex, clone(block));
  syncChapterFromScenes(chapter);
  return mapping;
}

export function updateSceneBlocks(chapter, sceneId, blocks, { copy = true } = {}) {
  const scene = materializeScene(chapter, sceneId);
  scene.blocks = copy ? clone(blocks) : blocks;
  return syncChapterFromScenes(chapter, { copy });
}

function nextId() {
  return globalThis.crypto.randomUUID();
}
function collectStoredIds(project, excludedTrashId, excludedChapterId) {
  const ids = new Set([project.id]);
  const addScene = (scene) => ids.add(scene.id);
  const addChapter = (chapter) => {
    ids.add(chapter.id);
    chapter.scenes.forEach(addScene);
  };
  project.chapters.filter((chapter) => chapter.id !== excludedChapterId).forEach(addChapter);
  for (const collection of [
    'notes',
    'world',
    'dictionaries',
    'relationships',
    'timeline',
    'research',
    'snapshots',
    'comments',
    'collections',
  ]) {
    for (const item of project[collection] || []) ids.add(item.id);
  }
  for (const record of project.trash || []) {
    if (record.id === excludedTrashId) continue;
    ids.add(record.id);
    if (record.type === 'chapter') addChapter(record.item);
    else if (record.type === 'scene') addScene(record.item);
  }
  return ids;
}
function unusedId(project) {
  const used = collectStoredIds(project);
  let id = nextId();
  while (used.has(id)) id = nextId();
  return id;
}
function assertAvailable(ids, candidate, name) {
  if (ids.has(candidate))
    throw new Error(`${name} kann nicht wiederhergestellt werden, weil seine ID bereits verwendet wird.`);
  ids.add(candidate);
}
function defaultChapter(index, values = {}, sceneId = nextId()) {
  const chapterId = values.id || nextId();
  const scene = blankScene(sceneId, 0, { title: values.sceneTitle || 'Szene 1' });
  const chapter = {
    id: chapterId,
    title: values.title || `Kapitel ${index + 1}`,
    status: values.status || 'idea',
    synopsis: values.synopsis || '',
    notes: values.notes || '',
    tags: values.tags || '',
    pov: values.pov || '',
    place: values.place || '',
    storyline: values.storyline || '',
    include: values.include !== false,
    scenes: [scene],
    blocks: [],
  };
  syncChapterFromScenes(chapter);
  return chapter;
}

export function addChapter(project, values = {}) {
  const chapterId = values.id || unusedId(project);
  const sceneId = unusedId(project);
  const used = collectStoredIds(project);
  assertAvailable(used, chapterId, 'Kapitel');
  assertAvailable(used, sceneId, 'Szene');
  const chapter = defaultChapter(project.chapters.length, values, sceneId);
  chapter.id = chapterId;
  if (values.scenes) {
    if (!values.scenes.length) throw new Error('Ein Kapitel muss mindestens eine Szene enthalten.');
    chapter.scenes = clone(values.scenes);
  }
  if (values.blocks) {
    chapter.scenes[0].blocks = clone(values.blocks);
  }
  syncChapterFromScenes(chapter);
  project.chapters.push(chapter);
  return chapter;
}

export function addScene(project, chapterId, values = {}, position) {
  const chapter = project.chapters.find((item) => item.id === chapterId);
  if (!chapter) throw new Error('Kapitel nicht gefunden.');
  const id = values.id || unusedId(project);
  assertAvailable(collectStoredIds(project), id, 'Szene');
  const scene = blankScene(id, chapter.scenes.length, values);
  const index = Number.isInteger(position)
    ? Math.max(0, Math.min(position, chapter.scenes.length))
    : chapter.scenes.length;
  chapter.scenes.splice(index, 0, scene);
  syncChapterFromScenes(chapter);
  return scene;
}

export function moveScene(project, sceneId, targetChapterId, targetIndex) {
  const source = findScene(project, sceneId);
  const target = project.chapters.find((item) => item.id === targetChapterId);
  if (!source) throw new Error('Szene nicht gefunden.');
  if (!target) throw new Error('Zielkapitel nicht gefunden.');
  const sourcePlaceholder =
    source.chapter !== target && source.chapter.scenes.length === 1 ? blankScene(unusedId(project), 0) : null;
  const [scene] = source.chapter.scenes.splice(source.sceneIndex, 1);
  if (sourcePlaceholder) source.chapter.scenes.push(sourcePlaceholder);
  const index = Number.isInteger(targetIndex)
    ? Math.max(0, Math.min(targetIndex, target.scenes.length))
    : target.scenes.length;
  target.scenes.splice(index, 0, scene);
  if (source.chapter !== target) syncChapterFromScenes(source.chapter);
  syncChapterFromScenes(target);
  return { scene, fromChapterId: source.chapter.id, toChapterId: target.id, index };
}

function locateSceneGroup(project, sceneIds) {
  if (!Array.isArray(sceneIds) || !sceneIds.length) throw new Error('Wähle mindestens eine Szene aus.');
  const ids = [...new Set(sceneIds)];
  if (ids.some((id) => typeof id !== 'string' || !id)) throw new Error('Ungültige Szenen-ID.');
  const locations = [];
  const seen = new Map(ids.map((id) => [id, 0]));
  for (const [chapterIndex, chapter] of project.chapters.entries()) {
    for (const [sceneIndex, scene] of chapter.scenes.entries()) {
      if (!seen.has(scene.id)) continue;
      seen.set(scene.id, seen.get(scene.id) + 1);
      locations.push({ chapter, chapterIndex, scene, sceneIndex });
    }
  }
  for (const id of ids) {
    const count = seen.get(id);
    if (!count) throw new Error('Szene nicht gefunden.');
    if (count !== 1) throw new Error('Die Szenen-ID ist im Manuskript mehrfach vorhanden.');
  }
  return locations.sort((a, b) => a.chapterIndex - b.chapterIndex || a.sceneIndex - b.sceneIndex);
}

function allocateIdFrom(used) {
  let id = nextId();
  while (used.has(id)) id = nextId();
  used.add(id);
  return id;
}

/** Move several existing scenes as one manuscript-ordered group without changing their IDs. */
export function moveScenes(project, sceneIds, targetChapterId, targetIndex) {
  const locations = locateSceneGroup(project, sceneIds);
  const targets = project.chapters.filter((chapter) => chapter.id === targetChapterId);
  if (targets.length !== 1) throw new Error('Zielkapitel nicht gefunden oder mehrfach vorhanden.');
  const target = targets[0];
  const moving = locations.map((location) => location.scene);
  const selected = new Set(moving.map((scene) => scene.id));
  const nextScenes = new Map(
    project.chapters.map((chapter) => [chapter, chapter.scenes.filter((scene) => !selected.has(scene.id))])
  );
  const requestedIndex = Number.isInteger(targetIndex)
    ? Math.max(0, Math.min(targetIndex, target.scenes.length))
    : target.scenes.length;
  const selectedBeforeTarget = locations.filter(
    (location) => location.chapter === target && location.sceneIndex < requestedIndex
  ).length;
  const targetScenes = nextScenes.get(target);
  const index = Math.max(0, Math.min(requestedIndex - selectedBeforeTarget, targetScenes.length));

  const usedIds = collectStoredIds(project);
  for (const chapter of project.chapters) {
    if (chapter !== target && chapter.scenes.length && !nextScenes.get(chapter).length) {
      nextScenes.get(chapter).push(blankScene(allocateIdFrom(usedIds), 0));
    }
  }
  targetScenes.splice(index, 0, ...moving);

  const changed = project.chapters.some((chapter) => {
    const next = nextScenes.get(chapter);
    return chapter.scenes.length !== next.length || chapter.scenes.some((scene, position) => scene !== next[position]);
  });
  if (!changed)
    return {
      scenes: moving,
      fromChapterIds: [...new Set(locations.map((item) => item.chapter.id))],
      toChapterId: target.id,
      index,
      changed: false,
    };

  for (const chapter of project.chapters) {
    const next = nextScenes.get(chapter);
    if (chapter.scenes.length !== next.length || chapter.scenes.some((scene, position) => scene !== next[position])) {
      chapter.scenes.splice(0, chapter.scenes.length, ...next);
      syncChapterFromScenes(chapter, { copy: false });
    }
  }
  return {
    scenes: moving,
    fromChapterIds: [...new Set(locations.map((item) => item.chapter.id))],
    toChapterId: target.id,
    index,
    changed: true,
  };
}

function ensureTrashRoom(project) {
  project.trash ||= [];
  if (project.trash.length >= 100)
    throw new Error('Der Papierkorb ist voll. Entferne dort erst Einträge, bevor du weitere Datensätze löschst.');
}

function prepareTrash(project, record) {
  ensureTrashRoom(project);
  const id = unusedId(project);
  return { ...record, id };
}

export function deleteScene(project, chapterId, sceneId) {
  const chapter = project.chapters.find((item) => item.id === chapterId);
  const index = chapter?.scenes.findIndex((item) => item.id === sceneId) ?? -1;
  if (!chapter || index < 0) throw new Error('Szene nicht gefunden.');
  const scene = chapter.scenes[index];
  const record = prepareTrash(project, {
    type: 'scene',
    targetId: scene.id,
    parentChapterId: chapter.id,
    position: index,
    deletedAt: new Date().toISOString(),
    item: clone(scene),
  });
  chapter.scenes.splice(index, 1);
  project.trash.push(record);
  if (!chapter.scenes.length) chapter.scenes.push(blankScene(unusedId(project), 0));
  syncChapterFromScenes(chapter);
  return record;
}

/** Move a scene group into recoverable trash in one capacity-checked mutation. */
export function trashScenes(project, sceneIds) {
  const locations = locateSceneGroup(project, sceneIds);
  const trash = project.trash ?? [];
  if (!Array.isArray(trash)) throw new Error('Der Papierkorb ist ungültig.');
  if (trash.length + locations.length > 100) {
    throw new Error('Der Papierkorb ist voll. Entferne dort erst Einträge, bevor du weitere Datensätze löschst.');
  }

  const usedIds = collectStoredIds(project);
  const deletedAt = new Date().toISOString();
  const records = locations.map(({ chapter, scene, sceneIndex }) => ({
    id: allocateIdFrom(usedIds),
    type: 'scene',
    targetId: scene.id,
    parentChapterId: chapter.id,
    position: sceneIndex,
    deletedAt,
    item: clone(scene),
  }));
  const selected = new Set(locations.map((location) => location.scene.id));
  const nextScenes = new Map(
    project.chapters.map((chapter) => [chapter, chapter.scenes.filter((scene) => !selected.has(scene.id))])
  );
  for (const chapter of project.chapters) {
    if (chapter.scenes.length && !nextScenes.get(chapter).length) {
      const placeholder = blankScene(allocateIdFrom(usedIds), 0);
      nextScenes.get(chapter).push(placeholder);
    }
  }

  project.trash ||= [];
  project.trash.push(...records);
  for (const chapter of project.chapters) {
    const next = nextScenes.get(chapter);
    if (chapter.scenes.length !== next.length || chapter.scenes.some((scene, position) => scene !== next[position])) {
      chapter.scenes.splice(0, chapter.scenes.length, ...next);
      syncChapterFromScenes(chapter, { copy: false });
    }
  }
  return records;
}

export function deleteChapter(project, chapterId) {
  const index = project.chapters.findIndex((item) => item.id === chapterId);
  if (index < 0) throw new Error('Kapitel nicht gefunden.');
  const chapter = project.chapters[index];
  const record = prepareTrash(project, {
    type: 'chapter',
    targetId: chapter.id,
    parentChapterId: null,
    position: index,
    deletedAt: new Date().toISOString(),
    item: clone(chapter),
  });
  project.chapters.splice(index, 1);
  project.trash.push(record);
  return record;
}

export function restoreScene(project, trashId, targetChapterId, position) {
  const trashIndex = project.trash.findIndex((item) => item.id === trashId && item.type === 'scene');
  if (trashIndex < 0) throw new Error('Szene nicht im Papierkorb gefunden.');
  const record = project.trash[trashIndex];
  const chapterId = targetChapterId || record.parentChapterId;
  const chapter = project.chapters.find((item) => item.id === chapterId);
  if (!chapter) throw new Error('Das ursprüngliche Kapitel fehlt. Wähle ein vorhandenes Zielkapitel.');
  const used = collectStoredIds(project, trashId);
  assertAvailable(used, record.item.id, 'Szene');
  project.trash.splice(trashIndex, 1);
  const index = Number.isInteger(position)
    ? Math.max(0, Math.min(position, chapter.scenes.length))
    : Math.min(record.position, chapter.scenes.length);
  chapter.scenes.splice(index, 0, clone(record.item));
  syncChapterFromScenes(chapter);
  return record.item;
}

export function restoreChapter(project, trashId) {
  const trashIndex = project.trash.findIndex((item) => item.id === trashId && item.type === 'chapter');
  if (trashIndex < 0) throw new Error('Kapitel nicht im Papierkorb gefunden.');
  const record = project.trash[trashIndex];
  const used = collectStoredIds(project, trashId);
  assertAvailable(used, record.item.id, 'Kapitel');
  for (const scene of record.item.scenes) assertAvailable(used, scene.id, 'Szene');
  project.trash.splice(trashIndex, 1);
  const index = Math.max(0, Math.min(record.position, project.chapters.length));
  const chapter = clone(record.item);
  syncChapterFromScenes(chapter);
  project.chapters.splice(index, 0, chapter);
  return chapter;
}

export function restoreTrash(project, trashId, targetChapterId, position) {
  const record = project.trash.find((item) => item.id === trashId);
  if (!record) throw new Error('Eintrag nicht im Papierkorb gefunden.');
  return record.type === 'scene'
    ? restoreScene(project, trashId, targetChapterId, position)
    : restoreChapter(project, trashId);
}

/** W7-BackupRecovery: snapshot content shared by the legacy list and the snapshot store; does not touch the project. */
function snapshotBody(project, targetId, label) {
  const selected = findScene(project, targetId);
  let snapshot;
  if (selected)
    snapshot = {
      label,
      targetType: 'scene',
      targetId,
      chapterId: selected.chapter.id,
      title: selected.scene.title,
      blocks: clone(selected.scene.blocks),
    };
  else {
    const chapter = project.chapters.find((item) => item.id === targetId);
    if (!chapter) throw new Error('Kapitel oder Szene für den Schnappschuss nicht gefunden.');
    snapshot = {
      label,
      targetType: 'chapter',
      targetId,
      chapterId: chapter.id,
      title: chapter.title,
      blocks: clone(chapter.blocks),
      scenes: clone(chapter.scenes),
      chapterMeta: {
        status: chapter.status,
        synopsis: chapter.synopsis,
        notes: chapter.notes,
        tags: chapter.tags,
        pov: chapter.pov,
        place: chapter.place,
        storyline: chapter.storyline,
        include: chapter.include,
      },
    };
  }
  const sceneIds = new Set(selected ? [targetId] : snapshot.scenes.map((s) => s.id));
  snapshot.comments = clone((project.comments || []).filter((c) => sceneIds.has(c.sceneId)));
  return snapshot;
}

/** Legacy embedded snapshot list (schema 2). W7-BackupRecovery: no 50-item limit; nothing is ever dropped automatically. */
export function createSnapshot(project, targetId, label = '') {
  const snapshot = {
    id: unusedId(project),
    createdAt: new Date().toISOString(),
    ...snapshotBody(project, targetId, label),
  };
  project.snapshots ||= [];
  project.snapshots.push(snapshot);
  return snapshot;
}

/** W7-BackupRecovery: record for the snapshot store (id and time assigned here); the project is not modified. */
export function buildSnapshotRecord(project, targetId, label = '') {
  return { id: nextId(), createdAt: new Date().toISOString(), ...snapshotBody(project, targetId, label) };
}

export function restoreSnapshot(project, snapshotId) {
  const snapshot = (project.snapshots || []).find((item) => item.id === snapshotId);
  if (!snapshot) throw new Error('Schnappschuss nicht gefunden.');
  return applySnapshotRecord(project, snapshot);
}

/** W7-BackupRecovery: applies a snapshot record (store record or legacy embedded entry) with the same rules as before. */
export function applySnapshotRecord(project, snapshot) {
  if (snapshot.targetType === 'scene') {
    const selected = findScene(project, snapshot.targetId);
    if (!selected) throw new Error('Die Szene dieses Schnappschusses ist nicht mehr vorhanden.');
    const outside = new Set((project.comments || []).filter((c) => c.sceneId !== snapshot.targetId).map((c) => c.id));
    if ((snapshot.comments || []).some((c) => outside.has(c.id)))
      throw Error('Eine Kommentar-ID des Schnappschusses wird inzwischen anderweitig verwendet.');
    selected.scene.title = snapshot.title;
    selected.scene.blocks = clone(snapshot.blocks);
    if (snapshot.comments)
      project.comments = [
        ...(project.comments || []).filter((c) => c.sceneId !== snapshot.targetId),
        ...clone(snapshot.comments),
      ];
    syncChapterFromScenes(selected.chapter);
    return selected.scene;
  }
  const chapter = project.chapters.find((item) => item.id === snapshot.targetId);
  if (!chapter) throw new Error('Das Kapitel dieses Schnappschusses ist nicht mehr vorhanden.');
  const used = collectStoredIds(project, undefined, chapter.id);
  const local = new Set();
  for (const scene of snapshot.scenes) {
    if (local.has(scene.id)) throw new Error('Der Schnappschuss enthält doppelte Szenen-IDs.');
    local.add(scene.id);
    assertAvailable(used, scene.id, 'Szene');
  }
  const previousSceneIds = new Set(chapter.scenes.map((s) => s.id));
  const restoredSceneIds = new Set(snapshot.scenes.map((s) => s.id));
  const outside = new Set(
    (project.comments || [])
      .filter((c) => !previousSceneIds.has(c.sceneId) && !restoredSceneIds.has(c.sceneId))
      .map((c) => c.id)
  );
  if ((snapshot.comments || []).some((c) => outside.has(c.id)))
    throw Error('Eine Kommentar-ID des Schnappschusses wird inzwischen anderweitig verwendet.');
  chapter.title = snapshot.title;
  Object.assign(chapter, clone(snapshot.chapterMeta));
  chapter.scenes = clone(snapshot.scenes);
  if (snapshot.comments) {
    const removed = (project.comments || []).filter(
      (c) =>
        previousSceneIds.has(c.sceneId) &&
        !restoredSceneIds.has(c.sceneId) &&
        !snapshot.comments.some((s) => s.id === c.id)
    );
    for (const c of removed)
      c.anchor = {
        ...c.anchor,
        state: 'orphaned',
        reason: 'snapshot-scene-removed',
        orphanedAt: new Date().toISOString(),
      };
    project.comments = [
      ...(project.comments || []).filter((c) => !previousSceneIds.has(c.sceneId) && !restoredSceneIds.has(c.sceneId)),
      ...removed,
      ...clone(snapshot.comments),
    ];
  }
  syncChapterFromScenes(chapter);
  return chapter;
}

export function sceneWordCount(scene) {
  return wordCount(textOfBlocks(scene.blocks));
}

/** Return the block owners used by book exports, including chapter-only legacy documents. */
export function includedBookParts(chapter) {
  if (chapter.include === false) return [];
  if (!chapter.scenes?.length) return [chapter];
  if (chapter.scenes.length === 1) return chapter.scenes[0].include === false ? [] : [chapter];
  return chapter.scenes.filter(scene => scene.include !== false);
}

export function bookExportCounts(project, countWords = sceneWordCount) {
  let chapters = 0, words = 0;
  for (const chapter of project.chapters) {
    const parts = includedBookParts(chapter);
    if (!parts.length) continue;
    chapters++;
    for (const part of parts) words += countWords(part);
  }
  return { chapters, words };
}

export function chapterWordCount(chapter, { includedOnly = false } = {}) {
  if (includedOnly && chapter.include === false) return 0;
  if (!Array.isArray(chapter.scenes)) return wordCount(textOfBlocks(chapter.blocks));
  return chapter.scenes.reduce(
    (sum, scene) => sum + (includedOnly && scene.include === false ? 0 : sceneWordCount(scene)),
    0
  );
}

export function projectWordCount(project, { includedOnly = false } = {}) {
  return project.chapters.reduce((sum, chapter) => sum + chapterWordCount(chapter, { includedOnly }), 0);
}

export function blocksWordCount(blocks) {
  return Array.isArray(blocks) ? wordCount(textOfBlocks(blocks)) : 0;
}

export function projectDictionaryWords(project) {
  return [
    ...new Set([
      ...(project.personalWords || []),
      ...(project.dictionaries || []).flatMap((dictionary) => dictionary.words),
    ]),
  ];
}

export function recordWritingProgress(project, words, date = new Date().toISOString().slice(0, 10)) {
  if (!Number.isInteger(words) || words < 0 || words > 10000000) throw new Error('Ungültiger Tagesfortschritt.');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ||
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
  ) {
    throw new Error('Ungültiges Fortschrittsdatum.');
  }
  project.writingProgress ||= {};
  project.writingProgress[date] = words;
  const dates = Object.keys(project.writingProgress).sort();
  for (const oldDate of dates.slice(0, Math.max(0, dates.length - 20000))) delete project.writingProgress[oldDate];
  return { date, words };
}
