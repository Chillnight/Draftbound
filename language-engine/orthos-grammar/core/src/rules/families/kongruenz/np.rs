// W7-GrammatikEngine: Familie KONGRUENZ, Hilfen (Owner M2-D3), vorbehaltlich C0.
// Merkmalstripel (Kasus, Numerus, Genus) aus den Analysen, Nominalphrasensuche [Begleiter] [Adjektiv]* [Nomen] und
// Ersatzbildung über Lexicon::synthesize. Nur Views: Wd aus words::analyze, Lexicon::synthesize. Keine Tokenisierung,
// kein Wörterbuchzugriff außerhalb von Lexicon. Offene Merkmale (ALG, fehlendes Genus/Numerus) werden ausgeschrieben,
// damit die Schnittmenge nur Kombinationen enthält, die mit einer Lesart verträglich sind.
use crate::contract::{Lexicon, Region};
use crate::rules::words::{An, Wd};

/// Kasus, Numerus, Genus der Tags (Reihenfolge wie im Quelltext der Tabellen; GEN nach DAT).
pub const KASUS: [&str; 4] = ["NOM", "AKK", "DAT", "GEN"];
pub const NUMERUS: [&str; 2] = ["SIN", "PLU"];
pub const GENUS: [&str; 3] = ["MAS", "FEM", "NEU"];

/// Ein konkretes Merkmalstripel (Kasus, Numerus, Genus).
pub type Merkmal = (&'static str, &'static str, &'static str);

/// Klasse der Adjektivflexion nach einem Begleiter: schwach (bestimmter Artikel, Demonstrativpronomen) oder
/// gemischt (unbestimmter Artikel, Possessivpronomen, „kein“). Quelle: Q-G02 DEUGRA S. 24.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Klasse {
    Schwach,
    Gemischt,
    /// Starke Endung nach unflektierten Pluralbegleitern (viele, einige, wenige, mehrere; M3-D9).
    Stark,
}

/// Feste Liste der Verben mit Dativobjekt, nur zur Reihenfolge der Vorschläge (Normbezug je Eintrag).
/// `geben`: Q-G02 DEUGRA S. 43 („geben OD OA“). `helfen`: Q-G02 DEUGRA S. 44 („helfen OD“).
pub const DATIV_VERBEN: [(&str, &str); 2] = [
    ("geben", "DEUGRA S. 43 (geben OD OA)"),
    ("helfen", "DEUGRA S. 44 (helfen OD)"),
];

fn statisch(liste: &[&'static str], s: &str) -> Option<&'static str> {
    // M5-A6: Gleichheit wie `==` (gleiche Länge, gleiche Bytes), jedoch ohne Speicherfunktionsaufruf je Vergleich.
    let sb = s.as_bytes();
    liste
        .iter()
        .copied()
        .find(|x| x.len() == sb.len() && x.as_bytes().iter().zip(sb).all(|(a, b)| a == b))
}

/// Kasus eines Tags (Position 2 bei ART/PRO, Position 1 bei SUB/ADJ/EIG), sonst None.
/// Komplexität O(1) je Tag (höchstens drei Teile geprüft).
pub fn kasus_from(tag: &str) -> Option<&'static str> {
    // M5-A4: ohne Allokation; dieselben ersten drei Teile des Tags wie zuvor.
    tag.split(':').take(3).find_map(|p| statisch(&KASUS, p))
}

/// Konkrete Merkmalstripel eines Tags mit Kasus. Fehlende oder ALG-Merkmale werden ausgeschrieben (offen = alle Werte).
/// Komplexität O(Teile des Tags * 24); leer, wenn kein Kasus im Tag steht.
pub fn tag_features(tag: &str) -> Vec<Merkmal> {
    let parts: Vec<&str> = tag.split(':').collect();
    let Some(k) = parts
        .iter()
        .take(3)
        .position(|p| statisch(&KASUS, p).is_some())
    else {
        return Vec::new();
    };
    let Some(kasus) = statisch(&KASUS, parts[k]) else {
        return Vec::new();
    };
    let numerus: Vec<&'static str> = match parts.get(k + 1).and_then(|n| statisch(&NUMERUS, n)) {
        Some(n) => vec![n],
        None => NUMERUS.to_vec(),
    };
    let genus: Vec<&'static str> = match parts.get(k + 2).and_then(|g| statisch(&GENUS, g)) {
        Some(g) => vec![g],
        None => GENUS.to_vec(),
    };
    let mut out = Vec::with_capacity(numerus.len() * genus.len());
    for n in &numerus {
        for g in &genus {
            out.push((kasus, *n, *g));
        }
    }
    out
}

/// Numerus eines Kasustags (Position nach dem Kasus), sonst None.
pub fn numerus_from(tag: &str) -> Option<&'static str> {
    let teile: Vec<&str> = tag.split(':').collect();
    let k = teile
        .iter()
        .take(3)
        .position(|p| statisch(&KASUS, p).is_some())?;
    teile.get(k + 1).and_then(|n| statisch(&NUMERUS, n))
}

/// Tag mit neuem Kasus, Numerus und (optional) Genus; Zusatzmerkmale wie `:BEG` oder `:SFT` bleiben erhalten.
/// None, wenn der Tag keinen Kasus mit folgendem Numerus und Genus hat.
pub fn tag_with(tag: &str, kasus: &str, numerus: &str, genus: Option<&str>) -> Option<String> {
    let mut teile: Vec<String> = tag.split(':').map(|s| s.to_string()).collect();
    let k = teile
        .iter()
        .take(3)
        .position(|p| statisch(&KASUS, p).is_some())?;
    if teile.len() < k + 3 {
        return None;
    }
    teile[k] = kasus.to_string();
    teile[k + 1] = numerus.to_string();
    if let Some(g) = genus {
        teile[k + 2] = g.to_string();
    }
    Some(teile.join(":"))
}

/// Begleiterlesart: nur Artikel (ART). Demonstrativ-, Possessiv- und Indefinitpronomen sind im Messlauf die Hauptquelle
/// von Fehlalarmen (relatives „dessen“, „deren“, Personalpronomen „ihr“, „seiner“), daher in dieser Fassung ausgenommen.
pub fn begleiter_tag(tag: &str) -> bool {
    tag.starts_with("ART:")
}

/// Begleiter für das Subjekt in 0003 (K4): Artikel und Possessivpronomen (z. B. „Mein Onkel“). Für 0001 und 0002 nicht
/// verwendet, dort bleiben Possessiva ausgeschlossen.
pub fn begleiter_or_possessiv(tag: &str) -> bool {
    begleiter_tag(tag) || tag.starts_with("PRO:POS:")
}

