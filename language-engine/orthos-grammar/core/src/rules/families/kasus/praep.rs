// W7-GrammatikEngine: Regel OG-DE-KASUS-0003 (Präpositionsrektion), vorbehaltlich C0.
// Auslöser: ein Wort aus den Listen listen::PRAEP_DATIV, PRAEP_AKKUSATIV oder PRAEP_GENITIV mit einer Präpositionalanalyse,
// direkt danach eine Nominalphrase (np::np_bei). Befund nur, wenn keine Lesart der Phrase den geforderten Kasus trägt.
// Genitiv-Gruppe: eine Dativlesart gilt als umgangssprachlich und erzeugt keinen Befund. Wechselpräpositionen, Verschmelzungen
// (zum, beim, vom, im, am), „wegen“, „trotz“ und „statt“ stehen nicht in den Listen und lösen nichts aus.
// Ausschlüsse (konservativ, Präzision vor Recall):
//  - Subjunktionslesart (KON) bei „seit“, „bis“, „während“, „um“, „ohne“: nie bei Nominativ-, Pronomen- oder Infinitivkontext;
//  - Präposition hinter einem Nominal (Postposition, z. B. „vom Throne aus“, „Verzögerung gegenüber“);
//  - Phrase nur im Genitiv (Genitivattribut, z. B. „meines Vaters Landsitz“) bei Dativ- oder Akkusativpräpositionen;
//  - Pronomen oder Begleiter, dem ein Adjektiv, Nomen oder ein Verb folgt (Phrase gehört zu einer größeren Einheit);
//  - Pronomen mit Begleiterlesart (z. B. „den“ am Ende eines Gliedes), weil die Begleiterlesart fehlen kann;
//  - Phrase, nach der im Teilsatz ein Verb steht (Subjekt oder Objekt einer anderen Konstruktion);
//  - Mehrdeutigkeit (der geforderte Kasus ist in einer Lesart enthalten).
// Ersatz: Phrase im geforderten Kasus per Synthese (np::ersatz_kasus, höchstens vier Werte).
// M3-D10d: Phrase ohne Begleiter (starkes Adjektiv, np::np_ohne_begleiter) nur, wenn das Kopfnomen keine Lesart im regierten
// Kasus mit passender Zahl hat (np::nomen_hat_kasus_mit_zahl). Sonst liegt der Fehler beim Adjektiv (OG-DE-KONGRUENZ-0004).
// Konfidenz (Tausendstel): 900 Phrase mit Determinativ und verlässlichem Genus (Topfen-Regel); 880 Pronomen, Phrase ohne
// Begleiter oder ohne verlässliches Genus.
// Komplexität je Teilsatz: O(w * (Phrase 6 + Lesarten 64)) mit w Wörtern.
use super::super::group_lists::determiner_repaired;
use super::listen;
use super::np::{self, Kasus};
use crate::contract::{Boundary, EditSafety, Kind, Replacement};
use crate::rules::lists::has;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// RP-K (Fachurteil G27): Genitivpräpositionen mit Standardkasus Genitiv, die KASUS-0003 nicht in den Listen führt (dort nur
/// „innerhalb“ und „während“). Für sie gilt die Registeroption OG-DE-KASUS-0011.
const REGISTER_GENITIV: [&str; 22] = [
    "wegen",
    "trotz",
    "während",
    "innerhalb",
    "außerhalb",
    "statt",
    "anstatt",
    "aufgrund",
    "infolge",
    "anlässlich",
    "bezüglich",
    "hinsichtlich",
    "oberhalb",
    "unterhalb",
    "angesichts",
    "seitens",
    "diesseits",
    "jenseits",
    "abseits",
    "beiderseits",
    "inmitten",
    "unweit",
];

