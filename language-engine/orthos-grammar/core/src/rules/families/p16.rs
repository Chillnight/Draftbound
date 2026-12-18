// W7-GrammatikEngine Paket 16 (Ziel B: Kongruenz und Kasus auf Lernertexten), vorbehaltlich C0. Lücken aus der LT-only-Liste (MERLIN dev),
// nachgebaut mit eigenen Regeln und Falllisten (G36). Erweitert OG-DE-KONGRUENZ-0028 (Version 2) um feste Formeln der Lernerbriefe:
//  - Grußformel: „Freundlich Grüße“, „Viel Grüße“, „Schön Gruß“ (Adjektivstamm einer Grußformel mit falscher Endung vor „Grüße“/„Gruß“);
//  - Dankformel: „Viele Dank“, „Viele Danke“, „Vielen Danke“ (→ „Vielen Dank“);
//  - Dativ-Plural nach Nominativbegleiter: „Viele Grüßen“ (→ „Viele Grüße“);
//  - Anrede: „Liebe Ingo“, „Lieber Silke“ (Vorname mit eindeutigem Geschlecht im Lexikon, → „Lieber“ bzw. „Liebe“).
// Nur die Wortfolgen der Formel, nur im Erzähltext, Leerraum ohne Zeilenwechsel zwischen den Wörtern der Formel (Anrede: Zeilenwechsel
// erlaubt). Komplexität je Satz O(W).
use super::super::ev;
use super::super::sicht::ViewCell;
use super::super::words::{Wd, TB_ART, TB_PRP};
use super::super::Ctx;
use super::verb_g3::{replacement, report_k};
use crate::contract::{Segmentation, Sentence};

const ID_KONGRUENZ_0028: &str = "OG-DE-KONGRUENZ-0028";

/// Adjektivstämme der Grußformel (wie p13.rs).
const GRUSS_STAEMME: &[&str] = &[
    "freundlich",
    "herzlich",
    "lieb",
    "best",
    "viel",
    "schön",
    "nett",
    "sonnig",
    "kollegial",
];
/// Stämme, die vor „Gruß“ (Singular) stehen dürfen (ohne „viel“ und „lieb“: dort ist „Grüße“ gemeint).
const GRUSS_STAEMME_SINGULAR: &[&str] = &[
    "freundlich",
    "herzlich",
    "best",
    "schön",
    "nett",
    "sonnig",
    "kollegial",
];
/// Wörter, die „Grüßen“ als Nominativ/Akkusativ Plural erwarten lassen („viele Grüßen“ → „viele Grüße“).
const PLURAL_BEGLEITER_GRUESSE: &[&str] = &[
    "viele",
    "meine",
    "deine",
    "schöne",
    "herzliche",
    "liebe",
    "beste",
    "freundliche",
    "unsere",
    "seine",
    "ihre",
    "einige",
];
/// Wörter vor einem Vornamen, nach denen „Liebe“ oder „Lieber“ am Anfang steht (Gruß am Briefanfang).
const ANREDE_VORLAUF: &[&str] = &["hallo", "hi", "hey", "servus", "moin"];

fn gross_like(input: &str, form: &str) -> String {
    if input.chars().next().is_some_and(|c| c.is_uppercase()) {
        let mut z = form.chars();
        match z.next() {
            Some(e) => e.to_uppercase().collect::<String>() + z.as_str(),
            None => String::new(),
        }
    } else {
        form.to_string()
    }
}

/// Leerraum ohne Zeilenwechsel zwischen den Wörtern.
fn equal_line(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|g| !g.is_empty() && g.chars().all(|c| c == ' ' || c == '\u{a0}'))
}

fn sicher(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.number
}