/// Nomenlesart (Gattungsname).
pub fn nomen_tag(tag: &str) -> bool {
    tag.starts_with("SUB:")
}

/// Eigennamenlesart (nur ergänzend, nie allein ausreichend für einen Befund).
pub fn eigen_tag(tag: &str) -> bool {
    tag.starts_with("EIG:")
}

/// Attributives Adjektiv mit Kasus (ADJ-Lesart).
pub fn adjektiv_tag(tag: &str) -> bool {
    tag.starts_with("ADJ:")
}

/// Klasse eines Begleiters aus dem Tag: bestimmter Artikel schwach, unbestimmter Artikel gemischt.
/// Andere Lesarten ergeben None und sperren die Regel. Das Lemma bleibt ohne Bedeutung (kein Sonderfall „kein“ mehr).
pub fn begleiter_class(tag: &str) -> Option<Klasse> {
    if tag.starts_with("ART:DEF:") {
        Some(Klasse::Schwach)
    } else if tag.starts_with("ART:IND:") {
        Some(Klasse::Gemischt)
    } else {
        None
    }
}

/// Begleiterlesart der Erweiterung M3-D9: Possessiv-, Indefinit-, Demonstrativ- und Interrogativpronomen mit Begleiter-
/// Suffix (BEG bzw. B/S). Stellvertretende Lesarten (STV) und Personalpronomen zählen nicht. Komplexität O(Teile des Tags).
pub fn begleiter_new(tag: &str) -> bool {
    // M5-A4: ohne Allokation. Erster und zweiter Teil wie zuvor; Zusatzmerkmale ab dem sechsten Teil. Ein Pronomen beginnt
    // immer mit „PRO:“; ohne dieses Präfix ist das Ergebnis false.
    if !tag.starts_with("PRO:") {
        return false;
    }
    let mut teile = tag.split(':');
    let erstes = teile.next();
    let second = teile.next();
    let pronomen = erstes == Some("PRO") && matches!(second, Some("POS" | "IND" | "DEM" | "RIN"));
    pronomen && tag.split(':').skip(5).any(|s| s == "BEG" || s == "B/S")
}

/// Artikel oder Begleiterlesart der Erweiterung (M3-D9). Komplexität O(Teile des Tags).
pub fn begleiter_with_new(tag: &str) -> bool {
    begleiter_tag(tag) || begleiter_new(tag)
}

/// Klasse der Adjektivflexion nach einer Begleiterlesart (M3-D9). Artikel wie bisher. Pronomen lemmagesteuert:
/// Possessiva und „kein“ gemischt (ein-Wörter); „jed“, „manch“, „jeglich“, „all“, „dies“, „jen“, „welch“ schwach (der-Wörter);
/// „viel“, „einig“, „wenig“, „mehrer“ stark (unflektierte Pluralbegleiter). Andere Lemmata: None (sperrt die Regel).
pub fn class_begleiter(an: &An) -> Option<Klasse> {
    if begleiter_tag(&an.tag) {
        return begleiter_class(&an.tag);
    }
    if !begleiter_new(&an.tag) {
        return None;
    }
    match (an.tag.split(':').nth(1), &*an.lemma) {
        (Some("POS"), _) => Some(Klasse::Gemischt),
        (Some("IND"), "kein") => Some(Klasse::Gemischt),
        (Some("IND"), "jed" | "manch" | "jeglich" | "all") => Some(Klasse::Schwach),
        (Some("IND"), lemma) if plural_quantity(lemma) => Some(Klasse::Stark),
        // Paket 13 (Ziel B): flektierte Demonstrativa „diese/dieser/dieses/diesem/diesen“, „jene…“ sind der-Wörter (schwach). Die
        // unflektierten Formen „dies“ und „jen“ (archaisch, Pronomen) sperrt phrase_pruefen über die Oberfläche.
        (Some("DEM"), "dies" | "jen") => Some(Klasse::Schwach),
        // Demonstrativa „dies“, „jen“ und Interrogativa „welch“ bleiben ohne Klasse (M3-D9, offen): archaische Formen
        // („dies patriotische Sitte“) und Pronomenlesarten sind ohne Historik nicht von Begleitern zu trennen.
        _ => None,
    }
}

/// The plural quantity words (dictionary lemmas, closed class): the adjective behind them takes the strong form („mehrere alte Bücher“).
/// F12: the values of the case rules read the class too (kasus/np.rs, declension), there with „etlich“ as well. Here „etlich“ stays outside:
/// the dictionary has no singular of it, so „etlicher alter Wein“ would count as an error.
pub fn plural_quantity(lemma: &str) -> bool {
    matches!(lemma, "viel" | "einig" | "wenig" | "mehrer")
}

/// Pluralbegleiter ohne eigene Endung (M3-D9): „all“ (alle), „viel“ (viele), „einig“ (einige), „wenig“, „mehrer“. Für sie gibt
/// es keine Numerusmeldung gegen das Nomen (einige Zeit, alle Welt); geprüft wird nur die Adjektivflexion bei Pluralnomen.
pub fn pluralquantor(an: &An) -> bool {
    begleiter_new(&an.tag) && (&*an.lemma == "all" || plural_quantity(&an.lemma))
}

/// Nomen, dessen Nomenlesarten allein Infinitivableitungen sind (Merkmal INF, z. B. „Topfen“, „Meinen“): die Lexik trägt
/// dort kein belastbares Genus (M3-D9, Topfen-Fall). Solche Nomen erzeugen keine Genus- oder Kasusmeldung.
pub fn nomen_only_infinitiv(w: &Wd, lex: &dyn Lexicon, region: Region) -> bool {
    let nomen: Vec<&An> = w.an.iter().filter(|a| nomen_tag(&a.tag)).collect();
    if nomen.is_empty() {
        return false;
    }
    if nomen.iter().all(|a| a.tag.ends_with(":INF")) {
        return true;
    }
    // Die kleingeschriebene Form ist auch ein Infinitiv (Verbableitung wie „Auslugen“, „Röhren“, „Kollern“): Genus und
    // Numerus der Lexik sind dort nicht belastbar (HEURISTISCH, nur unterdrückend).
    lex.analyze(&w.lower(), false, region)
        .candidates
        .iter()
        .any(|c| c.tag.starts_with("VER:INF"))
}

