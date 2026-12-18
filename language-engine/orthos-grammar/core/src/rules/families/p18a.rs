// W7-GrammatikEngine Paket 18 Teil A (Ziel B), vorbehaltlich C0. Nachgebaut nach dem Leitfaden PAKET18 (G33, G36, G39), eigene Falllisten.
//  - OG-DE-KONGRUENZ-0029 (A10, Subjekt-Verb-Kongruenz mit Nominalgruppe): Das Subjekt ist eine Nominalgruppe im Nominativ (Begleiter,
//    Adjektive, Nomen; Pluralnomen ohne Begleiter; Zahlwort + Plural) oder eine Koordination aus Personen („Er und ich“, „Anna und Tom“,
//    „Mein Bruder und meine Schwester“) und steht in einer der Stellungen
//      (A) Vorfeld: am Teilsatzanfang (auch nach „und, aber, denn, oder, doch, sondern“) unmittelbar vor dem finiten Verb,
//      (B) Nebensatz: unmittelbar nach der unterordnenden Konjunktion; das finite Verb steht später im Teilsatz,
//      (C) Inversion: nach dem finiten Verb, vor dem ein einzelnes Adverb (heute, dann, hier, wo, warum …) steht, oder in der Entscheidungsfrage.
//    Befund nur, wenn das Verb keine Lesart in der Person und Zahl des Subjekts hat und kein anderer Nominativkandidat zum Verb passt.
//    Das Höflichkeitspronomen „Sie“ (großgeschrieben, nach dem Verb) verlangt die dritte Person Plural („Hast Sie Zeit?“ → „Haben Sie Zeit?“).
//    Mengenangaben („eine Menge Leute“) und Kollektiva (Hinweis in DB-DE-AGREE-0001) bleiben still, ebenso Nominalgruppen mit zwei
//    möglichen Zahlen.
// Komplexität je Teilsatz O(W).
use super::super::clause::{clearly_finite, main_clause_len};
use super::super::morph::{inflect, preferred_tense};
use super::super::sicht::ViewCell;
use super::super::words::{fin_list, number_is, person_is, Wd};
use super::super::{ev, Ctx};
use super::agreement_guards::{
    finite_verb_conflict_with, report_agreement_mismatch, COLLECTIVE_NOUNS, QUANTITY_NOUNS,
};
use super::copula::CopulaClause;
use super::semantik::{substantiv_belebt, Belebt};
use super::verb_g3::report_k;
use crate::contract::{EditSafety, Replacement, Segmentation, Sentence};

pub(crate) const ID_KONGRUENZ_0029: &str = "OG-DE-KONGRUENZ-0029";
pub(crate) const ID_VERB_0026: &str = "OG-DE-VERB-0026";
pub(crate) const ID_KONGRUENZ_0030: &str = "OG-DE-KONGRUENZ-0030";
pub(crate) const ID_KONGRUENZ_0031: &str = "OG-DE-KONGRUENZ-0031";

/// Verben ohne Akkusativobjekt und ohne Zustandspassiv, die das Perfekt nur mit „haben“ bilden (Duden). „sein“ + Partizip II ist dort ein Fehler.
/// Nicht aufgenommen: arbeiten („gut gearbeitet“), wohnen („gewohnt“ = vertraut), warten (Wartung), helfen, danken (unpersönliches Passiv).
const HABEN_INTRANSITIV: &[&str] = &[
    "schlafen",
    "lachen",
    "weinen",
    "leben",
    "träumen",
    "lächeln",
    "niesen",
    "husten",
    "schwitzen",
    "frieren",
    "telefonieren",
    "existieren",
    "duschen",
    "regnen",
    "schneien",
    "hageln",
    "blitzen",
    "donnern",
    "nieseln",
];

/// Zeitadverbien, die zwischen Hilfsverb und Partizip stehen dürfen.
const TIME_ADVERBIEN: &[&str] = &[
    "gestern",
    "heute",
    "vorgestern",
    "immer",
    "lange",
    "schon",
    "oft",
    "viel",
    "nie",
    "bereits",
    "gerade",
    "kürzlich",
    "nicht",
    "nachts",
    "abends",
    "morgens",
    "früher",
    "zuletzt",
    "noch",
    "auch",
    "nur",
    "ja",
];

/// Zahlwörter, nach denen ein Pluralnomen steht (Kleinschreibung).
const ZAHLWOERTER: &[&str] = &[
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf",
    "zwanzig", "dreißig", "hundert",
];

/// Unterordnende Konjunktionen mit Verbletztstellung.
const SUBJUNKTIONEN: &[&str] = &[
    "weil", "dass", "wenn", "obwohl", "damit", "ob", "nachdem", "bevor", "falls", "sodass",
    "solange", "sobald", "indem", "obgleich", "ehe",
];

/// Nebenordnende Konjunktionen, die dem Vorfeld vorangehen dürfen.
const NEBENORDNEND: &[&str] = &["und", "aber", "denn", "oder", "doch", "sondern"];

/// Adverb (auch großgeschrieben am Satzanfang): eine Adverblesart, keine Verb-, Begleiter-, Pronomen-, Präpositions- oder Konjunktionslesart.
pub(super) fn adverb_word(w: &Wd) -> bool {
    word_ok(w)
        && w.an.iter().any(|a| a.tag.starts_with("ADV"))
        && !w.an.iter().any(|a| {
            a.tag.starts_with("VER")
                || a.tag.starts_with("ART")
                || a.tag.starts_with("PRO")
                || a.tag.starts_with("PRP")
                || a.tag.starts_with("KON")
        })
}

/// Meldung ohne Verdrängung: liegt an der Stelle schon ein Befund (gleich welcher Art), entfällt die Meldung (Bestandsregeln haben Vorrang).
pub(super) fn report_silent(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    repl: Vec<Replacement>,
    evidence: Vec<(String, String)>,
    confidence: u16,
) {
    if ctx.out.iter().any(|f| f.start < end && start < f.end) {
        return;
    }
    report_k(ctx, id, start, end, repl, evidence, confidence);
}

/// Der Teilsatz beginnt nach einem Komma (Relativsatz oder Nebensatz möglich); Vorfeld-Subjekt dann nicht sicher.
pub(super) fn after_komma(ctx: &Ctx, ws: &[Wd]) -> bool {
    ws.first().is_some_and(|w| {
        ctx.text
            .get(..w.start as usize)
            .is_some_and(|v| v.trim_end().ends_with(','))
    })
}

/// Index of the first word of the clause that holds the word `at`: behind the last coordinating conjunction before it, else the
/// first word of the part (the part itself starts behind a punctuation mark).
pub(super) fn clause_start(ws: &[Wd], at: usize) -> usize {
    ws[..at]
        .iter()
        .rposition(|w| NEBENORDNEND.contains(&w.lower().as_ref()))
        .map_or(0, |coordinator| coordinator + 1)
}

/// RK24e R1: Der Teilsatz beginnt mit einer Relativ- oder Demonstrativform hinter einem Gedankenstrich („Er kannte den Mann – den Kinder liebten“).
/// Wie nach einem Komma ist die Nominalgruppe am Anfang dann kein sicheres Subjekt (nur für die Subjektprüfung KONGRUENZ-0030).
fn after_dash_relativform(ctx: &Ctx, ws: &[Wd]) -> bool {
    const REL: [&str; 8] = [
        "der", "die", "das", "dem", "den", "denen", "dessen", "deren",
    ];
    ws.first().is_some_and(|w| {
        REL.contains(&w.lower().as_ref())
            && ctx
                .text
                .get(..w.start as usize)
                .is_some_and(|v| v.trim_end().ends_with(['–', '—']))
    })
}

