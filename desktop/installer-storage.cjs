'use strict';

// W7-BackupRecovery (M5 C2, installer proposal; DATENVERTRAG §9.2, §9.3; R-50, R-51, R-52). Node built-ins only.
// Runs like desktop/installer-updates.cjs: the installed app binary with ELECTRON_RUN_AS_NODE=1 and this file as its argument.
//
//   installer-storage.cjs write --config <dir> --choice <json-file>
//     Validates the choice strictly (at most 16 KiB, known keys only, UTF-8 or UTF-16 LE with BOM) and publishes
//     <dir>\storage-location-choice.json atomically: temporary file in <dir>, sync, rename. A rejected choice writes nothing;
//     a failed write removes its temporary file. choiceId and createdAt are created here when the choice does not carry them.
//
//   installer-storage.cjs read-mirror --config <dir> [--field <name>]
//     Reads the display mirror <dir>\storage-locations.ini (UTF-16 LE with BOM, DATENVERTRAG §9.3) and prints the prefill as
//     JSON, or one value with --field (an empty line when there is none). A missing file or an unknown SchemaVersion means: no prefill.
//     The mirror is display only; this helper never configures the app.
//
// Exit codes: 0 done (write prints STORAGE_CHOICE_SAVED), 2 usage, 3 choice rejected (nothing written),
// 4 write failed (nothing left behind), 1 any other failure. Messages carry reason codes only, never paths.

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const CHOICE_FILE = 'storage-location-choice.json';
const MIRROR_FILE = 'storage-locations.ini';
const MAX_CHOICE_BYTES = 16 * 1024;
const MAX_MIRROR_BYTES = 64 * 1024;
const MAX_PATH_LENGTH = 4096;
const AREAS = Object.freeze(['projects', 'backups', 'recovery', 'secondary']);
const EXISTING_MODES = Object.freeze(['move', 'keep']);
const ENVELOPE_KEYS = Object.freeze(['schemaVersion', 'choiceId', 'createdAt', 'areas']);
const READ_FIELDS = Object.freeze([
  'prefill',
  'reason',
  'projectRoot',
  'backupRoot',
  'recoveryRoot',
  'secondaryEnabled',
  'secondaryRoot',
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

class StorageChoiceError extends Error {
  constructor(reason) {
    super('STORAGE_CHOICE_REJECTED');
    this.name = 'StorageChoiceError';
    this.reason = reason;
  }
}

class StorageChoiceWriteError extends Error {
  constructor(cause) {
    super('STORAGE_CHOICE_WRITE_FAILED');
    this.name = 'StorageChoiceWriteError';
    this.cause = cause;
  }
}

class UsageError extends Error {}

const defaultFs = Object.freeze({
  open: fs.open,
  rename: fs.rename,
  unlink: fs.unlink,
  mkdir: fs.mkdir,
  readFile: fs.readFile,
  stat: fs.stat,
});

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const rejectWith = (reason) => new StorageChoiceError(reason);

function onlyKeys(object, allowed, reason) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) throw rejectWith(reason);
  }
}

function absolutePathOf(value, reason) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > MAX_PATH_LENGTH ||
    value.includes('\0') ||
    !path.isAbsolute(value)
  ) {
    throw rejectWith(reason);
  }
  return value;
}

function modeOf(value, reason) {
  if (!EXISTING_MODES.includes(value)) throw rejectWith(reason);
  return value;
}

// W7-BackupRecovery: one area of the choice. A secondary copy is enabled only with its own target folder (required, no default).
function areaOf(area, value) {
  if (!isPlainObject(value)) throw rejectWith(`${area}-shape`);
  if (area === 'secondary') {
    if (typeof value.enabled !== 'boolean') throw rejectWith('secondary-enabled');
    if (value.enabled === false) {
      onlyKeys(value, ['enabled'], 'secondary-key');
      return { enabled: false };
    }
    onlyKeys(value, ['enabled', 'path', 'existing'], 'secondary-key');
    return {
      enabled: true,
      path: absolutePathOf(value.path, 'secondary-path'),
      existing: modeOf(value.existing, 'secondary-existing'),
    };
  }
  onlyKeys(value, ['path', 'existing'], `${area}-key`);
  const existing = modeOf(value.existing, `${area}-existing`);
  if (area === 'projects') return { path: absolutePathOf(value.path, 'projects-path'), existing };
  // null means the standard location of the app; the app resolves and shows the concrete path.
  return { path: value.path === null ? null : absolutePathOf(value.path, `${area}-path`), existing };
}

