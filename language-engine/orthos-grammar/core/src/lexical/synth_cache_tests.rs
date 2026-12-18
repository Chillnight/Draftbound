// W7-GrammatikEngine: Tests des Zwischenspeichers der Synthese (M5-A5), vorbehaltlich C0. Geprüft werden die Leerungen
// bei einem Regionswechsel und bei set_declared, und das Verhalten an der Grenze (Leerung statt Verdrängung).
// Die Lexik wird nur lesend aus lexicon/runtime/morphology-de geladen, wie in den übrigen Tests.
use super::synth_cache::{
    SynthCache, SYNTH_CACHE_BYTES, SYNTH_CACHE_ENTRIES, SYNTH_ENTRY_BYTES, SYNTH_FORM_BYTES,
};
use super::CoreLexicon;
use crate::contract::{Lexicon, Region};

/// Pfad relativ zur Wurzel des Repositorys (CARGO_MANIFEST_DIR liegt drei Ebenen darunter).
fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/kontext-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

#[test]
fn a5_synthesespeicher_leert_bei_regionswechsel_und_set_declared() {
    let mut lex = lexikon();
    let _ = lex.analyze("Haus", false, Region::De);
    let _ = lex.synthesize("Haus", "SUB:NOM:SIN:NEU");
    assert_eq!(
        lex.synth_cache_state().0,
        1,
        "die erste Synthese legt einen Eintrag an"
    );
    let _ = lex.synthesize("Haus", "SUB:NOM:SIN:NEU");
    assert_eq!(
        lex.synth_cache_state().0,
        1,
        "ein Treffer legt keinen zweiten Eintrag an"
    );
    let _ = lex.analyze("Haus", false, Region::De);
    assert_eq!(lex.synth_cache_state().0, 1, "gleiche Region: kein Leeren");
    let _ = lex.analyze("Haus", false, Region::At);
    assert_eq!(
        lex.synth_cache_state().0,
        0,
        "Regionswechsel leert den Speicher"
    );
    let _ = lex.synthesize("Haus", "SUB:NOM:SIN:NEU");
    lex.set_declared(&[])
        .expect("leere Deklarationen sind zulässig");
    assert_eq!(
        lex.synth_cache_state().0,
        0,
        "set_declared leert den Speicher"
    );
}

#[test]
fn a5_grenze_leert_den_speicher_statt_zu_verdraengen() {
    let mut c = SynthCache::new();
    let forms = vec!["f".to_string()];
    for i in 0..SYNTH_CACHE_ENTRIES {
        c.insert(&format!("l{i}"), "t", &forms);
    }
    assert_eq!(
        c.state().0,
        SYNTH_CACHE_ENTRIES,
        "bis zur Grenze alle Einträge"
    );
    c.insert("neu", "t", &forms);
    assert_eq!(
        c.state().0,
        1,
        "bei Erreichen der Grenze vollständig geleert, dann nur der neue Eintrag"
    );
    assert_eq!(
        c.state().1,
        SYNTH_ENTRY_BYTES + "neu".len() + "t".len() + SYNTH_FORM_BYTES + 1,
        "Byte-Schätzung des neuen Eintrags"
    );
    assert!(
        c.get("l0", "t").is_none(),
        "der älteste Eintrag ist nicht verdrängt, sondern geleert"
    );
    assert!(
        c.get("neu", "t").is_some(),
        "der neue Eintrag ist gespeichert"
    );
}

#[test]
fn a5_uebergroesser_eintrag_wird_nicht_gespeichert_und_leert_nichts() {
    let mut c = SynthCache::new();
    c.insert("a", "t", &["x".to_string()]);
    let gross: Vec<String> = (0..(SYNTH_CACHE_BYTES / SYNTH_FORM_BYTES + 1))
        .map(|_| String::new())
        .collect();
    c.insert("gross", "t", &gross);
    assert_eq!(c.state().0, 1, "der bestehende Eintrag bleibt erhalten");
    assert!(
        c.get("gross", "t").is_none(),
        "ein Eintrag über der Bytegrenze wird nicht gespeichert"
    );
}
