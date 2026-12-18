// Paired single quotation marks in manuscript text. Offsets exclude the delimiters and use UTF-16.
const pairs = new Map([
  ["'", "'"],
  ['‚', '‘’'],
  ['‘', '’'],
  ['‹', '›'],
  ['›', '‹'],
  ['’', '’'],
]);
const isWordPart = /[\p{L}\p{M}\p{N}]/u;
const openingContext = /[\s\p{Ps}\p{Pi}:„“«»–—]/u;
const guillemetSpace = /[\t\p{Zs}]/u;
const sentenceBoundary = /[.!?…:–—]/u;
const sentenceCloser = /[”’»›)\]}"']/u;
const sentenceOpener = /[\p{Ps}\p{Pi}„“«‹›"']/u;
const horizontalSpace = /[\t\r\p{Zs}]/u;
// A new clause introducing a title begins with a capitalized word and contains
// at least one further word before the title. A cue for a work is checked below.
const clauseStart = /[^\p{L}\p{M}]*\p{Lu}[\p{L}\p{M}'’-]*[^\p{L}\p{M}]+\p{L}/uy;
const titleContinuation = /(?:[.!?…]|[\t\p{Zs}]+\p{Ll})/uy;
const readingVerbs = new Set(['lese', 'liest', 'lesen', 'lest', 'las', 'lasen', 'last']);
const readingParticle = /[\t\p{Zs}]+vor(?=[\s.,;:!?…]|$)/uy;
// Require evidence for a named or cited work. An ordinary predicate ("hat
// ’ne Idee") is equally plausible inside a genuine quotation.
const workNouns = new Set(['titel', 'buch', 'roman', 'gedicht', 'lied', 'stück', 'werk', 'film', 'artikel', 'zitat']);
const citingVerb = /^zitier(?:e|st|t|en|te|test|tet|ten)$/u;
const namingVerbs = new Set([
  'heiße', 'heißt', 'heißen', 'hieß', 'hießest', 'hießt', 'hießen',
  'heisse', 'heisst', 'heissen', 'hiess', 'hiessest', 'hiesst', 'hiessen',
  'empfehle', 'empfiehlst', 'empfiehlt', 'empfehlen', 'empfehlt', 'empfahl', 'empfahlst', 'empfahlen', 'empfahlt',
]);

const linePadding = horizontalSpace;
const lowSurrogate = /[\uDC00-\uDFFF]/u;
const highSurrogate = /[\uD800-\uDBFF]/u;

// Inspect the nearest character on either side without consuming a newline or changing source offsets.
function adjacent(text, index, direction, padding) {
  let at = index + direction;
  while (at >= 0 && at < text.length && padding.test(text[at])) at += direction;
  return text.charAt(at);
}

function isSentenceInitial(text, index) {
  for (let at = index - 1; at >= 0; at--) {
    const character = text[at];
    if (character === '\n') return true;
    if (horizontalSpace.test(character) || sentenceCloser.test(character)) continue;
    if (sentenceBoundary.test(character)) return true;
    if (sentenceOpener.test(character)) continue;
    return false;
  }
  return true;
}

export function singleQuoteSpans(text, { multilineOnly = false } = {}) {
  const spans = new Map();
  const stack = [];
  const apostrophe = (mark) => mark === "'" || mark === '’';
  const elisionShaped = (frame) => {
    if (!apostrophe(text[frame.start])) return false;
    const initial = text.codePointAt(frame.start + 1);
    return (initial !== undefined && /\p{Ll}/u.test(String.fromCodePoint(initial))) || frame.capitalizedElision;
  };
  // Identical apostrophes can leave a nested opener and its parent competing
  // for a single closing mark. A German contraction followed by another word
  // is evidence for an elision inside the passage, including lowercase prose.
  const contractedWord = /(?:ne[mnrs]?|n|s)(?![\p{L}\p{M}\p{N}])/uy;
  const capitalizedContractedWord = /(?:ne[mnrs]?|n|s)(?![\p{L}\p{M}\p{N}])/iuy;
  const followingWord = /[\s,;:„‚«»‹›(…–—-]*[\p{L}\p{N}]/uy;
  function contractionAt(start) {
    const initial = text.codePointAt(start + 1);
    const capitalized = initial !== undefined && /\p{Lu}/u.test(String.fromCodePoint(initial));
    const capitalizedElision = capitalized && isSentenceInitial(text, start);
    if (capitalized && !capitalizedElision) return { end: -1, capitalizedElision: false };
    const pattern = capitalized ? capitalizedContractedWord : contractedWord;
    pattern.lastIndex = start + 1;
    const end = pattern.test(text) ? pattern.lastIndex : -1;
    return { end, capitalizedElision: capitalizedElision && end >= 0 };
  }
  let lastSentenceEnding = -1;
  let clausePrefixEnd;
  function titleCue(at) {
    if (clausePrefixEnd === undefined) {
      clauseStart.lastIndex = lastSentenceEnding + 1;
      clausePrefixEnd = clauseStart.test(text) ? clauseStart.lastIndex : Infinity;
    }
    if (clausePrefixEnd > at) return null;
    let end = at;
    while (end > lastSentenceEnding + 1 && horizontalSpace.test(text[end - 1])) end--;
    let start = end;
    while (start > lastSentenceEnding + 1 && isWordPart.test(text[start - 1])) start--;
    const word = text.slice(start, end).toLowerCase();
    if (readingVerbs.has(word)) return 'reading';
    return workNouns.has(word) || citingVerb.test(word) || namingVerbs.has(word) ? 'work' : null;
  }

  function offerEnd(inner, mark, possibleEnd) {
    let enclosing = inner.enclosing?.get(mark);
    if (!enclosing) return;
    if (elisionShaped(enclosing)) {
      if (inner.contractionEnd < 0) return;
      followingWord.lastIndex = inner.contractionEnd;
      if (!followingWord.test(text) || followingWord.lastIndex > possibleEnd.at) return;
      // Consecutive elisions inside a passage can all compete for this same
      // closer. Skip those provisional openers without walking the stack.
      // A sentence-initial capitalized contraction can also open an explicitly
      // closed title. Its nested elision may share that title's closing mark.
      if (!enclosing.capitalizedElision) enclosing = inner.quoteAncestor;
    }
    if (enclosing?.capitalizedElision && !enclosing.introducedQuotation && inner.titleCue) {
      // Punctuation outside the title or a continuation of the same clause
      // supports an independent title. A following speech tag or new sentence
      // leaves the enclosing quotation protected.
      const continuation = inner.titleCue === 'reading' ? readingParticle : titleContinuation;
      continuation.lastIndex = possibleEnd.at + 1;
      if (continuation.test(text)) return;
    }
    if (enclosing && !enclosing.possibleEnd) enclosing.possibleEnd = possibleEnd;
  }
  let lastBreak = -1;
  function record(frame, end, lineBreak) {
    // One delimiter closes one span. Prefer the enclosing pair when its only
    // possible end was provisionally attributed to a nested apostrophe.
    if (multilineOnly && lineBreak <= frame.start) return;
    const start = frame.start + 1;
    const existing = spans.get(end);
    if (!existing || start < existing.start) spans.set(end, { start, end });
  }
  function close(frame, end, lineBreak) {
    record(frame, end, lineBreak);
    stack.pop();
  }
  for (const match of text.matchAll(/['‚‘’‹›\n.!?…:]/gu)) {
    const mark = match[0];
    const at = match.index;
    if (/[.!?…:]/u.test(mark)) {
      lastSentenceEnding = at;
      clausePrefixEnd = undefined;
      continue;
    }
    if (mark === '\n') {
      lastBreak = at;
      continue;
    }
    const leftUnit = text.charAt(at - 1);
    const rightUnit = text.charAt(at + 1);
    const before = lowSurrogate.test(leftUnit) ? text.slice(Math.max(0, at - 2), at) : leftUnit;
    const after = highSurrogate.test(rightUnit) ? text.slice(at + 1, at + 3) : rightUnit;
    if (isWordPart.test(before) && isWordPart.test(after)) continue;
    const guillemet = mark === '‹' || mark === '›';
    const left = adjacent(text, at, -1, linePadding);
    const right = adjacent(text, at, 1, linePadding);
    const startsLine = !left || left === '\n';
    const endsLine = !right || right === '\n';
    const alone = startsLine && endsLine;
    const next = guillemet ? adjacent(text, at, 1, guillemetSpace) : after;
    const opens =
      pairs.has(mark) &&
      (alone ||
        (guillemet && left === ':' && right === '\n') ||
        ((!before || openingContext.test(before)) && next && !/\s/u.test(next)));
    const previous = guillemet ? adjacent(text, at, -1, guillemetSpace) : before;
    let frame = stack.at(-1);
    const closesBlock = guillemet && startsLine && /^[.,;:!?…)\]}]$/u.test(after);
    const closingPosition = alone || closesBlock || (previous && !/\s/u.test(previous) && !isWordPart.test(after));
    // An apostrophe before a word can start a nested quote or mark an elision.
    // Only a matching pair may take precedence over its enclosing delimiter.
    if (closingPosition && frame?.enclosing && !frame.closer.includes(mark)) {
      const enclosing = frame.enclosing.get(mark);
      if (enclosing) {
        stack.length = enclosing.depth + 1;
        frame = enclosing;
      }
    }
    if (frame?.closer.includes(mark) && closingPosition && (!closesBlock || alone || lastBreak > frame.start)) {
      // If both ends use the same apostrophe, this closer can also complete the
      // outer quote. A later explicit outer closer supersedes this fallback.
      if (frame.enclosing) offerEnd(frame, mark, { at, lastBreak });
      // A trailing apostrophe after an s-sound can belong to a name inside the quotation.
      // Keep that possible end until another closer or a fresh opener resolves it.
      if ((mark === "'" || mark === '’') && /[sxzß]/iu.test(before)) {
        // A comma, dash or terminal mark after the quote is stronger evidence than
        // the space after a later possessive (e.g. the reporting clause's speaker).
        const punctuated = /^[.,;:!?…–—)\]}]$/u.test(right);
        const pending = frame.possibleEnd;
        // A capitalized noun after an s-ending name supports a possessive.
        // Keep an earlier closing mark with stronger evidence. A name starting a
        // later sentence cannot by itself pair a leading elision with its possessive.
        const followedByNoun = /^\p{Lu}/u.test(right);
        const laterName =
          followedByNoun &&
          /[.!?…][”’‘“»«)"']*\s+\p{Lu}[\p{L}\p{M}-]*$/u.test(text.slice(Math.max(frame.start + 1, at - 100), at));
        const weakPair = !pending && laterName && elisionShaped(frame);
        if (punctuated || (!weakPair && !pending?.preferred && !(pending?.strongerEnd && followedByNoun))) {
          frame.possibleEnd = { at, lastBreak, preferred: punctuated, strongerEnd: !followedByNoun };
        }
      } else {
        close(frame, at, lastBreak);
      }
    } else if (opens) {
      // A different opening delimiter can start a nested quote after a possessive apostrophe.
      const pending = frame?.possibleEnd;
      if (pending && frame.closer.includes(mark)) {
        close(frame, pending.at, pending.lastBreak);
      } else if (pending && !pending.preferred && /\S/u.test(text.slice(pending.at + 1, at))) {
        // Intervening prose can separate independent quotes. Keep its earlier end unless a clearer
        // closer later confirms that the second quotation was nested after all.
        pending.preferred = true;
      }
      const parent = stack.at(-1);
      let enclosing;
      if (parent && apostrophe(mark)) {
        enclosing = new Map(parent.enclosing);
        for (const closer of parent.closer) enclosing.set(closer, parent);
      }
      const matchingParent = enclosing?.get(mark);
      const quoteAncestor = matchingParent?.capitalizedElision
        ? matchingParent
        : matchingParent?.contractionEnd >= 0
          ? matchingParent.quoteAncestor
          : matchingParent;
      const { end: openingContractionEnd, capitalizedElision } = apostrophe(mark)
        ? contractionAt(at)
        : { end: -1, capitalizedElision: false };
      const capitalizedElisionStart = capitalizedElision
        ? at
        : parent?.capitalizedElision
          ? parent.start
          : (parent?.capitalizedElisionStart ?? -1);
      const nestedTitleCue = parent?.titleCue ?? (
        openingContractionEnd >= 0 && capitalizedElisionStart >= 0 && lastSentenceEnding > capitalizedElisionStart
          ? titleCue(at) : null
      );
      stack.push({
        start: at,
        depth: stack.length,
        closer: pairs.get(mark),
        enclosing,
        quoteAncestor,
        contractionEnd: openingContractionEnd,
        capitalizedElision,
        capitalizedElisionStart,
        titleCue: nestedTitleCue,
        introducedQuotation: capitalizedElision && left === ':',
      });
    }
  }
  for (const frame of stack.toReversed()) {
    if (!frame.possibleEnd) continue;
    const { at, lastBreak } = frame.possibleEnd;
    record(frame, at, lastBreak);
    if (frame.enclosing) offerEnd(frame, text[at], frame.possibleEnd);
  }
  return [...spans.values()].sort((left, right) => left.start - right.start);
}
