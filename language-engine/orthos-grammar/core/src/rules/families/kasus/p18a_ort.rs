// W7-GrammatikEngine Paket 18 Teil A (A8, Orts- und Richtungsangaben): OG-DE-KASUS-0029.
// Wohin und wo bei festen Wendungen. Alle Muster verlangen ein einziges lexikalisches Verb im Teilsatz (p18a_praep::einziges_verb)
// und schweigen bei weiteren Richtungs- oder Ortsangaben:
//  1. Bewegungsverb + „zu Hause“ am Ende des Teilsatzes → „nach Hause“ („Ich gehe zu Hause“). Wahrscheinlicher Fehler (850), weil
//     „zu Hause“ eine Ortsangabe zu einer Tätigkeit sein kann.
//  2. Aufenthaltsverb + „nach Hause“ → „zu Hause“ („Wir bleiben nach Hause“).
//  3. Bewegungsverb + „zu“ + Stadt, Land oder Gebiet ohne Artikel (Lexikmerkmal STD, COU, GEB) → „nach“ („Ich fahre zu Berlin“).
//  4. Bewegungsverb + „nach“ oder „zu“ + Artikel + Land mit Artikel (geschlossene Duden-Liste: die Schweiz, die Türkei, der Iran …)
//     → „in die Schweiz“.
//  5. Bewegungsverb + „in“ + Akkusativartikel + Berufsbezeichnung oder Verwandter, oder „zu“ + Berufsbezeichnung ohne Artikel
//     → „zum Arzt“ („Ich gehe in den Arzt“, „Ich gehe zu Arzt“).
// Schreibvarianten („zuhause“, „zu Haus“) und Wendungen mit weiteren Verben sind kein Befund. Epoche 1901 und direkte Rede: keine Meldung.
use super::p18a_praep::{certain_word, only_verb};
use crate::contract::{EditSafety, Replacement};
use crate::rules::words::{Wd, TB_PRP};
use crate::rules::{ev, Ctx};

pub(crate) const ID_KASUS_0029: &str = "OG-DE-KASUS-0029";

/// Bewegungsverben (Lemma, mit Partikel zusammengeschrieben): das Ziel steht im Akkusativ oder mit „nach“.
pub(in crate::rules::families) const BEWEGUNG: &[&str] = &[
    "gehen",
    "fahren",
    "kommen",
    "fliegen",
    "reisen",
    "rennen",
    "laufen",
    "eilen",
    "heimkehren",
    "heimgehen",
    "heimfahren",
    "heimkommen",
    "zurückkehren",
    "zurückgehen",
    "zurückfahren",
    "zurückkommen",
    "zurückreisen",
    "zurückfliegen",
    "umziehen",
    "ziehen",
    "auswandern",
];

/// Bewegungsverben, die mit „zu Hause“ eindeutig eine Richtung nennen (laufen, rennen, eilen und ziehen können auch am Ort stattfinden).
const HAUSE_BEWEGUNG: &[&str] = &[
    "gehen",
    "fahren",
    "kommen",
    "fliegen",
    "reisen",
    "heimkehren",
    "heimgehen",
    "heimfahren",
    "heimkommen",
    "zurückkehren",
    "zurückgehen",
    "zurückfahren",
    "zurückkommen",
    "zurückreisen",
    "zurückfliegen",
];

/// Aufenthaltsverben: sie nennen den Ort, an dem man ist („zu Hause“).
pub(in crate::rules::families) const AUFENTHALT: &[&str] = &[
    "spielen",
    "bleiben",
    "wohnen",
    "leben",
    "arbeiten",
    "lernen",
    "schlafen",
    "essen",
    "warten",
    "sitzen",
    "liegen",
    "stehen",
    "feiern",
    "studieren",
];

/// Länder mit Artikel (Duden): Name, Artikel im Akkusativ („in die Schweiz“, „in den Iran“).
const LAENDER_ARTIKEL: &[(&str, &str)] = &[
    ("Schweiz", "die"),
    ("Türkei", "die"),
    ("Slowakei", "die"),
    ("Ukraine", "die"),
    ("Mongolei", "die"),
    ("Tschechei", "die"),
    ("Antarktis", "die"),
    ("Arktis", "die"),
    ("USA", "die"),
    ("Niederlande", "die"),
    ("Philippinen", "die"),
    ("Iran", "den"),
    ("Irak", "den"),
    ("Libanon", "den"),
    ("Jemen", "den"),
    ("Sudan", "den"),
    ("Kongo", "den"),
    ("Senegal", "den"),
    ("Niger", "den"),
    ("Tschad", "den"),
    ("Vatikan", "den"),
];

