import * as A from './author-tools.mjs';
import { BOARD_JOURNAL_THRESHOLD, BOARD_JOURNAL_VERSION, serializeProjectPayload, projectPayloadBytes } from './project-format.mjs';
import { findMentions, approvedWords, wordPositions } from './text-tools.mjs';
import { applyIssue } from './review-tools.mjs';
import {
  syncScenesFromChapter,
  sceneBlockMap,
  buildSnapshotRecord,
  applySnapshotRecord,
  findScene,
} from './project-tools.mjs';
import { analyseAnnotations, analyseSpellingRanges } from './annotation-analysis.mjs';
import { rankTypoSuggestions, buildLexicon } from '../language-engine/index.mjs';
import { joinProjectUnits, RECOVERY_CLIENT_LIMITS, splitProjectUnits } from './recovery-journal-client.mjs';
import { findSearchRangesAsync, findTextMatches, foldSearchText } from './search-matcher.mjs';
import { legacyBookSearchMetadata, refreshBookSearchIndex, sceneSearchText, searchBookPage } from './book-search.mjs';
import { prepareImportedChapters } from './import-chapter-preparation.mjs';
import { requiredManuscriptImageSchema } from './manuscript-image-model.mjs';
import { countWords } from '../language-engine/analysis/word-pattern.mjs';
import { prepareScenePack } from './scene-pack.mjs';
import { corkboardSceneIds, reconcileCorkboardLayout } from './corkboard-model.mjs';
import { reconcileBoardCollection } from './corkboard-creative-model.mjs';
const RECOVERY_INLINE_UNIT_BYTES = 16 * 1024 * 1024,
  RECOVERY_BLOB_CHUNK_BYTES = 4 * 1024 * 1024,
  RECOVERY_RECORD_BYTES = 24 * 1024 * 1024,
  MAX_INDIVIDUAL_SPILL_CANDIDATES = RECOVERY_CLIENT_LIMITS.inlineCandidates;
