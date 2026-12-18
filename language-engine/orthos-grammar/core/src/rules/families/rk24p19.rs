// W7-GrammatikEngine RK24-P19 VERB-MODUS (RK24-P9-P14-P15-P19-LEITFADEN, Abschnitt P19; Katalog G2-014, G2-015, G2-020), vorbehaltlich C0.
// Familie VERB. Erweiterungen bestehender Regeln statt einer zweiten Regel für dasselbe Konstrukt (Versionswechsel in Tabelle und Metadaten):
// OG-DE-VERB-0008 (Version 3, G2-014): unbekannte Präteritum- oder Partizipform eines starken oder unregelmäßigen Verbs; die richtige
//   Form liefert die Synthese des Lexikons („laufte“ wird „lief“, „denkte“ wird „dachte“, „gebringt“ wird „gebracht“).
// OG-DE-VERB-0010 (Version 2, G2-015): unbekannte Präteritum- oder Partizipform eines regelmäßigen Verbs mit fehlendem e-Einschub
//   oder falscher Endung („arbeitte“ wird „arbeitete“, „geredt“ wird „geredet“).
// OG-DE-VERB-0060 (neu, sicher 900, G2-020): Imperativ der 2. Person Plural ohne ihr-Form bei Anrede „ihr“ nach Komma im selben Satz
//   („Kommen her, ihr beiden!“ wird „Kommt her, ihr beiden!“). Ohne Anrede „ihr“ oder mit Subjekt im Teilsatz bleibt die Regel still.
// Schwankende Verben (zwei zulässige Formen nach Duden, z. B. backte/buk, wendete/wandte) und Lemmata mit mehreren Synthesen: stumm.
// Eigennamen und großgeschriebene Wörter entfallen; Teilsätze mit direkter Rede prüft die Regel nicht (G35/G40).
// Komplexität je Teilsatz: O(w * Synthesen des Lexikons).
use super::super::sicht::ViewCell;
use super::super::words::Wd;
use super::super::{ev, Ctx};
use super::verb_g3::{gross_like, replacement, report, synth_target, unknown};
use crate::contract::{Lexicon, Satzart, Segmentation, Sentence};
use crate::rules::clause::{seit_clause, SeitClause};
use crate::rules::tags;

/// Verben mit zwei zulässigen Präteritum- oder Partizipformen nach Duden (Schwankung, nie melden): backte/buk, sendete/sandte.
const SCHWANKEND: &[&str] = &[
    "backen",
    "bleichen",
    "dingen",
    "erlöschen",
    "erschrecken",
    "fechten",
    "flechten",
    "gären",
    "glimmen",
    "hängen",
    "hauen",
    "heben",
    "mahlen",
    "melken",
    "pfeifen",
    "preisen",
    "quellen",
    "salzen",
    "saugen",
    "schaffen",
    "schallen",
    "scheren",
    "schmelzen",
    "schrecken",
    "schwellen",
    "schwören",
    "senden",
    "sieden",
    "speien",
    "spalten",
    "stecken",
    "triefen",
    "verderben",
    "wägen",
    "weben",
    "wenden",
    "wiegen",
    "winken",
    "zeihen",
    // RK24-P19 (Gate Romane dev: 13 neue Befunde zu VERB-0008): weitere Verben mit zwei zulässigen Formen nach Duden.
    "erbleichen",
    "klimmen",
    "sinnen",
    "stieben",
    "bersten",
    "schnauben",
    "stinken",
    "klingen",
    "trügen",
    "wringen",
];

/// Wort davor, das eine Präteritalform ein Subjekt, Adverb oder eine Konjunktion voraussetzt (wie OG-DE-VERB-0008).
fn before_subjekt(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("PRO:PER")
            || a.tag.starts_with("SUB:")
            || a.tag.starts_with("EIG")
            || a.tag.starts_with("ADV")
            || a.tag.starts_with("KON")
    })
}

/// Finites Hilfsverb haben, sein oder werden.
fn hilfsverb(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| tags::finite(&a.tag).is_some() && matches!(&*a.lemma, "haben" | "sein" | "werden"))
}

