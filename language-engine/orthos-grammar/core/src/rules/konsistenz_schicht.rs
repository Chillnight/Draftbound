// W7-GrammatikEngine GL-K: Brücke zwischen Wortsicht (words::Wd) und Konsistenzlöser (crate::konsistenz).
// Valenzwissen nur aus den belegten Einträgen der eigenen Liste (norm und sicher, GL-4Q); keine gesperrten Bestandsdaten.
// Schatten-Export (Cargo-Feature schatten, nicht im Standardkern): je Teilsatz Ergebnis und Befundorte als JSON.
// Ohne Feature schatten ist nur der Löser-Pfad der Wortsicht im Gebrauch; die Hilfen für den Schatten-Export bleiben
// für die Abgleichmatrix erhalten und sind im Standardkern unbenutzt.
#![cfg_attr(not(feature = "schatten"), allow(dead_code))]
use super::families::kasus::valenz;
use super::sicht::SatzView;
use super::words::Wd;
use super::RULES;
use crate::contract::{Certainty, Lexicon, RawFinding, Region, Segmentation};
use crate::konsistenz::{
    self, Art, Dekl, Ergebnis, Genus, Kasus, Knowledge, Lesart, Numerus, Wort,
};

/// Valenzwissen: das Objekt, das ein belegter Verbeintrag als einzige Pflichtergänzung verlangt (akk, dat oder gen).
pub(crate) struct AttestedValenz;

impl Knowledge for AttestedValenz {
    fn belegtes_objekt(&self, lemma: &str) -> Option<Kasus> {
        let eintrag = valenz::VERBEN
            .binary_search_by(|e| e.lemma.cmp(lemma))
            .ok()
            .and_then(|i| valenz::VERBEN.get(i))?;
        // Belegt heißt Fundstelle und Sicherheitsklasse „sicher“ (wie rektion.rs konfidenz).
        if !(eintrag.norm && eintrag.sicher) || eintrag.rahmen.len() != 1 {
            return None;
        }
        let (required, _fakultativ) = valenz::frame_tokens(eintrag.rahmen[0]);
        let objekte: Vec<&str> = required
            .into_iter()
            .filter(|t| matches!(*t, "akk" | "dat" | "gen"))
            .collect();
        match objekte.as_slice() {
            ["akk"] => Some(Kasus::Akk),
            ["dat"] => Some(Kasus::Dat),
            ["gen"] => Some(Kasus::Gen),
            _ => None,
        }
    }
}

/// Wortsicht eines Wortes als Wort des Lösers. Deklarierte, abgeschnittene, elidierte und Zahlwörter sowie Wörter ohne
/// Analyse sind inert (keine Bedingung, keine Schlüsse).
pub(crate) fn word_from_wd<'b>(w: &'b Wd<'_>) -> Wort<'b> {
    word_with(w, false)
}

/// Wort mit den nominalen Lesarten (Begleiter, Pronomen, Nomen, Adjektiv, Präposition); Verb- und Adverbanalysen werden nicht
/// aufgebaut (Laufzeit). Für die Nominalphrasen-Fenster der Familie GL-R.
fn word_with<'b>(w: &'b Wd<'_>, only_nominal: bool) -> Wort<'b> {
    // GL-R Runde 2: Lexikergänzungen der Grammatik (Fachurteil Opus) kommen zu den Lexikonlesarten hinzu, auch wenn das Lexikon
    // schon eine Analyse liefert (z. B. „Kollern“ als Plural von „Koller“ und als Neutrum).
    let completed: Option<Vec<Lesart<'b>>> = if w.declared || w.truncated || w.elided || w.number {
        None
    } else {
        ergaenzte_lesarten(w.text)
    };
    let inert = (w.declared || w.truncated || w.elided || w.number || w.an.is_empty())
        && completed.is_none();
    let mut lesarten: Vec<Lesart<'b>> = if inert {
        Vec::new()
    } else {
        w.an.iter()
            .filter(|a| !only_nominal || nominal_tag(&a.tag))
            .map(|a| Lesart::from_tag(&a.tag, w.text, &a.lemma))
            .collect()
    };
    if let Some(l) = completed {
        lesarten.extend(l);
    }
    Wort {
        start: w.start,
        end: w.end,
        inert,
        lesarten,
    }
}

