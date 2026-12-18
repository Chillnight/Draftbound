// W7-GrammatikEngine B-A1: Verwechslungen, die Wortart oder Satzbau sicher entscheiden (Regelkatalog A5 und A6, Weg K), vorbehaltlich C0.
// Regeln OG-DE-KONTEXT-0009 bis 0037 (je Katalogeintrag eine Regel, mehrere Zweige möglich). Jeder Befund ist Art E mit
// Konfidenz 900 (sicher). Geprüft werden nur Wortform, Lesarten der Satzsicht, direkte Nachbarn (nur Leerraum dazwischen)
// und die Teilsatzgrenzen. Wo die Bedeutung entscheidet oder eine Lesart übrig bleibt, gibt es keinen Befund.
// Kein Lexikon- oder Valenzzugriff außer den festen Wortlisten unten. Direkte Rede ist nicht ausgenommen (Katalog A5).
// Komplexität je Satz: O(W · K) mit W Wörtern und K Lesarten je Wort.
use super::satz::{lesart_any, lesarten_alle, SentenceView};
use super::Fund;
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, Sentence, TokenKind};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Konfidenz aller Befunde dieser Familie (sicher, Art E).
const KONF: u16 = 900;
/// F5c (OG-DE-KONTEXT-0010 version 2): likely error, where the reading is unclear (`Tod` behind a neuter pronoun).
const KONF_LIKELY: u16 = 850;

pub const REGEL_FIEL: &str = "OG-DE-KONTEXT-0009";
pub const REGEL_TOD: &str = "OG-DE-KONTEXT-0010";
pub const REGEL_STADT: &str = "OG-DE-KONTEXT-0011";
pub const REGEL_IHM: &str = "OG-DE-KONTEXT-0012";
pub const REGEL_IHN: &str = "OG-DE-KONTEXT-0013";
pub const REGEL_IHR: &str = "OG-DE-KONTEXT-0014";
pub const REGEL_MANN: &str = "OG-DE-KONTEXT-0015";
pub const REGEL_ISST: &str = "OG-DE-KONTEXT-0016";
pub const REGEL_FASST: &str = "OG-DE-KONTEXT-0017";
pub const REGEL_WAREN: &str = "OG-DE-KONTEXT-0018";
pub const REGEL_WAGEN: &str = "OG-DE-KONTEXT-0019";
pub const REGEL_LEBEN: &str = "OG-DE-KONTEXT-0020";
pub const REGEL_RAD: &str = "OG-DE-KONTEXT-0021";
pub const REGEL_WEG: &str = "OG-DE-KONTEXT-0022";
pub const REGEL_RECHT: &str = "OG-DE-KONTEXT-0023";
pub const REGEL_WERT: &str = "OG-DE-KONTEXT-0024";
pub const REGEL_FREUDE: &str = "OG-DE-KONTEXT-0025";
pub const REGEL_FUER: &str = "OG-DE-KONTEXT-0026";
pub const REGEL_LIEBER: &str = "OG-DE-KONTEXT-0027";
pub const REGEL_NEUEN: &str = "OG-DE-KONTEXT-0028";
pub const REGEL_SCHOENE: &str = "OG-DE-KONTEXT-0029";
pub const REGEL_SIE: &str = "OG-DE-KONTEXT-0030";
pub const REGEL_SICHT: &str = "OG-DE-KONTEXT-0031";
pub const REGEL_SONNT: &str = "OG-DE-KONTEXT-0032";
pub const REGEL_STRIKTE: &str = "OG-DE-KONTEXT-0033";
pub const REGEL_SICHT_LANGE: &str = "OG-DE-KONTEXT-0034";
pub const REGEL_UNS: &str = "OG-DE-KONTEXT-0035";
pub const REGEL_WAREN_WAHREN: &str = "OG-DE-KONTEXT-0036";
pub const REGEL_WEIST: &str = "OG-DE-KONTEXT-0037";
pub const REGEL_BEREIT: &str = "OG-DE-KONTEXT-0038";
pub const REGEL_GRAT: &str = "OG-DE-KONTEXT-0039";
pub const REGEL_MUSSE: &str = "OG-DE-KONTEXT-0040";
pub const REGEL_RIEGEL: &str = "OG-DE-KONTEXT-0041";
pub const REGEL_WEISE: &str = "OG-DE-KONTEXT-0042";

/// Auslösewörter für vorfilter (Wortform, Groß- und Kleinschreibung wie im Text).
pub const AUSLOESER: &[&str] = &[
    "viel", "fiel", "tot", "Tod", "Stadt", "statt", "im", "in", "ihre", "man", "Mann", "ist",
    "fast", "Waren", "waren", "wagen", "leben", "Leben", "Rat", "weg", "recht", "wert", "Wert",
    "Freunde", "führ", "liebe", "neun", "schone", "sei", "Sei", "sich", "sonst", "strickte",
    "Sucht", "und", "wahren", "weißt", "breit", "Grad", "Muse", "Regel", "Wiese",
];

/// Wörter, nach denen ein Rest „fiel“ (Präteritum) als Partikel oder Präposition folgen kann.
const PARTIKEL: &[&str] = &[
    "auf", "ab", "an", "aus", "hin", "her", "herab", "herunter", "nieder", "um", "vom", "vor",
    "zurück", "weg", "runter", "hinab", "hinunter", "über", "durch", "in",
];

/// Unbestimmte Artikel und Possessive (nur Artikelformen, keine Relativpronomen).
const UNBESTIMMT: &[&str] = &[
    "ein", "einen", "einem", "einer", "eines", "kein", "keinen", "keinem", "keiner", "keines",
    "mein", "meinen", "meinem", "dein", "deinen", "deinem", "sein", "seinen", "seinem", "unser",
    "unseren", "unserem", "euer", "euren", "eurem",
];

/// Bestimmte Artikel, die auch Relativpronomen sind (nur mit Prüfung des Vorworts).
const BESTIMMT: &[&str] = &["der", "die", "das", "den", "dem", "des"];

/// Lösungswörter nach Verben des Gebens/Helfens mit Dativobjekt (Valenz: im = ihm).
const DATIV_VERBEN: &[&str] = &[
    "geben",
    "schenken",
    "zeigen",
    "sagen",
    "erklären",
    "bringen",
    "schicken",
    "leihen",
    "empfehlen",
    "danken",
    "gratulieren",
    "schreiben",
    "anbieten",
    "versprechen",
    "reichen",
    "verkaufen",
    "helfen",
    "erzählen",
    "vorlesen",
    "beibringen",
    "übergeben",
    "überreichen",
    "wünschen",
    "werfen",
    "zuwerfen",
    "bieten",
    "verschaffen",
    "erlauben",
    "befehlen",
    "senden",
    "zusenden",
    "überlassen",
    "entreißen",
    "verraten",
    "ausrichten",
    "beschaffen",
    "auftragen",
    "zurufen",
    "zunicken",
    "zuwinken",
    "zulächeln",
    "zuflüstern",
    "vorschlagen",
    "verzeihen",
];

/// Reflexive Verben mit Akkusativ-Reflexivum (sich freuen, sich erinnern, …), für „und“ statt „uns“.
const REFLEXIV: &[&str] = &[
    "freuen",
    "erinnern",
    "beeilen",
    "kümmern",
    "interessieren",
    "gewöhnen",
    "verabreden",
    "verlieben",
    "treffen",
    "sehen",
    "unterhalten",
    "schämen",
];

