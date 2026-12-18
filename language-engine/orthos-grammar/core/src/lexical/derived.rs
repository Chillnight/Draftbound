// QG4 P2 (novel cross-check): readings for two kinds of unknown words that are built from a known head.
// The kernel only reads these readings; it never calls an unknown word correctly spelled (that is the job of the speller, which does not use this
// module). A word gets readings only where the split is unambiguous.
// (1) Particle plus finite verb in one word ("ausstreckte" in "wie er den Arm ausstreckte"): the particle is one of a closed class, the rest is
//     a form with verb readings only, at least one of them finite and none an infinitive. The word gets the finite readings of the rest (lemma with the particle).
// (2) Compound adjective with an inflected adjective as head ("himmelblauem"): the front is a known noun (with or without a linking element),
//     the head is a word form with adjective readings only. The word gets the readings of the head form (lemma with the front).
// A word with more than one valid split and a word that mixes word classes in the head gets no readings.
// Complexity: at most L splits with one dictionary query each, L = word length.
use super::cfsa2::Cfsa2;
use super::kompositum;
use super::morph;
use crate::rules::tags;

/// Closed class of verb particles that form one word with a finite verb in a verb-final clause.
const PARTICLES: &[&str] = &[
    "ab", "an", "auf", "aus", "bei", "ein", "fest", "fort", "her", "heran", "herauf", "heraus",
    "herein", "herum", "herunter", "hervor", "hin", "hinauf", "hinaus", "hinein", "hinunter",
    "los", "mit", "nach", "nieder", "vor", "voran", "vorbei", "weg", "weiter", "zu", "zurück",
    "zusammen",
];

const MIN_WORD: usize = 7;
const MAX_WORD: usize = 40;
/// Shortest rest after the particle and shortest adjective head.
const MIN_REST: usize = 4;
/// Shortest front of a compound adjective.
const MIN_FRONT: usize = 3;

fn plain_lower_case(word: &str) -> bool {
    let n = word.chars().count();
    (MIN_WORD..=MAX_WORD).contains(&n)
        && word.chars().all(|c| c.is_alphabetic() && !c.is_uppercase())
}

/// Finite readings of the rest after a particle, if the rest has verb readings only.
fn particle_verb(dict: &Cfsa2, word: &str) -> Vec<(String, String)> {
    let mut found: Vec<(&str, Vec<morph::Analysis>)> = Vec::new();
    for particle in PARTICLES {
        let Some(rest) = word.strip_prefix(particle) else {
            continue;
        };
        if rest.chars().count() < MIN_REST {
            continue;
        }
        let analyses = morph::lookup(dict, rest);
        if !analyses.is_empty()
            && analyses.iter().all(|a| a.tag.starts_with("VER:"))
            && analyses.iter().any(|a| tags::finite(&a.tag).is_some())
            // A form that is also the infinitive ("mitkommen", present plural) is ambiguous: the fused word is mostly the infinitive.
            && !analyses.iter().any(|a| a.tag.starts_with("VER:INF"))
        {
            found.push((particle, analyses));
        }
    }
    match found.as_slice() {
        [(particle, analyses)] => analyses
            .iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .map(|a| (format!("{particle}{}", a.lemma), a.tag.to_string()))
            .collect(),
        _ => Vec::new(),
    }
}

/// Readings of the head form of a compound adjective.
fn compound_adjective(dict: &Cfsa2, word: &str) -> Vec<(String, String)> {
    let chars: Vec<(usize, char)> = word.char_indices().collect();
    let n = chars.len();
    if n < MIN_FRONT + MIN_REST {
        return Vec::new();
    }
    for &(b, _) in &chars[MIN_FRONT..=n - MIN_REST] {
        let (front, head) = (&word[..b], &word[b..]);
        let analyses = morph::lookup(dict, head);
        if analyses.is_empty() || !analyses.iter().all(|a| a.tag.starts_with("ADJ:")) {
            continue;
        }
        if kompositum::front_ok(dict, front) {
            return analyses
                .iter()
                .map(|a| (format!("{front}{}", a.lemma), a.tag.to_string()))
                .collect();
        }
    }
    Vec::new()
}

/// Derived readings (lemma, tag) of an unknown word, empty if none apply.
pub fn readings(dict: &Cfsa2, word: &str) -> Vec<(String, String)> {
    if !plain_lower_case(word) {
        return Vec::new();
    }
    let verb = particle_verb(dict, word);
    if !verb.is_empty() {
        return verb;
    }
    compound_adjective(dict, word)
}

/// Synthesis for the lemma of a compound adjective built by `readings`: the forms of the head lemma with the front in front.
pub fn forms(dict: &Cfsa2, synth: &Cfsa2, lemma: &str, tag: &str) -> Vec<String> {
    if !tag.starts_with("ADJ:")
        || !plain_lower_case(lemma)
        || !morph::lookup(dict, lemma).is_empty()
    {
        return Vec::new();
    }
    let chars: Vec<(usize, char)> = lemma.char_indices().collect();
    let n = chars.len();
    if n < MIN_FRONT + MIN_REST {
        return Vec::new();
    }
    for &(b, _) in &chars[MIN_FRONT..=n - MIN_REST] {
        let (front, head) = (&lemma[..b], &lemma[b..]);
        if !kompositum::front_ok(dict, front) {
            continue;
        }
        let out: Vec<String> = morph::forms(synth, head, tag)
            .into_iter()
            .map(|f| format!("{front}{f}"))
            .collect();
        if !out.is_empty() {
            return out;
        }
    }
    Vec::new()
}
