// W7-GrammatikEngine: Kommaregeln DB-DE-COMMA-0001..0006 (Owner Paket D), vorbehaltlich C0.
// Nachbildung der Befundschleife von run() in language-engine/german-syntax.mjs je Teilsatz (Reihenfolge wie JS:
// Wort-fuer-Wort-Schleife, danach Kopfpruefungen 0005/0006, danach Kongruenz). Befundanker ist das Wort VOR dem Komma
// (JS comma(id, p, …)): Ersatz = Anker + ",", Einfuegung hinter dem Anker (MinimalInsert, contract.rs).
// Komplexitaet je Teilsatz mit w Woertern: O(w^2) im ungünstigsten Fall (Vorwaertsprüfungen je Wort), mit kleinen
// Konstanten; Satzlaenge und Teilsatzlaenge sind durch die Grenzen des Kerns begrenzt.
use super::agree;
use super::clause::{
    clause_ends_finite, clause_opens_with_subject, clean_infinitive_group, clearly_finite,
    finite_boundary, focus_belongs_to_main, has_finitum, infinitive_introducer_at,
    is_time_or_measure, modalpartikel, nominative_at, parallel_contrast, starts_main_clause_clear,
    starts_main_or_sub, zu_infinitive_end,
};
use super::lists;
use super::tags;
use super::words::Wd;
use super::{ev, Ctx, Finding, R_COMMA1, R_COMMA2, R_COMMA3, R_COMMA4, R_COMMA5, R_COMMA6};
use crate::contract::{Boundary, EditSafety, Kind, Replacement};

// GLP1-001 (denn), GLP1-002 (aber, Satz), GLP1-003 (aber, Gegensatz), GLP1-004 (geschützte Konjunktion), GLP1-005 (sichere
// Konjunktion), GLP1-006 (vorangestellter Nebensatz), GLP1-007 (um/ohne/statt), GLP1-008 (Vorfeld-Infinitiv).
// Runde 2 (Opus, 17.10.): die sicheren Teilzweige sind 900 (Belege in reports/gl-p1/BERICHT.txt), die Reste behalten die
// Kennung (Konfidenz unter 900). Korrekte Verwendungen (Modalpartikel, Adverb im Mittelfeld, Adverb mit Komma davor,
// Relativsatz) erzeugen keinen Befund; Adverbanker ohne sichere Zuordnung sind Hinweise. Die Paritaet mit der JS-Referenz
// bricht an diesen Stellen; die Abweichungen stehen einzeln in der Liste der Paritaetstests.
/// Konfidenzen (Tausendstel).
const KONF_COMMA1: u16 = 860;
const KONF_COMMA1_SICHER: u16 = 900;
const KONF_COMMA2_SICHER: u16 = 900;
const KONF_COMMA2_KONTRAST: u16 = 780;
const KONF_COMMA2_KONTRAST_SICHER: u16 = 900;
const KONF_COMMA3: u16 = 900;
const KONF_COMMA4: u16 = 800;
const KONF_COMMA4_SICHER: u16 = 900;
const KONF_COMMA4_NACH_DASS: u16 = 840;
const KONF_COMMA4_NACH_DASS_SICHER: u16 = 900;
const KONF_COMMA5: u16 = 900;
const KONF_COMMA6: u16 = 850;
const KONF_COMMA6_SICHER: u16 = 900;
const KONF_COMMA6_KOPF: u16 = 900;

/// JS comma(): Ersatz ist das Wort gefolgt von ",", Einfuegung hinter dem Wort.
fn komma(ctx: &mut Ctx, rule: u16, anker: &Wd, konf: u16, evidence: Vec<(String, String)>) {
    komma_kind(ctx, rule, anker, konf, evidence, Kind::Error);
}

/// Wie komma, mit wählbarer Befundart (Hinweis, Option). Hinweise und Optionen gehen nicht in die Zustellung (GL-5).
fn komma_kind(
    ctx: &mut Ctx,
    rule: u16,
    anker: &Wd,
    konf: u16,
    evidence: Vec<(String, String)>,
    kind: Kind,
) {
    let repl = vec![Replacement {
        value: format!("{},", anker.text),
        safety: EditSafety::MinimalInsert,
    }];
    ctx.push_with_kind(
        Finding {
            rule,
            start: anker.start,
            end: anker.end,
            insertion: anker.end,
            related: Vec::new(),
            repl,
            konfidenz: konf,
            evidence,
        },
        kind,
    );
}

