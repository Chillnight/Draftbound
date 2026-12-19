// W7-GrammatikEngine: Regeln (Owner Paket D), Durchstich M1-D1 (DB-DE-COMMA-0001..0006, DB-DE-AGREE-0001..0003), vorbehaltlich C0.
// Rust-Port der JS-Referenz createGermanSyntaxChecker().run() (language-engine/german-syntax.mjs), Regelversion 2
// (IDs unveraendert, DATENVERTRAG.md §4). Lesen ausschliesslich die Vertrags-Views: Segmentation (Tokens, Saetze,
// Teilsaetze, Flags) und Lexicon::analyze/synthesize. Keine eigene Tokenisierung, kein eigener Satzschnitt und kein
// Woerterbuchzugriff (CE-04, GR-03). Kein unwrap(), kein panic!; Zugriffe ueber get().
// Grenzen: hoechstens MAX_ISSUES Befunde (JS: issues.length >= 2000), je Befund hoechstens 16 Merkmale (contract.rs).
// Schutzregel: Saetze mit abgeschnittenen Analysen (analysis_flags::TRUNCATED) erzeugen keinen Befund.
// M5-A3 (vorbehaltlich C0): Messmakro je Bereich. Ohne Cargo-Feature `profil` ist der Aufruf nur sein Ausdruck (gleicher Code).
#[cfg(feature = "profil")]
macro_rules! messe {
    ($bereich:expr, $ausdruck:expr) => {{
        let t0 = std::time::Instant::now();
        let a0 = crate::rules::profil::allokationen();
        let ergebnis = $ausdruck;
        crate::rules::profil::addiere(
            $bereich,
            t0.elapsed(),
            crate::rules::profil::allokationen().wrapping_sub(a0),
        );
        ergebnis
    }};
}
#[cfg(not(feature = "profil"))]
macro_rules! messe {
    ($bereich:expr, $ausdruck:expr) => {
        $ausdruck
    };
}
// M5-A3: Messmakro je Unterbereich (Diagnose der Ursache innerhalb einer Familie); ohne Feature nur der Ausdruck.
#[cfg(feature = "profil_unter")]
macro_rules! messe_unter {
    ($index:expr, $ausdruck:expr) => {{
        let t0 = std::time::Instant::now();
        let ergebnis = $ausdruck;
        crate::rules::profil::addiere_unter($index, t0.elapsed());
        ergebnis
    }};
}
#[cfg(not(feature = "profil_unter"))]
macro_rules! messe_unter {
    ($index:expr, $ausdruck:expr) => {
        $ausdruck
    };
}
#[cfg(feature = "profil")]
mod profil;
#[cfg(all(test, feature = "profil"))]
mod profil_tests;
// PERF-1: Profil mit Profilmaske und Produktionslexik sowie zählender Allokator (nur Test mit Feature profil).
mod agree;
#[cfg(all(test, feature = "profil"))]
mod perf_profil_tests;
// Stufe 2 (Gerüst A, vorbehaltlich C0): Erweiterungspunkt der Familienregeln, je Familie ein eigenes Modul.
pub(crate) mod clause;
mod comma;
pub(crate) mod families;
pub(crate) mod lists;
mod morph;
mod sentence;
// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0 (gemeinsame Wortsicht je Satz, M5-A3 übernommen aus M3-A).
pub(crate) mod sicht;
pub(crate) mod struktur;
pub(crate) mod tags;
// OPT-1: crate-intern sichtbar (Kleinschreibung ohne Kopie für den Konsistenzkern).
pub(crate) mod unicode;
pub(crate) mod words;
// GL-K: Brücke Wortsicht → Konsistenzlöser (crate::konsistenz); Schatten-Export nur mit Feature schatten.
pub(crate) mod konsistenz_schicht;
// P9 (Rede-Freischaltung): zentrale Rede-Ausnahmen (DIREKTE-REDE §3), genutzt von den Regeln im Modus PA.
pub(crate) mod rede;
// DETERMINISMUS (Stufe B): document context of the spelling epoch (evidence for the document instead of the single core call).
pub(crate) mod document;
// CODE-STANDARD D: chat lines handed over by the caller (set_chat_spans); the only source of the chat exemption of ORTHO-0001 and GROSS-0005.
pub(crate) mod chat;
// FEHLALARM-RK24N: abbreviation words handed over by the caller (set_abbreviation_spans); evidence for ORTHO-0001 that needs the spelling dictionary.
pub(crate) mod abbreviation;
// F8b: the spans of direct speech handed over by the caller (set_speech_spans); with them the flag IN_SPEECH follows the one speech run.
pub(crate) mod speech;
// Shared buffer format and lookup of the caller-supplied span sets (chat lines, abbreviation words).
pub(crate) mod span_set;

#[cfg(test)]
mod fixtures;
#[cfg(test)]
mod intern_tests;
// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
#[cfg(test)]
mod epoche_tests;
#[cfg(test)]
mod komma_schicht_tests;
#[cfg(test)]
mod sicht_tests;
// GL-A1 (vorbehaltlich C0): Maske OGM2, Regeltabelle, 65. Regel über Ctx::push (nur Testcode).
#[cfg(test)]
mod maske_v2_tests;
// NN-K: Kongruenz im Hauptsatz vor einer Subjunktion ohne Komma.
#[cfg(test)]
mod main_clause_tests;

use crate::contract::{
    mask_code, Certainty, Kind, Lexicon, RawFinding, Region, Replacement, RuleDecl, Segmentation,
    MASKE_V2_MAGIC,
};

/// Indizes der Regeln in RULES (Bit in disabled_mask und Kennung im Befundpuffer), Reihenfolge wie GERMAN_SYNTAX_RULES.
pub const R_COMMA1: u16 = 0;
pub const R_COMMA2: u16 = 1;
pub const R_COMMA3: u16 = 2;
pub const R_COMMA4: u16 = 3;
pub const R_COMMA5: u16 = 4;
pub const R_COMMA6: u16 = 5;
pub const R_AGREE1: u16 = 6;
pub const R_AGREE2: u16 = 7;
pub const R_AGREE3: u16 = 8;

/// GL-5 (Runde 2, vorbehaltlich C0): feste Indizes aller GL-5-Regeln in RULES (Reihenfolge der Tabelle; Test
/// gl5_indizes_stimmen in families/hinweis_gl5.rs prüft sie gegen rule_index). Die Abschaltprüfung je Regel ist damit ein
/// Bitvergleich ohne Suche in der Tabelle, vor jeder Arbeit der Regel.
pub const R_HINWEIS_0001: u16 = 83;
pub const R_HINWEIS_0002: u16 = 84;
pub const R_STIL_0001: u16 = 85;
pub const R_STIL_0003: u16 = 86;
pub const R_STIL_0004: u16 = 87;
pub const R_STIL_0005: u16 = 88;
pub const R_STIL_0007: u16 = 89;
pub const R_STIL_0008: u16 = 90;
pub const R_STIL_0011: u16 = 91;
pub const R_STIL_0012: u16 = 92;
pub const R_STIL_0013: u16 = 93;
pub const R_STIL_0014: u16 = 94;
pub const R_STIL_0015: u16 = 95;
pub const R_STIL_0016: u16 = 96;
pub const R_STIL_0017: u16 = 97;
pub const R_STIL_0018: u16 = 98;
pub const R_HINWEIS_0003: u16 = 99;
pub const R_HINWEIS_0004: u16 = 100;
pub const R_HINWEIS_0005: u16 = 101;
pub const R_HINWEIS_0006: u16 = 102;
pub const R_HINWEIS_0007: u16 = 103;
pub const R_HINWEIS_0008: u16 = 104;
pub const R_HINWEIS_0009: u16 = 105;
pub const R_STIL_0019: u16 = 106;
pub const R_STIL_0020: u16 = 107;
pub const R_STIL_0021: u16 = 108;
pub const R_STIL_0022: u16 = 109;
pub const R_STIL_0023: u16 = 110;
pub const R_STIL_0024: u16 = 111;
pub const R_STIL_0025: u16 = 112;

