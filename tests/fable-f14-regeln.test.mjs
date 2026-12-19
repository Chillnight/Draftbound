// F14-K (five rules that reported wrongly: OG-DE-ZEICHEN-0023 version 3, OG-DE-ZEICHEN-0020 version 2, OG-DE-KOMMA-0018 version 4,
// OG-DE-KONGRUENZ-0025 version 4, OG-DE-ORTHO-0017 version 3 with OG-DE-VERB-0023 version 2) in the product: the F7 list and live grammar of
// the real client driver (tools/code-standard/lib/client-session.mjs), de-DE. The steps are tested in the kernel
// (families/fable_f14_regeln_tests.rs); here stands what has to hold in the product: the cards and whether the client applies them by one click
// (context/apply-guard.mjs replacementVerdict with the first value), the finding of release decision 3 (a likely error without a value, marked
// while typing, nothing to write by a click or in the review view) with its new message in German and English, and the same errors in F7 and
// live. Every sentence is a row of the plan file of the stage A3 (its id beside it) or, in the two tests of rework 1 (E190), a row of the lead
// (LD), of the first check (A121) or an own one (RW1); all are invented, the only name is the placeholder „Herr Muster“.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openClientSession } from '../tools/code-standard/lib/client-session.mjs';
import { replacementVerdict } from '../language-engine/context/apply-guard.mjs';
import { explain } from '../language-engine/orthos-grammar/explain.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The six rules with a new version.
const RULES = new Set(['ZEICHEN-0023', 'ZEICHEN-0020', 'KOMMA-0018', 'KONGRUENZ-0025', 'ORTHO-0017', 'VERB-0023'].map((id) => `OG-DE-${id}`));
const valueOf = (item) => (typeof item === 'string' ? item : item?.value);
// One session per language setting (rework 1: the spellings 1996 and 1901, a switched-off rule); the default session has the product's settings.
const sessions = new Map();
async function lists(text, languageSettings = {}) {
  const key = JSON.stringify(languageSettings);
  if (!sessions.has(key)) sessions.set(key, await openClientSession({ root: ROOT, language: 'de-DE', languageSettings }));
  const open = sessions.get(key);
  open.setScene(text);
  const review = await open.client.review({ sceneIds: ['s1'] });
  const f7 = review.chapters
    .flatMap((chapter) => chapter.issues)
    .map((issue) => ({
      rule: issue.ruleId,
      start: issue.sceneStartOffset,
      end: issue.sceneEndOffset,
      kind: issue.findingKind,
      certainty: issue.certainty,
      values: (issue.replacements ?? []).map(valueOf),
      canApply: issue.canApply,
      click: issue.canApply !== false && replacementVerdict(issue, valueOf(issue.replacements?.[0]), { authored: false }).ok,
      // the choice confirmed in the review view (authored): what a likely error allows
      review: issue.canApply !== false && replacementVerdict(issue, valueOf(issue.replacements?.[0]), { authored: true }).ok,
      message: issue.message,
    }));
  const live = (await open.liveGrammar(text)).findings.map((issue) => ({
    rule: issue.ruleId,
    start: issue.start,
    end: issue.end,
    kind: issue.kind,
    certainty: issue.certainty,
    values: issue.suggestions ?? [],
  }));
  return { f7, live };
}
after(async () => {
  for (const open of sessions.values()) await open.close();
});
const of = (rows, rule) => rows.filter((row) => row.rule === `OG-DE-${rule}`);

const GERMAN = 'Zwei gleiche Verbformen stehen hintereinander: Fehlt zwischen Nebensatz und Hauptsatz ein Komma, oder ist eine Form zu viel?';
const ENGLISH =
  'Two identical verb forms stand side by side: is the comma between the subordinate clause and the main clause missing, or is one form too many?';

