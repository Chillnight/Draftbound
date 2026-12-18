import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../project.mjs';
import { reviewProject } from '../review.mjs';

function reportProject(text) {
  const project = createProject();
  project.language = 'de-DE';
  project.chapters[0].blocks = [{ runs: [{ text }] }];
  return project;
}

test('the manuscript report ranks a cached spelling list at the occurrence in the original block', async () => {
  const project = reportProject('Gerage. 🚪. Die Gerage ist offen. Das Gerage ist offen. Die Apfelbaume blühen.');
  const report = await reviewProject(project);
  const issues = report.chapters[0].issues.filter(item => item.rule === 'spelling');
  assert.deepEqual(issues.map(item => item.expected), ['Gerage', 'Gerage', 'Gerage', 'Apfelbaume']);
  assert.equal(issues[0].suggestions.indexOf('Garage'), 3);
  assert.deepEqual(issues[1].suggestions.slice(0, 2), ['Gerade', 'Garage']);
  assert.deepEqual(issues[2].suggestions.slice(0, 2), ['Gerade', 'Gelage']);
  assert.equal(issues[3].suggestions[0], 'Apfelbäume');
  assert.ok(issues.every(item => item.safeAutoApply === false));
});

test('author spelling candidates stay ahead of contextual report suggestions', async () => {
  const project = reportProject('Die Gerage ist offen. Die Apfelbaume blühen.');
  project.personalWords = ['Gerate', 'Apfelblume'];
  const report = await reviewProject(project);
  const issues = report.chapters[0].issues.filter(item => item.rule === 'spelling');
  assert.deepEqual(issues.map(item => item.suggestions[0]), ['Gerate', 'Apfelblume']);
});

test('historical report targets retain their order and bare case variants use their own spelling lists', async () => {
  const project = reportProject('Das Schloz ist offen. Gerage. gerage.');
  project.languageSettings = { ...project.languageSettings, historicalSpelling: '1996' };
  const report = await reviewProject(project);
  const issues = report.chapters[0].issues.filter(item => item.rule === 'spelling');
  assert.deepEqual(issues.map(item => item.expected), ['Schloz', 'Gerage', 'gerage']);
  assert.deepEqual(issues[0].suggestions.slice(0, 2), ['Schloß', 'schloß']);
  assert.deepEqual(issues.slice(1).map(item => item.suggestions[0]), ['Gerade', 'gerade']);
});

test('an unqueried case variant retains a known spelling list when the report budget runs out', async () => {
  const fillers = Array.from({ length: 199 }, (_, index) =>
    'wort' + String.fromCharCode(97 + Math.floor(index / 26), 97 + index % 26));
  const project = reportProject(['Gerage', ...fillers, 'gerage'].join(' '));
  const queried = [];
  const adapter = {
    checkSpelling: async words => ({ misspelled: words }),
    spellingSuggestions: async ({ word }) => {
      queried.push(word);
      return { suggestions: word === 'Gerage' ? ['Gerade', 'Garage'] : [] };
    },
  };
  const report = await reviewProject(project, undefined, { germanSpelling: async () => adapter });
  assert.equal(queried.length, 200);
  assert.ok(!queried.includes('gerage'));
  const unqueried = report.chapters[0].issues.find(item => item.rule === 'spelling' && item.expected === 'gerage');
  assert.deepEqual(unqueried.suggestions, ['Gerade', 'Garage']);
});

test('a failed optional context lookup keeps the successful dictionary list in the report', async () => {
  const project = reportProject('Die Gerage ist offen.');
  const raw = ['Gerade', 'Gerate', 'Gefrage', 'Garage'];
  const adapter = {
    checkSpelling: async () => ({ misspelled: ['Gerage'] }),
    spellingSuggestions: async () => ({ suggestions: raw }),
    contextualDialectCheck: async () => { throw new Error('Optional morphology is unavailable'); },
  };
  const report = await reviewProject(project, undefined, { germanSpelling: async () => adapter });
  const [issue] = report.chapters[0].issues.filter(item => item.rule === 'spelling');
  assert.deepEqual(issue.suggestions, raw);
});
