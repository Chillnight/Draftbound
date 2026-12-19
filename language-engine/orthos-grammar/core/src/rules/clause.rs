// W7-GrammatikEngine: Teilsatzhilfen der Regeln (Owner Paket D), vorbehaltlich C0.
// Nachbildung der JS-Hilfsfunktionen constituent, startsMainClause, finiteBoundary, clauseEndsFinite,
// clauseOpensWithSubject, copulaBefore, parallelContrast, focusBelongsToMainClause, isTimeOrMeasure,
// infinitiveIntroducerAt, cleanInfinitiveGroup, zuInfinitiveEnd (german-syntax.mjs). Kein Woerterbuchzugriff;
// Eingaben sind Wortsichten je Teilsatz. Komplexitaet je Teilsatz O(w), constituent O(w) je Startposition.
use super::families::komma::liste_m3::einleitende_konjunktion;
use super::lists;
use super::sicht::SatzView;
use super::tags;
use super::words::{fin_list, Wd};
use super::{epoche_modern, rule_index, Ctx};
use crate::contract::{Boundary, Segmentation, TokenKind};

/// JS: clearlyFinite – finite Lesart und keine nichtfinite oder klar nominale/adverbiale Lesart.
pub fn clearly_finite(w: &Wd) -> bool {
    w.any_finite()
        && !w
            .an
            .iter()
            .any(|a| tags::nonfinite_verb(&a.tag) || tags::clearly_cat(&a.tag))
}

/// F9-DE K-1: how a clause part reads that opens with „seid“ right before a subject pronoun.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SeitClause {
    /// No seit clause: every rule reads the part as before.
    No,
    /// The last word is a finite form that agrees with the pronoun and is the infinitive too („wohnen“), and the part is
    /// bounded as a subordinate clause: the conjunction „seit“ is likely; a verb-first clause of „sein“ with a bare
    /// infinitive („Sind wir morgen schwimmen?“) stays possible.
    Likely,
    /// The last word of the part is clearly finite: „sein“ cannot be the verb of the clause, the conjunction is certain.
    Certain,
}

/// F9-DE K-1: the one predicate of a seit clause. OG-DE-KONTEXT-0004 reports the part; DB-DE-AGREE-0002, OG-DE-VERB-0060
/// and OG-DE-VERB-0040 give no finding in it, so that exactly one rule speaks. `ti` indexes `sicht.parts`; `question` is
/// the sentence type from the terminal mark (Sentence::satzart). The first word of the part is „seid“ (capitalised only as
/// the first word of the sentence) with verb readings only, the second a subject pronoun other than „ihr“
/// (tags::subject_pron_ci), and no word of the part is an „ihr“ subject or lacks a reading (KONTEXT-0004 leaves such a part
/// to the other rules). Certain: the last word is clearly finite (the condition of KONTEXT-0004 before F9-DE). Likely: the
/// last word agrees with the pronoun beside an infinitive reading, and the part is bounded (subclause_bound).
/// Complexity O(W · K) with W words of the sentence and K readings per word.
pub fn seit_clause(sicht: &SatzView<'_>, ti: usize, question: bool) -> SeitClause {
    let Some(part) = sicht.parts.get(ti) else {
        return SeitClause::No;
    };
    let ws = sicht.word_range(part);
    let (Some(seid), Some(pronoun), Some(last)) = (ws.first(), ws.get(1), ws.last()) else {
        return SeitClause::No;
    };
    let opens = seid.text == "seid" || (part.start == 0 && seid.text == "Seid");
    if ws.len() < 3
        || !opens
        || seid.an.is_empty()
        || !seid.an.iter().all(|a| a.tag.starts_with("VER"))
        || pronoun.declared
        || !tags::subject_pron_ci(pronoun.text)
        || ws.iter().any(|w| {
            w.an.is_empty()
                || w.an
                    .iter()
                    .any(|a| a.tag.starts_with("PRO:PER:NOM:PLU") && a.tag.contains(":2"))
        })
    {
        return SeitClause::No;
    }
    if clearly_finite(last) {
        return SeitClause::Certain;
    }
    if finite_beside_infinitive(pronoun, last) && subclause_bound(sicht, ti, question) {
        SeitClause::Likely
    } else {
        SeitClause::No
    }
}

