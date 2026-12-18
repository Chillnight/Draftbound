// Paket P5 NEBENSATZ (RK24): Regressionstests. Alle Sätze sind synthetisch; keine Sätze aus Nutzertexten.
use crate::contract::{Certainty, Kind, RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Alle Befunde des Kerns mit Regel, Befundart, markiertem Text und erstem Vorschlag.
fn alle_with(lex: &CoreLexicon, text: &str) -> Vec<(&'static str, Kind, String, String)> {
    let maske: u64 = (1..=6)
        .filter_map(|n| rule_index(&format!("DB-DE-COMMA-000{n}")))
        .fold(0u64, |m, i| m | (1u64 << i));
    let (_seg, raw) = crate::check_text(text, Region::De, lex, maske);
    raw.iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            Some((
                id,
                b.kind,
                text.get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
                b.replacements
                    .first()
                    .map(|r| r.value.clone())
                    .unwrap_or_default(),
            ))
        })
        .collect()
}

fn alle(text: &str) -> Vec<(&'static str, Kind, String, String)> {
    alle_with(&lexikon(), text)
}

fn raw_findings(text: &str) -> Vec<RawFinding> {
    let lex = lexikon();
    let maske: u64 = (1..=6)
        .filter_map(|n| rule_index(&format!("DB-DE-COMMA-000{n}")))
        .fold(0u64, |m, i| m | (1u64 << i));
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, maske);
    raw
}

fn assert_ambiguous_damit_hint(text: &str) {
    let raw = raw_findings(text);
    let finding = raw
        .iter()
        .find(|finding| {
            RULES
                .get(finding.rule as usize)
                .is_some_and(|rule| rule.id == "OG-DE-STELLUNG-0014")
        })
        .unwrap_or_else(|| panic!("{text}: ambiguous STELLUNG-0014 hint expected, found {raw:?}"));
    assert_eq!(finding.kind, Kind::Hint, "{text}: expected a hint");
    assert_eq!(
        finding.certainty,
        Certainty::Ambiguous,
        "{text}: expected ambiguous certainty"
    );
    assert!(
        finding.replacements.is_empty(),
        "{text}: ambiguous finding must not propose a replacement"
    );
    assert!(
        finding
            .evidence
            .iter()
            .any(|(key, value)| key == "roleResolution" && value == "ambiguous"),
        "{text}: missing roleResolution evidence: {:?}",
        finding.evidence
    );
    assert_eq!(
        text.get(finding.start as usize..finding.end as usize),
        Some("damit"),
        "{text}: hint should mark damit"
    );
}

#[allow(dead_code)]
fn reports(text: &str, id: &str, marked: &str, suggestion: &str) {
    let b = alle(text);
    assert!(
        b.iter()
            .any(|(i, k, m, v)| *i == id && *k == Kind::Error && m == marked && v == suggestion),
        "{text}: {id} auf {marked:?} -> {suggestion:?} erwartet, gefunden {b:?}"
    );
}

#[allow(dead_code)]
fn silent(text: &str, id: &str) {
    let b = alle(text);
    assert!(
        b.iter().all(|(i, _, _, _)| *i != id),
        "{text}: keine Meldung von {id} erwartet, gefunden {b:?}"
    );
}

/// Erkundung: P5_SAETZE=<Datei mit einem Satz je Zeile> cargo test --lib p5_zeige -- --nocapture
#[test]
fn p5_show() {
    let Ok(file) = std::env::var("P5_SAETZE") else {
        return;
    };
    let lex = lexikon();
    for z in std::fs::read_to_string(file)
        .expect("Datei")
        .lines()
        .filter(|z| !z.trim().is_empty())
    {
        println!("# {z}");
        for (id, k, m, v) in alle_with(&lex, z) {
            println!("    {} {:?} [{}] -> {}", id.replace("OG-DE-", ""), k, m, v);
        }
    }
}

