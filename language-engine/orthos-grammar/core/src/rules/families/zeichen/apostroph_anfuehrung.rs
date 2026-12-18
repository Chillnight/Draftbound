// QG2 (Roman-Quercheck): Regel OG-DE-ZEICHEN-0049 (Apostroph statt einfachem unterem Anführungszeichen).
// Umgangssprachliche Verschmelzungen am Wortanfang („’ne“, „’n“, „’nen“, „’nem“, „’ner“, „’s“) werden manchmal mit U+201A
// (‚, einfaches unteres Anführungszeichen) getippt („Hast du ‚ne Bohrmaschine?“). Das Zeichen ist hier ein Apostroph (RW 2024 § 80 (3),
// Auslassungszeichen) und kein öffnendes Anführungszeichen. Erkannt wird es, wenn U+201A am Wortanfang direkt vor einer Klitikform
// aus einer geschlossenen Klasse steht und bis zum Ende des Satzes kein schließendes einfaches Anführungszeichen (‘ oder ’ vor
// Satzzeichen oder Satzende) folgt; sonst bilden beide ein echtes Paar („Er sagte: ‚Komm.‘“, „‚s ist gut’.“). Jedes Klitikon eines
// Satzes wird einzeln beurteilt („Gib mir ‚nen Kaffee, ‚ne Zeitung und ‚s Geld.“: drei Befunde). Befund: Typografiefehler mit dem
// Vorschlag „’ne“ bzw. „’n“.
// Dieselbe Erkennung nimmt OG-DE-ZEICHEN-0017 aus dem Anführungszeichen-Stapel heraus (anfuehrung_paar.rs), damit der Apostroph
// keinen offenen Öffner hinterlässt. Zweite Form: U+2018 unmittelbar hinter einem Buchstaben („Lass‘ das“, „Jonas‘ Haus“, „hol‘ ich“) ist
// ein Apostroph, wenn früher im Satz kein öffnendes U+201A steht (Vorschlag: U+2019 an derselben Stelle). Englisch gesetzte Paare
// (‘…’) liegen außerhalb. Dritte Form (F5b, Regelversion 2): U+201A zwischen zwei Buchstaben („sagt‚s“) ist Apostroph-Ersatz, wenn
// das Wort dahinter klein weitergeht und im Absatz kein schließendes Zeichen folgt, mit dem es ein Paar bildet
// (segment::low_mark_as_apostrophe; „rief‚Halt‘ und lief“ ist ein echtes Paar hinter einem fehlenden Leerzeichen und bleibt ohne Befund); Vorschlag U+2019 an derselben Stelle.
// Komplexität je Satz O(T), für die dritte Form O(Rest des Absatzes).
use crate::contract::{EditSafety, Replacement, Segmentation, Sentence, TokenKind};
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};
use crate::segment::low_mark_as_apostrophe;

/// U+201A: einfaches unteres Anführungszeichen (hier als Apostroph getippt).
const UNTERES_ANFUEHRUNGSZEICHEN: &str = "\u{201A}";
/// Klitikformen des unbestimmten Artikels und des Pronomens „es“ (geschlossene Klasse, kleingeschrieben).
const KLITIKA: &[&str] = &["ne", "n", "nen", "nem", "ner", "s"];
/// U+2018: schließt ein einfaches Anführungszeichen immer.
const SCHLIESSER_IMMER: &str = "\u{2018}";
/// U+2019 und der gerade Apostroph schließen nur, wenn kein Wort unmittelbar folgt („gut’.“, „gut’ und“ ist mehrdeutig und zählt
/// nicht); „hab’ ich“ und „geht’s“ sind Auslassungsapostrophe.
const SCHLIESSER_ODER_APOSTROPH: &[char] = &['\u{2019}', '\''];

const KONF_SICHER: u16 = 900;

/// Tokenende (exklusiv) des Satzes, der das Token `k` enthält; ohne Satz das Ende aller Tokens.
pub(super) fn sentence_token_end(seg: &Segmentation, k: usize) -> usize {
    seg.sentences
        .iter()
        .find(|s| (s.tok_start as usize..s.tok_end as usize).contains(&k))
        .map_or(seg.tokens.len(), |s| s.tok_end as usize)
}

