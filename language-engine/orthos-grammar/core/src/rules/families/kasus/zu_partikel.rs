// W7-GrammatikEngine: Regel OG-DE-VERB-0005 (zu steht vor statt in der Verbpartikel), vorbehaltlich C0.
// Zwei Befundzweige. Zweig 1 (M4-D14): Verbpartikel – „zu“ – Infinitiv („an zu kommen“ → „anzukommen“). Zweig 2 (M4-D14b):
// „zu“ – Infinitiv mit angehängter Partikel („zu aufmachen“ → „aufzumachen“, „zu losgehen“ → „loszugehen“). Richtig ist
// jeweils die zusammengeschriebene Form (Glossar 08.11). Die Lexik bestätigt die Verbindung: die Form aus Partikel, zu und
// Infinitiv ist als erweiterter Infinitiv (VER:EIZ) mit dem Lemma aus Partikel und Verb belegt. Ist die Partikel im Lexikon
// bekannt, muss sie die Lesart ZUS tragen; Listenwörter ohne Lexikoneintrag (heim, herein) werden allein über die EIZ-Prüfung
// bestätigt.
// Ausschlüsse (bewusst eng):
// - Partikeln, die zugleich Präposition oder Postposition sind (M4-D14c, Vorgabe 1): nach, mit, vor, durch, über, um, unter,
//   wider, gegen, entgegen, zu. Sie erzeugen nie einen Befund („seiner Natur nach zu sprechen“ = gemäß). Sie stehen nicht in
//   TRENNBARE_PARTIKELN. HEURISTISCH, nur unterdrückend (PRAEPOSITION_POSTPOSITION).
// - Freie Adverbien (M4-D14b): fort, heim, her, hin, voran, weiter, wieder, zurück. Sie melden nur ohne Stützwort, das die
//   Adverblesart trägt (STUETZEN_ADVERBLESART, z. B. „noch viel weiter zu sagen“, „nichts weiter zu sagen“). HEURISTISCH, nur
//   unterdrückend (MEHRDEUTIGE_ADVERBIEN). „wieder“, „hin“, „her“ stehen nicht in TRENNBARE_PARTIKELN und melden deshalb nie.
// - Ein Einheitsbildner unmittelbar vor der Partikel („drauf los zu arbeiten“) schließt jeden Befund aus (EINHEITSBILDER).
//   HEURISTISCH, nur unterdrückend.
// - Koordination („auf und ab zu gehen“). HEURISTISCH, nur unterdrückend.
// - Ein finites Verb desselben Teilsatzes mit derselben Partikel („fing an zu malen“, „hörte auf zu schreiben“) lässt die
//   Partikel getrennt (RW § 34: finite Verbzusätze bleiben getrennt). Normativ, über die Lexik.
// Normbezug: Q-N01 RW2024 § 34 (Textauszug Z. 5640–5652: trennbare Verbzusätze werden im Infinitiv zusammengeschrieben).
// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0
// Die Zusammenschreibung vor 1996 ist im Auszug nicht belegt: außer modern schweigt die Regel (epoche_modern in pruefe).
// Konfidenz (GL-2c, G24): 900 (Certain) mit Lexikonbestätigung (VER:EIZ); nur Adverbpartikeln der Liste MEHRDEUTIGE_ADVERBIEN
// bleiben 880 (Likely) – Adverb- oder Verbpartikel, grammis rechtschreibung/6153. PRUEFLISTE: GL2C-001.
// Komplexität je Teilsatz: O(w * (log Partikelliste + Listen + Analysen)).
use crate::contract::{EditSafety, Kind, Lexicon, Region, Replacement};
use crate::rules::lists::has;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

pub(crate) const ID_VERB_0005: &str = "OG-DE-VERB-0005";

/// Verbpartikeln für die Zweige „zu zwischen Partikel und Verb“ (sortiert). Ohne Präpositionen und Postpositionen
/// (PRAEPOSITION_POSTPOSITION), ohne „wieder“, „hin“, „her“ und „voran“ (siehe Kopfkommentar).
pub static TRENNBARE_PARTIKELN: &[&str] = &[
    "ab", "an", "auf", "aus", "bei", "ein", "fest", "fort", "heim", "heraus", "herein", "herunter",
    "hinaus", "hinein", "hinunter", "hoch", "los", "nieder", "weg", "weiter", "zurück",
];

/// Partikeln, die zugleich Präposition oder Postposition sind (M4-D14c, HEURISTISCH, nur unterdrückend). Sie erzeugen keinen Befund.
const PRAEPOSITION_POSTPOSITION: &[&str] = &[
    "durch", "entgegen", "gegen", "mit", "nach", "um", "unter", "vor", "wider", "zu", "über",
];