/// Auswertung einer Fallliste (TSV im Format der Testbank): P5_TSV=<Datei> cargo test --lib p5_liste -- --nocapture
#[test]
fn p5_list() {
    let Ok(datei) = std::env::var("P5_TSV") else {
        return;
    };
    let lex = lexikon();
    let content = std::fs::read_to_string(datei).expect("TSV");
    let mut je: std::collections::BTreeMap<String, (u32, u32, u32, u32, u32)> =
        std::collections::BTreeMap::new();
    for z in content.lines().skip(1) {
        let c: Vec<&str> = z.split('\t').collect();
        if c.len() < 8 {
            continue;
        }
        let (id, case, satz, erw, span, vorschlag) = (c[0], c[1], c[3], c[4], c[6], c[7]);
        let maske: u64 = (1..=6)
            .filter_map(|n| rule_index(&format!("DB-DE-COMMA-000{n}")))
            .fold(0u64, |m, i| m | (1u64 << i));
        let (_seg, roh) = crate::check_text(satz, Region::De, &lex, maske);
        let error: Vec<_> = roh.iter().filter(|b| b.kind == Kind::Error).collect();
        let e = je.entry(id.to_string()).or_insert((0, 0, 0, 0, 0));
        if erw == "kein" {
            e.1 += 1;
            if !error.is_empty() {
                e.2 += 1;
                println!("FA  {case} {satz}");
                for b in &error {
                    println!(
                        "      {} [{}] -> {}",
                        RULES[b.rule as usize].id.replace("OG-DE-", ""),
                        &satz[b.start as usize..b.end as usize],
                        b.replacements
                            .first()
                            .map(|r| r.value.as_str())
                            .unwrap_or("")
                    );
                }
            }
        } else {
            e.0 += 1;
            let ss = satz.find(span).unwrap_or(0);
            let se = ss + span.len();
            let korrekt = format!("{}{}{}", &satz[..ss], vorschlag, &satz[se..]);
            let hit: Vec<_> = error
                .iter()
                .filter(|b| (b.start as usize) < se + 1 && (b.end as usize) + 1 > ss)
                .collect();
            let good = hit.iter().any(|b| {
                b.replacements.iter().any(|r| {
                    format!(
                        "{}{}{}",
                        &satz[..b.start as usize],
                        r.value,
                        &satz[b.end as usize..]
                    ) == korrekt
                })
            });
            if !hit.is_empty() {
                e.3 += 1;
            }
            if good {
                e.4 += 1;
            } else {
                println!(
                    "MISS {case} {satz}  [{}]",
                    if hit.is_empty() {
                        "nicht gefunden".to_string()
                    } else {
                        hit.iter()
                            .map(|b| {
                                format!(
                                    "{} -> {}",
                                    RULES[b.rule as usize].id.replace("OG-DE-", ""),
                                    b.replacements
                                        .first()
                                        .map(|r| r.value.as_str())
                                        .unwrap_or("")
                                )
                            })
                            .collect::<Vec<_>>()
                            .join("; ")
                    }
                );
            }
        }
    }
    for (id, (nf, nk, fa, gef, gut)) in &je {
        println!("{id}: Fehlerfälle {nf}, gefunden {gef}, korrekt {gut}; Gegenfälle {nk}, Fehlalarme {fa}");
    }
}

#[test]
fn p5_regeltabelle_und_versionen() {
    let neu: Vec<String> = (10..=16)
        .map(|n| format!("OG-DE-STELLUNG-00{n}"))
        .chain(std::iter::once("OG-DE-KOMMA-0080".to_string()))
        .collect();
    let mut indices: Vec<u16> = neu
        .iter()
        .map(|id| rule_index(id).unwrap_or_else(|| panic!("{id} fehlt in der Tabelle")))
        .collect();
    indices.sort_unstable();
    assert_eq!(
        indices,
        (409..417).collect::<Vec<u16>>(),
        "append-only: die acht P5-Regeln stehen lückenlos hinter den P3-Regeln (Index 409 bis 416)"
    );
    for id in &neu {
        // GRAMMATIK-LUECKEN S6: STELLUNG-0012 auf Version 2 (dreiwortige indirekte Fragen).
        assert_eq!(
            RULES[rule_index(id).unwrap_or(0) as usize].version,
            if id == "OG-DE-STELLUNG-0012" { 2 } else { 1 },
            "{id}"
        );
    }
    assert_eq!(RULES.len(), 472); // QG2 hängt ZEICHEN-0049, QG3 ORTHO-0093, QG4 KOMMA-0097 an
}

