// W8 Part A, M3-7 (rule DB-ANALYSIS-0004, version 10): a change of the narrator person in narration. One hint per run of one
// to three sentences in the first person singular (ich, mich, mir, mein-) inside a section that is narrated in the third
// person. The unit of the base person is the section of a scene (a scene text, or a part of it between lines of separator
// marks); a comparison with the other scenes of a chapter is not possible with the detector input and is a stated limit.
//
// The base person is the third person when the section has enough readable sentences, enough of them name a person in the
// third person (er, sie, ihn, ihm, seine-), the first person singular and plural are rare, and the third person outweighs
// the first. Only the direction "first person in a third person section" is read: a third person sentence in a first person
// section cannot be told from a narrator who describes others without knowing who the narrator is (a stated limit).
// Precision before recall: whatever reads as speech, thought, letter, chat, address of the reader, a general statement or a
// group narration is left out; a sentence that cannot be read cleanly breaks the run. The exceptions are general constructs
// (punctuation, position, grammatical markers and governed nominal phrases), never word lists from a text.
// Pure module: no DOM, no filesystem, no Electron. Without readings: `requires` holds speech and sentence only.
import { stableHash } from '../hash.mjs';
import { labelSentences } from './person-sentences.mjs';

export const PERSON_RULE_ID = 'DB-ANALYSIS-0004';
export const PERSON_RULE_VERSION = 10;
export const PERSON_RATIONALE_KEY = 'person-switch.first-in-third';

/** Counts that decide a section and a run. Starting values (see the report of M3-7 for the calibration). */
export const DEFAULT_LIMITS = Object.freeze({
  /** Longest run of first person sentences that still reads as a change (a longer one is a passage of its own). */
  maxRunSentences: 3,
  /** Fewest readable sentences of a section. */
  minSentences: 6,
  /** Fewest sentences with a third person pronoun. */
  minThird: 1,
  /** The third person sentences must be at least this many times the first person sentences. */
  thirdPerFirst: 1,
  /** First person (singular and plural) sentences are at most 1 in this many readable sentences. */
  firstShareDivisor: 4,
  /** Readable sentences before and after a run in which a third person sentence must stand. */
  contextReach: 3,
  /** Distance in readable sentences within which a sentence in the first person plural cancels a run. */
  weReach: 2,
  /** Sections of at least this many paragraphs have their first and last paragraph as the edge; shorter ones the first and last sentence. */
  frameMinParagraphs: 3,
  /** Distance in sentences of the same paragraph within which a thought marker in the third person cancels a run. */
  thoughtReach: 2,
});

/** Limits that may be 0, which switches their condition off (minThird, thirdPerFirst, firstShareDivisor). */
const SWITCHABLE = new Set(['minThird', 'thirdPerFirst', 'firstShareDivisor']);
const MAX_EVIDENCE_SPANS = 8;
const MAX_EVIDENCE_FORMS = 6;
/**
 * Reasons of a run that stem from the content of its sentences (thought, speech, question, address ...). A run with such a
 * reason is not narration of a first person narrator; every other run counts as narrator text for the test of the recurring
 * narrator.
 */
const CONTENT_REASONS = new Set([
  'question-or-exclamation',
  'present-marker',
  'tag',
  'quote-intro',
  'marked-quote',
  'line-break',
  'unterminated',
  'thought',
  'reader-or-general',
  'we-narration',
]);
const READABLE = new Set(['first', 'we', 'third', 'other']);

const invalid = (field) => new Error(`E_ANALYSIS_INVALID:${field}`);

/** Boundary check of the detector input. It names the first missing or mistyped field and never any text. */
function assertContext(ctx) {
  if (!ctx || typeof ctx !== 'object') throw invalid('context');
  for (const field of ['sceneId', 'text', 'revision']) {
    if (typeof ctx[field] !== 'string') throw invalid(field);
  }
  if (typeof ctx.anchorAt !== 'function') throw invalid('anchorAt');
  const { index } = ctx;
  if (!index || typeof index !== 'object') throw invalid('index');
  if (typeof index.status !== 'string') throw invalid('index.status');
  if (!Number.isSafeInteger(index.count) || index.count < 0) throw invalid('index.count');
  for (const field of ['start', 'end', 'flags']) {
    if (!ArrayBuffer.isView(index[field]) || index[field].length < index.count) throw invalid(`index.${field}`);
  }
  for (const field of ['sentenceStarts', 'paragraphStarts']) assertStarts(index, field);
  if (ctx.config !== undefined && (ctx.config === null || typeof ctx.config !== 'object')) throw invalid('config');
  if (ctx.chatSpans !== undefined) assertSpans(ctx.chatSpans, ctx.text.length);
}

