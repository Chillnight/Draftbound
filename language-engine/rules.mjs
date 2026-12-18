import { normalizeLanguage, tokenizeWords } from './lexicons.mjs';
import { maskRanges } from './chat-context.mjs';
import { ADDITIONAL_RULES, runAdditionalRules } from './additional-rules.mjs';
import { AGREEMENT_RULE, runAgreementRules } from './agreement.mjs';
import { CONTEXT_GRAMMAR_RULES, runContextGrammar } from './context-grammar.mjs';
import { GERMAN_SYNTAX_RULES } from './german-syntax.mjs';
import { GERMAN_VERB_CASING_RULES } from './german-verb-casing.mjs';
import { CONTEXT_RULES } from './context-rules.mjs';
import { AUTHOR_STYLE_RULES, runAuthorStyleRules } from './author-style.mjs';

export const PROFILES = Object.freeze({
  FICTION: 'FICTION',
  STANDARD: 'STANDARD',
  STRICT: 'STRICT',
  CUSTOM: 'CUSTOM',
});

export const OFFICIAL_RULE_BASELINE = Object.freeze({
  authority: 'Rat für deutsche Rechtschreibung',
  edition: '2024',
  status: 'reference-only',
  note: 'Most Draftbound rules are heuristics and typography conventions. Narrow orthography checks cite the 2024 reference; the engine does not implement or reproduce the entire official rulebook.',
});

const ALL_PROFILES = Object.freeze(Object.values(PROFILES));
const sentencesRuleProfiles = Object.freeze([PROFILES.STRICT, PROFILES.CUSTOM]);
const standardProfiles = Object.freeze([PROFILES.STANDARD, PROFILES.STRICT, PROFILES.CUSTOM]);

const metadata = [
  {
    id: 'DB-LEX-SPELL-0001',
    version: 1,
    language: 'all',
    category: 'SPELLING',
    severity: 'error',
    profiles: ALL_PROFILES,
    description: 'Möglicher Schreibfehler',
    explanation:
      'Die Schreibweise ist im gewählten Wörterbuch nicht verzeichnet oder widerspricht einer geprüften regionalen Schreibweise. Ein unbekanntes Wort ist nicht automatisch falsch: Prüfe die Buchstabenfolge und Groß- oder Kleinschreibung. Eigennamen, Fachwörter und bewusste Neuschöpfungen kannst du ins eigene Wörterbuch aufnehmen. Ohne bekannte Wortform lässt sich keine bestimmte Rechtschreibregel sicher zuordnen.',
    source: 'Hunspell spelling dictionary and reviewed exact-surface spelling policies',
    documentationId: 'DB-LEX-SPELL-0001',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-DE-ORTHO-POLICY-0001',
    version: 1,
    language: 'de',
    category: 'ORTHOGRAPHY',
    severity: 'warning',
    profiles: ALL_PROFILES,
    description: 'Historische Schreibweise prüfen',
    explanation:
      'Eine verifizierte regionale Schreibpolitik kennzeichnet nur die exakt erfasste historische Oberfläche als Hinweis. Sie wird weder verboten noch automatisch modernisiert; ein Vorschlag bleibt manuell.',
    source: 'Reviewed exact-surface regional spelling policy',
    documentationId: 'DB-DE-ORTHO-POLICY-0001',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-TYPO-0001',
    version: 1,
    language: 'all',
    category: 'TYPOGRAPHY',
    severity: 'suggestion',
    profiles: ALL_PROFILES,
    description: 'Mehrere Leerzeichen hintereinander',
    explanation: 'Prüft auf direkt aufeinanderfolgende Leerzeichen innerhalb eines Textbereichs.',
    source: 'Draftbound typography convention',
    documentationId: 'DB-TYPO-0001',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-TYPO-0002',
    version: 1,
    language: 'all',
    category: 'TYPOGRAPHY',
    severity: 'suggestion',
    profiles: ALL_PROFILES,
    description: 'Tabulator im Fließtext',
    explanation: 'Ein Tabulator kann je nach Ausgabe anders breit dargestellt werden als erwartet.',
    source: 'Draftbound typography convention',
    documentationId: 'DB-TYPO-0002',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-TYPO-0003',
    version: 1,
    language: 'all',
    category: 'PUNCTUATION',
    severity: 'suggestion',
    profiles: ALL_PROFILES,
    description: 'Leerzeichen vor Satzzeichen',
    explanation:
      'Vor Komma, Semikolon, Doppelpunkt, Fragezeichen und Ausrufezeichen steht üblicherweise kein Leerzeichen.',
    source: 'Draftbound typography convention',
    documentationId: 'DB-TYPO-0003',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-TYPO-0004',
    version: 2,
    language: 'all',
    category: 'PUNCTUATION',
    severity: 'suggestion',
    profiles: ALL_PROFILES,
    description: 'Fehlendes Leerzeichen nach Satzzeichen',
    explanation:
      'Nach Komma, Semikolon, Doppelpunkt, Fragezeichen und Ausrufezeichen fehlt möglicherweise ein Wortabstand.',
    source: 'Draftbound typography convention',
    documentationId: 'DB-TYPO-0004',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-TYPO-0005',
    version: 1,
    language: 'all',
    category: 'PUNCTUATION',
    severity: 'suggestion',
    profiles: standardProfiles,
    description: 'Wiederholte Satzzeichen',
    explanation: 'Mehrere gleiche Satzzeichen können beabsichtigt sein; prüfe, ob die Betonung im Text so gewollt ist.',
    source: 'Draftbound style convention',
    documentationId: 'DB-TYPO-0005',
    autoFixSafety: 'NO_AUTOFIX',
  },
  {
    id: 'DB-DE-GRAMMAR-0001',
    version: 1,
    language: 'de',
    category: 'GRAMMAR',
    severity: 'suggestion',
    profiles: ALL_PROFILES,
    description: 'Möglicherweise dass statt das',
    explanation:
      'Nach einem eng begrenzten Muster mit einem Denk- oder Sprechverb kann die Konjunktion „dass“ gemeint sein. Der Satzkontext entscheidet.',
    source: 'Draftbound grammar heuristic',
    documentationId: 'DB-DE-GRAMMAR-0001',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-DE-GRAMMAR-0002',
    version: 1,
    language: 'de',
    category: 'GRAMMAR',
    severity: 'suggestion',
    profiles: standardProfiles,
    description: 'Verbposition in einem weil-Satz prüfen',
    explanation:
      'Die erkennbare Satzfolge kann eine gesprochene Hauptsatzstellung sein. Die Regel ist ein Hinweis und bewertet den Satz nicht als sicheren Fehler.',
    source: 'Draftbound grammar heuristic',
    documentationId: 'DB-DE-GRAMMAR-0002',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-DE-ORTHO-0001',
    version: 1,
    language: 'all',
    category: 'ORTHOGRAPHY',
    severity: 'suggestion',
    profiles: standardProfiles,
    description: 'Kleinbuchstabe am möglichen Satzanfang',
    explanation:
      'Ein Wort nach Satzzeichen oder am Anfang des Textbereichs beginnt klein. Eigennamen mit Binnenmajuskel und häufige Abkürzungen werden ausgelassen.',
    source: 'Draftbound orthography heuristic',
    documentationId: 'DB-DE-ORTHO-0001',
    autoFixSafety: 'REVIEW_REQUIRED',
  },
  {
    id: 'DB-FICTION-DE-0001',
    version: 1,
    language: 'all',
    category: 'FICTION_STYLE',
    severity: 'suggestion',
    profiles: ALL_PROFILES,
    description: 'Unmittelbar wiederholtes Wort',
    explanation:
      'Markiert nur ein direkt wiederholtes Wort. Wiederholung kann in Dialog oder Erzählstimme absichtlich sein.',
    source: 'Draftbound fiction style heuristic',
    documentationId: 'DB-FICTION-DE-0001',
    autoFixSafety: 'NO_AUTOFIX',
  },
  {
    id: 'DB-FICTION-DE-0002',
    version: 1,
    language: 'all',
    category: 'FICTION_STYLE',
    severity: 'suggestion',
    profiles: sentencesRuleProfiles,
    description: 'Mehrere Sätze beginnen gleich',
    explanation:
      'Drei oder mehr aufeinanderfolgende Sätze beginnen mit demselben nicht-funktionalen Wort. Ein Hinweis je Folge mit der Anzahl. Die Wiederholung kann ein bewusstes Stilmittel sein.',
    source: 'Draftbound fiction style heuristic',
    documentationId: 'DB-FICTION-DE-0002',
    autoFixSafety: 'NO_AUTOFIX',
    checkScope: 'review',
  },
  {
    id: 'DB-FICTION-DE-0003',
    version: 1,
    language: 'all',
    category: 'FICTION_STYLE',
    severity: 'suggestion',
    profiles: sentencesRuleProfiles,
    description: 'Sehr langer Satz',
    explanation: 'Lange Sätze können beim Lesen schwer zu überblicken sein. Die Länge allein ist kein Grammatikfehler.',
    source: 'Draftbound fiction style heuristic',
    documentationId: 'DB-FICTION-DE-0003',
    autoFixSafety: 'NO_AUTOFIX',
  },
];

