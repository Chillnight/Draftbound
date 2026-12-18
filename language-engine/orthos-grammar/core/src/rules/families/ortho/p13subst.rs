// W7-GrammatikEngine P13 SUBST (RK24-P4-P13-LEITFADEN, Abschnitt P13), vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36).
// Substantivierung nur bei eindeutigem Signal (Artikel, Possessiv, Präposition, feste Wendung) und einem Folgewort, das kein
// Nomen ist. Unbekannte Folgewörter (ohne Lesart) verhindern den Befund. Duden- und RW2024-Varianten (auf englisch) werden nie
// gemeldet; Ellipsen mit Bezugsnomen (das rote Auto und das blaue) bleiben still. Präzision vor Recall. Keine Wortausnahmelisten:
// die Befunde hängen an Konstrukt und Lesart, nicht an einzelnen Wörtern (ausgenommen die geschlossenen Listen der Regel selbst).
//   OG-DE-ORTHO-0060 (wahrscheinlich): Infinitiv nach das/dem/des oder Possessiv, danach Präposition, Artikel, Konjunktion oder finites Verb.
//   OG-DE-GROSS-0010 (sicher): Farbadjektiv nach Präposition oder Artikel ohne Nomen („in blau“, „in weiß“).
//   OG-DE-GROSS-0011 (sicher): Sprachbezeichnung nach Artikel, Possessiv oder im/ins, ohne Nomen danach („Ihr englisch war“).
//   OG-DE-GROSS-0012 (sicher bzw. wahrscheinlich): Zahlwort als Nomen („eine drei“, „lauter einsen“, „auf die vier“ vor Satzzeichen).
//   OG-DE-GROSS-0013 (sicher): feste Adverbien als Nomen („im voraus“, „das hier und jetzt“, „kein übermorgen“).
//   OG-DE-GROSS-0014 (sicher): nominalisierte Wendung mit Bindestrich („das Als ob“ → „das Als-ob“).
//   OG-DE-GROSS-0015 (wahrscheinlich): substantiviertes Adjektiv nach Determinierer oder „im allgemeinen“, nur bei Satzende oder
//   finitem Verb direkt danach und ohne mögliches Bezugsnomen im selben oder vorigen Satz.
// Vorhandene Regel OG-DE-ORTHO-0002 bleibt zuständig für Infinitive nach Präposition und Artikel (dort wird nicht doppelt gemeldet).
use super::numeral_adjective::is_numeral_adjective;
use super::{eine_lesart, gross, klein, Fund, Sicht};
use crate::contract::{EditSafety, Kind, Lexicon, Region, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

// RK24-P13R: Konstrukte statt Wortausnahmen. Neu: Schreibungsepoche auf Dokumentebene (nur bei starker Evidenz, nur für GROSS-0013 und -0015),
// ORTHO-0060 nur mit nominalem Folgewort (Präposition oder Artikel ohne Nominativlesart), GROSS-0010/-0011 ohne Partizip, Koordination oder
// Ellipse, GROSS-0012 nur nach unbestimmtem Artikel und ohne Bindestrich, GROSS-0016 (ORTH-D-013, adverbial gebrauchtes Adjektiv) in enger Form.
const KONF_SICHER: u16 = 900;
const KONF_WAHRSCHEINLICH: u16 = 850;

/// Satzzeichen zwischen zwei Wörtern (oder nach dem letzten Wort) für die Satzgrenze.
const SATZZEICHEN: &[char] = &[
    '.', ',', ';', ':', '!', '?', '"', '“', '”', '„', '‚', '‘', '’', '\'', '(', ')', '–', '—', '…',
];

const ARTIKEL_VOR_INF: &[&str] = &["das", "dem", "des"];
const POSSESSIV_VOR_INF: &[&str] = &["mein", "dein", "sein", "ihr", "unser", "euer"];
/// Präpositionen, bei denen ORTHO-0002 („für das begeistern“) den Infinitiv bereits nominalisiert.
const PRAEP_VOR_ARTIKEL_0002: &[&str] = &[
    "nach", "vor", "bei", "trotz", "wegen", "über", "für", "ohne", "durch", "gegen", "unter",
];
/// Verben der Wahrnehmung und Veranlassung: „ich sah das kommen“ ist ein Akkusativ mit Infinitiv, kein Nomen.
const WAHRNEHMUNG_LEMMA: &[&str] = &[
    "sehen",
    "hören",
    "lassen",
    "fühlen",
    "spüren",
    "erleben",
    "beobachten",
    "bemerken",
    "wahrnehmen",
    "empfinden",
    "helfen",
];

const FARBE: &[&str] = &[
    "rot",
    "blau",
    "grün",
    "gelb",
    "schwarz",
    "weiß",
    "grau",
    "braun",
    "beige",
    "lila",
    "rosa",
    "orange",
    "violett",
    "türkis",
    "anthrazit",
    "ocker",
];
const FARBE_PRAEP: &[&str] = &["in", "bei", "auf", "nach", "mit", "aus", "für"];
const FARBE_ARTIKEL: &[&str] = &[
    "das", "dem", "des", "ein", "eine", "einem", "einen", "einer", "eines",
];

const SPRACHE: &[&str] = &[
    "deutsch",
    "englisch",
    "französisch",
    "spanisch",
    "italienisch",
    "russisch",
    "chinesisch",
    "japanisch",
    "türkisch",
    "arabisch",
    "niederländisch",
    "polnisch",
    "griechisch",
    "schwedisch",
    "portugiesisch",
    "dänisch",
    "norwegisch",
    "finnisch",
    "ungarisch",
    "tschechisch",
    "hebräisch",
    "persisch",
];
const SPRACH_ENDUNG: &[&str] = &["", "e", "en", "em", "er", "es"];
const ARTIKEL_SPRACHE: &[&str] = &["das", "dem", "des"];
const KONTRAKTION_SPRACHE: &[&str] = &["im", "ins"];
const POSSESSIV_SPRACHE: &[&str] = &["mein", "dein", "sein", "ihr", "unser", "euer"];

const ZAHLWORT: &[&str] = &[
    "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf",
    "zwölf",
];
const UNBESTIMMT_ZAHL: &[&str] = &["eine", "einer", "eines", "einem", "einen"];

/// Feste Wendung mit Vorwort (Artikel oder Determinierer), die als Nomen großgeschrieben oder mit Bindestrich geschrieben wird.
struct Phrase {
    woerter: &'static [&'static str],
    before: &'static [&'static str],
    replacement: &'static str,
}