/// Anzahl der D1-Regeln am Anfang von RULES (Indizes 0..9 fest, Paritaet mit german-syntax.mjs).
pub const D1_RULE_COUNT: usize = 9;

/// Maske: alle Regelbits ausser den D1-Regeln (schaltet die Familienregeln vollstaendig ab, Gerüst Stufe 2).
pub const FAMILIEN_AUS: u64 = u64::MAX << D1_RULE_COUNT;

/// Abschaltmaske aller Familienregeln einschließlich der Regeln ab Index 64 (GL-5: HINWEIS und STIL), zusätzlich zu den
/// Bits von `maske` (Bits 0 bis 63). Die D1-Regeln bleiben aktiv, soweit `maske` sie nicht abschaltet.
pub fn familien_aus_mit(maske: u64) -> SwitchOff {
    let count = rule_count();
    let mut woerter = vec![0u32; count.div_ceil(32)];
    for i in D1_RULE_COUNT..count {
        woerter[i / 32] |= 1 << (i % 32);
    }
    woerter[0] |= maske as u32;
    if let Some(word) = woerter.get_mut(1) {
        *word |= (maske >> 32) as u32;
    }
    SwitchOff::aus_woertern(woerter)
}

/// Index einer Regel in RULES ueber ihre ID (Familienregeln verwenden nie feste Indizes; sie ergeben sich erst beim
/// Zusammenfuehren der Familienbloecke). O(n) mit n <= 64.
/// Schneller Hasher für die kurzen Regelkennungen (FNV-1a über die Bytes; Laufzeit, Runde 2). Die Tabelle bleibt exakt gleich.
#[derive(Default)]
struct KennungHasher(u64);

impl std::hash::Hasher for KennungHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        let mut h = if self.0 == 0 {
            0xcbf2_9ce4_8422_2325
        } else {
            self.0
        };
        for &b in bytes {
            h ^= u64::from(b);
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
        self.0 = h;
    }
}

pub fn rule_index(id: &str) -> Option<u16> {
    // J-1 (Laufzeit): Index einmal je Prozess als Tabelle aufgebaut statt einer linearen Suche je Satz und Familie.
    // Gleiche Ergebnisse wie die lineare Suche: erste Fundstelle, IDs sind eindeutig (Test regel_indizes_eindeutig).
    static INDEX: std::sync::OnceLock<
        std::collections::HashMap<&'static str, u16, std::hash::BuildHasherDefault<KennungHasher>>,
    > = std::sync::OnceLock::new();
    INDEX
        .get_or_init(|| {
            let mut m = std::collections::HashMap::with_capacity_and_hasher(
                RULES.len(),
                Default::default(),
            );
            for (p, r) in RULES.iter().enumerate() {
                if let Ok(p) = u16::try_from(p) {
                    m.entry(r.id).or_insert(p);
                }
            }
            m
        })
        .get(id)
        .copied()
}

/// JS: issues.length >= 2000 – danach keine weiteren Befunde.
pub const MAX_ISSUES: usize = 2000;
/// contract.rs: höchstens CORE_LIMITS.evidence_items Merkmale je Befund.
pub const MAX_EVIDENCE: usize = 16;
/// contract.rs: u32::MAX bedeutet "keine Einfuegeposition".
pub const NO_INSERTION: u32 = u32::MAX;

/// Abschaltmaske der Regeln beliebiger Breite (Maskenformat OGM2, SCHNITTSTELLEN.md §2a): Bit i = Regel i abgeschaltet.
/// Wort k enthält die Regeln 32k bis 32k+31 (Bit i % 32); fehlende Wörter gelten als nicht abgeschaltet.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SwitchOff {
    woerter: Vec<u32>,
}

impl SwitchOff {
    /// Keine Regel abgeschaltet (Zustand nach init).
    pub fn no() -> Self {
        SwitchOff {
            woerter: Vec::new(),
        }
    }

    /// Bestandsmaske aus den Bits 0 bis 63 (lo, hi des Exports check und der Aufrufe mit u64-Maske).
    pub fn from_u64(maske: u64) -> Self {
        SwitchOff {
            woerter: vec![maske as u32, (maske >> 32) as u32],
        }
    }

    /// Maske aus bereits geprüften OGM2-Wörtern.
    pub fn aus_woertern(woerter: Vec<u32>) -> Self {
        SwitchOff { woerter }
    }

    /// Ist Regel `regel` abgeschaltet? Jeder Index ist zulässig; ab Index 64 wird nichts still verworfen.
    pub fn is_from(&self, regel: u16) -> bool {
        let i = regel as usize;
        self.woerter
            .get(i / 32)
            .is_some_and(|wort| (*wort >> (i % 32)) & 1 == 1)
    }

    /// Sind alle Regeln von `von` bis `bis` (exklusiv) abgeschaltet? Grundlage der Familien-Schnellabschaltung.
    pub fn range_from(&self, von: usize, to: usize) -> bool {
        (von..to).all(|i| self.is_from(i as u16))
    }
}

/// Regelanzahl des Kerns (rule_table; Grundlage der Maske).
pub fn rule_count() -> usize {
    RULES.len()
}

/// Regel-IDs in Indexreihenfolge, LF-verbunden ohne abschließendes LF (Text von rule_table).
pub fn rule_table_text() -> String {
    RULES.iter().map(|r| r.id).collect::<Vec<&str>>().join("\n")
}

