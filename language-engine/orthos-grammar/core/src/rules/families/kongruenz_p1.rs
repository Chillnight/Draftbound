// W7-GrammatikEngine P1 (Paket 1 „Drei Grundfälle“, R2, Leitfaden PAKET1-GRUNDFAELLE-LEITFADEN §2), vorbehaltlich C0.
// Regel OG-DE-KONGRUENZ-0025: Ein Personalpronomen im Nominativ und das unmittelbar benachbarte finite Verb passen in keiner
// Lesart des Verbs in Person und Numerus. Grundfall: Pronomen vor dem Verb („er gehen“, „wir geht“, „die wir macht“) oder
// Inversion nach dem Verb („Dann gehen er“). Anker ist das Verb, Ersatz die Form für Person und Numerus des Pronomens
// (synth_ziel, gleiche Zeit wie das Verb).
// Nachrunde (Opus, Stichprobe der dev-Romane): (a) Platzhalter-„es“ mit Pluralverb nie. (b) Ist die Verbform zugleich
// Infinitiv, nur ohne blockierendes Wort im ganzen Satz (finites Hilfs- oder Modalverb, lassen, elidierte Form wie werd’ oder
// wollt’, unbekanntes kleingeschriebenes Wort), ohne finites Verb mit blankem Infinitiv im selben Teilsatz (bleiben, hören, …)
// und ohne „zu“ davor. (d) Ein Zeilenumbruch im Satz (Verse, Gedichtzitate) oder ein Satz ohne Satzschlusszeichen schließt den
// Befund aus. (e) Befunde mit Pronomen oder Verb in der direkten Rede und mit archaischer Verbform (ARCHAISCH) sind
// wahrscheinliche Fehler (Konfidenz 800, G34); sonst sichere Fehler (900).
// Pronomen: ich, du, er, wir (eindeutig nominativisch); es, ihr und sie nur am Anfang des Teilsatzes (vor ihnen höchstens eine
// Konjunktion) und nur, wenn im Teilsatz nach dem Verb kein Nominativ, Akkusativ oder unbekanntes Wort steht.
// Ausschlüsse: koordinierte Subjekte (und, oder, sowie, bzw.; ein Komma davor verbindet Teilsätze, außer nach einem
// eingeschobenen Relativsatz); Prädikatsnomen nach einem passenden Subjekt („du bist ich“); Imperativlesart nach dem Verb;
// Konjunktiv (nur Konjunktivlesarten); Elisions- und Apokopenformen (REDE_FORMEN, Leitfaden DIREKTE-REDE §3).
// Verhältnis zu DB-DE-AGREE-0002 und KONGRUENZ-0001 bis -0024: melde_k (verb_g3.rs) verdrängt unsichere Befunde an derselben
// Stelle und lässt sichere stehen; bestehende Befunde an derselben Stelle bleiben unverändert (kein Doppelbefund).
use super::super::sicht::ViewCell;
use super::super::Ctx;
use super::verb_g3::{report_k, synth_target};
use crate::contract::{token_flags, EditSafety, Replacement, Segmentation, Sentence};
use crate::rules::clause::{clearly_finite, takes_infinitive, CLAUSE_COORDINATORS};
use crate::rules::ev;
use crate::rules::tags::{finite, has_kom, nonfinite_verb};
use crate::rules::words::{fin_list, An, Wd};

/// GENRE: verb reading (finite or infinite) that rules out a preposition.
fn is_verb_tag(tag: &str) -> bool {
    tag.starts_with("VER:")
}

/// GENRE: subordinating conjunctions for direction C.
const SUBORDINATORS: &[&str] = &[
    "als", "wenn", "weil", "dass", "ob", "während", "nachdem", "bevor", "obwohl", "sobald",
    "solange", "falls", "damit", "ehe", "seitdem", "sodass",
];

/// Regel-ID (P1, R2).
const REGEL: &str = "OG-DE-KONGRUENZ-0025";
/// Konfidenz des sicheren Befunds (certain).
const KONF_SICHER: u16 = 900;
/// Konfidenz des wahrscheinlichen Befunds (likely, G34: angezeigt als „wahrscheinlicher Fehler“, nie automatisch angewendet).
const KONF_WAHRSCHEINLICH: u16 = 800;

