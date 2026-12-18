import { randomUUID } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { fonts } from './fonts.mjs';
import { LIST_FORMATS, LIST_TYPES, MAX_LIST_START, fontWeightOverride, isParagraphLineHeight, parseListStart, runStyleKey, styleRun } from './public/format-tools.mjs';
import { projectImportedTitleFormat } from './public/import-format.mjs';
import { pdfTextGroups, taggedPdfPageNumberItems } from './pdf-import-structure.mjs';
import { MAX_PDF_IMAGE_PIXELS, PdfImageImporter, placeImagesBetweenLines } from './pdf-import-images.mjs';

const MAX_INPUT = 20 * 1024 * 1024;
const MAX_EXPANDED = 64 * 1024 * 1024;
const MAX_XML = 32 * 1024 * 1024;
const MAX_MEMBERS = 5000;
const MAX_CHAPTERS = 2000;
const MAX_BLOCKS = 50000;
const MAX_TEXT_BYTES = 18 * 1024 * 1024;

const cp437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });

function fail(message) { throw new Error(message); }

function bytesOf(input, filename) {
  if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) fail('Die Importdatei konnte nicht gelesen werden.');
  const buffer = Buffer.from(input);
  if (!buffer.length) fail('Die Importdatei ist leer.');
  if (buffer.length > MAX_INPUT) fail('Importdateien dürfen höchstens 20 MB groß sein.');
  if (typeof filename !== 'string' || filename.length > 500 || /[\x00-\x1f]/.test(filename)) fail('Der Dateiname ist ungültig.');
  return buffer;
}

function decodeEntityText(text) {
  if (/&(?!(?:amp|lt|gt|quot|apos|#(?:\d+|x[\da-f]+));)/i.test(text)) fail('Das XML enthält eine ungültige Zeichenentität.');
  const decoded = text.replace(/&([^;]{1,32});/g, (whole, entity) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const match = /^#(?:x([\da-f]+)|(\d+))$/i.exec(entity);
    if (!match) fail('Das Dokument enthält eine ungültige oder nicht unterstützte XML-Entität.');
    const cp = Number.parseInt(match[1] || match[2], match[1] ? 16 : 10);
    if (!Number.isInteger(cp) || cp > 0x10ffff || cp === 0 || (cp < 0x20 && ![9, 10, 13].includes(cp)) || (cp >= 0xd800 && cp <= 0xdfff) || cp === 0xfffe || cp === 0xffff) fail('Das Dokument enthält ungültige Zeichen.');
    return String.fromCodePoint(cp);
  });
  return decoded;
}

// Small non-validating XML reader for Office text parts. It never resolves DTDs,
// external entities, schemas, or URLs. Nodes preserve mixed text/element order.
function parseXml(xml, label) {
  if (xml.length > MAX_XML) fail(`Der XML-Teil „${label}“ ist für den sicheren Import zu groß.`);
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) fail(`Der XML-Teil „${label}“ enthält eine nicht unterstützte DTD oder Entität.`);
  const root = { name: '#root', attrs: Object.create(null), children: [] };
  const stack = [root];
  let nodes = 0;
  let i = 0;
  const addText = text => { if (text) stack.at(-1).children.push({ text: decodeEntityText(text) }); };
  while (i < xml.length) {
    const open = xml.indexOf('<', i);
    if (open < 0) { addText(xml.slice(i)); break; }
    addText(xml.slice(i, open));
    if (xml.startsWith('<!--', open)) {
      const end = xml.indexOf('-->', open + 4);
      if (end < 0) fail(`Der XML-Teil „${label}“ enthält einen nicht geschlossenen Kommentar.`);
      i = end + 3; continue;
    }
    if (xml.startsWith('<![CDATA[', open)) {
      const end = xml.indexOf(']]>', open + 9);
      if (end < 0) fail(`Der XML-Teil „${label}“ enthält einen nicht geschlossenen Textabschnitt.`);
      stack.at(-1).children.push({ text: xml.slice(open + 9, end) });
      i = end + 3; continue;
    }
    if (xml.startsWith('<?', open)) {
      const end = xml.indexOf('?>', open + 2);
      if (end < 0) fail(`Der XML-Teil „${label}“ enthält eine ungültige Verarbeitungsanweisung.`);
      i = end + 2; continue;
    }
    let end = open + 1, quote = '';
    for (; end < xml.length; end++) {
      const ch = xml[end];
      if (quote) { if (ch === quote) quote = ''; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
    }
    if (end >= xml.length) fail(`Der XML-Teil „${label}“ enthält ein nicht geschlossenes Tag.`);
    const inside = xml.slice(open + 1, end);
    i = end + 1;
    if (inside.startsWith('!')) fail(`Der XML-Teil „${label}“ enthält ein nicht unterstütztes Markup.`);
    if (inside.startsWith('/')) {
      const closeName = inside.slice(1).trim();
      if (!/^[A-Za-z_][\w.:-]*$/.test(closeName) || stack.length === 1 || stack.at(-1).name !== closeName) fail(`Der XML-Teil „${label}“ ist fehlerhaft aufgebaut.`);
      stack.pop();
      continue;
    }
    let content = inside.trim();
    const selfClosing = content.endsWith('/');
    if (selfClosing) content = content.slice(0, -1).trimEnd();
    const nameMatch = /^([A-Za-z_][\w.:-]*)/.exec(content);
    if (!nameMatch) fail(`Der XML-Teil „${label}“ enthält einen ungültigen Tag-Namen.`);
    const name = nameMatch[1];
    let cursor = nameMatch[0].length;
    const attrs = Object.create(null);
    while (cursor < content.length) {
      while (/\s/.test(content[cursor] || '')) cursor++;
      if (cursor >= content.length) break;
      const attrMatch = /^([A-Za-z_][\w.:-]*)\s*=\s*/.exec(content.slice(cursor));
      if (!attrMatch) fail(`Der XML-Teil „${label}“ enthält ein ungültiges Attribut.`);
      const attrName = attrMatch[1];
      cursor += attrMatch[0].length;
      const delimiter = content[cursor];
      if (delimiter !== '"' && delimiter !== "'") fail(`Der XML-Teil „${label}“ enthält einen ungültigen Attributwert.`);
      const attrEnd = content.indexOf(delimiter, cursor + 1);
      if (attrEnd < 0 || Object.hasOwn(attrs, attrName)) fail(`Der XML-Teil „${label}“ enthält ein ungültiges Attribut.`);
      attrs[attrName] = decodeEntityText(content.slice(cursor + 1, attrEnd));
      cursor = attrEnd + 1;
    }
    if (++nodes > 500_000 || stack.length > 128) fail(`Der XML-Teil „${label}“ ist zu komplex.`);
    const node = { name, attrs, children: [] };
    stack.at(-1).children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (stack.length !== 1 || root.children.filter(child => child.name).length !== 1 || root.children.some(child => child.text && child.text.trim())) fail(`Der XML-Teil „${label}“ ist fehlerhaft oder unvollständig.`);
  return root.children.find(child => child.name);
}

function local(node) { return node.name?.split(':').at(-1) || ''; }
function attr(node, qname) {
  if (!node?.attrs) return undefined;
  if (Object.hasOwn(node.attrs, qname)) return node.attrs[qname];
  const localName = qname.split(':').at(-1);
  const match = Object.keys(node.attrs).find(name => name.split(':').at(-1) === localName);
  return match ? node.attrs[match] : undefined;
}
function children(node, name) { return (node?.children || []).filter(child => child.name && (!name || local(child) === name)); }
function child(node, name) { return children(node, name)[0]; }
function descendants(node, name, out = []) {
  for (const current of node?.children || []) {
    if (!current.name) continue;
    if (!name || local(current) === name) out.push(current);
    descendants(current, name, out);
  }
  return out;
}
function textContent(node) {
  let out = '';
  for (const item of node?.children || []) out += item.text ?? textContent(item);
  return out;
}
function isOn(value) { return value === undefined || !/^(?:0|false|off|none)$/i.test(value); }

function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function cp437Name(bytes) {
  let value = '';
  for (const byte of bytes) value += byte < 128 ? String.fromCharCode(byte) : cp437[byte - 128];
  return value;
}

function zipEntries(buffer) {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) fail('Die Office-Datei ist kein unterstütztes ZIP-Dokument. Verschlüsselte Word-Dateien lassen sich nicht importieren.');
  const minEnd = Math.max(0, buffer.length - 22 - 65535);
  let endAt = -1;
  for (let i = buffer.length - 22; i >= minEnd; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50 && i + 22 + buffer.readUInt16LE(i + 20) === buffer.length) { endAt = i; break; }
  }
  if (endAt < 0) fail('Das ZIP-Dokument ist beschädigt oder unvollständig.');
  const disk = buffer.readUInt16LE(endAt + 4), directoryDisk = buffer.readUInt16LE(endAt + 6);
  const diskCount = buffer.readUInt16LE(endAt + 8), count = buffer.readUInt16LE(endAt + 10);
  const directorySize = buffer.readUInt32LE(endAt + 12), directoryOffset = buffer.readUInt32LE(endAt + 16);
  if (disk || directoryDisk || diskCount !== count) fail('Mehrteilige ZIP-Dateien werden nicht unterstützt.');
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) fail('ZIP64-Dateien werden derzeit nicht unterstützt. Bitte speichere das Dokument erneut im normalen DOCX- oder ODT-Format.');
  if (!count || count > MAX_MEMBERS || directoryOffset + directorySize !== endAt || directoryOffset < 0) fail('Das ZIP-Dokument enthält ungültige oder zu viele Einträge.');
  let cursor = directoryOffset, totalExpanded = 0;
  const entries = new Map(), ranges = [];
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > endAt || buffer.readUInt32LE(cursor) !== 0x02014b50) fail('Das ZIP-Dokument enthält einen beschädigten Eintrag.');
    const flags = buffer.readUInt16LE(cursor + 8), method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16), compressedSize = buffer.readUInt32LE(cursor + 20), expandedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28), extraLength = buffer.readUInt16LE(cursor + 30), commentLength = buffer.readUInt16LE(cursor + 32);
    const startDisk = buffer.readUInt16LE(cursor + 34), localOffset = buffer.readUInt32LE(cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + commentLength;
    if (end > endAt || startDisk || compressedSize === 0xffffffff || expandedSize === 0xffffffff || localOffset === 0xffffffff) fail('Das ZIP-Dokument enthält einen ungültigen oder nicht unterstützten Eintrag.');
    if ((flags & 1) || (flags & 0x40)) fail('Das Dokument ist verschlüsselt. Bitte entferne den Kennwortschutz in Word oder LibreOffice und importiere es erneut.');
    if ((flags & 0x2) || (flags & 0x2000)) fail('Das ZIP-Dokument enthält nicht unterstützte oder maskierte Eintragsflags. Bitte speichere es erneut im DOCX- oder ODT-Format.');
    if (method !== 0 && method !== 8) fail('Das Dokument nutzt eine nicht unterstützte ZIP-Komprimierung.');
    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLength);
    let name;
    try { name = flags & 0x800 ? utf8Fatal.decode(rawName) : (rawName.every(byte => byte < 128) ? rawName.toString('ascii') : cp437Name(rawName)); }
    catch { fail('Das ZIP-Dokument enthält einen ungültigen Dateinamen.'); }
    const normalized = name.replaceAll('\\', '/');
    if (!name || normalized.startsWith('/') || /^[a-z]:/i.test(normalized) || normalized.split('/').includes('..')) fail('Das ZIP-Dokument enthält einen unsicheren Pfad.');
    if (entries.has(name)) fail('Das ZIP-Dokument enthält doppelte Dateinamen.');
    totalExpanded += expandedSize;
    if (!Number.isSafeInteger(totalExpanded) || totalExpanded > MAX_EXPANDED || expandedSize > MAX_EXPANDED) fail('Das entpackte Office-Dokument überschreitet das sichere Größenlimit von 64 MB.');
    if (localOffset + 30 > directoryOffset || buffer.readUInt32LE(localOffset) !== 0x04034b50) fail('Das ZIP-Dokument enthält einen ungültigen lokalen Dateieintrag.');
    const localFlags = buffer.readUInt16LE(localOffset + 6), localMethod = buffer.readUInt16LE(localOffset + 8);
    const localCrc = buffer.readUInt32LE(localOffset + 14), localCompressed = buffer.readUInt32LE(localOffset + 18), localExpanded = buffer.readUInt32LE(localOffset + 22);
    const localNameLength = buffer.readUInt16LE(localOffset + 26), localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const localNameStart = localOffset + 30, dataStart = localNameStart + localNameLength + localExtraLength;
    if (dataStart + compressedSize > directoryOffset || localFlags !== flags || localMethod !== method || localNameLength !== nameLength || !buffer.subarray(localNameStart, localNameStart + localNameLength).equals(rawName)) fail('Das ZIP-Dokument enthält widersprüchliche Eintragsdaten.');
    if (!(flags & 8) && (localCrc !== crc || localCompressed !== compressedSize || localExpanded !== expandedSize)) fail('Das ZIP-Dokument enthält widersprüchliche Größenangaben.');
    let regionEnd = dataStart + compressedSize;
    if (flags & 8) {
      const hasSignature = regionEnd + 4 <= directoryOffset && buffer.readUInt32LE(regionEnd) === 0x08074b50;
      const descriptorAt = regionEnd + (hasSignature ? 4 : 0);
      if (descriptorAt + 12 > directoryOffset || buffer.readUInt32LE(descriptorAt) !== crc || buffer.readUInt32LE(descriptorAt + 4) !== compressedSize || buffer.readUInt32LE(descriptorAt + 8) !== expandedSize) fail('Das ZIP-Dokument enthält einen ungültigen Datenabschluss.');
      regionEnd = descriptorAt + 12;
    }
    ranges.push([localOffset, regionEnd]);
    entries.set(name, { name, method, crc, compressedSize, expandedSize, dataStart });
    cursor = end;
  }
  if (cursor !== endAt) fail('Das ZIP-Dokument enthält unerwartete Einträge.');
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) if (ranges[i][0] < ranges[i - 1][1]) fail('ZIP-Einträge überlappen sich. Das Dokument wurde abgewiesen.');
  return {
    entries,
    read(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      if (entry.expandedSize > MAX_XML) fail(`Der Dokumentteil „${name}“ ist für den sicheren Import zu groß.`);
      const compressed = buffer.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
      let output;
      try {
        output = entry.method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: Math.min(MAX_XML, entry.expandedSize + 1) });
      } catch { fail(`Der Dokumentteil „${name}“ ist beschädigt oder überschreitet das sichere Größenlimit.`); }
      if (output.length !== entry.expandedSize || crc32(output) !== entry.crc) fail(`Der Dokumentteil „${name}“ ist beschädigt.`);
      return output;
    }
  };
}

