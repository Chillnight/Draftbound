import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isUnifiedProject, prepareProjectStorage, verifyProjectStorage } from './project-modules.mjs';
import { CURRENT_PROJECT_SCHEMA_VERSION, migrateProject } from '../migrations.mjs';
import { isExternalizedProjectSchema, validateProject } from '../project.mjs';
import { checkAbort, safeConversionPath } from './conversion-files.mjs';
import { readProjectSource, checkedProjectText } from './project-file.mjs';
import { externalizeProjectFile } from './project-externalize.mjs';
import { StorageError, writeFileAtomic } from './storage-error.mjs';

const tokens = /["{}\[\],:]|[^\s{}\[\],:"]+/g;
const stringBoundaries = /["\\]/g;
const corrupt = () => new StorageError('E_STORAGE_CORRUPT', 'The staged project could not be upgraded.');

// The envelope already parsed as JSON. Locate its effective field without reserializing
// unknown properties, changing number precision or losing the author's byte representation.
function objectFieldToken(text, name, start = 0) {
  let depth = 0;
  let previous;
  let fieldMatches = false;
  let value;
  const scanner = new RegExp(tokens);
  const boundary = new RegExp(stringBoundaries);
  scanner.lastIndex = start;
  while (true) {
    const match = scanner.exec(text);
    if (!match) break;
    const [token] = match;
    if (token === '"') {
      boundary.lastIndex = scanner.lastIndex;
      for (let marker = boundary.exec(text); marker?.[0] === '\\'; marker = boundary.exec(text)) {
        boundary.lastIndex++;
      }
      scanner.lastIndex = boundary.lastIndex;
    }
    if (depth === 1) {
      if (previous === ':') {
        if (fieldMatches) value = { token: text.slice(match.index, scanner.lastIndex), start: match.index };
        fieldMatches = false;
      } else if (previous === '{' || previous === ',') {
        fieldMatches = token === '"' && JSON.parse(text.slice(match.index, scanner.lastIndex)) === name;
      }
    }
    if (token === '{' || token === '[') depth++;
    if (token === '}' || token === ']') depth--;
    if (depth === 0) break;
    previous = token;
  }
  return value;
}

// Schema 1/2 migration adds fields and externalizes snapshots. Carry the original
// numeric tokens through unchanged paths, including opaque extension identifiers
// that cannot be represented as exact JavaScript numbers.
function serializeExternalized(text, envelope) {
  if (!/\d{16}|\d[.eE]|-0/u.test(text)) return JSON.stringify(envelope);
  const original = JSON.parse(text, (_key, value, context) =>
    typeof value === 'number' && String(value) !== context.source ? JSON.rawJSON(context.source) : value);
  const parents = new WeakMap([[envelope, original]]);
  return JSON.stringify(envelope, function (key, value) {
    const source = parents.get(this);
    if (!source || !Object.hasOwn(source, key)) return value;
    const prior = source[key];
    if (JSON.isRawJSON(prior) && Object.is(Number(prior.rawJSON), value)) return prior;
    if (value && typeof value === 'object' && prior && typeof prior === 'object') parents.set(value, prior);
    return value;
  });
}

async function readEnvelope(filename, signal, maxProjectBytes) {
  return (await readProjectSource(filename, await fs.lstat(filename), { signal, maxProjectBytes })).text;
}

/** Upgrade an isolated working copy whose original schema has already been inspected. */
export async function upgradeStagedProject(directory, { sourceSchema, targetSchema, owner, isProcessAlive, signal,
  maxProjectBytes, enforceFullProject = false }) {
  if (!Number.isSafeInteger(sourceSchema) || sourceSchema < 1 || !isExternalizedProjectSchema(targetSchema) ||
      sourceSchema > targetSchema || targetSchema > CURRENT_PROJECT_SCHEMA_VERSION) throw corrupt();
  checkAbort(signal);
  const filename = await safeConversionPath(path.join(directory, 'project.json'), { file: true });
  const physical = await readEnvelope(filename, signal, maxProjectBytes);
  let text = await verifyProjectStorage(directory, physical, { signal, maxProjectBytes });
  let envelope = JSON.parse(text);
  if (envelope?.project?.schemaVersion !== sourceSchema || !Number.isSafeInteger(envelope.version) || envelope.version < 0) throw corrupt();
  if (sourceSchema < 3) {
    if (text !== physical) await writeFileAtomic(filename, text);
    const result = await externalizeProjectFile(directory, { owner, isProcessAlive, maxProjectBytes });
    checkAbort(signal);
    if (enforceFullProject) {
      // Retain extension fields that are outside validateProject's normalized editor model.
      const project = migrateProject(envelope.project);
      delete project.snapshots;
      project.schemaVersion = 3;
      if (!isDeepStrictEqual(validateProject(project), result.envelope.project)) throw corrupt();
      envelope = { ...envelope, project };
      text = serializeExternalized(text, envelope);
    } else {
      text = await readEnvelope(filename, signal, maxProjectBytes);
      envelope = JSON.parse(text);
    }
    if (envelope.project.schemaVersion !== 3) throw corrupt();
  }
  const upgraded = validateProject({ ...envelope.project, schemaVersion: targetSchema });
  if (upgraded.id !== envelope.project.id || upgraded.schemaVersion !== targetSchema) throw corrupt();
  let next = text;
  if (envelope.project.schemaVersion !== targetSchema) {
    const project = objectFieldToken(text, 'project');
    const schema = project?.token === '{' ? objectFieldToken(text, 'schemaVersion', project.start) : null;
    if (!schema || Number(schema.token) !== envelope.project.schemaVersion) throw corrupt();
    next = text.slice(0, schema.start) + targetSchema + text.slice(schema.start + schema.token.length);
  } else if (!enforceFullProject) return;
  checkAbort(signal);
  checkedProjectText(next, maxProjectBytes);
  if (enforceFullProject) {
    const prepared = await prepareProjectStorage(directory, next, { modular: true, formatVersion: 2, signal, maxProjectBytes });
    if (!isUnifiedProject(prepared.physicalText) ||
        await verifyProjectStorage(directory, prepared.physicalText, { signal, maxProjectBytes }) !== next) throw corrupt();
    await writeFileAtomic(filename, prepared.physicalText);
  } else await writeFileAtomic(filename, next);
}
