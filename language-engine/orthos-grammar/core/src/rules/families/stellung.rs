// W7-GrammatikEngine: Familie STELLUNG (GL-2c, neu), vorbehaltlich C0. Satzstellung, Glossar 11.22 und 11.24.
// OG-DE-STELLUNG-0001: Verbzweitstellung im Hauptsatz. Das erste Wort des Satzes ist ein Vorfeldadverb aus geschlossener Liste,
//   das zweite ein kleingeschriebenes Personalpronomen, das dritte ein finites Verb, das mit dem Pronomen kongruiert. Das Verb
//   steht dann an dritter Stelle; Korrektur: Verb und Pronomen tauschen („Morgen ich gehe“ → „Morgen gehe ich“).
// OG-DE-STELLUNG-0002: Verbletztstellung im Nebensatz. Der Teilsatz beginnt mit einem Subjunktor; die letzten beiden Wörter sind
//   ein finites Verb und eine infinite Form (Partizip II bei haben, sein, werden; Infinitiv bei Modalverben und werden). Das
//   Finitum muss am Ende stehen; Korrektur: beide tauschen („dass er das Buch hat gelesen“ → „dass er das Buch gelesen hat“).
// Belege: grammis kontrastive-grammatik/4473 (Satzklammer und Stellungsfelder; Konsultation G2C-K02): Verbzweitsatz mit genau einem
// Vorfeldelement; im Nebensatz steht bei zwei oder mehr Verbformen das Finitum am Ende.
// Bewusst kein Befund: Verbgruppen mit drei Verbformen (Ersatzinfinitiv mit haben am Anfang), Koordination, direkte Rede,
// großgeschriebenes „Sie“ (Anrede oder Pronomen), „da“ (kann als Adverb einen Hauptsatz einleiten). Konfidenz je Befund 900.
// Komplexität je Teilsatz: O(w).
use super::super::sicht::ViewCell;
use super::super::words::Wd;
use super::super::Ctx;
use crate::contract::{Boundary, EditSafety, Replacement, Segmentation, Sentence};
use crate::rules::lists::has;
use crate::rules::struktur;
use crate::rules::tags;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

pub const ID_STELLUNG_0001: &str = "OG-DE-STELLUNG-0001";
pub const ID_STELLUNG_0002: &str = "OG-DE-STELLUNG-0002";

/// Vorfeldadverbien aus geschlossener Liste (Zeit- und Ortsangaben, kleingeschrieben).
const VORFELD_ADVERBIEN: &[&str] = &[
    "abends", "bald", "damals", "danach", "dann", "dort", "früher", "gestern", "heute", "hier",
    "immer", "jetzt", "manchmal", "morgen", "morgens", "nachher", "nachts", "nie", "nun", "oft",
    "später", "vorher", "zuerst", "zuletzt",
];

/// Subjunktoren für Verbletztstellung (kleingeschrieben, sortiert: `has` sucht binär). Nicht aufgenommen, weil sie auch
/// Präposition oder Adverb sein können: als, bis, seit, seitdem, während, damit (und „da“, das Hauptsätze einleitet).
const SUBJUNKTOREN: &[&str] = &[
    "bevor", "dass", "daß", "falls", "indem", "nachdem", "ob", "obgleich", "obwohl", "sobald",
    "sodass", "sofern", "solange", "weil", "wenn",
];

/// Finite Hilfsverben, die mit Partizip II stehen (Perfekt, Passiv, Zustand).
const PERFEKT_HILFSVERBEN: &[&str] = &["haben", "sein", "werden"];

/// Finite Verben, die einen Infinitiv regieren (Modalverben des Kernbestands und Futur mit „werden“).
const INFINITIV_VERBEN: &[&str] = &[
    "dürfen", "können", "mögen", "müssen", "sollen", "werden", "wollen",
];

