// W7-GrammatikEngine: Familie KOMMA, Aufzählungskomma OG-DE-KOMMA-0009 (M4-D13), vorbehaltlich C0.
// Normbezug: Q-N01 RW2024 § 71 E1 (Z. 12679–12690: gereihte Wörter und Wortgruppen werden mit dem Komma abgegrenzt, Beispiele
// „Äpfel, Birnen, Bananen“ und „Frühling, Sommer, Herbst, Winter“; Z. 12822: zwischen den Bestandteilen einer Reihung mit
// wiederholbarer Konjunktion steht kein Komma; Z. 12856–12858: Liste der wiederholbaren Konjunktionen).
// Muster: Drei aufeinanderfolgende Wörter in einem Teilsatz sind Pluralnomen mit gemeinsamem Kasus (Substantiv, nicht Eigenname,
// nicht Maßangabe), das zweite und das dritte Nomen sind durch kein Komma getrennt, und unmittelbar danach folgt „und“ oder
// „oder“ mit dem nächsten Nomen (Typ „Wir kauften Äpfel Birnen und Trauben.“). Befund hinter dem ersten Nomen.
// Ausgeschlossen: Eigennamen (Titel + Name), Maßangaben und Zeitmaße („Jahre“, „Euro“, „Tage“), Adjektivreihen (keine geschlossene
// Liste mit Normbeleg, siehe BERICHT), feste Fügungen. Einzelnes Singularnomen wird nicht gemeldet (Glas Wein).
// Komplexität je Teilsatz O(w) mit w Wörtern.
use super::hilfe;
use super::lowercase;
use super::{finding_word, Part};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub const ID_0009: &str = "OG-DE-KOMMA-0009";
/// Konfidenz (Tausendstel): 900 (GLP1-012, § 70 (1) und § 71 E1: Reihung ohne Komma zwischen den Gliedern).
const KONF_0009: u16 = 900;

/// Prüft die Teilsätze auf Pluralnomen-Reihungen mit und/oder ohne Komma. O(w) je Teilsatz.
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    for part in parts {
        if part.rede {
            continue;
        }
        let w = &part.words;
        if w.len() < 4 {
            continue;
        }
        for i in 0..w.len() - 3 {
            let (a, b, c, d) = (&w[i], &w[i + 1], &w[i + 2], &w[i + 3]);
            if !(c.an.iter().any(|x| x.tag.starts_with("KON:NEB"))
                && (c.text == "und" || c.text == "oder"))
            {
                continue;
            }
            if tags::measure_noun(a.text)
                || tags::measure_noun(b.text)
                || tags::time_measure(a.text)
            {
                continue;
            }
            if set_nomen(a.text) || set_nomen(b.text) {
                continue;
            }
            let case_a = plural_kasus(a);
            let case_b = plural_kasus(b);
            let case_d = plural_kasus(d);
            let gemeinsam = case_a
                .iter()
                .any(|k| case_b.contains(k) && case_d.contains(k));
            if !gemeinsam {
                continue;
            }
            let evidence = vec![
                ev("anchor", a.text),
                ev("conjunction", c.text),
                ev("expected", "comma"),
                ev("structure", "list-nouns"),
                ev("number", "PLU"),
            ];
            finding_word(ctx, ID_0009, a, KONF_0009, evidence);
        }
    }
}

/// Mengen- und Behältnisnomen („Haufen Biskuits“, „Kisten Äpfel“): sie leiten eine Mengenangabe ein, die kein Komma verlangt.
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Mengenangabe ohne Komma, unterdrückt nur Befunde.
const MENGE_NOMEN: [&str; 26] = [
    "berg", "berge", "becher", "bund", "bündel", "dutzend", "flasche", "flaschen", "glas",
    "gläser", "haufen", "kanne", "kannen", "kiste", "kisten", "menge", "mengen", "paar", "paare",
    "reihe", "reihen", "schale", "schalen", "stapel", "stück", "tasse",
];

/// Mengennomen (Kleinschreibung verglichen); nur unterdrückend.
fn set_nomen(text: &str) -> bool {
    let klein = lowercase(text);
    MENGE_NOMEN.contains(&&*klein)
}

/// Kasus eines Wortes, wenn es ein großgeschriebenes Substantiv im Plural ist; sonst leer. Eigennamen zählen nicht.
fn plural_kasus(x: &Wd) -> Vec<&'static str> {
    if x.declared || x.truncated || !x.first_upper() {
        return Vec::new();
    }
    // Nominalinfinitive („Lesen“, Tag mit Endung :INF) sind keine Aufzählungsglieder im Plural: mehrdeutig, kein Befund.
    if x.an.iter().any(|an| an.tag.ends_with(":INF")) {
        return Vec::new();
    }
    let mut out: Vec<&'static str> = Vec::new();
    for an in &x.an {
        if !an.tag.starts_with("SUB:") || hilfe::numerus_from(&an.tag) != Some("PLU") {
            continue;
        }
        if let Some(k) = hilfe::kasus_from(&an.tag) {
            if !out.contains(&k) {
                out.push(k);
            }
        }
    }
    out
}
