// W7-GrammatikEngine FEHLALARM-RK24N: regression tests (synthetic sentences, no passages from the author's text). Each test pins one behaviour that changed
// (old behaviour red, new behaviour green) together with hard counter cases that must keep reporting.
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

/// (kind, marked text) of every finding of the rule.
fn findings_of(text: &str, rule: &str) -> Vec<(Kind, String)> {
    let lex = lexicon();
    let (_segmentation, raw) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    raw.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == rule))
        .map(|b| {
            (
                b.kind,
                text.get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
            )
        })
        .collect()
}

fn reports_error(text: &str, rule: &str, marked: &str) {
    let found = findings_of(text, rule);
    assert!(
        found.iter().any(|(k, m)| *k == Kind::Error && m == marked),
        "{text}: {rule} on {marked:?} expected as an error, found {found:?}"
    );
}

fn reports_hint(text: &str, rule: &str, marked: &str) {
    let found = findings_of(text, rule);
    assert!(
        found.iter().any(|(k, m)| *k == Kind::Hint && m == marked),
        "{text}: {rule} on {marked:?} expected as a hint, found {found:?}"
    );
}

/// No error finding of the rule (a hint is allowed).
fn no_error(text: &str, rule: &str) {
    let found = findings_of(text, rule);
    assert!(
        found.iter().all(|(k, _)| *k != Kind::Error),
        "{text}: {rule} must not report an error, found {found:?}"
    );
}

fn silent(text: &str, rule: &str) {
    let found = findings_of(text, rule);
    assert!(
        found.is_empty(),
        "{text}: {rule} should stay silent, found {found:?}"
    );
}

const ORTHO_0001: &str = "OG-DE-ORTHO-0001";
const GROSS_0002: &str = "OG-DE-GROSS-0002";

#[test]
fn consistent_lower_case_message_is_a_style_device_with_a_chat_feature() {
    // An unquoted utterance whose sentence starts are all lower case (at least two) is chat style only with an independent chat feature:
    // a chat abbreviation, an emoticon or emoji, doubled punctuation.
    no_error("ich komme gleich. mach schon mal kaffee. lol", ORTHO_0001);
    no_error("ich bin müde :) gute nacht. bis morgen.", ORTHO_0001);
    no_error(
        "Sie schrieb: ok. bin gleich da. mach schon mal kaffee.",
        ORTHO_0001,
    );
    no_error(
        "Auf dem Display stand: wo bist du?? komme gleich runter.",
        ORTHO_0001,
    );
    // Hard counter cases: lower case alone is no evidence. Narrative prose with two forgotten capital letters, one lone lower case start, a capital start
    // after the colon.
    reports_error("Er kam. dann ging er. dann kam sie.", ORTHO_0001, "dann");
    reports_error("der Hund bellte. er rannte.", ORTHO_0001, "er");
    reports_error(
        "ich komme gleich. mach schon mal kaffee.",
        ORTHO_0001,
        "mach",
    );
    reports_error(
        "Er kam nach Hause. dann ging er schlafen.",
        ORTHO_0001,
        "dann",
    );
    reports_error(
        "Sie lachte laut. dann stand sie auf. sie ging hinaus.",
        ORTHO_0001,
        "dann",
    );
    reports_error(
        "Anna: Ich komme gleich. mach Kaffee. Das Wasser kocht.",
        ORTHO_0001,
        "mach",
    );
    reports_error(
        "Draußen wurde es dunkel. und dann hörten wir ein Geräusch an der Tür.",
        ORTHO_0001,
        "und",
    );
}

#[test]
fn text_start_in_a_lower_case_message_follows_the_same_exemption() {
    // GROSS-0002 asked no style exemption before; now it shares ORTHO-0001's (chat feature required).
    no_error("ich komme gleich. mach schon mal kaffee. lol", GROSS_0002);
    no_error("ich bin müde :) gute nacht. bis morgen.", GROSS_0002);
    // Lower case alone is no evidence: a lone sentence and a plain lower case message keep their finding.
    for text in [
        "ich komme morgen.",
        "ich komme gleich. mach schon mal kaffee.",
    ] {
        let found = findings_of(text, GROSS_0002);
        assert!(
            found.iter().any(|(_, m)| m == "ich"),
            "{text}: finding expected, found {found:?}"
        );
    }
    // Chat spans handed over by the caller exempt the line as before.
    crate::rules::chat::set(vec![(0, "ich komme morgen.".len() as u32)]);
    no_error("ich komme morgen.", GROSS_0002);
    crate::rules::chat::set(Vec::new());
}

