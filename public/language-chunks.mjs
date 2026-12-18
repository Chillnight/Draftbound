import { isProbableError } from '../language-engine/context/apply-guard.mjs'; // PG-7: wahrscheinlicher Fehler (G34)
export { isProbableError };
// These rules infer a sentence start from the beginning of their supplied text.
// A bounded window is not proof of a paragraph start. Only suppress its first
// word, never a subsequent sentence or a real paragraph start in the source.
export function artificialStartCapitalization(issue, { text, offset = 0, sceneText } = {}) {
  if (
    !['OG-DE-GROSS-0002', 'OG-DE-GROSS-0005'].includes(issue?.ruleId) ||
    offset <= 0 ||
    typeof text !== 'string' ||
    typeof sceneText !== 'string'
  )
    return false;
  const start = issue.startOffset;
  if (!Number.isSafeInteger(start) || start < 0 || start > text.length || !/^[\s„»"‚‹]*$/u.test(text.slice(0, start)))
    return false;
  const absolute = offset + start;
  if (
    !Number.isSafeInteger(offset) ||
    absolute > sceneText.length ||
    sceneText.slice(offset, offset + text.length) !== text
  )
    return true;
  const paragraph = sceneText.lastIndexOf('\n\n', Math.max(0, absolute - 1));
  const prefix = sceneText.slice(paragraph < 0 ? 0 : paragraph + 2, absolute);
  return !/^[\s„»"‚‹]*$/u.test(prefix);
}
// Bounded scene windows with sentence/paragraph boundary preference and contextual overlap.
// All indices are JavaScript UTF-16 indices, like DOM ranges and LanguageTool offsets.
export function* languageChunks(text, { size = 10000, overlap = 600 } = {}) {
  if (
    typeof text !== 'string' ||
    !Number.isInteger(size) ||
    size < 1000 ||
    size > 12000 ||
    !Number.isInteger(overlap) ||
    overlap < 0 ||
    overlap > 1000 ||
    size + 2 * overlap + 2 > 12000
  )
    throw Error('Invalid language chunk');
  // PG-5 Runde 2 (CONTEXT-DATENVERTRAG §2.5): Eine leere Szene hat genau ein Fenster [0,0), das den Anker 0 besitzt.
  if (text.length === 0) {
    yield { text: '', offset: 0, coreStart: 0, coreEnd: 0, sceneCoreStart: 0, sceneCoreEnd: 0 };
    return;
  }
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + size);
    if (end < text.length) {
      const window = text.slice(Math.max(start + Math.floor(size * 0.6), end - 2000), end);
      const matches = [...window.matchAll(/(?:\n\n|[.!?][”’»“"']?\s+)/gu)];
      if (matches.length) end = end - window.length + matches.at(-1).index + matches.at(-1)[0].length;
      if (end > start && /[\uD800-\uDBFF]/u.test(text[end - 1]) && /[\uDC00-\uDFFF]/u.test(text[end])) end--;
    }
    let contextStart = Math.max(0, start - overlap),
      contextEnd = Math.min(text.length, end + overlap);
    if (contextStart > 0 && /[\uDC00-\uDFFF]/u.test(text[contextStart])) contextStart--;
    if (contextEnd < text.length && /[\uD800-\uDBFF]/u.test(text[contextEnd - 1])) contextEnd++;
    yield {
      text: text.slice(contextStart, contextEnd),
      offset: contextStart,
      coreStart: start,
      coreEnd: end,
      sceneCoreStart: start,
      sceneCoreEnd: end,
    };
    start = end;
  }
}
// GENRE: Beginnt ein Prüffenster an einem Zeilenanfang des Szenentexts (Textanfang oder Zeilenumbruch davor)? Eine Chat-Zeile erkennt die Engine nur dort
// am Präfix; ein Fenster mitten in einer Zeile (F7-Fenster mit Überlappung, Inline-Fenster bei Überlänge) bekommt lineStart: false.
export function windowStartsAtLine(sceneText, offset) {
  return offset === 0 || sceneText[offset - 1] === '\n';
}
// PG-5 (CONTEXT-DATENVERTRAG §2.5, Besitzregel): Der Anker eines Befunds ist insertion.offset, sonst der Start des Primärspans.
// Beide Werte sind fensterlokal; der Aufrufer rechnet sie in Szenenkoordinaten um.
export function anchorOf(issue) {
  const offset = Number.isSafeInteger(issue?.insertion?.offset) ? issue.insertion.offset : issue?.startOffset;
  return Number.isSafeInteger(offset) ? offset : undefined;
}
// PG-5: Das Fenster besitzt den Anker im Kernbereich [sceneCoreStart, sceneCoreEnd). Ein Anker am Szenenende
// (Anker = Szenenlänge) gehört genau dem letzten Fenster (sceneCoreEnd = Szenenlänge). Eine leere Szene hat das Fenster [0,0),
// das den Anker 0 besitzt.
export function ownsAnchor(anchor, window, sceneLength) {
  if (
    !Number.isSafeInteger(anchor) ||
    !Number.isSafeInteger(window?.sceneCoreStart) ||
    !Number.isSafeInteger(window?.sceneCoreEnd) ||
    !Number.isSafeInteger(sceneLength)
  )
    return false;
  if (anchor < window.sceneCoreStart || anchor > sceneLength) return false;
  return anchor < window.sceneCoreEnd || (anchor === sceneLength && window.sceneCoreEnd === sceneLength);
}
// W6-Nacharbeit-2 (Teil 3): pieces of one scene for the whole-scene style pass (checkScope 'style'). Pieces never overlap;
// a cut prefers a paragraph break, then a sentence end, and never splits a surrogate pair. Only scenes above `max` are cut.
// W6-Nacharbeit-3: the pieces are transport units only. Several pieces travel as one style session and the background
// process evaluates the reassembled scene once (language-engine/style-session.mjs), so a cut never splits a finding.
export function* styleSegments(text, { max = 500000 } = {}) {
  if (typeof text !== 'string' || !Number.isInteger(max) || max < 1000) throw Error('Invalid style segment');
  let start = 0;
  while (start < text.length) {
    let end = Math.min(text.length, start + max);
    if (end < text.length) {
      const floor = start + Math.floor(max * 0.5);
      const paragraph = text.lastIndexOf('\n\n', end - 2);
      if (paragraph >= floor) end = paragraph + 2;
      else {
        const sentence = text.lastIndexOf('. ', end - 2);
        if (sentence >= floor) end = sentence + 2;
      }
      if (end > start && /[\uD800-\uDBFF]/u.test(text[end - 1]) && /[\uDC00-\uDFFF]/u.test(text[end])) end--;
    }
    yield { text: text.slice(start, end), offset: start };
    start = end;
  }
}
// PG-5 Runde 2 (P5-03): Prüfart je Befund. Fehler bleiben bei ihrer Kategorie; Optionen und Hinweise zählen getrennt, Stil bleibt Stil.
const REVIEW_KIND_BY_CATEGORY = Object.freeze({
  SPELLING: 'spelling',
  GRAMMAR: 'grammar',
  ORTHOGRAPHY: 'grammar',
  PUNCTUATION: 'formatting',
  TYPOGRAPHY: 'formatting',
  STYLE: 'style',
  FICTION_STYLE: 'style',
  CONSISTENCY: 'style',
});
const FINDING_KIND_LABELS = Object.freeze({
  option: { de: 'Option', en: 'Option' },
  hint: { de: 'Hinweis', en: 'Hint' },
  style: { de: 'Stil', en: 'Style' },
});
export function reviewKindOf(issue) {
  // Older JS findings encode an option as severity=info, without findingKind.
  if (issue?.findingKind == null && issue?.severity === 'info') return 'option';
  // F9-DE: a JS finding with severity=suggestion and no findingKind takes the engine's own kind (findingKindOf in
  // language-engine/orthos-grammar/gleichwertig.mjs, which the renderer may not import; tests/fable-f9de-js.test.mjs keeps both
  // equal): style in a style category, else a hint, not the category of an error (a regional spelling hint is no "Satzbau" error).
  if (issue?.findingKind == null && issue?.severity === 'suggestion')
    return issue.category === 'STYLE' || issue.category === 'FICTION_STYLE' ? 'style' : 'hint';
  if (issue?.findingKind === 'option' || issue?.findingKind === 'hint') return issue.findingKind;
  if (issue?.findingKind === 'style') return 'style';
  return REVIEW_KIND_BY_CATEGORY[issue?.category] ?? 'style';
}
// Beschriftung der Befundart für Karte und Kontextmenü (Text, keine reine Farbkodierung). Fehler liefern null: dort gilt die Kategorie.
export function findingKindLabel(findingKind, en = false) {
  if (!Object.hasOwn(FINDING_KIND_LABELS, findingKind)) return null;
  return en ? FINDING_KIND_LABELS[findingKind].en : FINDING_KIND_LABELS[findingKind].de;
}
// PG-7 (G34, Z1, Z5): Beschriftung eines wahrscheinlichen Fehlers (findingKind error, certainty likely). Andere Arten bleiben unverändert.
const PROBABLE_ERROR_LABEL = Object.freeze({ de: 'wahrscheinlicher Fehler', en: 'probable error' });
// Beschriftung für F7-Karte und Kontextmenü: wahrscheinlicher Fehler, sonst Option, Hinweis oder Stil. Sichere Fehler liefern null.
export function findingLabel(issue, en = false) {
  if (isProbableError(issue)) return en ? PROBABLE_ERROR_LABEL.en : PROBABLE_ERROR_LABEL.de;
  return findingKindLabel(issue?.findingKind ?? (issue?.severity === 'info' ? 'option' : undefined), en);
}
// PG-7 (Z4): sicherer Fehler = Rechtschreibung, Formatierung oder Satzbau, dessen Sicherheit nicht likely, ambiguous oder unknown ist.
export function isCertainError(issue) {
  return (
    ['spelling', 'formatting', 'grammar'].includes(issue?.kind ?? reviewKindOf(issue)) &&
    !['likely', 'ambiguous', 'unknown'].includes(issue?.certainty)
  );
}
// Filterwerte der F7-Ansicht im bestehenden Filtermechanismus: all, Prüfart (Kategorie, option, hint, style), likely, certain.
export function reviewFilterMatches(issue, value) {
  if (value === 'all') return true;
  if (value === 'likely') return isProbableError(issue);
  if (value === 'certain') return isCertainError(issue);
  const kind = issue?.kind ?? reviewKindOf(issue);
  // Punctuation is still counted once as formatting. Authors also look for commas under grammar.
  if (value === 'punctuation') return issue?.category === 'PUNCTUATION';
  if (value === 'grammar' && kind === 'formatting' && issue?.category === 'PUNCTUATION') return true;
  return kind === value;
}
/** Select only the displayed, verified spacing edit. Edited proposals and manual hints stay individual choices. */
export function selectableFormatting(issue, replacement) {
  if (!issue || issue.canApply === false || replacement !== issue.replacement || typeof replacement !== 'string') return false;
  if (issue.safeAutoApply) return true;
  if (issue.suggestions?.length !== 1 || issue.suggestions[0] !== replacement) return false;
  const rule = issue.ruleId;
  if (rule === 'DB-TYPO-0001' || rule === 'OG-DE-ZEICHEN-0013') {
    return /^ {2,}$/u.test(issue.expected) && replacement === ' ' &&
      /\p{L}$/u.test(issue.contextBefore || '') && /^\p{L}/u.test(issue.contextAfter || '');
  }
  return rule === 'DB-TYPO-0003' && /^ +,$/u.test(issue.expected) && replacement === ',' &&
    /\p{L}$/u.test(issue.contextBefore || '') && /^ \p{L}/u.test(issue.contextAfter || '');
}

/**
 * A review chunk or inline window carries the two providers' independent guards.
 * Present just the usable, manual correction when both edits delete the very same
 * period. Never merge provider metadata, promote an edit or hide a different fix.
 */
export function distinctDialogueEdits(items, deletions = new Map()) {
  for (const item of items) {
    if (item.ruleId !== 'DB-DE-DIALOG-0001' || item.category !== 'PUNCTUATION' ||
        item.provider !== 'draftbound' || !item.canApply || item.safeAutoApply ||
        (item.findingKind && item.findingKind !== 'error')) continue;
    const values = item.suggestions ?? item.replacements;
    const text = item.expected;
    if (typeof text !== 'string' || values?.length !== 1 || typeof values[0] !== 'string') continue;
    const index = text.indexOf('.');
    const start = item.sceneStartOffset ?? item.start;
    const end = item.sceneEndOffset ?? item.end;
    if (index < 0 || !Number.isSafeInteger(start) || end !== start + text.length ||
        values[0] !== text.slice(0, index) + text.slice(index + 1)) continue;
    deletions.set(start + index, item.sceneId);
  }
  if (!deletions.size) return items;
  return items.filter(item => {
    if (item.ruleId !== 'OG-DE-ZEICHEN-0019' || item.provider !== 'orthos-grammar' ||
        item.category !== 'PUNCTUATION' || item.findingKind !== 'error' || item.expected !== '.') return true;
    const start = item.sceneStartOffset ?? item.start;
    if (!deletions.has(start) || deletions.get(start) !== item.sceneId ||
        (item.sceneEndOffset ?? item.end) !== start + 1) return true;
    // Inline normalization omits empty replacements. F7 keeps an explicit deletion.
    const values = item.suggestions ?? item.replacements;
    return !(values?.length === 1 && values[0] === '') && !(item.sceneStartOffset === undefined && !values?.length);
  });
}

/** One review chunk belongs to one scene. Prefer the guarded Orthos option for identical manual spacing edits. */
export function uniqueReviewSpacingEdits(items, dialogueDeletions) {
  items = distinctDialogueEdits(items, dialogueDeletions);
  const options = new Map();
  for (const item of items) {
    if (item.ruleId === 'OG-DE-ZEICHEN-0013' && item.kind === 'option' && item.canApply &&
        item.suggestions.length === 1 && item.replacement === ' ') {
      options.set(item.sceneStartOffset, item);
    }
  }
  if (!options.size) return items;
  return items.filter(item => {
    if (item.ruleId !== 'DB-TYPO-0001' || item.safeAutoApply ||
        item.suggestions.length !== 1 || item.replacement !== ' ') return true;
    const option = options.get(item.sceneStartOffset);
    return !option || item.sceneId !== option.sceneId || item.sceneEndOffset !== option.sceneEndOffset ||
      item.sourceExpected !== option.sourceExpected;
  });
}

export function sceneIssueToReview(issue, { chapter, scene, flatStart = 0, text, blocks = scene.blocks }) {
  const start = issue.startOffset,
    end = issue.endOffset;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end > text.length)
    return;
  let cursor = 0;
  for (let index = 0; index < blocks.length; index++) {
    const value = blocks[index].runs.map((r) => r.text).join(''),
      limit = cursor + value.length;
    if (start >= cursor && start <= limit) {
      const singleBlock = end <= limit;
      const suggestions = (issue.replacements ?? [])
        .map((r) => (typeof r === 'string' ? r : r.value))
        .filter((r) => typeof r === 'string');
      const alternatives = [
        ...new Set(
          (Array.isArray(issue.alternatives) ? issue.alternatives : []).filter(
            (value) => typeof value === 'string' && value.length > 0 && value.length <= 100
          )
        ),
      ].slice(0, 4);
      return {
        ...issue,
        sceneStartOffset: start,
        sceneEndOffset: end,
        // Keep the provider's span contract intact for verifyBeforeApply. `expected` below
        // is the display/apply span local to the flattened chapter block and may be shorter
        // than the scene span when a finding crosses a block boundary.
        sourceExpected: issue.expected,
        rule: issue.ruleId,
        kind: reviewKindOf(issue),
        chapterId: chapter.id,
        chapterTitle: chapter.title,
        sceneId: scene.id,
        sceneBlockIndex: index,
        blockIndex: flatStart + index,
        start: start - cursor,
        end: Math.min(end, limit) - cursor,
        expected: value.slice(start - cursor, Math.min(end, limit) - cursor),
        contextBefore: value.slice(Math.max(0, start - cursor - 16), start - cursor),
        contextAfter: value.slice(Math.min(end, limit) - cursor, Math.min(end, limit) - cursor + 16),
        suggestions: singleBlock ? suggestions : [],
        alternatives: singleBlock ? alternatives : [],
        ...(singleBlock && suggestions.length ? { replacement: suggestions[0] } : {}),
        canApply: singleBlock && issue.canApply !== false,
        safeAutoApply:
          singleBlock &&
          issue.canApply !== false &&
          issue.isAutoFixSafe === true &&
          (issue.autoFixSafety ?? issue.safety) === 'SAFE' &&
          !isProbableError(issue),
      };
    }
    cursor = limit + 2;
  }
}