/// Freie Adverbien, die auch Verbpartikel sein können (M4-D14b, HEURISTISCH, nur unterdrückend). Eine solche Partikel meldet nur,
/// wenn kein Stützwort die Adverblesart trägt (siehe `entscheidbar`).
const MEHRDEUTIGE_ADVERBIEN: &[&str] = &[
    "fort", "heim", "her", "hin", "voran", "weiter", "wieder", "zurück",
];

/// Wörter, die die Adverblesart einer mehrdeutigen Partikel stützen (M4-D14b, HEURISTISCH, nur unterdrückend).
const STUETZEN_ADVERBLESART: &[&str] = &[
    "alles", "bisschen", "etwas", "ganz", "kaum", "mal", "mehr", "nicht", "nichts", "nie", "noch",
    "sehr", "viel", "viele", "wenig", "weniger",
];

/// Einheitsbildner unmittelbar vor der Partikel: die Partikel bildet mit ihnen eine Einheit („drauf los zu arbeiten“), kein Befund
/// (M4-D14b, Vorgabe 2).
const EINHEITSBILDER: &[&str] = &[
    "darauf",
    "daran",
    "dabei",
    "dafür",
    "damit",
    "danach",
    "daraus",
    "darin",
    "darum",
    "davon",
    "dazu",
    "dran",
    "drauf",
    "drin",
    "drüber",
    "drunter",
    "hinterher",
    "obendrein",
];

/// Ein finites Verb desselben Teilsatzes trägt die Partikel als Verbzusatz („fing an zu malen“, „hörte auf zu schreiben“).
/// Dann bleibt die Partikel getrennt (RW § 34: der Verbzusatz finiter Formen wird getrennt geschrieben). Erkannt wird das
/// über das Lexikon: Partikel und Lemma der finiten Lesart ergeben einen Infinitiv (anfangen, aufhören). Das Infinitivwort
/// selbst (Index `verb_idx`) zählt nicht. Komplexität: O(w * a) mit w Wörtern des Teilsatzes und a Analysen je Wort.
fn finites_verb_with_partikel(
    lex: &dyn Lexicon,
    region: Region,
    ws: &[Wd],
    partikel: &str,
    verb_idx: usize,
) -> bool {
    ws.iter()
        .enumerate()
        .filter(|(j, _)| *j != verb_idx)
        .any(|(_, w)| {
            w.an.iter()
                .filter(|a| tags::finite(&a.tag).is_some())
                .any(|a| {
                    let together = format!("{partikel}{}", a.lemma);
                    let wa = lex.analyze(&together, false, region);
                    wa.candidates
                        .iter()
                        .any(|c| c.tag.starts_with("VER:INF") && &*c.lemma == together.as_str())
                })
        })
}

/// Koordinierende Wörter vor der Partikel („auf und ab zu gehen“): die Partikel ist dann Teil einer Festfügung (HEURISTISCH).
fn koordiniert(ws: &[Wd], k: usize) -> bool {
    k.checked_sub(1)
        .and_then(|j| ws.get(j))
        .is_some_and(|w| matches!(w.text, "und" | "oder"))
}

/// Kleingeschriebenes, unbekanntes oder bekanntes Wort ohne Deklaration, Abschneidung, Elision, Zahl und Großbuchstaben am Anfang.
fn kleingeschrieben(w: &Wd) -> bool {
    !w.first_upper()
        && !w.declared
        && !w.truncated
        && !w.elided
        && !w.number
        && w.text.chars().all(char::is_lowercase)
}

/// Konfidenz eines Befunds je Partikel (GL-2c, G24). Zusammenschreibung nach RW § 34 (Infinitiv) und Lexikonbestätigung (VER:EIZ):
/// Certain (900). Mehrdeutige Adverbpartikeln (fort, heim, her, hin, voran, weiter, wieder, zurück) bleiben Likely (880).
// GL2C-001 (Entscheidung GLP4-017, Hinweis): Adverb- oder Verbpartikel; beide Lesarten sind regelkonform, die Bedeutung entscheidet
// (grammis 6153, Q-N01 RW2024 § 34). Die Konfidenz 880 bleibt unverändert; push_nach_art() stellt diesen Zweig auf die Befundart Hinweis.
fn vertrauen(partikel: &str) -> u16 {
    if MEHRDEUTIGE_ADVERBIEN.contains(&partikel) {
        880
    } else {
        900
    }
}

