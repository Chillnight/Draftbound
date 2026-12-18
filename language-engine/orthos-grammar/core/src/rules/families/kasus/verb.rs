// W7-GrammatikEngine: Regeln OG-DE-VERB-0001 (sein statt haben bei transitivem Partizip mit Akkusativobjekt) und
// OG-DE-VERB-0002 (haben statt sein bei Partizip aus der Sein-Liste), vorbehaltlich C0.
// VERB-0001 (Nr. 34): finit „sein“, danach nur Adverbien, eine Akkusativphrase (ohne Nominativlesart, wenn ein Subjekt im
// Teilsatz steht), nur Adverbien, dann ein Partizip II aus listen::HABEN_PERFEKT als letztes Verb des Teilsatzes.
// Die Kopula-Lesart und die adjektivische Lesart des Partizips scheiden aus: eine Kopula regiert keinen Akkusativ, und
// ein prädikatives Adjektiv nimmt kein Akkusativobjekt vor sich. Zeitangaben („ein Mal“) sind keine Objekte.
// VERB-0002 (Nr. 36): finit „haben“, danach das Partizip II aus listen::SEIN_PERFEKT als erstes Verb, ein Subjekt im
// Teilsatz und kein Akkusativobjekt (auch nicht hinter dem Hilfsverb) zwischen beiden. Lageverben (sitzen, liegen,
// stehen) sind nicht in der Liste (G-26: regionale Perfektvarianten führen nie zu einem Fehler).
// Konfidenz: VERB-0001 900 (Akkusativ ohne Nominativlesart und verlässliches Genus) bzw. 880 (Nominativlesart durch Subjekt
// ausgeschlossen oder Genus unverlässlich, Topfen-Regel);
// VERB-0002 880. Ersatz: das Hilfsverb in der Person, Zahl und Zeit der Vorlage (Synthese über Lexicon::synthesize).
use super::listen;
use super::np;
use crate::contract::{EditSafety, Lexicon, Replacement};
use crate::rules::morph::inflect;
use crate::rules::tags;
use crate::rules::words::{An, Wd};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};
use std::rc::Rc;

/// Befundpfade VERB-0001 und VERB-0002 je Teilsatz.
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    sein_instead_haben(ctx, ws);
    haben_instead_sein(ctx, ws);
}

/// Ersatz des Hilfsverbs: die Form von `lemma_ziel` mit Person, Zahl und Zeit der Vorlage (finite Analysen des Wortes).
fn switch_hilfsverb(lex: &dyn Lexicon, verb: &Wd, lemma_target: &str) -> Vec<String> {
    // Im Perfekt zählt der Indikativ; Konjunktivlesarten des Wortes (z. B. „habe“) werden nur als Rückfall genutzt.
    let mut forms = switch_with_modus(lex, verb, lemma_target, false);
    if forms.is_empty() {
        forms = switch_with_modus(lex, verb, lemma_target, true);
    }
    // Die Schreibung des Originals bleibt erhalten: ein kleingeschriebenes Verb ersetzt nur durch Kleinschreibung.
    if !verb.first_upper() {
        forms.retain(|s| !s.chars().next().is_some_and(char::is_uppercase));
    }
    // Kurzformen (z. B. „wär“ neben „wäre“) werden nicht vorgeschlagen.
    let full = forms.clone();
    forms.retain(|s| {
        !full
            .iter()
            .any(|t| t.len() > s.len() && t.starts_with(s.as_str()))
    });
    forms
}

/// Formen von `lemma_ziel` zu den finiten Analysen des Wortes (Person, Zahl, Zeit wie die Vorlage). Mit `konjunktiv`
/// werden nur Konjunktivzeiten (KJ1, KJ2) berücksichtigt, sonst alle übrigen Zeiten.
fn switch_with_modus(
    lex: &dyn Lexicon,
    verb: &Wd,
    lemma_ziel: &str,
    konjunktiv: bool,
) -> Vec<String> {
    let mut formen: Vec<String> = Vec::new();
    for a in &verb.an {
        let Some(f) = tags::finite(&a.tag) else {
            continue;
        };
        if f.tense.starts_with("KJ") != konjunktiv {
            continue;
        }
        let person = (f.person as char).to_string();
        let target = An {
            lemma: Rc::from(lemma_ziel),
            tag: Rc::clone(&a.tag),
        };
        for s in inflect(lex, &[&target], &person, f.number, Some(f.tense)) {
            if !formen.contains(&s) {
                formen.push(s);
            }
        }
    }
    formen
}

