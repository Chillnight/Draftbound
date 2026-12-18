import fs from 'node:fs/promises';
import path from 'node:path';
import { StorageError } from './storage-error.mjs';

const unsafe = reason => new StorageError('E_STORAGE_UNSAFE_PATH',
  'Keep Draftbound and personal folders separate. Reconnect any missing drive and back up your data before changing locations.',
  { detail: { reason } });

function components(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw unsafe('absolute-path');
  const root = path.parse(value).root;
  const parts = value.slice(root.length).split(path.sep === '\\' ? /[\\/]+/ : /\/+/).filter(Boolean);
  if (!parts.length || parts.some(part => part === '.' || part === '..')) throw unsafe('ambiguous-path');
  if (process.platform === 'win32') {
    if (!/^(?:[a-z]:[\\/]|\\\\(?![?.]\\)[^\\/]+\\[^\\/]+\\?)$/i.test(root) ||
        parts.some(part => /[. ]$|[<>:"|?*\x00-\x1f]/.test(part) ||
          /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part))) throw unsafe('ambiguous-path');
  }
  return { root, parts };
}

// Resolve the existing prefix component by component. An inaccessible drive or a broken
// link is not a missing leaf. Keep ancestor identities for aliases such as mapped drives.
async function describe(value, ops) {
  const { root, parts } = components(value);
  let current = root;
  const ancestors = new Set();
  for (let index = 0; index <= parts.length; index++) {
    let stats;
    try {
      stats = await (ops.lstat ?? fs.lstat)(current, { bigint: true });
    } catch (error) {
      if (error.code !== 'ENOENT' || index === 0) throw unsafe('unavailable');
      const parent = await (ops.realpath ?? fs.realpath)(path.dirname(current));
      return { canonical: path.join(parent, ...parts.slice(index - 1)), ancestors };
    }
    if (stats.isSymbolicLink() || !stats.isDirectory()) throw unsafe('link-or-file');
    const id = stats.ino ? String(stats.dev) + '/' + String(stats.ino) : null;
    if (id) ancestors.add(id);
    if (index === parts.length) return { canonical: await (ops.realpath ?? fs.realpath)(current), ancestors, id };
    current = path.join(current, parts[index]);
  }
}

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

/** Data areas may nest within each other, never within or around the application. */
export async function assertProgramBoundary(installDir, directories, ops = {}) {
  if (!installDir) return;
  if (Array.isArray(installDir)) {
    for (const root of installDir) await assertProgramBoundary(root, directories, ops);
    return;
  }
  try {
    const program = await describe(installDir, ops);
    for (const directory of new Set(directories)) {
      if (directory == null) continue;
      const data = await describe(directory, ops);
      if (inside(program.canonical, data.canonical) || inside(data.canonical, program.canonical) ||
          data.ancestors.has(program.id) || program.ancestors.has(data.id)) throw unsafe('program-overlap');
    }
  } catch (error) {
    if (error instanceof StorageError) throw error;
    throw unsafe('unavailable');
  }
}
