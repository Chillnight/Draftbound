import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProject } from '../project.mjs';
import { reviewProject } from '../review.mjs';
import { checkSpelling } from '../spell.mjs';

async function assertWords(language, accepted, rejected) {
  const words = [...accepted, ...rejected];
  const result = await checkSpelling({ language, words });
  assert.deepEqual(result.misspelled, rejected, `unexpected Hunspell results for ${language}`);
}

test('US English accepts common words and inflections while rejecting common typos and British spelling', async () => {
  await assertWords('en',
    ['the', 'writer', 'writers', 'writing', 'chapters', 'characters', 'calendar', 'color'],
    ['teh', 'writng', 'freind', 'colour']);
});

test('US English does not expand into SCOWL large-list entries documented as typo risks', async () => {
  await assertWords('en', ['calendar'], ['calender', 'ort']);
});

test('German dictionaries accept inflections and productive compounds and catch representative typos', async () => {
  const accepted = ['Haus', 'Haustürschlüssel', 'Bücherregale', 'Häusern', 'schrieben', 'schreibst', 'Rechtschreibprüfungen'];
  const rejected = ['Haußtürschlüssel', 'Rechtschreibprüfunng'];
  for (const language of ['de-AT', 'de-DE', 'de-CH']) await assertWords(language, accepted, rejected);
});

test('German locale dictionaries preserve Austrian and Swiss spelling conventions', async () => {
  await assertWords('de-AT', ['Straße', 'Grüße', 'Jänner', 'Palatschinke'], ['Strasse', 'Grüsse']);
  await assertWords('de-DE', ['Straße', 'Grüße', 'Januar'], ['Strasse', 'Grüsse', 'Jänner', 'Palatschinke']);
  await assertWords('de-CH', ['Strasse', 'Grüsse', 'Januar'], ['Straße', 'Grüße']);
});

test('approved story names and project word lists are accepted in manuscript context', async () => {
  const project = createProject();
  project.personalWords.push('Sternenwyrm');
  project.dictionaries = [{ id: 'approved-list', name: 'Story terms', words: ['Velinar'] }];
  project.world.push({
    id: 'hero', title: 'Femuzi Sturmschild', category: 'character', summary: '', details: '',
    tags: '', aliases: 'Femuzi, Ely', appearance: '', links: []
  });
  project.chapters[0].blocks = [{ runs: [{ text: 'Femuzi trifft Ely. Der Sternenwyrm folgt Velinar. Rechtschreibprüfunng.' }] }];

  const report = await reviewProject(project, project.chapters[0].id);
  const spellingIssues = report.chapters[0].issues.filter(issue => issue.rule === 'spelling');
  assert.deepEqual(spellingIssues.map(issue => issue.expected), ['Rechtschreibprüfunng']);
});

test('vendored German Hunspell files match every recorded source hash', async () => {
  const manifestUrl = new URL('../dictionaries/sources.json', import.meta.url);
  const manifest = JSON.parse(await fs.readFile(manifestUrl, 'utf8'));
  const dictionaries = manifest.files.filter(entry => /de_(?:AT|DE|CH)_frami\.(?:aff|dic)$/.test(entry.file));
  assert.equal(dictionaries.length, 6, 'manifest should pin the six original AFF and DIC files');

  for (const entry of dictionaries) {
    assert.match(entry.source, /^https:\/\/raw\.githubusercontent\.com\/LibreOffice\/dictionaries\/master\/de\//);
    const bytes = await fs.readFile(new URL(`../dictionaries/${entry.file}`, import.meta.url));
    const actual = createHash('sha256').update(bytes).digest('hex');
    assert.equal(actual, entry.sha256, `${entry.file} differs from dictionaries/sources.json`);
  }
});