/// GLP4-013: Das Wort vor dem Hilfsverb an Index `k` ist ein Subjektpronomen (das Subjekt ist damit sicher bestimmt).
fn aux_index_pronomen(ws: &[Wd], k: usize) -> bool {
    k >= 1 && ws.get(k - 1).is_some_and(super::sicher::subjekt_pronomen)
}

/// GLP4-013: Akkusativpronomen mit nur einer Kasuslesart (ihn, mich, dich) als einzige Phrase der Objektstelle.
fn unambiguous_akk_pronomen(ws: &[Wd], obj: &np::Np) -> bool {
    obj.pron
        && obj.end == obj.start + 1
        && ws
            .get(obj.start)
            .is_some_and(|w| matches!(w.lower().as_ref(), "ihn" | "mich" | "dich"))
}

/// GLP4-014 (Runde 2): Verben der Sein-Liste, deren Perfekt im lokalen DEUGRA-Auszug nur mit „ist“ steht (S. 42–47: bleiben,
/// gehen, gelingen, geraten, geschehen, kommen, laufen, sterben). Fahren ist ausgenommen (hat bei Akkusativobjekt).
const SICHER_SEIN: [&str; 34] = [
    "aufgehen",
    "untergehen",
    "bleiben",
    "gehen",
    "gelingen",
    "geraten",
    "geschehen",
    "kommen",
    "laufen",
    "sterben",
    "ankommen",
    "aufstehen",
    "aufwachen",
    "einschlafen",
    "aussteigen",
    "einsteigen",
    "umsteigen",
    "erscheinen",
    "verschwinden",
    "passieren",
    "werden",
    "ertrinken",
    "entstehen",
    "misslingen",
    "begegnen",
    "scheitern",
    "verreisen",
    "abreisen",
    "zurückkehren",
    "zurückkommen",
    "heimkehren",
    "aufwachsen",
    "erwachen",
    "umziehen",
];

/// GLP4-014: Im Teilsatz steht kein Akkusativobjekt außerhalb einer Präpositionalphrase. Subjektpronomen (er, ich, du, wir, ihr,
/// es, sie) zählen nicht als Objekt, weil sie die Subjektstelle besetzen.
fn no_akk_objekt(ws: &[Wd]) -> bool {
    ws.iter().enumerate().all(|(j, w)| {
        !np::has_akk_lesart(w)
            || np::in_pp(ws, j)
            || super::sicher::subjekt_pronomen(w)
            || w.text.eq_ignore_ascii_case("sie")
    })
}

/// GLP4-014: sicherer Teilzweig VERB-0002: Partizip aus SICHER_SEIN, kein Akkusativobjekt im Teilsatz.
fn certain_sein(ws: &[Wd], pii: &Wd) -> bool {
    pii.an.iter().any(|a| SICHER_SEIN.contains(&&*a.lemma)) && no_akk_objekt(ws)
}

/// Zwischen zwei Wortindizes steht eine Präposition (Richtungs- oder Ortsangabe).
fn pp_between(ws: &[Wd], von: usize, to: usize) -> bool {
    ws.get(von..to).is_some_and(|zw| {
        zw.iter()
            .any(|w| w.an.iter().any(|a| a.tag.starts_with("PRP")))
    })
}

/// Der Text einer Phrase aus dem Originaltext (Byte-Spanne vom ersten bis zum letzten Wort).
fn phrasentext(text: &str, ws: &[Wd], np: &np::Np) -> String {
    match (ws.get(np.start), ws.get(np.end.saturating_sub(1))) {
        (Some(a), Some(b)) => text
            .get(a.start as usize..b.end as usize)
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    }
}

