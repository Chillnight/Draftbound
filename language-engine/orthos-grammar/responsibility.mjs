// DATIV-DOPPELPFAD: one party is responsible for each error pattern between the JS rules and the Orthos core.
// The table below maps a JS case rule to the core rules that decide the same construct class. When the core provider is active and one of
// these core rules is active (not in ORTHOS_MODUS_AUS), the JS rule gives way:
//   1. Narrative: of a JS finding and an overlapping finding of one of its core rules exactly one stays: the core finding if its kind is at least
//      as strong, else the JS finding (the core only hints, the JS rule is certain). Exception, field coreJudgementDecides: where the core
//      hints on purpose (ambiguity, "Er denkt an es" after "Das Baby schläft") its judgement stands whatever the kind. A JS finding
//      where the core reports nothing stays: the core does not cover this instance, the JS rule is the only party there (no double report).
//   2. Direct speech: the JS rule follows the speech decision of the core (field coreSpeech): where the core is deliberately silent in speech the
//      JS finding is dropped; where the core only hints, its overlapping hint replaces the JS finding and a JS finding the core does not cover
//      stays; where the core reports errors in speech, the JS finding may stay (after rule 1).
//      coreSpeech is the stance of the core rules of the row in speech: silent = no error (the JS finding goes), hint = hints only, error = errors.
//      The test w7-dative-responsibility checks the values against the real core (drift protection). A row of typography or of the punctuation
//      around a speech has no stance (no coreSpeech): direct speech makes no difference to such a rule, only rule 1 applies.
//   3. Fallback: without an active core (provider off, rule off, kernel missing) nothing here applies and the JS rule reports as before.
//   4. The core leads the class (field coreLeads): the core decides the whole construct class, and its silence is a judgement too (it is silent
//      exactly on the correct sentences, so a JS finding that survives there is a false alarm). The JS rules of such a row (jsRules) and the
//      named branches of a rule (jsParts, "<rule id>/<part>") do not report where the core checked, when at least one core rule of the row
//      really runs (coreLedRules). "Where the core checked" follows from the result of the check (coreCoverage), not from readiness: when the
//      core delivered nothing (no complete identity, a stale state, a core error), the led rules and parts report for the whole text; inside
//      the unchecked spans of a partial check they report there (withoutLedWhereChecked). Rules 1 and 2 have nothing to do where the core
//      checked; in an unchecked span rule 2 applies with the stance of the row, as it did before the row was led. When no core rule of the
//      row runs, rule 3 applies: the JS rule and all its branches report as before.
//   A core rule runs when it is in the rule table of the ready core, is not disabled for the core and its category is not switched off: the
//   finding of a rule whose category is off is never shown, so such a rule neither leads a row nor replaces a JS finding (runningCoreRules).
// The same mechanism as the earlier guards (settings.orthosKernRegeln for the reflexive JS rules, GLEICHWERTIG pairs for punctuation and
// capitalisation): the table is the only source, the engine has no special case. New pairs come as rows, never as word lists.
import { replacementVerdict } from '../context/apply-guard.mjs';
import { hasPendingReplacements } from '../model.mjs';
import { ORTHOS_GRAMMAR_PROVIDER, findingKindOf } from './gleichwertig.mjs';
import { getRuleMetadata } from './rules-metadata.mjs';

export const CORE_SPEECH = Object.freeze({ SILENT: 'silent', HINT: 'hint', ERROR: 'error' });

/**
 * One row per construct class.
 * @typedef {object} ResponsibilityRow
 * @property {string} construct Name of the class.
 * @property {string} theme Short description with an example.
 * @property {readonly string[]} jsRules JS rules that belong to the class as a whole.
 * @property {readonly string[]} [jsParts] Branches of JS rules that belong to the class ("<rule id>/<part>"); the rest of the rule is not touched.
 * @property {readonly string[]} coreRules Core rules that decide the class.
 * @property {boolean} [coreLeads] The core leads the class: the JS rules and parts do not report where the core checked while one of the core rules runs.
 * @property {string} [coreSpeech] Stance of the core rules in direct speech (absent where speech makes no difference). On a row with coreLeads it
 *   takes effect only where the core did not check and the JS rule reports in its place.
 * @property {boolean} [coreJudgementDecides] The core judgement stands whatever its kind (rows without coreLeads).
 */

