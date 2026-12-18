// W7-GrammatikEngine: Laufzeitmessung je Bereich (Owner Paket D, M5-A3), vorbehaltlich C0.
// Nur mit dem Cargo-Feature `profil` übersetzt (nicht Standard). Gemessen wird nativ mit std::time::Instant. Die Messung
// verändert weder Befunde noch Regeln: Die Summen und die Sätze liegen in einem thread_local-Speicher, den der Messtest
// (profil_tests.rs) entnimmt. Ohne Feature gibt es dieses Modul nicht; die Hooks in rules/mod.rs und families/mod.rs
// sind dann reine Ausdrücke.
#![allow(
    dead_code,
    reason = "measurement API of the feature `profil`: not every area and accessor is used in every measurement run"
)]
use std::cell::RefCell;
use std::time::Duration;

/// Bereiche der Messung (Index in den Summen): D1 und die fünf Familien in der Reihenfolge der Aufrufe.
pub const D1: usize = 0;
pub const KONGRUENZ: usize = 1;
pub const KOMMA: usize = 2;
pub const KONTEXT: usize = 3;
pub const KASUS: usize = 4;
pub const ZEICHEN: usize = 5;
/// GL-5 Runde 3: Hinweisfamilie (hinweis.rs und hinweis_gl5.rs), Stilfamilie (stil.rs und stil_gl5.rs), Wortklassen (Klassen::von).
pub const HINWEIS: usize = 6;
pub const STIL: usize = 7;
pub const KLASSEN: usize = 8;
/// PERF-1: Wortsicht je Satz (SatzSicht::bauen, verschachtelt in D1), globale Konsistenzschicht (Gate und Nachschärfung).
pub const SICHT: usize = 9;
pub const GATE: usize = 10;
pub const NACHSCHAERFEN: usize = 11;
/// PERF-1: GL-R-Familie (konsistenz_befund.rs), Stellung (stellung.rs) und Zeit im Lexikon (Analyse und Synthese, Messhülle
/// in perf_profil_tests.rs; überlappt die übrigen Bereiche).
pub const GLR: usize = 12;
pub const STELLUNG: usize = 13;
pub const LEXIK: usize = 14;
/// Anzahl der Bereiche (Länge der Summen).
pub const BEREICHE: usize = 15;
/// Anzeigenamen der Bereiche in der Reihenfolge der Indizes.
pub const NAMEN: [&str; BEREICHE] = [
    "D1",
    "KONGRUENZ",
    "KOMMA",
    "KONTEXT",
    "KASUS/VERB",
    "ZEICHEN",
    "HINWEIS",
    "STIL",
    "KLASSEN",
    "SICHT",
    "GATE",
    "NACHSCHAERFEN",
    "GLR",
    "STELLUNG",
    "LEXIK",
];

/// PERF-1: Zählt alle Speicheranforderungen (nur die Messtestbinärdatei mit Feature profil setzt den Zähler, siehe
/// perf_profil_tests.rs). Die Differenz vor und nach einem Bereich ergibt dessen Allokationen.
pub static ALLOKATIONEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Aktueller Stand des Allokationszählers.
pub fn allokationen() -> u64 {
    ALLOKATIONEN.load(std::sync::atomic::Ordering::Relaxed)
}

