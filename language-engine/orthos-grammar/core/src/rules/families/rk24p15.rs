// W7-GrammatikEngine RK24-P15 VERB-PART (RK24-P15-Leitfaden, Abschnitt P15; Katalog G2-010 und G2-013), vorbehaltlich C0.
// Nachgebaut mit eigener Regel (G36). Familie VERB.
// OG-DE-VERB-0040 (sicher, 900): nach einem finiten Hilfsverb haben, sein oder werden steht unmittelbar ein kleingeschriebenes
// Wort, das nur finite Verblesarten hat, und das Lexikon belegt das Partizip II des eindeutigen Lemmas. Die Form wird durch das
// Partizip ersetzt: „hat wartet“ wird „hat gewartet“, „hat aufmacht“ wird „hat aufgemacht“ (ge- zwischen trennbarem Präfix und
// Stamm), „hat erhält“ wird „hat erhalten“.
// Nicht erfasst (Grenzen): mehrdeutige Lemmata (schreit: schreien/schreiten), zusammengesetzte Lemmata (Rad fahren), Wörter mit
// einer Nominal- oder Adjektivlesart, Infinitive statt Partizip (Ersatzinfinitiv, VERB-0006), ein Objekt oder ein Subjekt zwischen
// Hilfsverb und Form (dazwischen zulässig sind nur eine Präpositionalphrase oder Adverbien, und ein Subjektpronomen direkt danach).
// Teilsätze mit direkter Rede prüft die Regel nicht (Mundart in Figurenrede, G35/G40).
// Version 2 (RK24f-Lieferung): steht „wird“ oder „wirst“ (werden, finit) vor der finiten Form („Er wird geht“), ist das Futur mit finitem Verb statt Infinitiv und
// gehört OG-DE-VERB-0072 (Vorschlag „gehen“); VERB-0040 schweigt dort und bleibt für haben und sein sowie die übrigen Formen von werden zuständig.
// Version 8 (F12): no finding where OG-DE-KONTEXT-0004 reads the chosen auxiliary as „Seit“, or where the form stands right before its own
// subject pronoun („Seid gestern regnet es“).
// Komplexität je Teilsatz: O(w * (Analysen + Synthesen)).
use super::super::sicht::ViewCell;
use super::super::words::Wd;
use super::super::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};
use super::p19a::fits_pronomen;
use crate::contract::{EditSafety, Kind, Lexicon, Replacement, Satzart, Segmentation, Sentence};
use crate::rules::clause::{seit_clause, SeitClause};
use crate::rules::tags;

pub(crate) const ID_VERB_0040: &str = "OG-DE-VERB-0040";

/// Hilfsverben, nach denen ein Partizip II steht (Perfekt, Passiv, Futur).
const HILFSVERBEN: &[&str] = &["haben", "sein", "werden"];

/// Modalverben: nach einem Hilfsverb ist ihre finite Form kein Partizipersatz (Ersatzinfinitiv-Fälle gehören zu VERB-0006 und VERB-0024).
const MODALVERBEN: &[&str] = &["dürfen", "können", "mögen", "müssen", "sollen", "wollen"];

/// Finites Hilfsverb haben, sein oder werden (alle finiten Lesarten des Wortes).
fn finites_hilfsverb(w: &Wd) -> bool {
    let finit: Vec<_> =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .collect();
    !finit.is_empty() && finit.iter().all(|a| HILFSVERBEN.contains(&&*a.lemma))
}

/// Lesart ist eine finite Verbform oder eine Imperativform (Imperativ und Indikativ teilen die Form, z. B. „wartet“, „lernt“).
fn finit_or_imperativ(tag: &str) -> bool {
    tags::finite(tag).is_some() || tag.starts_with("VER:IMP")
}

/// Kleingeschriebenes Wort ohne Deklaration, Abschneidung, Elision und Zahl, dessen Lesarten alle finite oder imperativische
/// Verbformen sind (keine Partizip-, Infinitiv-, Nominal- oder Adjektivlesart).
fn only_finit(w: &Wd) -> bool {
    !w.an.is_empty()
        && !w.declared
        && !w.truncated
        && !w.elided
        && !w.number
        && !w.first_upper()
        && w.an.iter().all(|a| finit_or_imperativ(&a.tag))
        && w.an.iter().any(|a| tags::finite(&a.tag).is_some() && (a.tag.contains(":3:") || a.tag.contains(":2:")))
        // Ein weiteres Hilfs- oder Modalverb ist kein Partizipersatz („…, der den Schlüssel hatte ist tot“: „ist“ ist das Verb des Hauptsatzes).
        && !w.an.iter().any(|a| HILFSVERBEN.contains(&&*a.lemma) || MODALVERBEN.contains(&&*a.lemma))
}

