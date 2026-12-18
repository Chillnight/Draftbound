// W7-GrammatikEngine: Tests der Familie KOMMA (Owner M2-D4), vorbehaltlich C0. End-zu-Ende-Tests über crate::check_text
// mit einer echten CoreLexicon: Wörterbuch und Synthese aus lexicon/runtime/morphology-de (nur lesend), Seed- und
// Delta-Zeilen aus tests/fixtures/w7-ge/komma-reviewed.json (erzeugt von tools/w7-komma/erzeuge-reviewed.mjs).
// Je Regel: Positiv-, Negativ- und Mehrdeutigkeitsfälle; Katalog §28 Nr. 14–20 und 28 in allen drei Regionen.
use crate::check_text;
use crate::contract::{Certainty, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];

/// Test cases: a sentence with its expected findings (marked text, replacement, certainty).
type CaseList<'a> = Vec<(&'a str, Vec<(&'a str, &'a str, Certainty)>)>;

fn lexikon_file(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../../lexicon/runtime/morphology-de/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    );
    std::fs::read(&path).expect("Lexikondatei des Repositorys")
}

/// Liest den String-Wert eines Schlüssels aus einer JSON-Datei (nur die Escapes, die JSON.stringify erzeugt).
fn json_zeichenkette(json: &str, key: &str) -> String {
    let mark = format!("\"{key}\":");
    let Some(start) = json.find(&mark) else {
        return String::new();
    };
    let rest = &json[start + mark.len()..];
    let Some(q) = rest.find('"') else {
        return String::new();
    };
    let mut out = String::new();
    let mut zeichen = rest[q + 1..].chars();
    while let Some(c) = zeichen.next() {
        match c {
            '"' => break,
            '\\' => match zeichen.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some('r') => out.push('\r'),
                Some(other) => out.push(other),
                None => break,
            },
            _ => out.push(c),
        }
    }
    out
}

pub(super) fn lexikon() -> CoreLexicon {
    let reviewed_path = format!(
        "{}/../../../tests/fixtures/w7-ge/komma-reviewed.json",
        env!("CARGO_MANIFEST_DIR")
    );
    let json = std::fs::read_to_string(&reviewed_path).expect("Fixture komma-reviewed.json");
    let reviewed = json_zeichenkette(&json, "zeilen").into_bytes();
    CoreLexicon::from_buffers(
        lexikon_file("german.dict"),
        lexikon_file("german_synth.dict"),
        reviewed,
    )
    .expect("Wörterbuch, Synthese und Seed/Delta laden")
}

/// Befunde der Familie KOMMA als (Regel-ID, Ankerwort, Sicherheit). Ankerwort = Text des Befundankers.
fn komma_findings(
    text: &str,
    region: Region,
    lex: &CoreLexicon,
) -> Vec<(String, String, Certainty)> {
    let (_seg, matches) = check_text(text, region, lex, 0);
    matches
        .iter()
        .filter_map(|f| {
            let id = RULES.get(f.rule as usize)?.id;
            if !id.starts_with("OG-DE-KOMMA") || id == "OG-DE-KOMMA-0080" {
                return None;
            }
            let anchor = text.get(f.start as usize..f.end as usize)?.to_string();
            Some((id.to_string(), anchor, f.certainty))
        })
        .collect()
}

fn sorted(mut v: Vec<(String, String, Certainty)>) -> Vec<(String, String, Certainty)> {
    v.sort_by(|x, y| (x.0.as_str(), x.1.as_str()).cmp(&(y.0.as_str(), y.1.as_str())));
    v
}

/// Vergleicht die Befunde eines Satzes in einer Region mit der Erwartung (ohne Reihenfolge).
fn check(text: &str, region: Region, lex: &CoreLexicon, erwartet: &[(&str, &str, Certainty)]) {
    let is = sorted(komma_findings(text, region, lex));
    let should = sorted(
        erwartet
            .iter()
            .map(|(id, a, c)| (id.to_string(), a.to_string(), *c))
            .collect(),
    );
    assert_eq!(is, should, "{text} ({region:?})");
}

