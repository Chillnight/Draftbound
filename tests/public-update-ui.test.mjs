import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { installOffer } from '../public/update-flow.mjs';

test('the update entry points parse as complete browser modules', () => {
  for (const name of ['app.js', 'studio.js', 'launcher.mjs', 'workspace-shell.mjs']) {
    const input = readFileSync(new URL('../public/' + name, import.meta.url));
    const result = spawnSync(process.execPath, ['--input-type=module', '--check'], { input, encoding: 'utf8' });
    assert.equal(result.status, 0, name + ': ' + result.stderr);
  }
});

const offer = { offerId: 'approved', latestVersion: '0.3.30.11' };
function setup() {
  const calls = [];
  let active = true;
  let progress;
  const desktop = {
    onUpdateProgress(callback) {
      progress = callback;
      return () => { calls.push('dispose'); progress = undefined; };
    },
    async downloadUpdate(id, version) {
      calls.push(['download', id, version]);
      progress({ offerId: 'old', percent: 5 });
      progress({ offerId: id, percent: 60 });
      return { status: 'ready' };
    },
    async installUpdate(id, version) {
      calls.push(['install', id, version]);
      return { opened: true };
    },
  };
  return {
    calls, offer, desktop,
    active: () => active, close: () => { active = false; },
    save: async () => { calls.push('flush'); return true; },
    report: (step, percent) => calls.push(step === 'download' ? percent : step),
  };
}

test('one click consumes just its own progress, saves, installs and removes the listener', async () => {
  const context = setup();
  assert.deepEqual(await installOffer(context), { opened: true });
  assert.deepEqual(context.calls, [
    ['download', offer.offerId, offer.latestVersion], 60, 'save', 'flush', 'install',
    ['install', offer.offerId, offer.latestVersion], 'dispose',
  ]);
});

for (const stage of ['download', 'dismiss-before-save', 'save', 'dismiss-during-save', 'error']) {
  test(stage + ' cannot trigger install and always detaches progress', async () => {
    const context = setup();
    if (stage === 'download') context.desktop.downloadUpdate = async () => ({ status: 'unavailable' });
    if (stage === 'dismiss-before-save') context.desktop.downloadUpdate = async () => {
      context.close();
      return { status: 'ready' };
    };
    if (stage === 'dismiss-during-save') context.save = async () => { context.close(); return true; };
    if (stage === 'save') context.save = async () => false;
    if (stage === 'error') context.save = async () => { throw new Error('incomplete'); };
    const result = await installOffer(context);
    assert.equal(result.opened, false);
    assert.equal(context.calls.at(-1), 'dispose');
    assert.equal(context.calls.includes('install'), false);
  });
}
