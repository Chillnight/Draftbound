// W7-GrammatikEngine: Tag- und Wortpraedikate der Regeln (Owner Paket D), vorbehaltlich C0.
// Jede Funktion nennt die JavaScript-Regex aus language-engine/german-syntax.mjs, die sie nachbildet. Prefix-Regeln ohne $
// wirken als Praefixpruefung (JS .test()). Komplexitaet je Aufruf O(Laenge des Tags) bzw. O(Laenge des Wortes).
use super::unicode::{is_letter, is_word_byte};

/// Ergebnis von FINITE = /^VER:(?:AUX:|MOD:)?([123]):(SIN|PLU):(PRÄ|PRT|KJ1|KJ2)/u.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fin {
    /// Personenziffer als ASCII-Byte ('1', '2' oder '3').
    pub person: u8,
    pub number: &'static str,
    pub tense: &'static str,
    /// Byteindex des Doppelpunkts vor der Personenziffer.
    pub colon: usize,
    /// Byteende des Tempusteils im Tag.
    pub end: usize,
}

const TENSES: [&str; 4] = ["PRÄ", "PRT", "KJ1", "KJ2"];

/// FINITE = /^VER:(?:AUX:|MOD:)?([123]):(SIN|PLU):(PRÄ|PRT|KJ1|KJ2)/u
pub fn finite(tag: &str) -> Option<Fin> {
    let after_ver = tag.strip_prefix("VER:")?;
    let (rest, off) = match after_ver
        .strip_prefix("AUX:")
        .or_else(|| after_ver.strip_prefix("MOD:"))
    {
        Some(r) => (r, 8usize),
        None => (after_ver, 4usize),
    };
    let b = rest.as_bytes();
    let person = *b.first()?;
    if !(b'1'..=b'3').contains(&person) || *b.get(1)? != b':' {
        return None;
    }
    let number: &'static str = match rest.get(2..5)? {
        "SIN" => "SIN",
        "PLU" => "PLU",
        _ => return None,
    };
    if *b.get(5)? != b':' {
        return None;
    }
    let tail = rest.get(6..)?;
    let tense = TENSES.iter().copied().find(|t| tail.starts_with(t))?;
    Some(Fin {
        person,
        number,
        tense,
        colon: off - 1,
        end: off + 6 + tense.len(),
    })
}

/// ^VER:(?:AUX:|MOD:)?(alt1|alt2|...) – die Alternativen beginnen nie mit A oder M, daher ist die Gruppe eindeutig.
fn ver_aux_mod_any(tag: &str, alts: &[&str]) -> bool {
    let Some(r) = tag.strip_prefix("VER:") else {
        return false;
    };
    let r = r
        .strip_prefix("AUX:")
        .or_else(|| r.strip_prefix("MOD:"))
        .unwrap_or(r);
    alts.iter().any(|a| r.starts_with(a))
}

/// NONFINITE_VERB = /^(?:VER:(?:AUX:|MOD:)?(?:INF|PA1|PA2|EIZ)|PA2|PA1)/u
pub fn nonfinite_verb(tag: &str) -> bool {
    ver_aux_mod_any(tag, &["INF", "PA1", "PA2", "EIZ"])
        || tag.starts_with("PA2")
        || tag.starts_with("PA1")
}

/// /^VER:(?:AUX:|MOD:)?INF/u
pub fn ver_inf(tag: &str) -> bool {
    ver_aux_mod_any(tag, &["INF"])
}

/// /^VER:(?:AUX:|MOD:)?EIZ/u
pub fn ver_eiz(tag: &str) -> bool {
    ver_aux_mod_any(tag, &["EIZ"])
}

/// /^VER:(?:AUX:|MOD:)?(?:INF|EIZ)/u
pub fn ver_inf_or_eiz(tag: &str) -> bool {
    ver_aux_mod_any(tag, &["INF", "EIZ"])
}

/// /^(?:VER:(?:AUX:|MOD:)?(?:INF|EIZ|PA2)|PA2)/u
pub fn ver_inf_eiz_pa2_or_pa2(tag: &str) -> bool {
    ver_aux_mod_any(tag, &["INF", "EIZ", "PA2"]) || tag.starts_with("PA2")
}