/// OG-DE-VERB-0001: „sein“ statt „haben“ vor einem transitiven Partizip mit Akkusativobjekt.
/// Komplexität: O(w * (Fenster 6 + Analysen 64)) mit w Wörtern des Teilsatzes.
fn sein_instead_haben(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(super::ID_VERB_0001) else {
        return;
    };
    for (k, aux) in ws.iter().enumerate() {
        if (k == 0 && aux.first_upper()) || !listen::finit_with_lemma(ws, k, "sein") {
            continue;
        }
        let mut j = k + 1;
        while ws.get(j).is_some_and(super::is_adverb) {
            j += 1;
        }
        // Heuristisch: eine Zeitangabe zwischen Hilfsverb und Objekt („letzte Woche“) wird übersprungen.
        if let Some(e) = np::time_np_end(ws, j) {
            j = e;
            while ws.get(j).is_some_and(super::is_adverb) {
                j += 1;
            }
        }
        let Some(obj) = np::np_at(ws, j) else {
            continue;
        };
        if np::zeitangabe(ws, &obj) || np::idiom(ws, &obj) {
            continue;
        }
        // Satzbau: ein Nominativsubjekt mit passender Zahl steht vor dem Hilfsverb (Inversion ohne Subjekt davor: keine Meldung).
        let numerus = np::verb_numerus(aux);
        if numerus.is_empty() || !np::subjekt_before(ws, k, &numerus, &obj) {
            continue;
        }
        let mut m = obj.end;
        while ws.get(m).is_some_and(super::is_adverb) {
            m += 1;
        }
        let Some(pii) = ws.get(m) else { continue };
        if !super::sicher(pii) || !listen::partizip_ii_in(pii, listen::HABEN_PERFEKT) {
            continue;
        }
        let between_verb = ws
            .get(obj.end..m)
            .is_some_and(|zw| zw.iter().any(super::verbish));
        if between_verb || super::verb_after(ws, m + 1) {
            continue;
        }
        let ls = np::lesarten(ws, &obj);
        let nom = np::nom_blockiert(ws, &obj);
        let (set, removed) = np::kasus_set(&ls, nom);
        if set.len() != 1 || set.first() != Some(&np::Kasus::Akk) {
            continue;
        }
        let formen = switch_hilfsverb(ctx.lex, aux, "haben");
        let Some(erste) = formen.first().cloned() else {
            continue;
        };
        // GLP4-013 (Runde 2): sicher, wenn die Nominativlesart entfernt ist, weil ein Subjektpronomen unmittelbar vor dem Hilfsverb
        // steht (die Phrase ist dann Akkusativ), oder wenn die Phrase ein eindeutiges Akkusativpronomen (ihn, mich, dich) ist.
        // Rest (sie, es, uns, euch; entfernt ohne Subjektpronomen; Genus unsicher): 880, Kennung GLP4-013 bleibt bestehen.
        let unambiguous =
            (removed && aux_index_pronomen(ws, k)) || unambiguous_akk_pronomen(ws, &obj);
        let confidence = if unambiguous || (!removed && np::genus_verlaesslich(ws, &obj)) {
            900
        } else {
            880
        };
        let anker = phrasentext(ctx.text, ws, &obj);
        let evidence = vec![
            ev("verb", aux.text),
            ev("verb2", pii.text),
            ev("expected", &erste),
            ev("anchor", &anker),
        ];
        let repl: Vec<Replacement> = formen
            .iter()
            .map(|v| Replacement {
                value: v.clone(),
                safety: EditSafety::SingleToken,
            })
            .collect();
        ctx.push(Finding {
            rule: regel,
            start: aux.start,
            end: aux.end,
            insertion: NO_INSERTION,
            related: vec![(pii.start, pii.end)],
            repl,
            konfidenz: confidence,
            evidence,
        });
    }
}

