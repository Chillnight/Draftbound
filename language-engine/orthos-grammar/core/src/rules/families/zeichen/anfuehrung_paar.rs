// W7-GrammatikEngine J-1 (Gruppe B), vorbehaltlich C0: Regel OG-DE-ZEICHEN-0017 (Anführungszeichen ungepaart).
// Herkunft: LT DE_UNPAIRED_QUOTES (GenericUnpairedQuotesRule, LGPL-2.1, G30); Umsetzung neu nach dem Fachurteil (G27).
// Lauf je Absatz (der Adapter setzt Anführungs- und Klammerzustände an Absatzgrenzen zurück): ein Stapel je Absatz.
// Paarung nach LT-Index: „↔“, »↔«, «↔», "↔", '↔', ‚↔‘, ›↔‹, ‹↔›. Symmetrische Zeichen (" ' « » ‹ ›) öffnen, wenn sie nach Leerraum,
// Satzanfang oder einem öffnenden Zeichen stehen, sonst schließen (sie schließen auch, wenn das oberste Element sie erwartet).
// Ein gleiches Zeichen, das bei offenem Öffner gleicher Art erneut öffnet, macht den früheren Öffner ungepaart (LT
// removeAllOpenInnerQuotes). Apostrophe (Wort endet direkt vor dem Zeichen, kein Wort folgt) und Zollzeichen (Ziffer direkt davor)
// zählen nicht. Romanprosa: ein Öffner am Absatzende ist korrekt, wenn der nächste Absatz wieder mit einem öffnenden Zeichen beginnt
// (Fortsetzung wörtlicher Rede). Befund: error für sichere Fälle (nicht symmetrisch, kein Fortsetzungszeichen); symmetrische Zeichen,
// Absatzübergriffe, Innen-Schachtelungen gleicher Zeichen und Schließer am Absatzanfang nur als Hinweis (G24; Innen: Entscheidung Opus, Runde 2).
// F8b (rule version 8): the inch sign follows the speech run (L6 in dialect-dialogue.mjs). A straight double mark directly behind a number is an
// inch sign only while no straight pair is open; with one open it closes that pair („Er kam "um 5" und ging“ is a pair), unless a later
// straight mark in closing position closes it („"Das Fahrrad hat 26" Räder."“: the inch sign stands inside the speech).
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, Token, TokenKind};
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

use super::apostroph_anfuehrung::{is_apostrophe_not_quote, sentence_token_end};
use super::quote_role::{quote_role_in_text, QuoteRole};
use crate::segment::low_mark_as_apostrophe;

/// Konfidenz sicherer Fehler (certain).
const KONF_FEHLER: u16 = 900;
/// Konfidenz von Hinweisen (unter 900).
const KONF_HINWEIS: u16 = 850;
/// Längengrenze (Zeichen) für die Markierung vom Öffner bis zum Absatzende (Paket 4a, K19). Darüber nur das letzte Zeichen.
const KURZ_ABSATZ_ZEICHEN: usize = 120;
/// Konfidenz wahrscheinlicher Fehler (800, Art E?, G34): offener Öffner am Absatzende nach Satzschluss (K19, Paket 3a). Ältere
/// Romane setzen die Rede über Absätze ohne erneutes Öffnungszeichen fort; deshalb nicht Art E (Entscheidung Paket 3a, Messung).
const KONF_WAHRSCHEINLICH_K19: u16 = 800;

/// Anführungszeichen, die im Satzfluss als Zeichen geprüft werden.
const ZEICHEN: &[&str] = &["„", "“", "”", "\"", "«", "»", "'", "‚", "‘", "‹", "›"];
/// Symmetrische Zeichen (öffnend oder schließend je nach Stellung).
const SYMMETRISCH: &[&str] = &["\"", "'", "«", "»", "‹", "›"];
/// Öffnende Zeichen (ein Absatz, der mit einem solchen Zeichen beginnt, setzt die Rede fort).
const OEFFNEND: &[&str] = &["„", "»", "«", "\"", "'", "‚", "‹", "›"];

