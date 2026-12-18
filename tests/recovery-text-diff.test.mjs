import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { compareRecoveryText } from '../recovery-text-diff.mjs';
import { RecoveryStore, RECOVERY_LIMITS } from '../storage/recovery-store.mjs';
import {
  tempDirectory, synthProject, writeProject, unitsRecord, enc, recoveryIdOf, splitProjectUnits,
} from './fixtures/w7/recovery-fixtures.mjs';

test('identical text is exact, while a late one-paragraph change stays visible in the bounded excerpt', () => {
  const prefix = 'Opening prose '.repeat(2_000);
  const saved = `${prefix}old ending 🌙`;
  const recovered = `${prefix}new ending 🌙`;
  const comparison = compareRecoveryText(saved, recovered);

  assert.equal(compareRecoveryText(saved, saved).equal, true);
  assert.deepEqual(comparison.counts, { added: 0, deleted: 0, changed: 1 });
  assert.equal(comparison.hunks.length, 1);
  assert.match(comparison.hunks[0].before, /old ending 🌙/u);
  assert.match(comparison.hunks[0].after, /new ending 🌙/u);
  assert.ok(comparison.hunks[0].before.length <= 1_200);
  assert.ok(comparison.hunks[0].after.length <= 1_200);
  assert.equal(comparison.limited, false, 'the complete line was compared');
  assert.equal(comparison.excerptLimited, true, 'shared context was shortened around the late edit');
});

test('unique and repeated line anchors keep an insertion from shifting later rows into changes', () => {
  const comparison = compareRecoveryText('start\nrepeat\nrepeat\nend\n', 'start\ninserted\nrepeat\nrepeat\nend\n');
  assert.deepEqual(comparison.counts, { added: 1, deleted: 0, changed: 0 });
  assert.equal(comparison.hunks[0].kind, 'added');
  assert.equal(comparison.hunks[0].after, 'inserted\n');
  assert.equal(comparison.hunks[0].afterLine, 2);
});

test('whitespace-only differences and missing versus empty scenes remain distinct', () => {
  const whitespace = compareRecoveryText('A line \n', 'A line\n');
  assert.deepEqual(whitespace.counts, { added: 0, deleted: 0, changed: 1 });
  assert.equal(whitespace.hunks[0].kind, 'changed');

  const missingToEmpty = compareRecoveryText(null, '');
  assert.equal(missingToEmpty.equal, false);
  assert.deepEqual(missingToEmpty.counts, { added: 1, deleted: 0, changed: 0 });
  assert.equal(missingToEmpty.hunks[0].kind, 'added');
  assert.deepEqual(compareRecoveryText('', '').counts, { added: 0, deleted: 0, changed: 0 });
});

test('row excerpts preserve Unicode code points and keep the changed word near a long suffix', () => {
  const saved = `${'a'.repeat(25_000)} 🌙 old word ${'tail '.repeat(500)}`;
  const recovered = `${'a'.repeat(25_000)} 🌙 new word ${'tail '.repeat(500)}`;
  const comparison = compareRecoveryText(saved, recovered);
  const [hunk] = comparison.hunks;
  assert.match(hunk.before, /old word/u);
  assert.match(hunk.after, /new word/u);
  assert.equal(hunk.before.isWellFormed(), true);
  assert.equal(hunk.after.isWellFormed(), true);
  assert.ok(hunk.before.length <= 1_200);
  assert.ok(hunk.after.length <= 1_200);
});

test('shared-prefix excerpt boundaries do not split an emoji surrogate pair', () => {
  const prefix = `${'a'.repeat(100)}🌙${'b'.repeat(179)}`;
  const comparison = compareRecoveryText(`${prefix}old`, `${prefix}new`);
  const [hunk] = comparison.hunks;
  assert.equal(hunk.before.isWellFormed(), true);
  assert.equal(hunk.after.isWellFormed(), true);
  assert.match(hunk.before, /^…b+old$/u);
  assert.match(hunk.after, /^…b+new$/u);
});

test('hunk and input limits are reported instead of claiming a complete comparison', () => {
  const manyChanges = Array.from({ length: 100 }, (_, index) => `before ${index}`).join('\n');
  const manyRecovered = Array.from({ length: 100 }, (_, index) => `after ${index}`).join('\n');
  const cappedRows = compareRecoveryText(manyChanges, manyRecovered);
  assert.equal(cappedRows.hunks.length, 40);
  assert.equal(cappedRows.counts.changed, 100);
  assert.equal(cappedRows.limited, true);

  const lineLimit = compareRecoveryText('same\n'.repeat(4_001), `${'same\n'.repeat(4_000)}late change`);
  assert.equal(lineLimit.equal, false);
  assert.equal(lineLimit.limited, true);
});

