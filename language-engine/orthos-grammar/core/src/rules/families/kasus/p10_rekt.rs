// W7-GrammatikEngine RK24-P10 (RK-DATIV): Rektion mit Dativ und Richtung, Katalog GRAM-G6-001 bis -006 und GRAM-G6-022.
// Neue Regeln (append-only, IDs ab KASUS-0050; Tabelle in rules/mod.rs, Erklärung in explain.mjs, Metadaten in rules-metadata.mjs):
//  OG-DE-KASUS-0050: Imperativ eines Dativverbs (hilf, danke, folge, begegne) am Satzanfang, danach mich/dich/ihn → mir/dir/ihm.
//  OG-DE-KASUS-0051: Partizip eines Dativverbs (geholfen, gedankt, gefolgt, begegnet; gefallen nur mit haben) direkt neben
//    mich/dich/ihn im Perfekt → mir/dir/ihm.
//  OG-DE-KASUS-0052: finites Dativverb am Ende eines Nebensatzes (Konjunktion davor) direkt nach mich/dich/ihn → mir/dir/ihm.
//  OG-DE-KASUS-0053: Richtungsverb schicken oder bringen mit Akkusativobjekt, danach Wechselpräposition und „der“/„einer“ mit
//    einem Nomen (feminin, Singular, ohne Adjektiv) → „die“/„eine“ (Richtung verlangt den Akkusativ).
// Befundart E (Konfidenz 900). Akkusativpronomen sie und es bleiben still (mehrdeutig mit dem Nominativ bzw. Dativ). Gehören bleibt
// außerhalb der Partizip- und Nebensatzregel (hören-Partizip „gehört“). Partikelverben (ab, hin, her …) bleiben still (Ortsangabe).
// Rede (Teilsätze mit direkter Rede) wird nicht geprüft; das entscheidet der Aufrufer in kasus::check.
use super::np::{self, Genus, Kasus};
use super::{is_adverb, sicher, verb_after_fin};
use crate::contract::{EditSafety, Replacement};
use crate::rules::words::{Wd, TB_PRP};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

pub(crate) const ID_0050: &str = "OG-DE-KASUS-0050";
pub(crate) const ID_0051: &str = "OG-DE-KASUS-0051";
pub(crate) const ID_0052: &str = "OG-DE-KASUS-0052";
pub(crate) const ID_0053: &str = "OG-DE-KASUS-0053";

/// Konfidenz (Tausendstel): geschlossenes Muster mit eindeutiger Akkusativform = certain.
const KONF_SICHER: u16 = 900;

/// Imperativformen der Dativverben (G6-001 bis -004).
const IMPERATIV: &[&str] = &["hilf", "danke", "folge", "begegne"];
/// Partizipien der Dativverben (G6-001 bis -004, -006).
const PARTIZIP: &[&str] = &["geholfen", "gedankt", "gefolgt", "begegnet", "gefallen"];
/// Hilfsverben des Perfekts mit haben (für gefallen, damit „lasse mich gefallen“ still bleibt).
const HABEN: &[&str] = &[
    "hat", "habe", "hast", "haben", "habt", "hatte", "hatten", "hätte", "hätten",
];
/// Finite Formen der Dativverben für die Verbendstellung im Nebensatz (G6-001 bis -004, -006).
const FINIT_DAT: &[&str] = &[
    "hilft",
    "helfe",
    "hilfst",
    "helft",
    "half",
    "dankt",
    "danke",
    "dankst",
    "dankte",
    "folgt",
    "folge",
    "folgst",
    "folgte",
    "begegnet",
    "begegne",
    "begegnest",
    "begegnete",
    "gefällt",
    "gefalle",
    "gefällst",
    "gefiel",
];
/// Unterordnende Konjunktionen, die eine Verbendstellung einleiten.
const UNTERORDNUNG: &[&str] = &[
    "wenn", "weil", "dass", "obwohl", "obgleich", "ob", "als", "während", "bevor", "nachdem",
    "damit", "falls", "sobald", "solange", "sofern", "sodass", "weshalb", "bis", "indem",
];
/// Richtungsverben mit Akkusativobjekt, die nur eine Richtung ausdrücken (G6-022); Lage-Lesarten gibt es dort nicht.
const RICHTUNG: &[&str] = &[
    "schickt", "schicke", "schickst", "schickte", "bringt", "bringe", "bringst", "brachte",
];
/// Wechselpräpositionen (G6-021, G6-022).
const WECHSEL: &[&str] = &[
    "an", "auf", "hinter", "in", "neben", "über", "unter", "vor", "zwischen",
];
/// Verbpartikeln: „legt … ab“ macht die Angabe zur Ortsangabe; dann kein Befund.
const PARTIKEL: &[&str] = &[
    "ab", "hin", "her", "weg", "zurück", "fest", "nieder", "hoch",
];