test('F14-K P3: behind an opener two equal verb forms give one likely error without a value; no card writes the verb', async () => {
  for (const [id, text] of [
    ['LV01', 'Was er versprochen hat hat er gehalten.'],
    ['LV02', 'Wer hier arbeiten will will früh aufstehen.'],
    ['A3-05', 'Der Bote, der draußen wartet wartet schon lange.'],
    ['K3E09', 'Als der Zug angekommen war war es schon dunkel.'],
    ['B3-09', 'Die Frau, mit der er gekommen ist ist meine Tante.'],
  ]) {
    const { f7, live } = await lists(text);
    const cards = [...of(f7, 'ORTHO-0017'), ...of(f7, 'VERB-0023')];
    assert.deepEqual(
      cards.map((row) => `${row.rule} ${row.kind}/${row.certainty} values=${row.values.length} click=${row.click} review=${row.review}`),
      ['OG-DE-ORTHO-0017 error/likely values=0 click=false review=false'],
      `${id}: ${text}`
    );
    assert.equal(cards[0].message, GERMAN, `${id}: message`);
    // no card of any rule deletes one of the two forms by a click (a comma rule's card that inserts the comma may stand beside it)
    const pair = text.slice(cards[0].start, cards[0].end).split(' ');
    assert.ok(pair.length === 2 && pair[0] === pair[1], `${id}: span ${pair.join(' ')}`);
    assert.deepEqual(
      f7.filter((row) => row.click && row.values[0] === pair[0]).map((row) => row.rule),
      [],
      `${id}: a click that writes one form`
    );
    // marked while typing: the error is in live too, without a value
    assert.deepEqual(
      of(live, 'ORTHO-0017').map((row) => `${row.kind}/${row.certainty} values=${row.values.length}`),
      ['error/likely values=0'],
      `live ${id}`
    );
    assert.equal(of(live, 'VERB-0023').length, 0, `live ${id}`);
  }
});

test('F14-K P3: a real doubling without an opener keeps its click', async () => {
  for (const [id, text, value] of [
    ['LV04', 'Er hat hat das Buch schon gelesen.', 'hat'],
    ['A3P3-E29', 'Er kam spät und hat hat das Netz geflickt.', 'hat'],
    ['B3-17', 'Als sie in in die Stadt kam, regnete es.', 'in'],
  ]) {
    const { f7 } = await lists(text);
    assert.deepEqual(
      of(f7, 'ORTHO-0017').map((row) => `${row.kind}/${row.certainty} ${row.values[0]} click=${row.click}`),
      [`error/certain ${value} click=true`],
      `${id}: ${text}`
    );
  }
});

// Rework 1 (E190): OG-DE-VERB-0023 gives up its finding only where OG-DE-ORTHO-0017 gives the very pair the finding of release decision 3.
const doubled = (rows) =>
  [...of(rows, 'ORTHO-0017'), ...of(rows, 'VERB-0023')].map(
    (row) => `${row.rule} ${row.kind}/${row.certainty} values=${row.values.length} click=${row.click} review=${row.review}`
  );
const doubledLive = (rows) => [...of(rows, 'ORTHO-0017'), ...of(rows, 'VERB-0023')].map((row) => `${row.rule} ${row.kind}/${row.certainty}`);