/// Koordinierende Wörter: ein Pronomen in einer Aufzählung ist kein allein stehendes Subjekt.
const KOORDINIEREND: &[&str] = &["und", "oder", "sowie", "bzw", "beziehungsweise"];

// P9: REDE_FORMEN liegt im zentralen Modul rules/rede.rs (unverändert übernommen, Paket 1 R2).
use super::super::rede::REDE_FORMEN;

/// Archaische Verbformen der Vorlagen (1816 bis 1898): in der Schreibung der Zeit üblich, in der modernen Norm ein Befund.
/// Sie bleiben als wahrscheinlicher Fehler (800) erhalten, statt als sicherer Fehler gemeldet zu werden.
const ARCHAISCH: &[&str] = &["erlöscht", "wüßt", "muß"];

/// Relativpronomen am Anfang eines eingeschobenen Relativsatzes (Kleinschreibung).
const RELATIV_FORMEN: &[&str] = &[
    "der", "die", "das", "dem", "den", "deren", "dessen", "welche", "welcher", "welchem",
    "welches", "welchen",
];

/// Liegt zwischen zwei Wörtern ein Komma? Dann verbindet ein „und“ danach Teilsätze, keine Subjekte.
fn komma_between(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .unwrap_or("")
        .contains(',')
}

/// Ein Pronomen mit Person, Numerus („*“ = Singular oder Plural der dritten Person) und Eindeutigkeit der Nominativform.
struct Pron {
    person: u8,
    numerus: &'static str,
    unambiguous: bool,
}

/// Personalpronomen nach der Kleinschreibung des Wortes.
fn pronomen(lower: &str) -> Option<Pron> {
    let p = match lower {
        "ich" => Pron {
            person: b'1',
            numerus: "SIN",
            unambiguous: true,
        },
        "du" => Pron {
            person: b'2',
            numerus: "SIN",
            unambiguous: true,
        },
        "er" => Pron {
            person: b'3',
            numerus: "SIN",
            unambiguous: true,
        },
        "wir" => Pron {
            person: b'1',
            numerus: "PLU",
            unambiguous: true,
        },
        "es" => Pron {
            person: b'3',
            numerus: "SIN",
            unambiguous: false,
        },
        "ihr" => Pron {
            person: b'2',
            numerus: "PLU",
            unambiguous: false,
        },
        "sie" => Pron {
            person: b'3',
            numerus: "*",
            unambiguous: false,
        },
        _ => return None,
    };
    Some(p)
}

/// Das Wort ist eine Verbform: alle Lesarten sind Verblesarten (VER, auch die Zusammensetzungslesart ZUS), mindestens eine ist
/// finit; nicht deklariert, abgeschnitten, elidiert oder numerisch.
fn verb_form(w: &Wd) -> bool {
    !w.declared
        && !w.truncated
        && !w.elided
        && !w.number
        && !w.an.is_empty()
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("VER") || a.tag.starts_with("ZUS"))
        && w.an.iter().any(|a| finite(&a.tag).is_some())
}

/// Kandidat für ein Nominativ- oder Akkusativwort (Subjekt oder Objekt) oder ein unbekanntes Wort. Präpositionalphrasen
/// („nach Hause“, Dativ) zählen nicht.
fn nominal_or_unknown(w: &Wd) -> bool {
    w.declared
        || w.number
        || w.an.is_empty()
        || w.an
            .iter()
            .any(|a| a.tag.contains(":NOM") || a.tag.contains(":AKK"))
}

/// Blockierendes Wort im ganzen Satz für eine Verbform, die auch Infinitiv ist: ein finites Modalverb, „lassen“, das Futur-Hilfsverb
/// „werden“ (sie regieren den blanken Infinitiv), eine elidierte Form (werd’, wollt’, lass’) oder ein unbekanntes kleingeschriebenes
/// Wort (kann ein Modalverb sein, z. B. „möcht“). Die Kopula und das Perfekt-Hilfsverb (sein, haben) regieren keinen blanken
/// Infinitiv und blockieren nicht (Nachrunde, Klarstellung zu „die ich lesen, war müde“). Verben mit blankem Infinitiv (hören,
/// bleiben, sehen, …) blockieren nur im eigenen Teilsatz, siehe `pruefe`.
fn blockiert(w: &Wd) -> bool {
    w.elided
        || w.an.iter().any(|a| {
            &*a.lemma == "lassen"
                || (finite(&a.tag).is_some()
                    && (a.tag.contains(":MOD:")
                        || (a.tag.contains(":AUX:") && &*a.lemma == "werden")))
        })
        || (w.an.is_empty()
            && !w.declared
            && !w.number
            && !w.first_upper()
            && w.text.chars().all(|c| c.is_alphabetic()))
}

