import { loadLexicalData } from './context/lexical-data.mjs';
import { createMorphologyDictionary } from './morphology-fsa.mjs';
import { hyphenate } from './hyphenate.mjs';
import { loadOrthosArtifact } from '../desktop/orthos-loader.mjs';

const WORD_END = /([\p{L}\p{M}]+(?:[-\u2010\u2011][\p{L}\p{M}]+)*)([-\u00ad\u2010\u2011])$/u;
const WORD_START = /^([\p{L}\p{M}]{1,80})(?=$|[^\p{L}\p{M}\p{N}])/u;
const CONTINUATIONS = new Set(['und', 'oder', 'bzw', 'sowie', 'and', 'or']);
const MAX_BOUNDARIES = 20_000;

/** Per-import, bounded join decisions. No spelling settings or user dictionaries are changed. */
export function createPdfLineJoiner(morphology = null, { orthos = null } = {}) {
  let reviewed = 0, hiddenCandidates = 0, unresolved = 0, paragraphContinuations = 0;
  const known = word => morphology?.lookup(word.normalize('NFC')).length > 0;
  const knownForm = word => known(word) || known(word.toLowerCase())
    || known(word[0].toUpperCase() + word.slice(1));
  // Use the existing productive compound/inflection analysis, never manuscript word lists.
  // No project overlay or spelling preferences participate in import reconstruction.
  const spellingKnown = word => orthos && ['DE', 'AT', 'CH'].some(region => orthos.check(word.normalize('NFC'), region));
  return {
    mayHaveHiddenHyphen(before, after) {
      if (hiddenCandidates >= MAX_BOUNDARIES) return false;
      const left = /(?:^|[^\p{L}\p{M}])([\p{L}\p{M}]{1,60})$/u.exec(before.slice(-82))?.[1];
      const right = WORD_START.exec(after)?.[1];
      if (!left || !right || !/^\p{Ll}/u.test(right) || left.length + right.length > 80) return false;
      hiddenCandidates++;
      return knownForm(left + right) && !(knownForm(left) && knownForm(right));
    },
    noteParagraphBreak(before, after) {
      if (/[\p{L}\p{M}][-\u2010\u00ad]$/u.test(before) && this.mayHaveHiddenHyphen(before.slice(0, -1), after)) {
        paragraphContinuations++;
      }
    },
    get paragraphContinuations() { return paragraphContinuations; },
    join(before, after) {
      // Inspect only a bounded suffix, rather than rescanning an accumulating PDF paragraph.
      const tail = before.slice(-256), end = WORD_END.exec(tail), start = WORD_START.exec(after);
      const offset = end ? before.length - tail.length + end.index : 0;
      if (!end || !start) return `${before} ${after}`;
      const attachedPrefix = offset > 0 && /[\p{L}\p{M}\p{N}@/\\_.:#%\-]/u.test(before[offset - 1]);
      const attachedSuffix = /^(?:[@/\\_#]|\.[\p{L}\p{N}])/u.test(after.slice(start[1].length));
      if (attachedPrefix || attachedSuffix) return `${before} ${after}`;
      const [, left, mark] = end, right = start[1];
      // Supplementary hyphens introduce a separate word, not a continuation of this one.
      if (CONTINUATIONS.has(right.toLowerCase())) return `${before} ${after}`;
      const joined = left + right;
      if (mark === '\u00ad') return before.slice(0, -1) + after;
      if (mark === '\u2011') return before + after;
      const canCheck = joined.length <= 80 && ++reviewed <= MAX_BOUNDARIES && (morphology || orthos);
      const literal = `${left}-${right}`;
      const component = left.split(/[-\u2010\u2011]/u).at(-1);
      const uppercaseContinuation = /^\p{Lu}[\p{Lu}\p{M}]*$/u.test(right);
      // Orthos accepts productive compounds with unknown acronyms. For an all-caps
      // right side, require an attested hyphenated form or an independently valid left component.
      if (canCheck && (knownForm(literal) || (
        (!uppercaseContinuation || knownForm(component) || spellingKnown(component)) && spellingKnown(literal)
      ))) return before + after;
      // German compound nouns and name/acronym compounds retain their capitalized
      // second part after a real hyphen.
      if (canCheck && /^\p{Lu}/u.test(left) && /^\p{Lu}\p{Ll}/u.test(right)) return before + after;
      if (canCheck && /^\p{Ll}/u.test(right) && !/^[\p{Lu}\p{M}]+$/u.test(left)) {
        // Two standalone parts are normal for German compounds. A valid full spelling
        // resolves that case, including divisions inside an already hyphenated word.
        // PDF division points need not agree with our export hyphenation patterns.
        const reconstructed = spellingKnown(joined);
        const conservativeMorphology = !/[-\u2010\u2011]/u.test(left)
          && (known(joined) || known(joined.toLowerCase()))
          && !(knownForm(left) && knownForm(right))
          && hyphenate(joined).includes(left.length);
        // An unknown name/acronym before an internal hyphen must not prevent
        // reconstruction of a known final component. Keep every preceding hyphen.
        const componentLiteral = component !== left
          && (knownForm(`${component}-${right}`) || spellingKnown(`${component}-${right}`));
        if (componentLiteral) return before + after;
        const reconstructedComponent = component !== left && spellingKnown(component + right);
        if (reconstructed || conservativeMorphology || reconstructedComponent) return before.slice(0, -1) + after;
      }
      // Preserve the old spacing too: an uncertain mark might be punctuation, not a compound.
      unresolved++;
      return mark === '\u2010' ? before + after : `${before} ${after}`;
    },
    get unresolved() { return unresolved; },
  };
}

/** Reuse pinned, verified language resources once per import; retain conservative fallback behavior. */
export async function loadPdfLineJoiner() {
  const [lexical, spelling] = await Promise.allSettled([loadLexicalData(), loadOrthosArtifact()]);
  const data = lexical.status === 'fulfilled' ? lexical.value : null;
  const artifact = spelling.status === 'fulfilled' ? spelling.value : null;
  let morphology = null;
  try { if (data?.status === 'ok') morphology = createMorphologyDictionary(data.dictBytes); } catch {}
  return createPdfLineJoiner(morphology, { orthos: artifact?.status === 'ok' ? artifact.engine : null });
}
