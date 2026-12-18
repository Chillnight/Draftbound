// W7-GrammatikEngine: Normalisierung NFC im Lexikkern (Owner Paket C, Aufgabe M2-C2), vorbehaltlich C0.
// Ohne Crate: Tabellen aus nfc_tables.rs (generiert aus V8 durch tables/gen-declared-tables.mjs), Algorithmus nach
// UAX #15: vollständige kanonische Zerlegung, stabile Ordnung nach kanonischer Klasse, Komposition mit Blockierung.
// Hangul-Silben werden algorithmisch zerlegt und zusammengesetzt (Unicode-Formeln). Rein ASCII-Text ist unverändert.
// Die kanonischen Klassen sind Ränge (nur Vergleiche und die Null zählen); das Ergebnis ist mit V8 identisch
// (Paritätstest in declared_tests.rs gegen tests/fixtures/w7-ge/declared-nfc-paritaet.json).
use super::nfc_tables::{CCC, COMP, DECOMP};
use crate::contract::{RawFinding, Segmentation};

const S_BASE: u32 = 0xAC00;
const L_BASE: u32 = 0x1100;
const V_BASE: u32 = 0x1161;
const T_BASE: u32 = 0x11A7;
const L_COUNT: u32 = 19;
const V_COUNT: u32 = 21;
const T_COUNT: u32 = 28;
const N_COUNT: u32 = V_COUNT * T_COUNT;
const S_COUNT: u32 = L_COUNT * N_COUNT;

/// Kanonische Klasse (Rang); 0 für Starter und unbekannte Codepunkte.
pub(crate) fn ccc(c: u32) -> u8 {
    match CCC.binary_search_by_key(&c, |&(k, _)| k) {
        Ok(i) => CCC[i].1,
        Err(_) => 0,
    }
}

/// Vollständige kanonische Zerlegung eines Codepunkts (Hangul algorithmisch).
fn decompose_into(c: u32, out: &mut Vec<u32>) {
    if (S_BASE..S_BASE + S_COUNT).contains(&c) {
        let s = c - S_BASE;
        out.push(L_BASE + s / N_COUNT);
        out.push(V_BASE + (s % N_COUNT) / T_COUNT);
        let t = s % T_COUNT;
        if t != 0 {
            out.push(T_BASE + t);
        }
        return;
    }
    match DECOMP.binary_search_by_key(&c, |&(k, _)| k) {
        Ok(i) => out.extend_from_slice(DECOMP[i].1),
        Err(_) => out.push(c),
    }
}

/// Kompositum zweier Codepunkte (Starter a, Nicht-Starter oder Jamo b), sonst None.
fn compose_pair(a: u32, b: u32) -> Option<u32> {
    if (L_BASE..L_BASE + L_COUNT).contains(&a) && (V_BASE..V_BASE + V_COUNT).contains(&b) {
        return Some(S_BASE + ((a - L_BASE) * V_COUNT + (b - V_BASE)) * T_COUNT);
    }
    if (S_BASE..S_BASE + S_COUNT).contains(&a)
        && (a - S_BASE).is_multiple_of(T_COUNT)
        && b > T_BASE
        && b < T_BASE + T_COUNT
    {
        return Some(a + (b - T_BASE));
    }
    COMP.binary_search_by(|&(f, s, _)| (f, s).cmp(&(a, b)))
        .ok()
        .map(|i| COMP[i].2)
}

/// Stabile Ordnung der Nicht-Starter-Läufe nach kanonischer Klasse (Einfügesortierung, nur echte Vertauschungen).
fn canonical_order(v: &mut [u32]) {
    for i in 1..v.len() {
        let cc = ccc(v[i]);
        if cc == 0 {
            continue;
        }
        let mut j = i;
        while j > 0 && ccc(v[j - 1]) > cc {
            v.swap(j - 1, j);
            j -= 1;
        }
    }
}

