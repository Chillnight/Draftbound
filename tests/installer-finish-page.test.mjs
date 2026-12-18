// Static NSIS contract tests for the installer after the removal of the Java runtime page (M5). No NSIS compilation or installer run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const installer = readFileSync(new URL('../desktop/installer.nsh', import.meta.url), 'utf8');
const running = readFileSync(new URL('../desktop/installer-running.nsh', import.meta.url), 'utf8');
const updates = readFileSync(new URL('../desktop/installer-updates.nsh', import.meta.url), 'utf8');
const code = text => text.split(/\r?\n/).filter(line => !/^\s*[#;]/.test(line)).join('\n');

test('the finish page can start the app without an updater flag or a promise of built-in updates', () => {
  const macro = installer.match(/!macro customFinishPage\r?\n([\s\S]*?)!macroend/)?.[1];
  assert.ok(macro, 'customFinishPage exists');
  assert.match(macro, /Function StartApp\s+\$\{StdUtils\.ExecShellAsUser\} \$0 "\$launchLink" "open" ""\s+FunctionEnd/);
  assert.doesNotMatch(installer, /--updated|\$\{isUpdated\}|LangString DBFinishHint .*?(?:updates?|aktualisier)/i);
  assert.match(macro, /!define MUI_FINISHPAGE_RUN_FUNCTION "StartApp"\s+!insertmacro MUI_PAGE_FINISH/);
  assert.equal((installer.match(/!macro customFinishPage/g) ?? []).length, 1);
  assert.match(installer, /^\s*Var DBInstallLocation\r?$/m);
});

test('the Java runtime page, its helper and its include are gone', () => {
  assert.equal(existsSync(new URL('../desktop/installer-language.nsh', import.meta.url)), false);
  assert.equal(existsSync(new URL('../desktop/installer-language.cjs', import.meta.url)), false);
  for (const source of [installer, running, updates].map(code)) {
    assert.doesNotMatch(source, /installer-language|DraftboundLanguage|DBLanguage/);
  }
  assert.doesNotMatch(code(installer), /ELECTRON_RUN_AS_NODE/, 'the language helper was the only reason to run the app binary as Node from installer.nsh');
});

test('installer scripts do not kill processes globally or change system Java/PATH', () => {
  for (const source of [installer, running].map(code)) {
    assert.doesNotMatch(source, /taskkill|Stop-Process|\bKILL_PROCESS\b/i);
    assert.doesNotMatch(source, /WriteRegExpandStr[^\r\n]*Path|EnVar::|JAVA_HOME/i);
  }
  assert.match(running, /CloseMainWindow\(\)/);
});