/// /^(?:SUB|ADJ|ART|PRO|EIG|ADV|KON|PRP|NEG|ZUS)/u
pub fn clearly_cat(tag: &str) -> bool {
    any_prefix(
        tag,
        &[
            "SUB", "ADJ", "ART", "PRO", "EIG", "ADV", "KON", "PRP", "NEG", "ZUS",
        ],
    )
}

/// Mindestens ein Praefix passt.
pub fn any_prefix(tag: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|p| tag.starts_with(p))
}

/// /:KOM\b|:KOM:/u – \b ist die Grenze zwischen ASCII-Wortzeichen und dem Folgezeichen.
pub fn has_kom(tag: &str) -> bool {
    let b = tag.as_bytes();
    tag.match_indices(":KOM").any(|(p, _)| {
        let e = p + 4;
        e == b.len() || !is_word_byte(b[e])
    })
}

/// (?:[A-Z]+:)?NOM am Anfang von r (ASCII-Grossbuchstaben).
fn nom_opt(r: &str) -> bool {
    let b = r.as_bytes();
    if b.starts_with(b"NOM") {
        return true;
    }
    let run = b.iter().take_while(|c| c.is_ascii_uppercase()).count();
    run >= 1 && b.get(run) == Some(&b':') && b[run + 1..].starts_with(b"NOM")
}

/// [A-Z]*NOM am Anfang von r. Alle Teilpositionen werden geprueft wie bei der Regex-Engine.
fn nom_star(r: &str) -> bool {
    let b = r.as_bytes();
    let run = b.iter().take_while(|c| c.is_ascii_uppercase()).count();
    (0..=run).any(|k| b.get(k..).is_some_and(|s| s.starts_with(b"NOM")))
}

/// /^(?:p1|p2|...):(?:[A-Z]+:)?NOM/u
pub fn prefixed_nom(tag: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|p| {
        tag.strip_prefix(p)
            .and_then(|r| r.strip_prefix(':'))
            .is_some_and(nom_opt)
    })
}

/// /^PRO:(?:PER|IND|DEM):NOM/u oder /^(?:ART|PRO:POS):[A-Z]*NOM/u (subjectAt).
pub fn subject_at_tag(tag: &str) -> bool {
    any_prefix(tag, &["PRO:PER:NOM", "PRO:IND:NOM", "PRO:DEM:NOM"])
        || ["ART", "PRO:POS"].iter().any(|p| {
            tag.strip_prefix(p)
                .and_then(|r| r.strip_prefix(':'))
                .is_some_and(nom_star)
        })
}

/// Gleichheit ohne Gross-/Kleinschreibung nach Unicode-Einfachfaltung (Flag iu), nur fuer ASCII-Woerter der Listen.
fn fold(c: char) -> char {
    match c {
        'A'..='Z' => ((c as u8) + 32) as char,
        'ſ' => 's',
        '\u{212A}' => 'k',
        _ => c,
    }
}

fn ci_eq(s: &str, w: &str) -> bool {
    let mut a = s.chars().map(fold);
    let mut b = w.chars();
    loop {
        match (a.next(), b.next()) {
            (None, None) => return true,
            (Some(x), Some(y)) if x == y => {}
            _ => return false,
        }
    }
}

/// /^(?:ich|du|er|sie|es|wir|ihr|man)$/iu (PERSONAL_SUBJECT).
pub fn personal_subject_ci(s: &str) -> bool {
    ["ich", "du", "er", "sie", "es", "wir", "ihr", "man"]
        .iter()
        .any(|w| ci_eq(s, w))
}

/// /^(?:du|er|sie|es|ich|wir|man)$/iu.
pub fn subject_pron_ci(s: &str) -> bool {
    ["du", "er", "sie", "es", "ich", "wir", "man"]
        .iter()
        .any(|w| ci_eq(s, w))
}

/// /^(?:jed|kein|manch)/u auf kleingeschriebenem Text.
pub fn jed_kein_manch(s: &str) -> bool {
    any_prefix(s, &["jed", "kein", "manch"])
}

