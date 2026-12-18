import * as A from './author-tools.mjs';
import * as P from './project-tools.mjs';
import { createWindowedList } from './windowed-list.mjs';
import { editorMapping } from './editor-mapping.mjs';
import { registerTranslation, uiLanguage } from './i18n.mjs';
import { matchShortcut } from './shortcut-registry.mjs';
import { createCorkboardFreeform } from './corkboard-freeform.mjs';
import { writingAction } from './writing-tools.mjs';
const $ = (s) => document.querySelector(s);
const node = (tag, cls, value) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (value !== undefined) e.textContent = value;
  return e;
};
const tr = (de, en) => {
  registerTranslation(de, en);
  return uiLanguage() === 'en' ? en : de;
};
const statusNames = () => ({
  idea: tr('Idee', 'Idea'),
  draft: tr('Entwurf', 'Draft'),
  revision: tr('Überarbeitung', 'Revision'),
  done: tr('Fertig', 'Done'),
});
export function createProStudio(ctx) {
  const p = ctx.getProject;
  let indexTimer,
    revisionId,
    selectionAnchor,
    indexDirty = true,
    metadataDirty = true,
    indexTask = Promise.resolve(),
    revisionEpoch = 0,
    revisionTimer,
    revisionRecord;
  const viewStates = { corkboard: { sort: 'manuscript', filter: '' }, outliner: { sort: 'manuscript', filter: '' } };
  const defaultCorkboardMode = 'freeform';
  let corkboardMode = defaultCorkboardMode;
  let corkboardModeProject;
  const corkboardModes = new WeakMap();
  const corkboardFreeformFilters = new WeakMap();
  const freeform = createCorkboardFreeform({
    getProject: p,
    onCommit: ctx.commitCreativeCorkboard,
    getSources: ctx.getCreativeBoardSources,
    onOpenSource: ctx.openCreativeBoardSource,
    onCreateSource: ctx.createCreativeBoardSource,
    onOutput: ctx.outputCreativeBoard,
    setNativeFullscreen: ctx.setCorkboardFullscreen,
    onNativeFullscreenChange: ctx.onCorkboardFullscreenChanged,
    onSceneEdit: metadataEdit,
    onFilterChange: (value) => corkboardFreeformFilters.set(p(), value),
    onGrouped: () => {
      corkboardMode = 'grouped';
      corkboardModes.set(p(), corkboardMode);
      corkboard();
    },
    toast: (message) => ctx.toast(message),
  });
  const lists = new WeakMap();
  function windowRows(options) {
    lists.get(options.container)?.dispose();
    const value = createWindowedList(options);
    lists.set(options.container, value);
    return value;
  }
  const columns = [
    ['order', 'Nr.', 'Order'],
    ['chapter', 'Kapitel', 'Chapter'],
    ['title', 'Szenentitel', 'Scene title'],
    ['synopsis', 'Zusammenfassung', 'Synopsis'],
    ['pov', 'POV', 'POV'],
    ['place', 'Ort', 'Place'],
    ['status', 'Status', 'Status'],
    ['storyline', 'Handlungsstrang', 'Storyline'],
    ['tags', 'Tags', 'Tags'],
    ['wordCount', 'Wörter', 'Words'],
    ['wordGoal', 'Wortziel', 'Word goal'],
    ['include', 'Export', 'Export'],
    ['modifiedAt', 'Geändert', 'Modified'],
  ];
  function button(de, en, fn, cls = 'quiet-button') {
    const b = node('button', cls, tr(de, en));
    b.type = 'button';
    b.addEventListener('click', async () => {
      try {
        await fn();
      } catch (e) {
        ctx.toast(e.message);
      }
    });
    return b;
  }
  function field(form, de, en, tag = 'input', value = '', choices) {
    return ctx.field(form, tr(de, en), tag, value, choices);
  }
  function done() {
    ctx.clearModalDirty();
    $('#modal').close();
  }
  function sceneOpen(row, start, end) {
    ctx.closeModalDirect();
    ctx.openScene(row.chapterId || row.chapter.id, row.sceneId || row.scene.id);
    if (start !== undefined) requestAnimationFrame(() => selectRange(row.sceneId || row.scene.id, start, end ?? start));
  }
  function selectRange(sceneId, start, end) {
    const root = sceneRoot(sceneId);
    if (!root) return;
    const r = editorMapping(root).range(start, end);
    if (r) {
      const s = getSelection();
      s.removeAllRanges();
      s.addRange(r);
      $('#editor').focus();
      (r.startContainer.parentElement || root).scrollIntoView({ block: 'center' });
    }
  }
  function sceneRoot(id) {
    return p()?.writingMode === 'scenes'
      ? ctx.getScene()?.id === id
        ? $('#editor')
        : null
      : [...$('#editor').querySelectorAll('[data-scene-id]')].find((e) => e.dataset.sceneId === id);
  }
  let composing = false; // IME composition in progress: selection mapping then always decodes the root.
  function rememberSelection() {
    if (!p()) return;
    const s = getSelection();
    if (!s?.rangeCount || !$('#editor').contains(s.anchorNode) || !$('#editor').contains(s.focusNode)) return;
    const r = s.getRangeAt(0),
      owner = (n) => (n.nodeType === 1 ? n : n.parentElement)?.closest('[data-scene-id]');
    const root = p().writingMode === 'scenes' ? $('#editor') : owner(r.startContainer);
    if (!root || (p().writingMode !== 'scenes' && root !== owner(r.endContainer))) {
      selectionAnchor = undefined;
      return;
    }
    const sceneId = root.dataset.sceneId || ctx.getScene()?.id,
      snapshot =
        !composing && p().writingMode !== 'book' ? ctx.peekEditorText?.(root, { owner: p(), sceneId }) : undefined,
      g = editorMapping(root, typeof snapshot === 'string' ? { text: snapshot } : undefined),
      start = g.position(r.startContainer, r.startOffset),
      end = g.position(r.endContainer, r.endOffset);
    if (start === undefined || end === undefined) return;
    selectionAnchor = { sceneId, start, end, text: g.text };
  }
  document.addEventListener('selectionchange', rememberSelection);
  document.addEventListener(
    'compositionstart',
    () => {
      composing = true;
    },
    true
  );
  document.addEventListener(
    'compositionend',
    () => {
      composing = false;
    },
    true
  );
  function metadataEdit(row, key, value) {
    if (key === 'wordGoal') value = Number(value);
    if (key === 'tags') value = value.slice(0, 4000);
    row.scene[key] = value;
    row.scene.modifiedAt = new Date().toISOString();
    ctx.changed();
    ctx.refresh();
  }
  function viewControls(host, view) {
    const state = viewStates[view],
      bar = node('div', 'pro-controls'),
      filter = node('input');
    filter.type = 'search';
    filter.value = state.filter;
    filter.placeholder = tr('Szenen filtern …', 'Filter scenes …');
    filter.setAttribute('aria-label', tr('Szenen filtern', 'Filter scenes'));
    const sort = node('select');
    sort.setAttribute('aria-label', tr('Ansicht sortieren', 'Sort view'));
    for (const [value, de, en] of [
      ['manuscript', 'Manuskriptreihenfolge', 'Manuscript order'],
      ['title', 'Titel', 'Title'],
      ['status', 'Status', 'Status'],
      ['wordCount', 'Wortzahl', 'Word count'],
      ['modifiedAt', 'Änderungsdatum', 'Modified date'],
    ]) {
      const o = node('option', '', tr(de, en));
      o.value = value;
      sort.append(o);
    }
    sort.value = state.sort;
    // Keep controls mounted while typing; only rebuild rows/cards.
    filter.addEventListener('input', () => {
      state.filter = filter.value;
      renderContents(view);
    });
    sort.addEventListener('change', () => {
      state.sort = sort.value;
      renderContents(view);
    });
    bar.append(filter, sort);
    host.append(bar);
    const hint = node(
      'p',
      'helper',
      tr(
        'Sortieren und Filtern ändern nur diese Ansicht. Verschieben ist ausschließlich in ungefilterter Manuskriptreihenfolge möglich.',
        'Sorting and filtering affect this view only. Reordering is available only in unfiltered manuscript order.'
      )
    );
    host.append(hint);
  }
  function rows(view, { ignoreFilter = false, ignoreSort = false } = {}) {
    const state = viewStates[view];
    let all = [];
    for (const [chapterIndex, chapter] of p().chapters.entries())
      for (const [sceneIndex, scene] of chapter.scenes.entries())
        all.push({
          chapter,
          scene,
          chapterId: chapter.id,
          sceneId: scene.id,
          chapterIndex,
          sceneIndex,
          manuscriptIndex: all.length,
          wordCount: ctx.getWordCount(scene),
        });
    if (state.filter && !ignoreFilter) {
      const q = state.filter.toLocaleLowerCase();
      all = all.filter((r) =>
        [
          r.chapter.title,
          r.scene.title,
          r.scene.synopsis,
          r.scene.pov,
          r.scene.place,
          r.scene.tags,
          r.scene.storyline,
          statusNames()[r.scene.status],
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(q)
      );
    }
    return ignoreSort || state.sort === 'manuscript' ? all : A.sortSceneRows(all, { field: state.sort, direction: 'asc' });
  }
  function dragScene(element, row, view) {
    const state = viewStates[view];
    element.draggable = state.sort === 'manuscript' && !state.filter;
    if (!element.draggable) return;
    element.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/draftbound', JSON.stringify({ sceneId: row.scene.id }));
    });
    element.addEventListener('dragover', (e) => e.preventDefault());
    element.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        const data = JSON.parse(e.dataTransfer.getData('application/draftbound'));
        A.reorderScene(p(), data.sceneId, row.chapter.id, row.chapter.scenes.indexOf(row.scene), state);
        ctx.changed();
        ctx.refresh();
        render(view);
      } catch (err) {
        ctx.toast(err.message);
      }
    });
  }
  function renderContents(view) {
    const target = $(`#${view}-items`);
    if (!target) return;
    target.replaceChildren();
    if (view === 'corkboard') drawCards(target);
    else drawTable(target);
  }
  function pinNote(ref) {
    const owner = p();
    if (!owner || ref?.owner !== 'book' || ref.kind !== 'note' || !owner.notes.some(note => note.id === ref.id)) return false;
    corkboardMode = 'freeform';
    corkboardModes.set(owner, corkboardMode);
    ctx.showView('corkboard');
    return p() === owner && freeform.pinNote(ref);
  }
  function corkboard() {
    if (p() !== corkboardModeProject) {
      corkboardModeProject = p();
      corkboardMode = corkboardModes.get(corkboardModeProject) ?? defaultCorkboardMode;
    }
    const host = $('#corkboard-content');
    const updateFreeform = (board) => freeform.update({
      target: board,
      currentRows: rows('corkboard', { ignoreFilter: true, ignoreSort: true }),
      currentBoard: p().workspace?.corkboard,
      initialFilter: corkboardFreeformFilters.get(p()) ?? viewStates.corkboard.filter,
    });
    const mounted = host.querySelector(':scope > .freeform-host');
    if (corkboardMode === 'freeform' && mounted) {
      updateFreeform(mounted);
      return;
    }
    host.replaceChildren(node('h1', '', tr('Corkboard · Szenenkarten', 'Corkboard · scene cards')));
    const modes = node('div', 'pro-controls corkboard-modes');
    const groupedMode = button('Gruppiert', 'Grouped', () => {
      corkboardMode = 'grouped';
      corkboardModes.set(p(), corkboardMode);
      freeform.dispose();
      corkboard();
    });
    groupedMode.dataset.corkboardMode = 'grouped';
    groupedMode.setAttribute('aria-pressed', String(corkboardMode === 'grouped'));
    const freeformMode = button('Freiform', 'Freeform', () => {
      corkboardMode = 'freeform';
      corkboardModes.set(p(), corkboardMode);
      corkboard();
    });
    freeformMode.dataset.corkboardMode = 'freeform';
    freeformMode.setAttribute('aria-pressed', String(corkboardMode === 'freeform'));
    modes.append(freeformMode, groupedMode);
    host.append(modes);
    if (corkboardMode === 'freeform') {
      const board = node('div', 'freeform-host');
      board.id = 'corkboard-freeform';
      host.append(board);
      updateFreeform(board);
      return;
    }
    freeform.dispose();
    viewControls(host, 'corkboard');
    const items = node('div', 'corkboard-items');
    items.id = 'corkboard-items';
    host.append(items);
    drawCards(items);
  }
  function drawCards(items) {
    const state = viewStates.corkboard,
      list = rows('corkboard');
    const grouped = new Map();
    for (const row of list) {
      if (!grouped.has(row.chapter.id)) grouped.set(row.chapter.id, []);
      grouped.get(row.chapter.id).push(row);
    }
    windowRows({
      container: items,
      items: p().chapters.filter((c) => !state.filter || grouped.has(c.id)),
      keyFor: (c) => c.id,
      threshold: 30,
      scrollElement: items,
      estimateHeight: 720,
      renderItem: (ch) => {
        const chapterRows = grouped.get(ch.id) || [];
        const group = node('section', 'cork-group');
        group.dataset.chapter = ch.id;
        const heading = node('h2', 'user-content', ch.title);
        group.append(heading);
        if (state.sort === 'manuscript' && !state.filter) {
          heading.draggable = true;
          heading.title = tr('Kapitel an dieser Überschrift verschieben', 'Drag this heading to reorder chapters');
          heading.addEventListener('dragstart', (e) =>
            e.dataTransfer.setData('application/draftbound', JSON.stringify({ chapterId: ch.id }))
          );
          group.addEventListener('dragover', (e) => e.preventDefault());
          group.addEventListener('drop', (e) => {
            e.preventDefault();
            const data = JSON.parse(e.dataTransfer.getData('application/draftbound'));
            if (data.sceneId) A.reorderScene(p(), data.sceneId, ch.id, ch.scenes.length, state);
            else if (data.chapterId && data.chapterId !== ch.id) {
              const from = p().chapters.findIndex((c) => c.id === data.chapterId);
              if (from < 0) return;
              const source = p().chapters.splice(from, 1)[0];
              p().chapters.splice(p().chapters.indexOf(ch), 0, source);
            }
            ctx.changed();
            ctx.refresh();
            corkboard();
          });
        }
        const cards = node('div', 'cork-cards');
        group.append(cards);
        windowRows({
          container: cards,
          items: chapterRows,
          keyFor: (r) => r.scene.id,
          mode: 'grid',
          estimateHeight: 330,
          columnMinWidth: 250,
          scrollElement: items,
          renderItem: (row) => {
            const card = node('article', 'cork-card');
            card.dataset.scene = row.scene.id;
            dragScene(card, row, 'corkboard');
            card.addEventListener('dblclick', () => sceneOpen(row));
            const title = node('input', 'user-content');
            title.value = row.scene.title;
            title.maxLength = 500;
            title.setAttribute('aria-label', tr('Szenentitel', 'Scene title'));
            title.addEventListener('change', () => metadataEdit(row, 'title', title.value));
            const synopsis = node('textarea', 'user-content');
            synopsis.value = row.scene.synopsis;
            synopsis.rows = 3;
            synopsis.maxLength = 50000;
            synopsis.setAttribute('aria-label', tr('Zusammenfassung', 'Synopsis'));
            synopsis.addEventListener('change', () => metadataEdit(row, 'synopsis', synopsis.value));
            card.append(title, synopsis);
            for (const [key, de, en] of [
              ['pov', 'POV', 'POV'],
              ['place', 'Ort', 'Place'],
              ['status', 'Status', 'Status'],
              ['storyline', 'Handlungsstrang', 'Storyline'],
              ['tags', 'Tags', 'Tags'],
            ])
              card.append(
                node(
                  'p',
                  'card-meta',
                  tr(de, en) + ': ' + (key === 'status' ? statusNames()[row.scene[key]] : row.scene[key] || '—')
                )
              );
            card.append(
              node('small', '', `${row.wordCount} ${tr('Wörter', 'words')}`),
              button('Öffnen', 'Open', () => sceneOpen(row))
            );
            return card;
          },
        });
        return group;
      },
    });
  }
  function outliner() {
    const host = $('#outliner-content');
    host.replaceChildren(node('h1', '', tr('Outliner · Manuskriptplanung', 'Outliner · manuscript planning')));
    viewControls(host, 'outliner');
    p().workspace ||= {};
    p().workspace.outliner ||= { columns: columns.map((c) => c[0]), widths: {} };
    const config = p().workspace.outliner;
    const settings = node('details', 'column-options');
    settings.append(node('summary', '', tr('Spalten und Breiten', 'Columns and widths')));
    for (const [key, de, en] of columns) {
      const label = node('label'),
        check = node('input');
      check.type = 'checkbox';
      check.checked = config.columns.includes(key);
      check.addEventListener('change', () => {
        config.columns = check.checked ? [...config.columns, key] : config.columns.filter((k) => k !== key);
        ctx.changed();
        renderContents('outliner');
      });
      const width = node('input');
      width.type = 'number';
      width.min = 60;
      width.max = 1000;
      width.value = config.widths[key] || 160;
      width.setAttribute('aria-label', tr('Breite', 'Width') + ' · ' + tr(de, en));
      width.addEventListener('change', () => {
        if (!width.checkValidity() || !width.value) return;
        config.widths[key] = Number(width.value);
        ctx.changed();
        renderContents('outliner');
      });
      label.append(check, node('span', '', tr(de, en)), width);
      settings.append(label);
    }
    host.append(settings);
    const items = node('div', 'outliner-scroll');
    items.id = 'outliner-items';
    host.append(items);
    drawTable(items);
  }
  function drawTable(items) {
    const config = p().workspace?.outliner || { columns: columns.map((c) => c[0]), widths: {} },
      table = node('table', 'outliner-table'),
      head = node('thead'),
      hr = node('tr');
    for (const [key, de, en] of columns.filter((c) => config.columns.includes(c[0]))) {
      const th = node('th', '', tr(de, en));
      th.style.minWidth = (config.widths[key] || 160) + 'px';
      hr.append(th);
    }
    head.append(hr);
    table.append(head);
    const body = node('tbody');
    table.append(body);
    items.append(table);
    windowRows({
      container: body,
      items: rows('outliner'),
      keyFor: (r) => r.scene.id,
      mode: 'table',
      scrollElement: items,
      estimateHeight: 88,
      colSpan: Math.max(1, config.columns.length),
      renderItem: (row) => {
        const trNode = node('tr');
        trNode.dataset.scene = row.scene.id;
        dragScene(trNode, row, 'outliner');
        for (const [key] of columns.filter((c) => config.columns.includes(c[0]))) {
          const td = node('td');
          if (['order', 'chapter', 'wordCount', 'modifiedAt'].includes(key)) {
            const value =
              key === 'order'
                ? `${row.chapterIndex + 1}.${row.sceneIndex + 1}`
                : key === 'chapter'
                  ? row.chapter.title
                  : key === 'wordCount'
                    ? row.wordCount
                    : row.scene.modifiedAt
                      ? new Date(row.scene.modifiedAt).toLocaleString(uiLanguage())
                      : '—';
            td.append(node('span', 'user-content', String(value)));
            if (key === 'order') td.append(button('Öffnen', 'Open', () => sceneOpen(row)));
          } else {
            const control = node(
              key === 'status' ? 'select' : key === 'synopsis' ? 'textarea' : 'input',
              'user-content'
            );
            control.setAttribute(
              'aria-label',
              columns
                .find((c) => c[0] === key)
                .slice(1)
                .join(' / ')
            );
            if (key === 'status')
              for (const [value, label] of Object.entries(statusNames())) {
                const o = node('option', '', label);
                o.value = value;
                control.append(o);
              }
            if (key === 'include') {
              control.type = 'checkbox';
              control.checked = row.scene.include;
            } else if (key === 'wordGoal') {
              control.type = 'number';
              control.min = 0;
              control.max = 10000000;
              control.value = row.scene.wordGoal || 0;
            } else {
              control.value = row.scene[key] || '';
              control.maxLength = key === 'synopsis' ? 50000 : key === 'title' ? 500 : 4000;
            }
            control.addEventListener('change', () => {
              if (control.checkValidity && !control.checkValidity()) return;
              metadataEdit(row, key, key === 'include' ? control.checked : control.value);
            });
            td.append(control);
          }
          trNode.append(td);
        }
        return trNode;
      },
    });
  }
  function collectionEdit(collection) {
    const body = ctx.openModal(tr('Smart Collection', 'Smart collection')),
      form = node('form', 'modal-form');
    body.append(form);
    const title = field(form, 'Name', 'Name', 'input', collection?.title || '');
    title.required = true;
    title.maxLength = 500;
    const rules = node('div', 'collection-rules');
    form.append(rules);
    let entries = [];
    function add(rule = { field: 'pov', operator: 'eq', value: '' }) {
      const row = node('div', 'pro-controls'),
        f = node('select'),
        op = node('select'),
        v = node('input');
      for (const [key, de, en] of [
        ['chapterId', 'Kapitel-ID', 'Chapter ID'],
        ...columns.filter((c) => !['order', 'chapter'].includes(c[0])),
      ]) {
        const o = node('option', '', tr(de, en));
        o.value = key;
        f.append(o);
      }
      for (const [value, de, en] of [
        ['eq', 'ist gleich', 'equals'],
        ['ne', 'ist ungleich', 'does not equal'],
        ['contains', 'enthält', 'contains'],
        ['gte', 'mindestens', 'at least'],
        ['lte', 'höchstens', 'at most'],
      ]) {
        const o = node('option', '', tr(de, en));
        o.value = value;
        op.append(o);
      }
      f.value = rule.field;
      op.value = rule.operator;
      v.value = String(rule.value);
      v.maxLength = 4000;
      const item = { row, f, op, v };
      entries.push(item);
      row.append(
        f,
        op,
        v,
        button('Entfernen', 'Remove', () => {
          row.remove();
          entries = entries.filter((x) => x !== item);
        })
      );
      rules.append(row);
    }
    for (const rule of collection?.conditions || [{}]) add(rule.field ? rule : undefined);
    form.append(
      button('+ UND-Regel', '+ AND condition', () => add()),
      node(
        'p',
        'helper',
        tr(
          'Alle Regeln müssen zutreffen. Statuswerte: idea, draft, revision, done. Export: true/false. Collections enthalten Originalszene-Verweise und verändern keine Texte.',
          'All conditions must match. Status values: idea, draft, revision, done. Export: true/false. Collections refer to original scenes and do not change text.'
        )
      )
    );
    ctx.formActions(
      form,
      () => {
        const conditions = entries.map((x) => ({
          field: x.f.value,
          operator: x.op.value,
          value: ['wordCount', 'wordGoal'].includes(x.f.value)
            ? Number(x.v.value)
            : x.f.value === 'include'
              ? x.v.value === 'true'
              : x.v.value,
        }));
        if (conditions.some((c) => typeof c.value === 'number' && !Number.isFinite(c.value)))
          throw Error(tr('Ungültige Zahl.', 'Invalid number.'));
        const data = { id: collection?.id || crypto.randomUUID(), title: title.value, conditions };
        if (collection) Object.assign(collection, data);
        else p().collections.push(data);
        ctx.changed();
        collections();
        done();
      },
      collection
        ? () => {
            p().collections = p().collections.filter((c) => c.id !== collection.id);
            ctx.changed();
            collections();
            done();
          }
        : undefined
    );
  }
  let collectionEpoch = 0;
  async function collections() {
    const epoch = ++collectionEpoch,
      owner = p(),
      host = $('#collections-content');
    host.replaceChildren(
      node('h1', '', tr('Smart Collections', 'Smart collections')),
      button('+ Collection', '+ Collection', () => collectionEdit(), 'primary-button'),
      node(
        'p',
        'helper',
        tr(
          'Gespeicherte Abfragen. Löschen einer Collection entfernt keine Szenen.',
          'Saved queries. Deleting a collection never deletes scenes.'
        )
      )
    );
    try {
      await syncIndex();
      const results = await ctx.background.run('collections', { id: owner.id, collections: owner.collections });
      if (epoch !== collectionEpoch || p() !== owner) return;
      const byScene = new Map(
          owner.chapters.flatMap((chapter) => chapter.scenes.map((scene) => [scene.id, { chapter, scene }]))
        ),
        byCollection = new Map(results.map((r) => [r.id, r.sceneIds]));
      for (const c of owner.collections) {
        const card = node('article', 'snapshot-card');
        card.append(
          node('h2', 'user-content', c.title),
          button('Regeln bearbeiten', 'Edit rules', () => collectionEdit(c))
        );
        const list = node('div');
        card.append(list);
        host.append(card);
        windowRows({
          container: list,
          items: (byCollection.get(c.id) || []).map((id) => byScene.get(id)).filter(Boolean),
          keyFor: (r) => r.scene.id,
          scrollElement: host.closest('.collection-view'),
          estimateHeight: 48,
          renderItem: (row) =>
            button(row.chapter.title + ' / ' + row.scene.title, row.chapter.title + ' / ' + row.scene.title, () =>
              sceneOpen(row)
            ),
        });
      }
    } catch (e) {
      if (epoch === collectionEpoch) host.append(node('p', 'helper', e.message));
    }
  }

  function statistics() {
    const host = $('#statistics-content'),
      data = A.getWritingStats(p(), { date: ctx.localDay(), currentWords: ctx.getTotalWords() });
    host.replaceChildren(
      node('h1', '', tr('Schreibstatistiken', 'Writing statistics')),
      node(
        'p',
        'helper',
        tr(
          'Nur Manuskriptarbeit zählt. Einfügen wird separat ausgewiesen; Import, Wiederherstellen und Verschieben erzeugen keine Schreibleistung.',
          'Only manuscript work counts. Pasting is tracked separately; importing, restoring and reordering do not create writing achievements.'
        )
      )
    );
    const cards = node('div', 'stats-grid');
    host.append(cards);
    for (const [key, de, en] of [
      ['today', 'Heute', 'Today'],
      ['week', 'Diese Woche', 'This week'],
      ['month', 'Dieser Monat', 'This month'],
      ['project', 'Projekt gesamt', 'Project total'],
    ]) {
      const value = data[key] || {},
        card = node('article', 'snapshot-card');
      card.append(node('h2', '', tr(de, en)));
      for (const [field, label, english] of [
        ['written', 'Geschrieben', 'Written'],
        ['deleted', 'Gelöscht', 'Deleted'],
        ['pasted', 'Eingefügt', 'Pasted'],
        ['net', 'Nettoänderung', 'Net change'],
      ])
        card.append(node('p', '', tr(label, english) + ': ' + (value[field] || 0)));
      cards.append(card);
    }
    host.append(
      node('p', '', tr('Manuskriptwortzahl', 'Manuscript words') + ': ' + ctx.getTotalWords()),
      node(
        'p',
        '',
        tr('Durchschnitt pro Schreibtag', 'Average per writing day') + ': ' + Math.round(data.average || 0)
      ),
      node('p', '', tr('Aktuelle Schreibserie', 'Current writing streak') + ': ' + (data.streak || 0)),
      node('p', '', tr('Wortziel / Tagesziel', 'Total goal / daily goal') + `: ${p().goal} / ${p().dailyGoal}`)
    );
    const progress = node('progress');
    progress.max = p().goal || 1;
    progress.value = ctx.getTotalWords();
    host.append(progress);
  }
  function commentEdit(comment, kind = 'comment', reassign = false, anchorOverride) {
    const owner = p();
    if (!owner) return;
    let inputAnchor;
    if (anchorOverride) {
      const selected = P.findScene(owner, anchorOverride.sceneId),
        start = Number(anchorOverride.start),
        end = Number(anchorOverride.end),
        text = selected && A.sceneText(selected.scene);
      if (
        !selected ||
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        end < start ||
        end > text.length
      )
        return;
      inputAnchor = { sceneId: anchorOverride.sceneId, start, end, text };
    } else {
      rememberSelection();
      const selected = selectionAnchor && P.findScene(owner, selectionAnchor.sceneId);
      if (selectionAnchor && (!selected || A.sceneText(selected.scene) !== selectionAnchor.text))
        selectionAnchor = undefined;
      inputAnchor = selectionAnchor
        ? structuredClone(selectionAnchor)
        : { sceneId: ctx.getScene()?.id, start: 0, end: 0 };
    }
    if (!comment && !inputAnchor.sceneId) return;
    const projectIdentity = owner.id,
      assertOwner = () => {
        if (p() !== owner || p()?.id !== projectIdentity)
          throw Error(
            tr(
              'Das Projekt wurde während des geöffneten Kommentars gewechselt. Schließe das Fenster und versuche es erneut.',
              'The project changed while this comment was open. Close the dialog and try again.'
            )
          );
      };
    const body = ctx.openModal(
        tr(
          kind === 'annotation' ? 'Autorenanmerkung' : 'Kommentar',
          kind === 'annotation' ? 'Author annotation' : 'Comment'
        )
      ),
      form = node('form', 'modal-form');
    body.append(form);
    const content = field(form, 'Kommentartext', 'Comment text', 'textarea', comment?.text || '');
    content.required = true;
    content.maxLength = 100000;
    const category = field(form, 'Kategorie', 'Category', 'select', comment?.category || 'TODO', {
      TODO: 'TODO',
      check: tr('Prüfen', 'Check'),
      research: tr('Recherche', 'Research'),
      continuity: tr('Kontinuität', 'Continuity'),
      dialogue: tr('Dialog', 'Dialogue'),
      style: tr('Stil', 'Style'),
    });
    const status = field(form, 'Status', 'Status', 'select', comment?.status || 'open', {
      open: tr('Offen', 'Open'),
      resolved: tr('Erledigt', 'Resolved'),
    });
    body.prepend(
      node(
        'p',
        'helper',
        tr(
          'Diese Anmerkung bleibt im Projekt und erscheint in keiner normalen Buchausgabe.',
          'This annotation stays in the project and never appears in normal book output.'
        )
      )
    );
    ctx.formActions(
      form,
      () => {
        assertOwner();
        if (comment) {
          comment.text = content.value;
          comment.category = category.value;
          comment.status = status.value;
          comment.modifiedAt = new Date().toISOString();
          if (reassign) {
            const fresh = A.createComment(owner, {
              sceneId: inputAnchor.sceneId,
              start: inputAnchor.start,
              end: inputAnchor.end,
              text: content.value,
              kind: comment.kind,
            });
            comment.anchor = fresh.anchor;
            comment.sceneId = fresh.sceneId;
            owner.comments = owner.comments.filter((c) => c.id !== fresh.id);
          }
        } else {
          A.createComment(owner, {
            sceneId: inputAnchor.sceneId,
            start: inputAnchor.start,
            end: inputAnchor.end,
            text: content.value,
            kind,
            category: category.value,
            status: status.value,
          });
        }
        ctx.changed();
        done();
        comments();
        paint();
      },
      comment
        ? () => {
            assertOwner();
            owner.comments = owner.comments.filter((c) => c.id !== comment.id);
            ctx.changed();
            done();
            comments();
            paint();
          }
        : undefined
    );
  }
  function commentAt(anchor) {
    if (anchor?.sceneId) commentEdit(undefined, 'comment', false, anchor);
  }
  function comments() {
    if (!p()) return;
    let host = $('#author-comments');
    if (!host) {
      host = node('section', 'author-comments');
      host.id = 'author-comments';
      $('.inspector').append(host);
    }
    host.replaceChildren(node('h3', '', tr('Kommentare & Anmerkungen', 'Comments & annotations')));
    const all = (p().comments || []).filter((c) => c.sceneId === ctx.getScene()?.id || c.anchor.state === 'orphaned');
    const list = node('div', 'author-comment-items');
    host.append(list);
    windowRows({
      container: list,
      items: all,
      keyFor: (c) => c.id,
      estimateHeight: 145,
      maxHeight: 450,
      renderItem: (c) => {
        const card = node('article', 'comment-card');
        card.dataset.commentId = c.id;
        card.append(
          node(
            'small',
            '',
            c.anchor.state === 'orphaned'
              ? tr('Anker verloren', 'Anchor lost')
              : c.status === 'resolved'
                ? tr('Erledigt', 'Resolved')
                : tr('Offen', 'Open')
          ),
          node('p', 'user-content', c.text),
          button('Bearbeiten', 'Edit', () => commentEdit(c, c.kind))
        );
        if (c.anchor.state === 'orphaned')
          card.append(button('An Auswahl neu zuordnen', 'Reassign to selection', () => commentEdit(c, c.kind, true)));
        else
          card.append(
            button('Zur Textstelle', 'Go to passage', () => {
              const row = P.findScene(p(), c.sceneId);
              if (row) sceneOpen(row, c.anchor.start, c.anchor.end);
            })
          );
        return card;
      },
    });
    if (!all.length)
      host.append(
        node(
          'p',
          'helper',
          tr(
            'Text auswählen oder Cursor setzen und einen Kommentar hinzufügen.',
            'Select text or place the caret, then add a comment.'
          )
        )
      );
  }
  function paintComments() {
    if (!CSS.highlights) return;
    const project = p();
    if (!project) {
      CSS.highlights.delete('author-comment');
      return;
    }
    const comments = (project.comments || []).filter((c) => c.anchor.state === 'attached' && c.status !== 'resolved');
    if (!comments.length) {
      CSS.highlights.delete('author-comment');
      return;
    }
    const ranges = [],
      geometries = new Map(),
      roots = new Map(),
      editor = $('#editor'),
      manuscript = editor.closest('.manuscript-view'),
      needed = new Set(comments.map((c) => c.sceneId));
    if (manuscript?.hidden || (manuscript && getComputedStyle(manuscript).visibility === 'hidden')) return;
    if (project.writingMode === 'scenes') {
      const id = ctx.getScene()?.id;
      if (needed.has(id)) roots.set(id, editor);
    } else if (project.writingMode === 'book') {
      const scroll = $('.paper-scroll'),
        viewport = scroll?.getBoundingClientRect(),
        screen = viewport?.height || innerHeight,
        top = viewport ? viewport.top - screen : -innerHeight,
        bottom = viewport ? viewport.bottom + screen : innerHeight * 2;
      // Read only chapter placeholder boxes first. Descendant mappings and
      // comment ranges are built only for chapters close enough to be rendered.
      for (const chapter of editor.children) {
        if (!chapter.matches('.book-chapter')) continue;
        const box = chapter.getBoundingClientRect();
        if (box.bottom < top || box.top > bottom) continue;
        for (const root of chapter.querySelectorAll(':scope > section[data-scene-id]'))
          if (needed.has(root.dataset.sceneId)) roots.set(root.dataset.sceneId, root);
      }
    } else {
      const scroll = $('.paper-scroll'),
        viewport = scroll?.getBoundingClientRect(),
        screen = viewport?.height || innerHeight,
        top = viewport ? viewport.top - screen : -innerHeight,
        bottom = viewport ? viewport.bottom + screen : innerHeight * 2;
      for (const root of editor.querySelectorAll('[data-scene-id]')) {
        if (!needed.has(root.dataset.sceneId)) continue;
        const box = root.getBoundingClientRect();
        if (box.bottom >= top && box.top <= bottom) roots.set(root.dataset.sceneId, root);
      }
    }
    for (const c of comments) {
      const root = roots.get(c.sceneId);
      if (root && !geometries.has(c.sceneId)) geometries.set(c.sceneId, editorMapping(root));
      const r = root && geometries.get(c.sceneId).range(c.anchor.start, c.anchor.end);
      if (r) ranges.push(r);
    }
    CSS.highlights.set('author-comment', new Highlight(...ranges));
  }
  let paintFrame;
  function paint() {
    if (paintFrame) return;
    paintFrame = requestAnimationFrame(() => {
      paintFrame = 0;
      paintComments();
      revisionPaint();
    });
  }
  let commentScrollFrame;
  document.addEventListener(
    'scroll',
    (event) => {
      if (!event.target.contains?.($('#editor'))) return;
      if (!commentScrollFrame)
        commentScrollFrame = requestAnimationFrame(() => {
          commentScrollFrame = 0;
          paintComments();
        });
    },
    true
  );
  async function revisions() {
    const body = ctx.openModal(tr('Änderungen seit Snapshot', 'Changes since snapshot'));
    // W7-BackupRecovery: snapshots come from the snapshot store page by page (limit 200), not from the project.
    const list = node('div', 'revision-list'),
      more = button('Weitere Schnappschüsse laden', 'Load more snapshots', () => loadPage());
    let offset = 0,
      total = 0;
    async function loadPage() {
      if (!ctx.snapshotClient) {
        list.append(
          node('p', 'helper', tr('Schnappschüsse sind hier nicht verfügbar.', 'Snapshots are not available here.'))
        );
        more.remove();
        return;
      }
      const owner = p(),
        page = await ctx.snapshotClient.list({ offset, limit: 200 });
      // W7-BackupRecovery: an answer that arrives after a project switch belongs to the old project and is dropped.
      if (owner !== p()) return;
      offset += page.entries.length;
      total = page.total;
      for (const entry of page.entries) {
        const row = entry.targetType === 'scene' ? P.findScene(p(), entry.targetId) : null,
          chapter = entry.targetType === 'chapter' ? p().chapters.find((c) => c.id === entry.targetId) : null;
        if (!row && !chapter) continue;
        list.append(
          button(entry.title + ' · ' + entry.label, entry.title + ' · ' + entry.label, () => {
            revisionId = entry.id;
            revisionRecord = undefined;
            if (row) sceneOpen(row);
            else {
              ctx.closeModalDirect();
              ctx.openChapter(chapter.id);
            }
            revisionPaint();
          })
        );
      }
      if (offset >= total || !page.entries.length) more.remove();
    }
    body.append(
      list,
      more,
      button('Überarbeitungsmodus beenden', 'Exit revision mode', () => {
        revisionId = undefined;
        done();
        revisionPaint();
      })
    );
    try {
      await loadPage();
    } catch (e) {
      ctx.toast(e.message);
    }
  }
  async function revisionPaint() {
    const epoch = ++revisionEpoch;
    let panel = $('#revision-panel');
    if (!revisionId) {
      panel?.remove();
      CSS.highlights?.delete('revision-added');
      return;
    }
    // W7-BackupRecovery: the selected record is fetched once per selection and then reused by the 250 ms repaints.
    let snap = revisionRecord?.id === revisionId && revisionRecord.projectId === p().id ? revisionRecord : undefined;
    if (!snap) {
      const owner = p();
      try {
        snap = await ctx.snapshotClient.get(revisionId);
      } catch (e) {
        if (epoch === revisionEpoch) ctx.toast(e.message);
        revisionId = undefined;
        return revisionPaint();
      }
      if (epoch !== revisionEpoch || owner !== p()) return;
      revisionRecord = snap;
    }
    let comparisons = [];
    if (snap.targetType === 'scene') {
      const selected = P.findScene(p(), snap.targetId);
      if (selected) comparisons = [{ sceneId: selected.scene.id, before: snap.blocks, after: selected.scene.blocks }];
    } else {
      const chapter = p().chapters.find((c) => c.id === snap.targetId);
      if (chapter) {
        const old = new Map((snap.scenes || []).map((s) => [s.id, s]));
        for (const current of chapter.scenes) {
          comparisons.push({ sceneId: current.id, before: old.get(current.id)?.blocks || [], after: current.blocks });
          old.delete(current.id);
        }
        for (const removed of old.values())
          comparisons.push({ sceneId: removed.id, before: removed.blocks, after: [] });
      }
    }
    if (!comparisons.length) {
      revisionId = undefined;
      return revisionPaint();
    }
    if (!panel) {
      panel = node('aside', 'revision-panel');
      panel.id = 'revision-panel';
      $('.editor-column').insertBefore(panel, $('.paper-scroll'));
    }
    let diffs;
    try {
      diffs = await ctx.background.run('revision', { comparisons });
    } catch (e) {
      if (epoch === revisionEpoch) ctx.toast(e.message);
      return;
    }
    if (epoch !== revisionEpoch || !panel.isConnected) return;
    const added = diffs.reduce((n, c) => n + c.diff.addedWords, 0),
      removed = diffs.reduce((n, c) => n + c.diff.removedWords, 0),
      paragraphs = diffs.reduce((n, c) => n + c.diff.changedParagraphs, 0);
    panel.replaceChildren(
      node(
        'strong',
        '',
        tr('Überarbeitung', 'Revision') +
          ' · +' +
          added +
          ' / −' +
          removed +
          ' · ' +
          paragraphs +
          ' ' +
          tr('geänderte Absätze', 'changed paragraphs')
      ),
      button('Beenden', 'Exit', () => {
        revisionId = undefined;
        revisionPaint();
      })
    );
    const changes = node('div', 'revision-changes'),
      ranges = [];
    for (const item of diffs) {
      for (const segment of item.diff.segments.filter((s) => s.type !== 'equal'))
        changes.append(node(segment.type === 'delete' ? 'del' : 'ins', 'user-content', segment.text));
      const root = sceneRoot(item.sceneId),
        geometry = root && editorMapping(root);
      if (geometry)
        for (const segment of item.diff.segments.filter((s) => s.type === 'insert')) {
          const r = geometry.range(segment.start, segment.end);
          if (r) ranges.push(r);
        }
    }
    panel.append(changes);
    if (CSS.highlights) CSS.highlights.set('revision-added', new Highlight(...ranges));
  }
  function syncIndex({ speculative = false } = {}) {
    clearTimeout(indexTimer);
    const owner = p();
    indexTask = indexTask.catch(() => {}).then(async () => {
      if (!owner || p() !== owner) {
        if (speculative) return;
        throw new DOMException('Project changed.', 'AbortError');
      }
      if (!indexDirty && ctx.background.hasProjectIndex(owner.id)) return;
      if (speculative && ctx.memory?.current().idleBytes === 0) return;
      const current = ctx.getIndexProject?.() || owner, meta = metadataDirty;
      indexDirty = metadataDirty = false;
      try {
        return await ctx.background.syncProject(current, ctx.getWorld(), { metadata: meta, speculative });
      } catch (error) {
        indexDirty = metadataDirty = true;
        if (!speculative || error?.code !== 'E_EDITOR_MEMORY') throw error;
      }
    });
    return indexTask;
  }
  function rebuildIndex({ defer = false } = {}) {
    indexDirty = metadataDirty = true;
    if (defer) {
      // Posting an entire book clones it synchronously. A search or an edit
      // supersedes this speculative request through the same timer.
      clearTimeout(indexTimer);
      const owner = p();
      indexTimer = setTimeout(() => {
        if (p() === owner) syncIndex({ speculative: true }).catch((e) => ctx.toast(e.message));
      }, 650);
      return;
    }
    return syncIndex({ speculative: true }).catch((e) => ctx.toast(e.message));
  }
  function changed(source) {
    indexDirty = true;
    if (source !== 'editor') {
      metadataDirty = true;
      if (corkboardMode === 'freeform' && !$('#corkboard-view')?.hidden) {
        requestAnimationFrame(() => {
          if (corkboardMode === 'freeform' && !$('#corkboard-view')?.hidden) corkboard();
        });
      }
    }
    clearTimeout(indexTimer);
    indexTimer = setTimeout(() => {
      syncIndex({ speculative: true }).catch((e) => ctx.toast(e.message));
      paint();
    }, 650);
    if ($('#author-comments')) comments();
    if (revisionId) {
      clearTimeout(revisionTimer);
      revisionTimer = setTimeout(revisionPaint, 250);
    }
  }
  async function backlinks(worldId, host) {
    const projectId = p().id,
      list = node('div', 'backlink-list');
    list.append(
      node('h3', '', tr('Verwendungen', 'Usages')),
      node('p', 'helper', tr('Verwendungen werden ermittelt …', 'Finding usages …'))
    );
    host.append(list);
    try {
      await syncIndex();
      const result = await ctx.background.run('backlinks', { id: projectId, worldId });
      if (!host.isConnected || p().id !== projectId) return;
      list.replaceChildren(node('h3', '', tr('Verwendungen', 'Usages')));
      const items = node('div', 'backlink-items');
      list.append(items);
      windowRows({
        container: items,
        items: result.hits,
        estimateHeight: 56,
        maxHeight: 300,
        renderItem: (hit) => {
          const found = hit.sourceType === 'scene' ? P.findScene(p(), hit.sceneId || hit.sourceId) : null;
          const location = found
            ? found.chapter.title + ' / ' + found.scene.title
            : hit.sourceType === 'chapter'
              ? p().chapters.find((c) => c.id === hit.chapterId || c.id === hit.sourceId)?.title || ''
              : '';
          const b = button(
            (hit.bookTitle || p().title) +
              (location ? ' · ' + location : '') +
              ' · ' +
              (hit.kind === 'explicit' ? tr('Expliziter Link', 'Explicit link') : tr('Textnennung', 'Text mention')) +
              ' · ' +
              (hit.snippet || hit.sourceId),
            (hit.bookTitle || p().title) + ' · ' + hit.snippet,
            () => {
              ctx.recordNavigation();
              if (hit.sourceType === 'scene') {
                const row = P.findScene(p(), hit.sceneId || hit.sourceId);
                if (row) sceneOpen(row, hit.start, hit.end);
              } else if (hit.sourceType === 'chapter') {
                const chapter = p().chapters.find((c) => c.id === hit.chapterId || c.id === hit.sourceId);
                if (chapter) sceneOpen({ chapterId: chapter.id, sceneId: chapter.scenes[0]?.id });
              } else if (hit.sourceType === 'relationship') {
                done();
                ctx.showView('relationships');
              } else if (hit.sourceType === 'note') ctx.editNote(hit.sourceId);
              else if (hit.sourceType === 'timeline') {
                done();
                ctx.showView('timeline');
                ctx.openTimeline?.(hit.sourceId);
              } else ctx.editWorld(hit.sourceId);
            }
          );
          b.classList.add('backlink-result', 'user-content');
          b.dataset.sourceType = hit.sourceType;
          b.dataset.sourceId = hit.sourceId;
          if (hit.sceneId) b.dataset.sceneId = hit.sceneId;
          return b;
        },
      });
      if (result.ambiguous.length)
        list.append(
          node(
            'p',
            'helper',
            tr(
              'Mehrdeutige Alias-Treffer (keine automatische Zuordnung):',
              'Ambiguous alias matches (no automatic assignment):'
            ) +
              ' ' +
              result.ambiguous.length
          )
        );
    } catch (e) {
      if (host.isConnected) list.append(node('p', 'helper', e.message));
    }
  }
  function tools() {
    if (!p()) return;
    if (p().writingMode === 'scenes' && selectionAnchor?.sceneId !== ctx.getScene()?.id) selectionAnchor = undefined;
    const annotations = $('#writing-annotations');
    const revisionsSlot = $('#writing-revision');
    const row = $('#studio-editor-actions');
    if ((annotations && revisionsSlot || row) && !$('#add-comment')) {
      const b = button('Kommentar', 'Comment', () => commentEdit());
      b.id = 'add-comment';
      const todo = button('TODO', 'TODO', () => commentEdit(undefined, 'annotation'));
      todo.id = 'add-todo';
      const revision = button('Überarbeiten', 'Revision', revisions);
      revision.id = 'revision-button';
      if (annotations && revisionsSlot) {
        todo.textContent = tr('Aufgabe', 'Task');
        todo.title = 'TODO';
        annotations.append(writingAction(b, 'comment'), writingAction(todo, 'todo'));
        revisionsSlot.append(writingAction(revision, 'pen'));
      } else row.append(b, todo, revision);
    }
    comments();
    paint();
  }
  function mount() {
    for (const [view, de, en] of [
      ['corkboard', 'Corkboard', 'Corkboard'],
      ['outliner', 'Outliner', 'Outliner'],
      ['collections', 'Collections', 'Collections'],
      ['statistics', 'Statistiken', 'Statistics'],
    ]) {
      const b = button(de, en, () => ctx.showView(view), '');
      b.dataset.view = view;
      b.className = 'pro-nav';
      $('.mainnav').append(b);
      const section = node('section', 'view collection-view');
      section.id = view + '-view';
      section.hidden = true;
      const host = node('div', 'pro-content');
      host.id = view + '-content';
      section.append(host);
      $('#workspace').append(section);
    }
    document.addEventListener('keydown', (e) => {
      if (
        !e.defaultPrevented &&
        matchShortcut(e, 'editor')?.id === 'comment.add' &&
        !$('#modal').open &&
        document.querySelector('#editor').contains(document.activeElement)
      ) {
        e.preventDefault();
        commentEdit();
      }
    });
  }
  function render(view) {
    if (view !== 'corkboard' || corkboardMode !== 'freeform') freeform.dispose();
    ({ corkboard, outliner, collections, statistics })[view]?.();
  }
  mount();
  return { render, pinNote, tools, changed, backlinks, rebuildIndex, syncIndex, paint, rememberSelection, commentAt };
}
