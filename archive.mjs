import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { hasConflictingManuscriptViews, validateProject } from './project.mjs';
import { checkProjectCapacity, decodeProjectText, isProjectCapacityError, projectCapacityBytes } from './storage/project-capacity.mjs';
import { projectForStorage } from './public/project-format.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, migrateProject } from './migrations.mjs';
import { StorageError } from './storage/storage-error.mjs';
import { validateSeriesBible } from './series.mjs';
import {
  assertContiguousRanges, assertSafePath, checkEntryFlags, checkExternalAttributes, collisionKey, crc32,
  decodeMemberName as decodeName, safeMemberName, validateExtraFields,
} from './archive-zip-safety.mjs';

export { crc32 };

export const ARCHIVE_FORMAT_VERSION = 1;

export const archiveLimits = Object.freeze({
  inputBytes: 512 * 1024 * 1024,
  expandedBytes: 1024 * 1024 * 1024,
  get projectBytes() { return Math.min(this.expandedBytes, projectCapacityBytes()); },
  attachmentBytes: 50 * 1024 * 1024,
  manifestBytes: 4 * 1024 * 1024,
  seriesBibleBytes: 32 * 1024 * 1024,
  memberCount: 10000
});

const utf8Fatal = new TextDecoder('utf-8', { fatal: true });
const allowedResearch = /^research\/[\w-]+\.(?:pdf|png|jpe?g|gif|webp)$/i;
export function isArchiveAttachmentPath(source) { return allowedResearch.test(source); }

function fail(message) { throw new Error(message); }
function sha256(buffer) { return createHash('sha256').update(buffer).digest('hex'); }
function jsonBytes(value) { return Buffer.from(JSON.stringify(value), 'utf8'); }

function safeProjectInput(project) {
  let migrated;
  try { migrated = migrateProject(project); }
  catch (error) { throw new Error(`Das Projekt kann nicht archiviert werden: ${error.message}`); }
  try { return validateProject(migrated); }
  catch (error) { throw new Error(`Das Projekt kann nicht archiviert werden: ${error.message}`); }
}

async function readAttachments(projectDirectory, project) {
  const attachments = new Map();
  for (const record of project.research || []) {
    const source = record.source;
    if (typeof source !== 'string' || !source.startsWith('research/')) continue;
    safeMemberName(source);
    if (!isArchiveAttachmentPath(source)) fail(`Der Rechercheanhang „${source}“ hat keinen unterstützten lokalen Dateinamen.`);
    if (attachments.has(source)) continue;
    const filename = path.resolve(projectDirectory, ...source.split('/'));
    if (!filename.startsWith(path.resolve(projectDirectory) + path.sep)) fail('Ein Rechercheanhang liegt außerhalb des Projektordners.');
    await assertSafePath(filename, { allowMissing: false });
    const stat = await fs.lstat(filename);
    if (!stat.isFile() || stat.isSymbolicLink()) fail(`Der Rechercheanhang „${source}“ ist keine normale Datei.`);
    if (stat.size > archiveLimits.attachmentBytes) fail(`Der Rechercheanhang „${source}“ überschreitet 50 MB.`);
    const bytes = await fs.readFile(filename);
    const after = await fs.lstat(filename);
    if (after.isSymbolicLink() || !after.isFile() || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs || bytes.length !== stat.size) {
      fail(`Der Rechercheanhang „${source}“ wurde während der Sicherung geändert.`);
    }
    attachments.set(source, bytes);
  }
  return attachments;
}

function safeBible(input, project) {
  if (input === undefined) {
    if (project.series?.id) fail('Für ein Serienbuch muss die gemeinsame Serienbibel im Archiv enthalten sein.');
    return undefined;
  }
  const bible = validateSeriesBible(input);
  const linkedSeriesId = project.series?.id;
  if (!linkedSeriesId) fail('Eine Serienbibel kann nur mit einem zugeordneten Serienbuch archiviert werden.');
  if (linkedSeriesId !== bible.sourceSeriesId) fail('Die Serienbibel gehört nicht zur Serie dieses Buches.');
  return bible;
}

