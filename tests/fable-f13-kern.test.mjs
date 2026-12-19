// F13 (kernel steps K2, 3 and 1) in the product: the F7 list and live grammar of the real client driver (tools/code-standard/lib/client-session.mjs),
// de-DE. The single steps are tested in the kernel (families/fable_f13_tests.rs); here stands what has to hold in the product: the lead cases of the
// release and of its addendum, the new template of the hint, one card where the dialogue rule and the kernel make the same edit, and the same
// errors in F7 and live. All sentences are invented; the only name is the placeholder „Herr Muster“; „Zunderweck“ and „Quarzlotse“ are invented
// words unknown to the dictionary on purpose (lead cases of the addendum).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openClientSession } from '../tools/code-standard/lib/client-session.mjs';
import { explain } from '../language-engine/orthos-grammar/explain.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The three rules with a new version.
const RULES = new Set(['KOMMA-0006', 'HINWEIS-0011', 'ORTHO-0025'].map((id) => `OG-DE-${id}`));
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
      values: (issue.replacements ?? []).map((replacement) => replacement.value),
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
  await open?.close();
});
const of = (rows, rule) => rows.filter((row) => row.rule === `OG-DE-${rule}`);

// Release, table of the lead cases, and addendum, section 3. Level: 'certain', 'likely', 'hint' (F7 only, not marked in live) or null (no finding
// of the rule).
const LEAD_CASES = [
  ['„Ich bleibe hier“ beharrte sie.', 'KOMMA-0006', 'likely'],
  ['„Wir kommen morgen“ versprach Herr Muster.', 'KOMMA-0006', 'likely'],
  ['„Ich weiß es nicht“ gestand er.', 'KOMMA-0006', 'likely'],
  ['„Komm sofort her!“ brüllte der Wirt.', 'KOMMA-0006', 'likely'],
  ['„Danke!“ strahlte sie.', 'KOMMA-0006', 'likely'],
  ['„Ich weiß …“ murmelte er.', 'KOMMA-0006', 'certain'],
  ['„Ich wollte nur –“ begann sie.', 'KOMMA-0006', 'likely'],
  ['„Ich wollte nur –“ Sie brach ab.', 'KOMMA-0006', null],
  ['„Ich wollte nur –“ Sie brach ab.', 'HINWEIS-0011', null],
  ['„Alles wird gut“ tröstete sie nicht.', 'KOMMA-0006', null],
  ['„Wir bleiben hier“ ärgerte Herrn Muster sehr.', 'KOMMA-0006', null],
  ['„Wir kommen morgen“ bedeutete Ärger.', 'KOMMA-0006', null],
  ['„Das wird schon“ half ihr wenig.', 'KOMMA-0006', null],
  ['„Schon gut“ nickte sie.', 'KOMMA-0006', null],
  ['„Nein“ hörte er selten.', 'KOMMA-0006', null],
  ['„Achtung!“ stand dort.', 'KOMMA-0006', null],
  ['„Ich bleibe hier“ beruhigte sie kaum.', 'KOMMA-0006', 'likely'],
  ['„Wer wagt, gewinnt“ kannte er schon.', 'KOMMA-0006', 'likely'],
  ['„Nein!“ hörte er oft.', 'KOMMA-0006', 'likely'],
  ['„Achtung!“ lautete der Ruf.', 'KOMMA-0006', 'likely'],
  ['„Feuer!“ weckte das Dorf.', 'KOMMA-0006', 'likely'],
  ['„Wir bleiben“ Sie hob die Hand.', 'HINWEIS-0011', 'hint'],
  ['„Nein“ Sie schüttelte den Kopf.', 'HINWEIS-0011', 'hint'],
  ['„Wir gehen!“ Er öffnete die Tür.', 'HINWEIS-0011', null],
  ['„Wir gehen!“ Er öffnete die Tür.', 'KOMMA-0006', null],
  ['„Der Sturm“ Musters gefiel ihm nicht.', 'HINWEIS-0011', null],
  ['„Die Glocke“ der Stadt läutete laut.', 'HINWEIS-0011', null],
  ['„Die Glocke“ der Stadt läutete laut.', 'KOMMA-0006', null],
  ['Für Zunderweck war Ruhe das einzige, was zählte.', 'ORTHO-0025', 'likely'],
  ['Er reichte Quarzlotse den Schlüssel. Es blieb das einzige, was er geben konnte.', 'ORTHO-0025', 'likely'],
  ['Die Wache Zunderweck gähnte. Im Hof blieb der Wind das einzige, was störte.', 'ORTHO-0025', 'likely'],
  ['Der Händler Quarzlotse lachte. Es war das einzige, was sie hörten.', 'ORTHO-0025', 'likely'],
  ['Er reichte dem Wirt den Schlüssel. Es blieb das einzige, was er geben konnte.', 'ORTHO-0025', 'likely'],
  ['Das Haus stand leer. Es war das einzige, was ihm gehörte.', 'ORTHO-0025', null],
  ['Die Flimmerdohl sang im Baum. Sie war die einzige, die noch blieb.', 'ORTHO-0025', null],
  ['Das Flimmerdohl lag im Gras. Es war das einzige, das glänzte.', 'ORTHO-0025', null],
  ['Sie fanden Zunderweck im Stall. Er war der einzige, der schlief.', 'ORTHO-0025', null],
];

