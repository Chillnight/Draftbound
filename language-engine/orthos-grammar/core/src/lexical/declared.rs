// W7-GrammatikEngine: Deklarierte Wörter im Lexikkern (Owner Paket C, Aufgabe M2-C2), vorbehaltlich C0.
// F2-03 Vormerkung Vertragsfassung 2 – vorbehaltlich C0; nicht Teil von Fassung 1.1.
// Zeilenpuffer (set_declared, lib.rs): je Zeile  phrase TAB lemma TAB source TAB caseSensitive(0|1) LF,
// source ∈ world-entry | project-word | personal-word. Die JS-Seite (context/declared.mjs) baut den Puffer.
// Semantik wie language-engine/lexicons.mjs resolveLexiconEntry: Schlüssel = languageFold(phrase); je Schlüssel gewinnt
// die höchste Priorität (world-entry 3 > project-word 2 > personal-word 1), bei Gleichstand die erste Zeile; nur bei
// caseSensitive = 1 muss die NFC-Form des Wortes genau gleich der Phrase sein. Der Puffer wird vor Gebrauch in NFC gebracht.
// Grenzen (CONTEXT-DATENVERTRAG §8/§11, Vertragsvorschlag F2-03): je Eintrag höchstens 100 UTF-16-Einheiten (alle Quellen),
// höchstens 20.000 persönliche Einträge, höchstens 60.000 Einträge insgesamt, höchstens 4 MiB. Ein leerer Puffer hebt alle
// Deklarationen auf. Fehler: negative Codes (siehe `codes`); der bisherige Stand bleibt dann aktiv.
// Revision: FNV-1a 32 Bit mit zwei Ausgangsbasen (64 Bit als Hex) über die sortierten Gewinnerzeilen
//   source TAB phrase TAB lemma TAB caseSensitive TAB Sprache LF, Sprache fest "de" (alle deutschen Regionen gleich).
use super::fnv1a32;
use super::fold::language_fold;
use super::nfc::nfc;
use super::FNV_BASIS_STANDARD;
use std::collections::HashMap;

/// Grenzen (siehe Kopfkommentar).
pub const ENTRY_UTF16_MAX: usize = 100;
pub const PERSONAL_MAX: usize = 20_000;
pub const TOTAL_MAX: usize = 60_000;
pub const BYTES_MAX: usize = 4 * 1024 * 1024;
/// Zweite FNV-Ausgangsbasis (64-Bit-Revision).
pub const FNV_BASIS_ALT: u32 = 0x9e37_79b9;

/// Fehlercodes der Deklarationsübergabe (negativ; 0 = ok).
pub mod codes {
    /// Puffer nicht gültig (UTF-8, Zeilenende, Feldanzahl, Steuerzeichen, Wahlwert caseSensitive).
    pub const FORMAT: i32 = -10;
    /// Unbekannte Quelle.
    pub const SOURCE: i32 = -11;
    /// Eintrag über 100 UTF-16-Einheiten oder leer.
    pub const ENTRY_LENGTH: i32 = -12;
    /// Mehr als 20.000 persönliche Einträge.
    pub const PERSONAL_COUNT: i32 = -13;
    /// Mehr als 60.000 Einträge insgesamt.
    pub const TOTAL_COUNT: i32 = -14;
    /// Puffer größer als 4 MiB.
    pub const BYTES: i32 = -15;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DeclaredSource {
    WorldEntry,
    ProjectWord,
    PersonalWord,
}

impl DeclaredSource {
    fn parse(s: &str) -> Option<DeclaredSource> {
        match s {
            "world-entry" => Some(DeclaredSource::WorldEntry),
            "project-word" => Some(DeclaredSource::ProjectWord),
            "personal-word" => Some(DeclaredSource::PersonalWord),
            _ => None,
        }
    }

