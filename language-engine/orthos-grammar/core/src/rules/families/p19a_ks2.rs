// W7-GrammatikEngine Paket 19 Teil A (Ziel B), vorbehaltlich C0. Pronomen, Kasus-Rest, Verben (families/p19a_ks2.rs). Nur im Erzähltext
// (Rede bleibt ohne Befund), nie in der Epoche 1901.
//  - OG-DE-KASUS-0033 (A2): „Wie geht es du?“ - nach „geht es“ der Dativ.
//  - OG-DE-KASUS-0034 (A3): Erlebender im Dativ („Mich ist kalt“ → „Mir ist kalt“).
//  - OG-DE-KASUS-0035 (A3): Adjektiv mit Dativ (ähnlich, dankbar, behilflich, treu …) und Personalpronomen im falschen Kasus.
//  - OG-DE-KASUS-0036 (A3): „es gibt“ + Nominativ eines Maskulinums („Es gibt der Hund“ → „den Hund“).
//  - OG-DE-KASUS-0037 (A2): Fragepronomen „wem/wen“ nach Präposition oder zum einzigen Verb des Teilsatzes.
//  - OG-DE-VERB-0029 (A5): Modalverb mit finiter Form oder Imperativ statt Infinitiv („kannst du hilf mir“).
use super::super::clause::clearly_finite;
use super::super::sicht::{SatzView, ViewCell};
use super::super::words::{address_noun, Wd};
use super::super::{ev, Ctx};
use super::kasus::valenz;
use super::kongruenz::flex::reports_noun;
use super::p18a::{clause_start, group_cases, np_nom, report_silent, with_line_break, word_ok};
use super::p19a::smooth;
use super::p19a_ks::{
    ditransitiv, gross_wie, lexikalische_lemmata, only_akkusativ, only_verb, verbal, HILFS,
};
use crate::contract::{Boundary, EditSafety, Replacement, Segmentation, Sentence};

pub(crate) const ID_KASUS_0033: &str = "OG-DE-KASUS-0033";
pub(crate) const ID_KASUS_0034: &str = "OG-DE-KASUS-0034";
pub(crate) const ID_KASUS_0035: &str = "OG-DE-KASUS-0035";
pub(crate) const ID_KASUS_0036: &str = "OG-DE-KASUS-0036";
pub(crate) const ID_KASUS_0037: &str = "OG-DE-KASUS-0037";
pub(crate) const ID_VERB_0029: &str = "OG-DE-VERB-0029";

fn ersetze_einzeln(ctx: &mut Ctx, id: &str, w: &Wd, target: &str, extra: Vec<(String, String)>) {
    let mut e = vec![ev("word", w.text), ev("expected", target)];
    e.extend(extra);
    report_silent(
        ctx,
        id,
        w.start,
        w.end,
        vec![Replacement {
            value: target.to_string(),
            safety: EditSafety::SingleToken,
        }],
        e,
        900,
    );
}

/// KASUS-0033: „Wie geht es du?“ - nach „geht es“ steht der Dativ.
fn wie_geht_es(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len().saturating_sub(2) {
        if !word_ok(&ws[i]) || ws[i].lower() != "wie" {
            continue;
        }
        let k = match ws[i + 1].lower().as_ref() {
            "geht" if ws.get(i + 2).is_some_and(|e| e.lower() == "es") => i + 3,
            "geht's" | "gehts" => i + 2,
            _ => continue,
        };
        let Some(p) = ws.get(k) else { continue };
        if !word_ok(p) || ws.get(k + 1).is_some_and(clearly_finite) {
            continue;
        }
        let ziel = match (p.text, p.lower().as_ref()) {
            ("Sie", _) => "Ihnen",
            (_, "du") | (_, "dich") => "dir",
            (_, "ich") | (_, "mich") => "mir",
            (_, "er") | (_, "ihn") => "ihm",
            (_, "wir") => "uns",
            _ => continue,
        };
        let z = gross_wie(p.text, ziel);
        ersetze_einzeln(
            ctx,
            ID_KASUS_0033,
            p,
            &z,
            vec![ev("structure", "wie-geht-es")],
        );
        return;
    }
}

