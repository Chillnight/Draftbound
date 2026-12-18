// W7-GrammatikEngine: Segmentierung, native Tests (Owner Paket B, Aufgabe M1-B1) – vorbehaltlich C0.
// Pflichtfaelle CE-02 (Abkuerzungen, Ellipse, Gedankenstrich, Bindestrich, Zahlen, Leerraum, Umbrueche, Umlaute,
// kombinierende Zeichen, Emoji/ZWJ) und Dialogsegmente. Ausfuehrung: cargo test im Crate.
use super::segment;
use crate::contract::{token_flags, Boundary, Segmentation, TokenKind};

/// Tokenart und Tokentext je Token (Bytebereich des Eingabetextes).
fn parts(text: &str) -> Vec<(TokenKind, &str)> {
    let seg = segment(text);
    seg.tokens
        .iter()
        .map(|t| {
            (
                t.kind,
                text.get(t.start as usize..t.end as usize).unwrap_or(""),
            )
        })
        .collect()
}

/// Nur Wort-, Zahl- und Satzzeichentoken.
fn core_parts(text: &str) -> Vec<(TokenKind, &str)> {
    parts(text)
        .into_iter()
        .filter(|(k, _)| matches!(k, TokenKind::Word | TokenKind::Number | TokenKind::Punct))
        .collect()
}

fn sentence_texts(text: &str) -> Vec<String> {
    let seg = segment(text);
    seg.sentences
        .iter()
        .map(|s| {
            text.get(s.start as usize..s.end as usize)
                .unwrap_or("")
                .to_string()
        })
        .collect()
}

#[test]
fn dr_abbreviation_does_not_end_sentence() {
    let seg = segment("Dr. Müller kam.");
    assert_eq!(seg.sentences.len(), 1);
    let dr = seg.tokens.iter().find(|t| t.end == 2).expect("token Dr");
    assert_ne!(dr.flags & token_flags::ABBREVIATION, 0);
}

#[test]
fn single_letters_and_usw_keep_sentence_open() {
    assert_eq!(segment("Das ist z. B. gut.").sentences.len(), 1);
    assert_eq!(segment("Er kam usw. Dann ging er.").sentences.len(), 1);
}

#[test]
fn ellipsis_and_triple_dot_end_sentences() {
    assert_eq!(segment("Warte … und sieh.").sentences.len(), 2);
    assert_eq!(segment("Warte... und sieh.").sentences.len(), 2);
}

#[test]
fn hyphen_compounds_and_numbers() {
    assert_eq!(
        core_parts("Haupt- und Nebeneingang"),
        vec![
            (TokenKind::Word, "Haupt"),
            (TokenKind::Punct, "-"),
            (TokenKind::Word, "und"),
            (TokenKind::Word, "Nebeneingang")
        ]
    );
    assert_eq!(core_parts("E-Mail"), vec![(TokenKind::Word, "E-Mail")]);
    assert_eq!(
        core_parts("30-jährig"),
        vec![
            (TokenKind::Number, "30"),
            (TokenKind::Punct, "-"),
            (TokenKind::Word, "jährig")
        ]
    );
    assert_eq!(
        core_parts("30jährig"),
        vec![(TokenKind::Number, "30"), (TokenKind::Word, "jährig")]
    );
}

#[test]
fn nbsp_narrow_nbsp_and_soft_hyphen() {
    let text = "Hallo\u{00A0}Welt\u{202F}ja";
    assert_eq!(
        parts(text),
        vec![
            (TokenKind::Word, "Hallo"),
            (TokenKind::Space, "\u{00A0}"),
            (TokenKind::Word, "Welt"),
            (TokenKind::Space, "\u{202F}"),
            (TokenKind::Word, "ja"),
        ]
    );
    // Weicher Trennstrich ist im Referenztokenizer ein Satzzeichentoken (JS-Paritaet).
    assert_eq!(
        core_parts("Haupt\u{00AD}bahnhof"),
        vec![
            (TokenKind::Word, "Haupt"),
            (TokenKind::Punct, "\u{00AD}"),
            (TokenKind::Word, "bahnhof"),
        ]
    );
}

