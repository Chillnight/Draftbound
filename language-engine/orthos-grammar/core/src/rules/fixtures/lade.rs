// W7-GrammatikEngine: Fixture-Lader fuer die D1-Paritaet (nur Testcode), vorbehaltlich C0.
// Liest tests/fixtures/w7-ge/d1-faelle.json (Segmentation und JS-Befunde) und d1-lexikon.json (Kandidaten und
// Synthesen aus der JS-Referenz) und baut daraus Segmentation, Lexicon und Erwartungen im Vertragsformat.
// Lexikonluecken (Wort oder Synthese, die die JS-Referenz nie angefragt hat) werden protokolliert und vom Test verboten.
use super::json::{parse, Json};
use crate::contract::{
    Boundary, Candidate, Certainty, Clause, EditSafety, Lexicon, Region, Segmentation, Sentence,
    Source, Token, TokenKind, WordAnalysis,
};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

const FAELLE_JSON: &str = include_str!("../../../../../../tests/fixtures/w7-ge/d1-faelle.json");
const LEXIKON_JSON: &str = include_str!("../../../../../../tests/fixtures/w7-ge/d1-lexikon.json");

/// Erwarteter Befund aus der JS-Referenz (Regelindex, Span, Einfuegung, Ersatz, Sicherheit).
#[derive(Clone, Debug)]
pub struct Erwartet {
    pub rule_id: String,
    pub rule: u16,
    pub start: u32,
    pub ende: u32,
    pub insertion: Option<u32>,
    pub replacement: Vec<String>,
    pub replacement_certainty: EditSafety,
    pub certainty: Certainty,
}

/// Ein Testfall mit Segmentation, Region und Erwartung. Handfaelle tragen Regel und Kategorie der Absicht.
pub struct Fall {
    pub id: String,
    pub quelle: String,
    pub region: Region,
    pub text: String,
    pub seg: Segmentation,
    pub expected: Vec<Erwartet>,
    pub regel: Option<String>,
    pub kategorie: Option<String>,
    pub abweichung: bool,
}

/// Lexikonsicht aus der JS-Referenz. Schluessel: (Regioncode, Satzanfang, Wortform) bzw. (Lemma, Tag).
pub struct FixtureLexikon {
    entries: HashMap<(String, bool, String), Vec<(String, String)>>,
    synthese: HashMap<(String, String), Vec<String>>,
    gaps: RefCell<Vec<String>>,
}

impl FixtureLexikon {
    /// Protokollierte Luecken seit Erzeugung (Wort- oder Synthesezugriffe ohne Fixture-Eintrag).
    pub fn luecken(&self) -> Vec<String> {
        self.gaps.borrow().clone()
    }
}

/// Regioncode wie in der JS-Referenz (language.slice(3)).
pub fn region_code(r: Region) -> &'static str {
    match r {
        Region::De => "DE",
        Region::At => "AT",
        Region::Ch => "CH",
    }
}

impl Lexicon for FixtureLexikon {
    fn analyze(&self, word: &str, sentence_initial: bool, region: Region) -> WordAnalysis {
        let key = (
            region_code(region).to_string(),
            sentence_initial,
            word.to_string(),
        );
        match self.entries.get(&key) {
            Some(kandidaten) => {
                let liste: Vec<Candidate> = kandidaten
                    .iter()
                    .map(|(lemma, tag)| Candidate {
                        lemma: Rc::from(lemma.as_str()),
                        tag: Rc::from(tag.as_str()),
                        source: Source::Morphology,
                        regions: 0,
                        flags: 0,
                    })
                    .collect();
                WordAnalysis {
                    candidates: Rc::from(liste),
                    flags: 0,
                }
            }
            None => {
                self.gaps.borrow_mut().push(format!(
                    "analyze {} {} {}",
                    region_code(region),
                    sentence_initial,
                    word.chars().count()
                ));
                WordAnalysis::default()
            }
        }
    }

    fn synthesize(&self, lemma: &str, tag: &str) -> Vec<String> {
        match self.synthese.get(&(lemma.to_string(), tag.to_string())) {
            Some(forms) => forms.clone(),
            None => {
                self.gaps.borrow_mut().push(format!("synthesize {}", tag));
                Vec::new()
            }
        }
    }

    fn revision(&self) -> &str {
        "d1-fixtures"
    }
}

