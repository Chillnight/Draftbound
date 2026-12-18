import { registerTranslation, t, uiLanguage } from './i18n.mjs';
import { getAllRuleMetadata } from '../language-engine/index.mjs';
const titles = [
  'Possible spelling issue',
  'Review historical spelling',
  'Repeated spaces',
  'Tab in prose',
  'Space before punctuation',
  'Missing space after punctuation',
  'Repeated punctuation',
  'Possibly dass instead of das',
  'Review verb position in a weil clause',
  'Lowercase at a possible sentence start',
  'Immediately repeated word',
  'Repeated sentence opening',
  'Very long sentence',
  'Frequent word repetition',
  'Many very short sentences',
  'Repeated dialogue tags',
  'Cluster of possible filler words',
  'Repeated phrase',
  'Mixed quotation marks',
  'Swiss ss spelling',
  'Modern dass spelling',
  'Punctuation after the closing quote before a speech tag',
  'seid or seit before a time expression',
  'wider or wieder in clear phrases',
  'Time of day after a day word capitalized',
  'Apostrophe before a German s plural',
  'Weak masculine noun in an oblique case',
  'Ellipsis without spaces',
  'Hyphen instead of an en dash',
  'Quotation marks not German',
  'Colon before direct speech',
  'Full stop inside the closing quotation mark',
  'Comma before a relative clause',
  'Accusative after a verb of placing (direction)',
  'Dative after a position verb (location)',
  'tot or Tod',
  'Number word written together (tausend, hundert)',
  'Mal capitalized after an ordinal',
  'Uhr capitalized after a time',
  'Fixed separate or joined spelling from a short list',
  'Hyphen before -jährig and similar endings',
  'Space between a number and a unit or date',
  'Comma around a participle group with a demonstrative',
  'Comma before an extended infinitive group after a noun or demonstrative',
  'Possibly inconsistent name spelling',
  'Accusative pronoun after a dative verb',
  'zu after a modal verb',
  'Participle instead of infinitive after a modal verb',
  'Dative article after an accusative preposition',
  'als or wie in comparisons',
  'Präpositionaladverb instead of es for things',
  'Substantivized adjective after etwas, nichts, viel, alles',
  'dessen or deren after the gender of the antecedent',
  'Dative plural without -n',
  'Accusative after a verb with a fixed preposition',
  'Reflexive pronoun missing',
  'Nested quotation marks with double quotes',
  'Unpaired dash',
  'Apostrophe in the genitive of names ending in an s-sound',
  'wegen, trotz, während with dative (style note)',
  'haben instead of sein with verbs of motion or change of state',
  'Accusative or dative instead of genitive after a genitive verb',
  'ihn after a second dative verb',
  'Reflexive pronoun sich missing with sich-verbs',
  'Dative instead of accusative after a prepositional object',
];
const explanations = [
  'The spelling is not listed in the selected dictionary or conflicts with a verified regional spelling. An unknown word is not automatically wrong: check its letters and capitalization. Names, specialist terms and deliberate coinages can be added to your dictionary. Without a known word form, no specific spelling rule can be assigned reliably.',
  'A verified regional spelling policy marks only this exact historical surface as advisory. It is not forbidden or automatically modernized; any suggestion requires manual review.',
  'Checks adjacent spaces inside prose. Intentional alignment may be appropriate.',
  'Tab widths can vary between output formats.',
  'Commas, semicolons, colons, question marks and exclamation marks usually have no preceding space.',
  'A word space may be missing after punctuation.',
  'Repeated punctuation can be intentional emphasis. Review the intended voice.',
  'A narrowly defined pattern with a thinking or speaking verb may need the conjunction dass. Context decides.',
  'The word order may reflect spoken language. This is a suggestion, not a certain error.',
  'A possible sentence opening starts in lowercase. Camel-case names and common abbreviations are excluded.',
  'Only an immediately repeated word is marked. Dialogue or narrative voice may use it intentionally.',
  'At least three consecutive sentences start with the same content word. Repetition may be deliberate.',
  'Long sentences may be difficult to follow. Length alone is not a grammar error.',
  'A longer content word occurs at least four times nearby. Deliberate motifs remain valid.',
  'An extended sequence of short narrative sentences. Short dialogue turns and isolated fragments are excluded.',
  'Several consecutive dialogue tags use the same verb. This does not mean every natural said should be replaced.',
  'Several possible filler words appear close together. They are correct words and may suit the narrative voice.',
  'A content phrase repeats at least three times. Deliberate refrains may be useful.',
  'Straight and typographic double quotes are mixed in one passage. Quotations or different languages may justify this.',
  'Section 25 E2 permits ss in Switzerland and Liechtenstein. This is a checking-profile preference, not an official ban on ß. Declared names and words are exempt.',
  'The historical conjunction spelling daẞ differs from current standard dass. Historical quotations and deliberate voices may need it, so it is never changed automatically.',
  'A comma follows the closing quotation mark when a speech tag follows direct speech, also after ? and !. A final period in the speech is replaced by that comma. Only clearly delimited speech is checked.',
  'Before a time expression with a dative plural (for example seit Jahren, seit langem) the correct form is seit. seid is the verb form of sein and does not fit there.',
  'wider means against and wieder means again. Only fixed phrases such as wider Erwarten or wider besseres Wissen, and wider before adverbs such as da or hier, are checked.',
  'After heute, gestern, morgen or übermorgen, Abend, Nacht or Mittag is a noun and is capitalized (heute Abend, gestern Nacht).',
  'Nouns with a German s plural such as Auto, Foto or Kino take no apostrophe: Autos, Fotos, Kinos. The list is deliberately narrow.',
  'Masculine nouns such as der Student or der Herr take -en or -n in every form except the nominative singular (den Studenten, dem Herrn). Only a narrow list is checked.',
  'Ellipsis dots written directly between two words are normally set with a space before and after. This is a typography convention and needs review.',
  'A hyphen with spaces on both sides is a dash in running prose. The en dash is the usual sign for a Gedankenpause. Numbers, ranges and code-like text are excluded.',
  'German text opens quotations with the low mark („) and closes them with the high mark (“). Straight quotation marks and English double quotes are suggested as the German pair „…“. Book style »…« and single marks are accepted; in Swiss German the pair is «…». One finding per quotation.',
  'After an introductory verb of saying (sagte, fragte, rief, flüsterte and similar) a colon belongs before direct speech: Er sagte: „Ich gehe.“ Titles and single terms are not reported.',
  'In direct speech introduced by a colon, the sentence-final full stop belongs inside the closing quotation mark: „Ich gehe nach Hause.“ Quoted titles and single terms are excluded.',
  'A relative clause is set off from its noun by a comma before the relative word. Only clear cases are reported: dessen, deren, denen or welch- after a noun, and der, die, das, den or dem after a noun when a subject pronoun follows.',
  'Verbs of placing (legen, stellen, setzen, hängen, werfen, schieben) take the accusative for the direction: auf den Tisch. Only a concrete noun from a short list with a dative article is reported.',
  'Verbs of standing, lying or sitting take the dative for the location: auf dem Tisch. Only a concrete noun from a short list with an accusative article, and no object between verb and preposition, is reported.',
  'Tot is the adjective after sein, werden or bleiben (er war tot). Tod is the capitalized noun after an article or preposition (in den Tod). Lowercase tod is never correct.',
  'Number words built with tausend or hundert are written together: zweitausend, hunderttausend, zweihundert. Only lowercase words from a closed list are reported.',
  'Mal is a noun and is capitalized after an ordinal or a determiner such as das erste, letztes, jedes or dieses: das erste Mal, zum 3. Mal.',
  'Uhr is a noun and is capitalized after a number, a number word or an article: um 8 Uhr, um acht Uhr.',
  'A short list of common separate or joined forms: irgendetwas, vor allem, zu Hause, nach Hause, aufbrechen, zurückkommen and similar. Forms that both spellings allow are not reported.',
  'With a digit, a hyphen comes before -jährig, -tägig, -stündig, -monatig, -wöchig and -teilig (12-jährig). With a number word the parts are joined (zweijährig).',
  'A space separates a number from a unit (20 min, 3,50 €) and a day number from the month (5. Mai). Only fixed patterns are reported.',
  'A participle or adjective group that opens a sentence and is resumed by a demonstrative word (Vom Lärm geweckt, so ging sie …) or announced by So (So, vom Lärm geweckt, ging sie …) takes a comma. Only sentence-initial groups directly followed by a demonstrative and a listed finite verb are reported; optional commas stay silent.',
  'An extended zu-infinitive group (with an adverb before zu) that depends on a listed noun such as Plan or Absicht, or on a demonstrative such as darauf or daran, takes a comma. Only closed cases are reported, and only groups that end at a sentence end or before a comma. Non-extended infinitives stay silent because the comma is optional there.',
  'An invented name appears in several similar spellings across the project. This is a review hint: the project decides which spelling is correct, and the hint never changes text on its own.',
  'After a verb that takes a dative object, the dative form is used. ihn is accusative; the dative object is ihm (Ich helfe ihm.). The rule reports ihn only directly after a closed list of dative verbs.',
  'After a modal verb (kann, muss, soll, will, darf, mag, möchte and their forms) the bare infinitive is used without zu: Ich kann schwimmen. The rule reports only a modal, zu and an infinitive ending in -en that does not belong to a verb before the modal.',
  'After a modal verb in the perfect with a dependent infinitive, the infinitive is used instead of the participle: habe arbeiten müssen, not habe gemusst arbeiten. The rule reports only an auxiliary, the modal participle and a following infinitive in the same clause without a comma.',
  'The prepositions durch, für, gegen, ohne and um take the accusative. dem and einem are dative forms; the accusative is den or einen (durch den Park). Infinitive groups with um … zu and fixed phrases with willen are not reported.',
  'After a comparative the word is als (größer als). wie belongs to equality with so (so groß wie). The rule reports only patterns such as größer wie, als wie and so groß als.',
  'When a preposition refers to a thing, the Präpositionaladverb is used: daran instead of an es. For persons the pronoun stays (an ihn). The rule reports es only after a closed list of prepositions.',
  'An adjective that stands alone after etwas, nichts, viel, wenig, alles or genug and works like a noun is capitalized: etwas Gutes, nichts Neues. If a noun follows, the adjective stays lowercase (etwas gutes Essen). anderes is not reported. Fixed phrases such as im Allgemeinen are capitalized too.',
  'The relative pronoun agrees with the gender of its antecedent: masculine and neuter take dessen, feminine and plural take deren (die Frau, deren Hund). The rule checks only antecedents from a closed list with a clear gender, directly before the comma.',
  'In the dative plural the noun takes -n unless it already ends in -n or -s: mit den Kindern, von den Häusern. The rule reports only plurals from a closed table after dative prepositions or dative verbs.',
  'Some verbs take a fixed case with their preposition: warten auf den Bus, hoffen auf den Sieg. The rule reports dem or einem only after a fixed verb-preposition pair and before an abstract noun from a closed list, where a place reading is not possible.',
  'Some verbs are used with the reflexive pronoun: sich freuen auf, sich kümmern um, sich bedanken für. The rule reports only these verbs when the preposition follows the subject directly without the pronoun. erinnern an stays silent because it is also used without a pronoun.',
  'Within direct speech, a quotation is set in single quotation marks (‚…‘), not in double ones. The rule reports a double quotation mark that opens a second direct speech after a colon inside an open speech.',
  'A dash pair encloses an aside, and a second dash closes it. The rule reports a single dash that opens an aside with its own verb and comma when the aside interrupts a clause. A dash that introduces a follow-up sentence part stays silent.',
  'For names ending in an s-sound, the genitive takes only an apostrophe: Lukas’ Auto, not Lukas’s Auto. The rule reports only given names from a closed list.',
  'In standard German the prepositions wegen, trotz, während and innerhalb take the genitive (wegen des Regens). The dative with dem is colloquial and unremarkable in direct speech. The rule gives only a style note outside direct speech.',
  'Verbs such as gehen, kommen or bleiben form the perfect with sein: “Er ist gegangen.”, not “Er hat gegangen.”. The same applies to the pluperfect and the subjunctive. The rule reports only the auxiliary before a participle from a fixed list of verbs that take sein alone. Verbs with two auxiliaries and verbs that take a direct object with haben stay silent.',
  'Some verbs take a genitive object: “Wir gedenken der Toten”, “Er bedarf keiner Hilfe”. An accusative or dative article in that place is not standard. The rule reports only fixed verb forms from a checked list that are directly followed by such an article. Entbehren and annehmen are not checked, because they also take the accusative.',
  'The verbs fehlen and gleichen take a dative object: “Die Mutter fehlt ihm.” The pronoun ihn is accusative and wrong here. The rule reports only ihn directly after a finite form of these verbs. The verbs of the DB-DE-GRAMMAR-0019 list are checked there.',
  'Some verbs always take the reflexive pronoun sich: “Er beeilte sich.”, “Sie verliebte sich in ihn.”, “Er sehnte sich nach Hause.” The rule reports only these verbs when a personal pronoun as subject stands directly before the verb form and no reflexive pronoun follows. For weigern, bedanken and kümmern only the past forms are checked, because DB-DE-GRAMMAR-0028 covers the present.',
  'Some verbs take an accusative after their preposition: “achten auf den Verkehr”, “verzichten auf das Geld”, “sich erinnern an den Tag”. Dative dem or einem there is wrong. The rule reports only these verbs with a noun from a closed list of fixed gender, so that the correct article can be given. Place phrases such as “auf dem Bahnsteig” stay silent because their nouns are not on the list.',
];
const ids = [
  'DB-LEX-SPELL-0001',
  'DB-DE-ORTHO-POLICY-0001',
  'DB-TYPO-0001',
  'DB-TYPO-0002',
  'DB-TYPO-0003',
  'DB-TYPO-0004',
  'DB-TYPO-0005',
  'DB-DE-GRAMMAR-0001',
  'DB-DE-GRAMMAR-0002',
  'DB-DE-ORTHO-0001',
  'DB-FICTION-DE-0001',
  'DB-FICTION-DE-0002',
  'DB-FICTION-DE-0003',
  'DB-FICTION-0004',
  'DB-FICTION-0005',
  'DB-FICTION-0006',
  'DB-STYLE-0007',
  'DB-FICTION-0008',
  'DB-TYPO-0009',
  'DB-DE-ORTHO-0010',
  'DB-DE-ORTHO-0011',
  'DB-DE-DIALOG-0001',
  'DB-DE-ORTHO-0012',
  'DB-DE-ORTHO-0013',
  'DB-DE-ORTHO-0014',
  'DB-DE-ORTHO-0015',
  'DB-DE-GRAMMAR-0016',
  'DB-TYPO-0010',
  'DB-TYPO-0011',
  'DB-TYPO-0012',
  'DB-DE-DIALOG-0002',
  'DB-DE-DIALOG-0003',
  'DB-DE-COMMA-0007',
  'DB-DE-GRAMMAR-0017',
  'DB-DE-GRAMMAR-0018',
  'DB-DE-ORTHO-0016',
  'DB-DE-ORTHO-0017',
  'DB-DE-ORTHO-0018',
  'DB-DE-ORTHO-0019',
  'DB-DE-ORTHO-0020',
  'DB-DE-ORTHO-0021',
  'DB-TYPO-0013',
  'DB-DE-COMMA-0008',
  'DB-DE-COMMA-0009',
  'DB-NAME-0001',
  'DB-DE-GRAMMAR-0019',
  'DB-DE-GRAMMAR-0020',
  'DB-DE-GRAMMAR-0021',
  'DB-DE-GRAMMAR-0022',
  'DB-DE-GRAMMAR-0023',
  'DB-DE-GRAMMAR-0024',
  'DB-DE-ORTHO-0022',
  'DB-DE-GRAMMAR-0025',
  'DB-DE-GRAMMAR-0026',
  'DB-DE-GRAMMAR-0027',
  'DB-DE-GRAMMAR-0028',
  'DB-TYPO-0014',
  'DB-TYPO-0015',
  'DB-DE-ORTHO-0023',
  'DB-DE-GRAMMAR-0029',
  'DB-DE-GRAMMAR-0030',
  'DB-DE-GRAMMAR-0031',
  'DB-DE-GRAMMAR-0032',
  'DB-DE-GRAMMAR-0033',
  'DB-DE-GRAMMAR-0034',
];
for (const rule of getAllRuleMetadata()) {
  const index = ids.indexOf(rule.id);
  if (index < 0) continue;
  registerTranslation(rule.description, titles[index]);
  registerTranslation(rule.explanation, explanations[index]);
}
for (const rule of getAllRuleMetadata()) {
  if (rule.id === 'DB-DE-ORTH-0013') {
    registerTranslation(rule.description, 'Verb phrase stehen bleiben');
    registerTranslation(
      rule.explanation,
      'In a clear verb phrase, stehen is lowercase. Nominalized infinitives, titles and declared names are excluded.'
    );
  }
  if (rule.id === 'DB-DE-CTX-0001') {
    registerTranslation(rule.description, 'Joined separable verb in a main clause');
    registerTranslation(
      rule.explanation,
      'In a main clause the finite form of a separable verb is written apart: “Sie zog sich an.” The joined form “anzogen” belongs only at the end of a subordinate clause. Only verbs from a checked list are reported, and the replacement appears only when the particle clearly moves to the clause end.'
    );
  }
  if (rule.id === 'DB-DE-CTX-0002') {
    registerTranslation(rule.description, 'Finite verb not at the end of a subordinate clause');
    registerTranslation(
      rule.explanation,
      'In a subordinate clause introduced by weil, dass or ob, the finite verb stands at the end: “…, weil er keine Zeit hat.” Only clearly recognised clauses with one finite verb are reported; dialogue, coordinated clauses and comparisons stay silent.'
    );
  }
  if (rule.id === 'DB-DE-ORTHO-0024') {
    registerTranslation(rule.description, 'Lowercase noun after an article');
    registerTranslation(
      rule.explanation,
      'After an article or determiner a noun is capitalised: “die Windeln”, “den Kunden”. The rule reports only a lowercase word whose capitalised form is a noun and that has no verb reading in this place; relative clauses (“Mütter, die windeln, …”), infinitives with zu and quoted text stay silent.'
    );
  }
  if (rule.id === 'DB-DE-ORTHO-0025') {
    registerTranslation(rule.description, 'Capitalised verb inside a sentence');
    registerTranslation(
      rule.explanation,
      'Inside a sentence a finite verb is written in lowercase: “und sagte dann”. The rule reports only a capitalised finite verb form that is not at the start of a sentence, a quotation or a heading, has no noun reading and is not a project word.'
    );
  }
  if (rule.id === 'DB-DE-GRAMMAR-0014') {
    registerTranslation(rule.description, 'Shared subject and plural verb');
    registerTranslation(
      rule.explanation,
      'A narrowly scoped check of sie/Sie blieben stehen und macht Ärger. The plural needs machen or machten; the author chooses the tense.'
    );
  }
}
for (const [de, en] of [
  ['Sprache & Prüfung', 'Language & checking'],
  ['Prüfung abbrechen', 'Cancel check'],
  ['Prüfung abgebrochen.', 'Check cancelled.'],
  ['Warum?', 'Why?'],
  ['Zum Projektwörterbuch', 'Add to project dictionary'],
  ['Zum persönlichen Wörterbuch', 'Add to personal dictionary'],
  ['Gültigkeit der Ausnahme', 'Exception scope'],
  ['Einmal ignorieren', 'Ignore once'],
  ['In dieser Szene ignorieren', 'Ignore in this scene'],
  ['In diesem Projekt ignorieren', 'Ignore in this project'],
  ['Regel deaktivieren', 'Disable rule'],
  ['Nur bei der Textprüfung (F7)', 'Only in the full text review (F7)'],
])
  registerTranslation(de, en);
export const translatedRuleExplanation = (rule) => t(rule?.explanation ?? '');
export const translatedRuleTitle = (rule) => t(rule?.description ?? '');

// Keep text fragments from an author's manuscript out of the global translation dictionary.
export function orthosMessage(issue, language = uiLanguage()) {
  if (issue?.provider !== 'orthos-grammar') return '';
  const message = issue.explanation?.[language === 'en' ? 'en' : 'de'];
  return typeof message === 'string' && message.trim() && message.length <= 500 ? message : '';
}
// W6-Nacharbeit-2 (Teil 4): rules whose checkScope is 'review' run only in the full text review (F7).
export const translatedScopeHint = (rule) => (rule?.checkScope === 'review' ? t('Nur bei der Textprüfung (F7)') : '');
