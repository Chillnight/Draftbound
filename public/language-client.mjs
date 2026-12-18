import { createWordPattern, stripWordFormatCharacters } from '../language-engine/lexicons.mjs';
import {
  anchorOf,
  languageChunks,
  ownsAnchor,
  sceneIssueToReview,
  distinctDialogueEdits,
  uniqueReviewSpacingEdits,
  styleSegments,
  artificialStartCapitalization,
  windowStartsAtLine,
} from './language-chunks.mjs';
import {
  GRAMMAR_STATUS_VALUES,
  createInlineStatusMemory,
  grammarStatusOf,
  grammarUnavailableText,
} from './grammar-status.mjs'; // M5: neutral grammar status (source: orthosGrammar); F8 (F-C): status of a step without pieces
import { verifyBeforeApply, isProbableError, replacementEntries } from '../language-engine/context/apply-guard.mjs'; // PG-5: Anwendungsschutz (F7, Kontextmenü); PG-7: wahrscheinlicher Fehler; F10: reader of both replacement forms
import { sameSource } from '../language-engine/context/contract.mjs'; // PG-5: Ergebnisannahme nur bei gleicher Quellidentität
import { editorMapping } from './editor-mapping.mjs';
import { buildSpellPieces } from './spell-pieces.mjs'; // RK24-Nacharbeit R2L: Prüfstücke langer Absätze
import { redeZustandBei, redeStartFuer, redeStartAt } from '../language-engine/dialect-dialogue.mjs'; // RK24-Nacharbeit R2L-b: Rede-Zustand am Fensteranfang (F7); F8: also for the live window and the live pieces
import { oldSpellingEvidence, evidenceCode } from '../language-engine/old-spelling-evidence.mjs'; // DETERMINISMUS: Epochenevidenz einmal je Szene
import { registerTranslation, uiLanguage } from './i18n.mjs';
import { grammarVisualStillSafe, paragraphContextAt, safeRangeText } from './visual-continuity.mjs';
import { createLanguageParagraphWorkerClient } from './language-paragraph-worker-client.mjs';
import {
  inlineParagraphWindowBounds,
  isInlinePunctuationInsertion,
  replacementEntriesFrom,
} from './language-paragraph-cache.mjs';
import { ENGINE_MAX_ISSUES_PER_CHECK, sanitizeStyleIssueTransport } from '../language-engine/style-transport.mjs';
// W6-Stressfix F4: the browser host answers at most this many issues per job (mirror of desktop/browser-language-host.mjs MAX_ISSUES_PER_JOB).
const BROWSER_MAX_ISSUES_PER_JOB = 100;
// W6-Stressfix F3: bound for the aggregated overlong-word diagnostic (skippedLongWords) of one run.
const MAX_SKIPPED_LONG_WORDS = 1000000;
// RK24-Nacharbeit R2: Grenzen der Anfragen mit Absätzen (spellContext), gleich dem Host (desktop/language-host.mjs boundedContextLines):
// höchstens 250 Absätze und 12000 Einheiten je Anfrage, höchstens 40 Anfragen je Lauf; darüber bleibt der Wortbefund.
// R2L: Absätze über 12000 Einheiten gehen als begrenzte Prüfstücke (spell-pieces.mjs) mit Rede-Zustand; was dennoch nicht geprüft werden
// kann (Anfragegrenze, kein Prüfstück bildbar, Ausfall), bleibt beim Wortbefund und wird als kontextBegrenzt gezählt.
const SPELL_CONTEXT_LINES = 250,
  SPELL_CONTEXT_UNITS = 12000,
  SPELL_CONTEXT_REQUESTS = 40;
const tr = (de, en) => {
  registerTranslation(de, en);
  return uiLanguage() === 'en' ? en : de;
};
const textOf = (scene) => scene.blocks.map((block) => block.runs.map((run) => run.text).join('')).join('\n\n');

function safeStyleCheckResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
  const safe = { ...result };
  delete safe.consistencyRevision;
  delete safe.nameHints;
  delete safe.issueTransport;
  if (safe.providerStatus && typeof safe.providerStatus === 'object' && !Array.isArray(safe.providerStatus)) {
    safe.providerStatus = { ...safe.providerStatus };
    delete safe.providerStatus.nameConsistency;
  }
  const issueTransport = sanitizeStyleIssueTransport(result.issueTransport);
  if (issueTransport) safe.issueTransport = issueTransport;
  return safe;
}

const ARTIFACT_STATES = new Set(['ok', 'missing', 'corrupt', 'incompatible']);
const GERMAN_SPELLING_ENGINES = new Set(['Draftbound Orthos']);
const STATUS_SEVERITY = Object.freeze({
  unknown: 0,
  ok: 1,
  disabled: 1,
  pending: 1,
  'not-applicable': 1,
  unavailable: 2,
  missing: 3,
  incompatible: 4,
  corrupt: 5,
});
const PROVIDER_STATUS_VALUES = Object.freeze({
  draftbound: new Set(['ok']),
  hunspell: new Set(['ok', 'disabled', 'pending', 'unavailable']),
  orthosGrammar: new Set(GRAMMAR_STATUS_VALUES),
  reviewedLexicon: ARTIFACT_STATES,
  spellingPolicy: ARTIFACT_STATES,
  germanSpelling: ARTIFACT_STATES,
  spellingPolicyExecution: new Set(['ok', 'disabled', 'pending', 'unavailable', 'missing', 'corrupt', 'incompatible']),
  thesaurus: new Set(['ok', 'disabled', 'pending', 'unavailable', 'missing', 'corrupt', 'incompatible']),
  cache: new Set(['hit', 'miss']),
  hunspellErrorCode: new Set(['PROVIDER_FAILED']),
  spellingPolicyErrorCode: new Set(['PROVIDER_FAILED']),
});
const artifactStatus = (value, fallback = 'unknown') => {
  const status =
    value && typeof value === 'object' && !Array.isArray(value)
      ? ARTIFACT_STATES.has(value.artifactStatus)
        ? value.artifactStatus
        : value.status
      : value;
  return ARTIFACT_STATES.has(status) ? status : fallback;
};
const boundedEngineLabel = (value) => (GERMAN_SPELLING_ENGINES.has(value) ? value : undefined);
const validProviderStatus = (key, value) =>
  key === 'germanSpellingEngine'
    ? boundedEngineLabel(value) !== undefined
    : PROVIDER_STATUS_VALUES[key]?.has(value) === true;
export function mergeProviderStatus(current = {}, incoming = {}) {
  const merged = {},
    entries = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : []);
  const mergeEntry = (key, input) => {
    // P20: degradation is sticky across windows; only bounded, typed fields cross the UI boundary.
    if (key === 'orthosGrammarEingeschraenkt') {
      if (input === true) merged[key] = true;
      return;
    }
    if (key === 'orthosGrammarMissing') {
      const count = input && typeof input === 'object' && !Array.isArray(input) ? input.count : undefined;
      if (Number.isSafeInteger(count) && count > 0 && count <= 1000000)
        merged[key] = { count: Math.min(1000000, (merged[key]?.count ?? 0) + count) };
      return;
    }
    if (key === 'hunspellVorschlaegeEingeschraenkt') {
      if (Number.isSafeInteger(input) && input > 0 && input <= 1000000)
        merged[key] = Math.min(1000000, (merged[key] ?? 0) + input);
      return;
    }
    // W6-Stressfix F3: aggregated diagnostic count, summed over the merged rows; invalid values are dropped, never a status.
    if (key === 'skippedLongWords') {
      if (Number.isSafeInteger(input) && input > 0 && input <= MAX_SKIPPED_LONG_WORDS)
        merged[key] = Math.min(MAX_SKIPPED_LONG_WORDS, (merged[key] ?? 0) + input);
      return;
    }
    let value = input;
    if (key === 'germanSpelling' && value && typeof value === 'object' && !Array.isArray(value)) {
      const engine = boundedEngineLabel(value.engine ?? value.engineLabel);
      if (engine) mergeEntry('germanSpellingEngine', engine);
      value = artifactStatus(value);
    }
    if (!validProviderStatus(key, value)) return;
    const prior = merged[key];
    if (typeof prior === 'string' && (STATUS_SEVERITY[prior] ?? 0) > (STATUS_SEVERITY[value] ?? 0)) return;
    merged[key] = value;
  };
  for (const [key, value] of entries(current)) mergeEntry(key, value);
  for (const [key, value] of entries(incoming)) mergeEntry(key, value);
  return merged;
}
export function providerStatusWarning(providerStatus = {}, language = 'de') {
  const lexicon = artifactStatus(providerStatus.reviewedLexicon),
    policy = artifactStatus(providerStatus.spellingPolicy),
    germanSpelling = artifactStatus(providerStatus.germanSpelling),
    warnings = [];
  if (providerStatus.orthosGrammar === 'unavailable') warnings.push(grammarUnavailableText(language));
  if (providerStatus.orthosGrammarEingeschraenkt === true) {
    const count = providerStatus.orthosGrammarMissing?.count;
    const missing = Number.isSafeInteger(count) && count > 0 && count <= 1000000 ? count : null;
    warnings.push(
      language === 'en'
        ? `Grammar check incomplete.${missing === null ? '' : ` Unchecked sections: ${missing}.`}`
        : `Grammatikprüfung unvollständig.${missing === null ? '' : ` Ungeprüfte Abschnitte: ${missing}.`}`
    );
  }
  if (
    Number.isSafeInteger(providerStatus.hunspellVorschlaegeEingeschraenkt) &&
    providerStatus.hunspellVorschlaegeEingeschraenkt > 0 &&
    providerStatus.hunspellVorschlaegeEingeschraenkt <= 1000000
  )
    warnings.push(
      language === 'en'
        ? 'Some spelling suggestions were shortened because of the computation limit and may be incomplete.'
        : 'Einige Rechtschreibvorschläge wurden wegen der Rechenbegrenzung gekürzt und sind möglicherweise unvollständig.'
    );
  if (lexicon !== 'ok' && lexicon !== 'unknown')
    warnings.push(
      language === 'en'
        ? `The reviewed word list is ${lexicon}; the base word list remains active.`
        : {
            missing: 'Der geprüfte Wortschatz fehlt; der Grundwortschatz bleibt aktiv.',
            corrupt: 'Der geprüfte Wortschatz ist beschädigt; der Grundwortschatz bleibt aktiv.',
            incompatible: 'Der geprüfte Wortschatz ist nicht kompatibel; der Grundwortschatz bleibt aktiv.',
          }[lexicon]
    );
  if (policy !== 'ok' && policy !== 'unknown')
    warnings.push(
      language === 'en'
        ? `The reviewed spelling policy is ${policy}; general spelling checks remain available.`
        : {
            missing: 'Die geprüfte Rechtschreibbasis fehlt; die allgemeine Rechtschreibprüfung bleibt verfügbar.',
            corrupt:
              'Die geprüfte Rechtschreibbasis ist beschädigt; die allgemeine Rechtschreibprüfung bleibt verfügbar.',
            incompatible:
              'Die geprüfte Rechtschreibbasis ist nicht kompatibel; die allgemeine Rechtschreibprüfung bleibt verfügbar.',
          }[policy]
    );
  if (germanSpelling !== 'ok' && germanSpelling !== 'unknown')
    warnings.push(
      language === 'en'
        ? 'The German spelling dictionary is ' +
            germanSpelling +
            '; unchecked words are unverified. Other available checks remain active.'
        : {
            missing:
              'Das deutsche Wörterbuch fehlt; ungeprüfte Wörter sind nicht verifiziert. Andere verfügbare Prüfungen bleiben aktiv.',
            corrupt:
              'Das deutsche Wörterbuch ist beschädigt; ungeprüfte Wörter sind nicht verifiziert. Andere verfügbare Prüfungen bleiben aktiv.',
            incompatible:
              'Das deutsche Wörterbuch ist nicht kompatibel; ungeprüfte Wörter sind nicht verifiziert. Andere verfügbare Prüfungen bleiben aktiv.',
          }[germanSpelling]
    );
  else if (providerStatus.hunspell === 'unavailable')
    warnings.push(
      language === 'en'
        ? 'A spelling provider is unavailable; some words may remain unverified.'
        : 'Ein Rechtschreibanbieter ist nicht verfügbar; einige Wörter bleiben möglicherweise ungeprüft.'
    );
  if (['missing', 'corrupt', 'incompatible', 'unavailable'].includes(providerStatus.thesaurus))
    warnings.push(
      language === 'en'
        ? `The optional German thesaurus is ${providerStatus.thesaurus}; spelling and grammar checks remain available.`
        : `Das optionale deutsche Synonymwörterbuch ist ${providerStatus.thesaurus}; Rechtschreib- und Grammatikprüfungen bleiben verfügbar.`
    );
  return warnings.join(' ');
}
export function languageServiceDiagnostics(hostStatus, { health, healthError, language = 'de' } = {}) {
  const service = hostStatus?.service,
    runtime = hostStatus?.runtime,
    notStarted = !health && service?.state === 'stopped' && runtime == null;
  const state = notStarted
    ? 'not-started'
    : typeof service?.state === 'string' && service.state.length <= 32
      ? service.state
      : runtime == null
        ? 'browser-basic'
        : 'unknown';
  const ready = !!runtime && service?.state === 'ready',
    lexiconStatus = ready
      ? ARTIFACT_STATES.has(runtime.lexicon?.status)
        ? runtime.lexicon.status
        : 'incompatible'
      : 'unknown',
    policyStatus = ready
      ? ARTIFACT_STATES.has(runtime.spellingPolicy?.status)
        ? runtime.spellingPolicy.status
        : 'incompatible'
      : 'unknown';
  const germanRaw = runtime?.germanSpelling;
  const germanStatus = ready && germanRaw !== undefined ? artifactStatus(germanRaw, 'incompatible') : 'unknown';
  const germanEngine = boundedEngineLabel(runtime?.germanSpellingEngine ?? germanRaw?.engine ?? germanRaw?.engineLabel);
  // M5: grammar comes from the Orthos core only. The answer of a restart (health) outranks the older status.
  const grammarRaw = health?.grammar ?? runtime?.grammarEngine?.orthosGrammar;
  const grammarValue = GRAMMAR_STATUS_VALUES.includes(grammarRaw?.status) ? grammarRaw.status : 'unknown';
  const grammarState = healthError
    ? 'unavailable'
    : grammarValue === 'ok'
      ? 'available'
      : grammarValue === 'unavailable'
        ? 'unavailable'
        : grammarValue === 'pending'
          ? 'pending'
          : 'not-started';
  const grammarReason =
    grammarState === 'unavailable' &&
    typeof grammarRaw?.reason === 'string' &&
    /^[A-Za-z0-9:._-]{1,80}$/u.test(grammarRaw.reason)
      ? grammarRaw.reason
      : null;
  const grammarProviderStatus = grammarState === 'unavailable' ? { orthosGrammar: 'unavailable' } : {};
  const providerStatus = ready
    ? {
        reviewedLexicon: lexiconStatus,
        spellingPolicy: policyStatus,
        ...(germanStatus !== 'unknown' ? { germanSpelling: germanStatus } : {}),
        ...(germanEngine ? { germanSpellingEngine: germanEngine } : {}),
        ...grammarProviderStatus,
      }
    : grammarProviderStatus;
  const warning = ready || grammarState === 'unavailable' ? providerStatusWarning(providerStatus, language) : '';
  return {
    state,
    stateLabel: state === 'not-started' ? (language === 'en' ? 'Not started' : 'Nicht gestartet') : state,
    utilityReady: ready,
    grammar: { state: grammarState, available: grammarState === 'available', reason: grammarReason },
    reviewedLexicon: ready
      ? { status: lexiconStatus, seedFallback: runtime.lexicon?.seedFallback === true || lexiconStatus !== 'ok' }
      : null,
    spellingPolicy: ready ? { status: policyStatus } : null,
    warning,
    ...(germanStatus !== 'unknown'
      ? { germanSpelling: { status: germanStatus, ...(germanEngine ? { engine: germanEngine } : {}) } }
      : {}),
    ...(ready && runtime?.grammarMorphology
      ? {
          grammarMorphology: {
            status: artifactStatus(runtime.grammarMorphology.status),
            revision:
              typeof runtime.grammarMorphology.revision === 'string'
                ? runtime.grammarMorphology.revision.slice(0, 200)
                : 'unavailable',
          },
        }
      : {}),
  };
}
export function languageProviderDiagnostics(providerStatus = {}, language = uiLanguage()) {
  const normalized = {
    reviewedLexicon: artifactStatus(providerStatus.reviewedLexicon),
    spellingPolicy: artifactStatus(providerStatus.spellingPolicy),
  };
  const limited = mergeProviderStatus({}, providerStatus);
  if (limited.orthosGrammarEingeschraenkt === true) normalized.orthosGrammarEingeschraenkt = true;
  if (limited.orthosGrammarMissing) normalized.orthosGrammarMissing = limited.orthosGrammarMissing;
  if (limited.orthosGrammar) normalized.orthosGrammar = limited.orthosGrammar;
  if (limited.hunspellVorschlaegeEingeschraenkt)
    normalized.hunspellVorschlaegeEingeschraenkt = limited.hunspellVorschlaegeEingeschraenkt;
  if (PROVIDER_STATUS_VALUES.thesaurus.has(providerStatus.thesaurus)) normalized.thesaurus = providerStatus.thesaurus;
  const germanStatus =
    providerStatus.germanSpelling === undefined
      ? 'unknown'
      : artifactStatus(providerStatus.germanSpelling, 'incompatible');
  if (germanStatus !== 'unknown') normalized.germanSpelling = germanStatus;
  const germanEngine = boundedEngineLabel(
    providerStatus.germanSpellingEngine ??
      providerStatus.germanSpelling?.engine ??
      providerStatus.germanSpelling?.engineLabel
  );
  if (germanEngine) normalized.germanSpellingEngine = germanEngine;
  const warning = providerStatusWarning({ ...normalized, hunspell: providerStatus.hunspell }, language);
  return {
    providerStatus: {
      ...normalized,
      seedFallback: normalized.reviewedLexicon !== 'ok' && normalized.reviewedLexicon !== 'unknown',
    },
    grammar: grammarStatusOf(normalized),
    warning,
  };
}

