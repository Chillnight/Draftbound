// W7-GrammatikEngine: Orthos-Grammatik-Kern, FFI-Gerüst (Owner Paket A), ABI 2 – GL-A1 (vorbehaltlich C0).
// Rohe Exporte: alloc, dealloc, init, segment, check, check_v2, analyze_word, result_ptr, result_len, contract_version,
// core_features, build_revision, rule_table, state_serial, set_declared, set_document_evidence, set_chat_spans, set_epoch, set_rule_mask, contract_selftest,
// set_satz_schalter, satz_kontext (W7.5 Phase 1a, Schattenbetrieb).
// Die Module segment (B), lexical (C) und rules (D) liefern die Implementierung; diese Datei
// ändert nur Paket A. Keine Panik-Pfade: ungültige Eingaben ergeben negative Rückgabecodes.
#![allow(clippy::missing_safety_doc)]
#![allow(private_interfaces)]

pub mod contract;
pub mod konsistenz;
pub mod lexical;
pub mod rules;
pub mod satz;
pub mod segment;
pub mod unicode;
pub mod unicode_tables;

use contract::*;
use std::cell::{Cell, RefCell};

/// Zustand je WASM-Instanz: Lexik einmal geladen (CONTEXT-SCHNITTSTELLEN.md Frage 8), letzter Ergebnispuffer.
// F2-03 Vormerkung Vertragsfassung 2 – vorbehaltlich C0; nicht Teil von Fassung 1.1
// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0: epoch wird von set_epoch gesetzt; nach init gilt EPOCHE_MODERN.
// GL-A1: abschaltung hält die Regelmaske OGM2; nach init gilt die leere Maske (alle Regeln an).
pub struct State {
    pub lexicon: lexical::CoreLexicon,
    pub result: Vec<u8>,
    pub epoch: u8,
    pub switch_off: rules::SwitchOff,
    /* W7.5 Phase 1a */ pub satz_schalter: bool,
}

thread_local! {
    static STATE: RefCell<Option<State>> = const { RefCell::new(None) };
    static SCRATCH: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    // GL-A1: state_serial. Steigt bei jedem Erfolg von init, set_declared, set_epoch und set_rule_mask; wird nie zurückgesetzt.
    static SERIAL: Cell<u32> = const { Cell::new(0) };
}

/// Quellbaum-Hash für build_revision. build.ps1 setzt ORTHOS_SRC_HASH vor dem Bau; ohne Umgebungsvariable 16 Nullen.
const QUELLBAUM_HASH: &str = match option_env!("ORTHOS_SRC_HASH") {
    Some(h) => h,
    None => "0000000000000000",
};

fn serial_erhoehen() {
    SERIAL.with(|s| s.set(s.get().wrapping_add(1)));
}

/// Gemeinsame Pipeline (auch für native Rust-Tests ohne WASM): Segmentierung (B) → Regeln (D) über die Lexik (C).
/// Epoche modern (wie vor F2-10a).
pub fn check_text(
    text: &str,
    region: Region,
    lexicon: &dyn Lexicon,
    rule_mask: u64,
) -> (Segmentation, Vec<RawFinding>) {
    check_text_epoche(text, region, lexicon, rule_mask, rules::EPOCHE_MODERN)
}

// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0
/// Wie check_text, mit der Epoche des Projekts (rules::EPOCHE_MODERN, EPOCHE_1996, EPOCHE_1901). Der Export check
/// übergibt die mit set_epoch gesetzte Epoche.
pub fn check_text_epoche(
    text: &str,
    region: Region,
    lexicon: &dyn Lexicon,
    rule_mask: u64,
    epoch: u8,
) -> (Segmentation, Vec<RawFinding>) {
    check_text_with(
        text,
        region,
        lexicon,
        &rules::SwitchOff::from_u64(rule_mask),
        epoch,
    )
}

