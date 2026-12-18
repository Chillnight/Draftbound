// W7-GrammatikEngine: Tests der Familie KONGRUENZ (Owner M2-D3), nur Testcode, vorbehaltlich C0.
// Ende-zu-Ende über crate::check_text mit einer echten CoreLexicon (Wörterbuch und Synthese aus lexicon/runtime/morphology-de,
// Reviewed-Zeilen aus tests/fixtures/w7-ge/kongruenz-reviewed.json, erzeugt von tools/w7-kongruenz/make-kongruenz-fixtures.mjs).
// Je Regel: Positiv-, Negativ- und Mehrdeutigkeitsfälle (eigene Sätze) in allen drei Regionen; Katalog §28 (Nr. 1–30 der
// Kongruenzfälle) mit Fehler- und Korrektfall; kein Befund doppelt mit AGREE-0001..0003.
use crate::contract::{RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];

/// Extrahiert den Wert des Schlüssels "zeilen" aus der Fixturedatei (JSON-Zeichenkette mit Escapes) als Bytes.
fn lines_from_json(json: &str) -> Option<Vec<u8>> {
    let key = "\"zeilen\": \"";
    let start = json.find(key)? + key.len();
    let mut chars = json.get(start..)?.chars();
    let mut out: Vec<u8> = Vec::new();
    loop {
        let c = chars.next()?;
        match c {
            '"' => break,
            '\\' => match chars.next()? {
                'n' => out.push(b'\n'),
                't' => out.push(b'\t'),
                'r' => out.push(b'\r'),
                'b' => out.push(8),
                'f' => out.push(12),
                '"' => out.push(b'"'),
                '\\' => out.push(b'\\'),
                '/' => out.push(b'/'),
                'u' => {
                    let hex: String = (0..4).filter_map(|_| chars.next()).collect();
                    let ch = char::from_u32(u32::from_str_radix(&hex, 16).ok()?)?;
                    let mut buf = [0u8; 4];
                    out.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
                }
                _ => return None,
            },
            other => {
                let mut buf = [0u8; 4];
                out.extend_from_slice(other.encode_utf8(&mut buf).as_bytes());
            }
        }
    }
    Some(out)
}

/// Kern-Lexik mit echtem Wörterbuch, Synthese und den Reviewed-Zeilen aus Seed und Delta.
fn lexikon() -> CoreLexicon {
    let base = format!(
        "{}/../../../lexicon/runtime/morphology-de",
        env!("CARGO_MANIFEST_DIR")
    );
    let dict = std::fs::read(format!("{base}/german.dict")).expect("german.dict lesbar");
    let synth =
        std::fs::read(format!("{base}/german_synth.dict")).expect("german_synth.dict lesbar");
    let fixture = std::fs::read_to_string(format!(
        "{}/../../../tests/fixtures/w7-ge/kongruenz-reviewed.json",
        env!("CARGO_MANIFEST_DIR")
    ))
    .expect("Reviewed-Fixture lesbar");
    let zeilen = lines_from_json(&fixture).expect("zeilen-Feld der Fixture");
    CoreLexicon::from_buffers(dict, synth, zeilen)
        .expect("Lexik aus Wörterbuch, Synthese und Reviewed-Zeilen laden")
}

/// Ein Befund der Familie KONGRUENZ mit Regelkennung, Befundtext und Ersatzwerten.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Fund {
    regel: &'static str,
    text: String,
    replacement: Vec<String>,
}

fn rule_id(f: &RawFinding) -> &'static str {
    RULES.get(f.rule as usize).map_or("", |r| r.id)
}

/// Alle Befunde eines Textes (alle Regeln) mit Regelkennung und Spanne (für die Doppelbefundprüfung).
fn alle_matches(lex: &CoreLexicon, text: &str, region: Region) -> Vec<(&'static str, u32, u32)> {
    crate::check_text(text, region, lex, 0)
        .1
        .iter()
        .map(|f| (rule_id(f), f.start, f.end))
        .collect()
}

/// Befunde der Familie KONGRUENZ eines Textes in einer Region.
fn kongruenz_matches(lex: &CoreLexicon, text: &str, region: Region) -> Vec<Fund> {
    let (_seg, raw) = crate::check_text(text, region, lex, 0);
    raw.iter()
        .filter(|f| rule_id(f).starts_with("OG-DE-KONGRUENZ"))
        .map(|f| Fund {
            regel: rule_id(f),
            text: text
                .get(f.start as usize..f.end as usize)
                .unwrap_or("")
                .to_string(),
            replacement: f.replacements.iter().map(|r| r.value.clone()).collect(),
        })
        .collect()
}

/// Positive Fälle: Regel muss melden, Befundtext und erster Vorschlag stimmen (sofern angegeben).
const POSITIV_0001: [(&str, &str, Option<&str>); 5] = [
    (
        "Der König gab den Prinzessin das Schwert.",
        "den Prinzessin",
        Some("der Prinzessin"),
    ),
    ("Ich sah den Frau am Fluss.", "den Frau", None),
    ("Das Mädchen sah die Hund im Garten.", "die Hund", None),
    ("Wir besuchen die Mann im Dorf.", "die Mann", None),
    ("Er hilft dem Kinder.", "dem Kinder", None),
];
const NEGATIV_0001: [&str; 5] = [
    "Der König gab der Prinzessin das Schwert.",
    "Ich sah den Hund im Garten.",
    "Das Haus steht am Fluss.",
    "Wir sehen die Häuser am Fluss.",
    "Ein Mann kam nach Hause.",
];
const MEHRDEUTIG_0001: [&str; 3] = [
    "Die Bank steht hier.",
    "Die Kinder spielen im Garten.",
    "Der Leiter kam spät.",
];