/// Ein Nomen mit der Lesart eines substantivierten Adjektivs (Tag endet auf :ADJ): Zahl unzuverlässig.
fn substantiviert(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| a.tag.starts_with("SUB:") && (a.tag.ends_with(":ADJ") || a.tag.ends_with(":INF")))
}

pub(super) fn word_ok(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.an.is_empty()
}

/// Zahlen (SIN, PLU) aus Nominativtags eines Wortes in den genannten Wortklassen (Präfixe): Einträge „SIN“ und „PLU“.
pub(super) fn nom_numbers(w: &Wd, klassen: &[&str]) -> (bool, bool) {
    let mut sg = false;
    let mut pl = false;
    for a in &w.an {
        if klassen.iter().any(|k| a.tag.starts_with(k)) {
            let t: Vec<&str> = a.tag.split(':').collect();
            if let Some(i) = t.iter().position(|x| *x == "NOM") {
                match t.get(i + 1).copied() {
                    Some("SIN") => sg = true,
                    Some("PLU") => pl = true,
                    _ => {}
                }
            }
        }
    }
    (sg, pl)
}

/// Begleiter (Artikel, Possessiv-, Demonstrativ-, Indefinitpronomen) in mindestens einer Lesart.
pub(super) fn is_begleiter(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("ART:")
            || a.tag.starts_with("PRO:POS")
            || a.tag.starts_with("PRO:DEM")
            || a.tag.starts_with("PRO:IND")
    })
}

/// Eine Nominalgruppe im Nominativ ab Index `s`: Ende (exklusiv), mögliche Zahlen (Singular, Plural), Index des Kopfes. Begleiter oder
/// Zahlwort stehen vor dem Kopf, dazwischen Adjektive. Mit Begleiter müssen Begleiter, Adjektive und Nomen eine gemeinsame Nominativlesart
/// in Genus und Zahl haben (np_lesarten). Keine Eigennamen, Nomen ohne Begleiter, Mengenangaben, Kollektiva, substantivierte Adjektive und
/// Infinitive, archaische Formen.
pub(super) fn np_nom(ws: &[Wd], s: usize) -> Option<(usize, bool, bool, usize)> {
    let w0 = ws.get(s)?;
    if !word_ok(w0) {
        return None;
    }
    // Zahlwort + Plural: das Nomen hat eine Nominativ-Plural-Lesart, die Adjektive stimmen im Nominativ Plural.
    let zahl = (w0.number && w0.text.parse::<u64>().is_ok_and(|n| n >= 2))
        || ZAHLWOERTER.contains(&w0.lower().as_ref());
    let (ende, head, sg, pl) = if zahl {
        let mut e = s + 1;
        loop {
            let w = ws.get(e)?;
            if w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("SUB:")) {
                break;
            }
            if e >= s + 4
                || !word_ok(w)
                || !w.an.iter().all(|a| a.tag.starts_with("ADJ:"))
                || !nom_numbers(w, &["ADJ:"]).1
            {
                return None;
            }
            e += 1;
        }
        if !nom_numbers(&ws[e], &["SUB:"]).1 {
            return None;
        }
        (e + 1, e, false, true)
    } else {
        let (ende, kopf) = np_raw(ws, s)?;
        if ws[s].an.iter().any(|a| a.tag.starts_with("PRO:RIN")) {
            return None;
        }
        let lz: Vec<Lz> = np_lesarten(ws, s, kopf)
            .into_iter()
            .filter(|l| l.kas == 0)
            .collect();
        if lz.is_empty() {
            return None;
        }
        (
            ende,
            kopf,
            lz.iter().any(|l| !l.plu),
            lz.iter().any(|l| l.plu),
        )
    };
    let w = ws.get(head)?;
    if substantiviert(w) || super::super::morph::archaische_form(w.text) {
        return None;
    }
    let lm =
        w.an.iter()
            .find(|a| a.tag.starts_with("SUB:"))
            .map(|a| a.lemma.to_lowercase())
            .unwrap_or_default();
    if QUANTITY_NOUNS.contains(&lm.as_str())
        || COLLECTIVE_NOUNS.contains(&lm.as_str())
        || QUANTITY_NOUNS.contains(&w.lower().as_ref())
    {
        return None;
    }
    let det = ws[s].lower();
    if matches!(det.as_ref(), "dessen" | "deren" | "derer") {
        return None;
    }
    Some((ende, sg, pl, head))
}

/// Teilsatz-Subjekt: eine Nominalgruppe oder eine Koordination aus Personen („X und Y“). Ergebnis: Ende (exklusiv), Person, Zahl
/// („SIN“ oder „PLU“) und die Beschreibung des Subjekts.
pub(super) struct Subjekt {
    pub(super) ende: usize,
    pub(super) person: u8,
    pub(super) zahl: &'static str,
}

pub(super) fn person_member(ws: &[Wd], s: usize) -> Option<(usize, u8)> {
    let w = ws.get(s)?;
    if !word_ok(w) {
        return None;
    }
    let l = w.lower();
    match l.as_ref() {
        "ich" if !w.first_upper() || s == 0 => return Some((s + 1, b'1')),
        "wir" => return Some((s + 1, b'1')),
        "du" => return Some((s + 1, b'2')),
        "ihr" => return Some((s + 1, b'2')),
        "er" => return Some((s + 1, b'3')),
        _ => {}
    }
    // Eigenname mit Vor- oder Nachnamenlesart, sonst nur Ortsnamen: kein Personenglied.
    if w.first_upper()
        && w.an.iter().any(|a| a.tag.starts_with("EIG:"))
        && w.an
            .iter()
            .filter(|a| a.tag.starts_with("EIG:"))
            .all(|a| a.tag.ends_with(":VOR") || a.tag.ends_with(":NAC"))
        && !w
            .an
            .iter()
            .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("VER"))
    {
        return Some((s + 1, b'3'));
    }
    // Begleiter + Nomen, das einen Menschen bezeichnet (kuratierte Liste), im Singular.
    let det = ws.get(s)?;
    if det
        .an
        .iter()
        .any(|a| a.tag.starts_with("ART:") || a.tag.starts_with("PRO:POS"))
        && !(l.starts_with("jed") || l.starts_with("kein") || l.starts_with("manch"))
    {
        let (e, sg, _pl, kopf) = np_nom(ws, s)?;
        let k = ws.get(kopf)?;
        if sg && substantiv_belebt(k) == Some(Belebt::Mensch) {
            return Some((e, b'3'));
        }
    }
    None
}

/// Subjekt in der Inversion: zusätzlich ein einzelnes Subjektpronomen (ich, du, er, wir, ihr).
fn subjekt_inverse(ws: &[Wd], s: usize) -> Option<Subjekt> {
    let w = ws.get(s)?;
    if word_ok(w) && !w.first_upper() {
        let (person, zahl) = match w.lower().as_ref() {
            "ich" => (b'1', "SIN"),
            "du" => (b'2', "SIN"),
            "er" => (b'3', "SIN"),
            "wir" => (b'1', "PLU"),
            _ => return subjekt_ab(ws, s),
        };
        // Nur bei einer Verbform, die auch Infinitiv sein kann („fahren ich“): die finiten Pronomenregeln (DB-DE-AGREE-0002) decken den Rest ab.
        if !ws
            .get(s.wrapping_sub(1))
            .is_some_and(|v| v.an.iter().any(|a| a.tag.starts_with("VER:INF")))
        {
            return None;
        }
        // Danach kein weiteres Pronomen oder Nomen im Nominativ (Koordination „ich und er“).
        if ws
            .get(s + 1)
            .is_some_and(|f| matches!(f.text, "und" | "oder" | "sowie"))
        {
            return None;
        }
        return Some(Subjekt {
            ende: s + 1,
            person,
            zahl,
        });
    }
    subjekt_ab(ws, s)
}

