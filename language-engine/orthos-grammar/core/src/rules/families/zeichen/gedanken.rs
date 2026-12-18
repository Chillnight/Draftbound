// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0001 (ungepaarter Gedankenstrich bei Einschub), vorbehaltlich C0.
// Norm: Q-N01 RW2024 § 77 E1 (Konstruktionswechsel steht paarig im Satzinneren; Erwartungswechsel ohne Paar ist korrekt),
// § 77 E3 (kein Strich am Satzrand). Ausgelöst nur bei einem eindeutigen Einschub: genau ein Gedankenstrich mit Leerraum
// ohne Komma, davor ein Satz mit finitem Verb in Zweitstellung (Konstituente vor dem Verb), danach ein bis vier kleine
// Adverbien oder Adjektive ohne finite Lesart und am Satzende eine Verbpartikel, die mit dem Verb eine belegte finite Form
// bildet („an“ + „kam“ = „ankam“). Ausgeschlossen: Nomen im Einschub (Erwartungswechsel), Bindestriche mit Leerraum
// (DB-TYPO-0011), Einschübe mit Komma (DB-TYPO-0015), Rede, Klammern. Komplexität O(T + W · K) je Satz.
// GL-P2: Nur Hinweis (Befundart Hinweis, Konfidenz 850). Einschub (paariger Strich) und Erwartungswechsel (einzelner Strich, § 77 E1)
// haben dieselbe Form; die Bedeutung entscheidet.
use super::sicht::{Sicht, AUSSCHLUSS, STRICH};
use crate::contract::{analysis_flags, EditSafety, Kind, Replacement, Segmentation, TokenKind};
use crate::rules::clause::constituent;
use crate::rules::struktur;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Hinweis (GL-P2, § 77 E1): Befundart Hinweis, Konfidenz unter 900.
const KONF_HINWEIS_0001: u16 = 850;

/// Konfidenz (Tausendstel): Certain (900), GL-P2 Runde 2 (G27, Fachurteil): Ein Bindestrich mit Leerraum auf beiden Seiten
/// zwischen zwei Wörtern des Fließtextes ist kein Gedankenstrich; der Gedankenstrich ist der Halbgeviertstrich „–“.
const KONF_0001: u16 = 900;

/// GL-P2 Runde 2 (G27, Fachurteil): Bindestrich mit Leerraum auf beiden Seiten zwischen zwei Wörtern (kein Zahlzeichen, keine Rede)
/// ist ein falsch gesetzter Gedankenstrich. Vorschlag „–“. Das Produkt meldet diese Stelle zusätzlich über DB-TYPO-0011
/// (additional-rules.mjs); die Zusammenführung entscheidet Opus. Komplexität O(T).
pub fn check_bindestrich(ctx: &mut Ctx, seg: &Segmentation, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0001") else {
        return;
    };
    if s.rede_or_mention() {
        return;
    }
    for k in 0..s.toks.len() {
        let t = &s.toks[k];
        if t.kind != TokenKind::Punct || !matches!(t.text, "-" | "\u{2010}" | "\u{2011}") {
            continue;
        }
        // RA (Runde 3, Koordinator): Listenzeichen und Trennstriche einer Aufzählung sind keine Gedankenstriche (Strukturschicht).
        if struktur::in_aufzaehlung(ctx.text, seg, s.satz.tok_start as usize + k) {
            continue;
        }
        let before_empty = k >= 1 && s.toks[k - 1].kind == TokenKind::Space;
        let after_empty = s
            .toks
            .get(k + 1)
            .is_some_and(|x| x.kind == TokenKind::Space);
        let left_word = k >= 2
            && s.toks.get(k - 2).is_some_and(|x| {
                x.kind == TokenKind::Word && x.text.chars().all(|c| c.is_alphabetic())
            });
        let right_word = s.toks.get(k + 2).is_some_and(|x| {
            x.kind == TokenKind::Word && x.text.chars().all(|c| c.is_alphabetic())
        });
        if !(before_empty && left_word) {
            continue;
        }
        // RA (Koordinator, Runde 2): Ergänzungsstrich vor einem Kompositum („Deutsch -, Englisch - und Polnischkenntnissen“). Das Leerzeichen
        // vor dem Strich ist der Fehler; kein Gedankenstrich, daher kein „–“. Vorschlag: Leerzeichen entfernen.
        if ist_ergaenzungsstrich(ctx, s, k) {
            ctx.push(Finding {
                rule: regel,
                start: s.toks[k - 1].start,
                end: t.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: "-".to_string(),
                    safety: EditSafety::MultiToken,
                }],
                konfidenz: KONF_0001,
                evidence: vec![
                    ev("anchor", "-"),
                    ev("structure", "ergaenzungsstrich"),
                    ev("expected", "-"),
                ],
            });
            continue;
        }
        if !(after_empty && right_word) {
            continue;
        }
        // P6 (C-011, E-033): Bindestrich mit Leerraum statt Gedankenstrich ist eine typografische Option, nie ein Fehler.
        ctx.push_with_kind(
            Finding {
                rule: regel,
                start: t.start,
                end: t.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: "–".to_string(),
                    safety: EditSafety::SingleToken,
                }],
                konfidenz: KONF_0001,
                evidence: vec![
                    ev("anchor", "-"),
                    ev("structure", "gedankenstrich"),
                    ev("expected", "–"),
                ],
            },
            Kind::Option,
        );
    }
}