/// Vor Index `k` steht als letztes Verb ein finites Hilfsverb haben, sein oder werden (Nomen, Adverbien und Artikel dazwischen erlaubt).
/// Wörter mit Adjektiv- oder Adverblesart zählen nicht als Verb („lange“ ist auch Verb von „langen“, hier aber Adverb).
fn hilfsverb_before(ws: &[Wd], k: usize) -> bool {
    let verb = |w: &&Wd| {
        w.an.iter().any(|a| a.tag.starts_with("VER:"))
            && !w
                .an
                .iter()
                .any(|a| a.tag.starts_with("ADJ") || a.tag.starts_with("ADV"))
    };
    ws[..k].iter().rev().find(verb).is_some_and(hilfsverb)
}

/// Das Lemma ist ein Verb des Lexikons (Analyse des Infinitivs ergibt eine Verbform mit diesem Lemma).
fn verb_lemma(ctx: &Ctx, lemma: &str) -> bool {
    ctx.lex
        .analyze(lemma, false, ctx.region)
        .candidates
        .iter()
        .any(|c| &*c.lemma == lemma && c.tag.starts_with("VER:"))
}

/// Lemma aus der Stammformentabelle (verb_g3_daten: Infinitiv, Präteritum 3. Person Singular, Plural): das eine starke Verb, dessen
/// Präteritumstamm gleich dem Stamm vor -te bzw. -ten ist („gabte“ zu „gab“ von „geben“). Kein oder mehrere Treffer: None.
fn stammform_lemma(stem: &str) -> Option<String> {
    let hit: Vec<&str> = super::verb_g3_daten::STARKE_VERBEN
        .iter()
        .filter(|(_, ps3, _)| *ps3 == stem)
        .map(|(lemma, _, _)| *lemma)
        .collect();
    match hit.as_slice() {
        [one] => Some(one.to_string()),
        _ => None,
    }
}

/// Eindeutige Synthese: genau eine kleingeschriebene Form über alle angegebenen Tags (großgeschriebene Nebenformen wie
/// „Bedeutete“ zählen nicht); mehrere Formen (Schwankung) ergeben None.
fn unambiguous(lex: &dyn Lexicon, lemma: &str, tags_liste: &[&str]) -> Option<String> {
    let mut forms: Vec<String> = tags_liste
        .iter()
        .flat_map(|t| lex.synthesize(lemma, t))
        .filter(|f| f.chars().next().is_some_and(char::is_lowercase))
        .collect();
    forms.sort();
    forms.dedup();
    if forms.len() == 1 {
        forms.pop()
    } else {
        None
    }
}

/// Anrede „ihr“ nach einem Komma im Satz ab Byte `ab` (bis zum Satzende). Schutz für OG-DE-VERB-0007: dort ist VERB-0060 zuständig.
pub(crate) fn ihr_anrede_folgt(text: &str, ab: u32) -> bool {
    let rest = text.get(ab as usize..).unwrap_or("");
    let ende = rest.find(['.', '!', '?']).unwrap_or(rest.len());
    let section = &rest[..ende];
    section.match_indices(',').any(|(i, _)| {
        let after = section[i + 1..].trim_start();
        after
            .strip_prefix("ihr")
            .is_some_and(|r| !r.starts_with(|c: char| c.is_alphabetic()))
    })
}

