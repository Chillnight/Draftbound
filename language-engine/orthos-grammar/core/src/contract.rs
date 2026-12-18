// W7-GrammatikEngine: Kernvertrag (Owner Paket A, technische Leitung), Fassung 1 – vorbehaltlich C0.
// Gemeinsame Typen der Module segment (Paket B), lexical (Paket C) und rules (Paket D) sowie die Binärformate
// der Ergebnispuffer, die die JS-Seite (language-engine/context/contract.mjs) dekodiert.
// Änderungen nur durch Paket A; Wünsche der Pakete B/C/D als Eskalation an die technische Leitung.
// Positionen: UTF-8-Byteoffsets in den übergebenen Text (u32). Die JS-Glue bildet sie reversibel auf UTF-16 ab
// (CONTEXT-DATENVERTRAG.md §2.4). Alle Ganzzahlen in Puffern little-endian.
use std::rc::Rc;

/// ABI-Version des Kerns (contract_version); muss mit CORE_CONTRACT_VERSION in context/contract.mjs übereinstimmen.
/// ABI 2 (SCHNITTSTELLEN.md §2a, C0-K08): Regelmaske OGM2, check_v2, state_serial, rule_table, build_revision.
pub const CORE_CONTRACT_VERSION: u32 = 2;

/// Fähigkeitsbits (core_features, SCHNITTSTELLEN.md §2a). DECLARED_V2 ist nicht gesetzt: der Deklarationspuffer v2
/// gehört zu Paket C und fehlt in dieser Arbeitskopie.
pub mod core_feature {
    pub const SET_DECLARED: u32 = 1 << 0;
    pub const SET_EPOCH: u32 = 1 << 1;
    pub const RULE_MASK_V2: u32 = 1 << 2;
    pub const DECLARED_V2: u32 = 1 << 3;
    pub const STATE_SERIAL: u32 = 1 << 4;
    pub const BUILD_REVISION: u32 = 1 << 5;
    pub const RULE_TABLE: u32 = 1 << 6;
    /// W7.5 Phase 1a: Satzgerüst im Schattenbetrieb (Export satz_kontext, Schalter set_satz_schalter, Puffer OGK1). Nicht verlangt.
    pub const SATZ_KONTEXT: u32 = 1 << 7;
    /// DETERMINISMUS: export set_document_evidence (document context of the spelling epoch, rules/document.rs).
    pub const DOCUMENT_EVIDENCE: u32 = 1 << 8;
    /// CODE-STANDARD D: export set_chat_spans (chat lines handed over by the caller, rules/chat.rs). Optional: without it nothing is exempted as chat.
    pub const CHAT_SPANS: u32 = 1 << 9;
    /// FEHLALARM-RK24N: export set_abbreviation_spans (abbreviation words handed over by the caller, rules/abbreviation.rs). Optional: without it only the shape rule applies.
    pub const ABBREVIATION_SPANS: u32 = 1 << 10;
    /// F8b: exports set_speech_spans and clear_speech_spans (the spans of direct speech handed over by the caller, rules/speech.rs). Optional: without
    /// them the kernel pairs the quotation marks itself.
    pub const SPEECH_SPANS: u32 = 1 << 11;
}

/// Vom Kern gemeldete Fähigkeiten (core_features) ohne DECLARED_V2.
pub const CORE_FEATURES: u32 = core_feature::SET_DECLARED
    | core_feature::SET_EPOCH
    | core_feature::RULE_MASK_V2
    | core_feature::STATE_SERIAL
    | core_feature::BUILD_REVISION
    | core_feature::RULE_TABLE
    | core_feature::SATZ_KONTEXT
    | core_feature::DOCUMENT_EVIDENCE
    | core_feature::CHAT_SPANS
    | core_feature::ABBREVIATION_SPANS
    | core_feature::SPEECH_SPANS;

/// Magie des Regelmaskenformats OGM2 (little-endian; SCHNITTSTELLEN.md §2a).
pub const MASKE_V2_MAGIC: &[u8; 4] = b"OGM2";

