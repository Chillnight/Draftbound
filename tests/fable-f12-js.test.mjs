// F12, step 7 (JS): one card per correction (oneCardPerCorrection, orthos-grammar/responsibility.mjs) and both case spellings of a word on the
// suggestion list (providers/contextual-ranking.mjs). The F7 list, live grammar and live spelling come from the real client driver
// (tools/code-standard/lib/client-session.mjs), de-DE. All sentences are invented; the only name is the placeholder „Herr Muster“.
// "Red" in a test name: the base gave the other result.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { openClientSession } from '../tools/code-standard/lib/client-session.mjs';
import { oneCardPerCorrection } from '../language-engine/orthos-grammar/responsibility.mjs';
import { replacementVerdict, verifyBeforeApply } from '../language-engine/context/apply-guard.mjs';
import { withBothCaseSpellings } from '../language-engine/providers/contextual-ranking.mjs';
import { rankTypoSuggestions } from '../language-engine/providers/suggestions.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const sessions = new Map();
async function session(settings = {}, language = 'de-DE') {
  const key = `${language}|${JSON.stringify(settings)}`;
  if (!sessions.has(key)) sessions.set(key, await openClientSession({ root: ROOT, language, languageSettings: settings }));
  return sessions.get(key);
}
after(async () => {
  for (const open of sessions.values()) await open.close();
});
/** The cards of the review view of one sentence. */
async function review(text, settings) {
  const open = await session(settings);
  open.setScene(text);
  const result = await open.client.review({ sceneIds: ['s1'] });
  return result.chapters
    .flatMap((chapter) => chapter.issues)
    .map((issue) => ({ rule: issue.ruleId, kind: issue.findingKind, certainty: issue.certainty, values: (issue.replacements ?? []).map((r) => r.value), issue }));
}
async function liveGrammar(text, settings) {
  const open = await session(settings);
  return (await open.liveGrammar(text)).findings.map((issue) => issue.ruleId);
}
const rules = (cards) => cards.map((card) => card.rule);

// --- one card per correction: the pairs of the class in review ---

const ONE_CARD = [
  // the speller beside a rule of the core
  ['Wir treffen uns heute abend.', 'OG-DE-ORTHO-0018'],
  ['Der berliner Turm ist hoch.', 'OG-DE-GROSS-0004'],
  ["Er ging in's Haus.", 'OG-DE-ZEICHEN-0028'],
  ['Wir kommen in bezug auf den Vertrag.', 'OG-DE-ORTHO-0046'],
  // the speller beside a hint or an option: the error stays
  ["Wir haben zwei Auto's.", 'DB-LEX-SPELL-0001'],
  ['Ich weiß, daß er kommt.', 'DB-LEX-SPELL-0001'],
  // a JS rule beside a rule of the core
  ['Sie will die Tür auf machen.', 'OG-DE-ORTHO-0006'],
  ['Das ist Hans Hund.', 'OG-DE-ZEICHEN-0044'],
  ['Der Wirt ging ... langsam hinaus.', 'OG-DE-ZEICHEN-0031'],
  // the card whose correction can be applied
  ['„Komm her.“, sagte Herr Muster.', 'DB-DE-DIALOG-0001'],
  // two rules of the core
  ['Er kam am 3 Mai zurück.', 'OG-DE-ZEICHEN-0043'],
];

test('F12 one card in review for two findings that make the same edit (red)', async () => {
  for (const [text, rule] of ONE_CARD) assert.deepEqual(rules(await review(text)), [rule], text);
});

test('F12 two rules make one card in live grammar too (red)', async () => {
  for (const [text, rule] of [
    ['Sie will die Tür auf machen.', 'OG-DE-ORTHO-0006'],
    ['Das ist Hans Hund.', 'OG-DE-ZEICHEN-0044'],
    ['„Komm her.“, sagte Herr Muster.', 'DB-DE-DIALOG-0001'],
  ])
    assert.deepEqual(await liveGrammar(text), [rule], text);
});

