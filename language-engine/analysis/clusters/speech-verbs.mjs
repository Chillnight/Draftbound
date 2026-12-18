// Verbs of saying in the position of a dialog tag ("…", sagte er). The one closed lexical field the cluster strategies use
// besides the function words (decision of the project lead, round 3: a tag is counted only when a verb of saying stands in
// tag position; "vielleicht er" is no tag). Finite forms of the third person, past and present, folded (lower case, NFC).
// The forms are made from stems by the regular endings of the weak verbs; the irregular verbs are listed in full.
//
// Why this is a curated list and not fed from the valency lexicon (checked in the integration, W8-INT): `language-engine/valency.mjs`
// knows per verb only auxiliary, reflexivity, argument frames and separable particle. A frame such as the dass-clause is shared
// by verbs of saying and of thinking or knowing, so no class of verbs of saying can be derived from it without a word list. The
// list is the definition of the measure "dialog tag" (version dialog-tag-2) and stays versioned here.

/** Weak verbs: past -te / -ten, present -t (stems on t or d take -ete / -eten / -et). */
/** The weak stems of the first table (exported for the participles in `speech-participles.mjs`). */
export const WEAK_STEMS = [
  'sag',
  'frag',
  'flüster',
  'murmel',
  'antwort',
  'erwider',
  'entgegne',
  'versetz',
  'erklär',
  'bemerk',
  'wiederhol',
  'hauch',
  'knurr',
  'seufz',
  'brumm',
  'lach',
  'raun',
  'zisch',
  'stammel',
  'füg',
  'mein',
  'erzähl',
  'bericht',
  'brüll',
  'kreisch',
  'schimpf',
  'wisper',
  'jammer',
  'klag',
  'ergänz',
  'warn',
  'behaupt',
  'bestätig',
  'fluch',
  'quengel',
];

/** Strong and irregular verbs of saying, all forms in tag position. */
const IRREGULAR_FORMS = [
  'rief',
  'riefen',
  'ruft',
  'schrie',
  'schrien',
  'schreit',
  'bat',
  'baten',
  'bittet',
  'sprach',
  'sprachen',
  'spricht',
  'befahl',
  'befahlen',
  'befiehlt',
  'gestand',
];

/** Finite forms of a weak verb by its stem (exported for `speech-participles.mjs`). */
export function formsOf(stem) {
  if (/[td]$/u.test(stem)) return [`${stem}ete`, `${stem}eten`, `${stem}et`];
  return [`${stem}te`, `${stem}ten`, `${stem}t`];
}

/** Folded finite forms (third person) of the verbs of saying. */
export const SPEECH_VERB_FORMS = Object.freeze(new Set([...WEAK_STEMS.flatMap(formsOf), ...IRREGULAR_FORMS]));

// ---------------------------------------------------------------------------------------------------------------------
// Version 2 of the class (package M3-0b, rework 2): separable and reflexive verbs for the reader of whole tags
// (`dialog-tags-reader.mjs`, definition `dialog-tags-1`). `SPEECH_VERB_FORMS` above is unchanged, so `dialog-tag-2` and the speech
// without marks (`speech-unquoted.mjs`) count exactly what they counted before; only the reader uses the two tables below.
//
// Why a second, stricter table: the verb alone is not a verb of saying. "stellte" (stellte die Vase hin), "gab" (gab ihr das Buch),
// "warf" (warf den Ball), "meldete" (meldete den Unfall), "räusperte" are verbs of saying only together with their particle or their
// reflexive pronoun. So a pair counts only when the particle ends the tag ("stellte Anna fest", "warf Paul ein"), and a reflexive
// verb only with "sich" next to the verb or its subject ("meldete sich Anna"). Both are read only next to a span of speech.

