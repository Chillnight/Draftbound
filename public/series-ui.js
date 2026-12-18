import { registerTranslation, uiLanguage } from './i18n.mjs';
import { createWindowedList } from './windowed-list.mjs';
import { searchLocationKey } from './project-search-dialog.mjs';
import { runProjectConversion, projectConversionFailure } from './project-conversion-ui.mjs';
const $ = (s) => document.querySelector(s),
  n = (tag, text) => {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    return e;
  },
  tr = (de, en) => {
    registerTranslation(de, en);
    return uiLanguage() === 'en' ? en : de;
  };
export function createSeriesUI(ctx) {
  const desktop = window.writingDesktop;
  let books = [],
    loadedId,
    renderEpoch = 0;
  let searchReadTail = Promise.resolve();
  const button = (de, en, fn) => {
    const b = n('button', tr(de, en));
    if (de === en) b.classList.add('user-content');
    b.type = 'button';
    b.classList.add('quiet-button');
    b.onclick = async () => {
      try {
        await fn();
      } catch (e) {
        ctx.toast(e.message);
      }
    };
    return b;
  };
  const nav = button('Serie', 'Series', () => ctx.showView('series'));
  nav.dataset.view = 'series';
  $('.mainnav').append(nav);
  const section = n('section');
  section.className = 'view collection-view';
  section.hidden = true;
  section.id = 'series-view';
  const host = n('div');
  host.id = 'series-content';
  section.append(host);
  $('#workspace').append(section);
  const isCurrent = (owner, bible) => ctx.getProject() === owner && ctx.getBible() === bible;
  async function loadBooks(force = false) {
    const bible = ctx.getBible(),
      owner = ctx.getProject();
    if (!bible || !desktop) return [];
    if (force || loadedId !== bible.id) {
      const result = await desktop.seriesBooks(bible.id);
      if (!isCurrent(owner, bible)) return [];
      books = result;
      loadedId = bible.id;
    }
    return books;
  }
  async function* otherBooks(owner = ctx.getProject(), bible = ctx.getBible()) {
    for (const { book } of await loadBooks()) {
      if (book.projectId === owner.id) continue;
      if (!isCurrent(owner, bible)) return;
      const result = await desktop.seriesBook(bible.id, book.directory);
      if (!isCurrent(owner, bible)) return;
      yield result;
    }
  }
  async function link(id) {
    if (!(await ctx.save())) return;
    await desktop.linkSeries({ id });
    loadedId = undefined;
    await ctx.initialize();
    await render();
  }
  async function render() {
    const epoch = ++renderEpoch;
    host.replaceChildren(n('h1', tr('Serienbibel', 'Series Bible')));
    if (!desktop) {
      host.append(n('p', tr('Serien werden in der Windows-App verwaltet.', 'Series are managed in the Windows app.')));
      return;
    }
    const owner = ctx.getProject(),
      bible = ctx.getBible();
    if (!bible) {
      host.append(
        n(
          'p',
          tr(
            'Verbinde dieses Buch mit einer gemeinsamen Welt. Manuskripte bleiben eigene Projekte.',
            'Connect this book to a shared world. Manuscripts remain separate projects.'
          )
        )
      );
      host.append(
        button('Neue Serie erstellen', 'Create series', async () => {
          const body = ctx.openModal(tr('Neue Serie', 'New series')),
            form = n('form');
          form.className = 'modal-form';
          body.append(form);
          const title = ctx.field(form, tr('Serientitel', 'Series title'), 'input', '');
          title.required = true;
          title.maxLength = 500;
          ctx.formActions(form, async () => {
            const series = await desktop.createSeries(title.value);
            ctx.close();
            await link(series.id);
          });
        })
      );
      const availableSeries = await desktop.listSeries();
      if (epoch !== renderEpoch || !isCurrent(owner, bible)) return;
      for (const item of availableSeries)
        if (!item.loadError) host.append(button(item.title, item.title, () => link(item.id)));
      return;
    }
    const h = n('h2', bible.title);
    h.className = 'user-content';
    host.append(
      h,
      n(
        'p',
        tr(
          'Gemeinsame Figuren, Orte und Beziehungen werden einmal gespeichert. Im Welteintrag kannst du gemeinsame Daten oder eine Abweichung für dieses Buch bearbeiten.',
          'Shared characters, places and relationships are stored once. World entries let you edit shared data or an override for this book.'
        )
      )
    );
    const current = ctx.getProject();
    const all = await loadBooks(true);
    if (epoch !== renderEpoch || !isCurrent(current, bible)) return;
    const list = n('div');
    list.className = 'series-books';
    for (const { book } of all)
      list.append(
        button(book.title, book.title, async () => {
          if (book.projectId === current.id) return;
          await openBook(book.directory);
        })
      );
    host.append(
      list,
      button('Weiteres Buch anlegen', 'Add another book', async () => {
        const body = ctx.openModal(tr('Neues Serienbuch', 'New series book')),
          form = n('form');
        form.className = 'modal-form';
        body.append(form);
        const title = ctx.field(form, tr('Buchtitel', 'Book title'), 'input', '');
        title.required = true;
        title.maxLength = 500;
        ctx.formActions(form, async () => {
          if (!(await ctx.save())) return;
          await desktop.createProject({ title: title.value, template: 'novel', language: current.language });
          await desktop.linkSeries({ id: bible.id });
          ctx.close();
          loadedId = undefined;
          await ctx.initialize();
          ctx.showView('series');
        });
      })
    );
  }
  async function openBook(directory, hit) {
    if (!(await ctx.save())) return;
    const opened = await desktop.openProject(directory);
    if (opened?.status && opened.status !== 'opened') {
      ctx.toast(opened.message || tr('Öffne das Buch über die Projektbibliothek.', 'Open the book through the project library.'));
      return;
    }
    ctx.close();
    await ctx.initialize();
    if (hit?.sourceType === 'scene' && hit.sceneStartOffset !== undefined) ctx.openManuscriptSearchHit(hit);
    else if (hit?.sourceType === 'scene') ctx.openScene(hit.chapterId, hit.sceneId);
    else if (hit?.sourceType === 'note') ctx.editNote(hit.sourceId);
    else if (hit?.sourceType === 'timeline') ctx.openTimeline(hit.sourceId);
    else if (hit?.sourceType === 'chapter') {
      const chapter = ctx.getProject().chapters.find((c) => c.id === hit.chapterId || c.id === hit.sourceId);
      if (chapter) ctx.openScene(chapter.id, chapter.scenes[0]?.id);
    } else if (hit?.sourceType === 'world') ctx.editWorld(hit.sourceId);
    else if (hit?.sourceType === 'relationship') ctx.showView('relationships');
    else if (hit?.sourceType === 'research') ctx.showView('research');
  }
  async function indexBook(project, bible) {
    const world = [...project.world, ...bible.world.map((w) => ({ ...w, ...project.series?.overrides?.[w.id] }))];
    await ctx.background.syncProject(
      { ...project, relationships: [...project.relationships, ...bible.relationships] },
      world,
      { metadata: true }
    );
  }
  async function backlinks(worldId, host) {
    const owner = ctx.getProject(),
      bible = ctx.getBible();
    if (!bible) return;
    const dialog = host.closest('dialog'),
      marker = n('span');
    marker.hidden = true;
    host.append(marker);
    const valid = () =>
      host.isConnected && marker.parentNode === host && (!dialog || dialog.open) && isCurrent(owner, bible);
    const hits = [],
      ambiguous = [];
    try {
      for await (const { book, project } of otherBooks(owner, bible)) {
        if (!valid()) return;
        await indexBook(project, bible);
        if (!valid()) return;
        const result = await ctx.background.run('backlinks', { id: project.id, worldId });
        if (!valid()) return;
        for (const hit of result.hits) hits.push({ ...hit, bookTitle: book.title, directory: book.directory });
        if (result.ambiguous.length)
          ambiguous.push(
            book.title +
              ' · ' +
              tr('Mehrdeutige Alias-Treffer', 'Ambiguous alias matches') +
              ': ' +
              result.ambiguous.length
          );
      }
      if (!valid()) return;
      const box = n('div');
      box.className = 'backlink-list';
      box.append(n('h3', tr('Verwendungen in anderen Serienbüchern', 'Usages in other series books')));
      const list = n('div');
      box.append(list);
      host.append(box);
      createWindowedList({
        container: list,
        items: hits,
        estimateHeight: 58,
        maxHeight: 300,
        renderItem: (hit) =>
          button(hit.bookTitle + ' · ' + hit.snippet, hit.bookTitle + ' · ' + hit.snippet, () =>
            openBook(hit.directory, hit)
          ),
      });
      for (const value of ambiguous) box.append(n('p', value));
    } catch (error) {
      if (valid()) throw error;
    } finally {
      marker.remove();
    }
  }
  async function scanSearchBooks(owner, request, progress) {
    const bible = owner.bible;
    const isValid = () => !progress.signal.aborted && progress.isCurrent() && isCurrent(owner.project, bible);
    if (!bible || !isValid()) return;
    const external = bible.books.filter(book => book.projectId !== owner.project.id);
    const checkBibleRevision = version => {
      if (version !== bible.version)
        throw Object.assign(new Error('The series bible changed during search.'), {code:'E_SERIES_SEARCH_REVISION'});
    };
    for (const book of external) progress.register({id:book.projectId, title:book.title});
    for (const book of external) {
      if (!isValid()) return;
      const summary = {id:book.projectId, title:book.title};
      const check = (signal) => {
        if (signal.aborted || !isValid()) throw new DOMException('Search cancelled', 'AbortError');
      };
      let revision, lastIndexedRevision, lastWorkerRevision;
      const cursors = new Map([[0, null]]);
      const readPage = async (cursor, signal) => {
        check(signal);
        let snapshot;
        try {
          snapshot = await desktop.seriesBook(bible.id, book.directory, true);
        } catch (error) {
          check(signal);
          // The book may have left the catalog while its read was pending.
          const latest = await desktop.getSeries(bible.id).catch(() => null);
          check(signal);
          if (latest) checkBibleRevision(latest.version);
          throw error;
        }
        check(signal);
        checkBibleRevision(snapshot.seriesVersion);
        if (snapshot.project.id !== book.projectId || snapshot.book.id !== book.id ||
            !snapshot.revision || (revision && revision !== snapshot.revision)) throw Error('E_SERIES_SEARCH_STALE');
        revision = snapshot.revision;
        const pageNumber = cursor == null ? 0 : Number(cursor);
        if (!Number.isSafeInteger(pageNumber) || pageNumber < 0) throw Error('Invalid series search cursor');
        if (lastIndexedRevision !== revision || !ctx.background.hasProjectIndex(book.projectId)) {
          await indexBook(snapshot.project, bible);
          check(signal);
          lastIndexedRevision = revision;
          lastWorkerRevision = undefined;
          cursors.clear();
          cursors.set(0, null);
        }
        let available = pageNumber;
        while (!cursors.has(available)) available--;
        let result;
        for (; available <= pageNumber; available++) {
          check(signal);
          result = await ctx.background.run('search-page', {
            ...request, id: book.projectId, cursor: cursors.get(available),
          }, {signal});
          check(signal);
          if (lastWorkerRevision !== undefined && result.revision !== lastWorkerRevision)
            throw Error('E_SERIES_SEARCH_STALE');
          lastWorkerRevision = result.revision;
          if (result.nextCursor == null) break;
          cursors.set(available + 1, result.nextCursor);
        }
        return {
          ...result, nextCursor: result.nextCursor == null ? null : String(pageNumber + 1),
          hits: result.hits.map(hit => ({
            ...hit, key:searchLocationKey(hit, revision), directory: book.directory, bookTitle: book.title,
            seriesSelection: {id:bible.id, ownerId:owner.project.id, bookId:book.projectId,
              directory:book.directory, seriesVersion:bible.version, revision},
          })),
        };
      };
      const read = (cursor, signal) => {
        const next = searchReadTail.then(() => readPage(cursor, signal));
        searchReadTail = next.catch(() => {});
        return next;
      };
      try {
        await progress.load({...summary, read});
      } catch (error) {
        if (error?.code === 'E_SERIES_SEARCH_REVISION') throw error;
        if (isValid()) progress.fail(summary);
      }
      if (!isValid()) return;
      // Give input and close events a task boundary before starting another book.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }

  async function openSearchHit(hit, navigation) {
    if (!navigation.isCurrent()) return 'stale';
    if (!(await ctx.save())) return 'blocked';
    if (!navigation.beginSwitch()) return 'stale';
    let switched = false, needsReload = false, convertedCopy = false;
    try {
      let opened = await desktop.openSeriesSearchBook(hit.seriesSelection);
      if (opened?.status === 'conversion-required') {
        const conversion = await runProjectConversion({
          inspection: opened.inspection,
          start: planToken => desktop.conversion.startSeriesSearchOpen({ guard: hit.seriesSelection, planToken }),
          wait: jobId => desktop.conversion.wait(jobId),
          cancel: jobId => desktop.conversion.cancel(jobId),
          onProgress: callback => desktop.conversion.onProgress(callback),
          openModal: ctx.openModal,
          closeModal: ctx.closeModal,
          setModalCancel: ctx.setModalCancel,
          clearModalDirty: ctx.clearModalDirty,
          uiLanguage,
        });
        if (conversion?.state === 'cancelled') return 'cancelled';
        if (conversion?.state !== 'completed') {
          ctx.toast(projectConversionFailure(conversion?.errorCode, uiLanguage()));
          return 'cancelled';
        }
        convertedCopy = conversion.copied === true;
        opened = conversion.opened;
      }
      if (opened?.status === 'incompatible') {
        ctx.toast(projectConversionFailure('E_STORAGE_UNSUPPORTED_VERSION', uiLanguage()));
        return 'stale';
      }
      if (opened?.status === 'recovery-required') {
        ctx.toast(projectConversionFailure(opened.inspection?.code, uiLanguage(), opened.inspection?.reason));
        return 'stale';
      }
      if (opened?.stale || opened?.status === 'stale') return 'stale';
      if (opened?.status && opened.status !== 'opened') return 'stale';
      switched = true;
      if (!(await ctx.initialize().catch(() => false))) {
        // Main already changed the book. Do not expose the outgoing editor after a failed bind.
        needsReload = true;
        ctx.reloadAfterSearchSwitch();
        return;
      }
      navigation.close();
      if (opened.warning) ctx.toast(tr(
        'Das Buch ist geöffnet. Die automatische Sicherung oder die App-Einstellungen konnten nicht gespeichert werden.',
        'The book opened. Its automatic backup or the app preferences could not be saved.'
      ));
      const currentHit = convertedCopy ? { ...hit, bookId: ctx.getProject()?.id } : hit;
      if ((!convertedCopy && ctx.getProject()?.id !== hit.bookId) ||
          (!convertedCopy && ctx.getBible()?.version !== hit.seriesSelection.seriesVersion) || !ctx.matchesSearchHit(currentHit)) {
        ctx.toast(tr('Die Fundstelle hat sich geändert. Bitte suche erneut.', 'The match changed. Please search again.'));
        return 'stale';
      }
      return ctx.revealSearchHit(currentHit);
    } finally {
      if (switched && !needsReload) navigation.close();
      if (!switched) navigation.endSwitch();
    }
  }

  async function searchHits(query) {
    const owner = ctx.getProject(),
      bible = ctx.getBible(),
      hits = [];
    if (!bible) return hits;
    for await (const { book, project } of otherBooks(owner, bible)) {
      await indexBook(project, bible);
      if (!isCurrent(owner, bible)) return [];
      const found = await ctx.background.run('search', { id: project.id, query });
      if (!isCurrent(owner, bible)) return [];
      for (const hit of found) hits.push({ ...hit, bookTitle: book.title, directory: book.directory });
    }
    return isCurrent(owner, bible) ? hits : [];
  }

  return {
    render,
    backlinks,
    searchHits,
    scanSearchBooks,
    openSearchHit,
    openHit: (hit) => openBook(hit.directory, hit),
    invalidate: () => {
      renderEpoch++;
      loadedId = undefined;
      books = [];
    },
  };
}
