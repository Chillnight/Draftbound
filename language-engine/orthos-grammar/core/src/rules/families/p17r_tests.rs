// W7-GrammatikEngine Paket 17R (begrenzte Regelrevision der nachgebesserten Konstruktionen P8 bis P17): Regressionstests.
//  - KASUS-0024 Version 4: Regentenklassen für „in“ (Nachtrag Opus): reine Bewegungsverben stillen vor Zahl und Zeitnomen nicht,
//    Einteilung/Verwandlung/Platzierung/sonstige Valenzverben schon; Maßapposition („mit drei Tage Arbeit“) bestätigt.
//  - KONGRUENZ-0001/-0009, KASUS-0003/-0022, KONGRUENZ-0007, KOMMA-0021/-0039, ORTHO-0016/-0052: Korrekturen aus den Blindfällen.
// Alle Sätze sind synthetisch. Positivfälle prüfen Regel, Spanne und ersten Vorschlag, Negativfälle, dass die Regel keinen Befund
// liefert. Lexikon wie in p17n_tests.rs.
use crate::contract::{RawFinding, Region};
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
    // KASUS-0024, Regentenklassen (Nachtrag): reine Bewegungsverben stillen nicht.
    (
        "Der Film läuft in zwei Tage an.",
        "OG-DE-KASUS-0024",
        "Tage",
        "Tagen",
    ),
    (
        "Wir fahren in ein paar Tage zur Küste.",
        "OG-DE-KASUS-0024",
        "Tage",
        "Tagen",
    ),
    (
        "Sie kommt in drei Tage zurück.",
        "OG-DE-KASUS-0024",
        "Tage",
        "Tagen",
    ),
    (
        "Wir gehen in vier Monate weg.",
        "OG-DE-KASUS-0024",
        "Monate",
        "Monaten",
    ),
    (
        "Er fliegt in 5 Tage nach Rom.",
        "OG-DE-KASUS-0024",
        "Tage",
        "Tagen",
    ),
    // Massapposition bestätigt.
    (
        "Mit drei Tage Arbeit rechnen wir.",
        "OG-DE-KASUS-0024",
        "Tage",
        "Tagen",
    ),
    (
        "Mit bis zu ein paar Tage Arbeit rechnen wir.",
        "OG-DE-KASUS-0024",
        "Tage",
        "Tagen",
    ),
    // KONGRUENZ-0001: temporales vor/in verlangt den Dativ im Vorschlag.
    (
        "Wir haben uns vor einen Woche getroffen.",
        "OG-DE-KONGRUENZ-0001",
        "einen Woche",
        "einer Woche",
    ),
    (
        "Das Paket kommt in einen Woche an.",
        "OG-DE-KONGRUENZ-0001",
        "einen Woche",
        "einer Woche",
    ),
    // KONGRUENZ-0009: Doppelbegleiter mitten im Satz.
    (
        "Ich habe die meine Tasche verloren.",
        "OG-DE-KONGRUENZ-0009",
        "die meine",
        "meine",
    ),
    (
        "Gestern hat der mein Bruder das Auto repariert.",
        "OG-DE-KONGRUENZ-0009",
        "der mein",
        "mein",
    ),
    (
        "Sie gab dem ihr Kind einen Kuss.",
        "OG-DE-KONGRUENZ-0009",
        "dem ihr",
        "ihrem",
    ),
    (
        "Sie hilft der ihr Mutter im Garten.",
        "OG-DE-KONGRUENZ-0009",
        "der ihr",
        "ihrer",
    ),
    (
        "Er dankt dem seinen Lehrer sehr.",
        "OG-DE-KONGRUENZ-0009",
        "dem seinen",
        "seinem",
    ),
    (
        "Wir sehen das unser Haus von weitem.",
        "OG-DE-KONGRUENZ-0009",
        "das unser",
        "unser",
    ),
    (
        "Die ihr Finger ruhte auf dem Tisch.",
        "OG-DE-KONGRUENZ-0009",
        "Die ihr",
        "Ihr",
    ),
    (
        "Der ihre Stimme klang plötzlich heiser.",
        "OG-DE-KONGRUENZ-0009",
        "Der ihre",
        "Ihre",
    ),
    (
        "Der deine Mutter würde mich köpfen.",
        "OG-DE-KONGRUENZ-0009",
        "Der deine",
        "Deine",
    ),
    // KASUS-0003: Pronomenstamm, schwache Maskulina, Uhrzeit.
    (
        "Die Party findet bei unseren Nachbar statt.",
        "OG-DE-KASUS-0003",
        "unseren Nachbar",
        "unseren Nachbarn",
    ),
    (
        "Ich fahre mit meinen Nachbar nach Hause.",
        "OG-DE-KASUS-0003",
        "meinen Nachbar",
        "meinen Nachbarn",
    ),
    (
        "Er geht mit euer Hund.",
        "OG-DE-KASUS-0003",
        "euer Hund",
        "eurem Hund",
    ),
    (
        "Das Geschenk ist von meine Schwester.",
        "OG-DE-KASUS-0003",
        "meine Schwester",
        "meiner Schwester",
    ),
    (
        "Die Sitzung beginnt um einer Uhr.",
        "OG-DE-KASUS-0003",
        "einer Uhr",
        "ein Uhr",
    ),
    // KASUS-0022: Monat nach am.
    (
        "Er kam am Dezember nach Hause.",
        "OG-DE-KASUS-0022",
        "am Dezember",
        "im Dezember",
    ),
    (
        "Am Dezember fahren wir weg.",
        "OG-DE-KASUS-0022",
        "Am Dezember",
        "Im Dezember",
    ),
    // KOMMA-0039: außer + zu-Infinitiv.
    (
        "Außer nach Hause zu gehen hat sie keine Pläne.",
        "OG-DE-KOMMA-0039",
        "gehen",
        "gehen,",
    ),
    // ORTHO-0016: Vorschläge nach der Schreibart der Quelle.
    (
        "Die Au pair Mädchen kommen morgen.",
        "OG-DE-ORTHO-0016",
        "Au pair Mädchen",
        "Au-pair-Mädchen",
    ),
    (
        "Er trägt ein T Shirt aus Baumwolle.",
        "OG-DE-ORTHO-0016",
        "T Shirt",
        "T-Shirt",
    ),
    (
        "Wir arbeiten im Call Center.",
        "OG-DE-ORTHO-0016",
        "Call Center",
        "Callcenter",
    ),
    // ORTHO-0052: Zahlzusammensetzung als Durchkopplung, nie als falsche Zusammenschreibung.
    (
        "Wir wohnen in einer 3 Zimmer Wohnung.",
        "OG-DE-ORTHO-0052",
        "3 Zimmer Wohnung",
        "3-Zimmer-Wohnung",
    ),
    (
        "Wir wohnen in einer drei Zimmer Wohnung.",
        "OG-DE-ORTHO-0052",
        "drei Zimmer Wohnung",
        "Dreizimmerwohnung",
    ),
    (
        "Ich suche einen zwei Zimmer Wohnung in Stadtmitte.",
        "OG-DE-ORTHO-0052",
        "zwei Zimmer Wohnung",
        "Zweizimmerwohnung",
    ),
    // ORTHO-0052 bleibt für freie Komposita.
    (
        "Wir suchen ein Kinder Zimmer in der Nähe.",
        "OG-DE-ORTHO-0052",
        "Kinder Zimmer",
        "Kinderzimmer",
    ),
];

