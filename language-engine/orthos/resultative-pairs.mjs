/**
 * Evidence for the variant spelling "adjective + infinitive" (RW 2024 § 34 (2.1)): one entry per pair that the rules themselves list as a double
 * spelling ("fein mahlen / feinmahlen"). Length and word class of the first part do not make a resultative (§ 34 (2.3): "laut lachen", "gut essen"
 * stay apart), so a pair is accepted only when it is listed here. Nothing is derived from cross products of adjective and verb classes.
 *
 * Source of every entry: Amtliches Regelwerk der deutschen Rechtschreibung 2024 (Rat für deutsche Rechtschreibung), Wörterverzeichnis and § 34 (2.1) /
 * (2.2), https://www.rechtschreibrat.com/DOX/RfdR_Amtliches-Regelwerk_2024.pdf, retrieved 2026-11-02, SHA-256
 * 329d42ee861ca41067c5103628950cd7f06f8672219f233c5a40d06fb00e8559; extracted as pattern "x y / xy" (see tests/fixtures/w7-fa/rw2024-double-spellings.tsv).
 * Extending the list needs a further entry of the rules or of the reviewed lexicon data, never a word chosen to make a text pass.
 * @type {ReadonlyArray<readonly [adjective: string, infinitive: string]>}
 */
export const RESULTATIVE_PAIRS = Object.freeze([
  ['blank', 'putzen'],
  ['glatt', 'hobeln'],
  ['klein', 'schneiden'],
  ['kalt', 'stellen'],
  ['kaputt', 'machen'],
  ['leer', 'essen'],
  ['arm', 'machen'],
  ['bekannt', 'werden'],
  ['blank', 'liegen'],
  ['breit', 'schlagen'],
  ['breit', 'treten'],
  ['dicht', 'machen'],
  ['fein', 'mahlen'],
  ['flach', 'halten'],
  ['frei', 'geben'],
  ['frei', 'haben'],
  ['frisch', 'machen'],
  ['gar', 'kochen'],
  ['gerade', 'biegen'],
  ['gerade', 'richten'],
  ['gerade', 'stellen'],
  ['gesund', 'machen'],
  ['gesund', 'pflegen'],
  ['glatt', 'streichen'],
  ['grob', 'mahlen'],
  ['gut', 'gehen'],
  ['hoch', 'achten'],
  ['kahl', 'fressen'],
  ['kahl', 'scheren'],
  ['klein', 'mahlen'],
  ['krank', 'machen'],
  ['kurz', 'machen'],
  ['kurz', 'schneiden'],
  ['leck', 'schlagen'],
  ['lieb', 'haben'],
  ['locker', 'machen'],
  ['matt', 'setzen'],
  ['plan', 'schleifen'],
  ['rot', 'weinen'],
  ['sauber', 'machen'],
  ['schief', 'treten'],
  ['schlecht', 'gehen'],
  ['schlecht', 'stehen'],
  ['schlank', 'machen'],
  ['still', 'sitzen'],
  ['straff', 'ziehen'],
  ['wahr', 'machen'],
  ['warm', 'stellen'],
  ['weich', 'werden'],
  ['wund', 'laufen'],
  ['wund', 'liegen'],
]);

const PAIR_KEYS = new Set(RESULTATIVE_PAIRS.map(([adjective, infinitive]) => `${adjective} ${infinitive}`));

/**
 * True when the rules list the lower case pair as a double spelling. A zu-infinitive written together ("fein|zu|mahlen") counts as its infinitive.
 * @param {string} adjective @param {string} infinitive
 */
export function isResultativePair(adjective, infinitive) {
  if (PAIR_KEYS.has(`${adjective} ${infinitive}`)) return true;
  return infinitive.startsWith('zu') && PAIR_KEYS.has(`${adjective} ${infinitive.slice(2)}`);
}
