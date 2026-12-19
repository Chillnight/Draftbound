// F14-K (OG-DE-KOMMA-0006 version 5, OG-DE-KOMMA-0004 version 5) in the product: the F7 list and live grammar of the real client driver
// (tools/code-standard/lib/client-session.mjs), de-DE. The steps are tested in the kernel (families/fable_f14_tests.rs); here stands what has
// to hold in the product: the cards at the comma point and whether the client applies them by one click (context/apply-guard.mjs
// replacementVerdict with the first value, as the cards of the plan were read), and the same errors in F7 and live. Every sentence is a row of
// the plan file of the stage A3 (its id beside it); all are invented, the only names are the placeholders „Herr Muster“ and „Frau Muster“.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openClientSession } from '../tools/code-standard/lib/client-session.mjs';
import { replacementVerdict } from '../language-engine/context/apply-guard.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The two rules with a new version.
const RULES = new Set(['KOMMA-0006', 'KOMMA-0004'].map((id) => `OG-DE-${id}`));
const valueOf = (item) => (typeof item === 'string' ? item : item?.value);
let open = null;
async function lists(text) {
  open ??= await openClientSession({ root: ROOT, language: 'de-DE' });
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
      // one click applies the first value (the question of the cards of the plan)
      click: issue.canApply !== false && replacementVerdict(issue, valueOf(issue.replacements?.[0]), { authored: false }).ok,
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
  await open?.close();
});
/** The cards whose first value ends at the comma point `point` of the text (the comma behind the closing mark or the word before it). */
const at = (rows, text, point) => rows.filter((row) => row.values[0]?.endsWith(',') && row.start + row.values[0].length - 1 === point);

test('F14-K Z4: a voice verb behind a quotation gives one card, OG-DE-KOMMA-0006 error/certain, and its click writes the comma', async () => {
  for (const [id, text, mark] of [
    ['Z4-01', '„Steh auf!“ brummte er.', '“'],
    ['Z4-02', '„Mutter!“ stammelte der Bauer.', '“'],
    ['Z4E10', '»Raus!« knurrte der Wirt.', '«'],
    ['LZ4E09', '„Bleib noch“ hauchte sie ihm ins Ohr.', '“'],
    ['A2Z4E03', '„Komm schnell“ raunt Frau Muster.', '“'],
    ['Z4E14', '„Ich weiß nicht …“ stammelte er.', '“'],
  ]) {
    const { f7, live } = await lists(text);
    const point = text.indexOf(mark, 1) + 1;
    assert.deepEqual(
      at(f7, text, point).map((row) => `${row.rule} ${row.kind}/${row.certainty} ${row.values[0]} click=${row.click}`),
      [`OG-DE-KOMMA-0006 error/certain ${mark}, click=true`],
      `${id}: ${text}`
    );
    assert.equal(live.filter((row) => row.rule === 'OG-DE-KOMMA-0006' && row.certainty === 'certain').length, 1, `live ${id}`);
    // one card per correction: the dialogue rule's card with the same edit leaves for the kernel's
    assert.equal(f7.filter((row) => row.rule === 'DB-DE-DIALOG-0001').length, 0, `F7 ${id}`);
    assert.equal(live.filter((row) => row.rule === 'DB-DE-DIALOG-0001').length, 0, `live ${id}`);
  }
});

test('F14-K Z4: where the full-verb branch is silent the voice verbs are silent too (the quotation as a constituent)', async () => {
  for (const [id, text] of [
    ['Z4R02', '„Ruhe“ hauchte neues Leben in den Saal.'],
    ['Z4R08', '„Gift“ zischte die Schlange nicht.'],
    ['G2Z4R01', '„Der Wachhund“ knurrt die Nachbarin an.'],
    ['A2Z4R07', '„Nein“ lacht man nicht einfach weg.'],
  ]) {
    const { f7, live } = await lists(text);
    assert.equal(f7.filter((row) => row.rule === 'OG-DE-KOMMA-0006').length, 0, `F7 ${id}: ${text}`);
    assert.equal(live.filter((row) => row.rule === 'OG-DE-KOMMA-0006').length, 0, `live ${id}: ${text}`);
  }
});