/// Präposition, auch verschmolzen mit dem Artikel („am Abend“, „im Herbst“).
fn praep(w: &Wd) -> bool {
    w.an.iter().any(|a| a.tag.starts_with("PRP"))
        || matches!(
            w.lower().as_ref(),
            "am" | "im" | "zum" | "zur" | "vom" | "beim"
        )
}

/// RK24-REST: Adverb ohne Nomen-, Artikel- oder Pronomenlesart („lange“, „schon“, „dreimal“); eine Verblesart („lange“ von langen) schadet nicht.
fn adverbial(w: &Wd) -> bool {
    !w.declared
        && !w.first_upper()
        && w.an
            .iter()
            .any(|a| a.tag.starts_with("ADV") || a.tag.starts_with("ADJ"))
        && !w.an.iter().any(|a| {
            a.tag.starts_with("SUB")
                || a.tag.starts_with("ART")
                || a.tag.starts_with("PRO")
                || a.tag.starts_with("PRP")
        })
}

/// Zwischen dem Hilfsverb (Index `h`) und der Form (Index `k`) steht nur eine Präpositionalphrase oder Adverbien, kein Verb
/// („Die Firma hat im Herbst wirbt …“). Ohne Zwischenwort ist die Bedingung erfüllt (unmittelbare Nachbarschaft).
fn only_pp_or_adverb(ws: &[Wd], h: usize, k: usize, erweitert: bool) -> bool {
    if h + 1 == k {
        return true;
    }
    let between = &ws[h + 1..k];
    let allowed = |w: &Wd| {
        praep(w)
            || w.an.iter().any(|a| {
                a.tag.starts_with("ART")
                    || a.tag.starts_with("ADJ")
                    || a.tag.starts_with("ADV")
                    || a.tag.starts_with("SUB")
                    || a.tag.starts_with("EIG")
                    || a.tag.starts_with("PRO:POS")
            })
    };
    let subjektpronomen =
        between.len() == 1 && between[0].an.iter().any(|a| a.tag.starts_with("PRO:PER"));
    // RK24-REST: nur Adverbien dazwischen („Wir haben lange wartet“).
    if erweitert && between.iter().all(adverbial) {
        return true;
    }
    let pp_or_adverb = between.iter().any(praep) && between.iter().all(allowed);
    let verb_in_between = between
        .iter()
        .any(|w| w.an.iter().any(|a| a.tag.starts_with("VER:")));
    subjektpronomen || (pp_or_adverb && !verb_in_between)
}

/// RK24-REST: Mundart in der Rede: ein Apostroph-Wort im selben Redeabschnitt („g’setzt“, „S’“, „d’ Mutter“) kennzeichnet die Figurenrede als Dialekt;
/// dort ist das Partizip ohne ge- keine Verbform-Störung der Figur (G35/G40). Der Abschnitt reicht bis zum nächsten Anführungszeichen (höchstens 400 Zeichen).
fn mundart_in_rede(text: &str, start: u32) -> bool {
    let vor = text.get(..start as usize).unwrap_or("");
    let after = text.get(start as usize..).unwrap_or("");
    let from = vor
        .char_indices()
        .rev()
        .take(400)
        .find(|(_, c)| matches!(c, '„' | '»' | '"'))
        .map_or(vor.len().saturating_sub(400), |(i, _)| i);
    let to = after
        .char_indices()
        .take(400)
        .find(|(_, c)| matches!(c, '“' | '«' | '"'))
        .map_or(after.len().min(400), |(i, _)| i);
    let window = format!(
        "{}{}",
        vor.get(from..).unwrap_or(""),
        after.get(..to).unwrap_or("")
    );
    let zeichen: Vec<char> = window.chars().collect();
    zeichen
        .windows(2)
        .any(|p| p[0].is_alphabetic() && matches!(p[1], '’' | '\''))
}

