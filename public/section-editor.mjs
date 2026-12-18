import { createSectionBook, sectionDelta } from './section-book.mjs';
import { createSectionLayout } from './section-layout.mjs';
import { applyCharacterFont, deletePageBreakAtCaret, executeEditorCommand } from './editor-commands.mjs';
import { prepareClipboardHtml } from './editor-dom.mjs';
import { fonts } from './font-catalog.mjs';
import { runStyleKey } from './format-tools.mjs';
import { sliceRuns } from './word-formatting.mjs';

const MiB = 1024 * 1024;
const length = (block) => block.runs.reduce((sum, run) => sum + run.text.length, 0);
const error = (code) => Object.assign(new Error(code), { code });

function workspace(mount, t, project) {
  mount.innerHTML =
    '<header class="section-header"><div class="section-heading"></div><div data-section-actions></div></header>' +
    '<div class="section-toolbar" role="toolbar"></div><div class="section-search-bar" hidden></div>' +
    '<div class="section-alert" role="alert" hidden></div>' +
    '<div id="section-scroll"><div id="section-track"><article id="section-stage"><div class="page-area">' +
    '<div class="page-sheet-layer" aria-hidden="true"></div><div class="page-flow">' +
    '<div class="prose" id="editor"></div></div></div></article></div></div>' +
    '<footer class="section-footer"><div class="section-stats"></div><div class="section-pages"></div><div id="section-budget"></div></footer>';
  const get = (selector) => mount.querySelector(selector);
  const heading = get('.section-heading'),
    actions = get('[data-section-actions]'),
    toolbar = get('.section-toolbar');
  const search = get('.section-search-bar'),
    stats = get('.section-stats'),
    pages = get('.section-pages');
  function add(parent, tag, id, label, content) {
    const node = document.createElement(tag);
    node.id = id;
    if (label) {
      node.setAttribute('aria-label', label);
      node.title = label;
    }
    if (content) node.textContent = content;
    parent.append(node);
    return node;
  }
  function button(parent, id, label, caption = label) {
    const node = add(parent, 'button', 'section-' + id, label, caption);
    node.type = 'button';
    return node;
  }
  function select(parent, id, label, items) {
    const node = add(parent, 'select', id, label);
    for (const [value, name] of items) node.add(new Option(name, value));
    return node;
  }
  button(heading, 'close', t('Zur Bibliothek', 'Back to library'), '←');
  add(heading, 'strong', 'section-title', null, project.title || 'Draftbound');
  const chapters = select(
    heading,
    'section-chapter',
    t('Kapitel', 'Chapter'),
    project.chapters.map((chapter, index) => [chapter.id, chapter.title || t('Kapitel ', 'Chapter ') + (index + 1)])
  );
  chapters.hidden = project.chapters.length < 2;
  add(actions, 'span', 'section-status').setAttribute('role', 'status');
  button(actions, 'snapshot', t('Sicherung', 'Snapshot'));
  button(actions, 'export', t('Exportieren', 'Export'));
  button(actions, 'save', t('Speichern', 'Save'));
  button(toolbar, 'undo', t('Rückgängig (Strg+Z)', 'Undo (Ctrl+Z)'), '↶');
  button(toolbar, 'redo', t('Wiederholen (Strg+Y)', 'Redo (Ctrl+Y)'), '↷');
  for (const [key, label, caption] of [
    ['bold', t('Fett', 'Bold'), 'B'],
    ['italic', t('Kursiv', 'Italic'), 'I'],
    ['underline', t('Unterstreichen', 'Underline'), 'U'],
  ]) {
    const node = button(toolbar, key, label, caption);
    node.dataset.format = key;
    node.setAttribute('aria-pressed', 'false');
  }
  const font = select(
    toolbar,
    'font-family',
    t('Schriftart', 'Font'),
    fonts.map((name) => [name, name])
  );
  font.value = fonts.includes(project.font) ? project.font : 'Georgia';
  const size = add(toolbar, 'input', 'font-size', t('Schriftgröße in Punkt', 'Font size in points'));
  Object.assign(size, {
    type: 'number',
    min: '6',
    max: '72',
    step: '.5',
    value: String(project.editorSettings?.fontSize || 11),
  });
  select(toolbar, 'section-align', t('Ausrichtung', 'Alignment'), [
    ['', t('Absatz', 'Paragraph')],
    ['left', t('Linksbündig', 'Left')],
    ['center', t('Zentriert', 'Centered')],
    ['right', t('Rechtsbündig', 'Right')],
    ['justify', t('Blocksatz', 'Justified')],
  ]);
  select(toolbar, 'section-spacing', t('Zeilenabstand', 'Line spacing'), [
    ['', t('Abstand', 'Spacing')],
    ['1', '1'],
    ['1.5', t('1,5', '1.5')],
    ['2', '2'],
  ]);
  button(toolbar, 'break', t('Seitenumbruch einfügen (Strg+Enter)', 'Insert page break (Ctrl+Enter)'), '¶ ↵');
  const mode = add(toolbar, 'label', 'section-pages-label');
  const toggle = add(mode, 'input', 'page-view-toggle', t('Seitenansicht', 'Page view'));
  toggle.type = 'checkbox';
  mode.append(t('Seitenansicht', 'Page view'));
  select(toolbar, 'section-trim', t('Papierformat', 'Paper size'), [
    ['a5', 'A5'],
    ['a4', 'A4'],
    ['paperback', t('Taschenbuch', 'Paperback')],
  ]);
  button(toolbar, 'smaller', t('Verkleinern', 'Zoom out'), '−');
  button(toolbar, 'zoom', t('Zoom zurücksetzen', 'Reset zoom'), '100 %');
  button(toolbar, 'larger', t('Vergrößern', 'Zoom in'), '+');
  button(toolbar, 'find', t('Suchen (Strg+F)', 'Find (Ctrl+F)'), t('Suchen', 'Find'));
  const input = add(search, 'input', 'section-search', t('Im Buch suchen', 'Search this book'));
  input.type = 'search';
  input.placeholder = t('Im Buch suchen …', 'Search this book…');
  input.maxLength = 1000;
  button(search, 'run-search', t('Suchen', 'Find'));
  add(search, 'span', 'section-results').setAttribute('role', 'status');
  button(search, 'previous-hit', t('Voriger Treffer', 'Previous match'), '↑');
  button(search, 'next-hit', t('Nächster Treffer', 'Next match'), '↓');
  button(search, 'hide-search', t('Suche schließen', 'Close search'), '×');
  add(stats, 'span', 'section-words');
  add(stats, 'span', 'section-scope');
  button(pages, 'first', t('Zum Anfang', 'Go to start'), '⇤');
  button(pages, 'previous', t('Zurückblättern', 'Page up'), '‹');
  add(pages, 'span', 'section-position');
  button(pages, 'next', t('Weiterblättern', 'Page down'), '›');
  button(pages, 'last', t('Zum Ende', 'Go to end'), '⇥');
  return get;
}