/// RP-K: Befundart Option (OG-DE-KASUS-0011). Genitivpräposition mit einer Phrase, deren Kasus nur Dativ ist und deren Begleiter
/// eine reine Dativform trägt („wegen dem Regen“, „trotz dem Wetter“, „während dem Essen“). Standardsprachlich ist der Genitiv;
/// der Dativ ist ein Register und kein Fehler (Kind::Option, nie Kind::Error). Ohne erkennbaren Genitiv, zum Beispiel ohne
/// Begleiter („wegen Geschäften“), entsteht keine Option. Komplexität O(w * (Phrase 6 + Lesarten 64)) mit w Wörtern.
fn registeroption(ctx: &mut Ctx, ws: &[Wd], j: usize, prep: &Wd, kl: &str) {
    // Koordinator: Optionen schweigen in der Schreibung 1901 (historische Rektion, G11).
    if ctx.epoch == crate::rules::EPOCHE_1901 {
        return;
    }
    // Zuerst die eigene Liste (billig); die Regelkennung wird nur für Registerwörter gesucht (rule_index ist eine lineare Suche).
    if !REGISTER_GENITIV.contains(&kl) {
        return;
    }
    let Some(regel) = rule_index(super::ID_KASUS_0011) else {
        return;
    };
    // Postposition hinter einem Nominal oder Folgepräposition: keine Phrase dieser Präposition.
    if j > 0 && ws.get(j - 1).is_some_and(np::nominal_word) {
        return;
    }
    if ws
        .get(j + 1)
        .is_some_and(|n| n.tb() & crate::rules::words::TB_PRP != 0)
    {
        return;
    }
    let Some(obj) = np::np_at(ws, j + 1) else {
        return;
    };
    if obj.pron {
        return;
    }
    // Erkennbarer Dativ: der Begleiter (erstes Wort der Phrase) hat nur Dativlesarten („dem“, „einem“), keine Genitivform
    // oder Mehrdeutigkeit mit Akkusativ oder Nominativ wie „den“, „der“, „die“.
    let Some(erster) = ws.get(obj.start) else {
        return;
    };
    let dativ_begleiter = erster.an.iter().any(|a| np::is_det(&a.tag))
        && erster
            .an
            .iter()
            .filter(|a| np::is_det(&a.tag))
            .all(|a| a.tag.contains(":DAT:"));
    if !dativ_begleiter {
        return;
    }
    let ls = np::lesarten(ws, &obj);
    if ls.is_empty() || ls.iter().any(|l| l.kasus != Kasus::Dat) {
        return;
    }
    // Folgt ein Nomen, setzt es eine Genitivkette fort und die Phrase gehört zu einer größeren Einheit.
    if ws
        .get(obj.end)
        .is_some_and(|n| n.an.iter().any(|a| np::is_nomen(&a.tag)))
    {
        return;
    }
    // Ohne Genitivform (Synthese fehlt) gibt es keinen Vorschlag und damit keine Option.
    let replacement = np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &ls, "GEN");
    if replacement.is_empty() {
        return;
    }
    let (Some(erstes), Some(letztes)) = (ws.get(obj.start), ws.get(obj.end.saturating_sub(1)))
    else {
        return;
    };
    let phrase = ctx
        .text
        .get(erstes.start as usize..letztes.end as usize)
        .unwrap_or("")
        .to_string();
    // Eine Option mit einem Vorschlag: der Artikelgenitiv („des Regens“), nicht die Demonstrativform („dessen Regens“). Ein
    // Vorschlag, der das Kopfwort unverändert lässt („dem See“ → „des See“), ist eine fehlerhafte Synthese und entfällt.
    let head = ws.get(obj.end.saturating_sub(1)).map_or("", |w| w.text);
    let repl: Vec<Replacement> = replacement
        .into_iter()
        .filter(|v| {
            !v.starts_with("dessen ")
                && !v.starts_with("deren ")
                && v.split_whitespace().last() != Some(head)
        })
        .take(1)
        .map(|value| Replacement {
            value,
            safety: EditSafety::SuggestOnly,
        })
        .collect();
    if repl.is_empty() {
        return;
    }
    let first_replacement = repl[0].value.clone();
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start: erstes.start,
            end: letztes.end,
            insertion: NO_INSERTION,
            related: vec![(prep.start, prep.end)],
            repl,
            konfidenz: 900,
            evidence: vec![
                ev("conjunction", prep.text),
                ev("anchor", &phrase),
                ev("expected", &first_replacement),
                ev("structure", "praep-genitiv-dativ"),
            ],
        },
        Kind::Option,
    );
}

/// Paket 16 (Ziel B): Präpositionen, bei denen ein Nominativ lesbares Phrase mit folgendem Verb keine Subjunktions- oder Adverbfügung
/// ist („mit Ihre Agentur kann ich …“). Ohne „außer“, „statt“, „ohne“, „um“, „bis“, „seit“ (Subjunktions- oder Infinitivgebrauch).
const P16_REINE_PRAEP: &[&str] = &[
    "mit", "von", "bei", "aus", "nach", "zu", "für", "durch", "gegen",
];

/// Rektionsgruppe einer Präposition: geforderter Kasus und ob der Dativ dort toleriert wird (Genitiv-Gruppe).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Gruppe {
    Dativ,
    Akkusativ,
    Genitiv,
}

fn group(kleinschreibung: &str) -> Option<Gruppe> {
    if has(listen::PRAEP_DATIV, kleinschreibung) {
        Some(Gruppe::Dativ)
    } else if has(listen::PRAEP_AKKUSATIV, kleinschreibung) {
        Some(Gruppe::Akkusativ)
    } else if has(listen::PRAEP_GENITIV, kleinschreibung) {
        Some(Gruppe::Genitiv)
    } else {
        None
    }
}

/// Das Wort hat eine Begleiter- oder Determinativlesart (Artikel, Possessiv-, Demonstrativ-, Indefinitpronomen).
fn begleiter_lesart(w: &Wd) -> bool {
    w.an.iter().any(|a| np::is_det(&a.tag))
}

/// P2b (K15): deiktische Adverbien, die vor einer Präposition eine Postposition bilden („von hier aus“, „von dort aus“).
const DEIKTISCH: &[&str] = &[
    "da", "daher", "dahin", "dort", "dorther", "heute", "gestern", "hier", "hierher", "hierhin",
    "her", "hin",
];

