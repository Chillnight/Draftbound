import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const sourceRoot = process.env.DRAFTBOUND_INSTALLER_SOURCE_ROOT
  ? resolve(process.env.DRAFTBOUND_INSTALLER_SOURCE_ROOT)
  : fileURLToPath(new URL('../', import.meta.url));
const read = relative => readFileSync(join(sourceRoot, relative), 'utf8');
const readBytes = relative => readFileSync(join(sourceRoot, relative));
const installer = read('desktop/installer.nsh');
const guard = read('scripts/installer/Guard.nsh');
const builder = read('electron-builder.yml');

function bitmapInfo(bytes) {
  assert.equal(bytes.readUInt16LE(0), 0x4d42, 'expected a Windows BMP file');
  return {
    width: bytes.readInt32LE(18),
    height: bytes.readInt32LE(22),
    bitsPerPixel: bytes.readUInt16LE(28),
    compression: bytes.readUInt32LE(30),
  };
}

function bitmapPixel(bytes, x, y) {
  const { width, height, bitsPerPixel } = bitmapInfo(bytes);
  assert.equal(bitsPerPixel, 24);
  const stride = Math.ceil((width * 3) / 4) * 4;
  const offset = bytes.readUInt32LE(10) + (height - 1 - y) * stride + x * 3;
  return [bytes[offset + 2], bytes[offset + 1], bytes[offset]];
}

test('update navigation uses a concise action and keeps Cancel localized by MUI', () => {
  const page = installer.slice(installer.indexOf('!macro customPageAfterChangeDir'));
  assert.match(page, /MUI_HEADER_TEXT "Draftbound aktualisieren"/);
  assert.match(page, /MUI_HEADER_TEXT "Update Draftbound"/);
  const actionCaption = page.match(/SendMessage \$0 \$\{WM_SETTEXT\} 0 \"STR:([^\"]+)\"/)?.[1];
  assert.equal(actionCaption, 'Update');
  assert.equal(actionCaption.length, 6, 'keep the update action concise');
  assert.doesNotMatch(page, /GetDlgItem \$0 \$HWNDPARENT 2[\s\S]*?WM_SETTEXT/);
  assert.doesNotMatch(installer.split('Function DraftboundUpdatePageLeave')[0], /MB_YESNO|DraftboundUpdateConsentDone/);
  assert.match(page, /MB_YESNO\|MB_ICONQUESTION\|MB_DEFBUTTON2 "\$\(DBProtectConfirm\)"/);
  assert.match(page, /EM_SETREADONLY/);
  assert.match(page, /leave Cancel to the localized MUI resource/);
});

test('one target and one update confirmation fit the assisted page in both languages', () => {
  const page = installer.slice(installer.indexOf('Function DraftboundUpdatePageCreate'));
  const controls = [...page.matchAll(/\$\{NSD_Create(?:Label|Text)\} 0u (\d+)u 100% (\d+)u/g)];
  assert.equal(controls.length, 8);
  assert.match(page, /\$DBProtectionRequired == "1"\s+\$\{NSD_CreateLabel\} 0u 105u 100% 34u "\$\(DBProtectHint\)"/);
  for (const [, top, height] of controls) assert.ok(Number(top) + Number(height) <= 140);
  assert.equal((page.match(/NSD_CreateText/g) ?? []).length, 1);
  assert.doesNotMatch(page, /DB_STORAGE_PAGE|DB_UPDATE_CHECK_PAGE|selected earlier|zuvor gewählte/);
});

test('brand artwork uses supported MUI sizes and remains outside app package files', () => {
  assert.match(builder, /^  installerHeader: installer-header\.bmp\r?$/m);
  assert.match(builder, /^  installerSidebar: installer-sidebar\.bmp\r?$/m);
  assert.match(builder, /^  uninstallerSidebar: installer-sidebar\.bmp\r?$/m);
  assert.match(builder, /^  - "!desktop\/installer-header\.bmp"\r?$/m);
  assert.match(builder, /^  - "!desktop\/installer-sidebar\.bmp"\r?$/m);

  const header = readBytes('desktop/installer-header.bmp');
  const sidebar = readBytes('desktop/installer-sidebar.bmp');
  assert.deepEqual(bitmapInfo(header), { width: 150, height: 57, bitsPerPixel: 24, compression: 0 });
  assert.deepEqual(bitmapInfo(sidebar), { width: 164, height: 314, bitsPerPixel: 24, compression: 0 });
  assert.deepEqual(bitmapPixel(header, 20, 20), [0x18, 0x3f, 0x44]);
  assert.deepEqual(bitmapPixel(sidebar, 80, 180), [0x18, 0x3f, 0x44]);
});

test('installer controls retain the platform font and Windows color defaults', () => {
  assert.doesNotMatch(installer + guard, /\bSetFont\b|MUI_TEXTCOLOR|MUI_BGCOLOR/);
});

test('assisted setup guides personal storage to the app and distinguishes recovery actions', () => {
  for (const key of ['DBFolderHint','DBFolderLabel','DBFinishTitle','DBFinishHint','DBBlocked','DBStorageHelp',
    'DBOccupied','DBUnknownFiles','DBManual','DBIncomplete','DBProtectHint','DBProtectConfirm','DBInterrupted','DBPermissions','DBExisting']) {
    for (const locale of [1031, 1033]) assert.ok((installer + guard).includes('LangString ' + key + ' ' + locale + ' "'));
  }
  assert.match(installer, /MUI_DIRECTORYPAGE_TEXT_TOP "\$\(DBFolderHint\)"/);
  assert.match(installer, /MUI_FINISHPAGE_TEXT "\$\(DBFinishHint\)"/);
  assert.match(installer, /&Programmordner \(schreibgeschützt\)/);
  assert.match(installer, /&Program folder \(read-only\)/);
  assert.match(guard, /\$DBInstallLocation != ""\s+StrCpy \$R0 "\$\(DBUnknownFiles\)"/);
  assert.match(guard, /\$DBGuardStatus == "14"\s+StrCpy \$R0 "\$\(DBInterrupted\)"/);
});
