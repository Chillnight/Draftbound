import {
  SearchOffsetBuffer,
  createSearchTaskBudget,
  hasSearchGraphemeRange,
  createWholeSearchWordTest,
  prepareSearchQuery,
  scanSearchRanges,
} from './search-matcher.mjs';

const PAGE_SIZE = 50;
const QUERY_LIMIT = 4;
const BOOK_SOURCES = ['manuscript', 'metadata', 'note', 'world', 'timeline', 'research'];
const LEGACY_FIELDS = [
  'title', 'synopsis', 'notes', 'content', 'description', 'date', 'label', 'tags', 'pov', 'place', 'storyline',
  'aliases', 'appearance', 'summary', 'details', 'age', 'role', 'traits',
];
const EXTRA_FIELDS = { timeline: ['start', 'end'], research: ['source'] };
const COLLECTIONS = { note: 'notes', world: 'world', timeline: 'timeline', research: 'research' };
const fieldsFor = (type) => Object.hasOwn(EXTRA_FIELDS, type) ? LEGACY_FIELDS.concat(EXTRA_FIELDS[type]) : LEGACY_FIELDS;

export const legacyBookSearchMetadata = (item) => LEGACY_FIELDS.map((field) => item[field]).filter(Boolean).join('\n');
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export const sceneSearchText = (blocks) =>
  (blocks || []).map((block) => (block.runs || []).map((run) => run.text).join('')).join('\n\n');

function* aliasesIn(value) {
  let index = 0;
  for (const match of value.matchAll(/[^,;\n]+/g)) {
    const trimmed = match[0].trimStart();
    const alias = trimmed.trimEnd();
    if (alias) yield { text: alias, index: index++, start: match.index + match[0].length - trimmed.length };
  }
}

function sceneIdentity(chapter, scene) {
  return {
    chapterId: chapter.id,
    chapterTitle: chapter.title || '',
    sceneId: scene.id,
    sceneTitle: scene.title || '',
  };
}

function collectionIdentity(item, chapterById, sceneById) {
  const links = Array.isArray(item.links) ? item.links : [];
  const scenes = Array.isArray(item.sceneIds) ? item.sceneIds : [];
  const sceneIds = [...new Set([item.sceneId, ...scenes, ...links].filter((id) => sceneById.has(id)))];
  const chapterIds = [...new Set([
    item.chapterId, ...links, ...sceneIds.map((id) => sceneById.get(id).chapterId),
  ].filter((id) => chapterById.has(id)))];
  const sceneId = sceneIds.length === 1 ? sceneIds[0] : undefined;
  const chapterId = chapterById.has(item.chapterId) ? item.chapterId : chapterIds.length === 1 ? chapterIds[0] : undefined;
  return {
    chapterId,
    chapterTitle: chapterById.get(chapterId)?.title,
    sceneId,
    sceneTitle: sceneById.get(sceneId)?.sceneTitle,
    sceneIds,
    chapterIds,
  };
}

/** Use the same field values and ownership rules for search display and live jump validation. */
export function readBookSearchField(project, hit, worldEntries = project?.world) {
  if (!project || !hit || (hit.bookId !== undefined && project.id !== hit.bookId)) return undefined;
  let item;
  if (['chapter', 'scene', 'scene-text'].includes(hit.sourceType)) {
    const chapter = project.chapters.find(({ id }) => id === hit.chapterId);
    item = hit.sourceType === 'chapter' ? chapter : chapter?.scenes.find(({ id }) => id === hit.sceneId);
    if (item?.id !== hit.sourceId) return undefined;
    if (hit.sourceType === 'scene-text') return hit.field === 'text' ? sceneSearchText(item.blocks) : undefined;
  } else {
    if (!Object.hasOwn(COLLECTIONS, hit.sourceType)) return undefined;
    const items = hit.sourceType === 'world' ? worldEntries : project[COLLECTIONS[hit.sourceType]];
    item = items?.find(({ id }) => id === hit.sourceId);
  }
  if (!item || !fieldsFor(hit.sourceType).includes(hit.field)) return undefined;
  const value = item[hit.field];
  if (typeof value !== 'string') return undefined;
  if (hit.field === 'aliases') {
    for (const alias of aliasesIn(value)) {
      if (alias.index === hit.fieldIndex && hit.start >= alias.start && hit.end <= alias.start + alias.text.length)
        return value;
    }
    return undefined;
  }
  return value;
}

function fieldKey(field) {
  return JSON.stringify([field.sourceType, field.sourceId, field.field, field.fieldIndex]);
}