/// OG-DE-VERB-0002: „haben“ statt „sein“ vor einem Partizip aus der Sein-Liste (ohne Akkusativobjekt).
/// GLP4-014 (Runde 2): sicherer Teilzweig für SICHER_SEIN ohne Akkusativobjekt (900); der Rest bleibt 880 (Kennung GLP4-014).
/// Komplexität: O(w^2) im ungünstigsten Fall (Suche nach dem Partizip je Hilfsverb), w <= Teilsatzlänge.
fn haben_instead_sein(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(super::ID_VERB_0002) else {
        return;
    };
    for (k, hab) in ws.iter().enumerate() {
        if (k == 0 && hab.first_upper()) || !listen::finit_with_lemma(ws, k, "haben") {
            continue;
        }
        let Some(m) = (k + 1..ws.len()).find(|&x| ws.get(x).is_some_and(super::verbish)) else {
            // RK24-P15: kein Verb danach, das Hilfsverb steht am Teilsatzende (Verbletztstellung, Nebensatz).
            haben_last(ctx, ws, k, regel);
            continue;
        };
        let Some(pii) = ws.get(m) else { continue };
        if !super::sicher(pii) || !listen::partizip_ii_in(pii, listen::SEIN_PERFEKT) {
            continue;
        }
        if super::verb_after(ws, m + 1)
            || !np::subjekt_present(ws)
            || objekt_before_partizip(ws, k, m)
        {
            continue;
        }
        // „fahren“ und „laufen“ bilden das Perfekt mit „haben“ auch mit (elliptischem) Akkusativobjekt. Die Meldung
        // verlangt deshalb eine Richtungs- oder Ortsangabe mit Präposition zwischen Hilfsverb und Partizip.
        let richtungslos = pii
            .an
            .iter()
            .any(|a| matches!(&*a.lemma, "fahren" | "laufen"));
        if richtungslos && !pp_between(ws, k + 1, m) {
            continue;
        }
        let formen = switch_hilfsverb(ctx.lex, hab, "sein");
        let Some(erste) = formen.first().cloned() else {
            continue;
        };
        let evidence = vec![
            ev("verb", hab.text),
            ev("verb2", pii.text),
            ev("expected", &erste),
        ];
        let repl: Vec<Replacement> = formen
            .iter()
            .map(|v| Replacement {
                value: v.clone(),
                safety: EditSafety::SingleToken,
            })
            .collect();
        ctx.push(Finding {
            rule: regel,
            start: hab.start,
            end: hab.end,
            insertion: NO_INSERTION,
            related: vec![(pii.start, pii.end)],
            repl,
            konfidenz: if certain_sein(ws, pii) { 900 } else { 880 },
            evidence,
        });
    }
}

/// Zwischen den Hilfsverb und das Partizip passt eine Nominalphrase im Akkusativ (außerhalb einer Präpositionalphrase):
/// das Verb ist dann transitiv und das Perfekt mit „haben“ richtig.
fn akk_objekt_between(ws: &[Wd], von: usize, bis: usize) -> bool {
    let mut pp = false;
    let mut x = von;
    while x < bis {
        // Heuristisch: eine Zeitangabe („letzte Woche“, „den ganzen Tag“) ist kein Objekt und wird übersprungen.
        if let Some(e) = np::time_np_end(ws, x) {
            if e <= bis {
                x = e;
                pp = false;
                continue;
            }
        }
        let Some(w) = ws.get(x) else { return true };
        if praep_word(w) {
            pp = true;
        } else if np::has_akk_lesart(w) && !pp {
            return true;
        } else if !(np::nominal_word(w) || pp_begleiter(w) || w.an.is_empty()) {
            pp = false;
        }
        x += 1;
    }
    false
}

/// RK24-P15: Präposition, auch verschmolzen mit dem Artikel („am Abend“, „im Herbst“): sie öffnet eine Präpositionalphrase.
fn praep_word(w: &Wd) -> bool {
    w.an.iter().any(|a| a.tag.starts_with("PRP"))
        || matches!(
            w.lower().as_ref(),
            "am" | "im"
                | "zum"
                | "zur"
                | "vom"
                | "beim"
                | "ins"
                | "ans"
                | "aufs"
                | "fürs"
                | "ums"
                | "durchs"
                | "übers"
                | "unters"
                | "vors"
                | "hinters"
                | "hinterm"
                | "überm"
                | "unterm"
                | "vorm"
        )
}

