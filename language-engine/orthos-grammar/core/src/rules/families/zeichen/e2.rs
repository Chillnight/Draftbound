// W7-GrammatikEngine: Katalogteil E (Zeichensetzung), Runde 2 (Paket B-E2), vorbehaltlich C0. Neue Regeln, die in der
// Satzsicht der Familie ZEICHEN geprüft werden:
//   OG-DE-ZEICHEN-0035 (RK-E-072, E): Doppelpunkt vor direkter Rede nach einem Begleitsatz mit Verb des Sagens.
//   OG-DE-ZEICHEN-0036 (RK-E-086, E): Komma vor einer Klammer, die von einer Fortsetzung mit Kleinwort gefolgt wird; das Komma
//                                     gehört hinter die schließende Klammer (`…, (siehe unten) aber` ✗).
//   OG-DE-ZEICHEN-0037 (RK-E-005, H): Ordinalzahl in Ziffern ohne Punkt vor einem Monatsnamen (`am 3 Mai`).
//   OG-DE-HINWEIS-0013 (RK-E-010, H):  Fragezeichen nach einer indirekten Frage innerhalb direkter Rede (Befundart Hinweis).
//   OG-DE-HINWEIS-0014 (RK-E-100, H):  Frage- oder Ausrufezeichen am Ende des Zitats in einem Rahmensatz mit Punkt.
//   OG-DE-HINWEIS-0015 (RK-E-057, H):  Bekräftigungswort am Satzanfang ohne Komma vor dem Satz (`Gewiss das stimmt.`).
// Befundarten exakt nach Katalog. Präzision vor Recall: wo eine Lesart offen bleibt, schweigt die Regel. Epoche: nur modern
// (E-ZEICHENSETZUNG.md, Kopf). Ausnahmen mit Vermerk „E1901 gleich“ laut Katalog: RK-E-027 (KOMMA-0028), RK-E-072
// (ZEICHEN-0035). Komplexität je Satz O(T) mit kleinen
// Fensterlängen.
use super::e_regeln::{FRAGEWORT, MATRIX_FRAGE, OEFFNEND, SCHLIESSEND, SPRECHVERB};
use super::sicht::Sicht;
use crate::contract::{
    token_flags, Certainty, EditSafety, Kind, Replacement, Segmentation, Sentence, TokenKind,
};
use crate::rules::clause::clearly_finite;
use crate::rules::unicode::CowAsStr;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Konfidenz (Tausendstel): sichere Fehler (certain).
const KONF_SICHER: u16 = 900;
/// Konfidenz für Hinweise (unter 900, nie sichtbarer Fehler).
const KONF_HINWEIS: u16 = 850;

/// Monatsnamen für die Ordinalzahl (RK-E-005).
const MONAT: &[&str] = &[
    "januar",
    "februar",
    "märz",
    "april",
    "mai",
    "juni",
    "juli",
    "august",
    "september",
    "oktober",
    "november",
    "dezember",
];
/// Bekräftigungswörter, die vorangestellt ohne Komma vor einem Satz mit Subjekt stehen (RK-E-057).
const BEKRAEFTIGUNG: &[&str] = &[
    "gewiss",
    "freilich",
    "allerdings",
    "natürlich",
    "zweifellos",
    "fraglos",
    "wahrlich",
];
/// Subjektwörter, die einen Bekräftigungssatz eröffnen (RK-E-057).
const SUBJEKT_KURZ: &[&str] = &[
    "das", "es", "ich", "er", "sie", "wir", "du", "ihr", "man", "dies", "dieses", "jenes",
];

/// Meldet einen Befund; Doppelbefunde an derselben Einfügeposition entfallen (wie in e_regeln).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
pub(super) fn report(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    repl: Vec<Replacement>,
    insertion: u32,
    konf: u16,
    art: Kind,
    evidence: Vec<(String, String)>,
) {
    let Some(rule) = rule_index(id) else { return };
    if ctx.disabled.is_from(rule) {
        return;
    }
    if insertion != NO_INSERTION && !vorrang_einfuegung(ctx, insertion, konf) {
        return;
    }
    let b = Finding {
        rule,
        start,
        end,
        insertion,
        related: Vec::new(),
        repl,
        konfidenz: konf,
        evidence,
    };
    ctx.push_with_kind(b, art);
}

