// W7-GrammatikEngine GENRE-2: English passages inside German text are checked with the English dictionary.
// Callers: speller-genre.mjs (englishSpanPlan, called by genrePlan) and providers.mjs (prepareEnglishCheck, one call per spelling run).
//
// Two stages, no list of German words:
//   1. Candidates (englishSpans, from function words alone, synchronous): a paragraph, or else a segment of it (segments end at quotation marks, sentence
//      punctuation, ; : and dashes), that has at least ENGLISH_MIN_WORDS words, at least ENGLISH_MIN_STRONG different English function words that are
//      no German words (the, and, you, are, that ...) and a share of English function words of at least ENGLISH_MIN_SHARE.
//   2. Spans (prepareEnglishCheck): the dictionaries decide. Every word of a candidate is looked up in the German and in the English dictionary.
//      E = unknown in German and valid in English; D = a lower-case word that German knows and English does not (lachte, laut); everything else
//      is neutral. A candidate is cut at every D word. A piece is a span when it again has enough English function words and more than half of
//      its words are E. So the border lies at the punctuation or where the majority tips; the German rest of the paragraph stays German, and the
//      whole candidate is released only when it contains no D word. Single English words and short quotations are never spans.
// The first and last word of a span that was cut out of a larger text (the span edge) is released only if no valid German word lies one edit away
// (sit for sie), except for English function words (do, to): at the edge a German typo is read as English too easily.
//
// What the provider does with a span: the words in it that the German speller reports are checked with the English dictionary (same batches and
// same failure behaviour as the other supplementary runs). Valid English words are no finding. Unknown ones stay findings with English suggestions.
// An unavailable or incomplete English run, or a missing German dictionary, decides nothing: the German finding stays.
import { createUnifiedIssue, AUTO_FIX_SAFETY, REPLACEMENT_STATE_PENDING } from './model.mjs';
import { checkSupplementaryWords } from './supplementary-check.mjs';

