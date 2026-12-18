// W7-GrammatikEngine RP-S: Kontext für den Speller im Produktpfad (providers.mjs, runHunspellProvider).
// Der Speller prüft jedes Wort ohne Satzzeichen (tokenizeWords). Diese Datei liest den Text um das Wort und legt fest, welche
// zusätzlichen Wörter geprüft werden und wann ein Befund entfällt:
//   (a) Punktform: folgt dem Wort unmittelbar ein Punkt und ist „Wort.“ ein Kürzel mit Punkt (kuerzelBasis), gilt die Punktform
//       („Dr.“, „usw.“, „Bahnhofstr.“). Ohne Punkt bleibt das Wort ein Befund („Dr“). Hat die Punktform selbst einen Befund,
//       bleibt es beim Befund des Wortes. OT3 S2: am Satzanfang steht das Kürzel großgeschrieben („Evtl.“, „Ggf.“, „Usw.“); es gilt, wenn die
//       Kleinform mit Punkt in den Kürzeldaten steht (kuerzelBasis) und die großgeschriebene Punktform selbst gültig ist. Keine neuen Wörter.
//       F7b R1: mitten im Satz („Wir fahren Bzw. gehen“) gilt die großgeschriebene Form nicht; capitalisedAbbreviationInSentence sagt der
//       Gruppe (m) von speller-genre.mjs, dass der Speller sie dann trotz der Abkürzungsevidenz urteilt.
//   (b) Mehrteilige Kürzel mit Leerzeichen („z. B.“, „i. d. R.“): die Teile sind kein Befund, wenn die ganze Folge in
//       MEHRTEILIG_KUERZEL steht.
//   (c) Ergänzungsstrich („Schul- und Hochschulen“, „Vor- oder Nachteile“, „Deutsch-, Englisch- und Polnischkenntnisse“;
//       rückwärts „Bahnhofsvorplatz und -halle“): das Teilwort mit Strich entfällt, wenn eine Ergänzung gültig ist. Vorwärts:
//       Teilwort + Endstück des Partnerwortes; rückwärts: Anfangsstück des Partnerwortes + Teilwort. Ohne Konjunktion (und,
//       oder, sowie, bzw.) oder Komma-Reihe gibt es keine Ergänzung.
// Die Punktformen und Ergänzungen werden als eigene Wörter an den Speller gegeben (extraWords); deren Gültigkeit entscheidet.
// Pure: keine Ein- und Ausgabe; der Aufrufer prüft die Wörter.
import { kuerzelBasis, kuerzelBasisGross, lowerCaseAbbreviationOf } from './orthos/gl7c-regeln.mjs';
import { MEHRTEILIG_KUERZEL } from './orthos/rps-regeln.mjs';

const KONJUNKTIONEN = new Set(['und', 'oder', 'sowie', 'bzw', 'beziehungsweise']);
const SPATIUM = /^\s+$/u;
const KOMMA_GAP = /^\s*,\s*$/u;
const KONJUNKTION_GAP = /^\.?\s+$/u; // nach „bzw“ folgt der Abkürzungspunkt
const KURZTEIL = /^\p{L}{1,3}$/u;
const MAX_KETTE = 8;
const MAX_MEHRTEIL = 4;

