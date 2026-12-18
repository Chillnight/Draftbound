import { exportFilenameStem } from './export-filename.mjs';

export const MANUSCRIPT_PROFILE = 'manuscript';
export const MANUSCRIPT_LIMITS = Object.freeze({
  lines: Object.freeze({ min: 24, max: 36, standard: 30 }),
  columns: Object.freeze({ min: 50, max: 70, standard: 60 }),
});
export const DOCX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const MANUSCRIPT_FONT = 'Courier New';
export const MANUSCRIPT_FONT_SIZE = 12;
export const MANUSCRIPT_DEFAULT_ALIGNMENT = 'left';

export function manuscriptFilename(title) {
  return `${exportFilenameStem(title)}-Normseite.docx`;
}

// The HTTP boundary parses GET query values before calling this typed contract.
export function manuscriptDimensions(format, options) {
  const { profile, lines, columns, alignment = MANUSCRIPT_DEFAULT_ALIGNMENT, trim, bookParagraphs } = options;
  if (profile === undefined && lines === undefined && columns === undefined && options.alignment === undefined) return null;
  if (profile !== MANUSCRIPT_PROFILE || format !== 'docx') {
    throw new Error('Das Normseitenlayout ist nur für DOCX verfügbar.');
  }
  if (trim !== undefined || bookParagraphs !== undefined) {
    throw new Error('Die Normseite hat ein eigenes Seiten- und Absatzlayout.');
  }
  for (const [value, limit] of [[lines, MANUSCRIPT_LIMITS.lines], [columns, MANUSCRIPT_LIMITS.columns]]) {
    if (!Number.isInteger(value) || value < limit.min || value > limit.max) {
      throw new Error('Ungültige Zeilen- oder Zeichenzahl für die Normseite.');
    }
  }
  if (alignment !== 'justify' && alignment !== 'left') {
    throw new Error('Ungültige Ausrichtung für die Normseite.');
  }
  return { lines, columns, alignment };
}

export function manuscriptPage({ lines, columns }) {
  const width = 11906, height = 16838;
  // Courier New has an advance width of 1229/2048 em. Allow 6 twips for layout rounding.
  const textWidth = Math.ceil(columns * MANUSCRIPT_FONT_SIZE * 20 * 1229 / 2048) + 6;
  const textHeight = 14412;
  const left = Math.floor((width - textWidth) / 2), top = (height - textHeight) / 2;
  return {
    width, height,
    margins: { left, right: width - textWidth - left, top, bottom: top },
    linePitch: Math.floor(14400 / lines),
  };
}
