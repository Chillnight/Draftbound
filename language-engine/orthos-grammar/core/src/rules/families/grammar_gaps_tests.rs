// W7 GRAMMATIK-LUECKEN stage B: behaviour and edge cases of the new and extended rules (synthetic sentences only).
use crate::contract::{Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

fn lexicon() -> CoreLexicon {
    let path = |name: &str| {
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
        std::fs::read(path("german.dict")).unwrap_or_default(),
        std::fs::read(path("german_synth.dict")).unwrap_or_default(),
        rows,
    )
    .expect("load dictionary, synthesis and seed rows")
}

fn findings_of(text: &str, rule: &str) -> Vec<(Kind, String, Vec<String>)> {
    let lex = lexicon();
    let (_seg, raw) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    raw.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == rule))
        .map(|b| {
            (
                b.kind,
                text.get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
                b.replacements.iter().map(|r| r.value.clone()).collect(),
            )
        })
        .collect()
}

/// The rule reports `marked` as an error; if `replacement` is given, it is among the offered replacements.
fn reports(text: &str, rule: &str, marked: &str, replacement: Option<&str>) {
    let found = findings_of(text, rule);
    assert!(
        found.iter().any(|(k, m, r)| *k == Kind::Error
            && m == marked
            && replacement.is_none_or(|x| r.iter().any(|v| v == x))),
        "{text}: {rule} on {marked:?} -> {replacement:?} expected, found {found:?}"
    );
}

fn stays_silent(text: &str, rule: &str) {
    let found = findings_of(text, rule);
    assert!(
        found.is_empty(),
        "{text}: {rule} should stay silent, found {found:?}"
    );
}

#[test]
fn dative_reflexive_before_an_accusative_object() {
    for (text, marked, expected) in [
        ("Ich wasche mich die Hände.", "mich", "mir"),
        ("Ich kann mich das nicht vorstellen.", "mich", "mir"),
        ("Ich merke mich die Telefonnummer nicht.", "mich", "mir"),
    ] {
        reports(text, "OG-DE-KASUS-0062", marked, Some(expected));
    }
    for text in [
        "Ich wasche mich.",
        "Er ließ mich die Hände waschen.",
        "Ich stelle mich dem Chef vor.",
        "Sie wäscht ihn und mich gründlich.",
        "Er sah mich das Buch holen.",
        "„Ich wasche mich jeden Morgen die Hände“, sagte er.",
    ] {
        stays_silent(text, "OG-DE-KASUS-0062");
    }
}

#[test]
fn dative_pronoun_beside_a_verb_that_is_only_reflexive() {
    for (text, marked, expected) in [
        ("Ich habe mir erkältet.", "mir", "mich"),
        ("Du hast dir geirrt.", "dir", "dich"),
        ("Ich habe mir im Wald verlaufen.", "mir", "mich"),
        ("Ich beeile mir.", "mir", "mich"),
    ] {
        reports(text, "OG-DE-KASUS-0063", marked, Some(expected));
    }
    for text in [
        "Ich habe mir die Erkältung geholt.",
        "Ich bedanke mich bei dir.",
        "Das gefällt mir.",
        "Sie hat sich bei mir bedankt.",
        "Ich habe mir ein Buch gekauft.",
    ] {
        stays_silent(text, "OG-DE-KASUS-0063");
    }
}

#[test]
fn reflexive_pronoun_of_the_wrong_person() {
    reports(
        "Ich schäme dich für mein Verhalten.",
        "OG-DE-KASUS-0064",
        "dich",
        Some("mich"),
    );
    reports(
        "Er hat mich gestern erkältet.",
        "OG-DE-KASUS-0064",
        "mich",
        Some("sich"),
    );
    reports(
        "Die Kinder bedankten uns bei der Lehrerin.",
        "OG-DE-KASUS-0064",
        "uns",
        Some("sich"),
    );
    // direct speech: no colloquial variant, so the rule runs there as well
    reports(
        "„Ich schäme dich für mein Verhalten“, sagte er.",
        "OG-DE-KASUS-0064",
        "dich",
        Some("mich"),
    );
    for text in [
        "Ich schäme mich.",
        "Wir bedanken uns.",
        "Er und ich bedanken uns.",
        "Du erholst dich gut.",
        "Er hat sich gestern erkältet.",
    ] {
        stays_silent(text, "OG-DE-KASUS-0064");
    }
}