const ERLEBER_ADJ: &[&str] = &[
    "kalt",
    "warm",
    "heiß",
    "übel",
    "schlecht",
    "schwindelig",
    "schwindlig",
    "langweilig",
    "egal",
    "peinlich",
];

/// KASUS-0034: „Mich ist kalt“ - Erlebender im Dativ.
fn erlebender(ctx: &mut Ctx, ws: &[Wd]) {
    if ws.len() < 3 {
        return;
    }
    let (p, v, a) = (&ws[0], &ws[1], &ws[2]);
    let ziel = match p.lower().as_ref() {
        "mich" => "mir",
        "dich" => "dir",
        "ihn" => "ihm",
        "ich" if v.lower() == "ist" || v.lower() == "war" => "mir",
        "du" if v.lower() == "ist" || v.lower() == "war" => "dir",
        _ => return,
    };
    if !word_ok(p)
        || !matches!(v.lower().as_ref(), "ist" | "war" | "wird")
        || !ERLEBER_ADJ.contains(&a.lower().as_ref())
        || a.first_upper()
    {
        return;
    }
    let z = gross_wie(p.text, ziel);
    ersetze_einzeln(
        ctx,
        ID_KASUS_0034,
        p,
        &z,
        vec![ev("structure", "erlebender-dativ")],
    );
}

const ADJ_DATIV: &[&str] = &[
    "ähnlich",
    "dankbar",
    "behilflich",
    "treu",
    "fremd",
    "böse",
    "gleichgültig",
    "willkommen",
    "nützlich",
    "überlegen",
    "unterlegen",
    "gewachsen",
    "peinlich",
    "vertraut",
    "gehorsam",
    "zuwider",
];

/// KASUS-0035: Adjektiv mit Dativ („Ich bin dich dankbar“): Pronomen zwischen Kopula und Adjektiv.
fn adjektiv_dativ(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 1..ws.len().saturating_sub(1) {
        let (v, p, a) = (&ws[i - 1], &ws[i], &ws[i + 1]);
        if !word_ok(p)
            || p.first_upper()
            || !ADJ_DATIV.contains(&a.lower().as_ref())
            || a.first_upper()
        {
            continue;
        }
        // Vor der Kopula steht das Subjekt (Pronomen oder Nomen): sonst ist das Pronomen das Subjekt der Inversion („wäre ich unterlegen“).
        let Some(s) = i.checked_sub(2).and_then(|j| ws.get(j)) else {
            continue;
        };
        if !(matches!(
            s.lower().as_ref(),
            "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
        ) || (s.first_upper()
            && s.an
                .iter()
                .any(|x| x.tag.starts_with("SUB:") || x.tag.starts_with("EIG:"))))
        {
            continue;
        }
        if !v.an.iter().any(|x| {
            matches!(&*x.lemma, "sein" | "werden" | "bleiben")
                && crate::rules::tags::finite(&x.tag).is_some()
        }) {
            continue;
        }
        let ziel = match p.lower().as_ref() {
            "ich" | "mich" => "mir",
            "du" | "dich" => "dir",
            "er" | "ihn" => "ihm",
            "wir" => "uns",
            _ => continue,
        };
        ersetze_einzeln(
            ctx,
            ID_KASUS_0035,
            p,
            ziel,
            vec![ev("adjective", a.text), ev("structure", "adjektiv-dativ")],
        );
        return;
    }
}

