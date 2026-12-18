// W7-GrammatikEngine RK24-P4 (Paket P4 KASUS, Nachtbetrieb 2026-10-26), vorbehaltlich C0. Kasus und Kongruenz nach der Satzgliedfunktion
// (families/p4kas.rs). Gebaut wird das Konstrukt, nicht der Satz; bei unklarer Lesart (Inversion, Ellipse, mehrdeutige Kasusformen) gibt es
// keine sichere Einzelkorrektur. Alle Regeln laufen auch in direkter Rede (Modus PA, Rede-Ausnahmen aus rules/rede.rs), nie in der Epoche 1901.
//  - OG-DE-KASUS-0040: Subjekt nicht im Nominativ (Vorfeld): Akkusativ-/Dativpronomen der 1./2. Person vor dem finiten Verb derselben Person
//    („Mich bin müde“) oder eine Nominalgruppe ohne Nominativlesart direkt vor einem finiten Vollverb, ohne anderen Nominativkandidaten im Teilsatz.
//  - OG-DE-KASUS-0041: Genitivobjekt: gedenken/bedürfen mit einer Nominalgruppe ohne Genitivlesart nach einem Subjekt im Nominativ;
//    beschuldigen/bezichtigen/verdächtigen (Person im Akkusativ) und Passiv von überführen mit der Sache im Akkusativ statt Genitiv.
//  - OG-DE-KASUS-0042: Apposition im Nominativ hinter einer Nominalgruppe mit eindeutigem Akkusativ oder Dativ, beidseitig durch Komma abgesetzt.
//  - OG-DE-KASUS-0043: Doppelobjektverb (Dativ + Akkusativ) mit zwei Nominalgruppen hintereinander; die erste ist nur Akkusativ.
//  - OG-DE-KASUS-0044: Akkusativobjekt in Nominativform im Perfekt (haben + Objekt + Partizip II) und in der Infinitivgruppe mit „zu“.
//  - OG-DE-KASUS-0045: Maß- und Mengenangaben: Adjektiv in Nominativ-/Akkusativform nach Dativ-Maßangabe („einem Glas heißes Wasser“),
//    Dativ-Plural nach unveränderlicher Maßeinheit („drei Kilo Äpfeln“), Plural-s nach Zahl bei Euro und Cent (Hinweis).
//  - OG-DE-KONGRUENZ-0038: pluralisches Subjekt mit nachgestelltem Attribut (Präpositionalgruppe, Genitiv) und Verb nur im Singular.
//  - OG-DE-KONGRUENZ-0039: koordiniertes Subjekt aus zwei Nominalgruppen im Singular („Der Koch und der Kellner arbeitet“).
//  - OG-DE-KONGRUENZ-0040: Nebensatz mit „ich“ oder „du“ als Subjekt und Verb am Ende in einer anderen Person („Wenn du die Datei öffnet“).
// Komplexität je Teilsatz O(W * Phrase).
use super::super::clause::clearly_finite;
use super::super::morph::{inflect, preferred_tense};
use super::super::sicht::ViewCell;
use super::super::words::{fin_list, number_is, person_is, Wd};
use super::super::{ev, rule_index, Ctx};
use super::kasus::np::{self, Kasus, Lesart, Np};
use super::kasus::valenz;
use super::p18a::{
    adverb_word, after_komma, check_verb_id, gross_like, report_hint, report_silent, verb_word,
    with_line_break, word_ok, Subjekt,
};
use super::p19a_ks::{only_akkusativ, only_dativ_verb, only_verb};
use super::subject_phrase::{attribute_end, nominative_phrase, noun_phrase_at};
use super::verb_g3::report_k;
use crate::contract::{EditSafety, Replacement, Segmentation, Sentence};

pub(crate) const ID_KASUS_0040: &str = "OG-DE-KASUS-0040";
pub(crate) const ID_KASUS_0041: &str = "OG-DE-KASUS-0041";
pub(crate) const ID_KASUS_0042: &str = "OG-DE-KASUS-0042";
pub(crate) const ID_KASUS_0043: &str = "OG-DE-KASUS-0043";
pub(crate) const ID_KASUS_0044: &str = "OG-DE-KASUS-0044";
pub(crate) const ID_KASUS_0045: &str = "OG-DE-KASUS-0045";
const ID_KASUS_0017_OLD: &str = "OG-DE-KASUS-0017";
pub(crate) const ID_KONGRUENZ_0038: &str = "OG-DE-KONGRUENZ-0038";
pub(crate) const ID_KONGRUENZ_0039: &str = "OG-DE-KONGRUENZ-0039";
pub(crate) const ID_KONGRUENZ_0040: &str = "OG-DE-KONGRUENZ-0040";

/// Verben, die ein Subjekt im Nominativ haben können, aber mit Erlebenden im Akkusativ/Dativ ohne Nominativ stehen (unpersönliche Konstruktionen).
const UNPERSOENLICH: &[&str] = &[
    "frieren",
    "dürsten",
    "hungern",
    "grauen",
    "schwindeln",
    "ekeln",
    "gruseln",
    "schaudern",
    "gelüsten",
    "dünken",
    "deuchen",
    "wundern",
    "freuen",
    "ärgern",
    "jucken",
    "kitzeln",
    "träumen",
    "gelingen",
    "misslingen",
    "glücken",
    "behagen",
    "schwanen",
    "dämmern",
    "ahnen",
    "bangen",
    "schlecht",
    "brennen",
    "stechen",
];

/// Einleiter eines folgenden Subjektsatzes oder einer Infinitivgruppe als Subjekt („Ihn freute, dass …“).
const SUBJEKTSATZ: &[&str] = &[
    "dass", "ob", "was", "wer", "wie", "wenn", "wo", "wohin", "woher", "warum", "weshalb",
    "weswegen", "zu", "wem", "wen", "dies", "dass",
];

/// Maß- und Behälternomen (Kleinschreibung), die eine Stoff- oder Mengenangabe an sich binden.
const MASS: &[&str] = &[
    "glas",
    "tasse",
    "becher",
    "flasche",
    "kanne",
    "krug",
    "schluck",
    "löffel",
    "teller",
    "eimer",
    "stück",
    "scheibe",
    "schale",
    "dose",
    "tüte",
    "packung",
    "sack",
    "kiste",
    "fass",
    "topf",
    "liter",
    "kilo",
    "kilogramm",
    "gramm",
    "pfund",
    "meter",
    "tropfen",
    "prise",
    "bund",
    "korb",
    "kasten",
    "schüssel",
    "kelch",
    "humpen",
];

/// Maßeinheiten, die nach einer Zahl unverändert bleiben (Kleinschreibung).
const UNIT: &[&str] = &[
    "kilo",
    "kilogramm",
    "gramm",
    "pfund",
    "liter",
    "meter",
    "glas",
    "stück",
    "paar",
    "zentner",
    "dutzend",
    "zentimeter",
    "kilometer",
];

/// Zahlwörter ab zwei und große Zahlwörter (Kleinschreibung).
const NUMBER: &[&str] = &[
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf",
    "zwanzig", "dreißig", "hundert", "tausend", "mehrere", "viele", "einige",
];

/// Verben mit Dativ- und Akkusativobjekt (Doppelobjekt), nur die Kernverben der Weitergabe und Mitteilung.
const DITRANS: &[&str] = &[
    "geben",
    "reichen",
    "zeigen",
    "schicken",
    "schenken",
    "senden",
    "leihen",
    "verkaufen",
    "erklären",
    "erzählen",
    "empfehlen",
    "anbieten",
    "übergeben",
    "überreichen",
    "überlassen",
    "vorlesen",
    "verraten",
    "mitteilen",
    "liefern",
    "bieten",
    "widmen",
];