#[test]
fn abbreviation_without_vowel_does_not_end_a_sentence() {
    // Hptm, Kdt, Kdr: unknown to the lexicon, no vowel: an abbreviation shape.
    no_error("Hptm. der Landespolizei übernahm den Fall.", ORTHO_0001);
    no_error(
        "Die Unterschrift stammt vom Kdt. der Wache und war echt.",
        ORTHO_0001,
    );
    no_error(
        "Der Brief des Kdr. und seiner Offiziere lag offen da.",
        ORTHO_0001,
    );
    // Hard counter cases: names the lexicon lacks have vowels and still end the sentence; a word ending in -cht is no abbreviation.
    reports_error(
        "Er rief nach Orvelorin. der Wächter kam sofort.",
        ORTHO_0001,
        "der",
    );
    reports_error(
        "Das Dorf hieß Thalmoor. es lag hinter dem Wald.",
        ORTHO_0001,
        "es",
    );
}

#[test]
fn abbreviation_words_handed_over_by_the_caller_do_not_end_a_sentence() {
    // "Insp" has vowels: only dictionary evidence from the caller (the word is the beginning of a dictionary word) can tell.
    let text = "Der Brief kam vom Insp. des Reviers.";
    let start = text.find("Insp").unwrap_or(0) as u32;
    assert!(
        findings_of(text, ORTHO_0001)
            .iter()
            .any(|(_, m)| m == "des"),
        "without the spans the lower case word after Insp. is reported"
    );
    crate::rules::abbreviation::set(vec![(start, start + 4)]);
    no_error(text, ORTHO_0001);
    // The spans belong to one text: a span at another place exempts nothing here.
    crate::rules::abbreviation::set(vec![(0, 3)]);
    assert!(findings_of(text, ORTHO_0001)
        .iter()
        .any(|(_, m)| m == "des"));
    crate::rules::abbreviation::set(Vec::new());
}

#[test]
fn prefixless_participle_of_a_velar_stem_in_speech_is_colloquial() {
    // G35/G40: mitkriegt, kocht, klaut (participle without ge- before g or k) are attested colloquial and dialect forms.
    silent("„Ich hab den Kuchen nie kocht, Alter.“", "OG-DE-VERB-0040");
    silent("„Der hat mir das Handy klaut, Alter.“", "OG-DE-VERB-0040");
    silent("„Hat der dich echt angrinst oder was?“", "OG-DE-VERB-0040");
    // Hard counter cases: other stems in speech and the same forms in narration stay errors.
    reports_error(
        "„Ich hab dich gestern anruft, Alter.“",
        "OG-DE-VERB-0040",
        "anruft",
    );
    reports_error(
        "„Der hat doch gestern wartet, Alter.“",
        "OG-DE-VERB-0040",
        "wartet",
    );
    reports_error(
        "Der Dieb hat ihm das Handy klaut.",
        "OG-DE-VERB-0040",
        "klaut",
    );
    reports_error(
        "Sie hat die Tür aufmacht und ist hinausgegangen.",
        "OG-DE-VERB-0040",
        "aufmacht",
    );
}

