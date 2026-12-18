// Paket P3 KOMMA-SATZ (RK24): Regressionstests der Regeln OG-DE-KOMMA-0060 bis 0070 (Fehlerfälle und Gegenfälle).
// Alle Sätze sind synthetisch; keine Sätze aus Nutzertexten.
use crate::contract::{Kind, Region};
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

fn reports(text: &str, id: &str, marked: &str, suggestion: &str) {
    let b = alle(text);
    assert!(
        b.iter()
            .any(|(i, k, m, v)| *i == id && *k == Kind::Error && m == marked && v == suggestion),
        "{text}: {id} auf {marked:?} -> {suggestion:?} erwartet, gefunden {b:?}"
    );
}

fn still(text: &str, id: &str) {
    let b = alle(text);
    assert!(
        b.iter().all(|(i, _, _, _)| *i != id),
        "{text}: keine Meldung von {id} erwartet, gefunden {b:?}"
    );
}

#[test]
fn p3_regeltabelle_und_versionen() {
    let new: Vec<String> = (60..=70).map(|n| format!("OG-DE-KOMMA-00{n}")).collect();
    let mut indices: Vec<u16> = new
        .iter()
        .map(|id| rule_index(id).unwrap_or_else(|| panic!("{id} fehlt in der Tabelle")))
        .collect();
    indices.sort_unstable();
    assert_eq!(
        indices,
        (398..409).collect::<Vec<u16>>(),
        "append-only: die elf P3-Regeln stehen lückenlos hinter den P10-Regeln (Index 398 bis 408)"
    );
    for id in &new {
        // RK24 Runde 2: KOMMA-0061 auf Version 2 (E? statt sicher, Auflage der P3-Abnahme).
        // GENRE: KOMMA-0067 is version 2 (question words are no vocative).
        // FEHLALARM-RK24N: KOMMA-0062 is version 2 (open verbal bracket: no comma finding).
        // F12: KOMMA-0065 is version 2 (a sentence adverb before „aber“ is no member of a pair).
        let should = if id == "OG-DE-KOMMA-0061"
            || id == "OG-DE-KOMMA-0062"
            || id == "OG-DE-KOMMA-0063"
            || id == "OG-DE-KOMMA-0065"
            || id == "OG-DE-KOMMA-0067"
            || id == "OG-DE-KOMMA-0069"
        // F5b: the second part needs a predicate of its own
        {
            2
        } else if id == "OG-DE-KOMMA-0070" {
            3 // QG5 M3: forefield ellipsis
        } else {
            1
        };
        assert_eq!(
            RULES[rule_index(id).unwrap_or(0) as usize].version,
            should,
            "{id}"
        );
    }
    assert_eq!(RULES.len(), 472); // QG2 hängt ZEICHEN-0049, QG3 ORTHO-0093, QG4 KOMMA-0097 an
}

#[test]
fn p3_reihung_0060() {
    reports(
        "Hanna packte Brot, Käse Salz und Wasser in den Rucksack.",
        "OG-DE-KOMMA-0060",
        "Käse",
        "Käse,",
    );
    reports(
        "Im Korb lagen Salz, Honig Mehl und Eier.",
        "OG-DE-KOMMA-0060",
        "Honig",
        "Honig,",
    );
    reports(
        "„Kauf bitte Milch, Eier Mehl und Zucker“, rief Jens.",
        "OG-DE-KOMMA-0060",
        "Eier",
        "Eier,",
    );
    reports(
        "Die Magd trat behutsam vorsichtig und lautlos in die Kammer.",
        "OG-DE-KOMMA-0060",
        "behutsam",
        "behutsam,",
    );
    still(
        "Hanna trank ein Glas Wein und aß ein Stück Brot.",
        "OG-DE-KOMMA-0060",
    );
    still(
        "Der Mann sprach sehr leise und vorsichtig mit dem Kellner.",
        "OG-DE-KOMMA-0060",
    );
    still("Der Wald war dunkel, feucht und kalt.", "OG-DE-KOMMA-0060");
    still(
        "Anna Maria und Peter tanzten bis spät in die Nacht.",
        "OG-DE-KOMMA-0060",
    );
    still("Es roch nach Moder, Fäulnis und Regen.", "OG-DE-KOMMA-0060");
}