pub(super) fn subjekt_ab(ws: &[Wd], s: usize) -> Option<Subjekt> {
    // Koordination aus Personen: „X und Y“ (genau zwei Glieder).
    if let Some((e1, p1)) = person_member(ws, s) {
        if ws.get(e1).is_some_and(|u| u.text == "und") {
            if let Some((e2, p2)) = person_member(ws, e1 + 1) {
                if ws
                    .get(e2)
                    .is_some_and(|f| f.text == "und" || f.text == "oder")
                {
                    return None;
                }
                return Some(Subjekt {
                    ende: e2,
                    person: p1.min(p2),
                    zahl: "PLU",
                });
            }
        }
    }
    // Einzelne Nominalgruppe.
    let (e, sg, pl, _) = np_nom(ws, s)?;
    if sg == pl {
        return None;
    }
    // Danach kein weiteres Nomen oder „und/oder“ (Koordination, Genitivattribut, Apposition).
    if ws.get(e).is_some_and(|f| {
        matches!(f.text, "und" | "oder" | "sowie" | ",")
            || (f.first_upper()
                && f.an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:")))
    }) {
        return None;
    }
    Some(Subjekt {
        ende: e,
        person: b'3',
        zahl: if pl { "PLU" } else { "SIN" },
    })
}

/// Das Wort an Index `i` steht in einer Präpositionalgruppe (davor Begleiter, Adjektive, Zahlen, dann eine Präposition).
pub(super) fn in_pp(ws: &[Wd], i: usize) -> bool {
    let mut j = i;
    while j > 0 {
        j -= 1;
        let Some(v) = ws.get(j) else { return false };
        if v.an.iter().any(|a| a.tag.starts_with("PRP")) {
            return true;
        }
        if !(v.number || is_begleiter(v) || v.an.iter().all(|a| a.tag.starts_with("ADJ:"))) {
            return false;
        }
    }
    false
}

pub(super) fn gross_like(input: &str, form: &str) -> String {
    if input.chars().next().is_some_and(|c| c.is_uppercase()) {
        let mut z = form.chars();
        match z.next() {
            Some(e) => e.to_uppercase().collect::<String>() + z.as_str(),
            None => String::new(),
        }
    } else {
        form.to_string()
    }
}

/// Das Wort kann nur eine Verbform sein: alle Lesarten sind finite Formen, Infinitiv (gleiche Form wie 1./3. Person Plural) oder
/// Partizip II (gleiche Form wie 3. Person Singular, z. B. „studiert“); mindestens eine Lesart ist finit.
pub(super) fn verb_word(w: &Wd) -> bool {
    word_ok(w)
        && w.an
            .iter()
            .any(|a| crate::rules::tags::finite(&a.tag).is_some())
        && w.an.iter().all(|a| {
            crate::rules::tags::finite(&a.tag).is_some()
                || a.tag.starts_with("VER:INF")
                || a.tag.starts_with("VER:IMP")
                || a.tag.starts_with("VER:AUX:INF")
                || a.tag.starts_with("VER:MOD:INF")
        })
}

/// Confidence of a likely error (F5c: the narrow frame of the singular copula and the bare predicative of C2).
const CONFIDENCE_LIKELY: u16 = 850;

/// Prüft das Verb `fi` gegen das Subjekt `subj`; meldet bei Widerspruch. `behind_insertion`: the words behind an insertion
/// right behind the clause (F5c (c), read by the copula check only).
fn check_verb(
    ctx: &mut Ctx,
    ws: &[Wd],
    fi: usize,
    begin: usize,
    subj: &Subjekt,
    struktur: &str,
    behind_insertion: &[Wd],
) {
    check_verb_id(
        ctx,
        ws,
        fi,
        begin,
        subj,
        struktur,
        ID_KONGRUENZ_0029,
        900,
        behind_insertion,
    );
}

/// Wie pruefe_verb, mit eigener Regelkennung und Konfidenz (RK24-P4: KONGRUENZ-0038 und -0039 nutzen dieselbe Prüfung).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
pub(super) fn check_verb_id(
    ctx: &mut Ctx,
    ws: &[Wd],
    fi: usize,
    from_index: usize,
    subj: &Subjekt,
    structure: &str,
    id: &str,
    confidence: u16,
    behind_insertion: &[Wd],
) {
    // F5c section 2 (OG-DE-KONGRUENZ-0029 rule version 4): the copula answers inside the guards (agreement_guards.rs). In a
    // subordinate clause the predicative does not follow the verb, so the narrow error frame of (b) is not asked there.
    let copula = CopulaClause {
        text: ctx.text,
        words: ws,
        verb: fi,
        subject_from: from_index,
        subject_to: subj.ende,
        behind_insertion,
        further_group_behind_verb: structure != "nebensatz",
    };
    let Some((fin, likely)) =
        finite_verb_conflict_with(ctx, ws, fi, from_index, subj, structure, Some(&copula))
    else {
        return;
    };
    let confidence = if likely {
        confidence.min(CONFIDENCE_LIKELY)
    } else {
        confidence
    };
    let Some(verb) = ws.get(fi) else { return };
    let subject_text = ctx
        .text
        .get(
            ws[from_index].start as usize
                ..ws[subj.ende.saturating_sub(1).max(from_index)].end as usize,
        )
        .unwrap_or("")
        .to_string();
    report_agreement_mismatch(
        ctx,
        verb,
        &fin,
        &subject_text,
        subj,
        structure,
        id,
        confidence,
        &[],
    );
}

/// Höflichkeitsform: „Hast Sie Zeit?“ → „Haben Sie Zeit?“. Das großgeschriebene „Sie“ folgt dem finiten Verb in der Entscheidungsfrage
/// oder nach einem einzelnen Fragewort; das Verb hat nur die zweite Person Singular (hast, kannst, möchtest).
fn politeness(ctx: &mut Ctx, ws: &[Wd]) {
    for fi in 0..ws.len().min(2) {
        let (Some(verb), Some(sie)) = (ws.get(fi), ws.get(fi + 1)) else {
            continue;
        };
        if sie.text != "Sie" || !verb_word(verb) || verb.elided || (fi == 1 && !adverb_word(&ws[0]))
        {
            continue;
        }
        let fin: Vec<&crate::rules::words::An> = fin_list(verb)
            .into_iter()
            .filter(|a| !a.lemma.contains(' '))
            .collect();
        if fin.is_empty()
            || !fin
                .iter()
                .all(|a| person_is(a, b'2') && number_is(a, "SIN"))
        {
            continue;
        }
        // Ein weiterer Nominativkandidat nach „Sie“ (Subjekt) schließt aus: „Kannst Sie Max helfen“.
        if ws.get(fi + 2..).unwrap_or(&[]).iter().any(|w| {
            w.first_upper()
                && (w.an.is_empty()
                    || w.an.iter().any(|a| a.tag.starts_with("EIG:"))
                    || w.an.iter().all(|a| a.tag.starts_with("SUB:NOM")))
        }) {
            continue;
        }
        let fix = inflect(ctx.lex, &fin, "3", "PLU", preferred_tense(&fin));
        let Some(first_entry) = fix.first() else {
            continue;
        };
        let repl: Vec<Replacement> = fix
            .iter()
            .map(|f| Replacement {
                value: gross_like(verb.text, f),
                safety: EditSafety::SingleToken,
            })
            .collect();
        report_silent(
            ctx,
            ID_KONGRUENZ_0029,
            verb.start,
            verb.end,
            repl,
            vec![
                ev("subject", "Sie"),
                ev("verb", verb.text),
                ev("number", "PLU"),
                ev("person", "3"),
                ev("expected", first_entry),
                ev("structure", "hoeflichkeitsform"),
            ],
            900,
        );
        return;
    }
}

/// OG-DE-VERB-0026: „sein“ statt „haben“ bei einem Verb, das nur mit „haben“ steht und kein Zustandspassiv bildet („Ich bin geschlafen“).
/// Das finite „sein“ folgt einem Subjektpronomen oder einer Nominalgruppe; zwischen „sein“ und dem Partizip, dem letzten Wort des
/// Teilsatzes, stehen nur Zeitadverbien, Negation oder Präpositionalgruppen (kein Objekt).
fn sein_instead_haben(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(m) = ws.len().checked_sub(1) else {
        return;
    };
    let Some(pii) = ws.get(m) else { return };
    if !word_ok(pii) {
        return;
    }
    let va: Vec<_> = pii
        .an
        .iter()
        .filter(|a| a.tag.starts_with("VER:PA2"))
        .collect();
    if va.is_empty()
        || va.iter().any(|a| !HABEN_INTRANSITIV.contains(&&*a.lemma))
        || pii
            .an
            .iter()
            .any(|a| a.tag.starts_with("ADJ") && !a.tag.starts_with("ADJ:PRD"))
    {
        return;
    }
    for k in 1..m {
        let aux = &ws[k];
        if !word_ok(aux)
            || !aux.any_finite()
            || !aux
                .an
                .iter()
                .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
                .all(|a| &*a.lemma == "sein")
        {
            continue;
        }
        // Subjekt unmittelbar vor dem Hilfsverb: Pronomen oder Nominalgruppe mit Nominativlesart.
        let v = &ws[k - 1];
        let afterwards = ws.get(k + 1).filter(|x| {
            matches!(
                x.lower().as_ref(),
                "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
            ) && (k == 1 && adverb_word(v) || k == 0)
        });
        let subjekt = matches!(
            v.lower().as_ref(),
            "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
        ) || (v.first_upper()
            && v.an.iter().any(|a| a.tag.starts_with("SUB:NOM"))
            && k >= 2
            && is_begleiter(&ws[k - 2]))
            || afterwards.is_some();
        if !subjekt || aux.first_upper() && k == 0 {
            continue;
        }
        let start_zw = if afterwards.is_some() { k + 2 } else { k + 1 };
        // Zwischen Hilfsverb und Partizip nur Zeitadverbien, Negation und Präpositionalgruppen.
        let mut pp = false;
        let mut ok = true;
        for w in ws.get(start_zw..m).unwrap_or(&[]) {
            if w.an.iter().any(|a| a.tag.starts_with("PRP")) {
                pp = true;
                continue;
            }
            if TIME_ADVERBIEN.contains(&w.lower().as_ref()) {
                continue;
            }
            if pp
                && (is_begleiter(w)
                    || w.first_upper()
                    || w.number
                    || w.an.iter().all(|a| a.tag.starts_with("ADJ:")))
            {
                continue;
            }
            ok = false;
            break;
        }
        if !ok
            || ws[..k - 1]
                .iter()
                .any(|w| w.any_finite() && clearly_finite(w))
        {
            continue;
        }
        // Ersatz: dieselbe Form von „haben“.
        let mut forms: Vec<String> = Vec::new();
        for a in aux
            .an
            .iter()
            .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
        {
            let Some(f) = crate::rules::tags::finite(&a.tag) else {
                continue;
            };
            let target = crate::rules::words::An {
                lemma: std::rc::Rc::from("haben"),
                tag: std::rc::Rc::clone(&a.tag),
            };
            for x in inflect(
                ctx.lex,
                &[&target],
                &(f.person as char).to_string(),
                f.number,
                Some(f.tense),
            ) {
                if !forms.contains(&x) {
                    forms.push(x);
                }
            }
        }
        let full = forms.clone();
        forms.retain(|x| {
            !full
                .iter()
                .any(|y| y.len() > x.len() && y.starts_with(x.as_str()))
        });
        if !aux.first_upper() {
            forms.retain(|x| !x.chars().next().is_some_and(char::is_uppercase));
        }
        let Some(first_entry) = forms.first().cloned() else {
            continue;
        };
        let repl: Vec<Replacement> = forms
            .iter()
            .map(|f| Replacement {
                value: f.clone(),
                safety: EditSafety::SingleToken,
            })
            .collect();
        report_k(
            ctx,
            ID_VERB_0026,
            aux.start,
            aux.end,
            repl,
            vec![
                ev("verb", aux.text),
                ev("verb2", pii.text),
                ev("expected", &first_entry),
                ev("structure", "sein-statt-haben-intransitiv"),
            ],
            900,
        );
        return;
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KONGRUENZ-0030 (C2-Rest): Kongruenz in der Nominalgruppe, die die Kopfregeln (KONGRUENZ-0001/-0002) nicht erreichen.
//  (a) Interrogativer Begleiter „welch-“ (Tag PRO:RIN): „Welche Mann“, „Welchen Frau“; keine gemeinsame Lesart in Kasus, Zahl, Genus.
//  (b) Nominativ-sicheres Subjekt: Die Nominalgruppe steht vor dem finiten Verb am Teilsatzanfang (oder nach der Subjunktion oder nach
//      Adverb/Verb in der Inversion), im Teilsatz gibt es keinen anderen Nominativkandidaten, das Verb passt in der Zahl zum Nomen. Hat die
//      Nominalgruppe keine Nominativlesart („Der alte Frau wohnt hier“, „Jener Männer kommen“, „Der Frau wohnt hier“), ist sie falsch.
//  Vorschläge aus der Synthese: Begleiter und Adjektive im Nominativ (a: Nominativ, Akkusativ und Dativ) mit dem Genus und der Zahl des Nomens.
// ---------------------------------------------------------------------------------------------------------------------------

/// Lesart (Kasus 0 Nom, 1 Gen, 2 Dat, 3 Akk; Plural; Genus 0 Mas, 1 Fem, 2 Neu, 3 unbestimmt).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct Lz {
    pub(super) kas: u8,
    pub(super) plu: bool,
    pub(super) gen: u8,
}

pub(super) fn lz_from_tag(tag: &str) -> Option<Lz> {
    let t: Vec<&str> = tag.split(':').collect();
    let i = t
        .iter()
        .position(|x| matches!(*x, "NOM" | "GEN" | "DAT" | "AKK"))?;
    let kas = match *t.get(i)? {
        "NOM" => 0,
        "GEN" => 1,
        "DAT" => 2,
        _ => 3,
    };
    let plu = match *t.get(i + 1)? {
        "SIN" => false,
        "PLU" => true,
        _ => return None,
    };
    let gen = match t.get(i + 2).copied() {
        Some("MAS") => 0,
        Some("FEM") => 1,
        Some("NEU") => 2,
        _ => 3,
    };
    Some(Lz { kas, plu, gen })
}

pub(super) fn lz_word(w: &Wd, klassen: &[&str]) -> Vec<Lz> {
    let mut out: Vec<Lz> = Vec::new();
    for a in &w.an {
        if klassen.iter().any(|k| a.tag.starts_with(k)) {
            if let Some(l) = lz_from_tag(&a.tag) {
                if !out.contains(&l) {
                    out.push(l);
                }
            }
        }
    }
    out
}

const BEGLEITER_KLASSEN: &[&str] = &["ART:", "PRO:POS", "PRO:DEM", "PRO:IND", "PRO:RIN"];

pub(super) fn fits(a: &Lz, b: &Lz) -> bool {
    a.kas == b.kas && a.plu == b.plu && (a.gen == b.gen || a.gen == 3 || b.gen == 3)
}

/// Nominalgruppe ohne Kasusannahme: Begleiter (auch „welch-“), Adjektive, Nomen. Ergebnis: Ende (exklusiv), Index des Nomens.
fn np_raw(ws: &[Wd], s: usize) -> Option<(usize, usize)> {
    let w0 = ws.get(s)?;
    if !word_ok(w0) || !is_begleiter_rin(w0) {
        return None;
    }
    let mut e = s + 1;
    while e < s + 4 {
        let w = ws.get(e)?;
        if w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("SUB:")) {
            if !word_ok(w) || !w.an.iter().all(|a| a.tag.starts_with("SUB:")) {
                return None;
            }
            return Some((e + 1, e));
        }
        if !word_ok(w)
            || !w.an.iter().all(|a| a.tag.starts_with("ADJ:"))
            || !w.an.iter().any(|a| a.tag.contains(":GRU:"))
        {
            return None;
        }
        e += 1;
    }
    None
}

fn is_begleiter_rin(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| BEGLEITER_KLASSEN.iter().any(|k| a.tag.starts_with(k)))
}

