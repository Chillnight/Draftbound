// W7-GrammatikEngine Paket 8b (K34, Regel DB-DE-ORTHO-0027): getrennt geschriebenes Kompositum aus zwei Substantiven
// („Nebel Schleier“ statt „Nebelschleier“). Kandidat sind zwei unmittelbar benachbarte Wörter mit genau einem Leerzeichen
// dazwischen, beide groß geschrieben (Substantive im Deutschen), beide gültig, keines ein Funktionswort, Titel oder
// Anredewort. Der Befund entsteht erst, wenn der Speller die zusammengeschriebene Form als gültiges Wort annimmt
// (Zerlegung über die Komposita-Logik des Spellers, Aufruf in providers.mjs). Namen und Appositionen werden über Titel-
// und Funktionswortlisten ausgenommen; Vorschläge mit Fugenelement (Ratssaal) kommen vom Speller, nicht von dieser Datei.
import { atSentenceStart } from './chat-context.mjs';
const FUNKTIONSWOERTER = new Set(
  (
    'der die das den dem des ein eine einen einem einer eines kein keine keinen keinem keiner ' +
    'ich du er sie es wir ihr mich dich ihn ihm uns euch mir dir ihnen man jemand niemand nichts etwas alles viel viele wenig wenige ' +
    'manche manchen mancher einige einigen alle allen jeder jede jedes jeden jedem welche welcher welches welchen welchem wer was wen wem wessen ' +
    'dieser diese dieses diesen diesem jener jene jenes jenen jenem mein meine meinen meinem mein dein deine deinen sein seine seinen ' +
    'unser unsere unseren euer eure eurer ihre ihren ihrem sehr ganz nur auch noch schon doch aber und oder denn dann also so hier dort da nun ' +
    'jetzt heute gestern morgen immer nie oft bald erst wieder ja nein mit von bei nach vor aus zu für ohne unter über an auf in im am zum zur ' +
    'beim vom ist sind war waren hat haben hatte wird werden kann können soll muss will wollte gibt bin bist dass ob wenn weil als wie wo ' +
    'warum wieso gab hin her dabei dazu damit darauf daran ab bis seit um durch gegen zwischen während trotz wegen statt laut'
  ).split(/\s+/u)
);
const TITEL_UND_ANREDEN = new Set(
  (
    'herr herrn frau fräulein doktor dr prof professor meister lehrer lehrerin onkel tante vater mutter bruder ' +
    'schwester könig königin kaiser kaiserin fürst fürstin prinz prinzessin graf gräfin baron baronin herzog herzogin hauptmann kapitän ' +
    'admiral general ritter lord lady sir mister mrs sankt abt pater bischof papst kanzler minister bürgermeister präsident pfarrer ' +
    'priester kommandant leutnant oberst major sergeant meisterin frater bruder schwester'
  ).split(/\s+/u)
);
// Mengen- und Maßwörter vor einem Substantiv („ein Stück Brot“, „ein Becher Wasser“): die Verbindung ist eine Wortgruppe.
const MENGENWOERTER = new Set(
  (
    'stück stücke becher krug löffel bund bündel hauch dutzend teller tasse glas gläser flasche paar ' +
    'haufen häufchen fleck fleckchen schluck prise scheibe stange tropfen menge reihe gruppe schar schwarm richtung ' +
    'seite zahl kilo gramm liter meter pfund stunde stunden tag tage monat jahr jahre woche wochen'
  ).split(/\s+/u)
);
const GROSS_WORT = /^\p{Lu}[\p{Ll}ß]{2,}$/u;
/**
 * Kandidaten für getrennt geschriebene Komposita aus zwei Substantiven. tokens: tokenizeWords()-Ergebnis (word, startOffset,
 * endOffset). gueltigWort(word) -> boolean: gültig im Lexikon oder vom Speller als gültig geprüft (ohne Befund).
 * Liefert {start, end, t1, t2, zusammen} je Kandidat; zusammen = t1 + t2 mit kleinem Anfangsbuchstaben des zweiten Wortes.
 */
export function kompositumPaare(text, tokens, { gueltigWort }) {
  const paare = [];
  for (let i = 0; i + 1 < tokens.length; i++) {
    const a = tokens[i];
    const b = tokens[i + 1];
    if (text.slice(a.endOffset, b.startOffset) !== ' ') continue;
    if (!GROSS_WORT.test(a.word) || !GROSS_WORT.test(b.word)) continue;
    const ka = a.word.toLocaleLowerCase('de-DE');
    const kb = b.word.toLocaleLowerCase('de-DE');
    // Groß geschriebene Wörter mitten im Satz sind Substantive („Morgen“, „Frau“ als Grundwort): Funktionswörter zählen
    // nur am Satzanfang, eine Anrede nur als erstes Wort („Frau Schmidt“, „Lord Graves“).
    // Am Satzanfang kann das erste Wort ein Adjektiv sein („Schwarzer Rauch“, „Feine Linien“): kein Befund.
    if (atSentenceStart(text, a.startOffset)) continue;
    if (FUNKTIONSWOERTER.has(ka) || MENGENWOERTER.has(ka)) continue;
    if (TITEL_UND_ANREDEN.has(ka)) continue;
    if (FUNKTIONSWOERTER.has(kb) && atSentenceStart(text, b.startOffset)) continue;
    if (!gueltigWort(a.word) || !gueltigWort(b.word)) continue;
    const zusammen = a.word + b.word.charAt(0).toLocaleLowerCase('de-DE') + b.word.slice(1);
    paare.push({ start: a.startOffset, end: b.endOffset, t1: a.word, t2: b.word, zusammen });
  }
  // Überlappende Paare („Zazosez Eisen Bart“: „Zazosez Eisen“ und „Eisen Bart“) ergäben einen gemeinsamen Befund mit
  // gemischten Vorschlägen. Behalten wird das rechte Paar: die Zerlegung eines Kompositums steht in der Regel am Ende der
  // Namens- oder Adjektivkette davor (Ergebnis der Messung I3 K34, siehe BERICHT).
  const behalten = [];
  for (let i = paare.length - 1; i >= 0; i--) {
    const naechstes = behalten[behalten.length - 1];
    if (naechstes && paare[i].end > naechstes.start) continue;
    behalten.push(paare[i]);
  }
  return behalten.reverse();
}
