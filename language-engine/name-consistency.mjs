// Draftbound name consistency (W6-N1): finds invented names that are probably written in several ways across a project.
//
// PURE module: no fs, no Node-only APIs, no I/O. The caller supplies the documents, the registered lexicon words and an
// isValidWord(word, region) callback (for example backed by Draftbound Orthos: verdict !== 'error').
//
// Model in short:
//   1. Candidates: tokens that are not known German (isValidWord false for the word and for its inflection stems), that are
//      written in Latin script, and that look like names: initial capital, apostrophe, or a non-German diacritic (Mírandel).
//      ALL-CAPS tokens and tokens of fewer than three letters are skipped. Registered world, project and personal words are
//      always nodes; they are the canonical side.
//   2. Key ("fold"): NFD without combining marks, apostrophes and hyphens removed, lower case ("Ka'run" -> "karun").
//      The original spelling ("raw") is kept for output and replacements.
//   3. Edges between two forms, only when their first letters agree:
//        - equal fold, different raw: diacritic or apostrophe variant (no length threshold); case-only pairs are not linked;
//        - one fold is the other plus an inflection ending (Goldheim / Goldheims): not a variant;
//        - two inflections of one name with a stem of six letters or more (Goldheims / Goldheimer): not linked;
//        - otherwise Damerau-Levenshtein (optimal string alignment) distance d with 1 <= d <= T, where T depends on the
//          LONGER spelling: 0 below five letters, 1 for five to eight, 2 for nine and more.
//      Two registered forms are never linked (deliberate different names such as Mara and Marla); approved pairs are
//      never linked.
//   4. Canonical per form, in this order: a DIRECT registered neighbour (world > project > personal, then the closest
//      spelling); else a DIRECT neighbour that is at least dominantRatio (3) times as frequent and has at least 3 occurrences
//      (Thalandor -> Thalindor, not to the group's top form); else 'uneinheitlich' without replacement, when the less
//      frequent side of an unresolved pair has at least 2 occurrences (on a tie both sides are reported).
//      Two unregistered forms that both occur directly behind an article or other determiner at least once ("der Bua", "die Buam")
//      behave as common or dialect nouns (singular and plural), not as names: they are never linked (QG2). A registered form
//      (world, project, personal word) is never affected, so a typo of a registered name is still found.
//   5. Severity: 'suggestion' (hint, not a red error) for every form with a canonical; 'info' for unresolved forms when both
//      sides are frequent (>= 5 each, ratio < 3); unresolved forms otherwise use uneinheitlichSeverity ('suggestion').
// Output issues use the engine's raw issue shape (ruleId DB-NAME-0001, category CONSISTENCY, one issue per occurrence of the
// minority form, safety REVIEW_REQUIRED) with documentId and the minority spelling in 'expected', so the caller can route
// them to the right scene and the engine can drop stale ones. Groups summarise every variant with counts and documents.

export const NAME_RULE_ID = 'DB-NAME-0001';
export const NAME_CATEGORY = 'CONSISTENCY';
export const NAME_SAFETY = 'REVIEW_REQUIRED';
export const NAME_ENGINE_REVISION = 'name-consistency-3';

const DEFAULTS = Object.freeze({
  region: 'de-AT',
  regions: null, // default: [region]
  dominantMinCount: 3, // canonical form needs at least this many occurrences ...
  dominantRatio: 3, // ... and at least this ratio to the next form
  minUneinheitlichCount: 2, // without canonical: both forms need at least this many occurrences to be reported
  bothFrequentMin: 5, // both forms this frequent without canonical: 'info' only
  uneinheitlichSeverity: 'suggestion', // severity of forms without canonical (set 'info' to keep them out of inline hints)
  maxIssues: 2000,
  approvedPairs: null, // [[a, b], ...] or [{a, b}] of raw or fold spellings; pairs are never linked
});

// German inflection endings that can follow a name (fold form, lower case, without apostrophes).
// The longest matching ending is used; the remaining stem must keep at least MIN_STEM letters.
const SUFFIXES = Object.freeze(['ern', 'innen', 'em', 'en', 'er', 'es', 'in', 's', 'n', 'e']);
const MIN_STEM = 4;

