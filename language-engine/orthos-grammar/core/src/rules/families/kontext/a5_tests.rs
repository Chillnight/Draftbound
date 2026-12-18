// W7-GrammatikEngine: Tests des Vorfilters für Zweig c der Regel KONTEXT-0008 (M5-A5), vorbehaltlich C0.
// Ende-zu-Ende über crate::check_text mit der echten CoreLexicon (Lexik nur lesend aus lexicon/runtime/morphology-de).
// Geprüft wird: Das je Prüfung ermittelte Briefkontextmerkmal trägt keinen Zwischenstand über Prüfungen hinweg, und der
// Vorfilter ändert die Befunde des Zweigs nicht (Fälle wie in M5-D11c).
use crate::contract::Region;
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

const REGEL: &str = "OG-DE-KONTEXT-0008";

/// Pfad relativ zur Wurzel des Repositorys (CARGO_MANIFEST_DIR liegt drei Ebenen darunter).
fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

/// Lexik wie in m5_tests.rs: Wörterbuch, Synthese und Seed/Delta-Zeilen des Familienbestands.
fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/kontext-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Anzahl der Befunde der Regel 0008 (alle Zweige) für einen Text in der Region de-DE.
fn number_0008(lex: &CoreLexicon, text: &str) -> usize {
    let (_seg, findings) = crate::check_text(text, Region::De, lex, 0);
    findings
        .iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == REGEL))
        .count()
}

#[test]
fn a5_briefmerkmal_traegt_keinen_zwischenstand_zwischen_pruefungen() {
    let lex = lexikon();
    let brief = "Frau Brunner, wir schicken ihnen den Bericht nächste Woche.";
    let without = "Wir schicken ihnen einen Bericht nächste Woche.";
    // Briefsatz, dann Text ohne Briefkontext, dann umgekehrt, und beides wiederholt: jede Prüfung ergibt ihr eigenes Ergebnis.
    assert_eq!(number_0008(&lex, brief), 1, "Briefsatz muss melden");
    assert_eq!(
        number_0008(&lex, without),
        0,
        "ohne Briefkontext kein Befund"
    );
    assert_eq!(
        number_0008(&lex, brief),
        1,
        "Briefsatz nach dem Text ohne Kontext muss wieder melden"
    );
    assert_eq!(
        number_0008(&lex, without),
        0,
        "Briefsatz davor darf den Text ohne Kontext nicht beeinflussen"
    );
}

#[test]
fn a5_anredezeile_und_grussformel_bleiben_wirksam() {
    let lex = lexikon();
    let formal =
        "Sehr geehrte Frau Brunner,\nwir haben sie gestern angerufen.\nMit freundlichen Grüßen";
    let duzen = "Liebe Anna,\nwir haben sie gestern angerufen.\nLiebe Grüße";
    assert_eq!(
        number_0008(&lex, formal),
        1,
        "förmliche Anredezeile mit Pronomen muss melden"
    );
    assert_eq!(
        number_0008(&lex, duzen),
        0,
        "Duzanrede ohne Titel bleibt ohne Befund"
    );
    assert_eq!(
        number_0008(&lex, formal),
        1,
        "Wiederholung nach der Duzanrede"
    );
}

#[test]
fn a5_vokativ_in_spaeterem_absatz_erzeugt_keinen_befund_fuer_den_frueheren_satz() {
    let lex = lexikon();
    // Das Merkmal gilt für den Text, aber die Befundbedingungen gelten je Satz: der Vokativ im zweiten Absatz hilft dem
    // Satz im ersten Absatz nicht. Der Befund bleibt aus, obwohl das Merkmal im Text vorliegt.
    let text = "Wir schicken ihnen den Bericht.\n\nFrau Brunner, der Bericht ist fertig.";
    assert_eq!(number_0008(&lex, text), 0);
}

#[test]
fn a5_ohne_kandidatenwort_kein_befund_trotz_vokativ() {
    let lex = lexikon();
    let text = "Frau Brunner, der Bericht ist fertig.";
    assert_eq!(number_0008(&lex, text), 0);
}
