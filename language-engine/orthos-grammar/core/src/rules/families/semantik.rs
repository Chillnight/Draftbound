// W7-GrammatikEngine: kuratierte Lexikmerkmale für die GL-5-Regeln der Runde 2 (Belebtheit, Verbklassen, Adjektivklassen),
// vorbehaltlich C0. Fachurteil (G27): geschlossene Listen häufiger Wörter, eigenformuliert, keine fremde Liste übernommen.
// Nicht gelistete Wörter haben keine Klasse und lösen keine Regel aus; es gibt keine Ratelogik.
// Die Klassen sind die einzige semantische Angabe der Regeln OG-DE-HINWEIS-0003, -0007, -0008 und OG-DE-STIL-0019.
// Vergleiche sind ohne Kopie: Lemmata werden zeichenweise kleingeschrieben verglichen (gleich_klein); die Listen sind klein.
use super::super::words::{
    Wd, TB_ADJ, TB_ADJ_ATTR, TB_ADV, TB_ART, TB_FIN, TB_KON, TB_PRO, TB_PRP, TB_SUB, TB_VER,
};
use super::gl5index::{with_klein, Karte, Prefilter};
use crate::rules::tags;
use std::borrow::Cow;
use std::sync::OnceLock;

/// Belebtheitsklasse eines Substantivs (Lemma).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Belebt {
    Mensch,
    Tier,
    Natur,
    Gegenstand,
    Abstraktum,
}

/// Verbklasse mit Anforderung an das Subjekt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verbklasse {
    /// Denk- und Meinungsverben: setzen ein Subjekt mit Bewusstsein voraus.
    Kognitiv,
    /// Menschliche Handlungen oder Äußerungen: nur für belebte Subjekte gewöhnlich.
    MenschlichHandelnd,
}

/// Bedeutungsklasse eines attributiven Adjektivs (Lemma).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Adjklasse {
    Colour,
    Groesse,
    Bewertung,
}

const MENSCH: &[&str] = &[
    "arzt",
    "bauer",
    "bote",
    "bruder",
    "bürger",
    "dame",
    "diener",
    "freund",
    "freundin",
    "gast",
    "greis",
    "herr",
    "junge",
    "kaufmann",
    "kellner",
    "kind",
    "knabe",
    "könig",
    "königin",
    "lehrer",
    "mädchen",
    "magd",
    "mann",
    "mensch",
    "mutter",
    "nachbar",
    "pfarrer",
    "richter",
    "schüler",
    "schwester",
    "sohn",
    "soldat",
    "student",
    "tochter",
    "vater",
    "wirt",
];
const TIER: &[&str] = &[
    "adler", "bär", "biene", "delfin", "esel", "fisch", "fliege", "fuchs", "hahn", "hase", "huhn",
    "hund", "katze", "kuh", "löwe", "maus", "pferd", "rabe", "schaf", "schlange", "schwein",
    "vogel", "wolf",
];
const NATUR: &[&str] = &[
    "abend", "bach", "baum", "berg", "blatt", "blume", "donner", "erde", "felsen", "fluss",
    "frost", "gewitter", "gras", "himmel", "licht", "luft", "meer", "mond", "morgen", "nacht",
    "nebel", "regen", "schnee", "see", "sonne", "stern", "sturm", "tag", "wald", "wasser", "wind",
    "wiese", "wolke",
];
const GEGENSTAND: &[&str] = &[
    "auto",
    "bett",
    "brief",
    "brücke",
    "buch",
    "dach",
    "fass",
    "fenster",
    "glas",
    "hammer",
    "haus",
    "kessel",
    "kiste",
    "lampe",
    "messer",
    "schiff",
    "schlüssel",
    "schrank",
    "spiegel",
    "stein",
    "straße",
    "stuhl",
    "tisch",
    "topf",
    "tür",
    "turm",
    "uhr",
    "wand",
    "zug",
];
const ABSTRAKTUM: &[&str] = &[
    "angst",
    "freude",
    "frage",
    "gedanke",
    "gefühl",
    "geschichte",
    "hoffnung",
    "idee",
    "liebe",
    "lösung",
    "macht",
    "plan",
    "problem",
    "regel",
    "sorge",
    "theorie",
    "wahrheit",
    "wunsch",
    "zahl",
    "zeit",
];