/// Zeitwörter und Maßangaben, die nach „fast“ oder „ist“ eine Adverbialphrase bilden (kein Objekt).
const ZEIT_NOMEN: &[&str] = &[
    "Abend",
    "Abende",
    "Morgen",
    "Nachmittag",
    "Mittag",
    "Nacht",
    "Nächte",
    "Woche",
    "Wochen",
    "Monat",
    "Monate",
    "Jahr",
    "Jahre",
    "Sommer",
    "Winter",
    "Herbst",
    "Frühling",
    "Zeit",
    "Moment",
    "Augenblick",
    "Stunde",
    "Stunden",
    "Tag",
    "Tage",
    "Minute",
    "Minuten",
    "Sekunde",
    "Sekunden",
    "Uhr",
    "Jahrzehnt",
    "Jahrzehnte",
    "Weile",
    "Montag",
    "Dienstag",
    "Mittwoch",
    "Donnerstag",
    "Freitag",
    "Samstag",
    "Sonnabend",
    "Sonntag",
    "Wochenende",
    "Mal",
];

/// Substantive, nach denen „neun“ nur als Zahl stehen kann (Uhr, Jahre usw.).
const ZAHL_NOMEN: &[&str] = &[
    "Uhr",
    "Jahre",
    "Jahren",
    "Tage",
    "Tagen",
    "Monate",
    "Monaten",
    "Wochen",
    "Minuten",
    "Stunden",
    "Meter",
    "Euro",
    "Mark",
    "Kilo",
    "Kilometer",
    "Prozent",
    "Grad",
];

/// Befund anlegen (Art E, Konfidenz 900, ein Ersatz). Die Regel-ID muss in RULES stehen (sonst kein Befund).
fn finding(
    regel: &str,
    wd: &Wd,
    replacement: &str,
    features: &[(&str, &str)],
    out: &mut Vec<Fund>,
) {
    finding_with_confidence(regel, wd, replacement, features, out, KONF);
}

/// F5c: like `finding`, with the confidence of the finding (900 certain, 850 likely).
fn finding_with_confidence(
    regel: &str,
    wd: &Wd,
    replacement: &str,
    features: &[(&str, &str)],
    out: &mut Vec<Fund>,
    confidence: u16,
) {
    let Some(id) = rule_index(regel) else { return };
    out.push((
        Finding {
            rule: id,
            start: wd.start,
            end: wd.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: replacement.to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: confidence,
            evidence: features.iter().map(|(k, v)| ev(k, v)).collect(),
        },
        Kind::Error,
    ));
}

/// F5c: every nominative reading of the pronoun is neuter singular („das“, „es“, „dies“, „dieses“, „alles“, „jenes“). Behind
/// such a subject a bare noun is a regular predicative („Das ist Mord.“), so „Das ist Tod.“ is no certain confusion.
fn neuter_pronoun(word: &Wd) -> bool {
    let mut nominative = word
        .an
        .iter()
        .filter(|a| a.tag.contains(":NOM:"))
        .peekable();
    nominative.peek().is_some() && nominative.all(|a| a.tag.contains(":NOM:SIN:NEU"))
}

/// Wie `befund`, aber der Ersatz ist nur ein Vorschlag (SuggestOnly): nicht automatisch anwenden.
fn finding_only_suggestion(
    regel: &str,
    wd: &Wd,
    ersatz: &str,
    merkmale: &[(&str, &str)],
    out: &mut Vec<Fund>,
) {
    finding(regel, wd, ersatz, merkmale, out);
    if let Some((b, _)) = out.last_mut() {
        if let Some(r) = b.repl.first_mut() {
            r.safety = EditSafety::SuggestOnly;
        }
    }
}

/// Wort an Stelle i der Satzsicht (Wortform und Lesarten).
fn wd<'s, 'a>(s: &SentenceView<'s, 'a>, i: usize) -> Option<&'s Wd<'a>> {
    s.worte.get(i).map(|x| x.wd)
}

/// Beide Wörter liegen im selben Teilsatz.
fn equal_part(s: &SentenceView, i: usize, j: usize) -> bool {
    matches!((s.worte.get(i), s.worte.get(j)), (Some(a), Some(b)) if a.part == b.part)
}

/// Exklusives Ende des Teilsatzes, zu dem Wort i gehört.
fn part_end(s: &SentenceView, i: usize) -> usize {
    s.worte
        .get(i)
        .and_then(|w| s.teile.get(w.part))
        .map_or(i + 1, |t| t.end)
}

/// Anfang des Teilsatzes, zu dem Wort i gehört.
fn part_start(s: &SentenceView, i: usize) -> usize {
    s.worte
        .get(i)
        .and_then(|w| s.teile.get(w.part))
        .map_or(i, |t| t.start)
}

/// Wort b folgt unmittelbar auf Wort a (nur Leerraum dazwischen).
fn direct(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|z| z.chars().all(char::is_whitespace))
}

/// Kleingeschriebene Wortform in einer Liste.
fn kl_in(w: &Wd, liste: &[&str]) -> bool {
    let k = w.lower();
    liste.contains(&&*k)
}

/// Eine Analyse des Wortes hat eines der Lemmata.
fn lemma_in(w: &Wd, liste: &[&str]) -> bool {
    w.an.iter().any(|a| liste.contains(&&*a.lemma))
}

/// Ist der bestimmte Artikel an Stelle a ein Relativpronomen? (Nach Substantiv, Pronomen oder Komma.)
fn relativ_verdacht(text: &str, s: &SentenceView, a: usize) -> bool {
    if a == 0 {
        return false;
    }
    let (Some(p), Some(c)) = (wd(s, a - 1), wd(s, a)) else {
        return true;
    };
    lesart_any(p, |t| {
        t.starts_with("SUB") || t.starts_with("EIG") || t.starts_with("PRO")
    }) || text
        .get(p.end as usize..c.start as usize)
        .is_none_or(|z| z.contains(','))
}

/// Unmittelbar davor ein Artikel oder Possessiv: unbestimmt aus `unbestimmt` (nie Relativpronomen), bestimmt aus `bestimmt`
/// nur, wenn er nicht Relativpronomen ist. Nach Koordination („und das leben“) gilt der Artikel als Pronomen und zählt nicht.
fn artikel_before(
    text: &str,
    s: &SentenceView,
    f: usize,
    unbestimmt: &[&str],
    bestimmt: &[&str],
) -> bool {
    let (Some(p), Some(w)) = (f.checked_sub(1).and_then(|i| wd(s, i)), wd(s, f)) else {
        return false;
    };
    if !direct(text, p, w) {
        return false;
    }
    if kl_in(p, unbestimmt) {
        return true;
    }
    if !kl_in(p, bestimmt) || relativ_verdacht(text, s, f - 1) {
        return false;
    }
    // Bestimmter Artikel nur nach Verb, Präposition oder am Satzanfang („die weg ist“: Demonstrativ nach „wenn“ ist kein Begleiter).
    let a = f - 1;
    let head_ok = a == 0
        || wd(s, a - 1)
            .is_some_and(|v| lesart_any(v, |t| t.starts_with("VER") || t.starts_with("PRP")));
    // Koordination vor dem Artikel („dies und das“): Pronomen, kein Begleiter.
    head_ok
        && !(f >= 2 && wd(s, f - 2).is_some_and(|k| kl_in(k, &["und", "oder", "sowie", "bzw."])))
}