export const RULES = Object.freeze(
  [
    ...metadata,
    ...ADDITIONAL_RULES,
    AGREEMENT_RULE,
    ...CONTEXT_GRAMMAR_RULES,
    ...GERMAN_SYNTAX_RULES,
    ...GERMAN_VERB_CASING_RULES,
    ...CONTEXT_RULES,
    ...AUTHOR_STYLE_RULES,
  ].map((rule) => Object.freeze(rule))
);
const ruleMap = new Map(RULES.map((rule) => [rule.id, rule]));

export function getRuleMetadata(ruleId) {
  const rule = ruleMap.get(ruleId);
  return rule ? { ...rule, profiles: [...rule.profiles] } : null;
}

export function getAllRuleMetadata() {
  return RULES.map((rule) => ({ ...rule, profiles: [...rule.profiles] }));
}

export function getProfileMetadata() {
  return [
    {
      id: PROFILES.FICTION,
      description: 'Tolerantes Profil für Romane; Fragmente und kurze Dialogzeilen bleiben zulässig.',
    },
    { id: PROFILES.STANDARD, description: 'Allgemeine Prüfung mit vorsichtigen Orthografie- und Grammatikhinweisen.' },
    {
      id: PROFILES.STRICT,
      description: 'Zusätzliche Stilhinweise; subjektive Hinweise bleiben als Vorschläge gekennzeichnet.',
    },
    { id: PROFILES.CUSTOM, description: 'Regeln und Kategorien können über die Aufrufoptionen angepasst werden.' },
  ];
}

function messageFor(language, de, en) {
  return normalizeLanguage(language) === 'en-US' ? en : de;
}

function issue(rule, language, startOffset, endOffset, message, replacements = [], confidence = 0.92) {
  return {
    ruleId: rule.id,
    category: rule.category,
    severity: rule.severity,
    message,
    shortMessage: rule.description,
    startOffset,
    endOffset,
    replacements: replacements.map((value) => ({ value })),
    language: normalizeLanguage(language),
    confidence,
    source: rule.source,
    autoFixSafety: rule.autoFixSafety,
    documentationId: rule.documentationId,
  };
}

function included(rule, profile, settings = {}) {
  if (!rule.profiles.includes(profile)) return false;
  if (rule.category === 'STYLE' && settings.styleChecks === false) return false;
  if (rule.category === 'FICTION_STYLE' && settings.fictionChecks === false) return false;
  const disabled = new Set([...(settings.disabledRules ?? []), ...(settings.disabledRuleIds ?? [])]);
  if (disabled.has(rule.id)) return false;
  if (Array.isArray(settings.enabledRules) && !settings.enabledRules.includes(rule.id)) return false;
  if (Array.isArray(settings.enabledCategories) && !settings.enabledCategories.includes(rule.category)) return false;
  if (
    settings.enabledCategories &&
    !Array.isArray(settings.enabledCategories) &&
    settings.enabledCategories[rule.category] === false
  )
    return false;
  if (settings.categoryEnabled?.[rule.category] === false) return false;
  return true;
}

function add(out, ruleId, language, start, end, message, replacements, confidence) {
  if (out.length >= (out.limit ?? 2000)) return;
  const rule = ruleMap.get(ruleId);
  if (rule) out.push(issue(rule, language, start, end, message, replacements, confidence));
}

