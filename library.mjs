import fs from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { createProject, normalizeProjectTitle, projectFolderPrefix } from './project.mjs';
import { SINGLE_FILE_PROJECT_BYTES } from './public/project-format.mjs';
import { backendJobs } from './backend-jobs.mjs';
import { remapBoardSeries } from './public/corkboard-creative-model.mjs';
import { openPagedProject, readPagedCatalog } from './storage/paged-project.mjs';
import { SnapshotStore } from './storage/snapshot-store.mjs';
import { checkProjectPartStamps, isManagedModuleTree, readUnifiedMetadata } from './storage/project-modules.mjs';
import { SeriesLibrary } from './series.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, PURE_MIGRATION_TARGET, preserveMigrationFile } from './migrations.mjs';

import { isProjectCapacityError, projectCapacityError } from './storage/project-capacity.mjs';
import { readProjectFile, serializeProjectBackup, serializeProjectFile } from './storage/project-file.mjs';
import { assertLibraryCopyVisible, assertNoPendingLibraryConversions, existingLibraryCopy, hasPendingLibraryCopy, libraryCopyLocation, publishLibraryCopy, resumePendingLibraryCopy } from './storage/conversion-copy.mjs';
import { readConversionFile } from './storage/conversion-files.mjs';
import { verifyConversionCheckpoint } from './storage/conversion-checkpoint.mjs';
import { upgradeStagedProject } from './storage/conversion-upgrade.mjs';
import { bookConversionIdentity, inspectConversion } from './storage/conversion-inspect.mjs';
import { writeFileAtomic } from './storage/storage-error.mjs';

const BACKUP_LIMIT = 100;
const WINDOWS_RESERVED = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const MANAGED_FOLDER = /^.+-[0-9a-f]{8}$/i;
const MANAGED_BACKUP = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-[0-9a-f-]{36})?\.json$/i;
const RECOVERY_COPY_MARKER_PREFIX = '.draftbound-recovery-copy-';

function describe(error, fallback = 'Dateisystemfehler.') {
  if (error && typeof error.message === 'string' && error.message) return error.message;
  return fallback;
}

function rebindProjectSeries(project, seriesId) {
  if (project.workspace?.corkboard?.version === 2) {
    project.workspace.corkboard = remapBoardSeries(project.workspace.corkboard, project.series.id, seriesId);
  }
  project.series = { ...project.series, id: seriesId, bookId: project.id };
}

async function protectCopiedSnapshots(directory, project) {
  const minimum = await new SnapshotStore(directory).minimumProjectSchema(project.schemaVersion);
  if (minimum > project.schemaVersion && project.snapshots?.length) {
    throw new Error('Das alte Projekt enthält eingebettete und neuere externe Schnappschüsse. Öffne eine vollständige Ordnerkopie mit der aktuellen Version, um die eingebetteten Schnappschüsse zu migrieren.');
  }
  project.schemaVersion = minimum;
}

function canonicalForCompare(value) {
  const normalized = path.resolve(value).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? normalized.toLocaleLowerCase('en-US') : normalized;
}

function statSignature(stat) {
  return [stat.size, stat.mtimeMs, stat.ctimeMs, stat.dev, stat.ino].join(':');
}

