// Paket P1 RED (RK24): Regressionstests der Regeln aus direkter Rede und Anrede (Fehlerfälle und Gegenfälle).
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
fn alle(text: &str) -> Vec<(&'static str, Kind, String, String)> {
    let lex = lexikon();
    let maske: u64 = (1..=6)
        .filter_map(|n| rule_index(&format!("DB-DE-COMMA-000{n}")))
        .fold(0u64, |m, i| m | (1u64 << i));
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, maske);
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

fn reports(text: &str, id: &str, marked: &str, suggestion: &str) {
    let b = alle(text);
    assert!(
        b.iter()
            .any(|(i, k, m, v)| *i == id && *k == Kind::Error && m == marked && v == suggestion),
        "{text}: {id} auf {marked:?} -> {suggestion:?} erwartet, gefunden {b:?}"
    );
}

fn hinweis(text: &str, id: &str, markiert: &str, vorschlag: &str) {
    let b = alle(text);
    assert!(
        b.iter()
            .any(|(i, k, m, v)| *i == id && *k == Kind::Hint && m == markiert && v == vorschlag),
        "{text}: Hinweis {id} auf {markiert:?} -> {vorschlag:?} erwartet, gefunden {b:?}"
    );
    assert!(
        b.iter()
            .all(|(i, k, _, _)| !(*i == id && *k == Kind::Error)),
        "{text}: kein Fehler von {id} erwartet, gefunden {b:?}"
    );
}

fn silent(text: &str, id: &str) {
    let b = alle(text);
    assert!(
        b.iter().all(|(i, _, _, _)| *i != id),
        "{text}: keine Meldung von {id} erwartet, gefunden {b:?}"
    );
}

#[test]
fn p1_regeltabelle_und_versionen() {
    let new = [
        "OG-DE-KOMMA-0050",
        "OG-DE-KOMMA-0051",
        "OG-DE-GROSS-0006",
        "OG-DE-KONTEXT-0056",
        "OG-DE-KONTEXT-0057",
    ];
    let mut indices: Vec<u16> = new
        .iter()
        .map(|id| rule_index(id).unwrap_or_else(|| panic!("{id} fehlt in der Tabelle")))
        .collect();
    indices.sort_unstable();
    assert_eq!(indices, (373..378).collect::<Vec<u16>>(), "append-only: die fünf P1-Regeln stehen lückenlos hinter den drei P6-Regeln ZEICHEN-0046 bis -0048 (Index 370 bis 372)");
    for id in new {
        assert_eq!(
            RULES[rule_index(id).unwrap_or(0) as usize].version,
            1,
            "{id}"
        );
    }
    // Geänderte Regeln: Version + 1.
    assert_eq!(
        RULES[rule_index("OG-DE-ORTHO-0001").unwrap_or(0) as usize].version,
        9
    ); // FEHLALARM-RK24N: version 8 (consistent lower case utterance, abbreviations); F4: version 9 (noun of the abbreviation list)
    assert_eq!(
        RULES[rule_index("OG-DE-ZEICHEN-0035").unwrap_or(0) as usize].version,
        2
    );
    assert_eq!(
        RULES[rule_index("OG-DE-ZEICHEN-0006").unwrap_or(0) as usize].version,
        2
    );
    assert_eq!(RULES.len(), 472); // QG2 hängt ZEICHEN-0049, QG3 ORTHO-0093, QG4 KOMMA-0097 an
}

#[test]
fn p1_e025_doppelpunkt_vor_rede_mit_zwischenwoertern() {
    reports(
        "Sie sagte „Ich komme gleich wieder.“",
        "OG-DE-ZEICHEN-0035",
        "",
        ":",
    );
    reports(
        "Brückner sah in die Runde und fragte laut „Wer hat das Fenster geöffnet?“",
        "OG-DE-ZEICHEN-0035",
        "",
        ":",
    );
    reports(
        "Vor der Presse erklärte der Minister „Wir werden die Steuern nicht erhöhen.“",
        "OG-DE-ZEICHEN-0035",
        "",
        ":",
    );
    reports(
        "Die Kommissarin sagte ihm leise „Wir müssen jetzt gehen.“",
        "OG-DE-ZEICHEN-0035",
        "",
        ":",
    );
    for s in [
        "Er brummte: „Hab ich dir doch gesagt, ne.“",
        "Er nannte es „Heimat“ und lachte bitter.",
        "Der Autor erklärte den Begriff „Kulturlandschaft im Wandel“ ausführlich.",
        "Sie sagte dem Chef, was sie von dem Plan „Neustart des Landes“ hält.",
        "Er fragte sich selbst „warum“.",
        "Sie rief den Hund „Bello“.",
        // Gegenfälle aus der Romanmessung (RK24 P1): Anführung als Teil einer Nominalgruppe, Laut, Zitatwort ohne Satz.
        "Und aus dem Himmel rief ein Adler sein „Pülüf – pülüf!“ in die Weite.",
        "Die Landsknechte riefen ein tausendstimmiges „Vivat Ulericus!“ und lachten.",
        "Sie brüllte in schrecklichen Tönen „U–u–u!“ in die Nacht.",
        "Was nützt mein „es sollte nicht“ und „es sollte“ noch?",
        "Sie versprach „ganz g’wiß“, recht bald wiederzukommen.",
    ] {
        silent(s, "OG-DE-ZEICHEN-0035");
    }
}