test('F12 the card the client can apply stays: the correction of the dialogue rule, not the empty one of the core (red)', async () => {
  const cards = await review('„Komm her.“, sagte Herr Muster.');
  // F13 (T2): one card for the one correction; the first card alone was green without oneCardPerCorrection as well.
  assert.equal(cards.length, 1, rules(cards).join());
  const [card] = cards;
  assert.equal(card.rule, 'DB-DE-DIALOG-0001');
  assert.ok(card.values[0].length > 0);
});

test('F12 two different corrections stay two cards', async () => {
  for (const [text, expected] of [
    ["Das war Klaus's Hund.", ['DB-LEX-SPELL-0001', 'OG-DE-ZEICHEN-0027']],
    ['Der Zug ankommt um acht.', ['DB-DE-CTX-0001', 'OG-DE-VERB-0070']],
    ['Er hat das haus gesehen und ging  weiter.', ['DB-DE-ORTHO-0024', 'OG-DE-ZEICHEN-0013']],
    ['Mit Deinen alten Freund ging er fort.', ['OG-DE-KASUS-0003', 'OG-DE-ORTHO-0038']],
    ['Die Karavane ankommt morgen.', ['DB-DE-CTX-0001', 'DB-LEX-SPELL-0001']],
  ])
    assert.deepEqual(rules(await review(text)).sort(), expected, text);
});

test('F12 with the rule disabled or the finding ignored the other card is back', async () => {
  assert.deepEqual(rules(await review("Er ging in's Haus.", { disabledRules: ['OG-DE-ZEICHEN-0028'] })), ['DB-LEX-SPELL-0001']);
  const old = 'Ich weiß, daß er kommt.';
  assert.deepEqual(rules(await review(old, { disabledRules: ['DB-LEX-SPELL-0001'] })), ['DB-DE-ORTHO-0011']);
  assert.deepEqual(rules(await review(old, { ignoredSpellingWords: ['daß'] })), ['DB-DE-ORTHO-0011']);
});

// --- the condition on its own ---

const finding = (ruleId, startOffset, expected, value, more = {}) => ({
  ruleId,
  provider: ruleId.startsWith('OG-') ? 'orthos-grammar' : 'draftbound',
  source: ruleId,
  severity: 'error',
  category: 'GRAMMAR',
  startOffset,
  endOffset: startOffset + expected.length,
  expected,
  replacements: value === undefined ? [] : [{ value, ...(ruleId.startsWith('OG-') ? { editSafety: 'single-token' } : {}) }],
  ...(ruleId.startsWith('OG-') ? { contract: 2, findingKind: 'error', certainty: 'certain' } : {}),
  ...more,
});

test('F12 the same edit on different spans is one card, another edit is not', () => {
  const wide = finding('DB-DE-DIALOG-0001', 0, 'her.“, sagte', 'her“, sagte');
  const narrow = finding('OG-DE-ZEICHEN-0019', 3, '.', '');
  assert.deepEqual(oneCardPerCorrection([wide, narrow]).map((i) => i.ruleId), ['DB-DE-DIALOG-0001']);
  assert.deepEqual(oneCardPerCorrection([narrow, wide]).map((i) => i.ruleId), ['DB-DE-DIALOG-0001']);
  const other = finding('OG-DE-ZEICHEN-0019', 3, '.', '!');
  const both = [wide, other];
  assert.equal(oneCardPerCorrection(both), both);
});

