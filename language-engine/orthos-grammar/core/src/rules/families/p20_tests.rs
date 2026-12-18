// W7-GrammatikEngine Paket 20 (Klärungen vor der Schlussmessung): Regressionstests.
//  P1 KASUS-0039: Nominativpronomen als Objekt nur bei erkanntem Prädikat und sicher nicht als Subjekt eines (auch kommalosen) Teilsatzes.
//  P2 Typografische Optionen (ZEICHEN-0031, ZEICHEN-0034): Option, nie Fehler; echte Apostroph- und Punktfehler bleiben Fehler.
// Alle Sätze sind synthetisch. Lexikon wie in p19a_tests.rs.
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
    crate::check_text_epoche(text, Region::De, lex, 0, EPOCHE_MODERN).1
}

/// Befunde einer Regel: (Spanne, alle Vorschläge, Art, Sicherheit).
fn findings(
    lex: &CoreLexicon,
    text: &str,
    id: &str,
) -> Vec<(String, Vec<String>, Kind, Certainty)> {
    alle(lex, text)
        .into_iter()
        .filter(|f| RULES.get(f.rule as usize).map_or("", |r| r.id) == id)
        .map(|f| {
            (
                text.get(f.start as usize..f.end as usize)
                    .unwrap_or("")
                    .to_string(),
                f.replacements.iter().map(|r| r.value.clone()).collect(),
                f.kind,
                f.certainty,
            )
        })
        .collect()
}

const K39: &str = "OG-DE-KASUS-0039";

// ---------------------------------------------------------------------------------------------------------------------------------------
// P1 – KASUS-0039
// ---------------------------------------------------------------------------------------------------------------------------------------

/// Echte Objektfehler (Pronomen in Nominativform als Objekt eines bekannten Verbs): Befund, sicher, mit erstem Vorschlag.
/// (Satz, Spanne, erster Vorschlag)
const OBJEKTFEHLER: &[(&str, &str, &str)] = &[
    ("Ich sehe du kaum.", "du", "dich"),
    ("Er liebt ich sehr.", "ich", "mich"),
    ("Wir besuchen er morgen.", "er", "ihn"),
    ("Sie hört wir nicht.", "wir", "uns"),
    ("Ich frage du oft.", "du", "dich"),
    ("Du suchst er überall.", "er", "ihn"),
    ("Er kennt ich gut.", "ich", "mich"),
    ("Er hilft ich oft.", "ich", "mir"),
    ("Er gehorcht ich nie.", "ich", "mir"),
    ("Sie vertraut du nicht.", "du", "dir"),
    ("Wir folgen er heimlich.", "er", "ihm"),
    ("Ich begrüße du freundlich.", "du", "dich"),
    ("Er beobachtet wir genau.", "wir", "uns"),
    ("Ich vermisse du sehr.", "du", "dich"),
    ("Du weckst ich immer.", "ich", "mich"),
    ("Sie küsst er zärtlich.", "er", "ihn"),
    ("Wir holen er ab.", "er", "ihn"),
    ("Er zeigt ich das Haus.", "ich", "mir"),
    ("Es geht du gut.", "du", "dir"),
    ("Sie fragt wir nach dem Weg.", "wir", "uns"),
];

/// Gültige Sätze mit Subjekt, Komplementsatz oder echtem Objekt: kein Befund von KASUS-0039.
const GUELTIG: &[&str] = &[
    "Ich hoffe du gehst ganz gut.",
    "Ich glaube du hast recht.",
    "Ich weiß er kommt morgen.",
    "Ich denke wir schaffen das.",
    "Er sagt ich komme später.",
    "Wir sehen er kommt.",
    "Du siehst er kommt.",
    "Ich weiß du kannst das.",
    "Sie meint wir können gehen.",
    "Ich hoffe es geht dir gut.",
    "Ich sehe ihn im Garten.",
    "Er liebt mich sehr.",
    "Wir besuchen ihn morgen.",
    "Es geht dir gut.",
];