/// A noun group that opens with a determiner at `s`: its end (exclusive) and the cases on which all its words agree
/// (nominative, genitive, dative, accusative).
pub(super) fn group_cases(ws: &[Wd], s: usize) -> Option<(usize, [bool; 4])> {
    let (end, head) = np_raw(ws, s)?;
    let mut cases = [false; 4];
    for reading in np_lesarten(ws, s, head) {
        cases[reading.kas as usize] = true;
    }
    Some((end, cases))
}

/// Lesarten der Nominalgruppe (Schnittmenge über Begleiter, Adjektive, Nomen).
fn np_lesarten(ws: &[Wd], s: usize, kopf: usize) -> Vec<Lz> {
    let mut set: Vec<Lz> = lz_word(&ws[kopf], &["SUB:"]);
    for (i, w) in ws.iter().enumerate().take(kopf).skip(s) {
        let l = if i == s {
            lz_word(w, BEGLEITER_KLASSEN)
        } else {
            lz_word(w, &["ADJ:"])
        };
        set.retain(|m| l.iter().any(|x| fits(x, m)));
    }
    set
}

/// Zielformen eines Wortes (Begleiter oder Adjektiv) für die Lesart `z`: Synthese über das Lemma mit angepasstem Tag.
fn target_forms(ctx: &Ctx, w: &Wd, begleiter: bool, z: &Lz, adj_type: &str) -> Vec<String> {
    let kas = ["NOM", "GEN", "DAT", "AKK"][z.kas as usize];
    let num = if z.plu { "PLU" } else { "SIN" };
    let gen = if z.plu {
        None
    } else {
        Some(["MAS", "FEM", "NEU"][(z.gen.min(2)) as usize])
    };
    let mut out: Vec<String> = Vec::new();
    for a in &w.an {
        let class = if begleiter {
            BEGLEITER_KLASSEN.iter().any(|k| a.tag.starts_with(k))
        } else {
            a.tag.starts_with("ADJ:") && a.tag.contains(":GRU:")
        };
        if !class {
            continue;
        }
        let mut t: Vec<String> = a.tag.split(':').map(String::from).collect();
        let Some(i) = t
            .iter()
            .position(|x| matches!(x.as_str(), "NOM" | "GEN" | "DAT" | "AKK"))
        else {
            continue;
        };
        if t.len() < i + 3 {
            continue;
        }
        t[i] = kas.to_string();
        t[i + 1] = num.to_string();
        // Plural: das Genus der Vorlage bleibt (Plural kennt keine Genusformen); sonst das Genus des Nomens.
        if let Some(g) = gen {
            t[i + 2] = g.to_string();
        }
        if !begleiter {
            if let Some(last) = t.last_mut() {
                *last = adj_type.to_string();
            }
        }
        for f in ctx.lex.synthesize(&a.lemma, &t.join(":")) {
            if !out.contains(&f) {
                out.push(f);
            }
        }
        if !out.is_empty() {
            break;
        }
    }
    // Kurzformen ("dies" neben "dieses") nicht vorschlagen.
    let full_copy = out.clone();
    out.retain(|x| {
        !full_copy
            .iter()
            .any(|y| y.len() > x.len() && y.starts_with(x.as_str()))
    });
    out
}