#[test]
fn p5_nebensatz_stellung_0010() {
    reports(
        "„Ich sage, dass er hat den Schlüssel gefunden“, sagte Tom.",
        "OG-DE-STELLUNG-0010",
        "hat den Schlüssel gefunden",
        "den Schlüssel gefunden hat",
    );
    reports(
        "„Ich hoffe, dass du wirst pünktlich kommen“, sagte Mama.",
        "OG-DE-STELLUNG-0010",
        "wirst pünktlich kommen",
        "pünktlich kommen wirst",
    );
    reports(
        "„Wenn du kommst morgen, backe ich einen Kuchen“, sagte Oma.",
        "OG-DE-STELLUNG-0010",
        "kommst morgen",
        "morgen kommst",
    );
    reports(
        "Wenn der Mond steigt über den Berg, erwachen die Geister.",
        "OG-DE-STELLUNG-0010",
        "steigt über den Berg",
        "über den Berg steigt",
    );
    reports(
        "Er schwieg, weil sie hatte Angst.",
        "OG-DE-STELLUNG-0010",
        "hatte Angst",
        "Angst hatte",
    );
    reports(
        "Er blieb im Bett, weil draußen regnete es in Strömen.",
        "OG-DE-STELLUNG-0010",
        "draußen regnete es in Strömen",
        "es draußen in Strömen regnete",
    );
    reports(
        "Er blieb im Bett, weil heute ist Sonntag.",
        "OG-DE-STELLUNG-0010",
        "heute ist Sonntag",
        "heute Sonntag ist",
    );
    reports(
        "Sie lächelte, obwohl ihr war zum Weinen zumute.",
        "OG-DE-STELLUNG-0010",
        "ihr war zum Weinen zumute",
        "ihr zum Weinen zumute war",
    );
    // Gegenfälle: korrekte Verbletztstellung, Ersatzinfinitiv, Verbzweit nach weil/obwohl in der Rede, Ellipse, Koordination, Hauptsatz ohne Komma.
    silent(
        "Er sagte, dass er den Schlüssel gefunden hat.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "Tom bemerkte, dass er das Buch hat lesen müssen.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "Er sagte, dass er hat kommen müssen.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "„Ich geh nich hin, weil ich hab keinen Bock“, sagte Lea.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "„Ich komm nicht, weil ich bin müde“, sagte Tom.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "Wenn nötig, rufe ich Sie am Montag noch einmal an.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "Wenn wir gehen wollen, müssen wir jetzt aufbrechen.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "Obwohl müde, las sie bis Mitternacht weiter.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "Mia freute sich, weil heute die Sonne schien.",
        "OG-DE-STELLUNG-0010",
    );
    // Ersatzinfinitiv mit sein/haben/werden im Mittelfeld ist Standard.
    silent(
        "Sie wäre gestorben, wenn es hätte sein müssen.",
        "OG-DE-STELLUNG-0010",
    );
    silent(
        "Er sagte, dass sie hat gehen können.",
        "OG-DE-STELLUNG-0010",
    );
}

