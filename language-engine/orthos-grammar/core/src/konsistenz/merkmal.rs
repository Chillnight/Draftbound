// W7-GrammatikEngine GL-K: Lesarten des Konsistenzlösers (Merkmale je Analyse), Runde 2. Abgeleitet aus dem Tag der
// Wortsicht über lexical::features. Unbekannte Teile bleiben None und sind für den Löser eine Wildcard. Die Wortart
// Sonst umfasst alles, was der Löser nicht kennt; sie ist daher immer verträglich.
// Runde 2: Deklinationsrahmen des Begleiters (Rahmen), Imperativ, Partizip II, Begleiterfunktion von Pronomen mit B/S.
use crate::lexical::features::{features, Features};

/// Kasus der Nominalphrase bzw. der Präpositionsrektion.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kasus {
    Nom,
    Gen,
    Dat,
    Akk,
}

impl Kasus {
    /// Kasus aus dem Merkmalswert von lexical::features ("nom", "gen", "dat", "acc").
    pub fn from(value: &str) -> Option<Kasus> {
        match value {
            "nom" => Some(Kasus::Nom),
            "gen" => Some(Kasus::Gen),
            "dat" => Some(Kasus::Dat),
            "acc" => Some(Kasus::Akk),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Genus {
    Maskulin,
    Feminin,
    Neutrum,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Numerus {
    Singular,
    Plural,
}

/// Deklinationsart des Adjektivs nach dem Tag: DEF schwach, IND gemischt, SOL stark.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Dekl {
    Stark,
    Schwach,
    Gemischt,
}

/// Begleiterart: bestimmter Artikel, unbestimmter Artikel oder Possessivpronomen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Artikel {
    Bestimmt,
    Unbestimmt,
    Possessiv,
}

/// Deklinationsrahmen eines Begleiters: welche Adjektivdeklination das folgende Adjektiv verlangt.
/// StarkEndend (der, die, das, dieser, jeder, alle): Adjektiv schwach.
/// EinEndungslos (ein, kein, mein im Nom. Sg. m./n. und Akk. Sg. n.): Adjektiv stark (die Lexik führt hier auch gemischt).
/// EinEndend (einen, eine, einem, einer …): Adjektiv schwach (die Lexik führt hier auch gemischt).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rahmen {
    StarkEndend,
    EinEndungslos,
    EinEndend,
}

impl Rahmen {
    /// Ist die Adjektivdeklination nach diesem Rahmen zulässig? Gemischt gilt nach den Ein-Begleitern, weil die Lexik die
    /// Formen dort so führt.
    pub fn allowed(self, d: Dekl) -> bool {
        match self {
            Rahmen::StarkEndend => d == Dekl::Schwach,
            Rahmen::EinEndungslos => matches!(d, Dekl::Stark | Dekl::Gemischt),
            Rahmen::EinEndend => matches!(d, Dekl::Schwach | Dekl::Gemischt),
        }
    }
}

/// Wortart für den Löser. Nur die Arten Nomen, Eigenname, Begleiter, Adjektiv bilden Nominalphrasen; Pronomen mit Person
/// sind Subjektkandidaten; Präposition, Verb, Konjunktion und Adverb stehen für Rektion, Finitum und Satzbau.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Art {
    Nomen,
    Eigenname,
    Begleiter,
    Adjektiv,
    Pronomen,
    Verb,
    Praeposition,
    /// Unterordnende Konjunktion (SCONJ): Nebensatzbeginn, verbindet keine Glieder.
    Konjunktion,
    /// Nebenordnende Konjunktion (CCONJ, „und“, „oder“): verbindet gleichartige Glieder.
    Koordination,
    Adverb,
    Sonst,
}

impl Art {
    /// Bildet eine Nominalphrase mit (Begleiter, Adjektiv, Nomen, Eigenname).
    pub fn nominalphrasen_glied(self) -> bool {
        matches!(
            self,
            Art::Nomen | Art::Eigenname | Art::Begleiter | Art::Adjektiv
        )
    }

