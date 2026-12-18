import { parentPort, threadId } from 'node:worker_threads';
import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { validateProject } from './project.mjs';
import { checkProjectCapacity, decodeProjectText, isProjectCapacityError, projectCapacityError } from './storage/project-capacity.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, prepareProjectPayload, projectForStorage } from './public/project-format.mjs';
import { exceedsLegacyBoardCapacity } from './public/corkboard-creative-model.mjs';
import { migrateProject } from './migrations.mjs';
import { backendResultTransferList } from './backend-worker-transfer.mjs';
import { isGermanLanguage, sharedGermanSpelling } from './desktop/german-spelling.mjs';
import { MANUSCRIPT_PROFILE } from './public/manuscript-layout.mjs';
import { expandPrefixGroups } from './public/scene-prefix.mjs';
import { sceneFrameBytes } from './public/scene-pack.mjs';
import { stageOpeningBatches } from './storage/opening-batches.mjs';

if (!parentPort) throw new Error('backend-worker must run inside a worker thread');

// German spelling (de-DE, de-AT, de-CH) uses Draftbound Orthos through the process-wide adapter sharedGermanSpelling
// (desktop/german-spelling.mjs), which review.mjs uses too. It is loaded on the first German request and cached for the
// worker's lifetime (a failed load too). English stays on spell.mjs.
const germanSpelling = sharedGermanSpelling;

function asBuffer(value, label) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  throw new TypeError(`${label} must be bytes`);
}

const fileSignature = stat => [stat.size, stat.mtimeMs, stat.ctimeMs, stat.dev, stat.ino].join(':');

async function archiveInput(payload) {
  if (payload?.sourceFile === undefined) return asBuffer(payload?.bytes, 'Archive input');
  if (typeof payload.sourceFile !== 'string' || !payload.sourceFile || payload.sourceFile.includes('\0')
      || !path.isAbsolute(payload.sourceFile)) throw new TypeError('Archive input file must be an absolute path');
  const { archiveLimits } = await import('./archive.mjs');
  const filename = path.resolve(payload.sourceFile);
  const initial = await fs.lstat(filename);
  if (!initial.isFile() || initial.isSymbolicLink() || initial.size > archiveLimits.inputBytes) {
    throw new Error('Invalid archive file');
  }
  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  const handle = await fs.open(filename, fsConstants.O_RDONLY | noFollow);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size > archiveLimits.inputBytes || fileSignature(opened) !== fileSignature(initial)) {
      throw new Error('Archive changed while being read');
    }
    const bytes = Buffer.allocUnsafe(opened.size);
    let offset = 0;
    while (offset < bytes.length) {
      const length = Math.min(1024 * 1024, bytes.length - offset);
      const { bytesRead } = await handle.read(bytes, offset, length, offset);
      if (!bytesRead) throw new Error('Archive changed while being read');
      offset += bytesRead;
    }
    const afterRead = await handle.stat();
    const currentPath = await fs.lstat(filename);
    if (!currentPath.isFile() || currentPath.isSymbolicLink() || bytes.length !== afterRead.size
        || fileSignature(afterRead) !== fileSignature(opened) || fileSignature(currentPath) !== fileSignature(opened)) {
      throw new Error('Archive changed while being read');
    }
    return bytes;
  } finally { await handle.close(); }
}

function postProgress(id, progress, phase) {
  parentPort.postMessage({ id, type: 'progress', progress, phase });
}

async function extractionDirectory(input) {
  if (typeof input !== 'string' || !input || input.includes('\0')) throw new TypeError('Archive staging directory must be a path');
  const absolute = path.resolve(input), parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new Error('Archive staging path contains a symbolic link');
    if (current !== absolute && !stat.isDirectory()) throw new Error('Archive staging path has a non-directory parent');
  }
  const stat = await fs.lstat(absolute);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Archive staging path must be a normal directory');
  const real = await fs.realpath(absolute);
  const samePath = process.platform === 'win32'
    ? real.toLocaleLowerCase('en-US') === absolute.toLocaleLowerCase('en-US')
    : real === absolute;
  if (!samePath) throw new Error('Archive staging path resolves to a different directory');
  if ((await fs.readdir(absolute)).length) throw new Error('Archive staging directory must be empty');
  return real;
}

