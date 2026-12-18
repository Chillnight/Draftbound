import { registerTranslation, t, uiLanguage } from './i18n.mjs';
import { workspaceIcon as icon } from './workspace-icons.mjs';

for (const [de, en] of Object.entries({
  Werkzeuge: 'Tools',
  'Neue Szene': 'New scene', Szenenaktionen: 'Scene actions', 'Szene in den Papierkorb': 'Move scene to trash',
  'Szenendetails …': 'Scene details …', 'Snapshot erstellen': 'Create snapshot',
  'Weitere Zeichenformate': 'More character formats', Zeichen: 'Characters', Ausrichtung: 'Alignment',
  'Absatz und Abstände': 'Paragraph and spacing', Absatz: 'Paragraph', Satz: 'Layout',
  Zeilenabstand: 'Line spacing', 'Abstand nach Absatz': 'Space after paragraph',
  Erstzeileneinzug: 'First line indent', Textbreite: 'Text width',
  Navigation: 'Navigation', 'Geteilter Editor': 'Split editor', Farbschema: 'Color scheme',
  Kommentar: 'Comment', Zoom: 'Zoom', Seitenansicht: 'Page view',
})) registerTranslation(de, en);

function element(tag, className = '', label) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (label) node.textContent = t(label);
  return node;
}

function slot(id, className = 'writing-slot') {
  const node = element('div', className);
  node.id = id;
  return node;
}

function button(label, glyph, className = '') {
  const node = element('button', className);
  node.type = 'button';
  node.title = t(label);
  node.setAttribute('aria-label', t(label));
  if (glyph) node.append(icon(glyph));
  return node;
}

const divider = () => element('span', 'writing-divider');
const heading = label => element('h3', '', label);
const plainKey = event => !event.defaultPrevented && !event.isComposing &&
  !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

function selectField(select, className) {
  const wrapper = element('span', 'writing-select ' + className);
  wrapper.append(select, icon('drop'));
  return wrapper;
}

/** Keep live labels, including the analysis entry's own text node. The localized
 * caption supplies the accessible name unless the action has its own. */
export function writingAction(control, glyph, shortcut = '') {
  control.classList.add('writing-action');
  const label = element('span', 'writing-caption');
  label.append(...control.childNodes);
  if (!control.title) control.title = label.textContent;
  if (shortcut) label.append(shortcut);
  control.append(icon(glyph), label);
  return control;
}

function disclosure(name, label, glyph, panel = slot('writing-' + name + '-menu', '')) {
  const trigger = button(label, glyph, 'writing-trigger');
  trigger.id = 'writing-' + name + '-toggle';
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', panel.id);
  panel.classList.add('writing-menu');
  panel.setAttribute('role', 'group');
  panel.setAttribute('aria-labelledby', trigger.id);
  panel.hidden = true;
  return { trigger, panel };
}

/** Studio replaces every chapter-dependent action together, including during a guarded preview. */
export function mountWritingScenes({ slot, bar, row, mode, select, add, details, chapterInfo, snapshot, splitButton, trash }) {
  const { trigger } = disclosure('scene', 'Szenenaktionen', 'more', row);
  add.id = 'writing-add-scene';
  add.title = t('Neue Szene');
  add.setAttribute('aria-label', add.title);
  add.replaceChildren(icon('plus'));
  const current = element('h3', 'user-content');
  current.textContent = select.hidden ? mode.selectedOptions[0]?.textContent : select.selectedOptions[0]?.textContent;
  if (select.hidden) current.className = '';
  if (!select.hidden) details.textContent = t('Szenendetails …');
  snapshot.textContent = t('Snapshot erstellen');
  bar.replaceChildren(selectField(mode, 'writing-mode'), selectField(select, 'writing-scene'), add, trigger);
  row.replaceChildren(current);
  for (const [control, glyph] of [[details, 'pen'], [chapterInfo, 'note'], [snapshot, 'history'], [splitButton, 'board']]) {
    control.prepend(icon(glyph));
    row.append(control);
  }
  if (trash) {
    trash.classList.add('writing-trash');
    trash.replaceChildren(icon('trash'), t('Szene in den Papierkorb'));
    row.append(divider(), trash);
  }
  slot.replaceChildren(bar, row);
}

