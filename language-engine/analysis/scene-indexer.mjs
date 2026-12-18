// Builds the TokenIndex of one scene. Segmentation (paragraphs, sentences, speech) comes from the injected provider
// (port), words from the one word pattern. The word loop works in slices (`SceneIndexBuild.step`), so a scene of
// 100,000 words does not block the worker; the result does not depend on the slice size.

import { ANALYSIS_INDEX_VERSION } from './contracts.mjs';
import { createWordRegExp } from './word-pattern.mjs';
import { runSliced, DEFAULT_SLICE_WORDS, macrotaskYield } from './slicing.mjs';
import { FLAG, countCharacters, indexBytes, verifyIndexIntegrity } from './token-index.mjs';

const CHUNK_WORDS = 32_768;
const PLAIN_GAP = new Set([32, 9, 160, 0x202f, 0x2009, 0x200a, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008]);

/** Folded form: NFC, lower case, typographic apostrophe unified. */
export function foldForm(surface) {
  let folded = surface.normalize('NFC').toLowerCase();
  if (folded.includes('’')) folded = folded.replaceAll('’', "'");
  return folded;
}

function startsUpperCase(surface) {
  const code = surface.charCodeAt(0);
  if (code < 128) return code >= 65 && code <= 90;
  const first = String.fromCodePoint(surface.codePointAt(0));
  return first !== first.toLowerCase();
}

/** True if only plain spaces lie between the two offsets (no punctuation, no line break). */
function plainGap(text, from, to) {
  for (let i = from; i < to; i++) if (!PLAIN_GAP.has(text.charCodeAt(i))) return false;
  return true;
}

class Columns {
  #chunks = [];
  #fill = 0;
  #current = null;
  count = 0;

  push(start, end, formId, flags, sentence, lemmaId) {
    if (!this.#current || this.#fill === CHUNK_WORDS) {
      this.#current = {
        start: new Int32Array(CHUNK_WORDS),
        end: new Int32Array(CHUNK_WORDS),
        formId: new Uint32Array(CHUNK_WORDS),
        flags: new Uint16Array(CHUNK_WORDS),
        sentence: new Uint32Array(CHUNK_WORDS),
        lemmaId: new Uint32Array(CHUNK_WORDS),
      };
      this.#chunks.push(this.#current);
      this.#fill = 0;
    }
    const c = this.#current;
    const at = this.#fill++;
    c.start[at] = start;
    c.end[at] = end;
    c.formId[at] = formId;
    c.flags[at] = flags;
    c.sentence[at] = sentence;
    c.lemmaId[at] = lemmaId;
    this.count++;
  }

  finish() {
    const n = this.count;
    const out = {
      start: new Int32Array(n),
      end: new Int32Array(n),
      formId: new Uint32Array(n),
      flags: new Uint16Array(n),
      sentence: new Uint32Array(n),
      lemmaId: new Uint32Array(n),
    };
    let offset = 0;
    for (let k = 0; k < this.#chunks.length; k++) {
      const chunk = this.#chunks[k];
      const take = k === this.#chunks.length - 1 ? this.#fill : CHUNK_WORDS;
      for (const key of Object.keys(out)) out[key].set(chunk[key].subarray(0, take), offset);
      offset += take;
    }
    this.#chunks = [];
    this.#current = null;
    return out;
  }
}

/** One resumable index build. Create it through `SceneIndexer.begin`. */
export class SceneIndexBuild {
  #sceneId;
  #contentHash;
  #text;
  #seg;
  #interner;
  #lemma;
  #providers;
  #indexVersion;
  #verify;
  #re = createWordRegExp();
  #columns = new Columns();
  #pos = 0;
  #previousEnd = 0;
  #paragraph = 0;
  #sentenceBreak = 0;
  #region = 0;
  #regionWords = 0;
  #sentence = -1;
  #sentenceStarts = [];
  #paragraphStarts = [];
  #unclassified = 0;
  #done = false;

  constructor({ sceneId, contentHash, text, segmentation, interner, lemma, providers, indexVersion, verify }) {
    this.#sceneId = sceneId;
    this.#contentHash = contentHash;
    this.#text = text;
    this.#seg = segmentation;
    this.#interner = interner;
    this.#lemma = lemma;
    this.#providers = providers;
    this.#indexVersion = indexVersion;
    this.#verify = verify;
  }

  get wordsDone() {
    return this.#columns.count;
  }

  /** Processes up to `maxWords` words. */
  step(maxWords = DEFAULT_SLICE_WORDS) {
    const text = this.#text;
    const re = this.#re;
    let n = 0;
    while (n < maxWords) {
      re.lastIndex = this.#pos;
      const match = re.exec(text);
      if (!match) {
        this.#done = true;
        break;
      }
      this.#pos = match.index + match[0].length;
      this.#addWord(match.index, this.#pos, match[0]);
      n++;
    }
    return this.#done ? { done: true, units: n, value: this.#finish() } : { done: false, units: n };
  }

