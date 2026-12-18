// W7-BackupRecovery (N-R1): series panel of the start-up dialog. The recovery card of recovery-dialog.mjs calls render(item, series)
// for every open series draft of a recovery. Per draft the panel shows the preview in sections and offers exactly three decisions:
// "Als neue Serienwelt wiederherstellen" (the safe default: a new world), "In bestehende Serienwelt übernehmen" (choose a target,
// check its version, confirm with replace-series) and the cancellation of a running decision. Each decision carries a requestId that
// is kept while the same decision is repeated. The panel knows no paths; a safety copy is shown with its place only.
const PAGE_SIZE = 50;
const RESULT_POLLS = 2400;

const newRequestId = () =>
  `req-${globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`}`;

export function createSeriesPanel({
  api,
  confirm,
  toast = () => {},
  tr,
  n,
  messageFor = () => '',
  listWorlds = async () => [],
  getBookProjectId = () => null,
  onLinkOffer = () => {},
  makeRequestId = newRequestId,
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  pollMs = 250,
}) {
  const states = new Map(); // recoveryId + seriesId -> view state; kept while the dialog shows the same recovery

  function stateOf(item, series) {
    const key = `${item.recoveryId}\n${series.seriesId}`;
    if (!states.has(key)) {
      states.set(key, {
        preview: null,
        entries: [],
        total: 0,
        offset: 0,
        busy: false,
        status: 'idle',
        result: null,
        errorCode: null,
        committed: false,
        requestId: null,
        requestKey: null,
        lastOptions: null,
        jobId: null,
        choosing: false,
        worlds: null,
        targetId: null,
        target: null,
        paint: () => {},
      });
    }
    return states.get(key);
  }

  function button(label, onClick, cls = 'quiet-button', disabled = false) {
    const el = n('button', cls, label);
    el.type = 'button';
    el.disabled = Boolean(disabled);
    el.addEventListener('click', async () => {
      try {
        await onClick();
      } catch (error) {
        toast(messageFor(error));
      }
    });
    return el;
  }

  function note(text, cls = 'recovery-note') {
    return n('p', cls, text);
  }

  function entryNode(entry) {
    const box = n('div', 'recovery-series-entry');
    if (entry.kind === 'relationship') {
      box.append(n('p', 'user-content', `${entry.fromId} → ${entry.toId}${entry.type ? ` · ${entry.type}` : ''}`));
      if (entry.description) box.append(n('p', 'user-content', entry.description));
      if (entry.descriptionTruncated)
        box.append(
          note(
            tr(
              'Gekürzt: angezeigt wird nur der Anfang des Textes.',
              'Shortened: only the beginning of the text is shown.'
            )
          )
        );
      return box;
    }
    box.append(n('p', 'user-content', `${entry.title || entry.id}${entry.category ? ` · ${entry.category}` : ''}`));
    if (entry.summary) box.append(n('p', 'user-content', entry.summary));
    if (entry.details) box.append(n('p', 'user-content', entry.details));
    if (entry.summaryTruncated || entry.detailsTruncated) {
      box.append(
        note(
          tr(
            'Gekürzt: angezeigt wird nur der Anfang des Textes.',
            'Shortened: only the beginning of the text is shown.'
          )
        )
      );
    }
    return box;
  }

  async function loadPreview(item, series, st) {
    st.busy = true;
    st.paint();
    try {
      const page = await api.previewSeries({
        recoveryId: item.recoveryId,
        seriesId: series.seriesId,
        offset: 0,
        limit: PAGE_SIZE,
      });
      st.preview = page;
      st.entries = page.entries.items;
      st.total = page.entries.total;
      st.offset = page.entries.items.length;
    } finally {
      st.busy = false;
      st.paint();
    }
  }

  async function loadMore(item, series, st) {
    st.busy = true;
    st.paint();
    try {
      const page = await api.previewSeries({
        recoveryId: item.recoveryId,
        seriesId: series.seriesId,
        offset: st.offset,
        limit: PAGE_SIZE,
      });
      st.entries = [...st.entries, ...page.entries.items];
      st.offset += page.entries.items.length;
    } finally {
      st.busy = false;
      st.paint();
    }
  }

  async function waitForResult(jobId) {
    for (let attempt = 0; attempt < RESULT_POLLS; attempt += 1) {
      const result = await api.result(jobId);
      if (result?.state && result.state !== 'running') return result;
      await pause(pollMs);
    }
    throw Object.assign(new Error('timeout'), { code: 'E_STORAGE_TIMEOUT' });
  }

  // One decision. The requestId is kept while the same decision is repeated; a completed or cancelled decision releases it.
  async function restoreWith(item, series, st, options) {
    if (st.busy) return; // a second click while the decision runs sends nothing
    const requestKey = JSON.stringify([
      options.mode,
      options.targetSeriesId ?? null,
      options.baseSeriesVersion ?? null,
    ]);
    if (st.requestId === null || st.requestKey !== requestKey) {
      st.requestKey = requestKey;
      st.requestId = makeRequestId();
    }
    st.lastOptions = options;
    st.busy = true;
    st.status = 'running';
    st.jobId = null;
    st.paint();
    try {
      const started = await api.restoreSeries({
        recoveryId: item.recoveryId,
        seriesId: series.seriesId,
        journalGeneration: st.preview.journalGeneration,
        baseSeriesVersion: options.baseSeriesVersion ?? null,
        contentHash: st.preview.contentHash,
        mode: options.mode,
        targetSeriesId: options.targetSeriesId ?? null,
        confirmToken: options.confirmToken,
        requestId: st.requestId,
        bookProjectId: getBookProjectId(item),
      });
      st.jobId = started.jobId;
      st.paint();
      const result = await waitForResult(started.jobId);
      st.result = result;
      st.committed = result.committed === true || result.state === 'completed';
      if (result.state === 'completed') {
        st.status = 'completed';
        st.errorCode = null;
        st.requestId = null;
        st.requestKey = null;
      } else if (result.state === 'cancelled') {
        // Cancelled before the commit: nothing was written, the track stays open, the decision is released.
        st.status = 'cancelled';
        st.errorCode = result.errorCode ?? 'E_STORAGE_CANCELLED';
        st.committed = false;
        st.requestId = null;
        st.requestKey = null;
      } else {
        st.status = 'failed';
        st.errorCode = result.errorCode ?? 'E_STORAGE_UNAVAILABLE';
      }
    } catch (error) {
      st.status = 'failed';
      st.errorCode = typeof error?.code === 'string' ? error.code : 'E_STORAGE_UNAVAILABLE';
      toast(messageFor(error));
    } finally {
      st.busy = false;
      st.jobId = null;
      st.paint();
    }
  }

  // Cancellation of the running decision (O-4). The service answers whether the job was still cancellable.
  async function cancelRun(st) {
    if (!st.jobId) return;
    const answer = await api.cancelRestoreSeries(st.jobId);
    if (answer?.cancelled !== true)
      toast(tr('Der Vorgang lässt sich nicht mehr abbrechen.', 'The operation can no longer be cancelled.'));
    st.paint();
  }

  async function chooseTarget(st) {
    st.choosing = true;
    if (st.worlds === null) st.worlds = await listWorlds();
    st.paint();
  }

  async function checkTarget(item, series, st) {
    st.busy = true;
    st.paint();
    try {
      const page = await api.previewSeries({
        recoveryId: item.recoveryId,
        seriesId: series.seriesId,
        offset: 0,
        limit: 1,
        targetSeriesId: st.targetId,
      });
      st.target = page.target;
    } finally {
      st.busy = false;
      st.paint();
    }
  }

  async function mergeInto(item, series, st) {
    if (!st.target) return;
    const grant = await confirm({ kind: 'replace-series', subject: `${series.seriesId} → ${st.target.title}` });
    if (!grant || typeof grant.confirmToken !== 'string') return; // refused: nothing is sent
    await restoreWith(item, series, st, {
      mode: 'merge-into',
      targetSeriesId: st.targetId,
      baseSeriesVersion: st.target.version,
      confirmToken: grant.confirmToken,
    });
  }

  function previewNodes(item, series, st) {
    const p = st.preview;
    const wrap = n('div', 'recovery-series-preview');
    wrap.append(
      n(
        'p',
        'helper',
        `${tr('Figuren und Orte', 'Characters and places')}: ${p.counts.world} · ${tr('Beziehungen', 'Relationships')}: ${p.counts.relationships} · ${tr('Bücher der Ursprungswelt', 'Books of the origin world')}: ${p.counts.books}`
      )
    );
    if (p.title) wrap.append(n('p', 'user-content', `${tr('Titel', 'Title')}: ${p.title}`));
    for (const entry of st.entries) wrap.append(entryNode(entry));
    if (st.entries.length < st.total) {
      wrap.append(
        button(
          tr('Weitere Einträge laden', 'Load more entries'),
          () => loadMore(item, series, st),
          'quiet-button',
          st.busy
        )
      );
    }
    if (p.books.total) {
      wrap.append(
        n(
          'p',
          'helper',
          `${tr('Bücher der Ursprungswelt', 'Books of the origin world')}: ${p.books.items.map((book) => book.title).join(', ')}`
        )
      );
    }
    wrap.append(decisionNodes(item, series, st));
    return wrap;
  }

  function decisionNodes(item, series, st) {
    const box = n('div', 'recovery-series-actions');
    box.append(
      button(
        tr('Als neue Serienwelt wiederherstellen', 'Restore as a new series world'),
        () => restoreWith(item, series, st, { mode: 'new-world', baseSeriesVersion: st.preview.baseSeriesVersion }),
        'primary-button',
        st.busy
      )
    );
    if (!st.choosing) {
      box.append(
        button(
          tr('In bestehende Serienwelt übernehmen …', 'Merge into an existing series world …'),
          () => chooseTarget(st),
          'quiet-button',
          st.busy
        )
      );
      return box;
    }
    const select = n('select', 'recovery-series-target');
    for (const world of st.worlds ?? []) {
      const option = n('option', '', `${world.title} (${tr('Version', 'version')} ${world.version})`);
      option.value = world.id;
      select.append(option);
    }
    select.value = st.targetId ?? '';
    select.addEventListener('change', () => {
      st.targetId = select.value;
      st.target = null;
      st.paint();
    });
    box.append(select);
    box.append(
      button(
        tr('Ziel prüfen', 'Check target'),
        () => checkTarget(item, series, st),
        'quiet-button',
        st.busy || !st.targetId
      )
    );
    if (st.target) {
      box.append(
        n(
          'p',
          'helper',
          `${tr('Ziel', 'Target')}: ${st.target.title} · ${tr('Version', 'version')} ${st.target.version} · ${tr('Bücher', 'books')}: ${st.target.bookCount}`
        )
      );
      box.append(
        note(
          tr(
            'Die Weltbau- und Beziehungsdaten der ausgewählten Zielwelt werden ersetzt. Vorher wird eine vollständige Sicherung ihres Standes im Sicherungsort der Bibliothek angelegt. Andere Serienwelten bleiben unverändert.',
            'The worldbuilding and relationship data of the selected target world are replaced. A complete copy of its current state is first kept in the backup location of the library. Other series worlds remain unchanged.'
          ),
          'helper'
        )
      );
      box.append(button(tr('Übernehmen …', 'Merge …'), () => mergeInto(item, series, st), 'primary-button', st.busy));
    }
    return box;
  }

  // BKR-N2 (Weg 1): the state of the offered book decides what is shown. Only an open book without a series link gets the action; a book
  // that already belongs to a series stays there and is explained; an unknown state offers nothing. The link handler checks again.
  function linkNodes(r) {
    const wrap = n('div', 'recovery-series-link');
    const knownStates = ['offer', 'linked-same', 'linked-other', 'not-open', 'unknown'];
    const state = knownStates.includes(r?.linkState) ? r.linkState : 'unknown';
    const offer = r?.linkOffered;
    const validOffer =
      state === 'offer' &&
      offer?.open === true &&
      typeof offer.bookProjectId === 'string' &&
      offer.bookProjectId.length > 0 &&
      typeof offer.seriesId === 'string' &&
      offer.seriesId.length > 0;
    if (validOffer) {
      wrap.append(
        button(
          tr('Mit neuer Serienwelt verknüpfen', 'Link with the new series world'),
          () => onLinkOffer({ bookProjectId: offer.bookProjectId, seriesId: offer.seriesId }),
          'quiet-button'
        )
      );
    } else if (state === 'linked-same') {
      wrap.append(
        note(
          tr(
            'Das Buch ist bereits mit dieser Serienwelt verbunden. Es gibt nichts zu verknüpfen.',
            'The book is already linked with this series world. There is nothing to link.'
          ),
          'helper'
        )
      );
    } else if (state === 'linked-other') {
      wrap.append(
        note(
          tr(
            'Das Buch gehört bereits zu einer anderen Serienwelt und bleibt dort. Ein Wechsel der Serienwelt ist in dieser Version nicht vorgesehen; die wiederhergestellte Welt bleibt unverändert.',
            'The book already belongs to another series world and stays there. Changing the series world is not provided in this version; the restored world stays unchanged.'
          ),
          'helper'
        )
      );
    } else if (state === 'not-open') {
      wrap.append(
        note(
          tr(
            'Das Buch ist nicht geöffnet. Öffne es aus der Projektliste; eine Verknüpfung ist nur möglich, solange es noch keiner Serie angehört.',
            'The book is not open. Open it from the project list; a link is only possible while it belongs to no series.'
          ),
          'helper'
        )
      );
    } else {
      wrap.append(
        note(
          tr(
            'Der Verknüpfungsstand des Buches konnte nicht geprüft werden. Es wurde nichts verknüpft.',
            'The link state of the book could not be checked. Nothing was linked.'
          ),
          'helper'
        )
      );
    }
    return wrap;
  }

  function statusNodes(item, series, st) {
    const wrap = n('div', 'recovery-series-status');
    if (st.status === 'running') {
      wrap.append(n('p', 'helper', tr('Wird wiederhergestellt …', 'Restoring …')));
      if (st.jobId) wrap.append(button(tr('Abbrechen', 'Cancel'), () => cancelRun(st), 'quiet-button'));
    }
    if (st.status === 'cancelled') {
      wrap.append(
        note(
          tr(
            'Abgebrochen. Nichts wurde geschrieben; der Serienentwurf bleibt offen.',
            'Cancelled. Nothing was written; the series draft stays open.'
          ),
          'helper'
        )
      );
    }
    if (st.status === 'completed' && st.result) {
      const r = st.result;
      if (r.acknowledgement === 'saved') {
        wrap.append(
          n(
            'p',
            'helper',
            tr(
              `Die Serienwelt wurde aktualisiert (Version ${r.version}); die Spur ist gespeichert.`,
              `The series world was updated (version ${r.version}); the track is saved.`
            )
          )
        );
      } else {
        wrap.append(
          n(
            'p',
            'helper',
            tr(
              `Als Serienwelt geschrieben (Version ${r.version}); der Serienentwurf ist quittiert.`,
              `Written as a series world (version ${r.version}); the series draft is acknowledged.`
            )
          )
        );
      }
      if (r.safetyCopy) {
        wrap.append(
          note(
            tr(
              `Sicherung der vorherigen Welt: ${r.safetyCopy.relative} (Sicherungsort der Bibliothek).`,
              `Safety copy of the previous world: ${r.safetyCopy.relative} (library backup location).`
            ),
            'helper'
          )
        );
      }
      if (r.cancelRequestedAfterCommit) {
        wrap.append(
          note(
            tr(
              'Der Abbruch kam zu spät: die Welt war bereits geschrieben.',
              'The cancellation came too late: the world was already written.'
            ),
            'helper'
          )
        );
      }
      if (r.recoveryRetained) {
        wrap.append(
          note(
            tr(
              'Die Wiederherstellung bleibt erhalten, weil andere Spuren offen sind.',
              'The recovery stays, because other tracks are still open.'
            ),
            'helper'
          )
        );
      }
      if (r.linkOffered?.bookProjectId) wrap.append(linkNodes(r));
    }
    if (st.status === 'failed') {
      wrap.append(note(messageFor(st.errorCode)));
      if (st.committed) {
        wrap.append(
          n(
            'p',
            'helper',
            tr(
              'Die Serienwelt wurde bereits geschrieben. Eine erneute Übernahme bestätigt sie, ohne eine zweite Welt zu erzeugen.',
              'The series world was already written. Repeating the decision confirms it without creating a second world.'
            )
          )
        );
      }
      if (st.requestId !== null && st.lastOptions?.mode === 'new-world') {
        wrap.append(
          button(
            tr('Erneut versuchen', 'Try again'),
            () => restoreWith(item, series, st, st.lastOptions),
            'quiet-button',
            st.busy
          )
        );
      }
    }
    return wrap;
  }

  function paintBody(item, series, st) {
    const nodes = [
      n('h4', '', `${tr('Serienentwurf', 'Series draft')}: ${series.seriesId}`),
      n(
        'p',
        'helper',
        `${tr('Stand', 'State')}: ${series.state === 'open' ? tr('offen', 'open') : tr('gespeichert', 'saved')}`
      ),
    ];
    if (st.preview === null) {
      nodes.push(
        button(tr('Vorschau anzeigen', 'Show preview'), () => loadPreview(item, series, st), 'quiet-button', st.busy)
      );
    } else {
      nodes.push(previewNodes(item, series, st));
    }
    nodes.push(statusNodes(item, series, st));
    return nodes;
  }

  return {
    /** Returns the panel of one open series draft; the element is rebuilt from the kept state on every call. */
    render(item, series) {
      const st = stateOf(item, series);
      const section = n('section', 'recovery-series');
      section.dataset.seriesId = series.seriesId;
      // Asynchronous steps repaint the newest element of this recovery, even when the dialog rebuilt the card meanwhile.
      st.paint = () => section.replaceChildren(...paintBody(item, series, st));
      st.paint();
      return section;
    },
  };
}
