// KONGRUENZ-ABSTAND: guards and report of the subject-verb check, shared by OG-DE-KONGRUENZ-0029/-0038/-0039 (check_verb_id in p18a.rs) and the distance rules
// (agreement_distance/). Moved from p18a.rs without a change of behaviour (bit comparison of the finding buffers); identifiers renamed to English.
use super::copula::{
    copula_answer, measure_of_a_predicative, plural_copula, CopulaAnswer, CopulaClause,
};
use super::p18a::{
    gross_like, in_pp, nom_numbers, np_nom, report_hint, report_silent, verb_word, Subjekt,
    ID_KONGRUENZ_0029,
};
use super::verb_g3::report_k;
use crate::contract::{EditSafety, Replacement};
use crate::rules::clause::clearly_finite;
use crate::rules::morph::{article_opens_subject, inflect, preferred_tense};
use crate::rules::words::{fin_list, number_is, person_is, Wd};
use crate::rules::{ev, Ctx};

/// Mengenangaben und Teilbezeichnungen: Verb nach Sinn im Singular oder Plural („eine Menge Leute kam/kamen“).
pub(super) const QUANTITY_NOUNS: &[&str] = &[
    "menge",
    "reihe",
    "gruppe",
    "paar",
    "haufen",
    "vielzahl",
    "anzahl",
    "mehrheit",
    "minderheit",
    "rest",
    "hälfte",
    "drittel",
    "viertel",
    "teil",
    "großteil",
    "dutzend",
    "handvoll",
    "zahl",
    "masse",
    "unmenge",
    "unzahl",
    "heer",
    "schar",
    "fülle",
    "mehrzahl",
    "hundert",
    "tausend",
];

/// Kollektiva (Sinnkongruenz möglich; Hinweis in DB-DE-AGREE-0001).
pub(super) const COLLECTIVE_NOUNS: &[&str] = &[
    "belegschaft",
    "bevölkerung",
    "elternschaft",
    "familie",
    "firma",
    "gefolgschaft",
    "gemeinde",
    "gesellschaft",
    "kommission",
    "kundschaft",
    "lehrerschaft",
    "mannschaft",
    "partei",
    "polizei",
    "regierung",
    "studentenschaft",
    "truppe",
    "herde",
    "klasse",
    "armee",
    "jugend",
    "mehrheit",
    "publikum",
    "team",
    "verein",
    "volk",
    "personal",
    "mehrzahl",
    "ensemble",
    "orchester",
    "chor",
    "band",
];

/// The head noun is a quantity expression or a collective (Duden variants of the verb number: "Die Hälfte der Kinder sind krank").
pub(super) fn quantity_or_collective(head: &Wd) -> bool {
    let lemma = head
        .an
        .iter()
        .find(|a| a.tag.starts_with("SUB:"))
        .map(|a| a.lemma.to_lowercase())
        .unwrap_or_default();
    QUANTITY_NOUNS.contains(&lemma.as_str())
        || COLLECTIVE_NOUNS.contains(&lemma.as_str())
        || QUANTITY_NOUNS.contains(&head.lower().as_ref())
}

