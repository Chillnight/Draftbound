// W7-GrammatikEngine P11 GROSS-NAMEN (RK24-P5-P11-LEITFADEN, Abschnitt P11), vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36).
// Großschreibung von Titeln nach Possessivpronomen, von Farbadjektiven nach unbestimmtem Artikel, von festen Adjektiv-Nomen-
// Fügungen und von Eigennamen mit Adjektiv. Jede Regel verlangt eine enge Konstruktion (Pronomen oder Artikel direkt davor,
// Nomen direkt danach) und eine geschlossene Liste. Befunde nur bei klarer Lesart; Präzision vor Recall.
//   OG-DE-GROSS-0020 (sicher): Possessivpronomen klein vor großgeschriebenem Anredetitel (eure Exzellenz, seiner Majestät).
//   OG-DE-GROSS-0021 (wahrscheinlich): Farbadjektiv groß nach unbestimmtem Artikel vor Nomen (eine Blaue Tür, einem Grünen Gehäuse).
//   OG-DE-GROSS-0022 (wahrscheinlich): feste Adjektiv-Nomen-Fügung mit großem Adjektiv (Blinder Passagier, Letzte Ehre).
//   OG-DE-GROSS-0023 (wahrscheinlich): Eigenname mit Adjektiv klein (den atlantischen Ozean, die vereinten Nationen).
// Die Listen sind positiv (Fügungen und Namen, deren Adjektiv nie klein steht, wenn sie als Name gelten); keine Ausnahmelisten.
// Projektwörter und Namen des Projektlexikons bleiben unberührt, weil sie nicht in den Listen stehen.
use super::{gross, Fund, Sicht};
use crate::contract::{EditSafety, Kind, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

const KONF_SICHER: u16 = 900;
const KONF_WAHRSCHEINLICH: u16 = 850;

/// Possessivpronomen der Anrede (Sie-, Ihr- und Euer-Form) in kleiner Schreibung.
const ANREDE_POSSESSIV: &[&str] = &[
    "sein", "seine", "seiner", "seinem", "seinen", "seines", "ihr", "ihre", "ihrer", "ihrem",
    "ihren", "ihres", "euer", "eure", "eurer", "eurem", "euren", "eures",
];
/// Anredetitel, die nur als Anrede gebraucht werden und großgeschrieben sind.
const ANREDE_TITEL: &[&str] = &[
    "majestät",
    "hoheit",
    "exzellenz",
    "eminenz",
    "durchlaucht",
    "heiligkeit",
];
/// Unbestimmter Artikel: nach ihm steht kein Eigenname mit Farbadjektiv (der Name hat den bestimmten Artikel oder keinen).
const UNBESTIMMT: &[&str] = &["ein", "eine", "einen", "einem", "einer", "eines"];
/// Farbadjektive, die flektiert vor einem Nomen stehen.
const FARBSTAMM: &[&str] = &[
    "rot", "blau", "grün", "gelb", "schwarz", "weiß", "grau", "braun",
];
const ADJ_ENDUNG: &[&str] = &["e", "en", "em", "er", "es"];

/// Feste Adjektiv-Nomen-Fügungen: die kleinen Adjektivformen und das Nomen. Ohne Artikel-Bezug nur mit Vorwort davor.
const FESTE_FUEGUNG: &[(&[&str], &str)] = &[
    (&["blinder"], "passagier"),
    (&["letzte", "letzten"], "ehre"),
    (
        &["geistige", "geistiges", "geistigem", "geistigen"],
        "eigentum",
    ),
    (&["graue", "grauen", "grauer"], "maus"),
    (&["freier", "freien"], "mitarbeiter"),
    (&["roter", "roten", "rote"], "faden"),
    (&["roter", "roten", "rote"], "teppich"),
];

/// Eigennamen mit Adjektiv (Name nur in dieser Form; generische Verwendungen anderer Art sind nicht gelistet).
const NAME_ADJEKTIV: &[(&[&str], &str)] = &[
    (&["atlantische", "atlantischen", "atlantischer"], "ozean"),
    (&["bayerische", "bayerischen", "bayerischer"], "wald"),
    (&["schwäbische", "schwäbischen", "schwäbischer"], "alb"),
    (
        &[
            "statistische",
            "statistischen",
            "statistisches",
            "statistischer",
        ],
        "bundesamt",
    ),
    (&["vereinte", "vereinten"], "nationen"),
    (&["deutsche", "deutschen", "deutscher"], "bahn"),
];

/// Befund eines einzelnen Wortes mit Ersatz (Kleinschreibung oder Großschreibung des Wortanfangs).
fn found_match(
    id: &str,
    start: u32,
    end: u32,
    replacement: &str,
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
            safety: EditSafety::SingleToken,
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

fn in_list(liste: &[&str], wort: &str) -> bool {
    liste.contains(&wort)
}

/// Kleinschreibung des ersten Zeichens (Unicode-fähig).
fn klein_first(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_lowercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// Farbadjektiv in flektierter Form vor einem Nomen (rote, blauen, grünem, schwarzer, weiße …).
fn colour_inflected(k: &str) -> bool {
    FARBSTAMM.iter().any(|st| {
        k.strip_prefix(*st)
            .is_some_and(|rest| ADJ_ENDUNG.contains(&rest))
    })
}

/// OG-DE-GROSS-0020: Possessivpronomen der Anrede klein vor einem großgeschriebenen Anredetitel.
fn anrede_title(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    for i in 1..s.worte.len() {
        let (v, w) = (s.worte[i - 1].wd, s.worte[i].wd);
        let vk = v.lower();
        if !in_list(ANREDE_POSSESSIV, &vk) || v.first_upper() || !direct(text, v, w) {
            continue;
        }
        let wk = w.lower();
        if !in_list(ANREDE_TITEL, &wk) || !w.first_upper() {
            continue;
        }
        if already_reported(out, v.start, v.end) {
            continue;
        }
        let ersatz = gross(v.text);
        if let Some(fd) = found_match(
            "OG-DE-GROSS-0020",
            v.start,
            v.end,
            &ersatz,
            KONF_SICHER,
            vec![
                ev("anchor", v.text),
                ev("word", w.text),
                ev("expected", &ersatz),
                ev("structure", "anrede-titel"),
            ],
        ) {
            out.push(fd);
        }
    }
}

/// OG-DE-GROSS-0021: Farbadjektiv groß nach unbestimmtem Artikel und vor einem großgeschriebenen Nomen.
fn colour_unbestimmt(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n.saturating_sub(1) {
        let (v, w, f) = (s.worte[i - 1].wd, s.worte[i].wd, s.worte[i + 1].wd);
        let vk = v.lower();
        if !in_list(UNBESTIMMT, &vk) || !direct(text, v, w) {
            continue;
        }
        let wk = w.lower();
        if !w.first_upper() || !colour_inflected(&wk) || !f.first_upper() || !direct(text, w, f) {
            continue;
        }
        if already_reported(out, w.start, w.end) {
            continue;
        }
        let ersatz = klein_first(w.text);
        if let Some(fd) = found_match(
            "OG-DE-GROSS-0021",
            w.start,
            w.end,
            &ersatz,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", v.text),
                ev("word", w.text),
                ev("expected", &ersatz),
                ev("structure", "farbe-nach-unbestimmt"),
            ],
        ) {
            out.push(fd);
        }
    }
}

/// Gemeinsame Prüfung einer Liste aus Adjektivformen und Nomen (Adjektiv direkt vor dem Nomen, Vorwort direkt davor).
/// `gross_soll` true: das Adjektiv steht groß und ist falsch (feste Fügung); false: es steht klein und ist falsch (Name).
fn list_check(
    text: &str,
    s: &Sicht,
    out: &mut Vec<Fund>,
    liste: &[(&[&str], &str)],
    id: &str,
    gross_wrong: bool,
    struktur: &str,
) {
    let n = s.worte.len();
    for i in 1..n.saturating_sub(1) {
        let (v, a, f) = (s.worte[i - 1].wd, s.worte[i].wd, s.worte[i + 1].wd);
        if !direct(text, v, a) || !direct(text, a, f) || !f.first_upper() {
            continue;
        }
        if gross_wrong != a.first_upper() {
            continue;
        }
        let ak = a.lower();
        let fk = f.lower();
        let hit = liste
            .iter()
            .any(|(forms, nomen)| in_list(forms, &ak) && *nomen == fk.as_ref());
        if !hit {
            continue;
        }
        if already_reported(out, a.start, a.end) {
            continue;
        }
        let ersatz = if gross_wrong {
            klein_first(a.text)
        } else {
            gross(a.text)
        };
        if let Some(mut fd) = found_match(
            id,
            a.start,
            a.end,
            &ersatz,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", v.text),
                ev("word", a.text),
                ev("expected", &ersatz),
                ev("structure", struktur),
            ],
        ) {
            // The name or the generic use of the adjective depends on the meaning (G41): only a hint.
            if id == "OG-DE-GROSS-0023" {
                fd.0.evidence.push(ev("bedeutung", "offen"));
                fd.1 = Kind::Hint;
            }
            out.push(fd);
        }
    }
}

pub(super) fn check(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    anrede_title(text, s, out);
    colour_unbestimmt(text, s, out);
    list_check(
        text,
        s,
        out,
        FESTE_FUEGUNG,
        "OG-DE-GROSS-0022",
        true,
        "feste-fuegung",
    );
    list_check(
        text,
        s,
        out,
        NAME_ADJEKTIV,
        "OG-DE-GROSS-0023",
        false,
        "name-adjektiv",
    );
}
