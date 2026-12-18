// W7-GrammatikEngine Paket 18 Teil A (A11): Reflexivpronomen in der Person des Subjekts, Erweiterung von OG-DE-KASUS-0016 (Version 2).
// Ein Verb, das nur reflexiv vorkommt (sich beeilen, bedanken, bewerben, verlieben, verspäten, erkälten, weigern, schämen), verlangt nach
// dem Subjektpronomen ich, du, wir, ihr das Reflexivpronomen derselben Person (mich, dich, uns, euch). Steht stattdessen ein anderes
// Personalpronomen im Akkusativ („Du beeilst mich“, „Wir bedanken mich“), ist das ein Fehler mit dem Reflexivpronomen als Ersatz.
// Befund nur, wenn der Teilsatz genau dieses eine lexikalische Verb hat, das Subjektpronomen im Teilsatz steht, das richtige Reflexivpronomen
// nirgends vorkommt und das falsche Pronomen nicht hinter einer Präposition steht („Ich verliebe mich in dich“ bleibt ohne Befund).
use super::p18a_praep::{certain_word, only_verb};
use crate::contract::{EditSafety, Replacement};
use crate::rules::words::{Wd, TB_PRP};
use crate::rules::{ev, Ctx};

const NUR_REFLEXIV: &[&str] = &[
    "beeilen",
    "bedanken",
    "bewerben",
    "verlieben",
    "verspäten",
    "erkälten",
    "weigern",
    "schämen",
];

/// Subjektpronomen der ersten oder zweiten Person unmittelbar vor „sich“ („wir sich unterhalten“) oder in der Inversion („haben wir sich“):
/// das Reflexivpronomen muss zur Person des Subjekts passen. Gilt für jedes Verb, weil die Stellung eindeutig ist.
fn sich_after_subjekt(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len().saturating_sub(1) {
        let (s, x) = (&ws[i], &ws[i + 1]);
        let expected = match s.lower().as_ref() {
            "ich" => "mich",
            "du" => "dich",
            "wir" => "uns",
            _ => continue,
        };
        if x.text != "sich" || !certain_word(s) || !certain_word(x) {
            continue;
        }
        // Nach dem Pronomen steht kein weiteres Subjektpronomen und kein Eigenname (Koordination).
        if i > 0 && matches!(ws[i - 1].text, "und" | "oder" | "sowie") {
            continue;
        }
        let repl = vec![Replacement {
            value: expected.to_string(),
            safety: EditSafety::SingleToken,
        }];
        crate::rules::families::verb_g3::report_k(
            ctx,
            "OG-DE-KASUS-0016",
            x.start,
            x.end,
            repl,
            vec![ev("subjekt", s.lower().as_ref()), ev("erwartet", expected)],
            900,
        );
        return;
    }
}

pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    if ctx.epoch == crate::rules::EPOCHE_1901 || ws.len() < 2 {
        return;
    }
    sich_after_subjekt(ctx, ws);
    if ws.len() < 3 {
        return;
    }
    let Some((total, _)) = only_verb(ws) else {
        return;
    };
    if !NUR_REFLEXIV.contains(&total.as_str()) {
        return;
    }
    // Das Subjektpronomen: ich, du, wir, ihr (kleingeschrieben oder am Teilsatzanfang), genau eines im Teilsatz.
    let subjekte: Vec<(usize, &str)> = ws
        .iter()
        .enumerate()
        .filter_map(|(i, w)| match w.lower().as_ref() {
            "ich" => Some((i, "mich")),
            "du" => Some((i, "dich")),
            "wir" => Some((i, "uns")),
            "ihr" if i == 0 || !ws[i - 1].first_upper() => Some((i, "euch")),
            _ => None,
        })
        .collect();
    let [(si, erwartet)] = subjekte.as_slice() else {
        return;
    };
    if ws
        .iter()
        .any(|w| w.lower() == *erwartet || w.lower() == "sich")
    {
        return;
    }
    for (i, w) in ws.iter().enumerate() {
        if i == *si
            || !certain_word(w)
            || !matches!(w.lower().as_ref(), "mich" | "dich" | "uns" | "euch" | "ihn")
        {
            continue;
        }
        if i > 0 && ws[i - 1].tb() & TB_PRP != 0 {
            continue;
        }
        let repl = vec![Replacement {
            value: (*erwartet).to_string(),
            safety: EditSafety::SingleToken,
        }];
        crate::rules::families::verb_g3::report_k(
            ctx,
            "OG-DE-KASUS-0016",
            w.start,
            w.end,
            repl,
            vec![
                ev("subjekt", ws[*si].lower().as_ref()),
                ev("erwartet", erwartet),
            ],
            900,
        );
        return;
    }
}
