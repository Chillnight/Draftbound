// W7-GrammatikEngine P12 WORTBILDUNG (RK24-P7-P12-LEITFADEN, Abschnitt P12), vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36).
// Familie ORTHO-KONTEXT. Konstrukte statt Sätze: Befunde nur bei eindeutiger Form (Ziffer, Einzelbuchstabe, Schreibung im Satz)
// oder bei einer geschlossenen Liste der Norm. Eigennamen werden nur als Wortfolge vor einem Straßen- oder Institutionsnomen erkannt.
//   OG-DE-ORTHO-0080 (sicher): Ziffer direkt vor „mal“ ohne Bindestrich („5mal“ wird „5-mal“; RW2024 § 40(3)).
//   OG-DE-ORTHO-0081 (sicher): Einzelbuchstabe, ein Leerzeichen, großgeschriebenes Substantiv („E Mail“ wird „E-Mail“; RW2024 § 40(1)).
//   OG-DE-ORTHO-0082 (wahrscheinlich): zwei oder mehr Eigennamenwörter vor einem Straßen- oder Institutionsnomen, ohne Bindestrich
//        („Willy Brandt Platz“ wird „Willy-Brandt-Platz“; RW2024 § 50).
//   OG-DE-ORTHO-0083 (wahrscheinlich): Durchkopplung „Nomen Präposition gleiches Nomen Nomen“ nach Determinierer oder „als“
//        („die Mund zu Mund Beatmung“ wird „Mund-zu-Mund-Beatmung“; RW2024 § 44(1)).
//   OG-DE-ORTHO-0084 (sicher): feste Adverbien und Pronominaladverbien getrennt geschrieben („des wegen“ wird „deswegen“,
//        „dar auf achten“ wird „darauf achten“). Das Pronominaladverb nur, wenn danach ein Verb oder das Satzende folgt.
//   OG-DE-ORTHO-0085 (sicher): Verbindungen nach RW2024 § 34(3) im Infinitiv getrennt („statt finden“ wird „stattfinden“).
//        Geschlossene Liste der Norm; Verbzweit (Erstglied am Satzende) bleibt still.
use super::{eine_lesart, gross, Fund, Sicht};
use crate::contract::{token_flags, EditSafety, Kind, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

const R0080: &str = "OG-DE-ORTHO-0080";
const R0081: &str = "OG-DE-ORTHO-0081";
const R0082: &str = "OG-DE-ORTHO-0082";
const R0083: &str = "OG-DE-ORTHO-0083";
const R0084: &str = "OG-DE-ORTHO-0084";
const R0085: &str = "OG-DE-ORTHO-0085";

const KONF_SICHER: u16 = 900;
const KONF_WAHRSCHEINLICH: u16 = 850;

/// Wortarten, die ein Eigenname oder ein Einzelbuchstabe nicht haben darf (nur Lesarten dieser Klassen zählen als Funktionswort).
const FUNKTION: &[&str] = &["ART", "PRP", "KON", "PRO", "NEG", "INJ"];

/// Straßen- und Institutionsnomen, die ein mehrteiliges Eigennamen-Erstglied abschließen (geschlossene Liste).
const STRASSEN_NOMEN: &[&str] = &[
    "Straße",
    "Strasse",
    "Platz",
    "Ring",
    "Allee",
    "Ufer",
    "Gasse",
    "Weg",
    "Damm",
    "Brücke",
    "Gymnasium",
    "Schule",
    "Park",
];

/// Determinierer und „als“ vor einer Durchkopplung (attributive Stellung).
const DET_DURCHKOPPLUNG: &[&str] = &[
    "der", "die", "das", "dem", "den", "des", "ein", "eine", "einem", "einen", "einer", "eines",
    "als",
];
/// Präpositionen in Durchkopplungen mit wiederholtem Nomen („Mund zu Mund“, „Kopf an Kopf“, „Wort für Wort“).
const PRAEP_DURCHKOPPLUNG: &[&str] = &[
    "zu", "an", "für", "auf", "in", "um", "gegen", "nach", "vor", "über",
];

/// Feste Adverbien aus zwei getrennten Wörtern (RW2024 Wörterverzeichnis): erstes Wort, zweites Wort (klein), Schreibung.
const FEST_GETRENNT: &[(&str, &str, &str)] = &[
    ("des", "wegen", "deswegen"),
    ("zu", "mindest", "zumindest"),
    ("bei", "zeiten", "beizeiten"),
    ("in", "soweit", "insoweit"),
];
/// Pronominaladverb-Anfänge (da, dar, hier, wo) und Präpositionen, die damit zu einem Wort werden (darauf, hiermit, wozu).
const PRONOMINAL_ANFANG: &[&str] = &["dar", "hier", "da", "wo"];
const PRONOMINAL_PRAEP: &[&str] = &[
    "auf", "an", "in", "mit", "zu", "bei", "für", "von", "über", "unter", "nach", "vor", "aus",
    "durch", "um", "gegen", "hinter", "neben", "zwischen",
];

/// Verbpaare nach RW2024 § 34(3): Erstglied und Infinitiv werden im Infinitiv zusammengeschrieben (geschlossene Liste der Norm).
/// „teil haben“ und „teil nehmen“ fehlen: der Verbzusatz „teil“ ist in ORTHO-0054 (Paket 18 Teil B) bereits erfasst; eine zweite Regel
/// an derselben Stelle würde die Zuordnung der Befunde verdrängen.
const VERBPAAR_34_3: &[(&str, &str)] = &[
    ("eis", "laufen"),
    ("kopf", "stehen"),
    ("leid", "tun"),
    ("not", "tun"),
    ("stand", "halten"),
    ("statt", "finden"),
    ("statt", "geben"),
    ("statt", "haben"),
];

/// Baut einen Befund dieser Familie mit der angegebenen Konfidenz (Befundart Fehler).
fn found_match(
    id: &str,
    start: u32,
    end: u32,
    replacement: &str,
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
            value: replacement.to_string(),
            safety,
        }],
        konfidenz: konf,
        evidence,
    };
    Some((b, Kind::Error))
}

