// W7-GrammatikEngine Paket 19 Teil B (Groß- und Kleinschreibung, Bindestrich, Zusammenschreibung), vorbehaltlich C0. Nachgebaut mit eigenen
// Regeln (G36). Alle Befunde Fehler mit Sicherheit „wahrscheinlich“ oder „sicher“; Duden-Varianten werden nie gemeldet.
// OG-DE-ORTHO-0056 (RW 2024 § 39): „derselbe“, „dieselbe“, „dasselbe“ (mit allen Formen) werden zusammengeschrieben („der selbe Mann“).
// OG-DE-GROSS-0003 (RW 2024 § 55, § 57): Wochentag + Tageszeit bilden ein Wort („Montag abend“, „Freitag Nachmittag“ → „Montagabend“).
// OG-DE-GROSS-0004 (RW 2024 § 61): Adjektive auf -er von Ortsnamen schreibt man groß („berliner Fernsehturm“); erkannt über die Lexikonform
//   der Großschreibung (Adjektivlesart) bei unbekannter Kleinschreibung, vor einem großgeschriebenen Nomen.
// OG-DE-ORTHO-0055 (RW 2024 § 40, § 44, § 45): Bindestrich bei Zusammensetzungen mit Mehrwortgliedern:
//   a) Bindestrichwort + Nomen („Au-pair Agentur“ → „Au-pair-Agentur“; Durchkoppelung), ohne Namen;
//   b) Abkürzung in Großbuchstaben, „Kfz“, „Lkw“, „Pkw“ oder Buchstabe + Ziffer + Nomen („IT Fachmann“, „B1 Zertifikat“);
//   c) mehrteiliger Personenname + Straßenwort nach Artikel („in der Albert Schweitzer Straße“, „in der Goethe Straße“).
// OG-DE-ORTHO-0057 (RW 2024 § 34, § 37): Partikel + Partizip II (weitere Partikeln als bei ORTHO-0049: „raus gegangen“) und
//   beim/zum/vom + Nomen + Infinitiv als Nominalisierung („beim Rad fahren“ → „beim Radfahren“), jeweils nur mit Lexikonbeleg der Zusammenschreibung.
// Komplexität je Satz: O(W) mit wenigen Lexikonaufrufen an Kandidatenstellen.
use super::{gross, Fund, Sicht};
use crate::contract::{EditSafety, Kind, Lexicon, Region, Replacement};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

const ID_0055: &str = "OG-DE-ORTHO-0055";
const ID_0056: &str = "OG-DE-ORTHO-0056";
const ID_0057: &str = "OG-DE-ORTHO-0057";
const ID_G0003: &str = "OG-DE-GROSS-0003";
const ID_G0004: &str = "OG-DE-GROSS-0004";

const KONF_SICHER: u16 = 900;
const KONF_WAHRSCHEINLICH: u16 = 850;
/// Confidence of a hint (below the threshold of a likely error).
const KONF_HINWEIS: u16 = 700;

fn found_match(
    id: &str,
    start: u32,
    end: u32,
    replacement: &[(&str, EditSafety)],
    konf: u16,
    evidence: Vec<(String, String)>,
) -> Option<Fund> {
    let regel = rule_index(id)?;
    let repl = replacement
        .iter()
        .map(|(v, s)| Replacement {
            value: (*v).to_string(),
            safety: *s,
        })
        .collect();
    Some((
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl,
            konfidenz: konf,
            evidence,
        },
        Kind::Error,
    ))
}

/// Zwischen den Wörtern steht genau ein Leerzeichen.
fn one_liner(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize) == Some(" ")
}

/// Schreibung vor 1996 im Text (verzögert und einmal je Satz bestimmt).
struct Old<'a> {
    text: &'a str,
    wert: Option<bool>,
}

impl Old<'_> {
    fn ja(&mut self) -> bool {
        let t = self.text;
        *self.wert.get_or_insert_with(|| alte_schreibung(t))
    }
}

fn alte_schreibung(text: &str) -> bool {
    crate::rules::document::old_spelling(text)
}

fn already_reported(out: &[Fund], start: u32, end: u32) -> bool {
    out.iter()
        .any(|(b, k)| b.start < end && start < b.end && *k == Kind::Error)
}

/// Eine vorhandene Hinweisbefundung derselben Spanne (z. B. ORTHO-0052 als Hinweis) wird durch den sicheren Befund ersetzt.
fn hint_remove(out: &mut Vec<Fund>, start: u32, end: u32) {
    out.retain(|(b, k)| !(*k == Kind::Hint && b.start == start && b.end == end));
}

