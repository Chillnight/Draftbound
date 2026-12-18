// W7-GrammatikEngine GL-P3 (KONTEXT, Präzisionsrunde): Tests je Zweig über die echte CoreLexicon (wie tests.rs).
// Prüft: Befundart (Fehler oder Hinweis), Sicherheitsklasse (nur Fehler mit certain), Konfidenz-Inventar der Familie
// (Konstanten unter 900 nur als Hinweis), Epoche 1901 (daß) und die Zweige mit Gegenfall. Jeder Test ist ein Zweig.
use crate::contract::{Certainty, Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie im Provider (Wörterbuch, Synthese, Seed/Delta aus den Testfixtures). Gleich wie in tests.rs.
fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/kontext-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Ein Befund der Familie KONTEXT: Regel, Befundart, Sicherheitsklasse, markierter Text und erster Ersatz.
#[derive(Debug)]
struct Bef {
    id: &'static str,
    art: Kind,
    sicher: Certainty,
    replacement: String,
}

/// Befunde der Familie KONTEXT für einen Text in der Region de-DE und der angegebenen Epoche (0 modern, 2 = 1901).
fn findings(text: &str, epoche: u8) -> Vec<Bef> {
    let lex = lexikon();
    let (_seg, raw) = crate::check_text_epoche(text, Region::De, &lex, 0, epoche);
    raw.iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            if !id.starts_with("OG-DE-KONTEXT-") {
                return None;
            }
            Some(Bef {
                id,
                art: b.kind,
                sicher: b.certainty,
                replacement: b
                    .replacements
                    .first()
                    .map_or(String::new(), |r| r.value.clone()),
            })
        })
        .collect()
}

/// Erwartet genau einen Befund der Regel mit der Befundart und der Sicherheitsklasse.
fn expected_one(text: &str, id: &str, art: Kind, sicher: Certainty) -> Bef {
    let b = findings(text, 0);
    assert_eq!(b.len(), 1, "{text}: genau ein Befund, gefunden {b:?}");
    assert_eq!(b[0].id, id, "{text}: Regel");
    assert_eq!(b[0].art, art, "{text}: Befundart");
    assert_eq!(b[0].sicher, sicher, "{text}: Sicherheitsklasse");
    b.into_iter().next().unwrap_or_else(|| unreachable!())
}

/// Erwartet keinen Befund der Familie KONTEXT (Gegenfall oder bewusst ohne Befund).
fn none(text: &str) {
    let b = findings(text, 0);
    assert!(b.is_empty(), "{text}: kein Befund erwartet, gefunden {b:?}");
}

// ---------------------------------------------------------------- KONTEXT-0001 (das/dass)

#[test]
fn das_pronomen_subjekt_stays_certain() {
    let b = expected_one(
        "Ich glaube das er kommt.",
        "OG-DE-KONTEXT-0001",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, ", dass");
}

