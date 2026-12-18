// W7-GrammatikEngine: Regel OG-DE-VERB-0004 (Partizip statt Ersatzinfinitiv bei „lassen“), vorbehaltlich C0.
// Nur „lassen“ (Glossar 08.26): „er hat den Arzt kommen gelassen“ → „kommen lassen“. Bei sehen, hören, fühlen und helfen sind
// Partizip und Infinitiv gebräuchlich („hat ihn kommen sehen/gesehen“); dort gibt es deshalb keinen Befund.
// Muster: die Verbgruppe des Teilsatzes besteht aus genau drei Verben: ein finites Hilfsverb haben, ein kleingeschriebener
// Infinitiv und das Partizip „gelassen“ (Verbalreading, auch VER:MOD:PA2), das direkt auf den Infinitiv folgt. Vor oder nach
// der Gruppe steht das Hilfsverb (Hauptsatz oder Nebensatz mit Endstellung). Ein Vollverb „lassen“ mit Akkusativ oder
// Adjektiv davor („hat ihn in Ruhe gelassen“, „hat die Tür offen gelassen“) ist kein Befund.
// Normbezug: Q-G02 DEUGRA S. 45 (lassen als Partizip II „hat gelassen“). Der Ersatzinfinitiv selbst ist im lokalen Auszug nicht
// belegt (Konsultation K10). Deshalb nur „likely“ (Konfidenz 850). Die Bestandsregel DB-DE-GRAMMAR-0021 (kb-rules.mjs Z. 20)
// deckt nur Modalverben ab; eine Überschneidung gibt es nicht, weil „lassen“ dort nicht vorkommt.
use crate::contract::{EditSafety, Kind, Lexicon, Replacement};
use crate::rules::lists::has;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, EPOCHE_1901, NO_INSERTION};

pub(crate) const ID_VERB_0004: &str = "OG-DE-VERB-0004";

/// Partizip II von „lassen“, als Vollverb- oder Modalreading der Lexik.
fn ist_partizip_lassen(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        (a.tag.starts_with("VER:PA2") || a.tag.starts_with("VER:MOD:PA2")) && &*a.lemma == "lassen"
    })
}

/// Kleingeschriebener Infinitiv: mindestens eine Infinitivlesart, keine Nomen- oder Adjektivlesart als Ersatz.
fn is_infinitiv(w: &Wd) -> bool {
    !w.first_upper()
        && !w.declared
        && !w.truncated
        && w.an.iter().any(|a| a.tag.starts_with("VER:INF"))
}

/// Finites Hilfsverb haben (alle finiten Lesarten des Wortes).
fn finites_haben(w: &Wd) -> bool {
    let finit: Vec<_> =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .collect();
    !finit.is_empty() && finit.iter().all(|a| &*a.lemma == "haben")
}

/// Befundpfad OG-DE-VERB-0004 je Teilsatz. Komplexität: O(w * w) im ungünstigsten Fall (Verbliste je Position).
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_VERB_0004) else {
        return;
    };
    for g in 1..ws.len() {
        let (Some(inf), Some(pii)) = (ws.get(g - 1), ws.get(g)) else {
            continue;
        };
        if pii.text != "gelassen" || !ist_partizip_lassen(pii) || !is_infinitiv(inf) {
            continue;
        }
        // Die Verbgruppe besteht aus genau drei Verben: Infinitiv, „gelassen“ und das Hilfsverb.
        let verben: Vec<usize> = ws
            .iter()
            .enumerate()
            .filter(|(_, w)| super::verbish(w))
            .map(|(j, _)| j)
            .collect();
        if verben.len() != 3 || !verben.contains(&(g - 1)) || !verben.contains(&g) {
            continue;
        }
        let Some(&hilf_idx) = verben.iter().find(|&&j| j != g - 1 && j != g) else {
            continue;
        };
        let Some(hilf) = ws.get(hilf_idx) else {
            continue;
        };
        if !finites_haben(hilf) {
            continue;
        }
        // GLP4-016 (Entscheidung 2, Option): Duden-Konsultation K-01 nennt den Ersatzinfinitiv „hat … lassen“ und das Partizip nur
        // als seltenere Variante „(seltener:) gelassen“. Befundart Option, keine automatische Ersetzung.
        let repl = vec![Replacement {
            value: "lassen".to_string(),
            safety: EditSafety::SuggestOnly,
        }];
        let evidence = vec![
            ev("verb", pii.text),
            ev("verb2", inf.text),
            ev("expected", "lassen"),
            ev("structure", "ersatzinfinitiv"),
        ];
        // GL2C-002 (Entscheidung GLP4-016): Konfidenz 850 bleibt unverändert; die Befundart ist Option.
        ctx.push_with_kind(
            Finding {
                rule: regel,
                start: pii.start,
                end: pii.end,
                insertion: NO_INSERTION,
                related: vec![(inf.start, inf.end)],
                repl,
                konfidenz: 850,
                evidence,
            },
            Kind::Option,
        );
    }
}

