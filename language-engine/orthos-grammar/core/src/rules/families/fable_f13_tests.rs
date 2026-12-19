// F13 (F13\STUFE-A.md, its rework STUFE-A-2.md, the release F13\FREIGABE-STUFE-A.md and its addendum NACHTRAG-FREIGABE-1.md):
// OG-DE-ORTHO-0025 (K2, the relative „was“), OG-DE-HINWEIS-0011 (step 3, no end mark before a sentence of its own) and OG-DE-KOMMA-0006
// (step 1, a full verb outside the list as the carrier, and an ellipsis or a dash before the closing mark). One block per step. All
// sentences are synthetic; the only name is the placeholder „Herr Muster“, the words „Zunderweck“, „Quarzlotse“ and „Flimmerdohl“ are
// invented and unknown to the dictionary on purpose (lead cases of the addendum). "Red" names what the kernel before F13 reported or
// missed; a test named "stays", "stay" or "keeps" was green before its step as well.
use super::silent_support::{product_findings, Reported};
use crate::contract::{Certainty, Kind};
use crate::rules::RULES;

const ORTHO_0025: &str = "OG-DE-ORTHO-0025";

fn version(id: &str) -> u16 {
    RULES[crate::rules::rule_index(id).expect("rule in the table") as usize].version
}

/// The three rules with a new version; OG-DE-VERB-0040 stays as F12 built it (addendum, section 2).
#[test]
fn f13_versions_of_the_three_rules() {
    assert_eq!(version("OG-DE-KOMMA-0006"), 5); // F14-K: the seven voice verbs
    assert_eq!(version("OG-DE-HINWEIS-0011"), 2);
    assert_eq!(version(ORTHO_0025), 5);
    assert_eq!(version("OG-DE-VERB-0040"), 8);
}

/// The rule gives exactly one finding of this kind and certainty with this first replacement.
fn assert_one(rule: &str, text: &str, kind: Kind, certainty: Certainty, first: &str) {
    let found = product_findings(text, rule);
    let levels: Vec<(Kind, Certainty, &str)> = found
        .iter()
        .map(|f| {
            (
                f.kind,
                f.certainty,
                f.values.first().map_or("", String::as_str),
            )
        })
        .collect();
    assert_eq!(levels, vec![(kind, certainty, first)], "{rule}: {text}");
}

fn assert_none(rule: &str, texts: &[&str]) {
    for text in texts {
        assert_eq!(
            product_findings(text, rule),
            Vec::<Reported>::new(),
            "{rule}: {text}"
        );
    }
}

// ---------------------------------------------------------------- K2, OG-DE-ORTHO-0025: „das einzige, was“ behind an unknown word

/// Red before (F12 counted the unknown capitalised word as a referent): the relative „was“ refers to an adjective used as a noun or to a
/// pronoun, never to a noun that is left out, so an unknown word is no referent in front of it (RW 2024 § 57 (1)).
#[test]
fn f13_k2_was_has_no_unknown_referent() {
    for text in [
        "Für Zunderweck war Ruhe das einzige, was zählte.",
        "Er reichte Quarzlotse den Schlüssel. Es blieb das einzige, was er geben konnte.",
        "Die Wache Zunderweck gähnte. Im Hof blieb der Wind das einzige, was störte.",
        "Der Händler Quarzlotse lachte. Es war das einzige, was sie hörten.",
    ] {
        assert_one(ORTHO_0025, text, Kind::Error, Certainty::Likely, "Einzige");
    }
    // stays: no unknown word in front
    assert_one(
        ORTHO_0025,
        "Er reichte dem Wirt den Schlüssel. Es blieb das einzige, was er geben konnte.",
        Kind::Error,
        Certainty::Likely,
        "Einzige",
    );
}

/// Green before and after: a known neuter noun in front still counts before „was“; with every other relative form the unknown word
/// counts as F12 built it.
#[test]
fn f13_k2_unknown_referent_keeps_the_other_relatives_silent() {
    assert_none(
        ORTHO_0025,
        &[
            "Das Haus stand leer. Es war das einzige, was ihm gehörte.",
            "Hinter Flimmerdohl lag das Tal. Dort war Wasser das einzige, was fehlte.",
            "Die Flimmerdohl sang im Baum. Sie war die einzige, die noch blieb.",
            "Das Flimmerdohl lag im Gras. Es war das einzige, das glänzte.",
            "Sie fanden Zunderweck im Stall. Er war der einzige, der schlief.",
        ],
    );
}

// ---------------------------------------------------------------- step 3, OG-DE-HINWEIS-0011: no end mark before a sentence of its own

const HINWEIS_0011: &str = "OG-DE-HINWEIS-0011";