#[test]
fn unambiguous_pronoun_in_the_wrong_case_after_a_preposition() {
    reports(
        "Ohne dir wäre ich verloren.",
        "OG-DE-KASUS-0065",
        "dir",
        Some("dich"),
    );
    for text in [
        "Sie ging, ohne ihm zu antworten.",
        "Das Geschenk ist für ihn.",
        "Mit mir wollte niemand reden, auch nicht heute.",
        "Ohne dich wäre ich verloren.",
        "„Ohne dir wäre ich vollkommen verloren“, sagte er.",
    ] {
        stays_silent(text, "OG-DE-KASUS-0065");
    }
}

#[test]
fn indefinite_pronoun_with_a_nominalised_adjective() {
    reports(
        "Es gibt nichts Neue unter der Sonne.",
        "OG-DE-KONGRUENZ-0062",
        "Neue",
        Some("Neues"),
    );
    reports(
        "Etwas Besondere ist passiert.",
        "OG-DE-KONGRUENZ-0062",
        "Besondere",
        Some("Besonderes"),
    );
    for text in [
        "Er gab ihr etwas Liebe.",
        "Alles Gute zum Geburtstag.",
        "Er wünschte ihr nichts Neues.",
        "Sie brauchte viel Ruhe und wenig Weite.",
    ] {
        stays_silent(text, "OG-DE-KONGRUENZ-0062");
    }
}

#[test]
fn relative_pronoun_after_a_preposition() {
    reports(
        "Der Mann, mit der ich sprach, war nett.",
        "OG-DE-KONGRUENZ-0063",
        "der",
        Some("dem"),
    );
    reports(
        "Die Frau, für der ich arbeite, ist streng.",
        "OG-DE-KONGRUENZ-0063",
        "der",
        Some("die"),
    );
    for text in [
        "Der Mann, mit dem ich sprach, war nett.",
        "Die Frau, mit der ich sprach, war nett.",
        "Das Mädchen, mit der ich sprach, lachte.",
        "Der Mann, mit der Frau sprach, ging.",
        "Die Männer, mit denen wir arbeiten, kamen.",
        "„Der Mann, mit der ich sprach, war nett“, sagte sie.",
    ] {
        stays_silent(text, "OG-DE-KONGRUENZ-0063");
    }
}

#[test]
fn main_clause_with_the_finite_auxiliary_at_the_end() {
    reports(
        "Er das Buch gelesen hat.",
        "OG-DE-STELLUNG-0022",
        "Er das Buch gelesen hat",
        Some("Er hat das Buch gelesen"),
    );
    reports(
        "Wir gestern ins Kino gegangen sind.",
        "OG-DE-STELLUNG-0022",
        "Wir gestern ins Kino gegangen sind",
        Some("Wir sind gestern ins Kino gegangen"),
    );
    reports(
        "„Er das Buch gelesen hat“, sagte sie.",
        "OG-DE-STELLUNG-0022",
        "Er das Buch gelesen hat",
        None,
    );
    for text in [
        "Er hat das Buch gelesen.",
        "Er sagte, dass sie das Buch gelesen hat.",
        "Das Buch gelesen hat er nicht.",
        "Sie wusste, er das Buch gelesen zu haben.",
    ] {
        stays_silent(text, "OG-DE-STELLUNG-0022");
    }
}

#[test]
fn reflexive_lists_of_the_older_rules_are_extended() {
    // KASUS-0054: preposition before the participle; verb added to the list
    reports(
        "Sie haben um die Kinder gekümmert.",
        "OG-DE-KASUS-0054",
        "gekümmert",
        None,
    );
    reports(
        "Ich orientiere an der Karte.",
        "OG-DE-KASUS-0054",
        "orientiere",
        None,
    );
    reports(
        "„Wir orientieren an der Karte und gehen dann weiter“, sagte er.",
        "OG-DE-KASUS-0054",
        "orientieren",
        None,
    );
    stays_silent(
        "Sie haben sich um die Kinder gekümmert.",
        "OG-DE-KASUS-0054",
    );
    // KASUS-0055: "sie" instead of "sich" only with a subject directly before the verb
    reports(
        "Die Männer weigerten sie, den Befehl auszuführen.",
        "OG-DE-KASUS-0055",
        "sie",
        Some("sich"),
    );
    stays_silent(
        "Die Männer weigerten sich, den Befehl auszuführen.",
        "OG-DE-KASUS-0055",
    );
    stays_silent("Dann weigerten sie den Befehl.", "OG-DE-KASUS-0055");
}

