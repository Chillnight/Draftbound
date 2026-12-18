import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecoveryComparison } from '../public/recovery-comparison.mjs';

class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.attributes = {}; this.value = ''; }
  append(...nodes) { this.children.push(...nodes); }
  setAttribute(key, value) { this.attributes[key] = value; }
  set textContent(value) { this.value = String(value); this.children = []; }
  get textContent() { return this.value + this.children.map(child => child.textContent).join(''); }
  all(tag) { return this.children.flatMap(child => [...(child.tagName === tag ? [child] : []), ...child.all(tag)]); }
}
const n = (tag, cls, text) => {
  const node = new Node(tag);
  node.className = cls || '';
  if (text !== undefined) node.textContent = text;
  return node;
};
const render = (scene, language = 'de') => createRecoveryComparison(scene, {
  n, tr: (de, en) => language === 'en' ? en : de,
});

test('changed words project onto their own saved and recovered columns, with semantic marks', () => {
  const view = render({ savedText: 'Die Tür ist offen.', recoveredText: 'Die Tür ist geschlossen.' });
  const cells = view.all('td');
  assert.equal(cells.length, 2);
  assert.match(cells[0].textContent, /offen/);
  assert.doesNotMatch(cells[0].textContent, /geschlossen/);
  assert.match(cells[1].textContent, /geschlossen/);
  assert.doesNotMatch(cells[1].textContent, /offen/);
  assert(view.all('del').length > 0);
  assert(view.all('ins').length > 0);
  assert(view.all('th').every(cell => ['col', 'row'].includes(cell.attributes.scope)));
});

test('full-source comparison exposes a late change even though the legacy text preview is shortened', () => {
  const view = render({
    savedText: 'Gemeinsamer Anfang', recoveredText: 'Gemeinsamer Anfang', truncated: true,
    comparison: {
      equal: false, limited: false, counts: { added: 0, deleted: 0, changed: 1 },
      hunks: [{ kind: 'changed', beforeLine: 700, afterLine: 700, before: 'Am Ende alt.', after: 'Am Ende neu.',
        segments: [{ kind: 'equal', text: 'Am Ende ' }, { kind: 'removed', text: 'alt' },
          { kind: 'added', text: 'neu' }, { kind: 'equal', text: '.' }] }],
    },
  });
  assert.deepEqual(view.all('td').map(cell => cell.textContent), ['Am Ende alt.', 'Am Ende neu.']);
  assert.match(view.textContent, /Zeile 700 → 700/);
  assert.doesNotMatch(view.textContent, /Weitere Änderungen können/);
  assert.match(view.all('details')[0].textContent, /Gekürzt: angezeigt wird nur der Anfang/);
});

test('an old shortened preview never treats the absent tail as deleted or claims complete equality', () => {
  const view = render({ savedText: 'Gleicher Anfang. Ungelesenes Ende.', recoveredText: 'Gleicher Anfang.', truncated: true });
  assert.equal(view.all('del').length, 0);
  assert.equal(view.all('table').length, 0);
  assert.match(view.textContent, /verfügbaren Textausschnitt/);
  assert.match(view.textContent, /Weitere Änderungen können/);
  assert.doesNotMatch(view.textContent, /Text sind gleich/);
});

test('identical complete text is distinguished from a newly recovered empty scene', () => {
  const same = render({ savedText: '', recoveredText: '' }, 'en');
  assert.match(same.textContent, /identical/);
  assert.equal(same.all('table').length, 0);
  const added = render({ savedText: null, recoveredText: '' });
  assert.equal(added.all('table').length, 1);
  assert.match(added.all('td')[0].textContent, /nicht vorhanden/);
  assert.match(added.all('td')[1].textContent, /Leer/);
  const removed = render({ savedText: '', recoveredText: '', removed: true });
  assert.equal(removed.all('table').length, 1);
  assert.match(removed.all('td')[0].textContent, /Leer/);
  assert.match(removed.all('td')[1].textContent, /wiederhergestellten Stand nicht vorhanden/);
});

test('manuscript markup is rendered as plain text and never interpreted', () => {
  const source = '<img src=x onerror=alert(1)> & <script>evil()</script>';
  const view = render({ savedText: 'Alt', recoveredText: source });
  assert.match(view.textContent, /<img/);
  assert.equal(view.all('img').length, 0);
  assert.equal(view.all('script').length, 0);
});

test('blank line changes are visibly named instead of displaying an unexplained empty cell', () => {
  const view = render({ savedText: 'A\nB', recoveredText: 'A\n\nB' });
  assert.match(view.textContent, /Zeilenumbruch/);
});

test('an unresolved limited comparison states that the texts differ instead of showing zero changes', () => {
  const view = render({ savedText: 'A', recoveredText: 'B', comparison: {
    equal: false, limited: true, counts: { added: 0, deleted: 0, changed: 0 }, hunks: [],
  } });
  assert.match(view.textContent, /Die Texte unterscheiden sich/);
  assert.doesNotMatch(view.textContent, /0 geändert/);
});
