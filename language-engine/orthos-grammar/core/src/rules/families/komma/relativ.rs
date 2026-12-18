// W7-GrammatikEngine: Familie KOMMA, Relativsatzkommas OG-DE-KOMMA-0001 (Komma vor dem Relativsatz fehlt) und
// OG-DE-KOMMA-0002 (Komma nach dem Relativsatz fehlt), vorbehaltlich C0. Grundlagen: Q-N01 RW2024 § 73 E1 (eingeschobener
// Nebensatz steht links und rechts im Komma; Textauszug Z. 13788–13905; Beispiele Z. 13801–13822 mit Verbgruppe und
// Praeposition: „Die Dinge, von denen wir gehört haben“).
// Befund nur bei eindeutiger Lesart ("Mehrdeutigkeit ⇒ keine Meldung"):
//  - Bezugsnomen mit ausschliesslich substantivischen Analysen, Relativform mit passender Kongruenz (Tabelle liste.rs);
//    bei einer Praeposition zwischen Nomen und Relativform (D4b R4) steht das Komma vor der Praeposition;
//  - das Wort nach dem Pronomen: unbekannt, deklariert, Substantiv, Eigenname, Praeposition, flektiertes Attribut oder
//    (bei der/dem) Artikel- bzw. Determinierer-Lesart blockieren; Adverb, praedikatives Adjektiv und Personal- oder
//    Reflexivpronomen nicht; „dessen/deren“ (ohne Artikellesart) blockieren nicht (D4b R5);
//  - die Kopula „das war“ / „der ist“ ist ein Demonstrativpraedikat und kein Relativsatz;
//  - ein Hauptsatzverb steht ausserhalb des Relativsatzes (im selben Teilsatz, bei Satzzeichen-Abschluss im Satz);
//  - genau ein gueltiger Verbletzt-Kandidat; Partizip vor Hilfs- oder Modalverb endet den Relativsatz nicht; ein
//    Infinitiv (nicht eindeutig finit) vor Modal- oder Bewegungsverb ebenfalls nicht (D4b R3 „gekauft habe“,
//    „verkaufen wollen“).
// Komplexitaet je Kandidat: O(w) fuer den Teilsatz und die Satzpruefung; je Satz O(w^2) im ungünstigsten Fall.
use super::liste;
use super::lowercase;
use super::Part;
use crate::contract::{analysis_flags, Boundary, EditSafety, Kind, Replacement};
use crate::rules::clause::clearly_finite;
use crate::rules::lists;
use crate::rules::rede;
use crate::rules::tags;
use crate::rules::words::{An, Wd};
use crate::rules::{ev, rule_index, Ctx, Finding};
use std::rc::Rc;

/// Regel-IDs (Index wird zur Laufzeit ueber rule_index bestimmt, nie fest).
pub const ID_0001: &str = "OG-DE-KOMMA-0001";
pub const ID_0002: &str = "OG-DE-KOMMA-0002";

/// Konfidenzen (Tausendstel). Eingebettet: Verbletzt mit folgendem Hauptsatzverb (Certain, 900). Satzzeichen und
/// Satzende ohne folgendes Hauptsatzverb: Ambiguous (700), weil die Stichprobe im Romantext dort ueberwiegend
/// Fehlalarme ergab (siehe BERICHT der Aufgabe M2-D4). Die Schwelle 800 trennt Likely von Ambiguous.
const KONF_0001_EINGEBETTET: u16 = 900;
// GLP1-021 (Satzzeichen-Schluss) und GLP1-022 (Satzende): sicherer Teilzweig mit welch-, denen, deren, dessen (900). Rest 700
// (Kennung): der/die/das/den/dem sind Relativpronomen, Artikel oder Demonstrativ; die Lesart ist nicht sicher bestimmt.
const KONF_0001_SATZZEICHEN: u16 = 700;
const KONF_0001_SATZENDE: u16 = 700;
const KONF_0001_SICHER: u16 = 900;
const KONF_0002: u16 = 900;
/// Paket 8a: weiterführender Relativsatz mit Verbzweitstellung nach dem Bezugsnomen (ohne Verbletzt-Kandidaten): wahrscheinlicher
/// Fehler (E?), bis die Messung auf Autorentext und den dev-Romanen die Stufe bestätigt.
const KONF_0001_VERBZWEIT: u16 = 850;
/// Paket 11 (Punkt 5): KOMMA-0001 und -0002 in direkter Rede sind Hinweise (Art H) mit dieser Konfidenz (wie KONGRUENZ in Rede, P9 Nachrunde).
const KONF_REDE: u16 = 850;

/// Abschluss des Relativsatzes nach seinem finiten Verb.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Closing {
    /// Hauptsatzverb folgt unmittelbar (Index im Teilsatz), kein Komma dazwischen.
    Eingebettet(usize),
    /// Teilsatz endet nach dem Verb mit einem Satzzeichen (z. B. Komma), der Hauptsatz folgt danach.
    Satzzeichen,
    /// Relativsatz endet mit dem Satz.
    Satzende,
}

/// Eindeutiger Relativsatz: Index des finiten Verbs am Ende (v1) und sein Abschluss.
#[derive(Clone, Copy, Debug)]
struct Parse {
    v1: usize,
    schluss: Closing,
}