// Version history: 2 added the two tables below (package M3-0b, rework 2). 3 added a table of the valency of the verbs of saying
// (rework 2b); it is withdrawn in version 4 (rework 3, decision of the project lead, 2026-11-11): almost every verb of saying can
// carry a bare dative or accusative person in standard German ("sagte Paul", "rief Paul", "flüsterte Paul"), so no table of verbs
// can settle whether a name behind the verb is the speaker or the person spoken to. The reader decides that by the word in front
// of the verb instead (see `dialog-tag-subjects.mjs`).
// 5 added the table of the verbs that introduce speech in narrative prose (`INQUIT_VERB_FORMS`, version `inquit-verbs-1`, rework 6) and
// more separable and reflexive verbs; `SPEECH_VERB_FORMS` is still unchanged. 6 added the participles of the verbs of saying for the
// perfect and the past perfect (`SPEECH_PARTICIPLES`), the table of the verbs that need a tight reading (`SPEECH_VERBS_STRICT`) and the
// verb "äußern" in `INQUIT_VERB_FORMS` (rework 8).
export const SPEECH_VERB_CLASS_VERSION = 'speech-verbs-6';

/** Weak verbs that introduce speech together with a particle at the end of the tag, with the particles (separable verbs). */
export const WEAK_PAIRS = [
  ['stell', ['fest', 'klar', 'richtig']], // feststellen, klarstellen, richtigstellen
  ['setz', ['hinzu', 'fort', 'nach', 'entgegen']], // hinzusetzen, fortsetzen, nachsetzen, entgegensetzen
  ['merk', ['an']], // anmerken
  ['hak', ['nach', 'ein']], // nachhaken, einhaken
  ['bohr', ['nach']], // nachbohren
  ['lenk', ['ein']], // einlenken
  ['räum', ['ein']], // einräumen
  ['pflicht', ['bei']], // beipflichten
  ['stimm', ['zu']], // zustimmen
  ['leg', ['nach', 'dar']], // nachlegen, darlegen
  ['platz', ['heraus', 'hervor', 'los']], // herausplatzen, loslachen-like outbursts
  ['press', ['hervor', 'heraus']], // hervorpressen
  ['knüpf', ['an']], // anknüpfen
  ['führ', ['aus']], // ausführen
];

/** Irregular verbs of the same kind: all finite forms of the third person (past and present) with their particles. */
const IRREGULAR_PAIRS = [
  [
    ['gab', 'gaben', 'gibt'],
    ['zu', 'zurück', 'bekannt', 'vor', 'wieder'],
  ], // zugeben, zurückgeben, bekanntgeben, vorgeben, wiedergeben
  [
    ['warf', 'warfen', 'wirft'],
    ['ein', 'dazwischen', 'zurück', 'hin', 'entgegen'],
  ], // einwerfen, dazwischenwerfen, zurückwerfen, hinwerfen, entgegenwerfen
  [
    ['fuhr', 'fuhren', 'fährt'],
    ['fort', 'auf', 'dazwischen'],
  ], // fortfahren, auffahren
  [['schob', 'schoben', 'schiebt'], ['nach']], // nachschieben
  [['stieß', 'stießen', 'stößt'], ['hervor']], // hervorstoßen
  [
    ['brachte', 'brachten', 'bringt'],
    ['hervor', 'vor', 'heraus'],
  ], // hervorbringen, vorbringen, herausbringen
  [['trug', 'trugen', 'trägt'], ['vor']], // vortragen
  [
    ['hob', 'hoben', 'hebt'],
    ['an', 'hervor'],
  ], // anheben (zu sprechen), hervorheben
  [['schloss', 'schlossen', 'schließt'], ['an']], // anschließen
  [['schoss', 'schossen', 'schießt'], ['zurück']], // zurückschießen (a quick reply)
  [['fiel', 'fielen', 'fällt'], ['ein']], // einfallen (interrupt)
  [['hielt', 'hielten', 'hält'], ['entgegen']], // entgegenhalten
  [['wandte', 'wandten'], ['ein']], // einwenden
  [
    ['wies', 'wiesen', 'weist'],
    ['hin', 'zurück', 'ab'],
  ], // hinweisen, zurückweisen, abweisen
  [['schlug', 'schlugen', 'schlägt'], ['vor']], // vorschlagen
];

/**
 * Finite forms of separable verbs of saying, each with the particles that make it one: form to set of particles.
 * @type {ReadonlyMap<string, ReadonlySet<string>>}
 */