    /// Kopf einer Nominalphrase.
    pub fn head(self) -> bool {
        matches!(self, Art::Nomen | Art::Eigenname)
    }
}

/// Eine Lesart (Analyse) eines Wortes im Löser. `lemma` borgt aus der Wortsicht (für Valenzabfragen).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lesart<'a> {
    pub kind: Art,
    pub kasus: Option<Kasus>,
    pub genus: Option<Genus>,
    pub numerus: Option<Numerus>,
    /// Person: aus dem Tag (Verb, Personalpronomen) bzw. aus der Form (ich, du, er, sie, es, wir, ihr, man).
    pub person: Option<u8>,
    /// Höfliche Anrede „Sie“: Subjekt mit Verb in der dritten Person Plural, ohne Personen- und Numerusaussage.
    pub anrede: bool,
    /// Begleiter ohne Genus- und Numerusbezug zum Kopf (Quantoren, relativische Genitive).
    pub kongruenz_free: bool,
    /// Finite Verbform mit Person und Numerus.
    pub finit: bool,
    /// Imperativ (Modus imp).
    pub imperativ: bool,
    /// Partizip II (verb_form part2), auch adjektivisch verwendet.
    pub partizip: bool,
    pub dekl: Option<Dekl>,
    pub artikel: Option<Artikel>,
    /// Deklinationsrahmen des Begleiters (nur Begleiter-Lesarten).
    pub rahmen: Option<Rahmen>,
    /// Regierte Kasus einer Präposition; None = unbekannt (keine Bedingung).
    pub rektion: Option<Vec<Kasus>>,
    pub lemma: &'a str,
}

