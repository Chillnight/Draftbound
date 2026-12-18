import { fehlerbildKlasse } from '../language-engine/index.mjs'; // RK24e R2: Fehlerbild-Klassen (Speller und Grammatik); über den Index, weil Renderer-Dateien keinen Pfad mit „orthos“ importieren dürfen
import { isProbableError, replacementEntries } from '../language-engine/context/apply-guard.mjs'; // RK24e R2: derselbe Ersetzungsvertrag wie vor der Anwendung
import { EDIT_SAFETY } from '../language-engine/context/contract.mjs';

/** Nur Vorschläge anbieten, die der Anwendungsschutz auch als Klick-Ersetzung zulässt. */
export function canClickGrammarReplacement(hit, value) {
  if (hit?.canApply === false || isProbableError(hit)) return false;
  if (hit?.contract !== 2) return true;
  const entry = replacementEntries(hit).find((item) => item.value === value);
  return !!entry && EDIT_SAFETY.includes(entry.editSafety) && entry.editSafety !== 'suggest-only';
}

export function chooseContextRange({ selection, pointInsideSelection = false, word, caret }) {
  if (selection && pointInsideSelection) return { range: selection, source: 'selection' };
  if (word) return { range: word, source: 'word' };
  if (caret) return { range: caret, source: 'caret' };
  return undefined;
}

export function previousCodePointOffset(text, offset) {
  if (typeof text !== 'string' || !Number.isSafeInteger(offset) || offset <= 0 || offset > text.length)
    return undefined;
  const last = text.charCodeAt(offset - 1);
  if (last >= 0xdc00 && last <= 0xdfff && offset > 1) {
    const first = text.charCodeAt(offset - 2);
    if (first >= 0xd800 && first <= 0xdbff) return offset - 2;
  }
  return offset - 1;
}

export function boundedSpellingSuggestionContext(text, start, word) {
  if (
    typeof text !== 'string' ||
    typeof word !== 'string' ||
    !word ||
    word.length > 100 ||
    !Number.isSafeInteger(start) ||
    start < 0 ||
    start + word.length > text.length ||
    text.slice(start, start + word.length) !== word
  )
    return {};
  const contextStart = Math.max(0, start - 220),
    contextEnd = Math.min(text.length, start + word.length + 220);
  return { contextText: text.slice(contextStart, contextEnd), startOffset: start - contextStart };
}

export function editorSpellingSuggestionRequest(text, start, word, utilityRanks = false) {
  return { context: boundedSpellingSuggestionContext(text, start, word), rankInRenderer: !utilityRanks };
}

/** Texts of the suggestion states of the spelling menu and popover (German, English): one wording for both places (Option A). */
export const SPELLING_SUGGESTION_TEXTS = Object.freeze({
  loading: ['Vorschläge werden geladen …', 'Loading suggestions …'],
  empty: ['Keine Vorschläge gefunden.', 'No suggestions found.'],
  unavailable: ['Vorschläge derzeit nicht verfügbar.', 'Suggestions are unavailable right now.'],
  'dictionary-unavailable': ['Wörterbuch nicht verfügbar.', 'Dictionary unavailable.'],
  'budget-empty': [
    'Die Suche wurde wegen der Rechenbegrenzung abgebrochen. Es wurden keine Vorschläge ermittelt.',
    'The search was stopped by the work limit. No suggestions were found.',
  ],
  'budget-partial': [
    'Die Liste kann wegen der Rechenbegrenzung unvollständig sein.',
    'The list may be incomplete because of the work limit.',
  ],
});

/**
 * How the answer of the suggestion request is shown (Option A). An empty list counts as "no suggestions" only when the request itself said so:
 * an unavailable dictionary (status 'unavailable' or checked === false) without any suggestion or a malformed answer is "unavailable" (with suggestions: kind 'ready' plus dictionaryUnavailable), an empty list with a spent work budget
 * is "budget-empty", never "empty". `budgetHit` with a list adds the note "the list may be incomplete".
 * @returns {{ kind: 'ready' | 'empty' | 'unavailable' | 'budget-empty', budgetHit: boolean, suggestions: string[] }}
 */
export function spellingSuggestionOutcome(data) {
  const budgetHit = data?.budgetHit === true;
  if (!Array.isArray(data?.suggestions)) return { kind: 'unavailable', budgetHit, suggestions: [] };
  const suggestions = data.suggestions.filter((value) => typeof value === 'string' && value !== '');
  if (data.status === 'unavailable' || data.checked === false) {
    // The dictionary could not be loaded. Policy suggestions that came with the answer are shown (nothing is discarded) together with the note;
    // without any suggestion the answer is "unavailable", never "no suggestions".
    if (!suggestions.length) return { kind: 'unavailable', budgetHit, suggestions: [] };
    return { kind: 'ready', budgetHit, dictionaryUnavailable: true, suggestions };
  }
  if (!suggestions.length) return { kind: budgetHit ? 'budget-empty' : 'empty', budgetHit, suggestions };
  return { kind: 'ready', budgetHit, suggestions };
}