async function extractResearchFiles(directory, attachments) {
  const root = await extractionDirectory(directory);
  if (!attachments.size) return;
  const research = path.join(root, 'research');
  await fs.mkdir(research, { recursive: false });
  const researchStat = await fs.lstat(research);
  if (!researchStat.isDirectory() || researchStat.isSymbolicLink()) throw new Error('Archive attachment directory must be a normal directory');
  const realResearch = await fs.realpath(research);
  const samePath = (left, right) => process.platform === 'win32'
    ? left.toLocaleLowerCase('en-US') === right.toLocaleLowerCase('en-US')
    : left === right;
  if (!samePath(path.dirname(realResearch), root)) throw new Error('Archive attachment directory resolves outside staging');
  for (const [member, contents] of attachments) {
    const parts = member.split('/');
    if (parts.length !== 2 || parts[0] !== 'research' || !/^[\w-]+\.(?:pdf|png|jpe?g|gif|webp)$/i.test(parts[1])) {
      throw new Error('Archive contains an unsafe attachment path');
    }
    const output = path.resolve(realResearch, parts[1]);
    if (!samePath(path.dirname(output), realResearch)) throw new Error('Archive attachment path resolves outside staging');
    await fs.writeFile(output, contents, { flag: 'wx' });
  }
}