/// Folgt auf das Wort (ohne Leerraum) ein Satzzeichen, das das Ende eines Satzes oder einer Rede markiert?
fn satzende_after(text: &str, w: &Wd) -> bool {
    match text.get(w.end as usize..).map(|z| z.trim_start()) {
        None => false,
        Some(z) => z.is_empty() || z.starts_with(['.', '!', '?', '…', ';', '“', '"', '»', ')']),
    }
}

/// Artikel-Pronomen wie „einen“ oder „den“ in „blasen einen weg“ bilden kein Wort mit dem Folgewort; für „weg“ nicht zulässig.
const WEG_UNBESTIMMT: &[&str] = &[
    "ein", "eine", "eines", "einer", "einem", "kein", "keine", "keines", "keiner", "keinem",
    "mein", "meine", "meines", "meiner", "meinem", "dein", "deine", "deines", "deiner", "deinem",
    "sein", "seine", "seines", "seiner", "seinem", "unser", "unsere", "unseres", "unserer",
    "unserem", "euer", "eure", "eures", "eurer", "eurem",
];
const WEG_BESTIMMT: &[&str] = &["der", "die", "das", "dem", "des"];

/// Flektiertes attributives Adjektiv (nicht prädikativ): endet auf -e, -en, -em, -er, -es.
fn attributiv_inflected(w: &Wd) -> bool {
    let t = w.text;
    let inflected = t.ends_with('e')
        || t.ends_with("en")
        || t.ends_with("em")
        || t.ends_with("er")
        || t.ends_with("es");
    inflected && lesart_any(w, |x| x.starts_with("ADJ") && !x.starts_with("ADJ:PRD"))
}

/// Regel 0009 (RK-A-033): „viel“ statt „fiel“. Finitum im Teilsatz, Subjekt (er, es, ich oder Nominativ-NP im Singular) direkt davor, danach Partikel oder Satzende.
fn fiel(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if !lesarten_alle(w, |t| !t.starts_with("PRO") && !t.starts_with("ZAL")) {
        return;
    }
    let (a, e) = (part_start(s, f), part_end(s, f));
    if f <= a || (a..e).any(|k| k != f && wd(s, k).is_some_and(|x| x.any_finite())) {
        return;
    }
    let Some(sub) = wd(s, f - 1) else { return };
    if !direct(text, sub, w) {
        return;
    }
    let person = matches!(&*sub.lower(), "er" | "es" | "ich")
        && lesart_any(sub, |t| t.starts_with("PRO:PER") && t.contains(":NOM"));
    let np = f >= a + 2
        && lesart_any(sub, |t| t.starts_with("SUB") && t.contains(":NOM:SIN"))
        && wd(s, f - 2)
            .is_some_and(|d| lesart_any(d, |t| t.starts_with("ART") && t.contains(":NOM:SIN")));
    if !(person || np) {
        return;
    }
    // Folgewort ist Partikel oder Präposition („fiel auf …“), oder „viel“ endet den Satz (kein Komma, kein Ellipsenrest).
    let partikel = f + 1 < e && wd(s, f + 1).is_some_and(|n| kl_in(n, PARTIKEL));
    let satzende = f + 1 >= e && !kl_in(sub, &["ich"]) && satzende_after(text, w);
    if !(partikel || satzende) {
        return;
    }
    finding(
        REGEL_FIEL,
        w,
        "fiel",
        &[
            ("anchor", w.text),
            ("subject", sub.text),
            ("structure", "finitum"),
        ],
        out,
    );
}

/// Regel 0009, Zweig b (P4b, K12): „fiel“ statt „viel“ als Mengenwort vor einem Nomen. Nach einer Präposition, nach „zu“,
/// „sehr“, „allzu“ oder „genug“ und nach einer Form von „haben“ steht kein Finitum; direkt danach folgt ein Nomen. Ein
/// Satzanfang „Dann fiel Schnee“ fällt nicht darunter (kein Vorwort). Ersatz „viel“ (Konfidenz 900).
fn fiel_statt_viel(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if f == 0 || !lesarten_alle(w, |t| t.starts_with("VER")) {
        return;
    }
    let (Some(p), Some(n)) = (wd(s, f - 1), wd(s, f + 1)) else {
        return;
    };
    if !equal_part(s, f - 1, f)
        || !equal_part(s, f, f + 1)
        || !direct(text, p, w)
        || !direct(text, w, n)
    {
        return;
    }
    let preface = lesart_any(p, |t| t.starts_with("PRP"))
        || lemma_in(p, &["haben"])
        || kl_in(p, &["zu", "sehr", "allzu", "genug"]);
    if !preface || n.declared || !lesarten_alle(n, |t| t.starts_with("SUB")) {
        return;
    }
    finding(
        REGEL_FIEL,
        w,
        "viel",
        &[
            ("anchor", p.text),
            ("object", n.text),
            ("structure", "mengenwort"),
        ],
        out,
    );
}

/// Regel 0010 (RK-A-035): „tot“ nach maskulinem Artikel (Nomen „Tod“) und „Tod“ nach Kopula (Adjektiv „tot“).
fn tod(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.declared {
        return;
    }
    match w.text {
        "tot" => {
            if f == 0 || !lesarten_alle(w, |t| t.starts_with("ADJ:PRD") || t.starts_with("ZUS")) {
                return;
            }
            let Some(p) = wd(s, f - 1) else { return };
            if !direct(text, p, w) {
                return;
            }
            // Folgewort darf kein Partizip oder Adjektiv sein („der tot geglaubte …“: Zusammensetzung tot-geglaubt).
            if wd(s, f + 1).is_some_and(|n| {
                n.an.iter().any(|a| {
                    a.tag.starts_with("PA")
                        || a.tag.starts_with("ADJ")
                        || a.tag.starts_with("VER:PA")
                })
            }) {
                return;
            }
            let ok = kl_in(
                p,
                &[
                    "ein", "einen", "einem", "kein", "keinen", "keinem", "dieser", "diesen",
                    "diesem", "jeder", "jeden", "jedem", "mein", "meinen", "meinem", "dein",
                    "deinen", "deinem", "sein", "seinen", "seinem", "unser", "unseren", "unserem",
                    "euer", "euren", "eurem",
                ],
            ) || (kl_in(p, &["der", "den", "dem"]) && !relativ_verdacht(text, s, f - 1));
            if ok {
                finding(
                    REGEL_TOD,
                    w,
                    "Tod",
                    &[("anchor", "tot"), ("article", p.text)],
                    out,
                );
            }
        }
        "Tod" => {
            if f == 0 || !lesarten_alle(w, |t| t.starts_with("SUB")) {
                return;
            }
            let Some(p) = wd(s, f - 1) else { return };
            let kopula = equal_part(s, f - 1, f)
                && p.any_finite()
                && lemma_in(p, &["sein", "werden", "bleiben"])
                && direct(text, p, w);
            // Subjekt: nur Personal- oder Demonstrativpronomen („Krieg ist Tod“ als Prädikatsnomen bleibt unberührt).
            let subjekt = f >= 2
                && wd(s, f - 2).is_some_and(|x| {
                    lesart_any(x, |t| t.starts_with("PRO:PER") || t.starts_with("PRO:DEM"))
                });
            if kopula && subjekt && f + 1 == part_end(s, f) {
                // F5c (rule version 2): behind a neuter pronoun the noun can be the predicative: a likely error.
                let confidence = if wd(s, f - 2).is_some_and(neuter_pronoun) {
                    KONF_LIKELY
                } else {
                    KONF
                };
                finding_with_confidence(
                    REGEL_TOD,
                    w,
                    "tot",
                    &[
                        ("anchor", "Tod"),
                        ("verb", p.text),
                        ("structure", "praedikativ"),
                    ],
                    out,
                    confidence,
                );
            }
        }
        _ => {}
    }
}