/// Akkusativpronomen mit eindeutiger Akkusativform und festem Dativ-Gegenstück.
fn akk_zu_dat(lw: &str) -> Option<&'static str> {
    match lw {
        "mich" => Some("mir"),
        "dich" => Some("dir"),
        "ihn" => Some("ihm"),
        _ => None,
    }
}

/// Zwischen den Wörtern `a` und `b` steht nur Leerraum (keine Satzzeichen, kein Wort).
fn only_whitespace(text: &str, a: u32, b: u32) -> bool {
    text.get(a as usize..b as usize)
        .is_some_and(|s| s.chars().all(char::is_whitespace))
}

/// Nach dem Wortende folgt (nach Leerraum) ein Satz- oder Teilsatzzeichen, oder der Text endet.
fn satzende_after(text: &str, end: u32) -> bool {
    match text
        .get(end as usize..)
        .unwrap_or("")
        .trim_start()
        .chars()
        .next()
    {
        None => true,
        Some(c) => matches!(c, '.' | '!' | '?' | ',' | ';' | ':'),
    }
}

/// Wortindex `k` beginnt einen Satz oder Teilsatz: Anfang der Liste oder Satz- bzw. Teilsatzzeichen davor.
fn satzanfang(text: &str, ws: &[Wd], k: usize) -> bool {
    if k == 0 {
        return true;
    }
    let between = text
        .get(ws[k - 1].end as usize..ws[k].start as usize)
        .unwrap_or("");
    between
        .chars()
        .any(|c| matches!(c, '.' | '!' | '?' | ':' | ';' | ','))
}

/// Wort mit Präpositionslesart.
fn praep_lesart(w: &Wd) -> bool {
    w.tb() & TB_PRP != 0
}

/// Im Teilsatz ab Index `k` steht ein Verbpartikel (reine Partikellesart oder PARTIKEL).
fn partikel_ab(ws: &[Wd], k: usize) -> bool {
    ws.get(k..).is_some_and(|r| {
        r.iter().any(|x| {
            PARTIKEL.contains(&x.lower().as_ref())
                || (x.an.iter().any(|a| a.tag.starts_with("ZUS")) && !praep_lesart(x))
        })
    })
}

/// Befund mit einem Ersatzwort am Wortbereich [start, end).
fn report(
    ctx: &mut Ctx,
    regel: u16,
    start: u32,
    end: u32,
    replacement: &str,
    verweis: (u32, u32),
    evidence: Vec<(String, String)>,
) {
    ctx.push(Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: vec![verweis],
        repl: vec![Replacement {
            value: replacement.to_string(),
            safety: EditSafety::SingleToken,
        }],
        konfidenz: KONF_SICHER,
        evidence,
    });
}

/// OG-DE-KASUS-0050: Imperativ eines Dativverbs am Satz- bzw. Teilsatzanfang, danach ein Akkusativpronomen (hilf mich → hilf mir).
fn imperativ(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0050) else {
        return;
    };
    for k in 0..ws.len().saturating_sub(1) {
        let verb = &ws[k];
        let lv = verb.lower();
        if !IMPERATIV.contains(&lv.as_ref()) || !satzanfang(ctx.text, ws, k) {
            continue;
        }
        let obj = &ws[k + 1];
        let lo = obj.lower();
        let Some(dat) = akk_zu_dat(lo.as_ref()) else {
            continue;
        };
        if !only_whitespace(ctx.text, verb.end, obj.start) {
            continue;
        }
        report(
            ctx,
            regel,
            obj.start,
            obj.end,
            dat,
            (verb.start, verb.end),
            vec![
                ev("verb", lv.as_ref()),
                ev("anchor", obj.text),
                ev("expected", dat),
                ev("structure", "dativverb-imperativ"),
            ],
        );
    }
}

/// OG-DE-KASUS-0051: Akkusativpronomen vor dem Partizip eines Dativverbs, auch mit bis zu zwei Adverbien dazwischen
/// (hat ihn geholfen → hat ihm geholfen; hat ihn gestern geholfen → hat ihm gestern geholfen).
fn partizip(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0051) else {
        return;
    };
    for k in 0..ws.len().saturating_sub(1) {
        let pron = &ws[k];
        let lpr = pron.lower();
        let Some(dat) = akk_zu_dat(lpr.as_ref()) else {
            continue;
        };
        // Zwischen Pronomen und Partizip nur Adverbien (bis zu zwei Wörter); der Rest des Satzes bleibt unberührt.
        for j in (k + 1)..ws.len().min(k + 4) {
            let part = &ws[j];
            let lpa = part.lower();
            if !PARTIZIP.contains(&lpa.as_ref()) {
                if !is_adverb(part) {
                    break;
                }
                continue;
            }
            if j == k + 1 && !only_whitespace(ctx.text, pron.end, part.start) {
                break;
            }
            if &*lpa == "gefallen" && !(k >= 1 && HABEN.contains(&ws[k - 1].lower().as_ref())) {
                break;
            }
            report(
                ctx,
                regel,
                pron.start,
                pron.end,
                dat,
                (part.start, part.end),
                vec![
                    ev("verb", lpa.as_ref()),
                    ev("anchor", pron.text),
                    ev("expected", dat),
                    ev("structure", "dativverb-partizip"),
                ],
            );
            break;
        }
    }
}

