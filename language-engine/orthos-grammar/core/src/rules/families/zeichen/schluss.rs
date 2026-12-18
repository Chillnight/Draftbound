// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0005 (Schlusszeichen fehlt am Absatzende), vorbehaltlich C0.
// Norm: Q-N01 RW2024 § 67 (der Punkt kennzeichnet den vollständigen Abschluss eines selbstständigen Satzes in fortlaufenden
// Texten; Z. 12067–12125). Ausgelöst nur bei einem vollständigen finiten Satz mit Großschreibung am Anfang, mindestens acht
// Wörtern, ohne jedes Schlusszeichen am Absatzende. Ausgeschlossen: Überschriften, Listen, Satzäquivalente (kein finites
// Verb), Rede und Erwähnungen, Verse und Zeilenumbrüche im PDF-Text (Fortsetzung am Absatzanfang oder im folgenden Absatz,
// großgeschriebenes Funktionswort mitten im Satz), Sätze mit Klammer, Strich, Doppelpunkt oder Semikolon, unvollständige
// Enden (Artikel, Präposition, Konjunktion, flektiertes Attribut) und Sätze, deren letzter Teilsatz kein finites Verb hat.
// Fragen ohne Zeichen behandelt OG-DE-ZEICHEN-0002. Komplexität O(T + W · K) je Satz.
// GL-P2 (Opus, MERLIN-Fehlalarm): Zahlen, ein Punkt innerhalb des Blocks, großgeschriebene Funktionswörter mitten im Block und
// eine Namenszeile am Ende sind Briefteile oder Satzäquivalente (Anschrift, Datum, Gruß); sie erzeugen keinen Befund. Nur ein
// finites Verb in Kleinschreibung zählt als Satzkern. Runde 2: Im Fließtext sicher (900), bei langen Einzelsätzen Option (850).
use super::sicht::{Sicht, AUSSCHLUSS, GROSS_FUNKTION, STRICH};
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::struktur;
use crate::rules::tags;
use crate::rules::{ev, rule_index, Ctx, Finding};

/// Konfidenz (Tausendstel): Certain (900), GL-P2 Runde 2: Fließtext mit mehreren Sätzen oder üblicher Satzlänge (RW2024 § 67).
const KONF_0005: u16 = 900;
/// Option (GL-P2 Runde 2): Schlusszeichen bei einem langen Einzelsatz; Konfidenz unter 900, kein Fehler.
const KONF_HINWEIS_0005: u16 = 850;

/// Die kleingeschriebene Form des Wortes hat eine Funktionswort-Lesart (Präposition, Konjunktion, Artikel, Pronomen, Negation).
/// GL-P2: Großgeschrieben mitten im Block zeigt das einen Zeilenanfang an (Briefteil), keinen Satzanfang.
fn klein_funktionswort(ctx: &Ctx, w: &crate::rules::words::Wd) -> bool {
    ctx.lex
        .analyze(&w.lower(), false, ctx.region)
        .candidates
        .iter()
        .any(|c| tags::any_prefix(&c.tag, &["PRP", "KON", "ART", "PRO", "NEG"]))
}