/// Das vorangehende Wort schließt eine Formel-Lesart aus: Präposition, Artikel, Possessiv-, Demonstrativ- oder Indefinitpronomen,
/// attributives Adjektiv oder ein Gradadverb („mit herzlich Grüße“, „meine herzlichen Grüße“, „sehr schöne Grüße“).
fn vorwort_sperrt(before: Option<&Wd>) -> bool {
    let Some(v) = before else { return false };
    if v.tb() & (TB_PRP | TB_ART) != 0
        || v.has_tag(|t| {
            t.starts_with("PRO:POS")
                || t.starts_with("PRO:DEM")
                || t.starts_with("PRO:IND")
                || (t.starts_with("ADJ:") && !t.starts_with("ADJ:PRD"))
        })
    {
        return true;
    }
    matches!(
        v.lower().as_ref(),
        "sehr"
            | "ganz"
            | "so"
            | "wirklich"
            | "besonders"
            | "recht"
            | "ziemlich"
            | "viele"
            | "vielen"
            | "alle"
            | "allen"
            | "ein"
            | "eine"
            | "kein"
    )
}

/// Stamm und Endung eines Grußadjektivs: (Stamm, Endung) mit Endung aus GRUSS_ENDUNGEN.
fn greeting_adjektiv(
    kl: &str,
    staemme: &'static [&'static str],
) -> Option<(&'static str, &'static str)> {
    for s in staemme {
        if let Some(rest) = kl.strip_prefix(s) {
            for e in ["", "e", "en", "er", "es", "em"] {
                if rest == e {
                    return Some((s, e));
                }
            }
        }
    }
    None
}

/// Geschlecht eines Vornamens: alle Lesarten sind Eigennamen mit Nominativ, und alle tragen dasselbe Genus (MAS oder FEM).
fn vorname_genus(w: &Wd) -> Option<&'static str> {
    if !sicher(w)
        || !w.first_upper()
        || w.an.is_empty()
        || !w.an.iter().all(|a| a.tag.starts_with("EIG:"))
    {
        return None;
    }
    let mut genus: Option<&'static str> = None;
    for a in &w.an {
        let g = if a.tag.contains(":MAS") {
            "MAS"
        } else if a.tag.contains(":FEM") {
            "FEM"
        } else {
            return None;
        };
        match genus {
            None => genus = Some(g),
            Some(x) if x == g => {}
            Some(_) => return None,
        }
    }
    genus
}

