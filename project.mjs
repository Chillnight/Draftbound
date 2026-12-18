import { randomUUID } from 'node:crypto';
import { CURRENT_PROJECT_SCHEMA_VERSION } from './public/project-format.mjs';
import { copyBlockValue } from './public/scene-pack.mjs';
import { fonts } from './fonts.mjs';
import { DEFAULT_EDITOR_SETTINGS, LIST_FORMATS, MANUSCRIPT_RUN_LIMITS, MAX_LIST_START, defaultEditorSettings, isParagraphLineHeight, normalizeChapterTitleFormat, runStyleKey } from './public/format-tools.mjs';
import { normalizeTrim } from './public/document-layout.mjs';
import { validateAuthorData, sceneAuthorMetadata, relationshipMetadata, timelineMetadata } from './author-schema.mjs';
import {normalizeLanguageSettings} from './language-project.mjs';
import { countWords } from './language-engine/analysis/word-pattern.mjs';
import { corkboardSceneIds, PROJECT_SCHEMA_WITH_CORKBOARD, validateCorkboardLayout } from './public/corkboard-model.mjs';
import { CREATIVE_CORKBOARD_SCHEMA, validateBoardCollection } from './public/corkboard-creative-model.mjs';
import { FREE_MANUSCRIPT_IMAGE_SCHEMA, MANUSCRIPT_IMAGE_SCHEMA, MAX_MANUSCRIPT_IMAGE_DATA_CHARS, manuscriptImageDataChars, normalizeManuscriptImage, requiredManuscriptImageSchema, requiredSnapshotImageSchema } from './public/manuscript-image-model.mjs';

import {SCRAPS_SCHEMA, SCRAP_STATUS_SCHEMA, MAX_SCRAPS, MAX_SCRAP_TEXT} from './public/scraps-model.mjs';

export const wordCount = text => countWords(text);
export const blockText = block => block.runs.map(run => run.text).join('');
export const blocksText = blocks => blocks.map(blockText).join('\n\n');
export const chapterText = chapter => blocksText(chapter.blocks);
export const isExternalizedProjectSchema = version => version === 3 || version === PROJECT_SCHEMA_WITH_CORKBOARD || version === CREATIVE_CORKBOARD_SCHEMA || version === MANUSCRIPT_IMAGE_SCHEMA || version === FREE_MANUSCRIPT_IMAGE_SCHEMA || version === SCRAPS_SCHEMA || version === SCRAP_STATUS_SCHEMA;
const blankBlock = () => ({ runs: [{ text: '' }] });
function sameBlocks(left, right) {
  return left.length === right.length && left.every((block, index) =>
    block === right[index] || JSON.stringify(block) === JSON.stringify(right[index]));
}

/** Flatten scenes for existing chapter/review/export consumers. Empty blocks between scenes mark their boundaries. */
export function flattenScenes(scenes) {
  return flattenBlocks(scenes,true);
}

function flattenBlocks(scenes, copy) {
  const blocks = [];
  for (const [index, scene] of scenes.entries()) {
    if (index) blocks.push(blankBlock());
    for (const block of scene.blocks) blocks.push(copy ? copyBlockValue(block) : block);
  }
  return blocks;
}

function defaultScene(chapterId, title, blocks) {
  return { id: `${chapterId}-scene`, title, status: 'idea', synopsis: '', notes: '', tags: '', pov: '', place: '', storyline: '', blocks: copyBlockValue(blocks), include: true, wordGoal: 0, modifiedAt: '', links: [] };
}

/** Legacy writers stored two editable views. Only migrate when they describe the same manuscript. */
export function hasConflictingManuscriptViews(project) {
  const chapters = [...(project.chapters ?? []), ...(project.trash ?? []).filter(entry => entry.type === 'chapter').map(entry => entry.item),
    ...(project.snapshots ?? []).filter(record => record.targetType === 'chapter')];
  return chapters.some(chapter => Array.isArray(chapter.blocks) && Array.isArray(chapter.scenes) &&
    !sameBlocks(validateBlocks(chapter.blocks), validateBlocks(flattenBlocks(chapter.scenes.map(scene => ({blocks:scene.blocks ?? []})), false))));
}