test('F12 who stays: kind, then the correction that can be applied, then core before JS rule before speller, then the earlier one', () => {
  const core = finding('OG-DE-ORTHO-0018', 10, 'abend', 'Abend');
  const speller = finding('DB-LEX-SPELL-0001', 10, 'abend', 'Abend', { category: 'SPELLING', replacements: [{ value: 'Abend' }, { value: 'aber' }] });
  const js = finding('DB-DE-ORTHO-0014', 10, 'abend', 'Abend');
  const ids = (list) => oneCardPerCorrection(list).map((i) => i.ruleId);
  assert.deepEqual(ids([speller, js, core]), ['OG-DE-ORTHO-0018']);
  assert.deepEqual(ids([speller, js]), ['DB-DE-ORTHO-0014']);
  assert.deepEqual(ids([speller, { ...core, findingKind: 'hint' }]), ['DB-LEX-SPELL-0001']);
  const onlyShown = { ...core, replacements: [{ value: 'Abend', editSafety: 'suggest-only' }] };
  assert.deepEqual(ids([speller, onlyShown]), ['DB-LEX-SPELL-0001']);
  // a likely error is confirmed in review, whatever the class of its value
  assert.deepEqual(ids([speller, { ...onlyShown, certainty: 'likely' }]), ['OG-DE-ORTHO-0018']);
  assert.deepEqual(ids([core, { ...core, ruleId: 'OG-DE-ORTHO-0016' }]), ['OG-DE-ORTHO-0018']);
});

test('F12 the card that stays is unchanged except for the evidence of its providers', () => {
  const core = finding('OG-DE-ORTHO-0018', 10, 'abend', 'Abend', { source: 'Draftbound Orthos-Grammatik' });
  const speller = finding('DB-LEX-SPELL-0001', 10, 'abend', 'Abend', { source: 'Draftbound Orthos' });
  const [card] = oneCardPerCorrection([core, speller]);
  const { providerEvidence, ...rest } = card;
  assert.deepEqual(rest, core);
  assert.deepEqual(providerEvidence, ['Draftbound Orthos']);
});

test('F12 counter-cases of the condition: no correction, a pending list, one rule twice, DB-TYPO-0001, neighbours without overlap', () => {
  const core = finding('OG-DE-ZEICHEN-0013', 4, '  ', ' ');
  for (const other of [
    finding('DB-LEX-SPELL-0001', 4, '  ', undefined),
    finding('DB-LEX-SPELL-0001', 4, '  ', ' ', { replacementState: 'pending' }),
    { ...core },
    finding('DB-TYPO-0001', 4, '  ', ' ', { severity: 'suggestion', category: 'TYPOGRAPHY' }),
    finding('DB-DE-ORTHO-0011', 6, 'ab', 'ab '),
  ]) {
    const list = [core, other];
    assert.equal(oneCardPerCorrection(list), list, other.ruleId);
  }
});

// --- the guard of the client is read, not changed ---

test('F12 verifyBeforeApply and replacementVerdict agree on every class of a value', () => {
  const base = { ...finding('OG-DE-ORTHO-0018', 0, 'abend', 'Abend'), canApply: true, status: 'current' };
  const identity = { tracker: {}, project: {}, scene: {}, sceneText: 'abend' };
  const cases = [
    ['Abend', base, false, true],
    ['Abend', base, true, true],
    ['Abend', { ...base, replacements: [{ value: 'Abend', editSafety: 'suggest-only' }] }, true, false],
    ['Abend', { ...base, replacements: [{ value: 'Abend' }] }, true, false],
    ['Abend', { ...base, certainty: 'likely' }, false, false],
    ['Abend', { ...base, certainty: 'likely' }, true, true],
    ['', { ...base, replacements: [{ value: '', editSafety: 'single-token' }] }, true, false],
    ['a\nb', base, true, false],
    ['abend', base, true, false],
    ['Nacht', base, false, true],
    [undefined, base, true, false],
  ];
  for (const [value, card, authored, ok] of cases) {
    assert.equal(replacementVerdict(card, value, { authored }).ok, ok, `${JSON.stringify(value)} ${authored}`);
    if (value === undefined) continue;
    // Without a source identity the guard refuses in step (2) at the latest; a value it accepts in step (1) gets that far.
    const superseded = verifyBeforeApply(card, { ...identity, replacement: value, authored, isSuperseded: () => true });
    assert.equal(superseded.reason, ok ? 'superseded' : 'not-applicable', `${JSON.stringify(value)} ${authored}`);
  }
});

