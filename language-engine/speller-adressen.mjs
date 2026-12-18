// W7-GrammatikEngine RK24-2 (T3): Web-Adressen, E-Mail-Adressen, Dateinamen, @-Namen und Kürzel mit Punkt als ein Token.
// Pure Datei: keine Ein- und Ausgabe. Aufrufer: providers.mjs (Speller: kein Befund auf Teilen) und
// orthos-grammar/provider.mjs (Kern: kein Befund, der ganz innerhalb einer Adresse liegt, z. B. die Großschreibregel auf „.org“).
//
// Erkannt werden (nur gesicherte Formen, keine Wortliste):
//   URL mit Schema (https://…), www-Adresse, E-Mail-Adresse (name@domain.tld), Domain mit bekannter Endung (kripo-kiel.de,
//   beispiel.org, polizei.hamburg.de), Dateiname mit bekannter Dateiendung (bericht.pdf), @-Name (@aldwyn_2020).
// Eine Domain braucht eine Endung aus der geschlossenen Liste TLD (kleingeschrieben, danach kein Buchstabe, Ziffer oder Strich);
// ein Tippfehler in der Endung („beispiel.orgg“) ist keine Domain und bleibt ein Befund. Der Satzpunkt nach der Adresse gehört
// nicht zur Adresse; ein kleiner Satzanfang danach bleibt prüfbar.
// Außerdem: „St.“ (Sankt) vor einem Großwort („St. Pauli“) und Ziffer-Prozent-Suffixe („100%ig“), die der Speller zerlegt.
const TLD =
  'de|com|org|net|eu|info|biz|edu|gov|at|ch|nl|fr|uk|us|io|co|tv|app|dev|online|shop|berlin|hamburg|koeln|bayern|ruhr|nrw|cc|me|xyz';
const ENDE = String.raw`(?![\p{L}\p{N}-])`;
const PFAD = String.raw`(?:\/[^\s<>"„“”»«]*)?`;
const VOR = String.raw`(?<![\p{L}\p{N}@.\/_-])`;
const MUSTER = [
  // Ohne Anfangsgrenze wird bei langen Nicht-Adressen derselbe Rest für jeden Buchstaben erneut durchsucht.
  {
    art: 'email',
    re: /(?<![\p{L}\p{N}._%+@-])[\p{L}\p{N}][\p{L}\p{N}._%+-]*@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu,
  },
  { art: 'url', re: /(?<![\p{L}\p{N}])(?:https?|ftp):\/\/[^\s<>"„“”»«]+/giu },
  { art: 'www', re: new RegExp(String.raw`${VOR}www\.[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*${PFAD}`, 'giu') },
  {
    art: 'domain',
    re: new RegExp(
      String.raw`${VOR}[\p{L}\p{N}][\p{L}\p{N}-]*(?:\.[\p{L}\p{N}][\p{L}\p{N}-]*)*\.(?:${TLD})${ENDE}${PFAD}`,
      'gu'
    ),
  },
  {
    art: 'datei',
    re: new RegExp(
      String.raw`${VOR}[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|jpe?g|png|gif|zip|rar|mp[34]|exe|html?|md|odt|rtf|json|xml|svg|epub|mobi)${ENDE}`,
      'giu'
    ),
  },
  { art: 'atname', re: /(?<![\p{L}\p{N}])@[\p{L}\p{N}_.]*[\p{L}\p{N}_]/gu },
];
// Satzzeichen am Ende einer Adresse gehören nicht dazu („…www.beispiel.org.“, „…/seite)“).
const SCHWANZ = /[.,;:!?)\]}'’“”»«]+$/u;

/** Spannen der Adressen im Text: [{ start, end, art }] (end exklusiv), nach Beginn sortiert, ohne Überlappung. */
export function adressSpannen(text) {
  const value = String(text ?? '');
  if (value.length < 4 || !/[.@]/u.test(value)) return [];
  const treffer = [];
  for (const { art, re } of MUSTER) {
    re.lastIndex = 0;
    for (const m of value.matchAll(re)) {
      let ende = m.index + m[0].length;
      const schwanz = SCHWANZ.exec(m[0]);
      if (schwanz) ende -= schwanz[0].length;
      if (ende - m.index < 3) continue;
      treffer.push({ start: m.index, end: ende, art });
    }
  }
  treffer.sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  for (const t of treffer) {
    const letzte = out[out.length - 1];
    if (letzte && t.start < letzte.end) {
      if (t.end > letzte.end) letzte.end = t.end;
      continue;
    }
    out.push({ ...t });
  }
  return out;
}