#[test]
fn p3_komma_before_and_0061() {
    reports(
        "Jens kaufte Brot, und Käse im Supermarkt.",
        "OG-DE-KOMMA-0061",
        ",",
        "",
    );
    reports(
        "„Ich kaufe Äpfel, und Birnen“, sagte der Wirt.",
        "OG-DE-KOMMA-0061",
        ",",
        "",
    );
    reports(
        "Die Pumpe läuft leise, und gleichmäßig.",
        "OG-DE-KOMMA-0061",
        ",",
        "",
    );
    still(
        "Er sprach leise, und sie hörte aufmerksam zu.",
        "OG-DE-KOMMA-0061",
    );
    still(
        "Er nahm den Hammer, und sie nahm die Zange.",
        "OG-DE-KOMMA-0061",
    );
    still("Mia mochte Pizza, Pasta und Salat.", "OG-DE-KOMMA-0061");
}

#[test]
fn p3_hauptsaetze_0062() {
    reports(
        "Das Tor schwang auf der Nebel kroch in den Hof.",
        "OG-DE-KOMMA-0062",
        "auf",
        "auf,",
    );
    reports(
        "Die Seite lud langsam das Menü blieb leer.",
        "OG-DE-KOMMA-0062",
        "langsam",
        "langsam,",
    );
    reports(
        "„Ich schreibe dir du antwortest nicht“, sagte Ben.",
        "OG-DE-KOMMA-0062",
        "dir",
        "dir,",
    );
    reports(
        "Der Alarm schrillte die Wachen rannten los.",
        "OG-DE-KOMMA-0062",
        "schrillte",
        "schrillte,",
    );
    still("Er kam; sie ging.", "OG-DE-KOMMA-0062");
    still(
        "Wir haben es versäumt die Frist einzuhalten.",
        "OG-DE-KOMMA-0062",
    );
    still("Ich glaube das er kommt.", "OG-DE-KOMMA-0062");
    still("Er glaubt das Buch ist gut.", "OG-DE-KOMMA-0062");
    still(
        "Sie schrieb ihm eine Nachricht Er antwortete nicht.",
        "OG-DE-KOMMA-0062",
    );
}

#[test]
fn p3_nebensatzende_0063() {
    reports(
        "„Der Mann, den du gestern getroffen hast ist mein Bruder“, sagte Lara.",
        "OG-DE-KOMMA-0063",
        "hast",
        "hast,",
    );
    reports(
        "Der Vertrag, der im März in Kraft trat wurde mehrfach geändert.",
        "OG-DE-KOMMA-0063",
        "trat",
        "trat,",
    );
    reports(
        "Der Vertrag, der am 1. März in Kraft trat wurde mehrfach geändert.",
        "OG-DE-KOMMA-0063",
        "trat",
        "trat,",
    );
    still(
        "Software, die regelmäßig aktualisiert wird, ist sicherer.",
        "OG-DE-KOMMA-0063",
    );
    still(
        "Das Opfer, das der Täter verfolgt hatte, war ein junger Mann.",
        "OG-DE-KOMMA-0063",
    );
    still("Der Mann, der kommt, ist mein Bruder.", "OG-DE-KOMMA-0063");
}

#[test]
fn p3_relativ_0064() {
    reports(
        "Der Wächter der am Tor von Ostwacht stand, winkte uns durch.",
        "OG-DE-KOMMA-0064",
        "Wächter",
        "Wächter,",
    );
    reports(
        "Das Haus in dem das Opfer wohnte, stand leer.",
        "OG-DE-KOMMA-0064",
        "Haus",
        "Haus,",
    );
    reports(
        "Wir senden Ihnen die Unterlagen die Sie angefordert haben.",
        "OG-DE-KOMMA-0064",
        "Unterlagen",
        "Unterlagen,",
    );
    reports(
        "„Die Frau die dort steht, ist die Zeugin“, sagte Brodersen.",
        "OG-DE-KOMMA-0064",
        "Frau",
        "Frau,",
    );
    reports(
        "„Der Zauberer dessen Turm fiel, floh nach Norden“, sagte Tarsa.",
        "OG-DE-KOMMA-0064",
        "Zauberer",
        "Zauberer,",
    );
    still(
        "Der Hund der Nachbarin bellte die ganze Nacht.",
        "OG-DE-KOMMA-0064",
    );
    still(
        "Das Haus mit dem roten Dach stand seit Jahren leer.",
        "OG-DE-KOMMA-0064",
    );
    still(
        "Die Rückkehr der in den Krieg gezogenen Soldaten war ersehnt.",
        "OG-DE-KOMMA-0064",
    );
    still(
        "Der Fürst von Hohenmark, der die Brücke verteidigte, fiel als Letzter.",
        "OG-DE-KOMMA-0064",
    );
}