/// F9-DE K-1: the last word has a finite reading that agrees with the subject pronoun in person and number („sie“: third
/// person, either number) and an infinitive reading beside it („wir … wohnen“). Complexity O(K).
fn finite_beside_infinitive(pronoun: &Wd, last: &Wd) -> bool {
    let (person, number) = match pronoun.lower().as_ref() {
        "ich" => (b'1', Some("SIN")),
        "du" => (b'2', Some("SIN")),
        "er" | "es" | "man" => (b'3', Some("SIN")),
        "wir" => (b'1', Some("PLU")),
        "sie" => (b'3', None),
        _ => return false,
    };
    let agrees = last.an.iter().any(|a| {
        tags::finite(&a.tag)
            .is_some_and(|f| f.person == person && number.is_none_or(|n| f.number == n))
    });
    agrees && last.an.iter().any(|a| tags::ver_inf(&a.tag))
}

/// F9-DE K-1: the part `ti` is bounded as a subordinate clause, one fact for the four readers of seit_clause: (i) it ends at a
/// comma and a later part of the sentence holds a finite verb (finite_verb), or (ii) the part before ends at a comma and this
/// part ends a sentence that is no question. Complexity O(W · K).
fn subclause_bound(sicht: &SatzView<'_>, ti: usize, question: bool) -> bool {
    let Some(part) = sicht.parts.get(ti) else {
        return false;
    };
    let mut later = sicht
        .parts
        .iter()
        .skip(ti + 1)
        .flat_map(|t| sicht.word_range(t))
        .peekable();
    if later.peek().is_some() {
        return part.boundary == Boundary::Comma && later.any(|w| finite_verb(w));
    }
    !question
        && ti
            .checked_sub(1)
            .and_then(|k| sicht.parts.get(k))
            .is_some_and(|t| t.boundary == Boundary::Comma)
}

/// F9-DE K-1: a finite verb of a later part: clearly finite, or a finite reading with verb readings only, also beside the
/// infinitive („…, husten wir kaum.“: the main clause opens with its finite verb). A noun with a finite reading („Nacht“) is
/// none. Complexity O(K).
fn finite_verb(w: &Wd) -> bool {
    clearly_finite(w) || (w.any_finite() && w.an.iter().all(|a| a.tag.starts_with("VER")))
}

/// JS: takesInfinitive – Modal oder Verb, das den blanken Infinitiv regiert.
pub fn takes_infinitive(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("VER:MOD:") || lists::has(lists::BARE_INFINITIVE_VERBS, &a.lemma)
    })
}

/// JS: constituent(ws) – Laenge der Vorfeldkonstituente am Anfang von ws, 0 wenn keine.
pub fn constituent(ws: &[Wd]) -> usize {
    let Some(x) = ws.first() else { return 0 };
    let eig = |w: &Wd| w.declared || w.has_tag(|t| t.starts_with("EIG"));
    if eig(x) {
        let mut k = 1usize;
        while ws.get(k).is_some_and(eig) {
            k += 1;
        }
        return k;
    }
    if x.has_tag(|t| tags::any_prefix(t, &["PRO:PER:NOM", "PRO:DEM:NOM", "PRO:IND:NOM"]))
        && !ws.get(1).is_some_and(|w| w.first_upper())
    {
        return 1;
    }
    // Nomenkopf: grossgeschriebene Nominallesart oder unbekanntes grossgeschriebenes Wort (typisch Kompositum).
    let noun_at = |k: usize| -> bool {
        ws.get(k).is_some_and(|w| {
            !w.declared
                && w.first_upper()
                && (w.has_tag(|t| t.starts_with("SUB")) || w.an.is_empty())
        })
    };
    // Nominalphrase ohne Attribute; liefert den Endindex (exklusiv) oder 0.
    let bare_np = |start: usize| -> usize {
        let mut k = start;
        if ws.get(k).is_some_and(|w| {
            w.has_tag(|t| tags::any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "PRO:IND"]))
        }) {
            k += 1;
        }
        while ws
            .get(k)
            .is_some_and(|w| w.has_tag(|t| t.starts_with("ADJ")) && !w.first_upper())
        {
            k += 1;
        }
        if noun_at(k) {
            k + 1
        } else {
            0
        }
    };
    // NP mit bis zu zwei angehaengten Praepositional- oder Genitivattributen.
    let np = |start: usize| -> usize {
        let mut end = bare_np(start);
        if end == 0 {
            return 0;
        }
        for _ in 0..2 {
            let Some(w) = ws.get(end) else { break };
            if w.has_tag(|t| t.starts_with("PRP")) && !w.has_tag(|t| t.starts_with("ZUS")) {
                let pp = bare_np(end + 1);
                if pp == 0 {
                    break;
                }
                end = pp;
                continue;
            }
            if w.has_tag(|t| tags::any_prefix(t, &["ART:GEN", "PRO:POS:GEN"])) {
                let gen = bare_np(end);
                if gen == 0 {
                    break;
                }
                end = gen;
                continue;
            }
            break;
        }
        end
    };
    if x.has_tag(|t| t.starts_with("PRP")) {
        // Praeposition + Personalpronomen ("hinter ihm") oder + Nominalphrase.
        if ws
            .get(1)
            .is_some_and(|w| w.has_tag(|t| tags::any_prefix(t, &["PRO:PER:DAT", "PRO:PER:AKK"])))
        {
            return 2;
        }
        return np(1);
    }
    let n = np(0);
    if n != 0 {
        return n;
    }
    if x.has_tag(|t| tags::any_prefix(t, &["ADV", "NEG"])) && !x.has_tag(|t| t.starts_with("VER")) {
        return 1;
    }
    0
}

