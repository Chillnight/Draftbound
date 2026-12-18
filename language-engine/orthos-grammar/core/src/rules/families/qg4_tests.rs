// QG4 (novel cross-check): tests of the recall changes P1 to P7. All sentences are synthetic. Every new finding has a hard counter-case that
// stays silent, and every silent case has a hard counter-case that is still reported.
use super::silent_support::{allow, assert_gap, assert_only, assert_silent};
use crate::contract::{Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

fn path(relative: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relative)
}

fn lexicon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("dictionary readable");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("synthesis readable");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("seed/delta rows readable");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("load lexicon")
}

/// All kernel findings with rule, kind, marked text and first suggestion.
fn all(text: &str) -> Vec<(&'static str, Kind, String, String)> {
    let lex = lexicon();
    let (_seg, raw) = crate::check_text(text, Region::De, &lex, 0);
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
    let b = all(text);
    assert!(
        b.iter()
            .any(|(i, _, m, v)| *i == id && m == marked && v == suggestion),
        "{text}: expected {id} on {marked:?} -> {suggestion:?}, found {b:?}"
    );
}

fn reports_any(text: &str, id: &str) {
    let b = all(text);
    assert!(
        b.iter().any(|(i, _, _, _)| *i == id),
        "{text}: expected a finding of {id}, found {b:?}"
    );
}

#[test]
#[ignore = "debug helper"]
fn qg4_debug_readings() {
    use crate::contract::Lexicon;
    let lex = lexicon();
    for w in std::env::var("QG4_WORDS").unwrap_or_default().split(' ') {
        if w.is_empty() {
            continue;
        }
        let a = lex.analyze(w, false, Region::De);
        let r: Vec<String> = a
            .candidates
            .iter()
            .map(|c| format!("{}/{}", c.lemma, c.tag))
            .collect();
        eprintln!(
            "{w} flags={} {r:?} komp={:?}",
            a.flags,
            lex.kompositum_lesarten(w)
        );
    }
    let _ = rule_index("OG-DE-KOMMA-0047");
}

#[test]
fn qg4_p1_comma_before_und_shared_subject_across_speech_dashes_and_chains() {
    for text in [
        // dialogue tag after the closing quotation mark (verb first, lower-case start)
        "„Komm schon“, drängte Timo, und zog an der Leine.",
        "„Nein“, sagte Kira, und lachte.",
        "„Kommst du mit?“, fragte Kira, und lächelte.",
        // F11: a comma right behind a closing quotation mark is no place of the rule any more (RW 2024 § 79 E1; fable_f11_tests.rs)
        // clause inside the quotation
        "„Er stand auf, und ging zur Tür“, sagte sie leise.",
        // a comma after the und is irrelevant
        "Lea streckte sich auf dem Sofa, und beobachtete den Hund, wie er schlief.",
        // a pair of dashes is neutral
        "Ben öffnete das Fenster – es war längst dunkel –, und lauschte der Nacht.",
        // chain of predicates of the same subject
        "Sven stieg aus, nahm die Tasche, und ging davon.",
        // finite homograph of a participle after the finite verb
        "Mira rief empört, und knallte die Tür zu.",
        "Sie sank erschöpft auf die Bank, und schloss die Augen.",
        // inner coordination, "sie" is the object of a separable verb
        "Jonas hob die Kiste hoch und trug sie zur Tür, und stellte sie ab.",
        // longer than 14 words before the comma
        "Der alte Fischer schob das schwere Boot langsam über den nassen Sand zum Ufer hinunter, und stieg ein.",
        // version 1 behaviour stays
        "Paula sagte nein, und lachte.",
        "Lea streckte sich auf dem Sofa, und beobachtete den Hund.",
    ] {
        reports(text, "OG-DE-KOMMA-0047", ",", "");
    }
}