/// Art der Deklination der Adjektive nach dem Begleiter: DEF (der, dieser, jeder, welcher, alle …), IND (ein, kein, mein …).
fn adj_deklination(det: &Wd) -> &'static str {
    let l = det.lower();
    if l.starts_with("ein")
        || l.starts_with("kein")
        || l.starts_with("mein")
        || l.starts_with("dein")
        || l.starts_with("sein")
        || l.starts_with("ihr")
        || l.starts_with("unser")
        || l.starts_with("eur")
    {
        "IND"
    } else {
        "DEF"
    }
}

fn c2_suggestions(ctx: &Ctx, ws: &[Wd], s: usize, kopf: usize, targets: &[Lz]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for z in targets {
        let dets = target_forms(ctx, &ws[s], true, z, "");
        if dets.is_empty() {
            continue;
        }
        let ty = adj_deklination(&ws[s]);
        let mut parts: Vec<Vec<String>> = vec![dets
            .iter()
            .take(2)
            .map(|d| gross_like(ws[s].text, d))
            .collect()];
        let mut ok = true;
        #[expect(
            clippy::needless_range_loop,
            reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
        )]
        for i in s + 1..kopf {
            let f = target_forms(ctx, &ws[i], false, z, ty);
            if f.is_empty() {
                ok = false;
                break;
            }
            parts.push(vec![f[0].clone()]);
        }
        if !ok {
            continue;
        }
        let mut phrases: Vec<String> = vec![String::new()];
        for t in &parts {
            let mut neu: Vec<String> = Vec::new();
            for p in &phrases {
                for x in t {
                    neu.push(if p.is_empty() {
                        x.clone()
                    } else {
                        format!("{} {}", p, x)
                    });
                }
            }
            phrases = neu;
        }
        for p in phrases {
            let full_copy = format!("{} {}", p, ws[kopf].text);
            if !out.contains(&full_copy) {
                out.push(full_copy);
            }
        }
    }
    out
}

fn report_c2(
    ctx: &mut Ctx,
    ws: &[Wd],
    s: usize,
    kopf: usize,
    suggestions: Vec<String>,
    struktur: &str,
) {
    let (begin, until) = (ws[s].start, ws[kopf].end);
    let anchor_text = ctx
        .text
        .get(begin as usize..until as usize)
        .unwrap_or("")
        .to_string();
    let vorschlaege: Vec<String> = suggestions
        .into_iter()
        .filter(|v| *v != anchor_text)
        .collect();
    if vorschlaege.is_empty() {
        return;
    }
    let several = vorschlaege.len() > 1;
    let repl: Vec<Replacement> = vorschlaege
        .iter()
        .take(4)
        .map(|v| Replacement {
            value: v.clone(),
            safety: if several {
                EditSafety::SuggestOnly
            } else {
                EditSafety::MultiToken
            },
        })
        .collect();
    let first_entry = vorschlaege[0].clone();
    report_silent(
        ctx,
        ID_KONGRUENZ_0030,
        begin,
        until,
        repl,
        vec![
            ev("anchor", &anchor_text),
            ev("expected", &first_entry),
            ev("structure", struktur),
        ],
        900,
    );
}