/// Gegenstück je Zeichen (LT-Paarung nach Index, G30).
fn gegenstueck(c: &str) -> &'static str {
    match c {
        "„" => "“",
        "“" => "„",
        "»" => "«",
        "«" => "»",
        "‚" => "‘",
        "‘" => "‚",
        "›" => "‹",
        "‹" => "›",
        "'" => "'",
        _ => "\"",
    }
}

/// Symmetrisches Zeichen?
fn symmetrisch(c: &str) -> bool {
    SYMMETRISCH.contains(&c)
}

/// Nur schließend: „““ und „‘“.
fn only_closing(c: &str) -> bool {
    matches!(c, "“" | "”" | "‘")
}

/// Text eines Tokens.
fn tok_text<'t>(text: &'t str, t: &Token) -> &'t str {
    text.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// Kein Anführungszeichen: Apostroph hinter einem Wort ohne folgendes Wort (hab’),
/// Elision am Wortanfang in der Umgangssprache („'n Blödsinn“, „'s“), und ein Guillemet als freistehendes Trennzeichen
/// (Leerraum davor und danach, „steigern » Tipps“).
fn kein_anfuehrungszeichen(text: &str, seg: &Segmentation, k: usize) -> bool {
    let t = &seg.tokens[k];
    let c = tok_text(text, t);
    let before = if k >= 1 { seg.tokens.get(k - 1) } else { None };
    let after = seg.tokens.get(k + 1);
    if matches!(c, "»" | "«" | "‹" | "›")
        && before.is_some_and(|v| v.kind == TokenKind::Space)
        && after.is_some_and(|n| n.kind == TokenKind::Space)
    {
        return true;
    }
    // QG2: U+201A als Apostroph vor einer Klitikform („‚ne“, „‚n“) ist kein öffnendes Anführungszeichen; der Apostroph bleibt aus dem
    // Stapel. Gemeldet wird er von OG-DE-ZEICHEN-0049 (apostroph_anfuehrung.rs).
    if c == "\u{201A}" && is_apostrophe_not_quote(text, seg, k, sentence_token_end(seg, k)) {
        return true;
    }
    // F5b (rule version 7): U+201A between two letters without a closing mark behind it („sagt‚s“) stands for an apostrophe and
    // opens no quotation; reported by OG-DE-ZEICHEN-0049. With a closing mark („rief‚Halt‘ und lief“) it opens a pair as before.
    if low_mark_as_apostrophe(&seg.tokens, text, k) {
        return true;
    }
    // Elision am Wortanfang: gerades oder typografisches Hochkomma vor einem kurzen Kleinwort („‘ne“, „'n“).
    if c == "'" || c == "‘" {
        let elision = after.is_some_and(|n| {
            n.kind == TokenKind::Word
                && n.start == t.end
                && tok_text(text, n).chars().count() <= 3
                && tok_text(text, n).chars().all(|x| x.is_lowercase())
        });
        let after_open = before.is_none_or(|v| {
            matches!(
                v.kind,
                TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak | TokenKind::Punct
            )
        });
        if elision && after_open {
            return true;
        }
    }
    false
}

/// F8b: a straight double mark directly behind a number. Whether it is an inch sign depends on the open pairs and is decided in the stack loop
/// of `check_paragraph`: an inch sign unless a straight pair is open.
fn inch_candidate(text: &str, seg: &Segmentation, k: usize) -> bool {
    let t = &seg.tokens[k];
    tok_text(text, t) == "\""
        && k >= 1
        && seg
            .tokens
            .get(k - 1)
            .is_some_and(|v| v.kind == TokenKind::Number && v.end == t.start)
}

/// Steht das Zeichen an Position k in einer öffnenden Stellung (Anfang, nach Leerraum, Umbruch oder öffnendem Zeichen)?
fn oeffnende_stellung(text: &str, seg: &Segmentation, k: usize) -> bool {
    match k.checked_sub(1).and_then(|j| seg.tokens.get(j)) {
        None => true,
        Some(v) => match v.kind {
            TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak => true,
            TokenKind::Punct => matches!(
                tok_text(text, v),
                "(" | "[" | "„" | "‚" | "»" | "«" | "\"" | "'" | "‹" | "›" | "—" | "–" | "-"
            ),
            _ => false,
        },
    }
}