const KOGNITIV: &[&str] = &[
    "ahnen",
    "beabsichtigen",
    "beschließen",
    "denken",
    "entscheiden",
    "fürchten",
    "glauben",
    "hoffen",
    "meinen",
    "planen",
    "träumen",
    "überlegen",
    "verstehen",
    "verzeihen",
    "vermuten",
    "wissen",
    "wünschen",
    "zweifeln",
];
const MENSCHLICH_HANDELND: &[&str] = &[
    "antworten",
    "betteln",
    "flehen",
    "flüstern",
    "gehorchen",
    "grüßen",
    "jammern",
    "kichern",
    "klagen",
    "lachen",
    "lächeln",
    "lauschen",
    "murmeln",
    "nicken",
    "plaudern",
    "rufen",
    "schimpfen",
    "schlafen",
    "schreien",
    "seufzen",
    "sprechen",
    "staunen",
    "trauern",
    "weinen",
];

const FARBE: &[&str] = &[
    "blau", "braun", "gelb", "grau", "grün", "rosa", "rot", "schwarz", "violett", "weiß",
];
const GROESSE: &[&str] = &[
    "breit", "dick", "dünn", "flach", "groß", "hoch", "klein", "kurz", "lang", "niedrig", "riesig",
    "schmal", "tief", "winzig",
];
const BEWERTUNG: &[&str] = &[
    "angenehm",
    "bequem",
    "fröhlich",
    "freundlich",
    "gemütlich",
    "gut",
    "herrlich",
    "hübsch",
    "interessant",
    "lieb",
    "nett",
    "prächtig",
    "schlecht",
    "schön",
    "traurig",
    "wichtig",
    "wunderbar",
];

/// Gleich nach Kleinschreibung (Unicode, ohne Kopie des Wortes).
pub fn equal_klein(a: &str, b: &str) -> bool {
    if a.is_ascii() && b.is_ascii() {
        return a.eq_ignore_ascii_case(b);
    }
    a.chars()
        .flat_map(char::to_lowercase)
        .eq(b.chars().flat_map(char::to_lowercase))
}

/// Kleingeschriebene Form eines Wortes: ohne Kopie, wenn das Wort keine Großbuchstaben enthält (der häufige Fall bei
/// Verben und Adjektiven). Nur Substantive und satzanfängliche Wörter werden einmal kopiert.
pub fn klein(s: &str) -> Cow<'_, str> {
    if s.chars().any(|c| c.is_uppercase()) {
        Cow::Owned(s.to_lowercase())
    } else {
        Cow::Borrowed(s)
    }
}

/// Klassen eines Lemmas in einer Tabelle (Runde 3): je Kette die erste Liste, die das Lemma führt, wie zuvor belebt, verbklasse und
/// adjklasse in dieser Reihenfolge der Listen.
#[derive(Clone, Copy, Default)]
struct LemmaClass {
    belebt: Option<Belebt>,
    verb: Option<Verbklasse>,
    adj: Option<Adjklasse>,
}

fn lemma_map() -> &'static Karte<LemmaClass> {
    static KARTE: OnceLock<Karte<LemmaClass>> = OnceLock::new();
    KARTE.get_or_init(|| {
        let mut k: Karte<LemmaClass> = Karte::default();
        for (liste, class) in [
            (MENSCH, Belebt::Mensch),
            (TIER, Belebt::Tier),
            (NATUR, Belebt::Natur),
            (GEGENSTAND, Belebt::Gegenstand),
            (ABSTRAKTUM, Belebt::Abstraktum),
        ] {
            for &w in liste {
                let e = k.entry(w).or_default();
                e.belebt = e.belebt.or(Some(class));
            }
        }
        for (liste, klasse) in [
            (KOGNITIV, Verbklasse::Kognitiv),
            (MENSCHLICH_HANDELND, Verbklasse::MenschlichHandelnd),
        ] {
            for &w in liste {
                let e = k.entry(w).or_default();
                e.verb = e.verb.or(Some(klasse));
            }
        }
        for (liste, klasse) in [
            (FARBE, Adjklasse::Colour),
            (GROESSE, Adjklasse::Groesse),
            (BEWERTUNG, Adjklasse::Bewertung),
        ] {
            for &w in liste {
                let e = k.entry(w).or_default();
                e.adj = e.adj.or(Some(klasse));
            }
        }
        k
    })
}

/// Klassen eines Lemmas (Kleinform im Stackpuffer, ein Nachschlagen). Zu lange Lemmata stehen in keiner Liste.
fn lemma_class(lemma: &str) -> LemmaClass {
    static VORFILTER: OnceLock<Prefilter> = OnceLock::new();
    let before = VORFILTER.get_or_init(|| Prefilter::aus(lemma_map().keys().copied()));
    with_klein(lemma, |k| {
        if before.fits(k) {
            lemma_map().get(k).copied().unwrap_or_default()
        } else {
            LemmaClass::default()
        }
    })
    .unwrap_or_default()
}

