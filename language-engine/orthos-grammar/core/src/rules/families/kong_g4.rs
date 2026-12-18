// W7-GrammatikEngine B-G3 (Katalog G4, Subjekt-Prädikat-Kongruenz; vorbehaltlich C0, G24/G26/G27/G34): neue Kongruenzregeln.
// OG-DE-KONGRUENZ-0021 (RK-G4-009): „man“ verlangt die 3. Person Singular (auch der Infinitiv nach „man“ ist falsch).
// OG-DE-KONGRUENZ-0022 (RK-G4-010): Platzhalter „es“ am Satzanfang, danach Verb im Singular und ein Plural-Nomen als Subjekt.
// OG-DE-KONGRUENZ-0023 (RK-G4-012): Subjektsatz (dass/ob) vor einem Plural-Verb mit Objektpronomen („freuen mich“).
// OG-DE-KONGRUENZ-0024 (RK-G4-016): Relativsatz mit „die/der/das“ und Verb, dessen Numerus nicht zum Bezugsnomen passt.
// Entscheidung über Lesartenmengen: Fehler nur, wenn keine Lesart des Verbs zur Lesart des Bezugs passt (G26-Prinzip,
// eigene Auswertung je Stelle; der volle Konsistenzlöser prüft nur Subjekte vor dem Verb, siehe BERICHT Abweichung).
// Gegenfälle: Quantoren mit Singular, Gesamtbegriffe, Verbalkomplexe mit weiterem Partizip oder Infinitiv, Relativa mit
// Pronomen als Bezug (ich, du, wir), Subjektsätze ohne Objektpronomen, Verben ohne Plural-Lesart.
use super::super::sicht::{SatzView, ViewCell};
use super::super::words::{An, Wd};
use super::super::Ctx;
use super::p19a_fw::{genitive_head, genitive_head_noun, rel_form};
use super::verb_g3::{next_zeichen, only_verbal, replacement, report, synth_target};
use crate::contract::{Segmentation, Sentence};
use crate::rules::tags;

/// Quantoren und Zahlwörter, die im Plural mit dem Substantiv stehen (OG-DE-KONGRUENZ-0022).
const QUANTOREN: &[&str] = &[
    "acht", "alle", "drei", "einige", "etliche", "fünf", "manche", "mehrere", "neun", "sechs",
    "sieben", "vier", "viele", "wenige", "zehn", "zwei",
];

/// Verben des Platzhalters „es“ mit Plural-Subjekt danach (OG-DE-KONGRUENZ-0022); „geben“ und „scheinen“ entfallen.
const PLATZHALTER_VERBEN: &[&str] = &["bleiben", "fehlen", "herrschen", "kommen", "sein"];

/// Zeitangaben und Maßangaben im Plural: sie sind keine Subjekte des Platzhalter-„es“.
const ZEITNOMEN: &[&str] = &[
    "jahre", "jahren", "minuten", "monate", "meter", "mal", "pfund", "stunden", "tage", "tagen",
    "uhr", "wochen",
];

/// Personalpronomen, die unmittelbar nach dem Verb eines Hauptsatzes stehen (Subjekt), kein Relativsatz.
const PERSONALPRONOMEN: &[&str] = &["du", "er", "es", "ich", "ihr", "man", "sie", "wir"];

/// Verben, die als Subjektsatz-Prädikat im Plural mit Objektpronomen auftreten (OG-DE-KONGRUENZ-0023).
const SUBJEKTSATZ_VERBEN: &[&str] = &[
    "ärgern",
    "beruhigen",
    "betrüben",
    "enttäuschen",
    "freuen",
    "gefallen",
    "interessieren",
    "stören",
    "überraschen",
    "wundern",
];

/// Objektpronomen, die auf ein Subjektsatzprädikat folgen.
const OBJEKTPRONOMEN: &[&str] = &["dich", "dir", "euch", "mich", "mir", "uns"];