#[test]
fn p5_because_0011() {
    reports(
        "Er schwieg, denn er nichts verraten wollte.",
        "OG-DE-STELLUNG-0011",
        "er nichts verraten wollte",
        "er wollte nichts verraten",
    );
    reports(
        "„Ich bleibe hier, denn ich nichts gesehen habe“, sagte der Zeuge.",
        "OG-DE-STELLUNG-0011",
        "ich nichts gesehen habe",
        "ich habe nichts gesehen",
    );
    reports(
        "Die Firma schließt den Standort, denn die Kosten zu hoch sind.",
        "OG-DE-STELLUNG-0011",
        "die Kosten zu hoch sind",
        "die Kosten sind zu hoch",
    );
    silent(
        "Er schwieg, denn er wollte nichts verraten.",
        "OG-DE-STELLUNG-0011",
    );
    silent(
        "Er blieb zu Hause, denn er war müde und der Weg war weit.",
        "OG-DE-STELLUNG-0011",
    );
    // Präpositionalgruppe oder Genitivattribut kann zur Vorfeldkonstituente gehören: unklare Grenze, kein Befund.
    silent(
        "Der Zwerg wich zurück, denn die Leiter unter ihm brach.",
        "OG-DE-STELLUNG-0011",
    );
    silent(
        "Sie floh, denn die Männer der Stadt flohen ebenfalls.",
        "OG-DE-STELLUNG-0011",
    );
    silent(
        "Sie wusste es, denn sie selbst hatte es gesehen.",
        "OG-DE-STELLUNG-0011",
    );
}

#[test]
fn p5_indirekte_frage_0012() {
    reports(
        "Sie fragte sich, ob liebt er sie noch.",
        "OG-DE-STELLUNG-0012",
        "ob liebt er sie noch",
        "ob er sie noch liebt",
    );
    reports(
        "„Ich will wissen, wo waren Sie gestern Nacht“, sagte Brandl.",
        "OG-DE-STELLUNG-0012",
        "wo waren Sie gestern Nacht",
        "wo Sie gestern Nacht waren",
    );
    reports(
        "Die Studie untersucht, wie wirkt sich Schlafmangel auf die Konzentration aus.",
        "OG-DE-STELLUNG-0012",
        "wie wirkt sich Schlafmangel auf die Konzentration aus",
        "wie sich Schlafmangel auf die Konzentration auswirkt",
    );
    silent(
        "Sie fragte sich, ob er sie noch liebt.",
        "OG-DE-STELLUNG-0012",
    );
    silent(
        "„Wo waren Sie gestern Nacht?“, fragte Brandl.",
        "OG-DE-STELLUNG-0012",
    );
    silent("Sag mal, wie geht das eigentlich?", "OG-DE-STELLUNG-0012");
    silent("Sie fragte: Kommt er morgen?", "OG-DE-STELLUNG-0012");
    silent(
        "Fragen Sie sie, wann kommt der Techniker?",
        "OG-DE-STELLUNG-0012",
    );
}

#[test]
fn p5_konzessiv_aber_0013() {
    reports(
        "Obwohl die Nacht kalt war, aber Guvuun schwitzte vor Angst.",
        "OG-DE-STELLUNG-0013",
        "aber Guvuun schwitzte",
        "schwitzte Guvuun",
    );
    reports(
        "„Obwohl es regnet, aber wir gehen trotzdem raus“, sagte Lea.",
        "OG-DE-STELLUNG-0013",
        "aber wir gehen",
        "gehen wir",
    );
    silent(
        "Obwohl es regnete, gingen wir hinaus.",
        "OG-DE-STELLUNG-0013",
    );
    silent(
        "Er kam, obwohl es regnete, aber sie blieb zu Hause.",
        "OG-DE-STELLUNG-0013",
    );
    silent(
        "Zwar regnete es, aber wir gingen hinaus.",
        "OG-DE-STELLUNG-0013",
    );
}