/// F14-K (OG-DE-KONGRUENZ-0025 version 4): the pronoun ws[i] stands behind `als` or `wie` of a comparison in the Vorfeld („Schneller als du
/// läuft hier niemand.“): it is the compared element and takes the case of the element it is compared with; the subject of the verb
/// ws[i + 1] stands behind the verb (grammis "Adjunktorphrase"; an `als`/`wie` phrase behind a noun belongs to its noun phrase). The head
/// before the particle is ws[i - 2], or ws[i - 3] where ws[i - 2] reads as an adjective or adverb and ws[i - 3] is of the so-class: (a) a
/// comparative reading or „eher“, (b) a form of „ander“/„anders“, (c) „so“, „ebenso“, „genauso“, „genau“, „gleich“, (d) a reading SUB, EIG,
/// PRO:IND or PRO:DEM of a word without a finite reading. No word with a finite reading stands between the start of the part (or the last
/// coordinator) and the head, and behind the verb follows a word that is no coordinator and not clearly finite (a verb-second clause).
/// `als`/`wie` at the start of the part opens a clause and is no comparison here. O(w).
fn compared_pronoun(ws: &[Wd], i: usize) -> bool {
    if i < 2 || !matches!(ws[i - 1].lower().as_ref(), "als" | "wie") {
        return false;
    }
    let so_class = |w: &Wd| {
        matches!(
            w.lower().as_ref(),
            "so" | "ebenso" | "genauso" | "genau" | "gleich"
        )
    };
    let head_word = |w: &Wd| {
        let lower = w.lower();
        w.has_tag(has_kom)
            || lower == "eher"
            || lower.starts_with("ander")
            || so_class(w)
            || (w.has_tag(|t| {
                t.starts_with("SUB")
                    || t.starts_with("EIG")
                    || t.starts_with("PRO:IND")
                    || t.starts_with("PRO:DEM")
            }) && !w.an.iter().any(|a| finite(&a.tag).is_some()))
    };
    let head = if head_word(&ws[i - 2]) {
        i - 2
    } else if i >= 3
        && ws[i - 2].has_tag(|t| t.starts_with("ADJ") || t.starts_with("ADV"))
        && so_class(&ws[i - 3])
    {
        i - 3
    } else {
        return false;
    };
    let finite_before_head = ws[..head]
        .iter()
        .rev()
        .take_while(|w| !CLAUSE_COORDINATORS.contains(&w.lower().as_ref()))
        .any(|w| w.an.iter().any(|a| finite(&a.tag).is_some()));
    let verb_second = ws.get(i + 2).is_some_and(|behind| {
        !CLAUSE_COORDINATORS.contains(&behind.lower().as_ref()) && !clearly_finite(behind)
    });
    !finite_before_head && verb_second
}

/// Richtung der Nachbarschaft: das Pronomen steht vor oder nach dem Verb.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Direction {
    Vor,
    Nach,
}

