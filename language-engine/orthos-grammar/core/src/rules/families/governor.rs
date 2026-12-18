// F12: the case the place of a noun group asks for, and the repairs of its determiner (OG-DE-KONGRUENZ-0001, -0002, OG-DE-KASUS-0009). grammis,
// "Einfache Strukturen" (1422, 20 Aug. 2018): the preposition gives the case to the noun, and agreement hands it on to article and
// adjective; so a group whose adjective and noun agree in a case points at the determiner („Er sah ein alten Mann.“).
// The frames of the verbs are the kernel's own list (kasus/valenz_daten.rs), only in part attested by E-VALBU: they order the values of a finding,
// they never decide whether there is one. Pure: words of a clause part in, cases and values out.
use super::kasus::np::{self as case_np, Np};
use super::kasus::valenz;
use super::kasus::{listen, partikel_am_end, AUFENTHALT, BEWEGUNG, LAGE, PLATZIERUNG};
use super::kongruenz::np::{self, Klasse};
use crate::contract::Lexicon;
use crate::rules::words::{An, Wd};

pub(super) type Case = &'static str;

/// The two-way prepositions (accusative for the goal, dative for the place).
const TWO_WAY: [&str; 9] = [
    "an", "auf", "hinter", "in", "neben", "über", "unter", "vor", "zwischen",
];
const COPULAS: [&str; 4] = ["bleiben", "heißen", "sein", "werden"];
const AUXILIARIES: [&str; 7] = [
    "dürfen", "haben", "können", "mögen", "müssen", "sollen", "wollen",
];

/// What names the case of the group.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Source {
    /// A preposition with a fixed case right in front.
    Preposition,
    /// A two-way preposition; the determiner as written has readings in one case only („in dem Stadt“): the case of the writer stays first.
    Written,
    /// A two-way preposition whose verb shows direction.
    Direction,
    /// A two-way preposition whose verb shows a place.
    Place,
    /// A two-way preposition and neither of the two.
    OpenTwoWay,
    /// A copula as the only verb.
    Copula,
    /// A noun of time as the head („Er wartete ein ganzen Tag.“).
    Time,
    /// The clause has no other subject: the group can be the subject.
    NoOtherSubject,
    /// A verb with a dative and no accusative.
    DativeVerb,
    /// A verb with both, and a second group in the accusative behind this one.
    SecondObject,
    /// A verb with an accusative, or one without a frame.
    Object,
}

/// The cases the place asks for, in order. `only`: no other case is possible; else the order of likelihood.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Governor {
    pub(super) cases: Vec<Case>,
    pub(super) only: bool,
    pub(super) source: Source,
}

impl Governor {
    fn only(cases: &[Case], source: Source) -> Governor {
        Governor {
            cases: cases.to_vec(),
            only: true,
            source,
        }
    }

    fn first(cases: &[Case], source: Source) -> Governor {
        Governor {
            cases: cases.to_vec(),
            only: false,
            source,
        }
    }

    /// Position of a case in the order; a case the order does not name stands behind all named ones.
    pub(super) fn rank(&self, case: &str) -> usize {
        self.cases
            .iter()
            .position(|c| *c == case)
            .unwrap_or(usize::MAX)
    }

    /// A subject stands outside the group, so the group itself is none.
    fn subject_elsewhere(&self) -> bool {
        !self.only && self.source != Source::NoOtherSubject
    }

    /// Is a repair of the determiner in this case possible here? The genitive only where the place names it, the nominative not beside another
    /// subject.
    fn admits_determiner(&self, case: &str) -> bool {
        if self.only {
            self.cases.contains(&case)
        } else {
            case != "GEN" && !(case == "NOM" && self.subject_elsewhere())
        }
    }

    /// The verb of a two-way preposition shows direction or place.
    pub(super) fn follows_the_verb(&self) -> bool {
        matches!(self.source, Source::Direction | Source::Place)
    }
}