/// Steht an Token `k` ein U+201A, das als Apostroph vor einer Klitikform dient? `ende` ist das Tokenende des Satzes (exklusiv).
pub(super) fn is_apostrophe_not_quote(
    text: &str,
    seg: &Segmentation,
    k: usize,
    ende: usize,
) -> bool {
    let tok_text = |j: usize| -> &str {
        seg.tokens
            .get(j)
            .and_then(|x| text.get(x.start as usize..x.end as usize))
            .unwrap_or("")
    };
    let Some(t) = seg.tokens.get(k) else {
        return false;
    };
    if t.kind != TokenKind::Punct || tok_text(k) != UNTERES_ANFUEHRUNGSZEICHEN {
        return false;
    }
    let Some(after) = seg.tokens.get(k + 1) else {
        return false;
    };
    if after.kind != TokenKind::Word || after.start != t.end || !KLITIKA.contains(&tok_text(k + 1))
    {
        return false;
    }
    // Wortanfang: davor Absatzanfang, Leerraum oder Satzzeichen, nie ein Wort (sonst ein Auslassungsapostroph im Wort).
    let word_start = k
        .checked_sub(1)
        .and_then(|j| seg.tokens.get(j))
        .is_none_or(|b| !matches!(b.kind, TokenKind::Word | TokenKind::Number));
    if !word_start {
        return false;
    }
    // Ein schließendes einfaches Anführungszeichen später im Satz: dann bilden beide ein echtes Paar, kein Apostroph.
    // Weitere Klitika („‚ne“ nach „‚nen“) sind Öffner ohne Schließer und zählen nicht.
    let closes = |j: usize| -> bool {
        let Some(x) = seg.tokens.get(j) else {
            return false;
        };
        let z = tok_text(j);
        // Danach folgt kein Wort: ein Auslassungsapostroph steht in einem Wort oder vor einem Wort („hab’ ich“).
        let word_follows = seg.tokens[j + 1..]
            .iter()
            .find(|y| y.kind != TokenKind::Space)
            .is_some_and(|y| y.kind == TokenKind::Word);
        match x.kind {
            TokenKind::Punct => {
                z == SCHLIESSER_IMMER
                    || (z.chars().all(|c| SCHLIESSER_ODER_APOSTROPH.contains(&c))
                        && !word_follows
                        && !seg
                            .tokens
                            .get(j + 1)
                            .is_some_and(|y| y.kind == TokenKind::Word && y.start == x.end))
            }
            // Ein Schließer am Wortende kann im Wort stecken („gut’“): Wortende mit U+2019 oder ', danach kein Wort.
            TokenKind::Word => {
                z.ends_with(SCHLIESSER_ODER_APOSTROPH) && z.chars().count() > 1 && !word_follows
            }
            _ => false,
        }
    };
    !(k + 2..ende.min(seg.tokens.len())).any(closes)
}

/// Steht an Token `k` ein U+2018 unmittelbar hinter einem Buchstaben („Lass‘ das“, „Jonas‘ Haus“, „hol‘ ich“, „geht‘s“) ohne
/// öffnendes einfaches Anführungszeichen U+201A früher im Satz (`von` ist der erste Token des Satzes, `ende` das Tokenende)?
/// Dann ist es ein Apostroph und kein schließendes Anführungszeichen. Mit einem Öffner davor („‚Komm‘ und ging“, „‚Nein‘, sagte
/// sie“) bleibt es ein Anführungspaar. Ein U+201A, das selbst Apostroph vor einer Klitikform ist, öffnet nichts. Englisch gesetzte
/// Paare (‘…’) sind nicht Gegenstand dieser Regel: ihr U+2018 steht am Wortanfang, nie hinter einem Buchstaben.
pub(super) fn is_u2018_apostrophe(
    text: &str,
    seg: &Segmentation,
    k: usize,
    von: usize,
    ende: usize,
) -> bool {
    let tok_text = |j: usize| -> &str {
        seg.tokens
            .get(j)
            .and_then(|x| text.get(x.start as usize..x.end as usize))
            .unwrap_or("")
    };
    let Some(t) = seg.tokens.get(k) else {
        return false;
    };
    if t.kind != TokenKind::Punct || tok_text(k) != SCHLIESSER_IMMER {
        return false;
    }
    let after_letter = k
        .checked_sub(1)
        .and_then(|j| seg.tokens.get(j))
        .is_some_and(|b| b.kind == TokenKind::Word && b.end == t.start);
    if !after_letter {
        return false;
    }
    // Ein U+2018 an Öffnerstellung (nicht hinter einem Buchstaben, unmittelbar vor einem Wort: „‘Wieder wer‘?“, „‘Man‘?“) öffnet
    // ebenfalls; das spätere U+2018 hinter einem Buchstaben ist dann sein Schließer.
    let opens_u2018 = |j: usize| -> bool {
        let attached = j
            .checked_sub(1)
            .and_then(|i| seg.tokens.get(i))
            .is_some_and(|b| b.kind == TokenKind::Word && b.end == seg.tokens[j].start);
        !attached
            && seg
                .tokens
                .get(j + 1)
                .is_some_and(|n| n.kind == TokenKind::Word && n.start == seg.tokens[j].end)
    };
    !(von..k).any(|j| {
        seg.tokens[j].kind == TokenKind::Punct
            && ((tok_text(j) == UNTERES_ANFUEHRUNGSZEICHEN
                && !is_apostrophe_not_quote(text, seg, j, ende)
                && !low_mark_as_apostrophe(&seg.tokens, text, j))
                || (tok_text(j) == SCHLIESSER_IMMER && opens_u2018(j)))
    })
}

