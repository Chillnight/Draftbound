// W7-GrammatikEngine P9 (Paket 9, Rede-Freischaltung), vorbehaltlich C0.
// Zentrales Modul der Rede-Ausnahmen nach DIREKTE-REDE-LEITFADEN §3 (Umsetzung §5): von den Regeln im Modus PA gemeinsam
// genutzt, keine Kopien je Familie. Gilt nur für Wörter in Teilsätzen mit direkter Rede (Flag IN_SPEECH); im Erzähltext
// ändert sich nichts.
// REDE_FORMEN ist die Liste aus Paket 1 (R2, KONGRUENZ-0025) und bleibt unverändert. ELISIONEN ergänzt die Elisions- und
// Klitikaformen aus §3.1, die Begleiter oder Nomen einer Phrase betreffen. Apostroph-Elision („Tag’“, §3.1) und die
// Anredeform „Euer Gnaden“ werden über phrase_ausnahme_text geprüft. Der Mundart-Plural nach „die“ (Nomen auf -s, §3.3)
// steht in kongruenz.rs (mundart_plural), weil er den Numerus der Familie braucht.

use super::words::Wd;

/// Elisions- und Apokopenformen der direkten Rede (Leitfaden DIREKTE-REDE §3, Auszug aus Paket 1, R2). Sie sind keine Fehler der Figur.
pub const REDE_FORMEN: &[&str] = &[
    "gehn",
    "sehn",
    "stehn",
    "kommn",
    "hab",
    "hätt",
    "würd",
    "könnt",
    "wollt",
    "sollt",
    "müsst",
    "tät",
    "geh",
    "komm",
    "sag",
    "mach",
    "glaub",
    "is",
    "ham",
    "sin",
    "gehts",
    "seids",
    "hamse",
    "biste",
    "haste",
    "kannste",
    "willste",
    // Partikel „halt“ und Mundartformen der Rede (lauft, schlaft, einsiehst, müßt): keine Grammatikfehler der Figur.
    "halt",
    "müßt",
    "lauft",
    "schlaft",
    "einsiehst",
    "zugriffen",
    "heimkommen",
    "gelt",
    // Apokope des Präteritums (mußt = mußte, Erzählung der Vorlage 1816, „Aus mancher Andeutung mußt ich bald erfahren“).
    "mußt",
];

/// Elision, Apokope und Klitika der gesprochenen Sprache nach DIREKTE-REDE §3.1, soweit sie Begleiter, Adjektive oder Nomen
/// einer Phrase betreffen (Artikel- und Pronomenformen, Präposition mit Artikel, Personalklitika). Kleinschreibung.
pub const ELISIONEN: &[&str] = &[
    "'n", "'ne", "'nen", "ne", "nen", "nem", "nix", "nich", "isses", "'s", "aufm", "ausm", "fürn",
    "fürs", "umn", "inner", "vom", "beim", "zum", "kannste", "willste", "weißte", "musste",
    "hamse", "isser", "gehste", "kommste", "siehste", "hab's", "gehts", "gibts", "gibt's", "wars",
    "war's", "geht's", "hätt", "würd", "könnt", "wollt", "sollt", "müsst", "tät",
];

/// true, wenn das Wort (Kleinschreibung) eine Rede-Ausnahme ist. Ein führender Apostroph wird für den Vergleich entfernt
/// („'nen“ und „nen“ sind dieselbe Ausnahme).
pub fn exception_word(kleinschreibung: &str) -> bool {
    let kern = kleinschreibung.trim_start_matches(['\'', '’']);
    REDE_FORMEN.contains(&kleinschreibung)
        || ELISIONEN.contains(&kleinschreibung)
        || REDE_FORMEN.contains(&kern)
        || ELISIONEN.contains(&kern)
}

/// Apostroph-Elision oder -Apokope unmittelbar nach dem Wort („Tag’ her“, „Jahr’ lang“, „ein’ Platz“; DIREKTE-REDE §3.1
/// „Elision/Apokope mit oder ohne Apostroph“). Der Apostroph steht im Text direkt hinter dem Wort.
pub fn apostroph_elision(text: &str, w: &Wd) -> bool {
    text.get(w.end as usize..)
        .is_some_and(|r| r.starts_with(['\u{2019}', '\'']))
}

/// Anredeformen mit archaischer Pluralform („Euer Gnaden“): keine Kongruenzfehler in der Rede.
pub const ANREDE_FORMEN: &[&str] = &["gnaden"];

/// Rede-Ausnahme für eine Phrase im Text: Wortausnahme, Apostroph-Elision oder Anredeform an einem ihrer Wörter.
pub fn phrase_exception_text(text: &str, woerter: &[Wd]) -> bool {
    woerter.iter().any(|w| {
        let kl = w.lower();
        exception_word(kl.as_ref())
            || ANREDE_FORMEN.contains(&kl.as_ref())
            || apostroph_elision(text, w)
    })
}