/// Paradigmaprobe (M3-D9): eine Lesart mit konkretem Genus gilt nur, wenn die Synthese ihres Lemmas und ihres Tags genau die
/// Oberflächenform ergibt. Archaische oder falsch markierte Lesarten (dies, jeden Standes, seines Liebling) fallen weg.
/// Tags ohne konkretes Genus (ALG, NOG) werden nicht geprüft. Komplexität O(Synthese).
pub fn lesart_valid(lex: &dyn Lexicon, form: &str, a: &An) -> bool {
    if !a
        .tag
        .split(':')
        .any(|t| t == "MAS" || t == "FEM" || t == "NEU")
    {
        return true;
    }
    // M5-A4: Kleinschreibvergleich ohne Allokation für reines ASCII (dort ist to_lowercase() = ASCII-Kleinschreibung).
    lex.synthesize(&a.lemma, &a.tag)
        .iter()
        .any(|f| equal_klein(f, form))
}

/// `a.to_lowercase() == b.to_lowercase()`, für reines ASCII ohne Allokation (M5-A4).
pub fn equal_klein(a: &str, b: &str) -> bool {
    if a.is_ascii() && b.is_ascii() {
        a.eq_ignore_ascii_case(b)
    } else if a.contains('Σ') || b.contains('Σ') {
        // Großes Sigma wird von str::to_lowercase je nach Wortende zu ς oder σ: hier bleibt es beim Vergleich der Strings.
        a.to_lowercase() == b.to_lowercase()
    } else {
        // M5-A6: Ohne Σ ist str::to_lowercase die Folge der Kleinschreibung je Zeichen; der Vergleich braucht dann keinen Puffer.
        a.chars()
            .flat_map(char::to_lowercase)
            .eq(b.chars().flat_map(char::to_lowercase))
    }
}

/// Diminutiv auf „-lein“ (Fräulein) ohne Pluralbelegung im Lexikon: die Pluralformen fehlen, daher keine Numerus- oder
/// Kasusprüfung gegen dieses Nomen (HEURISTISCH, nur unterdrückend). Komplexität O(Lesarten).
pub fn diminutiv_ohne_plural(w: &Wd) -> bool {
    let sub: Vec<&An> = w.an.iter().filter(|a| nomen_tag(&a.tag)).collect();
    w.lower().ends_with("lein") && !sub.is_empty() && !sub.iter().any(|a| a.tag.contains(":PLU:"))
}

/// Präpositionen mit festem Kasus (M3-D9): die Liste von KASUS-0003 (families/kasus/listen.rs: PRAEP_DATIV, PRAEP_AKKUSATIV,
/// PRAEP_GENITIV), Normbezug Q-G02 DEUGRA S. 68, ohne „gegenüber“ (dort oft nachgestellt, „der Tante gegenüber“). Die
/// Liste wurde in dieses Modul übernommen, nicht geändert.
pub const PRAEP_FEST: [(&str, &str); 15] = [
    ("aus", "DAT"),
    ("bei", "DAT"),
    ("mit", "DAT"),
    ("nach", "DAT"),
    ("seit", "DAT"),
    ("von", "DAT"),
    ("zu", "DAT"),
    ("bis", "AKK"),
    ("durch", "AKK"),
    ("für", "AKK"),
    ("gegen", "AKK"),
    ("ohne", "AKK"),
    ("um", "AKK"),
    ("innerhalb", "GEN"),
    ("während", "GEN"),
];

/// M5-A6: Vorfilter für ASCII-Wörter. Ein Eintrag von PRAEP_FEST kann nur treffen, wenn Länge und Anfangsbuchstabe (ohne
/// Groß- und Kleinschreibung) übereinstimmen. Die ASCII-Einträge sind aus, bei, bis, durch, gegen, innerhalb, mit, nach,
/// ohne, seit, um, von, zu; alle anderen Wörter ergeben None wie bisher (ohne Analysenprüfung).
fn praep_moeglich_ascii(b: &[u8]) -> bool {
    let Some(&c) = b.first() else { return false };
    matches!(
        (b.len(), c.to_ascii_lowercase()),
        (2, b'z' | b'u')
            | (3, b'a' | b'b' | b'm' | b'v')
            | (4, b'n' | b's' | b'o')
            | (5, b'd' | b'g')
            | (9, b'i')
    )
}

/// Festgelegter Kasus einer Präposition aus PRAEP_FEST (M3-D9): alle Lesarten sind Präposition (PRP) mit genau diesem
/// Kasus, Verbzusatzlesarten (ZUS) sind unschädlich. Konjunktions-, Adverb- und Mehrkasuslesarten sperren (None).
/// Komplexität O(Lesarten * Liste).
pub fn praep_kasus(w: &Wd) -> Option<&'static str> {
    // M5-A6: Billiger Vorfilter für ASCII-Wörter (siehe praep_moeglich_ascii).
    if w.text.is_ascii() && !praep_moeglich_ascii(w.text.as_bytes()) {
        return None;
    }
    // M5-A4: Vorfilter ohne Kleinschreibung. Ein Ergebnis braucht mindestens eine PRP-Lesart (siehe unten: praep wird nur dort
    // gesetzt); ohne sie ist das Ergebnis None.
    if !w.an.iter().any(|a| a.tag.starts_with("PRP:")) {
        return None;
    }
    // M5-A4: Für reines ASCII ohne Kleinschreibung-Allokation; die Liste ist klein geschrieben, daher gleich.
    let kasus = if w.text.is_ascii() {
        PRAEP_FEST
            .iter()
            .find(|(p, _)| p.eq_ignore_ascii_case(w.text))?
            .1
    } else {
        let klein = w.lower();
        PRAEP_FEST.iter().find(|(p, _)| *p == &*klein)?.1
    };
    let mut praep = false;
    for a in &w.an {
        if a.tag.starts_with("ZUS") {
            continue;
        }
        if !(a.tag.starts_with("PRP:") && a.tag.rsplit(':').next() == Some(kasus)) {
            return None;
        }
        praep = true;
    }
    if praep {
        Some(kasus)
    } else {
        None
    }
}

