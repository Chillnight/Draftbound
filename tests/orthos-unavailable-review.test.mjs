import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGermanSpelling } from '../desktop/german-spelling.mjs';
import { reviewProject } from '../review.mjs';

function project({ language = 'de-AT', text = '' } = {}) {
  return {
    language,
    personalWords: [],
    dictionaries: [],
    world: [],
    chapters: [{
      id: 'chapter-1',
      title: 'Kapitel 1',
      blocks: [{ runs: [{ text }] }],
    }],
  };
}

test('unavailable German check and suggestion results identify the failed artifact without Hunspell fallback', async () => {
  const hunspellCalls = [];
  const hunspell = {
    checkSpelling: async input => { hunspellCalls.push(['check', input]); return { misspelled: ['seperat'] }; },
    spellingSuggestions: async input => { hunspellCalls.push(['suggest', input]); return { suggestions: ['separat'] }; },
  };

  for (const artifactStatus of ['missing', 'corrupt', 'incompatible']) {
    const adapter = createGermanSpelling({ orthos: null, status: artifactStatus, artifactVersion: 'orthos-de-test', hunspell });
    assert.deepEqual(await adapter.checkSpelling(['seperat'], { language: 'de-AT' }), {
      dictionary: 'de-AT', engine: 'Draftbound Orthos', misspelled: [],
      status: 'unavailable', artifactStatus, checked: false,
    });
    assert.deepEqual(await adapter.spellingSuggestions({ word: 'seperat', language: 'de-AT' }), {
      word: 'seperat', suggestions: [], status: 'unavailable', artifactStatus, checked: false,
    });
  }
  assert.deepEqual(hunspellCalls, []);
});

test('German review exposes unavailable spelling while retaining formatting findings', async () => {
  const draft = project({ text: 'Die  Rechtschreibprüfunng beginnt.' });
  const germanSpelling = async () => createGermanSpelling({ orthos: null, status: 'missing' });
  const report = await reviewProject(draft, 'chapter-1', { germanSpelling });

  assert.equal(report.spellingStatus, 'unavailable');
  assert.equal(report.spellingArtifactStatus, 'missing');
  assert.equal(report.chapters[0].spellingStatus, 'unavailable');
  assert.equal(report.chapters[0].spellingArtifactStatus, 'missing');
  assert.equal(report.summary.spelling, 0);
  assert.ok(report.chapters[0].issues.some(issue => issue.rule === 'repeated-space'));
});

test('healthy Orthos result and German review shape stay unchanged', async () => {
  const orthos = {
    checkMany: words => words.filter(word => word === 'seperat'),
    verdictMany: words => words.map(word => ({word,verdict:word === 'seperat'?'error':'ok',validRegions:[]})),
    suggest: word => word === 'seperat' ? ['separat'] : [],
  };
  const adapter = createGermanSpelling({ orthos, status: 'ok', artifactVersion: 'orthos-de-test' });
  assert.deepEqual(await adapter.checkSpelling(['seperat'], { language: 'de-AT' }), {
    dictionary: 'de-AT', engine: 'Draftbound Orthos', misspelled: ['seperat'],
  });
  const report = await reviewProject(project({ text: 'Das ist seperat.' }), 'chapter-1', {
    germanSpelling: async () => adapter,
  });
  assert.equal(Object.hasOwn(report, 'spellingStatus'), false);
  assert.equal(Object.hasOwn(report.chapters[0], 'spellingStatus'), false);
  assert.deepEqual(report.chapters[0].issues.filter(issue => issue.rule === 'spelling').map(issue => issue.expected), ['seperat']);
});

test('English review still uses the existing spelling path without touching the German adapter', async () => {
  const draft = project({ language: 'en', text: 'This is writting a seperat test.' });
  const germanSpelling = () => { throw new Error('German adapter must not run for English'); };
  const report = await reviewProject(draft, 'chapter-1', { germanSpelling });
  const spelling = report.chapters[0].issues.filter(issue => issue.rule === 'spelling');
  assert.deepEqual(spelling.map(issue => issue.expected), ['writting', 'seperat']);
  assert.ok(spelling[1].suggestions.includes('separate'));
  assert.equal(Object.hasOwn(report, 'spellingStatus'), false);
});