/// Unterbereiche (Aufrufe innerhalb der Familien KONGRUENZ, KASUS/VERB und KOMMA; Diagnose der Ursache). Reihenfolge = Index.
/// GL-5 Runde 3: Unterbereiche der Hinweis- und Stilregeln (Index 21 bis 35, Reihenfolge wie UNTER_NAMEN).
pub const HW_R1_VORFILTER: usize = 21;
pub const HW_SELEKTION: usize = 22;
pub const HW_PAARE: usize = 23;
pub const HW_ADJEKTIV: usize = 24;
pub const HW_ANAKOLUTH: usize = 25;
pub const ST_PARALLELISMUS: usize = 26;
pub const ST_APOSIOPESE: usize = 27;
pub const ST_SATZMUSTER: usize = 28;
pub const ST_PERSONIFIKATION: usize = 29;
pub const ST_ANGLIZISMUS: usize = 30;
pub const ST_INVERSION: usize = 31;
pub const ST_ELLIPSE: usize = 32;
pub const ST_RHETFRAGE: usize = 33;
pub const ST_ASSONANZ: usize = 34;
pub const ST_EPIPHER: usize = 35;
pub const UNTER_ANZAHL: usize = 64;
/// PERF-1b (Index 56 bis 63): Teilbereiche der Rektion (KASUS) und der Nominalphrasen-Helfer (np.rs), nur Messung.
pub const REK_PRAEP: usize = 56;
pub const REK_VERB_KASUS: usize = 57;
pub const REK_VERB_PRAEP: usize = 58;
pub const REK_ADJ_PRAEP: usize = 59;
pub const REK_WECHSEL: usize = 60;
pub const NP_BEI: usize = 61;
pub const NP_LESARTEN: usize = 62;
pub const NP_OHNE_BEGLEITER: usize = 63;
/// PERF-1 (Index 36 bis 55): Teilbereiche der Familien ZEICHEN, KASUS, KONTEXT und GL-R (Reihenfolge wie UNTER_NAMEN).
pub const ZE_E_REGELN: usize = 36;
pub const ZE_E2: usize = 37;
pub const ZE_LEER: usize = 38;
pub const ZE_GEDANKEN: usize = 39;
pub const ZE_SCHLUSS_FRAGE: usize = 40;
pub const ZE_DOPPEL: usize = 41;
pub const ZE_ANFUEHRUNG: usize = 42;
pub const ZE_SONST: usize = 43;
pub const KA_GLB1: usize = 44;
pub const KA_PRAEPOBJ: usize = 45;
pub const KA_REKTION: usize = 46;
pub const KA_VERSCHM: usize = 47;
pub const KA_ZEITPRAEP: usize = 48;
pub const KA_IMPERATIV: usize = 49;
pub const KA_NP_REST: usize = 50;
pub const GL_NOMINAL: usize = 51;
pub const GL_REFLEXIV_ZAHL: usize = 52;
pub const KT_BRIEF_DAS: usize = 53;
pub const KT_REST: usize = 54;
pub const ZE_SICHT: usize = 55;
pub const UNTER_NAMEN: [&str; UNTER_ANZAHL] = [
    "KONGRUENZ/np_regeln",
    "KONGRUENZ/praep_befund",
    "KONGRUENZ/subjekt_verb",
    "KASUS/objekt",
    "KASUS/verb",
    "KASUS/akkverb",
    "KASUS/praep",
    "KASUS/partizip",
    "KASUS/ersatzinf",
    "KASUS/zu_partikel",
    "KOMMA/rede",
    "KOMMA/relativ",
    "KOMMA/infinitiv",
    "KOMMA/konjunktion",
    "KOMMA/verweis",
    "KOMMA/apposition",
    "KOMMA/aufzaehlung",
    "KOMMA/anrede",
    "KOMMA/uneingeleitet",
    "KOMMA/unzulaessig",
    "ZEICHEN/bauen",
    "HINWEIS/r1_vorfilter",
    "HINWEIS/selektion",
    "HINWEIS/paare",
    "HINWEIS/adjektiv",
    "HINWEIS/anakoluth",
    "STIL/parallelismus",
    "STIL/aposiopese",
    "STIL/satzmuster",
    "STIL/personifikation",
    "STIL/anglizismus",
    "STIL/inversion",
    "STIL/ellipse",
    "STIL/rhetorische_frage",
    "STIL/assonanz",
    "STIL/epipher",
    "ZEICHEN/e_regeln",
    "ZEICHEN/e2",
    "ZEICHEN/leer",
    "ZEICHEN/gedanken",
    "ZEICHEN/schluss_frage",
    "ZEICHEN/doppel",
    "ZEICHEN/anfuehrung_apostroph",
    "ZEICHEN/sonst",
    "KASUS/glb1",
    "KASUS/praepobj",
    "KASUS/rektion",
    "KASUS/verschm",
    "KASUS/zeitpraep",
    "KASUS/imperativ",
    "KASUS/np_rest",
    "GLR/nominalphrase",
    "GLR/reflexiv_zahl",
    "KONTEXT/brief_das",
    "KONTEXT/rest",
    "ZEICHEN/sicht",
    "REKTION/praep",
    "REKTION/verb_kasus",
    "REKTION/verb_praep",
    "REKTION/adj_praep",
    "REKTION/wechsel",
    "NP/np_bei",
    "NP/lesarten",
    "NP/np_ohne_begleiter",
];

