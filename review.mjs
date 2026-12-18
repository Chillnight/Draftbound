// Spelling in the review report: German (de-DE, de-AT, de-CH) uses Draftbound Orthos through the shared German adapter
// (desktop/german-spelling.mjs), the same as backend-worker.mjs. English stays on spell.mjs (Hunspell).
// A missing, corrupt or incompatible Orthos artifact gives no German spelling issues and no exception; there is no
// Hunspell fallback for German.
import { mapFlatBlockToScene } from './public/project-tools.mjs';
import { approvedWords, wordPositions } from './public/text-tools.mjs';
import { checkSpelling, spellingSuggestions } from './spell.mjs';
import { isGermanLanguage, sharedGermanSpelling } from './desktop/german-spelling.mjs';
import { historicalAccepts } from './language-engine/historical-spelling.mjs';
import { applyContextualSpellingOrder, isProjectSpellingCandidate } from './language-engine/providers/contextual-ranking.mjs';
import { acceptedDialectTokens, redeZustandBei } from './language-engine/dialect-dialogue.mjs'; // W6.3; the one speech run
import { maskRanges } from './language-engine/chat-context.mjs'; // RK24o: Emoticons einer Chat-Spanne sind keine Satzzeichen
import { kontextGilt, speltkontextPlan } from './language-engine/speller-kontext.mjs'; // W7 RP-S: Punktform, mehrteilige Kürzel, Ergänzungsstrich (wie im Produktpfad)
import { isListedAbbreviation } from './language-engine/rules.mjs'; // QG2: shared abbreviation list, any case of the first letter

// Suggestion budget of the report path (ms per word); the interactive context menu keeps the engine default (100 ms).
export const REPORT_SUGGESTION_BUDGET_MS = 300;

/** An advisory legacy correction adds nothing when a guarded error already
 * describes exactly the same edit. Keep the guarded finding and its protection;
 * different spans, suggestions or independent errors remain separate. */
export function legacyCorrectionCovered(issues,{startOffset,endOffset,expected,suggestions}={}) {
  if(!Array.isArray(suggestions)||!suggestions.length||suggestions.some(s=>typeof s!=='string'))return false;
  const wanted=new Set(suggestions);
  return issues.some(issue=>issue.findingKind==='error'&&issue.startOffset===startOffset&&issue.endOffset===endOffset&&issue.expected===expected&&
    Array.isArray(issue.replacements)&&issue.replacements.length>0&&new Set(issue.replacements.map(r=>r.value)).size===wanted.size&&issue.replacements.every(r=>wanted.has(r.value)));
}

// An ellipsis ends in the character … or in two or more full stops in a row, with or without spaces between them
// ("Wort...", "Wort. . ."). A single stop after a letter ("z. B.") is no ellipsis.
const ELLIPSIS_END = /(?:…|\.(?:[ \t]*\.)+)$/u;

/** QG2: Does the stop mark at `stopIndex` close a listed abbreviation ("evtl.", "Evtl.", "ggf.")? Then it is no sentence end, and the
 * lower case word after it is no sentence start. The list is the engine's, matched in any case of the first letter. */
function endsWithListedAbbreviation(text, stopIndex) {
  const word = /(\p{L}+)$/u.exec(text.slice(0, stopIndex))?.[1];
  return word !== undefined && isListedAbbreviation(word);
}

/** Do the characters of `text` up to (excluding) `end` finish with an ellipsis? After an ellipsis the sentence boundary is not
 * unambiguous (RW 2024 § 54 (6), § 78): the next word keeps its spelling, so no sentence-start finding is made there. */
function endsWithEllipsis(text, end) {
  return ELLIPSIS_END.test(text.slice(0, end));
}

const sentenceVerbs = new Set([
  'glaube', 'glaubst', 'glaubt', 'glauben', 'dachte', 'denke', 'denkst', 'denkt', 'denken',
  'meine', 'meinst', 'meint', 'meinen', 'vermute', 'vermutest', 'vermutet', 'vermuten',
  'hoffe', 'hoffst', 'hofft', 'hoffen', 'weiß', 'weisst', 'wissen', 'wusste', 'sagte',
  'sagst', 'sagt', 'sagen', 'behaupte', 'behauptest', 'behauptet', 'fürchte', 'fürchtest',
  'fürchtet', 'finde', 'findest', 'findet', 'merke', 'merkst', 'merkt', 'sehe', 'siehst',
  'sieht', 'sehen', 'höre', 'hörst', 'hört', 'wünsche', 'wünschst', 'wünscht'
]);
const pronoun = '(?:ich|du|er|sie|es|wir|ihr|man|Sie)';
const copulas = new Set(['bin', 'bist', 'ist', 'sind', 'seid', 'war', 'waren', 'wäre', 'wären']);
const commonAdjectives = new Set([
  'allein', 'bereit', 'erschöpft', 'froh', 'glücklich', 'krank', 'müde', 'nervös', 'satt',
  'sicher', 'still', 'traurig', 'überrascht', 'verletzt', 'wach'
]);

function plain(block) {
  return block.runs.map(run => run.text).join('');
}

