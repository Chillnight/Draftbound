// W7-GrammatikEngine: Segmentierung, Zeichen- und Wortlisten (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Abbild der Mengen in language-engine/german-syntax.mjs (SENTENCE_END, OPEN_QUOTES, CLAUSE_BREAK, ABBREVIATIONS,
// Schliesszeichen aus sentences()). Der Paritaetstest vergleicht diese Listen mit dem JS-Quelltext.
// Komplexitaet der Suche: O(Listenlaenge) (hoechstens 40 Eintraege).

/// Satzschlusszeichen (JS SENTENCE_END).
pub const SENTENCE_END: &[&str] = &[".", "!", "?", "…"];

/// Oeffnende Anfuehrungszeichen (JS OPEN_QUOTES).
pub const OPEN_QUOTES: &[&str] = &["„", "“", "«", "»", "\"", "‚", "‹", "›"];

/// Teilsatzgrenzen (JS CLAUSE_BREAK). Der Teilsatzpass ordnet Satzzeichen ueber die Grenztabelle in clauses.rs zu;
/// die Liste dokumentiert die Referenzmenge und wird im Paritaetstest gegen den JS-Quelltext geprueft.
#[allow(dead_code)]
pub const CLAUSE_BREAK: &[&str] = &[",", ";", ":", "–", "—", "(", ")", "[", "]", "/"];

/// Zeichen, die nach einem Satzende noch zum Satz gehoeren (JS sentences()).
pub const SENTENCE_CLOSERS: &[&str] = &["“", "”", "\"", "»", "«", "‘", "’", ")"];

/// Abkuerzungen (JS ABBREVIATIONS, kleingeschrieben verglichen).
/// F4: every entry of more than one letter belongs to exactly one of the two classes below; the single letters are read
/// by their position (boundary.rs). `usf` is new in F4 (it closes a list like `usw`).
pub const ABBREVIATIONS: &[&str] = &[
    "z", "b", "u", "a", "d", "h", "bzw", "ca", "etc", "usw", "dr", "prof", "nr", "str", "vgl",
    "ggf", "evtl", "inkl", "bspw", "sog", "o", "ä", "s", "f", "ff", "hr", "fr", "st", "jh", "mio",
    "mrd", "abs", "art", "kap", "usf",
];

/// F4, named closed class (JS CONTINUING_ABBREVIATIONS): abbreviations that never stand at the end of a sentence. They
/// announce what follows (`bzw.`, `ca.`, `vgl.`, `ggf.`, `evtl.`, `inkl.`, `bspw.`, `sog.`), are a title or a form of
/// address before a name (`Dr.`, `Prof.`, `Hr.`, `Fr.`) or a label before a number (`Nr.`). The stop behind them never
/// ends a sentence inside a paragraph, whatever follows, so that „Fragen Sie ggf. Ihren Arzt.“ stays one sentence.
pub const CONTINUING_ABBREVIATIONS: &[&str] = &[
    "bzw", "ca", "vgl", "ggf", "evtl", "inkl", "bspw", "sog", "dr", "prof", "hr", "fr", "nr",
];

/// F4, named closed class (JS CLOSING_ABBREVIATIONS): abbreviations that can stand at the end of a sentence. They close
/// a list (`usw.`, `etc.`, `usf.`) or name a page, a century, an amount, a street, a paragraph, a saint, an article or a
/// chapter (`ff.`, `Jh.`, `Mio.`, `Mrd.`, `Str.`, `Abs.`, `St.`, `Art.`, `Kap.`). Their stop is also the full stop of the
/// sentence (RW 2024 § 82 E1, § 67 E4) when the word behind it starts a sentence (boundary.rs).
pub const CLOSING_ABBREVIATIONS: &[&str] = &[
    "usw", "etc", "usf", "ff", "jh", "mio", "mrd", "str", "abs", "st", "art", "kap",
];

/// F4, named closed class (JS NOUN_HOMOGRAPHS): entries of the list whose capitalised form is a noun of the language
/// (`die Art`, `das Kap`, `der Sog`). Written with a capital such a word is the noun and its stop ends the sentence as
/// behind any word, unless the position shows the abbreviation: `Sog.` as the first word of its sentence; `Art.` and
/// `Kap.` wherever no new start follows the stop (a number, a lower-case word, a mark that opens nothing: `Art. 5`,
/// `Kap. zwei`, `Art.-Nr.`; boundary.rs, is_noun).
pub const NOUN_HOMOGRAPHS: &[&str] = &["art", "kap", "sog"];

/// Enthaelt die Liste das Zeichen- bzw. Wortstueck `s`? Komplexitaet O(Listenlaenge).
pub fn in_list(list: &[&str], s: &str) -> bool {
    list.contains(&s)
}

/// Anfuehrungszeichen fuer die Vorausschau der Erwaehnungen (JS is_quote_mark: OPEN_QUOTES oder ”).
/// Komplexitaet O(Listenlaenge).
pub fn is_quote_mark(s: &str) -> bool {
    in_list(OPEN_QUOTES, s) || s == "”"
}