/// The hint stands on the word `anchor`, without a value, with this structure.
fn assert_hint(text: &str, anchor: &str, structure: &str) {
    assert_eq!(
        product_findings(text, HINWEIS_0011),
        vec![Reported {
            kind: Kind::Hint,
            certainty: Certainty::Likely,
            marked: anchor.to_string(),
            values: Vec::new(),
            structure: structure.to_string(),
        }],
        "{HINWEIS_0011}: {text}"
    );
}

/// Red before: the quotation ends with a word, and behind it a capitalised word opens a clause of its own (a personal pronoun with an
/// agreeing finite verb, or a determiner and a noun in the nominative with a finite verb); the end mark of the speech is missing (RW 2024 § 67,
/// § 79 E1). A hint, not marked in live.
#[test]
fn f13_missing_end_mark_before_own_sentence_is_a_hint() {
    for (text, anchor) in [
        ("„Wir bleiben“ Sie hob die Hand.", "Sie"),
        ("„Nein“ Sie schüttelte den Kopf.", "Sie"),
        ("Er sagte: „Wir bleiben“ Er nickte.", "Er"),
        ("„Ich warte“ Er nickte.", "Er"),
        ("„Wir gehen“ Er öffnete die Tür.", "Er"),
        ("„Nein“ Er schüttelte den Kopf.", "Er"),
        ("„Wir bleiben“ Der Wirt nickte.", "Der"),
        ("Er sagte: „Wir bleiben“ Sie nickte.", "Sie"),
        ("„Bitte“ Das Wort fiel ihr schwer.", "Das"),
        ("„Wir bleiben“ Ich nickte.", "Ich"),
        ("„Komm“ Du weißt, was ich meine.", "Du"),
        ("„Ja“ Wir lachten.", "Wir"),
        ("„Morgenrot“ Er las den Titel laut.", "Er"),
        ("„Ja“ Sie meinen das ernst?", "Sie"),
        ("«Wir bleiben» Sie hob die Hand.", "Sie"),
        ("»Wir bleiben« Sie hob die Hand.", "Sie"),
        ("«Wir bleiben» Er nickte.", "Er"),
    ] {
        assert_hint(text, anchor, "no-mark-before-sentence");
    }
}

/// Green before and after: an end mark inside the quotation, a heading or title without a finite verb, a quotation inside the sentence, a
/// paragraph break, a name behind the quotation (a genitive name behind a title would pass), a determiner group in another case, and
/// today's branch of the hint behind a comma.
#[test]
fn f13_no_hint_for_headings_mentions_and_marked_ends() {
    assert_none(
        HINWEIS_0011,
        &[
            "„Wir bleiben.“ Sie hob die Hand.",
            "„Wir gehen!“ Er öffnete die Tür.",
            "„Ich weiß …“ Er schüttelte den Kopf.",
            "„Ich wollte nur –“ Sie brach ab.",
            "„Faust“ Teil eins beginnt mit einem Vorspiel.",
            "„Der Sturm“ Ein Gedicht in drei Teilen",
            "„Morgenrot“ Kapitel eins",
            "„Nachtschicht“ Ein Hörspiel",
            "Sie las „Die Glocke“ Herrn Muster vor.",
            "„Ich bleibe“\n\nSie hob die Hand.",
            "„Wir bleiben“ Herr Muster nickte.",
            "„Der Sturm“ Musters gefiel ihm nicht.",
            "„Die Glocke“ Musters kennt hier jeder.",
            "„Morgenrot“ Musters erscheint im Herbst.",
            "„Die Glocke“ der Stadt läutete laut.",
            "„Der Sturm“ des Dichters gefiel ihm.",
            "„Wir bleiben“ Er und sie nickten.",
            "„Wir bleiben“ Sie Narr!",
            "„Wir bleiben“ sie hob die Hand.",
        ],
    );
    assert_hint(
        "„Ich bleibe“, Sie hob die Hand.",
        "Sie",
        "new-sentence-after-quote",
    );
}

// ---------------------------------------------------------------- step 1, OG-DE-KOMMA-0006: the carrier behind the closing mark

const KOMMA_0006: &str = "OG-DE-KOMMA-0006";

/// OG-DE-KOMMA-0006 reports the closing mark `mark` with the comma behind it, at this certainty (pattern A, structure unchanged).
fn assert_carrier(text: &str, mark: &str, certainty: Certainty) {
    assert_eq!(
        product_findings(text, KOMMA_0006),
        vec![Reported {
            kind: Kind::Error,
            certainty,
            marked: mark.to_string(),
            values: vec![format!("{mark},")],
            structure: "carrier-after-quote".to_string(),
        }],
        "{KOMMA_0006}: {text}"
    );
}