/// Ein Einheitsbildner steht unmittelbar vor dem Konstruktionsbeginn an Index `k` (M4-D14b, HEURISTISCH, nur unterdrückend).
fn einheitsbild_davor(ws: &[Wd], k: usize) -> bool {
    k.checked_sub(1)
        .and_then(|j| ws.get(j))
        .is_some_and(|w| EINHEITSBILDER.contains(&w.text))
}

/// Entscheidbarkeit einer Partikel (HEURISTISCH, nur unterdrückend). Partikeln, die zugleich Präposition oder Postposition sind,
/// melden nie (M4-D14c, Vorgabe 1). Freie Adverbien melden nur, wenn kein Wort des Teilsatzes außerhalb der Konstruktion
/// (`ausser`) die Adverblesart stützt (M4-D14b). Die Zusammensetzung als Verb muss vorher die Lexik belegen (Aufrufer).
/// Komplexität: O(w) mit w Wörtern des Teilsatzes.
fn entscheidbar(ws: &[Wd], partikel: &str, ausser: &[usize]) -> bool {
    if PRAEPOSITION_POSTPOSITION.contains(&partikel) {
        return false;
    }
    if !MEHRDEUTIGE_ADVERBIEN.contains(&partikel) {
        return true;
    }
    !ws.iter()
        .enumerate()
        .any(|(j, w)| !ausser.contains(&j) && STUETZEN_ADVERBLESART.contains(&w.text))
}

/// Zusammengeschriebene Form „Partikel zu Infinitiv“ (Zweig 1), bestätigt durch den erweiterten Infinitiv (VER:EIZ) mit dem
/// Lemma aus Partikel und Verblemma. Liefert die Form, wenn genau ein Verbindungslemma passt.
/// Komplexität: O(i * a) mit i Infinitivlesarten des Verbs und a Analysen der Form.
fn zusammenschreibung(
    lex: &dyn Lexicon,
    region: Region,
    partikel: &str,
    verb: &Wd,
) -> Option<String> {
    let form = format!("{partikel}zu{}", verb.text);
    let mut lemmas: Vec<String> = Vec::new();
    for inf in verb.an.iter().filter(|a| a.tag.starts_with("VER:INF")) {
        let verbindung = format!("{partikel}{}", inf.lemma);
        if lemmas.contains(&verbindung) {
            continue;
        }
        let wa = lex.analyze(&form, false, region);
        if wa
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("VER:EIZ") && &*c.lemma == verbindung.as_str())
        {
            lemmas.push(verbindung);
        }
    }
    match lemmas.len() {
        1 => Some(form),
        _ => None,
    }
}

/// Zweig 2 (M4-D14b): „zu“ steht vor dem Infinitiv einer trennbaren Verbpartikel („zu aufmachen“ → „aufzumachen“). Das
/// Infinitivwort muss mit einer Partikel beginnen; die Lexik muss die zusammengeschriebene Form als erweiterten Infinitiv mit
/// dem Infinitivlemma belegen. Liefert Partikel und Form, wenn genau eine Partikel passt.
/// Komplexität: O(p * a) mit p Partikeln der Liste und a Analysen der Form.
fn zu_before_partikel(
    lex: &dyn Lexicon,
    region: Region,
    verb: &Wd,
) -> Option<(&'static str, String)> {
    let mut hit: Vec<(&'static str, String)> = Vec::new();
    for &partikel in TRENNBARE_PARTIKELN {
        let Some(rest) = verb.text.strip_prefix(partikel) else {
            continue;
        };
        if rest.is_empty() {
            continue;
        }
        let form = format!("{partikel}zu{rest}");
        let infinitiv = verb
            .an
            .iter()
            .any(|a| a.tag.starts_with("VER:INF") && &*a.lemma == verb.text);
        let wa = lex.analyze(&form, false, region);
        let eiz = wa
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("VER:EIZ") && &*c.lemma == verb.text);
        if infinitiv && eiz {
            hit.push((partikel, form));
        }
    }
    match hit.len() {
        1 => hit.pop(),
        _ => None,
    }
}