const POSITIV_0002: [(&str, &str, Option<&str>); 5] = [
    ("Die alte Häuser stehen am Fluss.", "alte", Some("alten")),
    // F12: the determiner can be the wrong word, so the finding covers the group and the repaired adjective stays first
    (
        "Der großen Hund schläft.",
        "Der großen Hund",
        Some("Der große Hund"),
    ),
    ("Die neue Häuser stehen hier.", "neue", Some("neuen")),
    ("Ein alte Mann kam nach Hause.", "alte", Some("alter")),
    (
        "Die großen Frau lacht.",
        "Die großen Frau",
        Some("Die große Frau"),
    ),
];
const NEGATIV_0002: [&str; 5] = [
    "Die alten Häuser stehen am Fluss.",
    "Der große Hund schläft.",
    "Das alte Haus steht am Fluss.",
    "Ein großer Hund kam nach Hause.",
    "Die kleinen Kinder spielen im Garten.",
];
const MEHRDEUTIG_0002: [&str; 3] = [
    "Die große Bank steht hier.",
    "Den alten Mann sah sie.",
    "Die gute Tat zählt.",
];

// F4 (version 3): the first two rows were „Die Katze schlafen.“ and „Das Mädchen spielen.“; an infinitive that closes its clause part
// behind a group that can be its object is a sentence equivalent now (KATALOG_LUECKE_F4). The verb does not close the part here.
const POSITIV_0003: [(&str, &str, Option<&str>); 5] = [
    (
        "Die Katze schlafen den ganzen Tag.",
        "schlafen",
        Some("schläft"),
    ),
    ("Das Mädchen spielen im Hof.", "spielen", Some("spielt")),
    ("Der Hund bellen.", "bellen", Some("bellt")),
    ("Er spielen.", "spielen", Some("spielt")),
    ("Ich schlafen.", "schlafen", Some("schlafe")),
];
const NEGATIV_0003: [&str; 7] = [
    "Die Katzen schlafen.",
    "Die Katze schlafen sehen.",
    "Die Kinder lässt er spielen.",
    "Die Katze muss schlafen.",
    "Die Katze schlafen?",
    "„Die Katze schlafen.“, sagte er.",
    "Wir laufen durch den Wald.",
];
const MEHRDEUTIG_0003: [&str; 3] = ["Sie spielen.", "Die Kinder spielen.", "Die Katzen laufen."];

/// Katalog §28 (DATENSATZ-PLAN §4), Kongruenzfälle: Fehlerfälle mit erwarteter Spanne und erstem Vorschlag.
/// F4: the catalog cases no. 1 and no. 30 stand in KATALOG_LUECKE_F4.
const KATALOG_FEHLER: [(&str, &str, &str, &str); 3] = [
    (
        "Der König gab den Prinzessin das Schwert.",
        "KONGRUENZ-0001",
        "den Prinzessin",
        "der Prinzessin",
    ),
    (
        "Die alte Häuser stehen am Fluss.",
        "KONGRUENZ-0002",
        "alte",
        "alten",
    ),
    (
        "Der großen Hund schläft.",
        "KONGRUENZ-0002",
        "Der großen Hund",
        "Der große Hund",
    ),
];
/// F4, section S of the release (named price): catalog §28 no. 1 and no. 30 are real errors with the shape of an infinitive group
/// as a sentence equivalent („Die Miete zahlen.“). The form does not separate them, so OG-DE-KONGRUENZ-0003 (version 3) is silent.
const KATALOG_LUECKE_F4: [&str; 2] = ["Die Katze schlafen.", "Das Mädchen spielen."];
/// Katalog §28 Korrektfälle (kein Befund in keiner Region): Nr. 2, 4, 5, 9, 21, 22, 26, 29.
const KATALOG_KORREKT: [&str; 8] = [
    "Die Katzen schlafen.",
    "Der König gab der Prinzessin das Schwert.",
    "Den König sah die Prinzessin.",
    "Wir laufen durch den Wald.",
    "Das alte Haus steht am Fluss.",
    "Die alten Häuser stehen am Fluss.",
    "Der große Hund schläft.",
    "Das Mädchen spielt.",
];

/// F4: the two catalog cases with the shape of an infinitive group carry no finding of the family (a named detection gap).
#[test]
fn katalog_infinitive_group_cases_are_a_named_gap_since_f4() {
    let lex = lexikon();
    for text in KATALOG_LUECKE_F4 {
        for region in REGIONEN {
            let matches = kongruenz_matches(&lex, text, region);
            assert!(matches.is_empty(), "{text} ({region:?}): {matches:?}");
        }
    }
}

/// F4, rework R1-2 (mark_ends_clause_part): the infinitive closes its clause part before every mark that ends the part,
/// a semicolon, a colon, a dash and an opening bracket as well as a stop and a comma. Red before. A group that is
/// nominative only and a verb with a word behind it keep the finding before the same marks.
#[test]
fn infinitive_group_closes_its_clause_part_before_every_mark_that_ends_it() {
    let lex = lexikon();
    for region in REGIONEN {
        for text in [
            "Die Miete zahlen; den Brief abschicken.",
            "Die Miete zahlen – das war alles.",
            "Die Miete zahlen: Das war sein Plan.",
            "Die Lampe löschen (wie jeden Abend).",
            "Die Miete zahlen, das war alles.",
            "Die Miete zahlen.",
        ] {
            let matches = kongruenz_matches(&lex, text, region);
            assert!(matches.is_empty(), "{text} ({region:?}): {matches:?}");
        }
        for text in [
            "Der Hund bellen; niemand kam.",
            "Der Hund bellen – und alle erschraken.",
            "Der Hund bellen: Das hörte man weit.",
            "Der Hund bellen (wie jeden Abend).",
            "Die Frau lachen laut – und alle sahen hin.",
        ] {
            let matches = kongruenz_matches(&lex, text, region);
            assert_eq!(matches.len(), 1, "{text} ({region:?}): {matches:?}");
            assert_eq!(matches[0].regel, super::ID_0003, "{text} ({region:?})");
        }
    }
}