/// Begleiterformen (Stamm, Nominativ, Akkusativ, Dativ, Genitiv) der ein- und der-Wörter für Maskulinum (0), Femininum (1), Neutrum (2).
fn akk_begleiter(w: &str, genus: u8) -> Option<&'static str> {
    // (Wort, Genus-Liste, Akkusativform)
    let t: &[(&str, &[u8], &str)] = &[
        ("der", &[0], "den"),
        ("dem", &[0], "den"),
        ("der", &[1], "die"),
        ("dem", &[2], "das"),
        ("ein", &[0], "einen"),
        ("einem", &[0], "einen"),
        ("eines", &[0], "einen"),
        ("einer", &[1], "eine"),
        ("einem", &[2], "ein"),
        ("kein", &[0], "keinen"),
        ("keinem", &[0], "keinen"),
        ("keiner", &[1], "keine"),
        ("keinem", &[2], "kein"),
        ("mein", &[0], "meinen"),
        ("meinem", &[0], "meinen"),
        ("meiner", &[1], "meine"),
        ("meinem", &[2], "mein"),
        ("dein", &[0], "deinen"),
        ("deinem", &[0], "deinen"),
        ("deiner", &[1], "deine"),
        ("deinem", &[2], "dein"),
        ("sein", &[0], "seinen"),
        ("seinem", &[0], "seinen"),
        ("seiner", &[1], "seine"),
        ("seinem", &[2], "sein"),
        ("unser", &[0], "unseren"),
        ("unserem", &[0], "unseren"),
        ("unserer", &[1], "unsere"),
        ("unserem", &[2], "unser"),
        ("dieser", &[0], "diesen"),
        ("diesem", &[0], "diesen"),
        ("dieser", &[1], "diese"),
        ("diesem", &[2], "dieses"),
        ("jeder", &[0], "jeden"),
        ("jedem", &[0], "jeden"),
        ("jeder", &[1], "jede"),
        ("jedem", &[2], "jedes"),
    ];
    t.iter()
        .find(|(x, g, _)| *x == w && g.contains(&genus))
        .map(|(_, _, z)| *z)
}

// Index of a case in the readings of `group_cases`.
const NOMINATIVE: usize = 0;
const DATIVE: usize = 2;
const ACCUSATIVE: usize = 3;

/// The words are one subject that cannot be anything else: a personal pronoun with a nominative reading (not „es“), „man“, a name
/// (also behind a noun of address) or a noun group with a nominative and no accusative reading („der Wirt“). A feminine, neuter
/// or plural group has the form of an accusative of time („Diese Woche gab es …“) and does not count.
fn only_subject(words: &[Wd]) -> bool {
    let name = |w: &Wd| {
        w.first_upper()
            && (w.declared || w.an.is_empty() || w.an.iter().all(|a| a.tag.starts_with("EIG:")))
    };
    match words {
        [] => false,
        [w] if w.lower() == "es" => false,
        [w] if w.lower() == "man" || w.an.iter().any(|a| a.tag.starts_with("PRO:PER:NOM")) => true,
        [title, rest @ ..] if address_noun(title) && !rest.is_empty() => {
            rest.iter().all(Wd::first_upper)
        }
        _ if words.iter().all(name) => true,
        _ => {
            np_nom(words, 0).is_some_and(|(end, ..)| end == words.len())
                && group_cases(words, 0).is_some_and(|(_, cases)| !cases[ACCUSATIVE])
        }
    }
}

/// The clause that starts at `start` has such a subject in front of its first finite verb.
fn subject_before_first_verb(ws: &[Wd], start: usize) -> bool {
    ws[start..]
        .iter()
        .position(|w| !w.first_upper() && w.any_finite())
        .is_some_and(|verb| only_subject(&ws[start..start + verb]))
}

/// The verb at `verb` continues a chain of predicates („Sie nahm das Buch und gab es …“): it stands right behind a conjunction
/// or right behind the comma of predicates that open with their verb, and the first clause of the chain has its own subject.
fn chain_has_subject(view: &SatzView, part: usize, verb: usize) -> bool {
    let words = |index: usize| view.word_range(&view.parts[index]);
    let first = if verb > 0 {
        0
    } else {
        let mut before = part;
        loop {
            if before == 0 || view.parts[before - 1].boundary != Boundary::Comma {
                return false;
            }
            before -= 1;
            if !words(before).first().is_some_and(Wd::any_finite) {
                break before;
            }
        }
    };
    let ws = words(first);
    let start = usize::from(ws.len() > 1 && clause_start(ws, 1) == 1);
    subject_before_first_verb(ws, start)
}