/// Stammfilter für Synthesen eines Pronomens (M3-D9): die Synthese eines Lemmas liefert bei „mein“ auch „dein“, „sein“,
/// „Ihr“. Zulässig ist nur eine kleingeschriebene Form mit dem gemeinsamen Anfang aus Eingabe und Lemma (mindestens zwei
/// Zeichen). Formen mit großem Anfang (Höflichkeitsformen „Ihr“) sind ausgeschlossen. Komplexität O(Zeichen).
pub fn stem_fits(input: &str, lemma: &str, form: &str) -> bool {
    let e: Vec<char> = input.to_lowercase().chars().collect();
    let l: Vec<char> = lemma.to_lowercase().chars().collect();
    let stem = e.iter().zip(l.iter()).take_while(|(a, b)| a == b).count();
    // Paket 16 (Ziel B): Bei großgeschriebener Eingabe („Ihrem Anzeige“, Höflichkeitsform; Satzanfang) ist auch die großgeschriebene Form
    // des Lemmas „Ihr“ ein Vorschlag; sie muss denselben Stamm tragen.
    let form_gross = form.chars().next().is_none_or(char::is_uppercase);
    let input_gross = input.chars().next().is_some_and(char::is_uppercase);
    if stem < 2 || (form_gross && !input_gross) {
        return false;
    }
    let stem_text: String = e.iter().take(stem).collect();
    form.to_lowercase().starts_with(&stem_text)
}

/// P6a (Beurteilung KASUS-0009, KONGRUENZ-0001): Relativsatz nach Komma mit Präposition („…, in der Kinder lauter spielen“,
/// „…, an dem Glocken läuteten“). Vor dem Begleiter `det` steht eine Präposition, davor ein Komma; der Begleiter ist dann das
/// Relativpronomen, und das Nomen danach ist das Subjekt des Teilsatzes. Bedingung: Relativform des Begleiters und ein Verb im
/// Teilsatz ohne Komma zwischen Begleiter und Verb. Die Präposition bindet dann nicht die folgende Nominalgruppe.
pub fn relativ_praep_teilsatz(text: &str, w: &[Wd], det: usize) -> bool {
    relativ_praep_satz(text, w, det, &[])
}

/// P9 (Beleg 133, KASUS-0009): wie relativ_praep_teilsatz, das Verb darf aber auch im folgenden Teilsatz stehen (`rest` sind die
/// Wörter nach dem Teilsatz). Ein Aufzählungskomma im Subjekt („…, in der kleine Kinder, Hunde und Katzen wohnen“)
/// beendet den Teilsatz, nicht den Relativsatz.
pub fn relativ_praep_satz(text: &str, w: &[Wd], det: usize, rest: &[Wd]) -> bool {
    const PRAEP: &[&str] = &[
        "an", "auf", "aus", "bei", "in", "mit", "nach", "von", "vor", "zu", "zwischen", "unter",
        "über", "durch", "hinter", "neben", "gegen", "für", "um", "seit", "bis",
    ];
    const REL: &[&str] = &["der", "die", "das", "dem", "den", "denen", "deren"];
    if det == 0 || det >= w.len() {
        return false;
    }
    let (Some(praep), Some(beg)) = (w.get(det - 1), w.get(det)) else {
        return false;
    };
    let (p, b) = (praep.lower(), beg.lower());
    if !PRAEP.contains(&p.as_ref()) || !REL.contains(&b.as_ref()) {
        return false;
    }
    if !text
        .get(..praep.start as usize)
        .unwrap_or("")
        .trim_end()
        .ends_with(',')
    {
        return false;
    }
    // Bis zum Verb höchstens wenige Wörter, keine unterordnende Konjunktion (sie leitet einen eigenen Teilsatz ein); Kommas sind
    // erlaubt, wenn das Subjekt eine Aufzählung ist („…, in der kleine Kinder, Hunde und Katzen wohnen“).
    for x in w[det + 1..].iter().chain(rest.iter()).take(12) {
        if x.an.iter().any(|a| a.tag.starts_with("KON:SUB"))
            || matches!(
                x.lower().as_ref(),
                "dass" | "weil" | "wenn" | "ob" | "obwohl" | "während" | "bevor" | "nachdem"
            )
        {
            return false;
        }
        if x.an.iter().any(|a| a.tag.starts_with("VER")) {
            return true;
        }
    }
    false
}

/// Steht vor dem Index `s` bereits ein Begleiter (Artikel, Demonstrativ-, Possessiv- oder Indefinitpronomen) oder ein
/// attributives Adjektiv, beginnt bei `s` keine eigene Phrase („das eine Pferd“, „diesem einen Worte“). Komplexität O(1).
pub fn nominal_before(w: &[Wd], s: usize) -> bool {
    s > 0
        && w.get(s - 1).is_some_and(|x| {
            x.an.iter().any(|a| {
                // Paket 16 (Ziel B): stellvertretende Indefinitpronomen (Tag …:STV, z. B. „man“, „jemand“) sind kein Begleiter vor der Phrase.
                begleiter_tag(&a.tag)
                    || a.tag.starts_with("PRO:DEM:")
                    || a.tag.starts_with("PRO:POS:")
                    || (a.tag.starts_with("PRO:IND:") && !a.tag.ends_with(":STV"))
                    || (adjektiv_tag(&a.tag) && a.tag.contains(":GRU:"))
            })
        })
}

/// Nicht-Adjektiv-Wörter innerhalb einer Phrase sperren die Phrase: jedes Wort muss ausschließlich attributive ADJ-Lesarten
/// mit Grundstufe und Kasus haben.
/// QG3 (C3): Adjektiv auf -en mit Verb-Homograph („klaren“, „hellen“: Infinitiv oder Plural von klären, hellen). Mindestens eine
/// flektierte Grundstufenlesart, alle übrigen Lesarten sind Verblesarten. Nach einer Präposition und vor einem Nomen ist die Verblesart
/// ausgeschlossen; die Prüfung gilt deshalb nur dort (praep_finding).
pub fn attributiv_with_verb_homograph(w: &Wd) -> bool {
    w.text.ends_with("en")
        && w.an
            .iter()
            .any(|a| adjektiv_tag(&a.tag) && a.tag.contains(":GRU:"))
        && w.an.iter().all(|a| {
            (adjektiv_tag(&a.tag) && a.tag.contains(":GRU:"))
                || (a.tag.starts_with("VER:") && !a.tag.starts_with("VER:PA"))
        })
}