/// Prueft alle Teilsaetze eines Satzes auf Relativsatzkommas. Komplexitaet O(w^2) je Satz (w Woerter).
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    for (ci, part) in parts.iter().enumerate() {
        // Paket 11 (Punkt 5): Teilsätze in direkter Rede werden geprüft (Modus PA); Ausnahmen über rede_ausnahme am Befundort.
        for (j, r) in part.words.iter().enumerate() {
            if r.declared || r.an.is_empty() || !liste::is_relativform(r.text) {
                continue;
            }
            // F5b (rule version 6): „welch-“ is an indefinite pronoun here, not a relative pronoun.
            if indefinite_welch(part.words, j) {
                continue;
            }
            // Bezugsnomen: direkt davor (Komma fehlt), vor einer Praeposition (D4b R4: Komma vor der Praeposition),
            // oder letztes Wort des Teilsatzes davor (Komma steht).
            let prev = ci.checked_sub(1).and_then(|k| parts.get(k));
            let (nomen, ni, nwords, fehlt_komma, praepositional): (&Wd, usize, &[Wd], bool, bool) =
                if j >= 2 && part.words[j - 1].has_tag(|t| t.starts_with("PRP")) {
                    (&part.words[j - 2], j - 2, part.words, true, true)
                } else if j == 1 && part.words[0].has_tag(|t| t.starts_with("PRP")) {
                    let Some(p) = prev else { continue };
                    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Relativform am Teilsatzanfang braucht Komma davor als Bezug; sonst kein eindeutiger Bezug.
                    if p.boundary != Boundary::Comma || p.rede {
                        continue;
                    }
                    let Some(n) = p.words.last() else { continue };
                    (n, p.words.len() - 1, p.words, false, true)
                } else if j >= 1 {
                    (&part.words[j - 1], j - 1, part.words, true, false)
                } else {
                    let Some(p) = prev else { continue };
                    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Relativform am Teilsatzanfang braucht Komma davor als Bezug; sonst kein eindeutiger Bezug.
                    if p.boundary != Boundary::Comma || p.rede {
                        continue;
                    }
                    let Some(n) = p.words.last() else { continue };
                    (n, p.words.len() - 1, p.words, false, false)
                };
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Bezugsnomen mit nicht-substantivischer Lesart gilt als mehrdeutig.
            // Paket 10 (Punkt 5): ein unbekanntes kleingeschriebenes Bezugsnomen zählt mit seiner großgeschriebenen Lesart.
            // Paket 11 (Punkt 6, Entscheidung Opus 3): ein kleingeschriebenes Wort nach Artikel (+ Adjektiv) zählt mit seiner großgeschriebenen
            // Nomen-Lesart, auch wenn die Kleinschreibung eine Nicht-Nomen-Analyse trägt (wicht, hexe).
            // Paket 11 (Romangate, dev-Roman): „all das“ ist eine Demonstrativkonstruktion, kein Bezugsnomen („Und all das kaufte …“).
            if lowercase(nomen.text) == "all" {
                continue;
            }
            let after_artikel = artikel_before(nwords, ni);
            let lesarten = if nomen.an.is_empty() {
                gross_reference(ctx, nomen, after_artikel)
            } else if let Some(l) = liste::nomen_lesarten(nomen) {
                Some(l)
            } else if after_artikel {
                gross_reference(ctx, nomen, true)
            } else {
                None
            };
            let Some(lesarten) = lesarten else { continue };
            if !lesarten
                .iter()
                .any(|(num, gen)| liste::rel_fits(r.text, num, gen))
            {
                continue;
            }
            if blockiert_nach_pronomen(part.words, j, praepositional) {
                continue;
            }
            // Paket 14 (Nacharbeit K87): die Zahlen der Bezugsnomen-Lesarten entscheiden, ob ein Hauptsatzverb passt.
            let nums: Vec<&str> = lesarten.iter().map(|(num, _)| *num).collect();
            let Some(p) = parse_relativsatz(parts, ci, j, &nums) else {
                // Paket 8a: weiterführender Relativsatz mit Verbzweitstellung direkt nach dem Bezugsnomen („ein Esel, der war so klein“).
                // Ohne Komma davor ist das die Relativlesart; die Verbletzt-Suche findet dafür keinen Kandidaten.
                // Ein weiteres finites Verb ohne Konjunktion im Rest des Satzes macht die Lesart mehrdeutig (rest_ok, wie bei Verbletzt).
                if fehlt_komma
                    && !praepositional
                    && verbzweit_after_pronomen(part.words, j)
                    && rest_ok(parts, ci, j + 1)
                    && !verbzweit_excluded(part.words, j)
                {
                    let v = &part.words[j + 1];
                    if part.rede && rede_exception(ctx.text, nomen, r, v, after_artikel) {
                        continue;
                    }
                    let konf = if part.rede {
                        KONF_REDE
                    } else {
                        KONF_0001_VERBZWEIT
                    };
                    finding(
                        ctx,
                        ID_0001,
                        nomen,
                        konf,
                        Vec::new(),
                        vec![
                            ev("anchor", nomen.text),
                            ev("pronoun", r.text),
                            ev("verb", v.text),
                            ev("expected", "comma"),
                            ev("structure", "relative-v2"),
                        ],
                        part.rede,
                    );
                }
                continue;
            };
            let Some(v1) = part.words.get(p.v1) else {
                continue;
            };
            // Paket 11 (Punkt 5, DIREKTE-REDE §2 Modus PA, §3): Elision, Klitika und Anredeform der Figur lösen in Rede keinen Befund aus.
            if part.rede && rede_exception(ctx.text, nomen, r, v1, after_artikel) {
                continue;
            }
            let struktur = if praepositional {
                "prepositional"
            } else {
                "relative"
            };

            if fehlt_komma {
                let konf = if part.rede {
                    KONF_REDE
                } else {
                    match p.schluss {
                        Closing::Eingebettet(_) => KONF_0001_EINGEBETTET,
                        Closing::Satzzeichen => {
                            if certain_relativ(r.text) {
                                KONF_0001_SICHER
                            } else {
                                KONF_0001_SATZZEICHEN
                            }
                        }
                        Closing::Satzende => {
                            if certain_relativ(r.text) {
                                KONF_0001_SICHER
                            } else {
                                KONF_0001_SATZENDE
                            }
                        }
                    }
                };
                let mut evidence = vec![
                    ev("anchor", nomen.text),
                    ev("pronoun", r.text),
                    ev("verb", v1.text),
                    ev("expected", "comma"),
                    ev("structure", struktur),
                ];
                let mut related = Vec::new();
                if matches!(p.schluss, Closing::Eingebettet(_)) {
                    evidence.push(ev("pair", &format!("{}-{}", v1.start, v1.end)));
                    related.push((v1.start, v1.end));
                }
                finding(ctx, ID_0001, nomen, konf, related, evidence, part.rede);
            }

            if let Closing::Eingebettet(k) = p.schluss {
                let Some(v2) = part.words.get(k) else {
                    continue;
                };
                let mut evidence = vec![
                    ev("anchor", v1.text),
                    ev("pronoun", r.text),
                    ev("verb", v2.text),
                    ev("expected", "comma"),
                    ev("structure", struktur),
                ];
                let mut related = Vec::new();
                if fehlt_komma {
                    evidence.push(ev("pair", &format!("{}-{}", nomen.start, nomen.end)));
                    related.push((nomen.start, nomen.end));
                }
                finding(
                    ctx,
                    ID_0002,
                    v1,
                    if part.rede { KONF_REDE } else { KONF_0002 },
                    related,
                    evidence,
                    part.rede,
                );
            }
        }
    }
}