const digestHex = async (bytes, algorithm = 'SHA-256') =>
  [...new Uint8Array(await crypto.subtle.digest(algorithm, bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

async function recoveryBlob(bytes) {
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += RECOVERY_BLOB_CHUNK_BYTES) {
    chunks.push(await digestHex(bytes.subarray(offset, offset + RECOVERY_BLOB_CHUNK_BYTES)));
  }
  const sha256 = chunks.length === 1 ? chunks[0] : await digestHex(bytes);
  return { size: bytes.length, sha256, chunks };
}

// Keep the complete ordered set in one journal frame. An older reader sees an
// unsupported board version and cannot accidentally restore an empty workspace.
async function prepareBoardJournal(workspace, encoder, blobs) {
  const { corkboard: graph, ...metadata } = workspace;
  const { nextId, boards } = graph;
  const canonical = { ...metadata, corkboard: { version: 2, nextId, boards } };
  const sha384 = await digestHex(encoder.encode(JSON.stringify(canonical)), 'SHA-384');
  const entries = [];
  for (const board of boards) {
    const bytes = encoder.encode(JSON.stringify(board));
    const blob = await recoveryBlob(bytes);
    entries.push({ id: board.id, blob });
    blobs.push({ bytes, kind: 'project-core', size: bytes.length, sha256: blob.sha256, board: true });
  }
  return { ...metadata, corkboard: { version: BOARD_JOURNAL_VERSION, graphVersion: 2, nextId, entries, sha384 } };
}

// A wire command only. The store commits this generation as a standard v1 checkpoint.
async function buildRecoveryState(project, available, generation, baseVersion) {
  const encoder = new TextEncoder();
  const active = joinProjectUnits({ id: project.id, schemaVersion: project.schemaVersion }, available);
  const bytes = encoder.encode(JSON.stringify(active));
  const blob = await recoveryBlob(bytes);
  const record = encoder.encode(JSON.stringify({ t: 'project-state-v1', generation, baseVersion, blob }));
  return { record, full: true, blobs: [{ bytes, kind: 'project-core', size: blob.size, sha256: blob.sha256 }] };
}

async function buildRecoveryUnits(project, request, baseVersion, selected) {
  const available = selected ?? splitProjectUnits(project);
  if (request.full || request.keys.length > RECOVERY_CLIENT_LIMITS.maxKeysPerRecord)
    return buildRecoveryState(project, available, request.generation, baseVersion);
  const units = {};
  const inlineKeys = [];
  const blobs = [];
  const encoder = new TextEncoder();
  const record = { t: 'units', generation: request.generation, baseVersion, units };
  const usableRecordBytes = RECOVERY_RECORD_BYTES - 256;
  let minimumSize = 0;

  async function spill(key, bytes) {
    const blob = await recoveryBlob(bytes);
    const kind = key.startsWith('scene:') ? 'scene-blocks' : 'project-core';
    const descriptor = { $blob: blob };
    const descriptorSize = encoder.encode(JSON.stringify(descriptor)).length;
    if (descriptorSize >= bytes.length) return 0;
    units[key] = descriptor;
    blobs.push({ bytes, kind, size: bytes.length, sha256: blob.sha256 });
    return bytes.length - descriptorSize;
  }

  for (const key of new Set(request.keys)) {
    const value = Object.hasOwn(available, key) ? available[key] : null;
    units[key] = value;
    if (value === null) continue;
    const text = JSON.stringify(value);
    if (key === 'core:workspace' && value.corkboard?.version === 2 &&
        text.length > BOARD_JOURNAL_THRESHOLD / 3 && encoder.encode(text).length > BOARD_JOURNAL_THRESHOLD) {
      units[key] = await prepareBoardJournal(value, encoder, blobs);
      continue;
    }
    if (text.length > RECOVERY_INLINE_UNIT_BYTES / 3) {
      const bytes = encoder.encode(text);
      if (bytes.length > RECOVERY_INLINE_UNIT_BYTES) {
        await spill(key, bytes);
        continue;
      }
    }
    inlineKeys.push(key);
    // UTF-8 needs at least this many bytes. Avoid assembling an oversized delta and full state together.
    minimumSize += text.length;
    if (inlineKeys.length > MAX_INDIVIDUAL_SPILL_CANDIDATES && minimumSize > usableRecordBytes)
      return buildRecoveryState(project, available, request.generation, baseVersion);
  }

  let bytes = encoder.encode(JSON.stringify(record));
  // The server adds sequence numbers, a timestamp and the idempotency key.
  if (bytes.length > usableRecordBytes) {
    // Keep small deltas inexpensive, but never allocate or send thousands of tiny blobs.
    if (inlineKeys.length > MAX_INDIVIDUAL_SPILL_CANDIDATES)
      return buildRecoveryState(project, available, request.generation, baseVersion);
    const candidates = inlineKeys.map((key) => ({ key, bytes: encoder.encode(JSON.stringify(units[key])) }));
    candidates.sort((left, right) => right.bytes.length - left.bytes.length);
    let remaining = bytes.length;
    for (const candidate of candidates) {
      remaining -= await spill(candidate.key, candidate.bytes);
      if (remaining <= usableRecordBytes) break;
    }
    bytes = encoder.encode(JSON.stringify(record));
  }
  if (bytes.length > usableRecordBytes) throw Error('E_STORAGE_LIMIT: Der Wiederherstellungsdatensatz ist zu groß.');
  return { record: bytes, blobs };
}

// W7-BackupRecovery: a snapshot job must name the open project and store; the request body carries both (SCHNITTSTELLE §14a).
const SNAPSHOT_BODY_LIMIT = 20 * 1024 * 1024;
function snapshotSession(session) {
  if (
    !session ||
    typeof session.sessionId !== 'string' ||
    !session.sessionId ||
    typeof session.projectId !== 'string' ||
    !session.projectId ||
    typeof session.storeId !== 'string' ||
    !session.storeId
  )
    throw Error('E_STORAGE_CONFLICT: Projekt oder Speicher ist nicht geöffnet.');
  return { sessionId: session.sessionId, projectId: session.projectId, storeId: session.storeId };
}
/** The complete POST /api/snapshots body as text plus its UTF-8 size; built here so the renderer never serializes a record. */
function snapshotRequest(session, origin, record) {
  const text = JSON.stringify({
    sessionId: session.sessionId,
    projectId: session.projectId,
    storeId: session.storeId,
    origin,
    record,
  });
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > SNAPSHOT_BODY_LIMIT) throw Error('E_STORAGE_LIMIT: Der Schnappschuss ist zu groß (Grenze 20 MB).');
  return { text, bytes };
}

/** Worker-owned state. Manuscript text is transferred initially, then only changed scenes. */
export function createAuthorJobEngine() {
  const books = new Map();
  const timelines = new Map();
  let searchRevision = 0;
  // Analysis lane: the handlers are loaded on the first `analysis:` message, so the other lanes pay nothing for them.
  let analysisHandlers;
  async function analysisFor() {
    if (!analysisHandlers) {
      const { createAuthorAnalysisHandlers } = await import('../language-engine/analysis/lane-handlers.mjs');
      analysisHandlers ??= createAuthorAnalysisHandlers();
    }
    return analysisHandlers;
  }
  function conflictPage(key, cursor = [0, 1, 0]) {
    const source = timelines.get(key);
    if (!source) throw Error('Timeline analysis expired. Open the timeline again.');
    let [i, j, k] = cursor;
    const conflicts = [];
    let nextCursor = null;
    while (i < source.length - 1) {
      const left = source[i];
      if (j <= i) j = i + 1;
      while (j < source.length) {
        const right = source[j];
        const start = Math.max(left.start, right.start),
          end = Math.min(left.end, right.end);
        if (left.model !== right.model || left.placeId === right.placeId || start >= end) {
          j++;
          k = 0;
          continue;
        }
        while (k < left.actors.length) {
          const actor = left.actors[k++];
          if (!right.actorSet.has(actor)) continue;
          if (conflicts.length === 200) {
            nextCursor = [i, j, k - 1];
            return { conflicts, nextCursor };
          }
          conflicts.push({
            type: 'location-overlap',
            actorId: actor,
            eventIds: [left.id, right.id],
            placeIds: [left.placeId, right.placeId],
            start,
            end,
          });
        }
        j++;
        k = 0;
      }
      i++;
      j = i + 1;
      k = 0;
    }
    return { conflicts, nextCursor };
  }
  function book(id) {
    const state = books.get(id);
    if (!state) throw Error('The background index is not ready.');
    books.delete(id);
    books.set(id, state);
    return state;
  }
  function document(state, type, item, extra = {}, body = '') {
    const content = legacyBookSearchMetadata(item);
    const value = {
      sourceType: type,
      sourceId: item.id,
      title: item.title || '',
      bookId: state.project.id,
      ...extra,
      text: content,
      folded: foldSearchText(content),
      body,
      foldedBody: foldSearchText(body),
    };
    state.documents.set(type + ':' + item.id, value);
  }
  function updateChapter(state, chapter) {
    document(state, 'chapter', chapter, { chapterId: chapter.id });
    for (const scene of chapter.scenes) updateScene(state, chapter, scene);
  }
  function updateScene(state, chapter, scene) {
    document(state, 'scene', scene, { chapterId: chapter.id, sceneId: scene.id }, sceneSearchText(scene.blocks));
  }
  function sync(payload) {
    let state = books.get(payload.id);
    if (!state || payload.full) {
      const project = payload.full;
      if (!project) throw Error('Initial manuscript data is required.');
      state = { project, documents: new Map(), index: null, dirty: new Set() };
      books.set(payload.id, state);
      while (books.size > 4) books.delete(books.keys().next().value);
      for (const chapter of project.chapters) updateChapter(state, chapter);
    }
    const project = state.project;
    books.delete(payload.id);
    books.set(payload.id, state);
    if (payload.metadata) {
      const oldScenes = new Map(project.chapters.flatMap((c) => c.scenes.map((s) => [s.id, s])));
      Object.assign(project, payload.metadata);
      project.chapters = payload.metadata.chapters.map((c) => ({
        ...c,
        scenes: c.scenes.map((s) => ({ ...oldScenes.get(s.id), ...s, blocks: oldScenes.get(s.id)?.blocks || [] })),
      }));
      // Metadata/aliases affect explicit links and every source; only those edits invalidate the full backlink index.
      state.index = null;
      state.documents.clear();
      for (const chapter of project.chapters) updateChapter(state, chapter);
    }
    for (const change of payload.scenes || []) {
      const chapter = project.chapters.find((c) => c.id === change.chapterId);
      if (!chapter) continue;
      const i = chapter.scenes.findIndex((s) => s.id === change.scene.id);
      if (i < 0) chapter.scenes.push(change.scene);
      else chapter.scenes[i] = change.scene;
      state.dirty.add(change.scene.id);
      updateScene(state, chapter, change.scene);
    }
    if (payload.full || payload.metadata) {
      for (const [type, key] of [
        ['note', 'notes'],
        ['world', 'world'],
        ['timeline', 'timeline'],
        ['research', 'research'],
      ]) {
        for (const item of project[key] || []) document(state, type, item);
      }
    }
    if (!state.search || payload.metadata || payload.scenes?.length) {
      state.search = refreshBookSearchIndex(
        project,
        (scene) => state.documents.get('scene:' + scene.id)?.body ?? '',
        state.search,
        () => ++searchRevision
      );
    }
    return { documents: state.documents.size, scenesUpdated: (payload.scenes || []).length };
  }
  return async function run(type, payload, options) {
    if (type.startsWith('analysis:')) return (await analysisFor()).handle(type, payload);
    if (type === 'sync') return sync(payload);
    if (type === 'forget') {
      books.delete(payload.id);
      return true;
    }
    if (type === 'search-text') return findSearchRangesAsync(payload.text, payload.query, payload.options, options);
    if (type === 'search-page') {
      const state = book(payload.id);
      const index = state.search;
      return searchBookPage(index, payload, {
        signal: options?.signal,
        isCurrent: () => books.get(payload.id) === state && state.search === index,
      });
    }
    if (type === 'search') {
      const state = book(payload.id);
      const q = foldSearchText(String(payload.query || '').trim());
      if (!q) return [];
      const proseHits = [], metadataHits = [];
      for (const { text: metadata, folded, body, foldedBody, ...hit } of state.documents.values()) {
        const isProse = foldedBody.includes(q);
        const content = isProse ? body : metadata;
        const foldedText = isProse ? foldedBody : folded;
        if (!isProse && !folded.includes(q)) continue;
        const [match] = findTextMatches(content, q, { foldedText, limit: 1 });
        if (!match) continue;
        const { start, end } = match;
        const snippet = content.slice(Math.max(0, start - 35), end + 65).replaceAll('\n', ' ');
        if (isProse) {
          proseHits.push({ ...hit, snippet, sceneStartOffset: start, sceneEndOffset: end, sourceExpected: body.slice(start, end) });
        } else {
          metadataHits.push({ ...hit, snippet });
        }
      }
      return proseHits.concat(metadataHits);
    }
    if (type === 'backlinks') {
      const state = book(payload.id);
      if (!state.index) state.index = A.buildBacklinkIndex(state.project);
      else for (const id of state.dirty) A.refreshBacklinkScene(state.index, state.project, id);
      state.dirty.clear();
      return {
        hits: A.getBacklinks(state.index, payload.worldId),
        ambiguous: A.getAmbiguousBacklinks(state.index, payload.worldId),
      };
    }
    if (type === 'revision')
      return payload.comparisons.map((c) => ({
        ...c,
        before: undefined,
        after: undefined,
        diff: A.diffRevision(c.before, c.after),
      }));
    if (type === 'rebase-comments') {
      const project = { comments: payload.comments };
      A.rebaseSceneComments(project, payload.sceneId, payload.before, payload.after, { edit: payload.edit, imageParagraphs: payload.imageParagraphs });
      return project.comments.map((c) => ({ id: c.id, anchor: c.anchor, modifiedAt: c.modifiedAt }));
    }
    if (type === 'collections') {
      const state = book(payload.id);
      return payload.collections.map((collection) => ({
        id: collection.id,
        sceneIds: A.evaluateSmartCollection(state.project, collection).map((r) => r.sceneId),
      }));
    }
    if (type === 'timeline') {
      const actors = payload.knownActors && new Set(payload.knownActors),
        places = payload.knownPlaces && new Set(payload.knownPlaces);
      const source = [];
      for (const event of payload.events) {
        const model = event.timeModel || 'real',
          start = A.timelineValue(event.start, model),
          end = A.timelineValue(event.end, model),
          ids = [...new Set((event.characterIds || []).filter((id) => id && (!actors || actors.has(id))))];
        if (
          start === null ||
          end === null ||
          start >= end ||
          !event.placeId ||
          (places && !places.has(event.placeId)) ||
          !ids.length
        )
          continue;
        source.push({ id: event.id, model, start, end, placeId: event.placeId, actors: ids, actorSet: new Set(ids) });
      }
      const key = crypto.randomUUID();
      timelines.set(key, source);
      while (timelines.size > 2) timelines.delete(timelines.keys().next().value);
      const page = conflictPage(key);
      return {
        sortedEvents: A.sortTimelineEvents(payload.events),
        conflicts: page.conflicts,
        conflictPage: { key, nextCursor: page.nextCursor },
      };
    }
    if (type === 'timeline-conflicts-page') return conflictPage(payload.key, payload.cursor);
    if (type === 'graph') return A.buildRelationshipGraph(payload.project, { worldEntries: payload.worldEntries });
    if (type === 'annotations') {
      return analyseAnnotations(payload.text, payload.project);
    }
    if (type === 'spellingRanges')
      return analyseSpellingRanges(payload.text, payload.misspelled, payload.candidateRanges, {
        lines: payload.lines === true,
        exemptRanges: payload.exemptRanges,
      });
    if (type === 'parse-project') {
      const data = JSON.parse(payload instanceof ArrayBuffer ? new TextDecoder().decode(payload) : payload);
      if (data.projectView === 'scenes-pack-v1') return prepareScenePack(data, countWords);
      if (data.scenePack !== undefined || (data.projectView !== undefined && data.projectView !== 'scenes-v1'))
        throw new Error('Unsupported project view.');
      // Initial counting is linear in all manuscript text. Keep it off the renderer thread.
      if (data.projectView === 'scenes-v1') {
        const measured = [];
        for (const chapter of data.project.chapters) {
          for (const scene of chapter.scenes) {
            let words = 0, length = Math.max(0, scene.blocks.length - 1) * 2;
            for (const block of scene.blocks) {
              const text = block.runs.length === 1 ? block.runs[0].text : block.runs.map(run => run.text).join('');
              length += text.length;
              words += countWords(text);
            }
            measured.push({ words, length });
          }
        }
        data.sceneMetrics = measured;
      }
      return data;
    }
    if (type === 'serialize') return JSON.stringify(payload);
    if (type === 'serialize-project') {
      const text = serializeProjectPayload(payload);
      return options?.asBlob ? new Blob([text], { type: 'application/json' }) : text;
    }
    if (type === 'measure-save-payload') return projectPayloadBytes(payload);
    if (type === 'parse') return JSON.parse(payload instanceof ArrayBuffer ? new TextDecoder().decode(payload) : payload);
    // W7-BackupRecovery: records live in the snapshot store. The worker builds the records and the complete request bodies.
    if (type === 'snapshot-create') {
      const session = snapshotSession(payload.session),
        snapshot = buildSnapshotRecord(payload.project, payload.targetId, payload.label);
      return { snapshot, requestBody: snapshotRequest(session, 'user', snapshot) };
    }
    if (type === 'snapshot-restore') {
      // The safety copy is returned, not appended to the project; the caller stores its requestBody before applying the result.
      const session = snapshotSession(payload.session),
        project = payload.project,
        record = payload.record;
      if (!record || typeof record.targetId !== 'string') throw Error('Schnappschuss nicht gefunden.');
      const snapshot = buildSnapshotRecord(project, record.targetId, payload.label),
        requestBody = snapshotRequest(session, 'restore-safety', snapshot);
      applySnapshotRecord(project, record);
      project.schemaVersion = Math.max(project.schemaVersion, requiredManuscriptImageSchema(project));
      const board = project.workspace?.corkboard;
      if (board) {
        const sceneIds = corkboardSceneIds(project);
        project.workspace.corkboard = board.version === 2 ? reconcileBoardCollection(board, sceneIds) : reconcileCorkboardLayout(board, sceneIds);
      }
      const chapterId =
        record.targetType === 'scene' ? findScene(project, record.targetId)?.chapter.id : record.targetId;
      return {
        chapter: project.chapters.find((c) => c.id === chapterId),
        schemaVersion: project.schemaVersion,
        validationBody: serializeProjectPayload({ ...session, project }),
        comments: project.comments,
        snapshot,
        requestBody,
      };
    }
    // W7-BackupRecovery (M2 P-9): journal records are built and serialized here, never in the renderer (DATENVERTRAG §6.3, §6.5).
    // Units up to 16 MiB travel inline (record ≤ 24 MiB); a larger unit becomes a checked blob (P-12, DATENVERTRAG §6.3, §2.3):
    // 4 MiB chunks, chunk id = SHA-256 of the uncompressed chunk, sent before the record that names it.
    if (type === 'recovery-units') {
      const request = payload.request;
      let record;
      const blobs = [];
      if (request?.kind === 'units') return buildRecoveryUnits(payload.project, request, payload.baseVersion, payload.selected);
      if (request?.kind === 'series') {
        const value = payload.series;
        if (
          typeof request.seriesId !== 'string' ||
          !request.seriesId ||
          !Number.isSafeInteger(request.seriesGeneration) ||
          request.seriesGeneration < 0 ||
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value)
        )
          throw Error('E_STORAGE_INVALID_INPUT: Die Serienänderung ist ungültig.');
        const text = JSON.stringify(value),
          bytesValue = new TextEncoder().encode(text);
        if (bytesValue.byteLength <= RECOVERY_INLINE_UNIT_BYTES)
          record = {
            t: 'series',
            seriesId: request.seriesId,
            seriesGeneration: request.seriesGeneration,
            baseSeriesVersion: request.baseSeriesVersion ?? null,
            value,
          };
        else {
          if (bytesValue.byteLength > 8 * RECOVERY_BLOB_CHUNK_BYTES)
            throw Error('E_STORAGE_LIMIT: Die Serienbibel überschreitet das Wiederherstellungslimit.');
          const chunks = [];
          for (let offset = 0; offset < bytesValue.length; offset += RECOVERY_BLOB_CHUNK_BYTES)
            chunks.push(
              await digestHex(
                bytesValue.subarray(offset, Math.min(offset + RECOVERY_BLOB_CHUNK_BYTES, bytesValue.length))
              )
            );
          const sha256 = await digestHex(bytesValue);
          record = {
            t: 'series',
            seriesId: request.seriesId,
            seriesGeneration: request.seriesGeneration,
            baseSeriesVersion: request.baseSeriesVersion ?? null,
            value: { $blob: { size: bytesValue.length, sha256, chunks } },
          };
          blobs.push({ bytes: bytesValue, kind: 'series-bible', size: bytesValue.length, sha256 });
        }
      } else if (request?.kind === 'form')
        record = request.form
          ? { t: 'form', formGeneration: request.formGeneration, form: request.form }
          : { t: 'form-clear', formGeneration: request.formGeneration };
      else throw Error('E_STORAGE_INVALID_INPUT: Dieser Journaltyp ist noch nicht verdrahtet.');
      const bytes = new TextEncoder().encode(JSON.stringify(record));
      if (bytes.length > RECOVERY_RECORD_BYTES) throw Error('E_STORAGE_LIMIT: Der Wiederherstellungsdatensatz ist zu groß.');
      return { record: bytes, blobs };
    }
    // W7-BackupRecovery (M3 P-13): a browser draft of 0.3.2.4 (IndexedDB/localStorage, `{ baseVersion, project, savedAt }`) becomes
    // one journal record with all units (migrateLegacyDraft in recovery-journal-client.mjs sends it and removes the draft after durable).
    if (type === 'recovery-legacy') {
      let draft;
      try {
        draft = JSON.parse(typeof payload.stored === 'string' ? payload.stored : String(payload.stored));
      } catch {
        throw Error('E_STORAGE_CORRUPT: Der alte Entwurf ist nicht lesbar.');
      }
      if (
        !draft ||
        typeof draft !== 'object' ||
        !draft.project ||
        typeof draft.project !== 'object' ||
        Array.isArray(draft.project)
      )
        throw Error('E_STORAGE_CORRUPT: Der alte Entwurf enthält kein Projekt.');
      if (typeof payload.projectId === 'string' && draft.project.id !== payload.projectId)
        throw Error('E_STORAGE_CONFLICT: Der alte Entwurf gehört zu einem anderen Projekt.');
      const baseVersion = Number.isSafeInteger(draft.baseVersion) && draft.baseVersion >= 0 ? draft.baseVersion : 0;
      const built = await run('recovery-units', {
        request: { kind: 'units', keys: Object.keys(splitProjectUnits(draft.project)), generation: 1 },
        project: draft.project,
        baseVersion,
      });
      return { baseVersion, ...built };
    }
    if (type === 'dictionary-parse') {
      const words = [
        ...new Set(
          payload
            .split(/\r?\n/)
            .map((w) => w.replace(/\/.*/, '').trim())
            .filter((w) => w && !/^\d+$/.test(w) && !w.startsWith('#'))
        ),
      ];
      if (words.length > 20000 || words.some((w) => w.length > 100 || /\s/.test(w))) throw Error('DICTIONARY_LIMIT');
      return words;
    }
    if (type === 'language-suggest-rank')
      return rankTypoSuggestions(
        payload.word,
        payload.candidates,
        buildLexicon(
          { world: payload.world, projectWords: payload.words },
          { language: payload.language, fantasyEnabled: payload.fantasyEnabled }
        ),
        payload.language,
        { contextualOrder: payload.contextualOrder }
      );
    if (type === 'review-apply') {
      const project = payload.project,
        selected = payload.selected,
        used = new Map(),
        ids = new Set(selected.map((r) => r.issue.chapterId)),
        appliedFindings = [],
        historyEdits = [],
        sourceBlocks = new Map(project.chapters.filter(chapter => ids.has(chapter.id))
          .map(chapter => [chapter.id, sceneBlockMap(chapter.scenes ?? [])]));
      let count = 0;
      const priority = (issue) => (['leading-space', 'trailing-space'].includes(issue.rule) ? 2 : 0);
      selected.sort(
        (a, b) =>
          a.issue.chapterId.localeCompare(b.issue.chapterId) ||
          b.issue.blockIndex - a.issue.blockIndex ||
          b.issue.start - a.issue.start ||
          b.issue.end - a.issue.end ||
          priority(b.issue) - priority(a.issue)
      );
      for (const r of selected) {
        const key = `${r.issue.chapterId}:${r.issue.blockIndex}`,
          ranges = used.get(key) || [];
        if (ranges.some((x) => r.issue.start < x.end && r.issue.end > x.start)) continue;
        if (applyIssue(project, { ...r.issue, contextBefore: undefined, contextAfter: undefined }, r.replacement)) {
          count++;
          appliedFindings.push({
            id: r.issue.id,
            chapterId: r.issue.chapterId,
            sceneId: r.issue.sceneId,
            ruleId: r.issue.ruleId ?? r.issue.rule,
            startOffset: r.issue.startOffset,
            endOffset: r.issue.endOffset,
            blockIndex: r.issue.blockIndex,
            start: r.issue.start,
            end: r.issue.end,
          });
          const owner = sourceBlocks.get(r.issue.chapterId)?.[r.issue.blockIndex];
          if (owner?.sceneId) historyEdits.push({
            sceneId: owner.sceneId,
            start: { index: owner.sceneBlockIndex, offset: r.issue.start },
            end: { index: owner.sceneBlockIndex, offset: r.issue.end },
            expected: r.issue.expected,
            replacement: r.replacement,
          });
          ranges.push(r.issue);
          used.set(key, ranges);
        }
      }
      for (const id of ids) {
        const chapter = project.chapters.find((c) => c.id === id);
        if (chapter?.scenes) syncScenesFromChapter(chapter);
      }
      if (project.chapters.some((c) => c.blocks.some((b) => b.runs.some((r) => r.text.length > 1000000))))
        throw Error('Diese Korrekturen würden die Speichergrenze überschreiten. Wähle weniger Korrekturen.');
      projectPayloadBytes({ project });
      return { count, appliedFindings, historyEdits, chapters: project.chapters.filter((c) => ids.has(c.id)) };
    }
    if (type === 'import-prepare') {
      const formatMode = payload.formatMode === 'project' ? 'project' : 'source';
      return prepareImportedChapters(payload.project, payload.chapters, formatMode);
    }
    throw Error('Unknown background operation: ' + type);
  };
}