/// F4, rework R2 (subjekt_verb, section S): a proper-name reading of the noun (a surname with a feminine dative form) is
/// no case reading of the group, and a weak adjective without a feminine dative narrows the group. Red before. A name, a
/// feminine noun and a nominalised adjective as a real dative object stay silent.
#[test]
fn infinitive_group_reads_no_proper_name_reading_as_an_object() {
    let lex = lexikon();
    for region in REGIONEN {
        for (text, suggestion) in [
            ("Der Koch schimpfen.", "schimpft"),
            ("Der alte Koch schimpfen.", "schimpft"),
            ("Der Fischer warten; das Boot kam nicht.", "wartet"),
            ("Der Jäger schießen, und alle erschraken.", "schießt"),
            ("Der alte Fremde warten.", "wartet"),
        ] {
            let matches = kongruenz_matches(&lex, text, region);
            assert_eq!(matches.len(), 1, "{text} ({region:?}): {matches:?}");
            assert_eq!(matches[0].regel, super::ID_0003, "{text} ({region:?})");
            assert_eq!(
                matches[0].replacement.first().map(String::as_str),
                Some(suggestion),
                "{text} ({region:?})"
            );
        }
        for text in [
            "Der Anna helfen, das wollte er.",
            "Der Frau Bauer danken.",
            "Der alten Frau Koch helfen.",
            "Der Maria schreiben; mehr blieb nicht.",
            "Der Köchin helfen.",
            "Der Fremden danken.",
            "Der alten Fremden helfen.",
            "Der Fremde warten.",
        ] {
            let matches = kongruenz_matches(&lex, text, region);
            assert!(matches.is_empty(), "{text} ({region:?}): {matches:?}");
        }
    }
}

#[test]
fn katalog_fehlerfaelle_werden_in_allen_regionen_erkannt() {
    let lex = lexikon();
    for (text, regel, spanne, erster) in KATALOG_FEHLER {
        for region in REGIONEN {
            let matches = kongruenz_matches(&lex, text, region);
            let hit = matches
                .iter()
                .find(|f| f.regel.ends_with(regel) && f.text == spanne);
            let Some(f) = hit else {
                panic!(
                    "{text} ({region:?}): kein Befund {regel} auf „{spanne}“, Befunde {matches:?}"
                )
            };
            assert_eq!(
                f.replacement.first().map(String::as_str),
                Some(erster),
                "{text} ({region:?}): erster Vorschlag"
            );
        }
    }
}

#[test]
fn katalog_korrektfaelle_bleiben_ohne_kongruenzbefund() {
    let lex = lexikon();
    for text in KATALOG_KORREKT {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(funde.is_empty(), "{text} ({region:?}): Fehlalarm {funde:?}");
        }
    }
}

#[test]
fn katalog_nr3_nennt_den_zweiten_vorschlag_und_die_reihenfolge() {
    let lex = lexikon();
    let funde = kongruenz_matches(
        &lex,
        "Der König gab den Prinzessin das Schwert.",
        Region::De,
    );
    let f = funde
        .iter()
        .find(|f| f.regel.ends_with("KONGRUENZ-0001"))
        .expect("Befund 0001");
    assert_eq!(
        f.replacement,
        vec!["der Prinzessin", "die Prinzessin", "den Prinzessinnen"],
        "Dativ vor Akkusativ, dann Numerus-Vorschlag"
    );
}

#[test]
fn positivfaelle_jeder_regel_werden_gemeldet() {
    let lex = lexikon();
    for (text, span, erster) in POSITIV_0001
        .iter()
        .chain(POSITIV_0002.iter())
        .chain(POSITIV_0003.iter())
        .copied()
    {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(
                funde.iter().any(|f| f.text == span),
                "{text} ({region:?}): kein Befund auf „{span}“, Befunde {funde:?}"
            );
            if let Some(e) = erster {
                let f = funde.iter().find(|f| f.text == span).expect("Befund");
                assert_eq!(
                    f.replacement.first().map(String::as_str),
                    Some(e),
                    "{text} ({region:?}): erster Vorschlag"
                );
            }
        }
    }
}

#[test]
fn negativfaelle_bleiben_ohne_kongruenzbefund() {
    let lex = lexikon();
    for text in NEGATIV_0001
        .iter()
        .chain(NEGATIV_0002.iter())
        .chain(NEGATIV_0003.iter())
        .copied()
    {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(funde.is_empty(), "{text} ({region:?}): Fehlalarm {funde:?}");
        }
    }
}

#[test]
fn mehrdeutige_faelle_bleiben_ohne_kongruenzbefund() {
    let lex = lexikon();
    for text in MEHRDEUTIG_0001
        .iter()
        .chain(MEHRDEUTIG_0002.iter())
        .chain(MEHRDEUTIG_0003.iter())
        .copied()
    {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(
                funde.is_empty(),
                "{text} ({region:?}): Befund bei Mehrdeutigkeit {funde:?}"
            );
        }
    }
}

#[test]
fn no_finding_double_with_agree() {
    let lex = lexikon();
    let mut alle: Vec<&str> = Vec::new();
    alle.extend(POSITIV_0001.iter().map(|x| x.0));
    alle.extend(POSITIV_0002.iter().map(|x| x.0));
    alle.extend(POSITIV_0003.iter().map(|x| x.0));
    alle.extend(
        NEGATIV_0001
            .iter()
            .chain(NEGATIV_0002.iter())
            .chain(NEGATIV_0003.iter())
            .copied(),
    );
    alle.extend(
        MEHRDEUTIG_0001
            .iter()
            .chain(MEHRDEUTIG_0002.iter())
            .chain(MEHRDEUTIG_0003.iter())
            .copied(),
    );
    alle.extend(KATALOG_KORREKT.iter().copied());
    for text in alle {
        let findings = alle_matches(&lex, text, Region::De);
        for k in findings
            .iter()
            .filter(|b| b.0.starts_with("OG-DE-KONGRUENZ"))
        {
            let double = findings
                .iter()
                .any(|b| b.0.starts_with("DB-DE-AGREE") && b.1 == k.1 && b.2 == k.2);
            assert!(!double, "{text}: Doppelbefund {k:?} mit AGREE");
        }
    }
}