/// OG-DE-ZEICHEN-0049: Apostroph statt Anführungszeichen vor einer Klitikform und U+2018 als Apostroph hinter einem Buchstaben
/// (je Satz).
pub fn check(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0049") else {
        return;
    };
    if !epoche_modern(ctx) {
        return;
    }
    let text = ctx.text;
    let ende = satz.tok_end as usize;
    let von = satz.tok_start as usize;
    for k in von..ende.min(seg.tokens.len()) {
        if is_u2018_apostrophe(text, seg, k, von, ende) {
            let (word, t) = (&seg.tokens[k - 1], &seg.tokens[k]);
            // Anker: das Wort mit dem Zeichen und, wenn unmittelbar ein Buchstabe folgt („geht‘s“), dem Rest des Wortes.
            let tail_end = seg
                .tokens
                .get(k + 1)
                .filter(|n| n.kind == TokenKind::Word && n.start == t.end)
                .map_or(t.end, |n| n.end);
            let anchor = text
                .get(word.start as usize..tail_end as usize)
                .unwrap_or("");
            let expected = anchor.replacen('\u{2018}', "\u{2019}", 1);
            ctx.push(Finding {
                rule: regel,
                start: t.start,
                end: t.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: "\u{2019}".to_string(),
                    safety: EditSafety::SingleToken,
                }],
                konfidenz: KONF_SICHER,
                evidence: vec![
                    ev("anchor", anchor),
                    ev("expected", &expected),
                    ev("structure", "apostroph-u2018-nach-buchstabe"),
                ],
            });
            continue;
        }
        // Third form (rule version 2, F5b): U+201A between two letters without a closing mark behind it („sagt‚s“). Same anchor and
        // suggestion as for U+2018.
        if low_mark_as_apostrophe(&seg.tokens, text, k) {
            let t = &seg.tokens[k];
            let word_start = k
                .checked_sub(1)
                .and_then(|j| seg.tokens.get(j))
                .filter(|w| w.end == t.start)
                .map_or(t.start, |w| w.start);
            let tail_end = seg
                .tokens
                .get(k + 1)
                .filter(|n| n.start == t.end)
                .map_or(t.end, |n| n.end);
            let anchor = text
                .get(word_start as usize..tail_end as usize)
                .unwrap_or("");
            let expected = anchor.replacen('\u{201A}', "\u{2019}", 1);
            ctx.push(Finding {
                rule: regel,
                start: t.start,
                end: t.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: "\u{2019}".to_string(),
                    safety: EditSafety::SingleToken,
                }],
                konfidenz: KONF_SICHER,
                evidence: vec![
                    ev("anchor", anchor),
                    ev("expected", &expected),
                    ev("structure", "apostroph-u201a-im-wort"),
                ],
            });
            continue;
        }
        if !is_apostrophe_not_quote(text, seg, k, ende) {
            continue;
        }
        let (t, klitikon) = (&seg.tokens[k], &seg.tokens[k + 1]);
        let form = text
            .get(klitikon.start as usize..klitikon.end as usize)
            .unwrap_or("");
        let anchor = text
            .get(t.start as usize..klitikon.end as usize)
            .unwrap_or("");
        let expected = format!("\u{2019}{form}");
        ctx.push(Finding {
            rule: regel,
            start: t.start,
            end: klitikon.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: expected.clone(),
                safety: EditSafety::MultiToken,
            }],
            konfidenz: KONF_SICHER,
            evidence: vec![
                ev("anchor", anchor),
                ev("expected", &expected),
                ev("structure", "apostroph-statt-anfuehrungszeichen"),
            ],
        });
    }
}