/// Personen, zu denen man geht (Berufsbezeichnungen und Verwandte): Wort, bestimmter Artikel mit „zu“ („zum“ oder „zur“).
const PERSONEN: &[(&str, &str)] = &[
    ("Arzt", "zum"),
    ("Zahnarzt", "zum"),
    ("Hausarzt", "zum"),
    ("Augenarzt", "zum"),
    ("Kinderarzt", "zum"),
    ("Friseur", "zum"),
    ("Lehrer", "zum"),
    ("Chef", "zum"),
    ("Anwalt", "zum"),
    ("Freund", "zum"),
    ("Opa", "zum"),
    ("Onkel", "zum"),
    ("Bruder", "zum"),
    ("Vater", "zum"),
    ("Ärztin", "zur"),
    ("Zahnärztin", "zur"),
    ("Friseurin", "zur"),
    ("Lehrerin", "zur"),
    ("Chefin", "zur"),
    ("Anwältin", "zur"),
    ("Freundin", "zur"),
    ("Oma", "zur"),
    ("Tante", "zur"),
    ("Mutter", "zur"),
    ("Schwester", "zur"),
];

/// Berufsbezeichnungen: nur sie stehen nach „zu“ ohne Artikel als Fehler (Verwandtschaftsnamen wie „Oma“ sind Rufnamen: „zu Oma“).
const BERUFE: &[&str] = &[
    "Arzt",
    "Zahnarzt",
    "Hausarzt",
    "Augenarzt",
    "Kinderarzt",
    "Friseur",
    "Lehrer",
    "Chef",
    "Anwalt",
    "Ärztin",
    "Zahnärztin",
    "Friseurin",
    "Lehrerin",
    "Chefin",
    "Anwältin",
];

/// Präpositionen, die in einem Teilsatz mit „zu Hause“ als Zeitangabe stehen dürfen.
const ZEIT_PRAEP: &[&str] = &[
    "am", "um", "vor", "seit", "nach", "bis", "gegen", "während", "im", "ab",
];

fn report(
    ctx: &mut Ctx,
    start: u32,
    end: u32,
    anker: &str,
    replacement: &str,
    struktur: &str,
    confidence: u16,
) {
    let repl = vec![Replacement {
        value: replacement.to_string(),
        safety: EditSafety::MultiToken,
    }];
    crate::rules::families::verb_g3::report_k(
        ctx,
        ID_KASUS_0029,
        start,
        end,
        repl,
        vec![
            ev("anchor", anker),
            ev("expected", replacement),
            ev("structure", struktur),
        ],
        confidence,
    );
}

/// Im Teilsatz stehen außer den Wörtern an den Indizes `ausser` und erlaubten Zeitpräpositionen keine Präpositionen.
fn no_further_praep(ws: &[Wd], ausser: &[usize]) -> bool {
    ws.iter().enumerate().all(|(i, w)| {
        ausser.contains(&i) || w.tb() & TB_PRP == 0 || ZEIT_PRAEP.contains(&w.lower().as_ref())
    })
}

/// Ab dem Index `ab` stehen höchstens Adverbien.
fn only_adverbien_afterwards(ws: &[Wd], ab: usize) -> bool {
    ws.get(ab..).unwrap_or(&[]).iter().all(|w| {
        w.an.iter()
            .any(|x| x.tag.starts_with("ADV") || x.tag.starts_with("NEG"))
    })
}

/// Stadt, Land oder Gebiet, das ohne Artikel steht: alle Eigennamenlesarten sind Orte (Lexikmerkmal STD, COU, GEB), mindestens eine
/// davon ohne Artikel (NOA).
fn place_without_artikel(n: &Wd) -> bool {
    let eig: Vec<&str> =
        n.an.iter()
            .filter(|x| x.tag.starts_with("EIG:"))
            .map(|x| &*x.tag)
            .collect();
    !eig.is_empty()
        && eig
            .iter()
            .all(|t| t.ends_with(":STD") || t.ends_with(":COU") || t.ends_with(":GEB"))
        && eig.iter().any(|t| t.contains(":NOA:"))
}

fn text_from<'a>(ctx: &'a Ctx, from: u32, to: u32) -> &'a str {
    ctx.text.get(from as usize..to as usize).unwrap_or("")
}

