// W7-GrammatikEngine GL-P4 (KASUS, KONGRUENZ, VERB, Zweige unter 900): Befundart (Kind) und Sicherheitsklasse je Teilzweig.
// Runde 2: sichere Teilzweige (900) je Entscheidung GLP4-001 bis -015, -024 bis -026 und die Bedingungen gegen bekannte Fehlalarme
// (archaische Formen, Subjektlage, Eigennamen, Nomen auf -en); Reste bleiben unverändert mit ihrer Kennung.
// Nur Testcode. Ende-zu-Ende über crate::check_text_epoche mit der Produktlexik (lexicon/runtime/morphology-de, nur lesend) und den
// Seed-/Delta-Zeilen tests/fixtures/w7-ge/verb-m4-reviewed.txt (Größe und Inhalt wie buildReviewedRows des Produktpfads).
use crate::contract::{Certainty, Kind, Lexicon, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{EPOCHE_1901, EPOCHE_1996, EPOCHE_MODERN, RULES};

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

fn rule_id(index: u16) -> &'static str {
    RULES.get(index as usize).map_or("", |r| r.id)
}

/// Befunde einer Regel (Befundart, Sicherheitsklasse) in Befundreihenfolge; andere Regeln bleiben außen vor.
fn finding(text: &str, epoche: u8, regel: &str) -> Vec<(Kind, Certainty)> {
    let lex = lexikon();
    let (_seg, findings) = crate::check_text_epoche(text, Region::De, &lex, 0, epoche);
    findings
        .iter()
        .filter(|b| rule_id(b.rule) == regel)
        .map(|b| (b.kind, b.certainty))
        .collect()
}

fn sicher(text: &str, regel: &str) -> Vec<(Kind, Certainty)> {
    finding(text, EPOCHE_MODERN, regel)
}

