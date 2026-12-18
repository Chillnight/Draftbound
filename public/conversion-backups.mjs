import { storageTransition } from './storage-transition.mjs';

export async function renderConversionBackups({
  document = globalThis.document,
  conversion,
  uiLanguage,
  toast = () => {},
  onRestored = () => {},
}) {
  const lang = typeof uiLanguage === 'function' ? uiLanguage() : uiLanguage;
  const tr = (de, en) => (lang === 'en' ? en : de);
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const section = el('section', 'conversion-backups');
  section.append(el('h3', 'storage-settings-title', tr('Projektsicherungen', 'Project backups')));
  section.append(
    el(
      'p',
      'helper',
      tr(
        'Vollständige Sicherungen vor einer Formatkonvertierung. Du kannst sie auch dann als neues Projekt wiederherstellen, wenn das Original nicht mehr verfügbar ist.',
        'Complete backups made before a format conversion. You can restore one as a new project even when the original is no longer available.'
      )
    )
  );

  if (typeof conversion?.list !== 'function') {
    section.append(el('p', 'helper', tr('Projektsicherungen sind in dieser App-Version nicht verfügbar.', 'Project backups are unavailable in this app version.')));
    return section;
  }

  let entries;
  try {
    entries = await conversion.list();
  } catch (error) {
    const message = tr('Die Projektsicherungen konnten nicht geladen werden.', 'Project backups could not be loaded.');
    section.append(el('p', 'storage-error', message));
    section.setAttribute('role', 'region');
    return section;
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    section.append(el('p', 'helper', tr('Noch keine Projektsicherung vorhanden.', 'No project backups yet.')));
    return section;
  }

  const list = el('div', 'conversion-backup-list');
  section.append(list);
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string' || entry.id.length === 0) continue;
    const card = el('article', 'conversion-backup-card');
    const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : tr('Projekt ohne Titel', 'Untitled project');
    const name = entry.name === 'pre-conversion' ? 'pre-conversion' : tr('Projektsicherung', 'Project backup');
    const heading = el('strong', '', `${name} · ${title}`);
    const metadata = [];
    if (typeof entry.createdAt === 'string' && Number.isFinite(Date.parse(entry.createdAt))) {
      metadata.push(new Date(entry.createdAt).toLocaleString(lang === 'en' ? 'en-US' : 'de-AT'));
    }
    if (Number.isSafeInteger(entry.sourceSchema) && Number.isSafeInteger(entry.targetSchema)) {
      metadata.push(tr(`Projektformat ${storageTransition(entry, lang)}`, `Project format ${storageTransition(entry, lang)}`));
    }
    const info = el('small', '', metadata.join(' · '));
    const restore = el('button', 'quiet-button', tr('Als Kopie wiederherstellen', 'Restore as copy'));
    restore.type = 'button';
    restore.addEventListener('click', async () => {
      if (restore.disabled) return;
      restore.disabled = true;
      const previousLabel = restore.textContent;
      restore.textContent = tr('Wird wiederhergestellt …', 'Restoring …');
      try {
        if (typeof conversion.restoreCopy !== 'function') throw new Error('E_STORAGE_UNAVAILABLE');
        const result = await conversion.restoreCopy({ id: entry.id });
        if (result?.restored === true) {
          toast(result.sourceKind === 'archive'
            ? tr('Das ursprüngliche Projektarchiv wurde im gewählten Ordner wiederhergestellt. Importiere es anschließend über „Projektarchiv importieren“.', 'The original project archive was restored to the selected folder. Then select it through “Import project archive”.')
            : tr('Die Sicherung wurde im gewählten Ordner wiederhergestellt. Öffne sie anschließend über „Bestehendes Projekt öffnen“.', 'The backup was restored to the selected folder. Then open it through “Open existing project”.'));
          await onRestored(entry);
        }
      } catch (error) {
        toast(error?.message || tr('Die Sicherung konnte nicht wiederhergestellt werden.', 'The backup could not be restored.'));
      } finally {
        restore.disabled = false;
        restore.textContent = previousLabel;
      }
    });
    card.append(heading, info, restore);
    list.append(card);
  }
  return section;
}