#[test]
fn das_nominalphrase_without_komma_is_certain() {
    // GL-P3: vorher 850 (likely), jetzt 900: ohne Komma kein Relativsatz, Vorwort verbal.
    let b = expected_one(
        "Er hofft das die Sonne scheint.",
        "OG-DE-KONTEXT-0001",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, ", dass");
    // Auch mit Artikel „der“, den die Lexik als Personalpronomen führt: der Zweig bleibt Nominalphrase.
    expected_one(
        "Er sagte, das der Mann kommt.",
        "OG-DE-KONTEXT-0001",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn das_am_satzanfang_nur_mit_personalpronomen() {
    // Am Satzanfang bleibt „Das“ ein möglicher Artikel: Artikel-NP-Subjekt ohne Befund (Regressionsfall Stechlin).
    none("Das Hans kommt, ist gut.");
    none("Das der Mann kommt, ist gut.");
    none("Das ein paar Minuten lang geführte gemeinschaftliche Gespräch kam, all die Zeit über, nicht hinaus.");
    // Personalpronomen am Satzanfang bleibt ein sicherer Fehler.
    expected_one(
        "Das er kommt, freut mich.",
        "OG-DE-KONTEXT-0001",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn das_mit_komma_und_bezugsnomen_bleibt_ohne_befund() {
    none("Er sprach mit dem Kind, das der Mann kannte.");
    none("Es ist ein Brot, das der Bäcker backt.");
    none("Ich sah das Haus, das er baute.");
}

#[test]
fn das_with_es_as_reference_is_hint() {
    // GL-P3: Fehler vorher (930, certain, Fehlalarm bei „Ich sah es, das er nahm“). Jetzt Hinweis mit Bedeutungsmerkmal.
    let b = expected_one(
        "Ich sah es, das er nahm.",
        "OG-DE-KONTEXT-0001",
        Kind::Hint,
        Certainty::Likely,
    );
    assert_eq!(b.replacement, "dass");
    expected_one(
        "Er ist es, das er sucht.",
        "OG-DE-KONTEXT-0001",
        Kind::Hint,
        Certainty::Likely,
    );
    expected_one(
        "Ich glaube es, das er kommt.",
        "OG-DE-KONTEXT-0001",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn das_mit_neutralem_demonstrativ_als_bezug_bleibt_ohne_befund() {
    none("Das ist es, das er sucht.");
    none("Er sagte etwas, das er nie vergaß.");
}

#[test]
fn epoche_1901_schreibt_daß_im_ersatz() {
    // GL-P3 (Epoche): In der Epoche 1901 heißt die Konjunktion „daß“; der Ersatz folgt der Schreibung der Epoche.
    let modern = findings("Er wusste das es regnet.", 0);
    assert_eq!(modern.len(), 1);
    assert_eq!(modern[0].replacement, ", dass");
    let historisch = findings("Er wusste das es regnet.", 2);
    assert_eq!(historisch.len(), 1);
    assert_eq!(historisch[0].replacement, ", daß");
    assert_eq!(historisch[0].id, "OG-DE-KONTEXT-0001");
}

// ---------------------------------------------------------------- KONTEXT-0002 (dass/das)

#[test]
fn that_artikel_without_komma_is_certain() {
    // GL-P3: vorher 860 (likely), jetzt 900: „dass“ direkt nach dem Verb ist Artikel-Fehler.
    let b = expected_one(
        "Ich habe dass Buch gelesen.",
        "OG-DE-KONTEXT-0002",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, "das");
    expected_one(
        "Sie wusste dass Ende.",
        "OG-DE-KONTEXT-0002",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn that_artikel_after_komma_is_hint() {
    // GL-P3: Komma davor (Ellipse oder Artikel): die Bedeutung entscheidet.
    expected_one(
        "Ich weiß, dass Geld.",
        "OG-DE-KONTEXT-0002",
        Kind::Hint,
        Certainty::Likely,
    );
}

#[test]
fn that_konjunktion_with_verb_stays_without_finding() {
    none("Er hofft, dass Gutes geschieht.");
    none("Ich sehe, dass Wasser fließt.");
}

#[test]
fn dass_demonstrativ_bleibt_sicher() {
    let b = expected_one(
        "Dass ist gut.",
        "OG-DE-KONTEXT-0002",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, "Das");
}

// ---------------------------------------------------------------- KONTEXT-0003 / 0004 (seit/seid)

#[test]
fn since_imperativ_only_at_grundform() {
    // GL-P3: vorher 850 (likely); jetzt 900 bei Adjektiv in Grundform.
    expected_one(
        "Seit leise!",
        "OG-DE-KONTEXT-0003",
        Kind::Error,
        Certainty::Certain,
    );
    expected_one(
        "Seit ruhig!",
        "OG-DE-KONTEXT-0003",
        Kind::Error,
        Certainty::Certain,
    );
    // Flektierte Adjektive in „seit langem“ / „seit kurzem“ sind eine Präpositionalgruppe: kein Befund.
    none("Seit langem!");
    none("Seit kurzem!");
}

#[test]
fn seid_subjunktion_mit_personalpronomen_ist_sicher() {
    expected_one(
        "Wir warten, seid er weg ist.",
        "OG-DE-KONTEXT-0004",
        Kind::Error,
        Certainty::Certain,
    );
}

#[test]
fn seid_subjunktion_mit_nominalsubjekt_braucht_teilsatz_mit_komma() {
    expected_one(
        "Wir wissen, seid der Mann kommt.",
        "OG-DE-KONTEXT-0004",
        Kind::Error,
        Certainty::Certain,
    );
    // Ohne vorangehenden Teilsatz mit Komma bleibt die Imperativlesart („Seid die Ersten, die kommen werden.“).
    none("Seid die Ersten die kommen werden.");
    none("Seid die Ersten, die kommen werden, sagt er.");
    none("Seid er ruhig.");
}

// ---------------------------------------------------------------- KONTEXT-0005 (den/denn)

#[test]
fn the_instead_because_after_komma_is_certain() {
    // GL-P3: vorher 870 (likely), jetzt 900.
    let b = expected_one(
        "Er kam nicht, den er war krank.",
        "OG-DE-KONTEXT-0005",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, "denn");
    none("Der Mann, den er kennt, kommt.");
    none("Ich sah den Mann, den er kannte.");
}

#[test]
fn because_instead_the_without_komma_is_certain() {
    // GL-P3: vorher 850 (likely), jetzt 900; der Ersatz bleibt Vorschlag, weil der Kasus nicht geprüft wird.
    let b = expected_one(
        "Er kannte denn Mann nicht.",
        "OG-DE-KONTEXT-0005",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, "den");
    none("Wo ist denn der Mann?");
    none("Er ist denn Mann.");
}

// ---------------------------------------------------------------- KONTEXT-0006 (war/wahr)

#[test]
fn war_praedikativ_after_kopula_is_certain() {
    // GL-P3: vorher 850 (likely), jetzt 900.
    let b = expected_one(
        "Das ist war.",
        "OG-DE-KONTEXT-0006",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, "wahr");
    expected_one(
        "Das ist nicht war.",
        "OG-DE-KONTEXT-0006",
        Kind::Error,
        Certainty::Certain,
    );
    none("Es war wahr.");
    none("Ich war da.");
}

#[test]
fn wahr_nach_personalpronomen_ist_sicher() {
    let b = expected_one(
        "Er wahr müde.",
        "OG-DE-KONTEXT-0006",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, "war");
    none("Das ist wahr.");
    none("So wahr mir Gott helfe.");
}

// ---------------------------------------------------------------- KONTEXT-0007 (wenn/wen)

#[test]
fn wenn_vor_finitem_verb_in_frage_bleibt_sicher() {
    // Unverändert 930 (certain); der Ersatz ist nur Vorschlag (wen/wann).
    let b = expected_one(
        "Wenn kommt er morgen?",
        "OG-DE-KONTEXT-0007",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, "wen");
    none("Wenn er kommt, freue ich mich.");
}

// ---------------------------------------------------------------- KONTEXT-0008 (Höflichkeit und Brief)

#[test]
fn sie_imperativ_mit_ausrufezeichen_ist_sicher() {
    // GL-P3: vorher 850 (likely), jetzt 900 bei „!“ (eindeutig Aufforderung).
    let b = expected_one(
        "Kommen sie morgen!",
        "OG-DE-KONTEXT-0008",
        Kind::Error,
        Certainty::Certain,
    );
    assert_eq!(b.replacement, "Sie");
    none("Sie gehen nach Hause.");
}

#[test]
fn sie_imperativ_with_point_is_hint() {
    // GL-P3: „Gehen sie nach Hause.“ kann auch eine Frage über andere Personen sein, der das Fragezeichen fehlt.
    expected_one(
        "Gehen sie nach Hause.",
        "OG-DE-KONTEXT-0008",
        Kind::Hint,
        Certainty::Likely,
    );
    none("Gehen sie nach Hause?");
}

#[test]
fn sie_frage_in_direkter_rede_ist_hinweis() {
    // GL-P3: „sie“ kann die dritte Person Plural sein, wenn „Ihren“ den Besitz der angesprochenen Person bezeichnet.
    expected_one(
        "„Haben sie Ihren Schlüssel?“, fragte er.",
        "OG-DE-KONTEXT-0008",
        Kind::Hint,
        Certainty::Likely,
    );
    none("„Haben Sie Ihren Schlüssel?“, fragte er.");
}

#[test]
fn ihnen_briefkontext_ist_hinweis() {
    // GL-P3: Briefkontext (Zweig c) meldet nur einen Hinweis; der Bezug kann außerhalb des Fensters liegen.
    let b = expected_one(
        "Frau Brunner, wir schicken ihnen den Bericht nächste Woche.",
        "OG-DE-KONTEXT-0008",
        Kind::Hint,
        Certainty::Likely,
    );
    assert_eq!(b.replacement, "Ihnen");
    none("Liebe Anna, wir schicken ihnen den Bericht.");
}

// ---------------------------------------------------------------- Inventar und Grundsatz G24

/// Die Konstanten der Familie: jede Konfidenz unter 900 gehört zu einem Hinweis (Namenspräfix KONF_HINWEIS_), nie zu einem
/// Fehler ohne Sicherheit. Quelle: die Dateien der Familie (nur Lesen).
#[test]
fn konfidenz_inventar_unter_800_nur_als_hinweis() {
    let dateien = [
        "kontext.rs",
        "kontext/das.rs",
        "kontext/seit.rs",
        "kontext/denn.rs",
        "kontext/wahr.rs",
        "kontext/wenn.rs",
        "kontext/hoeflich.rs",
        "kontext/brief.rs",
        "kontext/satz.rs",
    ];
    let mut checked = 0;
    for file in dateien {
        let content = std::fs::read_to_string(format!(
            "{}/src/rules/families/{}",
            env!("CARGO_MANIFEST_DIR"),
            file
        ))
        .expect("Datei lesbar");
        for line in content.lines().filter(|z| z.contains("pub const KONF_")) {
            let name = line
                .trim_start()
                .trim_start_matches("pub const ")
                .split(':')
                .next()
                .unwrap_or("")
                .trim();
            let wert: u16 = line
                .split('=')
                .nth(1)
                .unwrap_or("")
                .trim()
                .trim_end_matches(';')
                .trim()
                .parse()
                .unwrap_or(0);
            checked += 1;
            if name.starts_with("KONF_HINWEIS_") {
                assert!(wert < 900, "{name} = {wert}: Hinweis unter 900");
            } else {
                // G34 (Opus 2026-10-19): wahrscheinliche Fehler (800 bis 899, E?) werden als „wahrscheinlicher Fehler“ angezeigt.
                assert!(
                    wert >= 800,
                    "{name} = {wert}: Fehlerkonfidenz unter 800 ohne Hinweis-Präfix"
                );
            }
        }
    }
    assert!(checked >= 15, "Konstanten geprüft: {checked}");
}

/// Fehlerbefunde der Familie tragen auf den Fixture-Sätzen immer die Sicherheitsklasse certain; Hinweise nie als Fehler.
#[test]
fn error_only_with_certainty_certain_on_fixtures() {
    let pfade = [
        "tests/fixtures/w7-ge/kontext-faelle.tsv",
        "tests/fixtures/w7-ge/kontext-m4-faelle.tsv",
        "tests/fixtures/w7-ge/kontext-m5-brief-faelle.tsv",
    ];
    let mut error = 0;
    for p in pfade {
        let inhalt = std::fs::read_to_string(path(p)).expect("Fixture lesbar");
        for zeile in inhalt.lines().skip(1).filter(|z| !z.trim().is_empty()) {
            let columns: Vec<&str> = zeile.split('\t').collect();
            if columns.len() < 5 {
                continue;
            }
            let text = columns[4].replace("\\n", "\n");
            for b in findings(&text, 0) {
                if b.art == Kind::Error {
                    error += 1;
                    assert_eq!(
                        b.sicher,
                        Certainty::Certain,
                        "{text}: Fehler {} nicht certain",
                        b.id
                    );
                }
            }
        }
    }
    assert!(error > 0, "Fixtures mit Fehlerbefunden: {error}");
}