/// Wie check_text_epoche, jedoch mit einer Abschaltmaske beliebiger Breite (OGM2, GL-A1). Der Export check_v2 nutzt sie.
/// GL-C1 (Runde 2): Nicht-NFC-Text wird am Eingang auf NFC gebracht; Befunde und Segmente kehren auf das Original zurück.
pub fn check_text_with(
    text: &str,
    region: Region,
    lexicon: &dyn Lexicon,
    abschaltung: &rules::SwitchOff,
    epoch: u8,
) -> (Segmentation, Vec<RawFinding>) {
    match lexical::nfc::eingang(text) {
        None => {
            let mut seg = segment::segment_with(text, Some(lexicon));
            rules::speech::apply(&mut seg, text, |position| position);
            let mut findings = rules::run_with(text, &seg, lexicon, region, abschaltung, epoch);
            findings.truncate(CORE_LIMITS.findings);
            (seg, findings)
        }
        Some(n) => {
            let mut seg = segment::segment_with(&n.text, Some(lexicon));
            // F8b: the spans are positions of the text as handed over; a token of the NFC form is asked at its original position.
            rules::speech::apply(&mut seg, &n.text, |position| n.beginn(position));
            let mut findings = rules::run_with(&n.text, &seg, lexicon, region, abschaltung, epoch);
            findings.truncate(CORE_LIMITS.findings);
            n.befunde_zurueck(&mut findings);
            n.segmentierung_zurueck(&mut seg);
            (seg, findings)
        }
    }
}

/// Segmentierung mit Eingangsnormalisierung (GL-C1, Runde 2): wie check_text_epoche, Positionen auf dem Original.
/// F4: without a dictionary (see segment::segment); the check and the export cut through segment_text.
pub fn segmentiere(text: &str) -> Segmentation {
    segment_text(text, None)
}

/// F4: segmentation with input normalisation and the dictionary of the boundary behind a dotted token
/// (segment::segment_with). With the lexicon of the check it gives the cut of check_text_with for the same text.
pub fn segment_text(text: &str, dictionary: Option<&dyn Lexicon>) -> Segmentation {
    match lexical::nfc::eingang(text) {
        None => segment::segment_with(text, dictionary),
        Some(n) => {
            let mut seg = segment::segment_with(&n.text, dictionary);
            n.segmentierung_zurueck(&mut seg);
            seg
        }
    }
}

/// Bestandsgrenze des Exports check (SCHNITTSTELLEN.md §2a): Kerne mit mehr als 64 Regeln liefern −4 statt Regeln still zu ignorieren.
pub(crate) fn bestand_check_code(count: usize) -> Option<i32> {
    if count > 64 {
        Some(-4)
    } else {
        None
    }
}

#[no_mangle]
pub extern "C" fn contract_version() -> u32 {
    CORE_CONTRACT_VERSION
}

/// Fähigkeitsbits (SCHNITTSTELLEN.md §2a). Bit 3 (DECLARED_V2) ist in dieser Arbeitskopie nicht gesetzt.
#[no_mangle]
pub extern "C" fn core_features() -> u32 {
    CORE_FEATURES
}

/// Zustandszähler (SCHNITTSTELLEN.md §2a, CONTEXT-DATENVERTRAG.md §16.4). Vor init 0.
#[no_mangle]
pub extern "C" fn state_serial() -> u32 {
    SERIAL.with(|s| s.get())
}

/// Buildrevision als UTF-8 im Ergebnispuffer: ogc/<Crate-Version>/<Quellbaum-Hash>/rules:<n>/table:<Tabellen-Hash>.
/// Rückgabe: Bytelänge.
#[no_mangle]
pub extern "C" fn build_revision() -> i32 {
    let text = format!(
        "ogc/{}/{}/rules:{}/table:{:016x}",
        env!("CARGO_PKG_VERSION"),
        QUELLBAUM_HASH,
        rules::rule_count(),
        rules::rule_table_hash()
    );
    SCRATCH.with(|b| {
        let mut out = b.borrow_mut();
        out.clear();
        out.extend_from_slice(text.as_bytes());
    });
    text.len() as i32
}

/// Regel-IDs in Indexreihenfolge, LF-getrennt, im Ergebnispuffer. Rückgabe: Anzahl der Regeln.
#[no_mangle]
pub extern "C" fn rule_table() -> i32 {
    let text = rules::rule_table_text();
    SCRATCH.with(|b| {
        let mut out = b.borrow_mut();
        out.clear();
        out.extend_from_slice(text.as_bytes());
    });
    rules::rule_count() as i32
}

#[no_mangle]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    let b: Box<[u8]> = vec![0u8; len].into_boxed_slice();
    Box::into_raw(b) as *mut u8
}

#[no_mangle]
pub unsafe extern "C" fn dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)));
}

unsafe fn take(ptr: *mut u8, len: usize) -> Vec<u8> {
    if ptr.is_null() || len == 0 {
        return Vec::new();
    }
    Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len)).into_vec()
}