/// Funktionswort: alle Lesarten gehören zu einer Funktionsklasse (ohne Lesart: kein Funktionswort).
fn function(w: &Wd) -> bool {
    !w.an.is_empty()
        && w.an
            .iter()
            .all(|a| FUNKTION.iter().any(|p| a.tag.starts_with(p)))
}

/// Genau ein Leerzeichen zwischen zwei aufeinanderfolgenden Wörtern.
fn verbunden(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize) == Some(" ")
}

/// Substantiv mit Großschreibung (mitten im Satz).
fn nomen_gross(w: &Wd) -> bool {
    w.first_upper() && eine_lesart(w, |t| t.starts_with("SUB"))
}

/// Regel 0080: Ziffer direkt vor „mal“ („5mal“ wird „5-mal“). Auch in der Rede: die Schreibung ist dort dieselbe.
fn mal_nach_ziffer(s: &Sicht, out: &mut Vec<Fund>) {
    for pair in s.worte.windows(2) {
        let (a, b) = (&pair[0], &pair[1]);
        if !a.wd.number || a.wd.text.is_empty() || !a.wd.text.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if b.wd.number || b.wd.declared || b.wd.start != a.wd.end || b.wd.text != "mal" {
            continue;
        }
        let ersatz = format!("{}-mal", a.wd.text);
        out.extend(found_match(
            R0080,
            a.wd.start,
            b.wd.end,
            &ersatz,
            EditSafety::SingleToken,
            KONF_SICHER,
            vec![
                ev("anchor", a.wd.text),
                ev("expected", &ersatz),
                ev("structure", "ziffer-mal"),
            ],
        ));
    }
}

/// Regel 0081: großgeschriebener Einzelbuchstabe, ein Leerzeichen, Substantiv („E Mail“ wird „E-Mail“).
fn einzelbuchstabe_nomen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    for paar in s.worte.windows(2) {
        let (a, b) = (&paar[0], &paar[1]);
        if a.wd.declared || b.wd.declared || a.wd.number || b.wd.number {
            continue;
        }
        let buchstabe = a.wd.text;
        if buchstabe.chars().count() != 1
            || !buchstabe.chars().all(|c| c.is_ascii_uppercase())
            || function(a.wd)
        {
            continue;
        }
        // RK24-REST: „O Gott“, „O Mutter“ ist der Ausruf O, kein Einzelbuchstabe einer Zusammensetzung; „E Kerl“ in der Rede ist Mundart (ein).
        if buchstabe == "O" || a.flags & token_flags::IN_SPEECH != 0 {
            continue;
        }
        if !verbunden(text, a.wd, b.wd) {
            continue;
        }
        // QG3: Steht ein Apostroph direkt vor dem Buchstaben („’N Hund“, „‘N Kerl“), ist er ein verkürzter Artikel, kein Einzelbuchstabe
        // einer Zusammensetzung.
        if text
            .get(..a.wd.start as usize)
            .and_then(|davor| davor.chars().next_back())
            .is_some_and(|c| {
                matches!(
                    c,
                    '\u{2019}' | '\u{2018}' | '\'' | '\u{201A}' | '\u{B4}' | '`'
                )
            })
        {
            continue;
        }
        let nomen = b.wd.text;
        let gross_word = b.wd.first_upper()
            && nomen.chars().count() >= 3
            && nomen.chars().skip(1).all(|c| c.is_lowercase());
        if !gross_word || !eine_lesart(b.wd, |t| t.starts_with("SUB")) {
            continue;
        }
        let ersatz = format!("{}-{}", buchstabe, nomen);
        out.extend(found_match(
            R0081,
            a.wd.start,
            b.wd.end,
            &ersatz,
            EditSafety::MultiToken,
            KONF_SICHER,
            vec![
                ev("anchor", buchstabe),
                ev("verb", nomen),
                ev("expected", &ersatz),
                ev("structure", "einzelbuchstabe"),
            ],
        ));
    }
}