/** Word index lists: ascending, the first is word 0 when the index has words. */
function assertStarts(index, field) {
  const starts = index[field];
  if (!ArrayBuffer.isView(starts) && !Array.isArray(starts)) throw invalid(`index.${field}`);
  if (index.count === 0) return;
  if (starts[0] !== 0) throw invalid(`index.${field}`);
  for (let s = 1; s < starts.length; s++) {
    if (!Number.isSafeInteger(starts[s]) || starts[s] < starts[s - 1] || starts[s] > index.count) {
      throw invalid(`index.${field}`);
    }
  }
}

function assertSpans(spans, textLength) {
  if (!Array.isArray(spans)) throw invalid('chatSpans');
  for (const span of spans) {
    const valid =
      span !== null &&
      typeof span === 'object' &&
      Number.isSafeInteger(span.start) &&
      Number.isSafeInteger(span.end) &&
      span.start >= 0 &&
      span.end >= span.start &&
      span.end <= textLength;
    if (!valid) throw invalid('chatSpans');
  }
}

const surfaceOf = (text, index, i) => text.slice(index.start[i], index.end[i]);

/** Counts of a section: readable sentences by label, and the tense of the closed-class verb forms of the others. */
function sectionCounts(sentences) {
  const counts = { readable: 0, first: 0, we: 0, third: 0, present: 0, preterite: 0 };
  for (const sentence of sentences) {
    if (!READABLE.has(sentence.label)) continue;
    counts.readable += 1;
    if (sentence.label === 'first' || sentence.label === 'we' || sentence.label === 'third')
      counts[sentence.label] += 1;
    if (sentence.label === 'first') continue;
    if (sentence.reading.presentAuxiliary) counts.present += 1;
    if (sentence.reading.preteriteAuxiliary) counts.preterite += 1;
  }
  return counts;
}

/** Whether the section is narrated in the third person, by the counts and the limits. */
function hasThirdPersonBase(counts, limits) {
  return (
    counts.readable >= limits.minSentences &&
    counts.third >= limits.minThird &&
    counts.third >= limits.thirdPerFirst * counts.first &&
    (counts.first + counts.we) * limits.firstShareDivisor <= counts.readable
  );
}

/** A section narrated in the present tense: clear majority of present forms of auxiliary and modal verbs. */
const isPresentSection = (counts) => counts.present >= 2 && counts.present >= 2 * counts.preterite;

/**
 * The reason a run of first person sentences gives no hint, or 'hint'. `stretch` holds the readable sentences between two
 * blocked ones, `from` and `to` the positions of the run in it, `sentences` all sentences of the scene (all labels).
 */
function decideRun({ stretch, from, to, sentences, counts, presentSection, frame, limits }) {
  const run = stretch.slice(from, to + 1);
  if (run.length > limits.maxRunSentences) return 'run-too-long';
  if (!hasThirdPersonBase(counts, limits)) return 'no-base-person';
  for (const sentence of run) {
    const { reading } = sentence;
    if (reading.presentMarker || (reading.presentAuxiliary && !presentSection)) return 'present-marker';
    if (reading.tag) return 'tag';
    if (reading.quoteIntro) return 'quote-intro';
    if (reading.lineBreak) return 'line-break';
    if (reading.unterminated) return 'unterminated';
  }
  const around = stretch.slice(Math.max(0, from - 1), to + 2);
  if (around.some((sentence) => sentence.reading.loud)) return 'question-or-exclamation';
  if (around.some((sentence) => sentence.reading.markedQuote)) return 'marked-quote';
  if (around.some((sentence) => sentence.reading.reader)) return 'reader-or-general';
  const weNear = stretch.slice(Math.max(0, from - limits.weReach), to + 1 + limits.weReach);
  if (weNear.some((sentence) => sentence.label === 'we')) return 'we-narration';
  for (const sentence of run) {
    for (let step = 1; step <= limits.thoughtReach; step++) {
      for (const neighbour of [sentences[sentence.number - step], sentences[sentence.number + step]]) {
        if (neighbour && neighbour.paragraph === sentence.paragraph && neighbour.reading?.thoughtMarker)
          return 'thought';
      }
    }
  }
  // A sentence in the first person that refers to a figure in the third person is the report of an observer or a witness.
  if (run.some((sentence) => sentence.reading.observer)) return 'observer';
  // The edge of the scene may be a frame of a narrator ("Rahmenerzählung"): the first and last paragraph of a scene of at least
  // three paragraphs, otherwise the first and last sentence (limits.frameMinParagraphs).
  if (run.some((sentence) => frame(sentence))) return 'frame';
  const before = stretch.slice(Math.max(0, from - limits.contextReach), from);
  const after = stretch.slice(to + 1, to + 1 + limits.contextReach);
  if (![...before, ...after].some((sentence) => sentence.label === 'third')) return 'no-context';
  return 'hint';
}

