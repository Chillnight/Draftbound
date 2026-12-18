// KONGRUENZ-ABSTAND: regression tests of OG-DE-KONGRUENZ-0064 and -0065 with the real lexicon (as in w75_tests.rs). All sentences are invented.
// Each positive test names one behaviour; the negative tests collect the hard counter cases of one class (typical traps, not easy cases).
use super::super::w75_tests::lexikon;
use crate::contract::Region;
use crate::rules::RULES;

fn rule_ids(text: &str) -> Vec<&'static str> {
    let lexicon = lexikon();
    let (_segmentation, raw) =
        crate::check_text_epoche(text, Region::De, &lexicon, 0, crate::rules::EPOCHE_MODERN);
    raw.iter()
        .filter_map(|finding| RULES.get(finding.rule as usize).map(|rule| rule.id))
        .collect()
}

fn reported(text: &str) -> bool {
    rule_ids(text)
        .iter()
        .any(|id| matches!(*id, "OG-DE-KONGRUENZ-0064" | "OG-DE-KONGRUENZ-0065"))
}

fn assert_reported(rule: &str, texts: &[&str]) {
    for text in texts {
        assert!(rule_ids(text).contains(&rule), "{rule} expected: {text}");
    }
}

fn assert_silent(texts: &[&str]) {
    for text in texts {
        assert!(
            !reported(text),
            "no report expected: {text}: {:?}",
            rule_ids(text)
        );
    }
}

#[test]
fn plural_subject_with_relative_clause_and_singular_verb() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &[
            "Die Kinder, die im Garten spielten, ist müde.",
            "Die Bücher, die ich letzte Woche gekauft habe, liegt auf dem Tisch.",
        ],
    );
}

#[test]
fn singular_subject_with_relative_clause_and_plural_verb() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &["Das Haus, das am Ende der Straße steht, gehören meinem Onkel."],
    );
}

#[test]
fn subordinate_clause_with_the_verb_at_the_end() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &[
            "Ich weiß, dass die Kinder, die gestern hier waren, nicht kommt.",
            "Weil die Gäste, die eingeladen waren, nicht kommt, fiel die Feier aus.",
        ],
    );
}

#[test]
fn apposition_and_subordinate_insertion() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &[
            "Der Direktor, ein strenger Mann, kommen jeden Morgen vorbei.",
            "Die Kinder, wenn sie müde sind, schläft sofort ein.",
        ],
    );
}

#[test]
fn elliptical_subjunction_part_is_an_insertion() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &["Mein Vater, wie immer pünktlich, kommen um acht."],
    );
}

#[test]
fn auxiliary_with_participle_is_a_perfect_tense() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &["Der Bürgermeister, ein Mann mit vielen Ideen, haben das Fest eröffnet."],
    );
}

#[test]
fn article_is_judged_by_its_noun_phrase_not_as_a_pronoun() {
    // "das Buch" is a singular noun phrase and no second subject for a plural verb; its article alone (demonstrative "das") must not count.
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &["Der Lehrer, der dort steht, kaufen das Buch."],
    );
}

#[test]
fn singular_subject_with_attribute_and_plural_verb() {
    assert_reported(
        "OG-DE-KONGRUENZ-0065",
        &[
            "Der Lehrer von den Kindern sind sehr streng.",
            "Das Auto mit den roten Streifen gehören meiner Schwester.",
        ],
    );
}

#[test]
fn genitive_attribute_with_a_possessive_determiner() {
    assert_reported(
        "OG-DE-KONGRUENZ-0065",
        &["Der Freund meines Bruders kommen morgen."],
    );
}

#[test]
fn agreement_error_in_direct_speech_is_reported_too() {
    // G35/G40: a missing agreement has no attested colloquial variant.
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &["„Die Kinder, die im Garten spielten, ist müde“, sagte er."],
    );
}