function formattingIssues(text, language, out, settings) {
  const rules = new Set(['DB-TYPO-0001', 'DB-TYPO-0002', 'DB-TYPO-0003', 'DB-TYPO-0004', 'DB-TYPO-0005']);
  for (const rule of RULES)
    if (!rules.has(rule.id) || !included(rule, settings.profile, settings)) rules.delete(rule.id);

  if (rules.has('DB-TYPO-0001'))
    for (const match of text.matchAll(/ {2,}/gu)) {
      const lineStart = text.lastIndexOf('\n', match.index - 1) + 1;
      const lineEndIndex = text.indexOf('\n', match.index);
      const lineEnd = lineEndIndex < 0 ? text.length : lineEndIndex;
      const prefix = text.slice(lineStart, match.index);
      const suffix = text.slice(match.index + match[0].length, lineEnd);
      // Indentation and the conventional two-space Markdown hard break are
      // both plausible author intent, so don't raise a typography finding.
      if (/^[ \t]*$/u.test(prefix) || (suffix.length === 0 && match[0].length === 2)) continue;
      add(
        out,
        'DB-TYPO-0001',
        language,
        match.index,
        match.index + match[0].length,
        messageFor(language, 'Mehrere Leerzeichen folgen aufeinander.', 'There are multiple consecutive spaces.'),
        [' ']
      );
    }
  if (rules.has('DB-TYPO-0002'))
    for (const match of text.matchAll(/\t+/gu)) {
      const lineStart = text.lastIndexOf('\n', match.index - 1) + 1;
      if (/^[ \t]*$/u.test(text.slice(lineStart, match.index))) continue;
      add(
        out,
        'DB-TYPO-0002',
        language,
        match.index,
        match.index + match[0].length,
        messageFor(language, 'Ein Tabulator steht im Textbereich.', 'A tab character appears in this text range.'),
        [' ']
      );
    }
  if (rules.has('DB-TYPO-0003'))
    for (const match of text.matchAll(/[ \t]+[,;:!?]/gu)) {
      add(
        out,
        'DB-TYPO-0003',
        language,
        match.index,
        match.index + match[0].length,
        messageFor(
          language,
          'Vor dem Satzzeichen steht möglicherweise ein überflüssiges Leerzeichen.',
          'There may be an extra space before this punctuation mark.'
        ),
        [match[0].at(-1)]
      );
    }
  if (rules.has('DB-TYPO-0004'))
    for (const match of text.matchAll(/[,;:!?](?=[\p{L}\p{M}\p{N}])/gu)) {
      if (match[0] === ':' && isAmbiguousColon(text, match.index)) continue;
      // GR4: a colon between digits is a score, ratio, scale or time ("6:0", "1:15000", "3:09"), never a missing space.
      if (match[0] === ':' && /\p{N}/u.test(text[match.index - 1] ?? '') && /\p{N}/u.test(text[match.index + 1] ?? ''))
        continue;
      // QG3: a colon between capital letters or digits without any space ("XY:Z", "A:1", "AB:C3") is a label, key or ratio, never a missing space.
      if (
        match[0] === ':' &&
        /[\p{Lu}\p{N}]/u.test(text[match.index - 1] ?? '') &&
        /[\p{Lu}\p{N}]/u.test(text[match.index + 1] ?? '')
      )
        continue;
      // Decimal comma in amounts and numbers ("3,50 €", "1,000 Männer") is not a missing space (W6 round 2).
      if (match[0] === ',' && /\p{N}/u.test(text[match.index - 1] ?? '') && /\p{N}/u.test(text[match.index + 1] ?? ''))
        continue;
      add(
        out,
        'DB-TYPO-0004',
        language,
        match.index,
        match.index + match[0].length,
        messageFor(
          language,
          'Nach dem Satzzeichen fehlt möglicherweise ein Leerzeichen.',
          'A space may be missing after this punctuation mark.'
        ),
        [`${match[0]} `]
      );
    }
  if (rules.has('DB-TYPO-0005'))
    for (const match of text.matchAll(/([,;:!?])\1+/gu)) {
      add(
        out,
        'DB-TYPO-0005',
        language,
        match.index,
        match.index + match[0].length,
        messageFor(
          language,
          'Mehrere gleiche Satzzeichen folgen aufeinander. Prüfe, ob das beabsichtigt ist.',
          'Repeated punctuation may be intentional; check whether it is wanted.'
        ),
        [],
        0.72
      );
    }
}

function isAmbiguousColon(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  const lineEndIndex = text.indexOf('\n', index);
  const line = text.slice(lineStart, lineEndIndex < 0 ? text.length : lineEndIndex);
  const tokenStart =
    Math.max(
      ...[' ', '\t', '(', '[', '{', '"', "'", '“', '«', '<', ',', ';', '?', '!'].map((char) =>
        line.lastIndexOf(char, index - lineStart - 1)
      )
    ) + 1;
  let tokenEnd = line.length;
  for (const char of [' ', '\t', ')', ']', '}', '"', "'", '”', '»', '>', '.', ',', ';', '?', '!']) {
    const found = line.indexOf(char, index - lineStart + 1);
    if (found >= 0) tokenEnd = Math.min(tokenEnd, found);
  }
  const token = line.slice(tokenStart, tokenEnd);
  const lower = token.toLocaleLowerCase('en-US');
  if (/^(?:https?|ftp|file|mailto|tel|data|urn|ssh):/u.test(lower)) return true;
  if ((token.match(/:/gu) ?? []).length > 1) return true;
  if (/^\d{1,2}:\d{2}$/u.test(token)) return true;
  // Clock components embedded in a larger timestamp, such as 12:30:15.
  if (/^\d{1,2}:\d{2}:\d{2}(?:\.\d+)?$/u.test(token)) return true;
  return false;
}

