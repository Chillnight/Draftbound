// Apply agreement only to generic spelling candidates supplied by Orthos. All offsets are UTF-16.
import { readingFromTag } from '../clause-analysis.mjs';

const TITLE_WORD = /^\p{Lu}\p{Ll}+$/u;
const ARTICLE_BEFORE = /(?:^|[.!?…\n])[\p{Zs}\t]*(\p{Lu}\p{Ll}{1,4})[\p{Zs}\t]+$/u;
const VERB_AFTER = /^[\p{Zs}\t]+(\p{Ll}+)(?![\p{L}\p{M}\p{N}’'-])/u;
const MAX_CONTEXT = 64;

function singularSubjectGenders(contextText, startOffset, word, dialectCheck) {
  if (
    typeof contextText !== 'string' ||
    !Number.isSafeInteger(startOffset) ||
    startOffset < 0 ||
    contextText.slice(startOffset, startOffset + word.length) !== word
  )
    return null;
  const from = Math.max(0, startOffset - MAX_CONTEXT);
  const before = contextText.slice(from, startOffset);
  const article = ARTICLE_BEFORE.exec(before);
  if (!article || (from > 0 && article.index === 0 && !/^[.!?…\n]/u.test(before))) return null;
  const afterWord = startOffset + word.length;
  const verb = VERB_AFTER.exec(contextText.slice(afterWord, afterWord + MAX_CONTEXT));
  if (!verb || (verb[0].length === MAX_CONTEXT && afterWord + MAX_CONTEXT < contextText.length)) return null;

  const genders = new Set();
  for (const tag of dialectCheck.lesarten(article[1].toLowerCase())) {
    const nounPhrase = /^ART:(?:DEF|IND):NOM:SIN:(FEM|MAS|NEU)$/u.exec(tag);
    if (nounPhrase) genders.add(nounPhrase[1]);
  }
  if (genders.size !== 1) return null;
  const readings = dialectCheck.lesarten(verb[1]).map((tag) => readingFromTag('', tag));
  if (
    !readings.every((reading) => reading.verbal) ||
    !readings.some((reading) => reading.finite && reading.person === '3' && reading.number === 'SIN') ||
    readings.some((reading) => reading.finite && reading.person === '3' && reading.number === 'PLU')
  )
    return null;
  return genders;
}

function oneSubstitution(word, candidate) {
  if (!TITLE_WORD.test(candidate) || candidate.length !== word.length || word[0] !== candidate[0]) return false;
  let changes = 0;
  for (let index = 1; index < word.length; index++) {
    if (candidate[index] !== word[index] && ++changes > 1) return false;
  }
  return changes === 1;
}

/** Swap at most one lower-ranked agreeing common noun with a purely verbal alternative.
 * Keep the provider's first choice, unknown analyses and every unrelated slot in place.
 */
export function rankNounContext(word, candidates, { contextText, startOffset, dialectCheck } = {}) {
  if (
    candidates.length < 3 ||
    !TITLE_WORD.test(word) ||
    typeof dialectCheck?.lesarten !== 'function' ||
    typeof dialectCheck.valid !== 'function' ||
    typeof dialectCheck.usesLowercaseFallback !== 'function'
  )
    return candidates;
  const genders = singularSubjectGenders(contextText, startOffset, word, dialectCheck);
  if (!genders) return candidates;
  let verbSlot = -1;
  for (let index = 1; index < candidates.length; index++) {
    const candidate = candidates[index];
    if (!oneSubstitution(word, candidate) || !dialectCheck.valid(candidate)) continue;
    const tags = dialectCheck.lesarten(candidate);
    if (!tags.length) continue;
    // Morphology can lack a capitalized dictionary entry even when it knows the lower-case verb.
    if (tags.every((tag) => tag.startsWith('VER:')) && dialectCheck.usesLowercaseFallback(candidate)) {
      verbSlot = index;
      continue;
    }
    if (verbSlot < 0 || tags.some((tag) => tag.startsWith('EIG:'))) continue;
    if (tags.some((tag) => tag.startsWith('SUB:NOM:SIN:') && genders.has(tag.slice('SUB:NOM:SIN:'.length)))) {
      const ranked = candidates.slice();
      [ranked[verbSlot], ranked[index]] = [candidate, candidates[verbSlot]];
      return ranked;
    }
  }
  return candidates;
}
