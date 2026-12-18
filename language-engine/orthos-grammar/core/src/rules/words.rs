// W7-GrammatikEngine: Wortsicht der Regeln (Owner Paket D), vorbehaltlich C0.
// Ein Wort des Teilsatzes mit seinen Analysen aus Lexicon::analyze (JS: analyze() in createGermanSyntaxChecker).
// Satzanfang: der Lexikonaufruf erhaelt sentence_initial = true fuer das erste Wort des Satzes (nach Entfernen der
// Erwaehnungen); die Kleinschreibung am Satzanfang bildet das Lexikon ab (CE-03). Keine eigene Tokenisierung.
// Komplexitaet je Wort: O(1) plus Kopie der Analysen (hoechstens CORE_LIMITS.candidates_per_word = 64).
use super::tags::{finite, Fin};
use super::unicode::is_upper;
use crate::contract::{analysis_flags, token_flags, Lexicon, Region, Token, TokenKind};
use std::rc::Rc;

/// Eine Analyse (Lemma, Originaltag), wie sie die JS-Referenz nutzt.
#[derive(Clone, Debug)]
pub struct An {
    pub lemma: Rc<str>,
    pub tag: Rc<str>,
}

/// Wort oder Zahl eines Teilsatzes (JS: Token-Objekt mit analyses und declared).
#[derive(Clone, Debug)]
pub struct Wd<'a> {
    pub text: &'a str,
    pub start: u32,
    pub end: u32,
    /// JS token.type === 'number'.
    pub number: bool,
    /// Wort endet mit Elisionsapostroph ("hab'"), nie Kongruenzziel.
    pub elided: bool,
    /// Lexikon meldet ein deklariertes Wort (Welt-, Projekt- oder persoenlicher Eintrag); JS: declared.
    pub declared: bool,
    /// Lexikon meldet abgeschnittene Kandidatenliste; der Satz wird dann nicht geprueft.
    pub truncated: bool,
    /// Tag-Klassen der Analysen als Bitfeld (tag_bits); verzögert gebildet beim ersten Zugriff über Wd::tb() (u32::MAX = noch nicht).
    pub tb: std::cell::Cell<u32>,
    /// OPT-1: Kleinschreibung des Wortes (wie text.to_lowercase()), beim Aufbau berechnet; ohne Kopie, wenn das Wort keine
    /// Großbuchstaben hat. Wd::lower() leiht sie aus.
    /// P13: die Nomenlesarten stammen aus der Zerlegung eines unbekannten Kompositums (nur in der Nominalphrasen-Sicht).
    pub komp: bool,
    pub klein: std::borrow::Cow<'a, str>,
    pub an: Vec<An>,
}

/// A noun of address in front of a name („Herr Muster“): closed class. With a capitalised word behind it the two are one name.
pub(crate) fn address_noun(w: &Wd) -> bool {
    matches!(&*w.lower(), "herr" | "herrn" | "frau" | "fräulein")
}

impl<'a> Wd<'a> {
    /// JS: text.toLowerCase(). OPT-1: ohne Kopie, wenn das Wort keine Großbuchstaben enthält (Wert wie to_lowercase()).
    pub fn lower(&self) -> std::borrow::Cow<'_, str> {
        std::borrow::Cow::Borrowed(&*self.klein)
    }

    /// JS: analyses.some(a => re.test(a.tag)).
    pub fn has_tag(&self, f: impl Fn(&str) -> bool) -> bool {
        self.an.iter().any(|a| f(&a.tag))
    }

    /// JS: /^\p{Lu}/u auf den Wortanfang.
    pub fn first_upper(&self) -> bool {
        first_upper(self.text)
    }

    /// JS: anyFinite(w) = !declared && finiteAnalyses(w).length > 0.
    pub fn any_finite(&self) -> bool {
        !self.declared && self.an.iter().any(|a| finite(&a.tag).is_some())
    }
}

/// /^\p{Lu}/u auf den ersten Codepunkt.
pub fn first_upper(s: &str) -> bool {
    s.chars().next().is_some_and(is_upper)
}

impl Wd<'_> {
    /// Tag-Klassen des Wortes (tag_bits). Gebildet beim ersten Zugriff; die Grundprüfung ruft sie nicht auf.
    pub fn tb(&self) -> u32 {
        let v = self.tb.get();
        if v != u32::MAX {
            return v;
        }
        let b = tag_bits(&self.an);
        self.tb.set(b);
        b
    }
}