/// Red before: a full verb outside the list carries the quotation (RW 2024 § 79 E1 (2); § 79 (1) names „dachte“ and „lächelte“). Base: a
/// clause in the quotation and directly behind the verb a personal pronoun in the nominative, a name, or a noun with a name behind it. W1:
/// behind „!“ or „?“ a phrase or a single word with the same subjects. W2: behind the same marks a determiner group in the nominative.
/// Always a likely error (release decision 3).
#[test]
fn f13_full_verb_carrier_needs_the_comma() {
    for text in [
        // base
        "„Wir kommen morgen“ berichtete sie.",
        "„Wir kommen morgen“ versprach sie.",
        "„Das passt“ lächelte sie.",
        "„Das war knapp“ dachte er.",
        "„Ich bleibe hier“ beharrte sie.",
        "„Ich weiß es nicht“ gestand er.",
        "„Wir haben gewonnen“ jubelte er.",
        "„Das wird schon“ hoffte ich.",
        "„Wir bleiben“ verkündete er und setzte sich.",
        "„Wir bleiben“ verkündete er, und alle schwiegen.",
        "Sie nickte. „Wir bleiben“ verkündete er.",
        "„Es reicht“ brüllte Herr Muster.",
        "„Wir kommen morgen“ versprach Herr Muster.",
        // F14-K: the two rows with „lachen“ moved to fable_f14_tests.rs (OG-DE-KOMMA-0006 version 5, error/certain).
        // W1
        "„Danke!“ strahlte sie.",
        "„Hilfe!“ brüllte er.",
        "„Taxi!“ winkte er.",
        "„Wirklich?“ staunte er.",
        // W2
        "„Komm sofort her!“ brüllte der Wirt.",
        "„Nie wieder!“ schwor der Ritter.",
        "„Ruhe!“ verlangte der Wirt.",
        "„Wo bleibst du?“ drängte die Wirtin.",
        "„Schon gut!“ beschwichtigte die Wirtin.",
        "„Feuer!“ meldete Herr Muster.",
    ] {
        assert_carrier(text, "“", Certainty::Likely);
    }
    assert_carrier("«Wir kommen morgen» berichtete er.", "»", Certainty::Likely);
}

/// Red before: an ellipsis, three dots or a dash before the closing mark counts like „!“ and „?“ when the carrier begins in lower case
/// (RW 2024 § 78 E2; § 79 E1 (4)): a verb of the list as a certain error, a full verb as a likely one. A capital behind them opens a new
/// sentence.
#[test]
fn f13_ellipsis_and_dash_before_the_carrier() {
    for text in [
        "„Ich weiß …“ sagte er.",
        "„Ich weiß...“ sagte er.",
        "„Ich wollte –“ sagte er.",
        "„Ich weiß …“ murmelte er.",
        "„Vielleicht …“ murmelte sie.",
        "„Wenn du meinst …“ seufzte der Wirt.",
        "„Wir müssen –“ rief er.",
    ] {
        assert_carrier(text, "“", Certainty::Certain);
    }
    assert_carrier("»Ich weiß …« sagte er.", "«", Certainty::Certain);
    assert_carrier("«Ich weiss …» sagte er.", "»", Certainty::Certain);
    for text in [
        "„Ich wollte nur –“ begann sie.",
        "„Vielleicht …“ zögerte sie.",
        "„Ich weiß nicht …“ gestand er.",
        "„Ich dachte …“ begann er.",
        "„Ich dachte...“ begann sie.",
    ] {
        assert_carrier(text, "“", Certainty::Likely);
    }
    // stays: a capital behind the mark, the comma written, no carrier
    assert_none(
        KOMMA_0006,
        &[
            "„Ich weiß …“ Er schüttelte den Kopf.",
            "„Ich wollte nur –“ Sie brach ab.",
            "„Und dann …“ Sie stockte.",
            "„Wir müssen –“ Ein Schuss fiel.",
            "„Ich weiß …“, sagte er.",
            "„Ich wollte –“, sagte er.",
            "„Ich weiß …“ bedeutete Ärger.",
            "„Ich dachte …“ war alles, was er sagte.",
        ],
    );
}

