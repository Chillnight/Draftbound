// Reflexive pronoun constructs (KASUS-0062, -0063, -0064). Sources of the verb lists: Duden-Grammatik, Reflexivpronomen (own work, see
// valenz-eigen.LIZENZ.md section 9); only verbs with a clear reflexive pattern are listed.
use super::adverbial_accusative::is_adverbial_accusative_noun;
use super::{has_reading, low, usable, CONFIDENCE_CERTAIN, CONFIDENCE_LIKELY};
use crate::contract::{EditSafety, Replacement};
use crate::rules::ev;
use crate::rules::families::kasus::p18_pron::{
    lesarten, Form, HABEN_FORMEN, NUR_REFLEXIV, PARTIZIPIEN,
};
use crate::rules::families::p18a::report_silent;
use crate::rules::words::{Wd, TB_PRP};

pub(crate) const ID_DATIVE_REFLEXIVE: &str = "OG-DE-KASUS-0062";
pub(crate) const ID_DATIVE_WITH_REFLEXIVE_VERB: &str = "OG-DE-KASUS-0063";
pub(crate) const ID_REFLEXIVE_PERSON: &str = "OG-DE-KASUS-0064";

/// Verbs whose reflexive pronoun is a dative when an accusative object is present (sich die Hände waschen).
const DATIVE_REFLEXIVE_VERBS: &[&str] = &[
    "waschen",
    "kämmen",
    "putzen",
    "bürsten",
    "kaufen",
    "merken",
    "wünschen",
    "holen",
    "nehmen",
    "brechen",
    "bestellen",
    "gönnen",
    "rasieren",
    "schminken",
    "vorstellen",
    "besorgen",
];
/// Participles of the verbs above with their infinitive (the lexicon gives a participle as its own lemma).
const DATIVE_REFLEXIVE_PARTICIPLES: &[(&str, &str)] = &[
    ("gewaschen", "waschen"),
    ("gekämmt", "kämmen"),
    ("geputzt", "putzen"),
    ("gebürstet", "bürsten"),
    ("gekauft", "kaufen"),
    ("gemerkt", "merken"),
    ("gewünscht", "wünschen"),
    ("geholt", "holen"),
    ("genommen", "nehmen"),
    ("gebrochen", "brechen"),
    ("bestellt", "bestellen"),
    ("gegönnt", "gönnen"),
    ("rasiert", "rasieren"),
    ("geschminkt", "schminken"),
    ("vorgestellt", "vorstellen"),
    ("besorgt", "besorgen"),
];
/// Verbs that govern an accusative with an infinitive (Er ließ mich die Hände waschen): mich/dich is the subject of the infinitive.
const INFINITIVE_GOVERNORS: &[&str] = &[
    "lassen", "sehen", "hören", "helfen", "spüren", "fühlen", "machen",
];
/// Accusative object pronouns after mich/dich.
const ACCUSATIVE_OBJECT_PRONOUNS: &[&str] = &["das", "dies", "alles", "nichts", "etwas"];

/// Only reflexive verbs for which a dative pronoun beside the verb is wrong (Duden-Grammatik; own list, shorter than NUR_REFLEXIV).
const ONLY_REFLEXIVE_VERBS: &[&str] = &[
    "erkälten",
    "irren",
    "verlaufen",
    "verirren",
    "beeilen",
    "bedanken",
    "ereignen",
    "schämen",
    "sehnen",
    "erholen",
    "weigern",
    "verlieben",
    "entschließen",
    "vergewissern",
];
/// Participles of ONLY_REFLEXIVE_VERBS that the lexicon does not map to the infinitive.
const ONLY_REFLEXIVE_PARTICIPLES: &[(&str, &str)] = &[
    ("erkältet", "erkälten"),
    ("geirrt", "irren"),
    ("verlaufen", "verlaufen"),
    ("verirrt", "verirren"),
    ("beeilt", "beeilen"),
    ("bedankt", "bedanken"),
    ("ereignet", "ereignen"),
    ("geschämt", "schämen"),
    ("gesehnt", "sehnen"),
    ("erholt", "erholen"),
    ("geweigert", "weigern"),
    ("verliebt", "verlieben"),
    ("entschlossen", "entschließen"),
    ("vergewissert", "vergewissern"),
];
const REFLEXIVE_OR_OBJECT_PRONOUNS: &[&str] = &["mich", "dich", "sich", "uns", "euch"];
const PRONOUN_SUBJECTS: &[(&str, &str)] = &[
    ("ich", "mich"),
    ("du", "dich"),
    ("wir", "uns"),
    ("ihr", "euch"),
    ("er", "sich"),
    ("es", "sich"),
    ("man", "sich"),
    ("sie", "sich"),
];
const COORDINATORS: &[&str] = &["und", "oder", "sowie", "sondern", "als", "wie", "noch"];