/// JS: startsMainClause(right, left) – genau eine Vorfeldkonstituente, danach ein finites Verb (Verbzweitsatz).
pub fn starts_main_clause(right: &[Wd], left: &[Wd]) -> bool {
    let k = constituent(right);
    if k == 0 {
        return false;
    }
    let Some(verb) = right.get(k) else {
        return false;
    };
    if verb.declared || !verb.any_finite() || verb.first_upper() {
        return false;
    }
    // Ein infinitdeutiges Verb nach Modal- oder Hilfsverb links gehoert zum linken Satz.
    if verb.has_tag(tags::ver_inf)
        && left
            .iter()
            .any(|x| x.has_tag(|t| tags::any_prefix(t, &["VER:AUX:", "VER:MOD:"])))
    {
        return false;
    }
    true
}

/// JS: startsMainOrSubClause(right, left).
pub fn starts_main_or_sub(right: &[Wd], left: &[Wd]) -> bool {
    if starts_main_clause(right, left) {
        return true;
    }
    match (right.first(), right.last()) {
        (Some(first), Some(last)) => {
            right.len() >= 3
                && lists::has(lists::LEADING_SUBJUNCTIONS, first.text)
                && first.has_tag(|t| t.starts_with("KON:UNT"))
                && last.any_finite()
        }
        _ => false,
    }
}

/// NN-K: `words[i]` ist eine Subjunktion, die einen Nebensatz eindeutig eröffnet. Geschlossene Klasse aus den Listen der Kommaregel:
/// die sicheren Subjunktionen (weil, dass, obwohl …) sind nur unterordnend; die geschützten (wenn, bevor, sobald …) zählen nur, wenn
/// ein Subjekt folgt (clause_opens_with_subject), denn sie haben Adverb- oder Präpositionsgebrauch (seitdem). Homographe von
/// Präposition, Adverb oder Vergleichspartikel (bis, während, seit, als, wie, da, damit) zählen nie.
pub fn closing_subjunction(words: &[Wd], i: usize) -> bool {
    let Some(w) = words.get(i) else { return false };
    if w.declared || !w.has_tag(|t| t.starts_with("KON:UNT")) {
        return false;
    }
    // Alte Schreibung „daß“ zählt wie „dass“ (gleicher Listeneintrag, nur die Schreibung ist normalisiert).
    let form = w.lower().replace('ß', "ss");
    lists::has(lists::SAFE_SUBJUNCTIONS, &form)
        || (lists::has(lists::GUARDED_SUBJUNCTIONS, &form)
            && !matches!(form.as_str(), "bis" | "während")
            && clause_opens_with_subject(&words[i + 1..]))
}

