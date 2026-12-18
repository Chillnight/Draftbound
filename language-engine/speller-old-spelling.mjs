// W7-GrammatikEngine speller-genre (GEN-ALT): words in the spelling before 1996 (and before 1901) in a quotation or an old-fashioned passage.
// Pure file: no input or output, no Node APIs. Caller: providers/spelling.mjs, for the words the speller reports.
//
// A reported word is read as an old spelling when one general reduction gives a word that the modern dictionary knows (Thür -> Tür, daß -> dass).
// The reductions are phonological and orthographic patterns, no word list:
//   th -> t        Thür, Thränen, thun, Kaiserthum
//   ß -> ss        daß, Fluß, naß      ß -> s   Hinderniß
//   y -> i, ei     sey, seyn, Bäckerey
//   ie -> i        giebt, gieng
//   h dropped      Rath (a single h taken out)
//   double vowel   Waare (aa, ee, oo to one letter)
//   Ue, Ae, Oe at the start of a capitalised word -> Ü, Ä, Ö    Ueber
//   -ir- -> -ier- before the verb ending   probiren, probirte
// Evidence of the epoch is a property of the scene, not of a word, a paragraph, a live piece or an F7 window: a lone old-looking word is as likely a typo.
// The epoch evidence of the existing module old-spelling-evidence.mjs decides (at least two different marker forms, three occurrences). The caller delivers it
// once per scene (like redeStart and lineStart: `oldSpellingEvidence`, the same value for the live path and F7, part of the cache keys); a caller that does not
// deliver it gets the evidence of the checked text. Without evidence the word stays a finding, exactly as before. With it the word is only a hint with the
// modern form, never an error. Words with ß are never released: ß for ss is the common error of a modern text, and the learner sets call it one.
import { oldSpellingEvidence } from './old-spelling-evidence.mjs';

const lower = (word) => word.toLocaleLowerCase('de-DE');

/** Replaces every occurrence of `from` by `to` in a case-aware way: the replacement takes the capital of a capital `from`. */
function replaceAll(word, from, to) {
  const pattern = new RegExp(from, 'giu');
  return word.replace(pattern, (found) =>
    found.charAt(0) !== found.charAt(0).toLocaleLowerCase('de-DE')
      ? to.charAt(0).toLocaleUpperCase('de-DE') + to.slice(1)
      : to
  );
}

/** Candidate modern forms in a fixed order, each from one reduction. */
function candidates(word) {
  const found = [];
  const add = (form) => {
    if (form !== word && !found.includes(form)) found.push(form);
  };
  if (/th/iu.test(word)) add(replaceAll(word, 'th', 't'));
  if (word.includes('ß')) {
    add(word.replace(/ß/gu, 'ss'));
    add(word.replace(/ß(?=[^\p{L}]|$)/u, 's'));
  }
  if (/y/iu.test(word)) {
    add(replaceAll(word, 'y', 'i'));
    add(replaceAll(word, 'y', 'ei'));
  }
  if (/ie/iu.test(word)) add(replaceAll(word, 'ie', 'i'));
  if (/(?<=\p{L})h/iu.test(word)) {
    const at = lower(word).lastIndexOf('h');
    add(word.slice(0, at) + word.slice(at + 1));
  }
  if (/([aeo])\1/iu.test(word)) add(word.replace(/([aeo])\1/iu, '$1'));
  if (/^(?:Ue|Ae|Oe)/u.test(word)) add(word.replace(/^Ue/u, 'Ü').replace(/^Ae/u, 'Ä').replace(/^Oe/u, 'Ö'));
  if (/ir(?:en|e|st|t|te|ten|tet|test)$/iu.test(word))
    add(word.replace(/ir(?=(?:en|e|st|t|te|ten|tet|test)$)/iu, 'ier'));
  return found;
}

/**
 * The modern form of an old spelling (the first reduction that gives a valid word), or null.
 * @param {string} word
 * @param {(word: string) => boolean} valid  the modern dictionary knows the word
 */
export function modernFormOf(word, valid) {
  if (word.length < 3 || /[^\p{L}]/u.test(word)) return null;
  for (const form of candidates(word)) if (valid(form)) return form;
  return null;
}

/**
 * The reported words that count as old spellings: Map<startOffset, modernForm>.
 * @param {string} text  the checked text
 * @param {Array<{ word: string, startOffset: number }>} reportedTokens  the words the speller reports, in text order
 * @param {{ valid: (word: string) => boolean }} dictionary
 * @param {{ marks: boolean }|null} [evidence]  the epoch evidence of the scene, delivered by the caller; null: the evidence of `text`
 */
export function oldSpellingForms(text, reportedTokens, dictionary, evidence = null) {
  const result = new Map();
  if (typeof dictionary?.valid !== 'function' || reportedTokens.length === 0) return result;
  if (!(evidence ?? oldSpellingEvidence(String(text ?? ''))).marks) return result;
  for (const token of reportedTokens) {
    if (token.word.includes('ß')) continue;
    const modern = modernFormOf(token.word, dictionary.valid);
    if (modern !== null) result.set(token.startOffset, modern);
  }
  return result;
}
