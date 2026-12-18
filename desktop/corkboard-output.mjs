import fs from 'node:fs/promises';
import path from 'node:path';
import { assertNoSymlinkComponents } from '../series.mjs';
import { writeFileAtomic } from '../storage/storage-error.mjs';

const outputPath = /^\/api\/corkboard\/output\/[0-9a-f-]{36}$/i;
const forbiddenBasename = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i;

function inside(directory, file) {
  if (!directory) return false;
  const relative = path.relative(path.resolve(directory), file);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}

async function outputIdentity(filename, format, protectedRoots) {
  if (!path.isAbsolute(filename) || path.extname(filename).toLowerCase() !== '.' + format || forbiddenBasename.test(path.basename(filename)) ||
      protectedRoots.some(directory => inside(directory, filename))) throw new Error('Wähle eine Ausgabedatei außerhalb der Draftbound-Projektordner.');
  await assertNoSymlinkComponents(filename, { allowMissing: true });
  try {
    const info = await fs.stat(filename);
    if (!info.isFile()) throw new Error('Das Ausgabeziel ist keine Datei.');
    return [info.dev, info.ino, info.size, info.mtimeMs].join(':');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function createCorkboardOutput({ BrowserWindow, dialog, window, backendUrl, documents, getProtectedRoots, tr }) {
  let busy = false;
  return async function output(options) {
    if (busy) throw new Error('Ein Corkboard-Druckauftrag läuft bereits.');
    if (!options || !['pdf', 'svg', 'print', 'preview'].includes(options.format) || typeof options.path !== 'string' || !outputPath.test(options.path)) throw new Error('Ungültiger Druckauftrag.');
    busy = true;
    let printWindow;
    try {
      const url = new URL(options.path, backendUrl).href;
      const format = options.format;
      const identityRoots = getProtectedRoots();
      let destination, identity;
      if (format === 'pdf' || format === 'svg') {
        const choice = await dialog.showSaveDialog(window, { title: tr('Corkboard exportieren', 'Export Corkboard'),
          defaultPath: path.join(documents, `Corkboard.${format}`), filters: [{ name: format.toUpperCase(), extensions: [format] }] });
        if (choice.canceled || !choice.filePath) return { canceled: true };
        destination = path.resolve(choice.filePath);
        identity = await outputIdentity(destination, format, identityRoots);
      }
      let bytes;
      if (format === 'svg') {
        const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/svg+xml')) throw new Error('Diese Corkboard-Ausgabe ist abgelaufen.');
        bytes = Buffer.from(await response.arrayBuffer());
      } else {
        printWindow = new BrowserWindow({ show: false, parent: format === 'preview' ? window : undefined, width: 1000, height: 780,
          webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false } });
        printWindow.removeMenu();
        printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        printWindow.webContents.on('will-navigate', (event, destinationUrl) => { if (destinationUrl !== url) event.preventDefault(); });
        await printWindow.loadURL(url);
        const ready = await printWindow.webContents.executeJavaScript("document.fonts.ready.then(() => document.body.hasAttribute('data-board-ready'))");
        if (!ready) throw new Error('Diese Corkboard-Druckansicht ist abgelaufen.');
        if (format === 'preview') {
          printWindow.show();
          printWindow = null;
          return { preview: true };
        }
        if (format === 'print') {
          return await new Promise((resolve, reject) => printWindow.webContents.print({ silent: false, printBackground: true }, (success, failure) => {
            if (success) resolve({ submitted: true });
            else if (/cancel/iu.test(failure ?? '')) resolve({ canceled: true });
            else reject(new Error('Der Druckauftrag wurde nicht angenommen.'));
          }));
        }
        bytes = await printWindow.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, generateTaggedPDF: true });
      }
      if (await outputIdentity(destination, format, [...identityRoots, ...getProtectedRoots()]) !== identity) throw new Error('Die Ausgabedatei wurde zwischenzeitlich verändert.');
      await writeFileAtomic(destination, bytes, { exclusive: identity === null });
      return { saved: true };
    } finally {
      if (printWindow && !printWindow.isDestroyed()) printWindow.destroy();
      busy = false;
    }
  };
}
