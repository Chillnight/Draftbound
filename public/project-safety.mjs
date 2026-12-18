import { SINGLE_FILE_PROJECT_BYTES, serializeProjectPayload } from './project-format.mjs';

const MiB = 1024 * 1024;
const warningThreshold = 40 * MiB;

/** Reuse measured compact UTF-8 envelope sizes. Never count session metadata against disk capacity. */
export function projectCapacityWarning(bytes, english = false, mode = 'single') {
  if (mode === 'modular' || !Number.isSafeInteger(bytes) || bytes < warningThreshold) return '';
  const size = (bytes / MiB).toFixed(1);
  const maximum = SINGLE_FILE_PROJECT_BYTES / MiB;
  return english
    ? `Single file · ${size} of ${maximum} MiB. Enable modular storage in project settings for larger books.`
    : `Einzeldatei · ${size.replace('.', ',')} von ${maximum} MiB. Aktiviere für größere Bücher in den Romaneinstellungen die modulare Speicherung.`;
}

/** Count the compact envelope and its working copy against fresh headroom. */
export async function fitsProjectOperation(draft, nextVersion, measure, allowance) {
  const bytes = await measure({ version: nextVersion, project: draft });
  return Number.isSafeInteger(bytes) && bytes >= 0 && bytes * 2 <= allowance();
}

// Explicit emergency downloads must work without the save worker, server or journal.
// Take the in-memory model at the click, without waiting on other background tasks.
export function emergencyBackup(project) {
  return serializeProjectPayload({ format: 'writing-backup', version: 1, exportedAt: new Date().toISOString(), project });
}

export function emergencyManuscriptParts(project, english = false) {
  const parts = [project.title || 'Draftbound'];
  for (const chapter of project.chapters) {
    parts.push('\n\n', chapter.title || (english ? 'Chapter' : 'Kapitel'));
    const scenes = chapter.scenes?.length ? chapter.scenes : [chapter];
    for (const scene of scenes) {
      if (scene !== chapter && scene.title) parts.push('\n\n', scene.title);
      for (const block of scene.blocks) {
        parts.push('\n\n', block.image ? (english ? '[Image]' : '[Bild]') : block.runs.map(run => run.text).join(''));
      }
    }
  }
  return parts;
}

export function emergencyManuscript(project, english = false) {
  return emergencyManuscriptParts(project, english).join('');
}