fn field<'a>(j: &'a Json, k: &str) -> Result<&'a Json, String> {
    j.get(k).ok_or_else(|| format!("Feld fehlt: {}", k))
}

fn number(j: &Json) -> Result<i64, String> {
    j.as_i64().ok_or_else(|| "Zahl erwartet".to_string())
}

fn text_field(j: &Json) -> Result<&str, String> {
    j.as_str().ok_or_else(|| "Text erwartet".to_string())
}

fn arr(j: &Json) -> Result<&[Json], String> {
    j.as_arr().ok_or_else(|| "Array erwartet".to_string())
}

fn u32_from(j: &Json) -> Result<u32, String> {
    u32::try_from(number(j)?).map_err(|_| "u32 erwartet".to_string())
}

fn boundary(code: i64) -> Result<Boundary, String> {
    Ok(match code {
        0 => Boundary::None,
        1 => Boundary::Comma,
        2 => Boundary::Semicolon,
        3 => Boundary::Colon,
        4 => Boundary::Dash,
        5 => Boundary::Bracket,
        6 => Boundary::Quote,
        7 => Boundary::SentenceEnd,
        8 => Boundary::Other,
        _ => return Err(format!("Grenzkode unbekannt: {}", code)),
    })
}

fn segmentation(f: &Json) -> Result<Segmentation, String> {
    let mut tokens = Vec::new();
    for t in arr(field(f, "token")?)? {
        let t = arr(t)?;
        let kind = match number(t.first().ok_or("Token ohne Art")?)? {
            0 => TokenKind::Word,
            1 => TokenKind::Number,
            2 => TokenKind::Punct,
            _ => return Err("Tokenart unbekannt".to_string()),
        };
        let start = u32_from(t.get(1).ok_or("Token ohne Start")?)?;
        let end = u32_from(t.get(2).ok_or("Token ohne Ende")?)?;
        let flags =
            u16::try_from(number(t.get(3).ok_or("Token ohne Flags")?)?).map_err(|_| "Flags")?;
        tokens.push(Token {
            kind,
            start,
            end,
            flags,
        });
    }
    let mut sentences = Vec::new();
    for s in arr(field(f, "satz")?)? {
        let s = arr(s)?;
        let g = |i: usize| -> Result<u32, String> { u32_from(s.get(i).ok_or("Satzfeld fehlt")?) };
        sentences.push(Sentence {
            tok_start: g(0)?,
            tok_end: g(1)?,
            start: g(2)?,
            end: g(3)?,
            terminal: g(4)?,
        });
    }
    let mut clauses = Vec::new();
    for c in arr(field(f, "teilsatz")?)? {
        let c = arr(c)?;
        let sentence = u32_from(c.first().ok_or("Teilsatz ohne Satz")?)?;
        let end_boundary = boundary(number(c.get(1).ok_or("Teilsatz ohne Grenze")?)?)?;
        let end_token = match c.get(2) {
            Some(Json::Null) | None => u32::MAX,
            Some(j) => u32_from(j)?,
        };
        let mut words = Vec::new();
        for w in arr(c.get(3).ok_or("Teilsatz ohne Wortliste")?)? {
            words.push(u32_from(w)?);
        }
        clauses.push(Clause {
            sentence,
            words,
            end_boundary,
            end_token,
        });
    }
    Ok(Segmentation {
        tokens,
        sentences,
        clauses,
        dialogues: Vec::new(),
        truncated: false,
    })
}

/// Regelindex der Erwartung. Unbekannte IDs ergeben u16::MAX; der Paritaetstest meldet sie dann als Abweichung
/// (eigener Test prueft die Vollstaendigkeit der Regeltabelle).
fn rule_index(id: &str) -> u16 {
    super::super::RULES
        .iter()
        .position(|r| r.id == id)
        .and_then(|i| u16::try_from(i).ok())
        .unwrap_or(u16::MAX)
}