const PHRASEN_ADVERB: &[Phrase] = &[
    Phrase {
        woerter: &["voraus"],
        before: &["im", "ins"],
        replacement: "Voraus",
    },
    Phrase {
        woerter: &["nachhinein"],
        before: &["im"],
        replacement: "Nachhinein",
    },
    Phrase {
        woerter: &["hier", "und", "jetzt"],
        before: &["das", "dem", "des"],
        replacement: "Hier und Jetzt",
    },
    Phrase {
        woerter: &["hin", "und", "her"],
        before: &["das", "dem", "des"],
        replacement: "Hin und Her",
    },
    Phrase {
        woerter: &["für", "und", "wider"],
        before: &["das", "dem", "des"],
        replacement: "Für und Wider",
    },
    Phrase {
        woerter: &["übermorgen"],
        before: &[
            "kein", "keine", "keinem", "keinen", "keiner", "keines", "das", "dem", "ein", "eine",
            "einem", "einen", "einer", "eines",
        ],
        replacement: "Übermorgen",
    },
];

/// Mehrteilige Wendungen, die als Nomen mit Bindestrich geschrieben werden (RW2024 Teil B, nominalisierte Fügungen).
const WENDUNG_BINDESTRICH: &[Phrase] = &[
    Phrase {
        woerter: &["als", "ob"],
        before: DET_WENDUNG,
        replacement: "Als-ob",
    },
    Phrase {
        woerter: &["entweder", "oder"],
        before: DET_WENDUNG,
        replacement: "Entweder-oder",
    },
    Phrase {
        woerter: &["sowohl", "als", "auch"],
        before: DET_WENDUNG,
        replacement: "Sowohl-als-auch",
    },
    Phrase {
        woerter: &["teils", "teils"],
        before: DET_WENDUNG,
        replacement: "Teils-teils",
    },
    Phrase {
        woerter: &["auf", "die", "lange", "bank", "schieben"],
        before: DET_WENDUNG,
        replacement: "Auf-die-lange-Bank-Schieben",
    },
    Phrase {
        woerter: &["an", "den", "haaren", "herbeiziehen"],
        before: DET_WENDUNG,
        replacement: "An-den-Haaren-Herbeiziehen",
    },
];
const DET_WENDUNG: &[&str] = &[
    "das", "dem", "des", "dieses", "diesem", "dieser", "jenes", "jenem",
];

const ADVERB_VOR_ADJEKTIV: &[&str] = &["einzig", "ganz", "wirklich"];
/// Determinierer, die ein Adjektiv zum Nomen machen (ohne „der/die/den“: dort sind Ellipsen und Pronomen zu häufig).
const DET_ADJEKTIV_SUB: &[&str] = &[
    "etwas", "nichts", "alles", "das", "dem", "des", "ein", "eine", "einen", "einem", "einer",
    "eines", "dieses", "diesem", "dieser",
];
/// Konjunktionen, nach denen ein Adjektiv eine Ellipse mit Bezugsnomen sein kann („das rote Auto und das blaue“).
const KONJ_ELLIPSE: &[&str] = &["und", "oder", "sowie", "aber"];

/// Starke Evidenz für die Schreibung vor 1996 auf Dokumentebene: mindestens zwei verschiedene eindeutige Altformen (daß, muß, mußte, Thür …)
/// und insgesamt mindestens drei Vorkommen. Eine einzelne Altform genügt nie (Listen und Entscheidung: rules/document.rs).
/// Mit der Umgebungsvariable ORTHOS_OHNE_EPOCHE zur Bauzeit (nur Messbau) ist die Erkennung aus.
pub(super) fn altschreibung_stark(text: &str) -> bool {
    crate::rules::document::old_spelling_strong(text)
}

fn gross_start(w: &Wd) -> bool {
    w.text.chars().next().is_some_and(|c| c.is_uppercase())
}

/// Das Wort kann ein Partizip sein (PA1/PA2): „schwarz gekleidete“, „dänisch redende“.
fn partizip(w: &Wd) -> bool {
    eine_lesart(w, |t| t.starts_with("PA") || t.starts_with("VER:PA"))
}

/// Lesarten-Prüfung auf die Kleinform (Groß- und Kleinschreibung der Lexikonform bleibt unverändert).
fn is(w: &Wd, liste: &[&str]) -> bool {
    let kl = w.lower();
    let k: &str = &kl;
    liste.contains(&k)
}

fn nomen(w: &Wd) -> bool {
    eine_lesart(w, |t| t.starts_with("SUB:"))
}

fn adjektiv_only(w: &Wd) -> bool {
    !nomen(w) && eine_lesart(w, |t| t.starts_with("ADJ"))
}

fn unknown(w: &Wd) -> bool {
    w.an.is_empty()
}

fn klein_start(w: &Wd) -> bool {
    w.text.chars().next().is_some_and(|c| c.is_lowercase())
}

fn found_match(
    id: &str,
    start: u32,
    end: u32,
    ersatz: &str,
    safety: EditSafety,
    konf: u16,
    evidence: Vec<(String, String)>,
) -> Option<Fund> {
    let regel = rule_index(id)?;
    let b = Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: ersatz.to_string(),
            safety,
        }],
        konfidenz: konf,
        evidence,
    };
    Some((b, Kind::Error))
}

fn already_reported(out: &[Fund], start: u32, end: u32) -> bool {
    out.iter()
        .any(|(b, k)| b.start < end && start < b.end && *k == Kind::Error)
}

/// Zwischen den Wörtern a und b liegen nur Leerzeichen (kein Satzzeichen, kein anderes Zeichen).
fn direct(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|z| !z.is_empty() && z.chars().all(|c| c == ' ' || c == '\u{a0}'))
}

/// Zwischen dem Wort und dem nächsten Wort steht ein Satzzeichen, oder es folgt kein Wort mehr im Satz.
fn satzzeichen_afterwards(text: &str, a: &Wd, b: Option<&Wd>) -> bool {
    match b {
        None => true,
        Some(n) => text
            .get(a.end as usize..n.start as usize)
            .is_some_and(|z| z.chars().any(|c| SATZZEICHEN.contains(&c))),
    }
}

/// Die Kleinform sitzt auf einem Stamm aus SPRACHE mit erlaubter Endung (deutsch, deutsche, deutschen …).
fn sprachform(w: &Wd) -> bool {
    let kl = w.lower();
    let k: &str = &kl;
    SPRACHE.iter().any(|s| {
        k.strip_prefix(*s)
            .is_some_and(|rest| SPRACH_ENDUNG.contains(&rest))
    })
}

