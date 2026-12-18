import fs from 'node:fs/promises';
import path from 'node:path';
import { sectionCatalogLimit } from './memory-governor.mjs';
import { projectCapacityBytes } from '../storage/project-capacity.mjs';
import { needsSectionEditing } from '../public/editor-memory.mjs';
import { measureSceneCopies } from '../public/scene-pack.mjs';
import { readRoot } from '../storage/paged-format.mjs';
import { readUnifiedMetadata } from '../storage/project-modules.mjs';
import { StorageError } from '../storage/storage-error.mjs';

const MiB = 1024 ** 2;
// Incremental costs, not total process sizes. A full open includes worker copies,
// derived chapter views, transfer, renderer state and the first recovery baseline.
const estimates = {
  open: [32 * MiB, 16],
  load: [24 * MiB, 12],
  transfer: [8 * MiB, 6],
  save: [8 * MiB, 8],
  backup: [4 * MiB, 5],
  export: [16 * MiB, 12],
};

export function projectByteLimit(sample, phase) {
  const [fixed, copies] = estimates[phase];
  if (!Number.isSafeInteger(sample?.availableBytes)) return 0;
  return Math.max(0, Math.floor((sample.availableBytes - fixed) / copies));
}

export const isMemoryRefusal = error => error?.code === 'E_STORAGE_LIMIT' &&
  (error.detail?.reason === 'memory-pressure' || error.reason === 'memory-pressure');

/** Only the desktop main process creates a policy. Never take a memory allowance from a renderer. */
export function createProjectMemory(governor, tr = de => de) {
  let charged = 0;
  function sample(current = governor.sample()) {
    const available = current?.availableBytes;
    return { ...current, availableBytes: Number.isSafeInteger(available) ? Math.max(0, available - charged) : 0 };
  }
  const limit = phase => Math.min(projectByteLimit(sample(), phase), projectCapacityBytes());
  const refusal = () => Object.assign(new StorageError('E_STORAGE_LIMIT',
    tr('Zu wenig freier Arbeitsspeicher. Gib Speicher frei und versuche es erneut.',
      'Insufficient free memory. Free some memory and try again.'),
    { detail: { reason: 'memory-pressure' } }), { statusCode: 503 });
  const denied = () => ({ status: 'memory-required', message: refusal().message });
  function check(bytes, phase = 'open') {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > limit(phase)) throw refusal();
  }

  // Charge concurrent requests before consuming their bodies, including chunked
  // requests. The current request has already paid for its entire announced size.
  function begin(phase, bytes, { committed = false } = {}) {
    const [fixed, copies] = estimates[phase];
    const capacity = projectCapacityBytes();
    let booked = -1;
    function grow(size) {
      if (!Number.isSafeInteger(size) || size < 0 || !committed && size > capacity) throw refusal();
      if (size <= booked) return;
      const additional = booked < 0 ? fixed + size * copies : (size - booked) * copies;
      if (!Number.isSafeInteger(additional) || (!committed && additional > sample().availableBytes)) throw refusal();
      charged += additional;
      booked = size;
    }
    grow(bytes);
    return { grow,
      // The request already owns its booked bytes. Only growth competes with
      // other reservations. Refresh headroom again before committing growth.
      limit: () => booked < 0 ? 0 : Math.min(capacity, booked + Math.floor(sample().availableBytes / copies)),
      release() {
      if (booked >= 0) charged -= fixed + booked * copies;
      booked = -1;
    } };
  }

  /** Called after resolving a managed directory. Hints never authorize a writer or bypass format checks. */
  async function route(directory, refused = false) {
    const root = await readRoot(directory);
    if (!root) return refused ? denied() : null;
    const full = JSON.parse(root).profile === 'full';
    const budget = sample();
    const maxCatalogBytes = sectionCatalogLimit(budget);
    if (!maxCatalogBytes) return denied();
    if (!full) return { status: 'sections-required', reason: 'format', full };
    const header = await readUnifiedMetadata(directory, { maxCatalogBytes, checkCatalogSize: true });
    if (!header || await readRoot(directory) !== root) return denied();
    const insufficient = refused || header.logicalBytes > Math.min(projectByteLimit(budget, 'open'), projectCapacityBytes());
    if (!header.sectional) return insufficient ? denied() : null;
    const pending = await fs.lstat(path.join(directory, 'project.paged-recovery', 'pending.json'))
      .then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
    const reason = pending ? 'pending' : insufficient ? 'memory' : null;
    return reason ? { status: 'sections-required', reason, full } : null;
  }
  // Listing can visit thousands of headers. Reuse the periodic measurement for this cheap probe.
  return { limit, refusal, denied, check, begin, route,
    checkLayout(project, pack, unbroken = false) {
      const { availableBytes } = sample();
      if (pack && measureSceneCopies(pack).copyBytes > Math.floor(availableBytes / 2)) throw refusal();
      if (needsSectionEditing(project, availableBytes, unbroken)) throw refusal();
    },
    catalogHeadroom: current => sample(current).availableBytes,
    catalogLimit: () => sectionCatalogLimit(sample(governor.current?.())) };
}