/// Vorrang an einer Einfügeposition (Opus-Entscheidung 3, B-E2): ein neuer Befund mit mindestens wahrscheinlicher Konfidenz
/// verdrängt einen bestehenden wahrscheinlichen Befund (`likely`) an derselben Stelle. Sichere Befunde bleiben bestehen.
/// Liefert true, wenn der neue Befund eingetragen werden darf.
pub(super) fn vorrang_einfuegung(ctx: &mut Ctx, insertion: u32, konf: u16) -> bool {
    let Some(pos) = ctx.out.iter().position(|f| f.insertion == insertion) else {
        return true;
    };
    if konf >= 850 && ctx.out[pos].certainty == Certainty::Likely {
        ctx.out.remove(pos);
        return true;
    }
    false
}

pub(super) fn replacement(value: &str, safety: EditSafety) -> Vec<Replacement> {
    vec![Replacement {
        value: value.to_string(),
        safety,
    }]
}

pub(super) fn is_point(s: &Sicht, k: usize, zeichen: &[&str]) -> bool {
    s.toks
        .get(k)
        .is_some_and(|x| x.kind == TokenKind::Punct && zeichen.contains(&x.text))
}

/// PERF-1b: Kleinschreibung ohne Kopie, wenn das Wort keine Großbuchstaben ändert (gleiches Ergebnis wie to_lowercase()).
pub(super) fn klein<'a>(s: &Sicht<'a>, k: usize) -> std::borrow::Cow<'a, str> {
    s.toks.get(k).map_or(std::borrow::Cow::Borrowed(""), |x| {
        crate::rules::unicode::klein(x.text)
    })
}

/// Prüft einen Satz mit den B-E2-Regeln der Familie ZEICHEN. `vers`: Satz gehört zu einem Vers (keine Befunde).
pub fn pruefe(ctx: &mut Ctx, _seg: &Segmentation, _satz: &Sentence, s: &Sicht, vers: bool) {
    if vers {
        return;
    }
    // RK-E-072 trägt den Vermerk „E1901 gleich“ und gilt auch in Epoche 1901; die übrigen Regeln sind dort stumm.
    doppelpunkt_before_rede(ctx, s);
    // RK-E-027 trägt den Vermerk „E1901 gleich“ (Komma-Spleiß), die übrigen B-E2-Komma-Regeln sind in 1901 stumm.
    super::komma_e2::check_1901(ctx, s);
    if !epoche_modern(ctx) {
        return;
    }
    klammer_komma(ctx, s);
    ordinal_ohne_punkt(ctx, s);
    question_in_rede(ctx, s);
    question_im_quotation(ctx, s);
    bekraeftigung(ctx, s);
    super::komma_e2::check(ctx, s);
}

