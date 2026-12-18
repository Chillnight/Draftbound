// W7-GrammatikEngine: Katalogteil E (Zeichensetzung), Runde 2 (Paket B-E2), Familie KOMMA, vorbehaltlich C0.
// Neue Komma-Regeln, in der Satzsicht der Familie ZEICHEN geprüft (wie e2.rs). Jede Regel meldet nur bei eindeutiger
// Form; wo eine Lesart offen bleibt, schweigt sie (Präzision vor Recall, G24).
//   OG-DE-KOMMA-0027 (RK-E-021, E): Verbreihung ohne Komma (`Er lachte weinte und schrie.`).
//   OG-DE-KOMMA-0028 (RK-E-027, E): Hauptsätze mit Pronomensubjekt ohne Trennzeichen (`Er kam er sah er siegte.`).
//   OG-DE-KOMMA-0029 (RK-E-036, E): Komma vor und/oder nach einem verbletzten Nebensatz, wenn die Hauptsatzfortsetzung folgt.
//   OG-DE-KOMMA-0030 (RK-E-042, E): Infinitivgruppe mit um/ohne/statt/anstatt/außer und zu ohne Komma davor.
//   OG-DE-KOMMA-0031 (RK-E-044, E): Verweiswort (es, das, dazu …) vor einer zu-Infinitivgruppe ohne Komma.
//   OG-DE-KOMMA-0032 (RK-E-050, E): Einleiter d. h., z. B., u. a., d. i., u. Ä. ohne Komma davor.
//   OG-DE-KOMMA-0033 (RK-E-051, E): nachgestellter Titel oder Funktion nach dem Namen ohne Komma.
//   OG-DE-KOMMA-0034 (RK-E-025, E): Korrelatpaare (nicht nur – sondern, zwar – aber, einerseits – andererseits, teils – teils,
//                                    je – desto/umso): Komma vor dem zweiten Teil.
//   OG-DE-KOMMA-0035 (RK-E-060, E): Komma nach der Grußformel am Briefende.
//   OG-DE-KOMMA-0036 (RK-E-059, E): Briefanrede „Liebe Anna“ in eigener Zeile ohne Komma oder Ausrufezeichen.
use super::e2::{is_point, klein, replacement, report};
use super::sicht::Sicht;
use crate::contract::{token_flags, EditSafety, Kind, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::tags;
use crate::rules::unicode::CowAsStr;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Konfidenz (Tausendstel): sichere Fehler (certain).
const KONF_SICHER: u16 = 900;

/// Subjunktionen, die einen verbletzten Nebensatz eröffnen (RK-E-036).
const NEBENSATZ_EINLEITER: &[&str] = &[
    "dass", "weil", "wenn", "obwohl", "damit", "ob", "nachdem", "bevor", "während", "falls",
    "sobald", "solange", "sofern", "indem", "sodass",
];
/// Pronomen, die in RK-E-027 als Subjekt zweier Hauptsätze auftreten.
const SPLEISS_PRONOMEN: &[&str] = &["er", "sie", "es", "wir", "ihr", "ich", "du"];
/// Wörter, die eine Reihung oder einen Satzbau verbinden; ist eines vorhanden, schweigt RK-E-027.
const VERBINDEND: &[&str] = &[
    "und", "oder", "aber", "denn", "weil", "dass", "ob", "wenn", "als", "sondern", "doch", "sowie",
    "bzw", "sodass", "obwohl", "damit", "falls", "bevor", "nachdem", "während", "sobald",
    "solange", "sofern", "indem", "wie",
];
/// Verben des Meinens und Wissens: uneingeleitete Nebensätze dazu sind Sache von KOMMA-0011 (RK-E-035), nicht von RK-E-027.
const MATRIX_AUS: &[&str] = &[
    "glauben",
    "denken",
    "meinen",
    "sagen",
    "hoffen",
    "wissen",
    "fürchten",
    "finden",
    "sehen",
    "merken",
    "vermuten",
    "behaupten",
    "erzählen",
    "fragen",
];
/// Einleiter mit „zu“-Infinitiv, vor denen das Komma steht (RK-E-042): um, ohne, statt, anstatt, außer, als – unmittelbar vor
/// der zu-Gruppe. Verbgruppenverben (RK-E-045, „beginnt zu“) bleiben ohne Komma (Opus 2026-10-19, Punkt 7).
const UM_OHNE: &[&str] = &["um", "ohne", "statt", "anstatt", "außer", "als"];
/// Verweiswörter für eine zu-Infinitivgruppe im Hauptsatz (RK-E-044).
const VERWEIS_ZU: &[&str] = &[
    "es", "das", "dies", "dazu", "darauf", "daran", "damit", "davon", "dafür", "darin", "darüber",
];
/// Kopulaverben: vor einem Verweiswort ohne Objektlesart kein Komma (Platzhalter-„es“, RK-E-044).
const KOPULA: &[&str] = &["sein", "werden", "bleiben", "scheinen"];
/// Phasen- und Platzhalterverben vor „es“ + zu-Infinitiv: Verbgruppe („begann es zu weinen“) oder Subjekt-Platzhalter
/// („gilt es zu beachten“). Kein Komma (RK-E-066 Verbgruppe; Ausnahme „es als Subjekt-Platzhalter ohne Bezug“, RK-E-044).
const PHASEN_PLATZHALTER: &[&str] = &[
    "beginnen",
    "anfangen",
    "aufhören",
    "gelten",
    "geben",
    "kleiden",
    "versuchen",
];
/// Einleitende Abkürzungen mit Komma davor (RK-E-050): (erster Teil, zweiter Teil).
/// F9-DE K3-1: „u. Ä.“ (und Ähnliches) is a coordination with „und“ and never takes the comma (RW 2024 § 71); it left the list.
const EINLEITER: &[(&str, &str)] = &[("d", "h"), ("z", "B"), ("u", "a"), ("d", "i")];
/// Akademische und amtliche Titel vor dem Namen (RK-E-051, mit Punkt).
const TITEL_PUNKT: &[&str] = &["dr", "prof"];
/// Anreden ohne Punkt (RK-E-051).
const ANREDE_OHNE_PUNKT: &[&str] = &["herr", "frau"];
/// Funktionsnomen, die nach dem Namen als Nachtrag stehen (RK-E-051).
const FUNKTION: &[&str] = &[
    "leiter",
    "leiterin",
    "direktor",
    "direktorin",
    "chef",
    "chefin",
    "präsident",
    "präsidentin",
    "minister",
    "ministerin",
    "sprecher",
    "sprecherin",
    "vorsitzender",
    "vorsitzende",
    "autor",
    "autorin",
    "lehrer",
    "lehrerin",
    "arzt",
    "ärztin",
    "pfarrer",
    "pfarrerin",
    "trainer",
    "trainerin",
    "künstler",
    "künstlerin",
    "gründer",
    "gründerin",
    "redakteur",
    "redakteurin",
    "historiker",
    "historikerin",
    "wissenschaftler",
    "wissenschaftlerin",
    "bürgermeister",
    "bürgermeisterin",
    "kapitän",
];
/// Grußformeln am Briefende, die ein Komma verlangen wenn der Brief ohne Zeichen endet (RK-E-060): das Komma steht falsch.
const GRUSS: &[&[&str]] = &[
    &["mit", "freundlichen", "grüßen"],
    &["mit", "herzlichen", "grüßen"],
    &["mit", "besten", "grüßen"],
    &["viele", "grüße"],
    &["herzliche", "grüße"],
    &["liebe", "grüße"],
    &["alles", "gute"],
];
/// Korrelatpaare (RK-E-025): (erster Teil, zweiter Teil); „nur“ nach „nicht“ steht gesondert.
const KORRELAT: &[(&str, &str)] = &[
    ("einerseits", "andererseits"),
    ("teils", "teils"),
    ("je", "desto"),
    ("je", "umso"),
    ("nur", "sondern"),
];

/// Alle finiten Lesarten eines eindeutig verbalen Wortes (Person, Numerus, Tempus); mehrdeutige Formen wie „lachte“
/// (Präteritum und Konjunktiv II) liefern beide Lesarten.
fn fin_forms(w: &Wd) -> Vec<(u8, &'static str, &'static str)> {
    if w.declared || !clearly_finite(w) {
        return Vec::new();
    }
    let mut out: Vec<(u8, &'static str, &'static str)> =
        w.an.iter()
            .filter_map(|a| tags::finite(&a.tag).map(|f| (f.person, f.number, f.tense)))
            .collect();
    out.sort_unstable();
    out.dedup();
    out
}

/// Gemeinsame finite Lesart zweier Wörter (Person, Numerus, Tempus).
fn equal_form(a: &Wd, b: &Wd) -> bool {
    let fb = fin_forms(b);
    fin_forms(a).iter().any(|x| fb.contains(x))
}

/// Gemeinsame finite Lesart dreier Wörter in dritter Person (Verbreihung, RK-E-021).
fn gemeinsame_dritte_person(a: &Wd, b: &Wd, c: &Wd) -> bool {
    let (fb, fc) = (fin_forms(b), fin_forms(c));
    fin_forms(a)
        .iter()
        .any(|x| x.0 == b'3' && fb.contains(x) && fc.contains(x))
}

/// Hilfs- oder Modalverb (auch in einer Verbgruppe), dessen Form nicht das Vollverb ist.
fn hilfs_or_modal(w: &Wd) -> bool {
    w.has_tag(|t| t.starts_with("VER:AUX") || t.starts_with("VER:MOD"))
}

/// Komma-Regeln, die auch in Epoche 1901 gelten (E1901 gleich, RK-E-027).
pub fn check_1901(ctx: &mut Ctx, s: &Sicht) {
    komma_spleiss(ctx, s);
}

/// Prüft einen Satz auf die übrigen neuen Komma-Regeln B-E2 (nur modern).
pub fn check(ctx: &mut Ctx, s: &Sicht) {
    verbreihung(ctx, s);
    nebensatz_and(ctx, s);
    infinitiv_zu(ctx, s);
    reference_zu(ctx, s);
    einleiter(ctx, s);
    nachgestellter_titel(ctx, s);
    korrelat(ctx, s);
    grussformel(ctx, s);
    briefanrede(ctx, s);
}

/// RK-E-021: `Er lachte weinte und schrie.` ✗ – zwei gleichrangige finite Verben in gleicher Form stehen ohne Komma
/// nebeneinander, danach folgt „und“ oder „oder“ und ein drittes Verb derselben Form (Dritte Person, kein Hilfsverb).
fn verbreihung(ctx: &mut Ctx, s: &Sicht) {
    for k in 0..s.toks.len() {
        let Some(a) = s.wort(k) else { continue };
        let Some(bi) = s.afterwards(k) else { continue };
        let Some(b) = s.wort(bi) else { continue };
        let Some(ci) = s.afterwards(bi) else { continue };
        if !s.toks[ci].text.eq_ignore_ascii_case("und")
            && !s.toks[ci].text.eq_ignore_ascii_case("oder")
        {
            continue;
        }
        let Some(di) = s.afterwards(ci) else { continue };
        let Some(d) = s.wort(di) else { continue };
        if hilfs_or_modal(a) || hilfs_or_modal(b) || hilfs_or_modal(d) {
            continue;
        }
        if !gemeinsame_dritte_person(a, b, d) {
            continue;
        }
        let t = &s.toks[k];
        let ev_ = vec![
            ev("anchor", a.text),
            ev("verb", b.text),
            ev("structure", "verbreihung"),
            ev("expected", ","),
        ];
        report(
            ctx,
            "OG-DE-KOMMA-0027",
            t.end,
            t.end,
            replacement(",", EditSafety::MinimalInsert),
            t.end,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// RK-E-027: `Er kam er sah er siegte.` ✗ – der Satz beginnt mit einem Pronomen; das zweite Pronomen mit einem Verb in
/// gleicher Form folgt unmittelbar nach dem ersten Verb, ohne Komma, Konjunktion oder Gliederung. Verben des Meinens (KOMMA-0011)
/// sind ausgenommen.
fn komma_spleiss(ctx: &mut Ctx, s: &Sicht) {
    // Vorprüfung: nur ein Pronomen am Satzanfang kann den Anfang eines Hauptsatzpaars bilden (billig, je Satz einmal).
    let Some(erst) = s.erstes() else { return };
    if s.toks[erst].kind != TokenKind::Word || !SPLEISS_PRONOMEN.contains(&klein(s, erst).as_str())
    {
        return;
    }
    if s.toks.iter().any(|t| {
        t.kind == TokenKind::Punct
            && matches!(t.text, "," | ";" | ":" | "(" | ")" | "„" | "“" | "–" | "-")
    }) {
        return;
    }
    if (0..s.toks.len()).any(|k| {
        s.toks[k].kind == TokenKind::Word
            && VERBINDEND
                .iter()
                .any(|x| s.toks[k].text.eq_ignore_ascii_case(x))
    }) {
        return;
    }
    for w4 in s.worte().windows(4) {
        let (p1, v1, p2, v2) = (w4[0], w4[1], w4[2], w4[3]);
        if p1 != erst
            || s.afterwards(p1) != Some(v1)
            || s.afterwards(v1) != Some(p2)
            || s.afterwards(p2) != Some(v2)
        {
            continue;
        }
        if !SPLEISS_PRONOMEN.contains(&klein(s, p1).as_str())
            || !SPLEISS_PRONOMEN.contains(&klein(s, p2).as_str())
        {
            continue;
        }
        let (Some(a), Some(b)) = (s.wort(v1), s.wort(v2)) else {
            continue;
        };
        if hilfs_or_modal(a) || hilfs_or_modal(b) || !equal_form(a, b) {
            continue;
        }
        if a.an.iter().any(|x| MATRIX_AUS.contains(&&*x.lemma)) {
            continue;
        }
        let t = &s.toks[v1];
        let ev_ = vec![
            ev("anchor", a.text),
            ev("verb", b.text),
            ev("structure", "komma-spleiss"),
            ev("expected", ","),
        ];
        report(
            ctx,
            "OG-DE-KOMMA-0028",
            t.end,
            t.end,
            replacement(",", EditSafety::MinimalInsert),
            t.end,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// RK-E-036: `Er sagte, dass er komme und ging.` ✗ – nach einem Hauptsatz beginnt ein verbletzter Nebensatz; nach seinem
/// Verb folgt „und“ oder „oder“ und unmittelbar ein finites Verb der Hauptsatzfortsetzung. Das Komma steht vor „und“.
/// Ohne Hauptsatzverb vor der Einleitung (Vorfeldnebensatz, Verbkoordination) bleibt der Satz ohne Befund.
fn nebensatz_and(ctx: &mut Ctx, s: &Sicht) {
    let n = s.toks.len();
    for p in 0..n {
        let Some(w) = s.wort(p) else { continue };
        if !NEBENSATZ_EINLEITER.contains(&w.lower().as_ref()) {
            continue;
        }
        // Vor der Einleitung steht ein finites Hauptsatzverb.
        if !(0..p).any(|m| {
            s.wort(m)
                .is_some_and(|x| clearly_finite(x) && !hilfs_or_modal(x))
        }) {
            continue;
        }
        // Erstes finites Wort nach der Einleitung: das Nebensatzverb; dazwischen nur Wörter, kein Satzzeichen.
        let Some(f) = (p + 1..n.min(p + 9)).find(|&k| {
            s.wort(k)
                .is_some_and(|x| x.any_finite() && !x.declared && !x.has_tag(tags::nonfinite_verb))
        }) else {
            continue;
        };
        if (p + 1..f).any(|k| !matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Space)) {
            continue;
        }
        let Some(fw) = s.wort(f) else { continue };
        if hilfs_or_modal(fw) {
            continue;
        }
        let Some(ci) = s.afterwards(f) else { continue };
        if !s.toks[ci].text.eq_ignore_ascii_case("und")
            && !s.toks[ci].text.eq_ignore_ascii_case("oder")
        {
            continue;
        }
        // Die Hauptsatzfortsetzung: das finite Verb folgt unmittelbar auf „und“ (ohne eigenes Subjekt).
        let Some(di) = s.afterwards(ci) else { continue };
        if !s.wort(di).is_some_and(|x| clearly_finite(x) && !x.declared)
            || s.wort(f)
                .is_none_or(|fw| equal_form(fw, s.wort(di).unwrap_or(fw)))
        {
            continue;
        }
        let t = &s.toks[f];
        let ev_ = vec![
            ev("anchor", fw.text),
            ev("conjunction", w.text),
            ev("structure", "nebensatz-und"),
            ev("expected", ","),
        ];
        // B-E2 (Gate): Zusatzprosa 2 Fehlalarme, 0 Treffer -> Hinweis, nicht Fehler (Befundart H bis Präzision belegt).
        report(
            ctx,
            "OG-DE-KOMMA-0029",
            t.end,
            t.end,
            replacement(",", EditSafety::MinimalInsert),
            t.end,
            850,
            Kind::Hint,
            ev_,
        );
        return;
    }
}

/// RK-E-042: `Er bleibt um zu lernen zu Hause.` ✗ – „um“, „ohne“, „statt“, „anstatt“, „außer“ mit „zu“ und Infinitiv; vor der
/// Konjunktion steht kein Komma. Am Satzanfang (Vorfeld) entfällt die Stelle.
fn infinitiv_zu(ctx: &mut Ctx, s: &Sicht) {
    for k in 0..s.toks.len() {
        let Some(w) = s.wort(k) else { continue };
        if s.afterwards(k)
            .is_none_or(|z| !s.toks[z].text.eq_ignore_ascii_case("zu"))
            || !UM_OHNE.contains(&w.lower().as_ref())
            || s.erstes() == Some(k)
        {
            continue;
        }
        let Some(z) = s.afterwards(k) else { continue };
        if klein(s, z) != "zu" {
            continue;
        }
        let Some(i) = s.afterwards(z) else { continue };
        if !s.wort(i).is_some_and(|x| x.has_tag(tags::ver_inf)) {
            continue;
        }
        let Some(v) = s.before(k) else { continue };
        // Ausschließendes „als“ („nichts übrig als zu sterben“, „nichts als zu essen“) ist kein Vergleich: kein Komma
        // (Opus 2026-10-19, Punkt 7).
        let ausschliessend =
            klein(s, k) == "als" && matches!(klein(s, v).as_str(), "nichts" | "übrig" | "niemand");
        // Feste Fügung „an Eides statt“, „an Kindes statt“, „an Zahlungs statt“ (Opus 2026-10-19 (b)): kein Komma.
        let an_instead = klein(s, k) == "statt" && s.before(v).is_some_and(|a| klein(s, a) == "an");
        if ausschliessend
            || an_instead
            || s.toks[v].kind != TokenKind::Word
            || s.erstes() == Some(v)
            || matches!(
                klein(s, v).as_str(),
                "und"
                    | "oder"
                    | "sowie"
                    | "aber"
                    | "sondern"
                    | "doch"
                    | "nur"
                    | "auch"
                    | "gerade"
                    | "selbst"
                    | "sogar"
                    | "bloß"
                    | "eben"
                    | "wie"
                    | "so"
            )
        {
            continue;
        }
        let t = &s.toks[v];
        let ev_ = vec![
            ev("anchor", s.toks[k].text),
            ev("conjunction", w.text),
            ev("structure", "infinitiv-zu"),
            ev("expected", ","),
        ];
        report(
            ctx,
            "OG-DE-KOMMA-0030",
            t.end,
            t.end,
            replacement(",", EditSafety::MinimalInsert),
            t.end,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// RK-E-044: `Er liebt es zu lesen.` ✗ – ein Verweiswort (es, das, dazu …) nach einem finiten Vollverb im Hauptsatz, danach
/// „zu“ und Infinitiv; das Komma fehlt. Platzhalter-„es“ am Satzanfang und Kopulaverben bleiben ausgenommen.
fn reference_zu(ctx: &mut Ctx, s: &Sicht) {
    for k in 0..s.toks.len() {
        let Some(w) = s.wort(k) else { continue };
        if s.afterwards(k)
            .is_none_or(|z| !s.toks[z].text.eq_ignore_ascii_case("zu"))
            || !VERWEIS_ZU.contains(&w.lower().as_ref())
            || s.erstes() == Some(k)
        {
            continue;
        }
        let Some(z) = s.afterwards(k) else { continue };
        if klein(s, z) != "zu" {
            continue;
        }
        let Some(i) = s.afterwards(z) else { continue };
        if !s.wort(i).is_some_and(|x| x.has_tag(tags::ver_inf)) {
            continue;
        }
        let Some(v) = s.before(k) else { continue };
        let Some(vw) = s.wort(v) else { continue };
        if !clearly_finite(vw)
            || hilfs_or_modal(vw)
            || vw.an.iter().any(|a| KOPULA.contains(&&*a.lemma))
        {
            continue;
        }
        if w.lower().as_ref() == "es"
            && vw
                .an
                .iter()
                .any(|a| PHASEN_PLATZHALTER.contains(&&*a.lemma))
        {
            continue;
        }
        let t = &s.toks[k];
        let ev_ = vec![
            ev("anchor", t.text),
            ev("pronoun", w.text),
            ev("structure", "verweis-zu"),
            ev("expected", ","),
        ];
        report(
            ctx,
            "OG-DE-KOMMA-0031",
            t.end,
            t.end,
            replacement(",", EditSafety::MinimalInsert),
            t.end,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// RK-E-050: `Er mag Obst d. h. Äpfel.` ✗ – der Einleiter (d. h., z. B., u. a., d. i., u. Ä.) steht ohne Komma davor. Am
/// Satzanfang und nach einem Komma bleibt der Satz ohne Befund. Die Abkürzung besteht aus zwei Teilen mit Punkt.
fn einleiter(ctx: &mut Ctx, s: &Sicht) {
    for k in 0..s.toks.len() {
        if s.toks[k].kind != TokenKind::Word {
            continue;
        }
        let a = s.toks[k].text;
        // Erster Teil, direkt gefolgt von einem Punkt; danach der zweite Teil (nächstes Wort), wieder mit Punkt.
        if !s.toks.get(k + 1).is_some_and(|t| t.text == ".") {
            continue;
        }
        let Some(c) = s.afterwards(k + 1) else {
            continue;
        };
        if s.toks[c].kind != TokenKind::Word || !s.toks.get(c + 1).is_some_and(|t| t.text == ".") {
            continue;
        }
        if !EINLEITER
            .iter()
            .any(|(x, y)| a == *x && s.toks[c].text == *y)
        {
            continue;
        }
        let Some(v) = s.before(k) else { continue };
        // „wie z. B.“ (Vergleich) und „auf z. B.“ (nach Präposition) setzen kein Komma davor.
        if matches!(
            klein(s, v).as_str(),
            "wie"
                | "auf"
                | "in"
                | "für"
                | "mit"
                | "bei"
                | "zu"
                | "von"
                | "nach"
                | "an"
                | "aus"
                | "durch"
                | "über"
                | "unter"
                | "vor"
                | "hinter"
                | "neben"
                | "zwischen"
                | "gegen"
                | "ohne"
                | "um"
                | "bis"
                | "seit"
        ) {
            continue;
        }
        // KOMMA-FA (Version 2): Nach einer Konjunktion, Subjunktion oder Vergleichspartikel („als z. B. in …“, „und z. B. …“) steht kein Komma vor der Abkürzung.
        if matches!(
            klein(s, v).as_str(),
            "als"
                | "und"
                | "oder"
                | "sowie"
                | "bzw"
                | "beziehungsweise"
                | "dass"
                | "weil"
                | "ob"
                | "wenn"
                | "denn"
                | "aber"
                | "sondern"
        ) {
            continue;
        }
        if s.toks[v].kind != TokenKind::Word && s.toks[v].kind != TokenKind::Number {
            continue;
        }
        let Some(after) = s.afterwards(c + 1) else {
            continue;
        };
        // KOMMA-FA (Version 2): Die Abkürzungspunkte sind weder Satzende noch Teilsatzgrenze. „z. B.“ und „u. a.“ sind in den Satz eingebunden, wenn danach ein
        // Komma folgt („z. B., wann man …“) oder (z. B.) vor dem nächsten Satzzeichen noch ein Verb folgt („Traditionen z. B. in Österreich anschauen“): dann ist es kein Nachtrag am
        // Satzende. „u. a.“ schließt eine Aufzählung ab („Firma X, Firma Y u. a., bei denen …“).
        // F9-DE K3-2: the scan starts at the first word behind the abbreviation („Er hat mir z. B. geholfen.“) and holds for „u. a.“ too.
        let to_komma = (after..s.toks.len()).take_while(|&m| s.toks[m].kind != TokenKind::Punct);
        let verb_afterwards = (a == "z" || a == "u")
            && to_komma
                .into_iter()
                .any(|m| s.wort(m).is_some_and(super::einleiter_zusatz::verb_only));
        let eingebunden =
            (a == "z" || a == "u") && (s.toks[after].kind == TokenKind::Punct || verb_afterwards);
        let aufzaehlung =
            a == "u" && (0..v).any(|m| s.toks[m].kind == TokenKind::Punct && s.toks[m].text == ",");
        if eingebunden || aufzaehlung {
            continue;
        }
        // F9-DE K3-3 (RW 2024 § 72 E1, E3): „z. B.“ and „u. a.“ take the hint only where they open an addition (einleiter_zusatz.rs).
        if (a == "z" || a == "u") && !super::einleiter_zusatz::opens_addition(s, v, after) {
            continue;
        }
        let vt = &s.toks[v];
        let ev_ = vec![
            ev("anchor", a),
            ev("structure", "einleiter-abkuerzung"),
            ev("expected", ","),
        ];
        report(
            ctx,
            "OG-DE-KOMMA-0032",
            vt.end,
            vt.end,
            replacement(",", EditSafety::MinimalInsert),
            vt.end,
            850,
            Kind::Hint,
            ev_,
        );
        return;
    }
}

/// RK-E-051: `Dr. Wolf Leiter der Klinik sagte.` ✗ – nach dem Namen steht ein Funktionsnomen als Nachtrag, danach folgt ein
/// finites Verb im Satz; das Komma nach dem Namen fehlt. Der Name ist das nächste Wort nach Titel (und Punkt).
fn nachgestellter_titel(ctx: &mut Ctx, s: &Sicht) {
    let n = s.toks.len();
    for k in 0..n {
        let name = if TITEL_PUNKT
            .iter()
            .any(|x| s.toks[k].text.eq_ignore_ascii_case(x))
            && s.toks.get(k + 1).is_some_and(|t| t.text == ".")
        {
            s.afterwards(k + 1)
        } else if ANREDE_OHNE_PUNKT
            .iter()
            .any(|x| s.toks[k].text.eq_ignore_ascii_case(x))
        {
            s.afterwards(k)
        } else {
            continue;
        };
        let Some(name) = name else { continue };
        let Some(nw) = s.wort(name) else { continue };
        if !nw.first_upper() {
            continue;
        }
        let Some(fi) = s.afterwards(name) else {
            continue;
        };
        let Some(fw) = s.wort(fi) else { continue };
        if !FUNKTION.contains(&fw.lower().as_ref()) {
            continue;
        }
        // Ein finites Verb folgt im selben Satz, ohne Komma zwischen Name und Verb.
        let Some(verb) = (fi + 1..n).find(|&m| {
            s.wort(m).is_some_and(|x| {
                x.any_finite()
                    && !x.has_tag(|t| t.starts_with("VER:AUX") || t.starts_with("VER:MOD"))
            })
        }) else {
            continue;
        };
        if (name + 1..verb).any(|m| s.toks[m].kind == TokenKind::Punct) {
            continue;
        }
        let t = &s.toks[name];
        let ev_ = vec![
            ev("anchor", nw.text),
            ev("structure", "nachgestellter-titel"),
            ev("expected", ","),
        ];
        report(
            ctx,
            "OG-DE-KOMMA-0033",
            t.end,
            t.end,
            replacement(",", EditSafety::MinimalInsert),
            t.end,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// RK-E-025: `Er ist zwar klug aber faul.` ✗ – ein Korrelatpaar ohne Komma vor dem zweiten Teil. Der erste Teil muss vor dem
/// zweiten Teil stehen, das Komma ist vor dem zweiten Teil nicht gesetzt.
fn korrelat(ctx: &mut Ctx, s: &Sicht) {
    let n = s.toks.len();
    let finde = |word: &str, from: usize| {
        (from..n).find(|&k| {
            s.toks[k].kind == TokenKind::Word && s.toks[k].text.eq_ignore_ascii_case(word)
        })
    };
    for &(erst, second) in KORRELAT {
        let Some(i) = finde(erst, 0) else { continue };
        if erst == "nur" && !(i > 0 && klein(s, i - 1) == "nicht") {
            continue;
        }
        let Some(j) = finde(second, i + 1) else {
            continue;
        };
        let Some(before) = s.before(j) else { continue };
        if s.toks[before].kind != TokenKind::Word {
            continue;
        }
        // KOMMA-FA: Steht unmittelbar vor dem zweiten Teil eine anreihende Konjunktion („einerseits … und andererseits …“), ersetzt sie das Komma.
        if matches!(
            klein(s, before).as_str(),
            "und" | "oder" | "sowie" | "bzw" | "beziehungsweise"
        ) {
            continue;
        }
        // „je … desto/umso“: vor dem zweiten Teil steht ein Verb oder ein Komparativ (je länger, desto …); in „in desto“ entfällt die Stelle.
        if second == "desto" || second == "umso" {
            let Some(vw) = s.wort(before) else { continue };
            if !(clearly_finite(vw) || vw.lower().ends_with("er")) {
                continue;
            }
        }
        let t = &s.toks[before];
        let ev_ = vec![
            ev("anchor", erst),
            ev("conjunction", second),
            ev("structure", "korrelat"),
            ev("expected", ","),
        ];
        // B-E2 (Gate): Zusatzprosa Präzision unter 80 % (Treffer 15, Fehlalarme etwa 7) -> Hinweis (H). KOMMA-FA: Version 2 (Konjunktion vor dem zweiten Teil).
        report(
            ctx,
            "OG-DE-KOMMA-0034",
            t.end,
            t.end,
            replacement(",", EditSafety::MinimalInsert),
            t.end,
            850,
            Kind::Hint,
            ev_,
        );
        return;
    }
}

/// RK-E-060: `Mit freundlichen Grüßen,` ✗ – die Grußformel steht als eigene Zeile mit Komma am Ende; das Komma entfällt.
fn grussformel(ctx: &mut Ctx, s: &Sicht) {
    let Some(l) = s.last() else { return };
    // Paket 17 (Lernerbriefe): auch Doppelpunkt, Punkt oder Semikolon hinter der Grußformel am Briefende sind überflüssig („Mit freundlichen Grüßen:“).
    if !is_point(s, l, &[",", ":", ".", ";"])
        || s.toks.iter().filter(|t| t.kind == TokenKind::Punct).count() != 1
    {
        return;
    }
    let worte = s.worte();
    for g in GRUSS {
        if worte.len() != g.len() || !worte.iter().zip(g.iter()).all(|(&k, w)| klein(s, k) == *w) {
            continue;
        }
        let t = &s.toks[l];
        // „Alles Gute.“ ist ein vollständiger Satz mit Punkt (Wunsch im Text), keine Schlussformel; Doppelpunkt, Semikolon und Punkt
        // hinter den übrigen Grußformeln sind überflüssig.
        if t.text != "," && g.first() == Some(&"alles") {
            continue;
        }
        let ev_ = vec![
            ev("anchor", t.text),
            ev("structure", "grussformel"),
            ev("expected", "ohne Komma"),
        ];
        report(
            ctx,
            "OG-DE-KOMMA-0035",
            t.start,
            t.end,
            replacement("", EditSafety::SingleToken),
            crate::rules::NO_INSERTION,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// Paket 17 (Ziel B, Lernerbriefe), Erweiterung von OG-DE-KOMMA-0036 (RK-E-059): Die formelle Anrede „Sehr geehrte Damen und Herren“ steht am Zeilenende
/// ohne Komma oder Ausrufezeichen; davor darf eine Betreffzeile ohne Satzzeichen stehen („Bewerbung um ein Praktikum Sehr geehrte Damen und Herren“), und
/// der Brieftext darf in der nächsten Zeile ohne Satzzeichen anschließen. Nur diese geschlossene Wortfolge, nur ohne Satzzeichen unmittelbar dahinter.
fn formelle_briefanrede(ctx: &mut Ctx, s: &Sicht) {
    let worte = s.worte();
    for wi in 4..worte.len() {
        let part = &worte[wi - 4..=wi];
        let sequence: Vec<String> = part.iter().map(|&k| klein(s, k).to_string()).collect();
        // „Herrn“ ist die häufige Fehlschreibung von „Herren“; „geehrte“ wird auch als „geehrter“ geschrieben.
        if !(matches!(sequence[0].as_str(), "sehr")
            && matches!(sequence[1].as_str(), "geehrte" | "geehrter")
            && sequence[2] == "damen"
            && sequence[3] == "und"
            && matches!(sequence[4].as_str(), "herren" | "herrn"))
        {
            continue;
        }
        let last_idx = worte[wi];
        let am_zeilenende = match s.afterwards(last_idx) {
            None => true,
            Some(j) => matches!(s.toks[j].kind, TokenKind::SoftBreak | TokenKind::BlockBreak),
        };
        if !am_zeilenende
            || s.toks
                .iter()
                .any(|t| t.flags & (token_flags::IN_SPEECH | token_flags::MENTION) != 0)
        {
            continue;
        }
        let letzt = &s.toks[last_idx];
        let ev_ = vec![
            ev("anchor", letzt.text),
            ev("structure", "briefanrede"),
            ev("expected", ","),
        ];
        report(
            ctx,
            "OG-DE-KOMMA-0036",
            letzt.end,
            letzt.end,
            replacement(",", EditSafety::MinimalInsert),
            letzt.end,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
        return;
    }
}

/// RK-E-059: `Liebe Anna` ✗ – eine Briefanrede aus Anredewort und Eigenname steht ohne Komma oder Ausrufezeichen am Zeilenende.
/// Grußworte („Liebe Grüße“) und Wörter ohne Eigenname bleiben ohne Befund.
fn briefanrede(ctx: &mut Ctx, s: &Sicht) {
    formelle_briefanrede(ctx, s);
    if s.satz.terminal != 0 || s.toks.iter().any(|t| t.kind == TokenKind::Punct) {
        return;
    }
    let worte = s.worte();
    if !(2..=3).contains(&worte.len()) {
        return;
    }
    // Paket 17: auch „Hallo Anna“ am Zeilenende (Brief an eine bekannte Person).
    if !matches!(
        klein(s, worte[0]).as_str(),
        "liebe" | "lieber" | "liebes" | "hallo"
    ) {
        return;
    }
    let Some(name) = s.wort(worte[1]) else { return };
    if !name.first_upper() || !(name.declared || name.has_tag(|t| t.starts_with("EIG"))) {
        return;
    }
    // Das Wort endet die Zeile: nach dem Satz folgt ein Zeilenende oder der Text endet.
    let rest = ctx
        .text
        .get(s.satz.end as usize..)
        .unwrap_or("")
        .trim_start_matches([' ', '\t']);
    if !(rest.is_empty() || rest.starts_with('\n') || rest.starts_with('\r')) {
        return;
    }
    let Some(&letzt_idx) = worte.last() else {
        return;
    };
    let letzt = &s.toks[letzt_idx];
    let ev_ = vec![
        ev("anchor", letzt.text),
        ev("structure", "briefanrede"),
        ev("expected", ","),
    ];
    report(
        ctx,
        "OG-DE-KOMMA-0036",
        letzt.end,
        letzt.end,
        replacement(",", EditSafety::MinimalInsert),
        letzt.end,
        KONF_SICHER,
        Kind::Error,
        ev_,
    );
}