/// Das Verb eines Relativsatzes ist von keinem Pronomen und keinem weiteren Verb gefolgt (sonst ist „die“ ein Demonstrativum
/// eines Hauptsatzes), und im Satz folgt nach dem Verb ein Komma vor dem Satzende.
fn is_relativ_end(ws: &[Wd], vi: usize, text: &str) -> bool {
    let Some(v) = ws.get(vi) else { return false };
    if let Some(sequence) = ws.get(vi + 1).filter(|folge| {
        !text
            .get(v.end as usize..folge.start as usize)
            .unwrap_or("")
            .contains(',')
    }) {
        let f = sequence.lower();
        if PERSONALPRONOMEN.contains(&&*f)
            || sequence.an.iter().any(|a| {
                a.tag.starts_with("VER:")
                    || a.tag.starts_with("ADV")
                    || a.tag.starts_with("KON")
                    || a.tag.starts_with("PRO")
            })
            || f == "zu"
        {
            return false;
        }
    }
    let rest = text.get(v.end as usize..).unwrap_or("");
    let ende = rest.find(['.', '!', '?']).unwrap_or(rest.len());
    rest[..ende].contains(',')
}

/// Numerus eines Nomens aus allen Substantivlesarten, nur wenn sie einheitlich sind (SIN oder PLU).
fn nomen_numerus(w: &Wd) -> Option<&'static str> {
    let subs: Vec<&An> = w.an.iter().filter(|a| a.tag.starts_with("SUB:")).collect();
    if subs.is_empty() {
        return None;
    }
    let sin = subs.iter().any(|a| a.tag.split(':').nth(2) == Some("SIN"));
    let plu = subs.iter().any(|a| a.tag.split(':').nth(2) == Some("PLU"));
    match (sin, plu) {
        (true, false) => Some("SIN"),
        (false, true) => Some("PLU"),
        _ => None,
    }
}

/// Prüft einen Satz mit den Kongruenzregeln G4 (Teilsätze; direkte Rede nur bei „man“ und Relativsätzen).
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
    for (ti, part) in sicht.parts.iter().enumerate() {
        let ws = sicht.word_range(part);
        if ws.is_empty() {
            continue;
        }
        if part.rede {
            continue;
        }
        es_platzhalter(ctx, ws, ti == 0);
    }
    let text = ctx.text;
    relativsatz(ctx, sicht, text);
    subjektsatz(ctx, sicht, text);
    man_verb(ctx, &sicht.worte);
}

/// Der Satz enthält direkte Rede (dann entfallen die satzweiten Regeln; Mundart und Figurensprache bleiben stumm).
fn satz_with_rede(sicht: &SatzView<'_>) -> bool {
    sicht.parts.iter().any(|t| t.rede)
}

/// OG-DE-KONGRUENZ-0021: „man gehst“, „man gehen“ → 3. Person Singular.
fn man_verb(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(1) {
        let m = &ws[k];
        if m.declared || m.truncated || m.elided || m.number || m.lower() != "man" {
            continue;
        }
        let v = &ws[k + 1];
        if v.declared || v.first_upper() || v.elided || v.number || !only_verbal(v) {
            continue;
        }
        let finit: Vec<&An> =
            v.an.iter()
                .filter(|a| tags::finite(&a.tag).is_some())
                .collect();
        // Die Form ist zugleich der Infinitiv (zwingen, haben): dann gilt sie nur, wenn „man“ der einzige Verbträger ist, ohne
        // Komma nach dem Verb und ohne weiteres Verb danach (sonst verbfinale Infinitivgruppe wie „man zwingen können“).
        if finit.iter().any(|a| *a.lemma == *v.text) {
            let finit_before = ws[..k]
                .iter()
                .any(|w| w.an.iter().any(|a| tags::finite(&a.tag).is_some()));
            let verb_afterwards = ws
                .get(k + 2)
                .is_some_and(|f| f.an.iter().any(|a| a.tag.starts_with("VER:")));
            if finit_before || verb_afterwards || next_zeichen(ctx.text, v.end) == Some(',') {
                continue;
            }
        }
        if !finit.is_empty() {
            // Alle finiten Lesarten müssen von der 3. Person Singular abweichen; eine passende Lesart genügt zur Entwarnung.
            let wrong = finit.iter().all(|a| {
                tags::finite(&a.tag).is_some_and(|f| {
                    (f.person != b'3' || f.number != "SIN")
                        && !(f.person == b'1' && f.number == "SIN")
                })
            });
            if !wrong {
                continue;
            }
            let Some((a, f)) = finit.iter().find_map(|a| {
                tags::finite(&a.tag)
                    .filter(|f| f.tense == "PRÄ" || f.tense == "PRT")
                    .map(|f| (a, f))
            }) else {
                continue;
            };
            let Some(form) = synth_target(ctx.lex, &a.lemma, &a.tag, "3", "SIN", f.tense) else {
                continue;
            };
            report(
                ctx,
                "OG-DE-KONGRUENZ-0021",
                v.start,
                v.end,
                replacement(form.clone()),
                vec![
                    ev_pair("pronoun", "man"),
                    ev_pair("verb", v.text),
                    ev_pair("expected", &form),
                ],
            );
        }
    }
}