#[test]
fn line_breaks_are_soft_or_block() {
    assert_eq!(parts("a\nb")[1].0, TokenKind::SoftBreak);
    assert_eq!(parts("a\n\nb")[1], (TokenKind::BlockBreak, "\n\n"));
    assert_eq!(sentence_texts("Eins\n\nZwei.").len(), 2);
    assert_eq!(sentence_texts("Eins\nzwei.").len(), 1);
}

#[test]
fn umlauts_sharp_s_and_combining_marks() {
    assert_eq!(
        core_parts("Straße Ärger ẞ"),
        vec![
            (TokenKind::Word, "Straße"),
            (TokenKind::Word, "Ärger"),
            (TokenKind::Word, "ẞ"),
        ]
    );
    // e + kombinierender Akut bilden ein Wort.
    assert_eq!(
        core_parts("e\u{0301}cole"),
        vec![(TokenKind::Word, "e\u{0301}cole")]
    );
}

#[test]
fn emoji_and_zero_width_joiner_are_punctuation() {
    let text = "👩\u{200D}💻";
    let kinds: Vec<TokenKind> = parts(text).into_iter().map(|(k, _)| k).collect();
    assert!(kinds.iter().all(|k| *k == TokenKind::Punct));
    assert_eq!(kinds.len(), 3);
}

#[test]
fn elided_word_and_sentence_initial() {
    let seg = segment("wollt' er. Ich bin hier.");
    let elided = seg.tokens.iter().find(|t| t.end == 5).expect("wollt");
    assert_ne!(elided.flags & token_flags::ELIDED, 0);
    let initial = seg
        .tokens
        .iter()
        .filter(|t| t.flags & token_flags::SENTENCE_INITIAL != 0)
        .count();
    assert_eq!(initial, 2);
}

#[test]
fn quote_mention_is_removed_from_clauses() {
    let text = "Das Wort „denn“ fehlt.";
    let seg: Segmentation = segment(text);
    assert_eq!(seg.clauses.len(), 2);
    assert_eq!(seg.clauses[0].end_boundary, Boundary::Quote);
    let denn = seg
        .tokens
        .iter()
        .find(|t| text.get(t.start as usize..t.end as usize) == Some("denn"))
        .expect("denn");
    assert_ne!(denn.flags & token_flags::MENTION, 0);
    assert!(!seg.clauses[0].words.iter().any(|&k| {
        seg.tokens
            .get(k as usize)
            .is_some_and(|t| t.flags & token_flags::MENTION != 0)
    }));
    assert_eq!(seg.clauses[1].end_boundary, Boundary::SentenceEnd);
}

#[test]
fn clause_boundaries_and_end_tokens() {
    let seg = segment("Gut, dass er kam – sehr gut.");
    let boundaries: Vec<Boundary> = seg.clauses.iter().map(|c| c.end_boundary).collect();
    assert_eq!(
        boundaries,
        vec![Boundary::Comma, Boundary::Dash, Boundary::SentenceEnd]
    );
    let comma = seg.clauses[0].end_token as usize;
    assert_eq!(
        seg.tokens.get(comma).map(|t| t.kind),
        Some(TokenKind::Punct)
    );
}

#[test]
fn dialogue_with_carrier_after_quote() {
    let text = "„Hallo“, sagte sie.";
    let seg = segment(text);
    assert_eq!(seg.dialogues.len(), 1);
    let d = seg.dialogues[0];
    assert_eq!((d.quote_start, d.quote_end), (0, "„Hallo“".len() as u32));
    assert_eq!(d.carrier_start, 0);
    assert_eq!(d.carrier_end as usize, text.len());
}

#[test]
fn dialogue_with_carrier_before_quote() {
    let text = "Sie sagte: „Hallo.“";
    let seg = segment(text);
    assert_eq!(seg.dialogues.len(), 1);
    assert_eq!(seg.dialogues[0].carrier_start, 0);
    assert_eq!(seg.dialogues[0].carrier_end as usize, text.len());
}

#[test]
fn dialogue_without_carrier_is_zero() {
    let seg = segment("„Hallo.“ Dann ging er.");
    assert_eq!(seg.dialogues.len(), 1);
    assert_eq!(
        (seg.dialogues[0].carrier_start, seg.dialogues[0].carrier_end),
        (0, 0)
    );
}