/// Muster aus dem Fehlalarmlauf (eigene Sätze mit demselben Bau): relatives „dessen“/„deren“, Relativpronomen nach Komma,
/// Pronomen „ihr“/„seiner“ ohne Artikel, Bindestrich-Komposita, feste Wendungen mit Adjektiv ohne Artikel.
const FEHLALARM_MUSTER: [&str; 12] = [
    "In diesem einen Worte lag Hoffnung.",
    "Die Wolfs– und Schweinsjagden begannen im Herbst.",
    "Er sah dessen Fenster an.",
    "Die Frau, die ärmliche Hütten baute, lachte.",
    "Der berühmte Erdbeben- und Wettermann kam nach Hause.",
    "Seit einiger Zeit wohnt er hier.",
    "Er sprach mit aller Gewalt.",
    "Ihr toten Soldaten, hört mich an.",
    "Hier warteten seiner glückliche Tage.",
    "Ich nahm sie an der linken Hand.",
    "Das eine Pferd war leidlich gut.",
    "Er stand an der einen Seite.",
];

#[test]
fn fehlalarmmuster_aus_dem_messlauf_bleiben_ohne_befund() {
    let lex = lexikon();
    for text in FEHLALARM_MUSTER {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(funde.is_empty(), "{text} ({region:?}): Fehlalarm {funde:?}");
        }
    }
}

/// K1 (M2-D3b): Jeder Vorschlag der Kopfregel ist eine grammatische Phrase; Begleiter- und Nomenwechsel ziehen das
/// Adjektiv per Synthese mit. Pflichtsätze der Abnahme: „den alten Frau“ darf nicht „die alten Frau“ ergeben, „Das neue
/// Bücher“ nicht „die neue Bücher“.
#[test]
fn k1_vorschlaege_sind_grammatische_phrasen() {
    let lex = lexikon();
    let f = kongruenz_matches(&lex, "Wir sahen den alten Frau nach.", Region::De);
    let k = f
        .iter()
        .find(|x| x.regel.ends_with("KONGRUENZ-0001"))
        .expect("Befund 0001 bei „den alten Frau“");
    assert!(
        !k.replacement.iter().any(|v| v == "die alten Frau"),
        "unzulässig: {:?}",
        k.replacement
    );
    assert!(
        k.replacement
            .iter()
            .any(|v| ["der alten Frau", "die alte Frau", "den alten Frauen"].contains(&v.as_str())),
        "{:?}",
        k.replacement
    );
    let f = kongruenz_matches(&lex, "Das neue Bücher liegen auf dem Tisch.", Region::De);
    let k = f
        .iter()
        .find(|x| x.regel.ends_with("KONGRUENZ-0001"))
        .expect("Befund 0001 bei „Das neue Bücher“");
    assert!(
        !k.replacement.iter().any(|v| v == "die neue Bücher"),
        "unzulässig: {:?}",
        k.replacement
    );
    assert!(
        k.replacement
            .iter()
            .any(|v| ["die neuen Bücher", "Das neue Buch"].contains(&v.as_str())),
        "{:?}",
        k.replacement
    );
}

/// K2 (M2-D3b): Ausnahmen melden nicht. (a) feste Wendung mit erstarrtem Kasus, (b) einem vor Nomen fester Verbverbindungen,
/// (c) und (d) substantivierter Kopf bzw. „letzteren“ als Fügung.
#[test]
fn k2_ausnahmen_melden_nicht() {
    let lex = lexikon();
    for text in [
        "Das gefiel ihm über die Maßen gut.",
        "Sie muss nur zu einem Sorge tragen.",
        "Waren in den letzteren Verwundete?",
        "Er kam des letzteren Rüstungen wegen.",
    ] {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(
                funde.is_empty(),
                "{text} ({region:?}): Befund trotz Ausnahme {funde:?}"
            );
        }
    }
}

/// K4 (M2-D3b, Recall 0003): Ergänzungen nach dem Verb sperren den Befund nicht, wenn das Subjekt eindeutig Nominativ ist;
/// Possessivbegleiter zählen als Subjektbegleiter. Positivfälle mit Befundspanne und erstem Vorschlag.
const K4_POSITIV: [(&str, &str, &str); 6] = [
    ("Der Lehrer lesen ein Buch.", "lesen", "liest"),
    ("Der Bauer pflügen das Feld.", "pflügen", "pflügt"),
    ("Die Lehrerin lesen ein Buch.", "lesen", "liest"),
    ("Das Kind lesen ein Buch.", "lesen", "liest"),
    ("Mein Onkel kochen gern.", "kochen", "kocht"),
    ("Meine Schwester kommen morgen.", "kommen", "kommt"),
];

/// K4-Schutzfälle: Finite Verbform, Kopula, Modal- oder Hilfsverb, zweites Verb, Frage, und mehrdeutige Folgephrase, die
/// selbst als Subjekt passen kann (Plural), bleiben ohne Befund.
const K4_NEGATIV: [&str; 9] = [
    "Die Kinder lesen ein Buch.",
    "Mein Onkel kocht gern.",
    "Der Lehrer bleiben Lehrer.",
    "Die Katze schlafen sehen.",
    "Die Katze muss schlafen.",
    "Die Katze schlafen?",
    "Die Lehrerin lesen die Kinder.",
    "Der Bauer pflügen Felder.",
    "Sie spielen.",
];