/// Komposition nach UAX #15: ein Zeichen wird mit dem letzten Starter verbunden, wenn es nicht blockiert ist.
fn compose(d: &[u32]) -> Vec<u32> {
    let mut out: Vec<u32> = Vec::with_capacity(d.len());
    let mut starter: Option<usize> = None;
    let mut last_cc: u8 = 0;
    for &c in d {
        let cc = ccc(c);
        if let Some(si) = starter {
            let adjacent = out.len() - 1 == si;
            let blocked = !adjacent && (last_cc == 0 || last_cc >= cc);
            if !blocked {
                if let Some(p) = compose_pair(out[si], c) {
                    out[si] = p;
                    continue;
                }
            }
        }
        if cc == 0 {
            starter = Some(out.len());
        }
        out.push(c);
        last_cc = cc;
    }
    out
}

/// NFC einer Zeichenkette (wie String.prototype.normalize('NFC')).
pub(crate) fn nfc(s: &str) -> String {
    if s.is_ascii() {
        return s.to_owned();
    }
    let mut d: Vec<u32> = Vec::with_capacity(s.len() + 4);
    for ch in s.chars() {
        decompose_into(ch as u32, &mut d);
    }
    canonical_order(&mut d);
    compose(&d).into_iter().filter_map(char::from_u32).collect()
}

// ------------------------------------------------------------------ Eingangsnormalisierung (GL-C1, Runde 2)

/// Schnelltest: true, wenn der Text sicher NFC ist. Zulässig sind ASCII, Latin-1 und alle Zeichen unter U+0300 sowie
/// U+2002 bis U+20CF (dort gibt es keine kanonische Zerlegung und keine kombinierenden Zeichen). Jedes andere Zeichen
/// ab U+0300 ergibt false; dann läuft die volle Normalisierung (exakt, nur langsamer). Der Test liest Bytes: Leitbytes
/// unter 0xCC gehören zu Zeichen unter U+0300; das Leitbyte 0xE2 beginnt U+2000 bis U+2FFF und wird über die Folgebytes
/// auf U+2002 bis U+20CF eingegrenzt.
pub(crate) fn is_nfc_certain(s: &str) -> bool {
    // Acht Bytes auf einmal: Ein Byte x ist ≥ 0xCC genau dann, wenn (x & 0x7F) + 0x34 das Bit 7 setzt und x das Bit 7 trägt.
    // Die Addition bleibt je Byte innerhalb von 8 Bit (höchstens 0xB3), darum gibt es keinen Übertrag zwischen den Bytes.
    const NIEDRIG: u64 = 0x7F7F_7F7F_7F7F_7F7F;
    const HOCH: u64 = 0x8080_8080_8080_8080;
    const VERSATZ: u64 = 0x3434_3434_3434_3434;
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if i + 8 <= b.len() {
            let acht: [u8; 8] = [
                b[i],
                b[i + 1],
                b[i + 2],
                b[i + 3],
                b[i + 4],
                b[i + 5],
                b[i + 6],
                b[i + 7],
            ];
            let w = u64::from_le_bytes(acht);
            if (w & HOCH) & ((w & NIEDRIG).wrapping_add(VERSATZ)) == 0 {
                // Acht Bytes ohne Leitbyte ab 0xCC: jedes gilt als Einzelzeichen unter U+0300 (oder Folgebyte) und ist sicher.
                i += 8;
                continue;
            }
        }
        if b[i] < 0xCC {
            i += 1;
        } else if b[i] == 0xE2 && i + 2 < b.len() && im_schnelltest_bereich(b[i + 1], b[i + 2]) {
            i += 3;
        } else {
            return false;
        }
    }
    true
}

/// Folgebytes eines dreibyteigen Zeichens mit Leitbyte E2 im Bereich U+2002 bis U+20CF.
fn im_schnelltest_bereich(c1: u8, c2: u8) -> bool {
    match c1 {
        0x80 => c2 >= 0x82,
        0x81 | 0x82 => true,
        0x83 => c2 <= 0x8F,
        _ => false,
    }
}

