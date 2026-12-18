import { projectForStorage } from './project-format.mjs';
import { copyBlockValue } from './scene-pack.mjs';

// Retain strings by value. Mutable formatting, runs and image metadata may
// change in place during an edit or while the previous save is in flight.
function plain(block) {
  const run = block?.runs?.[0];
  return block?.runs?.length === 1 && typeof run?.text === 'string' &&
    Object.keys(block).length === 1 && Object.keys(run).length === 1;
}

function equalValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equalValue(a[key], b[key]));
}

export function captureSceneBaseline(project) {
  const stored = projectForStorage(project);
  if (stored.chapters.some(chapter => chapter.blocks !== undefined || !chapter.scenes?.length)) return;
  return { id:stored.id, schemaVersion:stored.schemaVersion, chapters:stored.chapters.map(chapter => ({
    id:chapter.id, scenes:chapter.scenes.map(scene => ({
      id:scene.id, blocks:scene.blocks.map(block => plain(block) ? block.runs[0].text : copyBlockValue(block)),
    })),
  })) };
}

function sameStructure(current, previous) {
  return previous && current.id === previous.id && current.schemaVersion === previous.schemaVersion &&
    current.chapters.length === previous.chapters.length && current.chapters.every((chapter, i) => {
      const old = previous.chapters[i];
      return chapter.id === old.id && chapter.scenes.length === old.scenes.length &&
        chapter.scenes.every((scene, j) => scene.id === old.scenes[j].id);
    });
}

export function sparseProject(project, changed) {
  const chapters = project.chapters.map(({ blocks: _mirror, scenes, ...chapter }) => ({
    ...chapter, scenes:scenes.map(scene => changed.has(scene.id) ? scene : { ...scene, blocks:[] }),
  }));
  return { ...project, chapters };
}

// A sparse body deliberately lacks the ordinary "project" key. An older
// server must never accept it as a complete, mostly empty manuscript.
export function planSceneSave(payload, previous) {
  const { project, ...fields } = payload;
  const baseline = captureSceneBaseline(project);
  if (!baseline || !sameStructure(baseline, previous)) return {payload, baseline};
  const changed = new Set();
  for (const [i, chapter] of baseline.chapters.entries()) {
    for (const [j, scene] of chapter.scenes.entries()) {
      const prior = previous.chapters[i].scenes[j];
      if (!equalValue(scene.blocks, prior.blocks)) changed.add(scene.id);
    }
  }
  const sceneDelta = { project:sparseProject(project, changed), changedSceneIds:[...changed], journal:fields.sessionKey };
  return { baseline, payload:{sceneDelta, ...fields} };
}

// Resolve omissions only against the locked revision, never against a
// renderer-provided predecessor. Structural edits use the full save path.
export function restoreSceneDelta(delta, previous) {
  const { project, changedSceneIds } = delta;
  if (!Array.isArray(changedSceneIds) || !sameStructure(project, previous)) throw new Error('Invalid scene delta.');
  const remaining = new Set(changedSceneIds);
  if (remaining.size !== changedSceneIds.length) throw new Error('Duplicate scene ID.');
  const chapters = project.chapters.map((chapter, i) => {
    if (Object.hasOwn(chapter, 'blocks')) throw new Error('Unexpected chapter mirror.');
    const scenes = chapter.scenes.map((scene, j) => {
      if (!Array.isArray(scene.blocks)) throw new Error('Missing scene payload.');
      if (remaining.delete(scene.id)) return scene;
      if (scene.blocks.length) throw new Error('Unexpected scene contents.');
      return { ...scene, blocks:previous.chapters[i].scenes[j].blocks };
    });
    return { ...chapter, scenes };
  });
  if (remaining.size) throw new Error('Unknown scene ID.');
  return { ...project, chapters };
}
