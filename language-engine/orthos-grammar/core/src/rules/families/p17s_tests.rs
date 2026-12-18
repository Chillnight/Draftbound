// RK24-P17 SATZBAU: Konstrukttests (nur Testcode). Falllisten mit Befund- und Gegenfällen stehen in tests/fixtures/w7-rk24-p17/faelle.tsv (Sammlung rk24-p17).
use crate::contract::{Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{EPOCHE_MODERN, RULES};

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

/// Markierte Texte der Befunde einer Regel und Befundart (Moderne-Epoche, alle Regeln an).
fn anchor(text: &str, regel: &str, art: Kind) -> Vec<String> {
    let lex = lexikon();
    let (_seg, b) = crate::check_text_epoche(text, Region::De, &lex, 0, EPOCHE_MODERN);
    b.iter()
        .filter(|f| RULES.get(f.rule as usize).is_some_and(|r| r.id == regel) && f.kind == art)
        .map(|f| {
            text.get(f.start as usize..f.end as usize)
                .unwrap_or("?")
                .to_string()
        })
        .collect()
}

fn e(text: &str, regel: &str) -> Vec<String> {
    anchor(text, regel, Kind::Error)
}

#[test]
fn k1_vorfeld_subjekt_np_finitum() {
    assert_eq!(
        e(
            "Am Morgen der Zwerg verließ die Höhle und stieg ins Tal.",
            "OG-DE-STELLUNG-0020"
        ),
        vec!["Am Morgen der Zwerg verließ".to_string()]
    );
    assert_eq!(
        e(
            "Im Jahr 2019 das Unternehmen eröffnete einen neuen Standort in Leipzig.",
            "OG-DE-STELLUNG-0020"
        ),
        vec!["Im Jahr 2019 das Unternehmen eröffnete".to_string()]
    );
    assert_eq!(
        e(
            "Deshalb das Gerät schaltet sich nach zehn Minuten automatisch ab.",
            "OG-DE-STELLUNG-0020"
        ),
        vec!["Deshalb das Gerät schaltet".to_string()]
    );
    for satz in [
        "Fast die Hälfte war für den Ankauf des neuen Hauses.",
        "Am Ende der Straße kam er an.",
        "Als der Nutzer die Seite aktualisiert hatte, ging er.",
        "Im Morgengrauen zog Ysmira das Schwert von Draugmoor.",
        "Trotzdem die Verwandtschaft bleibt, gehen wir.",
        "Gestern wir waren im Kino.",
        "Solch eine Warnung ist die Sage von den Camogas.",
    ] {
        assert!(e(satz, "OG-DE-STELLUNG-0020").is_empty(), "{satz}");
    }
}

#[test]
fn k1b_subjekt_zeitadverb_finitum() {
    assert_eq!(
        e("Der Mann plötzlich rannte los.", "OG-DE-STELLUNG-0021"),
        vec!["Der Mann plötzlich rannte".to_string()]
    );
    for satz in [
        "Die Proteste übrigens sind es gerade.",
        "Der Frost im September hat schon oft verderbt.",
        "Der Mann rannte plötzlich los.",
        "Die Stadt im Jahr 2020 beschloss ein Konzept.",
    ] {
        assert!(e(satz, "OG-DE-STELLUNG-0021").is_empty(), "{satz}");
    }
}

#[test]
fn k3_trennbares_verb_angefuegt() {
    assert_eq!(
        e(
            "Die Karawane ankommt bei Sonnenaufgang am Tor.",
            "OG-DE-VERB-0070"
        ),
        vec!["ankommt".to_string()]
    );
    assert_eq!(
        e(
            "Das Unternehmen einstellt im Herbst zehn neue Mitarbeiter.",
            "OG-DE-VERB-0070"
        ),
        vec!["einstellt".to_string()]
    );
    for satz in [
        "Die Karawane kommt morgen in Ostwacht an.",
        "Sie wusste, dass die Karawane am Abend ankommt.",
        "Das Gesetz umfasst vier Punkte.",
        "Der Zug ist pünktlich in Hamburg angekommen.",
    ] {
        assert!(e(satz, "OG-DE-VERB-0070").is_empty(), "{satz}");
    }
}

#[test]
fn k4_modalverb_zu_infinitiv() {
    assert_eq!(
        e("Wir müssen jetzt zu gehen.", "OG-DE-VERB-0071"),
        vec!["müssen jetzt zu gehen".to_string()]
    );
    assert_eq!(
        e(
            "Der Zwerg wollte die Brücke zu überqueren, aber das Seil riss.",
            "OG-DE-VERB-0071"
        ),
        vec!["wollte die Brücke zu überqueren".to_string()]
    );
    for satz in [
        "Sie braucht heute nicht zu arbeiten, weil die Praxis geschlossen bleibt.",
        "Er will nichts zu verlieren haben.",
        "Veyra muss die Pforte erreichen, ehe Korrik sie schließen kann.",
        "Sollte die Stelle noch zu besetzen sein, bin ich da.",
        "Er hat versucht, nicht zu fallen.",
    ] {
        assert!(e(satz, "OG-DE-VERB-0071").is_empty(), "{satz}");
    }
}

#[test]
fn k5_wird_finites_verb() {
    assert_eq!(
        e(
            "Anna schaute zur Tür und wusste, er wird nicht kommt.",
            "OG-DE-VERB-0072"
        ),
        vec!["wird nicht kommt".to_string()]
    );
    for satz in [
        "Er wird wohl noch schlafen, es ist ja erst sechs Uhr.",
        "Ich frage mich, ob etwas daraus werden wird.",
        "Veyra wird morgen aufbrechen, und Korrik wird sie begleiten.",
    ] {
        assert!(e(satz, "OG-DE-VERB-0072").is_empty(), "{satz}");
    }
}

#[test]
fn k7_akkusativ_np_wurde_partizip() {
    assert_eq!(
        e(
            "Den Schlüssel wurde gestern im Hof gefunden.",
            "OG-DE-KASUS-0060"
        ),
        vec!["Den Schlüssel".to_string()]
    );
    for satz in [
        "Dem Mann wurde geholfen.",
        "Den ganzen Tag wurde gearbeitet.",
        "Den Tag wurde gefeiert.",
        "Der Schlüssel wurde gestern gefunden.",
        "Den Brief hat man dem Mann geschrieben.",
    ] {
        assert!(e(satz, "OG-DE-KASUS-0060").is_empty(), "{satz}");
    }
}

#[test]
fn werden_finites_verb_only_verb_0072_haben_sein_stay_verb_0040() {
    // RK24f: VERB-0040 schweigt bei werden (Futur), VERB-0072 ist zuständig; haben und sein bleiben bei VERB-0040.
    assert_eq!(
        e("Er wird geht.", "OG-DE-VERB-0072"),
        vec!["wird geht".to_string()]
    );
    assert!(e("Er wird geht.", "OG-DE-VERB-0040").is_empty());
    assert_eq!(
        e("Er hat geht.", "OG-DE-VERB-0040"),
        vec!["geht".to_string()]
    );
    assert!(e("Er hat geht.", "OG-DE-VERB-0072").is_empty());
    assert_eq!(
        e("Er ist kommt.", "OG-DE-VERB-0040"),
        vec!["kommt".to_string()]
    );
    // Nur wird/wirst: andere Formen von werden bleiben bei VERB-0040 (Verhalten unverändert).
    assert!(e("Wir werden gehen.", "OG-DE-VERB-0072").is_empty());
}

#[test]
fn k6_passiv_infinitiv_only_hint() {
    assert_eq!(
        anchor(
            "Das Fenster wurde gestern reparieren.",
            "OG-DE-VERB-0073",
            Kind::Hint
        ),
        vec!["wurde gestern reparieren".to_string()]
    );
    assert!(e("Das Fenster wurde gestern reparieren.", "OG-DE-VERB-0073").is_empty());
    assert_eq!(
        anchor(
            "Das Tor ist schon schließen.",
            "OG-DE-VERB-0074",
            Kind::Hint
        ),
        vec!["ist schon schließen".to_string()]
    );
    assert!(anchor(
        "Ich wurde mit dich telefonieren.",
        "OG-DE-VERB-0073",
        Kind::Hint
    )
    .is_empty());
    for satz in [
        "Die Brücke wurde in einer einzigen Nacht gebaut.",
        "Das ist nicht zu sehen.",
        "Die Räumlichkeiten sind ab dem 1. Juli zu vermieten.",
        "Heute wird getanzt!",
        "Sie sind verwundert und wissen nichts.",
    ] {
        assert!(
            anchor(satz, "OG-DE-VERB-0073", Kind::Hint).is_empty()
                && anchor(satz, "OG-DE-VERB-0074", Kind::Hint).is_empty(),
            "{satz}"
        );
    }
}

#[test]
fn mundart_und_archaik_bleiben_still() {
    for satz in [
        "Er wird heut’ nicht kommt.",
        "Wir müss’n jetzt zu gehen.",
        "Er ward an dem Gerüst der Zwerg verließ.",
    ] {
        for r in ["OG-DE-STELLUNG-0020", "OG-DE-VERB-0071", "OG-DE-VERB-0072"] {
            assert!(e(satz, r).is_empty(), "{satz} {r}");
        }
    }
}

#[test]
#[ignore]
fn p17_debug() {
    for satz in std::env::var("P17_SAETZE")
        .unwrap_or_default()
        .split('|')
        .filter(|s| !s.is_empty())
    {
        let lex = lexikon();
        let (_seg, b) = crate::check_text_epoche(satz, Region::De, &lex, 0, EPOCHE_MODERN);
        let l: Vec<String> = b
            .iter()
            .map(|f| {
                format!(
                    "{}:{:?}@{}",
                    RULES[f.rule as usize].id.replace("OG-DE-", ""),
                    f.kind,
                    satz.get(f.start as usize..f.end as usize).unwrap_or("?")
                )
            })
            .collect();
        println!("{satz} => {}", l.join(", "));
    }
}