/// Akkusativverben mit Personenobjekt für die Kasusbestimmung eines „Herrn“ in der Apposition.
const AKK_PERSON: &[&str] = &[
    "vernehmen",
    "verhören",
    "befragen",
    "anrufen",
    "besuchen",
    "begrüßen",
    "treffen",
    "kennen",
    "informieren",
    "einladen",
    "benachrichtigen",
    "verhaften",
    "festnehmen",
    "sehen",
    "fragen",
    "anhören",
];

const NEBENORDNEND: &[&str] = &["und", "aber", "denn", "oder", "doch", "sondern"];
const SUBJUNKTIONEN: &[&str] = &[
    "weil", "dass", "wenn", "als", "obwohl", "damit", "ob", "nachdem", "bevor", "falls", "sodass",
    "solange", "sobald", "indem", "obgleich", "ehe", "während", "sofern", "soweit",
];

fn replacement(form: String) -> Replacement {
    Replacement {
        value: form,
        safety: EditSafety::MultiToken,
    }
}

/// Ersatzformen je Lesart. Ein substantiviertes Adjektiv als Kopf (Fremde, Vorsitzende) trägt außerhalb von Nominativ/Akkusativ Femininum
/// Singular die Endung -n („der Fremden“, „dem Vorsitzenden“); die Synthese der Lexik liefert dort die Grundform.
fn forms_for(
    lex: &dyn crate::contract::Lexicon,
    text: &str,
    ws: &[Wd],
    n: &Np,
    ls: &[Lesart],
    target: &str,
) -> Vec<String> {
    let Some(head) = ws.get(n.end.saturating_sub(1)) else {
        return Vec::new();
    };
    let subst = head.text.ends_with('e')
        && !head.text.ends_with("ue")
        && head
            .an
            .iter()
            .any(|a| a.tag.starts_with("SUB:") && a.tag.ends_with(":ADJ"))
        && head
            .an
            .iter()
            .any(|a| a.tag.starts_with("SUB:") && a.tag.contains(":MAS"));
    let mut out: Vec<String> = Vec::new();
    for l in ls {
        for f in np::replacement_kasus(lex, text, ws, n, std::slice::from_ref(l), target) {
            let needs_n = subst
                && match (l.plural, l.genus) {
                    (true, _) => true,
                    (false, Some(np::Genus::Masc)) | (false, Some(np::Genus::Neut)) => {
                        target != "NOM"
                    }
                    (false, Some(np::Genus::Fem)) => target == "DAT" || target == "GEN",
                    _ => false,
                };
            let f = if needs_n && f.ends_with(head.text) {
                format!("{f}n")
            } else {
                f
            };
            if !out.contains(&f) && out.len() < 4 {
                out.push(f);
            }
        }
    }
    // Possessivbegleiter im Plural: die Synthese liefert den Genitiv nicht; Stamm + „er“ (seiner, unserer), Adjektive auf -en, Nomen aus der Synthese.
    if out.is_empty() && target == "GEN" && ls.iter().all(|l| l.plural) {
        if let Some(det) = ws
            .get(n.start)
            .filter(|d| d.an.iter().any(|a| a.tag.starts_with("PRO:POS")))
        {
            let kl = det.lower();
            let stem = ["en", "em", "es", "er", "e"]
                .iter()
                .find_map(|e| kl.strip_suffix(e))
                .unwrap_or(&kl)
                .to_string();
            let middle_ok =
                (n.start + 1..n.end - 1).all(|i| ws.get(i).is_some_and(|w| w.text.ends_with("en")));
            let noun_gen = head
                .an
                .iter()
                .filter(|a| a.tag.starts_with("SUB:"))
                .find_map(|a| {
                    lex.synthesize(
                        &a.lemma,
                        &a.tag
                            .replacen(":AKK:", ":GEN:", 1)
                            .replacen(":NOM:", ":GEN:", 1),
                    )
                    .into_iter()
                    .next()
                });
            if let (true, Some(ng)) = (middle_ok, noun_gen) {
                let first_text = format!("{}er", stem);
                let first_text = gross_like(det.text, &first_text);
                let mut parts: Vec<String> = vec![first_text];
                #[expect(
                    clippy::needless_range_loop,
                    reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
                )]
                for i in n.start + 1..n.end - 1 {
                    parts.push(ws[i].text.to_string());
                }
                parts.push(ng);
                out.push(parts.join(" "));
            }
        }
    }
    out
}

/// Ersatzformen einer Phrase mit der Schreibung des ersten Wortes (Satzanfang: groß).
fn replacement_list(ws: &[Wd], n: &Np, forms: &[String]) -> Vec<Replacement> {
    let first_text = ws.get(n.start).map_or("", |w| w.text);
    forms
        .iter()
        .map(|f| replacement(gross_like(first_text, f)))
        .collect()
}

/// Adverb oder prädikativ gebrauchtes Adjektiv/Partizip („dringend“, „heute“): steht zwischen Verb und Objekt.
fn adverbial(w: &Wd) -> bool {
    adverb_word(w)
        || (word_ok(w)
            && !w.first_upper()
            && w.an.iter().all(|a| {
                a.tag.contains(":PRD")
                    || a.tag.starts_with("ADV")
                    || a.tag.starts_with("NEG")
                    || a.tag.starts_with("VER:PA1")
            }))
}

fn finit(ws: &[Wd], k: usize) -> bool {
    // Finite Lesart und keine Lesart einer anderen Wortart; Partizipformen gleicher Gestalt (telefoniert, überführt) zählen mit.
    ws.get(k).is_some_and(|w| {
        word_ok(w)
            && w.any_finite()
            && (pron_subjekt_before(ws, k) && !w.first_upper()
                || !w.an.iter().any(|a| {
                    crate::rules::tags::clearly_cat(&a.tag)
                        && !(!w.first_upper()
                            && (a.tag.starts_with("SUB") || a.tag.starts_with("EIG")))
                }))
    })
}

/// Ein Personalpronomen im Nominativ steht unmittelbar vor dem Verb an Index k (auch wenn das Verb eine Adjektivlesart hat).
fn pron_subjekt_before(ws: &[Wd], k: usize) -> bool {
    k > 0
        && matches!(
            ws[k - 1].lower().as_ref(),
            "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
        )
        && word_ok(&ws[k - 1])
}

/// Unmittelbar vor dem Verb steht ein eindeutiges Nominativsubjekt: ich, du, er, wir, ihr, man oder eine Nominalgruppe nur mit Nominativlesarten.
fn unambiguous_subjekt_before(ws: &[Wd], k: usize) -> bool {
    if k > 0
        && matches!(
            ws[k - 1].lower().as_ref(),
            "ich" | "du" | "er" | "wir" | "ihr" | "man"
        )
        && word_ok(&ws[k - 1])
    {
        return true;
    }
    (k.saturating_sub(4)..k).rev().any(|s| {
        noun_phrase_at(ws, s).is_some_and(|n| {
            let ls = np::lesarten(ws, &n);
            n.end == k && !ls.is_empty() && ls.iter().all(|l| l.kasus == Kasus::Nom)
        })
    })
}

fn subjekt_before(ws: &[Wd], k: usize, verb: &Wd, obj: &Np) -> bool {
    pron_subjekt_before(ws, k) || np::subjekt_before(ws, k, &np::verb_numerus(verb), obj)
}