/// OG-DE-ORTHO-0060: Infinitiv nach das/dem/des oder einem Possessiv ist ein Nomen, wenn direkt danach eine Präposition,
/// ein Artikel, eine Konjunktion oder ein finites Verb ohne Pronomen folgt (ohne Satzzeichen dazwischen).
fn infinitiv_nomen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = s.worte[i].wd;
        if w.declared || w.number || !klein_start(w) || w.an.is_empty() {
            continue;
        }
        if !w.an.iter().all(|a| a.tag.starts_with("VER"))
            || !eine_lesart(w, crate::rules::tags::ver_inf)
        {
            continue;
        }
        let v = s.worte[i - 1].wd;
        if !direct(text, v, w) {
            continue;
        }
        let artikel = is(v, ARTIKEL_VOR_INF)
            && eine_lesart(v, |t| t.starts_with("ART") || t.starts_with("PRO:DEM"));
        // Kleines „ihr“ ist meist Dativpronomen („um ihr gratulieren“); ein Verb („sein lassen“) ist kein Possessiv.
        let possessiv = is(v, POSSESSIV_VOR_INF)
            && v.text != "ihr"
            && eine_lesart(v, |t| t.starts_with("PRO:POS"))
            && !eine_lesart(v, |t| t.starts_with("VER:INF") || t.starts_with("VER:AUX"));
        if !(artikel || possessiv) {
            continue;
        }
        if artikel && i >= 2 && is(s.worte[i - 2].wd, PRAEP_VOR_ARTIKEL_0002) {
            continue;
        }
        if artikel
            && i >= 2
            && s.worte[i - 2]
                .wd
                .an
                .iter()
                .any(|a| WAHRNEHMUNG_LEMMA.iter().any(|l| *l == &*a.lemma))
        {
            continue;
        }
        // Das Signal ist das Folgewort: Präposition, Artikel, Konjunktion oder finites Verb ohne Pronomen. Ohne Folgewort
        // oder mit Satzzeichen dazwischen bleibt es still (Objekt eines Verbs: „ich möchte das wissen.“).
        let Some(f) = s.worte.get(i + 1).map(|x| x.wd) else {
            continue;
        };
        if satzzeichen_afterwards(text, w, Some(f)) {
            continue;
        }
        // RK24-P13R: Nur ein nominales Folgewort trägt den Befund: Präposition oder Artikel ohne Nominativlesart (Genitiv/Dativ: „das Warten des …“).
        // Ein Nominativartikel, Pronomen, Konjunktion oder finites Verb dahinter macht „das“ + Verb zum Demonstrativpronomen mit finitem Verb
        // („das sehen die Mädchen“) oder zum Objekt im Verbalkomplex („kann ich das zugeben und …“): still.
        let sequence_ok = eine_lesart(f, |t| t.starts_with("PRP"))
            || (eine_lesart(f, |t| t.starts_with("ART"))
                && !eine_lesart(f, |t| t.starts_with("ART") && t.contains(":NOM")));
        if !sequence_ok {
            continue;
        }
        // RK24-P13R: „zu“ + Infinitiv („das sagen zu hören“) und ein finites Modal- oder Hilfsverb im selben Teilsatz davor („Mag er das bestellen von mir“)
        // zeigen den Verbalkomplex: der Infinitiv ist Verb, kein Nomen.
        if modal_before(text, s, i) || is(f, &["zu"]) {
            continue;
        }
        if already_reported(out, w.start, w.end) {
            continue;
        }
        let ersatz = gross(w.text);
        if let Some(fd) = found_match(
            "OG-DE-ORTHO-0060",
            w.start,
            w.end,
            &ersatz,
            EditSafety::SingleToken,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", v.text),
                ev("verb", w.text),
                ev("expected", &ersatz),
                ev("structure", "nominalisiert"),
            ],
        ) {
            out.push(fd);
        }
    }
}

/// Ein finites Modal- oder Hilfsverb steht höchstens acht Wörter vor dem Artikel/Possessiv (Wort i-1) im selben Teilsatz (kein Satzzeichen dazwischen).
fn modal_before(text: &str, s: &Sicht, i: usize) -> bool {
    let mut j = i.saturating_sub(1);
    let mut schritte = 0;
    while j > 0 && schritte < 8 {
        j -= 1;
        schritte += 1;
        let (x, y) = (s.worte[j].wd, s.worte[j + 1].wd);
        if text
            .get(x.end as usize..y.start as usize)
            .is_none_or(|z| z.chars().any(|c| SATZZEICHEN.contains(&c)))
        {
            return false;
        }
        if x.any_finite()
            && eine_lesart(x, |t| t.starts_with("VER:MOD") || t.starts_with("VER:AUX"))
        {
            return true;
        }
    }
    false
}

/// OG-DE-GROSS-0010: Farbadjektiv in Grundform nach Präposition oder Artikel und ohne Nomen oder Adjektiv danach.
/// Nach einem Artikel bleibt eine Verblesart („das weiß ich“) still; nach einer Präposition gilt sie nicht („in weiß“).
fn colour_nomen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = s.worte[i].wd;
        if !klein_start(w) || !is(w, FARBE) || nomen(w) || !eine_lesart(w, |t| t.starts_with("ADJ"))
        {
            continue;
        }
        let v = s.worte[i - 1].wd;
        if !direct(text, v, w) {
            continue;
        }
        let praep = is(v, FARBE_PRAEP);
        let artikel = is(v, FARBE_ARTIKEL)
            && eine_lesart(v, |t| t.starts_with("ART") || t.starts_with("PRO:DEM"));
        if !(praep || artikel) {
            continue;
        }
        // RK24-P13R: Farbkombination („lila mit gelb“, „schwarz auf weiß“): vor der Präposition steht schon ein Farbadjektiv, beide Farben sind Teil einer Zusammenstellung.
        if praep && i >= 2 && is(s.worte[i - 2].wd, FARBE) {
            continue;
        }
        if artikel && !praep && eine_lesart(w, |t| t.starts_with("VER")) {
            continue;
        }
        if let Some(f) = s.worte.get(i + 1).map(|x| x.wd) {
            if nomen(f) || adjektiv_only(f) {
                continue;
            }
            // RK24-P13R: Partizip danach (schwarz gekleidete) ist Teil der Adjektivgruppe; Koordination (weiß und blauer) deutet auf eine Ellipse.
            if partizip(f) || is(f, KONJ_ELLIPSE) {
                continue;
            }
            if unknown(f) && !satzzeichen_afterwards(text, w, Some(f)) {
                continue;
            }
        }
        if already_reported(out, w.start, w.end) {
            continue;
        }
        let ersatz = gross(w.text);
        if let Some(fd) = found_match(
            "OG-DE-GROSS-0010",
            w.start,
            w.end,
            &ersatz,
            EditSafety::SingleToken,
            KONF_SICHER,
            vec![
                ev("anchor", v.text),
                ev("word", w.text),
                ev("expected", &ersatz),
                ev("structure", "farbe_nomen"),
            ],
        ) {
            out.push(fd);
        }
    }
}