/// Erwartung in allen drei Regionen.
fn check_alle(text: &str, lex: &CoreLexicon, erwartet: &[(&str, &str, Certainty)]) {
    for region in REGIONEN {
        check(text, region, lex, erwartet);
    }
}

const KEIN: &[(&str, &str, Certainty)] = &[];

#[test]
fn regelindex_ueber_id_ohne_feste_indizes() {
    // Paket 8a: KOMMA-0003 ist Version 2 (schließendes Komma der Infinitivgruppe). Paket 11 (Punkte 5 und 6): KOMMA-0001 ist Version 4.
    for id in ["OG-DE-KOMMA-0001", "OG-DE-KOMMA-0002", "OG-DE-KOMMA-0003"] {
        let idx = rule_index(id).expect("Regel im Block KOMMA");
        assert_eq!(RULES[idx as usize].id, id);
        assert_eq!(RULES[idx as usize].family, "KOMMA");
        // Paket 14 (Nacharbeit K87): KOMMA-0002 ist Version 3 (Integration P13/P14: Hauptsatzverb-Grenze bei Futur-werden und Hilfsverb vor Partizip).
        // Paket 18 Teil B: KOMMA-0001 ist Version 5, KOMMA-0002 Version 4 (Plural-die, Pluralform als Hauptsatzverb).
        // RK24 P7: KOMMA-0003 ist Version 3 (Regent mit zu-Infinitiv vor dem Nomen).
        let version = match id {
            "OG-DE-KOMMA-0002" => 4,
            "OG-DE-KOMMA-0001" => 6, // F5b: indefinite „welch-“
            "OG-DE-KOMMA-0003" => 7, // F5b: object of a separated infinitive group, comma behind a correlate
            _ => 2,
        };
        assert_eq!(RULES[idx as usize].version, version);
    }
    assert_eq!(rule_index("OG-DE-KOMMA-9999"), None);
}

#[test]
fn relativ_positive_cases() {
    let lex = lexikon();
    let faelle: CaseList<'_> = vec![
        (
            "Das Buch das ich suche liegt hier.",
            vec![
                ("OG-DE-KOMMA-0001", "Buch", Certainty::Certain),
                ("OG-DE-KOMMA-0002", "suche", Certainty::Certain),
            ],
        ),
        (
            "Der König der verwundet war ging weiter.",
            vec![
                ("OG-DE-KOMMA-0001", "König", Certainty::Certain),
                ("OG-DE-KOMMA-0002", "war", Certainty::Certain),
            ],
        ),
        (
            "Das Haus in dem ich wohne ist alt.",
            vec![
                ("OG-DE-KOMMA-0001", "Haus", Certainty::Certain),
                ("OG-DE-KOMMA-0002", "wohne", Certainty::Certain),
            ],
        ),
        (
            "Er kennt den Mann der dort wohnt.",
            vec![("OG-DE-KOMMA-0001", "Mann", Certainty::Ambiguous)],
        ),
        (
            "Das Haus das wir gekauft haben steht dort.",
            vec![
                ("OG-DE-KOMMA-0001", "Haus", Certainty::Certain),
                ("OG-DE-KOMMA-0002", "haben", Certainty::Certain),
            ],
        ),
        (
            "Ich sah die Frau die dort stand.",
            vec![("OG-DE-KOMMA-0001", "Frau", Certainty::Ambiguous)],
        ),
    ];
    for (text, erwartet) in &faelle {
        check_alle(text, &lex, erwartet);
    }
}