#[test]
fn k4_recall_0003_erweitert_und_schuetzt() {
    let lex = lexikon();
    for (text, span, erster) in K4_POSITIV {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            let f = funde
                .iter()
                .find(|f| f.regel.ends_with("KONGRUENZ-0003") && f.text == span);
            let f = f.unwrap_or_else(|| {
                panic!("{text} ({region:?}): kein Befund 0003 auf „{span}“, Befunde {funde:?}")
            });
            assert_eq!(
                f.replacement.first().map(String::as_str),
                Some(erster),
                "{text} ({region:?}): erster Vorschlag"
            );
        }
    }
    for text in K4_NEGATIV {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(funde.is_empty(), "{text} ({region:?}): Befund {funde:?}");
        }
    }
}

#[test]
fn leerer_text_und_rand_erzeugen_keine_befunde() {
    let lex = lexikon();
    for text in ["", " ", "Der", "Die alte", "Er"] {
        assert!(
            kongruenz_matches(&lex, text, Region::De).is_empty(),
            "{text:?}"
        );
    }
}

/// M3-D9: Erweiterung der Begleiter (Possessiv-, Indefinit-, Demonstrativ- und Interrogativpronomen), Pluralbegleiter und
/// starke Flexion ohne Begleiter (0004). Je Erweiterung eigene Sätze: Positivfälle mit Befundspanne und einer erwarteten
/// Vorschlagsform (korrekte Zielform, nicht die Reihenfolge), Negativfälle (korrekte Sätze), mehrdeutige Fälle (keine Meldung).
/// Alle Fälle werden in drei Regionen geprüft.
const E1_POSITIV: [(&str, &str, &str, &str); 14] = [
    (
        "Ich sehe meine Hund am Fluss.",
        "0001",
        "meine Hund",
        "mein Hund | meinen Hund | meine Hunde",
    ),
    (
        "Sie lobt ihre guten Vater.",
        "0001",
        "ihre guten Vater",
        // F12: the repair of the determiner in the dative joins behind the values of the rule
        "ihr guter Vater | ihren guten Vater | ihre guten Väter | ihrem guten Vater",
    ),
    (
        "Ich habe kein Hunde.",
        "0001",
        "kein Hunde",
        "keine Hunde | kein Hund",
    ),
    (
        "Jede Mensch braucht Liebe.",
        "0001",
        "Jede Mensch",
        "Jeder Mensch | Jeden Mensch | Jede Menschen",
    ),
    (
        "Manche Freund blieb.",
        "0001",
        "Manche Freund",
        "Mancher Freund | Manchen Freund | Manche Freunde",
    ),
    (
        "Ich traf dein Schwestern.",
        "0001",
        "dein Schwestern",
        "deine Schwestern | dein Schwester",
    ),
    ("Mein alte Hund bellt.", "0002", "alte", "alter"),
    ("Kein gute Mann kam.", "0002", "gute", "guter"),
    ("Jeder guter Mann kam.", "0002", "guter", "gute"),
    ("Meine gute Freunde kamen.", "0002", "gute", "guten"),
    ("Unser neue Haus steht am Fluss.", "0002", "neue", "neues"),
    ("Er kauft unsere neue Häuser.", "0002", "neue", "neuen"),
    // Paket 13 (Ziel B): flektierte Demonstrativa sind der-Wörter; zuvor als mehrdeutig geführt.
    ("Dieser guter Mann kam.", "0002", "guter", "gute"),
    (
        "Diese Mann kam spät.",
        "0001",
        "Diese Mann",
        "Dieser Mann | Diesen Mann | Diese Männer",
    ),
];
const E1_NEGATIV: [&str; 16] = [
    "Ich sehe meinen Hund am Fluss.",
    "Sie lobt ihren guten Vater.",
    "Ich habe keinen Hund.",
    "Jeder Mensch braucht Liebe.",
    "Dieser Mann kam spät.",
    "Mein alter Hund bellt.",
    "Kein guter Mann kam.",
    "Jeder gute Mann kam.",
    "Dieser gute Mann kam.",
    "Meine guten Freunde kamen.",
    "Unser Haus steht am Fluss.",
    "Er gab seiner Frau das Buch.",
    "Mein Vater und meine Mutter kamen.",
    "Er kauft unsere neuen Häuser.",
    "Welche Bücher liest du?",
    "Dein Brot ist gut.",
];
/// Mehrdeutig oder durch Personal-, Verb- bzw. Konjunktionslesart gesperrt: keine Meldung (Präzision vor Recall).
// Paket 18 Teil A: "Welche Mann kam?" ist seit KONGRUENZ-0030 (welch-Begleiter) ein Befund und steht nicht mehr in der Liste.
const E1_MEHRDEUTIG: [&str; 5] = [
    "Ihr Männer, kommt her.",
    "Ihr alte Hund bellt.",
    "Dieser alter Mann kam.",
    "Seiner glückliche Tage.",
    "Die Meinen kamen heim.",
];

const E2_POSITIV: [(&str, &str, &str, &str); 8] = [
    ("Viele guten Männer kamen.", "0002", "guten", "gute"),
    (
        "Einige kleinen Kinder spielten.",
        "0002",
        "kleinen",
        "kleine",
    ),
    ("Alle gute Männer kamen.", "0002", "gute", "guten"),
    ("Alle schöne Blumen blühen.", "0002", "schöne", "schönen"),
    ("Mehrere klugen Leute denken so.", "0002", "klugen", "kluge"),
    ("Mehrere jungen Männer kamen.", "0002", "jungen", "junge"),
    ("Viele neuen Häuser stehen hier.", "0002", "neuen", "neue"),
    ("Einige schönen Tage kamen.", "0002", "schönen", "schöne"),
];
const E2_NEGATIV: [&str; 10] = [
    "Viele gute Männer kamen.",
    "Einige kleine Kinder spielten.",
    "Alle guten Männer kamen.",
    "Alle Welt weiß es.",
    "Einige Zeit später kam er.",
    "Viele Männer kamen.",
    "Alle Männer kamen.",
    "Wenige kluge Leute denken so.",
    "Mehrere junge Männer kamen.",
    "Viele alte Frauen kamen.",
];
/// Pluralbegleiter mit Singularnomen („einige Zeit“, „alle gute Zeit“): keine Numerusmeldung und keine Adjektivmeldung.
const E2_MEHRDEUTIG: [&str; 3] = [
    "Einige schöne Zeit lag hinter uns.",
    "Alle gute Zeit ist vorbei.",
    "Viel gute Laune hatten wir.",
];