// GL-2c (Glossar 08.26, G24): OG-DE-VERB-0006, Ersatzinfinitiv nach Modalverb des Kernbestands. Das finite haben steht vor einer
// Verbgruppe aus Partizip II des Vollverbs und Modalverb-Infinitiv; das Partizip wird durch den Infinitiv ersetzt
// („Er hat nicht gegangen können.“ → „Er hat nicht gehen können.“). Beleg: grammis systematische-grammatik/1615 (Kernmodale und
// brauchen nehmen im Perfekt bei abhängigem Infinitiv den reinen Infinitiv; Konsultation G2C-K01). Gruppen aus mehr oder weniger
// als drei Verbwörtern bleiben unberührt. Komplexität je Teilsatz: O(w) plus eine Synthese je Partizip.
pub(crate) const ID_VERB_0006: &str = "OG-DE-VERB-0006";

/// Modalverben des Kernbestands (grammis 1615).
const MODALVERBEN_KERN: &[&str] = &["dürfen", "können", "mögen", "müssen", "sollen", "wollen"];

/// Modalverb im Infinitiv (kleingeschrieben; Infinitivlesart mit gleicher Grundform, auch VER:MOD:INF).
fn is_modal_infinitiv(w: &Wd) -> bool {
    !w.declared
        && !w.truncated
        && !w.elided
        && !w.first_upper()
        && has(MODALVERBEN_KERN, w.text)
        && w.an
            .iter()
            .any(|a| tags::ver_inf(&a.tag) && &*a.lemma == w.text)
}

/// Infinitiv eines Vollverbs zu einem Partizip II (kein Modal-, Hilfsverb). Liefert die Infinitivform, wenn die Lexik genau eine liefert.
fn vollverb_infinitiv(lex: &dyn Lexicon, w: &Wd) -> Option<String> {
    if w.declared || w.truncated || w.elided || w.first_upper() {
        return None;
    }
    let mut forms: Vec<String> = Vec::new();
    for a in w.an.iter().filter(|a| a.tag.starts_with("VER:PA2")) {
        if has(MODALVERBEN_KERN, &a.lemma) || matches!(&*a.lemma, "haben" | "sein" | "werden") {
            continue;
        }
        let Some(class) = a.tag.strip_prefix("VER:PA2") else {
            continue;
        };
        for form in lex.synthesize(&a.lemma, &format!("VER:INF{class}")) {
            if form != w.text
                && !forms.contains(&form)
                && form.chars().next().is_some_and(char::is_lowercase)
            {
                forms.push(form);
            }
        }
    }
    match forms.as_slice() {
        [einzig] => Some(einzig.clone()),
        _ => None,
    }
}

/// Befundpfad OG-DE-VERB-0006 je Teilsatz (GL-2c). Genau drei Verbwörter in dieser Reihenfolge: finites haben, Partizip II des
/// Vollverbs, Modalverb-Infinitiv direkt danach und am Ende der Verbgruppe.
pub fn check_modal(ctx: &mut Ctx, ws: &[Wd]) {
    // GL2C-003 (Entscheidung der technischen Leitung, GLP4-018): Die Schreibung 1996 gilt wie modern (Fehler). In der Schreibung 1901
    // zeigt die Regel einen neutralen Hinweis auf die heutige Norm statt zu schweigen, weil historische Texte Partizipformen zeigen.
    let Some(regel) = rule_index(ID_VERB_0006) else {
        return;
    };
    let verben: Vec<usize> = ws
        .iter()
        .enumerate()
        .filter(|(_, w)| super::verbish(w))
        .map(|(j, _)| j)
        .collect();
    let (h, p, m) = match verben.as_slice() {
        [h, p, m] => (*h, *p, *m),
        _ => return,
    };
    let (Some(hilf), Some(part), Some(modal)) = (ws.get(h), ws.get(p), ws.get(m)) else {
        return;
    };
    if m != p + 1 || !finites_haben(hilf) || !is_modal_infinitiv(modal) {
        return;
    }
    // Mehrdeutig: die Form ist zugleich Infinitiv (z. B. „gefallen“, „erschlagen“, „verlassen“). Dann bleibt die Regel stumm.
    if part.an.iter().any(|a| tags::ver_inf(&a.tag)) {
        return;
    }
    let Some(inf) = vollverb_infinitiv(ctx.lex, part) else {
        return;
    };
    let evidence = vec![
        ev("verb", part.text),
        ev("expected", &inf),
        ev("verb2", modal.text),
        ev("structure", "ersatzinfinitiv_modal"),
    ];
    // GLP4-018: Epoche 1901 als Hinweis (SuggestOnly, keine automatische Ersetzung); Epochen modern und 1996 als Fehler.
    let (kind, safety) = if ctx.epoch == EPOCHE_1901 {
        (Kind::Hint, EditSafety::SuggestOnly)
    } else {
        (Kind::Error, EditSafety::SingleToken)
    };
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start: part.start,
            end: part.end,
            insertion: NO_INSERTION,
            related: vec![(modal.start, modal.end)],
            repl: vec![Replacement { value: inf, safety }],
            konfidenz: 900,
            evidence,
        },
        kind,
    );
}

