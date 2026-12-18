// W7-GrammatikEngine RK24-2 (T2): Projektwortformen im Rechtschreibweg (providers.mjs, runHunspellProvider).
// Projektwörter (Projektlexikon, Welt) werden zusätzlich zu den Formen aus project-forms.mjs in diesen Formen erkannt:
//   (a) Apostroph-Genitiv: Eva's, Eva’s, Veyra's. Die Rechtschreibung des Apostrophs prüft weiter die Zeichenregel
//       (Hans's bleibt dort ein sicherer Fehler), nicht der Speller.
//   (b) Ableitung auf -sche/-schen/-scher/-sches/-schem von einem Personennamen: Kaldor'sche, Kaldor’sche (Großschreibung mit
//       Apostroph) und kaldorsche, kaldorschen (Kleinschreibung ohne Apostroph). Großschreibung ohne Apostroph (Kaldorsche) bleibt
//       ein Befund.
//   (c) Projektwort als Erstglied einer Zusammensetzung, auch kleingeschrieben (glimmerfelsgraue) und mit Fugenelement
//       (Dornfestenwache, Kaldorsburg), soweit der Rest als Wort gilt. Der Rest wird vom Speller geprüft (Zusatzwörter);
//       Substantive mit großem, Adjektive und Verben mit kleinem Anfangsbuchstaben.
// Tippfehler bleiben Befunde: ein anderer Stamm („Kaldorr'sche“), eine andere Endung („kaldorsch“) und ein ungültiger Rest
// („Kaldorturmm“) erfüllen kein Muster. Pure Datei: der Aufrufer prüft die Teile (extraWords) mit dem Speller.
const SCHE = new Set(['sche', 'schen', 'scher', 'sches', 'schem']);
const MIN_ERSTGLIED = 4;
const MIN_REST = 4;
// Reste, die nur Bruchstücke der Ableitung -sche sind (Kaldor + s + che): keine Zusammensetzung
const SCHE_REST = new Set(['che', 'chen', 'cher', 'ches', 'chem']);
const FUGEN = Object.freeze(['', 's', 'es', 'n', 'en']);
const APOS = /['’]/u;

const klein = (wort) => wort.charAt(0).toLocaleLowerCase('de-DE') + wort.slice(1);
const gross = (wort) => wort.charAt(0).toLocaleUpperCase('de-DE') + wort.slice(1);

/** Index der Basen: exakte Schreibung und Schreibung mit kleinem Anfangsbuchstaben (nur einteilige Basen). */
function basenIndex(overlay) {
  const bases = Array.isArray(overlay?.bases) ? overlay.bases : [];
  const exakt = new Set();
  const kleinZuBasis = new Map();
  for (const basis of bases) {
    if (typeof basis !== 'string' || basis.length < 2 || /[\s.@]/u.test(basis)) continue;
    exakt.add(basis);
    const k = klein(basis);
    if (!kleinZuBasis.has(k)) kleinZuBasis.set(k, basis);
  }
  return { exakt, kleinZuBasis };
}

/**
 * Plan für die Wörter eines Textes. tokens: tokenizeWords()-Ergebnis. overlay: lexicon.projectOverlay (bases).
 * Rückgabe wie spfaPlan: { alternativen: Map<startOffset, [{ regel, teile }]>, extraWords: string[] }. Ein Alternativeintrag
 * mit leerer Teileliste gilt ohne Speller (Apostroph-Genitiv, -sche).
 */
export function projektPlan(text, tokens, overlay) {
  const alternativen = new Map();
  const extra = new Set();
  const leer = { alternativen, extraWords: [] };
  if (!overlay || !Array.isArray(overlay.bases) || overlay.bases.length === 0) return leer;
  const { exakt, kleinZuBasis } = basenIndex(overlay);
  if (exakt.size === 0) return leer;
  for (const token of Array.isArray(tokens) ? tokens : []) {
    const wort = String(token.word ?? '').normalize('NFC');
    if (wort.length < 4) continue;
    const alts = [];
    // (a) Apostroph-Genitiv: Basis + 's
    const ma = /^(.+?)['’]s$/u.exec(wort);
    if (ma && exakt.has(ma[1])) alts.push({ regel: 'PRJ-GEN-APOSTROPH', teile: [] });
    // (b) Ableitung auf -sche …
    const mb = /^(.+?)(['’]?)(sche|schen|scher|sches|schem)$/u.exec(wort);
    if (mb && SCHE.has(mb[3])) {
      const [, stamm, apostroph] = mb;
      if (apostroph !== '' && exakt.has(stamm)) alts.push({ regel: 'PRJ-SCHE-APOSTROPH', teile: [] });
      else if (
        apostroph === '' &&
        !APOS.test(stamm) &&
        /^\p{Ll}/u.test(stamm) &&
        kleinZuBasis.has(stamm) &&
        /^\p{Lu}/u.test(kleinZuBasis.get(stamm))
      )
        alts.push({ regel: 'PRJ-SCHE-KLEIN', teile: [] });
    }
    // (c) Projektwort als Erstglied (Anfangsbuchstabe des Erstglieds wie im Wort)
    if (alts.length === 0 && wort.length >= MIN_ERSTGLIED + MIN_REST && !APOS.test(wort) && !wort.includes('-')) {
      const kleinAnfang = /^\p{Ll}/u.test(wort);
      for (let laenge = MIN_ERSTGLIED; laenge <= wort.length - MIN_REST; laenge++) {
        const kopf = wort.slice(0, laenge);
        for (const fuge of FUGEN) {
          if (fuge !== '' && !kopf.endsWith(fuge)) continue;
          const stamm = fuge === '' ? kopf : kopf.slice(0, -fuge.length);
          if (stamm.length < MIN_ERSTGLIED) continue;
          // n nur nach Wort auf -e, en nur nach Wort ohne -e (Fuge zur Basis passend)
          if (fuge === 'n' && !stamm.endsWith('e')) continue;
          if (fuge === 'en' && stamm.endsWith('e')) continue;
          const basis = kleinAnfang ? kleinZuBasis.get(stamm) : exakt.has(stamm) ? stamm : null;
          if (!basis) continue;
          // Fugenlos mit großem Anfang ist Sache des Spellers (Erstglied BEGIN, orthos/compound.mjs); hier nur ergänzende Fälle:
          // kleiner Anfang (Adjektiv, Verb) und Fugenelement. Eine Gruppe hat genau eine Schreibung des Rests (die Wortsammlung
          // des Spellers fasst nach Kleinschreibung zusammen): Substantiv groß, Adjektiv und Verb klein.
          if (!kleinAnfang && fuge === '') continue;
          const rest = wort.slice(laenge);
          if (rest.length < MIN_REST || !/^\p{Ll}/u.test(rest) || (fuge === 's' && SCHE_REST.has(rest))) continue;
          alts.push({ regel: 'PRJ-ERSTGLIED', teile: [kleinAnfang ? rest : gross(rest)] });
        }
      }
    }
    if (alts.length) {
      alternativen.set(token.startOffset, alts);
      for (const alt of alts) for (const teil of alt.teile) extra.add(teil);
    }
  }
  leer.extraWords = [...extra];
  return leer;
}

/** Zwei Pläne (spfaPlan, projektPlan, adressPlan …) zu einem zusammenführen: gleiche Form, Alternativen werden angehängt. */
export function planZusammen(...plaene) {
  const alternativen = new Map();
  const extra = new Set();
  let fremdwort = null;
  for (const plan of plaene) {
    if (!plan) continue;
    for (const [beginn, alts] of plan.alternativen ?? [])
      alternativen.set(beginn, [...(alternativen.get(beginn) ?? []), ...alts]);
    for (const wort of plan.extraWords ?? []) extra.add(wort);
    fremdwort ??= plan.fremdwort ?? null;
  }
  return { alternativen, fremdwort: fremdwort ?? new Map(), extraWords: [...extra] };
}
