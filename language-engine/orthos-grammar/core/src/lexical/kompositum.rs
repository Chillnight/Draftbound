// W7-GrammatikEngine Paket 13 (Ziel B, Lernertexte): Genus und Flexion unbekannter Komposita aus dem Grundwort.
// Ein großgeschriebenes Wort ohne Wörterbuchanalyse („Handynummer“, „Anmeldungspreis“, „Freizeitangebot“) wird in Bestimmungs-
// wort und Grundwort zerlegt, wenn (1) das Grundwort (mindestens 4 Buchstaben) als Nomen im Wörterbuch steht und
// (2) das Bestimmungswort (mindestens 3 Buchstaben) ein belegtes Wort ist, auch mit Fugenelement oder selbst als Kompositum.
// Das Kompositum erhält die Nomenlesarten der passenden Form des Grundworts (Kasus, Numerus, Genus); mehrdeutiges Genus des
// Grundworts bleibt mehrdeutig. Die Lesarten gelten nur in der Nominalphrasen-Sicht (rules/sicht.rs, Wd.komp). Keine Zerlegung: Wörter mit Ziffern, Bindestrich,
// Binnenmajuskel oder unter 8 Buchstaben. Die Synthese eines so gebildeten Lemmas setzt das Grundwort ein.
// Komplexität: höchstens L Zerlegungsstellen, je Stelle eine Abfrage für das Grundwort und höchstens neun für das Bestimmungswort.
use super::cfsa2::Cfsa2;
use super::morph;

const MIN_BESTIMMUNG: usize = 3;
const MIN_GRUND: usize = 4;
const MIN_WORT: usize = 8;
const MAX_WORT: usize = 40;
const FUGEN: &[&str] = &["ens", "es", "en", "er", "s", "n", "e"];

fn gross(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().chain(c).collect(),
        None => String::new(),
    }
}

fn klein(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_lowercase().chain(c).collect(),
        None => String::new(),
    }
}

/// Nomenlesart ohne substantiviertes Adjektiv oder Infinitiv (deren Genus folgt dem Begleiter, nicht dem Wort).
fn nomen_lesart(tag: &str) -> bool {
    tag.starts_with("SUB:")
        && !tag.ends_with(":ADJ")
        && !tag.ends_with(":INF")
        && !tag.ends_with(":PRO")
}

fn bekanntes_nomen(dict: &Cfsa2, form: &str) -> bool {
    morph::lookup(dict, &gross(form))
        .iter()
        .any(|a| nomen_lesart(&a.tag))
}

/// QG4 P2: the front of a compound adjective ("himmel" in "himmelblauem"): a known noun, with or without a linking element (s, es, n, en).
pub(super) fn front_ok(dict: &Cfsa2, front: &str) -> bool {
    if front.chars().count() < MIN_BESTIMMUNG {
        return false;
    }
    if bekanntes_nomen(dict, front) {
        return true;
    }
    ["es", "en", "s", "n"].iter().any(|fuge| {
        front.strip_suffix(fuge).is_some_and(|stem| {
            stem.chars().count() >= MIN_BESTIMMUNG && bekanntes_nomen(dict, stem)
        })
    })
}

/// Bestimmungswort: belegtes Wort (Nomen großgeschrieben, sonst kleingeschrieben), mit Fugenelement, oder selbst ein Kompositum.
fn bestimmungswort_ok(dict: &Cfsa2, front: &str, depth: u8) -> bool {
    let n = front.chars().count();
    if n < MIN_BESTIMMUNG {
        return false;
    }
    let k = klein(front);
    if bekanntes_nomen(dict, &k) || !morph::lookup(dict, &k).is_empty() {
        return n >= MIN_BESTIMMUNG;
    }
    for f in FUGEN {
        if let Some(stem) = k.strip_suffix(f) {
            // Fugen-n nur nach Stamm auf -e (Blume+n); „Anteil+n“ ist keine Fuge.
            if *f == "n" && !stem.ends_with('e') {
                continue;
            }
            if stem.chars().count() >= MIN_BESTIMMUNG
                && (bekanntes_nomen(dict, stem)
                    || (stem.chars().count() >= 4 && !morph::lookup(dict, stem).is_empty()))
            {
                return true;
            }
        }
    }
    if depth < 2 && n >= MIN_BESTIMMUNG + MIN_GRUND {
        if zerlege_tief(dict, &gross(&k), depth + 1).is_some() {
            return true;
        }
        for f in FUGEN {
            if let Some(stamm) = k.strip_suffix(f) {
                if stamm.chars().count() >= MIN_BESTIMMUNG + MIN_GRUND
                    && zerlege_tief(dict, &gross(stamm), depth + 1).is_some()
                {
                    return true;
                }
            }
        }
    }
    false
}

fn zerlege_tief(dict: &Cfsa2, word: &str, tiefe: u8) -> Option<usize> {
    let zeichen: Vec<(usize, char)> = word.char_indices().collect();
    let n = zeichen.len();
    if !(MIN_WORT..=MAX_WORT).contains(&n) || tiefe > 2 {
        return None;
    }
    if !zeichen[0].1.is_uppercase()
        || zeichen
            .iter()
            .skip(1)
            .any(|&(_, c)| !c.is_alphabetic() || c.is_uppercase())
    {
        return None;
    }
    // Das Grundwort ist so kurz wie möglich (längstes Bestimmungswort zuerst): „Liebes|tage“ statt „Liebe|stage“, „Weihnachts|tage“.
    for i in (MIN_BESTIMMUNG..=n - MIN_GRUND).rev() {
        let b = zeichen[i].0;
        let (vorn, reason) = (&word[..b], &word[b..]);
        if morph::lookup(dict, &gross(reason))
            .iter()
            .any(|a| nomen_lesart(&a.tag))
            && bestimmungswort_ok(dict, vorn, tiefe)
        {
            return Some(b);
        }
    }
    None
}

