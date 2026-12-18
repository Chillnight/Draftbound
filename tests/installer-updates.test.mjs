import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { writePendingUpdateCheckChoice } from '../desktop/installer-updates.cjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installer = await readFile(path.join(projectRoot, 'desktop/installer.nsh'), 'utf8');
const guard = await readFile(path.join(projectRoot, 'scripts/installer/Guard.nsh'), 'utf8');
const helperPath = path.join(projectRoot, 'desktop/installer-updates.cjs');

async function withTemporaryDirectory(callback) {
  const temporaryRoot = await mkdtemp(path.join(projectRoot, '.installer-updates-test-'));
  try {
    // Windows forbids a literal double quote in a path. Apostrophes, spaces,
    // and Unicode still exercise the quoted NSIS argument path.
    const configDir = path.join(temporaryRoot, "Writer's Drafts – ü");
    return await callback(configDir);
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

test('the installed helper atomically writes the versioned choice under a spaced Unicode config path', async () => {
  await withTemporaryDirectory(async configDir => {
    const destination = await writePendingUpdateCheckChoice('startup', configDir);
    assert.equal(destination, path.join(configDir, 'update-check-choice.json'));
    assert.deepEqual(JSON.parse(await readFile(destination, 'utf8')), {
      schemaVersion: 1,
      updateCheckMode: 'startup',
    });

    await writePendingUpdateCheckChoice('manual', configDir);
    assert.deepEqual(JSON.parse(await readFile(destination, 'utf8')), {
      schemaVersion: 1,
      updateCheckMode: 'manual',
    });
  });
});

test('the helper CLI accepts separately quoted paths and rejects invalid choices', async () => {
  await withTemporaryDirectory(async configDir => {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [helperPath, 'manual', configDir], { windowsHide: true });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
      child.once('error', reject);
      child.once('close', code => resolve({ code, stdout, stderr }));
    });
    assert.deepEqual(result, { code: 0, stdout: 'UPDATE_CHOICE_SAVED\n', stderr: '' });
    assert.deepEqual(JSON.parse(await readFile(path.join(configDir, 'update-check-choice.json'), 'utf8')), {
      schemaVersion: 1,
      updateCheckMode: 'manual',
    });
  });

  await assert.rejects(writePendingUpdateCheckChoice('automatic', projectRoot), /UPDATE_CHECK_MODE/);
  await assert.rejects(writePendingUpdateCheckChoice('startup', 'relative-config'), /UPDATE_CHECK_CONFIG_DIR/);
});

test('setup never changes per-user preferences or runs the application as Node', () => {
  const effective = installer + guard;
  assert.doesNotMatch(effective, /installer-(?:updates|storage)\.(?:nsh|cjs)|ELECTRON_RUN_AS_NODE|\$APPDATA|DB_STORAGE_|DB_UPDATE_CHECK_/);
  assert.doesNotMatch(effective, /update-check-choice\.json|storage-location-choice\.json|preferences\.json/);
  assert.match(installer, /Page custom DraftboundUpdatePageCreate DraftboundUpdatePageLeave/);
  assert.match(guard, /DB_GUARD prepare[\s\S]*DB_GUARD install/);
});
