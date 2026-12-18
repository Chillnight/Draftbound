import { exportEditorSettings, normalizeEditorSettings } from './project.mjs';
import { exportTypographyOptions, prepareTypographyProjection } from './export-typography.mjs';
import fs from 'node:fs';
import { LIST_TYPES, blockFlow, blockTag, chapterTitleCss, isParagraphLineHeight } from './public/format-tools.mjs';
import { documentLayout, normalizeTrim } from './public/document-layout.mjs';
import { projectManuscriptHeadings } from './public/manuscript-outline.mjs';
import { DOCX_MEDIA_TYPE, MANUSCRIPT_FONT, MANUSCRIPT_FONT_SIZE, manuscriptDimensions, manuscriptPage } from './public/manuscript-layout.mjs';
import { bookProjection, publishedChapters } from './book-projection.mjs';
import { fonts, fontPackages } from './fonts.mjs';
import { publicationMedia, bookImageCss, renderBookPicture, wordPictureNamespaces, wordImageRelationship, wordPictureParagraph } from './export-images.mjs';

export const xml = text => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const genericFamily = family => ['Arial', 'Calibri', 'Verdana', 'Trebuchet MS', 'Noto Sans'].includes(family) ? 'sans-serif' : 'serif';
const crcTable = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
export function crc32(bytes) { let crc = 0xffffffff; for (const b of bytes) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
export function zip(files) {
  const parts = [], central = []; let offset = 0;
  for (const [filename, text] of files) {
    const name = Buffer.from(filename), data = Buffer.isBuffer(text) ? text : Buffer.from(text), checksum = crc32(data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(33, 12);
    local.writeUInt32LE(checksum, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);
    const entry = Buffer.alloc(46); entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x800, 8); entry.writeUInt16LE(33, 14);
    entry.writeUInt32LE(checksum, 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(offset, 42);
    central.push(entry, name); offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
export function formatHtmlRuns(runs, lineBreak = '<br/>', defaults = {}) {
  return runs.map(run => {
    let text = run.text.split('\f').map(part => xml(part).replaceAll('\n', lineBreak))
      .join('<span class="manual-page-break"></span>&#8288;');
    if (run.script === 'super') text = `<sup>${text}</sup>`;
    if (run.script === 'sub') text = `<sub>${text}</sub>`;
    if (run.strike) text = `<s>${text}</s>`;
    if (run.underline) text = `<u>${text}</u>`;
    if (run.italic) text = `<em>${text}</em>`;
    if (run.bold === true) text = `<strong>${text}</strong>`;
    const styles = [];
    if (run.bold === false) styles.push('font-weight:normal');
    if (fonts.includes(run.fontFamily) && run.fontFamily !== defaults.fontFamily) styles.push(`font-family:${JSON.stringify(run.fontFamily)},${genericFamily(run.fontFamily)}`);
    if (typeof run.fontSize === 'number' && Number.isFinite(run.fontSize) && run.fontSize >= 6 && run.fontSize <= 72) styles.push(`font-size:${run.fontSize}pt`);
    if (styles.length) text = `<span style="${xml(styles.join(';'))}">${text}</span>`;
    return text;
  }).join('');
}
export function compileChapters(project) {
 return publishedChapters(project);
}

// Keep the editor's relative hierarchy in print, EPUB and Word. Word stores
// sizes in half-points, so round once after scaling the project font size.
const headingScales = [1.8, 1.8, 1.5, 1.3, 1.15, 1];
export const bookStructureCss = headingScales.map((scale, index) => {
  const style = index === 0 ? 'font-weight:400;margin:0 0 .55em' : 'font-weight:bold;margin:1.4em 0 .65em';
  return `.chapter h${index + 1}{font-size:${scale}em;text-align:left;line-height:1.25;break-after:avoid;max-width:100%;overflow-wrap:anywhere;${style}}`;
}).join('') +
  '.chapter p.scene-opening{text-indent:0}' +
  '.chapter blockquote{margin:.7em 6mm;padding-left:4mm;border-left:1.5pt solid currentColor;font-style:italic;text-indent:0;text-align:left}';

function bookHeadingStyles(fontSize) {
  return headingScales.map((scale, index) => {
    const level = index + 1;
    const id = index === 0 ? 'Chapter' : 'Subheading' + level;
    const points = fontSize * scale;
    const before = index === 0 ? 0 : Math.round(points * 1.4 * 20);
    const after = Math.round(points * (index === 0 ? 0.55 : 0.65) * 20);
    const spacing = `<w:spacing w:before="${before}" w:after="${after}" w:line="300" w:lineRule="auto"/>`;
    return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="Heading ${level}"/><w:basedOn w:val="Normal"/>` +
      `<w:pPr><w:keepNext/><w:keepLines/>${spacing}<w:ind w:firstLine="0"/><w:jc w:val="left"/><w:outlineLvl w:val="${index}"/></w:pPr>` +
      `<w:rPr>${index === 0 ? '' : '<w:b/>'}<w:sz w:val="${Math.round(points * 2)}"/></w:rPr></w:style>`;
  }).join('');
}

export function renderChapterHeading(chapter) {
 const styles = Object.entries(chapterTitleCss(chapter.titleFormat)).filter(([,value]) => value)
   .map(([property,value]) => property + ':' + value).join(';');
 return `<h1${styles ? ` style="${xml(styles)}"` : ''}>${xml(chapter.title)}</h1>`;
}

const safeIndentMm = block => typeof block?.indent === 'number' && Number.isFinite(block.indent) ? Math.max(0, Math.min(50, block.indent)) : 0;
const mmToTwips = value => Math.max(0, Math.round(Math.max(0, Math.min(50, Number(value) || 0)) * 1440 / 25.4));
function blockHtmlAttributes(block, hasNestedList = false) {
  const classes = [];
  if (block.sceneOpening) classes.push('scene-opening');
  if (['left', 'center', 'right', 'justify'].includes(block.align)) classes.push(`align-${block.align}`);
  if (block.ruleBelow === true) classes.push(hasNestedList ? 'rule-below-list-parent' : 'rule-below');
  const indent = safeIndentMm(block);
  const quoteBaseIndent = block.kind === 'quote' ? 6 : 0;
  const styles = [];
  if (indent > 0) styles.push(`margin-left:${indent + quoteBaseIndent}mm`);
  if (isParagraphLineHeight(block.lineHeight)) styles.push(`line-height:${block.lineHeight}`);
  return (classes.length ? ` class="${classes.join(' ')}"` : '') + (styles.length ? ` style="${styles.join(';')}"` : '');
}
export function renderHtmlFlow(blocks, lineBreak, emptyBlock = '', defaults = {}, blockIds, pictureSource = image => image.src, maxHeightMm) {
  const render = (nodes, parentLevel = -1) => nodes.map(node => {
    if (node.type === 'block') {
      const block = node.block;
      if (block.image) return renderBookPicture(block.image, pictureSource(block.image), xml, maxHeightMm);
      const id = blockIds?.get(block);
      const tag = blockTag(block);
      return `<${tag}${id ? ` id="${xml(id)}"` : ''}${blockHtmlAttributes(block)}>${formatHtmlRuns(block.runs, lineBreak, defaults) || emptyBlock}</${tag}>`;
    }
    const tag = node.list === 'number' ? 'ol' : 'ul';
    const items = node.items.map(item => {
      const block = item.block;
      const body = formatHtmlRuns(block.runs, lineBreak, defaults);
      const nested = render(item.children, node.level);
      const content = body || (nested ? '' : '&#160;');
      const boundary = nested && block.ruleBelow === true ? '<span class="paragraph-rule-line"></span>' : '';
      return `<li${blockHtmlAttributes(block, !!nested)}>${content}${boundary}${nested}</li>`;
    }).join('');
    const extraLevel = Math.max(0, node.level - parentLevel - 1);
    const offset = extraLevel ? ` style="margin-left:${extraLevel * 1.35}em"` : '';
    const start = node.listStart === undefined ? '' : ` start="${node.listStart}"`;
    const type = node.listFormat ? ` type="${LIST_TYPES[node.listFormat]}"` : '';
    return `<${tag}${start}${type}${offset}>${items}</${tag}>`;
  }).join('');
  return render(blockFlow(blocks));
}

function runText(block) {
  return (block?.runs || []).map(run => run.text).join('');
}

// Match the HTML marker styles. Roman counters fall back to decimal outside
// their representable range. Never allocate marker strings by input length.
function plainOrdinal(value, format) {
  if (!format || value <= 0) return String(value);
  let marker = '';
  if (format.endsWith('Roman')) {
    if (value > 3999) return String(value);
    for (const [amount, glyph] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
      [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
      marker += glyph.repeat(Math.floor(value / amount));
      value %= amount;
    }
  } else {
    while (value > 0) {
      value--;
      marker = String.fromCharCode(65 + value % 26) + marker;
      value = Math.floor(value / 26);
    }
  }
  return format.startsWith('lower') ? marker.toLowerCase() : marker;
}

/** Input contains only the publication fields of a validated batch. */
export function renderTextBatch({language,compileSettings,title,chapterTitle,blocks}, orthos) {
  const options = exportTypographyOptions({language,compileSettings},'txt',orthos);
  const projection = prepareTypographyProjection({
    title, chapters:[{title:chapterTitle,blocks}],
  },options,'txt');
  const chapter = projection.chapters[0];
  return {displayTitle:projection.displayTitle,heading:chapter.title,
    hasTextBlocks:chapter.blocks.some(block => !block.image), text:plainTextFlow(chapter.blocks)};
}

function plainTextFlow(blocks) {
  const render = nodes => nodes.map(node => {
    if (node.type === 'block') {
      const block = node.block, text = runText(block);
      const spaces = ' '.repeat(Math.min(20, Math.round(safeIndentMm(block) / 2.5)));
      return text.split('\n').map(line => `${spaces}${line}`).join('\n');
    }
    const prefix = '  '.repeat(node.level);
    return node.items.map((item, index) => {
      const block = item.block;
      const extra = ' '.repeat(Math.min(20, Math.round(safeIndentMm(block) / 2.5)));
      const marker = node.list === 'number' ? `${plainOrdinal((node.listStart ?? 1) + index, node.listFormat)}. ` : '• ';
      const contentPrefix = `${prefix}${extra}`;
      const text = runText(block).split('\n').map((line, lineIndex) => `${contentPrefix}${lineIndex ? '  ' : marker}${line}`).join('\n');
      const nested = render(item.children).join('\n');
      return [text, nested].filter(Boolean).join('\n');
    }).join('\n');
  });
  // An image is a real layout/list boundary, but contributes neither text nor
  // an extra blank paragraph. Retain intentional empty text paragraphs.
  return render(blockFlow(blocks).filter(node => !node.block?.image)).join('\n\n');
}

function epubChapterNavigation(chapter, href) {
  const headings = projectManuscriptHeadings([{ scenes: [{ blocks: chapter.blocks }] }]);
  const blockIds = new Map();
  const children = new Map();
  for (const [index, heading] of headings.entries()) {
    const id = `heading-${heading.blockIndex + 1}`;
    blockIds.set(chapter.blocks[heading.blockIndex], id);
    const siblings = children.get(heading.parentIndex) || [];
    siblings.push({ index, id, label: heading.label });
    children.set(heading.parentIndex, siblings);
  }
  const render = parent => {
    const siblings = children.get(parent);
    if (!siblings) return '';
    return `<ol>${siblings.map(({ index, id, label }) => `<li><a href="${href}#${id}">${xml(label)}</a>${render(index)}</li>`).join('')}</ol>`;
  };
  return { blockIds, link: `<li><a href="${href}">${xml(chapter.title)}</a>${render(null)}</li>` };
}

function epub(project, chapters) {
  const settings = normalizeEditorSettings(project.editorSettings);
  const indent = settings.paragraphMode === 'book' ? settings.firstLineIndent : 0;
  const paragraphAlignment = settings.paragraphMode === 'book' ? 'justify' : 'left';
  const language = xml(project.language), title = xml(project.title), author = xml(project.author);
  const page = (name, body) => `${declaration}<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${language}" lang="${language}"><head><title>${xml(name)}</title><meta charset="utf-8"/><link href="book.css" rel="stylesheet" type="text/css"/></head><body>${body}</body></html>`;
  const embeddedFonts = [], fontManifest = [];
  let fontCss = '';
  const usedFamilies = new Set([project.font || 'Georgia']);
  for (const chapter of chapters) {
    if (fonts.includes(chapter.titleFormat?.fontFamily)) usedFamilies.add(chapter.titleFormat.fontFamily);
    for (const block of chapter.blocks) for (const run of block.runs) if (fonts.includes(run.fontFamily)) usedFamilies.add(run.fontFamily);
  }
  for (const family of usedFamilies) {
    const fontPackage = fontPackages[family];
    if (!fontPackage) continue;
    for (const weight of [400, 700]) for (const style of ['normal', 'italic']) {
      const name = `${fontPackage}-latin-${weight}-${style}.woff2`;
      embeddedFonts.push([`OEBPS/fonts/${name}`, fs.readFileSync(new URL(`./public/fonts/${name}`, import.meta.url))]);
      fontManifest.push(`<item id="font-${fontPackage}-${weight}-${style}" href="fonts/${name}" media-type="font/woff2"/>`);
      fontCss += `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};src:url('fonts/${name}')} `;
    }
    embeddedFonts.push([`OEBPS/fonts/${fontPackage}-LICENSE.txt`, fs.readFileSync(new URL(`./public/fonts/${fontPackage}-LICENSE.txt`, import.meta.url))]);
  }
  const family = project.font || 'Georgia';
  const generic = genericFamily(family);
  const css = fontCss + `body{font-family:${JSON.stringify(family)},${generic};font-size:${settings.fontSize}pt;line-height:${settings.lineHeight};overflow-wrap:anywhere}.title h1,nav h1{text-align:center;font-weight:normal;margin:2em 0}p{margin:0 0 ${settings.paragraphSpacing}pt;text-indent:${indent}mm;white-space:pre-wrap;text-align:${paragraphAlignment};overflow-wrap:anywhere;hyphens:auto;widows:2;orphans:2}blockquote{white-space:pre-wrap;overflow-wrap:anywhere}ul,ol{margin:0 0 ${settings.paragraphSpacing}pt;padding-left:1.5em}li{margin:0;white-space:pre-wrap;text-align:left;overflow-wrap:anywhere}h1+p,h2+p,h3+p,h4+p,h5+p,h6+p,blockquote+p,section.chapter>p:first-child{text-indent:0}.align-left{text-align:left!important}.align-center{text-align:center!important}.align-right{text-align:right!important}.align-justify{text-align:justify!important}.title{text-align:center;padding-top:25%}.title p{text-indent:0;text-align:center;margin-top:3em}nav ol{padding-left:1.5em}nav li{margin:.7em 0}` + bookStructureCss;
  const defaults = { fontFamily: family, fontSize: settings.fontSize };
  const links = [];
  const media = publicationMedia();
  const entries = chapters.map((chapter, index) => {
    const chapterId = `chapter-${index + 1}`;
    const href = `${chapterId}.xhtml`;
    const { blockIds, link } = epubChapterNavigation(chapter, href);
    links.push(link);
    const heading = project.compileSettings?.chapterHeadings === false ? '' : renderChapterHeading(chapter);
    const flow = renderHtmlFlow(chapter.blocks, '<br/>', '&#160;', defaults, blockIds, image => media.resolve(image).path);
    return [href, page(chapter.title, `<section class="chapter" epub:type="chapter" id="${chapterId}">${heading}${flow}</section>`)];
  });
  const nav = page('Inhaltsverzeichnis', `<nav epub:type="toc" id="toc"><h1>Inhaltsverzeichnis</h1><ol>${links.join('')}</ol></nav>`);
  const opf = `${declaration}<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">urn:uuid:${xml(project.id)}</dc:identifier><dc:title>${title}</dc:title><dc:language>${language}</dc:language>${project.author ? `<dc:creator>${author}</dc:creator>` : ''}<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="title" href="title.xhtml" media-type="application/xhtml+xml"/><item id="css" href="book.css" media-type="text/css"/>${fontManifest.join('')}${media.assets().map(asset => `<item id="${asset.id}" href="${asset.path}" media-type="${asset.mime}"/>`).join('')}${chapters.map((_, i) => `<item id="c${i + 1}" href="chapter-${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${project.compileSettings?.titlePage===false?'':'<itemref idref="title"/>'}${chapters.map((_, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`;
  return zip([
    ['mimetype', 'application/epub+zip'],
    ['META-INF/container.xml', `${declaration}<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`],
    ['OEBPS/content.opf', opf], ['OEBPS/book.css', css + bookImageCss + `li{line-height:${settings.lineHeight}}.manual-page-break{display:block;height:1px;page-break-after:always;break-after:page}.rule-below,.rule-below-list-parent>.paragraph-rule-line{border-bottom:.5pt solid currentColor}.paragraph-rule-line{display:block}`], ['OEBPS/nav.xhtml', nav],
    ['OEBPS/title.xhtml', page(project.title, `<section class="title" epub:type="titlepage"><h1>${xml(project.displayTitle ?? project.title)}</h1><p>${author || '&#160;'}</p></section>`)],
    ...entries.map(([name, data]) => [`OEBPS/${name}`, data]), ...embeddedFonts,
    ...media.assets().map(asset => ['OEBPS/' + asset.path, asset.data])
  ]);
}
function wordRuns(runs, fixedTypography) {
  return runs.map(run => {
    const family = !fixedTypography && fonts.includes(run.fontFamily) ? `<w:rFonts w:ascii="${xml(run.fontFamily)}" w:hAnsi="${xml(run.fontFamily)}" w:eastAsia="${xml(run.fontFamily)}" w:cs="${xml(run.fontFamily)}"/>` : '';
    const size = !fixedTypography && typeof run.fontSize === 'number' && Number.isFinite(run.fontSize) && run.fontSize >= 6 && run.fontSize <= 72 ? `<w:sz w:val="${Math.round(run.fontSize * 2)}"/>` : '';
    const weight = run.bold === true ? '<w:b/>' : run.bold === false ? '<w:b w:val="0"/>' : '';
    const properties = `${family}${size}${weight}${run.italic ? '<w:i/>' : ''}${run.strike ? '<w:strike/>' : ''}${run.underline ? '<w:u w:val="single"/>' : ''}${run.script ? `<w:vertAlign w:val="${run.script === 'super' ? 'superscript' : 'subscript'}"/>` : ''}`;
    const text = run.text.split('\f').map(page =>
      page.split('\n').map(part => `<w:t xml:space="preserve">${xml(part)}</w:t>`).join('<w:br/>')
    ).join('<w:br w:type="page"/>');
    return `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ''}${text}</w:r>`;
  }).join('');
}
function listNodesIn(flow, output = []) {
  for (const node of flow) {
    if (node.type !== 'list') continue;
    output.push(node);
    for (const item of node.items) listNodesIn(item.children, output);
  }
  return output;
}
function numberingXml(nodes, markerFont = 'Arial') {
  const formats = [...new Set(['bullet', 'decimal', ...nodes.map(node => node.listFormat ?? 'decimal')])];
  const abstract = formats.map((format, abstractId) => {
    const levels = Array.from({ length: 9 }, (_, level) => {
      const left = 720 + level * 360;
      const marker = ['•', '◦', '▪'][level % 3];
      const text = format === 'bullet' ? marker : `%${level + 1}.`;
      const font = format === 'bullet' ? `<w:rPr><w:rFonts w:ascii="${markerFont}" w:hAnsi="${markerFont}"/></w:rPr>` : '';
      return `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:tabs><w:tab w:val="num" w:pos="${left}"/></w:tabs><w:ind w:left="${left}" w:hanging="360"/></w:pPr>${font}</w:lvl>`;
    }).join('');
    return `<w:abstractNum w:abstractNumId="${abstractId}"><w:multiLevelType w:val="multilevel"/>${levels}</w:abstractNum>`;
  }).join('');
  const instances = nodes.map(node => {
    const abstractId = node.list === 'number' ? formats.indexOf(node.listFormat ?? 'decimal') : 0;
    const override = node.list === 'number'
      ? `<w:lvlOverride w:ilvl="${node.level}"><w:startOverride w:val="${node.listStart ?? 1}"/></w:lvlOverride>`
      : '';
    return `<w:num w:numId="${node.numId}"><w:abstractNumId w:val="${abstractId}"/>${override}</w:num>`;
  }).join('');
  return `${declaration}<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${abstract}${instances}</w:numbering>`;
}

function manuscriptStyles(namespace, language, { linePitch, alignment }) {
  const font = MANUSCRIPT_FONT, size = MANUSCRIPT_FONT_SIZE * 2;
  const run = `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/><w:lang w:val="${xml(language)}"/></w:rPr>`;
  const spacing = `<w:spacing w:before="0" w:after="0" w:beforeAutospacing="0" w:afterAutospacing="0" w:line="${linePitch}" w:lineRule="exact"/>`;
  const paragraph = `<w:pPr><w:widowControl w:val="0"/><w:suppressAutoHyphens/><w:autoSpaceDE w:val="0"/><w:autoSpaceDN w:val="0"/><w:snapToGrid w:val="0"/>${spacing}<w:jc w:val="${alignment === 'justify' ? 'both' : 'left'}"/></w:pPr>`;
  const defaults = `<w:docDefaults><w:rPrDefault>${run}</w:rPrDefault><w:pPrDefault>${paragraph}</w:pPrDefault></w:docDefaults>`;
  const regular = '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>';
  const style = (id, name, properties) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/>${properties}</w:style>`;
  const headings = [1, 2, 3, 4, 5, 6].map(level => style(level === 1 ? 'Chapter' : `Subheading${level}`, `Heading ${level}`,
    `<w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/></w:rPr>`)).join('');
  return `${declaration}<w:styles xmlns:w="${namespace}">${defaults}${regular}${headings}${style('Quote', 'Quote', '')}${style('Footer', 'Footer', '<w:pPr><w:jc w:val="center"/></w:pPr>')}</w:styles>`;
}

const pageBreakBefore = '<w:pageBreakBefore/>';
function takePageBreak(state) {
  if (!state.pageBreakBefore) return '';
  state.pageBreakBefore = false;
  return pageBreakBefore;
}

function docx(project, chapters, manuscriptProfile) {
  const manuscript = manuscriptProfile && { ...manuscriptPage(manuscriptProfile), alignment: manuscriptProfile.alignment };
  const settings = normalizeEditorSettings(project.editorSettings);
  const indent = !manuscript && settings.paragraphMode === 'book' ? Math.round(settings.firstLineIndent * 1440 / 25.4) : 0;
  const paragraphAlignment = settings.paragraphMode === 'book' ? 'justify' : 'left';
  const after = Math.round(settings.paragraphSpacing * 20), line = Math.round(settings.lineHeight * 240);
  const paragraphLineSpacing = block => !manuscript && isParagraphLineHeight(block.lineHeight)
    ? `<w:spacing w:after="${after}" w:line="${Math.round(block.lineHeight * 240)}" w:lineRule="auto"/>`
    : '';
  const border = 'w:val="single" w:sz="4" w:space="1" w:color="auto"';
  function paragraphRule(block) {
    if (manuscript) return '';
    const side = block.kind === 'quote' ? '<w:left w:val="single" w:sz="12" w:space="11" w:color="auto"/>' : '';
    const bottom = block.ruleBelow === true ? `<w:bottom ${border}/><w:between ${border}/>` : '';
    return side || bottom ? `<w:pBdr>${side}${bottom}</w:pBdr>` : '';
  }
  const fontSize = Math.round(settings.fontSize * 2);
  // Match the 6 mm margin, 4 mm padding and 1.5 pt rule of a printed quote.
  const quoteLeft = mmToTwips(10) + 30;
  const quoteStyle = '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/>' +
    `<w:pPr><w:spacing w:after="${after}" w:line="${line}" w:lineRule="auto"/>` +
    `<w:ind w:left="${quoteLeft}" w:right="${mmToTwips(6)}" w:firstLine="0"/><w:jc w:val="left"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>`;
  const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', rel = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const layout = documentLayout(project.trim);
  const toTwips = mm => Math.round(mm * 1440 / 25.4);
  const dimensions = manuscript ? [manuscript.width, manuscript.height] : [toTwips(layout.widthMm), toTwips(layout.heightMm)];
  const margins = manuscript?.margins ?? Object.fromEntries(Object.entries(layout.margins).map(([key, value]) => [key, toTwips(value)]));
  const media = publicationMedia(), printableArea = { width: dimensions[0] - margins.left - margins.right, height: dimensions[1] - margins.top - margins.bottom };
  let drawingId = 0;
  const p = (text, style, startPage = false) => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${startPage ? pageBreakBefore : ''}</w:pPr><w:r><w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
  const pagebreak = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  const chapterFlows = chapters.map(chapter => blockFlow(chapter.blocks));
  const numberingNodes = listNodesIn(chapterFlows.flat());
  numberingNodes.forEach((node, index) => { node.numId = index + 1; });
  function renderDocxFlow(flow, state) {
    return flow.map(node => {
      if (node.type === 'list') {
        const listLeft = 720 + node.level * 360;
        const paragraphs = node.items.map(item => {
          const block = item.block, left = listLeft + (manuscript ? 0 : mmToTwips(safeIndentMm(block)));
          const align = !manuscript && block.align ? `<w:jc w:val="${block.align === 'justify' ? 'both' : block.align}"/>` : '';
          const properties = `<w:pPr>${takePageBreak(state)}<w:numPr><w:ilvl w:val="${node.level}"/><w:numId w:val="${node.numId}"/></w:numPr>${paragraphRule(block)}${paragraphLineSpacing(block)}<w:ind w:left="${left}" w:hanging="360"/>${align}</w:pPr>`;
          state.firstParagraph = false;
          state.previousStructuralBlock = false;
          return `<w:p>${properties}${wordRuns(block.runs, manuscript)}</w:p>${renderDocxFlow(item.children, state)}`;
        });
        return paragraphs.join('');
      }

      const block = node.block;
      if (block.image) {
        state.firstParagraph = false;
        state.previousStructuralBlock = false;
        return wordPictureParagraph(block.image, media.resolve(block.image), ++drawingId, printableArea, takePageBreak(state), xml);
      }
      const tag = blockTag(block), heading = /^h[2-6]$/.test(tag), quote = tag === 'blockquote';
      const style = heading ? `Subheading${tag.slice(1)}` : quote ? 'Quote' : undefined;
      const firstLine = manuscript || heading || quote || block.sceneOpening || state.firstParagraph || state.previousStructuralBlock || settings.paragraphMode === 'normal' ? 0 : indent;
      const paragraphLeft = manuscript ? 0 : (quote ? quoteLeft : 0) + mmToTwips(safeIndentMm(block));
      if (!heading) state.firstParagraph = false;
      const align = !manuscript && block.align ? `<w:jc w:val="${block.align === 'justify' ? 'both' : block.align}"/>` : '';
      const paragraphStyle = style ? `<w:pStyle w:val="${style}"/>` : '';
      const paragraphIndent = paragraphLeft > 0 ? `<w:ind w:left="${paragraphLeft}" w:firstLine="${firstLine}"/>` : `<w:ind w:firstLine="${firstLine}"/>`;
      const properties = `<w:pPr>${paragraphStyle}${takePageBreak(state)}${paragraphRule(block)}${paragraphLineSpacing(block)}${paragraphIndent}${align}</w:pPr>`;
      state.previousStructuralBlock = heading || quote;
      return `<w:p>${properties}${wordRuns(block.runs, manuscript)}</w:p>`;
    }).join('');
  }
  const includeHeadings = project.compileSettings?.chapterHeadings !== false;
  const cover = !manuscript && project.compileSettings?.titlePage !== false ? p(project.displayTitle ?? project.title, 'Title') + p(project.author, 'Author') + pagebreak : '';
  const body = cover + chapters.map((chapter, index) => {
    const chapterBreak = index > 0 && project.compileSettings?.pageBreaks !== false;
    const leadingBreak = !manuscript && chapterBreak ? pagebreak : '';
    const format = !manuscript && chapter.titleFormat;
    const alignment = format?.align ? `<w:jc w:val="${format.align === 'justify' ? 'both' : format.align}"/>` : '';
    const heading = !includeHeadings ? '' : format
      ? `<w:p><w:pPr><w:pStyle w:val="Chapter"/>${alignment}</w:pPr>${wordRuns([{ ...format,text:chapter.title }],false)}</w:p>`
      : p(chapter.title, 'Chapter', manuscript && chapterBreak);
    const flowState = { firstParagraph: true, previousStructuralBlock: false, pageBreakBefore: manuscript && chapterBreak && !includeHeadings };
    return leadingBreak + heading + renderDocxFlow(chapterFlows[index], flowState);
  }).join('');
  const pageNumber = cover ? '<w:pgNumType w:start="0"/><w:titlePg/>' : '<w:pgNumType w:start="1"/>';
  const document = `${declaration}<w:document xmlns:w="${w}" ${wordPictureNamespaces} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="footer"/><w:pgSz w:w="${dimensions[0]}" w:h="${dimensions[1]}"/><w:pgMar w:top="${margins.top}" w:right="${margins.right}" w:bottom="${margins.bottom}" w:left="${margins.left}" w:header="${toTwips(10)}" w:footer="${toTwips(10)}" w:gutter="0"/>${pageNumber}</w:sectPr></w:body></w:document>`;
  const styles = `${declaration}<w:styles xmlns:w="${w}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${xml(project.font || 'Georgia')}" w:hAnsi="${xml(project.font || 'Georgia')}" w:eastAsia="${xml(project.font || 'Georgia')}" w:cs="${xml(project.font || 'Georgia')}"/><w:sz w:val="${fontSize}"/><w:lang w:val="${xml(project.language)}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="${after}" w:line="${line}" w:lineRule="auto"/><w:widowControl/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:jc w:val="${paragraphAlignment === 'justify' ? 'both' : 'left'}"/><w:ind w:firstLine="${settings.paragraphMode === 'book' ? indent : 0}"/><w:spacing w:after="${after}" w:line="${line}" w:lineRule="auto"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:ind w:firstLine="0"/><w:spacing w:before="2000" w:after="700"/></w:pPr><w:rPr><w:sz w:val="48"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Author"><w:name w:val="Author"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:ind w:firstLine="0"/></w:pPr></w:style>${bookHeadingStyles(settings.fontSize)}${quoteStyle}<w:style w:type="paragraph" w:styleId="Footer"><w:name w:val="Footer"/><w:basedOn w:val="Normal"/><w:pPr><w:jc w:val="center"/><w:ind w:firstLine="0"/></w:pPr><w:rPr><w:sz w:val="18"/></w:rPr></w:style></w:styles>`;
  const contentTypeNumbering = numberingNodes.length ? '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' : '';
  const relationshipNumbering = numberingNodes.length ? '<Relationship Id="numbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' : '';
  const imageContentTypes = [...new Set(media.assets().map(asset => asset.mime))].map(mime => `<Default Extension="${mime.slice(6)}" ContentType="${mime}"/>`).join('');
  const documentSettings = manuscript
    ? '<w:autoHyphenation w:val="0"/><w:characterSpacingControl w:val="doNotCompress"/><w:updateFields w:val="true"/>'
    : '<w:mirrorMargins/><w:updateFields w:val="true"/>';
  const files = [
    ['[Content_Types].xml', `${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>${contentTypeNumbering}${imageContentTypes}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
    ['_rels/.rels', `${declaration}<Relationships xmlns="${rel}"><Relationship Id="document" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="properties" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
    ['word/document.xml', document], ['word/styles.xml', manuscript ? manuscriptStyles(w, project.language, manuscript) : styles],
    ['word/settings.xml', `${declaration}<w:settings xmlns:w="${w}">${documentSettings}</w:settings>`],
    ['word/footer1.xml', `${declaration}<w:ftr xmlns:w="${w}"><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`],
    ['word/_rels/document.xml.rels', `${declaration}<Relationships xmlns="${rel}"><Relationship Id="styles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="settings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="footer" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>${relationshipNumbering}${media.assets().map(wordImageRelationship).join('')}</Relationships>`],
    ['docProps/core.xml', `${declaration}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(project.title)}</dc:title><dc:creator>${xml(project.author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString()}</dcterms:created></cp:coreProperties>`]
  ];
  if (numberingNodes.length) files.push(['word/numbering.xml', numberingXml(numberingNodes, manuscript ? MANUSCRIPT_FONT : undefined)]);
  for (const asset of media.assets()) files.push(['word/' + asset.path, asset.data]);
  return zip(files);

}
export function buildExport(project, format, options = {}) {
  const manuscript = manuscriptDimensions(format, options);
  if (typeof options?.trim === 'string') project = { ...project, trim: normalizeTrim(options.trim) };
  if (options.bookParagraphs === true && ['docx', 'epub'].includes(format)) {
    project = { ...project, editorSettings: exportEditorSettings(project.editorSettings, true) };
  }
  const publication = bookProjection(project);
  project = manuscript ? publication : prepareTypographyProjection(publication, exportTypographyOptions(project, format, options.orthos), format);
  const chapters = project.chapters;
  if (!chapters.length) throw new Error('Wähle mindestens ein Kapitel für den Export aus.');
  if (format === 'epub') return { type: 'application/epub+zip', extension: 'epub', data: epub(project, chapters) };
  if (format === 'docx') return { type: DOCX_MEDIA_TYPE, extension: 'docx', data: docx(project, chapters, manuscript) };
  if (format === 'txt') return { type: 'text/plain; charset=utf-8', extension: 'txt', data: [...(project.compileSettings?.titlePage===false?[]:[project.displayTitle ?? project.title, project.author]), ...chapters.map(c => `${project.compileSettings?.chapterHeadings===false?'':c.title+'\n\n'}${plainTextFlow(c.blocks)}`)].filter(Boolean).join('\n\n\n') };
  throw new Error('Unbekanntes Exportformat.');
}

export function makeExport(format, project, options = {}) {
  return buildExport(project, format, options);
}