#[test]
fn qg4_p1_counter_cases_stay_silent() {
    for text in [
        // two main clauses: the comma is optional (§ 71 E3)
        "Er stand auf, und sie ging zur Tür.",
        "„Nein“, sagte Kira, und Hans lachte.",
        // a subordinate clause or an addition ends before the comma (2.4.1)
        "Er sagte, dass er gehe, und verabschiedete sich.",
        "Sie lief, so schnell sie konnte, und rief.",
        "„Nein“, sagte Kira, als er ging, und lachte.",
        "Er traf Hans, seinen Freund, und ging heim.",
        "Er sah den Mann, der kam, und ging davon.",
        "Sie wusste, wie es endete, und schwieg.",
        // infinitive group and further verbs before the comma
        "Er begann zu singen, und tanzte.",
        // an enumeration member that is a main clause with its own subject
        "Sven stieg aus, Mira nahm die Tasche, und ging davon.",
        // question: the pronoun after the verb is a subject of its own
        "Gehst du, oder kommt sie?",
        // a name after the verb could be its own subject
        "„Nein“, sagte Kira, und lachte Hans aus.",
        // an unpaired dash
        "Ben öffnete das Fenster – es war dunkel, und lauschte der Nacht.",
        // verb-first main clause (imperative) before the comma
        "Komm her, und hilf mir.",
        // the word after the und is a homograph of a verb (adverb, article), the finite verb comes later
        "Im Nu war Rex an ihrer Seite, und gleich danach traten alle drei Paare ein.",
        "Coppelius trat hinzu, und eine blaue Flamme knisterte empor.",
        // second person plural is a homograph of the third person singular
        "Schon jetzt murrt das Volk allerorten, und lasset erst den Sommer kommen!",
        // a lead clause that starts with a conjunction is a deliberate series
        "Und ist nichts zurückgeblieben, und ist später die Gattin geworden.",
    ] {
        assert_silent(text, &[]);
    }
    // polite or old pronoun after the verb is a subject of its own
    assert_silent(
        "Er heiratet sie doch nicht, und meint Ihr, es sei gut?",
        &[allow(
            "OG-DE-ORTHO-0004",
            "entwurf",
            "the old address \"Ihr\" makes the hint read \"sie\" as a form of address",
        )],
    );
}

#[test]
fn qg4_p7_hyphen_before_inflected_adjective_is_reported_at_the_adjective() {
    reports(
        "Sie nannte es eine Himmel-schreiende Lüge.",
        "OG-DE-ORTHO-0055",
        "Himmel-schreiende",
        "himmelschreiende",
    );
    // R1-4: the noun + hyphen + adjective case is only a hint (hyphen as emphasis, § 45 (1)); the numeral case stays an error
    assert_eq!(
        all("Sie nannte es eine Himmel-schreiende Lüge.")
            .iter()
            .find(|(i, _, _, _)| *i == "OG-DE-ORTHO-0055")
            .map(|f| f.1),
        Some(Kind::Hint)
    );
    assert_eq!(
        all("Er baute eine zwei Meter-breite Tür ein.")
            .iter()
            .find(|(i, _, _, _)| *i == "OG-DE-ORTHO-0055")
            .map(|f| f.1),
        Some(Kind::Error)
    );
    reports(
        "Er baute eine zwei Meter-breite Tür ein.",
        "OG-DE-ORTHO-0055",
        "Meter-breite",
        "Meter breite",
    );
    reports(
        "Sie hatte drei Jahre-alte Zwillinge.",
        "OG-DE-ORTHO-0055",
        "Jahre-alte",
        "Jahre alte",
    );
    // the suggestion never reaches the noun
    for text in [
        "Sie nannte es eine Himmel-schreiende Lüge.",
        "Er baute eine zwei Meter-breite Tür ein.",
    ] {
        assert!(
            all(text)
                .iter()
                .all(|(i, _, m, _)| *i != "OG-DE-ORTHO-0055" || !m.contains(' ')),
            "{text}"
        );
    }
}

#[test]
fn qg4_p7_qg3_silent_cases_and_hard_counter_cases_stay_silent() {
    for text in [
        // QG3: the joined form is not a dictionary word, no evidence for the fix
        "Die Hand-gemachte Suppe schmeckte.",
        "Das war eine Meter-hohe Hecke.",
        "Er hat Hand-gemachte Suppe gekocht.",
        // no numeral in front of the unit
        "Sie baute eine Meter-breite Tür ein.",
        // a capitalised colour at the sentence start is hyphenated correctly
        "Schwarz-weiße Katzen sprangen über den Zaun.",
        // the first member is a name
        "Er kaufte das Anna-gemachte Kleid.",
    ] {
        assert_silent(text, &[]);
    }
    // the through-coupling of a real hyphenated word stays
    reports_any("Er arbeitete in der Au-pair Agentur.", "OG-DE-ORTHO-0055");
}

