// W7-GrammatikEngine: DECLARED-Paritaet und ALG-Nachweis der D1-Regeln (Aufgabe M2-D2), vorbehaltlich C0.
// Nur Testcode. Liest tests/fixtures/w7-ge/d2-faelle.json (Segmentation, JS-Befunde MIT Deklarationen, Wirkung der
// Deklaration) und d2-lexikon.json (Kandidaten und Deklarationsflags je Region, Satzanfang und Wort). Deklarierte Woerter
// liefern flags = DECLARED ohne Kandidaten (JS: analyses = []). Der Kern setzt DECLARED selbst nicht (lexical/mod.rs);
// dieser Pfad wird ueber das Fixture-Lexikon geprueft, wie im D1-Test. Meldungen nennen nur Fall-IDs, keine Texte.
// Der Berichtslauf (ignoriert) schreibt die Zahlen, wenn W7_D2_BERICHT auf eine Datei zeigt.
use super::abweichung::{abgleich, check, Abw, Should};
use super::json::{parse, Json};
use crate::contract::{
    analysis_flags, Boundary, Candidate, Certainty, Clause, EditSafety, Lexicon, RawFinding,
    Region, Segmentation, Sentence, Source, Token, TokenKind, WordAnalysis,
};
use crate::rules::{familien_aus_mit, run_with, D1_RULE_COUNT, EPOCHE_MODERN, RULES};
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

const FAELLE_JSON: &str = include_str!("../../../../../../tests/fixtures/w7-ge/d2-faelle.json");
const LEXIKON_JSON: &str = include_str!("../../../../../../tests/fixtures/w7-ge/d2-lexikon.json");
/// contract.rs: u32::MAX bedeutet "keine Einfuegeposition".
const NO_INSERTION: u32 = u32::MAX;
/// Aufgabe M2-D2: mindestens 40 Faelle, in denen die Deklaration das Ergebnis der D1-Regeln aendert, je Region.
const MIN_KERNFAELLE_JE_REGION: usize = 40;
/// Mindestanzahl der ALG-Faelle mit Befund (sonst waere der ALG-Nachweis leer).
const MIN_ALG_MIT_BEFUND: usize = 10;

/// Erwarteter Befund aus der JS-Referenz (mit Deklarationen).
struct Expected {
    rule_id: String,
    regel: u16,
    start: u32,
    ende: u32,
    einfuegung: Option<u32>,
    ersatz: Vec<String>,
    ersatz_sicherheit: EditSafety,
    sicherheit: Certainty,
}

/// Ein Testfall je Region. `wirkung`: der Lauf ohne Lexikon ergibt in dieser Region einen anderen Befund.
struct Fall {
    id: String,
    quelle: String,
    region: Region,
    text: String,
    seg: Segmentation,
    expected: Vec<Expected>,
    effect: bool,
}

/// Entries of the fixture lexicon: flags and candidates per (region code, sentence start, word form).
type Entries = HashMap<(String, bool, String), (u16, Vec<(String, String)>)>;

/// Fixture-Lexikon: Flags und Kandidaten je (Regionscode, Satzanfang, Wortform); Synthesen je (Lemma, Tag).
struct Lex {
    entries: Entries,
    synthese: HashMap<(String, String), Vec<String>>,
    gaps: RefCell<Vec<String>>,
}

impl Lex {
    /// Protokollierte Luecken seit Erzeugung (Wort- oder Synthesezugriffe ohne Fixture-Eintrag).
    fn luecken(&self) -> Vec<String> {
        self.gaps.borrow().clone()
    }
}

/// Regioncode wie in der JS-Referenz (language.slice(3)).
fn abbreviation(r: Region) -> &'static str {
    match r {
        Region::De => "DE",
        Region::At => "AT",
        Region::Ch => "CH",
    }
}