export const MAX_INLINE_SCENES = 32;
export const MAX_INLINE_ISSUES_PER_SCENE = 100;
const MAX_INLINE_RANGE_LENGTH = 2000;
const MAX_INLINE_VISUAL_CONTEXT_LENGTH = 11000;
const MAX_INLINE_VISUAL_CONTEXT_NODES = 256;
const MAX_INLINE_VISUAL_CONTEXT_TOTAL = 100000;
// F10 (D3): follow-up steps after one user step at most; 8 steps of at most 12 pieces check as many paragraphs as the cache holds (96).
export const MAX_INLINE_FOLLOW_UP_STEPS = 8;
async function mapWithConcurrency(values, limit, mapper) {
  const rows = new Array(values.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(values.length, limit) }, async () => {
      while (next < values.length) {
        const index = next++;
        rows[index] = await mapper(values[index], index);
      }
    })
  );
  return rows;
}

export function invalidateInlineSceneCache(cache, sceneId) {
  if (!cache) return;
  if (typeof sceneId === 'string' && sceneId) cache.delete(sceneId);
  else cache.clear();
}

// PG-5 (DATENVERTRAG §2.6): Inline erscheint nur ein Fehler (findingKind 'error'). Optionen, Hinweise und Stil bleiben außerhalb.
// Bestandsbefunde ohne findingKind folgen weiterhin dem Schweregrad.
export function isAcceptedInlineIssue(issue) {
  if (!issue) return false;
  const category = String(issue.category || '').toUpperCase();
  if (category === 'SPELLING' || ['STYLE', 'FICTION_STYLE', 'CONSISTENCY'].includes(category)) return false;
  if (issue.findingKind !== undefined) return issue.findingKind === 'error';
  return !['hint', 'suggestion', 'info'].includes(String(issue.severity || '').toLowerCase());
}

// PG-5: Vertragsfelder eines Befunds (DATENVERTRAG §2.2), die Annahme und Anwendung brauchen.
const CARRIED_FINDING_FIELDS = [
  'contract',
  'engine',
  'ruleVersion',
  'findingKind',
  'providerRevision',
  'sourceIdentity',
  'configurationId',
  'configurationRevision',
  'utilityIncarnation',
  'taxonomy',
  'certainty',
  'provenance',
  'evidence',
  'explanation',
  'region',
  'origin',
];

/**
 * PG-5: Befund an die Anfrage binden. Die Quellidentität und der Konfigurationseigentümer der Berechnung sind maßgeblich.
 * strict: ein eigener, abweichender Stempel des Befunds verwirft ihn. Ohne strict (Cachetreffer des aktuellen Laufs, deren
 * Schlüssel Quellsitzung und Konfiguration enthält) gilt der Stempel der Anfrage. Fehlende Werte werden nie aus dem aktuellen Zustand ergänzt.
 */
export function bindFindingToRequest(issue, { sourceIdentity, owner, strict = true } = {}) {
  if (!issue || typeof issue !== 'object') return null;
  if (strict && issue.sourceIdentity !== undefined && !sameSource(issue.sourceIdentity, sourceIdentity)) return null;
  if (
    strict &&
    owner &&
    ((issue.configurationRevision !== undefined && issue.configurationRevision !== owner.configurationRevision) ||
      (issue.utilityIncarnation !== undefined && issue.utilityIncarnation !== owner.utilityIncarnation))
  )
    return null;
  const bound = { ...issue, status: issue.status ?? 'current' };
  const identity = sourceIdentity ?? issue.sourceIdentity;
  if (identity !== undefined) bound.sourceIdentity = identity;
  else delete bound.sourceIdentity;
  if (owner) {
    if (owner.configurationId !== undefined) bound.configurationId = owner.configurationId;
    if (owner.configurationRevision !== undefined) bound.configurationRevision = owner.configurationRevision;
    if (owner.utilityIncarnation !== undefined) bound.utilityIncarnation = owner.utilityIncarnation;
  }
  return bound;
}

function replacementFieldsOf(entries) {
  return entries.some((entry) => entry.editSafety !== undefined)
    ? {
        replacements: entries.map((entry) => entry.value),
        replacementEditSafety: entries.map((entry) => entry.editSafety ?? null),
      }
    : { replacements: entries.map((entry) => entry.value) };
}

// PG-5: übernommene Vertragsfelder in Szenenkoordinaten (relatedSpans und Anker sind fensterlokal, sofern nicht bereits umgerechnet).
function carriedInlineFields(bound, { windowOffset = 0, sceneTextLength } = {}) {
  const fields = { status: bound.status === 'stale' ? 'stale' : 'current' };
  for (const key of CARRIED_FINDING_FIELDS) if (bound[key] !== undefined) fields[key] = bound[key];
  if (Array.isArray(bound.relatedSpans)) {
    fields.relatedSpans = bound.relatedSpans.slice(0, 4).flatMap((span) => {
      const a = span?.start,
        b = span?.end;
      return Number.isSafeInteger(a) &&
        Number.isSafeInteger(b) &&
        a >= 0 &&
        b >= a &&
        windowOffset + b <= sceneTextLength
        ? [{ start: windowOffset + a, end: windowOffset + b }]
        : [];
    });
  }
  if (Number.isSafeInteger(bound.anchor) && bound.anchor >= 0 && windowOffset + bound.anchor <= sceneTextLength)
    fields.anchor = windowOffset + bound.anchor;
  return fields;
}

/** An insertion has no paintable Range. Its neighbour is a visual anchor, never an expanded edit span. */
export function inlineHighlightSpan(hit, text) {
  if (
    typeof text !== 'string' ||
    !Number.isSafeInteger(hit?.start) ||
    !Number.isSafeInteger(hit?.end) ||
    hit.start < 0 ||
    hit.end < hit.start ||
    hit.end > text.length
  )
    return;
  if (hit.end > hit.start) return { start: hit.start, end: hit.end, expected: text.slice(hit.start, hit.end) };
  if (!hit.insertion) return;
  let start = hit.start,
    end = hit.end;
  if (start > 0 && !/\s/u.test(text[start - 1])) {
    start--;
    if (start > 0 && /[\uDC00-\uDFFF]/u.test(text[start]) && /[\uD800-\uDBFF]/u.test(text[start - 1])) start--;
  } else if (end < text.length && !/\s/u.test(text[end])) {
    end++;
    if (end < text.length && /[\uD800-\uDBFF]/u.test(text[end - 1]) && /[\uDC00-\uDFFF]/u.test(text[end])) end++;
  }
  return end > start ? { start, end, expected: text.slice(start, end) } : undefined;
}

export function normalizeInlineFindings(
  issues,
  {
    windowText,
    windowOffset = 0,
    sceneTextLength,
    sceneText,
    maxIssues = MAX_INLINE_ISSUES_PER_SCENE,
    sourceIdentity,
    owner,
    strict = true,
  } = {}
) {
  if (
    typeof windowText !== 'string' ||
    !Number.isSafeInteger(windowOffset) ||
    windowOffset < 0 ||
    !Number.isSafeInteger(sceneTextLength) ||
    sceneTextLength < windowOffset + windowText.length
  )
    return [];
  maxIssues = Number.isSafeInteger(maxIssues)
    ? Math.max(0, Math.min(MAX_INLINE_ISSUES_PER_SCENE, maxIssues))
    : MAX_INLINE_ISSUES_PER_SCENE;
  if (!maxIssues) return [];
  const unique = new Map();
  for (const issue of issues || []) {
    if (!isAcceptedInlineIssue(issue)) continue;
    if (artificialStartCapitalization(issue, { text: windowText, offset: windowOffset, sceneText })) continue;
    const localStart = issue.startOffset,
      localEnd = issue.endOffset;
    if (
      !Number.isSafeInteger(localStart) ||
      !Number.isSafeInteger(localEnd) ||
      localStart < 0 ||
      localEnd < localStart ||
      localEnd > windowText.length
    )
      continue;
    const insertion = localStart === localEnd && isInlinePunctuationInsertion(issue);
    if (localStart === localEnd && !insertion) continue;
    const start = windowOffset + localStart,
      end = windowOffset + localEnd,
      expected = windowText.slice(localStart, localEnd);
    if (end > sceneTextLength || (!expected && !insertion) || expected.length > MAX_INLINE_RANGE_LENGTH) continue;
    const visual = insertion
      ? inlineHighlightSpan({ start: localStart, end: localEnd, insertion: true }, windowText)
      : undefined;
    if (insertion && !visual) continue;
    const ruleId = String(issue.ruleId || '').slice(0, 200),
      message = String(issue.message || issue.title || ruleId).slice(0, 2000);
    // PG-5: Befund an die Anfrage binden; Ersetzungen behalten ihren Ausgangsschutz (editSafety).
    const bound = bindFindingToRequest(issue, { sourceIdentity, owner, strict });
    if (!bound) continue;
    const probable = isProbableError(issue);
    const entries = replacementEntriesFrom(replacementEntries(issue), expected, probable);
    const key = `${ruleId}\u0000${start}\u0000${end}`;
    const prior = unique.get(key);
    if (prior) {
      const merged = replacementEntriesFrom(
        [
          ...(prior.replacements || []).map((value, index) => ({
            value,
            editSafety: prior.replacementEditSafety?.[index],
          })),
          ...entries,
        ],
        expected,
        probable
      );
      Object.assign(prior, replacementFieldsOf(merged));
      continue;
    }
    unique.set(key, {
      key,
      ruleId,
      message,
      category: String(issue.category || ''),
      severity: String(issue.severity || ''),
      provider: String(issue.provider || ''),
      start,
      end,
      startOffset: start,
      endOffset: end,
      expected,
      ...replacementFieldsOf(entries),
      canApply: !insertion && !expected.includes('\n\n') && issue.canApply !== false,
      ...(insertion
        ? { insertion: true, visualStart: windowOffset + visual.start, visualEnd: windowOffset + visual.end }
        : {}),
      ...carriedInlineFields(bound, { windowOffset, sceneTextLength }),
    });
    if (unique.size >= maxIssues) break;
  }
  return distinctDialogueEdits([...unique.values()])
    .sort((a, b) => a.start - b.start || b.end - a.end || a.ruleId.localeCompare(b.ruleId));
}

export function createInlineFindingCache({
  maxScenes = MAX_INLINE_SCENES,
  maxIssues = MAX_INLINE_ISSUES_PER_SCENE,
} = {}) {
  maxScenes = Number.isSafeInteger(maxScenes) ? Math.max(0, Math.min(MAX_INLINE_SCENES, maxScenes)) : MAX_INLINE_SCENES;
  maxIssues = Number.isSafeInteger(maxIssues)
    ? Math.max(0, Math.min(MAX_INLINE_ISSUES_PER_SCENE, maxIssues))
    : MAX_INLINE_ISSUES_PER_SCENE;
  const records = new Map();
  return {
    set(sceneId, record) {
      records.delete(sceneId);
      records.set(sceneId, { ...record, hits: Array.isArray(record?.hits) ? record.hits.slice(0, maxIssues) : [] });
      while (records.size > maxScenes) records.delete(records.keys().next().value);
    },
    get(sceneId) {
      return records.get(sceneId);
    },
    delete(sceneId) {
      return records.delete(sceneId);
    },
    clear() {
      records.clear();
    },
    get size() {
      return records.size;
    },
  };
}

export function isInlineRecordCurrent(record, current) {
  return (
    !!record &&
    !!current &&
    record.projectIdentity === current.projectIdentity &&
    record.projectId === current.projectId &&
    record.scene === current.scene &&
    record.blocks === current.blocks &&
    record.sceneRevision === current.sceneRevision &&
    record.language === current.language &&
    record.configurationId === current.configurationId &&
    record.configurationVersion === current.configurationVersion
  );
}