/// (Satz, Regel): die Regel liefert keinen Befund.
const NEGATIV: &[(&str, &str)] = &[
    // KASUS-0024: Einteilung, Verwandlung, Platzierung, sonstige Valenzverben (Veränderung) stillen weiter.
    ("Wir teilen die Woche in sieben Tage.", "OG-DE-KASUS-0024"),
    (
        "Ein Jahr wird in zwölf Monate eingeteilt.",
        "OG-DE-KASUS-0024",
    ),
    ("Sie legt das Fest in drei Tage.", "OG-DE-KASUS-0024"),
    ("Wir stellen den Plan in fünf Tage.", "OG-DE-KASUS-0024"),
    ("Er schickt die Karte in zwei Tage.", "OG-DE-KASUS-0024"),
    ("Er legt das Buch in zwei Tage.", "OG-DE-KASUS-0024"),
    ("Die Miete steigt in zwei Monate.", "OG-DE-KASUS-0024"),
    ("Das Jahr in zwölf Monate.", "OG-DE-KASUS-0024"),
    // KOMMA-0021: Objekt einer eingeleiteten Infinitivgruppe.
    (
        "Ohne einen Plan zu haben, begann er das Projekt.",
        "OG-DE-KOMMA-0021",
    ),
    (
        "Er begann, ohne einen Plan zu haben, das Projekt.",
        "OG-DE-KOMMA-0021",
    ),
    (
        "Um eine Chance zu haben, trainiert sie täglich.",
        "OG-DE-KOMMA-0021",
    ),
    // ORTHO-0052: Zahlzusammensetzung und Maßangabe.
    ("Mit drei Tage Arbeit rechnen wir.", "OG-DE-ORTHO-0052"),
    // KONGRUENZ-0007: Monat nach Zahlwort ohne Pluralvorschlag.
    ("Die Party ist am drei Mai.", "OG-DE-KONGRUENZ-0007"),
    // KONGRUENZ-0009: Relativlesart, dass-Lesart, Demonstrativa mit Zeitangabe, Pronomen ohne Nomen.
    ("Ich sehe das mein Bruder kommt.", "OG-DE-KONGRUENZ-0009"),
    ("Ich habe die diese Woche gesehen.", "OG-DE-KONGRUENZ-0009"),
    (
        "Sie nimmt die Tasche, die meine Mutter gekauft hat.",
        "OG-DE-KONGRUENZ-0009",
    ),
    (
        "Ich kenne den Mann, den meine Mutter liebt.",
        "OG-DE-KONGRUENZ-0009",
    ),
    (
        "Die ihr Geld verlor, ging zur Bank.",
        "OG-DE-KONGRUENZ-0009",
    ),
    ("Die ihr hier wartet, kommt herein.", "OG-DE-KONGRUENZ-0009"),
    ("Er hat die ihren gesehen.", "OG-DE-KONGRUENZ-0009"),
    ("So wäre das mein Tod.", "OG-DE-KONGRUENZ-0009"),
    ("Ist das euer Haus?", "OG-DE-KONGRUENZ-0009"),
    (
        "Der Wagen mähte die unseren reihenweise nieder.",
        "OG-DE-KONGRUENZ-0009",
    ),
    // KASUS-0022: Datum mit Tageszahl, Zusammensetzung.
    ("Er kam am 3. Dezember nach Hause.", "OG-DE-KASUS-0022"),
    ("Er kam im Dezember nach Hause.", "OG-DE-KASUS-0022"),
    ("Er arbeitet am Dezember-Ende.", "OG-DE-KASUS-0022"),
    // KASUS-0003: korrekte Fassungen.
    (
        "Die Party findet bei unseren Nachbarn statt.",
        "OG-DE-KASUS-0003",
    ),
    ("Die Sitzung beginnt um ein Uhr.", "OG-DE-KASUS-0003"),
];