#[test]
fn p5_finalsatz_0014_0015_0016() {
    assert_ambiguous_damit_hint("Aldrun ritt nach Norden, damit die Burg von Duskholm zu retten.");
    reports(
        "Ich schalte das Handy aus, damit mich niemand zu stören.",
        "OG-DE-STELLUNG-0014",
        "zu stören",
        "stört",
    );
    reports(
        "Mara schaltete das Licht aus, damit er die Wachen zu täuschen.",
        "OG-DE-STELLUNG-0014",
        "zu täuschen",
        "täuscht",
    );
    reports(
        "Ich gebe dir den Schlüssel, um du das Tor öffnen kannst.",
        "OG-DE-STELLUNG-0015",
        "um",
        "damit",
    );
    reports(
        "Wir senden Ihnen die Unterlagen, um Sie umfassend informieren können.",
        "OG-DE-STELLUNG-0016",
        "informieren können",
        "informieren zu können",
    );
    silent(
        "Aldrun ritt nach Norden, um die Burg zu retten.",
        "OG-DE-STELLUNG-0014",
    );
    silent(
        "Ich schalte das Handy aus, damit mich niemand stört.",
        "OG-DE-STELLUNG-0014",
    );
    silent(
        "Mara löschte die Warnungen, damit niemand sie lesen konnte.",
        "OG-DE-STELLUNG-0014",
    );
    silent("Damit zu rechnen ist nicht nötig.", "OG-DE-STELLUNG-0014");
    silent(
        "Er hatte nicht damit gerechnet, den Zug zu verpassen.",
        "OG-DE-STELLUNG-0014",
    );
    silent(
        "„Ich kam, um zu bleiben“, sagte der Fremde.",
        "OG-DE-STELLUNG-0015",
    );
    silent(
        "Um dich zu sehen, fahre ich nach Hause.",
        "OG-DE-STELLUNG-0015",
    );
    silent(
        "Wir senden Ihnen die Unterlagen, um Sie umfassend informieren zu können.",
        "OG-DE-STELLUNG-0016",
    );
}

#[test]
fn p5_damit_role_ambiguity_is_a_contextual_hint() {
    assert_ambiguous_damit_hint("Sie versuchte, damit die Tür zu öffnen.");
    assert_ambiguous_damit_hint("Sie zeigte den Schlüssel und versuchte, damit die Tür zu öffnen.");
    assert_ambiguous_damit_hint("Mara warf ihm vor, damit auch alle Warnungen gelöscht zu haben.");
    assert_ambiguous_damit_hint("Mara entfernte Hinweise, damit Beweise zu vernichten.");

    // Neighboring final-clause rules remain errors with their existing suggestions.
    reports(
        "Mara löschte die Warnungen, um er sie lesen kann.",
        "OG-DE-STELLUNG-0015",
        "um",
        "damit",
    );
    reports(
        "Mara schrieb ihm, um ihn rasch informieren können.",
        "OG-DE-STELLUNG-0016",
        "informieren können",
        "informieren zu können",
    );
}

#[test]
fn p5_relativ_0080() {
    reports(
        "Der Mann der den Schlüssel hatte ist tot.",
        "OG-DE-KOMMA-0080",
        "Mann der den Schlüssel hatte ist",
        "Mann, der den Schlüssel hatte, ist",
    );
    // Auflage RK24-Integration §3: KOMMA-0001 und -0002 melden hier an denselben Kommastellen (Rede): KOMMA-0080 entfällt.
    silent(
        "„Die Frau die ich gesehen habe war groß“, sagte der Zeuge.",
        "OG-DE-KOMMA-0080",
    );
    reports(
        "Das Verfahren das die Forscher entwickelt haben ist patentiert.",
        "OG-DE-KOMMA-0080",
        "Verfahren das die Forscher entwickelt haben ist",
        "Verfahren, das die Forscher entwickelt haben, ist",
    );
    silent(
        "Der Mann, der den Schlüssel hatte, ist tot.",
        "OG-DE-KOMMA-0080",
    );
    silent("Der Mann der Frau ist nett.", "OG-DE-KOMMA-0080");
    silent("Der Hund der Nachbarin bellt laut.", "OG-DE-KOMMA-0080");
    silent("Wer das glaubt, wird selig.", "OG-DE-KOMMA-0080");
    // Verbgruppen aus Partizip/Infinitiv und finitem Hilfsverb im Hauptsatz sind kein Relativsatzende.
    silent(
        "Im Glas schimmerten Farben die alte Geschichten erzählt wurden.",
        "OG-DE-KOMMA-0080",
    );
    silent(
        "In der Halle das leise Summen der Bienen zu hören war.",
        "OG-DE-KOMMA-0080",
    );
    silent(
        "Der Lärm der Stadt draußen zu ruhen schien.",
        "OG-DE-KOMMA-0080",
    );
    silent(
        "Vom Glanz der silberne Schild mit feinen Linien geschmückt war.",
        "OG-DE-KOMMA-0080",
    );
    silent(
        "Die Gäste die Gerichte probieren sollte niemand stören.",
        "OG-DE-KOMMA-0080",
    );
    // Verbgruppen mit Modalverb oder Konjunktiv-werden am Ende eines Nebensatzes (aus der Prüfung an älteren Romanen).
    silent(
        "Es ist ein Widerspruch wo unter Floskeln der Streit verdeckt werden soll.",
        "OG-DE-KOMMA-0080",
    );
    silent(
        "Er fürchtete dass durch Zufall das Geheimnis seines Bruders entdeckt werden könnte.",
        "OG-DE-KOMMA-0080",
    );
    silent(
        "Ein Blick die Absicht des Mannes erkannt haben würden.",
        "OG-DE-KOMMA-0080",
    );
}

