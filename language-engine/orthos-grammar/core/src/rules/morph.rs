// W7-GrammatikEngine: Morphologie der Regeln (Owner Paket D), vorbehaltlich C0.
// Nachbildung von preferredTense, inflect, npNumber, subjectAfterVerb und conjunct (german-syntax.mjs). Formen
// entstehen ausschliesslich ueber Lexicon::synthesize (CE-04). Komplexitaet inflect: O(A * F) mit A Analysen und
// F Formen je Synthese (hoechstens CORE_LIMITS.forms_per_synthesis = 16).
use super::tags::{any_prefix, comparison_particle, finite, jed_kein_manch};
use super::words::{An, Wd};
use crate::contract::Lexicon;
use std::rc::Rc;

/// JS: preferredTense(analyses) – die erste Zeitform in der Reihenfolge PRÄ, PRT, KJ1, KJ2, die vorkommt.
pub fn preferred_tense(an: &[&An]) -> Option<&'static str> {
    ["PRÄ", "PRT", "KJ1", "KJ2"].into_iter().find(|t| {
        an.iter()
            .any(|a| finite(&a.tag).is_some_and(|f| f.tense == *t))
    })
}

/// JS: inflect(analyses, person, number, targetTense). Ergebnis nur bei genau einer Grundform und hoechstens drei Formen.
/// Draftbound-Analysen (Tag endet auf :REV) sind Belege und keine Synthesegrundlage.
pub fn inflect(
    lex: &dyn Lexicon,
    analyses: &[&An],
    person: &str,
    number: &str,
    target_tense: Option<&str>,
) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut lemmas: Vec<Rc<str>> = Vec::new();
    for a in analyses {
        let tag: &str = &a.tag;
        let Some(fin) = finite(tag) else { continue };
        if tag.ends_with(":REV") {
            continue;
        }
        let tense = target_tense.unwrap_or(fin.tense);
        let target = format!(
            "{}:{}:{}:{}{}",
            &tag[..fin.colon],
            person,
            number,
            tense,
            &tag[fin.end..]
        );
        let lemma: &str = &a.lemma;
        let produced = lex.synthesize(lemma, &target);
        if !produced.is_empty() && !lemmas.iter().any(|l| &**l == lemma) {
            lemmas.push(Rc::clone(&a.lemma));
        }
        for f in produced {
            if !out.contains(&f) {
                out.push(f);
            }
        }
    }
    if lemmas.len() == 1 && out.len() <= 3 {
        out
    } else {
        Vec::new()
    }
}

/// JS: npNumber(np) – Numerus einer Nominalphrase aus Nomen und Vorfeld-Determinantien oder Adjektiven.
pub fn np_number(np: &[Wd]) -> Option<&'static str> {
    let noun = np.last()?;
    if noun.declared || !noun.first_upper() {
        return None;
    }
    let mut options: Vec<String> = noun
        .an
        .iter()
        .filter(|a| any_prefix(&a.tag, &["SUB:NOM:SIN:", "SUB:NOM:PLU:"]))
        .map(|a| {
            let f: Vec<&str> = a.tag.split(':').collect();
            format!(
                "{}:{}",
                f.get(2).copied().unwrap_or(""),
                f.get(3).copied().unwrap_or("")
            )
        })
        .collect();
    if options.is_empty() || noun.an.iter().any(|a| any_prefix(&a.tag, &["EIG", "VER"])) {
        return None;
    }
    for part in &np[..np.len() - 1] {
        let nom: Vec<String> = part
            .an
            .iter()
            .filter(|a| {
                any_prefix(
                    &a.tag,
                    &[
                        "ART:NOM:",
                        "PRO:POS:NOM:",
                        "PRO:DEM:NOM:",
                        "PRO:IND:NOM:",
                        "ADJ:NOM:",
                    ],
                )
            })
            .map(|a| {
                let f: Vec<&str> = a.tag.split(':').collect();
                let i = f.iter().position(|x| *x == "NOM").unwrap_or(0);
                format!(
                    "{}:{}",
                    f.get(i + 1).copied().unwrap_or(""),
                    f.get(i + 2).copied().unwrap_or("")
                )
            })
            .collect();
        if nom.is_empty() {
            return None;
        }
        options.retain(|o| {
            let first = o.split(':').next().unwrap_or("");
            nom.iter()
                .any(|n| n == o || (n.ends_with(":ALG") && n.starts_with(first)))
        });
    }
    let mut numbers: Vec<&str> = Vec::new();
    for o in &options {
        let num = o.split(':').next().unwrap_or("");
        if !numbers.contains(&num) {
            numbers.push(num);
        }
    }
    match numbers.as_slice() {
        [only] if *only == "SIN" => Some("SIN"),
        [only] if *only == "PLU" => Some("PLU"),
        _ => None,
    }
}