/// RK-E-072: `Er sagte „Komm.“` ✗ – nach dem Begleitsatz mit Verb des Sagens steht direkt eine öffnende Anführung, die Zeile
/// hat keinen Doppelpunkt. Die Anführung muss im selben Satz geschlossen werden (sonst unklar, ob Rede über Sätze geht).
fn doppelpunkt_before_rede(ctx: &mut Ctx, s: &Sicht) {
    // Vorprüfung: eine Rede beginnt mit einer öffnenden Anführung; ohne sie entfällt die Suche (billig, je Satz).
    if !s
        .toks
        .iter()
        .any(|t| t.kind == TokenKind::Punct && t.text == "„")
    {
        return;
    }
    // Kurze Zitate (bis drei Wörter) gelten in der Satzsicht als Erwähnung; die Ankündigung der Rede gilt dennoch.
    for k in 0..s.toks.len() {
        // Nur über das Lemma erkannte Verben des Sagens (nicht in der Formenliste SPRECHVERB) laufen über den engeren Pfad.
        let lemma_verb = s.toks[k].kind == TokenKind::Word
            && !SPRECHVERB.contains(&s.toks[k].text)
            && super::p1red::redeverb_lemma(s, k);
        if s.toks[k].kind != TokenKind::Word
            || !(SPRECHVERB.contains(&s.toks[k].text) || lemma_verb)
        {
            continue;
        }
        let Some(mut a) = s.afterwards(k) else {
            continue;
        };
        // RK24 P1 (ORTH-E-025, Version 2): bis zu vier Wörter ohne finites Verb zwischen Redeverb und Anführung („fragte laut „…?““,
        // „erklärte der Minister „…“"). Dann muss die Anführung ein ganzer Satz sein (Satzschlusszeichen vor dem schließenden Zeichen).
        let mut in_between = 0usize;
        while s.toks[a].kind == TokenKind::Word
            && in_between < 4
            && !s.wort(a).is_none_or(|w| w.any_finite())
        {
            let Some(n) = s.afterwards(a) else { break };
            a = n;
            in_between += 1;
        }
        if !is_point(s, a, OEFFNEND) || s.toks[a].text != "„" {
            continue;
        }
        // Steht eine Nominalgruppe zwischen Verb und Anführung und endet sie nicht auf einem Nomen („rief ein Adler sein „Pülüf!““,
        // „riefen ein tausendstimmiges „Vivat!““), ist die Anführung Teil der Nominalgruppe: kein Doppelpunkt.
        if in_between > 0 {
            let det = (k + 1..a).any(|j| {
                s.toks[j].kind == TokenKind::Word
                    && s.wort(j).is_some_and(|w| {
                        w.has_tag(|t| {
                            t.starts_with("ART:")
                                || t.starts_with("PRO:POS")
                                || t.starts_with("PRO:DEM")
                                || t.starts_with("PRO:IND")
                        })
                    })
            });
            let last_nomen = s.before(a).is_some_and(|j| {
                s.wort(j)
                    .is_some_and(|w| w.first_upper() && w.has_tag(|t| t.starts_with("SUB:")))
            });
            if det && !last_nomen {
                continue;
            }
        }
        // Vorher kein Doppelpunkt, Komma oder Semikolon zwischen Verb und Anführung (Satz ist bereits gegliedert); Verb muss
        // eindeutig finit sein (Vollverb des Sagens, keine Adjektivlesart).
        // Keine Erwähnung: die Anführung ist eine Rede mit mindestens zwei Wörtern oder endet mit Satzzeichen („Ja“ bleibt ohne Befund).
        let Some(c) = (a + 1..s.toks.len()).find(|&m| is_point(s, m, SCHLIESSEND)) else {
            continue;
        };
        let content_word = (a + 1..c)
            .filter(|&m| s.toks[m].kind == TokenKind::Word)
            .count();
        let satzend = c > a + 1 && is_point(s, c - 1, &[".", "!", "?"]);
        if content_word < 2 && !satzend {
            continue;
        }
        // Erweiterte Pfade (Zwischenwörter, Verb nur über das Lemma): die Anführung ist ein ganzer Satz aus mindestens drei Wörtern (kein Laut, kein Zitatwort).
        if (in_between > 0 || lemma_verb)
            && !(satzend
                && (a + 1..c)
                    .filter(|&m| {
                        s.toks[m].kind == TokenKind::Word && s.toks[m].text.chars().count() >= 2
                    })
                    .count()
                    >= 3)
        {
            continue;
        }
        let unambiguous = s.wort(k).is_some_and(|w| {
            (clearly_finite(w)
                || ((in_between > 0 || lemma_verb)
                    && (w.any_finite()
                        || w.an
                            .iter()
                            .any(|a| a.tag.starts_with("VER:PA2") || a.tag.starts_with("PA2")))))
                && !w.first_upper()
        });
        if !unambiguous {
            continue;
        }
        let v = &s.toks[k];
        let pos = if in_between > 0 {
            s.before(a).map_or(v.end, |j| s.toks[j].end)
        } else {
            v.end
        };
        let ev_ = vec![
            ev("anchor", v.text),
            ev("structure", "doppelpunkt-rede"),
            ev("expected", ":"),
        ];
        report(
            ctx,
            "OG-DE-ZEICHEN-0035",
            pos,
            pos,
            replacement(":", EditSafety::MinimalInsert),
            pos,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// RK-E-086: `Er kam, (siehe unten) aber zu spät.` ✗ – das Komma steht vor der Klammer, die Fortsetzung mit Kleinwort folgt
/// nach der Klammer. Der Inhalt der Klammer hat mindestens ein Wort mit zwei Buchstaben (keine Listenmarker wie „(1)“).
fn klammer_komma(ctx: &mut Ctx, s: &Sicht) {
    if s.rede_or_mention() {
        return;
    }
    for k in 0..s.toks.len() {
        if !is_point(s, k, &[","]) {
            continue;
        }
        let Some(o) = s.afterwards(k) else { continue };
        if !is_point(s, o, &["("]) {
            continue;
        }
        // Passende schließende Klammer, ohne verschachtelte Klammer und ohne Satzende dazwischen.
        let mut schluss = None;
        for m in o + 1..s.toks.len().min(o + 24) {
            if is_point(s, m, &["(", ".", "!", "?", ";", ":"]) {
                break;
            }
            if is_point(s, m, &[")"]) {
                schluss = Some(m);
                break;
            }
        }
        let Some(c) = schluss else { continue };
        let content_ok = (o + 1..c)
            .any(|m| s.toks[m].kind == TokenKind::Word && s.toks[m].text.chars().count() >= 2)
            && !(o + 1..c).any(|m| s.toks[m].text == "-" || s.toks[m].text == "–");
        if !content_ok {
            continue;
        }
        let Some(f) = s.afterwards(c) else { continue };
        let sequence = &s.toks[f];
        if sequence.kind != TokenKind::Word
            || !sequence
                .text
                .chars()
                .next()
                .is_some_and(|x| x.is_lowercase())
        {
            continue;
        }
        let kt = &s.toks[k];
        let ev_ = vec![
            ev("anchor", ","),
            ev("structure", "komma-vor-klammer"),
            ev("expected", "nach der Klammer"),
        ];
        report(
            ctx,
            "OG-DE-ZEICHEN-0036",
            kt.start,
            kt.end,
            replacement("", EditSafety::SingleToken),
            NO_INSERTION,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// RK-E-005 (Hinweis): `am 3 Mai` – eine Ziffer ohne Punkt, dahinter ein Monatsname, davor ein Artikel oder eine Präposition
/// des Datums (am, den, dem, im, vom, bis zum). Kardinalzahlen und Uhrzeiten bleiben unberührt, weil kein Monat folgt.
fn ordinal_ohne_punkt(ctx: &mut Ctx, s: &Sicht) {
    for k in 0..s.toks.len() {
        if s.toks[k].kind != TokenKind::Number {
            continue;
        }
        let number = s.toks[k].text;
        if number.is_empty() || !number.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let Ok(tag) = number.parse::<u32>() else {
            continue;
        };
        if !(1..=31).contains(&tag) {
            continue;
        }
        let Some(m) = s.afterwards(k) else { continue };
        if s.toks[m].kind != TokenKind::Word || !MONAT.contains(&klein(s, m).as_str()) {
            continue;
        }
        let Some(v) = s.before(k) else { continue };
        if !matches!(
            klein(s, v).as_str(),
            "am" | "den" | "dem" | "im" | "vom" | "zum" | "bis" | "seit"
        ) {
            continue;
        }
        let t = &s.toks[k];
        let ev_ = vec![
            ev("anchor", number),
            ev("structure", "ordinal"),
            ev("expected", "."),
            ev("zahl", number),
        ];
        report(
            ctx,
            "OG-DE-ZEICHEN-0037",
            t.start,
            t.end,
            replacement(&format!("{number}."), EditSafety::SingleToken),
            NO_INSERTION,
            KONF_HINWEIS,
            Kind::Hint,
            ev_,
        );
        return;
    }
}

/// RK-E-010 (Hinweis in der Rede): „Ich frage mich, ob er kommt?“ – ein Matrixverb des Fragens oder Wissens, danach ein
/// Nebensatz mit Fragewort oder „ob“ nach Komma, verbletzt bis zum Fragezeichen vor der schließenden Anführung.
fn question_in_rede(ctx: &mut Ctx, s: &Sicht) {
    if !s.rede_or_mention() {
        return;
    }
    let Some(q) = (0..s.toks.len()).rev().find(|&k| is_point(s, k, &["?"])) else {
        return;
    };
    let Some(after) = s.afterwards(q) else { return };
    if !is_point(s, after, SCHLIESSEND) {
        return;
    }
    // QG3: Beginnt die Rede selbst als Frage (finites Verb an erster Stelle der Rede oder ein Fragewort), ist das „?“ am Ende richtig,
    // auch wenn sie einen indirekten Fragesatz enthält („Weißt du, ob er morgen kommt?“).
    if let Some(first) = (0..q).find(|&k| {
        s.toks[k].kind == TokenKind::Word && s.toks[k].flags & token_flags::IN_SPEECH != 0
    }) {
        if FRAGEWORT.contains(&klein(s, first).as_str())
            || s.wort(first)
                .is_some_and(|w| w.any_finite() && !w.declared && clearly_finite(w))
        {
            return;
        }
    }
    let Some(m) = (0..q).find(|&k| {
        s.toks[k].kind == TokenKind::Word
            && s.wort(k).is_some_and(|w| {
                w.any_finite()
                    && w.an
                        .iter()
                        .any(|a| a.tag.starts_with("VER") && MATRIX_FRAGE.contains(&&*a.lemma))
            })
    }) else {
        return;
    };
    let Some(k) = (m + 1..q).find(|&k| {
        s.toks[k].kind == TokenKind::Word
            && (klein(s, k) == "ob" || FRAGEWORT.contains(&klein(s, k).as_str()))
    }) else {
        return;
    };
    if !s.before(k).is_some_and(|v| is_point(s, v, &[","])) {
        return;
    }
    let Some(last) = (k..q).rev().find(|&x| s.toks[x].kind == TokenKind::Word) else {
        return;
    };
    if !s
        .wort(last)
        .is_some_and(|w| clearly_finite(w) && !w.declared)
    {
        return;
    }
    let t = &s.toks[q];
    let ev_ = vec![
        ev("anchor", "?"),
        ev("structure", "indirekte-frage-rede"),
        ev("expected", "."),
        ev("bedeutung", "offen"),
    ];
    report(
        ctx,
        "OG-DE-HINWEIS-0013",
        t.start,
        t.end,
        replacement(".", EditSafety::SingleToken),
        NO_INSERTION,
        KONF_HINWEIS,
        Kind::Hint,
        ev_,
    );
}

/// RK-E-100 (Hinweis): `Hast du „Faust?“ gelesen.` – das innere Frage- oder Ausrufezeichen steht vor der schließenden Anführung,
/// danach folgt ein weiteres Wort im selben Satz, der Satz endet mit Punkt. Ob das Zeichen zum Zitat oder zum Rahmensatz
/// gehört, entscheidet die Bedeutung (H).
fn question_im_quotation(ctx: &mut Ctx, s: &Sicht) {
    // Ein Einwort-Zitat gilt in der Satzsicht als Erwähnung (MENTION); gerade dort liegt der Fall, daher kein Abbruch.
    // Der Satzschnitt fällt am inneren Zeichen (Frage- oder Ausrufezeichen vor der Anführung); der Satz endet also dort.
    // Nur ein fragender Rahmensatz (Verb oder Fragewort am Anfang) kann das Zeichen des Zitats vermissen lassen; ein
    // Aussagesatz wie „Er schrie „Feuer!“ und lief los.“ bleibt ohne Befund.
    let Some(first) = s.erstes() else { return };
    let fragend = s.wort(first).is_some_and(|w| w.any_finite())
        || FRAGEWORT.contains(&klein(s, first).as_str());
    if !fragend {
        return;
    }
    let Some(raw) = s.last() else { return };
    // Liegt die schließende Anführung noch im Satz, zählt das Zeichen davor.
    let (ende, anfuehrung_im_satz) = if is_point(s, raw, SCHLIESSEND) {
        (s.before(raw).unwrap_or(raw), true)
    } else {
        (raw, false)
    };
    if !is_point(s, ende, &["?", "!"]) {
        return;
    }
    // Öffnende Anführung im Satz, davor mindestens ein Wort des Rahmensatzes.
    let Some(o) = (0..ende).rev().find(|&m| is_point(s, m, OEFFNEND)) else {
        return;
    };
    if !s.toks[..o].iter().any(|t| t.kind == TokenKind::Word) {
        return;
    }
    // Nach dem Satzende im Text: schließende Anführung, Leerraum, Rahmenrest bis zum Punkt derselben Zeile (ohne ? und !).
    let Some(rest) = ctx.text.get(s.satz.end as usize..) else {
        return;
    };
    let mut zeichen = rest.chars();
    if !anfuehrung_im_satz {
        let Some(schluss) = zeichen.next() else {
            return;
        };
        if !SCHLIESSEND.contains(&schluss.to_string().as_str()) {
            return;
        }
    }
    let nach: String = zeichen.take(200).collect();
    let line = nach
        .trim_start_matches(' ')
        .split(['\n', '\r'])
        .next()
        .unwrap_or("");
    if !line.trim_end().ends_with('.')
        || line.contains(['?', '!'])
        || line.trim().chars().next().is_none_or(|c| !c.is_lowercase())
    {
        return;
    }
    let t = &s.toks[ende];
    let ev_ = vec![
        ev("anchor", t.text),
        ev("structure", "zitat-satzzeichen"),
        ev("bedeutung", "offen"),
    ];
    report(
        ctx,
        "OG-DE-HINWEIS-0014",
        t.start,
        t.end,
        Vec::new(),
        NO_INSERTION,
        KONF_HINWEIS,
        Kind::Hint,
        ev_,
    );
}

/// RK-E-057 (Hinweis): `Gewiss das stimmt.` – ein Bekräftigungswort am Satzanfang, danach unmittelbar ein Subjektwort und ein
/// finites Verb, ohne Komma dazwischen.
fn bekraeftigung(ctx: &mut Ctx, s: &Sicht) {
    if s.rede_or_mention() {
        return;
    }
    let Some(a) = s.erstes() else { return };
    if s.toks[a].kind != TokenKind::Word || !BEKRAEFTIGUNG.contains(&klein(s, a).as_str()) {
        return;
    }
    let Some(b) = s.afterwards(a) else { return };
    if s.toks[b].kind != TokenKind::Word || !SUBJEKT_KURZ.contains(&klein(s, b).as_str()) {
        return;
    }
    let Some(c) = s.afterwards(b) else { return };
    if !s.wort(c).is_some_and(|w| clearly_finite(w) && !w.declared) {
        return;
    }
    let t = &s.toks[a];
    let ev_ = vec![
        ev("anchor", t.text),
        ev("structure", "bekraeftigung"),
        ev("expected", ","),
        ev("bedeutung", "offen"),
    ];
    report(
        ctx,
        "OG-DE-HINWEIS-0015",
        t.start,
        t.end,
        Vec::new(),
        NO_INSERTION,
        KONF_HINWEIS,
        Kind::Hint,
        ev_,
    );
}
