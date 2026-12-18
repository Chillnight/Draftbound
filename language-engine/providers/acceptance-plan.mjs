// Which words of a text have to go to the spelling dictionary? Everything that is accepted before the dictionary (lexicon entries, names,
// addresses, dialect and genre forms, Latin quotations, historical forms) and the plans of the conditional rules (punctuated forms, compounds,
// genre, English spans) are decided here. Pure and synchronous: no dictionary call, no I/O.
import { acceptedDialectTokens, klitikonEntscheidung, normalizeDialectSetting } from '../dialect-dialogue.mjs';
import { genrePlan } from '../speller-genre.mjs';
import { historicalAccepts, normalizeHistoricalSpelling } from '../historical-spelling.mjs';
import { matchKnownLexiconRanges, normalizeLanguage, resolveLexiconEntry, tokenizeWords } from '../lexicons.mjs';
import { acceptedNameTokens } from '../person-names.mjs';
import { lateinZitatTokens } from '../speller-latein.mjs';
import { speltkontextPlan } from '../speller-kontext.mjs';
import { spfaPlan } from '../speller-spfa.mjs';
import { planZusammen, projektPlan } from '../speller-projekt.mjs';
import { adressTokens } from '../speller-adressen.mjs';
import { createNameGuards } from '../typo-neighbour.mjs';
import { chatSenderLooksLikeName } from '../chat-sender.mjs';
import { decideSpellingContext, isDecisionFor } from '../spelling-context.mjs';
import { MAX_HUNSPELL_WORD_UNITS, spellingKey } from './common.mjs';

/**
 * contextDecision (RK24o): the context decision of the text (spelling-context.mjs) when the caller made it already and shares it with the other checks;
 *   without a decision for exactly this text it is made here, from the same inputs.
 * @returns {{
 *   overlay: object|null, normalizedLanguage: string, normalizedText: string, germanText: boolean, historicalMode: string,
 *   tokens: object[], abbreviationPlan: object|null, spfa: object|null, genre: object|null,
 *   unapproved: object[], uniqueWords: string[], skippedLongWords: number
 * }}
 *   unapproved: the tokens the dictionary has to judge; uniqueWords: the distinct words to send (tokens and extra words of the plans, without overlong words);
 *   skippedLongWords: how many overlong words were left out.
 */
