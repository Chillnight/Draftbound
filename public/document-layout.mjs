export const DOCUMENT_LAYOUTS = Object.freeze({
  a4: Object.freeze({
    widthMm: 210,
    heightMm: 297,
    margins: Object.freeze({ top: 25, right: 25, bottom: 25, left: 25 }),
    labelDE: 'A4 · Dokument / Manuskript',
    labelEN: 'A4 · Document / manuscript',
  }),
  a5: Object.freeze({
    widthMm: 148,
    heightMm: 210,
    margins: Object.freeze({ top: 20, right: 18, bottom: 22, left: 20 }),
    labelDE: 'A5 · 148 × 210 mm',
    labelEN: 'A5 · 148 × 210 mm',
  }),
  paperback: Object.freeze({
    widthMm: 127,
    heightMm: 203,
    margins: Object.freeze({ top: 18, right: 16, bottom: 20, left: 18 }),
    labelDE: 'Taschenbuch · 127 × 203 mm',
    labelEN: 'Paperback · 127 × 203 mm',
  }),
});

export function normalizeTrim(value) {
  return Object.hasOwn(DOCUMENT_LAYOUTS, value) ? value : 'a5';
}

export function documentLayout(trim = 'a5') {
  return DOCUMENT_LAYOUTS[normalizeTrim(trim)];
}