/** @type {readonly ResponsibilityRow[]} */
export const RESPONSIBILITY = Object.freeze([
  Object.freeze({
    construct: 'dative-plural',
    theme: 'Dativ Plural ohne -n (mit den Kinder, hilft den Kinder)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0026']),
    coreRules: Object.freeze(['OG-DE-KONGRUENZ-0013', 'OG-DE-KONGRUENZ-0001', 'OG-DE-KASUS-0024', 'OG-DE-KASUS-0026']),
    coreSpeech: CORE_SPEECH.HINT,
    coreJudgementDecides: true,
  }),
  Object.freeze({
    construct: 'preposition-case',
    theme: 'Dativform nach Akkusativpräposition (durch dem Park)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0022']),
    coreRules: Object.freeze(['OG-DE-KASUS-0003', 'OG-DE-KASUS-0009']),
    // The case after a preposition has colloquial variants: the core rules are silent in direct speech, and the JS rule follows.
    coreSpeech: CORE_SPEECH.SILENT,
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'weak-masculine',
    theme: 'Schwaches Maskulinum ohne Endung in obliquer Form (den Student)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0016']),
    coreRules: Object.freeze([
      'OG-DE-KONGRUENZ-0005',
      'OG-DE-KONGRUENZ-0017',
      'OG-DE-KONGRUENZ-0001',
      'OG-DE-KASUS-0061',
    ]),
    coreLeads: true,
    coreSpeech: CORE_SPEECH.SILENT,
  }),
  Object.freeze({
    construct: 'two-way-preposition',
    theme: 'Wechselpräposition: Akkusativ bei Richtung, Dativ bei Ort (legte auf dem Tisch, liegt auf den Tisch)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0017', 'DB-DE-GRAMMAR-0018']),
    // Not led: the core does not report the class with a feminine dative ("Er legte das Buch in der Schublade."), so its silence is no judgement.
    coreRules: Object.freeze(['OG-DE-KASUS-0008', 'OG-DE-KASUS-0012', 'OG-DE-KASUS-0053']),
    coreSpeech: CORE_SPEECH.SILENT,
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'dative-verb-pronoun',
    theme: 'Akkusativpronomen nach Dativverb (hilft ihn, gehört ihn)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0019', 'DB-DE-GRAMMAR-0032']),
    coreRules: Object.freeze([
      'OG-DE-KASUS-0001',
      'OG-DE-KASUS-0005',
      'OG-DE-KASUS-0050',
      'OG-DE-KASUS-0051',
      'OG-DE-KASUS-0052',
    ]),
    coreSpeech: CORE_SPEECH.SILENT,
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'prepositional-object',
    theme: 'Fester Kasus nach Verb mit Präposition (wartet auf dem Bus)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0027', 'DB-DE-GRAMMAR-0034']),
    // The core is silent on purpose where the dative group can be a place or a time (Sie dachte an dem Abend nur an ihn). It does not report the
    // class "dative instead of accusative" at all (Er hoffte auf einem Sieg.): a known gap, accepted with the decision to let the core lead.
    coreRules: Object.freeze(['OG-DE-KASUS-0018', 'OG-DE-KASUS-0028', 'OG-DE-KASUS-0006']),
    coreLeads: true,
    coreSpeech: CORE_SPEECH.SILENT,
  }),
  Object.freeze({
    construct: 'genitive-verb',
    theme: 'Akkusativ oder Dativ statt Genitiv nach Genitivverb (gedenkt den Toten)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0031']),
    coreRules: Object.freeze(['OG-DE-KASUS-0041', 'OG-DE-KASUS-0005', 'OG-DE-KASUS-0017']),
    coreSpeech: CORE_SPEECH.ERROR,
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'reflexive-missing',
    theme: 'Reflexivpronomen fehlt bei nur reflexivem Verb (kümmerte um)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0028', 'DB-DE-GRAMMAR-0033']),
    coreRules: Object.freeze(['OG-DE-KASUS-0054']),
    coreSpeech: CORE_SPEECH.ERROR,
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'pronominal-adverb',
    theme: 'Präpositionaladverb statt Präposition mit es (an es gewöhnt)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0024']),
    coreRules: Object.freeze(['OG-DE-KASUS-0038']),
    coreSpeech: CORE_SPEECH.SILENT,
    coreJudgementDecides: true,
  }),
  Object.freeze({
    construct: 'relative-genitive',
    theme: 'dessen oder deren nach dem Genus des Bezugsworts (die Frau, dessen Hund)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0025']),
    coreRules: Object.freeze(['OG-DE-KONGRUENZ-0034']),
    coreLeads: true,
    coreSpeech: CORE_SPEECH.SILENT,
  }),
  Object.freeze({
    construct: 'comparison-particle',
    theme: 'als oder wie beim Vergleich (größer wie)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0023']),
    coreRules: Object.freeze(['OG-DE-KONTEXT-0044']),
    coreSpeech: CORE_SPEECH.HINT,
    coreJudgementDecides: true,
  }),
  Object.freeze({
    construct: 'relative-clause-comma',
    theme: 'Komma vor dem Relativsatz mit dessen, deren, welch- (den Mann dessen Hund bellte)',
    jsRules: Object.freeze([]),
    // Only this branch: the JS rule reads every dessen, deren or welch- after a noun as a relative pronoun ("erbte die Tochter dessen Schloss").
    // The branch with der, die, das and a pronoun stays with the JS rule (the core misses "Die Schuhe die er gekauft hat passen nicht.").
    jsParts: Object.freeze(['DB-DE-COMMA-0007/dessen-deren-welch']),
    coreRules: Object.freeze(['OG-DE-KOMMA-0001']),
    coreLeads: true,
  }),
  Object.freeze({
    construct: 'infinitive-group-after-noun',
    theme: 'Komma vor der erweiterten Infinitivgruppe am Nomen (den Plan sofort abzureisen)',
    jsRules: Object.freeze([]),
    jsParts: Object.freeze(['DB-DE-COMMA-0009/noun-frame']),
    coreRules: Object.freeze(['OG-DE-KOMMA-0003', 'OG-DE-KOMMA-0092']),
    coreLeads: true,
  }),
  Object.freeze({
    construct: 'tot-tod',
    theme: 'tot oder Tod (in den tot)',
    jsRules: Object.freeze(['DB-DE-ORTHO-0016']),
    // Not led: the core misses "Tod" after a form of sein with a noun as subject and "tot" after a contracted preposition ("Der Hund war Tod.",
    // "bis zum tot"). Where both report, the core finding stays; where only the JS rule reports, its finding stays. No speech stance: the
    // spelling of the two words is the same in direct speech.
    coreRules: Object.freeze(['OG-DE-KONTEXT-0010']),
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'subordinate-verb-position',
    theme: 'Gebeugtes Verb im Nebensatz nicht am Ende (dass er kommt nicht)',
    jsRules: Object.freeze(['DB-DE-CTX-0002']),
    coreRules: Object.freeze(['OG-DE-STELLUNG-0003', 'OG-DE-STELLUNG-0010', 'OG-DE-STELLUNG-0002']),
    coreLeads: true,
  }),
  Object.freeze({
    construct: 'coordinated-subject-verb',
    theme: 'Verb im Singular nach gemeinsamem Subjekt im Plural (blieben stehen und macht)',
    jsRules: Object.freeze(['DB-DE-GRAMMAR-0014']),
    coreRules: Object.freeze(['DB-DE-AGREE-0003']),
    coreLeads: true,
  }),
  Object.freeze({
    construct: 'plural-apostrophe',
    theme: 'Apostroph vor dem Plural-s (zwei Auto’s)',
    jsRules: Object.freeze(['DB-DE-ORTHO-0015']),
    coreRules: Object.freeze(['OG-DE-ZEICHEN-0029', 'OG-DE-ZEICHEN-0009']),
    coreLeads: true,
  }),
  Object.freeze({
    construct: 'daytime-noun',
    theme: 'Tageszeit nach heute, gestern, morgen groß (heute abend)',
    jsRules: Object.freeze(['DB-DE-ORTHO-0014']),
    coreRules: Object.freeze(['OG-DE-ORTHO-0018']),
    coreLeads: true,
  }),
  Object.freeze({
    construct: 'separable-verb-joined',
    theme: 'Trennbares Verb im Hauptsatz zusammengeschrieben (Sie anrief ihn)',
    jsRules: Object.freeze(['DB-DE-CTX-0001']),
    coreRules: Object.freeze(['OG-DE-VERB-0021']),
    // Both rules are silent in direct speech; in narrative both report an error at the verb and the core finding stays (rule 1).
    coreSpeech: CORE_SPEECH.SILENT,
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'capitalised-verb',
    theme: 'Gebeugtes Verb mitten im Satz großgeschrieben (und er Sagte nichts)',
    jsRules: Object.freeze(['DB-DE-ORTHO-0025']),
    coreRules: Object.freeze(['OG-DE-ORTHO-0048']),
    // The core only hints (and covers fewer positions): in narrative the certain JS finding stays and the overlapping core hint goes (rule 1).
    coreSpeech: CORE_SPEECH.HINT,
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'separated-spelling-list',
    theme: 'Getrennt statt zusammen aus der festen Liste (auf gemacht, irgend etwas, gegen über)',
    jsRules: Object.freeze(['DB-DE-ORTHO-0020']),
    coreRules: Object.freeze(['OG-DE-ORTHO-0049', 'OG-DE-ORTHO-0050', 'OG-DE-ORTHO-0054', 'OG-DE-ORTHO-0016']),
    // The core covers a part of the list and judges with the second reading ("gegen über dem Haus kreisten …"): where it reports, its
    // judgement stands, also as a hint. Entries the core does not report ("nach hause") stay with the JS rule.
    coreSpeech: CORE_SPEECH.ERROR,
    coreJudgementDecides: true,
  }),
  Object.freeze({
    construct: 'nominalised-adjective',
    theme: 'Substantiviertes Adjektiv nach etwas, nichts, viel klein (etwas schönes)',
    jsRules: Object.freeze(['DB-DE-ORTHO-0022']),
    coreRules: Object.freeze(['OG-DE-ORTHO-0025']),
    coreSpeech: CORE_SPEECH.ERROR,
    coreJudgementDecides: false,
  }),
  Object.freeze({
    construct: 'quotation-mark-form',
    theme: 'Form der Anführungszeichen (gerade Zeichen, uneinheitliches Paar „…”)',
    jsRules: Object.freeze(['DB-TYPO-0012']),
    coreRules: Object.freeze(['OG-DE-ZEICHEN-0030', 'OG-DE-ZEICHEN-0017']),
    // The JS rule reports the pair as one finding, the core each mark: where the core reports a mark of the pair, its findings stay. Pairs the
    // core does not report (“…”) stay with the JS rule.
    coreSpeech: CORE_SPEECH.HINT,
    coreJudgementDecides: false,
  }),
  // Typography and the colon before a speech: the core covers a part of each class (the comma, the dash between words, the speech in „…“).
  // Where both report, the core finding stays; where only the JS rule reports, its finding stays. No speech stance.
  // DB-TYPO-0001 (several blanks) has no row: with the core finding instead of the JS finding, the legacy rule of the F7 path would appear at
  // the place (the JS finding hides it there).
  Object.freeze({
    construct: 'space-before-punctuation',
    theme: 'Leerzeichen vor dem Satzzeichen (Sie kam , sah und ging)',
    jsRules: Object.freeze(['DB-TYPO-0003']),
    coreRules: Object.freeze(['OG-DE-ZEICHEN-0014']),
    coreJudgementDecides: true,
  }),
  Object.freeze({
    construct: 'hyphen-as-dash',
    theme: 'Bindestrich mit Leerzeichen (West - Ost, wartete - vergeblich)',
    jsRules: Object.freeze(['DB-TYPO-0011']),
    coreRules: Object.freeze(['OG-DE-ZEICHEN-0045', 'OG-DE-ZEICHEN-0001']),
    coreJudgementDecides: true,
  }),
  Object.freeze({
    construct: 'speech-colon',
    theme: 'Doppelpunkt vor der wörtlichen Rede (Sie sagte „Komm her“)',
    jsRules: Object.freeze(['DB-DE-DIALOG-0002']),
    coreRules: Object.freeze(['OG-DE-ZEICHEN-0035']),
    coreJudgementDecides: true,
  }),
]);