const E3_POSITIV: [(&str, &str, &str, &str); 8] = [
    (
        "Er trank mit guten Wein.",
        "0004",
        "guten Wein",
        "gutem Wein | guten Weinen | dem guten Wein",
    ),
    ("Er kam für gutes Freund.", "0004", "gutes", "guten"),
    ("Innerhalb kurze Zeit kam er.", "0004", "kurze", "kurzer"),
    (
        "Er kam aus guten Haus.",
        "0004",
        "guten Haus",
        "gutem Haus | guten Häusern | dem guten Haus",
    ),
    ("Sie spricht von junge Leuten.", "0004", "junge", "jungen"),
    ("Er kam bei gute Gesundheit.", "0004", "gute", "guter"),
    ("Er kam mit große Schritten.", "0004", "große", "großen"),
    ("Er fuhr gegen starker Wind.", "0004", "starker", "starken"),
];
const E3_NEGATIV: [&str; 10] = [
    "Er trank mit gutem Wein.",
    "Er kam für gute Freunde.",
    "Innerhalb kurzer Zeit kam er.",
    "Er kam aus gutem Haus.",
    "Sie spricht von jungen Leuten.",
    "Er kam bei guter Gesundheit.",
    "Er kam mit schnellen Schritten.",
    "Er ging ohne große Mühe.",
    "Er kam nach langem Warten.",
    "Mit freundlichen Grüßen",
];
/// Adjektiv mit Verb-, Adverb- oder Konjunktionslesart bzw. substantiviertes Adjektiv: keine Meldung.
const E3_MEHRDEUTIG: [&str; 5] = [
    "Er kam nach lange Zeit.",
    "Er wartete bis gute Zeiten kamen.",
    "Er trank um guten Wein.",
    "Er kam mit alter Liebe.",
    "Die Frau kam mit Gutem.",
];

/// Topfen-Fall (M3-D9): Nomen, deren Nomenlesarten nur Infinitivableitungen sind, tragen kein belastbares Genus; „Der
/// Topfen“ und „Die Meinen“ erzeugen keine Kongruenzmeldung.
const GENUS_OHNE_BELEG: [&str; 3] = [
    "Der Topfen ist gut.",
    "Die Meinen kamen heim.",
    "Das Lachen war laut.",
];

/// Erwartete Befundspanne (exakt) mit Regel und vollständiger Vorschlagsliste in allen Regionen.
/// Die Vorschläge stehen in der Tabelle mit " | " getrennt und müssen in dieser Reihenfolge vollständig übereinstimmen.
fn expected_in_allen_regions(
    lex: &CoreLexicon,
    text: &str,
    rule_end: &str,
    spanne: &str,
    suggestions: &str,
) {
    let expected: Vec<String> = suggestions.split(" | ").map(String::from).collect();
    for region in REGIONEN {
        let funde = kongruenz_matches(lex, text, region);
        let Some(f) = funde
            .iter()
            .find(|f| f.regel.ends_with(rule_end) && f.text == spanne)
        else {
            panic!("{text} ({region:?}): kein Befund {rule_end} auf „{spanne}“, Befunde {funde:?}")
        };
        assert_eq!(
            f.replacement, expected,
            "{text} ({region:?}): Vorschlagsliste"
        );
    }
}

#[test]
fn e1_possessiv_und_indefinitbegleiter_positiv() {
    let lex = lexikon();
    for (text, regel, spanne, suggestion) in E1_POSITIV {
        expected_in_allen_regions(
            &lex,
            text,
            &format!("KONGRUENZ-{regel}"),
            spanne,
            suggestion,
        );
    }
}

#[test]
fn e1_possessiv_und_indefinitbegleiter_negativ_und_mehrdeutig() {
    let lex = lexikon();
    for text in E1_NEGATIV.iter().chain(E1_MEHRDEUTIG.iter()).copied() {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(funde.is_empty(), "{text} ({region:?}): Befund {funde:?}");
        }
    }
}

#[test]
fn e2_pluralbegleiter_positiv_negativ_und_mehrdeutig() {
    let lex = lexikon();
    for (text, regel, spanne, vorschlag) in E2_POSITIV {
        expected_in_allen_regions(&lex, text, &format!("KONGRUENZ-{regel}"), spanne, vorschlag);
    }
    for text in E2_NEGATIV.iter().chain(E2_MEHRDEUTIG.iter()).copied() {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(funde.is_empty(), "{text} ({region:?}): Befund {funde:?}");
        }
    }
}

#[test]
fn e3_starke_flexion_ohne_begleiter_positiv_negativ_und_mehrdeutig() {
    let lex = lexikon();
    for (text, regel, spanne, vorschlag) in E3_POSITIV {
        expected_in_allen_regions(&lex, text, &format!("KONGRUENZ-{regel}"), spanne, vorschlag);
    }
    for text in E3_NEGATIV.iter().chain(E3_MEHRDEUTIG.iter()).copied() {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(funde.is_empty(), "{text} ({region:?}): Befund {funde:?}");
        }
    }
}

#[test]
fn genus_ohne_beleg_erzeugt_keine_kongruenzmeldung() {
    let lex = lexikon();
    for text in GENUS_OHNE_BELEG {
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, text, region);
            assert!(funde.is_empty(), "{text} ({region:?}): Befund {funde:?}");
        }
    }
}

