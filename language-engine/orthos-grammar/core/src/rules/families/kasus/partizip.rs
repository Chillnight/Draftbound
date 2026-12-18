// W7-GrammatikEngine: Regel OG-DE-VERB-0003 (falsche Partizipform nach Hilfsverb), vorbehaltlich C0.
// Drei Befundzweige, jeweils nur für ein unbekanntes Wort (keine Analyse, also keine andere Lesart im Lexikon):
// (1) schwache Bildung eines starken Verbs („gebringt“ statt „gebracht“, „geruft“ statt „gerufen“): nur Lemmata aus
//     STARKE_LEMMATA (Beleg Q-G02 DEUGRA S. 43–47 je Eintrag) mit starker Lexikonklasse (VER:INF:NON) und ohne schwache
//     Partizipform im Lexikon (VER:PA2:SFT). Dadurch bleiben legitime schwache Nebenformen wie „gesendet“ oder „gewachst“ frei;
// (2) überzähliges „ge-“ vor einem gültigen Partizip („geverkauft“ statt „verkauft“, feste Vorsilbe, Q-G02 S. 38);
// (3) „ge-“ zwischen trennbarer Vorsilbe und Stamm bei Infinitivendung („aufgemachen“ statt „aufgemacht“, Q-G02 S. 38).
// Position: der Teilsatz hat außer dem Wort genau ein weiteres Verb, und das ist ein finites Hilfsverb haben, sein oder werden.
// Teilsätze mit direkter Rede (in_rede) prüft der Aufrufer nicht (Mundart in Figurenrede: kein Befund).
// Lesen nur Views: Wortsicht (words::analyze) und Lexikon analyze/synthesize. Keine Valenz- oder Historikdaten (PM N-9).
// Konfidenz: Zweig 1 und 2 je 900 (Certain); Zweig 3 900 mit finitem Hilfsverb haben oder sein (GLP4-024), sonst 880 (GLP4-015,
// Hilfsverb werden: Passiv oder Futur). Komplexität je Teilsatz: O(w * (Listen + Vorsilben)).
use super::np;
use crate::contract::{EditSafety, Lexicon, Region, Replacement};
use crate::rules::lists::has;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

pub(crate) const ID_VERB_0003: &str = "OG-DE-VERB-0003";

/// Starke und unregelmäßige Verben für Zweig 1 (sortiert, Beleg je Eintrag in Q-G02 DEUGRA):
/// bringen S. 43, denken S. 43, gehen S. 44, helfen S. 44, kommen S. 44, laufen S. 45, rufen S. 46, schreiben S. 46, sehen S. 47.
pub static STARKE_LEMMATA: &[&str] = &[
    "bringen",
    "denken",
    "gehen",
    "helfen",
    "kommen",
    "laufen",
    "rufen",
    "schreiben",
    "sehen",
];

/// Trennbare Verbzusätze für Zweig 3 (sortiert). Beleg: Q-G02 DEUGRA S. 32 (Aufzählung „ab-, an-, auf-, aus-, bei-, ein-, her-,
/// hin-, los-, mit-, nach-, weg-, zurück-“). „vor“, „wieder“, „zu“ fehlen mit Absicht (Vorhaben- und Zu-Konstruktionen).
pub static TRENNBARE_VORSILBEN: &[&str] = &[
    "ab", "an", "auf", "aus", "bei", "ein", "her", "hin", "los", "mit", "nach", "weg", "zurück",
];

/// Unbekanntes Wort in Kleinschreibung: keine Analyse, keine Deklaration, keine Abschneidung, keine Elision, keine Zahl.
fn unknown(w: &Wd) -> bool {
    w.an.is_empty()
        && !w.declared
        && !w.truncated
        && !w.elided
        && !w.number
        && !w.first_upper()
        && w.text.chars().all(char::is_lowercase)
}

/// Finites Hilfsverb haben, sein oder werden (alle finiten Lesarten des Wortes).
fn finites_hilfsverb(w: &Wd) -> bool {
    let finit: Vec<_> =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .collect();
    !finit.is_empty()
        && finit
            .iter()
            .all(|a| matches!(&*a.lemma, "haben" | "sein" | "werden"))
}

/// RK24-P15 (Ein-Verb-Bedingung): Wort an Index `j` zählt als Verb des Teilsatzes. Ein großgeschriebenes Wort mitten im Teilsatz mit
/// Nominalanalyse ist ein Nomen (Homograph wie „Anfrage“ zu „anfragen“). Am Satzanfang zählt ein großgeschriebenes Wort vor einem
/// Nomen als Begleiter („Mein Vater“, „Sein Vater“), nicht als Verb.
fn verbwort_im_umfeld(ws: &[Wd], j: usize) -> bool {
    let Some(w) = ws.get(j) else { return false };
    if !super::verbish(w) {
        return false;
    }
    let nominal =
        w.an.iter()
            .any(|a| a.tag.starts_with("SUB") || a.tag.starts_with("EIG"));
    if w.first_upper() && j > 0 && nominal {
        return false;
    }
    let begleiter = ws
        .get(j + 1)
        .is_some_and(|n| n.an.iter().any(|a| a.tag.starts_with("SUB:")));
    !(w.first_upper() && j == 0 && begleiter)
}