/// P2b (K15): die Präposition ist eine Postposition, wenn ein Bezugswort im Dativ oder Genitiv davorsteht. „aus“ braucht „von“ oder
/// „vom“ davor („von Berlin aus“); „nach“, „gegenüber“, „entgegen“, „gemäß“, „zufolge“ brauchen einen Dativ- oder Genitivbegleiter
/// bis drei Wörter links („dem Anschein nach“).
fn postposition(ws: &[Wd], j: usize, prep: &Wd) -> bool {
    let kl = prep.lower();
    if kl == "aus" {
        return (j.saturating_sub(3)..j).any(|k| {
            ws.get(k)
                .is_some_and(|w| matches!(w.lower().as_ref(), "von" | "vom"))
        });
    }
    if matches!(
        kl.as_ref(),
        "nach" | "gegenüber" | "entgegen" | "gemäß" | "zufolge"
    ) {
        return (j.saturating_sub(3)..j).any(|k| {
            ws.get(k).is_some_and(|w| {
                w.an.iter().any(|a| {
                    np::is_det(&a.tag) && (a.tag.contains(":DAT:") || a.tag.contains(":GEN:"))
                })
            })
        });
    }
    false
}

/// P2b (K15): ein Nomen mit einer Nominativ- oder Akkusativlesart kann eine Präpositionalphrase als Attribut tragen („die Frage
/// nach den Ursprung“, „Pferde aus den Hof“). Nur ein Nomen ohne solche Lesart (reine Dativ- oder Genitivform) gilt als Bezugswort
/// einer Postposition („dem Gesetz nach“).
fn attributiv_nominal(v: &Wd) -> bool {
    v.an.iter()
        .any(|a| np::is_nomen(&a.tag) && (a.tag.contains(":NOM:") || a.tag.contains(":AKK:")))
}

/// Ein Verbwort (finit oder infinit) steht ab Index `von` im Teilsatz.
fn verb_ab(ws: &[Wd], from: usize) -> bool {
    ws.get(from..).is_some_and(|rest| {
        rest.iter()
            .any(|w| w.an.iter().any(|a| a.tag.starts_with("VER:")))
    })
}

/// GLP4-025 (Entscheidung 1): Einzelkasus-Pronomen als Phrase (ihn, mich, dich, ihm, mir, dir). Sie tragen genau einen Kasus,
/// also ist ein Verstoß gegen die geforderte Rektion eindeutig. Nicht erfasst: sie, es, uns, euch, ihr, Sie (mehrdeutig).
fn eindeutiges_einkasus_pronomen(ws: &[Wd], obj: &np::Np) -> bool {
    obj.pron
        && obj.end == obj.start + 1
        && ws.get(obj.start).is_some_and(|w| {
            matches!(
                w.lower().as_ref(),
                "ihn" | "mich" | "dich" | "ihm" | "mir" | "dir"
            )
        })
}

/// RK24-P16: das Pronomen der Phrase ist mir, dir oder ihm (nur Dativ).
fn word_dativ(ws: &[Wd], obj: &np::Np) -> bool {
    ws.get(obj.start)
        .is_some_and(|w| matches!(w.lower().as_ref(), "mir" | "dir" | "ihm"))
}