export function clientRectsContainPoint(rects, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return Array.from(rects || []).some((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
}

export function dedupeContextFindings(findings = []) {
  const unique = new Map();
  for (const finding of findings) {
    const hit = finding?.hit || finding;
    if (!hit || !Number.isSafeInteger(hit.start) || !Number.isSafeInteger(hit.end)) continue;
    const key = hit.key || `${hit.ruleId || ''}\u0000${hit.start}\u0000${hit.end}`;
    const prior = unique.get(key);
    const replacements = (finding.replacements || hit.replacements || []).filter(
      (value) => typeof value === 'string' && value.length > 0 && value !== hit.expected
    );
    if (prior) {
      prior.replacements = [...new Set([...prior.replacements, ...replacements])];
      continue;
    }
    unique.set(key, { ...finding, hit, key, replacements: [...new Set(replacements)] });
  }
  return [...unique.values()].sort(
    (a, b) =>
      a.hit.start - b.hit.start || b.hit.end - a.hit.end || String(a.hit.ruleId).localeCompare(String(b.hit.ruleId))
  );
}

/**
 * RK24e R2 (Vorrang zwischen Speller und Grammatik im Kontextmenü): Korrigiert ein Grammatikbefund des Menüs das vom Speller markierte Wort
 * mit, weil sein Fehlerbild in der Tabelle von gleichwertig.mjs steht (Klasse, Spanne enthält das Wort, keine Ersetzung enthält das Wort
 * noch) und das Menü die Ersetzung per Klick anbietet, wird die Klasse und der Befund geliefert, sonst null. Bloße Überlappung, ein
 * Nachbarfehler (Ersetzung übernimmt das Wort unverändert) und ein wahrscheinlicher Fehler (nur Text, keine Klick-Anwendung) ergeben null.
 * word: markiertes Wort; range: { start, end } des Wortes in denselben Offsets wie hit.start/hit.end.
 */
export function grammarCoversSpellingWord({ word, range, grammarFindings = [] } = {}) {
  if (
    typeof word !== 'string' ||
    !word ||
    !range ||
    !Number.isSafeInteger(range.start) ||
    !Number.isSafeInteger(range.end)
  )
    return null;
  for (const finding of dedupeContextFindings(grammarFindings)) {
    const hit = finding.hit;
    if (!finding.replacements.length || !finding.replacements.every((value) => canClickGrammarReplacement(hit, value)))
      continue;
    const klasse = fehlerbildKlasse(
      { ruleId: hit.ruleId, start: hit.start, end: hit.end, replacements: finding.replacements },
      { start: range.start, end: range.end, word }
    );
    if (klasse) return { klasse, finding };
  }
  return null;
}

/**
 * RK24e R2: zusammengeführte Vorschlagsliste für ein vom Speller markiertes Wort. Gedeckt (covered): der Grammatikvorschlag steht allein,
 * die Speller-Vorschläge entfallen für dieses Wort. Sonst bleiben die Speller-Vorschläge unverändert.
 */
export function mergedSpellingSuggestions({ word, range, grammarFindings = [], suggestions = [] } = {}) {
  const gedeckt = grammarCoversSpellingWord({ word, range, grammarFindings });
  if (!gedeckt) return { covered: false, klasse: null, suggestions: [...suggestions], grammarSuggestions: [] };
  return {
    covered: true,
    klasse: gedeckt.klasse,
    suggestions: [],
    grammarSuggestions: [...gedeckt.finding.replacements],
  };
}

export function buildEditorContextGroups({
  spelling = false,
  spellingWord,
  spellingRange,
  regionalHint,
  nameHint,
  suggestions = [],
  grammarFindings = [],
  worldEntries = [],
  canComment = false,
} = {}) {
  const groups = [];
  // RK24e R2: Deckt ein Grammatikbefund das markierte Wort mit, entfällt die Gruppe der Speller-Vorschläge; die Grammatikgruppe steht zuerst.
  const gedeckt = spelling && grammarCoversSpellingWord({ word: spellingWord, range: spellingRange, grammarFindings });
  if (spelling) {
    if (!gedeckt)
      groups.push({
        key: 'spelling-suggestions',
        label: 'suggestions',
        items: suggestions.map((value) => ({ action: 'suggestion', value })),
      });
    groups.push({
      key: 'spelling-actions',
      label: '',
      items: [{ action: 'ignore-once' }, { action: 'ignore-project' }, { action: 'add-word' }],
    });
  }
  if (regionalHint) {
    groups.push({
      key: 'regional-actions',
      label: regionalHint?.kind === 'rare-word' ? 'Rare word' : 'Regional variant',
      hint: regionalHint,
      items: [
        ...(regionalHint.preferred ? [{ action: 'regional-replacement', value: regionalHint.preferred }] : []),
        { action: 'ignore-once' },
        { action: 'ignore-project' },
        { action: 'add-word' },
      ],
    });
  }
  if (nameHint) {
    const preferred =
      nameHint.replacement || nameHint.replacements?.find((item) => typeof item?.value === 'string')?.value;
    groups.push({
      key: 'name-consistency-actions',
      label: 'Name consistency',
      hint: nameHint,
      items: [
        ...(preferred ? [{ action: 'name-replacement', value: preferred }] : []),
        { action: 'name-create' },
        ...(preferred ? [{ action: 'name-approve', value: preferred }] : []),
      ],
    });
  }
  const findings = dedupeContextFindings(grammarFindings),
    clusters = [];
  for (const finding of findings) {
    const cluster = clusters.at(-1);
    if (cluster && finding.hit.start < cluster.end) {
      cluster.end = Math.max(cluster.end, finding.hit.end);
      cluster.findings.push(finding);
    } else clusters.push({ start: finding.hit.start, end: finding.hit.end, findings: [finding] });
  }
  for (const cluster of clusters) {
    const identity = `${cluster.start}-${cluster.end}`;
    const items = cluster.findings.flatMap((finding) =>
      finding.replacements.map((value) => ({
        action: 'grammar-replacement',
        value,
        hit: finding.hit,
        findingKey: finding.key,
      }))
    );
    groups.push({ key: `grammar-${identity}`, label: 'Grammar', findings: cluster.findings, items });
  }
  for (const entry of worldEntries) {
    groups.push({
      key: `world-${entry.id}`,
      label: worldEntries.length > 1 ? entry.title : '',
      entry,
      items: [
        { action: 'open-card', entry },
        { action: 'open-entry', entry },
        ...(entry.showUsages === false ? [] : [{ action: 'usages', entry }]),
      ],
    });
  }
  if (canComment) groups.push({ key: 'comment', label: '', items: [{ action: 'comment' }] });
  if (gedeckt) {
    const grammar = groups.filter((group) => group.key.startsWith('grammar-'));
    return [...grammar, ...groups.filter((group) => !group.key.startsWith('grammar-'))];
  }
  return groups;
}

const REGION_NAMES = Object.freeze({
  DE: {
    de: 'Deutschland',
    en: 'Germany',
    adjective: { de: 'Deutsche Form', en: 'German form' },
    in: { de: 'Deutschland', en: 'Germany' },
  },
  AT: {
    de: 'Österreich',
    en: 'Austria',
    adjective: { de: 'Österreichische Form', en: 'Austrian form' },
    in: { de: 'Österreich', en: 'Austria' },
  },
  CH: {
    de: 'Schweiz',
    en: 'Switzerland',
    adjective: { de: 'Schweizer Schreibweise', en: 'Swiss spelling' },
    in: { de: 'der Schweiz', en: 'Switzerland' },
  },
});

export function regionalHintDescription(hint, primaryLanguage, uiLanguage = 'de') {
  if (!hint || typeof hint !== 'object') return '';
  // W6-Nacharbeit-2 (A2): a valid, rare word next to a much more frequent one (advisory, not a spelling error).
  if (hint.kind === 'rare-word' && typeof hint.preferred === 'string' && hint.preferred) {
    return uiLanguage === 'en'
      ? `Rare word – did you mean ‘${hint.preferred}’?`
      : `Seltenes Wort – meintest du ‚${hint.preferred}‘?`;
  }
  const locale = uiLanguage === 'en' ? 'en' : 'de';
  const regions = [
    ...new Set((Array.isArray(hint.regions) ? hint.regions : []).filter((value) => typeof value === 'string')),
  ];
  const labels = regions.map(
    (region) =>
      REGION_NAMES[region.toUpperCase()]?.adjective[locale] || (locale === 'en' ? `${region} form` : `${region}-Form`)
  );
  const regionLabel =
    labels.join(locale === 'en' ? ' / ' : ' / ') || (locale === 'en' ? 'Regional variant' : 'Regionale Variante');
  const primary = String(primaryLanguage || '')
    .toUpperCase()
    .split('-')
    .at(-1);
  const primaryName =
    REGION_NAMES[primary]?.in[locale] || primaryLanguage || (locale === 'en' ? 'your region' : 'deiner Region');
  const preferred = typeof hint.preferred === 'string' && hint.preferred ? hint.preferred : '';
  if (preferred)
    return locale === 'en'
      ? `${regionLabel}; ${primaryName} usually uses: ${preferred}.`
      : `${regionLabel}; in ${primaryName} üblich: ${preferred}.`;
  return locale === 'en'
    ? `${regionLabel}; this form is valid in another German region.`
    : `${regionLabel}; diese Form ist in einer anderen deutschen Sprachregion korrekt.`;
}

export function isContextSnapshotCurrent(snapshot, current) {
  if (!snapshot || !current) return false;
  for (const key of ['documentRevision', 'sceneBlocks', 'language', 'configurationId', 'configurationVersion']) {
    if (Object.hasOwn(snapshot, key) && snapshot[key] !== current[key]) return false;
  }
  return (
    snapshot.projectIdentity === current.projectIdentity &&
    snapshot.projectId === current.projectId &&
    snapshot.annotationEpoch === current.annotationEpoch &&
    snapshot.menuEpoch === current.menuEpoch &&
    snapshot.sceneId === current.sceneId &&
    snapshot.start === current.start &&
    snapshot.end === current.end &&
    snapshot.rangeText === current.rangeText
  );
}