unsafe fn text_of<'a>(ptr: *const u8, len: usize) -> Option<&'a str> {
    if len > CORE_LIMITS.text_bytes {
        return None;
    }
    let bytes: &[u8] = if ptr.is_null() || len == 0 {
        &[]
    } else {
        std::slice::from_raw_parts(ptr, len)
    };
    std::str::from_utf8(bytes).ok()
}

/// Lädt Lexik einmal (Paket C: lexical::CoreLexicon::from_buffers). Puffer gehen in den Besitz des Kerns über.
/// Rückgabe 0 ok; negative Codes von lexical::CoreLexicon (−1 Wörterbuch, −2 Synthese, −3 Seed/Delta).
/// Setzt Epoche modern, leere Deklarationen und die leere Regelmaske; erhöht state_serial.
#[no_mangle]
pub unsafe extern "C" fn init(
    dict_ptr: *mut u8,
    dict_len: usize,
    synth_ptr: *mut u8,
    synth_len: usize,
    rev_ptr: *mut u8,
    rev_len: usize,
) -> i32 {
    let lex = match lexical::CoreLexicon::from_buffers(
        take(dict_ptr, dict_len),
        take(synth_ptr, synth_len),
        take(rev_ptr, rev_len),
    ) {
        Ok(l) => l,
        Err(code) => return code,
    };
    // F2-03 Vormerkung Vertragsfassung 2 – vorbehaltlich C0; nicht Teil von Fassung 1.1
    STATE.with(|s| {
        *s.borrow_mut() = Some(State {
            lexicon: lex,
            result: Vec::new(),
            epoch: rules::EPOCHE_MODERN,
            switch_off: rules::SwitchOff::no(),
            satz_schalter: false,
        })
    });
    satz::nachlauf::schalter_setzen(false);
    rules::document::set_document_evidence(None);
    rules::chat::set(Vec::new());
    rules::abbreviation::set(Vec::new());
    rules::speech::clear();
    serial_erhoehen();
    0
}

// F2-03 Vormerkung Vertragsfassung 2 – vorbehaltlich C0; nicht Teil von Fassung 1.1
/// Setzt die deklarierten Wörter (Welt-, Projekt- und persönliche Wörter) als Zeilenpuffer; Format siehe
/// lexical/declared.rs. Der Puffer geht in den Besitz des Kerns über. Leerer Puffer = keine Deklarationen.
/// Rückgabe 0 ok; −2 nicht initialisiert; −10 Format, −11 Quelle, −12 Eintragslänge, −13 persönliche Grenze,
/// −14 Gesamtgrenze, −15 Pufferbytes (lexical::declared::codes). Bei Fehler bleibt der bisherige Stand aktiv.
#[no_mangle]
pub unsafe extern "C" fn set_declared(ptr: *mut u8, len: usize) -> i32 {
    let buf = take(ptr, len);
    STATE.with(|s| {
        let mut g = s.borrow_mut();
        match g.as_mut() {
            Some(st) => match st.lexicon.set_declared(&buf) {
                Ok(()) => {
                    serial_erhoehen();
                    0
                }
                Err(code) => code,
            },
            None => -2,
        }
    })
}

/// DETERMINISMUS: sets the evidence of the spelling epoch ("Altschreibung") of the document for all following checks, until it is replaced or cleared.
/// The caller splits a job into sections and derives the evidence once per scene from the whole scene text, so that the result does not depend on the
/// section size (rules/document.rs). Flags word: bit 0 marks, bit 1 marks without the capitalised-only markers, bit 2 strong evidence, bit 3 present
/// (rules::document::flag). 0 clears the evidence (it is then derived from the text of each check). Return 0 ok; −2 not initialised; −3 invalid
/// flags word. On error the previous state stays active. Raises state_serial.
#[no_mangle]
pub extern "C" fn set_document_evidence(flags: u32) -> i32 {
    if STATE.with(|s| s.borrow().is_none()) {
        return -2;
    }
    let Some(evidence) = rules::document::Evidence::from_flags(flags) else {
        return -3;
    };
    rules::document::set_document_evidence(evidence);
    serial_erhoehen();
    0
}

