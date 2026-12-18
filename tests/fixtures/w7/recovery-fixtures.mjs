// W7-BackupRecovery: fixtures for the crash-recovery tests (SCHNITTSTELLE §7; DATENVERTRAG §6). Synthetic data only;
// temporary folders live in os.tmpdir(); the fake clock drives the renderer client without real timers.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createProject, validateProject } from '../../../project.mjs';
import { iterateRecords } from '../../../storage/framed-log.mjs';
import { splitProjectUnits, joinProjectUnits } from '../../../public/recovery-journal-client.mjs';

export const MiB = 1024 * 1024;
export const FRAME_HEADER_BYTES = 36;
export const enc = value => new TextEncoder().encode(JSON.stringify(value));
export const iso = ms => new Date(ms).toISOString();

export async function tempDirectory(t, prefix = 'draftbound-w7-recovery-') {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t?.after?.(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

/** W7-BackupRecovery: a deterministic byte pattern of the given size (no real content). */
export function patternBytes(size, seed = 0) {
  const out = Buffer.alloc(size);
  for (let index = 0; index < size; index += 1) out[index] = (index * 31 + seed) & 255;
  return out;
}

const WORDS = ['Nebel', 'Hafen', 'Schiff', 'Stadt', 'Licht', 'Wind', 'Stein', 'Weg', 'Tor', 'Turm', 'Zeit', 'Stimme'];

/** W7-BackupRecovery: synthetic prose of about `length` characters (deterministic for a given seed). */
export function syntheticText(length, seed = 1) {
  const parts = [];
  let total = 0;
  let state = seed >>> 0 || 1;
  while (total < length) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    const word = WORDS[state % WORDS.length];
    parts.push(word);
    total += word.length + 1;
  }
  return parts.join(' ').slice(0, length);
}

/**
 * W7-BackupRecovery: a valid synthetic project with `scenes` scenes in one chapter. Each scene carries `textLength`
 * characters. The result passes validateProject, so it can serve as project.json in the tests.
 */
export function synthProject({ scenes = 2, textLength = 120, title = 'Synthetisches Projekt' } = {}) {
  const project = createProject();
  const template = project.chapters[0].scenes[0];
  project.title = title;
  project.chapters[0].scenes = Array.from({ length: scenes }, (_, index) => ({
    ...structuredClone(template),
    id: `${project.chapters[0].id}-s${index + 1}`,
    title: `Szene ${index + 1}`,
    blocks: [{ runs: [{ text: syntheticText(textLength, index + 3) }] }],
  }));
  project.chapters[0].blocks = undefined;
  delete project.chapters[0].blocks;
  validateProject(structuredClone(project));
  return project;
}

/** W7-BackupRecovery: writes project.json (envelope with revision) into `directory` and returns its path. */
export async function writeProject(directory, project, version = 0, name = 'project.json') {
  await fs.mkdir(directory, { recursive: true });
  const file = path.join(directory, name);
  await fs.writeFile(file, JSON.stringify({ version, project }), 'utf8');
  return file;
}

/** W7-BackupRecovery: a unit record as the renderer sends it (without seq and clientSeq). */
export function unitsRecord({ generation, units, baseVersion = 0, at }) {
  return { t: 'units', generation, baseVersion, units, ...(at ? { at } : {}) };
}

export function formRecord({ formGeneration, label = 'Formular', fields = { name: 'Anna' }, kind = 'dialog' }) {
  return { t: 'form', formGeneration, form: { kind, label, targetId: null, fields } };
}

export function formClearRecord(formGeneration) {
  return { t: 'form-clear', formGeneration };
}

export function seriesRecord({ seriesId, seriesGeneration, baseSeriesVersion = 0, title = 'Serie', world = [], relationships = [] }) {
  return { t: 'series', seriesId, seriesGeneration, baseSeriesVersion, value: { title, world, relationships } };
}

/** W7-BackupRecovery: the frames (offset, length, seq, payload) of the valid prefix of one journal file. */
export async function framesOf(file) {
  const frames = [];
  const iterator = iterateRecords(file);
  let step = await iterator.next();
  while (!step.done) {
    frames.push({ offset: step.value.offset, length: FRAME_HEADER_BYTES + step.value.payload.length, seq: step.value.seq });
    step = await iterator.next();
  }
  return { frames, validBytes: step.value.validBytes, size: step.value.size, damaged: step.value.damaged };
}

/** W7-BackupRecovery: the active journal file and the session folder of a recovery id. */
export async function activeJournal(root, projectId, sessionKey) {
  const dir = path.join(root, projectId, sessionKey);
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'recovery.json'), 'utf8'));
  return { dir, meta, file: path.join(dir, `journal-${meta.segment}.log`) };
}

export function recoveryIdOf(projectId, sessionKey) {
  return `${projectId}/${sessionKey}`;
}

export const newIds = () => ({ projectId: randomUUID(), sessionKey: randomUUID() });

/**
 * W7-BackupRecovery: a fake clock for the renderer client. Timers fire only when `advance(ms)` moves the clock past
 * their due time; callbacks run in due order. `pendingTimers()` shows what is scheduled.
 */
export function fakeClock(start = 1_000_000) {
  let current = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => current,
    setTimer(fn, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { fn, due: current + Math.max(0, ms) });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    pendingTimers: () => [...timers.values()].map(timer => timer.due),
    async advance(ms) {
      const target = current + ms;
      for (;;) {
        let next = null;
        for (const [id, timer] of timers) {
          if (timer.due <= target && (next === null || timer.due < next.timer.due)) next = { id, timer };
        }
        if (next === null) break;
        timers.delete(next.id);
        current = Math.max(current, next.timer.due);
        await next.timer.fn();
        await flushMicrotasks();
      }
      current = target;
      await flushMicrotasks();
    },
  };
}

/** W7-BackupRecovery: lets pending promise continuations run (several rounds, the client chains a few awaits). */
export async function flushMicrotasks(rounds = 20) {
  for (let index = 0; index < rounds; index += 1) await new Promise(resolve => setImmediate(resolve));
}

export { splitProjectUnits, joinProjectUnits };