/// Es gibt im Teilsatz einen anderen Nominativkandidaten außerhalb des Subjekts und from Präpositionalgruppen: ein Personalpronomen, ein
/// Eigenname oder ein Nomen, dessen Lesarten alle Nominativ sind (wie DB-DE-AGREE-0001).
/// F5c (d): with `measures_of` (the text of a plural copula clause) a bare noun that measures the predicative behind it
/// („Meilen lang“, „Wochen krank“) is no subject candidate.
pub(super) fn other_nominative_candidate(
    ws: &[Wd],
    from: usize,
    to: usize,
    fin: &[&crate::rules::words::An],
    lenient: bool,
    measures_of: Option<&str>,
) -> bool {
    let three_sg = fin
        .iter()
        .any(|a| person_is(a, b'3') && number_is(a, "SIN"));
    let three_pl = fin
        .iter()
        .any(|a| person_is(a, b'3') && number_is(a, "PLU"));
    for (i, w) in ws.iter().enumerate() {
        if (i >= from && i < to) || w.declared || in_pp(ws, i) {
            continue;
        }
        let l = w.lower();
        // Lenient mode (distance rules): an article form is judged by its noun phrase below, not by its demonstrative reading ("die ganze Nacht").
        let article_form = lenient && w.an.iter().any(|a| a.tag.starts_with("ART:"));
        if matches!(
            l.as_ref(),
            "ich" | "du" | "er" | "wir" | "ihr" | "man" | "es" | "sie"
        ) || (!article_form
            && w.an.iter().any(|a| {
                (a.tag.starts_with("PRO:PER")
                    || a.tag.starts_with("PRO:IND")
                    || a.tag.starts_with("PRO:DEM")
                    || a.tag.starts_with("PRO:REL"))
                    && a.tag.contains(":NOM")
            }))
        {
            return true;
        }
        if w.first_upper()
            && i > 0
            && (w.an.is_empty() || w.an.iter().any(|a| a.tag.starts_with("EIG:")))
        {
            return true;
        }
        // F5c (a): a masculine group behind „ein“ is a singular subject candidate, also where an adjective in between has further
        // readings („ein alter Freund“; the noun group of np_nom takes only pure adjectives).
        if !lenient
            && three_sg
            && w.has_tag(|t| t.starts_with("ART:") && t.contains(":NOM:"))
            && article_opens_subject(ws, i)
        {
            return true;
        }
        if w.first_upper()
            && i > 0
            && !w.an.is_empty()
            && w.an.iter().all(|a| a.tag.starts_with("SUB:NOM"))
        {
            return true;
        }
        // Eine Nominalgruppe (auch ein Nomen ohne Begleiter) mit Nominativlesart in einer Zahl, die zum Verb passt: das Vorfeld ist dann
        // womöglich ein Objekt („Die Miete zahlen die Mieter“).
        if i >= to || i < from {
            if let Some((_, sg, pl, kopf)) = np_nom(ws, i) {
                // RK24-P4: eine Zeitangabe im Akkusativ („die ganze Nacht“, „jedes Jahr“) ist kein zweiter Subjektkandidat.
                if ws
                    .get(kopf)
                    .is_some_and(|k| crate::rules::tags::time_measure(k.text))
                {
                    continue;
                }
                if (sg && three_sg) || (pl && three_pl) {
                    return true;
                }
            } else if w.first_upper()
                && i > 0
                && w.an.iter().all(|a| a.tag.starts_with("SUB:"))
                && w.an.iter().any(|a| a.tag.starts_with("SUB:NOM"))
                && !measures_of.is_some_and(|text| measure_of_a_predicative(text, ws, i, i))
            {
                // Nomen ohne Begleiter im Singular sind meist Objekte („Medizin“); nur der Plural zählt als Subjektkandidat.
                let (sg, pl) = nom_numbers(w, &["SUB:"]);
                if !sg && pl && three_pl {
                    return true;
                }
            }
        }
    }
    false
}

/// All guards of the subject-verb check: returns the finite readings of the verb at `fi` when none of them fits `subj` and nothing speaks
/// against a report (second finite word, verb-final fragment, imperative reading, archaic ending, another nominative candidate). Shared by
/// check_verb_id and the distance rule (agreement_distance.rs); the distance rules ask no copula (their lenient guard stays).
pub(super) fn finite_verb_conflict<'w>(
    ctx: &Ctx,
    ws: &'w [Wd],
    fi: usize,
    from: usize,
    subj: &Subjekt,
    structure: &str,
) -> Option<Vec<&'w crate::rules::words::An>> {
    finite_verb_conflict_with(ctx, ws, fi, from, subj, structure, None).map(|(fin, _)| fin)
}