/// Belebtheitsklasse eines Lemmas; None für nicht gelistete Wörter.
pub fn belebt(lemma: &str) -> Option<Belebt> {
    lemma_class(lemma).belebt
}

/// Verbklasse eines Lemmas; None für nicht gelistete Verben.
pub fn verbklasse(lemma: &str) -> Option<Verbklasse> {
    lemma_class(lemma).verb
}

/// Adjektivklasse eines Lemmas; None für nicht gelistete Adjektive.
pub fn adjklasse(lemma: &str) -> Option<Adjklasse> {
    lemma_class(lemma).adj
}

/// Verbklasse eines Wortes, dessen Analyse eine finite Form mit gelistetem Lemma hat.
pub fn finite_verbklasse(w: &Wd) -> Option<Verbklasse> {
    if w.tb() & TB_FIN == 0 {
        return None;
    }
    w.an.iter()
        .filter(|a| tags::finite(&a.tag).is_some())
        .find_map(|a| verbklasse(&a.lemma))
}

/// Attributiv verwendbares Adjektiv: mindestens eine Analyse mit Kasus (nicht prädikativ, Tag ADJ:PRD).
pub fn attributiv(w: &Wd) -> bool {
    w.tb() & TB_ADJ_ATTR != 0
}

/// Adjektivklasse eines attributiven Wortes (erste attributive Analyse mit gelisteter Klasse).
pub fn adjektiv_class(w: &Wd) -> Option<Adjklasse> {
    if w.tb() & TB_ADJ_ATTR == 0 {
        return None;
    }
    w.an.iter()
        .filter(|a| a.tag.starts_with("ADJ:") && !a.tag.starts_with("ADJ:PRD"))
        .find_map(|a| adjklasse(&a.lemma))
}

/// Das Wort ist ein Verb und keine andere Wortart (kein Possessivbegleiter, Adjektiv, Artikel, Konjunktion, Adverb oder Präposition).
pub fn only_verb(w: &Wd) -> bool {
    w.tb() & TB_VER != 0 && w.tb() & (TB_PRO | TB_ADJ | TB_ART | TB_KON | TB_ADV | TB_PRP) == 0
}

/// Das Substantiv bei `si` ist eine Nominativphrase des Teilsatzes, der bei `lo` beginnt: es steht im Nominativ, im Teilsatz
/// davor steht keine Präposition, und ein Artikel oder Possessivbegleiter direkt davor steht ebenfalls im Nominativ.
pub fn nominativ_np(ws: &[Wd], si: usize, _lo: usize) -> bool {
    if !ws[si].an.iter().any(|a| a.tag.starts_with("SUB:NOM")) {
        return false;
    }
    // Präposition in den vier Wörtern davor, auch über ein Komma hinweg („In einer bangen, schweren Nacht …“).
    if ws[si.saturating_sub(4)..si]
        .iter()
        .any(|w| w.an.iter().any(|a| a.tag.starts_with("PRP")))
    {
        return false;
    }
    let start = si.saturating_sub(3);
    ws[start..si].iter().all(|w| {
        let begleiter =
            w.an.iter()
                .any(|a| a.tag.starts_with("ART:") || a.tag.starts_with("PRO:POS"));
        !begleiter || w.an.iter().any(|a| a.tag.contains(":NOM:"))
    })
}

/// Belebtheitsklasse eines Substantivs (erste Substantivanalyse mit gelisteter Klasse).
pub fn substantiv_belebt(w: &Wd) -> Option<Belebt> {
    if w.tb() & TB_SUB == 0 {
        return None;
    }
    w.an.iter()
        .filter(|a| a.tag.starts_with("SUB:"))
        .find_map(|a| belebt(&a.lemma))
}

/// Das Subjekt steht direkt vor dem finiten Verb `v` (höchstens drei Wörter davor, dazwischen nur Artikel, Adjektive oder
/// Possessivbegleiter). Liefert den Index des Substantivs, sonst None. `lo` ist der Anfang des Teilsatzes.
pub fn subjekt_before(ws: &[Wd], v: usize, lo: usize) -> Option<usize> {
    let mut i = v;
    for _ in 0..3 {
        if i <= lo {
            return None;
        }
        i -= 1;
        if ws[i].an.iter().any(|a| a.tag.starts_with("SUB:")) {
            return Some(i);
        }
        let begleiter = ws[i].an.iter().any(|a| {
            a.tag.starts_with("ART:") || a.tag.starts_with("ADJ:") || a.tag.starts_with("PRO:POS")
        });
        if !begleiter {
            return None;
        }
    }
    None
}
