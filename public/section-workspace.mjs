const mount = document.querySelector('#section-workspace');
const host = window.manuscript;

export function sectionResources(connection, initial) {
  let budget = initial, admittedBytes = 0;
  function admit({bytes, purpose}) {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > budget.availableBytes - admittedBytes) return false;
    if (purpose === 'prefetch' && budget.pressure !== 'normal') return false;
    if (budget.pressure === 'critical' && purpose === 'search') return false;
    // Avoid spending one sample of headroom repeatedly on parallel section loads.
    admittedBytes += bytes;
    return true;
  }
  async function find({signal, ...request}) {
    const cancel = () => { void connection.cancelFind().catch(() => {}); };
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, {once: true});
    try { return await connection.find(request); }
    finally { signal?.removeEventListener('abort', cancel); }
  }
  return {
    find, admit, getBudget: () => budget,
    update(next) {
      budget = next;
      admittedBytes = 0;
      window.dispatchEvent(new CustomEvent('draftbound-budget', {detail:next}));
    },
  };
}

async function boot() {
  const status = mount.querySelector('p');
  host.onProgress(({label, theme, language}) => {
    document.documentElement.lang = language;
    document.documentElement.dataset.theme = theme;
    status.textContent = label;
  });
  const [config, { openSectionEditor }] = await Promise.all([host.initialize(), import('./section-editor.mjs')]);
  if (!config) return;
  const {catalog, language, theme} = config;
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = theme;
  const resources = sectionResources(host, config.budget);
  mount.replaceChildren();
  const title = catalog.project.title + ' · Draftbound';
  document.title = title;
  host.onBudget(resources.update);
  const controller = await openSectionEditor({
    mount, catalog, language, readOnly: false, readOnlyReason: '',
    read: (id, rootHash) => host.read(id, rootHash),
    commit: host.commit, restoreRoot: host.restoreRoot, formatAll: host.formatAll,
    find: resources.find, getBudget: resources.getBudget, admit: resources.admit,
    onAction: (name, {rootHash}) => host.action(name, rootHash),
    onState: state => { document.title = (state.dirty ? '* ' : '') + title; },
    onClose: () => host.closed(),
  });
  let closing = false;
  host.onClose(async () => {
    if (closing) return;
    closing = true;
    try { await controller.close(); }
    catch { /* The editor retains the working set and reports the error in its status bar. */ }
    finally { closing = false; }
  });
  window.addEventListener('pagehide', () => controller.dispose(), {once: true});
  await host.ready();
}
if (host) boot().catch(error => {
  const message = document.createElement('p');
  message.setAttribute('role', 'alert');
  message.textContent = 'Draftbound · ' + error.message;
  mount.replaceChildren(message);
});