/// Zulässige Person und Numerus des finiten Verbs je Personalpronomen („sie“ im Singular oder Plural).
fn kongruenz(pronomen: &str) -> Option<&'static [(u8, &'static str)]> {
    match pronomen {
        "ich" => Some(&[(b'1', "SIN")][..]),
        "du" => Some(&[(b'2', "SIN")][..]),
        "er" | "es" => Some(&[(b'3', "SIN")][..]),
        "sie" => Some(&[(b'3', "SIN"), (b'3', "PLU")][..]),
        "wir" => Some(&[(b'1', "PLU")][..]),
        "ihr" => Some(&[(b'2', "PLU")][..]),
        _ => None,
    }
}

/// Wort ist für Regelschlüsse sicher: keine Deklaration, keine Abschneidung, keine Elision, mindestens eine Analyse.
fn sicher(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.an.is_empty()
}

/// Ein Verbwort (irgendeine VER-Analyse). Großgeschriebene Wörter zählen nicht (Substantive wie „Lesen“).
fn verbwort(w: &Wd) -> bool {
    !w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("VER:"))
}

/// Eine finite Analyse des Verbworts hat Person und Numerus aus der Liste.
fn kongruent(verb: &Wd, pairs: &[(u8, &str)]) -> bool {
    verb.an.iter().any(|a| {
        tags::finite(&a.tag)
            .is_some_and(|f| pairs.iter().any(|(p, n)| f.person == *p && f.number == *n))
    })
}

/// Alle finiten Lesarten des Wortes stammen aus der Lemmaliste (Hilfs- oder Modalverb).
fn finit_from(w: &Wd, lemmas: &[&str]) -> bool {
    let finit: Vec<_> =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .collect();
    !finit.is_empty() && finit.iter().all(|a| has(lemmas, &a.lemma))
}

/// Befundpfad OG-DE-STELLUNG-0001 (nur der erste Teilsatz des Satzes). Komplexität O(1) je Teilsatz.
fn check_v2(ctx: &mut Ctx, ws: &[Wd], first_part: bool) {
    if !first_part || ws.len() < 3 {
        return;
    }
    let Some(regel) = rule_index(ID_STELLUNG_0001) else {
        return;
    };
    let (before, pron, verb) = (&ws[0], &ws[1], &ws[2]);
    if before.declared
        || before.truncated
        || pron.declared
        || pron.truncated
        || pron.first_upper()
        || !sicher(verb)
    {
        return;
    }
    if !has(VORFELD_ADVERBIEN, &before.lower()) {
        return;
    }
    let Some(paare) = kongruenz(pron.text) else {
        return;
    };
    if !kongruent(verb, paare) {
        return;
    }
    let value = format!("{} {}", verb.text, pron.text);
    let evidence = vec![
        ev("pronoun", pron.text),
        ev("verb", verb.text),
        ev("expected", &value),
        ev("structure", "v2-stellung"),
    ];
    ctx.push(Finding {
        rule: regel,
        start: pron.start,
        end: verb.end,
        insertion: NO_INSERTION,
        related: vec![(before.start, before.end)],
        repl: vec![Replacement {
            value,
            safety: EditSafety::MultiToken,
        }],
        konfidenz: 900,
        evidence,
    });
}

/// Befundpfad OG-DE-STELLUNG-0002 je Teilsatz: Nebensatz mit Subjunktor, genau zwei Verbwörter, das Finitum davor und das
/// infinite Wort am Ende. Dreiteilige Verbgruppen (Ersatzinfinitiv) bleiben unberührt. Komplexität O(w).
fn check_vl(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_STELLUNG_0002) else {
        return;
    };
    // Jeder Subjunktor des Teilsatzes beginnt einen Nebensatz; geprüft wird der Rest ab dem Subjunktor. So greift die Regel auch,
    // wenn die Satzzerlegung den Nebensatz nach dem Komma nicht als eigenen Teilsatz abtrennt („…, weil er das Buch wird lesen“).
    for s in 0..ws.len() {
        let Some(subj) = ws.get(s) else { continue };
        // Subjunktoren sind Funktionswörter; ihre Deklarationsmarke (z. B. bei „weil“) schließt sie nicht aus.
        if subj.truncated || !has(SUBJUNKTOREN, &subj.lower()) {
            continue;
        }
        // Innerhalb des Teilsatzes beginnt ein Nebensatz nur nach Komma („Er kam, weil …“), nicht ein Präpositionalgefüge.
        if s > 0 && !after_komma(ctx.text, subj.start) {
            continue;
        }
        vl_finding(ctx, regel, &ws[s..], subj);
    }
}

