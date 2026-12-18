import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import releaseVersions from '../release-version.cjs';

const installer = readFileSync(new URL('../desktop/installer.nsh', import.meta.url), 'utf8');
const versionHeader = readFileSync(new URL('../desktop/installer-version.nsh', import.meta.url), 'utf8');
const builder = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8');
const metadata = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const releaseVersion = releaseVersions.releaseVersion(metadata);
const windowsBuildVersion = releaseVersions.windowsBuildVersion(metadata);

test('corrective build version stays in shared metadata and the generated NSIS header', () => {
  assert.match(metadata.version, /^\d+\.\d+\.\d+$/);
  assert.ok(Number.isInteger(metadata.draftboundBuildRevision) && metadata.draftboundBuildRevision >= 0);
  assert.match(builder, new RegExp(`^buildVersion: ${windowsBuildVersion.replaceAll('.', '\\.')}\\r?$`, 'm'));
  assert.match(builder, new RegExp(`^buildNumber: ['"]${metadata.draftboundBuildRevision}['"]\\r?$`, 'm'));
  assert.match(versionHeader, new RegExp(`^!define DB_RELEASE_VERSION "${releaseVersion.replaceAll('.', '\\.')}"$`, 'm'));
  assert.match(versionHeader, new RegExp(`^!define DB_WINDOWS_BUILD_VERSION "${windowsBuildVersion.replaceAll('.', '\\.')}"$`, 'm'));
});

test('corrective comparison uses the PE version on every install and records full DisplayVersion', () => {
  assert.match(installer, /!include "\$\{BUILD_RESOURCES_DIR\}\\installer-version\.nsh"/);
  assert.doesNotMatch(installer, /!if "\$\{VERSION\}" == "0\.2\.4"/);
  assert.match(installer, /GetDLLVersion "\$DBInstallLocation\\\$\{APP_EXECUTABLE_FILENAME\}"[\s\S]*?VersionCompare\} "\$DBInstalledBuildVersion" "\$\{DB_WINDOWS_BUILD_VERSION\}" \$DBBuildVersionOrder/);
  assert.match(installer, /StrCpy \$DBInstalledBuildVersion ""/);
  const registration = readFileSync(new URL('../scripts/installer/Registration.cs', import.meta.url), 'utf8');
  assert.match(registration, /\{ "DisplayVersion", version \}/);
  assert.match(installer, /DB_GUARD inspect[\s\S]*GetDLLVersion[\s\S]*?\$DBInstalledBuildVersion == ""\s+Goto DraftboundVersionCompareFailed/);
  assert.match(installer, /kein Downgrade auf Version \$\{DB_RELEASE_VERSION\}/);
  assert.match(installer, /cannot downgrade it to version \$\{DB_RELEASE_VERSION\}/);
  assert.match(installer, /Version \$DBInstalledBuildVersion wird auf \$\{DB_RELEASE_VERSION\} aktualisiert/);
  assert.match(installer, /Version \$DBInstalledBuildVersion will be updated to \$\{DB_RELEASE_VERSION\}/);
});

test('NSIS installer uses the reviewed update flow include', () => {
  assert.match(builder, /^nsis:\r?\n(?:.*\r?\n)*?  include: desktop\/installer\.nsh\r?$/m);
  assert.match(builder, /^  deleteAppDataOnUninstall: false\r?$/m);
});

