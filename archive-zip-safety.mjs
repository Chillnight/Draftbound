// W7-BackupRecovery: ZIP safety checks shared by the v1 project archive (archive.mjs) and the v2 container
// (archive-v2.mjs). The checks were moved out of archive.mjs without a change in behaviour: the v1 messages are
// unchanged (tests/archive.test.mjs matches them). Every check throws ZipSafetyError. Its category tells the v2
// container which StorageError code applies (DATENVERTRAG §7.1, R-65).
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * W7-BackupRecovery: a rejected ZIP structure or name. `category` is 'path' (unsafe names, links), 'corrupt'
 * (structure, sizes, CRC, duplicates), 'unsupported' (ZIP64, encryption) or 'limit' (size limits).
 * `reason` is a short identifier for the StorageError detail; it never contains archive content.
 */
export class ZipSafetyError extends Error {
  constructor(category, message, reason = category) {
    super(message);
    this.name = 'ZipSafetyError';
    this.category = category;
    this.reason = reason;
  }
}

function fail(category, reason, message) {
  throw new ZipSafetyError(category, message, reason);
}

const windowsReserved = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;
const utf8Fatal = new TextDecoder('utf-8', { fatal: true });
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

/** W7-BackupRecovery: table-based CRC-32 (the original v1 implementation). `previous` continues an earlier run. */
export function crc32Table(data, previous = 0) {
  let crc = (previous ^ 0xffffffff) >>> 0;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const nativeCrc32 = typeof zlib.crc32 === 'function' ? zlib.crc32 : null;

/** W7-BackupRecovery: CRC-32 with zlib.crc32 when the runtime has it, otherwise the table (same result, tested). */
export function crc32(data, previous = 0) {
  return nativeCrc32 ? nativeCrc32(data, previous) : crc32Table(data, previous);
}

/** W7-BackupRecovery: rejects unsafe member names (zip slip, drive letters, reserved Windows names, control characters). */
export function safeMemberName(name) {
  if (typeof name !== 'string' || !name || name.length > 1000 || /[\x00-\x1f\x7f]/.test(name)
      || name.includes('\\') || name.startsWith('/') || /^[a-z]:/i.test(name)) {
    fail('path', 'unsafe-name', 'Das Archiv enthält einen unsicheren Pfad.');
  }
  const segments = name.split('/');
  if (segments.some(part => !part || part === '.' || part === '..' || part.length > 240 || /[<>:"|?*]/.test(part)
      || /[. ]$/.test(part) || windowsReserved.test(part))) {
    fail('path', 'unsafe-name', 'Das Archiv enthält einen unsicheren Pfad.');
  }
  return name;
}

/** W7-BackupRecovery: name key for duplicate detection (Unicode NFC, case-folded, so `A.json` and `a.json` collide). */
export function collisionKey(name) { return name.normalize('NFC').toLocaleLowerCase('en-US'); }

/** W7-BackupRecovery: decodes a member name (UTF-8 when flag 0x0800 is set, ASCII otherwise); invalid bytes are corrupt. */
export function decodeMemberName(rawName, flags) {
  try {
    if (flags & 0x0800) return utf8Fatal.decode(rawName);
    if (rawName.some(byte => byte > 0x7f)) fail('corrupt', 'name-encoding', 'Das Archiv enthält einen nicht als UTF-8 markierten Dateinamen.');
    return rawName.toString('ascii');
  } catch (error) {
    if (error.message?.includes('UTF-8')) throw error;
    fail('corrupt', 'name-encoding', 'Das Archiv enthält einen ungültigen Dateinamen.');
  }
}

/** W7-BackupRecovery: walks the extra-field records; ZIP64 records are unsupported, malformed records are corrupt. */
export function validateExtraFields(bytes, start, length) {
  let cursor = start, end = start + length;
  while (cursor < end) {
    if (cursor + 4 > end) fail('corrupt', 'extra-field', 'Das Archiv enthält ein fehlerhaftes ZIP-Zusatzfeld.');
    const kind = bytes.readUInt16LE(cursor), size = bytes.readUInt16LE(cursor + 2);
    cursor += 4;
    if (cursor + size > end) fail('corrupt', 'extra-field', 'Das Archiv enthält ein fehlerhaftes ZIP-Zusatzfeld.');
    if (kind === 0x0001) fail('unsupported', 'zip64', 'ZIP64-Archive werden derzeit nicht unterstützt.');
    cursor += size;
  }
}

/** W7-BackupRecovery: rejects encryption, masking, contradictory or unknown general flags and unknown compression methods. */
export function checkEntryFlags(flags, method) {
  if ((flags & 0x41) || (flags & 0x2000)) fail('unsupported', 'encrypted', 'Verschlüsselte oder maskierte ZIP-Einträge werden nicht unterstützt.');
  if ((flags & 0x0006) && method !== 8) fail('corrupt', 'flags', 'Das Projektarchiv enthält widersprüchliche ZIP-Flags.');
  if (flags & ~(0x0800 | 0x0008 | 0x0006)) fail('corrupt', 'flags', 'Das Projektarchiv enthält nicht unterstützte ZIP-Flags.');
  if (method !== 0 && method !== 8) fail('unsupported', 'method', 'Das Projektarchiv nutzt eine nicht unterstützte Komprimierung.');
}

/** W7-BackupRecovery: rejects links (unix file type other than regular file) and directories (DOS directory bit). */
export function checkExternalAttributes(externalAttributes) {
  const unixMode = externalAttributes >>> 16, unixType = unixMode & 0xf000;
  if (unixType && unixType !== 0x8000) fail('path', 'link', 'Das Projektarchiv enthält einen Link oder einen nicht unterstützten Dateityp.');
  if (externalAttributes & 0x10) fail('corrupt', 'directory', 'Das Projektarchiv enthält einen Link oder einen nicht unterstützten Dateityp.');
}

/**
 * W7-BackupRecovery: local regions [start, end) must cover the file from offset 0 up to the central directory without
 * gaps or overlaps. Sorts `ranges` in place.
 */
export function assertContiguousRanges(ranges, directoryOffset) {
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges[0]?.[0] !== 0) fail('corrupt', 'range-start', 'Das Projektarchiv enthält unerwartete Daten vor dem ersten Eintrag.');
  for (let index = 1; index < ranges.length; index++) {
    if (ranges[index][0] < ranges[index - 1][1]) fail('corrupt', 'overlap', 'ZIP-Einträge überlappen sich.');
    if (ranges[index][0] !== ranges[index - 1][1]) fail('corrupt', 'gap', 'Das Projektarchiv enthält nicht indizierte Daten.');
  }
  if (ranges.at(-1)?.[1] !== directoryOffset) fail('corrupt', 'gap', 'Das Projektarchiv enthält nicht indizierte Daten.');
}

/**
 * W7-BackupRecovery: every existing component of `input` must be a real directory (no symbolic links). A missing tail is
 * allowed when `allowMissing` is set. Returns the absolute path.
 */
export async function assertSafePath(input, { allowMissing = true } = {}) {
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
    if (stat.isSymbolicLink()) fail('path', 'symlink', `Ein symbolischer Link wurde im Projektpfad abgewiesen: ${current}`);
    if (current !== absolute && !stat.isDirectory()) fail('path', 'not-directory', `Ein übergeordneter Projektpfad ist kein Ordner: ${current}`);
  }
  return absolute;
}