/// RK24-REST: unterordnende Konjunktionen; steht eine vor dem Hilfsverb, kann das Hilfsverb ein Nebensatz beenden („Als sie die Tür hatte öffnete sie“).
const UNTERORDNER: &[&str] = &[
    "als", "bevor", "bis", "da", "damit", "dass", "daß", "ehe", "falls", "indem", "nachdem", "ob",
    "obwohl", "seit", "seitdem", "sobald", "sodass", "solange", "sooft", "während", "weil", "wenn",
    "wie",
];

/// RK24-REST: Zwischen dem Hilfsverb `h` und der Form `k` steht eine Objektphrase (Artikel, Adjektive, Nomen oder Pronomen), gegebenenfalls
/// mit Präpositionalphrase oder Adverb („hat den Vertrag kündigt“, „hat nichts hört“, „hat im Mai drei Filialen zumacht“). Kein Verb dazwischen.
fn objekt_in_between(ws: &[Wd], h: usize, k: usize) -> bool {
    let zwischen = &ws[h + 1..k];
    if zwischen.is_empty() {
        return false;
    }
    let np_word = |w: &Wd| {
        (w.first_upper() && w.an.is_empty())
            || (!(w.an.iter().any(|a| a.tag.starts_with("VER:"))
                && !(w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("SUB:"))))
                && (w.number
                    || w.an.iter().any(|a| {
                        [
                            "ART", "ADJ", "SUB", "EIG", "PRO", "ZAL", "ADV", "PRP", "NEG",
                        ]
                        .iter()
                        .any(|p| a.tag.starts_with(p))
                    })
                    || matches!(
                        w.lower().as_ref(),
                        "am" | "im" | "zum" | "zur" | "vom" | "beim" | "ins" | "ans"
                    )))
    };
    // Ein Personalpronomen als Objekt: nur eindeutige Akkusativ- oder Dativformen („sie“, „es“ können das nachgestellte Subjekt sein).
    let head = |w: &Wd| {
        (w.first_upper() && w.an.is_empty())
            || w.an.iter().any(|a| {
                a.tag.starts_with("SUB:")
                    || a.tag.starts_with("EIG:")
                    || a.tag.starts_with("PRO:IND")
            })
            || matches!(
                &*w.lower(),
                "ihn" | "mich" | "dich" | "uns" | "euch" | "ihm" | "mir" | "dir" | "ihnen"
            )
    };
    zwischen.iter().all(np_word)
        && zwischen.iter().any(head)
        && !zwischen
            .iter()
            .any(|w| !adverbial(w) && w.an.iter().any(|a| a.tag.starts_with("KON")))
}

/// RK24-REST: Das Hilfsverb steht in einem Hauptsatz: keine unterordnende Konjunktion davor, und der Teilsatz beginnt nicht nach einem Komma
/// (Relativsatz, Nebensatz), es sei denn mit einer nebenordnenden Konjunktion.
fn hauptsatz_start(text: &str, ws: &[Wd], h: usize) -> bool {
    if ws[..h]
        .iter()
        .any(|w| UNTERORDNER.contains(&w.lower().as_ref()))
    {
        return false;
    }
    let vor = text.get(..ws[0].start as usize).unwrap_or("").trim_end();
    match vor.chars().last() {
        Some(',') => matches!(
            ws[0].lower().as_ref(),
            "und" | "aber" | "doch" | "denn" | "sondern" | "oder"
        ),
        _ => true,
    }
}

/// Partizip-II-Formen des eindeutigen Lemmas der finiten Lesarten (kleingeschrieben, ohne die Form selbst). Mehrere Lemmata oder
/// zusammengesetzte Lemmata (mit Leerzeichen) ergeben keine Form (keine Raterei).
fn partizipien(lex: &dyn Lexicon, w: &Wd) -> Vec<String> {
    let mut lemmas: Vec<String> = Vec::new();
    for a in w.an.iter().filter(|a| finit_or_imperativ(&a.tag)) {
        // Zusammengesetzte Lemmata („Rad fahren“) sind eine andere Lesart, keine Form dieses Verbs.
        if a.lemma.contains(' ') {
            continue;
        }
        if !lemmas.iter().any(|l| l.as_str() == &*a.lemma) {
            lemmas.push(a.lemma.to_string());
        }
    }
    let [lemma] = lemmas.as_slice() else {
        return Vec::new();
    };
    let mut out: Vec<String> = Vec::new();
    for tag in ["VER:PA2:NON", "VER:PA2:SFT", "VER:PA2"] {
        for f in lex.synthesize(lemma, tag) {
            let kleinschreibung = f.chars().next().is_some_and(char::is_lowercase);
            if kleinschreibung && f != w.text && !out.contains(&f) {
                out.push(f);
            }
        }
    }
    out
}

