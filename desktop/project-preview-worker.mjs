import path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { openingFlowContinuationId, redundantOpeningChapterId } from '../public/manuscript-outline.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION } from '../public/project-format.mjs';
import { safeConversionPath, statOrMissing } from '../storage/conversion-files.mjs';
import { assertRecoveryResolved } from '../storage/conversion-inspect.mjs';
import { assertNoPendingConversion } from '../storage/conversion-transaction.mjs';
import { readPagedCatalog, readPagedSection } from '../storage/paged-format.mjs';
import { checkProjectPartStamps } from '../storage/project-modules.mjs';

// Bound markup separately from UTF-16 length. One paragraph may contain
// hundreds of thousands of explicit line breaks or alternating format runs.
function prefix(block, remaining) {
  const runs = [];
  for (const run of block.runs) {
    if (!remaining.runs || !remaining.units || !remaining.lines) break;
    let end = 0;
    while (end < run.text.length && end < remaining.units && remaining.lines) {
      const code = run.text.charCodeAt(end++);
      if (code === 10 || code === 13 || code === 0x2028 || code === 0x2029) remaining.lines--;
    }
    if (end < run.text.length && /[\uD800-\uDBFF]/.test(run.text[end - 1])) {
      end--;
      remaining.units = 0;
    } else remaining.units -= end;
    remaining.runs--;
    runs.push({ ...run, text:run.text.slice(0, end) });
  }
  remaining.blocks--;
  return { ...block, runs };
}

async function openingChapter(directory, opened, maxBodyBytes, stamps) {
  const { project, sections } = opened.catalog;
  const remaining = { units:8192, lines:64, blocks:64, runs:256 };
  let index = 0;
  async function readChapter(chapter) {
    const scenes = [];
    outer: for (const { id, title } of chapter.scenes) {
      const blocks = [];
      while (sections[index]?.sceneId === id) {
        const section = sections[index++];
        if (section.bytes > maxBodyBytes) break outer;
        const part = await readPagedSection(directory, opened, section.id, { stamps });
        for (const block of part.blocks) {
          if (block.image) break outer;
          if (!blocks.length) scenes.push({ id, title, blocks });
          blocks.push(prefix(block, remaining));
          if (!remaining.units || !remaining.lines || !remaining.blocks || !remaining.runs) break outer;
        }
      }
      if (project.writingMode === 'scenes') break;
    }
    return scenes.length ? { id:chapter.id, title:chapter.title, titleFormat:chapter.titleFormat, scenes } : null;
  }
  const [first, next] = project.chapters;
  const opening = await readChapter(first);
  if (!opening || project.writingMode !== 'book' || !next || first.scenes.length !== 1 ||
      opening.scenes[0].blocks.length !== 1 || opening.scenes[0].blocks[0].runs.some(run => run.text) || !remaining.runs || !remaining.units || sections[index]?.sceneId !== next.scenes[0]?.id) return opening;
  // Match the editor's opening stubs, without transferring notes or other metadata.
  const second = await readChapter(next);
  if (!second) return opening;
  const pair = [{ ...first, scenes:[{ ...first.scenes[0], blocks:opening.scenes[0].blocks }] }, second];
  if (redundantOpeningChapterId(pair)) return second;
  if (openingFlowContinuationId(pair)) return { ...opening, scenes:second.scenes };
  return opening;
}

async function hasPendingChange(directory) {
  await assertNoPendingConversion(directory);
  for (const [folder, marker] of [['project.paged-recovery','pending.json'], ['snapshots','embedded-restore.pending'],
    ['.draftbound-corkboard-upgrade','pending.json']]) {
    const parent = await safeConversionPath(path.join(directory, folder), { allowMissing:true });
    if (await statOrMissing(path.join(parent, marker))) return true;
  }
  return false;
}

async function readOpening({ directory, physicalText, maxCatalogBytes, maxBodyBytes, recoveryRoot }) {
  if (await hasPendingChange(directory)) return null;
  const stamps = new Map();
  const opened = await readPagedCatalog(directory, { includeFull:true, maxCatalogBytes, stamps });
  if (!opened || opened.physicalText !== physicalText || opened.catalog.profile !== 'full') return null;
  const { project, sections, version, rootHash, logicalBytes } = opened.catalog;
  if (project.schemaVersion !== CURRENT_PROJECT_SCHEMA_VERSION) return null;
  await assertRecoveryResolved(recoveryRoot, project.id, path.join(directory, 'project.json'), undefined, null,
    { requireSavedGeneration:true });
  const chapter = await openingChapter(directory, opened, maxBodyBytes, stamps);
  if (!chapter || await hasPendingChange(directory)) return null;
  await checkProjectPartStamps(stamps);
  const { id, title, language, writingMode, trim, font, editorSettings } = project;
  return {
    project:{ id, title, language, writingMode, trim, font, editorSettings, chapters:[chapter] },
    version, rootHash, logicalBytes,
    summary:{ chapters:project.chapters.length,
      scenes:project.chapters.reduce((sum, item) => sum + item.scenes.length, 0),
      words:sections.reduce((sum, section) => sum + section.words, 0) },
  };
}

parentPort.postMessage(await readOpening(workerData).catch(() => null));