/// NN-K: Stelle der Subjunktion, die den Hauptsatz abschließt. Steht hinter dem ersten Wort mit finiter Lesart (auch „spielen“,
/// „laufen“: Plural oder Infinitiv) ohne Komma eine eindeutige Subjunktion (closing_subjunction), so eröffnet sie einen Nebensatz und
/// schließt den Hauptsatz ab, wie es ein Komma täte. Keine Stelle gibt es ohne solche Subjunktion oder wenn vorher schon ein Wort mit
/// unterordnender Lesart steht (vorangestellter oder verschachtelter Nebensatz, Homograph wie „als“ oder „da“): dann gilt die ganze
/// Wortfolge (wie bisher).
pub fn main_clause_close(words: &[Wd]) -> Option<usize> {
    let finite = words
        .iter()
        .position(|w| w.any_finite() && !w.first_upper())?;
    let close = (finite + 1..words.len()).find(|&i| closing_subjunction(words, i))?;
    let subordinate_before = words[..close]
        .iter()
        .any(|w| w.has_tag(|t| t.starts_with("KON:UNT")));
    (!subordinate_before).then_some(close)
}

/// NN-K: Länge der Wortfolge, die für die Kongruenzprüfung des Hauptsatzes gilt (main_clause_close). Die Länge schließt die Subjunktion
/// als letztes Wort ein: Sie steht an der Stelle des fehlenden Kommas, das Verb ist dann nicht das letzte Wort des Teilsatzes.
pub fn main_clause_len(words: &[Wd]) -> usize {
    main_clause_close(words).map_or(words.len(), |close| close + 1)
}

/// Verbstellung eines Teilsatzes aus der Wortsicht (Merkmal GL-P1 Runde 2): Stelle des ersten klar finiten Wortes.
/// Klar finit heißt: finite Lesart ohne nichtfinite oder klar kategoriale Lesart (clearly_finite). Ein Homograph wie
/// „lange“ (VER:langen und ADJ:lang) zählt deshalb nicht als Verb.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verbstellung {
    /// Kein klar finites Wort im Teilsatz.
    Keine,
    /// Verberststellung: das Finitum steht an Position 0.
    Erst,
    /// Verbzweitstellung: das Finitum steht an Position 1 oder 2 (nach einer Vorfeldkonstituente).
    Zweit,
    /// Späte Stellung: das Finitum steht ab Position 3.
    Spaet,
}

/// Verbstellung des Teilsatzes (siehe Verbstellung).
pub fn verbstellung(words: &[Wd]) -> Verbstellung {
    match words.iter().position(clearly_finite) {
        None => Verbstellung::Keine,
        Some(0) => Verbstellung::Erst,
        Some(1) | Some(2) => Verbstellung::Zweit,
        Some(_) => Verbstellung::Spaet,
    }
}

/// Der Teilsatz enthält mindestens ein klar finites Wort (Verbstellung ungleich Keine).
pub fn has_finitum(words: &[Wd]) -> bool {
    verbstellung(words) != Verbstellung::Keine
}

/// Wie starts_main_clause, das Verb muss aber klar finit sein (Verbzweitsatz mit klarem Finitum). Grundlage der sicheren
/// Teilzweige GLP1-001 und GLP1-002; die JS-Hilfsfunktion startsMainClause bleibt unverändert (Paritätsbezug).
pub fn starts_main_clause_clear(right: &[Wd], left: &[Wd]) -> bool {
    starts_main_clause(right, left) && right.get(constituent(right)).is_some_and(clearly_finite)
}

/// Modalpartikellesart (ADV:MOD) eines Wortes, z. B. „doch“, „auch“, „ja“ nach „denn“.
pub fn modalpartikel(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("ADV:MOD"))
}

/// JS: nominativeAt(words, k).
pub fn nominative_at(words: &[Wd], k: usize) -> bool {
    words.get(k).is_some_and(|w| {
        w.has_tag(|t| {
            tags::prefixed_nom(
                t,
                &["ART", "PRO:PER", "PRO:DEM", "PRO:IND", "PRO:POS", "SUB"],
            )
        })
    })
}

/// JS: subjectAt(words, k).
pub fn subject_at(words: &[Wd], k: usize) -> bool {
    words
        .get(k)
        .is_some_and(|w| w.has_tag(tags::subject_at_tag))
}