/// Befundpfad: Präposition verlangt einen Kasus, die folgende Phrase trägt ihn in keiner Lesart. Only called for clauses outside
/// direct speech: there the case after a preposition has colloquial variants and stays silent (the caller decides).
pub fn check(ctx: &mut Ctx, ws: &[Wd], boundary: Boundary) {
    let Some(regel) = rule_index(super::ID_KASUS_0003) else {
        return;
    };
    for (j, prep) in ws.iter().enumerate() {
        if !super::sicher(prep) {
            continue;
        }
        // M5-A4: Die Lesartprüfung (ohne Allokation) steht vor der Kleinschreibung. Beide Prüfungen sind rein und führen nur
        // zu „weiter“; die Reihenfolge ändert das Ergebnis nicht. So entfällt die Kleinschreibung für Wörter ohne PRP-Lesart.
        if prep.tb() & crate::rules::words::TB_PRP == 0 {
            continue;
        }
        // RP-K: Registeroption (eigene Liste REGISTER_GENITIV) in derselben Wortschleife, unabhängig von der Listenlesart
        // (während und innerhalb stehen in PRAEP_GENITIV und sind trotzdem Registerfälle). Kein zweiter Wortdurchlauf.
        let kl = prep.lower();
        registeroption(ctx, ws, j, prep, &kl);
        let Some(gr) = group(&kl) else { continue };
        // Postposition: die Präposition steht hinter einem Nomen im Dativ oder Genitiv („meiner Meinung nach“, „dem Gesetz nach“).
        // Ein Nomen nur im Nominativ oder Akkusativ trägt ein Präpositionalattribut („die Frage nach den Ursprung“,
        // „Pferde aus den Hof“): dort gilt die Rektion wie sonst. P2b (K15).
        // Paket 16 (Ziel B): Ein Wort, das nur im Nominativ lesbar ist („man“, „ich“, „er“), ist kein Bezugswort einer Postposition (Dativ
        // oder Genitiv): „wenn man nach einen anderen Land umzieht“.
        if j > 0
            && ws.get(j - 1).is_some_and(|v| {
                np::nominal_word(v)
                    && !attributiv_nominal(v)
                    && v.an
                        .iter()
                        .any(|a| a.tag.contains(":DAT:") || a.tag.contains(":GEN:"))
            })
        {
            continue;
        }
        // P2b (K15): Postposition mit Dativ- oder Genitivbezug davor („dem Anschein nach“, „seiner Gesichtsfarbe nach“,
        // „dieser Verzögerung gegenüber“, „von Berlin aus“).
        if postposition(ws, j, prep) {
            continue;
        }
        // Heuristisch (kein Normbeleg im Auszug): „was für ein …“, Reihungen und Redewendungen („nach und nach“),
        // Postposition nach einem Adverb („von hier aus“). Konservativ: lieber kein Befund.
        if let Some(before) = j.checked_sub(1).and_then(|k| ws.get(k)) {
            let kl = before.lower();
            // P2b (K15): nur deiktische Adverbien bilden mit der Präposition eine Postposition („von hier aus“). „eher aus“ ist
            // ein Adverb vor einer normalen Präpositionalphrase.
            if kl == "was" || kl == "und" || (super::is_adverb(before) && DEIKTISCH.contains(&&*kl))
            {
                continue;
            }
        }
        // Heuristisch: „was … für ein …“ (Frage- oder Ausrufekonstruktion) im Teilsatz vor der Präposition.
        if prep.text.eq_ignore_ascii_case("für")
            && ws.get(..j).unwrap_or(&[]).iter().any(|w| {
                matches!(
                    w.lower().as_ref(),
                    "was" | "welch" | "welche" | "welcher" | "welches" | "welchen"
                )
            })
        {
            continue;
        }
        // Folgt eine weitere Präposition (auch verschmolzen wie „zum“), beginnt hier keine Phrase dieser Präposition.
        if ws
            .get(j + 1)
            .is_some_and(|n| n.tb() & crate::rules::words::TB_PRP != 0)
        {
            continue;
        }
        let kon = prep.an.iter().any(|a| a.tag.starts_with("KON"));
        // Subjunktionslesart: ein Verb (oder „zu“) nach dem Wort im Teilsatz spricht für Nebensatz oder Infinitiv.
        if kon
            && (verb_ab(ws, j + 1)
                || ws
                    .get(j + 1..)
                    .is_some_and(|r| r.iter().any(|w| w.text == "zu")))
        {
            continue;
        }
        // Pronomen mit Begleiterlesart allein am Ende eines Gliedes: keine Phrase dieser Präposition (Mehrdeutigkeit).
        let Some(obj) = np::np_at(ws, j + 1).or_else(|| np::np_without_begleiter(ws, j + 1)) else {
            continue;
        };
        // F12 (rule version 8): OG-DE-KONGRUENZ-0002 repairs this determiner with its group: one finding.
        if ws
            .get(obj.start)
            .is_some_and(|det| determiner_repaired(ctx, det))
        {
            continue;
        }
        // Heuristisch: die erste Form ist ein Personalpronomen im geforderten Kasus und zugleich Begleiter (z. B. „ihr“ als
        // Dativ-Personalpronomen oder Possessiv); die Phrase ist dann nicht eindeutig, keine Meldung.
        let kasus_mark = match gr {
            Gruppe::Dativ => ":DAT:",
            Gruppe::Akkusativ => ":AKK:",
            Gruppe::Genitiv => ":GEN:",
        };
        if !obj.pron
            && ws.get(obj.start).is_some_and(|w| {
                w.an.iter()
                    .any(|a| a.tag.starts_with("PRO:PER") && a.tag.contains(kasus_mark))
                    && begleiter_lesart(w)
            })
        {
            continue;
        }
        if obj.pron && ws.get(obj.start).is_some_and(begleiter_lesart) {
            continue;
        }
        // Pronomen direkt vor einem Adjektiv oder Nomen gehört zu einer größeren Phrase (z. B. „ihm nahestehende Personen“).
        if obj.pron
            && ws.get(obj.end).is_some_and(|n| {
                n.an.iter()
                    .any(|a| np::is_adj(&a.tag) || np::is_nomen(&a.tag))
            })
        {
            continue;
        }
        // Ein Nomen direkt nach der Phrase setzt eine Genitivkette fort (z. B. „des armen Arno Tode“).
        if ws
            .get(obj.end)
            .is_some_and(|n| n.an.iter().any(|a| np::is_nomen(&a.tag)))
        {
            continue;
        }
        let ls = np::lesarten(ws, &obj);
        if ls.is_empty() {
            // Paket 16 (Ziel B): Die Wörter der Phrase haben keine gemeinsame Lesart (zusätzlich falsch flektiertes Adjektiv oder Nomen).
            // Trägt das Kopfnomen den verlangten Kasus und der Begleiter in keiner Lesart, meldet die Regel den Begleiter allein.
            if gr != Gruppe::Genitiv && !kon {
                begleiter_without_kasus(ctx, ws, j, prep, &obj, gr == Gruppe::Dativ);
            }
            continue;
        }
        // Ein finites Verb nach der Phrase spricht nur gegen eine Präpositionalphrase, wenn die Phrase Subjekt sein kann
        // (Nominativlesart). P2b (K15): Partizipien und Verben nach einer reinen Dativ- oder Akkusativphrase lassen die
        // Rektion unberührt („aus den Innenhof zurückgezogen“, „aus den Kräutergarten rief“).
        // Paket 16 (Ziel B): Das Verb nach der Phrase spricht nur dann gegen eine Präpositionalphrase, wenn das Wort auch Adverb oder
        // Subjunktion sein kann („seit die Frau kam“, „um die 100“). Eine reine Präposition („mit Ihre Agentur kann ich …“) bindet ihre Phrase.
        // Nur für die Präpositionen der Liste P16_REINE_PRAEP und nicht, wenn die Phrase mit einem Relativpronomen nach
        // Komma beginnt („…, mit der Berthold die Zeichnung übertrug“).
        let reine_praep = !kon
            && gr != Gruppe::Genitiv
            && P16_REINE_PRAEP.contains(&prep.lower().as_ref())
            && !prep
                .an
                .iter()
                .any(|a| a.tag.starts_with("ADV") || a.tag.starts_with("KON"))
            && !crate::rules::families::kongruenz::np::relativ_praep_teilsatz(
                ctx.text, ws, obj.start,
            );
        if ls.iter().any(|l| l.kasus == Kasus::Nom)
            && super::verb_after_fin(ws, obj.end)
            && !second_verb_is_infinitiv(ws, j, obj.end)
            && !reine_praep
        {
            continue;
        }
        // Heuristisch (kein Normbeleg im Auszug): Subjunktions- oder Infinitivlesart (um … zu, ohne … zu). Ein Verb oder „zu“ im
        // Teilsatz schließt sie oben aus. P2b (K15): ohne Verb bleibt die Präposition („ging um dem Tisch herum“); nur eine
        // Phrase am Teilende mit folgendem Komma ist ein Infinitiv- oder Nachtrag und bleibt ohne Befund.
        // RP-K (Fachurteil G27): „seit“ hat keine Infinitivlesart (Präposition „Er wohnt seit diesen Monat hier.“).
        let seit = prep.text.eq_ignore_ascii_case("seit");
        let infinitivpraep = matches!(prep.lower().as_ref(), "um" | "ohne" | "statt" | "anstatt");
        if ((kon && !seit && obj.end == ws.len()) || infinitivpraep) && boundary == Boundary::Comma
        {
            continue;
        }
        // P2b (K15): „zu“ als Gradadverb vor einem Mengenwort („durch zu viele Schluchten“) ist keine Präposition.
        if prep.lower().as_ref() == "zu"
            && ws.get(j + 1).is_some_and(|n| {
                matches!(
                    n.lower().as_ref(),
                    "viel"
                        | "viele"
                        | "vielen"
                        | "vieles"
                        | "wenig"
                        | "wenige"
                        | "wenigen"
                        | "sehr"
                )
            })
        {
            continue;
        }
        // P2b (K15): „um der Menschheit willen“ (Genitivfügung), Infinitiv nach der Phrase („einen Brief zu schreiben“: die Phrase
        // ist Argument des Infinitivs) und Bindestrichkomposita („dieser Papst- und Rom-Frage“) lösen nichts aus.
        // Paket 13 (Ziel B): Dativpräposition, davor ein eindeutig finites Verb im Hauptsatz und danach nur ein Infinitiv ohne „zu“
        // („Ich kann mit meine Freunde spielen“): der Infinitiv hat das Hauptverb; die Phrase gehört zur Präposition.
        // Kopula- und Werdensinfinitive („zu einer Nessel werden“) bleiben ausgenommen (Prädikativ mit zu).
        let kopula_inf = ws.get(obj.end).is_some_and(|n| {
            n.an.iter().any(|a| {
                a.tag.starts_with("VER:")
                    && matches!(&*a.lemma, "werden" | "sein" | "bleiben" | "scheinen")
            })
        });
        let infinitiv_des_hauptsatzes = gr == Gruppe::Dativ
            && !kopula_inf
            && second_verb_is_infinitiv(ws, j, obj.end)
            && !(obj.end..(obj.end + 3).min(ws.len()))
                .any(|k| ws.get(k).is_some_and(|w| w.text == "zu"));
        if !infinitiv_des_hauptsatzes
            && (ws.get(obj.end).is_some_and(|n| n.text == "willen")
                || (obj.end..(obj.end + 2).min(ws.len())).any(|k| {
                    ws.get(k).is_some_and(|w| {
                        w.text == "zu"
                            || w.an
                                .iter()
                                .any(|a| a.tag.starts_with("VER:") && a.tag.contains("INF"))
                    })
                }))
        {
            continue;
        }
        // Nur Genitiv: Genitivattribut oder Genitivkette, keine Präpositionalphrase (bei Dativ-/Akkusativgruppe).
        if gr != Gruppe::Genitiv && ls.iter().all(|l| l.kasus == Kasus::Gen) {
            continue;
        }
        // Subjunktion mit Nominativ oder Pronomen: keine Präposition.
        // RK24-P16: „ohne“ mit mir, dir oder ihm („ohne dir“) ist keine Subjunktion: ein zu-Infinitiv oder ein Verb im Teilsatz nach dem Wort
        // ist oben schon ausgeschlossen. Andere Pronomen und Phrasen bleiben ausgeschlossen.
        let ohne_dativpronomen = prep.lower().as_ref() == "ohne"
            && gr == Gruppe::Akkusativ
            && eindeutiges_einkasus_pronomen(ws, &obj)
            && word_dativ(ws, &obj);
        if kon && (ls.iter().any(|l| l.kasus == Kasus::Nom) || (obj.pron && !ohne_dativpronomen)) {
            continue;
        }
        let (kasus, target) = match gr {
            Gruppe::Dativ => (Kasus::Dat, "DAT"),
            Gruppe::Akkusativ => (Kasus::Akk, "AKK"),
            Gruppe::Genitiv => (Kasus::Gen, "GEN"),
        };
        let erfuellt = ls
            .iter()
            .any(|l| l.kasus == kasus || (gr == Gruppe::Genitiv && l.kasus == Kasus::Dat));
        if erfuellt {
            continue;
        }
        // Phrase ohne Begleiter: passt das Kopfnomen zum regierten Kasus (mit passender Zahl), liegt der Fehler beim Adjektiv
        // (OG-DE-KONGRUENZ-0004); dann meldet diese Regel nichts.
        let without_begleiter = !ws
            .get(obj.start)
            .is_some_and(|w| w.an.iter().any(|a| np::is_det(&a.tag)));
        if without_begleiter
            && np::nomen_has_kasus_with_number(ws, &obj, kasus, gr == Gruppe::Genitiv)
        {
            continue;
        }
        let (Some(erstes), Some(letztes)) = (ws.get(obj.start), ws.get(obj.end.saturating_sub(1)))
        else {
            continue;
        };
        if ctx
            .text
            .get(letztes.end as usize..)
            .is_some_and(|r| r.starts_with(['-', '–', '\u{2011}']))
        {
            continue;
        }
        let phrase = ctx
            .text
            .get(erstes.start as usize..letztes.end as usize)
            .unwrap_or("")
            .to_string();
        let mut ersatz = np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &ls, target);
        let word_text = ws.get(obj.start).map_or("", |w| w.text);
        // GLP4-025 (Runde 2): Ersatz eines Einkasus-Pronomens ohne Synthese aus der festen Pronomentabelle (mich → mir, dich → dir …).
        if ersatz.is_empty() && obj.pron && obj.end == obj.start + 1 && gr != Gruppe::Genitiv {
            ersatz.extend(
                super::sicher::pronomen_replacement(word_text, gr == Gruppe::Dativ)
                    .iter()
                    .map(|f| f.to_string()),
            );
        }
        // Paket 17R: Uhrzeit mit „um“: „um einer Uhr“ ist „um ein Uhr“ (Zahlwort „ein“, RK-G1-051), nicht „um eine Uhr“ (Akkusativ des Nomens).
        if kl == "um"
            && obj.end == obj.start + 2
            && letztes.lower().as_ref() == "uhr"
            && matches!(
                word_text.to_lowercase().as_str(),
                "einer" | "einem" | "eine" | "einen" | "eines"
            )
        {
            ersatz = vec![format!(
                "{} {}",
                if erstes.first_upper() { "Ein" } else { "ein" },
                letztes.text
            )];
        }
        // Paket 17R: Trägt der Begleiter schon eine Dativ-Plural-Lesart (\"den\", \"meinen\") und steht das Nomen im Singular, ist neben der Singularkorrektur
        // des Begleiters (\"dem Hund\") die Pluralkorrektur des Nomens (\"den Hunden\") plausibel; beide stehen als Vorschläge da.
        if gr == Gruppe::Dativ
            && !obj.pron
            && obj.end == obj.start + 2
            && !ersatz.is_empty()
            && ls.iter().all(|l| !l.plural)
        {
            if let (Some(det), Some(nomen)) = (ws.get(obj.start), ws.get(obj.start + 1)) {
                if det
                    .an
                    .iter()
                    .any(|a| np::is_det(&a.tag) && a.tag.contains(":DAT:PLU"))
                {
                    for a in nomen
                        .an
                        .iter()
                        .filter(|a| np::is_nomen(&a.tag) && a.tag.contains(":SIN:"))
                    {
                        let Some(target_tag) = crate::rules::families::kongruenz::np::tag_with(
                            &a.tag, "DAT", "PLU", None,
                        ) else {
                            continue;
                        };
                        for nf in crate::rules::families::kongruenz::np::forms(
                            ctx.lex,
                            &a.lemma,
                            &target_tag,
                        ) {
                            let p = format!("{} {}", det.text, nf);
                            let attested = ctx
                                .lex
                                .analyze(&nf, false, ctx.region)
                                .candidates
                                .iter()
                                .any(|x| x.tag.contains(":PLU:") && x.lemma == a.lemma);
                            if attested
                                && nf != nomen.text
                                && !ersatz.contains(&p)
                                && ersatz.len() < 4
                            {
                                ersatz.push(p);
                            }
                        }
                    }
                }
            }
        }
        let erster = ersatz.first().map_or("", |s| s.as_str());
        let case = match gr {
            Gruppe::Dativ => "den Dativ",
            Gruppe::Akkusativ => "den Akkusativ",
            Gruppe::Genitiv => "den Genitiv",
        };
        let certainty = if ersatz.len() > 1 {
            EditSafety::SuggestOnly
        } else if obj.end - obj.start > 1 {
            EditSafety::MultiToken
        } else {
            EditSafety::SingleToken
        };
        // PRUEFLISTE: GL2B-009, GLP4-012: KASUS-0003, Zweig 880 (Pronomen sie/es/uns/euch/ihr/Sie, Phrase ohne Begleiter, Genus unsicher).
        // GLP4-025 (Entscheidung 1): Personalpronomen mit nur einer Kasuslesart (ihn, mich, dich; ihm, mir, dir) sind eindeutig.
        // Ohne Ersatz (Synthese fehlt) bleibt der Pronomenzweig 880 (GLP4-025, Prüfliste).
        // GLP4-012 (Runde 2): „sie“, „es“ und „Sie“ nach einer Dativpräposition sind nie Dativ (Nominativ- oder Akkusativform); sicher.
        let sicher_einkasus = eindeutiges_einkasus_pronomen(ws, &obj) && !ersatz.is_empty();
        let certain_nom_akk = gr == Gruppe::Dativ
            && obj.pron
            && obj.end == obj.start + 1
            && matches!(word_text, "sie" | "es" | "Sie")
            && !ersatz.is_empty();
        let confidence = if sicher_einkasus || certain_nom_akk {
            900
        } else if obj.pron || without_begleiter || !np::genus_verlaesslich(ws, &obj) {
            880
        } else {
            900
        };
        let evidence = vec![
            ev("conjunction", prep.text),
            ev("anchor", &phrase),
            ev("expected", erster),
            ev("structure", case),
        ];
        let repl: Vec<Replacement> = ersatz
            .iter()
            .map(|v| Replacement {
                value: v.clone(),
                safety: certainty,
            })
            .collect();
        ctx.push(Finding {
            rule: regel,
            start: erstes.start,
            end: letztes.end,
            insertion: NO_INSERTION,
            related: vec![(prep.start, prep.end)],
            repl,
            konfidenz: confidence,
            evidence,
        });
    }
}