/// Gemeinsames Lemma aller finiten Lesarten (None bei verschiedenen Lemmata).
fn fin_lemma<'a>(w: &'a Wd) -> Option<&'a str> {
    let mut it =
        w.an.iter()
            .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
            .map(|a| &*a.lemma);
    let first_text = it.next()?;
    if it.all(|l| l == first_text) {
        Some(first_text)
    } else {
        None
    }
}

fn without_lines(ctx: &Ctx, ws: &[Wd]) -> bool {
    !with_line_break(ctx, ws)
}

/// Zwischen den Wörtern a und b steht genau ein Komma (und sonst nur Leerraum).
fn komma_between(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|z| z.trim() == "," && z.matches(',').count() == 1)
}

/// Rede-Ausnahme (Umgangssprache, Elision) in ws[von..bis].
fn rede_from(ctx: &Ctx, ws: &[Wd], begin: usize, to: usize) -> bool {
    ws.get(begin..to.min(ws.len()))
        .is_some_and(|r| super::super::rede::phrase_exception_text(ctx.text, r))
}

/// Ob ab Index `von` im Teilsatz ein Nominativkandidat steht: Some(true) ja, Some(false) nein, None unsicher (unbekannte Wörter).
/// Präpositionalgruppen und Nominalgruppen ohne Nominativlesart zählen nicht.
fn nom_candidate_after(ws: &[Wd], begin: usize) -> Option<bool> {
    let mut i = begin;
    while i < ws.len() {
        let w = &ws[i];
        // Präposition: die Gruppe danach gehört zur Präpositionalgruppe (Nominativ ausgeschlossen).
        if w.an.iter().any(|a| a.tag.starts_with("PRP")) && !w.first_upper() {
            i += 1;
            if let Some(n) = np::np_at(ws, i).filter(|n| n.start == i) {
                i = n.end;
            } else if ws.get(i).is_some_and(|x| x.first_upper()) {
                // Nomen ohne Begleiter nach der Präposition („in Burg“, kontrahiert: „am Ende“): nur dieses eine Wort gehört zur Gruppe.
                i += 1;
            }
            continue;
        }
        if w.declared && w.first_upper() {
            // Name aus dem Projektlexikon: kann das Subjekt sein.
            return Some(true);
        }
        if !word_ok(w) {
            return None;
        }
        if let Some(n) = np::np_at(ws, i).filter(|n| n.start == i) {
            let ls = np::lesarten(ws, &n);
            if ls.is_empty() {
                return None;
            }
            if ls.iter().any(|l| l.kasus == Kasus::Nom)
                && !np::time_adverbial(ws, &n)
                && !np::zeitangabe(ws, &n)
            {
                return Some(true);
            }
            i = n.end;
            continue;
        }
        if w.an.iter().any(|a| {
            (crate::rules::tags::any_prefix(
                &a.tag,
                &["PRO:PER", "PRO:IND", "PRO:DEM", "PRO:REF", "SUB:", "EIG:"],
            )) && crate::lexical::features(&a.tag).case == Some("nom")
        }) {
            return Some(true);
        }
        i += 1;
    }
    Some(false)
}

/// Vor dem ersten Wort des Teilsatzes steht eine Satzgrenze oder ein öffnendes Anführungszeichen (kein Komma, keine Apostroph-Elision,
/// kein schließendes Anführungszeichen): sonst ist der Teilsatz die Fortsetzung eines Satzes, dessen Subjekt davor steht.
fn satzgrenze_davor(ctx: &Ctx, w: &Wd) -> bool {
    let Some(before) = ctx.text.get(..w.start as usize) else {
        return false;
    };
    let t = before.trim_end();
    t.is_empty()
        || t.ends_with(['.', '!', '?', ':', ';', '„', '»', '–', '—', '"', '…'])
            && !t.ends_with("\"\"")
}

/// Ein folgender Teilsatz kann der Subjektsatz sein („Ihn freute, dass …“).
fn subjektsatz_follows(after: Option<&[Wd]>) -> bool {
    after.is_some_and(|ws| {
        ws.first()
            .is_some_and(|w| SUBJEKTSATZ.contains(&w.lower().as_ref()))
            || ws.iter().any(|w| w.text == "zu")
    })
}

// ---------------------------------------------------------------- KASUS-0040
fn subjekt_nominativ(ctx: &mut Ctx, ws: &[Wd], nach: Option<&[Wd]>, rede: bool) {
    let s0 = usize::from(ws.first().is_some_and(|w| {
        NEBENORDNEND.contains(&w.lower().as_ref()) && w.an.iter().any(|a| a.tag.starts_with("KON"))
    }));
    if ws.len() < s0 + 3 || after_komma(ctx, ws) || !without_lines(ctx, ws) {
        return;
    }
    let w0 = &ws[s0];
    if !word_ok(w0) || !satzgrenze_davor(ctx, &ws[0]) {
        return;
    }
    // (a) Akkusativ-/Dativpronomen der 1./2. Person unmittelbar vor dem Verb derselben Person: „Mich bin müde“ statt „Ich bin müde“.
    let pron = match w0.lower().as_ref() {
        "mich" | "mir" => Some((b'1', "ich")),
        "dich" | "dir" => Some((b'2', "du")),
        _ => None,
    };
    if let Some((person, target)) = pron {
        let verb = &ws[s0 + 1];
        if !finit(ws, s0 + 1) || verb.first_upper() {
            return;
        }
        let fin = fin_list(verb);
        // Alle finiten Lesarten gehören zur Person des Pronomens (oder sind ein Konjunktiv I der 3. Person: „bestätige“); Formen wie „war“,
        // „wurde“, „wäre“ (1. und 3. Person gleich) lassen die unpersönliche Konstruktion offen („Mir war übel“).
        let unambiguous = fin.iter().all(|a| {
            (person_is(a, person) && number_is(a, "SIN"))
                || crate::rules::tags::finite(&a.tag)
                    .is_some_and(|f| f.person == b'3' && f.tense == "KJ1")
        });
        if fin.is_empty()
            || !unambiguous
            || !fin
                .iter()
                .any(|a| person_is(a, person) && number_is(a, "SIN"))
        {
            return;
        }
        if ws.get(s0 + 2..).is_some_and(|r| {
            r.iter()
                .any(|x| matches!(x.lower().as_ref(), "ich" | "du" | "wir" | "ihr"))
        }) || subjektsatz_follows(nach)
            || (rede && rede_from(ctx, ws, s0, s0 + 2))
        {
            return;
        }
        let form = gross_like(w0.text, target);
        report_k(
            ctx,
            ID_KASUS_0040,
            w0.start,
            w0.end,
            vec![Replacement {
                value: form.clone(),
                safety: EditSafety::SingleToken,
            }],
            vec![
                ev("word", w0.text),
                ev("verb", verb.text),
                ev("expected", &form),
            ],
            900,
        );
        return;
    }
    // (b) Nominalgruppe ohne Nominativlesart direkt vor einem finiten Vollverb.
    let Some(n) = noun_phrase_at(ws, s0) else {
        return;
    };
    let ls = np::lesarten(ws, &n);
    if ls.is_empty()
        || ls
            .iter()
            .any(|l| l.kasus == Kasus::Nom || l.kasus == Kasus::Gen)
        || np::time_adverbial(ws, &n)
        || np::zeitangabe(ws, &n)
    {
        return;
    }
    let mut k = n.end;
    // Attribut „von“ + Dativgruppe („Dem Kollegen von der Spurensicherung telefoniert“).
    if ws.get(k).is_some_and(|w| w.lower() == "von") {
        match noun_phrase_at(ws, k + 1) {
            Some(m)
                if np::lesarten(ws, &m)
                    .iter()
                    .all(|l| matches!(l.kasus, Kasus::Dat | Kasus::Gen))
                    && !np::lesarten(ws, &m).is_empty() =>
            {
                k = m.end
            }
            _ => return,
        }
    }
    if !finit(ws, k) {
        return;
    }
    let verb = &ws[k];
    let fin = fin_list(verb);
    if verb.first_upper()
        || fin.is_empty()
        || !fin.iter().any(|a| person_is(a, b'3'))
        || fin
            .iter()
            .any(|a| a.tag.starts_with("VER:AUX") || a.tag.starts_with("VER:MOD"))
    {
        return;
    }
    let Some(lemma) = fin_lemma(verb) else { return };
    // Dativverben (hilft, folgt, dankt): „Den Mann hilft“ ist Subjekt- oder Dativfehler, die Lesart bleibt offen.
    if UNPERSOENLICH.contains(&lemma)
        || only_dativ_verb(lemma)
        || matches!(
            lemma,
            "sein" | "werden" | "bleiben" | "haben" | "scheinen" | "heißen"
        )
    {
        return;
    }
    // Das Verb schließt den Teilsatz ab („Dem Fürsten kam, als …“): das Subjekt kann nach dem Nebensatz folgen.
    if k + 1 >= ws.len()
        || nom_candidate_after(ws, k + 1) != Some(false)
        || subjektsatz_follows(nach)
        || (rede && rede_from(ctx, ws, s0, k + 1))
    {
        return;
    }
    // Zahl: die Nominativform muss zur Zahl des Verbs passen.
    let verb_num = np::verb_numerus(verb);
    let plural_ok = |pl: bool| verb_num.iter().any(|(p, v)| *p == 3 && *v == pl);
    let nom_ls: Vec<Lesart> = ls
        .iter()
        .filter(|l| plural_ok(l.plural))
        .map(|l| Lesart {
            kasus: l.kasus,
            plural: l.plural,
            genus: l.genus,
        })
        .collect();
    if nom_ls.is_empty() {
        return;
    }
    let replacement_forms = forms_for(ctx.lex, ctx.text, ws, &n, &nom_ls, "NOM");
    if replacement_forms.is_empty() {
        return;
    }
    let (first_text, last_word) = (&ws[n.start], &ws[n.end - 1]);
    let anchor_text = ctx
        .text
        .get(first_text.start as usize..last_word.end as usize)
        .unwrap_or("")
        .to_string();
    let repl = replacement_list(ws, &n, &replacement_forms);
    report_k(
        ctx,
        ID_KASUS_0040,
        first_text.start,
        last_word.end,
        repl,
        vec![
            ev("word", &anchor_text),
            ev("verb", verb.text),
            ev("expected", &replacement_forms[0]),
        ],
        880,
    );
}