function issue(chapter, blockIndex, start, end, rule, kind, severity, message, extra = {}) {
  const text = plain(chapter.blocks[blockIndex]);
  return {
    id: `${chapter.id}:${blockIndex}:${rule}:${start}:${end}`,
    rule, kind, severity, chapterId: chapter.id, chapterTitle: chapter.title,
    blockIndex, start, end, expected: text.slice(start, end), message,
    contextBefore: text.slice(Math.max(0, start - 16), start),
    contextAfter: text.slice(end, end + 16),
    safeAutoApply: false,
    ...extra
  };
}

const SHORT_FORM = /^[\p{Lu}\p{N}]{1,5}$/u;

/**
 * QG5 M5: is the colon at `index` inside one token? True when there is no blank on either side and
 *  - both sides are short forms (capital letters or digits, one to five characters each: AB:CD, a game title, 3:1, 10:30), or
 *  - the token is an address: a scheme followed by :// (https://host/a:b) or mailto: followed by an address with @ (mailto:a@b.de).
 * A colon after a word of the prose (Hinweis:bitte, sagte:Komm) is not inside a token.
 */
export function isColonInsideToken(text, index) {
  if (text[index] !== ':') return false;
  let from = index;
  while (from > 0 && !/\s/u.test(text[from - 1])) from--;
  let to = index + 1;
  while (to < text.length && !/\s/u.test(text[to])) to++;
  const token = text.slice(from, to);
  const left = text.slice(from, index);
  const right = text.slice(index + 1, to);
  // R1-3: an address is a scheme followed by :// (https://host/a:b), or mailto: followed by an address with @ (mailto:a@b.de); a word of the
  // prose before a colon with a slash or @ behind it (rief:komm/geh, mail:info@firma.de) is no address.
  const bare = token.replace(/^[^\p{L}\p{N}]+/u, '');
  if (/^[a-z][a-z0-9+.-]*:\/\/\S/u.test(bare) || /^mailto:[^\s@]+@\S+/u.test(bare)) return true;
  const core = (side) => side.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const [l, r] = [core(left), core(right)];
  return SHORT_FORM.test(l) && SHORT_FORM.test(r) && !/\p{Ll}/u.test(l + r);
}

function addTextIssue(out, chapter, blockIndex, text, rule, kind, severity, message, expression, extra = {}) {
  for (const match of text.matchAll(expression)) {
    const start = match.index;
    const { skipMatch, ...rest } = extra;
    if (skipMatch?.(match, text)) continue;
    const resolved = { ...rest };
    if (typeof resolved.replacement === 'function') resolved.replacement = resolved.replacement(match[0]);
    out.push(issue(chapter, blockIndex, start, start + match[0].length, rule, kind, severity, message, resolved));
  }
}

/**
 * The Orthos core checks the pairing of quotation marks and brackets for both paths (live and F7) in the languages it runs in. The legacy rule
 * 'unbalanced-delimiter' judges one paragraph alone (a speech over several paragraphs gives a closing mark without an opener) and does not know
 * »…« as a pair, so the F7 path of such a language leaves the class to the core. One branch stays, because the core does not report it: a
 * closing quotation mark without an opener while no speech is open at the start of the paragraph (strayClosingMarkIssue). Price: when German
 * runs without the core (the setting is off or the core did not load), the F7 path has no hint for an open mark or bracket. The project report
 * (reviewProject) has no core and keeps the whole rule.
 */
function coreLeadsDelimiters(language) {
  return isGermanLanguage(language);
}

/** Which part of the legacy rule 'unbalanced-delimiter' a paragraph gets. */
const DELIMITER_CHECK = Object.freeze({ ALL: 'all', STRAY_CLOSING_MARK: 'stray-closing-mark' });

/**
 * Legacy rules of one paragraph for the F7 path (desktop/language-utility.mjs). chapter.blocks are the paragraphs of the checked text in order.
 * options.punctuationExempt: ranges (relative to the block text) of emoticons inside chat spans, the context decision of the language engine
 * (language-engine/spelling-context.mjs). The punctuation, spacing and bracket rules see them masked, so a smiley is neither a stray space before a
 * colon nor an unbalanced bracket, and a real unbalanced bracket elsewhere in the paragraph is still found.
 * options.speechAtStart: state of direct speech at the start of the checked text ({ ch, start } with start < 0, as redeStart of the engine) when
 * the text begins inside a speech; without it the text begins outside a speech.
 * In a language the Orthos core checks, the delimiter rule is left to the core except for its one remaining branch (coreLeadsDelimiters).
 */
export function analyzeBlock(chapter, blockIndex, language, { punctuationExempt = [], speechAtStart = null } = {}) {
  return analyzeParagraph(chapter, blockIndex, language, {
    punctuationExempt,
    speechAtStart,
    delimiters: coreLeadsDelimiters(language) ? DELIMITER_CHECK.STRAY_CLOSING_MARK : DELIMITER_CHECK.ALL,
  });
}

/** All legacy rules of one paragraph: the project report, which runs without the Orthos core. */
function analyzeReportBlock(chapter, blockIndex, language) {
  return analyzeParagraph(chapter, blockIndex, language, { delimiters: DELIMITER_CHECK.ALL });
}