function validateChoice(value) {
  if (!isPlainObject(value)) throw rejectWith('shape');
  onlyKeys(value, ENVELOPE_KEYS, 'unknown-key');
  if (value.schemaVersion !== 1) throw rejectWith('schema-version');
  if (value.choiceId !== undefined && (typeof value.choiceId !== 'string' || !UUID_RE.test(value.choiceId)))
    throw rejectWith('choice-id');
  if (
    value.createdAt !== undefined &&
    (typeof value.createdAt !== 'string' || !ISO_RE.test(value.createdAt) || Number.isNaN(Date.parse(value.createdAt)))
  ) {
    throw rejectWith('created-at');
  }
  if (!isPlainObject(value.areas)) throw rejectWith('areas');
  onlyKeys(value.areas, AREAS, 'unknown-area');
  const areas = {};
  for (const area of AREAS) {
    if (value.areas[area] !== undefined) areas[area] = areaOf(area, value.areas[area]);
  }
  return { choiceId: value.choiceId ?? null, createdAt: value.createdAt ?? null, areas };
}

function decodeChoiceText(bytes) {
  try {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le', { fatal: true }).decode(bytes.subarray(2));
    }
    const hasUtf8Bom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
    return new TextDecoder('utf-8', { fatal: true }).decode(hasUtf8Bom ? bytes.subarray(3) : bytes);
  } catch {
    throw rejectWith('encoding');
  }
}

// W7-BackupRecovery: the size limit applies to the bytes of the file, before anything is decoded or parsed.
function parseChoiceBytes(bytes) {
  if (bytes.length > MAX_CHOICE_BYTES) throw rejectWith('size');
  const text = decodeChoiceText(bytes);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw rejectWith('json');
  }
  return validateChoice(value);
}

// W7-BackupRecovery: the handover is written only by this function, only after a complete validation, and never in place.
async function writeStorageChoice({ configDir, choiceFile, fsOps = {} }) {
  if (typeof configDir !== 'string' || !path.isAbsolute(configDir)) throw new TypeError('STORAGE_CONFIG_DIR');
  if (typeof choiceFile !== 'string' || choiceFile.length === 0) throw new TypeError('STORAGE_CHOICE_FILE');
  const ops = { ...defaultFs, ...fsOps };
  let bytes;
  try {
    const info = await ops.stat(choiceFile);
    if (info.size > MAX_CHOICE_BYTES) throw rejectWith('size');
    bytes = await ops.readFile(choiceFile);
  } catch (error) {
    if (error instanceof StorageChoiceError) throw error;
    throw rejectWith('unreadable');
  }
  const choice = parseChoiceBytes(bytes);
  const envelope = {
    schemaVersion: 1,
    choiceId: choice.choiceId ?? randomUUID(),
    createdAt: choice.createdAt ?? new Date().toISOString(),
    areas: choice.areas,
  };
  const text = `${JSON.stringify(envelope)}\n`;
  if (Buffer.byteLength(text, 'utf8') > MAX_CHOICE_BYTES) throw rejectWith('size');

  const directory = path.resolve(configDir);
  const destination = path.join(directory, CHOICE_FILE);
  const temporary = path.join(directory, `.${CHOICE_FILE}.${process.pid}.${randomUUID()}.tmp`);
  let handle = null;
  try {
    await ops.mkdir(directory, { recursive: true });
    handle = await ops.open(temporary, 'wx', 0o600);
    await handle.writeFile(text, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await ops.rename(temporary, destination);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await ops.unlink(temporary).catch(() => {});
    throw new StorageChoiceWriteError(error);
  }
  return destination;
}

// W7-BackupRecovery: the mirror is UTF-16 LE with BOM and one [Storage] section; anything else gives no prefill.
function parseMirrorBytes(bytes) {
  if (bytes.length > MAX_MIRROR_BYTES) return { prefill: false, reason: 'size' };
  if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xfe || bytes.length % 2 !== 0)
    return { prefill: false, reason: 'format' };
  let text;
  try {
    text = new TextDecoder('utf-16le', { fatal: true }).decode(bytes.subarray(2));
  } catch {
    return { prefill: false, reason: 'format' };
  }
  const values = new Map();
  let section = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith(';') || line.startsWith('#')) continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      section = header[1];
      continue;
    }
    const equals = line.indexOf('=');
    if (section !== 'Storage' || equals <= 0) continue;
    values.set(line.slice(0, equals).trim(), line.slice(equals + 1).trim());
  }
  if (values.get('SchemaVersion') !== '1') return { prefill: false, reason: 'version' };
  // A value that is not an absolute path is shown as empty; the other values stay usable.
  const pathOrNull = (key) => {
    const value = values.get(key) ?? '';
    return value.length > 0 && value.length <= MAX_PATH_LENGTH && !value.includes('\0') && path.isAbsolute(value)
      ? value
      : null;
  };
  return {
    prefill: true,
    projectRoot: pathOrNull('ProjectRoot'),
    backupRoot: pathOrNull('BackupRoot'),
    recoveryRoot: pathOrNull('RecoveryRoot'),
    secondaryEnabled: values.get('SecondaryEnabled') === '1',
    secondaryRoot: pathOrNull('SecondaryRoot'),
  };
}

