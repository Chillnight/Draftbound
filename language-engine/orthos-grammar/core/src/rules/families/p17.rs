// W7-GrammatikEngine Paket 17 (Ziel B, Runde 2: Lernerkorpora), vorbehaltlich C0. Lücken aus der LT-only-Liste (MERLIN dev), nachgebaut mit eigenen
// Regeln und Falllisten (G36). Alle Befunde tragen bestehende Regel-IDs.
//  - OG-DE-KONGRUENZ-0001 (Version 4, erweitert): Pluralbegleiter ohne Dativform (die, diese, meine, viele, einige, alle ...) vor einem Nomen,
//    das in allen Lesarten nur Dativ Plural ist („diese Leuten“ → „diese Leute“, „viele Problemen“ → „viele Probleme“, „die Preisen“).
//    Die Kopfregel schweigt dort (Pluralquantor, substantivierter Infinitiv, Mehrdeutigkeit der Zielform). Nicht nach einer Präposition (dort
//    gilt KASUS-0003) und nicht mit einem Adjektiv dazwischen.
//  - OG-DE-KASUS-0024 (Version 3 seit Paket 17N, siehe ein_paar): „ein paar“ + Pluralnomen mit gemeinsamer Vorprüfung der Zahlenpfade.
// Komplexität je Satz O(W).
use super::super::sicht::ViewCell;
use super::super::words::{Wd, TB_PRP};
use super::super::{ev, Ctx};
use super::verb_g3::report_k;
use crate::contract::{EditSafety, Replacement, Segmentation, Sentence};

const ID_KONGRUENZ_0001: &str = "OG-DE-KONGRUENZ-0001";

/// Pluralbegleiter, die im Dativ eine andere Form haben (-n): nach ihnen steht ein Nominativ-/Akkusativ-Plural. Wert: Dativform des Begleiters.
const PLURALBEGLEITER: &[(&str, &str)] = &[
    ("die", "den"),
    ("diese", "diesen"),
    ("jene", "jenen"),
    ("meine", "meinen"),
    ("deine", "deinen"),
    ("seine", "seinen"),
    ("ihre", "ihren"),
    ("unsere", "unseren"),
    ("eure", "euren"),
    ("keine", "keinen"),
    ("viele", "vielen"),
    ("einige", "einigen"),
    ("wenige", "wenigen"),
    ("mehrere", "mehreren"),
    ("alle", "allen"),
    ("manche", "manchen"),
    ("beide", "beiden"),
    ("andere", "anderen"),
    ("solche", "solchen"),
    ("welche", "welchen"),
    ("etliche", "etlichen"),
    ("zahlreiche", "zahlreichen"),
    ("verschiedene", "verschiedenen"),
];

/// Verben mit Dativobjekt (Lemma): im Teilsatz kann der Dativ des Begleiters gemeint sein („Ich helfe alle Freunden“).
const DATIV_VERBEN: &[&str] = &[
    "helfen",
    "danken",
    "gehören",
    "folgen",
    "antworten",
    "gefallen",
    "glauben",
    "passen",
    "schmecken",
    "zuhören",
    "begegnen",
    "gratulieren",
    "raten",
    "fehlen",
    "nützen",
    "schaden",
    "vertrauen",
    "widersprechen",
    "zustimmen",
    "dienen",
    "drohen",
    "gleichen",
    "schenken",
    "geben",
    "zeigen",
    "sagen",
    "erklären",
    "schicken",
    "bringen",
    "empfehlen",
    "erlauben",
    "verbieten",
    "leihen",
    "schreiben",
    "erzählen",
    "antworten",
];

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

fn word_certain(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.number && !w.an.is_empty()
}

/// Leerraum ohne Zeilenwechsel zwischen den Wörtern.
fn equal_line(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|g| !g.is_empty() && g.chars().all(|c| c == ' ' || c == '\u{a0}'))
}

