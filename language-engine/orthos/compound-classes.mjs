/**
 * Closed grammatical classes for the lower case compound variants (see variantFirstPart in compound.mjs): separable verb particles (RW 2024 § 34 (1))
 * and degree words before an adjective (§ 36 (1.5), (2.2)). Adjective + infinitive pairs are data, see resultative-pairs.mjs.
 */

/**
 * Separable verb particles (directional and local adverbs) that form a particle verb with any verb: "heraus|lachen", "hin|auf|sehen", "fort|wandeln",
 * "her|zu|reiten" (RW 2024 § 34 (1): the particle and the verb are written together). This is a closed grammatical class, so the pairing needs no
 * further licence, unlike an adjective that must name a result (see RESULTATIVE_PAIRS). "weiter" and "wieder" are left out on purpose: they also stand
 * apart as ordinary adverbs ("weiter zu nehmen"), so a solid spelling is not safe without a dictionary entry.
 */
export const VERB_PARTICLE_ADVERBS = new Set([
  ...[
    'ab',
    'an',
    'auf',
    'aus',
    'bei',
    'dar',
    'ein',
    'empor',
    'entgegen',
    'fort',
    'mit',
    'nach',
    'nieder',
    'um',
    'umher',
    'vor',
  ],
  ...[
    'voran',
    'voraus',
    'vorbei',
    'vorüber',
    'weg',

    'zurück',
    'zusammen',
    'her',
    'heran',
    'herauf',
    'heraus',
  ],
  ...[
    'herbei',
    'herein',
    'herum',
    'herunter',
    'hervor',
    'herab',
    'herüber',
    'hin',
    'hinab',
    'hinauf',
    'hinaus',
    'hinein',
    'hinunter',
  ],
  ...[
    'hinweg',
    'hinzu',
    'hinüber',
    'daher',
    'dahin',
    'davon',
    'dazu',
    'drauf',
    'drin',
    'drum',
    'rauf',
    'raus',
    'rein',
    'rum',
    'runter',
    'rüber',
  ],
]);

/** @param {string} particle lower case first part */
export function isVerbParticle(particle) {
  return VERB_PARTICLE_ADVERBS.has(particle);
}

/**
 * First parts that strengthen or weaken the meaning of a following adjective (RW 2024 § 36 (1.5) and (2.2)): "bitter|kalt", "dunkel|rot", "extra|breit",
 * "früh|reif", "super|schlau", "ultra|leicht", "voll|automatisch" and the graduating "schwer|krank", "eng|verwandt". The rules extend the series to
 * comparable bildungen ("hoch|wichtig", "halb|kahl", "tief|ernst"). Such a first part and an adjective are written together; an adverb of degree
 * ("sehr", "besonders", "höchst"), an extended or compared first part and a negation stay apart (§ 36 E4).
 */
export const DEGREE_FIRST_PARTS = new Set([
  ...['bitter', 'dunkel', 'extra', 'früh', 'super', 'ultra', 'voll', 'schwer', 'eng'],
  ...['hoch', 'halb', 'tief'],
]);

/** @param {string} first lower case first part */
export function isDegreeFirstPart(first) {
  return DEGREE_FIRST_PARTS.has(first);
}