pub fn check(text: &str, lex: &dyn Lexicon, region: Region, s: &Sicht, out: &mut Vec<Fund>) {
    // Texte in der Schreibung vor 1996 (daß, muß, Thür …) folgen anderen Regeln: dort bleiben die Schreibregeln dieses Moduls stumm.
    // Die Prüfung läuft erst an einem Kandidaten (Alt::ja), weil sie den ganzen Text liest.
    let mut old = Old { text, wert: None };
    derselbe(text, s, out, &mut old);
    wochentag_tageszeit(text, s, out, &mut old);
    ortsadjektiv(text, lex, region, s, out, &mut old);
    bindestrich(text, lex, region, s, out, &mut old);
    partikel_partizip(text, lex, region, s, out, &mut old);
    nomen_infinitiv(text, lex, region, s, out, &mut old);
    bindestrich_gross(text, lex, region, s, out, &mut old);
    zusammengezogen(text, lex, region, s, out, &mut old);
}

fn hat_eig(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("EIG"))
}

fn has_sub(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("SUB:"))
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-ORTHO-0056
const DERSELBE: &[(&str, &str, &str)] = &[
    ("der", "selbe", "derselbe"),
    ("die", "selbe", "dieselbe"),
    ("das", "selbe", "dasselbe"),
    ("den", "selben", "denselben"),
    ("dem", "selben", "demselben"),
    ("des", "selben", "desselben"),
    ("der", "selben", "derselben"),
    ("die", "selben", "dieselben"),
];

