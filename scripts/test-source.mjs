import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = readdirSync(new URL('../tests/', import.meta.url)).filter(file => file.endsWith('.test.mjs')).sort();
const group = process.argv[2] ?? 'source';
const category = file => {
  if (file === 'analysis-kernel-forms.test.mjs' || /^fable-f1[234]-/.test(file)) return 'grammar';
  if (['installer-guard.test.mjs', 'release-build-receipt.test.mjs'].includes(file)) return 'packaging';
  return 'source';
};
const selected = files.filter(file => category(file) === group);
if (!selected.length) throw new Error('Empty test group: ' + group);
console.log('Running %s tests in %d files. Other groups: %s.', group, selected.length,
  [...new Set(files.map(category))].filter(name => name !== group).join(', '));
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=2', ...selected.map(file => 'tests/' + file)],
  { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