#[test]
fn object_in_the_prefield_is_no_mismatch() {
    assert_silent(&[
        "Die Kinder, die im Garten spielten, sieht der Lehrer nicht.",
        "Die Bücher, die ich gekauft habe, liest mein Bruder gern.",
        "Die Kinder, die dort spielen, sieht man kaum.",
        "Das Haus, das am Ende der Straße steht, kaufen die Nachbarn nächstes Jahr.",
        "Ich glaube, dass die Kinder, die dort spielen, der Lehrer nie beachtet.",
    ]);
}

#[test]
fn nested_relative_clause_is_no_insertion() {
    // The inner relative clause has no verb of its own; the part after it still belongs to the outer relative clause.
    assert_silent(&[
        "Die Gespräche, die er mit den Kollegen, die am Tisch saßen, führte, überzeugten mich.",
        "Das Buch, das ich dem Mann, der dort wohnt, geliehen habe, ist verschwunden.",
        "Die Frau, die den Hund, der bellte, streicheln wollte, wurde gebissen.",
    ]);
}

#[test]
fn chain_of_insertions_ending_in_a_relative_clause_is_no_verb_part() {
    // The last part is a relative clause of its own; its verb belongs to the relative pronoun, not to the first subject.
    assert_silent(&[
        "Glaubst du, dass der Wirt, der dort steht, dass der in die Stadt gezogen ist, hier die Nachbarn, die sich nicht darum drängten, ärgern?",
        "Er sagte, dass der Mann, der kam, dort drüben die Frauen, die sich nicht drängten, rief.",
    ]);
}

#[test]
fn coordination_in_the_verb_part_can_add_a_subject() {
    assert_silent(&[
        "Ich glaube, dass der Mann, der gerade kam, und die Frau bald gehen.",
        "Er meinte, dass sein Bruder, der in Köln wohnt, sowie seine Schwestern kommen.",
        "Sie hofften, dass die Zeit, die sie hatten, aber nicht reichen würde.",
    ]);
}

#[test]
fn plural_name_with_a_singular_apposition_takes_the_singular() {
    // Sense agreement of names of states, bands and works: the lexicon reading of the name must not decide.
    assert_silent(&[
        "Die Philippinen, ein Inselstaat in Südostasien, liegt weit weg.",
        "Die Niederlande, ein kleines Land am Meer, ist flach.",
        "Die Vereinigten Staaten, ein großes Land, ist weit entfernt.",
        "Die Beatles, eine Band aus Liverpool, ist berühmt.",
        "Die Rolling Stones, eine alte Rockband, ist noch immer auf Tour.",
        "Die Drei Musketiere, ein Roman von Dumas, ist spannend.",
        "Die Brüder Karamasow, ein langer Roman, ist schwer zu lesen.",
        "Die Buddenbrooks, ein Roman von Mann, ist lang.",
    ]);
}

#[test]
fn plural_subject_with_an_attribute_before_the_relative_clause() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &[
            "Die Kinder der Nachbarn, die dort wohnen, ist müde.",
            "Die Bücher auf dem Tisch, die ich kaufte, liegt dort.",
            "Ich weiß, dass die Kinder der Nachbarn, die dort wohnen, nicht kommt.",
        ],
    );
}

#[test]
fn singular_subject_with_an_attribute_before_the_relative_clause() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &[
            "Das Kind der Nachbarn, das dort wohnt, sind müde.",
            "Der Lehrer der Kinder, der dort wohnt, sind müde.",
        ],
    );
}

#[test]
fn noun_phrase_with_a_comparative_adjective_before_the_head() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &[
            "Die älteren Kinder, die dort spielen, ist müde.",
            "Ich weiß, dass die älteren Kinder, die dort spielen, nicht kommt.",
        ],
    );
}

#[test]
fn quantities_with_an_attribute_before_the_relative_clause_keep_the_variants() {
    assert_silent(&[
        "Die Hälfte der Kinder, die dort spielen, sind müde.",
        "Ein Teil der Schüler, die gefehlt haben, sind krank.",
        "Eine Gruppe von Touristen, die dort wartet, sind müde.",
        "Die Mehrheit der Abgeordneten, die anwesend waren, stimmen dafür.",
        "Die Kinder der Nachbarn, die dort wohnen, sind müde.",
        "Das Kind der Nachbarn, das dort wohnt, ist müde.",
        "Die älteren Kinder, die dort spielen, sind müde.",
        "Die Kinder der Nachbarn, die dort wohnen, sieht der Lehrer nicht.",
    ]);
}