// Articles and other determiners (lower case) that stand directly before a common noun, with the contractions of preposition and article.
// A name is usually written without them; a form that occurs behind one is evidence of a common noun (QG2).
const DETERMINERS = new Set([
  'der',
  'die',
  'das',
  'den',
  'dem',
  'des',
  'ein',
  'eine',
  'einen',
  'einem',
  'einer',
  'eines',
  'kein',
  'keine',
  'keinen',
  'keinem',
  'keiner',
  'keines',
  'mein',
  'meine',
  'meinen',
  'meinem',
  'meiner',
  'meines',
  'dein',
  'deine',
  'deinen',
  'deinem',
  'deiner',
  'deines',
  'sein',
  'seine',
  'seinen',
  'seinem',
  'seiner',
  'seines',
  'ihr',
  'ihre',
  'ihren',
  'ihrem',
  'ihrer',
  'ihres',
  'unser',
  'unsere',
  'unseren',
  'unserem',
  'unserer',
  'unseres',
  'euer',
  'eure',
  'euren',
  'eurem',
  'eurer',
  'eures',
  'dieser',
  'diese',
  'dieses',
  'diesen',
  'diesem',
  'jener',
  'jene',
  'jenes',
  'jenen',
  'jenem',
  'jeder',
  'jede',
  'jedes',
  'jeden',
  'jedem',
  'mancher',
  'manche',
  'manches',
  'manchen',
  'manchem',
  'solcher',
  'solche',
  'solches',
  'solchen',
  'solchem',
  'welcher',
  'welche',
  'welches',
  'welchen',
  'welchem',
  'alle',
  'aller',
  'allen',
  'im',
  'am',
  'zum',
  'zur',
  'vom',
  'beim',
  'ins',
  'ans',
  'aufs',
  'fürs',
  'ums',
]);
const DETERMINER_GAP_RX = /^[ \t ]+$/u;