/// GLP4 Runde 2: veraltete Singularformen, die die Lexik als Form führt und die in den Romanen Fehlbefunde ausgelöst haben
/// (z. B. „Stirne“ als Akkusativ, „Bette“, „Herze“, „Gehöfte“, „Gerüste“). Sie sind nie sicher; ein Befund entfällt.
/// Runde 3: Gleiche Klasse der Sammel- und Singularformen auf -e („das Geräte“, „das Beschläge“, „ein Gewirre“) und die
/// veraltete Dativform „dem Einverständnisse“; Befund entfällt wie bei „Stirne“.
/// Quelle: Befundprüfung der acht dev-Romane (Bestand, 19. Jahrhundert); Duden-Einzelabfrage nicht erfolgt.
pub fn archaische_form(text: &str) -> bool {
    matches!(
        text.to_lowercase().as_str(),
        "stirne"
            | "bette"
            | "herze"
            | "gehöfte"
            | "gerüste"
            | "geräte"
            | "beschläge"
            | "gewirre"
            | "einverständnisse"
    )
}

/// Case, number and gender of a reading („NOM“, „SIN“, „MAS“): the three fields behind the first case field of the tag.
fn case_number_gender(tag: &str) -> Option<(&str, &str, &str)> {
    let mut fields = tag
        .split(':')
        .skip_while(|f| !matches!(*f, "NOM" | "GEN" | "DAT" | "AKK"));
    Some((fields.next()?, fields.next()?, fields.next().unwrap_or("")))
}

/// F5c (DB-DE-AGREE-0001 version 5): the article at `k` opens a subject group when its noun group can only be a nominative:
/// the article, the adjectives in between and the noun share a nominative reading and no accusative reading („ein Freund“,
/// „ein alter Freund“, with a masculine noun). A group that can be an accusative too („ein Lied“, „ein Geräusch“) keeps the
/// verdict of the base. Also asked by the broad guard of OG-DE-KONGRUENZ-0029 (families/agreement_guards.rs). The tag prefix
/// „ART:NOM“ asked before matches no tag of the dictionary (articles are „ART:DEF:…“ and „ART:IND:…“), so of the articles
/// only „ein“ is new here; the others count through their pronoun readings as before.
pub(crate) fn article_opens_subject(rest: &[Wd], k: usize) -> bool {
    // A group behind a comparison particle is the standard of the comparison („Die Kinder spielte wie ein Wirbelwind.“), not
    // the subject, as a group behind a preposition is none.
    if k > 0 && comparison_particle(&rest[k - 1].lower()) {
        return false;
    }
    let article = |t: &str| t.starts_with("ART:");
    let mut shared: Vec<(&str, &str, &str)> = rest[k]
        .an
        .iter()
        .filter(|a| article(&a.tag))
        .filter_map(|a| case_number_gender(&a.tag))
        .collect();
    let fits = |a: &(&str, &str, &str), b: &(&str, &str, &str)| {
        a.0 == b.0 && a.1 == b.1 && (a.2 == b.2 || a.2.is_empty() || b.2.is_empty())
    };
    let mut at = k + 1;
    while let Some(word) = rest.get(at) {
        let noun = word.first_upper() && word.has_tag(|t| t.starts_with("SUB:"));
        // An attributive adjective may have further readings („alter“ is also an imperative); only its adjective readings count.
        let adjective = !noun && word.has_tag(|t| t.starts_with("ADJ:"));
        if !noun && !(adjective && at < k + 3) {
            return false;
        }
        let prefix = if noun { "SUB:" } else { "ADJ:" };
        let readings: Vec<(&str, &str, &str)> = word
            .an
            .iter()
            .filter(|a| a.tag.starts_with(prefix))
            .filter_map(|a| case_number_gender(&a.tag))
            .collect();
        shared.retain(|s| readings.iter().any(|r| fits(s, r)));
        if noun {
            return shared.iter().any(|s| s.0 == "NOM") && !shared.iter().any(|s| s.0 == "AKK");
        }
        at += 1;
    }
    false
}

