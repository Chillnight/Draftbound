// W7-GrammatikEngine GL-K: Rust-Tests des Konsistenzlösers mit echten Tags aus lexical::features (keine Lexik nötig).
// Metamorphe Tests (Einfügen eines Adverbs, Tausch eines Eigennamens gleichen Genus) stehen hier und im Node-Test
// tests/w7-ge-glk-metamorph.test.mjs (NFD-Form).
use super::loeser;
use super::{check_teilsatz, BedKind, Ergebnis, Kasus, Knowledge, Lesart, NoKnowledge, Wort};

/// Wort mit Analysen (Lemma, Tag). Ohne Analysen: inert.
fn word<'a>(form: &'a str, an: &[(&'a str, &'a str)]) -> Wort<'a> {
    Wort {
        start: 0,
        end: 0,
        inert: an.is_empty(),
        lesarten: an
            .iter()
            .map(|(lemma, tag)| Lesart::from_tag(tag, form, lemma))
            .collect(),
    }
}

/// Valenzwissen für die Tests: helfen verlangt das Objekt im Dativ.
struct TestWissen;

impl Knowledge for TestWissen {
    fn belegtes_objekt(&self, lemma: &str) -> Option<Kasus> {
        if lemma == "helfen" {
            Some(Kasus::Dat)
        } else {
            None
        }
    }
}

fn kinds(e: &Ergebnis) -> &'static str {
    match e {
        Ergebnis::Erfuellbar { .. } => "erfuellbar",
        Ergebnis::Unerfuellbar { .. } => "unerfuellbar",
        Ergebnis::Unentschieden => "unentschieden",
    }
}

fn kern_arten(e: &Ergebnis) -> Vec<BedKind> {
    match e {
        Ergebnis::Unerfuellbar { kern, .. } => kern.iter().map(|b| b.kind).collect(),
        _ => Vec::new(),
    }
}