function isWithin(parent, candidate) {
  const p = canonicalForCompare(parent);
  const c = canonicalForCompare(candidate);
  const relative = path.relative(p, c);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function pathsOverlap(a, b) {
  return isWithin(a, b) || isWithin(b, a);
}

function safeLanguage(value) {
  if (value === undefined) return undefined;
  if (!['de-AT', 'de-DE', 'de-CH', 'en'].includes(value)) throw new Error('Diese Projektsprache wird nicht unterstützt.');
  return value;
}

function safeManagedFolderName(name) {
  return MANAGED_FOLDER.test(name)
    && !/[<>:"/\\|?*\x00-\x1f]/.test(name)
    && !/[. ]$/.test(name)
    && !name.startsWith('.');
}

function rootPath(input) {
  if (typeof input !== 'string' || !input.trim() || input.includes('\0')) throw new Error('Ungültiger Speicherordner.');
  const resolved = path.resolve(input);
  if (resolved === path.parse(resolved).root) throw new Error('Das Stammverzeichnis eines Laufwerks kann keine Projektbibliothek sein.');
  return resolved;
}

function containedDirectChild(root, candidate) {
  const resolved = path.resolve(candidate);
  if (canonicalForCompare(path.dirname(resolved)) !== canonicalForCompare(root) || canonicalForCompare(resolved) === canonicalForCompare(root)) {
    throw new Error('Der Projektordner muss ein direkter Unterordner der Bibliothek sein.');
  }
  return resolved;
}

async function assertNoSymlinkComponents(input, { allowMissing = true } = {}) {
  const absolute = path.resolve(input);
  const parsed = path.parse(absolute);
  const components = absolute.slice(parsed.root.length).split(path.sep).filter(Boolean);
  let current = parsed.root;
  for (const component of components) {
    current = path.join(current, component);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) {
      if (error.code === 'ENOENT' && allowMissing) return absolute;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`Symbolischer Link oder Verzeichnisverknüpfung wird aus Sicherheitsgründen nicht verwendet: ${current}`);
    if (current !== absolute && !stat.isDirectory()) throw new Error(`Ein übergeordneter Speicherpfad ist kein Ordner: ${current}`);
  }
  return absolute;
}

async function ensureDirectory(input) {
  const absolute = await assertNoSymlinkComponents(input);
  try { await fs.mkdir(absolute, { recursive: true }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  const stat = await fs.lstat(absolute);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Der Speicherpfad ist kein sicherer Ordner: ${absolute}`);
  const real = await fs.realpath(absolute);
  if (canonicalForCompare(real) !== canonicalForCompare(absolute)) throw new Error('Der Speicherpfad verweist auf einen anderen Ordner als ausgewählt.');
  return real;
}

function tokenFrom(idFactory) {
  const raw = idFactory();
  const token = String(raw).toLowerCase().replace(/-/g, '').slice(0, 8);
  if (!/^[0-9a-f]{8}$/.test(token)) throw new Error('Der ID-Generator lieferte eine ungültige Projekt-ID.');
  return token;
}

function fileTimestamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

async function stagedProjectText(directory, text, modular = false, full = false) {
  if (!full && !modular && Buffer.byteLength(text) <= SINGLE_FILE_PROJECT_BYTES) return text;
  return (await backendJobs.run('project-stage-modules', { directory, text, formatVersion: full ? 2 : 1 })).physicalText;
}

async function readStateFile(filename, options) {
  const stat = await fs.lstat(filename);
  const file = await readProjectFile(filename, stat, options);
  let envelope;
  try { envelope = await backendJobs.run('json-parse', { text: file.text }); }
  catch (error) {
    if (isProjectCapacityError(error)) throw projectCapacityError();
    throw Object.assign(new Error('Die project.json enthält kein gültiges JSON.'), { cacheable: !file.modular });
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)
      || !Number.isSafeInteger(envelope.version) || envelope.version < 0) {
    throw new Error('Der Projektstand hat kein gültiges Versionsfeld.');
  }
  let project;
  if (Number.isSafeInteger(envelope.project?.schemaVersion) && envelope.project.schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) {
    throw Object.assign(new Error('Dieses Projekt benötigt eine neuere Draftbound-Version.'), {code:'E_STORAGE_UNSUPPORTED_VERSION'});
  }
  try { project = await backendJobs.run('project-migrate-validate', { project: envelope.project }); }
  catch (error) {
    if (isProjectCapacityError(error)) throw projectCapacityError();
    throw new Error(`Das Projekt ist beschädigt oder inkompatibel: ${describe(error)}`);
  }
  return { envelope, project, stat, identity: file.identity, modular: file.modular };
}

async function projectState(directory, options) {
  return readStateFile(path.join(directory, 'project.json'), options);
}

function recoveryCandidatePath(directory, name) {
  if (name === 'project.previous.json') return path.join(directory, name);
  if (typeof name !== 'string' || !name.startsWith('backups/')) throw new Error('Ungültige Wiederherstellungsdatei.');
  const basename = name.slice('backups/'.length);
  if (!basename || basename.includes('/') || basename.includes('\\') || basename.includes('\0')
      || basename === '.' || basename === '..' || basename.length > 200 || !basename.endsWith('.json')
      || /[<>:"|?*\x00-\x1f]/.test(basename) || /[. ]$/.test(basename)) {
    throw new Error('Ungültige Wiederherstellungsdatei.');
  }
  return path.join(directory, 'backups', basename);
}

// Only called on a verified, unpublished copy. A damaged object can have the
// same name as a good object from an independent backup. Preserve the entire
// original tree separately instead of writing new data into a suspect tree.
// A library copy gets a new identity. Keep the source recovery graph as
// evidence in private staging, outside the live recovery slot of the new book.
async function preserveSectionHistory(staging, entries) {
  if (!entries.some(entry => entry.path === 'project.paged-recovery')) return;
  const evidence = await fs.mkdtemp(path.join(staging, 'project.recovery-files-'));
  await fs.rename(path.join(staging, 'project.paged-recovery'), path.join(evidence, 'project.paged-recovery'));
}

async function isolateDamagedModules(staging, original, entries, needsModules) {
  const tree = entries.find(entry => entry.path === 'project.modules');
  if (!tree || (!needsModules && !entries.some(entry => entry.path === 'project.modules/format.json'))) return;
  if (await isManagedModuleTree(staging)) return;
  const evidence = await fs.mkdtemp(path.join(staging, 'project.recovery-files-'));
  if (original) {
    const raw = path.join(staging, `project.recovery-source-${original.sha256}.json`);
    const preserved = await readConversionFile(raw, { copyTo: path.join(evidence, 'project.json') });
    if (preserved.sha256 !== original.sha256) throw new Error('Der gesicherte Projektstand wurde geändert.');
  }
  const previous = path.join(staging, 'project.previous.json');
  const hasPrevious = entries.some(entry => entry.path === 'project.previous.json' && entry.type === 'file');
  const prior = hasPrevious ? await readProjectFile(previous).catch(() => null) : null;
  await fs.rename(path.join(staging, 'project.modules'), path.join(evidence, 'project.modules'));
  if (hasPrevious && (!prior || prior.modular)) {
    await fs.rename(previous, path.join(evidence, 'project.previous.json'));
    if (prior) await writeFileAtomic(previous, prior.text);
  }
}

const isStagingManuscript = name => /^\.draftbound-paged-[a-f0-9-]{36}\.tmp$/u.test(name);

async function manuscriptMetadata(directory, stat, projectMemory) {
  if (!stat.isFile() || stat.size > 64 * 1024) return null;
  const options = projectMemory ? { maxCatalogBytes: projectMemory.catalogLimit() } : {};
  const full = await readUnifiedMetadata(directory, options);
  if (full) {
    const { projectId, title, version, seriesId, logicalBytes, sectional } = full;
    const pending = await fs.lstat(path.join(directory, 'project.paged-recovery', 'pending.json'))
      .then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
    return { id: path.basename(directory), projectId, title, version, directory, ...(seriesId ? {seriesId} : {}),
      updatedAt: new Date(stat.mtimeMs).toISOString(), unified: true, sectional, logicalBytes,
      requiresSectionEditor: sectional && pending, pendingSections: pending };
  }
  const paged = await readPagedCatalog(directory, options);
  if (!paged) return null;
  const { project, version } = paged.catalog;
  return { ...metadata(directory, { project, envelope: {version}, stat }), paged: true };
}

function metadata(directory, state) {
  return { id: path.basename(directory), projectId: state.project.id, title: state.project.title,
    ...(state.project.series?.id ? { seriesId: state.project.series.id } : {}),
    directory, updatedAt: new Date(state.stat.mtimeMs).toISOString(), version: state.envelope.version };
}

async function assertSafeTree(directory, { opening = false } = {}) {
  const snapshotRoot = path.join(directory, 'snapshots');
  async function checkedDirectory(current) {
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) {
      // Snapshot captures can finish between readdir and lstat when opening a live project.
      // Existing entries (including links) still undergo every safety check.
      if (opening && error?.code === 'ENOENT' && (current === path.join(snapshotRoot, 'lock')
        || path.dirname(current) === path.join(snapshotRoot, 'objects', 'tmp')
        || path.dirname(current) === path.join(snapshotRoot, 'leases'))) return;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`Projektordner enthält einen symbolischen Link: ${current}`);
    if (stat.isDirectory()) return current;
    if (!stat.isFile()) throw new Error(`Projektordner enthält einen nicht unterstützten Dateityp: ${current}`);
  }
  async function walk(current) {
    const names = await fs.readdir(current);
    // Keep at most one batch of stats in flight across all recursion levels.
    const batchSize = opening ? 16 : 1;
    for (let first = 0; first < names.length; first += batchSize) {
      const batch = names.slice(first, first + batchSize);
      const children = await Promise.all(batch.map(name => checkedDirectory(path.join(current, name))));
      for (const child of children) if (child && (!opening || await checkedDirectory(child))) await walk(child);
    }
  }
  const root = await checkedDirectory(path.resolve(directory));
  if (root) await walk(root);
}

async function treeManifest(directory, { ignorePaths = [] } = {}) {
  const manifest = [];
  const ignored = new Set(ignorePaths);
  async function walk(current, relative) {
    if (ignored.has(relative)) return;
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink()) throw new Error(`Projektordner enthält einen symbolischen Link: ${relative || path.basename(current)}`);
    if (stat.isDirectory()) {
      manifest.push({ path: relative, type: 'directory' });
      const names = (await fs.readdir(current)).sort((a, b) => a.localeCompare(b, 'en'));
      for (const name of names) {
        if (name === '.' || name === '..' || name.includes('\0')) throw new Error('Projektordner enthält einen ungültigen Dateinamen.');
        const child = path.join(current, name);
        const childRelative = relative ? `${relative}/${name}` : name;
        if (!isWithin(directory, child)) throw new Error('Projektordner enthält einen Pfad außerhalb des Projekts.');
        await walk(child, childRelative);
      }
      return;
    }
    if (!stat.isFile()) throw new Error(`Projektordner enthält einen nicht unterstützten Dateityp: ${relative}`);
    const hash = createHash('sha256');
    let byteCount = 0;
    const handle = await fs.open(current, 'r');
    try {
      for await (const chunk of handle.createReadStream({ autoClose: true })) { hash.update(chunk); byteCount += chunk.length; }
    } finally { await handle.close().catch(() => {}); }
    if (byteCount !== stat.size) throw new Error(`Datei wurde während der Prüfung geändert: ${relative}`);
    manifest.push({ path: relative, type: 'file', size: stat.size, sha256: hash.digest('hex') });
  }
  await walk(path.resolve(directory), '');
  manifest.sort((a, b) => a.path.localeCompare(b.path, 'en') || a.type.localeCompare(b.type, 'en'));
  return { manifest };
}

function sameManifest(left, right) {
  return JSON.stringify(left.manifest) === JSON.stringify(right.manifest);
}

async function copyTree(source, destination, { destinationExists = false, durable = false } = {}) {
  const sourceStat = await fs.lstat(source);
  if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink()) throw new Error('Die Quelle muss ein normaler Projektordner sein.');
  if (destinationExists) {
    const destinationStat = await fs.lstat(destination);
    if (!destinationStat.isDirectory() || destinationStat.isSymbolicLink()) throw new Error('Der Zielordner ist kein sicherer Ordner.');
  } else await fs.mkdir(destination, { recursive: false });
  async function copy(currentSource, currentDestination) {
    const entries = await fs.readdir(currentSource, { withFileTypes: true });
    for (const entry of entries) {
      const from = path.join(currentSource, entry.name);
      const to = path.join(currentDestination, entry.name);
      if (!isWithin(destination, to)) throw new Error('Ein Dateipfad liegt außerhalb des Zielordners.');
      const stat = await fs.lstat(from);
      if (stat.isSymbolicLink()) throw new Error(`Symbolische Links können nicht in eine Bibliothek kopiert werden: ${entry.name}`);
      if (stat.isDirectory()) {
        await fs.mkdir(to, { recursive: false });
        await copy(from, to);
      } else if (stat.isFile()) {
        if (durable) await readConversionFile(from, { copyTo: to });
        else await fs.copyFile(from, to, fsConstants.COPYFILE_EXCL);
      } else throw new Error(`Dateityp wird nicht unterstützt: ${entry.name}`);
    }
  }
  await copy(source, destination);
}

async function removeTreeBestEffort(directory) {
  try {
    await assertNoSymlinkComponents(path.dirname(directory), { allowMissing: false });
    let stat;
    try { stat = await fs.lstat(directory); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (stat.isSymbolicLink()) throw new Error('Sicherheitsabbruch: Ziel ist ein Link.');
    await assertSafeTree(directory);
    await fs.rm(directory, { recursive: true, force: true });
    return null;
  } catch (error) { return describe(error); }
}

async function createProjectDirectory(root, title, idFactory, { asciiOnly = false } = {}) {
  const prefix = projectFolderPrefix(title, { asciiOnly });
  for (let attempt = 0; attempt < 20; attempt++) {
    const directory = path.join(root, `${prefix}-${tokenFrom(idFactory)}`);
    try {
      await fs.mkdir(directory, { recursive: false });
      return directory;
    } catch (error) {
      if (error.code !== 'EEXIST' && error.code !== 'ENOTEMPTY') throw error;
    }
  }
  throw new Error('Für den Import konnte kein freier Projektordner gefunden werden.');
}

function seriesBookRecord(directory, project) {
  const id = path.basename(directory);
  return { id, projectId: project.id, title: project.title, directory: id };
}

function recoveryCopySourceHash(manifest) {
  const hash = createHash('sha256');
  for (const item of manifest.manifest) {
    hash.update(JSON.stringify([item.path, item.type, item.size ?? null, item.sha256 ?? null])).update('\n');
  }
  return hash.digest('hex');
}

function recoveryCopyIdentity(baseKey, sourceHash) {
  return createHash('sha256').update(`${baseKey}\0${sourceHash}`).digest('hex');
}

function safeCopyOptions(title) {
  return { title, readState: projectState,
    fingerprint: async (directory, ignorePaths) => recoveryCopySourceHash(await treeManifest(directory, { ignorePaths })) };
}

function newCopySeries(bible, directory, project) {
  const id = randomUUID();
  rebindProjectSeries(project, id);
  return { schemaVersion: 1, id, title: bible.title, version: 1,
    world: bible.world, relationships: bible.relationships, books: [seriesBookRecord(directory, project)] };
}

async function findRecoveryCopy(root, key, sourceKey, sourceHash, targetTitle) {
  const matches = [];
  const markerName = `${RECOVERY_COPY_MARKER_PREFIX}${key}.json`;
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const directory = path.join(root, entry.name);
    const markerFile = path.join(directory, markerName);
    let markerStat;
    try { markerStat = await fs.lstat(markerFile); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (!markerStat.isFile() || markerStat.isSymbolicLink()) throw new Error('Die gespeicherte Wiederherstellungsmarkierung ist keine normale Datei.');
    let marker;
    try { marker = await backendJobs.run('json-parse', { text: await fs.readFile(markerFile, 'utf8') }); }
    catch { throw new Error('Die gespeicherte Wiederherstellungsmarkierung ist beschädigt; es wurde keine weitere Kopie angelegt.'); }
    if (marker?.format !== 'draftbound-recovery-copy' || marker.version !== 1 || marker.key !== key) {
      throw new Error('Die gespeicherte Wiederherstellungsmarkierung passt nicht mehr zu ihrer Kopie.');
    }
    matches.push({ directory, marker });
  }
  if (matches.length > 1) throw new Error('Mehrere Bibliothekskopien beanspruchen dieselbe Wiederherstellungsidentität.');
  if (!matches.length) return null;

  const { directory, marker } = matches[0];
  if (marker.sourceKey !== sourceKey || marker.sourceHash !== sourceHash || marker.targetTitle !== targetTitle
      || typeof marker.projectId !== 'string' || !marker.projectId
      || !(marker.seriesId === null || typeof marker.seriesId === 'string')
      || typeof marker.targetHash !== 'string' || !/^[0-9a-f]{64}$/.test(marker.targetHash)) {
    throw new Error('Die gespeicherte Wiederherstellungskopie passt nicht mehr zum geprüften Importinhalt.');
  }
  await assertNoSymlinkComponents(directory, { allowMissing: false });
  await assertSafeTree(directory);
  const actualTargetHash = recoveryCopySourceHash(await treeManifest(directory, { ignorePaths: [markerName] }));
  if (actualTargetHash !== marker.targetHash) {
    throw new Error('Die gespeicherte Wiederherstellungskopie oder ihre Anlagen wurden nach dem Import geändert; die Wiederherstellung bleibt offen.');
  }
  const state = await projectState(directory);
  if (state.project.id !== marker.projectId || (state.project.series?.id ?? null) !== marker.seriesId) {
    throw new Error('Die gespeicherte Wiederherstellungskopie hat eine abweichende Projekt- oder Serien-ID.');
  }
  if (marker.seriesId) {
    const series = await new SeriesLibrary(root).get(marker.seriesId);
    const book = series.books.find(item => item.projectId === marker.projectId);
    const directoryName = path.basename(directory);
    if (!book || book.id !== directoryName || book.directory !== directoryName || book.title !== state.project.title) {
      throw new Error('Die gespeicherte Wiederherstellungskopie stimmt nicht mit der Buchliste ihrer Serienwelt überein.');
    }
  }
  return { ...metadata(directory, state), alreadyImported: true, recoveryCopyKey: key };
}

async function writeRecoveryCopyMarker(directory, marker) {
  const file = path.join(directory, `${RECOVERY_COPY_MARKER_PREFIX}${marker.key}.json`);
  const temporary = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(marker, null, 2), { flag: 'wx' });
  try { await fs.rename(temporary, file); }
  catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
}

// BKR-N1: an explicit saved world must be a valid bible of the series that the imported project refers to.
async function explicitSeriesBible(raw, expectedSeriesId) {
  const bible = await backendJobs.run('series-bible-validate', { bible: raw });
  if (bible.sourceSeriesId !== expectedSeriesId) throw new Error('Die Serienbibel gehört nicht zum Serienbezug des Projekts.');
  return bible;
}

/** Remove only a fresh series created by this import, after proving it has no other books. */
async function removeCreatedSeriesBestEffort(root, seriesId, expectedBook) {
  if (!seriesId) return null;
  try {
    const seriesRoot = path.join(root, '.draftbound-series');
    await assertNoSymlinkComponents(seriesRoot, { allowMissing: false });
    const directory = path.join(seriesRoot, seriesId);
    if (path.dirname(directory) !== seriesRoot || !isWithin(seriesRoot, directory)) throw new Error('Sicherheitsabbruch: Serienpfad liegt außerhalb der Bibliothek.');
    await assertNoSymlinkComponents(directory, { allowMissing: false });
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Sicherheitsabbruch: Serienordner ist kein normaler Ordner.');
    const seriesFile = path.join(directory, 'series.json');
    const fileStat = await fs.lstat(seriesFile);
    if (!fileStat.isFile() || fileStat.isSymbolicLink()) throw new Error('Sicherheitsabbruch: series.json ist keine normale Datei.');
    let raw;
    try { raw = await backendJobs.run('json-parse', { text: await fs.readFile(seriesFile, 'utf8') }); }
    catch { throw new Error('Sicherheitsabbruch: series.json ist beschädigt.'); }
    if (raw.id !== seriesId || !Array.isArray(raw.books) || raw.books.length > 1
        || raw.books.some(book => !expectedBook || book.id !== expectedBook.id || book.projectId !== expectedBook.projectId
          || book.title !== expectedBook.title || book.directory !== expectedBook.directory)) {
      throw new Error('Die neu angelegte Serie enthält weitere oder geänderte Bücher und wurde zur Sicherheit beibehalten.');
    }
    const entries = await fs.readdir(directory, { withFileTypes: true });
    if (entries.some(entry => !['series.json', 'series.previous.json'].includes(entry.name)
        || !entry.isFile() || entry.isSymbolicLink())) {
      throw new Error('Die neu angelegte Serie enthält zusätzliche Dateien und wurde zur Sicherheit beibehalten.');
    }
    if (entries.some(entry => entry.name === 'series.previous.json')) {
      const previousFile = path.join(directory, 'series.previous.json');
      const previousStat = await fs.lstat(previousFile);
      if (!previousStat.isFile() || previousStat.isSymbolicLink()) throw new Error('Sicherheitsabbruch: series.previous.json ist keine normale Datei.');
      let previous;
      try { previous = await backendJobs.run('json-parse', { text: await fs.readFile(previousFile, 'utf8') }); }
      catch { throw new Error('Sicherheitsabbruch: series.previous.json ist beschädigt.'); }
      if (previous.id !== seriesId || !Array.isArray(previous.books) || previous.books.length > 1
          || previous.books.some(book => !expectedBook || book.id !== expectedBook.id || book.projectId !== expectedBook.projectId
            || book.title !== expectedBook.title || book.directory !== expectedBook.directory)) {
        throw new Error('Die neu angelegte Serie enthält eine unerwartete Sicherung und wurde zur Sicherheit beibehalten.');
      }
    }
    await assertSafeTree(directory);
    await fs.rm(directory, { recursive: true, force: false });
    return null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    return describe(error);
  }
}

async function removeNewSeriesRootBestEffort(root, existedBefore) {
  if (existedBefore) return null;
  try {
    const directory = path.join(root, '.draftbound-series');
    await assertNoSymlinkComponents(directory, { allowMissing: false });
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Sicherheitsabbruch: Serienbibliothek ist kein normaler Ordner.');
    if ((await fs.readdir(directory)).length) return null;
    await fs.rmdir(directory);
    return null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    return describe(error);
  }
}

async function seriesRootAlreadyExists(root) {
  const directory = path.join(root, '.draftbound-series');
  await assertNoSymlinkComponents(directory);
  try {
    const stat = await fs.lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Die Serienbibliothek ist kein sicherer Ordner.');
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function writeJsonAtomic(filename, text) {
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(text, 'utf8');
      await handle.sync();
    } finally { await handle.close(); }
    try { await fs.link(temporary, filename); }
    catch (error) {
      if (error.code === 'EEXIST') throw error;
      await fs.copyFile(temporary, filename, fsConstants.COPYFILE_EXCL);
    }
  } finally { await fs.unlink(temporary).catch(() => {}); }
}

function makeTemplate(template, language) {
  const lang = language || 'de-AT';
  const english = lang === 'en';
  const labels = {
    novel: [english ? 'Chapter 1' : 'Kapitel 1'],
    'short-story': [english ? 'Short Story' : 'Kurzgeschichte'],
    trilogy: english ? ['Book I', 'Book II', 'Book III'] : ['Band I', 'Band II', 'Band III'],
    screenplay: english ? ['Act I', 'Act II', 'Act III'] : ['Akt I', 'Akt II', 'Akt III']
  };
  if (!['novel', 'short-story', 'trilogy', 'screenplay', 'blank'].includes(template)) {
    throw new Error('Unbekannte Vorlage. Verfügbar sind Roman, Kurzgeschichte, Trilogie, Drehbuch und Leeres Projekt.');
  }
  const project = createProject();
  project.language = lang;
  if (template === 'blank') project.chapters = [];
  else if (template === 'novel' || template === 'short-story') {
    const chapter = project.chapters[0];
    chapter.title = labels[template][0];
    chapter.scenes[0].title = english ? 'Scene 1' : 'Szene 1';
    project.chapters = [chapter];
  }
  else {
    project.chapters = labels[template].map((title, index) => {
      const chapter = createProject().chapters[0];
      chapter.title = title;
      chapter.scenes[0].title = english ? `Scene ${index + 1}` : `Szene ${index + 1}`;
      chapter.blocks = chapter.scenes[0].blocks;
      return chapter;
    });
  }
  return project;
}

/**
 * File-backed local multi-project library. It never changes the active editor/server state;
 * callers switch that state only after an explicit selection.
 */
export class ProjectLibrary {
  constructor(root, { idFactory = randomUUID, enforceFullProject = false, projectMemory } = {}) {
    this._projectMemory = projectMemory;
    this._fullStorage = enforceFullProject === true;
    this._root = rootPath(root);
    this._idFactory = idFactory;
    this._tail = Promise.resolve();
    this._listMetadataRoot = null;
    this._listMetadataCache = new Map();
  }

  get root() { return this._root; }

  _enqueue(operation) {
    const result = this._tail.then(operation);
    this._tail = result.catch(() => {});
    return result;
  }

  async _existingRoot() {
    try {
      const checked = await assertNoSymlinkComponents(this._root, { allowMissing: false });
      const stat = await fs.lstat(checked);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Die Projektbibliothek ist kein sicherer Ordner.');
      const real = await fs.realpath(checked);
      if (canonicalForCompare(real) !== canonicalForCompare(checked)) throw new Error('Die Projektbibliothek verweist auf einen anderen Ordner als ausgewählt.');
      return real;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }

  async _resolveManagedDirectory(input, { allowId = true } = {}) {
    if (typeof input !== 'string' || !input || input.includes('\0')) throw new Error('Ungültiger Projektordner.');
    const root = await this._existingRoot();
    if (!root) throw new Error('Die Projektbibliothek wurde nicht gefunden.');
    const isAbsolute = path.isAbsolute(input) || path.win32.isAbsolute(input);
    let candidate;
    if (isAbsolute) candidate = path.resolve(input);
    else {
      if (!allowId || input === '.' || input === '..' || input.includes('/') || input.includes('\\') || input.includes(':')) {
        throw new Error('Ungültige Projekt-ID.');
      }
      if (/[<>:"|?*\x00-\x1f]/.test(input) || /[. ]$/.test(input)) throw new Error('Ungültige Projekt-ID.');
      candidate = path.join(root, input);
    }
    candidate = containedDirectChild(root, candidate);
    await assertNoSymlinkComponents(candidate, { allowMissing: false });
    const real = await fs.realpath(candidate);
    if (canonicalForCompare(path.dirname(real)) !== canonicalForCompare(root)) throw new Error('Der Projektordner liegt außerhalb der Projektbibliothek.');
    const stat = await fs.lstat(real);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Der Projektordner ist kein sicherer Ordner.');
    await assertLibraryCopyVisible(real);
    return real;
  }

  list({ deferOnPressure = false } = {}) {
    return this._enqueue(() => this._listProjects(deferOnPressure));
  }

  ensureRoot() {
    return this._enqueue(() => ensureDirectory(this._root));
  }

  resolveDirectory(id) {
    return this._resolveManagedDirectory(id);
  }

  resolveForEditing(id) {
    return this._enqueue(async () => {
      const directory=await this._resolveManagedDirectory(id);
      await assertSafeTree(directory,{opening:true});
      return {directory};
    });
  }

  // Display snapshots have their own cache. Never authorize a write or an
  // identity lookup using a provisional title, folder fallback or deferred ID.
  displaySnapshot(previous) {
    return this._enqueue(async () => {
      const signatures = new Map();
      const projects = await this._listProjects(true, {previous,signatures});
      return {projects, signatures, entries:new Map(projects.map(entry=>[entry.id,entry]))};
    });
  }

  async displayCurrent(snapshot,id) {
    if (!snapshot?.entries.has(id)) return false;
    try {
      const directory = await this._resolveManagedDirectory(id);
      const stats = await fs.lstat(path.join(directory,'project.json'));
      return snapshot.signatures.get(id) === statSignature(stats) && stats.isFile() && !stats.isSymbolicLink();
    } catch { return false; }
  }

  async displayChapter(snapshot,id) {
    const entry = snapshot.entries.get(id);
    if (!entry?.projectId || (!entry.sectional && !entry.paged) || !await this.displayCurrent(snapshot,id)) return null;
    const maxCatalogBytes = Math.min(4 * 1024 * 1024,this._projectMemory?.catalogLimit() ?? Infinity);
    if (!maxCatalogBytes) return null;
    const result = await readPagedCatalog(entry.directory,{includeFull:true,maxCatalogBytes});
    if (result?.catalog.projectId !== entry.projectId || !await this.displayCurrent(snapshot,id)) return null;
    const first = result.catalog.project.chapters?.[0];
    return typeof first?.title === 'string' ? first.title.slice(0,500) : null;
  }

  async _listProjects(deferOnPressure = false, display = null) {
    const root = await this._existingRoot();
    if (!root) {
      this._listMetadataRoot = null;
      this._listMetadataCache.clear();
      return [];
    }
    const canonicalRoot = canonicalForCompare(root);
    if (canonicalRoot !== this._listMetadataRoot) {
      this._listMetadataRoot = canonicalRoot;
      this._listMetadataCache.clear();
    }
    const entries = await fs.readdir(root, { withFileTypes: true });
    const projects = [];
    const seen = new Set();
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      if (isStagingManuscript(entry.name)) continue;
      const directory = path.join(root, entry.name);
      try { await assertLibraryCopyVisible(directory); }
      catch (error) { if (error.detail?.reason === 'copy-pending') continue; throw error; }
      const projectFile = path.join(directory, 'project.json');
      let fileStat;
      try { fileStat = await fs.lstat(projectFile); }
      catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      const key = canonicalForCompare(directory);
      const signature = statSignature(fileStat);
      seen.add(key);
      if (display) {
        display.signatures.set(entry.name,signature);
        const prior = display.previous?.entries.get(entry.name);
        if (prior && !prior.memoryDeferred &&
            display.previous.signatures.get(entry.name) === signature) {
          projects.push(prior);
          continue;
        }
      }
      const cache = (value, stamps) => {
        this._listMetadataCache.set(key, { signature, stamps, value: { ...value } });
      };
      if (!fileStat.isFile() || fileStat.isSymbolicLink()) {
        const value = { id: entry.name, projectId: null, title: entry.name, directory,
          updatedAt: new Date(fileStat.mtimeMs).toISOString(), version: null,
          loadError: 'Die project.json muss eine normale Datei sein.' };
        cache(value);
        projects.push(value);
        continue;
      }
      const cached = this._listMetadataCache.get(key);
      if (cached?.signature === signature) {
        // lstat above is deliberately repeated even on cache hits so replaced links or
        // non-file entries can never reuse previously validated project metadata.
        try {
          if (cached.stamps) await checkProjectPartStamps(cached.stamps);
          projects.push({ ...cached.value, id: entry.name, directory });
          continue;
        } catch { this._listMetadataCache.delete(key); }
      }
      try {
        const paged = await manuscriptMetadata(directory, fileStat, this._projectMemory);
        if (paged) {
          projects.push(paged);
          this._listMetadataCache.delete(key);
          continue;
        }
        if (display) {
          projects.push({id:entry.name,directory,projectId:null,title:entry.name,folderOnly:true,
            updatedAt:new Date(fileStat.mtimeMs).toISOString()});
          continue;
        }
        const stamps = new Map();
        const state = await projectState(directory, { stamps, admitBytes: this._projectMemory?.check });
        const value = metadata(directory, state);
        projects.push(value);
        if (statSignature(state.stat) === signature) cache(value, state.modular ? stamps : undefined);
        else this._listMetadataCache.delete(key);
      } catch (error) {
        if (error.detail?.reason === 'memory-pressure') {
          // Identity-sensitive operations cannot continue with an incomplete registry.
          if (!deferOnPressure) throw error;
          this._listMetadataCache.delete(key);
          projects.push({ id: entry.name, projectId: null, title: entry.name, directory, memoryDeferred: true,
            deferredBytes:error.detail.requiredBytes,
            updatedAt: new Date(fileStat.mtimeMs).toISOString(), version: null });
          continue;
        }
        const value = { id: entry.name, projectId: null, title: entry.name, directory,
          updatedAt: new Date(fileStat.mtimeMs).toISOString(), version: null, loadError: describe(error),
          ...(error.code === 'E_STORAGE_UNSUPPORTED_VERSION' ? {conversionKind:'future'} : {}) };
        // A missing module can be repaired without touching the root manifest.
        if (error.cacheable) cache(value);
        else this._listMetadataCache.delete(key);
        projects.push(value);
      }
    }
    for (const key of this._listMetadataCache.keys()) if (!seen.has(key)) this._listMetadataCache.delete(key);
    return projects.sort((a, b) => a.title.localeCompare(b.title, 'de') || a.id.localeCompare(b.id, 'en'));
  }

  async _freshProjectId(exclude = []) {
    const used = new Set((await this._listProjects()).map(project => project.projectId).filter(Boolean));
    for (const id of exclude) if (id) used.add(id);
    for (let attempt = 0; attempt < 20; attempt++) {
      const id = randomUUID();
      if (!used.has(id)) return id;
    }
    throw new Error('Für das neue Projekt konnte keine freie Projekt-ID erzeugt werden.');
  }

  open(directoryOrId, { includeRevision = false } = {}) {
    return this._enqueue(async () => {
      const directory = await this._resolveManagedDirectory(directoryOrId);
      await assertSafeTree(directory, { opening: true });
      const state = await projectState(directory, { admitBytes: this._projectMemory?.check });
      const revision = includeRevision ? createHash('sha256').update(state.identity).digest('hex') : undefined;
      return { ...metadata(directory, state), ...(revision ? {revision} : {}),
        state: { version: state.envelope.version, project: state.project } };
    });
  }

  inspectChapters(id) {
    return this._enqueue(async () => {
      const directory = await this._resolveManagedDirectory(id);
      return backendJobs.run('chapter-salvage', { filename:path.join(directory, 'project.json') });
    });
  }

  recoverChapters(id, revision, { english = false } = {}) {
    return this._enqueue(async () => {
      if (typeof revision !== 'string' || !/^[0-9a-f]{96}$/.test(revision)) throw new Error('Ungültiger Projektstand.');
      const directory = await this._resolveManagedDirectory(id);
      const result = await backendJobs.run('chapter-salvage', {
        filename:path.join(directory, 'project.json'), revision, english,
      });
      if (!result || result.revision !== revision) throw new Error('Keine vollständigen Kapitel gefunden.');
      return this._writeNewProject(result.title, result.text, result.projectId);
    });
  }

  listRecovery(directoryOrId) {
    return this._enqueue(async () => {
      const directory = await this._resolveManagedDirectory(directoryOrId);
      const candidates = [];
      const addCandidate = async name => {
        const filename = recoveryCandidatePath(directory, name);
        let stat;
        try { stat = await fs.lstat(filename); }
        catch (error) { if (error.code === 'ENOENT') return; throw error; }
        if (!stat.isFile() || stat.isSymbolicLink()) return;
        try {
          const state = await readStateFile(filename, { admitBytes: this._projectMemory?.check });
          candidates.push({ name, filename, title: state.project.title, version: state.envelope.version,
            updatedAt: new Date(stat.mtimeMs).toISOString() });
        } catch { /* Only complete, validated recovery points should be offered to the user. */ }
      };
      await addCandidate('project.previous.json');
      const backups = path.join(directory, 'backups');
      let backupStat;
      try { backupStat = await fs.lstat(backups); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (backupStat) {
        if (!backupStat.isDirectory() || backupStat.isSymbolicLink()) throw new Error('Der Sicherungsordner ist kein sicherer Ordner.');
        for (const entry of await fs.readdir(backups, { withFileTypes: true })) {
          if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.toLowerCase().endsWith('.json')) continue;
          await addCandidate(`backups/${entry.name}`);
        }
      }
      return candidates.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name, 'de'));
    });
  }

  recoverExisting(directoryOrId, backupName, {beforeConvert, owner, copyHooks} = {}) {
    return this._enqueue(async () => {
      const source = await this._resolveManagedDirectory(directoryOrId);
      const sourceBackup = recoveryCandidatePath(source, backupName);
      await assertNoSymlinkComponents(sourceBackup, { allowMissing: false });
      const selected = await readStateFile(sourceBackup, { admitBytes: this._projectMemory?.check });
      const sourceManifest = await treeManifest(source);
      const root = await ensureDirectory(this._root);
      const sourceBible=selected.project.series?.id ? await new SeriesLibrary(root).exportBible(selected.project.series.id) : undefined;
      const sourceIdentity = [canonicalForCompare(source), backupName, recoveryCopySourceHash(sourceManifest), sourceBible ?? null];
      const previousKey = createHash('sha256').update(JSON.stringify(sourceIdentity)).digest('hex');
      const previousLocation = libraryCopyLocation(root, previousKey, 'recovery');
      if (await hasPendingLibraryCopy(previousLocation)) {
        const historicalSchema = await new SnapshotStore(source).minimumProjectSchema(Math.max(3, selected.project.schemaVersion));
        await resumePendingLibraryCopy(previousLocation, {...safeCopyOptions(), expectedSchema: historicalSchema});
      }
      const sourceKey = selected.envelope.project.schemaVersion === CURRENT_PROJECT_SCHEMA_VERSION ? previousKey :
        createHash('sha256').update(JSON.stringify([...sourceIdentity, CURRENT_PROJECT_SCHEMA_VERSION])).digest('hex');
      const location = libraryCopyLocation(root, sourceKey, 'recovery');
      const copyOptions = safeCopyOptions(selected.project.title);
      const existing = await existingLibraryCopy(location, copyOptions);
      if (existing) return { ...metadata(location.directory, existing), recoveredFrom: backupName, alreadyImported: true };
      const recoveredProjectId = await this._freshProjectId([selected.project.id]);
      const stagingContainer = path.join(root, `.writing-recovery-${randomUUID()}.tmp`);
      const staging = path.join(stagingContainer, 'project');
      try {
        await fs.mkdir(stagingContainer, { recursive: false });
        await copyTree(source, staging, { durable: true });
        const copiedSource = await treeManifest(staging);
        if (!sameManifest(sourceManifest, copiedSource)) throw new Error('Die Wiederherstellungskopie stimmt nicht mit dem beschädigten Original überein.');

        const stagedBackupPath = recoveryCandidatePath(staging, backupName);
        await assertNoSymlinkComponents(stagedBackupPath, { allowMissing: false });
        const stagedBackup = await readStateFile(stagedBackupPath, { admitBytes: this._projectMemory?.check });
        if (stagedBackup.identity !== selected.identity) throw new Error('Die ausgewählte Sicherung wurde während der Wiederherstellung geändert.');
        const originalProjectPath = path.join(staging, 'project.json');
        const original = copiedSource.manifest.find(file => file.path === 'project.json');
        if (original) {
          if (original.type !== 'file') throw new Error('Die beschädigte project.json ist keine normale Datei.');
          const preserved = path.join(staging, `project.recovery-source-${original.sha256}.json`);
          let evidence;
          try { evidence = await readConversionFile(originalProjectPath, { copyTo: preserved }); }
          catch (error) {
            if (error.code !== 'EEXIST') throw error;
            evidence = await readConversionFile(preserved);
          }
          if (evidence.size !== original.size || evidence.sha256 !== original.sha256) {
            throw new Error('Der gesicherte ursprüngliche Projektstand stimmt nicht mit der beschädigten project.json überein.');
          }
        }

        let recoveredProject = structuredClone(stagedBackup.project);
        let accepted;
        if (!beforeConvert && stagedBackup.envelope.project.schemaVersion < CURRENT_PROJECT_SCHEMA_VERSION) {
          throw Object.assign(new Error('Bestätige die Konvertierung des früheren Projektstands in der Projektbibliothek.'), {code:'E_STORAGE_CONFLICT'});
        }
        if (beforeConvert) {
          // Present the selected original revision with its historical store. Only this
          // unpublished staging copy can be changed before the recovery is accepted.
          await fs.copyFile(stagedBackupPath, originalProjectPath);
          accepted = await beforeConvert({directory:staging,libraryRoot:root,logicalBookDirectory:source});
          if (!accepted) return null;
          const sourceSchema = stagedBackup.envelope.project.schemaVersion;
          if (sourceSchema < CURRENT_PROJECT_SCHEMA_VERSION || this._fullStorage && accepted !== true) {
            if (!Number.isSafeInteger(accepted.targetSchema) || accepted.targetSchema !== CURRENT_PROJECT_SCHEMA_VERSION ||
                accepted.sourceSchema !== sourceSchema || typeof accepted.checkpointId !== 'string' ||
                typeof accepted.backupRoot !== 'string' || !path.isAbsolute(accepted.backupRoot)) {
              throw Object.assign(new Error('Die Wiederherstellung benötigt eine bestätigte Sicherung vor der Konvertierung.'), {code:'E_STORAGE_CONFLICT'});
            }
            const checkpoint = await verifyConversionCheckpoint({ backupRoot: accepted.backupRoot, id: accepted.checkpointId });
            const inspected = await inspectConversion({ directory: staging, libraryRoot: root, includeInventory: true, enforceFullProject: this._fullStorage });
            const expectedCheckpointIdentity = bookConversionIdentity(source, inspected.seriesDirectory, inspected.contentIdentity);
            if (checkpoint.projectId !== stagedBackup.project.id || checkpoint.sourceSchema !== sourceSchema ||
                checkpoint.targetSchema !== accepted.targetSchema ||
                inspected.sourceSchema !== sourceSchema || inspected.targetSchema !== accepted.targetSchema ||
                (accepted.planIdentity !== undefined && inspected.identity !== accepted.planIdentity) ||
                checkpoint.identity !== expectedCheckpointIdentity ||
                (accepted.checkpointIdentity !== undefined && checkpoint.identity !== accepted.checkpointIdentity)) {
              throw Object.assign(new Error('Die Sicherung vor der Konvertierung passt nicht zur Wiederherstellung.'), {code:'E_STORAGE_CONFLICT'});
            }
            await upgradeStagedProject(staging, { sourceSchema, targetSchema: accepted.targetSchema, owner, enforceFullProject:this._fullStorage });
            recoveredProject = (await projectState(staging)).project;
          }
        }
        await protectCopiedSnapshots(staging, recoveredProject);
        if (accepted?.targetSchema !== undefined && recoveredProject.schemaVersion !== accepted.targetSchema) {
          throw Object.assign(new Error('Das wiederhergestellte Projektformat entspricht nicht der bestätigten Konvertierung.'), {code:'E_STORAGE_CONFLICT'});
        }
        recoveredProject.id = recoveredProjectId;
        const newSeries = sourceBible ? newCopySeries(sourceBible, location.directory, recoveredProject) : undefined;
        recoveredProject = await backendJobs.run('project-validate', { project: recoveredProject });
        const recoveredEnvelope = { version: stagedBackup.envelope.version, project: recoveredProject };
        const text = await serializeProjectFile(recoveredEnvelope);
        const needsModules = this._fullStorage || stagedBackup.modular || Buffer.byteLength(text) > SINGLE_FILE_PROJECT_BYTES;
        await isolateDamagedModules(staging, original, copiedSource.manifest, needsModules);
        await preserveSectionHistory(staging, copiedSource.manifest);
        await writeFileAtomic(originalProjectPath, await stagedProjectText(staging, text, needsModules, this._fullStorage));
        await projectState(staging);
        const sourceAfter = await treeManifest(source);
        if (!sameManifest(sourceManifest, sourceAfter)) throw new Error('Das beschädigte Original wurde während der Wiederherstellung geändert; es bleibt unverändert.');
        if (sourceBible) {
          const current = await new SeriesLibrary(root).exportBible(selected.project.series.id);
          if (JSON.stringify(current) !== JSON.stringify(sourceBible)) throw new Error('Die Serienwelt wurde während der Wiederherstellung geändert.');
        }
        const { state, alreadyImported } = await publishLibraryCopy(location, { ...copyOptions, staging,
          projectId: recoveredProjectId, series: newSeries, hooks: copyHooks });
        return { ...metadata(location.directory, state), recoveredFrom: backupName, alreadyImported };
      } finally {
        await removeTreeBestEffort(stagingContainer);
      }
    });
  }

  create({ title, template = 'novel', language, trim, paragraphMode, writingMode, modular = false } = {}) {
    return this._enqueue(async () => {
      const name = normalizeProjectTitle(title);
      const lang = safeLanguage(language);
      if (typeof template !== 'string') throw new Error('Die Vorlage muss als Vorlagenname angegeben werden.');
      const project = makeTemplate(template, lang);
      if (writingMode !== undefined) {
        if (!['book', 'chapter', 'scenes'].includes(writingMode)) throw new Error('Ungültiger Schreibmodus.');
        project.writingMode = writingMode;
      }
      if (trim !== undefined) {
        if (!['a4', 'a5', 'paperback'].includes(trim)) throw new Error('Ungültiges Dokumentlayout.');
        project.trim = trim;
      }
      if (paragraphMode !== undefined && !['book', 'normal'].includes(paragraphMode)) {
        throw new Error('Ungültiger Absatzmodus.');
      }
      if (paragraphMode === 'normal' || (paragraphMode === undefined && trim === 'a4')) {
        project.editorSettings = {
          ...project.editorSettings,
          fontSize: 12, textWidth: 160, lineHeight: 1.5,
          paragraphMode: 'normal', paragraphSpacing: 6, firstLineIndent: 0,
        };
      }
      project.title = name;
      if (lang) project.language = lang;
      const valid = await backendJobs.run('project-validate', { project });
      return this._writeNewProject(name, await serializeProjectFile({ version:0, project:valid }), valid.id, modular);
    });
  }

  async _writeNewProject(name, text, expectedId, modular = false) {
    const root = await ensureDirectory(this._root);
    const prefix = projectFolderPrefix(name);
    let directory;
    for (let attempt = 0; attempt < 20; attempt++) {
      directory = path.join(root, `${prefix}-${tokenFrom(this._idFactory)}`);
      try { await fs.mkdir(directory, { recursive:false }); break; }
      catch (error) { if (error.code !== 'EEXIST' || attempt === 19) throw error; }
    }
    try {
      text = await stagedProjectText(directory, text, modular, this._fullStorage);
      await writeJsonAtomic(path.join(directory, 'project.json'), text);
      const state = await projectState(directory);
      if (state.identity !== text || state.project.id !== expectedId) throw new Error('Die neue Projektdatei hat sich geändert.');
      return metadata(directory, state);
    } catch (error) {
      // Remove only an empty directory we created. Never delete an externally changed file.
      await fs.rmdir(directory).catch(() => {});
      throw error;
    }
  }

  resumePendingConversionCopy(key, expectedSchema) {
    return this._enqueue(() => resumePendingLibraryCopy(libraryCopyLocation(this._root, key), {
      ...safeCopyOptions(), expectedSchema,
    }));
  }

  importExisting(sourceDirectory, { title, seriesBible, recoveryCopyKey: recoveryCopyKeyInput, conversionCopyKey, conversionCopyHooks, expectedReadyRevision } = {}) {
    return this._enqueue(async () => {
      const source = rootPath(sourceDirectory);
      await assertNoSymlinkComponents(source, { allowMissing: false });
      const sourceStat = await fs.lstat(source);
      if (!sourceStat.isDirectory() || sourceStat.isSymbolicLink()) throw new Error('Die Importquelle muss ein normaler Projektordner sein.');
      const destinationRoot = await ensureDirectory(this._root);
      if (pathsOverlap(source, destinationRoot)) throw new Error('Importquelle und Projektbibliothek dürfen sich nicht überschneiden.');
      const sourceReal = await fs.realpath(source);
      const sourceState = await projectState(sourceReal, { admitBytes: this._projectMemory?.check });
      const sourceManifest = await treeManifest(sourceReal);
      if (sourceState.identity !== (await readProjectFile(path.join(sourceReal, 'project.json'), undefined,
        { admitBytes: this._projectMemory?.check })).identity) {
        throw new Error('Die Importquelle wurde während der Prüfung geändert; das Original bleibt unverändert.');
      }
      const targetTitle = title === undefined ? sourceState.project.title : normalizeProjectTitle(title);
      if (conversionCopyKey !== undefined && recoveryCopyKeyInput !== undefined) throw new Error('Ungültiger Kopierauftrag.');
      const location = conversionCopyKey === undefined ? null : libraryCopyLocation(destinationRoot, conversionCopyKey);
      const copyOptions = location ? safeCopyOptions(targetTitle) : null;
      if (recoveryCopyKeyInput !== undefined && (typeof recoveryCopyKeyInput !== 'string' || !/^[0-9a-f]{64}$/.test(recoveryCopyKeyInput))) {
        throw new Error('Die Wiederherstellungsidentität des Imports ist ungültig.');
      }
      const sourceHash = recoveryCopyKeyInput ? recoveryCopySourceHash(sourceManifest) : null;
      const effectiveRecoveryCopyKey = recoveryCopyKeyInput ? recoveryCopyIdentity(recoveryCopyKeyInput, sourceHash) : null;
      // BKR-N1: an explicit saved world (checked by the caller) is the source of a series-bound import; the parent folder is only the
      // fallback of imports without an explicit world. An explicit world that belongs to another series is refused.
      if (seriesBible !== undefined && !sourceState.project.series?.id) throw new Error('Die Serienbibel passt zu keinem Serienbezug dieser Quelle.');
      const sourceBible = sourceState.project.series?.id
        ? (seriesBible !== undefined
          ? await explicitSeriesBible(seriesBible, sourceState.project.series.id)
          : await new SeriesLibrary(path.dirname(sourceReal)).exportBible(sourceState.project.series.id))
        : undefined;
      if (effectiveRecoveryCopyKey) {
        const existing = await findRecoveryCopy(destinationRoot, effectiveRecoveryCopyKey, recoveryCopyKeyInput, sourceHash, targetTitle);
        if (existing) return existing;
      }
      if (location) {
        const existing = await existingLibraryCopy(location, copyOptions);
        if (existing) return { ...metadata(location.directory, existing), conversionCopyKey, alreadyImported: true };
      }
      const importedProjectId = await this._freshProjectId([sourceState.project.id]);
      const destinationSeries = sourceBible && !location ? new SeriesLibrary(destinationRoot) : null;
      const destinationSeriesRootExisted = destinationSeries ? await seriesRootAlreadyExists(destinationRoot) : undefined;
      const stagingContainer = path.join(destinationRoot, `.writing-import-${randomUUID()}.tmp`);
      const staging = path.join(stagingContainer, 'project');
      let directory;
      let destinationCreated = false;
      let createdSeriesId;
      try {
        await fs.mkdir(stagingContainer, { recursive: false });
        await copyTree(sourceReal, staging, { durable: Boolean(location) });
        const copiedManifest = await treeManifest(staging);
        if (!sameManifest(sourceManifest, copiedManifest)) throw new Error('Die Importkopie stimmt nicht mit der Originaldatei überein.');
        if (expectedReadyRevision !== undefined) {
          const {inspectConversion}=await import('./storage/conversion-inspect.mjs');
          const inspected=await inspectConversion({directory:staging,libraryRoot:path.dirname(sourceReal),enforceFullProject:this._fullStorage});
          if (inspected.kind!=='ready' || expectedReadyRevision!==true && inspected.projectSha256!==expectedReadyRevision) {
            throw Object.assign(new Error('Die Importquelle wurde geändert. Prüfe das Projekt erneut.'),{code:'E_STORAGE_CONFLICT'});
          }
        }
        const copiedState = await projectState(staging, { admitBytes: this._projectMemory?.check });
        const projectFile = path.join(staging, 'project.json');
        // The import assigns a new book ID. Keep the original before migration or compaction changes its bytes.
        const sourceVersion = copiedState.envelope.project.schemaVersion;
        if (sourceVersion < PURE_MIGRATION_TARGET || (sourceVersion === 2 && copiedState.stat.size > SINGLE_FILE_PROJECT_BYTES)) {
          const original = copiedManifest.manifest.find(entry => entry.path === 'project.json');
          await preserveMigrationFile(projectFile, undefined, { sourceVersion, expectedSha256: original.sha256 });
        }
        await preserveSectionHistory(staging, copiedManifest.manifest);
        // Current validated payloads may carry extensions outside the editor model.
        // Rebind only identity, title and series in the raw copy. Validate it again before publication.
        const preserveRaw = this._fullStorage && sourceVersion === CURRENT_PROJECT_SCHEMA_VERSION;
        const importedProject = preserveRaw ? copiedState.envelope.project : copiedState.project;
        await protectCopiedSnapshots(staging, importedProject);
        importedProject.title = targetTitle;
        importedProject.id = importedProjectId;
        const newSeries = sourceBible && location ? newCopySeries(sourceBible, location.directory, importedProject) : undefined;
        if (destinationSeries) {
          const importedSeries = await destinationSeries.createFromBible(sourceBible);
          createdSeriesId = importedSeries.id;
          rebindProjectSeries(importedProject, importedSeries.id);
        }
        const validated = await backendJobs.run('project-validate', { project: importedProject });
        copiedState.envelope.project = preserveRaw ? importedProject : validated;
        const targetFile = path.join(staging, 'project.json');
        const bytes = await stagedProjectText(staging, await serializeProjectFile(copiedState.envelope), copiedState.modular, this._fullStorage);
        if (location) await writeFileAtomic(targetFile, bytes);
        else await fs.writeFile(targetFile, bytes, { flag: 'w' });
        const sourceAfter = await treeManifest(sourceReal);
        if (!sameManifest(sourceManifest, sourceAfter)) throw new Error('Die Importquelle wurde während des Kopiervorgangs geändert; das Original bleibt unverändert.');
        if (location) {
          const { state, alreadyImported } = await publishLibraryCopy(location, { ...copyOptions, staging,
            projectId: importedProjectId, series: newSeries, hooks: conversionCopyHooks });
          const stagingCleanup = await removeTreeBestEffort(stagingContainer);
          return { ...metadata(location.directory, state), conversionCopyKey, alreadyImported,
            ...(stagingCleanup ? { cleanupPending: true, stagingDirectory: stagingContainer, cleanupMessage: stagingCleanup } : {}) };
        }
        const finalManifest = await treeManifest(staging);
        directory = await createProjectDirectory(destinationRoot, targetTitle, this._idFactory);
        destinationCreated = true;
        await copyTree(staging, directory, { destinationExists: true });
        const actual = await treeManifest(directory);
        if (!sameManifest(finalManifest, actual)) throw new Error('Die Importkopie stimmt nicht mit der Quelle überein.');
        if (createdSeriesId) await destinationSeries.addBook(createdSeriesId, seriesBookRecord(directory, copiedState.envelope.project));
        const imported = metadata(directory, await projectState(directory));
        if (effectiveRecoveryCopyKey) {
          await writeRecoveryCopyMarker(directory, {
            format: 'draftbound-recovery-copy', version: 1, key: effectiveRecoveryCopyKey,
            sourceKey: recoveryCopyKeyInput, sourceHash, projectId: imported.projectId,
            targetTitle, seriesId: imported.seriesId ?? null, targetHash: recoveryCopySourceHash(finalManifest),
          });
          imported.recoveryCopyKey = effectiveRecoveryCopyKey;
        }
        const stagingCleanup = await removeTreeBestEffort(stagingContainer);
        return stagingCleanup
          ? { ...imported, cleanupPending: true, stagingDirectory: stagingContainer, cleanupMessage: stagingCleanup }
          : imported;
      } catch (error) {
        if (location) {
          await removeTreeBestEffort(stagingContainer);
          throw error;
        }
        const cleanupErrors = [];
        if (destinationCreated) {
          const cleanup = await removeTreeBestEffort(directory);
          if (cleanup) cleanupErrors.push(`${directory}: ${cleanup}`);
        }
        const cleanup = await removeCreatedSeriesBestEffort(destinationRoot, createdSeriesId,
          directory ? seriesBookRecord(directory, { ...sourceState.project, id: importedProjectId, title: targetTitle }) : null);
        if (cleanup) cleanupErrors.push(`${path.join(destinationRoot, '.draftbound-series', createdSeriesId)}: ${cleanup}`);
        const seriesRootCleanup = sourceBible ? await removeNewSeriesRootBestEffort(destinationRoot, destinationSeriesRootExisted) : null;
        if (seriesRootCleanup) cleanupErrors.push(`${path.join(destinationRoot, '.draftbound-series')}: ${seriesRootCleanup}`);
        const stagingCleanup = await removeTreeBestEffort(stagingContainer);
        if (stagingCleanup) cleanupErrors.push(`${stagingContainer}: ${stagingCleanup}`);
        throw new Error(`${describe(error)}${cleanupErrors.length ? ` Unvollständige Importdaten blieben erhalten: ${cleanupErrors.join('; ')}` : ''}`);
      }
    });
  }

  importArchive(bytes, { title, preview, sourceFile } = {}) {
    return this._enqueue(async () => {
      // Validate first so a bad archive cannot create the library root. Desktop passes
      // its already-validated preview; archive-extract verifies it against the selected source.
      const archiveInput = sourceFile === undefined ? { bytes } : { sourceFile };
      const checkedPreview = preview === undefined ? await backendJobs.run('archive-preview', archiveInput) : preview;
      if (!checkedPreview || typeof checkedPreview.title !== 'string' || !checkedPreview.manifest) {
        throw new Error('Das Archiv konnte nicht sicher vorgeprüft werden.');
      }
      const targetTitle = title === undefined ? checkedPreview.title : normalizeProjectTitle(title);
      const destinationRoot = await ensureDirectory(this._root);
      const stagingContainer = path.join(destinationRoot, `.writing-import-${randomUUID()}.tmp`);
      const staging = path.join(stagingContainer, 'project');
      let directory;
      let destinationCreated = false;
      let createdSeriesId;
      let importedProject;
      let archived, destinationSeries, destinationSeriesRootExisted;
      try {
        await fs.mkdir(stagingContainer, { recursive: false });
        await fs.mkdir(staging, { recursive: false });
        // The worker validates the complete archive, writes attachments into this
        // fresh directory, and returns only project metadata rather than attachment bytes.
        archived = await backendJobs.run('archive-extract', { ...archiveInput, directory: staging, preview: checkedPreview });
        if (archived.seriesBible) {
          destinationSeriesRootExisted = await seriesRootAlreadyExists(destinationRoot);
          destinationSeries = new SeriesLibrary(destinationRoot);
        }
        const importedProjectId = await this._freshProjectId([archived.project.id]);
        importedProject = structuredClone(archived.project);
        importedProject.title = targetTitle;
        importedProject.id = importedProjectId;
        if (archived.seriesBible) {
          const importedSeries = await destinationSeries.createFromBible(archived.seriesBible);
          createdSeriesId = importedSeries.id;
          rebindProjectSeries(importedProject, importedSeries.id);
        }
        importedProject = await backendJobs.run('project-validate', { project: importedProject });
        await writeJsonAtomic(path.join(staging, 'project.json'), await stagedProjectText(staging, await serializeProjectFile({ version: 0, project: importedProject }), false, this._fullStorage));
        const stagedManifest = await treeManifest(staging);
        directory = await createProjectDirectory(destinationRoot, targetTitle, this._idFactory, { asciiOnly: Boolean(createdSeriesId) });
        destinationCreated = true;
        await copyTree(staging, directory, { destinationExists: true });
        if (!sameManifest(stagedManifest, await treeManifest(directory))) throw new Error('Die importierte Projektkopie konnte nicht vollständig verifiziert werden.');
        if (createdSeriesId) await destinationSeries.addBook(createdSeriesId, seriesBookRecord(directory, importedProject));
        const imported = metadata(directory, await projectState(directory));
        const stagingCleanup = await removeTreeBestEffort(stagingContainer);
        return stagingCleanup
          ? { ...imported, cleanupPending: true, stagingDirectory: stagingContainer, cleanupMessage: stagingCleanup }
          : imported;
      } catch (error) {
        const cleanupErrors = [];
        if (destinationCreated) {
          const cleanup = await removeTreeBestEffort(directory);
          if (cleanup) cleanupErrors.push(`${directory}: ${cleanup}`);
        }
        const cleanup = await removeCreatedSeriesBestEffort(destinationRoot, createdSeriesId,
          directory && importedProject ? seriesBookRecord(directory, importedProject) : null);
        if (cleanup) cleanupErrors.push(`${path.join(destinationRoot, '.draftbound-series', createdSeriesId)}: ${cleanup}`);
        const seriesRootCleanup = archived?.seriesBible && typeof destinationSeriesRootExisted === 'boolean'
          ? await removeNewSeriesRootBestEffort(destinationRoot, destinationSeriesRootExisted) : null;
        if (seriesRootCleanup) cleanupErrors.push(`${path.join(destinationRoot, '.draftbound-series')}: ${seriesRootCleanup}`);
        const stagingCleanup = await removeTreeBestEffort(stagingContainer);
        if (stagingCleanup) cleanupErrors.push(`${stagingContainer}: ${stagingCleanup}`);
        throw new Error(`${describe(error)}${cleanupErrors.length ? ` Unvollständige Importdaten blieben erhalten: ${cleanupErrors.join('; ')}` : ''}`);
      }
    });
  }

  relocate(newRoot, { moveProjects = false } = {}) {
    return this._enqueue(async () => {
      if (typeof moveProjects !== 'boolean') throw new Error('moveProjects muss true oder false sein.');
      const targetLexical = rootPath(newRoot);
      const sourceRoot = await this._existingRoot();
      if (!sourceRoot) {
        if (moveProjects) throw new Error('Die bisherige Projektbibliothek wurde nicht gefunden.');
        const targetExists = await this._existingRootAt(targetLexical);
        return { sourceRoot: this._root, root: targetLexical, moved: false, projects: targetExists ? await listAtRoot(targetExists) : [] };
      }
      await assertNoSymlinkComponents(targetLexical);
      const targetResolved = await resolveFuturePath(targetLexical);
      if (pathsOverlap(sourceRoot, targetResolved)) throw new Error('Alter und neuer Bibliotheksordner dürfen sich nicht überschneiden.');
      if (!moveProjects) {
        const targetExists = await this._existingRootAt(targetLexical);
        return { sourceRoot, root: targetExists || targetLexical, moved: false,
          projects: targetExists ? await listAtRoot(targetExists) : [] };
      }
      await assertNoPendingLibraryConversions(sourceRoot);
      const sourceProjects = await this._listProjects();
      const invalid = sourceProjects.find(project => project.loadError);
      if (invalid) throw new Error(`Projekt „${invalid.title}“ kann nicht sicher verschoben werden: ${invalid.loadError}`);
      const target = await ensureDirectory(targetLexical);
      if (canonicalForCompare(target) !== canonicalForCompare(targetResolved)) throw new Error('Der neue Speicherordner änderte sich während der Prüfung.');

      const plan = [];
      const plannedNames = new Set();
      for (const project of sourceProjects) {
        const source = await this._resolveManagedDirectory(project.directory);
        const state = project.paged ? (await openPagedProject(source))?.catalog : await projectState(source);
        if (!state || state.project.id !== project.projectId) throw new Error('Das Projekt wurde inzwischen geändert.');
        const sourceManifest = await treeManifest(source);
        if ((project.paged || project.unified) && sourceManifest.manifest.some(item => item.path === '.draftbound-writer.lock')) {
          throw Object.assign(new Error('Das Manuskript ist noch geöffnet.'), {code:'E_STORAGE_BUSY'});
        }
        const basename = path.basename(source);
        const candidateName = safeManagedFolderName(basename) ? basename : `${projectFolderPrefix(state.project.title)}-${tokenFrom(this._idFactory)}`;
        const folded = process.platform === 'win32' ? candidateName.toLocaleLowerCase('en-US') : candidateName;
        if (plannedNames.has(folded)) throw new Error(`Doppelte Projektordner-ID in der Bibliothek: ${candidateName}`);
        plannedNames.add(folded);
        const destination = path.join(target, candidateName);
        try { await fs.lstat(destination); throw new Error(`Der Zielordner „${candidateName}“ ist bereits belegt; es wurde nichts verschoben.`); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        plan.push({ id: candidateName, source, destination, project, sourceManifest });
      }

      // Shared series data lives beside the project folders and must move in the same verified transaction.
      const sourceSeriesDirectory = path.join(sourceRoot, '.draftbound-series');
      let sourceSeriesStat;
      try { sourceSeriesStat = await fs.lstat(sourceSeriesDirectory); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (sourceSeriesStat) {
        if (sourceSeriesStat.isSymbolicLink() || !sourceSeriesStat.isDirectory()) {
          throw new Error('Die Serienbibliothek ist kein sicherer Ordner.');
        }
        await assertNoSymlinkComponents(sourceSeriesDirectory, { allowMissing: false });
        const destination = path.join(target, '.draftbound-series');
        try {
          await fs.lstat(destination);
          throw new Error('Der Zielordner „.draftbound-series“ ist bereits belegt; es wurde nichts verschoben.');
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        plan.push({ id: '.draftbound-series', source: sourceSeriesDirectory, destination,
          sourceManifest: await treeManifest(sourceSeriesDirectory), label: 'Serienbibliothek' });
      }

      const stageRoot = path.join(target, `.writing-relocate-${randomUUID()}.tmp`);
      const quarantine = path.join(sourceRoot, `.writing-quarantine-${randomUUID()}`);
      const staged = [];
      const committed = [];
      let stageCreated = false;
      let sourceMutationStarted = false;
      try {
        await fs.mkdir(stageRoot, { recursive: false });
        stageCreated = true;
        for (let index = 0; index < plan.length; index++) {
          const item = plan[index];
          const stage = path.join(stageRoot, String(index));
          await copyTree(item.source, stage);
          const copied = await treeManifest(stage);
          const label = item.project?.title ?? item.label ?? item.id;
          if (!sameManifest(item.sourceManifest, copied)) throw new Error(`„${label}“ wurde beim Kopieren nicht vollständig verifiziert.`);
          const latestSource = await treeManifest(item.source);
          if (!sameManifest(item.sourceManifest, latestSource)) throw new Error(`„${label}“ wurde während des Verschiebens geändert; das Original bleibt erhalten.`);
          staged.push({ ...item, stage, copied });
        }
        await assertNoPendingLibraryConversions(sourceRoot);
        for (const item of staged) {
          try { await fs.mkdir(item.destination, { recursive: false }); }
          catch (error) {
            if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY') throw new Error(`Der Zielordner „${item.id}“ ist bereits belegt; es wurde nichts verschoben.`);
            throw error;
          }
          committed.push(item);
          await copyTree(item.stage, item.destination, { destinationExists: true });
          const actual = await treeManifest(item.destination);
          if (!sameManifest(item.copied, actual)) throw new Error(`Die Zielkopie „${item.id}“ stimmt nicht mit der Quelle überein.`);
        }
        for (const item of plan) {
          const latestSource = await treeManifest(item.source);
          const label = item.project?.title ?? item.label ?? item.id;
          if (!sameManifest(item.sourceManifest, latestSource)) throw new Error(`„${label}“ wurde vor dem Verschieben geändert; die Originale bleiben erhalten.`);
        }
        await assertNoPendingLibraryConversions(sourceRoot);
        await fs.mkdir(quarantine, { recursive: false });
        const quarantined = [];
        sourceMutationStarted = true;
        try {
          for (const item of plan) {
            const parked = path.join(quarantine, item.id);
            await fs.rename(item.source, parked);
            quarantined.push({ ...item, parked });
          }
        } catch (moveError) {
          const restoreErrors = [];
          for (const item of quarantined.reverse()) {
            try { await fs.rename(item.parked, item.source); }
            catch (error) { restoreErrors.push(`${item.source}: ${describe(error)}`); }
          }
          if (restoreErrors.length) {
            throw new Error(`Das Verschieben wurde unterbrochen. Die vollständige Zielkopie und die nicht zurücksetzbaren Originale bleiben erhalten. Wiederherstellung: ${restoreErrors.join('; ')}. Quarantäne: ${quarantine}`);
          }
          const cleanupErrors = [];
          for (const item of committed) {
            const cleanup = await removeTreeBestEffort(item.destination);
            if (cleanup) cleanupErrors.push(`${item.destination}: ${cleanup}`);
          }
          await removeTreeBestEffort(quarantine);
          throw new Error(`Originale wurden zurückgestellt; die Verschiebung ist fehlgeschlagen: ${describe(moveError)}${cleanupErrors.length ? `. Verifizierte Zielkopien zur Sicherheit belassen: ${cleanupErrors.join('; ')}` : ''}`);
        }

        let cleanupPending = false;
        let quarantineDirectory;
        let quarantineProblem;
        try {
          for (const item of plan) {
            const manifest = await treeManifest(path.join(quarantine, item.id));
            if (!sameManifest(item.sourceManifest, manifest)) {
              quarantineProblem = new Error(`Das Original „${item.project?.title ?? item.label ?? item.id}“ änderte sich beim Verschieben.`);
              break;
            }
          }
        } catch (error) { quarantineProblem = error; }
        if (quarantineProblem) {
          const restoreErrors = [];
          for (const item of [...plan].reverse()) {
            const parked = path.join(quarantine, item.id);
            try {
              await fs.lstat(parked);
              await fs.rename(parked, item.source);
            } catch (error) {
              if (error.code !== 'ENOENT') restoreErrors.push(`${item.source}: ${describe(error)}`);
            }
          }
          if (restoreErrors.length) throw new Error(`Das Original konnte nach einer Verschiebungsprüfung nicht vollständig zurückgestellt werden. Zielkopien und Wiederherstellungsdaten bleiben erhalten. ${restoreErrors.join('; ')}. Quarantäne: ${quarantine}`);
          const cleanupErrors = [];
          for (const item of committed) {
            const cleanup = await removeTreeBestEffort(item.destination);
            if (cleanup) cleanupErrors.push(`${item.destination}: ${cleanup}`);
          }
          await removeTreeBestEffort(quarantine);
          throw new Error(`Verschiebung abgebrochen; die Originale wurden zurückgestellt: ${describe(quarantineProblem)}${cleanupErrors.length ? `. Zielkopien zur Sicherheit belassen: ${cleanupErrors.join('; ')}` : ''}`);
        }
        const quarantineCleanup = await removeTreeBestEffort(quarantine);
        if (quarantineCleanup) {
          cleanupPending = true;
          quarantineDirectory = quarantine;
        }
        if (stageCreated) {
          const stageCleanup = await removeTreeBestEffort(stageRoot);
          if (stageCleanup) { cleanupPending = true; quarantineDirectory ||= stageRoot; }
        }
        this._root = target;
        return { sourceRoot, root: target, moved: true,
          projects: plan.filter(item => item.project).map(item => ({ id: item.id, projectId: item.project.projectId, title: item.project.title,
            fromDirectory: item.source, directory: item.destination })),
          ...(sourceSeriesStat ? { seriesDirectory: { fromDirectory: sourceSeriesDirectory, directory: path.join(target, '.draftbound-series') } } : {}),
          ...(cleanupPending ? { cleanupPending: true, quarantineDirectory } : {}) };
      } catch (error) {
        if (stageCreated) await removeTreeBestEffort(stageRoot);
        // Before source renames, remove duplicate copies only after proving every original is still intact.
        if (!sourceMutationStarted && committed.length) {
          let originalsIntact = true;
          for (const item of plan) {
            try {
              if (!sameManifest(item.sourceManifest, await treeManifest(item.source))) originalsIntact = false;
            } catch { originalsIntact = false; }
          }
          if (originalsIntact) {
            const cleanupErrors = [];
            for (const item of committed) {
              const cleanup = await removeTreeBestEffort(item.destination);
              if (cleanup) cleanupErrors.push(`${item.destination}: ${cleanup}`);
            }
            if (cleanupErrors.length) throw new Error(`${describe(error)} Verifizierte Kopien verblieben unter: ${cleanupErrors.join('; ')}`);
          }
        }
        throw error;
      }
    });
  }

  async _existingRootAt(root) {
    try {
      await assertNoSymlinkComponents(root, { allowMissing: false });
      const stat = await fs.lstat(root);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Der ausgewählte Speicherort ist kein sicherer Ordner.');
      const real = await fs.realpath(root);
      if (canonicalForCompare(real) !== canonicalForCompare(root)) throw new Error('Der ausgewählte Speicherort verweist auf einen anderen Ordner.');
      return real;
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }

  writeBackup(projectDirectory, label = 'manual') {
    return this._enqueue(async () => {
      const directory = await this._resolveManagedDirectory(projectDirectory);
      await assertSafeTree(directory);
      const { envelope } = await projectState(directory, { admitBytes: this._projectMemory?.check });
      const backups = path.join(directory, 'backups');
      try {
        await fs.mkdir(backups, { recursive: false });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      const backupStat = await fs.lstat(backups);
      if (!backupStat.isDirectory() || backupStat.isSymbolicLink()) throw new Error('Der Sicherungsordner ist kein sicherer Ordner.');
      const safeLabel = typeof label === 'string' ? label.slice(0, 100) : 'manual';
      const backup = await serializeProjectBackup(envelope, safeLabel);
      const name = `${fileTimestamp()}-${this._idFactory()}.json`;
      if (!MANAGED_BACKUP.test(name)) throw new Error('Der Sicherungsname ist ungültig.');
      const filename = path.join(backups, name);
      await writeJsonAtomic(filename, backup);
      const candidates = (await fs.readdir(backups, { withFileTypes: true }))
        .filter(entry => entry.isFile() && MANAGED_BACKUP.test(entry.name))
        .map(entry => entry.name).sort();
      for (const old of candidates.slice(0, Math.max(0, candidates.length - BACKUP_LIMIT))) {
        await fs.unlink(path.join(backups, old));
      }
      return { name, path: filename };
    });
  }
}

async function resolveFuturePath(input) {
  const absolute = path.resolve(input);
  await assertNoSymlinkComponents(absolute);
  let current = absolute;
  const suffix = [];
  while (true) {
    try {
      const real = await fs.realpath(current);
      return path.resolve(real, ...suffix.reverse());
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(current);
      if (parent === current) throw error;
      suffix.push(path.basename(current));
      current = parent;
    }
  }
}

async function listAtRoot(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (isStagingManuscript(entry.name)) continue;
    const directory = path.join(root, entry.name);
    const filename = path.join(directory, 'project.json');
    let stat;
    try { stat = await fs.lstat(filename); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    try { projects.push(await manuscriptMetadata(directory, stat) ?? metadata(directory, await projectState(directory))); }
    catch (error) { projects.push({ id: entry.name, projectId: null, title: entry.name, directory, updatedAt: new Date(stat.mtimeMs).toISOString(), version: null, loadError: describe(error) }); }
  }
  return projects.sort((a, b) => a.title.localeCompare(b.title, 'de') || a.id.localeCompare(b.id, 'en'));
}