// --- both case spellings on the suggestion list ---

test('F12 the lists of the plan: both spellings, the verb first at an open place, the noun where only a noun fits (red)', async () => {
  for (const [text, values] of [
    ['Verlage möchten Kataloge ersenden.', ['versenden', 'Versenden', 'erdenden', 'eisenden', 'essenden']],
    ['Wir werden das ersenden.', ['versenden', 'Versenden', 'erdenden', 'eisenden', 'essenden']],
    ['Ihr könnt die Teller edecken.', ['bedecken', 'decken', 'Decken', 'Gedecken', 'stecken']],
    ['Ich möchte das erschieben.', ['erschienen', 'herschieben', 'verschieben', 'erschießen', 'er schieben']],
    ['Er möchte ein Buch estellen.', ['erstellen', 'bestellen', 'stellen', 'Stellen', 'Gestellen']],
    ['Sie will die Tür ufmachen.', ['aufmachen', 'zumachen', 'gutmachen', 'Gutmachen', 'Ursachen']],
    ['Das erschieben des Termins war nötig.', ['erschienen', 'Herschieben', 'Verschieben', 'erschießen', 'er schieben']],
  ]) {
    const card = (await review(text)).find((c) => c.rule === 'DB-LEX-SPELL-0001');
    assert.deepEqual(card?.values, values, text);
  }
});

test('F12 lists that stay: a noun place keeps the capital first, a slip behind the first letter, a typed capital', async () => {
  for (const [text, first] of [
    ['Das ersenden der Kataloge dauert lange.', 'Versenden'],
    ['Beim ersenden ging etwas verloren.', 'Versenden'],
    ['Wir vrsenden die Kataloge.', 'versenden'],
    ['Der ater kam spät heim.', 'aber'],
  ]) {
    const card = (await review(text)).find((c) => c.rule === 'DB-LEX-SPELL-0001');
    assert.equal(card?.values[0], first, text);
    assert.equal(new Set(card.values.map((v) => v.toLowerCase())).size, card.values.length, text);
  }
});

test('F12 the merge on its own: open pairs, no dictionary, a typed capital, the first letter kept, an English list', () => {
  const readings = { Versenden: ['SUB:NOM:SIN:NEU:INF'], versenden: ['VER:INF:NON'], Fahrt: ['SUB:NOM:SIN:FEM'], fahrt: ['VER:2:PLU:PRÄ:NON'] };
  const dialectCheck = { lesarten: (word) => readings[word] ?? [] };
  const offered = new Set(Object.keys(readings));
  assert.deepEqual(withBothCaseSpellings('ahrt', ['Art', 'fahrt'], offered, { dialectCheck }), ['Art', 'fahrt', 'Fahrt']);
  assert.deepEqual(withBothCaseSpellings('ersenden', ['Versenden', 'erdenden'], offered, { dialectCheck }), ['versenden', 'Versenden', 'erdenden']);
  assert.deepEqual(
    withBothCaseSpellings('ersenden', ['Versenden', 'erdenden'], offered, { dialectCheck, contextText: 'Beim ersenden', startOffset: 5 }),
    ['Versenden', 'erdenden']
  );
  // without a dictionary both spellings stay in the speller's order
  assert.deepEqual(withBothCaseSpellings('ersenden', ['Versenden'], offered), ['Versenden', 'versenden']);
  assert.deepEqual(withBothCaseSpellings('Ahrt', ['Fahrt'], offered, { dialectCheck }), ['Fahrt']);
  assert.deepEqual(withBothCaseSpellings('fharten', ['Fahrt'], offered, { dialectCheck }), ['Fahrt']);
  assert.deepEqual(rankTypoSuggestions('olish', ['polish', 'Polish'], null, 'en', { preserveProviderOrder: true }), ['polish']);
  assert.deepEqual(rankTypoSuggestions('ahrt', ['Fahrt', 'fahrt'], null, 'de-DE', { preserveProviderOrder: true }), ['Fahrt', 'fahrt']);
});