/**
 * Runs of first person sentences of one stretch (readable sentences between two blocked ones), as [from, to] positions.
 * A run ends at any readable sentence that is not a first person sentence.
 */
function runsOf(stretch) {
  const runs = [];
  let from = -1;
  for (let k = 0; k <= stretch.length; k++) {
    const isFirst = k < stretch.length && stretch[k].label === 'first';
    if (isFirst && from < 0) from = k;
    else if (!isFirst && from >= 0) {
      runs.push([from, k - 1]);
      from = -1;
    }
  }
  return runs;
}

/**
 * The frame test of a section: the edge of the scene. In a section of at least `minParagraphs` paragraphs the edge is the first
 * and the last paragraph. In a shorter section (one or two paragraphs) a paragraph is no edge (every paragraph of two is the first
 * or the last), so the edge is the first and the last sentence of the section. A run that touches the edge may be the frame of a
 * narrator ("Rahmenerzählung") and gives no hint.
 */
function frameTest(section, minParagraphs) {
  const paragraphs = new Set(section.map((sentence) => sentence.paragraph));
  if (paragraphs.size < minParagraphs) {
    const firstSentence = section[0].number;
    const lastSentence = section[section.length - 1].number;
    return (sentence) => sentence.number === firstSentence || sentence.number === lastSentence;
  }
  const firstParagraph = Math.min(...paragraphs);
  const lastParagraph = Math.max(...paragraphs);
  return (sentence) => sentence.paragraph === firstParagraph || sentence.paragraph === lastParagraph;
}

/** Splits the sentences of a section into stretches of readable sentences; `speech` sentences are left out (transparent). */
function stretchesOf(section) {
  const stretches = [];
  let current = [];
  for (const sentence of section) {
    if (sentence.label === 'blocked') {
      if (current.length > 0) stretches.push(current);
      current = [];
    } else if (sentence.label !== 'speech') current.push(sentence);
  }
  if (current.length > 0) stretches.push(current);
  return stretches;
}

/**
 * M3-7 detector (FindingDetector, architecture 3.7). Stateless: one call reads one scene. Off unless
 * config.ruleSwitches[DB-ANALYSIS-0004] is true (the rule stays off by default).
 * @implements {import('../contracts.mjs').FindingDetector}
 */
export class PersonSwitchDetector {
  #limits;
  id = 'person-switch';
  ruleId = PERSON_RULE_ID;
  ruleVersion = PERSON_RULE_VERSION;
  requires = Object.freeze(['speech', 'sentence']);

  /**
   * @param {Partial<typeof DEFAULT_LIMITS>} [limits] counts that replace the defaults (calibration, tests); whole numbers from 1 to 1000 (0 is allowed for minThird, thirdPerFirst and firstShareDivisor and switches the condition off)
   */
  constructor(limits = {}) {
    const merged = { ...DEFAULT_LIMITS, ...limits };
    for (const [name, value] of Object.entries(merged)) {
      const lowest = SWITCHABLE.has(name) ? 0 : 1;
      if (!(name in DEFAULT_LIMITS) || !Number.isSafeInteger(value) || value < lowest || value > 1000) {
        throw invalid(`limits.${name}`);
      }
    }
    this.#limits = Object.freeze(merged);
  }

