import {
  ENGINE_VERSION,
  AUTO_FIX_SAFETY,
  REPLACEMENT_STATE_PENDING,
  SUGGESTION_MODE_ON_DEMAND,
  createUnifiedIssue,
  hasPendingReplacements,
  normalizeSuggestionMode,
  stableHash,
  stableStringify,
} from './model.mjs';
import { buildLexicon, normalizeLanguage, REVIEWED_LEXICON_REVISION } from './lexicons.mjs';
import { PROFILES, runDraftboundRules, getAllRuleMetadata, normalizeCheckScope } from './rules.mjs';
const RULE_SET_REVISION = stableHash(getAllRuleMetadata());
import { completePendingDuplicates, runHunspellProvider } from './providers.mjs';
import { normalizeHistoricalSpelling } from './historical-spelling.mjs';
import { createIgnoreState, filterIgnoredIssues } from './ignore.mjs';
import { STYLE_SCENE_MAX_UNITS } from './style-session.mjs';
import { FINDING_CONTRACT_VERSION, istQuellidentitaet, sourceIdentityFields } from './context/contract.mjs';
import {
  ORTHOS_GRAMMAR_PROVIDER,
  findingKindOf,
  gleichwertigesPaar,
  paarUeberArten,
} from './orthos-grammar/gleichwertig.mjs';
import { ORTHOS_MODUS_AUS, orthosDisabledRules } from './orthos-grammar/provider.mjs';
import {
  applyResponsibility,
  coreCoverage,
  coreLedRules,
  oneCardPerCorrection,
  resolveFollowUpFindings,
  runningCoreRules,
  withoutLedWhereChecked,
} from './orthos-grammar/responsibility.mjs';
import { directSpeechSpans } from './dialect-dialogue.mjs';
import { evidenceCode, normalizeOldSpellingEvidence } from './old-spelling-evidence.mjs';
import { decideSpellingContext, isDecisionFor } from './spelling-context.mjs';
// PG2-12 (Runde 3): Kennungen aller Bestandsregeln. Mit der Regeltabelle des Kerns geschnitten ergibt sich die Liste der abgelösten Regeln.
const BESTAND_REGEL_IDS = new Set(getAllRuleMetadata().map((rule) => rule.id));

export const MAX_CHECK_TEXT_LENGTH = 500_000;
export const MAX_ISSUES_PER_CHECK = 2000;
export const MAX_CACHEABLE_TEXT_LENGTH = 100_000;
/** Unchecked spans of a partial grammar check that the provider status lists; the count is always the full number. */
const MAX_REPORTED_MISSING_SPANS = 64;
const PROFILE_ALIASES = Object.freeze({
  BELLETRISTIK: PROFILES.FICTION,
  STRENG: PROFILES.STRICT,
  BENUTZERDEFINIERT: PROFILES.CUSTOM,
});

function checkAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error('Language check cancelled.');
  error.name = 'AbortError';
  throw error;
}

function normalizedProfile(profile) {
  const candidate = String(profile ?? PROFILES.FICTION).toUpperCase();
  const mapped = PROFILE_ALIASES[candidate] ?? candidate;
  if (!Object.values(PROFILES).includes(mapped))
    throw new TypeError(`Unsupported checking profile: ${String(profile)}`);
  return mapped;
}

/** Zähler je Anbieter und findingKind (PG-2: Anbieter getrennt zählen, W6-F4). */
function findingCountsOf(list) {
  const counts = {};
  for (const issue of list) {
    const provider = String(issue.provider ?? 'unknown');
    const kind = findingKindOf(issue);
    counts[provider] ??= {};
    counts[provider][kind] = (counts[provider][kind] ?? 0) + 1;
  }
  return counts;
}

function providerPriority(issue) {
  if (issue.provider === 'hunspell') return 3;
  if (issue.provider === 'draftbound') return 2;
  if (issue.provider === ORTHOS_GRAMMAR_PROVIDER) return 2;
  return 0;
}

/**
 * Casing rules whose finding and a dictionary miss at the same word describe one correction (the lower-case form is no word, the capitalised form is
 * the noun). One row per rule; the condition is the same for all and stands at the place of use (deduplicateIssues).
 */
const CASING_RULES_OVER_SPELLING = new Set(['DB-DE-ORTHO-0024', 'DB-DE-ORTHO-0019', 'DB-DE-ORTHO-0016']);

function preferIssue(left, right) {
  if (left.confidence !== right.confidence) return left.confidence > right.confidence ? left : right;
  return providerPriority(left) >= providerPriority(right) ? left : right;
}

function mergeReplacements(primary, secondary) {
  const seen = new Set();
  const replacements = [];
  for (const candidate of [...primary.replacements, ...secondary.replacements]) {
    if (seen.has(candidate.value)) continue;
    seen.add(candidate.value);
    replacements.push(candidate);
    if (replacements.length >= 10) break;
  }
  return replacements;
}

function mergeAlternatives(primary, secondary) {
  const values = [
    ...(Array.isArray(primary.alternatives) ? primary.alternatives : []),
    ...(Array.isArray(secondary.alternatives) ? secondary.alternatives : []),
  ];
  const alternatives = [
    ...new Set(values.filter((value) => typeof value === 'string' && value.length > 0 && value.length <= 100)),
  ].slice(0, 4);
  return alternatives.length ? { alternatives } : {};
}

function isValidatedHistoricalPolicy(issue) {
  return (
    issue?.policyValidated === true &&
    issue.provider === 'draftbound-policy' &&
    issue.policyDisposition === 'historical-warning' &&
    issue.category === 'ORTHOGRAPHY' &&
    issue.severity === 'warning' &&
    issue.spellingPolicy?.status === 'FORMER_STANDARD' &&
    issue.spellingPolicy?.runtimePolicy === 'WARN' &&
    issue.spellingPolicy?.surface === String(issue.expected ?? '').normalize('NFC')
  );
}

function isProviderSpellingIssue(issue) {
  return issue?.category === 'SPELLING' && issue.severity === 'error' && issue.provider === 'hunspell';
}

function isHistoricalSpellingDuplicate(left, right) {
  if (!isValidatedHistoricalPolicy(left) && !isValidatedHistoricalPolicy(right)) return false;
  const policy = isValidatedHistoricalPolicy(left) ? left : right;
  const spelling = policy === left ? right : left;
  return (
    isProviderSpellingIssue(spelling) &&
    policy.startOffset === spelling.startOffset &&
    policy.endOffset === spelling.endOffset &&
    policy.expected === spelling.expected
  );
}

