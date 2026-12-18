// F12 (kernel steps) in the product: the F7 list and live grammar of the real client driver (tools/code-standard/lib/client-session.mjs),
// de-DE. The single steps are tested in the kernel (families/fable_f12_tests.rs); here stands what has to hold in the product: the cases of the
// release, the own template of the finding on a whole group, and the same verdicts in F7 and live for a sentence of every step. All
// sentences are invented; the only name is the placeholder „Herr Muster“.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openClientSession } from '../tools/code-standard/lib/client-session.mjs';
import { explain } from '../language-engine/orthos-grammar/explain.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The eighteen rules with a new version.
const RULES = new Set(
  [
    ...['KOMMA-0040', 'KOMMA-0043', 'KOMMA-0065', 'KONGRUENZ-0001', 'KONGRUENZ-0002', 'KONGRUENZ-0006', 'KONGRUENZ-0024', 'VERB-0040', 'ORTHO-0025'],
    ...['KASUS-0002', 'KASUS-0003', 'KASUS-0004', 'KASUS-0009', 'KASUS-0011', 'KASUS-0012', 'KASUS-0028', 'KASUS-0036', 'KASUS-0040'],
  ].map((id) => `OG-DE-${id}`)
);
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

// Release, table of the lead cases. null: no finding of the rule.
const LEAD_CASES = [
  ['Das ist jetzt aber schön.', 'KOMMA-0043', null],
  ['Das Wetter ist hier aber besser.', 'KOMMA-0043', null],
  ['Das ist natürlich aber falsch.', 'KOMMA-0043', 'likely'],
  ['Das Auto ist sicher aber teuer.', 'KOMMA-0043', 'likely'],
  ['Der Fund war selten aber schön.', 'KOMMA-0043', 'likely'],
  ['Das Haus ist alt aber gemütlich.', 'KOMMA-0043', 'certain'],
  ['Sie kaufte ein altes aber schönes Haus.', 'KOMMA-0043', 'certain'],
  ['Der alte aber sagte nichts.', 'KOMMA-0043', null],
  ['Die einen wollten kurze, die anderen aber lange Pausen.', 'KOMMA-0043', null],
  ['Er sah mich an als wäre ich ein Fremder.', 'KOMMA-0040', 'likely'],
  ['Mir war als hörte ich Schritte.', 'KOMMA-0040', 'likely'],
  ['„Du schaust als hättest du ein Gespenst gesehen“, sagte Herr Muster.', 'KOMMA-0040', 'likely'],
  ['Er ist größer als gedacht.', 'KOMMA-0040', null],
  ['Als wäre nichts geschehen, setzte er sich.', 'KOMMA-0040', null],
  ['Er kann nicht so tun als ob.', 'KOMMA-0040', null],
  ['Seid gestern regnet es ohne Pause.', 'KONTEXT-0004', 'certain'],
  ['Seid gestern regnet es ohne Pause.', 'VERB-0040', null],
  ['Er ist gestern nach Hause kommt.', 'VERB-0040', 'certain'],
];

test('F12 cases of the release: rule and level, F7 and live', async () => {
  for (const [text, rule, certainty] of LEAD_CASES) {
    const { f7, live } = await lists(text);
    for (const [path, rows] of [['F7', f7], ['live', live]]) {
      const found = of(rows, rule);
      assert.equal(found.length, certainty === null ? 0 : 1, `${path} ${rule}: ${text}`);
      if (certainty === null) continue;
      assert.equal(found[0].certainty, certainty, `${path} ${rule}: ${text}`);
      assert.equal(found[0].kind, 'error', `${path} ${rule}: ${text}`);
    }
  }
});