#[test]
fn p17r_positive_faelle_melden_regel_spanne_und_vorschlag() {
    let lex = lexikon();
    let mut deviations: Vec<String> = Vec::new();
    for (satz, id, span, suggestion) in POSITIV {
        let hit = findings(&lex, satz, id);
        if !hit
            .iter()
            .any(|(s, v)| s == span && v.as_deref() == Some(*suggestion))
        {
            deviations.push(format!(
                "{satz:?}: erwartet {id} {span:?} -> {suggestion:?}, gefunden {hit:?}"
            ));
        }
    }
    assert!(
        deviations.is_empty(),
        "{} Abweichungen:\n{}",
        deviations.len(),
        deviations.join("\n")
    );
}

#[test]
fn p17r_negative_cases_stay_silent() {
    let lex = lexikon();
    let mut abweichungen: Vec<String> = Vec::new();
    for (satz, id) in NEGATIV {
        let treffer = findings(&lex, satz, id);
        if !treffer.is_empty() {
            abweichungen.push(format!("{satz:?}: unerwartet {id} {treffer:?}"));
        }
    }
    assert!(
        abweichungen.is_empty(),
        "{} Abweichungen:\n{}",
        abweichungen.len(),
        abweichungen.join("\n")
    );
}

#[test]
fn p17r_versionen_und_regeltabelle() {
    // Versionen laut Paket 17R (Rust und JS gleich); Regeltabelle append-only unverändert.
    let version = |id: &str| RULES[crate::rules::rule_index(id).expect("Regel") as usize].version;
    for (id, v) in [
        ("OG-DE-KONGRUENZ-0001", 8), // F12: the determiner joins the list; F5c: „Herr“ goes to KONGRUENZ-0005
        ("OG-DE-KONGRUENZ-0002", 5), // F12: the group with the repaired determiner; QG4 R1: Version 4 (abgeleitete Lesarten)
        ("OG-DE-KONGRUENZ-0004", 6), // QG3: Version 5, QG4 R1: Version 6
        ("OG-DE-KONGRUENZ-0006", 4), // F12: the degree of the adjective in the list; F5c: weak masculines go to KONGRUENZ-0005
        ("OG-DE-KONGRUENZ-0007", 4),
        ("OG-DE-KONGRUENZ-0009", 4),
        ("OG-DE-KASUS-0003", 8), // F12: 8 (steps back behind KONGRUENZ-0002); F11: 7 (replacement lists); F5a (K-25): silent in direct speech
        ("OG-DE-KASUS-0009", 5), // F12: the verb orders the cases; F5c: weak masculines behind a determiner go to KONGRUENZ-0005
        ("OG-DE-KASUS-0013", 3),
        ("OG-DE-KASUS-0022", 3),
        ("OG-DE-KASUS-0024", 4),
        ("OG-DE-KASUS-0027", 4), // Paket 18 A6+: Version 3; F5a: Version 4
        ("OG-DE-ORTHO-0016", 2),
        ("OG-DE-ORTHO-0052", 2),
        ("OG-DE-KOMMA-0021", 2),
        ("OG-DE-KOMMA-0035", 2),
        ("OG-DE-KOMMA-0036", 2),
        ("OG-DE-KOMMA-0039", 2),
    ] {
        assert_eq!(version(id), v, "{id}");
    }
    // Paket 18 Teil B hängt 13 Regeln an (Index 303 bis 315); die ersten 303 Einträge und die Lage von KASUS-0027 (Index 302) bleiben.
    assert!(RULES.len() >= 303);
    assert_eq!(RULES.get(302).map(|r| r.id), Some("OG-DE-KASUS-0027"));
}