fn is_preposition(word: &Wd) -> bool {
    word.tb() & TB_PRP != 0
}

/// Lemma of the word if it is one of `lemmas`, as finite verb, infinitive or one of the participles in `participles`.
fn verb_of<'a>(word: &Wd, lemmas: &'a [&'a str], participles: &[(&str, &str)]) -> Option<&'a str> {
    let lower = low(word);
    if let Some((_, infinitive)) = participles.iter().find(|(p, _)| *p == lower.as_ref()) {
        return lemmas.iter().find(|l| *l == infinitive).copied();
    }
    for an in word.an.iter().filter(|a| a.tag.starts_with("VER:")) {
        let lemma = an.lemma.to_lowercase();
        if let Some(found) = lemmas.iter().find(|l| **l == lemma) {
            return Some(found);
        }
    }
    None
}

fn starts_accusative_object(words: &[Wd], at: usize) -> bool {
    let Some(word) = words.get(at) else {
        return false;
    };
    if !usable(word) {
        return false;
    }
    // "das", "dies" stand alone as an object pronoun; before an adjective or noun they are the determiner of the phrase checked below.
    let opens_phrase = words.get(at + 1).is_some_and(|next| {
        usable(next)
            && (next.first_upper() && has_reading(next, "SUB:")
                || !next.first_upper() && has_reading(next, "ADJ:") && !has_reading(next, "VER:"))
    });
    if !word.first_upper()
        && ACCUSATIVE_OBJECT_PRONOUNS.contains(&low(word).as_ref())
        && !opens_phrase
    {
        return true;
    }
    let determiners: Vec<&str> = word
        .an
        .iter()
        .filter(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS")
                || a.tag.starts_with("PRO:DEM")
                || a.tag.starts_with("PRO:IND")
        })
        .map(|a| &*a.tag)
        .collect();
    let case = |tag: &str, name: &str| tag.split(':').any(|part| part == name);
    if determiners.is_empty()
        || !determiners.iter().any(|t| case(t, "AKK"))
        || determiners.iter().any(|t| case(t, "DAT") || case(t, "GEN"))
    {
        return false;
    }
    let noun = (at + 1..(at + 4).min(words.len())).find(|&k| {
        words[k].first_upper() && usable(&words[k]) && has_reading(&words[k], "SUB:AKK")
    });
    // An accusative of time, duration or measure ("das erste Mal", "einen Moment", "ein Stück weit") is an adverbial, no object.
    noun.is_some_and(|k| {
        let next = words.get(k + 1).map(|w| low(w));
        !is_adverbial_accusative_noun(&low(&words[k]), next.as_deref())
    })
}

/// The clause has a separable verb particle ("nimmt mich mit"): the verb has another valence (jemanden mitnehmen), the rule stays silent.
fn has_separable_particle(words: &[Wd]) -> bool {
    words.iter().any(|w| {
        !w.first_upper()
            && has_reading(w, "ZUS")
            && !has_reading(w, "VER:")
            && !has_reading(w, "SUB:")
    })
}

/// Auxiliary and modal verbs: their forms (habe, hat, ist, wird, kann) are readings of a full verb as well, but never count as the full verb of the clause.
const AUXILIARY_LEMMAS: &[&str] = &[
    "haben", "sein", "werden", "können", "müssen", "wollen", "sollen", "dürfen", "mögen",
];

/// A word of the clause other than `index` that is a full verb (finite, infinitive or participle; not an auxiliary or modal).
/// A participle of a reflexive verb counts only if it is the only full verb: before another verb it is an adjective used as adverbial
/// ("Er hat mich entschlossen angesehen", "Er sah mir entschlossen in die Augen").
fn other_full_verb(words: &[Wd], index: usize) -> bool {
    words.iter().enumerate().any(|(k, w)| {
        k != index
            && !w.first_upper()
            && w.an.iter().any(|a| {
                (a.tag.starts_with("VER:")
                    && !a.tag.starts_with("VER:AUX")
                    && !a.tag.starts_with("VER:MOD")
                    && !AUXILIARY_LEMMAS.contains(&a.lemma.to_lowercase().as_str()))
                    || a.tag.starts_with("PA2")
            })
            && !w.an.iter().any(|a| {
                a.tag.starts_with("SUB:") || a.tag.starts_with("PRP") || a.tag.starts_with("ART:")
            })
    })
}