/// Bytegrenze zwischen Bestimmungswort und Grundwort eines unbekannten Kompositums, sonst None. `wort` muss die Oberfläche sein.
pub fn zerlege(dict: &Cfsa2, wort: &str) -> Option<usize> {
    zerlege_tief(dict, wort, 0)
}

/// Nomenlesarten (Lemma, Tag) des Kompositums aus den Lesarten des Grundworts in der gleichen Form.
pub fn lesarten(dict: &Cfsa2, wort: &str) -> Vec<(String, String)> {
    let mut out = lesarten_raw(dict, wort);
    // Nur Genitiv Singular (Plural-s eines Namens: „die Sturmschilds“): keine Aussage.
    if !out.is_empty() && out.iter().all(|(_, t)| t.starts_with("SUB:GEN:SIN:")) {
        out.clear();
    }
    out
}

/// Wie lesarten, aber ohne die Sperre für reine Genitiv-Singular-Lesarten. Paket 17: Für bekannte Komposita (ergaenzung.rs) ist der
/// Genitiv auf -s/-es („des Gastlandes“, „des Deutschkurses“) eine echte Form des Lemmas und keine Namensform.
pub fn lesarten_raw(dict: &Cfsa2, wort: &str) -> Vec<(String, String)> {
    // Nachrunde P13: bekannte Wörter (auch in anderer Groß-/Kleinschreibung) und kurze Wörter werden nie zerlegt.
    if wort.chars().count() < MIN_WORT
        || !morph::lookup(dict, &klein(wort)).is_empty()
        || !morph::lookup(dict, &gross(wort)).is_empty()
    {
        return Vec::new();
    }
    let Some(b) = zerlege(dict, wort) else {
        return Vec::new();
    };
    let (vorn, grund) = (&wort[..b], &wort[b..]);
    let mut out: Vec<(String, String)> = Vec::new();
    // Diminutive auf -chen/-lein sind Neutra („Winkelchen“); eine Zerlegung nach dem Schlussteil wäre falsch.
    {
        let k = klein(wort);
        if k.ends_with("chen") || k.ends_with("lein") {
            return out;
        }
    }
    // Ortsnamen-Grundwörter (Rheinsberg, Lichtenstein, Hohenzollerndorf): Genus und Kasus folgen dort nicht dem Grundwort.
    if ORTSNAMEN_GRUND.contains(&klein(grund).as_str()) {
        return out;
    }
    // Substantivierter Infinitiv („Wohnungssuchen“, „Autofahren“): Genus und Numerus folgen nicht dem Grundwort.
    if morph::lookup(dict, grund)
        .iter()
        .any(|a| a.tag.starts_with("VER:INF"))
    {
        return out;
    }
    for a in morph::lookup(dict, &gross(grund))
        .iter()
        .filter(|a| nomen_lesart(&a.tag))
    {
        let lemma = format!("{}{}", vorn, klein(&a.lemma));
        if !out.iter().any(|(l, t)| *l == lemma && **t == *a.tag) {
            out.push((lemma, a.tag.to_string()));
        }
    }
    // Dativ-e der Maskulina und Neutra („am Weihnachtstage“, „im Hochparterre“): Formen auf -e tragen auch die Dativ-Singular-Lesart.
    if let Some(stamm) = klein(grund).strip_suffix('e') {
        if stamm.chars().count() >= MIN_GRUND {
            for a in morph::lookup(dict, &gross(stamm)).iter().filter(|a| {
                nomen_lesart(&a.tag)
                    && (a.tag.starts_with("SUB:NOM:SIN:MAS")
                        || a.tag.starts_with("SUB:NOM:SIN:NEU"))
            }) {
                let gen = a.tag.rsplit(':').next().unwrap_or("MAS");
                let lemma = format!("{}{}", vorn, klein(&a.lemma));
                let tag = format!("SUB:DAT:SIN:{gen}");
                if !out.iter().any(|(l, t)| *l == lemma && *t == tag) {
                    out.push((lemma, tag));
                }
            }
        }
    }
    out
}

/// Synthese für ein aus lesarten() gebildetes Lemma: Formen des Grundworts mit dem Bestimmungswort davor.
pub fn formen(dict: &Cfsa2, synth: &Cfsa2, lemma: &str, tag: &str) -> Vec<String> {
    if !morph::lookup(dict, lemma).is_empty() {
        return Vec::new();
    }
    let Some(b) = zerlege(dict, lemma) else {
        return Vec::new();
    };
    let (vorn, grund) = (&lemma[..b], &lemma[b..]);
    let mut out: Vec<String> = Vec::new();
    for f in morph::forms(synth, &gross(grund), tag) {
        let neu = format!("{}{}", vorn, klein(&f));
        if !out.contains(&neu) {
            out.push(neu);
        }
    }
    out
}

/// Grundwörter von Ortsnamen: Zusammensetzungen damit sind meist Namen mit freiem Genus (Rheinsberg, Lichtenstein).
const ORTSNAMEN_GRUND: &[&str] = &[
    "berg", "burg", "stein", "dorf", "hausen", "heim", "feld", "tal", "bach", "brunn", "gau",
    "furt", "bruck", "ow", "itz",
];