pub fn pure_attributiv(w: &Wd) -> bool {
    // Paket 16 (Ziel B): Ordnungszahlen und Adjektive auf -e („erste“, „dritte“, „müde“) führen neben den flektierten Lesarten die
    // prädikative Grundform (Tag ADJ:PRD:GRU); sie gilt nicht als Gegenbeleg, solange das Wort mindestens eine flektierte
    // Grundstufenlesart hat. Ein Wort nur mit der Grundform („klein“) bleibt ausgeschlossen.
    let inflected =
        w.an.iter()
            .any(|a| adjektiv_tag(&a.tag) && a.tag.contains(":GRU:"));
    !w.an.is_empty()
        && w.an.iter().all(|a| {
            adjektiv_tag(&a.tag)
                && (a.tag.contains(":GRU:") || (inflected && &*a.tag == "ADJ:PRD:GRU"))
        })
}

/// Ergebnis `!merkmale(an, filter).is_empty()` ohne Bildung der Merkmalsliste (M5-A4). Ein Tripel entsteht genau dann,
/// wenn eine gefilterte Lesart einen Kasus trägt (tag_merkmale leer ⇔ kasus_von None). Komplexität O(Analysen).
pub fn has_feature(an: &[An], filter: impl Fn(&str) -> bool) -> bool {
    // M5-A6: Filter als Typparameter (ohne Funktionszeiger je Analyse); Ergebnis unverändert.
    an.iter()
        .any(|a| filter(&a.tag) && kasus_from(&a.tag).is_some())
}