// ---------------------------------------------------------------- KASUS-0041
fn genitivobjekt(ctx: &mut Ctx, ws: &[Wd], rede: bool) {
    if ws.len() < 3 || !without_lines(ctx, ws) {
        return;
    }
    for k in 1..ws.len() {
        if !finit(ws, k) {
            continue;
        }
        let verb = &ws[k];
        let Some(lemma) = fin_lemma(verb) else {
            continue;
        };
        let gen_pure = matches!(lemma, "gedenken" | "bedürfen");
        let akk_gen = matches!(lemma, "beschuldigen" | "bezichtigen" | "verdächtigen");
        if !gen_pure && !akk_gen {
            continue;
        }
        let mut j = k + 1;
        while ws.get(j).is_some_and(adverbial) {
            j += 1;
        }
        let Some(obj1) = noun_phrase_at(ws, j) else {
            continue;
        };
        let ls1 = np::lesarten(ws, &obj1);
        if ls1.is_empty() || !subjekt_before(ws, k, verb, &obj1) {
            continue;
        }
        let target_np;
        let target_ls;
        if gen_pure {
            // Eine Genitivlesart (der Opfer, des Mannes) ist korrekt.
            if ls1.iter().any(|l| l.kasus == Kasus::Gen) {
                continue;
            }
            target_np = obj1;
            target_ls = ls1;
        } else {
            // Akkusativ der Person, danach die Sache im Nominativ/Akkusativ statt Genitiv.
            if !ls1.iter().any(|l| l.kasus == Kasus::Akk) {
                continue;
            }
            let Some(obj2) = noun_phrase_at(ws, obj1.end) else {
                continue;
            };
            let ls2 = np::lesarten(ws, &obj2);
            if ls2.is_empty()
                || ls2
                    .iter()
                    .any(|l| l.kasus == Kasus::Gen || l.kasus == Kasus::Dat)
            {
                continue;
            }
            target_np = obj2;
            target_ls = ls2;
        }
        // Nach der Phrase kein weiteres Nomen oder Verb in derselben Nominalgruppe (noun_phrase_at ist maximal); Zeitangaben sind keine Objekte.
        if np::zeitangabe(ws, &target_np) || np::time_adverbial(ws, &target_np) {
            continue;
        }
        if rede && rede_from(ctx, ws, k, target_np.end) {
            continue;
        }
        let form_list = forms_for(ctx.lex, ctx.text, ws, &target_np, &target_ls, "GEN");
        if form_list.is_empty() {
            continue;
        }
        let (a, b) = (&ws[target_np.start], &ws[target_np.end - 1]);
        let anchor_text = ctx
            .text
            .get(a.start as usize..b.end as usize)
            .unwrap_or("")
            .to_string();
        let repl = replacement_list(ws, &target_np, &form_list);
        // Der Bestandsbefund KASUS-0017 (gedenken mit Dativ/Akkusativ, ohne Vorschlag) weicht diesem Befund mit Vorschlag.
        let old = rule_index(ID_KASUS_0017_OLD);
        let hatte_old = ctx
            .out
            .iter()
            .any(|f| Some(f.rule) == old && f.start < b.end && a.start < f.end);
        if hatte_old {
            ctx.out
                .retain(|f| !(Some(f.rule) == old && f.start < b.end && a.start < f.end));
        }
        report_silent(
            ctx,
            ID_KASUS_0041,
            a.start,
            b.end,
            repl,
            vec![
                ev("verb", lemma),
                ev("anchor", &anchor_text),
                ev("expected", &form_list[0]),
            ],
            if hatte_old { 900 } else { 880 },
        );
    }
    // Passiv von „überführen“, „beschuldigen“ …: Subjekt + werden + Sache (Nominativ/Akkusativform) + Partizip II.
    for p in 3..ws.len() {
        let part = &ws[p];
        if !word_ok(part)
            || !part.an.iter().any(|a| {
                a.tag.starts_with("VER:PA2")
                    && matches!(
                        &*a.lemma,
                        "überführen" | "beschuldigen" | "bezichtigen" | "verdächtigen"
                    )
            })
        {
            continue;
        }
        let Some(aux_idx) = (1..p).rev().find(|&i| {
            finit(ws, i)
                && ws[i]
                    .an
                    .iter()
                    .any(|a| &*a.lemma == "werden" && crate::rules::tags::finite(&a.tag).is_some())
        }) else {
            continue;
        };
        let Some(n) = (aux_idx + 1..p).find_map(|s| noun_phrase_at(ws, s).filter(|n| n.end == p))
        else {
            continue;
        };
        let ls = np::lesarten(ws, &n);
        if ls.is_empty()
            || ls
                .iter()
                .any(|l| l.kasus == Kasus::Gen || l.kasus == Kasus::Dat)
            || np::zeitangabe(ws, &n)
        {
            continue;
        }
        // Zwischen Hilfsverb und Sache nur Adverbien; vor dem Hilfsverb ein Subjekt im Nominativ.
        if !(aux_idx + 1..n.start).all(|i| adverb_word(&ws[i]))
            || !np::subjekt_before(ws, aux_idx, &np::verb_numerus(&ws[aux_idx]), &n)
        {
            continue;
        }
        if rede && rede_from(ctx, ws, aux_idx, p + 1) {
            continue;
        }
        let form_list = forms_for(ctx.lex, ctx.text, ws, &n, &ls, "GEN");
        if form_list.is_empty() {
            continue;
        }
        let (a, b) = (&ws[n.start], &ws[n.end - 1]);
        let anchor_text = ctx
            .text
            .get(a.start as usize..b.end as usize)
            .unwrap_or("")
            .to_string();
        let repl = replacement_list(ws, &n, &form_list);
        let lemma = part
            .an
            .iter()
            .find(|a| a.tag.starts_with("VER:PA2"))
            .map_or("", |a| &*a.lemma)
            .to_string();
        report_silent(
            ctx,
            ID_KASUS_0041,
            a.start,
            b.end,
            repl,
            vec![
                ev("verb", &lemma),
                ev("anchor", &anchor_text),
                ev("expected", &form_list[0]),
            ],
            880,
        );
    }
}

