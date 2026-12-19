import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const main = readFileSync(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../desktop/preload.cjs', import.meta.url), 'utf8');
const studio = readFileSync(new URL('../public/studio.js', import.meta.url), 'utf8');

const section = (source, startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(start, -1, `missing section: ${startMarker}`);
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`);
  return source.slice(start, end);
};

test('alte Update-Einstellungen können keinen Netzwerk- oder Setup-Aufruf auslösen', () => {
  assert.doesNotMatch(main, /UpdateSession|createUpdateCredentialStore|createUpdateAttempts|safeStorage|reportUpdateAttempt|consumePendingUpdateCheckChoice/u);
  assert.doesNotMatch(main, /writing:(?:check-updates|download-update|get-update-state|install-update|update-credential-status|set-update-mode|snooze-update|reset-update-reminder)/u);
  assert.match(main, /process\.env\.DRAFTBOUND_CONFIG_DIR/u);
  assert.match(main, /process\.env\.DRAFTBOUND_DEFAULT_ROOT/u);
  assert.match(main, /Promise\.all\(\['HKCU','HKLM'\]/u);
  assert.match(main, /checkDirectories\(profileDirectories\)/u);
  assert.doesNotMatch(preload, /UpdateCredential|UpdateInstallTarget|setUpdateMode|snoozeUpdate|resetUpdateReminder/u);
  for (const api of ['checkUpdates','downloadUpdate','installUpdate','cancelUpdate','openUpdateReleases','onUpdateProgress']) assert.match(preload,new RegExp(api));
  assert.match(preload,/writing:update-progress/u);

  const preferenceInfo = section(main, '  const preferenceInfo = () => {', '  const info = async () =>');
  assert.match(preferenceInfo, /updateCheckMode/);
  assert.match(preferenceInfo, /delete savedPreferences\[key\]/);
  assert.doesNotMatch(preferenceInfo, /updateConfigured\s*:\s*true|updateAutoInstall\s*:\s*true/u);
  assert.doesNotMatch(main, /consumePendingUpdateCheckChoice/u);

  const startup = section(studio, ' async function ready() {', '  mount();return');
  assert.match(startup, /const info = await desktop\.library\(\)/);
  assert.match(startup, /await libraryScreen\(true, info\);\s*void beginStartupUpdateCheck\(\);/u);
  assert.match(preload, /checkStartupUpdates/u);
  assert.match(preload, /setStartupUpdateCheck/u);
  assert.doesNotMatch(startup, /checkUpdates|scheduleStartupUpdateCheck|updateCheckMode|updateConfigured|downloadUpdate/u);
});

test('Versionsdialog bleibt lokal und bietet deutsche und englische Release-Information', () => {
  const informationDialog = section(studio, ' async function updates(', ' function sceneTools(');
  assert.match(informationDialog, /updates\(checkNow = false\)/u);
  assert.match(informationDialog, /if \(checkNow === true\) await checkUpdates\(\);/u);
  assert.match(informationDialog, /Installierte Version/u);
  assert.match(informationDialog, /Installed version/u);
  assert.match(informationDialog, /Update prüfen/u);
  assert.match(informationDialog, /Check for updates/u);
  assert.match(informationDialog, /https:\/\/github\.com\/Chillnight\/Draftbound\/releases/u);
  assert.match(informationDialog, /desktop\.openUpdateReleases\(\)/u);
  assert.match(informationDialog, /navigator\.clipboard\.writeText\(releasesUrl\)/u);
  assert.doesNotMatch(informationDialog, /\bhref\s*=|window\.open|shell\.openExternal|\bfetch\s*\(/u);

  const settings = section(studio, ' async function options(){', ' async function updates(');
  assert.match(settings, /desktop\.setUI\(\{uiLanguage:language\.value,theme:theme\.value\}\)/u);
  assert.match(settings, /setUILanguage\(language\.value\)/u);
  assert.doesNotMatch(settings, /updateCheckMode|updateSnoozed|setUpdateMode|Update checks|Update-Prüfung/u);
  assert.match(settings, /button\('Updates','Updates'/u);
  assert.match(settings, /pendingSpelling !== ctx\.isProjectSpellingEnabled/u);
});
