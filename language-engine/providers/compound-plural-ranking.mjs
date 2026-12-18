// Use number agreement at the reported occurrence to choose among existing Orthos suggestions.
const umlautOf = { a: 'ä', o: 'ö', u: 'ü', A: 'Ä', O: 'Ö', U: 'Ü' };
const nounShape = /^\p{Lu}\p{Ll}+$/u;
const previousWord = /(?<![\p{L}\p{M}\p{N}_’'-])(\p{L}+)[\p{Zs}\t]+$/u;
const nextWord = /^[\p{Zs}\t]+(\p{Ll}[\p{L}\p{M}]*)(?![\p{L}\p{M}\p{N}_’'-])/u;

function umlautPosition(word, candidate) {
  if (typeof candidate !== 'string' || word.length !== candidate.length) return -1;
  let position = -1;
  for (let index = 0; index < word.length; index++) {
    if (word[index] === candidate[index]) continue;
    if (position >= 0 || umlautOf[word[index]] !== candidate[index]) return -1;
    position = index;
  }
  return position;
}

function agreedCases(text, start, end, readings) {
  const before = previousWord.exec(text.slice(Math.max(0, start - 80), start))?.[1];
  if (!before) return [];
  const determiner = readings(before).filter((tag) => /^(?:ART|PRO:(?:DEM|IND)):/.test(tag));
  const cases = new Set();
  for (const tag of determiner) {
    const match = /:(NOM|AKK|DAT|GEN):PLU:/.exec(tag);
    if (match) cases.add(match[1]);
  }
  if (!cases.size) return [];
  const after = nextWord.exec(text.slice(end, end + 80))?.[1];
  const verb = after ? readings(after) : [];
  if (verb.some((tag) => tag.startsWith('VER:3:SIN:'))) return [];
  // A plural-only determiner can also identify an object. An ambiguous one needs a plural predicate.
  if (!determiner.some((tag) => tag.includes(':SIN:'))) return [...cases];
  return cases.has('NOM') && verb.some((tag) => tag.startsWith('VER:3:PLU:')) ? ['NOM'] : [];
}

function hasPluralReading(noun, cases, dictionary) {
  const tags = dictionary.lesarten(noun);
  return cases.some((grammaticalCase) => tags.some((tag) => tag.startsWith(`SUB:${grammaticalCase}:PLU:`)));
}

function capitalized(head) {
  return head[0].toLocaleUpperCase('de-DE') + head.slice(1);
}

// A higher-ranked suggestion can agree as a whole, as a compound, or as the noun ending a split proposal.
function alreadyAgrees(candidate, cases, dictionary) {
  if (typeof candidate !== 'string') return false;
  const tail = candidate.match(/(?:^|[ -])(\p{Lu}\p{Ll}+)$/u)?.[1];
  // A lower-case final component in a hyphen proposal needs a valid spelling for the whole.
  const hyphenHead = !tail && candidate.match(/-(\p{Ll}+)$/u)?.[1];
  const noun = tail || (hyphenHead && dictionary.valid(candidate) && capitalized(hyphenHead));
  if (!noun || !dictionary.valid(noun)) return false;
  if (hasPluralReading(noun, cases, dictionary)) return true;
  const head = dictionary.compoundHead?.(noun);
  return Boolean(head && hasPluralReading(capitalized(head), cases, dictionary));
}

/** Returns the single attested umlaut correction supported by this occurrence, or null to keep provider order. */
export function preferredUmlautPlural(word, candidates, { contextText, startOffset, dialectCheck } = {}) {
  if (
    typeof word !== 'string' ||
    word.length > 80 ||
    !nounShape.test(word) ||
    !Array.isArray(candidates) ||
    typeof dialectCheck?.lesarten !== 'function' ||
    typeof dialectCheck?.valid !== 'function' ||
    typeof contextText !== 'string' ||
    !Number.isSafeInteger(startOffset) ||
    startOffset < 0 ||
    !contextText.startsWith(word, startOffset)
  )
    return null;
  const end = startOffset + word.length;
  if (/^[\p{L}\p{M}\p{N}_’'-]/u.test(contextText.slice(end, end + 2))) return null;
  const variants = candidates.filter((candidate) => umlautPosition(word, candidate) >= 0);
  if (!variants.length || dialectCheck.valid(word)) return null;
  const cases = agreedCases(contextText, startOffset, end, dialectCheck.lesarten);
  if (!cases.length) return null;
  let preferred = null;
  for (const candidate of new Set(variants)) {
    if (!dialectCheck.valid(candidate)) continue;
    const head = dialectCheck.compoundHead?.(candidate);
    // Number belongs to the last component. A missing umlaut in a modifier is unrelated to number agreement.
    if (!head || head.length >= candidate.length || umlautPosition(word, candidate) < candidate.length - head.length)
      continue;
    if (!hasPluralReading(capitalized(head), cases, dialectCheck)) continue;
    if (preferred !== null) return null;
    preferred = candidate;
  }
  if (preferred === null) return null;
  for (const candidate of candidates) {
    if (candidate === preferred) break;
    if (alreadyAgrees(candidate, cases, dialectCheck)) return null;
  }
  return preferred;
}