/// Merkmalsform einer Lesart: Kasus, Numerus und Genus; Numerus und Genus sind None, wenn sie offen sind (wie in
/// tag_merkmale). Die Tripelmenge von tag_merkmale ist das Produkt der offenen Mengen dieser Form (M5-A4).
pub type Form = (&'static str, Option<&'static str>, Option<&'static str>);

/// Merkmalsform eines Tags ohne Merkmalsliste (M5-A4). None, wenn kein Kasus unter den ersten drei Teilen steht. Gleiche Teile
/// wie tag_merkmale.
pub fn feature_form(tag: &str) -> Option<Form> {
    let mut teile = tag.split(':');
    let p: [Option<&str>; 5] = [
        teile.next(),
        teile.next(),
        teile.next(),
        teile.next(),
        teile.next(),
    ];
    let k = p[..3]
        .iter()
        .position(|x| matches!(x, Some(s) if statisch(&KASUS, s).is_some()))?;
    let kasus = p[k].and_then(|s| statisch(&KASUS, s))?;
    let numerus = p
        .get(k + 1)
        .copied()
        .flatten()
        .and_then(|n| statisch(&NUMERUS, n));
    let genus = p
        .get(k + 2)
        .copied()
        .flatten()
        .and_then(|g| statisch(&GENUS, g));
    Some((kasus, numerus, genus))
}

/// Teilen zwei Formen mindestens ein Merkmalstripel (M5-A4)? Entspricht einer nichtleeren Schnittmenge der Tripelmengen:
/// gleicher Kasus, und Numerus wie Genus widersprechen sich nicht (ein offenes Merkmal passt zu allem).
pub fn form_teilen(a: &Form, b: &Form) -> bool {
    a.0 == b.0
        && !matches!((a.1, b.1), (Some(x), Some(y)) if x != y)
        && !matches!((a.2, b.2), (Some(x), Some(y)) if x != y)
}

/// Numerus-Werte einer Form in der Reihenfolge von tag_merkmale (ohne Allokation): ein fester Wert oder alle (M5-A4).
fn numerus_list(f: &Form) -> ([&'static str; 2], usize) {
    match f.1 {
        Some(x) => ([x, x], 1),
        None => (NUMERUS, NUMERUS.len()),
    }
}

/// Genus-Werte einer Form in der Reihenfolge von tag_merkmale (ohne Allokation): ein fester Wert oder alle (M5-A4).
fn genus_list(f: &Form) -> ([&'static str; 3], usize) {
    match f.2 {
        Some(x) => ([x, x, x], 1),
        None => (GENUS, GENUS.len()),
    }
}

/// Enthält die Form das Merkmalstripel `t` (Kasus gleich; Numerus und Genus passen oder sind offen). M5-A4.
pub fn form_contains(f: &Form, t: &Merkmal) -> bool {
    f.0 == t.0 && f.1.is_none_or(|x| x == t.1) && f.2.is_none_or(|x| x == t.2)
}

/// Trifft die Form (über ihre Tripelmenge) mindestens ein Tripel der Menge? Entspricht `tag_merkmale(tag).any(in menge)`. M5-A4.
pub fn form_trifft_menge(f: &Form, set: &[Merkmal]) -> bool {
    let (nu_arr, nu_n) = numerus_list(f);
    let (ge_arr, ge_n) = genus_list(f);
    nu_arr[..nu_n].iter().any(|&nu| {
        ge_arr[..ge_n]
            .iter()
            .any(|&ge| set.contains(&(f.0, nu, ge)))
    })
}

/// Schnittmenge der Begleitertripel mit den Nomentripeln in der Reihenfolge und ohne Dubletten wie
/// `schnitt(&tripel_aus(beg), &namen)` (M5-A4). Die Nomentripel sind hier als Formen `nf` übergeben.
pub fn adjektiv_set(beg: &[&An], nf: &[Form]) -> Vec<Merkmal> {
    let mut out: Vec<Merkmal> = Vec::new();
    for b in beg {
        let Some(fb) = feature_form(&b.tag) else {
            continue;
        };
        let (nu_arr, nu_n) = numerus_list(&fb);
        let (ge_arr, ge_n) = genus_list(&fb);
        for &nu in &nu_arr[..nu_n] {
            for &ge in &ge_arr[..ge_n] {
                let t: Merkmal = (fb.0, nu, ge);
                if nf.iter().any(|fr| form_contains(fr, &t)) && !out.contains(&t) {
                    out.push(t);
                }
            }
        }
    }
    out
}

/// Vereinigung der Merkmalstripel aller Lesarten, die `filter` erfüllen (Dubletten entfernt).
/// M5-A6: Die Tripel entstehen aus der Merkmalsform ohne Zwischenliste je Lesart; Reihenfolge und Ergebnis wie tag_merkmale.
/// Komplexität O(Analysen * 24 * Ergebnisgröße).
pub fn features(an: &[An], filter: impl Fn(&str) -> bool) -> Vec<Merkmal> {
    let mut out: Vec<Merkmal> = Vec::new();
    for a in an {
        if !filter(&a.tag) {
            continue;
        }
        let Some(f) = feature_form(&a.tag) else {
            continue;
        };
        let (nu_arr, nu_n) = numerus_list(&f);
        let (ge_arr, ge_n) = genus_list(&f);
        for &nu in &nu_arr[..nu_n] {
            for &ge in &ge_arr[..ge_n] {
                let m: Merkmal = (f.0, nu, ge);
                if !out.contains(&m) {
                    out.push(m);
                }
            }
        }
    }
    out
}

/// Schnittmenge zweier Merkmalsmengen in der Reihenfolge der ersten Menge.
pub fn cut(a: &[Merkmal], b: &[Merkmal]) -> Vec<Merkmal> {
    a.iter().filter(|m| b.contains(m)).copied().collect()
}

/// Nominalphrase wie np_ende, mit frei wählbarem Begleiter-Prädikat. K4 nutzt Possessiva nur für das Subjekt in 0003.
pub fn np_ende_pred(w: &[Wd], s: usize, det_ok: impl Fn(&str) -> bool) -> Option<usize> {
    let det = w.get(s)?;
    if det.declared || det.an.is_empty() || !has_feature(&det.an, det_ok) {
        return None;
    }
    let mut j = s + 1;
    while let Some(x) = w.get(j) {
        if (x.first_upper() && !x.komp) || !pure_attributiv(x) {
            break;
        }
        j += 1;
    }
    let noun = w.get(j)?;
    if !noun.first_upper()
        || noun.declared
        || (!has_feature(&noun.an, nomen_tag) && !has_feature(&noun.an, eigen_tag))
    {
        return None;
    }
    Some(j)
}

/// Paket 16 (Ziel B): Gradadverbien, die vor einem attributiven Adjektiv stehen und die Nominalphrase nicht unterbrechen
/// („ein sehr gute Idee“, „eine ganz neue Idee“). Kleingeschriebenes Wort aus der geschlossenen Liste.
const GRADADVERBIEN: &[&str] = &[
    "sehr",
    "ziemlich",
    "besonders",
    "äußerst",
    "wirklich",
    "recht",
    "total",
    "extrem",
    "unglaublich",
    "relativ",
    "überaus",
    "höchst",
    "enorm",
    "ganz",
    "richtig",
    "echt",
    "unheimlich",
    "ausgesprochen",
    "wahnsinnig",
    "so",
];

/// Paket 16 (Ziel B): Das Wort ist ein Gradadverb aus GRADADVERBIEN (kleingeschrieben, nicht deklariert).
pub fn gradadverb(w: &Wd) -> bool {
    !w.first_upper() && !w.declared && GRADADVERBIEN.contains(&w.lower().as_ref())
}

/// Wie np_ende_pred, mit Gradadverbien vor einem Adjektiv (Paket 16). Ein Gradadverb zählt nur, wenn danach ein attributives Adjektiv
/// folgt; sonst endet die Suche wie in np_ende_pred.
pub fn np_ende_grad(w: &[Wd], s: usize, det_ok: impl Fn(&str) -> bool) -> Option<usize> {
    let det = w.get(s)?;
    if det.declared || det.an.is_empty() || !has_feature(&det.an, det_ok) {
        return None;
    }
    let mut j = s + 1;
    while let Some(x) = w.get(j) {
        // Paket 17: ein in der Kleinschreibsicht als Adjektiv gelesenes Wort (komp-Marke) gehört zur Phrase.
        if x.first_upper() && !x.komp {
            break;
        }
        if gradadverb(x)
            && w.get(j + 1)
                .is_some_and(|y| !y.first_upper() && pure_attributiv(y))
        {
            j += 1;
            continue;
        }
        if !pure_attributiv(x) {
            break;
        }
        j += 1;
    }
    let noun = w.get(j)?;
    if !noun.first_upper()
        || noun.declared
        || (!has_feature(&noun.an, nomen_tag) && !has_feature(&noun.an, eigen_tag))
    {
        return None;
    }
    Some(j)
}

/// Originaltext einer Phrase von Index `s` bis `n` (einschließlich). Ersetzt optional ein Wort durch `neu`.
/// Trennzeichen zwischen den Wörtern bleiben aus dem Quelltext erhalten. Komplexität O(Länge der Phrase).
pub fn phrase_text(
    text: &str,
    w: &[Wd],
    s: usize,
    n: usize,
    replacement: Option<(usize, &str)>,
) -> Option<String> {
    let mut out = String::new();
    let mut pos = w.get(s)?.start as usize;
    for idx in s..=n {
        let x = w.get(idx)?;
        out.push_str(text.get(pos..x.start as usize)?);
        match replacement {
            Some((i, neu)) if i == idx => out.push_str(neu),
            _ => out.push_str(x.text),
        }
        pos = x.end as usize;
    }
    Some(out)
}

/// Phrase von `s` bis `n` mit mehreren ersetzten Wörtern (Index, neue Form); die Trennzeichen stammen aus dem Quelltext.
/// Komplexität O(Länge der Phrase).
pub fn phrase_ersetzt(
    text: &str,
    w: &[Wd],
    s: usize,
    n: usize,
    ersatz: &[(usize, String)],
) -> Option<String> {
    let mut out = String::new();
    let mut pos = w.get(s)?.start as usize;
    for idx in s..=n {
        let x = w.get(idx)?;
        out.push_str(text.get(pos..x.start as usize)?);
        match ersatz.iter().find(|(i, _)| *i == idx) {
            Some((_, neu)) => out.push_str(neu),
            None => out.push_str(x.text),
        }
        pos = x.end as usize;
    }
    Some(out)
}

/// Genus eines Nomentags (Merkmal nach Kasus und Numerus), nur wenn konkret (MAS, FEM, NEU); sonst None.
pub fn genus_from(tag: &str) -> Option<&'static str> {
    let teile: Vec<&str> = tag.split(':').collect();
    let k = teile
        .iter()
        .take(3)
        .position(|p| statisch(&KASUS, p).is_some())?;
    teile.get(k + 2).and_then(|g| statisch(&GENUS, g))
}

/// Endungen, die ein Artikel für ein substantiviertes Adjektiv verlangt (M3-D9b): „e“ oder „en“. Schwach (bestimmter Artikel):
/// NOM SIN und AKK SIN FEM/NEU auf „e“, sonst auf „en“ (AKK SIN MAS, DAT und GEN SIN, alle Plurale). Gemischt (unbestimmter
/// Artikel): NOM und AKK SIN FEM auf „e“, AKK SIN MAS, DAT und GEN SIN und alle Plurale auf „en“. Formen auf „er“ und „es“
/// werden nicht erfasst. Liefert die Endungen aller Artikellesarten; das Genus geht nur bei AKK SIN ein. Andere Begleiter
/// (Possessiv-, Indefinit- und Demonstrativpronomen) liefern nichts. Komplexität O(Lesarten * 24).
pub fn artikel_endings(an: &[An]) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    for a in an
        .iter()
        .filter(|a| a.tag.starts_with("ART:DEF:") || a.tag.starts_with("ART:IND:"))
    {
        let schwach = a.tag.starts_with("ART:DEF:");
        for (k, n, g) in tag_features(&a.tag) {
            let ending = if schwach {
                if (k == "NOM" && n == "SIN") || (k == "AKK" && n == "SIN" && g != "MAS") {
                    Some("e")
                } else {
                    Some("en")
                }
            } else {
                match (k, n, g) {
                    ("NOM" | "AKK", "SIN", "FEM") => Some("e"),
                    (_, "PLU", _) | ("AKK", "SIN", "MAS") | ("DAT" | "GEN", _, _) => Some("en"),
                    _ => None,
                }
            };
            if let Some(e) = ending {
                if !out.contains(&e) {
                    out.push(e);
                }
            }
        }
    }
    out
}

/// Endung eines Nomens für den Vergleich mit artikel_endungen (M3-D9b): „en“, „e“ oder None bei anderen Endungen.
/// Komplexität O(Zeichen).
pub fn ending_e_en(text: &str) -> Option<&'static str> {
    let klein = text.to_lowercase();
    if klein.ends_with("en") {
        Some("en")
    } else if klein.ends_with('e') {
        Some("e")
    } else {
        None
    }
}

