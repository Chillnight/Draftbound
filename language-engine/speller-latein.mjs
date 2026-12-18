// W7-GrammatikEngine Paket 6b (Punkt 3): kurze lateinische Zitate in direkter Rede sind keine Rechtschreibfehler.
//
// A quotation (direct speech span, as in dialect-dialogue.mjs) counts as Latin when it contains at least LATEIN_MIN words
// of the closed list below. Every token of such a quotation is then left to the speller's exemption (providers.mjs,
// runHunspellProvider): "Pax est umbra belli." gives no finding for "umbra" or "belli". Outside quotations nothing changes.
// The list has no word that is also common German ("pro", "post", "contra", "ex", "per" are left out on purpose).
// Pure: no I/O.
import { directSpeechSpans } from './dialect-dialogue.mjs';

/** Latin words that are not German words in this form (closed list, lower case). */
export const LATEIN_WOERTER = Object.freeze(
  new Set([
    'est',
    'sunt',
    'sum',
    'et',
    'non',
    'sed',
    'qui',
    'quae',
    'quod',
    'ergo',
    'nam',
    'enim',
    'aut',
    'cum',
    'pax',
    'bellum',
    'belli',
    'umbra',
    'ignis',
    'lux',
    'nox',
    'mors',
    'amor',
    'deus',
    'vivat',
    'carpe',
    'diem',
    'tempus',
    'fugit',
    'veni',
    'vidi',
    'vici',
    'semper',
    'numquam',
    'nunquam',
    'omnia',
    'nihil',
    'initium',
    'dimittere',
    'venit',
    'tenebris',
    'memento',
    'mori',
    'gloria',
    'mundi',
    'esse',
    'videri',
    'nosce',
    'transit',
    'ipsum',
  ])
);

/** Number of list words that make a quotation Latin. */
export const LATEIN_MIN = 2;
/** Longest quotation (in tokens) that is examined; longer speech is never Latin here. */
export const LATEIN_MAX_TOKENS = 40;

/**
 * Token start offsets (tokenizeWords results) that lie in a Latin quotation of the text. Returns a Set.
 */
export function lateinZitatTokens(text, tokens, { redeStart = null, speechSpans = null } = {}) {
  const out = new Set();
  const value = String(text ?? '');
  const list = Array.isArray(tokens) ? tokens : [];
  if (!list.length) return out;
  for (const span of speechSpans ?? directSpeechSpans(value, { redeStart })) {
    const inSpan = list.filter((token) => token.startOffset >= span.start && token.endOffset <= span.end);
    if (inSpan.length === 0 || inSpan.length > LATEIN_MAX_TOKENS) continue;
    const treffer = inSpan.filter((token) =>
      LATEIN_WOERTER.has(String(token.word).normalize('NFC').toLocaleLowerCase('de-DE'))
    ).length;
    if (treffer < LATEIN_MIN) continue;
    for (const token of inSpan) out.add(token.startOffset);
  }
  return out;
}