/// NFC eines Eingangstextes mit Abbildung der Byte-Positionen zurück in das Original. Jedes Zeichen der NFC-Form kennt die
/// Originalspanne seiner Bestandteile; so liegen Befunde und Segmente wieder über dem Originaltext (CONTEXT-DATENVERTRAG §2.4).
pub(crate) struct NfcText {
    /// Der normalisierte Text.
    pub(crate) text: String,
    /// Anfang jedes Zeichens im normalisierten Text (Byte), aufsteigend.
    starts: Vec<u32>,
    /// Originalspanne je Zeichen: Anfang und Ende seiner zusammengesetzten Bestandteile.
    ostart: Vec<u32>,
    oend: Vec<u32>,
    /// Länge des Originals in Bytes.
    olen: u32,
}

impl NfcText {
    /// Originalposition für den Beginn einer Spanne im normalisierten Text.
    pub(crate) fn beginn(&self, n: u32) -> u32 {
        if n as usize >= self.text.len() {
            return self.olen;
        }
        let i = match self.starts.binary_search(&n) {
            Ok(i) => i,
            Err(i) => i.saturating_sub(1),
        };
        self.ostart[i]
    }

    /// Originalposition für das Ende einer Spanne im normalisierten Text.
    fn ende(&self, n: u32) -> u32 {
        if n as usize >= self.text.len() {
            return self.olen;
        }
        match self.starts.binary_search(&n) {
            Ok(0) => 0,
            Ok(i) => self.oend[i - 1],
            Err(i) => self.oend[i.saturating_sub(1)],
        }
    }

    /// Befunde des normalisierten Textes auf das Original zurückführen (Spannen, Einfügestelle, Bezüge).
    pub(crate) fn befunde_zurueck(&self, findings: &mut [RawFinding]) {
        for b in findings.iter_mut() {
            b.start = self.beginn(b.start);
            b.end = self.ende(b.end);
            if b.insertion != u32::MAX {
                b.insertion = self.beginn(b.insertion);
            }
            for reference in b.related.iter_mut() {
                *reference = (self.beginn(reference.0), self.ende(reference.1));
            }
        }
    }

    /// Segmentierung des normalisierten Textes auf das Original zurückführen (Tokens, Sätze, Dialoge).
    pub(crate) fn segmentierung_zurueck(&self, seg: &mut Segmentation) {
        for t in seg.tokens.iter_mut() {
            t.start = self.beginn(t.start);
            t.end = self.ende(t.end);
        }
        for s in seg.sentences.iter_mut() {
            s.start = self.beginn(s.start);
            s.end = self.ende(s.end);
        }
        for d in seg.dialogues.iter_mut() {
            d.quote_start = self.beginn(d.quote_start);
            d.quote_end = self.ende(d.quote_end);
            if d.carrier_start != u32::MAX {
                d.carrier_start = self.beginn(d.carrier_start);
            }
            if d.carrier_end != u32::MAX {
                d.carrier_end = self.ende(d.carrier_end);
            }
        }
    }
}

