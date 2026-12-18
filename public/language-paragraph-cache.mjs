// Pure planning and cache logic for paragraph-scoped inline checks.
// All offsets are JavaScript UTF-16 code-unit offsets, matching the editor and W6.
import { isProbableError, replacementEntries } from '../language-engine/context/apply-guard.mjs'; // PG-7: wahrscheinlicher Fehler (G34, Z3); F10: reader of both replacement forms
import { EDIT_SAFETY } from '../language-engine/context/contract.mjs'; // F10: order of the edit safety classes
import { artificialStartCapitalization } from './language-chunks.mjs';
import { grammarStatusOf } from './grammar-status.mjs'; // M5: neutral grammar status (source: orthosGrammar)

export const MAX_PARAGRAPH_CHECK_WINDOW = 11_000;
export const MAX_PARAGRAPHS_PER_PLAN = 20_000;

/** Preserve the former inline check's caret-centered coverage. Runs in the planner worker. */
export function inlineParagraphWindowBounds(text, activeOffset = 0) {
  const caret = boundedInteger(activeOffset, 0, 0, text.length);
  let start = Math.max(0, caret - 1800),
    end = Math.min(text.length, caret + 800);
  const before = text.lastIndexOf('\n\n', start);
  if (before >= 0) start = before + 2;
  const next = text.indexOf('\n\n', end);
  if (next >= 0 && next - start < 10000) end = next;
  if (end - start > MAX_PARAGRAPH_CHECK_WINDOW) start = Math.max(0, end - MAX_PARAGRAPH_CHECK_WINDOW);
  return { start, end };
}

// PG-5: Quellsitzung, Projektinkarnation und Konfigurationseigentümer gehören zum Schlüssel (CONTEXT-SCHNITTSTELLEN §5).
const CONFIG_FIELDS = Object.freeze([
  'language',
  'configurationId',
  'configurationVersion',
  'worldRevision',
  'dictionaryRevision',
  'ignoreRevision',
  'historyRevision',
  'dialect',
  'profile',
  'ruleRevision',
  'sessionEpoch',
  'projectIncarnation',
  'configurationRevision',
  'utilityIncarnation',
  // DETERMINISMUS: Epochenevidenz der Szene (Code 0 bis 7, null ohne Angabe): ändert sie sich, gelten die Absatzurteile der Szene nicht mehr
  'oldSpellingEvidence',
]);
// PG-5 (DATENVERTRAG §2.2): Vertragsfelder eines Befunds, die den Cache unverändert durchlaufen.
const CARRIED_FIELDS = Object.freeze([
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
]);
const MAX_ISSUE_SPAN = 2_000;
const MAX_ISSUES_PER_PARAGRAPH = 100;
const MAX_ISSUES_PER_SCENE = 100;
const MAX_PROVIDER_ISSUES_PER_WINDOW = 512;
const MAX_PROVIDER_ROWS_PER_BATCH = 64;
const MAX_REPLACEMENTS = 8;
const MAX_FIELD_CODE_UNITS = 2_000;

const boundedInteger = (value, fallback, min, max) =>
  Number.isSafeInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
// F10 R1-1: the visible area a batch was planned for (its checkedWindow), or null.
const windowOf = (value) =>
  Number.isSafeInteger(value?.start) && Number.isSafeInteger(value?.end)
    ? { start: value.start, end: value.end }
    : null;
const primitive = (value) => value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value);

/** Split on the same two-newline scene boundary used by `textOf` in the client. */
export function splitLanguageParagraphs(text) {
  if (typeof text !== 'string') throw new TypeError('Paragraph source must be text.');
  const paragraphs = [];
  let start = 0,
    index;
  while ((index = text.indexOf('\n\n', start)) !== -1) {
    if (paragraphs.length >= MAX_PARAGRAPHS_PER_PLAN) {
      const error = new RangeError('Paragraph count exceeds the bounded inline plan.');
      error.code = 'PARAGRAPH_COUNT_LIMIT';
      throw error;
    }
    paragraphs.push({ index: paragraphs.length, start, end: index, text: text.slice(start, index) });
    start = index + 2;
  }
  if (paragraphs.length >= MAX_PARAGRAPHS_PER_PLAN) {
    const error = new RangeError('Paragraph count exceeds the bounded inline plan.');
    error.code = 'PARAGRAPH_COUNT_LIMIT';
    throw error;
  }
  paragraphs.push({ index: paragraphs.length, start, end: text.length, text: text.slice(start) });
  return paragraphs;
}

function copyUnits(text) {
  const units = new Uint16Array(text.length);
  for (let index = 0; index < text.length; index++) units[index] = text.charCodeAt(index);
  return units;
}

function unitsEqualText(units, text) {
  if (!units || typeof text !== 'string' || units.length !== text.length) return false;
  for (let index = 0; index < units.length; index++) if (units[index] !== text.charCodeAt(index)) return false;
  return true;
}

function textBytes(text) {
  return text === null ? 0 : text.length * 2;
}

function fingerprint(text) {
  // Two rolling hashes bind a batch to its source snapshot without retaining a
  // second copy of the manuscript in the cache.
  let first = 0x811c9dc5,
    second = 0x9e3779b9;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    first = Math.imul(first ^ unit, 0x01000193);
    second = Math.imul(second ^ unit, 0x85ebca6b);
  }
  return `${text.length}:${(first >>> 0).toString(16)}:${(second >>> 0).toString(16)}`;
}

function normalizeConfiguration(input) {
  const source = input.configuration && typeof input.configuration === 'object' ? input.configuration : input;
  const result = {};
  for (const field of CONFIG_FIELDS) {
    const value = source[field] ?? (source !== input ? input[field] : undefined) ?? null;
    if (!primitive(value) || (typeof value === 'string' && value.length > 256))
      throw new TypeError(`Invalid paragraph-check configuration field: ${field}`);
    result[field] = value;
  }
  return result;
}

function normalizeRevision(value, name) {
  if (value === undefined || value === null) return null;
  if (
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && value.length > 0 && value.length <= 200)
  )
    return value;
  throw new TypeError(`Invalid ${name}.`);
}