/** One isolated document owns the mounted range and all native editing events. */
export async function openSectionEditor(options) {
  const {
    mount,
    catalog,
    readOnly = false,
    readOnlyReason,
    getBudget,
    admit,
    onAction,
    onState,
    onClose,
    find,
  } = options;
  const language = options.language?.startsWith('en') ? 'en' : 'de';
  const t = (de, en) => (language === 'en' ? en : de);
  const number = new Intl.NumberFormat(language);
  const get = workspace(mount, t, catalog.project);
  const events = new AbortController();
  const listen = (target, type, listener, capture = false) =>
    target.addEventListener(type, listener, { signal: events.signal, capture });
  const notice = get('.section-alert'),
    status = get('#section-status'),
    input = get('#section-search');
  const protectedScenes = new Set(
    (catalog.project.comments || []).filter((item) => item.anchor?.state === 'attached').map((item) => item.sceneId)
  );
  const canEdit = (id) => !readOnly && !protectedScenes.has(id);
  const book = createSectionBook({ ...options, onChange: publish });
  const layout = createSectionLayout({
    mount,
    book,
    canEdit,
    t,
    signal: events.signal,
    onPosition: displayPosition,
    onTarget: (target) => run(() => navigateWindow(target)),
  });
  const { editor, scroll } = layout;
  const positionKey = 'draftbound.section-position.' + catalog.projectId;
  let composed,
    before,
    lastSelection,
    unsavedDOM,
    all = false,
    writing,
    disposed = false,
    locked = false,
    closed = false;
  let viewToken = 0,
    saveTimer,
    search,
    hits = [],
    hitIndex = -1,
    searchText = '',
    saveFailure,
    drag;
  let stateKey,
    toolbarFrame,
    following,
    lastPressure,
    positionTimer,
    pointerSelecting = false,
    staleView = false;
  const toggle = get('#page-view-toggle');
  toggle.checked = layout.pages;
  toggle.disabled = !layout.supported;
  get('#section-trim').value = layout.trim;
  document.documentElement.lang = language;
  document.title = (catalog.project.title || t('Manuskript', 'Manuscript')) + ' · Draftbound';
  get('#section-snapshot').hidden = !onAction || catalog.profile === 'full';
  get('#section-export').hidden = !onAction;
  get('#section-find').hidden = !find;
  const active = () => !disposed && !closed;
  const selected = () => layout.selection() || lastSelection;
  function message(text = '') {
    notice.hidden = !text;
    notice.textContent = text;
  }
  function problem(reason) {
    if (!active() || reason?.name === 'AbortError') return;
    const cause = {
      E_SECTION_BUDGET: t(
        'Zu wenig freier Arbeitsspeicher. Bitte erneut versuchen.',
        'Memory is tight. Please try again.'
      ),
      E_SECTION_STALE: t(
        'Der Textstand stimmt nicht mehr überein. Änderungen bleiben geschützt.',
        'The text revision changed. Edits are protected.'
      ),
      E_SECTION_RELOAD: t(
        'Die Ansicht konnte nicht aktualisiert werden. Zum Neuladen an den Buchanfang springen.',
        'The view could not refresh. Jump to the start of the book to reload.'
      ),
      E_SECTION_SELECTION: t(
        'Die Auswahl reicht über den geladenen Text hinaus. Bitte eingrenzen.',
        'The selection extends beyond the loaded text. Narrow it to continue.'
      ),
      E_SECTION_LIMIT: t(
        'Diese Änderung ist zu groß. Bitte in kleineren Schritten bearbeiten.',
        'This change is too large. Edit in smaller steps.'
      ),
      E_SECTION_BUSY: t(
        'Bitte die aktuelle Eingabe oder Aktion abschließen.',
        'Please finish the current input or action.'
      ),
      E_SECTION_PROTECTED: t(
        'Dieser Text enthält geschützte Kommentaranker und ist schreibgeschützt.',
        'This text has protected comment anchors and is read-only.'
      ),
      E_SECTION_ALL: t(
        'Das ganze Buch ist ausgewählt. Mit Esc zurück zum Schreiben.',
        'The entire book is selected. Press Esc to resume writing.'
      ),
      E_SECTION_MOVE: t(
        'Für diesen Bereich bitte Kopieren und Einfügen verwenden.',
        'Please use copy and paste for this range.'
      ),
      E_SECTION_PENDING: t(
        'Die letzte Eingabe ist noch nicht gesichert. Mit Rückgängig zur letzten gültigen Fassung zurückkehren.',
        'The last input is pending. Undo to return to the last valid version.'
      ),
    }[/\bE_SECTION_BUDGET$/u.test(reason?.message) ? 'E_SECTION_BUDGET' : reason?.code];
    message(
      cause ||
        (saveFailure
          ? t(
              'Speichern fehlgeschlagen. Änderungen bleiben hier erhalten. Erneut speichern.',
              'Saving failed. Changes are kept here. Retry saving.'
            )
          : t(
              'Die Aktion konnte nicht abgeschlossen werden. Bitte erneut versuchen.',
              'Could not complete the action. Please try again.'
            ))
    );
  }
  function run(operation) {
    try {
      Promise.resolve(operation()).catch(problem);
    } catch (reason) {
      problem(reason);
    }
  }
  function getState() {
    const state = book.state();
    return {
      ...state,
      dirty: state.dirty || !!composed || !!unsavedDOM,
      busy: state.busy || locked || !!writing,
      canUndo: state.canUndo || !!unsavedDOM,
      mountedSections: layout.mounted,
      selectAll: all,
      paginated: layout.pages,
    };
  }
  function publish() {
    if (!active()) return;
    const state = getState();
    const label = readOnly
      ? t('Schreibgeschützt', 'Read-only')
      : saveFailure
        ? t('Speicherfehler', 'Save failed')
        : state.busy
          ? t('In Arbeit …', 'Working…')
          : state.dirty
            ? t('Ungesichert', 'Unsaved')
            : t('Gespeichert', 'Saved');
    if (status.textContent !== label) status.textContent = label;
    get('#section-save').disabled = readOnly || locked || !!writing;
    get('#section-undo').disabled = !state.canUndo || locked;
    get('#section-redo').disabled = !!unsavedDOM || !state.canRedo || locked;
    get('#section-words').textContent = number.format(state.words) + ' ' + t('Wörter', 'words');
    get('#section-scope').textContent = all ? t('Gesamtes Buch ausgewählt', 'Entire book selected') : '';
    const key = JSON.stringify(state);
    if (key !== stateKey) {
      stateKey = key;
      onState?.(state);
    }
  }
  function budgetChanged() {
    book.trim();
    const budget = getBudget?.();
    if (!budget) return;
    const chip = get('#section-budget');
    chip.textContent =
      'RAM ' +
      number.format(Math.round(budget.usedBytes / MiB)) +
      ' / ' +
      number.format(Math.round(budget.budgetBytes / MiB)) +
      ' MiB';
    chip.dataset.pressure = budget.pressure;
    chip.title = t('Gesamter Arbeitsspeicher und Budget', 'Total memory use and budget');
    if (lastPressure !== budget.pressure) {
      lastPressure = budget.pressure;
      publish();
    }
  }
  function displayPosition({ pages, approximate, page, total, fraction }) {
    const label = get('#section-position');
    const value = pages
      ? (approximate ? '≈ ' : '') + t('Seite ', 'Page ') + number.format(page) + ' / ' + number.format(total)
      : '≈ ' + Math.round(100 * fraction) + ' %';
    if (label.textContent !== value) label.textContent = value;
    label.title = approximate ? t('Geschätzt für noch nicht vermessenen Text', 'Estimated for unmeasured text') : '';
    clearTimeout(positionTimer);
    positionTimer = setTimeout(() => {
      if (!active() || composed || unsavedDOM) return;
      const spot = layout.visibleAnchor()?.point;
      const row = spot && book.block(spot.sceneId, spot.index);
      if (row) get('#section-chapter').value = row.chapterId;
      remember(spot);
    }, 400);
  }
  function remember(point) {
    const value = layout.logical(point);
    if (value)
      try {
        localStorage.setItem(positionKey, JSON.stringify(value));
      } catch {}
  }
  function setAll(value) {
    all = value;
    editor.classList.toggle('section-all', value);
    if (value) {
      message();
      book.boundary();
    }
    publish();
  }
  function invalidateFind() {
    search?.abort();
    search = undefined;
    hits = [];
    hitIndex = -1;
    searchText = '';
    get('#section-results').textContent = '';
  }
  function assertEditable(scope) {
    if (staleView) throw error('E_SECTION_RELOAD');
    if (all) throw error('E_SECTION_ALL');
    if (!scope || !canEdit(scope.id)) throw error('E_SECTION_PROTECTED');
    if (unsavedDOM) throw error('E_SECTION_PENDING');
    if (locked || closed) throw error('E_SECTION_BUSY');
  }
  function assertSettled() {
    if (unsavedDOM) throw error('E_SECTION_PENDING');
    if (composed || locked || !active()) throw error('E_SECTION_BUSY');
  }
  function scheduleSave() {
    clearTimeout(saveTimer);
    if (book.state().dirty && !saveFailure && !readOnly)
      saveTimer = setTimeout(() => {
        if (!composed && !locked && !unsavedDOM) run(save);
      }, 1250);
  }
  async function save() {
    if (writing) return writing;
    assertSettled();
    clearTimeout(saveTimer);
    saveFailure = undefined;
    writing = (async () => {
      try {
        do {
          await book.save();
        } while (book.state().dirty && !composed && !unsavedDOM);
        if (composed || unsavedDOM) throw error('E_SECTION_BUSY');
        if (active() && !staleView) {
          message();
          layout.refresh();
        }
      } catch (reason) {
        saveFailure = reason;
        problem(reason);
        throw reason;
      }
    })().finally(() => {
      writing = undefined;
      publish();
    });
    publish();
    return writing;
  }

  async function show(
    target,
    { at, hold, offset, scrolling = false, focus = true, initial = false, recover = false } = {}
  ) {
    if (composed || (unsavedDOM && !recover) || !active()) return false;
    const ticket = ++viewToken;
    const existing = layout.selection();
    const nativeRange = existing && !document.getSelection().isCollapsed;
    const adjacent = layout.extent && target >= layout.extent.first - 1 && target <= layout.extent.last + 1;
    const required = at || (scrolling && nativeRange && !all && (adjacent || pointerSelecting) ? existing : null);
    const result = await book.windowAt(target, required ? [required.anchor, required.focus] : []);
    if (!result || !active() || ticket !== viewToken || composed || (unsavedDOM && !recover)) return false;
    const anchor = scrolling ? layout.visibleAnchor() : hold;
    const restoreFocus = editor.contains(document.activeElement);
    const keep = scrolling ? layout.selection() : null;
    layout.render(result);
    if (staleView) {
      staleView = false;
      message();
    }
    const targetRow = book.rows[target];
    const point = offset === undefined ? undefined : layout.pointAt(targetRow.sceneId, offset);
    const planned = at || (point && layout.caret(point));
    if (scrolling && layout.align(anchor)) {
      if (keep && !all && layout.restore(keep, { focus: restoreFocus })) lastSelection = keep;
      else lastSelection = null;
    } else {
      const firstPoint = { sceneId: targetRow.sceneId, index: book.position(targetRow).start, offset: 0 };
      const landing = planned || layout.caret(firstPoint);
      if (!layout.restore(landing, { reveal: true, focus })) throw error('E_SECTION_POSITION');
      lastSelection = landing;
      if ((initial && target === 0 && !offset) || (target === 0 && landing.focus.index === 0 && !landing.focus.offset))
        scroll.scrollTop = 0;
      else if (target === book.rows.length - 1 && offset === book.sceneLength(targetRow.sceneId))
        scroll.scrollTop = scroll.scrollHeight;
      if (hold) layout.align(hold);
    }
    // A far jump can replace the entire scroll extent. Paint the destination
    // immediately, even when Chromium defers its scroll callback.
    layout.frames();
    get('#section-chapter').value = targetRow.chapterId;
    publish();
    return true;
  }
  // The committed model can already have changed when a subsequent read fails.
  // Do not let an older DOM patch overwrite the new revision or the undo result.
  async function showMutation(saved, hold) {
    try {
      const row = book.block(saved.focus.sceneId, saved.focus.index);
      if (!(await show(row.index, { at: saved, hold }))) throw error('E_SECTION_STALE');
    } catch {
      staleView = true;
      lastSelection = undefined;
      for (const scope of layout.scopes.values()) scope.host.contentEditable = 'false';
      throw error('E_SECTION_RELOAD');
    }
  }
  async function navigateWindow(target) {
    if (!active() || locked || composed || unsavedDOM) return;
    if (following) {
      following.pending = target;
      return;
    }
    following = {};
    try {
      do {
        following.pending = undefined;
        await show(target, { scrolling: true, focus: false });
        target = following.pending;
      } while (target !== undefined && active() && !locked && !composed && !unsavedDOM);
    } catch (reason) {
      const { top, bottom } = layout.extent;
      scroll.scrollTop = Math.max(top, Math.min(scroll.scrollTop, bottom - scroll.clientHeight));
      throw reason;
    } finally {
      following = undefined;
    }
  }
  async function jumpTo({ sceneId, offset = 0 }, initial = false) {
    assertSettled();
    book.boundary();
    setAll(false);
    if (offset > book.sceneLength(sceneId)) throw error('E_SECTION_POSITION');
    const row = book.locate(sceneId, offset);
    return show(row.index, { offset, initial });
  }
  function edge(end) {
    const row = end ? book.rows.at(-1) : book.rows[0];
    return jumpTo({ sceneId: row.sceneId, offset: end ? book.sceneLength(row.sceneId) : 0 });
  }
  async function cancelPendingInput() {
    if (locked) throw error('E_SECTION_BUSY');
    const { scope, selection } = unsavedDOM;
    locked = true;
    publish();
    try {
      const target = book.block(scope.id, scope.start);
      if (!(await show(target.index, { at: selection, recover: true }))) throw error('E_SECTION_STALE');
      unsavedDOM = undefined;
      message();
      scheduleSave();
    } finally {
      locked = false;
      publish();
    }
  }
  async function exclusive(operation) {
    assertSettled();
    locked = true;
    publish();
    book.cancel();
    try {
      return await operation();
    } finally {
      locked = false;
      publish();
      scheduleSave();
    }
  }
  async function history(redo) {
    if (unsavedDOM && !redo) return cancelPendingInput();
    assertSettled();
    if (readOnly || !(redo ? book.state().canRedo : book.state().canUndo)) return;
    setAll(false);
    await exclusive(async () => {
      const saved = await book.navigate(redo);
      if (!saved) return;
      invalidateFind();
      await showMutation(saved);
      message();
    });
  }
  async function hostAction(action) {
    if (!onAction) throw error('E_SECTION_ALL');
    assertSettled();
    await save();
    await exclusive(() => onAction(action, { rootHash: book.catalog.rootHash }));
  }
  async function format(key, value) {
    assertSettled();
    if (readOnly) throw error('E_SECTION_PROTECTED');
    const saved = selected();
    if (!saved) return;
    book.boundary();
    if (all) {
      if (
        !['alignment', 'lineHeight', 'fontFamily', 'fontSize'].includes(key) ||
        !options.formatAll ||
        !options.restoreRoot
      )
        throw error('E_SECTION_ALL');
      await exclusive(async () => {
        const hold = layout.visibleAnchor();
        await book.format({ [key]: value }, saved);
        invalidateFind();
        await showMutation(saved, hold);
      });
      return;
    }
    const scope = layout.scopes.get(saved.focus.sceneId);
    assertEditable(scope);
    if (saved.anchor.sceneId !== scope.id || !layout.restore(saved)) throw error('E_SECTION_SELECTION');
    before = saved;
    if (key === 'fontFamily' || key === 'fontSize') applyCharacterFont(scope.host, { [key]: value });
    else if (key === 'alignment')
      executeEditorCommand(
        scope.host,
        { left: 'justifyLeft', right: 'justifyRight', center: 'justifyCenter', justify: 'justifyFull' }[value]
      );
    else if (key === 'lineHeight') executeEditorCommand(scope.host, 'setParagraphLineHeight', value);
    else executeEditorCommand(scope.host, key);
    if (before) applyInput(scope, key);
    toolbarUpdate();
  }

  function applyInput(scope, kind) {
    if (!scope || composed || unsavedDOM) return;
    const saved = before || lastSelection;
    before = undefined;
    const rendered = scope.rendered,
      original = scope.model.blocks;
    try {
      assertEditable(scope);
      const next = layout.decode(scope, kind);
      const delta = sectionDelta(rendered, next, original);
      if (!delta) return;
      if (delta.before.some((block) => block.image) || delta.after.some((block) => block.image)) {
        const images = (list) => list.filter((block) => block.image).map((block) => block.image);
        if (JSON.stringify(images(original)) !== JSON.stringify(images(next))) throw error('E_SECTION_PROTECTED');
      }
      const updated = original.slice();
      updated.splice(delta.start, delta.before.length, ...delta.after);
      scope.model.blocks = updated;
      const after = layout.selection();
      book.record({
        ...delta,
        sceneId: scope.id,
        start: scope.start + delta.start,
        kind,
        selectionBefore: saved,
        selectionAfter: after,
      });
      scope.rendered = next;
      lastSelection = after;
      invalidateFind();
      layout.refresh();
      scheduleSave();
      if (!saveFailure) message();
    } catch (reason) {
      scope.model.blocks = original;
      unsavedDOM = { scope, selection: saved };
      book.cancel();
      publish();
      problem(reason);
    }
  }

  function beforeInput(event) {
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault();
      run(() => history(event.inputType === 'historyRedo'));
      return;
    }
    const scope = layout.scopeOf(event.target);
    try {
      assertEditable(scope);
      if (composed) return;
      const saved = layout.selection();
      if (!saved || saved.anchor.sceneId !== scope.id || saved.focus.sceneId !== scope.id)
        throw error('E_SECTION_SELECTION');
      if (['deleteByDrag', 'insertFromDrop'].includes(event.inputType)) throw error('E_SECTION_MOVE');
      before = saved;
      if (deletePageBreakAtCaret(scope.host, event)) return;
      if (
        document.getSelection().isCollapsed &&
        event.inputType.startsWith('delete') &&
        atBoundary(saved.focus, scope, event.inputType.endsWith('Forward'))
      ) {
        event.preventDefault();
        run(() => extend(saved, event.inputType.endsWith('Forward'), true, false));
      }
    } catch (reason) {
      event.preventDefault();
      problem(reason);
    }
  }
  function atBoundary(point, scope, forward) {
    const index = point.index - scope.start;
    return forward
      ? index === scope.model.blocks.length - 1 && point.offset === length(scope.model.blocks[index])
      : !index && !point.offset;
  }
  async function extend(saved, forward, erase, shift) {
    const { sceneId } = saved.focus;
    const destination = layout.logical(saved.focus).offset + (forward ? 2 : -2);
    if (destination < 0 || destination > book.sceneLength(sceneId)) {
      if (!erase && !shift) {
        const row = book.block(sceneId, saved.focus.index);
        const next = book.rows[row.index + (forward ? 1 : -1)];
        if (next && next.sceneId !== sceneId)
          await jumpTo({ sceneId: next.sceneId, offset: forward ? 0 : book.sceneLength(next.sceneId) });
      }
      return;
    }
    const row = book.locate(sceneId, destination);
    await exclusive(async () => {
      if (!(await show(row.index, { at: saved }))) return;
      const point = layout.pointAt(sceneId, destination);
      if (!point) throw error('E_SECTION_SELECTION');
      if (erase) return;
      const result = shift ? { anchor: saved.anchor, focus: point } : layout.caret(point);
      if (layout.restore(result, { reveal: true })) lastSelection = result;
    });
    if (erase && layout.restore(saved)) {
      before = saved;
      document.execCommand(forward ? 'forwardDelete' : 'delete');
      if (before) applyInput(layout.scopes.get(sceneId), forward ? 'deleteContentForward' : 'deleteContentBackward');
    }
  }
  function onPaste(event) {
    event.preventDefault();
    const scope = layout.scopeOf(event.target);
    assertEditable(scope);
    const clipboard = event.clipboardData;
    const html = clipboard?.getData('text/html') || '',
      plain = clipboard?.getData('text/plain') || '';
    if (html.length + plain.length > 2 * MiB) throw error('E_SECTION_LIMIT');
    const markup = html && prepareClipboardHtml(document, html);
    if (!markup && !plain) return;
    before = layout.selection();
    if (!before || before.anchor.sceneId !== scope.id || before.focus.sceneId !== scope.id)
      throw error('E_SECTION_SELECTION');
    book.boundary();
    document.execCommand(markup ? 'insertHTML' : 'insertText', false, markup || plain);
    if (before) applyInput(scope, 'insertFromPaste');
  }
  function dragStart(event) {
    const saved = layout.selection();
    if (
      all ||
      !saved ||
      !canEdit(saved.anchor.sceneId) ||
      saved.anchor.sceneId !== saved.focus.sceneId ||
      saved.anchor.index !== saved.focus.index ||
      saved.anchor.offset === saved.focus.offset
    ) {
      event.preventDefault();
      problem(error('E_SECTION_MOVE'));
      return;
    }
    drag = { saved, generation: book.state().generation };
    event.dataTransfer.effectAllowed = 'copyMove';
  }
  async function drop(event) {
    event.preventDefault();
    const moving = drag;
    drag = undefined;
    const hit = document.caretPositionFromPoint(event.clientX, event.clientY);
    const target = hit && layout.pointOf(hit.offsetNode, hit.offset);
    if (!target || !moving || moving.generation !== book.state().generation) throw error('E_SECTION_MOVE');
    const { saved } = moving;
    if (saved.anchor.sceneId !== target.sceneId || saved.anchor.index !== target.index) throw error('E_SECTION_MOVE');
    const scope = layout.scopes.get(target.sceneId);
    assertEditable(scope);
    const from = Math.min(saved.anchor.offset, saved.focus.offset),
      to = Math.max(saved.anchor.offset, saved.focus.offset);
    if (target.offset >= from && target.offset <= to) return;
    const block = scope.model.blocks[target.index - scope.start];
    const { runs } = block;
    const piece = sliceRuns(runs, from, to);
    const rest = event.ctrlKey ? runs : [...sliceRuns(runs, 0, from), ...sliceRuns(runs, to)];
    const toOffset = target.offset - (target.offset > to && !event.ctrlKey ? to - from : 0);
    const next = [];
    for (const run of [...sliceRuns(rest, 0, toOffset), ...piece, ...sliceRuns(rest, toOffset)]) {
      if (next.length && runStyleKey(next.at(-1)) === runStyleKey(run)) next.at(-1).text += run.text;
      else next.push(run);
    }
    const after = layout.caret({ ...target, offset: toOffset + to - from });
    book.record({
      sceneId: target.sceneId,
      start: target.index,
      kind: 'move',
      before: [block],
      after: [{ ...block, runs: next }],
      selectionBefore: saved,
      selectionAfter: after,
    });
    invalidateFind();
    await exclusive(() => showMutation(after));
  }
  function toolbarUpdate() {
    if (toolbarFrame) return;
    toolbarFrame = requestAnimationFrame(() => {
      toolbarFrame = undefined;
      if (!editor.contains(document.activeElement)) return;
      const saved = layout.selection();
      if (!saved) return;
      lastSelection = saved;
      for (const button of mount.querySelectorAll('[data-format]'))
        button.setAttribute('aria-pressed', String(!all && document.queryCommandState(button.dataset.format)));
    });
  }
  function searchPanel(show) {
    get('.section-search-bar').hidden = !show;
    if (show) {
      input.focus();
      input.select();
    } else {
      invalidateFind();
      if (lastSelection) layout.restore(lastSelection);
    }
  }
  async function searchBook(direction = 1) {
    const query = input.value;
    if (!query || !find) return;
    assertSettled();
    if (query !== searchText || !hits.length) {
      invalidateFind();
      const request = new AbortController();
      search = request;
      await save();
      if (request.signal.aborted || !active()) return;
      const { generation, rootHash } = book.state();
      if (admit && !admit({ bytes: 512 * 1024, purpose: 'search' })) throw error('E_SECTION_BUDGET');
      get('#section-results').textContent = t('Suche …', 'Searching…');
      const matches = await find({ rootHash, query, limit: 201, signal: request.signal });
      if (!active() || request.signal.aborted || generation !== book.state().generation || query !== input.value)
        return;
      hits = matches.slice(0, 201);
      searchText = query;
    }
    const size = Math.min(200, hits.length);
    if (!size) {
      get('#section-results').textContent = t('Keine Treffer', 'No matches');
      return;
    }
    hitIndex = (hitIndex + (hitIndex < 0 && direction < 0 ? 0 : direction) + size) % size;
    const hit = hits[hitIndex],
      row = book.byId(hit.id);
    if (
      row?.sceneId !== hit.sceneId ||
      !Number.isSafeInteger(hit.offset) ||
      hit.offset < 0 ||
      !Number.isSafeInteger(hit.length) ||
      hit.length < 1
    )
      throw error('E_SECTION_STALE');
    const offset = book.position(row).offset + hit.offset;
    if (!(await jumpTo({ sceneId: hit.sceneId, offset }))) return;
    const anchor = layout.pointAt(hit.sceneId, offset),
      focus = layout.pointAt(hit.sceneId, offset + hit.length);
    if (!layout.restore({ anchor, focus }, { reveal: true })) throw error('E_SECTION_SELECTION');
    lastSelection = { anchor, focus };
    get('#section-results').textContent = hitIndex + 1 + ' / ' + size + (hits.length > size ? '+' : '');
  }

  function updateView(change) {
    if (composed || unsavedDOM) {
      toggle.checked = layout.pages;
      return;
    }
    layout.update(change);
    toggle.checked = layout.pages;
    get('#section-zoom').textContent = layout.zoom + ' %';
    publish();
  }
  function keydown(event) {
    const key = event.key.toLowerCase(),
      ctrl = event.ctrlKey || event.metaKey;
    const manuscript = editor.contains(event.target) || event.target === document.body;
    const textField = event.target.matches?.('input,select,textarea');
    const route = (action) => {
      event.preventDefault();
      run(action);
    };
    if (ctrl && key === 's') return route(save);
    if (ctrl && key === 'f' && find) return route(() => searchPanel(true));
    if (event.key === 'Escape') {
      if (all)
        return route(() => {
          setAll(false);
          message();
        });
      if (!get('.section-search-bar').hidden) return route(() => searchPanel(false));
    }
    if (textField || event.isComposing || composed) return;
    if (ctrl && ['z', 'y'].includes(key)) return route(() => history(key === 'y' || event.shiftKey));
    if (ctrl && ['+', '=', '-', '0'].includes(key))
      return route(() => updateView({ zoom: key === '0' ? 100 : layout.zoom + (key === '-' ? -10 : 10) }));
    if (!manuscript) return;
    if (ctrl && key === 'a') return route(() => setAll(true));
    if (ctrl && ['b', 'i', 'u'].includes(key))
      return route(() => format({ b: 'bold', i: 'italic', u: 'underline' }[key]));
    if (ctrl && key === 'enter') return route(() => format('insertPageBreak'));
    if (ctrl && ['home', 'end'].includes(key)) return route(() => edge(key === 'end'));
    if (all) {
      if (ctrl && key === 'c') return route(() => hostAction('copy-all'));
      if (key.startsWith('arrow')) {
        setAll(false);
        message();
      } else if (['delete', 'backspace', 'enter'].includes(key) || (key.length === 1 && !event.altKey))
        return route(() => problem(error('E_SECTION_ALL')));
    }
    if ((key === 'pageup' || key === 'pagedown') && !event.shiftKey) {
      return route(() => scroll.scrollBy(0, (key === 'pageup' ? -1 : 1) * scroll.clientHeight * 0.88));
    }
    if (!['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'backspace', 'delete'].includes(key)) return;
    const current = layout.selection(),
      scope = layout.scopeOf(event.target);
    if (!current || !scope || (!event.shiftKey && !document.getSelection().isCollapsed)) return;
    const forward = ['arrowright', 'arrowdown', 'delete'].includes(key);
    if (atBoundary(current.focus, scope, forward))
      return route(() => extend(current, forward, ['backspace', 'delete'].includes(key), event.shiftKey));
  }
  function dispose() {
    if (disposed) return;
    if (getState().dirty || getState().busy) throw error('E_SECTION_PENDING');
    disposed = true;
    clearTimeout(saveTimer);
    clearTimeout(positionTimer);
    cancelAnimationFrame(toolbarFrame);
    invalidateFind();
    events.abort();
    layout.dispose();
    book.dispose();
    mount.replaceChildren();
  }
  async function close() {
    if (disposed || closed) return;
    assertSettled();
    await save();
    assertSettled();
    if (getState().dirty) throw error('E_SECTION_PENDING');
    remember(layout.visibleAnchor()?.point || selected()?.focus);
    closed = true;
    try {
      await onClose?.();
    } catch (reason) {
      closed = false;
      throw reason;
    }
    dispose();
  }

  const clicks = {
    close,
    save,
    undo: () => history(false),
    redo: () => history(true),
    bold: () => format('bold'),
    italic: () => format('italic'),
    underline: () => format('underline'),
    break: () => format('insertPageBreak'),
    snapshot: () => hostAction('snapshot'),
    export: () => hostAction('export'),
    first: () => edge(false),
    last: () => edge(true),
    previous: () => scroll.scrollBy(0, -scroll.clientHeight * 0.88),
    next: () => scroll.scrollBy(0, scroll.clientHeight * 0.88),
    smaller: () => updateView({ zoom: layout.zoom - 10 }),
    larger: () => updateView({ zoom: layout.zoom + 10 }),
    zoom: () => updateView({ zoom: 100 }),
    find: () => searchPanel(true),
    'hide-search': () => searchPanel(false),
    'run-search': () => searchBook(),
    'previous-hit': () => searchBook(-1),
    'next-hit': () => searchBook(),
  };
  for (const [id, action] of Object.entries(clicks)) {
    const button = get('#section-' + id);
    listen(button, 'mousedown', (event) => event.preventDefault());
    listen(button, 'click', () => run(action));
  }
  listen(get('#font-family'), 'change', (event) => run(() => format('fontFamily', event.target.value)));
  listen(get('#font-size'), 'change', (event) => {
    if (event.target.validity.valid && event.target.value) run(() => format('fontSize', event.target.valueAsNumber));
  });
  for (const [key, field] of [
    ['align', 'alignment'],
    ['spacing', 'lineHeight'],
  ]) {
    listen(get('#section-' + key), 'change', (event) => {
      const value = event.target.value;
      if (value) run(() => format(field, field === 'alignment' ? value : Number(value)));
      event.target.selectedIndex = 0;
    });
  }
  listen(toggle, 'change', () => updateView({ pages: toggle.checked }));
  listen(get('#section-trim'), 'change', (event) => updateView({ trim: event.target.value }));
  listen(get('#section-chapter'), 'change', (event) =>
    run(() => {
      const row = book.rows.find((row) => row.chapterId === event.target.value);
      return jumpTo({ sceneId: row.sceneId, offset: 0 });
    })
  );
  listen(input, 'input', invalidateFind);
  listen(input, 'keydown', (event) => {
    if (event.key === 'Enter') run(() => searchBook(event.shiftKey ? -1 : 1));
  });
  listen(document, 'keydown', keydown, true);
  listen(document, 'selectionchange', toolbarUpdate);
  listen(editor, 'beforeinput', beforeInput);
  listen(editor, 'input', (event) => applyInput(layout.scopeOf(event.target), event.inputType));
  listen(editor, 'compositionstart', (event) => {
    const scope = layout.scopeOf(event.target);
    if (!scope || !canEdit(scope.id)) return;
    book.boundary();
    book.cancel();
    composed = { scope, selection: layout.selection() };
    publish();
  });
  listen(editor, 'compositionend', () => {
    if (!composed) return;
    const { scope, selection } = composed;
    composed = undefined;
    before = selection;
    applyInput(scope, 'composition');
    publish();
    scheduleSave();
  });
  listen(editor, 'mousedown', () => {
    pointerSelecting = true;
    if (all) {
      setAll(false);
      message();
    }
    book.boundary();
  });
  listen(document, 'mouseup', () => {
    pointerSelecting = false;
  });
  listen(window, 'blur', () => {
    pointerSelecting = false;
  });
  listen(editor, 'focusin', (event) => {
    const scope = layout.scopeOf(event.target);
    if (scope && protectedScenes.has(scope.id)) problem(error('E_SECTION_PROTECTED'));
  });
  listen(editor, 'paste', (event) => run(() => onPaste(event)));
  listen(editor, 'copy', (event) => {
    if (all) {
      event.preventDefault();
      run(() => hostAction('copy-all'));
    }
  });
  listen(editor, 'cut', (event) => {
    if (all || locked || unsavedDOM) {
      event.preventDefault();
      problem(error('E_SECTION_ALL'));
    }
  });
  listen(editor, 'dragstart', dragStart);
  listen(editor, 'dragover', (event) => event.preventDefault());
  listen(editor, 'drop', (event) => run(() => drop(event)));
  listen(editor, 'dragend', () => {
    drag = undefined;
  });
  listen(window, 'draftbound-budget', budgetChanged);
  listen(window, 'beforeunload', (event) => {
    if (active() && (getState().dirty || getState().busy)) {
      event.preventDefault();
      event.returnValue = true;
    }
  });
  const controller = {
    getState,
    save,
    close: async () => {
      try {
        await close();
      } catch (reason) {
        problem(reason);
        throw reason;
      }
    },
    dispose,
    jumpTo,
    undo: () => history(false),
    redo: () => history(true),
  };
  try {
    let spot;
    try {
      spot = JSON.parse(localStorage.getItem(positionKey));
    } catch {}
    if (spot && !catalog.sections.some((row) => row.sceneId === spot.sceneId)) spot = null;
    const sceneId = spot?.sceneId || book.rows[0].sceneId;
    const offset =
      Number.isSafeInteger(spot?.offset) && spot.offset >= 0 ? Math.min(spot.offset, book.sceneLength(sceneId)) : 0;
    await jumpTo({ sceneId, offset }, true);
    if (readOnly) message(readOnlyReason || t('Schreibgeschütztes Buch', 'Read-only book'));
    else if (!layout.supported)
      message(t('Die Seitenansicht ist hier nicht verfügbar.', 'Page view is unavailable here.'));
    else if (protectedScenes.has(sceneId)) problem(error('E_SECTION_PROTECTED'));
    budgetChanged();
    publish();
    return controller;
  } catch (reason) {
    dispose();
    throw reason;
  }
}