/// A dative constituent in the words: a personal or interrogative pronoun or a noun group with a dative reading that no
/// preposition opens.
fn has_dative(ws: &[Wd]) -> bool {
    (0..ws.len()).any(|i| {
        let behind_preposition = i > 0 && ws[i - 1].an.iter().any(|a| a.tag.starts_with("PRP"));
        let pronoun = matches!(&*ws[i].lower(), "wem")
            || ws[i].an.iter().any(|a| a.tag.starts_with("PRO:PER:DAT"));
        !behind_preposition
            && (pronoun || group_cases(ws, i).is_some_and(|(_, cases)| cases[DATIVE]))
    })
}

/// „es“ beside a form of „geben“ is no formal subject but the object or the subject of a giving (F11, rule version 3): its dative
/// group is right („Er gab es dem Mann.“). `verb`: index of „geben“, `group`: index of the reported determiner behind the two.
fn es_is_given(view: &SatzView, part: usize, verb: usize, group: usize) -> bool {
    let ws = view.word_range(&view.parts[part]);
    // The formal subject stands with the third person singular only („Wir gaben es dem Mann.“).
    let third_singular = ws[verb]
        .an
        .iter()
        .filter_map(|a| crate::rules::tags::finite(&a.tag))
        .any(|form| form.person == b'3' && form.number == "SIN");
    if !third_singular {
        return true;
    }
    let start = clause_start(ws, verb);
    let group_at = group_cases(ws, group);
    // A dative group and right behind it a group in the accusative („… dem Kind einen Namen“).
    let dative_and_accusative = group_at.is_some_and(|(end, cases)| {
        cases[DATIVE] && group_cases(ws, end).is_some_and(|(_, second)| second[ACCUSATIVE])
    });
    if verb + 2 == group {
        // F12 (rule version 4): a question pronoun fills the subject or the object of the giving („Wer gab es dem Kind?“); „es“ is
        // the subject beside two objects („Damit gab es dem Streit ein Ende.“).
        if dative_and_accusative || ws[start..verb].iter().any(question_pronoun) {
            return true;
        }
        // „gab es“: a subject of its own in front of the verb, in the chain of predicates or right behind „es“.
        if start == verb {
            let chained = verb > 0 || part > 0;
            if chained && chain_has_subject(view, part, verb) {
                return true;
            }
        } else if only_subject(&ws[start..verb]) {
            return true;
        }
        group_at.is_some_and(|(end, cases)| {
            cases[NOMINATIVE]
                && !cases[ACCUSATIVE]
                && (has_dative(&ws[start..verb]) || has_dative(&ws[end..]))
        })
    } else {
        // „Es gab dem Kind einen Namen.“
        start + 1 == verb && dative_and_accusative
    }
}

/// F12: a question pronoun for a person or a thing in one of the cases of a verb's partners.
fn question_pronoun(w: &Wd) -> bool {
    matches!(&*w.lower(), "wer" | "was" | "wem" | "wen")
}