function installTabs(toolbar, write) {
  const row = slot('writing-tabs', 'writing-tabs-row');
  const tabs = slot('writing-tablist', 'writing-tablist');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', t('Werkzeuge'));
  const scenes = slot('writing-scenes', '');
  row.append(tabs, scenes);
  toolbar.prepend(row);
  const panels = { write };
  function selectTab(tab) {
    for (const item of tabs.children) {
      const current = item === tab;
      item.setAttribute('aria-selected', String(current));
      item.tabIndex = current ? 0 : -1;
      panels[item.dataset.tab].hidden = !current;
    }
  }
  for (const [name, de, en, glyph] of [
    ['write', 'Schreiben', 'Write', 'pen'], ['insert', 'Einfügen', 'Insert', 'insert'],
    ['review', 'Prüfen', 'Review', 'check'], ['view', 'Ansicht', 'View', 'eye'],
  ]) {
    const panel = panels[name] ??= element('div');
    panel.classList.add('writing-panel');
    panel.id = 'writing-' + name;
    panel.setAttribute('role', 'tabpanel');
    // The global shortcut dictionary uses "Einfügen" for clipboard paste.
    const title = 'Registerkarte „' + de + '“';
    registerTranslation(title, en + ' tab');
    const tab = button(title, glyph, 'writing-tab');
    tab.id = 'writing-tab-' + name;
    tab.dataset.tab = name;
    const caption = element('span');
    caption.id = tab.id + '-label';
    caption.setAttribute('translate', 'no');
    const translate = () => { caption.textContent = uiLanguage() === 'en' ? en : de; };
    translate();
    window.addEventListener('draftbound-language', translate);
    tab.removeAttribute('aria-label');
    tab.setAttribute('aria-labelledby', caption.id);
    tab.append(caption);
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panel.id);
    panel.setAttribute('aria-labelledby', tab.id);
    tab.addEventListener('click', () => {
      selectTab(tab);
      if (tabs.contains(document.activeElement)) tab.focus();
    });
    tabs.append(tab);
    toolbar.append(panel);
  }
  tabs.addEventListener('keydown', event => {
    if (!plainKey(event)) return;
    const items = [...tabs.children];
    const index = items.indexOf(event.target);
    const next = {
      ArrowRight: (index + 1) % items.length, ArrowLeft: (index + items.length - 1) % items.length,
      Home: 0, End: items.length - 1,
    }[event.key];
    if (!items[next]) return;
    event.preventDefault();
    selectTab(items[next]);
    items[next].focus();
  });
  selectTab(tabs.firstChild);
  return { ...panels, scenes };
}

