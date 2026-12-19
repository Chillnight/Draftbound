// W7-GrammatikEngine Paket 18 Teil B (Kommas, Lernerkorpora), vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36); die Wortlisten und
// Teilsatzhilfen der D1-Regeln (lists.rs, clause.rs) sind Vorlage, nicht Quelle von Befunden.
// OG-DE-KOMMA-0040 (RW 2024 § 73 E1): Komma fehlt vor einer eindeutig unterordnenden Konjunktion (dass, weil, obwohl, nachdem, bevor, falls,
//   sobald, solange, sofern, obgleich, obschon, wenngleich, sodass; mit weniger Gewicht wenn, ob, indem, ehe), ohne Nachweis der Verbletztstellung:
//   diese Wörter leiten immer einen Nebensatz ein, auch wenn das Verb im Lernertext falsch steht („weil ich habe …“). Ausgenommen sind
//   Fokuswörter und Koordinationen davor (nur weil, und dass), feste Verbindungen (egal ob, kaum dass), offene Nebensätze und „als ob“,
//   dort steht das Komma vor „als“. F12: also the unreal comparison („Er tat als wäre nichts geschehen“), in speech too (unreal_comparison.rs).
// OG-DE-KOMMA-0041 (RW 2024 § 73 E1): Komma fehlt vor bis, während, seit, da, wie, als mit Nebensatz. Diese Wörter sind auch Präposition,
//   Adverb oder Vergleichspartikel; der Befund verlangt deshalb ein Subjekt (Personalpronomen oder Artikel) direkt nach dem Wort, ein klar
//   finites Verb als letztes Wort des Teilsatzes und kein weiteres Finitum dazwischen.
// OG-DE-KOMMA-0042 (RW 2024 § 73 E1): Komma fehlt vor der Infinitivgruppe mit um, ohne, (an)statt (und direkt „außer“, „als“) + zu-Infinitiv
//   in der Mitte des Satzes („Er arbeitet viel um Geld zu verdienen“). Die Einleitung muss nach den Bedingungen von D1 (infinitive_introducer_at,
//   clean_infinitive_group) eine Infinitivgruppe einleiten; Zeit- und Maßangaben, Präpositionalobjekte („um den Tanz bitten“) und Gruppen mit
//   finitem Verb bleiben außen vor.
// OG-DE-KOMMA-0043 (RW 2024 § 71): Komma fehlt vor „sondern“ (immer Konjunktion), vor „aber“ zwischen zwei prädikativen Adjektiven („teuer aber
//   gut“) und vor „doch“/„jedoch“, wenn es einen Hauptsatz einleitet. F12: the members of a pair are read in aber_pair.rs (no adverbial of the
//   sentence; also two attributes of one noun, „ein kleines aber feines Haus“).
// Alle Befunde: Ersatz „Anker,“ hinter dem Wort vor der Konjunktion (MinimalInsert). Keine Befunde in direkter Rede. Komplexität je Teilsatz O(w^2) mit
// kleinen Konstanten (die Hilfen laufen nur an den wenigen Konjunktionsstellen).
use super::aber_pair::{attributive_pair, predicate_member, Member};
use super::unreal_comparison::missing_comma;
use super::{finding_word, finding_word_kind, lowercase, Part};
use crate::contract::Kind;
use crate::rules::clause::{
    clause_opens_with_subject, clean_infinitive_group, clearly_finite, is_time_or_measure,
    parallel_contrast, starts_main_clause_clear, zu_infinitive_end,
};
use crate::rules::lists;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

pub const ID_0040: &str = "OG-DE-KOMMA-0040";
pub const ID_0041: &str = "OG-DE-KOMMA-0041";
pub const ID_0042: &str = "OG-DE-KOMMA-0042";
pub const ID_0043: &str = "OG-DE-KOMMA-0043";
pub const ID_0044: &str = "OG-DE-KOMMA-0044";
pub const ID_0045: &str = "OG-DE-KOMMA-0045";
pub const ID_KONTEXT_0047: &str = "OG-DE-KONTEXT-0047";
pub const ID_KONTEXT_0048: &str = "OG-DE-KONTEXT-0048";
pub const ID_ZEICHEN_0039: &str = "OG-DE-ZEICHEN-0039";

/// Sicherheit (Tausendstel): 900 = Certain, 850 = Likely (wahrscheinlicher Fehler).
const KONF_SICHER: u16 = 900;
const KONF_WAHRSCHEINLICH: u16 = 850;

/// Konjunktionen, die immer einen Nebensatz einleiten (Lesart KON:UNT, keine Präposition oder Partikel).
fn unambiguous_certain(lx: &str) -> bool {
    matches!(
        lx,
        "bevor"
            | "dass"
            | "daß"
            | "falls"
            | "nachdem"
            | "obgleich"
            | "obschon"
            | "obwohl"
            | "sobald"
            | "sodass"
            | "sofern"
            | "solange"
            | "weil"
            | "wenngleich"
    )
}
/// Konjunktionen mit leicht geringerem Gewicht (Nebenlesarten in Wendungen: „wie wenn“, „als ob“, „indem“ als Zusammenschreibung).
fn unambiguous_likely(lx: &str) -> bool {
    matches!(lx, "wenn" | "ob" | "indem" | "ehe")
}

/// Feste Wendungen mit Vorwort, vor denen das Komma entfällt oder vor dem Vorwort steht („egal ob“, „immer wenn“, „kaum dass“).
fn fixed(pl: &str, lx: &str) -> bool {
    match pl {
        "egal" => matches!(lx, "ob" | "wann" | "wie" | "wo" | "wer" | "was"),
        "immer" | "jedes" | "jedesmal" | "jederzeit" | "stets" | "jeweils" | "sooft" => {
            matches!(lx, "wenn" | "wann" | "wie" | "wo" | "wer" | "was")
        }
        "kaum" | "auf" | "o" | "ach" => matches!(lx, "dass" | "daß"),
        "sei" | "wäre" => true,
        _ => false,
    }
}

/// Offener Nebensatz vor words[i]: ein Unterordner steht im Teilsatz davor, und dazwischen liegt kein klar finites Verb („dass wenn er kommt“).
fn offener_nebensatz(w: &[Wd], i: usize) -> bool {
    w[..i].iter().enumerate().any(|(k, x)| {
        let form = lowercase(x.text).replace('ß', "ss");
        x.has_tag(|t| t.starts_with("KON:UNT"))
            && (lists::has(lists::SAFE_SUBJUNCTIONS, &form)
                || lists::has(lists::GUARDED_SUBJUNCTIONS, &form)
                || lists::has(lists::LEADING_SUBJUNCTIONS, &form))
            && !w[k + 1..i].iter().any(clearly_finite)
    })
}

/// Das Wort vor der Konjunktion darf keinen Komma-Anker bilden: Koordinator, Fokuswort, Präposition, Konjunktion, Artikel, Fragewort.
fn anker_unbrauchbar(p: &Wd) -> bool {
    if p.declared || p.truncated {
        return true;
    }
    let pl = lowercase(p.text);
    if lists::has(lists::NO_COMMA_BEFORE_SUBJUNCTION, &pl) || lists::has(lists::INTERROGATIVES, &pl)
    {
        return true;
    }
    // Reine Funktionswörter (nur Präposition oder Konjunktion) bilden keinen Anker; Wörter mit weiterer Lesart („laut“, „bis“) schon.
    if !p.an.is_empty()
        && p.an
            .iter()
            .all(|a| tags::any_prefix(&a.tag, &["PRP", "KON"]))
    {
        return true;
    }
    // Einleitende Zusätze und Interjektionen („nämlich daß“, „ja daß“, „O wenn“): das Komma steht davor oder gar nicht.
    if matches!(
        &*pl,
        "ebenfalls"
            | "ebenso"
            | "außerdem"
            | "zudem"
            | "ferner"
            | "nämlich"
            | "ja"
            | "namentlich"
            | "zwar"
            | "freilich"
            | "nun"
            | "o"
            | "ach"
            | "oh"
            | "na"
            | "nein"
            | "wohl"
            | "zumal"
            | "und zwar"
    ) {
        return true;
    }
    // Ein Artikel ist nie das Ende einer Satzaussage; ein Zeitadverb wie „kurz“, „bald“ gehört zur Konjunktion.
    p.an.iter().all(|a| a.tag.starts_with("ART")) || lists::has(lists::TIME_ADVERBS, &pl)
}