/// Prüft die Teilsätze eines Satzes auf Pronomen und finites Verb ohne gemeinsame Lesart (OG-DE-KONGRUENZ-0025).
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
    let text = ctx.text;
    // Verse und umbrochene Zeilen: ein Zeilenumbruch im Satz schließt den Befund dieser Regel aus.
    if text
        .get(satz.start as usize..satz.end as usize)
        .is_none_or(|t| t.contains('\n'))
    {
        return;
    }
    // Fragment ohne Satzschlusszeichen (Absatzende, Überschrift, Zeilenende ohne Punkt): kein Befund (Nachrunde, dev-Romane).
    if satz.terminal == 0 {
        return;
    }
    // Je Wort: steht es in der direkten Rede (Konfidenz 800), und welche Wörter des Satzes blockieren Infinitivlesarten.
    let rede: Vec<bool> = sicht
        .tok
        .iter()
        .map(|&ti| {
            seg.tokens
                .get(ti as usize)
                .is_some_and(|t| t.flags & token_flags::IN_SPEECH != 0)
        })
        .collect();
    let blocker: Vec<usize> = sicht
        .worte
        .iter()
        .enumerate()
        .filter(|(_, w)| blockiert(w))
        .map(|(p, _)| p)
        .collect();
    for (k, part) in sicht.parts.iter().enumerate() {
        let from = part.start;
        let ws: &[Wd] = sicht.word_range(part);
        // „Radscha Artasa, den er … hatte, und ich waren …“: beginnt der vorige Teilsatz mit einem Relativpronomen und endet der
        // davor mit einem Nomen, verbindet das „und“ die Nominalphrase vor dem Relativsatz. Das Pronomen danach ist kein eigenes Subjekt.
        let after_relativsatz = k >= 2
            && sicht
                .word_range(&sicht.parts[k - 1])
                .first()
                .is_some_and(|w| RELATIV_FORMEN.contains(&w.lower().as_ref()))
            && sicht
                .word_range(&sicht.parts[k - 2])
                .last()
                .is_some_and(|w| w.declared || w.first_upper());
        for i in 0..ws.len() {
            let wd = &ws[i];
            if wd.declared || wd.elided || wd.number {
                continue;
            }
            let lower = wd.lower();
            let Some(pron) = pronomen(&lower) else {
                continue;
            };
            // Koordinierte Subjekte („du und er gehen“): kein Befund. Ein Komma vor „und“ verbindet Teilsätze („…, und du trinken“).
            let before_koord = i >= 2
                && KOORDINIEREND.contains(&ws[i - 1].lower().as_ref())
                && !komma_between(text, &ws[i - 2], &ws[i - 1]);
            let after_koord = match ws.get(i + 1) {
                Some(x) => {
                    KOORDINIEREND.contains(&x.lower().as_ref()) && !komma_between(text, wd, x)
                }
                None => false,
            };
            let after_rel_koord =
                i == 1 && after_relativsatz && KOORDINIEREND.contains(&ws[0].lower().as_ref());
            if before_koord || after_koord || after_rel_koord {
                continue;
            }
            // Richtung A: Pronomen unmittelbar vor dem Verb (nur Leerraum dazwischen).
            if let Some(v) = ws.get(i + 1) {
                let zwischen = text.get(wd.end as usize..v.start as usize).unwrap_or("x");
                let start_ok =
                    i == 0 || (i == 1 && ws[0].an.iter().any(|a| a.tag.starts_with("KON")));
                let vorfeld_ok = pron.unambiguous
                    || (start_ok && !ws.iter().skip(i + 2).any(nominal_or_unknown));
                if zwischen.chars().all(|c| c == ' ' || c == '\t')
                    && vorfeld_ok
                    && !compared_pronoun(ws, i)
                {
                    pruefe(
                        ctx,
                        ws,
                        i + 1,
                        i,
                        &pron,
                        Direction::Vor,
                        from,
                        &blocker,
                        &rede,
                    );
                }
            }
            // GENRE, direction C: subordinate clause "conjunction pronoun prepositional group verb" ("als wir an der Tür klingelte"). The verb is the last word
            // of the clause; between pronoun and verb stand a preposition and at most three words without a finite reading (article, adjective, noun).
            if pron.unambiguous
                && i == 1
                && SUBORDINATORS.contains(&ws[0].lower().as_ref())
                && ws.len() >= i + 4
                && ws.len() <= i + 7
            {
                let end_idx = ws.len() - 1;
                let is_prep = ws[i + 1].an.iter().any(|a| a.tag.starts_with("PRP"))
                    && !ws[i + 1].an.iter().any(|a| is_verb_tag(&a.tag));
                let middle_ok = ws[i + 2..end_idx].iter().all(|x| {
                    !x.declared
                        && !x.elided
                        && !x.number
                        && !x.an.is_empty()
                        && !x.an.iter().any(|a| finite(&a.tag).is_some())
                });
                let same_line = text
                    .get(wd.end as usize..ws[end_idx].start as usize)
                    .is_some_and(|z| !z.contains(['\n', ',', ';', ':']));
                // Direct speech (probable errors) stays silent for direction C: Mundart and archaic forms ("er geratet") are frequent there.
                let in_speech = rede.get(from + i).copied().unwrap_or(false)
                    || rede.get(from + end_idx).copied().unwrap_or(false);
                if is_prep && middle_ok && same_line && !in_speech {
                    pruefe(
                        ctx,
                        ws,
                        end_idx,
                        i,
                        &pron,
                        Direction::Vor,
                        from,
                        &blocker,
                        &rede,
                    );
                }
            }
            // Richtung B: Verb unmittelbar vor dem Pronomen (Inversion). Nur die eindeutig nominativischen Pronomen.
            if pron.unambiguous && i >= 1 {
                let v = &ws[i - 1];
                let zwischen = text.get(v.end as usize..wd.start as usize).unwrap_or("x");
                if zwischen.chars().all(|c| c == ' ' || c == '\t') {
                    pruefe(
                        ctx,
                        ws,
                        i - 1,
                        i,
                        &pron,
                        Direction::Nach,
                        from,
                        &blocker,
                        &rede,
                    );
                }
            }
        }
    }
}