/// Paket 10 (Punkt 5, Esel-Satz mit kleinem „esel“): ein unbekanntes kleingeschriebenes Bezugsnomen ist für den Relativbezug das
/// großgeschriebene Wort; die Großschreibung bleibt ein eigener Befund (ORTHO). Gilt nur, wenn die Kleinschreibung keine Analyse hat
/// und die großgeschriebene Form nur Substantivlesarten mit eindeutigem Numerus (und Genus im Singular) trägt.
fn gross_reference(
    ctx: &Ctx,
    w: &Wd,
    nach_artikel: bool,
) -> Option<Vec<(&'static str, &'static str)>> {
    let first = w.text.chars().next()?;
    // Paket 11 (Punkt 6): eine Kleinform-Analyse schließt nur aus, wenn das Wort nicht nach Artikel (+ Adjektiv) steht.
    if w.declared || w.elided || !first.is_lowercase() || (!w.an.is_empty() && !nach_artikel) {
        return None;
    }
    let mut gross = String::with_capacity(w.text.len());
    gross.extend(first.to_uppercase());
    gross.push_str(&w.text[first.len_utf8()..]);
    let wa = ctx.lex.analyze(&gross, false, ctx.region);
    if wa.flags
        & (analysis_flags::DECLARED | analysis_flags::TRUNCATED | analysis_flags::UNKNOWN_WORD)
        != 0
    {
        return None;
    }
    let an: Vec<An> = wa
        .candidates
        .iter()
        .map(|c| An {
            lemma: Rc::clone(&c.lemma),
            tag: Rc::clone(&c.tag),
        })
        .collect();
    liste::lesarten_from(&an)
}

/// Paket 11 (Punkt 6): words[ni] steht direkt nach einem Artikel oder nach einem attributiven Adjektiv, dem ein Artikel vorangeht
/// („einen wicht“, „ein kleiner wicht“). O(1).
fn artikel_before(words: &[Wd], ni: usize) -> bool {
    let Some(v) = ni.checked_sub(1).and_then(|k| words.get(k)) else {
        return false;
    };
    if v.has_tag(|t| t.starts_with("ART")) {
        return true;
    }
    v.has_tag(|t| t.starts_with("ADJ"))
        && ni
            .checked_sub(2)
            .and_then(|k| words.get(k))
            .is_some_and(|a| a.has_tag(|t| t.starts_with("ART")))
}

/// Paket 11 (Punkt 5, DIREKTE-REDE §2 Modus PA und §3): In direkter Rede lösen Elision, Klitika, Apostroph-Elision und die Anredeform
/// („Euer Gnaden“) am Bezugsnomen, am Relativpronomen oder am Verb keinen Befund aus (Umgangssprache der Figur). O(W).
fn rede_exception(text: &str, nomen: &Wd, r: &Wd, v: &Wd, nach_artikel: bool) -> bool {
    // Ein Bezugsnomen nach Artikel ist ein Nomen („einen halt“), auch wenn sein Wortlaut eine Partikel der Rede ist.
    let nomen_kl = nomen.lower();
    let nomen_word = !nach_artikel
        && (rede::exception_word(&nomen_kl) || rede::ANREDE_FORMEN.contains(&&*nomen_kl));
    nomen_word
        || rede::apostroph_elision(text, nomen)
        || [r, v].iter().any(|w| word_exception(text, w))
}

