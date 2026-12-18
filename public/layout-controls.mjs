import { DOCUMENT_LAYOUTS, normalizeTrim } from './document-layout.mjs';
import { registerTranslation, t } from './i18n.mjs';
for (const pair of [
  ['Dokumentlayout', 'Document layout'],
  ['A4 – Dokument / Manuskript', 'A4 – Document / manuscript'],
  ['Buch – Buchformat', 'Book – Book size'],
  ['Buchformat', 'Book size'],
  ['Exportlayout', 'Export layout'],
  ['Projektlayout verwenden', 'Use project layout'],
])
  registerTranslation(...pair);
for (const profile of Object.values(DOCUMENT_LAYOUTS)) registerTranslation(profile.labelDE, profile.labelEN);
export function layoutOptions() {
  return Object.fromEntries(Object.entries(DOCUMENT_LAYOUTS).map(([id, p]) => [id, t(p.labelDE)]));
}
export function layoutFields(form, field, initial = 'a5') {
  const value = normalizeTrim(initial),
    profile = field(form, t('Dokumentlayout'), 'select', value === 'a4' ? 'a4' : 'book', {
      a4: t('A4 – Dokument / Manuskript'),
      book: t('Buch – Buchformat'),
    });
  profile.dataset.layoutProfile = 'true';
  const book = field(
    form,
    t('Buchformat'),
    'select',
    value === 'a4' ? 'a5' : value,
    Object.fromEntries(Object.entries(layoutOptions()).filter(([id]) => id !== 'a4'))
  );
  book.dataset.bookFormat = 'true';
  const refresh = () => {
    book.closest('label').hidden = profile.value !== 'book';
  };
  profile.addEventListener('change', refresh);
  refresh();
  return { profile, book, value: () => (profile.value === 'a4' ? 'a4' : book.value) };
}