/// Rückgabecodes von set_rule_mask (SCHNITTSTELLEN.md §2a, Tabelle der Fassung 2).
pub mod mask_code {
    pub const FORMAT: i32 = -20;
    pub const RULE_COUNT: i32 = -21;
    pub const TABLE_HASH: i32 = -22;
    pub const FILL_BITS: i32 = -23;
}

pub type ByteOff = u32;

// ------------------------------------------------------------------ Region
/// Region der Prüfung (project.language). Englisch erreicht den Kern nie (G4b).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Region {
    De = 0,
    At = 1,
    Ch = 2,
}
impl Region {
    pub fn from_code(code: i32) -> Option<Region> {
        match code {
            0 => Some(Region::De),
            1 => Some(Region::At),
            2 => Some(Region::Ch),
            _ => None,
        }
    }
    /// Bit dieser Region in Regionsmasken (Candidate::regions).
    pub fn bit(self) -> u8 {
        1 << (self as u8)
    }
}

// ------------------------------------------------------------------ Segmentierung (Paket B)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum TokenKind {
    Word = 0,
    Number = 1,
    Punct = 2,
    Space = 3,
    SoftBreak = 4,
    BlockBreak = 5,
}

pub mod token_flags {
    /// Wort endet mit Elisionsapostroph ("wollt'").
    pub const ELIDED: u16 = 1;
    /// Punkt nach diesem Wort gehört zu einer Abkürzung.
    pub const ABBREVIATION: u16 = 2;
    /// erstes Wort eines Satzes.
    pub const SENTENCE_INITIAL: u16 = 4;
    /// kurzes Zitat/Erwähnung (≤ 3 Wörter in Anführungszeichen), von der Analyse ausgenommen.
    pub const MENTION: u16 = 8;
    /// Token innerhalb direkter Rede.
    pub const IN_SPEECH: u16 = 16;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Token {
    pub kind: TokenKind,
    pub start: ByteOff,
    pub end: ByteOff,
    pub flags: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sentence {
    /// Tokenbereich [tok_start, tok_end) in Segmentation::tokens.
    pub tok_start: u32,
    pub tok_end: u32,
    pub start: ByteOff,
    pub end: ByteOff,
    /// Satzschlusszeichen als Unicode-Skalar (0 = keins, z. B. Absatzende).
    pub terminal: u32,
}

/// Satzart nach dem Satzschlusszeichen (Merkmal der Satzschicht, GL-P1 Runde 2): Frage, Ausruf oder Aussage.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Satzart {
    Aussage,
    Frage,
    Ausruf,
}

impl Sentence {
    /// Satzart aus dem Satzschlusszeichen (`terminal`, Unicode-Skalar). Ohne Schlusszeichen (Absatzende) eine Aussage.
    pub fn satzart(&self) -> Satzart {
        match char::from_u32(self.terminal) {
            Some('?') => Satzart::Frage,
            Some('!') => Satzart::Ausruf,
            _ => Satzart::Aussage,
        }
    }
}

/// Grund, aus dem ein Teilsatz endet (Vorbild german-syntax.mjs clauses()).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Boundary {
    None = 0,
    Comma = 1,
    Semicolon = 2,
    Colon = 3,
    Dash = 4,
    Bracket = 5,
    Quote = 6,
    SentenceEnd = 7,
    Other = 8,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Clause {
    /// Satzindex in Segmentation::sentences.
    pub sentence: u32,
    /// Indizes der Wort-/Zahltoken (Erwähnungen ausgenommen) in Segmentation::tokens.
    pub words: Vec<u32>,
    pub end_boundary: Boundary,
    /// Satzzeichen-Token, das den Teilsatz beendet (u32::MAX = keins).
    pub end_token: u32,
}

/// Dialogsegment (direkte Rede mit optionalem Begleitsatz, § 79 RW2024).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Dialogue {
    pub quote_start: ByteOff,
    pub quote_end: ByteOff,
    pub carrier_start: ByteOff,
    pub carrier_end: ByteOff,
}