#[test]
fn qg4_p3_comma_between_focus_particle_and_subjunction_is_a_hint() {
    for text in [
        "„Nur, wenn du kommst, bleibe ich“, sagte sie.",
        "Er schwieg. Erst, wenn die Sonne unterging, sprach er.",
        "Erst, wenn die Sonne untergeht, beginnt das Fest.",
    ] {
        let found = all(text);
        let hint = found
            .iter()
            .find(|(i, _, _, _)| *i == "OG-DE-KOMMA-0097")
            .unwrap_or_else(|| panic!("{text}: hint expected, found {found:?}"));
        assert_eq!(hint.1, Kind::Hint, "{text}");
        assert_eq!(hint.2, ",", "{text}");
        assert!(
            hint.3.is_empty(),
            "no replacement: the particle may belong to the main clause"
        );
    }
}

#[test]
fn qg4_p3_counter_cases_stay_silent() {
    for text in [
        // the correct placement of the comma in front of the particle
        "Ich bleibe, auch wenn es regnet.",
        "Erst wenn die Sonne untergeht, beginnt das Fest.",
        // formulaic subordinate clause without a finite verb (§ 73 2.5.4)
        "Ich bleibe, auch, wenn nötig.",
        // no subjunction after the comma
        "Auch, das ist wahr.",
        "Sie sprach erst, dann lachte sie.",
        // R2-2: behind a comma the hint stays silent
        "Ich bleibe, auch, wenn es regnet.",
        "Sie lachte, nur, weil er stolperte.",
        "Er half ihr, selbst, wenn sie ihn nicht darum bat.",
        // R1-7: in the middle of a clause the comma after the particle is the E5 (3) variant
        "Ich bleibe auch, wenn es regnet.",
        "Er kam meist nur, wenn er gerufen wurde.",
        // a word that is only homograph of a focus particle in a list
        "Er hielt die Wand gerade, weil er sie prüfte.",
        // not a closed-class subjunction
        "Sie sah nur, wie er ging.",
    ] {
        assert_silent(text, &[]);
    }
}

#[test]
fn qg4_p6_nominalised_adjective_before_a_relative_clause() {
    // after an indefinite pronoun the capital letter is reported (R1-3); ORTHO-0025 reports the same span and suggestion for these sentences
    for (text, word, fix) in [
        ("Sie wollte etwas neues, das ihr half.", "neues", "Neues"),
        ("Er hörte wenig neues, was ihn störte.", "neues", "Neues"),
        (
            "Er hörte alles schlimme, was ihn störte.",
            "schlimme",
            "Schlimme",
        ),
    ] {
        let found = all(text);
        assert!(
            found.iter().any(|(i, _, m, v)| {
                (*i == "OG-DE-GROSS-0015" || *i == "OG-DE-ORTHO-0025") && m == word && v == fix
            }),
            "{text}: {found:?}"
        );
    }
    // version 1 behaviour stays
    reports(
        "Er sagte genau das richtige.",
        "OG-DE-GROSS-0015",
        "richtige",
        "Richtige",
    );
}

#[test]
fn qg4_p6_counter_cases_stay_silent() {
    for text in [
        // a row of adjectives with an article after the comma
        "Sie suchte das alte, das verfallene Haus.",
        // a noun to refer to
        "Sie kaufte den Hut, den blauen, der dort lag.",
        // adjective before a noun, relative clause belongs to the noun
        "Er sah die richtige Antwort, die ihm half.",
        // already capitalised
        "Du sagst oft das Richtige, was ich hören will.",
        // R1-3: after an article the noun can be elided (antecedent in the context, also across a paragraph break)
        "Sie hatte drei Tassen. Sie nahm die blaue, die am Rand stand.",
        "Er sah die Kleider.

Sie wählte das kleine, das ihr gefiel.",
        "Sie wählte das kleine, das ihr gefiel.",
        // F11: „einzig-“ with its relative clause is reported (OG-DE-ORTHO-0025, fable_f11_tests.rs); other adjectives stay silent
        "Du sagst oft das richtige, was ich hören will.",
        // the clause after the comma is a main clause, not a relative clause
        "Er nahm das neue, die Frau lachte.",
    ] {
        assert_silent(text, &[]);
    }
}