  /**
   * The label of every sentence and the decision on every run of first person sentences.
   * @param {import('../contracts.mjs').DetectorContext} ctx
   * @returns {{sentences:object[], runs:{sentences:number[], reason:string, counts:object}[]}}
   */
  analyse(ctx) {
    assertContext(ctx);
    const sentences = labelSentences(ctx);
    const bySection = new Map();
    for (const sentence of sentences) {
      sentence.hint = false;
      if (!bySection.has(sentence.section)) bySection.set(sentence.section, []);
      bySection.get(sentence.section).push(sentence);
    }
    const runs = [];
    for (const section of bySection.values()) {
      const counts = sectionCounts(section);
      const presentSection = isPresentSection(counts);
      const frame = frameTest(section, this.#limits.frameMinParagraphs);
      const sectionRuns = [];
      for (const stretch of stretchesOf(section)) {
        for (const [from, to] of runsOf(stretch)) {
          const reason = decideRun({
            stretch,
            from,
            to,
            sentences,
            counts,
            presentSection,
            frame,
            limits: this.#limits,
          });
          const members = stretch.slice(from, to + 1);
          sectionRuns.push({ sentences: members.map((sentence) => sentence.number), reason, counts, members });
        }
      }
      // A first person narrator who comes back in two or more separate runs is there: no hint for the whole section.
      if (sectionRuns.filter((run) => !CONTENT_REASONS.has(run.reason)).length >= 2) {
        for (const run of sectionRuns) if (run.reason === 'hint') run.reason = 'recurring-narrator';
      }
      for (const { members, ...run } of sectionRuns) {
        runs.push(run);
        if (run.reason === 'hint') for (const sentence of members) sentence.hint = true;
      }
    }
    return { sentences, runs };
  }

  /**
   * @param {import('../contracts.mjs').DetectorContext} ctx
   * @returns {object[]} AnalysisFinding-shaped hints in text order; [] when the rule is off, the index is not current,
   *   or no run reads clearly.
   */
  detect(ctx) {
    assertContext(ctx);
    if (ctx.config?.ruleSwitches?.[PERSON_RULE_ID] !== true) return [];
    if (ctx.index.status !== 'current') return [];
    const analysis = this.analyse(ctx);
    return analysis.runs
      .filter((run) => run.reason === 'hint')
      .map((run) => this.#buildFinding(ctx, run, analysis.sentences));
  }

  /** One hint per run: the anchor is the first first-person word, the evidence the first person forms of the run. */
  #buildFinding(ctx, run, sentences) {
    const { text, index, sceneId } = ctx;
    const members = run.sentences.map((number) => sentences[number]);
    const words = members.flatMap((sentence) => sentence.reading.first);
    const shown = words.slice(0, MAX_EVIDENCE_SPANS);
    const anchor = ctx.anchorAt(shown[0]);
    const { quote, prefix, suffix, ordinal } = anchor;
    const forms = [...new Set(words.map((i) => surfaceOf(text, index, i)))].slice(0, MAX_EVIDENCE_FORMS);
    return {
      findingId: stableHash([PERSON_RULE_ID, PERSON_RULE_VERSION, sceneId, quote, prefix, suffix, ordinal]),
      engineId: 'analysis',
      ruleId: PERSON_RULE_ID,
      ruleVersion: PERSON_RULE_VERSION,
      kind: 'editorial_hint',
      revision: ctx.revision,
      primarySpan: { ...anchor, start: index.start[shown[0]], end: index.end[shown[0]] },
      relatedSpans: shown.slice(1).map((i) => ctx.anchorAt(i)),
      evidenceSpans: shown.map((i) => ({ quote: surfaceOf(text, index, i), start: index.start[i], end: index.end[i] })),
      evidence: {
        counts: {
          sentences: members.length,
          firstPersonForms: words.length,
          thirdPersonSentences: run.counts.third,
          readableSentences: run.counts.readable,
        },
        forms,
      },
      rationaleKey: PERSON_RATIONALE_KEY,
      params: {
        sentenceCount: members.length,
        count: words.length,
        sceneCount: run.counts.third,
        sceneTotal: run.counts.readable,
        forms: forms.join(', '),
      },
      source: 'rules',
      confidenceKind: 'heuristic',
      status: 'computed',
      candidates: [],
    };
  }
}