function zipMembers(members) {
  if (!Array.isArray(members) || !members.length || members.length > archiveLimits.memberCount) fail('Das Archiv enthält eine ungültige Anzahl von Dateien.');
  const localParts = [], centralParts = [];
  let offset = 0, centralSize = 0, expandedTotal = 0;
  const names = new Set();
  for (const item of members) {
    const name = safeMemberName(item.name), key = collisionKey(name);
    if (names.has(key)) fail('Das Archiv enthält doppelte Dateinamen.');
    names.add(key);
    const nameBytes = Buffer.from(name, 'utf8'), data = Buffer.from(item.data);
    expandedTotal += data.length;
    if (expandedTotal > archiveLimits.expandedBytes) fail('Das entpackte Projektarchiv überschreitet 1 GB.');
    const method = /\.(?:pdf|png|jpe?g|gif|webp)$/i.test(name) ? 0 : 8;
    const body = method === 0 ? data : deflateRawSync(data, { level: 6 });
    if (data.length > 0xffffffff || body.length > 0xffffffff || offset > 0xffffffff) fail('Das Archiv überschreitet die unterstützte ZIP-Größe.');
    const checksum = crc32(data), dosDate = 0x21;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    localParts.push(local, nameBytes, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(method, 10); central.writeUInt16LE(0, 12);
    central.writeUInt16LE(dosDate, 14); central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    centralSize += central.length + nameBytes.length;
    offset += local.length + nameBytes.length + body.length;
    if (offset + centralSize + 22 > archiveLimits.inputBytes) fail('Das vollständige Projektarchiv überschreitet 512 MB.');
  }
  const centralDirectory = Buffer.concat(centralParts), end = Buffer.alloc(22);
  if (members.length >= 0xffff || centralDirectory.length > 0xffffffff || offset > 0xffffffff) fail('Das Archiv überschreitet die unterstützte ZIP-Größe.');
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(members.length, 8); end.writeUInt16LE(members.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12); end.writeUInt32LE(offset, 16);
  const result = Buffer.concat([...localParts, centralDirectory, end]);
  if (result.length > archiveLimits.inputBytes) fail('Das vollständige Projektarchiv überschreitet 512 MB.');
  return result;
}

/** Create a portable project archive in memory. The caller writes the returned bytes atomically. */
export async function createProjectArchive(rawProject, projectDirectory, { draftboundVersion = '0.2.0', seriesBible } = {}) {
  const project = safeProjectInput(rawProject);
  if (typeof projectDirectory !== 'string' || !projectDirectory || projectDirectory.includes('\0')) fail('Der Projektordner ist ungültig.');
  const directory = await assertSafePath(projectDirectory, { allowMissing: false });
  const directoryStat = await fs.lstat(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) fail('Der Projektordner muss ein normaler Ordner sein.');
  if (typeof draftboundVersion !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(draftboundVersion)) fail('Die Draftbound-Version ist ungültig.');
  const attachments = await readAttachments(directory, project);
  const bible = safeBible(seriesBible, project);
  const projectData = jsonBytes(projectForStorage(project));
  checkProjectCapacity(projectData.length);
  const members = [{ name: 'project.json', data: projectData }];
  if (bible) {
    const bibleData = jsonBytes(bible);
    if (bibleData.length > archiveLimits.seriesBibleBytes) fail('Die Serienbibel überschreitet 32 MB.');
    members.push({ name: 'series-bible.json', data: bibleData });
  }
  for (const [name, data] of attachments) members.push({ name, data });
  const manifestFiles = members.map(member => ({ path: member.name, size: member.data.length, sha256: sha256(member.data) }))
    .sort((a, b) => a.path.localeCompare(b.path, 'en'));
  const manifest = {
    formatVersion: ARCHIVE_FORMAT_VERSION,
    draftboundVersion,
    projectType: 'draftbound-project',
    projectId: project.id,
    projectName: project.title,
    projectSchemaVersion: project.schemaVersion,
    createdAt: new Date().toISOString(),
    files: manifestFiles
  };
  members.push({ name: 'manifest.json', data: jsonBytes(manifest) });
  return zipMembers(members.sort((a, b) => a.name.localeCompare(b.name, 'en')));
}

function zipReader(buffer) {
  if (buffer.length < 22 || buffer.readUInt32LE(0) !== 0x04034b50) fail('Das Projektarchiv ist kein unterstütztes ZIP-Archiv.');
  const minEnd = Math.max(0, buffer.length - 22 - 0xffff);
  let endAt = -1;
  for (let offset = buffer.length - 22; offset >= minEnd; offset--) {
    if (buffer.readUInt32LE(offset) === 0x06054b50 && offset + 22 + buffer.readUInt16LE(offset + 20) === buffer.length) { endAt = offset; break; }
  }
  if (endAt < 0) fail('Das Projektarchiv ist beschädigt oder unvollständig.');
  const disk = buffer.readUInt16LE(endAt + 4), directoryDisk = buffer.readUInt16LE(endAt + 6);
  const diskCount = buffer.readUInt16LE(endAt + 8), count = buffer.readUInt16LE(endAt + 10);
  const directorySize = buffer.readUInt32LE(endAt + 12), directoryOffset = buffer.readUInt32LE(endAt + 16);
  if (disk || directoryDisk || diskCount !== count) fail('Mehrteilige ZIP-Archive werden nicht unterstützt.');
  if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) fail('ZIP64-Archive werden derzeit nicht unterstützt.');
  if (count < 2 || count > archiveLimits.memberCount || directoryOffset + directorySize !== endAt) fail('Das Projektarchiv enthält ungültige oder zu viele Einträge.');

  const entries = new Map(), collisions = new Set(), ranges = [];
  let cursor = directoryOffset, expandedTotal = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > endAt || buffer.readUInt32LE(cursor) !== 0x02014b50) fail('Das Projektarchiv enthält einen beschädigten Eintrag.');
    const flags = buffer.readUInt16LE(cursor + 8), method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16), compressedSize = buffer.readUInt32LE(cursor + 20), expandedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28), extraLength = buffer.readUInt16LE(cursor + 30), commentLength = buffer.readUInt16LE(cursor + 32);
    const startDisk = buffer.readUInt16LE(cursor + 34), externalAttributes = buffer.readUInt32LE(cursor + 38), localOffset = buffer.readUInt32LE(cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + commentLength;
    if (end > endAt || !nameLength || startDisk || compressedSize === 0xffffffff || expandedSize === 0xffffffff || localOffset === 0xffffffff) fail('Das Projektarchiv enthält einen ungültigen oder nicht unterstützten Eintrag.');
    checkEntryFlags(flags, method);
    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLength), name = safeMemberName(decodeName(rawName, flags));
    if (name !== 'manifest.json' && name !== 'project.json' && name !== 'series-bible.json' && !allowedResearch.test(name)) {
      fail(`Das Projektarchiv enthält einen nicht unterstützten Pfad „${name}“.`);
    }
    if (name.endsWith('/')) fail('Verzeichniseinträge im Projektarchiv werden nicht unterstützt.');
    const key = collisionKey(name);
    if (entries.has(name) || collisions.has(key)) fail('Das Projektarchiv enthält doppelte Dateinamen.');
    collisions.add(key);
    checkExternalAttributes(externalAttributes);
    expandedTotal += expandedSize;
    if (!Number.isSafeInteger(expandedTotal) || expandedTotal > archiveLimits.expandedBytes) fail('Das entpackte Projektarchiv überschreitet 1 GB.');
    if (name === 'project.json') checkProjectCapacity(expandedSize);
    if (name === 'manifest.json' && expandedSize > archiveLimits.manifestBytes) fail('Das Archivmanifest ist zu groß.');
    if (name.startsWith('research/') && expandedSize > archiveLimits.attachmentBytes) fail(`Der Rechercheanhang „${name}“ überschreitet 50 MB.`);
    validateExtraFields(buffer, cursor + 46 + nameLength, extraLength);

    if (localOffset + 30 > directoryOffset || buffer.readUInt32LE(localOffset) !== 0x04034b50) fail('Das Projektarchiv enthält einen ungültigen lokalen Dateieintrag.');
    const localFlags = buffer.readUInt16LE(localOffset + 6), localMethod = buffer.readUInt16LE(localOffset + 8);
    const localCrc = buffer.readUInt32LE(localOffset + 14), localCompressed = buffer.readUInt32LE(localOffset + 18), localExpanded = buffer.readUInt32LE(localOffset + 22);
    const localNameLength = buffer.readUInt16LE(localOffset + 26), localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const localNameStart = localOffset + 30, dataStart = localNameStart + localNameLength + localExtraLength;
    if (dataStart + compressedSize > directoryOffset || localFlags !== flags || localMethod !== method || localNameLength !== nameLength
        || !buffer.subarray(localNameStart, localNameStart + localNameLength).equals(rawName)) fail('Das Projektarchiv enthält widersprüchliche Eintragsdaten.');
    validateExtraFields(buffer, localNameStart + localNameLength, localExtraLength);
    if (!(flags & 0x0008) && (localCrc !== crc || localCompressed !== compressedSize || localExpanded !== expandedSize)) fail('Das Projektarchiv enthält widersprüchliche Größenangaben.');
    if (flags & 0x0008) {
      if ((localCrc && localCrc !== crc) || (localCompressed && localCompressed !== compressedSize) || (localExpanded && localExpanded !== expandedSize)) fail('Das Projektarchiv enthält widersprüchliche Größenangaben.');
    }
    let regionEnd = dataStart + compressedSize;
    if (flags & 0x0008) {
      const signed = regionEnd + 4 <= directoryOffset && buffer.readUInt32LE(regionEnd) === 0x08074b50;
      const descriptor = regionEnd + (signed ? 4 : 0);
      if (descriptor + 12 > directoryOffset || buffer.readUInt32LE(descriptor) !== crc || buffer.readUInt32LE(descriptor + 4) !== compressedSize
          || buffer.readUInt32LE(descriptor + 8) !== expandedSize) fail('Das Projektarchiv enthält einen beschädigten Datenabschluss.');
      regionEnd = descriptor + 12;
    }
    entries.set(name, { name, method, crc, compressedSize, expandedSize, dataStart });
    ranges.push([localOffset, regionEnd]);
    cursor = end;
  }
  if (cursor !== endAt) fail('Das Projektarchiv enthält unerwartete Einträge.');
  assertContiguousRanges(ranges, directoryOffset);

  return {
    names: [...entries.keys()],
    read(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      const compressed = buffer.subarray(entry.dataStart, entry.dataStart + entry.compressedSize);
      let output;
      try {
        output = entry.method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: entry.expandedSize + 1 });
      } catch { fail(`Der Archivinhalt „${name}“ ist beschädigt oder überschreitet sein Größenlimit.`); }
      if (output.length !== entry.expandedSize || crc32(output) !== entry.crc) fail(`Der Archivinhalt „${name}“ ist beschädigt (Größe oder CRC stimmt nicht).`);
      return output;
    }
  };
}