// Satzanfang: Textanfang, nach Satzende oder Doppelpunkt, Zeilenumbruch oder öffnendem Anführungszeichen (nur Leerraum dazwischen).
const SATZENDE_DAVOR = /(?:^\s*|[.!?…:\n]\s*|[„“"»«‚‘'(\[]\s*)$/u;
/** OT3 S2: die großgeschriebene Punktform („Evtl.“) am Satzanfang, wenn die Kleinform mit Punkt ein Kürzel ist; sonst null. */
function satzanfangPunktform(text, token) {
  const first = token.word.charAt(0);
  if (token.word.length < 2 || first === first.toLowerCase() || token.word.slice(1) !== token.word.slice(1).toLowerCase()) return null;
  if (!SATZENDE_DAVOR.test(text.slice(0, token.startOffset))) return null;
  return kuerzelBasisGross(`${token.word}.`) === null ? null : `${token.word}.`;
}

// F7b R1: the characters after which SATZENDE_DAVOR sees a sentence start (sentence end, colon, line break, opening quotation mark or bracket).
const SENTENCE_START_MARK = /[.!?…:\n„“"»«‚‘'([]/u;
const WORD_OF_TWO_LETTERS = /\p{L}{2,}/u;

// Condition of E42: more places that are no "inside a sentence" (RW 2024 § 54(5): a Gliederungsangabe is not part of the following Ganzsatz,
// so the next word is capitalised, "dies gilt auch für Überschriften"; example there: "c) Vgl. Anlage 3, Ziffer 7.").
// The item start: the text start or the last mark of ITEM_START_MARK (also an abbreviation stop, as on delivery 2: F7-L2-R2, E86).
// (1) List label at the start of an item: the closed class of label shapes isListLabelShape (one letter, a doubled letter such as "aa", or a
//     Roman numeral, in one case) in the closed class of enclosures LIST_ITEM_LABEL: closed by a bracket ("ii)", "(iv)", "aa)") or, since
//     F7-L2-R1, enclosed in square brackets ("[ii]"); before it only blanks and bullets and, since F7-L2-R1, an opening quotation mark right
//     before the label ("„ii) Ggf. …“"). A label inside a sentence ("Wir brauchen (i) Brot und (ii) Ggf. …", "… [ii] Ggf. …") is no start.
// (1b) Heading at the start of an item (F7-L2-R1, HEADING_BEFORE_TAB): one capitalised word and a number, closed by a tab ("Schritt 2<tab>Ggf.
//     …"); the text behind the tab starts the item. The tab is the evidence: behind a blank the number belongs to the sentence ("Schritt 2 Ggf.").
const ITEM_START_MARK = /[.!?…:\n]/u;
const LIST_ITEM_LABEL = /^[\s\-–—•*]*[„“"»«‚‘']?(?:[([]?(\p{L}+)\)|\[(\p{L}+)\])\s+$/u;
const HEADING_BEFORE_TAB = /^[\s\-–—•*]*\p{Lu}\p{L}*\p{Zs}+\d+\t[\t ]*$/u;
const ROMAN_NUMERAL = /^m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/u;
function isListLabelShape(label) {
  const lower = label.toLowerCase();
  if (label !== lower && label !== label.toUpperCase()) return false;
  return label.length === 1 || (label.length === 2 && lower[0] === lower[1]) || ROMAN_NUMERAL.test(lower);
}
// (2) Lead word: the closed class POSTSCRIPT_LEAD_WORD (the lead words of a postscript or a note in a letter, "PS", "PPS" and "NB", in
//     capitals), alone between the last sentence-start mark and the abbreviation ("PS Ggf. komme ich später vorbei."). Not the same word inside
//     a sentence ("90 PS Bzw. mehr").
const POSTSCRIPT_LEAD_WORD = /^\s*(?:P?PS|NB)\s+$/u;

/**
 * F7b R1: the capitalised spelling of a lower case data abbreviation inside a sentence ("Wir fahren Bzw. gehen", "Er notierte – Vgl. oben"). The full
 * stop follows, the word is the capitalised form of an abbreviation of the data written in lower case (lowerCaseAbbreviationOf: the eleven of
 * KUERZEL_RPS such as bzw., ggf., inkl.), and a word of at least two letters stands between the mark of the last sentence start of its line
 * (SENTENCE_START_MARK, or the text start) and the abbreviation. Not inside a sentence: a sentence start of satzanfangPunktform, and the start of a list
 * item or heading where only a mark or digits stand before it ("- Ggf. mitbringen", "12 Ff. der Anleitung"), a list label at the start of an item
 * ("ii) Ggf. einpacken", "[ii] Ggf.", LIST_ITEM_LABEL), a heading closed by a tab ("Schritt 2<tab>Ggf.", HEADING_BEFORE_TAB) and a postscript lead
 * word ("PS Ggf. komme ich", POSTSCRIPT_LEAD_WORD). The speller judges such a form (an
 * error, see speller-genre.mjs group (m)); the abbreviation evidence keeps the word for the core and the sentence-start decision.
 * token: a tokenizeWords token of `text` ({ word, startOffset, endOffset }).
 */
export function capitalisedAbbreviationInSentence(text, token) {
  if (text.charAt(token.endOffset) !== '.' || lowerCaseAbbreviationOf(token.word) === null) return false;
  let itemStart = token.startOffset;
  while (itemStart > 0 && !ITEM_START_MARK.test(text.charAt(itemStart - 1))) itemStart--;
  const itemLead = text.slice(itemStart, token.startOffset);
  const label = LIST_ITEM_LABEL.exec(itemLead);
  if ((label && isListLabelShape(label[1] ?? label[2])) || HEADING_BEFORE_TAB.test(itemLead)) return false;
  let start = token.startOffset;
  while (start > 0 && !SENTENCE_START_MARK.test(text.charAt(start - 1))) start--;
  const before = text.slice(start, token.startOffset);
  return WORD_OF_TWO_LETTERS.test(before) && !POSTSCRIPT_LEAD_WORD.test(before);
}

/** Ein Teilwort mit Ergänzungsstrich: direkt nach dem Wort ein Strich, danach Leerzeichen, Komma oder Textende. */
function hatStrich(text, token) {
  if (text.charAt(token.endOffset) !== '-') return false;
  const danach = text.charAt(token.endOffset + 1);
  return danach === '' || /[\s,]/u.test(danach);
}

/** Vorwärts („Schul- und Hochschulen“): Teilwörter mit Strich bis zum Partnerwort. Null ohne Ergänzung. */
function vorwaertsKette(text, tokens, i) {
  const teile = [i];
  let j = i;
  for (let schritt = 0; schritt < MAX_KETTE; schritt++) {
    const naechster = j + 1;
    if (naechster >= tokens.length) return null;
    const luecke = text.slice(tokens[j].endOffset + 1, tokens[naechster].startOffset);
    if (KOMMA_GAP.test(luecke)) {
      // Komma-Reihe („Deutsch-, Englisch- und …“): nur ein weiteres Teilwort mit Strich
      if (!hatStrich(text, tokens[naechster])) return null;
      teile.push(naechster);
      j = naechster;
      continue;
    }
    if (!SPATIUM.test(luecke) || !KONJUNKTIONEN.has(tokens[naechster].word)) return null;
    const partner = naechster + 1;
    if (partner >= tokens.length) return null;
    if (!KONJUNKTION_GAP.test(text.slice(tokens[naechster].endOffset, tokens[partner].startOffset))) return null;
    if (hatStrich(text, tokens[partner])) {
      teile.push(partner);
      j = partner;
      continue;
    }
    return { teile, partner };
  }
  return null;
}

/** Rückwärts („Bahnhofsvorplatz und -halle“): das Partnerwort vor der Konjunktion, oder null. */
function rueckwaertsPartner(text, tokens, i) {
  const t = tokens[i];
  if (text.charAt(t.startOffset - 1) !== '-') return null;
  if (!SPATIUM.test(text.charAt(t.startOffset - 2) || '')) return null;
  const konjunktion = i - 1;
  if (konjunktion < 1 || !KONJUNKTIONEN.has(tokens[konjunktion].word)) return null;
  if (!KONJUNKTION_GAP.test(text.slice(tokens[konjunktion].endOffset, t.startOffset - 1))) return null;
  const partner = konjunktion - 1;
  if (!SPATIUM.test(text.slice(tokens[partner].endOffset, tokens[konjunktion].startOffset))) return null;
  if (hatStrich(text, tokens[partner])) return null;
  return partner;
}

/**
 * Plan der Kontextprüfungen für einen Text (tokens: tokenizeWords-Ausgabe, aufsteigend).
 * Rückgabe: { byStart: Map<Beginn, { periodForm?, rescue: string[] }>, exempt: Set<Beginn>, extraWords: string[] }
 *   byStart  Wörter mit Punktform oder Ergänzung (Schlüssel: Beginn des Wortes im Text)
 *   exempt   Teile mehrteiliger Kürzel, die nie befundet werden
 *   extraWords  alle Punktformen und Ergänzungen, die der Speller zusätzlich prüfen soll
 */
export function speltkontextPlan(text, tokens) {
  const byStart = new Map();
  const exempt = new Set();
  const extra = new Set();
  const eintrag = (beginn) => {
    let value = byStart.get(beginn);
    if (value === undefined) {
      value = { rescue: [] };
      byStart.set(beginn, value);
    }
    return value;
  };
  if (!Array.isArray(tokens) || tokens.length === 0) return { byStart, exempt, extraWords: [] };

  // (a) Punktform
  tokens.forEach((token) => {
    if (text.charAt(token.endOffset) !== '.') return;
    const punktform = kuerzelBasis(`${token.word}.`) === null ? satzanfangPunktform(text, token) : `${token.word}.`;
    if (punktform === null) return;
    eintrag(token.startOffset).periodForm = punktform;
    extra.add(punktform);
  });

  // (b) Mehrteilige Kürzel: Folge aus Kurzteilen mit „. “ dazwischen, die mit einem Punkt endet
  for (let i = 0; i < tokens.length; i++) {
    if (!KURZTEIL.test(tokens[i].word)) continue;
    let last = i;
    while (
      last + 1 < tokens.length &&
      last - i + 1 < MAX_MEHRTEIL &&
      text.slice(tokens[last].endOffset, tokens[last + 1].startOffset) === '. ' &&
      KURZTEIL.test(tokens[last + 1].word)
    )
      last++;
    // The longest chain that ends in a full stop and is a listed abbreviation: a short word behind the abbreviation ("d. h. wir gehen")
    // lengthens the chain of short parts but is no part of it.
    const listed = (end) =>
      text.charAt(tokens[end].endOffset) === '.' &&
      MEHRTEILIG_KUERZEL.has(
        tokens
          .slice(i, end + 1)
          .map((token) => token.word)
          .join('. ') + '.'
      );
    while (last > i && !listed(last)) last--;
    if (last === i) continue;
    for (let k = i; k <= last; k++) exempt.add(tokens[k].startOffset);
    i = last;
  }

  // (c) Ergänzungsstrich: Teilwörter mit Strich und Partnerwort; die Ergänzungen sind die Kandidaten.
  tokens.forEach((token, i) => {
    if (exempt.has(token.startOffset)) return;
    if (hatStrich(text, token)) {
      const kette = vorwaertsKette(text, tokens, i);
      if (kette === null) return;
      const partnerWort = tokens[kette.partner].word;
      for (const index of kette.teile) {
        const teil = tokens[index].word;
        const liste = eintrag(tokens[index].startOffset).rescue;
        for (let k = 1; k < partnerWort.length; k++) {
          const suffix = partnerWort.slice(k);
          if (suffix.length < 2) continue;
          const ergaenzung = teil + suffix;
          if (!liste.includes(ergaenzung)) liste.push(ergaenzung);
          extra.add(ergaenzung);
        }
      }
      return;
    }
    const partner = rueckwaertsPartner(text, tokens, i);
    if (partner === null) return;
    const partnerWort = tokens[partner].word;
    const liste = eintrag(token.startOffset).rescue;
    for (let k = 2; k < partnerWort.length; k++) {
      const praefix = partnerWort.slice(0, k);
      const ergaenzung = praefix + token.word;
      if (!liste.includes(ergaenzung)) liste.push(ergaenzung);
      extra.add(ergaenzung);
    }
  });

  return { byStart, exempt, extraWords: [...extra] };
}

/**
 * True, wenn der Kontext diesen Befund aufhebt: die Punktform oder eine Ergänzung ist gültig. gueltig(wort) muss true liefern,
 * wenn das Wort geprüft wurde und keinen Befund hat.
 */
export function kontextGilt(plan, beginn, gueltig) {
  const value = plan.byStart.get(beginn);
  if (value === undefined) return false;
  if (value.periodForm !== undefined && gueltig(value.periodForm) === true) return true;
  return value.rescue.some((wort) => gueltig(wort) === true);
}
