// W7-GrammatikEngine GL-2b: Rektionsregeln der Familie KASUS nach der eigenen Valenzliste (GL-4), vorbehaltlich C0.
// Sicherheit nach GLE-17: Ein Befund aus einem belegten Eintrag (Feld quelle mit Fundstelle und Sicherheitsklasse „sicher“)
// ist „certain“. Ein Befund aus einem unbelegten Eintrag wird weiter gemeldet, mit Konfidenz 0 (Sicherheit „unknown“,
// nie „likely“ als Ersatz). Jede so entstehende Meldungsart steht mit Beispiel in reports/gl-2b/pruefliste.md
// (PRUEFLISTE: GL2B-001 bis GL2B-005 im Code). Die Regellogik wird nicht durch Ausgabefilter verändert.
// OG-DE-KASUS-0004: Präposition der Liste mit festem Kasus (Typ „einfach“, genau ein Kasus Akkusativ oder Dativ); die Phrase
//   trägt den geforderten Kasus nicht. Ausgenommen: Präpositionen der Listen aus listen.rs (KASUS-0003). Genitivpräpositionen
//   (Runde 4, Opus): Ein Dativ nach einer Genitivpräposition ist kein Befund dieser Regeln; bei Genitiven ohne erkennbaren
//   Kasus (Plural ohne Begleiter) ist er korrekt, und KASUS-0003 toleriert ihn in der Genitiv-Gruppe.
// OG-DE-KASUS-0005: Verb mit Dativ- oder Genitivpflicht (kein Akkusativrahmen), Akkusativphrase direkt danach.
//   Ausgenommen: Dativverben der Liste DATIV_VERBEN (KASUS-0001).
// OG-DE-KASUS-0006: Verb mit genau einem Präpositionalrahmen; davor eine Präposition aus der engen Liste (für, gegen,
//   durch, ohne, um) statt der geforderten; die Phrase trägt den Kasus der geforderten Präposition.
// OG-DE-KASUS-0007: Adjektiv nach einer Kopula mit genau einem Präpositionalrahmen, wie 0006.
// OG-DE-KASUS-0008: Platzierungsverb mit Akkusativobjekt, danach Wechselpräposition und Dativphrase mit „dem“ oder
//   „einem“ im Singular (Ort statt Ziel). Partikelverben sind ausgenommen. Belegt sind in, an, auf, neben, unter, über,
//   zwischen (grammis) sowie hinter und vor (Opus-Prüfung, Runde 4); der Befund wird nach der Sicherheit der Liste gesetzt.
// Ausschlüsse (konservativ): Pronomen als Phrase bei 0006/0007 („für dich“ ist mehrdeutig); Verb nach der Phrase im
// Teilsatz (die Phrase gehört dann zu einem anderen Satzglied).
// Komplexität je Teilsatz: O(w * (Phrase 6 + Lesarten 64)) mit w Wörtern.
use super::listen;
use super::np::{self, Genus, Kasus, Lesart};
use super::valenz::{self, AdjEntry, PraepEntry, VerbEntry};
use crate::contract::{Boundary, EditSafety, Replacement};
use crate::rules::families::zeichen::and_comma::{also_infinitive, clear_finite_verb};
use crate::rules::lists::has;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// OPT-1: Erster Eintrag mit dem Lemma, wie `tabelle.iter().find(|e| von(e) == lemma)`. Die Produktionstabelle (`produktiv`) ist
/// nach Lemma sortiert und ohne doppelte Lemmata (Prüfung in valenz_daten.rs); dort genügt die binäre Suche (erster Treffer =
/// Untergrenze). Andere Tabellen (Testtabellen) bleiben bei der linearen Suche.
fn finde<'a, T>(
    table: &'a [T],
    produktiv: &'static [T],
    lemma: &str,
    von: fn(&T) -> &str,
) -> Option<&'a T> {
    if std::ptr::eq(table, produktiv) {
        let i = table.partition_point(|e| von(e) < lemma);
        return table.get(i).filter(|e| von(e) == lemma);
    }
    table.iter().find(|e| von(e) == lemma)
}

pub(crate) const ID_0004: &str = "OG-DE-KASUS-0004";
pub(crate) const ID_0005: &str = "OG-DE-KASUS-0005";
pub(crate) const ID_0006: &str = "OG-DE-KASUS-0006";
pub(crate) const ID_0007: &str = "OG-DE-KASUS-0007";
pub(crate) const ID_0008: &str = "OG-DE-KASUS-0008";

/// Konfidenz (Tausendstel): belegt und sicher = 900 (certain).
const KONF_SICHER: u16 = 900;
/// Konfidenz 0: Sicherheit unbekannt (unbelegter Eintrag, GLE-17; wird in core::certainty_of als unknown geführt).
const KONF_UNBEKANNT: u16 = 0;
/// F9-DE K2-4: OG-DE-KASUS-0008 reports at most a likely error (850, core::certainty_of): the frame cannot tell the reading of
/// the placement verb („Er stellte die Frage in einem ruhigen Ton.“); an unattested entry stays unknown.
const KONF_WAHRSCHEINLICH: u16 = 850;

/// Akkusativpräpositionen mit adverbialer oder benefaktiver Nutzung (enge Liste für 0006 und 0007).
const ENG_AKK_PRAEP: [&str; 5] = ["für", "gegen", "durch", "ohne", "um"];

/// Platzierungsverben mit Ziel (0008): Akkusativobjekt und Richtungsangabe ohne Ortsalternative.
/// F9-DE K2-2: only the verbs whose direction is obligatory (grammis, E-VALBU, "Ort (direktivisch)", Ksub Kakk Kadv: legen 400732/1,
/// stellen 400931/2, setzen 400890/1, stecken 400926/1, hängen II 400546/1). bringen, schicken, werfen and schieben take the direction
/// as an optional complement there, pflanzen and gießen have no entry: a dative group beside them is a place, not a wrong goal.
pub(in crate::rules::families) const PLATZIERUNG: [&str; 5] =
    ["legen", "stellen", "setzen", "stecken", "hängen"];

