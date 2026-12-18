// The gesture lexicon (package M2-G, version `gesture-1`): the inventory of the construct "gesture" that the cluster area
// "gestures" counts. Own data, written for this analysis from the definition below; nothing is taken over from a thesaurus,
// a corpus or the internet (decision G27). The list is checked as a whole before acceptance; a change of an entry, a part or a
// link gets a new version (`gesture-2`), never a silent edit, and the key of an entry never changes (see "Keys").
//
// Definition of the construct. A gesture is a bodily act that a narrator names to show what a person does while the story
// goes on: a nod, a shrug, a raised eyebrow, folded arms, a sigh, a glance away. The lexicon lists the base forms (lemmas) of
// the verbs that name such an act. An entry is one of two kinds:
//   - alone:  the verb names the gesture by itself ("nicken", "lächeln", "seufzen"). The person is not named in the entry.
//   - pair:   the verb names the gesture only together with a body part ("den Kopf schütteln", "mit den Schultern zucken").
//             The same verb with another object is not a gesture ("einen Blitz zucken lassen" has no body part, "die Last
//             auf die Schultern heben" has the part behind a preposition that the entry does not allow). A verb with an alone
//             entry has no pair entries, so one word never counts twice.
//   A verb can have a meaning that is no gesture when a separable particle ends its segment: "nickte ... ein" is falling asleep, not a
//   nod ("ein paar Mal" is no particle: it does not end the segment). The entry lists such particles (`apart`); with one of them the verb
//   does not count. A written entry is a verb, or `[verb, ...particles]` for an alone entry.
// The body part may be a part of the body or a bodily expression the verb acts on ("Atem", "Luft"). A pair is found when verb
// and part stand in the same clause, the part is not governed by a preposition other than the links of the entry, and the
// clause has no negation (`gesture-detect.mjs`). Everything that is no gesture by construction is left out: speaking
// ("sagen", "flüstern", the verbs of saying have their own area), perception ("sehen", "hören"), bodily states
// ("erröten", "zittern") and movement through space ("gehen", "laufen"). The perception filter named in the idea paper
// (EX-W05) is not part of the categories of this guide and not part of `gesture-1`.
//
// Categories (the seven of the guide): head, face, gaze, hands, shoulders, breath, posture.
//
// Keys. The key of an entry is its stable identity in the exceptions of the author (`clusterKeyOf('gesture', key, ...)`): the
// folded base form of the verb for an alone entry ("nicken"), the folded first lemma of the part and the verb for a pair
// ("kopf schütteln"). It does not depend on the order of this list.
//
// Lemma spellings. The parts list the spellings of the base form that the language core delivers for the forms of the noun,
// folded. The core knows some plurals as a lemma of their own ("Schultern" reads as "Schulter" or "Schultern"); a part
// accepts a reading only when every candidate of it is a spelling of this one part. A form that the core does not know has no
// reading and is never counted (no guessing): this is a gap of the core data, not of the lexicon.
//
// Links. How the part may stand: 'object' = as subject or object, no preposition before it ("Er schüttelte den Kopf.",
// "Seine Schultern zuckten."); a preposition form (folded) = introduced by exactly that preposition ("mit den Schultern zucken").

export const GESTURE_LEXICON_VERSION = 'gesture-1';

export const GESTURE_CATEGORIES = Object.freeze(['head', 'face', 'gaze', 'hands', 'shoulders', 'breath', 'posture']);