function mergePolicyEvidence(primary, secondary) {
  const evidence = primary.spellingPolicy ?? secondary.spellingPolicy;
  if (!evidence) return {};
  const matchedProviders = [
    ...new Set(
      [
        ...(primary.spellingPolicy?.matchedProviders ?? []),
        ...(secondary.spellingPolicy?.matchedProviders ?? []),
        ...(primary.spellingPolicy ? [] : [primary.provider]),
        ...(secondary.spellingPolicy ? [] : [secondary.provider]),
      ].filter((value) => typeof value === 'string' && value)
    ),
  ];
  const providerEvidence = [
    ...new Set(
      [
        ...(primary.spellingPolicy?.providerEvidence ?? []),
        ...(secondary.spellingPolicy?.providerEvidence ?? []),
        ...(primary.providerEvidence ?? []),
        ...(secondary.providerEvidence ?? []),
        ...(primary.spellingPolicy ? [] : [primary.source]),
        ...(secondary.spellingPolicy ? [] : [secondary.source]),
      ].filter((value) => typeof value === 'string' && value)
    ),
  ];
  return { spellingPolicy: { ...evidence, matchedProviders, providerEvidence } };
}

// Absolute offset where an issue's first replacement inserts exactly one comma into its excerpt, else null.
// Draftbound comma rules carry it explicitly (insertion.offset); provider findings are derived from the replacement.
export function commaInsertionOffset(issue) {
  if (issue?.insertion && Number.isInteger(issue.insertion.offset) && issue.insertion.text === ',')
    return issue.insertion.offset;
  const expected = String(issue?.expected ?? ''),
    value = issue?.replacements?.[0]?.value;
  if (typeof value !== 'string' || value.length !== expected.length + 1) return null;
  for (let index = 0; index <= expected.length; index++) {
    if (
      value[index] === ',' &&
      value.slice(0, index) === expected.slice(0, index) &&
      value.slice(index + 1) === expected.slice(index)
    )
      return issue.startOffset + index;
  }
  return null;
}

/** Zusammenführung eines Bestands- und eines Orthos-Befunds: der Orthos-Befund gewinnt, weil nur er die Schutzfelder trägt. */
function zusammengefuehrt(previous, issue) {
  const primary = previous.provider === ORTHOS_GRAMMAR_PROVIDER ? previous : issue;
  const secondary = primary === previous ? issue : previous;
  return {
    ...primary,
    providerEvidence: [
      ...new Set(
        [...(primary.providerEvidence ?? []), ...(secondary.providerEvidence ?? []), secondary.source].filter(
          (value) => typeof value === 'string' && value
        )
      ),
    ],
  };
}