/// Es gibt außerhalb der Nominalgruppe `[s, kopf]` und außerhalb von Präpositionalgruppen einen weiteren möglichen Subjektkandidaten.
fn further_subjekt_kandidat(ws: &[Wd], s: usize, kopf: usize) -> bool {
    for (i, w) in ws.iter().enumerate() {
        if (i >= s && i <= kopf) || w.declared || in_pp(ws, i) {
            continue;
        }
        if matches!(
            w.lower().as_ref(),
            "ich" | "du" | "er" | "wir" | "ihr" | "man" | "es" | "sie"
        ) || w.an.iter().any(|a| {
            (a.tag.starts_with("PRO:PER")
                || a.tag.starts_with("PRO:IND")
                || a.tag.starts_with("PRO:DEM")
                || a.tag.starts_with("PRO:REL"))
                && a.tag.contains(":NOM")
        }) {
            return true;
        }
        if w.first_upper()
            && i > 0
            && (w.an.is_empty()
                || w.an
                    .iter()
                    .any(|a| a.tag.starts_with("EIG:") || a.tag.starts_with("SUB:NOM")))
        {
            return true;
        }
        if is_begleiter(w)
            && ws
                .get(i + 1)
                .is_some_and(|n| n.first_upper() || n.an.iter().all(|a| a.tag.starts_with("ADJ:")))
        {
            return true;
        }
    }
    false
}