/// Das Nomen hat (ohne die Lesart des substantivierten Infinitivs) ausschließlich Lesarten im Dativ Plural.
fn only_dativ_plural(n: &Wd) -> Option<Vec<(String, String)>> {
    let mut found: Vec<(String, String)> = Vec::new();
    for a in
        n.an.iter()
            .filter(|a| a.tag.starts_with("SUB:") && !a.tag.ends_with(":INF"))
    {
        if !a.tag.starts_with("SUB:DAT:PLU:") {
            return None;
        }
        let genus = a.tag.rsplit(':').next().unwrap_or("");
        if !matches!(genus, "MAS" | "FEM" | "NEU" | "NOG") {
            return None;
        }
        found.push((a.lemma.to_string(), genus.to_string()));
    }
    (!found.is_empty()).then_some(found)
}

/// OG-DE-KONGRUENZ-0001 (P17): Pluralbegleiter ohne Dativform vor einem reinen Dativ-Plural-Nomen.
fn plural_dativ_nomen(ctx: &mut Ctx, text: &str, ws: &[Wd], rede: &[bool]) {
    for k in 0..ws.len().saturating_sub(1) {
        let (b, n) = (&ws[k], &ws[k + 1]);
        if rede[k]
            || rede[k + 1]
            || !word_certain(b)
            || !word_certain(n)
            || !n.first_upper()
            || !equal_line(text, b, n)
        {
            continue;
        }
        let bl = b.lower();
        let Some((_, dativ)) = PLURALBEGLEITER.iter().find(|(f, _)| *f == bl.as_ref()) else {
            continue;
        };
        // Der Begleiter hat eine Plural-Lesart im Nominativ oder Akkusativ (sonst ist das Wort kein Begleiter dieser Form).
        if !b
            .an
            .iter()
            .any(|a| a.tag.contains(":PLU") && (a.tag.contains(":NOM:") || a.tag.contains(":AKK:")))
        {
            continue;
        }
        // Davor keine Präposition (dort verlangt die Präposition den Dativ; KASUS-0003 / KONGRUENZ-0013) und kein Genitivattribut.
        if k > 0 {
            let v = &ws[k - 1];
            if v.tb() & TB_PRP != 0
                || matches!(
                    v.lower().as_ref(),
                    "von" | "mit" | "bei" | "aus" | "nach" | "zu" | "seit" | "außer" | "gegenüber"
                )
            {
                continue;
            }
        }
        // Danach kein weiteres Nomen (Zusammensetzung oder Genitivattribut: „die Preisen Liste“).
        if ws.get(k + 2).is_some_and(|f| {
            f.first_upper() && !f.number && f.an.iter().any(|a| a.tag.starts_with("SUB:"))
        }) {
            continue;
        }
        let Some(lesarten) = only_dativ_plural(n) else {
            continue;
        };
        // Eigennamen und Wörter mit Eigennamenlesart sind keine Fälle.
        if n.an.iter().any(|a| a.tag.starts_with("EIG:")) {
            continue;
        }
        // Zielformen: Nominativ Plural aus der Synthese.
        let mut forms: Vec<String> = Vec::new();
        for (lemma, genus) in &lesarten {
            for f in ctx.lex.synthesize(lemma, &format!("SUB:NOM:PLU:{genus}")) {
                if f != n.text && !forms.contains(&f) {
                    forms.push(f);
                }
            }
        }
        forms.truncate(2);
        if forms.is_empty() {
            continue;
        }
        let trenn = text.get(b.end as usize..n.start as usize).unwrap_or(" ");
        let mut repl: Vec<Replacement> = forms
            .iter()
            .map(|f| Replacement {
                value: format!("{}{}{}", b.text, trenn, gross_like(n.text, f)),
                safety: EditSafety::MultiToken,
            })
            .collect();
        // Mit einem Dativverb im Teilsatz kann der Begleiter gemeint sein: zusätzlicher Vorschlag und geringere Sicherheit.
        let dativ_verb = ws.iter().any(|x| {
            x.an.iter()
                .any(|a| a.tag.starts_with("VER:") && DATIV_VERBEN.contains(&&*a.lemma))
        });
        if dativ_verb {
            repl.push(Replacement {
                value: format!("{}{}{}", gross_like(b.text, dativ), trenn, n.text),
                safety: EditSafety::MultiToken,
            });
        }
        let phrase = format!("{}{}{}", b.text, trenn, n.text);
        let erste = repl.first().map(|r| r.value.clone()).unwrap_or_default();
        report_k(
            ctx,
            ID_KONGRUENZ_0001,
            b.start,
            n.end,
            repl,
            vec![
                ev("anchor", b.text),
                ev("subject", &phrase),
                ev("expected", &erste),
                ev("structure", "plural-begleiter-dativ-nomen"),
            ],
            if dativ_verb { 850 } else { 900 },
        );
    }
}