#[test]
fn relativ_negative_cases() {
    let lex = lexikon();
    for text in [
        "Das ist das Buch, das ich suche.",
        "Der König, der verwundet war, ging weiter.",
        "Ich habe den Mann der Frau gesehen.",
        "Das Haus der Familie ist alt.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

#[test]
fn relativ_ambiguous_cases() {
    let lex = lexikon();
    for text in [
        "Der König der verwundet war.",
        "Die Frau die Kinder hat.",
        "Die Zeit die vergeht schnell ist kurz.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

#[test]
fn infinitiv_positive_cases() {
    let lex = lexikon();
    let faelle: CaseList<'_> = vec![
        (
            "Er beschloss den Weg zu verlassen.",
            vec![("OG-DE-KOMMA-0003", "beschloss", Certainty::Likely)],
        ),
        (
            "Er plante den Brief zu schreiben.",
            vec![("OG-DE-KOMMA-0003", "plante", Certainty::Likely)],
        ),
        (
            "Er beschloss einen neuen Weg zu gehen.",
            vec![("OG-DE-KOMMA-0003", "beschloss", Certainty::Likely)],
        ),
        (
            "Der Lehrer beschloss die Regel nicht zu befolgen.",
            vec![("OG-DE-KOMMA-0003", "beschloss", Certainty::Likely)],
        ),
        (
            "Er beschloss heute den Weg zu verlassen.",
            vec![("OG-DE-KOMMA-0003", "beschloss", Certainty::Likely)],
        ),
        (
            "Er verbot dem Sohn nach draußen zu gehen.",
            vec![("OG-DE-KOMMA-0003", "Sohn", Certainty::Likely)],
        ),
        (
            "Er beschloss die Stadt zu verlassen.",
            vec![("OG-DE-KOMMA-0003", "beschloss", Certainty::Likely)],
        ),
    ];
    for (text, erwartet) in &faelle {
        check_alle(text, &lex, erwartet);
    }
}

#[test]
fn infinitiv_negative_cases() {
    let lex = lexikon();
    for text in [
        "Er beschloss, den Weg zu verlassen.",
        "Er schien müde zu sein.",
        "Er ging, ohne sich umzudrehen.",
        "Er beschloss zu gehen.",
        "Er verbot ihm den Weg zu gehen.",
        "Er gab dabei zu verstehen, dass er kommt.",
        "Er suchte Raum zu machen.",
        "Er glaubte den Mann zu erkennen.",
    ] {
        check_alle(text, &lex, KEIN);
    }
    // RA (Koordinator, Runde 2): Wagnisverb an Zweitposition mit Mittelfeldgruppe ist Option „Komma möglich“, kein Fehler.
    check_alle(
        "Er versuchte den Weg zu verlassen.",
        &lex,
        &[("OG-DE-KOMMA-0003", "versuchte", Certainty::Likely)],
    );
}

#[test]
fn infinitiv_ambiguous_cases() {
    let lex = lexikon();
    for text in [
        "Er bat ihn den Weg zu verlassen.",
        "Der Lehrer erklärte die Regel nicht zu befolgen.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

#[test]
fn katalog28_nr_14_to_20_and_28_in_allen_regions() {
    let lex = lexikon();
    // Erwartungen aus DATENSATZ-PLAN §4: Nr. 14, 15, 18, 19, 20 und 28 ohne Befund (Pflicht); Nr. 16 mit zwei paarigen
    // Befunden (certain); Nr. 17 mit einem Befund nach „beschloss“ (likely).
    check_alle("Das ist das Buch, das ich suche.", &lex, KEIN);
    check_alle("Der König, der verwundet war, ging weiter.", &lex, KEIN);
    check_alle(
        "Der König der verwundet war ging weiter.",
        &lex,
        &[
            ("OG-DE-KOMMA-0001", "König", Certainty::Certain),
            ("OG-DE-KOMMA-0002", "war", Certainty::Certain),
        ],
    );
    check_alle(
        "Er beschloss den Weg zu verlassen.",
        &lex,
        &[("OG-DE-KOMMA-0003", "beschloss", Certainty::Likely)],
    );
    check_alle("Er beschloss, den Weg zu verlassen.", &lex, KEIN);
    check_alle("Er schien müde zu sein.", &lex, KEIN);
    check_alle("Er ging, ohne sich umzudrehen.", &lex, KEIN);
    check_alle("Die Prinzessin, die dort steht, wartet.", &lex, KEIN);
}

#[test]
fn kein_doppelbefund_mit_den_d1_kommaregeln() {
    let lex = lexikon();
    let texte = [
        "Das Buch das ich suche liegt hier.",
        "Der König der verwundet war ging weiter.",
        "Er kennt den Mann der dort wohnt.",
        "Das Haus das wir gekauft haben steht dort.",
        "Er beschloss den Weg zu verlassen.",
        "Er beschloss, den Weg zu verlassen.",
        "Er ging, ohne sich umzudrehen.",
        "Ich glaube das er kommt.",
        "Ich glaube, dass er kommt.",
    ];
    for text in texte {
        for region in REGIONEN {
            let (_seg, funde) = check_text(text, region, &lex, 0);
            for f in &funde {
                let id = RULES[f.rule as usize].id;
                if !id.starts_with("OG-DE-KOMMA") || id == "OG-DE-KOMMA-0080" {
                    continue;
                }
                let double = funde.iter().any(|g| {
                    RULES[g.rule as usize].id.starts_with("DB-DE-COMMA")
                        && g.start == f.start
                        && g.end == f.end
                });
                assert!(
                    !double,
                    "{text} ({region:?}): {id} und D1-Kommaregel auf demselben Anker"
                );
            }
        }
    }
}

#[test]
fn befundgrenzen_und_ersatz() {
    let lex = lexikon();
    let text = "Der König der verwundet war ging weiter.";
    let (_seg, funde) = check_text(text, Region::De, &lex, 0);
    // RK24 P5: OG-DE-KOMMA-0080 ersetzt eine Wortfolge (beide Kommas) und ist kein Einfügebefund.
    for f in funde
        .iter()
        .filter(|f| RULES[f.rule as usize].id != "OG-DE-KOMMA-0080")
    {
        assert!(f.evidence.len() <= 16, "höchstens 16 Merkmale");
        assert!(!f.replacements.is_empty(), "Ersatz für jeden Komma-Befund");
        assert!(
            f.replacements.iter().all(|r| r.value.ends_with(',')),
            "Ersatz ist Anker mit Komma"
        );
    }
}

/// Zusätzliche Fälle je Regel (Mindestzahl: 5 Positiv-, 5 Negativ-, 3 Mehrdeutigkeitsfälle). Erwartungen sind die
/// geprüften Lesarten; jeder Fall wird in allen drei Regionen geprüft.
#[test]
fn zusatzfaelle_je_regel() {
    let lex = lexikon();
    // OG-DE-KOMMA-0002, positiv (Schluss-Komma fehlt, Öffnung durch Komma oder Bezugsnomen).
    check_alle(
        "Der Hund, den ich kenne bellt laut.",
        &lex,
        &[("OG-DE-KOMMA-0002", "kenne", Certainty::Certain)],
    );
    check_alle(
        "Die Frau die er liebt ist schön.",
        &lex,
        &[
            ("OG-DE-KOMMA-0001", "Frau", Certainty::Certain),
            ("OG-DE-KOMMA-0002", "liebt", Certainty::Certain),
        ],
    );
    check_alle(
        "Der König der verwundet war ging weiter und lachte.",
        &lex,
        &[
            ("OG-DE-KOMMA-0001", "König", Certainty::Certain),
            ("OG-DE-KOMMA-0002", "war", Certainty::Certain),
        ],
    );
    // OG-DE-KOMMA-0002, negativ (kein Hauptsatzverb nach dem Relativsatz oder Komma steht).
    check_alle("Die Frau die er liebt.", &lex, KEIN); // kein Hauptsatzverb: mehrdeutig, kein Befund
    check_alle("Ich sah den Hund, der bellte.", &lex, KEIN);
    check_alle("Der Mann, der kommt, geht.", &lex, KEIN);
    // OG-DE-KOMMA-0002, mehrdeutig.
    check_alle("Ich sah den Mann der Frau gefallen ist.", &lex, KEIN);
    // OG-DE-KOMMA-0003, zusätzliche negative Fälle (E4-Verben und Negation ohne Zusatz).
    check_alle("Er brauchte den Weg nicht zu verlassen.", &lex, KEIN);
    check_alle("Er versprach den Weg zu verlassen.", &lex, KEIN);
}

/// Direkte Rede: Teilsätze mit Wörtern in direkter Rede erzeugen keinen Komma-Befund (Schutz vor Fehlalarmen).
#[test]
fn direkte_rede_hinweis_relativ() {
    // Paket 11 (Punkt 5): KOMMA-0001 und -0002 werden in direkter Rede geprüft; die Befunde sind Hinweise (Konfidenz 850, likely).
    let lex = lexikon();
    let text = "„Der König der verwundet war ging weiter“, sagte er.";
    let (seg, _) = check_text(text, Region::De, &lex, 0);
    assert!(
        seg.tokens
            .iter()
            .any(|t| t.flags & crate::contract::token_flags::IN_SPEECH != 0),
        "Segmentierung kennzeichnet direkte Rede"
    );
    check_alle(
        text,
        &lex,
        &[
            ("OG-DE-KOMMA-0001", "König", Certainty::Likely),
            ("OG-DE-KOMMA-0002", "war", Certainty::Likely),
        ],
    );
}

/// Bezugsnomen ohne Erweiterung (D4c): „kaum Zeit zu schlafen“ und ähnliche Fälle sind kein Befund (fakultatives Komma,
/// Q-N01 § 73); Objekt vor zu („das Haus zu verkaufen“) und Adverbial hinter dem Infinitiv bleiben Befund.
#[test]
fn infinitiv_bezugsnomen_ohne_erweiterung() {
    let lex = lexikon();
    for text in [
        "Wir fanden kaum Zeit zu schlafen.",
        "Sie findet kaum einen Grund zu klagen.",
        "Dem Bauern blieb kaum Zeit zu ruhen.",
        "Er hatte keine Lust zu warten.",
        "Sie bekam die Chance zu gewinnen.",
        "Wir haben kaum Hoffnung zu siegen.",
    ] {
        check_alle(text, &lex, KEIN);
    }
    check_alle(
        "Er beschloss den Weg zu verlassen.",
        &lex,
        &[("OG-DE-KOMMA-0003", "beschloss", Certainty::Likely)],
    );
    check_alle(
        "Wir hoffen bald wieder nach Hause zu kommen.",
        &lex,
        &[("OG-DE-KOMMA-0003", "hoffen", Certainty::Certain)],
    );
    // RA (GLP1-014, Fachurteil G27): Nomen mit erweiterter Gruppe ist sicher.
    check_alle(
        "Ich habe die Absicht das Haus zu verkaufen.",
        &lex,
        &[("OG-DE-KOMMA-0003", "Absicht", Certainty::Certain)],
    );
}

#[test]
fn relativ_hauptsatzverb_grenze_nacharbeit() {
    // Paket 14 (Nacharbeit K87): das schließende Komma steht vor dem Hauptsatzhilfsverb („werden verletzt“), nicht danach.
    let lex = lexikon();
    check_alle(
        "Die Leute die ihn angreifen werden verletzt.",
        &lex,
        &[
            ("OG-DE-KOMMA-0001", "Leute", Certainty::Certain),
            ("OG-DE-KOMMA-0002", "angreifen", Certainty::Certain),
        ],
    );
    check_alle(
        "Die Leute, die ihn angegriffen haben werden verletzt.",
        &lex,
        &[("OG-DE-KOMMA-0002", "haben", Certainty::Certain)],
    );
    // Erhalten: das Relativsatzende ist hier das finite Verb „wird“ (3. Sg. passend zu „Frau“), danach folgt „verletzt ihn“.
    check_alle(
        "Die Frau die ihn sehen wird verletzt ihn.",
        &lex,
        &[
            ("OG-DE-KOMMA-0001", "Frau", Certainty::Certain),
            ("OG-DE-KOMMA-0002", "wird", Certainty::Certain),
        ],
    );
    // Korrekte Fassungen bleiben still.
    for text in [
        "Die Leute, die ihn angreifen, werden verletzt.",
        "Die Leute, die ihn angegriffen haben, werden verletzt.",
        "Die Frau, die ihn sehen wird, verletzt ihn.",
        "Die Hunde, die ihn angreifen, werden verletzt.",
        "Die Hunde, die ihn angreifen werden, bellen.",
    ] {
        check_alle(text, &lex, KEIN);
    }
    // Mehrdeutig (Relativsatz endet mit „werden“ oder vor „werden“): kein sicherer Befund.
    check_alle("Die Hunde die ihn angreifen werden bellen.", &lex, KEIN);
}