#[test]
fn p3_but_0065() {
    reports(
        "Er wollte schreien aber seine Stimme versagte.",
        "OG-DE-KOMMA-0065",
        "schreien",
        "schreien,",
    );
    reports(
        "Die Preise steigen nicht stark aber stetig.",
        "OG-DE-KOMMA-0065",
        "stark",
        "stark,",
    );
    still("Das habe ich aber nicht gewusst.", "OG-DE-KOMMA-0065");
    still("Du hast aber schöne Schuhe.", "OG-DE-KOMMA-0065");
    still(
        "Aber Veyra blieb stehen und sah zurück.",
        "OG-DE-KOMMA-0065",
    );
}

#[test]
fn p3_apposition_0066() {
    reports(
        "Kommissar Brückner, ein schweigsamer Mann mit grauen Schläfen betrat den Raum.",
        "OG-DE-KOMMA-0066",
        "Schläfen",
        "Schläfen,",
    );
    reports(
        "Der Rhein, ein Fluss mit vielen Nebenarmen fließt durch mehrere Länder.",
        "OG-DE-KOMMA-0066",
        "Nebenarmen",
        "Nebenarmen,",
    );
    still("Eine Hand, ein Arm kam zum Vorschein.", "OG-DE-KOMMA-0066");
    still(
        "Ein Schrei, ein Knall zerriss die Stille.",
        "OG-DE-KOMMA-0066",
    );
    still(
        "Doktor Wiebelt, der Gerichtsmediziner von Nebelsund, untersuchte die Leiche.",
        "OG-DE-KOMMA-0066",
    );
}

#[test]
fn p3_vokativ_0067() {
    reports(
        "„Klaus kommst du mit ins Kino?“, fragte Hanna.",
        "OG-DE-KOMMA-0067",
        "Klaus",
        "Klaus,",
    );
    reports(
        "Der Hauptkommissar rief ihr nach: „Frau Maurer warten Sie bitte!“",
        "OG-DE-KOMMA-0067",
        "Maurer",
        "Maurer,",
    );
    reports(
        "Seine Nachricht lautete: „Hi Tessa kannst du mich anrufen?“",
        "OG-DE-KOMMA-0067",
        "Tessa",
        "Tessa,",
    );
    reports(
        "„Hören Sie, Herr Hahn doch mal zu“, sagte Brodersen.",
        "OG-DE-KOMMA-0067",
        "Hahn",
        "Hahn,",
    );
    still("Klaus kommt mit ins Kino.", "OG-DE-KOMMA-0067");
    still(
        "„Klaus, kommst du mit ins Kino?“, fragte Hanna.",
        "OG-DE-KOMMA-0067",
    );
    still("Sie rief: „Kommen Sie, Herr Hahn!“", "OG-DE-KOMMA-0067");
}

#[test]
fn p3_semikolon_0068() {
    reports(
        "„Er hat gestanden; dass er dort war“, sagte Lenzen.",
        "OG-DE-KOMMA-0068",
        ";",
        ",",
    );
    reports(
        "Er wartete am Bahnhof; bis der letzte Zug einfuhr.",
        "OG-DE-KOMMA-0068",
        ";",
        ",",
    );
    reports(
        "Lindqvist sah die Zeugin an; die am ganzen Körper zitterte.",
        "OG-DE-KOMMA-0068",
        ";",
        ",",
    );
    reports(
        "„Wir müssen los; ist es wirklich schon so spät?“, fragte Kelgrim.",
        "OG-DE-KOMMA-0068",
        "los; ist",
        "los. Ist",
    );
    still("Er kam; sie ging.", "OG-DE-KOMMA-0068");
    still(
        "Wir müssen los; wenn wir den ersten Bus erwischen wollen, dann ist es jetzt Zeit.",
        "OG-DE-KOMMA-0068",
    );
    still(
        "Zum Frühstück gab es Brot, Butter und Honig; Eier, Speck; Tee, Kaffee und Saft.",
        "OG-DE-KOMMA-0068",
    );
}

#[test]
fn p3_satzende_0069() {
    reports(
        "Der Wind legte sich Dann wurde es still über Frostmoor.",
        "OG-DE-KOMMA-0069",
        "sich",
        "sich.",
    );
    reports(
        "Die Tür stand offen Niemand war im Haus.",
        "OG-DE-KOMMA-0069",
        "offen",
        "offen.",
    );
    reports(
        "Die Kerze erlosch Plötzlich war es dunkel im Keller.",
        "OG-DE-KOMMA-0069",
        "erlosch",
        "erlosch.",
    );
    still(
        "Lieber Klaus, hoffentlich hast Du Dich gut erholt.",
        "OG-DE-KOMMA-0069",
    );
    still("Wir bitten Sie um Ihre Geduld.", "OG-DE-KOMMA-0069");
    still(
        "Hanna schrieb Notizen für das Kapitel Der lange Weg.",
        "OG-DE-KOMMA-0069",
    );
    still(
        "Er sah Anna Meyer zu, als sie die Pflanzen goss.",
        "OG-DE-KOMMA-0069",
    );
}