/// FNV-1a 64 Bit über die Bytes (Offsetbasis 0xcbf29ce484222325, Primzahl 0x100000001b3).
pub fn fnv1a64(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
        (h ^ u64::from(*b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

/// Regeltabellen-Hash: FNV-1a 64 über die UTF-8-Bytes der LF-verbundenen Regel-IDs (SCHNITTSTELLEN.md §2a).
pub fn rule_table_hash() -> u64 {
    fnv1a64(rule_table_text().as_bytes())
}

/// Liest eine Regelmaske OGM2 (little-endian: Magie, u32 ruleCount, u64 ruleTableHash, je ⌈n/32⌉ u32-Wörter).
/// `anzahl` und `tabellen_hash` sind die Werte des Kerns. Rückgabe: Abschaltung oder Fehlercode nach contract::mask_code:
/// −20 Format (Magie, Länge), −21 Regelanzahl, −22 Regeltabellen-Hash, −23 Füllbits (Bits ≥ ruleCount) gesetzt.
/// W7-GrammatikEngine (Fassung 2.1, Review F2-Nachprüfung): OGF1 kodiert den Regelindex als u16. Höchstens 65.536 Regeln
/// (Indizes 0–65.535); größere Tabellen bzw. Masken werden vor Verwendung abgewiesen.
pub const MAX_RULES: usize = 65_536;

pub fn maske_v2_lesen(buf: &[u8], anzahl: usize, tabellen_hash: u64) -> Result<SwitchOff, i32> {
    if buf.len() < 16 || buf[0..4] != MASKE_V2_MAGIC[..] {
        return Err(mask_code::FORMAT);
    }
    let n = u32::from_le_bytes([buf[4], buf[5], buf[6], buf[7]]) as usize;
    if n > MAX_RULES || anzahl > MAX_RULES {
        return Err(mask_code::RULE_COUNT);
    }
    let hash = u64::from_le_bytes([
        buf[8], buf[9], buf[10], buf[11], buf[12], buf[13], buf[14], buf[15],
    ]);
    let worte = n.div_ceil(32);
    if worte.checked_mul(4).and_then(|b| b.checked_add(16)) != Some(buf.len()) {
        return Err(mask_code::FORMAT);
    }
    if n != anzahl {
        return Err(mask_code::RULE_COUNT);
    }
    if hash != tabellen_hash {
        return Err(mask_code::TABLE_HASH);
    }
    let woerter: Vec<u32> = buf[16..]
        .chunks_exact(4)
        .map(|c| u32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();
    let rest = n % 32;
    if let Some(letzt) = woerter.last() {
        if rest != 0 && *letzt >> rest != 0 {
            return Err(mask_code::FILL_BITS);
        }
    }
    Ok(SwitchOff::aus_woertern(woerter))
}

/// Regeldeklarationen (CONTEXT-SCHNITTSTELLEN.md §2 Frage 4). `norm_ref` is generated from `normShort` of
/// rules-metadata.mjs (tools/norm-references/generate-rule-norm-ref.mjs); never edit it by hand.
pub static RULES: &[RuleDecl] = &[
    RuleDecl {
        id: "DB-DE-COMMA-0001",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 70",
    },
    RuleDecl {
        id: "DB-DE-COMMA-0002",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 71 E2",
    },
    RuleDecl {
        id: "DB-DE-COMMA-0003",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 71 E2",
    },
    RuleDecl {
        id: "DB-DE-COMMA-0004",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "DB-DE-COMMA-0005",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "DB-DE-COMMA-0006",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "DB-DE-AGREE-0001",
        version: 5,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "Kongruenzheuristik",
    },
    RuleDecl {
        id: "DB-DE-AGREE-0002",
        version: 3,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "Kongruenzheuristik",
    },
    RuleDecl {
        id: "DB-DE-AGREE-0003",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "Koordinationsheuristik",
    },
    // >>> Familienbloecke Stufe 2: je Aufgabe genau ein markierter Block in dieser Reihenfolge, nur anhaengen.
    // >>> KONGRUENZ (M2-D3)
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0001",
        version: 8,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 95",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0002",
        version: 5,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 24",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0003",
        version: 3,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 95",
    },
    // M3-D9 (vorbehaltlich C0): Regel 0004 am Blockende, ohne Änderung des Vertrags.
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0004",
        version: 6,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 24",
    },
    // <<< KONGRUENZ
    // >>> KOMMA (M2-D4)
    RuleDecl {
        id: "OG-DE-KOMMA-0001",
        version: 6,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0002",
        version: 4,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0003",
        version: 7,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0004",
        version: 5,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0005",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0006",
        version: 5,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 79 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0007",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    // M4-D13 (vorbehaltlich C0): Regeln 0008 bis 0012 am Blockende, nur angehängt.
    RuleDecl {
        id: "OG-DE-KOMMA-0008",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 72 E1, § 72 E2",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0009",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 70 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0010",
        version: 4,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 72 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0011",
        version: 3,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0012",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "",
    },
    // <<< KOMMA
    // >>> KONTEXT (M2-D5)
    RuleDecl {
        id: "OG-DE-KONTEXT-0001",
        version: 3,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 Wörterverzeichnis „dass“",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0002",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 Wörterverzeichnis „dass“",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0003",
        version: 3,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 Wörterverzeichnis „seid“, „seit“",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0004",
        version: 4,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 Wörterverzeichnis „seid“, „seit“",
    },
    // M4-D11 (vorbehaltlich C0): Regeln 0005 bis 0008 am Blockende.
    RuleDecl {
        id: "OG-DE-KONTEXT-0005",
        version: 2,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 83",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0006",
        version: 2,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 Wörterverzeichnis „war“",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0007",
        version: 2,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 29",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0008",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 65",
    },
    // <<< KONTEXT
    // >>> KASUS/VERB (M2-D6)
    RuleDecl {
        id: "OG-DE-KASUS-0001",
        version: 5,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 44-51",
    },
    RuleDecl {
        id: "OG-DE-VERB-0001",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 43-48",
    },
    RuleDecl {
        id: "OG-DE-VERB-0002",
        version: 3,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 42-47",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0002",
        version: 4,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 42-48",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0003",
        version: 8,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 68",
    },
    RuleDecl {
        id: "OG-DE-VERB-0003",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 32, 38, 43-47",
    },
    RuleDecl {
        id: "OG-DE-VERB-0004",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 45",
    },
    RuleDecl {
        id: "OG-DE-VERB-0005",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 34",
    },
    // <<< KASUS/VERB
    // >>> ZEICHEN (M4-D12)
    RuleDecl {
        id: "OG-DE-ZEICHEN-0001",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 77 E1, § 77 Hinweis",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0002",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 69 E1",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0003",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 76",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0004",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 75 E1",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0005",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 67",
    },
    // GL-2a (vorbehaltlich C0): am Blockende angehängt, keine Umnummerierung der Regeln 0001 bis 0005.
    RuleDecl {
        id: "OG-DE-ZEICHEN-0006",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 54(1), § 75 E3",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0007",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 75 E1",
    },
    // GL-2a (Runde 1, vorbehaltlich C0): neue Regeln 0008 bis 0012, am Blockende angehängt.
    RuleDecl {
        id: "OG-DE-ZEICHEN-0008",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 81(3)",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0009",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 80",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0010",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 79 E1",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0011",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 79 E2",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0012",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 82",
    },
    // <<< ZEICHEN
    // >>> ORTHO-KONTEXT (GL-3)
    RuleDecl {
        id: "OG-DE-ORTHO-0001",
        version: 9,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 54",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0002",
        version: 3,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(2), § 37(2)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0003",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 55, § 56(3)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0004",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 65",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0005",
        version: 3,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 34",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0006",
        version: 3,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 34",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0007",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 40(2), § 40(3)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0008",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 56",
    },
    // <<< ORTHO-KONTEXT
    // >>> GL-2b (vorbehaltlich C0, G24): Nominalflexion, Apposition und Rektion nach der eigenen Valenzliste; nur angehängt.
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0005",
        version: 3,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 18",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0008",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 80, 68",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0004",
        version: 3,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 68",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0005",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 43–48",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0006",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "GL-4 Valenz",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0007",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "GL-4 Adjektiv",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0008",
        version: 3,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "grammis K-07",
    },
    // <<< GL-2b
    // >>> GL-2c (vorbehaltlich C0, G24): Ersatzinfinitiv nach Modalverb (08.26), Verbzweit- und Verbletztstellung (11.22, 11.24); nur angehängt.
    RuleDecl {
        id: "OG-DE-VERB-0006",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "grammis: Ersatzinfinitiv, Satzklammer und Stellungsfelder",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0001",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "grammis: Satzklammer und Stellungsfelder",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0002",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "grammis: Satzklammer und Stellungsfelder",
    },
    // <<< GL-2c
    // >>> GL-7b (vorbehaltlich C0, G24): Mehrwortfälle ORTHO (03.24, 04.25, 04.29, 04.31, 04.16, 04.23, 04.02); nur angehängt.
    RuleDecl {
        id: "OG-DE-ORTHO-0009",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0010",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 82(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0011",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 82 E2",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0012",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 36(1.2), § 36(1.6)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0013",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 Wörterverzeichnis „hinterher“",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0014",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 60",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0015",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "",
    },
    // <<< GL-7b
    // >>> RA (Restpaket Grammatik, Fachurteil G27): am Tabellenende angehängt, damit alle bisherigen Indizes gleich bleiben.
    RuleDecl {
        id: "OG-DE-VERB-0007",
        version: 3,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "Fachurteil G27",
    },
    // <<< RA
    // >>> GL-R (Recall-Ausbau mit dem Konsistenzlöser, G24/G26/G27): nur angehängt. Bezug: Fachurteil (G27, Opus-Prüfung offen)
    // und die Präpositionsliste DEUGRA S. 68 (KASUS-0003/0004).
    RuleDecl {
        id: "OG-DE-KASUS-0009",
        version: 5,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 68, GL-R",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0006",
        version: 4,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 24, 95, GL-R",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0007",
        version: 4,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "GL-R (G27)",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0010",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "GL-R (G27)",
    },
    // <<< GL-R
    // >>> GL-5 (vorbehaltlich C0, G24): Hinweisfamilie HINWEIS (A-H, Befundart Hint) und Stilfamilie STIL (C-S, Befundart Style); nur angehängt.
    RuleDecl {
        id: "OG-DE-HINWEIS-0001",
        version: 1,
        family: "HINWEIS",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 34 E7",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0002",
        version: 1,
        family: "HINWEIS",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 56 E2",
    },
    RuleDecl {
        id: "OG-DE-STIL-0001",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 09.06",
    },
    RuleDecl {
        id: "OG-DE-STIL-0003",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 04.20",
    },
    RuleDecl {
        id: "OG-DE-STIL-0004",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis PM 2",
    },
    RuleDecl {
        id: "OG-DE-STIL-0005",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis PM 2",
    },
    RuleDecl {
        id: "OG-DE-STIL-0007",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 07.48",
    },
    RuleDecl {
        id: "OG-DE-STIL-0008",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 11.42",
    },
    RuleDecl {
        id: "OG-DE-STIL-0011",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.21",
    },
    RuleDecl {
        id: "OG-DE-STIL-0012",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.22",
    },
    RuleDecl {
        id: "OG-DE-STIL-0013",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.23",
    },
    RuleDecl {
        id: "OG-DE-STIL-0014",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.26",
    },
    RuleDecl {
        id: "OG-DE-STIL-0015",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.27",
    },
    RuleDecl {
        id: "OG-DE-STIL-0016",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.29",
    },
    RuleDecl {
        id: "OG-DE-STIL-0017",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.30",
    },
    RuleDecl {
        id: "OG-DE-STIL-0018",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.31",
    },
    // >>> GL-5 Runde 2 (vorbehaltlich C0, G27): Hinweise HINWEIS-0003 bis -0009 und Stile STIL-0019 bis -0025; nur angehängt.
    RuleDecl {
        id: "OG-DE-HINWEIS-0003",
        version: 1,
        family: "HINWEIS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "Hinweis 16.23",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0004",
        version: 1,
        family: "HINWEIS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "Hinweis 02.05",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0005",
        version: 1,
        family: "HINWEIS",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "Hinweis 16.07",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0006",
        version: 1,
        family: "HINWEIS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "Hinweis 16.09",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0007",
        version: 2,
        family: "HINWEIS",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 70 E2",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0008",
        version: 1,
        family: "HINWEIS",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 70 E2",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0009",
        version: 1,
        family: "HINWEIS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "Hinweis 11.41",
    },
    RuleDecl {
        id: "OG-DE-STIL-0019",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.25",
    },
    RuleDecl {
        id: "OG-DE-STIL-0020",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 18.25",
    },
    RuleDecl {
        id: "OG-DE-STIL-0021",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.17",
    },
    RuleDecl {
        id: "OG-DE-STIL-0022",
        version: 2,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.18",
    },
    RuleDecl {
        id: "OG-DE-STIL-0023",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.28",
    },
    RuleDecl {
        id: "OG-DE-STIL-0024",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.24",
    },
    RuleDecl {
        id: "OG-DE-STIL-0025",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis 17.20",
    },
    // <<< GL-5
    // >>> RP-K (Restpaket Kern, Fachurteil G27): nur angehängt, Reihenfolge wie rules-metadata.mjs.
    RuleDecl {
        id: "OG-DE-KASUS-0011",
        version: 3,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "DEUGRA S. 68, RP-K",
    },
    // <<< RP-K
    // >>> J-1 (Gruppe B: Typografie, Zeichen, Wiederholung; nur angehängt, Reihenfolge wie rules-metadata.mjs; Herkunft je Regel G30).
    RuleDecl {
        id: "OG-DE-ZEICHEN-0013",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "J-0 WHITESPACE_RULE",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0014",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "J-0 COMMA_PARENTHESIS_WHITESPACE",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0015",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "J-0 DE_SENTENCE_WHITESPACE",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0016",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "J-0 DE_DOUBLE_PUNCTUATION",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0017",
        version: 9,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "J-0 DE_UNPAIRED_QUOTES",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0018",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "J-0 DE_DASH",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0016",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0017",
        version: 3,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "J-0 GERMAN_WORD_REPEAT_RULE",
    },
    RuleDecl {
        id: "OG-DE-STIL-0026",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis J-0",
    },
    RuleDecl {
        id: "OG-DE-STIL-0027",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "Stilhinweis J-0",
    },
    // <<< J-1
    // >>> B-G1 (vorbehaltlich C0, G24): Lage, Verschmelzung, Kopula, es gibt, Reflexiv, Doppelbegleiter; nur angehängt.
    RuleDecl {
        id: "OG-DE-KASUS-0012",
        version: 4,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "grammis K-07, G27",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0013",
        version: 3,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G2-050",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0014",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G2-036",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0015",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G2-037",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0016",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G2-042",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0009",
        version: 4,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-009",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0017",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G2-035",
    },
    // <<< B-G1
    // >>> B-E1 BEGIN (generiert, nicht von Hand ändern)
    // B-E1 (Katalog Teil E, Kernregeln): angehängte Regeln, Reihenfolge fest (append-only).
    RuleDecl {
        id: "OG-DE-KOMMA-0013",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-095",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0014",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-097",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0015",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-038",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0016",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-041",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0017",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-071",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0018",
        version: 4,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-040",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0019",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-034",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0020",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-037",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0021",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-043",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0022",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E4",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0023",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-064",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0024",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-065",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0025",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-026",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0026",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-056",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0019",
        version: 3,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-007",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0020",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-008",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0021",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-010",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0022",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-013",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0023",
        version: 3,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-101",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0024",
        version: 3,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-120",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0025",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-125",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0026",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 80",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0027",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 80",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0028",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-114",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0029",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 80",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0030",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-092",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0031",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-122",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0032",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-084",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0033",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-083",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0034",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-117",
    },
    RuleDecl {
        id: "OG-DE-STIL-0028",
        version: 1,
        family: "STIL",
        category: "STYLE",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-012",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0011",
        version: 2,
        family: "HINWEIS",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-098",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0012",
        version: 1,
        family: "HINWEIS",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-099",
    },
    // >>> B-E1 END
    // >>> B-G1b (vorbehaltlich C0, G24): Mengenwörter, dessen/deren, Mischtyp -ns, Dativ Plural, Großzahlen, substantivierte
    // Adjektive, Ländernamen, Herr-Titel (RK-G1-004, -006, -021, -024, -055, -062, -030, -043); nur angehängt.
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0010",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-004",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0011",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-006",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0012",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-021",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0013",
        version: 3,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "G27, RK-G1-024",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0014",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-055",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0015",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-062",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0016",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-030",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0017",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-043",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0018",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-051",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0019",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27, RK-G1-029",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0020",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "G27, RK-G1-024",
    },
    // <<< B-G1b
    // >>> B-E2 BEGIN (Katalog Teil E, Runde 2): angehängte Regeln, Reihenfolge fest (append-only).
    RuleDecl {
        id: "OG-DE-HINWEIS-0013",
        version: 2,
        family: "HINWEIS",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-010",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0014",
        version: 1,
        family: "HINWEIS",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-100",
    },
    RuleDecl {
        id: "OG-DE-HINWEIS-0015",
        version: 1,
        family: "HINWEIS",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-057",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0035",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-072",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0036",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-086",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0037",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-005",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0027",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-021",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0028",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-027",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0029",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-036",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0030",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0031",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0032",
        version: 3,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-050",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0033",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-051",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0034",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-025",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0035",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-060",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0036",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-E-059",
    },
    // >>> B-E2 END
    // >>> B-G2a (vorbehaltlich C0, G24/G26/G34): Präpositionalobjekt-Kasus (RK-G2-020 bis -022).
    RuleDecl {
        id: "OG-DE-KASUS-0018",
        version: 5,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "G27, RK-G2-020",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0019",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0019",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0020",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0020",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0021",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0021",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0022",
        version: 3,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0022",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0024",
        version: 4,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0024",
    },
    // <<< B-G2a
    // >>> B-D1 BEGIN (Katalog Teil D, Groß- und Kleinschreibung, Kernregeln): angehängte Regeln, Reihenfolge wie RULES (append-only).
    RuleDecl {
        id: "OG-DE-ORTHO-0018",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 55(6)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0019",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 55",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0020",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 56(3)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0021",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 56",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0022",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 56(5)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0023",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 55",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0024",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 56(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0025",
        version: 5,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0026",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0027",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 58(2)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0028",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0029",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 55(5)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0030",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 56 E5",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0031",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 55",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0032",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0033",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0034",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(5)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0035",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 61",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0036",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 63(3)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0037",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0038",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 66",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0039",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-D-031",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0040",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 55",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0041",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 54",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0042",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 72 Hinweis",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0043",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-D-004a",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0044",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-D-041c",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0045",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 37(1.1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0046",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 55(4)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0047",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 57(1)",
    },
    // >>> B-D1 END
    // >>> B-G3 BEGIN (vorbehaltlich C0, G24/G26/G27/G34): Verbformen (RK-G3-001 bis -049) und Kongruenz (RK-G4-009/010/012/016); nur angehängt.
    RuleDecl {
        id: "OG-DE-VERB-0008",
        version: 3,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0008",
    },
    RuleDecl {
        id: "OG-DE-VERB-0009",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0009",
    },
    RuleDecl {
        id: "OG-DE-VERB-0010",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0010",
    },
    RuleDecl {
        id: "OG-DE-VERB-0011",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0011",
    },
    RuleDecl {
        id: "OG-DE-VERB-0012",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0012",
    },
    RuleDecl {
        id: "OG-DE-VERB-0013",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0013",
    },
    RuleDecl {
        id: "OG-DE-VERB-0014",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0014",
    },
    RuleDecl {
        id: "OG-DE-VERB-0015",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0015",
    },
    RuleDecl {
        id: "OG-DE-VERB-0016",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0016",
    },
    RuleDecl {
        id: "OG-DE-VERB-0017",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0017",
    },
    RuleDecl {
        id: "OG-DE-VERB-0018",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0018",
    },
    RuleDecl {
        id: "OG-DE-VERB-0019",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0019",
    },
    RuleDecl {
        id: "OG-DE-VERB-0020",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0020",
    },
    RuleDecl {
        id: "OG-DE-VERB-0021",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0021",
    },
    RuleDecl {
        id: "OG-DE-VERB-0022",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0022",
    },
    RuleDecl {
        id: "OG-DE-VERB-0023",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0023",
    },
    RuleDecl {
        id: "OG-DE-VERB-0024",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0024",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0021",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0021",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0022",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0022",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0023",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0023",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0024",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0024",
    },
    // <<< B-G3
    // >>> B-A1 BEGIN (Verwechslungen Wortart/Satzbau, Katalog A5/A6, Weg K, Fachurteil G27; vorbehaltlich C0)
    RuleDecl {
        id: "OG-DE-KONTEXT-0009",
        version: 2,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-033",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0010",
        version: 2,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-035",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0011",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-036",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0012",
        version: 2,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-037",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0013",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-037",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0014",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-037",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0015",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-038",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0016",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-038",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0017",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-038",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0018",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-038",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0019",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-038",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0020",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-038",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0021",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-038",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0022",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-052",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0023",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-052",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0024",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-052",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0025",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-070",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0026",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-072",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0027",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-095",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0028",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-099",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0029",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-114",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0030",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-115",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0031",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-116",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0032",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-119",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0033",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-122",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0034",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-123",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0035",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-127",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0036",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-135",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0037",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-136",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0038",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-061",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0039",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-075",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0040",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-097",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0041",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-108",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0042",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "RK-A-138",
    },
    // >>> B-A1 END
    // >>> P1 BEGIN (Paket 1 „Drei Grundfälle“, Leitfaden PAKET1-GRUNDFAELLE-LEITFADEN §2; vorbehaltlich C0)
    RuleDecl {
        id: "OG-DE-KONTEXT-0043",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "G27",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0025",
        version: 4,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "G27",
    },
    // >>> P1 END
    // >>> P2a (K9, Paket 2a): Verb, Partizip, Adjektiv oder Adverb mitten im Satz großgeschrieben (ortho/k9.rs)
    RuleDecl {
        id: "OG-DE-ORTHO-0048",
        version: 4,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "G27",
    },
    // >>> P2a END
    // >>> P3a (K16, Paket 3a): Partikel mit Partizip II (ortho/partikel.rs) und „irgend“ + Folgewort (ortho/partikel.rs)
    RuleDecl {
        id: "OG-DE-ORTHO-0049",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 34",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0050",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 39",
    },
    // >>> P3a END
    // >>> P5 (K21, Paket 5): Komparativ + „wie“ statt „als“ (kontext/wie_als.rs)
    RuleDecl {
        id: "OG-DE-KONTEXT-0044",
        version: 2,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Komparativ: als statt wie",
    },
    // >>> P5 END
    // >>> P7a BEGIN (Paket 7a, Leitfaden PAKET7-LEITFADEN; K54, K57, K61, K70; vorbehaltlich C0)
    RuleDecl {
        id: "OG-DE-KASUS-0025",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0025",
    },
    RuleDecl {
        id: "OG-DE-VERB-0025",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0025",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0026",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0026",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0027",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0027",
    },
    // >>> P7a END
    // >>> P7b (K69, K34): -weise getrennt und Lexikonkompositum getrennt (ortho/paket7b.rs)
    RuleDecl {
        id: "OG-DE-ORTHO-0051",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 39(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0052",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 37(1)",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0038",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0045",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G8-012",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0046",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G8-004",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0037",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 70",
    },
    // >>> P7b END
    // >>> P13 BEGIN (Paket 13, Ziel B Lernerkorpora; families/p13.rs)
    RuleDecl {
        id: "OG-DE-KASUS-0026",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0026",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0038",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 71",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0028",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence"],
        norm_ref: "KONGRUENZ-0028",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0039",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    // >>> P13 END
    // >>> P16 BEGIN (Paket 16, Ziel B Kongruenz und Kasus auf Lernertexten; families/kasus/akkverb.rs)
    RuleDecl {
        id: "OG-DE-KASUS-0027",
        version: 4,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0027",
    },
    // >>> P16 END
    // >>> P18B BEGIN (Paket 18 Teil B, Kommas, Zeichen, Schreibung; families/komma/p18b.rs)
    RuleDecl {
        id: "OG-DE-KOMMA-0040",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0041",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0042",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0043",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 71",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0044",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0045",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 72",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0047",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA dass/das",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0053",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 39(1), § 39 E2",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0054",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 34",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0001",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 57",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0002",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 54",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0048",
        version: 2,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 Wörterverzeichnis „seid“, „seit“, „wider“, „wieder“",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0039",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 79",
    },
    // >>> P18B END
    // >>> P18A BEGIN (Paket 18 Teil A, Ziel B Kasus, Präpositionen, Verben, Kongruenz; families/kasus/p18a_*.rs, families/p18a.rs)
    RuleDecl {
        id: "OG-DE-KASUS-0028",
        version: 7,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0028",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0029",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KASUS-0029",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0029",
        version: 4,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0029",
    },
    RuleDecl {
        id: "OG-DE-VERB-0026",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0026",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0030",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0030",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0031",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "KONGRUENZ-0031",
    },
    // >>> P18A END
    // >>> P19B BEGIN (Paket 19 Teil B, Zeichen, Kommas, Groß/Klein, Bindestrich; families/zeichen/p19b.rs, families/ortho/p19b.rs)
    RuleDecl {
        id: "OG-DE-ZEICHEN-0040",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 69",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0041",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0042",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 76",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0046",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0055",
        version: 4,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 40(2), § 44(1), § 50",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0056",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 39",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0057",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 34, § 37(2)",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0003",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 37(1.1)",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0004",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 61",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0047",
        version: 5,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 71",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0049",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0043",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0044",
        version: 4,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 80",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0048",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 72",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0005",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 54",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0049",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 72 E1",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0045",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 81(2)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0058",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "",
    },
    // >>> P19B END
    // >>> P19A BEGIN (Paket 19 Teil A, Satzbau, Pronomen, Kasus, Verben, Funktionswörter; families/p19a*.rs)
    RuleDecl {
        id: "OG-DE-STELLUNG-0003",
        version: 2,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "grammis: Satzklammer und Stellungsfelder",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0004",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "grammis 4473",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0005",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "grammis: Satzklammer und Stellungsfelder",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0006",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G1-009",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0030",
        version: 3,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 44",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0031",
        version: 3,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 42",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0032",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "",
    },
    RuleDecl {
        id: "OG-DE-VERB-0027",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G3-034",
    },
    RuleDecl {
        id: "OG-DE-VERB-0028",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G3-045",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0033",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Rektion",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0034",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Rektion",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0035",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Rektion",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0036",
        version: 4,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G2-037",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0037",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 29",
    },
    RuleDecl {
        id: "OG-DE-VERB-0029",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 41",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0032",
        version: 4,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G6-001",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0033",
        version: 3,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G4-016",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0038",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Grammatik",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0039",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 29",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0050",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Grammatik",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0051",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Grammatik",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0052",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Grammatik",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0053",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Grammatik",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0054",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Grammatik",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0034",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G6-001",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0035",
        version: 5,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G6-001",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0036",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Grammatik",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0037",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G4-009",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0055",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 83",
    },
    RuleDecl {
        id: "OG-DE-VERB-0030",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RK-G3-046",
    },
    // >>> P19A END
    // >>> P6 (RK24-P6, ZEICHEN): am Tabellenende angehängt (append-only, keine Umnummerierung).
    RuleDecl {
        id: "OG-DE-ZEICHEN-0046",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 77 E1",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0047",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "Maßeinheiten ohne Punkt",
    },
    RuleDecl {
        id: "OG-DE-ZEICHEN-0048",
        version: 1,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Komma nach Interjektion",
    },
    // >>> P1RED BEGIN (RK24-Pilot P1, direkte Rede und Anrede)
    RuleDecl {
        id: "OG-DE-KOMMA-0050",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 79",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0051",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0006",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 66",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0056",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 65",
    },
    RuleDecl {
        id: "OG-DE-KONTEXT-0057",
        version: 1,
        family: "KONTEXT",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Höflichkeitsform",
    },
    // >>> P1RED END
    // >>> P4KAS BEGIN (RK24-P4, Kasus und Kongruenz nach Satzgliedfunktion; families/p4kas.rs)
    RuleDecl {
        id: "OG-DE-KASUS-0040",
        version: 3,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "G27, grammis",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0041",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Rektion",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0042",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Apposition",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0043",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 44",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0044",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 42",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0045",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Mengenangaben",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0038",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 95",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0039",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 95",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0040",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 95",
    },
    // >>> P4KAS END
    // >>> P13SUBST BEGIN (Paket 13 SUBST, RK24-P4-P13-LEITFADEN; families/ortho/p13subst.rs; append-only)
    RuleDecl {
        id: "OG-DE-ORTHO-0060",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 57",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0010",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0011",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 57(1)",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0012",
        version: 3,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 57(4)",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0013",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 57",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0014",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 43",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0015",
        version: 5,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 57(1)",
    },
    // >>> P13SUBST END
    // >>> P10 RK-DATIV BEGIN (RK24-P10, Rektion mit Dativ und Richtung): am Tabellenende angehängt (append-only, IDs ab KASUS-0050).
    RuleDecl {
        id: "OG-DE-KASUS-0050",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Rektion",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0051",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Rektion",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0052",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Rektion",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0053",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden Rektion",
    },
    // >>> P10 RK-DATIV END
    // >>> P3KOMMA BEGIN (RK24 P3 KOMMA-SATZ)
    RuleDecl {
        id: "OG-DE-KOMMA-0060",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 70",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0061",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 71",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0062",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 70",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0063",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0064",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0065",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 71",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0066",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 72",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0067",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 72",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0068",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 74",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0069",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 67",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0070",
        version: 3,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 69 E1",
    },
    // >>> P3KOMMA END
    // >>> P5NEBENSATZ BEGIN (RK24 P5 NEBENSATZ)
    RuleDecl {
        id: "OG-DE-STELLUNG-0010",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "grammis: Satzklammer und Stellungsfelder",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0011",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "grammis denn",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0012",
        version: 2,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "grammis indirekter Fragesatz",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0013",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "grammis Konzessivsatz",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0014",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0015",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0016",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0080",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    // >>> P5NEBENSATZ END
    // >>> P11GROSS BEGIN (RK24-P5-P11 GROSS-NAMEN, families/ortho/p11gross.rs; append-only, IDs ab GROSS-0020)
    RuleDecl {
        id: "OG-DE-GROSS-0020",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27 (Anrede)",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0021",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27 (Farbe)",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0022",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27 (Fügung)",
    },
    RuleDecl {
        id: "OG-DE-GROSS-0023",
        version: 3,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27 (Name)",
    },
    // >>> P11GROSS END
    // >>> P7KOMMAINF BEGIN (RK24 P7 KOMMA-INF; append-only, IDs ab KOMMA-0090)
    RuleDecl {
        id: "OG-DE-KOMMA-0090",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0091",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0092",
        version: 2,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0093",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0094",
        version: 5,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73 E1",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0095",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73 E4",
    },
    // >>> P7KOMMAINF END
    // >>> P12WORT BEGIN (RK24-P7-P12-LEITFADEN, Paket P12 WORTBILDUNG; families/ortho/p12wort.rs; append-only, IDs ab ORTHO-0080)
    RuleDecl {
        id: "OG-DE-ORTHO-0080",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 40(3)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0081",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 40(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0082",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 50",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0083",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 44(1)",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0084",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 39",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0085",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 34(3)",
    },
    // >>> P12WORT END
    // >>> P14FLEX BEGIN (RK24-P14 FLEX; families/kongruenz/p14.rs; append-only, IDs ab KONGRUENZ-0050)
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0050",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "G27, RK-G5-001",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0051",
        version: 2,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "G27, RK-G5-002",
    },
    // >>> P14FLEX END
    // >>> RK24P15 BEGIN (RK24-P15 VERB-PART, Katalog G2-010 und G2-013; families/rk24p15.rs; append-only, IDs ab VERB-0040)
    RuleDecl {
        id: "OG-DE-VERB-0040",
        version: 8,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Perfekt: Hilfsverb mit Partizip II",
    },
    // >>> RK24P15 END
    // >>> P9WORT (RK24-P9, Leitfaden P9): OG-DE-ORTHO-0090 (ORTH-D-018) am Blockende, append-only.
    RuleDecl {
        id: "OG-DE-ORTHO-0090",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 62",
    },
    // >>> P9WORT END
    // >>> RK24P19 BEGIN (RK24-P19 VERB-MODUS, Katalog G2-020; families/rk24p19.rs; append-only, IDs ab VERB-0060)
    RuleDecl {
        id: "OG-DE-VERB-0060",
        version: 3,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "VERB-0060",
    },
    // >>> RK24P19 END
    // >>> P1B BEGIN (W7.5 Phase 1b; satz/nachlauf.rs; Schattenregel, im Produkt über ORTHOS_MODUS_AUS abgeschaltet; append-only)
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0060",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 95",
    },
    // >>> P1B END
    // >>> RK24P13R BEGIN (RK24-P13R Substantivierung, Katalog ORTH-D-013; families/ortho/p13subst.rs; append-only)
    RuleDecl {
        id: "OG-DE-GROSS-0016",
        version: 2,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "",
    },
    // >>> RK24P13R END
    // >>> RK24P18 BEGIN (RK24-P18 PRONOMEN, append-only)
    RuleDecl {
        id: "OG-DE-KASUS-0054",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0055",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0056",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0057",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    // >>> RK24P18 END
    // >>> RK24P17 BEGIN (RK24-P17 SATZBAU; families/ortho/p17satz.rs; append-only, hinter OG-DE-GROSS-0016)
    RuleDecl {
        id: "OG-DE-STELLUNG-0020",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0021",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-VERB-0070",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-VERB-0071",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-VERB-0072",
        version: 2,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0060",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-VERB-0073",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    RuleDecl {
        id: "OG-DE-VERB-0074",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Fachurteil G27",
    },
    // >>> RK24P17 END
    // >>> RK24REST BEGIN (RK24-REST Stufe B; families/ortho/rest.rs; append-only)
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0061",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Prädikativ ungebeugt",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0091",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 44",
    },
    RuleDecl {
        id: "OG-DE-ORTHO-0092",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 44",
    },
    RuleDecl {
        id: "OG-DE-KOMMA-0096",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 72",
    },
    RuleDecl {
        id: "OG-DE-VERB-0075",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Konditionalsatz",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0061",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "n-Deklination",
    },
    RuleDecl {
        id: "OG-DE-VERB-0076",
        version: 1,
        family: "VERB",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Futur I und II",
    },
    // >>> RK24REST END
    // >>> NAMES BEGIN (package NAMES stage B; families/ortho/names.rs; append-only)
    RuleDecl {
        id: "OG-DE-GROSS-0024",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 60(1)",
    },
    // >>> NAMES END
    // >>> GRAMMAR-GAPS BEGIN (GRAMMATIK-LUECKEN stage B; families/grammar_gaps; append-only)
    RuleDecl {
        id: "OG-DE-KASUS-0062",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0063",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0064",
        version: 1,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-KASUS-0065",
        version: 2,
        family: "KASUS",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0062",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0063",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    RuleDecl {
        id: "OG-DE-STELLUNG-0022",
        version: 1,
        family: "STELLUNG",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "Duden",
    },
    // >>> GRAMMAR-GAPS END
    // >>> AGREEMENT-DISTANCE BEGIN (KONGRUENZ-ABSTAND, families/agreement_distance.rs)
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0064",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 95",
    },
    RuleDecl {
        id: "OG-DE-KONGRUENZ-0065",
        version: 1,
        family: "KONGRUENZ",
        category: "GRAMMAR",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "DEUGRA S. 95",
    },
    // >>> AGREEMENT-DISTANCE END
    // >>> QG2 BEGIN (Roman-Quercheck, Apostroph statt einfachem unterem Anführungszeichen, families/zeichen/apostroph_anfuehrung.rs)
    RuleDecl {
        id: "OG-DE-ZEICHEN-0049",
        version: 2,
        family: "ZEICHEN",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence"],
        norm_ref: "RW 2024 § 80(3)",
    },
    // >>> QG2 END
    // >>> QG3 BEGIN (Roman-Quercheck, großgeschriebener Infinitiv in der zu-Infinitivgruppe, families/ortho/p13subst.rs)
    RuleDecl {
        id: "OG-DE-ORTHO-0093",
        version: 1,
        family: "ORTHO-KONTEXT",
        category: "ORTHOGRAPHY",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 57(2)",
    },
    // >>> QG3 END
    // >>> QG4 BEGIN (novel cross-check, hint for a comma between focus particle and subjunction, families/zeichen/focus_comma.rs)
    RuleDecl {
        id: "OG-DE-KOMMA-0097",
        version: 1,
        family: "KOMMA",
        category: "PUNCTUATION",
        depends_on: &["token", "sentence", "lexicon"],
        norm_ref: "RW 2024 § 73 E5",
    },
    // >>> QG4 END
];

/// Sicherheitsklasse aus dem JS-Konfidenzwert in Tausendstel: >= 900 Certain, >= 800 Likely, sonst Ambiguous.
/// Die Schwellen sind fest und dokumentiert; Werte werden nie geschätzt (Konfidenzen je Befundzweig stehen in den Regeln).
pub fn certainty_of(confidence: u16) -> Certainty {
    // GL-2b (GLE-17): 0 = Sicherheit unbekannt (Listeneintrag ohne Belegung); nie „likely“ als Ersatz.
    if confidence == 0 {
        Certainty::Unknown
    } else if confidence >= 900 {
        Certainty::Certain
    } else if confidence >= 800 {
        Certainty::Likely
    } else {
        Certainty::Ambiguous
    }
}

/// Befund vor der Umwandlung in RawFinding (Ersatz und Merkmale wie in den Regeln gebildet).
struct Finding {
    rule: u16,
    start: u32,
    end: u32,
    insertion: u32,
    related: Vec<(u32, u32)>,
    repl: Vec<Replacement>,
    konfidenz: u16,
    evidence: Vec<(String, String)>,
}

/// Merkmalspaar (Schlüssel, Wert) für die Erklärung.
fn ev(k: &str, v: &str) -> (String, String) {
    (k.to_string(), v.to_string())
}

// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0
// Epochen des Projekts (set_epoch in lib.rs): EPOCHE_MODERN ist der Standard nach init; EPOCHE_1996 und EPOCHE_1901 sind die
// historischen Schreibungen. Nur die epochenabhängigen Regeln fragen die Epoche ab.
pub const EPOCHE_MODERN: u8 = 0;
/// Schreibung 1996 (siehe EPOCHE_MODERN).
pub const EPOCHE_1996: u8 = 1;
/// Schreibung 1901 (siehe EPOCHE_MODERN).
pub const EPOCHE_1901: u8 = 2;

/// Laufzustand einer Prüfung: Text und Views nur lesend, Befunde gesammelt. `epoch`: EPOCHE_MODERN, EPOCHE_1996 oder EPOCHE_1901.
struct Ctx<'t, 'l> {
    text: &'t str,
    lex: &'l dyn Lexicon,
    region: Region,
    disabled: SwitchOff,
    epoch: u8,
    out: Vec<RawFinding>,
}

// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0
/// Die einzige Epochenabfrage der epochenabhängigen Regeln (OG-DE-KOMMA-0006 Zweig „!“/„?“, OG-DE-KOMMA-0012,
/// OG-DE-VERB-0005). Außer modern schweigen sie; alle anderen Regeln fragen die Epoche nicht ab.
fn epoche_modern(ctx: &Ctx) -> bool {
    ctx.epoch == EPOCHE_MODERN
}

impl Ctx<'_, '_> {
    /// JS push(): abgeschaltete Regeln und die Befundgrenze verwerfen den Befund.
    fn push(&mut self, b: Finding) {
        self.push_with_kind(b, Kind::Error);
    }

    // F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0
    /// Wie push(), jedoch mit wählbarer Befundart (Error, Option, Hint, Style). Keine Regel stellt jetzt darauf um.
    fn push_with_kind(&mut self, b: Finding, art: Kind) {
        if self.disabled.is_from(b.rule) || self.out.len() >= MAX_ISSUES {
            return;
        }
        let mut evidence = b.evidence;
        evidence.truncate(MAX_EVIDENCE);
        self.out.push(RawFinding {
            rule: b.rule,
            start: b.start,
            end: b.end,
            insertion: b.insertion,
            related: b.related,
            replacements: b.repl,
            kind: art,
            certainty: certainty_of(b.konfidenz),
            evidence,
        });
    }
}

/// Prueft einen Text gegen die neun Regeln. `disabled_mask`: Bit i abgeschaltet = RULES[i] meldet nichts. Epoche modern.
pub fn run(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    disabled_mask: u64,
) -> Vec<RawFinding> {
    run_epoche(text, seg, lex, region, disabled_mask, EPOCHE_MODERN)
}

// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0
/// Wie run, mit der Epoche des Projekts (EPOCHE_MODERN, EPOCHE_1996, EPOCHE_1901). Nur die drei epochenabhängigen Regeln
/// reagieren auf die Epoche; alle übrigen Befunde bleiben unverändert.
pub fn run_epoche(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    disabled_mask: u64,
    epoch: u8,
) -> Vec<RawFinding> {
    run_with(
        text,
        seg,
        lex,
        region,
        &SwitchOff::from_u64(disabled_mask),
        epoch,
    )
}

/// Prüft mit einer Abschaltmaske beliebiger Breite (OGM2, SCHNITTSTELLEN.md §2a). Abgeschaltete Regeln melden nichts;
/// jede andere Regel bleibt erhalten, auch ab Index 64 (CONTEXT-DATENVERTRAG.md §16.3).
pub fn run_with(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    switch_off: &SwitchOff,
    epoch: u8,
) -> Vec<RawFinding> {
    run_intern(text, seg, lex, region, switch_off, epoch, None)
}

/// Gemeinsamer Lauf. `zusatz` (nur Testcode) läuft einmal vor den Sätzen und darf über Ctx::push Befunde melden.
fn run_intern(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    abschaltung: &SwitchOff,
    epoch: u8,
    addition: Option<fn(&mut Ctx, &Segmentation)>,
) -> Vec<RawFinding> {
    // No intermediate state of an earlier check carries over (cache of the epoch detection).
    document::begin_check();
    let mut ctx = Ctx {
        text,
        lex,
        region,
        disabled: abschaltung.clone(),
        epoch,
        out: Vec::new(),
    };
    if let Some(f) = addition {
        f(&mut ctx, seg);
    }
    let mut je_satz: Vec<Vec<usize>> = vec![Vec::new(); seg.sentences.len()];
    for (ci, c) in seg.clauses.iter().enumerate() {
        if let Some(liste) = je_satz.get_mut(c.sentence as usize) {
            liste.push(ci);
        }
    }
    for (si, satz) in seg.sentences.iter().enumerate() {
        let part_idx: &[usize] = je_satz.get(si).map_or(&[], |v| v.as_slice());
        // F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: Wortsicht des Satzes, je Satz einmal gebildet.
        let cell = sicht::ViewCell::neu();
        #[cfg(feature = "profil")]
        let satz_t0 = std::time::Instant::now();
        messe!(
            profil::D1,
            sentence::check(&mut ctx, seg, satz, part_idx, &cell)
        );
        families::check(&mut ctx, seg, satz, part_idx, &cell);
        #[cfg(feature = "profil")]
        profil::satz_fertig(satz.start, satz.end, satz_t0.elapsed());
    }
    // GL-K Phase B: Gate des Konsistenzlösers für die abgedeckten Zielregeln (siehe konsistenz_schicht::gate).
    let mut findings = ctx.out;
    messe!(
        profil::GATE,
        konsistenz_schicht::gate(text, seg, lex, region, &mut findings)
    );
    // G26 Runde 2: Nachschärfung likely zu certain bei unerfüllbarem Kern am Befundort (siehe konsistenz_schicht::nachschaerfen).
    messe!(
        profil::NACHSCHAERFEN,
        konsistenz_schicht::nachschaerfen(text, seg, lex, region, &mut findings)
    );
    // W7.5 P1b: Subjekt-Verb-Kongruenz auf dem Satzgerüst (Unterdrücken passender Befunde, Schattenregel 0060).
    let new_aktiv =
        rule_index(crate::satz::nachlauf::NEUE_REGEL).is_some_and(|i| !ctx.disabled.is_from(i));
    crate::satz::nachlauf::nachlauf(text, seg, lex, region, new_aktiv, &mut findings);
    findings
}

#[cfg(test)]
mod ogm2_grenze_tests {
    use super::*;

    // W7-GrammatikEngine (Fassung 2.1): die produktive Tabelle bleibt in der OGF1-Indexgrenze.
    #[test]
    fn regeltabelle_innerhalb_der_indexgrenze() {
        assert!(RULES.len() <= MAX_RULES);
    }

    // Eine Maske, die mehr als 65.536 Regeln behauptet, wird vor jeder weiteren Prüfung abgewiesen.
    #[test]
    fn maske_ueber_der_indexgrenze_wird_abgewiesen() {
        let n = MAX_RULES + 1;
        let mut buf = Vec::new();
        buf.extend_from_slice(&MASKE_V2_MAGIC[..]);
        buf.extend_from_slice(&(n as u32).to_le_bytes());
        buf.extend_from_slice(&0u64.to_le_bytes());
        buf.resize(16 + n.div_ceil(32) * 4, 0);
        assert_eq!(
            maske_v2_lesen(&buf, n, 0).err(),
            Some(mask_code::RULE_COUNT)
        );
    }
}
