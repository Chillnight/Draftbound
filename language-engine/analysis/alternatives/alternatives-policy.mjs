// The alternatives of a word (package M2-A, definition `alternatives-1`, with the nuances `dialog-nuance-1`): which words the panel
// offers instead of a chosen word, in four depths of intervention.
//   a  same meaning: the only depth that can be taken into the text, one place at a time. It comes from curated data only (the
//      sets of equivalent verbs of saying in `dialog-nuance-1`); no entry of the thesaurus is ever tier a, because the thesaurus
//      lists related words whose meaning can differ (a review of common words found intensifications, near words and other parts
//      of speech among its "synonyms"). Nothing is guessed.
//   b  related words and nuance: the words of the thesaurus ("related words, the meaning can differ"; with their register marks)
//      and the verbs of saying of another nuance. Shown, never taken over.
//   c  leave the accompaniment out: the manner word after a dialog tag ("sagte er leise"). Shown with the sentence without it.
//   d  a prompt: a fixed text per situation; no sentence is made and nothing is judged.
// What the thesaurus part shows (tier b) for a word of the narration: the place is no unclear region and no name or alias of the
// project, not written in capitals; the language core reads the form with ONE sure word class (`word-class-3`), no proper noun, no
// participle, and ONE base form that the thesaurus reads the same. In the speech of a character or in a quotation (double or single
// marks) the same words are shown as a prompt only (`inSpeech`). A related word is shown in its form when exactly ONE form fits every
// analysis of the word (gender, case, number); else as its base form.
// Conditions of tier a for a verb of saying (dialog tag): the verb is in the list `dialog-nuance-1`, belongs to a set of
// equivalent verbs, the evidence the set requires holds (a reply needs a question before), the target accepts the complement, and no
// separable particle follows.
// A dialog verb of nuance (flüstern, seufzen, ...) is never in tier a.

import { ALTERNATIVES_REQUEST_LIMITS } from './alternatives-protocol.mjs';
import { WORD_CLASS_IDS, classBitOfCandidates } from '../word-class.mjs';
import {
  DIALOG_GROUPS,
  DIALOG_VERBS,
  EQUIVALENT_SETS,
  dialogVerbOf,
  requirementsHold,
} from './dialog-verb-nuances.mjs';
import {
  dialogTagAt,
  insideName,
  isPlainWord,
  sentenceAround,
  speechRegionsOf,
  speechStateAt,
} from './alternatives-context.mjs';

import { singleQuoteSpans } from '../single-quote-spans.mjs';
import { multilineQuoteRanges } from '../speech-spans.mjs';

export const ALTERNATIVES_VERSION = 'alternatives-1';

const MAX_B = 12;
const MAX_DIALOG_LEMMAS = 22;
const ANSWER_DATIVE_PRONOUNS = new Set(['mir', 'dir', 'ihm', 'ihr', 'ihnen']);
const ANSWER_PREPOSITIONAL_PRONOUNS = new Set([...ANSWER_DATIVE_PRONOUNS, 'uns', 'euch']);
const ANSWER_DATIVE_DETERMINER = /^(?:dem|einem|diesem|jenem|welchem|(?:mein|dein|sein|ihr|unser|euer|eur|kein)em)$/u;
const ANSWER_NOMINAL_DETERMINER =
  /^(?:der|die|das|den|dem|des|ein(?:e|en|em|er|es)?|(?:mein|dein|sein|ihr|unser|euer|kein)(?:e|en|em|er|es)?|dies(?:er|e|en|em|es)|jen(?:er|e|en|em|es)|welch(?:er|e|en|em|es))$/u;
const ANSWER_PREPOSITIONS = new Map([
  ['auf', 'either'],
  ['mit', 'dative'],
  ['am', 'dative'],
  ['im', 'dative'],
  ['vom', 'dative'],
  ['zum', 'dative'],
  ['beim', 'dative'],
]);
const DATIVE_ADJECTIVE = /^[\p{Ll}][\p{L}\p{M}-]*(?:en|em|er)$/u;
const WEAK_ADJECTIVE = /^[\p{Ll}][\p{L}\p{M}-]*(?:e|en|em|er|es)$/u;
// The word class of the thesaurus (n, v, a, r) that matches a class of the readings. A word whose readings are adjective and adverb
// (an adjective used as an adverb) is of the class 'adjective-adverb': both are one kind of word here, and the forms do not differ.
const POS_OF_CLASS = Object.freeze({
  noun: ['n'],
  verb: ['v'],
  adjective: ['a'],
  adverb: ['r'],
  'adjective-adverb': ['a', 'r'],
});
const VERB_POS = new Set(['VERB', 'AUX', 'MODAL']);
const fold = (value) => String(value).toLocaleLowerCase('de');
const classOf = (candidates) => {
  const bit = candidates.length ? classBitOfCandidates(candidates) : 0;
  return bit ? WORD_CLASS_IDS[Math.log2(bit)] : 'unclear';
};
const capitalise = (word) => word.charAt(0).toLocaleUpperCase('de') + word.slice(1);