async function readMirror({ configDir, fsOps = {} }) {
  if (typeof configDir !== 'string' || !path.isAbsolute(configDir)) throw new TypeError('STORAGE_CONFIG_DIR');
  const ops = { ...defaultFs, ...fsOps };
  const file = path.join(configDir, MIRROR_FILE);
  let bytes;
  try {
    const info = await ops.stat(file);
    if (info.size > MAX_MIRROR_BYTES) return { prefill: false, reason: 'size' };
    bytes = await ops.readFile(file);
  } catch (error) {
    return { prefill: false, reason: error?.code === 'ENOENT' ? 'missing' : 'unreadable' };
  }
  return parseMirrorBytes(bytes);
}

function parseArguments(argv) {
  const [command, ...rest] = argv;
  if (command !== 'write' && command !== 'read-mirror') throw new UsageError('command');
  const options = {};
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index];
    const value = rest[index + 1];
    if (!['--config', '--choice', '--field'].includes(key) || value === undefined || Object.hasOwn(options, key))
      throw new UsageError('option');
    options[key] = value;
  }
  if (typeof options['--config'] !== 'string' || !path.isAbsolute(options['--config'])) throw new UsageError('config');
  if (command === 'write') {
    if (typeof options['--choice'] !== 'string' || options['--field'] !== undefined)
      throw new UsageError('write-options');
  } else {
    if (options['--choice'] !== undefined) throw new UsageError('read-options');
    if (options['--field'] !== undefined && !READ_FIELDS.includes(options['--field'])) throw new UsageError('field');
  }
  return { command, options };
}

async function main(argv, { stdout = process.stdout, stderr = process.stderr } = {}) {
  let parsed;
  try {
    parsed = parseArguments(argv);
  } catch {
    stderr.write('STORAGE_CHOICE_USAGE\n');
    return 2;
  }
  const { command, options } = parsed;
  try {
    if (command === 'write') {
      await writeStorageChoice({ configDir: options['--config'], choiceFile: options['--choice'] });
      stdout.write('STORAGE_CHOICE_SAVED\n');
      return 0;
    }
    const result = await readMirror({ configDir: options['--config'] });
    if (options['--field'] === undefined) {
      stdout.write(`${JSON.stringify(result)}\n`);
      return 0;
    }
    const value = result[options['--field']];
    stdout.write(`${typeof value === 'boolean' ? (value ? '1' : '0') : (value ?? '')}\n`);
    return 0;
  } catch (error) {
    if (error instanceof StorageChoiceError) {
      stderr.write(`STORAGE_CHOICE_REJECTED:${error.reason}\n`);
      return 3;
    }
    if (error instanceof StorageChoiceWriteError) {
      stderr.write('STORAGE_CHOICE_WRITE_FAILED\n');
      return 4;
    }
    stderr.write('STORAGE_CHOICE_SETUP_FAILED\n');
    return 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

module.exports = {
  writeStorageChoice,
  readMirror,
  parseChoiceBytes,
  parseMirrorBytes,
  validateChoice,
  StorageChoiceError,
  StorageChoiceWriteError,
  CHOICE_FILE,
  MIRROR_FILE,
  MAX_CHOICE_BYTES,
  MAX_MIRROR_BYTES,
  main,
};