#[test]
fn p3_satzende_0069_document_context_old_spelling() {
    // The section itself carries no old form; the document (set_document_evidence) does: the rule stays silent there as in the whole text (DETERMINISMUS).
    let satz = "Der Wind legte sich Dann wurde es still über Frostmoor.";
    reports(satz, "OG-DE-KOMMA-0069", "sich", "sich.");
    crate::rules::document::set_document_evidence(Some(
        crate::rules::document::Evidence::from_text("Er sagte, daß er es muß, weil er es wußte."),
    ));
    still(satz, "OG-DE-KOMMA-0069");
    crate::rules::document::set_document_evidence(None);
    reports(satz, "OG-DE-KOMMA-0069", "sich", "sich.");
}

#[test]
fn p3_entscheidungsfrage_0070() {
    reports(
        "Haben Sie bereits ein Abo bei uns. Dann loggen Sie sich hier ein.",
        "OG-DE-KOMMA-0070",
        ".",
        "?",
    );
    reports(
        "„Hast du den Brief gelesen.“ Ole nickte stumm.",
        "OG-DE-KOMMA-0070",
        ".",
        "?",
    );
    reports(
        "Hatte jemand die Tore offen gelassen. Die Wachen schwiegen.",
        "OG-DE-KOMMA-0070",
        ".",
        "?",
    );
    still("Ist der Weg frei, gehen wir los.", "OG-DE-KOMMA-0070");
    still("Ist der Weg frei gehen wir los.", "OG-DE-KOMMA-0070");
    still("Hab ich dir doch gesagt.", "OG-DE-KOMMA-0070");
    still("Haben Sie Geduld.", "OG-DE-KOMMA-0070");
    still("Wäre ich doch nur früher gekommen.", "OG-DE-KOMMA-0070");
    still("Kommst du heute, koche ich dir was.", "OG-DE-KOMMA-0070");
    still(
        "„Wenn Tag und Nacht enden wollen... wird der Hof uns einen.“",
        "OG-DE-KOMMA-0070",
    );
    still(
        "„Kann man nicht wissen. Vieles bleibt verborgen.“",
        "OG-DE-KOMMA-0070",
    );
    still(
        "„Kannst du auch nicht. Später sehen wir weiter.“",
        "OG-DE-KOMMA-0070",
    );
}

/// Messhilfe: P3_PROBE=<Datei mit einem Satz je Zeile> cargo test --lib probe_p3 -- --ignored --nocapture
#[test]
#[ignore]
fn sample_p3() {
    let Ok(file) = std::env::var("P3_PROBE") else {
        return;
    };
    let lex = lexikon();
    let content = std::fs::read_to_string(file).expect("Probe-Datei");
    for z in content.lines().filter(|z| !z.trim().is_empty()) {
        println!("{z}");
        for (id, k, m, v) in alle_with(&lex, z) {
            if id.starts_with("DB-") {
                continue;
            }
            println!(
                "    {} {:?} {:?} -> {:?}",
                id.replace("OG-DE-", ""),
                k,
                m,
                v
            );
        }
    }
}

/// Messhilfe: P3_TAGS=<Datei mit Wörtern, durch Leerzeichen getrennt> cargo test --lib tags_p3 -- --ignored --nocapture
#[test]
#[ignore]
fn tags_p3() {
    use crate::contract::Lexicon;
    let Ok(datei) = std::env::var("P3_TAGS") else {
        return;
    };
    let lex = lexikon();
    let inhalt = std::fs::read_to_string(datei).expect("Datei");
    for w in inhalt.split_whitespace() {
        let a = lex.analyze(w, false, Region::De);
        let t: Vec<String> = a.candidates.iter().map(|c| c.tag.to_string()).collect();
        println!("{w}: flags={} {}", a.flags, t.join(" "));
    }
}