#[test]
fn double_object_verbs_with_sie_and_imperatives() {
    reports(
        "Er zeigte sie den Weg.",
        "OG-DE-KASUS-0030",
        "sie",
        Some("ihr"),
    );
    reports(
        "Gib mich das Buch!",
        "OG-DE-KASUS-0030",
        "mich",
        Some("mir"),
    );
    for text in [
        "Dann gab sie das Buch zurück.",
        "Er zeigte ihr den Weg.",
        "Gib mir das Buch!",
        "Sie gab ihm das Buch zurück.",
    ] {
        stays_silent(text, "OG-DE-KASUS-0030");
    }
}

#[test]
fn accusative_verb_with_a_dative_pronoun_and_an_adverbial() {
    reports(
        "Sie besucht ihm jeden Sonntag.",
        "OG-DE-KASUS-0031",
        "ihm",
        Some("ihn"),
    );
    reports(
        "Sie begleitet mir zum Bahnhof.",
        "OG-DE-KASUS-0031",
        "mir",
        Some("mich"),
    );
    reports(
        "Wir laden ihnen zur Feier ein.",
        "OG-DE-KASUS-0031",
        "ihnen",
        Some("sie"),
    );
    for text in [
        "Sie besucht ihn jeden Sonntag.",
        "Er bringt mir jeden Tag Blumen.",
        "Er hilft mir am Sonntag.",
        "Sie besucht ihm Blumen.",
    ] {
        stays_silent(text, "OG-DE-KASUS-0031");
    }
}

#[test]
fn indirect_question_with_verb_second_and_three_words() {
    reports(
        "Er fragte, wo wohnt sie.",
        "OG-DE-STELLUNG-0012",
        "wo wohnt sie",
        Some("wo sie wohnt"),
    );
    reports(
        "Ich weiß nicht, was ist das.",
        "OG-DE-STELLUNG-0012",
        "was ist das",
        None,
    );
    for text in [
        "Sag mir, wo er wohnt.",
        "Er fragte: Wo wohnt sie?",
        "Ich weiß nicht, was das ist.",
    ] {
        stays_silent(text, "OG-DE-STELLUNG-0012");
    }
}

#[test]
fn separated_particle_at_the_end_of_a_subordinate_clause() {
    reports(
        "Als wir kamen an, war es dunkel.",
        "OG-DE-STELLUNG-0003",
        "kamen an",
        Some("ankamen"),
    );
    reports(
        "Er sagt, dass wir kamen an.",
        "OG-DE-STELLUNG-0003",
        "kamen an",
        Some("ankamen"),
    );
    for text in [
        "Als wir ankamen, war es dunkel.",
        "Als wir ankamen, hörten wir Musik.",
        "Als wir plötzlich kamen, war es still.",
    ] {
        stays_silent(text, "OG-DE-STELLUNG-0003");
    }
}

#[test]
fn relative_pronoun_number_in_speech_and_verb_number_with_an_object() {
    reports(
        "„Ich kenne die Frau, der dort drüben am Fenster steht“, sagte er.",
        "OG-DE-KONGRUENZ-0032",
        "der",
        Some("die"),
    );
    stays_silent(
        "„Ich kenne den Mann, den ich helfe, schon lange“, sagte er.",
        "OG-DE-KONGRUENZ-0035",
    );
    reports(
        "Der Junge, der Äpfel verkaufen, ist mein Cousin.",
        "OG-DE-KONGRUENZ-0033",
        "verkaufen",
        Some("verkauft"),
    );
    for text in [
        "Die Kinder, die Äpfel verkaufen, sind laut.",
        "Der Junge, der Äpfel verkauft, ist mein Cousin.",
        "Die Frau, die Kinder lieben, ist nett.",
    ] {
        stays_silent(text, "OG-DE-KONGRUENZ-0033");
    }
}

#[test]
fn relative_pronoun_case_from_a_dative_verb_in_the_perfect() {
    reports(
        "Die Frau, die ich gestern geantwortet habe, ruft an.",
        "OG-DE-KONGRUENZ-0035",
        "die",
        Some("der"),
    );
    reports(
        "Die Freunde, die wir gedankt haben, kamen.",
        "OG-DE-KONGRUENZ-0035",
        "die",
        Some("denen"),
    );
    for text in [
        "Die Frau, der ich gestern geantwortet habe, ruft an.",
        "Die Frau, die gestern geantwortet hat, ruft an.",
        "Die Frau, die ich gestern gesehen habe, ruft an.",
    ] {
        stays_silent(text, "OG-DE-KONGRUENZ-0035");
    }
}