fn word_exception(text: &str, w: &Wd) -> bool {
    let kl = w.lower();
    rede::exception_word(&kl)
        || rede::ANREDE_FORMEN.contains(&&*kl)
        || rede::apostroph_elision(text, w)
}

/// Paket 8a: Verbzweitstellung nach dem Relativpronomen words[j]: direkt danach folgt ein eindeutig finites Verb (kein Verbletzt).
/// Ohne Komma hinter dem Bezugsnomen ist das ein weiterführender Relativsatz; ein Demonstrativ braucht Satzanfang oder Satzzeichen.
fn verbzweit_after_pronomen(words: &[Wd], j: usize) -> bool {
    words
        .get(j + 1)
        .is_some_and(|v| !v.declared && clearly_finite(v))
}

/// Paket 8a (Gegenfälle der Verbzweit-Lesart): Ein Bezugswort am Teilsatzanfang („All das war …“) bildet eine Demonstrativ-Konstruktion,
/// und die Ausrufe-Konstruktion „Was für ein Tag das war“ ist ein Demonstrativprädikat (wie die Kopula-Ausnahme oben). Beides bleibt ohne Befund.
fn verbzweit_excluded(words: &[Wd], j: usize) -> bool {
    j < 2 || words[..j].iter().any(|w| lowercase(w.text) == "was")
}

/// Ein Befund mit Ersatz "Anker," (Einfuegung hinter dem Anker, MinimalInsert). Entfaellt, wenn die Regel fehlt.
fn finding(
    ctx: &mut Ctx,
    id: &str,
    anker: &Wd,
    konf: u16,
    related: Vec<(u32, u32)>,
    evidence: Vec<(String, String)>,
    rede: bool,
) {
    let Some(rule) = rule_index(id) else { return };
    let b = Finding {
        rule,
        start: anker.start,
        end: anker.end,
        insertion: anker.end,
        related,
        repl: vec![Replacement {
            value: format!("{},", anker.text),
            safety: EditSafety::MinimalInsert,
        }],
        konfidenz: konf,
        evidence,
    };
    // Paket 11 (Punkt 5): Befunde in direkter Rede sind Hinweise (Art H); der Erzähltext bleibt Fehler.
    if rede {
        ctx.push_with_kind(b, Kind::Hint);
    } else {
        ctx.push(b);
    }
}

/// F5b: `words[j]` is a form of „welch-“ inside a clause that a subjunction opens and whose only finite verb stands at its end
/// („…, dass die Nachbarin welche hatte“, „Wenn die Nachbarin welche hat, …“). The verb belongs to the subjunction, so a relative
/// clause behind the noun would have no verb: „welch-“ is the indefinite pronoun (grammis, „Indefinit-Pronomen“: „… hatten wir
/// welche.“).
fn indefinite_welch(words: &[Wd], j: usize) -> bool {
    let Some((last, inner)) = words.split_last() else {
        return false;
    };
    j >= 1
        && j < inner.len()
        && words[j].an.iter().any(|a| &*a.lemma == "welch")
        && words[0].an.iter().any(|a| a.tag.starts_with("KON:UNT"))
        && last.any_finite()
        && !inner.iter().any(clearly_finite)
}

/// GLP1-021/022: Relativpronomen ohne Artikel- oder Demonstrativlesart (§ 73 E1, Beispiel „Die Dinge, von denen …“).
fn certain_relativ(form: &str) -> bool {
    matches!(
        &*lowercase(form),
        "welche" | "welcher" | "welches" | "welchen" | "welchem" | "denen" | "deren" | "dessen"
    )
}

