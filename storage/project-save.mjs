import fs from 'node:fs/promises';
import path from 'node:path';
import { verifyProjectStorage } from './project-modules.mjs';
import { writeFileAtomic } from './storage-error.mjs';

export async function writeDurable(file, data, flag = 'w') {
  const handle = await fs.open(file, flag, 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function legacyBackupName() {
  return new Date().toISOString().replace(/[:.]/g, '-') + '.json';
}

async function publishPrevious(previous, physicalText) {
  const stage = previous + '.tmp';
  try { await writeDurable(stage, physicalText, 'wx'); }
  catch (error) {
    // A previous crash or unrelated file may own the conventional temp name.
    // Leave it untouched and stage under a fresh, exclusive name instead.
    if (error.code !== 'EEXIST') throw error;
    return writeFileAtomic(previous, Buffer.from(physicalText));
  }
  await fs.rename(stage, previous);
}

export async function writeProjectSafetyCopies(directory, previousText, legacyBackup, replayName) {
  const portable = legacyBackup ? await verifyProjectStorage(directory, previousText) : undefined;
  const previous = path.join(directory, 'project.previous.json');
  await publishPrevious(previous, previousText);
  if (legacyBackup) {
    const backups = path.join(directory, 'backups');
    await fs.mkdir(backups, { recursive: true });
    const target = path.join(backups, replayName ?? legacyBackupName());
    if (replayName) {
      // An interrupted journal replay must republish the same complete backup.
      const existing = await fs.readFile(target, 'utf8').catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (existing === null) {
        await writeFileAtomic(target, Buffer.from(portable), { exclusive: true });
      } else if (existing !== portable) {
        throw new Error('The reserved backup name contains different data.');
      }
    } else {
      await writeFileAtomic(target, Buffer.from(portable), { exclusive: true });
    }
    const names = (await fs.readdir(backups)).filter(name => name.endsWith('.json')).sort();
    for (const name of names.slice(0, -40)) await fs.unlink(path.join(backups, name));
  }
}

export function pendingEmbeddedIndex(directory) {
  return path.join(directory, 'snapshots', 'embedded-restore.pending');
}
