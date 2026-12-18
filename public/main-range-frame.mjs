import { openSectionEditor } from './section-editor.mjs';
import { sectionResources } from './section-workspace.mjs';

const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};

function projectNavigator(mount, catalog, tr, reason) {
  const { project } = catalog;
  const sidebar = element('aside', undefined, 'range-navigator');
  const brand = element('button', 'Draftbound', 'range-brand');
  brand.title = tr('Zur Bibliothek', 'Back to library');
  const logo = element('img');
  logo.src = '/branding-icon.png';
  logo.alt = '';
  brand.prepend(logo);
  const title = element('strong', project.title, 'range-title');
  const mode = element('span', tr('Abschnittsweise schreiben', 'Write in sections'), 'range-mode');
  const summary = element('details', undefined, 'range-details');
  summary.append(element('summary', tr('Speicher und Werkzeuge', 'Memory and tools')));
  const why = reason === 'memory'
    ? tr('Das gesamte Buch passt derzeit nicht ins RAM-Budget. ', 'The complete book currently exceeds the RAM budget. ')
    : '';
  summary.append(element('p', why + tr(
    'Nur die benötigten Textabschnitte werden geladen. Die Suche erfasst das ganze Manuskript. Notizen und Weltbau sind hier schreibgeschützt. Analyse und vollständiger Export benötigen die Gesamtansicht.',
    'Only the sections you need are loaded. Search covers the entire manuscript. Notes and world information are read-only here. Analysis and full export require the complete project view.')));
  const group = element('select');
  group.setAttribute('aria-label', tr('Projektbereiche', 'Project areas'));
  const sources = [
    [tr('Kapitel und Szenen', 'Chapters and scenes'), project.chapters],
    [tr('Notizen', 'Notes'), project.notes],
    [tr('Weltbau', 'World building'), project.world],
  ];
  for (const [index, [name, rows]] of sources.entries()) {
    if (rows?.length) group.add(new Option(name, String(index)));
  }
  const nav = element('nav');
  const pages = element('div', undefined, 'range-pages');
  const prev = element('button', '‹');
  const next = element('button', '›');
  prev.title = tr('Zurück', 'Previous');
  next.title = tr('Weiter', 'Next');
  const position = element('span');
  pages.append(prev, position, next);
  const info = element('p', '', 'range-message');
  info.setAttribute('role','status');
  sidebar.append(brand, title, mode, summary, group, nav, pages, info);
  mount.before(sidebar);
  const close = () => mount.querySelector('#section-close')?.click();
  brand.onclick = close;

  let page = 0, editor;
  const batch = 32;
  // Render only one short page of the catalog, including chapter groups
  // with many scenes. Do not retain any body text in this navigation list.
  function render() {
    const area = Number(group.value);
    const [label, rows] = sources[area];
    const total = area ? rows.length : rows.reduce((sum, chapter) => sum + chapter.scenes.length, 0);
    const start = page * batch;
    const end = Math.min(start + batch, total);
    nav.replaceChildren();
    nav.setAttribute('aria-label', label);
    if (!area) {
      let index = 0;
      for (const chapter of rows) {
        if (index >= end) break;
        if (index + chapter.scenes.length > start) {
          nav.append(element('strong', chapter.title || tr('Kapitel','Chapter')));
          for (let i = Math.max(0, start - index); i < Math.min(chapter.scenes.length, end - index); i++) {
            const scene = chapter.scenes[i];
            const entry = element('button', scene.title || tr('Szene ', 'Scene ') + (i + 1));
            entry.onclick = async () => {
              try {
                await editor.jumpTo({ sceneId:scene.id });
                info.textContent = '';
                if (matchMedia('(max-width: 1050px)').matches) document.body.classList.remove('show-navigation');
              } catch { info.textContent = tr('Schließe die laufende Eingabe zuerst ab.', 'Finish the current edit first.'); }
            };
            nav.append(entry);
          }
        }
        index += chapter.scenes.length;
      }
    } else {
      for (let i = start; i < end; i++) {
        const row = rows[i];
        const item = element('details');
        item.append(element('summary', String(row.title || row.name || row.kind || label).slice(0, 500)));
        item.ontoggle = () => {
          item.querySelector('p')?.remove();
          if (!item.open) return;
          const content = row.content || row.description || row.role || row.summary;
          const text = typeof content === 'string' ? content : '';
          item.append(element('p', text.slice(0, 4096) + (text.length > 4096 ? ' …' : '')));
        };
        nav.append(item);
      }
    }
    nav.scrollTop = 0;
    pages.hidden = total <= batch;
    position.textContent = (start + 1) + '–' + end + ' / ' + total;
    prev.disabled = page === 0;
    next.disabled = end >= total;
  }
  group.onchange = () => { page = 0; render(); };
  prev.onclick = () => { page--; render(); };
  next.onclick = () => { page++; render(); };
  render();
  return controller => {
    editor = controller;
    const toggle = element('button', '☰', 'range-toggle');
    toggle.type = 'button';
    toggle.title = tr('Projektnavigation', 'Project navigation');
    toggle.setAttribute('aria-label', toggle.title);
    toggle.onclick = () => document.body.classList.toggle(
      matchMedia('(max-width: 1050px)').matches ? 'show-navigation' : 'hide-navigation');
    mount.querySelector('.section-heading').prepend(toggle);
    return info;
  };
}

window.mountMainRange = async ({host, config, reason, finish, setTitle}) => {
  const {catalog, language, theme} = config;
  const mount = document.querySelector('#section-workspace');
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = theme;
  const tr = (de, en) => language === 'en' ? en : de;
  const connect = projectNavigator(mount, catalog, tr, reason);
  const resources = sectionResources(host, config.budget);
  let nativeClose = false;
  const controller = await openSectionEditor({
    mount, catalog, language,
    read: (id, rootHash) => host.read(id, rootHash),
    commit: host.commit, restoreRoot: host.restoreRoot, formatAll: host.formatAll,
    find: resources.find, getBudget: resources.getBudget, admit: resources.admit,
    onAction: (name, {rootHash}) => host.action(name, rootHash),
    onState: state => setTitle((state.dirty ? '* ' : '') + catalog.project.title + ' · Draftbound'),
    onClose: async () => { await host.closed(nativeClose); finish(); },
  });
  const info = connect(controller);
  const actions = {
    library:'close', back:'close', close:'close', save:'save', search:'find', export:'export',
    'history-undo':'undo', 'history-redo':'redo', 'zoom-in':'larger', 'zoom-out':'smaller', 'zoom-reset':'zoom',
  };
  return {
    budget: resources.update,
    dispose: controller.dispose,
    command(name) {
      if (name === 'close') {
        if (nativeClose) return;
        nativeClose = true;
        // close reports failures in the editor and keeps the working set.
        void controller.close().catch(() => { nativeClose = false; });
        return;
      }
      if (Object.hasOwn(actions, name)) {
        mount.querySelector('#section-' + actions[name])?.click();
      } else {
        document.body.classList.remove('hide-navigation');
        document.body.classList.add('show-navigation');
        info.textContent = tr('Diese Funktion benötigt die Gesamtansicht.', 'This tool requires the complete project view.');
      }
    },
  };
};