/// The degree of an adjective reading („GRU“, „KOM“, „SUP“); a reading without one is read as the positive. F12: a replacement keeps the
/// degree of the word („einem kleineren Dorf“).
pub fn degree(tag: &str) -> &'static str {
    tag.split(':')
        .find_map(|part| statisch(&["GRU", "KOM", "SUP"], part))
        .unwrap_or("GRU")
}

/// Form eines Adjektivs für das Ziel-Merkmal und die Endung (DEF schwach, IND gemischt). Geprüft werden die attributiven
/// ADJ-Lesarten und ihre Lemmata, jede in ihrer Steigerungsstufe; die erste nicht leere Synthese gilt. Komplexität O(Lesarten * Synthese).
pub fn adjektiv_target(
    lex: &dyn Lexicon,
    an: &[An],
    target: Merkmal,
    endung: &str,
) -> Option<String> {
    for a in an
        .iter()
        .filter(|a| adjektiv_tag(&a.tag) && kasus_from(&a.tag).is_some())
    {
        let tag = format!(
            "ADJ:{}:{}:{}:{}:{}",
            target.0,
            target.1,
            target.2,
            degree(&a.tag),
            endung
        );
        if let Some(form) = forms(lex, &a.lemma, &tag).into_iter().next() {
            return Some(form);
        }
    }
    None
}

/// Oberflächenformen zu Lemma und Tag aus Lexicon::synthesize, ohne Dubletten (Kopie der Reihenfolge).
pub fn forms(lex: &dyn Lexicon, lemma: &str, tag: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for f in lex.synthesize(lemma, tag) {
        if !out.contains(&f) {
            out.push(f);
        }
    }
    out
}

/// Position der Suffixe nach „VER:INF“ (z. B. „:NON“ oder „:SFT“), leer bei nacktem Tag.
pub fn inf_suffix(tag: &str) -> &str {
    tag.strip_prefix("VER:INF").unwrap_or("")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tag_merkmale_erkennt_kasus_und_offene_merkmale() {
        assert_eq!(tag_features("SUB:NOM:SIN:MAS"), vec![("NOM", "SIN", "MAS")]);
        assert_eq!(
            tag_features("ART:DEF:DAT:PLU:FEM"),
            vec![("DAT", "PLU", "FEM")]
        );
        assert_eq!(tag_features("PRO:DEM:AKK:PLU:ALG").len(), 3);
        assert_eq!(
            tag_features("PRO:POS:NOM:SIN:MAS:BEG"),
            vec![("NOM", "SIN", "MAS")]
        );
        assert!(
            tag_features("VER:3:SIN:PRÄ:SFT").is_empty(),
            "Verbtags ohne Kasus"
        );
    }

    #[test]
    fn tag_mit_ersetzt_nur_kasus_numerus_genus() {
        assert_eq!(
            tag_with("ART:DEF:AKK:SIN:FEM", "DAT", "SIN", Some("FEM")).as_deref(),
            Some("ART:DEF:DAT:SIN:FEM")
        );
        assert_eq!(
            tag_with("SUB:DAT:SIN:FEM", "DAT", "PLU", None).as_deref(),
            Some("SUB:DAT:PLU:FEM")
        );
        assert_eq!(
            tag_with("PRO:DEM:AKK:SIN:MAS:B/S", "AKK", "SIN", Some("FEM")).as_deref(),
            Some("PRO:DEM:AKK:SIN:FEM:B/S")
        );
        assert!(tag_with("VER:3:SIN:PRÄ", "AKK", "SIN", None).is_none());
    }

    #[test]
    fn klasse_folgt_der_begleiterart() {
        assert_eq!(
            begleiter_class("ART:DEF:NOM:SIN:FEM"),
            Some(Klasse::Schwach)
        );
        assert_eq!(
            begleiter_class("ART:IND:NOM:SIN:MAS"),
            Some(Klasse::Gemischt)
        );
        assert_eq!(
            begleiter_class("PRO:DEM:NOM:SIN:MAS:B/S"),
            None,
            "Demonstrativpronomen ausgenommen"
        );
        assert_eq!(
            begleiter_class("PRO:POS:NOM:SIN:MAS:BEG"),
            None,
            "Possessivpronomen ausgenommen"
        );
        assert!(begleiter_tag("ART:DEF:AKK:SIN:MAS") && !begleiter_tag("PRO:DEM:AKK:SIN:MAS"));
    }

    #[test]
    fn schnitt_behaelt_nur_gemeinsame_tripel() {
        let a = vec![("NOM", "SIN", "MAS"), ("AKK", "SIN", "MAS")];
        let b = vec![("NOM", "SIN", "MAS"), ("DAT", "SIN", "MAS")];
        assert_eq!(cut(&a, &b), vec![("NOM", "SIN", "MAS")]);
        assert!(cut(&a, &[("GEN", "PLU", "NEU")]).is_empty());
    }

    #[test]
    fn inf_suffix_liefert_den_rest_des_tags() {
        assert_eq!(inf_suffix("VER:INF:SFT"), ":SFT");
        assert_eq!(inf_suffix("VER:INF:NON"), ":NON");
        assert_eq!(inf_suffix("VER:INF"), "");
    }

    /// M3-D9b: Endungen je Artikellesart (schwach und gemischt) und die Endung des Nomens.
    #[test]
    fn artikel_endungen_und_endung_des_nomens() {
        let lesart = |t: &str| crate::rules::words::An {
            lemma: std::rc::Rc::from("x"),
            tag: std::rc::Rc::from(t),
        };
        assert_eq!(artikel_endings(&[lesart("ART:DEF:NOM:SIN:MAS")]), vec!["e"]);
        assert_eq!(artikel_endings(&[lesart("ART:DEF:AKK:SIN:FEM")]), vec!["e"]);
        assert_eq!(
            artikel_endings(&[lesart("ART:DEF:AKK:SIN:MAS")]),
            vec!["en"]
        );
        assert_eq!(
            artikel_endings(&[lesart("ART:DEF:DAT:SIN:MAS")]),
            vec!["en"]
        );
        assert_eq!(
            artikel_endings(&[lesart("ART:DEF:NOM:PLU:FEM")]),
            vec!["en"]
        );
        assert_eq!(artikel_endings(&[lesart("ART:IND:NOM:SIN:FEM")]), vec!["e"]);
        assert_eq!(
            artikel_endings(&[lesart("ART:IND:AKK:SIN:MAS")]),
            vec!["en"]
        );
        assert_eq!(
            artikel_endings(&[lesart("ART:IND:NOM:SIN:MAS")]),
            Vec::<&str>::new(),
            "gemischtes -er ist nicht erfasst"
        );
        assert_eq!(
            artikel_endings(&[lesart("ART:DEF:NOM:SIN:MAS"), lesart("ART:DEF:AKK:SIN:MAS")]),
            vec!["e", "en"]
        );
        assert!(
            artikel_endings(&[lesart("PRO:POS:NOM:SIN:MAS:BEG")]).is_empty(),
            "Possessivpronomen ist kein Artikel"
        );
        assert_eq!(ending_e_en("Heurige"), Some("e"));
        assert_eq!(ending_e_en("Heurigen"), Some("en"));
        assert_eq!(ending_e_en("Heuriger"), None);
    }
}