export const SPEECH_VERB_PAIRS = new Map([
  ...WEAK_PAIRS.flatMap(([stem, particles]) => formsOf(stem).map((form) => [form, new Set(particles)])),
  ...IRREGULAR_PAIRS.flatMap(([forms, particles]) => forms.map((form) => [form, new Set(particles)])),
]);

/**
 * Stems of reflexive verbs that introduce speech: the author speaks up, clears the throat, asks, complains, thanks, objects, says
 * goodbye, corrects themselves. They count only with "sich" next to the verb or its subject.
 */
const REFLEXIVE_STEMS = [
  'meld', // meldete sich (Anna) zu Wort
  'räusper',
  'erkundig',
  'beschwer',
  'bedank',
  'entschuldig',
  'wunder',
  'empör',
  'beklag',
  'verabschied',
  'wehr',
  'ereifer',
  'äußer',
  'verteidig',
  'rechtfertig',
  'korrigier',
  'verbesser',
  'entrüst', // entrüstete sich
  'ärger',
  'verwahr', // verwahrte sich (dagegen)
  'verhaspel',
  'verplapper',
];

/** Folded finite forms of the reflexive verbs of saying. */
/** Irregular reflexive verbs: versprach sich (a slip of the tongue), unterbrach sich, besann sich. */
const REFLEXIVE_IRREGULAR = [
  'versprach',
  'versprachen',
  'verspricht',
  'unterbrach',
  'unterbrachen',
  'unterbricht',
  'besann',
  'besannen',
  'besinnt',
];

export const REFLEXIVE_SPEECH_FORMS = Object.freeze(
  new Set([...REFLEXIVE_STEMS.flatMap(formsOf), ...REFLEXIVE_IRREGULAR])
);

// ---------------------------------------------------------------------------------------------------------------------
// The verbs that introduce speech in narrative prose (package M3-0b, rework 6; table version `inquit-verbs-1`).
//
// Source and method. The group is the German verba dicendi in the wide sense, as the reference works classify them: the general verbs
// of saying and the verbs of speech acts, of the manner of speaking and of the voice. Checked against the structure of the Handbuch
// deutscher Kommunikationsverben (Harras, Proost, Winkler; Institut für Deutsche Sprache, de Gruyter, 2004 and 2007: general verba
// dicendi, speech-act verbs, discourse-structuring verbs such as nachhaken, einwenden, wiederholen, verbs of the modality and the
// medium of communication; catalogue record https://oeaw.ac.at/resources/Record/9783110201659/Details) and the grouping of verbs of
// utterance in the handout of the Institut für Germanistik, Universität Wien (speech-act classes). The verbs themselves are taken
// per group by general grammatical judgment from that classification and from what narrative prose uses to introduce speech; they are
// not taken from example sentences, and no word is listed because a single text needs it. The book itself was not available in full
// in this work: the membership of each group is the builder's, the groups are the source's.
//
// Groups (each verb with its finite forms of the third person, past and present, singular and plural):
//   1 voice and sound that carry words: keuchen, stöhnen, knurren, schluchzen, kichern, stottern, japsen, grummeln, krächzen,
//     quieken, schnauben, prusten, wimmern, winseln, ächzen, fauchen, blaffen, keifen, schnarren, näseln, lispeln, heulen, greinen,
//     plärren, maulen, meckern, murren, nörgeln, brabbeln, plappern, johlen, jubeln, jauchzen, zetern, wettern, trällern, säuseln,
//     lallen, nuscheln, flöten, schnauzen, raunzen (the verbs lachen, brummen, jammern, stammeln, kreischen, seufzen are in the
//     first table already and stay there);
//   2 speech acts and answers: protestieren, widersprechen, beharren, verkünden, drängen, mahnen, spotten, höhnen, beteuern,
//     versichern, flehen, betteln, drohen, raten, empfehlen, fordern, verlangen, vermuten, kontern, konstatieren, betonen,
//     erläutern, präzisieren, kommentieren, scherzen, witzeln, frotzeln, lästern, folgern, schlussfolgern, berichtigen, bekräftigen,
//     bestreiten, streiten, schwören, beschwören, verraten, bekennen, beschwichtigen, ermuntern, prophezeien (and, in the tables of
//     version 2 and the additions above, the separable and reflexive verbs of the same field);
// The reflexive forms and the separable pairs of these groups are in `REFLEXIVE_SPEECH_FORMS` and `SPEECH_VERB_PAIRS` above.
//
// Left out on purpose: verbs without an utterance, which describe a gesture or a body and do not introduce speech: nicken, lächeln,
// smiling (grinsen, schmunzeln), zucken, schütteln, blicken, starren, weinen, husten, atmen, schweigen, and verbs of
// thinking (denken, überlegen, sinnieren). Reason: in "„Ja.“ Sie nickte." there is no tag (a stop and a new sentence), and in
// "„Ja“, nickte sie." the reading is unsure: the nodding may answer the speech or be a gesture beside it; in doubt no tag. Verbs that
// take a person in the accusative and are mainly read that way (unterbrechen, tadeln, loben, beruhigen, erinnern) are left out too: a
// name or pronoun behind them is as often the object as the subject ("unterbrach sie Paul"). "seufzen" is in the first table
// already and stays. `SPEECH_VERB_FORMS` is not changed by any of this, so `dialogTagAt`, `dialog-tag-2` and the speech without marks
// count what they counted before.