#[test]
fn nested_speech_is_in_speech() {
    let text = "„Er sagte ‚Hi‘ laut.“";
    let seg = segment(text);
    assert_eq!(seg.dialogues.len(), 1);
    let hi = seg
        .tokens
        .iter()
        .find(|t| text.get(t.start as usize..t.end as usize) == Some("Hi"))
        .expect("Hi");
    assert_ne!(hi.flags & token_flags::IN_SPEECH, 0);
    let first = seg.tokens.first().expect("first");
    assert_eq!(first.flags & token_flags::IN_SPEECH, 0);
}

#[test]
fn text_over_limit_is_truncated() {
    let text = "a".repeat(50_000);
    let seg = segment(&text);
    assert!(seg.truncated);
    let last = seg.tokens.last().expect("tokens");
    assert_eq!(last.end, 48_000);
}

#[test]
fn multibyte_text_over_limit_cuts_on_boundary() {
    let text = "ä".repeat(30_000);
    let seg = segment(&text);
    assert!(seg.truncated);
    assert!(seg
        .tokens
        .iter()
        .all(|t| text.is_char_boundary(t.end as usize)));
}

#[test]
fn empty_text_has_no_tokens() {
    let seg = segment("");
    assert!(
        seg.tokens.is_empty()
            && seg.sentences.is_empty()
            && seg.clauses.is_empty()
            && !seg.truncated
    );
}

// GL-C1 (N3, Glossar 15.06): U+2011 verbindet Komposita wie U+002D; Gedankenstrich U+2013 und Minus U+2212 bleiben Grenzen.
#[test]
fn gl_c1_u2011_verbindet_komposita_wie_u002d() {
    let with = core_parts("K\u{fc}hl\u{2011}Schrank");
    let without = core_parts("K\u{fc}hl-Schrank");
    assert_eq!(with, vec![(TokenKind::Word, "K\u{fc}hl\u{2011}Schrank")]);
    assert_eq!(without, vec![(TokenKind::Word, "K\u{fc}hl-Schrank")]);
    assert_eq!(
        core_parts("E\u{2011}Mail"),
        vec![(TokenKind::Word, "E\u{2011}Mail")]
    );
    // Ziffer davor: wie bei U+002D eine Zahl, dann Satzzeichen, dann Wort
    assert_eq!(
        core_parts("30\u{2011}j\u{e4}hrig"),
        vec![
            (TokenKind::Number, "30"),
            (TokenKind::Punct, "\u{2011}"),
            (TokenKind::Word, "j\u{e4}hrig")
        ]
    );
    // Ohne folgenden Buchstaben keine Verbindung
    assert_eq!(
        core_parts("Haupt\u{2011} und"),
        vec![
            (TokenKind::Word, "Haupt"),
            (TokenKind::Punct, "\u{2011}"),
            (TokenKind::Word, "und")
        ]
    );
    // Gegenfälle bleiben Grenzen
    assert_eq!(
        core_parts("K\u{fc}hl\u{2013}Schrank"),
        vec![
            (TokenKind::Word, "K\u{fc}hl"),
            (TokenKind::Punct, "\u{2013}"),
            (TokenKind::Word, "Schrank")
        ]
    );
    assert_eq!(
        core_parts("K\u{fc}hl\u{2212}Schrank"),
        vec![
            (TokenKind::Word, "K\u{fc}hl"),
            (TokenKind::Punct, "\u{2212}"),
            (TokenKind::Word, "Schrank")
        ]
    );
    // Positionen: Bytespanne des Kompositums deckt den Originaltext genau ab
    let text = "K\u{fc}hl\u{2011}Schrank";
    let seg = segment(text);
    assert_eq!(seg.tokens.len(), 1);
    assert_eq!(
        (seg.tokens[0].start, seg.tokens[0].end),
        (0, text.len() as u32)
    );
}