/// Wechselpräpositionen (0008). Belegt sind nach grammis (Q-G01, K-07 in reports/gl-4/konsultationen.txt) die ersten sieben.
const WECHSEL: [&str; 9] = [
    "an", "auf", "hinter", "in", "neben", "über", "unter", "vor", "zwischen",
];

/// F9-DE K2-1: the two-way prepositions fused with „das“ (closed class, by form; the dictionary tags only some of them): the group
/// behind them is an accusative goal.
const WECHSEL_DAS: [&str; 7] = ["ans", "aufs", "hinters", "ins", "übers", "unters", "vors"];

/// F9-DE K2-1 (release E129, decision 2): accusative prepositions that name the goal of a placement verb with an accusative group
/// (E-VALBU names „um +Akk“ as a goal of legen; „gegen die Mauer“, „durch das Loch“).
const RICHTUNG_AKK: [&str; 3] = ["durch", "gegen", "um"];

/// Verbpartikeln: „stellte … ab“ macht die Angabe zur Ortsangabe; dann kein Befund bei 0008.
const PARTIKEL: [&str; 8] = [
    "ab", "hin", "her", "weg", "zurück", "fest", "nieder", "hoch",
];

/// Kopulaverben für die prädikative Stellung eines Adjektivs (0007).
const KOPULA: [&str; 4] = ["sein", "werden", "bleiben", "scheinen"];

/// Konfidenz eines Befunds aus einem Listeneintrag: belegt (Fundstelle und Sicherheitsklasse „sicher“) = certain,
/// sonst unbekannt (GLE-17).
fn confidence(norm: bool, sicher: bool) -> u16 {
    if norm && sicher {
        KONF_SICHER
    } else {
        KONF_UNBEKANNT
    }
}

/// Wort mit Präpositionslesart.
fn praep_lesart(w: &Wd) -> bool {
    w.tb() & crate::rules::words::TB_PRP != 0
}

/// Gemeinsames Lemma aller finiten Lesarten eines Wortes (None bei keiner oder unterschiedlichen Lemmata).
fn finit_lemma<'a>(w: &'a Wd<'_>) -> Option<&'a str> {
    let mut lemmas =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .map(|a| &*a.lemma);
    let erster = lemmas.next()?;
    if lemmas.all(|l| l == erster) {
        Some(erster)
    } else {
        None
    }
}

/// Phrase mit Determinativlesart an Index `j` (Begleiter, kein blankes Pronomen).
fn begleiter(ws: &[Wd], j: usize) -> bool {
    ws.get(j)
        .is_some_and(|w| w.an.iter().any(|a| np::is_det(&a.tag)))
}

/// Text der Phrase von Wortindex `start` bis `end` (exklusiv).
fn phrasentext<'t>(text: &'t str, ws: &[Wd], start: usize, end: usize) -> Option<&'t str> {
    let erstes = ws.get(start)?;
    let last = ws.get(end.checked_sub(1)?)?;
    text.get(erstes.start as usize..last.end as usize)
}

/// Im Teilsatz folgt nach der Phrase noch ein Verb (die Phrase gehört dann zu einem anderen Satzglied).
fn verb_follows(ws: &[Wd], ende: usize) -> bool {
    super::verb_after(ws, ende)
}

/// F9-DE K2-1: an accusative group opens at `j` (article or pronoun group, or adjectives with a noun) and is no time expression.
fn akkusativ_gruppe(ws: &[Wd], j: usize) -> bool {
    let gruppe = np::np_at(ws, j)
        .filter(|g| g.start == j)
        .or_else(|| np::np_without_begleiter(ws, j));
    gruppe.is_some_and(|g| {
        !np::zeitangabe(ws, &g) && np::lesarten(ws, &g).iter().any(|l| l.kasus == Kasus::Akk)
    })
}

/// F9-DE K2-1: a word with a noun or attributive adjective reading (the group behind a fused preposition).
fn nominal_anfang(w: &Wd) -> bool {
    w.has_tag(|t| np::is_nomen(t) || np::is_adj(t))
}

/// F9-DE K2-1: a directional phrase opens at word `j` (closed classes of prepositions, contractions and adverb forms):
/// (a) a two-way preposition or (f) durch, gegen, um with an accusative group that is no time expression; (b) a two-way preposition
/// fused with „das“ before a noun group; (c) zum, zur before a noun group, zu before a group of an article word or a pronoun;
/// (d) nach before a local adverb or a name; (e) a local adverb in -hin or -her („dorthin“, „hierher“).
fn richtung_bei(ws: &[Wd], j: usize) -> bool {
    let Some(w) = ws.get(j) else {
        return false;
    };
    let wl = w.lower();
    let l: &str = &wl;
    if (WECHSEL.contains(&l) || RICHTUNG_AKK.contains(&l)) && praep_lesart(w) {
        return akkusativ_gruppe(ws, j + 1);
    }
    if WECHSEL_DAS.contains(&l) || l == "zum" || l == "zur" {
        return ws.get(j + 1).is_some_and(nominal_anfang);
    }
    if l == "zu" {
        return np::np_at(ws, j + 1).is_some_and(|g| g.start == j + 1);
    }
    if l == "nach" {
        return ws
            .get(j + 1)
            .is_some_and(|n| n.has_tag(|t| t.starts_with("ADV:LOK") || t.starts_with("EIG:")));
    }
    w.has_tag(|t| t.starts_with("ADV:LOK")) && (l.ends_with("hin") || l.ends_with("her"))
}

/// F9-DE K2-1: a directional phrase opens at a word of `ws` from `from` on. F11 (rule version 3): a direction right behind a
/// coordinator is a member of the same series as the dative group (RW 2024 § 71), a second goal of the verb and no goal beside a place
/// („… auf dem Bett und über das Sofa“).
fn richtung_ab(ws: &[Wd], from: usize) -> bool {
    (from..ws.len()).any(|j| richtung_bei(ws, j) && !(j > 0 && coordinator(&ws[j - 1])))
}

/// F11: a conjunction that joins parts of one series or two predicates (closed class).
fn coordinator(w: &Wd) -> bool {
    matches!(
        &*w.lower(),
        "und" | "oder" | "sowie" | "beziehungsweise" | "respektive" | "aber" | "sondern"
    ) && w.has_tag(|t| t.starts_with("KON"))
}