/// GL-R Runde 2: Lexikergänzungen der Grammatik für den Löser (keine Änderung der Lexikdatei). „Kollern“ (substantivierter
/// Infinitiv, Neutrum), „beiden“ (schwache Formen und starke Dativform, Adjektiv), „Fräulein“ (Neutrum; Plural ohne Endung)
/// und „Silvester“ (Maskulinum und Neutrum). Jede Lesart trägt nur die Merkmale, die die Form belegt.
const ERGAENZUNGEN: &[&str] = &["kollern", "beiden", "fräulein", "silvester"];

fn lesart_completed<'b>(
    kind: Art,
    kasus: Kasus,
    genus: Option<Genus>,
    numerus: Option<Numerus>,
    dekl: Option<Dekl>,
    lemma: &'b str,
) -> Lesart<'b> {
    let mut l = Lesart::otherwise(lemma);
    l.kind = kind;
    l.kasus = Some(kasus);
    l.genus = genus;
    l.numerus = numerus;
    l.dekl = dekl;
    l
}

/// Lesarten einer ergänzten Form (nur für Wörter ohne Analyse im Lexikon). None: keine Ergänzung.
fn ergaenzte_lesarten<'b>(text: &str) -> Option<Vec<Lesart<'b>>> {
    // Ohne Zuweisung vorprüfen (Laufzeit): die Liste ist kurz, Großschreibung am Wortanfang genügt.
    if text.len() > 12 || !ERGAENZUNGEN.iter().any(|e| e.eq_ignore_ascii_case(text)) {
        return None;
    }
    let klein = text.to_lowercase();
    if !ERGAENZUNGEN.contains(&klein.as_str()) {
        return None;
    }
    let sg = Numerus::Singular;
    let pl = Numerus::Plural;
    let mas = Genus::Maskulin;
    let neu = Genus::Neutrum;
    Some(match klein.as_str() {
        "kollern" => [Kasus::Nom, Kasus::Akk, Kasus::Dat]
            .into_iter()
            .map(|k| lesart_completed(Art::Nomen, k, Some(neu), Some(sg), None, "Kollern"))
            .collect(),
        "silvester" => [mas, neu]
            .into_iter()
            .flat_map(|g| {
                [Kasus::Nom, Kasus::Akk, Kasus::Dat, Kasus::Gen]
                    .into_iter()
                    .map(move |k| (g, k))
            })
            .map(|(g, k)| lesart_completed(Art::Nomen, k, Some(g), Some(sg), None, "Silvester"))
            .collect(),
        "fräulein" => {
            let mut v: Vec<Lesart<'static>> = [Kasus::Nom, Kasus::Akk, Kasus::Dat]
                .into_iter()
                .map(|k| lesart_completed(Art::Nomen, k, Some(neu), Some(sg), None, "Fräulein"))
                .collect();
            v.extend(
                [Kasus::Nom, Kasus::Akk, Kasus::Gen, Kasus::Dat]
                    .into_iter()
                    .map(|k| {
                        lesart_completed(Art::Nomen, k, Some(neu), Some(pl), None, "Fräulein")
                    }),
            );
            v
        }
        "beiden" => vec![
            lesart_completed(
                Art::Adjektiv,
                Kasus::Nom,
                None,
                Some(pl),
                Some(Dekl::Schwach),
                "beid",
            ),
            lesart_completed(
                Art::Adjektiv,
                Kasus::Akk,
                None,
                Some(pl),
                Some(Dekl::Schwach),
                "beid",
            ),
            lesart_completed(
                Art::Adjektiv,
                Kasus::Gen,
                None,
                Some(pl),
                Some(Dekl::Schwach),
                "beid",
            ),
            lesart_completed(
                Art::Adjektiv,
                Kasus::Dat,
                None,
                Some(pl),
                Some(Dekl::Schwach),
                "beid",
            ),
            lesart_completed(
                Art::Adjektiv,
                Kasus::Dat,
                None,
                Some(pl),
                Some(Dekl::Stark),
                "beid",
            ),
        ],
        _ => return None,
    })
}