#[test]
fn false_alarm_classes_found_in_the_novel_candidates_stay_silent() {
    // coordinated subject with a personal pronoun: the subject is "wir"
    stays_silent(
        "Ich und noch ein paar Kameraden bückten uns zu den Getroffenen herab.",
        "OG-DE-KASUS-0064",
    );
    // transitive archaic use of benehmen (einem etwas benehmen)
    stays_silent("Das benahm mir jede Lebensfreudigkeit.", "OG-DE-KASUS-0063");
    // dative pronoun that opens a phrase with an attributive participle
    stays_silent(
        "Wie wir durch ihm nahestehende Personen erfahren, geht es weiter.",
        "OG-DE-KASUS-0065",
    );
    // demonstrative pronoun at the start of a verb-second clause in speech
    stays_silent(
        "„Alle Wetter, der setzt gut ein und trifft jeden Ton“, rief er laut.",
        "OG-DE-KONGRUENZ-0032",
    );
    stays_silent(
        "„Mein Gott, die hat ja selber nichts mehr im Haus“, sagte er.",
        "OG-DE-KONGRUENZ-0032",
    );
    // present participle after a copula is an adjective
    stays_silent(
        "Daß sie stehen blieb, war ihm im ersten Augenblicke störend.",
        "OG-DE-KASUS-0031",
    );
    // enumeration of prepositional phrases, not a relative clause
    stays_silent(
        "Er warf den letzten Blick auf die teuren Züge, auf den verstummten Mund.",
        "OG-DE-KONGRUENZ-0063",
    );
}

/// Review round 2: the accusative of time, duration, distance and measure is a construct (class of nouns), not a handful of words.
#[test]
fn adverbial_accusative_of_time_and_measure_is_no_second_object() {
    let silent: &[(&str, &[&str])] = &[
        (
            "OG-DE-KASUS-0062",
            &[
                "Sie nahm mich einen Moment in den Arm.",
                "Sie nahm mich einen Augenblick in den Arm.",
                "Er nahm mich eine Weile in den Arm.",
                "Er nahm dich einen ganzen Tag in den Arm.",
                "Sie nahm mich jeden Abend in den Arm.",
                "Er nahm mich letzten Sommer in den Arm.",
                "Er nahm mich eine Sekunde lang in den Arm.",
                "Er nahm mich einen Schritt weit in den Arm.",
                "Sie nahm mich ein Stück weit in den Arm.",
                "Er nahm mich zwei Stunden in den Arm.",
                "Er nahm mich einen langen Moment in den Arm.",
                "Sie nahm mich eine halbe Ewigkeit in den Arm.",
                "Er nahm mich ein gutes Stück weit mit sich.",
                "Sie nahm mich eine kleine Weile in den Arm.",
                "Er nahm dich eine ganze Zeitlang in den Arm.",
            ],
        ),
        (
            "OG-DE-KASUS-0030",
            &[
                "Er brachte sie ein Stück weit.",
                "Er brachte sie einen Moment lang nach Hause.",
                "Er brachte ihn ein Stück weit.",
                "Sie holte mich ein Stück weit ab.",
                "Er brachte mich einen Moment lang nach Hause.",
                "Er brachte ihn einen Schritt weiter.",
                "Er begleitete sie einen Kilometer weit.",
                "Er brachte sie eine Stunde lang nach Hause.",
                "Er brachte sie ein gutes Stück weit.",
                "Er brachte ihn eine halbe Ewigkeit lang nach Hause.",
                "Sie holte mich eine kleine Weile ab.",
                "Er brachte sie eine ganze Zeitspanne lang nach Hause.",
            ],
        ),
        (
            "OG-DE-KONGRUENZ-0062",
            &[
                "Es gab wenig Verdächtige.",
                "Es gibt viel Neue im Team.",
                "Wenig Verdächtige blieben übrig.",
                "Er kannte viel Fremde.",
                "Sie sah wenig Bekannte im Raum.",
            ],
        ),
    ];
    for (rule, texts) in silent {
        for text in *texts {
            stays_silent(text, rule);
        }
    }
    // The class does not hide real errors: an object noun of another class and a bare "Stück" keep the finding.
    reports(
        "Er gab ihn ein Stück Kuchen.",
        "OG-DE-KASUS-0030",
        "ihn",
        Some("ihm"),
    );
    reports(
        "Ich wasche mich die Hände.",
        "OG-DE-KASUS-0062",
        "mich",
        Some("mir"),
    );
    reports(
        "Wenig Neue kam hinzu.",
        "OG-DE-KONGRUENZ-0062",
        "Neue",
        Some("Neues"),
    );
}