/// NFC mit Positionsabbildung. Das Ergebnis entspricht nfc(s) Zeichen für Zeichen; dazu die Originalspannen.
pub(crate) fn nfc_mit_abbildung(s: &str) -> NfcText {
    // Zerlegung: jeder Bestandteil trägt die Originalspanne seines Quellzeichens.
    let mut d: Vec<(u32, u32, u32)> = Vec::with_capacity(s.len() + 4);
    let mut parts: Vec<u32> = Vec::with_capacity(4);
    for (o, ch) in s.char_indices() {
        parts.clear();
        decompose_into(ch as u32, &mut parts);
        for &c in &parts {
            d.push((c, o as u32, (o + ch.len_utf8()) as u32));
        }
    }
    // Stabile Ordnung der Nicht-Starter-Läufe (wie canonical_order, mit Spannen).
    for i in 1..d.len() {
        let cc = ccc(d[i].0);
        if cc == 0 {
            continue;
        }
        let mut j = i;
        while j > 0 && ccc(d[j - 1].0) > cc {
            d.swap(j - 1, j);
            j -= 1;
        }
    }
    // Komposition wie compose(), mit Vereinigung der Spannen des Starters.
    let mut out: Vec<(u32, u32, u32)> = Vec::with_capacity(d.len());
    let mut starter: Option<usize> = None;
    let mut last_cc: u8 = 0;
    for &(c, a, e) in &d {
        let cc = ccc(c);
        if let Some(si) = starter {
            let adjacent = out.len() - 1 == si;
            let blocked = !adjacent && (last_cc == 0 || last_cc >= cc);
            if !blocked {
                if let Some(p) = compose_pair(out[si].0, c) {
                    out[si].0 = p;
                    out[si].1 = out[si].1.min(a);
                    out[si].2 = out[si].2.max(e);
                    continue;
                }
            }
        }
        if cc == 0 {
            starter = Some(out.len());
        }
        out.push((c, a, e));
        last_cc = cc;
    }
    // Ausgabe: Text und Abbildung je Zeichen.
    let mut text = String::with_capacity(s.len());
    let mut starts = Vec::with_capacity(out.len());
    let mut ostart = Vec::with_capacity(out.len());
    let mut oend = Vec::with_capacity(out.len());
    for &(c, a, e) in &out {
        if let Some(ch) = char::from_u32(c) {
            starts.push(text.len() as u32);
            text.push(ch);
            ostart.push(a);
            oend.push(e);
        }
    }
    // Nachbearbeitung: Die Umordnung der Nicht-Starter verschiebt Spannen innerhalb eines Clusters. Ein Beginn gilt ab dem
    // kleinsten Originalbeginn des Restes (Schwanzminimum), ein Ende bis zum größten Originalende des Präfixes (Präfixmaximum).
    let n = ostart.len();
    for i in (0..n.saturating_sub(1)).rev() {
        if ostart[i + 1] < ostart[i] {
            ostart[i] = ostart[i + 1];
        }
    }
    for i in 1..n {
        if oend[i - 1] > oend[i] {
            oend[i] = oend[i - 1];
        }
    }
    NfcText {
        text,
        starts,
        ostart,
        oend,
        olen: s.len() as u32,
    }
}

/// Eingangstext für die Regeln (GL-C1, Runde 2): None, wenn der Text schon NFC ist (Schnelltest oder unveränderte
/// Normalisierung); sonst die NFC-Form mit Abbildung der Positionen.
pub(crate) fn eingang(s: &str) -> Option<NfcText> {
    if is_nfc_certain(s) {
        return None;
    }
    let n = nfc_mit_abbildung(s);
    if n.text == s {
        None
    } else {
        Some(n)
    }
}

#[cfg(test)]
mod tests {
    use super::nfc;

    #[test]
    fn nfc_fasst_zerlegte_zeichen_zusammen() {
        assert_eq!(nfc("u\u{308}ber"), "\u{fc}ber");
        assert_eq!(nfc("\u{212b}"), "\u{c5}", "Singleton Angström");
        assert_eq!(nfc("\u{340}"), "\u{300}", "Singleton kanonisch");
    }

    #[test]
    fn nfc_ordnet_nicht_starter_und_blockiert_korrekt() {
        // U+0345 (ccc 240) vor U+0301 (ccc 230): kanonische Ordnung vertauscht die beiden. "x" hat kein Komposit.
        assert_eq!(nfc("x\u{345}\u{301}"), "x\u{301}\u{345}");
        // "a" verbindet sich mit U+0301 zu U+00E1; U+0345 (ccc 240) bleibt als eigener Nicht-Starter stehen.
        assert_eq!(nfc("a\u{345}\u{301}"), "\u{e1}\u{345}");
        assert_eq!(nfc("\u{1100}\u{1161}\u{11a8}"), "\u{ac01}", "Hangul LVT");
        assert_eq!(nfc("\u{ac00}\u{11a8}"), "\u{ac01}", "Hangul LV+T");
    }