const BY_JS_RULE = new Map(RESPONSIBILITY.flatMap((row) => row.jsRules.map((id) => [id, row])));

/** Table row for a JS rule, or undefined. */
export function responsibilityOf(jsRuleId) {
  return BY_JS_RULE.get(jsRuleId);
}

/**
 * Core rules that really run in a check: the rules of the ready core's rule table that are not disabled for it and whose category is not
 * switched off (the finding of such a rule is never shown, so the rule does not count as running).
 * @param {readonly string[]} ruleIds Rule table of the core (empty without a ready core).
 * @param {readonly string[]} disabledRules Rules the core does not run in this check (settings, style switch, Orthos mode list).
 * @param {readonly string[]} [disabledCategories] Categories the user switched off (settings.disabledCategories).
 * @returns {string[]} In the order of the rule table.
 */
export function runningCoreRules(ruleIds, disabledRules, disabledCategories) {
  const disabled = new Set(Array.isArray(disabledRules) ? disabledRules : []);
  const categoriesOff = new Set(Array.isArray(disabledCategories) ? disabledCategories : []);
  const categoryOff = (id) => categoriesOff.size > 0 && categoriesOff.has(getRuleMetadata(id)?.category);
  return (Array.isArray(ruleIds) ? ruleIds : []).filter((id) => !disabled.has(id) && !categoryOff(id));
}