test('registered installs are detected by app registry path and version in both hives', () => {
  assert.match(installer, /ReadRegStr \$DBHKCUPath HKCU "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation/);
  assert.match(installer, /ReadRegStr \$DBHKLMPath HKLM "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation/);
  assert.match(installer, /ReadRegStr \$DBInstalledVersion HKCU "\$\{UNINSTALL_REGISTRY_KEY\}" DisplayVersion/);
  assert.match(installer, /ReadRegStr \$DBInstalledVersion HKLM "\$\{UNINSTALL_REGISTRY_KEY\}" DisplayVersion/);
  assert.match(installer, /GetDLLVersion "\$DBInstallLocation\\\$\{APP_EXECUTABLE_FILENAME\}"/);
  assert.match(installer, /DraftboundCustomInitDone:/);
  assert.match(installer, /!ifndef BUILD_UNINSTALLER[\s\S]*?!macro customInit[\s\S]*?!macroend/);
  assert.match(installer, /!macro customInstallmode[\s\S]*?\$DBInstallRoot == "HKLM"[\s\S]*?\$isForceMachineInstall "1"[\s\S]*?\$DBInstallRoot == "HKCU"[\s\S]*?\$isForceCurrentInstall "1"/);
});

test('setup rejects app requests and silent installation without pre-approving an upgrade', () => {
  const guard = readFileSync(new URL('../scripts/installer/Guard.nsh', import.meta.url), 'utf8');
  const invocation = guard.split('!macro DB_CHECK_INVOCATION')[1].split('!macroend')[0];
  assert.match(invocation, /^\s*\$\{If\} \$\{isUpdated\}\s+StrCpy \$DBGuardStatus "18"\s+!insertmacro DB_STOP\s+\$\{EndIf\}/);
  assert.match(invocation, /!ifndef BUILD_UNINSTALLER\s+\$\{If\} \$\{Silent\}\s+SetErrorLevel 1\s+Quit\s+\$\{EndIf\}\s+!endif/);
  assert.deepEqual(guard.match(/DB_SET_PROCESS_ENV "DB_UPDATING" .+/g), ['DB_SET_PROCESS_ENV "DB_UPDATING" "0"']);
  assert.doesNotMatch(installer + guard, /DRAFTBOUND_(?:EXPECTED_UPDATE|UPDATE_ATTEMPT)|WaitForSingleObject|isForceRun|--updated/);
  assert.equal((installer.match(/StrCpy \$DBUpdateAccepted "1"/g) ?? []).length, 1);
});

test('the native guard requires a manual manifest and rejects automated setup before inspecting the target', () => {
  const adapter = readFileSync(new URL('../scripts/installer/adapter.cjs', import.meta.url), 'utf8');
  const native = readFileSync(new URL('../scripts/installer/Guard.cs', import.meta.url), 'utf8');
  assert.match(adapter, /const manifest = \[mode, version, 'manual-only', runtime, \.\.\.baselines\]\.join\('\\n'\)/);
  assert.match(native, /Require\(lines\.Length > 2 && lines\[2\] == "manual-only", "manual-only"\)/);
  assert.match(native, /Require\(!updating && \(lines\[0\] == "remove" \|\| interactive\), "manual-only"\)/);
  assert.match(native, /bool updating = Flag\("DB_UPDATING"\)[^\n]*;\s+CheckInvocation\(lines, updating, interactive\);[\s\S]*?Member\.Parse\(lines\.Skip\(3\)[\s\S]*?Clean\(Env\("DB_DESTINATION"\)\)/);
  assert.doesNotMatch(adapter + native, /release-config\.json|repositoryId|CheckAttempt|CheckProcess|DRAFTBOUND_(?:EXPECTED_UPDATE|UPDATE_ATTEMPT)|stageFingerprint/);
  assert.match(native, /Action check = [\s\S]*?Registration\.Current\(\)[\s\S]*?Storage\(tree, target, config, library, recovery\) == storage[\s\S]*?transaction\.Apply\(payload, check,/);
});

test('equal and newer installs stop before update confirmation', () => {
  assert.match(installer, /\$\{VersionCompare\} "\$DBInstalledVersion" "\$\{DB_RELEASE_VERSION\}" \$DBVersionOrder/);
  assert.match(installer, /\$\{VersionCompare\} "\$DBInstalledBuildVersion" "\$\{DB_WINDOWS_BUILD_VERSION\}" \$DBBuildVersionOrder/);
  assert.match(installer, /Draftbound \$\{DB_RELEASE_VERSION\} ist bereits installiert\./);
  assert.match(installer, /Draftbound \$\{DB_RELEASE_VERSION\} is already installed\.[\s\S]*?SetErrorLevel 0\s+Quit/);
  assert.match(installer, /Dieses Setup kann kein Downgrade/);
  assert.match(installer, /This setup cannot downgrade/);
});

test('older or legacy installs require consent and remain pinned to their registered path', () => {
  assert.doesNotMatch(installer, /DraftboundUpdateConsentDone/);
  assert.equal((installer.match(/MB_YESNO/g) ?? []).length, 1);
  assert.match(installer, /Function DraftboundUpdatePageLeave\s+\$[{]If[}] \$DBProtectionRequired == "1"[\s\S]*?\$[{]EndIf[}]\s+StrCpy \$DBUpdateAccepted "1"/);
  assert.match(installer, /StrCpy \$INSTDIR "\$DBInstallLocation"/);
  assert.match(installer, /Page custom DraftboundUpdatePageCreate DraftboundUpdatePageLeave/);
  assert.match(installer, /!insertmacro MUI_PAGE_INIT\s+Page custom DraftboundUpdatePageCreate/);
  assert.match(installer, /Function DraftboundUpdatePageLeave[\s\S]*?StrCpy \$INSTDIR "\$DBInstallLocation"/);
  assert.match(installer, /EM_SETREADONLY/);
  const guard = readFileSync(new URL('../scripts/installer/Guard.nsh', import.meta.url), 'utf8');
  assert.match(guard, /\$DBUpdateAccepted != "1"[\s\S]*?\$INSTDIR != \$DBInstallLocation[\s\S]*?DB_STOP[\s\S]*?DB_GUARD prepare/);
  assert.match(installer, /Draftbound aktualisieren/);
  assert.match(installer, /Update Draftbound/);
  assert.match(installer, /SendMessage \$0 \$\{WM_SETTEXT\} 0 \"STR:Update\"/);
  assert.doesNotMatch(installer, /SendMessage \$0 \$\{WM_SETTEXT\} 0 \"STR:(?:Abbrechen|Abort update)\"/);
});