function parseJson(bytes, label, maxBytes) {
  if (bytes.length > maxBytes) fail(`${label} überschreitet das Größenlimit.`);
  try {
    const text = label === 'project.json' ? decodeProjectText(bytes).replace(/^\uFEFF/u, '') : utf8Fatal.decode(bytes);
    return JSON.parse(text);
  } catch (error) {
    if (isProjectCapacityError(error)) throw error;
    fail(`${label} ist beschädigt oder kein gültiges UTF-8-JSON.`);
  }
}

function validateManifest(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('Das Archivmanifest ist ungültig.');
  if (raw.formatVersion !== ARCHIVE_FORMAT_VERSION) fail(`Archivformat ${String(raw.formatVersion)} wird nicht unterstützt.`);
  if (typeof raw.draftboundVersion !== 'string' || raw.draftboundVersion.length > 40 || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(raw.draftboundVersion)) fail('Das Archivmanifest enthält keine gültige Draftbound-Version.');
  if (raw.projectType !== 'draftbound-project') fail('Das Archiv ist kein Draftbound-Projektarchiv.');
  if (typeof raw.projectId !== 'string' || !/^[\w-]{1,100}$/.test(raw.projectId)) fail('Das Archivmanifest enthält keine gültige Projekt-ID.');
  if (typeof raw.projectName !== 'string' || !raw.projectName.trim() || raw.projectName.length > 500) fail('Das Archivmanifest enthält keinen gültigen Projektnamen.');
  if (typeof raw.createdAt !== 'string' || raw.createdAt.length > 100 || Number.isNaN(Date.parse(raw.createdAt))) fail('Das Archivmanifest enthält kein gültiges Erstellungsdatum.');
  if (raw.projectSchemaVersion !== undefined && (!Number.isSafeInteger(raw.projectSchemaVersion) || raw.projectSchemaVersion < 1)) fail('Das Archivmanifest enthält keine gültige Projektschema-Version.');
  if (!Array.isArray(raw.files) || raw.files.length < 1 || raw.files.length >= archiveLimits.memberCount) fail('Das Archivmanifest enthält eine ungültige Dateiliste.');
  const names = new Set(), files = [];
  for (const record of raw.files) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) fail('Das Archivmanifest enthält einen ungültigen Dateieintrag.');
    const name = safeMemberName(record.path), key = collisionKey(name);
    if (key === collisionKey('manifest.json') || names.has(key)) fail('Das Archivmanifest enthält doppelte Dateinamen.');
    names.add(key);
    if (!Number.isSafeInteger(record.size) || record.size < 0 || typeof record.sha256 !== 'string' || !/^[\da-f]{64}$/.test(record.sha256)) {
      fail(`Das Archivmanifest enthält ungültige Prüfdaten für „${name}“.`);
    }
    files.push({ path: name, size: record.size, sha256: record.sha256 });
  }
  return { ...raw, files };
}