#[test]
fn indefinite_pronoun_or_substantivised_adjective_is_no_sure_subject() {
    // The widened opening (adjective, attribute) must not admit what subjekt_ab refuses: phrases with an indefinite pronoun and substantivised adjectives.
    assert_silent(&[
        "Ein Reisender, wie immer müde, haben das Hotel verlassen.",
        "Alle Alten, wie immer müde, ist schon gegangen.",
        "Manche Kranke, wie immer müde, kommen später.",
        "Viele Kinder der Nachbarn, die dort wohnen, ist müde.",
    ]);
}

#[test]
fn ordinary_plural_noun_with_an_apposition_is_still_reported() {
    assert_reported(
        "OG-DE-KONGRUENZ-0064",
        &[
            "Die Nachbarn, zwei freundliche Rentner, kommt oft vorbei.",
            "Die Nachbarn, die gegenüber wohnen, kommt oft vorbei.",
        ],
    );
}

#[test]
fn list_of_noun_phrases_is_no_apposition() {
    assert_silent(&[
        "Mein Vater, ein Lehrer, meine Mutter, eine Ärztin, wohnen in Köln.",
        "Der Hund, die Katze, die Maus gehören zusammen.",
        "Tom, mein Bruder, und Anna, meine Schwester, kommen morgen.",
    ]);
}

#[test]
fn copula_with_a_predicate_noun_may_follow_the_predicate() {
    assert_silent(&[
        "Mein Interesse an diesem Brief waren Information und Kommunikation.",
        "Das Problem, das wir hatten, waren die hohen Kosten.",
        "Das Haus, das du siehst, sind Ruinen.",
        "Das Schönste an der Stadt sind die alten Brücken.",
    ]);
}

#[test]
fn quantities_and_collectives_keep_the_duden_variants() {
    assert_silent(&[
        "Die Hälfte der Kinder sind krank.",
        "Die Mehrheit der Abgeordneten stimmen dafür.",
        "Der Rest der Gäste gingen nach Hause.",
        "Eine Gruppe von Touristen, die den Berg besteigen wollten, wurden vom Regen überrascht.",
        "Die Mehrzahl der Kinder, die gefehlt haben, sind krank.",
    ]);
}

#[test]
fn imperative_and_exclamation_are_no_statement() {
    assert_silent(&[
        "Der Mann, der dort steht, geh weg!",
        "Die Kinder, die dort spielen, kommt herein!",
        "Kinder, die im Garten spielen, kommt jetzt herein!",
    ]);
}

#[test]
fn correct_sentences_with_an_insertion_stay_silent() {
    assert_silent(&[
        "Die Kinder, die im Garten spielten, sind müde.",
        "Das Haus, das am Ende der Straße steht, gehört meinem Onkel.",
        "Ich weiß, dass die Kinder, die gestern hier waren, nicht kommen.",
        "Die Kinder, wenn sie müde sind, schlafen sofort ein.",
        "Der Lehrer von den Kindern ist sehr streng.",
        "Die Freunde meines Bruders kommen morgen.",
        "Die Kinder, das ist klar, sind müde.",
    ]);
}

/// Development aid: prints the agreement rules per sentence of a TSV file (columns id, kind, category, sentence, ...); set AD_SENTENCES to the path.
#[test]
#[ignore]
fn debug_sentences() {
    let Ok(file) = std::env::var("AD_SENTENCES") else {
        return;
    };
    let content = std::fs::read_to_string(file).expect("readable file");
    for line in content.lines().skip(1) {
        let columns: Vec<&str> = line.split('\t').collect();
        if let [id, _, _, sentence, ..] = columns.as_slice() {
            let ids: Vec<&str> = rule_ids(sentence)
                .into_iter()
                .filter(|rule| rule.contains("KONGRUENZ") || rule.contains("AGREE"))
                .collect();
            println!("R\t{id}\t{}", ids.join(","));
        }
    }
}