test('storage preview compares full scene text before retaining its legacy 20,000-character fields', async t => {
  const directory = await tempDirectory(t, 'draftbound-recovery-diff-');
  const savedText = `${'Saved opening '.repeat(2_000)}old ending`;
  const recoveredText = `${'Saved opening '.repeat(2_000)}new ending`;
  const project = synthProject({ scenes: 1, textLength: 1 });
  project.chapters[0].scenes[0].blocks = [{ runs: [{ text: savedText }] }];
  const projectFile = await writeProject(path.join(directory, 'project'), project, 0);
  const store = new RecoveryStore(path.join(directory, 'recovery'), { isProcessAlive: () => true });
  const sessionKey = randomUUID();
  await store.ensureBase({ projectId: project.id, sessionKey, projectFile, expectedVersion: 0, projectTitle: project.title });

  const units = splitProjectUnits(project);
  const sceneKey = Object.keys(units).find(key => key.startsWith('scene:'));
  const recoveredScene = { ...units[sceneKey], blocks: [{ runs: [{ text: recoveredText }] }] };
  await store.append({
    projectId: project.id,
    sessionKey,
    clientSeq: 1,
    record: enc(unitsRecord({ generation: 1, units: { [sceneKey]: recoveredScene } })),
  });

  await store.discover({ projectFiles: { [project.id]: projectFile } });
  const preview = await store.preview(recoveryIdOf(project.id, sessionKey));
  const [scene] = preview.scenes;
  assert.equal(scene.recoveredText.length, RECOVERY_LIMITS.maxPreviewChars);
  assert.equal(scene.truncated, true);
  assert.equal(scene.savedText, savedText);
  assert.equal(scene.comparison.equal, false);
  assert.deepEqual(scene.comparison.counts, { added: 0, deleted: 0, changed: 1 });
  assert.match(scene.comparison.hunks[0].before, /old ending/u);
  assert.match(scene.comparison.hunks[0].after, /new ending/u);
});

test('storage preview marks deleted nonempty and empty scenes without changing the legacy text field', async t => {
  const directory = await tempDirectory(t, 'draftbound-recovery-removed-scene-');
  const project = synthProject({ scenes: 2, textLength: 1 });
  project.chapters[0].scenes[0].blocks = [{ runs: [{ text: 'Saved scene text' }] }];
  project.chapters[0].scenes[1].blocks = [{ runs: [{ text: '' }] }];
  const projectFile = await writeProject(path.join(directory, 'project'), project, 0);
  const store = new RecoveryStore(path.join(directory, 'recovery'), { isProcessAlive: () => true });
  const sessionKey = randomUUID();
  await store.ensureBase({ projectId: project.id, sessionKey, projectFile, expectedVersion: 0, projectTitle: project.title });

  const units = splitProjectUnits(project);
  const deletedSceneKeys = Object.keys(units).filter(key => key.startsWith('scene:'));
  const removedUnits = Object.fromEntries(deletedSceneKeys.map(key => [key, null]));
  const structure = units.structure.map(chapter => ({ ...chapter, sceneIds: [] }));
  await store.append({
    projectId: project.id,
    sessionKey,
    clientSeq: 1,
    record: enc(unitsRecord({ generation: 1, units: { ...removedUnits, structure } })),
  });

  const summaries = await store.discover({ projectFiles: { [project.id]: projectFile } });
  const summary = summaries.find(item => item.sessionKey === sessionKey);
  assert.deepEqual(summary.changedScenes, [], 'the existing summary omits IDs removed from recovered structure');
  const preview = await store.preview(recoveryIdOf(project.id, sessionKey));
  assert.equal(preview.scenes.length, 2);

  const [nonemptyId, emptyId] = deletedSceneKeys.map(key => key.slice('scene:'.length));
  const nonempty = preview.scenes.find(scene => scene.sceneId === nonemptyId);
  const empty = preview.scenes.find(scene => scene.sceneId === emptyId);
  assert.equal(nonempty.removed, true);
  assert.equal(nonempty.recoveredText, '', 'the old string field remains backward compatible');
  assert.equal(nonempty.savedText, 'Saved scene text');
  assert.deepEqual(nonempty.comparison.counts, { added: 0, deleted: 1, changed: 0 });
  assert.equal(nonempty.comparison.hunks[0].before, 'Saved scene text');
  assert.equal(nonempty.comparison.hunks[0].after, '');

  assert.equal(empty.removed, true);
  assert.equal(empty.recoveredText, '');
  assert.equal(empty.savedText, '');
  assert.deepEqual(empty.comparison.counts, { added: 0, deleted: 1, changed: 0 });
  assert.equal(empty.comparison.hunks[0].presenceOnly, true);
});
