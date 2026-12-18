import { compareRecoveryText } from '../recovery-text-diff.mjs';

function comparisonOf(scene) {
  if (scene.comparison && Array.isArray(scene.comparison.hunks)) return scene.comparison;
  let saved = typeof scene.savedText === 'string' ? scene.savedText : null;
  const recovered = scene.removed === true ? null : typeof scene.recoveredText === 'string' ? scene.recoveredText : '';
  // Older preview APIs only return a recovered prefix. Its missing tail is not a deletion.
  if (scene.truncated === true && saved !== null && recovered !== null)
    saved = saved.slice(0, recovered.length).replace(/[\uD800-\uDBFF]$/u, '');
  const comparison = compareRecoveryText(saved, recovered);
  return scene.truncated === true ? { ...comparison, limited: true } : comparison;
}

/** A read-only text comparison; manuscript values are always inserted as text, never HTML. */
export function createRecoveryComparison(scene, { n, tr }) {
  const comparison = comparisonOf(scene);
  const wrap = n('section', 'recovery-comparison');
  const counts = comparison.counts;
  if (comparison.equal) {
    wrap.append(n('p', 'helper recovery-diff-summary', comparison.limited
      ? tr('Im verfügbaren Textausschnitt sind keine Unterschiede sichtbar.', 'No differences are visible in the available excerpt.')
      : tr('Der gespeicherte und der wiederhergestellte Text sind gleich.', 'The saved and recovered text are identical.')));
  } else if (comparison.limited && counts.changed + counts.added + counts.deleted === 0) {
    wrap.append(n('p', 'helper recovery-diff-summary', tr(
      'Die Texte unterscheiden sich. Die Änderungen konnten innerhalb der Vorschaugrenzen nicht eingegrenzt werden.',
      'The texts differ. The changes could not be located within the preview limits.'
    )));
  } else {
    const heading = comparison.limited ? tr('Zeilenvergleich (mindestens)', 'Line comparison (at least)')
      : tr('Zeilenvergleich', 'Line comparison');
    wrap.append(n('p', 'helper recovery-diff-summary', tr(
      `${heading}: ${counts.changed} geändert · ${counts.added} hinzugefügt · ${counts.deleted} entfernt`,
      `${heading}: ${counts.changed} changed · ${counts.added} added · ${counts.deleted} removed`
    )));
  }
  if (comparison.limited) wrap.append(n('p', 'recovery-note', tr(
    'Der Vergleich ist gekürzt. Weitere Änderungen können außerhalb der angezeigten Ausschnitte liegen.',
    'The comparison is shortened. Further changes may be outside the displayed excerpts.'
  )));
  else if (comparison.excerptLimited) wrap.append(n('p', 'helper', tr(
    'Lange Textstellen sind als Ausschnitt dargestellt; die Änderungszählung bezieht sich auf den vollständigen Vergleich.',
    'Long passages are shown as excerpts; the change counts refer to the complete comparison.'
  )));

  if (comparison.hunks.length) {
    const table = n('table', 'recovery-diff-table');
    table.append(n('caption', '', tr('Geänderte Textstellen', 'Changed passages')));
    const head = n('thead'), header = n('tr');
    for (const label of [tr('Änderung', 'Change'), tr('Gespeichert', 'Saved'), tr('Wiederhergestellt', 'Recovered')]) {
      const cell = n('th', '', label);
      cell.setAttribute('scope', 'col');
      header.append(cell);
    }
    head.append(header);
    const body = n('tbody');
    for (const hunk of comparison.hunks.slice(0, 40)) {
      const row = n('tr', `recovery-diff-row recovery-diff-row-${hunk.kind}`);
      const label = hunk.kind === 'added' ? tr('Hinzugefügt', 'Added')
        : hunk.kind === 'deleted' ? tr('Entfernt', 'Removed') : tr('Geändert', 'Changed');
      const name = n('th', 'recovery-diff-kind', label);
      name.setAttribute('scope', 'row');
      const locations = [];
      if (hunk.beforeLine != null) locations.push(hunk.beforeLine);
      if (hunk.afterLine != null) locations.push(hunk.afterLine);
      if (locations.length) name.append(n('small', 'helper', `${tr('Zeile', 'Line')} ${locations.join(' → ')}`));
      row.append(name);
      for (const side of ['before', 'after']) {
        const cell = n('td');
        const text = n('div', 'user-content recovery-diff-text');
        const excluded = side === 'before' ? 'added' : 'removed';
        const pieces = Array.isArray(hunk.segments) ? hunk.segments.filter(piece => piece.kind !== excluded) : [];
        if (pieces.length) {
          for (const piece of pieces) {
            const tag = piece.kind === 'added' ? 'ins' : piece.kind === 'removed' ? 'del' : 'span';
            text.append(n(tag, piece.kind === 'equal' ? '' : `recovery-diff-${piece.kind}`, piece.text));
          }
        } else text.textContent = hunk[side] || '';
        if (text.textContent && !text.textContent.trim()) text.append(n('span', 'helper recovery-diff-empty',
          /[\r\n]/u.test(text.textContent) ? tr('Zeilenumbruch', 'Line break') : tr('Leerzeichen', 'Whitespace')));
        else if (!text.textContent) text.append(n('span', 'helper recovery-diff-empty',
          side === 'before' && scene.savedText === null
            ? tr('Im gespeicherten Stand nicht vorhanden.', 'Not present in the saved version.')
            : side === 'after' && scene.removed === true
              ? tr('Im wiederhergestellten Stand nicht vorhanden.', 'Not present in the recovered version.')
              : tr('Leer', 'Empty')));
        cell.append(text);
        row.append(cell);
      }
      body.append(row);
    }
    table.append(head, body);
    wrap.append(table);
  }

  const details = n('details', 'recovery-original-preview');
  details.append(n('summary', '', tr('Textvorschau anzeigen', 'Show text preview')));
  const grid = n('div', 'compare-grid');
  for (const [heading, value] of [
    [tr('Gespeichert', 'Saved'), typeof scene.savedText === 'string' ? scene.savedText
      : tr('Im gespeicherten Stand nicht vorhanden.', 'Not present in the saved version.')],
    [tr('Wiederhergestellt', 'Recovered'), scene.removed === true
      ? tr('Im wiederhergestellten Stand nicht vorhanden.', 'Not present in the recovered version.')
      : typeof scene.recoveredText === 'string' ? scene.recoveredText : ''],
  ]) {
    const column = n('section');
    column.append(n('h5', '', heading), n('pre', 'user-content', value));
    grid.append(column);
  }
  details.append(grid);
  if (scene.truncated === true) details.append(n('p', 'recovery-note', tr(
    'Gekürzt: angezeigt wird nur der Anfang des Textes.', 'Shortened: only the beginning of the text is shown.'
  )));
  wrap.append(details);
  return wrap;
}
