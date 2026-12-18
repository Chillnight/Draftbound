export async function renderBookPDF(BrowserWindow, url, trim, bookParagraphs) {
  const original = new URL(url);
  const response = await fetch(`${original.origin}/api/print`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: original.searchParams.get('sessionId'), version: original.searchParams.has('version') ? Number(original.searchParams.get('version')) : null, trim, bookParagraphs }),
    signal: AbortSignal.timeout(15000),
  });
  const snapshot = await response.json();
  if (!response.ok) throw new Error(snapshot.error || 'Druckansicht konnte nicht erstellt werden.');
  if (typeof snapshot.path !== 'string' || !/^\/api\/print\/[\w-]+$/.test(snapshot.path))
    throw new Error('Ungültige Druckansicht.');
  const output = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false },
  });
  output.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  output.webContents.on('will-navigate', (event, destination) => {
    if (new URL(destination).origin !== new URL(url).origin) event.preventDefault();
  });
  try {
    await output.loadURL(`${original.origin}${snapshot.path}`);
    const loaded = await output.webContents.executeJavaScript("document.fonts.ready.then(() => document.body.hasAttribute('data-trim'))");
    if (!loaded) throw new Error('Diese Druckansicht ist abgelaufen. Öffne den PDF-Export erneut.');
    // A loaded snapshot is not a guarantee that every raster has decoded.
    // Never return a successful PDF with a missing manuscript illustration.
    const picturesReady = await output.webContents.executeJavaScript(
      'Promise.all(Array.from(document.images, image => image.decode().then(() => image.naturalWidth > 0))).then(results => results.every(Boolean)).catch(() => false)'
    );
    if (!picturesReady) throw new Error('Mindestens ein Manuskriptbild konnte für den PDF-Export nicht geladen werden.');
    return await output.webContents.printToPDF({
      generateTaggedPDF: true,
      printBackground: false,
      displayHeaderFooter: false,
      preferCSSPageSize: true,
      scale: 1,
      pageSize: trim === 'paperback' ? { width: 127 / 25.4, height: 203 / 25.4 } : trim === 'a4' ? 'A4' : 'A5',
    });
  } finally {
    output.destroy();
  }
}