/// Finite Hilfsverben haben oder werden (alle finiten Lesarten des Wortes).
fn finites_hilfsverb(w: &Wd) -> bool {
    let finit: Vec<_> =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .collect();
    !finit.is_empty()
        && finit
            .iter()
            .all(|a| matches!(&*a.lemma, "haben" | "werden"))
}

// RA (GL2C-004 Dreiverbgruppe, Fachurteil G27, Recall-Ausbau): Verbgruppe aus Infinitiv, Modalinfinitiv und finitem haben oder
// werden am Ende des Teilsatzes. Die Stellung ist falsch: das finite Hilfsverb steht vor den Infinitiven („dass er das Buch hat
// lesen müssen“). Gegenfälle: „dass er das Buch hat lesen müssen“ (Finitum vorn) und „dass er es gelesen haben muss“ (Partizip
// II, Finitum am Ende). Grundlage: grammis 4473 (Verbletztstellung, Asterisk bei der Dreiverbgruppe), Konsultation G2C-K02.
/// Befundpfad OG-DE-VERB-0006 für die Dreiverbgruppe je Teilsatz: genau drei Verbwörter, unmittelbar aufeinander, am Ende.
pub fn pruefe_dreiverb(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_VERB_0006) else {
        return;
    };
    // Das erste Wort (Subjunktor wie „weil“, das auch eine Imperativlesart „weilen“ trägt) zählt nicht zur Verbgruppe.
    let verben: Vec<usize> = ws
        .iter()
        .enumerate()
        .filter(|(j, w)| *j > 0 && super::verbish(w))
        .map(|(j, _)| j)
        .collect();
    let (i0, i1, i2) = match verben.as_slice() {
        [a, b, c] => (*a, *b, *c),
        _ => return,
    };
    if i1 != i0 + 1 || i2 != i1 + 1 || i2 + 1 != ws.len() {
        return;
    }
    let (Some(inf), Some(modal), Some(fin)) = (ws.get(i0), ws.get(i1), ws.get(i2)) else {
        return;
    };
    if !is_infinitiv(inf) || !is_modal_infinitiv(modal) || !finites_hilfsverb(fin) {
        return;
    }
    let value = format!("{} {} {}", fin.text, inf.text, modal.text);
    let evidence = vec![
        ev("verb", inf.text),
        ev("verb2", modal.text),
        ev("expected", &value),
        ev("structure", "dreiverbgruppe"),
    ];
    ctx.push(Finding {
        rule: regel,
        start: inf.start,
        end: fin.end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value,
            safety: EditSafety::MultiToken,
        }],
        konfidenz: 900,
        evidence,
    });
}

// RA (GL2C-003, brauchen; Fachurteil G27): Ersatzinfinitiv bei brauchen. „Er hat nicht zu kommen gebraucht“ → „Er hat nicht zu
// kommen brauchen“: nach haben mit zu-Infinitiv steht der Ersatzinfinitiv brauchen, nicht das Partizip. Schreibung modern und 1996:
// Fehler. In der Schreibung 1901 ein Hinweis auf die heutige Norm (wie GL2C-003). Gegenfälle: „Er hat das Buch gebraucht“ (kein zu-
// Infinitiv), „Er hat nicht zu kommen brauchen“ (schon Ersatzinfinitiv).
/// Befundpfad OG-DE-VERB-0006 für brauchen: Teilsatzende „… haben [nicht] zu INF gebraucht“.
pub fn pruefe_brauchen(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_VERB_0006) else {
        return;
    };
    let Some(p) = ws.len().checked_sub(1) else {
        return;
    };
    if p < 3 {
        return;
    }
    let (Some(part), Some(inf), Some(zu)) = (ws.get(p), ws.get(p - 1), ws.get(p - 2)) else {
        return;
    };
    if part.declared
        || part.truncated
        || part.elided
        || !part
            .an
            .iter()
            .any(|a| a.tag.starts_with("VER:PA2") && &*a.lemma == "brauchen")
    {
        return;
    }
    if !is_infinitiv(inf) || zu.declared || zu.text != "zu" {
        return;
    }
    let mut j = p - 3;
    if ws.get(j).is_some_and(|w| tags::negation(&w.lower())) {
        if j == 0 {
            return;
        }
        j -= 1;
    }
    let Some(hilf) = ws.get(j) else { return };
    if !finites_haben(hilf) {
        return;
    }
    let evidence = vec![
        ev("verb", part.text),
        ev("expected", "brauchen"),
        ev("verb2", inf.text),
        ev("structure", "ersatzinfinitiv_brauchen"),
    ];
    // RP-K (Fachurteil G27, Duden „hat nicht kommen brauchen/gebraucht“): Beide Formen sind zulässig, deshalb nur Option mit
    // Vorschlag ohne automatische Ersetzung, in allen Schreibungen (vorher Fehler in modern und 1996).
    let (art, safety) = (Kind::Option, EditSafety::SuggestOnly);
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start: part.start,
            end: part.end,
            insertion: NO_INSERTION,
            related: vec![(inf.start, inf.end)],
            repl: vec![Replacement {
                value: "brauchen".to_string(),
                safety,
            }],
            konfidenz: 900,
            evidence,
        },
        art,
    );
}
