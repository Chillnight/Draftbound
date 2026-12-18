// Participles of the verbs of saying and the verbs that need a tight reading (package M3-0b, rework 8). Built from the tables of
// `speech-verbs.mjs`; only the reader of whole tags uses it (`dialog-tag-verbs.mjs`). `SPEECH_VERB_FORMS` is not touched.

import { INQUIT_WEAK_STEMS, WEAK_PAIRS, WEAK_STEMS, formsOf } from './speech-verbs.mjs';

// Perfect and past perfect, and the verbs that need a tight reading (package M3-0b, rework 8). Version of the class: `speech-verbs-6`.
//
// A tag in the perfect or the past perfect has the form: auxiliary (haben or sein, present or past), the subject, and the participle of
// a verb of saying at the end of the tag: "„Ja“, hatte Anna gesagt." "„Nein“, hat er geantwortet." "Anna hatte gefragt: „…“". The
// participles are made from the tables above by the rules of the German participle, not collected from sentences:
//   - a weak verb takes "ge-" and "-t" ("-et" behind t or d): sagen, gesagt; antworten, geantwortet;
//   - a verb with an inseparable prefix (be-, er-, ver-, ent-, emp-, zer-, ge-, miss-, wieder-) or ending in -ieren takes no "ge-":
//     erwidern, erwidert; verkünden, verkündet; protestieren, protestiert;
//   - a separable pair has the particle in front of the participle, in one word: feststellen, festgestellt; zugeben, zugegeben;
//   - the strong and irregular verbs are listed in full: rufen, gerufen; sprechen, gesprochen; bitten, gebeten.
// The auxiliaries are the forms of the third person of haben and sein. The reader takes a participle only at the end of the tag, with
// nothing but the subject, an addressee and at most two words of manner in between (the same locks as for the past tense).

export const SPEECH_PARTICIPLES_VERSION = 'participles-1';

/** Finite forms of the auxiliaries of the perfect and the past perfect, third person. */
export const PERFECT_AUXILIARIES = Object.freeze(
  new Set(['hat', 'hatte', 'hatten', 'haben', 'ist', 'war', 'waren', 'sind'])
);

const NO_GE_PREFIX = /^(?:be|er|ver|ent|emp|zer|ge|miss|wieder)/u;

/** The participle of a weak verb by its stem: "sag" gives "gesagt", "bericht" gives "berichtet", "protestier" gives "protestiert". */
function weakParticiple(stem) {
  const ending = /[td]$/u.test(stem) ? 'et' : 't';
  const word = stem.endsWith('e') && ending === 't' ? `${stem}t` : `${stem}${ending}`;
  return NO_GE_PREFIX.test(stem) || /ier$/u.test(stem) || stem === 'prophezei' ? word : `ge${word}`;
}

/** The participles of the strong and irregular verbs and of the separable pairs of the tables above, in full. */
const IRREGULAR_PARTICIPLES = [
  'gerufen',
  'geschrien',
  'gebeten',
  'gesprochen',
  'befohlen',
  'gestanden',
  'widersprochen',
  'geraten',
  'empfohlen',
  'geschworen',
  'beschworen',
  'bestritten',
  'gestritten',
  'verraten',
  // separable pairs: the particle in front of the participle
  'zugegeben',
  'zurückgegeben',
  'bekanntgegeben',
  'vorgegeben',
  'wiedergegeben',
  'eingeworfen',
  'dazwischengeworfen',
  'zurückgeworfen',
  'hingeworfen',
  'entgegengeworfen',
  'fortgefahren',
  'aufgefahren',
  'dazwischengefahren',
  'nachgeschoben',
  'hervorgestoßen',
  'hervorgebracht',
  'vorgebracht',
  'herausgebracht',
  'vorgetragen',
  'angehoben',
  'hervorgehoben',
  'angeschlossen',
  'zurückgeschossen',
  'eingefallen',
  'entgegengehalten',
  'eingewandt',
  'eingewendet',
  'hingewiesen',
  'zurückgewiesen',
  'abgewiesen',
  'vorgeschlagen',
  'hinzugefügt',
  'angefügt',
  'beigefügt',
];

/**
 * Participles of the verbs of saying (version `participles-1`): the weak verbs of the first table and of `INQUIT_VERB_FORMS`, the weak
 * separable pairs with their particle in front, and the irregular verbs in full.
 * @type {ReadonlySet<string>}
 */
export const SPEECH_PARTICIPLES = Object.freeze(
  new Set([
    ...WEAK_STEMS.map(weakParticiple),
    ...INQUIT_WEAK_STEMS.map(weakParticiple),
    ...WEAK_PAIRS.flatMap(([stem, particles]) => particles.map((particle) => `${particle}${weakParticiple(stem)}`)),
    ...IRREGULAR_PARTICIPLES,
  ])
);

/**
 * Verbs of saying that are also common verbs with an accusative object, and are therefore read tightly: only directly at the speech and
 * with nothing but the subject, an addressee and words of manner behind them ("„Nein“, versetzte Anna." is a tag, "„Nein“, versetzte Anna
 * ihm einen Schlag." is none). "versetzen" is in the first table as a verb of saying (and counted by `dialog-tag-2`); the reader reads it
 * here tightly. "schließen" in the sense of concluding ("„…“, schloss Anna") is only read in this way.
 * @type {ReadonlySet<string>}
 */
export const SPEECH_VERBS_STRICT = Object.freeze(new Set([...formsOf('versetz'), 'schloss', 'schlossen', 'schließt']));
