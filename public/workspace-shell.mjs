import { registerTranslation } from './i18n.mjs';
import { bookMark, workspaceIcon } from './workspace-icons.mjs';

const find = selector => document.querySelector(selector);
const areas = {
  manuscript: 'book', board: 'board', notes: 'note', world: 'world', timeline: 'history',
  relationships: 'multi', research: 'search', trash: 'trash', corkboard: 'board',
  outliner: 'list', collections: 'multi', statistics: 'chart', series: 'book',
};

function element(tag, label) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  return node;
}

function shortcut(icon, caption, action) {
  const button = element('button', caption);
  button.type = 'button';
  button.prepend(workspaceIcon(icon));
  button.addEventListener('click', action);
  return button;
}

function label(de, en) {
  registerTranslation(de, en);
  return de;
}

function section(caption) {
  const heading = element('div', caption);
  heading.className = 'workspace-label';
  return heading;
}

// Keep anchored controls inside the opening/inert boundary. Native popovers
// escape pane clipping and keep their original owners and event listeners.
function disclosure(trigger, id, children, { controls = false } = {}) {
  const panel = element('div');
  panel.className = controls ? 'workspace-popup zoom-popup' : 'workspace-popup';
  panel.id = id;
  panel.popover = 'auto';
  panel.append(...children);
  trigger.after(panel);
  trigger.setAttribute('aria-controls', id);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.popoverTargetElement = panel;

  function position() {
    const rect = trigger.getBoundingClientRect();
    const rightEdge = innerWidth - panel.offsetWidth - 8;
    const bottomEdge = innerHeight - panel.offsetHeight - 8;
    const above = rect.top - panel.offsetHeight - 6;
    panel.style.left = Math.max(8, Math.min(rect.left, rightEdge)) + 'px';
    panel.style.top = Math.max(8, rect.bottom + 6 <= bottomEdge
      ? rect.bottom + 6 : above >= 8 ? above : bottomEdge) + 'px';
  }
  function close() {
    if (panel.matches(':popover-open')) panel.hidePopover();
  }
  panel.addEventListener('beforetoggle', event => {
    trigger.setAttribute('aria-expanded', String(event.newState === 'open'));
  });
  panel.addEventListener('toggle', event => {
    if (event.newState === 'open') {
      if (!panel.matches(':popover-open')) return;
      position();
      panel.querySelector('button:not(:disabled), input:not(:disabled)')?.focus({ preventScroll: true });
    }
  });
  // Escape cancels the topmost disclosure before the workspace handles it.
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      trigger.focus({ preventScroll: true });
      return;
    }
    if (controls || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey ||
        !['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    const items = [...panel.querySelectorAll('button:enabled')].filter(item => item.getClientRects().length);
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const index = (items.indexOf(document.activeElement) + delta + items.length) % items.length;
    items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : index].focus();
  });
  if (!controls) panel.addEventListener('click', event => {
    if (event.target.closest('button')) close();
  }, true);
  panel.addEventListener('focusout', event => {
    if (event.relatedTarget && !panel.contains(event.relatedTarget) && event.relatedTarget !== trigger) close();
  });
  return panel;
}

function installAreas() {
  const nav = find('#mainnav');
  const more = element('button', label('Weitere Bereiche', 'More workspaces'));
  more.type = 'button';
  more.id = 'workspace-areas';
  more.prepend(workspaceIcon('multi'));
  more.append(workspaceIcon('drop'));
  const extra = [];
  for (const button of nav.querySelectorAll('button[data-view]')) {
    const view = button.dataset.view;
    if (['manuscript', 'board', 'notes', 'world'].includes(view)) {
      button.querySelector('span')?.remove();
    } else {
      const caption = button.querySelector('.nav-label');
      if (caption) {
        const name = { timeline:'Timeline', relationships:label('Beziehungen','Relationships'),
          research:label('Recherche','Research'), trash:label('Papierkorb','Trash') }[view];
        if (name) caption.textContent = name;
      }
      extra.push(button);
    }
    if (areas[view]) button.prepend(workspaceIcon(areas[view]));
  }
  nav.append(more);
  disclosure(more, 'workspace-extra-areas', extra);
}

function installZoom() {
  const step = find('#editor-zoom-in');
  const trigger = element('button');
  trigger.type = 'button';
  trigger.id = 'workspace-zoom';
  trigger.title = 'Zoomstufen';
  trigger.setAttribute('aria-label', 'Zoomstufen');
  trigger.append(workspaceIcon('drop'));
  step.before(find('#editor-zoom-reset'), trigger);
  const fit = find('#editor-zoom-fit-width');
  fit.replaceChildren(workspaceIcon('zoom'));
  disclosure(trigger, 'workspace-zoom-settings', [
    find('#editor-zoom-slider'), find('#editor-zoom-presets'),
  ], { controls:true });
}