const TOKEN_RX = /[\p{L}\p{M}]+(?:[’'\-][\p{L}\p{M}]+)*/gu;
const HYPHEN_OR_APOS_RX = /[’'\-]/gu;
const MARKS_RX = /\p{M}+/gu;
const UMLAUT_MARK = '\u0308';
const LATIN_NAME_RX = /^[\p{Script=Latin}\p{M}’'\-]+$/u;
const PLAIN_LOWER_RX = /^[a-z]+$/;

// ---------- text helpers ----------

/** Same tokenisation as the engine's tokenizeWords (letters with inner apostrophes or hyphens); returns UTF-16 offsets. */
export function tokenizeNames(text) {
  const out = [];
  for (const match of String(text).matchAll(TOKEN_RX)) {
    out.push({ raw: match[0], startOffset: match.index, endOffset: match.index + match[0].length });
  }
  return out;
}

/** Comparison key: NFD without marks, apostrophes and hyphens removed, lower case. */
export function foldName(raw) {
  return String(raw).normalize('NFD').replace(MARKS_RX, '').replace(HYPHEN_OR_APOS_RX, '').toLowerCase();
}

function letterCount(fold) {
  return [...fold].length;
}

function hasForeignDiacritic(raw) {
  // A combining mark other than the umlaut diaeresis (é, í, â, ...) marks a foreign or invented spelling.
  const decomposed = String(raw).normalize('NFD');
  for (const ch of decomposed) {
    if (/\p{M}/u.test(ch) && ch !== UMLAUT_MARK) return true;
  }
  return false;
}

// Comparison key that keeps the case: only diacritics, apostrophes and hyphens are removed.
function caseKeepingFold(raw) {
  return String(raw).normalize('NFD').replace(MARKS_RX, '').replace(HYPHEN_OR_APOS_RX, '');
}

function isAllCaps(raw) {
  const letters = String(raw).replace(HYPHEN_OR_APOS_RX, '');
  return letters.length >= 2 && letters === letters.toUpperCase() && letters !== letters.toLowerCase();
}

/** Optimal string alignment distance (Damerau with adjacent transpositions), early exit above cutoff. */
export function damerauDistance(left, right, cutoff = Infinity) {
  const a = [...left],
    b = [...right];
  const n = a.length,
    m = b.length;
  if (Math.abs(n - m) > cutoff) return cutoff + 1;
  if (n === 0) return m;
  if (m === 0) return n;
  let prev2 = null;
  let prev = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1);
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        value = Math.min(value, prev2[j - 2] + 1);
      }
      cur[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > cutoff) return cutoff + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[m];
}

/** Allowed distance between two fold keys: depends on the longer key (names of 5-8 letters: 1; 9 and more: 2). */
export function distanceThreshold(lengthA, lengthB) {
  const longer = Math.max(lengthA, lengthB);
  if (longer < 5) return 0;
  if (longer <= 8) return 1;
  return 2;
}

/** Inflection suffix split of a fold key: { stem, suffix } or null. */
export function splitInflection(fold) {
  for (const suffix of SUFFIXES) {
    if (fold.length - suffix.length >= MIN_STEM && fold.endsWith(suffix)) {
      return { stem: fold.slice(0, fold.length - suffix.length), suffix };
    }
  }
  return null;
}

// Two different inflections of one name (Goldheims / Goldheimer): same stem, different ending. They are not linked.
// Only for stems of 6 letters and more: with a short stem the ending may be the typo itself (Pyrrhin / Pyrrhen).
const FAMILY_MIN_STEM = 6;
function sameFamily(a, b) {
  return Boolean(a && b && a.stem === b.stem && a.stem.length >= FAMILY_MIN_STEM);
}

function isInflectionPair(foldA, foldB) {
  const [short, long] = foldA.length <= foldB.length ? [foldA, foldB] : [foldB, foldA];
  if (long.length <= short.length || !long.startsWith(short)) return false;
  return SUFFIXES.includes(long.slice(short.length)) && short.length >= MIN_STEM;
}

function fnv(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

// ---------- registered words ----------

const TIER = Object.freeze({ world: 3, project: 2, personal: 1 });

function singleTokenPhrases(values) {
  const out = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const phrase = value.normalize('NFC').trim();
    if (!phrase) continue;
    const tokens = tokenizeNames(phrase);
    if (tokens.length === 1 && tokens[0].raw === phrase) out.push(phrase);
  }
  return out;
}

function phrasesOf(item, keys) {
  if (typeof item === 'string') return [item];
  if (!item || typeof item !== 'object') return [];
  const out = [];
  for (const key of keys) {
    const value = item[key];
    if (typeof value === 'string') out.push(...value.split(/[;,\r\n]+/u));
    else if (Array.isArray(value))
      out.push(...value.flatMap((entry) => (typeof entry === 'string' ? entry.split(/[;,\r\n]+/u) : [])));
  }
  return out.map((value) => value.trim()).filter(Boolean);
}

/** Registered single-word forms per tier. Accepts { world, projectWords, personalWords } or a plain array (project tier). */
export function collectRegistered(knownWords) {
  const registered = new Map(); // raw -> tier
  const add = (phrases, tier) => {
    for (const phrase of singleTokenPhrases(phrases)) {
      const current = registered.get(phrase) ?? 0;
      if (tier > current) registered.set(phrase, tier);
    }
  };
  if (Array.isArray(knownWords)) {
    add(
      knownWords.flatMap((item) => phrasesOf(item, ['word', 'value', 'title', 'name', 'forms', 'words'])),
      TIER.project
    );
    return registered;
  }
  if (!knownWords || typeof knownWords !== 'object') return registered;
  const world = Array.isArray(knownWords.world) ? knownWords.world : [];
  add(
    world.flatMap((item) => phrasesOf(item, ['title', 'name', 'aliases', 'tags', 'forms'])),
    TIER.world
  );
  const project = knownWords.projectWords ?? knownWords.project ?? [];
  add(
    (Array.isArray(project) ? project : [project]).flatMap((item) =>
      phrasesOf(item, ['word', 'value', 'title', 'name', 'forms', 'words'])
    ),
    TIER.project
  );
  const personal = knownWords.personalWords ?? knownWords.personal ?? [];
  add(
    (Array.isArray(personal) ? personal : [personal]).flatMap((item) =>
      phrasesOf(item, ['word', 'value', 'title', 'name', 'forms', 'words'])
    ),
    TIER.personal
  );
  return registered;
}

// ---------- main entry ----------

/**
 * Find probably inconsistent spellings of invented names across a whole project.
 * @param {{ documents: Array<{id?: string, text: string}>, knownWords?: object|string[], isValidWord: (word: string, region: string) => boolean, options?: object }} input
 * @returns {{ issues: object[], groups: object[], stats: object }}
 */
export function findNameVariants({ documents = [], knownWords = null, isValidWord = null, options = {} } = {}) {
  const started = performance.now();
  const opts = { ...DEFAULTS, ...(options ?? {}) };
  const regions = Array.isArray(opts.regions) && opts.regions.length ? opts.regions : [opts.region];
  const validator = typeof isValidWord === 'function' ? isValidWord : () => false;
  const validCache = new Map();

  const isKnownGerman = (raw) => {
    if (validCache.has(raw)) return validCache.get(raw);
    let valid = false;
    for (const region of regions)
      if (validator(raw, region)) {
        valid = true;
        break;
      }
    if (!valid) {
      const split = splitInflection(foldName(raw));
      if (split) {
        // Stems are compared in their raw spelling: strip the same number of trailing raw letters.
        const parts = splitRawSuffix(raw, split.suffix);
        if (parts)
          for (const region of regions)
            if (validator(parts.stem, region)) {
              valid = true;
              break;
            }
      }
    }
    validCache.set(raw, valid);
    return valid;
  };

  // 1. Tokens and occurrences
  let wordCount = 0;
  const occurrences = new Map(); // raw -> [{documentId, startOffset, endOffset}]
  documents.forEach((doc, index) => {
    const documentId = typeof doc?.id === 'string' ? doc.id : String(index);
    const text = String(doc?.text ?? '');
    const tokens = tokenizeNames(text);
    for (let t = 0; t < tokens.length; t++) {
      const token = tokens[t];
      wordCount++;
      const raw = token.raw;
      if (!looksLikeName(raw)) continue;
      let list = occurrences.get(raw);
      if (!list) {
        list = [];
        occurrences.set(raw, list);
      }
      const before = t > 0 ? tokens[t - 1] : null;
      const afterDeterminer =
        before !== null &&
        (DETERMINERS.has(before.raw.toLocaleLowerCase('de')) || isShortenedArticle(text, before)) &&
        DETERMINER_GAP_RX.test(text.slice(before.endOffset, token.startOffset));
      list.push({ documentId, startOffset: token.startOffset, endOffset: token.endOffset, afterDeterminer });
    }
  });

  // 2. Keep only unknown German forms as candidates; registered forms are always nodes
  const registered = collectRegistered(knownWords);
  const nodes = [];
  const byRaw = new Map();
  const addNode = (raw, tier) => {
    let node = byRaw.get(raw);
    if (!node) {
      const fold = foldName(raw);
      node = {
        raw,
        fold,
        letters: letterCount(fold),
        split: splitInflection(fold),
        tier,
        occ: [],
        index: nodes.length,
      };
      nodes.push(node);
      byRaw.set(raw, node);
    } else if (tier > node.tier) node.tier = tier;
    return node;
  };
  for (const [raw, tier] of registered) addNode(raw, tier);
  let candidateTokens = 0;
  for (const [raw, list] of occurrences) {
    const node = byRaw.get(raw);
    if (node && node.tier > 0) {
      node.occ = list;
      continue;
    }
    if (isKnownGerman(raw)) continue;
    candidateTokens++;
    const created = addNode(raw, 0);
    created.occ = list;
  }
  for (const node of nodes) if (!node.occ) node.occ = [];

  // 3. Buckets by first fold letter and length
  const buckets = new Map();
  for (const node of nodes) {
    if (node.letters < 2) continue;
    const key = [...node.fold][0];
    let byLength = buckets.get(key);
    if (!byLength) {
      byLength = new Map();
      buckets.set(key, byLength);
    }
    let list = byLength.get(node.letters);
    if (!list) {
      list = [];
      byLength.set(node.letters, list);
    }
    list.push(node);
  }

  const approved = approvedKeySet(opts.approvedPairs);

  // 4. Edges
  const parent = nodes.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const union = (a, b) => {
    const ra = find(a),
      rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const edges = [];
  let pairsCompared = 0;
  for (const node of nodes) {
    if (node.letters < 2) continue;
    const key = [...node.fold][0];
    const byLength = buckets.get(key);
    if (!byLength) continue;
    for (let len = node.letters - 2; len <= node.letters + 2; len++) {
      const list = byLength.get(len);
      if (!list) continue;
      for (const other of list) {
        if (other.index <= node.index) continue;
        if (node.tier > 0 && other.tier > 0) continue; // two registered forms: deliberate
        if (node.tier === 0 && other.tier === 0 && behavesAsCommonNoun(node) && behavesAsCommonNoun(other)) continue; // QG2: der Bua / die Buam
        if (other.raw === node.raw) continue;
        pairsCompared++;
        let kind = null;
        if (other.fold === node.fold)
          kind = caseKeepingFold(other.raw) === caseKeepingFold(node.raw) ? 'diacritic' : null;
        else if (isInflectionPair(node.fold, other.fold) || sameFamily(node.split, other.split)) kind = null;
        else {
          const threshold = distanceThreshold(node.letters, other.letters);
          if (threshold > 0 && damerauDistance(node.fold, other.fold, threshold) <= threshold) kind = 'typo';
        }
        if (!kind) continue;
        if (approved.has(pairKey(node.fold, other.fold))) continue;
        edges.push([node, other, kind]);
        union(node.index, other.index);
      }
    }
  }

  // 5. Groups (components) and canonical choice
  const components = new Map();
  for (const [a, b] of edges) {
    for (const node of [a, b]) {
      const root = find(node.index);
      let list = components.get(root);
      if (!list) {
        list = new Set();
        components.set(root, list);
      }
      list.add(node);
    }
  }

  const neighbours = new Map(); // node.index -> [node]
  for (const [a, b] of edges) {
    if (!neighbours.has(a.index)) neighbours.set(a.index, []);
    if (!neighbours.has(b.index)) neighbours.set(b.index, []);
    neighbours.get(a.index).push(b);
    neighbours.get(b.index).push(a);
  }

  const groups = [];
  const issues = [];
  let flaggedForms = 0;
  for (const members of components.values()) {
    const list = [...members];
    const textForms = list.filter((node) => node.occ.length > 0);
    if (textForms.length === 0) continue;
    const flagged = [];
    const canonicalFor = new Map();
    // Canonical per form (in this order):
    //  1. a DIRECT registered neighbour (world > project > personal, then the closest spelling);
    //  2. else a DIRECT neighbour with >= dominantMinCount occurrences that is at least dominantRatio times as frequent;
    //  3. else 'uneinheitlich' (no replacement) when the form is not clearly dominant over a direct neighbour that also has
    //     >= minUneinheitlichCount occurrences; both sides of such a pair are reported. A form never inherits a canonical
    //     from a form it is not linked to (no group-wide fallback), so chains of typos stay unresolved.
    for (const node of textForms) {
      if (node.tier > 0) continue;
      const direct = (neighbours.get(node.index) ?? []).filter((other) => other !== node);
      const registeredNeighbours = direct
        .filter((other) => other.tier > 0)
        .sort(
          (x, y) =>
            damerauDistance(node.fold, x.fold, 2) - damerauDistance(node.fold, y.fold, 2) ||
            y.tier - x.tier ||
            y.occ.length - x.occ.length ||
            x.raw.localeCompare(y.raw)
        );
      if (registeredNeighbours.length) {
        canonicalFor.set(node, registeredNeighbours[0]);
        flagged.push(node);
        continue;
      }
      const dominating = direct
        .filter(
          (other) =>
            other.tier === 0 &&
            other.occ.length >= opts.dominantMinCount &&
            other.occ.length >= opts.dominantRatio * node.occ.length
        )
        .sort(
          (x, y) =>
            damerauDistance(node.fold, x.fold, 2) - damerauDistance(node.fold, y.fold, 2) ||
            y.occ.length - x.occ.length ||
            x.raw.localeCompare(y.raw)
        );
      if (dominating.length) {
        canonicalFor.set(node, dominating[0]);
        flagged.push(node);
        continue;
      }
      if (node.occ.length < opts.minUneinheitlichCount) continue;
      // Only the less frequent side of an unresolved pair is reported; the more frequent side is reported when the counts tie.
      const contested = direct.some(
        (other) =>
          other.tier === 0 &&
          other.occ.length >= opts.minUneinheitlichCount &&
          other.occ.length >= node.occ.length &&
          node.occ.length < opts.dominantRatio * other.occ.length
      );
      if (contested) {
        canonicalFor.set(node, null);
        flagged.push(node);
      }
    }
    const hasRegistered = flagged.some((node) => canonicalFor.get(node)?.tier > 0);
    const hasDominant = flagged.some((node) => canonicalFor.get(node) && canonicalFor.get(node).tier === 0);
    const status = hasRegistered ? 'registered' : hasDominant ? 'dominant' : 'uneinheitlich';
    // A form that is only an inflection of its canonical form (Goldheims for Goldheim) is not a spelling variant.
    const reported = flagged.filter((node) => {
      const canonical = canonicalFor.get(node);
      if (!canonical) return true;
      return (
        canonical.raw !== node.raw &&
        !isInflectionPair(node.fold, canonical.fold) &&
        replacementFor(node, canonical) !== node.raw
      );
    });
    if (reported.length === 0) continue;
    flagged.length = 0;
    flagged.push(...reported);

    const variants = [];
    const canonicalNodes = new Set([...canonicalFor.values()].filter(Boolean));
    const groupRaws = list.map((node) => node.raw).sort();
    const groupId = `NG-${fnv(groupRaws.join('\u001f'))}`;
    for (const node of flagged) {
      const canonical = canonicalFor.get(node);
      const topForm = top(textForms);
      const bothFrequent =
        !canonical &&
        node.occ.length >= opts.bothFrequentMin &&
        topForm.occ.length >= opts.bothFrequentMin &&
        topForm.occ.length < opts.dominantRatio * node.occ.length;
      const severity = canonical ? 'suggestion' : bothFrequent ? 'info' : opts.uneinheitlichSeverity;
      const replacement = canonical ? replacementFor(node, canonical) : null;
      variants.push({
        form: node.raw,
        count: node.occ.length,
        registered: node.tier > 0 ? node.tier : 0,
        replacement,
        severity,
        documents: countByDocument(node.occ),
      });
      flaggedForms++;
      const otherForm =
        textForms
          .filter((other) => other !== node)
          .sort((x, y) => y.occ.length - x.occ.length || x.raw.localeCompare(y.raw))[0] ?? node;
      for (const occ of node.occ) {
        const message = canonical
          ? `Name vermutlich uneinheitlich geschrieben: „${node.raw}“ (${node.occ.length}×) – ${
              canonical.occ.length > 0
                ? `sonst „${canonical.raw}“ (${canonical.occ.length}×).`
                : `als Lexikoneintrag „${canonical.raw}“.`
            }`
          : `Name uneinheitlich geschrieben: „${node.raw}“ (${node.occ.length}×) – andere Schreibung „${otherForm.raw}“ (${otherForm.occ.length}×).`;
        issues.push({
          ruleId: NAME_RULE_ID,
          documentationId: NAME_RULE_ID,
          category: NAME_CATEGORY,
          severity,
          message,
          shortMessage: canonical ? `Vermutlich uneinheitlich: „${canonical.raw}“` : 'Uneinheitlich geschrieben',
          startOffset: occ.startOffset,
          endOffset: occ.endOffset,
          replacements: replacement && replacement !== node.raw ? [{ value: replacement }] : [],
          autoFixSafety: NAME_SAFETY,
          confidence: canonical ? (status === 'registered' ? 0.8 : 0.65) : 0.4,
          source: 'name-consistency',
          provider: 'draftbound',
          documentId: occ.documentId,
          expected: node.raw,
          groupId,
        });
      }
    }
    groups.push({
      id: groupId,
      status,
      canonical: status === 'uneinheitlich' ? null : pickCanonical(canonicalNodes),
      variants: [
        ...variants,
        ...list
          .filter((node) => !flagged.includes(node) && node.occ.length > 0)
          .map((node) => ({
            form: node.raw,
            count: node.occ.length,
            registered: node.tier,
            replacement: null,
            severity: null,
            documents: countByDocument(node.occ),
          })),
      ].sort((x, y) => y.count - x.count || x.form.localeCompare(y.form)),
    });
  }

  issues.sort(
    (x, y) => (x.documentId < y.documentId ? -1 : x.documentId > y.documentId ? 1 : 0) || x.startOffset - y.startOffset
  );
  const limited = issues.slice(0, opts.maxIssues);
  groups.sort(
    (x, y) =>
      y.variants.reduce((s, v) => s + v.count, 0) - x.variants.reduce((s, v) => s + v.count, 0) ||
      x.id.localeCompare(y.id)
  );
  return {
    issues: limited,
    groups,
    stats: {
      engineRevision: NAME_ENGINE_REVISION,
      documents: documents.length,
      words: wordCount,
      candidateTokens,
      nodes: nodes.length,
      registeredForms: registered.size,
      pairsCompared,
      edges: edges.length,
      groupsReported: groups.length,
      flaggedForms,
      issuesTotal: issues.length,
      issuesReturned: limited.length,
      ms: performance.now() - started,
    },
  };
}

// ---------- helpers used by findNameVariants ----------

// Shortened indefinite articles (QG3): "'n", "'ne", "'nen", "'nem", "'ner" with an apostrophe directly before them ("’n Dorfbub").
const SHORTENED_ARTICLES = new Set(['n', 'ne', 'nen', 'nem', 'ner']);
function isShortenedArticle(text, token) {
  return SHORTENED_ARTICLES.has(token.raw) && /[’'‘‚]/u.test(text[token.startOffset - 1] ?? '');
}

/** QG2: an unregistered form that occurs at least once directly behind a determiner behaves as a common or dialect noun. */
function behavesAsCommonNoun(node) {
  node.commonNoun ??= node.occ.some((occurrence) => occurrence.afterDeterminer === true);
  return node.commonNoun;
}

function top(nodes) {
  return nodes.reduce((best, node) => (!best || node.occ.length > best.occ.length ? node : best), null);
}

function pickCanonical(canonicalNodes) {
  // Registered canonicals come first (highest tier, then most occurrences); dominant canonicals are the top form.
  const ordered = [...canonicalNodes].sort(
    (x, y) => y.tier - x.tier || y.occ.length - x.occ.length || x.raw.localeCompare(y.raw)
  );
  const node = ordered[0];
  return node ? { form: node.raw, count: node.occ.length, registered: node.tier } : null;
}

function countByDocument(occ) {
  const counts = {};
  for (const item of occ) counts[item.documentId] = (counts[item.documentId] ?? 0) + 1;
  return counts;
}

function looksLikeName(raw) {
  // Fast path: plain lower-case ASCII words (the vast majority of tokens) are never name candidates.
  if (PLAIN_LOWER_RX.test(raw)) return false;
  if (isAllCaps(raw)) return false;
  if (raw.replace(HYPHEN_OR_APOS_RX, '').length < 3) return false;
  if (!LATIN_NAME_RX.test(raw)) return false;
  return /^\p{Lu}/u.test(raw) || /[’']/u.test(raw) || hasForeignDiacritic(raw);
}

// Split the raw spelling into stem and ending for a fold suffix ('s', 'en', ...). The apostrophe of a genitive
// ("Thalindra’s") belongs to the ending; apostrophes and hyphens inside the stem stay (Ka'run).
function splitRawSuffix(raw, suffix) {
  const letters = [...raw];
  let index = letters.length;
  let removed = 0;
  while (index > 0 && removed < suffix.length) {
    index--;
    if (/[’'-]/u.test(letters[index])) continue;
    removed++;
  }
  if (removed !== suffix.length) return null;
  if (suffix === 's' && index > 0 && /[’']/u.test(letters[index - 1])) index--;
  const stem = letters.slice(0, index).join('');
  if (!stem) return null;
  return { stem, ending: letters.slice(index).join('') };
}

function replacementFor(node, canonical) {
  // Keep the minority form's inflection ending when the stem agrees with the canonical form and the ending is not part
  // of the mistake: Goldhaims -> Goldheims, but Thalindre -> Thalindra (the 'e' is part of the typo).
  const split = splitInflection(node.fold);
  const canonicalSplit = splitInflection(canonical.fold);
  if (split && !canonicalSplit) {
    const dStem = damerauDistance(split.stem, canonical.fold, 2);
    const dFull = damerauDistance(node.fold, canonical.fold, 4);
    const stemThreshold = distanceThreshold(split.stem.length, canonical.letters);
    if (dStem <= stemThreshold && dFull > dStem) {
      const parts = splitRawSuffix(node.raw, split.suffix);
      if (parts) return `${canonical.raw}${parts.ending}`;
    }
  }
  return canonical.raw;
}

function pairKey(foldA, foldB) {
  return [foldA, foldB].sort().join('\u001f');
}

function approvedKeySet(pairs) {
  const set = new Set();
  if (!Array.isArray(pairs)) return set;
  for (const pair of pairs) {
    const a = Array.isArray(pair) ? pair[0] : pair?.a;
    const b = Array.isArray(pair) ? pair[1] : pair?.b;
    if (typeof a === 'string' && typeof b === 'string') set.add(pairKey(foldName(a), foldName(b)));
  }
  return set;
}