/// Der Teilsatz hat außer dem Wort an Index `k` genau ein weiteres Verb, und dieses Verb ist ein finites Hilfsverb.
/// Komplexität: O(w) mit w Wörtern des Teilsatzes.
fn perfekt_umfeld(ws: &[Wd], k: usize) -> bool {
    let mut other = ws
        .iter()
        .enumerate()
        .filter(|(j, _)| *j != k && verbwort_im_umfeld(ws, *j));
    match (other.next(), other.next()) {
        (Some((_, hilf)), None) => finites_hilfsverb(hilf),
        _ => false,
    }
}

/// GLP4-024: Das einzige weitere Verb des Teilsatzes ist ein finites Hilfsverb haben oder sein (Perfekt). Dann ist die
/// Partizipform nach Zweig 3 eindeutig (Beleg Q-G02 DEUGRA S. 38: trennbare Vorsilbe mit ge- im Partizip).
fn perfekt_haben_sein(ws: &[Wd], k: usize) -> bool {
    let mut andere = ws
        .iter()
        .enumerate()
        .filter(|(j, _)| *j != k && verbwort_im_umfeld(ws, *j));
    match (andere.next(), andere.next()) {
        (Some((_, hilf)), None) => {
            let finit: Vec<_> = hilf
                .an
                .iter()
                .filter(|a| tags::finite(&a.tag).is_some())
                .collect();
            !finit.is_empty() && finit.iter().all(|a| matches!(&*a.lemma, "haben" | "sein"))
        }
        _ => false,
    }
}

/// Zweig 1: schwache Bildung eines starken Verbs. `f` = ge + Präsensstamm + t; Lemma = Stamm + en aus STARKE_LEMMATA.
/// Liefert das Lemma und die starken Partizipformen aus dem Lexikon, wenn die Form davon abweicht.
fn zweig_stamm(lex: &dyn Lexicon, region: Region, f: &str) -> Option<(String, Vec<String>)> {
    let stem = f.strip_prefix("ge")?.strip_suffix('t')?;
    if stem.chars().count() < 2 {
        return None;
    }
    let lemma = format!("{stem}en");
    if !has(STARKE_LEMMATA, &lemma) {
        return None;
    }
    let wa = lex.analyze(&lemma, false, region);
    if !wa
        .candidates
        .iter()
        .any(|c| &*c.lemma == lemma.as_str() && c.tag.starts_with("VER:INF:NON"))
    {
        return None;
    }
    // Hat das Lemma eine schwache Partizipform im Lexikon (senden, wachsen, wenden), ist die Form eine Nebenform: kein Befund.
    if !lex.synthesize(&lemma, "VER:PA2:SFT").is_empty() {
        return None;
    }
    let forms = lex.synthesize(&lemma, "VER:PA2:NON");
    if forms.first().is_none_or(|s| s.as_str() == f) {
        return None;
    }
    Some((lemma, forms))
}

/// Zweig 2: überzähliges ge- vor einem gültigen Partizip II. Liefert (Lemma, Partizip ohne ge-), wenn genau ein Lemma passt.
/// Komplexität: O(a * s) mit a Analysen des Restwortes und s Synthesen je Analyse.
fn zweig_vorsilbe(lex: &dyn Lexicon, region: Region, f: &str) -> Option<(String, String)> {
    let rest = f.strip_prefix("ge")?;
    if rest.chars().count() < 4 {
        return None;
    }
    let wa = lex.analyze(rest, false, region);
    let mut lemmas: Vec<String> = Vec::new();
    for c in wa
        .candidates
        .iter()
        .filter(|c| c.tag.starts_with("VER:PA2"))
    {
        if lex
            .synthesize(&c.lemma, &c.tag)
            .iter()
            .any(|s| s.as_str() == rest)
            && !lemmas.iter().any(|l| l.as_str() == &*c.lemma)
        {
            lemmas.push(c.lemma.to_string());
        }
    }
    match lemmas.as_slice() {
        [lemma] => Some((lemma.clone(), rest.to_string())),
        _ => None,
    }
}

