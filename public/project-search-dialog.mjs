import { createWindowedList } from './windowed-list.mjs';

export const SEARCH_OPTIONS = [
  ['caseSensitive', 'Groß-/Kleinschreibung', 'Match case'],
  ['wholeWord', 'Ganzes Wort', 'Whole word'],
  ['ignoreAccents', 'Akzente ignorieren', 'Ignore accents'],
];

const SOURCES = [
  ['manuscript', 'Manuskript', 'Manuscript'],
  ['metadata', 'Kapitel und Szenendaten', 'Chapter and scene details'],
  ['note', 'Notizen', 'Notes'],
  ['world', 'Welt', 'World'],
  ['timeline', 'Zeitstrahl', 'Timeline'],
  ['research', 'Recherche', 'Research'],
];
const FIELDS = {
  title: ['Titel', 'Title'], synopsis: ['Zusammenfassung', 'Synopsis'], notes: ['Notizen', 'Notes'],
  content: ['Inhalt', 'Content'], description: ['Beschreibung', 'Description'], date: ['Datum', 'Date'],
  label: ['Zeitname', 'Time label'], tags: ['Schlagwörter', 'Tags'], pov: ['Perspektive', 'Point of view'],
  place: ['Ort', 'Location'], storyline: ['Handlungsstrang', 'Storyline'], aliases: ['Alias', 'Alias'],
  appearance: ['Aussehen', 'Appearance'], summary: ['Kurzbeschreibung', 'Summary'], details: ['Details', 'Details'],
  age: ['Alter', 'Age'], role: ['Rolle', 'Role'], traits: ['Eigenschaften', 'Traits'],
  source: ['Quelle', 'Source'], start: ['Beginn', 'Start'], end: ['Ende', 'End'],
};

export function searchLocationKey(hit, sourceRevision) {
  return JSON.stringify([hit.bookId, hit.sourceType, hit.sourceId, hit.field, hit.fieldIndex, hit.start, hit.end, sourceRevision]);
}