/// CODE-STANDARD D: sets the chat lines of the text of the following checks (byte spans [start, end) of the lines, ascending, without overlap; pairs of u32
/// little endian). Lower case at the start of a word in such a line is a stylistic device (ORTHO-0001, GROSS-0005); the core recognises no chat line itself.
/// The spans stay set until they are replaced or cleared (empty buffer, also after `init`), so the caller sets them before every check. Return 0 ok;
/// −2 not initialised; −3 invalid buffer (length, order, overlap, beyond the text limit). On error the previous spans stay active. Raises state_serial.
#[no_mangle]
pub unsafe extern "C" fn set_chat_spans(ptr: *mut u8, len: usize) -> i32 {
    let buffer = take(ptr, len);
    if STATE.with(|s| s.borrow().is_none()) {
        return -2;
    }
    let Some(spans) = rules::chat::parse(&buffer, CORE_LIMITS.text_bytes) else {
        return -3;
    };
    rules::chat::set(spans);
    serial_erhoehen();
    0
}

/// FEHLALARM-RK24N: sets the abbreviation words of the text of the following checks (byte spans [start, end) of the words without the full stop, ascending,
/// without overlap; pairs of u32 little endian). A word followed by a full stop that is an abbreviation does not end a sentence (ORTHO-0001); the core
/// recognises only unpronounceable shapes itself. The spans stay set until they are replaced or cleared (empty buffer, also after `init`), so the caller sets
/// them before every check. Return 0 ok; −2 not initialised; −3 invalid buffer (length, order, overlap, beyond the text limit). On error the previous
/// spans stay active. Raises state_serial.
#[no_mangle]
pub unsafe extern "C" fn set_abbreviation_spans(ptr: *mut u8, len: usize) -> i32 {
    let buffer = take(ptr, len);
    if STATE.with(|s| s.borrow().is_none()) {
        return -2;
    }
    let Some(spans) = rules::abbreviation::parse(&buffer, CORE_LIMITS.text_bytes) else {
        return -3;
    };
    rules::abbreviation::set(spans);
    serial_erhoehen();
    0
}

/// F8b: sets the spans of direct speech of the text of the following checks (byte spans [start, end) of the speech without its quotation marks,
/// ascending, without overlap; pairs of u32 little endian). The one source is the speech run of the JavaScript side (dialect-dialogue.mjs). With the
/// spans set, a token carries IN_SPEECH when it lies in a span, or in a closed outer pair of the kernel's own pairing that no straight mark opens
/// (rules/speech.rs). **The empty buffer says "no speech of the run in this text"; it does not unset.** Not set is the state after `init` and after
/// `clear_speech_spans`: the kernel then pairs the marks itself, as before F8b. The spans belong to one text, so the caller sets them before every
/// check. The export `segment` does not read them. Return 0 ok; −2 not initialised; −3 invalid buffer (length, order, overlap, beyond the text
/// limit). On error the previous state stays active. Raises state_serial.
#[no_mangle]
pub unsafe extern "C" fn set_speech_spans(ptr: *mut u8, len: usize) -> i32 {
    let buffer = take(ptr, len);
    if STATE.with(|s| s.borrow().is_none()) {
        return -2;
    }
    let Some(spans) = rules::speech::parse(&buffer, CORE_LIMITS.text_bytes) else {
        return -3;
    };
    rules::speech::set(spans);
    serial_erhoehen();
    0
}

/// F8b: unsets the spans of direct speech (the state after `init`): the following checks pair the quotation marks themselves, as a caller without
/// `set_speech_spans` gets it. Return 0 ok; −2 not initialised. Raises state_serial.
#[no_mangle]
pub extern "C" fn clear_speech_spans() -> i32 {
    if STATE.with(|s| s.borrow().is_none()) {
        return -2;
    }
    rules::speech::clear();
    serial_erhoehen();
    0
}

// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0; nicht Teil von Fassung 1.1.
/// Setzt die Epoche des Projekts für alle folgenden check-Aufrufe, bis sie neu gesetzt wird: 0 modern (Standard nach init),
/// 1 = Schreibung 1996, 2 = Schreibung 1901. Rückgabe 0 ok; −3 anderer Wert (auch vor init); −2 nicht initialisiert.
/// Bei Fehler bleibt der bisherige Wert aktiv. Additiv: ohne set_epoch gilt modern, wie in Fassung 1.1.
#[no_mangle]
pub extern "C" fn set_epoch(epoch: i32) -> i32 {
    let wert = match epoch {
        0 => rules::EPOCHE_MODERN,
        1 => rules::EPOCHE_1996,
        2 => rules::EPOCHE_1901,
        _ => return -3,
    };
    STATE.with(|s| {
        let mut g = s.borrow_mut();
        match g.as_mut() {
            Some(st) => {
                st.epoch = wert;
                serial_erhoehen();
                0
            }
            None => -2,
        }
    })
}

