// W7-GrammatikEngine: Lexik (Owner Paket C), vorbehaltlich C0. Morphologie-Abfrage und Synthese.
// Abbild von createMorphologyDictionary().lookup() und createSynthesisDictionary().forms() in
// language-engine/morphology-fsa.mjs (Z. 58-105): exakte Oberfläche, Längenlimit 80 UTF-16-Einheiten,
// höchstens 64 Analysen je Abfrage bzw. 16 Formen je Synthese, Dekodierung wie TextDecoder (BOM entfällt,
// fehlerhafte Folgen werden zu U+FFFD). Ein Cache entfällt hier: die Analyse-Ebene (mod.rs) cached nach Bytes
// und Einträgen; die Abfrage selbst ist O(L + k * T) mit L = Wortlänge, k = Limit, T = Tiefe.
use super::cfsa2::Cfsa2;
use crate::contract::CORE_LIMITS;
use std::rc::Rc;

/// Trennzeichen zwischen Schlüssel und Kodierung im Wörterbuch ("_" = 0x5F).
pub const SEPARATOR: u8 = 0x5f;
/// Höchstens so viele Analysen je Oberflächenabfrage (JS maxAnalyses = 64).
pub const MAX_ANALYSES: usize = 64;
/// Höchstens so viele Formen je Synthese (JS maxForms = 16 = CORE_LIMITS.forms_per_synthesis).
pub const MAX_FORMS: usize = 16;

/// Eine Analyse aus dem Wörterbuch: Grundform und Originaltag.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Analysis {
    pub lemma: Rc<str>,
    pub tag: Rc<str>,
}

/// Länge in UTF-16-Einheiten (JS String.length).
pub fn utf16_len(s: &str) -> usize {
    s.chars()
        .map(|c| if (c as u32) > 0xFFFF { 2 } else { 1 })
        .sum()
}

/// Dekodierung wie JS `new TextDecoder('utf-8', { fatal: false })`: ein führendes BOM entfällt, fehlerhafte
/// Folgen werden zu U+FFFD (Ersatzregel wie im WHATWG-Dekodierer).
pub fn js_decode(bytes: &[u8]) -> String {
    let body = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        bytes
    };
    String::from_utf8_lossy(body).into_owned()
}

/// OPT-1: wie js_decode, jedoch direkt als Rc<str> (eine Kopie weniger). Gleiches Ergebnis: BOM entfällt, fehlerhafte Folgen
/// werden zu U+FFFD.
fn js_decode_rc(bytes: &[u8]) -> Rc<str> {
    let body = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        &bytes[3..]
    } else {
        bytes
    };
    match std::str::from_utf8(body) {
        Ok(s) => Rc::from(s),
        Err(_) => Rc::from(String::from_utf8_lossy(body).into_owned()),
    }
}

/// SUFFIX-Dekodierung (JS decodeSuffix): das erste Byte ist (Byte − 'A') mod 256 Bytes, die vom Wortende
/// abgeschnitten werden; 255 bedeutet „alles entfernen“. Der Rest der Kodierung wird angehängt.
pub fn decode_suffix(word: &[u8], encoded: &[u8]) -> Vec<u8> {
    let first = encoded.first().copied().unwrap_or(0x41);
    let cut = first.wrapping_sub(0x41);
    let keep = if cut == 255 {
        0
    } else {
        word.len().saturating_sub(cut as usize)
    };
    let keep = keep.min(word.len());
    let mut out: Vec<u8> = Vec::with_capacity(keep + encoded.len().saturating_sub(1));
    out.extend_from_slice(&word[..keep]);
    out.extend_from_slice(encoded.get(1..).unwrap_or(&[]));
    out
}

/// OPT-1: SUFFIX-Dekodierung wie decode_suffix, direkt als Rc<str> (Stapelpuffer für kurze Formen; gleiches Ergebnis).
fn decode_suffix_rc(word: &[u8], encoded: &[u8]) -> Rc<str> {
    let first = encoded.first().copied().unwrap_or(0x41);
    let cut = first.wrapping_sub(0x41);
    let keep = if cut == 255 {
        0
    } else {
        word.len().saturating_sub(cut as usize)
    };
    let keep = keep.min(word.len());
    let rest = encoded.get(1..).unwrap_or(&[]);
    let n = keep + rest.len();
    if n <= 128 {
        let mut buf = [0u8; 128];
        buf[..keep].copy_from_slice(&word[..keep]);
        buf[keep..n].copy_from_slice(rest);
        js_decode_rc(&buf[..n])
    } else {
        js_decode_rc(&decode_suffix(word, encoded))
    }
}

/// Analysen eines exakten Oberflächenworts (JS morphology.lookup, ohne Cache).
/// Komplexität: O(L + k * T), k = MAX_ANALYSES.
pub fn lookup(fsa: &Cfsa2, word: &str) -> Vec<Analysis> {
    if word.is_empty() || utf16_len(word) > CORE_LIMITS.word_utf16 {
        return Vec::new();
    }
    let wb = word.as_bytes();
    // PERF-1b: Präfix für kurze Wörter auf dem Stapel (gleiche Bytes wie zuvor; keine Zuteilung je Abfrage).
    let mut stack = [0u8; 96];
    let mut haufen: Vec<u8> = Vec::new();
    let prefix: &[u8] = if wb.len() < stack.len() {
        stack[..wb.len()].copy_from_slice(wb);
        stack[wb.len()] = SEPARATOR;
        &stack[..wb.len() + 1]
    } else {
        haufen.extend_from_slice(wb);
        haufen.push(SEPARATOR);
        &haufen
    };
    let mut out: Vec<Analysis> = Vec::new();
    fsa.visit(prefix, MAX_ANALYSES, &mut |tail: &[u8]| {
        // JS: sep = tail.indexOf('_'); if (sep < 1) continue;
        if let Some(sep) = tail.iter().position(|&b| b == SEPARATOR) {
            if sep >= 1 {
                let lemma = decode_suffix_rc(wb, &tail[..sep]);
                let tag = js_decode_rc(&tail[sep + 1..]);
                out.push(Analysis { lemma, tag });
            }
        }
    });
    out
}

/// Oberflächenformen zu Grundform und exaktem Tag (JS synthesis.forms), in eindeutiger Reihenfolge.
/// Der Schlüssel ist "<lemma>|<tag>"; die Aufteilung an einem '|' ist für das Ergebnis unerheblich.
pub fn forms(fsa: &Cfsa2, lemma: &str, tag: &str) -> Vec<String> {
    if utf16_len(lemma) > CORE_LIMITS.word_utf16 || utf16_len(tag) > CORE_LIMITS.word_utf16 {
        return Vec::new();
    }
    let key = format!("{}|{}", lemma, tag);
    let kb = key.as_bytes();
    let mut prefix: Vec<u8> = Vec::with_capacity(kb.len() + 1);
    prefix.extend_from_slice(kb);
    prefix.push(SEPARATOR);
    let mut out: Vec<String> = Vec::new();
    fsa.visit(&prefix, MAX_FORMS, &mut |tail: &[u8]| {
        // JS: sep = tail.indexOf('_'); encoded = sep < 0 ? tail : tail.subarray(0, sep); if (!encoded.length) continue;
        let encoded: &[u8] = match tail.iter().position(|&b| b == SEPARATOR) {
            Some(s) => &tail[..s],
            None => tail,
        };
        if encoded.is_empty() {
            return;
        }
        let form = js_decode(&decode_suffix(kb, encoded));
        if !out.contains(&form) {
            out.push(form);
        }
    });
    out
}