/// JS: finiteBoundary(words, i) – Ende eines vorangestellten Nebensatzes am finiten Verb words[i].
pub fn finite_boundary(words: &[Wd], i: usize) -> bool {
    let (Some(a), Some(b)) = (words.get(i), words.get(i + 1)) else {
        return false;
    };
    if a.first_upper() || b.first_upper() || a.declared || b.declared || a.elided {
        return false;
    }
    // GR4: Adjektiv- oder Adverbablesung ist kein finites Verb.
    if a.has_tag(|t| tags::any_prefix(t, &["ADJ", "ADV"])) {
        return false;
    }
    let subj = nominative_at(words, i + 2)
        || subject_at(words, i + 2)
        || (words.get(i + 2).is_some_and(|w| w.text == "sich") && nominative_at(words, i + 3));
    if !b.any_finite() || !subj || !a.any_finite() {
        return false;
    }
    if a.has_tag(|t| tags::any_prefix(t, &["PA2", "ART", "PRO", "PRP", "KON"])) {
        return false;
    }
    let a_nonfinite = a.has_tag(tags::ver_inf_eiz_pa2_or_pa2);
    if a_nonfinite && b.has_tag(|t| t.starts_with("VER:AUX:")) {
        return false;
    }
    if i > 0 && words.get(i - 1).is_some_and(|w| w.text == "zu") {
        return false;
    }
    let a_infinitive = a.has_tag(tags::ver_inf_or_eiz);
    if a_infinitive {
        if let Some(w2) = words.get(i + 2) {
            if w2.any_finite() && !w2.first_upper() {
                return false;
            }
        }
    }
    !a_infinitive || (clearly_finite(b) && !takes_infinitive(b))
}

/// JS: clauseEndsFinite(sub).
pub fn clause_ends_finite(sub: &[Wd]) -> bool {
    let Some(last) = sub.last() else { return false };
    clearly_finite(last)
        || (last.any_finite()
            && sub[..sub.len().min(2)]
                .iter()
                .any(|x| tags::personal_subject_ci(x.text)))
}

/// JS: clauseOpensWithSubject(sub).
pub fn clause_opens_with_subject(sub: &[Wd]) -> bool {
    let Some(x) = sub.first() else { return false };
    if tags::personal_subject_ci(x.text) {
        return true;
    }
    x.has_tag(|t| tags::prefixed_nom(t, &["ART", "PRO:PER", "PRO:IND"]))
}

/// JS: copulaBefore(before) – finite Kopula, optional mit ein bis zwei Adverbien oder Negationen davor.
pub fn copula_before(before: &[&Wd]) -> bool {
    let mut k: isize = before.len() as isize - 1;
    let mut skipped = 0usize;
    while k >= 0 && skipped < 2 {
        let w = before[k as usize];
        if !w.an.is_empty()
            && w.an
                .iter()
                .all(|a| tags::any_prefix(&a.tag, &["ADV", "NEG"]))
        {
            k -= 1;
            skipped += 1;
        } else {
            break;
        }
    }
    if k < 0 {
        return false;
    }
    let v = before[k as usize];
    !v.first_upper()
        && v.an
            .iter()
            .any(|a| lists::has(lists::COPULAS, &a.lemma) && tags::finite(&a.tag).is_some())
}

/// JS: parallelContrast(p, right, before) – "X aber/jedoch Y" mit gleicher Art am Teilsatzende.
pub fn parallel_contrast(pw: &Wd, right: &[Wd], before: &[&Wd]) -> bool {
    if right.is_empty()
        || right.len() > 3
        || right.iter().any(clearly_finite)
        || right.iter().any(|x| x.declared)
        || pw.declared
    {
        return false;
    }
    let kind = |w: &Wd| -> Option<&'static str> {
        if w.first_upper() {
            return if w.has_tag(|t| t.starts_with("SUB")) || w.an.is_empty() {
                Some("SUB")
            } else {
                None
            };
        }
        if w.has_tag(|t| tags::any_prefix(t, &["ADJ:PRD", "PA2:PRD"])) {
            return Some("ADJ");
        }
        None
    };
    let (Some(head), pk) = (right.last(), kind(pw)) else {
        return false;
    };
    let hk = kind(head);
    if pk.is_none() || pk != hk {
        return false;
    }
    if pk == Some("ADJ")
        && !fin_list(pw).is_empty()
        && pw
            .an
            .iter()
            .any(|a| tags::finite(&a.tag).is_some() && !a.tag.contains(":IMP"))
        && !copula_before(before)
    {
        return false;
    }
    right[..right.len() - 1].iter().all(|x| {
        let adv_or_neg = x.has_tag(|t| tags::any_prefix(t, &["ADV", "NEG"]));
        let no_ind = x.text.starts_with("kein") && x.has_tag(|t| t.starts_with("PRO:IND:"));
        (adv_or_neg || no_ind) && !x.first_upper()
    })
}