// GL-C1 (Positionsabbildung): die Tokens liegen lückenlos und auf Zeichengrenzen über dem Originaltext, auch bei
// kombinierenden Zeichen (mehrere hintereinander), Emoji mit ZWJ, NBSP, U+2011, CR/LF und Schmalem NBSP.
#[test]
fn gl_c1_tokens_decken_den_originaltext_lueckenlos_ab() {
    let text = "Ha\u{308}user \u{df}\u{308}\u{323}x a\u{308}\u{323}\u{302}\u{1f600}\u{200d}\u{1f469}\u{a0}\u{2011}\r\nEnde\n\nNeu\u{202f}\u{ad}.";
    let seg = segment(text);
    let mut pos = 0usize;
    for t in &seg.tokens {
        assert_eq!(t.start as usize, pos, "Lücke vor Token bei Byte {pos}");
        assert!(text.is_char_boundary(t.start as usize) && text.is_char_boundary(t.end as usize));
        pos = t.end as usize;
    }
    assert_eq!(pos, text.len());
}

// GL-C1 (Teilsätze): freistehendes U+2011 ist wie U+002D eine Gliederungsgrenze (Dash); U+2010 ebenso (freistehend).
#[test]
fn gl_c1_freistehendes_u2011_ist_teilsatzgrenze_wie_der_bindestrich() {
    for zeichen in ["-", "\u{2011}", "\u{2010}"] {
        let text = format!("Er kam {} ohne Grund.", zeichen);
        let seg: Segmentation = segment(&text);
        let boundaries: Vec<Boundary> = seg.clauses.iter().map(|c| c.end_boundary).collect();
        assert_eq!(
            boundaries,
            vec![Boundary::Dash, Boundary::SentenceEnd],
            "Zeichen U+{:04X}",
            zeichen.chars().next().map_or(0, |c| c as u32)
        );
    }
}

// GL-C1 (Runde 2): U+2010 verbindet Komposita wie U+002D und U+2011; U+2013 und U+2014 bleiben Grenzen.
#[test]
fn gl_c1_u2010_verbindet_komposita_wie_u002d() {
    assert_eq!(
        core_parts("K\u{fc}hl\u{2010}Schrank"),
        vec![(TokenKind::Word, "K\u{fc}hl\u{2010}Schrank")]
    );
    assert_eq!(
        core_parts("E\u{2010}Mail"),
        vec![(TokenKind::Word, "E\u{2010}Mail")]
    );
    assert_eq!(
        core_parts("30\u{2010}j\u{e4}hrig"),
        vec![
            (TokenKind::Number, "30"),
            (TokenKind::Punct, "\u{2010}"),
            (TokenKind::Word, "j\u{e4}hrig")
        ]
    );
    assert_eq!(
        core_parts("Haupt\u{2010} und"),
        vec![
            (TokenKind::Word, "Haupt"),
            (TokenKind::Punct, "\u{2010}"),
            (TokenKind::Word, "und")
        ]
    );
    assert_eq!(
        core_parts("K\u{fc}hl\u{2014}Schrank"),
        vec![
            (TokenKind::Word, "K\u{fc}hl"),
            (TokenKind::Punct, "\u{2014}"),
            (TokenKind::Word, "Schrank")
        ]
    );
    let text = "K\u{fc}hl\u{2010}Schrank";
    let seg = segment(text);
    assert_eq!(seg.tokens.len(), 1);
    assert_eq!(
        (seg.tokens[0].start, seg.tokens[0].end),
        (0, text.len() as u32)
    );
}

// GL-C1 (Runde 2): Eingangsnormalisierung. Ein NFD-Text liefert Tokens über dem Originaltext (Bytes), der Satz deckt ihn ab.
#[test]
fn gl_c1_runde2_nfd_segmentierung_liegt_auf_dem_original() {
    let text = "Die Ha\u{308}user sind alt.";
    let seg = crate::segmentiere(text);
    let woerter: Vec<&str> = seg
        .tokens
        .iter()
        .filter(|t| t.kind == TokenKind::Word)
        .map(|t| &text[t.start as usize..t.end as usize])
        .collect();
    assert_eq!(woerter, vec!["Die", "Ha\u{308}user", "sind", "alt"]);
    assert_eq!(
        &text[seg.sentences[0].start as usize..seg.sentences[0].end as usize],
        text
    );
}