// ---------------------------------------------------------------- KASUS-0042
fn apposition(ctx: &mut Ctx, all_words: &[Wd]) {
    if all_words.len() < 5 {
        return;
    }
    let text = ctx.text;
    for i in 0..all_words.len().saturating_sub(4) {
        // Ein Kopf in einer Präpositionalgruppe (auf dem Kamin, ein letzter Rest) lässt die Anbindung der Apposition offen.
        if i > 0 && all_words[i - 1].an.iter().any(|a| a.tag.starts_with("PRP")) {
            continue;
        }
        // Kopf: Nominalgruppe mit eindeutigem Akkusativ oder Dativ oder „Herrn“ + Name.
        let (h_end, kasus): (usize, Option<Kasus>) = if let Some(h) = noun_phrase_at(all_words, i) {
            let ls_all = np::lesarten(all_words, &h);
            if ls_all.is_empty() {
                continue;
            }
            // Der Kopf hat die Zahl der Apposition (Akkusativ Singular und Dativ Plural der schwachen Nomen: den Boten).
            let a_plural = noun_phrase_at(all_words, h.end)
                .map(|a| np::lesarten(all_words, &a))
                .map(|l| l.iter().any(|x| x.kasus == Kasus::Nom && x.plural));
            let ls: Vec<Lesart> = ls_all
                .iter()
                .filter(|l| a_plural.is_none_or(|p| l.plural == p))
                .map(|l| Lesart {
                    kasus: l.kasus,
                    plural: l.plural,
                    genus: l.genus,
                })
                .collect();
            if ls.is_empty() {
                continue;
            }
            let k = ls[0].kasus;
            if !matches!(k, Kasus::Akk | Kasus::Dat) || ls.iter().any(|l| l.kasus != k) {
                continue;
            }
            (h.end, Some(k))
        } else if all_words[i].text == "Herrn"
            && all_words.get(i + 1).is_some_and(|n| n.first_upper())
        {
            // Kasus aus dem einzigen lexikalischen Verb des Satzes.
            let k = match only_verb(all_words) {
                Some((_, l)) if only_dativ_verb(l) => Some(Kasus::Dat),
                Some((_, l)) if AKK_PERSON.contains(&l) || only_akkusativ(l) => Some(Kasus::Akk),
                _ => None,
            };
            (i + 2, k)
        } else {
            continue;
        };
        let Some(kasus) = kasus else { continue };
        let (Some(last_head), Some(first_app)) = (all_words.get(h_end - 1), all_words.get(h_end))
        else {
            continue;
        };
        if !komma_between(text, last_head, first_app) {
            continue;
        }
        let Some(a) = noun_phrase_at(all_words, h_end) else {
            continue;
        };
        let la_all = np::lesarten(all_words, &a);
        // Genitiv Plural neben dem Nominativ Singular (der Besitzer) ist die Lesart des Kopfes im Plural, nicht der Apposition.
        let la: Vec<Lesart> = la_all
            .iter()
            .filter(|l| l.kasus == Kasus::Nom)
            .map(|l| Lesart {
                kasus: l.kasus,
                plural: l.plural,
                genus: l.genus,
            })
            .collect();
        if la.is_empty() {
            continue;
        }
        let nom_genus = la[0].genus;
        // Lesarten anderen Genus (die Leiter: Dativ/Genitiv Femininum neben dem Nominativ Maskulinum) betreffen eine andere Wortbedeutung.
        let la_all: Vec<&Lesart> = la_all
            .iter()
            .filter(|l| l.genus.is_none() || nom_genus.is_none() || l.genus == nom_genus)
            .collect();
        if la.is_empty()
            || la_all
                .iter()
                .any(|l| l.kasus != Kasus::Nom && !(l.kasus == Kasus::Gen && l.plural))
        {
            continue;
        }
        // Zweites Komma nach der Apposition (mit Attribut aus Präposition und Nominalgruppe oder Genitiv).
        let mut e = a.end;
        let mut found = false;
        while e < all_words.len() && e < a.end + 7 {
            if komma_between(text, &all_words[e - 1], &all_words[e]) {
                found = true;
                break;
            }
            let w = &all_words[e];
            let nominal = (w.first_upper() && w.an.is_empty())
                || word_ok(w)
                    && (w.number
                        || w.declared
                        || w.an.iter().any(|x| {
                            x.tag.starts_with("PRP")
                                || x.tag.starts_with("ZAL")
                                || x.tag.starts_with("SUB:")
                                || x.tag.starts_with("EIG:")
                                || x.tag.starts_with("ADJ:")
                                || x.tag.starts_with("ART:")
                                || x.tag.starts_with("PRO:POS")
                        }));
            if !nominal || w.an.iter().all(|x| x.tag.starts_with("VER:")) {
                break;
            }
            e += 1;
        }
        if !found {
            continue;
        }
        // Kein Zeilenumbruch, keine Rede-Ausnahme.
        if with_line_break(ctx, &all_words[i..e])
            || super::super::rede::phrase_exception_text(text, &all_words[i..e])
        {
            continue;
        }
        let target = if kasus == Kasus::Akk { "AKK" } else { "DAT" };
        let form_list = forms_for(ctx.lex, text, all_words, &a, &la, target);
        if form_list.is_empty() {
            continue;
        }
        let (x, y) = (&all_words[a.start], &all_words[a.end - 1]);
        let anchor_text = text
            .get(x.start as usize..y.end as usize)
            .unwrap_or("")
            .to_string();
        let repl = replacement_list(all_words, &a, &form_list);
        report_silent(
            ctx,
            ID_KASUS_0042,
            x.start,
            y.end,
            repl,
            vec![
                ev("anchor", &anchor_text),
                ev("expected", &form_list[0]),
                ev("kasus", target),
            ],
            880,
        );
    }
}