/** Parts: id and the spellings of the base form (folded) that count for it. */
export const GESTURE_PARTS = Object.freeze({
  kopf: ['kopf'],
  haar: ['haar'],
  gesicht: ['gesicht'],
  stirn: ['stirn'],
  augenbraue: ['augenbraue', 'augenbrauen', 'braue', 'brauen'],
  nase: ['nase'],
  lippe: ['lippe', 'lippen'],
  mund: ['mund'],
  mundwinkel: ['mundwinkel'],
  lid: ['lid', 'augenlid'],
  kinn: ['kinn'],
  zahn: ['zahn', 'zähne'],
  auge: ['auge', 'augen'],
  blick: ['blick'],
  hand: ['hand', 'hände'],
  faust: ['faust', 'fäuste'],
  finger: ['finger', 'fingern'],
  daumen: ['daumen'],
  arm: ['arm', 'arme'],
  schulter: ['schulter', 'schultern'],
  achsel: ['achsel', 'achseln'],
  atem: ['atem'],
  luft: ['luft'],
  fuß: ['fuß', 'füße'],
  bein: ['bein', 'beine'],
  knie: ['knie'],
  oberkörper: ['oberkörper'],
});

const OBJECT = 'object';

/**
 * Verbs that form the perfect with "sein" ("ist gesunken"); every other verb of the lexicon forms it with "haben" ("hat genickt"). The perfect
 * counts only with the auxiliary of its verb: "sein" with another verb is a state ("Sein Kopf war gesenkt"), no act.
 */
const SEIN_VERBS = new Set(['sinken', 'sacken', 'wandern', 'schweifen', 'stocken']);

/**
 * The entries by category. `alone`: verbs that are a gesture by themselves. `pairs`: part id -> verbs; a verb is a string (the
 * link is 'object') or an array `[verb, ...links]` with the links that are allowed instead.
 */
const SOURCE = {
  // Head: the nod, and the head or the hair moved (shaken, raised, lowered, tilted, turned, thrown back, supported).
  head: {
    alone: [['nicken', 'ein', 'weg']],
    pairs: {
      kopf: [
        'schütteln',
        'heben',
        'senken',
        'neigen',
        'wenden',
        'drehen',
        'wiegen',
        'werfen',
        'stützen',
        'legen',
        'sinken',
      ],
      haar: ['raufen'],
    },
  },
  // Face: smiles and winks, brows, forehead, nose, lips, mouth, chin and the face itself.
  face: {
    alone: ['lächeln', 'schmunzeln', 'grinsen', 'zwinkern'],
    pairs: {
      augenbraue: ['heben', 'ziehen', 'runzeln', 'wölben'],
      stirn: ['runzeln', 'kräuseln', 'legen'],
      nase: ['rümpfen', 'runzeln', 'kräuseln'],
      lippe: [['beißen', OBJECT, 'auf'], 'schürzen', 'kräuseln', 'pressen', 'spitzen', 'verziehen'],
      mund: ['verziehen', 'spitzen'],
      mundwinkel: ['zucken', 'heben', 'verziehen'],
      lid: ['zucken', 'flattern'],
      kinn: ['heben', 'recken', 'senken'],
      gesicht: ['verziehen', 'wenden', 'verbergen'],
      zahn: [['knirschen', OBJECT, 'mit']],
    },
  },
  // Gaze: blinking, the glance (lowered, raised, turned away, wandering) and the eyes (closed, rolled, narrowed).
  gaze: {
    alone: ['blinzeln'],
    pairs: {
      blick: ['senken', 'heben', 'wenden', 'richten', 'schweifen', 'wandern', 'erwidern'],
      auge: [
        'schließen',
        'verdrehen',
        ['rollen', OBJECT, 'mit'],
        'reißen',
        'kneifen',
        'verengen',
        'weiten',
        'senken',
        'heben',
      ],
    },
  },
  // Hands: waving, hands, fists, fingers, thumbs and arms (raised, folded, clenched, crossed, stretched out).
  hands: {
    alone: ['winken'],
    pairs: {
      hand: [
        'heben',
        'senken',
        'schütteln',
        'strecken',
        'legen',
        'ballen',
        'falten',
        'verschränken',
        'reiben',
        'ringen',
        'stützen',
        'vergraben',
        'stemmen',
        'zucken',
        'schlagen',
        ['klatschen', 'in'],
      ],
      faust: ['ballen', 'heben', 'recken', 'schütteln'],
      finger: [
        ['trommeln', 'mit'],
        ['schnippen', OBJECT, 'mit'],
        ['deuten', 'mit'],
        'verschränken',
        'knacken',
        'heben',
      ],
      daumen: ['heben', 'senken'],
      arm: ['verschränken', 'kreuzen', 'heben', 'senken', 'breiten', 'strecken', 'schlingen', 'reißen', 'recken'],
    },
  },
  // Shoulders: the shrug and the shoulders raised, lowered, squared or sagging.
  shoulders: {
    alone: [],
    pairs: {
      schulter: [
        ['zucken', OBJECT, 'mit'],
        'heben',
        'senken',
        'straffen',
        'hängen',
        'sacken',
        'sinken',
        'ziehen',
        'rollen',
        'kreisen',
      ],
      achsel: [['zucken', OBJECT, 'mit']],
    },
  },
  // Breath: sighing, groaning, yawning, clearing the throat; breath and air held, drawn in or let out.
  breath: {
    alone: ['seufzen', 'stöhnen', 'gähnen', 'räuspern'],
    pairs: {
      atem: ['halten', 'holen', 'stocken', 'stoßen'],
      luft: ['holen', 'halten', 'saugen', 'stoßen'],
    },
  },
  // Posture: feet, legs, knees and upper body (scraping, stamping, crossing, bending).
  posture: {
    alone: [],
    pairs: {
      fuß: [
        ['scharren', 'mit'],
        ['stampfen', 'mit'],
        ['wippen', 'mit'],
        ['trampeln', 'mit'],
        ['tippen', 'mit'],
      ],
      bein: ['kreuzen', 'schlagen', 'strecken', ['wippen', 'mit']],
      knie: ['beugen'],
      oberkörper: ['beugen', 'richten', 'neigen'],
    },
  },
};