/**
 * Looks at the place before anything is asked of the utility.
 * @param {{text:string, start:number, end:number, names?:string[], regions?:object[]}} input
 * @returns {{ok:false, reason:string} | {ok:true, word:string, sentenceInitial:boolean, tag:object|null, neighbours:string[],
 *   sentence:object, regions:object[]}}
 */
export function planAlternatives({ text, start, end, names = [], regions }) {
  if (
    typeof text !== 'string' ||
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    end > text.length
  )
    return { ok: false, reason: 'not-a-word' };
  const word = text.slice(start, end);
  if (!isPlainWord(word)) return { ok: false, reason: 'not-a-word' };
  const found = regions ?? speechRegionsOf(text);
  const state = speechStateAt(found, start, end);
  // Speech of a character: no tier a and nothing is taken over, but nuance and prompt are shown on request (marked `inSpeech`).
  const covers = (span) => span.start <= start && span.end >= end;
  const inSpeech =
    state === 'speech' ||
    singleQuoteSpans(text).some(covers) ||
    (text.includes('\n') && multilineQuoteRanges(text, found).some(covers));
  if (state === 'unknown') return { ok: false, reason: 'speech-unclear' };
  if (insideName(text, start, end, names)) return { ok: false, reason: 'name' };
  const tag = inSpeech ? null : dialogTagAt(text, found, start, end);
  const neighbours = tag?.extra ? [tag.extra.form] : [];
  const boundaryForms = [];
  // Scan outward from the selection. Keep only the closest distinct unresolved predicates that fit in the first request.
  const rememberPredicate = (form, offset) => {
    if (form.length > ALTERNATIVES_REQUEST_LIMITS.lineUnits || neighbours.includes(form)) return false;
    const distance = Math.abs(offset - start);
    const known = boundaryForms.find((entry) => entry.form === form);
    if (known) known.distance = Math.min(known.distance, distance);
    else boundaryForms.push({ form, distance });
    boundaryForms.sort((a, b) => a.distance - b.distance);
    if (boundaryForms.length + neighbours.length > ALTERNATIVES_REQUEST_LIMITS.neighbours) boundaryForms.pop();
    return false;
  };
  const sentence = sentenceAround(text, start, end, tag ? Infinity : undefined, rememberPredicate, names);
  return {
    ok: true,
    word,
    inSpeech,
    names,
    sentenceInitial: sentence.start === start,
    tag,
    neighbours: [...neighbours, ...boundaryForms.map((entry) => entry.form)],
    sentence,
    regions: found,
  };
}

const none = (plan, reason, extra = {}) => ({
  status: 'final',
  result: {
    version: ALTERNATIVES_VERSION,
    word: plan.word,
    mode: plan.tag ? 'dialog' : 'general',
    safe: false,
    reason,
    a: [],
    b: [],
    c: [],
    d: [],
    ...(plan.inSpeech ? { inSpeech: true } : {}),
    ...extra,
  },
});

// A predicate can close a doubtful initials boundary only when every complete reading is finite.
export function refineAlternativesSentence(plan, text, place, extras) {
  const finiteForms = new Map(
    extras
      .filter(
        (entry) =>
          entry.status === 'ok' &&
          entry.flags.length === 0 &&
          entry.candidates.length > 0 &&
          entry.candidates.every((candidate) => candidate.finite === true)
      )
      .map(({ form, candidates }) => [
        form,
        candidates.some((c) => c.persons?.includes(3) && c.numbers?.includes('singular')),
      ])
  );
  if (!finiteForms.size) return plan;
  const sentence = sentenceAround(
    text,
    place.start,
    place.end,
    plan.tag ? Infinity : undefined,
    (form, _offset, singularSubject) => (singularSubject ? finiteForms.get(form) === true : finiteForms.has(form)),
    plan.names
  );
  return { ...plan, sentence, sentenceInitial: sentence.start === place.start };
}