/// Eigennamenwort: großgeschrieben, mindestens zwei Buchstaben, kein Funktionswort.
fn eigenname_word(w: &Wd) -> bool {
    !w.number
        && w.text.chars().count() >= 2
        && w.first_upper()
        && w.text.chars().all(|c| c.is_alphabetic())
        && !function(w)
}

/// Regel 0082: zwei oder mehr Eigennamenwörter, durch Leerzeichen verbunden, vor einem Straßen- oder Institutionsnomen.
fn eigenname_erstglied(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    let mut i = 0;
    while i < n {
        if !eigenname_word(s.worte[i].wd) {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        while j < n
            && eigenname_word(s.worte[j].wd)
            && verbunden(text, s.worte[j - 1].wd, s.worte[j].wd)
        {
            j += 1;
        }
        let head = s.worte[j - 1].wd;
        if j - i >= 3 && STRASSEN_NOMEN.contains(&head.text) {
            let parts: Vec<&str> = s.worte[i..j].iter().map(|w| w.wd.text).collect();
            let ersatz = parts.join("-");
            out.extend(found_match(
                R0082,
                s.worte[i].wd.start,
                head.end,
                &ersatz,
                EditSafety::MultiToken,
                KONF_WAHRSCHEINLICH,
                vec![
                    ev("anchor", parts[0]),
                    ev("expected", &ersatz),
                    ev("structure", "eigenname-erstglied"),
                ],
            ));
        }
        i = j;
    }
}

/// Regel 0083: „der Mund zu Mund Beatmung“: Determinierer, Nomen, Präposition, gleiches Nomen, Grundwort.
fn durchkopplung(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    if n < 5 {
        return;
    }
    for i in 0..=n - 5 {
        let w = &s.worte[i..i + 5];
        if w.iter().any(|x| x.flags & token_flags::IN_SPEECH != 0) {
            continue;
        }
        let det = w[0].wd.lower().into_owned();
        if !DET_DURCHKOPPLUNG.contains(&det.as_str()) {
            continue;
        }
        if !w.windows(2).all(|p| verbunden(text, p[0].wd, p[1].wd)) {
            continue;
        }
        let praep = w[2].wd.lower().into_owned();
        if !PRAEP_DURCHKOPPLUNG.contains(&praep.as_str()) || w[2].wd.text != praep {
            continue;
        }
        if !nomen_gross(w[1].wd) || !nomen_gross(w[3].wd) || !nomen_gross(w[4].wd) {
            continue;
        }
        if w[1].wd.lower() != w[3].wd.lower() || w[4].wd.text.chars().count() < 3 {
            continue;
        }
        let ersatz = format!(
            "{}-{}-{}-{}",
            w[1].wd.text, w[2].wd.text, w[3].wd.text, w[4].wd.text
        );
        out.extend(found_match(
            R0083,
            w[1].wd.start,
            w[4].wd.end,
            &ersatz,
            EditSafety::MultiToken,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", w[1].wd.text),
                ev("expected", &ersatz),
                ev("structure", "durchkopplung"),
            ],
        ));
    }
}

