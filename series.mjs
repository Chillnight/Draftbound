import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createProject, validateProject } from './project.mjs';
import {backendJobs} from './backend-jobs.mjs';
import { renameWithRetry } from './storage/storage-error.mjs';
const checkSeries=(series,id)=>backendJobs.run('series-validate',{series,id});

const MAX_SERIES_BYTES = 32 * 1024 * 1024;
const MAX_BOOKS = 2000;
const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;

function describe(error) {
  return error && typeof error.message === 'string' && error.message ? error.message : 'Dateisystemfehler.';
}

function normalizedPath(value) {
  const absolute = path.resolve(value);
  return process.platform === 'win32' ? absolute.toLocaleLowerCase('en-US') : absolute;
}

function rootPath(input) {
  if (typeof input !== 'string' || !input.trim() || input.includes('\0')) throw new Error('Ungültiger Projektbibliotheksordner.');
  const absolute = path.resolve(input);
  if (normalizedPath(absolute) === normalizedPath(path.parse(absolute).root)) throw new Error('Das Stammverzeichnis eines Laufwerks kann keine Serienbibliothek sein.');
  return absolute;
}

function isWithin(parent, candidate) {
  const base = normalizedPath(parent), target = normalizedPath(candidate);
  const relative = path.relative(base, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

export async function assertNoSymlinkComponents(input, { allowMissing = true } = {}) {
  const absolute = path.resolve(input), parsed = path.parse(absolute);
  let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) {
      if (error.code === 'ENOENT' && allowMissing) return absolute;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`Ein symbolischer Link im Serienpfad wurde abgewiesen: ${current}`);
    if (current !== absolute && !stat.isDirectory()) throw new Error(`Ein übergeordneter Serienpfad ist kein Ordner: ${current}`);
  }
  return absolute;
}

export async function ensureDirectory(input) {
  await assertNoSymlinkComponents(input);
  await fs.mkdir(input, { recursive: true });
  const stat = await fs.lstat(input);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Der Serienordner ist kein sicherer Ordner.');
  const real = await fs.realpath(input);
  if (normalizedPath(real) !== normalizedPath(path.resolve(input))) throw new Error('Der Serienordner verweist auf einen anderen Ordner.');
  return real;
}

export function safeId(value, label = 'Serien-ID') {
  if (typeof value !== 'string' || value.length < 1 || value.length > 100 || !/^[A-Za-z0-9_-]+$/.test(value) || WINDOWS_RESERVED.test(value)) {
    throw new Error(`${label} ist ungültig.`);
  }
  return value;
}

function safeTitle(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 500) throw new Error('Der Serientitel muss zwischen 1 und 500 Zeichen lang sein.');
  return value.trim();
}

