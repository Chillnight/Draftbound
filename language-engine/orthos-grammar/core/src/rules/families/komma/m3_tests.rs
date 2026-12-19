// W7-GrammatikEngine: Tests der Teilaufgabe M3-D7 (Familie KOMMA), vorbehaltlich C0. End-zu-Ende-Tests über crate::check_text
// mit der echten CoreLexicon (Lexikon und Seed/Delta wie in komma/tests.rs). Je Regel: mindestens 8 Positiv-, 8 Negativ- und
// 4 Mehrdeutigkeitsfälle, jeder Fall in allen drei Regionen. Erwartet wird die vollständige Menge der Befunde der Familie
// KOMMA je Satz (Regel-ID, Ankertext, Sicherheit). Doppelbefunde mit D1 werden gesondert geprüft.
use crate::check_text;
use crate::contract::{Certainty, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

const REGIONEN: [Region; 3] = [Region::De, Region::At, Region::Ch];

type Expectation = (&'static str, &'static str, Certainty);

fn lexikon() -> CoreLexicon {
    super::tests::lexikon()
}

/// Befunde der Familie KOMMA als (Regel-ID, Ankertext, Sicherheit), sortiert.
fn komma_findings(
    text: &str,
    region: Region,
    lex: &CoreLexicon,
) -> Vec<(String, String, Certainty)> {
    let (_seg, matches) = check_text(text, region, lex, 0);
    let mut out: Vec<(String, String, Certainty)> = matches
        .iter()
        .filter_map(|f| {
            let id = RULES.get(f.rule as usize)?.id;
            if !id.starts_with("OG-DE-KOMMA") || id == "OG-DE-KOMMA-0080" {
                return None;
            }
            let anchor = text.get(f.start as usize..f.end as usize)?.to_string();
            Some((id.to_string(), anchor, f.certainty))
        })
        .collect();
    out.sort_by(|a, b| (a.0.as_str(), a.1.as_str()).cmp(&(b.0.as_str(), b.1.as_str())));
    out
}

/// Vergleicht die Befunde eines Satzes in allen drei Regionen mit der Erwartung (ohne Reihenfolge).
fn check_alle(text: &str, lex: &CoreLexicon, expected: &[Expectation]) {
    for region in REGIONEN {
        let mut should: Vec<(String, String, Certainty)> = expected
            .iter()
            .map(|(id, a, c)| (id.to_string(), a.to_string(), *c))
            .collect();
        should.sort_by(|a, b| (a.0.as_str(), a.1.as_str()).cmp(&(b.0.as_str(), b.1.as_str())));
        let is = komma_findings(text, region, lex);
        assert_eq!(is, should, "{text} ({region:?})");
    }
}

const KEIN: &[Expectation] = &[];
const L: Certainty = Certainty::Likely;
const C: Certainty = Certainty::Certain;

#[test]
fn m3_regelindex_und_metadaten() {
    for id in [
        "OG-DE-KOMMA-0004",
        "OG-DE-KOMMA-0005",
        "OG-DE-KOMMA-0006",
        "OG-DE-KOMMA-0007",
    ] {
        let idx = rule_index(id).expect("Regel im Block KOMMA");
        assert_eq!(RULES[idx as usize].id, id);
        assert_eq!(RULES[idx as usize].family, "KOMMA");
        // GL-2a (Runde 1): OG-DE-KOMMA-0004 ist ausgebaut; P2b (K4): Regelversion 3 (Rede, Verbgruppe, Vergleichssatz);
        // P3b (K4): Regelversion 4 (Teilsatzkette über Einschübe und Koordination, Koordination im Nebensatz).
        // F5b: OG-DE-KOMMA-0006 is version 2 (carrier clause needs a subject behind the speech verb); F5c: version 3; F13: version 4.
        // F14-K: OG-DE-KOMMA-0006 version 5 (voice verbs), OG-DE-KOMMA-0004 version 5 (question-word clause).
        let version = match id {
            "OG-DE-KOMMA-0004" => 5,
            "OG-DE-KOMMA-0006" => 5,
            _ => 1,
        };
        assert_eq!(RULES[idx as usize].version, version);
    }
    // M4-D13: Die Regeln 0008 bis 0012 stehen seit M4-D13 im Block; die Obergrenze des Blocks ist jetzt 0012.
    // B-E1 (Katalog Teil E) hängt KOMMA-0013 bis -0026 an; die erste angehängte Regel steht nach B-G1 bei Index 131.
    assert_eq!(rule_index("OG-DE-KOMMA-0013"), Some(131));
}

/// OG-DE-KOMMA-0004: Komma vor dem einleitenden Ausdruck (Konjunktion, „ohne dass“, „je nachdem“, Fragewort, „das“).
#[test]
fn m3_0004_positive_cases() {
    let lex = lexikon();
    let cases: Vec<(&str, Vec<Expectation>)> = vec![
        (
            "Er lernte damit er bestand.",
            vec![("OG-DE-KOMMA-0004", "lernte", C)],
        ),
        (
            "Er half indem er zuhörte.",
            vec![("OG-DE-KOMMA-0004", "half", L)],
        ),
        (
            "Er ging ohne dass es jemand merkte.",
            vec![("OG-DE-KOMMA-0004", "ging", L)],
        ),
        (
            "Die Händler werden freundlich sein je nachdem ob die Kunden zahlen.",
            vec![("OG-DE-KOMMA-0004", "sein", L)],
        ),
        (
            "Der Händler verrät nicht wie viel Gold er besitzt.",
            vec![("OG-DE-KOMMA-0004", "nicht", L)],
        ),
        (
            "Sie fragte sich wer das getan hat.",
            vec![("OG-DE-KOMMA-0019", "sich", C)],
        ),
        (
            "Die Tatsache dass er kommt ist gut.",
            vec![
                ("OG-DE-KOMMA-0004", "Tatsache", C),
                ("OG-DE-KOMMA-0005", "kommt", C),
            ],
        ),
        (
            "Er bleibt zu Hause damit er lernt.",
            vec![("OG-DE-KOMMA-0004", "Hause", C)],
        ),
        (
            "Sie wusste nicht welche Farbe er mag.",
            vec![("OG-DE-KOMMA-0019", "nicht", C)],
        ),
    ];
    for (text, erwartet) in &cases {
        check_alle(text, &lex, erwartet);
    }
}

#[test]
fn m3_0004_negative_cases() {
    let lex = lexikon();
    for text in [
        "Er lernte, damit er bestand.",
        "Er ging, ohne dass es jemand merkte.",
        "Er ist damit einverstanden.",
        "Er weiß, wer kommt.",
        "Der Mann wer kommt ist alt.",
        "Er wartet während des Essens.",
        "Wir fahren bis Montag nach Hause.",
        "Er glaubt das Buch ist gut.",
        "Er glaubt das ist gut.",
        // Paket 18 Teil B: "Das ist alles was er hat." meldet jetzt OG-DE-KOMMA-0041 (Relativsatz nach "alles": "alles, was er hat"); Fall in p18b_tests.
        "Er sagt, dass er kommt.",
        "Er geht, wenn er Zeit hat.",
        "Niemand wusste was zu sagen.",
        "Er war damit fertig.",
        "Er kam kurz bevor er ging.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

#[test]
fn m3_0004_ambiguous_cases() {
    let lex = lexikon();
    for text in [
        "Er kam weil er krank war und blieb.",
        "Er wartete bis er kam und ging.",
        "Er geht ohne dass es kalt ist und regnet.",
        "Sie wusste nicht wer das Buch gelesen hat oder ob es gut war.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

/// OG-DE-KOMMA-0005: Komma nach dem verbletzten Nebensatz, wenn das Hauptsatzverb folgt (Vorfeld- und Mittelfeldnebensatz).
#[test]
fn m3_0005_positive_cases() {
    let lex = lexikon();
    let faelle: Vec<(&str, Vec<Expectation>)> = vec![
        (
            "Dass er kommt ist sicher.",
            vec![("OG-DE-KOMMA-0005", "kommt", C)],
        ),
        (
            "Ob er kommt ist fraglich.",
            vec![("OG-DE-KOMMA-0005", "kommt", C)],
        ),
        (
            "Die Frage ob er kommt ist offen.",
            vec![
                ("OG-DE-KOMMA-0004", "Frage", C),
                ("OG-DE-KOMMA-0005", "kommt", C),
            ],
        ),
        (
            "Die Idee dass er bleibt ist schön.",
            vec![
                ("OG-DE-KOMMA-0004", "Idee", C),
                ("OG-DE-KOMMA-0005", "bleibt", C),
            ],
        ),
        (
            "Dass er nicht kommt ist sicher.",
            vec![("OG-DE-KOMMA-0005", "kommt", C)],
        ),
        (
            "Ob er morgen kommt ist unklar.",
            vec![("OG-DE-KOMMA-0005", "kommt", C)],
        ),
        (
            "Dass sie gestern gekommen ist freut mich.",
            vec![("OG-DE-KOMMA-0005", "ist", C)],
        ),
        (
            "Die Tatsache dass er kommt ist gut.",
            vec![
                ("OG-DE-KOMMA-0004", "Tatsache", C),
                ("OG-DE-KOMMA-0005", "kommt", C),
            ],
        ),
    ];
    for (text, erwartet) in &faelle {
        check_alle(text, &lex, erwartet);
    }
}

#[test]
fn m3_0005_negative_cases() {
    let lex = lexikon();
    for text in [
        "Dass er kommt, ist sicher.",
        "Ob er kommt, ist fraglich.",
        "Er kommt, weil er krank ist.",
        "Er bleibt zu Hause, weil er krank ist.",
        "Wir warten, bis er kommt.",
        "Ich glaube, dass er kommt.",
        "Er sagt, dass er kommt.",
        "Er geht, wenn er Zeit hat.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

#[test]
fn m3_0005_ambiguous_cases() {
    let lex = lexikon();
    for text in [
        "Er kam weil er krank war und blieb.",
        "Er wartete bis er kam und ging.",
        "Er geht ohne dass es kalt ist und regnet.",
        "Sie wusste nicht wer das Buch gelesen hat oder ob es gut war.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

/// OG-DE-KOMMA-0006: direkte Rede. Muster A: Komma nach dem schließenden Anführungszeichen vor dem Trägersatz;
/// Muster B: Komma nach dem eingeschobenen Trägersatz vor der folgenden Rede. Anker ist das Anführungszeichen bzw. das
/// letzte Wort des Trägersatzes.
#[test]
fn m3_0006_positive_cases() {
    let lex = lexikon();
    let faelle: Vec<(&str, Vec<Expectation>)> = vec![
        (
            "„Bring mir Brot!“ rief der Wirt.",
            vec![("OG-DE-KOMMA-0006", "“", C)],
        ),
        (
            "„Ich hole nur schnell den Schlüssel“ versicherte der Hausmeister.",
            vec![("OG-DE-KOMMA-0006", "“", C)],
        ),
        (
            "„Morgen früh“ meinte sie „packen wir.“",
            vec![("OG-DE-KOMMA-0006", "“", C), ("OG-DE-KOMMA-0006", "sie", C)],
        ),
        (
            "„Kommst du?“ fragte er.",
            vec![("OG-DE-KOMMA-0006", "“", C)],
        ),
        (
            "„Wann kommst du wieder?“ rief sie.",
            vec![("OG-DE-KOMMA-0006", "“", C)],
        ),
        (
            "„Komm bald wieder“ sagte sie leise.",
            vec![("OG-DE-KOMMA-0006", "“", C)],
        ),
        ("„Ja“ sagte er.", vec![("OG-DE-KOMMA-0006", "“", C)]),
        (
            "„Gehen wir“ fragte er: „Wohin?“",
            vec![("OG-DE-KOMMA-0006", "“", C)],
        ),
    ];
    for (text, erwartet) in &faelle {
        check_alle(text, &lex, erwartet);
    }
}

#[test]
fn m3_0006_negative_cases() {
    let lex = lexikon();
    for text in [
        "„Fort mit euch!“, rief der König.",
        "„Morgen früh“, meinte sie, „packen wir.“",
        "Das Wort „Haus“ ist kurz.",
        "„Die Frage der Macht“ ist schwierig.",
        "Er sagte „Ja“ und ging.",
        "„Ich komme“, sagte er.",
        "Er nannte es „Haus“, weil es klein war.",
        "„Wirklich?“, fragte sie, „ja?“",
        "Er sprach (wenn „allerdings“ sagte, so war das ein Zeichen).",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

#[test]
fn m3_0006_ambiguous_cases() {
    let lex = lexikon();
    for text in [
        "„Ich komme.“ sagte er.",
        "„Ja,“ sagte er.",
        "Er sagte „Ja“ und dann „Nein“.",
        "Das Wort „Haus“ sagt man so.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

/// OG-DE-KOMMA-0007: Infinitiv nach Verweiswort (Korrelat) im Hauptsatz; Anker ist der Kopf vor der erweiterten Gruppe.
#[test]
fn m3_0007_positive_cases() {
    let lex = lexikon();
    let faelle: Vec<(&str, Vec<Expectation>)> = vec![
        (
            "Sie hat es nie bereut diesen Weg gewählt zu haben.",
            vec![("OG-DE-KOMMA-0007", "bereut", C)],
        ),
        (
            "Er hat sich daran gewöhnt früh aufzustehen.",
            vec![("OG-DE-KOMMA-0007", "gewöhnt", C)],
        ),
        (
            "Sie war nicht darauf vorbereitet die Stadt zu verlassen.",
            vec![("OG-DE-KOMMA-0007", "vorbereitet", C)],
        ),
        (
            "Er hat es unterlassen den Brief rechtzeitig zu beantworten.",
            vec![("OG-DE-KOMMA-0007", "unterlassen", C)],
        ),
        (
            "Wir haben es versäumt die Frist einzuhalten.",
            vec![("OG-DE-KOMMA-0007", "versäumt", C)],
        ),
        (
            "Er hat es vermieden frühzeitig zu gehen.",
            vec![("OG-DE-KOMMA-0007", "vermieden", C)],
        ),
        (
            "Sie hat sich darüber geärgert die Regel zu brechen.",
            vec![("OG-DE-KOMMA-0007", "geärgert", C)],
        ),
        (
            "Ich habe es aufgegeben den Plan zu verfolgen.",
            vec![("OG-DE-KOMMA-0007", "aufgegeben", C)],
        ),
    ];
    for (text, erwartet) in &faelle {
        check_alle(text, &lex, erwartet);
    }
}

#[test]
fn m3_0007_negative_cases() {
    let lex = lexikon();
    for text in [
        "Sie hat es nie bereut, diesen Weg gewählt zu haben.",
        "Er hat es versucht zu lösen.",
        "Er hat es vergessen zu gehen.",
        "Er hat sich entschlossen zu gehen.",
        "Er hat den Weg gewählt, um zu gehen.",
        "Sie bereut es nicht.",
        "Er hat es getan, um zu lernen.",
        "Er hat darauf gehofft zu gewinnen.",
        "Er hat es nicht geschafft zu kommen.",
        "Sie war nicht darauf vorbereitet umzuziehen.",
    ] {
        check_alle(text, &lex, KEIN);
    }
}

#[test]
fn m3_0007_ambiguous_cases() {
    let lex = lexikon();
    // RA (Fachurteil G27): versuchen, wagen, beginnen sind nur verbfinal E4; nach dem Verweiswort mit Gruppe danach braucht
    // die Gruppe das Komma. „Es ist schwer …“: Befund nur nach OG-DE-KOMMA-0003.
    check_alle(
        "Er hat es versucht den Weg zu finden.",
        &lex,
        &[("OG-DE-KOMMA-0007", "versucht", C)],
    );
    check_alle(
        "Er hat es begonnen den Weg zu finden.",
        &lex,
        &[("OG-DE-KOMMA-0007", "begonnen", C)],
    );
    check_alle(
        "Er hat es nicht gewagt den Weg zu finden.",
        &lex,
        &[("OG-DE-KOMMA-0007", "gewagt", C)],
    );
    check_alle(
        "Es ist schwer den Weg zu finden.",
        &lex,
        &[("OG-DE-KOMMA-0003", "schwer", L)],
    );
}

/// Katalog §28 (Nr. 10, 14–20, 28, 32) und Doppelbefund-Schutz gegen D1: je Anker höchstens ein Befund der Familie.
#[test]
fn m3_katalog_und_keine_doppelung() {
    let lex = lexikon();
    // Katalog Nr. 10 („Ich glaube das er kommt.“): der Komma-Anteil steht im kombinierten Ersatz „, dass“ von KONTEXT-0001
    // (zulässig nach Katalog); die Familie KOMMA meldet hier nichts, um keinen Doppelbefund zu erzeugen.
    check_alle("Ich glaube das er kommt.", &lex, KEIN);
    check_alle("„Fort mit euch!“, rief der König.", &lex, KEIN);
    check_alle("Das ist das Buch, das ich suche.", &lex, KEIN);
    check_alle("Die Prinzessin, die dort steht, wartet.", &lex, KEIN);
    for text in [
        "Er kommt weil er krank ist und sagt dass er bleibt.",
        "Wenn er kommt, bleibt er; denn er ist müde und sagt dass er geht.",
        "„Ich komme“, sagte er, „morgen früh“ sagte sie.",
    ] {
        for region in REGIONEN {
            let (_seg, funde) = check_text(text, region, &lex, 0);
            for f in &funde {
                let id = RULES[f.rule as usize].id;
                if !id.starts_with("OG-DE-KOMMA") || id == "OG-DE-KOMMA-0080" {
                    continue;
                }
                let double = funde
                    .iter()
                    .any(|g| g.insertion == f.insertion && RULES[g.rule as usize].id != id);
                assert!(
                    !double,
                    "{text} ({region:?}): {id} und eine andere Regel an derselben Einfügung"
                );
            }
        }
    }
}

/// Teilaufgabe 3, Nomen mit Bezug (Liste nomen_zu, M3-D7 erweitert): erweiterte Gruppe ⇒ Befund am Nomen; nicht erweiterte
/// Gruppe („die Idee zu schreiben“) ⇒ kein Befund.
#[test]
fn m3_0003_nomen_erweiterung() {
    let lex = lexikon();
    // RA (Fachurteil G27, GLP1-014): Nomen aus der Liste mit erweiterter Gruppe ist sicher (900).
    check_alle(
        "Er hatte die Idee ein Buch zu schreiben.",
        &lex,
        &[("OG-DE-KOMMA-0003", "Idee", C)],
    );
    check_alle(
        "Wir hatten den Vorschlag ein Angebot zu prüfen.",
        &lex,
        &[("OG-DE-KOMMA-0003", "Vorschlag", C)],
    );
    check_alle("Er hatte die Idee zu schreiben.", &lex, KEIN);
    check_alle("Er hatte die Idee, ein Buch zu schreiben.", &lex, KEIN);
}

/// Befundgrenzen: höchstens 16 Merkmale, Ersatz endet mit Komma, Einfügung hinter dem Anker.
#[test]
fn m3_befundgrenzen_und_ersatz() {
    let lex = lexikon();
    for text in [
        "Die Tatsache dass er kommt ist gut.",
        "„Morgen früh“ meinte sie „packen wir.“",
        "Sie hat es nie bereut diesen Weg gewählt zu haben.",
    ] {
        let (_seg, funde) = check_text(text, Region::De, &lex, 0);
        for f in funde.iter().filter(|f| {
            RULES[f.rule as usize].id.starts_with("OG-DE-KOMMA")
                && RULES[f.rule as usize].id != "OG-DE-KOMMA-0080"
        }) {
            assert!(f.evidence.len() <= 16, "höchstens 16 Merkmale");
            assert!(!f.replacements.is_empty(), "Ersatz für jeden Befund");
            assert!(
                f.replacements.iter().all(|r| r.value.ends_with(',')),
                "Ersatz ist Anker mit Komma"
            );
            assert_eq!(f.insertion, f.end, "Einfügung hinter dem Anker");
        }
    }
}
