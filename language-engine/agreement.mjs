import { MORPHOLOGY } from './lexicon-runtime.mjs';
import { resolveLexiconEntry } from './lexicons.mjs';
import { buildVerbAgreementIndex, resolveVerbAgreement } from './agreement-index.mjs';

export const AGREEMENT_RULE = Object.freeze({
  id: 'DB-DE-GRAMMAR-0012',
  version: 1,
  language: 'de',
  category: 'GRAMMAR',
  severity: 'warning',
  profiles: ['FICTION', 'STANDARD', 'STRICT', 'CUSTOM'],
  description: 'Mehrzahl und Verbform prüfen',
  explanation:
    'Eng begrenzte Prüfung eines Satzanfangs mit Die + belegter Mehrzahl + belegter Verbform in der dritten Person. Keine allgemeine Syntaxanalyse.',
  source: 'Draftbound morphology agreement heuristic; reviewed lexicon 2026.10.1',
  documentationId: 'DB-DE-GRAMMAR-0012',
  autoFixSafety: 'REVIEW_REQUIRED',
});
const nouns = new Map();
function populateNouns(records, nouns) {
  for (const item of records) {
    if (item.pos === 'noun')
      for (const form of item.forms)
        if (form.number === 'plural' && form.case === 'nominative') nouns.set(form.surface, item);
  }
}
populateNouns(MORPHOLOGY, nouns);
const verbs = buildVerbAgreementIndex(MORPHOLOGY);
export function createAgreementRunner(extraRecords = []) {
  const scopedNouns = new Map();
  // Only unambiguous plural noun surfaces are eligible. Do not collapse a
  // feminine singular/plural homograph or disagreeing lexemes to the last row.
  const all = [...MORPHOLOGY, ...extraRecords],
    bySurface = new Map();
  for (const item of all)
    if (item.pos === 'noun')
      for (const form of item.forms) {
        if (!bySurface.has(form.surface)) bySurface.set(form.surface, []);
        bySurface.get(form.surface).push({ item, form });
      }
  populateNouns(all, scopedNouns);
  const scopedVerbs = buildVerbAgreementIndex(all);
  for (const [surface, analyses] of bySurface) {
    if (
      analyses.some(
        ({ form }) => form.number === 'singular' && form.case === 'nominative' && form.gender === 'feminine'
      ) ||
      new Set(analyses.map(({ item }) => item.id)).size > 1
    )
      scopedNouns.delete(surface);
  }
  return (text, options) => runAgreementRules(text, { ...options, nounIndex: scopedNouns, verbIndex: scopedVerbs });
}
export function runAgreementRules(
  text,
  { language = 'de-AT', settings = {}, lexicon, nounIndex = nouns, verbIndex = verbs } = {}
) {
  if (
    !language.startsWith('de') ||
    settings.grammar === false ||
    settings.disabledRules?.includes(AGREEMENT_RULE.id) ||
    settings.disabledCategories?.includes('GRAMMAR')
  )
    return [];
  const out = [];
  // Require a sentence boundary and adjacent noun/verb: no guessed adjective
  // inflection, unknown names, relative clauses or verb suffix reconstruction.
  const pattern = /(?:^|[.!?\n][ \t]*|[„“«»"][ \t]*)Die[ \t]+([\p{L}\p{M}]+)[ \t]+([\p{L}\p{M}]+)/gu;
  for (const match of text.matchAll(pattern)) {
    const noun = nounIndex.get(match[1]);
    if (!noun || !noun.regions.includes(language.slice(3))) continue;
    const verb = resolveVerbAgreement(verbIndex, match[2], language.slice(3), {
      fantasyEnabled: settings.fantasyLexicon !== false && lexicon?.fantasyEnabled !== false,
    });
    if (!verb) continue;
    if (noun.status === 'genre-specific' && (settings.fantasyLexicon === false || lexicon?.fantasyEnabled === false))
      continue;
    const replacement = verb.surface;
    const entry = resolveLexiconEntry(match[1], lexicon, language);
    if (entry && ['world', 'project', 'personal'].includes(entry.source)) continue;
    const tailStart = match.index + match[0].length;
    const boundedTail = text.slice(tailStart, tailStart + 320);
    const stop = boundedTail.search(/[.!?\n]/u);
    if (stop < 0 && tailStart + boundedTail.length < text.length) continue;
    const tail = stop < 0 ? boundedTail : boundedTail.slice(0, stop);
    // An explicit following subject or coordination makes this narrow rule
    // ambiguous (e.g. a title/object followed by its real subject).
    if (/\b(?:ich|du|er|sie|es|wir|ihr|man|der|die|das|und|oder)\b/iu.test(tail) || tail.includes(',')) continue;
    const startOffset = match.index + match[0].length - match[2].length;
    out.push({
      ...AGREEMENT_RULE,
      ruleId: AGREEMENT_RULE.id,
      startOffset,
      endOffset: startOffset + match[2].length,
      message: `Zu „Die ${match[1]}“ passt hier möglicherweise die Mehrzahl „${replacement}“.`,
      shortMessage: AGREEMENT_RULE.description,
      replacements: [replacement],
      confidence: 0.94,
    });
    if (out.length >= 2000) break;
  }
  return out;
}