fn c2(ctx: &mut Ctx, ws: &[Wd], starts: &[(usize, Option<usize>)]) {
    for &(s, f) in starts {
        let Some((ende, kopf)) = np_raw(ws, s) else {
            continue;
        };
        // Possessivformen sind auch Personalpronomen im Genitiv („seiner“, „ihrer“) und kein sicherer Begleiter.
        let only_possessiv = ws[s].an.iter().any(|x| x.tag.starts_with("PRO:POS"))
            && !ws[s].an.iter().any(|x| {
                x.tag.starts_with("ART:")
                    || x.tag.starts_with("PRO:DEM")
                    || x.tag.starts_with("PRO:IND")
                    || x.tag.starts_with("PRO:RIN")
            });
        let lz = np_lesarten(ws, s, kopf);
        if matches!(ws[s].lower().as_ref(), "dessen" | "deren" | "derer") {
            continue;
        }
        let rin = ws[s].an.iter().any(|a| a.tag.starts_with("PRO:RIN"))
            && !ws[s].an.iter().any(|a| {
                a.tag.starts_with("ART:")
                    || a.tag.starts_with("PRO:DEM")
                    || a.tag.starts_with("PRO:IND")
                    || a.tag.starts_with("PRO:POS")
            });
        // Kopf-Lesarten (Genus und Zahl des Nomens) für die Vorschläge.
        let head_lz = lz_word(&ws[kopf], &["SUB:"]);
        if rin {
            // (a) „welch-“: keine gemeinsame Lesart in irgendeinem Kasus.
            if lz.is_empty() && !head_lz.is_empty() {
                let mut targets: Vec<Lz> = Vec::new();
                for k in &head_lz {
                    for kas in [0u8, 3, 2] {
                        let z = Lz {
                            kas,
                            plu: k.plu,
                            gen: k.gen,
                        };
                        if !targets.contains(&z) {
                            targets.push(z);
                        }
                    }
                }
                let v = c2_suggestions(ctx, ws, s, kopf, &targets);
                report_c2(ctx, ws, s, kopf, v, "welch-begleiter");
            }
            continue;
        }
        // (b) Nominativ-sicheres Subjekt.
        if only_possessiv {
            continue;
        }
        // RK24e R1: Ein Relativ- oder Demonstrativpronomen (auch hinter einem Gedankenstrich im Teilsatz) ist kein Begleiter des folgenden Nomens.
        if s > 0 && super::kongruenz::relativ_einleiter(ctx.text, &[], ws, s) {
            continue;
        }
        let Some(fi) = f.or(Some(ende)) else { continue };
        let Some(verb) = ws.get(fi) else { continue };
        let only_plural_without_nom = !lz.is_empty() && lz.iter().all(|l| l.plu && l.kas != 0);
        if !verb_word(verb)
            || !(lz.is_empty() || only_plural_without_nom)
            || further_subjekt_kandidat(ws, s, kopf)
        {
            continue;
        }
        let nom: Vec<Lz> = head_lz.iter().filter(|k| k.kas == 0).copied().collect();
        if nom.len() != 1 {
            continue;
        }
        let Some(n) = nom.first() else { continue };
        // Das Verb passt in der Zahl zum Nomen im Nominativ (sonst ist der Fehler die Kongruenz von Subjekt und Verb).
        let zahl = if n.plu { "PLU" } else { "SIN" };
        if !(lz.is_empty() || (only_plural_without_nom && n.plu)) {
            continue;
        }
        let fin = fin_list(verb);
        if !fin.iter().any(|a| person_is(a, b'3') && number_is(a, zahl)) {
            continue;
        }
        if !super::kasus::np::genus_verlaesslich(
            ws,
            &super::kasus::Np {
                start: kopf,
                end: ende,
                pron: false,
            },
        ) {
            continue;
        }
        let mut targets = vec![*n];
        if !n.plu && n.gen == 1 {
            targets.push(Lz {
                kas: 2,
                plu: false,
                gen: 1,
            });
        }
        let v = c2_suggestions(ctx, ws, s, kopf, &targets);
        report_c2(ctx, ws, s, kopf, v, "nominativ-subjekt");
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KONGRUENZ-0031 (A7): doppelter Artikel direkt nach einer Präposition („mit der die Frau“ → „mit der Frau“).
// Befund nur, wenn die Lesart als Relativ- oder Demonstrativpronomen ausgeschlossen ist: Vor der Präposition steht kein Nomen (kein Bezugswort
// des Relativsatzes), sondern das Verb, ein Pronomen, ein Adverb oder eine Konjunktion; die Präposition regiert einen festen Kasus (Dativ:
// mit, von, bei, aus, nach, zu, seit, außer; Akkusativ: für, durch, gegen, ohne, um); nur einer der beiden Artikel passt zum Nomen in diesem
// Kasus. Der überzählige Artikel wird gestrichen.
// ---------------------------------------------------------------------------------------------------------------------------
const DATIV_PRAEP: &[&str] = &["mit", "von", "bei", "aus", "nach", "zu", "seit", "außer"];
const AKKUSATIV_PRAEP: &[&str] = &["für", "durch", "gegen", "ohne", "um"];
const WECHSEL_PRAEP: &[&str] = &[
    "an", "auf", "in", "über", "unter", "vor", "hinter", "neben", "zwischen",
];
const ARTIKEL_FORMS: &[&str] = &["der", "die", "das", "den", "dem"];

fn artikel_fits(w: &Wd, kasus: &[u8], kopf: &[Lz]) -> bool {
    let l = lz_word(w, &["ART:"]);
    kopf.iter()
        .any(|k| kasus.contains(&k.kas) && l.iter().any(|a| fits(a, k)))
}

/// Meldung als Hinweis (Art H, 850) ohne Verdrängung bestehender Befunde.
pub(super) fn report_hint(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    repl: Vec<Replacement>,
    evidence: Vec<(String, String)>,
) {
    use super::super::Finding;
    let Some(rule_index) = super::super::rule_index(id) else {
        return;
    };
    if ctx.out.iter().any(|f| f.start < end && start < f.end) {
        return;
    }
    ctx.push_with_kind(
        Finding {
            rule: rule_index,
            start,
            end,
            insertion: super::super::NO_INSERTION,
            related: Vec::new(),
            repl,
            konfidenz: 850,
            evidence,
        },
        crate::contract::Kind::Hint,
    );
}

/// OG-DE-KONGRUENZ-0031: gleiche Artikel („über das das Problem“) sind ein sicherer Fehler; verschiedene Artikel („mit der die Frau“) lassen
/// die Lesart mit Relativ- oder Demonstrativpronomen ohne Komma offen und bleiben ein Hinweis mit der Streichung als Vorschlag.
fn double_artikel(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 1..ws.len().saturating_sub(3) {
        let (p, a1, a2) = (&ws[k], &ws[k + 1], &ws[k + 2]);
        if p.tb() & crate::rules::words::TB_PRP == 0
            || p.first_upper()
            || !word_ok(p)
            || !word_ok(a1)
            || !word_ok(a2)
        {
            continue;
        }
        let pl = p.lower();
        let kasus: Vec<u8> = if DATIV_PRAEP.contains(&pl.as_ref()) {
            vec![2]
        } else if AKKUSATIV_PRAEP.contains(&pl.as_ref()) {
            vec![3]
        } else if WECHSEL_PRAEP.contains(&pl.as_ref()) {
            vec![2, 3]
        } else {
            continue;
        };
        if !ARTIKEL_FORMS.contains(&a1.lower().as_ref())
            || !ARTIKEL_FORMS.contains(&a2.lower().as_ref())
            || a1.first_upper()
            || a2.first_upper()
        {
            continue;
        }
        if !a1.an.iter().any(|a| a.tag.starts_with("ART:"))
            || !a2.an.iter().any(|a| a.tag.starts_with("ART:"))
        {
            continue;
        }
        // Kein Bezugswort vor der Präposition: Verb, Pronomen, Adverb, Konjunktion oder Negation.
        let v = &ws[k - 1];
        let before_ok = word_ok(v)
            && !(v.first_upper()
                && v.an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:")))
            && (v.an.iter().any(|a| {
                a.tag.starts_with("VER:")
                    || a.tag.starts_with("ADV")
                    || a.tag.starts_with("NEG")
                    || a.tag.starts_with("KON")
                    || a.tag.starts_with("PRO:PER")
            }));
        if !before_ok
            || v.an
                .iter()
                .any(|a| a.tag.starts_with("ADJ") || a.tag.starts_with("ART"))
        {
            continue;
        }
        // Adjektive, dann das Nomen (auch ein substantivierter Infinitiv wie „Essen“).
        let mut e = k + 3;
        let mut found = false;
        while e < k + 6 {
            let Some(w) = ws.get(e) else { break };
            if w.first_upper()
                && word_ok(w)
                && w.an
                    .iter()
                    .all(|x| x.tag.starts_with("SUB:") || x.tag.starts_with("VER:INF"))
                && w.an.iter().any(|x| x.tag.starts_with("SUB:"))
            {
                found = true;
                break;
            }
            if !word_ok(w) || !w.an.iter().all(|x| x.tag.starts_with("ADJ:")) {
                break;
            }
            e += 1;
        }
        if !found {
            continue;
        }
        let n = &ws[e];
        let kopf = lz_word(n, &["SUB:"]);
        let (ok1, ok2) = (
            artikel_fits(a1, &kasus, &kopf),
            artikel_fits(a2, &kasus, &kopf),
        );
        let equal = a1.lower() == a2.lower();
        // Verschiedene Artikel: „den der Domina“ (Demonstrativ + Genitivattribut) und „die den Boden bedeckenden“ (Partizipialattribut) sind möglich.
        if !equal {
            let genitiv_attr =
                a2.lower() == "der" && n.an.iter().any(|x| x.tag.starts_with("SUB:GEN"));
            let partizip_afterwards = ws.get(e + 1).is_some_and(|f| {
                !f.first_upper()
                    && f.text.ends_with("en")
                    && f.an.iter().any(|x| {
                        x.tag.starts_with("PA1")
                            || x.tag.starts_with("PA2")
                            || x.tag.starts_with("ADJ:")
                    })
            });
            if genitiv_attr || partizip_afterwards {
                continue;
            }
        }
        let neu = if ok1 {
            format!(
                "{}{}",
                &ctx.text[a1.start as usize..a1.end as usize],
                ctx.text.get(a2.end as usize..n.end as usize).unwrap_or("")
            )
        } else if ok2 {
            ctx.text
                .get(a2.start as usize..n.end as usize)
                .unwrap_or("")
                .to_string()
        } else {
            continue;
        };
        let anchor_text = ctx
            .text
            .get(a1.start as usize..n.end as usize)
            .unwrap_or("")
            .to_string();
        let evidence = vec![
            ev("anchor", &anchor_text),
            ev("conjunction", p.text),
            ev("expected", &neu),
            ev("structure", "doppelter-artikel-nach-praeposition"),
        ];
        let repl = vec![Replacement {
            value: neu.clone(),
            safety: EditSafety::MultiToken,
        }];
        if equal {
            report_silent(ctx, ID_KONGRUENZ_0031, a1.start, n.end, repl, evidence, 900);
        } else {
            report_hint(ctx, ID_KONGRUENZ_0031, a1.start, n.end, repl, evidence);
        }
        return;
    }
}

/// Der Teilsatz beginnt am Satzanfang: davor nichts oder ein Satzschlusszeichen, Doppelpunkt, Anführungszeichen oder Zeilenumbruch.
pub(super) fn sentence_start(ctx: &Ctx, ws: &[Wd]) -> bool {
    ws.first().is_some_and(|w| {
        let v = ctx
            .text
            .get(..w.start as usize)
            .unwrap_or("")
            .trim_end_matches([' ', char::from(9u8)]);
        v.is_empty()
            || v.ends_with([
                '.',
                '!',
                '?',
                ':',
                ';',
                '"',
                '„',
                '“',
                '»',
                '«',
                char::from(10u8),
            ])
    })
}

/// Zwischen dem ersten und dem letzten Wort des Teilsatzes steht ein Zeilenumbruch (Aufzählungen, Stichpunkte ohne Satzzeichen).
pub(super) fn with_line_break(ctx: &Ctx, ws: &[Wd]) -> bool {
    match (ws.first(), ws.last()) {
        (Some(a), Some(b)) => ctx
            .text
            .get(a.start as usize..b.end as usize)
            .is_some_and(|t| t.contains(char::from(10u8))),
        _ => true,
    }
}

/// Anrede mit „Herr“ oder „Frau“ und Name, danach „Sie“ mit einem Verb, das nur die dritte Person Singular ist („Herr Lange, Sie kommt …“):
/// die Höflichkeitsform verlangt die dritte Person Plural.
fn anrede_sie(ctx: &mut Ctx, ws: &[Wd]) {
    let (Some(sie), Some(verb)) = (ws.first(), ws.get(1)) else {
        return;
    };
    if sie.text != "Sie" || !verb_word(verb) || verb.first_upper() || verb.elided {
        return;
    }
    let before = ctx.text.get(..sie.start as usize).unwrap_or("").trim_end();
    let Some(davor) = before.strip_suffix(',') else {
        return;
    };
    let mut word_iter = davor.split_whitespace().rev();
    let (Some(name), Some(title)) = (word_iter.next(), word_iter.next()) else {
        return;
    };
    if !matches!(title, "Herr" | "Frau" | "Herrn")
        || !name.chars().next().is_some_and(char::is_uppercase)
    {
        return;
    }
    let fin = fin_list(verb);
    if fin.is_empty()
        || !fin
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, "SIN"))
        || fin
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, "PLU"))
    {
        return;
    }
    let fin: Vec<&crate::rules::words::An> =
        fin.into_iter().filter(|a| !a.lemma.contains(' ')).collect();
    let fix = inflect(ctx.lex, &fin, "3", "PLU", preferred_tense(&fin));
    let Some(first_entry) = fix.first().cloned() else {
        return;
    };
    let repl: Vec<Replacement> = fix
        .iter()
        .map(|f| Replacement {
            value: f.clone(),
            safety: EditSafety::SingleToken,
        })
        .collect();
    report_silent(
        ctx,
        ID_KONGRUENZ_0029,
        verb.start,
        verb.end,
        repl,
        vec![
            ev("subject", "Sie"),
            ev("verb", verb.text),
            ev("number", "PLU"),
            ev("person", "3"),
            ev("expected", &first_entry),
            ev("structure", "anrede-sie"),
        ],
        900,
    );
}

