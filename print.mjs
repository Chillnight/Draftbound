import { bookStructureCss, xml, renderChapterHeading, renderHtmlFlow } from './export.mjs';
import { bookImageCss } from './export-images.mjs';
import { exportTypographyOptions, prepareTypographyProjection } from './export-typography.mjs';
import { exportEditorSettings } from './project.mjs';
import { bookProjection } from './book-projection.mjs';
import { documentLayout, normalizeTrim } from './public/document-layout.mjs';

export function printHtml(sourceProject, options = {}) {
  if (typeof options?.trim === 'string') sourceProject = { ...sourceProject, trim: normalizeTrim(options.trim) };
  const profile = documentLayout(sourceProject.trim);
  const typography = exportTypographyOptions(sourceProject, 'print', options.orthos);
  const project = prepareTypographyProjection(bookProjection(sourceProject), typography, 'print');
  const settings = exportEditorSettings(project.editorSettings, options.bookParagraphs);
  const indent = settings.paragraphMode === 'book' ? settings.firstLineIndent : 0;
  const paragraphAlignment = settings.paragraphMode === 'book' ? 'justify' : 'left';
  const defaults = { fontFamily: project.font, fontSize: settings.fontSize };
  const chapters = project.chapters.map(chapter => {
    const blocks = renderHtmlFlow(chapter.blocks, '<br>', '<br>', defaults, undefined, undefined, profile.heightMm - profile.margins.top - profile.margins.bottom - 3);
    return `<section class="chapter">${project.compileSettings?.chapterHeadings === false ? '' : renderChapterHeading(chapter)}${blocks}</section>`;
  }).join('');
  const layout = `--font-size:${settings.fontSize}pt;--line-height:${settings.lineHeight};--paragraph-spacing:${settings.paragraphSpacing}pt;--first-line-indent:${indent}mm;--paragraph-alignment:${paragraphAlignment}`;
  const margin = `margin:${profile.margins.top}mm ${profile.margins.right}mm ${profile.margins.bottom}mm ${profile.margins.left}mm`;
  const pageName = normalizeTrim(project.trim) === 'paperback' ? ' paperback' : '';
  const leftRightMargins =
    `@page${pageName}:left{margin-left:${profile.margins.right}mm;margin-right:${profile.margins.left}mm}` +
    `@page${pageName}:right{margin-left:${profile.margins.left}mm;margin-right:${profile.margins.right}mm}`;
  const pageStyle = `@page${pageName}{size:${profile.widthMm}mm ${profile.heightMm}mm;${margin}}${leftRightMargins}`;
  const nonce = options?.styleNonce ? ` nonce="${xml(options.styleNonce)}"` : '';
  return `<!doctype html><html lang="${xml(project.language)}"><head><meta charset="utf-8"><title>${xml(project.title)}</title><link rel="stylesheet" href="/fonts.css"><link rel="stylesheet" href="/print.css"><style${nonce}>${pageStyle}${bookImageCss}${bookStructureCss}.chapter p,.chapter blockquote{widows:2;orphans:2;hyphens:manual}</style></head><body data-breaks="${project.compileSettings?.pageBreaks !== false}" data-font="${xml(project.font)}" data-trim="${normalizeTrim(project.trim)}" style="${layout}">${project.compileSettings?.titlePage === false ? '' : `<section class="title-page"><h1>${xml(project.displayTitle ?? project.title)}</h1><p>${xml(project.author)}</p></section>`}${chapters}</body></html>`;
}

export function makePrintDocument(project, options = {}) {
  return printHtml(project, options);
}
