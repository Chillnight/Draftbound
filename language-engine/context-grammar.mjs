import { resolveLexiconEntry } from './lexicons.mjs';
// Deliberately small contextual rules, not a general German syntax parser.
// Selected finite-form evidence: Wiktionary Flexion:bleiben 10239903 and
// Flexion:machen 7749364, rendered table snapshots dated 2026-10-06.
// Orthography: official word list "stehen", §34(4), via IDS Grammis.
export const CONTEXT_GRAMMAR_RULES = Object.freeze([
  {
    id: 'DB-DE-ORTH-0013',
    version: 2, // v2: "Stehen" must close the clause; inside the clause it can be the noun
    language: 'de',
    category: 'ORTHOGRAPHY',
    severity: 'warning',
    profiles: ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'],
    description: 'Verbverbindung stehen bleiben',
    explanation:
      'In einer klaren Verbverbindung wird stehen kleingeschrieben. Substantivierte Infinitive, Titel und deklarierte Namen sind ausgenommen.',
    source: 'Draftbound limited contextual heuristic; official word list stehen, §34(4)',
    documentationId: 'DB-DE-ORTH-0013',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-DE-GRAMMAR-0014',
    version: 1,
    language: 'de',
    category: 'GRAMMAR',
    severity: 'warning',
    profiles: ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'],
    description: 'Gemeinsames Subjekt und Mehrzahl',
    explanation:
      'Eng begrenzte Prüfung von sie/Sie blieben stehen und macht Ärger. Die Mehrzahl braucht machen oder machten; das Tempus muss der Autor wählen.',
    source: 'Draftbound limited coordination heuristic; explicitly reviewed finite forms',
    documentationId: 'DB-DE-GRAMMAR-0014',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
]);
function declaredName(word, lexicon, language) {
  return ['world', 'project', 'personal'].includes(resolveLexiconEntry(word, lexicon, language)?.source);
}
export function runContextGrammar(
  text,
  {
    language = 'de-AT',
    settings = {},
    lexicon,
    allowedRules = new Set(CONTEXT_GRAMMAR_RULES.map((rule) => rule.id)),
  } = {}
) {
  if (!language.startsWith('de')) return [];
  const output = [];
  const enabled = (rule) =>
    allowedRules.has(rule.id) &&
    !settings.disabledRules?.includes(rule.id) &&
    !settings.disabledCategories?.includes(rule.category) &&
    (rule.category !== 'GRAMMAR' || settings.grammar !== false);
  // "Stehen" must close its clause: a sentence mark, a comma or the end follows, or a coordinator with a lower-case word (the next verb). With more
  // words of the same clause after it the word can be the nominalised infinitive ("Es bleibt Stehen verboten.", "… Stehen und Sitzen verboten").
  const casing =
    /(?:^|[.!?\n][ \t]*)(?:(?:Da|Dann|Dort|Hier|Jetzt)[ \t]+)?(?:(?:Sie|sie|Wir|wir|Ihr|ihr|Er|er|Es|es)[ \t]+(?:bleibt|blieb|bleiben|blieben)|(?:bleibt|blieb|bleiben|blieben)[ \t]+(?:Sie|sie|wir|ihr|er|es))[ \t]+(Stehen)(?=[ \t]*(?:[.!?,;:…]|\n|$)|[ \t]+(?:und|oder)[ \t]+\p{Ll})/gu;
  if (enabled(CONTEXT_GRAMMAR_RULES[0]))
    for (const match of text.matchAll(casing)) {
      if (declaredName('Stehen', lexicon, language)) continue;
      const startOffset = match.index + match[0].length - 'Stehen'.length;
      output.push({
        ...CONTEXT_GRAMMAR_RULES[0],
        ruleId: CONTEXT_GRAMMAR_RULES[0].id,
        startOffset,
        endOffset: startOffset + 6,
        message: 'In der Verbverbindung „stehen bleiben“ wird „stehen“ normalerweise kleingeschrieben.',
        shortMessage: 'Kleinschreibung in Verbverbindung',
        replacements: ['stehen'],
        confidence: 0.9,
      });
      if (output.length >= 2000) break;
    }
  // Require an entire simple clause, explicit plural finite verb, no new subject,
  // comma, clause boundary, adverbial tense cue or quoted/title fragment.
  const coordination =
    /(?:^|[.!?\n][ \t]*)(?:(?:Da|Dann|Dort|Hier)[ \t]+)?(?:[Ss]ie[ \t]+blieben|blieben[ \t]+(?:Sie|sie))[ \t]+(?:stehen|Stehen)[ \t]+und[ \t]+(macht)[ \t]+Ärger(?=[.!?\n]|$)/gu;
  if (enabled(CONTEXT_GRAMMAR_RULES[1]))
    for (const match of text.matchAll(coordination)) {
      if (declaredName('Stehen', lexicon, language)) continue;
      const startOffset = match.index + match[0].lastIndexOf('macht');
      output.push({
        ...CONTEXT_GRAMMAR_RULES[1],
        ruleId: CONTEXT_GRAMMAR_RULES[1].id,
        startOffset,
        endOffset: startOffset + 5,
        message:
          'Bei gemeinsamem Subjekt „sie/Sie“ passt hier möglicherweise „machen“ oder „machten“. Prüfe zusätzlich das gewünschte Tempus.',
        shortMessage: 'Mehrzahl bei gemeinsamem Subjekt',
        replacements: ['machen', 'machten'],
        confidence: 0.86,
      });
      if (output.length >= 2000) break;
    }
  return output;
}
