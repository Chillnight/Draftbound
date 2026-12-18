// Shared by renderer, native menus and local help. Native editing commands keep
// Chromium's undo/clipboard pipeline; document zoom has its own actions.
const entry = (id, keys, category, labelDE, labelEN, context = 'global', options = {}) =>
  Object.freeze({ id, keys: Object.freeze(keys), category, labelDE, labelEN, context, ...options });
export const SHORTCUTS = Object.freeze([
  entry('project.save', ['Ctrl+S'], 'project', 'Speichern', 'Save', 'global', {
    action: 'save',
    accelerator: 'CmdOrCtrl+S',
  }),
  entry('search.global', ['Ctrl+K'], 'search', 'Globale Suche', 'Global search', 'global', {
    action: 'search',
    accelerator: 'CmdOrCtrl+K',
  }),
  entry('search.editor', ['Ctrl+F'], 'search', 'Im aktuellen Text suchen', 'Find in current text', 'editor'),
  entry('search.replace', ['Ctrl+H'], 'search', 'Im Manuskript ersetzen', 'Replace in manuscript', 'editor'),
  entry('corkboard.insert', ['I'], 'corkboard', 'Einfügen-Menü öffnen', 'Open Insert menu', 'corkboard'),
  entry('corkboard.marquee', ['M'], 'corkboard', 'Bereich auswählen ein-/ausschalten', 'Toggle area selection', 'corkboard'),
  entry('corkboard.selectVisible', ['A'], 'corkboard', 'Sichtbare Karten auswählen', 'Select visible cards', 'corkboard'),
  entry('corkboard.fit', ['F'], 'corkboard', 'Board einpassen', 'Fit board', 'corkboard'),
  entry('corkboard.fullscreen', ['B'], 'corkboard', 'Board-Vollbild ein-/ausschalten', 'Toggle board fullscreen', 'corkboard'),
  entry('corkboard.exportView', ['E'], 'corkboard', 'Ausschnitt exportieren', 'Export this view', 'corkboard'),
  entry('corkboard.connect', ['Ctrl+Shift+L'], 'corkboard', 'Karten verbinden', 'Connect cards', 'corkboard'),
  entry('corkboard.group', ['Ctrl+G'], 'corkboard', 'Auswahl gruppieren', 'Group selection', 'corkboard'),
  entry('corkboard.ungroup', ['Ctrl+Shift+G'], 'corkboard', 'Gruppierung aufheben', 'Ungroup selection', 'corkboard'),
  entry('corkboard.context', ['Shift+F10', 'ContextMenu'], 'corkboard', 'Corkboard-Menü öffnen', 'Open Corkboard menu', 'corkboard'),
  entry('editor.bold', ['Ctrl+B'], 'formatting', 'Fett', 'Bold', 'editor', { command: 'bold' }),
  entry('editor.italic', ['Ctrl+I', 'Ctrl+Shift+K'], 'formatting', 'Kursiv', 'Italic', 'editor', { command: 'italic' }),
  entry('editor.underline', ['Ctrl+U', 'Ctrl+Shift+U'], 'formatting', 'Unterstrichen', 'Underline', 'editor', { command: 'underline' }),
  entry('editor.alignLeft', ['Ctrl+L'], 'formatting', 'Linksbündig', 'Align left', 'editor', { command: 'justifyLeft' }),
  entry('editor.alignCenter', ['Ctrl+E'], 'formatting', 'Zentrieren', 'Center', 'editor', { command: 'justifyCenter' }),
  entry('editor.alignRight', ['Ctrl+R'], 'formatting', 'Rechtsbündig', 'Align right', 'editor', { command: 'justifyRight' }),
  entry('editor.alignJustify', ['Ctrl+J'], 'formatting', 'Blocksatz', 'Justify', 'editor', { command: 'justifyFull' }),
  entry('editor.clearFormat', ['Ctrl+Space'], 'formatting', 'Zeichenformatierung entfernen', 'Clear character formatting', 'editor', { command: 'removeFormat' }),
  entry('editor.bullets', ['Ctrl+Shift+L'], 'formatting', 'Aufzählung', 'Bulleted list', 'editor', { command: 'insertUnorderedList' }),
  entry('editor.normalParagraph', ['Ctrl+Shift+N'], 'formatting', 'Standardabsatz', 'Normal paragraph', 'editor', { command: 'formatBlock', value: 'p' }),
  entry('editor.singleSpacing', ['Ctrl+1'], 'formatting', 'Einfacher Zeilenabstand', 'Single line spacing', 'editor', { command: 'setParagraphLineHeight', value: 1 }),
  entry('editor.doubleSpacing', ['Ctrl+2'], 'formatting', 'Doppelter Zeilenabstand', 'Double line spacing', 'editor', { command: 'setParagraphLineHeight', value: 2 }),
  entry('editor.oneAndHalfSpacing', ['Ctrl+5'], 'formatting', 'Eineinhalbfacher Zeilenabstand', 'One-and-a-half line spacing', 'editor', { command: 'setParagraphLineHeight', value: 1.5 }),
  entry('editor.cycleCase', ['Shift+F3'], 'formatting', 'Groß-/Kleinschreibung wechseln', 'Cycle text case', 'editor', { command: 'cycleTextCase' }),
  entry('editor.copyFormatting', ['Ctrl+Alt+C'], 'formatting', 'Formatierung kopieren', 'Copy formatting', 'editor', { command: 'copyFormatting' }),
  entry('editor.applyFormatting', ['Ctrl+Alt+V'], 'formatting', 'Formatierung anwenden', 'Apply formatting', 'editor', { command: 'applyFormatting' }),
  entry('editor.pageBreak', ['Ctrl+Enter'], 'writing', 'Seitenumbruch einfügen', 'Insert page break', 'editor', { command: 'insertPageBreak' }),
  entry('editor.super', ['Ctrl+Alt+2'], 'formatting', 'Hochgestellt', 'Superscript', 'editor', {
    command: 'superscript',
  }),
  entry('editor.sub', ['Ctrl+Alt+3'], 'formatting', 'Tiefgestellt', 'Subscript', 'editor', { command: 'subscript' }),
  entry('editor.fontUp', ['Ctrl+Shift+>'], 'formatting', 'Schriftgröße erhöhen', 'Increase font size', 'editor'),
  entry('editor.fontDown', ['Ctrl+Shift+<'], 'formatting', 'Schriftgröße verringern', 'Decrease font size', 'editor'),
  entry('editor.undo', ['Ctrl+Z'], 'writing', 'Rückgängig', 'Undo', 'editor', { native: true, role: 'undo' }),
  entry('editor.redo', ['Ctrl+Y', 'Ctrl+Shift+Z'], 'writing', 'Wiederholen', 'Redo', 'editor', {
    native: true,
    role: 'redo',
  }),
  entry('editor.selectAll', ['Ctrl+A'], 'writing', 'Alles im Editor auswählen', 'Select all in editor', 'editor', {
    native: true,
    role: 'selectAll',
  }),
  entry('editor.copy', ['Ctrl+C'], 'writing', 'Kopieren', 'Copy', 'editor', { native: true, role: 'copy' }),
  entry('editor.cut', ['Ctrl+X'], 'writing', 'Ausschneiden', 'Cut', 'editor', { native: true, role: 'cut' }),
  entry('editor.paste', ['Ctrl+V'], 'writing', 'Einfügen', 'Paste', 'editor', { native: true, role: 'paste' }),
  entry('editor.zoomIn', ['Ctrl+Plus', 'Ctrl+='], 'zoom', 'Dokument vergrößern', 'Zoom document in', 'document', {
    action: 'zoom-in',
  }),
  entry('editor.zoomOut', ['Ctrl+-'], 'zoom', 'Dokument verkleinern', 'Zoom document out', 'document', {
    action: 'zoom-out',
  }),
  entry('editor.zoomReset', ['Ctrl+0'], 'zoom', 'Dokumentzoom 100 %', 'Document zoom 100%', 'document', {
    action: 'zoom-reset',
  }),
  entry(
    'editor.zoomWheel',
    ['Ctrl+Wheel'],
    'zoom',
    'Dokumentzoom mit Mausrad',
    'Document zoom with mouse wheel',
    'document',
    { gesture: true }
  ),
  entry('view.focus', ['Ctrl+Shift+F'], 'view', 'Fokusmodus', 'Focus mode', 'document', {
    action: 'focus',
    accelerator: 'CmdOrCtrl+Shift+F',
  }),
  entry('view.fullscreen', ['F11'], 'view', 'Vollbild', 'Full screen', 'global', {
    native: true,
    role: 'togglefullscreen',
    accelerator: 'F11',
  }),
  entry('view.back', ['Alt+ArrowLeft'], 'navigation', 'Zurück', 'Back', 'global', { action: 'back' }),
  entry('view.forward', ['Alt+ArrowRight'], 'navigation', 'Vorwärts', 'Forward', 'global', { action: 'forward' }),
  entry('review.text', ['F7'], 'writing', 'Text prüfen', 'Review text', 'global', {
    action: 'review',
    accelerator: 'F7',
  }),
  entry('analysis.toggle', ['F8'], 'general', 'Autorenanalyse ein-/ausblenden', 'Show/hide author analysis', 'global', { action: 'analysis-toggle' }),
  entry('settings.open', ['Ctrl+O'], 'general', 'Optionen öffnen', 'Open settings', 'global', {
    action: 'options',
    accelerator: 'CmdOrCtrl+O',
  }),
  entry('comment.add', ['Ctrl+Alt+M'], 'comments', 'Kommentar hinzufügen', 'Add comment', 'editor'),
  entry('world.card', ['Alt+Enter'], 'world', 'Infokarte am Cursor', 'Information card at caret', 'editor'),
  entry('help.context', ['F1'], 'general', 'Hilfe zum aktuellen Bereich', 'Help for current area', 'global', {
    action: 'help',
  }),
  entry('help.shortcuts', ['Ctrl+Shift+?'], 'general', 'Tastaturkürzel anzeigen', 'Show keyboard shortcuts', 'global'),
  entry('nav.up', ['ArrowUp'], 'navigation', 'Vorheriger Eintrag', 'Previous entry', 'navigation'),
  entry('nav.down', ['ArrowDown'], 'navigation', 'Nächster Eintrag', 'Next entry', 'navigation'),
  entry(
    'nav.rangeUp',
    ['Shift+ArrowUp'],
    'navigation',
    'Auswahl nach oben erweitern',
    'Extend selection upward',
    'navigation'
  ),
  entry(
    'nav.rangeDown',
    ['Shift+ArrowDown'],
    'navigation',
    'Auswahl nach unten erweitern',
    'Extend selection downward',
    'navigation'
  ),
  entry('nav.delete', ['Delete'], 'navigation', 'Auswahl in den Papierkorb', 'Move selection to trash', 'navigation'),
  entry('nav.rename', ['F2'], 'navigation', 'Eintrag umbenennen', 'Rename entry', 'navigation'),
  entry('nav.open', ['Enter'], 'navigation', 'Eintrag öffnen', 'Open entry', 'navigation'),
  entry(
    'nav.escape',
    ['Escape'],
    'navigation',
    'Auswahl reduzieren / Menü schließen',
    'Reduce selection / close menu',
    'navigation'
  ),
]);
export const SHORTCUT_CATEGORIES = Object.freeze({
  general: ['Allgemein', 'General'],
  navigation: ['Navigation', 'Navigation'],
  writing: ['Schreiben', 'Writing'],
  formatting: ['Formatierung', 'Formatting'],
  view: ['Ansicht', 'View'],
  zoom: ['Zoom', 'Zoom'],
  comments: ['Kommentare', 'Comments'],
  search: ['Suche', 'Search'],
  world: ['Weltbau', 'Worldbuilding'],
  corkboard: ['Corkboard · Freiform', 'Corkboard · Freeform'],
  project: ['Projekt', 'Project'],
});
export const shortcutById = (id) => SHORTCUTS.find((item) => item.id === id);
export function shortcutDisplay(item, language = 'de') {
  return (
    (typeof item === 'string' ? shortcutById(item) : item)?.keys
      .map((key) =>
        key
          .replace('Plus', '+')
          .replace('Wheel', language === 'en' ? 'Mouse wheel' : 'Mausrad')
          .replace('Space', language === 'en' ? 'Space' : 'Leertaste')
          .replaceAll('Ctrl', language === 'en' ? 'Ctrl' : 'Strg')
      )
      .join(' / ') || ''
  );
}
export function matchesBinding(event, binding) {
  const parts = binding.split('+'),
    key = parts.pop();
  const mod = parts.includes('Ctrl'),
    alt = parts.includes('Alt'),
    shift = parts.includes('Shift');
  if (alt && mod && event.getModifierState?.('AltGraph')) return false;
  if (!!(event.ctrlKey || event.metaKey) !== mod || !!event.altKey !== alt) return false;
  // '+' commonly requires Shift on physical keyboards. It remains document zoom.
  if (key !== 'Plus' && !!event.shiftKey !== shift) return false;
  if (key === 'Plus') return event.key === '+' || event.code === 'NumpadAdd';
  if (key === 'Wheel') return event.type === 'wheel';
  if (key === 'Space') return event.key === ' ' || event.code === 'Space';
  if (key === '-' && event.code === 'NumpadSubtract') return true;
  return String(event.key).toLowerCase() === key.toLowerCase();
}
export function matchShortcut(event, context) {
  if (event.isComposing || event.keyCode === 229 || (event.repeat && !['document', 'navigation'].includes(context))) return undefined;
  return SHORTCUTS.find(
    (item) => item.context === context && !item.gesture && item.keys.some((key) => matchesBinding(event, key))
  );
}
export function shortcutConflicts() {
  const seen = new Map(),
    conflicts = [];
  for (const item of SHORTCUTS)
    for (const key of item.keys) {
      const scope = `${item.context}:${key}`;
      if (seen.has(scope)) conflicts.push([seen.get(scope), item.id]);
      else seen.set(scope, item.id);
    }
  return conflicts;
}