export function createProject() {
  const chapterId = randomUUID();
  const blocks = [blankBlock()];
  const scene = defaultScene(chapterId, 'Szene 1', blocks);
  return { schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION, comments: [], collections: [], statistics: { days: {} }, workspace: {}, id: randomUUID(), title: 'Mein Roman', author: '', language: 'de-AT', writingMode: 'scenes', goal: 80000, dailyGoal: 500,
    writingProgress: {}, trim: 'a5', languageSettings:normalizeLanguageSettings(), approvedNamePairs:[],
    compileSettings: { titlePage: true, chapterHeadings: true, pageBreaks: true, sceneSeparator: '', typography:false, hyphenation:false, quoteStyle:'regional', numberGrouping:'regional', ligatureSuppression:true },
    editorSettings: defaultEditorSettings(),
    chapters: [{ id: chapterId, title: 'Kapitel 1', status: 'idea', synopsis: '', notes: '', tags: '', pov: '', place: '', storyline: '', include: true, scenes: [scene], blocks },
    ], font: 'Georgia', personalWords: [], dictionaries: [], notes: [], world: [], relationships: [], timeline: [], research: [], trash: [] };
}

export function normalizeProjectTitle(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 500) {
    throw new Error('Der Projekttitel muss zwischen 1 und 500 Zeichen lang sein.');
  }
  return value.trim();
}

// Series book IDs use the project folder name and require ASCII identifiers.
export function projectFolderPrefix(title, { asciiOnly = false } = {}) {
  let slug = String(title).normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ßẞ]/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[øØ]/g, 'o').replace(/[łŁ]/g, 'l')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(asciiOnly ? /[^a-zA-Z0-9._ -]/g : /[^\p{L}\p{N}._ -]/gu, ' ')
    .replace(/[. ]+$/g, '')
    .trim()
    .replace(/[ ._-]+/g, '-');
  slug = Array.from(slug).slice(0, 70).join('').replace(/[-. ]+$/g, '').toLowerCase();
  if (asciiOnly) slug = slug.replace(/^-+/, '');
  if (!slug || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(slug)) slug = 'roman';
  return slug;
}