  #addWord(start, end, surface) {
    const seg = this.#seg;
    const first = this.#columns.count === 0;
    let newParagraph = first;
    while (this.#paragraph < seg.paragraphStarts.length && seg.paragraphStarts[this.#paragraph] <= start) {
      if (seg.paragraphStarts[this.#paragraph] > 0 || first) newParagraph = true;
      this.#paragraph++;
    }
    let crossed = false;
    while (this.#sentenceBreak < seg.sentenceBreaks.length && seg.sentenceBreaks[this.#sentenceBreak] <= start) {
      crossed = true;
      this.#sentenceBreak++;
    }
    const index = this.#columns.count;
    if (first || crossed || newParagraph) {
      this.#sentence++;
      this.#sentenceStarts.push(index);
    }
    if (newParagraph) this.#paragraphStarts.push(index);

    while (this.#region < seg.speech.length && seg.speech[this.#region].end <= start) {
      this.#region++;
      this.#regionWords = 0;
    }
    let flags = FLAG.SPEECH_NARRATION;
    let startsRegion = false;
    const region = this.#region < seg.speech.length ? seg.speech[this.#region] : null;
    if (region && region.start <= start) {
      if (region.state === 'speech') {
        flags = (flags & ~FLAG.SPEECH_MASK) | FLAG.SPEECH_SPEECH;
        startsRegion = this.#regionWords === 0;
      } else {
        flags = (flags & ~FLAG.SPEECH_MASK) | FLAG.SPEECH_UNKNOWN;
        this.#unclassified++;
      }
      this.#regionWords++;
    }
    if (first || crossed || newParagraph || startsRegion) flags |= FLAG.SENTENCE_INITIAL;
    if (first || newParagraph || !plainGap(this.#text, this.#previousEnd, start)) flags |= FLAG.BREAK_BEFORE;
    if (startsUpperCase(surface)) flags |= FLAG.CAPITALIZED;

    const folded = foldForm(surface);
    let lemmaId = 0;
    if (this.#lemma.available) {
      const reading = this.#lemma.resolve(folded, { surface, sentenceInitial: (flags & FLAG.SENTENCE_INITIAL) !== 0 });
      if (reading) {
        lemmaId = reading.lemmaId;
        flags |=
          (reading.certainty === 'sure'
            ? FLAG.LEMMA_SURE
            : reading.certainty === 'ambiguous'
              ? FLAG.LEMMA_AMBIGUOUS
              : 0) << FLAG.LEMMA_SHIFT;
        flags |= ((reading.pos ?? 0) & FLAG.POS_MASK) << FLAG.POS_SHIFT;
      }
    }
    this.#columns.push(start, end, this.#interner.intern(folded), flags, this.#sentence, lemmaId);
    this.#previousEnd = end;
  }

  #finish() {
    const columns = this.#columns.finish();
    const count = columns.start.length;
    const characters = countCharacters(this.#text);
    /** @type {import('./token-index.mjs').TokenIndex} */
    const index = {
      sceneId: this.#sceneId,
      contentHash: this.#contentHash,
      indexVersion: this.#indexVersion,
      count,
      ...columns,
      sentenceStarts: Uint32Array.from(this.#sentenceStarts),
      paragraphStarts: Uint32Array.from(this.#paragraphStarts),
      wordCount: count,
      characters: characters.all,
      charactersNoSpaces: characters.noSpaces,
      unclassifiedSpeech: this.#unclassified,
      providers: this.#providers,
      status: 'current',
    };
    if (this.#verify && !verifyIndexIntegrity(index)) index.status = 'corrupt';
    return index;
  }
}

export class SceneIndexer {
  #segmentation;
  #lemma;
  #interner;
  #indexVersion;
  #verify;

  /**
   * @param {{segmentation:import('./segmentation-provider.mjs').SegmentationProvider, lemma:import('./lemma-provider.mjs').LemmaProvider,
   *          interner:import('./string-interner.mjs').StringInterner, indexVersion?:number, verify?:boolean}} deps
   */
  constructor({ segmentation, lemma, interner, indexVersion = ANALYSIS_INDEX_VERSION, verify = true }) {
    this.#segmentation = segmentation;
    this.#lemma = lemma;
    this.#interner = interner;
    this.#indexVersion = indexVersion;
    this.#verify = verify;
  }

  #providers() {
    return {
      sentenceRule: this.#segmentation.sentenceRule,
      speechRule: this.#segmentation.speechRule,
      lemma: this.#lemma.id,
    };
  }

  #build(sceneId, text, contentHash, segmentation) {
    return new SceneIndexBuild({
      sceneId,
      contentHash,
      text,
      segmentation,
      interner: this.#interner,
      lemma: this.#lemma,
      providers: this.#providers(),
      indexVersion: this.#indexVersion,
      verify: this.#verify,
    });
  }

  /** Synchronous build for providers that answer synchronously (the JavaScript provider). */
  buildSync(sceneId, text, contentHash) {
    const segmentation = this.#segmentation.segmentScene(text);
    if (typeof segmentation?.then === 'function')
      throw new TypeError('buildSync needs a synchronous segmentation provider');
    return this.#build(sceneId, text, contentHash, segmentation).step(Number.MAX_SAFE_INTEGER).value;
  }

  /**
   * Builds in slices; between slices the event loop runs and `isCancelled` is checked.
   * @returns {Promise<import('./token-index.mjs').TokenIndex>}
   */
  async build(
    sceneId,
    text,
    contentHash,
    { sliceWords = DEFAULT_SLICE_WORDS, isCancelled, yieldFn = macrotaskYield, onSlice } = {}
  ) {
    const segmentation = await this.#segmentation.segmentScene(text);
    const build = this.#build(sceneId, text, contentHash, segmentation);
    return runSliced((budget) => build.step(budget), { budget: sliceWords, isCancelled, yieldFn, onSlice });
  }

  /** Estimated bytes of an index plus its text, as held in the cache. */
  static bytesOf(index, text) {
    return indexBytes(index) + text.length * 2;
  }
}