/// Regelmaske OGM2 setzen (SCHNITTSTELLEN.md §2a). Der Puffer geht in den Besitz des Kerns über.
/// Rückgabe 0 ok; −2 nicht initialisiert; −20 Format (Magie, Länge); −21 Regelanzahl weicht ab; −22 Regeltabellen-Hash
/// weicht ab; −23 Füllbits (Bits ≥ ruleCount) gesetzt. Bei Fehler bleibt die bisherige Maske aktiv.
#[no_mangle]
pub unsafe extern "C" fn set_rule_mask(ptr: *mut u8, len: usize) -> i32 {
    let buf = take(ptr, len);
    STATE.with(|s| {
        let mut g = s.borrow_mut();
        let st = match g.as_mut() {
            Some(st) => st,
            None => return -2,
        };
        match rules::maske_v2_lesen(&buf, rules::rule_count(), rules::rule_table_hash()) {
            Ok(abschaltung) => {
                st.switch_off = abschaltung;
                serial_erhoehen();
                0
            }
            Err(code) => code,
        }
    })
}

/// W7.5 Phase 1a: Schalter des Satzgerüsts (Schattenbetrieb). 0 aus (Standard nach init), 1 an. Rückgabe 0 ok; −2 nicht initialisiert;
/// −3 anderer Wert. Verändert state_serial nicht. Aus (Standard): Befunde bitgleich wie ohne Gerüst, keine Regel liest das Gerüst, der P1b-Nachlauf
/// (Unterdrücken, Schattenregel KONGRUENZ-0060) läuft nicht. An: Satzgerüst über satz_kontext und der P1b-Nachlauf (Messläufe, Diagnose).
#[no_mangle]
pub extern "C" fn set_satz_schalter(an: i32) -> i32 {
    if !(an == 0 || an == 1) {
        return -3;
    }
    STATE.with(|s| match s.borrow_mut().as_mut() {
        Some(st) => {
            st.satz_schalter = an == 1;
            satz::nachlauf::schalter_setzen(an == 1);
            0
        }
        None => -2,
    })
}

/// W7.5 Phase 1a: Satzgerüst (Diagnose, Schattenbetrieb). Rückgabe Anzahl der Sätze im Puffer OGK1; −1 ungültiger Text, −2 nicht
/// initialisiert, −3 ungültige Region, −5 Text nicht in NFC (Positionen blieben nicht abbildbar), −6 Schalter aus (nichts berechnet).
#[no_mangle]
pub unsafe extern "C" fn satz_kontext(
    text_ptr: *const u8,
    text_len: usize,
    region_code: i32,
) -> i32 {
    let text = match text_of(text_ptr, text_len) {
        Some(t) => t,
        None => return -1,
    };
    let region = match Region::from_code(region_code) {
        Some(r) => r,
        None => return -3,
    };
    STATE.with(|s| {
        let g = s.borrow();
        let st = match g.as_ref() {
            Some(st) => st,
            None => return -2,
        };
        if !st.satz_schalter {
            return -6;
        }
        if lexical::nfc::eingang(text).is_some() {
            return -5;
        }
        let seg = segment::segment_with(text, Some(&st.lexicon));
        let saetze = satz::analysiere(text, &seg, &st.lexicon, region);
        SCRATCH.with(|b| write_satz_kontext(&mut b.borrow_mut(), &saetze));
        saetze.len() as i32
    })
}

/// GL-K Phase A (nur Feature schatten): Schatten-Export des Konsistenzlösers je Teilsatz als JSON im Ergebnispuffer.
/// Rückgabe Länge; −1 ungültiger Text, −2 nicht initialisiert, −3 ungültige Region, −5 Text nicht in NFC (Matrix nutzt NFC).
#[cfg(feature = "schatten")]
#[no_mangle]
pub unsafe extern "C" fn konsistenz_schatten(
    text_ptr: *const u8,
    text_len: usize,
    region_code: i32,
) -> i32 {
    let text = match text_of(text_ptr, text_len) {
        Some(t) => t,
        None => return -1,
    };
    let region = match Region::from_code(region_code) {
        Some(r) => r,
        None => return -3,
    };
    if lexical::nfc::eingang(text).is_some() {
        return -5;
    }
    STATE.with(|s| {
        let g = s.borrow();
        let st = match g.as_ref() {
            Some(st) => st,
            None => return -2,
        };
        let seg = segment::segment_with(text, Some(&st.lexicon));
        let json = rules::konsistenz_schicht::schatten_json(text, &seg, &st.lexicon, region);
        let n = json.len() as i32;
        SCRATCH.with(|b| {
            let mut out = b.borrow_mut();
            out.clear();
            out.extend_from_slice(json.as_bytes());
        });
        n
    })
}