/** Validate a complete archive before returning its project data and attachment bytes. */
export function parseProjectArchive(input) {
  if (!Buffer.isBuffer(input) && !(input instanceof Uint8Array)) fail('Die Archivdatei konnte nicht gelesen werden.');
  const buffer = Buffer.from(input);
  if (!buffer.length) fail('Die Archivdatei ist leer.');
  if (buffer.length > archiveLimits.inputBytes) fail('Projektarchive dürfen höchstens 512 MB groß sein.');
  const zip = zipReader(buffer);
  const manifestBytes = zip.read('manifest.json');
  if (!manifestBytes) fail('Das Projektarchiv enthält kein Manifest.');
  const manifest = validateManifest(parseJson(manifestBytes, 'Das Archivmanifest', archiveLimits.manifestBytes));
  const expected = new Map(manifest.files.map(file => [file.path, file]));
  const actualNames = zip.names.filter(name => name !== 'manifest.json');
  if (actualNames.length !== expected.size || actualNames.some(name => !expected.has(name))) fail('Die Archivdateien stimmen nicht mit dem Manifest überein.');
  const contents = new Map();
  for (const [name, record] of expected) {
    const bytes = zip.read(name);
    if (!bytes || bytes.length !== record.size || sha256(bytes) !== record.sha256) fail(`Die Archivdatei „${name}“ stimmt nicht mit dem Manifest überein.`);
    contents.set(name, bytes);
  }
  const projectBytes = contents.get('project.json');
  if (!projectBytes) fail('Das Projektarchiv enthält keine project.json.');
  checkProjectCapacity(projectBytes.length);
  const rawProject = parseJson(projectBytes, 'project.json', archiveLimits.expandedBytes);
  if (manifest.projectId !== rawProject?.id || manifest.projectName !== rawProject?.title) fail('Projekt-ID oder Projekttitel stimmen nicht mit dem Manifest überein.');
  if (manifest.projectSchemaVersion !== undefined && manifest.projectSchemaVersion !== rawProject?.schemaVersion) fail('Die Projektschema-Version stimmt nicht mit dem Manifest überein.');
  if (Number.isSafeInteger(rawProject.schemaVersion) && rawProject.schemaVersion > CURRENT_PROJECT_SCHEMA_VERSION) {
    throw new StorageError('E_STORAGE_UNSUPPORTED_VERSION','Das Archiv benötigt eine neuere Draftbound-Version.',
      {detail:{sourceSchema:rawProject.schemaVersion,projectId:rawProject.id,title:rawProject.title}});
  }
  if ([1,2].includes(rawProject.schemaVersion) && hasConflictingManuscriptViews(rawProject)) {
    throw new StorageError('E_STORAGE_CONFLICT','Die Manuskriptfassungen im Archiv widersprechen einander.',{detail:{reason:'manuscript-views-conflict'}});
  }
  let project;
  try { project = validateProject(migrateProject(rawProject)); }
  catch (error) { fail(`Das Projektarchiv enthält ein beschädigtes oder inkompatibles Projekt: ${error.message}`); }

  const researchFiles = new Map([...contents].filter(([name]) => name.startsWith('research/')));
  for (const name of contents.keys()) {
    if (name === 'project.json' || name === 'series-bible.json' || name.startsWith('research/')) continue;
    fail(`Das Projektarchiv enthält einen nicht unterstützten Pfad „${name}“.`);
  }
  const referenced = new Set();
  for (const record of project.research || []) {
    if (typeof record.source !== 'string' || !record.source.startsWith('research/')) continue;
    const source = safeMemberName(record.source);
    if (!isArchiveAttachmentPath(source) || !researchFiles.has(source)) fail(`Der Rechercheanhang „${source}“ fehlt oder hat einen ungültigen Pfad.`);
    referenced.add(source);
  }
  if ([...researchFiles.keys()].some(name => !referenced.has(name))) fail('Das Projektarchiv enthält einen Rechercheanhang ohne zugehörigen Rechercheeintrag.');

  const bibleBytes = contents.get('series-bible.json');
  if (project.series?.id && !bibleBytes) fail('Das Serienbucharchiv enthält nicht die gemeinsame Serienbibel.');
  if (!project.series?.id && bibleBytes) fail('Das Archiv enthält eine Serienbibel ohne Serienzuordnung im Buch.');
  const seriesBible = bibleBytes ? validateSeriesBible(parseJson(bibleBytes, 'Die Serienbibel', archiveLimits.seriesBibleBytes)) : undefined;
  if (seriesBible && project.series?.id && seriesBible.sourceSeriesId !== project.series.id) fail('Die Serienbibel gehört nicht zur Serie dieses Buches.');
  return { project, sourceSchema:rawProject.schemaVersion, manifest, attachments: researchFiles, ...(seriesBible ? { seriesBible } : {}) };
}