/// OG-DE-VERB-0008 (G2-014) und OG-DE-VERB-0010 (G2-015): unbekannte Präteritum- und Partizipformen gegen die Lexikonsynthese.
/// Regelmäßige Ersatzform (Stamm + -te/-ete bzw. ge- + Stamm + -t/-et): VERB-0010. Unregelmäßige Form: VERB-0008.
fn lexikon_forms(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len() {
        let w = &ws[k];
        if !unknown(w) || w.first_upper() || w.text.chars().count() < 5 {
            continue;
        }
        let low = w.lower();
        if let Some(stamm) = low.strip_suffix("ten").or_else(|| low.strip_suffix("te")) {
            // Präteritum: Stamm + -te (3. Person Singular) bzw. -ten (Plural), davor ein Subjekt, Adverb oder eine Konjunktion.
            if stamm.chars().count() < 3 || k == 0 || !before_subjekt(&ws[k - 1]) {
                continue;
            }
            let plural = low.ends_with("ten");
            // Lemma: der Stamm + -en, sonst das starke Verb der Stammformentabelle, dessen Präteritum-Stamm (gab, sah) passt.
            let lemma = match format!("{stamm}en") {
                candidate if verb_lemma(ctx, &candidate) => candidate,
                _ => match stammform_lemma(stamm) {
                    Some(l) => l,
                    None => continue,
                },
            };
            if SCHWANKEND.contains(&lemma.as_str()) || !verb_lemma(ctx, &lemma) {
                continue;
            }
            let tag = if plural {
                "VER:3:PLU:PRT"
            } else {
                "VER:3:SIN:PRT"
            };
            let tag_non = format!("{tag}:NON");
            let tag_sft = format!("{tag}:SFT");
            let Some(correct) = unambiguous(ctx.lex, &lemma, &[tag_non.as_str(), tag_sft.as_str()])
            else {
                continue;
            };
            if correct.as_str() == &*low {
                continue;
            }
            let regelmaessig = matches!(
                correct.strip_prefix(stamm),
                Some("te" | "ete" | "ten" | "eten")
            );
            let id = if regelmaessig {
                "OG-DE-VERB-0010"
            } else {
                "OG-DE-VERB-0008"
            };
            let replacement_text = gross_like(w.text, &correct);
            report(
                ctx,
                id,
                w.start,
                w.end,
                replacement(replacement_text),
                vec![
                    ev("verb", w.text),
                    ev("lemma", &lemma),
                    ev("expected", &correct),
                ],
            );
        } else if low.starts_with("ge") && low.ends_with('t') && hilfsverb_before(ws, k) {
            // Partizip II: ge- + Stamm + -t nach einem finiten haben, sein oder werden.
            let stamm: &str = &low[2..low.len() - 1];
            if stamm.chars().count() < 3 {
                continue;
            }
            let lemma = format!("{stamm}en");
            if SCHWANKEND.contains(&lemma.as_str()) || !verb_lemma(ctx, &lemma) {
                continue;
            }
            let Some(richtig) =
                unambiguous(ctx.lex, &lemma, &["VER:PA2:NON", "VER:PA2:SFT", "VER:PA2"])
            else {
                continue;
            };
            if richtig.as_str() == &*low {
                continue;
            }
            let regelmaessig =
                richtig == format!("ge{stamm}t") || richtig == format!("ge{stamm}et");
            let id = if regelmaessig {
                "OG-DE-VERB-0010"
            } else {
                "OG-DE-VERB-0008"
            };
            let ersatz_text = gross_like(w.text, &richtig);
            report(
                ctx,
                id,
                w.start,
                w.end,
                replacement(ersatz_text),
                vec![
                    ev("verb", w.text),
                    ev("lemma", &lemma),
                    ev("expected", &richtig),
                ],
            );
        }
    }
}