/// Mehrdeutige oder ungeklärte Lesart (unbekannte Verbform, Verb mit Satzkomplement, Verb ohne Objektrahmen): keine sichere Ersetzung.
const MEHRDEUTIG: &[&str] = &[
    "Ich hoffe du gehts ganz gut.",
    "Ich hoffe er kommts morgen.",
    "Ich glaube du hasts schwer.",
    "Ich denke wir schaffens.",
    "Ich weiß er kanns.",
    "Ich sehe du gehts gut.",
    "Ich glaube du auch.",
    "Ich hoffe er schon.",
    "Ich denke wir nicht.",
    "Ich meine ich auch.",
    "Ich hoffe du.",
    "Ich träume er.",
    "Ich wünsche du zufrieden.",
    "Ich sehe du xyzt gut.",
];

#[test]
fn kasus_0039_echte_objektfehler_bleiben_sichere_befunde() {
    let lex = lexikon();
    for (satz, span, suggestion) in OBJEKTFEHLER {
        let b = findings(&lex, satz, K39);
        assert!(
            b.iter().any(|(s, v, k, c)| s == span
                && v.first().map(String::as_str) == Some(*suggestion)
                && *k == Kind::Error
                && *c == Certainty::Certain),
            "{satz}: erwartet {K39} {span:?} -> {suggestion:?}, bekommen {b:?}"
        );
    }
}

#[test]
fn kasus_0039_gueltige_subjekte_und_objekte_bleiben_still() {
    let lex = lexikon();
    for satz in GUELTIG {
        let b = findings(&lex, satz, K39);
        assert!(b.is_empty(), "{satz}: unerwartet {b:?}");
    }
}

#[test]
fn kasus_0039_mehrdeutige_faelle_ohne_sichere_ersetzung() {
    let lex = lexikon();
    for satz in MEHRDEUTIG {
        let b = findings(&lex, satz, K39);
        // Keine sichere Ersetzung: kein sicherer Fehlerbefund mit Vorschlag. Still ist erlaubt; ein Befund nur als Nicht-Fehler oder unsicher.
        assert!(
            !b.iter()
                .any(|(_, v, k, c)| *k == Kind::Error && *c == Certainty::Certain && !v.is_empty()),
            "{satz}: sichere Ersetzung {b:?}"
        );
    }
}

#[test]
fn kasus_0039_gegenfall_gehst_und_gehts_unterscheiden_sich_nicht_im_kasusbefund() {
    let lex = lexikon();
    assert!(findings(&lex, "Ich hoffe du gehst ganz gut.", K39).is_empty());
    assert!(findings(&lex, "Ich hoffe du gehts ganz gut.", K39).is_empty());
    // Das Pronomen wird auch bei anderen Pronomen und Verben nicht zum Objekt, wenn ein Wort des Teilsatzes unbekannt ist.
    for (pron, verb) in [
        ("er", "kommts"),
        ("wir", "gehts"),
        ("ich", "machts"),
        ("du", "schaffsts"),
    ] {
        let satz = format!("Ich hoffe {pron} {verb} ganz gut.");
        assert!(findings(&lex, &satz, K39).is_empty(), "{satz}");
        let satz2 = format!("Ich sehe {pron} {verb} ganz gut.");
        assert!(findings(&lex, &satz2, K39).is_empty(), "{satz2}");
    }
}

#[test]
fn kasus_0039_vorschlaege_passen_zum_rahmen() {
    let lex = lexikon();
    // „es geht dir“: „dich“ ist nie ein Vorschlag.
    for satz in ["Es geht du gut.", "Es geht ich gut.", "Es geht er gut."] {
        let b = findings(&lex, satz, K39);
        assert!(!b.is_empty(), "{satz}");
        for (_, v, _, _) in &b {
            assert!(
                !v.iter().any(|x| x == "dich" || x == "mich" || x == "ihn"),
                "{satz}: Akkusativ bei Dativverb {v:?}"
            );
        }
    }
    // Reines Akkusativverb: nur die Akkusativform.
    let b = findings(&lex, "Er liebt du sehr.", K39);
    assert_eq!(
        b.first().map(|x| x.1.clone()),
        Some(vec!["dich".to_string()]),
        "{b:?}"
    );
    // Reines Dativverb: nur die Dativform.
    let b = findings(&lex, "Er hilft du oft.", K39);
    assert_eq!(
        b.first().map(|x| x.1.clone()),
        Some(vec!["dir".to_string()]),
        "{b:?}"
    );
    // Doppelobjektverb ohne weitere Ergänzung: alle Lesarten.
    let b = findings(&lex, "Ich gebe er.", K39);
    assert!(
        b.first()
            .is_some_and(|x| x.1 == vec!["ihn".to_string(), "ihm".to_string()]),
        "{b:?}"
    );
}