function prefixSuffixChange(before, after) {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before.charCodeAt(prefix) === after.charCodeAt(prefix))
    prefix++;
  let beforeEnd = before.length,
    afterEnd = after.length;
  while (
    beforeEnd > prefix &&
    afterEnd > prefix &&
    before.charCodeAt(beforeEnd - 1) === after.charCodeAt(afterEnd - 1)
  ) {
    beforeEnd--;
    afterEnd--;
  }
  return { start: prefix, beforeEnd, afterEnd, delta: after.length - before.length };
}

function segmentEnd(paragraphs, index, textLength) {
  return index + 1 < paragraphs.length ? paragraphs[index + 1].start : textLength;
}

function touchedParagraphs(paragraphs, textLength, start, end) {
  const touched = new Set();
  for (let index = 0; index < paragraphs.length; index++) {
    const paragraph = paragraphs[index],
      endOfSegment = segmentEnd(paragraphs, index, textLength);
    // Closed boundaries intentionally include edits on a paragraph separator.
    if (endOfSegment >= start && paragraph.start <= end) touched.add(index);
  }
  return touched;
}

function withNeighbors(indices, count) {
  const result = new Set();
  for (const index of indices)
    for (let candidate = Math.max(0, index - 1); candidate <= Math.min(count - 1, index + 1); candidate++)
      result.add(candidate);
  return result;
}

function paragraphAt(paragraphs, offset) {
  if (!paragraphs.length) return 0;
  const safe = Math.max(0, Math.min(Number.isSafeInteger(offset) ? offset : 0, paragraphs.at(-1).end));
  for (const paragraph of paragraphs) if (safe >= paragraph.start && safe <= paragraph.end) return paragraph.index;
  for (let index = 0; index < paragraphs.length - 1; index++) {
    if (safe > paragraphs[index].end && safe < paragraphs[index + 1].start) return index;
  }
  return paragraphs.length - 1;
}

function boundedContextWindow(paragraphs, index, activeOffset, maxLength) {
  const paragraph = paragraphs[index],
    previous = paragraphs[index - 1],
    next = paragraphs[index + 1];
  if (paragraph.text.length > maxLength) {
    const focus = Math.max(
      paragraph.start,
      Math.min(paragraph.end, Number.isSafeInteger(activeOffset) ? activeOffset : paragraph.start)
    );
    const length = maxLength;
    let localStart = Math.max(
      0,
      Math.min(paragraph.text.length - length, focus - paragraph.start - Math.floor(length * 0.6))
    );
    let localEnd = localStart + length;
    if (localStart > 0 && /[\uDC00-\uDFFF]/u.test(paragraph.text[localStart])) localStart++;
    if (
      localEnd < paragraph.text.length &&
      /[\uD800-\uDBFF]/u.test(paragraph.text[localEnd - 1]) &&
      /[\uDC00-\uDFFF]/u.test(paragraph.text[localEnd])
    )
      localEnd--;
    const windowText = paragraph.text.slice(localStart, localEnd);
    return {
      text: windowText,
      offset: paragraph.start + localStart,
      coreStart: 0,
      coreEnd: windowText.length,
      paragraphStart: paragraph.start,
      paragraphEnd: paragraph.end,
      paragraphIndex: index,
      complete: false,
      partialReason: 'paragraph-exceeds-window',
    };
  }

  const previousSeparator = previous ? '\n\n' : '';
  const nextSeparator = next ? '\n\n' : '';
  const fullLength =
    (previous?.text.length ?? 0) +
    previousSeparator.length +
    paragraph.text.length +
    nextSeparator.length +
    (next?.text.length ?? 0);
  if (fullLength <= maxLength) {
    const text = `${previous?.text ?? ''}${previousSeparator}${paragraph.text}${nextSeparator}${next?.text ?? ''}`;
    const offset = previous ? previous.start : paragraph.start;
    return {
      text,
      offset,
      coreStart: paragraph.start - offset,
      coreEnd: paragraph.end - offset,
      paragraphStart: paragraph.start,
      paragraphEnd: paragraph.end,
      paragraphIndex: index,
      complete: true,
      partialReason: null,
    };
  }

  const available = Math.max(0, maxLength - paragraph.text.length - previousSeparator.length - nextSeparator.length);
  let leftBudget = previous ? Math.min(previous.text.length, next ? Math.floor(available / 2) : available) : 0;
  let rightBudget = next ? Math.min(next.text.length, available - leftBudget) : 0;
  if (previous && leftBudget < previous.text.length && rightBudget < (next?.text.length ?? 0)) {
    const spare = available - leftBudget - rightBudget;
    const leftExtra = Math.min(spare, previous.text.length - leftBudget);
    leftBudget += leftExtra;
    rightBudget += Math.min(spare - leftExtra, (next?.text.length ?? 0) - rightBudget);
  }
  const left = previous ? previous.text.slice(previous.text.length - leftBudget) : '';
  const right = next ? next.text.slice(0, rightBudget) : '';
  const text = `${left}${previousSeparator}${paragraph.text}${nextSeparator}${right}`;
  const offset = previous ? paragraph.start - left.length - previousSeparator.length : paragraph.start;
  return {
    text,
    offset,
    coreStart: paragraph.start - offset,
    coreEnd: paragraph.end - offset,
    paragraphStart: paragraph.start,
    paragraphEnd: paragraph.end,
    paragraphIndex: index,
    complete: false,
    partialReason: 'neighbor-context-exceeds-window',
  };
}

// PG-5 (DATENVERTRAG §2.6): Inline erscheint nur ein Fehler. Optionen, Hinweise und Stil bleiben außerhalb der Inline-Anzeige.
// Bestandsbefunde ohne findingKind folgen weiterhin dem Schweregrad.
function acceptedIssue(issue) {
  const category = String(issue?.category ?? '').toUpperCase();
  if (category === 'SPELLING' || ['STYLE', 'FICTION_STYLE', 'CONSISTENCY'].includes(category)) return false;
  if (issue?.findingKind !== undefined) return issue.findingKind === 'error';
  const severity = String(issue?.severity ?? '').toLowerCase();
  return !['hint', 'suggestion', 'info'].includes(severity);
}