/**
 * One entry of the lexicon.
 * @typedef {Object} GestureEntry
 * @property {string} key       stable identity (see "Keys")
 * @property {string} category  one of GESTURE_CATEGORIES
 * @property {string} verb      base form of the verb, folded
 * @property {string|null} part id of the part (a key of GESTURE_PARTS), null for an alone entry
 * @property {readonly string[]} links  'object' and/or folded prepositions that may introduce the part (alone: empty)
 * @property {readonly string[]} apart  folded separable particles that give the verb another meaning when they end its segment
 * @property {'haben'|'sein'} aux  the auxiliary of the perfect (see SEIN_VERBS)
 */

const auxOf = (verb) => (SEIN_VERBS.has(verb) ? 'sein' : 'haben');

function entriesOf(source) {
  const entries = [];
  for (const [category, { alone, pairs }] of Object.entries(source)) {
    for (const item of alone) {
      const [verb, ...apart] = Array.isArray(item) ? item : [item];
      entries.push({ key: verb, category, verb, part: null, links: [], apart, aux: auxOf(verb) });
    }
    for (const [part, verbs] of Object.entries(pairs)) {
      for (const item of verbs) {
        const [verb, ...links] = Array.isArray(item) ? item : [item];
        const key = `${GESTURE_PARTS[part][0]} ${verb}`;
        entries.push({
          key,
          category,
          verb,
          part,
          links: links.length > 0 ? links : [OBJECT],
          apart: [],
          aux: auxOf(verb),
        });
      }
    }
  }
  return entries.map((entry) =>
    Object.freeze({ ...entry, links: Object.freeze(entry.links), apart: Object.freeze(entry.apart) })
  );
}

/** All entries, alone entries before pairs within a category, in the order of the source. */
export const GESTURE_ENTRIES = Object.freeze(entriesOf(SOURCE));

/** The entries by key (keys are unique; a test keeps them so). */
export const GESTURE_BY_KEY = new Map(GESTURE_ENTRIES.map((entry) => [entry.key, entry]));
