// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0006 (Großschreibung nach dem Doppelpunkt vor einem selbstständigen Satz), vorbehaltlich C0.
// GL-2a (Glossarzeile 14.22). Normbezug: Q-N01 RW2024 § 75 E3 (Z. 15025–15036: Sätze und Satzäquivalente nach dem Doppelpunkt
// werden mit großem Anfangsbuchstaben geschrieben; Beispiel „Er hatte Angst vor der Verhandlung: Vermutlich würde ihm niemand
// glauben.“, Z. 15034–15036). Auslösung nur bei genau einem Doppelpunkt im Satz, der nicht zwischen Ziffern steht. Das erste Wort
// nach dem Doppelpunkt ist kleingeschrieben und ein Subjektpronomen (er, sie, es, wir, ihr, ich, du, man). Das zweite Wort ist
// eindeutig finit (Verbzweitstellung). Danach folgt bis zum Satzende kein Komma, Semikolon und kein weiterer Doppelpunkt (sonst
// Aufzählung der Ankündigung: Mehrdeutigkeit, kein Befund). Vor dem Doppelpunkt steht ein finites Verb (Ankündigung eines Satzes).
// Ausgeschlossen: direkte Rede, Erwähnungen, Anführungszeichen im Satz. Epoche: nur modern (wie OG-DE-KOMMA-0012); historische
// Schreibungen schweigen. Befundart Hinweis (H, Konfidenz 850) nach RK-D-003 (Katalog Teil D): der Ganzsatz nach dem Doppelpunkt
// ist kein Fehler, der Fehler (E) gehört zur direkten Rede (OG-DE-ORTHO-0041). Komplexität je Satz O(T + W).
// RK24 P1 RED (ORTH-E-029, Version 2): Auch in wörtlicher Rede (Doppelpunkt und Satz innerhalb derselben Rede); Subjekt ist ein Personal-,
// Indefinit- oder Demonstrativpronomen mit passender finiter Form (auch der Infinitivform gleich: wir freuen) oder eine Nominalgruppe aus
// kleingeschriebenem Artikel und Nomen (das Haus lebte); das Verb vor dem Doppelpunkt braucht nur eine finite Lesart; Kommas hinter dem Verb
// sind erlaubt. Befundart bleibt Hinweis (RK-D-003; in älteren Romanen steht nach dem Doppelpunkt oft klein).
use super::sicht::Sicht;
use crate::contract::{token_flags, EditSafety, Kind, Replacement, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Anführungszeichen (Rede, Zitat, Erwähnung): ein Satz mit einem dieser Zeichen bleibt ohne Befund.
const ANFUEHRUNG: &[&str] = &["„", "“", "”", "«", "»", "\"", "‚", "‘", "’", "‹", "›"];
/// Konfidenz des Hinweises (Tausendstel, 850 = wahrscheinlich). Die Bedeutung entscheidet, ob nach dem Doppelpunkt ein Satz folgt.
const KONF_HINWEIS_0006: u16 = 850;

/// Prüft einen Satz auf ein kleingeschriebenes Subjektpronomen nach dem Doppelpunkt. O(T + W).
pub fn check(ctx: &mut Ctx, s: &Sicht) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0006") else {
        return;
    };
    if !epoche_modern(ctx) {
        return;
    }
    // Rede: erlaubt, wenn der Doppelpunkt und das erste Wort danach innerhalb derselben wörtlichen Rede stehen (RK24 P1); Erwähnungen nie.
    let anfuehrung = s.toks.iter().any(|t| ANFUEHRUNG.contains(&t.text));
    if s.toks.iter().any(|t| t.flags & token_flags::MENTION != 0) {
        return;
    }
    let in_rede = s.rede_or_mention();
    if (in_rede || anfuehrung) && !in_rede {
        return;
    }
    let doppel: Vec<usize> = (0..s.toks.len())
        .filter(|&k| s.toks[k].kind == TokenKind::Punct && s.toks[k].text == ":")
        .collect();
    let [k] = doppel.as_slice() else { return };
    let k = *k;
    // Kein Zeitdoppelpunkt („18:30“) und kein Doppelpunkt ohne Wort davor oder danach.
    let Some(before) = s.before(k) else { return };
    if s.toks[before].kind != TokenKind::Word {
        return;
    }
    let Some(after) = s.afterwards(k) else { return };
    if s.toks[after].kind != TokenKind::Word {
        return;
    }
    let Some(w1) = s.wort(after) else { return };
    if w1.first_upper() || w1.declared {
        return;
    }
    if in_rede
        && (s.toks[k].flags & token_flags::IN_SPEECH == 0
            || s.toks[after].flags & token_flags::IN_SPEECH == 0)
    {
        return;
    }
    // Der Satz nach dem Doppelpunkt beginnt mit einem Subjektpronomen oder einer Artikel-Nominalgruppe, danach folgt das finite Verb.
    let Some(verb) = ganzsatz_verb(s, after, w1) else {
        return;
    };
    let w2 = s.wort(verb).map_or(w1, |w| w);
    // Nach dem Doppelpunkt kein Semikolon und kein weiterer Doppelpunkt (sonst Aufzählung der Ankündigung); in der Rede nur bis zum
    // schließenden Anführungszeichen (dahinter folgt der Begleitsatz).
    let rede_end = if in_rede {
        (k + 1..s.toks.len())
            .find(|&j| {
                s.toks[j].kind == TokenKind::Punct
                    && matches!(s.toks[j].text, "“" | "”" | "«" | "\"")
            })
            .unwrap_or(s.toks.len())
    } else {
        s.toks.len()
    };
    if s.toks[k + 1..rede_end]
        .iter()
        .any(|t| t.kind == TokenKind::Punct && matches!(t.text, ";" | ":"))
    {
        return;
    }
    // Ein Komma hinter dem Verb ist nur dann unschädlich, wenn ein Nebensatz folgt (… wir wissen, wo du wohnst); folgt ein weiterer Hauptsatz, ist es
    // eine Aufzählung von Sätzen („drei Gründe: er war müde, er war krank“), deren Anfänge je nach Lesart klein bleiben.
    for j in k + 1..rede_end {
        if s.toks[j].kind == TokenKind::Punct && s.toks[j].text == "," {
            let nebensatz = s.afterwards(j).is_some_and(|n| {
                s.toks[n].kind == TokenKind::Word
                    && super::p1red::SUBJUNKTION.contains(&s.toks[n].text.to_lowercase().as_str())
            });
            if !nebensatz {
                return;
            }
        }
    }
    // Vor dem Doppelpunkt steht ein finites Verb: die Ankündigung ist ein Satz, keine Überschriftenzeile.
    if !s
        .worte()
        .iter()
        .filter(|&&j| j < k)
        .any(|&j| s.wort(j).is_some_and(|w| w.any_finite()))
    {
        return;
    }
    // Ältere Schreibung (daß, Thür …): Kleinschreibung nach dem Doppelpunkt war dort üblich. Die Befunde der Version 1 (alter Pfad: Pronomen er, sie, es,
    // wir, ihr, ich, du, man, eindeutig finites Verb, kein Komma hinter dem Doppelpunkt, keine Rede) bleiben unverändert; nur die in Version 2 neuen Pfade
    // schweigen in älteren Texten.
    let alter_pfad = !in_rede
        && matches!(
            w1.text,
            "er" | "sie" | "es" | "wir" | "ihr" | "ich" | "du" | "man"
        )
        && clearly_finite(w2)
        && !s.toks[k + 1..]
            .iter()
            .any(|t| t.kind == TokenKind::Punct && matches!(t.text, "," | ";" | ":"))
        && s.worte()
            .iter()
            .filter(|&&j| j < k)
            .any(|&j| s.wort(j).is_some_and(|w| clearly_finite(w)));
    if !alter_pfad && super::p1red::old_spelling_text(ctx.text) {
        return;
    }
    let mut zeichen = w1.text.chars();
    let Some(first) = zeichen.next() else { return };
    let grossgeschrieben: String = first.to_uppercase().chain(zeichen).collect();
    // RK-D-003: der Ganzsatz nach dem Doppelpunkt ist ein Hinweis (H). „bedeutung offen“ steuert die Erklärung des Hinweises.
    let finding = Finding {
        rule: regel,
        start: w1.start,
        end: w1.end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: grossgeschrieben,
            safety: EditSafety::SingleToken,
        }],
        konfidenz: KONF_HINWEIS_0006,
        evidence: vec![
            ev("anchor", w1.text),
            ev("verb", w2.text),
            ev("structure", "colon-sentence"),
            ev("expected", "capital"),
            ev("bedeutung", "offen"),
        ],
    };
    ctx.push_with_kind(finding, Kind::Hint);
}