function str(value, max, name) {
  if (typeof value !== 'string' || value.length > max) throw new Error(`Ungültiges Feld: ${name}`);
  return value;
}
function optionalString(value, max, name, fallback = '') {
  return str(value === undefined ? fallback : value, max, name);
}
function list(value, max, name) {
  if (!Array.isArray(value) || value.length > max) throw new Error(`Ungültige Liste: ${name}`);
  return value;
}
function optionalList(value, max, name) {
  return list(value === undefined ? [] : value, max, name);
}
function obj(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Ungültiges Feld: ${name}`);
  return value;
}
function bool(value, fallback = false) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw new Error('Ungültiges boolesches Feld.');
  return value;
}
function boundedInt(value, fallback, min, max, name) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Ungültiger Wert: ${name}`);
  return value;
}
function enumValue(value, allowed, fallback, name) {
  if (value === undefined) return fallback;
  if (!allowed.includes(value)) throw new Error(`Ungültiger Wert: ${name}`);
  return value;
}
const editorSettingRanges = {
  fontSize: [6, 72],
  lineHeight: [1, 3],
  paragraphSpacing: [0, 36],
  firstLineIndent: [0, 15],
  textWidth: [60, 240]
};
export function normalizeEditorSettings(value) {
  const source = value === undefined ? {} : obj(value, 'Editor-Einstellungen');
  const allowedKeys = new Set([...Object.keys(editorSettingRanges), 'paragraphMode', 'textWidthMode']);
  for (const key of Object.keys(source)) {
    if (!allowedKeys.has(key)) throw new Error(`Ungültige Editor-Einstellung: ${key}`);
  }
  const settings = {};
  for (const [key, [min, max]] of Object.entries(editorSettingRanges)) {
    const setting = source[key];
    if (setting === undefined) settings[key] = DEFAULT_EDITOR_SETTINGS[key];
    else if (typeof setting !== 'number' || !Number.isFinite(setting) || setting < min || setting > max) {
      throw new Error(`Ungültiger Editor-Wert: ${key}`);
    } else settings[key] = setting;
  }
  settings.paragraphMode = enumValue(source.paragraphMode, ['book', 'normal'], DEFAULT_EDITOR_SETTINGS.paragraphMode, 'Absatzmodus');
  settings.textWidthMode = enumValue(source.textWidthMode, ['auto', 'manual'], source.textWidth === undefined || source.textWidth === 120 ? 'auto' : 'manual', 'Textbreitenmodus');
  return settings;
}
export function exportEditorSettings(value, bookParagraphs) {
  const settings = normalizeEditorSettings(value);
  if (bookParagraphs !== true) return settings;
  return {
    ...settings,
    paragraphMode: DEFAULT_EDITOR_SETTINGS.paragraphMode,
    paragraphSpacing: DEFAULT_EDITOR_SETTINGS.paragraphSpacing,
    firstLineIndent: DEFAULT_EDITOR_SETTINGS.firstLineIndent,
  };
}
function idString(value, name = 'ID') {
  str(value, 100, name);
  if (!/^[\w-]+$/.test(value)) throw new Error(`Ungültiges Feld: ${name}`);
  return value;
}
function ref(value, name = 'Verknüpfung', max = 100) { return str(value, max, name); }
function status(value, fallback = 'idea') {
  if (value === undefined) return fallback;
  if (!['idea', 'draft', 'revision', 'done'].includes(value)) throw new Error('Ungültiger Status.');
  return value;
}
function validDateTime(value, name) {
  str(value, 100, name);
  if (!value || Number.isNaN(Date.parse(value))) throw new Error(`Ungültiges Feld: ${name}`);
  return value;
}
export function validateBlocks(value, name = 'Absätze') {
  return list(value, 50000, name).map(block => {
    if (block?.image !== undefined) {
      if (!Array.isArray(block.runs) || block.runs.length !== 1 || block.runs[0]?.text !== '' ||
          Object.keys(block.runs[0]).length !== 1 || Object.keys(block).some(key => key !== 'image' && key !== 'runs'))
        throw new Error('Das Manuskriptbild muss ein eigener Absatz sein.');
      return { runs: [{ text: '' }], image: normalizeManuscriptImage(block.image) };
    }
    const heading = block?.heading;
    if (heading !== undefined && (!Number.isInteger(heading) || heading < 2 || heading > 6)) throw new Error('Ungültige Absatzüberschrift.');
    const kind = enumValue(block?.kind, ['quote'], undefined, 'Absatzart');
    const align = enumValue(block?.align, ['left', 'center', 'right', 'justify'], undefined, 'Absatzausrichtung');
    const lineHeight = block?.lineHeight;
    const ruleBelow = bool(block?.ruleBelow);
    if (lineHeight !== undefined && !isParagraphLineHeight(lineHeight)) throw new Error('Ungültige Zeilenhöhe im Absatz.');
    const listKind = enumValue(block?.list, ['bullet', 'number'], undefined, 'Listenart');
    const listLevel = block?.listLevel === undefined ? undefined : boundedInt(block.listLevel, 0, 0, 8, 'Listenebene');
    const listStart = boundedInt(block?.listStart, undefined, 0, MAX_LIST_START, 'Listenanfang');
    const listFormat = enumValue(block?.listFormat, LIST_FORMATS, undefined, 'Nummerierungsformat');
    if (listKind !== 'number' && (listStart !== undefined || listFormat !== undefined))
      throw new Error('Eine Nummerierung braucht einen nummerierten Listeneintrag.');
    if (block?.indent !== undefined && (typeof block.indent !== 'number' || !Number.isFinite(block.indent) || block.indent < 0 || block.indent > 50)) {
      throw new Error('Ungültiger Absatz-Einzug.');
    }
    if ((heading !== undefined && kind !== undefined) || (listKind !== undefined && (heading !== undefined || kind !== undefined))) {
      throw new Error('Ein Absatz kann nicht zugleich Überschrift, Zitat oder Listeneintrag sein.');
    }
    if (listLevel !== undefined && listKind === undefined) throw new Error('Eine Listenebene braucht einen Listeneintrag.');
    const runs = [];
    for (const source of list(block?.runs, MANUSCRIPT_RUN_LIMITS.segments, 'Textsegmente')) {
      const family = source?.fontFamily;
      if (family !== undefined && !fonts.includes(family)) throw new Error('Ungültige Textschriftart.');
      const size = source?.fontSize;
      if (size !== undefined && (typeof size !== 'number' || !Number.isFinite(size) || size < 6 || size > 72)) throw new Error('Ungültige Textschriftgröße.');
      const run = { text: str(source?.text, MANUSCRIPT_RUN_LIMITS.text, 'Text'),
        ...(source?.bold === undefined ? {} : { bold: bool(source.bold) }), ...(bool(source?.italic) ? { italic: true } : {}),
        ...(bool(source?.underline) ? { underline: true } : {}), ...(bool(source?.strike) ? { strike: true } : {}),
        ...(enumValue(source?.script, ['super', 'sub'], undefined, 'Textskript') === undefined ? {} : { script: source.script }),
        ...(family === undefined ? {} : { fontFamily: family }), ...(size === undefined ? {} : { fontSize: size }) };
      const previous = runs.at(-1);
      if (previous && runStyleKey(previous) === runStyleKey(run)) previous.text += run.text;
      else runs.push(run);
    }
    return { ...(heading === undefined ? {} : { heading }),
    ...(kind === undefined ? {} : { kind }), ...(listKind === undefined ? {} : { list: listKind }),
    ...(listLevel === undefined || listLevel === 0 ? {} : { listLevel }),
    ...(listStart === undefined ? {} : { listStart }),
    ...(listFormat === undefined ? {} : { listFormat }),
    ...(block?.indent === undefined || block.indent === 0 ? {} : { indent: block.indent }),
    ...(align === undefined ? {} : { align }),
    ...(lineHeight === undefined ? {} : { lineHeight }),
    ...(ruleBelow ? { ruleBelow: true } : {}),
    runs
  };
  });
}
function generatedSceneId(chapterId, usedIds, reservedIds = usedIds) {
  const base = `${chapterId.slice(0, 90)}-scene`;
  let candidate = base, suffix = 2;
  while (usedIds.has(candidate) || reservedIds.has(candidate)) candidate = `${base.slice(0, 96 - String(suffix).length)}-${suffix++}`;
  return candidate;
}
function sceneRecord(raw, index, chapter, registerId, { legacy = false, register = true } = {}) {
  const source = obj(raw, 'Szene');
  let sceneId;
  if (register) {
    // Old templates often cloned a chapter and changed only its chapter ID.
    // Rebase that generated first-scene ID; arbitrary duplicate scene IDs remain invalid.
    const staleGeneratedId = index === 0 && registerId.usedIds.has(source.id) && typeof source.id === 'string' && source.id.endsWith('-scene') && source.id !== `${chapter.id}-scene`;
    sceneId = staleGeneratedId ? generatedSceneId(chapter.id, registerId.usedIds, registerId.reservedIds) : registerId(source.id, 'Szenen-ID');
    if (staleGeneratedId) sceneId = registerId.unregistered(sceneId, 'Szenen-ID');
  } else sceneId = idString(source.id, 'Szenen-ID');
  const blocks = source.blocks === undefined ? (legacy ? copyBlockValue(chapter.blocks) : []) : validateBlocks(source.blocks, 'Szenenabsätze');
  return { id: sceneId, title: str(source.title === undefined ? (legacy ? chapter.title : `Szene ${index + 1}`) : source.title, 500, 'Szenentitel'),
    status: status(source.status, chapter.status), synopsis: optionalString(source.synopsis, 50000, 'Szenenzusammenfassung'),
    notes: optionalString(source.notes, 100000, 'Szenennotizen'), tags: optionalString(source.tags, 4000, 'Szenenmarkierungen'),
    pov: optionalString(source.pov, 2000, 'Erzählperspektive'), place: optionalString(source.place, 2000, 'Szenenort'),
    storyline: optionalString(source.storyline, 2000, 'Handlungsstrang'), blocks, include: bool(source.include, true), ...sceneAuthorMetadata(source) };
}
function registerFactory(ids, reservedIds = new Set()) {
  const register = (value, name = 'ID') => {
    const next = idString(value, name);
    if (ids.has(next)) throw new Error('Projekt enthält ungültige oder doppelte IDs.');
    ids.add(next);
    return next;
  };
  register.usedIds = ids;
  register.reservedIds = reservedIds;
  register.unregistered = (value, name = 'ID') => {
    const next = idString(value, name);
    if (ids.has(next)) throw new Error('Projekt enthält ungültige oder doppelte IDs.');
    ids.add(next);
    return next;
  };
  return register;
}
function chapterRecord(raw, registerId, { snapshot = false } = {}) {
  const source = obj(raw, 'Kapitel');
  const chapterId = snapshot ? idString(source.id, 'Kapitel-ID') : registerId(source.id, 'Kapitel-ID');
  const titleFormat = normalizeChapterTitleFormat(source.titleFormat);
  const chapter = { id: chapterId, title: str(source.title, 500, 'Kapiteltitel'), status: status(source.status),
    ...(titleFormat ? { titleFormat } : {}),
    synopsis: str(source.synopsis, 50000, 'Zusammenfassung'), notes: str(source.notes, 100000, 'Kapitelnotizen'),
    tags: optionalString(source.tags, 4000, 'Kapitelmarkierungen'), pov: optionalString(source.pov, 2000, 'Erzählperspektive'),
    place: optionalString(source.place, 2000, 'Kapitelort'), storyline: optionalString(source.storyline, 2000, 'Handlungsstrang'), include: bool(source.include, true) };
  chapter.blocks = source.blocks === undefined ? undefined : validateBlocks(source.blocks);
  const rawScenes = source.scenes;
  if (rawScenes === undefined) {
    if (!chapter.blocks) throw new Error('Ungültige Liste: Absätze');
    const id = generatedSceneId(chapterId, registerId.usedIds, registerId.reservedIds);
    const registeredSceneId = registerId.unregistered(id, 'Szenen-ID');
    chapter.scenes = [sceneRecord({ id: registeredSceneId, title: chapter.title, blocks: chapter.blocks, status: chapter.status }, 0, chapter,
      registerId, { legacy: true, register: false })];
  } else {
    const sourceScenes = list(rawScenes, 10000, 'Szenen');
    if (!sourceScenes.length) throw new Error('Ein Kapitel muss mindestens eine Szene enthalten.');
    if (snapshot) {
      const sceneIds = new Set();
      for (const scene of sourceScenes) {
        const sceneId = idString(scene?.id, 'Szenen-ID');
        if (sceneIds.has(sceneId)) throw new Error('Der Schnappschuss enthält doppelte Szenen-IDs.');
        sceneIds.add(sceneId);
      }
    }
    chapter.scenes = sourceScenes.map((scene, index) => sceneRecord(scene, index, chapter, registerId, { register: !snapshot }));
    // With exactly one scene the legacy flat manuscript is an unambiguous
    // edit target. Older clients know only chapter.blocks, so preserve their
    // text and formatting when they submit a changed compatibility view.
    if (!snapshot && chapter.blocks) {
      const blocksFromScenes = flattenBlocks(chapter.scenes, false);
      const hasImages = chapter.blocks.some(block => block.image) || blocksFromScenes.some(block => block.image);
      if (hasImages && !sameBlocks(chapter.blocks.filter(block => block.image),
          blocksFromScenes.filter(block => block.image))) {
        throw new Error('Das Manuskriptbild stimmt nicht mit seiner Szene überein.');
      }
      if (!hasImages && chapter.scenes.length === 1 &&
          !sameBlocks(chapter.blocks, blocksFromScenes)) {
        chapter.scenes[0].blocks = copyBlockValue(chapter.blocks);
      }
    }
  }
  if (snapshot && !chapter.scenes.length) throw new Error('Ein Kapitel-Schnappschuss muss mindestens eine Szene enthalten.');
  chapter.blocks = flattenScenes(chapter.scenes);
  return chapter;
}