// Package GENRE (Sonnet 5.5, 2026-10-28): question word after a colon is no vocative (KOMMA-0067), chat style and consistent lower case writing
// (ORTHO-0001, GROSS-0005), noun phrase after "den" (KONTEXT-0005), würde with a finite verb (VERB-0072), agreement across a prepositional group
// (KONGRUENZ-0025), infinitive before "ist" at the end of a subordinate clause (VERB-0040). All sentences are synthetic.
#[test]
fn genre_question_word_is_no_vocative() {
    still(
        "Frage: Wann haben Sie das Opfer zuletzt gesehen? Antwort: Am Dienstag.",
        "OG-DE-KOMMA-0067",
    );
    still(
        "Frage: Warum haben Sie das getan? Antwort: Aus Angst.",
        "OG-DE-KOMMA-0067",
    );
    reports(
        "„Klaus kommst du mit ins Kino?“, fragte Hanna.",
        "OG-DE-KOMMA-0067",
        "Klaus",
        "Klaus,",
    );
}

#[test]
fn genre_lowercase_style() {
    // Chat word, emoticon and consistent lower case writing inside a quotation: no finding.
    still("„lol, du bist unmöglich.“", "OG-DE-ORTHO-0001");
    still("„lol, du bist unmöglich.“", "OG-DE-GROSS-0005");
    // CODE-STANDARD D: chat lines come from the caller (rules/chat.rs; the JavaScript speller decides). Without spans an emoticon at the end of a
    // quotation with one lower case sentence start is no exemption any more; with the line handed over as chat line it is.
    reports(
        "„schick mir die Adresse, dann komm ich vorbei :)“",
        "OG-DE-ORTHO-0001",
        "schick",
        "Schick",
    );
    let chat_line = "Wir gingen nach Hause. dann kam der Regen.";
    crate::rules::chat::set(vec![(0, chat_line.len() as u32)]);
    still(chat_line, "OG-DE-ORTHO-0001");
    crate::rules::chat::set(Vec::new());
    reports(chat_line, "OG-DE-ORTHO-0001", "dann", "Dann");
    still(
        "Sie schrieb: „wo bist du? ich warte schon vor dem Kino“",
        "OG-DE-ORTHO-0001",
    );
    // A single lower case sentence start in otherwise normal writing stays a finding.
    reports(
        "Wir gingen nach Hause. dann kam der Regen.",
        "OG-DE-ORTHO-0001",
        "dann",
        "Dann",
    );
    reports(
        "Sie schrieb: „Wo bist du? ich warte schon vor dem Kino“",
        "OG-DE-ORTHO-0001",
        "ich",
        "Ich",
    );
}

#[test]
fn genre_the_instead_of_because_noun_phrase() {
    reports(
        "Sie blieb stehen und sagte nichts, den ihr Herz schlug zu laut.",
        "OG-DE-KONTEXT-0005",
        "den",
        "denn",
    );
    still(
        "Das ist der Mann, den ihr Vater gestern in der Stadt gesehen hat.",
        "OG-DE-KONTEXT-0005",
    );
    still(
        "Das war der Hund, den der Nachbar gefunden hatte.",
        "OG-DE-KONTEXT-0005",
    );
}

#[test]
fn genre_wuerde_with_finite_verb() {
    reports(
        "Es war, als würde es ihn ruft.",
        "OG-DE-VERB-0072",
        "würde es ihn ruft",
        "würde es ihn rufen",
    );
    still("Es war, als würde es ihn rufen.", "OG-DE-VERB-0072");
    still("Er sagte, dass er kommen würde.", "OG-DE-VERB-0072");
}

#[test]
fn genre_agreement_across_prepositional_group() {
    reports(
        "Die Männer waren weg, als wir an der Tür klingelte.",
        "OG-DE-KONGRUENZ-0025",
        "klingelte",
        "klingelten",
    );
    still(
        "Die Männer waren weg, als wir an der Tür klingelten.",
        "OG-DE-KONGRUENZ-0025",
    );
    still(
        "Die Männer waren weg, als er an der Tür klingelte.",
        "OG-DE-KONGRUENZ-0025",
    );
}

#[test]
fn genre_infinitive_before_sein_at_clause_end() {
    reports(
        "Der Zeuge hat den Wagen gesehen, der um die Ecke fahren ist.",
        "OG-DE-VERB-0040",
        "fahren",
        "gefahren",
    );
    still(
        "Der Zeuge hat den Wagen gesehen, der um die Ecke gefahren ist.",
        "OG-DE-VERB-0040",
    );
    still("Sie wusste nicht, was zu tun ist.", "OG-DE-VERB-0040");
    still("Er sagte, dass er kommen wird.", "OG-DE-VERB-0040");
}
