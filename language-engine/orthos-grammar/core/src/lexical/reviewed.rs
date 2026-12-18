// W7-GrammatikEngine: Lexik (Owner Paket C), vorbehaltlich C0. Seed-/Delta-Puffer (Draftbound-Wortdaten).
// Zeilenformat (in JS erzeugt, context/lexical.mjs buildReviewedRows): surface TAB lemma TAB tag TAB status TAB regions LF
// regions: leer oder Codes DE,AT,CH (Bitmaske Region::bit). Die Tag-Ableitung geschieht in JS (wie german-syntax.mjs
// Z. 137-146); der Kern übernimmt die Zeilen unverändert in Zeilenreihenfolge (Reihenfolge = JS-Referenz).
// Komplexität: Parsen O(n) über die Bytes; Abfrage O(1) im Mittel (HashMap nach Oberfläche in NFC, GL-C1 N1).
// Fehler (ungültige UTF-8-Folge, falsche Spaltenzahl, unbekannter Regionscode, Leerfeld) → Err, Code −3.
use crate::contract::Region;
use std::collections::HashMap;
use std::rc::Rc;

/// Obergrenze für den Puffer (Schutz vor überlangen Eingaben; Delta 2026.10.5 liegt bei ca. 0,5 MB).
pub const MAX_REVIEWED_BYTES: usize = 16 * 1024 * 1024;

/// Ein Seed-/Delta-Eintrag je Oberflächenform.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReviewedEntry {
    pub lemma: Rc<str>,
    /// Abgeleiteter Tag, z. B. "SUB:NOM:SIN:MAS" oder "VER:3:SIN:PRÄ:REV".
    pub tag: Rc<str>,
    /// Status aus dem Datensatz (z. B. "accepted", "regional", "genre-specific"); heute ungefiltert.
    pub status: Rc<str>,
    /// Regionsmaske (Region::bit); 0 = keine Regionalangabe.
    pub regions: u8,
}

/// Index über exakte Oberflächenformen; Einträge je Form in Eingabereihenfolge.
#[derive(Debug, Default)]
pub struct ReviewedIndex {
    map: HashMap<String, Vec<ReviewedEntry>>,
    rows: usize,
}

impl ReviewedIndex {
    /// Einträge zu einer exakten Oberflächenform (leer, wenn keine).
    pub fn get(&self, surface: &str) -> &[ReviewedEntry] {
        self.map.get(surface).map(|v| v.as_slice()).unwrap_or(&[])
    }

    /// Anzahl der Zeilen im Puffer.
    pub fn rows(&self) -> usize {
        self.rows
    }
}

/// Regionscode → Bit. Unbekannte Codes sind Fehler, damit keine Region still verloren geht.
fn region_bit(code: &str) -> Option<u8> {
    match code {
        "DE" => Some(Region::De.bit()),
        "AT" => Some(Region::At.bit()),
        "CH" => Some(Region::Ch.bit()),
        _ => None,
    }
}

/// Parst den Puffer. Fehler (Err(())) bei jeder Abweichung vom Zeilenformat.
pub fn parse(bytes: &[u8]) -> Result<ReviewedIndex, ()> {
    if bytes.len() > MAX_REVIEWED_BYTES {
        return Err(());
    }
    let text = std::str::from_utf8(bytes).map_err(|_| ())?;
    let mut index = ReviewedIndex::default();
    if text.is_empty() {
        return Ok(index);
    }
    let body = text.strip_suffix('\n').ok_or(())?;
    for line in body.split('\n') {
        let fields: Vec<&str> = line.split('\t').collect();
        if fields.len() != 5 {
            return Err(());
        }
        let (surface, lemma, tag, status, regions) =
            (fields[0], fields[1], fields[2], fields[3], fields[4]);
        if surface.is_empty() || lemma.is_empty() || tag.is_empty() {
            return Err(());
        }
        let mut mask = 0u8;
        if !regions.is_empty() {
            for code in regions.split(',') {
                mask |= region_bit(code).ok_or(())?;
            }
        }
        // GL-C1 (N1): Schlüssel in der Lexikform (NFC), damit NFD-Eingaben dieselben Zeilen treffen. Positionen sind hier ohne Belang.
        index
            .map
            .entry(super::lookup_form(surface).into_owned())
            .or_default()
            .push(ReviewedEntry {
                lemma: Rc::from(lemma),
                tag: Rc::from(tag),
                status: Rc::from(status),
                regions: mask,
            });
        index.rows += 1;
    }
    Ok(index)
}
