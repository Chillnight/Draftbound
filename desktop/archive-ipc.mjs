import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { archiveLimits } from '../archive.mjs';
import { exportFilenameStem } from '../public/export-filename.mjs';
import { isExternalizedProjectSchema, normalizeProjectTitle } from '../project.mjs';

const SELECTION_TIMEOUT = 15 * 60 * 1000;
const ARCHIVE_FILTERS = [{ name: 'Draftbound', extensions: ['draftbound'] }];

function describeMissingAreas({ attachment, series, snapshots, profile }, tr) {
  const labels = [];
  if (attachment) labels.push(attachment === 1
    ? tr('1 Rechercheanhang', '1 research attachment')
    : tr(`${attachment} Rechercheanhänge`, `${attachment} research attachments`));
  if (series) labels.push(tr('Serienwelt', 'Shared series data'));
  if (snapshots) labels.push(tr('Schnappschüsse', 'Snapshots'));
  if (profile) labels.push(tr('Profil', 'Profile'));
  return labels;
}

export function createArchiveIpc({ checkDirectories, enforceFullProject = false, dialog, window, tr, documentsDirectory, getLibrary, getActiveDirectory, openProject,
  storage, backend, backendJobs, getBackupRoot }) {
  let selection;
  let timer;

  function clearSelection() {
    clearTimeout(timer);
    timer = undefined;
    selection = undefined;
  }

  async function detectFormat(file) {
    try {
      return await storage.jobs.run('archive.detect', { file }, { lane: 'bulk' });
    } catch (error) {
      if (error.code === 'E_STORAGE_LIMIT' && error.detail?.reason === 'file-size') {
        throw new Error(error.detail.max === archiveLimits.inputBytes
          ? tr('Projektarchive im Format v1 dürfen höchstens 512 MiB groß sein.', 'Version 1 project archives must be no larger than 512 MiB.')
          : tr('Die Archivdatei überschreitet das Größenlimit.', 'The archive file exceeds the size limit.'));
      }
      // Some valid v1 ZIPs have comments, extra fields or data descriptors. The legacy reader validates the full layout
      // and retains its input limit before allocating a buffer.
      const legacyPossible = error.code === 'E_STORAGE_CORRUPT'
        || (error.code === 'E_STORAGE_UNSUPPORTED_VERSION' && error.detail?.reason === 'no-marker')
        || (error.code === 'E_STORAGE_LIMIT' && error.detail?.reason === 'member-size');
      if (legacyPossible) return { formatVersion: 1 };
      throw error;
    }
  }

  async function chooseArchive() {
    clearSelection();
    if (!getLibrary()) throw new Error('Project library not configured');
    const selected = await dialog.showOpenDialog(window, {
      title: tr('Projektarchiv importieren', 'Import project archive'),
      filters: ARCHIVE_FILTERS,
      properties: ['openFile'],
    });
    if (selected.canceled) return null;
    const sourceFile = selected.filePaths[0];
    const libraryRoot=getLibrary()?.root, backupRoot=getBackupRoot?.();
    const plan=getBackupRoot ? await storage.jobs.run('conversion.inspectArchive',{archivePath:sourceFile,owner:storage.owner},{lane:'bulk'}) : null;
    const {kind,title:planTitle,sourceSchema,targetSchema,code,reason}=plan??{};
    const needsConversion=kind==='legacy'||kind==='mixed';
    const conversion=plan ? {kind,title:planTitle,sourceSchema,targetSchema,code,reason,...(needsConversion?{planToken:randomUUID()}:{})} : null;
    if(plan && kind!=='ready' && !needsConversion) return {title:planTitle??path.basename(sourceFile),missingAreas:[],conversion};
    const { formatVersion } = plan??await detectFormat(sourceFile);
    let preview;
    let missingAreas = [];
    if (formatVersion === 2) {
      const { manifest, previewIdentity } = await storage.jobs.run('archive.preview', { file: sourceFile }, { lane: 'bulk' });
      preview = { title: manifest.source.projectTitle, previewIdentity };
      missingAreas = describeMissingAreas(manifest.missingAreas, tr);
    } else {
      preview = await backendJobs.run('archive-preview', { sourceFile });
    }
    const token = randomUUID();
    selection = { token, sourceFile, preview, formatVersion, plan, conversion, libraryRoot, backupRoot, expiresAt: Date.now() + SELECTION_TIMEOUT };
    timer = setTimeout(clearSelection, SELECTION_TIMEOUT);
    timer.unref?.();
    return { token, title: preview.title, missingAreas, ...(conversion?{conversion}:{}),
      ...(formatVersion === 1 && isExternalizedProjectSchema(preview.manifest.projectSchemaVersion) ? { externalSnapshotsUnavailable: true } : {}),
    };
  }

  async function importArchive(options) {
    const selected = selection;
    const library = getLibrary();
    if (!library || !selected || selected.token !== options?.token || Date.now() > selected.expiresAt) {
      throw new Error(tr('Die Archivauswahl ist abgelaufen. Wähle die Datei erneut aus.', 'The archive selection has expired. Select the file again.'));
    }
    let title;
    if (options.title !== undefined) {
      try { title = normalizeProjectTitle(options.title); }
      catch {
        throw new Error(tr('Der Projekttitel muss zwischen 1 und 500 Zeichen lang sein.', 'The project title must be between 1 and 500 characters.'));
      }
    }
    clearSelection();
    if(selected.plan) {
      if(library.root!==selected.libraryRoot || getBackupRoot()!==selected.backupRoot)throw Object.assign(new Error('The library or backup location changed.'),{code:'E_STORAGE_CONFLICT'});
      const {plan}=selected;
      const current=await storage.jobs.run('conversion.inspectArchive',{archivePath:selected.sourceFile,owner:storage.owner},{lane:'bulk'});
      if(current.identity!==plan.identity||current.kind!==plan.kind)throw Object.assign(new Error('The selected archive changed.'),{code:'E_STORAGE_CONFLICT'});
      if(plan.kind!=='ready') {
        if(!selected.backupRoot || options.conversionPlanToken!==selected.conversion.planToken)throw Object.assign(new Error('Confirmation and a backup location are required.'),{code:'E_STORAGE_CONFLICT'});
        const checkpoint=await storage.jobs.run('conversion.archiveCheckpoint',{...plan,archivePath:selected.sourceFile,
          expectedSha256:plan.identity,backupRoot:selected.backupRoot,owner:storage.owner},{lane:'bulk'});
        const copy=await storage.jobs.run('conversion.importArchive',{enforceFullProject,id:checkpoint.id,plan,title,backupRoot:selected.backupRoot,libraryRoot:library.root,owner:storage.owner},{lane:'bulk'});
        return openProject(copy.directory);
      }
    }
    if (selected.formatVersion === 2) {
      let imported;
      try {
        imported = await storage.jobs.run('archive.importProject', {
          ...(enforceFullProject ? { enforceFullProject: true } : {}),
          file: selected.sourceFile, title, expectedPreviewIdentity: selected.preview.previewIdentity, libraryRoot: library.root, owner: storage.owner,
        }, { lane: 'bulk' });
      } catch (error) {
        if (error.detail?.reason === 'changed-after-preview') {
          throw new Error(tr('Das Archiv wurde seit der Vorschau geändert. Wähle die Datei erneut aus.', 'The archive changed after the preview. Select the file again.'));
        }
        throw error;
      }
      if (imported.state !== 'completed' || !imported.projectDirectory) {
        throw new Error(`${imported.errorCode ?? 'E_STORAGE_UNAVAILABLE'}: ${tr('Das Archiv konnte nicht importiert werden.', 'The archive could not be imported.')}`);
      }
      return openProject(imported.projectDirectory);
    }
    const entry = await library.importArchive(undefined, { title, preview: selected.preview, sourceFile: selected.sourceFile });
    return openProject(entry.id);
  }

  async function saveArchive(options) {
    if (!getActiveDirectory() || !options || typeof options.sessionId !== 'string' || !Number.isSafeInteger(options.version)) throw new Error('Open and save a project first');
    const filename = exportFilenameStem(options.title, 'Project') + '.draftbound';
    const selected = await dialog.showSaveDialog(window, {
      title: tr('Vollständiges Projektarchiv speichern', 'Save complete project archive'),
      defaultPath: path.join(documentsDirectory(), filename),
      filters: ARCHIVE_FILTERS,
    });
    if (selected.canceled) return { canceled: true };
    const output = selected.filePath.toLowerCase().endsWith('.draftbound') ? selected.filePath : selected.filePath + '.draftbound';
    const checkOutput = () => checkDirectories?.([path.dirname(output)]);
    await checkOutput();
    const temporary = path.join(path.dirname(output), `.${path.basename(output)}.${randomUUID()}.draftbound`);
    try {
      const exported = await backend.exportArchiveV2(temporary, { version: options.version, sessionId: options.sessionId, includeProfile: options.includeProfile !== false });
      const missing = describeMissingAreas(exported.missingAreas, tr);
      if (missing.length) {
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning', title: 'Draftbound', defaultId: 0, cancelId: 0, noLink: true,
          message: tr('Das Projektarchiv ist unvollständig.', 'The project archive is incomplete.'),
          detail: [
            tr('Diese Bestandteile konnten nicht gesichert werden.', 'These parts could not be backed up.'),
            missing.map(label => `• ${label}`).join('\n'),
            tr('Beim Speichern wird eine vorhandene Datei am gewählten Ziel ersetzt.', 'Saving will replace any existing file at the selected destination.'),
            output,
          ].join('\n\n'),
          buttons: [tr('Abbrechen', 'Cancel'), tr('Unvollständiges Archiv speichern', 'Save incomplete archive')],
        });
        if (response !== 1) return { canceled: true };
      }
      await checkOutput();
      await fs.rename(temporary, output);
      return { saved: true, path: output };
    } finally {
      try {
        await checkOutput();
        await fs.unlink(temporary);
      } catch { /* Leave an inaccessible or redirected staging file untouched. */ }
    }
  }

  return { chooseArchive, importArchive, saveArchive };
}
