// W7-GrammatikEngine RK24-2 (T1): Umgangsformen in wörtlicher Rede als Bildungsmuster mit Lexikonprüfung.
// Pure Datei: keine Ein- und Ausgabe. Aufrufer: dialect-dialogue.mjs (nur innerhalb wörtlicher Rede, nur mit der Einstellung
// dialectInDialogue, im Profil Belletristik Standard; G35). Außerhalb der Rede und ohne die Einstellung ändert sich nichts.
//
// Grundsatz: Eine unbekannte Wortform in Rede gilt als Umgangsform eines bekannten Wortes, wenn sie sich über ein festes
// Bildungsmuster aus einer Vollform ableiten lässt UND diese Vollform im Lexikon steht (ctx.valid). Keine Wortliste für
// beliebige Wörter: das Muster greift nur am Wortende bzw. am ganzen Wort, und die Vollform muss gültig sein.
//
// Muster (Kürzel in der Rückgabe):
//   ste    Verb + -ste für „-st du“ (kommste, haste, biste, willste, nimmste, meinste) und -te nach ß/s/x/z (weißte)
//   se     Verb + -se für „Sie/sie“ (hatse, gibtse, kommse, könnse, hamse, wollnse)
//   ts     Verbform + -s für „es/ihr“ (kommts, gehts, wars, ists, hats; mit/ohne Apostroph)
//   apok   Wegfall des Endungs-e (hab, geh, glaub, würd, hätt, könnt, tät, schwör, sag, mach), nur bei Verbstämmen
//   n      -n statt -en (holn, gehn, sehn, spieln, wandln, aufstehn, abzuhaun, gesehn, gegangn), nur bei Verben
//   m      -m statt -ben (ham, lebm, gebm)
//   sin    sin für sind
//   j      Berliner j- für ge- (jesehn, jemacht, jegangen)
//   artikel  ne, nen, nem, ner, nes, n (eine, einen, einem, einer, eines, ein)
//   verschm  Präposition + Artikel (aufm, ausm, vorm, unterm, hinterm, übern, aufn, fürn, durchn, umn, inner, inna)
//   partikel ma (mal), nö, jo, ne als Rückfrage, nüscht, hinne
//   klitikum isses, isser (ist es, ist er)
//   pronomen Se (Sie) nur bei klarer Pronomenposition (Verb oder Konjunktion davor); „de“ (du) ist als Wort gültig und braucht kein Muster
// Package speller-genre (GEN-MUND), reductions to a valid full form, each only when the full form is valid:
//   g        g- for ge- in a participle (gsagt, gmacht, gwesen, gsehn)
//   a-partizip  -a for -en in a participle (ganga, gsunga)
//   diphthong  ua, ia, oa of the southern dialects for u, ie, ei (guat, liab, Wia, oans, woaß)
//   auslaut  d for t at the end of the word (mid, weid)
//   elision  one or two letters + apostrophe + rest for a prefix whose vowel is dropped (z'rück: zurück)
//   apok-nomen  dropped ending -e of a capitalised noun (Straß, Leut, Kirch) of common use
// Echte Tippfehler bleiben Befunde: ein Wort wie „morgn“ (morgen ist kein Verb) oder „Hunt“ erfüllt kein Muster, weil die Vollform
// den Verbtest (Paradigma im Lexikon) nicht besteht. Verbtest: der Stamm hat im Lexikon eine Form auf -st oder -t und den Infinitiv;
// bei trennbaren Verben (aufstehn, abzuhaun) zählt der Rest nach Präfix und „zu“.
// Weitere Sperren gegen Zufallstreffer (Messung: tools rk24-2 tippfehler-verlust.mjs): Wegfall des Endungs-e erst ab vier Buchstaben,
// mit gebräuchlicher Vollform (Rang >= 6) und nur, wenn die großgeschriebene Form kein Wort ist (nacht bleibt ein Großschreibfehler);
// -n statt -en nur mit gebräuchlichem Infinitiv (Rang >= 5, bei trennbaren Verben der Rest). Großgeschriebene Umgangsformen gelten nur
// am Satzanfang (erstes Wort der Rede oder des Satzes). Ohne Lexikonprüfung (valid) gibt es kein Muster.
import { FREMDWORT_EINZEL, SPFA_PRAEFIXE } from './speller-spfa.mjs';
import { createTypoNeighbourGuard } from './typo-neighbour.mjs'; // GENRE-2: Nachbarschaftssperre
import { mundartDiminutive } from './genre-patterns.mjs'; // GENRE-2: Mundart-Diminutiv -le