#[test]
fn kasus_0039_rede_und_zweites_praedikat_bleiben_still() {
    let lex = lexikon();
    for satz in [
        "Er sagte: „Ich sehe er im Garten.“",
        "Ich sehe er und du gehst heim.",
        "Ich sehe er: du gehst.",
    ] {
        let b = findings(&lex, satz, K39);
        assert!(b.is_empty(), "{satz}: {b:?}");
    }
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// P2 – typografische Optionen im Kern
// ---------------------------------------------------------------------------------------------------------------------------------------

#[test]
fn typografische_optionen_sind_optionen_und_nie_fehler() {
    let lex = lexikon();
    // (Satz, Regel, Spanne, Vorschlag)
    for (satz, id, spanne, vorschlag) in [
        ("Das ist Lukas' Auto.", "OG-DE-ZEICHEN-0034", "'", "’"),
        ("Das ist Hans' Hut.", "OG-DE-ZEICHEN-0034", "'", "’"),
        (
            "Ich weiß nicht, ... was ich sagen soll.",
            "OG-DE-ZEICHEN-0031",
            "...",
            "…",
        ),
        ("Er wartete ... und ging.", "OG-DE-ZEICHEN-0031", "...", "…"),
    ] {
        let b = findings(&lex, satz, id);
        assert!(
            b.iter().any(|(s, v, k, _)| s == spanne
                && v.first().map(String::as_str) == Some(vorschlag)
                && *k == Kind::Option),
            "{satz}: {id} als Option erwartet, bekommen {b:?}"
        );
        assert!(
            !b.iter().any(|(_, _, k, _)| *k == Kind::Error),
            "{satz}: {id} darf kein Fehler sein, bekommen {b:?}"
        );
        // Kein anderer Befund auf dem normgerechten Satz ist ein sicherer oder wahrscheinlicher Fehler dieser Spanne.
        let error: Vec<_> = alle(&lex, satz)
            .into_iter()
            .filter(|f| {
                f.kind == Kind::Error
                    && satz
                        .get(f.start as usize..f.end as usize)
                        .is_some_and(|s| s.contains('\'') || s.contains("..."))
            })
            .collect();
        assert!(error.is_empty(), "{satz}: unerwarteter Fehler {error:?}");
    }
}

#[test]
fn echte_apostroph_und_punktfehler_bleiben_fehler() {
    let lex = lexikon();
    // (Satz, Regel, Spanne)
    for (satz, id, spanne) in [
        ("Das ist Hans's Auto.", "OG-DE-ZEICHEN-0027", "Hans's"),
        ("Ich weiß nicht....", "OG-DE-ZEICHEN-0024", "...."),
        ("Ich weiß nicht.....", "OG-DE-ZEICHEN-0024", "....."),
        ("Ich weiß nicht..", "OG-DE-ZEICHEN-0016", ".."),
    ] {
        let b = findings(&lex, satz, id);
        assert!(
            b.iter()
                .any(|(s, _, k, c)| s == spanne && *k == Kind::Error && *c == Certainty::Certain),
            "{satz}: {id} als sicherer Fehler erwartet, bekommen {b:?}"
        );
    }
}

#[test]
fn normgerechte_schreibweisen_ohne_typografiebefund() {
    let lex = lexikon();
    for satz in [
        "Das ist Lukas’ Auto.",
        "Ich weiß nicht…",
        "Das ist Lukas’ Auto und Hans’ Hut.",
    ] {
        let b: Vec<_> = alle(&lex, satz)
            .into_iter()
            .filter_map(|f| RULES.get(f.rule as usize).map(|r| r.id))
            .filter(|id| id.contains("ZEICHEN-00"))
            .collect();
        assert!(b.is_empty(), "{satz}: unerwartet {b:?}");
    }
}