/// Ausgabe der Befunde eigener Prüfsätze (nur mit `--ignored`): W7_KONG_SAETZE nennt eine Datei mit einem Satz je Zeile.
/// Die Ausgabe enthält Regel, Spanne, Sicherheit, Vorschläge und Merkmale je Region (Entwicklungswerkzeug, kein Prüfsatz).
#[test]
#[ignore]
fn ausgabe_pruefsaetze() {
    let path = std::env::var("W7_KONG_SAETZE").expect("W7_KONG_SAETZE gesetzt");
    let text = std::fs::read_to_string(&path).expect("Prüfsatzdatei lesbar");
    let lex = lexikon();
    for line in text.lines().filter(|z| !z.trim().is_empty()) {
        for region in REGIONEN {
            let (_seg, raw) = crate::check_text(line, region, &lex, 0);
            let funde: Vec<String> = raw
                .iter()
                .filter(|f| rule_id(f).starts_with("OG-DE-KONGRUENZ"))
                .map(|f| {
                    let span = line.get(f.start as usize..f.end as usize).unwrap_or("");
                    let ersatz: Vec<String> =
                        f.replacements.iter().map(|r| r.value.clone()).collect();
                    format!(
                        "{} „{}“ {:?} -> {:?} {:?}",
                        rule_id(f),
                        span,
                        f.certainty,
                        ersatz,
                        f.evidence
                    )
                })
                .collect();
            println!(
                "{line} ({region:?}): {}",
                if funde.is_empty() {
                    "-".to_string()
                } else {
                    funde.join(" | ")
                }
            );
        }
    }
}