/** delimiters: the whole rule 'unbalanced-delimiter' (DELIMITER_CHECK.ALL) or only its branch for a closing mark without an opener. */
function analyzeParagraph(
  chapter,
  blockIndex,
  language,
  { punctuationExempt = [], speechAtStart = null, delimiters = DELIMITER_CHECK.ALL } = {}
) {
  const text = maskRanges(plain(chapter.blocks[blockIndex]), punctuationExempt);
  const out = [];

  addTextIssue(out, chapter, blockIndex, text, 'repeated-space', 'formatting', 'suggestion',
    'Mehrere Leerzeichen hintereinander gefunden.', / {2,}/gu,
    { replacement: ' ', safeAutoApply: true });
  addTextIssue(out, chapter, blockIndex, text, 'tab-character', 'formatting', 'suggestion',
    'Ein Tabulator steht im Fließtext.', /\t+/gu,
    { replacement: ' ', safeAutoApply: true });
  addTextIssue(out, chapter, blockIndex, text, 'space-before-punctuation', 'formatting', 'suggestion',
    'Vor dem Satzzeichen steht ein überflüssiges Leerzeichen.', /[ \t]+[,;:!?]/gu,
    { replacement: match => match.at(-1), safeAutoApply: true });

  // A missing blank after prose punctuation can also occur in number formats,
  // so a full stop is deliberately excluded from this automatic rule.
  // QG5 M5: a colon inside one token (a short form such as AB:CD, an address with a scheme such as mailto:a@b.de) is no punctuation of the prose.
  addTextIssue(out, chapter, blockIndex, text, 'space-after-punctuation', 'formatting', 'suggestion',
    'Nach dem Satzzeichen fehlt möglicherweise ein Leerzeichen.', /[,;:!?](?=[\p{L}])/gu,
    { replacement: match => `${match} `, safeAutoApply: true, skipMatch: (match, source) => isColonInsideToken(source, match.index) });

  addTextIssue(out, chapter, blockIndex, text, 'leading-space', 'formatting', 'suggestion',
    'Am Absatzanfang stehen Leerzeichen.', /^[ \t]+/gu,
    { replacement: '', safeAutoApply: true });
  addTextIssue(out, chapter, blockIndex, text, 'trailing-space', 'formatting', 'suggestion',
    'Am Absatzende stehen Leerzeichen.', /[ \t]+$/gu,
    { replacement: '', safeAutoApply: true });

  for (const match of text.matchAll(/(?=(?<![\p{L}\p{M}\p{N}_])([\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*)([ \t]+)([\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*)(?![\p{L}\p{M}\p{N}_]))/gu)) {
    if (match[1].toLocaleLowerCase('de') !== match[3].toLocaleLowerCase('de')) continue;
    const start = match.index + match[1].length + match[2].length;
    out.push(issue(chapter, blockIndex, start, start + match[3].length, 'repeated-word', 'style', 'suggestion',
      `„${match[3]}“ steht zweimal direkt hintereinander.`, { suggestions: [] }));
  }

  for (const match of text.matchAll(/([,;:!?])\1+/gu)) {
    out.push(issue(chapter, blockIndex, match.index, match.index + match[0].length, 'repeated-punctuation', 'formatting', 'suggestion',
      'Mehrere gleiche Satzzeichen folgen aufeinander. Prüfe, ob das beabsichtigt ist.'));
  }

  // These sentence hints are based on German-specific morphology and should
  // not be shown while a project is written in English.
  if (language.startsWith('de-')) {
  // A comma followed by “das” and a personal pronoun is ambiguous in isolation.
  // Only report it after a short list of reporting/thinking verbs or fixed
  // evaluative clauses, and offer a suggestion rather than changing it.
  const dassPattern = new RegExp(
    `\\b(?:${pronoun})\\s+([\\p{L}]+),([ \\t]*)das(?=[ \\t]+${pronoun}\\b)`, 'giu');
  for (const match of text.matchAll(dassPattern)) {
    const verb = match[1].toLocaleLowerCase('de');
    if (!sentenceVerbs.has(verb)) continue;
    const at = match.index + match[0].toLocaleLowerCase('de').lastIndexOf('das');
    const actual = text.slice(at, at + 3);
    out.push(issue(chapter, blockIndex, at, at + 3, 'dass-das', 'grammar', 'suggestion',
      'Hier ist wahrscheinlich die Konjunktion „dass“ gemeint. Bitte den Satzkontext prüfen.',
      { replacement: actual[0] === actual[0].toLocaleUpperCase('de') ? 'Dass' : 'dass', suggestions: ['dass'], confidence: 'heuristic' }));
  }
  const fixedDssPattern = new RegExp(
    `\\b(?:es ist|das ist)\\s+(?:klar|wichtig|schön|schade|gut|möglich|offensichtlich|notwendig|unwahrscheinlich|wahr),([ \\t]*)das(?=[ \\t]+${pronoun}\\b)`, 'giu');
  for (const match of text.matchAll(fixedDssPattern)) {
    const at = match.index + match[0].toLocaleLowerCase('de').lastIndexOf('das');
    const actual = text.slice(at, at + 3);
    out.push(issue(chapter, blockIndex, at, at + 3, 'dass-das', 'grammar', 'suggestion',
      'Hier ist wahrscheinlich die Konjunktion „dass“ gemeint. Bitte den Satzkontext prüfen.',
      { replacement: actual[0] === actual[0].toLocaleUpperCase('de') ? 'Dass' : 'dass', suggestions: ['dass'], confidence: 'heuristic' }));
  }

  // This catches only a small, recognizable spoken-order pattern. German
  // “weil” clauses can use main-clause order in some styles, so it is advisory.
  const weilPattern = new RegExp(`\\bweil\\s+(${pronoun})\\s+([\\p{L}]+)\\s+([\\p{L}]+)`, 'giu');
  for (const match of text.matchAll(weilPattern)) {
    const verb = match[2].toLocaleLowerCase('de');
    if (!copulas.has(verb) || !commonAdjectives.has(match[3].toLocaleLowerCase('de'))) continue;
    const conjunction = match[0].slice(0, match[0].indexOf(' '));
    const correctedConjunction = conjunction[0] === conjunction[0].toLocaleUpperCase('de') ? 'Weil' : 'weil';
    const correctedClause = `${correctedConjunction} ${match[1]} ${match[3]} ${match[2]}`;
    const tail = text.slice(match.index + match[0].length);
    const clauseEndsHere = /^[ \t]*(?:[,.!?…][”"»)]*)?[ \t]*$/u.test(tail);
    out.push(issue(chapter, blockIndex, match.index, match.index + match[0].length, 'weil-word-order', 'grammar', 'suggestion',
      clauseEndsHere
        ? 'Prüfe die Verbposition im weil-Satz. Falls ein standardsprachlicher Nebensatz gemeint ist, steht das gebeugte Verb hier am Ende.'
        : 'Prüfe die Verbposition im weil-Satz und die Grenze des Nebensatzes. Die Regelprüfung kann den vollständigen Satzbau hier nicht sicher ableiten.',
      { ...(clauseEndsHere ? { replacement: correctedClause, suggestions: [correctedClause] } : { suggestions: [] }), confidence: 'heuristic', possibleLogic: true }));
  }
  }

  sentenceStartIssues(out, chapter, blockIndex, text, language);
  if (delimiters === DELIMITER_CHECK.ALL) delimiterIssues(out, chapter, blockIndex, text);
  else strayClosingMarkIssue(out, chapter, blockIndex, text, speechAtStart);
  return out;
}

/**
 * The sentence mark at markIndex (! or ?) ends a direct speech: the mark after it closes a speech that the one speech run of the engine sees
 * open. The lower-case word after it is then the reporting clause ("“Lauf!” schrie sie."), for every pair of marks the speech run knows.
 */
function endsSpeechBeforeReportingClause(text, markIndex) {
  const closer = markIndex + 1;
  if ((text[markIndex] !== '!' && text[markIndex] !== '?') || !/["“”«»]/u.test(text[closer] ?? '')) return false;
  return redeZustandBei(text, closer) !== null && redeZustandBei(text, closer + 1) === null;
}

/**
 * Legacy rule 'sentence-start-capital': a lower-case word at the start of the paragraph or after a sentence mark.
 * Silent where the full stop is no sure sentence end or the lower-case word is correct: after a digit with a full stop (an ordinal or a date, "am
 * 3. zurück"), at and after the parts of a multi-part abbreviation (the recognition of the speller, speller-kontext.mjs: "u. a. dass"), and
 * at the reporting clause after a speech that ends in ! or ?.
 * F4: in German text also silent after a single letter with a full stop (a label, an initial or a part of an abbreviation: "v. a. der Lärm",
 * "u. a. m. lagen", "Major a. D. und"), the reading of the Orthos core for the same place.
 */
function sentenceStartIssues(out, chapter, blockIndex, text, language) {
  const checkSentenceStart = (start, word) => {
    if (!word || word[0] !== word[0].toLocaleLowerCase('de')) return;
    // Preserve intentionally stylized names such as iPhone/eBay.
    if ([...word].slice(1).some(ch => ch !== ch.toLocaleLowerCase('de'))) return;
    const first = [...word][0];
    const capital = first.toLocaleUpperCase('de');
    const correctedWord = capital + word.slice(first.length);
    out.push(issue(chapter, blockIndex, start, start + word.length, 'sentence-start-capital', 'grammar', 'suggestion',
      'Der Satz beginnt mit einem Kleinbuchstaben. Prüfe die Großschreibung.',
      { replacement: correctedWord, suggestions: [correctedWord], confidence: 'heuristic' }));
  };
  const tokens = wordPositions(text);
  const firstWord = tokens[0];
  if (firstWord) checkSentenceStart(firstWord.start, firstWord.word);
  const abbreviationParts = isGermanLanguage(language)
    ? speltkontextPlan(text, tokens.map(token => ({ word: token.word, startOffset: token.start, endOffset: token.end }))).exempt
    : new Set();
  const abbreviationPartEnds = new Set(tokens.filter(token => abbreviationParts.has(token.start)).map(token => token.end));
  const german = isGermanLanguage(language);
  const afterSentence = /[.!?…](?:["”»’)]|”|»)*[ \t\r\n]+([\p{Ll}][\p{L}\p{M}]*)/gu;
  for (const match of text.matchAll(afterSentence)) {
    if (endsWithEllipsis(text, match.index + 1)) continue; // QG1: the sentence boundary after an ellipsis is not unambiguous
    if (match[0][0] === '.' && /\b(?:z\.\s*b|u\.\s*a|d\.\s*h|bzw|vgl|ca|etc|usw|dr|prof|str|nr|art|abs)\.$/iu.test(text.slice(0, match.index + 1))) continue;
    if (match[0][0] === '.' && endsWithListedAbbreviation(text, match.index)) continue; // QG2: "Evtl. dann", "ggf. dann"
    const word = match[1];
    const start = match.index + match[0].lastIndexOf(word);
    if (match[0][0] === '.' && /\p{Nd}$/u.test(text.slice(0, match.index))) continue; // a digit with a full stop: the reading is open
    if (german && match[0][0] === '.' && singleLetterBefore(text, match.index)) continue; // F4: a single letter with a full stop
    if (abbreviationParts.has(start) || (match[0][0] === '.' && abbreviationPartEnds.has(match.index))) continue;
    if (endsSpeechBeforeReportingClause(text, match.index)) continue;
    checkSentenceStart(start, word);
  }
}

/**
 * A single letter stands directly before position stop ("Plan B.", "v. a.", "a. D."): the letter before the full stop has no letter, mark or
 * digit before it. Only the four code units before the stop are read.
 */
function singleLetterBefore(text, stop) {
  return /(?:^|[^\p{L}\p{M}\p{N}])\p{L}$/u.test(text.slice(Math.max(0, stop - 4), stop));
}

const DELIMITER_MESSAGE = 'Anführungszeichen oder Klammern sind in diesem Absatz möglicherweise nicht ausgeglichen.';

/**
 * The state of direct speech as the one speech run takes it over from the text before: the opening mark of the open speech stands before the
 * start (mark null: no speech is open).
 */
const carriedSpeech = (mark) => (mark === null ? null : { ch: mark, start: -1 });

/**
 * The speech states already computed for a chapter object: startMark is the opening mark of the speech carried into the chapter (null: none),
 * blocks[i] the paragraph object that states[i + 1] was computed from, states[i] the mark of the speech open at the start of paragraph i
 * (null: none). A chapter object is built once per check and is not changed during it (desktop/language-utility.mjs asks paragraph by
 * paragraph); the entry goes with the chapter object.
 * @type {WeakMap<object, { startMark: string | null, blocks: object[], states: (string | null)[] }>}
 */
const speechStatesOfChapter = new WeakMap();

/**
 * State of direct speech at the start of paragraph blockIndex: the one speech run of the engine over the paragraphs before it, in order. The
 * run ends a speech at a line end; a speech that a paragraph leaves open is handed to the next paragraph here, so a speech over several
 * paragraphs counts as open until its closing mark.
 * F4 (H3): the states are kept per chapter object and extended by one paragraph at a time, so every paragraph text is read once per check and
 * not once per later paragraph. Guard: a kept state is used only while the paragraphs it was computed from are the same objects in the same
 * order (and the carried speech is the same); from the first paragraph that differs the states are computed anew. The guard compares object
 * identities and reads no text.
 */
function speechAtParagraphStart(chapter, blockIndex, speechAtStart) {
  const startMark = speechAtStart?.ch ?? null;
  let kept = speechStatesOfChapter.get(chapter);
  if (!kept || kept.startMark !== startMark) {
    kept = { startMark, blocks: [], states: [startMark] };
    speechStatesOfChapter.set(chapter, kept);
  }
  let valid = Math.min(kept.blocks.length, blockIndex);
  for (let index = 0; index < valid; index++) {
    if (kept.blocks[index] !== chapter.blocks[index]) valid = index;
  }
  if (valid < Math.min(kept.blocks.length, blockIndex)) {
    kept.blocks.length = valid;
    kept.states.length = valid + 1;
  }
  for (let index = kept.blocks.length; index < blockIndex; index++) {
    const before = plain(chapter.blocks[index]);
    kept.states.push(redeZustandBei(before, before.length, { zustand: carriedSpeech(kept.states[index]) })?.ch ?? null);
    kept.blocks.push(chapter.blocks[index]);
  }
  return carriedSpeech(kept.states[blockIndex]);
}

/** The closing mark the pairing waits for when a speech with this opening mark is carried into the paragraph. */
const CLOSER_OF_CARRIED_MARK = Object.freeze({ '„': '“', '“': '”' });

/**
 * Pairing of „, “ and ” inside one paragraph, as the legacy rule 'unbalanced-delimiter' does it: „ waits for “; a “ that closes nothing opens a
 * pair that waits for ”; pairs may nest. carried: a speech that is open at the start of the paragraph (its opening mark is the first open pair).
 * @returns {number | undefined} Position of the mark that does not pair up: a closing mark that closes nothing, else the last mark left open
 *   (-1 when that is the carried speech); undefined when all marks pair up.
 */
function quotationMarkMismatch(text, carried = null) {
  const closer = carried ? CLOSER_OF_CARRIED_MARK[carried.ch] : undefined;
  const stack = closer ? [{ closesWith: closer, start: -1 }] : [];
  for (const match of text.matchAll(/[„“”]/gu)) {
    if (match[0] === '„') stack.push({ closesWith: '“', start: match.index });
    else if (match[0] === '“' && stack.at(-1)?.closesWith === '“') stack.pop();
    else if (match[0] === '“') stack.push({ closesWith: '”', start: match.index });
    else if (stack.at(-1)?.closesWith === '”') stack.pop();
    else return match.index;
  }
  return stack.length ? stack.at(-1).start : undefined;
}

/**
 * The branch of the legacy rule 'unbalanced-delimiter' that stays next to the Orthos core: a closing quotation mark without an opener in the
 * paragraph while no speech is open at the start of the paragraph ("Er nickte. Dann gehen wir“, sagte sie."). It is the finding of the old
 * pairing at its old place and never another one: the paragraph alone has a mark that does not pair up, that mark is a closing mark (“ or ”;
 * an opening mark left open is reported by the core), and it still does not pair up when the speech carried from the paragraphs before is
 * counted ("„Ich erzähle es dir gleich." and then "Es begann an einem Abend im Herbst.“": no finding). Brackets and »…« are left to the core.
 */
function strayClosingMarkIssue(out, chapter, blockIndex, text, speechAtStart) {
  const position = quotationMarkMismatch(text);
  if (position === undefined || text[position] === '„') return;
  // A ” behind a mark that is still open has an opener of another form („…”): the core reports that pair.
  if (text[position] === '”' && quotationMarkMismatch(text.slice(0, position)) !== undefined) return;
  // The paragraphs before are read only for a paragraph with such a mark.
  if (quotationMarkMismatch(text, speechAtParagraphStart(chapter, blockIndex, speechAtStart)) !== position) return;
  out.push(issue(chapter, blockIndex, position, position + 1, 'unbalanced-delimiter', 'formatting', 'suggestion', DELIMITER_MESSAGE));
}

/** Legacy rule 'unbalanced-delimiter': quotation marks and brackets that do not pair up inside the paragraph. */
function delimiterIssues(out, chapter, blockIndex, text) {
  // Quotation marks are checked per paragraph. Apostrophes and typographic
  // apostrophes are excluded because they also occur inside ordinary words.
  const markPattern = (open, close) => new RegExp(`[${open.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${close.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}]`, 'gu');
  const quoteMismatch = quotationMarkMismatch(text);
  if (quoteMismatch !== undefined) {
    out.push(issue(chapter, blockIndex, quoteMismatch, quoteMismatch + 1, 'unbalanced-delimiter', 'formatting', 'suggestion',
      'Anführungszeichen oder Klammern sind in diesem Absatz möglicherweise nicht ausgeglichen.'));
  }
  for (const [open, close] of [['«', '»'], ['(', ')'], ['[', ']'], ['{', '}']]) {
    const stack = [];
    let mismatch;
    for (const match of text.matchAll(markPattern(open, close))) {
      if (match[0] === open) stack.push(match.index);
      else if (stack.length) stack.pop();
      else { mismatch = match.index; break; }
    }
    if (mismatch === undefined && stack.length) mismatch = stack.at(-1);
    if (mismatch !== undefined) {
      const mark = text.slice(mismatch, mismatch + open.length);
      out.push(issue(chapter, blockIndex, mismatch, mismatch + mark.length, 'unbalanced-delimiter', 'formatting', 'suggestion',
        'Anführungszeichen oder Klammern sind in diesem Absatz möglicherweise nicht ausgeglichen.'));
    }
  }
  const straightQuotes = [...text.matchAll(/"/gu)];
  if (straightQuotes.length % 2) {
    const pos = straightQuotes.at(-1).index;
    out.push(issue(chapter, blockIndex, pos, pos + 1, 'unbalanced-delimiter', 'formatting', 'suggestion',
      'Anführungszeichen oder Klammern sind in diesem Absatz möglicherweise nicht ausgeglichen.'));
  }
}

function chapterText(chapter) {
  return chapter.blocks.map(plain).join('\n\n');
}

function blankParagraphIssues(chapter) {
  const out = [];
  let i = 0;
  while (i < chapter.blocks.length) {
    if (plain(chapter.blocks[i]).trim()) { i++; continue; }
    const start = i;
    while (i < chapter.blocks.length && !plain(chapter.blocks[i]).trim()) i++;
    if (i - start < 2 || chapter.blocks.every(block => !plain(block).trim())) continue;
    for (let index = start + 1; index < i; index++) {
      out.push(issue(chapter, index, 0, 0, 'extra-empty-paragraph', 'formatting', 'suggestion',
        'Mehrere leere Absätze folgen aufeinander. Prüfe, ob der zusätzliche Abstand beabsichtigt ist.',
        { confidence: 'heuristic' }));
    }
  }
  return out;
}

/**
 * Run conservative local spell and formatting checks across a project, or one
 * chapter. The report contains suggestions only; it never changes the project.
 * The optional germanSpelling option is a test seam; it defaults to the shared German adapter.
 */
export async function reviewProject(project, chapterId, { germanSpelling = sharedGermanSpelling } = {}) {
  const chapters = chapterId === undefined ? project.chapters : project.chapters.filter(c => c.id === chapterId);
  if (chapterId !== undefined && chapters.length === 0) throw new Error('Kapitel nicht gefunden.');
  const known = approvedWords(project);
  const locale = project.language || 'de-AT';
  const key = word => word.toLocaleLowerCase(locale);
  const germanLocale = isGermanLanguage(locale);
  const unavailableArtifactStatuses = new Set(['missing', 'corrupt', 'incompatible']);
  let unavailableArtifactStatus;
  let germanCheckAttempted = false;
  const resultArtifactStatus = result => unavailableArtifactStatuses.has(result?.artifactStatus)
    ? result.artifactStatus : 'incompatible';
  const noteUnavailable = result => {
    if (result?.status !== 'unavailable') return false;
    unavailableArtifactStatus ??= resultArtifactStatus(result);
    return true;
  };
  // W6.3: project settings (per project). Historical mode is word level; dialect is per occurrence (below).
  const historicalMode = project.languageSettings?.historicalSpelling ?? 'off';
  const dialectOn = germanLocale && project.languageSettings?.dialectInDialogue === true;
  const ignoredSpelling = new Set((project.languageSettings?.ignoredSpellingWords ?? []).map(word=>word.normalize('NFC')));
  // W6-N2: project words (world, project dictionaries) reach Orthos as a per-check overlay (generated forms, compounds).
  const projectLexicons = { world: project.world ?? [], projectWords: [...(project.personalWords ?? []), ...(project.dictionaries ?? []).flatMap(dictionary => Array.isArray(dictionary?.words) ? dictionary.words : [])] };
  const withProjectOverlay = (adapter, options) => {
    const overlay = germanLocale && typeof adapter.projectOverlay === 'function' ? adapter.projectOverlay(projectLexicons, locale) : null;
    return overlay ? { ...options, overlay } : options;
  };
  const checkWords = async words => {
    if (!germanLocale) return checkSpelling({ language: locale, words });
    germanCheckAttempted = true;
    const adapter = await germanSpelling();
    return adapter.checkSpelling(words, withProjectOverlay(adapter, { language: locale, historical: historicalMode }));
  };
  // W6-X: the report is a batch path, not an interactive one: it gets a larger suggestion budget (the 100 ms interactive
  // default made the list depend on the machine load; tests/review.test.mjs failed under parallel test load).
  const suggestWord = async word => (germanLocale
    ? (async () => { const adapter = await germanSpelling(); return adapter.spellingSuggestions(withProjectOverlay(adapter, { word, language: locale, budgetMs: REPORT_SUGGESTION_BUDGET_MS, historical: historicalMode })); })()
    : spellingSuggestions({ language: locale, word }));
  // The report may run in a worker which has only loaded the spelling dictionary so far.
  let rankingOptions;
  async function loadRankingOptions() {
    const adapter = await germanSpelling();
    const dialectCheck = typeof adapter.contextualDialectCheck === 'function'
      ? await adapter.contextualDialectCheck(locale) : adapter.dialectCheck?.(locale);
    const { overlay } = withProjectOverlay(adapter, {});
    return {
      dialectCheck,
      isProtectedCandidate: value => isProjectSpellingCandidate(value, overlay) || historicalAccepts(value, historicalMode),
    };
  }
  const report = [];
  let remainingSuggestionWords = 200;
  let remainingIssues = 2000;

  for (const chapter of chapters) {
    let chapterSpellingArtifactStatus;
    const blocks = chapter.blocks || [];
    const blockTexts = blocks.map(plain);
    const spellWords = new Map();
    const uncheckableWords = new Map();
    const plans = []; // W7 RP-S: Kontextplan je Block (German only; null sonst)
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
      const plainText = blockTexts[blockIndex];
      const tokens = wordPositions(plainText);
      const plan = germanLocale ? speltkontextPlan(plainText, tokens.map(token => ({ word: token.word, startOffset: token.start, endOffset: token.end }))) : null;
      plans[blockIndex] = plan;
      for (const token of tokens) {
        if (ignoredSpelling.has(token.word.normalize('NFC'))) continue;
        const normalized = key(token.word);
        if (known.has(normalized)) continue;
        if (token.word.length > 100) {
          if (!uncheckableWords.has(normalized)) uncheckableWords.set(normalized, { blockIndex, start: token.start });
        } else if (!spellWords.has(normalized)) spellWords.set(normalized, token.word);
      }
      // W7 RP-S: Punktformen und Ergänzungen werden wie im Produktpfad mit geprüft (plan.extraWords).
      for (const extra of plan?.extraWords ?? []) {
        const normalized = key(extra);
        if (!known.has(normalized) && !spellWords.has(normalized)) spellWords.set(normalized, extra);
      }
    }
    const misspelled = new Set();
    const words = [...spellWords.values()];
    for (let i = 0; i < words.length; i += 15000) {
      const checked = await checkWords(words.slice(i, i + 15000));
      if (noteUnavailable(checked)) {
        chapterSpellingArtifactStatus ??= resultArtifactStatus(checked);
        continue;
      }
      for (const word of checked.misspelled) misspelled.add(key(word));
    }

    const issues = [];
    for (let blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
      if(chapter.scenes&&mapFlatBlockToScene(chapter,blockIndex)?.isSeparator)continue;
      const text = blockTexts[blockIndex];
      issues.push(...analyzeReportBlock(chapter, blockIndex, locale));
      // W6.3: dialect words inside direct speech are not spelling findings (per occurrence).
      const dialectTokens = dialectOn ? acceptedDialectTokens(text, wordPositions(text).map(t => ({ word: t.word, startOffset: t.start, endOffset: t.end })), { enabled: true }) : null;
      for (const token of wordPositions(text)) {
        if (ignoredSpelling.has(token.word.normalize('NFC'))) continue;
        const normalized = key(token.word);
        const uncheckable = uncheckableWords.get(normalized);
        if (uncheckable?.blockIndex === blockIndex && uncheckable.start === token.start) {
          issues.push(issue(chapter, blockIndex, token.start, token.end, 'dictionary-length-limit', 'spelling', 'warning',
            'Dieses sehr lange Wort wird vom Wörterbuch nicht geprüft. Kontrolliere die Schreibweise bei Bedarf selbst.',
            { suggestions: [], confidence: 'limit' }));
          continue;
        }
        if (dialectTokens?.has(token.start)) continue;
        // W7 RP-S: wie im Produktpfad (providers.mjs): Teil mehrteiliger Kürzel ohne Befund; sonst nur mit Befund des Wortes,
        // und nicht, wenn die Punktform („Dr.“) oder eine Ergänzung („Schul- und Hochschulen“) gilt.
        const plan = plans[blockIndex];
        if (plan?.exempt.has(token.start)) continue;
        if (!misspelled.has(normalized)) continue;
        if (plan && kontextGilt(plan, token.start, word => spellWords.has(key(word)) && !misspelled.has(key(word)))) continue;
        issues.push(issue(chapter, blockIndex, token.start, token.end, 'spelling', 'spelling', 'error',
          `„${token.word}“ steht nicht im aktiven Wörterbuch.`,
          { suggestions: [], confidence: 'dictionary' }));
      }
    }
    issues.push(...blankParagraphIssues(chapter).filter(i=>!chapter.scenes||!mapFlatBlockToScene(chapter,i.blockIndex)?.isSeparator));

    // Suggestions (Orthos for German, Hunspell for English) are computed once per distinct error; cap the extra
    // work so a heavily misspelled draft still receives a responsive report.
    const typoWords = [...new Set(issues.filter(x => x.rule === 'spelling').map(x => x.expected))];
    const suggestions = new Map();
    const exactGermanSuggestions = new Map();
    for (const word of typoWords.slice(0, remainingSuggestionWords)) {
      let candidates = [];
      try {
        const result = await suggestWord(word);
        if (noteUnavailable(result)) chapterSpellingArtifactStatus ??= resultArtifactStatus(result);
        candidates = result.suggestions ?? [];
      } catch { /* A failed dictionary request leaves this spelling without candidates. */ }
      suggestions.set(key(word), candidates);
      if (germanLocale) exactGermanSuggestions.set(word, candidates);
    }
    remainingSuggestionWords = Math.max(0, remainingSuggestionWords - typoWords.length);
    issues.sort((a, b) => a.blockIndex - b.blockIndex || a.start - b.start || a.rule.localeCompare(b.rule));
    const counts = { spelling: 0, formatting: 0, grammar: 0, style: 0 };
    for (const item of issues) counts[item.kind] = (counts[item.kind] || 0) + 1;
    const returnedIssues = issues.slice(0, remainingIssues);
    for (const entry of returnedIssues) {
      if (entry.rule !== 'spelling') continue;
      const word = entry.expected;
      const candidates = exactGermanSuggestions.get(word);
      // At the suggestion budget limit, retain the existing case-folded fallback without ranking it for another form.
      entry.suggestions = candidates ?? suggestions.get(key(word)) ?? [];
      const contextText = blockTexts[entry.blockIndex];
      if (!candidates || candidates.length < 2 || !/^\p{Lu}\p{Ll}+$/u.test(word) ||
          !/\p{L}[\p{Zs}\t]+$/u.test(contextText.slice(Math.max(0, entry.start - 64), entry.start))) continue;
      // Context evidence is optional. A successful spelling result survives a failed morphology load.
      rankingOptions ??= await loadRankingOptions().catch(() => ({}));
      entry.suggestions = applyContextualSpellingOrder(word, candidates, {
        ...rankingOptions, contextText, startOffset: entry.start,
      });
    }
    remainingIssues = Math.max(0, remainingIssues - returnedIssues.length);
    const chapterReport = { chapterId: chapter.id, title: chapter.title, included: chapter.include !== false,
      words: wordPositions(chapterText(chapter)).length, characters: chapterText(chapter).length,
      issues: returnedIssues, counts, omittedIssues: issues.length - returnedIssues.length };
    if (chapterSpellingArtifactStatus) {
      chapterReport.spellingStatus = 'unavailable';
      chapterReport.spellingArtifactStatus = chapterSpellingArtifactStatus;
    }
    report.push(chapterReport);
  }

  // Even an empty or fully approved German chapter must not make an unavailable dictionary look healthy.
  if (germanLocale && !germanCheckAttempted) noteUnavailable(await checkWords([]));

  const totalIssues = report.reduce((n, c) => n + Object.values(c.counts).reduce((sum, value) => sum + value, 0), 0);
  const summary = { chapters: report.length, issues: totalIssues, returnedIssues: report.reduce((n, c) => n + c.issues.length, 0),
    spelling: 0, formatting: 0, grammar: 0, style: 0 };
  for (const chapter of report) for (const [kind, count] of Object.entries(chapter.counts)) summary[kind] += count;
  summary.truncated = totalIssues > summary.returnedIssues;
  summary.omittedIssues = totalIssues - summary.returnedIssues;
  const result = { chapters: report, summary };
  if (unavailableArtifactStatus) {
    result.spellingStatus = 'unavailable';
    result.spellingArtifactStatus = unavailableArtifactStatus;
  }
  return result;
}