// ---------------------------------------------------------------- KASUS-0043
fn doppelobjekt(ctx: &mut Ctx, ws: &[Wd], rede: bool) {
    if ws.len() < 4 || !without_lines(ctx, ws) {
        return;
    }
    for k in 0..ws.len() {
        let verb = &ws[k];
        if !word_ok(verb)
            || !verb
                .an
                .iter()
                .any(|a| a.tag.starts_with("VER:") && DITRANS.contains(&&*a.lemma))
        {
            continue;
        }
        let imperativ =
            k == 0 && verb.first_upper() && verb.an.iter().any(|a| a.tag.starts_with("VER:IMP"));
        let fin_ok = finit(ws, k) && fin_lemma(verb).is_some_and(|l| DITRANS.contains(&l));
        if !imperativ && !fin_ok {
            continue;
        }
        let mut j = k + 1;
        while ws.get(j).is_some_and(adverbial) {
            j += 1;
        }
        let Some(o1) = noun_phrase_at(ws, j) else {
            continue;
        };
        let l1 = np::lesarten(ws, &o1);
        if l1.is_empty()
            || !l1.iter().any(|l| l.kasus == Kasus::Akk)
            || l1
                .iter()
                .any(|l| l.kasus == Kasus::Dat || l.kasus == Kasus::Gen)
        {
            continue;
        }
        if !imperativ && !subjekt_before(ws, k, verb, &o1) {
            continue;
        }
        let Some(o2) = noun_phrase_at(ws, o1.end) else {
            continue;
        };
        let l2 = np::lesarten(ws, &o2);
        if l2.is_empty()
            || !l2.iter().any(|l| l.kasus == Kasus::Akk)
            || np::zeitangabe(ws, &o2)
            || np::time_adverbial(ws, &o2)
        {
            continue;
        }
        // Richtungsangabe („den Hund die Treppe hinauf“) ist kein zweites Objekt.
        if ws.get(o2.end).is_some_and(|w| {
            w.lower().starts_with("hin")
                || w.lower().starts_with("her")
                || matches!(
                    w.lower().as_ref(),
                    "entlang" | "vorbei" | "zurück" | "voran"
                )
        }) {
            continue;
        }
        if rede && rede_from(ctx, ws, k, o2.end) {
            continue;
        }
        let only_akk: Vec<Lesart> = l1
            .iter()
            .filter(|l| l.kasus == Kasus::Akk)
            .map(|l| Lesart {
                kasus: l.kasus,
                plural: l.plural,
                genus: l.genus,
            })
            .collect();
        let form_list = forms_for(ctx.lex, ctx.text, ws, &o1, &only_akk, "DAT");
        if form_list.is_empty() {
            continue;
        }
        let (a, b) = (&ws[o1.start], &ws[o1.end - 1]);
        let anchor_text = ctx
            .text
            .get(a.start as usize..b.end as usize)
            .unwrap_or("")
            .to_string();
        let repl = replacement_list(ws, &o1, &form_list);
        report_silent(
            ctx,
            ID_KASUS_0043,
            a.start,
            b.end,
            repl,
            vec![
                ev("verb", verb.text),
                ev("anchor", &anchor_text),
                ev("expected", &form_list[0]),
            ],
            880,
        );
    }
}

// ---------------------------------------------------------------- KASUS-0044
/// Lesarten einer Phrase, die Nominativ (oder Genitiv Plural) sind: der Nominativ ist die Lesart, die nicht als Akkusativ gilt.
fn only_nominativ_form(ls: &[Lesart]) -> Option<Vec<Lesart>> {
    if ls.is_empty()
        || ls
            .iter()
            .any(|l| l.kasus == Kasus::Akk || l.kasus == Kasus::Dat)
        || ls.iter().any(|l| l.kasus == Kasus::Gen && !l.plural)
    {
        return None;
    }
    let nom: Vec<Lesart> = ls
        .iter()
        .filter(|l| l.kasus == Kasus::Nom)
        .map(|l| Lesart {
            kasus: l.kasus,
            plural: l.plural,
            genus: l.genus,
        })
        .collect();
    if nom.is_empty() {
        None
    } else {
        Some(nom)
    }
}

/// Transitives Verb für Objekt-im-Nominativ-Fälle: Akkusativrahmen laut Valenzliste, oder dem Valenzteil unbekannt; nie Kopula- oder Prädikativverben.
fn transitiv_or_unknown(lemma: &str) -> bool {
    if matches!(
        lemma,
        "sein" | "werden" | "bleiben" | "heißen" | "scheinen" | "gelten" | "haben" | "dünken"
    ) {
        return false;
    }
    only_akkusativ(lemma)
        || valenz::VERBEN
            .binary_search_by(|e| e.lemma.cmp(lemma))
            .ok()
            .and_then(|i| valenz::VERBEN.get(i))
            .is_none_or(|e| {
                valenz::frame_contains(e.rahmen, "akk") && !valenz::frame_contains(e.rahmen, "präd")
            })
}

fn lemma_pa2<'a>(w: &'a Wd) -> Option<&'a str> {
    w.an.iter()
        .find(|a| a.tag.starts_with("VER:PA2"))
        .map(|a| &*a.lemma)
}

/// Das Lemma regiert eine Infinitivgruppe mit „zu“ (Valenzliste: Rahmen „zu-inf“, ergänzt um die Verben der Aufforderung und des Vorhabens).
fn governed_zu_infinitiv(lemma: &str) -> bool {
    matches!(
        lemma,
        "bitten"
            | "versprechen"
            | "hoffen"
            | "versuchen"
            | "beschließen"
            | "vergessen"
            | "wagen"
            | "planen"
            | "erlauben"
            | "verbieten"
            | "raten"
            | "empfehlen"
            | "beginnen"
            | "anfangen"
            | "aufhören"
            | "drohen"
            | "bemühen"
            | "weigern"
            | "entscheiden"
            | "wünschen"
            | "fordern"
    ) || valenz::VERBEN
        .binary_search_by(|e| e.lemma.cmp(lemma))
        .ok()
        .and_then(|i| valenz::VERBEN.get(i))
        .is_some_and(|e| valenz::frame_contains(e.rahmen, "zu-inf"))
}

fn nominativ_objekt(ctx: &mut Ctx, ws: &[Wd], ti: usize, vor: Option<&[Wd]>, rede: bool) {
    if ws.len() < 3 || !without_lines(ctx, ws) {
        return;
    }
    // (a) Perfekt: haben + Objekt in Nominativform + Partizip II eines Akkusativverbs.
    for k in 1..ws.len() {
        if !finit(ws, k) || fin_lemma(&ws[k]) != Some("haben") {
            continue;
        }
        let mut j = k + 1;
        while ws.get(j).is_some_and(adverbial) {
            j += 1;
        }
        let Some(o) = noun_phrase_at(ws, j) else {
            continue;
        };
        let Some(nom) = only_nominativ_form(&np::lesarten(ws, &o)) else {
            continue;
        };
        let Some(part) = ws.last().filter(|_| ws.len() > o.end) else {
            continue;
        };
        let Some(lemma) = lemma_pa2(part) else {
            continue;
        };
        // Zwischen Objekt und Partizip nur Adverbien und Präpositionalgruppen.
        if !(o.end..ws.len() - 1).all(|i| {
            adverbial(&ws[i])
                || np::in_pp(ws, i)
                || ws[i].an.iter().any(|x| x.tag.starts_with("PRP"))
        }) {
            continue;
        }
        if !transitiv_or_unknown(lemma)
            || !unambiguous_subjekt_before(ws, k)
            || (rede && rede_from(ctx, ws, k, ws.len()))
        {
            continue;
        }
        report_nom_obj(ctx, ws, &o, &nom, lemma);
    }
    // (b) Infinitivgruppe: Nominativ-Objekt, Angaben, „zu“ + Infinitiv eines Akkusativverbs, kein finites Verb.
    if ti > 0
        && after_komma(ctx, ws)
        && vor.is_some_and(|v| {
            v.iter()
                .any(|w| w.any_finite() && fin_lemma(w).is_some_and(governed_zu_infinitiv))
        })
    {
        let Some(o) = noun_phrase_at(ws, 0) else {
            return;
        };
        let Some(nom) = only_nominativ_form(&np::lesarten(ws, &o)) else {
            return;
        };
        let last_index = ws.len() - 1;
        if last_index < o.end + 1
            || ws[last_index - 1].text != "zu"
            || ws.iter().any(|w| clearly_finite(w))
        {
            return;
        }
        let inf = &ws[last_index];
        let Some(a) = inf.an.iter().find(|a| a.tag.starts_with("VER:INF")) else {
            return;
        };
        if !transitiv_or_unknown(&a.lemma)
            || inf
                .an
                .iter()
                .any(|x| crate::rules::tags::clearly_cat(&x.tag))
        {
            return;
        }
        // Zwischen Objekt und „zu“ nur Adverbien oder Präpositionalgruppen.
        if !(o.end..last_index - 1).all(|i| {
            adverb_word(&ws[i])
                || np::in_pp(ws, i)
                || ws[i].an.iter().any(|x| x.tag.starts_with("PRP"))
        }) {
            return;
        }
        if rede && rede_from(ctx, ws, 0, ws.len()) {
            return;
        }
        let lemma = a.lemma.to_string();
        report_nom_obj(ctx, ws, &o, &nom, &lemma);
    }
}