export function createLanguageClient({
  background,
  getProject,
  getGeneration,
  getScene,
  getWorld,
  getSceneText = textOf,
  editor,
  onStatus,
  onInvalidate,
  onNameHintsChanged,
  isInlineTargetVisible = () => true,
  getSession = () => '',
  getVersion = () => 0,
  getSourceTracker = () => undefined,
  getProjectIncarnation = () => undefined,
  fetcher = globalThis.fetch,
  browserLanguage = typeof window !== 'undefined' &&
    !window.writingDesktop?.language &&
    /^https?:$/.test(globalThis.location?.protocol ?? ''),
}) {
  const api = window.writingDesktop?.language;
  const browserMode = !api && browserLanguage === true;
  const supportsInline = !!api || browserMode;
  let configuredOwner,
    configVersion = 0,
    configuredVersion = -1,
    configurationId = '',
    configurationPromise,
    personalWords = [],
    inlineController,
    timer,
    inlineEpoch = 0;
  // PG-5 (CONTEXT-DATENVERTRAG §1.4, §10): Konfigurationseigentümer der laufenden Konfiguration, wie der Hintergrundprozess ihn meldet.
  // providerRevision stammt aus den angenommenen Befunden dieses Eigentümers; ein Wechsel setzt den Zustand zurück.
  let ownerState = { configurationRevision: null, utilityIncarnation: null, providerRevision: null };
  function identityOf(owner, scene) {
    const tracker = getSourceTracker();
    if (!tracker || !owner || !scene) return undefined;
    try {
      return tracker.identityFor(owner, scene);
    } catch {
      return undefined;
    }
  }
  // Ohne Quelltracker (Prüfumgebung ohne Renderer-Identität) bleibt die Ergebnisannahme wie bisher; im Produkt ist der Tracker immer gesetzt.
  function identityCurrent(identity, owner, scene) {
    const tracker = getSourceTracker();
    if (!tracker) return true;
    try {
      return !!identity && tracker.isCurrent(identity, owner, scene);
    } catch {
      return false;
    }
  }
  function currentOwner() {
    return {
      configurationId,
      configurationRevision: ownerState.configurationRevision,
      utilityIncarnation: ownerState.utilityIncarnation,
    };
  }
  function adoptRemoteOwner(payload) {
    const revision = typeof payload?.configurationRevision === 'string' ? payload.configurationRevision : null,
      incarnation = typeof payload?.utilityIncarnation === 'string' ? payload.utilityIncarnation : null;
    if (revision === null || incarnation === null) return;
    if (revision !== ownerState.configurationRevision || incarnation !== ownerState.utilityIncarnation)
      ownerState = { configurationRevision: revision, utilityIncarnation: incarnation, providerRevision: null };
  }
  function recordProviderRevision(hit) {
    if (ownerState.providerRevision === null && hit?.contract === 2 && typeof hit.providerRevision === 'string')
      ownerState.providerRevision = hit.providerRevision;
  }
  // PG-7 (Z3): authored gilt nur für die in der F7-Ansicht bestätigte Auswahl; Klick-Pfade (Kontextmenü, Inline) setzen es nicht.
  function verifyFinding(finding, { replacement, authored = false } = {}) {
    const owner = getProject(),
      scene = sceneById(owner, finding?.sceneId),
      tracker = getSourceTracker();
    if (!owner || !scene || !tracker) return { ok: false, reason: 'not-applicable' };
    return verifyBeforeApply(finding, {
      tracker,
      project: owner,
      scene,
      sceneText: getSceneText(scene),
      current: currentOwner(),
      providerRevision: ownerState.providerRevision ?? undefined,
      replacement,
      authored,
    });
  }
  let paragraphWorker,
    paragraphWorkerBatchId,
    compositionActive = false,
    lastParagraphOwner,
    paragraphWorkerUnavailable = false;
  function ensureParagraphWorker() {
    if (!paragraphWorker && !paragraphWorkerUnavailable && supportsInline && typeof Worker === 'function')
      try {
        paragraphWorker = createLanguageParagraphWorkerClient();
      } catch {
        paragraphWorkerUnavailable = true;
      }
    return paragraphWorker;
  }
  const paragraphOwnerTokens = new WeakMap();
  let nextParagraphOwnerToken = 1;
  function paragraphOwnerToken(owner) {
    if (!owner || typeof owner !== 'object') return undefined;
    if (lastParagraphOwner && lastParagraphOwner !== owner) {
      const oldToken = paragraphOwnerTokens.get(lastParagraphOwner);
      if (oldToken) paragraphWorker?.invalidate({ ownerToken: oldToken, dropOwner: true }).catch(() => {});
    }
    lastParagraphOwner = owner;
    let token = paragraphOwnerTokens.get(owner);
    if (!token) {
      const id = String(owner.id ?? 'owner');
      token = `${id.length < 160 ? id : 'owner'}:${nextParagraphOwnerToken++}`;
      paragraphOwnerTokens.set(owner, token);
    }
    return token;
  }
  // DETERMINISMUS: Epochenevidenz der Szene (Altschreibung), einmal aus dem ganzen Szenentext bestimmt und mit jeder Prüfung der Szene mitgegeben (live wie F7, wie redeStart).
  // Ein Eintrag genügt: aufeinanderfolgende Prüfungen derselben Szene bekommen denselben Text.
  let evidenceMemo = null;
  function sceneEvidence(sceneText) {
    if (typeof sceneText !== 'string') return null;
    if (evidenceMemo?.text !== sceneText) evidenceMemo = { text: sceneText, value: oldSpellingEvidence(sceneText) };
    return evidenceMemo.value;
  }
  function paragraphConfiguration(owner, sceneText) {
    const settings = owner?.languageSettings ?? {},
      revision = configVersion,
      evidence = sceneEvidence(sceneText);
    return {
      language: owner?.language ?? 'de-DE',
      configurationId,
      configurationVersion: revision,
      sessionEpoch: getSession() || null,
      projectIncarnation: getProjectIncarnation() ?? null,
      configurationRevision: ownerState.configurationRevision,
      utilityIncarnation: ownerState.utilityIncarnation,
      worldRevision: revision,
      dictionaryRevision: revision,
      ignoreRevision: revision,
      historyRevision: revision,
      dialect: settings.dialect ?? (settings.dialectInDialogue === true ? 'dialogue-tolerant' : 'standard'),
      profile: settings.profile ?? 'FICTION',
      ruleRevision: 'draftbound-w6-inline',
      oldSpellingEvidence: evidence ? evidenceCode(evidence) : null,
    };
  }
  if (editor?.addEventListener) {
    editor.addEventListener('compositionstart', () => {
      compositionActive = true;
      abortInline();
    });
    editor.addEventListener('compositionend', () => {
      compositionActive = false;
      const owner = getProject();
      setTimeout(() => {
        if (owner && owner === getProject()) schedule(owner);
      }, 0);
    });
  }
  let nameIndex = {
      owner: undefined,
      projectId: '',
      configurationId: '',
      projectRevision: -1,
      indexVersion: 0,
      consistencyRevision: '',
      status: 'disabled',
      ready: false,
      pendingScenes: new Map(),
      indexedScenes: new Map(),
      structureRevision: -1,
      timer: undefined,
      flushing: false,
      epoch: 0,
    },
    nameIndexPromise = Promise.resolve();
  const nameHintsByScene = new Map();
  const nameTextCache = new Map();
  let nameTextCacheBytes = 0;
  const supportedNameLanguages = new Set(['de-AT', 'de-DE', 'de-CH']);
  const MAX_NAME_TEXT_CACHE_BYTES = 20 * 1024 * 1024,
    MAX_NAME_TEXT_CACHE_SCENES = 32;
  const active = new Set(),
    highlights = new Map(),
    retainedVisuals = new Map(),
    inlineFindings = createInlineFindingCache();
  const inlineStatusMemory = createInlineStatusMemory(MAX_INLINE_SCENES); // F8 (F-C)
  const status = api
    ?.status()
    .then((value) => {
      personalWords = value.preferences.personalDictionary;
      return value;
    })
    .catch(() => null);
  function sceneById(owner, sceneId) {
    for (const chapter of owner?.chapters || []) {
      const found = chapter.scenes?.find((scene) => scene.id === sceneId);
      if (found) return found;
    }
    return undefined;
  }
  const blocksText = (blocks) => {
    if (!Array.isArray(blocks)) return '';
    if (blocks.length > 100_000)
      throw Object.assign(Error('Name index block limit exceeded'), { code: 'NAME_INDEX_LIMIT' });
    const paragraphs = [];
    let codeUnits = 0,
      runsSeen = 0;
    for (let index = 0; index < blocks.length; index++) {
      const runs = Array.isArray(blocks[index]?.runs) ? blocks[index].runs : [];
      if ((runsSeen += runs.length) > 100_000)
        throw Object.assign(Error('Name index run limit exceeded'), { code: 'NAME_INDEX_LIMIT' });
      const parts = [];
      for (const run of runs) {
        const value = String(run?.text ?? '');
        codeUnits += value.length;
        if (codeUnits > 4 * 1024 * 1024)
          throw Object.assign(Error('Name index document exceeds the limit'), { code: 'NAME_INDEX_LIMIT' });
        parts.push(value);
      }
      paragraphs.push(parts.join(''));
      if (index < blocks.length - 1) {
        codeUnits += 2;
        if (codeUnits > 4 * 1024 * 1024)
          throw Object.assign(Error('Name index document exceeds the limit'), { code: 'NAME_INDEX_LIMIT' });
      }
    }
    const text = paragraphs.join('\n\n');
    if (new TextEncoder().encode(text).byteLength > 4 * 1024 * 1024)
      throw Object.assign(Error('Name index document exceeds the limit'), { code: 'NAME_INDEX_LIMIT' });
    return text;
  };
  function authoritativeScene(owner, scene) {
    for (const chapter of owner?.chapters || [])
      if (chapter.scenes?.includes(scene))
        return chapter.scenes.length === 1
          ? { blocks: chapter.blocks ?? scene.blocks, source: chapter.blocks ?? scene.blocks }
          : { blocks: scene.blocks, source: scene.blocks };
    return { blocks: scene?.blocks ?? [], source: scene?.blocks };
  }
  function projectSceneRows(owner) {
    const rows = [];
    for (const chapter of owner?.chapters || []) {
      const scenes = chapter.scenes || [],
        singleSource = scenes.length === 1 ? (chapter.blocks ?? scenes[0]?.blocks) : undefined;
      for (const scene of scenes) {
        const blocks = scenes.length === 1 ? singleSource : scene.blocks;
        rows.push({ chapter, scene, source: { blocks, source: blocks } });
      }
    }
    return rows;
  }
  function projectSceneLookup(owner) {
    const rows = new Map();
    for (const chapter of owner?.chapters || []) {
      const scenes = chapter.scenes || [],
        singleSource = scenes.length === 1 ? (chapter.blocks ?? scenes[0]?.blocks) : undefined;
      for (const scene of scenes) {
        if (typeof scene?.id !== 'string') continue;
        const blocks = scenes.length === 1 ? singleSource : scene.blocks;
        rows.set(scene.id, { scene, source: { blocks, source: blocks } });
      }
    }
    return rows;
  }
  function nameText(owner, scene, sourceOverride) {
    const prior = nameTextCache.get(scene?.id);
    const source =
      sourceOverride ??
      (prior?.scene === scene ? { blocks: prior.source, source: prior.source } : authoritativeScene(owner, scene));
    if (prior?.scene === scene && prior.source === source.source) {
      nameTextCache.delete(scene.id);
      nameTextCache.set(scene.id, prior);
      return { text: prior.text, blocks: source.source, source: source.source };
    }
    let text;
    try {
      text = blocksText(source.blocks);
    } catch (error) {
      if (error?.code === 'NAME_INDEX_LIMIT')
        return { text: null, blocks: source.source, source: source.source, unavailable: true };
      throw error;
    }
    const bytes = new TextEncoder().encode(text).byteLength;
    if (typeof scene?.id === 'string') {
      const old = nameTextCache.get(scene.id);
      if (old) {
        nameTextCacheBytes -= old.bytes;
        nameTextCache.delete(scene.id);
      }
      if (bytes <= 4 * 1024 * 1024) {
        nameTextCache.set(scene.id, { scene, source: source.source, text, bytes });
        nameTextCacheBytes += bytes;
        while (nameTextCache.size > MAX_NAME_TEXT_CACHE_SCENES || nameTextCacheBytes > MAX_NAME_TEXT_CACHE_BYTES) {
          const [id, entry] = nameTextCache.entries().next().value;
          nameTextCache.delete(id);
          nameTextCacheBytes -= entry.bytes;
        }
      }
    }
    return { text, blocks: source.source, source: source.source };
  }
  function nameConsistencyEnabled(owner = getProject()) {
    const settings = owner?.languageSettings ?? {},
      disabledCategories = Array.isArray(settings.disabledCategories) ? settings.disabledCategories : [],
      disabledRules = [
        ...(Array.isArray(settings.disabledRules) ? settings.disabledRules : []),
        ...(Array.isArray(settings.disabledRuleIds) ? settings.disabledRuleIds : []),
      ];
    return (
      supportedNameLanguages.has(owner?.language) &&
      settings.inlineChecks !== false &&
      !disabledCategories.some((value) => String(value).toUpperCase() === 'CONSISTENCY') &&
      !disabledRules.includes('DB-NAME-0001')
    );
  }
  function nameIndexCurrent(owner, epoch = nameIndex.epoch) {
    return (
      owner === getProject() &&
      nameIndex.owner === owner &&
      nameIndex.configurationId === configurationId &&
      nameIndex.epoch === epoch
    );
  }
  function invalidateNameTextCache(sceneId) {
    const previous = nameTextCache.get(sceneId);
    if (previous) {
      nameTextCache.delete(sceneId);
      nameTextCacheBytes -= previous.bytes;
    }
  }
  function armNameSceneFlush(owner, delay = 500, { resetTimer = true } = {}) {
    if (!nameIndexCurrent(owner)) return;
    if (nameIndex.timer && !resetTimer) return;
    clearTimeout(nameIndex.timer);
    const epoch = nameIndex.epoch;
    nameIndex.timer = setTimeout(() => {
      nameIndex.timer = undefined;
      void flushNameSceneUpdates(owner, epoch);
    }, delay);
  }
  function queueNameScene(owner, sceneId, scene) {
    if (!api?.nameIndex || !nameIndexCurrent(owner) || typeof sceneId !== 'string' || !sceneId) return;
    invalidateNameTextCache(sceneId);
    nameIndex.pendingScenes.set(sceneId, scene ?? null);
    nameIndex.projectRevision = getGeneration();
    nameIndex.status = 'pending';
    nameIndex.consistencyRevision =
      'pending:' +
      configurationId +
      ':' +
      nameIndex.projectRevision +
      ':' +
      nameIndex.indexVersion +
      ':' +
      nameIndex.epoch;
    nameHintsByScene.clear();
    armNameSceneFlush(owner);
  }
  function clearNameState({ resetWorker = true } = {}) {
    clearTimeout(nameIndex.timer);
    nameIndex.epoch++;
    requestedNameScene = undefined;
    nameHintsByScene.clear();
    nameTextCache.clear();
    nameTextCacheBytes = 0;
    nameIndex = {
      owner: undefined,
      projectId: '',
      configurationId: '',
      projectRevision: -1,
      indexVersion: 0,
      consistencyRevision: '',
      status: 'disabled',
      ready: false,
      pendingScenes: new Map(),
      indexedScenes: new Map(),
      structureRevision: -1,
      timer: undefined,
      flushing: false,
      epoch: nameIndex.epoch,
    };
    if (resetWorker) api?.nameIndex?.({ action: 'reset' }).catch(() => {});
  }
  function scheduleNameSceneUpdate(owner, scene) {
    if (!scene || typeof scene.id !== 'string') return;
    queueNameScene(owner, scene.id, scene);
  }
  function reconcileNameIndexStructure(owner) {
    if (!api?.nameIndex || !nameIndexCurrent(owner)) return;
    const revision = getGeneration();
    if (nameIndex.structureRevision === revision) return;
    const liveIds = new Set();
    for (const chapter of owner.chapters || []) {
      const scenes = chapter.scenes || [],
        chapterSource = scenes.length === 1 ? (chapter.blocks ?? scenes[0]?.blocks) : undefined;
      for (const scene of scenes) {
        if (typeof scene?.id !== 'string') continue;
        liveIds.add(scene.id);
        const source = scenes.length === 1 ? chapterSource : scene.blocks,
          indexed = nameIndex.indexedScenes.get(scene.id);
        if (
          !nameIndex.pendingScenes.has(scene.id) &&
          (!indexed || indexed.scene !== scene || indexed.blocks !== source)
        )
          queueNameScene(owner, scene.id, scene);
      }
    }
    for (const [sceneId] of nameIndex.indexedScenes) {
      if (!liveIds.has(sceneId) && !nameIndex.pendingScenes.has(sceneId)) queueNameScene(owner, sceneId, null);
    }
    nameIndex.structureRevision = revision;
  }
  async function flushNameSceneUpdates(owner, epoch) {
    if (!nameIndexCurrent(owner, epoch) || !nameIndex.ready || nameIndex.flushing) return;
    nameIndex.flushing = true;
    const revision = getGeneration();
    try {
      const sceneLookup = nameIndex.pendingScenes.size > 1 ? projectSceneLookup(owner) : undefined;
      while (nameIndex.pendingScenes.size && nameIndexCurrent(owner, epoch) && getGeneration() === revision) {
        const [sceneId] = nameIndex.pendingScenes.entries().next().value;
        nameIndex.pendingScenes.delete(sceneId);
        const indexed = sceneLookup?.get(sceneId),
          scene = sceneLookup ? indexed?.scene : sceneById(owner, sceneId),
          remove = !scene;
        if (remove && !nameIndex.indexedScenes.has(sceneId)) continue;
        const source = remove ? null : nameText(owner, scene, indexed?.source),
          indexVersion = nameIndex.indexVersion + 1;
        if (source && (source.text === null || new TextEncoder().encode(source.text).byteLength > 4 * 1024 * 1024)) {
          nameIndex.status = 'unavailable';
          return;
        }
        nameIndex.projectRevision = revision;
        nameIndex.indexVersion = indexVersion;
        nameIndex.status = 'pending';
        nameIndex.consistencyRevision =
          'pending:' + configurationId + ':' + revision + ':' + indexVersion + ':' + epoch;
        nameHintsByScene.clear();
        try {
          await api.nameIndex({
            action: remove ? 'remove' : 'update',
            projectId: owner.id,
            configurationId,
            projectRevision: revision,
            indexVersion,
            sceneId,
            ...(remove ? {} : { text: source.text, revision }),
          });
        } catch (error) {
          if (nameIndexCurrent(owner, epoch)) {
            nameIndex.status = 'unavailable';
            nameIndex.consistencyRevision =
              'unavailable:' +
              configurationId +
              ':' +
              revision +
              ':' +
              indexVersion +
              ':' +
              String(error?.code ?? 'NAME_INDEX_FAILED');
          }
          return;
        }
        if (!nameIndexCurrent(owner, epoch) || getGeneration() !== revision) return;
        if (remove) nameIndex.indexedScenes.delete(sceneId);
        else nameIndex.indexedScenes.set(sceneId, { scene, blocks: source.blocks });
        nameIndex.structureRevision = revision;
      }
    } finally {
      nameIndex.flushing = false;
      if (nameIndexCurrent(owner, epoch)) requestVisibleNameHints();
      if (nameIndexCurrent(owner, epoch) && nameIndex.pendingScenes.size && !nameIndex.timer)
        armNameSceneFlush(owner, 0, { resetTimer: false });
    }
  }
  // W6-Stressfix F1: only defined optional world fields (kind, plural, forms) are sent. An undefined value is not JSON data, and the utility protocol refuses the whole name-index request for it.
  function nameWorldEntry(entry) {
    const result = { title: entry.title, aliases: entry.aliases ?? '' };
    for (const key of ['kind', 'plural', 'forms']) if (entry[key] !== undefined) result[key] = entry[key];
    return result;
  }
  async function initializeNameIndex(owner, configuration, version) {
    if (!api?.nameIndex || owner !== getProject() || configuration !== configurationId || version !== configVersion)
      return;
    clearNameState();
    const revision = getGeneration(),
      scenes = projectSceneRows(owner);
    if (!nameConsistencyEnabled(owner)) {
      nameIndex = {
        ...nameIndex,
        owner,
        projectId: owner.id,
        configurationId: configuration,
        projectRevision: revision,
        status: 'disabled',
        ready: true,
        structureRevision: revision,
      };
      return;
    }
    if (scenes.length > 10_000) {
      nameIndex = {
        ...nameIndex,
        owner,
        projectId: owner.id,
        configurationId: configuration,
        projectRevision: revision,
        status: 'unavailable',
        ready: true,
        structureRevision: revision,
      };
      return;
    }
    const rows = [],
      knownWords = {
        world: getWorld().map(nameWorldEntry),
        projectWords: [
          ...(owner.personalWords ?? []),
          ...(owner.dictionaries ?? []).flatMap((dictionary) => dictionary.words ?? []),
        ],
        personalWords,
      };
    nameIndex = {
      ...nameIndex,
      owner,
      projectId: owner.id,
      configurationId: configuration,
      projectRevision: revision,
      indexVersion: 0,
      status: 'pending',
      ready: false,
      pendingScenes: new Map(),
      indexedScenes: new Map(),
      structureRevision: revision,
      flushing: false,
    };
    const epoch = nameIndex.epoch;
    let bytes = 0;
    try {
      for (const row of scenes) {
        const source = nameText(owner, row.scene, row.source);
        if (source.unavailable || source.text === null) throw Error('Name index document exceeds bounds');
        const size = new TextEncoder().encode(source.text).byteLength;
        bytes += size;
        if (bytes > 20 * 1024 * 1024 || size > 4 * 1024 * 1024) throw Error('Name index manuscript exceeds bounds');
        rows.push({ ...row, text: source.text, blocks: source.blocks });
      }
      const begin = {
        action: 'begin',
        projectId: owner.id,
        configurationId: configuration,
        projectRevision: revision,
        indexVersion: 0,
        language: owner.language,
        documentCount: rows.length,
        knownWords,
        approvedNamePairs: owner.approvedNamePairs ?? [],
      };
      if (new TextEncoder().encode(JSON.stringify(begin)).byteLength > 2_500_000)
        throw Error('Name index lexicon too large');
      await api.nameIndex(begin);
      for (const row of rows) {
        if (owner !== getProject() || version !== configVersion || epoch !== nameIndex.epoch) return;
        await api.nameIndex({
          action: 'document',
          projectId: owner.id,
          configurationId: configuration,
          projectRevision: revision,
          indexVersion: 0,
          sceneId: row.scene.id,
          text: row.text,
          revision,
        });
      }
      if (owner !== getProject() || version !== configVersion || epoch !== nameIndex.epoch) return;
      const indexVersion = 1;
      nameIndex.indexVersion = indexVersion;
      await api.nameIndex({
        action: 'commit',
        projectId: owner.id,
        configurationId: configuration,
        projectRevision: revision,
        indexVersion,
      });
      nameIndex.indexedScenes = new Map(rows.map((row) => [row.scene.id, { scene: row.scene, blocks: row.blocks }]));
      nameIndex.status = 'pending';
      nameIndex.ready = true;
      nameIndex.consistencyRevision = 'pending:' + configuration + ':' + revision + ':' + indexVersion;
      nameIndex.structureRevision = revision;
      if (getGeneration() !== revision) {
        for (const chapter of owner.chapters || [])
          for (const scene of chapter.scenes || [])
            if (typeof scene?.id === 'string') queueNameScene(owner, scene.id, scene);
        reconcileNameIndexStructure(owner);
      } else reconcileNameIndexStructure(owner);
      if (nameIndex.pendingScenes.size) armNameSceneFlush(owner, 0);
      else requestVisibleNameHints();
    } catch {
      if (owner === getProject() && version === configVersion && epoch === nameIndex.epoch)
        nameIndex.status = 'unavailable';
    }
  }
  function adoptSceneNameHints(result, owner, sourceScene, sceneSource, projectRevision, indexVersion, token) {
    if (!sourceScene || !sceneSource || sceneSource.text === null || !result?.consistencyRevision ||
        !nameConsistencyEnabled(owner) || owner !== getProject() || nameIndex.owner !== owner ||
        configurationId !== token || configuredVersion !== configVersion || projectRevision !== getGeneration() ||
        nameIndex.projectRevision !== projectRevision || nameIndex.indexVersion !== indexVersion) return;
    const sceneId = sourceScene.id;
    const previous = nameHintsByScene.get(sceneId);
    if (nameIndex.status === 'ok') {
      if (result.providerStatus?.nameConsistency === 'pending') return;
      if (previous && nameIndex.consistencyRevision === result.consistencyRevision &&
          previous.every(hit => hit.scene === sourceScene && hit.blocks === sceneSource.blocks)) return;
    }
    nameIndex.consistencyRevision = result.consistencyRevision;
    nameIndex.status = result.providerStatus?.nameConsistency ?? nameIndex.status;
    if (Array.isArray(result.nameHints)) {
      const hits = result.nameHints.slice(0, 2000).flatMap((issue) => {
        const startOffset = issue.startOffset,
          endOffset = issue.endOffset,
          expected = issue.expected;
        if (
          !Number.isSafeInteger(startOffset) ||
          !Number.isSafeInteger(endOffset) ||
          startOffset < 0 ||
          endOffset <= startOffset ||
          typeof expected !== 'string' ||
          sceneSource.text.slice(startOffset, endOffset) !== expected
        )
          return [];
        const replacements = (issue.replacements || [])
          .map((row) => (typeof row === 'string' ? row : row?.value))
          .filter((value) => typeof value === 'string' && value.length > 0 && value.length <= 100)
          .slice(0, 4)
          .map((value) => ({ value }));
        const replacement = replacements[0]?.value ?? null,
          groupId = String(issue.groupId ?? '').slice(0, 100),
          pairId = `${groupId}:${expected}:${replacement ?? ''}`.slice(0, 300);
        const id = `${owner.id}:${sceneId}:${result.consistencyRevision}:${startOffset}:${endOffset}:${expected}`;
        return [
          {
            id,
            ruleId: 'DB-NAME-0001',
            category: 'CONSISTENCY',
            severity: issue.severity,
            message: String(issue.message ?? '').slice(0, 500),
            shortMessage: String(issue.shortMessage ?? issue.message ?? '').slice(0, 160),
            startOffset,
            endOffset,
            expected,
            variant: expected,
            replacements,
            replacement,
            groupId,
            pairId,
            sceneId,
            projectId: owner.id,
            projectRevision,
            indexVersion,
            consistencyRevision: result.consistencyRevision,
            configurationId: token,
            configurationVersion: configVersion,
            language: owner.language,
            projectIdentity: owner,
            scene: sourceScene,
            blocks: sceneSource.blocks,
            sceneRevision: sceneSource.blocks,
          },
        ];
      });
      nameHintsByScene.set(sceneId, hits);
      if (previous?.length || hits.length) onNameHintsChanged?.(sceneId);
    }
  }

  let requestedNameScene;
  function requestVisibleNameHints() {
    const owner = nameIndex.owner, scene = getScene?.();
    if (!onNameHintsChanged || !api?.nameIndex || !owner || owner !== getProject() || !scene ||
        !nameIndex.ready || !nameConsistencyEnabled(owner) || !nameIndex.indexedScenes.has(scene.id) ||
        nameIndex.projectRevision !== getGeneration() || nameIndex.pendingScenes.size || nameIndex.flushing) return;
    const version = nameIndex.indexVersion, revision = nameIndex.projectRevision, token = configurationId;
    const request = { owner, scene, version, revision, token };
    if (requestedNameScene && Object.keys(request).every(key => requestedNameScene[key] === request[key])) return;
    requestedNameScene = request;
    const indexEpoch = nameIndex.epoch;
    void api.nameIndex({ action: 'check', projectId: owner.id, configurationId: token, projectRevision: revision,
      indexVersion: version, sceneId: scene.id }).then(result => {
      if (requestedNameScene !== request) return;
      if (result?.status !== 'ok') { requestedNameScene = undefined; return; }
      if (scene !== getScene() ||
          owner !== getProject() || nameIndex.epoch !== indexEpoch || nameIndex.projectRevision !== revision ||
          nameIndex.indexVersion !== version) return;
      adoptSceneNameHints({ nameHints: result.issues, consistencyRevision: result.consistencyRevision,
        providerStatus: { nameConsistency: result.status } }, owner, scene, nameText(owner, scene), revision, version, token);
    }).catch(() => { if (requestedNameScene === request) requestedNameScene = undefined; });
  }

  function hintRecordCurrent(hit) {
    const owner = getProject();
    if (
      !nameConsistencyEnabled(owner) ||
      !hit ||
      nameIndex.owner !== owner ||
      hit.projectIdentity !== owner ||
      hit.projectId !== owner?.id ||
      hit.projectRevision !== getGeneration() ||
      hit.configurationId !== configurationId ||
      hit.configurationVersion !== configVersion ||
      nameIndex.configurationId !== configurationId ||
      nameIndex.projectRevision !== hit.projectRevision ||
      nameIndex.indexVersion !== hit.indexVersion ||
      nameIndex.consistencyRevision !== hit.consistencyRevision
    )
      return false;
    const scene = sceneById(owner, hit.sceneId);
    if (!scene || scene !== hit.scene) return false;
    const source = nameText(owner, scene);
    return (
      source.text !== null &&
      source.blocks === hit.blocks &&
      source.text.slice(hit.startOffset, hit.endOffset) === hit.expected
    );
  }
  function getNameHints(sceneId) {
    const hints = nameHintsByScene.get(sceneId) || [];
    return hints.filter(hintRecordCurrent);
  }
  function nameHintsAt(sceneId, offset) {
    if (!Number.isSafeInteger(offset) || offset < 0) return [];
    return getNameHints(sceneId).filter((hit) => hit.startOffset <= offset && offset < hit.endOffset);
  }
  function isCurrentNameHint(hit) {
    return hintRecordCurrent(hit) && getNameHints(hit.sceneId).includes(hit);
  }
  function validEditEvidence(evidence, owner = getProject()) {
    return (
      !!evidence &&
      typeof evidence.sceneId === 'string' &&
      !!evidence.scene &&
      sceneById(owner, evidence.sceneId) === evidence.scene &&
      evidence.scene.blocks === evidence.afterBlocks &&
      Array.isArray(evidence.beforeBlocks) &&
      Array.isArray(evidence.afterBlocks) &&
      typeof evidence.beforeText === 'string' &&
      typeof evidence.afterText === 'string'
    );
  }
  function clearInlineState(sceneId, { preserveVisual = false } = {}) {
    invalidateInlineSceneCache(inlineFindings, sceneId);
    invalidateInlineSceneCache(highlights, sceneId);
    if (!preserveVisual) {
      if (typeof sceneId === 'string' && sceneId) retainedVisuals.delete(sceneId);
      else retainedVisuals.clear();
    }
    paint();
  }
  function invalidate() {
    configVersion++;
    configuredVersion = -1;
    ownerState = { configurationRevision: null, utilityIncarnation: null, providerRevision: null };
    abortInline();
    clearInlineState();
    clearNameState();
    const owner = getProject(),
      ownerToken = paragraphOwnerToken(owner);
    if (ownerToken) paragraphWorker?.invalidate({ ownerToken }).catch(() => {});
    onInvalidate?.({ owner, configurationVersion: configVersion });
  }
  async function configure() {
    if (!supportsInline) return false;
    if (api) await status;
    const owner = getProject(),
      version = configVersion;
    if (!owner) return false;
    if (configuredOwner === owner && configuredVersion === version) return configurationId;
    if (configurationPromise) await configurationPromise;
    if (configuredOwner === owner && configuredVersion === version) return configurationId;
    clearInlineState();
    const nextId = crypto.randomUUID();
    configurationPromise = (async () => {
      if (api) {
        const settings = owner.languageSettings ?? {
          profile: 'FICTION',
          advancedGrammar: true,
          orthosGrammar: true,
          fantasyLexicon: true,
          styleChecks: true,
          fictionChecks: true,
          inlineChecks: true,
          disabledRules: [],
          ignoredIssues: [],
        };
        const lexicons = {
          projectId: owner.id,
          approvedNamePairs: owner.approvedNamePairs ?? [],
          world: getWorld().map((entry) => ({
            title: entry.title,
            aliases: entry.aliases ?? '',
            category: entry.category,
            kind: entry.kind,
            plural: entry.plural,
            forms: entry.forms,
          })),
          projectWords: [
            ...(owner.personalWords ?? []),
            ...(owner.dictionaries ?? []).flatMap((dictionary) => dictionary.words),
          ],
          personalWords,
        };
        const data = await background.run('serialize', { settings, lexicons });
        if (owner !== getProject() || version !== configVersion)
          throw Error(tr('Prüfeinstellungen wurden geändert.', 'Checking settings changed.'));
        const configured = await api.configure({ configurationId: nextId, data });
        // PG-5: Konfigurationsrevision und Laufzeitkennung des Hintergrundprozesses gehören zum Eigentümer (CONTEXT-DATENVERTRAG §1.4).
        ownerState = {
          configurationRevision:
            typeof configured?.configurationRevision === 'string' ? configured.configurationRevision : null,
          utilityIncarnation: typeof configured?.utilityIncarnation === 'string' ? configured.utilityIncarnation : null,
          providerRevision: null,
        };
      } else if (owner !== getProject() || version !== configVersion)
        throw Error(tr('Prüfeinstellungen wurden geändert.', 'Checking settings changed.'));
      configurationId = nextId;
      configuredOwner = owner;
      configuredVersion = version;
      nameIndexPromise = initializeNameIndex(owner, nextId, version);
    })();
    try {
      await configurationPromise;
      return configurationId;
    } finally {
      configurationPromise = undefined;
    }
  }
  // checkScope (Teil 2): undefined = all rules; 'inline' = live check; 'review' = F7 section check; 'style' = F7 scene style pass.
  // styleSession (W6-Nacharbeit-3, checkScope 'style' only): { id, index, count, totalUnits } of an F7 scene sent in pieces.
  async function check(
    text,
    {
      sceneId,
      revision,
      signal,
      legacy = false,
      onProgress,
      offset = 0,
      isLast = true,
      skipNameStructureReconcile = false,
      checkScope,
      styleSession,
      sourceIdentity,
      redeStart = null,
      lineStart = true,
      oldSpellingEvidence: sceneOldSpelling = null,
    } = {}
  ) {
    const token = await configure();
    if (!token) return null;
    // PG-5: Quellidentität der Anfrage; der Aufrufer übergibt die Identität, die zum gelesenen Text gehört.
    const requestIdentity = sourceIdentity ?? identityOf(getProject(), sceneById(getProject(), sceneId));
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const owner = getProject();
    if (!skipNameStructureReconcile) reconcileNameIndexStructure(owner);
    const projectRevision = Number.isSafeInteger(revision) ? revision : getGeneration(),
      indexVersion = nameIndex.indexVersion,
      sourceScene = sceneById(owner, sceneId),
      sceneSource = sourceScene ? nameText(owner, sourceScene) : null;
    if (browserMode) {
      if (typeof fetcher !== 'function') return null;
      const id = crypto.randomUUID(),
        body = {
          sessionId: getSession(),
          projectId: owner.id,
          version: getVersion(),
          configurationId: token,
          projectRevision,
          language: owner.language,
          settings: owner.languageSettings ?? {},
          checkScope,
          ...(styleSession ? { styleSession } : {}),
          ...(requestIdentity ? { sourceIdentity: requestIdentity } : {}),
          jobs: [{ id, sceneId, text, offset, coreStart: 0, coreEnd: text.length }],
        };
      const response = await fetcher('/api/language/paragraph-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
      let payload;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) throw Error(String(payload?.error ?? 'Language check unavailable.').slice(0, 500));
      if (
        owner !== getProject() ||
        projectRevision !== getGeneration() ||
        configuredOwner !== owner ||
        configuredVersion !== configVersion ||
        configurationId !== token ||
        payload?.sessionId !== getSession() ||
        payload?.projectId !== owner.id ||
        payload?.version !== getVersion() ||
        payload?.configurationId !== token ||
        payload?.projectRevision !== projectRevision
      )
        return null;
      adoptRemoteOwner(payload);
      const row = payload.jobs?.find((item) => item?.jobId === id);
      const issueTransport = checkScope === 'style' ? sanitizeStyleIssueTransport(row?.issueTransport) : undefined;
      return row?.status === 'ok'
        ? {
            issues: Array.isArray(row.issues) ? row.issues : [],
            providerStatus: mergeProviderStatus({}, row.providerStatus),
            ...(issueTransport ? { issueTransport } : {}),
            ...(row.pending === true ? { styleSession: { pending: true } } : {}),
          }
        : null;
    }
    const id = crypto.randomUUID();
    active.add(id);
    const cancel = () => api.cancel(id).catch(() => {});
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const result = await api.check({
        id,
        text,
        sceneId,
        revision,
        language: owner.language,
        configurationId: token,
        legacy,
        offset,
        isLast,
        checkScope,
        ...(redeStart ? { redeStart } : {}), // R2L-b: Rede-Zustand am Anfang des Fensters (null = Fenster beginnt außerhalb der Rede)
        ...(lineStart ? {} : { lineStart: false }), // GENRE: false = das Fenster beginnt mitten in einer Zeile des Szenentexts
        ...(sceneOldSpelling ? { oldSpellingEvidence: sceneOldSpelling } : {}), // DETERMINISMUS: Epochenevidenz der ganzen Szene (ohne Angabe gilt die des Fensters)
        projectId: owner.id,
        projectRevision,
        indexVersion,
        ...(styleSession ? { styleSession } : {}),
        ...(requestIdentity ? { sourceIdentity: requestIdentity } : {}),
        ...(ownerState.configurationRevision !== null && ownerState.utilityIncarnation !== null
          ? {
              configurationRevision: ownerState.configurationRevision,
              utilityIncarnation: ownerState.utilityIncarnation,
            }
          : {}),
      });
      if (checkScope !== 'style')
        adoptSceneNameHints(result, owner, sourceScene, sceneSource, projectRevision, indexVersion, token);
      return checkScope === 'style' ? safeStyleCheckResult(result) : result;
    } finally {
      active.delete(id);
      signal?.removeEventListener('abort', cancel);
    }
  }
  // checkScope is passed per call only; the shared helper never sets a default (F7 review and live batches both use it).
  async function checkParagraphJobs(
    jobs,
    { sceneId, revision, signal, checkScope, styleSession, sourceIdentity, sceneText } = {}
  ) {
    if (browserMode) {
      const token = await configure();
      if (!token || signal?.aborted) return [];
      const owner = getProject(),
        body = {
          sessionId: getSession(),
          projectId: owner.id,
          version: getVersion(),
          configurationId: token,
          projectRevision: revision,
          language: owner.language,
          settings: owner.languageSettings ?? {},
          checkScope,
          ...(styleSession ? { styleSession } : {}),
          ...(sourceIdentity ? { sourceIdentity } : {}),
          jobs: jobs.map((job) => ({
            id: job.id,
            sceneId,
            text: job.text,
            offset: job.offset,
            coreStart: job.coreStart,
            coreEnd: job.coreEnd,
          })),
        };
      const response = await fetcher('/api/language/paragraph-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
      let payload;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) throw Error(String(payload?.error ?? 'Language check unavailable.').slice(0, 500));
      if (
        owner !== getProject() ||
        revision !== getGeneration() ||
        configuredOwner !== owner ||
        configuredVersion !== configVersion ||
        configurationId !== token ||
        payload?.sessionId !== getSession() ||
        payload?.projectId !== owner.id ||
        payload?.version !== getVersion() ||
        payload?.configurationId !== token ||
        payload?.projectRevision !== revision
      )
        return [];
      adoptRemoteOwner(payload);
      const byId = new Map((Array.isArray(payload.jobs) ? payload.jobs : []).map((row) => [row?.jobId, row]));
      return jobs.map((job) => {
        const row = byId.get(job.id),
          issueTransport = checkScope === 'style' ? sanitizeStyleIssueTransport(row?.issueTransport) : undefined;
        return row?.status === 'ok'
          ? {
              jobId: job.id,
              status: 'ok',
              issues: Array.isArray(row.issues) ? row.issues : [],
              providerStatus: mergeProviderStatus({}, row.providerStatus),
              ...(issueTransport ? { issueTransport } : {}),
              ...(row.pending === true ? { pending: true } : {}),
            }
          : { jobId: job.id, status: 'unavailable', checked: false, issues: [], providerStatus: {} };
      });
    }
    return mapWithConcurrency(jobs, 4, async (job) => {
      const checked = await check(job.text, {
        sceneId,
        revision,
        signal,
        offset: job.offset,
        skipNameStructureReconcile: true,
        checkScope,
        sourceIdentity,
        ...(typeof sceneText === 'string'
          ? {
              // F8: a guard. A complete piece begins at a paragraph start, where the state is empty; a partial piece can begin inside a line.
              redeStart: redeStartAt(sceneText, job.offset),
              lineStart: windowStartsAtLine(sceneText, job.offset),
              oldSpellingEvidence: sceneEvidence(sceneText),
            }
          : {}),
      });
      const issueTransport = checkScope === 'style' ? sanitizeStyleIssueTransport(checked?.issueTransport) : undefined;
      return checked && Array.isArray(checked.issues)
        ? {
            jobId: job.id,
            status: 'ok',
            issues: checked.issues,
            providerStatus: checked.providerStatus,
            ...(issueTransport ? { issueTransport } : {}),
          }
        : { jobId: job.id, status: 'unavailable', checked: false, issues: [], providerStatus: checked?.providerStatus };
    });
  }
  // RK24-Nacharbeit R2: options.contextual===true lässt die Rede-Entscheidung weg (kein Wortlisten-Rückgriff dialogueOnlyWords); sie trifft danach spellContext je Textstelle.
  async function spellBatch(words, options) {
    if (!api && !browserMode) return null;
    const owner = getProject(),
      version = configVersion,
      revision = getGeneration();
    if (!owner) return null;
    const language = owner.language,
      fantasyEnabled = owner.languageSettings?.fantasyLexicon !== false;
    if (owner.languageSettings?.spelling === false)
      return { language, misspelled: [], policies: [], status: 'disabled' };
    const token = await configure();
    if (
      !token ||
      owner !== getProject() ||
      version !== configVersion ||
      revision !== getGeneration() ||
      configuredOwner !== owner ||
      configuredVersion !== version
    )
      return null;
    let dialogueOnlyWords = [];
    if (
      options?.contextual !== true &&
      language.startsWith('de-') &&
      owner.languageSettings?.dialectInDialogue === true &&
      api?.nameIndex
    ) {
      await nameIndexPromise.catch(() => {});
      if (owner !== getProject() || version !== configVersion || revision !== getGeneration()) return null;
      const normalizedWords = [
        ...new Set(
          (Array.isArray(words) ? words : [])
            .filter((word) => typeof word === 'string')
            .map((word) => stripWordFormatCharacters(word).normalize('NFC'))
        ),
      ];
      if (nameIndex.projectRevision === revision)
        for (let attempt = 0; attempt < 10; attempt++) {
          try {
            const dialogue = await api.nameIndex({
              action: 'dialogue-words',
              projectId: owner.id,
              configurationId: token,
              projectRevision: nameIndex.projectRevision,
              indexVersion: nameIndex.indexVersion,
              words: normalizedWords.slice(0, 5000),
            });
            if (dialogue?.status === 'ok') {
              dialogueOnlyWords = dialogue.dialogueOnlyWords ?? [];
              break;
            }
            if (dialogue?.status !== 'pending') break;
          } catch {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 100));
          if (owner !== getProject() || version !== configVersion || revision !== getGeneration()) return null;
        }
    }
    let result;
    if (browserMode) {
      const response = await fetcher('/api/spell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language, words }),
      });
      const payload = await response.json();
      if (!response.ok) throw Error(String(payload?.error ?? 'Spelling service unavailable.').slice(0, 500));
      result = payload;
    } else {
      result = await api.spellBatch({ configurationId: token, language, fantasyEnabled, words, dialogueOnlyWords });
    }
    if (
      owner !== getProject() ||
      version !== configVersion ||
      revision !== getGeneration() ||
      configuredOwner !== owner ||
      configuredVersion !== version ||
      configurationId !== token
    )
      return null;
    return result;
  }
  // RK24-Nacharbeit R2: Live-Rechtschreibung je Textstelle. Der Wortbefund (spellBatch) gilt für jede Stelle desselben Wortes; hier entscheidet
  // die Utility für die Absätze mit Treffern (lines: Absatzgrenzen aus 'spellingRanges') mit derselben Speller-Funktion wie der Volltext, wo ein
  // Wort kein Fehler ist (Rede, Adresse, Projektwortform). Rückgabe: flache Liste start,end,… ausgenommener Stellen in text; null bei veralteter Anfrage.
  // R2L: Absätze über SPELL_CONTEXT_UNITS gehen als Prüfstücke (Satzgrenzen, Rand, Rede-Zustand). Stellen, die nicht geprüft werden konnten,
  // bleiben beim Wortbefund (rot); ihre Zahl steht als nicht aufzählbare Eigenschaft kontextBegrenzt am Ergebnis (0, wenn alles geprüft wurde).
  async function spellContext({ text, lines, words, scenes }) {
    if (!api || typeof text !== 'string') return null;
    const owner = getProject(),
      version = configVersion,
      revision = getGeneration();
    if (!owner) return null;
    const language = owner.language,
      fantasyEnabled = owner.languageSettings?.fantasyLexicon !== false;
    const exempt = [];
    let limited = 0;
    const result = () =>
      Object.defineProperty(exempt, 'kontextBegrenzt', {
        value: limited,
        enumerable: false,
        configurable: true,
        writable: true,
      });
    if (
      !language.startsWith('de-') ||
      owner.languageSettings?.spelling === false ||
      !(lines?.count > 0) ||
      !Array.isArray(words) ||
      !words.length
    )
      return result();
    const token = await configure();
    if (
      !token ||
      owner !== getProject() ||
      version !== configVersion ||
      revision !== getGeneration() ||
      configuredOwner !== owner ||
      configuredVersion !== version
    )
      return null;
    const wordSet = new Set(words.filter((word) => typeof word === 'string').map((word) => stripWordFormatCharacters(word).normalize('NFC')));
    const tokens = createWordPattern();
    const hitsOf = (line) => {
      const hits = [];
      for (const match of line.matchAll(tokens)) {
        const word = stripWordFormatCharacters(match[0]).normalize('NFC');
        if (wordSet.has(word) && word.length <= 100) hits.push([match.index, match.index + match[0].length]);
      }
      return hits;
    };
    const pendingHits = () =>
      [...batch.values()].reduce((sum, entry) => sum + entry.targets.reduce((n, target) => n + target.hits, 0), 0);
    // speller-genre (A1): the epoch evidence of the scene of each line (scenes: [{ start, end, sceneId }] of a multi-scene editor text, from annotations.js);
    // without scenes the whole text is one scene. One request carries one value, so lines of scenes with another value start another request.
    const sceneSpans = (Array.isArray(scenes) ? scenes : []).filter(
      (span) => Number.isSafeInteger(span?.start) && Number.isSafeInteger(span?.end) && typeof span.sceneId === 'string'
    );
    const sceneCodes = new Map();
    const wholeCode = () => evidenceCode(sceneEvidence(text));
    const codeAt = (offset) => {
      const span = sceneSpans.find((item) => item.start <= offset && offset <= item.end);
      if (!span) return wholeCode();
      if (!sceneCodes.has(span.sceneId)) {
        const scene = owner.chapters
          ?.flatMap((chapter) => chapter.scenes ?? [])
          .find((item) => item.id === span.sceneId);
        sceneCodes.set(span.sceneId, scene ? evidenceCode(sceneEvidence(getSceneText(scene))) : wholeCode());
      }
      return sceneCodes.get(span.sceneId);
    };
    let batch = new Map(),
      batchCode = 0,
      units = 0,
      requests = 0,
      capped = false;
    const flush = async () => {
      if (!batch.size) return true;
      const entries = [...batch.values()],
        code = batchCode,
        batchWords = new Set();
      const entryHits = (entry) => entry.targets.reduce((n, target) => n + target.hits, 0);
      batch = new Map();
      units = 0;
      for (const entry of entries)
        for (const match of entry.text.matchAll(tokens)) {
          const word = stripWordFormatCharacters(match[0]).normalize('NFC');
          if (wordSet.has(word) && word.length <= 100) batchWords.add(word);
        }
      if (!batchWords.size) return true;
      if (batchWords.size > 5000) {
        limited += entries.reduce((n, entry) => n + entryHits(entry), 0);
        return true;
      }
      const states = entries.map((entry) => entry.state),
        lineStarts = entries.map((entry) => entry.lineStart !== false);
      const answer = await api.spellBatch({
        configurationId: token,
        language,
        fantasyEnabled,
        words: [...batchWords],
        contextLines: entries.map((entry) => entry.text),
        ...(states.some(Boolean) ? { contextStates: states } : {}),
        ...(lineStarts.every(Boolean) ? {} : { contextLineStarts: lineStarts }),
        // speller-genre (GEN-ALT): the epoch evidence of the whole scene, the same value for every piece and for F7 (sceneEvidence)
        contextOldSpelling: code,
      });
      if (
        owner !== getProject() ||
        version !== configVersion ||
        revision !== getGeneration() ||
        configuredOwner !== owner ||
        configuredVersion !== version ||
        configurationId !== token
      )
        return false;
      const rows = answer?.contextExempt;
      if (!Array.isArray(rows) || rows.length !== entries.length) {
        if (answer?.contextFailed === true || Array.isArray(rows))
          limited += entries.reduce((n, entry) => n + entryHits(entry), 0);
        return true;
      }
      entries.forEach((entry, index) => {
        const row = rows[index];
        if (!Array.isArray(row) || row.length % 2 !== 0) {
          limited += entryHits(entry);
          return;
        }
        for (const target of entry.targets)
          for (let i = 0; i < row.length; i += 2) {
            const a = row[i],
              b = row[i + 1];
            if (!(Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b > a)) continue;
            if (target.owned && !target.owned.has(a + ':' + b)) continue; // Prüfstück: nur das Urteil des zuständigen Stücks zählt
            exempt.push(target.start + a, target.start + b);
          }
      });
      return true;
    };
    for (let index = 0; index < lines.count; index++) {
      const start = lines.starts[index],
        end = lines.ends[index];
      if (!(end > start) || end > text.length) continue;
      const line = text.slice(start, end),
        hits = hitsOf(line);
      if (!hits.length) continue;
      const parts = [];
      if (line.length <= SPELL_CONTEXT_UNITS)
        parts.push({ text: line, state: null, start, owned: null, hits: hits.length, code: codeAt(start) });
      else {
        const built = buildSpellPieces(line, hits);
        limited += built.unbuilt.length;
        for (const piece of built.pieces)
          parts.push({
            text: line.slice(piece.start, piece.end),
            state: piece.redeStart,
            lineStart: piece.start === 0,
            start: start + piece.start,
            hits: piece.owned.length,
            owned: new Set(piece.owned.map(([from, to]) => from - piece.start + ':' + (to - piece.start))),
            code: codeAt(start),
          });
      }
      for (const part of parts) {
        if (capped) {
          limited += part.hits;
          continue;
        }
        const key =
          part.code +
          '\u0002' +
          (part.state ? part.state.ch + part.state.start : '') +
          (part.lineStart === false ? '\u0001' : '') +
          '\n' +
          part.text;
        if (batch.has(key)) {
          batch.get(key).targets.push(part);
          continue;
        }
        if (
          batch.size >= SPELL_CONTEXT_LINES ||
          units + part.text.length > SPELL_CONTEXT_UNITS ||
          (batch.size > 0 && part.code !== batchCode)
        ) {
          if (requests >= SPELL_CONTEXT_REQUESTS) {
            capped = true;
            limited += pendingHits() + part.hits;
            batch = new Map();
            units = 0;
            continue;
          }
          requests++;
          if (!(await flush())) return null;
        }
        batchCode = part.code;
        batch.set(key, { text: part.text, state: part.state, lineStart: part.lineStart !== false, targets: [part] });
        units += part.text.length;
      }
    }
    if (capped) limited += pendingHits();
    else if (requests >= SPELL_CONTEXT_REQUESTS && batch.size) limited += pendingHits();
    else if (!(await flush())) return null;
    return result();
  }
  async function review({ chapterId, sceneIds, signal, onProgress } = {}) {
    if (!api && !browserMode) return null;
    abortInline();
    let requestedScenes;
    if (sceneIds !== undefined) {
      if (
        !Array.isArray(sceneIds) ||
        sceneIds.length < 1 ||
        sceneIds.length > 2000 ||
        sceneIds.some((id) => typeof id !== 'string' || id.length < 1 || id.length > 200)
      )
        throw new TypeError('sceneIds');
      requestedScenes = new Set(sceneIds);
    }
    const owner = getProject(),
      revision = getGeneration(),
      reviewLanguage = owner.language,
      reviewConfiguration = configVersion,
      chapters = owner.chapters.filter(
        (chapter) =>
          (!chapterId || chapter.id === chapterId) &&
          (!requestedScenes || chapter.scenes.some((scene) => requestedScenes.has(scene.id)))
      ),
      snapshots = chapters.flatMap((chapter) =>
        chapter.scenes
          .filter((scene) => !requestedScenes || requestedScenes.has(scene.id))
          .map((scene) => ({
            chapter,
            scene,
            blocks: scene.blocks,
            text: getSceneText(scene),
            sourceIdentity: identityOf(owner, scene),
          }))
      );
    if (requestedScenes && snapshots.length !== requestedScenes.size)
      throw Error(
        tr(
          'Die ausgewählten Szenen wurden geändert. Bitte prüfe sie erneut.',
          'The selected scenes changed. Check them again.'
        )
      );
    const assertConfiguration = () => {
      if (owner !== getProject()) throw Error(tr('Das Projekt wurde gewechselt.', 'The project changed.'));
      if (owner.language !== reviewLanguage || configVersion !== reviewConfiguration)
        throw Error(tr('Prüfeinstellungen wurden geändert.', 'Checking settings changed.'));
      if (browserMode && revision !== getGeneration())
        throw Error(tr('Der Text wurde während der Prüfung geändert.', 'The text changed during the check.'));
    };
    const reports = new Map(
        chapters.map((chapter) => [chapter.id, { id: chapter.id, title: chapter.title, issues: [] }])
      ),
      flatStartByScene = new Map();
    let done = 0,
      total = 0,
      returned = 0,
      lowerBound = false;
    const skipped = new Set(),
      counts = { spelling: 0, formatting: 0, grammar: 0, style: 0 },
      sceneCounts = new Map(),
      providerStatus = {};
    for (const snapshot of snapshots) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      assertConfiguration();
      const { chapter, scene, blocks, text } = snapshot;
      const seen = new Set();
      // F7 visits cores in order. A wider dialogue edit can own an anchor
      // in the previous core while its period belongs to the current one.
      const dialogueDeletions = new Map();
      let flatStart = 0;
      for (const item of chapter.scenes) {
        if (item.id === scene.id) break;
        flatStart += item.blocks.length + 1;
      }
      flatStartByScene.set(scene.id, flatStart);
      const collectChunk = (chunk, result, isStyle = false) => {
        Object.assign(providerStatus, mergeProviderStatus(providerStatus, result?.providerStatus));
        if (scene.blocks !== blocks || !identityCurrent(snapshot.sourceIdentity, owner, scene)) {
          skipped.add(scene.id);
          return false;
        }
        const chunkItems = [];
        for (const raw of result?.issues ?? []) {
          // PG-5: Befund an die Quellidentität und den Konfigurationseigentümer dieser Prüfung binden (strikt).
          if (artificialStartCapitalization(raw, { text: chunk.text, offset: chunk.offset, sceneText: text })) continue;
          const issue = bindFindingToRequest(raw, {
            sourceIdentity: snapshot.sourceIdentity,
            owner: currentOwner(),
            strict: true,
          });
          if (!issue) continue;
          const startOffset = chunk.offset + issue.startOffset,
            endOffset = chunk.offset + issue.endOffset;
          // PG-5 (CONTEXT-DATENVERTRAG §2.5): Besitz nach der Ankerregel, auch für Anker am Textende.
          if (!ownsAnchor(chunk.offset + anchorOf(issue), chunk, text.length)) continue;
          recordProviderRevision(issue);
          const key = `${issue.ruleId}:${startOffset}:${endOffset}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const mapped = sceneIssueToReview(
            { ...issue, startOffset, endOffset },
            { chapter, scene, flatStart, text, blocks }
          );
          if (mapped) chunkItems.push(mapped);
        }
        for (const mapped of uniqueReviewSpacingEdits(chunkItems, dialogueDeletions)) {
          total++;
          counts[mapped.kind] = (counts[mapped.kind] ?? 0) + 1;
          const counted = sceneCounts.get(scene.id) ?? {
            total: 0,
            spelling: 0,
            formatting: 0,
            grammar: 0,
            style: 0,
            option: 0,
            hint: 0,
          };
          counted.total++;
          counted[mapped.kind]++;
          if (isProbableError(mapped)) {
            counts.probableErrors = (counts.probableErrors ?? 0) + 1;
            counted.probableErrors = (counted.probableErrors ?? 0) + 1;
          }
          sceneCounts.set(scene.id, counted);
          if (returned < 2000) {
            reports.get(chapter.id).issues.push(mapped);
            returned++;
          }
        }
        const omitted = isStyle ? (sanitizeStyleIssueTransport(result?.issueTransport)?.omittedIssues ?? 0) : 0;
        // W6-Stressfix F4: a check that returned its cap (engine 2,000; browser job 100) may have dropped findings, so the total is only a lower bound.
        if (
          (result?.issues?.length ?? 0) + omitted >=
          (browserMode && !isStyle ? BROWSER_MAX_ISSUES_PER_JOB : ENGINE_MAX_ISSUES_PER_CHECK)
        )
          lowerBound = true;
        if (omitted) {
          total += omitted;
          counts.style += omitted;
          const counted = sceneCounts.get(scene.id) ?? {
            total: 0,
            spelling: 0,
            formatting: 0,
            grammar: 0,
            style: 0,
            option: 0,
            hint: 0,
          };
          counted.total += omitted;
          counted.style += omitted;
          sceneCounts.set(scene.id, counted);
        }
        return true;
      };
      if (browserMode) {
        const chunks = [...languageChunks(text, { size: 9800, overlap: 500 })];
        for (let start = 0; start < chunks.length; start += 12) {
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          assertConfiguration();
          const group = chunks.slice(start, start + 12),
            jobs = group.map((chunk, index) => ({
              id: `review-${done}-${start + index}`,
              sceneId: scene.id,
              text: chunk.text,
              offset: chunk.offset,
              coreStart: 0,
              coreEnd: chunk.text.length,
            }));
          // PG-5 Runde 2 (P5-05): Die leere Szene bleibt ohne Prüfaufruf; ihr einziges Fenster ist leer.
          const results = text.length
            ? await checkParagraphJobs(jobs, {
                sceneId: scene.id,
                revision,
                signal,
                checkScope: 'review',
                sourceIdentity: snapshot.sourceIdentity,
                sceneText: text,
              })
            : group.map(() => ({ status: 'ok', issues: [] }));
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          assertConfiguration();
          if (results.length !== group.length || results.some((row) => row.status !== 'ok'))
            throw Error(
              tr(
                'Die Browserprüfung konnte nicht vollständig abgeschlossen werden. Starte sie erneut.',
                'The browser check could not complete. Run it again.'
              )
            );
          for (let index = 0; index < group.length; index++) if (!collectChunk(group[index], results[index])) break;
          if (skipped.has(scene.id)) break;
        }
      } else {
        let redePos = 0,
          redeNow = null;
        for (const chunk of languageChunks(text)) {
          // R2L-b: Jedes Fenster bekommt den Rede-Zustand an seinem Anfang aus dem einen linearen Lauf über die Szene (aufsteigend, in einem Durchgang).
          redeNow = redeZustandBei(text, chunk.offset, { von: redePos, zustand: redeNow });
          redePos = chunk.offset;
          // PG-5 Runde 2 (P5-05): Eine leere Szene hat ein leeres Fenster; sie wird ohne Prüfaufruf mit leerem Ergebnis übernommen.
          const result = chunk.text.length
            ? await check(chunk.text, {
                sceneId: scene.id,
                revision,
                signal,
                legacy: true,
                offset: chunk.offset,
                isLast: chunk.coreEnd === text.length,
                checkScope: 'review',
                sourceIdentity: snapshot.sourceIdentity,
                redeStart: redeStartFuer(redeNow, chunk.offset),
                lineStart: windowStartsAtLine(text, chunk.offset),
                oldSpellingEvidence: sceneEvidence(text),
              })
            : undefined;
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          assertConfiguration();
          if (!collectChunk(chunk, result)) break;
        }
      }
      // Teil 3: one whole-scene style pass (the five review-scope rules) so that a run which crosses a section boundary is judged
      // once over the scene. Runs in the utility process (desktop) or the browser language worker, never in the renderer's rules.
      // W6-Nacharbeit-3: a scene above one transport piece (500,000 units) is sent as one style session: the pieces go out in
      // order, the background process answers pending: true until the last piece and then evaluates the reassembled scene
      // once. That last answer carries every style finding of the scene with offsets from the scene start, so runs across a
      // piece boundary are counted once and in full. A new scene starts a new session (index 0), which replaces the old one.
      const pieces = skipped.has(scene.id) || !text.length ? [] : [...styleSegments(text)];
      const styleSessionId = pieces.length > 1 ? `style-${crypto.randomUUID()}` : undefined;
      for (let index = 0; index < pieces.length; index++) {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        assertConfiguration();
        const piece = pieces[index],
          last = index === pieces.length - 1;
        const styleSession = styleSessionId
          ? { id: styleSessionId, index, count: pieces.length, totalUnits: text.length }
          : undefined;
        const sceneChunk = {
          offset: 0,
          coreStart: 0,
          coreEnd: text.length,
          sceneCoreStart: 0,
          sceneCoreEnd: text.length,
        };
        let result;
        if (browserMode) {
          const [row] = await checkParagraphJobs(
            [
              {
                id: `style-${done}-${piece.offset}`,
                sceneId: scene.id,
                text: piece.text,
                offset: piece.offset,
                coreStart: 0,
                coreEnd: piece.text.length,
              },
            ],
            {
              sceneId: scene.id,
              revision,
              signal,
              checkScope: 'style',
              styleSession,
              sourceIdentity: snapshot.sourceIdentity,
            }
          );
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          assertConfiguration();
          if (!row || row.status !== 'ok' || (row.pending === true) === last)
            throw Error(
              tr(
                'Die Browserprüfung konnte nicht vollständig abgeschlossen werden. Starte sie erneut.',
                'The browser check could not complete. Run it again.'
              )
            );
          result = row;
        } else {
          result = await check(piece.text, {
            sceneId: scene.id,
            revision,
            signal,
            offset: piece.offset,
            checkScope: 'style',
            styleSession,
            sourceIdentity: snapshot.sourceIdentity,
          });
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          assertConfiguration();
          if (result && (result.styleSession?.pending === true) === last)
            throw Error(
              tr(
                'Die Stilprüfung der Szene konnte nicht abgeschlossen werden. Starte sie erneut.',
                'The style check of the scene could not complete. Run it again.'
              )
            );
        }
        if (scene.blocks !== blocks) {
          skipped.add(scene.id);
          break;
        }
        if (!last) {
          if (!result) break;
          continue;
        }
        collectChunk(sceneChunk, result, true);
      }
      done++;
      onProgress?.({
        done,
        total: snapshots.length,
        issues: total,
        sceneId: scene.id,
        chapterTitle: chapter.title,
        sceneTitle: scene.title,
      });
    }
    const byScene = new Map(snapshots.map((row) => [row.scene.id, row]));
    assertConfiguration();
    const liveScenes = requestedScenes
      ? null
      : new Set(owner.chapters.flatMap((chapter) => chapter.scenes.map((scene) => scene.id)));
    for (const snapshot of snapshots)
      if (
        snapshot.scene.blocks !== snapshot.blocks ||
        (requestedScenes
          ? !owner.chapters.includes(snapshot.chapter) || !snapshot.chapter.scenes.includes(snapshot.scene)
          : !liveScenes.has(snapshot.scene.id))
      ) {
        skipped.add(snapshot.scene.id);
        const count = sceneCounts.get(snapshot.scene.id);
        if (count) {
          total -= count.total;
          for (const key of Object.keys(counts)) counts[key] -= count[key] ?? 0;
        }
      }
    for (const report of reports.values()) {
      report.issues = report.issues
        .filter((issue) => {
          const row = byScene.get(issue.sceneId);
          return row && row.scene.blocks === row.blocks && flatStartByScene.has(issue.sceneId);
        })
        .map((issue) => ({ ...issue, blockIndex: flatStartByScene.get(issue.sceneId) + issue.sceneBlockIndex }));
    }
    returned = [...reports.values()].reduce((sum, report) => sum + report.issues.length, 0);
    const diagnostics = languageProviderDiagnostics(providerStatus);
    return {
      chapters: [...reports.values()],
      providerStatus,
      diagnostics,
      summary: {
        totalIssues: total,
        returnedIssues: returned,
        ...counts,
        truncated: total > returned,
        omittedIssues: total - returned,
        skippedScenes: skipped.size,
        ...(lowerBound ? { totalIsLowerBound: true } : {}),
      },
    };
  }
  function abortInline() {
    clearTimeout(timer);
    inlineEpoch++;
    inlineController?.abort();
    inlineController = undefined;
    if (paragraphWorkerBatchId !== undefined) {
      paragraphWorker?.cancel(paragraphWorkerBatchId).catch(() => {});
      paragraphWorkerBatchId = undefined;
    }
  }
  function inlineRecordCurrent(record) {
    const owner = getProject(),
      scene = record?.scene;
    return (
      record?.revision === getGeneration() &&
      isInlineRecordCurrent(record, {
        projectIdentity: owner,
        projectId: owner?.id,
        scene,
        blocks: scene?.blocks,
        sceneRevision: scene?.blocks,
        revision: getGeneration(),
        language: owner?.language,
        configurationId,
        configurationVersion: configVersion,
      }) &&
      configuredOwner === owner &&
      configuredVersion === configVersion
    );
  }
  function blockForRange(root, range) {
    const node = range?.startContainer,
      element = node?.nodeType === 1 ? node : node?.parentElement;
    const block = element?.closest?.('p,li,blockquote,h1,h2,h3,h4,h5,h6,div');
    return block && block !== root && root?.contains?.(block) ? block : undefined;
  }
  function boundedTextLength(root, budget) {
    const stack = [{ node: root, index: 0 }];
    let length = 0,
      visited = 0;
    while (stack.length) {
      const frame = stack.at(-1),
        children = frame.node?.childNodes;
      if (!children || frame.index >= children.length) {
        stack.pop();
        continue;
      }
      if (++visited > MAX_INLINE_VISUAL_CONTEXT_NODES || !budget || --budget.nodesRemaining < 0) return undefined;
      const child = children[frame.index++];
      if (child?.nodeType === Node.TEXT_NODE) {
        length += String(child.data ?? '').length;
        if (length > MAX_INLINE_VISUAL_CONTEXT_LENGTH) return undefined;
      } else if (child?.childNodes?.length) stack.push({ node: child, index: 0 });
    }
    return length;
  }
  function contextTextForElement(element, cache, budget) {
    if (!element) return undefined;
    if (cache?.has(element)) return cache.get(element);
    let text;
    const length = boundedTextLength(element, budget);
    if (length !== undefined && budget && length <= budget.remaining) {
      budget.remaining -= length;
      try {
        text = editorMapping(element).text;
        if (text.length > MAX_INLINE_VISUAL_CONTEXT_LENGTH) text = undefined;
      } catch {}
    }
    cache?.set(element, text);
    return text;
  }
  function cachedContextRangeText(span, root, cache, budget) {
    let values = cache.get(span.contextElement);
    if (!values) {
      values = new Map();
      cache.set(span.contextElement, values);
    }
    if (values.has(span.contextText)) return values.get(span.contextText);
    const value = safeRangeText(
      root,
      span.contextRange,
      MAX_INLINE_VISUAL_CONTEXT_LENGTH,
      MAX_INLINE_VISUAL_CONTEXT_NODES,
      budget
    );
    values.set(span.contextText, value === span.contextText ? value : undefined);
    return value === span.contextText ? value : undefined;
  }
  function visualSpanCurrent(span, root, cache, rangeCache, budget, rangeBudget) {
    if (
      !span?.range ||
      span.range.collapsed ||
      !span.contextRange ||
      !span.contextElement ||
      !root?.isConnected ||
      !editor?.contains?.(root) ||
      !root.contains(span.range.startContainer) ||
      !root.contains(span.range.endContainer) ||
      !root.contains(span.contextRange.startContainer) ||
      !root.contains(span.contextRange.endContainer) ||
      !root.contains(span.contextElement) ||
      !span.contextElement.isConnected
    )
      return false;
    const text = safeRangeText(root, span.range, MAX_INLINE_RANGE_LENGTH, MAX_INLINE_VISUAL_CONTEXT_NODES, rangeBudget);
    const context = cachedContextRangeText(span, root, rangeCache, rangeBudget),
      contextText = contextTextForElement(span.contextElement, cache, budget);
    return grammarVisualStillSafe({
      span: text,
      expected: span.expected,
      context,
      expectedContext: span.contextText,
      blockContext: contextText,
      expectedBlockContext: span.contextText,
    });
  }
  function captureRetainedVisual(sceneId, evidence, owner) {
    if (
      !supportsInline ||
      owner?.languageSettings?.inlineChecks === false ||
      !validEditEvidence(evidence, owner) ||
      evidence.sceneId !== sceneId
    )
      return false;
    if (/composition/i.test(String(evidence.inputType || ''))) return false;
    const current = highlights.get(sceneId),
      prior = retainedVisuals.get(sceneId),
      source = current || prior;
    if (
      !source ||
      source.projectIdentity !== owner ||
      source.projectId !== owner.id ||
      source.scene !== evidence.scene ||
      source.blocks !== evidence.beforeBlocks ||
      source.language !== owner.language ||
      source.configurationId !== configurationId ||
      source.configurationVersion !== configVersion ||
      configuredOwner !== owner ||
      configuredVersion !== configVersion ||
      !source.root?.isConnected ||
      !editor?.contains?.(source.root)
    )
      return false;
    const cache = new Map(),
      rangeCache = new Map(),
      budget = { remaining: MAX_INLINE_VISUAL_CONTEXT_TOTAL, nodesRemaining: 2048 },
      rangeBudget = { remaining: 4096 },
      spans = [];
    for (const span of source.visualSpans || []) {
      if (visualSpanCurrent(span, source.root, cache, rangeCache, budget, rangeBudget)) spans.push(span);
    }
    if (!spans.length) {
      retainedVisuals.delete(sceneId);
      return false;
    }
    retainedVisuals.delete(sceneId);
    retainedVisuals.set(sceneId, {
      projectIdentity: owner,
      projectId: owner.id,
      scene: source.scene,
      sceneId,
      blocks: evidence.afterBlocks,
      language: owner.language,
      configurationId,
      configurationVersion: configVersion,
      root: source.root,
      writingMode: owner.writingMode,
      visualSpans: spans,
    });
    while (retainedVisuals.size > MAX_INLINE_SCENES) retainedVisuals.delete(retainedVisuals.keys().next().value);
    return true;
  }
  function retainedVisualCurrent(record) {
    const owner = getProject(),
      scene = record?.scene;
    if (
      !record ||
      record.projectIdentity !== owner ||
      record.projectId !== owner?.id ||
      sceneById(owner, record.sceneId) !== scene ||
      scene?.blocks !== record.blocks ||
      record.language !== owner?.language ||
      record.configurationId !== configurationId ||
      record.configurationVersion !== configVersion ||
      configuredOwner !== owner ||
      configuredVersion !== configVersion ||
      owner.languageSettings?.inlineChecks === false ||
      !record.root?.isConnected ||
      !editor?.contains?.(record.root)
    )
      return false;
    return true;
  }
  function paint() {
    if (!globalThis.CSS?.highlights || typeof Highlight === 'undefined') return;
    const ranges = [];
    for (const [sceneId, value] of highlights) {
      if (!inlineRecordCurrent(value)) {
        highlights.delete(sceneId);
        inlineFindings.delete(sceneId);
        continue;
      }
      if (!value.root.isConnected) {
        highlights.delete(sceneId);
        continue;
      }
      ranges.push(...value.ranges);
    }
    for (const [sceneId, value] of retainedVisuals) {
      if (!retainedVisualCurrent(value)) {
        retainedVisuals.delete(sceneId);
        continue;
      }
      for (const span of value.visualSpans)
        if (
          span.range &&
          !span.range.collapsed &&
          value.root.contains(span.range.startContainer) &&
          value.root.contains(span.range.endContainer)
        )
          ranges.push(span.range);
    }
    CSS.highlights.set('draftbound-grammar', new Highlight(...ranges));
  }
  function currentHitsAt(sceneId, offset) {
    if (!Number.isSafeInteger(offset) || offset < 0) return [];
    const record = inlineFindings.get(sceneId);
    if (!record) return [];
    if (!inlineRecordCurrent(record)) {
      clearInlineState(sceneId);
      return [];
    }
    return record.hits.filter((hit) =>
      hit.insertion ? hit.visualStart <= offset && offset < hit.visualEnd : hit.start <= offset && offset < hit.end
    );
  }
  function isCurrentHit(hit) {
    if (!hit || typeof hit.sceneId !== 'string') return false;
    const record = inlineFindings.get(hit.sceneId);
    return !!record && inlineRecordCurrent(record) && record.hits.includes(hit);
  }
  function isCurrentConfiguration(hit) {
    const owner = getProject();
    return (
      !!hit &&
      hit.projectIdentity === owner &&
      hit.projectId === owner?.id &&
      hit.language === owner?.language &&
      hit.configurationVersion === configVersion &&
      hit.configurationId === configurationId &&
      configuredOwner === owner &&
      configuredVersion === configVersion
    );
  }
  function configurationSnapshot() {
    return {
      owner: configuredOwner,
      configurationId,
      configurationVersion: configVersion,
      configured: !!configuredOwner && configuredVersion === configVersion,
      languageOwner: Object.freeze(currentOwner()),
    };
  }
  function selectionInsideRoot(selection, root) {
    const node = selection?.anchorNode;
    return !!node && (node === root || (typeof root?.contains === 'function' && root.contains(node)));
  }
  function forcedTargetCurrent(owner, target, scene, blocks, revision) {
    const root = target.root,
      sceneId = target.sceneId;
    if (owner !== getProject() || owner.languageSettings?.inlineChecks === false || getGeneration() !== revision)
      return false;
    if (target.writingMode !== undefined && target.writingMode !== owner.writingMode) return false;
    if (
      !sceneId ||
      getScene()?.id !== sceneId ||
      getScene() !== scene ||
      scene.blocks !== blocks ||
      sceneById(owner, sceneId) !== scene
    )
      return false;
    if (!editor?.isConnected || !root?.isConnected) return false;
    if (root === editor) {
      if (target.writingMode !== 'scenes' || owner.writingMode !== 'scenes') return false;
    } else if (root.dataset?.sceneId !== sceneId || typeof editor.contains !== 'function' || !editor.contains(root))
      return false;
    try {
      return isInlineTargetVisible(sceneId, root, owner) !== false;
    } catch {
      return false;
    }
  }
  function schedule(expectedOwner, target, editEvidence) {
    const owner = getProject();
    if (expectedOwner !== undefined && expectedOwner !== owner) return false;
    ensureParagraphWorker();
    const forced = target !== undefined;
    const usableEdit =
      !forced && validEditEvidence(editEvidence, owner) && owner?.languageSettings?.inlineChecks !== false;
    let selection, root, sceneId, current, blocks, revision;
    if (forced) {
      if (!supportsInline || !owner || owner.languageSettings?.inlineChecks === false) return false;
      sceneId = target?.sceneId;
      current = sceneById(owner, sceneId);
      blocks = current?.blocks;
      revision = Number.isSafeInteger(target?.generation) ? target.generation : getGeneration();
      if (
        !current ||
        (target.scene && target.scene !== current) ||
        (target.blocks && target.blocks !== blocks) ||
        !forcedTargetCurrent(owner, target, current, blocks, revision)
      )
        return false;
      root = target.root;
    } else {
      abortInline();
      if (!supportsInline || !owner) {
        clearInlineState();
        return false;
      }
      selection = getSelection();
      const element =
        selection?.anchorNode?.nodeType === 1 ? selection.anchorNode : selection?.anchorNode?.parentElement;
      root = element?.closest('section[data-scene-id]');
      sceneId = usableEdit ? editEvidence.sceneId : (root?.dataset.sceneId ?? getScene()?.id);
      if (owner.languageSettings?.inlineChecks === false) {
        clearInlineState();
        return false;
      }
      if (!sceneId) {
        clearInlineState();
        return false;
      }
      current = sceneById(owner, sceneId);
      blocks = current?.blocks;
      revision = getGeneration();
      if (!current) return false;
    }
    if (forced) abortInline();
    const preserveVisual = !forced && usableEdit && captureRetainedVisual(sceneId, editEvidence, owner);
    if (usableEdit) scheduleNameSceneUpdate(owner, editEvidence.scene);
    else reconcileNameIndexStructure(owner);
    // F10: a follow-up step keeps the findings of the step before it on screen until its own result replaces them.
    const followUpRound = forced && Number.isSafeInteger(target.followUpRound) ? target.followUpRound : 0;
    if (followUpRound === 0 && forced && root === editor) clearInlineState();
    else if (followUpRound === 0) clearInlineState(sceneId, { preserveVisual });
    const epoch = inlineEpoch;
    timer = setTimeout(async () => {
      timer = undefined;
      if (forced && !forcedTargetCurrent(owner, target, current, blocks, revision)) return;
      const controller = new AbortController(),
        signal = (inlineController = controller).signal;
      const targetCurrent = () => !forced || forcedTargetCurrent(owner, target, current, blocks, revision);
      const abandonStaleTarget = () => {
        if (forced && epoch === inlineEpoch && inlineController === controller && !targetCurrent()) abortInline();
      };
      try {
        if (forced && !targetCurrent()) return;
        const sceneText = getSceneText(current);
        // PG-5: Quellidentität in demselben synchronen Schritt wie der gelesene Text.
        const sourceIdentity = identityOf(owner, current);
        let viaWorker = false;
        if (forced) {
          const activeSelection = getSelection();
          if (selectionInsideRoot(activeSelection, root)) selection = activeSelection;
        }
        const mapping = editorMapping(root ?? editor);
        let caret = followUpRound > 0 && Number.isSafeInteger(target.caret) ? target.caret : 0;
        if (selection)
          try {
            caret = mapping.position(selection.anchorNode, selection.anchorOffset) ?? 0;
          } catch {}
        const token = await configure();
        if (!token) return;
        if (signal.aborted || epoch !== inlineEpoch) return;
        abandonStaleTarget();
        if (forced && !targetCurrent()) return;
        const configurationVersion = configVersion;
        const snapshotCurrent = () =>
          owner === getProject() &&
          current.blocks === blocks &&
          getGeneration() === revision &&
          configurationVersion === configVersion &&
          configuredOwner === owner &&
          configuredVersion === configurationVersion &&
          identityCurrent(sourceIdentity, owner, current);
        if (!snapshotCurrent() || (forced && !targetCurrent())) return;
        requestVisibleNameHints();
        let windowText,
          windowOffset = 0,
          result,
          partialReason;
        let workerFallbackReason;
        let followUp = false;
        if (paragraphWorker) {
          const ownerToken = paragraphOwnerToken(owner),
            rawInputType = usableEdit ? editEvidence.inputType : undefined;
          const composing = compositionActive || editEvidence?.isComposing === true;
          const inputType = composing
            ? 'insertCompositionText'
            : rawInputType === 'historyUndo' || rawInputType === 'historyRedo'
              ? rawInputType
              : /composition/i.test(String(rawInputType ?? ''))
                ? 'insertText'
                : rawInputType;
          const editSnapshotCurrent =
            usableEdit && editEvidence.scene === current && editEvidence.afterText === sceneText;
          const workerInput = {
            ownerToken,
            projectId: owner.id,
            sceneId,
            ...paragraphConfiguration(owner, sceneText),
            revision,
            fromRevision: editSnapshotCurrent ? Math.max(0, revision - 1) : revision,
            previousText: editSnapshotCurrent ? editEvidence.beforeText : sceneText,
            text: sceneText,
            activeOffset: caret,
            inputType,
            isComposing: composing,
          };
          let batch,
            workerFailed = false;
          try {
            batch = await paragraphWorker.plan(workerInput);
          } catch {
            workerFailed = true;
          }
          if (signal.aborted || epoch !== inlineEpoch || !snapshotCurrent() || (forced && !targetCurrent())) {
            if (Number.isSafeInteger(batch?.batchId)) paragraphWorker.cancel(batch.batchId).catch(() => {});
            abandonStaleTarget();
            return;
          }
          if (!workerFailed && (batch?.status === 'stale' || batch?.status === 'deferred-composition')) return;
          if (workerFailed) {
            workerFallbackReason = 'paragraph-worker-error';
          } else if (
            batch?.reason === 'source-size-limit' ||
            (batch?.coverageLimited === true && batch?.visibleExceedsCache === true) ||
            batch?.paragraphExceedsWindow === true ||
            batch?.status === 'unavailable' ||
            (batch?.status === 'partial' && batch?.complete !== true && !batch?.jobs?.length)
          ) {
            workerFallbackReason =
              batch?.reason ??
              (batch?.paragraphExceedsWindow === true
                ? 'paragraph-exceeds-window'
                : batch?.coverageLimited
                  ? 'coverage-limit'
                  : 'partial-plan');
            if (Number.isSafeInteger(batch?.batchId)) paragraphWorker.cancel(batch.batchId).catch(() => {});
          } else {
            windowText = sceneText;
            viaWorker = true;
            if (batch.jobs?.length) {
              paragraphWorkerBatchId = batch.batchId;
              const rows = await checkParagraphJobs(batch.jobs, {
                sceneId,
                revision,
                signal,
                checkScope: 'inline',
                sourceIdentity,
                sceneText,
              });
              if (signal.aborted || epoch !== inlineEpoch || !snapshotCurrent() || (forced && !targetCurrent())) {
                paragraphWorker.cancel(batch.batchId).catch(() => {});
                paragraphWorkerBatchId = undefined;
                abandonStaleTarget();
                return;
              }
              const providerStatus = rows.reduce((merged, row) => mergeProviderStatus(merged, row.providerStatus), {});
              let applied;
              try {
                applied = await paragraphWorker.apply(
                  batch,
                  { results: rows, providerStatus },
                  { ...workerInput, text: sceneText }
                );
              } catch {
                workerFailed = true;
              }
              paragraphWorkerBatchId = undefined;
              if (signal.aborted || epoch !== inlineEpoch || !snapshotCurrent() || (forced && !targetCurrent())) {
                abandonStaleTarget();
                return;
              }
              if (workerFailed) {
                workerFallbackReason = 'paragraph-worker-error';
              } else if (!applied?.accepted) {
                abandonStaleTarget();
                return;
              } else
                result = {
                  issues: (applied.issues ?? []).map((issue) => ({
                    ...issue,
                    startOffset: issue.start,
                    endOffset: issue.end,
                  })),
                  providerStatus: applied.providerStatus,
                  complete: applied.complete,
                  status: applied.status,
                  visibleUnchecked: applied.visibleUnchecked,
                };
              // F10: visible paragraphs this batch left out are checked by follow-up steps, unless a piece could not be checked.
              // F10 R1-1: and only after a step that lowered the number of unchecked visible paragraphs (no progress ends the chain).
              followUp =
                !!result &&
                batch.coverageLimited === true &&
                applied.status !== 'unavailable' &&
                grammarStatusOf(applied.providerStatus) !== 'unavailable' &&
                Number.isSafeInteger(applied.visibleUnchecked) &&
                applied.visibleUnchecked < batch.visibleUnchecked;
            } else
              result = {
                issues: (batch.cachedIssues ?? []).map((issue) => ({
                  ...issue,
                  startOffset: issue.start,
                  endOffset: issue.end,
                })),
                providerStatus: null,
                complete: batch.complete,
                status: batch.status,
                visibleUnchecked: batch.visibleUnchecked,
              };
          }
          if (workerFailed && paragraphWorker) {
            const failed = paragraphWorker;
            paragraphWorker = undefined;
            paragraphWorkerUnavailable = true;
            paragraphWorkerBatchId = undefined;
            void failed.close().catch(() => {});
          }
        } else workerFallbackReason = 'paragraph-worker-unavailable';
        if (workerFallbackReason) {
          if (signal.aborted || epoch !== inlineEpoch || !snapshotCurrent() || (forced && !targetCurrent())) {
            abandonStaleTarget();
            return;
          }
          const bounds = inlineParagraphWindowBounds(sceneText, caret);
          windowOffset = bounds.start;
          windowText = sceneText.slice(bounds.start, bounds.end);
          result = await check(windowText, {
            sceneId,
            revision,
            signal,
            offset: windowOffset,
            skipNameStructureReconcile: usableEdit,
            checkScope: 'inline',
            sourceIdentity,
            redeStart: redeStartAt(sceneText, windowOffset), // F8: the window can begin inside a speech, like an F7 window
            lineStart: windowStartsAtLine(sceneText, windowOffset),
            oldSpellingEvidence: sceneEvidence(sceneText),
          });
          if (signal.aborted || epoch !== inlineEpoch || !snapshotCurrent() || (forced && !targetCurrent())) {
            abandonStaleTarget();
            return;
          }
          if (windowText.length < sceneText.length) partialReason = workerFallbackReason;
        }
        if (signal.aborted || epoch !== inlineEpoch || !snapshotCurrent()) {
          abandonStaleTarget();
          return;
        }
        if (forced && !targetCurrent()) {
          abandonStaleTarget();
          return;
        }
        // PG-5: Cachetreffer des aktuellen Laufs tragen den Stempel der Anfrage; direkte Ergebnisse werden streng geprüft.
        const fromWorkerResult = viaWorker && !workerFallbackReason;
        const hits = normalizeInlineFindings(result?.issues, {
          windowText,
          windowOffset,
          sceneTextLength: sceneText.length,
          sceneText,
          sourceIdentity,
          owner: currentOwner(),
          strict: !fromWorkerResult,
        }).map((hit) => ({
          ...hit,
          sceneId,
          projectIdentity: owner,
          projectId: owner.id,
          scene: current,
          blocks,
          revision,
          sceneRevision: blocks,
          language: owner.language,
          configurationId: token,
          configurationVersion,
        }));
        hits.forEach(recordProviderRevision);
        const record = {
          projectIdentity: owner,
          projectId: owner.id,
          scene: current,
          blocks,
          revision,
          sceneRevision: blocks,
          language: owner.language,
          configurationId: token,
          configurationVersion: configVersion,
          hits,
        };
        const ranges = [],
          visualSpans = [],
          contextCache = new Map(),
          contextRangeCache = new Map(),
          contextBudget = { remaining: MAX_INLINE_VISUAL_CONTEXT_TOTAL, nodesRemaining: 2048 },
          rangeBudget = { remaining: 4096 };
        for (const hit of hits) {
          const visual = inlineHighlightSpan(hit, sceneText);
          if (!visual) continue;
          const range = mapping.range(visual.start, visual.end);
          if (!range) continue;
          ranges.push(range);
          const context = paragraphContextAt(sceneText, visual.start, visual.end),
            contextRange =
              context && context.text.length <= MAX_INLINE_VISUAL_CONTEXT_LENGTH
                ? mapping.range(context.start, context.end)
                : undefined;
          const contextElement = blockForRange(root ?? editor, range);
          let contextRangeText;
          if (contextRange && contextElement) {
            let values = contextRangeCache.get(contextElement);
            if (!values) {
              values = new Map();
              contextRangeCache.set(contextElement, values);
            }
            if (values.has(context.text)) contextRangeText = values.get(context.text);
            else {
              const text = safeRangeText(
                root ?? editor,
                contextRange,
                MAX_INLINE_VISUAL_CONTEXT_LENGTH,
                MAX_INLINE_VISUAL_CONTEXT_NODES,
                rangeBudget
              );
              contextRangeText = text === context.text ? text : undefined;
              values.set(context.text, contextRangeText);
            }
          }
          const checkedSpan = safeRangeText(
            root ?? editor,
            range,
            MAX_INLINE_RANGE_LENGTH,
            MAX_INLINE_VISUAL_CONTEXT_NODES,
            rangeBudget
          );
          if (
            context &&
            checkedSpan === visual.expected &&
            contextRangeText === context.text &&
            contextElement &&
            contextTextForElement(contextElement, contextCache, contextBudget) === context.text
          ) {
            visualSpans.push({
              range,
              expected: visual.expected,
              contextRange,
              contextText: context.text,
              contextElement,
            });
          }
        }
        inlineFindings.set(sceneId, record);
        retainedVisuals.delete(sceneId);
        highlights.set(sceneId, { ...record, root: root ?? editor, ranges, visualSpans });
        while (highlights.size > MAX_INLINE_SCENES) highlights.delete(highlights.keys().next().value);
        paint();
        // F10 R1-3: on the paragraph path the partial mark follows the visible paragraphs (`complete` counts the whole scene).
        if (
          Number.isSafeInteger(result?.visibleUnchecked)
            ? result.visibleUnchecked > 0
            : result?.complete === false || result?.status === 'partial'
        )
          partialReason ??= result?.reason ?? result?.status ?? 'partial-plan';
        // F8 (F-C): a step that checked nothing and whose plan reports no unchecked visible paragraph sends the provider status of the last
        // accepted step of this scene and configuration again, without the partial mark; without such a step it sends nothing, as before.
        const statusScope = { ownerToken: paragraphOwnerToken(owner), configurationId: token, configurationVersion };
        if (result?.providerStatus) inlineStatusMemory.remember(sceneId, statusScope, result.providerStatus);
        const providerStatus =
          result?.providerStatus ??
          (fromWorkerResult && !partialReason && result?.visibleUnchecked === 0
            ? inlineStatusMemory.recall(sceneId, statusScope)
            : undefined);
        if (providerStatus)
          onStatus?.({
            ...providerStatus,
            grammar: grammarStatusOf(providerStatus),
            ...(partialReason ? { partial: true, complete: false, reason: partialReason } : {}),
            diagnostics: languageProviderDiagnostics(providerStatus),
          });
        else if (partialReason) onStatus?.({ partial: true, complete: false, reason: partialReason });
        // F10 (D3): the next follow-up step takes the forced path of schedule() and all its guards; none after the last allowed one.
        if (followUp && followUpRound < MAX_INLINE_FOLLOW_UP_STEPS)
          schedule(owner, {
            sceneId,
            scene: current,
            blocks,
            root: root ?? editor,
            writingMode: owner.writingMode,
            generation: revision,
            caret,
            followUpRound: followUpRound + 1,
          });
      } catch (error) {
        if (epoch === inlineEpoch && paragraphWorkerBatchId !== undefined) {
          paragraphWorker.cancel(paragraphWorkerBatchId).catch(() => {});
          paragraphWorkerBatchId = undefined;
        }
        if (!signal.aborted && epoch === inlineEpoch && targetCurrent()) onStatus?.({ unavailable: true });
      }
    }, 750);
    return true;
  }
  async function setPersonalWords(words, { invalidateConfiguration = true } = {}) {
    personalWords = words;
    if (invalidateConfiguration) invalidate();
  }
  async function addPersonalWord(word) {
    const next = [...new Set([...personalWords, word])];
    const preferences = (await api.status()).preferences;
    await api.setPreferences({ ...preferences, personalDictionary: next });
    await setPersonalWords(next);
  }
  function cancelAll() {
    abortInline();
    for (const id of active) api?.cancel(id).catch(() => {});
    clearInlineState();
    const owner = getProject();
    if (paragraphWorker) {
      const worker = paragraphWorker;
      paragraphWorker = undefined;
      paragraphWorkerUnavailable = false;
      void worker.close().catch(() => {});
    }
    onInvalidate?.({ owner, configurationVersion: configVersion, cancelled: true });
  }
  return {
    available: !!api || browserMode,
    review,
    check,
    spellBatch,
    spellContext,
    checkParagraphJobs,
    schedule,
    invalidate,
    cancelAll,
    abortInline,
    paint,
    setPersonalWords,
    addPersonalWord,
    verifyFinding,
    getPersonalWords: () => personalWords,
    currentHitsAt,
    isCurrentHit,
    isCurrentConfiguration,
    ensureConfigured: configure,
    configurationSnapshot,
    getNameHints,
    nameHintsAt,
    isCurrentNameHint,
    diagnosticsFor: (providerStatus) => languageProviderDiagnostics(providerStatus),
  };
}