fn erwartet(liste: &[Json]) -> Result<Vec<Erwartet>, String> {
    let mut out = Vec::new();
    for e in liste {
        let regel_id = text_field(field(e, "regel")?)?.to_string();
        let regel = rule_index(&regel_id);
        let start = u32_from(field(e, "start")?)?;
        let ende = u32_from(field(e, "ende")?)?;
        let einfuegung = match field(e, "einfuegung")? {
            Json::Null => None,
            j => Some(u32_from(j)?),
        };
        let mut ersatz = Vec::new();
        for r in arr(field(e, "ersatz")?)? {
            ersatz.push(text_field(r)?.to_string());
        }
        let ersatz_sicherheit = match text_field(field(e, "ersatzSicherheit")?)? {
            "minimal-insert" => EditSafety::MinimalInsert,
            "single-token" => EditSafety::SingleToken,
            _ => return Err("ersatzSicherheit unbekannt".to_string()),
        };
        let sicherheit = match text_field(field(e, "sicherheit")?)? {
            "certain" => Certainty::Certain,
            "likely" => Certainty::Likely,
            "ambiguous" => Certainty::Ambiguous,
            _ => return Err("sicherheit unbekannt".to_string()),
        };
        out.push(Erwartet {
            rule_id: regel_id,
            rule: regel,
            start,
            ende,
            insertion: einfuegung,
            replacement: ersatz,
            replacement_certainty: ersatz_sicherheit,
            certainty: sicherheit,
        });
    }
    Ok(out)
}

fn region_from(sprache: &str) -> Result<Region, String> {
    match sprache {
        "de-DE" => Ok(Region::De),
        "de-AT" => Ok(Region::At),
        "de-CH" => Ok(Region::Ch),
        _ => Err(format!("Sprache ohne Region: {}", sprache)),
    }
}

fn lexikon(l: &Json) -> Result<FixtureLexikon, String> {
    let mut eintraege = HashMap::new();
    for e in arr(field(l, "eintraege")?)? {
        let e = arr(e)?;
        let region = text_field(e.first().ok_or("Lexikon ohne Region")?)?.to_string();
        let anfang = number(e.get(1).ok_or("Lexikon ohne Anfang")?)? == 1;
        let wort = text_field(e.get(2).ok_or("Lexikon ohne Wort")?)?.to_string();
        let mut kandidaten = Vec::new();
        for k in arr(e.get(3).ok_or("Lexikon ohne Kandidaten")?)? {
            let k = arr(k)?;
            kandidaten.push((
                text_field(k.first().ok_or("Kandidat ohne Lemma")?)?.to_string(),
                text_field(k.get(1).ok_or("Kandidat ohne Tag")?)?.to_string(),
            ));
        }
        eintraege.insert((region, anfang, wort), kandidaten);
    }
    let mut synthese = HashMap::new();
    for s in arr(field(l, "synthese")?)? {
        let s = arr(s)?;
        let lemma = text_field(s.first().ok_or("Synthese ohne Lemma")?)?.to_string();
        let tag = text_field(s.get(1).ok_or("Synthese ohne Tag")?)?.to_string();
        let mut formen = Vec::new();
        for f in arr(s.get(2).ok_or("Synthese ohne Formen")?)? {
            formen.push(text_field(f)?.to_string());
        }
        synthese.insert((lemma, tag), formen);
    }
    Ok(FixtureLexikon {
        entries: eintraege,
        synthese,
        gaps: RefCell::new(Vec::new()),
    })
}

/// Laedt alle Testfaelle und die Lexikonsicht. Fehler nennen nur Feldnamen, keine Texte.
pub fn lade() -> Result<(Vec<Fall>, FixtureLexikon), String> {
    let cases_doc = parse(FAELLE_JSON)?;
    let lexikon_doc = parse(LEXIKON_JSON)?;
    let mut cases = Vec::new();
    for f in arr(field(&cases_doc, "faelle")?)? {
        let sprache = text_field(field(f, "sprache")?)?;
        cases.push(Fall {
            id: text_field(field(f, "id")?)?.to_string(),
            quelle: text_field(field(f, "quelle")?)?.to_string(),
            region: region_from(sprache)?,
            text: text_field(field(f, "text")?)?.to_string(),
            seg: segmentation(f)?,
            expected: erwartet(arr(field(f, "erwartet")?)?)?,
            regel: f.get("regel").and_then(Json::as_str).map(str::to_string),
            kategorie: f
                .get("kategorie")
                .and_then(Json::as_str)
                .map(str::to_string),
            abweichung: f.get("abweichung").and_then(Json::as_bool).unwrap_or(false),
        });
    }
    Ok((cases, lexikon(&lexikon_doc)?))
}