/// „die Frau“: Artikel nur im Dativ, Nomen nur im Nominativ → Kongruenz in der Nominalphrase verletzt.
#[test]
fn np_kasus_widerspruch_ist_unerfuellbar() {
    let words = vec![
        word("die", &[("die", "ART:DEF:DAT:SIN:FEM")]),
        word("Frau", &[("Frau", "SUB:NOM:SIN:FEM")]),
    ];
    let e = check_teilsatz(&words, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    assert!(kern_arten(&e).contains(&BedKind::NpKasus));
}

/// Artikel mit mehreren Lesarten: eine davon passt zum Nomen → erfüllbar, Rest je Wort liefert die passende Lesart.
#[test]
fn np_mit_passender_lesart_ist_erfuellbar() {
    let woerter = vec![
        word(
            "die",
            &[
                ("die", "ART:DEF:DAT:SIN:FEM"),
                ("die", "ART:DEF:NOM:SIN:FEM"),
            ],
        ),
        word("Frau", &[("Frau", "SUB:NOM:SIN:FEM")]),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    match e {
        Ergebnis::Erfuellbar { rest } => assert_eq!(rest[0], vec![1]),
        other => panic!("erwartet erfuellbar, war {other:?}"),
    }
}

/// Präposition „mit“ regiert den Dativ; „den Mann“ ist nur Akkusativ → Rektion verletzt.
#[test]
fn praep_rektion_verletzt_ist_unerfuellbar() {
    let woerter = vec![
        word("mit", &[("mit", "PRP:DAT")]),
        word("den", &[("der", "ART:DEF:AKK:SIN:MAS")]),
        word("Mann", &[("Mann", "SUB:AKK:SIN:MAS")]),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    assert!(kern_arten(&e).contains(&BedKind::PraepRektion));
}

/// Wechselpräposition „in“ mit Akkusativ und Dativ: beide Kasus zulässig, Haus im Dativ → erfüllbar.
#[test]
fn wechselpraeposition_ist_erfuellbar() {
    let woerter = vec![
        word("in", &[("in", "PRP:AKK+DAT")]),
        word("dem", &[("der", "ART:DEF:DAT:SIN:NEU")]),
        word("Haus", &[("Haus", "SUB:DAT:SIN:NEU")]),
    ];
    assert_eq!(kinds(&check_teilsatz(&woerter, &NoKnowledge)), "erfuellbar");
}

/// „Die Frau gehen“: Subjekt Singular, Verb Plural → Subjekt–Finitum verletzt; der Kern enthält genau diese Bedingung.
#[test]
fn subjekt_finitum_numerus_is_unsatisfiable() {
    let woerter = vec![
        word("Die", &[("die", "ART:DEF:NOM:SIN:FEM")]),
        word("Frau", &[("Frau", "SUB:NOM:SIN:FEM")]),
        word(
            "gehen",
            &[("gehen", "VER:3:PLU:PRÄ:SFT"), ("gehen", "VER:INF:NON")],
        ),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    let kern = kern_arten(&e);
    // Der Kern enthält die Kongruenz (Adjazenz) oder die Subjektpflicht; beide melden denselben Befundort.
    assert!(kern.contains(&BedKind::SubjektFinit) || kern.contains(&BedKind::SubjektRequired));
    if let Ergebnis::Unerfuellbar { places: orte, .. } = e {
        assert_eq!(orte, vec![1, 2]);
    }
}

/// „Die Frauen gehen“: passende Numeri → erfüllbar.
#[test]
fn subjekt_finitum_passend_ist_erfuellbar() {
    let woerter = vec![
        word("Die", &[("die", "ART:DEF:NOM:PLU:FEM")]),
        word("Frauen", &[("Frau", "SUB:NOM:PLU:FEM")]),
        word("gehen", &[("gehen", "VER:3:PLU:PRÄ:SFT")]),
    ];
    assert_eq!(kinds(&check_teilsatz(&woerter, &NoKnowledge)), "erfuellbar");
}

/// Pronomen „ich“ mit Verb in der dritten Person → Person verletzt (Person aus der Form).
#[test]
fn pronomen_person_verletzt_ist_unerfuellbar() {
    let woerter = vec![
        word("ich", &[("ich", "PRO:PER:NOM:SIN:ALG")]),
        word("kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
    ];
    assert_eq!(
        kinds(&check_teilsatz(&woerter, &NoKnowledge)),
        "unerfuellbar"
    );
}

/// Belegter Verbeintrag „helfen“ verlangt den Dativ: „den Mann“ ist Akkusativ → Verb–Objekt verletzt.
#[test]
fn belegtes_verb_objekt_verletzt_ist_unerfuellbar() {
    let woerter = vec![
        word("Sie", &[("sie", "PRO:PER:NOM:SIN:FEM")]),
        word("hilft", &[("helfen", "VER:3:SIN:PRÄ:SFT")]),
        word("den", &[("der", "ART:DEF:AKK:SIN:MAS")]),
        word("Mann", &[("Mann", "SUB:AKK:SIN:MAS")]),
    ];
    let e = check_teilsatz(&woerter, &TestWissen);
    assert_eq!(kinds(&e), "unerfuellbar");
    assert!(kern_arten(&e).contains(&BedKind::VerbObjekt));
    // Ohne belegtes Wissen entsteht keine Valenzbedingung.
    assert_eq!(kinds(&check_teilsatz(&woerter, &NoKnowledge)), "erfuellbar");
}

/// Unbekannte (inerte) Wörter tragen keine Bedingung und führen zu keinem Befund.
#[test]
fn inerte_woerter_erzeugen_keine_bedingung() {
    let woerter = vec![
        word("Xyzzy", &[]),
        word("kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
    ];
    assert_eq!(kinds(&check_teilsatz(&woerter, &NoKnowledge)), "erfuellbar");
}

/// Budget erschöpft: keine Aussage (Unentschieden), nie eine Behauptung.
#[test]
fn budget_erschoepft_ist_unentschieden() {
    let woerter = vec![
        word("die", &[("die", "ART:DEF:DAT:SIN:FEM")]),
        word("Frau", &[("Frau", "SUB:NOM:SIN:FEM")]),
    ];
    let (bed, pfl) = crate::konsistenz::struktur::build(&woerter, &NoKnowledge);
    let alle: Vec<usize> = (0..bed.len()).collect();
    assert!(matches!(
        loeser::loese(&woerter, &bed, &pfl, &alle, 0),
        loeser::Stand::Budget
    ));
    assert_eq!(
        loeser::check(&woerter, &bed, &pfl, 0),
        Ergebnis::Unentschieden
    );
}

/// Kern: die unerfüllbare Teilmenge enthält keine unbeteiligte Bedingung (Subjekt–Finitum passt, nur die Kasus-Verletzung bleibt).
#[test]
fn kern_enthaelt_nur_die_widerspruechlichen_bedingungen() {
    let woerter = vec![
        word("Der", &[("der", "ART:DEF:NOM:SIN:MAS")]),
        word("Mann", &[("Mann", "SUB:NOM:SIN:MAS")]),
        word("kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
        word("mit", &[("mit", "PRP:DAT")]),
        word("den", &[("der", "ART:DEF:AKK:SIN:MAS")]),
        word("Mann", &[("Mann", "SUB:AKK:SIN:MAS")]),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    let kern = kern_arten(&e);
    assert!(kern.contains(&BedKind::PraepRektion));
    assert!(
        !kern.contains(&BedKind::SubjektFinit),
        "Subjekt–Finitum ist erfüllt und gehört nicht in den Kern"
    );
}

/// Metamorph: ein Adverb zwischen Subjekt und Verb ändert das Ergebnis nicht.
#[test]
fn metamorph_adverb_einfuegen_aendert_nichts() {
    let base = vec![
        word("Die", &[("die", "ART:DEF:NOM:SIN:FEM")]),
        word("Frau", &[("Frau", "SUB:NOM:SIN:FEM")]),
        word("gehen", &[("gehen", "VER:3:PLU:PRÄ:SFT")]),
    ];
    let with_adverb = vec![
        word("Die", &[("die", "ART:DEF:NOM:SIN:FEM")]),
        word("Frau", &[("Frau", "SUB:NOM:SIN:FEM")]),
        word("heute", &[("heute", "ADV:TMP")]),
        word("gehen", &[("gehen", "VER:3:PLU:PRÄ:SFT")]),
    ];
    assert_eq!(
        kinds(&check_teilsatz(&base, &NoKnowledge)),
        kinds(&check_teilsatz(&with_adverb, &NoKnowledge))
    );
    assert_eq!(
        kinds(&check_teilsatz(&with_adverb, &NoKnowledge)),
        "unerfuellbar"
    );
}

/// Metamorph: Tausch eines Eigennamens gegen einen anderen gleichen Genus (Anna → Maria) ändert das Ergebnis nicht.
#[test]
fn metamorph_eigenname_tausch_gleicher_genus() {
    let anna = vec![
        word("Anna", &[("Anna", "EIG:NOM:SIN:FEM")]),
        word("kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
    ];
    let maria = vec![
        word("Maria", &[("Maria", "EIG:NOM:SIN:FEM")]),
        word("kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
    ];
    assert_eq!(
        kinds(&check_teilsatz(&anna, &NoKnowledge)),
        kinds(&check_teilsatz(&maria, &NoKnowledge))
    );
    assert_eq!(kinds(&check_teilsatz(&maria, &NoKnowledge)), "erfuellbar");
}

/// Ein Subjekt je Teilsatz: zwei unmittelbar benachbarte, rein nominativische Glieder ohne Verbindung sind unmöglich.
#[test]
fn zwei_nominativglieder_nebeneinander_sind_unerfuellbar() {
    let woerter = vec![
        word("Er", &[("er", "PRO:PER:NOM:SIN:MAS")]),
        word("sie", &[("sie", "PRO:PER:NOM:SIN:FEM")]),
        word("kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    assert!(kern_arten(&e).contains(&BedKind::ASubjekt));
}

/// Lexikon-Lesarten (echte Tags) für „Er hilft den Mann.“: „den“ als Artikel nur Akkusativ oder Dativ-Plural, „Mann“ im
/// Dativ nur Singular. Das belegte Verb „helfen“ verlangt den Dativ: Die Phrase kann nicht erfüllt werden, auch nicht
/// über die pronominale Lesart von „den“ (sie ist keine Nominalkette).
#[test]
fn er_hilft_den_mann_mit_echten_lesarten_ist_unerfuellbar() {
    let woerter = vec![
        word("er", &[("er", "PRO:PER:NOM:SIN:MAS")]),
        word("hilft", &[("helfen", "VER:3:SIN:PRÄ:NON")]),
        word(
            "den",
            &[
                ("der", "ART:DEF:AKK:SIN:MAS"),
                ("der", "ART:DEF:DAT:PLU:FEM"),
                ("der", "ART:DEF:DAT:PLU:MAS"),
                ("der", "ART:DEF:DAT:PLU:NEU"),
                ("der", "PRO:DEM:AKK:SIN:MAS"),
                ("der", "PRO:PER:AKK:SIN:MAS"),
            ],
        ),
        word(
            "Mann",
            &[
                ("Mann", "SUB:AKK:SIN:MAS"),
                ("Mann", "SUB:DAT:SIN:MAS"),
                ("Mann", "SUB:NOM:SIN:MAS"),
            ],
        ),
    ];
    let e = check_teilsatz(&woerter, &TestWissen);
    assert_eq!(kinds(&e), "unerfuellbar");
    let kern = kern_arten(&e);
    assert!(kern.contains(&BedKind::VerbObjekt));
    assert!(kern.contains(&BedKind::NpNumerus) || kern.contains(&BedKind::NpKasus));
}

/// „du hättet du kommen sollen“: das eindeutig finite Wort „hättet“ (Plural) verlangt ein Subjekt im Plural, „du“ ist Singular.
#[test]
fn du_haettet_ist_unerfuellbar() {
    let woerter = vec![
        word("du", &[("ich", "PRO:PER:NOM:SIN:ALG:2:B")]),
        word(
            "hättet",
            &[
                ("haben", "VER:2:PLU:KJ2:NON"),
                ("haben", "VER:AUX:2:PLU:KJ2"),
            ],
        ),
        word("du", &[("ich", "PRO:PER:NOM:SIN:ALG:2:B")]),
        word(
            "kommen",
            &[("kommen", "VER:1:PLU:PRÄ:NON"), ("kommen", "VER:INF:NON")],
        ),
        word("sollen", &[("sollen", "VER:MOD:INF")]),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    assert!(
        kern_arten(&e).contains(&BedKind::SubjektFinit)
            || kern_arten(&e).contains(&BedKind::SubjektRequired)
    );
}

/// Runde 2: nach bestimmtem Artikel verlangt das Adjektiv die schwache Form. „Der guter Mann“ ist unerfüllbar.
#[test]
fn dekl_der_guter_mann_ist_unerfuellbar() {
    let woerter = vec![
        word("Der", &[("der", "ART:DEF:NOM:SIN:MAS")]),
        word(
            "guter",
            &[
                ("gut", "ADJ:NOM:SIN:MAS:GRU:SOL"),
                ("gut", "ADJ:NOM:SIN:MAS:GRU:IND"),
            ],
        ),
        word("Mann", &[("Mann", "SUB:NOM:SIN:MAS")]),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    assert!(kern_arten(&e).contains(&BedKind::NpDeklination));
}

/// Runde 2: ohne Begleiter verlangt das Adjektiv die starke Form. „mit guten Wein“ (schwache Form) ist unerfüllbar.
#[test]
fn dekl_without_begleiter_schwach_is_unsatisfiable() {
    let woerter = vec![
        word("mit", &[("mit", "PRP:DAT")]),
        word("guten", &[("gut", "ADJ:DAT:SIN:MAS:GRU:DEF")]),
        word("Wein", &[("Wein", "SUB:DAT:SIN:MAS")]),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    assert!(kern_arten(&e).contains(&BedKind::NpStark));
}

/// Runde 2: ohne Begleiter die starke Form ist erfüllbar: „mit gutem Wein“.
#[test]
fn dekl_ohne_begleiter_stark_erfuellbar() {
    let woerter = vec![
        word("mit", &[("mit", "PRP:DAT")]),
        word("gutem", &[("gut", "ADJ:DAT:SIN:MAS:GRU:SOL")]),
        word("Wein", &[("Wein", "SUB:DAT:SIN:MAS")]),
    ];
    assert_eq!(kinds(&check_teilsatz(&woerter, &NoKnowledge)), "erfuellbar");
}

/// Runde 2: endungsloser Ein-Begleiter verlangt die starke Form: „ein guter Mann“ ist erfüllbar.
#[test]
fn dekl_ein_endungslos_stark_erfuellbar() {
    let woerter = vec![
        word("ein", &[("ein", "ART:IND:NOM:SIN:MAS")]),
        word(
            "guter",
            &[
                ("gut", "ADJ:NOM:SIN:MAS:GRU:SOL"),
                ("gut", "ADJ:NOM:SIN:MAS:GRU:IND"),
            ],
        ),
        word("Mann", &[("Mann", "SUB:NOM:SIN:MAS")]),
    ];
    assert_eq!(kinds(&check_teilsatz(&woerter, &NoKnowledge)), "erfuellbar");
}

/// Runde 2: Subjektpflicht bei Inversion. „Kommt er“ ist erfüllbar, weil das Subjekt nach dem Finitum kongruiert.
#[test]
fn pflicht_inversion_erfuellbar() {
    let woerter = vec![
        word("Kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
        word("er", &[("er", "PRO:PER:NOM:SIN:MAS")]),
    ];
    assert_eq!(kinds(&check_teilsatz(&woerter, &NoKnowledge)), "erfuellbar");
}

/// Runde 2: Subjektpflicht nach dem Verb mit falscher Person. „Kommt ich“ ist unerfüllbar (Kern enthält die Pflicht).
#[test]
fn pflicht_inversion_verletzt_ist_unerfuellbar() {
    let woerter = vec![
        word("Kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
        word("ich", &[("ich", "PRO:PER:NOM:SIN:ALG")]),
    ];
    let e = check_teilsatz(&woerter, &NoKnowledge);
    assert_eq!(kinds(&e), "unerfuellbar");
    assert!(kern_arten(&e).contains(&BedKind::SubjektRequired));
}

/// Runde 2: Imperativ braucht kein Subjekt. „Komm“ ist erfüllbar.
#[test]
fn required_imperativ_free() {
    let woerter = vec![word("Komm", &[("kommen", "VER:IMP:SIN:SFT")])];
    assert_eq!(kinds(&check_teilsatz(&woerter, &NoKnowledge)), "erfuellbar");
}