/// F11: the last word is a postposition and no particle of the verb: „nach“ behind a group with a dative reading („der Größe nach“),
/// „über“ or „durch“ behind a time expression with an accusative reading („den ganzen Sommer über“; grammis, „Wörterbuch der
/// Präpositionen“). A group that a preposition opens keeps the particle („in dem Ofen nach“).
fn ends_in_postposition(ws: &[Wd]) -> bool {
    let Some((last, before)) = ws.split_last() else {
        return false;
    };
    let postposition = last.lower();
    if !matches!(&*postposition, "nach" | "über" | "durch") {
        return false;
    }
    let Some(noun) = before.len().checked_sub(1) else {
        return false;
    };
    let mut start = noun;
    while start > 0 && ws[start - 1].has_tag(np::is_adj) && !begleiter(ws, start - 1) {
        start -= 1;
    }
    if start == 0 || !begleiter(ws, start - 1) {
        return false;
    }
    start -= 1;
    let Some(group) = np::np_at(ws, start).filter(|g| !g.pron && g.end == noun + 1) else {
        return false;
    };
    if start > 0 && praep_lesart(&ws[start - 1]) {
        return false;
    }
    let kasus = if postposition == "nach" {
        Kasus::Dat
    } else if np::zeitangabe(ws, &group) {
        Kasus::Akk
    } else {
        return false;
    };
    np::lesarten(ws, &group).iter().any(|l| l.kasus == kasus)
}

/// F11: the words `ws`, read as the whole predicate of the verb at `verb` with the dative group up to `place_end`, hold something that
/// makes the dative right: a verb particle, another verb, or a direction elsewhere that names the goal.
fn predicate_explains_dative(ws: &[Wd], verb: usize, place_end: usize) -> bool {
    // Partikel: reine Verbpartikel (ZUS ohne Präpositionslesart); Präpositionen wie „auf“ haben eine ZUS-Lesart daneben.
    ws[verb..].iter().any(|x| {
        PARTIKEL.contains(&x.lower().as_ref())
            || (x.has_tag(|t| t.starts_with("ZUS")) && !praep_lesart(x))
    }) || verb_follows(ws, place_end)
        // F9-DE K2-3: the last word of the part behind the dative group with a verb particle reading is the particle of the verb
        // (a preposition does not end a clause): „Sie stellte die Vase auf dem Tisch um.“ F11: unless it is a postposition.
        || (ws.len() > place_end
            && ws.last().is_some_and(|x| x.has_tag(|t| t.starts_with("ZUS")))
            && !ends_in_postposition(ws))
        // F9-DE K2-1: a directional phrase behind the dative group names the goal; the dative group is then a place.
        || richtung_ab(ws, place_end)
}

/// F11: the possible ends of the first predicate behind the dative group: every coordinator in front of the first clear finite verb
/// („… auf dem Stuhl und drehte sich um“). The kernel cannot tell which of them opens the second predicate („… in dem Zimmer und im
/// Flur um und ging“). Without such a verb or coordinator the predicate is the whole part. The infinitive at the end of the part belongs
/// to the first verb („legte die Kinder in dem Zimmer und im Flur schlafen“).
fn predicate_ends(ws: &[Wd], place_end: usize) -> Vec<usize> {
    let ends: Vec<usize> = (place_end..ws.len())
        .find(|&j| clear_finite_verb(&ws[j]) && !(j + 1 == ws.len() && also_infinitive(&ws[j])))
        .map(|verb| (place_end..verb).filter(|&j| coordinator(&ws[j])).collect())
        .unwrap_or_default();
    if ends.is_empty() {
        vec![ws.len()]
    } else {
        ends
    }
}

/// Alle Lesarten der Phrase sind im Kasus `kasus` (sonst keine eindeutige Rektion).
fn only_kasus(ls: &[Lesart], kasus: Kasus) -> bool {
    !ls.is_empty() && ls.iter().all(|l| l.kasus == kasus)
}

/// Akkusativobjekt direkt nach dem finiten Verb: mindestens eine Akkusativlesart, keine Dativ- oder Genitivlesart. Die
/// Nominativlesart („das Buch“, „die Opfer“) ist hier unbedenklich, weil die Phrase nach dem Verb in Verbzweitstellung
/// das Objekt ist (das Subjekt steht davor).
fn akkusativ_objekt(ls: &[Lesart]) -> bool {
    ls.iter().any(|l| l.kasus == Kasus::Akk)
        && ls
            .iter()
            .all(|l| l.kasus == Kasus::Akk || l.kasus == Kasus::Nom)
}

/// Befund mit Ersatzwerten (höchstens vier), Sicherheitsklasse je Ersatzart.
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn finding(
    ctx: &mut Ctx,
    regel: u16,
    span: (u32, u32),
    related: Vec<(u32, u32)>,
    replacement: Vec<String>,
    konf: u16,
    evidence: Vec<(String, String)>,
    safety: EditSafety,
) {
    let repl: Vec<Replacement> = replacement
        .into_iter()
        .take(4)
        .map(|value| Replacement { value, safety })
        .collect();
    ctx.push(Finding {
        rule: regel,
        start: span.0,
        end: span.1,
        insertion: NO_INSERTION,
        related,
        repl,
        konfidenz: konf,
        evidence,
    });
}

/// OG-DE-KASUS-0004 mit der eigenen Präpositionsliste.
// PRUEFLISTE: GL2B-001, GLP4-019 (unbelegte einfach-Präpositionen mit festem Kasus, Konfidenz 0; unverändert, Valenzdaten nicht änderbar).
pub fn check_praep(ctx: &mut Ctx, ws: &[Wd], boundary: Boundary) {
    check_praep_with(ctx, ws, boundary, valenz::PRAEPOSITIONEN);
}