/// Blockade nach dem Relativpronomen words[j] (siehe Kopf). true = kein Befund.
/// Komplexitaet O(w) je Aufruf (Schleife bis zum ersten Nicht-Adverb).
fn blockiert_nach_pronomen(words: &[Wd], j: usize, praep: bool) -> bool {
    let Some(r) = words.get(j) else { return true };
    let form = r.text;
    // dessen/deren: reine Relativ- bzw. Genitivform ohne Artikellesart (D4b R5): kein Nominalrest blockiert.
    let only_pronomen = matches!(form, "dessen" | "deren");
    // der/dem: Artikel- und Genitivartikel-Lesart moeglich (Abnahme: Artikel-Lesart vor Nomen bleibt blockiert).
    let artikel_gefahr = matches!(form, "der" | "dem");
    // GLP1-021 (Runde 2): ein klar finites Verb direkt nach dem Pronomen, dem ein Nominativ-Subjekt folgt („den suchten wir“),
    // ist ein Verbzweitsatz mit Demonstrativ im Vorfeld; ein Relativsatz wäre verbletzt („den wir suchten“).
    if !only_pronomen
        && words.get(j + 1).is_some_and(clearly_finite)
        && words
            .get(j + 2)
            .is_some_and(|x| x.has_tag(|t| t.starts_with("PRO:PER:NOM")))
    {
        return true;
    }
    // GLP1-021 (Runde 2): den, dem und denen sind nie Subjekt. Ein klar finites Verb direkt danach ist ohne Subjekt kein
    // Relativsatz, sondern ein Demonstrativ („… den suchten, der ihr nahe war“).
    if matches!(form, "den" | "dem" | "denen") && words.get(j + 1).is_some_and(clearly_finite) {
        return true;
    }
    for (k, w) in words.iter().enumerate().skip(j + 1) {
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): unbekanntes oder deklariertes Wort direkt nach dem Pronomen: Lesart nicht pruefbar.
        if w.declared || w.an.is_empty() {
            return true;
        }
        if only_pronomen {
            return false;
        }
        // Nach einer Praeposition vor dem Relativpronomen ist ein folgender Artikel eine Nominalgruppe („in den seinen“).
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Artikel oder Determinierer nach Praeposition und Pronomen: Nominalgruppe (in den seinen).
        if praep && w.has_tag(|t| tags::any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "PRO:IND"])) {
            return true;
        }
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): der/dem vor Praepositionalgruppe mit Substantiv- oder Attributkopf: Artikel-Nominalgruppe.
        if w.has_tag(|t| t.starts_with("PRP")) {
            // Praepositionalgruppe: bei der/dem blockieren, wenn vor dem Verb ein Substantiv folgt (Genitiv- oder
            // Dativkopf der Artikel-Lesart); eine Nominalgruppe mit zwei Substantiven oder Attribut blockiert immer
            // („den zum Schlag erhobenen Arm“). Sonst ist das Pronomen Relativpronomen (D4b R1, R2).
            // GLP1-021 (Runde 2): „den“ als Artikel (Dativ- oder Akkusativgruppe mit Präpositionalgruppe und Substantiv vor dem Verb,
            // „zu den in Unordnung umherliegenden Strohgarben gefunden“, „den im Kreise Zunächstwohnenden überbringen sollte“).
            return ((artikel_gefahr || form == "den") && substantiv_before_verb(words, k))
                || head_after_pp(words, k);
        }
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Substantiv oder Eigenname direkt nach dem Pronomen: Artikel (den Mann), kein Relativpronomen.
        if w.has_tag(|t| tags::any_prefix(t, &["SUB", "EIG"])) {
            return true;
        }
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): flektiertes Attribut nach dem Pronomen gehoert zu einer Artikel-Nominalgruppe (den zum Schlag erhobenen Arm).
        if w.has_tag(attributiv)
            || (w.has_tag(|t| t.starts_with("VER:PA")) && ending_inflected(w.text))
        {
            return true;
        }
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): der/dem gefolgt von Artikel oder Determinierer: Nominalgruppe, kein Relativpronomen.
        if artikel_gefahr
            && w.has_tag(|t| tags::any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "PRO:IND"]))
        {
            return true;
        }
        // Adverbien und praedikative Adjektive/Partizipien davor ("schwer errungene Muße") sind kein Abbruch.
        if w.has_tag(|t| {
            t.starts_with("ADV")
                || (t.contains(":PRD") && (t.starts_with("ADJ") || t.starts_with("PA")))
        }) {
            continue;
        }
        return false;
    }
    false
}

/// Ein Substantiv vor dem ersten finit lesbaren Wort (Genitiv- oder Dativkopf einer Praepositionalgruppe). O(w).
/// Unbekannte grossgeschriebene Woerter gelten als Substantive (Komposita wie „Kastanienallee“ fehlen im Lexikon).
fn substantiv_before_verb(words: &[Wd], k: usize) -> bool {
    for w in words.iter().skip(k + 1) {
        if w.has_tag(attributiv) {
            continue;
        }
        if w.any_finite() {
            return false;
        }
        if w.has_tag(|t| t.starts_with("SUB"))
            || (w.an.is_empty() && !w.declared && w.first_upper())
        {
            return true;
        }
    }
    false
}

/// Flektiertes Attribut: Adjektiv oder Partizip ohne praedikative Lesart, mit Kasustag oder erkennbarer Endung
/// („umherliegenden“). O(K).
fn flektiertes_attribut(w: &Wd) -> bool {
    w.has_tag(attributiv)
        || (w.has_tag(|t| {
            (t.starts_with("ADJ") || t.starts_with("PA") || t.starts_with("VER:PA"))
                && !t.contains(":PRD")
        }) && ending_inflected(w.text))
        || (w.an.is_empty() && !w.declared && !w.first_upper() && ending_inflected(w.text))
}

/// Nominalgruppe nach einer Praepositionalgruppe vor dem Verb: ein flektiertes Attribut vor einem Substantiv bildet
/// einen Nominalkopf mit der Praepositionalgruppe als Innenstruktur („den zum Schlag erhobenen Arm“) und blockiert.
/// Substantive innerhalb der Praepositionalgruppe allein blockieren nicht („die statt Geld Blumen kauft“). O(w).
fn head_after_pp(words: &[Wd], k: usize) -> bool {
    let mut attribut = false;
    for w in words.iter().skip(k + 1) {
        if w.any_finite() && !flektiertes_attribut(w) {
            break;
        }
        if attribut && w.has_tag(|t| t.starts_with("SUB")) {
            return true;
        }
        if flektiertes_attribut(w) {
            attribut = true;
        }
    }
    false
}