export const INQUIT_VERB_VERSION = 'inquit-verbs-2';

export const INQUIT_WEAK_STEMS = [
  // 1 voice and sound
  'keuch',
  'stöhn',
  'knurr',
  'schluchz',
  'kicher',
  'stotter',
  'japs',
  'grummel',
  'krächz',
  'quiek',
  'schnaub',
  'prust',
  'wimmer',
  'winsel',
  'ächz',
  'fauch',
  'blaff',
  'keif',
  'schnarr',
  'näsel',
  'lispel',
  'heul',
  'grein',
  'plärr',
  'maul',
  'mecker',
  'murr',
  'nörgel',
  'brabbel',
  'plapper',
  'johl',
  'jubel',
  'jauchz',
  'zeter',
  'wetter',
  'träller',
  'säusel',
  'lall',
  'nuschel',
  'flöt',
  'schnauz',
  'raunz',
  'äußer',
  'lach',
  'brumm',
  // 2 speech acts and answers
  'protestier',
  'beharr',
  'verkünd',
  'dräng',
  'mahn',
  'spott',
  'höhn',
  'beteuer',
  'versicher',
  'fleh',
  'bettel',
  'droh',
  'forder',
  'verlang',
  'vermut',
  'konter',
  'konstatier',
  'beton',
  'erläuter',
  'präzisier',
  'kommentier',
  'scherz',
  'witzel',
  'frotzel',
  'läster',
  'folger',
  'schlussfolger',
  'berichtig',
  'bekräftig',
  'beschwichtig',
  'ermunter',
  'prophezei',
];

/** Irregular verbs of the table: all finite forms of the third person. */
const INQUIT_IRREGULAR_FORMS = [
  'widersprach',
  'widersprachen',
  'widerspricht',
  'riet',
  'rieten',
  'rät',
  'empfahl',
  'empfahlen',
  'empfiehlt',
  'schwor',
  'schworen',
  'schwört',
  'beschwor',
  'beschworen',
  'beschwört',
  'bestritt',
  'bestritten',
  'bestreitet',
  'stritt',
  'stritten',
  'streitet',
  'verriet',
  'verrieten',
  'verrät',
  'bekannte',
  'bekannten',
  'bekennt',
];

/**
 * Finite forms of the verbs that introduce speech in narrative prose and are not in `SPEECH_VERB_FORMS`. Only the reader of whole
 * tags uses this table (`dialog-tags-reader.mjs`).
 * @type {ReadonlySet<string>}
 */
export const INQUIT_VERB_FORMS = Object.freeze(
  new Set(
    [...INQUIT_WEAK_STEMS.flatMap(formsOf), ...INQUIT_IRREGULAR_FORMS].filter((form) => !SPEECH_VERB_FORMS.has(form))
  )
);