export function validateProject(p) {
  obj(p, 'Projekt');
  const storesSnapshotsExternally = isExternalizedProjectSchema(p.schemaVersion);
  if (!storesSnapshotsExternally && p.schemaVersion !== 1 && p.schemaVersion !== 2) throw new Error('Diese Projektversion wird nicht unterstützt.');
  const ids = new Set();
  // Reserve IDs found later in the document before generating legacy scene IDs.
  // This prevents a generated `${chapterId}-scene` from colliding with a note,
  // world entry, or chapter that appears later in serialization order.
  const reservedIds = new Set();
  const reserve = value => { if (typeof value === 'string') reservedIds.add(value); };
  const reserveRecord = record => {
    if (!record || typeof record !== 'object') return;
    reserve(record.id);
    if (record.type === 'chapter' && record.item) reserveRecord(record.item);
    if (record.type === 'scene' && record.item) reserveRecord(record.item);
    if (Array.isArray(record.scenes)) record.scenes.forEach(reserveRecord);
    if (Array.isArray(record.item?.scenes)) record.item.scenes.forEach(reserveRecord);
  };
  reserve(p.id);
  for (const chapter of Array.isArray(p.chapters) ? p.chapters : []) reserveRecord(chapter);
  for (const key of ['notes', 'world', 'dictionaries', 'relationships', 'timeline', 'research', 'trash', 'snapshots', 'comments', 'collections', 'scraps']) {
    if (Array.isArray(p[key])) p[key].forEach(reserveRecord);
  }
  const id = registerFactory(ids, reservedIds);
  const projectId = id(p.id, 'Projekt-ID');
  const chapters = list(p.chapters, 2000, 'Kapitel').map(c => chapterRecord(c, id));
  if (Object.hasOwn(p, 'scraps') && p.schemaVersion < SCRAPS_SCHEMA) throw new Error('Scrapped benötigt Projektschema 8.');
  const scraps = p.schemaVersion >= SCRAPS_SCHEMA ? optionalList(p.scraps, MAX_SCRAPS, 'Scrapped').map(raw => {
    const row = obj(raw, 'Scrapped');
    const text = str(row.text, MAX_SCRAP_TEXT, 'Scrapped-Text');
    if (!text.trim() || !Array.isArray(row.blocks) || row.blocks.some(block => block?.image !== undefined)) throw new Error('Ungültiger Scrapped-Text.');
    const blocks = validateBlocks(row.blocks, 'Scrapped-Absätze');
    if (blocksText(blocks) !== text) throw new Error('Scrapped-Text und Formatierung stimmen nicht überein.');
    if (Object.hasOwn(row, 'incorporated') && (row.incorporated !== true || p.schemaVersion < SCRAP_STATUS_SCHEMA))
      throw new Error('Ungültiger Scrapped-Status für diese Projektversion.');
    if (Object.hasOwn(row, 'pendingMove') && (row.incorporated || typeof row.pendingMove !== 'string' || !/^[a-f0-9]{64}$/.test(row.pendingMove)))
      throw new Error('Ungültige Kennung für eine ausstehende Scrapped-Verschiebung.');
    return {id:id(row.id,'Scrapped-ID'), createdAt:validDateTime(row.createdAt, 'Scrapped-Datum'),
      chapterTitle:str(row.chapterTitle,500,'Scrapped-Kapitel'), sceneTitle:str(row.sceneTitle,500,'Scrapped-Szene'), text, blocks,
      ...(row.pendingMove ? {pendingMove:row.pendingMove} : {}),
      ...(row.incorporated === true ? {incorporated: true} : {})};
  }) : undefined;
  const notes = optionalList(p.notes, 10000, 'Notizen').map(n => ({ id: id(n.id, 'Notiz-ID'), title: str(n.title, 500, 'Notiztitel'), content: str(n.content, 1000000, 'Notiz'), links: optionalList(n.links, 10000, 'Verknüpfungen').map(x => ref(x)) }));
  const world = optionalList(p.world, 10000, 'Welteinträge').map(w => {
    const entry={ id: id(w.id, 'Welteintrag-ID'), title: str(w.title, 500, 'Name'),
      category: enumValue(w.category, ['character', 'place', 'group', 'lore', 'event'], 'lore', 'Weltkategorie'),
      summary: optionalString(w.summary, 10000, 'Kurzbeschreibung'), details: optionalString(w.details, 1000000, 'Details'),
      tags: optionalString(w.tags, 2000, 'Schlagwörter'), aliases: optionalString(w.aliases, 4000, 'Aliasnamen'),
      appearance: optionalString(w.appearance, 30000, 'Aussehen & Kleidung'), age: optionalString(w.age, 500, 'Alter'),
      role: optionalString(w.role, 2000, 'Rolle'), traits: optionalString(w.traits, 30000, 'Eigenschaften'),
      links: optionalList(w.links, 10000, 'Verknüpfungen').map(x => ref(x)), scope: enumValue(w.scope, ['book', 'series'], 'book', 'Weltbereich') };
    // Omitted kind keeps the W6 category-derived defaults for older projects.
    if(w.kind!==undefined)entry.kind=enumValue(w.kind,['name','place','people','noun','adjective','verb'],undefined,'Wortart');
    if(w.plural!==undefined)entry.plural=str(w.plural,100,'Pluralform');
    if(w.forms!==undefined)entry.forms=optionalList(w.forms,100,'Wortformen').map(form=>str(form,100,'Wortform'));
    return entry;
  });
  const approvedNamePairs=optionalList(p.approvedNamePairs,10000,'Bestätigte Namenspaare').map(pair=>{
    if(!Array.isArray(pair)||pair.length!==2)throw new Error('Ungültiges bestätigtes Namenpaar.');
    return pair.map(name=>{
      const value=str(name,100,'Bestätigter Name');
      if(!value||value!==value.normalize('NFC'))throw new Error('Ungültiges bestätigtes Namenpaar.');
      return value;
    });
  });
  const personalWords = optionalList(p.personalWords, 20000, 'Eigene Wörter').map(w => str(w, 100, 'Wörterbucheintrag'));
  const dictionaries = optionalList(p.dictionaries, 50, 'Eigene Wörterbücher').map(d => ({ id: id(d.id, 'Wörterbuch-ID'), name: str(d.name, 500, 'Wörterbuchname'),
    words: optionalList(d.words, 20000, 'Wörterbucheinträge').map(word => str(word, 100, 'Wörterbucheintrag')) }));
  if (dictionaries.reduce((n, dictionary) => n + dictionary.words.length, 0) > 50000) throw new Error('Zu viele Wörter in eigenen Wörterbüchern.');
  const relationships = optionalList(p.relationships, 20000, 'Beziehungen').map(record => ({ id: id(record.id, 'Beziehungs-ID'),
    fromId: ref(record.fromId, 'Beziehungsquelle'), toId: ref(record.toId, 'Beziehungsziel'), type: optionalString(record.type, 500, 'Beziehungstyp'),
    description: optionalString(record.description, 30000, 'Beziehungsbeschreibung'), ...relationshipMetadata(record) }));
  const timeline = optionalList(p.timeline, 20000, 'Zeitleiste').map(event => ({ id: id(event.id, 'Ereignis-ID'), title: str(event.title, 500, 'Ereignistitel'),
    date: optionalString(event.date, 100, 'Ereigniszeit'), description: optionalString(event.description, 100000, 'Ereignisbeschreibung'),
    links: optionalList(event.links, 10000, 'Ereignisverknüpfungen').map(link => ref(link)), ...timelineMetadata(event) }));
  const research = optionalList(p.research, 10000, 'Recherche').map(record => ({ id: id(record.id, 'Recherche-ID'), title: str(record.title, 500, 'Recherchetitel'),
    content: optionalString(record.content, 1000000, 'Recherchetext'), source: optionalString(record.source, 4000, 'Recherchequelle'), tags: optionalString(record.tags, 2000, 'Recherchemarkierungen') }));
  const rawProgress = obj(p.writingProgress === undefined ? {} : p.writingProgress, 'Schreibfortschritt');
  const progressDates = Object.keys(rawProgress);
  if (progressDates.length > 20000) throw new Error('Zu viele Schreibfortschritt-Tage.');
  const writingProgress = {};
  for (const date of progressDates) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) {
      throw new Error('Ungültiges Fortschrittsdatum.');
    }
    writingProgress[date] = boundedInt(rawProgress[date], 0, 0, 10000000, 'Fortschrittswörter');
  }
  const trash = optionalList(p.trash, 100, 'Papierkorb').map(record => {
    const source = obj(record, 'Papierkorbeintrag');
    const kind = source.type;
    if (!['chapter', 'scene'].includes(kind)) throw new Error('Ungültiger Papierkorbeintrag.');
    const item = kind === 'chapter' ? chapterRecord(source.item, id) : sceneRecord(source.item, 0, { id: source.parentChapterId, status: 'idea', title: '' }, id);
    const targetId = ref(source.targetId, 'Papierkorbziel');
    if (targetId !== item.id) throw new Error('Ungültiges Papierkorbziel.');
    const parentChapterId = source.parentChapterId === null || source.parentChapterId === undefined ? null : ref(source.parentChapterId, 'Kapitelverknüpfung');
    return { id: id(source.id, 'Papierkorb-ID'), type: kind, targetId, parentChapterId,
      position: boundedInt(source.position, 0, 0, 10000, 'Papierkorbposition'), deletedAt: validDateTime(source.deletedAt, 'Löschdatum'), item };
  });
  const authorData = validateAuthorData(p, id);
  const imageChars = manuscriptImageDataChars({ chapters, trash });
  if (imageChars > MAX_MANUSCRIPT_IMAGE_DATA_CHARS) throw new Error('Die Manuskriptbilder überschreiten das gemeinsame Speicherlimit.');
  const requiredImageSchema = requiredManuscriptImageSchema({ chapters, trash });
  if (p.schemaVersion < requiredImageSchema) throw new Error('Manuskriptbilder benötigen Projektschema ' + requiredImageSchema + '.');
  if (p.schemaVersion === CREATIVE_CORKBOARD_SCHEMA ||
      p.schemaVersion >= MANUSCRIPT_IMAGE_SCHEMA && p.workspace?.corkboard?.version === 2) {
    authorData.workspace.corkboard = validateBoardCollection(p.workspace?.corkboard);
  } else if (Object.hasOwn(p.workspace ?? {}, 'corkboard')) {
    if (p.schemaVersion !== PROJECT_SCHEMA_WITH_CORKBOARD && p.schemaVersion < MANUSCRIPT_IMAGE_SCHEMA) throw new Error('Gespeicherte Corkboard-Anordnungen benötigen Projektschema 4.');
    authorData.workspace.corkboard = validateCorkboardLayout(p.workspace.corkboard, corkboardSceneIds({ chapters, trash }));
  }
  // Projects with external snapshots must not write them back into project.json.
  if (storesSnapshotsExternally && p.snapshots !== undefined && !(Array.isArray(p.snapshots) && p.snapshots.length === 0)) {
    throw new Error(`Ungültige Liste: Schnappschüsse (Schema-${p.schemaVersion}-Projekte enthalten keine eingebetteten Schnappschüsse).`);
  }
  const snapshots = storesSnapshotsExternally ? undefined
    : optionalList(p.snapshots, 50, 'Schnappschüsse').map(record => snapshotRecord(record, id, authorData.snapshotComments));
  if (snapshots?.some(record => requiredSnapshotImageSchema(record) > p.schemaVersion))
    throw new Error('Das alte Projektformat unterstützt keine eingebetteten Schnappschüsse mit Manuskriptbildern.');
  const compile = obj(p.compileSettings === undefined ? {} : p.compileSettings, 'Druckeinstellungen');
  const compileSettings = { titlePage: bool(compile.titlePage, true), chapterHeadings: bool(compile.chapterHeadings, true),
    pageBreaks: bool(compile.pageBreaks, true), sceneSeparator: str(compile.sceneSeparator === undefined ? '' : compile.sceneSeparator, 100, 'Szenentrenner'),
    typography:bool(compile.typography,false), hyphenation:bool(compile.hyphenation,false),
    quoteStyle:enumValue(compile.quoteStyle,['regional','german','guillemets','swiss'],'regional','Zitatstil'),
    numberGrouping:enumValue(compile.numberGrouping,['regional','none'],'regional','Zahlengruppierung'),
    ligatureSuppression:bool(compile.ligatureSuppression,true) };
  const editorSettings = normalizeEditorSettings(p.editorSettings);
  const language = enumValue(p.language, ['de-AT', 'de-DE', 'de-CH', 'en'], 'de-AT', 'Dokumentsprache');
  const languageSettings=normalizeLanguageSettings(p.languageSettings,{migrateStyleDefaults:true});
  if(language!=='en')languageSettings.fantasyLexicon=true;
  const writingMode = enumValue(p.writingMode, ['chapter', 'scenes', 'book'], 'scenes', 'Schreibmodus');
  const goal = boundedInt(p.goal, 80000, 0, 10000000, 'Wortziel');
  const trim = normalizeTrim(p.trim);
  const font = p.font === undefined ? 'Georgia' : p.font;
  if (!fonts.includes(font)) throw new Error('Ungültige Schriftart.');
  const { snapshotComments: _snapshotValidator, ...authorFields } = authorData;
  return { schemaVersion: storesSnapshotsExternally ? p.schemaVersion : 2, ...authorFields, ...(scraps ? {scraps} : {}), id: projectId, title: str(p.title, 500, 'Romantitel'), author: str(p.author, 500, 'Autor'),
    language, writingMode, goal, languageSettings, approvedNamePairs,
    dailyGoal: boundedInt(p.dailyGoal, 500, 0, 1000000, 'Tagesziel'),
    writingProgress, trim, font, compileSettings, editorSettings,
    personalWords, dictionaries, chapters, notes, world, relationships, timeline, research, trash, ...(snapshots ? { snapshots } : {}) };
}