function safeBook(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error('Ungültiger Bucheintrag in der Serie.');
  const id = safeId(record.id, 'Buch-ID');
  const projectId = safeId(record.projectId, 'Projekt-ID');
  const title = safeTitle(record.title);
  const directory = record.directory;
  if (typeof directory !== 'string' || !directory || directory.length > 255 || directory === '.' || directory === '..'
      || path.basename(directory) !== directory || /[<>:"/\\|?*\x00-\x1f]/.test(directory) || /[. ]$/.test(directory)
      || WINDOWS_RESERVED.test(directory)) throw new Error('Der Projektordner des Bucheintrags ist ungültig.');
  return { id, projectId, title, directory };
}

export function normalizeBible(world, relationships) {
  if (!Array.isArray(world) || !Array.isArray(relationships)) throw new Error('Die Serienbibel benötigt Figuren, Orte und Beziehungen als Listen.');
  const project = createProject();
  project.world = world.map(record => ({ ...record, scope: 'series' }));
  project.relationships = relationships.map(record => ({ ...record, scope: 'series' }));
  const validated = validateProject(project);
  return { world: validated.world, relationships: validated.relationships };
}

export function validateSeries(raw, expectedId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Die Serien-Datei enthält kein gültiges Objekt.');
  if (raw.schemaVersion !== 1) throw new Error('Diese Serien-Schema-Version wird nicht unterstützt.');
  const id = safeId(raw.id);
  if (expectedId && id !== expectedId) throw new Error('Die Serien-ID stimmt nicht mit dem Serienordner überein.');
  const title = safeTitle(raw.title);
  if (!Number.isSafeInteger(raw.version) || raw.version < 0) throw new Error('Die Serien-Datei hat keine gültige Versionsnummer.');
  const bible = normalizeBible(raw.world, raw.relationships);
  if (!Array.isArray(raw.books) || raw.books.length > MAX_BOOKS) throw new Error('Die Serien-Datei enthält eine ungültige Buchliste.');
  const bookIds = new Set(), projectIds = new Set(), books = raw.books.map(record => {
    const book = safeBook(record);
    if (bookIds.has(book.id) || projectIds.has(book.projectId)) throw new Error('Die Serie enthält doppelte Buch- oder Projekt-IDs.');
    bookIds.add(book.id); projectIds.add(book.projectId);
    return book;
  });
  return { schemaVersion: 1, id, title, version: raw.version, world: bible.world, relationships: bible.relationships, books };
}

export function validateSeriesBible(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Die Serienbibel enthält kein gültiges Objekt.');
  if (raw.schemaVersion !== 1) throw new Error('Diese Serienbibel-Version wird nicht unterstützt.');
  const sourceSeriesId = safeId(raw.sourceSeriesId, 'Ursprungs-Serien-ID');
  const title = safeTitle(raw.title);
  const bible = normalizeBible(raw.world, raw.relationships);
  return { schemaVersion: 1, sourceSeriesId, title, world: bible.world, relationships: bible.relationships };
}

export function seriesBibleSnapshot(series) {
  const validated = validateSeries(series, series?.id);
  return validateSeriesBible({ schemaVersion: 1, sourceSeriesId: validated.id, title: validated.title,
    world: validated.world, relationships: validated.relationships });
}

function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function writeJsonAtomic(filename, value, { exclusive = false } = {}) {
  const contents = await backendJobs.run('json-stringify',{value,space:2});
  return writeContentsAtomic(filename, contents, { exclusive });
}

// W7-BackupRecovery (N-R1): the storage worker writes restored series worlds with the same protocol (temporary file, sync,
// rename or exclusive link) but without the backend job pool, which is not started from a storage worker thread.
export function writeSeriesFileDirect(filename, value, options = {}) {
  return writeContentsAtomic(filename, JSON.stringify(value, null, 2), options);
}

// W7-BackupRecovery (N-R1): exact bytes, used for the verified safety copy of a target world before it is replaced.
export function writeSeriesBytesDirect(filename, bytes, options = {}) {
  return writeContentsAtomic(filename, bytes, options);
}

async function removePublishedSeriesAlias(alias) {
  // On NTFS, unlinking the other name of a newly published series can make replacing series.json
  // fail with EPERM. Replace only our private staging name, then unlink its independent, empty file.
  const empty = `${alias}.${randomUUID()}.tmp`;
  const handle = await fs.open(empty, 'wx', 0o600);
  try {
    await handle.close();
    await renameWithRetry(empty, alias);
  } catch (error) {
    await fs.unlink(empty).catch(() => {});
    throw error;
  }
  await fs.unlink(alias);
}

async function writeContentsAtomic(filename, contents, { exclusive = false } = {}) {
  if (Buffer.byteLength(contents) > MAX_SERIES_BYTES) throw new Error('Die Serienbibel überschreitet das Größenlimit von 32 MB.');
  const temporary = `${filename}.${randomUUID()}.tmp`;
  let ownsTemporary = false, publishedSeriesAlias = false;
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    ownsTemporary = true;
    try { await handle.writeFile(contents, 'utf8'); await handle.sync(); }
    finally { await handle.close(); }
    if (exclusive) {
      await fs.link(temporary, filename);
      publishedSeriesAlias = process.platform === 'win32' && path.basename(filename) === 'series.json';
      return;
    }
    try { await renameWithRetry(temporary, filename); }
    catch (error) {
      // Series callers receive the original filesystem error after the bounded sharing retries.
      throw error.cause ?? error;
    }
  } finally {
    if (publishedSeriesAlias) await removePublishedSeriesAlias(temporary).catch(() => {});
    else if (ownsTemporary) await fs.unlink(temporary).catch(() => {});
  }
}

