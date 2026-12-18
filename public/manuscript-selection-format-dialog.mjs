import { fonts } from './font-catalog.mjs';
import { registerTranslation,t as translate,uiLanguage } from './i18n.mjs';

const t = (de,en) => { registerTranslation(de,en); return translate(de); };

export const manuscriptFormatTitle = () => t('Auswahl formatieren', 'Format selection');

const alignments = () => [
  ['left', t('Linksbündig', 'Left')],
  ['center', t('Zentriert', 'Center')],
  ['right', t('Rechtsbündig', 'Right')],
  ['justify', t('Blocksatz', 'Justified')],
];

export function showManuscriptFormatForm(container, { mode, sceneCount, summary, apply, cancel }) {
  const document = container.ownerDocument;
  const form = document.createElement('form');
  form.className = 'modal-form manuscript-format-form';
  const create = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const scope = mode === 'book' ? t('Buchansicht', 'Book view') : t('Kapitelansicht', 'Chapter view');
  const scenes = sceneCount === 1 ? t('1 Szene', '1 scene') : uiLanguage() === 'en' ? `${sceneCount} scenes` : `${sceneCount} Szenen`;
  form.append(create('p', `${scope} · ${scenes}`, 'helper'));
  const unchanged = t('Unverändert lassen', 'Leave unchanged');
  const inputs = {};
  const fieldLabels = {
    fontFamily: t('Schriftart', 'Font family'),
    fontSize: t('Schriftgröße (pt)', 'Font size (pt)'),
    alignment: t('Ausrichtung', 'Alignment'),
    lineHeight: t('Zeilenabstand', 'Line spacing'),
  };
  const alignmentLabels = alignments();
  const options = {
    fontFamily: fonts.map(font => [font, font]),
    alignment: alignmentLabels,
    lineHeight: [[1, '1'], [1.5, t('1,5', '1.5')], [2, '2']],
  };

  for (const [key, label] of Object.entries(fieldLabels)) {
    const row = create('div', undefined, 'manuscript-format-field');
    const caption = create('label', label);
    const control = create(key === 'fontSize' ? 'input' : 'select');
    control.name = key;
    control.id = `manuscript-format-${key}`;
    caption.htmlFor = control.id;
    if (key === 'fontSize') {
      control.type = 'number';
      control.min = '6';
      control.max = '72';
      control.step = 'any';
      control.placeholder = unchanged;
    } else {
      for (const [value, text] of [['', unchanged], ...options[key]]) {
        const option = create('option', text);
        option.value = value;
        control.append(option);
      }
    }
    const currentValue = summary?.[key];
    control.disabled = currentValue?.state === 'empty';
    const valueLabel = options[key]?.find(([value]) => value === currentValue?.value)?.[1] ?? currentValue?.value;
    const summaryText = currentValue?.state === 'mixed' ? t('Gemischt', 'Mixed')
      : currentValue?.state === 'empty' ? t('Nicht anwendbar', 'Unavailable')
      : valueLabel ?? t('Projekt- oder Absatzstandard', 'Project or paragraph default');
    const current = create('small', `${t('Aktuell', 'Current')} · ${summaryText}`, 'helper');
    current.id = `${control.id}-current`;
    control.setAttribute('aria-describedby', current.id);
    row.append(caption, control, current);
    inputs[key] = control;
    form.append(row);
  }

  const status = create('p', '', 'helper');
  status.setAttribute('role', 'status');
  status.hidden = true;
  const actions = create('div', undefined, 'modal-actions');
  const cancelButton = create('button', t('Abbrechen', 'Cancel'), 'quiet-button');
  const applyButton = create('button', t('Anwenden', 'Apply'), 'primary-button');
  cancelButton.type = 'button';
  applyButton.type = 'submit';
  applyButton.disabled = true;
  actions.append(cancelButton, applyButton);
  form.append(status, actions);
  container.append(form);

  const controller = new AbortController();
  const updateStatus = (message) => {
    status.textContent = message;
    status.hidden = !message;
  };
  let applying = false;
  function refresh() {
    applyButton.disabled = applying || !Object.values(inputs).some(input => input.value !== '');
  }
  form.addEventListener('input', refresh);
  cancelButton.addEventListener('click', cancel);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (applying || !form.reportValidity() || controller.signal.aborted) return;
    const setters = {};
    for (const [key, control] of Object.entries(inputs)) {
      if (control.value !== '') setters[key] = key === 'fontSize' || key === 'lineHeight' ? Number(control.value) : control.value;
    }
    if (!Object.keys(setters).length) return;
    applying = true;
    refresh();
    for (const control of Object.values(inputs)) control.disabled = true;
    updateStatus(t('Formatierung wird vorbereitet …', 'Preparing formatting …'));
    try {
      await apply(setters, controller.signal, updateStatus);
    } catch (error) {
      if (!controller.signal.aborted) {
        updateStatus(t('Die Formatierung konnte nicht angewendet werden.', 'Formatting could not be applied.'));
        console.error('Manuscript formatting failed', error?.name);
      }
    } finally {
      applying = false;
      for (const [key, control] of Object.entries(inputs)) control.disabled = summary?.[key]?.state === 'empty';
      if (!controller.signal.aborted) refresh();
    }
  });

  return () => controller.abort();
}