function officeText(buffer, name) {
  const first = buffer[0], second = buffer[1];
  let encoding = 'utf-8';
  if ((first === 0xff && second === 0xfe) || (first === 0x3c && second === 0x00)) encoding = 'utf-16le';
  else if ((first === 0xfe && second === 0xff) || (first === 0x00 && second === 0x3c)) encoding = 'utf-16be';
  let text;
  try { text = new TextDecoder(encoding, { fatal: true }).decode(buffer); }
  catch { fail(`Der Dokumentteil „${name}“ enthält ungültiges ${encoding.toUpperCase()}-XML.`); }
  return parseXml(text, name);
}

function addXmlWarning(warnings, message) {
  if (!warnings.some(warning => warning.code === 'LAYOUT_LOSS')) warnings.push({ code: 'LAYOUT_LOSS', message });
}

function normalizedRuns(runs) {
  const output = [];
  for (const item of runs) {
    if (!item.text) continue;
    const prev = output.at(-1);
    if (prev && runStyleKey(prev) === runStyleKey(item)) prev.text += item.text;
    else output.push(styleRun(item));
  }
  return output;
}

function officeWarnings(extra = false, unsupportedFonts = false) {
  const warnings = [{
    code: 'FORMAT_LOSS',
    message: 'Erstzeileneinzüge, Absatzabstände, Seitenlayout, Kopf- und Fußzeilen, Kommentare, Fußnoten und Bilder werden nicht übertragen. Tabellenzellen werden als Absätze eingefügt.',
    englishMessage: 'First-line indents, paragraph spacing, page layout, headers, footers, comments, footnotes and images are omitted. Table cells become paragraphs.',
  }];
  if (extra) warnings.push({ code: 'MEDIA_OMITTED', message: 'Eingebettete Bilder und andere Medien wurden beim Import ausgelassen.',
    englishMessage: 'Embedded images and other media were omitted during import.' });
  if (unsupportedFonts) warnings.push({ code: 'FONT_FALLBACK', message: 'Nicht unterstützte Schriftfamilien oder Schriftgrößen wurden ausgelassen. Die betroffenen Textstellen verwenden im Projekt dessen Standardschrift und -größe.',
    englishMessage: 'Unsupported fonts or sizes have been omitted. Affected text uses the project defaults.' });
  return warnings;
}