/// Paket 13 (Ziel B): Steht vor der Präposition schon ein eindeutig finites Verb im Hauptsatz (ohne einleitende Subjunktion), sind die
/// Verbformen nach der Phrase Infinitive („Ich kann mit andere Leute arbeiten“); die Phrase kann dann nicht Subjekt eines
/// zweiten finiten Verbs sein. Die Verbformen nach der Phrase müssen eine Infinitivlesart haben.
fn second_verb_is_infinitiv(ws: &[Wd], j: usize, ende: usize) -> bool {
    const SUBJUNKTIONEN: &[&str] = &[
        "weil", "dass", "daß", "ob", "wenn", "als", "obwohl", "damit", "falls", "nachdem", "bevor",
        "während", "sobald", "bis", "seit", "seitdem", "da", "sodass", "indem", "wie", "der",
        "die", "das", "welche", "welcher", "welches",
    ];
    let davor = ws.get(..j).unwrap_or(&[]);
    if davor
        .iter()
        .any(|w| SUBJUNKTIONEN.contains(&w.lower().as_ref()))
    {
        return false;
    }
    let certain_finit = davor.iter().any(|w| {
        let verb: Vec<_> = w.an.iter().filter(|a| a.tag.starts_with("VER")).collect();
        !verb.is_empty()
            && verb
                .iter()
                .all(|a| crate::rules::tags::finite(&a.tag).is_some())
    });
    if !certain_finit {
        return false;
    }
    let afterwards = ws.get(ende..).unwrap_or(&[]);
    afterwards
        .iter()
        .filter(|w| w.any_finite())
        .all(|w| w.an.iter().any(|a| a.tag.starts_with("VER:INF")))
}