/// Reine Praeposition: alle Analysen sind PRP. Wörter wie „laut“ oder „statt“ mit Adjektiv- bzw. Adverblesart zählen nicht.
fn pure_praeposition(w: &Wd) -> bool {
    !w.an.is_empty() && w.an.iter().all(|a| a.tag.starts_with("PRP"))
}

/// Flektiertes, nicht praedikatives Adjektiv oder Partizip (Kasusendung erkennbar): ein Attribut des Nominals.
fn attributiv(t: &str) -> bool {
    let inflected = [":AKK:", ":DAT:", ":GEN:", ":NOM:"]
        .iter()
        .any(|c| t.contains(c));
    let adjektivisch = t.starts_with("ADJ")
        || t.starts_with("PA1")
        || t.starts_with("PA2")
        || t.starts_with("VER:PA1")
        || t.starts_with("VER:PA2");
    adjektivisch && !t.contains(":PRD") && inflected
}

/// Flektierte Endung eines Partizips (-e, -en, -em, -er, -es): attributiver Gebrauch ("errungene Muße").
fn ending_inflected(s: &str) -> bool {
    ["e", "en", "em", "er", "es"]
        .iter()
        .any(|e| s.len() > e.len() + 2 && s.ends_with(e))
}

/// Konjunktion oder Fragewort: beendet die Suche nach dem Verbletzt-Ende und begrenzt die Satzrestpruefung.
/// Infinitiv-Einleitungen (KON:INF wie „statt“, „ohne“) zaehlen nicht als Konjunktion (D4b R2).
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Konjunktion oder Fragewort beendet den Relativsatz; KON:INF (Infinitiveinleitung) ausgenommen.
fn konjunktion_or_question(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| a.tag.starts_with("KON") && !a.tag.starts_with("KON:INF"))
        || lists::has(lists::INTERROGATIVES, &lowercase(w.text))
}

/// Eindeutig finites Verb: eine finite Lesart und keine infiniten Lesarten (INF, PA, EIZ) oder Nominal- bzw.
/// Adverbiallesarten. Ein Verbzusatz (Tag ZUS) ist keine Gegenlesart, weil er kein Praedikat bilden kann.
/// Komplexitaet O(K) mit K Analysen.
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): nur eindeutig finite Verben (keine Infinit-, Partizip- oder Nominallesart) gelten als Verbletzt.
fn unambiguous_finit(w: &Wd) -> bool {
    w.any_finite()
        && !w.an.iter().any(|a| {
            tags::nonfinite_verb(&a.tag) || (tags::clearly_cat(&a.tag) && !a.tag.starts_with("ZUS"))
        })
}

/// Folgeverb (Hauptsatzverb nach dem Relativsatz): eindeutig finit, oder finit mit praedikativer Lesart ohne
/// Infinitivlesart („gehört dem Nachbarn“). O(K).
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Folgeverb nur eindeutig finit oder praedikativ ohne Infinitivlesart.
fn folgeverb(w: &Wd) -> bool {
    unambiguous_finit(w)
        || (w.any_finite()
            && w.an.iter().any(|a| a.tag.contains(":PRD"))
            && !w.an.iter().any(|a| a.tag.starts_with("VER:INF")))
}

/// Hilfs- oder Modalverb (eine Lesart genuegt).
fn hilfs_or_modal(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| a.tag.starts_with("VER:AUX") || a.tag.starts_with("VER:MOD"))
}

/// Partizip-Lesart (PA2 oder Partizip als VER:PA2).
fn partizip(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| a.tag.starts_with("PA2") || a.tag.starts_with("VER:PA2"))
}

/// Infinitiv-Lesart (VER:INF, auch mit Modal- oder Hilfsverb-Kennzeichen).
fn infinitiv(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("VER:INF")
            || a.tag.starts_with("VER:MOD:INF")
            || a.tag.starts_with("VER:AUX:INF")
    })
}

/// Eindeutiger Relativsatz nach words[j]. Kandidat ist jedes finit lesbare Wort bis zum ersten eindeutig finiten
/// Wort. Liefert nur dann einen Treffer, wenn genau ein Kandidat gueltig ist. Komplexitaet O(w) Kandidaten je Aufruf.
fn parse_relativsatz(teile: &[Part], ci: usize, j: usize, nums: &[&str]) -> Option<Parse> {
    let words = &teile.get(ci)?.words;
    let mut hit: Vec<Parse> = Vec::new();
    for k in (j + 1)..words.len() {
        let w = words.get(k)?;
        if w.declared || konjunktion_or_question(w) {
            break;
        }
        let unambiguous = unambiguous_finit(w);
        // Ein Wort nach einer Praeposition oder nach „zu“ ist kein Verbletzt („für verletzt erklärt“, „zu nehmen hatte“).
        // P6a (Beurteilung KOMMA-0002, „vor dem Betreten vermisst“): ein Wort direkt nach einem Artikel ist ein Nomen (auch ein
        // substantivierter Infinitiv), kein Verbletzt; das Relativpronomen selbst (j) ist davon ausgenommen.
        let nach_artikel = k >= j + 2
            && words
                .get(k - 1)
                .is_some_and(|v| v.an.iter().any(|a| a.tag.starts_with("ART")));
        let before_praep_or_zu = (k >= 1
            && words
                .get(k - 1)
                .is_some_and(|v| pure_praeposition(v) || v.text == "zu"))
            || nach_artikel;
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Wort nach Praeposition oder zu ist kein Verbletzt (fuer verletzt erklaert, zu nehmen hatte).
        if (unambiguous || w.any_finite())
            && !before_praep_or_zu
            && candidate_valid(teile, ci, j, k)
        {
            if let Some(schluss) = abschluss(
                teile,
                ci,
                k,
                nums,
                words[j].text.eq_ignore_ascii_case("die"),
            ) {
                hit.push(Parse { v1: k, schluss });
            }
        }
        if unambiguous {
            break;
        }
    }
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): mehr als ein gueltiger Verbletzt-Kandidat ist mehrdeutig; kein Befund.
    if hit.len() == 1 {
        hit.pop()
    } else {
        None
    }
}