/// Kern von 0004 mit einer übergebenen Tabelle (Produkt: eigene Liste; Tests: synthetische Einträge).
fn check_praep_with(ctx: &mut Ctx, ws: &[Wd], boundary: Boundary, tabelle: &[PraepEntry]) {
    let Some(regel) = rule_index(ID_0004) else {
        return;
    };
    for (j, prep) in ws.iter().enumerate() {
        // RA (Wortsicht „nahe“): Adverbgebrauch zwischen finitem Verb und Nominativphrase ist keine Präposition.
        if !super::sicher(prep) || !praep_lesart(prep) || listen::adverbgebrauch(ws, j) {
            continue;
        }
        let kl = prep.lower();
        let Some(entry) = finde(tabelle, valenz::PRAEPOSITIONEN, &kl, |e| e.lemma) else {
            continue;
        };
        if entry.ty != "einfach" {
            continue;
        }
        let kasus = match entry.kasus {
            ["akk"] => Kasus::Akk,
            ["dat"] => Kasus::Dat,
            _ => continue,
        };
        // Ausgenommen: Listen von KASUS-0003 (Dativ, Akkusativ, Genitiv); keine Doppelbefunde.
        if has(listen::PRAEP_DATIV, &kl)
            || has(listen::PRAEP_AKKUSATIV, &kl)
            || has(listen::PRAEP_GENITIV, &kl)
        {
            continue;
        }
        // Postposition hinter einem Nominal, Reihung mit „und“, Adverb davor, Folgepräposition.
        if j > 0 && ws.get(j - 1).is_some_and(np::nominal_word) {
            continue;
        }
        if j > 0
            && ws
                .get(j - 1)
                .is_some_and(|v| v.text.eq_ignore_ascii_case("und") || super::is_adverb(v))
        {
            continue;
        }
        if ws.get(j + 1).is_some_and(praep_lesart) {
            continue;
        }
        // Subjunktionslesart (KON) mit Verb oder „zu“ im Teilsatz: keine Präposition.
        let kon = prep.an.iter().any(|a| a.tag.starts_with("KON"));
        if kon
            && (super::verb_after(ws, j + 1)
                || ws
                    .get(j + 1..)
                    .is_some_and(|r| r.iter().any(|w| w.text == "zu")))
        {
            continue;
        }
        let Some(obj) = np::np_at(ws, j + 1).or_else(|| np::np_without_begleiter(ws, j + 1)) else {
            continue;
        };
        if obj.pron && begleiter(ws, obj.start) {
            continue;
        }
        if ws.get(obj.end).is_some_and(|n| {
            n.an.iter()
                .any(|a| np::is_adj(&a.tag) || np::is_nomen(&a.tag))
        }) {
            continue;
        }
        if verb_follows(ws, obj.end) {
            continue;
        }
        let ls = np::lesarten(ws, &obj);
        if ls.is_empty() || ls.iter().any(|l| l.kasus == kasus) {
            continue;
        }
        if !begleiter(ws, obj.start) && np::nomen_has_kasus_with_number(ws, &obj, kasus, false) {
            continue;
        }
        // Subjunktion: nur am Satzende mit Phrase, nie mit Nominativ oder Pronomen (wie KASUS-0003).
        if kon
            && (ls.iter().any(|l| l.kasus == Kasus::Nom)
                || obj.pron
                || !(obj.end == ws.len() && boundary == Boundary::SentenceEnd))
        {
            continue;
        }
        let target = if kasus == Kasus::Akk { "AKK" } else { "DAT" };
        let Some(phrase) = phrasentext(ctx.text, ws, obj.start, obj.end).map(str::to_string) else {
            continue;
        };
        let ersatz = np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &ls, target);
        let erster = ersatz.first().cloned().unwrap_or_default();
        let (Some(erstes), Some(letztes)) = (ws.get(obj.start), ws.get(obj.end - 1)) else {
            continue;
        };
        let struktur = if kasus == Kasus::Akk {
            "praep-akkusativ"
        } else {
            "praep-dativ"
        };
        let safety = if obj.end - obj.start > 1 {
            EditSafety::MultiToken
        } else {
            EditSafety::SingleToken
        };
        finding(
            ctx,
            regel,
            (erstes.start, letztes.end),
            vec![(prep.start, prep.end)],
            ersatz,
            confidence(entry.norm, entry.sicher),
            vec![
                ev("conjunction", prep.text),
                ev("anchor", &phrase),
                ev("expected", &erster),
                ev("structure", struktur),
            ],
            safety,
        );
    }
}

/// OG-DE-KASUS-0005 mit der eigenen Verbliste.
pub fn check_verb_kasus(ctx: &mut Ctx, ws: &[Wd]) {
    check_verb_kasus_with(ctx, ws, valenz::VERBEN);
}

// PRUEFLISTE: GL2B-002, GLP4-020 (unbelegte Dativ- und Genitivverben mit Akkusativobjekt, Konfidenz 0; unverändert).
fn check_verb_kasus_with(ctx: &mut Ctx, ws: &[Wd], verben: &[VerbEntry]) {
    let Some(regel) = rule_index(ID_0005) else {
        return;
    };
    for (k, w) in ws.iter().enumerate() {
        if !super::sicher(w) || !listen::finit_word(ws, k) {
            continue;
        }
        let Some(lemma) = finit_lemma(w) else {
            continue;
        };
        let Some(eintrag) = finde(verben, valenz::VERBEN, lemma, |e| e.lemma) else {
            continue;
        };
        // PERF-1b (M6): ohne Vektoren; gleiche Ergebnisse wie alle_tokens und die Einzelpflicht über rahmen_tokens.
        if valenz::frame_contains(eintrag.rahmen, "akk") {
            continue;
        }
        let dat_required = valenz::single_required(eintrag.rahmen, "dat");
        let gen_required = valenz::single_required(eintrag.rahmen, "gen");
        let (ziel, struktur) = if gen_required && !dat_required {
            ("GEN", "verb-akkusativ-statt-genitiv")
        } else if dat_required && !gen_required && !has(listen::DATIV_VERBEN, lemma) {
            ("DAT", "verb-akkusativ-statt-dativ")
        } else {
            continue;
        };
        let Some(obj) = np::np_at(ws, k + 1) else {
            continue;
        };
        if obj.start != k + 1 {
            continue;
        }
        // RP-K (Fachurteil G27): adverbialer Akkusativ der Zeit und des Maßes ist keine Objektphrase („steht jeden Tag früh auf“).
        if np::time_adverbial(ws, &obj) || np::measure_adverbial(ws, &obj) {
            continue;
        }
        let ls = np::lesarten(ws, &obj);
        // Nachgeschärft (GLE-17): nur eindeutige Akkusativphrasen. Eine Nominativlesart kann in Inversion das Subjekt sein
        // („Dort drüben steht ein Haus“); dann entscheidet die Regel nicht.
        if !only_kasus(&ls, Kasus::Akk) || verb_follows(ws, obj.end) {
            continue;
        }
        let Some(phrase) = phrasentext(ctx.text, ws, obj.start, obj.end).map(str::to_string) else {
            continue;
        };
        let ersatz = np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &ls, ziel);
        let erster = ersatz.first().cloned().unwrap_or_default();
        let (Some(erstes), Some(letztes)) = (ws.get(obj.start), ws.get(obj.end - 1)) else {
            continue;
        };
        let safety = if obj.end - obj.start > 1 {
            EditSafety::MultiToken
        } else {
            EditSafety::SingleToken
        };
        finding(
            ctx,
            regel,
            (erstes.start, letztes.end),
            vec![(w.start, w.end)],
            ersatz,
            confidence(eintrag.norm, eintrag.sicher),
            vec![
                ev("verb", lemma),
                ev("anchor", &phrase),
                ev("expected", &erster),
                ev("structure", struktur),
            ],
            safety,
        );
    }
}