/// F5c section 2: the guards of `finite_verb_conflict` with the answer of the copula (families/copula.rs) in place of the broad
/// guard alone. Returns the finite readings and whether the finding is at most a likely error: the copula answers an error in
/// the narrow frame of (b) where the broad guard speaks against it, or the predicative of a numeral-led group is a bare noun (C2).
pub(super) fn finite_verb_conflict_with<'w>(
    ctx: &Ctx,
    ws: &'w [Wd],
    fi: usize,
    from: usize,
    subj: &Subjekt,
    structure: &str,
    copula: Option<&CopulaClause>,
) -> Option<(Vec<&'w crate::rules::words::An>, bool)> {
    let verb = ws.get(fi)?;
    let distance = structure.starts_with("distance");
    if !verb_word(verb) || verb.elided || (verb.first_upper() && fi != 0) {
        return None;
    }
    let fin: Vec<&crate::rules::words::An> = fin_list(verb)
        .into_iter()
        .filter(|a| !a.lemma.contains(' '))
        .collect();
    if fin.is_empty()
        || fin
            .iter()
            .any(|a| person_is(a, subj.person) && number_is(a, subj.zahl))
    {
        return None;
    }
    // Das Verb muss das einzige finite Wort des Teilsatzes sein (sonst ist die Zuordnung unsicher).
    if ws
        .iter()
        .enumerate()
        .any(|(i, w)| i != fi && w.any_finite() && clearly_finite(w))
    {
        return None;
    }
    // Singuläres Subjekt im Vorfeld mit einer Pluralform, die auch Infinitiv ist („Ihr Ziel erreichen“): meist ein Infinitivsatz (Auslassung); KONGRUENZ-0003 deckt den Rest.
    if structure == "vorfeld" && subj.zahl == "SIN" && !clearly_finite(verb) {
        return None;
    }
    // Distance frames (agreement_distance.rs): the verb opens its clause after an inserted element; a verb form that can also be an infinitive
    // needs a following word, otherwise it may be a verb-first fragment.
    if structure == "distance-main" && !clearly_finite(verb) && fi + 1 >= ws.len() {
        return None;
    }
    // Inversion: eine Verbform ohne dritte Person (1./2. Person) kann ein ausgelassenes Subjektpronomen haben („Für diese Aufgabe bringe alle Voraussetzungen mit“).
    if (structure == "inversion"
        && (!fin.iter().any(|a| person_is(a, b'3'))
            || fin
                .iter()
                .any(|a| person_is(a, b'1') && number_is(a, "SIN"))))
        // Distance frame: the subject is stated, so only a form without a third-person reading (imperative "geh") is excluded.
        || (structure == "distance-main" && !fin.iter().any(|a| person_is(a, b'3')))
    {
        return None;
    }
    // Das Verb ist das letzte Wort und es folgt kein Satzzeichen (Absatzende, Zeilenumbruch, Fortsetzung unbekannt): kein sicherer Befund.
    if fi + 1 == ws.len()
        && !ctx.text.get(verb.end as usize..).is_some_and(|r| {
            r.is_empty()
                || r.trim_start().starts_with([
                    '.', '!', '?', ',', ';', ':', '"', '“', '”', '’', '‘', ')', '–', '—',
                ])
        })
    {
        return None;
    }
    // Ist das Verb nicht eindeutig finit (Infinitiv- oder Partizipform), darf kein weiteres Verbwort im Teilsatz stehen (Infinitivkonstruktion).
    // Distance rules: an auxiliary with a participle ("haben ... eröffnet") is a perfect tense, not an infinitive construction.
    let auxiliary = distance
        && verb
            .an
            .iter()
            .any(|a| matches!(&*a.lemma, "haben" | "sein" | "werden"));
    if !clearly_finite(verb)
        && ws.iter().enumerate().any(|(i, w)| {
            i != fi
                && !(auxiliary && w.an.iter().any(|a| a.tag.starts_with("PA2")))
                && w.an
                    .iter()
                    .any(|a| a.tag.starts_with("VER:") && !a.tag.starts_with("VER:AUX:INF"))
        })
    {
        return None;
    }
    // Infinitivgruppe als Subjekt („Das Kalb anbeten, war …“): nach dem Verb folgt ein Komma.
    if !clearly_finite(verb)
        && ctx
            .text
            .get(verb.end as usize..)
            .is_some_and(|r| r.starts_with(','))
    {
        return None;
    }
    // Archaische Endung -et außerhalb from Dental- und Nasalstämmen („bleibet“ statt „bleibt“).
    {
        let t = verb.lower();
        if let Some(stem) = t.strip_suffix("et") {
            let letzte = stem.chars().last();
            let vorletzte = stem.chars().rev().nth(1);
            let dental = matches!(letzte, Some('d') | Some('t'))
                || (matches!(letzte, Some('m') | Some('n'))
                    && vorletzte.is_some_and(|c| !"aeiouäöüy".contains(c)));
            if !dental {
                return None;
            }
        }
    }
    // Eine Frage ohne eindeutig finites Verb („Die Katze schlafen?“) ist meist ein Infinitivsatz.
    if !clearly_finite(verb)
        && ctx
            .text
            .get(verb.end as usize..)
            .is_some_and(|r| r.trim_start().starts_with('?'))
    {
        return None;
    }
    // F5c: the copula answers first; a plural copula with a predicative group in the plural or a quantity subject agrees.
    let answer = copula.map_or(CopulaAnswer::Guards, copula_answer);
    if answer == CopulaAnswer::Agrees {
        return None;
    }
    // Ein anderer Nominativkandidat, der zum Verb passt, schließt die Meldung aus (Prädikatsattraktion, nachgestelltes Subjekt).
    // F5c (b): in the narrow frame of the singular copula the further group is the predicative, so the finding stays, as a likely error.
    let measures_of = (copula.is_some() && plural_copula(ws, fi)).then_some(ctx.text);
    let blocked = other_nominative_candidate(ws, from, subj.ende, &fin, distance, measures_of);
    if blocked && answer != CopulaAnswer::Error {
        return None;
    }
    Some((fin, blocked || answer == CopulaAnswer::LikelyAtMost))
}