// An empty span is displayable only for an explicit Orthos punctuation insertion.
// Its adjacent glyph is painted by the client; it never becomes a replacement span.
export function isInlinePunctuationInsertion(issue) {
  return (
    issue?.provider === 'orthos-grammar' &&
    issue.category === 'PUNCTUATION' &&
    Array.isArray(issue.replacements) &&
    issue.replacements.some((value) => /^[.,;:!?…]$/u.test(typeof value === 'string' ? value : (value?.value ?? '')))
  );
}

// PG-5: Ersetzungen mit Ausgangsschutz je Eintrag. Zeichenketten bleiben ohne Schutzangabe (Bestandsbefund).
// F10 (D4): the one reader of replacements for the paragraph cache and the client. A missing or unknown class ranks above every class of
// EDIT_SAFETY, because the apply guard refuses it for contract 2 (fail-closed).
const editSafetyRank = (editSafety) => {
  const rank = EDIT_SAFETY.indexOf(editSafety);
  return rank < 0 ? EDIT_SAFETY.length : rank;
};

/**
 * F10 (D4): replacements with their edit safety, at most eight values, none equal to the text of the span. The same value twice keeps the
 * stricter class (order of EDIT_SAFETY); a later copy never loosens it.
 * @param {{value?: unknown, editSafety?: unknown}[]} list  entries as replacementEntries() of apply-guard.mjs reads them (both forms)
 * @param {string} expected  text of the span
 * @param {boolean} [probable]  PG-7 (Z3): the finding is a probable error; its suggestions carry suggest-only
 * @returns {{value: string, editSafety: string|undefined}[]}
 */
export function replacementEntriesFrom(list, expected, probable = false) {
  const entries = [];
  for (const item of Array.isArray(list) ? list : []) {
    const text = item?.value;
    if (typeof text !== 'string' || text.length === 0 || text.length > MAX_ISSUE_SPAN || text === expected) continue;
    // PG-7 (Z3): Vorschläge wahrscheinlicher Fehler tragen mindestens die Klasse suggest-only; die Anwendung prüft der Guard.
    const editSafety = probable ? 'suggest-only' : typeof item.editSafety === 'string' ? item.editSafety : undefined;
    const prior = entries.find((entry) => entry.value === text);
    if (prior) {
      if (editSafetyRank(editSafety) > editSafetyRank(prior.editSafety)) prior.editSafety = editSafety;
    } else if (entries.length < MAX_REPLACEMENTS) entries.push({ value: text, editSafety });
  }
  return entries;
}

// PG-5: Vertragsfelder werden nur übernommen, nie ergänzt. Relative Spans und der Anker werden auf Szenenkoordinaten gebracht.
function carriedFieldsOf(issue, job) {
  const fields = {};
  for (const key of CARRIED_FIELDS) if (issue[key] !== undefined) fields[key] = issue[key];
  if (issue.status !== undefined) fields.status = issue.status === 'stale' ? 'stale' : 'current';
  if (Array.isArray(issue.relatedSpans)) {
    fields.relatedSpans = issue.relatedSpans.slice(0, 4).flatMap((span) => {
      const start = span?.start,
        end = span?.end;
      return Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        start >= 0 &&
        end >= start &&
        end <= job.text.length
        ? [{ start: job.offset + start, end: job.offset + end }]
        : [];
    });
  }
  if (Number.isSafeInteger(issue.anchor) && issue.anchor >= 0 && issue.anchor <= job.text.length)
    fields.anchor = job.offset + issue.anchor;
  return fields;
}

function issueString(value, maximum = MAX_FIELD_CODE_UNITS) {
  return typeof value === 'string' ? value.slice(0, maximum) : '';
}

function normalizeWindowIssues(issues, job, { partial = false, sceneText } = {}) {
  const unique = new Map();
  const issueCount = Array.isArray(issues) ? issues.length : 0;
  for (let index = 0; index < Math.min(issueCount, MAX_PROVIDER_ISSUES_PER_WINDOW); index++) {
    const issue = issues[index];
    if (!acceptedIssue(issue)) continue;
    if (artificialStartCapitalization(issue, { text: job.text, offset: job.offset, sceneText })) continue;
    const localStart = issue.startOffset,
      localEnd = issue.endOffset;
    if (
      !Number.isSafeInteger(localStart) ||
      !Number.isSafeInteger(localEnd) ||
      localStart < 0 ||
      localEnd < localStart ||
      localEnd > job.text.length ||
      localEnd - localStart > MAX_ISSUE_SPAN
    )
      continue;
    const insertion = localStart === localEnd && isInlinePunctuationInsertion(issue);
    if (localStart === localEnd && !insertion) continue;
    if (localStart < job.coreStart || (insertion ? localStart > job.coreEnd : localStart >= job.coreEnd)) continue;
    const expected = job.text.slice(localStart, localEnd);
    if ((!expected && !insertion) || (typeof issue.expected === 'string' && issue.expected !== expected)) continue;
    const start = job.offset + localStart,
      end = job.offset + localEnd;
    const ruleId = issueString(issue.ruleId ?? issue.rule?.id, 200);
    const key = `${ruleId}\u0000${start}\u0000${end}`;
    const entries = replacementEntriesFrom(replacementEntries(issue), expected, isProbableError(issue));
    const replacements = entries.map((entry) => entry.value);
    if (unique.has(key)) continue;
    unique.set(key, {
      key,
      ruleId,
      message: issueString(issue.message ?? issue.title ?? ruleId),
      category: issueString(issue.category, 80),
      severity: issueString(issue.severity, 40),
      provider: issueString(issue.provider, 80),
      start,
      end,
      expected,
      replacements,
      ...(entries.some((entry) => entry.editSafety !== undefined)
        ? { replacementEditSafety: entries.map((entry) => entry.editSafety ?? null) }
        : {}),
      ...carriedFieldsOf(issue, job),
      canApply: !insertion && !expected.includes('\n\n') && issue.canApply !== false,
      ...(insertion ? { insertion: true } : {}),
      ...(partial ? { partial: true } : {}),
    });
    if (unique.size >= MAX_ISSUES_PER_PARAGRAPH) break;
  }
  return {
    issues: [...unique.values()].sort((a, b) => a.start - b.start || b.end - a.end || a.ruleId.localeCompare(b.ruleId)),
    truncated: issueCount > MAX_PROVIDER_ISSUES_PER_WINDOW,
  };
}