/// Apostroph-Kandidat: gerades Hochkomma direkt hinter einem Wort und ohne folgendes Wort (hab', Mutter'). Er zählt nur dann
/// nicht als Anführungszeichen, wenn kein gerades Hochkomma geöffnet ist (schließendes Zitat „'good bye'“ bleibt gepaart).
/// Ergebnis: 0 = kein Kandidat, 1 = Apostroph (vor Satzzeichen, nie Anführung), 2 = Kandidat, nur bei offenem geraden Hochkomma
/// Anführung (vor Leerraum oder Absatzende).
fn apostroph_candidate(text: &str, seg: &Segmentation, k: usize) -> u8 {
    let t = &seg.tokens[k];
    if tok_text(text, t) != "'" {
        return 0;
    }
    let vor = if k >= 1 { seg.tokens.get(k - 1) } else { None };
    let nach = seg.tokens.get(k + 1);
    let after_word = nach.is_some_and(|n| n.kind == TokenKind::Word && n.start == t.end);
    if !vor.is_some_and(|v| v.kind == TokenKind::Word && v.end == t.start) || after_word {
        return 0;
    }
    match nach {
        None => 2,
        Some(n)
            if matches!(
                n.kind,
                TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak
            ) =>
        {
            2
        }
        Some(_) => 1,
    }
}

/// Art einer ungepaarten Stelle.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Art {
    /// Öffner, der durch einen erneuten gleichen Öffner oder einen äußeren Schließer ungepaart bleibt.
    Innen,
    /// Schließer ohne Öffner im Absatz.
    Closer,
    /// Schließer am Absatzanfang (Fortsetzung einer Rede aus dem vorherigen Absatz möglich).
    ParagraphCloser,
    /// Öffner am Absatzende ohne Fortsetzung im nächsten Absatz.
    Opener,
    /// Öffner am Absatzende, dessen Absatz klein weitergeht (Umbruch im PDF-Text möglich).
    ParagraphContinuation,
    /// Öffner am Absatzende nach Satzschluss, dessen nächster Absatz nicht öffnet (K19, Paket 3a): wahrscheinlicher Fehler.
    OeffnerSatzschluss,
    /// Gerades Hochkomma oder U+201D als Schließer eines deutschen „ (QG3): richtig ist U+201C.
    FalschesSchliesszeichen,
    /// Gerades Hochkomma oder U+201D als Schließer eines mit U+201A geöffneten halben Anführungszeichens (QG3): richtig ist U+2018.
    FalschesSchliesszeichenEinfach,
}

/// Ein offener Öffner: Ereignisindex, Zeichen des Öffners und Gegenstück.
struct Offen {
    ereignis: usize,
    zeichen: &'static str,
    against: &'static str,
}

