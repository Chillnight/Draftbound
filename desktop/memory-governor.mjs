import os from 'node:os';

const MiB = 1024 ** 2;
const valid = n => Number.isSafeInteger(n) && n >= 0;

/** Leave room for a worker and a section. Metadata is decoded, validated and cloned to the UI. */
export function sectionCatalogLimit(sample) {
  const bytes = sample?.availableBytes;
  return valid(bytes) ? Math.max(0, Math.floor((bytes - 32 * MiB) / 12)) : 0;
}

export function requiredCatalogHeadroom(bytes) {
  return Number.isSafeInteger(bytes) && bytes > 0 ? 32 * MiB + 12 * bytes : 0;
}

/** Electron 44 reports KiB. Count each process once, including all its worker threads. */
export function measureApplication(metrics) {
  const processes = new Map();
  for (const { pid, memory } of metrics) {
    if (!valid(pid) || !memory) continue;
    const value = valid(memory.privateBytes) && memory.privateBytes > 0
      ? memory.privateBytes : memory.workingSetSize;
    if (valid(value)) processes.set(pid, Math.max(processes.get(pid) || 0, value * 1024));
  }
  return [...processes.values()].reduce((sum, bytes) => sum + bytes, 0);
}

/** Shared admission policy. Byte counters never reserve heap or commit pages. */
export function applicationBudget({ total, free, used, previous = 'normal' }) {
  if (!valid(total) || !total || !valid(free) || !valid(used)) throw new TypeError('Invalid memory sample');
  const budgetBytes = Math.floor(total / 4);
  const reserve = Math.min(1024 * MiB, Math.floor(total / 10));
  const availableBytes = Math.max(0, Math.min(budgetBytes - used, free - reserve));
  const fraction = availableBytes / Math.max(1, budgetBytes);
  const critical = fraction < (previous === 'critical' ? 0.16 : 0.09);
  const pressure = critical ? 'critical' : fraction < (previous === 'normal' ? 0.25 : 0.35) ? 'elevated' : 'normal';
  const limit = pressure === 'critical' ? 4 * MiB : pressure === 'elevated' ? 16 * MiB : 128 * MiB;
  const cacheBytes = Math.min(limit, Math.floor(budgetBytes / 12), Math.floor(availableBytes / 4));
  return { budgetBytes, usedBytes: used, availableBytes, pressure, cacheBytes };
}

export function startMemoryGovernor({ app, jobs, storageJobs, sampleMs = 1800, system = os }) {
  let latest;
  const listeners = new Set();
  function sample() {
    let used;
    try { used = measureApplication(app.getAppMetrics()); } catch { used = 0; }
    const total = system.totalmem();
    // Incomplete telemetry must never justify opening another speculative job.
    latest = applicationBudget({ total, free: used ? system.freemem() : 0, used, previous: latest?.pressure });
    const constrained = latest.pressure !== 'normal' || latest.budgetBytes <= 1024 * MiB;
    jobs?.setMemoryPressure(constrained);
    storageJobs?.setMemoryPressure?.(constrained);
    for (const listener of listeners) listener(latest);
    return latest;
  }
  sample();
  const timer = setInterval(sample, sampleMs);
  timer.unref();
  const dispose = () => { clearInterval(timer); listeners.clear(); };
  app.once('will-quit', dispose);
  return {
    current: () => latest,
    sample,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    dispose,
  };
}