/// Teilsatzanfang nach einem Komma: der Anker steht am Anfang des Teilsatzes, die Kommastelle davor ist gesetzt (GLP1-004/-005).
fn teilsatz_with_komma_before(i: usize, prev: Boundary) -> bool {
    i == 1 && prev == Boundary::Comma
}

/// Offener Nebensatz vor dem geschützten Anker (GLP1-004, Runde 2): im Teilsatz steht vor dem Anker ein Unterordner, und zwischen
/// ihm und dem Anker gibt es kein klar finites Verb. Der Anker (ein geschütztes Wort mit Adverbgebrauch wie „seitdem“) gehört dann
/// zu diesem Nebensatz („daß das Metier seitdem …“). Sichere Konjunktionen (weil, dass) sind immer unterordnend und bleiben ausgenommen.
fn offener_nebensatz(words: &[Wd], i: usize) -> bool {
    words[..i].iter().enumerate().any(|(k, x)| {
        // Alte Schreibung „daß“ zählt wie „dass“ (gleicher Listeneintrag, nur die Schreibung ist normalisiert).
        let form = x.text.replace('ß', "ss");
        x.has_tag(|t| t.starts_with("KON:UNT"))
            && (lists::has(lists::SAFE_SUBJUNCTIONS, &form)
                || lists::has(lists::GUARDED_SUBJUNCTIONS, &form))
            && !words[k + 1..i].iter().any(clearly_finite)
    })
}

/// JS fixedIntroducer: feste Ausdruecke, vor denen kein Komma steht ("egal ob", "immer wenn", "kaum dass" …).
fn fixed_introducer(pl: &str, lw: &str) -> bool {
    match pl {
        "egal" => matches!(lw, "ob" | "wann" | "wie" | "wo" | "wer" | "was"),
        "immer" => matches!(lw, "wenn" | "wann" | "wie" | "wo" | "wer" | "was"),
        "kaum" | "auf" | "o" => lw == "dass" || lw == "daß",
        _ => false,
    }
}

/// Fokuswoerter des § 73 E5 (Hauptsatzfokus oder Komplementfokus).
fn is_focus_word(s: &str) -> bool {
    lists::has(lists::MAIN_CLAUSE_FOCUS, s) || lists::has(lists::COMPLEMENT_FOCUS, s)
}

/// Woerter links von words[i-1] (JS words.slice(0, i - 1)).
fn earlier_before<'b, 'a>(words: &'b [Wd<'a>], i: usize) -> Vec<&'b Wd<'a>> {
    words[..i.saturating_sub(1)].iter().collect()
}