async function execute(operation, payload, id, streamOpening) {
  switch (operation) {
    case 'project-read-save': {
      const bytes = asBuffer(payload.bytes, 'Project input');
      checkProjectCapacity(bytes.length);
      const body = JSON.parse(decodeProjectText(bytes));
      if ((payload.requireSession || body.sessionId !== undefined) && body.sessionId !== payload.sessionId)
        return { staleSession: true };
      postProgress(id, 25, 'validating-project');
      if (Object.hasOwn(body, 'sceneDelta')) {
        const { sessionId, version, sessionKey, recoveryGeneration, sceneDelta } = body;
        if (!payload.allowDelta || !sessionId || !sceneDelta?.journal || body.project !== undefined ||
            body.restoreProject || body.creativeActivationId || sessionKey !== sceneDelta.journal ||
            !Number.isSafeInteger(recoveryGeneration) || recoveryGeneration < 0 ||
            !Array.isArray(sceneDelta.changedSceneIds) || !Array.isArray(sceneDelta.project?.chapters) ||
            sceneDelta.project.chapters.some(chapter => Object.hasOwn(chapter, 'blocks') ||
              !Array.isArray(chapter.scenes) || chapter.scenes.some(scene => !Array.isArray(scene.blocks))))
          return { staleSession:true };
        // Apply the usual field limits before crossing the worker boundary.
        // The server revalidates the complete model after resolving omissions.
        const project = validateProject(sceneDelta.project);
        const sent = sceneDelta.sentGeneration;
        if (sent !== undefined && (!Number.isSafeInteger(sent) || sent < recoveryGeneration)) return { staleSession:true };
        return { sessionId, version, sessionKey, recoveryGeneration:sent ?? recoveryGeneration, changedSceneIds:sceneDelta.changedSceneIds,
          project:{...project, chapters:project.chapters.map(({blocks:_mirror, ...chapter}) => chapter)} };
      }
      const project = validateProject(body.project);
      // Discard any unknown request fields before cloning across the worker boundary.
      const { sessionId, version, restoreProject, creativeActivationId, storageMode, sessionKey, recoveryGeneration } = body;
      return { sessionId, version, restoreProject, creativeActivationId, storageMode, sessionKey, recoveryGeneration,
        project: projectForStorage(project) };
    }
    case 'project-open-unified': {
      const { readUnifiedModel } = await import('./storage/project-modules.mjs');
      const staged = streamOpening && payload.pack === true
        ? stageOpeningBatches(batch => parentPort.postMessage({ id, type:'opening-bodies', ...batch })) : undefined;
      let opening, compactCount = 0;
      const stageCompact = staged && payload.compact && payload.streamGroups ? (groups, expanded) => {
        const packed = new TextEncoder().encode(JSON.stringify(groups));
        parentPort.postMessage({id, type:'opening-bodies', packed, expanded, offset:compactCount}, [packed.buffer]);
        compactCount += groups.length;
      } : undefined;
      const stamps = new Map();
      const envelope = await readUnifiedModel(payload.directory, payload.physicalText, {
        maxProjectBytes: payload.maxProjectBytes,
        stageEditorBody:staged?.add, stageCompact,
        ...(payload.pack && { stamps, captureEditorPack: pack => { opening = { ...pack, stamps }; } }),
      });
      if (envelope.project.schemaVersion !== CURRENT_PROJECT_SCHEMA_VERSION)
        throw Object.assign(new Error('Das Projekt benötigt eine Formatprüfung.'), { code: 'E_STORAGE_CONFLICT' });
      // Plain dictionaries already validated each run, paragraph count,
      // image-free shape, ordered length and scene limit at decode time.
      // Only their metadata crosses the worker boundary. Literal bodies
      // still require full validation, including image and style checks.
      const plain = payload.compact && opening?.prefixGroups?.every(group => !group.bodies);
      const project = validateProject(plain ? opening.skeleton.project : envelope.project);
      const sceneNative = envelope.project.chapters.some(chapter => chapter.blocks === undefined);
      if (opening) {
        if (payload.compact && opening.prefixGroups) {
          // Share the checked dictionary between the server, journal and daily
          // backup. Never structured-clone the expanded manuscript.
          if (stageCompact) {
            if (compactCount !== opening.prefixGroups.length) throw new Error('Incomplete packed dictionary.');
            opening.stagedGroups = compactCount;
          } else {
            const encoded = Buffer.from(JSON.stringify(opening.prefixGroups));
            checkProjectCapacity(encoded.byteLength, payload.maxProjectBytes);
            opening.prefixBytes = new Uint8Array(new SharedArrayBuffer(encoded.byteLength));
            opening.prefixBytes.set(encoded);
          }
          delete opening.prefixGroups;
          delete opening.scenePack.bodies;
        } else if (staged && opening.encodedBodies) {
          opening.stagedCount = staged.finish();
          if (opening.stagedCount !== opening.scenePack.bodies.length) throw new Error('Incomplete opening dictionary.');
          delete opening.scenePack.bodies;
        }
        // These mirrors were just derived by validateProject. Omit only the
        // active body arrays represented by the checked dictionary.
        const chapters = project.chapters.map(({ blocks: _mirror, scenes, ...chapter }) =>
          ({ ...chapter, scenes:scenes.map(scene => ({ ...scene, blocks:[] })) }));
        return { envelope:{ ...envelope, project:{ ...project, chapters } }, sceneNative, opening };
      }
      return { envelope: { ...envelope, project: projectForStorage(project) }, sceneNative };
    }
    case 'project-verify-modules': {
      const { verifyProjectParts } = await import('./storage/project-modules.mjs');
      const stamps = new Map();
      await verifyProjectParts(payload.directory, payload.physicalText, { stamps, maxProjectBytes:payload.maxProjectBytes });
      return stamps;
    }
    case 'project-stage-modules': {
      if (payload.changedSceneIds) {
        const { stageContainerChanges } = await import('./storage/unified-format.mjs');
        try {
          return await stageContainerChanges(payload.directory, payload.predecessor, payload.envelope, payload.changedSceneIds,
            { maxProjectBytes:payload.maxProjectBytes });
        } catch (error) {
          // A valid rich paragraph can exceed a single part. Only an explicit
          // format limit permits the complete validated model to use raw v2.
          if (error.code === 'E_STORAGE_LIMIT' && error.statusCode === 413 && !isProjectCapacityError(error))
            return { requiresFullModel:true };
          throw error;
        }
      }
      const { prepareProjectStorage } = await import('./storage/project-modules.mjs');
      const envelope = payload.envelope ?? JSON.parse(payload.text);
      const text = JSON.stringify({ ...envelope, project: projectForStorage(envelope.project) });
      return prepareProjectStorage(payload.directory, text, { modular: true, formatVersion: payload.formatVersion ?? 1 });
    }
    case 'project-compact-legacy': {
      const { compactLegacyProjectFile } = await import('./storage/project-file.mjs');
      return compactLegacyProjectFile(payload.filename, { maxProjectBytes: payload.maxProjectBytes });
    }
    case 'json-parse': {
      const source = typeof payload?.text === 'string' ? payload.text : decodeProjectText(asBuffer(payload?.bytes, 'JSON input'));
      postProgress(id, 20, 'parsing-json');
      return JSON.parse(source);
    }
    case 'json-stringify': {
      postProgress(id, 20, 'serializing-json');
      if (payload?.projectView === 'scenes-pack-v1') {
        if (payload.encodedBodyBytes) {
          // Serialize the framing separately so arbitrary authored strings
          // cannot collide with a placeholder or select a different field.
          const { scenePack, ...metadata } = payload.value;
          const { bodyLengths, streamBudget, encodedBodyBytes } = payload;
          if (bodyLengths && Number.isSafeInteger(streamBudget) && streamBudget > encodedBodyBytes &&
              bodyLengths.every(length => length <= sceneFrameBytes)) {
            const text = JSON.stringify({ ...metadata, projectView:'scenes-pack-v1', scenePack:{ ...scenePack, bodyLengths } });
            const length = Buffer.byteLength(text);
            if (length <= sceneFrameBytes && length + encodedBodyBytes <= streamBudget) {
              checkProjectCapacity(length + encodedBodyBytes);
              return { sceneHeader:new TextEncoder().encode(text) };
            }
          }
          const head = JSON.stringify({ ...metadata, projectView:'scenes-pack-v1' }).slice(0, -1) +
            ',"scenePack":' + JSON.stringify(scenePack).slice(0, -1) + (payload.prefixed ? ',"prefixGroups":' : ',"bodies":');
          checkProjectCapacity(Buffer.byteLength(head) + payload.encodedBodyBytes + 2);
          return new TextEncoder().encode(head);
        }
        const text = JSON.stringify({ ...payload.value, projectView: 'scenes-pack-v1' });
        checkProjectCapacity(Buffer.byteLength(text));
        return payload.transferBytes ? new TextEncoder().encode(text) : text;
      }
      if (payload?.projectView === 'scenes-v1') {
        // An opaque envelope extension is not a trusted wire dictionary.
        const { scenePack: _opaque, ...value } = payload.value;
        const text = JSON.stringify({ ...value, project: projectForStorage(value.project), projectView: 'scenes-v1' });
        checkProjectCapacity(Buffer.byteLength(text));
        return payload.transferBytes ? new TextEncoder().encode(text) : text;
      }
      if (payload?.projectFile === true) {
        // Only the daily, immutable opening snapshot takes this route. Expand
        // inside the worker so the UI process never clones the logical book.
        if (payload.backupPack) {
          const { scenes, blockCounts } = payload.backupPack;
          const bytes = payload.prefixBytes ?? payload.encodedBodies;
          const values = bytes ? JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes)) : payload.backupPack.bodies;
          const bodies = payload.prefixBytes ? expandPrefixGroups(values, payload.logicalBytes) : values;
          let index = 0;
          for (const chapter of payload.value.project.chapters) {
            for (const scene of chapter.scenes) {
              if (scene.blocks.length) throw new Error('Expected an empty backup projection.');
              for (const part of scenes[index]) scene.blocks.push(...bodies[part]);
              if (scene.blocks.length !== blockCounts[index++]) throw new Error('Incomplete backup projection.');
            }
          }
          if (index !== scenes.length) throw new Error('Inconsistent backup projection.');
        }
        const prepared = prepareProjectPayload(payload.value);
        if (payload.transferBytes) {
          checkProjectCapacity(Buffer.byteLength(prepared.text));
          return new TextEncoder().encode(prepared.text);
        }
        if (!payload.projectRevision) return prepared.text;
        return { text: prepared.text, extended: prepared.extended ||
          exceedsLegacyBoardCapacity(payload.value.project.workspace?.corkboard) };
      }
      const value = JSON.stringify(payload?.value, null, payload?.space ?? 2);
      if (value === undefined) throw new TypeError('Der Wert kann nicht als JSON gespeichert werden.');
      return value;
    }
    case 'project-validate': {
      postProgress(id, 25, 'validating-project');
      return validateProject(payload?.project);
    }
    case 'chapter-salvage': {
      const { inspectChapterSalvage } = await import('./storage/chapter-salvage.mjs');
      return inspectChapterSalvage(payload);
    }
    case 'project-migrate-validate': {
      postProgress(id, 20, 'migrating-project');
      return validateProject(payload?.project?.schemaVersion === CURRENT_PROJECT_SCHEMA_VERSION ? payload.project : migrateProject(payload?.project));
    }
    case 'series-validate': {
      postProgress(id, 25, 'validating-series');
      const { validateSeries } = await import('./series.mjs');
      return validateSeries(payload?.series, payload?.id);
    }
    case 'series-bible-validate': {
      postProgress(id, 25, 'validating-series-bible');
      const { validateSeriesBible } = await import('./series.mjs');
      return validateSeriesBible(payload?.bible);
    }
    case 'series-normalize': {
      postProgress(id, 25, 'normalizing-series-bible');
      const { normalizeBible } = await import('./series.mjs');
      return normalizeBible(payload?.world, payload?.relationships);
    }
    case 'document-import': {
      postProgress(id, 15, 'reading-document');
      const { importDocument } = await import('./import.mjs');
      const result = await importDocument(asBuffer(payload?.bytes, 'Import input'), payload?.filename, { chapterLevel: payload?.chapterLevel });
      postProgress(id, 90, 'finalizing-document');
      return result;
    }
    case 'archive-parse': {
      // Legacy full-result bytes API for tooling; desktop import uses the summary preview and file-backed extract operations below.
      postProgress(id, 10, 'checking-archive');
      const { parseProjectArchive } = await import('./archive.mjs');
      const result = parseProjectArchive(asBuffer(payload?.bytes, 'Archive input'));
      postProgress(id, 90, 'finalizing-archive');
      return result;
    }
    case 'archive-preview': {
      postProgress(id, 10, 'checking-archive');
      const { parseProjectArchive } = await import('./archive.mjs');
      const parsed = parseProjectArchive(await archiveInput(payload));
      postProgress(id, 90, 'finalizing-archive');
      return { title: parsed.project.title, manifest: parsed.manifest };
    }
    case 'archive-extract': {
      postProgress(id, 10, 'checking-archive');
      const { parseProjectArchive } = await import('./archive.mjs');
      const parsed = parseProjectArchive(await archiveInput(payload));
      if (payload?.preview !== undefined && (!payload.preview || payload.preview.title !== parsed.project.title
          || JSON.stringify(payload.preview.manifest) !== JSON.stringify(parsed.manifest))) {
        throw new Error('Archive changed after preview');
      }
      postProgress(id, 75, 'writing-attachments');
      await extractResearchFiles(payload?.directory, parsed.attachments);
      postProgress(id, 95, 'finalizing-archive');
      return { project: parsed.project, manifest: parsed.manifest, ...(parsed.seriesBible ? { seriesBible: parsed.seriesBible } : {}) };
    }
    case 'archive-create': {
      postProgress(id, 10, 'reading-project-files');
      const { createProjectArchive } = await import('./archive.mjs');
      const result = await createProjectArchive(payload?.project, payload?.projectDirectory, payload?.options || {});
      postProgress(id, 90, 'packing-archive');
      return result;
    }
    case 'text-flow': {
      const {renderTextBatch} = await import('./export.mjs');
      const useTypography = payload.language.startsWith('de-') && payload.compileSettings.typography;
      const orthos = useTypography ? (await sharedGermanSpelling()).typographyEngine() : null;
      return renderTextBatch(payload,orthos);
    }
    case 'make-export': {
      postProgress(id, 15, 'compiling-document');
      const { makeExport } = await import('./export.mjs');
      const project = validateProject(payload?.project);
      const options = payload?.options || {};
      const useTypography = options.profile !== MANUSCRIPT_PROFILE && project.language.startsWith('de-') && project.compileSettings.typography;
      const orthos = useTypography ? (await sharedGermanSpelling()).typographyEngine() : null;
      const result = makeExport(payload?.format, project, { ...options, orthos });
      postProgress(id, 90, 'packing-document');
      return result;
    }
    case 'print-html': {
      postProgress(id, 20, 'building-print-html');
      const { makePrintDocument } = await import('./print.mjs');
      const project = validateProject(payload?.project);
      const orthos = project.language.startsWith('de-') && (project.compileSettings.typography || project.compileSettings.hyphenation) ? (await sharedGermanSpelling()).typographyEngine() : null;
      const result = makePrintDocument(project, { ...(payload?.options || {}), orthos });
      postProgress(id, 90, 'finalizing-print-html');
      return result;
    }
    case 'review-project': {
      postProgress(id, 15, 'validating-review-input');
      const project = validateProject(payload?.project);
      if (payload?.chapterId !== undefined && (typeof payload.chapterId !== 'string' || !project.chapters.some(chapter => chapter.id === payload.chapterId))) {
        throw new Error('Kapitel nicht gefunden.');
      }
      const { reviewProject } = await import('./review.mjs');
      postProgress(id, 35, 'reviewing-text');
      return reviewProject(project, payload.chapterId);
    }
    case 'spell-check': {
      postProgress(id, 10, 'loading-dictionary');
      if (isGermanLanguage(payload?.language)) {
        const german = await germanSpelling();
        postProgress(id, 30, 'checking-words');
        return german.checkSpelling(payload.words, { language: payload.language });
      }
      const { checkSpelling } = await import('./spell.mjs');
      postProgress(id, 30, 'checking-words');
      return checkSpelling(payload);
    }
    case 'spell-suggest': {
      postProgress(id, 10, 'loading-dictionary');
      const { contextText, startOffset, word, language } = payload ?? {};
      if (contextText !== undefined || startOffset !== undefined) {
        if (typeof contextText !== 'string' || contextText.length > 1000 || typeof word !== 'string' ||
            !Number.isSafeInteger(startOffset) || startOffset < 0 || startOffset + word.length > contextText.length)
          throw new TypeError('Invalid suggestion context');
      }
      if (isGermanLanguage(language)) {
        const german = await germanSpelling();
        postProgress(id, 30, 'finding-suggestions');
        const result = await german.spellingSuggestions({ word, language });
        if (!contextText || !contextText.startsWith(word, startOffset) || !/^\p{Lu}\p{Ll}+$/u.test(word) ||
            result.suggestions.length < 2) return result;
        const dialectCheck = await german.contextualDialectCheck(language);
        if (!dialectCheck) return result;
        const { rankTypoSuggestions } = await import('./language-engine/providers/suggestions.mjs');
        const { applyContextualSpellingOrder } = await import('./language-engine/providers/contextual-ranking.mjs');
        // The browser's existing final rank uses edit distance and displays five entries.
        const before = rankTypoSuggestions(word, result.suggestions, null, language);
        const after = applyContextualSpellingOrder(word, before, { contextText, startOffset, dialectCheck });
        if (after.some((candidate, index) => candidate !== before[index])) result.contextualOrder = { before, after };
        return result;
      }
      const { spellingSuggestions } = await import('./spell.mjs');
      postProgress(id, 30, 'finding-suggestions');
      return spellingSuggestions(payload);
    }
    default:
      throw new Error('Unbekannter Verarbeitungstyp.');
  }
}

parentPort.on('message', async ({ id, operation, payload, streamOpening } = {}) => {
  if (typeof id !== 'string') return;
  try {
    const result = await execute(operation, payload, id, streamOpening);
    const transferList = backendResultTransferList(operation, result);
    parentPort.postMessage({ id, type: 'result', result, threadId, workerHeapUsedBytes: process.memoryUsage().heapUsed }, transferList);
  } catch (error) {
    if (isProjectCapacityError(error)) error = projectCapacityError();
    parentPort.postMessage({
      id,
      type: 'error',
      message: error instanceof Error ? error.message : 'Die Verarbeitung ist fehlgeschlagen.',
      reason: error?.detail?.reason === 'memory-pressure' ? 'memory-pressure' : undefined,
      code: (['project-stage-modules', 'project-verify-modules', 'project-open-unified'].includes(operation) || isProjectCapacityError(error)) && /^E_STORAGE_[A-Z_]+$/.test(error?.code)
        ? error.code : 'JOB_FAILED',
      workerHeapUsedBytes: process.memoryUsage().heapUsed
    });
  }
});