/// OG-DE-GROSS-0011: Sprachbezeichnung nach Artikel, Possessiv oder im/ins, ohne Nomen danach. Eine Kette von Adjektiven
/// wird übersprungen; folgt danach ein Nomen, bleibt es Adjektiv. Ein folgendes „und/oder“ deutet auf eine Ellipse hin.
fn sprache_nomen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = s.worte[i].wd;
        if !klein_start(w) || !sprachform(w) || nomen(w) {
            continue;
        }
        let v = s.worte[i - 1].wd;
        if !direct(text, v, w) {
            continue;
        }
        let artikel = is(v, ARTIKEL_SPRACHE)
            && eine_lesart(v, |t| t.starts_with("ART") || t.starts_with("PRO:DEM"));
        let kontraktion = is(v, KONTRAKTION_SPRACHE);
        let possessiv = is(v, POSSESSIV_SPRACHE)
            && v.text != "ihr"
            && eine_lesart(v, |t| t.starts_with("PRO:POS"))
            && !eine_lesart(v, |t| t.starts_with("VER:INF") || t.starts_with("VER:AUX"));
        if !(artikel || kontraktion || possessiv) {
            continue;
        }
        let mut j = i + 1;
        while j < n && adjektiv_only(s.worte[j].wd) {
            j += 1;
        }
        let Some(f) = s.worte.get(j).map(|x| x.wd) else {
            continue;
        };
        // Großgeschriebenes Folgewort ist ein Nomen oder Name; Konjunktion danach deutet auf eine Ellipse.
        if nomen(f)
            || f.text.chars().next().is_some_and(|c| c.is_uppercase())
            || is(f, KONJ_ELLIPSE)
        {
            continue;
        }
        // RK24-P13R: Partizip danach (dänisch redende) bleibt Attribut; nach Artikel mit möglichem Bezugsnomen davor (mit dem französischen [Millais]) Ellipse.
        if partizip(f) || (artikel && bezugsnomen_moeglich(text, s, i)) {
            continue;
        }
        if unknown(f) && !satzzeichen_afterwards(text, s.worte[j - 1].wd, Some(f)) {
            continue;
        }
        if already_reported(out, w.start, w.end) {
            continue;
        }
        let ersatz = gross(w.text);
        if let Some(fd) = found_match(
            "OG-DE-GROSS-0011",
            w.start,
            w.end,
            &ersatz,
            EditSafety::SingleToken,
            KONF_SICHER,
            vec![
                ev("anchor", v.text),
                ev("word", w.text),
                ev("expected", &ersatz),
                ev("structure", "sprache_nomen"),
            ],
        ) {
            out.push(fd);
        }
    }
}

/// Case, number and gender of a reading („DAT“, „SIN“, „FEM“): the three fields behind the first case field of the tag.
fn case_number_gender(tag: &str) -> Option<(&str, &str, &str)> {
    let mut fields = tag
        .split(':')
        .skip_while(|f| !matches!(*f, "NOM" | "GEN" | "DAT" | "AKK"));
    Some((fields.next()?, fields.next()?, fields.next().unwrap_or("")))
}

/// The noun agrees with the article in case, number and gender (a noun reading with the fields of an article reading).
fn agrees_with_the_article(article: &Wd, noun: &Wd) -> bool {
    let fields = |word: &Wd, class: &str| -> Vec<(String, String, String)> {
        word.an
            .iter()
            .filter(|a| a.tag.starts_with(class))
            .filter_map(|a| case_number_gender(&a.tag))
            .map(|(c, n, g)| (c.to_string(), n.to_string(), g.to_string()))
            .collect()
    };
    let article_fields = fields(article, "ART:");
    fields(noun, "SUB:")
        .iter()
        .any(|noun_field| article_fields.contains(noun_field))
}

/// Adjective endings of an unknown lower-case word that can be an attribute („tägige“, „stündigen“, „wöchige“).
const ADJECTIVE_ENDINGS: [&str; 5] = ["e", "en", "em", "er", "es"];

/// F5c (rule version 3): the numeral at `i` behind the indefinite article belongs to an attribute of a noun: to the right
/// stands a noun that agrees with the article in case, number and gender, and only attribute words stand between: adjective
/// forms, unknown lower-case words with an adjective ending („eine drei tägige Reise“), further numerals, „bis“ between two
/// numerals, a measure noun that does not fit the article („eine drei bis vier Tage lange Reise“). A preposition, a
/// conjunction, a verb or a punctuation mark ends the search. RW 2024 § 57 (4): only a numeral that names a digit is a noun.
fn numeral_in_an_attribute(text: &str, s: &Sicht, i: usize) -> bool {
    let article = s.worte[i - 1].wd;
    let numeral = |word: &Wd| word.number || is(word, ZAHLWORT);
    let mut previous = s.worte[i].wd;
    let mut at = i + 1;
    while let Some(word) = s.worte.get(at).map(|x| x.wd) {
        if !direct(text, previous, word) {
            return false;
        }
        if word.first_upper() && nomen(word) {
            if agrees_with_the_article(article, word) {
                return true;
            }
            // a measure noun that does not fit the article stays inside the attribute
        } else if numeral(word) {
            // a further numeral
        } else if is(word, &["bis"]) {
            if !(numeral(previous) && s.worte.get(at + 1).is_some_and(|next| numeral(next.wd))) {
                return false;
            }
        } else if unknown(word) {
            let lower = word.lower();
            if !klein_start(word)
                || !ADJECTIVE_ENDINGS
                    .iter()
                    .any(|ending| lower.ends_with(ending))
            {
                return false;
            }
        } else if !eine_lesart(word, |t| {
            t.starts_with("ADJ") || t.starts_with("PA1") || t.starts_with("PA2")
        }) {
            return false;
        }
        previous = word;
        at += 1;
    }
    false
}

/// OG-DE-GROSS-0012: Zahlwort als Nomen. Unbestimmter Artikel davor (eine drei, lauter einsen) oder bestimmter Artikel davor
/// (kleingeschrieben) und ein Satzzeichen danach (auf die vier“, der elf,).
fn zahlwort_nomen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = s.worte[i].wd;
        if !klein_start(w) {
            continue;
        }
        let v = s.worte[i - 1].wd;
        if !direct(text, v, w) {
            continue;
        }
        let sequence = s.worte.get(i + 1).map(|x| x.wd);
        // RK24-P13R: enge Form. Nur unbestimmter Artikel oder „lauter“; kein Bindestrich dahinter (einen vier- oder sechswöchentlichen); der bestimmte Artikel
        // entfällt (die zwei, auch wohl drei Tage: Ellipse mit Bezugsnomen).
        let bindestrich = text
            .get(w.end as usize..)
            .is_some_and(|r| r.starts_with('-'));
        let (hit, konf) = if bindestrich {
            (false, 0)
        } else if is(w, ZAHLWORT) && is(v, UNBESTIMMT_ZAHL) {
            // QG3: Ein unmittelbar folgendes großgeschriebenes Wort ist im Deutschen ein Nomen (auch ohne Lexikoneintrag, z. B. ein Maß
            // oder eine Zusammensetzung): „eine vier Gigabyte große Datei“, das Zahlwort ist dann attributiv und bleibt klein.
            let nomen_folgt = sequence.is_some_and(|f| direct(text, w, f) && f.first_upper());
            (
                !nomen_folgt
                    && sequence.is_none_or(|f| !nomen(f))
                    && !numeral_in_an_attribute(text, s, i),
                KONF_SICHER,
            )
        } else if is(w, &["einsen"]) && is(v, &["lauter"]) {
            (true, KONF_SICHER)
        } else {
            (false, 0)
        };
        if !hit || already_reported(out, w.start, w.end) {
            continue;
        }
        let ersatz = gross(w.text);
        if let Some(fd) = found_match(
            "OG-DE-GROSS-0012",
            w.start,
            w.end,
            &ersatz,
            EditSafety::SingleToken,
            konf,
            vec![
                ev("anchor", v.text),
                ev("word", w.text),
                ev("expected", &ersatz),
                ev("structure", "zahl_nomen"),
            ],
        ) {
            out.push(fd);
        }
    }
}

