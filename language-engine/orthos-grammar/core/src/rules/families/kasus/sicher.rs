// W7-GrammatikEngine GL-P4 (Runde 2): gemeinsame Hilfen der sicheren Teilzweige in KASUS, KONGRUENZ und VERB.
// Feste Tabelle der Personalpronomen-Ersatzformen (Runde 2, Prüfung 6c). Befund: Die Lexik-Synthese liefert mich → mir und
// dich → dir nur mit dem Analysetag ohne Personenziffer (z. B. PRO:PER:DAT:SIN:ALG); die Regeln bilden aber personengebundene
// Zieltags (z. B. 1:SIN), für die sie leer bleibt (Runde-1-Befund). Die Tabelle ordnet Pronomenformen einander zu (Akkusativ ↔
// Dativ), mehrdeutige Zuordnungen mit allen Formen. Sie wird im Test synthese_und_feste_pronomentabelle_stimmen_ueberein gegen die
// Lexik geprüft. Quelle der Formen: Standardformen der Personalpronomen (eigene Zusammenstellung). Keine Seitenangabe aus Q-G02
// übernommen: DEUGRA S. 44 ist eine Verbtabelle, S. 51 eine Liste der Dativverben.
use crate::rules::words::Wd;

/// Ersatzformen eines Personalpronomens für den geforderten Kasus (`ziel_dativ` = true: Dativ, sonst Akkusativ). Eine Form, wenn
/// die Zuordnung eindeutig ist. Mehrere Formen, wenn das Genus oder der Numerus der Zielform offen ist: „sie“ (Akkusativ) wird im
/// Dativ zu „ihr“ (Singular) oder „ihnen“ (Plural); „ihm“ wird im Akkusativ zu „ihn“ (maskulin) oder „es“ (neutrum). Die
/// Anredeform „Sie“ im Dativ ist „Ihnen“. Leer, wenn die Tabelle den Kasus nicht kennt.
pub(crate) fn pronomen_replacement(word: &str, target_dativ: bool) -> &'static [&'static str] {
    match (word, target_dativ) {
        ("sie", true) => &["ihr", "ihnen"],
        ("ihn", true) => &["ihm"],
        ("mich", true) => &["mir"],
        ("dich", true) => &["dir"],
        ("es", true) => &["ihm"],
        ("Sie", true) => &["Ihnen"],
        ("ihm", false) => &["ihn", "es"],
        ("mir", false) => &["mich"],
        ("dir", false) => &["dich"],
        ("ich", true) => &["mir"],
        ("ich", false) => &["mich"],
        ("du", true) => &["dir"],
        ("du", false) => &["dich"],
        ("er", true) => &["ihm"],
        ("er", false) => &["ihn"],
        ("wir", true) => &["uns"],
        ("wir", false) => &["uns"],
        _ => &[],
    }
}

/// Pronomen der Subjektform, das vor einem Verb steht und das Subjekt sicher bestimmt (er, ich, du, wir, ihr, es).
pub(crate) fn subjekt_pronomen(w: &Wd) -> bool {
    matches!(
        w.lower().as_ref(),
        "er" | "ich" | "du" | "wir" | "ihr" | "es"
    )
}
