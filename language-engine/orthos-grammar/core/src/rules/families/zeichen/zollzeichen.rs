// W7-GrammatikEngine Paket 7b (K48, OG-DE-ZEICHEN-0038; Katalog RK-E-092 und Typografie G10), vorbehaltlich C0.
// Das Zollzeichen ″ (U+2033) steht an der Stelle einer Anführung: als Öffner vor einem Wort („…) oder als Schließer nach einem
// Wort („…“). Befund am Zeichen, Ersatz „„“ (U+201E) bzw. „““ (U+201C). Befundart Fehler mit Konfidenz 800 (wahrscheinlicher
// Fehler, G34): die Zeichenwahl ist eindeutig, doch die Anführung im Text kann Absicht sein. Kein Befund bei Zollangaben nach einer
// Ziffer (5″ Zoll) und bei Stellen ohne Öffner- oder Schließerkontext (zwischen Ziffern, im Wort).
// Gerade Anführungszeichen (") und englische Anführungszeichen (“ ”) sind nicht Gegenstand dieser Regel (Katalog RK-E-092: Art O).
// Lesen: Zeichenfolge des Satzes (Byte-Bereich Satz) und die Nachbarzeichen. Keine Tokenisierung.
use crate::contract::{EditSafety, Kind, Replacement, Sentence};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

const REGEL_0038: &str = "OG-DE-ZEICHEN-0038";
/// Zollzeichen U+2033 (3 Byte in UTF-8).
const ZOLL: char = '\u{2033}';
/// Konfidenz des wahrscheinlichen Fehlers (Art E?, G34: wahrscheinlicher Fehler, Anzeige mit Kennzeichnung).
const KONF_0038: u16 = 800;

/// Zeichen, nach denen ein Öffner stehen kann (Satzanfang, Leerraum, Klammer, Gedankenstrich, Anführung).
fn opener_before(c: Option<char>) -> bool {
    match c {
        None => true,
        Some(c) => {
            c.is_whitespace()
                || matches!(
                    c,
                    '(' | '[' | '–' | '—' | '-' | '/' | '„' | '‚' | '«' | '»' | '‘'
                )
        }
    }
}

/// Zeichen, nach denen ein Schließer steht (Wort, Satzzeichen).
fn closer_before(c: Option<char>) -> bool {
    match c {
        None => false,
        Some(c) => c.is_alphanumeric() || matches!(c, '.' | ',' | '!' | '?' | '…' | ')' | ']'),
    }
}

/// Zeichen, nach denen ein Öffner ein Wort beginnt.
fn word_afterwards(c: Option<char>) -> bool {
    c.is_some_and(|c| c.is_alphanumeric())
}

/// Zeichen, vor denen ein Schließer steht (Leerraum, Satzzeichen, Satzende).
fn closer_afterwards(c: Option<char>) -> bool {
    match c {
        None => true,
        Some(c) => {
            c.is_whitespace() || matches!(c, '.' | ',' | '!' | '?' | ';' | ':' | ')' | ']' | '…')
        }
    }
}

/// Prüft die Zollzeichen eines Satzes als Anführungszeichen. Ersatz „„“ oder „““ je nach Lage.
pub fn check(ctx: &mut Ctx, satz: &Sentence) {
    let Some(regel) = rule_index(REGEL_0038) else {
        return;
    };
    let text = ctx.text;
    let (s0, e0) = (satz.start as usize, satz.end as usize);
    let Some(section) = text.get(s0..e0) else {
        return;
    };
    for (off, c) in section.char_indices() {
        if c != ZOLL {
            continue;
        }
        let pos = s0 + off;
        let before = text.get(..pos).and_then(|t| t.chars().next_back());
        let afterwards = text
            .get(pos + ZOLL.len_utf8()..)
            .and_then(|t| t.chars().next());
        // Zollangabe: Ziffer direkt davor (5″ Zoll, 10″).
        if before.is_some_and(|d| d.is_ascii_digit()) {
            continue;
        }
        let (replacement, anker) = if opener_before(before) && word_afterwards(afterwards) {
            ("„", "oeffner")
        } else if closer_before(before) && closer_afterwards(afterwards) {
            ("“", "schliesser")
        } else {
            continue;
        };
        let b = Finding {
            rule: regel,
            start: pos as u32,
            end: (pos + ZOLL.len_utf8()) as u32,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: replacement.to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_0038,
            evidence: vec![
                ev("anchor", &ZOLL.to_string()),
                ev("expected", replacement),
                ev("structure", anker),
            ],
        };
        ctx.push_with_kind(b, Kind::Error);
    }
}