/// JS: focusBelongsToMainClause(words, i, lw, laterSondern, hasFiniteBeforeFocus) (§ 73 E5).
pub fn focus_belongs_to_main(
    words: &[Wd],
    i: usize,
    lw: &str,
    later_but: bool,
    has_finite_before: bool,
) -> bool {
    let pl = words[i - 1].lower();
    if lists::has(lists::MAIN_CLAUSE_FOCUS, &pl) {
        return has_finite_before && !(pl == "nicht" && later_but);
    }
    if lists::has(lists::COMPLEMENT_FOCUS, &pl) {
        let verb = if i >= 2 { words.get(i - 2) } else { None };
        return (lw == "dass"
            || lw == "daß"
            || lw == "ob"
            || lists::has(lists::INDIRECT_QUESTION_WORDS, lw))
            && verb.is_some_and(|v| {
                !v.declared
                    && v.an.iter().any(|a| {
                        lists::has(lists::COMPLEMENT_VERBS, &a.lemma)
                            && tags::finite(&a.tag).is_some()
                    })
            });
    }
    false
}

/// JS: isTimeOrMeasure(words, k).
pub fn is_time_or_measure(words: &[Wd], k: usize) -> bool {
    let Some(x) = words.get(k) else { return false };
    if x.number || tags::time_word(x.text) {
        return true;
    }
    tags::number_word(x.text) && tags::measure_noun(words.get(k + 1).map_or("", |w| w.text))
}

/// JS: infinitiveIntroducerAt(words, i, earlier) – "um/ohne/(an)statt" leitet einen zu-Infinitiv ein.
/// `earlier` sind die Woerter frueherer Teilsaetze des Satzes.
pub fn infinitive_introducer_at(words: &[Wd], i: usize, earlier: &[&Wd]) -> bool {
    let Some(p_word) = i.checked_sub(1).and_then(|k| words.get(k)) else {
        return false;
    };
    let next = words.get(i + 1);
    let u = words[i].text;
    let pl = p_word.lower();
    if p_word.has_tag(|t| tags::any_prefix(t, &["PRP", "KON"]))
        || matches!(pl.as_ref(), "und" | "oder" | "rund" | "genau" | "gerade")
    {
        return false;
    }
    if lists::has(lists::REFLEXIVES, &pl) {
        return false;
    }
    if u == "um"
        && (next.is_none()
            || is_time_or_measure(words, i + 1)
            || lists::has(lists::PREP_UM_NOUNS, p_word.text))
    {
        return false;
    }
    let left_has =
        |pred: &dyn Fn(&Wd) -> bool| earlier.iter().any(|x| pred(x)) || words[..i].iter().any(pred);
    if left_has(&|x: &Wd| lists::has(lists::INFINITIVE_INTRODUCERS, &x.lower())) {
        return false;
    }
    if left_has(&|x: &Wd| {
        x.an.iter().any(|a| {
            lists::has(lists::ZU_GOVERNORS, &a.lemma) && tags::any_prefix(&a.tag, &["VER", "SUB"])
        })
    }) {
        return false;
    }
    true
}

/// JS: cleanInfinitiveGroup(group) – die Gruppe enthaelt vor ihrem letzten Wort kein finites Verb, keine Koordination
/// und keine Einleitung.
pub fn clean_infinitive_group(group: &[Wd]) -> bool {
    let inner = &group[..group.len().saturating_sub(1)];
    !inner.iter().any(|x| {
        x.has_tag(|t| t.starts_with("KON:NEB"))
            || clearly_finite(x)
            || lists::has(lists::INFINITIVE_INTRODUCERS, &x.lower())
    })
}

/// JS: zuInfinitiveEnd(words) – Index des EIZ-Verbs oder des Verbs nach "zu", sonst None.
pub fn zu_infinitive_end(ws: &[Wd]) -> Option<usize> {
    for k in 0..ws.len() {
        if ws[k].has_tag(tags::ver_eiz) {
            return Some(k);
        }
        if ws[k].text == "zu" && ws.get(k + 1).is_some_and(|w| w.has_tag(tags::ver_inf)) {
            return Some(k + 1);
        }
    }
    None
}