/// DETERMINER_LIKE = /^(?:ein|eine|…|einig\p{L}*|mein\p{L}*|…|kein\p{L}*|sieben|…|zwölf)$/u auf kleingeschriebenem Text.
pub fn determiner_like(s: &str) -> bool {
    const EXACT: [&str; 17] = [
        "ein", "eine", "einen", "einem", "einer", "eines", "sieben", "acht", "neun", "zehn",
        "sechs", "fünf", "vier", "drei", "zwei", "elf", "zwölf",
    ];
    if EXACT.contains(&s) {
        return true;
    }
    [
        "einig", "mein", "dein", "sein", "ihr", "unser", "euer", "kein",
    ]
    .iter()
    .any(|p| {
        s.strip_prefix(p)
            .is_some_and(|rest| rest.chars().all(is_letter))
    })
}

/// NEGATION = /^(?:nicht|kein|keine|keinen|keinem|keiner|keines|nie|niemals|nirgends|weder)$/u (kleingeschrieben).
pub fn negation(s: &str) -> bool {
    matches!(
        s,
        "nicht"
            | "kein"
            | "keine"
            | "keinen"
            | "keinem"
            | "keiner"
            | "keines"
            | "nie"
            | "niemals"
            | "nirgends"
            | "weder"
    )
}

/// The comparison particles „wie“ and „als“ (lower case), a closed class of two (grammis, „Adjunktor“). The group behind
/// one is the standard of a comparison („so laut wie nie zuvor“, „wie ein Wirbelwind“), not a constituent of the clause of
/// its own. The dictionary tag `KON:VGL` also holds „denn“, which is a coordinator in today's usage, so the class is named.
pub fn comparison_particle(s: &str) -> bool {
    matches!(s, "wie" | "als")
}

/// TIME_MEASURE = /^(?:Sekunde|Minute|…|Weile)(?:e|n|en|s|es)?$/u.
pub fn time_measure(s: &str) -> bool {
    const BASES: [&str; 12] = [
        "Sekunde",
        "Minute",
        "Stunde",
        "Tag",
        "Woche",
        "Monat",
        "Jahr",
        "Jahrzehnt",
        "Jahrhundert",
        "Augenblick",
        "Moment",
        "Weile",
    ];
    BASES.iter().any(|b| {
        s.strip_prefix(b)
            .is_some_and(|suf| matches!(suf, "" | "e" | "n" | "en" | "s" | "es"))
    })
}

/// TIME_WORD = /^(?:halb|viertel|Viertel|Mitternacht|Mittag|Uhr)$/u.
pub fn time_word(s: &str) -> bool {
    matches!(
        s,
        "halb" | "viertel" | "Viertel" | "Mitternacht" | "Mittag" | "Uhr"
    )
}

/// NUMBER_WORD = /^(?:ein|eine|…|paar)$/u.
pub fn number_word(s: &str) -> bool {
    matches!(
        s,
        "ein"
            | "eine"
            | "einen"
            | "einige"
            | "wenige"
            | "mehrere"
            | "zwei"
            | "drei"
            | "vier"
            | "fünf"
            | "sechs"
            | "sieben"
            | "acht"
            | "neun"
            | "zehn"
            | "elf"
            | "zwölf"
            | "zwanzig"
            | "dreißig"
            | "hundert"
            | "tausend"
            | "paar"
    )
}

/// MEASURE_NOUN = /^(?:Uhr|Grad|…|Punkte?)$/u mit ausgeschriebenen Alternativen.
pub fn measure_noun(s: &str) -> bool {
    matches!(
        s,
        "Uhr"
            | "Grad"
            | "Prozent"
            | "Prozentpunkt"
            | "Prozentpunkte"
            | "Minute"
            | "Minuten"
            | "Stunde"
            | "Stunden"
            | "Sekunde"
            | "Sekunden"
            | "Tag"
            | "Tage"
            | "Tagen"
            | "Woche"
            | "Wochen"
            | "Monat"
            | "Monate"
            | "Monatn"
            | "Monaten"
            | "Jahr"
            | "Jahre"
            | "Jahrn"
            | "Jahren"
            | "Meter"
            | "Zentimeter"
            | "Kilometer"
            | "Euro"
            | "Franken"
            | "Cent"
            | "Kilo"
            | "Kilogramm"
            | "Punkt"
            | "Punkte"
    )
}
