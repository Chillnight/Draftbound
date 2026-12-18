import { uiLanguage, registerTranslation } from './i18n.mjs';
import { HELP_TOPICS, HELP_GROUPS, HELP_NAVIGATION, searchHelp } from './help-content.mjs';
import { SHORTCUTS, SHORTCUT_CATEGORIES, shortcutDisplay } from './shortcut-registry.mjs';
const tr = (de, en) => {
  registerTranslation(de, en);
  return uiLanguage() === 'en' ? en : de;
};
const node = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};
for (const p of HELP_TOPICS) {
  registerTranslation(p.titleDE, p.titleEN);
  registerTranslation(p.bodyDE, p.bodyEN);
}
for (const pair of Object.values(HELP_GROUPS)) registerTranslation(...pair);
for (const item of SHORTCUTS) registerTranslation(item.labelDE, item.labelEN);
export function createHelp({ getContext = () => null } = {}) {
  const dialog = node('dialog', 'draftbound-help');
  dialog.id = 'draftbound-help';
  dialog.setAttribute('aria-labelledby', 'draftbound-help-title');
  const header = node('header', 'help-header'),
    title = node('h2');
  title.id = 'draftbound-help-title';
  const close = node('button', 'quiet-button', '×');
  close.type = 'button';
  close.setAttribute('aria-label', tr('Hilfe schließen', 'Close help'));
  close.onclick = () => dialog.close();
  header.append(title, close);
  const controls = node('div', 'help-controls'),
    home = node('button', 'quiet-button'),
    shortcuts = node('button', 'quiet-button'),
    input = node('input');
  input.type = 'search';
  input.id = 'help-search';
  input.setAttribute('aria-label', tr('Hilfe durchsuchen', 'Search help'));
  controls.append(home, shortcuts, input);
  const content = node('div', 'help-content');
  dialog.append(header, controls, content);
  document.body.append(dialog);
  let selected = null,
    mode = 'manual',
    returnFocus;
  const label = (p) => tr(p.titleDE, p.titleEN),
    body = (p) => tr(p.bodyDE, p.bodyEN);
  function button(text, fn) {
    const b = node('button', 'help-topic-link', text);
    b.type = 'button';
    b.onclick = fn;
    return b;
  }
  function draw() {
    title.textContent = tr('Draftbound-Handbuch', 'Draftbound Guide');
    home.textContent = tr('Handbuch', 'Guide');
    shortcuts.textContent = tr('Tastaturkürzel', 'Keyboard Shortcuts');
    input.placeholder =
      mode === 'shortcuts'
        ? tr('Tastaturkürzel durchsuchen …', 'Search keyboard shortcuts …')
        : tr('Hilfe durchsuchen …', 'Search help …');
    content.replaceChildren();
    if (mode === 'shortcuts') {
      const query = input.value.trim().toLowerCase();
      for (const [category, pair] of Object.entries(SHORTCUT_CATEGORIES)) {
        const items = SHORTCUTS.filter(
          (s) =>
            s.category === category &&
            `${s.labelDE} ${s.labelEN} ${shortcutDisplay(s, uiLanguage())}`.toLowerCase().includes(query)
        );
        if (!items.length) continue;
        content.append(node('h3', '', tr(...pair)));
        const table = node('table', 'shortcut-table');
        for (const item of items) {
          const row = node('tr');
          row.dataset.shortcutId = item.id;
          row.append(
            node('th', '', shortcutDisplay(item, uiLanguage())),
            node('td', '', tr(item.labelDE, item.labelEN))
          );
          table.append(row);
        }
        content.append(table);
      }
      if (!content.children.length)
        content.append(node('p', 'helper', tr('Keine passenden Tastaturkürzel.', 'No matching shortcuts.')));
      content.append(
        node(
          'p',
          'helper',
          tr(
            'Schreib- und Formatierungskürzel gelten im Editor. Strg+Alt+2 und Strg+Alt+3 schalten Hoch- und Tiefstellung. Navigationskürzel gelten in der Kapitel- und Szenenleiste. Die Corkboard-Kürzel gelten in der Freiform-Ansicht außerhalb von Eingabefeldern. Im Corkboard-Menü navigierst du mit den Pfeiltasten, bestätigst mit Enter und gehst mit Escape eine Ebene zurück.',
            'Writing and formatting shortcuts apply in the editor. Ctrl+Alt+2 and Ctrl+Alt+3 toggle superscript and subscript. Navigation shortcuts apply in the chapter and scene sidebar. Corkboard shortcuts apply in Freeform view outside input fields. In the Corkboard menu, use the arrow keys to navigate, Enter to choose an item, and Escape to go back one level.'
          )
        )
      );
      return;
    }
    if (selected && !input.value.trim()) {
      const p = HELP_TOPICS.find((p) => p.id === selected);
      if (p) {
        content.append(node('h3', '', label(p)), node('p', 'help-body', body(p)));
        return;
      }
    }
    const matches = searchHelp(input.value, uiLanguage());
    for (const [group, pair] of Object.entries(HELP_GROUPS)) {
      const pages = matches.filter((p) => p.group === group);
      if (!pages.length) continue;
      content.append(node('h3', '', tr(...pair)));
      const list = node('div', 'help-topic-list');
      for (const p of pages)
        list.append(
          button(label(p), () => {
            selected = p.id;
            input.value = '';
            draw();
            content.scrollTop = 0;
          })
        );
      content.append(list);
    }
    if (!matches.length)
      content.append(node('p', 'helper', tr('Keine passende Hilfeseite.', 'No matching help topic.')));
  }
  function open(topic) {
    mode = topic === 'shortcuts' ? 'shortcuts' : 'manual';
    selected = HELP_TOPICS.some((p) => p.id === topic) ? topic : null;
    input.value = '';
    draw();
    if (!dialog.open) {
      returnFocus = document.activeElement;
      dialog.showModal();
    }
    input.focus();
  }
  home.onclick = () => open();
  shortcuts.onclick = () => open('shortcuts');
  input.addEventListener('input', () => {
    selected = null;
    draw();
  });
  dialog.addEventListener('close', () => {
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  });
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dialog.close();
    }
  });
  window.addEventListener('draftbound-language', () => {
    draw();
    close.setAttribute('aria-label', tr('Hilfe schließen', 'Close help'));
    input.setAttribute('aria-label', tr('Hilfe durchsuchen', 'Search help'));
  });
  // One delayed tooltip portal for all navigation items, including later mounts.
  const tip = node('aside', 'help-navigation-tip');
  tip.id = 'help-navigation-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let timer, owner;
  const hide = () => {
    clearTimeout(timer);
    tip.hidden = true;
    owner?.removeAttribute('aria-describedby');
    owner = null;
  };
  window.addEventListener('draftbound-language', hide);
  function queue(button) {
    hide();
    const p = HELP_TOPICS.find((p) => p.id === HELP_NAVIGATION[button.dataset.view]);
    if (!p) return;
    owner = button;
    timer = setTimeout(() => {
      if (!button.isConnected) return hide();
      tip.replaceChildren(
        node('strong', '', label(p)),
        node('p', '', body(p)),
        node('small', '', tr('Mehr unter Hilfe > ', 'More under Help > ') + label(p))
      );
      const rect = button.getBoundingClientRect();
      tip.hidden = false;
      tip.style.left = Math.min(rect.right + 12, Math.max(8, innerWidth - 330)) + 'px';
      tip.style.top = Math.max(8, Math.min(rect.top, innerHeight - tip.offsetHeight - 8)) + 'px';
      button.setAttribute('aria-describedby', tip.id);
    }, 350);
  }
  document.querySelector('.mainnav')?.addEventListener('pointerover', (e) => {
    const button = e.target.closest('[data-view]');
    if (button && button !== owner) queue(button);
  });
  document.querySelector('.mainnav')?.addEventListener('pointerout', (e) => {
    if (owner && !owner.contains(e.relatedTarget)) hide();
  });
  document.querySelector('.mainnav')?.addEventListener('focusin', (e) => {
    const b = e.target.closest('[data-view]');
    if (b) queue(b);
  });
  document.querySelector('.mainnav')?.addEventListener('focusout', hide);
  window.addEventListener('scroll', hide, true);
  async function tipOnce() {
    let seen = false;
    try {
      seen = localStorage.getItem('draftbound-shortcuts-tip-v1') === 'seen';
    } catch {}
    if (window.writingDesktop?.getShortcutTipSeen) {
      try {
        const nativeSeen = await window.writingDesktop.getShortcutTipSeen();
        if (seen && !nativeSeen) await window.writingDesktop.acknowledgeShortcuts();
        seen = seen || nativeSeen;
      } catch {}
    }
    if (seen || document.querySelector('.shortcut-welcome')) return;
    const banner = node('aside', 'shortcut-welcome');
    banner.setAttribute('role', 'status');
    banner.append(
      node('strong', '', tr('Schneller schreiben mit Tastenkürzeln', 'Write faster with keyboard shortcuts')),
      node(
        'p',
        '',
        tr(
          'Strg +/- für Zoom · Strg+B für Fett · Strg+I für Kursiv. Weitere unter Hilfe > Tastaturkürzel.',
          'Ctrl +/- for zoom · Ctrl+B for bold · Ctrl+I for italic. More under Help > Keyboard Shortcuts.'
        )
      )
    );
    const acknowledge = () => {
      try {
        localStorage.setItem('draftbound-shortcuts-tip-v1', 'seen');
      } catch {}
      window.writingDesktop?.acknowledgeShortcuts?.().catch(() => {});
      banner.remove();
    };
    banner.append(
      button(tr('Alles klar', 'Got it'), acknowledge),
      button(tr('Tastaturkürzel ansehen', 'View keyboard shortcuts'), () => {
        acknowledge();
        open('shortcuts');
      })
    );
    document.body.append(banner);
  }
  return { open, context: () => open(getContext()), isOpen: () => dialog.open, tipOnce };
}