/// F14-K: coordinators that join clauses or their parts (lower case). Read by the comparison of OG-DE-KONGRUENZ-0025 (kongruenz_p1.rs),
/// the hint of OG-DE-KOMMA-0018 (zeichen/e_regeln.rs) and doubled_form_behind_opener.
pub const CLAUSE_COORDINATORS: &[&str] =
    &["und", "oder", "aber", "sondern", "denn", "doch", "sowie"];

/// F14-K: the lower-case word is a relative pronoun (der, die, das, dem, den, deren, dessen, denen, and the forms of „welch-“). Whether it
/// stands as one is the caller's question (its place behind a comma or a dash).
pub fn relative_pronoun(lower: &str) -> bool {
    matches!(
        lower,
        "der" | "die" | "das" | "dem" | "den" | "deren" | "dessen" | "denen"
    ) || lower.starts_with("welch")
}

/// F14-K (OG-DE-ORTHO-0017 version 3, OG-DE-VERB-0023 version 2): of two equal word forms side by side, the first `view.worte[i1]` is a
/// lower-case word with a finite reading and an opener stands before it in its sentence, so the pair may be the end of a verb-final clause
/// and the verb of the main clause with the comma between them missing (RW 2024 § 73 E1: „Was ihm gefällt, wusste er genau.“). An opener
/// is a word `worte[k]`, k < i1: (a) a subjunction of liste_m3::einleitende_konjunktion with a reading KON:UNT; (b) `als`, `bis`, `da`,
/// `seit`, `während` or `wie` before the start of a subject `worte[k + 1]` (k + 1 < i1; subject_start); (c) a relative pronoun as the first
/// word of a part behind a comma or a dash, or behind one preposition there; (d) a question word of lists::INTERROGATIVES other than `wie`;
/// (e) `so` as the first word of a part or behind a coordinator, before a word with an ADJ or ADV reading (k + 1 < i1). Complexity O(W · P)
/// with W words and P parts of the sentence.
pub fn doubled_form_behind_opener(view: &SatzView<'_>, i1: usize) -> bool {
    let Some(first) = view.worte.get(i1) else {
        return false;
    };
    first.any_finite() && !first.first_upper() && (0..i1).any(|k| opener_at(view, k, i1))
}

/// F14-K rework 1 (OG-DE-ORTHO-0017 version 3, OG-DE-VERB-0023 version 2): OG-DE-ORTHO-0017 runs on this check: in modern spelling (ortho.rs
/// runs the rules of its family other than OG-DE-ORTHO-0001 only there) and not switched off. Its rule index; None where it does not run.
/// One of the three shared tests of the doubled word (with pair_read_by_doubled_word and first_form_behind_opener): ortho/wiederholung.rs
/// runs by it, and doubled_verb_form_reported asks it for OG-DE-VERB-0023.
pub(super) fn doubled_word_rule(ctx: &Ctx) -> Option<u16> {
    let regel = rule_index("OG-DE-ORTHO-0017")?;
    (epoche_modern(ctx) && !ctx.disabled.is_from(regel)).then_some(regel)
}

/// F14-K rework 1: OG-DE-ORTHO-0017 reads the word tokens `k` and `k + 2` of the segmentation as a pair: exactly one blank (a space token
/// " ") stands between two word tokens. Two or more blanks, a tab, a line break, a mark or any other token between two forms make no pair of
/// that rule. ortho/wiederholung.rs reads its pairs with this test, and doubled_verb_form_reported asks it for OG-DE-VERB-0023.
pub fn pair_read_by_doubled_word(text: &str, seg: &Segmentation, k: usize) -> bool {
    let (Some(first), Some(gap), Some(second)) = (
        seg.tokens.get(k),
        seg.tokens.get(k + 1),
        seg.tokens.get(k + 2),
    ) else {
        return false;
    };
    first.kind == TokenKind::Word
        && gap.kind == TokenKind::Space
        && text.get(gap.start as usize..gap.end as usize) == Some(" ")
        && second.kind == TokenKind::Word
}

/// F14-K: the first form of the pair on the word token `k` stands behind an opener: doubled_form_behind_opener on the first word of the view
/// that stands on that token. OG-DE-ORTHO-0017 gives its finding of release decision 3 by this test (ortho/wiederholung.rs), and
/// doubled_verb_form_reported asks it for OG-DE-VERB-0023 (rework 1).
pub fn first_form_behind_opener(view: &SatzView<'_>, k: usize) -> bool {
    view.tok
        .iter()
        .position(|&t| t as usize == k)
        .is_some_and(|i1| doubled_form_behind_opener(view, i1))
}

