import test from 'node:test';
import assert from 'node:assert/strict';
import { renderConversionBackups } from '../public/conversion-backups.mjs';
import { createStubDocument } from './fixtures/analysis/panel/stub-dom.mjs';

const checkpoint = {
  id: 'checkpoint-1',
  name: 'pre-conversion',
  title: 'The Last Harbor',
  sourceSchema: 2,
  targetSchema: 3,
  createdAt: '2026-12-03T10:00:00.000Z',
};

test('project backups expose raw recovery as a separate copy in German', async () => {
  const document = createStubDocument();
  const restoreCalls = [];
  const restored = [];
  const section = await renderConversionBackups({
    document,
    uiLanguage: 'de',
    conversion: {
      async list() { return [checkpoint]; },
      async restoreCopy(options) { restoreCalls.push(options); return { restored: true }; },
    },
    async onRestored(entry) { restored.push(entry.id); },
  });

  assert.match(section.textContent, /Projektsicherungen/u);
  assert.match(section.textContent, /pre-conversion · The Last Harbor/u);
  assert.match(section.textContent, /Projektformat 2 → 3/u);
  const button = section.querySelector('button');
  assert.equal(button.textContent, 'Als Kopie wiederherstellen');
  await button.dispatch('click');
  assert.deepEqual(restoreCalls, [{ id: 'checkpoint-1' }]);
  assert.deepEqual(restored, ['checkpoint-1']);
});

test('project backup recovery uses English labels and never opens the restored copy', async () => {
  const document = createStubDocument();
  const effects = [];
  const section = await renderConversionBackups({
    document,
    uiLanguage: 'en',
    conversion: {
      async list() { return [checkpoint]; },
      async restoreCopy() { effects.push('restore'); return { restored: true, sourceKind: 'book', projectDirectory: 'private-path' }; },
    },
    async onRestored() { effects.push('refresh'); },
  });

  assert.match(section.textContent, /Project backups/u);
  assert.match(section.textContent, /Project format 2 → 3/u);
  const button = section.querySelector('button');
  assert.equal(button.textContent, 'Restore as copy');
  await button.dispatch('click');
  assert.deepEqual(effects, ['restore', 'refresh']);
  assert.doesNotMatch(section.textContent, /private-path/u);
});

test('project backup recovery explains an empty catalog', async () => {
  const document = createStubDocument();
  const section = await renderConversionBackups({ document, uiLanguage: 'en', conversion: { async list() { return []; } } });
  assert.match(section.textContent, /No project backups yet/u);
});