function installFormatting(write, openLayout) {
  const get = selector => write.querySelector(selector);
  const format = (name, glyph) => {
    const control = get('[data-format="' + name + '"]');
    if (glyph) control.replaceChildren(icon(glyph));
    control.append(element('span', 'writing-format-label', control.getAttribute('aria-label')));
    return control;
  };
  const group = (...controls) => {
    const node = element('div', 'writing-group');
    node.append(...controls);
    return node;
  };
  const characters = disclosure('characters', 'Weitere Zeichenformate', 'more');
  const alignment = disclosure('alignment', 'Ausrichtung', 'left');
  const paragraph = disclosure('paragraph', 'Absatz und Abstände', 'space');
  paragraph.trigger.append(element('span', '', 'Absatz'), icon('drop'));
  const style = selectField(get('#paragraph-style'), 'writing-style');
  const family = selectField(get('#font-family'), 'writing-family');
  const size = element('span', 'writing-size');
  size.append(get('#font-size'), get('#font-sizes'), element('span', '', 'pt'), icon('drop'));
  const fields = group(style, family, size);
  fields.classList.add('writing-fonts');
  const strike = format('strikeThrough');
  const inline = group(format('bold'), format('italic'), format('underline'), strike, characters.trigger, characters.panel);
  const extraCharacters = slot('writing-extra-characters');
  characters.panel.append(heading('Zeichen'), extraCharacters, format('superscript'), format('subscript'),
    divider(), format('removeFormat'), ...write.querySelectorAll('.manuscript-format-action'));
  const directions = group(format('justifyLeft', 'left'), format('justifyCenter', 'center'),
    format('justifyRight', 'rightAlign'), format('justifyFull', 'justify'));
  const alignmentDivider = divider();
  alignment.panel.append(heading('Ausrichtung'));
  const alignmentGroup = group(directions, alignment.trigger, alignment.panel, alignmentDivider);
  const lists = group(format('insertUnorderedList', 'list'), format('insertOrderedList', 'order'));
  const indents = group(format('outdent', 'outdent'), format('indent', 'indent'));
  const listsDivider = divider();
  const listGroup = group(lists, indents, listsDivider);
  const marks = get('#formatting-marks-toggle');
  marks.title = marks.getAttribute('aria-label');
  marks.append(element('span', 'writing-format-label', marks.title));
  const paragraphTools = slot('writing-paragraph-tools');
  const paragraphIndents = slot('writing-paragraph-indents');
  paragraph.panel.append(heading('Absatz'), paragraphTools);
  for (const [field, label, glyph] of [
    ['lineHeight', 'Zeilenabstand', 'space'], ['paragraphSpacing', 'Abstand nach Absatz', 'space'],
    ['firstLineIndent', 'Erstzeileneinzug', 'indent'],
  ]) {
    const control = button(label, glyph);
    control.dataset.layoutField = field;
    control.append(t(label), icon('right'));
    control.addEventListener('click', () => openLayout(field));
    paragraph.panel.append(control);
  }
  const width = get('#layout-button');
  width.replaceChildren(icon('zoom'), t('Textbreite'), icon('right'));
  paragraph.panel.append(paragraphIndents, divider(), heading('Satz'), width);
  write.replaceChildren(fields, divider(), inline, divider(), alignmentGroup, listGroup, paragraph.trigger, paragraph.panel, marks);

  // Move only controls that actually cross a breakpoint. Never re-create a bound field or its undo buffer.
  function move(control, parent, before = null) {
    if (control.parentElement !== parent) parent.insertBefore(control, before);
  }
  return (width, focused) => {
    const wide = width >= 1000, expanded = width >= 910, small = width < 595;
    move(strike, wide ? inline : extraCharacters, wide ? characters.trigger : null);
    move(indents, wide ? listGroup : paragraphIndents, wide ? listsDivider : null);
    move(directions, small ? paragraphTools : expanded ? alignmentGroup : alignment.panel,
      expanded ? alignment.trigger : null);
    alignment.trigger.hidden = expanded || small;
    alignmentDivider.hidden = !expanded;
    move(lists, small ? paragraphTools : listGroup, small ? null : indents.parentElement === listGroup ? indents : listsDivider);
    move(marks, small ? paragraphTools : write);
    move(style, width < 480 ? paragraphTools : fields, width < 480 ? paragraphTools.firstChild : family);
    listGroup.hidden = small;
    alignmentGroup.hidden = small;
    if (!focused || focused.getClientRects().length && document.activeElement === focused) return;
    const destination = focused.closest('.writing-menu');
    const trigger = destination && document.getElementById(destination.getAttribute('aria-labelledby'));
    const fallback = directions.querySelector('button:not(:disabled)') || paragraph.trigger;
    const next = trigger || (focused === alignment.trigger ? small ? paragraph.trigger : fallback : focused);
    if (next.getClientRects().length) next.focus({ preventScroll: true });
  };
}