/** Collapse identical same-category spans and duplicate spelling ranges from multiple providers. */
export function deduplicateIssues(issues) {
  const ordered = [...issues].sort(
    (a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset || a.ruleId.localeCompare(b.ruleId)
  );
  const output = [];
  // reach[index] is the largest end offset among output[0..index]. The search for a duplicate goes back as far as any earlier finding still reaches the
  // current one: a long finding stays comparable when shorter findings of other rules were sorted in behind it.
  const reach = [];
  const updateReach = (from) => {
    for (let index = from; index < output.length; index++)
      reach[index] = index === 0 ? output[index].endOffset : Math.max(reach[index - 1], output[index].endOffset);
  };
  const replaceAt = (index, merged) => {
    output[index] = merged;
    updateReach(index);
  };
  for (const issue of ordered) {
    let duplicateIndex = -1;
    for (let index = output.length - 1; index >= 0; index--) {
      if (reach[index] < issue.startOffset) break;
      const previous = output[index];
      // A finding that ends before the current one starts is not compared; an earlier one that reaches it still is.
      if (previous.startOffset < issue.startOffset && previous.endOffset < issue.startOffset) continue;
      // A dictionary miss and an established noun-casing rule describe one correction,
      // not two independent errors. Keep the contextual rule and its original guards.
      const spelling =
        previous.ruleId === 'DB-LEX-SPELL-0001' ? previous : issue.ruleId === 'DB-LEX-SPELL-0001' ? issue : null;
      const casing = CASING_RULES_OVER_SPELLING.has(previous.ruleId)
        ? previous
        : CASING_RULES_OVER_SPELLING.has(issue.ruleId)
          ? issue
          : null;
      const capital = casing?.replacements?.[0]?.value;
      if (
        spelling &&
        casing &&
        spelling.startOffset === casing.startOffset &&
        spelling.endOffset === casing.endOffset &&
        spelling.expected === casing.expected &&
        typeof capital === 'string' &&
        capital !== casing.expected &&
        capital.toLocaleLowerCase('de') === casing.expected?.toLocaleLowerCase('de') &&
        findingKindOf(casing) === 'error'
      ) {
        replaceAt(index, {
          ...casing,
          providerEvidence: [
            ...new Set(
              [...(casing.providerEvidence ?? []), ...(spelling.providerEvidence ?? []), spelling.source].filter(
                (value) => typeof value === 'string' && value
              )
            ),
          ],
        });
        duplicateIndex = -2;
        break;
      }
      // PG-2: Orthos-Befunde tragen findingKind. Nie über verschiedene Arten hinweg zusammenfassen (DATENVERTRAG §2.4).
      const orthosPaar =
        (previous.provider === ORTHOS_GRAMMAR_PROVIDER) !== (issue.provider === ORTHOS_GRAMMAR_PROVIDER);
      const explizit = orthosPaar || previous.provider === ORTHOS_GRAMMAR_PROVIDER;
      // PG2-01 (ABNAHME): Gelistete Paare mit ueberArten beschreiben dasselbe Fehlerbild. Der Orthos-Befund ersetzt den
      // Bestandsbefund am gleichen Ort auch bei anderer Befundart. Orthos-Befunde entstehen nur bei aktivem Anbieter.
      if (
        orthosPaar &&
        paarUeberArten(previous, issue) &&
        previous.startOffset < issue.endOffset &&
        issue.startOffset < previous.endOffset
      ) {
        replaceAt(index, zusammengefuehrt(previous, issue));
        duplicateIndex = -2;
        break;
      }
      if (explizit && findingKindOf(previous) !== findingKindOf(issue)) continue;
      if (orthosPaar) {
        // PRUEFLISTE PG2-03 (TL-Entscheidung offen): Bestand gegen Orthos ohne Komma und ohne Tabellenpaar bleibt zweifach (keine generische Zusammenfassung über Anbieter).
        // F12: two findings that make the same edit are one card all the same, on the visible findings (oneCardPerCorrection).
        // Bestand gegen Orthos: nur bei gleichem Einfügepunkt (Komma) oder bei gleichem Ort und gleichwertigem Regelpaar.
        // Der Orthos-Befund gewinnt, weil nur er die Schutzfelder trägt; Ersetzungen werden nicht vermischt.
        const insertion = issue.category === 'PUNCTUATION' ? commaInsertionOffset(issue) : null;
        const gleichesKomma =
          previous.category === issue.category && insertion !== null && insertion === commaInsertionOffset(previous);
        const gleicherOrt = previous.startOffset < issue.endOffset && issue.startOffset < previous.endOffset;
        if (gleichesKomma || (gleicherOrt && gleichwertigesPaar(previous, issue))) {
          replaceAt(index, zusammengefuehrt(previous, issue));
          duplicateIndex = -2;
          break;
        }
        continue;
      }
      if (isHistoricalSpellingDuplicate(previous, issue)) {
        duplicateIndex = index;
        break;
      }
      if (previous.category !== issue.category) continue;
      const exactRange = previous.startOffset === issue.startOffset && previous.endOffset === issue.endOffset;
      const overlappingSpelling =
        issue.category === 'SPELLING' &&
        previous.startOffset < issue.endOffset &&
        issue.startOffset < previous.endOffset;
      const sameRuleOverlap =
        previous.ruleId === issue.ruleId &&
        previous.startOffset < issue.endOffset &&
        issue.startOffset < previous.endOffset;
      if (exactRange || overlappingSpelling || sameRuleOverlap) {
        duplicateIndex = index;
        break;
      }
      // The same missing comma reported by two providers with different spans (e.g. "haben" vs "haben denn").
      const insertion = issue.category === 'PUNCTUATION' ? commaInsertionOffset(issue) : null;
      if (insertion !== null && insertion === commaInsertionOffset(previous)) {
        const primary = preferIssue(previous, issue),
          secondary = primary === previous ? issue : previous;
        // Replacements are NOT merged: they belong to different spans.
        replaceAt(index, {
          ...primary,
          providerEvidence: [
            ...new Set(
              [...(primary.providerEvidence ?? []), ...(secondary.providerEvidence ?? []), secondary.source].filter(
                (value) => typeof value === 'string' && value
              )
            ),
          ],
        });
        duplicateIndex = -2;
        break;
      }
    }
    if (duplicateIndex === -2) continue;
    if (duplicateIndex < 0) {
      output.push(issue);
      updateReach(output.length - 1);
      continue;
    }
    const previous = output[duplicateIndex];
    const historicalPolicy = isValidatedHistoricalPolicy(previous)
      ? previous
      : isValidatedHistoricalPolicy(issue)
        ? issue
        : null;
    const primary = historicalPolicy ?? preferIssue(previous, issue);
    const secondary = primary === previous ? issue : previous;
    replaceAt(duplicateIndex, {
      ...primary,
      replacements: mergeReplacements(primary, secondary),
      // Option A: a merged list is complete only when both lists were (an open list of either side keeps the finding open).
      ...(hasPendingReplacements(primary) || hasPendingReplacements(secondary)
        ? { replacementState: REPLACEMENT_STATE_PENDING }
        : {}),
      ...mergePolicyEvidence(primary, secondary),
      ...mergeAlternatives(primary, secondary),
    });
  }
  return output.sort(
    (a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset || a.ruleId.localeCompare(b.ruleId)
  );
}

function settingSignature(settings) {
  const { ignoredIssues, ignoreOnce, ignoreState, ...relevant } = settings;
  return relevant;
}

/**
 * Canonical text of everything the cached findings depend on (SCHNITTSTELLEN.md §5), in two parts that together are the complete key: the request and
 * the lexicon. The hash over both is only the index of the cache: a hit needs both parts equal. The lexicon part is kept apart because it can be large
 * (the whole entry list of a lexicon without signature) and is the same for every request of one lexicon; the cache entries share one copy of it.
 * Not part of the key: what is applied after the cache (the ignore state, see settingSignature) and what only binds a result to its source (revision,
 * textGeneration); the engine sets those on every hit (withCurrentMetadata).
 * @returns {{ requestText: string, lexiconText: string }}
 */
function canonicalCacheKey({
  text,
  language,
  profile,
  sceneId,
  projectId,
  settings,
  lexicon,
  configurationRevision,
  owner = null,
  providerRevisions,
  redeStart = null,
  lineStart = true,
  oldSpellingEvidence = null,
  suggestionMode = null,
}) {
  const lexiconText = stableStringify(
    lexicon.signature ?? lexicon.entries.map((entry) => [entry.phrase, entry.source, entry.language])
  );
  const requestText = stableStringify({
    text,
    language,
    profile,
    sceneId,
    projectId,
    settings: settingSignature(settings),
    configurationRevision,
    owner,
    providerRevisions,
    ...(redeStart ? { redeStart } : {}), // RK24-Nacharbeit R2L-b: dasselbe Fenster mit anderem Rede-Zustand am Anfang ist ein anderer Fall
    ...(lineStart ? {} : { lineStart: false }), // GENRE: derselbe Text mitten im Absatz (Fenster mit Versatz) ist ein anderer Fall
    ...(oldSpellingEvidence ? { oldSpellingEvidence: evidenceCode(oldSpellingEvidence) } : {}), // DETERMINISMUS: dieselben Absätze in einer Szene anderer Epoche sind ein anderer Fall
    ...(suggestionMode === SUGGESTION_MODE_ON_DEMAND ? { suggestionMode } : {}), // Option A: Ergebnis ohne Ersatzlisten ist ein anderer Fall als dasselbe mit Listen (eager lässt den Schlüssel unverändert)
  });
  return { requestText, lexiconText };
}

function ignoredRuleSettings(settings) {
  const state = settings.ignoreState ?? createIgnoreState();
  const disabled = [
    ...new Set([
      ...(state.disabledRuleIds ?? []),
      ...(settings.disabledRules ?? []),
      ...(settings.disabledRuleIds ?? []),
    ]),
  ];
  return { ...settings, disabledRules: disabled, ignoreState: { ...state, disabledRuleIds: disabled } };
}

/**
 * Cached findings for the current request. What binds a finding to its source is not part of the cache key and comes from the request: scene, revision,
 * project and, for findings that carry one (Orthos grammar), the source identity with its textGeneration. Every other identity field is part of the key
 * (owner), so the stamped identity differs from the cached one only where the acceptance (context/contract.mjs sameSource) expects the current value.
 */
function withCurrentMetadata(issues, { sceneId, revision, projectId, sourceIdentity }) {
  const currentSource = istQuellidentitaet(sourceIdentity) ? sourceIdentityFields(sourceIdentity) : null;
  return issues.map((issue) => {
    const copy = { ...issue, sceneId: sceneId ?? null, revision: revision ?? null, projectId: projectId ?? null };
    if (issue.sourceIdentity !== undefined && currentSource) copy.sourceIdentity = { ...currentSource };
    if (issue.spellingPolicy) copy.spellingPolicy = structuredClone(issue.spellingPolicy);
    return copy;
  });
}

/**
 * The unchecked spans of a partial grammar check for the provider status: the number of spans and their bounds in the checked text (UTF-16) with the
 * reason, never text. At most MAX_REPORTED_MISSING_SPANS spans are listed; `count` is the full number.
 * @param {unknown} missing spans of the provider result ({ start, end, reason })
 * @param {number} textLength length of the checked text
 * @returns {{ count: number, spans: { start: number, end: number, reason: string }[] } | null}
 */
function missingSpanReport(missing, textLength) {
  const spans = (Array.isArray(missing) ? missing : [])
    .filter(
      (span) =>
        Number.isSafeInteger(span?.start) &&
        Number.isSafeInteger(span?.end) &&
        span.start >= 0 &&
        span.start <= span.end &&
        span.end <= textLength
    )
    .map((span) => ({ start: span.start, end: span.end, reason: String(span.reason ?? 'partial').slice(0, 80) }));
  return spans.length ? { count: spans.length, spans: spans.slice(0, MAX_REPORTED_MISSING_SPANS) } : null;
}

function providerRevisionSignature(providers, overrides = {}, spellingPolicyRunner) {
  return {
    engine: ENGINE_VERSION,
    rules: RULE_SET_REVISION,
    hunspell: overrides.hunspell ?? providers.hunspellRevision ?? 'unspecified',
    fantasy: overrides.fantasy ?? 'draftbound-fantasy-de-en-1',
    reviewedLexicon: overrides.reviewedLexicon ?? REVIEWED_LEXICON_REVISION,
    spellingPolicy:
      overrides.spellingPolicy ??
      providers.spellingPolicyRevision ??
      spellingPolicyRunner?.revision ??
      spellingPolicyRunner?.status ??
      'unspecified',
    spellingPolicyStatus: spellingPolicyRunner?.status ?? 'unknown',
  };
}

/**
 * Create a browser-safe engine. Provider contracts:
 * `hunspell(words, {language, signal, draftboundLanguage, sceneId, revision})`
 * and `orthosGrammar(input)` (the Orthos grammar core; grammar comes from no other provider).
 * Lexicons are supplied per check so a persistent engine cannot leak project words.
 * `cacheKeyHash(text)` replaces the hash that indexes the result cache (tests force collisions with it); a hit always needs the equal canonical key.
 */
export function createLanguageEngine({
  providers = {},
  settings: defaultSettings = {},
  maxCacheEntries = 32,
  revisions = {},
  lexiconFactory,
  agreementRunner,
  spellingPolicyRunner,
  syntaxChecker,
  thesaurusFactory,
  cacheKeyHash,
} = {}) {
  if (!providers || typeof providers !== 'object') throw new TypeError('providers must be an object');
  if (cacheKeyHash !== undefined && typeof cacheKeyHash !== 'function')
    throw new TypeError('cacheKeyHash must be a function');
  const hashCacheKey = cacheKeyHash ?? stableHash;
  const cache = new Map();
  const providerIdentities = new WeakMap();
  let nextProviderIdentity = 1;
  let configurationRevision = 0;
  let thesaurusPromise;
  // W7 Paket 6a (G38): Stilhinweise standardmäßig aus; die Schalter bleiben in den Einstellungen wählbar.
  let configuredSettings = {
    profile: PROFILES.FICTION,
    styleChecks: false,
    fictionChecks: false,
    ...defaultSettings,
  };
  const cacheLimit = Math.max(0, Math.min(128, Number.isInteger(maxCacheEntries) ? maxCacheEntries : 32));

  function updateConfiguration(next = {}) {
    const patch = next?.settings && typeof next.settings === 'object' ? next.settings : next;
    configuredSettings = { ...configuredSettings, ...(patch && typeof patch === 'object' ? patch : {}) };
    configurationRevision++;
    cache.clear();
    return { configurationRevision, cacheEntries: cache.size };
  }

  /** The lexicon part of a key as the string a cache entry already holds, when one holds an equal one: all entries of one lexicon share one copy. */
  function sharedLexiconText(lexiconText) {
    for (const entry of cache.values()) if (entry.lexiconText === lexiconText) return entry.lexiconText;
    return lexiconText;
  }

  function providerIdentity(provider) {
    if (typeof provider !== 'function') return null;
    if (!providerIdentities.has(provider)) providerIdentities.set(provider, nextProviderIdentity++);
    return providerIdentities.get(provider);
  }

  async function loadThesaurus() {
    if (typeof thesaurusFactory !== 'function') return { status: 'unavailable', revision: 'unavailable' };
    if (!thesaurusPromise) {
      thesaurusPromise = Promise.resolve()
        .then(() => thesaurusFactory())
        .then((result) => {
          const status = ['ok', 'missing', 'corrupt', 'incompatible', 'unavailable'].includes(result?.status)
            ? result.status
            : 'unavailable';
          const thesaurus =
            status === 'ok' && typeof result?.thesaurus?.synonymsFor === 'function' ? result.thesaurus : undefined;
          return {
            status: thesaurus ? 'ok' : status === 'ok' ? 'unavailable' : status,
            revision: typeof result?.revision === 'string' ? result.revision.slice(0, 200) : status,
            ...(thesaurus ? { thesaurus } : {}),
          };
        })
        .catch(() => ({ status: 'unavailable', revision: 'unavailable' }));
    }
    return thesaurusPromise;
  }

  async function check(input = {}) {
    if (!input || typeof input !== 'object') throw new TypeError('check requires an object input');
    if (typeof input.text !== 'string') throw new TypeError('check requires text');
    // W6-Nacharbeit-3: the style scope evaluates one whole scene, reassembled from style pieces in the language utility
    // (style-session.mjs); every other scope keeps the 500,000 unit limit.
    const textLimit = input.checkScope === 'style' ? STYLE_SCENE_MAX_UNITS : MAX_CHECK_TEXT_LENGTH;
    if (input.text.length > textLimit) throw new RangeError(`Text exceeds the ${textLimit} UTF-16 unit check limit.`);
    checkAborted(input.signal);
    const text = input.text;
    const language = normalizeLanguage(input.language ?? 'de-AT');
    const incomingSettings = {
      ...configuredSettings,
      ...(input.languageSettings && typeof input.languageSettings === 'object' ? input.languageSettings : {}),
      ...(input.settings && typeof input.settings === 'object' ? input.settings : {}),
    };
    // W6-Nacharbeit-2 (Teil 2): checkScope is a per-call field of the request, never a project setting. It is read from the
    // top level only; renderer- or project-supplied settings.checkScope is dropped. Each call builds its own settings object.
    const checkScope = normalizeCheckScope(input.checkScope);
    delete incomingSettings.checkScope;
    const profile = normalizedProfile(input.profile ?? incomingSettings.profile);
    const settings = ignoredRuleSettings({ ...incomingSettings, profile, ...(checkScope ? { checkScope } : {}) });
    const sceneId = typeof input.sceneId === 'string' ? input.sceneId.slice(0, 200) : null;
    const projectId = typeof input.projectId === 'string' ? input.projectId.slice(0, 200) : null;
    const revision = input.revision ?? input.documentRevision ?? null;
    // Renderer-supplied dictionary objects are intentionally ignored. Only this host-injected
    // loader can provide the optional thesaurus, and only opted-in German author-style checks load it.
    const thesaurusState =
      settings.authorStyle === true && language.startsWith('de-') ? await loadThesaurus() : undefined;
    const lexiconInput = input.lexicons ?? input.lexicon ?? {};
    const fantasyEnabled = lexiconInput.fantasyEnabled ?? settings.fantasyLexicon ?? true;
    const lexicon = (lexiconFactory ?? buildLexicon)(lexiconInput, {
      language,
      fantasyEnabled: fantasyEnabled !== false,
    });
    // PG-2: Orthos-Grammatik. Der Cache-Schlüssel trägt den vollständigen Konfigurationseigentümer und die Kernrevision mit
    // Regeltabellen-Hash (CONTEXT-DATENVERTRAG §10, SCHNITTSTELLEN.md §1).
    const orthosProvider = input.providers?.orthosGrammar ?? providers.orthosGrammar;
    // PG2-12 (Runde 3): Ist orthosGrammar aktiv und bereit, laufen die Bestandsregeln mit einer Kennung der Kernregeltabelle
    // nicht mehr im JS-Pfad. Die Liste kommt zur Laufzeit aus der Regeltabelle des Kerns; ohne Bereitschaft bleibt alles wie bisher.
    const orthosAktiv =
      typeof orthosProvider === 'function' &&
      orthosProvider.ready === true &&
      checkScope !== 'style' &&
      !language.startsWith('en') &&
      settings.orthosGrammar === true;
    const bestandAbgeloest = orthosAktiv
      ? (orthosProvider.ruleIds ?? []).filter((id) => BESTAND_REGEL_IDS.has(id)).sort()
      : [];
    // The core rules that really run in this check (rule table of the ready core minus what is disabled for it and minus the rules of a category
    // that is switched off), and through them the JS rules and rule parts the core leads (orthos-grammar/responsibility.mjs, rule 4). Both follow
    // from the settings and the rule table alone. Where the core leads them in this text follows from its result (coreChecked below).
    const coreRunning = orthosAktiv
      ? runningCoreRules(orthosProvider.ruleIds, orthosDisabledRules(settings), settings.disabledCategories)
      : [];
    const coreLed = coreLedRules(coreRunning);
    // Every identity field the acceptance compares except textGeneration, and whether the identity is complete: the grammar provider checks only with a
    // complete identity (fail-closed), so a request without one must not take the cached result of a request with one.
    const owner = {
      contract: FINDING_CONTRACT_VERSION,
      sourceProjectId: input.sourceIdentity?.projectId ?? null,
      sourceComplete: istQuellidentitaet(input.sourceIdentity),
      sessionEpoch: input.sourceIdentity?.sessionEpoch ?? null,
      projectIncarnation: input.sourceIdentity?.projectIncarnation ?? null,
      documentId: input.sourceIdentity?.documentId ?? null,
      configurationId: input.configurationId ?? null,
      configurationRevision: input.configurationRevision ?? null,
      utilityIncarnation: input.utilityIncarnation ?? null,
    };
    const providerRevisions = {
      ...providerRevisionSignature(
        providers,
        { ...revisions, ...(input.providerRevisions ?? {}) },
        spellingPolicyRunner
      ),
      orthosGrammar:
        typeof orthosProvider === 'function'
          ? {
              revision: orthosProvider.revision ?? 'unspecified',
              ruleTable: orthosProvider.ruleTableHash ?? null,
              aktiv: orthosAktiv,
              bestandAbgeloest,
              // The derived switch-off list itself: a cached result of another list is no hit, whatever the list was derived from.
              coreLed,
            }
          : null,
      // Morphology-backed clause rules: their data/code revision invalidates cached findings.
      syntax: syntaxChecker?.revision ?? 'unavailable',
      // W6-N1: revision of the project-wide name findings (host passes input.consistencyRevision; see name-consistency.mjs).
      names: input.consistencyRevision ?? 'none',
      thesaurus: thesaurusState?.revision ?? 'disabled',
      callOverrides: {
        hunspell: providerIdentity(input.providers?.hunspell),
        suggest: providerIdentity(input.providers?.suggest),
        dialectCheck: providerIdentity(input.providers?.dialectCheck),
        spellingPolicy: providerIdentity(input.providers?.spellingPolicy),
      },
    };
    const redeStart =
      input.redeStart && typeof input.redeStart === 'object'
        ? { ch: input.redeStart.ch, start: input.redeStart.start }
        : null;
    // GENRE: lineStart is an explicit context value of the caller (like redeStart): false when the text begins in the middle of a line of the source
    // (an F7 window that does not start at a line start). Without the value the text is a paragraph or a whole scene and starts at a line start.
    const lineStart = input.lineStart !== false;
    // DETERMINISMUS: Epochenevidenz der Szene (old-spelling-evidence.mjs), vom Aufrufer einmal je Szene bestimmt und mit jeder Prüfung mitgegeben (wie redeStart). Fehlt der
    // Wert (oder ist er ungültig), gilt die Evidenz des geprüften Textes.
    const oldSpellingEvidence = normalizeOldSpellingEvidence(input.oldSpellingEvidence);
    // Option A (G81 contract v2): the replacement lists of spelling findings are left out only for the live inline check. The host derives the mode from the
    // scope and the legacy flag (desktop/language-utility.mjs); anything but the exact value in the inline scope is the eager mode, the contract of before.
    const suggestionMode = checkScope === 'inline' ? normalizeSuggestionMode(input.suggestionMode) : null;
    const cacheKeyParts = canonicalCacheKey({
      text,
      language,
      profile,
      sceneId,
      projectId,
      settings,
      lexicon,
      configurationRevision,
      owner,
      providerRevisions,
      redeStart,
      lineStart,
      oldSpellingEvidence,
      suggestionMode,
    });
    const cacheKey = `le${ENGINE_VERSION}:${hashCacheKey(`${cacheKeyParts.requestText}\n${cacheKeyParts.lexiconText}`)}`;

    // The hash is the index, the canonical text decides: an entry of another request under the same hash is no hit (SCHNITTSTELLEN.md §5).
    const indexed = cache.get(cacheKey);
    const cached =
      indexed?.requestText === cacheKeyParts.requestText && indexed.lexiconText === cacheKeyParts.lexiconText
        ? indexed
        : undefined;
    let providerStatus;
    let issues;
    if (cached) {
      cache.delete(cacheKey);
      cache.set(cacheKey, cached);
      issues = withCurrentMetadata(cached.issues, {
        sceneId,
        revision,
        projectId,
        sourceIdentity: input.sourceIdentity,
      });
      providerStatus = { ...structuredClone(cached.providerStatus), cache: 'hit' };
    } else {
      // RK24o: THE context decision of this text (chat messages, abbreviation words, genre places), made once here, or by the caller who shares it with
      // its own checks (input.contextDecision, for the same text only). The local typography rules, the spelling provider and the grammar core all follow it.
      const dialectFactory = input.providers?.dialectCheck ?? providers.dialectCheck;
      const dialectCheck = typeof dialectFactory === 'function' ? dialectFactory(language) : null;
      const contextDecision =
        checkScope === 'style'
          ? null
          : isDecisionFor(input.contextDecision, text, {
                language,
                lexicon,
                dialect: settings.dialectInDialogue === true,
                redeStart,
                lineStart,
                dialectCheck,
              })
            ? input.contextDecision
            : decideSpellingContext(text, {
                language,
                lexicon,
                dialect: settings.dialectInDialogue === true,
                redeStart,
                lineStart,
                dialectCheck,
              });
      // grammarMorphology: 'ok' only when the morphology-backed comma/agreement rules actually ran for German text.
      // The style scope (F7 scene pass) runs no spelling or grammar providers and reports only the local rules.
      const providerStatusBase =
        checkScope === 'style'
          ? { draftbound: 'ok' }
          : {
              draftbound: 'ok',
              hunspell: 'disabled',
              spellingPolicy: 'unavailable',
              grammarMorphology: !language.startsWith('de') ? 'not-applicable' : syntaxChecker ? 'ok' : 'unavailable',
            };
      if (thesaurusState) providerStatusBase.thesaurus = thesaurusState.status;
      let providerFailed = false;
      // What the Orthos core checked of this text (responsibility.mjs, coreCoverage): nothing until the grammar provider delivered a result.
      let coreChecked = coreCoverage(null, text.length);
      const tasks = [];
      if (
        checkScope !== 'style' &&
        settings.spelling !== false &&
        settings.spellCheck !== false &&
        typeof (input.providers?.hunspell ?? providers.hunspell) === 'function'
      ) {
        providerStatusBase.hunspell = 'pending';
        tasks.push(
          (async () => {
            try {
              const result = await runHunspellProvider(text, {
                language,
                lexicon,
                hunspell: input.providers?.hunspell ?? providers.hunspell,
                suggest: input.providers?.suggest ?? providers.suggest,
                dialectCheck,
                contextDecision,
                sceneId,
                revision,
                projectId,
                signal: input.signal,
                maxIssues: MAX_ISSUES_PER_CHECK,
                historical: settings.historicalSpelling,
                dialect: settings.dialectInDialogue, // W6.3
                redeStart, // RK24-Nacharbeit R2L-b: Rede-Zustand am Anfang des Fensters (F7-Fenster); ohne Angabe beginnt der Text außerhalb der Rede
                lineStart,
                oldSpellingEvidence, // speller-genre (GEN-ALT): the scene value of the caller, the same for the live path and F7
                compoundHints: settings.compoundHints === true, // Paket 8b (K34): Option, Standard aus
                ...(suggestionMode === SUGGESTION_MODE_ON_DEMAND ? { suggestionMode } : {}),
              });
              providerStatusBase.hunspell = result.status;
              if (result.suggestionMode === SUGGESTION_MODE_ON_DEMAND)
                providerStatusBase.hunspellSuggestions = SUGGESTION_MODE_ON_DEMAND; // Option A: the findings say which lists are pending
              // GENRE/SP-FA: a supplementary run that failed (unavailable, thrown) released nothing. That is a partial check: the status says so (the only
              // value the clients know for 'some words unverified') and the result is not cached, so the next run checks again.
              if (result.supplementaryCheckFailures > 0) {
                providerStatusBase.hunspell = 'unavailable';
                providerFailed = true;
              }
              if (result.skippedLongWords > 0) providerStatusBase.skippedLongWords = result.skippedLongWords; // W6-Stressfix F3: diagnostic only
              if (result.suggestionBudgetHits > 0)
                providerStatusBase.hunspellVorschlaegeEingeschraenkt = result.suggestionBudgetHits; // P20 (P3): Arbeitsbudget der Vorschläge aufgebraucht (gezählte Arbeit, keine Uhr)
              return result.issues;
            } catch (error) {
              if (error?.name === 'AbortError') throw error;
              providerStatusBase.hunspell = 'unavailable';
              providerStatusBase.hunspellErrorCode = 'PROVIDER_FAILED';
              providerFailed = true;
              return [];
            }
          })()
        );
      } else if (checkScope === 'style') {
        /* no providers in the style scope */
      } else if (settings.spelling === false || settings.spellCheck === false) providerStatusBase.hunspell = 'disabled';
      else providerStatusBase.hunspell = 'unavailable';

      const policyRunner = input.providers?.spellingPolicy ?? spellingPolicyRunner;
      if (checkScope === 'style') {
        /* no providers in the style scope */
      } else if (settings.spelling === false || settings.spellCheck === false) {
        providerStatusBase.spellingPolicy = 'disabled';
      } else if (typeof policyRunner === 'function') {
        const policyStatus = typeof policyRunner.status === 'string' ? policyRunner.status : 'ok';
        providerStatusBase.spellingPolicy = policyStatus;
        if (policyStatus === 'ok') {
          providerStatusBase.spellingPolicy = 'pending';
          tasks.push(
            (async () => {
              try {
                const result = await policyRunner(text, {
                  language,
                  lexicon,
                  sceneId,
                  revision,
                  projectId,
                  signal: input.signal,
                  historical: settings.historicalSpelling,
                });
                checkAborted(input.signal);
                providerStatusBase.spellingPolicy = 'ok';
                return Array.isArray(result) ? result : [];
              } catch (error) {
                if (error?.name === 'AbortError') throw error;
                providerStatusBase.spellingPolicy = 'unavailable';
                providerStatusBase.spellingPolicyErrorCode = 'PROVIDER_FAILED';
                providerFailed = true;
                return [];
              }
            })()
          );
        }
      }

      // PG-2 Orthos-Grammatik (SCHNITTSTELLEN.md §1). Schalter settings.orthosGrammar (an der Lesegrenze der Projekteinstellungen immer true, M5);
      // advancedGrammar ist veraltet und wird nicht ausgewertet. Ohne übergebenen Anbieter entsteht kein Statusschlüssel.
      if (checkScope !== 'style' && typeof orthosProvider === 'function') {
        if (language.startsWith('en')) providerStatusBase.orthosGrammar = 'not-applicable';
        else if (settings.orthosGrammar !== true) providerStatusBase.orthosGrammar = 'disabled';
        else {
          providerStatusBase.orthosGrammar = 'pending';
          if (bestandAbgeloest.length) providerStatusBase.orthosGrammarBestandAbgeloest = bestandAbgeloest.length;
          // CODE-STANDARD D, RK24o: the chat spans and the abbreviation words are decided in the JavaScript context decision (spelling-context.mjs), the
          // same one the speller and the local rules follow; the Orthos core only receives them.
          // F8b: the speech spans of the one speech run go the same way; the core sets its speech flag from them.
          const { chatSpans, abbreviationSpans, speechSpans } = contextDecision;
          tasks.push(
            (async () => {
              try {
                const result = await orthosProvider({
                  text,
                  language,
                  sourceIdentity: input.sourceIdentity ?? null,
                  configurationId: input.configurationId ?? null,
                  configurationRevision: input.configurationRevision ?? null,
                  utilityIncarnation: input.utilityIncarnation ?? null,
                  settings,
                  profile,
                  // The checked text is the whole coordinate system of this call: every finding of every provider is relative to it. A window
                  // offset of the caller (input.windowBase) is not taken over; callers add their own offset to the result.
                  windowBase: 0,
                  sceneId,
                  revision,
                  projectId,
                  signal: input.signal,
                  ...(oldSpellingEvidence ? { oldSpellingEvidence } : {}),
                  chatSpans,
                  abbreviationSpans,
                  speechSpans,
                });
                checkAborted(input.signal);
                providerStatusBase.orthosGrammar = ['ok', 'unavailable', 'not-applicable'].includes(result?.status)
                  ? result.status
                  : 'unavailable';
                if (result?.reason) providerStatusBase.orthosGrammarReason = String(result.reason).slice(0, 80);
                if (result?.partial) {
                  providerStatusBase.orthosGrammarPartial = true;
                  const missing = missingSpanReport(result.missing, text.length);
                  if (missing) providerStatusBase.orthosGrammarMissing = missing;
                }
                if (result?.erklaerungFehlt > 0) providerStatusBase.orthosGrammarUnerklaert = result.erklaerungFehlt;
                if (providerStatusBase.orthosGrammar === 'unavailable') providerFailed = true;
                coreChecked = coreCoverage(result, text.length);
                return Array.isArray(result?.issues) ? result.issues : [];
              } catch (error) {
                if (error?.name === 'AbortError') throw error;
                providerStatusBase.orthosGrammar = 'unavailable';
                providerStatusBase.orthosGrammarReason = 'PROVIDER_FAILED';
                providerFailed = true;
                return [];
              }
            })()
          );
        }
      }

      const providerResults = await Promise.all(tasks);
      checkAborted(input.signal);
      // The local rules run after the providers, because the JS rules and rule parts the core leads give way only where the core checked:
      //  - the core checked the whole text: they do not run (switched off before the run; a led part is asked by its name, settings.coreLedParts);
      //  - the core delivered nothing (no complete identity, a stale state, a core error): they run and report as without the core;
      //  - a partial check: they run, and their findings stay only inside the spans the core left unchecked.
      // The result follows from the text, the settings and the result of the core; the cached result is the one of this path.
      const ledEverywhere = coreChecked.checked && coreChecked.unchecked.length === 0;
      // PG2-12: abgelöste Bestandsregeln laufen vor der Auswertung nicht; die übrigen Einstellungen bleiben unverändert.
      // W7 Paket 6a: im Orthos-Modus zusätzlich die Komma-Regeln aus ORTHOS_MODUS_AUS (nicht in bestandAbgeloest gezählt).
      const abgeschaltet = [
        ...new Set([
          ...(orthosAktiv ? ORTHOS_MODUS_AUS : []),
          ...bestandAbgeloest,
          ...(ledEverywhere ? coreLed.rules : []),
        ]),
      ];
      const localSettings0 = abgeschaltet.length
        ? { ...settings, disabledRules: [...new Set([...(settings.disabledRules ?? []), ...abgeschaltet])] }
        : settings;
      // RK24-P18: Kernregeln, die tatsächlich laufen (Dublettenschutz der JS-Reflexivregeln gegen OG-DE-KASUS-0054); ohne bereiten Kern null.
      const localSettings = orthosAktiv
        ? { ...localSettings0, orthosKernRegeln: coreRunning, coreLedParts: ledEverywhere ? coreLed.parts : [] }
        : localSettings0;
      const localRun = runDraftboundRules(text, {
        language,
        profile,
        settings: localSettings,
        lexicon,
        agreementRunner,
        syntaxChecker,
        thesaurus: thesaurusState?.thesaurus,
        maxIssues: MAX_ISSUES_PER_CHECK,
        redeStart, // speech state at the start of the text: the rules that are silent in direct speech ask the one speech run with it
        speechSpans: contextDecision?.speechSpans, // F8: the speech spans of the context decision; the rules read them instead of running
        punctuationExempt: contextDecision?.punctuationExempt,
        // RK24p: asked per candidate; the genre plan behind the word starts is made at the first lower case sentence-start candidate, not for every check.
        sentenceStartExempt: contextDecision
          ? { has: (start) => contextDecision.sentenceStartExempt.has(start) }
          : null,
      });
      const localRaw =
        coreChecked.checked && !ledEverywhere
          ? withoutLedWhereChecked(localRun, coreLed, coreChecked.unchecked)
          : localRun;
      const localIssues = localRaw.map((raw) => {
        const issue = createUnifiedIssue(
          { ...raw, provider: 'draftbound' },
          { text, language, sceneId, revision, projectId }
        );
        const alternatives = [
          ...new Set(
            (Array.isArray(raw.alternatives) ? raw.alternatives : []).filter(
              (value) => typeof value === 'string' && value.length > 0 && value.length <= 100
            )
          ),
        ].slice(0, 4);
        if (alternatives.length) issue.alternatives = alternatives;
        return issue;
      });
      // W6-N1 project-wide name consistency. The host runs findNameVariants over all scenes once per project revision and
      // passes this scene's raw issues as input.consistencyIssues. Stale issues (the text changed) are dropped by comparing
      // the excerpt; the engine converts and merges, it never computes project findings itself.
      const nameIssues = (
        checkScope === 'style' ? [] : Array.isArray(input.consistencyIssues) ? input.consistencyIssues : []
      )
        .filter(
          (raw) =>
            raw &&
            raw.ruleId === 'DB-NAME-0001' &&
            Number.isInteger(raw.startOffset) &&
            Number.isInteger(raw.endOffset) &&
            raw.startOffset >= 0 &&
            raw.endOffset > raw.startOffset &&
            raw.endOffset <= text.length &&
            text.slice(raw.startOffset, raw.endOffset) === raw.expected
        )
        .map((raw) =>
          createUnifiedIssue({ ...raw, provider: 'draftbound' }, { text, language, sceneId, revision, projectId })
        );
      const nameStatus = ['ok', 'disabled', 'pending', 'unavailable'].includes(input.consistencyStatus)
        ? input.consistencyStatus
        : Array.isArray(input.consistencyIssues)
          ? 'ok'
          : 'disabled';
      const ignoredSpellingWords = new Set(
        Array.isArray(settings.ignoredSpellingWords) ? settings.ignoredSpellingWords : []
      );
      const unfilledIssues = [...localIssues, ...providerResults.flat(), ...nameIssues].filter(
        (issue) =>
          !(issue.category === 'SPELLING' && ignoredSpellingWords.has(String(issue.expected ?? '').normalize('NFC')))
      );
      // Option A: a pending spelling finding that merges with a validated historical-spelling finding gets its list before the merge, so the visible finding
      // keeps the suggestions it had (the merge takes the replacements of both).
      const rawIssues =
        suggestionMode === SUGGESTION_MODE_ON_DEMAND
          ? await completePendingDuplicates(unfilledIssues, {
              isDuplicate: isHistoricalSpellingDuplicate,
              contextText: text,
              dialectCheck,
              suggest: input.providers?.suggest ?? providers.suggest,
              lexicon,
              language,
              overlay: lexicon.projectOverlay ?? null,
              signal: input.signal,
              historicalMode: language.startsWith('de-')
                ? normalizeHistoricalSpelling(settings.historicalSpelling)
                : 'off',
            })
          : unfilledIssues;
      const spellingEnabled = settings.spelling !== false && settings.spellCheck !== false;
      // DATIV-DOPPELPFAD: one party per error pattern. With an active core the JS case rules give way to the core rules of the same construct class
      // (table in orthos-grammar/responsibility.mjs); in direct speech they follow the core's speech decision. Without the core nothing changes.
      const coreActive = orthosAktiv ? new Set(localSettings.orthosKernRegeln) : null;
      const speechSpans = coreActive ? (contextDecision?.speechSpans ?? directSpeechSpans(text, { redeStart })) : [];
      const responsible = applyResponsibility(rawIssues, {
        coreActive,
        inSpeech: (start, end) => speechSpans.some((span) => start >= span.start && end <= span.end),
      });
      issues = deduplicateIssues(
        spellingEnabled ? responsible : responsible.filter((issue) => issue.category !== 'SPELLING')
      ).slice(0, MAX_ISSUES_PER_CHECK);
      providerStatus = { ...providerStatusBase, nameConsistency: nameStatus };
      if (cacheLimit > 0 && text.length <= MAX_CACHEABLE_TEXT_LENGTH && !providerFailed) {
        cache.set(cacheKey, {
          requestText: cacheKeyParts.requestText,
          lexiconText: sharedLexiconText(cacheKeyParts.lexiconText),
          issues: structuredClone(issues),
          providerStatus: structuredClone(providerStatus),
        });
        while (cache.size > cacheLimit) cache.delete(cache.keys().next().value);
      }
      providerStatus = { ...providerStatus, cache: 'miss' };
    }

    checkAborted(input.signal);
    const ignoredIssues = input.ignoredIssues ?? settings.ignoredIssues ?? [];
    const ignoreState = input.ignoreState ?? settings.ignoreState ?? createIgnoreState();
    // QG5 M2/R1-2: a finding that rests on the reading of a word that is itself reported as misspelled is dropped after disabling and ignoring
    // (orthos-grammar/responsibility.mjs): a word the user declared correct brings the follow-up finding back. The cache holds the issues before this
    // step, so no cache key is involved; the cached and the fresh path resolve alike (Live = F7).
    const { kept: followUpKept } = resolveFollowUpFindings(
      filterIgnoredIssues(
        issues.filter(
          (issue) =>
            !(settings.disabledCategories ?? []).includes(issue.category) &&
            !(settings.disabledRules ?? []).includes(issue.ruleId) &&
            !(settings.styleChecks === false && ['STYLE', 'FICTION_STYLE'].includes(issue.category)) &&
            !(settings.fictionChecks === false && issue.category === 'FICTION_STYLE')
        ),
        {
          state: ignoreState,
          sceneId,
          projectId,
          ignoredIssues,
          ignoreOnce: input.ignoreOnce ?? settings.ignoreOnce ?? [],
        }
      )
    );
    // F12: two visible findings whose first corrections give the same text are one card (orthos-grammar/responsibility.mjs).
    const visibleIssues = oneCardPerCorrection(followUpKept);
    return {
      engineVersion: ENGINE_VERSION,
      sceneId,
      projectId,
      revision,
      language,
      profile,
      document: { sceneId, projectId, revision, lengthUTF16: text.length },
      cacheKey,
      providerStatus,
      issues: visibleIssues,
      counts: visibleIssues.reduce((counts, issue) => {
        counts[issue.category] = (counts[issue.category] ?? 0) + 1;
        return counts;
      }, {}),
      // PG-2: Zähler je Anbieter und findingKind (kept nach Zusammenfassung, shown nach Ignorieren und Abschalten).
      ...(orthosProvider
        ? { findingCounts: { kept: findingCountsOf(issues), shown: findingCountsOf(visibleIssues) } }
        : {}),
    };
  }

  return Object.freeze({
    check,
    updateConfiguration,
    clearCache() {
      cache.clear();
    },
    get cacheSize() {
      return cache.size;
    },
    get configurationRevision() {
      return configurationRevision;
    },
  });
}