/// Zusaetzliche Gueltigkeit eines Verbkandidaten words[k] fuer den Relativsatz nach words[j]: keine Kopula direkt
/// nach dem Pronomen (Demonstrativpraedikat), und ein finit lesbares Hauptsatzverb ausserhalb des Relativsatzes.
fn candidate_valid(teile: &[Part], ci: usize, j: usize, k: usize) -> bool {
    let Some(teil) = teile.get(ci) else {
        return false;
    };
    let Some(v1) = teil.words.get(k) else {
        return false;
    };
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Kopula direkt nach dem Pronomen (das war): Demonstrativpraedikat, kein Relativsatz.
    if k == j + 1 && v1.an.iter().any(|a| liste::kopula(&a.lemma)) {
        return false;
    }
    // Ohne Komma davor: das Hauptsatzverb steht im selben Teilsatz. Wird der Relativsatz durch ein Satzzeichen
    // geschlossen, darf es im folgenden Teilsatz stehen (Satzende: nur im selben Satz wie oben).
    let satzzeichen_afterwards = k + 1 == teil.words.len()
        && !matches!(teil.boundary, Boundary::SentenceEnd | Boundary::None);
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): ohne Satzzeichen-Abschluss muss das Hauptsatzverb im selben Teilsatz ausserhalb des Relativsatzes stehen.
    if j >= 1 && !satzzeichen_afterwards {
        return teil
            .words
            .iter()
            .enumerate()
            .any(|(i, w)| (i < j || i > k) && w.any_finite() && !w.declared);
    }
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): bei Satzzeichen-Abschluss darf das Hauptsatzverb im Folgeteilsatz stehen (Satzbau-Heuristik).
    teile.iter().enumerate().any(|(c, t)| {
        t.words
            .iter()
            .enumerate()
            .any(|(i, w)| !(c == ci && i >= j && i <= k) && w.any_finite() && !w.declared)
    })
}