/// Builds the suggestions and the evidence of a subject-verb mismatch and reports it under `id` (the report mode differs per rule).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
pub(super) fn report_agreement_mismatch(
    ctx: &mut Ctx,
    verb: &Wd,
    fin: &[&crate::rules::words::An],
    subject_text: &str,
    subj: &Subjekt,
    structure: &str,
    id: &str,
    confidence: u16,
    extra_evidence: &[(&str, &str)],
) {
    let person = (subj.person as char).to_string();
    let fix = inflect(ctx.lex, fin, &person, subj.zahl, preferred_tense(fin));
    if fix.is_empty() {
        return;
    }
    let repl: Vec<Replacement> = fix
        .iter()
        .map(|f| Replacement {
            value: gross_like(verb.text, f),
            safety: EditSafety::SingleToken,
        })
        .collect();
    let evidence = vec![
        ev("subject", subject_text),
        ev("verb", verb.text),
        ev("number", subj.zahl),
        ev("person", &person),
        ev("expected", &fix[0]),
        ev("structure", structure),
    ];
    let mut evidence = evidence;
    evidence.extend(extra_evidence.iter().map(|(key, value)| ev(key, value)));
    if id == ID_KONGRUENZ_0029 {
        report_silent(ctx, id, verb.start, verb.end, repl, evidence, confidence);
    } else if id == "OG-DE-KONGRUENZ-0039" {
        // RK24-P4: die Koordination mit Singular-Verb bleibt ein Hinweis (Sinnkongruenz möglich, Entscheidung G41); Bestandshinweise (DB-DE-AGREE-0001) haben Vorrang.
        report_hint(ctx, id, verb.start, verb.end, repl, evidence);
    } else {
        // RK24-P4: Hinweise der Bestandsregeln (DB-DE-AGREE-0001) an derselben Stelle weichen dem Fehlerbefund.
        report_k(ctx, id, verb.start, verb.end, repl, evidence, confidence);
    }
}