const PROZENT_SUFFIX = new Set(['ig', 'ige', 'iger', 'igen', 'iges', 'igem']);

/**
 * Plan für den Speller: Beginn-Offsets der Tokens (tokenizeWords), die zu einer Adresse, zu „St.“ vor einem Großwort oder zu
 * einem Ziffer-Prozent-Suffix gehören. Rückgabe: Map<startOffset, art>.
 */
export function adressTokens(text, tokens, spannen = adressSpannen(text)) {
  const out = new Map();
  const value = String(text ?? '');
  let k = 0;
  for (const token of Array.isArray(tokens) ? tokens : []) {
    while (k < spannen.length && spannen[k].end <= token.startOffset) k++;
    if (k < spannen.length && token.startOffset >= spannen[k].start && token.startOffset < spannen[k].end) {
      out.set(token.startOffset, spannen[k].art);
      continue;
    }
    // St. + Großwort (Sankt): „St. Galler“, „St. Pauli“
    if (
      token.word === 'St' &&
      value[token.endOffset] === '.' &&
      /^\s+\p{Lu}/u.test(value.slice(token.endOffset + 1, token.endOffset + 4))
    ) {
      out.set(token.startOffset, 'sankt');
      continue;
    }
    // 100%ig: Ziffer, Prozentzeichen, Suffix
    if (
      PROZENT_SUFFIX.has(token.word) &&
      value[token.startOffset - 1] === '%' &&
      /\d/u.test(value[token.startOffset - 2] ?? '')
    )
      out.set(token.startOffset, 'prozent');
  }
  return out;
}

/** True, wenn der Bereich [start, end) ganz innerhalb einer Adresse liegt (für Kernbefunde). */
export function inAdresse(spannen, start, end) {
  for (const s of spannen) {
    if (s.start > start) break;
    if (start >= s.start && end <= s.end) return true;
  }
  return false;
}

/**
 * Text für den Grammatikkern: jede Adresse mit Punkt oder @ (nicht der @-Name) wird durch ein gleich langes Wort ersetzt (Satzzeichen und Sonderzeichen werden zu „x“,
 * der erste Buchstabe wird groß), damit der Satzschnitt des Kerns den Punkt in „beispiel.org“ nicht als Satzende liest und kein
 * Satzanfangs- oder Zeichenbefund an der Adresse entsteht. Die Länge in UTF-16-Einheiten und alle Offsets bleiben gleich.
 */
export function maskiereAdressen(text, spannen = adressSpannen(text)) {
  const value = String(text ?? '');
  if (!spannen.length) return value;
  let out = '';
  let pos = 0;
  for (const s of spannen) {
    // @-Namen enthalten keinen Punkt, den der Satzschnitt trennen könnte: sie bleiben unverändert (nur Befunde darin entfallen).
    if (s.art === 'atname') continue;
    out += value.slice(pos, s.start);
    const roh = value.slice(s.start, s.end);
    // Buchstaben und Ziffern bleiben, alles andere wird zu „x“ (gleiche Länge in UTF-16-Einheiten)
    const maske = [...roh]
      .map((zeichen) => (/[\p{L}\p{N}]/u.test(zeichen) ? zeichen : 'x'.repeat(zeichen.length)))
      .join('');
    // Großschreibung kann expandieren (ß -> SS, ﬀ -> FF). Maskierung darf niemals Offsets verschieben.
    const erster = maske.charAt(0).toLocaleUpperCase('en');
    out += /^\p{L}/u.test(maske) ? (erster.length === 1 ? erster : 'X') + maske.slice(1) : maske;
    pos = s.end;
  }
  return out + value.slice(pos);
}
