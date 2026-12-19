import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import adapter from '../scripts/installer/adapter.cjs';

const root = path.resolve(import.meta.dirname, '..');
const pins = adapter.templates();
const definitions = {
  APP_GUID: '8c55f84a-ae34-57ff-a229-a6be0db60f1b', UNINSTALL_APP_KEY: '8c55f84a-ae34-57ff-a229-a6be0db60f1b',
  PRODUCT_FILENAME: 'Draftbound', APP_64: 'payload', COMPRESS: 'auto', COMPRESSION_METHOD: '7z',
  UNINSTALLER_ICON: 'icon', UNINSTALLER_OUT_FILE: 'uninstaller',
};
const script = '!include "' + path.join(root, 'desktop/installer.nsh') + '"\n' + pins['installer.nsi'];
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('both pinned passes use guarded sections and leave the installer generation protocol intact', () => {
  for (const defines of [definitions, { ...definitions, BUILD_UNINSTALLER: null }]) {
    const actual = adapter.transform(script, defines);
    assert.match(actual, /^!define DB_GUARD_ADAPTER 1/);
    assert.match(actual, /WriteUninstaller "\$\{UNINSTALLER_OUT_FILE\}"/);
    assert.match(actual, /Function \.onInit\s+Call setInstallSectionSpaceRequired\s+!ifndef BUILD_UNINSTALLER\s+!insertmacro DB_CHECK_INVOCATION\s+!endif\s+InitPluginsDir[\s\S]*?!insertmacro DB_INIT_GUARD\s+!insertmacro initMultiUser[\s\S]*?!insertmacro customInit/);
    assert.match(actual, /Function un\.onInit\s+!insertmacro DB_CHECK_INVOCATION\s+!insertmacro check64BitAndSetRegView\s+!insertmacro DB_INIT_GUARD/);
    assert.match(actual, /!macro DB_INSTALL[\s\S]+DB_GUARD prepare\s+!insertmacro CHECK_APP_RUNNING\s+!insertmacro DB_GUARD install/);
    assert.match(actual, /!macro DB_GUARD PHASE[\s\S]+DB_WORKSPACE_OPEN dbx[\s\S]*SetOutPath "\$DBWorkspace"[\s\S]*File "\/oname=Draftbound\.Guard\.exe"[\s\S]+SetOutPath "\$DBWorkspace\\payload"[\s\S]+DB_WORKSPACE_CLOSE/);
    assert.doesNotMatch(actual, /\$PLUGINSDIR\\(?:Draftbound\.Guard\.exe|payload|Draftbound\.lnk)/i);
    assert.match(actual, /Section "un.Uninstall"[\s\S]+DB_GUARD prepare\s+!insertmacro CHECK_APP_RUNNING\s+!insertmacro DB_GUARD remove/);
    assert.doesNotMatch(actual, /uninstallOldVersion|handleUninstallResult|atomicRMDir|RMDir\s+\/r|SetOutPath\s+"?\$INSTDIR|Stop-Process|taskkill|UAC_RunElevated|delete-app-data|DeleteRegKey|uninstaller\.nsh|installSection\.nsh|installUtil\.nsh|extractAppPackage\.nsh/iu);
    assert.match(actual, /MUI_PAGE_CUSTOMFUNCTION_PRE DraftboundChooseDirectory[\s\S]*?\$DBInstallLocation != ""\s+Abort/);
    assert.doesNotMatch(actual, /instFilesPre/);
  }
  assert.match(read('desktop/installer.nsh'), /^!ifndef DB_GUARD_ADAPTER\s+!error/);
  assert.throws(() => adapter.transform(script + 'other', definitions), /SCRIPT_DRIFT/);
  assert.throws(() => adapter.transform(pins['installer.nsi'], definitions), /HEADER_DRIFT/);
  assert.throws(() => adapter.transform(script, { ...definitions, ONE_CLICK: null }), /UNSUPPORTED_TARGET/);
  assert.throws(() => adapter.transform(script, { ...definitions, DELETE_APP_DATA_ON_UNINSTALL: null }), /UNSUPPORTED_TARGET/);
});

test('only an interactive, inspected upgrade can request separate permission to protect the registered folder', () => {
  const ui = read('desktop/installer.nsh');
  const guard = read('scripts/installer/Guard.nsh');
  const leave = ui.slice(ui.indexOf('Function DraftboundUpdatePageLeave')).split('FunctionEnd')[0];
  const reset = '!insertmacro DB_SET_PROCESS_ENV "DB_PROTECT" "0"';
  const authorize = '!insertmacro DB_SET_PROCESS_ENV "DB_PROTECT" "1"';
  assert.ok(guard.includes(reset) && ui.includes(reset));
  assert.equal((ui + guard).split(authorize).length, 2);
  assert.match(guard, /"DB_INTERACTIVE" "0"\s+!ifndef BUILD_UNINSTALLER[\s\S]*?\$\{IfNot\} \$\{Silent\}\s+\$\{AndIfNot\} \$\{isUpdated\}\s+!insertmacro DB_SET_PROCESS_ENV "DB_INTERACTIVE" "1"/);
  assert.match(guard, /!if "\$\{PHASE\}" == "inspect"\s+\$\{If\} \$DBGuardStatus == "0"\s+\$\{AndIf\} \$R0 == 97[\s\S]*?\$R1 != "P"[\s\S]*?DB_STOP[\s\S]*?StrCpy \$DBProtectionRequired "1"\s+StrCpy \$DBGuardReply "\$DBGuardReply" "" 1/);
  assert.match(leave, /\$DBProtectionRequired == "1"\s+MessageBox MB_YESNO\|MB_ICONQUESTION\|MB_DEFBUTTON2 "\$\(DBProtectConfirm\)" IDYES DraftboundProtectApproved\s+Abort\s+DraftboundProtectApproved:\s+!insertmacro DB_SET_PROCESS_ENV "DB_PROTECT" "1"/);
  assert.ok(leave.indexOf(authorize) < leave.indexOf('StrCpy $DBUpdateAccepted "1"'));
  for (const language of [1031, 1033]) {
    const prompt = guard.split('LangString DBProtectConfirm ' + language + ' ')[1].split('\n')[0];
    assert.ok(prompt.includes('$DBInstallLocation'));
    assert.match(prompt, /scheitert|fails/);
  }
  assert.doesNotMatch(ui + guard, /ReadEnvStr[^\n]+DB_(?:INTERACTIVE|PROTECT)|GetOptions[^\n]+protect/i);
});

test('the guard releases each workspace before any reply, UI or stop, and authenticates the staged helper', () => {
  const script = read('scripts/installer/Guard.nsh').replaceAll('\r\n', '\n');
  const phase = script.split('!macro DB_GUARD PHASE')[1].split('!macroend')[0];
  const refusal = script.split('!macro DB_REFUSE_WORKSPACE')[1].split('!macroend')[0];
  assert.match(refusal, /DB_REPORT_STOP\s+System::Call 'kernel32::ExitProcess\(i 1\)'/);
  assert.doesNotMatch(refusal, /SetOutPath|Quit|RMDir|Delete/);
  assert.ok(phase.indexOf('!insertmacro DB_REFUSE_WORKSPACE') > phase.indexOf('DB_WORKSPACE_OPEN dbx'));
  assert.ok(phase.indexOf('!insertmacro DB_REFUSE_WORKSPACE') < phase.indexOf('SetOutPath "$DBWorkspace"'));
  const work = phase.slice(phase.indexOf('SetOutPath "$DBWorkspace"'), phase.indexOf('!insertmacro DB_WORKSPACE_CLOSE'));
  for (const leaf of ['dbi','dbp','dbx']) assert.ok(phase.includes('DB_WORKSPACE_OPEN ' + leaf));
  assert.match(work, /StdUtils\.HashFile[^\n]+SHA2-512[^\n]+\$DBWorkspace\\Draftbound\.Guard\.exe[\s\S]*DB_GUARD_HASH[\s\S]*DBGuardStatus "2"\s+Goto DBRelease_[\s\S]*nsExec::ExecToStack[^\n]+\$DBWorkspace\\Draftbound\.Guard\.exe/);
  assert.match(work, /Pop \$DBGuardReply\s+DBRelease_[^\n]+[\s\S]*SetOutPath "\$PLUGINSDIR"/);
  assert.doesNotMatch(work, /DB_STOP|Quit|StartApp|MessageBox/);
  assert.match(phase, /DB_WORKSPACE_CLOSE\s+StrLen \$R0 "\$DBGuardReply"/);
  for (const [status,name] of [[17,'DBTargetAccess'],[18,'DBInteractiveSetup'],[23,'DBTempFolder'],[24,'DBAccount'],[25,'DBElevated'],[26,'DBMachine']]) {
    assert.ok(script.includes('$DBGuardStatus == "' + status + '"\n      StrCpy $R0 "$(' + name + ')"'));
    for (const locale of [1031,1033]) assert.ok(script.includes('LangString ' + name + ' ' + locale + ' "'));
  }
});

async function fixture(callback) {
  const parent = path.resolve(process.env.DRAFTBOUND_INSTALLER_QA || os.tmpdir());
  const directory = fs.mkdtempSync(path.join(parent, 'guard-'));
  const at = file => path.join(directory, file);
  fs.writeFileSync(at('.synthetic'), 'fixture');
  try { return await callback(directory, at); }
  finally {
    assert.equal(path.dirname(directory), parent);
    assert.match(path.basename(directory), /^guard-[a-zA-Z0-9]+$/);
    assert.equal(fs.readFileSync(at('.synthetic'), 'utf8'), 'fixture');
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}

test('drifted builder templates cannot silently restore the legacy branch', () => fixture((dir, at) => {
  fs.writeFileSync(at('installer.nsi'), pins['installer.nsi'] + '\n');
  assert.throws(() => adapter.templates(dir), /TEMPLATE_DRIFT/);
}));

test('legacy 0.3.29 inventory pins both installer extras and all 99 runtime files', () => {
  const inventory = read('scripts/installer/legacy-0.3.29.tsv');
  assert.equal(adapter.digest(inventory), '0875d037d7e3962bbabde2e69b689990b589c51abe24a3a4cfa024f74fc5fea30bc35fa552b40e55faa0221ff9b29c49');
  assert.equal(inventory.trim().split('\n').length, 101);
  assert.match(inventory, /^Uninstall Draftbound\.exe\t339145\t[a-f0-9]{96}$/m);
  assert.match(inventory, /^uninstallerIcon\.ico\t198794\t[a-f0-9]{96}$/m);
});

test('each approved predecessor requires its exact bytes before either helper is built', () => {
  const versions = ['0.3.29.0', '0.3.30.0', '0.3.30.1', '0.3.30.2', '0.3.30.3', '0.3.30.4', '0.3.31.0', '0.3.31.1', '0.3.32.0'];
  const sections = adapter.predecessorInventories();
  assert.deepEqual(sections.map(section => section.split('\n')[0]), versions);
  for (const [index, version] of versions.entries()) {
    const name = 'legacy-' + (index ? version : '0.3.29') + '.tsv';
    const inventory = read('scripts/installer/' + name);
    assert.equal(sections[index], version + '\n' + inventory);
    assert.throws(() => adapter.predecessorInventories(file =>
      read('scripts/installer/' + file) + (file === name ? '\n' : '')), /LEGACY_DRIFT/);
  }
});

test('real adapter records the paired inventories and guards the builder callback without running makensis',
  { skip: process.platform !== 'win32' }, () => fixture(async (dir, at) => {
    fs.mkdirSync(at('runtime/resources'), { recursive: true });
    for (const file of ['runtime/resources/app.asar','runtime/Draftbound.exe','icon','uninstaller'])
      fs.writeFileSync(at(file), file);
    const recorder = { projectRoot: root, expectedOutDir: dir, afterPacks: new Map([['x64', { appOutDir: at('runtime') }]]) };
    const invoke = async (defs, text) => {
      assert.match(text, /^!define DB_GUARD_ADAPTER/);
      assert.equal(adapter.digest(fs.readFileSync(defs.DB_GUARD_FILE), 'sha512'), defs.DB_GUARD_HASH);
      const manifest = fs.readFileSync(path.join(path.dirname(defs.DB_GUARD_FILE), 'inventory.tsv'), 'utf8');
      assert.equal(manifest.slice(manifest.indexOf('\n\n') + 2), adapter.predecessorInventories().join('\n'));
      const longest = Math.max(...manifest.split('\n\n')[0].split('\n').slice(3).map(row => row.split('\t')[0].length));
      assert.equal(defs.DB_WORKSPACE_LIMIT, Math.min(216, 248 - '\\dbx\\payload\\'.length - longest));
      assert.equal(manifest.split('\n')[0], 'BUILD_UNINSTALLER' in defs ? 'remove' : 'install');
      assert.equal(manifest.split('\n')[2], 'manual-only');
      assert.equal(manifest.split('\n\n')[0].includes('Uninstall Draftbound.exe'), !('BUILD_UNINSTALLER' in defs));
      return 'observed';
    };
    const defines = { ...definitions, UNINSTALLER_ICON: at('icon'), UNINSTALLER_OUT_FILE: at('uninstaller') };
    const helperToken = { helper: true }, finalToken = { helper: false };
    await adapter.adaptNsis({ recorder, token: helperToken, defines: { ...defines, BUILD_UNINSTALLER: null }, script, invoke });
    assert.equal(await adapter.adaptNsis({ recorder, token: finalToken, defines, script, invoke }), 'observed');
    assert.equal(finalToken.guard.install.sourceHash, finalToken.guard.remove.sourceHash);
    assert.match(finalToken.guard.inventory, /Uninstall Draftbound\.exe\t/);
    fs.writeFileSync(at('runtime/resources/app.asar'), 'drift');
    await assert.rejects(adapter.adaptNsis({ recorder, token: finalToken, defines, script, invoke }), /PASS_DRIFT/);
    assert.equal(fs.readdirSync(dir).some(name => name.startsWith('.installer-guard-')), false);
  }));

function runGuard(dir, args = []) {
  let helper;
  try {
    helper = adapter.compileHelper(dir, adapter.predecessorInventories().join('\n'), ['/main:Fixture', path.join(root, 'tests/fixtures/installer/GuardTests.cs')]);
  } catch (error) {
    throw new Error(error.stdout?.toString() || error.message, { cause: error });
  }
  const run = spawnSync(helper, [dir, ...args], { windowsHide: true, timeout: 60000, encoding: 'utf8', cwd: dir });
  assert.equal(run.status, 0, run.stdout + run.stderr + (run.error?.message ?? ''));
  assert.match(run.stdout, /Passed [0-9]+ fixture checks/);
  console.log(run.stdout.trim());
}

test('native guard runs synthetic filesystem, registration and transaction controls', { skip: process.platform !== 'win32' }, () => fixture((dir, at) => {
  fs.mkdirSync(at('Data'));
  fs.mkdirSync(at('Very long folder name'));
  fs.writeFileSync(at('regular.txt'), 'foreign');
  runGuard(dir);
}));

// Run with native Windows ACLs. A virtualized filesystem can silently ignore descriptor writes.
test('legacy update protects only verified folders with explicit consent and supports retry', {
  skip: process.platform !== 'win32' || process.env.DRAFTBOUND_TEST_NATIVE_ACL !== '1',
}, () => fixture((dir) => runGuard(dir, ['protection'])));

test('native guard rejects actual links and junctions', { skip: process.platform !== 'win32' }, t => fixture((dir, at) => {
  fs.mkdirSync(at('Data'));
  fs.writeFileSync(at('regular.txt'), 'foreign');
  try {
    fs.symlinkSync(at('Data'), at('Junction'), 'junction');
    fs.symlinkSync(at('missing'), at('dangling'), 'junction');
    fs.linkSync(at('regular.txt'), at('hardlinked.txt'));
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('Link creation unavailable in this sandbox.');
    throw error;
  }
  runGuard(dir, ['links']);
}));