fn derselbe(text: &str, s: &Sicht, out: &mut Vec<Fund>, alt: &mut Old) {
    for i in 0..s.worte.len().saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        if a.declared || b.declared || a.number || b.number || !one_liner(text, a, b) {
            continue;
        }
        if b.first_upper() {
            continue;
        }
        let (al, bl) = (a.lower(), b.lower());
        let Some(&(_, _, target)) = DERSELBE
            .iter()
            .find(|(x, y, _)| *x == al.as_ref() && *y == bl.as_ref())
        else {
            continue;
        };
        if alt.ja() {
            return;
        }
        let ersatz = if a.first_upper() {
            gross(target)
        } else {
            target.to_string()
        };
        if let Some(f) = found_match(
            ID_0056,
            a.start,
            b.end,
            &[(&ersatz, EditSafety::MultiToken)],
            KONF_SICHER,
            vec![
                ev("anchor", &format!("{} {}", a.text, b.text)),
                ev("expected", &ersatz),
                ev("structure", "derselbe"),
            ],
        ) {
            out.push(f);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-GROSS-0003
const WOCHENTAGE: &[&str] = &[
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
    "sonnabend",
    "sonntag",
];
const TAGESZEITEN: &[&str] = &[
    "morgen",
    "vormittag",
    "mittag",
    "nachmittag",
    "abend",
    "nacht",
];

fn wochentag_tageszeit(text: &str, s: &Sicht, out: &mut Vec<Fund>, alt: &mut Old) {
    for i in 0..s.worte.len().saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        if a.declared || b.declared || a.number || b.number || !one_liner(text, a, b) {
            continue;
        }
        let (al, bl) = (a.lower(), b.lower());
        if !WOCHENTAGE.contains(&al.as_ref()) || !TAGESZEITEN.contains(&bl.as_ref()) {
            continue;
        }
        // „Montag Morgen“ am Satzanfang mit Folgewort im Nominativ (Titel, Datum) ist unsicher: nur wenn nicht der ganze Satz aus den beiden Wörtern besteht.
        if s.worte.len() == 2 {
            continue;
        }
        if alt.ja() {
            return;
        }
        let ersatz = format!("{}{}", gross(&al), bl);
        hint_remove(out, a.start, b.end);
        if already_reported(out, a.start, b.end) {
            continue;
        }
        if let Some(f) = found_match(
            ID_G0003,
            a.start,
            b.end,
            &[(&ersatz, EditSafety::MultiToken)],
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", &format!("{} {}", a.text, b.text)),
                ev("expected", &ersatz),
                ev("structure", "wochentag-tageszeit"),
            ],
        ) {
            out.push(f);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-GROSS-0004
fn ortsadjektiv(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
    alt: &mut Old,
) {
    for i in 1..s.worte.len().saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        let al = a.text;
        if a.declared
            || a.truncated
            || a.number
            || !a.an.is_empty()
            || a.first_upper()
            || b.declared
            || !b.first_upper()
            || !one_liner(text, a, b)
        {
            continue;
        }
        if al.chars().count() < 6
            || !al.ends_with("er")
            || !al.chars().all(|c| c.is_alphabetic())
            || !(has_sub(b) && !hat_eig(b) || b.text.contains('-'))
        {
            continue;
        }
        let kap = gross(al);
        let wa = lex.analyze(&kap, false, region);
        if wa.candidates.is_empty() || !wa.candidates.iter().all(|c| c.tag.starts_with("ADJ")) {
            continue;
        }
        if alt.ja() {
            return;
        }
        if already_reported(out, a.start, a.end) {
            continue;
        }
        if let Some(f) = found_match(
            ID_G0004,
            a.start,
            a.end,
            &[(&kap, EditSafety::SingleToken)],
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", al),
                ev("expected", &kap),
                ev("structure", "ortsadjektiv"),
            ],
        ) {
            out.push(f);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-ORTHO-0055
const KUERZEL_GEMISCHT: &[&str] = &["Kfz", "Lkw", "Pkw"];
const STRASSENWORT: &[&str] = &[
    "Straße", "Strasse", "Allee", "Platz", "Gasse", "Damm", "Ring", "Ufer",
];
/// Grundwörter von Namen für Einrichtungen und Auszeichnungen („Karl-May-Verlag“): nur mit mindestens zwei Namen davor.
const INSTITUTIONSWORT: &[&str] = &[
    "Verlag",
    "Preis",
    "Stiftung",
    "Institut",
    "Museum",
    "Schule",
    "Gymnasium",
    "Universität",
    "Halle",
    "Theater",
    "Park",
    "Brücke",
    "Gesellschaft",
    "Medaille",
    "Orden",
    "Saal",
    "Haus",
    "Klinik",
    "Krankenhaus",
    "Bibliothek",
    "Stadion",
    "Denkmal",
    "Brunnen",
    "Siedlung",
];
const ARTIKEL_FORM: &[&str] = &[
    "der", "die", "dem", "den", "am", "im", "zum", "zur", "vom", "beim", "ins", "ans",
];

fn nur_grossbuchstaben(w: &str) -> bool {
    let n = w.chars().count();
    (2..=5).contains(&n) && w.chars().all(|c| c.is_alphabetic() && c.is_uppercase())
}

fn buchstabe_ziffer(w: &str) -> bool {
    let mut c = w.chars();
    matches!((c.next(), c.next(), c.next()), (Some(a), Some(b), None) if a.is_ascii_uppercase() && b.is_ascii_digit())
}

fn bindestrich(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
    alt: &mut Old,
) {
    let n = s.worte.len();
    for i in 0..n.saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        if a.declared
            || a.truncated
            || a.number
            || b.declared
            || b.number
            || !one_liner(text, a, b)
            || !b.first_upper()
        {
            continue;
        }
        // QG4 P7: a hyphen between a capitalised noun and an inflected adjective is wrong at the adjective itself; the report stays at the adjective
        // and never reaches the noun after it (nouns of three letters count: "Tür").
        if a.text.contains('-')
            && has_sub(b)
            && !hat_eig(b)
            && b.text.chars().count() >= 3
            && b.text.chars().any(|c| c.is_lowercase())
        {
            if let Some((fix, struktur, safety)) = hyphenated_adjective_fix(text, lex, region, s, i)
            {
                if !already_reported(out, a.start, a.end) && !alt.ja() {
                    // R1-4: a hyphen between a noun and an inflected adjective can emphasise a component (RW 2024 § 45 (1)), so it is a hint with
                    // the one-word spelling as an offer; the numeral + unit case (§ 36 E4) stays an error.
                    let hint = struktur == "bindestrich-adjektiv-zusammen";
                    let (konf, safety) = if hint {
                        (KONF_HINWEIS, EditSafety::SuggestOnly)
                    } else {
                        (KONF_WAHRSCHEINLICH, safety)
                    };
                    if let Some(mut f) = found_match(
                        ID_0055,
                        a.start,
                        a.end,
                        &[(&fix, safety)],
                        konf,
                        vec![
                            ev("anchor", a.text),
                            ev("expected", &fix),
                            ev("structure", struktur),
                        ],
                    ) {
                        if hint {
                            f.1 = Kind::Hint;
                        }
                        out.push(f);
                    }
                }
                continue;
            }
        }
        let gemischt = KUERZEL_GEMISCHT.contains(&a.text);
        let nomen_b = has_sub(b)
            && (!hat_eig(b) || gemischt)
            && b.text.chars().count() >= 4
            && b.text.chars().any(|c| c.is_lowercase());
        if !nomen_b {
            continue;
        }
        let replacement_form;
        let struktur;
        if a.text.contains('-')
            && !a.text.starts_with('-')
            && !a.text.ends_with('-')
            && a.first_upper()
            && !a.text.contains(['\'', '’'])
        {
            // a) Bindestrichwort + Nomen: kein Name im ersten Glied.
            if !bindestrichwort_nomen(lex, region, a.text) {
                continue;
            }
            // QG3: Ein kleingeschriebenes letztes Glied mit Adjektiv- oder Partizipienlesart („Hand-gemachte“, „Meter-hohe“) ist ein
            // gebeugtes Adjektiv, kein Nomen: der Bindestrich wird nie über die Grenze zwischen Adjektiv und folgendem Nomen gezogen
            // („Au-pair Agentur“ bleibt: „pair“ hat keine Adjektivlesart).
            if a.text
                .rsplit('-')
                .next()
                .filter(|last| last.chars().next().is_some_and(char::is_lowercase))
                .is_some_and(|last| {
                    lex.analyze(last, false, region).candidates.iter().any(|c| {
                        c.tag.starts_with("ADJ")
                            || c.tag.starts_with("PA1")
                            || c.tag.starts_with("PA2")
                    })
                })
            {
                continue;
            }
            replacement_form = format!("{}-{}", a.text, b.text);
            struktur = "bindestrich-nomen";
        } else if nur_grossbuchstaben(a.text)
            || KUERZEL_GEMISCHT.contains(&a.text)
            || buchstabe_ziffer(a.text)
        {
            // b) Abkürzung + Nomen. Großschreibsatz (Überschrift) und gewöhnliche Wörter in Großbuchstaben bleiben außen vor.
            if nur_grossbuchstaben(a.text) {
                let kl = a.text.to_lowercase();
                if !lex.analyze(&kl, false, region).candidates.is_empty() {
                    continue;
                }
            }
            if i > 0
                && s.worte[i - 1].wd.text.chars().count() > 1
                && nur_grossbuchstaben(s.worte[i - 1].wd.text)
            {
                continue;
            }
            replacement_form = format!("{}-{}", a.text, b.text);
            struktur = "abkuerzung-nomen";
        } else {
            continue;
        }
        if already_reported(out, a.start, b.end) {
            continue;
        }
        if alt.ja() {
            return;
        }
        if let Some(f) = found_match(
            ID_0055,
            a.start,
            b.end,
            &[(&replacement_form, EditSafety::MultiToken)],
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", &format!("{} {}", a.text, b.text)),
                ev("expected", &replacement_form),
                ev("structure", struktur),
            ],
        ) {
            out.push(f);
        }
    }
    strassenname(text, s, out, alt);
}

/// Units of measure that stand between a numeral and an adjective of extent ("zwei Meter breite Tür", "drei Jahre alte Kinder"). Closed class.
const MASSEINHEIT: &[&str] = &[
    "Millimeter",
    "Zentimeter",
    "Dezimeter",
    "Meter",
    "Kilometer",
    "Meile",
    "Meilen",
    "Zoll",
    "Fuß",
    "Gramm",
    "Kilogramm",
    "Kilo",
    "Pfund",
    "Tonne",
    "Tonnen",
    "Liter",
    "Jahr",
    "Jahre",
    "Monat",
    "Monate",
    "Woche",
    "Wochen",
    "Tag",
    "Tage",
    "Stunde",
    "Stunden",
    "Minute",
    "Minuten",
    "Sekunde",
    "Sekunden",
];

/// QG4 P7: a hyphenated word "Front-adjective" (capitalised noun, hyphen, inflected lower-case adjective) in front of a noun.
/// (a) numeral before a unit of measure ("zwei Meter-breite Tür"): the hyphen is wrong, written apart: "zwei Meter breite Tür".
/// (b) otherwise only with lexicon evidence: the lower-case joined word is a known adjective ("Himmel-schreiende Lüge" -> "himmelschreiende").
/// Without that evidence the word stays silent ("Hand-gemachte", "Meter-hohe": the joined form is not a dictionary word).
fn hyphenated_adjective_fix(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    i: usize,
) -> Option<(String, &'static str, EditSafety)> {
    let a = s.worte[i].wd;
    let (front, last) = a.text.split_once('-')?;
    if last.contains('-')
        || front.chars().count() < 2
        || !front.chars().next().is_some_and(char::is_uppercase)
        || !last.chars().next().is_some_and(char::is_lowercase)
    {
        return None;
    }
    let last_is_adjective =
        lex.analyze(last, false, region).candidates.iter().any(|c| {
            c.tag.starts_with("ADJ") || c.tag.starts_with("PA1") || c.tag.starts_with("PA2")
        });
    if !last_is_adjective {
        return None;
    }
    let front_analysis = lex.analyze(front, false, region).candidates;
    if !front_analysis.iter().any(|c| c.tag.starts_with("SUB:"))
        || front_analysis.iter().any(|c| c.tag.starts_with("EIG"))
    {
        return None;
    }
    // A capitalised colour or adjective ("Schwarz-weiße Katzen" at the sentence start) is correctly hyphenated in lower case.
    if lex
        .analyze(&front.to_lowercase(), false, region)
        .candidates
        .iter()
        .any(|c| c.tag.starts_with("ADJ") || c.tag.starts_with("ADV") || c.tag.starts_with("ZAL"))
    {
        return None;
    }
    if MASSEINHEIT.contains(&front) {
        let numeral = i
            .checked_sub(1)
            .map(|p| s.worte[p].wd)
            .filter(|p| one_liner(text, p, a))
            .is_some_and(|p| p.number || p.has_tag(|t| t.starts_with("ZAL")));
        return numeral.then(|| {
            (
                format!("{front} {last}"),
                "bindestrich-masz-getrennt",
                EditSafety::MultiToken,
            )
        });
    }
    let joined = format!("{}{}", front.to_lowercase(), last);
    lex.analyze(&joined, false, region)
        .candidates
        .iter()
        .any(|c| c.tag.starts_with("ADJ"))
        .then_some((
            joined,
            "bindestrich-adjektiv-zusammen",
            EditSafety::SingleToken,
        ))
}

fn strassenname(text: &str, s: &Sicht, out: &mut Vec<Fund>, alt: &mut Old) {
    let n = s.worte.len();
    for g in 1..n {
        let w = s.worte[g].wd;
        if w.declared || !(STRASSENWORT.contains(&w.text) || INSTITUTIONSWORT.contains(&w.text)) {
            continue;
        }
        let institution = INSTITUTIONSWORT.contains(&w.text);
        // Namen vor dem Grundwort: großgeschrieben, Namenslesart, durch einzelne Leerzeichen getrennt.
        let mut j = g;
        while j > 0 {
            let (v, nx) = (s.worte[j - 1].wd, s.worte[j].wd);
            if v.declared
                || v.number
                || !v.first_upper()
                || !(hat_eig(v) || v.an.is_empty())
                || !one_liner(text, v, nx)
            {
                break;
            }
            j -= 1;
        }
        let names = g - j;
        // Mindestens ein Name der Kette ist als Name bekannt (unbekannte großgeschriebene Wörter allein bilden keinen Straßennamen: „Schreibsessel Platz“).
        if !(j..g).any(|k| hat_eig(s.worte[k].wd)) {
            continue;
        }
        if names == 0 || names > 3 || j == 0 || (institution && names < 2) {
            continue;
        }
        let before = s.worte[j - 1].wd;
        if !ARTIKEL_FORM.contains(&before.lower().as_ref())
            || !one_liner(text, before, s.worte[j].wd)
        {
            continue;
        }
        let start = s.worte[j].wd.start;
        let parts: Vec<&str> = (j..g).map(|k| s.worte[k].wd.text).collect();
        let klein_reason = w.text.to_lowercase();
        let ersatz = if names >= 2 {
            format!("{}-{}", parts.join("-"), w.text)
        } else {
            format!("{}{}", parts[0], klein_reason)
        };
        if already_reported(out, start, w.end) {
            continue;
        }
        if alt.ja() {
            return;
        }
        if let Some(f) = found_match(
            ID_0055,
            start,
            w.end,
            &[(&ersatz, EditSafety::MultiToken)],
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", &format!("{} {}", parts.join(" "), w.text)),
                ev("expected", &ersatz),
                ev("structure", "strassenname"),
            ],
        ) {
            out.push(f);
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-ORTHO-0057
/// Weitere Verbpartikeln (nicht in ORTHO-0049): umgangssprachliche und richtungsangebende Partikeln.
const PARTIKEL_57: &[&str] = &[
    "raus",
    "rauf",
    "runter",
    "rüber",
    "ran",
    "hinein",
    "hinaus",
    "hinüber",
    "herum",
    "herüber",
    "herunter",
    "hervor",
    "hinzu",
    "heran",
    "herbei",
    "umher",
    "voran",
    "voraus",
    "zurecht",
    "entgegen",
    "auseinander",
    "durcheinander",
];

fn partikel_partizip(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
    alt: &mut Old,
) {
    for i in 0..s.worte.len().saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        if a.declared
            || b.declared
            || a.number
            || b.number
            || a.first_upper()
            || !PARTIKEL_57.contains(&a.text)
            || !one_liner(text, a, b)
        {
            continue;
        }
        if i > 0
            && matches!(
                s.worte[i - 1].wd.lower().as_ref(),
                "und"
                    | "oder"
                    | "bis"
                    | "von"
                    | "vom"
                    | "seit"
                    | "dort"
                    | "hier"
                    | "da"
                    | "wo"
                    | "irgendwo"
                    | "überall"
                    | "nirgends"
                    | "nirgendwo"
            )
        {
            continue;
        }
        if !b.an.iter().any(|x| x.tag.starts_with("VER:PA2")) {
            continue;
        }
        let form = format!("{}{}", a.text, b.text);
        let wa = lex.analyze(&form, false, region);
        let attested = b.an.iter().any(|v| {
            let gesucht = format!("{}{}", a.text, v.lemma);
            wa.candidates
                .iter()
                .any(|c| c.tag.starts_with("VER:PA2") && *c.lemma == *gesucht)
        });
        if !attested || already_reported(out, a.start, b.end) || alt.ja() {
            continue;
        }
        if let Some(f) = found_match(
            ID_0057,
            a.start,
            b.end,
            &[(&form, EditSafety::MultiToken)],
            KONF_SICHER,
            vec![
                ev("anchor", &format!("{} {}", a.text, b.text)),
                ev("verb", b.text),
                ev("expected", &form),
                ev("structure", "partikel-partizip"),
            ],
        ) {
            out.push(f);
        }
    }
}

/// Endungen, an denen ein Bindestrichwort als Adjektiv („Arthas-artige“, „Welt-bekannte“) und nicht als Nomen erkannt wird.
const ADJEKTIV_ENDUNG: &[&str] = &[
    "artig", "ähnlich", "mäßig", "förmig", "haft", "bezogen", "frei", "los", "voll", "reich",
    "arm", "fähig", "bar", "lich", "isch", "ig",
];

/// Das Bindestrichwort ist ein Nomen aus bekannten Gliedern, kein Name und kein Adjektiv: das erste Glied (mindestens zwei Buchstaben) ist im Lexikon
/// bekannt und kein Name, großgeschriebene weitere Glieder sind bekannte Nomen, das letzte Glied hat keine Adjektivendung.
fn bindestrichwort_nomen(lex: &dyn Lexicon, region: Region, word: &str) -> bool {
    let teile: Vec<&str> = word.split('-').collect();
    if teile.len() < 2 || teile.iter().any(|t| t.is_empty()) {
        return false;
    }
    let known_no_name = |t: &str| {
        let wa = lex.analyze(t, false, region);
        !wa.candidates.is_empty() && !wa.candidates.iter().any(|c| c.tag.starts_with("EIG"))
    };
    if teile[0].chars().count() < 2 || !known_no_name(teile[0]) {
        return false;
    }
    for t in &teile[1..] {
        if t.chars().next().is_some_and(|c| c.is_uppercase()) && !known_no_name(t) {
            return false;
        }
    }
    // Durchkoppelung nötig: das Bindestrichwort endet auf ein kleingeschriebenes Glied („Au-pair“, „Know-how“); ein vollständiges Nomen wie „Computer-Spezialist“ bildet mit einem Nomen keine Zusammensetzung.
    if !teile[teile.len() - 1]
        .chars()
        .next()
        .is_some_and(|c| c.is_lowercase())
    {
        return false;
    }
    let last = teile[teile.len() - 1].to_lowercase();
    if ADJEKTIV_ENDUNG.iter().any(|e| last.ends_with(e)) && last.chars().count() > 5 {
        return false;
    }
    // Endet das letzte Glied auf -s oder -sche/-schen (Genitiv oder Ableitung von Namen), ist es kein Nomen-Bindestrichwort.
    !(last.ends_with("sche")
        || last.ends_with("schen")
        || last.ends_with("scher")
        || last.ends_with("sches"))
}

const ID_0058: &str = "OG-DE-ORTHO-0058";

/// Nomen + Infinitiv nach „beim“ oder nach Präposition + „dem“/„das“: Nominalisierung („beim Rad fahren“, „nach dem Eis essen gehen“ → „Radfahren“,
/// „Eisessen“), nur wenn das Lexikon die Zusammensetzung als Nomen kennt. Der Infinitiv ist am Satzende oder vor Satzzeichen oder einem finiten Verb.
fn nomen_infinitiv(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
    alt: &mut Old,
) {
    const PRAEP_ARTIKEL: &[&str] = &["nach", "mit", "bei", "von", "für", "über", "ohne", "zu"];
    let n = s.worte.len();
    for i in 0..n.saturating_sub(2) {
        // Form 1: beim + Nomen + Infinitiv; Form 2: Präposition + dem/das + Nomen + Infinitiv.
        let (ia, ib, lookahead) = if matches!(s.worte[i].wd.lower().as_ref(), "beim") {
            (i + 1, i + 2, 1usize)
        } else if i + 3 < n
            && PRAEP_ARTIKEL.contains(&s.worte[i].wd.lower().as_ref())
            && matches!(s.worte[i + 1].wd.lower().as_ref(), "dem" | "das")
        {
            (i + 2, i + 3, 2usize)
        } else {
            continue;
        };
        if ib >= n {
            continue;
        }
        let (p, a, b) = (s.worte[i].wd, s.worte[ia].wd, s.worte[ib].wd);
        if p.declared || a.declared || b.declared || a.number || b.number {
            continue;
        }
        if !a.first_upper()
            || b.first_upper()
            || !has_sub(a)
            || hat_eig(a)
            || !b.an.iter().any(|x| tags::ver_inf(&x.tag))
            || !one_liner(text, s.worte[ia - 1].wd, a)
            || !one_liner(text, a, b)
        {
            continue;
        }
        let _ = lookahead;
        // Mit finiter Plural-Lesart („Zum Auto fahren viele“) nur, wenn danach Satzzeichen, das Satzende oder ein finites Verb folgt.
        if b.any_finite() || lookahead == 2 {
            let further = match s.worte.get(ib + 1).map(|x| x.wd) {
                None => true,
                Some(nx) => {
                    text.get(b.end as usize..nx.start as usize)
                        .is_some_and(|z| z.chars().any(|c| !c.is_whitespace()))
                        || nx.any_finite()
                }
            };
            if !further {
                continue;
            }
        }
        let form = format!("{}{}", a.text, b.text);
        let wa = lex.analyze(&form, false, region);
        let belegt = wa.candidates.iter().any(|c| c.tag.starts_with("SUB:"));
        if !belegt || already_reported(out, a.start, b.end) || alt.ja() {
            continue;
        }
        if let Some(f) = found_match(
            ID_0057,
            a.start,
            b.end,
            &[(&form, EditSafety::MultiToken)],
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", &format!("{} {}", a.text, b.text)),
                ev("expected", &form),
                ev("structure", "nomen-infinitiv"),
            ],
        ) {
            out.push(f);
        }
    }
}

/// Bindestrichwort mit kleingeschriebenem Nomen als letztem Glied („Pkw-versicherung“ → „Pkw-Versicherung“, „Auto-radio“ → „Auto-Radio“ oder „Autoradio“):
/// Nach dem Bindestrich schreibt man ein Nomen groß. Erkannt, wenn das kleingeschriebene Glied im Lexikon unbekannt, die Großschreibung aber ein Nomen ist
/// und das erste Glied ein bekanntes Wort, eine Abkürzung oder eine Ziffer.
fn bindestrich_gross(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
    alt: &mut Old,
) {
    let _ = text;
    for i in 0..s.worte.len() {
        let w = s.worte[i].wd;
        if w.declared
            || w.truncated
            || w.number
            || !w.first_upper()
            || w.text.matches('-').count() != 1
            || w.text.contains(['\'', '’'])
        {
            continue;
        }
        let Some((first, second)) = w.text.split_once('-') else {
            continue;
        };
        if first.is_empty()
            || second.chars().count() < 4
            || !second.chars().next().is_some_and(|c| c.is_lowercase())
            || !second.chars().all(|c| c.is_alphabetic())
        {
            continue;
        }
        let abk = nur_grossbuchstaben(first)
            || KUERZEL_GEMISCHT.contains(&first)
            || buchstabe_ziffer(first);
        if !abk {
            let we = lex.analyze(first, false, region);
            if we.candidates.is_empty()
                || we.candidates.iter().any(|c| c.tag.starts_with("EIG"))
                || !we.candidates.iter().any(|c| c.tag.starts_with("SUB:"))
            {
                continue;
            }
        }
        // Das kleingeschriebene Glied ist kein Wort, die Großschreibung aber ein Nomen (kein Name).
        if !lex.analyze(second, false, region).candidates.is_empty() {
            continue;
        }
        let gross_z = gross(second);
        let wz = lex.analyze(&gross_z, false, region);
        if wz.candidates.is_empty()
            || !wz.candidates.iter().any(|c| c.tag.starts_with("SUB:"))
            || wz.candidates.iter().any(|c| c.tag.starts_with("EIG"))
        {
            continue;
        }
        if already_reported(out, w.start, w.end) || alt.ja() {
            continue;
        }
        let with_bindestrich = format!("{}-{}", first, gross_z);
        let together = format!("{}{}", first, second);
        let ev_ = vec![
            ev("anchor", w.text),
            ev("expected", &with_bindestrich),
            ev("structure", "bindestrich-gross"),
        ];
        let f = if abk {
            found_match(
                ID_0055,
                w.start,
                w.end,
                &[(&with_bindestrich, EditSafety::MultiToken)],
                KONF_WAHRSCHEINLICH,
                ev_,
            )
        } else {
            found_match(
                ID_0055,
                w.start,
                w.end,
                &[
                    (&with_bindestrich, EditSafety::SuggestOnly),
                    (&together, EditSafety::SuggestOnly),
                ],
                KONF_WAHRSCHEINLICH,
                ev_,
            )
        };
        if let Some(f) = f {
            out.push(f);
        }
    }
}

/// Funktionswörter, die in zusammengezogener Schreibung („dasist“, „undich“) erkannt werden.
const ZUSAMMEN_LINKS: &[&str] = &[
    "das", "es", "ich", "du", "er", "sie", "wir", "ihr", "man", "und", "wenn", "weil", "dass",
    "wie", "was", "wo", "so", "da", "nur", "auch",
];
const ZUSAMMEN_RECHTS: &[&str] = &[
    "ist", "sind", "war", "waren", "hat", "habe", "bin", "wird", "kann", "muss", "soll", "will",
];

/// OG-DE-ORTHO-0058 (RW 2024 § 1, Wortgrenze): zwei Funktionswörter ohne Leerzeichen („dasist“ → „das ist“). Das Ganze ist im Lexikon unbekannt,
/// beide Teile gehören zu geschlossenen Wortklassen (Artikel, Pronomen, Hilfsverb, Präposition, Konjunktion, Partikel).
fn zusammengezogen(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
    alt: &mut Old,
) {
    let _ = text;
    for i in 0..s.worte.len() {
        let w = s.worte[i].wd;
        if w.declared || w.truncated || w.number || w.first_upper() || !w.an.is_empty() {
            continue;
        }
        let n = w.text.chars().count();
        if !(4..=12).contains(&n) || !w.text.chars().all(|c| c.is_lowercase()) {
            continue;
        }
        let mut hit: Vec<(&str, &str)> = Vec::new();
        for (bi, _) in w.text.char_indices().skip(2) {
            let (l, r) = w.text.split_at(bi);
            if r.chars().count() >= 2 && ZUSAMMEN_LINKS.contains(&l) && ZUSAMMEN_RECHTS.contains(&r)
            {
                hit.push((l, r));
            }
        }
        let [(l, r)] = hit.as_slice() else {
            continue;
        };
        if !lex.analyze(w.text, false, region).candidates.is_empty()
            || already_reported(out, w.start, w.end)
            || alt.ja()
        {
            continue;
        }
        let ersatz = format!("{l} {r}");
        if let Some(f) = found_match(
            ID_0058,
            w.start,
            w.end,
            &[(&ersatz, EditSafety::MultiToken)],
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", w.text),
                ev("expected", &ersatz),
                ev("structure", "zusammengezogen"),
            ],
        ) {
            out.push(f);
        }
    }
}
