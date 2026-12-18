// F12 (OG-DE-KONGRUENZ-0001 version 8, OG-DE-KASUS-0009 version 5): the lists of the findings that cover a noun group. The rules build their values
// for the case of the determiner as written or of the preposition; here, behind the solver, the place of the group orders them
// (governor.rs) and the repairs of the determiner join them („Sie dankte ein netten Frau.“: „einer netten Frau“ first). No verdict and no level
// changes. Also the marks of OG-DE-KONGRUENZ-0002 that other rules ask for.
use super::governor::{determiner_repairs, governor, Case, Governor, Repair, Source};
use super::kongruenz::np;
use super::{kongruenz, konsistenz_befund};
use crate::contract::{EditSafety, Kind, Lexicon, RawFinding, Region, Replacement};
use crate::rules::words::Wd;
use crate::rules::{rule_index, Ctx};

/// Structure value of OG-DE-KONGRUENZ-0002 where the finding covers the whole group and its list holds a repaired determiner.
pub(super) const STRUCTURE_DETERMINER: &str = "begleiter";

/// A finding of OG-DE-KONGRUENZ-0002 with a repaired determiner.
pub(in crate::rules) fn covers_group(f: &RawFinding) -> bool {
    Some(f.rule) == rule_index(kongruenz::ID_0002)
        && f.evidence
            .iter()
            .any(|(key, value)| key == "structure" && value == STRUCTURE_DETERMINER)
}

/// Does such a finding open at this determiner? Then the preposition rules (OG-DE-KASUS-0003 and -0012) give none on it: one finding for the
/// group.
pub(super) fn determiner_repaired(ctx: &Ctx, determiner: &Wd) -> bool {
    ctx.out
        .iter()
        .rev()
        .take_while(|f| f.start >= determiner.start)
        .any(|f| f.start == determiner.start && f.kind == Kind::Error && covers_group(f))
}

/// Orders and completes the lists of OG-DE-KONGRUENZ-0001 and OG-DE-KASUS-0009 on the groups of the clause part `w`. Complexity O(findings of
/// the sentence · w).
pub(super) fn order_lists(ctx: &mut Ctx, w: &[Wd]) {
    let Some(first) = w.first() else { return };
    let rules = [
        rule_index(kongruenz::ID_0001),
        rule_index(konsistenz_befund::ID_KASUS_PRAEP),
    ];
    let (lex, text, region) = (ctx.lex, ctx.text, ctx.region);
    for f in ctx
        .out
        .iter_mut()
        .rev()
        .take_while(|f| f.start >= first.start)
        .filter(|f| rules.contains(&Some(f.rule)))
    {
        let (Some(start), Some(noun)) = (
            w.iter().position(|x| x.start == f.start),
            w.iter().position(|x| x.end == f.end),
        ) else {
            continue;
        };
        // „um einer Uhr“ has its one value („um ein Uhr“), a noun of time behind a temporal preposition its dative.
        if start >= noun || w[noun].lower() == "uhr" || kongruenz::temporal_dativ(w, start, noun) {
            continue;
        }
        let place = governor(w, start, noun + 1);
        let repairs = determiner_repairs(lex, text, w, start, noun, &place);
        let own: Vec<(String, Vec<Case>)> = f
            .replacements
            .iter()
            .map(|r| (r.value.clone(), cases_of(lex, region, &r.value)))
            .collect();
        let values = joined_list(&own, &repairs, &place, noun > start + 1);
        if values.iter().eq(own.iter().map(|(value, _)| value)) {
            continue;
        }
        let first_case = own
            .iter()
            .filter(|(value, _)| Some(value) == values.first())
            .flat_map(|(_, cases)| cases.iter().copied())
            .chain(
                repairs
                    .iter()
                    .filter(|r| Some(&r.value) == values.first())
                    .map(|r| r.case),
            )
            .min_by_key(|case| place.rank(case));
        for (key, value) in &mut f.evidence {
            match (key.as_str(), first_case) {
                ("expected", _) => value.clone_from(&values[0]),
                ("kasus", Some(case)) => *value = case.to_string(),
                _ => {}
            }
        }
        let safety = if values.len() > 1 {
            EditSafety::SuggestOnly
        } else {
            EditSafety::MultiToken
        };
        f.replacements = values
            .into_iter()
            .map(|value| Replacement { value, safety })
            .collect();
    }
}

/// The cases a group can have: readings that its first word, a determiner, and its last word, the noun, share.
fn cases_of(lex: &dyn Lexicon, region: Region, group: &str) -> Vec<Case> {
    let mut words = group.split_whitespace();
    let (Some(determiner), Some(noun)) = (words.next(), words.next_back()) else {
        return Vec::new();
    };
    let forms = |word: &str, accepted: fn(&str) -> bool| -> Vec<np::Form> {
        lex.analyze(word, false, region)
            .candidates
            .iter()
            .filter(|c| accepted(&c.tag))
            .filter_map(|c| np::feature_form(&c.tag))
            .collect()
    };
    let nouns = forms(noun, np::nomen_tag);
    let mut out: Vec<Case> = Vec::new();
    for form in forms(&determiner.to_lowercase(), np::begleiter_with_new) {
        if !out.contains(&form.0) && nouns.iter().any(|n| np::form_teilen(&form, n)) {
            out.push(form.0);
        }
    }
    out
}

/// The values of the rule, each with the cases it can have, joined with the repairs of the determiner. The order of the rule moves only where
/// the place names the case: behind a two-way preposition whose verb shows direction or place, and, where a repair of the determiner is new and
/// the group has an adjective, behind a preposition, beside a dative verb or a second object and for a noun of time. Elsewhere the
/// values of the rule stay in front.
fn joined_list(
    own: &[(String, Vec<Case>)],
    repairs: &[Repair],
    governor: &Governor,
    has_adjective: bool,
) -> Vec<String> {
    let known = |value: &str| own.iter().any(|(v, _)| v == value);
    let governed = governor.follows_the_verb()
        || (has_adjective
            && repairs.iter().any(|r| !known(&r.value))
            && matches!(
                governor.source,
                Source::Preposition | Source::DativeVerb | Source::SecondObject | Source::Time
            ));
    let repaired = |r: &Repair| (governor.rank(r.case), r.value.clone());
    let mut ranked: Vec<(usize, String)> = Vec::new();
    if governed {
        if has_adjective || governor.only {
            ranked.extend(repairs.iter().map(repaired));
        }
        ranked.extend(own.iter().map(|(value, cases)| {
            let rank = cases.iter().map(|case| governor.rank(case)).min();
            (rank.unwrap_or(usize::MAX), value.clone())
        }));
        ranked.sort_by_key(|(rank, _)| *rank);
    } else {
        ranked.extend(own.iter().map(|(value, _)| (0, value.clone())));
        if has_adjective || governor.source == Source::Written {
            ranked.extend(repairs.iter().map(repaired));
        }
    }
    let mut out: Vec<String> = Vec::new();
    for (_, value) in ranked {
        if !out.contains(&value) {
            out.push(value);
        }
    }
    out.truncate(kongruenz::MAX_VORSCHLAEGE);
    out
}
