// W7.5 Phase 1a (nur Test): Konfliktzählung zwischen dem Satzgerüst und den bestehenden Teilmodellen clause.rs, teilkette.rs und np.rs.
// Es werden nur Zählwerte ausgegeben (keine Sätze). Aufruf: cargo test --release --lib konflikte_messung -- --ignored --nocapture,
// mit der Umgebungsvariablen W7_SATZ_TEXTE = Datei mit einer Textdatei je Zeile (UTF-8). Die Texte werden in Stücken gelesen.
use super::*;
use crate::contract::{Boundary, Region};
use crate::lexical::CoreLexicon;
use crate::rules::clause::{clearly_finite, verbstellung, Verbstellung};
use crate::rules::families::kasus::np;
use crate::rules::families::teilkette;
use crate::rules::sicht::SatzView;
use std::collections::BTreeMap;

fn lexik() -> CoreLexicon {
    let lies = |n: &str| {
        std::fs::read(format!(
            "{}/../../../lexicon/runtime/morphology-de/{}",
            env!("CARGO_MANIFEST_DIR"),
            n
        ))
        .unwrap_or_default()
    };
    CoreLexicon::from_buffers(lies("german.dict"), lies("german_synth.dict"), Vec::new())
        .expect("Lexik")
}

#[derive(Default)]
struct Z {
    teilsaetze_with_finit: u64,
    chunks: u64,
    finit_clause_keins_geruest_ja: u64,
    finit_clause_ja_geruest_keins: u64,
    finit_different: u64,
    finit_equal: u64,
    chains: u64,
    chains_equal: u64,
    ketten_andere_gruppierung: u64,
    np_gruppen_verglichen: u64,
    np_equal: u64,
    np_anders: u64,
    np_at_without_group: u64,
    solver_unsatisfiable: u64,
    teilsaetze: u64,
}

fn count_satz(
    text: &str,
    seg: &crate::contract::Segmentation,
    _part_idx: &[usize],
    lex: &CoreLexicon,
    sk: &SatzKontext,
    z: &mut Z,
    sicht: &SatzView,
) {
    z.teilsaetze += sk.teilsaetze.len() as u64;
    z.solver_unsatisfiable += sk
        .teilsaetze
        .iter()
        .filter(|t| t.heuristic & 32 != 0)
        .count() as u64;
    let _ = (text, seg, lex);
    // (a) Finitum je Abschnitt: clause.rs gegen Gerüst.
    for t in &sicht.parts {
        z.chunks += 1;
        let ws = &sicht.worte[t.start..t.end];
        let vs = verbstellung(ws);
        let clause_pos = ws.iter().position(clearly_finite).map(|p| t.start + p);
        // Gerüst-Finitum in diesem Abschnitt (nur Teilsätze mit Stellung Erst/Zweit zählen als Vergleichsobjekt).
        let gf = sk
            .teilsaetze
            .iter()
            .filter_map(|x| x.finit)
            .map(|f| f as usize)
            .find(|&f| f >= t.start && f < t.end);
        if gf.is_some() {
            z.teilsaetze_with_finit += 1;
        }
        match (clause_pos, gf) {
            (None, Some(_)) if vs == Verbstellung::Keine => z.finit_clause_keins_geruest_ja += 1,
            (Some(_), None) => z.finit_clause_ja_geruest_keins += 1,
            (Some(a), Some(b)) => {
                if a == b {
                    z.finit_equal += 1;
                } else {
                    z.finit_different += 1;
                }
            }
            _ => {}
        }
    }
    // (b) Nebensatzketten (teilkette.rs) gegen die Teilsatzbildung.
    let members: Vec<teilkette::Member> = sicht
        .parts
        .iter()
        .map(|t| (sicht.worte[t.start..t.end].iter().collect(), t.boundary))
        .collect();
    for (ci, t) in sicht.parts.iter().enumerate() {
        if t.start >= sicht.worte.len()
            || !teilkette::unterordner(&sicht.worte[t.start])
            || t.boundary == Boundary::None && false
        {
            continue;
        }
        let Some(chain) = teilkette::build(&members, ci, 0) else {
            continue;
        };
        z.chains += 1;
        // Abschnitte, die der Gerüst-Teilsatz mit dem Wort t.start umfasst.
        let Some(ts) = sk.teilsaetze.iter().find(|x| {
            x.ranges
                .iter()
                .any(|b| (b.from as usize) <= t.start && t.start < b.to as usize)
        }) else {
            continue;
        };
        let abschnitte: Vec<usize> = sicht
            .parts
            .iter()
            .enumerate()
            .filter(|(_, u)| {
                ts.ranges
                    .iter()
                    .any(|b| (b.from as usize) < u.end && (b.to as usize) > u.start)
            })
            .map(|(i, _)| i)
            .collect();
        if abschnitte == chain.part_idx {
            z.chains_equal += 1;
        } else {
            z.ketten_andere_gruppierung += 1;
        }
    }
    // (c) Nominalphrasen: np_bei gegen Gruppen.
    for j in 0..sicht.worte.len() {
        if let Some(n) = np::np_at(&sicht.worte, j) {
            let g = sk
                .gruppen
                .iter()
                .find(|g| g.art == GroupsKind::Np && g.von as usize == j);
            match g {
                Some(g) => {
                    z.np_gruppen_verglichen += 1;
                    if g.bis as usize == n.end {
                        z.np_equal += 1;
                    } else {
                        z.np_anders += 1;
                    }
                }
                None => {
                    // PP-Gruppe oder Gruppe in einem anderen Teilsatz mit dieser Phrase als Teil?
                    if !sk
                        .gruppen
                        .iter()
                        .any(|g| g.von as usize <= j && j < g.bis as usize)
                    {
                        z.np_at_without_group += 1;
                    }
                }
            }
        }
    }
}

