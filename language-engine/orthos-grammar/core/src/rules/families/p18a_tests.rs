// W7-GrammatikEngine Paket 18 Teil A (Kasus, Präpositionen, Verben, Kongruenz): Regressionstests.
// Alle Sätze sind synthetisch. Positivfälle prüfen Regel, Spanne und ersten Vorschlag, Negativfälle, dass die Regel keinen Befund liefert.
// Lexikon wie in p17r_tests.rs.
use crate::contract::{Certainty, Kind, RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{EPOCHE_MODERN, RULES};

fn lexikon() -> CoreLexicon {
    let path_lex = |name: &str| {
        format!(
            "{}/../../../lexicon/runtime/morphology-de/{}",
            env!("CARGO_MANIFEST_DIR"),
            name
        )
    };
    let rows = std::fs::read(format!(
        "{}/../../../tests/fixtures/w7-ge/verb-m4-reviewed.txt",
        env!("CARGO_MANIFEST_DIR")
    ))
    .unwrap_or_default();
    CoreLexicon::from_buffers(
        std::fs::read(path_lex("german.dict")).unwrap_or_default(),
        std::fs::read(path_lex("german_synth.dict")).unwrap_or_default(),
        rows,
    )
    .expect("Wörterbuch, Synthese und Seed/Delta-Zeilen laden")
}

fn alle(lex: &CoreLexicon, text: &str) -> Vec<RawFinding> {
    let mut mask = 0u64;
    for id in ["DB-DE-COMMA-0002", "DB-DE-COMMA-0006"] {
        if let Some(i) = crate::rules::rule_index(id) {
            mask |= 1u64 << i;
        }
    }
    crate::check_text_epoche(text, Region::De, lex, mask, EPOCHE_MODERN).1
}

/// Befunde einer Regel: (Spanne, erster Vorschlag).
fn findings(lex: &CoreLexicon, text: &str, id: &str) -> Vec<(String, Option<String>)> {
    alle(lex, text)
        .into_iter()
        .filter(|f| RULES.get(f.rule as usize).map_or("", |r| r.id) == id)
        .map(|f| {
            (
                text.get(f.start as usize..f.end as usize)
                    .unwrap_or("")
                    .to_string(),
                f.replacements.first().map(|r| r.value.clone()),
            )
        })
        .collect()
}

/// (Satz, Regel, erwartete Spanne, erster Vorschlag)
const POSITIV: &[(&str, &str, &str, &str)] = &[
    (
        "Ich denke zu meiner Mutter.",
        "OG-DE-KASUS-0028",
        "zu meiner Mutter",
        "an meine Mutter",
    ),
    (
        "Er ist stolz über seinen Sohn.",
        "OG-DE-KASUS-0028",
        "über seinen Sohn",
        "auf seinen Sohn",
    ),
    (
        "Sie interessiert sich an Musik.",
        "OG-DE-KASUS-0028",
        "an Musik",
        "für Musik",
    ),
    (
        "Ich gehe zu Berlin.",
        "OG-DE-KASUS-0029",
        "zu Berlin",
        "nach Berlin",
    ),
    (
        "Ich bleibe nach Hause.",
        "OG-DE-KASUS-0029",
        "nach Hause",
        "zu Hause",
    ),
    (
        "Wir fahren nach der Schweiz.",
        "OG-DE-KASUS-0029",
        "nach der Schweiz",
        "in die Schweiz",
    ),
    (
        "Ich gehe in den Arzt.",
        "OG-DE-KASUS-0029",
        "in den Arzt",
        "zum Arzt",
    ),
    (
        "Meine Eltern wohnt in Berlin.",
        "OG-DE-KONGRUENZ-0029",
        "wohnt",
        "wohnen",
    ),
    (
        "Wenn die Kinder schläft, lese ich.",
        "OG-DE-KONGRUENZ-0029",
        "schläft",
        "schlafen",
    ),
    (
        "Heute kommt die Kinder spät.",
        "OG-DE-KONGRUENZ-0029",
        "kommt",
        "kommen",
    ),
    (
        "Er und ich geht ins Kino.",
        "OG-DE-KONGRUENZ-0029",
        "geht",
        "gehen",
    ),
    (
        "Kannst Sie mir helfen?",
        "OG-DE-KONGRUENZ-0029",
        "Kannst",
        "Können",
    ),
    ("Ich bin geschlafen.", "OG-DE-VERB-0026", "bin", "habe"),
    ("Er hat aufgestanden.", "OG-DE-VERB-0002", "hat", "ist"),
    ("Er ist ein Auto gekauft.", "OG-DE-VERB-0001", "ist", "hat"),
    (
        "Der alte Frau wohnt hier.",
        "OG-DE-KONGRUENZ-0030",
        "Der alte Frau",
        "Die alte Frau",
    ),
    (
        "Welchen Frau meinst du?",
        "OG-DE-KONGRUENZ-0030",
        "Welchen Frau",
        "Welche Frau",
    ),
    (
        "Ich spreche mit der die Frau.",
        "OG-DE-KONGRUENZ-0031",
        "der die Frau",
        "der Frau",
    ),
    ("Du beeilst mich.", "OG-DE-KASUS-0016", "mich", "dich"),
    (
        "Wir erwarten ein Besuch.",
        "OG-DE-KASUS-0027",
        "ein Besuch",
        "einen Besuch",
    ),
    (
        "Die Jacke passt mich nicht.",
        "OG-DE-KASUS-0001",
        "mich",
        "mir",
    ),
];

/// (Satz, Regel): kein Befund dieser Regel.
const NEGATIV: &[(&str, &str)] = &[
    ("Ich denke an meine Mutter.", "OG-DE-KASUS-0028"),
    ("Wir freuen uns auf die Ferien.", "OG-DE-KASUS-0028"),
    ("Wir freuen uns mit dir.", "OG-DE-KASUS-0028"),
    ("Die Frau auf dem Foto denkt an ihn.", "OG-DE-KASUS-0028"),
    (
        "Für mich hängt viel von dem Ergebnis ab.",
        "OG-DE-KASUS-0028",
    ),
    ("Zu meinem Befremden antwortete er.", "OG-DE-KASUS-0028"),
    (
        "Meine Schwester hat Angst vor dem Hund.",
        "OG-DE-KASUS-0028",
    ),
    ("Die Angst von dem Hund war groß.", "OG-DE-KASUS-0028"),
    ("Ich gehe nach Hause.", "OG-DE-KASUS-0029"),
    ("Ich gehe zu Hause nie früh ins Bett.", "OG-DE-KASUS-0029"),
    ("Ich laufe zu Hause.", "OG-DE-KASUS-0029"),
    ("Wir fahren zu Oma.", "OG-DE-KASUS-0029"),
    ("Ich gehe zu Anna.", "OG-DE-KASUS-0029"),
    ("Ich komme zu Hause an.", "OG-DE-KASUS-0029"),
    ("Eine Menge Leute kam zur Party.", "OG-DE-KONGRUENZ-0029"),
    ("Eine Menge Leute kamen zur Party.", "OG-DE-KONGRUENZ-0029"),
    (
        "Die Miete zahlen die Mieter pünktlich.",
        "OG-DE-KONGRUENZ-0029",
    ),
    ("Die Mäuse jagt die Katze.", "OG-DE-KONGRUENZ-0029"),
    (
        "Sie hielt zwei Tassen auf dem Tablett, reichte ihm schweigend eine davon.",
        "OG-DE-KONGRUENZ-0029",
    ),
    ("Dann wurde ihr Blick nachdenklich.", "OG-DE-KONGRUENZ-0029"),
    (
        "Die Frau, die ärmliche Hütten baute, lachte.",
        "OG-DE-KONGRUENZ-0029",
    ),
    ("Haben Sie Zeit?", "OG-DE-KONGRUENZ-0029"),
    ("Das Stück ist gut gearbeitet.", "OG-DE-VERB-0026"),
    ("Ich bin es gewohnt.", "OG-DE-VERB-0026"),
    ("Er ist nach Berlin gefahren.", "OG-DE-VERB-0002"),
    ("Er hat das Auto gefahren.", "OG-DE-VERB-0002"),
    ("Ich habe mich umgezogen.", "OG-DE-VERB-0002"),
    ("Der Frau gehört das Buch.", "OG-DE-KONGRUENZ-0030"),
    ("Dem Mann gefällt das Buch.", "OG-DE-KONGRUENZ-0030"),
    (
        "Hier warteten seiner glückliche Tage.",
        "OG-DE-KONGRUENZ-0030",
    ),
    ("Welcher Frau gehört das Buch?", "OG-DE-KONGRUENZ-0030"),
    (
        "Die Frau, mit der die Kinder spielen, ist nett.",
        "OG-DE-KONGRUENZ-0031",
    ),
    (
        "Das ist die Frau mit der die Kinder spielen.",
        "OG-DE-KONGRUENZ-0031",
    ),
    (
        "Sie sitzt von der einen Sorge gequält da.",
        "OG-DE-KONGRUENZ-0031",
    ),
    ("Ich verliebe mich in dich.", "OG-DE-KASUS-0016"),
    ("Du beeilst dich.", "OG-DE-KASUS-0016"),
    ("Das freut mich.", "OG-DE-KASUS-0016"),
    ("Er hat einen Hund.", "OG-DE-KASUS-0027"),
    ("Ich möchte ein Arzt sein.", "OG-DE-KASUS-0027"),
];

#[test]
fn p18a_positivfaelle_mit_regel_spanne_und_vorschlag() {
    let lex = lexikon();
    let mut error: Vec<String> = Vec::new();
    for (satz, regel, span, suggestion) in POSITIV {
        let b = findings(&lex, satz, regel);
        if !b
            .iter()
            .any(|(s, v)| s == span && v.as_deref() == Some(*suggestion))
        {
            error.push(format!(
                "{satz}: erwartet {regel} {span:?} -> {suggestion:?}, bekommen {b:?}"
            ));
        }
    }
    assert!(
        error.is_empty(),
        "{} Abweichungen:\n{}",
        error.len(),
        error.join("\n")
    );
}

#[test]
fn p18a_negativfaelle_ohne_befund() {
    let lex = lexikon();
    let mut fehler: Vec<String> = Vec::new();
    for (satz, regel) in NEGATIV {
        let b = findings(&lex, satz, regel);
        if !b.is_empty() {
            fehler.push(format!("{satz}: {regel} meldet {b:?}"));
        }
    }
    assert!(
        fehler.is_empty(),
        "{} Fehlalarme:\n{}",
        fehler.len(),
        fehler.join("\n")
    );
}

#[test]
fn p18a_versionen_und_regeltabelle() {
    let version = |id: &str| RULES[crate::rules::rule_index(id).expect("Regel") as usize].version;
    for (id, v) in [
        ("OG-DE-KASUS-0001", 5), // F5a: comparison phrase
        ("OG-DE-KASUS-0016", 2),
        ("OG-DE-KASUS-0027", 4), // F5a: comparison phrase
        ("OG-DE-VERB-0001", 2),
        ("OG-DE-VERB-0002", 3),
        ("OG-DE-KASUS-0028", 7), // F11, F12: 7 (replacement lists); RK24-P16: Versionswechsel; F5a: free adverbials
        ("OG-DE-KASUS-0029", 1),
        ("OG-DE-KONGRUENZ-0029", 4), // NN-K: Version 2; F5b: copula with a predicative noun group; F5c: copula check
        ("OG-DE-VERB-0026", 1),
        ("OG-DE-KONGRUENZ-0030", 1),
        ("OG-DE-KONGRUENZ-0031", 1),
    ] {
        assert_eq!(version(id), v, "{id}");
    }
    let neu: Vec<&str> = RULES[316..322].iter().map(|r| r.id).collect();
    assert_eq!(
        neu,
        [
            "OG-DE-KASUS-0028",
            "OG-DE-KASUS-0029",
            "OG-DE-KONGRUENZ-0029",
            "OG-DE-VERB-0026",
            "OG-DE-KONGRUENZ-0030",
            "OG-DE-KONGRUENZ-0031"
        ]
    );
}

/// W7.5 P0 (Opus): Befunde, die nur auf FH-Zeilen beruhen, sind wahrscheinlich (E?, 850); eigene Belegung bleibt E (900).
fn stufen(lex: &CoreLexicon, text: &str, id: &str) -> Vec<(Kind, Certainty)> {
    alle(lex, text)
        .into_iter()
        .filter(|f| RULES.get(f.rule as usize).map_or("", |r| r.id) == id)
        .map(|f| (f.kind, f.certainty))
        .collect()
}

#[test]
fn fh_befund_ist_wahrscheinlich_eigener_bleibt_sicher() {
    let lex = lexikon();
    // OG-DE-KASUS-0018, nur FH-Zeile: Angst vor + Dativ (Akkusativ ist falsch).
    let fh = stufen(&lex, "Ich habe Angst vor den Hund.", "OG-DE-KASUS-0018");
    assert!(!fh.is_empty(), "FH-Befund 0018 fehlt");
    assert!(
        fh.iter().all(|s| *s == (Kind::Error, Certainty::Likely)),
        "FH-Befund 0018 nicht E?: {fh:?}"
    );
    // OG-DE-KASUS-0028, nur FH-Zeile: interessieren für (Ersatz für an).
    let fh28 = stufen(&lex, "Sie interessiert sich an Musik.", "OG-DE-KASUS-0028");
    assert!(!fh28.is_empty(), "FH-Befund 0028 fehlt");
    assert!(
        fh28.iter().all(|s| *s == (Kind::Error, Certainty::Likely)),
        "FH-Befund 0028 nicht E?: {fh28:?}"
    );
    // OG-DE-KASUS-0028, nur eigene Zeile: stolz auf (Ersatz für über).
    let eig28 = stufen(&lex, "Er ist stolz über seinen Sohn.", "OG-DE-KASUS-0028");
    assert!(!eig28.is_empty(), "eigener Befund 0028 fehlt");
    assert!(
        eig28
            .iter()
            .all(|s| *s == (Kind::Error, Certainty::Certain)),
        "eigener Befund 0028 nicht E: {eig28:?}"
    );
}

/// F5a D1 (replaces W7.5 P0, where the location reading was a hint): a dative group after a two-way preposition is a possible
/// location adverbial and is silent, neither an error nor a hint. A real government error with another preposition stays an error.
#[test]
fn location_reading_is_silent() {
    let lex = lexikon();
    // A correct sentence: the group is a location (the old test demanded a hint here).
    let s = stufen(&lex, "Er wartet auf dem Parkplatz.", "OG-DE-KASUS-0018");
    assert!(s.is_empty(), "location reading must be silent: {s:?}");
    // Erkennungslücke, hängt an der Bedeutung: these sentences are wrong (the group is meant as the object), but only meaning
    // tells the object from a location. They were hints or errors before F5a; a later change here must be deliberate.
    for (satz, id) in [
        ("Ich denke an dem Vater.", "OG-DE-KASUS-0018"),
        ("Er ist stolz über dem Sohn.", "OG-DE-KASUS-0028"),
        ("Das hängt an dem Wetter ab.", "OG-DE-KASUS-0028"),
    ] {
        let s = stufen(&lex, satz, id);
        assert!(s.is_empty(), "detection gap changed: {satz} {s:?}");
    }
    // Wechselpräposition ohne Eintrag in der Liste: still.
    assert!(
        stufen(&lex, "Er wartet hinter dem Haus.", "OG-DE-KASUS-0018").is_empty(),
        "still erwartet"
    );
    // Nicht-Wechselpräposition, echter Rektionsfehler (zu + Dativ statt Akkusativ-Rahmen): bleibt Fehler.
    let s = stufen(&lex, "Ich denke zu meiner Mutter.", "OG-DE-KASUS-0028");
    assert!(
        !s.is_empty() && s.iter().all(|x| x.0 == Kind::Error),
        "Rektionsfehler mit Nicht-Wechselpräposition kein Fehler: {s:?}"
    );
}