/// Verben einer geschlossenen Klasse, die einen zu-Infinitiv regieren (Lemma; „aufhören“ und „anfangen“ erscheinen getrennt als
/// hören + auf und fangen + an, siehe `regiert_zu_infinitiv`).
const ZU_INFINITIV_VERBEN: &[&str] = &[
    "beginnen",
    "versuchen",
    "vergessen",
    "wagen",
    "aufhören",
    "anfangen",
];

/// Zwischen den Wörtern a und b steht kein Satzzeichen (nur Leerraum oder Buchstaben-Wortgrenze).
fn ohne_satzzeichen(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|z| z.chars().all(|c| c == ' ' || c == '\u{a0}'))
}

/// Das Wort `v` regiert einen zu-Infinitiv: Verb der geschlossenen Klasse, getrennt auch hören + auf oder fangen + an (die Partikel
/// steht dann irgendwo im Bereich bis zum „zu“).
fn regiert_zu_infinitiv(v: &Wd, bis_zu: &[super::Wort<'_, '_>]) -> bool {
    v.an.iter().any(|a| {
        let lemma: &str = &a.lemma;
        a.tag.starts_with("VER")
            && (ZU_INFINITIV_VERBEN.contains(&lemma)
                || (lemma == "hören" && bis_zu.iter().any(|x| x.wd.lower() == "auf"))
                || (lemma == "fangen" && bis_zu.iter().any(|x| x.wd.lower() == "an")))
    })
}

/// OG-DE-ORTHO-0093 (QG3, C5): großgeschriebener Infinitiv in einer zu-Infinitivgruppe („Hör auf zu Lachen“, „Er ging, um Einzukaufen“).
/// Erkannt wird ein großgeschriebenes Wort, dessen Kleinform ein Infinitiv ist, in zwei Lagen: (a) direkt nach „zu“ oder (b) als
/// Infinitiv mit eingeschobenem „zu“ („einzukaufen“, Lesart VER:EIZ). Die Gruppe muss durch „um“, „ohne“, „statt“ oder „anstatt“ oder
/// von einem Verb der geschlossenen Klasse (beginnen, versuchen, vergessen, wagen, aufhören, anfangen) regiert werden, ohne
/// Satzzeichen dazwischen. Der Infinitiv hat keinen Begleiter und kein Großwort folgt direkt: sonst ist er ein Substantiv („zum Lachen“,
/// „zu Lachen und Pfützen“ bleibt still). Ein Infinitiv ohne Begleiter nach „zu“ ist verbal und wird kleingeschrieben (abgeleitet aus dem verbalen Gebrauch, Norm § 57 (2); der
/// Paragraf nennt das Kleinschreiben nach „zu“ nicht wörtlich). Befund: wahrscheinlicher Fehler, nie sicher.
fn zu_infinitiv_klein(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    out: &mut Vec<Fund>,
) {
    let n = s.worte.len();
    for i in 1..n {
        let w = s.worte[i].wd;
        if w.declared
            || w.truncated
            || w.number
            || !w.first_upper()
            || w.text.chars().count() < 5
            || w.text.chars().skip(1).any(|c| c.is_uppercase())
        {
            continue;
        }
        let kl = klein(w.text);
        let lk = lex.analyze(&kl, false, region);
        let eiz = lk.candidates.iter().any(|c| c.tag.starts_with("VER:EIZ"));
        let infinitiv = lk
            .candidates
            .iter()
            .any(|c| c.tag.split(':').any(|p| p == "INF"));
        let vor = s.worte[i - 1].wd;
        let nach_zu = vor.lower() == "zu" && direct(text, vor, w);
        if !(eiz || (infinitiv && nach_zu)) {
            continue;
        }
        // QG3: Nach „zu“ endet der Infinitiv an einem Satzzeichen, am Satzende oder an einer Konjunktion („zu Lachen und zu Weinen“). Folgt
        // ein weiteres Wort („um zu Ehren seines Gastes“), ist das Wort eher ein Nomen (zu Ehren, zu Lasten, zu Gunsten): kein Befund.
        // Der Infinitiv mit eingeschobenem „zu“ („Einzukaufen“) kann kein Nomen sein und braucht diese Prüfung nicht.
        if !eiz
            && s.worte
                .get(i + 1)
                .is_some_and(|x| direct(text, w, x.wd) && !x.wd.has_tag(|t| t.starts_with("KON")))
        {
            continue;
        }
        // Ein großgeschriebenes Wort direkt danach: Name, Titel oder Nomen („zu Lachen Und“ ist kein zu-Infinitiv).
        if s.worte
            .get(i + 1)
            .is_some_and(|x| direct(text, w, x.wd) && x.wd.first_upper())
        {
            continue;
        }
        // Der Einleiter oder das regierende Verb steht davor, höchstens fünf Wörter weit und ohne Satzzeichen dazwischen.
        let von = i.saturating_sub(6);
        let mut regiert = false;
        let mut j = i;
        while j > von {
            let a = s.worte[j - 1].wd;
            if !ohne_satzzeichen(text, a, s.worte[j].wd) {
                break;
            }
            let la = a.lower();
            if matches!(la.as_ref(), "um" | "ohne" | "statt" | "anstatt")
                || regiert_zu_infinitiv(a, &s.worte[j..i])
            {
                regiert = true;
                break;
            }
            j -= 1;
        }
        if !regiert || already_reported(out, w.start, w.end) {
            continue;
        }
        if let Some(fd) = found_match(
            "OG-DE-ORTHO-0093",
            w.start,
            w.end,
            &kl,
            EditSafety::SingleToken,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", vor.text),
                ev("word", w.text),
                ev("expected", &kl),
                ev("structure", "zu-infinitiv-gross"),
            ],
        ) {
            out.push(fd);
        }
    }
}