/// KASUS-0036: „Es gibt der Hund“, „es gibt keinem Grund“ - nach „es gibt“ steht der Akkusativ (Nomen im Singular mit eindeutigem Genus).
fn es_gibt(ctx: &mut Ctx, view: &SatzView, part: usize) {
    let ws = view.word_range(&view.parts[part]);
    for i in 0..ws.len().saturating_sub(3) {
        let (g, d, n) = (&ws[i], &ws[i + 2], &ws[i + 3]);
        // „es gibt …“ oder „gibt es …“
        let es_gibt = ws[i].lower() == "es"
            && ws[i + 1]
                .an
                .iter()
                .any(|a| &*a.lemma == "geben" && crate::rules::tags::finite(&a.tag).is_some());
        let gibt_es = ws[i]
            .an
            .iter()
            .any(|a| &*a.lemma == "geben" && crate::rules::tags::finite(&a.tag).is_some())
            && ws[i + 1].lower() == "es";
        let _ = g;
        if !(es_gibt || gibt_es) || !word_ok(d) || !word_ok(n) {
            continue;
        }
        let gebe = if es_gibt { &ws[i + 1] } else { &ws[i] };
        if !gebe
            .an
            .iter()
            .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
            .all(|a| &*a.lemma == "geben")
        {
            continue;
        }
        // Das Nomen: nur Singular, ein einziges Genus.
        if !n.first_upper() || !n.an.iter().all(|a| a.tag.starts_with("SUB:")) {
            continue;
        }
        let mut gens: Vec<u8> = Vec::new();
        let mut plural = false;
        for a in &n.an {
            let t: Vec<&str> = a.tag.split(':').collect();
            plural |= t.contains(&"PLU");
            let gg = if t.contains(&"MAS") {
                0
            } else if t.contains(&"FEM") {
                1
            } else if t.contains(&"NEU") {
                2
            } else {
                continue;
            };
            if !gens.contains(&gg) {
                gens.push(gg);
            }
        }
        let [genus] = gens.as_slice() else { continue };
        if plural {
            continue;
        }
        // „Es gibt dem Mann viel zu tun“: Dativ mit zu-Infinitiv.
        if ws[i + 3..].iter().any(|x| x.lower() == "zu") {
            continue;
        }
        let Some(ziel) = akk_begleiter(&d.lower(), *genus) else {
            continue;
        };
        if es_is_given(view, part, if es_gibt { i + 1 } else { i }, i + 2) {
            continue;
        }
        // F5c (rule version 2): where OG-DE-KONGRUENZ-0005 reports the noun of this group, that finding takes the case of
        // the group from the determiner („dem Herr“ → „Herrn“); a second finding that changes the case of the determiner
        // would speak against it. As on the base, where an agreement finding covered the whole group, this rule stays
        // behind it.
        if reports_noun(ctx, n) {
            continue;
        }
        let z = gross_wie(d.text, ziel);
        ersetze_einzeln(
            ctx,
            ID_KASUS_0036,
            d,
            &z,
            vec![ev("noun", n.text), ev("structure", "es-gibt-akkusativ")],
        );
        return;
    }
}

const PRAEP_AKK: &[&str] = &["für", "gegen", "durch", "ohne", "um", "bis", "wider"];
const PRAEP_DAT: &[&str] = &[
    "mit",
    "von",
    "zu",
    "bei",
    "nach",
    "aus",
    "seit",
    "gegenüber",
    "außer",
];

/// KASUS-0037: Fragepronomen „wem/wen“ nach Präposition oder zum einzigen Verb des Teilsatzes.
fn wem_wen(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len() {
        let w = &ws[i];
        let l = w.lower();
        if !word_ok(w) || !matches!(l.as_ref(), "wem" | "wen") {
            continue;
        }
        let wil_dat = if i > 0 && ws[i - 1].an.iter().any(|a| a.tag.starts_with("PRP")) {
            let pl = ws[i - 1].lower();
            if PRAEP_AKK.contains(&pl.as_ref()) {
                false
            } else if PRAEP_DAT.contains(&pl.as_ref()) {
                true
            } else {
                continue;
            }
        } else if i == 0 {
            let Some((_, lemma)) = only_verb(ws) else {
                continue;
            };
            if lemma == "sein" || ditransitiv(lemma) {
                continue;
            }
            let akk = only_akkusativ(lemma);
            let dat = super::p19a_ks::only_dativ_verb(lemma)
                || valenz::VERBEN
                    .binary_search_by(|e| e.lemma.cmp(lemma))
                    .ok()
                    .and_then(|k| valenz::VERBEN.get(k))
                    .is_some_and(|e| {
                        e.sicher
                            && valenz::frame_contains(e.rahmen, "dat")
                            && !valenz::frame_contains(e.rahmen, "akk")
                    });
            if akk == dat {
                continue;
            }
            dat
        } else {
            continue;
        };
        let ziel = if wil_dat { "wem" } else { "wen" };
        if l == ziel {
            continue;
        }
        let z = gross_wie(w.text, ziel);
        ersetze_einzeln(ctx, ID_KASUS_0037, w, &z, vec![ev("structure", "wem-wen")]);
        return;
    }
}

