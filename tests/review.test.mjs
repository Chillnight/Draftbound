import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../project.mjs';
import { reviewProject } from '../review.mjs';
import { applyIssue, applySafeIssues, blockPlainText } from '../public/review-tools.mjs';

const chapter = (project, blocks) => {
  project.chapters[0].blocks = blocks;
  project.chapters[0].title = 'Probe';
  return project.chapters[0];
};
const block = (...runs) => ({ runs: runs.length ? runs : [{ text: '' }] });
const rules = result => result.chapters[0].issues.map(item => item.rule);

test('Korrekturbericht findet echte lokale Rechtschreibfehler und gibt Vorschläge', async () => {
  const project = createProject();
  chapter(project, [block({ text: 'Rechtschreibprüfunng. Die Haustür blieb geschlossen.' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  const typo = result.chapters[0].issues.find(item => item.rule === 'spelling');
  assert.ok(typo);
  assert.equal(typo.expected, 'Rechtschreibprüfunng');
  assert.ok(typo.suggestions.includes('Rechtschreibprüfung'));
  assert.equal(typo.safeAutoApply, false);
  assert.equal(result.summary.spelling, 1);
});

test('eigene Figurennamen und Eigennamen aus der Welt werden von der Rechtschreibprüfung ausgenommen', async () => {
  const project = createProject();
  project.personalWords.push('Sternenwyrm');
  project.world.push({ id: 'hero', title: 'Femuzi Sturmschild', category: 'character', summary: '', details: '', tags: '', aliases: 'Femuzi, Ely', appearance: '', links: [] });
  chapter(project, [block({ text: 'Femuzi trifft Ely. Der Sternenwyrm schläft.' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  assert.equal(result.summary.spelling, 0);
});

test('Formatierungsfehler sind auffindbar und deterministische Leerzeichenkorrekturen batchbar', async () => {
  const project = createProject();
  const c = chapter(project, [block({ text: 'Mara  ging ', bold: true }, { text: ',spät;nach Hause.' })]);
  const result = await reviewProject(project, c.id);
  const safe = result.chapters[0].issues.filter(item => item.safeAutoApply);
  assert.ok(safe.some(item => item.rule === 'repeated-space'));
  assert.ok(safe.some(item => item.rule === 'space-before-punctuation'));
  assert.ok(safe.some(item => item.rule === 'space-after-punctuation'));
  assert.ok(applySafeIssues(project, safe) >= 3);
  assert.equal(blockPlainText(c.blocks[0]), 'Mara ging, spät; nach Hause.');
  assert.ok(c.blocks[0].runs.some(run => run.bold));
});

test('doppelte Leerzeichen an den Absatzrändern werden beim Sammellauf vollständig entfernt', async () => {
  const project = createProject();
  chapter(project, [block({ text: '  Anfang und Ende  ' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  const safe = result.chapters[0].issues.filter(item => item.safeAutoApply);
  assert.equal(applySafeIssues(project, safe), 2);
  assert.equal(blockPlainText(project.chapters[0].blocks[0]), 'Anfang und Ende');
});

test('dass/das, lowercase sentence starts and a narrow weil hint stay advisory with full correction spans', async () => {
  const project = createProject();
  chapter(project, [block({ text: 'Ich denke, das du recht hast. später geht er heim. Weil er ist müde.' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  const issues = result.chapters[0].issues;
  const dass = issues.find(item => item.rule === 'dass-das');
  assert.equal(dass?.expected, 'das');
  assert.equal(dass?.replacement, 'dass');
  assert.equal(dass?.safeAutoApply, false);
  assert.ok(issues.some(item => item.rule === 'sentence-start-capital' && item.expected === 'später'));
  const weil = issues.find(item => item.rule === 'weil-word-order');
  assert.equal(weil?.expected, 'Weil er ist müde');
  assert.equal(weil?.replacement, 'Weil er müde ist');
  assert.equal(weil?.possibleLogic, true);
  assert.equal(weil?.safeAutoApply, false);
  assert.equal(applyIssue(project, dass), true);
  const capitalization = issues.find(item => item.rule === 'sentence-start-capital');
  assert.equal(capitalization?.expected, 'später');
  assert.equal(capitalization?.replacement, 'Später');
  assert.equal(applyIssue(project, capitalization), false, 'a report offset changed after an earlier insertion');
  const refreshed = (await reviewProject(project, project.chapters[0].id)).chapters[0].issues;
  const currentWeil = refreshed.find(item => item.rule === 'weil-word-order');
  assert.equal(currentWeil?.expected, 'Weil er ist müde');
  assert.equal(applyIssue(project, currentWeil), true);
  assert.equal(blockPlainText(project.chapters[0].blocks[0]).includes('Weil er müde ist.'), true);
});

test('valide relativesätze, korrekte weil-stellung und Eigennamen mit Binnenmajuskel bleiben unmarkiert', async () => {
  const project = createProject();
  chapter(project, [block({ text: 'Das Buch, das du liest, ist neu. Weil er müde ist, geht er heim. iPhone bleibt klein. „Hallo.“' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  assert.equal(result.chapters[0].issues.filter(item => ['dass-das', 'weil-word-order', 'sentence-start-capital'].includes(item.rule)).length, 0);
});

test('deutsche, englische und gerade Anführungszeichen werden passend gezählt', async () => {
  const project = createProject();
  chapter(project, [block({ text: '„Hallo.“ “Hello.” "Again."' }), block({ text: '„Offen' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  const quoteIssues = result.chapters[0].issues.filter(item => item.rule === 'unbalanced-delimiter');
  assert.equal(quoteIssues.length, 1);
  assert.equal(quoteIssues[0].expected, '„');
  assert.equal(quoteIssues[0].blockIndex, 1);
});

test('Formatierungsbefunde für Satzzeichen, doppelte Wörter und leere Absätze bleiben Hinweise', async () => {
  const project = createProject();
  chapter(project, [block({ text: 'Und und dann??' }), block({ text: '' }), block({ text: '' }), block({ text: '„Hallo“' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  assert.ok(rules(result).includes('repeated-word'));
  assert.ok(rules(result).includes('repeated-punctuation'));
  assert.ok(rules(result).includes('extra-empty-paragraph'));
  assert.equal(result.chapters[0].issues.find(item => item.rule === 'repeated-word')?.safeAutoApply, false);
  assert.equal(result.chapters[0].issues.find(item => item.rule === 'extra-empty-paragraph')?.safeAutoApply, false);
  assert.ok(!rules(result).includes('unbalanced-delimiter'));
});

test('wiederholte Groß/Kleinschreibung markiert exakt das zweite ganze Wort', async () => {
  const project = createProject();
  chapter(project, [block({ text: 'Die die Tänzerin ging. Wort Wanderer bleibt.' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  const duplicate = result.chapters[0].issues.find(item => item.rule === 'repeated-word');
  assert.equal(duplicate?.expected, 'die');
  assert.equal(duplicate?.start, 'Die '.length);
  assert.equal(result.chapters[0].issues.some(item => item.expected === 'Wanderer' && item.rule === 'repeated-word'), false);
});

test('wiederholte Wörter direkt nach einem vorangestellten unterschiedlichen Wort werden nicht übersehen', async () => {
  const project = createProject();
  chapter(project, [block({ text: 'Er ging ging langsam.' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  const duplicate = result.chapters[0].issues.find(item => item.rule === 'repeated-word');
  assert.equal(duplicate?.expected, 'ging');
  assert.equal(duplicate?.start, 'Er ging '.length);
});

test('deutsche Grammatikregeln werden nicht auf Englisch angewendet und übliche Abkürzungen starten keinen neuen Satz', async () => {
  const project = createProject();
  project.language = 'en';
  chapter(project, [block({ text: 'I think, das du kommst. Weil er ist müde.' })]);
  const english = await reviewProject(project, project.chapters[0].id);
  assert.equal(english.chapters[0].issues.some(item => ['dass-das', 'weil-word-order'].includes(item.rule)), false);

  project.language = 'de-DE';
  project.chapters[0].blocks = [block({ text: 'Er fuhr z. B. leise weiter. dann hielt er an.' })];
  const german = await reviewProject(project, project.chapters[0].id);
  const lowercaseStarts = german.chapters[0].issues.filter(item => item.rule === 'sentence-start-capital').map(item => item.expected);
  assert.deepEqual(lowercaseStarts, ['dann']);
});

test('weil-Tipps machen keine Teilkorrektur, wenn die Satzgrenze unsicher ist', async () => {
  const project = createProject();
  chapter(project, [block({ text: 'Weil er ist müde und allein, bleibt er daheim.' })]);
  const result = await reviewProject(project, project.chapters[0].id);
  const hint = result.chapters[0].issues.find(item => item.rule === 'weil-word-order');
  assert.ok(hint);
  assert.equal(hint.replacement, undefined);
  assert.deepEqual(hint.suggestions, []);
  assert.equal(hint.safeAutoApply, false);
});

test('sehr lange Wörter werden als ungeprüft gekennzeichnet statt die gesamte Prüfung abzubrechen', async () => {
  const project = createProject();
  const long = 'a'.repeat(101);
  chapter(project, [block({ text: `Satz mit ${long}.` })]);
  const result = await reviewProject(project, project.chapters[0].id);
  const notice = result.chapters[0].issues.find(item => item.rule === 'dictionary-length-limit');
  assert.equal(notice?.expected, long);
  assert.equal(notice?.severity, 'warning');
  assert.ok(notice?.message.includes('nicht geprüft'));
});

test('manuelle Ersetzung validiert Kontext, lässt andere Kapitel unberührt und erhält Rich-Text-Segmente', () => {
  const project = createProject();
  const c = chapter(project, [block({ text: 'Rechtschreibprüfunng ', bold: true }, { text: 'ist falsch.' })]);
  const item = { chapterId: c.id, blockIndex: 0, start: 0, end: 20, expected: 'Rechtschreibprüfunng', replacement: 'Rechtschreibprüfung', contextBefore: '', contextAfter: ' ist falsch.' };
  assert.equal(applyIssue(project, item), true);
  assert.equal(blockPlainText(c.blocks[0]), 'Rechtschreibprüfung ist falsch.');
  assert.equal(c.blocks[0].runs[0].bold, true);
  assert.equal(applyIssue(project, item), false, 'erneutes Anwenden mit veraltetem Text wird abgelehnt');
  const stale = { ...item, expected: 'richtig' };
  assert.equal(applyIssue(project, stale, 'falsch'), false);
});

test('Bericht kennzeichnet gekürzte Ausgaben ausdrücklich, wenn die 2.000-Hinweisgrenze erreicht ist', async () => {
  const project = createProject();
  const text = Array.from({ length: 2100 }, (_, i) => `Wort${i}  Text`).join('. ');
  chapter(project, [block({ text })]);
  const result = await reviewProject(project, project.chapters[0].id);
  assert.equal(result.chapters[0].issues.length, 2000);
  assert.equal(result.summary.truncated, true);
  assert.equal(result.summary.returnedIssues, 2000);
  assert.ok(result.summary.omittedIssues > 0);
});

test('nicht vorhandene Kapitel werden sauber abgewiesen', async () => {
  await assert.rejects(reviewProject(createProject(), 'missing'), /Kapitel nicht gefunden/);
});

// W6-X (agent X, merge step 5c): the report path gives the German adapter its own suggestion budget (300 ms); the
// interactive path passes no budget and keeps the engine default (100 ms). Fails under load with the default budget.
test('Berichtspfad: Vorschlagsbudget 300 ms wird an den Adapter übergeben; interaktiver Pfad behält den Standard', async () => {
  const { createGermanSpelling } = await import('../desktop/german-spelling.mjs');
  const { REPORT_SUGGESTION_BUDGET_MS } = await import('../review.mjs');
  assert.equal(REPORT_SUGGESTION_BUDGET_MS, 300);
  const calls = [];
  const orthos = { suggest: (word, region, options) => { calls.push(options); return ['Haus']; } };
  const german = createGermanSpelling({ orthos, status: 'ok', artifactVersion: 'test' });
  await german.spellingSuggestions({ word: 'Hause', language: 'de-AT', budgetMs: REPORT_SUGGESTION_BUDGET_MS });
  await german.spellingSuggestions({ word: 'Hause', language: 'de-AT' });
  assert.equal(calls[0].budgetMs, 300);
  assert.equal(Object.hasOwn(calls[1], 'budgetMs'), false, 'interactive callers keep the engine default');
  await assert.rejects(german.spellingSuggestions({ word: 'Hause', language: 'de-AT', budgetMs: -1 }), RangeError);
});

test('Berichtspfad: reviewProject übergibt das Berichtsbudget an jeden Vorschlagsaufruf', async () => {
  const project = createProject();
  chapter(project, [block({ text: 'Rechtschreibprüfunng. Die Haustür blieb geschlossen.' })]);
  const budgets = [];
  const fake = {
    checkSpelling: async words => ({ dictionary: 'test', engine: 'test', misspelled: words.filter(w => w === 'Rechtschreibprüfunng') }),
    spellingSuggestions: async ({ word, budgetMs }) => { budgets.push(budgetMs); return { word, suggestions: ['Rechtschreibprüfung'] }; },
  };
  const result = await reviewProject(project, project.chapters[0].id, { germanSpelling: async () => fake });
  assert.ok(budgets.length > 0);
  assert.ok(budgets.every(value => value === 300));
  assert.ok(result.chapters[0].issues.some(item => item.rule === 'spelling' && item.suggestions.includes('Rechtschreibprüfung')));
});

// QG1 part B: after an ellipsis the sentence boundary is not unambiguous (RW 2024 § 54 (6), § 78), so the legacy
// sentence-start hint stays silent there; real sentence ends and the block start keep the hint. Synthetic sentences.
const lowercaseSentenceStarts = async text => {
  const project = createProject();
  project.language = 'de-DE';
  chapter(project, [block({ text })]);
  const result = await reviewProject(project, project.chapters[0].id);
  return result.chapters[0].issues.filter(item => item.rule === 'sentence-start-capital').map(item => item.expected);
};

test('QG1: nach Auslassungspunkten (… oder mehrere Punkte, auch mit Leerzeichen) kein Satzanfangsbefund', async () => {
  for (const text of [
    'Ein Wimmern... feucht, tief.',
    'Ein Wimmern … feucht.',
    'Er schwieg… dann ging er.',
    'Er schwieg. . . lange.',
    'Er schwieg.. lange.',
    '„Ich weiß nicht…“ sagte er.',
  ]) assert.deepEqual(await lowercaseSentenceStarts(text), [], text);
});

test('QG1: echte Satzschlüsse (Punkt, Fragezeichen) vor Kleinschreibung werden weiter gemeldet', async () => {
  assert.deepEqual(await lowercaseSentenceStarts('Sie kam. etwas war falsch.'), ['etwas']);
  assert.deepEqual(await lowercaseSentenceStarts('Sie kam? etwas war falsch.'), ['etwas']);
  assert.deepEqual(await lowercaseSentenceStarts('Er fuhr z. B. leise weiter. dann hielt er an.'), ['dann']);
  assert.deepEqual(await lowercaseSentenceStarts('Sie schwieg... lange. dann ging sie.'), ['dann']);
  assert.deepEqual(await lowercaseSentenceStarts('später kam sie.'), ['später']);
});

test('QG1: Großschreibung nach Auslassungspunkten (Satzanfang, Name, Nomen) bleibt ohne Befund', async () => {
  for (const text of ['Er schwieg... Dann ging er.', 'Er wartete… Lena kam.', 'Sie sah hin… Häuser brannten.']) {
    const project = createProject();
    project.language = 'de-DE';
    chapter(project, [block({ text })]);
    const issues = (await reviewProject(project, project.chapters[0].id)).chapters[0].issues;
    assert.deepEqual(issues.filter(item => item.rule === 'sentence-start-capital'), [], text);
    const capitalized = text.match(/(?:\.\.\.|…) (\p{Lu}\p{L}*)/u)[1];
    assert.deepEqual(issues.filter(item => item.expected === capitalized), [], `${text}: kein Befund am Großwort`);
  }
});