/// JS: subjectAfterVerb(rest) – ein Subjekt (Pronomen, Eigenname, Nominativ) folgt noch im Teilsatz.
pub fn subject_after_verb(rest: &[Wd]) -> bool {
    for k in 0..rest.len() {
        let x = &rest[k];
        if x.declared
            || x.has_tag(|t| {
                any_prefix(t, &["PRO:PER:NOM", "PRO:IND:NOM", "PRO:DEM:NOM", "EIG:NOM"])
            })
        {
            return true;
        }
        if x.has_tag(|t| any_prefix(t, &["PRO:POS:NOM", "PRO:DEM:NOM", "PRO:IND:NOM"]))
            || (x.has_tag(|t| t.starts_with("ART:") && t.contains(":NOM:"))
                && article_opens_subject(rest, k))
        {
            let prev_prp = k >= 1 && rest[k - 1].has_tag(|t| t.starts_with("PRP"));
            if k == 0 || !prev_prp {
                return true;
            }
        }
        if x.has_tag(|t| t.starts_with("SUB:NOM")) {
            let prev_word =
                k >= 1 && rest[k - 1].has_tag(|t| any_prefix(t, &["PRP", "ART", "PRO", "ADJ"]));
            if !prev_word {
                return true;
            }
        }
    }
    false
}

/// JS: conjunct(from, to) im Block "Koordiniertes Subjekt" – eine Nominalphrase, die als Teil einer Koordination gilt.
pub fn conjunct_ok(words: &[Wd], from: usize, to: usize) -> bool {
    let Some(part) = words.get(from..to) else {
        return false;
    };
    if part.is_empty() || part.len() > 4 || part.iter().any(|x| jed_kein_manch(&x.lower())) {
        return false;
    }
    let Some(head) = part.last() else {
        return false;
    };
    if !head.first_upper() {
        return false;
    }
    if head.declared || head.has_tag(|t| t.starts_with("EIG")) {
        return part.len() == 1;
    }
    head.has_tag(|t| t.starts_with("SUB:NOM"))
        && part[..part.len() - 1].iter().all(|x| {
            x.has_tag(|t| any_prefix(t, &["ART:NOM", "PRO:POS:NOM", "PRO:DEM:NOM", "ADJ:NOM"]))
        })
}

/// Personalpronomen-Vorgabe aus PRON (JS). `Bogus`: Objektprototyp-Schluessel ("constructor", "__proto__"), die in JS
/// truthy sind, aber keine Person und keinen Numerus liefern; sie fuehren in JS zu keinem Befund.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PronEntry {
    Spec(u8, &'static str),
    Bogus,
}

/// Abgleich eines kleingeschriebenen Wortes mit PRON; None fuer alle anderen Woerter.
pub fn pron_entry(lower: &str) -> Option<PronEntry> {
    match lower {
        "ich" => Some(PronEntry::Spec(b'1', "SIN")),
        "du" => Some(PronEntry::Spec(b'2', "SIN")),
        "er" => Some(PronEntry::Spec(b'3', "SIN")),
        "wir" => Some(PronEntry::Spec(b'1', "PLU")),
        "ihr" => Some(PronEntry::Spec(b'2', "PLU")),
        "constructor" | "__proto__" => Some(PronEntry::Bogus),
        _ => None,
    }
}