fn formeln(ctx: &mut Ctx, text: &str, ws: &[Wd], rede: &[bool]) {
    for i in 0..ws.len() {
        let w = &ws[i];
        if rede[i] || !sicher(w) {
            continue;
        }
        let kl = w.lower().to_string();
        let vor = if i > 0 { ws.get(i - 1) } else { None };
        let after = ws
            .get(i + 1)
            .filter(|n| equal_line(text, w, n) && sicher(n) && !rede[i + 1]);

        // Dankformel: „Viele Dank“, „Viele Danke“, „Vielen Danke“ → „Vielen Dank“.
        if let Some(n) = after {
            let nl = n.lower().to_string();
            let dank = matches!(nl.as_str(), "dank" | "danke");
            let hyphen_after = text
                .get(n.end as usize..)
                .is_some_and(|r| r.starts_with(['-', '–', '\u{2011}']));
            if dank
                && !hyphen_after
                && ((matches!(kl.as_str(), "viele" | "vielen")
                    && !(kl == "vielen" && nl == "dank"))
                    || (kl == "viel" && nl == "danke"))
            {
                let target = format!("{} Dank", gross_like(w.text, "vielen"));
                report_k(
                    ctx,
                    ID_KONGRUENZ_0028,
                    w.start,
                    n.end,
                    replacement(target.clone()),
                    vec![
                        ev("anchor", &format!("{} {}", w.text, n.text)),
                        ev("expected", &target),
                        ev("structure", "dankformel"),
                    ],
                    900,
                );
                continue;
            }
            // Grußformel Plural: „Freundlich Grüße“, „Viel Grüße“ → Stamm + „e“.
            if matches!(nl.as_str(), "grüße" | "grüsse") && !vorwort_sperrt(vor) {
                if let Some((stem, ending)) = greeting_adjektiv(&kl, GRUSS_STAEMME) {
                    if ending != "e" {
                        let ziel = gross_like(w.text, &format!("{stem}e"));
                        report_k(
                            ctx,
                            ID_KONGRUENZ_0028,
                            w.start,
                            w.end,
                            replacement(ziel.clone()),
                            vec![
                                ev("anchor", w.text),
                                ev("expected", &ziel),
                                ev("structure", "grussformel-plural"),
                            ],
                            900,
                        );
                        continue;
                    }
                }
            }
            // Grußformel Singular: „Schön Gruß“, „Schöne Gruß“ → „Schönen Gruß“.
            if matches!(nl.as_str(), "gruß" | "gruss") && !vorwort_sperrt(vor) {
                if let Some((stamm, endung)) = greeting_adjektiv(&kl, GRUSS_STAEMME_SINGULAR) {
                    if endung.is_empty() || endung == "e" {
                        let ziel = gross_like(w.text, &format!("{stamm}en"));
                        report_k(
                            ctx,
                            ID_KONGRUENZ_0028,
                            w.start,
                            w.end,
                            replacement(ziel.clone()),
                            vec![
                                ev("anchor", w.text),
                                ev("expected", &ziel),
                                ev("structure", "grussformel-singular"),
                            ],
                            900,
                        );
                        continue;
                    }
                }
            }
        }
        // Dativ-Plural „Grüßen“ hinter einem Pluralbegleiter („viele Grüßen“).
        if w.first_upper() && matches!(kl.as_str(), "grüßen" | "grüssen") {
            if let Some(v) = vor {
                if equal_line(text, v, w)
                    && PLURAL_BEGLEITER_GRUESSE.contains(&v.lower().as_ref())
                    && sicher(v)
                    && !rede[i - 1]
                {
                    let ziel = gross_like(
                        w.text,
                        if kl.contains("ss") {
                            "grüsse"
                        } else {
                            "grüße"
                        },
                    );
                    report_k(
                        ctx,
                        ID_KONGRUENZ_0028,
                        w.start,
                        w.end,
                        replacement(ziel.clone()),
                        vec![
                            ev("anchor", w.text),
                            ev("expected", &ziel),
                            ev("structure", "grussformel-dativ-plural"),
                        ],
                        900,
                    );
                    continue;
                }
            }
        }
        // Anrede: „Liebe Ingo“ → „Lieber Ingo“, „Lieber Silke“ → „Liebe Silke“ (Vorname mit eindeutigem Geschlecht).
        if matches!(kl.as_str(), "liebe" | "lieber") {
            let am_start = i == 0
                || w.first_upper()
                || vor.is_some_and(|v| ANREDE_VORLAUF.contains(&v.lower().as_ref()));
            if !am_start {
                continue;
            }
            // „ich liebe Anna“: ein Subjektpronomen davor macht „liebe“ zum Verb.
            if vor.is_some_and(|v| v.has_tag(|t| t.starts_with("PRO:PER:NOM"))) {
                continue;
            }
            let Some(n) = ws.get(i + 1) else { continue };
            if rede[i + 1]
                || !text
                    .get(w.end as usize..n.start as usize)
                    .is_some_and(|g| !g.is_empty() && g.chars().all(char::is_whitespace))
            {
                continue;
            }
            let Some(genus) = vorname_genus(n) else {
                continue;
            };
            let ziel = match (kl.as_str(), genus) {
                ("liebe", "MAS") => "lieber",
                ("lieber", "FEM") => "liebe",
                _ => continue,
            };
            let neu = gross_like(w.text, ziel);
            report_k(
                ctx,
                ID_KONGRUENZ_0028,
                w.start,
                w.end,
                replacement(neu.clone()),
                vec![
                    ev("anchor", w.text),
                    ev("expected", &neu),
                    ev("structure", "anrede-vorname"),
                ],
                900,
            );
        }
    }
}

/// Prüft einen Satz mit den Regeln des Pakets 16.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    _satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    let text = ctx.text;
    let mut rede = vec![false; sicht.worte.len()];
    for part in sicht.parts.iter() {
        for r in rede.iter_mut().take(part.end).skip(part.start) {
            *r = part.rede;
        }
    }
    formeln(ctx, text, &sicht.worte, &rede);
}
