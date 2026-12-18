// Closed word classes of German for the frequency filter "exclude function words" (EX-S03): articles, pronouns,
// auxiliary and modal verbs, prepositions, conjunctions and subjunctions, and particles. Only closed classes are listed;
// adverbs (open class: jetzt, dann, hier, immer, wieder, danach, dort ...) and adjectives are not. This is a statistics
// filter list. It is not a rule list for corrections and is never used to decide whether a text is right or wrong.
//
// Case matters. German nouns are capitalised, and some of them look like a function word when folded: Weg, Wohl, Mal, Halt,
// Soll, Sein, Will. A token therefore counts as a function word only if its folded form is listed AND it is written in lower
// case, or it is capitalised only because it starts a sentence or a quotation (`isFunctionWordToken`). A capitalised word in
// the middle of a sentence is treated as a noun or a name and is never excluded; this also keeps the polite forms Sie and
// Ihnen in the list of words, which is the cautious direction.
//
// Folded forms (lower case, NFC). `FUNCTION_WORDS_VERSION` is part of the revision of every result that uses the list.

export const FUNCTION_WORDS_VERSION = 'function-words-de-2';

/** Classes, each a space separated list of folded forms. */
export const FUNCTION_WORD_CLASSES = Object.freeze({
  articles: 'der die das den dem des ein eine einen einem einer eines',
  demonstratives: 'dieser diese dieses diesen diesem jener jene jenes jenen jenem',
  personalPronouns: 'ich du er sie es wir ihr mich dich ihn uns euch ihm ihnen mir dir sich man',
  possessivePronouns:
    'mein meine meinen meinem meiner meines dein deine deinen deinem deiner deines sein seine seinen seinem seiner seines ihre ihren ihrem ihrer ihres unser unsere unseren unserem unserer unseres euer eure euren eurem eurer eures',
  relativeAndInterrogative:
    'welcher welche welches welchen welchem wer was wen wem wessen wo wie wann warum wieso weshalb wohin woher womit wodurch',
  indefinitePronouns:
    'jemand niemand etwas nichts alle alles jede jeder jedes jeden jedem kein keine keinen keinem keiner keines manche mancher manches beide beiden einige einiger einiges',
  prepositions:
    'in an auf aus bei mit nach von zu zur zum über unter vor hinter neben zwischen durch für gegen ohne um bis seit während wegen trotz statt außer entlang im am vom beim ins ans aufs fürs ums',
  conjunctions:
    'und oder aber denn sondern dass daß ob weil wenn als obwohl damit sodass bevor nachdem falls indem sowie sowohl weder noch entweder',
  auxiliaries:
    'bin bist ist sind seid war warst waren wart wäre wärst wären wäret gewesen sei seien habe hast hat haben habt hatte hattest hatten hattet hätte hättest hätten hättet gehabt werde wirst wird werden werdet wurde wurdest wurden wurdet würde würdest würden würdet geworden worden',
  modals:
    'kann kannst können könnt konnte konntest konnten konntet könnte könntest könnten muss musst müssen müsst musste musstest mussten musstet müsste müssten soll sollst sollen sollt sollte solltest sollten solltet will willst wollen wollt wollte wolltest wollten wolltet darf darfst dürfen dürft durfte durften dürfte dürften mag magst mögen möchte möchtest möchten möchtet',
  // Particles are a closed class in German: negation, answer, focus, degree and modal particles.
  particles: 'nicht nur auch noch schon erst sogar ja nein doch mal halt eben wohl etwa bloß sehr',
});

/** Set of folded function word forms. */
export const FUNCTION_WORDS_DE = Object.freeze(
  new Set(Object.values(FUNCTION_WORD_CLASSES).flatMap((forms) => forms.split(' ')))
);

/**
 * Does a token count as a function word? The folded form must be listed; a capitalised token counts only at the start of a
 * sentence or quotation (where every word is capitalised), never in the middle of a sentence (noun or name).
 * @param {string} foldedForm
 * @param {{capitalized:boolean, sentenceInitial:boolean}} written
 */
export function isFunctionWordToken(foldedForm, { capitalized, sentenceInitial }) {
  return FUNCTION_WORDS_DE.has(foldedForm) && (!capitalized || sentenceInitial);
}
