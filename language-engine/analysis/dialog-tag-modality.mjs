// Negation and uncertainty within the clause that identifies the speaker of a quotation.
import { COORDINATORS, DETERMINERS, OBLIQUE_ARTICLES, words } from './dialog-tags.mjs';

export const NEGATIONS = words('nicht nichts nie niemals kein keine keinen keinem keiner keines niemand nirgends keineswegs keinesfalls mitnichten');
const CONJECTURE = words('angeblich anscheinend mutmaßlich möglicherweise vielleicht vermutlich wahrscheinlich womöglich wohl');

/** The uncertainty can describe a noun phrase instead ("zu dem angeblich kranken Bruno"). */
function modifiesNoun(tokens, at) {
  const article = tokens[at - 1]?.form;
  if (!DETERMINERS.has(article) && !OBLIQUE_ARTICLES.has(article)) return false;
  let next = at + 1;
  while (next < tokens.length && !tokens[next].comma && !tokens[next].capital && /e[nrms]?$/u.test(tokens[next].form)) next++;
  return next > at + 1 && tokens[next]?.capital === true && !tokens[next].comma;
}

/**
 * Whether the act of saying is presented as conjecture. A comma or coordinating conjunction starts another
 * clause ("sagte Nela und ging vermutlich heim"). Quoted words are outside the tag tokens.
 */
export function isConjectural(tokens) {
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at];
    if ((at > 0 && token.comma) || COORDINATORS.has(token.form)) break;
    if (!CONJECTURE.has(token.form) || modifiesNoun(tokens, at)) continue;
    if (token.form === 'wohl' && tokens[at + 1]?.form === 'oder' && tokens[at + 2]?.form === 'übel') continue;
    return true;
  }
  return false;
}

/** Whether the words up to the first comma behind the first word hold a negation ("sagte nichts", "sagte er nicht"). */
export function isNegated(tokens) {
  for (let at = 0; at < tokens.length; at++) {
    if (at > 0 && tokens[at].comma) return false;
    if (NEGATIONS.has(tokens[at].form)) return true;
  }
  return false;
}