test('F14-K X7: the question-word clause behind a subject pronoun gives one card, OG-DE-KOMMA-0004 error/likely, for the review', async () => {
  for (const [id, text, anchor] of [
    ['LX7E01', 'Weißt du wo der zweite Schlüssel liegt?', 'du'],
    ['X7-28', 'Weißt du wo er wohnt?', 'du'],
    ['A2X7E07', 'Merkst du wie still es ist?', 'du'],
    ['X7E07', 'Hörst du wie der Wind heult?', 'du'],
    ['G2X7E16', 'Ich hörte wie die Tür ins Schloss fiel.', 'hörte'],
  ]) {
    const { f7, live } = await lists(text);
    const point = text.indexOf(anchor) + anchor.length;
    assert.deepEqual(
      at(f7, text, point).map((row) => `${row.rule} ${row.kind}/${row.certainty} ${row.values[0]} click=${row.click}`),
      [`OG-DE-KOMMA-0004 error/likely ${anchor}, click=false`],
      `${id}: ${text}`
    );
    assert.equal(live.filter((row) => row.rule === 'OG-DE-KOMMA-0004').length, 1, `live ${id}`);
  }
});

test('F14-K X7: the points of OG-DE-KOMMA-0041 keep its hint and its click; AcI and coordinated predicates stay silent', async () => {
  for (const [id, text, anchor] of [
    ['A2X7E12', 'Er hörte wie sie die Tür schloss.', 'hörte'],
    ['X7-09', 'Siehst du wie er lacht?', 'du'],
  ]) {
    const { f7 } = await lists(text);
    const point = text.indexOf(anchor) + anchor.length;
    assert.deepEqual(
      at(f7, text, point).map((row) => `${row.rule} ${row.kind} click=${row.click}`),
      ['OG-DE-KOMMA-0041 hint click=true'],
      `${id}: ${text}`
    );
  }
  for (const [id, text] of [
    ['X7R01', 'Hörst du was im Keller knacken?'],
    ['LX7R01', 'Wir sahen wie jeden Morgen die Sonne aufgehen.'],
    ['G2X7R10', 'Er sah was und erschrak.'],
    ['A3X7R01', 'Er sah was und er erschrak.'],
    ['A3X7R07', 'Sie merkte was, aber schwieg.'],
  ]) {
    const { f7, live } = await lists(text);
    assert.equal(f7.filter((row) => RULES.has(row.rule)).length, 0, `F7 ${id}: ${text}`);
    assert.equal(live.filter((row) => RULES.has(row.rule)).length, 0, `live ${id}: ${text}`);
  }
});

test('F14-K live and F7 give the same errors of the two rules', async () => {
  let compared = 0;
  for (const text of [
    '„Steh auf!“ brummte er.',
    '„Ha!“ lachten die Kinder.',
    '«Raus!» knurrte der Wirt.',
    '„Das wird heute nichts mehr“ brummte er.',
    '„Geh endlich!“ zischt die Nachbarin.',
    '„Ich … ich weiß es nicht“ stammelte Herr Muster.',
    '„Das ist nicht wahr“ lachst du.',
    '„Psst …“ haucht sie.',
    '„Steh auf!“, brummte er.',
    '„Lass mich in Ruhe“ brummt der Alte.',
    'Weiß er wo sie wohnt?',
    'Fragst du dich wo sie wohnt?',
    'Ich habe gesehen wer das war.',
    'Er zögerte. Weißt du wo er wohnt?',
    '„Weißt du wo er wohnt?“, fragte sie.',
    'Als er aufsah, merkte er wie still es geworden war.',
    'Kannst du dich erinnern wo wir geparkt haben?',
    'Vergiss nicht wie alt und krank er war!',
    'Weißt du, wo er wohnt?',
    'Siehst du wie die Kinder spielen?',
    'Er erinnerte sich wie alles begann.',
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
  assert.ok(compared >= 15, `${compared} errors compared`);
});