const reportingVerbs = new Set([
  'glaube',
  'glaubst',
  'glaubt',
  'glauben',
  'dachte',
  'denke',
  'denkst',
  'denkt',
  'denken',
  'meine',
  'meinst',
  'meint',
  'meinen',
  'vermute',
  'vermutest',
  'vermutet',
  'vermuten',
  'hoffe',
  'hoffst',
  'hofft',
  'hoffen',
  'hoffte',
  'hofften',
  'weiß',
  'weiss',
  'weisst',
  'wissen',
  'wusste',
  'sagte',
  'sagst',
  'sagt',
  'sagen',
  'behaupte',
  'behauptest',
  'behauptet',
  'fürchte',
  'fürchtest',
  'fürchtet',
  'finde',
  'findest',
  'findet',
  'merke',
  'merkst',
  'merkt',
  'sehe',
  'siehst',
  'sieht',
  'sehen',
  'höre',
  'hörst',
  'hört',
  'wünsche',
  'wünschst',
  'wünscht',
]);
const pronoun = '(?:ich|du|er|sie|es|wir|ihr|man|sie)';
const copulas = new Set(['bin', 'bist', 'ist', 'sind', 'seid', 'war', 'waren', 'wäre', 'wären']);
const commonAdjectives = new Set([
  'allein',
  'bereit',
  'erschöpft',
  'froh',
  'glücklich',
  'krank',
  'müde',
  'nervös',
  'satt',
  'sicher',
  'still',
  'traurig',
  'überrascht',
  'verletzt',
  'wach',
]);
const dialogueTags = new Set([
  'antwortete',
  'erwiderte',
  'fragte',
  'flüsterte',
  'raunte',
  'rief',
  'sagte',
  'stammelte',
  'zischte',
  'murmelte',
  'meinte',
  'erklärte',
  'said',
  'asked',
  'replied',
  'whispered',
  'shouted',
  // GR4 (real-text precision): further speech verbs that follow a closing quote ("„…!“ protestierte Dima").
  'protestierte',
  'prognostizierte',
  'tönte',
  'fragt',
  'sagt',
  'sage',
  'rufe',
  'ruft',
  'schrie',
  'brüllte',
  'jammerte',
  'seufzte',
  'lachte',
  'bemerkte',
  'ergänzte',
  'murrte',
  'knurrte',
  'entgegnete',
  'bat',
  'befahl',
  'verkündete',
  'behauptete',
  'schrieb',
  'hauchte',
  'wisperte',
  'grummelte',
  'stöhnte',
  'erwidert',
  'antwortet',
  'meint',
  'sprach',
  'klagte',
  'staunte',
  'schimpfte',
  'mahnte',
  'warnte',
  'drohte',
  'versicherte',
  'jubelte',
  'bekräftigte',
  'spricht',
]);
// GR4: finite verbs that can follow a quoted sentence used as the subject ("„Im Ausland …“ ist eine Lüge.").
const QUOTED_SUBJECT_VERBS = new Set([
  'ist',
  'sind',
  'war',
  'waren',
  'bedeutet',
  'heißt',
  'bleibt',
  'wird',
  'gilt',
  'steht',
  'lautet',
  'klingt',
  'hat',
  'haben',
  'kann',
  'muss',
  'soll',
  'möchte',
]);
// GR4: abbreviations whose stop mark does not end the sentence (lowercase, without the dot). Single letters, Roman
// numerals, ordinals and dates are handled separately in abbreviatedStop().
const ORTHO_ABBREVIATIONS = new Set([
  'jmdm',
  'jmdn',
  'jmd',
  'jdm',
  'jdn',
  'etw',
  'jem',
  'plur',
  'nom',
  'sing',
  'akk',
  'gen',
  'dat',
  'pl',
  'sg',
  'fam',
  'fämin',
  'mask',
  'neutr',
  'prakt',
  'vmtl',
  'arab',
  'bezw',
  'např',
  'cresc',
  'trem',
  'meton',
  'slaw',
  'zast',
  'tzv',
  'proc',
  'zt',
  'proz',
  'whg',
  'verf',
  'mfrz',
  'vfs',
  'jahrh',
  'resp',
  'germ',
  'mhd',
  'ahd',
  'hg',
  'btl',
  'dgl',
  'dergl',
  'bzgl',
  'internat',
  'elektrotechn',
  'zentralbl',
  'berufsbez',
  'akad',
  'urspr',
  'altisländ',
  'ltd',
  'co',
  'chr',
  'jh',
  'jhs',
  'mio',
  'mrd',
  'nr',
  'st',
  'gramm',
  'fachspr',
  'bearb',
  'erw',
  'aufl',
  'hrsg',
  'bd',
  'ziff',
  'dr',
  'prof',
  'vgl',
  'ggf',
  'evtl',
  'bspw',
  'sog',
  'ausg',
  'abs',
  'kap',
  'jan',
  'feb',
  'mär',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'okt',
  'nov',
  'dez',
  'dt',
  'ital',
  'lat',
  'frz',
  'engl',
  'span',
  'griech',
  'zb',
  'usw',
  'etc',
  'bzw',
  'ca',
  'vol',
  'ebd',
  'anm',
  'str',
  'art',
  'abb',
  'tel',
  'std',
  'min',
  'sek',
  'ehem',
  'geb',
  'gest',
  'univ',
  'dipl',
  'ing',
  'inkl',
  'exkl',
  'mt',
  'pf',
  'lt',
  'bzgl',
  'ggf',
  'vs',
]);
/**
 * QG2: Is `word` (without the full stop) on the shared abbreviation list, whatever the case of its first letter ("evtl", "Evtl")?
 * The legacy review path (review.mjs) uses this list too, so that it agrees with the engine on abbreviations like "Evtl. dann".
 * @param {string} word
 * @returns {boolean}
 */
export function isListedAbbreviation(word) {
  return ORTHO_ABBREVIATIONS.has(String(word).toLocaleLowerCase('de-DE'));
}
// True when the text before a stop mark ends with a token that is not a sentence end: an ordinal or date ("3.", "31.3."),
// a Roman numeral ("II."), an initial or single-letter abbreviation ("v. Chr.", "B.", "d. h."), or a listed abbreviation.
function abbreviatedStop(textBeforeStop) {
  const token = textBeforeStop.match(/([\p{L}\p{N}]+)$/u)?.[1];
  if (!token) return false;
  if (/^\p{N}+$/u.test(token)) return true;
  if ([...token].length === 1) return true;
  if (/^[IVXLCDM]+$/u.test(token)) return true;
  if (ORTHO_ABBREVIATIONS.has(token.toLocaleLowerCase('de-DE'))) return true;
  // Tokens of up to three letters are taken as abbreviations ("bzw.", "Co.", "Zt.", "tzv."); longer words end sentences.
  return [...token].length <= 3;
}
// True when a lowercase word after a closing quote continues the sentence: the quoted passage is a mid-sentence
// object or part ("hat nicht „Hallo!“ gesagt"), the word is a speech tag ("„…!“ protestierte Dima", "„…“ gesagt"),
// or the quoted passage is the subject ("„…“ ist eine Lüge").
// After a dialogue line, an inverted speech tag: „…!“ riefen sie / flehte Maria / bedrängten die Ungeheuer Tom.
const SPEECH_TAG_FOLLOWER =
  /^[ \t]+(?:\p{Lu}|(?:er|sie|es|ich|wir|du|ihr|man|sich|mich|dich|uns|euch|ihn|ihm|der|die|das|den|dem)(?!\p{L}))/u;