/// Befund Zweig 1 an Index `k`: Partikel, „zu“, Infinitiv. Komplexität: O(a) mit a Analysen der drei Wörter.
fn finding_partikel(ctx: &Ctx, ws: &[Wd], k: usize, regel: u16) -> Option<Finding> {
    let partikel = ws.get(k)?;
    let zu = ws.get(k + 1)?;
    let verb = ws.get(k + 2)?;
    if zu.text != "zu"
        || !kleingeschrieben(partikel)
        || !kleingeschrieben(verb)
        || !has(TRENNBARE_PARTIKELN, partikel.text)
    {
        return None;
    }
    // Ist die Partikel im Lexikon bekannt, muss sie die Lesart ZUS tragen. Unbekannte Listenwörter bleiben zulässig.
    if !partikel.an.is_empty() && !partikel.an.iter().any(|a| &*a.tag == "ZUS") {
        return None;
    }
    // Genau ein Leerzeichen zwischen den drei Wörtern (Zusammenschreibung ist die Korrektur, nicht ein Zeilenumbruch).
    let leer = |from: u32, to: u32| ctx.text.get(from as usize..to as usize) == Some(" ");
    if !leer(partikel.end, zu.start) || !leer(zu.end, verb.start) {
        return None;
    }
    if koordiniert(ws, k)
        || finites_verb_with_partikel(ctx.lex, ctx.region, ws, partikel.text, k + 2)
    {
        return None;
    }
    if einheitsbild_davor(ws, k) || !entscheidbar(ws, partikel.text, &[k, k + 1, k + 2]) {
        return None;
    }
    let form = zusammenschreibung(ctx.lex, ctx.region, partikel.text, verb)?;
    let anker = ctx
        .text
        .get(partikel.start as usize..verb.end as usize)
        .unwrap_or("")
        .to_string();
    let evidence = vec![
        ev("conjunction", partikel.text),
        ev("verb2", verb.text),
        ev("expected", &form),
        ev("anchor", &anker),
        ev("structure", "zu_partikel"),
    ];
    Some(Finding {
        rule: regel,
        start: partikel.start,
        end: verb.end,
        insertion: NO_INSERTION,
        related: vec![(zu.start, zu.end)],
        repl: vec![Replacement {
            value: form,
            safety: EditSafety::MultiToken,
        }],
        konfidenz: vertrauen(partikel.text),
        evidence,
    })
}

/// Befund Zweig 2 an Index `k`: „zu“, Infinitiv mit angehängter Partikel (M4-D14b). Komplexität: O(p * a).
fn finding_zu_token(ctx: &Ctx, ws: &[Wd], k: usize, regel: u16) -> Option<Finding> {
    let zu = ws.get(k)?;
    let verb = ws.get(k + 1)?;
    if zu.text != "zu" || !kleingeschrieben(verb) {
        return None;
    }
    let leer = |von: u32, bis: u32| ctx.text.get(von as usize..bis as usize) == Some(" ");
    if !leer(zu.end, verb.start) {
        return None;
    }
    if einheitsbild_davor(ws, k) {
        return None;
    }
    let (partikel, form) = zu_before_partikel(ctx.lex, ctx.region, verb)?;
    if !entscheidbar(ws, partikel, &[k, k + 1]) {
        return None;
    }
    let anker = ctx
        .text
        .get(zu.start as usize..verb.end as usize)
        .unwrap_or("")
        .to_string();
    let evidence = vec![
        ev("conjunction", partikel),
        ev("verb2", verb.text),
        ev("expected", &form),
        ev("anchor", &anker),
        ev("structure", "zu_partikel"),
    ];
    Some(Finding {
        rule: regel,
        start: zu.start,
        end: verb.end,
        insertion: NO_INSERTION,
        related: vec![(verb.start, verb.end)],
        repl: vec![Replacement {
            value: form,
            safety: EditSafety::MultiToken,
        }],
        konfidenz: vertrauen(partikel),
        evidence,
    })
}

/// GLP4-017: Zweige mit Konfidenz 880 (mehrdeutige Adverbpartikel) werden als Hinweis ausgegeben, ohne automatische Ersetzung.
/// Alle übrigen Zweige (900) bleiben Fehler.
fn push_after_kind(ctx: &mut Ctx, mut b: Finding) {
    if b.konfidenz == 880 {
        for r in &mut b.repl {
            r.safety = EditSafety::SuggestOnly;
        }
        ctx.push_with_kind(b, Kind::Hint);
    } else {
        ctx.push(b);
    }
}

/// Befundpfad OG-DE-VERB-0005 je Teilsatz. Komplexität: O(w) Fenster der Länge 2 und 3.
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    // F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0: außer modern schweigt die Regel vollständig.
    if !epoche_modern(ctx) {
        return;
    }
    let Some(regel) = rule_index(ID_VERB_0005) else {
        return;
    };
    for k in 0..ws.len() {
        if let Some(b) = finding_partikel(ctx, ws, k, regel) {
            push_after_kind(ctx, b);
        }
        if let Some(b) = finding_zu_token(ctx, ws, k, regel) {
            push_after_kind(ctx, b);
        }
    }
}
