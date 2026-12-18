// Morphology-backed lowercase check for infinitives in verb combinations with "bleiben" and "gehen"
// ("Sie blieben Stehen" -> "stehen", "Wir gehen Schwimmen" -> "schwimmen", "Er ist Sitzen geblieben" -> "sitzen").
// Generalises the narrow DB-DE-ORTH-0013 ("Stehen" only) without replacing it; equal spans are merged by the engine.
// Rule reference: Amtliches Regelwerk 2024 (Rat für deutsche Rechtschreibung, CC BY 4.0), § 34 (4) (Verbindungen mit
// "bleiben") and the general lowercase rule for verbs; nominalised infinitives ("beim Stehen", "das lange Sitzen") stay
// capitalised and are excluded: the infinitive must be directly governed by the finite or non-finite bleiben/gehen with
// only pronouns or adverbs in between, and must close the clause. Ambiguity means no finding. Offsets are UTF-16.
import { resolveLexiconEntry } from './lexicons.mjs';
import { tokenize, sentences, dictionaryTagsOf } from './german-syntax.mjs';

export const GERMAN_VERB_CASING_REVISION = 'german-verb-casing-2026-10-09-v1';
const REF = 'https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf';
export const GERMAN_VERB_CASING_RULES = Object.freeze([
  Object.freeze({
    id: 'DB-DE-ORTH-0014',
    version: 1,
    language: 'de',
    category: 'ORTHOGRAPHY',
    severity: 'warning',
    profiles: ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'],
    description: 'Kleinschreibung des Infinitivs bei „bleiben“/„gehen“',
    explanation:
      'In Verbindungen wie „stehen bleiben“, „sitzen bleiben“ oder „schwimmen gehen“ ist der Infinitiv ein Verb und wird kleingeschrieben. Substantivierungen mit Artikel oder Präposition („beim Stehen“) bleiben groß.',
    source: 'Amtliches Regelwerk 2024 § 34 (4); Draftbound morphology heuristic (german-pos-dict 1.2.4 analyses)',
    documentationId: 'DB-DE-ORTH-0014',
    autoFixSafety: 'REVIEW_REQUIRED',
    reference: REF,
    requiresMorphology: true,
  }),
]);
const RULE = GERMAN_VERB_CASING_RULES[0];
// Infinitives that combine with the governing verb. "baden" is left out (place names Baden/Baden-Baden).
const COMBINATIONS = Object.freeze({
  bleiben: new Set(['stehen', 'sitzen', 'liegen', 'hängen', 'stecken', 'kleben', 'haften']),
  gehen: new Set([
    'schwimmen',
    'einkaufen',
    'spazieren',
    'essen',
    'tanzen',
    'schlafen',
    'wandern',
    'joggen',
    'angeln',
    'fischen',
    'reiten',
    'segeln',
    'shoppen',
    'feiern',
    'bummeln',
    'kegeln',
    'rodeln',
    'tauchen',
    'klettern',
    'surfen',
    'radeln',
    'campen',
    'betteln',
    'jagen',
    'laufen',
    'spielen',
  ]),
});
const SUBJECT_PRONOUNS = new Set(['ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'man']);
const CLAUSE_END_WORDS = new Set(['und', 'oder', 'aber', 'sondern', 'denn', 'doch']);
// Coordinators before the infinitive mark a coordinated nominalisation ("Wohnen und Essen gehen ins Geld").
const COORDINATORS = new Set(['und', 'oder', 'sowie', 'bzw', 'sondern', 'aber', 'noch', 'weder']);
// Words with verb, adjective or pronoun readings that still work as adverbs between verb and infinitive.
const ADVERB_WORDS = new Set(['bitte', 'lieber', 'alle', 'beide', 'gleich', 'dann']);
const FINITE = /^VER:(?:AUX:|MOD:)?[123]:(?:SIN|PLU):(?:PRÄ|PRT|KJ1|KJ2)|^VER:IMP:/u;
const NONFINITE = /^VER:(?:INF|PA2|EIZ)/u;

export function createGermanVerbCasingChecker({ morphology } = {}) {
  if (!morphology?.lookup) throw new TypeError('morphology dictionary required');
  const dictionaryTags = dictionaryTagsOf(morphology);
  const governing = (word, re) => {
    const analyses = [...morphology.lookup(word.text), ...morphology.lookup(word.text.toLowerCase())];
    return Object.keys(COMBINATIONS).find((lemma) => analyses.some((a) => a.lemma === lemma && re.test(a.tag))) ?? null;
  };
  // Pronoun, adverb or uninflected (adverbial) adjective: may stand between the governing verb and the infinitive.
  const intervening = (word) => {
    if (SUBJECT_PRONOUNS.has(word.text.toLowerCase())) return 'pronoun';
    if (ADVERB_WORDS.has(word.text.toLowerCase())) return 'adverb';
    const analyses = morphology.lookup(word.text);
    return analyses.length && analyses.every((a) => /^(?:ADV|ADJ:PRD:GRU|ZUS)/u.test(a.tag)) ? 'adverb' : null;
  };

  function run(text, { language = 'de-AT', settings = {}, lexicon, allowedRules } = {}) {
    if (!String(language).startsWith('de')) return [];
    if (
      settings.disabledRules?.includes(RULE.id) ||
      settings.disabledCategories?.includes(RULE.category) ||
      (allowedRules && !allowedRules.has(RULE.id))
    )
      return [];
    const issues = [];
    for (const sentence of sentences(tokenize(String(text)), dictionaryTags)) {
      const tokens = sentence.tokens;
      const firstWord = tokens.findIndex((t) => t.type === 'word');
      for (let k = 0; k < tokens.length && issues.length < 500; k++) {
        const word = tokens[k];
        if (word.type !== 'word' || k === firstWord || !/^\p{Lu}\p{Ll}+$/u.test(word.text)) continue;
        const infinitive = word.text[0].toLowerCase() + word.text.slice(1);
        const before = tokens[k - 1],
          after = tokens[k + 1];
        if (before?.type !== 'word') continue; // quote, dash or other punctuation directly before: mention or heading
        const entry = lexicon ? resolveLexiconEntry(word.text, lexicon, language) : null;
        if (entry && ['world', 'project', 'personal'].includes(entry.source)) continue;
        if (!morphology.lookup(infinitive).some((a) => a.lemma === infinitive && /^VER:INF/u.test(a.tag))) continue;
        let lemma = null;
        // (A) finite bleiben/gehen before: "Sie blieben Stehen.", "Da blieben Sie Stehen und …", "Er blieb kurz Sitzen."
        // A conjunction closes the verb combination only when no capitalised word follows it: "gehen Essen und Trinken
        // Hand in Hand" coordinates two nominalised subjects (polite "Sie" excepted).
        const third = tokens[k + 2];
        const closes =
          !after ||
          after.type === 'punct' ||
          (after.type === 'word' &&
            CLAUSE_END_WORDS.has(after.text) &&
            !(third?.type === 'word' && /^\p{Lu}/u.test(third.text) && third.text !== 'Sie'));
        if (closes) {
          let j = k - 1,
            skipped = 0,
            pronoun = null;
          while (j >= 0 && tokens[j].type === 'word' && skipped < 2 && !governing(tokens[j], FINITE)) {
            const kind = intervening(tokens[j]);
            if (!kind) break;
            if (kind === 'pronoun') pronoun = tokens[j].text.toLowerCase();
            skipped++;
            j--;
          }
          const found = j >= 0 && tokens[j].type === 'word' ? governing(tokens[j], FINITE) : null;
          // "Wie geht es Essen?" asks about a place: impersonal "es geht" never governs an infinitive here.
          if (found && COMBINATIONS[found].has(infinitive) && !(found === 'gehen' && pronoun === 'es')) lemma = found;
        }
        // (B) non-finite bleiben/gehen after: "Er ist Stehen geblieben.", "Wir wollen Schwimmen gehen."
        if (!lemma && after?.type === 'word') {
          const prev = [...morphology.lookup(before.text), ...morphology.lookup(before.text.toLowerCase())];
          // Unknown previous words ("vorm") count as attributive: "vorm Schlafen gehen" needs "Schlafengehen", not "schlafen".
          const attributive =
            !prev.length ||
            COORDINATORS.has(before.text.toLowerCase()) ||
            prev.some((a) => /^(?:ART|PRP|PRO:POS|PRO:DEM|PRO:IND|ADJ:(?!PRD)|(?:PA1|PA2):(?!PRD)|ZAL)/u.test(a.tag));
          const found = governing(after, NONFINITE);
          // An infinitive bleiben/gehen is also a finite plural ("Essen gehen bei uns ins Geld"): then a finite verb must come
          // earlier in the sentence ("Wir wollen Schwimmen gehen"). Participles and zu-infinitives need no such check.
          const unambiguous = governing(after, /^VER:(?:PA2|EIZ)/u);
          const finiteEarlier = tokens
            .slice(0, k)
            .some(
              (t) =>
                t.type === 'word' &&
                [...morphology.lookup(t.text), ...morphology.lookup(t.text.toLowerCase())].some((a) =>
                  FINITE.test(a.tag)
                )
            );
          if (!attributive && found && COMBINATIONS[found].has(infinitive) && (unambiguous || finiteEarlier))
            lemma = found;
        }
        if (!lemma) continue;
        issues.push({
          ...RULE,
          ruleId: RULE.id,
          startOffset: word.start,
          endOffset: word.end,
          message: `In der Verbverbindung mit „${lemma}“ wird „${infinitive}“ kleingeschrieben.`,
          shortMessage: RULE.description,
          replacements: [infinitive],
          confidence: 0.85,
        });
      }
    }
    return issues;
  }
  return { run, rules: GERMAN_VERB_CASING_RULES, revision: GERMAN_VERB_CASING_REVISION };
}