#[test]
#[ignore]
fn konflikte_messung() {
    let Ok(liste) = std::env::var("W7_SATZ_TEXTE") else {
        return;
    };
    let lex = lexik();
    let mut z = Z::default();
    let mut je_file: BTreeMap<String, u64> = BTreeMap::new();
    for path in std::fs::read_to_string(&liste)
        .unwrap_or_default()
        .lines()
        .filter(|l| !l.trim().is_empty())
    {
        let Ok(raw) = std::fs::read_to_string(path.trim()) else {
            continue;
        };
        // Datei oder JSON-Dokumentliste: nur Klartext-Dateien; Stücke an Absatzgrenzen (höchstens 7.000 Zeichen).
        let text: String = raw.replace("\r\n", "\n");
        let mut stueck = String::new();
        let mut stuecke: Vec<String> = Vec::new();
        for p in text.split("\n\n") {
            if stueck.len() + p.len() > 7000 && !stueck.is_empty() {
                stuecke.push(std::mem::take(&mut stueck));
            }
            if !stueck.is_empty() {
                stueck.push_str("\n\n");
            }
            stueck.push_str(p);
        }
        if !stueck.is_empty() {
            stuecke.push(stueck);
        }
        for st in stuecke {
            if st.len() > 40_000 {
                continue;
            }
            let seg = crate::segment::segment(&st);
            let mut je_satz: Vec<Vec<usize>> = vec![Vec::new(); seg.sentences.len()];
            for (ci, c) in seg.clauses.iter().enumerate() {
                if let Some(l) = je_satz.get_mut(c.sentence as usize) {
                    l.push(ci);
                }
            }
            for (si, satz) in seg.sentences.iter().enumerate() {
                let teil_idx = &je_satz[si];
                let n: usize = teil_idx.iter().map(|&ci| seg.clauses[ci].words.len()).sum();
                if n == 0
                    || n > MAX_WOERTER
                    || st
                        .get(satz.start as usize..satz.end as usize)
                        .is_none_or(|s| s.encode_utf16().count() > MAX_UTF16)
                {
                    continue;
                }
                let Some(sicht) = SatzView::build(&st, &seg, teil_idx, &lex, Region::De) else {
                    continue;
                };
                let _sp = np::satz_speicher_beginnen();
                let sk = bau::Bauer::neu(&sicht).build(si as u32, satz.terminal);
                count_satz(&st, &seg, teil_idx, &lex, &sk, &mut z, &sicht);
            }
        }
        *je_file.entry("dateien".into()).or_insert(0) += 1;
    }
    println!(
        "KONFLIKTE {{\"dateien\":{},\"teilsaetze\":{},\"abschnitte\":{},\"finitum\":{{\"gleich\":{},\"verschieden\":{},\"clauseKlarGeruestKeins\":{},\"geruestJaClauseKeinKlares\":{}}},\"ketten\":{{\"gesamt\":{},\"gleichGruppiert\":{},\"andereGruppierung\":{}}},\"np\":{{\"verglichen\":{},\"gleich\":{},\"anders\":{},\"npBeiOhneGruppe\":{}}},\"loeserUnerfuellbar\":{}}}",
        je_file.get("dateien").copied().unwrap_or(0),
        z.teilsaetze,
        z.chunks,
        z.finit_equal,
        z.finit_different,
        z.finit_clause_ja_geruest_keins,
        z.finit_clause_keins_geruest_ja,
        z.chains,
        z.chains_equal,
        z.ketten_andere_gruppierung,
        z.np_gruppen_verglichen,
        z.np_equal,
        z.np_anders,
        z.np_at_without_group,
        z.solver_unsatisfiable
    );
}