test('F14-K P3 rework 1: where OG-DE-ORTHO-0017 does not read the pair, OG-DE-VERB-0023 reports as before version 2', async () => {
  // two or three blanks, a tab or a line break inside the paragraph between the forms: the lead's rows, the first check's, own ones
  for (const [id, text] of [
    ['LD03', 'Als sie ankam, war  war es schon dunkel.'],
    ['LD04', 'Was sie gestern gekauft hat  hat ihm gefallen.'],
    ['A121-B1', 'Als er kam, hat  hat er gelacht.'],
    ['A121-B2', 'Als er kam, hat\nhat er gelacht.'],
    ['A121-B3', 'Was er versprochen hat  hat er gehalten.'],
    ['RW1-01', 'Nachdem der Regen aufgehört hatte\thatte der Garten neue Farben.'],
    ['RW1-02', 'Wer den Ofen heizen soll   soll vorher Holz holen.'],
  ]) {
    const { f7, live } = await lists(text);
    const cards = doubled(f7);
    assert.equal(cards.length, 1, `${id}: ${JSON.stringify(text)}: ${cards.join('; ')}`);
    assert.match(cards[0], /^OG-DE-VERB-0023 error\/certain values=\d click=false review=/u, `${id}: ${JSON.stringify(text)}`);
    // the finding is marked while typing; no card of any rule writes one of the two forms by a click
    assert.deepEqual(doubledLive(live), ['OG-DE-VERB-0023 error/certain'], `live ${id}`);
    const form = text.split(/\s+/u).find((word, index, words) => word === words[index + 1]);
    assert.deepEqual(
      f7.filter((row) => row.click && row.values[0] === form).map((row) => row.rule),
      [],
      `${id}: a click that writes one form`
    );
  }
  // exactly one blank (RW1-03, the lead's row): the finding of release decision 3 stays, OG-DE-VERB-0023 is silent
  const { f7, live } = await lists('Als sie ankam, war war es schon dunkel.');
  assert.deepEqual(doubled(f7), ['OG-DE-ORTHO-0017 error/likely values=0 click=false review=false'], 'RW1-03');
  assert.equal(of(f7, 'ORTHO-0017')[0].message, GERMAN, 'RW1-03 message');
  assert.deepEqual(doubledLive(live), ['OG-DE-ORTHO-0017 error/likely'], 'live RW1-03');
});

test('F14-K P3 rework 1: in the spellings 1996 and 1901 and with OG-DE-ORTHO-0017 switched off, OG-DE-VERB-0023 reports', async () => {
  for (const settings of [{ historicalSpelling: '1996' }, { historicalSpelling: '1901' }, { disabledRules: ['OG-DE-ORTHO-0017'] }]) {
    for (const [id, text] of [
      ['RW1-03', 'Als sie ankam, war war es schon dunkel.'],
      ['RW1-04', 'Wer den Ofen heizen soll soll vorher Holz holen.'],
    ]) {
      const { f7, live } = await lists(text, settings);
      const cards = doubled(f7);
      const where = `${id} ${JSON.stringify(settings)}`;
      assert.equal(cards.length, 1, `${where}: ${cards.join('; ')}`);
      assert.match(cards[0], /^OG-DE-VERB-0023 error\/certain values=\d click=false review=/u, where);
      assert.deepEqual(doubledLive(live), ['OG-DE-VERB-0023 error/certain'], `live ${where}`);
    }
  }
});

test('F14-K P3: the new template in German and English', () => {
  const finding = { ruleId: 'OG-DE-ORTHO-0017', findingKind: 'error', certainty: 'likely', evidence: { anchor: 'hat hat', structure: 'doppelte-verbform' } };
  const german = explain(finding);
  assert.equal(german.templateId, 'OG-TPL-ORTHO-0017-V');
  assert.equal(german.message, GERMAN);
  assert.equal(german.shortMessage, 'Doppelte Verbform.');
  const english = explain(finding, { uiLanguage: 'en' });
  assert.equal(english.message, ENGLISH);
  assert.equal(english.shortMessage, 'Doubled verb form.');
  // counter-case: the content-word hint keeps its template
  assert.equal(explain({ ...finding, findingKind: 'hint', evidence: { anchor: 'sehr sehr', structure: 'inhaltswort' } }).templateId, 'OG-TPL-ORTHO-0017-I');
});