/// Laufzeitmessung (nur mit `--ignored`, Release): check_text je Absatz über den größten Romantext der Dev-Menge.
/// Ausgabe je Lauf: Gesamtzeit in ms, längste Absatzzeit in µs, Befundanzahl und Absatzanzahl. Der Pfad ist per
/// Umgebungsvariable W7_KONG_BENCH überschreibbar.
#[test]
#[ignore]
fn laufzeit_absaetze() {
    use std::time::Instant;
    let pfad = std::env::var("W7_KONG_BENCH")
        .unwrap_or_else(|_| "E:/Draftbound - Entwicklung/W7-GrammatikEngine/datensatz/dev/at-suttner-die-waffen-nieder-1889.txt".to_string());
    let text = std::fs::read_to_string(&pfad).expect("Bench-Text lesbar");
    let mut paragraphs: Vec<String> = Vec::new();
    let mut cur = String::new();
    for zeile in text.lines() {
        if zeile.trim().is_empty() {
            if !cur.is_empty() {
                paragraphs.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push_str(zeile);
            cur.push('\n');
        }
    }
    if !cur.is_empty() {
        paragraphs.push(cur);
    }
    let lex = lexikon();
    for run in 0..5 {
        let start = Instant::now();
        let mut max_us: u128 = 0;
        let mut befunde = 0usize;
        for a in &paragraphs {
            let t0 = Instant::now();
            let (_seg, f) = crate::check_text(a, Region::De, &lex, 0);
            max_us = max_us.max(t0.elapsed().as_micros());
            befunde += f.len();
        }
        println!(
            "LAUF {run} gesamt_ms {:.3} max_absatz_us {max_us} befunde {befunde} absaetze {}",
            start.elapsed().as_secs_f64() * 1000.0,
            paragraphs.len()
        );
    }
}

/// Prüft die Zeilen einer Falldatei in allen drei Regionen (M3-D9b, M3-D9c). Spalten: art (GEGEN: kein Befund der Familie
/// KONGRUENZ in keiner Region; POS: Befund der genannten Regel mit Spanne und erstem Vorschlag, „-“ überspringt den Vorschlag),
/// regel, satz, spanne, vorschlag, gruppe, bemerkung. Alle Abweichungen werden gesammelt. Liefert die Zahl der GEGEN- und
/// POS-Zeilen der angegebenen Gruppen („*“ zählt alle) und die Abweichungen.
fn falldatei_pruefen(
    file: &str,
    group_against: &str,
    group_pos: &str,
) -> (usize, usize, Vec<String>) {
    let lex = lexikon();
    let pfad = format!(
        "{}/../../../tests/fixtures/w7-ge/{file}",
        env!("CARGO_MANIFEST_DIR")
    );
    let table =
        std::fs::read_to_string(&pfad).unwrap_or_else(|_| panic!("Falldatei {file} lesbar"));
    let (mut against, mut positive) = (0usize, 0usize);
    let mut deviations: Vec<String> = Vec::new();
    for zeile in table
        .lines()
        .skip(1)
        .filter(|z| !z.trim().is_empty() && !z.starts_with('#'))
    {
        let columns: Vec<&str> = zeile.split('\t').collect();
        let [kind, regel, satz, spanne, vorschlag, ..] = columns.as_slice() else {
            panic!("Falldatei {file}: mindestens fünf Spalten je Zeile: {zeile}")
        };
        let group = columns.get(5).copied().unwrap_or("");
        for region in REGIONEN {
            let funde = kongruenz_matches(&lex, satz, region);
            match *kind {
                "GEGEN" => {
                    if !funde.is_empty() {
                        deviations.push(format!("{satz} ({region:?}): Fehlalarm {funde:?}"));
                    }
                }
                "POS" => {
                    let Some(f) = funde
                        .iter()
                        .find(|f| f.regel == *regel && f.text == *spanne)
                    else {
                        deviations.push(format!("{satz} ({region:?}): kein Befund {regel} auf „{spanne}“, Befunde {funde:?}"));
                        continue;
                    };
                    // P7a (K49): Satzanfang „Die Hund“ → der Vorschlag beginnt großgeschrieben („Der Hund“).
                    let erwartet = if spanne.chars().next().is_some_and(char::is_uppercase) {
                        let mut zeichen = vorschlag.chars();
                        zeichen
                            .next()
                            .map(|c| c.to_uppercase().collect::<String>() + zeichen.as_str())
                            .unwrap_or_default()
                    } else {
                        vorschlag.to_string()
                    };
                    if *vorschlag != "-"
                        && f.replacement.first().map(String::as_str) != Some(erwartet.as_str())
                    {
                        deviations.push(format!(
                            "{satz} ({region:?}): erster Vorschlag {:?} statt „{vorschlag}“",
                            f.replacement
                        ));
                    }
                }
                andere => panic!("Falldatei {file}: unbekannte Art „{andere}“"),
            }
        }
        if *kind == "GEGEN" && (group_against == "*" || group_against == group) {
            against += 1;
        }
        if *kind == "POS" && (group_pos == "*" || group_pos == group) {
            positive += 1;
        }
    }
    (against, positive, deviations)
}

/// M3-D9b: Fälle aus tests/fixtures/w7-ge/kongruenz-d9b-faelle.tsv (Gegenfälle mit substantivierten Adjektiven und Partizipien,
/// Positivfälle bei gewöhnlichen Nomen und bei Endungsfehlern).
#[test]
fn d9b_faelle_aus_der_falldatei() {
    let (gegen_substantiviert, positiv_gewoehnlich, abweichungen) =
        falldatei_pruefen("kongruenz-d9b-faelle.tsv", "SUBST", "GEWOEHNLICH");
    assert!(
        abweichungen.is_empty(),
        "{} Abweichungen:\n{}",
        abweichungen.len(),
        abweichungen.join("\n")
    );
    assert!(
        gegen_substantiviert >= 12 && positiv_gewoehnlich >= 6,
        "Falldatei: {gegen_substantiviert} Gegenfälle, {positiv_gewoehnlich} Positivfälle"
    );
}

/// M3-D9c: Fälle aus tests/fixtures/w7-ge/kongruenz-d9c-faelle.tsv (Objekt im Vorfeld mit Pronomensubjekt nach dem Verb, 0003).
#[test]
fn d9c_faelle_aus_der_falldatei() {
    let (gegen, positiv, abweichungen) = falldatei_pruefen("kongruenz-d9c-faelle.tsv", "*", "*");
    assert!(
        abweichungen.is_empty(),
        "{} Abweichungen:\n{}",
        abweichungen.len(),
        abweichungen.join("\n")
    );
    assert!(
        gegen >= 15 && positiv >= 10,
        "Falldatei D9c: {gegen} Gegenfälle, {positiv} Positivfälle"
    );
}

/// G34 calibration: the determiner/noun mismatch of OG-DE-KONGRUENZ-0001 is an error in modern text but only a hint under strong document evidence
/// of the spelling before 1996 (daß, muß, Thür, ...), where old forms such as "des Haus" are common.
#[test]
fn k0001_is_only_a_hint_in_a_text_of_the_old_spelling() {
    use crate::contract::Kind;
    let lex = lexikon();
    let kinds = |text: &str| -> Vec<Kind> {
        let (_segmentation, raw) =
            crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
        raw.iter()
            .filter(|f| rule_id(f) == "OG-DE-KONGRUENZ-0001")
            .map(|f| f.kind)
            .collect()
    };
    let error_sentence = "Die Bewohner des Haus feierten ein Fest.";
    assert_eq!(kinds(error_sentence), vec![Kind::Error]);
    let old_spelling = "Er wußte, daß er es muß, weil die Thür offen war. Er sah die Tür. Dann erzählte er es. Die Bewohner des Haus feierten ein Fest.";
    let old_kinds = kinds(old_spelling);
    assert!(!old_kinds.is_empty(), "the mismatch is still reported");
    assert!(
        old_kinds.iter().all(|kind| *kind == Kind::Hint),
        "{old_kinds:?}"
    );
}

/// The solver finding KASUS-0009 replaces an uncertain KONGRUENZ-0001 finding with a demonstrative ("von diesem Kraft"). The G34 calibration (hint under
/// old-spelling evidence) must not change that: the certain KASUS-0009 error stays in both texts.
#[test]
fn k0001_calibration_keeps_the_solver_finding_kasus_0009() {
    use crate::contract::Kind;
    let lex = lexikon();
    let findings = |text: &str| -> Vec<(&'static str, Kind)> {
        let (_segmentation, raw) =
            crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
        raw.iter().map(|f| (rule_id(f), f.kind)).collect()
    };
    let sentence = "Er ließ sich von diesem Kraft belehren.";
    let modern = findings(sentence);
    let old_spelling = findings(&format!(
        "Er wußte, daß er es muß, weil die Thür offen war. Er sah die Tür. Dann erzählte er es. {sentence}"
    ));
    for (label, list) in [("modern", &modern), ("old spelling", &old_spelling)] {
        assert!(
            list.contains(&("OG-DE-KASUS-0009", Kind::Error)),
            "{label}: {list:?}"
        );
    }
}

/// The solver finding that takes over the rule KONGRUENZ-0001 is only a hint under old-spelling evidence (G34, also for the certain findings).
#[test]
fn k0001_solver_finding_is_only_a_hint_in_a_text_of_the_old_spelling() {
    use crate::contract::Kind;
    let lex = lexikon();
    let kinds = |text: &str| -> Vec<Kind> {
        let (_segmentation, raw) =
            crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
        raw.iter()
            .filter(|f| rule_id(f) == "OG-DE-KONGRUENZ-0001")
            .map(|f| f.kind)
            .collect()
    };
    let old_prefix =
        "Er wußte, daß er es muß, weil die Thür offen war. Er sah die Tür. Dann erzählte er es. ";
    let mut reported = 0;
    for sentence in [
        "Sie spielten mit einer Keile im Hof.",
        "Er hatte nur für eines Sinn.",
    ] {
        let old_kinds = kinds(&format!("{old_prefix}{sentence}"));
        assert!(
            old_kinds.iter().all(|kind| *kind == Kind::Hint),
            "{sentence}: {old_kinds:?}"
        );
        reported += old_kinds.len();
    }
    assert!(
        reported > 0,
        "at least one mismatch is reported (as a hint)"
    );
}