/// Tag-Klassen eines Wortes (Bitfeld in Wd::tb()). Jede Konstante entspricht genau einer Präfixprüfung, die über alle Analysen
/// des Wortes oderverknüpft wird (siehe tag_bits); die Regeln prüfen Bits statt Präfixe.
pub const TB_VER: u32 = 1 << 0;
pub const TB_FIN: u32 = 1 << 1;
pub const TB_ADJ_ATTR: u32 = 1 << 2;
pub const TB_SUB: u32 = 1 << 3;
pub const TB_ART: u32 = 1 << 4;
pub const TB_ARTC: u32 = 1 << 5;
pub const TB_PRO: u32 = 1 << 6;
pub const TB_POS: u32 = 1 << 7;
pub const TB_ADJ: u32 = 1 << 8;
pub const TB_KON: u32 = 1 << 9;
pub const TB_ADV: u32 = 1 << 10;
pub const TB_PRP: u32 = 1 << 11;

/// Tag-Klassen der Analysen eines Wortes (ODER über alle Analysen). Die Prädikate entsprechen den früheren Präfixprüfungen:
/// VER: („VER:“), finit (tags::finite), attributives Adjektiv (ADJ: ohne ADJ:PRD), SUB:, ART (ART:), PRO (PRO:POS), ADJ, KON, ADV, PRP.
pub fn tag_bits(an: &[An]) -> u32 {
    let mut b = 0u32;
    for a in an {
        let t = a.tag.as_bytes();
        match t.first() {
            Some(b'V') => {
                if t.starts_with(b"VER:") {
                    b |= TB_VER;
                    if finite(&a.tag).is_some() {
                        b |= TB_FIN;
                    }
                }
            }
            Some(b'A') => {
                if t.starts_with(b"ADJ") {
                    b |= TB_ADJ;
                    if t.starts_with(b"ADJ:") && !t.starts_with(b"ADJ:PRD") {
                        b |= TB_ADJ_ATTR;
                    }
                } else if t.starts_with(b"ADV") {
                    b |= TB_ADV;
                } else if t.starts_with(b"ART") {
                    b |= TB_ART;
                    if t.starts_with(b"ART:") {
                        b |= TB_ARTC;
                    }
                }
            }
            Some(b'S') => {
                if t.starts_with(b"SUB:") {
                    b |= TB_SUB;
                }
            }
            Some(b'P') => {
                if t.starts_with(b"PRO") {
                    b |= TB_PRO;
                    if t.starts_with(b"PRO:POS") {
                        b |= TB_POS;
                    }
                } else if t.starts_with(b"PRP") {
                    b |= TB_PRP;
                }
            }
            Some(b'K') if t.starts_with(b"KON") => {
                b |= TB_KON;
            }
            _ => {}
        }
    }
    b
}

/// Baut die Wortsicht eines Tokens aus den Views. None, wenn Byte-Span ungueltig ist (Satz wird dann uebersprungen).
pub fn analyze<'a>(
    text: &'a str,
    tok: &Token,
    sentence_initial: bool,
    lex: &dyn Lexicon,
    region: Region,
) -> Option<Wd<'a>> {
    analyze_with(text, tok, sentence_initial, lex, region, false, false)
}