/// OG-DE-VERB-0060 (G2-020): Imperativ der 2. Person Plural ohne ihr-Form („Kommen her, ihr beiden!“). Nur am Satzanfang, nur mit
/// Satzzeichen „!“, nur mit Anrede „ihr“ nach Komma im selben Satz. Subjekt, Höflichkeitsform „Sie“ und Nomen- oder Adjektivlesart bleiben still.
fn imperativ_ihr(ctx: &mut Ctx, worte: &[Wd], ws: &[Wd], ausruf: bool) {
    let Some(v) = ws.first() else { return };
    // RK24-REST (G2-020): auch mit Punkt, wenn unmittelbar ein Akkusativ- oder Dativpronomen folgt („Folgen mir, ihr Leser, …“).
    let pronomen_follows = ws.get(1).is_some_and(|n| {
        n.an.iter().any(|a| {
            a.tag.starts_with("PRO:PER") && (a.tag.contains(":AKK") || a.tag.contains(":DAT"))
        }) && !n.an.iter().any(|a| a.tag.contains(":NOM"))
    });
    if !(ausruf || pronomen_follows)
        || v.declared
        || v.truncated
        || v.elided
        || v.number
        || worte.iter().any(|w| w.text == "Sie")
    {
        return;
    }
    let low = v.lower();
    if low.len() < 3 || !(low.ends_with("en") || low.ends_with('e')) {
        return;
    }
    // Subjekt im Teilsatz (das Wort „ihr“ ist hier die Anrede und zählt nicht als Subjekt).
    if ws
        .iter()
        .any(|w| matches!(&*w.lower(), "ich" | "du" | "er" | "sie" | "es" | "wir"))
    {
        return;
    }
    // Zweite Person und Partizip II sind keine Grundform des Imperativs (gegangen, kommst).
    if v.an.iter().any(|a| {
        a.tag.starts_with("VER:2") || a.tag.starts_with("VER:PA") || a.tag.starts_with("PA2")
    }) {
        return;
    }
    // Zusammengesetzte Lemmata („Rad fahren“) sind eine andere Lesart und zählen nicht; mehrere Einzellemmata ergeben keine Form.
    let lemmas: Vec<String> =
        v.an.iter()
            .filter(|a| a.tag.starts_with("VER:") && !a.lemma.contains(' '))
            .map(|a| a.lemma.to_string())
            .collect();
    let Some(lemma) = lemmas.first().cloned() else {
        return;
    };
    if lemmas.iter().any(|l| *l != lemma) {
        return;
    }
    let Some(tag) =
        v.an.iter()
            .find(|a| a.tag.starts_with("VER:") && !a.lemma.contains(' '))
            .map(|a| a.tag.to_string())
    else {
        return;
    };
    // Anrede „ihr“ nach einem Komma im Satz (Text bis zum Satzende; die Teilsätze des Satzes sind nicht vollständig in `worte`).
    if !ihr_anrede_folgt(ctx.text, v.end) {
        return;
    }
    let Some(target) = synth_target(ctx.lex, &lemma, &tag, "2", "PLU", "PRÄ") else {
        return;
    };
    if target.as_str() == &*low {
        return;
    }
    let ersatz_text = gross_like(v.text, &target);
    report(
        ctx,
        "OG-DE-VERB-0060",
        v.start,
        v.end,
        replacement(ersatz_text),
        vec![
            ev("verb", v.text),
            ev("pronoun", "ihr"),
            ev("expected", &target),
        ],
    );
}

/// RK24-REST (G2-020): Imperativ an mehrere Personen mit der Form der 3. Person Singular am Teilsatzanfang („Nimmt eure Schwerter“, „Isst schon mal“):
/// Die Form hat keine Lesart der 2. Person Plural, danach folgt ein Wort, das den Plural der Anrede anzeigt (eure, euch, bitte, schon, mal, alle),
/// und im Teilsatz steht kein Subjekt. Kein Fragesatz. Ersatz: 2. Person Plural. Läuft auch in der Rede (keine belegte Umgangsform).
fn imperativ_plural_third(ctx: &mut Ctx, ws: &[Wd], terminal: u32, rede: bool) {
    let (Some(v), Some(n)) = (ws.first(), ws.get(1)) else {
        return;
    };
    if terminal == '?' as u32
        || v.declared
        || v.truncated
        || v.elided
        || v.number
        || !v.first_upper()
    {
        return;
    }
    if !matches!(
        &*n.lower(),
        "eure" | "euren" | "eurem" | "euer" | "euch" | "bitte" | "schon" | "mal" | "alle"
    ) {
        return;
    }
    if rede
        && (crate::rules::rede::exception_word(&v.lower())
            || crate::rules::rede::apostroph_elision(ctx.text, v))
    {
        return;
    }
    // Hier steht kein Subjekt: kein Nominativpronomen und kein Name im Teilsatz.
    if ws.iter().skip(1).any(|w| {
        matches!(
            &*w.lower(),
            "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
        )
    }) {
        return;
    }
    let klein = v.lower();
    let lesarten: Vec<&crate::rules::words::An> = v.an.iter().collect();
    let sentence_initial_verb = ctx.lex.analyze(&klein, false, ctx.region).candidates;
    let present: Vec<(String, String)> = lesarten
        .iter()
        .map(|a| (a.lemma.to_string(), a.tag.to_string()))
        .chain(
            sentence_initial_verb
                .iter()
                .map(|c| (c.lemma.to_string(), c.tag.to_string())),
        )
        .collect();
    let verbformen: Vec<&(String, String)> = present
        .iter()
        .filter(|(_, t)| {
            t.starts_with("VER:") && !t.starts_with("VER:INF") && !t.starts_with("VER:PA")
        })
        .collect();
    if verbformen.is_empty()
        || !verbformen.iter().any(|(_, t)| t.contains(":3:SIN:PRÄ"))
        || verbformen.iter().any(|(_, t)| t.contains(":2:PLU"))
    {
        return;
    }
    let lemma = verbformen[0].0.clone();
    if verbformen.iter().any(|(l, _)| *l != lemma) || lemma.contains(' ') {
        return;
    }
    let tag = verbformen[0].1.clone();
    let Some(ziel) = synth_target(ctx.lex, &lemma, &tag, "2", "PLU", "PRÄ") else {
        return;
    };
    if ziel.as_str() == klein.as_ref() {
        return;
    }
    let ersatz_text = gross_like(v.text, &ziel);
    report(
        ctx,
        "OG-DE-VERB-0060",
        v.start,
        v.end,
        replacement(ersatz_text),
        vec![
            ev("verb", v.text),
            ev("pronoun", "ihr"),
            ev("expected", &ziel),
        ],
    );
}