/// Green before and after: the quotation is a constituent of the sentence. An auxiliary or a modal verb; no subject behind the verb, or not
/// directly behind it; „es“, „man“, a bare noun, a word without a nominative reading; a phrase or a word behind a word; a determiner group
/// behind a word; the F5c guards.
#[test]
fn f13_quotation_as_a_constituent_stays_silent() {
    assert_none(
        KOMMA_0006,
        &[
            "„Ich bleibe“ war seine Antwort.",
            "„Ich bleibe“ bedeutete das Ende.",
            "„Bleib hier“ hieß die Losung.",
            "„Ich bleibe“ beruhigte die Wirtin.",
            "„Komm her“ klang wie ein Befehl.",
            "„Grüezi“ hört man nur im Süden.",
            "„Wir bleiben“ behauptete niemand.",
            "„Schon gut“ nickte sie.",
            "„Ach so“ staunte er.",
            "„Morgen“ versprach sie.",
            "„Nein“ hörte er selten.",
            "„Achtung!“ stand dort.",
            "„Hilfe!“ alarmierte den Wirt.",
            "„Alles wird gut“ tröstete sie nicht.",
            "„Wir bleiben hier“ ärgerte Herrn Muster sehr.",
            "„Ich bleibe hier“ beruhigte Herrn Muster nicht.",
            "„Ich komme mit“ freute Herrn Muster.",
            "„Wir kommen morgen“ bedeutete Ärger.",
            "„Wir kommen morgen“ löste Jubel aus.",
            "„Das wird schon“ half ihr wenig.",
            "„Es tut mir leid“ reichte ihr nicht.",
            "„Wir bleiben“ ging es ihr durch den Kopf.",
            "„Wir sind fertig“ verkündete der Wirt.",
            "„Wir sind fertig“ verteidigte sich der Wirt.",
            "„Es regnet“ meldete das Radio.",
            "„Das passt“ hat sie gelächelt.",
            "„Ende gut, alles gut“ kannte er schon.",
            "„Komm“ verstand er sofort.",
            "„Die Glocke“ der Stadt läutete laut.",
            "„Der Sturm“ gefiel ihm nicht.",
            "Das Wort „Leise“ sagte ihr nichts.",
            "„Das passt“, lächelte sie.",
        ],
    );
}

/// Red before (silent): the named prices of release decision 5, reported at error/likely and never certain: (i) the quotation as the subject
/// with „sie“ as its object, (ii) the quotation as the object, (iii) the same behind a mark with a word, (iv) a nominative predicate behind
/// „heißen“ or „lauten“, (v) a determiner group as the object. No verb list separates them from a carrier (release decision 4).
#[test]
fn f13_named_prices_are_likely_errors() {
    for text in [
        "„Ich bleibe hier“ beruhigte sie kaum.",
        "„Wer wagt, gewinnt“ kannte er schon.",
        "„Wenn der Wind dreht“ las er zweimal.",
        "„Wir schaffen das“ kannte sie auswendig.",
        "„Nein!“ hörte er oft.",
        "„Hilfe!“ hörte sie von fern.",
        "„Mahlzeit!“ las er auf dem Schild.",
        "„Achtung!“ lautete der Ruf.",
        "„Wer da?“ lautete die Frage.",
        "„Bleib hier!“ hieß die Losung.",
        "„Vorwärts!“ hieß der Befehl.",
        "„Feuer!“ weckte das Dorf.",
        "„Feuer!“ weckte die Wirtin.",
    ] {
        assert_carrier(text, "“", Certainty::Likely);
    }
}

/// The F5b and F5c guards: the verbs of the list keep their verdicts, and a full verb is silent wherever they say "no speech event" (a
/// negated saying, the generic „man“, no subject or none directly behind the verb).
#[test]
fn f13_f5b_f5c_verdicts_unchanged() {
    for text in [
        "„Wir kommen morgen“ sagte sie.",
        "„Kommst du?“ fragte sie.",
        "„Wir kommen morgen“ fügte sie hinzu.",
        "„Bleib sitzen“ befahl die Wirtin.",
        "„Ich weiß“ erwiderte er knapp.",
        "„Halt!“ rief man.",
    ] {
        assert_carrier(text, "“", Certainty::Certain);
    }
    assert_eq!(
        product_findings("„Ja“ sagt man leicht.", KOMMA_0006)
            .iter()
            .map(|f| f.kind)
            .collect::<Vec<_>>(),
        vec![Kind::Hint]
    );
    assert_none(
        KOMMA_0006,
        &[
            "„Wir bleiben“ sagte keiner.",
            "„Ich komme“ sagt sich leicht.",
            "„Danke“ lächelte sie nie.",
            "„Nein“ lachte keiner.",
            "„Halt“ brüllte niemand.",
            "„Danke“ lächelte sie nicht.",
            "„Danke“ lächelt man hier selten.",
            "„Danke!“ lächelte man.",
            "„Ich komme wieder“ überzeugte ihn nicht.",
            "„Geh endlich weg!“ verstand sie nicht.",
        ],
    );
}