#[test]
fn p1_e027_fragezeichen_der_rede() {
    reports("„Kommst du mit“, fragte Lena.", "OG-DE-KOMMA-0050", "", "?");
    reports(
        "„Wann kommt der nächste Zug“, fragte ein Reisender die Mitarbeiterin am Schalter.",
        "OG-DE-KOMMA-0050",
        "",
        "?",
    );
    reports(
        "„Hast du den Brief gesehen“, erkundigte sich der Kommissar.",
        "OG-DE-KOMMA-0050",
        "",
        "?",
    );
    reports(
        "Brückner trat näher. „Wer hat das Fenster geöffnet“?, fragte er scharf.",
        "OG-DE-KOMMA-0050",
        "“?",
        "?“",
    );
    reports(
        "„Raus hier“!, rief der Wächter.",
        "OG-DE-KOMMA-0050",
        "“!",
        "!“",
    );
    for s in [
        "„Wer öffnet das Tor von Hadrevik?“, rief Draghor.",
        "„Kommste heut oder was?“, fragte Jo.",
        "Glaubst du wirklich, er sagt: „Ich komme morgen“?",
        "„Wo bist du“, fragte sie, „und warum hast du nichts gesagt?“",
        "„Ich komme gleich“, sagte Lena.",
        "Warum nennst du ihn „Chef“?",
        "„Kommst du mit?“, fragte Lena.",
        // Ältere Schreibung (daß, mußte; mindestens zwei Altformen, drei Vorkommen): Fragen der Rede ohne Fragezeichen vor dem Komma sind dort üblich.
        "Es war klar, daß er kam und daß er mußte. „Was willst du“, fragte Georg unwillig.",
    ] {
        silent(s, "OG-DE-KOMMA-0050");
    }
}

#[test]
fn p1_t002_anfuehrungspaar_uneinheitlich() {
    hinweis(
        "Der Sprecher erklärte: »Die Lage ist ernst“, und kündigte Maßnahmen an.",
        "OG-DE-KOMMA-0051",
        "“",
        "«",
    );
    hinweis(
        "»Es reicht”, sagte Anna und ging hinaus.",
        "OG-DE-KOMMA-0051",
        "”",
        "«",
    );
    for s in [
        "»Es reicht«, sagte Anna und ging hinaus.",
        "„Es reicht“, sagte Anna und ging hinaus.",
        "„Er sagte »hallo« zu mir“, meinte sie.",
        "Die Rubrik » Tipps « steht links.",
    ] {
        silent(s, "OG-DE-KOMMA-0051");
    }
}

#[test]
fn p1_d001_x003_satzanfang_nach_zitat_und_kurzem_wort() {
    reports(
        "„Ich war nicht dort!“ „doch, Sie waren dort“, sagte Brodersen.",
        "OG-DE-ORTHO-0001",
        "doch",
        "Doch",
    );
    reports(
        "„Wer war das?“ „keiner von uns beiden hier“, sagte Tessa.",
        "OG-DE-ORTHO-0001",
        "keiner",
        "Keiner",
    );
    reports(
        "Er schrieb: „Ok. ich komme gleich.“",
        "OG-DE-ORTHO-0001",
        "ich",
        "Ich",
    );
    reports(
        "Das Gespräch war kurz. ich verließ den Raum.",
        "OG-DE-ORTHO-0001",
        "ich",
        "Ich",
    );
    for s in [
        "„Warte“, sagte Yrsa, „bis die Glocke läutet.“",
        "„Warte!“, sagte Yrsa, „bis die Glocke läutet.“",
        "„Ich war nicht dort!“, sagte er, „ich schwöre es.“",
        "Er kaufte Zelte, Proviant etc. und eine Karte.",
        "„… ich weiß es nicht mehr“, sagte Hanna.",
        "„Nein“, sagte Tessa, „ich war es nicht.“",
    ] {
        silent(s, "OG-DE-ORTHO-0001");
    }
}