/// RK24-REST (G2-021): Höflichkeitsimperativ mit „Sie“: „Bitte klopf Sie zweimal“ wird „Bitte klopfen Sie zweimal“. Das Verb steht am Satzanfang
/// (höchstens „Bitte“ davor), danach unmittelbar „Sie“; das Verb hat keine Lesart der 3. oder 1. Person Plural, kein weiteres Subjekt.
fn imperativ_sie(ctx: &mut Ctx, ws: &[Wd]) {
    let vi = if ws.first().is_some_and(|w| w.lower() == "bitte") {
        1
    } else {
        0
    };
    let (Some(v), Some(sie)) = (ws.get(vi), ws.get(vi + 1)) else {
        return;
    };
    if sie.text != "Sie"
        || v.declared
        || v.truncated
        || v.elided
        || v.number
        || (vi == 0 && !v.first_upper())
        || (vi == 1 && v.first_upper())
    {
        return;
    }
    // Rede-Ausnahmen (Modus PA): Apokopen wie „Sehn Sie“ sind keine Fehler der Figur.
    if crate::rules::rede::exception_word(&v.lower())
        || crate::rules::rede::apostroph_elision(ctx.text, v)
    {
        return;
    }
    if v.an.is_empty()
        || !v.an.iter().all(|a| {
            a.tag.starts_with("VER:")
                && !a.tag.starts_with("VER:INF")
                && !a.tag.starts_with("VER:PA")
        })
    {
        return;
    }
    if v.an
        .iter()
        .any(|a| a.tag.contains(":3:PLU") || a.tag.contains(":1:PLU"))
        || !v.an.iter().any(|a| a.tag.starts_with("VER:IMP"))
    {
        return;
    }
    let lemmata: Vec<String> =
        v.an.iter()
            .filter(|a| !a.lemma.contains(' '))
            .map(|a| a.lemma.to_string())
            .collect();
    let Some(lemma) = lemmata.first().cloned() else {
        return;
    };
    if lemmata.iter().any(|l| *l != lemma) {
        return;
    }
    let Some(tag) =
        v.an.iter()
            .find(|a| a.tag.starts_with("VER:"))
            .map(|a| a.tag.to_string())
    else {
        return;
    };
    let Some(ziel) = synth_target(ctx.lex, &lemma, &tag, "3", "PLU", "PRÄ") else {
        return;
    };
    if ziel.as_str() == &*v.lower() {
        return;
    }
    let ersatz_text = gross_like(v.text, &ziel);
    report(
        ctx,
        "OG-DE-VERB-0060",
        v.start,
        v.end,
        replacement(ersatz_text),
        vec![
            ev("verb", v.text),
            ev("pronoun", "Sie"),
            ev("expected", &ziel),
        ],
    );
}