/// Prüft das Verb an Position `vi` des Teilsatzes `ws` gegen das Pronomen an Position `pi` und meldet bei fehlender
/// gemeinsamer Lesart. `von` ist die Satzposition des Teilsatzanfangs, `blocker` die blockierenden Wörter des Satzes und
/// `rede` die Markierung der direkten Rede je Satzwort. Die Ausschlüsse stehen am Modulkopf.
#[allow(clippy::too_many_arguments)]
fn pruefe(
    ctx: &mut Ctx,
    ws: &[Wd],
    vi: usize,
    pi: usize,
    pron: &Pron,
    richtung: Direction,
    von: usize,
    blocker: &[usize],
    rede: &[bool],
) {
    let Some(verb) = ws.get(vi) else { return };
    let Some(pronomen_word) = ws.get(pi) else {
        return;
    };
    let verb_satz = von + vi;
    let pron_satz = von + pi;
    if !verb_form(verb) || REDE_FORMEN.contains(&verb.lower().as_ref()) {
        return;
    }
    // Imperativlesart nach dem Verb („Komm du her“): die Anrede ist kein Fehler. Vor dem Pronomen gibt es keinen Imperativ.
    if richtung == Direction::Nach && verb.an.iter().any(|a| a.tag.contains("IMP")) {
        return;
    }
    // Verbform zugleich Infinitiv: kein blockierendes Wort im ganzen Satz und kein „zu“ davor (sonst ist der Infinitiv regiert).
    if verb.an.iter().any(|a: &An| nonfinite_verb(&a.tag)) {
        if blocker.iter().any(|&p| p != verb_satz) {
            return;
        }
        // Verb mit blankem Infinitiv in finiter Lesart im selben Teilsatz regiert die Infinitivlesart („hörte er rufen“,
        // „blieb er stehen“, „Komm her, du lachen“ nicht: dort gehört das Verb zu einem anderen Teilsatz).
        if ws.iter().enumerate().any(|(j, w)| {
            j != vi && takes_infinitive(w) && w.an.iter().any(|a| finite(&a.tag).is_some())
        }) {
            return;
        }
        if vi >= 1 && ws[vi - 1].lower() == "zu" {
            return;
        }
        // QG2: „gehen“ im Perfekt regiert den blanken Infinitiv („Dann ist er nachsehen gegangen“, „Später ist sie einkaufen
        // gegangen“): das Partizip „gegangen“ nach der Verbform zeigt, dass die Form der Infinitiv ist, kein Finitum.
        if ws.iter().skip(vi + 1).any(|w| {
            w.an.iter()
                .any(|a| &*a.lemma == "gehen" && a.tag.starts_with("VER:PA2"))
        }) {
            return;
        }
    }
    // Bestehende Kongruenz- oder Verbbefunde an derselben Stelle bleiben unverändert (kein Ersatz, kein Doppelbefund).
    let attested = ctx.out.iter().any(|f| {
        f.start < verb.end
            && verb.start < f.end
            && crate::rules::RULES.get(f.rule as usize).is_some_and(|r| {
                r.id.starts_with("DB-DE-AGREE-")
                    || r.id.starts_with("OG-DE-KONGRUENZ-")
                    || r.id.starts_with("OG-DE-VERB-")
            })
    });
    if attested {
        return;
    }
    let fin: Vec<&An> = fin_list(verb);
    // Nur Konjunktivlesarten (Konjunktiv-II-Apokope „müßt ich“, Konjunktiv I in indirekter Rede): kein Befund.
    if fin
        .iter()
        .all(|a| finite(&a.tag).is_some_and(|f| f.tense.starts_with("KJ")))
    {
        return;
    }
    let person_from = |a: &&An| finite(&a.tag).map(|f| f.person);
    let numerus_from = |a: &&An| finite(&a.tag).map(|f| f.number);
    // Richtung B: hat das Verb direkt davor schon ein passendes Subjekt („du bist ich, ich selbst“), ist das Pronomen danach
    // Prädikat oder Objekt und kein zweites Subjekt.
    if richtung == Direction::Nach && vi >= 1 {
        if let Some(before) = pronomen(&ws[vi - 1].lower()) {
            if fin.iter().any(|a| {
                person_from(a) == Some(before.person)
                    && (before.numerus == "*" || numerus_from(a) == Some(before.numerus))
            }) {
                return;
            }
        }
    }
    // Passt eine Lesart des Verbs zu Person und Numerus des Pronomens?
    let fits = fin.iter().any(|a| {
        person_from(a) == Some(pron.person)
            && (pron.numerus == "*" || numerus_from(a) == Some(pron.numerus))
    });
    if fits {
        return;
    }
    // Dativ „ihr“ mit dritter Person und Konjunktiv I („er habe“): das Pronomen ist dann nicht das Subjekt.
    if fin
        .iter()
        .any(|a| person_from(a) == Some(b'3') && numerus_from(a) == Some("SIN"))
        && pron.person == b'2'
        && !pron.unambiguous
    {
        return;
    }
    if pron.person == b'3'
        && fin
            .iter()
            .any(|a| person_from(a) == Some(b'1') && numerus_from(a) == Some("SIN"))
    {
        return;
    }
    // Platzhalter-„es“ mit Pluralverb („Es sind zwei Comtessen im Haus“): nie ein Befund.
    if !pron.unambiguous
        && pron.person == b'3'
        && pron.numerus == "SIN"
        && fin.iter().any(|a| numerus_from(a) == Some("PLU"))
    {
        return;
    }
    // Zahl der Verbform für „sie“ (Singular oder Plural der 3. Person): nur bei eindeutigem Numerus des Verbs.
    let numerus = if pron.numerus == "*" {
        let Some(erste) = fin.first().and_then(numerus_from) else {
            return;
        };
        if fin.iter().any(|a| numerus_from(a) != Some(erste)) {
            return;
        }
        erste
    } else {
        pron.numerus
    };
    // Vorschlag: Indikativ der Zeit Präsens, sonst Präteritum; nur Lesarten eines Lemmas.
    let person = (pron.person as char).to_string();
    let Some(time) = ["PRÄ", "PRT"].into_iter().find(|z| {
        fin.iter()
            .any(|a| finite(&a.tag).is_some_and(|f| f.tense == *z))
    }) else {
        return;
    };
    let equal: Vec<&An> = fin
        .iter()
        .copied()
        .filter(|a| finite(&a.tag).is_some_and(|f| f.tense == time))
        .collect();
    let lemma = equal.first().map(|a| a.lemma.clone());
    if equal.iter().any(|a| Some(&a.lemma) != lemma.as_ref()) {
        return;
    }
    let mut fix: Vec<String> = Vec::new();
    for a in &equal {
        if let Some(form) = synth_target(ctx.lex, &a.lemma, &a.tag, &person, numerus, time) {
            if !fix.contains(&form) {
                fix.push(form);
            }
        }
    }
    if fix.is_empty() || fix.len() > 3 {
        return;
    }
    // Konfidenz: Rede (Pronomen oder Verb) und archaische Verbform sind wahrscheinliche Fehler (800), sonst sicher (900).
    let rede_betroffen = rede.get(pron_satz).copied().unwrap_or(false)
        || rede.get(verb_satz).copied().unwrap_or(false);
    let konf = if rede_betroffen || ARCHAISCH.contains(&verb.lower().as_ref()) {
        KONF_WAHRSCHEINLICH
    } else {
        KONF_SICHER
    };
    let repl: Vec<Replacement> = fix
        .iter()
        .map(|f| Replacement {
            value: f.clone(),
            safety: EditSafety::SingleToken,
        })
        .collect();
    let evidence = vec![
        ev("pronoun", pronomen_word.text),
        ev("verb", verb.text),
        ev("person", &person),
        ev("number", numerus),
        ev("expected", &fix[0]),
    ];
    report_k(ctx, REGEL, verb.start, verb.end, repl, evidence, konf);
}
