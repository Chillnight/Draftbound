import { AUTO_FIX_SAFETY, createUnifiedIssue } from './model.mjs';
import {
  isAuthorSource,
  matchKnownLexiconRanges,
  normalizeLanguage,
  resolveLexiconEntry,
  stripWordFormatCharacters,
  tokenizeWords,
} from './lexicons.mjs';
import { rankTypoSuggestions } from './providers.mjs';
import { historicalAccepts, normalizeHistoricalSpelling } from './historical-spelling.mjs';

export const FORBIDDEN_SPELLING_RULE_ID = 'DB-LEX-SPELL-0001';
export const HISTORICAL_SPELLING_RULE_ID = 'DB-DE-ORTHO-POLICY-0001';
const VALID_REGIONS = new Set(['AT', 'DE', 'CH']);

/** Keep exact reviewed corrections ahead of lower-ranked provider guesses. */
export function rankSpellingSuggestions(
  word,
  policyTargets,
  candidates,
  lexicon,
  language = 'de-AT',
  { limit = 8, preserveProviderOrder = false, context } = {}
) {
  const boundedLimit = Math.max(0, Math.min(8, Number.isInteger(limit) ? limit : 8));
  if (!boundedLimit) return [];
  const ranked = rankTypoSuggestions(word, candidates, lexicon, language, {
    limit: boundedLimit,
    preserveProviderOrder,
    context,
  });
  const seen = new Set();
  const output = [];
  for (const value of [...(Array.isArray(policyTargets) ? policyTargets : []), ...ranked]) {
    if (typeof value !== 'string' || !value || value === String(word) || seen.has(value)) continue;
    seen.add(value);
    output.push(value);
    if (output.length >= boundedLimit) break;
  }
  return output;
}

function isPolicyRow(row) {
  const policy =
    (row?.status === 'KNOWN_MISSPELLING' && row?.runtimePolicy === 'FORBIDDEN_STANDARD_SPELLING') ||
    (row?.status === 'FORMER_STANDARD' && row?.runtimePolicy === 'WARN');
  return (
    !!policy &&
    row?.verificationState === 'VERIFIED' &&
    row?.confidence === 'B' &&
    typeof row.id === 'string' &&
    row.id.length <= 200 &&
    typeof row.surface === 'string' &&
    !!row.surface &&
    row.surface.length <= 100 &&
    row.surface === row.surface.normalize('NFC') &&
    VALID_REGIONS.has(row.region) &&
    Array.isArray(row.regions) &&
    row.regions.length === 1 &&
    row.regions[0] === row.region &&
    Array.isArray(row.targets) &&
    row.targets.length === 1 &&
    typeof row.targets[0] === 'string' &&
    !!row.targets[0] &&
    row.targets[0].length <= 100 &&
    row.targets[0] === row.targets[0].normalize('NFC') &&
    row.targets[0] !== row.surface &&
    Array.isArray(row.sourceIds) &&
    row.sourceIds.length > 0 &&
    row.sourceIds.every((value) => typeof value === 'string') &&
    row.surfaceScope?.exactSurface === row.surface
  );
}

function authorOverride(word, lexicon, language) {
  const resolved = resolveLexiconEntry(word, lexicon, language);
  return !!resolved && isAuthorSource(resolved.source);
}

function authorPhraseRanges(text, lexicon, language) {
  if (!lexicon?.phraseStarts?.size) return [];
  return matchKnownLexiconRanges(text, lexicon, language).filter(
    (range) => range.tokenCount > 1 && isAuthorSource(range.source)
  );
}

function authorPhraseContains(ranges, startOffset, endOffset) {
  return ranges.some((range) => range.startOffset <= startOffset && range.endOffset >= endOffset);
}

function sourceEvidence(row, sourcesByFactId) {
  const sources = [];
  const seen = new Set();
  for (const sourceId of row.sourceIds) {
    const source = sourcesByFactId.get(sourceId);
    if (!source || seen.has(sourceId)) continue;
    seen.add(sourceId);
    sources.push({
      sourceFactId: source.sourceFactId,
      sourceFactSha256: source.sourceFactSha256,
      sourceLookupId: source.sourceLookupId,
      provider: source.provider,
      url: source.url,
      retrieved: source.retrieved,
      attribution: source.attribution,
      referenceOnly: source.referenceOnly === true,
    });
  }
  return sources;
}