/// Prüft die Anführungszeichen des Absatzes ab Token `start` (bis zum nächsten Absatzumbruch).
pub fn check_paragraph(ctx: &mut Ctx, seg: &Segmentation, start: usize) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0017") else {
        return;
    };
    // Abgeschaltete Regel rechnet nichts (Laufzeit, Runde 2; die Befunde würden ohnehin verworfen).
    if ctx.disabled.is_from(regel) {
        return;
    }
    // Schreibung 1996 und 1901: keine Befunde (historische Anführungs- und Schachtelungsformen, wie die übrige Familie ZEICHEN).
    if !epoche_modern(ctx) {
        return;
    }
    let text = ctx.text;
    let ende = (start..seg.tokens.len())
        .find(|&j| seg.tokens[j].kind == TokenKind::BlockBreak)
        .unwrap_or(seg.tokens.len());
    // Letztes Zeichen des Absatzes (kein Leerraum): dort fehlt das schließende Zeichen eines offenen Öffners (Paket 4a, K19).
    let last = (start..ende)
        .rev()
        .find(|&j| !matches!(seg.tokens[j].kind, TokenKind::Space | TokenKind::SoftBreak));
    // Ereignisse: (Token-Index, Zeichen), in Reihenfolge.
    let mut ereignisse: Vec<(usize, &'static str)> = Vec::new();
    // Je Ereignis: Apostroph-Kandidat (wird nur bei offenem geraden Hochkomma als Anführungszeichen gezählt).
    let mut apo: Vec<u8> = Vec::new();
    // Je Ereignis: gerades Doppelzeichen direkt hinter einer Zahl (Zollzeichen, solange kein gerades Paar offen ist).
    let mut inch: Vec<bool> = Vec::new();
    for k in start..ende {
        let t = &seg.tokens[k];
        if t.kind != TokenKind::Punct {
            continue;
        }
        let c = tok_text(text, t);
        let Some(&zeichen) = ZEICHEN.iter().find(|z| **z == c) else {
            continue;
        };
        if kein_anfuehrungszeichen(text, seg, k) {
            continue;
        }
        ereignisse.push((k, zeichen));
        apo.push(apostroph_candidate(text, seg, k));
        inch.push(inch_candidate(text, seg, k));
    }
    let mut stack: Vec<Offen> = Vec::new();
    let mut meldungen: Vec<(usize, Art)> = Vec::new();
    for (i, &(k, c)) in ereignisse.iter().enumerate() {
        // Apostroph (kein offenes gerades Hochkomma): kein Anführungszeichen.
        let apostroph = apo[i];
        if apostroph == 1 || (apostroph == 2 && !stack.iter().any(|o| o.against == "'")) {
            continue;
        }
        // F8b (rule version 8): a straight double mark directly behind a number closes the straight pair that is open; without one it is an
        // inch sign and no quotation mark. Openers above the straight one stay unpaired, as at any other closing mark.
        // The pair stays open for a later mark that closes it: when the next straight double mark of the paragraph (further inch candidates
        // apart) stands in closing position, the candidate is an inch sign inside the speech („"Das Fahrrad hat 26" Räder."“).
        if inch[i] {
            let closed_later = ereignisse
                .iter()
                .enumerate()
                .skip(i + 1)
                .find(|&(j, &(_, mark))| mark == "\"" && !inch[j])
                .is_some_and(|(_, &(later, _))| {
                    quote_role_in_text(text, seg, later) == QuoteRole::Closing
                });
            if closed_later {
                continue;
            }
            if let Some(p) = stack.iter().rposition(|o| o.zeichen == "\"") {
                for o in stack.drain(p + 1..) {
                    meldungen.push((o.ereignis, Art::Innen));
                }
                stack.pop();
            }
            continue;
        }
        // QG3: Steht ein gerades Hochkomma oder U+201D außerhalb einer öffnenden Stellung und ist oben im Stapel ein deutsches „ offen,
        // ist es das falsch gesetzte Schließzeichen dieses Paars (richtig: U+201C), kein neuer Öffner.
        if matches!(c, "\"" | "”")
            && !oeffnende_stellung(text, seg, k)
            && stack.last().is_some_and(|o| o.zeichen == "„")
        {
            stack.pop();
            meldungen.push((i, Art::FalschesSchliesszeichen));
            continue;
        }
        // QG3: Dasselbe für ein mit U+201A geöffnetes halbes Anführungszeichen: richtig ist U+2018, nicht U+201C oder „.
        if matches!(c, "\"" | "”")
            && !oeffnende_stellung(text, seg, k)
            && stack.last().is_some_and(|o| o.zeichen == "‚")
        {
            stack.pop();
            meldungen.push((i, Art::FalschesSchliesszeichenEinfach));
            continue;
        }
        let schliesst_moeglich = stack.iter().rposition(|o| o.against == c);
        let oeffnet = if only_closing(c) {
            false
        } else if symmetrisch(c) {
            // QG5 (M1): Ein gerades Zeichen in schließender Stellung (Nicht-Leerraum davor, Leerraum oder Satzzeichen danach) ohne
            // offenes Gegenstück ist ein Schließer ohne Öffner (Vorschlag U+201C), kein neuer Öffner.
            oeffnende_stellung(text, seg, k)
                || (schliesst_moeglich.is_none()
                    && !(c == "\"" && quote_role_in_text(text, seg, k) == QuoteRole::Closing))
        } else {
            true
        };
        if !oeffnet {
            // Schließer: Gegenstück suchen; innere Öffner darüber bleiben ungepaart.
            if let Some(p) = schliesst_moeglich {
                for o in stack.drain(p + 1..) {
                    meldungen.push((o.ereignis, Art::Innen));
                }
                stack.pop();
            } else {
                let am_start = ereignisse[i].0 == start;
                meldungen.push((
                    i,
                    if am_start {
                        Art::ParagraphCloser
                    } else {
                        Art::Closer
                    },
                ));
            }
            continue;
        }
        // Öffner: ein gleiches Zeichen, das schon offen ist, macht den früheren Öffner ungepaart (LT: alle offenen inneren
        // Anführungszeichen). Der neue Öffner bleibt für den nächsten Schließer offen.
        if let Some(p) = stack.iter().rposition(|o| o.zeichen == c) {
            let old = stack.remove(p);
            meldungen.push((old.ereignis, Art::Innen));
        }
        stack.push(Offen {
            ereignis: i,
            zeichen: c,
            against: gegenstueck(c),
        });
    }
    // Am Absatzende offene Öffner: Fortsetzung im nächsten Absatz oder Textende.
    let naechster = (ende..seg.tokens.len()).find(|&j| {
        !matches!(
            seg.tokens[j].kind,
            TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak
        )
    });
    let folge_oeffnet = naechster.is_some_and(|j| {
        seg.tokens[j].kind == TokenKind::Punct && OEFFNEND.contains(&tok_text(text, &seg.tokens[j]))
    });
    let folge_kleinwort = naechster.is_some_and(|j| {
        seg.tokens[j].kind == TokenKind::Word
            && tok_text(text, &seg.tokens[j])
                .chars()
                .next()
                .is_some_and(|c| c.is_lowercase())
    });
    // K19 (Paket 3a): Am Textende ist ein offener Öffner ein Fehler. Am Absatzende ist er ein wahrscheinlicher Fehler, wenn der
    // Absatz mit einem Satzzeichen endet und der nächste Absatz nicht öffnet; sonst (Absatzbruch mitten im Satz) bleibt er ohne Befund.
    let textende = naechster.is_none();
    let satzschluss = (start..ende)
        .rev()
        .map(|j| &seg.tokens[j])
        .filter(|t| !matches!(t.kind, TokenKind::Space | TokenKind::SoftBreak))
        .find(|t| {
            !matches!(
                tok_text(text, t),
                "”" | "“" | "»" | "«" | "\"" | "’" | "'" | ")" | "]"
            )
        })
        .is_some_and(|t| matches!(tok_text(text, t), "." | "!" | "?" | "…"));
    for o in stack.iter() {
        if folge_oeffnet {
            continue;
        }
        let art = if folge_kleinwort {
            Art::ParagraphContinuation
        } else if textende {
            Art::Opener
        } else if satzschluss {
            Art::OeffnerSatzschluss
        } else {
            Art::ParagraphContinuation
        };
        meldungen.push((o.ereignis, art));
    }
    for (i, art) in meldungen {
        let (k, c) = ereignisse[i];
        let t = &seg.tokens[k];
        let (artname, only_hint_kind) = match art {
            Art::Innen => ("innen", false),
            Art::Closer => ("schliesser", true),
            Art::ParagraphCloser => ("absatz-schliesser", true),
            Art::Opener => ("oeffner", false),
            Art::OeffnerSatzschluss => ("oeffner-absatz", false),
            Art::ParagraphContinuation => ("absatz-fortsetzung", true),
            Art::FalschesSchliesszeichen => ("falsches-schliesszeichen", false),
            Art::FalschesSchliesszeichenEinfach => ("falsches-schliesszeichen-einfach", false),
        };
        // Schließer ohne Öffner, Absatzschließer und Fortsetzungen bleiben für nicht symmetrische Zeichen ohne Befund (G24).
        // Paket 3a (K19, Leitfaden PAKET3 K19): Ein Öffner am Absatzende ist ein Befund, wenn der nächste Absatz nicht mit einem
        // öffnenden Zeichen beginnt (ein Öffner am Absatzende vor einem öffnenden Absatz bleibt Fortsetzung der Rede). Paket 4a
        // ändert nur die Markierung (siehe unten). Eine Innen-Schachtelung gleicher Zeichen und symmetrische Zeichen bleiben
        // Hinweise (Romanprosa, G24; Entscheidung Opus, Runde 2).
        if !symmetrisch(c) && only_hint_kind {
            continue;
        }
        // F11 (rule version 9): a quotation that is closed, only with another glyph („Komm", „Komm”), is a hint. RW 2024 § 79 rules
        // what the marks enclose, not their form; OG-DE-KOMMA-0051 reports a pair of two kinds as a hint as well.
        let only_hint = symmetrisch(c)
            || only_hint_kind
            || matches!(
                art,
                Art::Innen | Art::FalschesSchliesszeichen | Art::FalschesSchliesszeichenEinfach
            );
        let opener_finding = !only_hint && matches!(art, Art::Opener | Art::OeffnerSatzschluss);
        // Paket 4a (K19, ZEICHEN-0017 Version 3). Der Öffner eines Absatzes ohne schließendes Zeichen wird so markiert:
        // - kurzer Absatz (Öffner bis Absatzende höchstens KURZ_ABSATZ_ZEICHEN Zeichen): die Markierung reicht vom Öffner bis zum
        //   Absatzende (Stelle des fehlenden Zeichens; Vertrag der J-0-Suite DE_UNPAIRED_QUOTES, Spanne am Öffner);
        // - langer Absatz: kurze Markierung am letzten Zeichen des Absatzes, der Öffner ist die verwandte Stelle (Leitfaden).
        // QG3: Fehlt das Schließzeichen ganz, gibt es keinen Ersetzungsvorschlag, der den Absatztext wiederholt: die Meldung sagt, dass das
        // schließende Zeichen fehlt (Stelle: Absatzende bzw. letztes Zeichen, Öffner als verwandte Stelle).
        let (mark_start, mark_end, verwandt) = match last {
            Some(l) if opener_finding && l != k => {
                let lt = &seg.tokens[l];
                let length = text
                    .get(t.start as usize..lt.end as usize)
                    .map_or(usize::MAX, |s| s.chars().count());
                if length <= KURZ_ABSATZ_ZEICHEN {
                    (t.start, lt.end, Vec::new())
                } else {
                    (lt.start, lt.end, vec![(t.start, t.end)])
                }
            }
            _ => (t.start, t.end, Vec::new()),
        };
        // QG3: Das gerade Hochkomma bekommt den Vorschlag des deutschen Zeichens (Öffner: U+201E, Schließer: U+201C); das falsch gesetzte
        // Schließzeichen eines deutschen Paars bekommt U+201C.
        let token_replacement = match (art, c) {
            (Art::FalschesSchliesszeichenEinfach, _) => Some("\u{2018}"),
            (Art::FalschesSchliesszeichen, _) | (Art::Closer | Art::ParagraphCloser, "\"") => {
                Some("\u{201C}")
            }
            (_, "\"") => Some("\u{201E}"),
            _ => None,
        };
        let replacement: Vec<Replacement> = token_replacement
            .filter(|_| mark_start == t.start && mark_end == t.end)
            .map(|value| Replacement {
                value: value.to_string(),
                safety: EditSafety::SingleToken,
            })
            .into_iter()
            .collect();
        let b = Finding {
            rule: regel,
            start: mark_start,
            end: mark_end,
            insertion: NO_INSERTION,
            related: verwandt,
            repl: replacement,
            konfidenz: if only_hint {
                KONF_HINWEIS
            } else if art == Art::OeffnerSatzschluss {
                KONF_WAHRSCHEINLICH_K19
            } else {
                KONF_FEHLER
            },
            evidence: vec![
                ev("anchor", c),
                ev("structure", artname),
                ev("expected", gegenstueck(c)),
            ],
        };
        if only_hint {
            ctx.push_with_kind(b, Kind::Hint);
        } else {
            ctx.push(b);
        }
    }
}