/// F14-K rework 1 (OG-DE-VERB-0023 version 2): OG-DE-ORTHO-0017 gives the two neighbouring words `view.worte[i1]` and `view.worte[i1 + 1]`
/// the finding of release decision 3: they stand on the word tokens `k` and `k + 2`, and the three tests by which ortho/wiederholung.rs gives
/// that finding hold for the pair (doubled_word_rule, pair_read_by_doubled_word, first_form_behind_opener). The other exceptions of that rule
/// (single letters, interjections, literary repetition, fixed phrases, `nicht nicht`, `sie sie`, two capitalised words, a pronoun pair behind
/// a clause word) hold no lower-case finite form of an auxiliary or modal verb, the only pairs OG-DE-VERB-0023 reads. Only where this holds
/// does OG-DE-VERB-0023 give up its report (verb_g3.rs doppelhilfsverb); elsewhere (anything but exactly one blank between the forms, the
/// spellings 1996 and 1901, OG-DE-ORTHO-0017 switched off) it reports as before version 2, so that a doubled verb never falls silent.
pub(super) fn doubled_verb_form_reported(
    ctx: &Ctx,
    seg: &Segmentation,
    view: &SatzView<'_>,
    i1: usize,
) -> bool {
    let (Some(&first), Some(&second)) = (view.tok.get(i1), view.tok.get(i1 + 1)) else {
        return false;
    };
    let k = first as usize;
    second as usize == k + 2
        && doubled_word_rule(ctx).is_some()
        && pair_read_by_doubled_word(ctx.text, seg, k)
        && first_form_behind_opener(view, k)
}

/// F14-K: the word view.worte[k] opens a clause in the sense of doubled_form_behind_opener; i1 is the first of the two forms (k < i1).
fn opener_at(view: &SatzView<'_>, k: usize, i1: usize) -> bool {
    let words = &view.worte;
    let w = &words[k];
    let lower = w.lower();
    let before_the_form = |at: usize| (at < i1).then(|| &words[at]);
    // The part that starts at word `at` stands behind a comma or a dash.
    let behind_comma_or_dash = |at: usize| {
        view.parts.iter().enumerate().any(|(n, part)| {
            part.start == at
                && n >= 1
                && matches!(view.parts[n - 1].boundary, Boundary::Comma | Boundary::Dash)
        })
    };
    let part_initial = view.parts.iter().any(|part| part.start == k);
    if einleitende_konjunktion(&lower) && w.has_tag(|t| t.starts_with("KON:UNT")) {
        return true;
    }
    if matches!(
        lower.as_ref(),
        "als" | "bis" | "da" | "seit" | "während" | "wie"
    ) && k + 1 < i1
        && subject_start(words, k + 1)
    {
        return true;
    }
    if relative_pronoun(&lower)
        && (behind_comma_or_dash(k)
            || (k >= 1
                && behind_comma_or_dash(k - 1)
                && words[k - 1].has_tag(|t| t.starts_with("PRP"))))
    {
        return true;
    }
    if lower != "wie" && lists::has(lists::INTERROGATIVES, &lower) {
        return true;
    }
    let behind_coordinator =
        !part_initial && k >= 1 && CLAUSE_COORDINATORS.contains(&words[k - 1].lower().as_ref());
    lower == "so"
        && (part_initial || behind_coordinator)
        && before_the_form(k + 1)
            .is_some_and(|next| next.has_tag(|t| t.starts_with("ADJ") || t.starts_with("ADV")))
}

/// F14-K: a subject begins at `words[at]`: a subject pronoun (tags::personal_subject_ci), a nominative (nominative_at), a name (a reading
/// EIG), or a capitalised word without a reading or declared by the project (a name the dictionary does not know).
fn subject_start(words: &[Wd], at: usize) -> bool {
    let Some(w) = words.get(at) else {
        return false;
    };
    tags::personal_subject_ci(w.text)
        || nominative_at(words, at)
        || w.has_tag(|t| t.starts_with("EIG"))
        || (w.first_upper() && (w.an.is_empty() || w.declared))
}