// ---- GLP4-001: ich oder du unmittelbar neben dem Verb, ohne Komma, ohne Präteritum-Apokope → sicher (900); der Rest bleibt 880.
#[test]
fn agree_0002_ich_du_sicher_rest_unsicher() {
    assert_eq!(
        sicher("Ich kommt morgen.", "DB-DE-AGREE-0002"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Du ist spät.", "DB-DE-AGREE-0002"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert!(
        sicher("Ich komme morgen.", "DB-DE-AGREE-0002").is_empty(),
        "korrekte Form"
    );
    // Präteritum-Apokope (fühlt → fühlte): nie sicher.
    assert_eq!(
        sicher("Ich fühlt mich gut.", "DB-DE-AGREE-0002"),
        vec![(Kind::Error, Certainty::Likely)]
    );
}

// ---- GLP4-002: „Er lachte und weinten“ → sicher; Rest (Komma zwischen den Teilen) bleibt 840.
#[test]
fn agree_0003_verbkoordination_sicher_rest_unsicher() {
    assert_eq!(
        sicher("Er lachte und weinten.", "DB-DE-AGREE-0003"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- GLP4-004: Koordination mit Singular. Eigener Artikel je Konjunkt und verschiedenes Genus ist sicher (900); die Einheitslesart
// ohne zweiten Artikel bleibt Hinweis (820, Kennung GLP4-004).
#[test]
fn koordination_with_singular_certain_and_rest_hint() {
    assert_eq!(
        sicher("Der Mann und die Frau kommt heute.", "DB-DE-AGREE-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Sorge und Bangen ergriff ihn.", "DB-DE-AGREE-0001"),
        vec![(Kind::Hint, Certainty::Likely)]
    );
    assert!(
        sicher("Der Mann und die Frau kommen heute.", "DB-DE-AGREE-0001").is_empty(),
        "Plural ist korrekt"
    );
    assert_eq!(
        sicher("Der Mann und der Freund kommt heute.", "DB-DE-AGREE-0001"),
        vec![(Kind::Hint, Certainty::Likely)],
        "gleiches Genus: nur Hinweis"
    );
}

// ---- Satzanfang-Bedingungen (Runde 2): kein Befund bei vorangestelltem Objekt, Elision oder archaischer Form; die echte Kongruenz bleibt sicher.
#[test]
fn agree_0001_satzanfang_sicher_und_fehlalarme_entfallen() {
    assert_eq!(
        sicher("Die Kinder spielt im Garten.", "DB-DE-AGREE-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert!(
        sicher(
            "Diese Anschauungen hat Cilgia nicht vermutet.",
            "DB-DE-AGREE-0001"
        )
        .is_empty(),
        "Objekt vorangestellt"
    );
    assert!(
        sicher(
            "Die ganze Nacht sind s’ mir auf die Füße getreten.",
            "DB-DE-AGREE-0001"
        )
        .is_empty(),
        "Elision nach dem Verb"
    );
    assert!(
        sicher(
            "Ihre Stirne brannte, ein Zucken ging um die Lippen.",
            "DB-DE-AGREE-0001"
        )
        .is_empty(),
        "archaische Form und Komma"
    );
    assert!(
        sicher("Der Direktor sind Sie ja selber.", "DB-DE-AGREE-0001").is_empty(),
        "Prädikatsattraktion an Personalpronomen"
    );
    assert!(
        sicher("Der Direktor sind", "DB-DE-AGREE-0001").is_empty(),
        "Abschnitt endet nach dem Verb (Fortsetzung unbekannt)"
    );
}

// ---- GLP4-005/006: gemischte Klasse mit einer Zielform und einem Lemma ist sicher; Gegenfall korrekt.
#[test]
fn kongruenz_0002_gemischte_klasse_sicher() {
    assert_eq!(
        sicher("Er kauft ein gute Mann.", "OG-DE-KONGRUENZ-0002"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Sie kauft einen gute Mann.", "OG-DE-KONGRUENZ-0002"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Er kauft ein neue Auto.", "OG-DE-KONGRUENZ-0002"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert!(
        sicher("Er kauft ein guter Mann.", "OG-DE-KONGRUENZ-0002").is_empty(),
        "korrekte Form"
    );
}

// ---- Runde 2 (Fehlalarme aus Abschnitt 5 des Berichts): archaische Form „Stirne“ und „Der bloße Namen“ melden keinen sicheren Befund.
#[test]
fn kongruenz_0002_archaische_form_und_satzanfang_genitiv_entfallen() {
    assert!(
        sicher("Er sah die schöne Stirne.", "OG-DE-KONGRUENZ-0002").is_empty(),
        "archaische Form"
    );
    assert!(
        sicher(
            "Der bloße Namen des Volkes bekommt eine Schar.",
            "OG-DE-KONGRUENZ-0002"
        )
        .is_empty(),
        "satzanfänglicher Genitiv"
    );
}

// ---- GLP4-003: Possessivbegleiter mit einem Genus im Lexikon ist sicher (Rest bleibt 820).
#[test]
fn kongruenz_0001_possessiv_unambiguous_certain() {
    assert_eq!(
        sicher("Ich sehe meine Hund am Fluss.", "OG-DE-KONGRUENZ-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- GLP4-007: Nomen auf -en ohne Pluralmerkmal (Infinitivsubstantiv) meldet bei eindeutiger Zielform nichts mehr.
#[test]
fn kongruenz_0004_infinitivsubstantiv_entfaellt() {
    assert!(
        sicher(
            "Er sprach nach mehrmaligem Auslugen.",
            "OG-DE-KONGRUENZ-0004"
        )
        .is_empty(),
        "korrekt im Dativ"
    );
    assert_eq!(
        sicher("Er kam mit kalte Wasser.", "OG-DE-KONGRUENZ-0004"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- GLP4-008/026: Akkusativpronomen ihn, mich, dich sicher mit Ersatz; sie nach Subjektpronomen sicher; Rest (es) bleibt 880.
#[test]
fn kasus_0001_pronomen_certain_and_rest() {
    assert_eq!(
        sicher("Er hilft ihn.", "OG-DE-KASUS-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Er hilft sie.", "OG-DE-KASUS-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Sie hilft mich.", "OG-DE-KASUS-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- GLP4-009/010: Inversion und Vorfeld mit eindeutiger Akkusativphrase sicher; Rest (es) bleibt 880.
#[test]
fn kasus_0001_inversion_and_vorfeld_certain_and_rest() {
    assert_eq!(
        sicher("Heute helfe ich den Mann.", "OG-DE-KASUS-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Den Mann helfe ich nicht.", "OG-DE-KASUS-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- GLP4-011: einzelnes Dativpronomen nach Akkusativverb mit Ersatz sicher.
#[test]
fn kasus_0002_einzelnes_dativpronomen_sicher() {
    assert_eq!(
        sicher("Er sieht ihm.", "OG-DE-KASUS-0002"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- GLP4-012/025: Einkasus-Pronomen und sie/es/Sie nach Dativpräposition sicher; Rest bleibt 880.
#[test]
fn kasus_0003_pronomen_after_praeposition_certain_and_rest() {
    assert_eq!(
        sicher("Er kommt mit ihn.", "OG-DE-KASUS-0003"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Er kommt mit sie.", "OG-DE-KASUS-0003"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Das Geschenk ist für mir.", "OG-DE-KASUS-0003"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert!(
        sicher("Das Geschenk ist für dich.", "OG-DE-KASUS-0003").is_empty(),
        "korrekte Form"
    );
}

// ---- GLP4-013: sein statt haben mit Akkusativpronomen (ihn) sicher.
#[test]
fn verb_0001_akkusativpronomen_sicher() {
    assert_eq!(
        sicher("Er ist ihn gesehen.", "OG-DE-VERB-0001"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- GLP4-014: haben statt sein bei Verben der Liste ohne Akkusativobjekt sicher; mit Akkusativobjekt bleibt 880.
#[test]
fn verb_0002_ohne_akkusativobjekt_sicher_rest_unsicher() {
    assert_eq!(
        sicher("Er hat nach Hause gegangen.", "OG-DE-VERB-0002"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert!(
        sicher("Er hat den Weg gegangen.", "OG-DE-VERB-0002").is_empty(),
        "Akkusativobjekt: kein Befund"
    );
    assert!(
        sicher("Er ist nach Hause gegangen.", "OG-DE-VERB-0002").is_empty(),
        "korrekte Form"
    );
}

// ---- GLP4-024/015: Partizip nach haben oder sein sicher; werden ohne Objekt bleibt 880; werden mit Objekt (Futur) sicher mit Infinitiv.
#[test]
fn verb_0003_zweig_drei_sicher_und_futur() {
    assert_eq!(
        sicher("Er hat die Tür aufgemachen.", "OG-DE-VERB-0003"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Die Tür wird aufgemachen.", "OG-DE-VERB-0003"),
        vec![(Kind::Error, Certainty::Likely)]
    );
    assert_eq!(
        sicher("Er wird die Tür aufgemachen.", "OG-DE-VERB-0003"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert!(
        sicher("Er hat die Tür aufgemacht.", "OG-DE-VERB-0003").is_empty(),
        "korrekte Form"
    );
}

// ---- GLP4-016: Ersatzinfinitiv bei lassen ist eine Option (Duden-Konsultation K-01), Konfidenz 850 unverändert.
#[test]
fn verb_0004_lassen_ist_option_nicht_fehler() {
    assert_eq!(
        sicher("Er hat den Arzt kommen gelassen.", "OG-DE-VERB-0004"),
        vec![(Kind::Option, Certainty::Likely)]
    );
    assert!(
        sicher("Er hat den Arzt kommen lassen.", "OG-DE-VERB-0004").is_empty(),
        "Ersatzinfinitiv ist die Standardform"
    );
}

// ---- GLP4-017 (GL2C-001): mehrdeutige Adverbpartikel sind ein Hinweis (880 unverändert); sichere Partikeln bleiben Fehler (900).
#[test]
fn verb_0005_mehrdeutige_partikel_hinweis_sichere_fehler() {
    assert_eq!(
        sicher("Er versucht, weiter zu gehen.", "OG-DE-VERB-0005"),
        vec![(Kind::Hint, Certainty::Likely)]
    );
    assert_eq!(
        sicher("Er hat vor, morgen an zu kommen.", "OG-DE-VERB-0005"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert!(
        sicher("Er hat vor, morgen anzukommen.", "OG-DE-VERB-0005").is_empty(),
        "korrekte Zusammenschreibung"
    );
}

// ---- GLP4-018 (GL2C-003): Ersatzinfinitiv nach Modalverb ist modern und 1996 ein Fehler, 1901 ein Hinweis.
#[test]
fn verb_0006_epochen_fehler_hinweis() {
    assert_eq!(
        finding(
            "Er hat nicht gegangen können.",
            EPOCHE_MODERN,
            "OG-DE-VERB-0006"
        ),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        finding(
            "Er hat nicht gegangen können.",
            EPOCHE_1996,
            "OG-DE-VERB-0006"
        ),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        finding(
            "Er hat nicht gegangen können.",
            EPOCHE_1901,
            "OG-DE-VERB-0006"
        ),
        vec![(Kind::Hint, Certainty::Certain)]
    );
    for epoche in [EPOCHE_MODERN, EPOCHE_1996, EPOCHE_1901] {
        assert!(
            finding("Er hat nicht gehen können.", epoche, "OG-DE-VERB-0006").is_empty(),
            "korrekte Form in Epoche {epoche}"
        );
    }
}

// ---- GLP4-019 bis -023 (Runde 4, Opus-Prüfung aller Präpositionen und Adjektive): die Einträge sind belegt (norm = true).
// Hinter (KASUS-0008) und stolz (KASUS-0007) sind damit sicher. Modultests mit synthetisch unbelegten Tabellen laufen mit
// norm = false (siehe oben).
#[test]
fn rektion_attested_entries_after_runde4_certain() {
    // F9-DE K2-4: KASUS-0008 reports at most a likely error; the entry stays attested.
    assert_eq!(
        sicher("Er legte das Buch hinter dem Schrank.", "OG-DE-KASUS-0008"),
        vec![(Kind::Error, Certainty::Likely)]
    );
    assert_eq!(
        sicher("Wir warten für den Bus.", "OG-DE-KASUS-0006"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        sicher("Er ist stolz für den Sohn.", "OG-DE-KASUS-0007"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- Genitivpräpositionen (Runde 4, Opus): Der Dativ ist korrekt, wenn der Genitiv formal nicht erkennbar ist (Plural ohne
// Begleiter wie „innerhalb fünf Tagen“, „wegen Bauarbeiten“). Der Kern meldet hier keinen Befund. KASUS-0003 toleriert den
// Dativ in der Genitiv-Gruppe; KASUS-0004 prüft nur Akkusativ- und Dativpräpositionen mit genau einem Kasus.
#[test]
fn genitivpraeposition_dativ_ohne_befund_wenn_genitiv_nicht_erkennbar() {
    let cases = [
        "Die Ware wird innerhalb fünf Tagen geliefert.",
        "Er kam wegen Bauarbeiten zu spät.",
        "Er kam anstatt dem Zug mit dem Bus.",
        "Während dem Sommer arbeite ich viel.",
        "Zufolge des Berichts steigen die Preise.",
        "Er kommt ab den Tag zurück.",
    ];
    for regel in ["OG-DE-KASUS-0003", "OG-DE-KASUS-0004"] {
        for text in cases {
            assert!(sicher(text, regel).is_empty(), "{text} ({regel})");
        }
    }
}

#[test]
fn rektion_belegtes_verb_nach_aktivierung_sicher() {
    assert_eq!(
        sicher("Wir warten für den Bus.", "OG-DE-KASUS-0006"),
        vec![(Kind::Error, Certainty::Certain)]
    );
}

// ---- Synthese und feste Pronomentabelle (Runde 2, Prüfung 6c). Die Regeln bilden personengebundene Zieltags (z. B. 1:SIN); dafür
// liefert die Lexik keine Form. Geprüft wird deshalb mit dem Analysetag ohne Person (AKK → DAT bzw. DAT → AKK): Wo die Lexik eine Form
// liefert, muss pronomen_ersatz (kasus/sicher.rs) dieselbe Form nennen; mich → mir und dich → dir müssen so bestätigt sein.
#[test]
fn synthese_und_feste_pronomentabelle_stimmen_ueberein() {
    let lex = lexikon();
    let mut bestaetigt: Vec<&str> = Vec::new();
    for (word, source, target) in [
        ("mich", "AKK", "DAT"),
        ("dich", "AKK", "DAT"),
        ("ihn", "AKK", "DAT"),
        ("mir", "DAT", "AKK"),
        ("dir", "DAT", "AKK"),
        ("ihm", "DAT", "AKK"),
    ] {
        let table = super::sicher::pronomen_replacement(word, target == "DAT");
        assert!(!table.is_empty(), "Tabelle ohne Eintrag für {word}");
        for c in lex
            .analyze(word, false, Region::De)
            .candidates
            .iter()
            .filter(|c| c.tag.starts_with("PRO:PER:") && c.tag.contains(&format!(":{source}:")))
        {
            let target_tag = c
                .tag
                .replace(&format!(":{source}:"), &format!(":{target}:"));
            // Großgeschriebene Formen (Anredeform „Sie“ und ihre Kasus) gehören nicht zur kleingeschriebenen Tabellenzeile.
            let forms: Vec<String> = lex
                .synthesize(&c.lemma, &target_tag)
                .into_iter()
                .filter(|f| f.chars().next().is_some_and(|z| z.is_lowercase()))
                .collect();
            assert!(
                forms.iter().all(|f| table.contains(&f.as_str())),
                "{word}: Synthese {target_tag} liefert {forms:?}, Tabelle {table:?}"
            );
            if forms.iter().any(|f| table.contains(&f.as_str())) {
                bestaetigt.push(word);
            }
        }
    }
    assert!(
        bestaetigt.contains(&"mich") && bestaetigt.contains(&"dich"),
        "Lexik bestätigt mich→mir und dich→dir: {bestaetigt:?}"
    );
}

// ---- Wechselpräposition-Zweig (belegte Präposition „in“): F9-DE K2-4, ein wahrscheinlicher Fehler.
#[test]
fn rektion_belegte_wechselpraeposition_wahrscheinlich() {
    assert_eq!(
        sicher("Er legte das Buch in dem Schrank.", "OG-DE-KASUS-0008"),
        vec![(Kind::Error, Certainty::Likely)]
    );
}

// ---- Runde 3 (Restzweige): Konjunktiv-II-Apokope mit passender Person ist kein Kongruenzfehler; Präteritum-Apokope bleibt Befund.
#[test]
fn agree_0002_konjunktiv2_apokope_kein_befund_praeteritum_bleibt() {
    assert!(
        sicher("Verrückt müßt er sein.", "DB-DE-AGREE-0002").is_empty(),
        "Konjunktiv II 3. Person mit Apokope"
    );
    assert!(
        sicher("Da müßt ich ja Schand erleben.", "DB-DE-AGREE-0002").is_empty(),
        "Konjunktiv II 1. Person mit Apokope"
    );
    assert!(
        sicher("Er könnt so funkeln.", "DB-DE-AGREE-0002").is_empty(),
        "Konjunktiv II mit Apokope"
    );
    assert_eq!(
        sicher("Ich wollt nur, ich hätte Zeit.", "DB-DE-AGREE-0002"),
        vec![(Kind::Error, Certainty::Likely)],
        "Präteritum-Apokope bleibt Befund"
    );
}

// ---- Runde 3: Imperativ oder Anrede im Teilsatz („vergesset …, denket ich …“) ist kein Kongruenzfehler.
#[test]
fn agree_0002_imperativ_im_teilsatz_no_finding() {
    assert!(
        sicher(
            "Vergesset einen Augenblick und denket ich daran.",
            "DB-DE-AGREE-0002"
        )
        .is_empty(),
        "Imperativ 2. Person Plural im Teilsatz"
    );
}

// ---- Runde 3: Unterordnender Teilsatz vor dem ersten Verb macht die Verbkoordination unsicher (zweites Verb gehört zum übergeordneten Satz).
#[test]
fn agree_0003_unterordnung_kein_befund() {
    assert!(
        sicher("Ich hatte es so eingerichtet, daß wir gerade anlangten und ließ mich sofort an Land rudern.", "DB-DE-AGREE-0003").is_empty(),
        "zweites Verb gehört zum übergeordneten Satz"
    );
    assert_eq!(
        sicher("Er lachte und weinten.", "DB-DE-AGREE-0003"),
        vec![(Kind::Error, Certainty::Certain)],
        "Teilsatzgrenze ohne Unterordnung bleibt sicher"
    );
}

// ---- Runde 3 (KONGRUENZ-0001): substantivierter Infinitiv mit unbekannter Kleinform, veraltete Form und Mehrgenus-Nomen melden nichts.
#[test]
fn kongruenz_0001_infinitiv_veraltet_und_mehrgenus_kein_befund() {
    assert!(
        sicher(
            "Da hörte sie das Kollern fallender Erdbrocken.",
            "OG-DE-KONGRUENZ-0001"
        )
        .is_empty(),
        "substantivierter Infinitiv"
    );
    assert!(
        sicher(
            "Von den Almen klang das dumpfe Röhren eines Hirsches.",
            "OG-DE-KONGRUENZ-0001"
        )
        .is_empty(),
        "substantivierter Infinitiv"
    );
    assert!(
        sicher(
            "Er stieg hinan und warf sich auf das Bette.",
            "OG-DE-KONGRUENZ-0001"
        )
        .is_empty(),
        "veraltete Form"
    );
    assert!(
        sicher(
            "Er setzte sich auf den Podest des Holzblocks.",
            "OG-DE-KONGRUENZ-0001"
        )
        .is_empty(),
        "Podest: das oder der"
    );
    assert!(
        sicher(
            "Und bis dahin haben wir einen guten Skat.",
            "OG-DE-KONGRUENZ-0001"
        )
        .is_empty(),
        "Skat: der"
    );
    assert!(
        sicher(
            "Die hohe Zinne des Wartturms ragte empor.",
            "OG-DE-KONGRUENZ-0001"
        )
        .is_empty(),
        "Zinne: die"
    );
    assert!(
        sicher("Wir saßen in dem Parterre.", "OG-DE-KONGRUENZ-0001").is_empty(),
        "Parterre: das"
    );
}

// ---- Runde 3 (KONGRUENZ-0004, Entscheidung der technischen Leitung): „aus dumpfen Wahnsinn“ ist in der heutigen Norm ein Fehler,
// in Epoche 1901 ein Hinweis auf die heutige Norm.
#[test]
fn kongruenz_0004_aus_dumpfen_fehler_modern_hinweis_1901() {
    let satz = "Hermenegildas Zustand, der aus dumpfen Wahnsinn in wilde Raserei übergehen zu wollen schien, änderte alles.";
    assert_eq!(
        finding(satz, EPOCHE_MODERN, "OG-DE-KONGRUENZ-0004"),
        vec![(Kind::Error, Certainty::Certain)]
    );
    assert_eq!(
        finding(satz, EPOCHE_1901, "OG-DE-KONGRUENZ-0004"),
        vec![(Kind::Hint, Certainty::Certain)]
    );
}

// ---- Runde 3: Eine Ellipse zwischen den Verben macht die Verbkoordination unsicher; eine koordinierte Nominalphrase
// („in dem Wut und Verzweiflung glühten“, dem Relativpronomen zugehörig) ist kein Kopfbefund der Kongruenz.
#[test]
fn agree_0003_ellipse_und_koordinierte_np_kein_befund() {
    assert!(
        sicher("Er lachte … und weinten.", "DB-DE-AGREE-0003").is_empty(),
        "Ellipse zwischen den Verben"
    );
    assert!(
        sicher(
            "Er sah den Blick, in dem Wut und Verzweiflung glühten.",
            "OG-DE-KONGRUENZ-0001"
        )
        .is_empty(),
        "koordinierte NP, Relativpronomen"
    );
}