export async function withLock(directory, operation) {
  const lockPath = path.join(directory, 'series.lock'),claimPath=path.join(directory,'series.acquire.lock'), token = `${process.pid}:${randomUUID()}`;
  let lockHandle, lastSharingError;
  for (let attempt = 0; attempt < 200; attempt++) {
    let claim;
    try {
      // Serialize stale-lock recovery as well as acquisition. This short guard is
      // never stolen by timeout: a crash in this phase fails closed for repair.
      claim=await fs.open(claimPath,'wx',0o600);
      const stat=await fs.lstat(lockPath).catch(e=>e.code==='ENOENT'?null:Promise.reject(e));
      if(stat){
        if(!stat.isFile()||stat.isSymbolicLink())throw Error('Die Serien-Sperrdatei ist ungültig.');
        // The active writer may release its lock between lstat and readFile.
        const owner = await fs.readFile(lockPath, 'utf8').catch(error => {
          if (error.code === 'ENOENT') return null;
          throw error;
        });
        if (owner !== null) {
          const pid = Number(owner.split(':')[0]);
          let alive = false;
          if (Number.isSafeInteger(pid) && pid > 0) {
            try { process.kill(pid, 0); alive = true; }
            catch (error) { alive = error.code !== 'ESRCH'; }
          }
          if (!alive && Date.now() - stat.mtimeMs > 120_000) await fs.unlink(lockPath);
        }
      }
      lockHandle = await fs.open(lockPath, 'wx', 0o600);
      await lockHandle.writeFile(token, 'utf8');
      await lockHandle.sync();
      break;
    } catch (error) {
      const acquiring = !lockHandle;
      await lockHandle?.close().catch(() => {}); lockHandle = undefined;
      // Windows can keep a lock name delete-pending briefly after the other writer releases it.
      const sharingViolation = acquiring && (error.code === 'EBUSY' ||
        (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)));
      if (!sharingViolation && error.code !== 'EEXIST') throw error;
      lastSharingError = sharingViolation ? error : undefined;
    }finally{if(claim){await claim.close().catch(()=>{});await fs.unlink(claimPath).catch(()=>{});}}
    await delay(10);
  }
  if (!lockHandle) {
    if (lastSharingError) throw lastSharingError;
    throw new Error('Die Serie wird gerade geändert. Bitte versuche es erneut.');
  }
  const heartbeat=setInterval(()=>{const now=new Date();lockHandle.utimes(now,now).catch(()=>{});},30_000);heartbeat.unref();
  try { return await operation(); }
  finally {
    clearInterval(heartbeat);
    await lockHandle.close().catch(() => {});
    const contents = await fs.readFile(lockPath, 'utf8').catch(() => '');
    if (contents === token) await fs.unlink(lockPath).catch(() => {});
  }
}

/** Canonical, local store for shared series worldbuilding and book membership. */
export class SeriesLibrary {
  constructor(root, { idFactory = randomUUID } = {}) {
    this._root = rootPath(root);
    this._idFactory = idFactory;
    this._tail = Promise.resolve();
  }

  get root() { return this._root; }

  _enqueue(operation) {
    const result = this._tail.then(operation);
    this._tail = result.catch(() => {});
    return result;
  }