function installActions(toolbar, { insert, review, view, scenes }) {
  const annotations = slot('writing-annotations');
  const revision = slot('writing-revision');
  const image = toolbar.querySelector('.manuscript-insert-image');
  const decorateImage = () => writingAction(image, 'image');
  // Image localization assigns textContent directly when the language changes.
  window.addEventListener('draftbound-language', decorateImage);
  insert.append(decorateImage(), divider(), annotations, divider(), writingAction(toolbar.querySelector('#scrapped-button'), 'note'));

  const shortcuts = new Map();
  function shortcut(id, label, glyph) {
    const control = button(label, glyph, 'writing-action');
    control.append(element('span', 'writing-caption', label));
    control.dataset.writingTarget = id;
    shortcuts.set(id, control);
    control.addEventListener('click', () => {
      const current = document.getElementById(id);
      if (available(current) && current.getAttribute('aria-disabled') !== 'true') current.click();
    });
    return control;
  }
  review.append(writingAction(toolbar.querySelector('#review-button'), 'check', ' · F7'),
    writingAction(toolbar.querySelector('#dictionary-button'), 'book'), divider(),
    writingAction(toolbar.querySelector('.analysis-toolbar-button'), 'chart', ' · F8'), divider(),
    revision, shortcut('add-comment', 'Kommentar', 'comment'));
  const page = toolbar.querySelector('.page-view-toggle');
  page.classList.add('writing-action');
  page.prepend(icon('file'));
  page.title = t('Seitenansicht');
  view.append(shortcut('navigation-toggle', 'Navigation', 'leftPane'),
    shortcut('inspector-toggle', 'Kapitelnotizen', 'rightPane'), divider(), page,
    shortcut('split-editor-button', 'Geteilter Editor', 'board'), divider(),
    shortcut('workspace-zoom', 'Zoom', 'search'), shortcut('theme-toggle', 'Farbschema', 'sun'));

  const manuscript = document.getElementById('manuscript-view');
  const blockedInDual = new Set(['navigation-toggle', 'inspector-toggle', 'split-editor-button']);
  function available(source) {
    return source && (source.id === 'theme-toggle' || !source.hidden) && !source.inert && !(blockedInDual.has(source.id)
      && manuscript.matches('.analysis-dual, .review-dual, .scrapped-dual'));
  }
  function sync() {
    for (const [id, control] of shortcuts) {
      const source = document.getElementById(id);
      control.hidden = !available(source);
      if (!source) continue;
      control.disabled = source.disabled || source.getAttribute('aria-disabled') === 'true';
      for (const key of ['aria-pressed', 'aria-expanded', 'aria-controls']) {
        const value = source.getAttribute(key);
        if (value === null) control.removeAttribute(key);
        else control.setAttribute(key, value);
      }
    }
  }
  const state = new MutationObserver(sync);
  function bindSources() {
    state.disconnect();
    state.observe(manuscript, { attributes: true, attributeFilter: ['class'] });
    for (const id of shortcuts.keys()) {
      const source = document.getElementById(id);
      if (source) state.observe(source, { attributes: true, attributeFilter: [
        'aria-expanded', 'aria-pressed', 'aria-controls', 'aria-disabled', 'disabled', 'hidden', 'inert',
      ] });
    }
    sync();
  }
  const replacement = new MutationObserver(bindSources);
  replacement.observe(scenes, { childList: true });
  replacement.observe(annotations, { childList: true });
  bindSources();
}