/// RK24-P15: Begleiter und Adjektive, die innerhalb einer Präpositionalphrase zwischen Präposition und Nomen stehen.
fn pp_begleiter(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("ART")
            || a.tag.starts_with("PRO:POS")
            || a.tag.starts_with("PRO:DEM")
            || a.tag.starts_with("PRO:IND")
            || a.tag.starts_with("ADJ")
    })
}

/// RK24-P15: Das Wort an Index `j` steht in einer Präpositionalphrase (Präposition oder Verschmelzung davor; dazwischen nur Nomen,
/// Begleiter und Adjektive). Anders als np::in_pp zählen Artikel und Possessivpronomen dazwischen („In der Nacht“).
fn in_pp_local(ws: &[Wd], j: usize) -> bool {
    let mut i = j;
    while i > 0 {
        i -= 1;
        let Some(w) = ws.get(i) else { return false };
        if praep_word(w) {
            return true;
        }
        if !(np::nominal_word(w) || pp_begleiter(w) || w.an.is_empty()) {
            return false;
        }
    }
    false
}

/// RK24-P15: Ein Nominativkopf (Subjektkandidat) steht vor Index `k` außerhalb einer Präpositionalphrase.
fn subjekt_before_index(ws: &[Wd], k: usize) -> bool {
    (0..k).any(|i| !in_pp_local(ws, i) && nom_head(&ws[i]))
}

/// RK24-P15 (VERB-0002, Version 3): Akkusativobjekt zwischen Hilfsverb (Index `k`) und Partizip (Index `m`). Steht vor dem Hilfsverb
/// ein Subjekt, zählt jede Akkusativphrase zwischen beiden wie bisher. Steht davor kein Subjekt, folgt das Subjekt dem Verb (Vorfeld
/// mit Adverbial, „Nach der Reise hat die Gruppe … angekommen“): dann ist eine einzige mehrdeutige Phrase das Subjekt, und ein Objekt
/// liegt nur bei eindeutigem Akkusativ oder bei einer zweiten Phrase mit Akkusativlesart vor. Präpositionalphrasen und Zeitangaben zählen
/// nicht.
fn objekt_before_partizip(ws: &[Wd], k: usize, m: usize) -> bool {
    // „werden“ nimmt keinen Akkusativ: die Phrase danach ist Prädikatsnominativ („ein Paar geworden“), kein Objekt.
    if ws
        .get(m)
        .is_some_and(|p| p.an.iter().any(|a| &*a.lemma == "werden"))
    {
        return false;
    }
    if subjekt_before_index(ws, k) {
        return akk_objekt_between(ws, k + 1, m);
    }
    // (Phrase, Akkusativlesart vorhanden, nur Akkusativ, Ende der Phrase)
    let mut phrases: Vec<(bool, bool, usize)> = Vec::new();
    let mut j = k + 1;
    while j < m {
        if in_pp_local(ws, j) {
            j += 1;
            continue;
        }
        if let Some(e) = np::time_np_end(ws, j) {
            if e <= m {
                j = e;
                continue;
            }
        }
        match np::np_at(ws, j) {
            Some(p) if p.end <= m => {
                let ls = np::lesarten(ws, &p);
                let (menge, _) = np::kasus_set(&ls, false);
                let akk = menge.contains(&np::Kasus::Akk);
                phrases.push((akk, menge.len() == 1 && akk, p.end));
                j = p.end;
            }
            _ => j += 1,
        }
    }
    match phrases.as_slice() {
        [] => false,
        [(_, eindeutig, ende)] => *eindeutig || akk_after(ws, *ende, m),
        [_, rest @ ..] => rest.iter().any(|(akk, _, _)| *akk),
    }
}