test('F13 lead cases of the release and of the addendum: rule and level in F7, the errors in live too, the hint not marked in live', async () => {
  for (const [text, rule, level] of LEAD_CASES) {
    const { f7, live } = await lists(text);
    const cards = of(f7, rule);
    const marks = of(live, rule);
    if (level === null) {
      assert.equal(cards.length + marks.length, 0, `${rule}: ${text}`);
      continue;
    }
    assert.equal(cards.length, 1, `F7 ${rule}: ${text}`);
    if (level === 'hint') {
      assert.equal(cards[0].kind, 'hint', `F7 ${rule}: ${text}`);
      assert.equal(marks.length, 0, `live ${rule}: ${text}`);
      continue;
    }
    for (const [path, rows] of [['F7', cards], ['live', marks]]) {
      assert.equal(rows.length, 1, `${path} ${rule}: ${text}`);
      assert.equal(rows[0].kind, 'error', `${path} ${rule}: ${text}`);
      assert.equal(rows[0].certainty, level, `${path} ${rule}: ${text}`);
    }
  }
});

test('F13 the hint without an end mark has its own template in German and English; the comma branch keeps its text', async () => {
  const text = '„Wir bleiben“ Sie hob die Hand.';
  const [card] = of((await lists(text)).f7, 'HINWEIS-0011');
  assert.equal(text.slice(card.start, card.end), 'Sie');
  assert.deepEqual(card.values, []);
  assert.equal(
    card.message,
    'Nach der Anführung fehlt ein Schlusszeichen; danach beginnt ein neuer Satz mit „Sie“. Ob ein Punkt (oder ein Ausrufe- oder Fragezeichen) in die Anführung gehört oder ein Komma mit Kleinschreibung, entscheidet die Bedeutung.'
  );
  const finding = { ruleId: 'OG-DE-HINWEIS-0011', findingKind: 'hint', evidence: { anchor: 'Sie', structure: 'no-mark-before-sentence' } };
  assert.equal(explain(finding).templateId, 'OG-TPL-HINWEIS-0011-B');
  const english = explain(finding, { uiLanguage: 'en' });
  assert.equal(
    english.message,
    'The quotation has no end mark; after it a new sentence begins with “Sie”. Whether a period (or an exclamation or question mark) belongs inside the quotation or a comma with a lower-case word depends on the meaning.'
  );
  assert.equal(english.shortMessage, 'End mark of the speech missing before a new sentence.');
  // counter-case: the branch behind a comma keeps template A
  const [comma] = of((await lists('„Ich bleibe“, Sie hob die Hand.')).f7, 'HINWEIS-0011');
  assert.ok(comma.message.startsWith('Nach der Anführung steht ein Komma, danach beginnt ein neuer Satz mit „Sie“.'), comma.message);
  assert.equal(explain({ ...finding, evidence: { anchor: 'Sie', structure: 'new-sentence-after-quote' } }).templateId, 'OG-TPL-HINWEIS-0011-A');
});

test('F13 one card where the dialogue rule and the kernel make the same edit: the card of the kernel stays', async () => {
  for (const text of ['„Wir kommen morgen“ stammelte sie.', '„Wir kommen morgen“ raunte sie.']) {
    const { f7, live } = await lists(text);
    assert.deepEqual(
      f7.filter((row) => row.kind === 'error').map((row) => `${row.rule} ${row.certainty} ${row.values.join('|')}`),
      // F14-K: OG-DE-KOMMA-0006 version 5 reports the voice verbs `stammeln` and `raunen` at error/certain (was likely).
      ['OG-DE-KOMMA-0006 certain “,'],
      text
    );
    assert.deepEqual(of(live, 'KOMMA-0006').length, 1, text);
    assert.deepEqual(live.filter((row) => row.rule === 'DB-DE-DIALOG-0001'), [], text);
  }
});

test('F13 live and F7 give the same errors of the three rules', async () => {
  let compared = 0;
  for (const text of [
    ...new Set(LEAD_CASES.map(([sentence]) => sentence)),
    '„Das passt“ lächelte sie.',
    '„Komm her“ lachte er.',
    '„Es reicht“ brüllte Herr Muster.',
    '„Wir bleiben“ verkündete er, und alle schwiegen.',
    'Sie nickte. „Wir bleiben“ verkündete er.',
    '„Hilfe!“ brüllte er.',
    '„Ruhe!“ verlangte der Wirt.',
    '„Ich weiß...“ sagte er.',
    '„Wir müssen –“ rief er.',
    '„Vielleicht …“ zögerte sie.',
    '«Wir kommen morgen» berichtete er.',
    '»Ich weiß …« sagte er.',
    '„Wir kommen morgen“ sagte sie.',
    '„Ja“ sagt man leicht.',
    '„Wir bleiben“ sagte keiner.',
  ]) {
    const { f7, live } = await lists(text);
    const errors = (rows) =>
      rows
        .filter((row) => RULES.has(row.rule) && row.kind === 'error')
        .map((row) => `${row.rule} ${row.start}-${row.end} ${row.certainty} ${row.values.join('|')}`)
        .sort();
    assert.deepEqual(errors(live), errors(f7), text);
    assert.equal(live.filter((row) => row.rule === 'OG-DE-HINWEIS-0011').length, 0, text);
    compared += errors(f7).length;
  }
  assert.ok(compared >= 25, `${compared} errors compared`);
});