const NOTHING_LED = Object.freeze({ rules: Object.freeze([]), parts: Object.freeze([]) });

/**
 * JS rules and rule parts the core leads in a check (rule 4 of the head comment): those of the rows with coreLeads of which at least one core
 * rule really runs. They do not run in this check. Without a running core rule of a row its JS rules report as before (fallback).
 * @param {Iterable<string> | null | undefined} coreRunning Core rule ids that really run (runningCoreRules); null or empty: core off.
 * @returns {{ rules: readonly string[], parts: readonly string[] }} Sorted ids; parts are named "<rule id>/<part>".
 */
export function coreLedRules(coreRunning) {
  const running = coreRunning instanceof Set ? coreRunning : new Set(coreRunning ?? []);
  if (running.size === 0) return NOTHING_LED;
  const rows = RESPONSIBILITY.filter((row) => row.coreLeads === true && row.coreRules.some((id) => running.has(id)));
  return {
    rules: rows.flatMap((row) => row.jsRules).sort(),
    parts: rows.flatMap((row) => row.jsParts ?? []).sort(),
  };
}

/** The core checked nothing of the text: it did not run, or it ran and delivered nothing. */
const NOTHING_CHECKED = Object.freeze({ checked: false, unchecked: Object.freeze([]) });

/**
 * What the core checked of one text, from the result of the grammar provider (provider.mjs).
 * @param {{ status?: string, partial?: boolean, missing?: readonly { start: number, end: number }[] } | null | undefined} result Result of
 *   the provider; null or undefined when the provider did not run or threw.
 * @param {number} textLength Length of the checked text in UTF-16 units.
 * @returns {{ checked: boolean, unchecked: readonly { start: number, end: number }[] }} checked: the core delivered a result for the text.
 *   unchecked: the spans of a partial check the core left out (half-open, sorted, inside the text); empty when it checked the whole text.
 */