    /// Priorität bei Schlüsselgleichstand (höher gewinnt).
    pub fn priority(self) -> u8 {
        match self {
            DeclaredSource::WorldEntry => 3,
            DeclaredSource::ProjectWord => 2,
            DeclaredSource::PersonalWord => 1,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            DeclaredSource::WorldEntry => "world-entry",
            DeclaredSource::ProjectWord => "project-word",
            DeclaredSource::PersonalWord => "personal-word",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DeclaredEntry {
    /// Phrase in NFC (das deklarierte Wort).
    pub phrase: String,
    /// Lemma in NFC (Titel bei Welteinträgen, sonst die Phrase).
    pub lemma: String,
    pub source: DeclaredSource,
    pub case_sensitive: bool,
}

/// Deklarationsmenge: je Schlüssel genau ein Gewinner.
#[derive(Clone, Debug, Default)]
pub struct DeclaredSet {
    by_key: HashMap<String, DeclaredEntry>,
    revision: String,
}

fn utf16_units(s: &str) -> usize {
    s.encode_utf16().count()
}

fn revision_of(by_key: &HashMap<String, DeclaredEntry>) -> String {
    let mut lines: Vec<String> = by_key
        .values()
        .map(|e| {
            format!(
                "{}\t{}\t{}\t{}\tde\n",
                e.source.name(),
                e.phrase,
                e.lemma,
                e.case_sensitive as u8
            )
        })
        .collect();
    lines.sort();
    let mut bytes: Vec<u8> = Vec::new();
    for line in &lines {
        bytes.extend_from_slice(line.as_bytes());
    }
    format!(
        "{:08x}{:08x}",
        fnv1a32(&bytes, FNV_BASIS_STANDARD),
        fnv1a32(&bytes, FNV_BASIS_ALT)
    )
}

impl DeclaredSet {
    /// Keine Deklarationen.
    pub fn empty() -> DeclaredSet {
        DeclaredSet {
            by_key: HashMap::new(),
            revision: revision_of(&HashMap::new()),
        }
    }

    /// Liest einen Zeilenpuffer. Leerer Puffer = keine Deklarationen. Fehler: Code aus `codes`.
    pub fn parse(buf: &[u8]) -> Result<DeclaredSet, i32> {
        if buf.len() > BYTES_MAX {
            return Err(codes::BYTES);
        }
        if buf.is_empty() {
            return Ok(DeclaredSet::empty());
        }
        let text = std::str::from_utf8(buf).map_err(|_| codes::FORMAT)?;
        if !text.ends_with('\n') {
            return Err(codes::FORMAT);
        }
        let mut by_key: HashMap<String, DeclaredEntry> = HashMap::new();
        let mut lines = 0usize;
        let mut personal = 0usize;
        for line in text[..text.len() - 1].split('\n') {
            let fields: Vec<&str> = line.split('\t').collect();
            if fields.len() != 4 {
                return Err(codes::FORMAT);
            }
            if fields[0].is_empty() || fields[1].is_empty() {
                return Err(codes::FORMAT);
            }
            if fields.iter().any(|f| f.chars().any(|c| (c as u32) < 0x20)) {
                return Err(codes::FORMAT);
            }
            let source = DeclaredSource::parse(fields[2]).ok_or(codes::SOURCE)?;
            let case_sensitive = match fields[3] {
                "0" => false,
                "1" => true,
                _ => return Err(codes::FORMAT),
            };
            let phrase = nfc(fields[0]);
            let lemma = nfc(fields[1]);
            if utf16_units(&phrase) > ENTRY_UTF16_MAX || utf16_units(&lemma) > ENTRY_UTF16_MAX {
                return Err(codes::ENTRY_LENGTH);
            }
            lines += 1;
            if lines > TOTAL_MAX {
                return Err(codes::TOTAL_COUNT);
            }
            if source == DeclaredSource::PersonalWord {
                personal += 1;
                if personal > PERSONAL_MAX {
                    return Err(codes::PERSONAL_COUNT);
                }
            }
            let key = language_fold(&phrase);
            let entry = DeclaredEntry {
                phrase,
                lemma,
                source,
                case_sensitive,
            };
            let keep_previous = matches!(by_key.get(&key), Some(prev) if prev.source.priority() >= source.priority());
            if !keep_previous {
                by_key.insert(key, entry);
            }
        }
        let revision = revision_of(&by_key);
        Ok(DeclaredSet { by_key, revision })
    }

    /// Anzahl der Schlüssel (Gewinner).
    pub fn len(&self) -> usize {
        self.by_key.len()
    }

    pub fn is_empty(&self) -> bool {
        self.by_key.is_empty()
    }

    /// Inhaltsrevision (64 Bit als 16 Hex-Zeichen).
    pub fn revision(&self) -> &str {
        &self.revision
    }

    /// Deklarierter Eintrag zu einem Wort nach resolveLexiconEntry-Semantik.
    pub fn lookup(&self, word: &str) -> Option<&DeclaredEntry> {
        if self.by_key.is_empty() {
            return None;
        }
        let entry = self.by_key.get(&language_fold(word))?;
        if entry.case_sensitive && nfc(word) != entry.phrase {
            return None;
        }
        Some(entry)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn buf(lines: &[&str]) -> Vec<u8> {
        let mut s = String::new();
        for l in lines {
            s.push_str(l);
            s.push('\n');
        }
        s.into_bytes()
    }

    #[test]
    fn leerer_puffer_hebt_alles_auf() {
        let set = DeclaredSet::parse(b"").expect("leer ist gültig");
        assert!(set.is_empty());
        assert!(set.lookup("Guvuin").is_none());
    }

    #[test]
    fn grenzen_und_fehlercodes() {
        assert_eq!(
            DeclaredSet::parse(b"Guvuin\tGuvuin\tproject-word\t0").err(),
            Some(codes::FORMAT),
            "fehlendes LF"
        );
        assert_eq!(
            DeclaredSet::parse(&buf(&["Guvuin\tGuvuin\tproject-word"])).err(),
            Some(codes::FORMAT),
            "drei Felder"
        );
        assert_eq!(
            DeclaredSet::parse(&buf(&["Guvuin\tGuvuin\tfremd\t0"])).err(),
            Some(codes::SOURCE)
        );
        assert_eq!(
            DeclaredSet::parse(&buf(&["Guvuin\tGuvuin\tproject-word\t2"])).err(),
            Some(codes::FORMAT),
            "Wahlwert"
        );
        assert_eq!(
            DeclaredSet::parse(&buf(&["\tGuvuin\tproject-word\t0"])).err(),
            Some(codes::FORMAT),
            "leere Phrase"
        );
        assert_eq!(
            DeclaredSet::parse(&buf(&["Guvuin\tKa\relin\tproject-word\t0"])).err(),
            Some(codes::FORMAT),
            "Steuerzeichen"
        );
        let long = "x".repeat(101);
        let line_long = format!("{long}\t{long}\tproject-word\t0");
        assert_eq!(
            DeclaredSet::parse(&buf(&[line_long.as_str()])).err(),
            Some(codes::ENTRY_LENGTH)
        );
        let hundert = "x".repeat(100);
        let zeile_hundert = format!("{hundert}\t{hundert}\tpersonal-word\t0");
        assert!(
            DeclaredSet::parse(&buf(&[zeile_hundert.as_str()])).is_ok(),
            "100 Einheiten erlaubt"
        );
        assert_eq!(
            DeclaredSet::parse(&[0xff, 0x0a]).err(),
            Some(codes::FORMAT),
            "ungültiges UTF-8"
        );
        let zu_gross = vec![b'\n'; BYTES_MAX + 1];
        assert_eq!(DeclaredSet::parse(&zu_gross).err(), Some(codes::BYTES));
    }

    #[test]
    fn persoenliche_und_gesamtgrenze() {
        let personal: Vec<String> = (0..PERSONAL_MAX)
            .map(|i| format!("Wort{i}\tWort{i}\tpersonal-word\t0"))
            .collect();
        let refs: Vec<&str> = personal.iter().map(|s| s.as_str()).collect();
        assert_eq!(
            DeclaredSet::parse(&buf(&refs)).map(|s| s.len()).ok(),
            Some(PERSONAL_MAX)
        );
        let mut more = refs.clone();
        more.push("Zusatz\tZusatz\tpersonal-word\t0");
        assert_eq!(
            DeclaredSet::parse(&buf(&more)).err(),
            Some(codes::PERSONAL_COUNT)
        );
        let mut total: Vec<String> = (0..TOTAL_MAX)
            .map(|i| format!("Welt{i}\tWelt{i}\tworld-entry\t0"))
            .collect();
        total.push("Mehr\tMehr\tworld-entry\t0".to_string());
        let refs2: Vec<&str> = total.iter().map(|s| s.as_str()).collect();
        assert_eq!(
            DeclaredSet::parse(&buf(&refs2)).err(),
            Some(codes::TOTAL_COUNT)
        );
    }

    #[test]
    fn prioritaet_und_erste_angabe_gewinnen() {
        let set = DeclaredSet::parse(&buf(&[
            "Guvuin\tGuvuin\tpersonal-word\t0",
            "guvuin\tGuvuin\tworld-entry\t0",
            "Ulmenfeld\tUlmenfeld\tproject-word\t0",
            "ULMENFELD\tULMENFELD\tproject-word\t0",
        ]))
        .unwrap();
        assert_eq!(
            set.lookup("GUVUIN").map(|e| e.source),
            Some(DeclaredSource::WorldEntry)
        );
        assert_eq!(
            set.lookup("Ulmenfeld").map(|e| e.lemma.as_str()),
            Some("Ulmenfeld"),
            "Gleichstand: erste Angabe"
        );
        assert_eq!(set.len(), 2);
    }

    #[test]
    fn gross_and_kleinschreibung_and_case_sensitive() {
        let set = DeclaredSet::parse(&buf(&[
            "Orks\tOrks\tproject-word\t0",
            "Ulm\tUlm\tproject-word\t1",
        ]))
        .unwrap();
        assert!(set.lookup("orks").is_some(), "Schlüssel über languageFold");
        assert!(
            set.lookup("ULM").is_none(),
            "caseSensitive: exakte Schreibung"
        );
        assert!(set.lookup("Ulm").is_some());
    }

    #[test]
    fn revision_aendert_sich_bei_inhalt_und_nicht_bei_reihenfolge() {
        let a = DeclaredSet::parse(&buf(&[
            "Guvuin\tGuvuin\tproject-word\t0",
            "Orks\tOrks\tproject-word\t0",
        ]))
        .unwrap();
        let b = DeclaredSet::parse(&buf(&[
            "Orks\tOrks\tproject-word\t0",
            "Guvuin\tGuvuin\tproject-word\t0",
        ]))
        .unwrap();
        assert_eq!(
            a.revision(),
            b.revision(),
            "gleicher Inhalt, andere Reihenfolge"
        );
        let c = DeclaredSet::parse(&buf(&[
            "Guvuin\tGuvuin\tproject-word\t0",
            "Zwerg\tZwerg\tproject-word\t0",
        ]))
        .unwrap();
        assert_eq!(a.len(), c.len());
        assert_ne!(a.revision(), c.revision(), "gleiche Anzahl, anderes Wort");
    }
}