function* bookFields(project, sceneText) {
  const chapterById = new Map(), sceneById = new Map();
  for (const chapter of project.chapters) {
    chapterById.set(chapter.id, chapter);
    for (const scene of chapter.scenes) {
      const identity = sceneIdentity(chapter, scene);
      sceneById.set(scene.id, identity);
      const text = sceneText(scene);
      if (text) yield {
        source: 'manuscript', sourceType: 'scene-text', sourceId: scene.id, title: identity.sceneTitle, ...identity,
        field: 'text', fieldIndex: 0, fieldOffset: 0, text,
      };
    }
  }
  function* metadata(source, sourceType, item, identity) {
    const base = { source, sourceType, sourceId: item.id, title: item.title || '', ...identity };
    for (const field of fieldsFor(sourceType)) {
      const text = item[field];
      if (typeof text !== 'string' || !text) continue;
      if (field === 'aliases') {
        for (const alias of aliasesIn(text))
          yield { ...base, field, fieldIndex: alias.index, fieldOffset: alias.start, text: alias.text, fieldText: text };
      } else yield { ...base, field, fieldIndex: 0, fieldOffset: 0, text };
    }
  }
  for (const chapter of project.chapters) {
    yield* metadata('metadata', 'chapter', chapter, { chapterId: chapter.id, chapterTitle: chapter.title || '' });
    for (const scene of chapter.scenes) yield* metadata('metadata', 'scene', scene, sceneById.get(scene.id));
  }
  for (const [type, collection] of Object.entries(COLLECTIONS)) {
    for (const item of project[collection] ?? [])
      yield* metadata(type, type, item, collectionIdentity(item, chapterById, sceneById));
  }
}

function fieldMatches(previous, next) {
  return previous?.text === next.text && previous.fieldOffset === next.fieldOffset && previous.fieldText === next.fieldText &&
    previous.title === next.title && previous.chapterId === next.chapterId && previous.sceneId === next.sceneId &&
    previous.chapterTitle === next.chapterTitle && previous.sceneTitle === next.sceneTitle &&
    JSON.stringify(previous.sceneIds) === JSON.stringify(next.sceneIds) &&
    JSON.stringify(previous.chapterIds) === JSON.stringify(next.chapterIds);
}

/** Reuse unaffected fields, and retain a revision for no-op synchronizations. */
export function refreshBookSearchIndex(project, sceneText, previous, nextRevision) {
  const fields = [], byKey = new Map();
  for (const field of bookFields(project, sceneText)) {
    const key = fieldKey(field), oldField = previous?.byKey.get(key);
    const current = fieldMatches(oldField, field) ? oldField : field;
    fields.push(current);
    byKey.set(key, current);
  }
  if (previous && fields.length === previous.fields.length && fields.every((field, index) => field === previous.fields[index]))
    return previous;
  return { bookId: project.id, revision: nextRevision(), fields, byKey, queries: new Map() };
}

function scopedField(field, { scope, chapterId, sceneId }) {
  if (scope === 'chapter')
    return Boolean(chapterId && (field.chapterId === chapterId || field.chapterIds?.includes(chapterId)));
  if (scope === 'scene')
    return Boolean(sceneId && (field.sceneId === sceneId || field.sceneIds?.includes(sceneId)));
  return true;
}

function querySettings(payload) {
  const options = {
    caseSensitive: payload.options?.caseSensitive === true,
    wholeWord: payload.options?.wholeWord === true,
    ignoreAccents: payload.options?.ignoreAccents === true,
  };
  const sourceSelection = Array.isArray(payload.sources)
    ? BOOK_SOURCES.filter((source) => payload.sources.includes(source)) : BOOK_SOURCES;
  return {
    query: typeof payload.query === 'string' ? payload.query.trim() : '',
    scope: ['scene', 'chapter'].includes(payload.scope) ? payload.scope : 'book',
    chapterId: payload.chapterId,
    sceneId: payload.sceneId,
    sources: sourceSelection,
    sort: payload.sort === 'relevance' ? 'relevance' : 'document',
    options,
  };
}

function nameRank(field, target, options) {
  if (field.field !== 'title' && field.field !== 'aliases') return undefined;
  const value = prepareSearchQuery(field.text, options);
  if (value === target) return 0;
  if (field.field === 'title' && value.startsWith(target)) return 1;
}

function resultOrder(start, end, rankForName, wholeWordTest) {
  if (start === 0 && rankForName !== undefined) return rankForName;
  return wholeWordTest && !wholeWordTest(start, end) ? 3 : 2;
}

function* bookLocations(fields, settings, target) {
  const relevant = settings.sort === 'relevance';
  for (const [index, field] of fields.entries()) {
    if (!settings.sources.includes(field.source) || !scopedField(field, settings)) {
      yield null;
      continue;
    }
    const rankForName = relevant ? nameRank(field, target, settings.options) : undefined;
    const wholeWordTest = relevant && !settings.options.wholeWord ? createWholeSearchWordTest(field.text) : undefined;
    for (const range of scanSearchRanges(field.text, target, settings.options)) {
      if (!range) {
        yield null;
        continue;
      }
      const [start, end] = range;
      if (field.fieldText && !hasSearchGraphemeRange(field.fieldText, start + field.fieldOffset, end + field.fieldOffset))
        continue;
      yield [index, start, end, relevant ? resultOrder(start, end, rankForName, wholeWordTest) : 0];
    }
  }
}

