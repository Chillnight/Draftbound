// Author working data is validated separately from publishable manuscript blocks.
import { validateAuthorAnalysis } from './language-engine/analysis/persist-schema.mjs';
import { keepStyleCompassField } from './language-engine/analysis/style-compass/schema.mjs';
import { keepSpeakersField } from './language-engine/analysis/speakers/schema.mjs';
const record = (v, label) => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error(`Ungültiges Feld: ${label}`); return v; };
const text = (v, max = 100000, fallback = '') => { if (v === undefined) return fallback; if (typeof v !== 'string' || v.length > max) throw Error('Ungültiger Autoren-Text.'); return v; };
const array = (v, max = 20000) => { if (v === undefined) return []; if (!Array.isArray(v) || v.length > max) throw Error('Ungültige Autoren-Liste.'); return v; };
const choice = (v, values, fallback) => { if (v === undefined) return fallback; if (!values.includes(v)) throw Error('Ungültiger Autoren-Wert.'); return v; };
const number = (v, min, max, fallback = 0) => { if (v === undefined) return fallback; if (!Number.isFinite(v) || v < min || v > max) throw Error('Ungültige Autoren-Zahl.'); return v; };
const reference = v => { const s = text(v, 100); if (s && !/^[\w-]+$/.test(s)) throw Error('Ungültige Autoren-Verknüpfung.'); return s; };
const refs = v => array(v, 10000).map(reference);
const date = v => { const s = text(v, 100); if (s && Number.isNaN(Date.parse(s))) throw Error('Ungültiges Autoren-Datum.'); return s; };
export function sceneAuthorMetadata(source) {
  return { wordGoal: number(source.wordGoal, 0, 10000000), modifiedAt: date(source.modifiedAt), links: refs(source.links) };
}
export function relationshipMetadata(source) {
  if (source.directed !== undefined && typeof source.directed !== 'boolean') throw Error('Ungültige Beziehungsrichtung.');
  return { directed: source.directed ?? false, scope: choice(source.scope, ['book', 'series'], 'book') };
}
export function timelineMetadata(source) {
  return { timeModel: choice(source.timeModel, ['real', 'relative', 'fictional'], 'fictional'),
    label: text(source.label, 200, source.date || ''), start: text(source.start, 100), end: text(source.end, 100),
    sortKey: source.sortKey == null ? null : number(source.sortKey, -1e15, 1e15),
    placeId: reference(source.placeId), characterIds: refs(source.characterIds), groupIds: refs(source.groupIds),
    chapterId: reference(source.chapterId), sceneIds: refs(source.sceneIds), eventId: reference(source.eventId),
    eventType: text(source.eventType, 500), pov: text(source.pov, 2000), storyline: text(source.storyline, 2000) };
}
export function validateAuthorData(p, registerId) {
  function comment(c, register = registerId) {
    record(c, 'Kommentar'); const a = record(c.anchor, 'Kommentaranker');
    const start = number(a.start, 0, 10000000), end = number(a.end, start, 10000000);
    if (!Number.isInteger(start) || !Number.isInteger(end)) throw Error('Ungültiger Kommentaranker.');
    return { id: register(c.id, 'Kommentar-ID'), sceneId: reference(c.sceneId), kind: choice(c.kind, ['comment', 'annotation'], 'comment'),
      anchor: { kind: choice(a.kind, ['range', 'cursor'], 'range'), start, end, quote: text(a.quote, 1000000), prefix: text(a.prefix, 1000), suffix: text(a.suffix, 1000),
        state: choice(a.state, ['attached', 'orphaned'], 'attached'), ...(a.reason === undefined ? {} : { reason: text(a.reason, 500) }), ...(a.orphanedAt === undefined ? {} : { orphanedAt: date(a.orphanedAt) }) },
      text: text(c.text, 100000), createdAt: date(c.createdAt), modifiedAt: date(c.modifiedAt),
      status: choice(c.status, ['open', 'resolved'], 'open'), category: text(c.category, 100, 'TODO'),
      priority: choice(c.priority, ['low', 'normal', 'high'], 'normal'), color: text(c.color, 100) };
  }
  const comments = array(p.comments).map(c => comment(c));
  const fields = ['chapterId', 'title', 'synopsis', 'pov', 'place', 'status', 'storyline', 'tags', 'wordCount', 'wordGoal', 'include', 'modifiedAt'];
  const collections = array(p.collections, 1000).map(c => {
    record(c, 'Collection'); return { id: registerId(c.id, 'Collection-ID'), title: text(c.title, 500), conditions: array(c.conditions, 100).map(q => {
      record(q, 'Collection-Regel'); const field = choice(q.field, fields);
      const operator = choice(q.operator, ['eq', 'ne', 'contains', 'gte', 'lte']);
      if (!field || !operator || !['string', 'number', 'boolean'].includes(typeof q.value) || typeof q.value === 'number' && !Number.isFinite(q.value)) throw Error('Ungültige Collection-Regel.');
      return { field, operator, value: typeof q.value === 'string' ? text(q.value, 4000) : q.value };
    }) };
  });
  if (p.statistics !== undefined) record(p.statistics, 'Statistik');
  const days = record(p.statistics?.days ?? {}, 'Statistiktage'), statistics = { days: {} };
  if (Object.keys(days).length > 20000) throw Error('Zu viele Statistiktage.');
  for (const [key, d] of Object.entries(days)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || Number.isNaN(Date.parse(key)) || new Date(key).toISOString().slice(0, 10) !== key) throw Error('Ungültiges Statistikdatum.');
    record(d, 'Statistik'); statistics.days[key] = {};
    for (const field of ['written', 'deleted', 'pasted', 'net']) {
      const value = number(d[field], field === 'net' ? -1e9 : 0, 1e9);
      if (!Number.isInteger(value)) throw Error('Ungültige Statistikwortzahl.'); statistics.days[key][field] = value;
    }
  }
  const workspace = {}, inputWorkspace = record(p.workspace ?? {}, 'Arbeitsbereich');
  if (inputWorkspace.outliner !== undefined) {
    const o = record(inputWorkspace.outliner, 'Outliner'), widths = record(o.widths ?? {}, 'Spaltenbreiten');
    workspace.outliner = { columns: array(o.columns, 30).map(c => choice(c, ['order', 'chapter', ...fields.filter(f => f !== 'chapterId')])).filter(Boolean), widths: {} };
    for (const [key, value] of Object.entries(widths)) { if (!['order', 'chapter', ...fields].includes(key)) throw Error('Ungültige Spalte.'); workspace.outliner.widths[key] = number(value, 60, 1000); }
  }
  let series;
  if (p.series !== undefined) {
    const s = record(p.series, 'Serie'), overrides = record(s.overrides ?? {}, 'Buchzustände');
    series = { id: reference(s.id), bookId: reference(s.bookId), overrides: {} };
    if (!series.id || series.bookId !== p.id || Object.keys(overrides).length > 10000) throw Error('Ungültige Buch-/Serienzuordnung.');
    for (const [key, value] of Object.entries(overrides)) {
      reference(key); record(value, 'Buchzustand'); series.overrides[key] = {};
      for (const [field, val] of Object.entries(value)) {
        if (['age', 'role', 'traits', 'appearance', 'summary', 'details'].includes(field)) {
          series.overrides[key][field] = text(val, field === 'details' ? 1000000 : 30000);
        } else if (field === 'kind') {
          series.overrides[key][field] = choice(val, ['name', 'place', 'people', 'noun', 'adjective', 'verb']);
        } else if (field === 'plural') {
          series.overrides[key][field] = text(val, 100);
        } else if (field === 'forms') {
          series.overrides[key][field] = array(val, 100).map(form => text(form, 100));
        } else throw Error('Ungültiger Buchzustand.');
      }
    }
  }
  // Snapshot author records have their own ID namespace: these are historical copies.
  const snapshotComments = snapshot => {
    const ids = new Set(); const register = value => { reference(value); if (!value || ids.has(value)) throw Error('Doppelte Snapshot-Kommentar-ID.'); ids.add(value); return value; };
    return array(snapshot.comments).map(c => comment(c, register));
  };
  // Optional field of the author analysis: a missing field stays missing (defaults apply at use), a present one is validated.
  const authorAnalysis = p.authorAnalysis === undefined ? undefined : validateAuthorAnalysis(p.authorAnalysis);
  // Optional field of the style compass (package M2-S): validated when readable, kept as it is when not (never a reason to reject the project).
  const authorStyleCompass = keepStyleCompassField(p.authorStyleCompass);
  // Optional field of the speakers (package M3-0a): the same way; the author's assignments and pronouns are never a reason to reject the project.
  const authorSpeakers = keepSpeakersField(p.authorSpeakers);
  return { comments, collections, statistics, workspace, ...(series ? { series } : {}), ...(authorAnalysis ? { authorAnalysis } : {}),
    ...(authorStyleCompass === undefined ? {} : { authorStyleCompass }), ...(authorSpeakers === undefined ? {} : { authorSpeakers }), snapshotComments };
}