function storedIssue(issue, paragraphStart) {
  const { key, start, end, anchor, relatedSpans, ...fields } = issue;
  return {
    ...fields,
    localStart: start - paragraphStart,
    localEnd: end - paragraphStart,
    ...(anchor !== undefined ? { localAnchor: anchor - paragraphStart } : {}),
    ...(relatedSpans !== undefined
      ? {
          localRelatedSpans: relatedSpans.map((span) => ({
            localStart: span.start - paragraphStart,
            localEnd: span.end - paragraphStart,
          })),
        }
      : {}),
  };
}

function storedIssueBytes(issues) {
  let units = 0;
  for (const issue of issues) {
    for (const key of [
      'ruleId',
      'message',
      'category',
      'severity',
      'provider',
      'expected',
      'findingKind',
      'providerRevision',
      'configurationId',
      'configurationRevision',
      'utilityIncarnation',
      'engine',
    ])
      units += issue[key]?.length ?? 0;
    for (const replacement of issue.replacements ?? []) units += replacement.length;
    units += (issue.relatedSpans?.length ?? 0) * 4;
  }
  return units * 2;
}

function sameConfiguration(left, right) {
  return CONFIG_FIELDS.every((field) => Object.is(left?.[field], right?.[field]));
}

function issueFromEntry(issue, paragraphStart, sceneText) {
  const start = paragraphStart + issue.localStart,
    end = paragraphStart + issue.localEnd;
  if (
    start < 0 ||
    end < start ||
    (end === start && !(issue.insertion && isInlinePunctuationInsertion(issue))) ||
    end > sceneText.length ||
    sceneText.slice(start, end) !== issue.expected
  )
    return undefined;
  const { localStart, localEnd, localAnchor, localRelatedSpans, ...fields } = issue;
  return {
    ...fields,
    key: `${issue.ruleId}\u0000${start}\u0000${end}`,
    start,
    end,
    replacements: [...issue.replacements],
    canApply: !issue.expected.includes('\n\n') && issue.canApply !== false,
    ...(localAnchor !== undefined ? { anchor: paragraphStart + localAnchor } : {}),
    ...(localRelatedSpans !== undefined
      ? {
          relatedSpans: localRelatedSpans.map((span) => ({
            start: paragraphStart + span.localStart,
            end: paragraphStart + span.localEnd,
          })),
        }
      : {}),
  };
}

/**
 * Keep a bounded set of checked paragraph results and plan only dirty paragraphs
 * plus their immediate neighbors. Configuration revision fields are caller-owned
 * monotonic tokens; bump them for world, dictionary, ignore, history, dialect,
 * profile, or rule changes. No full scene text is retained by this helper.
 */