export function buildAcceptancePlan(
  text,
  {
    language = 'de-AT',
    lexicon,
    historical = 'off',
    dialect = false,
    dialectCheck = null,
    redeStart = null,
    lineStart = true,
    contextDecision = null,
  } = {}
) {
  const overlay = lexicon?.projectOverlay ?? null; // W6-N2: project overlay of this check (German), or null
  const normalizedLanguage = normalizeLanguage(language);
  const normalizedText = String(text ?? '');
  // W6.3: German only. Historical forms and dialect words are accepted per token; outside direct speech nothing changes.
  const germanText = normalizedLanguage.startsWith('de');
  const historicalMode = germanText ? normalizeHistoricalSpelling(historical) : 'off';
  const tokens = tokenizeWords(normalizedText);
  // W7 RP-S: Punktform, mehrteilige Kürzel und Ergänzungsstrich (German only). Die Zusatzwörter gehen mit an den Speller.
  const abbreviationPlan = germanText ? speltkontextPlan(normalizedText, tokens) : null;
  // W7 SP-FA: Zusammensetzungen aus gültigen Teilen und eindeutig fremde Einzelwörter (German only).
  let spfa = germanText ? spfaPlan(normalizedText, tokens) : null;
  // F8: the context decision comes first; the speech spans of the three readers below are its field speechSpans.
  const context = !germanText
    ? null
    : isDecisionFor(contextDecision, normalizedText, {
          language: normalizedLanguage,
          lexicon,
          dialect,
          redeStart,
          lineStart,
          dialectCheck,
        })
      ? contextDecision
      : decideSpellingContext(normalizedText, {
          language: normalizedLanguage,
          lexicon,
          dialect,
          redeStart,
          lineStart,
          dialectCheck,
        });
  const dialectAccepted =
    germanText && normalizeDialectSetting(dialect)
      ? acceptedDialectTokens(normalizedText, tokens, {
          enabled: true,
          dialectCheck,
          redeStart,
          speechSpans: context.speechSpans,
        })
      : new Map();
  // W7 RK24-2 (T3): Teile von Web-Adressen, E-Mail-Adressen, Dateinamen, @-Namen, „St.“ vor Großwort und „100%ig“ sind keine Wörter.
  // RK24b N1 (Opus 2026-10-27): Klitikon-Entscheidung ohne Bezug zu Profil und Schalter; F7 und live gleich.
  if (germanText && typeof dialectCheck?.lesarten === 'function') {
    for (const token of tokens) {
      const decision = klitikonEntscheidung(token.word, dialectCheck);
      if (decision === 'traeger' || decision === 'unklar') dialectAccepted.set(token.startOffset, 'klitikon');
      else if (decision === 'kein-traeger') dialectAccepted.delete(token.startOffset);
    }
  }
  const addresses = germanText ? adressTokens(normalizedText, tokens) : new Map();
  // W7 GENRE: plan for the genre features. The direct-speech groups apply only with the setting dialectInDialogue (G35).
  // RK24o: the chat spans, the lower case chat messages and the abbreviation words are the shared context decision, not a second opinion of the plan.
  const genre = germanText
    ? genrePlan(normalizedText, tokens, {
        dialect: normalizeDialectSetting(dialect),
        redeStart,
        lineStart,
        isNameLike: (word) => chatSenderLooksLikeName(word, lexicon, normalizedLanguage, dialectCheck),
        dictionary: typeof dialectCheck?.valid === 'function' ? dialectCheck : null,
        chatSpans: context.chatSpans,
        lowercaseSpans: context.lowercaseSpans,
        abbreviationSpans: context.abbreviationSpans,
        speechSpans: context.speechSpans,
      })
    : null;
  // W7 Paket 6b: Wörter in einem lateinischen Zitat direkter Rede sind keine Befunde (German only).
  const latinAccepted = germanText
    ? lateinZitatTokens(normalizedText, tokens, { redeStart, speechSpans: context.speechSpans })
    : new Set();
  const knownRanges = matchKnownLexiconRanges(normalizedText, lexicon, normalizedLanguage);
  const tokenIndexes = new Map(tokens.map((token, index) => [token.startOffset, index]));
  const knownPhraseTokenOffsets = new Set();
  for (const range of knownRanges) {
    if (!range.tokenCount || range.tokenCount < 2) continue;
    const firstIndex = tokenIndexes.get(range.startOffset);
    if (firstIndex === undefined) continue;
    for (let index = firstIndex; index < tokens.length && tokens[index].startOffset < range.endOffset; index++) {
      knownPhraseTokenOffsets.add(tokens[index].startOffset);
    }
  }
  // Package NAMES: person names (Wikidata) and their genitives are accepted; tier 2 only in a name context.
  const projectNames = overlay?.bases
    ? new Set(overlay.bases.filter((base) => /^\p{Lu}[\p{L}\p{M}]*$/u.test(base)))
    : null;
  // Precedence (person-names.mjs): an automatic form the overlay dropped stays dropped (unless the author confirmed it explicitly,
  // then it is in overlay.exact); a recognised name's genitive meets the same noun collision guard (dialectCheck.genitiveCollision).
  const blockedForms = new Set(
    (overlay?.dropped ?? []).map((row) => row.form).filter((form) => !overlay.exact?.has(form))
  );
  const acceptedNames = germanText
    ? acceptedNameTokens(normalizedText, tokens, projectNames, {
        blockedForms,
        genitiveCollision:
          typeof dialectCheck?.genitiveCollision === 'function' ? dialectCheck.genitiveCollision : null,
        ...(typeof dialectCheck?.valid === 'function' ? createNameGuards(dialectCheck) : {}),
      })
    : new Set();
  const unapproved = tokens.filter(
    (token) =>
      !resolveLexiconEntry(token.word, lexicon, normalizedLanguage) &&
      !acceptedNames.has(token.startOffset) &&
      !knownPhraseTokenOffsets.has(token.startOffset) &&
      !dialectAccepted.has(token.startOffset) &&
      !addresses.has(token.startOffset) &&
      !genre?.direct.has(token.startOffset) &&
      !latinAccepted.has(token.startOffset) &&
      !(historicalMode !== 'off' && historicalAccepts(token.word, historicalMode))
  );
  // W7 RK24-2: Plan der Projektwortformen und Adressen nur für Wörter, die das Lexikon nicht kennt (gleiche Form wie spfaPlan).
  if (germanText && unapproved.length) spfa = planZusammen(spfa, projektPlan(normalizedText, unapproved, overlay));
  // W7 RP-S: Punktformen und Ergänzungen werden mit geprüft (abbreviationPlan.extraWords); sie sind keine Befunde an sich.
  // One entry per exact spelling (spellingKey): the verdict of a word must not depend on another word of the text that differs only in case.
  const uniqueAll = [
    ...new Set([
      ...unapproved.map((token) => spellingKey(token.word)),
      ...(abbreviationPlan?.extraWords ?? []).map((word) => spellingKey(word)),
    ]),
  ];
  // W6-Stressfix F3: overlong words are left out before the provider in every language. They are neither findings nor
  // confirmed; they are counted (aggregated diagnostic, not a provider failure), so the other words are still checked.
  const uniqueWords = uniqueAll.filter((word) => word.length <= MAX_HUNSPELL_WORD_UNITS);
  const skippedLongWords = uniqueAll.length - uniqueWords.length;
  return {
    overlay,
    normalizedLanguage,
    normalizedText,
    germanText,
    historicalMode,
    tokens,
    abbreviationPlan,
    spfa,
    genre,
    unapproved,
    uniqueWords,
    skippedLongWords,
  };
}