function previewOf(text, plan, start, end) {
  const { sentence } = plan;
  return {
    before: text.slice(sentence.start, start),
    after: text.slice(end, sentence.end),
    cutBefore: sentence.cutBefore,
    cutAfter: sentence.cutAfter,
  };
}

const match = (word, form) => (/^\p{Lu}/u.test(word) && /^\p{Ll}/u.test(form) ? capitalise(form) : form);

/** The verbs of the list that a dialog tag can offer, in the order of the panel: the set members first (tier a), then the rest. */
function dialogSelection(entry, context) {
  const chosen = [];
  const seen = new Set([entry.lemma]);
  const add = (lemma, tier) => {
    const verb = dialogVerbOf(lemma);
    if (!verb || seen.has(lemma) || !requirementsHold(verb, context)) return;
    seen.add(lemma);
    chosen.push({ lemma, tier, group: verb.group });
  };
  for (const set of EQUIVALENT_SETS) {
    if (
      set.lemmas.includes(entry.lemma) &&
      set.requires.every((need) => (need === 'previous-question' ? context.previousQuestion : context.ownQuestion))
    )
      for (const lemma of set.lemmas) add(lemma, 'a');
  }
  const rank = (verb) =>
    verb.group === entry.group ? 0 : verb.group === 'neutral' ? 1 : 2 + DIALOG_GROUPS.indexOf(verb.group);
  const rest = DIALOG_VERBS.filter((verb) => !seen.has(verb.lemma)).sort(
    (a, b) => rank(a) - rank(b) || DIALOG_VERBS.indexOf(a) - DIALOG_VERBS.indexOf(b)
  );
  for (const verb of rest) add(verb.lemma, 'b');
  return chosen.slice(0, MAX_DIALOG_LEMMAS);
}

/** The base form of a verb reading, or null when the readings name none or several. */
function verbLemmaOf(readings) {
  const lemmas = new Set(readings.candidates.filter((c) => VERB_POS.has(c.pos)).map((c) => fold(c.lemma)));
  return lemmas.size === 1 ? [...lemmas][0] : null;
}

// A word of manner after a tag: every reading is an adverb or an adjective (an adjective used as an adverb has both), no participle. The
// core cuts the list of an adjective with many forms (flag truncated); that does not matter for a hint that is only shown.
const manner = (extra) =>
  extra?.status === 'ok' &&
  extra.candidates.length > 0 &&
  extra.candidates.every((c) => (c.pos === 'ADV' || c.pos === 'ADJ') && !c.verbForms?.length) &&
  !extra.flags.some((f) => ['unknown-word', 'declared', 'too-long'].includes(f));