fn report_nom_obj(ctx: &mut Ctx, ws: &[Wd], o: &Np, nom: &[Lesart], lemma: &str) {
    let form_list = forms_for(ctx.lex, ctx.text, ws, o, nom, "AKK");
    if form_list.is_empty() {
        return;
    }
    let (a, b) = (&ws[o.start], &ws[o.end - 1]);
    let anchor_text = ctx
        .text
        .get(a.start as usize..b.end as usize)
        .unwrap_or("")
        .to_string();
    let repl = replacement_list(ws, o, &form_list);
    report_silent(
        ctx,
        ID_KASUS_0044,
        a.start,
        b.end,
        repl,
        vec![
            ev("verb", lemma),
            ev("anchor", &anchor_text),
            ev("expected", &form_list[0]),
        ],
        880,
    );
}

// ---------------------------------------------------------------- KASUS-0045
fn only_dat_sg(w: &Wd) -> bool {
    !w.an.is_empty()
        && w.an
            .iter()
            .filter(|a| {
                a.tag.starts_with("ART:")
                    || a.tag.starts_with("PRO:POS")
                    || a.tag.starts_with("PRO:DEM")
                    || a.tag.starts_with("PRO:IND")
            })
            .all(|a| a.tag.contains(":DAT:") && a.tag.contains(":SIN"))
        && w.an.iter().any(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS")
                || a.tag.starts_with("PRO:DEM")
                || a.tag.starts_with("PRO:IND")
        })
}