  async _seriesRoot(create = false) {
    const root = create ? await ensureDirectory(this._root) : await assertNoSymlinkComponents(this._root);
    const seriesRoot = path.join(root, '.draftbound-series');
    if (create) return ensureDirectory(seriesRoot);
    try {
      await assertNoSymlinkComponents(seriesRoot, { allowMissing: false });
      const stat = await fs.lstat(seriesRoot);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Der Serienordner ist kein sicherer Ordner.');
      return await fs.realpath(seriesRoot);
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }

  async _directory(id, { create = false } = {}) {
    const safe = safeId(id), root = await this._seriesRoot(create);
    if (!root) throw new Error('Die lokale Serienbibliothek wurde nicht gefunden.');
    const directory = path.join(root, safe);
    if (!isWithin(root, directory) || path.dirname(directory) !== root) throw new Error('Der Serienordner liegt außerhalb der Serienbibliothek.');
    if (create) {
      try { await fs.mkdir(directory, { recursive: false }); }
      catch (error) { if (error.code === 'EEXIST') throw new Error('Diese Serien-ID ist bereits vergeben.'); throw error; }
      return directory;
    }
    await assertNoSymlinkComponents(directory, { allowMissing: false });
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Der Serienordner ist kein sicherer Ordner.');
    const real = await fs.realpath(directory);
    if (normalizedPath(path.dirname(real)) !== normalizedPath(root)) throw new Error('Der Serienordner liegt außerhalb der Serienbibliothek.');
    return real;
  }

  async _read(id) {
    const directory = await this._directory(id);
    const filename = path.join(directory, 'series.json');
    await assertNoSymlinkComponents(filename, { allowMissing: false });
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('series.json muss eine normale Datei sein.');
    if (stat.size > MAX_SERIES_BYTES) throw new Error('Die Serienbibel überschreitet das Größenlimit.');
    let raw;
    try { raw = await backendJobs.run('json-parse',{text:await fs.readFile(filename,'utf8')}); }
    catch { throw new Error('series.json enthält kein gültiges JSON.'); }
    return { directory, series: await checkSeries(raw,id) };
  }

  create(title, { world = [], relationships = [] } = {}) {
    return this._enqueue(async () => {
      const cleanTitle = safeTitle(title), bible = await backendJobs.run('series-normalize',{world,relationships}), root = await this._seriesRoot(true);
      let id, directory;
      for (let attempt = 0; attempt < 20; attempt++) {
        id = safeId(this._idFactory()); directory = path.join(root, id);
        try { await fs.mkdir(directory, { recursive: false }); break; }
        catch (error) { if (error.code === 'EEXIST' && attempt < 19) continue; throw error; }
      }
      const series = { schemaVersion: 1, id, title: cleanTitle, version: 0, world: bible.world, relationships: bible.relationships, books: [] };
      try {
        await writeJsonAtomic(path.join(directory, 'series.json'), series, { exclusive: true });
        return structuredClone(series);
      } catch (error) {
        await fs.rmdir(directory).catch(() => {});
        throw error;
      }
    });
  }

  createFromBible(rawBible, { title } = {}) {
    return this._enqueue(async () => {
      const bible = await backendJobs.run('series-bible-validate',{bible:rawBible}), cleanTitle = safeTitle(title ?? bible.title), root = await this._seriesRoot(true);
      let id, directory;
      for (let attempt = 0; attempt < 20; attempt++) {
        id = safeId(this._idFactory()); directory = path.join(root, id);
        try { await fs.mkdir(directory, { recursive: false }); break; }
        catch (error) { if (error.code === 'EEXIST' && attempt < 19) continue; throw error; }
      }
      const series = { schemaVersion: 1, id, title: cleanTitle, version: 0,
        world: bible.world, relationships: bible.relationships, books: [] };
      try {
        await writeJsonAtomic(path.join(directory, 'series.json'), series, { exclusive: true });
        return structuredClone(series);
      } catch (error) {
        await fs.rmdir(directory).catch(() => {});
        throw error;
      }
    });
  }

  get(id) { return this._enqueue(async () => structuredClone((await this._read(id)).series)); }

  list() {
    return this._enqueue(async () => {
      const root = await this._seriesRoot(false);
      if (!root) return [];
      const entries = await fs.readdir(root, { withFileTypes: true }), results = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        const filename = path.join(root, entry.name, 'series.json');
        let stat;
        try { stat = await fs.lstat(filename); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
        try {
          const series = (await this._read(entry.name)).series;
          results.push({ id: series.id, title: series.title, version: series.version, bookCount: series.books.length });
        } catch (error) {
          results.push({ id: entry.name, title: entry.name, version: null, bookCount: 0, loadError: describe(error), updatedAt: new Date(stat.mtimeMs).toISOString() });
        }
      }
      return results.sort((a, b) => a.title.localeCompare(b.title, 'de') || a.id.localeCompare(b.id, 'en'));
    });
  }

  update(id, expectedVersion, world, relationships, options = {}) {
    return this._enqueue(async () => {
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) throw new Error('Die Serienversion ist ungültig.');
      const directory = await this._directory(id);
      return withLock(directory, async () => {
        const filename = path.join(directory, 'series.json');
        const current = (await this._read(id)).series;
        if (current.version !== expectedVersion) throw new Error('Die Serie wurde inzwischen geändert. Lade den aktuellen Stand und versuche es erneut.');
        const bible = await backendJobs.run('series-normalize',{world,relationships});
        const next = await checkSeries({ ...current, title: options.title === undefined ? current.title : safeTitle(options.title),
          version: current.version + 1, world: bible.world, relationships: bible.relationships }, id);
        await writeJsonAtomic(path.join(directory, 'series.previous.json'), current);
        await writeJsonAtomic(filename, next);
        return structuredClone(next);
      });
    });
  }

  addBook(id, rawBook) {
    return this._enqueue(async () => {
      const book = safeBook(rawBook), directory = await this._directory(id);
      return withLock(directory, async () => {
        const filename = path.join(directory, 'series.json'), current = (await this._read(id)).series;
        if (current.books.some(item => item.id === book.id || item.projectId === book.projectId)) throw new Error('Dieses Buch ist bereits in der Serie eingetragen.');
        if (current.books.length >= MAX_BOOKS) throw new Error('Die Serie kann nicht mehr Bücher aufnehmen.');
        const next = await checkSeries({ ...current, version: current.version + 1, books: [...current.books, book] }, id);
        await writeJsonAtomic(path.join(directory, 'series.previous.json'), current);
        await writeJsonAtomic(filename, next);
        return structuredClone(next);
      });
    });
  }

  removeBook(id, bookId) {
    return this._enqueue(async () => {
      const safeBookId = safeId(bookId, 'Buch-ID'), directory = await this._directory(id);
      return withLock(directory, async () => {
        const filename = path.join(directory, 'series.json'), current = (await this._read(id)).series;
        const books = current.books.filter(book => book.id !== safeBookId);
        if (books.length === current.books.length) return structuredClone(current);
        const next = await checkSeries({ ...current, version: current.version + 1, books }, id);
        await writeJsonAtomic(path.join(directory, 'series.previous.json'), current);
        await writeJsonAtomic(filename, next);
        return structuredClone(next);
      });
    });
  }

  exportBible(id) { return this._enqueue(async () => {const series=(await this._read(id)).series;return backendJobs.run('series-bible-validate',{bible:{schemaVersion:1,sourceSeriesId:series.id,title:series.title,world:series.world,relationships:series.relationships}});}); }
}