export function coreCoverage(result, textLength) {
  if (result?.status !== 'ok') return NOTHING_CHECKED;
  const unchecked = (result.partial === true && Array.isArray(result.missing) ? result.missing : [])
    .filter(
      (span) =>
        Number.isSafeInteger(span?.start) &&
        Number.isSafeInteger(span?.end) &&
        span.start >= 0 &&
        span.start < span.end &&
        span.end <= textLength
    )
    .map((span) => ({ start: span.start, end: span.end }))
    .sort((left, right) => left.start - right.start || left.end - right.end);
  return { checked: true, unchecked };
}

/**
 * The findings of the JS rules of one partial check without those the core leads at a place it checked. A led finding stays where the core did
 * not check: its start lies in an unchecked span (the core owns a finding by its anchor in the same way).
 * @param {readonly object[]} rawIssues Raw findings of the JS rules (ruleId, startOffset; rulePart for a finding of a named part).
 * @param {{ rules: readonly string[], parts: readonly string[] }} led Result of coreLedRules.
 * @param {readonly { start: number, end: number }[]} unchecked Unchecked spans (coreCoverage).
 * @returns {object[]} The findings that stay, in the order of the input.
 */
export function withoutLedWhereChecked(rawIssues, led, unchecked) {
  const rules = new Set(led.rules);
  const parts = new Set(led.parts);
  const isLed = (issue) =>
    rules.has(issue.ruleId) || (typeof issue.rulePart === 'string' && parts.has(`${issue.ruleId}/${issue.rulePart}`));
  const coreSkipped = (offset) => unchecked.some((span) => span.start <= offset && offset < span.end);
  return rawIssues.filter((issue) => !isLed(issue) || coreSkipped(issue.startOffset));
}