function installDisclosures(toolbar, scenes) {
  let current;
  function close(restore = false) {
    if (!current) return;
    const { trigger, panel } = current;
    current = null;
    trigger.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
  }
  function position() {
    if (!current) return;
    const { trigger, panel } = current;
    if (!trigger.getClientRects().length) return close();
    const rect = trigger.getBoundingClientRect();
    const top = Math.min(rect.bottom + 5, Math.max(8, window.innerHeight - 130));
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - panel.offsetWidth - 8));
    panel.style.left = left + 'px';
    panel.style.top = top + 'px';
    panel.style.maxHeight = Math.max(0, window.innerHeight - top - 8) + 'px';
  }
  function items() {
    return [...current.panel.querySelectorAll('button:enabled, select:enabled')].filter(item => item.getClientRects().length);
  }
  function open(trigger, keyboard) {
    close();
    const panel = document.getElementById(trigger.getAttribute('aria-controls'));
    current = { trigger, panel };
    trigger.setAttribute('aria-expanded', 'true');
    panel.hidden = false;
    position();
    if (current && keyboard) items()[0]?.focus({ preventScroll: true });
  }
  function dismiss(event) {
    if (current && !current.trigger.contains(event.target) && !current.panel.contains(event.target)) close();
  }
  document.addEventListener('pointerdown', dismiss, true);
  document.addEventListener('focusin', dismiss, true);
  window.addEventListener('resize', position);
  window.addEventListener('keydown', event => {
    if (!current || event.key !== 'Escape' || !plainKey(event)) return;
    if (event.target.tagName === 'SELECT' && window.CSS?.supports('selector(select:open)') &&
        event.target.matches(':open')) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  }, true);
  toolbar.addEventListener('keydown', event => {
    if (!plainKey(event) || event.target.matches('select')) return;
    if (event.target.matches('.writing-trigger') && event.key === 'ArrowDown') {
      event.preventDefault();
      open(event.target, true);
      return;
    }
    if (!current?.panel.contains(event.target)) return;
    const list = items(), index = list.indexOf(event.target);
    const next = {
      ArrowDown: (index + 1) % list.length, ArrowUp: (index + list.length - 1) % list.length,
      Home: 0, End: list.length - 1,
    }[event.key];
    if (!list[next]) return;
    event.preventDefault();
    list[next].focus();
  });
  toolbar.addEventListener('mousedown', event => {
    if (event.target.closest('button')) event.preventDefault();
  });
  toolbar.addEventListener('click', event => {
    const trigger = event.target.closest('.writing-trigger');
    if (trigger && current?.trigger !== trigger) open(trigger, !event.detail);
    else if (event.target.closest('button')) close(current?.panel.contains(document.activeElement));
  });
  toolbar.addEventListener('change', event => {
    if (current?.panel.contains(event.target)) close();
  });
  const visibility = new MutationObserver(() => {
    if (toolbar.hidden || toolbar.inert || toolbar.closest('[inert]') ||
        document.body.matches('.library-open, .focus-mode') || !current?.trigger.isConnected) close();
  });
  visibility.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  visibility.observe(toolbar, { attributes: true, attributeFilter: ['hidden', 'inert'] });
  visibility.observe(toolbar.closest('main'), { attributes: true, attributeFilter: ['inert'] });
  new MutationObserver(() => close()).observe(scenes, { childList: true });
  return { position };
}

/** Mount once, after all editor commands and the workspace shell have bound their controls. */
export function installWritingTools({ toolbar, openLayout }) {
  toolbar.classList.add('writing-tools');
  const panels = installTabs(toolbar, toolbar.querySelector('.format-controls'));
  installActions(toolbar, panels);
  const arrange = installFormatting(panels.write, openLayout);
  const menus = installDisclosures(toolbar, panels.scenes);
  function resize() {
    const width = toolbar.clientWidth;
    if (!width) return;
    const focused = toolbar.contains(document.activeElement) ? document.activeElement : null;
    for (const [name, threshold] of Object.entries({
      reduced: 1100, compact: 1000, condensed: 910, narrow: 680, small: 595, mini: 480,
    })) toolbar.classList.toggle('writing-' + name, width < threshold);
    arrange(width, focused);
    menus.position();
  }
  new ResizeObserver(resize).observe(toolbar);
  resize();
}