test('F14-K P1, P2, P4, P5: the wrong findings are gone, the right ones stay', async () => {
  for (const [id, text, rule, wanted] of [
    // P1: a quotation inside its sentence keeps its full stop; a sentence of its own or a speech behind a colon does not
    ['LP01', 'Auf dem Zettel stand „Bin gleich zurück …“.', 'ZEICHEN-0020', 0],
    ['LP04', 'Sie liest gerade den Roman „Wohin gehst du, Fremder?“.', 'ZEICHEN-0020', 0],
    ['K1R01', 'Sie empfahl Klassiker wie z. B. „Wer klopft da?“.', 'ZEICHEN-0020', 0],
    ['LP06', 'Er sagte: „Ich bleibe noch.“.', 'ZEICHEN-0020', 1],
    ['K1E06', '»Warte kurz«, bat sie, »ich hole nur den Schirm.«.', 'ZEICHEN-0020', 1],
    // P2: a mark before an ellipsis or a dash opens; the blank before a closing mark stays reported
    ['A2-03', 'Er flüsterte “…und dann?” und schwieg.', 'ZEICHEN-0023', 0],
    ['B2-05', 'Sie las “– Ende –” vor.', 'ZEICHEN-0023', 0],
    ['A2-01', '„Bis morgen “, sagte Herr Muster.', 'ZEICHEN-0023', 1],
    ['K2E05', '„Gleich bin ich da “– dann brach sie ab.', 'ZEICHEN-0023', 1],
    // P4: a pronoun of a comparison in the Vorfeld; agreement errors of a clause stay
    ['LN01', 'Schneller als du läuft hier niemand.', 'KONGRUENZ-0025', 0],
    ['A4-06', 'Genau wie du hat er keinen Hunger.', 'KONGRUENZ-0025', 0],
    ['A4-08', 'Als du kam, war es schon spät.', 'KONGRUENZ-0025', 1],
    ['A3F6-E02', 'Die Art wie du lacht ärgert den Kapitän.', 'KONGRUENZ-0025', 1],
    // P5: a part set off on both sides keeps its comma; the hint stays where the comparison ends
    ['A5-03', 'Sie war schneller, als ihr Bruder, der Läufer, je gedacht hätte.', 'KOMMA-0018', 0],
    ['A3F7-R04', 'Es dauerte länger, als der Lotse, der die Strömung kannte, befürchtet hatte.', 'KOMMA-0018', 0],
    ['A5-01', 'Er ist älter, als sein Vetter.', 'KOMMA-0018', 1],
    ['K5E06', 'Er lief schneller, als ich, und gewann.', 'KOMMA-0018', 1],
  ]) {
    const { f7 } = await lists(text);
    assert.equal(of(f7, rule).length, wanted, `${id} ${rule}: ${text}`);
  }
  // the agreement error keeps its click; the hint of P5 shows in F7 only
  const kept = of((await lists('Als du kam, war es schon spät.')).f7, 'KONGRUENZ-0025');
  assert.equal(kept[0].click, true, 'A4-08 click');
  const hint = await lists('Er ist älter, als sein Vetter.');
  assert.equal(of(hint.f7, 'KOMMA-0018')[0].kind, 'hint');
  assert.equal(of(hint.live, 'KOMMA-0018').length, 0, 'A5-01 not marked in live');
});

test('F14-K live and F7 give the same errors of the six rules', async () => {
  let compared = 0;
  for (const text of [
    'Was sie versprochen hat hat sie auch gehalten.',
    'Wer früh kommen kann kann gleich helfen.',
    'Ich glaube, dass er dort war war.',
    'Wenn sie kommt kommt er auch.',
    'Was für ein Lärm war war das!',
    'Sie hat hat heute frei.',
    'Er sagte, er sei sei müde.',
    'Die Wirtin meinte: „Wir warten lieber.“.',
    'Das dritte Lied heißt „Warum nur?“.',
    'Es wurde dunkel. „Wo bleibt der Mond?“.',
    'Er rief: „ Halt, warte doch!“',
    'Er flüsterte “…und dann?” und schwieg.',
    'Er schrieb » Achtung « auf das Blatt.',
    'Lauter als du singt hier keiner.',
    'Er singt lauter als du singt.',
    'Wenn du kommt, essen wir.',
    'Sie war schneller, als ihr Bruder, der Läufer, je gedacht hätte.',
    'Er ist kleiner, als sein Bruder.',
  ]) {
    const { f7, live } = await lists(text);
    const errors = (rows) =>
      rows
        .filter((row) => RULES.has(row.rule) && row.kind === 'error')
        .map((row) => `${row.rule} ${row.start}-${row.end} ${row.certainty} ${row.values.join('|')}`)
        .sort();
    assert.deepEqual(errors(live), errors(f7), text);
    compared += errors(f7).length;
  }
  assert.ok(compared >= 10, `${compared} errors compared`);
});