/** Query controls and paged, in-memory results for exactly one open project. */
export function createProjectSearch({ capture, openModal, closeModal, refreshSeries, sync, page, searchSeries, openHit, t }) {
  let memory, active, generation = 0;
  const sameProject = (left, right) => left?.project === right?.project && left?.sessionId === right?.sessionId;
  const sameSnapshot = (left, right, scope) => sameProject(left, right) &&
    left?.revision === right?.revision && left?.bible === right?.bible &&
    (scope !== 'chapter' || left.chapterId === right.chapterId) &&
    (scope !== 'scene' || left.sceneId === right.sceneId && left.chapterId === right.chapterId);

  function invalidate() {
    if (active?.committing()) active.cancel();
    else {
      active?.close();
      active = undefined;
    }
    memory = undefined;
  }

  function show() {
    const context = capture();
    if (!context.project) return;
    if (active?.open()) {
      active.focus();
      return;
    }
    active?.dispose();
    if (!sameProject(memory?.context, context)) memory = undefined;
    const previous = memory;
    const state = {
      context,
      query: previous?.query ?? '',
      scope: previous?.scope ?? 'book',
      source: previous?.source ?? 'all',
      sort: previous?.sort ?? 'document',
      options: { ...previous?.options },
      selectedKey: previous?.selectedKey,
      groups: new Map(),
    };
    const body = openModal(t('In deinem Roman suchen', 'Search your novel'));
    const dialog = body.closest('dialog'), doc = body.ownerDocument;
    const root = doc.createElement('section');
    root.className = 'project-search';
    body.append(root);
    const make = (tag, className, text) => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };
    const input = make('input', 'search-input');
    input.type = 'search';
    input.value = state.query;
    input.placeholder = t('Kapitel, Notizen, Figuren, Orte …', 'Chapters, notes, characters, places …');
    input.setAttribute('aria-label', t('Suchbegriff', 'Search term'));
    const filters = make('div', 'project-search-filters');
    const select = (label, choices, value, onChange) => {
      const wrapper = make('label', '', label), control = make('select');
      for (const [key, de, en] of choices) {
        const option = make('option', '', t(de, en));
        option.value = key;
        control.append(option);
      }
      control.value = value;
      control.addEventListener('change', () => onChange(control.value));
      wrapper.append(control);
      filters.append(wrapper);
      return control;
    };
    const scopes = [['book', 'Dieses Buch', 'This book']];
    if (context.chapterId) scopes.push(['chapter', 'Aktuelles Kapitel', 'Current chapter']);
    if (context.sceneId) scopes.push(['scene', 'Aktuelle Szene', 'Current scene']);
    if (context.bible && searchSeries) scopes.push(['series', 'Alle Serienbücher', 'All series books']);
    if (!scopes.some(([key]) => key === state.scope)) state.scope = 'book';
    select(t('Suchbereich', 'Scope'), scopes, state.scope, (value) => {
      state.scope = value;
      schedule();
    });
    select(t('Quellen', 'Sources'), [['all', 'Alle Inhalte', 'All content'], ...SOURCES], state.source, (value) => {
      state.source = value;
      schedule();
    });
    select(t('Sortierung', 'Sort by'), [
      ['document', 'Manuskriptreihenfolge', 'Manuscript order'],
      ['relevance', 'Beste Übereinstimmung', 'Best match'],
    ], state.sort, (value) => {
      state.sort = value;
      schedule();
    });
    const options = make('div', 'search-options');
    for (const [name, de, en] of SEARCH_OPTIONS) {
      const label = make('label'), checkbox = make('input');
      checkbox.type = 'checkbox';
      checkbox.checked = state.options[name] === true;
      checkbox.addEventListener('change', () => {
        state.options[name] = checkbox.checked;
        schedule();
      });
      label.append(checkbox, doc.createTextNode(t(de, en)));
      options.append(label);
    }
    const status = make('p', 'helper project-search-status');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const results = make('div', 'search-results');
    results.setAttribute('role', 'listbox');
    results.setAttribute('aria-label', t('Fundstellen', 'Search results'));
    results.tabIndex = 0;
    root.append(input, filters, options, status, results);

    let task, timer, disposed = false, opening = false, committing = false, rows = [], statusOverride, rememberedSelection;
    const isOpen = () => !disposed && dialog.open && root.isConnected;
    const fresh = (run) => isOpen() && task === run && !run.controller.signal.aborted &&
      sameSnapshot(run.context, capture(), state.scope);
    const cancel = () => {
      clearTimeout(timer);
      task?.controller.abort();
      task = undefined;
    };
    const list = createWindowedList({
      container: results,
      keyFor: (row) => row.key,
      maxHeight: 'min(42vh, 440px)',
      threshold: 30,
      estimateHeight: 68,
      renderItem(row, index) {
        if (row.kind === 'book') {
          const heading = make('div', 'project-search-book user-content', row.title);
          heading.setAttribute('role', 'presentation');
          return heading;
        }
        const item = make('div', 'search-result user-content');
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(row.key === state.selectedKey));
        item.id = 'project-search-row-' + index;
        item.dataset.searchKey = row.key;
        if (row.kind === 'hit') {
          const { hit } = row;
          const locations = [hit.chapterTitle, hit.sceneTitle, hit.title].filter((value, index, values) =>
            value && values.indexOf(value) === index);
          const source = SOURCES.find(([key]) => key === (hit.sceneStartOffset !== undefined ? 'manuscript' :
            ['chapter', 'scene'].includes(hit.sourceType) ? 'metadata' : hit.sourceType));
          const field = FIELDS[hit.field];
          const label = [source && t(source[1], source[2]), field && t(...field)].filter(Boolean).join(' · ');
          const contextLine = make('small', '', label ? label + ' · ' + hit.snippet : hit.snippet);
          item.append(make('strong', '', locations.join(' / ') || (source && t(source[1], source[2]))), contextLine);
        } else {
          item.textContent = row.title;
        }
        item.addEventListener('click', () => {
          results.focus({ preventScroll: true });
          selectRow(row, false);
          void activate(row);
        });
        return item;
      },
      onRangeChange: () => syncSelection(),
    });

    function syncSelection() {
      let activeId;
      for (const item of results.querySelectorAll('[data-search-key]')) {
        const selected = item.dataset.searchKey === state.selectedKey;
        item.setAttribute('aria-selected', String(selected));
        if (selected) activeId = item.id;
      }
      for (const control of [results, input]) {
        if (activeId) control.setAttribute('aria-activedescendant', activeId);
        else control.removeAttribute('aria-activedescendant');
      }
    }
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'none');
    results.id = 'project-search-results';
    input.setAttribute('aria-controls', results.id);
    input.setAttribute('aria-expanded', 'false');

    function render() {
      rows = [];
      let total = 0, incomplete = false, pending = false, booksFinished = 0;
      for (const group of state.groups.values()) {
        if (state.scope === 'series') {
          const progress = group.failed ? t('nicht lesbar', 'unavailable') :
            group.loading ? t('Suche läuft …', 'Searching …') :
            !group.result?.complete ? String(group.result?.total ?? 0) + '+' : String(group.result.total);
          rows.push({ kind: 'book', key: 'book:' + group.id, title: group.title + ' · ' + progress });
        }
        const result = group.result;
        total += result?.total ?? 0;
        incomplete ||= result?.complete === false;
        pending ||= !!group.loading;
        if (!group.loading && (group.failed || group.result)) booksFinished++;
        for (const hit of result?.hits ?? []) rows.push({ kind: 'hit', key: 'hit:' + hit.key, hit });
        if (group.cursors.length > 1) rows.push({ kind: 'previous', key: 'prev:' + group.id, group, title: t('Vorherige Seite', 'Previous page') });
        if (result?.nextCursor) rows.push({ kind: 'next', key: 'next:' + group.id, group, title: t('Weitere Treffer', 'More results') });
      }
      results.dataset.booksRegistered = String(state.groups.size);
      results.dataset.booksFinished = String(booksFinished);
      const choices = rows.filter((row) => row.kind !== 'book');
      const remembered = rememberedSelection && choices.find((row) => row.key === rememberedSelection.key);
      if (remembered) state.selectedKey = remembered.key;
      if (!choices.some((row) => row.key === state.selectedKey)) state.selectedKey = choices[0]?.key;
      input.setAttribute('aria-expanded', String(choices.length > 0));
      list.update(rows);
      if (remembered) {
        const {scrollTop} = rememberedSelection;
        rememberedSelection = undefined;
        requestAnimationFrame(() => {
          if (!isOpen() || state.selectedKey !== remembered.key) return;
          results.scrollTop = scrollTop;
          list.refresh();
        });
      }
      if (committing) status.textContent = t('Serienbuch wird geöffnet …', 'Opening series book …');
      else if (!task && !state.query.trim()) status.textContent = t('Suche nach einem Namen, einer Idee oder einer Textstelle.', 'Find a name, an idea, or a passage.');
      else if (statusOverride) status.textContent = statusOverride;
      else if (!total && (pending || timer)) status.textContent = t('Suche läuft …', 'Searching …');
      else if (!total) status.textContent = t('Keine Treffer.', 'No results.');
      else {
        const count = total + (incomplete || pending ? '+' : '');
        status.textContent = count === '1' ? t('1 Treffer', '1 result') : count + ' ' + t('Treffer', 'results');
      }
      if (state.scope === 'series' && state.groups.size > 1 && !committing && !statusOverride)
        status.textContent += ' · ' + t('Bände', 'Books') + ' ' + booksFinished + '/' + state.groups.size;
    }
    function selectRow(row, scroll = true) {
      rememberedSelection = undefined;
      state.selectedKey = row.key;
      if (scroll) list.scrollTo(row.key, { align: 'center' });
      syncSelection();
    }
    function groupFor(owner) {
      const group = state.groups.get(owner.id) ?? { ...owner, cursors: [null] };
      state.groups.set(owner.id, group);
      return group;
    }
    async function load(run, group, cursors, position = false) {
      if (!fresh(run) || group.loading) return;
      const cursor = cursors.at(-1);
      group.loading = true;
      render();
      try {
        const result = await group.read(cursor, run.controller.signal);
        if (!fresh(run)) return;
        group.result = result;
        group.cursors = cursors;
        if (position && result.hits.length) state.selectedKey = 'hit:' + result.hits[0].key;
      } finally {
        group.loading = false;
        if (fresh(run)) {
          render();
          if (position && state.selectedKey) list.scrollTo(state.selectedKey, { align: 'start' });
        }
      }
    }
    async function update(reuse = false, retrySeries = true) {
      clearTimeout(timer);
      timer = undefined;
      let current = capture();
      if (!sameProject(current, context) || !isOpen()) return;
      const query = state.query.trim();
      let old = reuse && previous && sameSnapshot(previous.context, current, state.scope);
      if (!query) {
        render();
        return;
      }
      state.context = current;
      statusOverride = undefined;
      rememberedSelection = old && {key: previous.selectedKey, scrollTop: previous.scrollTop};
      const run = task = { context: current, controller: new AbortController(), generation: old && previous.generation !== undefined ? previous.generation : ++generation };
      const { signal } = run.controller;
      let seriesReady = true;
      if (state.scope === 'series' && refreshSeries) {
        try {
          const updated = await refreshSeries(current, () => fresh(run));
          if (!isOpen() || task !== run || signal.aborted) return;
          if (updated.bible !== current.bible) {
            old = false;
            rememberedSelection = undefined;
            run.generation = ++generation;
          }
          state.context = run.context = current = updated;
          if (!fresh(run)) return;
        } catch {
          if (!fresh(run)) return;
          seriesReady = false;
        }
      }
      state.generation = run.generation;
      const request = {
        sessionId: current.sessionId, channel: 'project-search', generation: run.generation, query,
        scope: state.scope === 'series' ? 'book' : state.scope, chapterId: current.chapterId, sceneId: current.sceneId,
        sources: state.source === 'all' ? SOURCES.map(([key]) => key) : [state.source],
        options: { ...state.options }, sort: state.sort,
      };
      const book = groupFor({ id: current.project.id, title: current.project.title });
      const cursors = new Map([[0, null]]);
      async function activePage(pageNumber, signal) {
        let available = pageNumber;
        while (!cursors.has(available)) available--;
        let result;
        for (; available <= pageNumber; available++) {
          if (!fresh(run)) throw new DOMException('Search cancelled', 'AbortError');
          result = await page({ ...request, id: book.id, cursor: cursors.get(available) }, {signal});
          if (result.nextCursor == null) break;
          cursors.set(available + 1, result.nextCursor);
        }
        return {
          ...result,
          nextCursor: result.nextCursor == null ? null : String(pageNumber + 1),
          hits: result.hits.map(hit => ({...hit, key: searchLocationKey(hit, current.revision)})),
        };
      }
      book.read = async (cursor, signal) => {
        const pageNumber = cursor == null ? 0 : Number(cursor);
        await sync(current);
        try {
          return await activePage(pageNumber, signal);
        } catch (error) {
          if (!fresh(run) || !/E_SEARCH_CURSOR|index is not ready/.test(error.message)) throw error;
          cursors.clear();
          cursors.set(0, null);
          await sync(current);
          return activePage(pageNumber, signal);
        }
      };
      try {
        if (!fresh(run)) return;
        const rememberedCursors = old && previous.pages.get(book.id) || [null];
        try {
          await load(run, book, rememberedCursors);
        } catch (error) {
          if (!fresh(run) || rememberedCursors.length === 1) throw error;
          await load(run, book, [null]);
        }
        if (!fresh(run)) return;
        if (state.scope === 'series' && !seriesReady) {
          statusOverride = t(
            'Die Serienbibel konnte nicht aktualisiert werden. Gezeigt werden Treffer aus diesem Buch.',
            'The series bible could not be refreshed. Results are from this book.'
          );
          render();
        } else if (state.scope === 'series') {
          await searchSeries(current, request, {
            signal,
            isCurrent: () => fresh(run),
            register(owner) {
              if (!fresh(run)) return;
              const group = groupFor(owner);
              group.loading = true;
              render();
            },
            async load(owner) {
              if (!fresh(run)) return;
              const group = groupFor(owner);
              group.read = owner.read;
              group.loading = false;
              const history = old && previous.pages.get(owner.id);
              await load(run, group, history || [null]);
            },
            fail(owner) {
              if (!fresh(run)) return;
              const group = groupFor(owner);
              group.loading = false;
              group.failed = true;
              render();
            },
          });
        }
      } catch (error) {
        if (!fresh(run)) return;
        if (error?.code === 'E_SERIES_SEARCH_REVISION') {
          if (retrySeries) {
            cancel();
            state.groups.clear();
            render();
            void update(false, false);
            return;
          }
          state.groups.clear();
          statusOverride = t(
            'Die Serienbibel wurde während der Suche geändert. Starte die Suche erneut.',
            'The series bible changed during the search. Start the search again.'
          );
        } else {
          statusOverride = t('Die Suche konnte nicht abgeschlossen werden. Bitte versuche es erneut.', 'The search could not finish. Please try again.');
        }
        render();
      }
    }
    function schedule(delay = 160) {
      cancel();
      statusOverride = undefined;
      rememberedSelection = undefined;
      state.groups.clear();
      state.selectedKey = undefined;
      results.scrollTop = 0;
      if (state.query.trim()) timer = setTimeout(() => void update(), delay);
      render();
    }
    function stale() {
      schedule(0);
      statusOverride = t('Die Fundstelle hat sich geändert. Die Suche wird aktualisiert.', 'The match changed. Refreshing the results.');
      render();
    }
    async function activate(row) {
      const run = task;
      if (opening || !run || row.kind === 'book') return;
      if (!fresh(run)) {
        if (isOpen()) stale();
        return;
      }
      if (row.kind !== 'hit') {
        const { group } = row;
        try {
          await load(run, group, row.kind === 'previous' ? group.cursors.slice(0, -1) : [...group.cursors, group.result.nextCursor], true);
        } catch {
          if (fresh(run)) stale();
        }
        return;
      }
      opening = true;
      try {
        const result = await openHit(row.hit, {
          context: run.context,
          isCurrent: () => fresh(run),
          beginSwitch: () => {
            if (!fresh(run)) return false;
            setCommitting(true);
            return true;
          },
          endSwitch: () => setCommitting(false),
          close: () => {
            if (!isOpen()) return;
            dispose();
            dialog.close();
          },
        });
        if (isOpen() && result === 'stale') stale();
        else if (isOpen() && result === 'blocked') {
          statusOverride = t('Das aktuelle Buch konnte nicht gespeichert werden.', 'The current book could not be saved.');
          render();
        }
      } catch {
        if (isOpen()) {
          statusOverride = t('Die Fundstelle konnte nicht geöffnet werden.', 'The match could not be opened.');
          render();
        }
      } finally {
        opening = false;
      }
    }
    function setCommitting(value) {
      if (disposed) return;
      committing = value;
      if (value) dialog.dataset.searchSwitch = 'true';
      else delete dialog.dataset.searchSwitch;
      for (const control of dialog.querySelectorAll('input, select, button')) control.disabled = value;
      results.setAttribute('aria-disabled', String(value));
      render();
    }
    function keydown(event) {
      if (committing) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        dispose();
        closeModal();
        return;
      }
      if (event.target !== input && !results.contains(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;
      const choices = rows.filter((row) => row.kind !== 'book');
      const current = choices.findIndex((row) => row.key === state.selectedKey);
      if (event.key === 'Enter' && current >= 0) {
        event.preventDefault();
        void activate(choices[current]);
      }
      if (choices.length && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const delta = event.key === 'ArrowUp' ? -1 : 1;
        selectRow(choices[Math.max(0, Math.min(choices.length - 1, current + delta))]);
      }
    }
    function dispose() {
      if (disposed) return;
      if (committing) setCommitting(false);
      disposed = true;
      if (sameProject(state.context, capture())) {
        const {context, query, scope, source, sort, options, selectedKey, generation} = state;
        const pages = new Map([...state.groups].map(([id, group]) => [id, [...group.cursors]]));
        memory = {context, query, scope, source, sort, options, selectedKey, generation, pages, scrollTop:results.scrollTop};
      }
      cancel();
      list.dispose();
      dialog.removeEventListener('close', onClose);
      dialog.removeEventListener('cancel', onCancel, true);
    }
    function onClose() {
      if (!dialog.open || !root.isConnected) dispose();
    }
    function onCancel(event) {
      if (committing) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else dispose();
    }
    dialog.addEventListener('close', onClose);
    dialog.addEventListener('cancel', onCancel, true);
    root.addEventListener('keydown', keydown);
    input.addEventListener('input', (event) => {
      state.query = input.value;
      if (!event.isComposing) schedule();
    });
    input.addEventListener('compositionend', () => {
      state.query = input.value;
      schedule();
    });
    active = { open: isOpen, focus: () => input.focus(), dispose, cancel, committing: () => committing, close: () => {
      if (!isOpen()) return dispose();
      dispose();
      dialog.close();
    } };
    render();
    void update(true);
    input.focus({ preventScroll: true });
  }
  return { show, invalidate };
}