/// OG-DE-KONGRUENZ-0022: „Es kam viele Gäste“ → Plural des Verbs, wenn der Quantor und das Nomen im Plural stehen.
fn es_platzhalter(ctx: &mut Ctx, ws: &[Wd], satzanfang: bool) {
    if !satzanfang || ws.len() < 4 {
        return;
    }
    let (e, v, q, n) = (&ws[0], &ws[1], &ws[2], &ws[3]);
    if e.declared || e.lower() != "es" || v.declared || v.first_upper() || !only_verbal(v) {
        return;
    }
    let finit: Vec<&An> =
        v.an.iter()
            .filter(|a| {
                tags::finite(&a.tag).is_some_and(|f| {
                    f.person == b'3' && f.number == "SIN" && (f.tense == "PRÄ" || f.tense == "PRT")
                })
            })
            .collect();
    let Some(a) = finit.first() else { return };
    if !PLATZHALTER_VERBEN.contains(&a.lemma.as_ref()) {
        return;
    }
    if q.declared || !QUANTOREN.contains(&&*q.lower()) || n.declared || !n.first_upper() {
        return;
    }
    // Das Substantiv muss einen Plural-Nominativ tragen; danach folgt kein weiteres Verb (kein Verbalkomplex).
    if ZEITNOMEN.contains(&&*n.lower()) || !n.an.iter().any(|x| x.tag.starts_with("SUB:NOM:PLU")) {
        return;
    }
    if ws[4..]
        .iter()
        .any(|w| w.an.iter().any(|x| x.tag.starts_with("VER:")))
    {
        return;
    }
    let Some(f) = tags::finite(&a.tag) else {
        return;
    };
    let Some(form) = synth_target(ctx.lex, &a.lemma, &a.tag, "3", "PLU", f.tense) else {
        return;
    };
    report(
        ctx,
        "OG-DE-KONGRUENZ-0022",
        v.start,
        v.end,
        replacement(form.clone()),
        vec![
            ev_pair("verb", v.text),
            ev_pair("noun", n.text),
            ev_pair("expected", &form),
        ],
    );
}

/// F12 (rule version 2; grammis, Systematische Grammatik, "Relativ-Elemente"): behind a group with a genitive attribute the relative clause
/// can belong to the head of the group („Jede der Frauen, die klagte“, „Die Mutter der Kinder, die weinte“). `noun`: index of the noun
/// before the comma, `relative`: the relative form, `third`: the readings of the verb in the third person.
fn head_licenses(ws: &[Wd], noun: usize, relative: &str, third: &[&An]) -> bool {
    genitive_head(ws, noun)
        .into_iter()
        .chain(genitive_head_noun(ws, noun))
        .any(|(gender, plural)| {
            let number = if plural { "PLU" } else { "SIN" };
            rel_form(gender, plural) == relative
                && third
                    .iter()
                    .any(|a| tags::finite(&a.tag).is_some_and(|f| f.number == number))
        })
}

