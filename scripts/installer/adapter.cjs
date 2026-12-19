'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { windowsBuildVersion } = require('../../release-version.cjs');
const hashes = require('./templates.json');
const digest = (data, hash = 'sha384') => createHash(hash).update(data).digest('hex');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const ensure = (ok, code) => { if (!ok) throw new Error('DRAFTBOUND_NSIS_' + code); };
const sourceFiles = ['Files.cs', 'Protection.cs', 'Storage.cs', 'Transaction.cs', 'Registration.cs', 'Guard.cs'];
const builderRoot = path.dirname(require.resolve('app-builder-lib/package.json'));
const templateRoot = path.join(builderRoot, 'templates', 'nsis');
const guid = '8c55f84a-ae34-57ff-a229-a6be0db60f1b';

// Keep every complete, reviewed release separate. The installed PE selects one inventory.
const predecessors = [
  ['0.3.29.0', 'legacy-0.3.29.tsv', '0875d037d7e3962bbabde2e69b689990b589c51abe24a3a4cfa024f74fc5fea30bc35fa552b40e55faa0221ff9b29c49'],
  ['0.3.30.0', 'legacy-0.3.30.0.tsv', '6144fa526b437824ef6732c659b78cc2aea2503f7072c1adbc99dea93fd105386a699ae37f12089cbb62657420796e69'],
  ['0.3.30.1', 'legacy-0.3.30.1.tsv', 'f7616b88621bb205d0654d8efcf67e71edbcc5f2b7001e6925df9229633029877817a66361789965d34989066388308d'],
  ['0.3.30.2', 'legacy-0.3.30.2.tsv', '663950797376aa15e670731ea98e53c5c8bdb05062355f8995d59d20a95610fdc7bdaf4e23c2179ae6c059df755a5629'],
  ['0.3.30.3', 'legacy-0.3.30.3.tsv', '6d1f49483bfcaab5a77d8fe55a0d4a156ec6c16d8e66a0f037bedcc731d66414fb4caa8bc50a9a312b8faacb80dab3b0'],
  ['0.3.30.4', 'legacy-0.3.30.4.tsv', '43b8fc53744f2be96463c574fb0662f834e68059f6a3a8ee576c9811716e025ddcd09dbdfc998723fd9e7c38dc402464'],
  ['0.3.31.0', 'legacy-0.3.31.0.tsv', '86c64032f16662f0ead3e26efaa51f1b2030a6dcd0184da261874cbf8f78c231dec473cec1bdfac0ce80ef812f750adf'],
  ['0.3.31.1', 'legacy-0.3.31.1.tsv', 'fda4d71b5e95ffb2e3b65732edabb0afa090536fae62cebaf9f7a84ce652867e7d21be04eaaa023bece11cd69bb668b1'],
  ['0.3.32.0', 'legacy-0.3.32.0.tsv', '049f5c7e0787dcd85a906912ccfd2fcc07dbe8ca06f4df868757339cafc7fd707a3cc0d1a4c87b28b4835244c7985489'],
];

function predecessorInventories(load = file => fs.readFileSync(path.join(__dirname, file))) {
  return predecessors.map(([version, file, expected]) => {
    const bytes = load(file);
    ensure(digest(bytes) === expected, 'LEGACY_DRIFT');
    return version + '\n' + bytes.toString('utf8');
  });
}

function templates(root = templateRoot) {
  return Object.fromEntries(Object.entries(hashes).map(([name, hash]) => {
    const bytes = fs.readFileSync(path.join(root, name));
    ensure(digest(bytes) === hash, 'TEMPLATE_DRIFT_' + name);
    return [name, bytes.toString('utf8')];
  }));
}

function replace(text, key, value) {
  const match = text.split(key);
  ensure(match.length === 2, 'ANCHOR_' + key);
  return match[0] + value + match[1];
}

function span(text, begin, end, value) {
  const offset = text.indexOf(begin);
  const limit = text.indexOf(end, offset + begin.length);
  ensure(offset >= 0 && limit > offset && text.lastIndexOf(begin) === offset, 'SPAN_' + begin);
  return replace(text, text.slice(offset, limit), value);
}

