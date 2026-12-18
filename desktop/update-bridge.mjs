import path from 'node:path';
import { createPublicUpdater } from './public-updater.mjs';
import { createUpdateChecks } from './update-checks.mjs';
import { createPublicUpdateAdapter } from './public-update-feed.mjs';
import { requestPublicUpdate } from './public-update-transport.mjs';
import { loadPublicFeedConfig } from './public-update-config.mjs';
import { createUpdateStaging } from './update-staging.mjs';
import { canHandOffUpdate, checkWindowsSignature, launchInteractiveSetup } from './update-launch.mjs';

const releases = 'https://github.com/Chillnight/Draftbound/releases';

/** Reserve before entering the queue so that two install requests cannot pass each other. */
export function createUpdateCommit({ window, serial, busy, checkStorage, backup, engineBackup, close }) {
  let phase = 'idle';
  function guard() {
    if (busy() || window.isDestroyed()) throw Object.assign(new Error('Workspace busy.'), { code: 'BUSY' });
  }
  async function commit(dispatch, ensureCurrent) {
    guard();
    phase = 'saving';
    try {
      window.setEnabled(false);
      await serial(async () => {
        guard();
        ensureCurrent();
        await checkStorage();
        ensureCurrent();
        await backup('before-update');
        ensureCurrent();
        await engineBackup('before-update', { required: true });
        await checkStorage();
        guard();
        await dispatch();
        phase = 'launched';
      });
    } finally {
      if (phase !== 'launched') {
        phase = 'idle';
        if (!window.isDestroyed()) window.setEnabled(true);
      }
    }
    // Leave beforeunload and the normal backend shutdown in charge of the actual exit.
    setImmediate(() => {
      if (phase === 'launched' && !window.isDestroyed()) close();
    });
  }
  return {
    commit,
    get locked() { return phase !== 'idle'; },
    get preparing() { return phase === 'saving'; },
    restoreAfterVeto() {
      if (phase !== 'launched') return false;
      phase = 'idle';
      if (!window.isDestroyed()) window.setEnabled(true);
      return true;
    },
  };
}

export async function connectUpdates({
  app, window, shell, handleConcurrent, sourceRoot, version, localAppDataDir, configDir,
  commit, busy, projectIdentity, checkCache, startupEnabled,
}) {
  const config = await loadPublicFeedConfig({ sourceRoot });
  const cache = path.join(localAppDataDir || configDir, 'Draftbound-Update-Cache');
  const adapter = createPublicUpdateAdapter({ request: requestPublicUpdate });
  const updater = createPublicUpdater({
    currentVersion: version,
    config,
    adapter,
    staging: createUpdateStaging(cache),
    canInstall: async () => {
      if (!await canHandOffUpdate({ packaged: app.isPackaged })) return false;
      await checkCache(cache);
      return true;
    },
    projectIdentity, commit, checkSignature: checkWindowsSignature,
    launch: executable => {
      if (busy() || window.isDestroyed()) throw Object.assign(new Error('Workspace busy.'), { code: 'BUSY' });
      return launchInteractiveSetup(executable);
    },
    progress: entry => {
      if (!window.isDestroyed()) window.webContents.send('writing:update-progress', entry);
    },
  });
  const checks = createUpdateChecks({
    version, config, packaged: app.isPackaged, enabled: startupEnabled, adapter, updater,
  });
  const invalidate = () => checks.cancel();
  window.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame !== false && !isInPlace) invalidate();
  });
  window.webContents.on('render-process-gone', invalidate);
  window.once('closed', invalidate);
  handleConcurrent('check-startup-updates', () => checks.startup());
  handleConcurrent('check-updates', () => checks.check());
  handleConcurrent('download-update', (id, version) => updater.download(id, version));
  handleConcurrent('install-update', (id, version) => updater.install(id, version));
  handleConcurrent('cancel-update', id => (id === undefined || typeof id === 'string') && checks.cancel(id));
  handleConcurrent('open-update-releases', async () => {
    try { await shell.openExternal(releases); return true; } catch { return false; }
  });
  return { invalidate, source: checks.source, stopStartup: checks.stopStartup };
}