/// Zwei Wörter vor der Konjunktion bilden eine feste Einleitung („vor allem“, „nicht zuletzt“, „zum Beispiel“).
fn zweiwort_einleiter(w: &[Wd], i: usize) -> bool {
    i >= 2
        && lists::has(
            lists::TWO_WORD_INTRODUCERS,
            &format!("{} {}", lowercase(w[i - 2].text), lowercase(w[i - 1].text)),
        )
}

/// Prüft die Teilsätze eines Satzes. O(w) Konjunktionsstellen je Teilsatz.
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    anrede_line(ctx, parts);
    for (ci, part) in parts.iter().enumerate() {
        das_that(ctx, parts, ci);
        seid_wider(ctx, part);
        if part.words.len() < 2 {
            continue;
        }
        // In wörtlicher Rede gilt nur das Adjektiv-/Adverbpaar mit "aber" und "sondern" (Pflichtkomma auch in der Rede, § 79 E1).
        if part.rede {
            let w = part.words;
            for i in 1..w.len() {
                let lx = lowercase(w[i].text);
                if !w[i].declared && !w[i].first_upper() && matches!(&*lx, "aber" | "sondern") {
                    aber_sondern_doch(ctx, w, i, &lx, ci == 0);
                }
            }
            unreal_comparison(ctx, w);
            continue;
        }
        let w = part.words;
        for i in 1..w.len() {
            let x = &w[i];
            if x.declared || x.truncated || x.first_upper() || x.number {
                continue;
            }
            let lx = lowercase(x.text);
            if matches!(&*lx, "du" | "er" | "wir" | "man" | "ich") {
                asyndetisch(ctx, w, i, &lx);
                continue;
            }
            match &*lx {
                "sondern" | "aber" | "jedoch" | "doch" => {
                    aber_sondern_doch(ctx, w, i, &lx, ci == 0)
                }
                "um" | "ohne" | "statt" | "anstatt" | "außer" | "als" => {
                    infinitivgruppe(ctx, w, i, &lx);
                    if &*lx == "als" {
                        zweitlesart(ctx, w, i, &lx);
                    }
                }
                "bis" | "während" | "seit" | "da" | "wie" | "wo" | "was" | "damit" => {
                    zweitlesart(ctx, w, i, &lx)
                }
                _ => {
                    if unambiguous_certain(&lx) || unambiguous_likely(&lx) {
                        unambiguous(ctx, w, i, &lx);
                    }
                }
            }
        }
        unreal_comparison(ctx, w);
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0040

/// F12 (rule version 2): „Er tat als wäre nichts geschehen“, „„Es klingt als wenn es regnet““. Runs behind the other readers of the part; a place
/// that has a comma finding keeps it (finding_word). Only blanks may stand between the two words: a quotation mark moves the comma.
fn unreal_comparison(ctx: &mut Ctx, w: &[Wd]) {
    for i in 1..w.len() {
        let Some(place) = missing_comma(w, i) else {
            continue;
        };
        let anchor = &w[place.anchor];
        let only_blanks = ctx
            .text
            .get(anchor.end as usize..w[i].start as usize)
            .is_some_and(|gap| gap.trim().is_empty());
        if !only_blanks {
            continue;
        }
        let evidence = vec![
            ev("anchor", anchor.text),
            ev("conjunction", &place.conjunction),
            ev("expected", "comma"),
            ev("structure", place.structure),
        ];
        finding_word(ctx, ID_0040, anchor, KONF_WAHRSCHEINLICH, evidence);
    }
}

fn unambiguous(ctx: &mut Ctx, w: &[Wd], i: usize, lx: &str) {
    let x = &w[i];
    if !x.has_tag(|t| t.starts_with("KON:UNT")) || i + 1 >= w.len() {
        return;
    }
    // Zwei Subjunktionen verbunden („obwohl oder weil“): die Stelle bleibt der Prüfung des Gesamtsatzes überlassen (unklar), nur Komma vor der ersten wäre sicher.
    if w.get(i + 1).is_some_and(|n| {
        matches!(
            &*lowercase(n.text),
            "oder" | "und" | "bzw" | "beziehungsweise" | "sowie" | "aber"
        )
    }) {
        return;
    }
    let p = &w[i - 1];
    let pl = lowercase(p.text);
    // „als ob“, „als wenn“, „wie wenn“: das Komma steht vor „als“/„wie“.
    let (anker, struktur): (&Wd, &str) =
        if matches!(&*pl, "als" | "wie") && matches!(lx, "ob" | "wenn" | "dass" | "daß") {
            if i < 2 || anker_unbrauchbar(&w[i - 2]) {
                return;
            }
            (&w[i - 2], "als-ob")
        } else {
            if anker_unbrauchbar(p)
                || fixed(&pl, lx)
                || zweiwort_einleiter(w, i)
                || offener_nebensatz(w, i)
            {
                return;
            }
            (p, "subordinate")
        };
    // „dass“ ohne Satz danach („Ich habe dass gestern gesehen“) ist ein verwechseltes „das“ (KONTEXT-0002): der Rest braucht ein Finitum oder ein unbekanntes Wort.
    if matches!(lx, "dass" | "daß")
        && !w[i + 1..]
            .iter()
            .any(|v| v.any_finite() || (v.an.is_empty() && !v.declared && !v.first_upper()))
    {
        return;
    }
    // Wörter mit Adverb- oder Präpositionsgebrauch (ob, wenn, indem, ehe, solange, sobald, bevor) brauchen ein Subjekt direkt danach.
    if !matches!(
        lx,
        "dass"
            | "daß"
            | "weil"
            | "obwohl"
            | "obgleich"
            | "obschon"
            | "wenngleich"
            | "falls"
            | "nachdem"
            | "sodass"
            | "sofern"
    ) {
        let rest = &w[i + 1..];
        if !(personalsubjekt(&rest[0])
            || np_nominativ(rest)
            || (!rest[0].first_upper()
                && matches!(
                    rest[0].text,
                    "es" | "man" | "das" | "dies" | "alles" | "niemand" | "jemand" | "nichts"
                )))
        {
            return;
        }
    }
    // „wenn“ und „indem“ nur mit Subjekt oder Verb im Rest des Teilsatzes (kein bloßes Fragment am Teilsatzende).
    let konf = if unambiguous_certain(lx) && struktur == "subordinate" {
        KONF_SICHER
    } else {
        KONF_WAHRSCHEINLICH
    };
    // F12: the comma stands before the first word of „als ob“, so the text names both words.
    let conjunction = if struktur == "als-ob" {
        format!("{} {}", p.text, x.text)
    } else {
        x.text.to_string()
    };
    let evidence = vec![
        ev("anchor", anker.text),
        ev("conjunction", &conjunction),
        ev("expected", "comma"),
        ev("structure", struktur),
    ];
    finding_word(ctx, ID_0040, anker, konf, evidence);
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0041

/// Nominativ-Nominalgruppe am Anfang von sub: Artikel mit Nominativlesart, Adjektive, Nomen mit passender Nominativlesart (Numerus, im Singular Genus);
/// das letzte Wort ist ein klar finites Verb der 3. Person im passenden Numerus. Schließt Genitiv-/Dativgruppen („während der Honigwochen“, „ob der Frage“) aus.
fn np_nominativ(sub: &[Wd]) -> bool {
    fn features(tag: &str) -> Option<(&str, &str)> {
        let mut num = "";
        let mut gen = "";
        let mut nom = false;
        for p in tag.split(':') {
            match p {
                "NOM" => nom = true,
                "SIN" | "PLU" => num = p,
                "MAS" | "FEM" | "NEU" => gen = p,
                _ => {}
            }
        }
        (nom && !num.is_empty()).then_some((num, gen))
    }
    let (Some(a), Some(last)) = (sub.first(), sub.last()) else {
        return false;
    };
    if a.declared || a.first_upper() || !a.has_tag(|t| t.starts_with("ART:")) {
        return false;
    }
    let mut k = 1;
    while sub
        .get(k)
        .is_some_and(|x| !x.first_upper() && x.has_tag(|t| t.starts_with("ADJ")))
    {
        k += 1;
    }
    let Some(n) = sub.get(k) else { return false };
    if k + 1 >= sub.len() || !n.first_upper() || n.declared {
        return false;
    }
    let fits =
        a.an.iter()
            .filter_map(|x| features(&x.tag))
            .any(|(an, ag)| {
                n.an.iter()
                    .filter(|y| y.tag.starts_with("SUB:"))
                    .filter_map(|y| features(&y.tag))
                    .any(|(nn, ng)| an == nn && (an == "PLU" || ag == ng))
            });
    if !fits {
        return false;
    }
    last.an
        .iter()
        .filter_map(|x| tags::finite(&x.tag))
        .any(|f| f.person == b'3')
}

/// Personalpronomen im Nominativ als erstes Wort des Nebensatzes. F14-K: also read by konjunktion.rs (OG-DE-KOMMA-0004, X7 condition (a)).
pub(super) fn personalsubjekt(x: &Wd) -> bool {
    !x.declared
        && tags::personal_subject_ci(x.text)
        && x.text != "ihr"
        && x.has_tag(|t| t.starts_with("PRO:PER:NOM"))
}

/// OG-DE-KOMMA-0041 at the word w[i] (lower-case text `lx`): reports the second reading that second_reading finds. F14-K: the decision
/// moved into the pure second_reading, unchanged, so that konjunktion.rs can ask it (wie_second_reading); the findings are bit-identical.
fn zweitlesart(ctx: &mut Ctx, w: &[Wd], i: usize, lx: &str) {
    let Some(pronomen_start) = second_reading(w, i, lx) else {
        return;
    };
    let (x, p) = (&w[i], &w[i - 1]);
    let Some(last) = w.last() else { return };
    let konf = if pronomen_start {
        KONF_SICHER
    } else {
        KONF_WAHRSCHEINLICH
    };
    let evidence = vec![
        ev("anchor", p.text),
        ev("conjunction", x.text),
        ev("verb", last.text),
        ev("expected", "comma"),
        ev("structure", "subordinate-verbletzt"),
    ];
    // Vergleichs- und Modalsätze mit „wie“ („Liebenswürdig und bescheiden wie er war“) lässt die ältere Prosa oft ohne Komma: Hinweis statt Fehler.
    if lx == "wie" {
        finding_word_kind(ctx, ID_0041, p, KONF_WAHRSCHEINLICH, evidence, Kind::Hint);
    } else {
        finding_word(ctx, ID_0041, p, konf, evidence);
    }
}

/// F14-K (OG-DE-KOMMA-0004 version 5, X7 condition (b)): OG-DE-KOMMA-0041 reads its second reading at the word w[i] „wie“ of a part outside
/// speech: the tests of `check` before zweitlesart (a part of at least two words; a known lower-case word that is no number) and the
/// decision of second_reading. The caller asks whether the part is speech (`check` skips speech before these tests). Pure. O(w).
pub(super) fn wie_second_reading(w: &[Wd], i: usize) -> bool {
    let Some(x) = w.get(i) else {
        return false;
    };
    i >= 1
        && w.len() >= 2
        && !(x.declared || x.truncated || x.first_upper() || x.number)
        && lowercase(x.text) == "wie"
        && second_reading(w, i, "wie").is_some()
}

/// The decision of OG-DE-KOMMA-0041 at the word w[i] (`lx`: its lower-case text; i >= 1): Some(the clause opens with a personal pronoun)
/// where the second reading as a subordinate clause holds, else None. Pure (F14-K: cut out of zweitlesart without a change).
fn second_reading(w: &[Wd], i: usize, lx: &str) -> Option<bool> {
    let x = &w[i];
    let sub = &w[i + 1..];
    if sub.len() < 2 {
        return None;
    }
    let relativ = matches!(lx, "wo" | "was");
    let konj = match lx {
        "als" | "wie" => x.has_tag(|t| t.starts_with("KON:")),
        "wo" | "was" => true,
        _ => x.has_tag(|t| t.starts_with("KON:UNT")),
    };
    if !konj {
        return None;
    }
    let p = &w[i - 1];
    let pl = lowercase(p.text);
    if anker_unbrauchbar(p) || zweiwort_einleiter(w, i) || offener_nebensatz(w, i) {
        return None;
    }
    // Relativsatz mit "wo" (nach Ortsnomen oder Ortsadverb) und "was" (nach alles, nichts, etwas, "das" oder substantiviertem Superlativ).
    if lx == "wo"
        && !(p.first_upper() && p.has_tag(|t| t.starts_with("SUB:") || t.starts_with("EIG:"))
            || matches!(&*pl, "dort" | "da" | "hier" | "überall"))
    {
        return None;
    }
    if lx == "was"
        && !(matches!(
            &*pl,
            "alles"
                | "nichts"
                | "etwas"
                | "vieles"
                | "manches"
                | "einiges"
                | "weniges"
                | "das"
                | "dasselbe"
                | "dasjenige"
        ) || (p.first_upper()
            && p.has_tag(|t| t.starts_with("SUB:") && t.ends_with(":ADJ") && t.contains(":SUP"))))
    {
        return None;
    }
    // Zeit- und Maßangaben vor temporalem „bis“, „seit“, „während“ („drei Tage bis …“).
    if matches!(lx, "bis" | "seit" | "während")
        && (tags::time_measure(p.text) || p.number || tags::time_word(p.text))
    {
        return None;
    }
    // Das Subjekt des Nebensatzes: für „als“ und „wie“ nur ein Personalpronomen (sonst Vergleichsphrase), sonst auch Artikel + Nomen.
    let pronomen_start = personalsubjekt(&sub[0]);
    if lx == "als"
        && pronomen_start
        && (p.has_tag(tags::has_kom)
            || matches!(
                &*pl,
                "anders"
                    | "nichts"
                    | "mehr"
                    | "weniger"
                    | "so"
                    | "sehr"
                    | "genauso"
                    | "ebenso"
                    | "kein"
                    | "niemand"
            )
            || (i >= 2 && matches!(&*lowercase(w[i - 2].text), "so" | "genauso" | "ebenso")))
    {
        return None;
    }
    if lx == "damit" {
        // Pronominaladverb "damit" ohne Subjekt davor/danach bleibt still; die Konjunktion braucht ein Personalpronomen als Subjekt ("damit er den Zug nicht verpasste").
        if !pronomen_start {
            return None;
        }
    } else if lx == "als" && !pronomen_start {
        // "als die Sonne aufging": Artikel + Nomen + (ein Wort) + Verb; kein Komparativ oder Vergleich davor, keine weitere Nominalgruppe.
        let comparison = p.has_tag(tags::has_kom)
            || matches!(
                &*pl,
                "anders"
                    | "nichts"
                    | "mehr"
                    | "weniger"
                    | "so"
                    | "kein"
                    | "keine"
                    | "niemand"
                    | "nie"
                    | "sowohl"
                    | "genauso"
                    | "ebenso"
            );
        let np_short = sub.len() >= 3
            && sub.len() <= 5
            && np_nominativ(sub)
            && sub[2..sub.len() - 1].iter().all(|v| {
                v.has_tag(|t| t.starts_with("ADV") || t.starts_with("ZUS")) || v.an.is_empty()
            });
        if comparison
            || !np_short
            || w.iter()
                .any(|v| v.has_tag(|t| t.starts_with("KOM") || tags::has_kom(t)))
        {
            return None;
        }
    } else if matches!(lx, "als" | "wie" | "wo" | "was") {
        if !pronomen_start && !(relativ && clause_opens_with_subject(sub) && !sub[0].first_upper())
        {
            return None;
        }
    } else if !(pronomen_start || np_nominativ(sub)) {
        return None;
    }
    // Verbletzt: das letzte Wort ist klar finit, davor steht kein weiteres Finitum und keine Konjunktion.
    let last = sub.last()?;
    // Mit Personalpronomen als Subjekt trägt auch eine Form mit Partizip-Nebenlesart ("verpasste") das Finitum: davor steht sonst kein Verb.
    if last.declared
        || last.first_upper()
        || !(if pronomen_start {
            last.any_finite()
        } else {
            clearly_finite(last)
        })
    {
        return None;
    }
    let inner = &sub[..sub.len() - 1];
    if inner.iter().any(|v| {
        clearly_finite(v)
            || v.has_tag(|t| t.starts_with("KON"))
            || lists::has(lists::INTERROGATIVES, &lowercase(v.text))
    }) {
        return None;
    }
    // „bis“ und „seit“ nach Nomen oder Verb in Präpositionsgruppen („von … bis er …“ ist selten, aber „ab … bis“ bleibt außen vor).
    if lx == "wie" && matches!(&*pl, "so" | "genauso" | "ebenso") {
        return None;
    }
    Some(pronomen_start)
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0042

/// Die Einleitung bildet mit dem Wort danach eine Gradpartikelgruppe oder gehört zu einem Pronomen („sie um den Tanz bitten“).
fn pronomen_before_um(w: &[Wd], i: usize) -> bool {
    let adverb_in_between =
        i >= 1 && w[i - 1].has_tag(|t| t.starts_with("ADV") || t.starts_with("NEG"));
    let objekt = |x: &Wd| {
        matches!(
            x.text,
            "mich"
                | "dich"
                | "ihn"
                | "sie"
                | "uns"
                | "euch"
                | "ihm"
                | "ihr"
                | "ihnen"
                | "Sie"
                | "Ihnen"
        ) && !(adverb_in_between && matches!(x.text, "mich" | "dich" | "uns" | "euch"))
            && x.has_tag(|t| t.starts_with("PRO:PER:AKK") || t.starts_with("PRO:PER:DAT"))
    };
    (i >= 1 && objekt(&w[i - 1]))
        || (i >= 2
            && w[i - 1].has_tag(|t| t.starts_with("ADV") || t.starts_with("NEG"))
            && objekt(&w[i - 2]))
}

/// Die Einleitung "um", "ohne", "statt", "anstatt" kann eine Infinitivgruppe einleiten (Bedingungen wie D1 infinitive_introducer_at,
/// ohne die Sperre durch Regenten links: "Ich bin hier um Deutsch zu lernen", "Wir brauchen Zeit um uns zu erholen" sind Infinitivgruppen).
fn einleiter_ok(w: &[Wd], i: usize) -> bool {
    let p = &w[i - 1];
    let pl = lowercase(p.text);
    if p.has_tag(|t| tags::any_prefix(t, &["PRP", "KON"])) && !p.has_tag(|t| t.starts_with("ZUS"))
        || matches!(&*pl, "und" | "oder" | "rund" | "genau" | "gerade")
    {
        return false;
    }
    if lists::has(lists::REFLEXIVES, &pl) {
        return false;
    }
    if w[i].text == "um"
        && (w.get(i + 1).is_none()
            || is_time_or_measure(w, i + 1)
            || lists::has(lists::PREP_UM_NOUNS, p.text))
    {
        return false;
    }
    // Eine frühere Einleitung ohne klar finites Verb dazwischen gehört zur selben Gruppe.
    !(0..i).any(|k| {
        lists::has(lists::INFINITIVE_INTRODUCERS, &w[k].lower())
            && !w[k + 1..i].iter().any(clearly_finite)
    })
}

fn infinitivgruppe(ctx: &mut Ctx, w: &[Wd], i: usize, lx: &str) {
    let right = &w[i + 1..];
    if right.is_empty() {
        return;
    }
    let p = &w[i - 1];
    if p.declared || p.truncated {
        return;
    }
    let direct_zu = right.first().is_some_and(|r| r.text == "zu");
    if matches!(lx, "außer" | "als") {
        // nur die unmittelbare Folge „außer/als zu + Infinitiv“; „als“ nur nach einem Komparativ oder „anders/nichts/mehr/lieber“.
        let Some(r1) = right.get(1) else { return };
        if !direct_zu || !r1.has_tag(tags::ver_inf) || r1.first_upper() {
            return;
        }
        if lx == "als"
            && !matches!(
                &*lowercase(p.text),
                "anders"
                    | "nichts"
                    | "mehr"
                    | "weniger"
                    | "lieber"
                    | "besser"
                    | "eher"
                    | "früher"
                    | "später"
                    | "anderes"
                    | "kein"
                    | "keine"
                    | "nie"
            )
            && !p.has_tag(tags::has_kom)
        {
            return;
        }
    } else {
        if !einleiter_ok(w, i) {
            return;
        }
        // Gradpartikelgruppe „so ganz ohne …“ und Präpositionalobjekt „sie um … bitten“.
        let gradgruppe = p.has_tag(|t| t.starts_with("ADV"))
            && i >= 2
            && w[i - 2].has_tag(|t| t.starts_with("ADV"));
        if gradgruppe || (lx == "um" && pronomen_before_um(w, i)) {
            return;
        }
        if lx == "um"
            && right
                .first()
                .is_some_and(|r| is_time_or_measure(w, i + 1) || r.number)
        {
            return;
        }
    }
    let Some(e) = zu_infinitive_end(right) else {
        return;
    };
    if e > 12 || !clean_infinitive_group(&right[..=e]) {
        return;
    }
    // RK24 P7 (KOMMA-0042 Version 2): Steht unmittelbar vor „zu“ ein Nomen mit Infinitivergänzung, hängt die Gruppe am Nomen und „um“ ist Präposition
    // („bat um Erlaubnis zu gehen“, „es geht um das Recht zu schweigen“); das Komma wäre dort freigestellt.
    if lx == "um" {
        let zu_idx = if right[e].has_tag(tags::ver_eiz) {
            e
        } else {
            e.saturating_sub(1)
        };
        // Steht zwischen „um“ und dem Nomen eine weitere Präposition („um über den Plan zu sprechen“), ist das Nomen Kopf einer inneren Präpositionalgruppe, nicht Regent.
        let innere_praep = right[..zu_idx.saturating_sub(1)]
            .iter()
            .any(|x| x.has_tag(|t| t.starts_with("PRP")) && !x.has_tag(|t| t.starts_with("ART")));
        if !innere_praep
            && zu_idx >= 1
            && right[zu_idx - 1].first_upper()
            && !right[zu_idx - 1].declared
            && right[zu_idx - 1].an.iter().any(|a| {
                a.tag.starts_with("SUB")
                    && a.tag.contains(":SIN")
                    && super::liste::nomen_zu(&a.lemma)
            })
        {
            return;
        }
    }
    // Vor dem "zu" der Gruppe steht kein Infinitiv oder Partizip ("ohne sprachliche Vorbereitung anfangen zu arbeiten": "zu" gehört zu "anfangen").
    let zu_pos = if right[e].has_tag(tags::ver_eiz) {
        e
    } else {
        e.saturating_sub(1)
    };
    if right[..zu_pos].iter().any(|v| {
        !v.first_upper()
            && !v.declared
            && v.has_tag(tags::ver_inf_eiz_pa2_or_pa2)
            && !v.has_tag(|t| tags::any_prefix(t, &["ADJ", "ADV", "SUB", "ART", "PRP", "PRO"]))
    }) {
        return;
    }
    // Das finite Verb steht vor der Einleitung; nach „um“ ist die Gruppe ein Zweck, kein Vorfeldglied (Vorfeld: KOMMA-0039).
    if !w[..i].iter().any(|v| v.any_finite() && !v.declared) {
        return;
    }
    // Wiederholungsformel „Hieb um Hieb“, „ein um das andere Mal“.
    if lx == "um"
        && (lowercase(right[0].text) == lowercase(p.text)
            || matches!(right[0].text, "das" | "so" | "wieviel"))
    {
        return;
    }
    // Zu-Infinitiv des Regenten („begann es um ihre Mundwinkel zu zucken“) und sein-zu-Passiv („ist ohne Wegsäule zu finden“).
    let zu_verb = w[..i].iter().any(|v| {
        !v.declared
            && v.an.iter().any(|a| {
                matches!(
                    &*a.lemma,
                    "anfangen"
                        | "aufhören"
                        | "beginnen"
                        | "beschließen"
                        | "drohen"
                        | "empfehlen"
                        | "erlauben"
                        | "gelingen"
                        | "pflegen"
                        | "planen"
                        | "raten"
                        | "scheinen"
                        | "verbieten"
                        | "vergessen"
                        | "vermögen"
                        | "versprechen"
                        | "versuchen"
                        | "vorhaben"
                        | "wagen"
                ) && tags::finite(&a.tag).is_some()
            })
    });
    // Abgetrennter Verbzusatz am Ende des Regenten („finge sich alles an um sie zu drehen“).
    let addition_p = w[..i].iter().any(|v| {
        v.an.iter().any(|a| {
            tags::finite(&a.tag).is_some()
                && matches!(
                    format!("{}{}", lowercase(p.text), a.lemma).as_str(),
                    "anfangen"
                        | "aufhören"
                        | "vorhaben"
                        | "aufgeben"
                        | "anbieten"
                        | "ankündigen"
                        | "auffordern"
                        | "vorschlagen"
                        | "ablehnen"
                        | "zusagen"
                        | "absagen"
                )
        })
    });
    let sein_haben_p = p.an.iter().any(|a| {
        matches!(&*a.lemma, "sein" | "haben" | "bleiben") && tags::finite(&a.tag).is_some()
    });
    let sein_np = i >= 3
        && p.first_upper()
        && w[..i - 1].iter().rev().take(3).any(|v| {
            v.an.iter()
                .any(|a| matches!(&*a.lemma, "sein" | "bleiben") && tags::finite(&a.tag).is_some())
        });
    if zu_verb || addition_p || sein_haben_p || sein_np {
        return;
    }
    // Vor dem Anker steht kein weiteres Fokuswort der Einleitung („nur um zu …“: das Komma steht vor „nur“; unsicher, still).
    if lists::has(lists::NO_COMMA_BEFORE_SUBJUNCTION, &lowercase(p.text))
        && !matches!(&*lowercase(p.text), "als")
    {
        return;
    }
    if p.has_tag(|t| tags::any_prefix(t, &["PRP", "KON"])) && !p.has_tag(|t| t.starts_with("ZUS")) {
        return;
    }
    let konf = if direct_zu {
        KONF_SICHER
    } else {
        KONF_WAHRSCHEINLICH
    };
    let evidence = vec![
        ev("anchor", p.text),
        ev("conjunction", w[i].text),
        ev("verb", right[e].text),
        ev("expected", "comma"),
        ev("structure", "infinitivgruppe"),
    ];
    finding_word(ctx, ID_0042, p, konf, evidence);
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0043

/// `opens_sentence`: the part `w` is the first one of its sentence.
fn aber_sondern_doch(ctx: &mut Ctx, w: &[Wd], i: usize, lx: &str, opens_sentence: bool) {
    let x = &w[i];
    let p = &w[i - 1];
    let pl = lowercase(p.text);
    if p.declared || p.truncated || w.len() < i + 2 {
        return;
    }
    if matches!(
        &*pl,
        "zu" | "und"
            | "oder"
            | "sowie"
            | "nicht"
            | "sondern"
            | "aber"
            | "doch"
            | "ja"
            | "nun"
            | "na"
            | "denn"
    ) || lists::has(lists::INTERROGATIVES, &pl)
    {
        return;
    }
    if lx == "sondern" {
        if !x.has_tag(|t| t.starts_with("KON"))
            || p.has_tag(|t| tags::any_prefix(t, &["PRP", "KON", "ART"]))
                && !p.has_tag(|t| t.starts_with("ZUS"))
        {
            return;
        }
        let evidence = vec![
            ev("anchor", p.text),
            ev("conjunction", x.text),
            ev("expected", "comma"),
            ev("structure", "sondern"),
        ];
        finding_word(ctx, ID_0043, p, KONF_SICHER, evidence);
        return;
    }
    // aber, doch, jedoch
    let left = &w[..i];
    let right = &w[i + 1..];
    if !x.has_tag(|t| t.starts_with("KON:NEB")) {
        return;
    }
    // Zwei prädikative Adjektive („teuer aber gut“).
    let adjektiv_pair = matches!(lx, "aber" | "jedoch") && {
        let seg: Vec<&Wd> = right
            .iter()
            .take_while(|v| !v.any_finite() && !v.has_tag(|t| t.starts_with("KON")))
            .take(3)
            .collect();
        let seg_w: Vec<Wd> = seg.iter().map(|v| (*v).clone()).collect();
        let before: Vec<&Wd> = w[..i - 1].iter().collect();
        p.has_tag(|t| t.starts_with("ADJ:PRD"))
            && !clearly_finite(p)
            && !p.first_upper()
            && !p.has_tag(|t| t.starts_with("ADV:MOD") || t.starts_with("NEG"))
            && left.iter().any(clearly_finite)
            && !seg_w.is_empty()
            && parallel_contrast(p, &seg_w, &before)
            && seg_w
                .last()
                .is_some_and(|h| h.has_tag(|t| t.starts_with("ADJ:PRD")))
            && !seg_w
                .iter()
                .take(seg_w.len() - 1)
                .any(|v| v.has_tag(|t| t.starts_with("ART")))
    };
    // Neuer Hauptsatz nach der Konjunktion (Verberst- oder Verbzweitstellung mit klar finitem Verb); links ein Satz mit klar finitem Verb. Das Wort
    // vor der Konjunktion ist nicht selbst das Finitum und kein Subjekt nach dem Finitum („hat er aber“, „ist aber“: Partikel im Mittelfeld),
    // keine Modalpartikel. Ein Nebensatzbeginn oder Fragewort nach der Konjunktion zählt nicht.
    let verbzweit = starts_main_clause_clear(right, left);
    let verberst = right.len() >= 2
        && right[0]
            .lower()
            .chars()
            .next()
            .is_some_and(char::is_lowercase)
        && !right[0].declared
        && clearly_finite(&right[0]);
    let inversion =
        i >= 2 && p.has_tag(|t| t.starts_with("PRO:PER:NOM")) && clearly_finite(&w[i - 2]);
    let hauptsatz = left.len() >= 2
        && left.iter().any(clearly_finite)
        && (!clearly_finite(p) || verberst)
        && !inversion
        && !p.has_tag(|t| t.starts_with("ADV:MOD") || t.starts_with("NEG") || t.starts_with("PRP"))
        && !matches!(
            &*pl,
            "ja" | "nun"
                | "eben"
                | "halt"
                | "mal"
                | "schon"
                | "auch"
                | "noch"
                | "eigentlich"
                | "also"
        )
        && (verbzweit || verberst)
        && !right[0].has_tag(|t| t.starts_with("KON:UNT"))
        && !lists::has(lists::INTERROGATIVES, &lowercase(right[0].text));
    // Adverb + aber + Adjektiv oder Adverb am Teilsatzende („Ich komme gern aber spät“): ein Wort nach „aber“, das letzte des Teilsatzes.
    let adverb_pair = matches!(lx, "aber" | "jedoch")
        && right.len() == 1
        && p.has_tag(|t| {
            t.starts_with("ADV:MOD")
                || t.starts_with("ADV:TMP")
                || t.starts_with("ADV:LOK")
                || t.starts_with("ADV:A")
        })
        && !p.has_tag(|t| {
            t.starts_with("NEG")
                || t.starts_with("PRP")
                || t.starts_with("KON")
                || t.starts_with("PRO")
        })
        && !matches!(
            &*pl,
            "ja" | "nun"
                | "eben"
                | "halt"
                | "mal"
                | "schon"
                | "auch"
                | "noch"
                | "eigentlich"
                | "also"
                | "nur"
                | "sehr"
                | "so"
                | "zu"
        )
        && right[0].has_tag(|t| t.starts_with("ADJ:PRD") || t.starts_with("ADV"))
        && !right[0].any_finite()
        && left.iter().any(clearly_finite);
    let member = if adjektiv_pair || adverb_pair {
        predicate_member(p)
    } else {
        Member::No
    };
    let (struktur, konf) = match member {
        Member::Certain => ("adjektivpaar", KONF_SICHER),
        Member::Likely => ("adjektivpaar", KONF_WAHRSCHEINLICH),
        Member::No if hauptsatz => ("hauptsatz", KONF_SICHER),
        Member::No if matches!(lx, "aber" | "jedoch") && attributive_pair(w, i, opens_sentence) => {
            ("attributpaar", KONF_SICHER)
        }
        Member::No => return,
    };
    let evidence = vec![
        ev("anchor", p.text),
        ev("conjunction", x.text),
        ev("expected", "comma"),
        ev("structure", struktur),
    ];
    finding_word(ctx, ID_0043, p, konf, evidence);
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0044 (RW 2024 § 73 E1, Nebensatz ohne einleitenden Ausdruck): Nach einem Verb des Meinens, Wissens, Hoffens oder Wünschens folgt direkt ein
// Subjektpronomen und damit ein eigener Satz ohne einleitendes „dass“ („Ich hoffe du kommst“): vor dem Pronomen steht ein Komma. Das Lexikon muss die Form des
// zweiten Verbs nicht kennen (Lernerschreibungen wie „gehts“, „kanst“).

/// Verben (finite Formen der 1. Person), die einen dass-Satz ohne "dass" regieren.
fn meinungsverb(w: &Wd) -> bool {
    !w.declared
        && !w.first_upper()
        && (lists::has(lists::REPORTING, &lowercase(w.text))
            || matches!(
                &*lowercase(w.text),
                "hoffe"
                    | "hoffen"
                    | "wünsche"
                    | "wünschen"
                    | "möchte"
                    | "vermute"
                    | "schätze"
                    | "sehe"
                    | "sehen"
                    | "höre"
                    | "hören"
                    | "merke"
                    | "spüre"
            ))
        && w.any_finite()
}

fn asyndetisch(ctx: &mut Ctx, w: &[Wd], i: usize, lx: &str) {
    let x = &w[i];
    let v = &w[i - 1];
    if x.declared || x.first_upper() || !meinungsverb(v) || i + 1 >= w.len() {
        return;
    }
    // Das Subjekt des Obersatzes steht vor dem Verb („ich hoffe“, „wir glauben“); ein Teilsatz, der mit dem Verb beginnt, ist Inversion („findet man“).
    let subj = i >= 2 && matches!(&*lowercase(w[i - 2].text), "ich" | "wir");
    if !subj {
        return;
    }
    // Das Pronomen ist Nominativ (nicht „man“ als Objekt), danach kommt weder eine Präposition mit „zu“ („du sagen zu“) noch eine Konjunktion.
    let next = &w[i + 1];
    if !x.has_tag(|t| t.starts_with("PRO:PER:NOM") || t.starts_with("PRO:IND:NOM"))
        || next.has_tag(|t| tags::any_prefix(t, &["KON", "PRP"]))
        || next.text == "zu"
    {
        return;
    }
    // „ich“ nach dem Meinungsverb: nur mit klar finitem Verb danach (sonst Reflexiv- und Fragefügungen).
    if lx == "ich" && !w[i + 1..].iter().take(3).any(clearly_finite) {
        return;
    }
    let evidence = vec![
        ev("anchor", v.text),
        ev("pronoun", x.text),
        ev("expected", "comma"),
        ev("structure", "asyndetisch"),
    ];
    finding_word(ctx, ID_0044, v, KONF_WAHRSCHEINLICH, evidence);
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0045 (RW 2024 § 72 E2, Briefanrede): Die Anrede steht in derselben Zeile wie der erste Satz („Liebe Anna wie geht es dir?“, „Sehr geehrter
// Herr Schmidt Ihre Nachricht erreichte mich“). Nach der Anrede („Liebe/Lieber/Hallo/Hi/Hey + Name“, „Sehr geehrte(r) + Frau/Herr + Name“) beginnt
// ein neuer Satz, wenn danach ein Fragewort mit finitem Verb, ein Personalpronomen mit finitem Verb, ein Dank („danke“) oder (nur nach „Sehr geehrte(r)“)
// ein Wort steht, das kein Name und kein Verb ist. „Liebe Anna kommt“ (Subjekt) bleibt still. Ein Pronomen „ich/wir/du/ihr“ meldet KOMMA-0010.

fn anredeanfang(w: &Wd) -> bool {
    !w.declared
        && matches!(
            &*lowercase(w.text),
            "liebe" | "lieber" | "liebes" | "lieben" | "hallo" | "hi" | "hey" | "moin" | "servus"
        )
}
fn namenswort(w: &Wd) -> bool {
    !w.declared
        && w.first_upper()
        && (w.has_tag(|t| t.starts_with("EIG:"))
            || w.an.is_empty()
            || matches!(
                w.text,
                "Mama"
                    | "Papa"
                    | "Mutti"
                    | "Vati"
                    | "Oma"
                    | "Opa"
                    | "Mami"
                    | "Papi"
                    | "Schatz"
                    | "Tante"
                    | "Onkel"
                    | "Schwesterherz"
                    | "Bruderherz"
            ))
}

fn anrede_line(ctx: &mut Ctx, teile: &[Part]) {
    let Some(t) = teile.first() else { return };
    if t.words.len() < 3 {
        return;
    }
    let w = t.words;
    // Anrede erkennen: Ende des Namens (exklusiv) und Förmlichkeit.
    let (mut k, mut foermlich) = if lowercase(w[0].text) == "sehr"
        && w.get(1)
            .is_some_and(|g| lowercase(g.text).starts_with("geehrt"))
    {
        (2, true)
    } else if anredeanfang(&w[0]) {
        (1, false)
    } else if lowercase(w[0].text) == "guten"
        && w.get(1)
            .is_some_and(|g| matches!(&*lowercase(g.text), "tag" | "morgen" | "abend"))
        && w.get(2)
            .is_some_and(|g| matches!(&*lowercase(g.text), "herr" | "frau"))
    {
        (2, false)
    } else {
        return;
    };
    if matches!(
        &*lowercase(w[k].text),
        "herr" | "frau" | "fräulein" | "herrn"
    ) {
        // Mit Titel ist die Anrede förmlich genug für Briefanfänge („Liebe Frau Krause Ihr Schreiben …“).
        foermlich = true;
        k += 1;
    } else if foermlich
        && lowercase(w[k].text) == "damen"
        && w.get(k + 1).is_some_and(|u| u.lower() == "und")
        && w.get(k + 2)
            .is_some_and(|h| lowercase(h.text).starts_with("herr"))
    {
        k += 3;
    } else if foermlich && !namenswort(&w[k]) {
        return;
    }
    let name_start = k;
    // Nach Herr/Frau ist jedes großgeschriebene Wort ein Name ("Becker", "Weber" tragen im Lexikon Nomenlesarten), außer den Eröffnungswörtern eines Briefsatzes.
    let after_title = name_start >= 1
        && matches!(
            &*lowercase(w[name_start - 1].text),
            "herr" | "frau" | "fräulein" | "herrn"
        );
    while k < w.len()
        && (namenswort(&w[k])
            || (after_title
                && w[k].first_upper()
                && !w[k].declared
                && !matches!(
                    w[k].text,
                    "Ihre"
                        | "Ihr"
                        | "Ihren"
                        | "Ihrem"
                        | "Ihrer"
                        | "Ihnen"
                        | "Wir"
                        | "Ich"
                        | "Vielen"
                        | "Hiermit"
                        | "Leider"
                        | "Danke"
                        | "Bitte"
                        | "Gestern"
                        | "Heute"
                        | "Sie"
                        | "Es"
                        | "Das"
                        | "Die"
                        | "Der"
                        | "Mit"
                        | "Im"
                        | "In"
                        | "Auf"
                        | "Für"
                        | "Nach"
                )))
        && !(foermlich && matches!(w[k].text, "Damen" | "Herren"))
    {
        k += 1;
    }
    // Titel („Dr.“, „Prof.“) und Namen: mindestens ein Namenswort (außer bei „Damen und Herren“).
    if k == name_start
        && !(foermlich && name_start >= 3 && lowercase(w[name_start - 1].text).starts_with("herr"))
    {
        return;
    }
    let Some(n) = w.get(k) else { return };
    let anker = &w[k - 1];
    if n.declared || clearly_finite(n) || anker.declared {
        return;
    }
    let ln = lowercase(n.text);
    let frage = lists::has(lists::INTERROGATIVES, &ln)
        && w.get(k + 1)
            .is_some_and(|v| clearly_finite(v) || w.get(k + 2).is_some_and(clearly_finite));
    let pronomen = matches!(
        &*ln,
        "er" | "sie" | "es" | "man" | "ich" | "wir" | "du" | "ihr"
    ) && (n.has_tag(|t| t.starts_with("PRO:PER:NOM")) || n.first_upper())
        && w.get(k + 1)
            .is_some_and(|v| v.any_finite() && !v.first_upper());
    let dank = matches!(&*ln, "danke" | "bitte") && !n.first_upper() && k + 1 < w.len();
    let brief = foermlich
        && (n.first_upper() || matches!(&*ln, "ich" | "wir" | "hiermit" | "vielen" | "leider"))
        && !namenswort(n)
        && !n.has_tag(|t| t.starts_with("EIG:"));
    if !(frage || pronomen || dank || brief) {
        return;
    }
    let evidence = vec![
        ev("anchor", anker.text),
        ev("next", n.text),
        ev("expected", "comma"),
        ev("structure", "anrede-zeile"),
    ];
    finding_word(ctx, ID_0045, anker, KONF_SICHER, evidence);
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KONTEXT-0047: „das“ statt „dass“ nach Komma ohne mögliches Bezugswort. Der vorangehende Teilsatz (Verb des Sagens, Denkens, Gefühls oder
// Adjektivprädikat) enthält kein neutrales oder unbekanntes Nomen und endet nicht auf „es/etwas/nichts/alles“; nach „das“ folgt ein
// Personalpronomen im Nominativ („Max hat mir gesagt, das er …“). Ein Relativpronomen bräuchte ein Neutrum davor. Ersatz „dass“.

fn das_that(ctx: &mut Ctx, teile: &[Part], ci: usize) {
    use crate::contract::{EditSafety, Replacement};
    use crate::rules::{rule_index, Finding};
    let (Some(teil), Some(vor)) = (teile.get(ci), ci.checked_sub(1).and_then(|k| teile.get(k)))
    else {
        return;
    };
    if teil.rede || vor.rede || vor.boundary != crate::contract::Boundary::Comma {
        return;
    }
    let (Some(x), Some(p)) = (teil.words.first(), vor.words.last()) else {
        return;
    };
    let sub = &teil.words[1..];
    if x.text != "das"
        || x.declared
        || sub.len() < 2
        || !(personalsubjekt(&sub[0]) || (sub[0].text == "man" && !sub[0].declared))
    {
        return;
    }
    let reference_word = |v: &Wd| {
        v.declared
            || (v.first_upper()
                && (v.an.is_empty()
                    || v.an.iter().any(|a| {
                        a.tag.starts_with("SUB:")
                            && (a.tag.contains(":NEU") || a.tag.contains(":NOG"))
                    })))
            || (v.first_upper() && v.has_tag(|t| t.starts_with("SUB:") && t.ends_with(":ADJ")))
    };
    // Unbestimmte Pronomen irgendwo im vorangehenden Teilsatz können Bezugswort eines nachgestellten Relativsatzes sein („etwas im Zimmer liegen, das …“);
    // ein Name oder Nomen unmittelbar vor dem Komma ebenso („Tübingen, das …“).
    let unbestimmt = vor.words.iter().any(|v| {
        matches!(
            &*lowercase(v.text),
            "etwas"
                | "nichts"
                | "alles"
                | "vieles"
                | "manches"
                | "einiges"
                | "dasselbe"
                | "dies"
                | "weniges"
                | "genug"
                | "mehr"
        )
    });
    let nomen_am_end =
        p.first_upper() && p.has_tag(|t| t.starts_with("SUB:") || t.starts_with("EIG:"));
    if vor.words.iter().any(reference_word)
        || unbestimmt
        || nomen_am_end
        || matches!(&*lowercase(p.text), "es" | "das")
    {
        return;
    }
    if !vor
        .words
        .iter()
        .any(|v| v.any_finite() || v.has_tag(|t| t.starts_with("PA2") || t.starts_with("VER:PA2")))
    {
        return;
    }
    let Some(rule) = rule_index(ID_KONTEXT_0047) else {
        return;
    };
    if ctx
        .out
        .iter()
        .any(|f| f.start < x.end && x.start < f.end && f.kind == crate::contract::Kind::Error)
    {
        return;
    }
    let evidence = vec![
        ev("anchor", x.text),
        ev("expected", "dass"),
        ev("pronoun", sub[0].text),
        ev("structure", "komma-das-pronomen"),
    ];
    ctx.push(Finding {
        rule,
        start: x.start,
        end: x.end,
        insertion: crate::rules::NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: "dass".to_string(),
            safety: EditSafety::SingleToken,
        }],
        konfidenz: KONF_SICHER,
        evidence,
    });
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KONTEXT-0048: Verwechslungen mit Kontextentscheidung.
//  a) "seid" statt "seit": "seid" ohne "ihr" im Teilsatz, dazu ein anderes klar finites Verb davor und danach eine Zeitangabe ("Er ist seid gestern krank");
//     "Seid wann" am Teilsatzanfang.
//  b) "wider" statt "wieder": "wider" (Präposition mit Akkusativ) ohne Nominalgruppe danach, vor Präposition, Adverb oder Partikel ("Sie kommt wider nach Hause").
//  c) "wieder" statt "wider" in den Wendungen "wider Willen", "wider Erwarten" und "wider besseres Wissen" (Schreibung "wieder" + Willen/Erwarten/Wissen).

fn zeitangabe(n: &Wd, nn: Option<&Wd>) -> bool {
    let k = lowercase(n.text);
    let zahlwort = matches!(
        &*k,
        "ein"
            | "einem"
            | "einer"
            | "einiger"
            | "mehreren"
            | "vielen"
            | "zwei"
            | "drei"
            | "vier"
            | "fünf"
            | "sechs"
            | "sieben"
            | "acht"
            | "neun"
            | "zehn"
    );
    if zahlwort {
        return nn.is_some_and(|m| tags::time_measure(m.text));
    }
    n.number
        || matches!(
            &*k,
            "gestern"
                | "heute"
                | "vorgestern"
                | "montag"
                | "dienstag"
                | "mittwoch"
                | "donnerstag"
                | "freitag"
                | "samstag"
                | "sonntag"
                | "langem"
                | "kurzem"
                | "jahren"
                | "wochen"
                | "monaten"
                | "tagen"
        )
        || (n.first_upper()
            && matches!(
                n.text,
                "Januar"
                    | "Februar"
                    | "März"
                    | "April"
                    | "Mai"
                    | "Juni"
                    | "Juli"
                    | "August"
                    | "September"
                    | "Oktober"
                    | "November"
                    | "Dezember"
            ))
}

fn seid_wider(ctx: &mut Ctx, teil: &Part) {
    use crate::contract::{EditSafety, Replacement};
    use crate::rules::{rule_index, Finding};
    if teil.rede {
        return;
    }
    let w = teil.words;
    let Some(rule) = rule_index(ID_KONTEXT_0048) else {
        return;
    };
    let report = |ctx: &mut Ctx, x: &Wd, target: &str, konf: u16, art: &str| {
        let replacement = if x.first_upper() {
            let mut c = target.chars();
            c.next()
                .map(|f| f.to_uppercase().collect::<String>() + c.as_str())
                .unwrap_or_default()
        } else {
            target.to_string()
        };
        if ctx.out.iter().any(|f| {
            f.start < x.end
                && x.start < f.end
                && f.kind == Kind::Error
                && f.certainty == crate::contract::Certainty::Certain
        }) {
            return;
        }
        ctx.push(Finding {
            rule,
            start: x.start,
            end: x.end,
            insertion: crate::rules::NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: replacement.clone(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: konf,
            evidence: vec![
                ev("anchor", x.text),
                ev("expected", &replacement),
                ev("structure", art),
            ],
        });
    };
    for i in 0..w.len() {
        let x = &w[i];
        if x.declared || x.truncated {
            continue;
        }
        let k = lowercase(x.text);
        let nx = w.get(i + 1);
        if k == "seid"
            && !w
                .iter()
                .any(|v| matches!(&*lowercase(v.text), "ihr" | "euch" | "eure" | "euer"))
        {
            let davor = i >= 1 && w[..i].iter().any(clearly_finite);
            let wann = i == 0 && nx.is_some_and(|n| lowercase(n.text) == "wann");
            if (davor && nx.is_some_and(|n| zeitangabe(n, w.get(i + 2)))) || wann {
                report(ctx, x, "seit", KONF_SICHER, "seid-seit");
            }
        } else if k == "wider" && i >= 1 {
            let after = nx.is_none_or(|n| {
                !n.first_upper()
                    && !n.number
                    && !n.has_tag(|t| tags::any_prefix(t, &["ART", "PRO", "ADJ", "SUB"]))
            });
            let before_ok = w[i - 1].any_finite()
                || w[i - 1].has_tag(|t| t.starts_with("PRO:PER") || t.starts_with("SUB"));
            // Am Teilsatzende ist "wider" der abgetrennte Zusatz von widerhallen, widerspiegeln, widerklingen ("hallten wider"): nur mit Folgewort.
            if after
                && before_ok
                && nx.is_some_and(|n| {
                    n.has_tag(|t| {
                        t.starts_with("PRP") || t.starts_with("ADV") || t.starts_with("ZUS")
                    })
                })
            {
                report(ctx, x, "wieder", KONF_WAHRSCHEINLICH, "wider-wieder");
            }
            // RK24-P20 (CTX-T-009): „wider“ unmittelbar vor einem kleingeschriebenen Infinitiv oder Partizip II („uns bald wider treffen“, „sind wider gestiegen“):
            // „wider“ ist nur Präposition (gegen) oder Verbzusatz am Ende; vor einem Verb ist „wieder“ gemeint. Nur Hinweis (G41), kein Fehler.
            else if nx.is_some_and(|n| {
                !n.first_upper()
                    && !n.declared
                    && n.has_tag(|t| t.starts_with("VER:INF") || t.starts_with("PA2"))
            }) && !ctx.out.iter().any(|f| f.start < x.end && x.start < f.end)
            {
                ctx.push_with_kind(
                    Finding {
                        rule,
                        start: x.start,
                        end: x.end,
                        insertion: crate::rules::NO_INSERTION,
                        related: Vec::new(),
                        repl: vec![Replacement {
                            value: if x.first_upper() {
                                "Wieder".to_string()
                            } else {
                                "wieder".to_string()
                            },
                            safety: EditSafety::SuggestOnly,
                        }],
                        konfidenz: 800,
                        evidence: vec![
                            ev("anchor", x.text),
                            ev("expected", "wieder"),
                            ev("structure", "wider-vor-verb"),
                        ],
                    },
                    Kind::Hint,
                );
            }
        } else if k == "wieder"
            && nx.is_some_and(|n| matches!(n.text, "Willen" | "Erwarten" | "Wissen"))
            && (matches!(nx.map(|n| n.text), Some("Willen" | "Erwarten")) || i >= 1)
        {
            report(ctx, x, "wider", KONF_SICHER, "wieder-wider");
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-ZEICHEN-0039 (RW 2024 § 79): Das Fragezeichen der wörtlichen Rede nach Doppelpunkt steht vor dem schließenden Anführungszeichen, wenn die Rede selbst
// die Frage ist. Befund: schließendes Anführungszeichen mit folgendem "?" (Rede mit Fragewort oder Verb am Anfang).

pub fn question_in_rede(ctx: &mut Ctx, satz: &crate::contract::Sentence, _parts: &[Part]) {
    use crate::contract::{EditSafety, Replacement};
    use crate::rules::{rule_index, Finding};
    let Some(rule) = rule_index(ID_ZEICHEN_0039) else {
        return;
    };
    let text = ctx.text;
    let Some(s) = text.get(satz.start as usize..satz.end as usize) else {
        return;
    };
    let mut search = 0usize;
    while let Some(p) = s[search..].find(':') {
        let dp = search + p;
        search = dp + 1;
        let rest = &s[dp + 1..];
        let leer = rest.len() - rest.trim_start_matches(' ').len();
        let Some(on) = rest[leer..]
            .chars()
            .next()
            .filter(|c| matches!(c, '„' | '»'))
        else {
            continue;
        };
        let beginn = dp + 1 + leer + on.len_utf8();
        let closer: &[char] = if on == '„' {
            &['“', '”']
        } else {
            &['«']
        };
        let Some(q) = s[beginn..].find(|c| closer.contains(&c)) else {
            continue;
        };
        let qpos = beginn + q;
        let qchar = s[qpos..].chars().next().unwrap_or('“');
        let nach = &s[qpos + qchar.len_utf8()..];
        if !nach.starts_with('?')
            || s[beginn..qpos].contains(['.', '!', '?'])
            || s[beginn..qpos].trim().is_empty()
        {
            continue;
        }
        // Kurze Anführungen gelten der Segmentierung als Erwähnung und haben keine Wörter in der Teilsatzsicht: das erste Wort kommt aus dem Text.
        // Die Rede ist eine Frage: mindestens zwei Wörter, das erste ist Fragewort oder (Kleinschreibung) eine finite Verbform (Verberst).
        let content = &s[beginn..qpos];
        let erstes: String = content.chars().take_while(|c| c.is_alphabetic()).collect();
        if erstes.chars().count() < 2 || content.split_whitespace().count() < 2 {
            continue;
        }
        let kl = lowercase(&erstes);
        // Verberst-Frage hat ein Subjektpronomen als zweites Wort ("Kommst du mit"); der Imperativ ("Bringt Zeugen") ist keine Frage.
        let second = content
            .split_whitespace()
            .nth(1)
            .unwrap_or("")
            .to_lowercase();
        let subjekt2 = matches!(
            second.as_str(),
            "du" | "ihr" | "sie" | "er" | "es" | "wir" | "ich" | "man"
        );
        let frage = lists::has(lists::INTERROGATIVES, &kl)
            || (subjekt2
                && ctx
                    .lex
                    .analyze(&kl, false, ctx.region)
                    .candidates
                    .iter()
                    .any(|c| tags::finite(&c.tag).is_some()));
        if !frage {
            continue;
        }
        let start = (satz.start as usize + qpos) as u32;
        let end = start + qchar.len_utf8() as u32 + 1;
        if ctx
            .out
            .iter()
            .any(|f| f.start < end && start < f.end && f.kind == Kind::Error)
        {
            continue;
        }
        let ersatz = format!("?{}", qchar);
        ctx.push(Finding {
            rule,
            start,
            end,
            insertion: crate::rules::NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: ersatz.clone(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_SICHER,
            evidence: vec![
                ev("anchor", &format!("{}?", qchar)),
                ev("expected", &ersatz),
                ev("structure", "frage-in-rede"),
            ],
        });
    }
}