/// Zweig 3: ge- zwischen trennbarer Vorsilbe und Stamm bei Infinitivendung. Liefert (Lemma, Partizipformen).
/// Komplexität: O(v * (a + s)) mit v Vorsilben und a, s Analysen und Synthesen je Vorsilbe.
fn zweig_infinitiv(lex: &dyn Lexicon, region: Region, f: &str) -> Option<(String, Vec<String>)> {
    let mut hit: Vec<(String, Vec<String>)> = Vec::new();
    for vorsilbe in TRENNBARE_VORSILBEN {
        let Some(stamm) = f.strip_prefix(vorsilbe).and_then(|r| r.strip_prefix("ge")) else {
            continue;
        };
        if !stamm.ends_with("en") || stamm.chars().count() < 3 {
            continue;
        }
        let lemma = format!("{vorsilbe}{stamm}");
        let wa = lex.analyze(&lemma, false, region);
        for c in wa.candidates.iter().filter(|c| &*c.lemma == lemma.as_str()) {
            let Some(class) = c.tag.strip_prefix("VER:INF:") else {
                continue;
            };
            let formen = lex.synthesize(&lemma, &format!("VER:PA2:{class}"));
            let fits = formen
                .first()
                .is_some_and(|s| s.starts_with(&format!("{vorsilbe}ge")) && s.as_str() != f);
            if fits && !hit.iter().any(|(l, _)| *l == lemma) {
                hit.push((lemma.clone(), formen));
            }
        }
    }
    match hit.len() {
        1 => hit.pop(),
        _ => None,
    }
}

/// Befund-Daten je Zweig: (Lemma, Partizipformen, Merkmal „structure“, Konfidenz).
fn finding_form(
    lex: &dyn Lexicon,
    region: Region,
    f: &str,
) -> Option<(String, Vec<String>, &'static str, u16)> {
    if let Some((lemma, formen)) = zweig_stamm(lex, region, f) {
        return Some((lemma, formen, "stammform", 900));
    }
    if let Some((lemma, rest)) = zweig_vorsilbe(lex, region, f) {
        return Some((lemma, vec![rest], "vorsilbe", 900));
    }
    let (lemma, formen) = zweig_infinitiv(lex, region, f)?;
    // GLP4-015: Zweig 3 bleibt 880 (Hilfsverb werden: Passiv „wird aufgemacht“ oder Futur „wird aufmachen“); mit haben oder sein
    // wird die Konfidenz in pruefe() auf 900 gesetzt (GLP4-024).
    Some((lemma, formen, "infinitiv", 880))
}

/// GLP4-015 (Runde 2): Das einzige weitere Verb des Teilsatzes ist werden, und nach ihm steht ein Akkusativobjekt außerhalb einer
/// Präpositionalphrase (Futur, z. B. „Er wird die Tür aufmachen“). Ein Subjekt vor dem Hilfsverb zählt nicht als Objekt.
fn werden_with_akk_objekt(ws: &[Wd], k: usize) -> bool {
    let mut andere = ws
        .iter()
        .enumerate()
        .filter(|(j, w)| *j != k && super::verbish(w));
    let Some((hilf_idx, hilf)) = andere.next() else {
        return false;
    };
    if andere.next().is_some()
        || !hilf.an.iter().any(|a| tags::finite(&a.tag).is_some())
        || !hilf.an.iter().all(|a| &*a.lemma == "werden")
    {
        return false;
    }
    ws.iter()
        .enumerate()
        .skip(hilf_idx + 1)
        .any(|(j, w)| j != k && np::has_akk_lesart(w) && !np::in_pp(ws, j))
}

/// Befundpfad OG-DE-VERB-0003 je Teilsatz. Der Aufrufer schließt Teilsätze mit direkter Rede aus.
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_VERB_0003) else {
        return;
    };
    for (k, word) in ws.iter().enumerate() {
        if !unknown(word) || !perfekt_umfeld(ws, k) {
            continue;
        }
        let Some((lemma, formen, struktur, confidence)) =
            finding_form(ctx.lex, ctx.region, word.text)
        else {
            continue;
        };
        // GLP4-024 (Entscheidung 1): Zweig 3 mit finitem Hilfsverb haben oder sein ist 900; mit werden bleibt 880 (GLP4-015).
        let konfidenz = if struktur == "infinitiv" && perfekt_haben_sein(ws, k) {
            900
        } else {
            confidence
        };
        // GLP4-015 (Runde 2): werden mit einem Akkusativobjekt nach dem Hilfsverb ist Futur; die Korrektur ist dann die Infinitivform
        // (Lemma, z. B. „aufmachen“), sicher (900). Ohne Objekt bleibt Passiv oder Futur offen: 880, Kennung GLP4-015.
        let (formen, konfidenz) = if struktur == "infinitiv" && werden_with_akk_objekt(ws, k) {
            (vec![lemma.clone()], 900)
        } else {
            (formen, konfidenz)
        };
        let Some(erste) = formen.first().cloned() else {
            continue;
        };
        let repl: Vec<Replacement> = formen
            .iter()
            .take(4)
            .map(|v| Replacement {
                value: v.clone(),
                safety: EditSafety::SingleToken,
            })
            .collect();
        let evidence = vec![
            ev("verb", word.text),
            ev("expected", &erste),
            ev("verb2", &lemma),
            ev("structure", struktur),
        ];
        ctx.push(Finding {
            rule: regel,
            start: word.start,
            end: word.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl,
            konfidenz,
            evidence,
        });
    }
}
