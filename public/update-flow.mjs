/** A single confirmation owns the download and the save. Main alone starts setup. */
export async function installOffer({ desktop, offer, active, save, report }) {
  const { offerId, latestVersion } = offer;
  let unsubscribe;
  try {
    unsubscribe = desktop.onUpdateProgress(entry => {
      if (active() && entry.offerId === offerId) report('download', entry.percent);
    });
    const result = await desktop.downloadUpdate(offerId, latestVersion);
    if (!active()) return { opened: false, code: 'ABORTED' };
    if (result?.status !== 'ready') return { opened: false, code: result?.code || 'DOWNLOAD_FAILED' };
    report('save');
    if (!await save()) return { opened: false, code: 'SAVE_FAILED' };
    if (!active()) return { opened: false, code: 'ABORTED' };
    report('install');
    return await desktop.installUpdate(offerId, latestVersion);
  } catch {
    return { opened: false, code: 'UPDATE_FAILED' };
  } finally {
    unsubscribe?.();
  }
}