/// OG-DE-KASUS-0052: finites Dativverb am Nebensatzende, davor ein Akkusativpronomen (dass er ihn hilft → dass er ihm hilft).
fn nebensatz(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0052) else {
        return;
    };
    for k in 1..ws.len().saturating_sub(1) {
        let pron = &ws[k];
        let verb = &ws[k + 1];
        let lpr = pron.lower();
        let Some(dat) = akk_zu_dat(lpr.as_ref()) else {
            continue;
        };
        let lv = verb.lower();
        if !FINIT_DAT.contains(&lv.as_ref()) || !verb.any_finite() || !sicher(pron) || !sicher(verb)
        {
            continue;
        }
        if !only_whitespace(ctx.text, pron.end, verb.start)
            || k + 2 < ws.len()
            || !satzende_after(ctx.text, verb.end)
        {
            continue;
        }
        if !ws[..k]
            .iter()
            .any(|w| UNTERORDNUNG.contains(&w.lower().as_ref()))
        {
            continue;
        }
        report(
            ctx,
            regel,
            pron.start,
            pron.end,
            dat,
            (verb.start, verb.end),
            vec![
                ev("verb", lv.as_ref()),
                ev("anchor", pron.text),
                ev("expected", dat),
                ev("structure", "dativverb-nebensatz"),
            ],
        );
    }
}

/// OG-DE-KASUS-0053: Richtungsverb mit Akkusativobjekt, danach Wechselpräposition und feminines „der/einer“ + Nomen (Ort statt Ziel).
fn direction(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0053) else {
        return;
    };
    for k in 0..ws.len() {
        let verb = &ws[k];
        let lv = verb.lower();
        if !RICHTUNG.contains(&lv.as_ref())
            || !verb.any_finite()
            || !sicher(verb)
            || partikel_ab(ws, k)
        {
            continue;
        }
        let Some(obj) = np::np_at(ws, k + 1) else {
            continue;
        };
        if obj.start != k + 1 || np::time_adverbial(ws, &obj) {
            continue;
        }
        let ls_obj = np::lesarten(ws, &obj);
        if !ls_obj.iter().any(|l| l.kasus == Kasus::Akk)
            || !ls_obj
                .iter()
                .all(|l| matches!(l.kasus, Kasus::Akk | Kasus::Nom))
        {
            continue;
        }
        let Some(prep) = ws.get(obj.end) else {
            continue;
        };
        let lp = prep.lower();
        if !sicher(prep) || !praep_lesart(prep) || !WECHSEL.contains(&lp.as_ref()) {
            continue;
        }
        let Some(det) = ws.get(obj.end + 1) else {
            continue;
        };
        let ld = det.lower();
        let new = match ld.as_ref() {
            "der" => "die",
            "einer" => "eine",
            _ => continue,
        };
        let Some(place) = np::np_at(ws, obj.end + 1) else {
            continue;
        };
        if place.pron
            || place.start != obj.end + 1
            || place.end != place.start + 2
            || verb_after_fin(ws, place.end)
        {
            continue;
        }
        let ls = np::lesarten(ws, &place);
        // Feminines Singular mit Dativ (Genitivlesart neben dem Dativ ist nach „in“ und „auf“ ausgeschlossen).
        if ls.is_empty()
            || !ls.iter().any(|l| l.kasus == Kasus::Dat)
            || ls.iter().any(|l| {
                !matches!(l.kasus, Kasus::Dat | Kasus::Gen)
                    || l.plural
                    || l.genus != Some(Genus::Fem)
            })
        {
            continue;
        }
        report(
            ctx,
            regel,
            det.start,
            det.end,
            new,
            (verb.start, verb.end),
            vec![
                ev("verb", lv.as_ref()),
                ev("conjunction", prep.text),
                ev("anchor", det.text),
                ev("expected", new),
                ev("structure", "richtung-ort-statt-ziel"),
            ],
        );
    }
}

/// Familie KASUS, RK24-P10: Dativverben (Imperativ, Partizip, Nebensatz) und Richtung nach schicken oder bringen.
pub fn pruefe(ctx: &mut Ctx, ws: &[Wd]) {
    imperativ(ctx, ws);
    partizip(ctx, ws);
    nebensatz(ctx, ws);
    direction(ctx, ws);
}