fn push(
    ctx: &mut crate::rules::Ctx,
    id: &str,
    word: &Wd,
    replacement: &str,
    evidence: Vec<(String, String)>,
    confidence: u16,
) {
    report_silent(
        ctx,
        id,
        word.start,
        word.end,
        vec![Replacement {
            value: replacement.to_string(),
            safety: EditSafety::SingleToken,
        }],
        evidence,
        confidence,
    );
}

/// KASUS-0062: "Ich wasche mich die Hände": a dative reflexive stands where an accusative object follows.
fn dative_reflexive(ctx: &mut crate::rules::Ctx, words: &[Wd]) {
    if words.iter().any(|w| {
        INFINITIVE_GOVERNORS.contains(&low(w).as_ref())
            || w.an.iter().any(|a| {
                INFINITIVE_GOVERNORS.contains(&a.lemma.to_lowercase().as_str())
                    && a.tag.starts_with("VER:")
            })
    }) {
        return;
    }
    let verb = words
        .iter()
        .find_map(|w| verb_of(w, DATIVE_REFLEXIVE_VERBS, DATIVE_REFLEXIVE_PARTICIPLES));
    let Some(verb) = verb else { return };
    if has_separable_particle(words) {
        return;
    }
    for (i, word) in words.iter().enumerate().skip(1) {
        let expected = match low(word).as_ref() {
            "mich" => "mir",
            "dich" => "dir",
            _ => continue,
        };
        if !usable(word)
            || word.first_upper()
            || is_preposition(&words[i - 1])
            || !starts_accusative_object(words, i + 1)
        {
            continue;
        }
        push(
            ctx,
            ID_DATIVE_REFLEXIVE,
            word,
            expected,
            vec![
                ev("pronoun", word.text),
                ev("verb", verb),
                ev("expected", expected),
                ev("structure", "reflexiv-dativ"),
            ],
            CONFIDENCE_LIKELY,
        );
        return;
    }
}

/// KASUS-0063: "Ich habe mir erkältet": a dative pronoun beside a verb that is only used reflexively.
fn dative_with_reflexive_verb(ctx: &mut crate::rules::Ctx, words: &[Wd]) {
    if words
        .iter()
        .any(|w| REFLEXIVE_OR_OBJECT_PRONOUNS.contains(&low(w).as_ref()))
    {
        return;
    }
    for (i, word) in words.iter().enumerate().skip(1) {
        let expected = match low(word).as_ref() {
            "mir" => "mich",
            "dir" => "dich",
            _ => continue,
        };
        if !usable(word) || word.first_upper() || is_preposition(&words[i - 1]) {
            continue;
        }
        // A participle form (erkältet, verliebt, entschlossen) counts only as the only full verb of the clause.
        let participle_form = |k: usize| {
            ONLY_REFLEXIVE_PARTICIPLES
                .iter()
                .any(|(p, _)| *p == low(&words[k]).as_ref())
        };
        let counts = |k: usize| !participle_form(k) || !other_full_verb(words, k);
        let before = i
            .checked_sub(1)
            .filter(|&k| counts(k))
            .and_then(|k| verb_of(&words[k], ONLY_REFLEXIVE_VERBS, ONLY_REFLEXIVE_PARTICIPLES));
        // After the pronoun: the verb follows within three words, and nothing in between is a verb, pronoun or number.
        let after = (i + 1..(i + 4).min(words.len())).find_map(|k| {
            let between_ok = words[i + 1..k].iter().all(|x| {
                !x.number
                    && !has_reading(x, "VER:")
                    && !has_reading(x, "PA2")
                    && !has_reading(x, "PRO:PER")
            });
            if between_ok && counts(k) {
                verb_of(&words[k], ONLY_REFLEXIVE_VERBS, ONLY_REFLEXIVE_PARTICIPLES)
            } else {
                None
            }
        });
        let Some(verb) = before.or(after) else {
            continue;
        };
        push(
            ctx,
            ID_DATIVE_WITH_REFLEXIVE_VERB,
            word,
            expected,
            vec![
                ev("pronoun", word.text),
                ev("verb", verb),
                ev("expected", expected),
                ev("structure", "dativ-bei-reflexivverb"),
            ],
            CONFIDENCE_LIKELY,
        );
        return;
    }
}

