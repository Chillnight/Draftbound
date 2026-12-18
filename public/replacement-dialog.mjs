import { planReplacements, previewIsCurrent, prepareReplacements, PREVIEW_LIMIT } from './manuscript-replace.mjs';

const PAGE_SIZE = 25;

/** Keep the only editable choices in the dialog. No writes occur before confirmation. */
export function showReplacementDialog({ owner, body, initialQuery, options, optionLabels, current, onApply, close, tr,
  workBudget, memoryMessage }) {
  const doc = body.ownerDocument;
  function element(tag, text = '', className = '') {
    const item = doc.createElement(tag);
    item.textContent = text;
    item.className = className;
    return item;
  }
  function button(text, action, className = '') {
    const control = element('button', text, className);
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }
  const form = element('form', '', 'modal-form replace-form');
  const field = (label, value, id) => {
    const host = element('label', label), input = element('input');
    input.type = 'text';
    input.id = id;
    input.autocomplete = 'off';
    input.maxLength = 10000;
    input.value = value;
    host.append(input);
    form.append(host);
    return input;
  };
  form.append(element('p', tr('Durchsucht alle Szenen im Projekt, auch vom Export ausgeschlossene. Titel, Bilder und Notizen bleiben erhalten.',
    'Searches every scene in this project, including scenes excluded from export. Titles, images and notes are preserved.'), 'helper'));
  const query = field(tr('Suchen nach', 'Find'), initialQuery, 'replace-query');
  const replacement = field(tr('Ersetzen durch', 'Replace with'), '', 'replace-value');
  replacement.placeholder = tr('Leer lassen zum Löschen', 'Leave empty to delete');
  const toggles = element('div', '', 'replace-filters');
  const filters = { ...options };
  for (const [key, de, en] of optionLabels) {
    const label = element('label'), box = element('input');
    box.type = 'checkbox';
    box.checked = !!filters[key];
    box.addEventListener('input', () => { filters[key] = box.checked; });
    label.append(box, tr(de, en));
    toggles.append(label);
  }
  const status = element('p', '', 'helper');
  status.setAttribute('role', 'status');
  const preview = button(tr('Vorschau', 'Preview'), scan);
  preview.id = 'replace-preview';
  const commit = button('', apply, 'primary-button');
  commit.id = 'replace-apply';
  const cancel = button(tr('Abbrechen', 'Cancel'), () => { reset(); close(); });
  const actions = element('div', '', 'replace-actions');
  const rows = element('div', '', 'replace-results');
  const controls = element('div', '', 'replace-actions');
  const back = button(tr('Zurück', 'Previous'), () => { page--; render(); });
  const next = button(tr('Weiter', 'Next'), () => { page++; render(); });
  const range = element('span');
  const all = button('', () => {
    if (omitted.size) omitted.clear();
    else plan.rows.forEach((_, i) => omitted.add(i));
    render();
  });
  controls.append(all, back, range, next);
  actions.append(cancel, preview, commit);
  form.append(toggles, actions, status, controls, rows);
  body.append(form);

  let page = 0, plan, task, busy = false;
  const omitted = new Set();
  const shown = () => body.contains(form) && !!form.closest('dialog[open]');
  const stale = tr('Der Text hat sich geändert. Öffne die Vorschau erneut.', 'The text changed. Open the preview again.');
  function reset() {
    task?.abort();
    task = undefined;
    plan = undefined;
    omitted.clear();
    page = 0;
    rows.replaceChildren();
    controls.hidden = true;
    commit.disabled = true;
    commit.textContent = tr('Ersetzen', 'Replace');
    status.textContent = '';
  }
  function update() {
    const count = plan.rows.length - omitted.size;
    all.textContent = omitted.size ? tr('Alle auswählen', 'Select all') : tr('Alle abwählen', 'Deselect all');
    status.textContent = tr('Ausgewählt', 'Selected') + ' ' + count + ' / ' + plan.rows.length;
    commit.disabled = !count || busy;
    commit.textContent = (replacement.value ? tr('Ersetzen', 'Replace') : tr('Löschen', 'Delete')) + ' (' + count + ')';
  }
  function render() {
    rows.replaceChildren();
    controls.hidden = false;
    const start = page * PAGE_SIZE, end = Math.min(start + PAGE_SIZE, plan.rows.length);
    range.textContent = (start + 1) + '–' + end + ' / ' + plan.rows.length;
    back.disabled = page === 0;
    next.disabled = end === plan.rows.length;
    for (let i = start; i < end; i++) {
      const row = plan.rows[i];
      const label = element('label', '', 'replace-result'), check = element('input');
      check.type = 'checkbox';
      check.checked = !omitted.has(i);
      check.addEventListener('change', () => {
        if (check.checked) omitted.delete(i);
        else omitted.add(i);
        update();
      });
      const caption = element('span');
      caption.append(element('small', [row.chapter.title, row.scene.title, tr('Absatz', 'Paragraph') + ' ' + (row.index + 1)].filter(Boolean).join(' · ')));
      const sample = element('span');
      sample.append(row.text.slice(Math.max(0, row.start - 42), row.start),
        element('del', row.text.slice(row.start, row.end)), element('ins', plan.replacement),
        row.text.slice(row.end, row.end + 42));
      caption.append(sample);
      label.append(check, caption);
      rows.append(label);
    }
    rows.scrollTop = 0;
    update();
  }
  function failure(error) {
    reset();
    if (error?.code === 'E_EDITOR_MEMORY') { status.textContent = memoryMessage(); return; }
    status.textContent = error?.code === 'limit' ? tr('Mehr als ' + PREVIEW_LIMIT + ' Änderungen. Grenze die Suche ein.',
      'More than ' + PREVIEW_LIMIT + ' changes. Narrow your search.')
      : error?.code === 'size' ? tr('Die Ersetzung wäre zu groß.', 'This replacement is too large.')
      : error?.code === 'input' ? tr('Gib einen Suchtext ein.', 'Enter text to find.') : stale;
  }
  async function scan() {
    if (busy) return;
    reset();
    const controller = task = new AbortController();
    status.textContent = tr('Suche läuft …', 'Searching …');
    try {
      const result = await planReplacements(owner, query.value, replacement.value, filters, controller.signal, workBudget);
      if (task !== controller || !shown()) return;
      if (!current() || !previewIsCurrent(result, owner)) return failure();
      if (!result.rows.length) {
        status.textContent = tr('Keine Änderungen gefunden.', 'No changes found.');
        return;
      }
      plan = result;
      render();
    } catch (error) {
      if (task === controller && shown()) failure(error);
    }
  }
  async function apply() {
    if (busy || !plan || plan.rows.length === omitted.size) return;
    const chosen = plan;
    const valid = () => current() && shown() && plan === chosen && previewIsCurrent(chosen, owner);
    if (!valid()) return failure();
    busy = true;
    const enabled = [...form.querySelectorAll('input:enabled,button:enabled')].filter(item => item !== cancel);
    for (const control of enabled) control.disabled = true;
    try {
      const proposal = prepareReplacements(chosen, omitted, workBudget);
      const message = await onApply(proposal, valid);
      if (message && shown()) { reset(); status.textContent = message; }
    } catch (error) { if (shown()) failure(error); }
    finally {
      busy = false;
      for (const control of enabled) if (control !== commit) control.disabled = false;
    }
  }
  form.addEventListener('input', event => { if (!rows.contains(event.target)) reset(); });
  form.addEventListener('submit', event => { event.preventDefault(); void scan(); });
  form.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && [query, replacement].includes(event.target)) {
      event.preventDefault();
      void scan();
    }
  });
  form.closest('dialog').addEventListener('close', () => task?.abort(), { once: true });
  reset();
  if (initialQuery) replacement.focus();
  else query.focus();
}
