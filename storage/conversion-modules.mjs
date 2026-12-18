// Append immutable v2 parts without replacing any part of an existing v1 book.
// Before project.json switches, both roots must resolve against the same directory.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { defaultFs, renameWithRetry, StorageError } from './storage-error.mjs';
import { checkedBytes, moduleRoot, publishPart } from './project-modules.mjs';
import { readConversionFile, safeConversionPath, statOrMissing, syncConversionDirectory, walkConversionTree } from './conversion-files.mjs';

const conflict = () => new StorageError('E_STORAGE_CONFLICT', 'The modular project changed during conversion.');
const corrupt = () => new StorageError('E_STORAGE_CORRUPT', 'The conversion parts do not match the recorded project.');
const modulePath = directory => path.join(directory, 'project.modules');
const part = /^([a-f0-9]{2})\/([a-f0-9]{96})\.part$/;

// Check every entry, including previously unreferenced parts and unrelated author files.
async function tree(root) {
  const entries = new Map();
  await safeConversionPath(root, { allowMissing: true });
  if (!await statOrMissing(root)) return { entries, digest: null };
  const hash = createHash('sha384');
  for await (const entry of walkConversionTree(root)) {
    const value = entry.kind === 'directory' ? 'directory' : (await readConversionFile(entry.filename)).sha256;
    entries.set(entry.path, value);
    hash.update(JSON.stringify([entry.path, value]));
  }
  return { entries, digest: hash.digest('hex') };
}

function includesEntries(actual, required) {
  for (const [name, value] of required.entries) if (actual.entries.get(name) !== value) return false;
  return true;
}

export async function stageConversionModules(directory, book, task) {
  const before = await tree(modulePath(directory));
  const next = path.join(task, 'next-modules');
  await renameWithRetry(modulePath(book), next);
  const after = await tree(next);
  if (!after.digest || !includesEntries(after, before)) throw corrupt();
  return { oldModules: before.digest, newModules: after.digest };
}

export async function verifyConversionModules(directory, expected) {
  if ((await tree(modulePath(directory))).digest !== expected) throw conflict();
}

/** Replay from any complete subset of the recorded additions. Only a verified checkpoint supplies the original paths. */
export async function publishConversionModules({ directory, task, intent, checkpoint, rollback = false }) {
  const live = modulePath(directory);
  const next = path.join(task, 'next-modules');
  const current = await tree(live);
  if (current.digest === (rollback ? intent.oldModules : intent.newModules)) return;
  await safeConversionPath(next, { allowMissing: true });
  if (intent.oldModules === null) {
    // A previously absent tree can be installed or put back in staging in one rename.
    if (rollback) {
      if (current.digest !== intent.newModules || await statOrMissing(next)) throw conflict();
      await renameWithRetry(live, next);
    } else {
      if (current.digest !== null || (await tree(next)).digest !== intent.newModules) throw conflict();
      await renameWithRetry(next, live);
    }
    await syncConversionDirectory(task);
    await syncConversionDirectory(directory);
    return;
  }

  const original = await tree(modulePath(checkpoint.originalBookPath));
  const staged = await tree(next);
  if (original.digest !== intent.oldModules || staged.digest !== intent.newModules ||
      !includesEntries(staged, original)) throw corrupt();
  if (!current.digest || !includesEntries(current, original) || !includesEntries(staged, current)) throw conflict();

  const additions = [];
  for (const [name, value] of staged.entries) {
    if (original.entries.has(name)) continue;
    const match = part.exec(name);
    if (value === 'directory' ? !/^[a-f0-9]{2}$/.test(name) :
        name !== 'format.json' && (!match || !match[2].startsWith(match[1]))) throw corrupt();
    additions.push({ name, value, digest: match?.[2] });
  }
  if (rollback) {
    for (const { name, value } of additions.reverse()) {
      if (!current.entries.has(name)) continue;
      const file = await safeConversionPath(path.join(live, name), { file: value !== 'directory' });
      if (value === 'directory') await fs.rmdir(file);
      else {
        if ((await readConversionFile(file)).sha256 !== value) throw conflict();
        await fs.unlink(file);
      }
    }
  } else {
    await moduleRoot(directory, defaultFs, true);
    for (const { name, digest } of additions) {
      if (!digest || current.entries.has(name)) continue;
      const source = await safeConversionPath(path.join(next, name), { file: true });
      const { size } = await fs.lstat(source);
      if (!size || size > 8 * 1024 * 1024) throw corrupt();
      const bytes = await checkedBytes(source, size, defaultFs);
      if (createHash('sha384').update(bytes).digest('hex') !== digest) throw corrupt();
      await publishPart(live, bytes, digest, defaultFs, task);
    }
  }
  await syncConversionDirectory(live);
  await verifyConversionModules(directory, rollback ? intent.oldModules : intent.newModules);
}