#[derive(Clone, Debug, Default)]
pub struct Segmentation {
    pub tokens: Vec<Token>,
    pub sentences: Vec<Sentence>,
    pub clauses: Vec<Clause>,
    pub dialogues: Vec<Dialogue>,
    /// true, wenn eine Grenze (CORE_LIMITS) gegriffen hat; dann Layerstatus partial.
    pub truncated: bool,
}

// ------------------------------------------------------------------ Lexik (Paket C)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Source {
    Morphology = 0,
    Reviewed = 1,
    ProjectWord = 2,
    PersonalWord = 3,
    WorldEntry = 4,
    Heuristic = 5,
}

pub mod candidate_flags {
    pub const CAPITALISATION_AMBIGUOUS: u16 = 1;
    pub const FROM_LOWERCASED: u16 = 2;
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Candidate {
    pub lemma: Rc<str>,
    /// Originaltag german-pos-dict bzw. Seed (z. B. "SUB:NOM:SIN:MAS"), Merkmale über lexical::features().
    pub tag: Rc<str>,
    pub source: Source,
    /// Regionsmaske (Region::bit); 0 = keine Regionalangabe (gilt nicht als Regionalbeleg).
    pub regions: u8,
    pub flags: u16,
}

pub mod analysis_flags {
    pub const UNKNOWN_WORD: u16 = 1;
    pub const DECLARED: u16 = 2;
    pub const TRUNCATED: u16 = 4;
    pub const CONFLICTING_SOURCES: u16 = 8;
    pub const TOO_LONG: u16 = 16;
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct WordAnalysis {
    pub candidates: Rc<[Candidate]>,
    pub flags: u16,
}

/// Lesende Lexiksicht. Paket C liefert die echte Implementierung; Paket D testet gegen Fixtures.
pub trait Lexicon {
    /// Analysen einer Wortform. `sentence_initial`: zusätzlich die kleingeschriebene Form nachschlagen
    /// (Großschreibung erzwingt kein Nomen, CE-03). Höchstens CORE_LIMITS.candidates_per_word Kandidaten, sonst TRUNCATED.
    fn analyze(&self, word: &str, sentence_initial: bool, region: Region) -> WordAnalysis;
    /// Synthese: Lemma + exakter Tag → Formen (höchstens CORE_LIMITS.forms_per_synthesis).
    fn synthesize(&self, lemma: &str, tag: &str) -> Vec<String>;
    /// Build-/Datenkennung für Cache-Schlüssel (builds.lexical).
    fn revision(&self) -> &str;
    /// Paket 13 (Ziel B): Nomenlesarten (Lemma, Tag) eines unbekannten Kompositums aus dem Grundwort; Standard: keine.
    fn kompositum_lesarten(&self, _word: &str) -> Vec<(String, String)> {
        Vec::new()
    }
    /// QG4 P2: Lesarten (Lemma, Tag) eines unbekannten Wortes aus einem bekannten Kopf (Partikel + finites Verb in einem Wort, zusammengesetztes
    /// Adjektiv). Nur die Wortsicht der Regeln (rules::words) liest sie; `analyze` bleibt unverändert, damit Regeln, die über das Lexikon
    /// prüfen, ob ein Wort belegt ist (Zusammenschreibung), ein unbekanntes Wort weiter als unbekannt sehen. Standard: keine.
    fn derived_lesarten(&self, _word: &str) -> Vec<(String, String)> {
        Vec::new()
    }
    /// Paket 17 (Ziel B): Das Lemma ist ein gesichertes Alltagskompositum (kuratierte Liste); Standard: nein.
    fn lemma_secured(&self, _lemma: &str) -> bool {
        false
    }
    /// F4: tags of a word form exactly as written, from the dictionary alone: no declared project words, no reviewed rows,
    /// no supplement, no region, no lower-case lookup. The sentence segmentation asks it (segment/boundary.rs), so the cut
    /// of a text depends on the text and the dictionary only. Default: none (every word is unknown, the cut is the one of
    /// a kernel without a dictionary).
    fn dictionary_tags(&self, _form: &str) -> Vec<Rc<str>> {
        Vec::new()
    }
}

// ------------------------------------------------------------------ Befunde (Paket D)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Certainty {
    Certain = 0,
    Likely = 1,
    Ambiguous = 2,
    Unknown = 3,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Kind {
    Error = 0,
    Option = 1,
    Hint = 2,
    Style = 3,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum EditSafety {
    MinimalInsert = 0,
    SingleToken = 1,
    MultiToken = 2,
    SuggestOnly = 3,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Replacement {
    pub value: String,
    pub safety: EditSafety,
}

/// Rohbefund des Kerns; Erklärungstexte entstehen in JS aus `evidence` (G-47).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RawFinding {
    /// Index in rules::RULES.
    pub rule: u16,
    pub start: ByteOff,
    pub end: ByteOff,
    /// Einfügeposition eines fehlenden Satzzeichens (u32::MAX = keine), vgl. model.mjs insertion.
    pub insertion: ByteOff,
    pub related: Vec<(ByteOff, ByteOff)>,
    pub replacements: Vec<Replacement>,
    pub kind: Kind,
    pub certainty: Certainty,
    /// Merkmale für die Erklärung: (Schlüssel, Wert), z. B. ("verb","läuft"), ("number","PLU"). Höchstens 16.
    pub evidence: Vec<(String, String)>,
}

/// Regeldeklaration (CONTEXT-SCHNITTSTELLEN.md §2 Frage 4); rules::RULES ist die Tabelle.
pub struct RuleDecl {
    pub id: &'static str,
    pub version: u16,
    pub family: &'static str,
    /// Kompatibilitätskategorie (model.mjs ISSUE_CATEGORIES).
    pub category: &'static str,
    pub depends_on: &'static [&'static str],
    pub norm_ref: &'static str,
}

// ------------------------------------------------------------------ Grenzen (vorläufig bis M0b)
pub struct Limits {
    pub text_bytes: usize,
    pub word_utf16: usize,
    pub candidates_per_word: usize,
    pub forms_per_synthesis: usize,
    pub findings: usize,
    pub evidence_items: usize,
    pub lexical_cache_entries: usize,
    pub lexical_cache_bytes: usize,
}
pub const CORE_LIMITS: Limits = Limits {
    text_bytes: 48_000, // ≥ 12.000 UTF-16-Einheiten × 4 Byte
    word_utf16: 80,
    candidates_per_word: 64, // intern; die Antwort an JS kürzt auf 8 (+TRUNCATED)
    forms_per_synthesis: 16,
    findings: 2000,
    evidence_items: 16,
    lexical_cache_entries: 20_000,
    lexical_cache_bytes: 8 * 1024 * 1024,
};

// ------------------------------------------------------------------ Binärformate (JS-Dekoder in contract.mjs)
fn put_u8(o: &mut Vec<u8>, v: u8) {
    o.push(v);
}
fn put_u16(o: &mut Vec<u8>, v: u16) {
    o.extend_from_slice(&v.to_le_bytes());
}
fn put_u32(o: &mut Vec<u8>, v: u32) {
    o.extend_from_slice(&v.to_le_bytes());
}
fn put_str(o: &mut Vec<u8>, s: &str) {
    put_u32(o, s.len() as u32);
    o.extend_from_slice(s.as_bytes());
}

/// Befundpuffer: magic "OGF1", u32 Anzahl; je Befund: u16 rule, u32 start, u32 end, u32 insertion, u8 kind,
/// u8 certainty, u16 nRelated, je (u32,u32); u16 nRepl, je (u8 safety, str); u16 nEvidence, je (str key, str value).
/// str = u32 Bytelänge + UTF-8.
pub fn write_findings(out: &mut Vec<u8>, findings: &[RawFinding]) {
    out.clear();
    out.extend_from_slice(b"OGF1");
    put_u32(out, findings.len() as u32);
    for f in findings {
        put_u16(out, f.rule);
        put_u32(out, f.start);
        put_u32(out, f.end);
        put_u32(out, f.insertion);
        put_u8(out, f.kind as u8);
        put_u8(out, f.certainty as u8);
        put_u16(out, f.related.len() as u16);
        for (a, b) in &f.related {
            put_u32(out, *a);
            put_u32(out, *b);
        }
        put_u16(out, f.replacements.len() as u16);
        for r in &f.replacements {
            put_u8(out, r.safety as u8);
            put_str(out, &r.value);
        }
        let ev = &f.evidence[..f.evidence.len().min(CORE_LIMITS.evidence_items)];
        put_u16(out, ev.len() as u16);
        for (k, v) in ev {
            put_str(out, k);
            put_str(out, v);
        }
    }
}

/// Segmentierungspuffer: magic "OGS1", u8 truncated, u32 nTokens, je (u8 kind, u32 start, u32 end, u16 flags);
/// u32 nSentences, je (u32 tokStart, u32 tokEnd, u32 start, u32 end, u32 terminal);
/// u32 nClauses, je (u32 sentence, u8 boundary, u32 endToken, u32 nWords, je u32);
/// u32 nDialogues, je (u32 quoteStart, u32 quoteEnd, u32 carrierStart, u32 carrierEnd).
pub fn write_segmentation(out: &mut Vec<u8>, s: &Segmentation) {
    out.clear();
    out.extend_from_slice(b"OGS1");
    put_u8(out, s.truncated as u8);
    put_u32(out, s.tokens.len() as u32);
    for t in &s.tokens {
        put_u8(out, t.kind as u8);
        put_u32(out, t.start);
        put_u32(out, t.end);
        put_u16(out, t.flags);
    }
    put_u32(out, s.sentences.len() as u32);
    for x in &s.sentences {
        put_u32(out, x.tok_start);
        put_u32(out, x.tok_end);
        put_u32(out, x.start);
        put_u32(out, x.end);
        put_u32(out, x.terminal);
    }
    put_u32(out, s.clauses.len() as u32);
    for c in &s.clauses {
        put_u32(out, c.sentence);
        put_u8(out, c.end_boundary as u8);
        put_u32(out, c.end_token);
        put_u32(out, c.words.len() as u32);
        for w in &c.words {
            put_u32(out, *w);
        }
    }
    put_u32(out, s.dialogues.len() as u32);
    for d in &s.dialogues {
        put_u32(out, d.quote_start);
        put_u32(out, d.quote_end);
        put_u32(out, d.carrier_start);
        put_u32(out, d.carrier_end);
    }
}

/// Analysepuffer eines Wortes: magic "OGA1", u16 flags, u16 n (≤ 8 für JS), je (u8 source, u8 regions, u16 flags, str lemma, str tag).
pub fn write_analysis(out: &mut Vec<u8>, a: &WordAnalysis, max: usize) {
    out.clear();
    out.extend_from_slice(b"OGA1");
    let n = a.candidates.len().min(max);
    let flags = if a.candidates.len() > max {
        a.flags | analysis_flags::TRUNCATED
    } else {
        a.flags
    };
    put_u16(out, flags);
    put_u16(out, n as u16);
    for c in a.candidates.iter().take(n) {
        put_u8(out, c.source as u8);
        put_u8(out, c.regions);
        put_u16(out, c.flags);
        put_str(out, &c.lemma);
        put_str(out, &c.tag);
    }
}

// ------------------------------------------------------------------ Satzgerüst (W7.5 Phase 1a, Schattenbetrieb)
use crate::satz::{FieldName, Komplement, Role, SatzKontext, Target};

fn put_i16(o: &mut Vec<u8>, v: i32) {
    o.extend_from_slice(&(v as i16).to_le_bytes());
}
fn range_opt(o: &mut Vec<u8>, b: Option<crate::satz::Bereich>) {
    match b {
        Some(b) => {
            put_u16(o, b.from);
            put_u16(o, b.to);
        }
        None => {
            put_u16(o, 0xFFFF);
            put_u16(o, 0xFFFF);
        }
    }
}
fn put_target(o: &mut Vec<u8>, z: Target) {
    match z {
        Target::Gruppe(i) => {
            put_u8(o, 0);
            put_u16(o, i);
        }
        Target::Wort(i) => {
            put_u8(o, 1);
            put_u16(o, i);
        }
        Target::Teilsatz(i) => {
            put_u8(o, 2);
            put_u16(o, i as u16);
        }
    }
}
fn role_code(r: Role) -> (u8, u8) {
    match r {
        Role::Subjekt => (0, 0),
        Role::Akk => (1, 0),
        Role::Dat => (2, 0),
        Role::Gen => (3, 0),
        Role::Praed => (4, 0),
        Role::Praep => (5, 0),
        Role::Komp(k) => (
            6,
            match k {
                Komplement::Dass => 0,
                Komplement::Ob => 1,
                Komplement::W => 2,
                Komplement::ZuInf => 3,
                Komplement::VInf => 4,
                Komplement::Rede => 5,
            },
        ),
        Role::Angabe => (7, 0),
        Role::Attribut => (8, 0),
        Role::Offen => (9, 0),
        Role::Reflexiv => (10, 0),
    }
}

/// Satzgerüstpuffer: magic "OGK1", u32 Anzahl Sätze; je Satz: u32 Satzindex, u8 Satztyp, u8 Abbruch (0 = keiner), u8 Tiefe, u8 Flags
/// (Bit 0 abgeschnitten), u8 Lesarten-Maximum, u16 nWörter, je (u32 start, u32 end); u8 nTeilsätze, je: u8 id, u8 kind, u8 Stellung,
/// u8 Sicherheit, u8 Abbruch, u8 Flags (Bit 0 abgeschnitten, Bit 1 Rede), u8 Heuristik, i16 Einleiter (−1), i16 Finitum (−1),
/// u8 hatEltern, u8 ElternId, u8 ElternFeld, i16 linke Klammer (−1), u8 nRechts, je u16; 3 Felder (Vor, Mittel, Nach) je (u16 von, u16 bis;
/// 0xFFFF = leer); u8 nBereiche, je (u16, u16); u8 nLesarten, je: u8 Sicherheit, u16 Finitum, str frameId, u8 Konflikte, u8 Grund,
/// u8 nRollen, je (u8 Zielart, u16 Ziel, u8 Rolle, u8 Komplement, u8 erwarteter Kasus, u8 Konflikt); u16 nGruppen, je: u8 Art,
/// u8 Teilsatz, u16 von, u16 bis, u16 Kopf, i16 Präposition (−1), u8 Kasus, u8 Numerus, u8 Genus, u8 Person, u8 koordiniert, u8 Sicherheit;
/// u16 nKongruenz, je: u8 Teilsatz, u8 Lesart, u16 Subjektgruppe, u16 Finitum, u8 Person, u8 Numerus, u8 Ergebnis, u8 Sicherheit;
/// u16 nRektion, je: u8 Teilsatz, u8 Lesart, u16 Kopf, u8 Zielart, u16 Ziel, u8 erwarteter Kasus, str frameId, u8 Sicherheit;
/// 4 Markerlisten (Negation, Konjunktiv, Koordination, Hypothese), je u16 n, dann u16 Wortindizes. str = u32 Bytelänge + UTF-8.
pub fn write_satz_kontext(out: &mut Vec<u8>, saetze: &[SatzKontext]) {
    out.clear();
    out.extend_from_slice(b"OGK1");
    put_u32(out, saetze.len() as u32);
    for s in saetze {
        put_u32(out, s.satz);
        put_u8(out, s.ty as u8);
        put_u8(out, s.boundaries.abort_satz.unwrap_or(0));
        put_u8(out, s.boundaries.depth);
        put_u8(out, s.boundaries.abgeschnitten as u8);
        put_u8(out, s.boundaries.lesarten_max);
        put_u16(out, s.words.len() as u16);
        for w in &s.words {
            put_u32(out, w.start);
            put_u32(out, w.end);
        }
        put_u8(out, s.teilsaetze.len() as u8);
        for t in &s.teilsaetze {
            put_u8(out, t.id);
            put_u8(out, t.kind as u8);
            put_u8(out, t.stellung as u8);
            put_u8(out, t.sicherheit as u8);
            put_u8(out, t.abort.map_or(0, |a| a as u8));
            put_u8(out, t.truncated as u8 | (t.rede as u8) << 1);
            put_u8(out, t.heuristic);
            put_i16(out, t.einleiter.map_or(-1, |x| x as i32));
            put_i16(out, t.finit.map_or(-1, |x| x as i32));
            match t.parents {
                Some((p, f)) => {
                    put_u8(out, 1);
                    put_u8(out, p);
                    put_u8(
                        out,
                        match f {
                            FieldName::Vor => 0,
                            FieldName::Medium => 1,
                            FieldName::Nach => 2,
                        },
                    );
                }
                None => {
                    put_u8(out, 0);
                    put_u8(out, 0);
                    put_u8(out, 0);
                }
            }
            put_i16(out, t.klammer.left.map_or(-1, |x| x as i32));
            put_u8(out, t.klammer.right.len() as u8);
            for r in &t.klammer.right {
                put_u16(out, *r);
            }
            range_opt(out, t.felder.before);
            range_opt(out, t.felder.medium);
            range_opt(out, t.felder.after);
            put_u8(out, t.ranges.len() as u8);
            for b in &t.ranges {
                put_u16(out, b.from);
                put_u16(out, b.to);
            }
            put_u8(out, t.lesarten.len() as u8);
            for l in &t.lesarten {
                put_u8(out, l.sicherheit as u8);
                put_u16(out, l.finit);
                put_str(
                    out,
                    l.rahmen
                        .map_or("", |(v, r)| crate::satz::rahmen::id_text(v, r)),
                );
                put_u8(out, l.konflikte);
                put_u8(out, l.reason);
                put_u8(out, l.roles.len() as u8);
                for z in &l.roles {
                    put_target(out, z.target);
                    let (r, k) = role_code(z.role);
                    put_u8(out, r);
                    put_u8(out, k);
                    put_u8(out, z.expected);
                    put_u8(out, z.conflict as u8);
                }
            }
        }
        put_u16(out, s.gruppen.len() as u16);
        for g in &s.gruppen {
            put_u8(out, g.art as u8);
            put_u8(out, g.teilsatz);
            put_u16(out, g.von);
            put_u16(out, g.bis);
            put_u16(out, g.head);
            put_i16(out, g.praep.map_or(-1, |x| x as i32));
            put_u8(out, g.kasus);
            put_u8(out, g.numerus);
            put_u8(out, g.genus);
            put_u8(out, g.person);
            put_u8(out, g.koordiniert as u8);
            put_u8(out, g.certainty as u8);
        }
        put_u16(out, s.kongruenz.len() as u16);
        for k in &s.kongruenz {
            put_u8(out, k.teilsatz);
            put_u8(out, k.lesart);
            put_u16(out, k.subjekt);
            put_u16(out, k.finit);
            put_u8(out, k.person);
            put_u8(out, k.numerus);
            put_u8(out, k.result as u8);
            put_u8(out, k.sicherheit as u8);
        }
        put_u16(out, s.rektion.len() as u16);
        for r in &s.rektion {
            put_u8(out, r.teilsatz);
            put_u8(out, r.lesart);
            put_u16(out, r.kopf);
            put_target(out, r.abhaengig);
            put_u8(out, r.expected_kasus);
            put_str(out, crate::satz::rahmen::id_text(r.rahmen.0, r.rahmen.1));
            put_u8(out, r.sicherheit as u8);
        }
        for m in [
            &s.marker.negation,
            &s.marker.konjunktiv,
            &s.marker.koordination,
            &s.marker.hypothese,
        ] {
            put_u16(out, m.len() as u16);
            for x in m {
                put_u16(out, *x);
            }
        }
    }
}