#[test]
fn qg4_p5_case_of_later_conjuncts_under_one_preposition() {
    reports(
        "Er ging mit Anna und das Mädchen nach Hause.",
        "OG-DE-KASUS-0003",
        "das Mädchen",
        "dem Mädchen",
    );
    reports(
        "Das Rascheln von Papier und Blätter war zu hören.",
        "OG-DE-KASUS-0026",
        "Blätter",
        "Blättern",
    );
    reports(
        "Er blickte zu Hanna, Ben und das Fenster.",
        "OG-DE-KASUS-0003",
        "das Fenster",
        "dem Fenster",
    );
    reports(
        "Sie arbeitete für den Lehrer und dem Schüler.",
        "OG-DE-KASUS-0003",
        "dem Schüler",
        "den Schüler",
    );
    // the phrase directly after the preposition is still reported (version 1)
    reports_any("Er spielte mit Kinder und Hunden.", "OG-DE-KASUS-0026");
    reports(
        "Wir sprechen bei Freunde.",
        "OG-DE-KASUS-0026",
        "Freunde",
        "Freunden",
    );
}

#[test]
fn qg4_p5_counter_cases_stay_silent() {
    for text in [
        // correct case in every member
        "Er ging mit Anna und dem Mädchen nach Hause.",
        "Er blickte zu Hanna, Ben und dem Fenster.",
        "Sie sprach von Papier und Blättern.",
        "Sie arbeitete für den Lehrer und den Schüler.",
        // the member is the subject of a clause of its own (finite verb that agrees)
        "Er ging mit Anna und das Mädchen blieb zu Hause.",
        "Er ging mit Anna und die Kinder spielten im Garten.",
        // apposition after a comma, no "und"
        "Er sprach mit Anna, der Lehrerin.",
        // a genitive attribute follows the member
        "Er sprach mit Anna und dem Freund des Hauses.",
        // plural with equal dative form
        "Er ging mit Anna und Freunden heim.",
        // gapping: the phrase belongs to a noun, the second part is a coordinated clause part
        "Er füllte den Teller mit Suppe und das Glas mit Rotwein.",
        "Sie hob das Herz zu Gott und die Faust auf den Feind.",
        "Sie sah Spielstunden mit den Kindern und keine Eintragungen in die Hefte.",
        // a list behind a fixed phrase is not governed by the preposition
        "Sie schritten zu Fuß, Mann und Weib und die größeren Kinder.",
        // the member is the object of a verb behind it
        "Er fiel zu ihren Füßen und mein Leben aushauchen.",
        // a second preposition starts a new phrase
        "Er sprach mit Anna und nach einer Weile mit Ben.",
    ] {
        assert_silent(text, &[]);
    }
}

#[test]
#[ignore = "debug helper"]
fn qg4_debug_findings() {
    for t in std::env::var("QG4_TEXTS").unwrap_or_default().split('|') {
        if !t.is_empty() {
            eprintln!("{t} => {:?}", all(t));
        }
    }
}

#[test]
fn qg4_p4_genitive_of_a_name_without_apostrophe() {
    for (text, name) in [
        ("Max schiefes Grinsen verschwand.", "Max"),
        ("Moritz ruhige Stimme klang vom Flur herüber.", "Moritz"),
        ("Hans Mundwinkel zuckten.", "Hans"),
        ("Hans neues Auto stand vor der Tür.", "Hans"),
        // version 1 behaviour stays
        ("Hans Auto stand vor der Tür.", "Hans"),
    ] {
        reports(text, "OG-DE-ZEICHEN-0044", name, &format!("{name}\u{2019}"));
        assert_eq!(
            all(text)
                .iter()
                .find(|(i, _, _, _)| *i == "OG-DE-ZEICHEN-0044")
                .map(|f| f.1),
            Some(Kind::Error),
            "{text}"
        );
    }
}