function quotedContinuation(text, match, word, language) {
  // A speech tag after a stop mark ("Du bist krüsch! sagte sie") continues the sentence, with or without quotes.
  if (dialogueTags.has(word.toLocaleLowerCase(language))) return true;
  const closing = match[1].trimEnd();
  if (!closing || !/[”»“"'’]$/u.test(closing)) return false;
  const wordEnd = match.index + match[1].length + word.length;
  if (/[?!.]/u.test(closing.at(-2) ?? '') && SPEECH_TAG_FOLLOWER.test(text.slice(wordEnd, wordEnd + 40))) return true;
  const closeIndex = match.index + closing.length - 1;
  const openIndex = Math.max(
    text.lastIndexOf('„', closeIndex - 1),
    text.lastIndexOf('"', closeIndex - 1),
    text.lastIndexOf('“', closeIndex - 1),
    text.lastIndexOf('»', closeIndex - 1),
    text.lastIndexOf('«', closeIndex - 1)
  );
  if (openIndex < 0) return false;
  const preceding = text.slice(0, openIndex).trimEnd().slice(-1);
  if (/[\p{L}\p{N},]/u.test(preceding)) return true;
  const lower = word.toLocaleLowerCase(language);
  if (dialogueTags.has(lower) || QUOTED_SUBJECT_VERBS.has(lower)) return true;
  return /^ge\p{L}+(?:t|en)$/u.test(lower);
}

function grammarIssues(text, language, out, settings, sentenceStartExempt = null) {
  const dssRule = ruleMap.get('DB-DE-GRAMMAR-0001');
  if (language.startsWith('de-') && included(dssRule, settings.profile, settings)) {
    const pattern = new RegExp(`\\b${pronoun}\\s+([\\p{L}]+),[ \\t]*das(?=[ \\t]+${pronoun}\\b)`, 'giu');
    for (const match of text.matchAll(pattern)) {
      if (!reportingVerbs.has(match[1].toLocaleLowerCase(language))) continue;
      const start = match.index + match[0].length - 3;
      const actual = text.slice(start, start + 3);
      const replacement = actual[0] === actual[0].toLocaleUpperCase(language) ? 'Dass' : 'dass';
      add(
        out,
        dssRule.id,
        language,
        start,
        start + 3,
        'Hier könnte die Konjunktion „dass“ gemeint sein. Bitte den Satzkontext prüfen.',
        [replacement],
        0.64
      );
    }
  }

  const weilRule = ruleMap.get('DB-DE-GRAMMAR-0002');
  if (language.startsWith('de-') && included(weilRule, settings.profile, settings)) {
    const pattern = new RegExp(`\\b(weil)\\s+(${pronoun})\\s+([\\p{L}]+)\\s+([\\p{L}]+)`, 'giu');
    for (const match of text.matchAll(pattern)) {
      const verb = match[3].toLocaleLowerCase(language);
      const adjective = match[4].toLocaleLowerCase(language);
      if (!copulas.has(verb) || !commonAdjectives.has(adjective)) continue;
      const start = match.index;
      const end = start + match[0].length;
      const tail = text.slice(end);
      const simpleSentenceEnd = /^[ \t]*(?:[.!?…][”"»)]*)?[ \t]*$/u.test(tail);
      const conjunction = match[1][0] === match[1][0].toLocaleUpperCase(language) ? 'Weil' : 'weil';
      const corrected = `${conjunction} ${match[2]} ${match[4]} ${match[3]}`;
      add(
        out,
        weilRule.id,
        language,
        start,
        end,
        simpleSentenceEnd
          ? 'Prüfe die Verbposition im weil-Satz. Falls ein standardsprachlicher Nebensatz gemeint ist, steht das gebeugte Verb am Ende.'
          : 'Prüfe die Verbposition im weil-Satz und den Satzkontext. Die Regel kann die Grenze des Nebensatzes nicht sicher bestimmen.',
        simpleSentenceEnd ? [corrected] : [],
        0.55
      );
    }
  }

  const startRule = ruleMap.get('DB-DE-ORTHO-0001');
  if (!included(startRule, settings.profile, settings)) return;
  const pattern = /(^|[.!?…][”»“"')\]]*[ \t\r\n]+)([\p{Ll}][\p{L}\p{M}]*)/gu;
  for (const match of text.matchAll(pattern)) {
    const word = match[2];
    if ([...word].slice(1).some((char) => char !== char.toLocaleLowerCase(language))) continue;
    // A closing quote followed by a speech tag, or a quotation inside a sentence, continues the sentence (see below).
    if (quotedContinuation(text, match, word, language)) continue;
    // A parenthetical that ends with the stop mark continues the sentence: "(… usw.) und", "(vgl. …) dann".
    if (/[)\]]/u.test(match[1])) continue;
    // The second dot of an ellipsis (".. zu") continues the sentence as well.
    if (match.index > 0 && /[.…]/u.test(text[match.index - 1])) continue;
    // An ellipsis continues the sentence ("Er schwieg… lange", "Er schwieg... lange"): no sentence start (W6 round 2).
    if (match[1].startsWith('…') || text.slice(Math.max(0, match.index - 2), match.index) === '..') continue;
    const start = match.index + match[1].length;
    // RK24p: the context decision (chat messages, the word behind an abbreviation, genre places) applies to this rule as it does to the legacy hint.
    if (sentenceStartExempt?.has(start)) continue;
    // Ordinals, dates, Roman numerals, initials and listed abbreviations end with a stop mark that does not end a sentence.
    const stopIndex = match.index + Math.max(0, match[1].search(/[.!?…]/u));
    if (match[1] && abbreviatedStop(text.slice(0, stopIndex))) continue;
    const first = [...word][0];
    const replacement = first.toLocaleUpperCase(language) + word.slice(first.length);
    add(
      out,
      startRule.id,
      language,
      start,
      start + word.length,
      messageFor(
        language,
        'Der Text beginnt hier mit einem Kleinbuchstaben. Prüfe, ob ein neuer Satz beginnt.',
        'This text begins with a lowercase letter. Check whether a new sentence starts here.'
      ),
      [replacement],
      0.71
    );
  }
}

// DB-FICTION-DE-0001 (W6 GR4): a doubled word is an error by default. The context rules below accept the grammatical
// juxtapositions of German (relative/article pairs, "Sie sie", "ihr ihr", conventional reduplication) and keep the
// doubled prepositions, reflexives, pronouns and identical-case determiners of real typing errors.
const DOUBLE_DETERMINER_PRONOUNS = new Set([
  'die',
  'der',
  'das',
  'den',
  'dem',
  'des',
  'dessen',
  'deren',
  'denen',
  'sie',
  'ihr',
]);
const COPULA_FORMS = new Set([
  'ist',
  'sind',
  'war',
  'waren',
  'bin',
  'bist',
  'sei',
  'seien',
  'wäre',
  'wären',
  'wird',
  'werden',
  'bleibt',
  'bleiben',
  'blieb',
  'blieben',
]);
// Pronoun pairs that differ in case (Sie = subject, sie = object; ihr = dative, ihr = possessive) are correct mid-clause.
const CASE_DIFFERENT_PAIRS = new Set(['sie', 'ihr']);
const DOUBLE_PREPOSITIONS = new Set([
  'an',
  'auf',
  'aus',
  'außer',
  'bei',
  'bis',
  'durch',
  'für',
  'gegen',
  'hinter',
  'in',
  'mit',
  'nach',
  'neben',
  'ohne',
  'seit',
  'statt',
  'über',
  'um',
  'unter',
  'vor',
  'von',
  'wegen',
  'zu',
  'zwischen',
  'ab',
  'trotz',
  'während',
  'laut',
  'dank',
  'gemäß',
  'entlang',
]);
const SUBORDINATORS_AND_RELATIVES = new Set([
  'dass',
  'weil',
  'wenn',
  'ob',
  'als',
  'obwohl',
  'obgleich',
  'damit',
  'sodass',
  'während',
  'falls',
  'sobald',
  'bevor',
  'nachdem',
  'solange',
  'seitdem',
  'sofern',
  'da',
  'wie',
  'was',
  'wer',
  'wo',
  'wann',
  'warum',
  'wieso',
  'weshalb',
  'welche',
  'welcher',
  'welches',
  'welchen',
  'welchem',
]);
// Doubled particles and interjections that are conventional German: intensifiers, double negation, reduplicated onomatopoeia.
const CONVENTIONAL_REDUPLICATION = new Set([
  'sehr',
  'viel',
  'nicht',
  'ja',
  'doch',
  'nein',
  'weit',
  'lang',
  'früh',
  'gut',
  'wohl',
  'schon',
  'ganz',
  'so',
  'ha',
  'uh',
  'eh',
  'oh',
  'ah',
  'ach',
  'hm',
  'hmm',
  'na',
  'hopp',
  'piep',
  'brumm',
  'klack',
  'rumm',
  'tipp',
  'töff',
  'tuck',
  'peng',
  'wau',
  'miau',
  'pst',
]);
const COMMA_EXEMPT_WORDS = new Set([
  ...DOUBLE_DETERMINER_PRONOUNS,
  ...DOUBLE_PREPOSITIONS,
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'ich',
  'du',
  'er',
  'es',
  'wir',
  'man',
  'mich',
  'dich',
  'uns',
  'euch',
  'mir',
  'dir',
  'ihm',
  'ihn',
  'haben',
  'habe',
  'hat',
  'hatte',
  'sein',
  'ist',
  'sind',
  'war',
  'waren',
  'bin',
  'bist',
  'werden',
  'wird',
  'kann',
  'muss',
  'soll',
  'will',
  'darf',
  'mag',
]);
const FUNCTION_WORDS = new Set([
  ...DOUBLE_DETERMINER_PRONOUNS,
  ...DOUBLE_PREPOSITIONS,
  ...SUBORDINATORS_AND_RELATIVES,
  'mein',
  'meine',
  'meinen',
  'meinem',
  'meiner',
  'dein',
  'deine',
  'deinen',
  'sein',
  'seine',
  'seinen',
  'seinem',
  'seiner',
  'unser',
  'unsere',
  'euer',
  'eure',
  'kein',
  'dieser',
  'diese',
  'dieses',
  'diesen',
  'diesem',
  'jeder',
  'jede',
  'jedes',
  'alle',
  'viele',
  'einige',
  'als',
  'so',
  'ich',
  'du',
  'er',
  'es',
  'wir',
  'man',
  'mich',
  'dich',
  'uns',
  'euch',
  'mir',
  'dir',
  'ihm',
  'ihn',
  'und',
  'oder',
  'aber',
  'ist',
  'sind',
  'war',
  'waren',
  'bin',
  'bist',
  'sein',
  'haben',
  'habe',
  'hat',
  'hatte',
  'werden',
  'wird',
  'kann',
  'muss',
  'soll',
  'will',
  'darf',
  'mag',
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'kein',
  'keine',
  'nicht',
]);

// True when the doubled word at text[start] is grammatical (no finding).
function isConventionalDoubling(text, start, first, second, language) {
  const low = first.toLocaleLowerCase(language);
  if (CONVENTIONAL_REDUPLICATION.has(low)) return true;
  // Two capitalised identical words that are not function words are a name ("Bora Bora", "Duran Duran").
  if (/^\p{Lu}/u.test(first) && /^\p{Lu}/u.test(second) && !FUNCTION_WORDS.has(low)) return true;
  // The same word with different capitalisation is a noun and a verb or form ("ein langes Leben leben", "Spinnen spinnen",
  // "fliegen Fliegen"): the word classes differ, so this is not a doubling. Function words (Die, Ich, der …) stay errors.
  if (/^\p{Lu}/u.test(first) !== /^\p{Lu}/u.test(second) && !FUNCTION_WORDS.has(low)) return true;
  const before = text.slice(0, start).replace(/[ \t]+$/u, '');
  // A comma directly before the first word: an appositive or relative clause ("Die Frau, die die Tür öffnete").
  if (before.endsWith(',')) {
    // Only articles, relative and personal pronouns, prepositions and auxiliaries are exempt across a comma.
    if (!COMMA_EXEMPT_WORDS.has(low)) return false;
    // "Er wusste, das das Haus …": after a verb of saying or knowing the comma introduces a clause with "dass".
    const verbBeforeComma = before
      .slice(0, -1)
      .replace(/[ \t]+$/u, '')
      .match(/([\p{L}\p{M}]+)$/u)?.[1]
      ?.toLocaleLowerCase(language);
    if (verbBeforeComma && reportingVerbs.has(verbBeforeComma) && DOUBLE_DETERMINER_PRONOUNS.has(low)) return false;
    return true;
  }
  // Sentence or clause start, opening or closing quote, line start: an error ("Die die Frau ...").
  if (!before || /[.!?:;\n„“”"»«(]$/u.test(before)) return false;
  const prev = before.match(/([\p{L}\p{M}]+)$/u)?.[1]?.toLocaleLowerCase(language);
  if (!prev) return false;
  const beforePrev = before.slice(0, before.length - prev.length).replace(/[ \t]+$/u, '');
  // "Das ist das Gleiche", "Ist das das Resultat": a demonstrative "das" as predicate or subject after a copula.
  // A demonstrative subject before the copula ("Das ist das das Haus") makes the doubled "das" an error.
  if (COPULA_FORMS.has(prev) && low === 'das')
    return !['das', 'dies'].includes(beforePrev.match(/([\p{L}\p{M}]+)$/u)?.[1]?.toLocaleLowerCase(language));
  // ", in der der Mensch lebt": a preposition plus relative pronoun after a comma. Without the comma: an error.
  if (DOUBLE_PREPOSITIONS.has(prev)) return beforePrev.endsWith(',');
  // "dass das das Resultat", "weil die die Welt": a subordinate or relative structure.
  if (SUBORDINATORS_AND_RELATIVES.has(prev) && DOUBLE_DETERMINER_PRONOUNS.has(low)) return true;
  if (CASE_DIFFERENT_PAIRS.has(low)) return true;
  // Identical case without a trigger ("mich mich", "ich ich", "ein ein"): an error.
  return false;
}

function repeatedWordIssues(text, language, out, settings) {
  const rule = ruleMap.get('DB-FICTION-DE-0001');
  if (!included(rule, settings.profile, settings)) return;
  // A word that continues a hyphenated or apostrophe compound is not a word start ("Rooming-in in"): lookbehind excludes it.
  const pattern =
    /(?<![\p{L}\p{M}\p{N}_’'\-])(?=([\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*)([ \t]+)([\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*)(?![\p{L}\p{M}\p{N}_]))/giu;
  for (const match of text.matchAll(pattern)) {
    if (match[1].toLocaleLowerCase(language) !== match[3].toLocaleLowerCase(language)) continue;
    // Letter-spaced words ("K l a s s e n") repeat single letters by design.
    if (match[1].length === 1 && match[3].length === 1) continue;
    if (isConventionalDoubling(text, match.index, match[1], match[3], language)) continue;
    const start = match.index + match[1].length + match[2].length;
    add(
      out,
      rule.id,
      language,
      start,
      start + match[3].length,
      `„${match[3]}“ steht direkt nach demselben Wort. Prüfe, ob die Wiederholung beabsichtigt ist.`,
      [],
      0.84
    );
  }
}

function sentenceRanges(text) {
  const result = [];
  const boundary = /[.!?…]+[”"»’')\]]*[ \t\r\n]+/gu;
  let start = 0;
  for (const match of text.matchAll(boundary)) {
    const end = match.index + match[0].length;
    if (text.slice(start, match.index).trim()) result.push({ start, end: match.index });
    start = end;
  }
  if (text.slice(start).trim()) result.push({ start, end: text.length });
  return result;
}

const repeatedStartStopWords = new Set([
  'a',
  'and',
  'but',
  'he',
  'i',
  'it',
  'she',
  'the',
  'they',
  'we',
  'you',
  'aber',
  'als',
  'das',
  'der',
  'die',
  'dann',
  'den',
  'der',
  'ein',
  'eine',
  'er',
  'es',
  'ich',
  'sie',
  'und',
  'wir',
]);

function fictionStyleIssues(text, language, out, settings) {
  const repeatedRule = ruleMap.get('DB-FICTION-DE-0002');
  if (included(repeatedRule, settings.profile, settings)) {
    const sentences = sentenceRanges(text)
      .map((range) => {
        const first = tokenizeWords(text.slice(range.start, range.end))[0];
        return first ? { ...first, absoluteStart: range.start + first.startOffset } : null;
      })
      .filter(Boolean);
    let runStart = 0;
    while (runStart < sentences.length) {
      const key = sentences[runStart].word.toLocaleLowerCase(language);
      let runEnd = runStart + 1;
      while (runEnd < sentences.length && sentences[runEnd].word.toLocaleLowerCase(language) === key) runEnd++;
      if (runEnd - runStart >= 3 && key.length >= 4 && !repeatedStartStopWords.has(key)) {
        // W6-Nacharbeit R5: one finding per run, at its first sentence, with the count.
        const first = sentences[runStart];
        add(
          out,
          repeatedRule.id,
          language,
          first.absoluteStart,
          first.absoluteStart + (first.endOffset - first.startOffset),
          `${runEnd - runStart} Sätze hintereinander beginnen mit „${first.word}“. Prüfe, ob die Wiederholung beabsichtigt ist.`,
          [],
          0.68
        );
      }
      runStart = runEnd;
    }
  }

  const longRule = ruleMap.get('DB-FICTION-DE-0003');
  if (included(longRule, settings.profile, settings)) {
    const threshold = Number.isInteger(settings.longSentenceWordThreshold)
      ? Math.max(20, Math.min(120, settings.longSentenceWordThreshold))
      : 45;
    for (const range of sentenceRanges(text)) {
      const count = tokenizeWords(text.slice(range.start, range.end)).length;
      if (count < threshold) continue;
      add(
        out,
        longRule.id,
        language,
        range.start,
        range.end,
        `Dieser Satz enthält ${count} Wörter. Prüfe, ob seine Gliederung beim Lesen klar bleibt.`,
        [],
        0.48
      );
    }
  }
}

// W6-Nacharbeit R5 (user decision 2026-10-12): style repetitions are judged over a whole chapter, so they belong to the
// full review (F7), not to the live check of the window around the caret. Their metadata carries checkScope: 'review';
// with settings.checkScope === 'inline' (the live check) they do not run. Without the setting every rule runs (F7,
// export checks, older callers). The direct word repetition (DB-FICTION-DE-0001, "die die") stays in the live check.
export const REVIEW_SCOPE_RULE_IDS = Object.freeze([
  'DB-FICTION-DE-0002',
  'DB-FICTION-0004',
  'DB-FICTION-0006',
  'DB-FICTION-0008',
  'DB-AUTHOR-STYLE-0002',
]);

// W6-Nacharbeit-2 (Teil 2): per-call scope. undefined = all rules (F7 export, older callers); 'inline' = live check
// without the five review rules; 'review' = F7 section check without the five review rules; 'style' = F7 scene style pass
// with only the five review rules (no spelling, grammar or direct repetition). Only these four values are accepted.
export const CHECK_SCOPES = Object.freeze(['inline', 'review', 'style']);
export function normalizeCheckScope(value) {
  if (value === undefined) return undefined;
  if (CHECK_SCOPES.includes(value)) return value;
  throw new TypeError(`Unsupported checkScope: ${typeof value === 'string' ? value.slice(0, 40) : typeof value}`);
}

// checkScope 'style' (Teil 3): only the five review-scope rules over one whole scene. Same gating as the full check
// (included(), disabled rules, categories, and the opt-in author-style setting); findings keep global offsets.
function runStyleScopeRules(text, language, profile, out, settings, { lexicon, thesaurus }) {
  fictionStyleIssues(text, language, out, settings);
  const additionalAllowed = new Set(
    ADDITIONAL_RULES.filter(
      (rule) =>
        REVIEW_SCOPE_RULE_IDS.includes(rule.id) &&
        included(rule, profile, settings) &&
        !settings.disabledCategories?.includes(rule.category)
    ).map((rule) => rule.id)
  );
  if (additionalAllowed.size)
    out.push(
      ...runAdditionalRules(text, { language, profile, settings, lexicon, allowedRules: additionalAllowed }).slice(
        0,
        Math.max(0, out.limit - out.length)
      )
    );
  if (settings.authorStyle === true) {
    const styleAllowed = new Set(
      AUTHOR_STYLE_RULES.filter(
        (rule) => included(rule, profile, settings) && !settings.disabledCategories?.includes(rule.category)
      ).map((rule) => rule.id)
    );
    if (styleAllowed.size)
      out.push(
        ...runAuthorStyleRules(text, {
          language,
          profile,
          settings,
          lexicon,
          allowedRules: styleAllowed,
          thesaurus,
        }).slice(0, Math.max(0, out.limit - out.length))
      );
  }
  // Belt and braces: the style pass may never emit a rule outside the code-owned review list.
  return out.filter((issue) => REVIEW_SCOPE_RULE_IDS.includes(issue.ruleId));
}

/** Run only deterministic Draftbound rules. Offsets are JavaScript UTF-16 offsets. */
export function runDraftboundRules(
  text,
  {
    language = 'de-AT',
    profile = PROFILES.FICTION,
    settings = {},
    lexicon,
    agreementRunner = runAgreementRules,
    syntaxChecker,
    thesaurus = null,
    punctuationExempt = [],
    sentenceStartExempt = null,
    redeStart = null,
    speechSpans = null,
  } = {}
) {
  const normalizedLanguage = normalizeLanguage(language);
  const normalizedProfile = String(profile).toUpperCase();
  if (!PROFILES[normalizedProfile]) throw new TypeError(`Unsupported checking profile: ${String(profile)}`);
  const effective = { ...settings, profile: normalizedProfile };
  const checkScope = normalizeCheckScope(settings.checkScope);
  if (checkScope === 'inline' || checkScope === 'review')
    effective.disabledRules = [...new Set([...(settings.disabledRules ?? []), ...REVIEW_SCOPE_RULE_IDS])];
  const out = [];
  out.limit = Math.max(0, Math.min(2000, Number.isInteger(settings.maxIssues) ? settings.maxIssues : 2000));
  if (checkScope === 'style') {
    if (Array.isArray(settings.enabledRules))
      effective.enabledRules = REVIEW_SCOPE_RULE_IDS.filter((id) => settings.enabledRules.includes(id));
    else effective.enabledRules = [...REVIEW_SCOPE_RULE_IDS];
    return runStyleScopeRules(String(text), normalizedLanguage, normalizedProfile, out, effective, {
      lexicon,
      thesaurus,
    });
  }
  // RK24o: emoticons inside chat spans (the context decision, spelling-context.mjs) are no punctuation: the formatting rules see them masked.
  formattingIssues(maskRanges(String(text), punctuationExempt), normalizedLanguage, out, effective);
  grammarIssues(String(text), normalizedLanguage, out, effective, sentenceStartExempt);
  if (included(AGREEMENT_RULE, normalizedProfile, effective))
    out.push(
      ...agreementRunner(String(text), { language: normalizedLanguage, settings: effective, lexicon }).slice(
        0,
        Math.max(0, out.limit - out.length)
      )
    );
  out.push(
    ...runContextGrammar(String(text), {
      language: normalizedLanguage,
      settings: effective,
      lexicon,
      allowedRules: new Set(
        CONTEXT_GRAMMAR_RULES.filter((rule) => included(rule, normalizedProfile, effective)).map((rule) => rule.id)
      ),
    }).slice(0, Math.max(0, out.limit - out.length))
  );
  repeatedWordIssues(String(text), normalizedLanguage, out, effective);
  fictionStyleIssues(String(text), normalizedLanguage, out, effective);
  const allowedRules = new Set(
    ADDITIONAL_RULES.filter(
      (rule) => included(rule, normalizedProfile, effective) && !effective.disabledCategories?.includes(rule.category)
    ).map((rule) => rule.id)
  );
  // F4: DB-DE-DIALOG-0003 reads the sentence end behind a number or an abbreviation as the syntax checker cuts it (the mirror of the kernel
  // segmentation). The cut is made once per text and only when the rule asks: a run of the checker without rules that fills the set.
  let dottedEnds = null;
  const endsSentenceBehindDottedToken =
    syntaxChecker && normalizedLanguage.startsWith('de-')
      ? (stopIndex) => {
          if (dottedEnds === null) {
            dottedEnds = new Set();
            syntaxChecker.run(String(text), {
              language: normalizedLanguage,
              settings: effective,
              allowedRules: new Set(),
              dottedSentenceEndsInto: dottedEnds,
            });
          }
          return dottedEnds.has(stopIndex);
        }
      : null;
  out.push(
    ...runAdditionalRules(String(text), {
      language: normalizedLanguage,
      profile: normalizedProfile,
      settings: effective,
      lexicon,
      allowedRules,
      endsSentenceBehindDottedToken,
      speechSpans,
    }).slice(0, Math.max(0, out.limit - out.length))
  );
  // Morphology-backed comma/agreement/verb-casing rules run only when the Utility supplied a verified morphology checker.
  if (syntaxChecker && normalizedLanguage.startsWith('de-')) {
    const syntaxAllowed = new Set(
      [...GERMAN_SYNTAX_RULES, ...GERMAN_VERB_CASING_RULES, ...CONTEXT_RULES]
        .filter(
          (rule) =>
            included(rule, normalizedProfile, effective) && !effective.disabledCategories?.includes(rule.category)
        )
        .map((rule) => rule.id)
    );
    if (syntaxAllowed.size)
      out.push(
        ...syntaxChecker
          .run(String(text), {
            language: normalizedLanguage,
            settings: effective,
            lexicon,
            allowedRules: syntaxAllowed,
            redeStart, // state of direct speech at the start of the text (a window that begins inside a speech); null: outside
            speechSpans, // F8: the speech spans of the context decision, when the caller has one
          })
          .slice(0, Math.max(0, out.limit - out.length))
      );
  }
  // Optional author-style hints: off unless settings.authorStyle === true.
  if (effective.authorStyle === true) {
    const styleAllowed = new Set(
      AUTHOR_STYLE_RULES.filter(
        (rule) => included(rule, normalizedProfile, effective) && !effective.disabledCategories?.includes(rule.category)
      ).map((rule) => rule.id)
    );
    if (styleAllowed.size)
      out.push(
        ...runAuthorStyleRules(String(text), {
          language: normalizedLanguage,
          profile: normalizedProfile,
          settings: effective,
          lexicon,
          allowedRules: styleAllowed,
          thesaurus,
        }).slice(0, Math.max(0, out.limit - out.length))
      );
  }
  return out;
}