#[test]
fn comma_before_the_group_of_planen_and_vorhaben_is_only_a_hint() {
    // RW 2024 § 73 requires the comma for an infinite subordinate clause (E1); E2, E4 and the verbs of 2.5.5 (named with "z. B.") leave it open.
    // planen and vorhaben are not named there: a hint by analogy (precision before recall). KOMMA-0094 reports errors only and stays silent.
    reports_hint(
        "Sie planten im Herbst nach Italien zu fahren.",
        "OG-DE-KOMMA-0003",
        "planten",
    );
    reports_hint(
        "Sie hat geplant im Herbst nach Rom zu ziehen.",
        "OG-DE-KOMMA-0003",
        "geplant",
    );
    silent(
        "Die Königin plante den Pass von Eisenfeld noch vor dem Winter zu sichern.",
        "OG-DE-KOMMA-0094",
    );
    // Hard counter cases: hoffen and beschließen are shown with the comma in the source (E1) and stay errors, also object control, noun, adjective.
    reports_error(
        "Er hoffte den Zug noch zu erreichen.",
        "OG-DE-KOMMA-0003",
        "hoffte",
    );
    reports_error(
        "Er hat beschlossen sein Haus am See zu verkaufen.",
        "OG-DE-KOMMA-0003",
        "beschlossen",
    );
    reports_error(
        "Sie riet ihm früh ins Bett zu gehen.",
        "OG-DE-KOMMA-0003",
        "ihm",
    );
    reports_error(
        "Er hatte den Mut das Schloss zu betreten.",
        "OG-DE-KOMMA-0003",
        "Mut",
    );
    reports_error(
        "Maria verbietet ihrem Sohn nach draußen zu gehen.",
        "OG-DE-KOMMA-0003",
        "Sohn",
    );
}

#[test]
fn open_verbal_bracket_is_no_missing_comma_between_main_clauses() {
    // "wird er kommt": the first clause ends at the finite werden and has no infinitive; the error lies in the verb form (VERB-0072), not in a comma.
    silent("Morgen wird er kommt sie wartet schon.", "OG-DE-KOMMA-0062");
    silent("Morgen wird sie kommt ich gehe.", "OG-DE-KOMMA-0062");
    // Hard counter cases: two real main clauses, also after an erroneous verb form earlier in the first clause.
    reports_error(
        "Die Tür knarrte der Wind heulte.",
        "OG-DE-KOMMA-0062",
        "knarrte",
    );
    reports_error(
        "Der Hund bellte die Katze floh.",
        "OG-DE-KOMMA-0062",
        "bellte",
    );
    reports_error(
        "Im Herbst wird sie fährt er bleibt zu Hause.",
        "OG-DE-KOMMA-0062",
        "fährt",
    );
}

#[test]
fn name_with_adjective_from_the_closed_list_depends_on_the_meaning() {
    // G41: "die deutsche Bahn" can be the company or a generic railway: only a hint.
    reports_hint(
        "Sie reiste mit der deutschen Bahn nach Köln.",
        "OG-DE-GROSS-0023",
        "deutschen",
    );
    reports_hint(
        "Wir segelten über den atlantischen Ozean.",
        "OG-DE-GROSS-0023",
        "atlantischen",
    );
    // Institutions of three words stay errors (names.rs).
    reports_error(
        "Die technische Universität München hat geforscht.",
        "OG-DE-GROSS-0023",
        "technische",
    );
}

#[test]
fn bare_infinitive_with_zu_is_free_extended_group_is_an_error() {
    // RW 2024 § 73 E2: a bare zu-infinitive (no extension) may be read as a word group: the comma is free, also after hoffen and beschließen.
    for text in [
        "Sie hoffte zu gehen.",
        "Ich hoffe zu kommen.",
        "Er beschloss abzureisen.",
        "Sie hat beschlossen umzuziehen.",
        "Er hat bedauert zu gehen.",
    ] {
        no_error(text, "OG-DE-KOMMA-0003");
        no_error(text, "OG-DE-KOMMA-0094");
    }
    // The extended group (§ 73 E1) outside the verbs of 2.5.5 is an error as in the base.
    reports_error(
        "Sie hoffte ihren Freund in der Menge zu entdecken.",
        "OG-DE-KOMMA-0003",
        "hoffte",
    );
    reports_error(
        "Er beschloss das Haus am See zu verkaufen.",
        "OG-DE-KOMMA-0003",
        "beschloss",
    );
    reports_error(
        "Ich hoffe bald von Ihnen zu hören.",
        "OG-DE-KOMMA-0003",
        "hoffe",
    );
}
