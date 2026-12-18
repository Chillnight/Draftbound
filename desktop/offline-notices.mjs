import fs from 'node:fs/promises';
import path from 'node:path';

const pageBytes = 256 * 1024;
const invalid = () => new Error('Invalid offline notice.');
async function openLocal(root, relative, limit) {
  let file = root;
  if (typeof relative !== 'string' || relative.length > 512 || /[\\:\0]/.test(relative)) throw invalid();
  for (const part of relative.split('/')) {
    if (!part || part === '.' || /[. ]$/.test(part)) throw invalid();
    file = path.join(file, part);
    if ((await fs.lstat(file)).isSymbolicLink()) throw invalid();
  }
  const info = await fs.lstat(file, {bigint:true});
  if (!info.isFile() || info.size > limit) throw invalid();
  const handle = await fs.open(file, 'r');
  try {
    const opened = await handle.stat({bigint:true});
    if (opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size) throw invalid();
    return {handle, size:Number(info.size)};
  } catch (error) {
    await handle.close();
    throw error;
  }
}

/** Only trusted catalog entries may select files. Never send paths or active HTML to the renderer. */
export function createNoticeReader({sourceRoot, resources, runtime, packaged, version}) {
  const root = packaged ? path.join(resources,'notices') : sourceRoot;
  let catalog;
  async function load() {
    const {handle} = await openLocal(root, 'LICENSES/notice-catalog.json', 128 * 1024);
    try {
      const entries = JSON.parse(await handle.readFile('utf8'));
      if (!Array.isArray(entries) || !entries.length || entries.length > 300 ||
          new Set(entries.map(entry => entry.id)).size !== entries.length ||
          entries.some(entry => ['id','de','en','path'].some(key => typeof entry[key] !== 'string' || !entry[key]))) throw invalid();
      return entries;
    } finally { await handle.close(); }
  }
  return async function read(id, offset = 0) {
    catalog ??= await load();
    if (id === undefined) return {version, entries:catalog.map(({id,de,en})=>({id,de,en}))};
    const item = catalog.find(entry=>entry.id===id);
    if (!item || !Number.isSafeInteger(offset) || offset < 0) throw invalid();
    const electron = item.path === 'LICENSE.electron.txt';
    const external = electron || item.path === 'LICENSES.chromium.html';
    const base = !external ? root : packaged ? runtime : path.join(sourceRoot,'node_modules/electron/dist');
    const {handle,size} = await openLocal(base, electron && !packaged ? 'LICENSE' : item.path, 32 * 1024 * 1024);
    try {
      if (offset >= size) throw invalid();
      const bytes = Buffer.alloc(Math.min(pageBytes, size-offset));
      const {bytesRead} = await handle.read(bytes, 0, bytes.length, offset);
      if (!bytesRead) throw invalid();
      const decoder = new TextDecoder(item.encoding === 'windows-1252' ? 'windows-1252' : 'utf-8', {ignoreBOM:true});
      let text = decoder.decode(bytes.subarray(0,bytesRead), {stream:offset+bytesRead<size});
      const next = offset + bytesRead - (decoder.encoding === 'utf-8' && offset+bytesRead<size
        ? Math.max(0,bytesRead-Buffer.byteLength(text)) : 0);
      if (next <= offset) throw invalid();
      if (item.path.endsWith('.html')) text = text.replace(/<[^<>]{1,2048}>/g,'')
        .replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&amp;','&');
      return {text,next:next<size?next:null};
    } finally { await handle.close(); }
  };
}