/// Person und Zahl, die das Verb zum Subjektpronomen haben muss (Kleinschreibung); None, wenn das Wort kein Subjektpronomen der Liste ist.
fn pronomen_form(p: &str) -> Option<(u8, &'static [&'static str])> {
    Some(match p {
        "ich" => (b'1', &["SIN"]),
        "du" => (b'2', &["SIN"]),
        "wir" => (b'1', &["PLU"]),
        "ihr" => (b'2', &["PLU"]),
        "sie" => (b'3', &["SIN", "PLU"]),
        "alle" => (b'3', &["PLU"]),
        "er" | "es" | "man" | "niemand" | "jemand" | "keiner" | "jeder" | "alles" | "nichts"
        | "etwas" | "das" | "dies" => (b'3', &["SIN"]),
        _ => return None,
    })
}

/// Das finite Verb des Ganzsatzes hinter dem Doppelpunkt: unmittelbar hinter dem Subjektpronomen (mit passender Person und Zahl, auch bei
/// Formen, die dem Infinitiv gleichen), oder hinter einer Nominalgruppe aus kleingeschriebenem Artikel, Adjektiven und Nomen (eindeutig finit).
/// None, wenn kein Ganzsatz erkennbar ist.
fn ganzsatz_verb(s: &Sicht, nach: usize, w1: &crate::rules::words::Wd) -> Option<usize> {
    let n2 = s.afterwards(nach)?;
    if let Some((person, numbers)) = pronomen_form(w1.text) {
        let w2 = s.wort(n2)?;
        if w2.declared || s.toks[n2].kind != TokenKind::Word {
            return None;
        }
        // „das“ und „dies“ können auch einen Artikel mit Nomen einleiten (das Haus lebte): dann gilt die Nominalgruppe unten.
        let artikel_possible = matches!(w1.text, "das" | "dies") && w2.first_upper();
        // „das“ und „dies“ sind auch Artikel und Demonstrativ vor einem Nomen: das Verb muss eindeutig finit sein.
        let unambiguous = clearly_finite(w2);
        let fits = w2.an.iter().any(|a| {
            crate::rules::tags::finite(&a.tag)
                .is_some_and(|f| f.person == person && numbers.contains(&f.number))
        });
        let without_nomen = !w2
            .an
            .iter()
            .any(|a| crate::rules::tags::clearly_cat(&a.tag));
        if unambiguous || (fits && without_nomen && !matches!(w1.text, "das" | "dies")) {
            return Some(n2);
        }
        if !artikel_possible {
            return None;
        }
    }
    // Artikel-Nominalgruppe: kleingeschriebener Artikel oder Possessivpronomen, dann Adjektive, ein Nomen, das finite Verb.
    if !w1.has_tag(|t| t.starts_with("ART:") || t.starts_with("PRO:POS")) {
        return None;
    }
    let mut j = n2;
    for _ in 0..3 {
        let w = s.wort(j)?;
        if s.toks[j].kind != TokenKind::Word || w.declared {
            return None;
        }
        if w.first_upper() && w.has_tag(|t| t.starts_with("SUB:")) {
            let v = s.afterwards(j)?;
            let wv = s.wort(v)?;
            return if s.toks[v].kind == TokenKind::Word
                && !wv.declared
                && !wv.first_upper()
                && clearly_finite(wv)
            {
                Some(v)
            } else {
                None
            };
        }
        if w.first_upper() || !w.has_tag(|t| t.starts_with("ADJ")) {
            return None;
        }
        j = s.afterwards(j)?;
    }
    None
}