test('F12 the finding on a whole group: one card, whole groups as values, its own template in German and English', async () => {
  const text = 'Er half ein alten Mann.';
  const { f7 } = await lists(text);
  assert.equal(f7.length, 1);
  const [card] = of(f7, 'KONGRUENZ-0002');
  assert.equal(text.slice(card.start, card.end), 'ein alten Mann');
  assert.deepEqual(card.values, ['einem alten Mann', 'einen alten Mann', 'ein alter Mann']);
  assert.ok(card.message.startsWith('In „ein alten Mann“ passt der Begleiter oder das Adjektiv nicht zu den anderen Wörtern; möglich ist „einem alten Mann“'), card.message);
  const finding = { ruleId: 'OG-DE-KONGRUENZ-0002', findingKind: 'error', evidence: { anchor: 'ein alten Mann', subject: 'ein alten Mann', expected: 'einem alten Mann', structure: 'begleiter' } };
  assert.equal(explain(finding).templateId, 'OG-TPL-KONGRUENZ-K0002-B');
  assert.equal(explain(finding, { uiLanguage: 'en' }).shortMessage, 'Determiner and adjective do not agree.');
  // counter-case: the adjective alone keeps the old template
  const alone = explain({ ...finding, evidence: { anchor: 'neue', subject: 'ein neue Auto', expected: 'neues' } });
  assert.equal(alone.templateId, 'OG-TPL-KONGRUENZ-K0002-A');
});

test('F12 the text of the unreal comparison names the words the comma stands in front of', async () => {
  for (const [text, start] of [
    ['Er tat als wäre nichts geschehen.', 'Vor „als“ steht ein Komma, weil ein Nebensatz beginnt: „tat,“'],
    ['Er tat als ob er schliefe.', 'Vor „als ob“ steht ein Komma, weil ein Nebensatz beginnt: „tat,“'],
    ['„Es klingt als wenn es regnet“, sagte sie.', 'Vor „als wenn“ steht ein Komma, weil ein Nebensatz beginnt: „klingt,“'],
  ]) {
    const [card] = of((await lists(text)).f7, 'KOMMA-0040');
    assert.ok(card?.message.startsWith(start), `${text}: ${card?.message}`);
  }
});

test('F12 the text of OG-DE-KOMMA-0040 names both words of every pair of the structure als-ob', async () => {
  for (const [text, pair, anchor] of [
    ['Er tat als ob er schliefe.', 'als ob', 'tat'],
    ['Es klingt als wenn es regnet.', 'als wenn', 'klingt'],
    ['Er ist zu alt als dass er noch tanzen könnte.', 'als dass', 'alt'],
    ['Er ist zu alt als daß er noch tanzen könnte.', 'als daß', 'alt'],
    ['Es klang seltsam wie ob er schlief.', 'wie ob', 'seltsam'],
    ['Es klang wie wenn es regnet.', 'wie wenn', 'klang'],
    ['Es klang seltsam wie dass er schlief.', 'wie dass', 'seltsam'],
    ['Es klang seltsam wie daß er schlief.', 'wie daß', 'seltsam'],
  ]) {
    const cards = of((await lists(text)).f7, 'KOMMA-0040');
    assert.deepEqual(
      cards.map((card) => card.message),
      [`Vor „${pair}“ steht ein Komma, weil ein Nebensatz beginnt: „${anchor},“ (RW 2024 § 73).`],
      text
    );
  }
  // counter-case: a single subjunction is named alone
  const [single] = of((await lists('Sie kommt falls sie Zeit hat noch heute.')).f7, 'KOMMA-0040');
  assert.equal(single.message, 'Vor „falls“ steht ein Komma, weil ein Nebensatz beginnt: „kommt,“ (RW 2024 § 73).');
});

test('F12 live and F7 give the same errors of the stepped rules, one sentence per step at least', async () => {
  let compared = 0;
  for (const text of [
    ...new Set(LEAD_CASES.map(([sentence]) => sentence)),
    'Das Messer war angeblich aber stumpf.',
    'Die Preise steigen nicht stark aber stetig.',
    'Sie kaufte ein roten Apfel.',
    'Sie dankte ein netten Frau.',
    'Er setzte sich auf ein breiten Stein.',
    'Er lief in die Wald.',
    'Sie wohnt in ein kleinen Haus.',
    'Mit ein alten Freund ging er spazieren.',
    'Er kam ohne mehreren alten Büchern.',
    'Jede der Frauen, die klagte, bekam Recht.',
    'Die Frauen, die klagte, bekamen Recht.',
    'Wer gab es dem Kind?',
    'Gestern gab es einem Sturm.',
    'Der Zwergenhammer lag bereit. Er war der einzige, der noch taugte.',
    'Er war der einzige, der noch lachte.',
    'Seid heute arbeitet der Wirt dort.',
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
  assert.ok(compared >= 20, `${compared} errors compared`);
});