#[test]
fn p1_e029_doppelpunkt_ganzsatz_hinweis() {
    hinweis(
        "Sie wusste es: niemand würde ihnen helfen.",
        "OG-DE-ZEICHEN-0006",
        "niemand",
        "Niemand",
    );
    hinweis(
        "„Ich sage dir eins: du wirst es bereuen“, murmelte Tom.",
        "OG-DE-ZEICHEN-0006",
        "du",
        "Du",
    );
    hinweis(
        "Die Regel lautet: man darf das Formular nur einmal einreichen.",
        "OG-DE-ZEICHEN-0006",
        "man",
        "Man",
    );
    hinweis(
        "Eines war klar: das würde ihn umbringen.",
        "OG-DE-ZEICHEN-0006",
        "das",
        "Das",
    );
    hinweis(
        "Es gab nur eine Erklärung: das Haus lebte.",
        "OG-DE-ZEICHEN-0006",
        "das",
        "Das",
    );
    hinweis(
        "Er wußte, daß es so war: er hatte alles verloren.",
        "OG-DE-ZEICHEN-0006",
        "er",
        "Er",
    );
    for s in [
        "Der Plan war einfach: erst nach Nebelsund reiten, dann den Pass sperren.",
        "„Eins sag ich dir: Du kriegst keinen Cent“, sagte Onkel Jo.",
        "Wir hatten alles dabei: einen Hut, einen Stock, einen Regenschirm.",
        "Zutaten: das Mehl, die Butter und der Zucker.",
        "Er sagte nur: „du bleibst“.",
        // Ältere Schreibung (daß, wußte, mußte): in den neuen Pfaden (Version 2) schweigt die Regel; der alte Pfad (er, sie, es …) meldet unverändert.
        "Er wußte, daß es so war und daß er mußte: niemand hatte etwas getan.",
        "Er wußte, daß es so war und daß er mußte: das Haus lebte.",
    ] {
        silent(s, "OG-DE-ZEICHEN-0006");
    }
}

#[test]
fn p1_d025_sich_gross() {
    reports(
        "„Haben Sie Sich gut erholt?“, fragte Brodersen.",
        "OG-DE-GROSS-0006",
        "Sich",
        "sich",
    );
    reports(
        "„Bitte nehmen Sie Sich Zeit, Mylady Eldareth“, sagte Torvik.",
        "OG-DE-GROSS-0006",
        "Sich",
        "sich",
    );
    reports(
        "Bitte melden Sie Sich bis Freitag bei uns an.",
        "OG-DE-GROSS-0006",
        "Sich",
        "sich",
    );
    reports(
        "Wir freuen uns, dass Sie Sich für unser Angebot entschieden haben.",
        "OG-DE-GROSS-0006",
        "Sich",
        "sich",
    );
    for s in [
        "„Wollt Ihr Euch setzen, Mylady Eldareth?“, fragte Torvik.",
        "Sich zu irren ist menschlich, dachte Wolter.",
        "Frau Maurer erholte sich schnell von dem Schock.",
        "Bitte melden Sie sich bis Freitag bei uns an.",
        "Wie Man Sich Verhält: Ein Ratgeber",
        "Lieber Klaus, hoffentlich hast Du Dich gut erholt.",
    ] {
        silent(s, "OG-DE-GROSS-0006");
    }
}