/// Reflexive pronoun that the subject directly before `at` requires; None if the subject is unclear or coordinated.
fn expected_reflexive(words: &[Wd], at: usize) -> Option<&'static str> {
    let subject = words.get(at.checked_sub(1)?)?;
    let lower = low(subject);
    if let Some((_, reflexive)) = PRONOUN_SUBJECTS.iter().find(|(p, _)| *p == lower.as_ref()) {
        if at >= 2 && COORDINATORS.contains(&low(&words[at - 2]).as_ref()) {
            return None;
        }
        return Some(reflexive);
    }
    // A noun subject counts only when nothing before it in the clause is a personal pronoun or a coordination: "Ich und ein paar
    // Kameraden bückten uns" has the subject "wir".
    let coordinated = words[..at - 1.min(at)].iter().any(|w| {
        matches!(low(w).as_ref(), "ich" | "du" | "wir" | "ihr")
            || COORDINATORS.contains(&low(w).as_ref())
    });
    if subject.first_upper()
        && at >= 2
        && (has_reading(subject, "SUB:") || has_reading(subject, "EIG:"))
        && !coordinated
    {
        return Some("sich");
    }
    None
}

/// KASUS-0064: "Ich schäme dich", "Er hat mich erkältet": the reflexive pronoun does not belong to the subject's person.
fn reflexive_person(ctx: &mut crate::rules::Ctx, words: &[Wd]) {
    let wrong = ["mich", "dich", "uns", "euch"];
    for (i, word) in words.iter().enumerate() {
        if !usable(word) || word.first_upper() && i > 0 {
            continue;
        }
        let forms = lesarten(word, |l| NUR_REFLEXIV.contains(&l));
        // (a) finite verb directly followed by the pronoun: "Ich schäme dich".
        let finite_hit = forms.iter().any(|(_, f)| *f == Form::Finit);
        // (b) perfect: "Er hat mich gestern erkältet" (pronoun after the auxiliary, participle within three words).
        let participle_hit = forms.iter().any(|(_, f)| *f == Form::Partizip)
            || PARTIZIPIEN
                .iter()
                .any(|(p, l)| *p == low(word).as_ref() && NUR_REFLEXIV.contains(l));
        if finite_hit && !participle_hit {
            let Some(pronoun) = words.get(i + 1) else {
                continue;
            };
            let lower = low(pronoun);
            if pronoun.first_upper() || !usable(pronoun) || !wrong.contains(&lower.as_ref()) {
                continue;
            }
            let Some(expected) = expected_reflexive(words, i) else {
                continue;
            };
            if lower == expected {
                continue;
            }
            push(
                ctx,
                ID_REFLEXIVE_PERSON,
                pronoun,
                expected,
                vec![
                    ev("verb", &forms[0].0),
                    ev("anchor", pronoun.text),
                    ev("expected", expected),
                    ev("structure", "reflexiv-person"),
                ],
                CONFIDENCE_CERTAIN,
            );
            return;
        }
        // The participle counts only as the only full verb: before another verb it is an adjective used as adverbial.
        if participle_hit && i >= 3 && !other_full_verb(words, i) {
            // Search the pronoun between the auxiliary and the participle.
            let window = i.saturating_sub(4)..i;
            let Some(aux) = window
                .clone()
                .rev()
                .find(|&k| HABEN_FORMEN.contains(&low(&words[k]).as_ref()))
            else {
                continue;
            };
            let Some(pronoun_index) =
                (aux + 1..i).find(|&k| wrong.contains(&low(&words[k]).as_ref()))
            else {
                continue;
            };
            let Some(expected) = expected_reflexive(words, aux) else {
                continue;
            };
            let pronoun = &words[pronoun_index];
            if low(pronoun) == expected || pronoun.first_upper() || !usable(pronoun) {
                continue;
            }
            let verb = PARTIZIPIEN
                .iter()
                .find(|(p, _)| *p == low(word).as_ref())
                .map_or("", |(_, l)| *l);
            push(
                ctx,
                ID_REFLEXIVE_PERSON,
                pronoun,
                expected,
                vec![
                    ev("verb", verb),
                    ev("anchor", pronoun.text),
                    ev("expected", expected),
                    ev("structure", "reflexiv-person-perfekt"),
                ],
                CONFIDENCE_CERTAIN,
            );
            return;
        }
    }
}

pub(super) fn check(ctx: &mut crate::rules::Ctx, words: &[Wd]) {
    dative_reflexive(ctx, words);
    dative_with_reflexive_verb(ctx, words);
    reflexive_person(ctx, words);
}

/// Direct speech: only the wrong-person construct (no colloquial variant); mir/mich confusion is attested in speech and stays silent.
pub(super) fn check_speech(ctx: &mut crate::rules::Ctx, words: &[Wd]) {
    reflexive_person(ctx, words);
}