/// Passt die Wortfolge `woerter` ab Position i mit direktem Abstand, dann `vorher` direkt davor (oder davor ein Adjektiv).
/// `verlangt_klein`: der Befund gilt nur für die kleingeschriebene Form (feste Adverbien); großgeschrieben ist sie richtig.
fn phrase_fits(text: &str, s: &Sicht, i: usize, p: &Phrase, verlangt_klein: bool) -> bool {
    let m = p.woerter.len();
    if i + m > s.worte.len() || i < 1 {
        return false;
    }
    let first = s.worte[i].wd;
    if verlangt_klein && !klein_start(first) {
        return false;
    }
    let sequence_fits = (0..m).all(|k| {
        is(s.worte[i + k].wd, &[p.woerter[k]])
            && (k == 0 || direct(text, s.worte[i + k - 1].wd, s.worte[i + k].wd))
    });
    if !sequence_fits {
        return false;
    }
    let v = s.worte[i - 1].wd;
    if is(v, p.before) && direct(text, v, first) {
        return true;
    }
    i >= 2
        && adjektiv_only(v)
        && is(s.worte[i - 2].wd, p.before)
        && direct(text, s.worte[i - 2].wd, v)
        && direct(text, v, first)
}

/// OG-DE-GROSS-0013: feste Adverbien als Nomen nach Artikel oder Determinierer (auch nach einem Adjektiv dazwischen).
fn adverb_nomen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n {
        for p in PHRASEN_ADVERB {
            if !phrase_fits(text, s, i, p, true) {
                continue;
            }
            let start = s.worte[i].wd.start;
            let ende = s.worte[i + p.woerter.len() - 1].wd.end;
            if already_reported(out, start, ende) {
                continue;
            }
            let safety = if p.woerter.len() > 1 {
                EditSafety::MultiToken
            } else {
                EditSafety::SingleToken
            };
            let ersatz = p.replacement;
            if let Some(fd) = found_match(
                "OG-DE-GROSS-0013",
                start,
                ende,
                ersatz,
                safety,
                KONF_SICHER,
                vec![
                    ev("anchor", s.worte[i - 1].wd.text),
                    ev("word", &text[start as usize..ende as usize]),
                    ev("expected", ersatz),
                    ev("structure", "adverb_nomen"),
                ],
            ) {
                out.push(fd);
            }
        }
    }
}

/// OG-DE-GROSS-0014: nominalisierte mehrteilige Wendung ohne Bindestrich nach einem Determinierer (Das Als ob → Das Als-ob).
fn phrase_bindestrich(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n {
        for p in WENDUNG_BINDESTRICH {
            if !phrase_fits(text, s, i, p, false) {
                continue;
            }
            let start = s.worte[i].wd.start;
            let ende = s.worte[i + p.woerter.len() - 1].wd.end;
            if already_reported(out, start, ende) {
                continue;
            }
            if let Some(fd) = found_match(
                "OG-DE-GROSS-0014",
                start,
                ende,
                p.replacement,
                EditSafety::MultiToken,
                KONF_SICHER,
                vec![
                    ev("anchor", s.worte[i - 1].wd.text),
                    ev("word", &text[start as usize..ende as usize]),
                    ev("expected", p.replacement),
                    ev("structure", "wendung_bindestrich"),
                ],
            ) {
                out.push(fd);
            }
        }
    }
}

/// Das Folgewort ist Satzende (Satzzeichen oder Textende) oder ein finites Verb ohne Pronomen, Konjunktion, Präposition
/// oder Artikel. Zwischen dem Wort und dem Folgewort steht nur Leerraum oder ein Satzzeichen, das den Satz beendet.
/// Ein Folgewort mit Adjektivlesart („langen“: Verb oder Adjektiv) ist kein eindeutiges Finitum: „einem leisen langen Seufzer“
/// ist eine Adjektivreihe vor dem Nomen, kein substantiviertes Adjektiv (QG2).
fn satz_end_or_verb(text: &str, w: &Wd, folge: Option<&Wd>) -> bool {
    match folge {
        None => {
            let mut zeichen = text
                .get(w.end as usize..)
                .unwrap_or("")
                .trim_start()
                .chars();
            match zeichen.next() {
                None => true,
                Some('.' | '!' | '?' | '…') => true,
                Some('“' | '”' | '"' | '»' | '«') => zeichen
                    .next()
                    .is_none_or(|d| matches!(d, '.' | '!' | '?' | '…')),
                _ => false,
            }
        }
        Some(f) => {
            let zw = text.get(w.end as usize..f.start as usize).unwrap_or("");
            if zw.chars().any(|c| matches!(c, '.' | '!' | '?' | '…')) {
                return true;
            }
            if zw.chars().any(|c| !matches!(c, ' ' | '\u{a0}')) {
                return false;
            }
            f.any_finite()
                && !eine_lesart(f, |t| {
                    t.starts_with("PRO")
                        || t.starts_with("KON")
                        || t.starts_with("PRP")
                        || t.starts_with("ART")
                        || t.starts_with("ADJ")
                })
        }
    }
}

/// Start des Satzes, der die Byteposition `pos` enthält: nach dem letzten Satzende oder Zeilenumbruch vor `pos` und dem
/// Leerraum danach. Ein Zeilenumbruch (Absatzgrenze) ist eine harte Grenze: Das Ergebnis darf nicht davon abhängen, ob der
/// Absatz allein (Live) oder mit den Absätzen davor (F7-Fenster) geprüft wird (QG2).
fn satzanfang_before(text: &str, pos: usize) -> usize {
    let vor = text.get(..pos).unwrap_or("");
    let ende = vor
        .char_indices()
        .rev()
        .find(|&(_, c)| matches!(c, '.' | '!' | '?' | '…' | '\n'))
        .map_or(0, |(k, c)| k + c.len_utf8());
    let rest = text.get(ende..pos).unwrap_or("");
    ende + (rest.len() - rest.trim_start().len())
}

/// Im Textstück steht ein großgeschriebenes Wort außerhalb des ersten Wortes (Satzanfang). Deutsche Substantive sind großgeschrieben.
fn gross_nach_erstem(seg: &str) -> bool {
    seg.split_whitespace().skip(1).any(|t| {
        t.trim_start_matches(|c: char| !c.is_alphanumeric())
            .chars()
            .next()
            .is_some_and(|c| c.is_uppercase())
    })
}

/// Ein Bezugsnomen ist möglich, wenn davor im selben Satz ein Substantiv steht (Lesart oder großgeschrieben, nicht am
/// Satzanfang) oder im vorigen Satz ein großgeschriebenes Wort außerhalb des Satzanfangs steht.
fn bezugsnomen_moeglich(text: &str, s: &Sicht, i: usize) -> bool {
    let pos = s.worte[i].wd.start as usize;
    let cur = satzanfang_before(text, pos);
    if s.worte[..i]
        .iter()
        .any(|x| x.wd.start as usize >= cur && nomen(x.wd))
    {
        return true;
    }
    if gross_nach_erstem(text.get(cur..pos).unwrap_or("")) {
        return true;
    }
    let before_cur = text.get(..cur).unwrap_or("").trim_end();
    // Zwischen dem vorigen Satz und dem aktuellen liegt ein Absatzumbruch: kein Bezug über die Absatzgrenze (QG2).
    if text
        .get(before_cur.len()..cur)
        .is_some_and(|gap| gap.contains('\n'))
    {
        return false;
    }
    let end_before = before_cur.char_indices().last().map_or(0, |(k, _)| k);
    if end_before == 0 {
        return false;
    }
    let start_before = satzanfang_before(text, end_before);
    gross_nach_erstem(text.get(start_before..end_before).unwrap_or(""))
}