// Keep builder-owned language/plugin initialization, the two-pass WriteUninstaller
// protocol, assisted MUI and size checks. Never include builder's file/removal macros.
function transform(script, defines, pinned = templates()) {
  ensure(require('app-builder-lib/package.json').version === '26.15.3', 'BUILDER_DRIFT');
  ensure(defines.APP_GUID === guid && defines.UNINSTALL_APP_KEY === guid &&
    defines.PRODUCT_FILENAME === 'Draftbound' && defines.APP_64 && defines.COMPRESSION_METHOD === '7z' &&
    defines.COMPRESS === 'auto' && defines.UNINSTALLER_ICON && defines.UNINSTALLER_OUT_FILE &&
    ['ONE_CLICK','INSTALL_MODE_PER_ALL_USERS','APP_32','APP_ARM64','APP_PACKAGE_URL','APP_BUILD_DIR',
     'DELETE_APP_DATA_ON_UNINSTALL','MULTIUSER_INSTALLMODE_ALLOW_ELEVATION','ENABLE_LOGGING_ELECTRON_BUILDER',
     'MENU_FILENAME','UNINSTALL_REGISTRY_KEY_2'].every(key => !Object.hasOwn(defines, key)), 'UNSUPPORTED_TARGET');
  const original = pinned['installer.nsi'];
  ensure(script.endsWith(original), 'SCRIPT_DRIFT');
  const header = script.slice(0, -original.length);
  ensure((header.match(/^!include "[^"\r\n]*[\\/]installer\.nsh"$/gm) ?? []).length === 1 &&
    !/customFiles_|registerFileAssociations|DB_GUARD_ADAPTER|^\s*(Section|Function)\b/im.test(header), 'HEADER_DRIFT');

  let body = original.slice(original.indexOf('!include "common.nsh"'));
  let common = span(pinned['common.nsh'], '!macro setLinkVars', '!macro skipPageIfUpdated', '');
  common = replace(common, '    SetOutPath $INSTDIR', '    !error "Installer path logging is disabled"');
  body = replace(body, '!include "common.nsh"', common);
  // Never create a shell folder before validation or switch the initiating account.
  let multi = replace(pinned['multiUser.nsh'], '!define KF_FLAG_CREATE 0x00008000', '!define KF_FLAG_CREATE 0');
  multi = replace(multi, '!insertmacro UAC_RunElevated', '!insertmacro DB_STOP');
  body = replace(body, '!include "multiUser.nsh"', multi);
  const ui = span(pinned['multiUserUi.nsh'], '${Switch} $0', 'ShowWindow $HWNDPARENT ${SW_SHOW}', '')
    .replaceAll('!insertmacro UAC_RunElevated', '!insertmacro DB_STOP');
  let pages = replace(pinned['assistedInstaller.nsh'], '!include multiUserUi.nsh', ui);
  pages = span(pages, '    !include StrContains.nsh', '\n  !endif', [
    '    !define MUI_PAGE_CUSTOMFUNCTION_PRE DraftboundChooseDirectory',
    '    !insertmacro MUI_PAGE_DIRECTORY',
    '    Function DraftboundChooseDirectory',
    '      ${If} $DBInstallLocation != ""',
    '        Abort',
    '      ${EndIf}',
    '    FunctionEnd',
  ].join('\n'));
  const guard = replace(read('Guard.nsh'), '!include "Workspace.nsh"', read('Workspace.nsh')).replaceAll('\r\n', '\n');
  const boundary = guard.indexOf('!ifdef BUILD_UNINSTALLER\n  Function un.onInit');
  ensure(boundary > 0, 'MISSING_REMOVAL');
  body = replace(body, '!include "assistedInstaller.nsh"', guard.slice(0, boundary) + pages);
  const process = pinned['include/allowOnlyOneInstallerInstance.nsh'];
  const singleton = process.slice(process.indexOf('!macro ALLOW_ONLY_ONE_INSTALLER_INSTANCE'), process.indexOf('!macro CHECK_APP_RUNNING'));
  body = replace(body, '!include "allowOnlyOneInstallerInstance.nsh"', singleton + [
    '!macro CHECK_APP_RUNNING', '  Var /GLOBAL PowerShellPath',
    '  StrCpy $PowerShellPath "$SYSDIR\\WindowsPowerShell\\v1.0\\powershell.exe"',
    '  !insertmacro customCheckAppRunning', '!macroend',
  ].join('\n'));
  body = span(body, '  SetOutPath $INSTDIR', '  !ifmacrodef preInit', [
    '  !ifndef BUILD_UNINSTALLER',
    '    !insertmacro DB_CHECK_INVOCATION',
    '  !endif',
    '  InitPluginsDir',
    '  SetOutPath "$PLUGINSDIR"',
    '',
  ].join('\n'));
  body = replace(body, '    !insertmacro initMultiUser', '    !insertmacro DB_INIT_GUARD\n    !insertmacro initMultiUser');
  body = replace(body, '  !include "installUtil.nsh"', '');
  body = span(body, '    # If we\'re running a silent upgrade', '  !endif\nSectionEnd', '    !insertmacro DB_INSTALL\n');
  body = replace(body, '  !include "uninstaller.nsh"', guard.slice(boundary));
  ensure(!/uninstallOldVersion|handleUninstallResult|atomicRMDir|RMDir\s+\/r|SetOutPath\s+"?\$INSTDIR|UAC_RunElevated|Stop-Process|taskkill/i.test(body), 'UNSAFE_BRANCH');
  return '!define DB_GUARD_ADAPTER 1\n' + header + body;
}

function inventory(root, icon, uninstaller) {
  const result = [];
  const names = new Set();
  function add(name, file) {
    ensure(!/[\r\n\t:*?"<>|]/.test(name) && !names.has(name.toLowerCase()), 'INVALID_MEMBER');
    names.add(name.toLowerCase());
    const stat = fs.lstatSync(file);
    ensure(stat.isFile() && stat.nlink === 1, 'LINKED_MEMBER');
    result.push([name, stat.size, digest(fs.readFileSync(file))].join('\t'));
  }
  function visit(dir) {
    ensure(fs.lstatSync(dir).isDirectory(), 'INVALID_DIRECTORY');
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (fs.lstatSync(file).isDirectory()) visit(file);
      else add(path.relative(root, file).replaceAll('/', '\\'), file);
    }
  }
  visit(root);
  ensure(names.has('draftbound.exe') && names.has('resources\\app.asar') && result.length <= 2046, 'INCOMPLETE_RUNTIME');
  add('uninstallerIcon.ico', icon);
  if (uninstaller) add('Uninstall Draftbound.exe', uninstaller);
  return result.join('\n') + '\n';
}

function compileHelper(dir, manifest, additionalInputs = []) {
  ensure(path.isAbsolute(dir) && !/[,$"\r\n]/.test(dir), 'UNSAFE_BUILD_PATH');
  const exe = path.join(dir, 'Draftbound.Guard.exe');
  const resource = path.join(dir, 'inventory.tsv');
  ensure(!fs.existsSync(exe), 'HELPER_EXISTS');
  fs.writeFileSync(resource, manifest, { flag: 'wx' });
  const compiler = path.resolve(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  execFileSync(compiler, ['/nologo','/noconfig','/target:exe','/platform:x64','/optimize+','/warnaserror+','/codepage:65001',
    '/r:System.dll','/r:System.Core.dll','/r:System.Xml.dll','/r:System.Runtime.Serialization.dll',
    '/out:' + exe, '/resource:' + resource + ',inventory',
    ...sourceFiles.map(name => path.join(__dirname, name)), ...additionalInputs],
    { cwd: dir, windowsHide: true, timeout: 30000, stdio: 'pipe' });
  return exe;
}

async function adaptNsis({ recorder, token, defines, script, invoke }) {
  const transformed = transform(script, defines);
  const packed = recorder.afterPacks.get('x64');
  ensure(packed && path.resolve(recorder.projectRoot) === path.resolve(__dirname, '../..'), 'WRONG_PROJECT');
  const version = windowsBuildVersion(JSON.parse(fs.readFileSync(path.join(recorder.projectRoot, 'package.json'), 'utf8')));
  const runtime = inventory(packed.appOutDir, defines.UNINSTALLER_ICON, token.helper ? null : defines.UNINSTALLER_OUT_FILE);
  // Match Guard.Clean's absolute path ceiling before any process shutdown.
  const longest = Math.max(...runtime.trimEnd().split('\n').map(row => row.split('\t', 1)[0].length));
  const workspaceLimit = Math.min(216, 248 - '\\dbx\\payload\\'.length - longest);
  ensure(workspaceLimit > 0, 'STAGING_PATH_TOO_LONG');
  const baselines = predecessorInventories();
  const mode = token.helper ? 'remove' : 'install';
  const manifest = [mode, version, 'manual-only', runtime, ...baselines].join('\n');
  const sourceHash = digest([...sourceFiles,'adapter.cjs','Guard.nsh','Workspace.nsh','templates.json'].map(read).join('\n') +
    fs.readFileSync(path.join(recorder.projectRoot, 'desktop/installer.nsh')) +
    fs.readFileSync(path.join(recorder.projectRoot, 'desktop/installer-running.nsh')) + baselines.join('\n'));
  const dir = fs.mkdtempSync(path.join(recorder.expectedOutDir, '.installer-guard-'));
  try {
    const exe = compileHelper(dir, manifest);
    const hash = digest(fs.readFileSync(exe), 'sha512');
    const evidence = { sourceHash, scriptHash: digest(transformed), inventoryHash: digest(runtime), helperSha512: hash };
    if (token.helper) recorder.guardPass = evidence;
    else {
      ensure(recorder.guardPass?.sourceHash === sourceHash &&
        recorder.guardPass.inventoryHash === digest(runtime.slice(0, runtime.lastIndexOf('Uninstall Draftbound.exe\t'))), 'PASS_DRIFT');
      token.guard = { remove: recorder.guardPass, install: evidence, version, inventory: runtime };
    }
    const result = await invoke({
      ...defines, DB_GUARD_FILE: exe, DB_GUARD_HASH: hash, DB_WORKSPACE_LIMIT: workspaceLimit,
    }, transformed);
    ensure(digest(fs.readFileSync(exe), 'sha512') === hash, 'HELPER_DRIFT');
    return result;
  } finally {
    for (const name of ['inventory.tsv','Draftbound.Guard.exe']) {
      const file = path.join(dir, name);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    fs.rmdirSync(dir);
  }
}

module.exports = { adaptNsis, transform, templates, inventory, predecessorInventories, compileHelper, digest };