/// RA (Koordinator, Runde 2 und 3): Ergänzungsstrich. Ein Strich mit Leerraum davor, gefolgt von „,“ oder von „und“/„oder“, ist ein
/// Ergänzungsstrich, wenn das folgende Wort ein Kompositum ist („Ski - und Radfahren“, „Deutsch -, Englisch - und Polnischkenntnissen“).
/// Nach „und/oder“ ist das nächste Wort das Kompositum; nach dem Komma genügt ein Kompositum in der Aufzählung bis zum Satzzeichen.
/// Der Befund schlägt das Entfernen des Leerraums vor, nie „–“. Komplexität O(12 · K).
fn ist_ergaenzungsstrich(ctx: &Ctx, s: &Sicht, k: usize) -> bool {
    let follows_komma = s
        .toks
        .get(k + 1)
        .is_some_and(|x| x.kind == TokenKind::Punct && x.text == ",");
    let follows_and_or = s
        .toks
        .get(k + 1)
        .is_some_and(|x| x.kind == TokenKind::Space)
        && s.toks
            .get(k + 2)
            .is_some_and(|x| x.kind == TokenKind::Word && matches!(x.text, "und" | "oder"));
    if follows_and_or {
        let Some(n) = (k + 3..s.toks.len()).find(|&j| s.toks[j].kind != TokenKind::Space) else {
            return false;
        };
        return s.toks[n].kind == TokenKind::Word
            && s.wort(n).is_some_and(|w| is_kompositum(ctx, w));
    }
    if !follows_komma {
        return false;
    }
    for j in (k + 2)..(k + 14).min(s.toks.len()) {
        let t = &s.toks[j];
        if t.kind == TokenKind::Punct && matches!(t.text, "." | "!" | "?" | ";" | ":") {
            break;
        }
        if t.kind == TokenKind::Word && s.wort(j).is_some_and(|w| is_kompositum(ctx, w)) {
            return true;
        }
    }
    false
}

/// RA (Runde 3): Kompositumtest ohne Kompositazerlegung im Lexikon (ergaenzung.rs). Ein großgeschriebenes Wort ist ein Kompositum, wenn ein
/// Schlussteil von mindestens sechs Buchstaben im Lexikon als Substantiv oder Infinitiv belegt ist und davor mindestens drei Buchstaben
/// stehen („Radfahren“: „Rad“ und „fahren“). Komplexität O(L · K).
fn is_kompositum(ctx: &Ctx, word: &Wd) -> bool {
    if word.declared || word.truncated || !word.first_upper() {
        return false;
    }
    let zeichen: Vec<char> = word.text.chars().collect();
    if zeichen.len() < 9 || !zeichen.iter().all(|c| c.is_alphabetic()) {
        return false;
    }
    (3..=zeichen.len() - 6).any(|i| {
        let klein: String = zeichen[i..].iter().collect::<String>().to_lowercase();
        // Substantive sind im Lexikon großgeschrieben belegt, Infinitive kleingeschrieben (wie in ergaenzung.rs, substantiv_gross).
        let mut rest = klein.chars();
        let gross: String = match rest.next() {
            Some(c) => c.to_uppercase().chain(rest).collect(),
            None => return false,
        };
        let as_substantiv = ctx.lex.analyze(&gross, false, ctx.region);
        let as_form = ctx.lex.analyze(&klein, false, ctx.region);
        (as_substantiv.flags & analysis_flags::TRUNCATED == 0
            && as_substantiv
                .candidates
                .iter()
                .any(|c| c.tag.starts_with("SUB")))
            || (as_form.flags & analysis_flags::TRUNCATED == 0
                && as_form.candidates.iter().any(|c| tags::ver_inf(&c.tag)))
    })
}

