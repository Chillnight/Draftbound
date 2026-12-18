const COMPONENT_STATES = new Set(['ok', 'missing', 'corrupt', 'incompatible']);
const EXECUTION_STATES = new Set(['ok', 'disabled', 'pending', 'unavailable', 'missing', 'corrupt', 'incompatible']);

function componentState(value) {
  return COMPONENT_STATES.has(value) ? value : 'incompatible';
}

function executionState(value) {
  return EXECUTION_STATES.has(value) ? value : 'unavailable';
}

/** Attach bounded artifact health to a Utility check result without exposing artifact data. */
export function addLanguageComponentDiagnostics(
  result,
  { reviewedLexicon, spellingPolicy, seedFallback, grammarMorphology, germanSpelling, germanSpellingEngine } = {}
) {
  const providerStatus = { ...(result?.providerStatus ?? {}) };
  const policyExecution = executionState(providerStatus.spellingPolicy);
  const reviewedStatus = componentState(reviewedLexicon);
  const policyStatus = componentState(spellingPolicy);
  const components = {
    reviewedLexicon: reviewedStatus,
    spellingPolicy: policyStatus,
    seedFallback: seedFallback === true,
  };
  // Morphology-backed comma/agreement rules: only reported when the caller knows the artifact state, so existing
  // diagnostics stay byte-compatible. A non-ok state means those rules did not run (no silent "full check").
  if (grammarMorphology !== undefined) {
    components.grammarMorphology = componentState(grammarMorphology);
    if (providerStatus.grammarMorphology !== 'not-applicable')
      providerStatus.grammarMorphology = components.grammarMorphology === 'ok' ? 'ok' : components.grammarMorphology;
  }
  // German spelling (Draftbound Orthos): only reported when the caller knows the state. A non-ok state means German
  // spelling did not run (no Hunspell fallback); the engine label names the engine that was used (or the QA switch).
  if (germanSpelling !== undefined) {
    components.germanSpelling = componentState(germanSpelling);
    providerStatus.germanSpelling = components.germanSpelling;
  }
  if (germanSpellingEngine !== undefined) components.germanSpellingEngine = String(germanSpellingEngine).slice(0, 120);

  providerStatus.reviewedLexicon = reviewedStatus;
  providerStatus.spellingPolicyExecution = policyExecution;
  providerStatus.spellingPolicy = policyStatus;

  return {
    ...result,
    providerStatus,
    diagnostics: {
      ...(result?.diagnostics ?? {}),
      providerStatus: components,
    },
  };
}

export function lexiconStatusFields(delta) {
  const status = componentState(delta?.status);
  return { status, seedFallback: status !== 'ok' };
}

export function spellingPolicyStatusFields(bundle) {
  return { status: componentState(bundle?.status) };
}

export function morphologyStatusFields(artifact) {
  return {
    status: componentState(artifact?.status),
    revision: typeof artifact?.revision === 'string' ? artifact.revision.slice(0, 200) : 'unavailable',
  };
}