#[test]
fn qg4_p4_name_without_s_is_only_a_hint() {
    for (text, name) in [
        ("Er achtete Timo kritischen Blick nicht.", "Timo"),
        ("Sie bewunderte Hanna ruhigen Mut.", "Hanna"),
    ] {
        let found = all(text);
        let hint = found
            .iter()
            .find(|(i, _, _, _)| *i == "OG-DE-ZEICHEN-0044")
            .unwrap_or_else(|| panic!("{text}: hint expected, found {found:?}"));
        assert_eq!(hint.1, Kind::Hint, "{text}");
        assert_eq!(hint.2, name, "{text}");
        assert_eq!(hint.3, format!("{name}s"), "{text}");
    }
}

#[test]
fn qg4_p4_counter_cases_stay_silent() {
    for text in [
        // surname: a second name reading
        "Hans Meier kam spät.",
        // singular expression noun without adjective is an idiom
        "Er sah, wie Hans Hand anlegte.",
        // the noun is no possession or body noun: subject plus object
        "Er wusste, dass Hans Kuchen backt.",
        "Er gab Anna warmes Wasser.",
        // preposition or article before the name
        "Er kam mit Hans Auto.",
        // the right spelling
        "Hans\u{2019} Auto stand vor der Tür.",
        // R1-8: dative object (name) plus accusative object behind a ditransitive verb
        "Er zeigte Hans Hände voller Farbe.",
        "Sie schenkte Max schiefes Grinsen.",
        // dative object plus accusative object with a plural noun
        "Er stellte Max neue Freunde vor.",
        "Sie zeigte Max kritische Augen.",
    ] {
        assert_silent(text, &[]);
    }
}

#[test]
fn qg4_p2_g04_pronoun_between_verb_and_adverb() {
    for (text, word) in [
        ("Das erkennt man Kilometerweit.", "Kilometerweit"),
        ("Er hörte es Kilometerweit.", "Kilometerweit"),
        ("Man riecht das Kilometerweit.", "Kilometerweit"),
        // version 1 behaviour stays
        ("Er schwamm Kilometerlang.", "Kilometerlang"),
    ] {
        reports(text, "OG-DE-GROSS-0016", word, &word.to_lowercase());
    }
    for text in [
        // nominalisation behind an article homograph: capital letter is right
        "Er hörte das Leise im Raum.",
        // not an adverb of measure: the word behind the pronoun can be a name (dative), the condition of version 1 stays
        "Sie sah es Leise.",
        "Er drang ihn Extern auf.",
        // a noun in between is no pronoun
        "Er hörte Anna Kilometerweit.",
    ] {
        assert_silent(text, &[]);
    }
}

#[test]
fn qg4_p2_separated_particle_verb_and_compound_adjective_get_readings() {
    // particle plus finite verb in one word (verb-final clause): the comma before the clause is missing
    reports_any("Sie merkte wie er den Arm ausstreckte.", "OG-DE-KOMMA-0019");
    // the word is still unknown to the speller; the kernel only gets readings: a typo with a particle stays without readings
    // Not a correct sentence: the comma is missing too. A detection gap, pinned so that a change is noticed.
    assert_gap(
        "Sie merkte wie er den Arm ausstrekte.",
        &[],
        "entwurf",
        "missing comma before the clause; the misspelt verb has no reading",
    );
    // a fused form that equals the infinitive gets no finite reading: no comma finding for "mitkommen wollen"
    assert_only(
        "Sie sagte er werde mitkommen wollen.",
        &["OG-DE-KOMMA-0011"],
        &[],
    );
    // compound adjective: head form with adjective readings only
    reports(
        "Er sprach von seinem himmelblauem Plan.",
        "OG-DE-KONGRUENZ-0002",
        "himmelblauem",
        "himmelblauen",
    );
    assert_silent("Er sprach von seinem himmelblauen Plan.", &[]);
    // a head with readings of other word classes gives no reading (zornige: noun and adjective forms)
    assert_silent("Er sprach von seinem xyzzyblauem Plan.", &[]);
}

