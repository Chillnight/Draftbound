// W7-GrammatikEngine Paket 15 (K104): Doppelbegleiter (OG-DE-KONGRUENZ-0009) gegen freie Relativsätze mit ihr/euer.
// Negativfälle prüfen ausdrücklich, dass keine KONGRUENZ-0009-Meldung und keine Ersetzung „Ihr…/Euer…“ entsteht (nicht nur „irgendein
// Treffer fehlt“). Positivfälle (V2 ohne Verbletzt-Nebensatz) behalten Befund und Ersetzung. Lexikon wie in p13_tests.rs; Sätze generisch.
use crate::contract::{Kind, RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{EPOCHE_MODERN, RULES};

const ID: &str = "OG-DE-KONGRUENZ-0009";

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

fn is_possessiv_replacement(wert: &str) -> bool {
    let klein = wert.to_lowercase();
    wert.chars().next().is_some_and(char::is_uppercase)
        && (klein.starts_with("ihr") || klein.starts_with("eu"))
}

/// Kein KONGRUENZ-0009-Befund und kein Ersetzungsvorschlag „Ihr…/Euer…“ eines beliebigen Befunds.
fn muss_silent_sein(lex: &CoreLexicon, text: &str) -> Option<String> {
    for f in alle(lex, text) {
        let id = RULES.get(f.rule as usize).map_or("", |r| r.id);
        if id == ID {
            return Some(format!("unerwartete Meldung: {text}"));
        }
        for r in &f.replacements {
            if is_possessiv_replacement(&r.value) {
                return Some(format!(
                    "unerwartete Ersetzung {:?} ({id}): {text}",
                    r.value
                ));
            }
        }
    }
    None
}

/// Genau ein Fehlerbefund der Regel mit dem erwarteten ersten Vorschlag.
fn muss_melden(lex: &CoreLexicon, text: &str, replacement: &str) -> Option<String> {
    let b: Vec<_> = alle(lex, text)
        .into_iter()
        .filter(|f| RULES.get(f.rule as usize).is_some_and(|r| r.id == ID))
        .collect();
    if b.len() != 1
        || b[0].kind != Kind::Error
        || b[0].replacements.first().map(|r| r.value.as_str()) != Some(replacement)
    {
        return Some(format!(
            "Befund fehlt oder falsch ({} Treffer): {text}",
            b.len()
        ));
    }
    None
}

/// Freie Relativsätze und Relativ-Satzgefüge mit ihr-/euer-Formen: mindestens 40 Negativfälle.
const NEGATIV: &[&str] = &[
    // Muster 1: Verbletzt vor Komma, danach finites Verb (alle ihr-/euer-Flexionen, alle Begleiterformen, Singular und Plural)
    "Die ihr Geld verlor, ging zur Bank.",
    "Der euer Haus betritt, braucht Mut.",
    "Die ihr Haus verloren haben, gingen fort.",
    "Der ihre Mutter pflegt, hat wenig Zeit.",
    "Die ihre Kinder liebt, sorgt sich oft.",
    "Die ihren Sohn verlor, weinte lange.",
    "Der ihrem Vater half, wurde belohnt.",
    "Dem ihr Vater half, wurde belohnt.",
    "Den ihr Vater lobte, freute sich.",
    "Die ihrer Mutter half, ging fort.",
    "Die ihres Bruders gedachte, weinte.",
    "Die eure Briefe las, lachte laut.",
    "Die eure Häuser verloren, gingen fort.",
    "Der euren Vater kannte, schwieg.",
    "Der eurem Freund half, wurde belohnt.",
    "Die eurer Mutter half, ging fort.",
    "Der eures Bruders gedachte, schwieg.",
    "Die ihr Geld verlieren, werden arm.",
    "Der ihr Leben rettet, wird belohnt.",
    "Die ihr Ziel erreichten, feierten.",
    "Die ihre Katze fütterte, lächelte.",
    "Der ihr Vater half, wurde belohnt.",
    // Verbletzt-Gruppe (Partizip/Infinitiv + Hilfs-/Modalverb) vor dem Komma: jede Satzfortsetzung genügt (auch Koordination)
    "Die ihre Scheu nicht abgelegt ist, aber sie gemeistert hat.",
    "Die ihr Haus verloren haben, und niemand half.",
    "Der euer Haus betreten haben will, aber keinen Schlüssel besitzt.",
    "Die ihre Ruhe nicht gefunden ist, sondern sie nur verschoben hat.",
    // Resumptives d-Pronomen im Hauptsatz
    "Die ihr Geld verlor, die ging zur Bank.",
    "Der euer Haus betritt, dem droht Gefahr.",
    // Gedankenstrich statt Komma
    "Die ihr Geld verlor – ging zur Bank.",
    "Der euer Haus betritt – braucht Mut.",
    "Die ihr Geld verlor — ging zur Bank.",
    // Muster 2: ohne Komma (Lernertext), zwei finite Verben ohne Satzgrenze
    "Die ihr Geld verlor ging zur Bank.",
    "Der euer Haus betritt braucht Mut.",
    "Die ihr Haus verloren haben gingen fort.",
    "Die ihre Kinder liebt sorgt sich oft.",
    // Muster 3: ihr als Personalpronomen
    "Die ihr hier wartet, kommt herein.",
    "Die ihr hier seid, hört zu.",
    "Die ihr nicht schlaft, hört zu.",
    "Die ihr gestern kamt, wart tapfer.",
    "Die ihr noch lebt, habt Glück.",
    "Die ihr kommt, seid willkommen.",
    "Die ihr alle wartet, seid tapfer.",
    "Ihr, die ihr hier seid, hört zu.",
    // Redeanfang (Anführungszeichen, nach Doppelpunkt)
    "„Die ihr Geld verlor, ging zur Bank.“",
    "„Der euer Haus betritt, braucht Mut.“",
    "„Die ihr hier wartet, kommt herein.“",
    "„Die ihr Haus verloren haben, gingen fort.“",
    "„Die ihr Geld verlor“, sagte er, „ging zur Bank.“",
    "Es regnete. „Die ihr Geld verlor, ging zur Bank.“",
    "Es regnete. Der euer Haus betritt, braucht Mut.",
    "Er sagte: „Die ihr Geld verlor, ging zur Bank.“",
    "Sie flüsterte: Der euer Haus betritt, braucht Mut.",
    "Er rief: „Der ihr Leben rettet, wird belohnt!“",
    // Dieselbe Struktur mit anderen Begleitern (Relativlesart unabhängig vom zweiten Begleiter)
    "Der mein Haus betritt, braucht Mut.",
    "Die sein Geld verlor, ging zur Bank.",
    "Der unser Haus betritt, braucht Mut.",
    "Die dieser Frau half, ging fort.",
];

#[test]
fn p15_freie_relativsaetze_mit_ihr_euer_bleiben_still() {
    assert!(NEGATIV.len() >= 40);
    let lex = lexikon();
    let missing: Vec<String> = NEGATIV
        .iter()
        .filter_map(|s| muss_silent_sein(&lex, s))
        .collect();
    assert!(
        missing.is_empty(),
        "{} von {} Negativfällen: {:#?}",
        missing.len(),
        NEGATIV.len(),
        missing
    );
}

/// Eindeutige Doppelbegleiter ohne Verbletzt-Nebensatz: Befund und Ersetzung wie bisher (mindestens 20 Positivfälle).
const POSITIV: &[(&str, &str)] = &[
    ("Die ihr Finger ruhte auf dem Tisch.", "Ihr"),
    ("Der euer Hund bellte laut.", "Euer"),
    ("Das ihr Kleid war rot.", "Ihr"),
    ("Die ihre Mutter ging nach Hause.", "Ihre"),
    ("Der ihr Vater kam spät.", "Ihr"),
    ("Die eure Schwester lachte.", "Eure"),
    ("Das eure Haus brannte.", "Eure"),
    ("Die ihre Hand zitterte.", "Ihre"),
    ("Die ihre Augen glänzten.", "Ihre"),
    ("Das ihr Kind schlief.", "Ihr"),
    ("Der euer Bruder lachte.", "Euer"),
    ("Die euer Mutter wartete.", "Euer"),
    ("Das euer Auto stand dort.", "Euer"),
    ("Der ihr Blick fiel auf das Bild.", "Ihr"),
    ("Das ihre Haar glänzte im Licht.", "Ihre"),
    ("„Die ihr Finger ruhte auf dem Tisch.“", "Ihr"),
    ("„Der euer Hund bellte laut.“", "Euer"),
    ("Es regnete. „Das ihr Kleid war rot.“", "Ihr"),
    ("Der mein Freund kam.", "Mein"),
    ("Die sein Hand zitterte.", "Sein"),
    ("Das unser Haus brannte.", "Unser"),
    ("Das dein Kind schlief.", "Dein"),
    // Verb vor dem Komma, aber das Folgende ist kein Relativsatz-Hauptsatz (Koordination, Nebensatz, Satzende)
    (
        "Die ihr Finger ruhte auf dem Tisch, und niemand sprach.",
        "Ihr",
    ),
    ("Der euer Hund bellte laut, weil er Hunger hatte.", "Euer"),
    ("Der mein Freund kam, und ich ging.", "Mein"),
    ("Der euer Hund wird bellen.", "Euer"),
    ("Die ihr Mutter ist gegangen.", "Ihr"),
    // Wörter mit Verb- und Nicht-Verb-Lesart (eine = Artikel und einen) erzeugen keine Relativlesart
    (
        "„Der dein Bruder hat eine Sitzung des Ausschusses einberufen.“",
        "Dein",
    ),
    ("Der euer Hund hat eine Katze gejagt.", "Euer"),
    ("Der mein Freund hat einen Brief geschrieben.", "Mein"),
];

#[test]
fn p15_eindeutige_doppelbegleiter_bleiben_befunde() {
    assert!(POSITIV.len() >= 20);
    let lex = lexikon();
    let fehl: Vec<String> = POSITIV
        .iter()
        .filter_map(|(satz, ersatz)| muss_melden(&lex, satz, ersatz))
        .collect();
    assert!(
        fehl.is_empty(),
        "{} von {} Positivfällen: {:#?}",
        fehl.len(),
        POSITIV.len(),
        fehl
    );
}

#[test]
fn p15_possessivdativ_und_relativpronomen_im_satz_unveraendert() {
    let lex = lexikon();
    // Possessivdativ in der Rede: kein Befund (Ausnahme erhalten).
    assert_eq!(muss_silent_sein(&lex, "„Dem sein Auto war kaputt.“"), None);
    // Relativpronomen nach Bezugsnomen: kein Befund.
    assert_eq!(
        muss_silent_sein(&lex, "Das ist der Mann, den meine Mutter liebt."),
        None
    );
    assert_eq!(
        muss_silent_sein(&lex, "Sie sah die Frau, die ihr Geld verloren hatte."),
        None
    );
}