/// The finite-looking form is a participle whose prefix ge- is dropped before a velar stem initial (g, k): "mitkriegt" for "mitgekriegt".
fn velar_prefixless_participle(form: &str, participles: &[String]) -> bool {
    participles.iter().any(|p| {
        p.match_indices("ge").any(|(i, _)| {
            let rest = &p[i + 2..];
            format!("{}{}", &p[..i], rest) == form && rest.starts_with(['g', 'k'])
        })
    })
}

/// F12: the word carries an error finding of OG-DE-KONTEXT-0004 (that family runs before): it is the conjunction or preposition „seit“,
/// so it is no auxiliary.
fn reported_as_seit(ctx: &Ctx, w: &Wd) -> bool {
    rule_index("OG-DE-KONTEXT-0004").is_some_and(|rule| {
        ctx.out.iter().any(|f| {
            f.rule == rule && f.kind == Kind::Error && f.start == w.start && f.end == w.end
        })
    })
}

/// F12: right behind the form at `k` stands a subject pronoun that agrees with it in person and number („regnet es“, „kennt ihr“): the
/// form is the finite verb of an inverted clause, no slip for the participle.
fn before_its_subject(ctx: &Ctx, ws: &[Wd], k: usize) -> bool {
    ws.get(k + 1).is_some_and(|next| {
        tags::personal_subject_ci(next.text)
            && fits_pronomen(next, &ws[k])
            && ctx
                .text
                .get(ws[k].end as usize..next.start as usize)
                .is_some_and(|gap| gap.trim().is_empty())
    })
}