function installMenus({ studio, settings, storage, toast }) {
  const options = find('#studio-options');
  const goals = find('#studio-goals');
  const projects = find('#studio-projects');
  const updates = find('#studio-updates');
  const projectSettings = () => shortcut('book', 'Projekteinstellungen', settings);
  const goToGoals = () => goals.click();
  const goalLink = element('button');
  goalLink.type = 'button';
  goalLink.id = 'workspace-goal';
  goalLink.title = 'Wortziele';
  find('#goal-caption').before(goalLink);
  goalLink.append(find('#goal-caption'), workspaceIcon('right'));
  goalLink.addEventListener('click', goToGoals);
  const backup = find('#backup-button'), importFile = find('#import-button');
  for (const [control, icon, caption] of [
    [backup,'storage',label('Projekt sichern','Back up project')],
    [importFile,'import',label('Dokument importieren','Import document')],
  ]) control.replaceChildren(workspaceIcon(icon), document.createTextNode(caption));
  projects.prepend(workspaceIcon('book'));
  if (!window.writingDesktop) projects.remove();
  disclosure(find('#project-button'), 'workspace-project-menu', [
    projectSettings(), shortcut('chart','Wortziele',goToGoals), importFile, backup,
    ...(window.writingDesktop ? [projects] : []),
  ]);

  options.prepend(workspaceIcon('settings'));
  goals.prepend(workspaceIcon('chart'));
  updates.textContent = label('Updates', 'Updates');
  updates.setAttribute('aria-label', label('Updates', 'Updates'));
  updates.title = label('Updates', 'Updates');
  updates.prepend(workspaceIcon('update'));
  const language = shortcut('world', label('Sprache der Oberfläche', 'Interface language'), async () => {
    try {
      await studio.options();
      find('#modal[open] #options-language')?.focus();
    } catch (error) {
      toast(error.message);
    }
  });
  const commands = [
    section('Draftbound'), options,
    shortcut('sun', label('Farbschema wechseln', 'Switch theme'), () => find('#theme-toggle').click()),
    language,
  ];
  if (storage) commands.push(shortcut('storage', label('Speicher und Sicherungen', 'Storage and backups'), storage));
  if (window.writingDesktop) commands.push(updates);
  else updates.remove();
  const help = find('#help-button');
  help.prepend(workspaceIcon('help'));
  commands.push(section(label('Aktuelles Projekt','Current project')), projectSettings(), goals, help);
  disclosure(find('#workspace-settings'), 'workspace-settings-menu', commands);
}

export function installWorkspaceShell(context) {
  label('Projektmenü','Project menu');
  label('Einstellungen','Settings');
  label('Arbeitsbereiche','Workspaces');
  label('Fokusmodus','Focus mode');
  find('#project-library-brand .brandmark').innerHTML = bookMark;
  if (!window.writingDesktop) {
    const brand = find('#project-library-brand');
    const wordmark = element('span');
    wordmark.id = brand.id;
    wordmark.className = 'brand';
    wordmark.append(...brand.childNodes);
    brand.replaceWith(wordmark);
  }
  for (const [id, name] of Object.entries({
    'nav-back':'back', 'nav-forward':'forward', 'navigation-toggle':'leftPane',
    'inspector-toggle':'rightPane', 'focus-button':'focus', 'search-button':'search',
    'export-button':'export', 'workspace-settings':'settings',
  })) find('#'+id).prepend(workspaceIcon(name));
  find('#project-button').append(workspaceIcon('drop'));
  const closeNotes = shortcut('close', '', () => find('#inspector-toggle').click());
  closeNotes.title = label('Kapitelnotizen schließen','Close chapter notes');
  closeNotes.setAttribute('aria-label',closeNotes.title);
  const heading = find('.inspector-heading');
  heading.prepend(workspaceIcon('note'));
  heading.append(closeNotes);
  installAreas();
  installMenus(context);
  installZoom();

  function dismiss() {
    for (const popup of document.querySelectorAll('.workspace-popup:popover-open')) popup.hidePopover();
  }
  window.addEventListener('resize', dismiss, { passive:true });
  window.addEventListener('draftbound-language', dismiss);
  // Library transitions and tool docks may be initiated from native menus.
  const observer = new MutationObserver(dismiss);
  for (const node of [document.body, find('#manuscript-view')]) {
    observer.observe(node, { attributes:true, attributeFilter:['class', 'hidden', 'inert'] });
  }
  document.body.classList.add('workspace-ready');
}