function supportedFamily(value) {
  const family = String(value || '').trim().replace(/^["']|["']$/g, '');
  return fonts.includes(family) ? family : undefined;
}

function officeSizePt(value) {
  const match = String(value || '').trim().match(/^(\d+(?:\.\d+)?)(pt|px|mm|cm|in|pc)?$/i);
  if (!match) return undefined;
  const amount = Number(match[1]), unit = (match[2] || 'pt').toLowerCase();
  const size = amount * (unit === 'px' ? 0.75 : unit === 'mm' ? 72 / 25.4 : unit === 'cm' ? 72 / 2.54 : unit === 'in' ? 72 : unit === 'pc' ? 12 : 1);
  return Number.isFinite(size) && size >= 6 && size <= 72 ? Math.round(size * 100) / 100 : undefined;
}

function officeRunProperties(rPr, state) {
  const props = Object.create(null);
  if (!rPr) return props;
  for (const key of ['b', 'i', 'u', 'strike']) { const mark = child(rPr, key); if (mark) props[key] = isOn(attr(mark, 'w:val')); }
  const script = attr(child(rPr, 'vertAlign'), 'w:val');
  if (script) props.script = script === 'superscript' ? 'super' : script === 'subscript' ? 'sub' : undefined;
  const familyNode = child(rPr, 'rFonts');
  if (familyNode) {
    const raw = attr(familyNode, 'w:hAnsi') || attr(familyNode, 'w:ascii') || attr(familyNode, 'w:eastAsia') || attr(familyNode, 'w:cs');
    if (raw) {
      props.fontFamily = supportedFamily(raw);
      if (!props.fontFamily) state.unsupportedFonts = true;
    }
  }
  const rawSize = attr(child(rPr, 'sz'), 'w:val');
  if (rawSize !== undefined) {
    const size = Number(rawSize) / 2;
    if (Number.isFinite(size) && size >= 6 && size <= 72) props.fontSize = size;
    else { props.fontSize = undefined; state.unsupportedFonts = true; }
  }
  return props;
}

function importedRunStyle(props = {}) {
  const { text, ...style } = styleRun({ ...props, bold: props.b, italic: props.i, underline: props.u });
  return style;
}

function paragraphAlignment(value) {
  if (value === 'start') return 'left';
  if (value === 'end') return 'right';
  if (value === 'both') return 'justify';
  return ['left', 'center', 'right', 'justify'].includes(value) ? value : undefined;
}

function paragraphMargin(value, defaultUnit, maximum = 50) {
  const match = String(value ?? '').trim().match(/^(\d+(?:\.\d+)?)(pt|px|mm|cm|in|pc)?$/i);
  if (!match) return undefined;
  const scale = { pt: 25.4 / 72, px: 25.4 / 96, mm: 1, cm: 10, in: 25.4, pc: 25.4 / 6, twip: 25.4 / 1440 };
  const amount = Number(match[1]) * scale[match[2]?.toLowerCase() || defaultUnit];
  return Number.isFinite(amount) && amount <= maximum ? Math.round(amount * 1000) / 1000 : undefined;
}

function docxLeftMargin(pPr) {
  const indentation = child(pPr, 'ind');
  // A list's own indentation can be added to the 50 mm editor allowance.
  return paragraphMargin(attr(indentation, 'w:left') ?? attr(indentation, 'w:start'), 'twip', 150);
}

function docxParagraphProperties(pPr, { direct = false } = {}) {
  const align = paragraphAlignment(attr(child(pPr, 'jc'), 'w:val'));
  const indent = docxLeftMargin(pPr);
  const numbering = child(pPr, 'numPr');
  const numId = attr(child(numbering, 'numId'), 'w:val');
  const numLevel = attr(child(numbering, 'ilvl'), 'w:val');
  const spacing = direct ? child(pPr, 'spacing') : undefined;
  const line = attr(spacing, 'w:line');
  const rule = attr(spacing, 'w:lineRule');
  const lineHeight = (rule === undefined || rule === 'auto') && /^\d+$/.test(line) ? Number(line) / 240 : undefined;
  const bottom = direct ? child(child(pPr, 'pBdr'), 'bottom') : undefined;
  const border = attr(bottom, 'w:val'), size = attr(bottom, 'w:sz');
  const ruleBelow = border && border !== 'none' && border !== 'nil' && (size === undefined || Number(size) > 0);
  return {
    ...(align !== undefined ? { align } : {}),
    ...(indent !== undefined ? { indent } : {}),
    ...(numId !== undefined ? { numId } : {}),
    ...(numLevel !== undefined ? { numLevel } : {}),
    ...(isParagraphLineHeight(lineHeight) ? { lineHeight } : {}),
    ...(ruleBelow ? { ruleBelow: true } : {}),
  };
}

const quoteStyle = /^(?:(?:block|intense)[ _-]?)?quote$|^(?:intensives[ _-]?)?zitat$/i;

function docxStyleMap(stylesRoot, state) {
  const map = new Map();
  let defaultId;
  const styleNodes = descendants(stylesRoot, 'style');
  for (const node of styleNodes) {
    const id = attr(node, 'w:styleId');
    if (!id) continue;
    const name = attr(child(node, 'name'), 'w:val') || id;
    const defaultFlag = attr(node, 'w:default');
    if (attr(node, 'w:type') === 'paragraph' && defaultFlag !== undefined && isOn(defaultFlag)) defaultId = id;
    const rPr = child(node, 'rPr');
    const props = officeRunProperties(rPr, state);
    const outline = attr(child(child(node, 'pPr'), 'outlineLvl'), 'w:val');
    const paragraph = docxParagraphProperties(child(node, 'pPr'));
    if (quoteStyle.test(id) || quoteStyle.test(name)) {
      // Older Draftbound documents used 360 twips. Read the actual style so
      // neither that indent nor a newer quote's border is counted twice.
      paragraph.quoteIndent = paragraph.indent ?? 0;
    }
    map.set(id, { id, name, basedOn: attr(child(node, 'basedOn'), 'w:val'), props, paragraph, outline });
  }
  const defaults = descendants(stylesRoot, 'docDefaults')[0];
  return { map, defaultId, run: officeRunProperties(child(child(defaults, 'rPrDefault'), 'rPr'), state),
    paragraph: docxParagraphProperties(child(child(defaults, 'pPrDefault'), 'pPr')) };
}

// The imported ordinal belongs to a source counter. Store a start only at
// a boundary so subsequent insertions and deletions still renumber the run.
function applyOfficeList(block, marker, state) {
  const active = state.activeLists ??= [];
  if (marker?.simplified) state.listLoss = true;
  if (!marker?.list) {
    active.length = 0;
    return;
  }
  const { list, depth, ordinal, listFormat } = marker;
  active.length = depth + 1;
  const previous = active[depth];
  active[depth] = marker;
  block.list = list;
  if (depth) block.listLevel = depth;
  if (list !== 'number') return;
  if (listFormat) block.listFormat = listFormat;
  if (ordinal > MAX_LIST_START || (listFormat && (ordinal < 1 ||
      (listFormat.endsWith('Roman') && ordinal > 3999)))) state.listLoss = true;
  const continuation = previous?.group === marker.group && !marker.restart &&
    previous?.listFormat === listFormat && previous?.ordinal + 1 === ordinal;
  if (!continuation && (ordinal !== 1 || previous?.list === 'number') && ordinal <= MAX_LIST_START)
    block.listStart = ordinal;
}

// Index abstract definitions separately from the counters of each numId.
function docxNumbering(root) {
  const definitions = new Map(), instances = new Map();
  function readLevel(level) {
    return {
      format: attr(child(level, 'numFmt'), 'w:val'),
      text: attr(child(level, 'lvlText'), 'w:val'),
      start: attr(child(level, 'start'), 'w:val'),
      restart: attr(child(level, 'lvlRestart'), 'w:val'),
      style: attr(child(level, 'pStyle'), 'w:val'),
      picture: !!child(level, 'lvlPicBulletId'),
      indent: docxLeftMargin(child(level, 'pPr')),
    };
  }
  for (const definition of children(root, 'abstractNum')) {
    const levels = new Map();
    for (const level of children(definition, 'lvl')) {
      levels.set(attr(level, 'w:ilvl'), readLevel(level));
    }
    definitions.set(attr(definition, 'w:abstractNumId'), levels);
  }
  for (const instance of children(root, 'num')) {
    const overrides = new Map();
    for (const override of children(instance, 'lvlOverride')) {
      const level = child(override, 'lvl');
      overrides.set(attr(override, 'w:ilvl'), {
        level: level && readLevel(level),
        start: attr(child(override, 'startOverride'), 'w:val'),
      });
    }
    const abstractId = attr(child(instance, 'abstractNumId'), 'w:val');
    instances.set(attr(instance, 'w:numId'), { levels: definitions.get(abstractId), overrides, counters: [] });
  }
  return (id, index, styleId) => {
    const instance = instances.get(id);
    if (!instance || !/^\d+$/.test(id)) return undefined;
    if (index === undefined && styleId) {
      for (let i = 0; i <= 8; i++) {
        const key = String(i);
        const level = instance.overrides.get(key)?.level ?? instance.levels?.get(key);
        if (level?.style === styleId) { index = key; break; }
      }
    }
    index ??= '0';
    const override = instance?.overrides.get(index);
    const level = override?.level ?? instance?.levels?.get(index);
    if (!level || !/^[0-8]$/.test(index)) return undefined;
    const depth = Number(index);
    const { counters } = instance;
    // lvlRestart is one-based. Zero means the child counter never resets.
    for (let deeper = depth + 1; deeper < counters.length; deeper++) {
      if (counters[deeper]?.restart === depth + 1) counters[deeper] = undefined;
    }
    const base = { depth, group: instance, indent: level.indent };
    if (level.format === 'none') return { list: undefined };
    if (level.format === 'bullet') return { ...base, list: 'bullet',
      simplified: level.picture || (level.text !== undefined && !['•', '◦', '▪', '\uf0b7'].includes(level.text)) };
    if (!level.format) return undefined;
    const start = parseListStart(override?.start ?? level.start ?? '1');
    const restart = parseListStart(level.restart ?? String(depth));
    const ordinal = counters[depth] ? counters[depth].ordinal + 1 : start ?? 1;
    counters[depth] = { ordinal, restart: restart <= depth ? restart : depth };
    const listFormat = LIST_FORMATS.includes(level.format) ? level.format : undefined;
    return {
      ...base, list: 'number', ordinal, listFormat,
      simplified: start === undefined || restart === undefined || restart > depth ||
        (!listFormat && level.format !== 'decimal') ||
        (level.text !== undefined && level.text !== '%' + (depth + 1) + '.'),
    };
  };
}

function docxBlockProperties(properties, styleId, headingLevel, resolveList, state) {
  const { numId, numLevel, quoteIndent, indent, ...block } = properties;
  let baseIndent = 0;
  let marker;
  if (headingLevel > 1 && headingLevel <= 6) block.heading = headingLevel;
  if (numId !== undefined && numId !== '0') {
    const definition = resolveList(numId, numLevel, styleId);
    if (!definition || headingLevel !== undefined) state.listLoss = true;
    if (definition?.list && headingLevel === undefined) {
      marker = definition;
      baseIndent = definition.indent ?? 0;
    }
  } else if (headingLevel === undefined && (quoteIndent !== undefined || quoteStyle.test(styleId))) {
    block.kind = 'quote';
    baseIndent = quoteIndent ?? 0;
  }
  applyOfficeList(block, marker, state);
  const extra = Math.round(((indent ?? 0) - baseIndent) * 1000) / 1000;
  if (extra > 0 && extra <= 50.01) block.indent = Math.min(50, extra);
  return block;
}

function listLossWarning() {
  return {
    code: 'LIST_FORMAT_LOSS',
    message: 'Einige Listen konnten nur vereinfacht oder als normale Absätze übernommen werden. Prüfe Nummerierung, Einzüge und Listenanfänge.',
    englishMessage: 'Some lists were simplified or imported as ordinary paragraphs. Check numbering, indentation and list starts.',
  };
}

function docxStyleProps(id, styles, field = 'props', seen = new Set()) {
  if (!id || seen.has(id)) return {};
  seen.add(id);
  const style = styles.get(id);
  if (!style) return {};
  return { ...docxStyleProps(style.basedOn, styles, field, seen), ...style[field] };
}

function docxHeading(paragraph, styles) {
  const pPr = child(paragraph, 'pPr');
  const outline = attr(child(pPr, 'outlineLvl'), 'w:val');
  // Word uses 9 for body text and 0..8 for structural headings.
  const outlineLevel = value => /^[0-8]$/.test(value) ? Number(value) + 1 : undefined;
  if (outline !== undefined) return outlineLevel(outline);
  const id = attr(child(pPr, 'pStyle'), 'w:val');
  const style = styles.get(id);
  let current = style;
  const seen = new Set();
  while (current && !seen.has(current.id)) {
    if (current.outline !== undefined) return outlineLevel(current.outline);
    seen.add(current.id);
    current = styles.get(current.basedOn);
  }
  current = id ? (style || { id }) : undefined;
  seen.clear();
  while (current && !seen.has(current.id)) {
    const name = `${current.id || ''} ${current.name || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
    const level = /(?:^|\s)(?:heading|uberschrift|chapitre|chapter|kapitel|titre)[\s_-]*([1-9])(?:\s|$)/.exec(name);
    if (level) return Number(level[1]);
    seen.add(current.id);
    const parent = current.basedOn;
    current = parent ? (styles.get(parent) || { id: parent }) : undefined;
  }
  return /^chapter\d+$/.test(id || '') ? 1 : undefined;
}

function docxParagraphRuns(paragraph, styleData, state) {
  const pPr = child(paragraph, 'pPr');
  const paragraphStyle = attr(child(pPr, 'pStyle'), 'w:val') || styleData.defaultId;
  const paragraphRunProps = child(pPr, 'rPr');
  const styles = styleData.map;
  const paragraphBase = { ...styleData.run, ...docxStyleProps(paragraphStyle, styles), ...officeRunProperties(paragraphRunProps, state) };
  const pieces = [];
  let hasTextNode;
  const walk = (node, inherited = paragraphBase) => {
    if (node.name) {
      if (local(node) === 'r') {
        const rPr = child(node, 'rPr');
        let runProps = { ...inherited, ...docxStyleProps(attr(child(rPr, 'rStyle'), 'w:val'), styles), ...officeRunProperties(rPr, state) };
        for (const item of node.children || []) walk(item, runProps);
        return;
      }
      const tag = local(node);
      if (tag === 't') pieces.push({ text: textContent(node), ...importedRunStyle(inherited) });
      else if (tag === 'tab') pieces.push({ text: '\t', ...importedRunStyle(inherited) });
      else if (tag === 'br' && attr(node, 'w:type') === 'page') {
        // Draftbound's automatic cover and chapter separators are bare break-only
        // paragraphs. Authored run breaks keep their surrounding w:t elements.
        hasTextNode ??= descendants(paragraph, 't').length > 0;
        if (hasTextNode || pPr) pieces.push({ text: '\f', ...importedRunStyle(inherited) });
      }
      else if ((tag === 'br' && !['page', 'column'].includes(attr(node, 'w:type'))) || tag === 'cr') pieces.push({ text: '\n', ...importedRunStyle(inherited) });
      else if (tag === 'noBreakHyphen') pieces.push({ text: '‑', ...importedRunStyle(inherited) });
      else if (tag === 'softHyphen') pieces.push({ text: '\u00ad', ...importedRunStyle(inherited) });
      else if (!['del', 'delText', 'instrText'].includes(tag)) for (const item of node.children || []) walk(item, inherited);
    }
  };
  walk(paragraph);
  return normalizedRuns(pieces);
}

function flowParagraphs(container, lists) {
  const output = [];
  let hasMedia = false, hasTable = false;
  const visit = (node, context) => {
    for (const item of node?.children || []) {
      if (!item.name) continue;
      const tag = local(item);
      if (tag === 'p' || tag === 'h') {
        output.push(item);
        if (context) lists.paragraph(item, context);
      } else if (lists && (tag === 'list' || tag === 'numbered-paragraph')) {
        const group = lists.begin(item, context?.group);
        visit(item, tag === 'numbered-paragraph' ? lists.item(item, group) : { group });
        lists.end(item, group);
      } else if (lists && tag === 'list-item') visit(item, lists.item(item, context?.group));
      else if (lists && tag === 'list-header') visit(item, { group: context?.group, header: true });
      else if (tag === 'tbl' || tag === 'table') { hasTable = true; visit(item, context); }
      else if (tag === 'drawing' || tag === 'pict' || tag === 'object' || tag === 'frame' || tag === 'image') { hasMedia = true; }
      else if (['body', 'tc', 'tr', 's', 'table-header-rows', 'table-rows', 'table-row-group', 'table-row', 'table-cell', 'text', 'section', 'content', 'list', 'list-item', 'sdt', 'sdtContent', 'customXml', 'smartTag', 'ins'].includes(tag)) visit(item, context);
    }
  };
  visit(container);
  return { paragraphs: output, hasMedia, hasTable };
}

function parseDocx(buffer) {
  const zip = zipEntries(buffer);
  if (!zip.entries.has('[Content_Types].xml')) fail('Diese ZIP-Datei ist kein Word-DOCX-Dokument.');
  const documentBytes = zip.read('word/document.xml');
  if (!documentBytes) fail('Das Word-Dokument enthält keinen Haupttext. Bitte speichere es erneut im DOCX-Format.');
  const document = officeText(documentBytes, 'word/document.xml');
  const stylesBytes = zip.read('word/styles.xml');
  const numberingBytes = zip.read('word/numbering.xml');
  const resolveList = docxNumbering(numberingBytes ? officeText(numberingBytes, 'word/numbering.xml') : undefined);
  const state = { unsupportedFonts: false };
  const styles = docxStyleMap(stylesBytes ? officeText(stylesBytes, 'word/styles.xml') : undefined, state);
  const body = descendants(document, 'body')[0];
  if (!body) fail('Das Word-Dokument enthält keinen lesbaren Textkörper.');
  const flow = flowParagraphs(body);
  const omittedTitleParts = [];
  const paragraphs = flow.paragraphs.flatMap(paragraph => {
    const id = attr(child(child(paragraph, 'pPr'), 'pStyle'), 'w:val') || '';
    const name = styles.map.get(id)?.name || '';
    const isTitlePart = /^(?:title|subtitle|author|coverpagetitle|coverpagesubtitle)$/i.test(id) || /^(?:title|subtitle|author|cover page title|cover page subtitle)$/i.test(name);
    const runs = docxParagraphRuns(paragraph, styles, state);
    const text = runs.map(run => run.text).join('');
    if (isTitlePart) {
      const titleText = text.replace(/[\t\r\n ]+/g, ' ').trim();
      if (titleText) omittedTitleParts.push({ label: name || id, text: titleText });
      return [];
    }
    if (!runs.length && descendants(paragraph, 'br').some(br => ['page', 'column'].includes(attr(br, 'w:type')))) return [];
    const level = docxHeading(paragraph, styles.map);
    const properties = {
      ...styles.paragraph, ...docxStyleProps(id || styles.defaultId, styles.map, 'paragraph'),
      ...docxParagraphProperties(child(paragraph, 'pPr'), { direct: true }),
    };
    const attributes = docxBlockProperties(properties, id, level, resolveList, state);
    const ordinary = !attributes.kind && (!properties.numId || properties.numId === '0');
    return [{ runs, sourceLevel: level, heading: level === 1 || (level === undefined && ordinary && isChapterLine(text)), attributes }];
  });
  const hasMedia = flow.hasMedia || descendants(document).some(node => ['drawing', 'pict', 'object', 'frame', 'image'].includes(local(node)));
  const warnings = officeWarnings(hasMedia, state.unsupportedFonts);
  if (state.listLoss) warnings.push(listLossWarning());
  if (omittedTitleParts.length) {
    const previews = omittedTitleParts.slice(0, 5).map(({ label, text }) => {
      const preview = text.slice(0, 120);
      return `${label}: „${preview}${text.length > 120 ? '…' : ''}“`;
    });
    const rest = omittedTitleParts.length > previews.length ? `; weitere ${omittedTitleParts.length - previews.length} Angaben ausgelassen` : '';
    warnings.push({ code: 'TITLE_PAGE_OMITTED',
      message: `DOCX-Titel, Untertitel oder Autorzeilen wurden nicht als Romantext übernommen (${previews.join('; ')}${rest}).`,
      englishMessage: `DOCX title, subtitle or author lines were omitted from the manuscript (${previews.join(', ')}${rest ? ', …' : ''}).`,
    });
  }
  if (flow.hasTable) addXmlWarning(warnings, 'Tabellenzellen wurden in ihrer Textreihenfolge als normale Manuskriptabsätze eingefügt; Zellformatierung und Tabellengrenzen bleiben nicht erhalten.');
  return { paragraphs, warnings, sourceFormat: 'docx' };
}

function odtStyleMap(roots, state) {
  const map = new Map();
  const defaults = { props: {}, paragraph: {} };
  const fontFaces = new Map();
  for (const root of roots) for (const face of descendants(root, 'font-face')) {
    const name = attr(face, 'style:name');
    const family = attr(face, 'svg:font-family') || attr(face, 'style:font-family');
    if (name && family) fontFaces.set(name, String(family).trim().replace(/^["']|["']$/g, ''));
  }
  for (const root of roots) for (const node of descendants(root).filter(node => ['style', 'default-style'].includes(local(node)))) {
    const name = attr(node, 'style:name');
    const isDefault = local(node) === 'default-style' && attr(node, 'style:family') === 'paragraph';
    if (!name && !isDefault) continue;
    const props = Object.create(null);
    for (const textProps of descendants(node, 'text-properties')) {
      const weight = attr(textProps, 'fo:font-weight');
      const fontStyle = attr(textProps, 'fo:font-style');
      const bold = fontWeightOverride(weight?.toLowerCase());
      if (bold !== undefined) props.b = bold;
      if (fontStyle) props.i = /^(?:italic|oblique)$/i.test(fontStyle);
      const underline = attr(textProps, 'style:text-underline-style');
      const strike = attr(textProps, 'style:text-line-through-style');
      const script = attr(textProps, 'style:text-position');
      if (underline) props.u = underline !== 'none';
      if (strike) props.strike = strike !== 'none';
      if (script) props.script = /^super(?:\s|$)/.test(script) ? 'super' : /^sub(?:\s|$)/.test(script) ? 'sub' : undefined;
      const fontName = attr(textProps, 'style:font-name') ?? attr(textProps, 'fo:font-family');
      if (fontName) {
        const family = supportedFamily(fontFaces.get(fontName) || fontName);
        props.fontFamily = family;
        if (!family) state.unsupportedFonts = true;
      }
      const rawSize = attr(textProps, 'fo:font-size');
      if (rawSize) {
        const size = officeSizePt(rawSize);
        props.fontSize = size;
        if (size === undefined) state.unsupportedFonts = true;
      }
    }
    const paragraphProps = child(node, 'paragraph-properties');
    const align = paragraphAlignment(attr(paragraphProps, 'fo:text-align'));
    const indent = paragraphMargin(attr(paragraphProps, 'fo:margin-left'), 'mm');
    const paragraph = { ...(align !== undefined ? { align } : {}), ...(indent !== undefined ? { indent } : {}) };
    const line = /^(\d+(?:\.\d+)?)%$/.exec(attr(paragraphProps, 'fo:line-height'));
    if (line && isParagraphLineHeight(Number(line[1]) / 100)) paragraph.lineHeight = Number(line[1]) / 100;
    const listStyle = attr(node, 'style:list-style-name');
    if (listStyle) paragraph.listStyle = listStyle;
    if (isDefault) {
      Object.assign(defaults.props, props);
      Object.assign(defaults.paragraph, paragraph);
    } else map.set(name, { name: attr(node, 'style:display-name') || name, parent: attr(node, 'style:parent-style-name'), props, paragraph });
  }
  return { map, defaults };
}

function odtStyleProps(name, styles, field = 'props', seen = new Set()) {
  if (!name || seen.has(name)) return {};
  seen.add(name);
  const style = styles.get(name);
  if (!style) return {};
  return { ...odtStyleProps(style.parent, styles, field, seen), ...style[field] };
}

function odtParagraphRuns(paragraph, styleData) {
  const paraStyle = attr(paragraph, 'text:style-name');
  const styles = styleData.map;
  const paraBase = { ...styleData.defaults.props, ...odtStyleProps(paraStyle, styles) };
  const pieces = [];
  const walk = (node, inherited = paraBase) => {
    for (const item of node.children || []) {
      if (!item.name) { if (item.text) pieces.push({ text: item.text, ...importedRunStyle(inherited) }); continue; }
      const tag = local(item);
      if (tag === 'span' || tag === 'a') {
        const styleName = attr(item, 'text:style-name');
        const next = { ...inherited, ...odtStyleProps(styleName, styles) };
        walk(item, next);
      } else if (tag === 's') {
        const count = Math.min(10000, Math.max(1, Number.parseInt(attr(item, 'text:c') || '1', 10) || 1));
        pieces.push({ text: ' '.repeat(count), ...importedRunStyle(inherited) });
      } else if (tag === 'tab') pieces.push({ text: '\t', ...importedRunStyle(inherited) });
      else if (tag === 'line-break') pieces.push({ text: '\n', ...importedRunStyle(inherited) });
      else if (tag !== 'annotation' && tag !== 'note') walk(item, inherited);
    }
  };
  walk(paragraph);
  return normalizedRuns(pieces);
}

function odtHeading(paragraph, styles) {
  if (local(paragraph) === 'h') {
    const level = attr(paragraph, 'text:outline-level') || '1';
    return /^(?:[1-9]|10)$/.test(level) ? Number(level) : undefined;
  }
  const styleName = attr(paragraph, 'text:style-name'), style = styles.get(styleName);
  const normalized = `${styleName || ''} ${style?.name || ''}`.toLocaleLowerCase();
  const level = /(?:heading|überschrift|kapitel)[\s_-]*([1-6])(?:\s|$)/.exec(normalized);
  return level ? Number(level[1]) : undefined;
}

function odtListDefinition(node) {
  const tag = local(node);
  if (tag === 'list-level-style-bullet') {
    const glyph = attr(node, 'text:bullet-char');
    return { list: 'bullet', simplified: !['•', '◦', '▪', '\uf0b7'].includes(glyph) };
  }
  if (tag !== 'list-level-style-number') return { list: 'bullet', simplified: true };
  const format = attr(node, 'style:num-format');
  if (format === '') return { simplified: true };
  const listFormat = LIST_FORMATS.find(key => LIST_TYPES[key] === format);
  const start = parseListStart(attr(node, 'text:start-value') ?? '1');
  return {
    list: 'number', listFormat, start: start ?? 1,
    simplified: start === undefined || (!listFormat && format !== '1') ||
      !!attr(node, 'style:num-prefix') || (attr(node, 'style:num-suffix') ?? '.') !== '.' ||
      (attr(node, 'text:display-levels') ?? '1') !== '1' || attr(node, 'style:num-letter-sync') === 'true',
  };
}

// Keep list context while walking the same paragraphs used by the text and
// formatting import. Never put a label or a synthetic parent in the run text.
function odtLists(roots, styles, state) {
  const definitions = new Map(), byId = new Map(), recent = new Map(), numbered = new Map();
  const markers = new WeakMap();
  for (const root of roots) for (const style of descendants(root, 'list-style')) {
    const name = attr(style, 'style:name');
    if (!name) continue;
    const levels = new Map();
    for (const level of children(style)) {
      const index = parseListStart(attr(level, 'text:level'));
      if (index >= 1 && index <= 9) levels.set(index - 1, odtListDefinition(level));
    }
    definitions.set(name, levels);
  }

  function begin(node, parent) {
    const standalone = local(node) === 'numbered-paragraph';
    const listId = standalone ? attr(node, 'text:list-id') : undefined;
    const depth = standalone ? parseListStart(attr(node, 'text:level') ?? '1') - 1 : parent ? parent.depth + 1 : 0;
    const target = attr(node, 'text:continue-list');
    const continueFlag = attr(node, 'text:continue-numbering');
    const resume = continueFlag === 'true' || continueFlag === '1';
    let previous = standalone ? numbered.get(listId)?.[depth] : byId.get(target);
    const firstItem = standalone ? node : child(node, 'list-item');
    const paragraphStyle = attr(child(firstItem, 'p'), 'text:style-name');
    const style = attr(node, 'text:style-name') ?? previous?.style ?? parent?.style ??
      odtStyleProps(paragraphStyle, styles.map, 'paragraph').listStyle;
    if (!standalone && !target && resume) previous = recent.get(style)?.[depth];
    if ((target && !previous) || (resume && !previous) || (previous && previous.depth !== depth) ||
        (standalone && !listId) || (continueFlag !== undefined && !['true', 'false', '1', '0'].includes(continueFlag)))
      state.listLoss = true;
    const definition = definitions.get(style)?.get(depth);
    if (!definition || depth < 0 || depth > 8) state.listLoss = true;
    return { depth, style, listId, definition, next: previous?.next ?? definition?.start ?? 1 };
  }

  function end(node, group) {
    const { depth, style, listId } = group;
    if (!Number.isInteger(depth) || depth < 0 || depth > 8) return;
    if (listId) {
      const levels = numbered.get(listId) ?? [];
      levels.length = depth + 1;
      levels[depth] = group;
      numbered.set(listId, levels);
      return;
    }
    const id = attr(node, 'xml:id');
    if (id) {
      if (byId.has(id)) state.listLoss = true;
      byId.set(id, group);
    }
    const levels = recent.get(style) ?? [];
    levels[depth] = group;
    recent.set(style, levels);
  }

  function item(node, group) {
    if (!group?.definition) {
      state.listLoss = true;
      return { group };
    }
    const value = attr(node, 'text:start-value');
    const start = parseListStart(value);
    if (value !== undefined && start === undefined) state.listLoss = true;
    const ordinal = start ?? group.next;
    group.next = ordinal + 1;
    return { group, marker: { ...group.definition, depth: group.depth, group, ordinal, restart: start !== undefined } };
  }

  function paragraph(node, context) {
    // Only the first paragraph in a list item has a marker. Retain the
    // remaining paragraphs and the list header as editable, unnumbered text.
    if (!context.marker && !context.header) state.listLoss = true;
    markers.set(node, context.marker);
    context.marker = undefined;
  }

  return { begin, end, item, paragraph, markers };
}

function parseOdt(buffer) {
  const zip = zipEntries(buffer);
  const mime = zip.read('mimetype');
  if (!mime || mime.toString('ascii').trim() !== 'application/vnd.oasis.opendocument.text') fail('Diese ZIP-Datei ist kein gültiges LibreOffice-Writer-ODT-Dokument.');
  const contentBytes = zip.read('content.xml');
  if (!contentBytes) fail('Das ODT-Dokument enthält keinen Haupttext. Bitte speichere es erneut im ODT-Format.');
  const content = officeText(contentBytes, 'content.xml');
  const stylesBytes = zip.read('styles.xml');
  const state = { unsupportedFonts: false };
  const roots = [...(stylesBytes ? [officeText(stylesBytes, 'styles.xml')] : []), content];
  const styles = odtStyleMap(roots, state);
  const officeTextRoot = descendants(content, 'text')[0];
  if (!officeTextRoot) fail('Das ODT-Dokument enthält keinen lesbaren Textkörper.');
  const lists = odtLists(roots, styles, state);
  const flow = flowParagraphs(officeTextRoot, lists);
  const paragraphs = flow.paragraphs.map(paragraph => {
    const runs = odtParagraphRuns(paragraph, styles);
    const level = odtHeading(paragraph, styles.map);
    const { indent, listStyle, ...attributes } = {
      ...styles.defaults.paragraph, ...odtStyleProps(attr(paragraph, 'text:style-name'), styles.map, 'paragraph'),
    };
    if (indent) attributes.indent = indent;
    if (level > 1 && level <= 6) attributes.heading = level;
    const marker = lists.markers.get(paragraph);
    if ((marker && level !== undefined) || (listStyle && !lists.markers.has(paragraph))) state.listLoss = true;
    applyOfficeList(attributes, level === undefined ? marker : undefined, state);
    const ordinary = !lists.markers.has(paragraph) && !listStyle;
    return { runs, sourceLevel: level, heading: level === 1 || (level === undefined && ordinary && isChapterLine(runs.map(run => run.text).join(''))), attributes };
  });
  const hasMedia = flow.hasMedia || descendants(content).some(node => ['frame', 'image', 'object'].includes(local(node)));
  const warnings = officeWarnings(hasMedia, state.unsupportedFonts);
  if (state.listLoss) warnings.push(listLossWarning());
  if (flow.hasTable) addXmlWarning(warnings, 'Tabellenzellen wurden in ihrer Textreihenfolge als normale Manuskriptabsätze eingefügt; Zellformatierung und Tabellengrenzen bleiben nicht erhalten.');
  return { paragraphs, warnings, sourceFormat: 'odt' };
}

// Unstyled chapter labels often use a spelled-out number. Keep the grammar narrow
// so a sentence beginning with "Teil des Plans" remains manuscript text.
const germanUnits = 'ein|zwei|drei|vier|fünf|sechs|sieben|acht|neun';
const germanTens = 'zwanzig|dreißig|vierzig|fünfzig|sechzig|siebzig|achtzig|neunzig';
const englishUnits = 'one|two|three|four|five|six|seven|eight|nine';
const englishTens = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const chapterNumbers = [
  'null|eins|zehn|elf|zwölf|(?:drei|vier|fünf|sech|sieb|acht|neun)zehn|(?:ein)?hundert',
  germanUnits, germanTens, `(?:${germanUnits})und(?:${germanTens})`,
  'zero|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|one hundred',
  `(?:${englishTens})(?:[- ](?:${englishUnits}))?`, englishUnits,
].join('|');
const spelledChapterNumber = new RegExp(
  `^(?:kapitel|chapter|teil|part)\\s+(?:${chapterNumbers})(?=$|[\\s.:–—-])(.*)$`, 'iu'
);

function isChapterLine(text) {
  const line = text.trim().replace(/^#{1,2}\s*/, '').replace(/\s+#+$/, '');
  if (!line || line.length > 120 || /[\r\n]/.test(line)) return false;
  if (/^\d+\.\s+Kapitel$/iu.test(line)) return true;
  const label = /^(?:prolog|epilog|vorwort|nachwort|kapitel|chapter|teil|part)(.*)$/iu.exec(line);
  if (!label) return false;
  const suffix = label[1];
  // An ASCII hyphen without spaces joins a word or number range, as in "part-time" or "Kapitel 2-4".
  const titleSeparator = /^(?:\s*[:–—]\s*|\s+-\s*|-\s+)\S/u;
  if (!suffix || titleSeparator.test(suffix)) return true;
  const named = /^\s+\p{Lu}[\p{L}\p{M}]*(.*)$/u.exec(suffix);
  if (named && (!named[1] || titleSeparator.test(named[1]))) return true;
  const numbered = /^(?:kapitel|chapter|teil|part)(?:\s*\d+[a-z]?|\s+[IVXLCDM]+)(?=$|[\s.:–—-])(.*)$/iu.exec(line);
  const numberMatch = numbered || spelledChapterNumber.exec(line);
  if (!numberMatch) return false;
  const title = numberMatch[1];
  return /^\s*\.?$/.test(title) || titleSeparator.test(title) || /^(?:\.\s*|\s+)\p{Lu}[^.!?…]*$/u.test(title);
}

function chapterName(paragraph) {
  return paragraph.runs.map(run => run.text).join('').trim();
}

function hasEligiblePdfHeadingText(paragraph) {
  return /[\p{L}\p{Nd}]/u.test(chapterName(paragraph));
}

function splitChapters(paragraphs, chapterLevel, headingCounts, chapterCandidateCounts, sourceFormat) {
  const chapters = [];
  const leadingBlanks = [];
  const addChapter = title => {
    const chapter = { id: randomUUID(), title, status: 'idea', synopsis: '', notes: '', include: true, blocks: leadingBlanks.splice(0) };
    chapters.push(chapter);
    if (chapters.length > MAX_CHAPTERS) fail('Das Dokument enthält mehr als 2.000 Kapitelüberschriften. Teile es bitte vor dem Import auf.');
    return chapter;
  };
  const emptyBlock = attributes => ({ ...attributes, runs: [{ text: '' }] });
  let chapter, hasHeading = false, implicitFirstChapter = false;
  for (const paragraph of paragraphs) {
    if (sourceFormat === 'pdf' && paragraph.image) {
      if (!chapter) {
        implicitFirstChapter = true;
        chapter = addChapter('Importiertes Manuskript');
      }
      chapter.blocks.push({ ...emptyBlock(), image: paragraph.image });
      if (chapter.blocks.length > MAX_BLOCKS) fail('Ein Kapitel enthält zu viele Absätze für den sicheren Import.');
      continue;
    }
    const runs = normalizedRuns(paragraph.runs || []);
    let attributes = paragraph.attributes;
    const level = paragraph.sourceLevel;
    const hasText = runs.some(run => run.text.trim());
    const eligibleChapterStart = hasText && (sourceFormat !== 'pdf' || hasEligiblePdfHeadingText({ runs }));
    if (hasText && level >= 1 && level <= 6) {
      headingCounts[level] = (headingCounts[level] || 0) + 1;
      if (eligibleChapterStart) chapterCandidateCounts[level] = (chapterCandidateCounts[level] || 0) + 1;
    }
    const startsChapter = chapterLevel === null
      ? paragraph.heading && eligibleChapterStart
      : level === chapterLevel && eligibleChapterStart;
    if (startsChapter && hasText) {
      const title = chapterName(paragraph);
      chapter = addChapter(title.length <= 500 ? title : 'Importiertes Kapitel');
      hasHeading = true;
      if (title.length <= 500) {
        if (sourceFormat === 'docx') Object.assign(chapter,projectImportedTitleFormat(runs,attributes?.align));
        continue;
      }
      attributes = { ...attributes, heading: 2 };
    } else if (chapterLevel !== null && level >= 1 && level <= 6) {
      // Only H2..H6 are editor blocks. A non-selected H1 stays in place as H2.
      attributes = { ...attributes, heading: Math.max(2, level) };
    }
    if (!chapter && !hasText) {
      leadingBlanks.push(runs.length ? { ...attributes, runs } : emptyBlock(attributes));
      if (leadingBlanks.length > MAX_BLOCKS) fail('Das Dokument enthält zu viele leere Absätze vor dem ersten Text.');
      continue;
    }
    if (!chapter) {
      implicitFirstChapter = true;
      chapter = addChapter('Importiertes Manuskript');
    }
    const blocks = chapter.blocks;
    if (!runs.length) blocks.push(emptyBlock(attributes));
    let blockRuns = [], blockLength = 0;
    for (const run of runs) {
      let offset = 0;
      while (offset < run.text.length) {
        let end = offset + Math.min(800000 - blockLength, run.text.length - offset);
        if (end < run.text.length && /[\uD800-\uDBFF]/.test(run.text[end - 1]) && /[\uDC00-\uDFFF]/.test(run.text[end])) end--;
        if (end === offset) { blocks.push({ ...attributes, runs: normalizedRuns(blockRuns) }); blockRuns = []; blockLength = 0; continue; }
        blockRuns.push({ ...run, text: run.text.slice(offset, end) });
        blockLength += end - offset; offset = end;
        if (blockLength >= 800000) { blocks.push({ ...attributes, runs: normalizedRuns(blockRuns) }); blockRuns = []; blockLength = 0; }
      }
    }
    if (blockRuns.length) blocks.push({ ...attributes, runs: normalizedRuns(blockRuns) });
    if (blocks.length > MAX_BLOCKS) fail('Ein Kapitel enthält zu viele Absätze für den sicheren Import.');
  }
  if (!hasHeading && !chapters.some(chapter => chapter.blocks.some(block => block.runs.some(run => run.text.trim())))) fail('In der Datei wurde kein Manuskripttext gefunden.');
  for (const chapter of chapters) {
    if (!chapter.blocks.length) chapter.blocks.push(emptyBlock());
  }
  // Raster payloads already have their own bounded, model-compatible size budget.
  if (Buffer.byteLength(JSON.stringify(chapters, (key, value) => key === 'src' ? undefined : value)) > MAX_TEXT_BYTES) fail('Der importierte Text überschreitet das sichere Größenlimit von 18 MB. Bitte teile das Dokument auf.');
  return { chapters, outline: { implicitFirstChapter, headingCounts, chapterCandidateCounts } };
}

function decodePlainText(buffer) {
  if (buffer.length > MAX_TEXT_BYTES) fail('Die Textdatei ist für den sicheren Import zu groß.');
  let text, warning;
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    if ((buffer.length - 2) % 2) fail('Die UTF-16-Textdatei ist unvollständig oder beschädigt.');
    text = buffer.subarray(2).toString('utf16le');
  } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    if ((buffer.length - 2) % 2) fail('Die UTF-16-Textdatei ist unvollständig oder beschädigt.');
    const decoded = Buffer.from(buffer.subarray(2));
    decoded.swap16();
    text = decoded.toString('utf16le');
  } else try {
    text = utf8Fatal.decode(buffer);
  } catch {
    try { text = new TextDecoder('windows-1252', { fatal: true }).decode(buffer); warning = { code: 'TEXT_ENCODING', message: 'Die Datei war kein UTF-8-Text und wurde als Windows-1252/ANSI eingelesen. Bitte prüfe Umlaute und Sonderzeichen.' }; }
    catch { fail('Die Textdatei hat eine nicht unterstützte Zeichenkodierung. Bitte speichere sie als UTF-8.'); }
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  return { text, warning };
}

// Skip literal Markdown blocks when discovering headings. Keep their delimiters and line breaks editable.
function markdownLiteralEnd(lines, start, startsParagraph) {
  const opening = /^ {0,3}(\x60{3,}|~{3,})(.*)$/u.exec(lines[start]);
  if (opening && !(opening[1][0] === '\x60' && opening[2].includes('\x60'))) {
    for (let index = start + 1; index < lines.length; index++) {
      const closing = /^ {0,3}(\x60+|~+)[ \t]*$/u.exec(lines[index]);
      if (closing && closing[1][0] === opening[1][0] && closing[1].length >= opening[1].length) return index;
    }
    return lines.length - 1;
  }
  if (startsParagraph && /^(?: {4}|\t)/u.test(lines[start]) && lines[start].trim()) {
    let end = start;
    while (end + 1 < lines.length && /^(?: {4}|\t)/u.test(lines[end + 1])) end++;
    return end;
  }
  return -1;
}

function textParagraphs(text, markdown, explicitLevel, headingCounts, chapterCandidateCounts) {
  const paragraphs = [];
  const lines = text.split('\n'), bodyLines = [];
  if (lines.at(-1) === '') lines.pop(); // A terminating newline is not another paragraph.
  let afterSeparator = true;
  const isWrappedReference = index => {
    if (!bodyLines.length) return false;
    const previous = bodyLines.at(-1).trimEnd();
    const next = lines[index + 1]?.trimStart() || '';
    return !/[.!?…:;][\p{Pe}\p{Pf}"'“‘]*$/u.test(previous) && /^[\p{Ll},;:]/u.test(next) && !isChapterLine(next);
  };
  const flush = () => {
    if (!bodyLines.length) return;
    const value = markdown
      ? bodyLines.map((line, index) => {
        if (index === bodyLines.length - 1) return line.trim();
        if (/ {2,}$/.test(line)) return line.trim() + '\n';
        if (/(^|[^\\])(?:\\\\)*\\$/.test(line)) return line.trimEnd().slice(0, -1).trimStart() + '\n';
        return line.trim() + ' ';
      }).join('')
      : bodyLines.join('\n');
    paragraphs.push({ runs: [{ text: value }] });
    bodyLines.length = 0;
  };
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const rawLine = lines[lineIndex];
    const literalEnd = markdown ? markdownLiteralEnd(lines, lineIndex, !bodyLines.length) : -1;
    if (literalEnd >= lineIndex) {
      flush();
      paragraphs.push({ runs: [{ text: lines.slice(lineIndex, literalEnd + 1).join('\n') }] });
      lineIndex = literalEnd;
      afterSeparator = false;
      continue;
    }
    const value = rawLine.trim();
    if (!value) {
      flush();
      if (afterSeparator) paragraphs.push({ runs: [] });
      afterSeparator = true;
      continue;
    }
    afterSeparator = false;
    const marker = markdown && /^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/u.exec(rawLine);
    const level = marker ? marker[1].length : undefined;
    const title = marker ? (marker[2] || '').trim().replace(/(?:^|\s+)#+$/u, '').trimEnd() : '';
    const markdownHeading = level && (level <= 2 || explicitLevel);
    if (markdownHeading || (isChapterLine(value) && !isWrappedReference(lineIndex))) {
      flush();
      const content = markdownHeading ? title : markdown ? value : rawLine;
      paragraphs.push({ runs: content ? [{ text: content }] : [], sourceLevel: level, heading: true });
    } else {
      // Count deeper Markdown headings while preserving their literal text in automatic mode.
      if (level > 2 && title) {
        headingCounts[level] = (headingCounts[level] || 0) + 1;
        chapterCandidateCounts[level] = (chapterCandidateCounts[level] || 0) + 1;
      }
      bodyLines.push(rawLine);
    }
  }
  flush();
  return paragraphs;
}

// PDF.js omits discretionary hyphens from extracted text. Only reinsert one
// when the glyph stream agrees with the complete extracted page, in order.
async function restorePdfSoftHyphens(page, lines, pdfjs, lineJoiner) {
  const compact = value => value.replace(/\s/gu, '');
  if (!lines.some((line, i) => i > 0 && !isPdfParagraphBreak(lines[i - 1], line) &&
    lineJoiner.mayHaveHiddenHyphen(lines[i - 1].text, line.text))) return;
  const pageText = lines.map(line => compact(line.text)).join('');
  if (pageText.length > 250_000) return;
  const boundaries = new Set();
  let offset = 0;
  const ops = await page.getOperatorList({ annotationMode: pdfjs.AnnotationMode.DISABLE });
  for (let i = 0; i < ops.fnArray.length; i++) {
    if (ops.fnArray[i] !== pdfjs.OPS.showText) continue;
    for (const glyph of ops.argsArray[i][0]) {
      if (typeof glyph?.unicode !== 'string') continue;
      for (const ch of compact(glyph.unicode)) {
        if (ch === '\u00ad') boundaries.add(offset);
        else {
          if (!pageText.startsWith(ch, offset)) return;
          offset += ch.length;
        }
      }
    }
  }
  if (offset !== pageText.length) return;
  offset = 0;
  for (const [i, line] of lines.entries()) {
    offset += compact(line.text).length;
    const next = lines[i + 1];
    if (next && !isPdfParagraphBreak(line, next) && boundaries.has(offset)) line.text += '\u00ad';
  }
}

function isPdfParagraphBreak(a, b) {
  if (!a || !b) return false;
  if (a.group !== b.group) return true;
  return !a.group.role && a.y !== null && b.y !== null &&
    Math.abs(a.y - b.y) > Math.max(a.height, b.height) * 1.65;
}

function pdfVisualLines(group, preserveEmptyHeadings) {
  const lines = [], { items } = group;
  let current = null, previous = null;
  const commit = () => {
    if (current?.text.trim()) lines.push({ text: current.text.trim(), x: current.x, y: current.y, height: current.height, group, sourceItems: current.sourceItems });
    current = null; previous = null;
  };
  for (const item of items) {
    if (!item || typeof item.str !== 'string' || !item.str) { if (item?.hasEOL) commit(); continue; }
    const transform = Array.isArray(item.transform) ? item.transform : [];
    const x = Number.isFinite(transform[4]) ? transform[4] : null;
    const y = Number.isFinite(transform[5]) ? transform[5] : null;
    const height = Math.max(1, Number(item.height) || Math.hypot(Number(transform[0]) || 0, Number(transform[1]) || 0) || 12);
    const gapY = current && Number.isFinite(y) && Number.isFinite(current.y) ? Math.abs(y - current.y) : 0;
    const newLine = !!current && (gapY > Math.max(2, height * 0.45) || (previous && previous.forceBreak));
    if (newLine) commit();
    if (!current) current = { text: '', x, y, height, sourceItems: [] };
    if (item.str.trim()) current.sourceItems.push(item);
    if (previous && x !== null && previous.right !== null && x - previous.right > Math.max(1.5, height * 0.16) && !/\s$/.test(current.text) && !/^\s/.test(item.str)) current.text += ' ';
    current.text += item.str;
    current.height = Math.max(current.height, height);
    previous = { right: x !== null && Number.isFinite(item.width) ? x + item.width : null, forceBreak: !!item.hasEOL };
    if (item.hasEOL) commit();
  }
  commit();
  if (!lines.length && (group.role === 'P' || (preserveEmptyHeadings && /^H[1-6]$/.test(group.role)))) {
    lines.push({ text: '', height: 0, y: null, group });
  }
  return lines;
}

async function pdfPageParagraphs(items, tree, lineJoiner, page, pdfjs, explicitLevel, images, pageLabel) {
  const allLines = pdfTextGroups(items, tree).flatMap(group => pdfVisualLines(group, explicitLevel));
  // The optional glyph pass is only evidence for a join. A PDF with unsupported
  // drawing operations can still supply a usable text layer.
  try { await restorePdfSoftHyphens(page, allLines, pdfjs, lineJoiner); } catch {}
  // Keep the original stream available for glyph alignment. Remove only entire
  // matching lines, before paragraph reconstruction and picture anchoring.
  const viewport = page.getViewport({ scale: 1 });
  const pageNumbers = taggedPdfPageNumberItems(items, viewport, page.pageNumber, pageLabel);
  const lines = pageNumbers.size ? allLines.filter(line =>
    !line.sourceItems?.length || !line.sourceItems.every(item => pageNumbers.has(item))) : allLines;
  const imageSlots = images.length ? placeImagesBetweenLines(images, lines, viewport) : new Map();
  const paragraphs = [];
  let text = '', role = null;
  const flush = () => {
    if (text.trim()) {
      const level = role?.startsWith('H') ? Number(role[1]) : undefined;
      paragraphs.push({ runs: [{ text: text.trim() }], sourceLevel: level, heading: level === 1 || (role === 'P' && isChapterLine(text)),
        ...(level > 1 ? { attributes: { heading: level } } : {}) });
    }
    text = '';
  };
  for (const [index, line] of lines.entries()) {
    if (imageSlots.has(index)) { flush(); paragraphs.push(...imageSlots.get(index)); }
    const previous = lines[index - 1], next = lines[index + 1];
    const paragraphStart = !previous || imageSlots.has(index) || isPdfParagraphBreak(previous, line);
    // A short visual line can also be a reference inside a running sentence.
    const heading = !line.group.role && isChapterLine(line.text) && (paragraphStart || isPdfParagraphBreak(line, next) ||
      line.height > previous.height * 1.15 || /[.!?…][\p{Pe}\p{Pf}\p{Pi}"']*$/u.test(previous.text));
    if (previous && paragraphStart && !heading) lineJoiner.noteParagraphBreak(previous.text, line.text);
    if (heading || paragraphStart) flush();
    role = line.group.role;
    if (heading) paragraphs.push({ runs: [{ text: line.text }], heading });
    else if (!line.text) paragraphs.push({ runs: [] });
    else text = text ? lineJoiner.join(text, line.text) : line.text;
  }
  flush();
  if (imageSlots.has(lines.length)) paragraphs.push(...imageSlots.get(lines.length));
  return { paragraphs, omittedPageNumbers: allLines.length - lines.length };
}

async function parsePdf(buffer, explicitLevel) {
  const header = buffer.subarray(0, Math.min(buffer.length, 1024)).toString('latin1');
  if (!/^\s*(?:\uFEFF)?%PDF-/.test(header)) fail('Die Datei enthält keinen gültigen PDF-Kopf.');
  let pdfjs;
  try { pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'); }
  catch { fail('Die lokale PDF-Lesehilfe ist nicht installiert. Bitte installiere pdfjs-dist, bevor du PDF-Dateien importierst.'); }
  const { loadPdfLineJoiner } = await import('./language-engine/pdf-line-join.mjs');
  const lineJoiner = await loadPdfLineJoiner();
  let task, pdf, textRecoveryTask;
  const paragraphs = [];
  const imageImporter = new PdfImageImporter();
  let emptyPages = 0, textBytes = 0, previousPageTail = '', omittedPageNumbers = 0;
  try {
    const options = { isEvalSupported: false, useSystemFonts: true, disableAutoFetch: true, disableStream: true, verbosity: 0 };
    // Strict graphics evaluation reports decoder omissions (including oversized
    // source images) instead of silently turning an illustrated page into text.
    task = pdfjs.getDocument({ ...options, data: new Uint8Array(buffer), maxImageSize: MAX_PDF_IMAGE_PIXELS, stopAtErrors: true });
    pdf = await task.promise;
    if (!pdf.numPages || pdf.numPages > 2000) fail('Das PDF enthält keine Seiten oder mehr als 2.000 Seiten. Bitte teile es vor dem Import auf.');
    const pageLabels = await pdf.getPageLabels().catch(() => null);
    const recoveryPage = async number => {
      textRecoveryTask ??= pdfjs.getDocument({ ...options, data: new Uint8Array(buffer), maxImageSize: MAX_PDF_IMAGE_PIXELS });
      return (await textRecoveryTask.promise).getPage(number);
    };
    const readText = async page => {
      try { return await page.getTextContent({ includeMarkedContent: true }); }
      catch {
        // Preserve the historic tolerant text path for recoverable damage. This
        // second handle is lazy and uses the same source-image size limit.
        const recover = await recoveryPage(page.pageNumber);
        try { return await recover.getTextContent({ includeMarkedContent: true }); }
        finally { recover.cleanup(); }
      }
    };
    // Pure scans deliberately cannot be imported. Do not rasterize hundreds of
    // pages simply to discover at the end that none contained editable text.
    let firstTextPage = 0, firstContent;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const content = await readText(page);
      if (content.items.some(item => item.str?.trim())) { firstTextPage = number; firstContent = content; break; }
      page.cleanup();
    }
    if (!firstTextPage) fail('Das PDF enthält keinen auswählbaren Text. Es ist möglicherweise ein Scan oder ein Bild-PDF; automatische Texterkennung (OCR) ist nicht enthalten.');
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = pageNumber === firstTextPage ? firstContent : await readText(page);
      if (pageNumber === firstTextPage) firstContent = null;
      let hasText = false;
      for (const item of content.items || []) {
        if (typeof item?.str === 'string') {
          textBytes += Buffer.byteLength(item.str);
          if (item.str.trim()) hasText = true;
        }
        if (textBytes > MAX_TEXT_BYTES) { page.cleanup(); fail('Der aus dem PDF gelesene Text überschreitet das sichere Größenlimit von 18 MB. Bitte teile es vor dem Import auf.'); }
      }
      const tree = await page.getStructTree().catch(() => null);
      const images = await imageImporter.readPage(page, pdfjs, content.items || [], recoveryPage);
      const prepared = hasText || tree || images.length
        ? await pdfPageParagraphs(content.items || [], tree, lineJoiner, page, pdfjs, explicitLevel, images, pageLabels?.[pageNumber - 1])
        : { paragraphs: [], omittedPageNumbers: 0 };
      const pageParagraphs = prepared.paragraphs;
      omittedPageNumbers += prepared.omittedPageNumbers;
      if (prepared.omittedPageNumbers && !pageParagraphs.some(p => p.runs.some(run => run.text.trim()))) hasText = false;
      const first = pageParagraphs[0];
      if (previousPageTail && first?.runs.length && !first.heading) {
        lineJoiner.noteParagraphBreak(previousPageTail, first.runs[0].text);
      }
      previousPageTail = pageParagraphs.at(-1)?.runs[0]?.text ?? '';
      if (!hasText) emptyPages++;
      paragraphs.push(...pageParagraphs);
      page.cleanup();
      if (paragraphs.length > MAX_BLOCKS * 2) fail('Das PDF enthält zu viele Textabsätze. Bitte teile es vor dem Import auf.');
    }
  } catch (error) {
    if (error instanceof Error && /^(?:Der importierte Text|In der Datei|Das PDF|Die Datei|Importdateien|Der XML-Teil|Der aus dem PDF|ZIP|Das Dokument)/.test(error.message)) throw error;
    if (error?.name === 'PasswordException' || /password|encrypted|passwordexception/i.test(`${error?.name} ${error?.message}`)) fail('Das PDF ist kennwortgeschützt. Bitte entferne den Kennwortschutz und importiere es erneut.');
    if (/Invalid PDF|InvalidPDF|xref|Unexpected server response|FormatError/i.test(`${error?.name} ${error?.message}`)) fail('Das PDF ist beschädigt oder unvollständig und konnte nicht gelesen werden.');
    fail(`Das PDF konnte nicht sicher gelesen werden${error?.message ? `: ${String(error.message).slice(0, 160)}` : '.'}`);
  } finally {
    try { await task?.destroy(); } catch {}
    try { await textRecoveryTask?.destroy(); } catch {}
  }
  if (emptyPages === pdf.numPages || !paragraphs.length) fail('Das PDF enthält keinen auswählbaren Text. Es ist möglicherweise ein Scan oder ein Bild-PDF; automatische Texterkennung (OCR) ist nicht enthalten.');
  const warnings = [
    ...imageImporter.warnings,
    ...(omittedPageNumbers ? [{ code: 'PDF_PAGE_NUMBERS_OMITTED',
      message: `Als Seitenzahl markierte Randtexte wurden nicht als Manuskripttext übernommen (${omittedPageNumbers}).`,
      englishMessage: `Tagged page numbers in the page margins were excluded from the manuscript (${omittedPageNumbers}).` }] : []),
    { code: 'PDF_LAYOUT_LOSS', message: 'Der PDF-Text wird in Lesereihenfolge übernommen. Absatz- und Überschriftenmarkierungen werden genutzt, soweit vorhanden. Übrige Absatzgrenzen werden aus dem Seitenbild abgeleitet. Schriftformatierung und festes Seitenlayout werden nicht übernommen.' },
    { code: 'PDF_IMAGE_LAYOUT', message: 'Eingebettete Rasterbilder werden als sichtbare Bildausschnitte zwischen den Text eingefügt, nicht als Originaldateien. Komplexe Überlagerungen, Vektorzeichnungen und die exakte Seitenposition bleiben nicht erhalten. Bilder über 16 Megapixel kann der PDF-Decoder auslassen.',
      englishMessage: 'Embedded raster images are inserted between text as visible image regions, not original files. Complex overlaps, vector drawings and exact page positions are not preserved. The PDF decoder may omit images exceeding 16 megapixels.' },
    ...(lineJoiner.unresolved ? [{ code: 'PDF_HYPHENATION_REVIEW', message: `Bei ${lineJoiner.unresolved} Zeilenübergängen blieb ein nicht eindeutig bestimmbarer Bindestrich erhalten. Bitte prüfe diese Trennstellen in der Importvorschau; unbekannte oder mehrdeutige Wörter werden nicht automatisch zusammengezogen.` }] : []),
    ...(lineJoiner.paragraphContinuations ? [{ code: 'PDF_HYPHENATION_BOUNDARY', message: `An ${lineJoiner.paragraphContinuations} Absatz- oder Seitengrenze(n) steht ein mögliches getrenntes Wort. Die Absatzgrenzen wurden beibehalten. Bitte prüfe diese Stellen in der Importvorschau.` }] : []),
    ...(emptyPages ? [{ code: 'PDF_NO_TEXT_PAGES', message: `Auf ${emptyPages} von ${pdf.numPages} Seiten wurde kein auswählbarer Text gefunden. Leerabsätze können erhalten bleiben. Text in Bildern und Scans kann nur nach einer Texterkennung (OCR) importiert werden.` }] : [])
  ];
  return { paragraphs, warnings, sourceFormat: 'pdf' };
}

/** Import a local DOCX, ODT, PDF, TXT, or Markdown file without writing to disk.
 * The caller must let the user review the returned chapters before merging them
 * into an existing project. Each paragraph preserves its run-level bold/italic.
 */
export async function importDocument(input, filename, { chapterLevel = null } = {}) {
  if (chapterLevel !== null && chapterLevel !== 'manual' && (!Number.isInteger(chapterLevel) || chapterLevel < 1 || chapterLevel > 6)) {
    fail('Ungültige Kapitelebene.');
  }
  const headingCounts = {};
  const chapterCandidateCounts = {};
  const buffer = bytesOf(input, filename);
  const extension = filename.split(/[\\/]/).at(-1).split('.').at(-1).toLocaleLowerCase();
  let imported;
  if (['docx'].includes(extension)) imported = parseDocx(buffer);
  else if (extension === 'odt') imported = parseOdt(buffer);
  else if (extension === 'pdf') imported = await parsePdf(buffer, chapterLevel !== null);
  else if (['txt', 'md', 'markdown', 'text'].includes(extension)) {
    const decoded = decodePlainText(buffer);
    const markdown = extension !== 'txt' && extension !== 'text';
    imported = {
      paragraphs: textParagraphs(decoded.text, markdown, chapterLevel !== null, headingCounts, chapterCandidateCounts),
      warnings: decoded.warning ? [decoded.warning] : [],
      sourceFormat: markdown ? 'markdown' : 'txt'
    };
  } else fail('Dieses Dateiformat wird nicht unterstützt. Importiere Word als DOCX, LibreOffice als ODT, PDF als PDF oder Text als TXT/Markdown. Google Docs: Datei → Herunterladen → Microsoft Word (.docx), danach die DOCX-Datei importieren.');
  return {
    ...splitChapters(imported.paragraphs, chapterLevel, headingCounts, chapterCandidateCounts, imported.sourceFormat),
    warnings: imported.warnings,
    sourceFormat: imported.sourceFormat,
  };
}

export const importLimits = Object.freeze({ inputBytes: MAX_INPUT, expandedBytes: MAX_EXPANDED, textBytes: MAX_TEXT_BYTES });