/// Regel 0084: feste Adverbien aus zwei Wörtern und Pronominaladverbien („dar auf achten“ wird „darauf achten“).
fn adverb_getrennt(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n.saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        if a.number || b.number || a.declared || b.declared || !verbunden(text, a, b) {
            continue;
        }
        let al = a.lower().into_owned();
        for (first, second, ersatz) in FEST_GETRENNT {
            if al == *first && b.text == *second {
                let word = gross_if(a.text, ersatz);
                out.extend(found_match(
                    R0084,
                    a.start,
                    b.end,
                    &word,
                    EditSafety::MultiToken,
                    KONF_SICHER,
                    vec![
                        ev("anchor", a.text),
                        ev("expected", &word),
                        ev("structure", "fest-getrennt"),
                    ],
                ));
            }
        }
        // RK24-REST: „hier zu sein“, „da zu bleiben“ ist ein zu-Infinitiv, kein Pronominaladverb.
        if PRONOMINAL_ANFANG.contains(&al.as_str())
            && PRONOMINAL_PRAEP.contains(&b.text)
            && b.text != "zu"
        {
            // RK24-REST: Verschmelzung nur in der bestehenden Form: „dar“ vor vokalischer Präposition (darauf), „da“ und „wo“ vor konsonantischer
            // (damit, wofür), „hier“ vor jeder. Danach ein Wort, das nur Verb ist (oder das Satzende): „da für ein hübsches Kleid“, „hier auf ein Stelldichein“
            // und „von hier aus“ sind Ortsadverb plus Präposition.
            let vokal = b
                .text
                .chars()
                .next()
                .is_some_and(|c| "aeiouäöü".contains(c.to_ascii_lowercase()) || c == 'ü');
            let form_ok = match al.as_str() {
                "dar" => vokal,
                "da" | "wo" => !vokal,
                _ => true,
            };
            let before_ok = i == 0
                || !matches!(
                    s.worte[i - 1].wd.lower().as_ref(),
                    "von" | "bis" | "ab" | "seit" | "nur" | "bloß"
                );
            let follows_verb = s.worte.get(i + 2).is_none_or(|c| {
                !c.wd.an.is_empty()
                    && c.wd.an.iter().all(|x| x.tag.starts_with("VER"))
                    && !c.wd.first_upper()
            });
            if form_ok && before_ok && follows_verb {
                let wort = gross_if(a.text, &format!("{}{}", al, b.text));
                out.extend(found_match(
                    R0084,
                    a.start,
                    b.end,
                    &wort,
                    EditSafety::MultiToken,
                    KONF_SICHER,
                    vec![
                        ev("anchor", a.text),
                        ev("expected", &wort),
                        ev("structure", "pronominaladverb"),
                    ],
                ));
            }
        }
    }
}

/// Großschreibung des Ersatzes, wenn das erste Wort der Stelle großgeschrieben ist („Des wegen“ wird „Deswegen“).
fn gross_if(erstes: &str, ersatz: &str) -> String {
    if erstes.chars().next().is_some_and(|c| c.is_uppercase()) {
        gross(ersatz)
    } else {
        ersatz.to_string()
    }
}

/// Regel 0085: Verbpaare nach RW2024 § 34(3) im Infinitiv („Eis laufen“ wird „eislaufen“).
fn verbpaar_getrennt(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    for (i, paar) in s.worte.windows(2).enumerate() {
        let (a, b) = (paar[0].wd, paar[1].wd);
        if a.number || b.number || !verbunden(text, a, b) {
            continue;
        }
        // Vor dem Erstglied ein Artikel oder eine Präposition: Nomen mit Verb („den Stand halten“, „keinen Teil haben“) bleibt still.
        if i > 0
            && s.worte[i - 1]
                .wd
                .an
                .iter()
                .any(|x| x.tag.starts_with("ART") || x.tag.starts_with("PRP"))
        {
            continue;
        }
        let al = a.lower().into_owned();
        if VERBPAAR_34_3
            .iter()
            .any(|(erstes, verb)| al == *erstes && b.text == *verb)
        {
            let ersatz = format!("{}{}", al, b.text);
            out.extend(found_match(
                R0085,
                a.start,
                b.end,
                &ersatz,
                EditSafety::MultiToken,
                KONF_SICHER,
                vec![
                    ev("anchor", a.text),
                    ev("expected", &ersatz),
                    ev("structure", "verbpaar-34-3"),
                ],
            ));
        }
    }
}

/// Prüft einen Satz mit den Regeln OG-DE-ORTHO-0080 bis -0085 (Paket P12 WORTBILDUNG).
pub(super) fn check(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    mal_nach_ziffer(s, out);
    // RK24-REST: Die Befunde ORTHO-0081, -0084 und -0085 beschreiben die Schreibung nach 1996. Ein Dokument mit starker Altschreibung-Evidenz
    // (zwei verschiedene eindeutige Altformen, mindestens drei Vorkommen; p13subst::altschreibung_stark) schweigt dort: `in soweit`, `hier mit`
    // und `statt finden` waren nach altem Recht richtig. Kein Gate-Ausnahmewort, sondern Epochenerkennung wie in RK24-P13R.
    let old = super::p13subst::altschreibung_stark(text);
    if !old {
        einzelbuchstabe_nomen(text, s, out);
    }
    eigenname_erstglied(text, s, out);
    durchkopplung(text, s, out);
    if !old {
        adverb_getrennt(text, s, out);
        verbpaar_getrennt(text, s, out);
    }
}