impl Lexicon for Lex {
    fn analyze(&self, word: &str, sentence_initial: bool, region: Region) -> WordAnalysis {
        let key = (
            abbreviation(region).to_string(),
            sentence_initial,
            word.to_string(),
        );
        match self.entries.get(&key) {
            Some((flags, kandidaten)) => {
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
                    flags: *flags,
                }
            }
            None => {
                self.gaps.borrow_mut().push(format!(
                    "analyze {} {} {}",
                    abbreviation(region),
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
        "d2-fixtures"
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
        let flags = u16::try_from(number(t.get(3).ok_or("Token ohne Flags")?)?)
            .map_err(|_| "Flags".to_string())?;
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

/// Regelindex der Erwartung (unbekannte IDs ergeben u16::MAX und damit eine Abweichung).
fn rule_index(id: &str) -> u16 {
    RULES
        .iter()
        .position(|r| r.id == id)
        .and_then(|i| u16::try_from(i).ok())
        .unwrap_or(u16::MAX)
}

fn erwartet(liste: &[Json]) -> Result<Vec<Expected>, String> {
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
        out.push(Expected {
            rule_id: regel_id,
            regel,
            start,
            ende,
            einfuegung,
            ersatz,
            ersatz_sicherheit,
            sicherheit,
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

fn lexikon(l: &Json) -> Result<Lex, String> {
    let mut eintraege = HashMap::new();
    for e in arr(field(l, "eintraege")?)? {
        let e = arr(e)?;
        let region = text_field(e.first().ok_or("Lexikon ohne Region")?)?.to_string();
        let anfang = number(e.get(1).ok_or("Lexikon ohne Anfang")?)? == 1;
        let wort = text_field(e.get(2).ok_or("Lexikon ohne Wort")?)?.to_string();
        let flags = u16::try_from(number(e.get(3).ok_or("Lexikon ohne Flags")?)?)
            .map_err(|_| "Flags".to_string())?;
        let mut kandidaten = Vec::new();
        for k in arr(e.get(4).ok_or("Lexikon ohne Kandidaten")?)? {
            let k = arr(k)?;
            kandidaten.push((
                text_field(k.first().ok_or("Kandidat ohne Lemma")?)?.to_string(),
                text_field(k.get(1).ok_or("Kandidat ohne Tag")?)?.to_string(),
            ));
        }
        eintraege.insert((region, anfang, wort), (flags, kandidaten));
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
    Ok(Lex {
        entries: eintraege,
        synthese,
        gaps: RefCell::new(Vec::new()),
    })
}

/// Laedt alle Faelle und das Fixture-Lexikon. Fehler nennen nur Feldnamen, keine Texte.
fn lade() -> Result<(Vec<Fall>, Lex), String> {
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
            effect: f.get("wirkung").and_then(Json::as_bool).unwrap_or(false),
        });
    }
    Ok((cases, lexikon(&lexikon_doc)?))
}

/// Vergleicht ein Ergebnis mit der Erwartung (Reihenfolge, Regel, Ankerspan, Einfuegung, Ersatzwerte und -sicherheit,
/// Sicherheitsklasse). Liefert Abweichungen als kurze Texte ohne Fallinhalt.
fn vergleiche(case: &Fall, preserved: &[RawFinding]) -> Vec<String> {
    let mut d = Vec::new();
    if preserved.len() != case.expected.len() {
        d.push(format!(
            "Anzahl {} statt {}",
            preserved.len(),
            case.expected.len()
        ));
    }
    for (i, (e, g)) in case.expected.iter().zip(preserved.iter()).enumerate() {
        if let Some(msg) = vergleiche_einzeln(i, e, g) {
            d.push(msg);
        }
    }
    d
}

fn vergleiche_einzeln(i: usize, e: &Expected, g: &RawFinding) -> Option<String> {
    if g.rule != e.regel {
        return Some(format!("#{} Regel {} statt {}", i, g.rule, e.regel));
    }
    if g.start != e.start || g.end != e.ende {
        return Some(format!(
            "#{} Span {}-{} statt {}-{}",
            i, g.start, g.end, e.start, e.ende
        ));
    }
    let einfuegung = if g.insertion == NO_INSERTION {
        None
    } else {
        Some(g.insertion)
    };
    if einfuegung != e.einfuegung {
        return Some(format!("#{} Einfuegung abweichend", i));
    }
    let replacement_values: Vec<&str> = g.replacements.iter().map(|r| r.value.as_str()).collect();
    let expected_values: Vec<&str> = e.ersatz.iter().map(|s| s.as_str()).collect();
    if replacement_values != expected_values {
        return Some(format!(
            "#{} Ersatz abweichend ({} Werte)",
            i,
            g.replacements.len()
        ));
    }
    if g.replacements
        .iter()
        .any(|r| r.safety != e.ersatz_sicherheit)
    {
        return Some(format!("#{} Ersatzsicherheit abweichend", i));
    }
    if g.certainty != e.sicherheit {
        return Some(format!("#{} Sicherheit abweichend", i));
    }
    None
}

/// Nur die D1-Regeln zaehlen (Stufe 2 hat eigene Familienregeln; diese sind in den D2-Faellen nicht geprueft).
fn only_d1(findings: Vec<RawFinding>) -> Vec<RawFinding> {
    findings
        .into_iter()
        .filter(|b| (b.rule as usize) < D1_RULE_COUNT)
        .collect()
}

/// Lauf ueber eine Fallliste: Abweichungen je Fall (ID und Grund), Anzahl erwarteter Befunde.
fn parity(faelle: &[&Fall], lex: &Lex) -> (Vec<Abw>, usize) {
    let mut deviations = Vec::new();
    let mut befunde = 0usize;
    for f in faelle {
        befunde += f.expected.len();
        let erhalten = only_d1(run_with(
            &f.text,
            &f.seg,
            lex,
            f.region,
            &familien_aus_mit(0),
            EPOCHE_MODERN,
        ));
        let should: Vec<Should> = f
            .expected
            .iter()
            .map(|e| Should {
                regel: e.regel,
                start: e.start,
                ende: e.ende,
                einfuegung: e.einfuegung,
                replacement: e.ersatz.clone(),
                replacement_certainty: e.ersatz_sicherheit,
                sicherheit: e.sicherheit,
            })
            .collect();
        deviations.extend(abgleich(&f.id, abbreviation(f.region), &should, &erhalten));
    }
    (deviations, befunde)
}

#[test]
fn d2_paritaet_alle_faelle_mit_deklarationen() {
    let (faelle, lex) = lade().expect("D2-Fixtures lesbar");
    let alle: Vec<&Fall> = faelle.iter().collect();
    let (abweichungen, befunde) = parity(&alle, &lex);
    let error = check("d2", &abweichungen);
    assert!(
        error.is_empty(),
        "Paritaet d2 (Liste erwarteter Abweichungen) bei {} Faellen: {:?}",
        faelle.len(),
        &error[..error.len().min(20)]
    );
    assert!(
        lex.luecken().is_empty(),
        "Lexikonluecken in den Fixtures: {}",
        lex.luecken().len()
    );
    assert!(befunde > 0, "die Faelle enthalten keine JS-Befunde");
}

#[test]
fn d2_erwartete_regeln_sind_die_d1_regeln() {
    let (faelle, _lex) = lade().expect("D2-Fixtures lesbar");
    for f in &faelle {
        for e in &f.expected {
            assert!(
                (e.regel as usize) < D1_RULE_COUNT,
                "{}: Regel {} ist keine D1-Regel",
                f.id,
                e.rule_id
            );
        }
    }
}

#[test]
fn d2_deklarierte_eintraege_haben_keine_kandidaten() {
    let (_cases, lex) = lade().expect("D2-Fixtures lesbar");
    let deklariert: Vec<&(u16, Vec<(String, String)>)> = lex
        .entries
        .values()
        .filter(|e| e.0 & analysis_flags::DECLARED != 0)
        .collect();
    assert!(
        deklariert.len() >= 20,
        "zu wenige deklarierte Eintraege: {}",
        deklariert.len()
    );
    assert!(
        deklariert.iter().all(|e| e.1.is_empty()),
        "deklariertes Wort mit Kandidaten (JS: analyses = [])"
    );
    let with_candidates = lex
        .entries
        .values()
        .filter(|e| e.0 & analysis_flags::DECLARED == 0 && !e.1.is_empty())
        .count();
    assert!(
        with_candidates > 0,
        "keine Morphologie-Kandidaten im Fixture"
    );
}

#[test]
fn d2_wirkung_der_deklaration_in_allen_drei_regionen() {
    let (faelle, _lex) = lade().expect("D2-Fixtures lesbar");
    for region in ["DE", "AT", "CH"] {
        let kern = faelle
            .iter()
            .filter(|f| f.quelle == "kernfall" && abbreviation(f.region) == region && f.effect)
            .count();
        assert!(
            kern >= MIN_KERNFAELLE_JE_REGION,
            "Region {}: {} Kernfaelle mit Wirkung (mindestens {})",
            region,
            kern,
            MIN_KERNFAELLE_JE_REGION
        );
    }
    assert!(
        faelle
            .iter()
            .filter(|f| f.quelle == "kernfall")
            .all(|f| f.effect),
        "Kernfall ohne Wirkung der Deklaration"
    );
    assert!(
        faelle
            .iter()
            .filter(|f| f.quelle == "kontrollfall")
            .all(|f| !f.effect),
        "Kontrollfall mit Wirkung"
    );
}

#[test]
fn d2_alg_nomen_paritaet_ohne_zusaetzliche_meldungen() {
    let (faelle, lex) = lade().expect("D2-Fixtures lesbar");
    let alg: Vec<&Fall> = faelle
        .iter()
        .filter(|f| f.quelle == "alg" || f.quelle == "alg-vergleich")
        .collect();
    assert!(
        alg.iter().filter(|f| f.quelle == "alg").count() >= 100,
        "zu wenige ALG-Faelle"
    );
    let (abweichungen, _findings) = parity(&alg, &lex);
    assert!(
        abweichungen.is_empty(),
        "ALG-Paritaet verletzt: {:?}",
        &abweichungen[..abweichungen.len().min(10)]
    );
    let with_finding = alg
        .iter()
        .filter(|f| f.quelle == "alg" && !f.expected.is_empty())
        .count();
    assert!(
        with_finding >= MIN_ALG_MIT_BEFUND,
        "ALG-Nachweis ohne Befunde der Referenz: {} (mindestens {})",
        with_finding,
        MIN_ALG_MIT_BEFUND
    );
    assert!(
        lex.luecken().is_empty(),
        "Lexikonluecken in den ALG-Faellen"
    );
}

/// Berichtslauf (ignoriert): schreibt die Paritaetszahlen als JSON, wenn W7_D2_BERICHT auf eine Datei zeigt.
#[test]
#[ignore = "Berichtslauf: schreibt die Paritaetszahlen, wenn W7_D2_BERICHT auf eine Datei zeigt"]
fn d2_berichtslauf() {
    let Ok(target) = std::env::var("W7_D2_BERICHT") else {
        return;
    };
    let (faelle, lex) = lade().expect("D2-Fixtures lesbar");
    let alle: Vec<&Fall> = faelle.iter().collect();
    let (abweichungen, befunde) = parity(&alle, &lex);
    let alg: Vec<&Fall> = faelle
        .iter()
        .filter(|f| f.quelle == "alg" || f.quelle == "alg-vergleich")
        .collect();
    let (alg_abweichungen, alg_befunde) = parity(&alg, &lex);
    let je = |q: &str, r: &str| {
        faelle
            .iter()
            .filter(|f| f.quelle == q && abbreviation(f.region) == r)
            .count()
    };
    let wirk = |r: &str| {
        faelle
            .iter()
            .filter(|f| f.quelle == "kernfall" && abbreviation(f.region) == r && f.effect)
            .count()
    };
    let json = format!(
        "{{\n  \"format\": \"w7-ge-d2-paritaet\",\n  \"formatVersion\": 1,\n  \"faelleGesamt\": {},\n  \"parityAbweichungen\": {},\n  \"befundeJs\": {},\n  \"kernfaelleJeRegion\": {{\"DE\": {}, \"AT\": {}, \"CH\": {}}},\n  \"kernfaelleMitWirkung\": {{\"DE\": {}, \"AT\": {}, \"CH\": {}}},\n  \"kontrollfaelle\": {},\n  \"algFaelle\": {},\n  \"algBefundeJs\": {},\n  \"algAbweichungen\": {},\n  \"lexikonEintraege\": {},\n  \"lexikonLuecken\": {}\n}}\n",
        faelle.len(),
        abweichungen.len(),
        befunde,
        je("kernfall", "DE"),
        je("kernfall", "AT"),
        je("kernfall", "CH"),
        wirk("DE"),
        wirk("AT"),
        wirk("CH"),
        faelle.iter().filter(|f| f.quelle == "kontrollfall").count(),
        alg.len(),
        alg_befunde,
        alg_abweichungen.len(),
        lex.entries.len(),
        lex.luecken().len(),
    );
    std::fs::write(&target, json).expect("Berichtsdatei schreibbar");
}