// W7-BackupRecovery: one manual snapshot, validated exactly as the embedded schema-2 entries (project.mjs history).
// `registerId` registers the snapshot ID (project namespace for schema 2, store namespace for the snapshot store).
function snapshotRecord(record, registerId, snapshotComments) {
  const source = obj(record, 'Schnappschuss');
  const targetType = source.targetType;
  if (!['chapter', 'scene'].includes(targetType)) throw new Error('Ungültiger Schnappschusstyp.');
  const blocks = validateBlocks(source.blocks, 'Schnappschussabsätze');
  const snapshot = { id: registerId(source.id, 'Schnappschuss-ID'), createdAt: validDateTime(source.createdAt, 'Schnappschussdatum'),
    label: optionalString(source.label, 300, 'Schnappschusstext'), targetType, targetId: ref(source.targetId, 'Schnappschussziel'),
    chapterId: ref(source.chapterId, 'Schnappschusskapitel'), title: optionalString(source.title, 500, 'Schnappschusstitel'), blocks, comments: snapshotComments(source) };
  if (targetType === 'chapter') {
    const meta = obj(source.chapterMeta, 'Schnappschusskapitel');
    const archived = chapterRecord({ id: snapshot.chapterId, title: snapshot.title, status: meta.status, synopsis: meta.synopsis, notes: meta.notes,
      tags: meta.tags, pov: meta.pov, place: meta.place, storyline: meta.storyline, include: meta.include, blocks: [], scenes: source.scenes }, registerId, { snapshot: true });
    if (snapshot.targetId !== snapshot.chapterId) throw new Error('Ungültiges Kapitelziel im Schnappschuss.');
    snapshot.scenes = archived.scenes;
    snapshot.chapterMeta = { status: archived.status, synopsis: archived.synopsis, notes: archived.notes, tags: archived.tags,
      pov: archived.pov, place: archived.place, storyline: archived.storyline, include: archived.include };
  }
  return snapshot;
}

/** W7-BackupRecovery: validates one snapshot-store record with its own ID namespace (DATENVERTRAG §1.3, §4.2). */
export function validateSnapshotRecord(raw) {
  const register = registerFactory(new Set());
  const { snapshotComments } = validateAuthorData({}, register);
  return snapshotRecord(raw, register, snapshotComments);
}