function wordAt(text, start, end) {
  const match = /^\s*(?<form>[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*)/u.exec(text.slice(start, end));
  if (!match) return null;
  const wordStart = start + match[0].length - match.groups.form.length;
  return { form: match.groups.form, start: wordStart, end: wordStart + match.groups.form.length };
}

function nounHeadEnd(text, start, end, adjectivePattern) {
  let word = wordAt(text, start, end);
  while (word && adjectivePattern.test(word.form)) word = wordAt(text, word.end, end);
  return word && /^\p{Lu}/u.test(word.form) ? word.end : null;
}

function nominalPhraseEnd(text, start, end, caseMode) {
  const first = wordAt(text, start, end);
  if (!first) return null;
  const folded = fold(first.form);

  if (caseMode === 'dative' && ANSWER_DATIVE_DETERMINER.test(folded))
    return nounHeadEnd(text, first.end, end, WEAK_ADJECTIVE);
  if (caseMode === 'either' && ANSWER_NOMINAL_DETERMINER.test(folded))
    return nounHeadEnd(text, first.end, end, WEAK_ADJECTIVE);
  if (caseMode === 'dative' && ANSWER_PREPOSITIONAL_PRONOUNS.has(folded)) return first.end;
  if (/^\p{Lu}/u.test(first.form)) return first.end;
  return nounHeadEnd(text, first.start, end, caseMode === 'dative' ? DATIVE_ADJECTIVE : WEAK_ADJECTIVE);
}

function terminalRemainder(text, start, end) {
  const suffix = text.slice(start, end).trimStart();
  return suffix === '' || /^[.!?…][”»"'’]*$/u.test(suffix) || /^:[^\S\r\n]*[„»“"«]/u.test(suffix);
}

/**
 * Whether the complement can safely stay when the selected direct replacement is `antworten`.
 * `erwidern` also accepts accusative objects; `antworten` does not. Ambiguous and unrecognized complements are held back.
 */
function answerComplementAllowsReplacement(text, plan, place, hasManner) {
  const { tag } = plan;
  if ((tag.position === 'after' && plan.sentence.cutAfter) || (tag.position === 'before' && plan.sentence.cutBefore))
    return false;
  const start = tag.position === 'after' ? tag.subject?.end : tag.position === 'before' ? place.end : null;
  if (!Number.isSafeInteger(start)) return false;

  const tail = text.slice(start, plan.sentence.end);
  const leading = /^[^\S\r\n]*/u.exec(tail)?.[0].length ?? 0;
  const offset = start + leading;
  const first = wordAt(text, offset, plan.sentence.end);
  if (!first) return terminalRemainder(text, offset, plan.sentence.end);

  const form = first.form;
  const folded = fold(form);
  if (hasManner && tag.extra?.start === first.start && tag.extra.end === first.end)
    return terminalRemainder(text, first.end, plan.sentence.end);
  if (ANSWER_DATIVE_PRONOUNS.has(folded)) return terminalRemainder(text, first.end, plan.sentence.end);

  if (ANSWER_DATIVE_DETERMINER.test(folded)) {
    const nounEnd = nounHeadEnd(text, first.end, plan.sentence.end, WEAK_ADJECTIVE);
    return nounEnd !== null && terminalRemainder(text, nounEnd, plan.sentence.end);
  }

  const prepositionMode = ANSWER_PREPOSITIONS.get(folded);
  if (prepositionMode) {
    const complementEnd = nominalPhraseEnd(text, first.end, plan.sentence.end, prepositionMode);
    return complementEnd !== null && terminalRemainder(text, complementEnd, plan.sentence.end);
  }

  return false;
}

/**
 * Turns the answer of the utility into the alternatives. For a verb of a dialog tag the answer may ask for a second lookup
 * (`needs`): the inflected forms of the verbs that come into question, and the compound of the word after the tag with the
 * verb (a separable verb). The second answer is passed again as `view` with `second: true`.
 * @param {ReturnType<typeof planAlternatives> & {ok:true}} plan
 * @param {string} text the scene text of the plan
 * @param {object} view `view` of `decodeAlternativesResponse`
 * @param {{start:number, end:number}} place
 * @param {{second?:boolean}} [options]
 * @returns {{status:'final', result:object} | {status:'needs', lemmas:string[], neighbours:string[]}}
 */
export function resolveAlternatives(plan, text, view, place, { second = false } = {}) {
  const { readings } = view;
  if (readings.status !== 'ok') return none(plan, 'no-readings');
  if (readings.flags.some((f) => ['unknown-word', 'declared', 'too-long'].includes(f)))
    return none(plan, 'unknown-word');
  if (readings.flags.some((f) => ['truncated', 'conflicting-sources'].includes(f)) || readings.candidates.length === 0)
    return none(plan, 'unclear-class');
  return plan.tag ? resolveDialog(plan, text, view, place, second) : resolveGeneral(plan, view);
}

function resolveDialog(plan, text, view, place, second) {
  const { tag } = plan;
  const lemma = verbLemmaOf(view.readings);
  if (!lemma) return none(plan, 'lemma-unclear');
  const extra = view.extras.find((e) => tag.extra && e.form === tag.extra.form);
  const accompany = tag.extra && manner(extra) ? tag.extra : null;
  const entry = dialogVerbOf(lemma);
  const context = { previousQuestion: tag.previousQuestion, ownQuestion: tag.ownQuestion };
  const selection = entry ? dialogSelection(entry, context) : [];
  // The word after the tag may be the particle of a separable verb: the compound of both is asked for (a verb that is known stands there).
  const compound = tag.extra ? `${fold(tag.extra.form)}${lemma}` : null;
  if (!second && (selection.length > 0 || compound))
    return {
      status: 'needs',
      lemmas: selection.map((s) => s.lemma),
      neighbours: [...(tag.extra ? [tag.extra.form] : []), ...(compound ? [compound] : [])],
    };
  const joined = compound ? view.extras.find((e) => fold(e.form) === compound) : null;
  if (joined?.status === 'ok' && joined.candidates.some((c) => VERB_POS.has(c.pos) && fold(c.lemma) === compound))
    return none(plan, 'separable');
  const base = {
    version: ALTERNATIVES_VERSION,
    dialogVersion: 'dialog-nuance-1',
    word: plan.word,
    mode: 'dialog',
    lemma,
    group: entry?.group ?? null,
  };
  const forms = new Map(view.inflections.map((item) => [item.lemma, item]));
  const formOf = (target) => {
    const item = forms.get(target);
    return item?.complete && item.forms.length === 1 ? item.forms[0] : null;
  };
  const a = [];
  const b = [];
  for (const choice of selection) {
    const form = formOf(choice.lemma);
    if (choice.tier === 'a' && form) {
      // This check belongs to the target: a reverse replacement to `erwidern` may correctly repair an accusative complement.
      if (choice.lemma === 'antworten' && !answerComplementAllowsReplacement(text, plan, place, !!accompany)) {
        b.push({ lemma: choice.lemma, form, kind: 'nuance', group: choice.group, labels: [] });
        continue;
      }
      a.push({ lemma: choice.lemma, form, replacement: form, preview: previewOf(text, plan, place.start, place.end) });
    } else b.push({ lemma: choice.lemma, form, kind: 'nuance', group: choice.group, labels: [] });
  }
  const c = [];
  if (accompany) {
    const from = text.slice(0, accompany.start).trimEnd().length;
    c.push({
      kind: 'drop',
      form: accompany.form,
      preview: {
        before: text.slice(plan.sentence.start, from),
        removed: text.slice(from, accompany.end),
        after: text.slice(accompany.end, plan.sentence.end),
        cutBefore: plan.sentence.cutBefore,
        cutAfter: plan.sentence.cutAfter,
      },
    });
  }
  const d = [];
  if (accompany) d.push({ id: 'd.dialog.show' });
  if (entry && ['loud', 'low', 'feeling'].includes(entry.group)) d.push({ id: 'd.dialog.speech' });
  else if (entry) d.push({ id: 'd.dialog.skip' });
  let reason = null;
  if (!entry) reason = 'no-data';
  else if (!requirementsHold(entry, context)) reason = 'no-answer-context';
  else if (a.length === 0) reason = 'no-equivalent';
  return { status: 'final', result: { ...base, safe: a.length > 0, reason, a, b: b.slice(0, MAX_B), c, d } };
}

function resolveGeneral(plan, view) {
  const { readings, thesaurus } = view;
  const candidates = readings.candidates;
  if (candidates.some((c) => c.pos === 'PROPN')) return none(plan, 'name');
  let className = classOf(candidates);
  if (className === 'unclear' && candidates.every((c) => c.pos === 'ADJ' || c.pos === 'ADV'))
    className = 'adjective-adverb';
  if (className === 'unclear') return none(plan, 'unclear-class');
  if (className === 'function') return none(plan, 'function-word');
  if (candidates.some((c) => c.verbForms?.length)) return none(plan, 'participle');
  const lemmas = new Set(candidates.map((c) => fold(c.lemma)));
  if (lemmas.size !== 1) return none(plan, 'lemma-unclear');
  if (thesaurus.status !== 'ok') return none(plan, thesaurus.status === 'no-lemma' ? 'no-equivalent' : 'unavailable');
  if (fold(thesaurus.lemma) !== [...lemmas][0] || !POS_OF_CLASS[className].includes(thesaurus.pos))
    return none(plan, 'lemma-mismatch');
  const locked = plan.inSpeech === true;
  const self = new Set([fold(plan.word), [...lemmas][0]]);
  const b = [];
  for (const candidate of thesaurus.candidates) {
    if (self.has(fold(candidate.term)) || b.length >= MAX_B) continue;
    const single = candidate.complete && candidate.forms.length === 1 ? candidate.forms[0] : null;
    b.push({
      lemma: candidate.term,
      form: single ? match(plan.word, single) : null,
      kind: 'related',
      group: null,
      labels: candidate.registers,
    });
  }
  return {
    status: 'final',
    result: {
      version: ALTERNATIVES_VERSION,
      word: plan.word,
      mode: 'general',
      lemma: thesaurus.lemma,
      group: null,
      safe: false,
      reason: locked ? 'in-speech' : 'no-equivalent',
      ...(locked ? { inSpeech: true } : {}),
      a: [],
      b,
      c: [],
      d: b.length > 0 ? [{ id: 'd.general.exact' }] : [],
    },
  };
}

/** The replacements that can be taken into the text: tier a only. */
export const takeableReplacements = (result) => (result?.a ?? []).map((item) => item.replacement);