/// GL-R Runde 2: Eigennamen je Teilsatz. Ein Wort gilt als Namensbestandteil, wenn es mitten im Satz großgeschrieben und
/// deklariert (Welt-, Projekt- oder persönlicher Eintrag) oder ohne Analyse oder nur als Eigenname analysiert ist. Mit
/// den großgeschriebenen Vorwörtern (bis zu zwei) trägt es keine Kasus-, Genus- oder Numerusbedingung. Ein eigenes
/// Namensregister gibt es im Arbeitsbestand nicht; die Erkennung stützt sich auf Analysen und Deklarationen.
pub(crate) fn eigennamen(w: &[Wd<'_>]) -> Vec<bool> {
    let gross = |x: &Wd<'_>| x.text.chars().next().is_some_and(char::is_uppercase);
    let unknown = |x: &Wd<'_>| x.an.is_empty() || x.an.iter().all(|a| a.tag.starts_with("EIG"));
    // Ergänzte Lexikwörter (z. B. „Silvester“, „Fräulein“) sind keine Eigennamen: sie behalten ihre Lesarten.
    let ergaenzt = |x: &Wd<'_>| ergaenzte_lesarten(x.text).is_some();
    let mut names = vec![false; w.len()];
    for i in 1..w.len() {
        if gross(&w[i]) && !w[i].number && !ergaenzt(&w[i]) && (w[i].declared || unknown(&w[i])) {
            names[i] = true;
            // Höchstens zwei großgeschriebene Vorwörter (Beispiel: „Berg Isel“, „Abbate Steffani“).
            let mut j = i;
            while j > 1 && j + 2 > i && gross(&w[j - 1]) && !ergaenzt(&w[j - 1]) && !names[j - 1] {
                j -= 1;
                names[j] = true;
            }
        }
    }
    names
}

/// Wörter eines Teilsatzes für den Löser: Eigennamen sind inert (keine Bedingung, sie unterbrechen Nominalphrasen).
pub(crate) fn words_teilsatz<'b>(w: &'b [Wd<'_>]) -> Vec<Wort<'b>> {
    let namen = eigennamen(w);
    w.iter()
        .enumerate()
        .map(|(i, x)| word_teilsatz_i(x, namen[i]))
        .collect()
}

/// Ein Wort des Teilsatzes für den Löser; `name` macht es inert (Eigenname).
pub(crate) fn word_teilsatz_i<'b>(x: &'b Wd<'_>, name: bool) -> Wort<'b> {
    let mut wo = word_from_wd(x);
    if name {
        wo.inert = true;
        wo.lesarten.clear();
    }
    wo
}

/// Wie wort_teilsatz_i, aber nur mit nominalen Lesarten (siehe wort_mit).
pub(crate) fn word_teilsatz_nominal<'b>(x: &'b Wd<'_>, name: bool) -> Wort<'b> {
    let mut wo = word_with(x, true);
    if name {
        wo.inert = true;
        wo.lesarten.clear();
    }
    wo
}

/// Tag mit nominaler Wortart (Begleiter, Pronomen, Nomen, Eigenname, Adjektiv, Präposition; substantiviertes Adjektiv).
fn nominal_tag(t: &str) -> bool {
    ["ART:", "PRO:", "SUB:", "EIG:", "ADJ:", "PRP"]
        .iter()
        .any(|p| t.starts_with(p))
        || t.ends_with(":ADJ")
}

/// Eigennamen-Markierung eines Teilsatzes (siehe eigennamen).
pub(crate) fn names_teilsatz(w: &[Wd<'_>]) -> Vec<bool> {
    eigennamen(w)
}

/// Schatten-Export: JSON-Feld je Teilsatz mit Ergebnis, Spanne und (bei Unerfüllbarkeit) Kern und Befundorten in Bytes.
/// Die Zeichen sind nur Zahlen und feste Kennungen; kein Freitext, daher keine Maskierung nötig.
#[cfg(feature = "schatten")]
pub(crate) fn schatten_json(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
) -> String {
    let mut out = String::from("[");
    let mut erster = true;
    for (ci, c) in seg.clauses.iter().enumerate() {
        let Some(sicht) = SatzView::build(text, seg, &[ci], lex, region) else {
            continue;
        };
        if sicht.worte.is_empty() {
            continue;
        }
        let woerter: Vec<Wort> = words_teilsatz(&sicht.worte);
        let start = sicht.worte.first().map_or(0, |w| w.start);
        let end = sicht.worte.last().map_or(0, |w| w.end);
        let (result, kinds) = konsistenz::check_teilsatz_kinds(&woerter, &AttestedValenz);
        let kinds_json: Vec<String> = kinds
            .iter()
            .map(|a| format!("\"{}\"", a.kennung()))
            .collect();
        let (status, kern, places) = match &result {
            // Diagnose (Schatten): verbleibende Lesarten je Wort als Kern-Ersatz, damit Befunde im Matrixlauf nachvollziehbar sind.
            Ergebnis::Erfuellbar { rest } => {
                let r: Vec<String> = rest
                    .iter()
                    .map(|v| {
                        format!(
                            "[{}]",
                            v.iter()
                                .map(|i| i.to_string())
                                .collect::<Vec<_>>()
                                .join(",")
                        )
                    })
                    .collect();
                (
                    "erfuellbar",
                    format!("[\"rest\",[{}]]", r.join(",")),
                    String::from("[]"),
                )
            }
            Ergebnis::Unentschieden => ("unentschieden", String::from("[]"), String::from("[]")),
            Ergebnis::Unerfuellbar { kern, places: orte } => {
                let k: Vec<String> = kern
                    .iter()
                    .map(|b| {
                        format!(
                            "[\"{}\",{},{},{},{}]",
                            b.kind.kennung(),
                            sicht.worte[b.a].start,
                            sicht.worte[b.a].end,
                            sicht.worte[b.b].start,
                            sicht.worte[b.b].end
                        )
                    })
                    .collect();
                let o: Vec<String> = orte
                    .iter()
                    .map(|&i| format!("[{},{}]", sicht.worte[i].start, sicht.worte[i].end))
                    .collect();
                (
                    "unerfuellbar",
                    format!("[{}]", k.join(",")),
                    format!("[{}]", o.join(",")),
                )
            }
        };
        if !erster {
            out.push(',');
        }
        erster = false;
        // GL-R (Diagnose, nur Schattenbau): Wortform mit den Analysetags je Wort.
        let tags_json: Vec<String> = sicht
            .worte
            .iter()
            .map(|w| {
                let tags: Vec<String> = w.an.iter().map(|a| format!("\"{}\"", a.tag)).collect();
                format!("[\"{}\",[{}]]", w.text.replace('"', "'"), tags.join(","))
            })
            .collect();
        out.push_str(&format!(
            "{{\"ci\":{},\"satz\":{},\"s\":{},\"e\":{},\"st\":\"{}\",\"arten\":[{}],\"kern\":{},\"orte\":{},\"tags\":[{}]}}",
            ci,
            c.sentence,
            start,
            end,
            status,
            kinds_json.join(","),
            kern,
            places,
            tags_json.join(",")
        ));
    }
    out.push(']');
    out
}

/// Regeln mit aktivem Phase-B-Gate. Leer: das Gate verändert keinen Befund. Aufnahme nur nach Prüfung in den Prüfsuiten
/// (keine verlorenen Positivfälle, jede geänderte Fundstelle einzeln geprüft).
pub(crate) const GATE_REGELN: &[&str] = &["DB-DE-AGREE-0002"];

/// Ergebnis eines Teilsatzes für das Gate: Löserergebnis, Bedingungsarten und Wortspannen (Index wie im Kern).
pub(crate) struct Analyse {
    pub(crate) ergebnis: Ergebnis,
    pub(crate) arten: Vec<crate::konsistenz::BedKind>,
    pub(crate) spans: Vec<(u32, u32)>,
    /// Je Wort: in einer Bedingung oder Subjektpflicht vorhanden (sonst ist der Löser dort ohne Aussage).
    pub(crate) bedeckt: Vec<bool>,
    /// Erfüllbar, aber ein Nominativwort ohne kongruierenden finiten Partner (siehe nominativ_ohne_partner): der Befund bleibt.
    pub(crate) without_partner: bool,
}

/// Bedingungsarten, die eine Zielregel abdecken (Abdeckung: der Teilsatz enthält eine dieser Arten). Regeln ohne Eintrag
/// sind außerhalb des Lösers und bleiben unverändert.
pub(crate) fn abdeckung(regel: &str) -> &'static [&'static str] {
    match regel {
        "OG-DE-KONGRUENZ-0001" => &["NP-KASUS", "NP-GENUS", "NP-NUMERUS", "NP-GLIED", "NP-KOPF"],
        "OG-DE-KONGRUENZ-0002" => &["NP-DEKL", "NP-STARK"],
        "OG-DE-KONGRUENZ-0003" => &["SUBJ-FINIT", "VERB-FINIT", "SUBJ-PFLICHT"],
        "OG-DE-KONGRUENZ-0004" => &["PRAEP-REKTION", "PRAEP-PFLICHT", "NP-KASUS"],
        "OG-DE-KASUS-0001" => &["VERB-OBJEKT"],
        "OG-DE-KASUS-0003" | "OG-DE-KASUS-0004" => &["PRAEP-REKTION", "PRAEP-PFLICHT"],
        "DB-DE-AGREE-0001" => &["SUBJ-FINIT", "EIN-SUBJEKT", "SUBJ-PFLICHT"],
        "DB-DE-AGREE-0002" => &["SUBJ-FINIT", "VERB-FINIT", "SUBJ-PFLICHT"],
        _ => &[],
    }
}

/// Teilsatz (Index in seg.clauses), dessen Wortspanne den Byteoffset enthält.
fn teilsatz_from(seg: &Segmentation, start: u32) -> Option<usize> {
    seg.clauses
        .iter()
        .position(|c| match (c.words.first(), c.words.last()) {
            (Some(&a), Some(&b)) => {
                let s = seg.tokens.get(a as usize).map(|t| t.start);
                let e = seg.tokens.get(b as usize).map(|t| t.end);
                matches!((s, e), (Some(s), Some(e)) if s <= start && start < e)
            }
            _ => false,
        })
}

/// Prüft, ob ein Wort mit nur nominativischen Lesarten (Pronomen oder Nomen) in den verbleibenden Lesarten keinen
/// kongruierenden finiten Partner im Teilsatz hat. Ein solches Wort hätte in der Lösung keine Rolle. Der Löser meldet dann
/// trotzdem Erfüllbarkeit, weil ein anderes Nominativwort das Subjekt übernimmt („Lange fühlt ich es“: „es“ statt „ich“;
/// „Wohl merkt ich“: „Wohl“ als Nomen). In diesem Fall darf das Gate den Befund nicht entfallen lassen (GLP4-PL-2).
fn nominativ_without_partner(woerter: &[Wort], rest: &[Vec<usize>]) -> bool {
    for (i, w) in woerter.iter().enumerate() {
        let Some(verbleibend) = rest.get(i) else {
            continue;
        };
        if w.inert || verbleibend.is_empty() {
            continue;
        }
        let eigene: Vec<&Lesart> = verbleibend
            .iter()
            .filter_map(|&k| w.lesarten.get(k))
            .collect();
        if !eigene
            .iter()
            .all(|l| l.kasus == Some(Kasus::Nom) && matches!(l.kind, Art::Pronomen | Art::Nomen))
        {
            continue;
        }
        let partner = rest.iter().enumerate().any(|(j, rj)| {
            j != i
                && rj
                    .iter()
                    .filter_map(|&k| woerter.get(j).and_then(|v| v.lesarten.get(k)))
                    .any(|f| {
                        eigene.iter().any(|l| {
                            let person_ok =
                                l.person.is_none_or(|p| f.person.is_none_or(|q| p == q));
                            let numerus_ok = match (l.numerus, f.numerus) {
                                (Some(a), Some(b)) => a == b,
                                _ => true,
                            };
                            (f.finit && person_ok && numerus_ok)
                                || (f.imperativ && l.person.is_none_or(|p| p == 2))
                        })
                    })
        });
        if !partner {
            return true;
        }
    }
    false
}

/// Löst einen Teilsatz für das Gate. None, wenn die Wortsicht ungültig ist (dann bleibt der Befund).
fn loese_mit_spannen(
    text: &str,
    seg: &Segmentation,
    ci: usize,
    lex: &dyn Lexicon,
    region: Region,
) -> Option<Analyse> {
    let sicht = SatzView::build(text, seg, &[ci], lex, region)?;
    let woerter: Vec<Wort> = words_teilsatz(&sicht.worte);
    let (ergebnis, arten, bedeckt) = konsistenz::check_teilsatz_full(&woerter, &AttestedValenz);
    let ohne_partner = match &ergebnis {
        Ergebnis::Erfuellbar { rest } => nominativ_without_partner(&woerter, rest),
        _ => false,
    };
    let spannen: Vec<(u32, u32)> = sicht.worte.iter().map(|w| (w.start, w.end)).collect();
    Some(Analyse {
        ergebnis,
        arten,
        spans: spannen,
        bedeckt,
        without_partner: ohne_partner,
    })
}

/// GL-K Phase B (Gate). Ein Befund einer abgedeckten Zielregel entfällt, wenn der Löser den Teilsatz für erfüllbar hält (außer
/// ein Nominativwort hat keinen finiten Partner, siehe nominativ_ohne_partner), oder
/// wenn er unerfüllbar ist und der Befundort nicht im Kern liegt. Unentschieden, fehlende Abdeckung und unbekannte Teilsätze
/// lassen den Befund unverändert.
pub(crate) fn gate(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    findings: &mut Vec<RawFinding>,
) {
    if findings.is_empty() {
        return;
    }
    let mut analysen: std::collections::HashMap<usize, Option<Analyse>> =
        std::collections::HashMap::new();
    findings.retain(|f| {
        let Some(regel) = RULES.get(f.rule as usize) else {
            return true;
        };
        // Phase B nur für die Regeln, deren Gate in den Prüfsuiten keinen Positivfall verliert (GATE_REGELN).
        if !GATE_REGELN.contains(&regel.id) {
            return true;
        }
        let deckung = abdeckung(regel.id);
        if deckung.is_empty() {
            return true;
        }
        let Some(ci) = teilsatz_from(seg, f.start) else {
            return true;
        };
        let Some(a) = analysen
            .entry(ci)
            .or_insert_with(|| loese_mit_spannen(text, seg, ci, lex, region))
            .as_ref()
        else {
            return true;
        };
        if !a.arten.iter().any(|art| deckung.contains(&art.kennung())) {
            return true;
        }
        // Der Löser hat am Befundort nur dann eine Aussage, wenn ein überlappendes Wort in einer Bedingung vorkommt.
        let overlaps: Vec<usize> = (0..a.spans.len())
            .filter(|&i| {
                let (s, e) = a.spans[i];
                f.start < e && s < f.end
            })
            .collect();
        if !overlaps
            .iter()
            .any(|&i| a.bedeckt.get(i).copied().unwrap_or(false))
        {
            return true;
        }
        match &a.ergebnis {
            // Erfüllbar entfällt den Befund nur, wenn jedes Nominativwort der Lösung einen finiten Partner hat.
            Ergebnis::Erfuellbar { .. } => a.without_partner,
            Ergebnis::Unentschieden => true,
            Ergebnis::Unerfuellbar { places: orte, .. } => {
                orte.iter().any(|i| overlaps.contains(i))
            }
        }
    });
}

/// Regeln, deren likely-Befunde der Löser nachschärfen darf (Runde 2, GLE-22 hart: nur certain ist sichtbar).
/// Freigegeben nur KONGRUENZ-0002: auf den Romanen 0 Änderungen, auf MERLIN dev +2 plausible Fehler (politische, ganzes, eigene).
/// Nicht freigegeben (Messung Runde 2): KONGRUENZ-0001 (Romane +15 certain; darunter Lexikonlücken wie „die Versäumnis“ und
/// „keine Muskel“ als Fehlalarm sowie Schreibung wie „des Amboß“) und DB-DE-AGREE-0002 (Romane +14, archaische Formen wie
/// „höret“, „kommet“, „wisset“). Freigabe erst nach Lexikon-Vollständigkeitsprüfung und Epochenausschluss (offene Frage).
pub(crate) const NACHSCHAERFEN_REGELN: &[&str] = &["OG-DE-KONGRUENZ-0002"];

/// G26 (Runde 2): Ein likely-Befund dieser Regeln wird certain, wenn der Löser den Teilsatz als unerfüllbar meldet und der
/// unerfüllbare Kern den Befundort überlappt. Dann trägt keine Lesart; die Meldung ist sicher. Erfüllbare, unentschiedene oder
/// nicht überlappende Fälle bleiben likely (unsichtbar im Produkt). Filtert nichts weg.
pub(crate) fn nachschaerfen(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    befunde: &mut [RawFinding],
) {
    if befunde.is_empty() {
        return;
    }
    let mut analysen: std::collections::HashMap<usize, Option<Analyse>> =
        std::collections::HashMap::new();
    for f in befunde.iter_mut() {
        if matches!(f.certainty, Certainty::Certain) {
            continue;
        }
        let Some(regel) = RULES.get(f.rule as usize) else {
            continue;
        };
        if !NACHSCHAERFEN_REGELN.contains(&regel.id) {
            continue;
        }
        let Some(ci) = teilsatz_from(seg, f.start) else {
            continue;
        };
        let Some(a) = analysen
            .entry(ci)
            .or_insert_with(|| loese_mit_spannen(text, seg, ci, lex, region))
            .as_ref()
        else {
            continue;
        };
        // F12: a finding with a repaired determiner covers the whole group; its place is the adjective (the related span).
        let (from, to) = if super::families::covers_group(f) {
            f.related.first().copied().unwrap_or((f.start, f.end))
        } else {
            (f.start, f.end)
        };
        let ueberlappt: Vec<usize> = (0..a.spans.len())
            .filter(|&i| {
                let (s, e) = a.spans[i];
                from < e && s < to
            })
            .collect();
        if let Ergebnis::Unerfuellbar { places: orte, .. } = &a.ergebnis {
            if orte.iter().any(|i| ueberlappt.contains(i)) {
                f.certainty = Certainty::Certain;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn word<'a>(text: &'a str, tag: &'a str, lemma: &'a str) -> Wort<'a> {
        Wort {
            start: 0,
            end: text.len() as u32,
            inert: false,
            lesarten: vec![Lesart::from_tag(tag, text, lemma)],
        }
    }

    #[test]
    fn nominativ_ohne_partner_bei_ich_neben_3sg_verb() {
        let woerter = vec![
            word("ich", "PRO:PER:NOM:SIN:ALG:1:B", "ich"),
            word("fühlt", "VER:3:SIN:PRÄ:SFT", "fühlen"),
        ];
        assert!(nominativ_without_partner(&woerter, &[vec![0], vec![0]]));
    }

    #[test]
    fn nominativ_without_partner_empty_at_kongruenz() {
        let woerter = vec![
            word("ich", "PRO:PER:NOM:SIN:ALG:1:B", "ich"),
            word("fühle", "VER:1:SIN:PRÄ:SFT", "fühlen"),
        ];
        assert!(!nominativ_without_partner(&woerter, &[vec![0], vec![0]]));
    }
}