/// Relative pronouns that can follow a nominalised adjective after a comma ("das Richtige, was ich hören will", "der Einzige, der blieb").
const RELATIVE_AFTER_ADJECTIVE: &[&str] = &["was", "der", "die", "das", "dem", "den", "dessen"];

/// QG4 P6: the word after the comma opens a relative clause that ends with a finite verb: relative pronoun, then a finite verb or a personal
/// pronoun (no noun: "das alte, das verfallene Haus" is a row of adjectives with an article), and the clause (to the next comma or sentence mark)
/// ends with a verb. Then the adjective in front of the comma is nominalised: it has no noun to refer to in its own phrase.
fn relative_clause_follows(text: &str, s: &Sicht, i: usize) -> bool {
    let w = s.worte[i].wd;
    let (Some(p), Some(w2)) = (
        s.worte.get(i + 1).map(|x| x.wd),
        s.worte.get(i + 2).map(|x| x.wd),
    ) else {
        return false;
    };
    if text
        .get(w.end as usize..p.start as usize)
        .map(str::trim_end)
        != Some(",")
        || !RELATIVE_AFTER_ADJECTIVE.contains(&p.text)
        || w2.declared
        || w2.first_upper()
        || !(w2.any_finite() || eine_lesart(w2, |t| t.starts_with("PRO:PER")))
        || eine_lesart(w2, |t| t.starts_with("ADJ") || t.starts_with("SUB"))
    {
        return false;
    }
    let mut last = w2;
    let mut j = i + 2;
    while j + 1 < s.worte.len() {
        let gap = text
            .get(s.worte[j].wd.end as usize..s.worte[j + 1].wd.start as usize)
            .unwrap_or("");
        if gap.contains([',', '.', '!', '?', ';', ':', '…', '\n']) {
            break;
        }
        j += 1;
        last = s.worte[j].wd;
    }
    let gap_after = text.get(last.end as usize..).unwrap_or("").trim_start();
    let clause_ends =
        gap_after.is_empty() || gap_after.starts_with([',', '.', '!', '?', ';', '…', '“', '”']);
    clause_ends
        && !last.declared
        && !last.first_upper()
        && last.any_finite()
        && !last.an.is_empty()
        && last.an.iter().all(|a| a.tag.starts_with("VER:"))
}

/// OG-DE-GROSS-0015: substantiviertes Adjektiv nach Determinierer (oder „im allgemeinen“), das direkt von Satzende oder einem
/// finiten Verb gefolgt wird und kein mögliches Bezugsnomen im selben oder vorigen Satz hat (keine Ellipse).
fn adjektiv_substantiv(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = s.worte[i].wd;
        if !klein_start(w) || w.declared || !adjektiv_only(w) || w.text.chars().count() < 4 {
            continue;
        }
        // F5b (rule version 5): the numeral adjectives of § 58 (5) stay lower-case („nichts anderes“, „das wenige“).
        if is_numeral_adjective(&w.lower()) {
            continue;
        }
        // Komparativ und Superlativ bleiben Attribut bzw. Adverb; das sagt die Lexikonlesart.
        if eine_lesart(w, |t| t.contains(":KOM") || t.contains(":SUP")) {
            continue;
        }
        let form = w.text;
        if !(form.ends_with('e')
            || form.ends_with("en")
            || form.ends_with("em")
            || form.ends_with("es"))
            || form.ends_with("ste")
            || form.ends_with("sten")
            || form.ends_with("stem")
            || form.ends_with("stes")
        {
            continue;
        }
        let v = s.worte[i - 1].wd;
        let im_allgemeinen = is(v, &["im"]) && is(w, &["allgemeinen"]) && direct(text, v, w);
        // QG4 P6/R1-3: before a relative clause only an indefinite pronoun makes the adjective a nominalisation ("etwas neues, das ..."). After an
        // article the noun can be elided and stand in the context ("Sie nahm die blaue, die am Rand stand."): silent.
        let relative = relative_clause_follows(text, s, i);
        let indefinite =
            direct(text, v, w) && is(v, &["etwas", "nichts", "alles", "viel", "wenig"]);
        let det = (direct(text, v, w) && is(v, DET_ADJEKTIV_SUB))
            || (relative && indefinite)
            || (i >= 2
                && is(v, ADVERB_VOR_ADJEKTIV)
                && direct(text, v, w)
                && direct(text, s.worte[i - 2].wd, v)
                && is(s.worte[i - 2].wd, DET_ADJEKTIV_SUB));
        if !(det || im_allgemeinen) {
            continue;
        }
        if !satz_end_or_verb(text, w, s.worte.get(i + 1).map(|x| x.wd)) && !(relative && indefinite)
        {
            continue;
        }
        if bezugsnomen_moeglich(text, s, i) {
            continue;
        }
        if already_reported(out, w.start, w.end) {
            continue;
        }
        let ersatz = gross(form);
        if let Some(fd) = found_match(
            "OG-DE-GROSS-0015",
            w.start,
            w.end,
            &ersatz,
            EditSafety::SingleToken,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", v.text),
                ev("word", form),
                ev("expected", &ersatz),
                ev("structure", "adjektiv_nomen"),
            ],
        ) {
            out.push(fd);
        }
    }
}

/// Einstiegspunkt der P13-Regeln (aufgerufen aus ortho::check, nur im modernen Schreibmodus).
pub(super) fn pruefe(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    out: &mut Vec<Fund>,
) {
    infinitiv_nomen(text, s, out);
    colour_nomen(text, s, out);
    sprache_nomen(text, s, out);
    zahlwort_nomen(text, s, out);
    zu_infinitiv_klein(text, s, lex, region, out);
    // RK24-P13R: Nur diese beiden Regeln hängen an Schreibungen, die sich 1996 geändert haben (im voraus / im Voraus, alles übrige / alles Übrige);
    // sie schweigen in Texten mit starker Evidenz für die Schreibung vor 1996.
    if !altschreibung_stark(text) {
        adverb_nomen(text, s, out);
        adjektiv_substantiv(text, s, out);
    }
    phrase_bindestrich(text, s, out);
    adverbial_gross(text, s, lex, region, out);
}

