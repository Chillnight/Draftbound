// The JSON file and engine capture are queued together. A failed daily run
// stays due, including when a preferences write fails after both captures.
export function createDailyBackup({ getPreferences, persist, captureCopy, captureEngine, serial, complete, warn, now = () => new Date() }) {
  const pending = new Map();
  return function schedule(directory, opening = false) {
    if (!directory || pending.get(directory)?.running) return;
    const date = now();
    const day = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')].join('-');
    if (getPreferences().backupDays?.[directory] === day) return;
    const previous = pending.get(directory);
    const progress = previous?.day === day ? previous : { day };
    pending.set(directory, progress);
    progress.running = true;
    const run = async () => {
      // Retain successful steps only for this process and day. A failed
      // preference write must not produce a new full backup every minute.
      const copy = async () => {
        if (progress.copied) return;
        await captureCopy(opening);
        progress.copied = true;
      };
      const engine = async () => {
        if (!progress.published) progress.published = complete(await captureEngine());
      };
      await Promise.allSettled([copy(), engine()]);
      if (!progress.copied || !progress.published)
        throw new Error('Incomplete daily backup.');
      await serial(async () => {
        const preferences = getPreferences();
        const backupDays = { ...preferences.backupDays, [directory]:day };
        await persist({ ...preferences, backupDays });
        getPreferences().backupDays = backupDays;
      });
      pending.delete(directory);
    };
    return run().catch(() => {
      if (progress.warned) return;
      progress.warned = true;
      warn();
    }).finally(() => { progress.running = false; });
  };
}