/** Save an archive in its destination folder using a flushed temporary file and atomic rename. */
export async function writeProjectArchive(filename, archiveBytes) {
  if (typeof filename !== 'string' || !filename || filename.includes('\0')) fail('Der Speicherpfad für das Projektarchiv ist ungültig.');
  const output = path.resolve(filename), parent = path.dirname(output);
  if (path.extname(output).toLocaleLowerCase() !== '.draftbound') fail('Das Projektarchiv muss die Dateiendung .draftbound haben.');
  await assertSafePath(parent, { allowMissing: false });
  const parentStat = await fs.lstat(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) fail('Der Zielordner für das Projektarchiv ist kein sicherer Ordner.');
  if (!Buffer.isBuffer(archiveBytes) && !(archiveBytes instanceof Uint8Array)) fail('Das Projektarchiv enthält keine Bytes.');
  const bytes = Buffer.from(archiveBytes);
  if (bytes.length > archiveLimits.inputBytes) fail('Das Projektarchiv überschreitet 512 MB.');
  const temporary = path.join(parent, `.${path.basename(output)}.${randomUUID()}.tmp`);
  try {
    const existing = await fs.lstat(output).catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
    if (existing?.isSymbolicLink()) fail('Der Zieldateiname ist ein symbolischer Link.');
    if (existing && !existing.isFile()) fail('Der Zieldateiname ist keine normale Datei.');
    const handle = await fs.open(temporary, 'wx', 0o600);
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temporary, output);
    return output;
  } finally { await fs.unlink(temporary).catch(() => {}); }
}