/// Ein Satz mit Byte-Offsets relativ zum geprüften Text und seiner Gesamtzeit (D1 und alle Familien) in Nanosekunden.
#[derive(Clone, Copy, Debug)]
pub struct SatzTime {
    pub start: u32,
    pub end: u32,
    pub ns: u64,
}

struct Speicher {
    sums: [u64; BEREICHE],
    allok: [u64; BEREICHE],
    under: [u64; UNTER_ANZAHL],
    saetze: Vec<SatzTime>,
}

impl Default for Speicher {
    fn default() -> Self {
        Speicher {
            sums: [0; BEREICHE],
            allok: [0; BEREICHE],
            under: [0; UNTER_ANZAHL],
            saetze: Vec::new(),
        }
    }
}

/// Ergebnis einer Entnahme: Summen je Bereich, Summen je Unterbereich (ns) und die Sätze seit der letzten Entnahme.
/// PERF-1: `allok` sind die Speicheranforderungen je Bereich (nur mit Zählallokator aussagekräftig).
pub struct Entnahme {
    pub summen: [u64; BEREICHE],
    pub allok: [u64; BEREICHE],
    pub unter: [u64; UNTER_ANZAHL],
    pub saetze: Vec<SatzTime>,
}

thread_local! {
    static SPEICHER: RefCell<Speicher> = RefCell::new(Speicher::default());
}

fn nanosekunden(d: Duration) -> u64 {
    u64::try_from(d.as_nanos()).unwrap_or(u64::MAX)
}

/// Addiert die Dauer eines Bereichs zu dessen Summe. Ein Index außerhalb von NAMEN wird ignoriert.
pub fn addiere(range: usize, dauer: Duration, allokationen: u64) {
    SPEICHER.with(|s| {
        let mut g = s.borrow_mut();
        if let Some(slot) = g.sums.get_mut(range) {
            *slot = slot.saturating_add(nanosekunden(dauer));
        }
        if let Some(slot) = g.allok.get_mut(range) {
            *slot = slot.saturating_add(allokationen);
        }
    });
}

/// Trägt die Gesamtzeit eines Satzes ein.
pub fn satz_fertig(start: u32, ende: u32, dauer: Duration) {
    SPEICHER.with(|s| {
        s.borrow_mut().saetze.push(SatzTime {
            start,
            end: ende,
            ns: nanosekunden(dauer),
        })
    });
}

/// Addiert die Dauer eines Unterbereichs (Index in UNTER_NAMEN). Ein Index außerhalb wird ignoriert.
#[cfg(feature = "profil_unter")]
pub fn addiere_unter(index: usize, dauer: Duration) {
    SPEICHER.with(|s| {
        let mut g = s.borrow_mut();
        if let Some(slot) = g.under.get_mut(index) {
            *slot = slot.saturating_add(nanosekunden(dauer));
        }
    });
}

/// Entnimmt Summen und Sätze seit der letzten Entnahme und leert den Speicher.
pub fn entnehmen() -> Entnahme {
    SPEICHER.with(|s| {
        let mut g = s.borrow_mut();
        let e = Entnahme {
            summen: g.sums,
            allok: g.allok,
            unter: g.under,
            saetze: std::mem::take(&mut g.saetze),
        };
        g.sums = [0; BEREICHE];
        g.allok = [0; BEREICHE];
        g.under = [0; UNTER_ANZAHL];
        e
    })
}