function createQuery(index, generation, settings, signature) {
  const target = prepareSearchQuery(settings.query, settings.options);
  const ranked = settings.sort === 'relevance';
  return {
    generation, signature, ranked,
    key: crypto.randomUUID(),
    scan: target ? bookLocations(index.fields, settings, target) : undefined,
    groups: Array.from({ length: ranked ? 4 : 1 }, () => new SearchOffsetBuffer()),
    total: 0,
    lastOffset: 0,
    pending: Promise.resolve(),
  };
}

function cursorError() {
  return Error('E_SEARCH_CURSOR: Results changed. Run the search again.');
}

function cursorOffset(query, cursor) {
  if (cursor == null) return 0;
  if (typeof cursor !== 'string') throw cursorError();
  const [key, rawOffset, ...extra] = cursor.split(':');
  const offset = Number(rawOffset);
  if (key !== query.key || extra.length || !/^\d+$/u.test(rawOffset) || offset <= 0 ||
    offset % PAGE_SIZE || offset > query.lastOffset) throw cursorError();
  return offset;
}

function contextFor(index, payload) {
  const settings = querySettings(payload);
  const signature = JSON.stringify(settings);
  const key = JSON.stringify([payload.sessionId, payload.channel]);
  const previous = index.queries.get(key);
  if (previous && Number.isSafeInteger(previous.generation) && payload.generation < previous.generation)
    throw new DOMException('Search superseded.', 'AbortError');
  const same = previous?.signature === signature && previous.generation === payload.generation;
  if (!same && payload.cursor != null) throw cursorError();
  const query = same ? previous : createQuery(index, payload.generation, settings, signature);
  index.queries.delete(key);
  index.queries.set(key, query);
  while (index.queries.size > QUERY_LIMIT) index.queries.delete(index.queries.keys().next().value);
  return { query, key };
}

async function continueSearch(query, offset, budget) {
  const needed = query.ranked ? Infinity : offset + PAGE_SIZE + 1;
  while (query.scan && query.total < needed) {
    const { value, done } = query.scan.next();
    if (done) query.scan = undefined;
    else if (value) {
      const [field, start, end, rank] = value;
      query.groups[rank].append(start, end, field);
      query.total++;
    } else if (budget.due()) await budget.yield();
  }
}

function snippetFor(text, start, end) {
  const segments = segmenter.segment(text);
  const before = segments.containing(Math.max(0, start - 35));
  const after = segments.containing(Math.min(text.length - 1, Math.min(start + 180, end + 65)));
  const snippetStart = before?.index ?? 0;
  const snippetEnd = after ? after.index + after.segment.length : text.length;
  return { snippet: text.slice(snippetStart, snippetEnd), snippetStart };
}

function materializeHit(index, fieldNumber, from, to, rank) {
  const { sourceType, sourceId, title, chapterId, chapterTitle, sceneId, sceneTitle, field, fieldIndex, fieldOffset, text } =
    index.fields[fieldNumber];
  const { bookId, revision } = index;
  const start = from + fieldOffset, end = to + fieldOffset;
  const { snippet, snippetStart } = snippetFor(text, from, to);
  const hit = {
    key: JSON.stringify([bookId, sourceType, sourceId, field, fieldIndex, start, end, revision]),
    bookId, revision, sourceType, sourceId, title, chapterId, chapterTitle, sceneId, sceneTitle, field, fieldIndex,
    start, end, sourceExpected: text.slice(from, to), snippet, snippetStart: snippetStart + fieldOffset, rank,
  };
  if (sourceType === 'scene-text') {
    hit.sceneStartOffset = start;
    hit.sceneEndOffset = end;
  }
  return hit;
}

function materializePage(index, query, offset) {
  const hits = [];
  let position = offset;
  for (const [rank, group] of query.groups.entries()) {
    const groupSize = group.length / 3;
    if (position >= groupSize) {
      position -= groupSize;
      continue;
    }
    for (let indexInGroup = position * 3; indexInGroup < group.length && hits.length < PAGE_SIZE; indexInGroup += 3) {
      hits.push(materializeHit(index, group.at(indexInGroup), group.at(indexInGroup + 1), group.at(indexInGroup + 2), rank));
    }
    if (hits.length === PAGE_SIZE) break;
    position = 0;
  }
  const next = offset + hits.length;
  const nextCursor = next < query.total ? query.key + ':' + next : null;
  if (nextCursor) query.lastOffset = Math.max(query.lastOffset, next);
  return { hits, total: query.total, nextCursor, revision: index.revision, complete: !query.scan };
}

/** Serve cursor-bound pages. Only one scan advances a given query at a time. */
export async function searchBookPage(index, payload, { signal, isCurrent } = {}) {
  signal?.throwIfAborted();
  const { query, key } = contextFor(index, payload);
  const offset = cursorOffset(query, payload.cursor);
  const budget = createSearchTaskBudget(signal, () => {
    if (isCurrent && !isCurrent()) throw cursorError();
    if (index.queries.get(key) !== query) throw new DOMException('Search superseded.', 'AbortError');
  });
  const response = query.pending.then(async () => {
    budget.check();
    await continueSearch(query, offset, budget);
    budget.check();
    return materializePage(index, query, offset);
  });
  query.pending = response.then(() => undefined, () => undefined);
  return response;
}