/// Wie analyze; mit `komp` erhalten unbekannte Komposita die Nomenlesarten ihres Grundworts (Paket 13, Nominalphrasen-Sicht).
pub fn analyze_with<'a>(
    text: &'a str,
    tok: &Token,
    sentence_initial: bool,
    lex: &dyn Lexicon,
    region: Region,
    komp: bool,
    klein: bool,
) -> Option<Wd<'a>> {
    let word = text.get(tok.start as usize..tok.end as usize)?;
    let wa = lex.analyze(word, sentence_initial, region);
    let declared = wa.flags & analysis_flags::DECLARED != 0;
    let truncated = wa.flags & analysis_flags::TRUNCATED != 0;
    // JS: declared -> analyses = []. Die Kandidaten eines deklarierten Wortes werden nicht ausgewertet.
    let mut komp_found = false;
    let an = if declared {
        Vec::new()
    } else {
        let mut lesarten: Vec<An> = wa
            .candidates
            .iter()
            .map(|c| An {
                lemma: Rc::clone(&c.lemma),
                tag: Rc::clone(&c.tag),
            })
            .collect();
        // QG4 P2: unknown lower-case word built from a known head (particle + finite verb, compound adjective): readings of the head.
        if lesarten.is_empty() && !truncated {
            for (lemma, tag) in lex.derived_lesarten(word) {
                lesarten.push(An {
                    lemma: Rc::from(lemma),
                    tag: Rc::from(tag),
                });
            }
        }
        // Paket 13 (Ziel B): unbekanntes Kompositum -> Nomenlesarten des Grundworts (nur ohne jede Analyse, nur Großschreibung).
        if komp
            && lesarten.is_empty()
            && !truncated
            && word.chars().next().is_some_and(char::is_uppercase)
        {
            for (lemma, tag) in lex.kompositum_lesarten(word) {
                lesarten.push(An {
                    lemma: Rc::from(lemma),
                    tag: Rc::from(tag),
                });
                komp_found = true;
            }
        }
        // Paket 17 (Ziel B): Kleinschreibsicht für Lernertexte. Ein mitten im Satz großgeschriebener Begleiter („mit Meiner Freunde“, „Kein
        // Balkon“) ohne Großschreibungslesart erhält die Begleiterlesarten seiner Kleinschreibung (Artikel, Possessiv-, Demonstrativ-,
        // Indefinitpronomen). Nur in der Kleinschreibsicht (families/mod.rs klein_durchlauf); das Wort trägt dann komp = true als Marke.
        if klein
            && lesarten.is_empty()
            && !sentence_initial
            && !truncated
            && word.chars().next().is_some_and(char::is_uppercase)
        {
            let klein_word: String = word.chars().flat_map(char::to_lowercase).collect();
            for c in lex.analyze(&klein_word, false, region).candidates.iter() {
                if c.tag.starts_with("ART:")
                    || c.tag.starts_with("PRO:POS")
                    || c.tag.starts_with("PRO:DEM")
                    || c.tag.starts_with("PRO:IND")
                {
                    lesarten.push(An {
                        lemma: Rc::clone(&c.lemma),
                        tag: Rc::clone(&c.tag),
                    });
                    komp_found = true;
                }
            }
        }
        addition_lesarten(word, &mut lesarten);
        lesarten
    };
    Some(Wd {
        text: word,
        start: tok.start,
        end: tok.end,
        number: tok.kind == TokenKind::Number,
        elided: tok.flags & token_flags::ELIDED != 0,
        declared,
        truncated,
        tb: std::cell::Cell::new(u32::MAX),
        komp: komp_found,
        klein: super::unicode::klein(word),
        an,
    })
}

/// Runde 3 (KONGRUENZ-0001): Genera, die Duden für ein Nomen verzeichnet, die Lexik aber nicht führt (Einzelabfragen 2026-10-17,
/// siehe konsultationen.txt). Eintrag: (Wort, Genus der Lexik, zusätzliches Genus). Jede Lesart mit dem ersten Genus erhält die
/// gleiche Lesart mit dem zweiten Genus. Podest: das Podest, der Podest (seltener). Skat: der Skat. Parterre: das Parterre.
/// Die Lexikdaten selbst bleiben unverändert.
const GENUS_ERGAENZUNG: [(&str, &str, &str); 3] = [
    ("Podest", "NEU", "MAS"),
    ("Skat", "NEU", "MAS"),
    ("Parterre", "FEM", "NEU"),
];

/// Runde 3 (KONGRUENZ-0001): Lesarten, die Duden für ein Nomen verzeichnet und die Lexik nicht führt. Zinne: die Zinne, Plural
/// die Zinnen (die Lexik analysiert „Zinne“ als Form von „Zinn“).
const LESART_ERGAENZUNG: [(&str, &str, &[&str]); 1] = [(
    "Zinne",
    "Zinne",
    &[
        "SUB:NOM:SIN:FEM",
        "SUB:AKK:SIN:FEM",
        "SUB:DAT:SIN:FEM",
        "SUB:GEN:SIN:FEM",
        "SUB:NOM:PLU:FEM",
        "SUB:AKK:PLU:FEM",
        "SUB:DAT:PLU:FEM",
        "SUB:GEN:PLU:FEM",
    ],
)];