/// Paket 16 (Ziel B): Begleiter nach reiner Präposition ohne den verlangten Kasus, Kopfnomen mit dem Kasus (OG-DE-KASUS-0003). Die
/// Phrase ist in sich nicht stimmig (`np::lesarten` leer): „mit die einheimischen Bekannten“, „zu mein Hause“. Nur
/// Präpositionen ohne Subjunktionslesart, Dativ oder Akkusativ, Artikel, Possessiv-, Demonstrativ- und
/// Indefinitbegleiter ohne Personalpronomenlesart im Kasus. Befund auf dem Begleiter, Konfidenz 850 (wahrscheinlich).
fn begleiter_without_kasus(
    ctx: &mut Ctx,
    ws: &[Wd],
    j: usize,
    prep: &Wd,
    obj: &np::Np,
    dativ: bool,
) {
    use crate::rules::families::kongruenz::np as knp;
    if obj.pron || obj.end < obj.start + 2 {
        return;
    }
    // Keine Subjunktionslesart der Präposition („seit“, „bis“, „um“, „ohne“): sie wäre keine Präpositionalphrase.
    if prep.an.iter().any(|a| a.tag.starts_with("KON")) {
        return;
    }
    let (mark, short, kasus) = if dativ {
        (":DAT:", "DAT", Kasus::Dat)
    } else {
        (":AKK:", "AKK", Kasus::Akk)
    };
    let Some(det) = ws.get(obj.start) else { return };
    let Some(kopf) = ws.get(obj.end.saturating_sub(1)) else {
        return;
    };
    let det_tags: Vec<&crate::rules::words::An> =
        det.an.iter().filter(|a| np::is_det(&a.tag)).collect();
    if det_tags.is_empty() || det_tags.iter().any(|a| a.tag.contains(mark)) {
        return;
    }
    // Relativ- und Genitivattribute: „dessen“/„deren“ richten sich nach dem Bezugswort, nicht nach dem folgenden Nomen; ein Begleiter, der
    // nur im Genitiv lesbar ist, steht vor dem Nomen als Genitivattribut („durch des letzteren Rüstungen“); Relativpronomen nach Komma.
    if matches!(det.lower().as_ref(), "dessen" | "deren" | "derer")
        || det_tags.iter().all(|a| a.tag.contains(":GEN:"))
    {
        return;
    }
    if crate::rules::families::kongruenz::np::relativ_praep_teilsatz(ctx.text, ws, obj.start) {
        return;
    }
    // Eine andere Lesart des Wortes im verlangten Kasus (Personalpronomen „ihr“, „sie“) macht die Phrase unklar.
    if det
        .an
        .iter()
        .any(|a| !np::is_det(&a.tag) && a.tag.contains(mark))
    {
        return;
    }
    // Kopfnomen: Gattungsname mit dem verlangten Kasus, vollständig im Lexikon (kein Kompositum aus der Zerlegung, kein Infinitivsubstantiv).
    if kopf.komp || !kopf.first_upper() || kopf.declared {
        return;
    }
    let head_lesarten: Vec<&crate::rules::words::An> = kopf
        .an
        .iter()
        .filter(|a| a.tag.starts_with("SUB:") && a.tag.contains(mark))
        .collect();
    if head_lesarten.is_empty()
        || kopf
            .an
            .iter()
            .any(|a| a.tag.ends_with(":INF") || a.tag.starts_with("EIG:"))
    {
        return;
    }
    // Zwischen Begleiter und Kopf nur Wörter mit attributiver Adjektivlesart (np_bei garantiert es); kein Nomen direkt dahinter.
    if ws
        .get(obj.end)
        .is_some_and(|n| n.first_upper() || n.an.iter().any(|a| np::is_nomen(&a.tag)))
    {
        return;
    }
    // Nach der Phrase kein Infinitiv oder „zu“ innerhalb von zwei Wörtern (Argument eines Infinitivs, „willen“): wie die Hauptregel,
    // einschließlich der Ausnahme „Dativpräposition, eindeutig finites Verb davor, danach nur Infinitive“ (Paket 13).
    let kopula_inf = ws.get(obj.end).is_some_and(|n| {
        n.an.iter().any(|a| {
            a.tag.starts_with("VER:")
                && matches!(&*a.lemma, "werden" | "sein" | "bleiben" | "scheinen")
        })
    });
    let infinitiv_des_hauptsatzes = dativ
        && !kopula_inf
        && second_verb_is_infinitiv(ws, j, obj.end)
        && !(obj.end..(obj.end + 3).min(ws.len()))
            .any(|k| ws.get(k).is_some_and(|w| w.text == "zu"));
    if !infinitiv_des_hauptsatzes
        && (ws.get(obj.end).is_some_and(|n| n.text == "willen")
            || (obj.end..(obj.end + 2).min(ws.len())).any(|k| {
                ws.get(k).is_some_and(|w| {
                    w.text == "zu"
                        || w.an
                            .iter()
                            .any(|a| a.tag.starts_with("VER:") && a.tag.contains("INF"))
                })
            }))
    {
        return;
    }
    // Ersatzformen: Begleiter im verlangten Kasus, Zahl und Genus vom Kopfnomen.
    let mut forms: Vec<String> = Vec::new();
    for a in &det_tags {
        for h in &head_lesarten {
            let (Some(nu), genus) = (knp::numerus_from(&h.tag), knp::genus_from(&h.tag)) else {
                continue;
            };
            let genus = genus.or_else(|| (nu == "PLU").then_some("MAS"));
            let Some(ziel) = knp::tag_with(&a.tag, short, nu, genus) else {
                continue;
            };
            for f in knp::forms(ctx.lex, &a.lemma, &ziel) {
                if f.as_str() == det.text || forms.contains(&f) {
                    continue;
                }
                if !knp::begleiter_tag(&a.tag) && !knp::stem_fits(det.text, &a.lemma, &f) {
                    continue;
                }
                forms.push(f);
            }
        }
    }
    if forms.is_empty() {
        return;
    }
    let Some(regel) = rule_index(super::ID_KASUS_0003) else {
        return;
    };
    let gross: Vec<String> = forms
        .iter()
        .map(|f| {
            if det.first_upper() {
                let mut z = f.chars();
                z.next().map_or(String::new(), |c| {
                    c.to_uppercase().collect::<String>() + z.as_str()
                })
            } else {
                f.clone()
            }
        })
        .take(4)
        .collect();
    let phrase = ctx
        .text
        .get(det.start as usize..kopf.end as usize)
        .unwrap_or("")
        .to_string();
    let unambiguous = gross.len() == 1;
    let repl: Vec<Replacement> = gross
        .iter()
        .map(|v| Replacement {
            value: v.clone(),
            safety: if unambiguous {
                EditSafety::SingleToken
            } else {
                EditSafety::SuggestOnly
            },
        })
        .collect();
    let fall = if dativ { "den Dativ" } else { "den Akkusativ" };
    let _ = kasus;
    ctx.push(Finding {
        rule: regel,
        start: det.start,
        end: det.end,
        insertion: NO_INSERTION,
        related: vec![(prep.start, prep.end)],
        repl,
        konfidenz: 850,
        evidence: vec![
            ev("conjunction", prep.text),
            ev("anchor", &phrase),
            ev("expected", &gross[0]),
            ev("structure", fall),
        ],
    });
    let _ = j;
}