/// Einziger Präpositionalrahmen eines Eintrags (über alle Rahmen): (Präposition, Kasus) oder None.
fn einziger_praep(rahmen: &'static [&'static str]) -> Option<(&'static str, &'static str)> {
    // PERF-1b (M6): ohne Vektor (gleiches Ergebnis wie über praep_rahmen: genau ein Präpositionalrahmen).
    valenz::einziger_praepositionalrahmen(rahmen)
}

/// Gemeinsame Prüfung von 0006 und 0007: Präposition der engen Liste direkt nach dem Bezugswort (`q_index`), die vom
/// einzigen Präpositionalrahmen abweicht; die Phrase danach trägt den geforderten Kasus. Liefert (Ersatz, Präposition).
fn praep_replacement(
    ws: &[Wd],
    q_index: usize,
    rahmen: &'static [&'static str],
) -> Option<(String, String)> {
    let (p, kasus_p) = einziger_praep(rahmen)?;
    let q = ws.get(q_index)?;
    if !super::sicher(q) || !praep_lesart(q) {
        return None;
    }
    let ql = q.lower();
    if ql == p || !ENG_AKK_PRAEP.contains(&&*ql) {
        return None;
    }
    if valenz::praep_contains(rahmen, &ql) {
        return None;
    }
    let obj = np::np_at(ws, q_index + 1)?;
    if obj.pron || !begleiter(ws, obj.start) || verb_follows(ws, obj.end) {
        return None;
    }
    // QG3: Eine temporale Präpositionalgruppe („für einen kurzen Moment“, „für eine Weile“) ist eine Angabe und keine Ergänzung.
    if np::zeitangabe(ws, &obj) {
        return None;
    }
    let ls = np::lesarten(ws, &obj);
    let kasus = match kasus_p {
        "akk" => Kasus::Akk,
        "dat" => Kasus::Dat,
        "gen" => Kasus::Gen,
        _ => return None,
    };
    if !only_kasus(&ls, kasus) {
        return None;
    }
    Some((p.to_string(), q.text.to_string()))
}

/// OG-DE-KASUS-0006 mit der eigenen Verbliste.
pub fn check_verb_praep(ctx: &mut Ctx, ws: &[Wd]) {
    check_verb_praep_with(ctx, ws, valenz::VERBEN);
}

// PRUEFLISTE: GL2B-003, GLP4-021 (unbelegte Verben mit Präpositionalrahmen, Konfidenz 0; unverändert).
fn check_verb_praep_with(ctx: &mut Ctx, ws: &[Wd], verben: &[VerbEntry]) {
    let Some(regel) = rule_index(ID_0006) else {
        return;
    };
    for (k, w) in ws.iter().enumerate() {
        if !super::sicher(w) || !listen::finit_word(ws, k) {
            continue;
        }
        let Some(lemma) = finit_lemma(w) else {
            continue;
        };
        let Some(eintrag) = finde(verben, valenz::VERBEN, lemma, |e| e.lemma) else {
            continue;
        };
        let Some((ersatz, q_text)) = praep_replacement(ws, k + 1, eintrag.rahmen) else {
            continue;
        };
        let Some(q_word) = ws.get(k + 1) else {
            continue;
        };
        finding(
            ctx,
            regel,
            (q_word.start, q_word.end),
            vec![(w.start, w.end)],
            vec![ersatz.clone()],
            confidence(eintrag.norm, eintrag.sicher),
            vec![
                ev("verb", lemma),
                ev("conjunction", &q_text),
                ev("expected", &ersatz),
                ev("structure", "verb-praeposition"),
            ],
            EditSafety::SingleToken,
        );
    }
}

/// OG-DE-KASUS-0007 mit der eigenen Adjektivliste.
pub fn check_adj_praep(ctx: &mut Ctx, ws: &[Wd]) {
    check_adj_praep_with(ctx, ws, valenz::ADJEKTIVE);
}

// PRUEFLISTE: GL2B-004, GLP4-022 (unbelegte Adjektive mit Präpositionalrahmen nach Kopula, Konfidenz 0; unverändert).
fn check_adj_praep_with(ctx: &mut Ctx, ws: &[Wd], adjektive: &[AdjEntry]) {
    let Some(regel) = rule_index(ID_0007) else {
        return;
    };
    for (k, w) in ws.iter().enumerate() {
        if !super::sicher(w) || k == 0 {
            continue;
        }
        let Some(lemma) =
            w.an.iter()
                .find(|a| a.tag.starts_with("ADJ:") || a.tag.starts_with("PA2:"))
                .map(|a| &*a.lemma)
        else {
            continue;
        };
        if w.an
            .iter()
            .any(|a| (a.tag.starts_with("ADJ:") || a.tag.starts_with("PA2:")) && &*a.lemma != lemma)
        {
            continue;
        }
        let Some(eintrag) = finde(adjektive, valenz::ADJEKTIVE, lemma, |e| e.lemma) else {
            continue;
        };
        let kopula = ws.get(k - 1).is_some_and(|v| {
            v.an.iter()
                .any(|a| tags::finite(&a.tag).is_some() && KOPULA.contains(&&*a.lemma))
        });
        if !kopula {
            continue;
        }
        let Some((ersatz, q_text)) = praep_replacement(ws, k + 1, eintrag.rahmen) else {
            continue;
        };
        let Some(q_wort) = ws.get(k + 1) else {
            continue;
        };
        finding(
            ctx,
            regel,
            (q_wort.start, q_wort.end),
            vec![(w.start, w.end)],
            vec![ersatz.clone()],
            confidence(eintrag.norm, eintrag.sicher),
            vec![
                ev("anchor", w.text),
                ev("conjunction", &q_text),
                ev("expected", &ersatz),
                ev("structure", "adjektiv-praeposition"),
            ],
            EditSafety::SingleToken,
        );
    }
}