    #[test]
    fn abbildung_liefert_dieselbe_nfc_form() {
        for s in [
            "u\u{308}ber",
            "a\u{345}\u{301}",
            "\u{1100}\u{1161}\u{11a8}",
            "x\u{345}\u{301}",
            "Ha\u{308}user",
            "e\u{301}\u{302}",
            "\u{212b}",
            "\u{340}",
            "\u{ac00}\u{11a8}",
            "\u{1e9e}",
        ] {
            assert_eq!(super::nfc_mit_abbildung(s).text, nfc(s), "{s:?}");
        }
    }

    #[test]
    fn abbildung_fuehrt_spannen_auf_das_original_zurueck() {
        // Original: H(0) a(1) U+0308(2..4) u(4) s(5) e(6) r(7), 8 Bytes. NFC: H(0) ä(1..3) u(3) s(4) e(5) r(6), 7 Bytes.
        let n = super::nfc_mit_abbildung("Ha\u{308}user");
        assert_eq!(n.text, "H\u{e4}user");
        assert_eq!((n.beginn(0), n.ende(7)), (0, 8), "ganzes Wort");
        assert_eq!((n.beginn(1), n.ende(3)), (1, 4), "ä umfasst a und U+0308");
        assert_eq!(n.beginn(3), 4, "u beginnt nach dem Bestandteil U+0308");
    }

    #[test]
    fn schnelltest_erkennt_sichere_und_unsichere_texte() {
        assert!(
            super::is_nfc_certain("Häuser, „Straße“ – Ende… 2002\u{20cf}"),
            "Latin-1 und U+2002 bis U+20CF"
        );
        assert!(
            !super::is_nfc_certain("u\u{308}ber"),
            "kombinierendes Zeichen"
        );
        assert!(!super::is_nfc_certain("\u{2000}"), "U+2000 liegt außerhalb");
        assert!(
            !super::is_nfc_certain("\u{20d0}"),
            "kombinierendes Zeichen für Symbole"
        );
        assert!(!super::is_nfc_certain("\u{1e9e}"), "U+1E9E liegt außerhalb");
        assert!(super::is_nfc_certain(""), "leerer Text");
    }

    #[test]
    fn schnelltest_stimmt_mit_der_zeichenpruefung_ueberein() {
        // Referenz: jedes Zeichen unter U+0300 oder in U+2002 bis U+20CF.
        let referenz = |s: &str| {
            s.chars()
                .all(|c| (c as u32) < 0x300 || (0x2002..=0x20CF).contains(&(c as u32)))
        };
        let bausteine = [
            "a", "\u{e4}", "\u{df}", "\u{201e}", "\u{201c}", "\u{2013}", "\u{2026}", "\u{2000}",
            "\u{20d0}", "\u{301}", "\u{1e9e}", "\u{20ac}", "\u{2040}", "\u{20c0}", "x",
        ];
        for run in 0..24 {
            let mut s = String::new();
            for k in 0..(run + 9) {
                s.push_str(bausteine[(k * 7 + run) % bausteine.len()]);
            }
            assert_eq!(super::is_nfc_certain(&s), referenz(&s), "{s:?}");
            for pos in 0..=s.len() {
                if s.is_char_boundary(pos) {
                    let mut t = s.clone();
                    t.insert(pos, '\u{301}');
                    assert_eq!(super::is_nfc_certain(&t), referenz(&t), "{t:?}");
                }
            }
        }
    }

    #[test]
    fn abbildung_fuehrt_umgeordnete_cluster_auf_das_original_zurueck() {
        // Original: e(0) U+0301(1..3) U+0327(3..5) U+0323(5..7) x(7). Die Umordnung zieht U+0327 und U+0323 vor U+0301.
        let s = "e\u{301}\u{327}\u{323}x";
        let n = super::nfc_mit_abbildung(s);
        assert_eq!(n.text, nfc(s));
        assert_eq!((n.beginn(0), n.ende(0)), (0, 0), "Beginn des Clusters");
        assert_eq!(n.beginn(6), 7, "x beginnt nach dem Cluster");
        assert_eq!(n.ende(6), 7, "das Cluster endet beim größten Originalende");
    }
}