/// The governor of the group `w[start..end]` in the clause part `w`. Complexity O(w · K) with K readings per word.
pub(super) fn governor(w: &[Wd], start: usize, end: usize) -> Governor {
    let verbs = verb_lemmas(w);
    if let Some(before) = start.checked_sub(1).and_then(|i| w.get(i)) {
        if let Some(found) = behind_preposition(before, &w[start], &verbs) {
            return found;
        }
    }
    let lexical: Vec<&str> = verbs
        .iter()
        .map(String::as_str)
        .filter(|l| !COPULAS.contains(l) && !AUXILIARIES.contains(l))
        .collect();
    let copula = verbs.iter().any(|l| COPULAS.contains(&l.as_str()));
    let predicate_behind = w[end..].iter().any(|x| {
        x.an.iter()
            .any(|a| a.tag.starts_with("ADJ:PRD") || a.tag.starts_with("PA2"))
    });
    if lexical.is_empty() && copula && !predicate_behind {
        return Governor::only(&["NOM"], Source::Copula);
    }
    let group = Np {
        start,
        end,
        pron: false,
    };
    if case_np::zeitangabe(w, &group) {
        return Governor::first(&["AKK", "NOM", "DAT"], Source::Time);
    }
    if !has_other_subject(w, &group) {
        return Governor::first(&["NOM", "AKK", "DAT"], Source::NoOtherSubject);
    }
    let frame = |lemma: &str, token: &str| {
        valenz::verb(lemma).is_some_and(|e| valenz::frame_contains(e.rahmen, token))
    };
    let dative = lexical
        .iter()
        .any(|l| listen::DATIV_VERBEN.contains(l) || frame(l, "dat"));
    let accusative = lexical.iter().any(|l| frame(l, "akk"));
    let source = match (dative, accusative) {
        (true, false) => Source::DativeVerb,
        (true, true) if second_accusative(&w[end..]) => Source::SecondObject,
        _ => Source::Object,
    };
    if source == Source::Object {
        Governor::first(&["AKK", "DAT", "NOM"], source)
    } else {
        Governor::first(&["DAT", "AKK", "NOM"], source)
    }
}

/// The governor where `before` is a preposition: its cases; behind a two-way preposition the order follows the determiner as written
/// (one case only), the frame of the verb for this preposition, then the closed classes of verbs.
fn behind_preposition(before: &Wd, determiner: &Wd, verbs: &[String]) -> Option<Governor> {
    if !before.an.iter().any(|a| a.tag.starts_with("PRP")) {
        return None;
    }
    let form = before.lower();
    if !TWO_WAY.contains(&form.as_ref()) {
        let cases = before
            .an
            .iter()
            .find_map(|a| super::konsistenz_befund::praep_kasus(&a.tag))?;
        return Some(Governor::only(&cases, Source::Preposition));
    }
    let mut written: Vec<Case> = Vec::new();
    for case in determiner
        .an
        .iter()
        .filter(|a| np::begleiter_with_new(&a.tag))
        .filter_map(|a| np::kasus_from(&a.tag))
    {
        if !written.contains(&case) {
            written.push(case);
        }
    }
    match written.as_slice() {
        ["DAT"] => return Some(Governor::only(&["DAT", "AKK"], Source::Written)),
        ["AKK"] => return Some(Governor::only(&["AKK", "DAT"], Source::Written)),
        _ => {}
    }
    let framed = |case: &str| {
        let token = format!("präp:{form}+{case}");
        verbs
            .iter()
            .any(|l| valenz::verb(l).is_some_and(|e| valenz::frame_contains(e.rahmen, &token)))
    };
    let one_of = |classes: &[&[&str]]| {
        verbs
            .iter()
            .any(|l| classes.iter().any(|class| class.contains(&l.as_str())))
    };
    let (mut direction, mut place) = (framed("akk"), framed("dat"));
    if direction == place {
        direction = one_of(&[&PLATZIERUNG, BEWEGUNG]);
        place = one_of(&[&LAGE, AUFENTHALT]);
    }
    Some(match (direction, place) {
        (true, false) => Governor::only(&["AKK", "DAT"], Source::Direction),
        (false, true) => Governor::only(&["DAT", "AKK"], Source::Place),
        _ => Governor::only(&["DAT", "AKK"], Source::OpenTwoWay),
    })
}

/// The lemmas of all verbs of the part, a separable verb with its particle at the end of the part where the frames know it („nahm … mit“).
/// A word that is also an article, a pronoun, a preposition, a conjunction or an inflected adjective is no verb here.
fn verb_lemmas(w: &[Wd]) -> Vec<String> {
    const OTHER_USE: [&str; 5] = ["ART", "PRO", "PRP", "KON", "ADJ:NOM"];
    let particle = partikel_am_end(w).map(|p| p.lower().into_owned());
    let mut out: Vec<String> = Vec::new();
    for (i, x) in w.iter().enumerate() {
        if (x.first_upper() && i > 0)
            || x.declared
            || x.an
                .iter()
                .any(|a| OTHER_USE.iter().any(|class| a.tag.starts_with(class)))
        {
            continue;
        }
        for a in
            x.an.iter()
                .filter(|a| a.tag.starts_with("VER") || a.tag.starts_with("PA2"))
        {
            let joined = particle
                .as_ref()
                .map(|p| format!("{p}{}", a.lemma))
                .filter(|l| valenz::verb(l).is_some());
            let lemma = joined.unwrap_or_else(|| a.lemma.to_string());
            if !out.contains(&lemma) {
                out.push(lemma);
            }
        }
    }
    out
}