/// Regel 0011 (RK-A-036): „Stadt“ statt „statt“ nach „findet“ (stattfinden) und „statt“ statt „Stadt“ nach Präposition und fem. Artikel.
fn stadt(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    match w.text {
        "Stadt" => {
            if f == 0 || !lesarten_alle(w, |t| t.starts_with("SUB")) {
                return;
            }
            let Some(p) = wd(s, f - 1) else { return };
            let verb = equal_part(s, f - 1, f)
                && direct(text, p, w)
                && lemma_in(p, &["finden"])
                && p.any_finite();
            if verb && f + 1 == part_end(s, f) {
                finding(
                    REGEL_STADT,
                    w,
                    "statt",
                    &[
                        ("anchor", "Stadt"),
                        ("verb", p.text),
                        ("structure", "verbzusatz"),
                    ],
                    out,
                );
            }
        }
        "statt" => {
            if f < 2 {
                return;
            }
            let (Some(a), Some(p)) = (wd(s, f - 1), wd(s, f - 2)) else {
                return;
            };
            // Possessive fehlen absichtlich: „an deiner statt“ ist eine feste Wendung.
            let fem = [
                "der", "die", "eine", "einer", "diese", "dieser", "keiner", "jeder", "jede",
            ];
            if kl_in(a, &fem)
                && direct(text, a, w)
                && direct(text, p, a)
                && lesart_any(p, |t| t.starts_with("PRP"))
            {
                finding(
                    REGEL_STADT,
                    w,
                    "Stadt",
                    &[
                        ("anchor", "statt"),
                        ("preposition", p.text),
                        ("structure", "praeposition"),
                    ],
                    out,
                );
            }
        }
        _ => {}
    }
}

/// Regel 0012 (RK-A-037): „ihm“ statt „im“ nach Verb mit Dativobjekt und Akkusativ-Artikel danach (Verschmelzung ist nur Präposition + Dativ).
fn ihm(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "im" || !lesarten_alle(w, |t| t.starts_with("PRP")) || f == 0 {
        return;
    }
    let (Some(p), Some(n)) = (wd(s, f - 1), wd(s, f + 1)) else {
        return;
    };
    let e = part_end(s, f);
    if !equal_part(s, f - 1, f) || !direct(text, p, w) || f + 1 >= e || !direct(text, w, n) {
        return;
    }
    let verb = lesart_any(p, |t| t.starts_with("VER")) && lemma_in(p, DATIV_VERBEN);
    if verb
        && kl_in(
            n,
            &[
                "das", "den", "die", "ein", "eine", "einen", "diesen", "dieses", "dieser", "diese",
                "meinen", "deinen", "seinen", "ihren", "unseren", "euren", "keinen", "keine",
            ],
        )
    {
        finding(
            REGEL_IHM,
            w,
            "ihm",
            &[("anchor", "im"), ("verb", p.text), ("object", n.text)],
            out,
        );
    }
}

/// Regel 0013 (RK-A-037): „ihn“ statt „in“ nach finitem Verb, vor einer Partikel, die keine Präposition-Ergänzung nimmt (rief in an).
fn ihn(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "in"
        || !lesarten_alle(w, |t| t.starts_with("PRP"))
        || f == 0
        || f + 1 >= part_end(s, f)
    {
        return;
    }
    let (Some(p), Some(n)) = (wd(s, f - 1), wd(s, f + 1)) else {
        return;
    };
    if !equal_part(s, f - 1, f) || !direct(text, p, w) || !direct(text, w, n) {
        return;
    }
    if p.any_finite()
        && lesart_any(p, |t| t.starts_with("VER"))
        && kl_in(n, &["an", "nach", "auf", "zurück", "fest", "ab", "mit"])
    {
        finding(
            REGEL_IHN,
            w,
            "ihn",
            &[("anchor", "in"), ("verb", p.text), ("particle", n.text)],
            out,
        );
    }
}