/// OG-DE-KASUS-0008: Platzierungsverb (ohne Partikel) mit Akkusativobjekt; danach eine Wechselpräposition und eine
/// Dativphrase mit „dem“ oder „einem“ im Singular (maskulin oder neutral): Ort statt Ziel.
// PRUEFLISTE: GL2B-005, GLP4-023 (Runde 3: unbelegte Wechselpräpositionen hinter und vor, Konfidenz 0; seit Runde 4 belegt, also certain).
/// F9-DE: `hinter_einschub` are the words behind an insertion that closes the part (SatzView::behind_insertion; empty otherwise).
pub fn check_switch(ctx: &mut Ctx, ws: &[Wd], hinter_einschub: &[Wd]) {
    check_switch_with(ctx, ws, hinter_einschub, valenz::PRAEPOSITIONEN);
}

/// Kern von 0008 mit einer übergebenen Präpositionstabelle (Produkt: eigene Liste; Tests: synthetische Einträge).
fn check_switch_with(ctx: &mut Ctx, ws: &[Wd], hinter_einschub: &[Wd], tabelle: &[PraepEntry]) {
    let Some(regel) = rule_index(ID_0008) else {
        return;
    };
    for (k, w) in ws.iter().enumerate() {
        if !super::sicher(w) || !listen::finit_word(ws, k) {
            continue;
        }
        let Some(lemma) = finit_lemma(w) else {
            continue;
        };
        if !PLATZIERUNG.contains(&lemma) {
            continue;
        }
        let Some(obj) = np::np_at(ws, k + 1) else {
            continue;
        };
        // RP-K: adverbialer Akkusativ der Zeit und des Maßes ist kein Platzierungsobjekt.
        if obj.pron
            || obj.start != k + 1
            || np::time_adverbial(ws, &obj)
            || !akkusativ_objekt(&np::lesarten(ws, &obj))
        {
            continue;
        }
        let Some(prep) = ws.get(obj.end) else {
            continue;
        };
        let pl = prep.lower();
        if !super::sicher(prep) || !praep_lesart(prep) || !WECHSEL.contains(&&*pl) {
            continue;
        }
        let konf = finde(tabelle, valenz::PRAEPOSITIONEN, &pl, |e| e.lemma)
            .map_or(KONF_UNBEKANNT, |e| confidence(e.norm, e.sicher))
            .min(KONF_WAHRSCHEINLICH);
        let Some(dat) = ws.get(obj.end + 1) else {
            continue;
        };
        let dl = dat.lower();
        if dl != "dem" && dl != "einem" {
            continue;
        }
        let Some(place) = np::np_at(ws, obj.end + 1) else {
            continue;
        };
        if place.pron || place.start != obj.end + 1 {
            continue;
        }
        let ls = np::lesarten(ws, &place);
        if !only_kasus(&ls, Kasus::Dat)
            || ls.iter().any(|l| l.plural || l.genus == Some(Genus::Fem))
        {
            continue;
        }
        // F9-DE K2-4: a time expression as the dative group („an einem Montag“, „in dem Augenblick“) is no place of the object;
        // the accusative would be a wrong correction of a time adverbial.
        if np::zeitpp_ende(ws, obj.end).is_some() {
            continue;
        }
        // F11 (rule version 3): reported only where no possible reading of the first predicate explains the dative.
        if predicate_ends(ws, place.end)
            .iter()
            .any(|&end| predicate_explains_dative(&ws[..end], k, place.end))
        {
            continue;
        }
        // F9-DE K2-1: the same direction behind an inserted clause that the dative group closes (only when no verb stands there);
        // the dative group is then a place (grammis „Wechselpräpositionen“).
        if place.end == ws.len()
            && !hinter_einschub.iter().any(super::verbish)
            && richtung_ab(hinter_einschub, 0)
        {
            continue;
        }
        let Some(phrase) = phrasentext(ctx.text, ws, place.start, place.end).map(str::to_string)
        else {
            continue;
        };
        let ersatz = np::replacement_kasus(ctx.lex, ctx.text, ws, &place, &ls, "AKK");
        let erster = ersatz.first().cloned().unwrap_or_default();
        let (Some(erstes), Some(letztes)) = (ws.get(place.start), ws.get(place.end - 1)) else {
            continue;
        };
        finding(
            ctx,
            regel,
            (erstes.start, letztes.end),
            vec![(prep.start, prep.end), (w.start, w.end)],
            ersatz,
            konf,
            vec![
                ev("verb", lemma),
                ev("conjunction", prep.text),
                ev("anchor", &phrase),
                ev("expected", &erster),
                ev("structure", "wechsel-ort-statt-ziel"),
            ],
            EditSafety::MultiToken,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::contract::{Candidate, Certainty, Lexicon, Region, WordAnalysis};
    use crate::rules::words::An;
    use std::rc::Rc;

    /// Lexikon ohne Einträge: Ersatzformen bleiben leer; die Befundlogik wird unabhängig vom Lexikon geprüft.
    struct Empty;
    impl Lexicon for Empty {
        fn analyze(&self, _: &str, _: bool, _: Region) -> WordAnalysis {
            WordAnalysis {
                candidates: Rc::from(Vec::<Candidate>::new()),
                flags: 0,
            }
        }
        fn synthesize(&self, _: &str, _: &str) -> Vec<String> {
            Vec::new()
        }
        fn revision(&self) -> &str {
            "test"
        }
    }

    /// Wörter eines Satzes mit Lesarten (Lemma, Tag); Byte-Positionen aus dem Text.
    fn build<'a>(text: &'a str, parts: &[(&str, &[(&str, &str)])]) -> Vec<Wd<'a>> {
        let mut search = 0usize;
        let mut out = Vec::new();
        for (word, lesarten) in parts {
            let start = search + text[search..].find(word).expect("Wort im Text");
            let end = start + word.len();
            search = end;
            let an: Vec<An> = lesarten
                .iter()
                .map(|(l, t)| An {
                    lemma: Rc::from(*l),
                    tag: Rc::from(*t),
                })
                .collect();
            out.push(Wd {
                text: &text[start..end],
                start: start as u32,
                end: end as u32,
                number: false,
                elided: false,
                declared: false,
                truncated: false,
                komp: false,
                tb: std::cell::Cell::new(u32::MAX),
                klein: crate::rules::unicode::klein(&text[start..end]),
                an,
            });
        }
        out
    }

    /// Befunde einer Regel mit ihrer Sicherheitsklasse.
    fn findings(ctx: &Ctx, regel: &str) -> Vec<Certainty> {
        let id = rule_index(regel).expect("Regel bekannt");
        ctx.out
            .iter()
            .filter(|f| f.rule == id)
            .map(|f| f.certainty)
            .collect()
    }

    fn ctx<'t>(text: &'t str, lex: &'t dyn Lexicon) -> Ctx<'t, 't> {
        Ctx {
            text,
            lex,
            region: Region::De,
            disabled: crate::rules::SwitchOff::no(),
            epoch: crate::rules::EPOCHE_MODERN,
            out: Vec::new(),
        }
    }

    const WARTEN: &[VerbEntry] = &[VerbEntry {
        lemma: "warten",
        rahmen: &["|präp:auf+akk"],
        norm: true,
        sicher: true,
    }];
    const WARTEN_UNBELEGT: &[VerbEntry] = &[VerbEntry {
        lemma: "warten",
        rahmen: &["|präp:auf+akk"],
        norm: false,
        sicher: true,
    }];

    #[test]
    fn verb_praeposition_attested_certain_unattested_unknown() {
        let text = "Wir warten für den Bus.";
        let ws = build(
            text,
            &[
                ("Wir", &[("wir", "PRO:PER:NOM:PLU:1")]),
                ("warten", &[("warten", "VER:1:PLU:PRÄ:SFT")]),
                ("für", &[("für", "PRP:AKK")]),
                ("den", &[("der", "ART:DEF:AKK:SIN:MAS")]),
                ("Bus", &[("Bus", "SUB:AKK:SIN:MAS")]),
            ],
        );
        let lex = Empty;
        let mut attested_ctx = ctx(text, &lex);
        check_verb_praep_with(&mut attested_ctx, &ws, WARTEN);
        assert_eq!(
            findings(&attested_ctx, ID_0006),
            vec![Certainty::Certain],
            "belegter Eintrag: sicherer Befund"
        );
        let mut unattested_ctx = ctx(text, &lex);
        check_verb_praep_with(&mut unattested_ctx, &ws, WARTEN_UNBELEGT);
        assert_eq!(
            findings(&unattested_ctx, ID_0006),
            vec![Certainty::Unknown],
            "unbelegter Eintrag: Sicherheit unbekannt, nicht likely"
        );
    }

    #[test]
    fn verb_praeposition_richtige_praeposition_schweigt() {
        let text = "Wir warten auf den Bus.";
        let ws = build(
            text,
            &[
                ("Wir", &[("wir", "PRO:PER:NOM:PLU:1")]),
                ("warten", &[("warten", "VER:1:PLU:PRÄ:SFT")]),
                ("auf", &[("auf", "PRP:AKK")]),
                ("den", &[("der", "ART:DEF:AKK:SIN:MAS")]),
                ("Bus", &[("Bus", "SUB:AKK:SIN:MAS")]),
            ],
        );
        let lex = Empty;
        let mut c = ctx(text, &lex);
        check_verb_praep_with(&mut c, &ws, WARTEN);
        assert!(findings(&c, ID_0006).is_empty());
    }

    #[test]
    fn verb_akkusativ_instead_genitiv_attested_and_unattested() {
        let text = "Wir gedenken die Opfer.";
        let ws = build(
            text,
            &[
                ("Wir", &[("wir", "PRO:PER:NOM:PLU:1")]),
                ("gedenken", &[("gedenken", "VER:1:PLU:PRÄ:SFT")]),
                ("die", &[("der", "ART:DEF:AKK:PLU")]),
                ("Opfer", &[("Opfer", "SUB:AKK:PLU:NEU")]),
            ],
        );
        const GEDENKEN: &[VerbEntry] = &[VerbEntry {
            lemma: "gedenken",
            rahmen: &["gen|"],
            norm: true,
            sicher: true,
        }];
        let lex = Empty;
        let mut belegt_ctx = ctx(text, &lex);
        check_verb_kasus_with(&mut belegt_ctx, &ws, GEDENKEN);
        assert_eq!(
            findings(&belegt_ctx, ID_0005),
            vec![Certainty::Certain],
            "belegter Genitivverb: sicher"
        );
        const GEDENKEN_UNBELEGT: &[VerbEntry] = &[VerbEntry {
            lemma: "gedenken",
            rahmen: &["gen|"],
            norm: false,
            sicher: true,
        }];
        let mut amtlich = ctx(text, &lex);
        check_verb_kasus_with(&mut amtlich, &ws, GEDENKEN_UNBELEGT);
        assert_eq!(
            findings(&amtlich, ID_0005),
            vec![Certainty::Unknown],
            "unbelegter Eintrag der Produktliste: unbekannt"
        );
    }

    #[test]
    fn adjektiv_praeposition_attested_and_unattested() {
        let text = "Er ist stolz für den Sohn.";
        let ws = build(
            text,
            &[
                ("Er", &[("er", "PRO:PER:NOM:SIN:3")]),
                ("ist", &[("sein", "VER:3:SIN:PRÄ:SFT")]),
                ("stolz", &[("stolz", "ADJ:PRD:GRU")]),
                ("für", &[("für", "PRP:AKK")]),
                ("den", &[("der", "ART:DEF:AKK:SIN:MAS")]),
                ("Sohn", &[("Sohn", "SUB:AKK:SIN:MAS")]),
            ],
        );
        const STOLZ: &[AdjEntry] = &[AdjEntry {
            lemma: "stolz",
            rahmen: &["|präp:auf+akk"],
            norm: true,
            sicher: true,
        }];
        const STOLZ_UNBELEGT: &[AdjEntry] = &[AdjEntry {
            lemma: "stolz",
            rahmen: &["|präp:auf+akk"],
            norm: false,
            sicher: true,
        }];
        let lex = Empty;
        let mut c = ctx(text, &lex);
        check_adj_praep_with(&mut c, &ws, STOLZ);
        assert_eq!(findings(&c, ID_0007), vec![Certainty::Certain]);
        let mut u = ctx(text, &lex);
        check_adj_praep_with(&mut u, &ws, STOLZ_UNBELEGT);
        assert_eq!(findings(&u, ID_0007), vec![Certainty::Unknown]);
    }

    #[test]
    fn praeposition_akkusativ_attested_and_unattested() {
        let text = "Er kommt ab den Tag.";
        let ws = build(
            text,
            &[
                ("Er", &[("er", "PRO:PER:NOM:SIN:3")]),
                ("kommt", &[("kommen", "VER:3:SIN:PRÄ:SFT")]),
                ("ab", &[("ab", "PRP:DAT")]),
                ("den", &[("der", "ART:DEF:AKK:SIN:MAS")]),
                ("Tag", &[("Tag", "SUB:AKK:SIN:MAS")]),
            ],
        );
        const AB: &[PraepEntry] = &[PraepEntry {
            lemma: "ab",
            kasus: &["dat"],
            ty: "einfach",
            norm: true,
            sicher: true,
        }];
        const AB_UNBELEGT: &[PraepEntry] = &[PraepEntry {
            lemma: "ab",
            kasus: &["dat"],
            ty: "einfach",
            norm: false,
            sicher: true,
        }];
        let lex = Empty;
        let mut c = ctx(text, &lex);
        check_praep_with(&mut c, &ws, Boundary::SentenceEnd, AB);
        assert_eq!(findings(&c, ID_0004), vec![Certainty::Certain]);
        let mut u = ctx(text, &lex);
        check_praep_with(&mut u, &ws, Boundary::SentenceEnd, AB_UNBELEGT);
        assert_eq!(findings(&u, ID_0004), vec![Certainty::Unknown]);
    }

    #[test]
    fn wechsel_platzierung_belegt_likely_unbelegt_unknown() {
        let text = "Er legte das Buch in dem Schrank.";
        let ws = build(
            text,
            &[
                ("Er", &[("er", "PRO:PER:NOM:SIN:3")]),
                ("legte", &[("legen", "VER:3:SIN:PRT:SFT")]),
                (
                    "das",
                    &[
                        ("der", "ART:DEF:AKK:SIN:NEU"),
                        ("der", "ART:DEF:NOM:SIN:NEU"),
                    ],
                ),
                (
                    "Buch",
                    &[("Buch", "SUB:AKK:SIN:NEU"), ("Buch", "SUB:NOM:SIN:NEU")],
                ),
                ("in", &[("in", "PRP:DAT")]),
                ("dem", &[("der", "ART:DEF:DAT:SIN:MAS")]),
                ("Schrank", &[("Schrank", "SUB:DAT:SIN:MAS")]),
            ],
        );
        let lex = Empty;
        let mut c = ctx(text, &lex);
        check_switch(&mut c, &ws, &[]);
        assert_eq!(
            findings(&c, ID_0008),
            vec![Certainty::Likely],
            "belegte Wechselpräposition „in“: wahrscheinlich (F9-DE K2-4), auch bei Nominativlesart des Objekts"
        );

        let text2 = "Er legte das Buch hinter dem Schrank.";
        let ws2 = build(
            text2,
            &[
                ("Er", &[("er", "PRO:PER:NOM:SIN:3")]),
                ("legte", &[("legen", "VER:3:SIN:PRT:SFT")]),
                ("das", &[("der", "ART:DEF:AKK:SIN:NEU")]),
                ("Buch", &[("Buch", "SUB:AKK:SIN:NEU")]),
                ("hinter", &[("hinter", "PRP:DAT")]),
                ("dem", &[("der", "ART:DEF:DAT:SIN:MAS")]),
                ("Schrank", &[("Schrank", "SUB:DAT:SIN:MAS")]),
            ],
        );
        const HINTER_UNBELEGT: &[PraepEntry] = &[PraepEntry {
            lemma: "hinter",
            kasus: &["akk", "dat"],
            ty: "wechselpräposition",
            norm: false,
            sicher: true,
        }];
        let mut u = ctx(text2, &lex);
        check_switch_with(&mut u, &ws2, &[], HINTER_UNBELEGT);
        assert_eq!(
            findings(&u, ID_0008),
            vec![Certainty::Unknown],
            "unbelegte Wechselpräposition „hinter“: unbekannt"
        );
    }

    #[test]
    fn switch_partikel_is_silent() {
        let text = "Er stellte die Vase in dem Regal ab.";
        let ws = build(
            text,
            &[
                ("Er", &[("er", "PRO:PER:NOM:SIN:3")]),
                ("stellte", &[("stellen", "VER:3:SIN:PRT:SFT")]),
                ("die", &[("der", "ART:DEF:AKK:SIN:FEM")]),
                ("Vase", &[("Vase", "SUB:AKK:SIN:FEM")]),
                ("in", &[("in", "PRP:DAT")]),
                ("dem", &[("der", "ART:DEF:DAT:SIN:MAS")]),
                ("Regal", &[("Regal", "SUB:DAT:SIN:NEU")]),
                ("ab", &[("ab", "ZUS")]),
            ],
        );
        let lex = Empty;
        let mut c = ctx(text, &lex);
        check_switch(&mut c, &ws, &[]);
        assert!(findings(&c, ID_0008).is_empty());
    }
}