/// M5-A6: Gleichheit der beschleunigten Hilfen mit den Referenzfassungen (vorher: Vereinigung über tag_merkmale, Vergleich
/// über `==`, Kleinschreibung über str::to_lowercase, Präpositionssuche über alle Analysen).
#[cfg(test)]
mod m5a6_tests {
    use super::*;

    fn an(tag: &str) -> An {
        An {
            lemma: "x".into(),
            tag: tag.into(),
        }
    }

    fn features_old(an: &[An], filter: fn(&str) -> bool) -> Vec<Merkmal> {
        let mut out: Vec<Merkmal> = Vec::new();
        for a in an {
            if !filter(&a.tag) {
                continue;
            }
            for m in tag_features(&a.tag) {
                if !out.contains(&m) {
                    out.push(m);
                }
            }
        }
        out
    }

    #[test]
    fn merkmale_gleich_der_referenz() {
        let tags = [
            "SUB:NOM:SIN:MAS",
            "SUB:AKK:PLU",
            "SUB:DAT:SIN:NEU",
            "ART:DEF:DAT:PLU:FEM",
            "ART:IND:NOM:SIN",
            "PRO:DEM:AKK:PLU:ALG",
            "PRO:POS:NOM:SIN:MAS:BEG",
            "EIG:GEN:PLU:FEM",
            "EIG:NOM",
            "VER:3:SIN:PRÄ:SFT",
            "ADJ:DAT:SIN:FEM:GRU:SOL",
            "SUB:NOM:SIN:MAS:ADJ",
            "ART:DEF:NOM:SIN:XXX",
            "SUB:NOM:ALG:ALG",
            "SUB:GEN:PLU",
            "PRO:IND:GEN:SIN:NOG:BEG",
        ];
        let liste: Vec<An> = tags.iter().map(|t| an(t)).collect();
        let filter: [fn(&str) -> bool; 4] = [
            begleiter_with_new,
            nomen_tag,
            eigen_tag,
            begleiter_or_possessiv,
        ];
        for f in filter {
            assert_eq!(features(&liste, f), features_old(&liste, f));
        }
    }

    #[test]
    fn static_equal_the_comparison() {
        for liste in [&KASUS[..], &NUMERUS[..], &GENUS[..]] {
            for s in [
                "NOM", "AKK", "DAT", "GEN", "SIN", "PLU", "MAS", "FEM", "NEU", "ALG", "nom", "",
                "NOMX", "NO", "ÄKK",
            ] {
                assert_eq!(
                    statisch(liste, s),
                    liste.iter().copied().find(|x| *x == s),
                    "{s}"
                );
            }
        }
    }

    #[test]
    fn gleich_klein_gleich_der_referenz() {
        fn old(a: &str, b: &str) -> bool {
            if a.is_ascii() && b.is_ascii() {
                a.eq_ignore_ascii_case(b)
            } else {
                a.to_lowercase() == b.to_lowercase()
            }
        }
        let worte = [
            "Für",
            "für",
            "FÜR",
            "Größe",
            "größe",
            "GRÖSSE",
            "Σ",
            "σ",
            "ς",
            "ΟΔΟΣ",
            "οδος",
            "Straße",
            "STRASSE",
            "ÄPFEL",
            "äpfel",
            "Ärger",
            "ß",
            "ẞ",
            "İstanbul",
            "istanbul",
            "mann",
            "Mann",
            "MANN",
            "schöne",
            "Schöne",
            "SCHÖNE",
        ];
        for a in worte {
            for b in worte {
                assert_eq!(equal_klein(a, b), old(a, b), "{a} / {b}");
            }
        }
    }

    #[test]
    fn praep_vorfilter_laesst_alle_ascii_eintraege_zu() {
        for (p, _) in PRAEP_FEST.iter().filter(|(p, _)| p.is_ascii()) {
            assert!(praep_moeglich_ascii(p.as_bytes()), "{p}");
            let gross = p.to_uppercase();
            assert!(praep_moeglich_ascii(gross.as_bytes()), "{gross}");
        }
        for word in ["die", "der", "Mann", "und", "Haus"] {
            assert!(!praep_moeglich_ascii(word.as_bytes()), "{word}");
        }
    }
}