#[test]
fn qg4_r1_1_coordinated_subject_is_not_a_clause_link() {
    for text in [
        "Der Bauer und sein Knecht hoben den Sack, und trugen ihn in die Scheune.",
        "Anna und ihr Bruder liefen zum Fluss, und sprangen hinein.",
        // R2-1: the first verb is a homograph ("stand"): the und after it is a predicate coordination, not part of the subject
        "Er stand auf und ging zur Tür, und setzte sich dort hin.",
        // "der" before a feminine noun is a dative object, the shared subject stays
        "Er stand auf, und half der Frau auf die Bank.",
    ] {
        reports(text, "OG-DE-KOMMA-0047", ",", "");
    }
    for text in [
        // two main clauses with different subjects
        "Der Bauer hob den Sack, und sein Knecht trug ihn fort.",
        "Der Bauer und sein Knecht hoben den Sack, und dann kam der Regen.",
        // verb-first clause with a masculine subject (optional item: poetic inversion)
        "Es war Nacht, und blies der Wind kalt über das Feld.",
        // an "und" after the finite verb is a coordination of objects before the comma: still only same-subject chains count
        "Der Bauer hob den Sack und die Kiste, und sein Knecht trug beides fort.",
    ] {
        assert_silent(text, &[]);
    }
}

#[test]
fn qg4_r1_2_ellipsis_hyphen_series_is_silent() {
    for text in [
        "Sie lag mit diesem mühe- und sorgenvollen Amt.",
        "Er trug es diesem gefahr- und beschwerdevollen Amte.",
    ] {
        assert_silent(text, &[]);
    }
    // the plain adjective after a preposition is still reported
    reports_any("Er sprach mit klaren Kopf.", "OG-DE-KONGRUENZ-0004");
}

#[test]
fn qg4_r1_5_particle_verb_without_replacement_after_coordination() {
    // no meaning-changing replacement behind a coordination; hint only
    for (id, kind, _, replacement) in all("Er ausstreckte den Arm und nahm die Tasche.") {
        if id == "OG-DE-VERB-0070" {
            assert_eq!(kind, Kind::Hint);
            assert!(replacement.is_empty());
        }
    }
    // a single clause keeps the replacement
    reports(
        "Er ausstreckte den Arm.",
        "OG-DE-VERB-0070",
        "ausstreckte",
        "streckte den Arm aus",
    );
}

#[test]
fn qg4_r1_8_name_on_ce_takes_the_apostrophe() {
    reports(
        "Joyce schiefes Grinsen verschwand.",
        "OG-DE-ZEICHEN-0044",
        "Joyce",
        "Joyce\u{2019}",
    );
}

#[test]
fn qg4_r2_4_verb_search_ends_at_the_clause_boundary() {
    // the verb of the main clause is not the verb of the dass clause: the name is a genitive attribute
    reports(
        "Er zeigte, dass Max schiefes Grinsen verschwand.",
        "OG-DE-ZEICHEN-0044",
        "Max",
        "Max\u{2019}",
    );
    reports(
        "Sie sagte, Hans Mundwinkel zuckten.",
        "OG-DE-ZEICHEN-0044",
        "Hans",
        "Hans\u{2019}",
    );
    // the dative object stays silent in the same clause, also with "sagen" (dative is optional in its frame)
    for text in [
        "Er zeigte Hans Hände voller Farbe.",
        "Er sagte Hans Worte voller Trost.",
    ] {
        assert_silent(text, &[]);
    }
}

#[test]
fn qg4_r2_3_paragraph_change_starts_the_sentence_for_particle_verbs() {
    // a paragraph without final mark in front ("Kapitel 3"): same result as the paragraph alone
    for text in ["Sie ankam spät.", "Er aufstand und ging hinaus."] {
        let alone = all(text);
        let windowed = all(&format!("Kapitel 3\n\n{text}"));
        let has = |v: &Vec<(&'static str, Kind, String, String)>| {
            v.iter().any(|(i, _, _, _)| *i == "OG-DE-VERB-0021")
        };
        assert!(has(&alone), "{text}: {alone:?}");
        assert!(has(&windowed), "{text}: {windowed:?}");
    }
}