export function createLanguageParagraphCache(options = {}) {
  const maxEntries = boundedInteger(options.maxEntries, 96, 0, 512);
  const maxScenes = boundedInteger(options.maxScenes, 32, 1, 128);
  const maxTextBytes = boundedInteger(options.maxTextBytes, 512 * 1024, 0, 4 * 1024 * 1024);
  const maxIssueBytes = boundedInteger(options.maxIssueBytes, 256 * 1024, 0, 4 * 1024 * 1024);
  const maxJobs = boundedInteger(options.maxJobs, 12, 1, 64);
  const maxWindow = boundedInteger(
    options.maxWindowCodeUnits,
    MAX_PARAGRAPH_CHECK_WINDOW,
    1_000,
    MAX_PARAGRAPH_CHECK_WINDOW
  );
  const maxDirtyParagraphs = boundedInteger(options.maxDirtyParagraphs, 128, 1, 1_024);
  const ownerNumbers = new WeakMap();
  const ownerConfigurations = new WeakMap();
  const states = new Map();
  const entries = new Map();
  const slots = new Map();
  let nextOwnerNumber = 1,
    nextEntryNumber = 1,
    nextBatchNumber = 1;
  let usedTextBytes = 0,
    usedIssueBytes = 0;

  function ownerNumber(owner) {
    if (!owner || (typeof owner !== 'object' && typeof owner !== 'function'))
      throw new TypeError('Paragraph cache owner must be an object.');
    let number = ownerNumbers.get(owner);
    if (!number) {
      number = nextOwnerNumber++;
      ownerNumbers.set(owner, number);
    }
    return number;
  }

  function scopeFrom(input) {
    if (
      typeof input.projectId !== 'string' ||
      input.projectId.length < 1 ||
      input.projectId.length > 200 ||
      typeof input.sceneId !== 'string' ||
      input.sceneId.length < 1 ||
      input.sceneId.length > 200
    )
      throw new TypeError('Paragraph cache project and scene IDs are required.');
    return {
      owner: input.owner,
      ownerId: ownerNumber(input.owner),
      projectId: input.projectId,
      sceneId: input.sceneId,
      configuration: normalizeConfiguration(input),
    };
  }

  function stateKey(scope) {
    return `${scope.ownerId}\u0000${scope.projectId}\u0000${scope.sceneId}`;
  }
  function entrySlot(scopeKey, start) {
    return `${scopeKey}\u0000${start}`;
  }

  function touchState(key, state) {
    states.delete(key);
    states.set(key, state);
  }

  function removeEntry(entryId, { markDirty = false } = {}) {
    const entry = entries.get(entryId);
    if (!entry) return;
    entries.delete(entryId);
    slots.delete(entry.slot);
    usedTextBytes -= entry.textBytes;
    usedIssueBytes -= entry.issueBytes;
    if (markDirty) {
      const state = states.get(entry.scopeKey);
      if (state && Object.is(state.revision, entry.revision)) addDirty(state, entry.start);
    }
  }

  function addDirty(state, start) {
    if (state.dirtyStarts.has(start)) return true;
    if (state.dirtyStarts.size >= maxDirtyParagraphs) {
      state.dirtyOverflow = true;
      return false;
    }
    state.dirtyStarts.add(start);
    return true;
  }

  /**
   * F8 (F-B): marks a visible paragraph unchecked. When the set is full, the mark of the paragraph outside the visible area that lies
   * farthest from the caret gives way (`dirtyOverflow` stays set): that paragraph has no entry and is marked again when it is visible.
   */
  function addVisibleDirty(state, start, visibleStarts, focusOffset) {
    if (addDirty(state, start)) return true;
    let farthest;
    for (const marked of state.dirtyStarts)
      if (
        !visibleStarts.has(marked) &&
        (farthest === undefined || Math.abs(marked - focusOffset) > Math.abs(farthest - focusOffset))
      )
        farthest = marked;
    if (farthest === undefined) return false;
    state.dirtyStarts.delete(farthest);
    state.dirtyStarts.add(start);
    return true;
  }

  function removeScopeEntries(scopeKey) {
    for (const [entryId, entry] of entries) if (entry.scopeKey === scopeKey) removeEntry(entryId);
  }

  function invalidateStateKey(key) {
    const state = states.get(key);
    if (!state) return;
    states.delete(key);
    removeScopeEntries(key);
  }

  function invalidateOwner(owner) {
    for (const [key, state] of states) if (state.owner === owner) invalidateStateKey(key);
  }

  function makeState(scope, revision) {
    return {
      ...scope,
      key: stateKey(scope),
      revision,
      latestBatchId: null,
      dirtyStarts: new Set(),
      dirtyOverflow: false,
      sourceFingerprint: '',
    };
  }

  function findEntryForParagraph(state, start, text) {
    const entryId = slots.get(entrySlot(state.key, start));
    const entry = entryId === undefined ? undefined : entries.get(entryId);
    return entry && unitsEqualText(entry.textUnits, text) ? entry : undefined;
  }

  function contextMatches(entry, paragraphs, index) {
    const previous = paragraphs[index - 1]?.text ?? null,
      next = paragraphs[index + 1]?.text ?? null;
    return (
      (entry.previousUnits === null ? previous === null : unitsEqualText(entry.previousUnits, previous)) &&
      (entry.nextUnits === null ? next === null : unitsEqualText(entry.nextUnits, next))
    );
  }

  function deleteEntryAt(state, start) {
    const entryId = slots.get(entrySlot(state.key, start));
    if (entryId !== undefined) removeEntry(entryId);
  }

  /** F10 R1-1: whether an entry of `state` lies in the visible area `visible` (scene offsets of the planned text). */
  function entryVisible(entry, state, visible) {
    return (
      entry.scopeKey === state.key && entry.start < visible.end && entry.start + entry.textUnits.length > visible.start
    );
  }

  function oldestEntryOutside(state, visible) {
    for (const entry of entries.values()) if (!entryVisible(entry, state, visible)) return entry;
    return undefined;
  }

  /** F10 R1-1, R1-3: visible non-empty paragraphs without a current entry or with an unchecked mark. */
  function visibleUncheckedIn(state, paragraphs, visible) {
    let count = 0;
    for (const row of paragraphs)
      if (
        row.text.length &&
        row.start < visible.end &&
        row.end > visible.start &&
        (state.dirtyStarts.has(row.start) || !findEntryForParagraph(state, row.start, row.text))
      )
        count++;
    return count;
  }

  function storeEntry(state, paragraph, paragraphs, issues, visible) {
    const previous = paragraphs[paragraph.index - 1]?.text ?? null,
      next = paragraphs[paragraph.index + 1]?.text ?? null;
    const textUnits = copyUnits(paragraph.text),
      previousUnits = previous === null ? null : copyUnits(previous),
      nextUnits = next === null ? null : copyUnits(next);
    const localIssues = issues.map((issue) => storedIssue(issue, paragraph.start));
    const bytes = textBytes(paragraph.text) + textBytes(previous) + textBytes(next);
    const issueBytes = storedIssueBytes(localIssues);
    const slot = entrySlot(state.key, paragraph.start),
      priorId = slots.get(slot);
    if (priorId !== undefined) removeEntry(priorId);
    if (bytes > maxTextBytes || issueBytes > maxIssueBytes) {
      addDirty(state, paragraph.start);
      return false;
    }
    const entryId = nextEntryNumber++;
    const entry = {
      id: entryId,
      slot,
      scopeKey: state.key,
      start: paragraph.start,
      revision: state.revision,
      textUnits,
      previousUnits,
      nextUnits,
      localIssues,
      textBytes: bytes,
      issueBytes,
    };
    entries.set(entryId, entry);
    slots.set(slot, entryId);
    usedTextBytes += bytes;
    usedIssueBytes += issueBytes;
    while (entries.size > maxEntries || usedTextBytes > maxTextBytes || usedIssueBytes > maxIssueBytes) {
      // F10 R1-1: room is made outside the visible area of the batch first, oldest first. Only a visible paragraph that loses its entry is
      // marked unchecked; the others are planned again when they become visible.
      const victim = (visible && oldestEntryOutside(state, visible)) || entries.values().next().value;
      removeEntry(victim.id, { markDirty: !visible || entryVisible(victim, state, visible) });
    }
    return slots.get(slot) === entryId;
  }

  function currentCachedIssues(state, paragraphs, text) {
    const result = [],
      validEntryIds = [];
    for (const [entryId, entry] of entries) {
      if (entry.scopeKey !== state.key) continue;
      const paragraph = paragraphs.find((row) => row.start === entry.start);
      if (
        !paragraph ||
        !unitsEqualText(entry.textUnits, paragraph.text) ||
        !contextMatches(entry, paragraphs, paragraph.index)
      ) {
        removeEntry(entryId, { markDirty: !!paragraph });
        if (paragraph) addDirty(state, paragraph.start);
        continue;
      }
      validEntryIds.push(entryId);
      for (const stored of entry.localIssues) {
        const issue = issueFromEntry(stored, paragraph.start, text);
        if (issue) result.push(issue);
      }
    }
    for (const entryId of validEntryIds) {
      const entry = entries.get(entryId);
      if (entry) {
        entries.delete(entryId);
        entries.set(entryId, entry);
      }
    }
    return deduplicate(result);
  }

  function deduplicate(issues) {
    const unique = new Map();
    for (const issue of issues) {
      const key = issue.key ?? `${issue.ruleId}\u0000${issue.start}\u0000${issue.end}`;
      if (!unique.has(key)) unique.set(key, issue);
    }
    return [...unique.values()]
      .sort((a, b) => a.start - b.start || b.end - a.end || a.ruleId.localeCompare(b.ruleId))
      .slice(0, MAX_ISSUES_PER_SCENE);
  }

  function mapOldParagraph(oldParagraph, oldText, change, newParagraphs, newAffected) {
    let expectedStart;
    if (oldParagraph.end <= change.start) expectedStart = oldParagraph.start;
    else if (oldParagraph.start >= change.beforeEnd) expectedStart = oldParagraph.start + change.delta;
    else return undefined;
    const current = newParagraphs.find((row) => row.start === expectedStart && row.text === oldParagraph.text);
    return current && !newAffected.has(current.index) ? current : undefined;
  }

  function buildWindowJob(paragraphs, index, activeOffset, maxLength, batchId) {
    const window = boundedContextWindow(paragraphs, index, activeOffset, maxLength);
    return { id: `${batchId}:${index}`, ...window };
  }

  function evictOldestScene() {
    const key = states.keys().next().value;
    if (key !== undefined) invalidateStateKey(key);
  }

  function plan(input = {}) {
    if (input.isComposing === true || /composition/i.test(String(input.inputType ?? ''))) {
      return {
        status: 'deferred-composition',
        jobs: [],
        cachedIssues: [],
        complete: false,
        partial: true,
        reason: 'composition-active',
      };
    }
    if (typeof input.text !== 'string') throw new TypeError('Paragraph source must be text.');
    const scope = scopeFrom(input),
      key = stateKey(scope),
      revision = normalizeRevision(input.revision, 'revision');
    if (revision === null) throw new TypeError('A project revision is required.');
    const fromRevision = normalizeRevision(input.fromRevision, 'source revision');
    const historyInput = /^history(?:Undo|Redo)$/u.test(String(input.inputType ?? ''));
    let state = states.get(key),
      invalidation;
    if (historyInput) {
      invalidateOwner(scope.owner);
      state = undefined;
      invalidation = 'history-change';
    }
    const ownerConfiguration = ownerConfigurations.get(scope.owner);
    if (ownerConfiguration && !sameConfiguration(ownerConfiguration, scope.configuration)) {
      invalidateOwner(scope.owner);
      state = undefined;
      invalidation = 'configuration-change';
    }
    ownerConfigurations.set(scope.owner, scope.configuration);
    if (state && state.owner !== scope.owner) {
      invalidateStateKey(key);
      state = undefined;
      invalidation = 'owner-change';
    }
    if (state && !Object.is(state.revision, fromRevision)) {
      invalidateStateKey(key);
      state = undefined;
      invalidation = 'revision-gap';
    }

    let paragraphs;
    try {
      paragraphs = splitLanguageParagraphs(input.text);
    } catch (error) {
      if (error?.code !== 'PARAGRAPH_COUNT_LIMIT') throw error;
      invalidateStateKey(key);
      return {
        status: 'partial',
        batchId: nextBatchNumber++,
        owner: scope.owner,
        projectId: scope.projectId,
        sceneId: scope.sceneId,
        configuration: scope.configuration,
        revision,
        fromRevision,
        jobs: [],
        cachedIssues: [],
        complete: false,
        partial: true,
        reason: 'paragraph-count-limit',
        invalidation: invalidation ?? null,
      };
    }
    let oldParagraphs = [],
      oldText = input.previousText,
      affectedOld = new Set(),
      affectedNew = new Set();
    if (state && typeof oldText !== 'string') {
      invalidateStateKey(key);
      state = undefined;
      invalidation = 'missing-source-text';
    }
    if (state && fingerprint(oldText) !== state.sourceFingerprint) {
      invalidateStateKey(key);
      state = undefined;
      invalidation = 'source-snapshot-gap';
    }
    if (state) {
      try {
        oldParagraphs = splitLanguageParagraphs(oldText);
      } catch (error) {
        if (error?.code !== 'PARAGRAPH_COUNT_LIMIT') throw error;
        invalidateStateKey(key);
        state = undefined;
        invalidation = 'paragraph-count-limit';
      }
    }
    if (state) {
      const change = prefixSuffixChange(oldText, input.text);
      if (oldText !== input.text) {
        affectedOld = withNeighbors(
          touchedParagraphs(oldParagraphs, oldText.length, change.start, change.beforeEnd),
          oldParagraphs.length
        );
        affectedNew = withNeighbors(
          touchedParagraphs(paragraphs, input.text.length, change.start, change.afterEnd),
          paragraphs.length
        );
      }
      const dirtyNext = new Set();
      for (const oldStart of state.dirtyStarts) {
        const oldParagraph = oldParagraphs.find((row) => row.start === oldStart);
        if (!oldParagraph) {
          state.dirtyOverflow = true;
          continue;
        }
        const mapped = mapOldParagraph(oldParagraph, oldText, change, paragraphs, affectedNew);
        if (mapped) dirtyNext.add(mapped.start);
      }
      state.dirtyStarts = dirtyNext;
      for (const paragraphIndex of affectedNew) addDirty(state, paragraphs[paragraphIndex].start);

      const stateEntries = [...entries.values()].filter((entry) => entry.scopeKey === key);
      for (const entry of stateEntries) slots.delete(entry.slot);
      for (const entry of stateEntries) {
        const oldParagraph = oldParagraphs.find(
          (row) => row.start === entry.start && unitsEqualText(entry.textUnits, row.text)
        );
        if (!oldParagraph) {
          removeEntry(entry.id);
          continue;
        }
        if (!contextMatches(entry, oldParagraphs, oldParagraph.index)) {
          const mapped = mapOldParagraph(oldParagraph, oldText, change, paragraphs, affectedNew);
          if (mapped) addDirty(state, mapped.start);
          removeEntry(entry.id);
          continue;
        }
        const mapped = mapOldParagraph(oldParagraph, oldText, change, paragraphs, affectedNew);
        if (!mapped || affectedOld.has(oldParagraph.index) || !contextMatches(entry, paragraphs, mapped.index)) {
          if (mapped && !affectedNew.has(mapped.index)) addDirty(state, mapped.start);
          removeEntry(entry.id);
          continue;
        }
        entry.start = mapped.start;
        entry.revision = revision;
        entry.slot = entrySlot(key, mapped.start);
        const collision = slots.get(entry.slot);
        if (collision !== undefined && collision !== entry.id) removeEntry(collision);
        slots.set(entry.slot, entry.id);
      }
      state.revision = revision;
      state.configuration = scope.configuration;
      state.sourceFingerprint = fingerprint(input.text);
      state.latestBatchId = null;
      touchState(key, state);
    } else {
      state = makeState(scope, revision);
      state.sourceFingerprint = fingerprint(input.text);
      states.set(key, state);
      touchState(key, state);
    }

    // A cold or newly visited region must cover every paragraph that the old
    // bounded check covered, rather than silently dropping all but three.
    const inlineWindow = inlineParagraphWindowBounds(input.text, input.activeOffset);
    const visibleScope = paragraphs.filter(
      (row) => row.text.length && row.start < inlineWindow.end && row.end > inlineWindow.start
    );
    const focusOffset = Number.isSafeInteger(input.activeOffset)
      ? input.activeOffset
      : affectedNew.size
        ? paragraphs[[...affectedNew].sort((a, b) => a - b)[0]]?.start
        : (paragraphs[0]?.start ?? 0);
    const visibleStarts = new Set(visibleScope.map((row) => row.start));
    for (const paragraph of visibleScope) {
      const cached = entries.get(slots.get(entrySlot(key, paragraph.start)));
      if (!cached) addVisibleDirty(state, paragraph.start, visibleStarts, focusOffset);
    }

    // Empty paragraphs have no possible issue start; adjacent non-empty targets carry their context.
    for (const paragraph of paragraphs) if (!paragraph.text.length) state.dirtyStarts.delete(paragraph.start);

    const cacheIssues = currentCachedIssues(state, paragraphs, input.text);
    // F10 R1-1: visible paragraphs first, then by distance to the caret: no piece goes outside the visible area while a visible paragraph
    // is unchecked.
    const outside = (row) => (visibleStarts.has(row.start) ? 0 : 1);
    // F10 R1-2: a paragraph longer than the job window is never cached, and its piece and those of its neighbours carry more text than the
    // window around the caret. Outside the visible area such paragraphs wait until they are visible; there the client takes the window.
    const exceedsWindow = (row) => row !== undefined && row.text.length > maxWindow;
    const nearLong = (row) => [row, paragraphs[row.index - 1], paragraphs[row.index + 1]].some(exceedsWindow);
    const dirtyRows = [...state.dirtyStarts]
      .map((start) => paragraphs.find((row) => row.start === start))
      .filter(Boolean);
    const dirtyIndices = dirtyRows
      .filter((row) => visibleStarts.has(row.start) || !nearLong(row))
      .sort(
        (a, b) =>
          outside(a) - outside(b) ||
          Math.abs(a.start - focusOffset) - Math.abs(b.start - focusOffset) ||
          a.start - b.start
      );
    const deferredStarts = dirtyIndices.slice(maxJobs).map((row) => row.start);
    const selected = dirtyIndices.slice(0, maxJobs);
    const selectedStarts = new Set(selected.map((row) => row.start));
    const coverageLimited = visibleScope.some(
      (row) => state.dirtyStarts.has(row.start) && !selectedStarts.has(row.start)
    );
    // F10: more visible non-empty paragraphs than the cache holds (entries, dirty marks): follow-up steps cannot cover them all.
    const visibleExceedsCache = visibleScope.length > Math.min(maxEntries, maxDirtyParagraphs);
    // F10 R1-2: a paragraph longer than the job window is visible or next to a planned piece: the client keeps the window path here.
    const paragraphExceedsWindow = visibleScope.some(exceedsWindow) || selected.some(nearLong);
    const batchId = nextBatchNumber++;
    const jobs = selected
      .filter((row) => row.text.length > 0)
      .map((row) => buildWindowJob(paragraphs, row.index, focusOffset, maxWindow, batchId));
    const skippedEmpty = selected.filter((row) => !row.text.length).map((row) => row.start);
    for (const start of skippedEmpty) state.dirtyStarts.delete(start);
    state.latestBatchId = batchId;
    const partial = state.dirtyOverflow || deferredStarts.length > 0 || jobs.some((job) => !job.complete);
    // F10 R1-2: paragraphs that wait outside the visible area leave nothing to plan; they make no partial plan (the client would take the
    // window for it far from them).
    const waiting = dirtyRows.length - dirtyIndices.length;
    const status =
      jobs.length === 0
        ? state.dirtyStarts.size > waiting
          ? 'partial'
          : 'cache-hit'
        : invalidation
          ? 'cold-after-invalidation'
          : stateEntriesFor(key, entries)
            ? 'incremental'
            : 'cold';
    return {
      status,
      batchId,
      owner: scope.owner,
      projectId: scope.projectId,
      sceneId: scope.sceneId,
      configuration: scope.configuration,
      revision,
      fromRevision,
      jobs,
      cachedIssues: cacheIssues,
      complete: jobs.length === 0 && state.dirtyStarts.size === 0 && !state.dirtyOverflow,
      partial,
      coverageLimited,
      visibleExceedsCache,
      paragraphExceedsWindow,
      // F10 R1-1, R1-3: unchecked visible paragraphs before this batch (apply returns the number after it).
      visibleUnchecked: visibleUncheckedIn(state, paragraphs, inlineWindow),
      checkedWindow: inlineWindow,
      deferredParagraphStarts: deferredStarts,
      invalidation: invalidation ?? null,
      sourceFingerprint: fingerprint(input.text),
    };
  }

  function stateEntriesFor(key, entryMap) {
    for (const entry of entryMap.values()) if (entry.scopeKey === key) return true;
    return false;
  }

  function cancel(batch) {
    if (!batch || typeof batch !== 'object') return false;
    let key;
    try {
      key = stateKey({ ...scopeFrom(batch), ownerId: ownerNumber(batch.owner) });
    } catch {
      return false;
    }
    const state = states.get(key);
    if (!state || state.latestBatchId !== batch.batchId) return false;
    state.latestBatchId = null;
    return true;
  }

  function currentMatches(batch, current, state) {
    if (!batch || !current || !state || state.latestBatchId !== batch.batchId) return false;
    let scope;
    try {
      scope = scopeFrom(current);
    } catch {
      return false;
    }
    return (
      batch.owner === scope.owner &&
      batch.projectId === scope.projectId &&
      batch.sceneId === scope.sceneId &&
      Object.is(batch.revision, normalizeRevision(current.revision, 'current revision')) &&
      sameConfiguration(batch.configuration, scope.configuration) &&
      state.owner === scope.owner &&
      Object.is(state.revision, batch.revision) &&
      sameConfiguration(state.configuration, batch.configuration) &&
      typeof current.text === 'string' &&
      fingerprint(current.text) === batch.sourceFingerprint &&
      state.sourceFingerprint === batch.sourceFingerprint
    );
  }

  function apply(batch, response = {}, current = {}) {
    let scope, state;
    try {
      scope = scopeFrom(batch);
      state = states.get(stateKey(scope));
    } catch {}
    const providerRows = [];
    const allowedJobIds = new Set(
      Array.isArray(batch?.jobs) ? batch.jobs.map((job) => job?.id).filter((id) => typeof id === 'string') : []
    );
    const resultRows = Array.isArray(response.results) ? response.results : [];
    for (let index = 0; index < Math.min(resultRows.length, MAX_PROVIDER_ROWS_PER_BATCH); index++) {
      const row = resultRows[index];
      if (row && typeof row.jobId === 'string' && allowedJobIds.has(row.jobId)) providerRows.push(row);
    }
    const providerStatus =
      response.providerStatus ??
      providerRows.reduce((merged, row) => ({ ...merged, ...(row?.providerStatus ?? {}) }), null);
    if (!currentMatches(batch, current, state))
      return { accepted: false, status: 'stale', complete: false, issues: [], providerStatus };
    const byJob = new Map(
      providerRows.filter((row) => row && typeof row.jobId === 'string').map((row) => [row.jobId, row])
    );
    const text = current.text;
    const paragraphs = splitLanguageParagraphs(text);
    // F10 R1-1: the visible area the batch was planned for (currentMatches: the text is the planned one).
    const visible = windowOf(batch.checkedWindow);
    const partialIssues = [];
    let unavailable = false;
    for (const job of batch.jobs) {
      const result = byJob.get(job.id);
      const unavailableResult =
        !result ||
        !Array.isArray(result.issues) ||
        response.status === 'unavailable' ||
        response.checked === false ||
        result.status === 'unavailable' ||
        result.checked === false;
      if (unavailableResult) {
        unavailable = true;
        continue;
      }
      // M5 fail-closed: without the grammar core the window is only partial. Its other findings stay visible, but nothing is cached,
      // so the paragraphs are checked again after the core is back, and the result never counts as checked.
      const grammarDown =
        grammarStatusOf(result.providerStatus) === 'unavailable' || grammarStatusOf(providerStatus) === 'unavailable';
      const normalized = normalizeWindowIssues(result.issues, job, {
        partial: !job.complete || result.complete === false || grammarDown,
        sceneText: text,
      });
      const findings = normalized.issues;
      if (!job.complete || result.complete === false || normalized.truncated || grammarDown) {
        partialIssues.push(...findings);
        continue;
      }
      const paragraph = paragraphs[job.paragraphIndex];
      if (
        !paragraph ||
        paragraph.start !== job.paragraphStart ||
        paragraph.end !== job.paragraphEnd ||
        paragraph.text.length !== job.paragraphEnd - job.paragraphStart
      ) {
        unavailable = true;
        continue;
      }
      const owned = findings.filter(
        (issue) =>
          issue.start >= paragraph.start &&
          (issue.insertion ? issue.start <= paragraph.end : issue.start < paragraph.end) &&
          text.slice(issue.start, issue.end) === issue.expected
      );
      const stored = storeEntry(state, paragraph, paragraphs, owned, visible);
      // F10 R1-1: a checked paragraph outside the visible area that the cache cannot keep is dropped like an evicted one.
      const outsideVisible = visible && (paragraph.start >= visible.end || paragraph.end <= visible.start);
      if (stored || outsideVisible) state.dirtyStarts.delete(paragraph.start);
      else unavailable = true;
    }
    const issues = deduplicate([...currentCachedIssues(state, paragraphs, text), ...partialIssues]);
    state.latestBatchId = null;
    const complete = state.dirtyStarts.size === 0 && !state.dirtyOverflow && !unavailable && partialIssues.length === 0;
    return {
      accepted: true,
      status: unavailable ? 'unavailable' : complete ? 'checked' : 'partial',
      complete,
      partial: !complete,
      issues,
      providerStatus,
      deferredParagraphStarts: [...state.dirtyStarts],
      // F10 R1-1, R1-3: unchecked visible paragraphs after this batch. The client ends follow-up steps that do not lower it and shows the
      // partial mark while it is above 0; `complete` keeps counting every paragraph of the scene.
      ...(visible ? { visibleUnchecked: visibleUncheckedIn(state, paragraphs, visible) } : {}),
    };
  }

  function invalidate({ owner, sceneId } = {}) {
    if (owner === undefined) {
      for (const key of [...states.keys()]) invalidateStateKey(key);
      return;
    }
    for (const [key, state] of [...states])
      if (state.owner === owner && (sceneId === undefined || state.sceneId === sceneId)) invalidateStateKey(key);
  }

  function stats() {
    return {
      entries: entries.size,
      scenes: states.size,
      textBytes: usedTextBytes,
      issueBytes: usedIssueBytes,
      maxEntries,
      maxScenes,
      maxTextBytes,
      maxIssueBytes,
    };
  }

  return { plan, apply, cancel, invalidate, stats };
}
