// Choosing a download or closing the dialog never acknowledges a durable save.
export function chooseBrowserDraft({ entries, version, dialog, openModal, create, english, download, confirmDiscard, reportError }) {
  const tr = (de, en) => english ? en : de;
  const body = openModal(tr('Offene Browserentwürfe', 'Unsaved browser drafts'));
  body.append(create('p', 'helper', tr(
    'Entwürfe bleiben auf diesem Gerät, bis du sie verwirfst oder einen passenden Stand wiederherstellst und speicherst.',
    'Drafts stay on this device until you discard them or restore and save a matching revision.'
  )));
  let selected;
  return new Promise(resolve => {
    const onClose = () => {
      if (dialog.open) return;
      dialog.removeEventListener('close', onClose);
      resolve(selected);
    };
    dialog.addEventListener('close', onClose);
    for (const entry of entries) {
      const { draft } = entry;
      const row = create('section', 'import-preview');
      const stamp = new Date(draft.savedAt);
      const title = Number.isFinite(stamp.getTime()) ? stamp.toLocaleString(english ? 'en' : 'de') : draft.project.title;
      row.append(create('strong', '', title), create('p', 'helper', draft.baseVersion === version
        ? tr('Passend zum gespeicherten Projektstand.', 'Matches the saved project revision.')
        : tr('Abweichender Projektstand. Du kannst den Entwurf als JSON sichern.', 'Different project revision. You can export this draft as JSON.')));
      const actions = create('div', 'modal-actions');
      const button = (label, style, action) => {
        const control = create('button', style, label);
        control.type = 'button';
        control.addEventListener('click', async () => {
          control.disabled = true;
          try { await action(); } catch (error) { reportError(error.message); }
          finally { control.disabled = false; }
        });
        actions.append(control);
      };
      button(tr('Als JSON sichern', 'Export JSON'), 'quiet-button', () => download(draft.project));
      if (draft.baseVersion === version) {
        button(tr('Wiederherstellen', 'Restore'), 'primary-button', () => { selected = entry; dialog.close(); });
      }
      button(tr('Verwerfen', 'Discard'), 'danger-text', async () => {
        if (!confirmDiscard(tr('Diesen Entwurf von diesem Gerät löschen?', 'Delete this draft from this device?'))) return;
        await entry.remove();
        row.remove();
        if (!body.querySelector('section')) dialog.close();
      });
      row.append(actions);
      body.append(row);
    }
    const later = create('button', 'quiet-button', tr('Gespeichertes Projekt öffnen', 'Open saved project'));
    later.type = 'button';
    later.addEventListener('click', () => dialog.close());
    body.append(later);
  });
}