/// Prüft einen Satz ohne Schlusszeichen am Absatzende. `fortsetzung`: der Absatz beginnt oder endet mit einer Fortsetzung
/// (Kleinwort oder Satzzeichen am Absatzanfang bzw. im folgenden Absatz); der Umbruch ist dann ein Zeilenende im
/// Quelltext (PDF-Text), kein Absatzende.
pub fn check(
    ctx: &mut Ctx,
    seg: &Segmentation,
    s: &Sicht,
    continuation: bool,
    sequence_satzanfang: bool,
) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0005") else {
        return;
    };
    // B-E2 (Katalog RK-E-001, E1901 stumm): Schreibung 1901 kennt diesen Befund nicht.
    if !crate::rules::epoche_modern(ctx) {
        return;
    }
    if s.satz.terminal != 0
        || continuation
        || !sequence_satzanfang
        || s.rede_or_mention()
        || s.has_zeichen(AUSSCHLUSS)
        || s.has_zeichen(STRICH)
        || s.has_zeichen(&["-", "\u{2011}", "\u{2010}"])
    {
        return;
    }
    if s.toks.iter().any(|t| t.kind == TokenKind::SoftBreak) {
        return;
    }
    let Some(ende) = s.last() else { return };
    if s.toks[ende].kind != TokenKind::Word {
        return;
    }
    let worte = s.worte();
    // Mindestens acht Wörter: kürzere Zeilen sind häufig Verse oder Überschriften.
    if worte.len() < 8 {
        return;
    }
    // GL-P2 (Zeilen- und Satzstruktur): Zahlen (Anschrift, Datum), ein Punkt im Block (Abkürzung), ein großgeschriebenes
    // Funktionswort mitten im Block (Zeilenanfang) und eine Namenszeile am Ende sind Satzäquivalente oder Briefteile.
    // Sie brauchen kein Schlusszeichen (RW2024 § 67) und erzeugen keinen Befund, auch keinen Hinweis.
    if s.toks
        .iter()
        .any(|t| t.kind == TokenKind::Number || (t.kind == TokenKind::Punct && t.text == "."))
    {
        return;
    }
    if worte.iter().skip(1).any(|&k| {
        s.wort(k)
            .is_some_and(|w| w.first_upper() && klein_funktionswort(ctx, w))
    }) {
        return;
    }
    let n = worte.len();
    if [worte[n - 1], worte[n - 2]]
        .iter()
        .all(|&k| s.wort(k).is_some_and(|w| w.first_upper()))
    {
        return;
    }
    // Großgeschriebenes Funktionswort mitten im Satz (etwa „Erde Und spricht“): Vers oder Titelzeile, kein Erzähltext.
    if worte.iter().skip(1).any(|&k| {
        s.wort(k)
            .is_some_and(|w| w.first_upper() && GROSS_FUNKTION.contains(&w.lower().as_ref()))
    }) {
        return;
    }
    let Some(&w0) = worte.first() else { return };
    if s.erstes() != Some(w0) {
        return;
    }
    let Some(erstes) = s.wort(w0) else { return };
    if !erstes.first_upper() || erstes.declared {
        return;
    }
    // Ein finites Verb am Satzanfang kann eine Frage oder eine Verbstellung ohne Partikel sein: kein Punkt vorschlagen.
    if erstes.any_finite() {
        return;
    }
    // Ein finites Verb muss vorkommen, und der letzte Teilsatz (nach dem letzten Komma) braucht eines.
    let mut irgendein = false;
    for &k in &worte {
        let Some(w) = s.wort(k) else { return };
        if w.declared {
            return;
        }
        irgendein |= clearly_finite(w) && !w.first_upper();
    }
    if !irgendein {
        return;
    }
    let after_komma = (0..s.toks.len())
        .rev()
        .find(|&k| s.toks[k].kind == TokenKind::Punct && s.toks[k].text == ",")
        .map_or(0, |k| k + 1);
    let last_part_verb = worte.iter().filter(|&&k| k >= after_komma).any(|&k| {
        s.wort(k)
            .is_some_and(|w| clearly_finite(w) && !w.first_upper())
    });
    if !last_part_verb {
        return;
    }
    // Unvollständige Enden: Artikel, Possessivum, Präposition, Konjunktion, Negation oder ein flektiertes Attributadjektiv
    // („den“, „sein“, „vollen“) verlangen ein Bezugswort und sind kein Satzende.
    let Some(lw) = s.wort(ende) else { return };
    if lw.has_tag(|t| tags::any_prefix(t, &["ART", "PRO:POS", "PRP", "KON", "NEG"])) {
        return;
    }
    // Flektierte Form (Endung -e, -en, -er, -em, -es) als Adjektiv oder Partizip ohne prädikative Lesart: attributiv.
    let lw_klein = lw.lower();
    let inflected = ["e", "en", "er", "em", "es"]
        .iter()
        .any(|e| lw_klein.ends_with(e));
    let attributiv = inflected
        && lw.has_tag(|t| t.starts_with("ADJ") || t.starts_with("PA2"))
        && !lw.has_tag(|t| t.starts_with("ADJ:PRD"));
    if attributiv {
        return;
    }
    let lt = &s.toks[ende];
    // GL-P2 Runde 2: Nur Fließtext (Prosa) verlangt ein Schlusszeichen. Überschrift, Liste, Brief, Dialog und Zeile ohne Finitum
    // bleiben ohne Befund. Im Fließtext ist der Punkt sicher, wenn der Absatz mehrere Sätze hat oder der Satz höchstens 40 Wörter
    // hat; bei einem langen Einzelsatz bleibt es eine Option (G24).
    if struktur::absatzart(ctx.text, seg, &s.satz) != struktur::Absatzart::Prosa {
        return;
    }
    let sicher = struktur::paragraph_has_several_saetze(seg, &s.satz) || worte.len() <= 40;
    let mut finding = Finding {
        rule: regel,
        start: lt.end,
        end: lt.end,
        insertion: lt.end,
        related: Vec::new(),
        repl: vec![Replacement {
            value: ".".to_string(),
            safety: EditSafety::MinimalInsert,
        }],
        konfidenz: if sicher { KONF_0005 } else { KONF_HINWEIS_0005 },
        evidence: vec![
            ev("anchor", lt.text),
            ev("structure", "schluss"),
            ev("expected", "."),
        ],
    };
    if sicher {
        ctx.push(finding);
    } else {
        finding.evidence.push(ev("bedeutung", "offen"));
        ctx.push_with_kind(finding, Kind::Option);
    }
}