/// Segmentierung allein (für JS-Verbraucher der Views). Rückgabe Tokenanzahl; −1 ungültiger Text.
/// F4: an initialised instance cuts with its dictionary, exactly as its check does (the declared words, the epoch and the
/// rule mask are not read, so the answer does not depend on the state calls before it). An instance that is not
/// initialised has no dictionary and keeps the sentence behind a dotted token open before every capitalised word.
#[no_mangle]
pub unsafe extern "C" fn segment(text_ptr: *const u8, text_len: usize) -> i32 {
    let text = match text_of(text_ptr, text_len) {
        Some(t) => t,
        None => return -1,
    };
    let seg = STATE.with(|s| match s.borrow().as_ref() {
        Some(state) => segment_text(text, Some(&state.lexicon)),
        None => segment_text(text, None),
    });
    SCRATCH.with(|b| write_segmentation(&mut b.borrow_mut(), &seg));
    seg.tokens.len() as i32
}

/// Grammatikprüfung (Bestandsexport, ABI 2). region_code 0/1/2 (Region), rule_mask_lo/hi: abgeschaltete Regeln (Bit = Index
/// in rules::RULES), nur Regeln 0 bis 63. Rückgabe Befundanzahl; −1 ungültiger Text, −2 nicht initialisiert, −3 ungültige
/// Region, −4 wenn der Kern mehr als 64 Regeln hat (dann check_v2 verwenden).
#[no_mangle]
pub unsafe extern "C" fn check(
    text_ptr: *const u8,
    text_len: usize,
    region_code: i32,
    rule_mask_lo: u32,
    rule_mask_hi: u32,
) -> i32 {
    let text = match text_of(text_ptr, text_len) {
        Some(t) => t,
        None => return -1,
    };
    let region = match Region::from_code(region_code) {
        Some(r) => r,
        None => return -3,
    };
    let mask = (rule_mask_hi as u64) << 32 | rule_mask_lo as u64;
    STATE.with(|s| {
        let mut g = s.borrow_mut();
        let st = match g.as_mut() {
            Some(st) => st,
            None => return -2,
        };
        if let Some(code) = bestand_check_code(rules::rule_count()) {
            return code;
        }
        // F2-03 Vormerkung Vertragsfassung 2 – vorbehaltlich C0; nicht Teil von Fassung 1.1
        let (_seg, findings) = check_text_epoche(text, region, &st.lexicon, mask, st.epoch);
        SCRATCH.with(|b| write_findings(&mut b.borrow_mut(), &findings));
        findings.len() as i32
    })
}

/// Grammatikprüfung mit dem gesetzten Zustand (Deklarationen, Epoche, Regelmaske OGM2), ABI 2 (SCHNITTSTELLEN.md §2a).
/// Rückgabe Befundanzahl; −1 ungültiger Text, −2 nicht initialisiert, −3 ungültige Region. Ergebnis OGF1 im Ergebnispuffer.
#[no_mangle]
pub unsafe extern "C" fn check_v2(text_ptr: *const u8, text_len: usize, region_code: i32) -> i32 {
    let text = match text_of(text_ptr, text_len) {
        Some(t) => t,
        None => return -1,
    };
    let region = match Region::from_code(region_code) {
        Some(r) => r,
        None => return -3,
    };
    STATE.with(|s| {
        let mut g = s.borrow_mut();
        let st = match g.as_mut() {
            Some(st) => st,
            None => return -2,
        };
        let (_seg, findings) = check_text_with(text, region, &st.lexicon, &st.switch_off, st.epoch);
        SCRATCH.with(|b| write_findings(&mut b.borrow_mut(), &findings));
        findings.len() as i32
    })
}

