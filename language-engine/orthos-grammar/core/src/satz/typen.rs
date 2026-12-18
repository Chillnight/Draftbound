// W7.5 Phase 1a (Schattenbetrieb): Datenmodell des Satzgerüsts nach CONTEXT-DATENVERTRAG §4 (SentenceContext).
// Positionen sind Wortindizes der SatzSicht (u16, Satz höchstens MAX_WOERTER Wörter); die Ausgabe (schreiben.rs) legt je Satz
// die Byteoffsets der Wörter bei. Abweichungen von §4 (freigegeben): `bereiche` für nicht zusammenhängende Teilsätze,
// flache Listen je Satz mit Indexverweisen, Ersatz-ID lemma#k für Verben ohne `lesarten`.
use crate::contract::Certainty;

pub const MAX_WOERTER: usize = 120;
pub const MAX_UTF16: usize = 2000;
pub const MAX_TEILSAETZE: usize = 32;
pub const MAX_GRUPPEN: usize = 96;
pub const MAX_LESARTEN: usize = 4;
pub const MAX_TIEFE: u8 = 8;
pub const MAX_BEREICHE: usize = 8;
/// Knotenbudget der Valenzzuordnung je Satz.
pub const BUDGET_KNOTEN: u32 = 40_000;
/// Der Konsistenzlöser läuft nur bei Teilsätzen bis zu dieser Wortzahl.
pub const LOESER_MAX_WOERTER: usize = 24;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum SatzType {
    Aussage = 0,
    Frage = 1,
    Imperativ = 2,
    Ausruf = 3,
    Fragment = 4,
    Unbekannt = 5,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum PartKind {
    Haupt = 0,
    Neben = 1,
    Relativ = 2,
    Infinitiv = 3,
    Insertion = 4,
    DirekteRede = 5,
    Zitat = 6,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Stellung {
    Keine = 0,
    Erst = 1,
    Zweit = 2,
    Letzt = 3,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum FieldName {
    Vor = 0,
    Medium = 1,
    Nach = 2,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Abort {
    Length = 1,
    Sicht = 2,
    Budget = 3,
    Lesartenzahl = 4,
    Depth = 5,
    Structure = 6,
}

/// Wortbereich [von, bis).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bereich {
    pub from: u16,
    pub to: u16,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Klammer {
    /// Finitum (Verbzweit/Verberst) bzw. Einleiter (Verbletzt).
    pub left: Option<u16>,
    /// Rechter Teil: nichtfinite Verbformen, Verbzusatz (bei Verbletzt der Verbalkomplex einschließlich Finitum).
    pub right: Vec<u16>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Felder {
    pub before: Option<Bereich>,
    pub medium: Option<Bereich>,
    pub after: Option<Bereich>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum GroupsKind {
    Np = 0,
    Pp = 1,
    Vp = 2,
}

/// Kasus-, Numerus- und Genusmasken (Bit je Merkmal; 0 = unbekannt).
pub mod maske {
    pub const NOM: u8 = 1;
    pub const GEN: u8 = 2;
    pub const DAT: u8 = 4;
    pub const AKK: u8 = 8;
    pub const SG: u8 = 1;
    pub const PL: u8 = 2;
    pub const MAS: u8 = 1;
    pub const FEM: u8 = 2;
    pub const NEU: u8 = 4;
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Gruppe {
    pub art: GroupsKind,
    pub teilsatz: u8,
    pub von: u16,
    pub bis: u16,
    pub head: u16,
    /// Position der Präposition (PP).
    pub praep: Option<u16>,
    pub kasus: u8,
    pub numerus: u8,
    pub genus: u8,
    /// Personenmaske (Bit 0 = 1. Person, Bit 1 = 2., Bit 2 = 3.).
    pub person: u8,
    pub koordiniert: bool,
    pub certainty: Certainty,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Komplement {
    Dass,
    Ob,
    W,
    ZuInf,
    VInf,
    /// Direkte Rede als Komplement eines Redeverbs (Begleitsatz).
    Rede,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
    Subjekt,
    Akk,
    Dat,
    Gen,
    Praed,
    /// Präpositionalergänzung; der Wert ist der Index der Präposition im Rahmentext (nicht ausgegeben), die Präposition steht in der Gruppe.
    Praep,
    Komp(Komplement),
    Angabe,
    Attribut,
    /// Reflexivpronomen eines echt reflexiven Verbs (kein Ergänzungsplatz).
    Reflexiv,
    Offen,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    Gruppe(u16),
    Wort(u16),
    Teilsatz(u8),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Zuordnung {
    pub target: Target,
    pub role: Role,
    pub expected: u8,
    pub conflict: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Lesart {
    pub sicherheit: Certainty,
    pub finit: u16,
    /// Index in satz::rahmen::alle() (Lemma, Rahmenindex), None ohne belegten Rahmen.
    pub rahmen: Option<(u16, u8)>,
    pub roles: Vec<Zuordnung>,
    pub konflikte: u8,
    /// Bitfeld der Belege: 1 Rahmen, 2 Kongruenz, 4 Löser, 8 Stellung eindeutig.
    pub reason: u8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Teilsatz {
    pub id: u8,
    pub kind: PartKind,
    pub einleiter: Option<u16>,
    pub finit: Option<u16>,
    pub stellung: Stellung,
    pub klammer: Klammer,
    pub felder: Felder,
    pub ranges: Vec<Bereich>,
    pub parents: Option<(u8, FieldName)>,
    pub lesarten: Vec<Lesart>,
    pub sicherheit: Certainty,
    pub abort: Option<Abort>,
    /// Lesarten wurden auf MAX_LESARTEN gekürzt.
    pub truncated: bool,
    /// Der Teilsatz liegt in direkter Rede.
    pub rede: bool,
    /// Bitfeld der Heuristiken: 1 geteilt, 2 Aufzählung/Rest angehängt, 4 Vorfeld mehrteilig/unsicher, 8 Finitum mehrdeutig (Homograph).
    pub heuristic: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Passung {
    Fits = 0,
    FitsNot = 1,
    Offen = 2,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Kongruenz {
    pub teilsatz: u8,
    pub lesart: u8,
    pub subjekt: u16,
    pub finit: u16,
    pub person: u8,
    pub numerus: u8,
    pub result: Passung,
    pub sicherheit: Certainty,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rektion {
    pub teilsatz: u8,
    pub lesart: u8,
    pub kopf: u16,
    pub abhaengig: Target,
    pub expected_kasus: u8,
    pub rahmen: (u16, u8),
    pub sicherheit: Certainty,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Marker {
    pub negation: Vec<u16>,
    pub konjunktiv: Vec<u16>,
    pub koordination: Vec<u16>,
    pub hypothese: Vec<u16>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Boundaries {
    pub depth: u8,
    pub lesarten_max: u8,
    pub abgeschnitten: bool,
    pub abort_satz: Option<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WordPos {
    pub start: u32,
    pub end: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SatzKontext {
    pub satz: u32,
    pub ty: SatzType,
    pub words: Vec<WordPos>,
    pub teilsaetze: Vec<Teilsatz>,
    pub gruppen: Vec<Gruppe>,
    pub kongruenz: Vec<Kongruenz>,
    pub rektion: Vec<Rektion>,
    pub marker: Marker,
    pub boundaries: Boundaries,
}

impl SatzKontext {
    pub fn leer(satz: u32, abbruch: Abort) -> SatzKontext {
        SatzKontext {
            satz,
            ty: SatzType::Unbekannt,
            words: Vec::new(),
            teilsaetze: Vec::new(),
            gruppen: Vec::new(),
            kongruenz: Vec::new(),
            rektion: Vec::new(),
            marker: Marker::default(),
            boundaries: Boundaries {
                depth: 0,
                lesarten_max: MAX_LESARTEN as u8,
                abgeschnitten: false,
                abort_satz: Some(abbruch as u8),
            },
        }
    }
}