const APOSTROPHE = /[’']/gu;
/** Mindestrang (Häufigkeit des Spellers, Skala 0 bis 14) der Vollform: habe 13, nehme 8, schwöre 6; imkere 0, aste 0, renne 4. */
const RANG_VOLLFORM_E = 6;
const RANG_VOLLFORM_N = 5;
/** Kurze Konjunktiv-/Präteritumstämme (drei Buchstaben), die als Apokope gelten: tät (täte), wär (wäre). */
const KURZ_STAMM_E = Object.freeze(new Set(['tät', 'wär']));

/** Präpositionen, die mit dem Artikel verschmelzen (m = dem, n = den). Nur Präpositionen ohne gültige Standardverschmelzung. */
const PRAEP_MN = ['auf', 'aus', 'durch', 'für', 'hinter', 'mit', 'nach', 'über', 'um', 'unter', 'vor'];
/** Präpositionen für ner/nem/nen/na (einer, einem, einen, Berliner „der“). */
const PRAEP_NER = [
  'in',
  'auf',
  'aus',
  'mit',
  'von',
  'vor',
  'nach',
  'bei',
  'an',
  'zu',
  'über',
  'unter',
  'hinter',
  'durch',
  'für',
];
const REST_MN = ['m', 'n'];
const REST_NER = ['ner', 'nem', 'nen', 'na', 'nes'];

/** Geschlossene Umgangspartikeln ohne regelmäßige Bildung (Vollform in Klammern, nur zur Erklärung). */
export const PARTIKELN = Object.freeze(
  new Set([
    'ma', // mal
    'nö',
    'nöö',
    'nöe', // nein
    'jo',
    'joa',
    'joah', // ja
    'nüscht',
    'nischt', // nichts (Berlinerisch)
    'hinne', // „mach hinne“ (Berlinerisch: Beeilung)
    'naja', // na ja
  ])
);
/** Klitika mit „ist“: isses (ist es), isser (ist er). Die Vollform „ist“ muss gültig sein. */
const IST_KLITIKA = Object.freeze(new Set(['isses', 'isser']));
/** Artikelkurzformen: ne = eine usw. Die Vollform „ei“ + Kurzform muss gültig sein. */
const ARTIKEL = Object.freeze(new Set(['n', 'ne', 'nen', 'nem', 'ner', 'nes']));
/** Konjunktionen und Fragewörter, nach denen „de“ (= du) und „Se“ (= Sie) als Pronomen stehen. */
const KONJ = Object.freeze(
  new Set([
    'wenn',
    'wie',
    'wo',
    'was',
    'wer',
    'ob',
    'dass',
    'wann',
    'weil',
    'als',
    'wohin',
    'woher',
    'warum',
    'wieso',
    'weshalb',
    'falls',
    'sobald',
    'bevor',
  ])
);
/** Unregelmäßige finite Verbformen, die vor -s (es) stehen können (ist, hat, war …). */
const FINIT_UNREG = Object.freeze(
  new Set([
    'ist',
    'hat',
    'gibt',
    'war',
    'wär',
    'wird',
    'kann',
    'muss',
    'soll',
    'will',
    'darf',
    'mag',
    'weiß',
    'tut',
    'bleibt',
    'wäre',
    'hätte',
    'würde',
    'wars',
  ])
);
/** Stämme, bei denen -ste auf -st (du) zurückgeht, obwohl der Infinitiv nicht stamm + en lautet. */
const DU_UNREG = Object.freeze(
  new Set([
    'hast',
    'bist',
    'kannst',
    'willst',
    'musst',
    'darfst',
    'sollst',
    'wirst',
    'weißt',
    'magst',
    'tust',
    'siehst',
    'gibst',
    'nimmst',
    'lässt',
    'liest',
    'isst',
    'fährst',
    'läufst',
    'hältst',
    'trägst',
    'schläfst',
    'wäschst',
    'stößt',
    'brauchst',
  ])
);

const SEPARABLE = [
  ...SPFA_PRAEFIXE,
  'auf',
  'um',
  'durch',
  'über',
  'unter',
  'wieder',
  'weiter',
  'zurück',
  'rum',
  'rein',
  'raus',
  'runter',
  'rauf',
  'rüber',
  'nieder',
  'dran',
  'drin',
  'drauf',
  'durch',
]
  .filter((value, index, list) => list.indexOf(value) === index)
  .sort((a, b) => b.length - a.length);

const lcfirst = (word) => word.charAt(0).toLocaleLowerCase('de-DE') + word.slice(1);

/** Wörter mit Apostroph: der Apostroph steht für die Auslassung und wird für die Musterprüfung entfernt. */
function ohneApostroph(word) {
  return word.replace(APOSTROPHE, '');
}

/**
 * Prüft ein Wort gegen die Muster. ctx:
 *   valid(word) -> boolean   Lexikonprüfung (Speller-Urteil gültig) für eine Vollform
 *   rank(word) -> number     Häufigkeitsrang des Spellers (optional; ohne ihn entfallen die Rangbedingungen)
 *   satzanfang  -> boolean   das Wort steht am Satzanfang (Großschreibung der Umgangsform erlaubt)
 *   prev, next  -> string|null  Nachbarwörter (Kleinschreibung nicht vorausgesetzt) für Pronomenposition; optional
 * Rückgabe: Kürzel des Musters oder null. Die Funktion setzt voraus, dass das Wort selbst nicht gültig ist (Aufrufer prüft).
 */
export function umgangsformMuster(word, ctx) {
  const roh = String(word ?? '').normalize('NFC');
  if (roh.length < 2 && roh !== 'n') return null;
  const valid0 = ctx.valid;
  const memo = new Map();
  const valid = (form) => {
    if (!form) return false;
    let hit = memo.get(form);
    if (hit === undefined) {
      hit = valid0(form) === true;
      memo.set(form, hit);
    }
    return hit;
  };
  const gross = /^\p{Lu}/u.test(roh);
  // speller-genre: the apostrophe stands for a dropped vowel of a short prefix (z'rück); the full form must be valid.
  if (!valid(roh) && elisionVollform(roh, valid) !== null) return 'elision';
  // GENRE-2 (Mundart): Diminutiv -le (Mädle, Häusle) mit Vollform auf -chen/-lein und Nachbarschaftssperre; Substantive stehen groß.
  if (gross && !valid(roh) && mundartDiminutive(roh, { valid, guard: guardFor(ctx) }) !== null) return 'le';
  if (gross && !ctx.satzanfang) {
    // Großgeschrieben mitten im Satz: nur das Pronomen „Se“ nach einem Verb.
    if (roh === 'Se') return pronomenSe(roh, ctx, valid);
    // speller-genre: a noun with a dropped final -e (Straß, Leut) whose full form is a common noun.
    if (!valid(roh) && apokopeNomen(roh, valid, typeof ctx.rank === 'function' ? ctx.rank : null)) return 'apok-nomen';
    return null;
  }
  const w = ohneApostroph(lcfirst(roh));
  if (w.length < 1 || /[^\p{L}]/u.test(w)) return null;
  if (valid(roh)) return null; // selbst gültig: nichts zu tun
  if (FREMDWORT_EINZEL.has(w)) return null; // eindeutig fremdsprachiges Wort (well, the …): bleibt der Fremdwort-Hinweis des Spellers
  // Schlüsselwörter und Artikel
  if (PARTIKELN.has(w)) return 'partikel';
  if (ARTIKEL.has(w) && (w === 'n' || valid(`ei${w}`))) return 'artikel';
  if (w === 'ne' || w === 'nee') return 'partikel';
  if (w === 'se') return pronomenSe(roh, ctx, valid);
  if (w === 'sin' && valid('sind')) return 'sin';
  if (IST_KLITIKA.has(w) && valid('ist')) return 'klitikum';
  const verschm = verschmelzung(w, valid);
  if (verschm) return verschm;
  if (w.length < 3) return null;
  // Berliner j- für ge-
  if (w.startsWith('je') && w.length >= 6) {
    const ge = `ge${w.slice(2)}`;
    if (valid(ge) && partizipartig(ge)) return 'j';
    const geN = nVollform(ge, valid);
    if (geN !== null && partizipartig(geN)) return 'j';
  }
  const rank = typeof ctx.rank === 'function' ? ctx.rank : null;
  return mustermitVerb(w, valid, rank) ?? reduktionsmuster(w, valid, rank);
}

/** Letters after which a dropped final -e is plausible (a consonant). */
const KONSONANT_ENDE = /[bcdfghjklmnpqrstvwxzß]$/u;
/** ua, ia, oa for u, ie, ei: the reflexes of the southern dialects. One replacement at a time; a valid full form after any of them counts. */
const DIPHTHONG_RUECKFUEHRUNG = Object.freeze([
  ['ua', 'u'],
  ['ia', 'ie'],
  ['oa', 'ei'],
]);

/** Reductions of speller-genre (GEN-MUND) for a lower case word without apostrophe: g, diphthong, auslaut. Null when no full form is valid. */
function reduktionsmuster(w, valid, rank) {
  // A lower case word whose capitalised form is a word is a capitalisation error, not a colloquial form (schild stays a finding).
  if (valid(w.charAt(0).toLocaleUpperCase('de-DE') + w.slice(1))) return null;
  // g- for ge-: the participle ge + rest (gsagt, gmacht); the rest starts with a consonant, so ga-, gi- and go- words are not affected.
  if (/^g[^aeiouäöüy]/u.test(w) && w.length >= 5) {
    const ge = `ge${w.slice(1)}`;
    if (partizipartig(ge) && valid(ge)) return 'g';
    // The rest in the colloquial -n form (gsehn: gesehn: gesehen).
    const geN = nVollform(ge, valid);
    if (geN !== null && partizipartig(geN)) return 'g';
  }
  // -a for -en in a participle (ganga: gegangen, gsunga: gesungen): the participle ge + stem + en, with or without the g- of the prefix.
  if (w.endsWith('a') && w.length >= 5) {
    const stem = w.slice(0, -1);
    const kandidaten = [`ge${stem}en`];
    if (/^g[^aeiouäöüy]/u.test(w)) kandidaten.push(`ge${stem.slice(1)}en`);
    if (kandidaten.some((form) => partizipartig(form) && valid(form))) return 'a-partizip';
  }
  for (const [dialekt, standard] of DIPHTHONG_RUECKFUEHRUNG) {
    let from = w.indexOf(dialekt);
    while (from >= 0) {
      if (valid(w.slice(0, from) + standard + w.slice(from + dialekt.length))) return 'diphthong';
      from = w.indexOf(dialekt, from + 1);
    }
  }
  // d for t at the end: the full form with t is valid (mid for mit, weid for weit). A word that ends in -nd keeps its -nd.
  // The full form must be common: a rare word that happens to end in t (schilt) is no reading of a written -d.
  if (w.length >= 3 && w.endsWith('d') && !w.endsWith('nd')) {
    const mit = `${w.slice(0, -1)}t`;
    if (valid(mit) && (rank === null || rank(mit) >= RANG_VOLLFORM_N)) return 'auslaut';
  }
  return null;
}

/** A capitalised noun with a dropped final -e: the full form is valid and common (Straß, Leut). */
function apokopeNomen(roh, valid, rank) {
  if (roh.length < 4 || !KONSONANT_ENDE.test(roh.toLocaleLowerCase('de-DE')) || /[^\p{L}]/u.test(roh)) return false;
  const e = `${roh}e`;
  return valid(e) && (rank === null || rank(e) >= RANG_VOLLFORM_E);
}

/** A word of one or two letters, an apostrophe and a rest of at least three letters (z'rück): a dropped u or e in the prefix gives a valid word. */
function elisionVollform(roh, valid) {
  const match = /^(\p{L}{1,2})['’](\p{L}{3,})$/u.exec(roh);
  if (!match) return null;
  const [, vorne, rest] = match;
  for (const vokal of ['u', 'e']) {
    const voll = vorne + vokal + rest;
    if (valid(voll)) return voll;
  }
  return null;
}

/** Muster, die eine Verbform voraussetzen. w ist klein geschrieben, ohne Apostroph. */
function mustermitVerb(w, valid, rank) {
  // -ste: du
  if (w.endsWith('ste') && w.length >= 5) {
    const st = `${w.slice(0, -1)}`; // kommste -> kommst
    if (valid(st) && (DU_UNREG.has(st) || duFormGueltig(st, valid))) return 'ste';
    // -n-Elision im Stamm: wollnste -> wollenst? (selten) nicht unterstützt
  }
  // -te für „-t du“ nach ß/s/x/z (weißte = weißt du)
  if (w.endsWith('te') && /[ßsxz]te$/u.test(w) && w.length >= 5) {
    const t = w.slice(0, -1);
    if (valid(t) && (DU_UNREG.has(t) || /[ßsxz]t$/u.test(t))) return 'ste';
  }
  // -se: Sie/sie
  if (w.endsWith('se') && w.length >= 5) {
    const y = w.slice(0, -2);
    if (valid(y) && y.endsWith('t') && (FINIT_UNREG.has(y) || reguaerFinit(y, valid))) return 'se';
    if (valid(`${y}en`) && verbstammtest(y, valid) && y.length >= 3) return 'se';
    if (y === 'sin' && valid('sind')) return 'se';
    const ny = nVollform(y, valid);
    if (ny !== null && verbtest(ny, valid)) return 'se';
    const my = mVollform(y, valid);
    if (my !== null && verbtest(my, valid)) return 'se';
  }
  // -s: es
  if (w.endsWith('s') && w.length >= 4) {
    const y = w.slice(0, -1);
    if (valid(y) && (FINIT_UNREG.has(y) || (y.endsWith('t') && reguaerFinit(y, valid)))) return 'ts';
  }
  // -m statt -ben (ham, lebm)
  const m = mVollform(w, valid);
  if (m !== null && verbtest(m, valid)) return 'm';
  // -n statt -en
  const n = nVollform(w, valid);
  // Die Vollform muss gebräuchlich sein (Rang >= RANG_VOLLFORM_N): seltene Zufallstreffer wie „webn“ (weben) bleiben Befunde.
  if (n !== null && (verbtest(n, valid) || partizipartig(n)) && (rank === null || rangGeb(n, rank))) return 'n';
  // Wegfall des Endungs-e (hab, geh, glaub, würd)
  // Mindestens vier Buchstaben und eine gebräuchliche Vollform (Rang >= RANG_VOLLFORM_E): „ast“ (aste), „ehr“ (ehre) bleiben Befunde.
  if ((w.length >= 4 || KURZ_STAMM_E.has(w)) && !w.endsWith('e')) {
    const e = `${w}e`;
    // Ist die großgeschriebene Form ein gültiges Wort (Nacht, Zoll, Rat), ist „nacht“ ein Großschreibfehler und keine Apokope.
    const grossForm = w.charAt(0).toLocaleUpperCase('de-DE') + w.slice(1);
    if (
      valid(e) &&
      verbstammtest(w, valid) &&
      !valid(grossForm) &&
      (rank === null || KURZ_STAMM_E.has(w) || rank(e) >= RANG_VOLLFORM_E)
    )
      return 'apok';
  }
  return null;
}

/** Gebräuchlichkeit eines Infinitivs: er selbst oder der Rest nach trennbarem Präfix (und „zu“) hat genug Rang (abzuhauen: hauen). */
function rangGeb(inf, rank) {
  if (rank(inf) >= RANG_VOLLFORM_N) return true;
  for (const praefix of SEPARABLE) {
    if (!inf.startsWith(praefix) || inf.length < praefix.length + 4) continue;
    let rest = inf.slice(praefix.length);
    if (rest.startsWith('zu')) rest = rest.slice(2);
    if (rest.length >= 4 && rank(rest) >= RANG_VOLLFORM_N + 1) return true;
  }
  return false;
}

/** Präposition + Artikel (aufm, übern, inner, inna). */
function verschmelzung(w, valid) {
  for (const p of PRAEP_MN) {
    if (w.length === p.length + 1 && w.startsWith(p) && REST_MN.includes(w.slice(p.length)) && valid(p))
      return 'verschm';
  }
  for (const p of PRAEP_NER) {
    if (w.startsWith(p) && REST_NER.includes(w.slice(p.length)) && valid(p)) return 'verschm';
  }
  return null;
}

/** Vollform bei -n statt -en: holn -> holen, wandln -> wandeln. Null, wenn keine gültige Vollform entsteht. */
function nVollform(w, valid) {
  if (!w.endsWith('n') || w.endsWith('en') || w.length < 4) return null;
  const a = `${w.slice(0, -1)}en`;
  if (valid(a)) return a;
  if (/[lr]n$/u.test(w)) {
    const b = `${w.slice(0, -2)}e${w.slice(-2)}`;
    if (valid(b)) return b;
  }
  return null;
}

/** Vollform bei -m: ham -> haben, lebm -> leben. */
function mVollform(w, valid) {
  if (!w.endsWith('m') || w.length < 3) return null;
  if (w.endsWith('bm')) {
    const a = `${w.slice(0, -1)}en`;
    return valid(a) ? a : null;
  }
  if (/[aeiou]m$/u.test(w) && w.length <= 4) {
    const a = `${w.slice(0, -1)}ben`;
    return valid(a) ? a : null;
  }
  return null;
}

/** Stamm eines Infinitivs: gehen -> geh, wandeln -> wandel, ändern -> änder. */
function infinitivStamm(inf) {
  if (/(?:el|er)n$/u.test(inf)) return inf.slice(0, -1);
  if (inf.endsWith('en')) return inf.slice(0, -2);
  return null;
}

/** Verbtest für einen Stamm: stamm + st oder stamm + t ist gültig (Paradigma im Lexikon). */
function verbstammtest(stamm, valid) {
  if (stamm.length < 2) return false;
  const kandidaten = /[dt]$/u.test(stamm)
    ? [`${stamm}est`, `${stamm}et`]
    : /[sßxz]$/u.test(stamm)
      ? [`${stamm}t`]
      : [`${stamm}st`, `${stamm}t`];
  if (!kandidaten.some(valid)) return false;
  // auch der Infinitiv muss gelten (Nomen wie „Hunt“ haben keinen Infinitiv)
  return valid(`${stamm}en`) || valid(`${stamm}n`) || valid(`${stamm}e`);
}

/** Verbtest für einen Infinitiv: Stamm oder Stamm ohne trennbares Präfix (und ohne „zu“) besteht den Test. */
function verbtest(inf, valid) {
  const stamm = infinitivStamm(inf);
  if (stamm === null) return false;
  if (verbstammtest(stamm, valid)) return true;
  for (const praefix of SEPARABLE) {
    if (!stamm.startsWith(praefix) || stamm.length < praefix.length + 2) continue;
    let rest = stamm.slice(praefix.length);
    if (rest.startsWith('zu') && rest.length > 3 && verbstammtest(rest.slice(2), valid) && valid(`${rest.slice(2)}en`))
      return true;
    if (verbstammtest(rest, valid) && valid(`${rest}en`)) return true;
  }
  // unregelmäßige Verben: haben, sein, werden … (hab-, ha-): Infinitiv gültig und endet auf -en mit gültigem „-t“
  return IRREGULAER.has(inf);
}

const IRREGULAER = Object.freeze(
  new Set([
    'haben',
    'sein',
    'werden',
    'wissen',
    'tun',
    'gehen',
    'stehen',
    'sehen',
    'geben',
    'nehmen',
    'lassen',
    'kommen',
  ])
);

/** Partizipartige Form: ge… auf -en/-t (gesehen, gegangen). */
function partizipartig(form) {
  return /^ge\p{L}{3,}(?:en|t)$/u.test(form);
}

/** Zweite Person Singular: stamm + st gültig und der Infinitiv gültig (kommst: kommen). */
function duFormGueltig(st, valid) {
  const stamm = st.slice(0, -2);
  return stamm.length >= 2 && (valid(`${stamm}en`) || valid(`${stamm}n`));
}

/** Regelmäßige finite 3. Person/2. Person Plural auf -t: stamm + t mit gültigem Infinitiv (kommt: kommen). */
function reguaerFinit(y, valid) {
  const stamm = y.slice(0, -1);
  return stamm.length >= 2 && (valid(`${stamm}en`) || valid(`${stamm}n`)) && valid(`${stamm}st`);
}

/** „Se“ (= Sie) nach einem Verb, hinter einer Konjunktion, oder am Satzanfang vor einem finiten Verb. */
function pronomenSe(roh, ctx, valid) {
  const prev = ctx.prev ? lcfirst(ohneApostroph(ctx.prev)) : null;
  if (prev !== null && (KONJ.has(prev) || verbPlural(prev, valid))) return 'pronomen';
  if (
    ctx.satzanfang &&
    ctx.next &&
    /^\p{Ll}/u.test(ctx.next) &&
    /(?:en|n)$/u.test(ctx.next) &&
    (valid(ctx.next) || nVollform(ctx.next, valid) !== null)
  )
    return 'pronomen';
  return null;
}

/** Wort vor „Se“: Verb im Plural/Infinitiv (haben, kommen, ham, wolln, setzen) oder 2.-Person-Höflichkeitsform. */
function verbPlural(prev, valid) {
  if (/[^\p{L}]/u.test(prev)) return false;
  if (prev === 'ham' || prev === 'sind' || prev === 'seid') return true;
  if (valid(prev) && /(?:en|ern|eln)$/u.test(prev) && verbtest(prev, valid)) return true;
  const n = nVollform(prev, valid);
  if (n !== null && verbtest(n, valid)) return true;
  const m = mVollform(prev, valid);
  return m !== null && verbtest(m, valid);
}

export const UMGANGSFORM_MUSTER = Object.freeze([
  'ste',
  'se',
  'ts',
  'apok',
  'n',
  'm',
  'sin',
  'j',
  'artikel',
  'verschm',
  'partikel',
  'klitikum',
  'pronomen',
  'le',
  'g',
  'a-partizip',
  'diphthong',
  'auslaut',
  'elision',
  'apok-nomen',
]);

const GUARDS = new WeakMap();
/** Die Nachbarschaftssperre je Wörterbuchfunktion (ctx.valid) wird einmal gebaut und mit den Aufrufen geteilt. */
function guardFor(ctx) {
  if (!GUARDS.has(ctx.valid))
    GUARDS.set(
      ctx.valid,
      createTypoNeighbourGuard({ valid: ctx.valid, rank: typeof ctx.rank === 'function' ? ctx.rank : null })
    );
  return GUARDS.get(ctx.valid);
}