/// A candidate for the subject stands outside the group and outside a prepositional group: a nominative reading, or a capitalised word without
/// a reading (a name).
fn has_other_subject(w: &[Wd], group: &Np) -> bool {
    w.iter().enumerate().any(|(i, x)| {
        (i < group.start || i >= group.end)
            && !case_np::in_pp(w, i)
            && (x.an.iter().any(|a| case_np::subjekt_tag(&a.tag))
                || (x.first_upper() && x.an.is_empty()))
    })
}

/// Behind the group stands a second group in the accusative and no preposition („Sie gab ein alten Freund das Buch.“).
fn second_accusative(behind: &[Wd]) -> bool {
    let any = |classes: &[&str], case: &str| {
        behind.iter().any(|x| {
            x.an.iter().any(|a| {
                classes.iter().any(|class| a.tag.starts_with(class)) && a.tag.contains(case)
            })
        })
    };
    any(&["ART", "PRO:POS", "PRO:IND", "PRO:DEM"], ":AKK") && !any(&["PRP"], "")
}

/// A repair of a group: its case, the new form of the determiner and the whole group with it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Repair {
    pub(super) case: Case,
    pub(super) value: String,
}

/// The repairs that change the determiner `w[start]` alone: for every reading of the noun `w[noun]` in which the determiner as written
/// does not agree with it and every adjective as written does, the form of the determiner for that reading. Only cases the
/// governor admits. Where the two agree as written in some reading, a singular of another gender is no repair: a noun of two genders
/// („der Hut“, „die Hut“) would give a wrong first value. Complexity O(readings of the determiner · readings of the noun · synthesis).
pub(super) fn determiner_repairs(
    lex: &dyn Lexicon,
    text: &str,
    w: &[Wd],
    start: usize,
    noun: usize,
    governor: &Governor,
) -> Vec<Repair> {
    let determiner = &w[start];
    let readings: Vec<(&An, Klasse)> = determiner
        .an
        .iter()
        .filter(|a| {
            np::begleiter_with_new(&a.tag)
                && (np::begleiter_tag(&a.tag) || np::lesart_valid(lex, determiner.text, a))
        })
        .filter_map(|a| Some((a, np::class_begleiter(a)?)))
        .collect();
    let written: Vec<np::Form> = readings
        .iter()
        .filter_map(|(a, _)| np::feature_form(&a.tag))
        .collect();
    let targets = np::features(&w[noun].an, np::nomen_tag);
    let agreeing =
        |target: &np::Merkmal| written.iter().any(|form| np::form_contains(form, target));
    let genders: Vec<&str> = targets
        .iter()
        .filter(|t| agreeing(t))
        .map(|t| t.2)
        .collect();
    let other_gender = |target: &np::Merkmal| {
        target.1 == "SIN" && !genders.is_empty() && !genders.contains(&target.2)
    };
    let mut out: Vec<Repair> = Vec::new();
    for target in targets {
        if !governor.admits_determiner(target.0) || agreeing(&target) || other_gender(&target) {
            continue;
        }
        for (reading, class) in &readings {
            let ending = super::kongruenz::ending_from(*class);
            let fits = |x: &Wd| {
                np::gradadverb(x)
                    || x.an.iter().any(|a| {
                        np::adjektiv_tag(&a.tag)
                            && a.tag.rsplit(':').next() == Some(ending)
                            && np::feature_form(&a.tag)
                                .is_some_and(|form| np::form_contains(&form, &target))
                    })
            };
            if !w[start + 1..noun].iter().all(fits) {
                continue;
            }
            let Some(tag) = np::tag_with(&reading.tag, target.0, target.1, Some(target.2)) else {
                continue;
            };
            for raw in np::forms(lex, &reading.lemma, &tag) {
                if !np::begleiter_tag(&reading.tag)
                    && !np::stem_fits(determiner.text, &reading.lemma, &raw)
                {
                    continue;
                }
                let form = super::kongruenz::spelling_like(determiner.text, &raw);
                if form == determiner.text {
                    continue;
                }
                let Some(value) = np::phrase_ersetzt(text, w, start, noun, &[(start, form)]) else {
                    continue;
                };
                let repair = Repair {
                    case: target.0,
                    value,
                };
                if !out.contains(&repair) {
                    out.push(repair);
                }
            }
        }
    }
    out
}