const MODAL_LEMMATA: &[&str] = &["können", "müssen", "wollen", "sollen", "dürfen", "mögen"];

/// VERB-0029: Modalverb mit finiter Form oder Imperativ statt Infinitiv („kannst du hilf mir“, „wir können gehe“).
fn modal_without_infinitiv(ctx: &mut Ctx, ws: &[Wd]) {
    let mods: Vec<usize> = ws
        .iter()
        .enumerate()
        .filter(|(_, w)| {
            w.any_finite()
                && w.an.iter().any(|a| {
                    a.tag.starts_with("VER:MOD:")
                        && crate::rules::tags::finite(&a.tag).is_some()
                        && MODAL_LEMMATA.contains(&&*a.lemma)
                })
        })
        .map(|(i, _)| i)
        .collect();
    let [m] = mods.as_slice() else { return };
    // Das Modalverb ist finit: eindeutig finit, oder eine Pluralform mit Pronomen wir/sie/Sie davor oder danach; nie Konjunktiv I („koste es, was es wolle“).
    {
        let mw = &ws[*m];
        let fins: Vec<_> = mw
            .an
            .iter()
            .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
            .collect();
        if !fins.is_empty() && fins.iter().all(|a| a.tag.contains(":KJ1")) {
            return;
        }
        let nachbar = |j: Option<usize>| {
            j.and_then(|j| ws.get(j))
                .is_some_and(|x| matches!(x.lower().as_ref(), "wir" | "sie") || x.text == "Sie")
        };
        if !clearly_finite(mw) && !(nachbar(m.checked_sub(1)) || nachbar(Some(m + 1))) {
            return;
        }
    }
    // Mundart (Auslassungsapostroph) im Teilsatz: kein Befund.
    if ctx
        .text
        .get(ws[0].start as usize..ws[ws.len() - 1].end as usize)
        .is_some_and(|t| t.contains('\u{2019}') || t.contains('\u{27}'))
    {
        return;
    }
    // Infinitiv mit zu, Nebensatz oder Koordination im Teilsatz: kein Befund.
    if ws.iter().any(|w| {
        w.lower() == "zu"
            || w.lower().contains("zu")
                && w.lower().len() > 6
                && w.an.iter().any(|a| a.tag.starts_with("VER:EIZ"))
    }) {
        return;
    }
    // Koordination oder Nebensatz im Teilsatz: kein Befund.
    if ws.iter().any(|w| {
        w.an.iter().any(|a| {
            a.tag.starts_with("KON:NEB")
                || a.tag.starts_with("KON:UNT")
                || a.tag.starts_with("PRO:REL")
        })
    }) {
        return;
    }
    let mut kand: Option<usize> = None;
    for (i, w) in ws.iter().enumerate() {
        if i == *m || !verbal(w) || w.first_upper() {
            continue;
        }
        if w.an.iter().any(|a| {
            a.tag.starts_with("VER:INF")
                || a.tag.starts_with("VER:AUX:INF")
                || a.tag.starts_with("VER:MOD:INF")
                || a.tag.starts_with("VER:PA2")
                || a.tag.starts_with("PA2")
                || a.tag.starts_with("PA1")
                || &*a.tag == "ZUS"
        }) {
            continue;
        }
        // Nur Formen wie „gehe“, „hilf“ (1. Person Singular, Konjunktiv I oder Imperativ); eine Form auf -t oder -te hat ein eigenes Subjekt.
        let fins: Vec<_> =
            w.an.iter()
                .filter(|a| {
                    crate::rules::tags::finite(&a.tag).is_some() || a.tag.starts_with("VER:IMP")
                })
                .collect();
        let only_e_form = !fins.is_empty()
            && fins.iter().all(|a| {
                a.tag.starts_with("VER:IMP")
                    || a.tag.starts_with("VER:1:SIN:")
                    || a.tag.contains(":KJ1")
            });
        if !only_e_form {
            continue;
        }
        // Attributives Adjektiv oder Zahlwort vor einem Nomen („die grause Möglichkeit“, „ein paar Stimmen“): kein Verb.
        if ws
            .get(i + 1)
            .is_some_and(|n| n.first_upper() && n.an.iter().any(|a| a.tag.starts_with("SUB:")))
            || (i > 0
                && ws[i - 1].an.iter().any(|a| {
                    a.tag.starts_with("ART:")
                        || a.tag.starts_with("PRO:POS")
                        || a.tag.starts_with("PRP")
                }))
        {
            continue;
        }
        // Imperativform nur unmittelbar nach einem Personalpronomen („kannst du hilf mir“).
        if !fins
            .iter()
            .any(|a| a.tag.starts_with("VER:1:SIN:") || a.tag.contains(":KJ1"))
            && !(i > 0
                && matches!(
                    ws[i - 1].lower().as_ref(),
                    "du" | "ihr" | "wir" | "sie" | "er"
                ))
        {
            continue;
        }
        if kand.is_some() {
            return;
        }
        kand = Some(i);
    }
    // Kein weiteres eindeutig finites Wort außer dem Kandidaten.
    if ws
        .iter()
        .enumerate()
        .any(|(i, w)| i != *m && Some(i) != kand && clearly_finite(w))
    {
        return;
    }
    let Some(k) = kand else { return };
    let w = &ws[k];
    let lemmas = lexikalische_lemmata(w);
    let [lemma] = lemmas.as_slice() else { return };
    if HILFS.contains(lemma) {
        return;
    }
    let z = gross_wie(w.text, lemma);
    ersetze_einzeln(
        ctx,
        ID_VERB_0029,
        w,
        &z,
        vec![ev("verb", w.text), ev("structure", "modal-ohne-infinitiv")],
    );
}