/// Abschluss fuer das finite Verb words[k]: Satzende oder Satzzeichen (nur bei eindeutig finitem Verb) oder ein
/// Folgeverb direkt danach, das keine Verbgruppe mit dem Relativverb bildet (Partizip vor Hilfs-/Modalverb, D4b R3).
fn abschluss(
    teile: &[Part],
    ci: usize,
    k: usize,
    nums: &[&str],
    plural_the: bool,
) -> Option<Closing> {
    let teil = teile.get(ci)?;
    let words = &teil.words;
    let v1 = words.get(k)?;
    if k + 1 == words.len() {
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Satzende oder Satzzeichen nur nach eindeutig finitem Verb; mehrdeutige Form: kein Befund.
        // Paket 18 Teil B (B1-Rest): Plural-Relativpronomen („Die Kinder die dort spielen, lachen“): Die Pluralform des Verbs am Ende eines
        // Relativsatzes ist finit, auch wenn sie als Infinitiv lesbar ist; ein Relativsatz braucht ein Finitum, und davor steht kein weiteres.
        let plural_finit = plural_the
            && nums.contains(&"PLU")
            && v1.an.iter().any(|a| {
                tags::finite(&a.tag).is_some_and(|f| f.person == b'3' && f.number == "PLU")
            })
            && words[..k]
                .last()
                .is_some_and(|v| v.text != "zu" && !v.has_tag(|t| t.starts_with("PRP")))
            && !words[..k]
                .iter()
                .rev()
                .take_while(|v| !v.has_tag(|t| t.starts_with("ART") || t.starts_with("SUB")))
                .any(|v| v.any_finite() || infinitiv(v) || partizip(v));
        if !unambiguous_finit(v1) && !plural_finit {
            return None;
        }
        let letzter = ci + 1 == teile.len();
        let satzende = matches!(teil.boundary, Boundary::SentenceEnd | Boundary::None);
        return Some(if letzter && satzende {
            Closing::Satzende
        } else {
            Closing::Satzzeichen
        });
    }
    let v2 = words.get(k + 1)?;
    // Paket 14 (Nacharbeit K87): ein finites Hilfsverb mit passender Zahl ist das Hauptsatzverb, auch mit Infinitivlesart
    // („Die Leute die ihn angreifen werden verletzt“: werden ist Hauptsatzverb).
    let hauptverb_hilfs = hilfsverb_finit(v2) && finit_matching(v2, nums);
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): nach dem Verb muss ein Folgeverb stehen; der Restsatz darf kein eindeutig finites Verb haben.
    // Paket 18 Teil B (B1-Rest): Pluralform mit Infinitivlesart als Hauptsatzverb nach einem Hilfsverb des Relativsatzes („die er gekauft hat passen“).
    let plural_haupt = nums.contains(&"PLU")
        && !nums.contains(&"SIN")
        && hilfsverb_finit(v1)
        && !v1.an.iter().any(|a| &*a.lemma == "werden")
        && finit_matching(v2, nums)
        && !partizip(v2);
    if v2.declared
        || !(folgeverb(v2) || hauptverb_hilfs || plural_haupt)
        || !rest_ok(teile, ci, k + 1)
    {
        return None;
    }
    // (c) Paket 14 (Nacharbeit K87): ein finites Hilfsverb vor einem Partizip, dem im Hauptsatz kein finites Verb mit passender
    // Zahl folgt, gehört zur Hauptsatzgruppe („werden verletzt“); es schließt den Relativsatz nicht. Mit Verb „wird verletzt ihn“ (3. Sg.
    // passend zum Bezugsnomen) bleibt das Hilfsverb Verbletzt.
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Hilfsverb vor Partizip ohne passendes Hauptsatzverb ist kein Relativsatzende.
    if hilfsverb_finit(v1) && partizip(v2) && v2.any_finite() && !finit_matching(v2, nums) {
        return None;
    }
    // (a) Partizip vor Hilfs- oder Modalverb: das Hilfs- oder Modalverb ist das Verbletzt („erweckt hatte“).
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Partizip vor Hilfs- oder Modalverb: das Hilfsverb ist Verbletzt (erweckt hatte).
    if partizip(v1) && hilfs_or_modal(v2) {
        return None;
    }
    // (b) Infinitiv- oder mehrdeutige Form vor Modal- oder Verbgruppenverb: das Folgeverb ist das Verbletzt („verkaufen wollen“).
    // Folgegruppe: Modalverb, Verbgruppenverb oder Futur-/Passiv-„werden“ (würden, werden) nach einer Infinitivform.
    let sequence_group = v2.an.iter().any(|a| {
        a.tag.starts_with("VER:MOD") || liste::verbgruppe(&a.lemma) || &*a.lemma == "werden"
    });
    // Paket 14 (Nacharbeit K87): Futur-„werden“ schließt den Relativsatz nur, wenn direkt danach ein finites Hauptsatzverb mit
    // passender Zahl steht oder eine Konjunktion folgt, die einen weiteren Teilsatz anschließt („… würden und die ich …“). Fehlt beides
    // („angreifen werden verletzt“), ist das Infinitiv- bzw. Verbfeld das Relativsatzende.
    let futur_possible = !v2.an.iter().any(|a| &*a.lemma == "werden")
        || words
            .get(k + 2)
            .is_none_or(|v3| finit_matching(v3, nums) || konjunktion_or_question(v3));
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): mehrdeutiger Infinitiv vor Modal-, Verbgruppen- oder werden-Verb: Folgeverb ist Verbletzt.
    if infinitiv(v1) && !unambiguous_finit(v1) && sequence_group && futur_possible {
        return None;
    }
    Some(Closing::Eingebettet(k + 1))
}

/// Paket 14 (Nacharbeit K87): finite Lesart (Vollverb oder Hilfsverb) mit Person 3 und einer Zahl aus den Lesarten des
/// Bezugsnomens; ein solches Wort kann das Hauptsatzverb nach dem Relativsatz sein. O(K) mit K Analysen.
fn finit_matching(w: &Wd, nums: &[&str]) -> bool {
    !w.declared
        && w.an.iter().any(|a| {
            tags::finite(&a.tag).is_some_and(|f| f.person == b'3' && nums.contains(&f.number))
        })
}

/// Paket 14 (Nacharbeit K87): finite Hilfsverblesart (VER:AUX mit Person und Zahl), also werden, haben oder sein. O(K).
fn hilfsverb_finit(w: &Wd) -> bool {
    !w.declared
        && w.an
            .iter()
            .any(|a| a.tag.starts_with("VER:AUX:") && tags::finite(&a.tag).is_some())
}

/// Nach dem Hauptsatzverb darf im ganzen Satz kein eindeutig finites Verb ohne vorangehende Konjunktion oder
/// Fragewort stehen; sonst waere die gewaehlte Lesart nicht moeglich. Komplexitaet O(w) je Satz.
fn rest_ok(teile: &[Part], ci: usize, v2: usize) -> bool {
    let Some(teil) = teile.get(ci) else {
        return false;
    };
    // Paket 11 (Punkt 5): In direkter Rede endet der Restsatz mit der Rede. Der Begleitsatz („sagte sie“) ist kein Teil der Rede.
    let further = if teil.rede {
        teile.iter().skip(ci + 1).take_while(|t| t.rede).count()
    } else {
        teile.len() - ci - 1
    };
    let rest = teil.words.iter().skip(v2 + 1).chain(
        teile
            .iter()
            .skip(ci + 1)
            .take(further)
            .flat_map(|t| t.words.iter()),
    );
    let mut konj = false;
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): nach dem Hauptsatzverb darf kein eindeutig finites Verb ohne Konjunktion stehen (sonst andere Lesart).
    for w in rest {
        if konjunktion_or_question(w) {
            konj = true;
        } else if !konj && unambiguous_finit(w) {
            return false;
        }
    }
    true
}