fn mass(ctx: &mut Ctx, ws: &[Wd], rede: bool) {
    let lex = ctx.lex;
    if ws.len() < 3 {
        return;
    }
    for i in 0..ws.len() {
        let w = &ws[i];
        if !word_ok(w) {
            continue;
        }
        // (a) Dativ-Maßangabe + Adjektiv in reiner Nominativ-/Akkusativform + Stoffnomen im Dativ.
        if only_dat_sg(w) && ws.get(i + 3).is_some() {
            let (m, adj, stoff) = (&ws[i + 1], &ws[i + 2], &ws[i + 3]);
            if word_ok(m)
                && MASS.contains(&m.lower().as_ref())
                && word_ok(adj)
                && word_ok(stoff)
                && !adj.first_upper()
                && stoff.first_upper()
            {
                let adj_ok = adj.an.iter().all(|a| a.tag.starts_with("ADJ:")) && !adj.an.is_empty();
                let nom_akk_only = adj_ok
                    && adj.an.iter().all(|a| {
                        (a.tag.contains(":NOM:") || a.tag.contains(":AKK:"))
                            && !a.tag.contains(":DAT:")
                            && !a.tag.contains(":GEN:")
                            && a.tag.contains(":SIN:")
                            && a.tag.contains(":NEU")
                    });
                let stoff_neu_dat = stoff
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB:DAT:SIN:NEU"))
                    && !stoff.an.iter().any(|a| {
                        a.tag.starts_with("SUB:")
                            && (a.tag.contains(":MAS") || a.tag.contains(":FEM"))
                    });
                let afterwards_free = ws.get(i + 4).is_none_or(|n| {
                    !n.first_upper() || n.an.iter().any(|a| a.tag.starts_with("VER:"))
                });
                if nom_akk_only
                    && stoff_neu_dat
                    && afterwards_free
                    && !(rede && rede_from(ctx, ws, i, i + 4))
                {
                    let mut form_list: Vec<String> = Vec::new();
                    for a in adj.an.iter().filter(|a| a.tag.starts_with("ADJ:")) {
                        for f in lex.synthesize(&a.lemma, "ADJ:DAT:SIN:NEU:GRU:SOL") {
                            if !form_list.contains(&f) {
                                form_list.push(f);
                            }
                        }
                    }
                    if form_list.len() == 1 {
                        let form = form_list.remove(0);
                        report_k(
                            ctx,
                            ID_KASUS_0045,
                            adj.start,
                            adj.end,
                            vec![Replacement {
                                value: form.clone(),
                                safety: EditSafety::SingleToken,
                            }],
                            vec![
                                ev("anchor", adj.text),
                                ev("expected", &form),
                                ev("structure", "mass-adjektiv"),
                            ],
                            880,
                        );
                    }
                }
            }
        }
        // (b) Plural-s nach Zahl bei Euro und Cent (Hinweis).
        if matches!(w.text, "Euros" | "Cents") && i > 0 {
            let v = &ws[i - 1];
            let zahlwort = NUMBER.contains(&v.lower().as_ref())
                || v.lower().ends_with("illionen")
                || v.lower().ends_with("illiarden")
                || (v.number && v.text.parse::<u64>().is_ok_and(|n| n >= 2));
            if zahlwort && !(rede && rede_from(ctx, ws, i - 1, i + 1)) {
                let form = if w.text == "Euros" { "Euro" } else { "Cent" };
                report_hint(
                    ctx,
                    ID_KASUS_0045,
                    w.start,
                    w.end,
                    vec![Replacement {
                        value: form.to_string(),
                        safety: EditSafety::SingleToken,
                    }],
                    vec![
                        ev("anchor", w.text),
                        ev("expected", form),
                        ev("structure", "einheit-plural"),
                    ],
                );
            }
        }
        // (c) Zahl + unveränderliche Maßeinheit + Substanz im Dativ Plural, ohne Dativ-Umfeld.
        if i + 2 < ws.len()
            && (NUMBER.contains(&w.lower().as_ref())
                || (w.number && w.text.parse::<u64>().is_ok_and(|n| n >= 2)))
        {
            let (unit, stoff) = (&ws[i + 1], &ws[i + 2]);
            if word_ok(unit)
                && UNIT.contains(&unit.lower().as_ref())
                && word_ok(stoff)
                && stoff.first_upper()
            {
                let subs: Vec<&crate::rules::words::An> = stoff
                    .an
                    .iter()
                    .filter(|a| a.tag.starts_with("SUB:"))
                    .collect();
                let only_dat_pl = subs
                    .iter()
                    .any(|a| a.tag.contains(":DAT:") && a.tag.contains(":PLU"))
                    && !subs.iter().any(|a| {
                        a.tag.contains(":PLU")
                            && (a.tag.contains(":NOM:") || a.tag.contains(":AKK:"))
                    });
                let dativ_surroundings = i > 0
                    && ws[i - 1].an.iter().any(|a| {
                        a.tag.starts_with("PRP")
                            || (a.tag.starts_with("VER:") && only_dativ_verb(&a.lemma))
                    });
                if only_dat_pl && !dativ_surroundings && !(rede && rede_from(ctx, ws, i, i + 3)) {
                    let mut form_list: Vec<String> = Vec::new();
                    for a in subs
                        .iter()
                        .filter(|a| a.tag.contains(":DAT:") && a.tag.contains(":PLU"))
                    {
                        let target = a.tag.replacen(":DAT:", ":NOM:", 1);
                        for f in lex.synthesize(&a.lemma, &target) {
                            if !form_list.contains(&f) && f != stoff.text {
                                form_list.push(f);
                            }
                        }
                    }
                    if form_list.len() == 1 {
                        let form = form_list.remove(0);
                        report_k(
                            ctx,
                            ID_KASUS_0045,
                            stoff.start,
                            stoff.end,
                            vec![Replacement {
                                value: form.clone(),
                                safety: EditSafety::SingleToken,
                            }],
                            vec![
                                ev("anchor", stoff.text),
                                ev("expected", &form),
                                ev("structure", "einheit-dativ"),
                            ],
                            880,
                        );
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- KONGRUENZ-0038 bis 0040
fn subjekt_verb(ctx: &mut Ctx, ws: &[Wd], rede: bool) {
    if ws.len() < 4 || after_komma(ctx, ws) || !without_lines(ctx, ws) {
        return;
    }
    let s0 = usize::from(ws.first().is_some_and(|w| {
        NEBENORDNEND.contains(&w.lower().as_ref()) && w.an.iter().any(|a| a.tag.starts_with("KON"))
    }));
    if ws
        .first()
        .is_some_and(|w| w.an.iter().any(|a| &*a.tag == "KON:UNT"))
    {
        nebensatz_pronomen(ctx, ws, rede);
        return;
    }
    let Some((e1, sg1, pl1)) = nominative_phrase(ws, s0) else {
        return;
    };
    // (1) pluralisches Subjekt + Attribut + Verb nur im Singular.
    if pl1 && !sg1 {
        if let Some(e) = attribute_end(ws, e1) {
            if ws.get(e).is_some() && !(rede && rede_from(ctx, ws, s0, e + 1)) {
                let subj = Subjekt {
                    ende: e,
                    person: b'3',
                    zahl: "PLU",
                };
                check_verb_id(
                    ctx,
                    ws,
                    e,
                    s0,
                    &subj,
                    "attribut",
                    ID_KONGRUENZ_0038,
                    880,
                    &[],
                );
            }
        }
        return;
    }
    // (2) Koordination zweier Singular-Nominalgruppen mit „und“.
    if sg1 && !pl1 && ws.get(e1).is_some_and(|u| u.text == "und") {
        let det = ws[s0].lower();
        if det.starts_with("jed")
            || det.starts_with("kein")
            || det.starts_with("manch")
            || s0 > 0 && ws[s0 - 1].lower() == "sowohl"
        {
            return;
        }
        let Some((e2, sg2, pl2)) = nominative_phrase(ws, e1 + 1) else {
            return;
        };
        if !sg2 || pl2 || ws.get(e2).is_none() {
            return;
        }
        let det2 = ws[e1 + 1].lower();
        if det2.starts_with("jed") || det2.starts_with("kein") || det2.starts_with("manch") {
            return;
        }
        if rede && rede_from(ctx, ws, s0, e2 + 1) {
            return;
        }
        let subj = Subjekt {
            ende: e2,
            person: b'3',
            zahl: "PLU",
        };
        check_verb_id(
            ctx,
            ws,
            e2,
            s0,
            &subj,
            "koordination",
            ID_KONGRUENZ_0039,
            880,
            &[],
        );
    }
}

/// Nebensatz mit „ich“ oder „du“ als Subjekt und dem finiten Verb am Ende in anderer Person.
fn nebensatz_pronomen(ctx: &mut Ctx, ws: &[Wd], rede: bool) {
    let Some(sub) = ws.first() else { return };
    if !SUBJUNKTIONEN.contains(&sub.lower().as_ref()) || ws.len() < 4 {
        return;
    }
    let pron = &ws[1];
    let (person, p) = match pron.lower().as_ref() {
        "ich" if word_ok(pron) => (b'1', "1"),
        "du" if word_ok(pron) => (b'2', "2"),
        _ => return,
    };
    let l = ws.len() - 1;
    let verb = &ws[l];
    if !verb_word(verb) || verb.first_upper() || verb.elided || !clearly_finite(verb) {
        return;
    }
    if (2..l).any(|i| {
        ws[i].lower() == "und"
            || ws[i].lower() == "oder"
            || ws[i].lower() == "sowie"
            || ws[i].lower() == "du"
            || ws[i].lower() == "ich"
            || ws[i].lower() == "sie"
            || ws[i].lower() == "er"
            || clearly_finite(&ws[i])
    }) {
        return;
    }
    let fin: Vec<&crate::rules::words::An> = fin_list(verb)
        .into_iter()
        .filter(|a| !a.lemma.contains(' '))
        .collect();
    if fin.is_empty()
        || fin
            .iter()
            .any(|a| person_is(a, person) && number_is(a, "SIN"))
    {
        return;
    }
    // Das Verb schließt den Teilsatz ab (Satzzeichen oder Ende).
    if !ctx.text.get(verb.end as usize..).is_some_and(|r| {
        r.is_empty()
            || r.trim_start()
                .starts_with(['.', '!', '?', ',', ';', ':', '"', '“', '”', '’', '‘', ')'])
    }) {
        return;
    }
    // Archaische Endung -et außerhalb von Dental- und Nasalstämmen.
    if let Some(verb_stem) = verb.lower().strip_suffix("et") {
        let last_index = verb_stem.chars().last();
        let penultimate = verb_stem.chars().rev().nth(1);
        let dental = matches!(last_index, Some('d') | Some('t'))
            || (matches!(last_index, Some('m') | Some('n'))
                && penultimate.is_some_and(|c| !"aeiouäöüy".contains(c)));
        if !dental {
            return;
        }
    }
    if rede && rede_from(ctx, ws, 0, ws.len()) {
        return;
    }
    let fix = inflect(ctx.lex, &fin, p, "SIN", preferred_tense(&fin));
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
    report_silent(
        ctx,
        ID_KONGRUENZ_0040,
        verb.start,
        verb.end,
        repl,
        vec![
            ev("subject", pron.text),
            ev("verb", verb.text),
            ev("expected", &fix[0]),
            ev("conjunction", sub.text),
        ],
        900,
    );
}

/// Prüft einen Satz mit den Regeln des Pakets P4 KASUS.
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
    // Apposition: über den ganzen Satz (das Komma trennt Teilsätze). Rede-Ausnahmen sind in der Regel geprüft.
    apposition(ctx, &sicht.worte);
    for (ti, part_item) in sicht.parts.iter().enumerate() {
        let ws = sicht.word_range(part_item);
        if ws.is_empty() {
            continue;
        }
        let nach = sicht.parts.get(ti + 1).map(|t| sicht.word_range(t));
        let rede = part_item.rede;
        subjekt_nominativ(ctx, ws, nach, rede);
        genitivobjekt(ctx, ws, rede);
        doppelobjekt(ctx, ws, rede);
        let vor = ti
            .checked_sub(1)
            .and_then(|v| sicht.parts.get(v))
            .map(|t| sicht.word_range(t));
        nominativ_objekt(ctx, ws, ti, vor, rede);
        mass(ctx, ws, rede);
        subjekt_verb(ctx, ws, rede);
    }
}
