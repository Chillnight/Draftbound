// W7-GrammatikEngine SP-FA (Speller-Fehlalarme in Romanprosa): enge Zulassungsregeln im Rechtschreibweg (providers.mjs,
// runHunspellProvider). Der Speller prüft jedes Wort ohne Satzzeichen. Diese Datei legt für einzelne Wörter fest:
//   (a) Zusammensetzung aus gültigen Teilen. Ein Befund entfällt nur, wenn der Speller jeden Teil als gültig prüft:
//       R-AL  „aller-“ + Superlativ eines gültigen Adjektivs (allerscheußlichste: scheußlich)
//       R-AR  gültiges Substantiv + „-artig“ + Flexionsendung (fahrstuhlartige: Fahrstuhl)
//       R-PV  trennbares Verbpräfix + gültige schwache Präteritumform (wegstreckte: streckte)
//       R-EB  „ebenso“ + gültiges Wort (ebensowenig: wenig)
//   (b) Fremdwort: ein einzelnes Wort aus der festen Liste eindeutig fremder Wörter (the, of, pour …) bleibt ein Hinweis
//       (Befundart „Hinweis“, ohne Ersetzung), kein Rechtschreibfehler. Nur Kleinschreibung, nur Wörter, die keine deutsche
//       Form haben.
// Nicht geändert: Artefakt, Zerlegung im Speller (orthos/compound.mjs), Vorschlagsbildung und Ranking.
// Pure: keine Ein- und Ausgabe. Der Aufrufer legt die Teile als Zusatzwörter an (extraWords) und prüft sie mit dem Speller.
// Gültigkeit einer Gruppe: der Aufrufer entscheidet mit gueltig(wort). Jede Gruppe hat genau eine Schreibung (Kleinschreibung
// Adjektiv/Verb, Großschreibung Substantiv), weil die Wortsammlung nach Kleinschreibung zusammenfasst.

/** Trennbare Verbpräfixe mit üblicher Zusammensetzung (ohne mehrdeutige wie um, unter, über, durch, wieder). */
export const SPFA_PRAEFIXE = Object.freeze([
  'weg',
  'ab',
  'an',
  'auf',
  'aus',
  'bei',
  'ein',
  'fort',
  'her',
  'hin',
  'zu',
  'zurück',
  'zusammen',
  'nach',
  'vor',
  'mit',
  'nieder',
  'los',
  'hervor',
  'heraus',
  'hinaus',
  'hinein',
  'herein',
  'herab',
  'hinab',
  'hinauf',
  'herauf',
  'herum',
  'umher',
  'empor',
  'heim',
  'vorbei',
  'daher',
  'dazu',
  'drauf',
  'herunter',
  'hinunter',
  'hinüber',
  'herüber',
]);

/**
 * Eindeutig fremdsprachige Einzelwörter in deutscher Prosa (Englisch, Französisch, Italienisch, Latein). Nur Wörter ohne
 * deutsche Bedeutung in dieser Form. Mehrdeutige Kurzformen (as, est, me, we, la, le, il, on, am, an) fehlen absichtlich.
 */
export const FREMDWORT_EINZEL = Object.freeze(
  new Set([
    // Englisch
    'the',
    'of',
    'to',
    'that',
    'for',
    'you',
    'which',
    'well',
    'valley',
    'these',
    'this',
    'their',
    'street',
    'hi',
    'good',
    'green',
    'with',
    'what',
    'are',
    'they',
    'mrs',
    'prince-consort',
    // Französisch
    'pour',
    'guerre',
    'vous',
    'comme',
    'allez',
    'faut',
    'aux',
    'gribouille',
    'tête',
    'c’est',
    "c'est",
    // Italienisch
    'diavolo',
    'donna',
    'politica',
    'maledetto',
    'ochi',
    'bella',
    'signore',
    // Latein
    'vivat',
    'deus',
    'alea',
  ])
);

const LETZTE_ENDUNG_ADJ = /^(e|en|em|er|es)?$/u;
const SUPERLATIV = /^(\p{L}{3,}?)st(e|en|em|er|es)$/u;
const ARTIG = /^(\p{L}{3,}?)artig(e|en|em|er|es)?$/u;
const PRAET = /^(\p{L}{2,})(te|test|ten|tet)$/u;

function gross(wort) {
  return wort.charAt(0).toLocaleUpperCase('de-DE') + wort.slice(1);
}

/**
 * Plan für die Wörter eines Textes. tokens: tokenizeWords()-Ergebnis (word, startOffset, endOffset).
 * Rückgabe: { alternativen: Map<startOffset, [{ regel, teile: string[] }]>, fremdwort: Map<startOffset, string>,
 *             extraWords: string[] }. Die Teile sind die Wörter, die der Speller prüfen soll.
 */
export function spfaPlan(text, tokens) {
  const alternativen = new Map();
  const fremdwort = new Map();
  const extra = new Set();
  for (const token of Array.isArray(tokens) ? tokens : []) {
    const wort = String(token.word ?? '').normalize('NFC');
    const klein = wort.toLocaleLowerCase('de-DE');
    const alts = [];
    if (FREMDWORT_EINZEL.has(klein) && wort === klein) fremdwort.set(token.startOffset, wort);
    // R-AL: aller + Superlativ
    if (klein.startsWith('aller') && klein.length > 8) {
      const m = SUPERLATIV.exec(klein.slice(5));
      if (m) alts.push({ regel: 'SPFA-R-AL', teile: [m[1]] });
    }
    // R-AR: Substantiv + artig + Endung (Substantiv großgeschrieben)
    const ma = ARTIG.exec(klein);
    if (ma && ma[1].length >= 3 && LETZTE_ENDUNG_ADJ.test(ma[2] ?? ''))
      alts.push({ regel: 'SPFA-R-AR', teile: [gross(ma[1])] });
    // R-PV: Verbpräfix + schwache Präteritumform. Die Präteritumform und ihr Infinitiv (Stamm + en) müssen beide gültig sein;
    // so bleiben Formen wie abreite (reien) oder angebieten (gebieen) Befunde.
    for (const praefix of SPFA_PRAEFIXE) {
      if (!klein.startsWith(praefix) || klein.length <= praefix.length + 3) continue;
      const rest = klein.slice(praefix.length);
      const m = PRAET.exec(rest);
      if (m) alts.push({ regel: 'SPFA-R-PV', teile: [rest, `${m[1]}en`] });
    }
    // R-EB: ebenso + Wort
    if (klein.startsWith('ebenso') && klein.length >= 9) alts.push({ regel: 'SPFA-R-EB', teile: [klein.slice(6)] });
    if (alts.length) {
      alternativen.set(token.startOffset, alts);
      for (const alt of alts) for (const teil of alt.teile) extra.add(teil);
    }
  }
  return { alternativen, fremdwort, extraWords: [...extra] };
}

/** Regel, die für das Wort gilt (alle Teile gültig), sonst null. gueltig(wort) -> boolean. */
export function spfaGilt(plan, beginn, gueltig) {
  if (!plan) return null;
  for (const alt of plan.alternativen.get(beginn) ?? []) {
    if (alt.teile.every((teil) => gueltig(teil))) return alt.regel;
  }
  return null;
}

/** Fremdwort-Hinweis für das Wort am Beginn, sonst null. */
export function spfaFremdwort(plan, beginn) {
  return plan?.fremdwort.get(beginn) ?? null;
}