impl<'a> Lesart<'a> {
    /// Lesart ohne Merkmale: Wortart Sonst, alles unbekannt.
    pub fn otherwise(lemma: &'a str) -> Lesart<'a> {
        Lesart {
            kind: Art::Sonst,
            kasus: None,
            genus: None,
            numerus: None,
            person: None,
            anrede: false,
            kongruenz_free: false,
            finit: false,
            imperativ: false,
            partizip: false,
            dekl: None,
            artikel: None,
            rahmen: None,
            rektion: None,
            lemma,
        }
    }

    /// Lesart aus einem Analysetag (german-pos-dict-Tag), der Wortform und dem Lemma.
    pub fn from_tag(tag: &str, form: &str, lemma: &'a str) -> Lesart<'a> {
        let f: Features = features(tag);
        let mut l = Lesart::otherwise(lemma);
        l.kasus = f.case.and_then(Kasus::from);
        l.genus = match f.gender {
            Some("masc") => Some(Genus::Maskulin),
            Some("fem") => Some(Genus::Feminin),
            Some("neut") => Some(Genus::Neutrum),
            _ => None,
        };
        l.numerus = match f.number {
            Some("sing") => Some(Numerus::Singular),
            Some("plur") => Some(Numerus::Plural),
            _ => None,
        };
        l.person = f.person;
        l.imperativ = f.mood == Some("imp");
        l.partizip = f.verb_form == Some("part2");
        // OPT-1: Kleinschreibung ohne Kopie, wenn die Form keine Großbuchstaben hat (Wert wie to_lowercase()).
        let kleinform = crate::rules::unicode::klein(form);
        // Begleiter: Artikel, Possessiv-, Demonstrativ- und Indefinitpronomen mit Begleiterfunktion (Suffix BEG oder B/S).
        let begleiter = tag.starts_with("ART")
            || f.pos == "DET"
            || (f.pos == "PRON"
                && tag.contains("B/S")
                && matches!(f.pron_type, Some("dem") | Some("ind") | Some("poss")));
        if begleiter {
            l.kind = Art::Begleiter;
            // Ausgenommen sind nur Quantoren ohne Kongruenz („aller“, „alles“) und relativische Genitive. „kein“ kongruiert.
            l.kongruenz_free = !tag.starts_with("ART")
                && ((f.pron_type == Some("ind") && !kleinform.starts_with("kein"))
                    || matches!(kleinform.as_ref(), "dessen" | "deren" | "derer"));
            if matches!(kleinform.as_ref(), "dessen" | "deren" | "derer") {
                // Relativische Genitive („an dessen Ausgang“): der Kasus folgt der Präposition des Kopfes, nicht dem Tag.
                l.kasus = None;
            }
            l.artikel = if tag.starts_with("ART") {
                match f.definite {
                    Some("def") => Some(Artikel::Bestimmt),
                    Some("ind") => Some(Artikel::Unbestimmt),
                    _ => None,
                }
            } else if f.pron_type == Some("poss") {
                Some(Artikel::Possessiv)
            } else {
                None
            };
            l.rahmen = frame_from(tag, &f, &kleinform);
            return l;
        }
        match f.pos {
            // GL-R: adjektivisch flektierte Lesart eines Substantivs („dem Technischen Universität“, Tag SUB:…:ADJ) ist ein
            // attributives Adjektiv mit Kasus, Numerus und Genus, nicht die Kopfwortlesart einer zweiten Nominalphrase.
            "NOUN" if tag.ends_with(":ADJ") => l.kind = Art::Adjektiv,
            // Großgeschriebene Personalpronomen (Satzanfang „Ich“) sind als Substantiv („das Ich“) keine Subjektlesart: die
            // Pronomenlesart gilt. Ohne diese Regel würde „Ich kommt“ über das Substantiv erfüllbar.
            "NOUN"
                if matches!(
                    kleinform.as_ref(),
                    "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr"
                ) => {}
            "NOUN" => l.kind = Art::Nomen,
            "PROPN" => l.kind = Art::Eigenname,
            "ADJ" => {
                l.kind = Art::Adjektiv;
                l.dekl = match f.inflection {
                    Some("weak") => Some(Dekl::Schwach),
                    Some("mixed") => Some(Dekl::Gemischt),
                    Some("strong") => Some(Dekl::Stark),
                    _ => None,
                };
                // Lexik-Kontrolle: eine starke Lesart muss zur Endung der Form passen („guten“ ist im Dativ Singular
                // Maskulinum nie stark, dort gilt „gutem“). Eine widersprüchliche Lesart entfällt.
                if l.dekl == Some(Dekl::Stark)
                    && !starke_ending_fits(&kleinform, l.kasus, l.numerus, l.genus)
                {
                    return Lesart::otherwise(lemma);
                }
            }
            "PRON" => {
                l.kind = Art::Pronomen;
                // Relativpronomen („der“ im Relativsatz) sind dritte Person; im Nominativ sind sie Subjektkandidaten.
                if tag.starts_with("PRO:RIN") {
                    l.person = Some(3);
                }
                // Höfliche Anrede „Sie“ (großgeschrieben): keine Person und keine Numerusaussage.
                if form.starts_with('S') && form.eq_ignore_ascii_case("sie") {
                    l.person = None;
                    l.numerus = None;
                    l.anrede = true;
                    return l;
                }
                if f.person.is_none() && matches!(f.pron_type, Some("prs") | Some("ind")) {
                    l.person = person_from_form(form);
                }
                if l.numerus.is_none() {
                    l.numerus = numerus_from_form(form);
                }
            }
            "VERB" | "AUX" | "MODAL" => {
                l.kind = Art::Verb;
                l.finit = f.person.is_some()
                    && f.number.is_some()
                    && (f.tense.is_some() || f.mood.is_some());
            }
            "ADP" => {
                l.kind = Art::Praeposition;
                l.rektion = f
                    .governed_cases
                    .as_ref()
                    .map(|v| v.iter().filter_map(|c| Kasus::from(c)).collect());
            }
            "SCONJ" => l.kind = Art::Konjunktion,
            "CCONJ" => l.kind = Art::Koordination,
            "ADV" | "PART" => l.kind = Art::Adverb,
            _ => {}
        }
        l
    }
}

/// Deklinationsrahmen eines Begleiters aus Tag und Form. Ein-Begleiter ohne Endung (Nom. Sg. m./n., Akk. Sg. n.) bilden den
/// Rahmen EinEndungslos, die übrigen Ein-Formen EinEndend. Quantoren „alle“, „jeder“ und Demonstrativpronomen folgen dem
/// bestimmten Artikel (StarkEndend); „kein“ folgt dem Ein-Begleiter.
fn frame_from(tag: &str, f: &Features, form: &str) -> Option<Rahmen> {
    let ein = if matches!(
        (f.case, f.gender, f.number),
        (Some("nom"), Some("masc") | Some("neut"), Some("sing"))
            | (Some("acc"), Some("neut"), Some("sing"))
    ) {
        Rahmen::EinEndungslos
    } else {
        Rahmen::EinEndend
    };
    if tag.starts_with("ART") {
        return match f.definite {
            Some("def") => Some(Rahmen::StarkEndend),
            Some("ind") => Some(ein),
            _ => None,
        };
    }
    match f.pron_type {
        Some("poss") => Some(ein),
        Some("dem") => Some(Rahmen::StarkEndend),
        Some("ind") if form.starts_with("kein") => Some(ein),
        Some("ind") if form.starts_with("all") || form.starts_with("jed") => {
            Some(Rahmen::StarkEndend)
        }
        _ => None,
    }
}

/// Endung einer starken Adjektivform nach Kasus, Numerus und Genus (Kontrolle der Lexik-Tags). Unbekannte Kombinationen
/// prüfen nichts. Die Form ist kleingeschrieben.
fn starke_ending_fits(
    form: &str,
    kasus: Option<Kasus>,
    numerus: Option<Numerus>,
    genus: Option<Genus>,
) -> bool {
    let (Some(k), Some(n)) = (kasus, numerus) else {
        return true;
    };
    // Zulässige Endungen; bei unbekanntem Genus (ALG) jede Endung, die für ein Genus passt.
    let m = matches!(genus, Some(Genus::Maskulin) | None);
    let f_ = matches!(genus, Some(Genus::Feminin) | None);
    let nt = matches!(genus, Some(Genus::Neutrum) | None);
    let mut erlaubt: Vec<&str> = Vec::new();
    match (k, n) {
        (Kasus::Dat, Numerus::Singular) => {
            if matches!(genus, Some(Genus::Maskulin) | Some(Genus::Neutrum) | None) && (m || nt) {
                erlaubt.push("em");
            }
            if f_ {
                erlaubt.push("er");
            }
        }
        (Kasus::Nom, Numerus::Singular) => {
            if m {
                erlaubt.push("er");
            }
            if nt {
                erlaubt.push("es");
            }
            if f_ {
                erlaubt.push("e");
            }
        }
        (Kasus::Akk, Numerus::Singular) => {
            if m {
                erlaubt.push("en");
            }
            if nt {
                erlaubt.push("es");
            }
            if f_ {
                erlaubt.push("e");
            }
        }
        (Kasus::Gen, Numerus::Singular) => {
            if m || nt {
                erlaubt.push("en");
            }
            if f_ {
                erlaubt.push("er");
            }
        }
        (Kasus::Nom | Kasus::Akk, Numerus::Plural) => erlaubt.push("e"),
        (Kasus::Dat, Numerus::Plural) => erlaubt.push("en"),
        (Kasus::Gen, Numerus::Plural) => erlaubt.push("er"),
    }
    erlaubt.is_empty() || erlaubt.iter().any(|e| form.ends_with(e))
}

/// Person eines Personalpronomens aus der Form (kleingeschrieben). Nur die eindeutigen Formen; alles andere: None.
pub fn person_from_form(form: &str) -> Option<u8> {
    match form.to_lowercase().as_str() {
        "ich" | "wir" => Some(1),
        "du" | "ihr" => Some(2),
        "er" | "sie" | "es" | "man" => Some(3),
        _ => None,
    }
}

/// Numerus eines Personalpronomens aus der Form, wenn der Tag ihn nicht trägt.
fn numerus_from_form(form: &str) -> Option<Numerus> {
    match form.to_lowercase().as_str() {
        "ich" | "du" | "er" | "es" | "man" => Some(Numerus::Singular),
        "wir" | "ihr" => Some(Numerus::Plural),
        _ => None,
    }
}