/// Familienregel OG-DE-KASUS-0029 für einen Teilsatz (Teilsätze ohne direkte Rede).
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    if ctx.epoch == crate::rules::EPOCHE_1901 || ws.len() < 3 {
        return;
    }
    if !ws.iter().any(|w| {
        w.tb() & TB_PRP != 0
            && matches!(
                w.lower().as_ref(),
                "zu" | "nach" | "in" | "zum" | "zur" | "ins"
            )
    }) {
        return;
    }
    let Some((total, _)) = only_verb(ws) else {
        return;
    };
    let bewegung = BEWEGUNG.contains(&total.as_str());
    let aufenthalt = AUFENTHALT.contains(&total.as_str());
    if !bewegung && !aufenthalt {
        return;
    }
    for i in 0..ws.len().saturating_sub(1) {
        let (p, n) = (&ws[i], &ws[i + 1]);
        if !certain_word(p) || p.tb() & TB_PRP == 0 || (p.first_upper() && i > 0) {
            continue;
        }
        let pl = p.lower();
        if !matches!(pl.as_ref(), "zu" | "nach" | "in" | "zum" | "zur" | "ins") {
            continue;
        }
        let before_ok = i == 0
            || ws.get(i - 1).is_some_and(|v| {
                let vl = v.lower();
                !matches!(
                    vl.as_ref(),
                    "von" | "bis" | "aus" | "ab" | "und" | "oder" | "sowie"
                ) && !(v.first_upper()
                    && v.an
                        .iter()
                        .any(|x| x.tag.starts_with("SUB:") || x.tag.starts_with("EIG:")))
            });
        if !before_ok {
            continue;
        }
        // 1. und 2.: „zu Hause“ / „nach Hause“.
        if n.text == "Hause" && certain_word(n) {
            if pl == "zu"
                && HAUSE_BEWEGUNG.contains(&total.as_str())
                && no_further_praep(ws, &[i])
                && only_adverbien_afterwards(ws, i + 2)
            {
                let anker = text_from(ctx, p.start, n.end).to_string();
                report(
                    ctx,
                    p.start,
                    n.end,
                    &anker,
                    "nach Hause",
                    "zu-hause-statt-nach-hause",
                    850,
                );
            } else if pl == "nach" && aufenthalt && no_further_praep(ws, &[i]) {
                let anker = text_from(ctx, p.start, n.end).to_string();
                report(
                    ctx,
                    p.start,
                    n.end,
                    &anker,
                    "zu Hause",
                    "nach-hause-statt-zu-hause",
                    900,
                );
            }
            continue;
        }
        if !bewegung || !no_further_praep(ws, &[i, i + 1, i + 2]) {
            continue;
        }
        // 3.: „zu“ + Ort ohne Artikel.
        if matches!(pl.as_ref(), "zu" | "zum" | "zur" | "ins")
            && n.first_upper()
            && certain_word(n)
            && place_without_artikel(n)
        {
            if ws.get(i + 2).is_some_and(|f| {
                f.first_upper()
                    && f.an
                        .iter()
                        .any(|x| x.tag.starts_with("SUB:") || x.tag.starts_with("EIG:"))
            }) {
                continue;
            }
            let ersatz = format!("nach {}", n.text);
            let anker = text_from(ctx, p.start, n.end).to_string();
            report(
                ctx,
                p.start,
                n.end,
                &anker,
                &ersatz,
                "zu-ort-statt-nach-ort",
                900,
            );
            continue;
        }
        // 4.: „nach“ oder „zu“ + Artikel + Land mit Artikel.
        if matches!(pl.as_ref(), "nach" | "zu") && certain_word(n) {
            if let Some(land) = ws.get(i + 2).filter(|l| certain_word(l)) {
                if let Some((_, kind)) = LAENDER_ARTIKEL.iter().find(|(name, _)| {
                    *name == land.text
                        || (land.text.len() == name.len() + 1
                            && land.text.starts_with(name)
                            && land.text.ends_with('n')
                            && name.ends_with('e')
                            || land.text.len() == name.len() + 2
                                && land.text.starts_with(name)
                                && land.text.ends_with("en")
                                && name.ends_with("ne"))
                }) {
                    if matches!(n.lower().as_ref(), "der" | "die" | "dem" | "den")
                        && ws.get(i + 3).is_none_or(|f| !f.first_upper())
                    {
                        let ersatz = format!("in {} {}", kind, land.text);
                        let anker = text_from(ctx, p.start, land.end).to_string();
                        report(
                            ctx,
                            p.start,
                            land.end,
                            &anker,
                            &ersatz,
                            "nach-land-mit-artikel",
                            900,
                        );
                        continue;
                    }
                }
            }
        }
        // 5.: „in“ + Akkusativartikel + Person; „zu“ + Person ohne Artikel.
        if pl == "in"
            && certain_word(n)
            && matches!(n.lower().as_ref(), "den" | "die" | "einen" | "eine")
        {
            if let Some(person) = ws.get(i + 2).filter(|q| certain_word(q)) {
                if let Some((_, zu)) = PERSONEN.iter().find(|(name, _)| *name == person.text) {
                    let fits = matches!(
                        (*zu, n.lower().as_ref()),
                        ("zum", "den" | "einen") | ("zur", "die" | "eine")
                    );
                    if fits && ws.get(i + 3).is_none_or(|f| !f.first_upper()) {
                        let ersatz = format!("{} {}", zu, person.text);
                        let anker = text_from(ctx, p.start, person.end).to_string();
                        report(
                            ctx,
                            p.start,
                            person.end,
                            &anker,
                            &ersatz,
                            "in-person-statt-zu-person",
                            900,
                        );
                        continue;
                    }
                }
            }
        }
        if pl == "zu" && certain_word(n) && n.first_upper() {
            if let Some((_, zu)) = PERSONEN
                .iter()
                .find(|(name, _)| *name == n.text && BERUFE.contains(name))
            {
                if ws.get(i + 2).is_none_or(|f| !f.first_upper()) {
                    let ersatz = format!("{} {}", zu, n.text);
                    let anker = text_from(ctx, p.start, n.end).to_string();
                    report(
                        ctx,
                        p.start,
                        n.end,
                        &anker,
                        &ersatz,
                        "zu-person-ohne-artikel",
                        900,
                    );
                }
            }
        }
    }
}