const overlaps = (a, b) => a.startOffset < b.endOffset && b.startOffset < a.endOffset;
const KIND_RANK = Object.freeze({ error: 3, option: 2, hint: 1, style: 0 });
const rankOf = (issue) => KIND_RANK[findingKindOf(issue)] ?? 0;

/**
 * Applies the table to the issues of one check (rules 1 to 3 of the head comment). A finding of a row the core leads gets here only from a
 * place the core did not check; there no core finding overlaps it, and it follows the speech stance of its row.
 * coreActive: Set of core rule ids that really run (null or empty: core off, nothing changes).
 * inSpeech(startOffset, endOffset): true if the span lies in direct speech.
 * Of a JS finding and an overlapping finding of one of its core rules exactly one stays: the core finding if its kind is at least as strong
 * (error over hint), otherwise the JS finding (a core hint does not weaken a certain JS error: no loss of error coverage).
 * Returns the issues without the dropped findings.
 */
export function applyResponsibility(issues, { coreActive, inSpeech }) {
  if (!(coreActive instanceof Set) || coreActive.size === 0) return issues;
  const dropped = new Set();
  const coreIssues = issues.filter((issue) => issue.provider === ORTHOS_GRAMMAR_PROVIDER);
  for (const issue of issues) {
    if (issue.provider === ORTHOS_GRAMMAR_PROVIDER) continue;
    const row = BY_JS_RULE.get(issue.ruleId);
    if (!row) continue;
    const activeRules = row.coreRules.filter((id) => coreActive.has(id));
    if (!activeRules.length) continue; // fallback: no responsible core rule runs
    const speech = typeof inSpeech === 'function' && inSpeech(issue.startOffset, issue.endOffset);
    for (const core of coreIssues) {
      if (!activeRules.includes(core.ruleId) || !overlaps(core, issue)) continue;
      // coreJudgementDecides: the core rule hints on purpose (ambiguity, for example an "es" that can be a child): its judgement stands, whatever the kind.
      dropped.add(row.coreJudgementDecides || rankOf(core) >= rankOf(issue) || speech ? issue : core);
    }
    // speech: the JS finding follows the core. Where the core is deliberately silent the JS finding goes; where the core only hints, the
    // overlapping hint replaces it (loop above) and a JS finding the core does not cover stays (no loss of error coverage).
    if (speech && row.coreSpeech === CORE_SPEECH.SILENT) dropped.add(issue);
  }
  return issues.filter((issue) => !dropped.has(issue));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// QG5 M2: follow-up findings are resolved centrally (one place, called by engine.mjs before deduplicateIssues).
//
// A punctuation rule sometimes builds a reading on a word that is already reported as misspelled: a typo that happens to be an
// imperative gives a missing-comma finding for an address, a wrongly capitalised verb read as a noun gives a superfluous comma before "als".
// The finding of the misspelled word is the real error; the punctuation finding is its consequence and is dropped. Nothing is changed in the
// primary finding.
//
//   Primary   = a word-level error: category SPELLING or ORTHOGRAPHY, findingKind "error" (the same mapping the engine uses everywhere), and the
//               span is a single word. Decided by category, kind and span shape, never by a list of rule ids. A hint or style finding is no
//               primary and suppresses nothing.
//   Secondary = a finding that states itself that its verdict rests on the reading of its related words (evidence key reading = related, set by
//               the rule in the core and validated in kernel.mjs) and whose related span carries a primary finding. A related span alone is NOT
//               decisive: KOMMA-0001/-0002/-0003 name the partner of the comma pair or an alternative there ("Das haus das ich kaufte ist alt." must
//               keep the comma error next to the capitalisation error). New rules opt in with the key; no list of rule ids here. The own span is NOT decisive: it is often only the
//               carrier of the position (a missing comma reported on the word before it) or the place of the correction, and a spelling finding
//               inside it does not make the grammar finding a consequence (measured: "mit Deinen Freunde", "am gutesten" would lose a real error).
//
// Pure function over unified issues; no text, no lexicon, no clock. The caller passes only the findings the user will see (after
// disabling and ignoring), so a hidden or ignored primary never swallows a finding.
// (Kept in this module because it is already part of the browser delivery listed in server.mjs; a new file would need an entry there.)

const WORD_ERROR_CATEGORIES = new Set(['SPELLING', 'ORTHOGRAPHY']);

/** True for a single word: at least one letter, no whitespace. */
function isSingleWord(excerpt) {
  return typeof excerpt === 'string' && /\p{L}/u.test(excerpt) && !/\s/u.test(excerpt);
}

/** A word-level error of spelling or capitalisation of one word (the primary of a follow-up). */
export function isWordLevelError(issue) {
  return (
    WORD_ERROR_CATEGORIES.has(issue?.category) &&
    findingKindOf(issue) === 'error' &&
    Number.isInteger(issue.startOffset) &&
    Number.isInteger(issue.endOffset) &&
    issue.endOffset > issue.startOffset &&
    isSingleWord(issue.expected)
  );
}

/** Spans whose words decide the reading of a finding: its related spans, but only if the rule states the dependency (evidence key reading). */
export function decisiveSpans(issue) {
  if (issue?.evidence?.reading !== 'related') return [];
  return (Array.isArray(issue.relatedSpans) ? issue.relatedSpans : [])
    .filter((span) => Number.isInteger(span?.start) && Number.isInteger(span?.end) && span.end > span.start)
    .map((span) => ({ start: span.start, end: span.end }));
}

/**
 * Splits the issues into the findings that stay and the follow-up findings that are dropped.
 * Returns { kept, suppressed }; `kept` keeps the order of the input, `suppressed` holds { issue, because } pairs for diagnostics and tests.
 */
export function resolveFollowUpFindings(issues) {
  const primaries = issues.filter(isWordLevelError);
  if (primaries.length === 0) return { kept: issues, suppressed: [] };
  const kept = [];
  const suppressed = [];
  for (const issue of issues) {
    const spans = isWordLevelError(issue) ? [] : decisiveSpans(issue);
    if (spans.length === 0) {
      kept.push(issue);
      continue;
    }
    const because = primaries.find((primary) =>
      spans.some((span) => primary.startOffset < span.end && span.start < primary.endOffset)
    );
    if (because) suppressed.push({ issue, because });
    else kept.push(issue);
  }
  return { kept, suppressed };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// F12: one card per correction (one place, called by engine.mjs after resolveFollowUpFindings). It takes the place of the step for the Swiss
// spelling of one word (F9-DE item 6), which is a special case of it, and of the earlier decision PG2-03 for the case of the same edit.
//
// Two findings of different rules on overlapping spans whose first corrections give the same text describe one correction: one card stays. The
// spans may differ („her.“, sagte“ and the full stop alone). Two different first corrections stay two cards, also on one word.
//   Who stays: the stronger kind (error, option, hint, style); at equal kind the card whose first correction the client can apply (the
//   question of verifyBeforeApply, context/apply-guard.mjs, for a choice confirmed in review); then the core before a JS rule before the
//   speller; of two findings of the same source the earlier one. Nothing is mixed into the card that stays except providerEvidence.
//   Not read: a finding without a correction, or with a list that is still pending (the on-demand live check).
//   Exception: DB-TYPO-0001 never leaves. Its card hides the old rule repeated-space of the review path (see the note at the rows above),
//   and the client settles that pair itself.
// The step runs on the findings the user will see (after disabling and ignoring): with a rule disabled or its finding ignored the other card
// is back. Direct speech makes no difference: each finding has passed its own decision on speech before.
// (Kept in this module because it is part of the browser delivery listed in server.mjs; a new file would need an entry there.)

/** The speller's finding on a word that the dictionary does not know. */
const SPELLER_RULE = 'DB-LEX-SPELL-0001';
/** Rules whose card stays beside another one with the same correction. */
const NEVER_LEAVES = new Set(['DB-TYPO-0001']);

const firstCorrection = (issue) => {
  if (hasPendingReplacements(issue)) return undefined;
  const first = Array.isArray(issue?.replacements) ? issue.replacements[0] : undefined;
  return typeof first === 'string' ? first : first?.value;
};
const sourceRank = (issue) => (issue.provider === ORTHOS_GRAMMAR_PROVIDER ? 2 : issue.ruleId === SPELLER_RULE ? 0 : 1);
const clientApplies = (issue) =>
  issue.canApply !== false && replacementVerdict(issue, firstCorrection(issue), { authored: true }).ok;

/** Can a finding take part: a first correction, and an excerpt that is the text of its span. */
function isCorrection(issue) {
  return (
    typeof firstCorrection(issue) === 'string' &&
    typeof issue.expected === 'string' &&
    issue.endOffset - issue.startOffset === issue.expected.length
  );
}

/**
 * Do the first corrections of two findings on overlapping spans give the same text? The two excerpts cover the place, so the text itself is not
 * needed.
 */
function sameEdit(a, b) {
  const [first, second] = a.startOffset <= b.startOffset ? [a, b] : [b, a];
  const from = first.startOffset;
  const place = first.expected + second.expected.slice(first.endOffset - second.startOffset);
  const after = (issue) =>
    place.slice(0, issue.startOffset - from) + firstCorrection(issue) + place.slice(issue.endOffset - from);
  return after(first) === after(second);
}

/** The card of the two that stays; the first argument is the earlier finding. */
function strongerCard(a, b) {
  const difference =
    rankOf(a) - rankOf(b) || Number(clientApplies(a)) - Number(clientApplies(b)) || sourceRank(a) - sourceRank(b);
  return difference >= 0 ? a : b;
}

/**
 * The visible findings with one card per correction. Pure function; keeps the order of the input. Complexity O(n log n) for the order by place
 * plus the pairs that overlap.
 * @param {readonly object[]} issues Unified issues the user would see.
 * @returns {readonly object[]} The same array when every finding stays.
 */
export function oneCardPerCorrection(issues) {
  const candidates = issues
    .map((issue, index) => ({ issue, index }))
    .filter(({ issue }) => isCorrection(issue))
    .sort((a, b) => a.issue.startOffset - b.issue.startOffset || a.index - b.index);
  /** @type {Map<number, number>} index of a card that leaves -> index of the card that stays */
  const leaving = new Map();
  for (let left = 0; left < candidates.length; left++) {
    const a = candidates[left];
    for (let right = left + 1; right < candidates.length; right++) {
      const b = candidates[right];
      if (b.issue.startOffset >= a.issue.endOffset) break;
      if (leaving.has(a.index)) break;
      if (leaving.has(b.index) || a.issue.ruleId === b.issue.ruleId || !sameEdit(a.issue, b.issue)) continue;
      const [earlier, later] = a.index < b.index ? [a, b] : [b, a];
      const stays = strongerCard(earlier.issue, later.issue) === earlier.issue ? earlier : later;
      const goes = stays === earlier ? later : earlier;
      if (!NEVER_LEAVES.has(goes.issue.ruleId)) leaving.set(goes.index, stays.index);
    }
  }
  if (leaving.size === 0) return issues;
  const evidence = new Map();
  for (const [from, to] of leaving) {
    const gone = issues[from];
    const own = evidence.get(to) ?? issues[to].providerEvidence ?? [];
    const joined = [...own, ...(gone.providerEvidence ?? []), gone.source].filter(
      (value) => typeof value === 'string' && value
    );
    evidence.set(to, [...new Set(joined)]);
  }
  return issues
    .map((issue, index) => (evidence.has(index) ? { ...issue, providerEvidence: evidence.get(index) } : issue))
    .filter((_, index) => !leaving.has(index));
}