/// RK24-Integration, Auflage Opus (§3): KOMMA-0080 entfällt, wenn KOMMA-0001 oder KOMMA-0002 an derselben Kommastelle melden;
/// der ältere Befund bleibt unverändert. Ohne Doppelbefund bleibt KOMMA-0080 bestehen.
#[test]
fn p5_auflage_doppelbefund_komma0080() {
    // Doppelbefund (beide Kommas werden auch von den älteren Regeln gemeldet): nur der Altbefund bleibt.
    for text in [
        "Das Kind das den Ball gefangen hatte lachte.",
        "Der Schlüssel den der Wirt hatte fehlte.",
        "Das Dorf das die Flut verschluckt hatte wurde neu gebaut.",
        "Die Männer die das Schiff gebaut hatten sind alt.",
        "Die Insel die im Meer liegt ist klein.",
        "„Die Katze die im Garten schläft ist grau“, meinte das Kind.",
        "Der Brief den sie geschrieben hat ist lang.",
    ] {
        silent(text, "OG-DE-KOMMA-0080");
        assert!(
            alle(text)
                .iter()
                .any(|(id, _, _, _)| *id == "OG-DE-KOMMA-0001" || *id == "OG-DE-KOMMA-0002"),
            "{text}: Altbefund KOMMA-0001/-0002 fehlt"
        );
    }
    reports(
        "Das Kind das den Ball gefangen hatte lachte.",
        "OG-DE-KOMMA-0001",
        "Kind",
        "Kind,",
    );
    // Nur KOMMA-0080 trifft (die älteren Regeln melden an diesen Stellen nichts): KOMMA-0080 bleibt.
    reports(
        "Der Mann der den Schlüssel hatte war müde.",
        "OG-DE-KOMMA-0080",
        "Mann der den Schlüssel hatte war",
        "Mann, der den Schlüssel hatte, war",
    );
    reports(
        "Der Lehrer der die Klasse geführt hatte ging nach Hause.",
        "OG-DE-KOMMA-0080",
        "Lehrer der die Klasse geführt hatte ging",
        "Lehrer, der die Klasse geführt hatte, ging",
    );
    reports(
        "Der Turm der über der Stadt steht ist alt.",
        "OG-DE-KOMMA-0080",
        "Turm der über der Stadt steht ist",
        "Turm, der über der Stadt steht, ist",
    );
    reports(
        "Der Mann der den Schlüssel hatte ist tot.",
        "OG-DE-KOMMA-0080",
        "Mann der den Schlüssel hatte ist",
        "Mann, der den Schlüssel hatte, ist",
    );
    reports(
        "Das Verfahren das die Forscher entwickelt haben ist patentiert.",
        "OG-DE-KOMMA-0080",
        "Verfahren das die Forscher entwickelt haben ist",
        "Verfahren, das die Forscher entwickelt haben, ist",
    );
}