/// Wörter, die nach einem Verb ein Adverbial, aber kein Nomen sein können (Gradpartikel, Modalpartikel, bitte): nur Adverb-, Partikel- oder Adjektivlesart.
fn leichtes_adverb(w: &Wd) -> bool {
    klein_start(w)
        && eine_lesart(w, |t| {
            t.starts_with("ADV")
                || t.starts_with("PTK")
                || t.starts_with("ADJ:PRD")
                || t.starts_with("NEG")
        })
        && !eine_lesart(w, |t| {
            t.starts_with("ART")
                || t.starts_with("PRO")
                || t.starts_with("KON")
                || t.starts_with("PRP")
        })
}

/// QG4: a pronoun between a verb and an adverb of measure on -weit or -lang ("hörte es Kilometerweit", "erkennt man Kilometerweit", "riecht das
/// Kilometerweit"). Such adverbs are never nominalised and never names, so the pronoun can be an article homograph ("das"). For other adjectives
/// the capitalised word behind a pronoun can be a name in the dative ("drang ihn Extern auf"), so they keep the direct-verb condition.
fn pronoun_between(pronoun: &Wd, adverb_lower: &str) -> bool {
    let measure = adverb_lower.chars().count() >= 8
        && (adverb_lower.ends_with("weit") || adverb_lower.ends_with("lang"));
    measure
        && matches!(
            pronoun.lower().as_ref(),
            "es" | "man"
                | "ihn"
                | "sie"
                | "ihm"
                | "uns"
                | "euch"
                | "mich"
                | "dich"
                | "das"
                | "dies"
        )
}

/// OG-DE-GROSS-0016 (ORTH-D-013): adverbial gebrauchtes Adjektiv großgeschrieben („Sprich Leise“, „läuft Ruhig“). Enge Form: das Wort steht mitten im Satz
/// (nur Leerraum davor), direkt hinter einem Verb (eine Partikel wie „bitte“ dazwischen ist erlaubt), hat in der Großform weder Nomen-, Namen- noch
/// Pronomenlesart, in der Kleinform eine Adjektiv- oder Adverblesart ohne andere Wortart, ist keine Sprachbezeichnung oder Farbe und wird nicht von einem
/// Großwort oder Bindestrich gefolgt. Befund wahrscheinlich (Katalog E?).
fn adverbial_gross(text: &str, s: &Sicht, lex: &dyn Lexicon, region: Region, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = s.worte[i].wd;
        if w.declared
            || w.number
            || w.truncated
            || !gross_start(w)
            || w.text.chars().count() < 4
            || w.text.chars().any(|c| !c.is_alphabetic())
            || w.text.chars().skip(1).any(|c| c.is_uppercase())
        {
            continue;
        }
        // Großform: keine Lexikon-Nomenlesart (substantivierte Adjektivlesart SUB…:ADJ zählt nicht), kein Name, kein Pronomen, kein Verb, keine Funktionswortart.
        if w.an.iter().any(|a| {
            (a.tag.starts_with("SUB") && !a.tag.ends_with(":ADJ"))
                || a.tag.starts_with("EIG")
                || a.tag.starts_with("PRO")
                || a.tag.starts_with("ART")
                || a.tag.starts_with("KON")
                || a.tag.starts_with("PRP")
        }) {
            continue;
        }
        let kl = w.lower();
        let kl: &str = &kl;
        let la = lex.analyze(kl, false, region).candidates;
        // Kleinform: unflektierte Grundform des Adjektivs (ADJ:PRD:GRU), sonst nur Adjektiv-, Adverb- oder Imperativlesarten. Reine Satzadverbien (dann, leider, deshalb)
        // und flektierte Formen (Superlativ, Komparativ) tragen den Befund nicht.
        if la.is_empty()
            || !la.iter().any(|c| c.tag.starts_with("ADJ:PRD:GRU"))
            || !la.iter().all(|c| {
                c.tag.starts_with("ADJ") || c.tag.starts_with("ADV") || c.tag.starts_with("VER:IMP")
            })
        {
            continue;
        }
        if SPRACHE.contains(&kl) || FARBE.contains(&kl) {
            continue;
        }
        // Links: Verb (oder Verb, Partikel).
        if !direct(text, s.worte[i - 1].wd, w) {
            continue;
        }
        let (v, partikel) = {
            let u = s.worte[i - 1].wd;
            if leichtes_adverb(u) && i >= 2 && direct(text, s.worte[i - 2].wd, u) {
                (s.worte[i - 2].wd, true)
            } else if i >= 2 && direct(text, s.worte[i - 2].wd, u) && pronoun_between(u, kl) {
                // QG4: a personal pronoun between the verb and the adverb ("hörte es Kilometerweit", "erkennt man Kilometerweit").
                (s.worte[i - 2].wd, true)
            } else {
                (u, false)
            }
        };
        let _ = partikel;
        // Finites Verb oder Imperativ und sonst keine andere Wortart (ein Partizip oder Infinitiv vor einem Großwort schließt meist den Satz ab: das Großwort beginnt den nächsten).
        let verb = (v.any_finite() || eine_lesart(v, |t| t.starts_with("VER:IMP")))
            && !eine_lesart(v, |t| {
                t.starts_with("ART")
                    || t.starts_with("PRO")
                    || t.starts_with("PRP")
                    || t.starts_with("KON")
            });
        if !verb {
            continue;
        }
        // Rechts: kein Bindestrich, kein Großwort ohne Satzzeichen (sonst Attribut oder Name).
        if text
            .get(w.end as usize..)
            .is_some_and(|r| r.starts_with('-'))
        {
            continue;
        }
        // Folgewort: Satzzeichen, Satzende oder Konjunktion, Präposition, Adverb, Partikel, Negation. Ein finites Verb (Darum bewerbe ich), ein Adjektiv/Nomen/Artikel/Pronomen
        // (Sehr geehrte) oder ein unbekanntes Wort zeigt den Beginn eines neuen Satzes oder eines Attributs.
        if let Some(f) = s.worte.get(i + 1).map(|x| x.wd) {
            let after_zeichen = satzzeichen_afterwards(text, w, Some(f));
            let function = !f.an.is_empty()
                && eine_lesart(f, |t| {
                    t.starts_with("KON")
                        || t.starts_with("PRP")
                        || t.starts_with("ADV")
                        || t.starts_with("PTK")
                        || t.starts_with("NEG")
                })
                && !f.any_finite()
                && !eine_lesart(f, |t| {
                    t.starts_with("ART")
                        || t.starts_with("PRO")
                        || (t.starts_with("SUB") && !t.ends_with(":ADJ"))
                });
            if !(after_zeichen || function) {
                continue;
            }
        }
        if already_reported(out, w.start, w.end) {
            continue;
        }
        let ersatz = w.lower().to_string();
        if let Some(fd) = found_match(
            "OG-DE-GROSS-0016",
            w.start,
            w.end,
            &ersatz,
            EditSafety::SingleToken,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", v.text),
                ev("word", w.text),
                ev("expected", &ersatz),
                ev("structure", "adverbial_gross"),
            ],
        ) {
            out.push(fd);
        }
    }
}