/// Prueft einen Teilsatz (words, nicht leer) und ruft danach die Kongruenzregeln. `earlier` sind die Woerter frueherer
/// Teilsaetze desselben Satzes, `last_sondern` die Startposition des letzten "sondern" im Satz. F5c: `behind_insertion` are
/// the words behind an insertion right behind this part; only the agreement rules read them (copula check).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one clause check; a parameter struct belongs to the planned shared clause analysis"
)]
pub fn check_clause(
    ctx: &mut Ctx,
    words: &[Wd],
    earlier: &[&Wd],
    last_but: Option<u32>,
    is_question: bool,
    sentence_start: bool,
    prev: Boundary,
    behind_insertion: &[Wd],
    seit_clause: bool,
) {
    let mut finite_before_focus = false;
    for i in 1..words.len() {
        // JS Z. 236-237: ein finites Wort vor dem Fokuswort (words[0..i-1]).
        if i > 1 && words[i - 2].any_finite() {
            finite_before_focus = true;
        }
        let w = &words[i];
        let pw = &words[i - 1];
        let lw = w.text;
        let pl = pw.lower();
        let w2 = if i >= 2 {
            words[i - 2].lower()
        } else {
            std::borrow::Cow::Borrowed("")
        };
        let left = &words[..i];
        let right = &words[i + 1..];
        // Befund B-1 (M2-C2, SYN-042): zwei unmittelbar aufeinanderfolgende deklarierte Wörter erzeugen keinen Komma-Befund.
        // Referenz: language-engine/german-syntax.mjs Z. 239 (if (p.declared && w.declared) continue).
        if pw.declared && w.declared {
            continue;
        }

        // DB-DE-COMMA-0001: "denn" verbindet zwei Hauptsaetze.
        // GLP1-001 (Runde 2): „denn“ ist nur Konjunktion, wenn im Nachsatz ein klar finites Verb steht; eine Modalpartikel
        // direkt danach („denn doch“, „denn auch“) ist keine Satzreihe. Sicher (900): Verbzweit-Nachsatz mit klarem Finitum.
        if lw == "denn"
            && !is_question
            && has_finitum(right)
            && !right.first().is_some_and(modalpartikel)
        {
            let particle = lists::has(lists::INTERROGATIVES, &pl)
                || matches!(
                    pl.as_ref(),
                    "geschweige" | "je" | "eher" | "als" | "wie" | "nun" | "so"
                )
                || pw.has_tag(tags::has_kom)
                || (matches!(pl.as_ref(), "sei" | "wäre")
                    && i >= 2
                    && words[i - 2].lower() == "es");
            if !particle
                && left.len() >= 2
                && left.iter().any(|x| x.any_finite())
                && starts_main_or_sub(right, left)
            {
                let verb = left
                    .iter()
                    .rev()
                    .find(|x| x.any_finite())
                    .map_or("", |x| x.text);
                let evidence = vec![
                    ev("anchor", pw.text),
                    ev("conjunction", "denn"),
                    ev("verb", verb),
                    ev("expected", "comma"),
                ];
                let sicher =
                    left.iter().any(clearly_finite) && starts_main_clause_clear(right, left);
                komma(
                    ctx,
                    R_COMMA1,
                    pw,
                    if sicher {
                        KONF_COMMA1_SICHER
                    } else {
                        KONF_COMMA1
                    },
                    evidence,
                );
            }
        }

        // DB-DE-COMMA-0002: "aber"/"jedoch" zwischen Saetzen oder gleichrangigen Adjektiven.
        // GLP1-002 (Runde 2): Satzreihe nur mit klar finitem Verb im Folgesatz (Verbzweit). „aber“ als Adverb im Mittelfeld
        // („kann aber nicht“, „litt es aber nicht“) verbindet keine Sätze und erzeugt keinen Befund.
        // GLP1-003: Adjektivpaar („ein süßes, jedoch wohlschmeckendes …“) mit zwei prädikativen Adjektiven 900, sonst 780.
        if (lw == "aber" || lw == "jedoch") && !is_question {
            if matches!(pl.as_ref(), "und" | "oder" | "sowie" | "nicht")
                || lists::has(lists::INTERROGATIVES, &pl)
            {
                continue;
            }
            let reporting_left = left
                .last()
                .is_some_and(|l| lists::has(lists::REPORTING, &l.lower()) && l.any_finite());
            if !reporting_left
                && left.len() >= 2
                && left.iter().any(|x| x.any_finite())
                && starts_main_clause_clear(right, left)
            {
                let evidence = vec![
                    ev("anchor", pw.text),
                    ev("conjunction", lw),
                    ev("structure", "clause"),
                    ev("expected", "comma"),
                ];
                komma(ctx, R_COMMA2, pw, KONF_COMMA2_SICHER, evidence);
            } else if left.len() >= 2
                && left.iter().any(|x| x.any_finite())
                && parallel_contrast(pw, right, &earlier_before(words, i))
            {
                let evidence = vec![
                    ev("anchor", pw.text),
                    ev("conjunction", lw),
                    ev("structure", "contrast"),
                    ev("expected", "comma"),
                ];
                let adjektivpaar = pw.has_tag(|t| t.starts_with("ADJ:PRD"))
                    && right
                        .last()
                        .is_some_and(|h| h.has_tag(|t| t.starts_with("ADJ:PRD")));
                komma(
                    ctx,
                    R_COMMA2,
                    pw,
                    if adjektivpaar {
                        KONF_COMMA2_KONTRAST_SICHER
                    } else {
                        KONF_COMMA2_KONTRAST
                    },
                    evidence,
                );
            }
        }

        // DB-DE-COMMA-0003: "sondern" nach einer Verneinung.
        if lw == "sondern" && !matches!(pl.as_ref(), "und" | "oder") {
            let negation = earlier
                .iter()
                .copied()
                .chain(words[..i].iter())
                .find(|x| tags::negation(&x.lower()));
            if let Some(neg) = negation {
                let evidence = vec![
                    ev("anchor", pw.text),
                    ev("conjunction", "sondern"),
                    ev("negation", neg.text),
                    ev("expected", "comma"),
                ];
                komma(ctx, R_COMMA3, pw, KONF_COMMA3, evidence);
            }
        }

        // DB-DE-COMMA-0004: fehlendes Komma vor einem Nebensatz (geschützte Konjunktionen mit Zweitlesart und Fragewörter).
        let guarded = (lists::has(lists::GUARDED_SUBJUNCTIONS, lw)
            && w.has_tag(|t| t.starts_with("KON:UNT")))
            || lists::has(lists::INDIRECT_QUESTION_WORDS, lw);
        let next_lower = words
            .get(i + 1)
            .map_or(std::borrow::Cow::Borrowed(""), |x| x.lower());
        let silent_intro = fixed_introducer(&pl, lw)
            || pl == "jedesmal"
            || (lists::has(lists::INDIRECT_QUESTION_WORDS, lw)
                && (is_question || next_lower == "immer"));
        let focus_main = is_focus_word(&pl)
            && focus_belongs_to_main(
                words,
                i,
                lw,
                last_but.is_some_and(|s| s > w.start),
                finite_before_focus,
            );
        // Blockade durch Praepositions- oder Konjunktionsanker (ausser Zusatzpartikeln und Fokuswoertern).
        let prp_kon_hit = pw.has_tag(|t| tags::any_prefix(t, &["PRP", "KON"]))
            && !pw.has_tag(|t| t.starts_with("ZUS"))
            && !focus_main;
        if guarded
            && !silent_intro
            && (!lists::has(lists::NO_COMMA_BEFORE_SUBJUNCTION, &pl) || focus_main)
            && !prp_kon_hit
            && !lists::has(lists::INTERROGATIVES, &pl)
            && !lists::has(lists::TWO_WORD_INTRODUCERS, &format!("{} {}", w2, pl))
            && !pw.has_tag(|t| tags::any_prefix(t, &["ART", "PRO"]))
            && !(pl == "recht" && w2 == "erst")
            && !(lists::has(lists::INDIRECT_QUESTION_WORDS, lw)
                && pw.has_tag(|t| t.starts_with("PRP")))
        {
            let sub = right;
            let ok = sub.len() >= 2
                && sub.last().is_some_and(|x| x.any_finite())
                && (!lists::has(lists::CLAUSE_END_REQUIRED, lw) || clause_ends_finite(sub))
                && (!matches!(lw, "bis" | "während") || clause_opens_with_subject(sub))
                && !sub.iter().any(|x| x.has_tag(|t| t.starts_with("KON:NEB")))
                && !sub[..sub.len() - 1].iter().any(|x| {
                    lists::has(lists::SAFE_SUBJUNCTIONS, x.text)
                        || lists::has(lists::GUARDED_SUBJUNCTIONS, x.text)
                })
                && !(matches!(lw, "während" | "bis")
                    && sub[0]
                        .has_tag(|t| tags::any_prefix(t, &["PRP", "ART:DEF:GEN", "ART:IND:GEN"])))
                && !(lw == "damit" && pw.any_finite())
                && !(lists::has(lists::TEMPORAL_SUBJUNCTIONS, lw)
                    && (tags::time_measure(pw.text) || lists::has(lists::TIME_ADVERBS, &pl)));
            if ok && !teilsatz_with_komma_before(i, prev) && !offener_nebensatz(words, i) {
                let verb = sub.last().map_or("", |x| x.text);
                let evidence = vec![
                    ev("anchor", pw.text),
                    ev("conjunction", lw),
                    ev("verb", verb),
                    ev("expected", "comma"),
                ];
                // GLP1-004: Adverb vor der Konjunktion (§ 73 E3) ist nicht sicher zuzuordnen: Hinweis. Subjekt nach der
                // Konjunktion und kein Adverb davor: sicher (900). Sonst Kennung (800).
                if pw.has_tag(|t| t.starts_with("ADV")) {
                    komma_kind(ctx, R_COMMA4, pw, KONF_COMMA4, evidence, Kind::Hint);
                } else if clause_opens_with_subject(sub) {
                    komma(ctx, R_COMMA4, pw, KONF_COMMA4_SICHER, evidence);
                } else {
                    komma(ctx, R_COMMA4, pw, KONF_COMMA4, evidence);
                }
            }
        }
        // DB-DE-COMMA-0004 (sichere Unterordnung): Konjunktion ohne Zweitlesart.
        if lists::has(lists::SAFE_SUBJUNCTIONS, lw)
            && !silent_intro
            && w.has_tag(|t| t.starts_with("KON:UNT"))
            && (!lists::has(lists::NO_COMMA_BEFORE_SUBJUNCTION, &pl) || focus_main)
            && !prp_kon_hit
            && !lists::has(lists::TWO_WORD_INTRODUCERS, &format!("{} {}", w2, pl))
            && !(lists::has(lists::TEMPORAL_SUBJUNCTIONS, lw)
                && (tags::time_measure(pw.text) || lists::has(lists::TIME_ADVERBS, &pl)))
            && !(pl == "beispiel" && w2 == "zum")
        {
            let sub = right;
            if sub.len() >= 2
                && sub.last().is_some_and(|x| x.any_finite())
                && (lw != "ob" || (clause_ends_finite(sub) && clause_opens_with_subject(sub)))
                && !sub[..sub.len() - 1]
                    .iter()
                    .any(|x| lists::has(lists::SAFE_SUBJUNCTIONS, x.text))
                && !teilsatz_with_komma_before(i, prev)
            {
                let verb = sub.last().map_or("", |x| x.text);
                let evidence = vec![
                    ev("anchor", pw.text),
                    ev("conjunction", lw),
                    ev("verb", verb),
                    ev("expected", "comma"),
                ];
                // GLP1-005: Adverb vor der Konjunktion (§ 73 E3, z. B. „teils“, „stets“): Hinweis. Sonst sicher (900, z. B. „gefahrlos, weil“).
                if pw.has_tag(|t| t.starts_with("ADV")) {
                    komma_kind(
                        ctx,
                        R_COMMA4,
                        pw,
                        KONF_COMMA4_NACH_DASS,
                        evidence,
                        Kind::Hint,
                    );
                } else {
                    komma(ctx, R_COMMA4, pw, KONF_COMMA4_NACH_DASS_SICHER, evidence);
                }
            }
        }

        // DB-DE-COMMA-0006: um/ohne/(an)statt + zu-Infinitiv ohne Komma.
        if lists::has(lists::INFINITIVE_INTRODUCERS, lw)
            && infinitive_introducer_at(words, i, earlier)
        {
            if let Some(e) = zu_infinitive_end(right) {
                // GLP1-007 (Runde 2): „so ganz ohne …“ (zwei Adverbien vor der Einleitung) ist eine Gradpartikelgruppe, kein Komma.
                let gradgruppe = pw.has_tag(|t| t.starts_with("ADV"))
                    && i >= 2
                    && words[i - 2].has_tag(|t| t.starts_with("ADV"));
                // GLP1-007 (Runde 2): einteiliger Infinitiv ohne eigene Ergänzung („ohne aufzusehen“) ist nicht erweitert: Komma
                // fakultativ (§ 73 E2), kein Befund. Und „um“ nach einem Akkusativ- oder Dativpronomen (mit höchstens einem
                // Wort dazwischen) ist ein Präpositionalobjekt („sie um den Tanz bitten“), keine Infinitiveinleitung.
                let einteilig = e == 0 && right.first().is_some_and(|x| x.text != "zu");
                let pronomen_before_um = lw == "um"
                    && ((i >= 1
                        && words[i - 1].has_tag(|t| {
                            t.starts_with("PRO:PER:AKK") || t.starts_with("PRO:PER:DAT")
                        }))
                        || (i >= 2
                            && !clearly_finite(&words[i - 1])
                            && words[i - 2].has_tag(|t| {
                                t.starts_with("PRO:PER:AKK") || t.starts_with("PRO:PER:DAT")
                            })));
                if e + 1 == right.len()
                    && clean_infinitive_group(&right[..=e])
                    && !gradgruppe
                    && !einteilig
                    && !pronomen_before_um
                {
                    let evidence = vec![
                        ev("anchor", pw.text),
                        ev("conjunction", lw),
                        ev("expected", "comma"),
                    ];
                    // Sicher (900): direktes „um zu“, „ohne zu“, „statt zu“, der Infinitiv folgt unmittelbar auf die Einleitung.
                    let direct = right.first().is_some_and(|x| x.text == "zu");
                    komma(
                        ctx,
                        R_COMMA6,
                        pw,
                        if direct {
                            KONF_COMMA6_SICHER
                        } else {
                            KONF_COMMA6
                        },
                        evidence,
                    );
                }
            }
        }
    }

    // DB-DE-COMMA-0005 (vorangestellter Nebensatz) und Komma nach vorangestellter Infinitivgruppe (DB-DE-COMMA-0006).
    if let Some(head) = words.first() {
        let head_l = head.lower();
        if (sentence_start || prev == Boundary::Quote)
            && lists::has(lists::LEADING_SUBJUNCTIONS, &head_l)
            && head.has_tag(|t| t.starts_with("KON:UNT"))
            && clause_opens_with_subject(&words[1..])
        {
            for i in 2..words.len().saturating_sub(1) {
                if finite_boundary(words, i) {
                    let evidence = vec![
                        ev("anchor", words[i].text),
                        ev("conjunction", head.text),
                        ev("verb", words.get(i + 1).map_or("", |x| x.text)),
                        ev("expected", "comma"),
                    ];
                    komma(ctx, R_COMMA5, &words[i], KONF_COMMA5, evidence);
                    break;
                }
            }
        }
        if lists::has(lists::INFINITIVE_INTRODUCERS, &head_l)
            && !(head_l == "um" && is_time_or_measure(words, 1))
        {
            let rest = &words[1..];
            if let Some(e) = zu_infinitive_end(rest) {
                // "müssen" ist auch Infinitiv: eine finite Lesart mit folgendem Nominativsubjekt ist das Hauptverb (V2).
                let verb_second = match words.get(e + 2) {
                    Some(mv) => {
                        clearly_finite(mv)
                            || (mv.any_finite() && !mv.first_upper() && nominative_at(words, e + 3))
                    }
                    None => false,
                };
                // GLP1-008 (Runde 2): „um die er … zu beneiden war“ ist ein Relativsatz (Relativum oder Artikel, danach ein
                // Nominativ-Subjekt), keine Vorfeld-Infinitivgruppe.
                let relativ = words
                    .get(1)
                    .is_some_and(|x| x.has_tag(|t| t.starts_with("PRO:RIN")))
                    || (words.get(1).is_some_and(|x| {
                        x.has_tag(|t| t.starts_with("ART") || t.starts_with("PRO:DEM"))
                    }) && words
                        .get(2)
                        .is_some_and(|x| x.has_tag(|t| t.starts_with("PRO:PER:NOM"))));
                if verb_second && !relativ && clean_infinitive_group(&words[1..e + 2]) {
                    let evidence = vec![
                        ev("anchor", words[e + 1].text),
                        ev("conjunction", head.text),
                        ev("expected", "comma"),
                    ];
                    komma(ctx, R_COMMA6, &words[e + 1], KONF_COMMA6_KOPF, evidence);
                }
            }
        }
    }

    agree::agreement(
        ctx,
        words,
        earlier,
        sentence_start,
        prev,
        is_question,
        behind_insertion,
        seit_clause,
    );
}