// English function words that are no German words, the base of the candidate detection.
const ENGLISH_STRONG = new Set([
  'the',
  'and',
  'you',
  'your',
  'are',
  'were',
  'that',
  'this',
  'with',
  'not',
  'but',
  'have',
  'has',
  'what',
  'just',
  'would',
  'how',
  'when',
  'where',
  'who',
  'why',
  'dont',
  'its',
  'they',
  'there',
  'from',
  'about',
  'thanks',
  'thank',
  'please',
  'tomorrow',
  'been',
  'could',
  'should',
  'because',
  'really',
]);
const ENGLISH_WEAK = new Set([
  'i',
  'it',
  'of',
  'me',
  'my',
  'we',
  'can',
  'do',
  'be',
  'to',
  'on',
  'at',
  'if',
  'up',
  'he',
  'she',
  'his',
  'her',
  'for',
  'out',
  'know',
  'like',
  'got',
  'get',
  'yes',
  'hey',
  'oh',
  'love',
  'good',
]);
const ENGLISH_MIN_WORDS = 6;
const ENGLISH_MIN_STRONG = 3;
const ENGLISH_MIN_SHARE = 0.25;
const SEGMENT_BREAK = /[„“”"«»‚‘.!?…;:—–]+/gu;
const WORD = /\p{L}+(?:['’]\p{L}+)?/gu;

const normalizeWord = (word) => String(word).toLocaleLowerCase('en-US').replace(/['’]/gu, '');
const wordsOf = (value) =>
  (String(value).toLocaleLowerCase('en-US').match(WORD) ?? []).map((word) => word.replace(/['’]/gu, ''));
const isEnglishFunctionWord = (word) =>
  ENGLISH_STRONG.has(normalizeWord(word)) || ENGLISH_WEAK.has(normalizeWord(word));

/** Do these (lower-case, apostrophe-free) words contain enough English function words? */
function hasEnglishFunctionWords(words) {
  if (words.length < ENGLISH_MIN_WORDS) return false;
  if (new Set(words.filter((word) => ENGLISH_STRONG.has(word))).size < ENGLISH_MIN_STRONG) return false;
  return (
    words.filter((word) => ENGLISH_STRONG.has(word) || ENGLISH_WEAK.has(word)).length / words.length >=
    ENGLISH_MIN_SHARE
  );
}

/** Candidate test on a piece of text (stage 1): enough English function words. */
export function isEnglishText(value) {
  return hasEnglishFunctionWords(wordsOf(value));
}

/** Candidates: [{ start, end, whole }]; `whole` is true for a whole paragraph. Offsets are UTF-16 offsets into `text`. */
export function englishSpans(text) {
  const value = String(text ?? '');
  const spans = [];
  let start = 0;
  while (start <= value.length) {
    let end = value.indexOf('\n', start);
    if (end < 0) end = value.length;
    const line = value.slice(start, end);
    if (isEnglishText(line)) {
      spans.push({ start, end, whole: true });
    } else if (line.trim()) {
      let from = 0;
      for (const match of [...line.matchAll(SEGMENT_BREAK), { index: line.length, 0: '' }]) {
        if (isEnglishText(line.slice(from, match.index)))
          spans.push({ start: start + from, end: start + match.index, whole: false });
        from = match.index + match[0].length;
      }
    }
    if (end >= value.length) break;
    start = end + 1;
  }
  return spans;
}

/** The candidates with their tokens: { candidates: [{ whole, tokens }], has(startOffset), size }. The dictionaries decide in prepareEnglishCheck. */
export function englishSpanPlan(text, tokens) {
  const inside = new Set();
  const candidates = [];
  let index = 0;
  for (const span of englishSpans(text)) {
    while (index < tokens.length && tokens[index].startOffset < span.start) index++;
    const members = [];
    for (let i = index; i < tokens.length && tokens[i].endOffset <= span.end; i++)
      if (tokens[i].startOffset >= span.start) members.push(tokens[i]);
    if (!members.length) continue;
    for (const token of members) inside.add(token.startOffset);
    candidates.push({ whole: span.whole, tokens: members });
  }
  return { candidates, has: (offset) => inside.has(offset), size: inside.size, text: String(text ?? ''), tokens };
}

// ---- English word sequences (speller-genre package, construct GEN-ENG) ----
// Short English passages (a greeting, a slogan, two or three words of a song) never reach the function-word thresholds of stage 1. A reported word
// is read as English when it stands in a sequence of at least two adjacent words that the English dictionary knows, and it is missing in the German
// dictionary (it is reported). Adjacent = only spaces and at most one comma between two words; a quotation mark, a sentence end or a dash ends the sequence.
// Guard against German words and typos that happen to be English words (in, um, sit for sie, Hunt for Hund): the sequence must hold at least two words that
// German does not know and that are no typo of a German word (no valid German word one edit away, except English function words). One coincidence is a typo or a
// German word, two are English.
// An unknown word with an English word on each side, in a sequence with enough evidence, is an English typo: a probable error (E?), never a certain one.
const RUN_REACH = 8; // how many neighbours on each side are looked at
const RUN_MIN_NON_GERMAN = 2;
const RUN_GAP = /^,?[ \t ]+$/u;

/** The indices of the reported words that lie outside the English spans, with their neighbourhood (RUN_REACH on each side, adjacent words only). */
function runNeighbourhood(plan, isReported) {
  const list = Array.isArray(plan.tokens) ? plan.tokens : [];
  const text = typeof plan.text === 'string' ? plan.text : '';
  const centres = [];
  for (let index = 0; index < list.length; index++) {
    if (!plan.has(list[index].startOffset) && isReported(list[index].startOffset)) centres.push(index);
  }
  const adjacent = (left, right) => RUN_GAP.test(text.slice(list[left].endOffset, list[right].startOffset));
  const window = (index) => {
    const found = [index];
    for (let i = index - 1; i >= Math.max(0, index - RUN_REACH) && adjacent(i, i + 1); i--) found.unshift(i);
    for (let i = index + 1; i <= Math.min(list.length - 1, index + RUN_REACH) && adjacent(i - 1, i); i++) found.push(i);
    return found;
  };
  return { list, centres, window };
}

const REPLACEMENTS = [
  // American spelling of regular British differences. The result is only a candidate: the English dictionary decides.
  // -our -> -or after a consonant that has a letter before it (colour, honour, odour); not floour, nour
  [/(?<=.[^aeiou])our(s|ed|ing|ite|ites|ful|fully|less|able|ably|y|ist|ists)?$/u, (match) => `or${match[1] ?? ''}`],
  [/is(e|ed|es|ing|ation|ations|er|ers)$/u, (match) => `iz${match[1]}`],
  [/ys(e|ed|es|ing)$/u, (match) => `yz${match[1]}`],
  // -re -> -er only for known stems: a general rule would also forgive the common typo of -er written -re (strangre)
  [
    /^(cent|met|lit|theat|fib|calib|sab|spect|somb|lust|meag|louv|centi|milli|kilo|deci)re(s|d)?$/u,
    (match) => `${match[1]}er${match[2] === 'd' ? 'ed' : (match[2] ?? '')}`,
  ],
  [
    /^(cent|met|lit|theat|fib|calib|sab|spect|somb|lust|meag|louv|centi|milli|kilo|deci)ring$/u,
    (match) => `${match[1]}ering`,
  ],
  // doubled l only for known stems (travelled, cancelled, labelled, modelling ...): a general rule would forgive compilled, sailling
  [
    /^(travel|cancel|label|model|signal|fuel|level|marvel|counsel|channel|tunnel|quarrel|panel|rival|total|shovel|dial|enamel|duel|jewel|grovel|unravel|ravel|equal|libel|swivel|funnel|kennel)l(ed|ing|er|ers)$/u,
    (match) => `${match[1]}${match[2]}`,
  ],
  [/(def|off|pret|lic)ence(s)?$/u, (match) => `${match[1]}ense${match[2] ?? ''}`],
  [/^(cata|dia|ana|mono|pro|epi|travel)logue(s)?$/u, (match) => `${match[1]}log${match[2] ?? ''}`],
  [/(gram)me(s)?$/u, (match) => `${match[1]}${match[2] ?? ''}`],
  [/([a-z])mme(s)?$/u, (match) => `${match[1]}m${match[2] ?? ''}`],
  // ae/oe -> e only for known stems (anaemia, paediatric, foetus, manoeuvre ...), never as a general rule
  [
    /^.*(anaem|anaesth|paed|haem|oestr|foet|manoeuv|diarrhoe|archaeo|orthopaed|encyclopaed|mediaev|faec).*$/u,
    (match) => match[0].replace(/ae|oe/gu, 'e'),
  ],
  [/^(grey)/u, () => 'gray'],
  [/ageing$/u, () => 'aging'],
  [
    /^(learnt|burnt|dreamt|spelt|spilt|smelt|leapt|spoilt)$/u,
    (match) =>
      ({
        learnt: 'learned',
        burnt: 'burned',
        dreamt: 'dreamed',
        spelt: 'spelled',
        spilt: 'spilled',
        smelt: 'smelled',
        leapt: 'leaped',
        spoilt: 'spoiled',
      })[match[1]],
  ],
  [/^(judge|acknowledge|abridge)ment(s)?$/u, (match) => `${match[1].slice(0, -1)}ment${match[2] ?? ''}`],
  [
    /^manoeuvr(e|es|ed|ing)$/u,
    (match) => `maneuver${match[1] === 'e' ? '' : match[1] === 'es' ? 's' : match[1] === 'ed' ? 'ed' : 'ing'}`,
  ],
  [/(skil|ful|wil)ful(ly)?$/u, (match) => `${match[1]}lful${match[2] ?? ''}`],
  [/^(fulfil|enrol|instil)$/u, (match) => `${match[1]}l`],
  [/^(fulfil)(s|ment)$/u, (match) => `fulfill${match[2]}`],
  [/jewellery$/u, () => 'jewelry'],
  [/^cheque(s)?$/u, (match) => `check${match[1] ?? ''}`],
  [/^tyre(s)?$/u, (match) => `tire${match[1] ?? ''}`],
  [/^kerb(s)?$/u, (match) => `curb${match[1] ?? ''}`],
  [/^plough(s|ed|ing)?$/u, (match) => `plow${match[1] ?? ''}`],
  [/^practis(e|ed|es|ing)$/u, (match) => `practic${match[1]}`],
  [/^aluminium$/u, () => 'aluminum'],
  [/^pyjamas$/u, () => 'pajamas'],
  [/^sceptic(s|al)?$/u, (match) => `skeptic${match[1] ?? ''}`],
  [/^sulphur$/u, () => 'sulfur'],
  [/^draught(s)?$/u, (match) => `draft${match[1] ?? ''}`],
  [/^mould(s|ed|ing|y)?$/u, (match) => `mold${match[1] ?? ''}`],
  [/^(in|en)stalment(s)?$/u, (match) => `${match[1]}stallment${match[2] ?? ''}`],
  [/^cosy$/u, () => 'cozy'],
  [/^storey(s)?$/u, (match) => `story${match[1] ?? ''}`],
];

// -our -> -or after a vowel (behaviour, saviour) is a candidate that needs proof: a typo such as floour (for floor or flour) maps to a valid word as well.
// The mapped form must be valid and the -our form must be no typo neighbour (one edit) of any other valid word (floour is one edit from flour).
const SUFFIX_OUR = '(s|ed|ing|ite|ites|ful|fully|less|able|ably|y|ist|ists)?';
const GUARDED_REPLACEMENTS = [
  [new RegExp('(?<=[aeiou])our' + SUFFIX_OUR + '$', 'u'), (match) => `or${match[1] ?? ''}`],
];

/** Forms from the guarded rules (see above) for a word; each needs the neighbour proof of prepareEnglishCheck. */
export function englishGuardedVariants(word) {
  const lowerForm = String(word).normalize('NFC').replace(/’/gu, "'").toLocaleLowerCase('en-US');
  const forms = [];
  for (const [pattern, build] of GUARDED_REPLACEMENTS) {
    const match = pattern.exec(lowerForm);
    if (match)
      forms.push(lowerForm.slice(0, match.index) + build(match) + lowerForm.slice(match.index + match[0].length));
  }
  return forms;
}

/** All strings one edit (deletion, insertion, substitution, transposition) away from a lower-case word, letters a-z only. */
export function editNeighbours(word) {
  const result = new Set();
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  for (let i = 0; i <= word.length; i++) {
    if (i < word.length) {
      result.add(word.slice(0, i) + word.slice(i + 1));
      for (const letter of letters) result.add(word.slice(0, i) + letter + word.slice(i + 1));
      if (i < word.length - 1) result.add(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
    }
    for (const letter of letters) result.add(word.slice(0, i) + letter + word.slice(i));
  }
  result.delete(word);
  return result;
}

/**
 * Spellings to try against the English dictionary for one word of an English span. The bundled dictionary is the generic `en` one (American
 * spelling); British spelling is accepted by mapping its regular differences to the American form. The word counts as English when any of the returned
 * forms is valid; a mapping only applies to the stems and endings listed above. The typographic apostrophe becomes a plain one.
 */
export function englishSpellingVariants(word) {
  const base = String(word).normalize('NFC').replace(/’/gu, "'");
  const forms = new Set([base]);
  const lowerForm = base.toLocaleLowerCase('en-US');
  const capitalised = base !== lowerForm && base.charAt(0) === base.charAt(0).toLocaleUpperCase('en-US');
  const add = (form) => {
    forms.add(form);
    if (capitalised) forms.add(form.charAt(0).toLocaleUpperCase('en-US') + form.slice(1));
  };
  add(lowerForm);
  for (const [pattern, build] of REPLACEMENTS) {
    const match = pattern.exec(lowerForm);
    if (match) add(lowerForm.slice(0, match.index) + build(match) + lowerForm.slice(match.index + match[0].length));
  }
  return [...forms];
}

/**
 * Decide the spans with the dictionaries, check the reported words with the English dictionary and decide per token.
 * @param {object} options
 * @param {{ candidates: Array, has: Function, size: number }} options.plan  englishSpanPlan(...)
 * @param {(startOffset: number) => boolean} options.isReported  the German speller reports the token at this offset
 * @param {(word: string) => boolean} [options.isGermanValid]  the German dictionary knows the word; without it no span is decided
 * @param {Function} options.hunspell  injected spelling adapter; options.hunspellOptions its options for English
 * @param {Function} [options.suggest]  injected suggestion adapter; options.suggestOptions its options for English
 * @param {boolean} [options.suggestionsPending]  on-demand mode (Option A): no suggestions are asked for, the findings are marked replacementState 'pending'
 * @param {(word: string) => boolean} [options.hasGermanNeighbour]  a valid German word lies one edit away (span edge rule); without it edges are not released
 * @param {object} options.issueContext  { text, language, sceneId, revision, projectId, source } for the findings
 * @returns {Promise<{ failed: boolean, decide: (token) => ({ skip: true } | { issue: object } | null) }>}
 *   decide: `skip` = valid English; `issue` = English misspelling; null = decided nothing, the German path goes on.
 */
export async function prepareEnglishCheck({
  plan,
  isReported,
  isGermanValid = null,
  hunspell,
  hunspellOptions,
  suggest = null,
  suggestOptions = {},
  signal = null,
  hasGermanNeighbour = null,
  maxBatchSize,
  maxWordUnits,
  maxSuggestionWords = 100,
  nurUrteil = false,
  suggestionsPending = false,
  issueContext,
}) {
  const candidateTokens = plan.candidates.flatMap((candidate) => candidate.tokens);
  // The English dictionary looks at every word of the candidates (the classification needs it); the German speller's reports only decide later.
  const words = new Set();
  for (const token of candidateTokens) {
    for (const form of englishSpellingVariants(token.word)) words.add(form);
    for (const form of englishGuardedVariants(token.word)) {
      words.add(form);
      for (const neighbour of editNeighbours(token.word.toLocaleLowerCase('en-US'))) words.add(neighbour);
    }
  }
  const check = await checkSupplementaryWords([...words], {
    check: (batch) => hunspell(batch, hunspellOptions),
    signal,
    maxBatchSize,
    maxWordUnits,
  });
  // Sequences (see runNeighbourhood): the reported words outside the spans and their neighbours are looked up in a run of their own. The sequences are an
  // improvement, not a duty of the check: when this run fails (no English dictionary) the German findings simply stay, and the check is not marked incomplete.
  const neighbourhood = typeof isGermanValid === 'function' ? runNeighbourhood(plan, isReported) : null;
  const runWords = new Set();
  if (neighbourhood !== null) {
    for (const centre of neighbourhood.centres)
      for (const index of neighbourhood.window(centre))
        for (const form of englishSpellingVariants(neighbourhood.list[index].word)) runWords.add(form);
  }
  const runCheck =
    runWords.size > 0
      ? await checkSupplementaryWords([...runWords], {
          check: (batch) => hunspell(batch, hunspellOptions),
          signal,
          maxBatchSize,
          maxWordUnits,
        })
      : { valid: new Set(), failed: false };
  const englishValid = (word) =>
    englishSpellingVariants(word).some((form) => check.valid.has(form)) || guardedValid(word);
  // Guarded rule: the mapped form is valid and no other valid word lies one edit from the written form.
  const guardedValid = (word) => {
    const forms = englishGuardedVariants(word);
    if (!forms.some((form) => check.valid.has(form))) return false;
    const lowerWord = word.normalize('NFC').replace(/’/gu, "'").toLocaleLowerCase('en-US');
    return ![...editNeighbours(lowerWord)].some(
      (neighbour) => !forms.includes(neighbour) && check.valid.has(neighbour)
    );
  };
  const inside = new Set();
  const edges = new Set();
  if (!check.failed && typeof isGermanValid === 'function') {
    const classOf = (token) => {
      const english = englishValid(token.word);
      const german = isGermanValid(token.word) || isGermanValid(token.word.toLocaleLowerCase('de-DE'));
      if (english && !german) return 'E';
      if (german && !english && /^\p{Ll}/u.test(token.word)) return 'D';
      return 'N';
    };
    for (const candidate of plan.candidates) {
      const pieces = [[]];
      for (const token of candidate.tokens) {
        const cls = classOf(token);
        if (cls === 'D') pieces.push([]);
        else pieces[pieces.length - 1].push({ token, cls });
      }
      for (const piece of pieces) {
        if (!hasEnglishFunctionWords(piece.map((entry) => normalizeWord(entry.token.word)))) continue;
        if (piece.filter((entry) => entry.cls === 'E').length * 2 <= piece.length) continue;
        for (const entry of piece) inside.add(entry.token.startOffset);
        if (!(candidate.whole && pieces.length === 1)) {
          edges.add(piece[0].token.startOffset);
          edges.add(piece[piece.length - 1].token.startOffset);
        }
      }
    }
  }
  // Sequences: 'skip' = a word of an English sequence, 'typo' = an unknown word inside one (probable English typo).
  const runDecision = new Map();
  if (neighbourhood !== null && !runCheck.failed) {
    // German knows the word as written, in lower case or capitalised (a lower case noun such as tag is German, written wrongly).
    const germanKnows = (word) => {
      const small = word.toLocaleLowerCase('de-DE');
      return (
        isGermanValid(word) ||
        isGermanValid(small) ||
        isGermanValid(small.charAt(0).toLocaleUpperCase('de-DE') + small.slice(1))
      );
    };
    const known = new Map();
    const englishAt = (index) => {
      if (!known.has(index))
        known.set(
          index,
          englishSpellingVariants(neighbourhood.list[index].word).some(
            (form) => runCheck.valid.has(form) || check.valid.has(form)
          )
        );
      return known.get(index);
    };
    for (const centre of neighbourhood.centres) {
      const token = neighbourhood.list[centre];
      const indices = new Set(neighbourhood.window(centre));
      // The English words on one side, starting next to the centre (adjacent words only).
      const side = (start, step) => {
        const members = [];
        for (let index = start; indices.has(index) && englishAt(index); index += step) members.push(index);
        return members;
      };
      // Evidence of English: a word that English knows, German does not (as written, in lower case or capitalised), and that is no typo of a German word
      // (no valid German word one edit away) unless it is an English function word. One such word is a coincidence, two are English.
      const isEvidence = (index) => {
        const word = neighbourhood.list[index].word;
        if (germanKnows(word)) return false;
        return isEnglishFunctionWord(word) || (typeof hasGermanNeighbour === 'function' && !hasGermanNeighbour(word));
      };
      const evidence = (members) => members.filter(isEvidence).length;
      if (englishAt(centre)) {
        const members = [centre, ...side(centre - 1, -1), ...side(centre + 1, 1)];
        if (members.length >= 2 && evidence(members) >= RUN_MIN_NON_GERMAN) runDecision.set(token.startOffset, 'skip');
      } else if (indices.has(centre - 1) && indices.has(centre + 1) && englishAt(centre - 1) && englishAt(centre + 1)) {
        const members = [...side(centre - 1, -1), ...side(centre + 1, 1)];
        if (evidence(members) >= RUN_MIN_NON_GERMAN) runDecision.set(token.startOffset, 'typo');
      }
    }
  }
  const verdictOf = (word) => (check.failed ? null : englishValid(word) ? 'valid' : 'invalid');
  // An English function word at the edge (the last word of a quotation: do, to) is deliberate; any other edge word with a German neighbour is not released.
  const edgeBlocked = (token) =>
    edges.has(token.startOffset) &&
    !isEnglishFunctionWord(token.word) &&
    (typeof hasGermanNeighbour !== 'function' || hasGermanNeighbour(token.word));
  const suggestions = new Map();
  // On demand (Option A): the lists of the English findings are not calculated; the findings say so.
  const pendingState = suggestionsPending && !nurUrteil ? { replacementState: REPLACEMENT_STATE_PENDING } : {};
  if (typeof suggest === 'function' && !nurUrteil && !check.failed) {
    const typoTokens = (neighbourhood?.centres ?? [])
      .map((index) => neighbourhood.list[index])
      .filter((token) => runDecision.get(token.startOffset) === 'typo');
    const invalid = [
      ...new Set(
        [
          ...candidateTokens.filter(
            (token) =>
              inside.has(token.startOffset) &&
              isReported(token.startOffset) &&
              verdictOf(token.word) === 'invalid' &&
              !edgeBlocked(token)
          ),
          ...typoTokens,
        ].map((token) => token.word.replace(/’/gu, "'"))
      ),
    ].slice(0, maxSuggestionWords);
    for (const word of invalid) {
      try {
        const value = await suggest(word, suggestOptions);
        const list = Array.isArray(value) ? value : Array.isArray(value?.suggestions) ? value.suggestions : [];
        suggestions.set(word, list.slice(0, 5));
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
      }
    }
  }
  return {
    failed: check.failed,
    /** The English dictionary knows the word (a real foreign word, no invented name). Only for the words looked up in the sequence run; false when that run failed. */
    isEnglishWord(token) {
      return (
        neighbourhood !== null &&
        !runCheck.failed &&
        englishSpellingVariants(token.word).some((form) => runCheck.valid.has(form) || check.valid.has(form))
      );
    },
    decide(token) {
      const run = runDecision.get(token.startOffset);
      if (run === 'skip') return { skip: true };
      if (run === 'typo') {
        // A probable error (E?): the word stands between English words, but a typo of a word cannot be told from a new form here.
        if (nurUrteil)
          return {
            issue: {
              ruleId: 'DB-LEX-SPELL-0001',
              severity: 'error',
              certainty: 'likely',
              startOffset: token.startOffset,
              endOffset: token.endOffset,
            },
          };
        return {
          issue: {
            ...createUnifiedIssue(
              {
                ruleId: 'DB-LEX-SPELL-0001',
                provider: 'hunspell',
                category: 'SPELLING',
                severity: 'error',
                message: `„${token.word}“ steht in einer englischen Wortfolge und ist dort kein bekanntes englisches Wort.`,
                shortMessage: 'Wahrscheinlicher Rechtschreibfehler (Englisch)',
                startOffset: token.startOffset,
                endOffset: token.endOffset,
                replacements: suggestions.get(token.word.replace(/’/gu, "'")) ?? [],
                language: issueContext.language,
                confidence: 0.6,
                source: issueContext.source,
                autoFixSafety: AUTO_FIX_SAFETY.REVIEW_REQUIRED,
                documentationId: 'DB-LEX-SPELL-0001',
              },
              issueContext
            ),
            findingKind: 'error',
            certainty: 'likely',
            ...pendingState,
          },
        };
      }
      if (!inside.has(token.startOffset)) return null;
      const verdict = verdictOf(token.word);
      if (verdict === null || edgeBlocked(token)) return null;
      if (verdict === 'valid') return { skip: true };
      if (nurUrteil)
        return {
          issue: {
            ruleId: 'DB-LEX-SPELL-0001',
            severity: 'error',
            startOffset: token.startOffset,
            endOffset: token.endOffset,
          },
        };
      return {
        issue: {
          ...createUnifiedIssue(
            {
              ruleId: 'DB-LEX-SPELL-0001',
              provider: 'hunspell',
              category: 'SPELLING',
              severity: 'error',
              message: `„${token.word}“ ist in diesem englischen Abschnitt kein bekanntes englisches Wort.`,
              shortMessage: 'Möglicher Rechtschreibfehler (Englisch)',
              startOffset: token.startOffset,
              endOffset: token.endOffset,
              replacements: suggestions.get(token.word.replace(/’/gu, "'")) ?? [],
              language: issueContext.language,
              confidence: 0.8,
              source: issueContext.source,
              autoFixSafety: AUTO_FIX_SAFETY.REVIEW_REQUIRED,
              documentationId: 'DB-LEX-SPELL-0001',
            },
            issueContext
          ),
          ...pendingState,
        },
      };
    },
  };
}