/// W7.5 P1b Diagnose (nur Feature schatten): führt die Prüfung aus und liefert die vom Satzgerüst unterdrückten Befunde der Subjekt-Verb-Regeln
/// als JSON-Liste [{"regel":Index,"s":Start,"e":Ende,"klasse":Nr}] (UTF-8-Byteoffsets des übergebenen Textes; Text muss NFC sein).
#[cfg(feature = "schatten")]
#[no_mangle]
pub unsafe extern "C" fn unterdrueckt_protokoll(
    text_ptr: *const u8,
    text_len: usize,
    region_code: i32,
) -> i32 {
    let text = match text_of(text_ptr, text_len) {
        Some(t) => t,
        None => return -1,
    };
    let region = match Region::from_code(region_code) {
        Some(r) => r,
        None => return -3,
    };
    if lexical::nfc::eingang(text).is_some() {
        return -5;
    }
    STATE.with(|s| {
        let g = s.borrow();
        let st = match g.as_ref() {
            Some(st) => st,
            None => return -2,
        };
        satz::nachlauf::PROTOKOLL.with(|p| *p.borrow_mut() = Some(Vec::new()));
        let _ = check_text_with(text, region, &st.lexicon, &st.switch_off, st.epoch);
        let liste = satz::nachlauf::PROTOKOLL.with(|p| p.borrow_mut().take().unwrap_or_default());
        let json = format!(
            "[{}]",
            liste
                .iter()
                .map(|u| format!(
                    "{{\"regel\":{},\"s\":{},\"e\":{},\"klasse\":{},\"aktiv\":{}}}",
                    u.regel, u.start, u.end, u.class, u.aktiv as u8
                ))
                .collect::<Vec<_>>()
                .join(",")
        );
        let n = liste.len() as i32;
        SCRATCH.with(|b| {
            let mut out = b.borrow_mut();
            out.clear();
            out.extend_from_slice(json.as_bytes());
        });
        n
    })
}

/// GL-K Diagnose (nur Feature schatten): alle Kandidaten einer Wortform als Zeilen „Lemma|Tag“ im Ergebnispuffer.
#[cfg(feature = "schatten")]
#[no_mangle]
pub unsafe extern "C" fn analyse_voll(
    word_ptr: *const u8,
    word_len: usize,
    sentence_initial: i32,
    region_code: i32,
) -> i32 {
    let word = match text_of(word_ptr, word_len) {
        Some(t) => t,
        None => return -1,
    };
    let region = match Region::from_code(region_code) {
        Some(r) => r,
        None => return -3,
    };
    STATE.with(|s| {
        let g = s.borrow();
        let st = match g.as_ref() {
            Some(st) => st,
            None => return -2,
        };
        let a = st.lexicon.analyze(word, sentence_initial != 0, region);
        let mut text = String::new();
        for c in a.candidates.iter() {
            text.push_str(&format!("{}|{}\n", c.lemma, c.tag));
        }
        let n = a.candidates.len() as i32;
        SCRATCH.with(|b| {
            let mut out = b.borrow_mut();
            out.clear();
            out.extend_from_slice(text.as_bytes());
        });
        n
    })
}

/// Analyse eines Wortes für JS-Provider (höchstens 8 Kandidaten + TRUNCATED). Rückgabe Kandidatenzahl.
#[no_mangle]
pub unsafe extern "C" fn analyze_word(
    word_ptr: *const u8,
    word_len: usize,
    sentence_initial: i32,
    region_code: i32,
) -> i32 {
    let word = match text_of(word_ptr, word_len) {
        Some(t) => t,
        None => return -1,
    };
    let region = match Region::from_code(region_code) {
        Some(r) => r,
        None => return -3,
    };
    STATE.with(|s| {
        let g = s.borrow();
        let st = match g.as_ref() {
            Some(st) => st,
            None => return -2,
        };
        let a = st.lexicon.analyze(word, sentence_initial != 0, region);
        SCRATCH.with(|b| write_analysis(&mut b.borrow_mut(), &a, 8));
        a.candidates.len().min(8) as i32
    })
}

#[no_mangle]
pub extern "C" fn result_ptr() -> *const u8 {
    SCRATCH.with(|b| b.borrow().as_ptr())
}
#[no_mangle]
pub extern "C" fn result_len() -> usize {
    SCRATCH.with(|b| b.borrow().len())
}