/// Prüft einen Satz auf den ungepaarten Gedankenstrich. Keine Meldung bei Unklarheit.
pub fn check(ctx: &mut Ctx, seg: &Segmentation, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0001") else {
        return;
    };
    if s.satz.terminal != u32::from('.')
        || s.rede_or_mention()
        || s.has_zeichen(AUSSCHLUSS)
        || s.has_zeichen(&[",", "-", "\u{2011}", "\u{2010}"])
    {
        return;
    }
    let n = s.toks.len();
    let striche: Vec<usize> = (0..n)
        .filter(|&k| s.toks[k].kind == TokenKind::Punct && STRICH.contains(&s.toks[k].text))
        .collect();
    let [d] = striche.as_slice() else { return };
    let d = *d;
    // RA (Runde 3, Koordinator): Listenzeichen und Trennstriche einer Aufzählung sind keine Gedankenstriche (Strukturschicht).
    if struktur::in_aufzaehlung(ctx.text, seg, s.satz.tok_start as usize + d) {
        return;
    }
    if d == 0
        || d + 1 >= n
        || s.toks[d - 1].kind != TokenKind::Space
        || s.toks[d + 1].kind != TokenKind::Space
    {
        return;
    }
    // Vor dem Strich steht ein Wort (kein Satzanfang, keine Redeeinleitung).
    let Some(before) = s.before(d) else { return };
    if s.toks[before].kind != TokenKind::Word {
        return;
    }
    // Satzende: Punkt als letztes Token, davor direkt ein Wort (kein Auslassungspunkt).
    let Some(ende) = s.last() else { return };
    if s.toks[ende].kind != TokenKind::Punct || s.toks[ende].text != "." {
        return;
    }
    let Some(p_k) = s.before(ende) else { return };
    if p_k <= d || s.toks[p_k].kind != TokenKind::Word {
        return;
    }
    // Links vom Strich: alle Wörter; das erste finite Verb muss in Zweitstellung stehen (Konstituente vor dem Verb).
    let mut a: Vec<Wd> = Vec::new();
    for k in (0..d).filter(|&k| matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number)) {
        let Some(w) = s.wort(k) else { return };
        a.push(w.clone());
    }
    let Some(f_pos) = a.iter().position(|w| w.any_finite()) else {
        return;
    };
    let Some(f) = a.get(f_pos) else { return };
    // Nach einer Konstituente kann das Verb kein Imperativ sein; eine finite Lesart genügt daher.
    if !f.any_finite() || f.has_tag(|t| t.starts_with("VER:MOD")) || constituent(&a) != f_pos {
        return;
    }
    // Rechts vom Strich bis zum Satzende: höchstens vier Wörter ohne finite Lesart, danach die Verbpartikel am Ende.
    let right: Vec<usize> = ((d + 1)..ende)
        .filter(|&k| matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number))
        .collect();
    if right.last() != Some(&p_k) || right.len() < 2 || right.len() > 5 {
        return;
    }
    let Some(p) = s.wort(p_k) else { return };
    if !p.has_tag(|t| t.starts_with("ZUS")) || p.any_finite() || p.declared {
        return;
    }
    // Der Einschub besteht nur aus Adverbien oder Adjektiven (kein Nomen: „einen – Oldenburger vor“ ist ein
    // Erwartungswechsel nach § 77 E1 und bleibt ohne Befund).
    for &k in &right[..right.len() - 1] {
        let Some(w) = s.wort(k) else { return };
        if w.any_finite()
            || w.declared
            || w.first_upper()
            || !w.has_tag(|t| tags::any_prefix(t, &["ADV", "ADJ"]))
        {
            return;
        }
    }
    // Die zusammengesetzte finite Form ist im Lexikon belegt (Lesart Verb, finit).
    let kombi = format!("{}{}", p.lower(), f.lower());
    let belege = ctx.lex.analyze(&kombi, false, ctx.region);
    if belege.flags & analysis_flags::TRUNCATED != 0 {
        return;
    }
    if !belege
        .candidates
        .iter()
        .any(|c| c.tag.starts_with("VER") && tags::finite(&c.tag).is_some())
    {
        return;
    }
    let dash = &s.toks[d];
    let partikel = &s.toks[p_k];
    let mut finding = Finding {
        rule: regel,
        start: dash.start,
        end: dash.end,
        insertion: partikel.start,
        related: vec![(partikel.start, partikel.end)],
        repl: Vec::new(),
        konfidenz: KONF_HINWEIS_0001,
        evidence: vec![
            ev("anchor", "–"),
            ev("structure", "einschub"),
            ev("verb", f.text),
            ev("verb2", p.text),
            ev("expected", "–"),
        ],
    };
    finding.evidence.push(ev("bedeutung", "offen"));
    ctx.push_with_kind(finding, Kind::Hint);
}