/// RA (GL-P1-Restfehlalarm, Punkt 2): Adverblesarten, die die Lexik nicht führt. „seitdem“ hat nur die Konjunktionslesart,
/// „namentlich“ und „mutmaßlich“ nur die Adjektivlesart (prädikativ). Ohne Adverblesart meldet die Komma-Regel
/// „daß das Metier seitdem sehr herabgestiegen ist“ fälschlich. Die Ergänzung gilt für Kleinschreibung und Satzanfang.
const ADVERB_ERGAENZUNG: [(&str, &[&str]); 3] = [
    ("seitdem", &["ADV:TMP"]),
    ("namentlich", &["ADV:MOD"]),
    ("mutmaßlich", &["ADV:MOD"]),
];

/// RA (Koordinator, Runde 2, Lexikgrenze d): Die Präteritalformen „versuchte“ und „bedauerte“ haben im Kern nur Partizipienlesarten
/// (versucht:PA2 mit Kasusendung), keine finite Lesart. Der Verbzweit-Befund entstand deshalb nicht. Ergänzt werden die finiten
/// Präteritalformen der 1. und 3. Person Singular mit dem Lemma der Grundform.
const PRAETERITUM_ERGAENZUNG: [(&str, &str, &[&str]); 2] = [
    (
        "versuchte",
        "versuchen",
        &["VER:1:SIN:PRT:SFT", "VER:3:SIN:PRT:SFT"],
    ),
    (
        "bedauerte",
        "bedauern",
        &["VER:1:SIN:PRT:SFT", "VER:3:SIN:PRT:SFT"],
    ),
];

/// Ergänzt die Lesarten eines Wortes aus GENUS_ERGAENZUNG und LESART_ERGAENZUNG. Genus-Kopien behalten das Lemma der Quelllesart.
fn addition_lesarten(word: &str, an: &mut Vec<An>) {
    // OPT-1: Kleinschreibung ohne Kopie; gleich wie word.to_lowercase() == wort. Bei ASCII-Wörtern genügt der Vergleich ohne
    // Groß-/Kleinschreibung (die Kleinschreibung von ASCII ist ASCII); sonst die exakte Zerlegung in Zeichen.
    let klein_is = |wort: &str| {
        if word.is_ascii() {
            word.eq_ignore_ascii_case(wort)
        } else {
            word.chars().flat_map(char::to_lowercase).eq(wort.chars())
        }
    };
    for (wort, tags) in ADVERB_ERGAENZUNG {
        if !klein_is(wort) {
            continue;
        }
        for tag in tags {
            if !an.iter().any(|a| &*a.tag == *tag) {
                an.push(An {
                    lemma: Rc::from(wort),
                    tag: Rc::from(*tag),
                });
            }
        }
    }
    // RA (Koordinator, Runde 2, Lexikgrenze d): finite Präteritalformen, die die Lexik nur als Partizip führt.
    for (wort, lemma, tags) in PRAETERITUM_ERGAENZUNG {
        if !klein_is(wort) {
            continue;
        }
        for tag in tags {
            if !an.iter().any(|a| &*a.tag == *tag) {
                an.push(An {
                    lemma: Rc::from(lemma),
                    tag: Rc::from(*tag),
                });
            }
        }
    }
    for (wort, von, after) in GENUS_ERGAENZUNG {
        if word != wort {
            continue;
        }
        let kopien: Vec<An> = an
            .iter()
            .filter_map(|a| {
                let base = a.tag.strip_suffix(format!(":{von}").as_str())?;
                Some(An {
                    lemma: Rc::clone(&a.lemma),
                    tag: Rc::from(format!("{base}:{after}").as_str()),
                })
            })
            .collect();
        for k in kopien {
            if !an.iter().any(|a| a.tag == k.tag) {
                an.push(k);
            }
        }
    }
    for (wort, lemma, tags) in LESART_ERGAENZUNG {
        if word != wort {
            continue;
        }
        for tag in tags {
            if !an.iter().any(|a| &*a.tag == *tag) {
                an.push(An {
                    lemma: Rc::from(lemma),
                    tag: Rc::from(*tag),
                });
            }
        }
    }
}

/// Endliche Analysen eines Wortes (JS finiteAnalyses).
pub fn fin_list<'w>(w: &'w Wd<'_>) -> Vec<&'w An> {
    w.an.iter().filter(|a| finite(&a.tag).is_some()).collect()
}

/// JS: person === '…' bzw. number === '…' auf der Analyse.
pub fn person_is(a: &An, c: u8) -> bool {
    finite(&a.tag).is_some_and(|f: Fin| f.person == c)
}

pub fn number_is(a: &An, n: &str) -> bool {
    finite(&a.tag).is_some_and(|f: Fin| f.number == n)
}