/// Prüft einen Teilsatz. `behind_insertion`: the words behind an insertion right behind this part (F5c (c)).
fn check_part(ctx: &mut Ctx, ws: &[Wd], behind_insertion: &[Wd]) {
    if ws.len() < 2 || with_line_break(ctx, ws) {
        return;
    }
    sein_instead_haben(ctx, ws);
    politeness(ctx, ws);
    anrede_sie(ctx, ws);
    double_artikel(ctx, ws);
    {
        let s0 = if ws.first().is_some_and(|w| {
            NEBENORDNEND.contains(&w.lower().as_ref())
                && w.an.iter().any(|a| a.tag.starts_with("KON"))
        }) {
            1
        } else {
            0
        };
        let mut starts: Vec<(usize, Option<usize>)> =
            if after_komma(ctx, ws) || after_dash_relativform(ctx, ws) {
                Vec::new()
            } else {
                vec![(s0, None)]
            };
        if ws.first().is_some_and(|w| {
            SUBJUNKTIONEN.contains(&w.lower().as_ref()) && w.an.iter().any(|a| &*a.tag == "KON:UNT")
        }) {
            let finite: Vec<usize> = ws
                .iter()
                .enumerate()
                .filter(|(_, w)| clearly_finite(w))
                .map(|(i, _)| i)
                .collect();
            starts = vec![(
                1,
                if finite.len() == 1 {
                    finite.first().copied()
                } else {
                    Some(usize::MAX)
                },
            )];
        } else {
            let fi = vorfeld_end(ws);
            if fi > 0
                || (sentence_start(ctx, ws)
                    && ws.first().is_some_and(verb_word)
                    && ws.last().is_some_and(|l| {
                        ctx.text
                            .get(l.end as usize..)
                            .is_some_and(|r| r.trim_start().starts_with('?'))
                    }))
            {
                starts.push((fi + 1, Some(fi)));
            }
        }
        c2(ctx, ws, &starts);
    }
    // (A) Vorfeld.
    let s0 = if ws.first().is_some_and(|w| {
        NEBENORDNEND.contains(&w.lower().as_ref()) && w.an.iter().any(|a| a.tag.starts_with("KON"))
    }) {
        1
    } else {
        0
    };
    // NN-K (KONGRUENZ-0029 Regelversion 2): Eine eindeutige Subjunktion hinter dem finiten Verb schließt den Hauptsatz ab, auch ohne Komma
    // („Die Kinder läuft heim weil es regnet“); der Nebensatz zählt nicht als weiteres Finitum oder Nominativkandidat des Hauptsatzes.
    let main = ws.get(..main_clause_len(ws)).unwrap_or(ws);
    if let Some(subj) = subjekt_ab(main, s0).filter(|_| !after_komma(ctx, ws)) {
        let adjektivisch = main.get(subj.ende).is_some_and(|f| {
            !clearly_finite(f)
                && f.an.iter().any(|a| {
                    a.tag.starts_with("PA2:")
                        && [":NOM:", ":AKK:", ":DAT:", ":GEN:"]
                            .iter()
                            .any(|k| a.tag.contains(k))
                })
        }) && main.get(subj.ende + 1).is_some_and(|n| {
            is_begleiter(n) || n.first_upper() || n.an.iter().all(|a| a.tag.starts_with("ADJ:"))
        });
        if main.get(subj.ende).is_some() && !adjektivisch {
            // The insertion follows this part only when the main clause is the whole part.
            let behind = if main.len() == ws.len() {
                behind_insertion
            } else {
                &[]
            };
            check_verb(ctx, main, subj.ende, s0, &subj, "vorfeld", behind);
        }
    }
    // (B) Nebensatz: Subjunktion, danach das Subjekt; das Verb steht später.
    if ws.first().is_some_and(|w| {
        SUBJUNKTIONEN.contains(&w.lower().as_ref()) && w.an.iter().any(|a| &*a.tag == "KON:UNT")
    }) {
        if let Some(subj) = subjekt_ab(ws, 1) {
            // Das finite Verb ist das einzige finite Wort und steht im hinteren Teil des Teilsatzes.
            let finite: Vec<usize> = ws
                .iter()
                .enumerate()
                .filter(|(i, w)| *i >= subj.ende && clearly_finite(w))
                .map(|(i, _)| i)
                .collect();
            if finite.len() == 1 {
                if let Some(&fi) = finite.first() {
                    check_verb(ctx, ws, fi, 1, &subj, "nebensatz", &[]);
                }
            }
        }
        return;
    }
    // (C) Inversion nach einem einzelnen Adverb, nach einer Präpositionalgruppe oder in der Entscheidungsfrage.
    let fi = vorfeld_end(ws);
    let question_ok = fi > 0
        || (sentence_start(ctx, ws)
            && ws.last().is_some_and(|l| {
                ctx.text
                    .get(l.end as usize..)
                    .is_some_and(|r| r.trim_start().starts_with('?'))
            }));
    if question_ok && ws.get(fi).is_some_and(verb_word) {
        if let Some(subj) = subjekt_inverse(ws, fi + 1) {
            check_verb(ctx, ws, fi, fi + 1, &subj, "inversion", &[]);
        }
    }
}

/// Ende des Vorfelds (Index des finiten Verbs) in einem Hauptsatz mit Inversion: 0 (Entscheidungsfrage), 1 nach einem einzelnen Adverb oder
/// nach der Präposition + Nomen, sonst die Länge der Präpositionalgruppe (Präposition, Begleiter, Adjektive, Nomen).
fn vorfeld_end(ws: &[Wd]) -> usize {
    let Some(w0) = ws.first() else { return 0 };
    if adverb_word(w0) && ws.get(1).is_some_and(verb_word) {
        return 1;
    }
    if word_ok(w0) && w0.an.iter().any(|a| a.tag.starts_with("PRP")) {
        let mut e = 1;
        while e < 5 {
            let Some(w) = ws.get(e) else { return 0 };
            if w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("SUB:")) {
                return if ws.get(e + 1).is_some_and(verb_word) {
                    e + 1
                } else {
                    0
                };
            }
            if !(is_begleiter(w) || (word_ok(w) && w.an.iter().all(|a| a.tag.starts_with("ADJ:"))))
            {
                return 0;
            }
            e += 1;
        }
    }
    0
}

/// Prüft einen Satz mit den Regeln des Pakets 18 Teil A. Teilsätze in direkter Rede bleiben ohne Befund.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    _satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    if ctx.epoch == crate::rules::EPOCHE_1901 {
        return;
    }
    for (index, part) in sicht.parts.iter().enumerate() {
        let ws = sicht.word_range(part);
        if part.rede {
            // Modus PA: der doppelte Artikel nach Präposition gilt auch in direkter Rede (wie KONGRUENZ-0009).
            if ws.len() >= 4 && !with_line_break(ctx, ws) {
                double_artikel(ctx, ws);
            }
            continue;
        }
        check_part(ctx, ws, sicht.behind_insertion(index));
    }
}