/// RK24-REST (G2-020): Nach einer Anrede im Plural („Liebe Kollegen,“) steht „gibt bitte“ statt „gebt bitte“: Form der 3. Person Singular
/// (nicht gleich der 2. Person Plural) als Imperativ, unmittelbar danach „bitte“, kein Subjekt. Ersatz: 2. Person Plural.
fn imperativ_third_person(
    ctx: &mut Ctx,
    anrede: &[Wd],
    grenze: crate::contract::Boundary,
    ws: &[Wd],
) {
    let (Some(v), Some(b), Some(letzt)) = (ws.first(), ws.get(1), anrede.last()) else {
        return;
    };
    if grenze != crate::contract::Boundary::Comma
        || b.lower() != "bitte"
        || v.declared
        || v.truncated
        || v.elided
        || v.first_upper()
    {
        return;
    }
    // Anrede: nur Nomen oder Adjektive, Pluralnomen am Ende, kein finites Verb.
    let anrede_ok = anrede
        .iter()
        .all(|w| w.first_upper() || !w.an.iter().any(|a| tags::finite(&a.tag).is_some()))
        && letzt.first_upper()
        && letzt
            .an
            .iter()
            .any(|a| a.tag.starts_with("SUB:") && a.tag.contains(":PLU"))
        && !letzt.an.iter().any(|a| a.tag.starts_with("EIG"));
    // Nur 3. Person Singular: keine Lesart der 2. Person Plural (gibt, nimmt, liest, hilft, isst).
    let only_third = !v.an.is_empty()
        && v.an
            .iter()
            .all(|a| a.tag.starts_with("VER:") && a.tag.contains(":3:SIN:PRÄ"))
        && !v.an.iter().any(|a| a.tag.contains(":2:PLU"));
    if !anrede_ok || !only_third {
        return;
    }
    let lemmata: Vec<String> =
        v.an.iter()
            .filter(|a| !a.lemma.contains(' '))
            .map(|a| a.lemma.to_string())
            .collect();
    let Some(lemma) = lemmata.first().cloned() else {
        return;
    };
    if lemmata.iter().any(|l| *l != lemma) {
        return;
    }
    let Some(tag) = v.an.first().map(|a| a.tag.to_string()) else {
        return;
    };
    let Some(ziel) = synth_target(ctx.lex, &lemma, &tag, "2", "PLU", "PRÄ") else {
        return;
    };
    if ziel.as_str() == &*v.lower() {
        return;
    }
    let ersatz_text = gross_like(v.text, &ziel);
    report(
        ctx,
        "OG-DE-VERB-0060",
        v.start,
        v.end,
        replacement(ersatz_text),
        vec![
            ev("verb", v.text),
            ev("pronoun", "ihr"),
            ev("expected", &ziel),
        ],
    );
}

/// Prüft je Teilsatz (ohne direkte Rede) die Lexikonformen (VERB-0008, VERB-0010) und den Imperativ ihr (VERB-0060).
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    let ausruf = satz.terminal == '!' as u32;
    for (ti, part) in sicht.parts.iter().enumerate() {
        let ws = sicht.word_range(part);
        // RK24-REST: der Imperativ der Höflichkeitsform läuft auch in der Rede (keine belegte Umgangsform).
        if !ws.is_empty()
            && (ti == 0
                || ctx
                    .text
                    .get(..ws[0].start as usize)
                    .is_some_and(|t| t.trim_end().ends_with(':')))
        {
            // F9-DE K1-4: „Seid“ that opens a seit clause is OG-DE-KONTEXT-0004's finding (clause::seit_clause).
            if seit_clause(sicht, ti, satz.satzart() == Satzart::Frage) == SeitClause::No {
                imperativ_sie(ctx, ws);
            }
            imperativ_plural_third(ctx, ws, satz.terminal, part.rede);
        }
        if part.rede {
            continue;
        }
        if ws.is_empty() {
            continue;
        }
        lexikon_forms(ctx, ws);
        if ti == 0 {
            imperativ_ihr(ctx, &sicht.worte, ws, ausruf);
        }
        if ti >= 1 {
            let before = sicht.word_range(&sicht.parts[ti - 1]);
            imperativ_third_person(ctx, before, sicht.parts[ti - 1].boundary, ws);
        }
    }
}