function policyIssue(row, token, text, language, sourcesByFactId, artifactVersion, sceneId, revision, projectId) {
  const historical = row.runtimePolicy === 'WARN';
  const region = row.region;
  const message =
    language === 'en-US'
      ? historical
        ? `“${token.word}” is recorded as a historical spelling for ${region}; review it in context.`
        : `“${token.word}” is marked as nonstandard for ${region}.`
      : historical
        ? `„${token.word}“ ist als historische Schreibweise für ${region} verzeichnet; prüfe den Kontext.`
        : `„${token.word}“ ist für ${region} als nicht standardgemäß verzeichnet.`;
  const issue = createUnifiedIssue(
    {
      ruleId: historical ? HISTORICAL_SPELLING_RULE_ID : FORBIDDEN_SPELLING_RULE_ID,
      provider: 'draftbound-policy',
      category: historical ? 'ORTHOGRAPHY' : 'SPELLING',
      severity: historical ? 'warning' : 'error',
      message,
      shortMessage: historical
        ? language === 'en-US'
          ? 'Historical spelling'
          : 'Historische Schreibweise'
        : language === 'en-US'
          ? 'Nonstandard spelling'
          : 'Nicht standardgemäße Schreibweise',
      startOffset: token.startOffset,
      endOffset: token.endOffset,
      replacements: row.targets,
      language,
      confidence: 0.99,
      source: `Reviewed exact-surface spelling policy (${region})`,
      autoFixSafety: AUTO_FIX_SAFETY.REVIEW_REQUIRED,
      documentationId: historical ? HISTORICAL_SPELLING_RULE_ID : FORBIDDEN_SPELLING_RULE_ID,
    },
    { text, language, sceneId, revision, projectId }
  );
  return {
    ...issue,
    policyValidated: true,
    policyDisposition: historical ? 'historical-warning' : 'forbidden-spelling',
    spellingPolicy: {
      id: row.id,
      status: row.status,
      runtimePolicy: row.runtimePolicy,
      region,
      surface: row.surface,
      targets: [...row.targets],
      artifactVersion,
      sourceIds: [...row.sourceIds],
      lookupIds: [...row.lookupIds],
      sourceFactHashes: { ...row.sourceFactHashes },
      sources: sourceEvidence(row, sourcesByFactId),
      matchedProviders: [],
    },
  };
}

/** Create a pure, Utility-injected runner from the validated artifact bundle. */
export function createSpellingPolicyRunner(bundle = {}) {
  const status = typeof bundle.status === 'string' ? bundle.status : 'unavailable';
  const artifactVersion = typeof bundle.artifactVersion === 'string' ? bundle.artifactVersion : 'unknown';
  const revision = typeof bundle.revision === 'string' ? bundle.revision : `${status}:${artifactVersion}`;
  const sourcesByFactId = new Map(
    (Array.isArray(bundle.sources) ? bundle.sources : [])
      .filter((source) => typeof source?.sourceFactId === 'string')
      .map((source) => [source.sourceFactId, structuredClone(source)])
  );
  const byKey = new Map();
  for (const row of Array.isArray(bundle.policies) ? bundle.policies : []) {
    if (!isPolicyRow(row)) continue;
    const key = `${row.region}\u0000${row.surface}`;
    if (!byKey.has(key)) byKey.set(key, structuredClone(row));
  }

  function find(word, language, lexicon, contextText, startOffset) {
    const normalizedLanguage = normalizeLanguage(language);
    if (status !== 'ok' || !word || typeof word !== 'string' || word.length > 100) return [];
    const surface = stripWordFormatCharacters(word).normalize('NFC');
    if (authorOverride(surface, lexicon, normalizedLanguage)) return [];
    if (typeof contextText === 'string' && Number.isSafeInteger(startOffset) && startOffset >= 0) {
      const token = tokenizeWords(contextText).find(item => item.startOffset === startOffset && item.word.normalize('NFC') === surface);
      if (token && authorPhraseContains(authorPhraseRanges(contextText, lexicon, normalizedLanguage), token.startOffset, token.endOffset))
        return [];
    }
    const row = byKey.get(`${normalizedLanguage.slice(3)}\u0000${surface}`);
    return row ? [row] : [];
  }

  // W6.3: settings.historicalSpelling ('off' | '1996' | '1901'). With a mode on, a policy row whose surface is an accepted old
  // form (e.g. daß, vergiß) is not reported. German only.
  function run(
    text,
    {
      language = 'de-AT',
      lexicon,
      sceneId = null,
      revision: documentRevision = null,
      projectId = null,
      historical = 'off',
    } = {}
  ) {
    if (status !== 'ok') return [];
    const normalizedLanguage = normalizeLanguage(language);
    const region = normalizedLanguage.slice(3);
    const historicalMode = normalizedLanguage.startsWith('de') ? normalizeHistoricalSpelling(historical) : 'off';
    const normalizedText = String(text ?? '');
    const phrases = authorPhraseRanges(normalizedText, lexicon, normalizedLanguage);
    const result = [];
    for (const token of tokenizeWords(normalizedText)) {
      const surface = token.word.normalize('NFC');
      const row = byKey.get(`${region}\u0000${surface}`);
      if (
        !row ||
        authorOverride(token.word, lexicon, normalizedLanguage) ||
        authorPhraseContains(phrases, token.startOffset, token.endOffset)
      )
        continue;
      if (historicalMode !== 'off' && historicalAccepts(surface, historicalMode)) continue;
      result.push(
        policyIssue(
          row,
          token,
          normalizedText,
          normalizedLanguage,
          sourcesByFactId,
          artifactVersion,
          sceneId,
          documentRevision,
          projectId
        )
      );
      if (result.length >= 2000) break;
    }
    return result;
  }

  Object.defineProperties(run, {
    status: { value: status, enumerable: true },
    revision: { value: revision, enumerable: true },
    artifactVersion: { value: artifactVersion, enumerable: true },
    policyCount: { value: byKey.size, enumerable: true },
    suggest: {
      enumerable: true,
      value(word, { language = 'de-AT', lexicon, contextText, startOffset } = {}) {
        return find(word, language, lexicon, contextText, startOffset).flatMap((row) => [...row.targets]);
      },
    },
  });
  return run;
}