/// Regel 0014 (RK-A-037): „ihr“ statt „ihre“ (Dativpronomen) vor einem Artikel-Objekt; Possessiv kann nie vor einem Artikel stehen.
fn ihre(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "ihre" || !lesarten_alle(w, |t| t.starts_with("PRO:POS")) {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if !equal_part(s, f, f + 1) || !direct(text, w, n) {
        return;
    }
    if kl_in(
        n,
        &[
            "das", "den", "die", "dem", "ein", "eine", "einen", "einem", "diesen", "diese",
            "dieses", "dieser",
        ],
    ) {
        finding(
            REGEL_IHR,
            w,
            "ihr",
            &[
                ("anchor", "ihre"),
                ("object", n.text),
                ("structure", "dativpronomen"),
            ],
            out,
        );
    }
}

/// Regel 0015 (RK-A-038): „Mann“ statt „man“ nach Artikel oder flektiertem attributivem Adjektiv.
fn mann(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "man" || !lesarten_alle(w, |t| t.starts_with("PRO:IND")) || f == 0 {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !direct(text, p, w) {
        return;
    }
    // Bestimmter Artikel (der, den, dem) nur nach Verb oder am Satzanfang: „in dem man“ ist ein Relativsatz, kein Fehler.
    let pi = f - 1;
    let after_verb_or_start = pi == 0
        || (pi >= 1 && wd(s, pi - 1).is_some_and(|v| lesart_any(v, |t| t.starts_with("VER"))));
    let ok = artikel_before(
        text,
        s,
        f,
        &[
            "ein", "einen", "einem", "kein", "keinen", "keinem", "dieser", "diesen", "diesem",
            "jeder", "jeden", "jedem", "mein", "meinen", "meinem", "dein", "deinen", "deinem",
            "sein", "seinen", "seinem", "unser", "unseren", "unserem", "euer", "euren", "eurem",
        ],
        &[],
    ) || (after_verb_or_start && artikel_before(text, s, f, &[], &["der", "den", "dem"]))
        || (attributiv_inflected(p)
            && f >= 2
            && wd(s, f - 2)
                .is_some_and(|a| kl_in(a, &["ein", "eine", "einen", "einem", "einer", "eines"])));
    if ok {
        finding(
            REGEL_MANN,
            w,
            "Mann",
            &[
                ("anchor", "man"),
                ("article", p.text),
                ("structure", "nomen"),
            ],
            out,
        );
    }
}

/// Regel 0016 (RK-A-038): „isst“ statt „ist“ vor einem maskulinen Akkusativ-Objekt (den Apfel) bis Satzende.
fn is(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "ist" || !lesarten_alle(w, |t| t.starts_with("VER")) {
        return;
    }
    let e = part_end(s, f);
    if f + 1 >= e {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if !direct(text, w, n)
        || !kl_in(
            n,
            &[
                "den", "einen", "meinen", "deinen", "seinen", "ihren", "unseren", "euren",
                "diesen", "jeden", "keinen",
            ],
        )
    {
        return;
    }
    let mut k = f + 2;
    while k < e && wd(s, k).is_some_and(attributiv_inflected) {
        k += 1;
    }
    if k >= e {
        return;
    }
    let Some(sub) = wd(s, k) else { return };
    if !lesart_any(sub, |t| t.starts_with("SUB"))
        || tags::time_measure(sub.text)
        || tags::measure_noun(sub.text)
        || ZEIT_NOMEN.contains(&sub.text)
    {
        return;
    }
    let schluss =
        k + 1 >= e || wd(s, k + 1).is_some_and(|x| kl_in(x, &["und", "aber", "oder", "dann"]));
    if schluss {
        // Der Befund ist sicher („ist den“ ist nie korrekt), der Ersatz nur Vorschlag: „ist den Zug“ kann auch ein Kasusfehler sein.
        finding_only_suggestion(
            REGEL_ISST,
            w,
            "isst",
            &[
                ("anchor", "ist"),
                ("object", sub.text),
                ("structure", "akkusativobjekt"),
            ],
            out,
        );
    }
}

/// Regel 0017 (RK-A-038): „fasst“ statt „fast“ vor einem Akkusativ-Objekt (den Entschluss) bis Satzende; Zeitangaben bleiben.
fn fasst(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "fast" || !lesarten_alle(w, |t| t.starts_with("ADV")) {
        return;
    }
    let e = part_end(s, f);
    if f + 1 >= e {
        return;
    }
    let Some(d) = wd(s, f + 1) else { return };
    if !direct(text, w, d) || !kl_in(d, &["den", "einen", "diesen", "jeden", "keinen"]) {
        return;
    }
    let mut k = f + 2;
    while k < e && wd(s, k).is_some_and(attributiv_inflected) {
        k += 1;
    }
    if k >= e {
        return;
    }
    let Some(sub) = wd(s, k) else { return };
    if !lesart_any(sub, |t| t.starts_with("SUB"))
        || ZEIT_NOMEN.contains(&sub.text)
        || tags::time_measure(sub.text)
    {
        return;
    }
    let schluss = k + 1 >= e || wd(s, k + 1).is_some_and(|x| kl_in(x, &["und", "aber", "oder"]));
    if schluss {
        finding(
            REGEL_FASST,
            w,
            "fasst",
            &[
                ("anchor", "fast"),
                ("object", sub.text),
                ("structure", "akkusativobjekt"),
            ],
            out,
        );
    }
}

/// Regel 0018 (RK-A-038): „waren“ statt „Waren“ nach Subjekt „sie“ oder „wir“ und vor Adjektiv, Adverb oder Präposition.
fn waren_verb(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "Waren" || f == 0 || !lesarten_alle(w, |t| t.starts_with("SUB")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !direct(text, p, w)
        || !kl_in(p, &["sie", "wir"])
        || f + 1 >= part_end(s, f)
        || !equal_part(s, f, f + 1)
    {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if lesart_any(n, |t| {
        t.starts_with("ADJ") || t.starts_with("ADV") || t.starts_with("PRP")
    }) {
        finding(
            REGEL_WAREN,
            w,
            "waren",
            &[
                ("anchor", "Waren"),
                ("subject", p.text),
                ("structure", "verbform"),
            ],
            out,
        );
    }
}

/// Regel 0019 (RK-A-038): „Wagen“ statt „wagen“ nach Artikel oder Possessiv.
fn wagen(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "wagen" || f == 0 || !lesarten_alle(w, |t| t.starts_with("VER")) {
        return;
    }
    if artikel_before(text, s, f, UNBESTIMMT, BESTIMMT) {
        finding(
            REGEL_WAGEN,
            w,
            "Wagen",
            &[("anchor", "wagen"), ("structure", "nomen")],
            out,
        );
    }
}

/// Regel 0020 (RK-A-038): „Leben“ statt „leben“ nach Artikel; „lebt“ oder „lebe“ statt „Leben“ nach Personalpronomen mit Adverb danach.
fn leben(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    match w.text {
        "leben" => {
            if f == 0 || !lesarten_alle(w, |t| t.starts_with("VER")) {
                return;
            }
            if artikel_before(
                text,
                s,
                f,
                &[
                    "ein", "einem", "eines", "kein", "keinem", "keines", "mein", "meinem", "dein",
                    "deinem", "sein", "seinem", "unser", "unserem", "euer", "eurem",
                ],
                &["das", "dem", "des"],
            ) {
                finding(
                    REGEL_LEBEN,
                    w,
                    "Leben",
                    &[("anchor", "leben"), ("structure", "nomen")],
                    out,
                );
            }
        }
        "Leben" => {
            if f == 0 || !lesarten_alle(w, |t| t.starts_with("SUB")) {
                return;
            }
            let Some(p) = wd(s, f - 1) else { return };
            if !direct(text, p, w) {
                return;
            }
            let form = match &*p.lower() {
                "ich" => "lebe",
                "du" => "lebst",
                "er" => "lebt",
                "wir" => "leben",
                _ => return,
            };
            let sequence = f + 1 < part_end(s, f)
                && wd(s, f + 1).is_some_and(|n| {
                    lesart_any(n, |t| t.starts_with("ADV") || t.starts_with("ADJ:PRD"))
                });
            if sequence {
                finding(
                    REGEL_LEBEN,
                    w,
                    form,
                    &[
                        ("anchor", "Leben"),
                        ("subject", p.text),
                        ("structure", "verbform"),
                    ],
                    out,
                );
            }
        }
        _ => {}
    }
}

/// Regel 0021 (RK-A-038 und RK-A-052): „Rad“ statt „Rat“ nach „fahren“ (Rad fahren, feste Wendung), nur mit Artikel oder Adjektiv dazwischen.
fn rad(s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "Rat" || !lesarten_alle(w, |t| t.starts_with("SUB")) {
        return;
    }
    let a = part_start(s, f);
    let mut k = f;
    while k > a {
        k -= 1;
        let Some(x) = wd(s, k) else { return };
        if lemma_in(x, &["fahren"]) && lesart_any(x, |t| t.starts_with("VER")) {
            finding(
                REGEL_RAD,
                w,
                "Rad",
                &[
                    ("anchor", "Rat"),
                    ("verb", x.text),
                    ("structure", "feste_wendung"),
                ],
                out,
            );
            return;
        }
        if !lesart_any(x, |t| {
            t.starts_with("ART")
                || t.starts_with("ADJ")
                || t.starts_with("PRO:POS")
                || t.starts_with("PRO:IND")
        }) {
            return;
        }
    }
}

/// Regel 0022 (RK-A-052): „Weg“ statt „weg“ nach Artikel oder Possessiv.
fn away(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "weg"
        || f == 0
        || !lesarten_alle(w, |t| t.starts_with("ADV") || t.starts_with("ZUS"))
    {
        return;
    }
    if artikel_before(text, s, f, WEG_UNBESTIMMT, WEG_BESTIMMT) {
        finding(
            REGEL_WEG,
            w,
            "Weg",
            &[("anchor", "weg"), ("structure", "nomen")],
            out,
        );
    }
}

/// Regel 0023 (RK-A-052): „Recht“ statt „recht“ nach unbestimmtem Artikel vor „auf“ oder nach „haben“ am Teilsatzende.
fn recht(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    // Mindestens eine Lesart als Adjektiv oder Adverb; der Artikel oder „haben“ davor legt die Lesart fest.
    if w.text != "recht"
        || f == 0
        || !lesart_any(w, |t| t.starts_with("ADJ:PRD") || t.starts_with("ADV"))
    {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !direct(text, p, w) {
        return;
    }
    // Nur „ein recht auf …“ (Nomen). „hast recht“ ist laut Katalog D die zulässige Kleinschreibung (Option), kein Fehler.
    let unbest = kl_in(
        p,
        &[
            "ein", "einen", "einem", "einer", "eines", "kein", "keinen", "keinem", "keiner",
            "keines",
        ],
    ) && f + 1 < part_end(s, f)
        && wd(s, f + 1).is_some_and(|n| kl_in(n, &["auf", "zu", "für", "von", "um", "an"]));
    if unbest {
        finding(
            REGEL_RECHT,
            w,
            "Recht",
            &[("anchor", "recht"), ("structure", "nomen")],
            out,
        );
    }
}

/// Regel 0024 (RK-A-052): „Wert“ statt „wert“ nach unbestimmtem Artikel; „wert“ statt „Wert“ nach Kopula vor „zu“.
fn wert(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    match w.text {
        "wert" => {
            if f == 0 || !lesarten_alle(w, |t| t.starts_with("ADV")) {
                return;
            }
            // „das wert“ ist Demonstrativ mit Adjektiv („das ist es wert“): für „wert“ entfällt „das“ als Artikel.
            if artikel_before(text, s, f, UNBESTIMMT, &["der", "die", "dem", "des", "den"]) {
                finding(
                    REGEL_WERT,
                    w,
                    "Wert",
                    &[("anchor", "wert"), ("structure", "nomen")],
                    out,
                );
            }
        }
        "Wert" => {
            if f == 0 || !lesarten_alle(w, |t| t.starts_with("SUB")) {
                return;
            }
            let Some(p) = wd(s, f - 1) else { return };
            let kopula = equal_part(s, f - 1, f)
                && p.any_finite()
                && lemma_in(p, &["sein", "werden", "bleiben"])
                && direct(text, p, w);
            if kopula && f + 1 < part_end(s, f) && wd(s, f + 1).is_some_and(|n| kl_in(n, &["zu"])) {
                finding(
                    REGEL_WERT,
                    w,
                    "wert",
                    &[
                        ("anchor", "Wert"),
                        ("verb", p.text),
                        ("structure", "praedikativ"),
                    ],
                    out,
                );
            }
        }
        _ => {}
    }
}

/// Regel 0025 (RK-A-070): „Freude“ statt „Freunde“ nach „eine“ (oder „einer“) mit oder ohne Adjektiv dazwischen.
fn freude(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "Freunde" || f == 0 || !lesarten_alle(w, |t| t.starts_with("SUB")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !direct(text, p, w) {
        return;
    }
    let fem = kl_in(p, &["eine", "einer"]);
    let adj = attributiv_inflected(p)
        && f >= 2
        && wd(s, f - 2).is_some_and(|a| kl_in(a, &["eine", "einer"]) && direct(text, a, p));
    if fem || adj {
        finding(
            REGEL_FREUDE,
            w,
            "Freude",
            &[
                ("anchor", "Freunde"),
                ("article", p.text),
                ("structure", "kongruenz"),
            ],
            out,
        );
    }
}

/// Regel 0026 (RK-A-072): „für“ statt „führ“ nach Kopula und vor Pronomen oder Artikel-Objekt (der Imperativ kommt nach Kopula nicht vor).
fn fuer(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "führ" || f == 0 || !lesarten_alle(w, |t| t.starts_with("VER:IMP")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !equal_part(s, f - 1, f)
        || !direct(text, p, w)
        || !lemma_in(p, &["sein"])
        || !p.any_finite()
        || f + 1 >= part_end(s, f)
    {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if direct(text, w, n)
        && kl_in(
            n,
            &[
                "dich", "dir", "mich", "mir", "uns", "euch", "ihn", "ihm", "den", "die", "das",
                "einen", "einem", "einer", "eine", "ein", "dem",
            ],
        )
    {
        finding(
            REGEL_FUER,
            w,
            "für",
            &[
                ("anchor", "führ"),
                ("verb", p.text),
                ("object", n.text),
                ("structure", "praeposition"),
            ],
            out,
        );
    }
}

/// Regel 0027 (RK-A-095): „lieber“ statt „liebe“ als Adverb nach finitem Verb vor einem Maskulinum oder Neutrum im Singular.
fn lieber(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "liebe" || f == 0 || !lesart_any(w, |t| t.starts_with("VER")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    // Das Vorwort ist ein Verb und nur ein Verb („Meine liebe Hund“: Possessiv mit Verblesart meinen ist kein Finitum).
    let only_verb = !lesart_any(p, |t| {
        t.starts_with("PRO")
            || t.starts_with("ART")
            || t.starts_with("ADJ")
            || t.starts_with("KON")
            || t.starts_with("PRP")
    });
    if !equal_part(s, f - 1, f)
        || !direct(text, p, w)
        || !p.any_finite()
        || !only_verb
        || !lesart_any(p, |t| t.starts_with("VER"))
        || lemma_in(p, &["lieben"])
    {
        return;
    }
    if f + 1 >= part_end(s, f) {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if direct(text, w, n)
        && lesarten_alle(n, |t| {
            t.starts_with("SUB") && t.contains(":SIN") && (t.contains(":MAS") || t.contains(":NEU"))
        })
    {
        finding(
            REGEL_LIEBER,
            w,
            "lieber",
            &[
                ("anchor", "liebe"),
                ("verb", p.text),
                ("object", n.text),
                ("structure", "komparativ"),
            ],
            out,
        );
    }
}

/// Regel 0028 (RK-A-099): „neuen“ statt „neun“ (Zahl) zwischen unbestimmtem Artikel und Substantiv.
fn neun(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "neun" || f == 0 || !lesarten_alle(w, |t| t.starts_with("ZAL")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !direct(text, p, w) || f + 1 >= part_end(s, f) {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if !direct(text, w, n)
        || !lesart_any(n, |t| t.starts_with("SUB"))
        || ZAHL_NOMEN.contains(&n.text)
        || ZEIT_NOMEN.contains(&n.text)
    {
        return;
    }
    let ersatz = match &*p.lower() {
        "ein" => "neues",
        "eine" => "neue",
        "einen" | "einem" | "einer" | "eines" => "neuen",
        _ => return,
    };
    finding(
        REGEL_NEUEN,
        w,
        ersatz,
        &[
            ("anchor", "neun"),
            ("article", p.text),
            ("object", n.text),
            ("structure", "adjektiv"),
        ],
        out,
    );
}

/// Regel 0029 (RK-A-114): „schöne“ statt „schone“ (Verb) nach „eine“ oder „einen“ vor Substantiv oder Adjektiv.
fn schoene(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "schone" || f == 0 || !lesarten_alle(w, |t| t.starts_with("VER")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !direct(text, p, w) || f + 1 >= part_end(s, f) {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if !direct(text, w, n) || !lesart_any(n, |t| t.starts_with("SUB") || t.starts_with("ADJ")) {
        return;
    }
    let ersatz = match &*p.lower() {
        "eine" => "schöne",
        "einen" | "einem" | "einer" => "schönen",
        _ => return,
    };
    finding(
        REGEL_SCHOENE,
        w,
        ersatz,
        &[
            ("anchor", "schone"),
            ("article", p.text),
            ("structure", "adjektiv"),
        ],
        out,
    );
}

/// Regel 0030 (RK-A-115): „Sie“ (Pronomen) statt „sei“ am Teilsatzanfang vor einem finiten Verb der 3. Person.
fn sei(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if !lesart_any(w, |t| t.starts_with("VER")) || f != part_start(s, f) || f + 1 >= part_end(s, f)
    {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    // Folgewort ist finit und keine Partizip- oder Adjektivlesart („Sei überzeugt“ bleibt unberührt).
    // Alle Lesarten des Folgeworts sind Verbformen (keine Partikel, kein Possessiv, keine Partizip- oder Adjektivlesart).
    // Modalpartikeln, die die Lexik als Verbform führt („Sei halt jetzt …“), zählen nicht als Finitum.
    let partikel = kl_in(
        n,
        &[
            "halt", "doch", "mal", "eben", "ja", "nur", "bloß", "schon", "auch", "wohl",
        ],
    );
    let finit = !partikel
        && n.any_finite()
        && n.an
            .iter()
            .all(|a| a.tag.starts_with("VER:") && !a.tag.starts_with("VER:PA"));
    if finit && direct(text, w, n) {
        let ersatz = if w.first_upper() { "Sie" } else { "sie" };
        finding(
            REGEL_SIE,
            w,
            ersatz,
            &[
                ("anchor", w.text),
                ("verb", n.text),
                ("structure", "pronomen"),
            ],
            out,
        );
    }
}

/// Regel 0031 (RK-A-116): „Sicht“ statt „sich“ nach feminin-possessivem Dativ (aus meiner sich).
fn sicht(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "sich" || f == 0 || !lesarten_alle(w, |t| t.starts_with("PRO:REF")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if direct(text, p, w)
        && kl_in(
            p,
            &["meiner", "deiner", "seiner", "ihrer", "unserer", "eurer"],
        )
    {
        finding(
            REGEL_SICHT,
            w,
            "Sicht",
            &[
                ("anchor", "sich"),
                ("article", p.text),
                ("structure", "nomen"),
            ],
            out,
        );
    }
}

/// Regel 0032 (RK-A-119): „sonnt“ (Verb sich sonnen) statt „sonst“ vor „sich“ nach Subjekt; Form nach dem Subjekt.
fn sonnt(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "sonst"
        || f == 0
        || f + 1 >= part_end(s, f)
        || !lesarten_alle(w, |t| t.starts_with("ADV"))
    {
        return;
    }
    let (Some(p), Some(n)) = (wd(s, f - 1), wd(s, f + 1)) else {
        return;
    };
    if !direct(text, p, w)
        || !direct(text, w, n)
        || n.text != "sich"
        || !lesart_any(n, |t| t.starts_with("PRO:REF"))
    {
        return;
    }
    let form = match &*p.lower() {
        "er" | "es" => "sonnt",
        "wir" => "sonnen",
        "ich" => "sonne",
        "du" => "sonnst",
        _ => return,
    };
    finding(
        REGEL_SONNT,
        w,
        form,
        &[
            ("anchor", "sonst"),
            ("subject", p.text),
            ("structure", "verbform"),
        ],
        out,
    );
}

/// Regel 0033 (RK-A-122): „strikte“ statt „strickte“ (Verb stricken) nach unbestimmtem Artikel vor einem Nomen oder Adjektiv.
fn strikte(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "strickte" || f == 0 || !lesarten_alle(w, |t| t.starts_with("VER")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !direct(text, p, w) || f + 1 >= part_end(s, f) {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    // Folgewort: Nomen oder Adjektiv; ein großgeschriebenes unbekanntes Wort (Kompositum) gilt als Nomen.
    if !direct(text, w, n)
        || !(lesart_any(n, |t| t.starts_with("SUB") || t.starts_with("ADJ")) || n.first_upper())
    {
        return;
    }
    let ersatz = match &*p.lower() {
        "eine" => "strikte",
        "einen" | "einem" | "einer" | "eines" => "strikten",
        _ => return,
    };
    finding(
        REGEL_STRIKTE,
        w,
        ersatz,
        &[
            ("anchor", "strickte"),
            ("article", p.text),
            ("structure", "adjektiv"),
        ],
        out,
    );
}

/// Regel 0034 (RK-A-123): „Sicht“ statt „Sucht“ in den Wendungen „auf lange“ bzw. „auf kurze“ Sicht.
fn sucht(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "Sucht" || f < 2 || !lesarten_alle(w, |t| t.starts_with("SUB")) {
        return;
    }
    let (Some(a), Some(p)) = (wd(s, f - 1), wd(s, f - 2)) else {
        return;
    };
    if direct(text, a, w)
        && direct(text, p, a)
        && kl_in(a, &["lange", "kurze"])
        && kl_in(p, &["auf"])
    {
        finding(
            REGEL_SICHT_LANGE,
            w,
            "Sicht",
            &[
                ("anchor", "Sucht"),
                ("phrase", "auf lange Sicht"),
                ("structure", "feste_wendung"),
            ],
            out,
        );
    }
}

/// Regel 0035 (RK-A-127): „uns“ statt „und“ nach „wir“ + reflexivem Verb (wir freuen uns auf …).
fn uns(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "und" || f < 2 || !lesarten_alle(w, |t| t.starts_with("KON")) {
        return;
    }
    let (Some(v), Some(sub)) = (wd(s, f - 1), wd(s, f - 2)) else {
        return;
    };
    if !equal_part(s, f - 2, f)
        || !direct(text, v, w)
        || !direct(text, sub, v)
        || !kl_in(sub, &["wir"])
    {
        return;
    }
    if !(v.any_finite() && lemma_in(v, REFLEXIV)) || f + 1 >= part_end(s, f) {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if direct(text, w, n)
        && kl_in(
            n,
            &[
                "auf",
                "über",
                "an",
                "für",
                "nach",
                "um",
                "mit",
                "von",
                "bei",
                "bald",
                "später",
                "morgen",
                "heute",
                "nachher",
                "demnächst",
                "wieder",
            ],
        )
    {
        finding(
            REGEL_UNS,
            w,
            "uns",
            &[
                ("anchor", "und"),
                ("verb", v.text),
                ("subject", sub.text),
                ("structure", "reflexiv"),
            ],
            out,
        );
    }
}

/// Regel 0036 (RK-A-135): „waren“ (Präteritum von sein) statt „wahren“ (Verb) vor Prädikativ-Adjektiv nach „wir“ oder „sie“.
fn wahren(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "wahren" || f == 0 || f + 1 >= part_end(s, f) {
        return;
    }
    let plural = w
        .an
        .iter()
        .any(|a| tags::finite(&a.tag).is_some_and(|fi| fi.number == "PLU" && fi.tense == "PRÄ"));
    if !plural || !equal_part(s, f - 1, f) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    let Some(n) = wd(s, f + 1) else { return };
    // Aussage: „wir/sie wahren glücklich“. Frage mit Inversion: „Was wahren wir glücklich?“ (Subjekt nach dem Verb).
    if direct(text, p, w)
        && kl_in(p, &["wir", "sie"])
        && direct(text, w, n)
        && lesarten_alle(n, |t| t.starts_with("ADJ:PRD"))
    {
        finding(
            REGEL_WAREN_WAHREN,
            w,
            "waren",
            &[
                ("anchor", "wahren"),
                ("subject", p.text),
                ("structure", "praedikativ"),
            ],
            out,
        );
        return;
    }
    if f + 2 < part_end(s, f)
        && direct(text, w, n)
        && kl_in(n, &["wir"])
        && kl_in(p, &["was", "wie", "wer", "wo", "wann"])
    {
        if let Some(a) = wd(s, f + 2) {
            if direct(text, n, a) && lesarten_alle(a, |t| t.starts_with("ADJ:PRD")) {
                finding(
                    REGEL_WAREN_WAHREN,
                    w,
                    "waren",
                    &[
                        ("anchor", "wahren"),
                        ("subject", n.text),
                        ("structure", "praedikativ"),
                    ],
                    out,
                );
            }
        }
    }
}

/// Regel 0037 (RK-A-136): „weist“ (weisen) statt „weißt“ (wissen) vor „auf“ nach 3. Person Singular oder „du“.
fn weist(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "weißt" || f == 0 || !lesart_any(w, |t| t.starts_with("VER")) {
        return;
    }
    let Some(p) = wd(s, f - 1) else { return };
    if !direct(text, p, w)
        || !kl_in(p, &["er", "es", "das", "dies", "dieses", "du"])
        || f + 1 >= part_end(s, f)
    {
        return;
    }
    let Some(n) = wd(s, f + 1) else { return };
    if direct(text, w, n) && kl_in(n, &["auf"]) {
        finding(
            REGEL_WEIST,
            w,
            "weist",
            &[
                ("anchor", "weißt"),
                ("subject", p.text),
                ("particle", "auf"),
            ],
            out,
        );
    }
}

/// Regel 0038 (RK-A-061): „bereit“ statt „breit“ in der festen Wendung sich bereit erklären (Reflexivum und Form von erklären davor).
fn bereit(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "breit"
        || f < 2
        || !lesart_any(w, |t| t.starts_with("ADJ") || t.starts_with("ADV"))
    {
        return;
    }
    let (Some(r), Some(v)) = (wd(s, f - 1), wd(s, f - 2)) else {
        return;
    };
    if direct(text, r, w)
        && direct(text, v, r)
        && kl_in(r, &["mich", "dich", "sich", "uns", "euch"])
        && lemma_in(v, &["erklären"])
        && lesart_any(v, |t| t.starts_with("VER"))
    {
        finding(
            REGEL_BEREIT,
            w,
            "bereit",
            &[
                ("anchor", "breit"),
                ("verb", v.text),
                ("structure", "feste_wendung"),
            ],
            out,
        );
    }
}

/// Regel 0039 (RK-A-075): „Grat“ statt „Grad“ in der festen Wendung schmaler Grat (Adjektiv schmal davor).
fn grat(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "Grad" || f == 0 {
        return;
    }
    let Some(a) = wd(s, f - 1) else { return };
    if direct(text, a, w) && lemma_in(a, &["schmal"]) && lesart_any(a, |t| t.starts_with("ADJ")) {
        finding(
            REGEL_GRAT,
            w,
            "Grat",
            &[
                ("anchor", "Grad"),
                ("adjective", a.text),
                ("structure", "feste_wendung"),
            ],
            out,
        );
    }
}

/// Regel 0040 (RK-A-097): „Muße“ statt „Muse“ in der festen Wendung Zeit und Muße.
fn musse(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "Muse" || f < 2 {
        return;
    }
    let (Some(u), Some(z)) = (wd(s, f - 1), wd(s, f - 2)) else {
        return;
    };
    if direct(text, u, w) && kl_in(u, &["und"]) && direct(text, z, u) && kl_in(z, &["zeit"]) {
        finding(
            REGEL_MUSSE,
            w,
            "Muße",
            &[
                ("anchor", "Muse"),
                ("phrase", "Zeit und Muße"),
                ("structure", "feste_wendung"),
            ],
            out,
        );
    }
}

/// Regel 0041 (RK-A-108): „Riegel“ statt „Regel“ in der festen Wendung Schloss und Riegel.
fn riegel(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "Regel" || f < 2 {
        return;
    }
    let (Some(u), Some(z)) = (wd(s, f - 1), wd(s, f - 2)) else {
        return;
    };
    if direct(text, u, w) && kl_in(u, &["und"]) && direct(text, z, u) && kl_in(z, &["schloss"]) {
        finding(
            REGEL_RIEGEL,
            w,
            "Riegel",
            &[
                ("anchor", "Regel"),
                ("phrase", "Schloss und Riegel"),
                ("structure", "feste_wendung"),
            ],
            out,
        );
    }
}

/// Regel 0042 (RK-A-138): „Weise“ statt „Wiese“ in der festen Wendung Art und Weise.
fn way(text: &str, s: &SentenceView, f: usize, out: &mut Vec<Fund>) {
    let Some(w) = wd(s, f) else { return };
    if w.text != "Wiese" || f < 2 {
        return;
    }
    let (Some(u), Some(z)) = (wd(s, f - 1), wd(s, f - 2)) else {
        return;
    };
    if direct(text, u, w) && kl_in(u, &["und"]) && direct(text, z, u) && kl_in(z, &["art"]) {
        finding(
            REGEL_WEISE,
            w,
            "Weise",
            &[
                ("anchor", "Wiese"),
                ("phrase", "Art und Weise"),
                ("structure", "feste_wendung"),
            ],
            out,
        );
    }
}

/// Prüft einen Satz auf die Verwechslungen B-A1 (Befunde nur für sichere Fälle).
pub fn check(text: &str, s: &SentenceView, out: &mut Vec<Fund>) {
    for f in 0..s.worte.len() {
        let Some(w) = wd(s, f) else { continue };
        if w.declared {
            continue;
        }
        match w.text {
            "viel" => fiel(text, s, f, out),
            "fiel" => fiel_statt_viel(text, s, f, out),
            "tot" | "Tod" => tod(text, s, f, out),
            "Stadt" | "statt" => stadt(text, s, f, out),
            "im" => ihm(text, s, f, out),
            "in" => ihn(text, s, f, out),
            "ihre" => ihre(text, s, f, out),
            "man" => mann(text, s, f, out),
            "ist" => is(text, s, f, out),
            "fast" => fasst(text, s, f, out),
            "Waren" => waren_verb(text, s, f, out),
            "wagen" => wagen(text, s, f, out),
            "leben" | "Leben" => leben(text, s, f, out),
            "Rat" => rad(s, f, out),
            "weg" => away(text, s, f, out),
            "recht" => recht(text, s, f, out),
            "wert" | "Wert" => wert(text, s, f, out),
            "Freunde" => freude(text, s, f, out),
            "führ" => fuer(text, s, f, out),
            "liebe" => lieber(text, s, f, out),
            "neun" => neun(text, s, f, out),
            "schone" => schoene(text, s, f, out),
            "sei" | "Sei" => sei(text, s, f, out),
            "sich" => sicht(text, s, f, out),
            "sonst" => sonnt(text, s, f, out),
            "strickte" => strikte(text, s, f, out),
            "Sucht" => sucht(text, s, f, out),
            "und" => uns(text, s, f, out),
            "wahren" => wahren(text, s, f, out),
            "weißt" => weist(text, s, f, out),
            "breit" => bereit(text, s, f, out),
            "Grad" => grat(text, s, f, out),
            "Muse" => musse(text, s, f, out),
            "Regel" => riegel(text, s, f, out),
            "Wiese" => way(text, s, f, out),
            _ => {}
        }
    }
}

/// Vorfilter (ohne Wirkung auf die Befunde): der Satz enthält ein Auslösewort dieser Familie.
pub fn prefilter(text: &str, seg: &Segmentation, satz: &Sentence) -> bool {
    let Some(tokens) = seg
        .tokens
        .get(satz.tok_start as usize..satz.tok_end as usize)
    else {
        return false;
    };
    tokens.iter().any(|t| {
        t.kind == TokenKind::Word
            && text
                .get(t.start as usize..t.end as usize)
                .is_some_and(|w| AUSLOESER.contains(&w))
    })
}