/// OG-DE-KONGRUENZ-0024: „die Frau, die kommen“ → Verb im Numerus des Bezugsnomens (Relativsatz mit Komma).
fn relativsatz(ctx: &mut Ctx, sicht: &SatzView<'_>, text: &str) {
    if satz_with_rede(sicht) {
        return;
    }
    let ws = &sicht.worte;
    for k in 0..ws.len().saturating_sub(2) {
        // Vorfilter (Laufzeit): zuerst das Relativpronomen, dann das Komma, erst danach das Numerus des Bezugsnomens.
        let r = &ws[k + 1];
        if !matches!(r.lower().as_ref(), "die" | "der" | "das") || r.declared || r.first_upper() {
            continue;
        }
        let n = &ws[k];
        if n.declared || n.elided || !n.first_upper() {
            continue;
        }
        if next_zeichen(text, n.end) != Some(',') {
            continue;
        }
        let Some(num) = nomen_numerus(n) else {
            continue;
        };
        let v = &ws[k + 2];
        if v.declared || v.first_upper() || v.elided || !only_verbal(v) {
            continue;
        }
        // „der“ und „das“ verlangen einen Singular-Bezug; ein Relativsatz endet mit Komma und ohne Pronomen oder Verb danach.
        // Kopula und Hilfsverben (das sind, die haben) sind keine Relativsätze; die Pronomen-, Adverb- und Konjunktionsfolge auch nicht.
        if v.an
            .iter()
            .any(|a| matches!(a.lemma.as_ref(), "sein" | "haben" | "werden"))
        {
            continue;
        }
        if r.lower() != "die" && num != "SIN" {
            continue;
        }
        if !is_relativ_end(ws, k + 2, text) {
            continue;
        }
        let third: Vec<&An> =
            v.an.iter()
                .filter(|a| {
                    tags::finite(&a.tag)
                        .is_some_and(|f| f.person == b'3' && (f.tense == "PRÄ" || f.tense == "PRT"))
                })
                .collect();
        if third.is_empty() {
            continue;
        }
        // Eine Lesart im Numerus des Bezugsnomens genügt: dann ist der Satz konsistent.
        if third
            .iter()
            .any(|a| tags::finite(&a.tag).is_some_and(|f| f.number == num))
        {
            continue;
        }
        if head_licenses(ws, k, &r.lower(), &third) {
            continue;
        }
        let Some(a) = third.first() else { continue };
        let Some(f) = tags::finite(&a.tag) else {
            continue;
        };
        let Some(form) = synth_target(ctx.lex, &a.lemma, &a.tag, "3", num, f.tense) else {
            continue;
        };
        report(
            ctx,
            "OG-DE-KONGRUENZ-0024",
            v.start,
            v.end,
            replacement(form.clone()),
            vec![
                ev_pair("noun", n.text),
                ev_pair("verb", v.text),
                ev_pair("expected", &form),
            ],
        );
    }
}

/// OG-DE-KONGRUENZ-0023: „Dass er kommt, freuen mich“ → Subjektsatz hat die 3. Person Singular.
fn subjektsatz(ctx: &mut Ctx, sicht: &SatzView<'_>, text: &str) {
    if satz_with_rede(sicht) {
        return;
    }
    let ws = &sicht.worte;
    if ws.len() < 5 || ws[0].declared || !matches!(ws[0].lower().as_ref(), "dass" | "ob") {
        return;
    }
    // Das erste Komma nach dem Subjunktor begrenzt den Subjektsatz; in ihm steht ein finites Verb.
    let Some(j) = (2..ws.len() - 1).find(|&j| {
        text.get(ws[j - 1].end as usize..ws[j].start as usize)
            .is_some_and(|z| z.contains(','))
    }) else {
        return;
    };
    if !ws[1..j]
        .iter()
        .any(|w| w.an.iter().any(|a| tags::finite(&a.tag).is_some()))
    {
        return;
    }
    let (v, o) = (&ws[j], &ws[j + 1]);
    if v.declared || v.first_upper() || v.elided || !OBJEKTPRONOMEN.contains(&&*o.lower()) {
        return;
    }
    // Eine Lesart in der 3. Person Singular (z. B. „freut“) macht die Form mehrdeutig: dann keine Meldung.
    if v.an
        .iter()
        .any(|x| tags::finite(&x.tag).is_some_and(|f| f.person == b'3' && f.number == "SIN"))
    {
        return;
    }
    let plural: Vec<&An> =
        v.an.iter()
            .filter(|x| {
                tags::finite(&x.tag)
                    .is_some_and(|f| f.number == "PLU" && (f.tense == "PRÄ" || f.tense == "PRT"))
            })
            .collect();
    let Some(x) = plural.first() else { return };
    if !SUBJEKTSATZ_VERBEN.contains(&&*x.lemma) {
        return;
    }
    let Some(f) = tags::finite(&x.tag) else {
        return;
    };
    if f.tense != "PRÄ" && f.tense != "PRT" {
        return;
    }
    let Some(form) = synth_target(ctx.lex, &x.lemma, &x.tag, "3", "SIN", f.tense) else {
        return;
    };
    report(
        ctx,
        "OG-DE-KONGRUENZ-0023",
        v.start,
        v.end,
        replacement(form.clone()),
        vec![
            ev_pair("verb", v.text),
            ev_pair("object", o.text),
            ev_pair("expected", &form),
        ],
    );
}

/// Merkmalspaar für die Erklärung (Schlüssel, Wert).
fn ev_pair(k: &str, v: &str) -> (String, String) {
    (k.to_string(), v.to_string())
}