/// Schreibt feste Beispielpuffer (which: 0 Befunde, 1 Segmentierung, 2 Analyse) für den Formattest in contract.mjs.
#[no_mangle]
pub extern "C" fn contract_selftest(which: i32) -> i32 {
    use std::rc::Rc;
    SCRATCH.with(|b| {
        let mut out = b.borrow_mut();
        match which {
            0 => write_findings(
                &mut out,
                &[RawFinding {
                    rule: 3,
                    start: 4,
                    end: 9,
                    insertion: 9,
                    related: vec![(0, 3)],
                    replacements: vec![Replacement {
                        value: "sagte,".into(),
                        safety: EditSafety::MinimalInsert,
                    }],
                    kind: Kind::Error,
                    certainty: Certainty::Likely,
                    evidence: vec![
                        ("subjunction".into(), "dass".into()),
                        ("ä".into(), "ẞ😀".into()),
                    ],
                }],
            ),
            1 => write_segmentation(
                &mut out,
                &Segmentation {
                    tokens: vec![
                        Token {
                            kind: TokenKind::Word,
                            start: 0,
                            end: 3,
                            flags: token_flags::SENTENCE_INITIAL,
                        },
                        Token {
                            kind: TokenKind::Punct,
                            start: 3,
                            end: 4,
                            flags: 0,
                        },
                    ],
                    sentences: vec![Sentence {
                        tok_start: 0,
                        tok_end: 2,
                        start: 0,
                        end: 4,
                        terminal: '.' as u32,
                    }],
                    clauses: vec![Clause {
                        sentence: 0,
                        words: vec![0],
                        end_boundary: Boundary::SentenceEnd,
                        end_token: 1,
                    }],
                    dialogues: vec![],
                    truncated: false,
                },
            ),
            2 => write_analysis(
                &mut out,
                &WordAnalysis {
                    candidates: Rc::from(vec![Candidate {
                        lemma: Rc::from("Haus"),
                        tag: Rc::from("SUB:NOM:SIN:NEU"),
                        source: Source::Morphology,
                        regions: 0,
                        flags: 0,
                    }]),
                    flags: 0,
                },
                8,
            ),
            3 => {
                use satz::*;
                let part = Teilsatz {
                    id: 0,
                    kind: PartKind::Haupt,
                    einleiter: None,
                    finit: Some(1),
                    stellung: Stellung::Zweit,
                    klammer: Klammer {
                        left: Some(1),
                        right: vec![],
                    },
                    felder: Felder {
                        before: Some(Bereich { from: 0, to: 1 }),
                        medium: None,
                        after: None,
                    },
                    ranges: vec![Bereich { from: 0, to: 2 }],
                    parents: None,
                    lesarten: vec![Lesart {
                        sicherheit: Certainty::Likely,
                        finit: 1,
                        rahmen: rahmen::lemma_index("kommen").map(|v| (v, 0)),
                        roles: vec![Zuordnung {
                            target: Target::Gruppe(0),
                            role: Role::Subjekt,
                            expected: maske::NOM,
                            conflict: false,
                        }],
                        konflikte: 0,
                        reason: 1,
                    }],
                    sicherheit: Certainty::Likely,
                    abort: None,
                    truncated: false,
                    rede: false,
                    heuristic: 0,
                };
                let satz_k = SatzKontext {
                    satz: 0,
                    ty: SatzType::Aussage,
                    words: vec![WordPos { start: 0, end: 3 }, WordPos { start: 4, end: 9 }],
                    teilsaetze: vec![part],
                    gruppen: vec![Gruppe {
                        art: GroupsKind::Np,
                        teilsatz: 0,
                        von: 0,
                        bis: 1,
                        head: 0,
                        praep: None,
                        kasus: maske::NOM,
                        numerus: maske::SG,
                        genus: 0,
                        person: 4,
                        koordiniert: false,
                        certainty: Certainty::Certain,
                    }],
                    kongruenz: vec![Kongruenz {
                        teilsatz: 0,
                        lesart: 0,
                        subjekt: 0,
                        finit: 1,
                        person: 4,
                        numerus: maske::SG,
                        result: Passung::Fits,
                        sicherheit: Certainty::Likely,
                    }],
                    rektion: vec![],
                    marker: Marker {
                        negation: vec![],
                        konjunktiv: vec![],
                        koordination: vec![0],
                        hypothese: vec![],
                    },
                    boundaries: Boundaries {
                        depth: 0,
                        lesarten_max: 1,
                        abgeschnitten: false,
                        abort_satz: None,
                    },
                };
                write_satz_kontext(&mut out, &[satz_k]);
            }
            _ => return -1,
        }
        out.len() as i32
    })
}