#[test]
fn p1_d022_d023_anredeform_klein() {
    reports(
        "„Herr Hahn, ist das ihr Mantel?“, fragte Brodersen.",
        "OG-DE-KONTEXT-0056",
        "ihr",
        "Ihr",
    );
    reports(
        "„Können Sie uns bitte ihre Adresse nennen?“, fragte Lenzen.",
        "OG-DE-KONTEXT-0056",
        "ihre",
        "Ihre",
    );
    reports(
        "Sehr geehrte Frau Maurer, vielen Dank für ihre Nachricht vom 3. Mai.",
        "OG-DE-KONTEXT-0056",
        "ihre",
        "Ihre",
    );
    reports(
        "Bitte geben Sie hier ihr Passwort ein.",
        "OG-DE-KONTEXT-0056",
        "ihr",
        "Ihr",
    );
    reports(
        "Wenn Sie ihre Eingaben speichern möchten, tippen Sie auf „Weiter“.",
        "OG-DE-KONTEXT-0056",
        "ihre",
        "Ihre",
    );
    reports(
        "Im Posteingang stand: „Sehr geehrter Herr Hahn, wir bestätigen ihre Buchung.“",
        "OG-DE-KONTEXT-0056",
        "ihre",
        "Ihre",
    );
    reports("Sehr geehrter Herr Okonkwo, wir danken ihnen für Ihre Anfrage und senden Ihnen die Unterlagen zu.", "OG-DE-KONTEXT-0056", "ihnen", "Ihnen");
    reports("Sehr geehrte Frau Berger, wir bedanken uns bei ihnen für Ihr Vertrauen und bitten Sie um Ihre Unterschrift.", "OG-DE-KONTEXT-0056", "ihnen", "Ihnen");
    reports(
        "Auf dem Zettel an der Tür stand: Bitte melden sie sich bis Freitag bei der Pförtnerin.",
        "OG-DE-KONTEXT-0056",
        "sie",
        "Sie",
    );
    reports(
        "„Können sie mir bitte den Weg zum Bahnhof zeigen?“, fragte der Fremde.",
        "OG-DE-KONTEXT-0056",
        "sie",
        "Sie",
    );
    for s in [
        "„Ist das Ihr Schwert, Mylady Eldareth?“, fragte Torvik.",
        "Liebe Eltern, ich danke euch für eure Bilder.",
        "Sie nahm ihren Mantel und ging.",
        "Frau Maurer legte ihren Schlüssel auf den Tisch, und Herr Hahn nahm ihn.",
        "„Frau Pohl hat ihr Handy vergessen, glaube ich“, sagte Hanna.",
        "Die Zwillinge baten Frau Szymanski, die sie erst gestern kennengelernt hatten, ins Haus zu kommen.",
        "Nachdem sie das Haus verlassen hatten, schlossen sie die Tür sorgfältig ab.",
        "„Wissen Se, ich hab Ihnen doch gesagt, dass Se nich kommen solln“, schimpfte die Wirtin.",
        "Sehr geehrte Frau Maurer, Ihre Nachricht ist angekommen, und Herr Hahn bringt ihre Unterlagen.",
        "Dann fordern Sie diese Verwandte bei ihrer Seligkeit auf.",
        // Gegenfall aus MERLIN (RK24 P1): mit „Sie“ als Subjekt meint ein „ihnen“ im selben Abschnitt andere Personen (sonst stünde „sich“).
        "Könnten Sie mit ihnen über mich sprechen?",
        "Ihr Ritter, ich kenne ihre Pläne und sehe ihren Zorn.",
    ] {
        silent(s, "OG-DE-KONTEXT-0056");
    }
}

#[test]
fn p1_g4003_sie_verb_form() {
    reports(
        "„Herr Kommissar, Sie kommt zu spät“, sagte die Sekretärin.",
        "OG-DE-KONTEXT-0057",
        "kommt",
        "kommen",
    );
    reports(
        "Die Schaffnerin sagte: Wenn Sie wollt, helfe ich Ihnen mit dem Koffer.",
        "OG-DE-KONTEXT-0057",
        "wollt",
        "wollen",
    );
    reports(
        "Sehr geehrter Herr Lang, bitte teilen Sie uns mit, ob Sie am Termin teilnimmst.",
        "OG-DE-KONTEXT-0057",
        "teilnimmst",
        "teilnehmen",
    );
    reports(
        "„Herr Doktor, Sie hat uns belogen“, sagte die Kommissarin.",
        "OG-DE-KONTEXT-0057",
        "hat",
        "haben",
    );
    reports(
        "„Mylady, Sie sagt es nicht, aber Sie wisst es“, flüsterte die Zofe.",
        "OG-DE-KONTEXT-0057",
        "wisst",
        "wissen",
    );
    reports(
        "Bitte beachten Sie: Wenn Sie zu spät kommt, verfällt der reservierte Platz.",
        "OG-DE-KONTEXT-0057",
        "kommt",
        "kommen",
    );
    for s in [
        "Der Händler fragte: Meine Dame, wollen Sie die Karte von Isenwald sehen?",
        "„Ham Se Feuer?“, fragte Haas.",
        "Die Nachbarn warten draußen, und sie haben Zeit.",
        "Sie kommt morgen.",
        "„Sie kommt morgen“, sagte er.",
        "Er sagte: Sie kommt nicht.",
        "Herr Kommissar, Sie kommen zu spät.",
        "Wenn Sie wollen, helfe ich Ihnen.",
        // Gegenfälle aus der Romanmessung (RK24 P1): Sie als Objekt oder Partizip, anderes Subjekt, Präposition davor.
        "Aber holen Sie wenigstens nach, was Sie versäumt haben.",
        "Und was war es, was Sie da so bewegte?",
        "Wenn Sie einmal unser Berthold interessiert, bekommen Sie alles.",
        "Denn ohne Sie kann und will ich nicht leben.",
        "Ein Mann wie Sie sollte das wissen.",
        "Ich glaube, dass ich Sie treffe.",
    ] {
        silent(s, "OG-DE-KONTEXT-0057");
    }
}
