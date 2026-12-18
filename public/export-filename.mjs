/** Keep the suggested file name valid for native dialogs and UTF-8 download headers. */
export function exportFilenameStem(title, fallback = 'Roman') {
  const clean = String(title || fallback).toWellFormed().replace(/[<>:"/\\|?*\x00-\x1f]/g, '-');
  const stem = Array.from(clean).slice(0, 100).join('').trim().replace(/[. ]+$/, '') || 'Roman';
  if (/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?: *\.|$)/i.test(stem))
    return '_' + Array.from(stem).slice(0, 99).join('').replace(/[. ]+$/, '');
  return stem;
}