/// Vor dem Wort steht im Quelltext ein Komma (Grenze zum Nebensatz).
fn after_komma(text: &str, start: u32) -> bool {
    text.get(..start as usize)
        .is_some_and(|vor| vor.trim_end().ends_with(','))
}

/// Befund für einen Nebensatz ab dem Subjunktor `erstes` (die Wortliste beginnt mit dem Subjunktor). Komplexität O(w).
fn vl_finding(ctx: &mut Ctx, regel: u16, ws: &[Wd], erstes: &Wd) {
    // Der Subjunktor (Index 0) zählt nicht als Verb: „weil“ hat außerdem eine Imperativlesart („weilen“, VER:IMP).
    // Verbgruppen mit drei Verbformen (Dreiverbgruppe „dass er das Buch lesen müssen hat“) bleiben hier ohne Befund; sie
    // gehören zur Ersatzinfinitiv-Regel OG-DE-VERB-0006 (RA, GL2C-004 geschlossen).
    let verben: Vec<usize> = ws
        .iter()
        .enumerate()
        .skip(1)
        .filter(|(_, w)| verbwort(w))
        .map(|(j, _)| j)
        .collect();
    let (a, b) = match verben.as_slice() {
        [a, b] => (*a, *b),
        _ => return,
    };
    if a + 1 != b || b + 1 != ws.len() {
        return;
    }
    let (Some(fin), Some(nf)) = (ws.get(a), ws.get(b)) else {
        return;
    };
    if !sicher(fin) || !sicher(nf) {
        return;
    }
    // RA (Fehlalarm „daß zwei treue Herzen glücklich werden können“): Hat das erste Wort auch eine Infinitivlesart (werden, haben),
    // ist die Lesart der Verbgruppe nicht entscheidbar; der Befund entfällt.
    if fin.an.iter().any(|x| tags::ver_inf(&x.tag)) {
        return;
    }
    let perfekt =
        finit_from(fin, PERFEKT_HILFSVERBEN) && nf.an.iter().any(|x| x.tag.starts_with("VER:PA2"));
    let infinitiv = finit_from(fin, INFINITIV_VERBEN)
        && nf
            .an
            .iter()
            .any(|x| tags::ver_inf(&x.tag) && &*x.lemma == nf.text);
    if !perfekt && !infinitiv {
        return;
    }
    let value = format!("{} {}", nf.text, fin.text);
    let evidence = vec![
        ev("conjunction", &erstes.lower()),
        ev("verb", fin.text),
        ev("verb2", nf.text),
        ev("expected", &value),
        ev("structure", "vl-stellung"),
    ];
    ctx.push(Finding {
        rule: regel,
        start: fin.start,
        end: nf.end,
        insertion: NO_INSERTION,
        related: vec![(erstes.start, erstes.end)],
        repl: vec![Replacement {
            value,
            safety: EditSafety::MultiToken,
        }],
        konfidenz: 900,
        evidence,
    });
}

/// Prüft einen Satz auf Stellungsfehler (GL-2c). Teilsätze mit direkter Rede bleiben unberührt.
/// RA (Runde 3): Ein Verstext (Versmerkmal der Strukturschicht, struktur::verstext) hat keine Stellungsbefunde.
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
    let anfaenge = sicht
        .parts
        .iter()
        .enumerate()
        .filter(|(i, _)| {
            *i >= 1
                && matches!(
                    sicht.parts[*i - 1].boundary,
                    Boundary::Comma | Boundary::Semicolon
                )
        })
        .filter_map(|(_, t)| sicht.word_range(t).first());
    if struktur::verstext(ctx, anfaenge) {
        return;
    }
    for (ti, part) in sicht.parts.iter().enumerate() {
        if part.rede {
            continue;
        }
        let ws = sicht.word_range(part);
        check_v2(ctx, ws, ti == 0);
        check_vl(ctx, ws);
    }
}