pub(crate) const ID_VERB_0030: &str = "OG-DE-VERB-0030";

/// Trennbare Partikeln, die vor dem finiten Verb des Hauptsatzes falsch stehen.
const TRENNBAR_PART: &[&str] = &[
    "ab", "an", "auf", "aus", "ein", "mit", "weg", "zurück", "fest", "zusammen", "los", "fort",
];

/// VERB-0030: Partikel vor dem finiten Verb im Hauptsatz („Der Zug ab fährt um acht Uhr“): die Partikel gehört ans Satzende. Die Zusammensetzung
/// aus Partikel und Lemma muss als Infinitiv in der Lexik stehen; der Teilsatz hat kein weiteres Finitum und keine Subjunktion.
fn partikel_before_verb(ctx: &mut Ctx, ws: &[Wd]) {
    if ws.len() < 3
        || ws.iter().any(|w| {
            w.an.iter()
                .any(|a| a.tag.starts_with("KON:UNT") || a.tag.starts_with("PRO:REL"))
                && !w.first_upper()
                && !matches!(w.lower().as_ref(), "der" | "die" | "das")
        })
    {
        return;
    }
    for i in 1..ws.len() - 1 {
        let (p, v) = (&ws[i], &ws[i + 1]);
        if !word_ok(p)
            || p.first_upper()
            || !TRENNBAR_PART.contains(&p.lower().as_ref())
            || !word_ok(v)
            || v.first_upper()
            || !v.any_finite()
            || !verbal(v)
        {
            continue;
        }
        // Vor der Partikel steht das Subjekt: ein Subjektpronomen oder eine Nominalgruppe, die den Teilsatz beginnt (Begleiter, Adjektive, Nomen).
        // Partikel im Vorfeld („Vom Prater aus fuhr ich“, „Und zurück ließ er“, „auf und ab gingen“) ist regulär.
        let subjekt_before = matches!(
            ws[i - 1].lower().as_ref(),
            "ich" | "du" | "er" | "wir" | "ihr" | "man" | "es" | "sie"
        ) || (ws[i - 1].first_upper()
            && ws[i - 1].an.iter().any(|a| a.tag.starts_with("SUB:"))
            && ws[..i].iter().all(|x| {
                x.first_upper()
                    || x.an.iter().any(|a| {
                        a.tag.starts_with("ART:")
                            || a.tag.starts_with("PRO:POS")
                            || a.tag.starts_with("ADJ:")
                    })
            })
            && !ws[..i].iter().any(|x| {
                x.an.iter()
                    .any(|a| a.tag.starts_with("PRP") || a.tag.starts_with("KON"))
            }));
        const PRAEP: &[&str] = &[
            "durch", "von", "vom", "mit", "auf", "an", "in", "im", "über", "unter", "hinter",
            "neben", "vor", "zwischen", "aus", "bei", "beim", "nach", "zu", "zum", "zur", "für",
            "gegen", "um", "ohne", "bis", "seit", "entlang", "trotz", "wegen", "am", "ins", "und",
            "oder", "dann", "da", "so", "doch", "aber",
        ];
        if !subjekt_before || ws[..i].iter().any(|x| PRAEP.contains(&x.lower().as_ref())) {
            continue;
        }
        // Das Verb ist das einzige Finitum; davor steht das Subjekt (Nomen oder Pronomen), nicht die Partikel als erstes Wort.
        if ws
            .iter()
            .enumerate()
            .any(|(j, x)| j != i + 1 && clearly_finite(x) && j != i)
        {
            continue;
        }
        let fin: Vec<_> =
            v.an.iter()
                .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
                .collect();
        let lemmata: Vec<&str> = {
            let mut l: Vec<&str> = fin
                .iter()
                .map(|a| &*a.lemma)
                .filter(|l| !l.contains(' '))
                .collect();
            l.sort_unstable();
            l.dedup();
            l
        };
        let [lemma] = lemmata.as_slice() else {
            continue;
        };
        let zus = format!("{}{}", p.lower(), lemma);
        let attested = ctx
            .lex
            .analyze(&zus, false, ctx.region)
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("VER:INF"));
        if !attested {
            continue;
        }
        let Some(letztes) = ws.last() else { continue };
        if !smooth(ctx, v.start, letztes.end) || std::ptr::eq(v, letztes) && false {
            continue;
        }
        let rest = ctx
            .text
            .get(v.start as usize..letztes.end as usize)
            .unwrap_or("")
            .to_string();
        let neu = format!("{} {}", rest, p.text);
        report_silent(
            ctx,
            ID_VERB_0030,
            p.start,
            letztes.end,
            vec![Replacement {
                value: neu.clone(),
                safety: EditSafety::MultiToken,
            }],
            vec![
                ev("particle", p.text),
                ev("verb", v.text),
                ev("expected", &neu),
                ev("structure", "partikel-vor-verb"),
            ],
            900,
        );
        return;
    }
}

/// Prüft einen Satz mit den Regeln des Pakets 19 Teil A (Pronomen, Kasus-Rest, Verben).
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
        if part.rede {
            continue;
        }
        let ws = sicht.word_range(part);
        if ws.len() < 2 || with_line_break(ctx, ws) {
            continue;
        }
        wie_geht_es(ctx, ws);
        erlebender(ctx, ws);
        adjektiv_dativ(ctx, ws);
        es_gibt(ctx, sicht, index);
        wem_wen(ctx, ws);
        modal_without_infinitiv(ctx, ws);
        partikel_before_verb(ctx, ws);
    }
}