/// Prüft je Teilsatz (ohne direkte Rede) die Partizipform nach einem Hilfsverb.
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
    if !epoche_modern(ctx) {
        return;
    }
    let Some(regel) = rule_index(ID_VERB_0040) else {
        return;
    };
    for (ti, part) in sicht.parts.iter().enumerate() {
        // RK24-REST: auch in der Rede (Modus PA): „Wir haben lange wartet“ ist keine belegte Umgangsform; Elision und Rede-Ausnahmen bleiben still.
        let ws = sicht.word_range(part);
        for k in 1..ws.len() {
            let wort = &ws[k];
            if !only_finit(wort) {
                continue;
            }
            if part.rede
                && (crate::rules::rede::exception_word(&wort.lower())
                    || crate::rules::rede::apostroph_elision(ctx.text, wort)
                    || mundart_in_rede(ctx.text, wort.start))
            {
                continue;
            }
            // Das nächste Verb davor muss das Hilfsverb sein; dazwischen nur eine Präpositionalphrase oder Adverbien.
            // RK24-REST: ein großgeschriebenes Nomen mitten im Teilsatz mit Verblesart („Vertrag“ wie „vertragen“) ist kein Verb.
            let Some(h) = (0..k).rev().find(|&i| {
                ws[i].an.iter().any(|a| a.tag.starts_with("VER:"))
                    && !(i > 0
                        && ws[i].first_upper()
                        && ws[i].an.iter().any(|a| a.tag.starts_with("SUB:")))
                    && !(adverbial(&ws[i]) && !finites_hilfsverb(&ws[i]))
            }) else {
                continue;
            };
            let hilf = &ws[h];
            // F9-DE K1-5: „Seid“ as the first word of a seit clause is the conjunction, no auxiliary; OG-DE-KONTEXT-0004 reports
            // it (clause::seit_clause).
            if h == 0 && seit_clause(sicht, ti, satz.satzart() == Satzart::Frage) != SeitClause::No
            {
                continue;
            }
            if reported_as_seit(ctx, hilf) || before_its_subject(ctx, ws, k) {
                continue;
            }
            // Ein Satzzeichen zwischen Hilfsverb und Form trennt zwei Sätze oder Teilsätze („…, wird, kommt …“): kein Befund.
            let Some(zwischen) = ctx.text.get(hilf.end as usize..wort.start as usize) else {
                continue;
            };
            if zwischen.chars().any(|c| ",;:.!?()\"„“‚‘–—".contains(c)) {
                continue;
            }
            // Präteritum-Hilfsverben („war“, „hatte“) stehen oft am Ende eines Relativsatzes ohne Komma („… der verwundet war ging …“):
            // dort ist die folgende Form kein Partizipersatz. Die Regel betrifft nur Präsens-Hilfsverben.
            let praeteritum = hilf.an.iter().any(|a| a.tag.contains(":PRT"));
            // RK24-REST (Katalog G2-010 und G2-013): Mit „haben“ darf eine Objektphrase zwischen Hilfsverb und Form stehen („hat den Vertrag
            // kündigt“, „hatte die Fensterläden aufmacht“), auch im Präteritum, solange das Hilfsverb in einem Hauptsatz steht.
            // Die Erweiterungen von RK24-REST (nur Adverbien, Objekt dazwischen) gelten nicht in Dokumenten mit starker Altschreibung („hat schon oft verderbt“).
            let old = crate::rules::families::ortho::altschreibung_stark(ctx.text);
            let pp_case = !praeteritum && only_pp_or_adverb(ws, h, k, !old);
            let objekt_case = !old
                && !pp_case
                && hilf.an.iter().any(|a| &*a.lemma == "haben")
                && objekt_in_between(ws, h, k)
                && hauptsatz_start(ctx.text, ws, h);
            if !finites_hilfsverb(hilf) || !(pp_case || objekt_case) {
                continue;
            }
            // QG3: Ein Nebensatz mit „dass“, „ob“ oder „wenn“ am Satzanfang endet mit dem Hilfsverb („Dass er da ist hilft“); die folgende
            // finite Form ist das Verb des Hauptsatzes. Der Fehler ist das fehlende Komma (§ 73), nicht die Verbform.
            if matches!(ws[0].lower().as_ref(), "dass" | "ob" | "wenn")
                && h > 0
                && ctx.text.get(..ws[0].start as usize).is_some_and(|davor| {
                    // A line break (paragraph boundary) is a hard sentence boundary, so the verdict is the same for a paragraph
                    // checked alone (live) and for one checked together with the preceding paragraphs (F7 window).
                    let gekuerzt = davor.trim_end();
                    davor[gekuerzt.len()..].contains('\n')
                        || gekuerzt.chars().next_back().is_none_or(|c| {
                            matches!(c, '.' | '!' | '?' | '…' | '“' | '„' | '"' | '»' | '«')
                        })
                })
                && !ws[1..h].iter().any(|w| w.any_finite())
            {
                continue;
            }
            // Neue Zweige und Rede: Wort mit Bindestrich („verdienst- und brodlos“) oder attributive Verwendung vor Adjektiv oder Nomen („das trockne mühselige Leben“) bleibt still.
            let alter_pfad = !praeteritum && only_pp_or_adverb(ws, h, k, false);
            if part.rede || !alter_pfad {
                if ctx
                    .text
                    .get(wort.end as usize..)
                    .is_some_and(|r| r.starts_with('-'))
                {
                    continue;
                }
                if ws.get(k + 1).is_some_and(|n| {
                    (n.first_upper() && n.an.iter().any(|a| a.tag.starts_with("SUB")))
                        || n.an
                            .iter()
                            .any(|a| a.tag.starts_with("ADJ:") && !a.tag.starts_with("ADJ:PRD"))
                }) {
                    continue;
                }
            }
            // Futur („wird“ oder „wirst“ + finite Form): Zuständigkeit OG-DE-VERB-0072 (Infinitiv), keine zweite Meldung mit Partizip.
            // GENRE: also for "würde"/"würdest" (Konjunktiv II): VERB-0072 suggests the infinitive, not the participle.
            if matches!(
                hilf.lower().as_ref(),
                "wird" | "wirst" | "würde" | "würdest"
            ) && hilf
                .an
                .iter()
                .filter(|a| tags::finite(&a.tag).is_some())
                .all(|a| &*a.lemma == "werden")
            {
                continue;
            }
            // Verbklammer ohne Nebensatzgrenze: das Hilfsverb steht nicht im erweiterten Infinitiv mit „zu“ („zu haben scheint“),
            // davor steht kein Verb („… der die Patientin sehen wird kommt …“, „… die er nicht beantwortet hat bleibt …“), und die
            // Form ist nicht Präteritum. Ohne „zu“ schützt die Infinitivlesart des Hilfsverbs nicht (Plural „haben“ ist finit und infinit).
            let zu_before = h >= 1 && ws[h - 1].text == "zu";
            let verb_before = h >= 1
                && ws[h - 1]
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("VER:INF") || a.tag.starts_with("VER:PA2"));
            let form_praeteritum = wort.an.iter().any(|a| a.tag.contains(":PRT"));
            if zu_before || verb_before || form_praeteritum {
                continue;
            }
            let formen = partizipien(ctx.lex, wort);
            let Some(erste) = formen.first().cloned() else {
                continue;
            };
            // G35/G40: the prefixless participle of a velar-initial stem (g, k) is an attested colloquial and dialect form (West Central German,
            // Bolter 2018, ZDL 85/3); in direct speech it is no error of the speaker.
            if part.rede && velar_prefixless_participle(wort.text, &formen) {
                continue;
            }
            let repl: Vec<Replacement> = formen
                .iter()
                .take(4)
                .map(|v| Replacement {
                    value: v.clone(),
                    safety: EditSafety::SingleToken,
                })
                .collect();
            let evidence = vec![
                ev("verb", hilf.text),
                ev("verb2", wort.text),
                ev("expected", &erste),
            ];
            ctx.push(Finding {
                rule: regel,
                start: wort.start,
                end: wort.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl,
                konfidenz: 900,
                evidence,
            });
        }
        // GENRE: infinitive instead of participle before "ist/sind/war/waren" at the end of a subordinate clause ("der um die Ecke fahren ist"). Only clauses
        // that start with a relative pronoun or conjunction (lower case), with the infinitive as second-last word, without "zu", a modal or lassen verb before
        // it, and without another finite verb.
        let n = ws.len();
        if n >= 4 && !part.rede {
            let (prev, last) = (&ws[n - 2], &ws[n - 1]);
            let sein_finite = matches!(last.lower().as_ref(), "ist" | "sind" | "war" | "waren")
                && last
                    .an
                    .iter()
                    .filter(|a| tags::finite(&a.tag).is_some())
                    .all(|a| &*a.lemma == "sein");
            let subordinate_clause = matches!(
                ws[0].text,
                "der"
                    | "die"
                    | "das"
                    | "dem"
                    | "den"
                    | "dass"
                    | "weil"
                    | "als"
                    | "wenn"
                    | "ob"
                    | "wie"
                    | "nachdem"
                    | "obwohl"
                    | "bevor"
                    | "während"
                    | "welcher"
                    | "welche"
                    | "welches"
            );
            let infinitive_only = !prev.first_upper()
                && !prev.declared
                && !prev.number
                && prev.an.iter().any(|a| a.tag.starts_with("VER:INF"))
                && !prev
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB") || a.tag.starts_with("ADJ"));
            let governed = matches!(
                ws[n - 3].lower().as_ref(),
                "zu" | "lassen"
                    | "ließ"
                    | "kann"
                    | "will"
                    | "muss"
                    | "soll"
                    | "darf"
                    | "mag"
                    | "können"
                    | "wollen"
                    | "müssen"
                    | "sollen"
                    | "dürfen"
            );
            let other_finite = ws[1..n - 2]
                .iter()
                .any(|x| x.an.iter().any(|a| tags::finite(&a.tag).is_some()));
            let punctuation = ctx
                .text
                .get(prev.end as usize..last.start as usize)
                .is_none_or(|z| z.chars().any(|c| ",;:.!?()\"„“‚‘–—".contains(c)));
            if sein_finite
                && subordinate_clause
                && infinitive_only
                && !governed
                && !other_finite
                && !punctuation
            {
                let forms = partizipien(ctx.lex, prev);
                if let Some(first) = forms.first().cloned() {
                    let repl: Vec<Replacement> = forms
                        .iter()
                        .take(4)
                        .map(|v| Replacement {
                            value: v.clone(),
                            safety: EditSafety::SingleToken,
                        })
                        .collect();
                    let evidence = vec![
                        ev("verb", last.text),
                        ev("verb2", prev.text),
                        ev("expected", &first),
                        ev("structure", "inf-vor-sein"),
                    ];
                    ctx.push(Finding {
                        rule: regel,
                        start: prev.start,
                        end: prev.end,
                        insertion: NO_INSERTION,
                        related: Vec::new(),
                        repl,
                        konfidenz: 900,
                        evidence,
                    });
                }
            }
        }
    }
}