/// (Satz, Regel, Vorschläge, die alle enthalten sein müssen): sicherer Fehler, mehrere plausible Minimalkorrekturen -> nur Vorschläge.
const MEHRERE: &[(&str, &str, &[&str])] = &[
    (
        "Mit guten Freund reise ich.",
        "OG-DE-KONGRUENZ-0004",
        &["gutem Freund", "guten Freunden"],
    ),
    (
        "Mit kleinem Kinder spielt er.",
        "OG-DE-KASUS-0009",
        &["kleinem Kind", "kleinen Kindern"],
    ),
    (
        "Er kommt mit den Hund.",
        "OG-DE-KASUS-0003",
        &["dem Hund", "den Hunden"],
    ),
    (
        "Mit kalten Wasser wäscht sie sich.",
        "OG-DE-KONGRUENZ-0004",
        &["kaltem Wasser", "dem kalten Wasser"],
    ),
    (
        "Mit schwarz Kaffee war sie zufrieden.",
        "OG-DE-KONGRUENZ-0006",
        &["schwarzem Kaffee", "dem schwarzen Kaffee"],
    ),
    (
        "Er wartet mit alt Freund auf den Bus.",
        "OG-DE-KONGRUENZ-0006",
        &["altem Freund", "dem alten Freund"],
    ),
];

#[test]
fn p17r_mehrdeutige_faelle_liefern_nur_vorschlaege() {
    use crate::contract::EditSafety;
    let lex = lexikon();
    let mut abweichungen: Vec<String> = Vec::new();
    for (satz, id, expected) in MEHRERE {
        let f = alle(&lex, satz)
            .into_iter()
            .find(|f| RULES.get(f.rule as usize).map_or("", |r| r.id) == *id);
        match f {
            None => abweichungen.push(format!("{satz:?}: kein Befund {id}")),
            Some(f) => {
                let values: Vec<&str> = f.replacements.iter().map(|r| r.value.as_str()).collect();
                if f.replacements.len() < 2
                    || f.replacements
                        .iter()
                        .any(|r| r.safety != EditSafety::SuggestOnly)
                    || !expected.iter().all(|e| values.contains(e))
                {
                    abweichungen.push(format!(
                        "{satz:?}: Vorschläge {values:?}, erwartet {expected:?}, alle SuggestOnly"
                    ));
                }
            }
        }
    }
    assert!(
        abweichungen.is_empty(),
        "{} Abweichungen:
{}",
        abweichungen.len(),
        abweichungen.join(
            "
"
        )
    );
}

#[test]
fn p17r_eindeutige_faelle_behalten_den_einzelvorschlag() {
    let lex = lexikon();
    // Gegenprobe: eindeutiger Fehler (Plural erkennbar) -> ein Vorschlag, keine Mehrdeutigkeit.
    let f = alle(&lex, "Ich spiele mit den Kinder.")
        .into_iter()
        .find(|f| RULES.get(f.rule as usize).map_or("", |r| r.id) == "OG-DE-KONGRUENZ-0013")
        .expect("KONGRUENZ-0013");
    assert_eq!(
        f.replacements
            .iter()
            .map(|r| r.value.as_str())
            .collect::<Vec<_>>(),
        vec!["Kindern"]
    );
}