/// RK24-P15 (VERB-0002, Verbletztstellung): finites „haben“ ist das letzte Verb des Teilsatzes, davor steht das Partizip II aus der
/// Sein-Liste („…, weil er gestern nach Hause gegangen hat“). Ein Subjekt steht vor dem Partizip; zwischen dem Subjekt und dem Partizip
/// liegt kein Akkusativobjekt (ohne Präpositionalphrase und Zeitangabe). Konfidenz wie VERB-0002 (900 für die sichere Teilmenge).
fn haben_last(ctx: &mut Ctx, ws: &[Wd], k: usize, regel: u16) {
    let Some(hab) = ws.get(k) else { return };
    if !listen::finit_with_lemma(ws, k, "haben") {
        return;
    }
    let Some(m) = ws
        .get(..k)
        .and_then(|before| before.iter().rposition(super::verbish))
    else {
        return;
    };
    let Some(pii) = ws.get(m) else { return };
    // Präteritum-Hilfsverb (Plusquamperfekt im Nebensatz) und Verben, die auch mit Akkusativobjekt gebildet werden („passieren“, „gehen“): kein Befund.
    if hab.an.iter().any(|a| a.tag.contains(":PRT"))
        || pii
            .an
            .iter()
            .any(|a| matches!(&*a.lemma, "passieren" | "gehen"))
    {
        return;
    }
    if !super::sicher(pii)
        || !listen::partizip_ii_in(pii, listen::SEIN_PERFEKT)
        || !np::subjekt_present(ws)
    {
        return;
    }
    // Subjektkopf: die letzte Phrase mit Nominativkopf vor dem Partizip (Nomen oder Personal-/Demonstrativpronomen).
    let Some(s) = (0..m)
        .rev()
        .find(|&i| !in_pp_local(ws, i) && ws.get(i).is_some_and(nom_head))
    else {
        return;
    };
    let werden = pii.an.iter().any(|a| &*a.lemma == "werden");
    if !werden && akk_objekt_between(ws, s + 1, m) {
        return;
    }
    // „fahren“ und „laufen“ brauchen eine Richtungsangabe (wie bei Verbstellung Zweit).
    let richtungslos = pii
        .an
        .iter()
        .any(|a| matches!(&*a.lemma, "fahren" | "laufen"));
    if richtungslos && !pp_between(ws, s + 1, m) {
        return;
    }
    let formen = switch_hilfsverb(ctx.lex, hab, "sein");
    let Some(erste) = formen.first().cloned() else {
        return;
    };
    let konfidenz = if certain_sein(ws, pii) { 900 } else { 880 };
    let evidence = vec![
        ev("verb", hab.text),
        ev("verb2", pii.text),
        ev("expected", &erste),
    ];
    let repl: Vec<Replacement> = formen
        .iter()
        .map(|v| Replacement {
            value: v.clone(),
            safety: EditSafety::SingleToken,
        })
        .collect();
    ctx.push(Finding {
        rule: regel,
        start: hab.start,
        end: hab.end,
        insertion: NO_INSERTION,
        related: vec![(pii.start, pii.end)],
        repl,
        konfidenz,
        evidence,
    });
}

/// Nominativkopf eines Subjektkandidaten: Nomen, Eigenname oder Personal-, Demonstrativ- bzw. Indefinitpronomen mit Nominativlesart.
fn nom_head(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        let nominal = a.tag.starts_with("SUB:")
            || a.tag.starts_with("EIG:")
            || a.tag.starts_with("PRO:PER")
            || a.tag.starts_with("PRO:DEM")
            || a.tag.starts_with("PRO:IND");
        nominal && a.tag.contains(":NOM")
    })
}

/// RK24-P15: Ein Wort mit Akkusativlesart außerhalb von Präpositionalphrasen zwischen `von` und `bis` (Zeitangaben eingeschlossen).
/// Steht nach einer einzigen mehrdeutigen Phrase noch so ein Wort, liegt ein Objekt vor („…, hatte er den Kilometer gefahren“).
fn akk_after(ws: &[Wd], von: usize, bis: usize) -> bool {
    (von..bis).any(|x| {
        !in_pp_local(ws, x)
            && ws.get(x).is_some_and(|w| {
                w.an.iter().any(|a| {
                    (a.tag.starts_with("SUB")
                        || a.tag.starts_with("EIG")
                        || a.tag.starts_with("ART")
                        || a.tag.starts_with("PRO"))
                        && a.tag.contains(":AKK")
                })
            })
    })
}