/// OG-DE-KASUS-0024 (P17): „ein paar“ + Pluralnomen im Nominativ/Akkusativ nach einer Dativpräposition oder temporalem „vor“/„in“
/// („vor ein paar Tage“ → „vor ein paar Tagen“, „mit ein paar Freunde“ → „mit ein paar Freunden“). Nur Nomen der Tabelle (zeitpraep.rs).
fn a_pair(ctx: &mut Ctx, text: &str, ws: &[Wd], rede: &[bool]) {
    for k in 0..ws.len().saturating_sub(3) {
        let (p, e, q, n) = (&ws[k], &ws[k + 1], &ws[k + 2], &ws[k + 3]);
        if rede[k]
            || rede[k + 3]
            || !word_certain(p)
            || !word_certain(n)
            || !n.first_upper()
            || e.lower() != "ein"
            || q.lower() != "paar"
        {
            continue;
        }
        if !equal_line(text, p, e)
            || !equal_line(text, e, q)
            || !equal_line(text, q, n)
            || p.tb() & TB_PRP == 0
        {
            continue;
        }
        let nl = n.lower();
        // P17N: dieselbe Vorprüfung wie die Zahlenpfade in kasus/zeitpraep.rs (bis zu als Gradpartikel, „in“ nur bei sicher temporaler Lesart).
        if !super::kasus::zeitpraep::dativ_zulaessig(ws, k, nl.as_ref()) {
            continue;
        }
        let Some(dativ) = super::kasus::zeitpraep::dativ_plural_from(nl.as_ref()) else {
            continue;
        };
        if !n.an.iter().any(|a| a.tag.starts_with("SUB:"))
            || super::kasus::zeitpraep::nomen_folgt_sperrt(ws, k + 3, nl.as_ref(), true)
        {
            continue;
        }
        let neu = gross_like(n.text, dativ);
        report_k(
            ctx,
            "OG-DE-KASUS-0024",
            n.start,
            n.end,
            vec![Replacement {
                value: neu.clone(),
                safety: EditSafety::SingleToken,
            }],
            vec![
                ev("conjunction", p.text),
                ev("anchor", n.text),
                ev("expected", &neu),
                ev("structure", "ein-paar-dativ-plural"),
            ],
            900,
        );
    }
}

/// Prüft einen Satz mit den Regeln des Pakets 17. Teilsätze in direkter Rede und Teilsätze ohne finites Verb (Auslassungssätze, die das Verb
/// des Vorsatzes fortführen, etwa ein Parallelsatz mit Dativobjekt ohne eigenes Verb) bleiben ohne Befund.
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
    if ctx.epoch == crate::rules::EPOCHE_1901 {
        return;
    }
    for part in sicht.parts.iter() {
        if part.rede {
            continue;
        }
        let ws = sicht.word_range(part);
        if !ws.iter().any(|w| w.any_finite()) {
            continue;
        }
        let rede = vec![false; ws.len()];
        plural_dativ_nomen(ctx, text, ws, &rede);
        a_pair(ctx, text, ws, &rede);
    }
}
