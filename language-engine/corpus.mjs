import { getAllRuleMetadata } from './rules.mjs';
import { normalizeLanguage } from './lexicons.mjs';

const ruleCategories = new Map(getAllRuleMetadata().map((rule) => [rule.id, rule.category]));

/** Run a small authored fixture corpus through the actual engine and report case-level quality metrics. */
export async function evaluateLanguageCorpus(engine, corpus, { providerFactory } = {}) {
  if (!engine || typeof engine.check !== 'function') throw new TypeError('engine.check is required');
  if (!Array.isArray(corpus)) throw new TypeError('corpus must be an array');
  const summary = {
    cases: corpus.length,
    expectedFindingCount: 0,
    knownErrorDetectionCount: 0,
    falsePositiveCount: 0,
    falseNegativeCount: 0,
    ambiguousHintCount: 0,
    categories: {},
    ruleBreakdown: {},
    groups: {},
    results: [],
  };
  for (const entry of corpus) {
    const expected = new Set(entry.expected ?? []);
    const spellingErrors = new Set(
      (entry.spellingErrors ?? []).map((word) => String(word).toLocaleLowerCase(normalizeLanguage(entry.language)))
    );
    const mockProviders = providerFactory?.(entry) ?? {
      hunspell: async (words) => ({
        misspelled: words.filter((word) =>
          spellingErrors.has(word.toLocaleLowerCase(normalizeLanguage(entry.language)))
        ),
        suggestions: entry.suggestions ?? {},
      }),
    };
    const result = await engine.check({
      text: entry.text,
      language: entry.language,
      profile: entry.profile,
      settings: entry.settings,
      sceneId: `corpus:${entry.id}`,
      projectId: 'language-corpus',
      revision: 1,
      lexicons: entry.lexicons,
      providers: mockProviders,
    });
    const actualRules = new Set(result.issues.map((issue) => issue.ruleId));
    const missing = [...expected].filter((ruleId) => !actualRules.has(ruleId));
    const unexpectedIssues = result.issues.filter((issue) => !expected.has(issue.ruleId));
    summary.expectedFindingCount += expected.size;
    summary.knownErrorDetectionCount += expected.size - missing.length;
    summary.falseNegativeCount += missing.length;
    summary.falsePositiveCount += unexpectedIssues.length;
    if (entry.group === 'ambiguous')
      summary.ambiguousHintCount += result.issues.filter(
        (issue) => expected.has(issue.ruleId) && issue.severity === 'suggestion'
      ).length;
    const group = entry.group ?? 'unspecified';
    summary.groups[group] = (summary.groups[group] ?? 0) + 1;
    const detected = [...actualRules].map(
      (ruleId) =>
        ruleCategories.get(ruleId) ?? result.issues.find((issue) => issue.ruleId === ruleId)?.category ?? 'UNKNOWN'
    );
    for (const category of detected) summary.categories[category] = (summary.categories[category] ?? 0) + 1;
    for (const ruleId of expected) {
      const item = summary.ruleBreakdown[ruleId] ?? { expectedCases: 0, detectedCases: 0, falseNegativeCases: 0 };
      item.expectedCases++;
      if (actualRules.has(ruleId)) item.detectedCases++;
      else item.falseNegativeCases++;
      summary.ruleBreakdown[ruleId] = item;
    }
    summary.results.push({
      id: entry.id,
      expected: [...expected],
      actual: [...actualRules],
      missing,
      unexpected: unexpectedIssues.map((issue) => ({
        ruleId: issue.ruleId,
        category: issue.category,
        expected: issue.expected,
      })),
      status: missing.length === 0 && unexpectedIssues.length === 0 ? 'pass' : 'review',
    });
  }
  summary.precision =
    summary.knownErrorDetectionCount + summary.falsePositiveCount === 0
      ? 1
      : summary.knownErrorDetectionCount / (summary.knownErrorDetectionCount + summary.falsePositiveCount);
  summary.recall =
    summary.expectedFindingCount === 0 ? 1 : summary.knownErrorDetectionCount / summary.expectedFindingCount;
  return summary;
}