/// Hard counter cases from the independent review: traps that the first, too easy counter cases did not contain.
#[test]
fn hard_counter_cases_stay_silent() {
    let silent: &[(&str, &[&str])] = &[
        // participle that belongs to two verbs (gehört: gehören / hören; genützt: nützen / nutzen)
        (
            "OG-DE-KONGRUENZ-0035",
            &[
                "Das Lied, das ich gestern gehört habe, war schön.",
                "Der Sänger, den ich gestern gehört habe, kam spät.",
                "Die Frau, die ich gestern gehört habe, sang leise.",
                "Das Wissen, das er genützt hat, war groß.",
            ],
        ),
        // adjective used as adverbial before another full verb, not the participle of a reflexive verb
        (
            "OG-DE-KASUS-0064",
            &[
                "Er hat mich entschlossen angesehen.",
                "Sie hat dich verliebt angesehen.",
                "Er hat uns entschlossen verteidigt.",
                "Sie hat mich verliebt angelächelt.",
                "Er hat mich erkältet im Bett gefunden.",
                "„Er hat mich entschlossen angesehen und kein Wort gesagt“, sagte sie.",
            ],
        ),
        (
            "OG-DE-KASUS-0063",
            &[
                "Er sah mir entschlossen in die Augen.",
                "Sie lächelte mir verliebt zu.",
                "Er schwor mir entschlossen Treue.",
            ],
        ),
        // accusative of the way or of time is an adverbial, no second object
        (
            "OG-DE-KASUS-0030",
            &[
                "Er brachte ihn den ganzen Weg nach Hause.",
                "Er schickte ihn den Berg hinauf.",
                "Ich bringe dich den Weg zurück.",
                "Sie brachte mich den ganzen Tag nach Hause.",
                "Er brachte sie den ganzen Weg nach Hause.",
                "Er schickte sie den langen Weg zurück.",
                "Er brachte sie das erste Mal nach Hause.",
            ],
        ),
        // seit as a subjunction opens a subordinate clause
        (
            "OG-DE-KASUS-0065",
            &[
                "Seit mich Anna kennt, lacht sie.",
                "Seit ihn die Polizei sucht, ist er weg.",
                "Er blieb, seit ihn niemand mehr sah.",
            ],
        ),
        // accusative of time, separable verb with another valence, alles/etwas as subject or degree adverb
        (
            "OG-DE-KASUS-0062",
            &[
                "Er nahm mich das erste Mal in den Arm.",
                "Sie nahm mich die ganze Nacht in den Arm.",
                "Er wusch mich die ganze Nacht.",
                "Heute nimmt mich alles mit.",
                "Das nimmt mich etwas mit.",
                "Es nimmt dich alles mit.",
                "Sie leistete mich jede Hilfe.",
            ],
        ),
        // neuter nouns with natural gender and diminutives take the pronoun of the natural gender
        (
            "OG-DE-KONGRUENZ-0063",
            &[
                "Das Baby, mit der ich sprach, lachte.",
                "Das Model, mit der ich arbeitete, ging.",
                "Das Mädel, mit der ich sprach, lachte.",
                "Das Persönchen, mit der ich sprach, schwieg.",
                "Das Fräulein, mit der ich sprach, lachte.",
            ],
        ),
        // viel/wenig plus a plural form is common in speech
        (
            "OG-DE-KONGRUENZ-0062",
            &["„Da waren viel Neue dabei, und auch wenig Fremde kamen“, sagte er."],
        ),
    ];
    for (rule, texts) in silent {
        for text in *texts {
            stays_silent(text, rule);
        }
    }
    // the constructs themselves are still found
    reports(
        "Er zeigte sie den Weg.",
        "OG-DE-KASUS-0030",
        "sie",
        Some("ihr"),
    );
    reports(
        "Die Freunde, die wir gedankt haben, kamen.",
        "OG-DE-KONGRUENZ-0035",
        "die",
        Some("denen"),
    );
}
