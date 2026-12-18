// W7-GrammatikEngine: Lexik (Owner Paket C), vorbehaltlich C0. Native Tests des Lexikkerns (cargo test).
// Die Tests lesen das gepinnte Wörterbuch aus lexicon/runtime/morphology-de (nur lesend). Erwartungswerte stammen
// aus der JS-Referenz (language-engine/morphology-fsa.mjs, german-syntax.mjs), nicht aus dieser Implementierung.
// Der Paritätslauf (#[ignore]) schreibt Rohdaten für den Vollabgleich mit der JS-Referenz; siehe paritaet.json.
use super::cache::{entry_bytes, AnalysisCache};
use super::*;
use crate::contract::{analysis_flags as af, candidate_flags as cf, CORE_LIMITS};
use std::collections::{BTreeSet, HashSet};

fn lexicon_file(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../../lexicon/runtime/morphology-de/{}",
        env!("CARGO_MANIFEST_DIR"),
        name
    );
    std::fs::read(path).unwrap_or_default()
}

/// Seed/Delta-Zeilen für Tests (Format wie context/lexical.mjs buildReviewedRows).
fn rows(lines: &[&str]) -> Vec<u8> {
    let mut s = String::new();
    for l in lines {
        s.push_str(l);
        s.push('\n');
    }
    s.into_bytes()
}

fn real_lexicon(reviewed: &[&str]) -> CoreLexicon {
    let dict = lexicon_file("german.dict");
    let synth = lexicon_file("german_synth.dict");
    CoreLexicon::from_buffers(dict, synth, rows(reviewed))
        .expect("Wörterbuch und Synthese des Repositorys laden")
}

fn tags(a: &WordAnalysis) -> Vec<String> {
    a.candidates
        .iter()
        .map(|c| format!("{}|{}", c.lemma, c.tag))
        .collect()
}

#[test]
fn cfsa2_lehnt_fehlerhafte_koepfe_ab() {
    assert!(cfsa2::Cfsa2::new(Vec::new()).is_err());
    assert!(
        cfsa2::Cfsa2::new(vec![0x5c, 0x66, 0x73, 0x62, 0xc6, 0, 0, 0]).is_err(),
        "Magie"
    );
    assert!(
        cfsa2::Cfsa2::new(vec![0x5c, 0x66, 0x73, 0x61, 0xc5, 0, 0, 0]).is_err(),
        "Version"
    );
    assert!(
        cfsa2::Cfsa2::new(vec![0x5c, 0x66, 0x73, 0x61, 0xc6, 0x01, 0x00, 0]).is_err(),
        "NUMBERS"
    );
    assert!(
        cfsa2::Cfsa2::new(vec![0x5c, 0x66, 0x73, 0x61, 0xc6, 0, 0, 9]).is_err(),
        "Zuordnung"
    );
}

#[test]
fn zeilenpuffer_akzeptiert_gueltige_und_lehnt_fehlerhafte_ab() {
    let ok = reviewed::parse(&rows(&[
        "Orks\tOrk\tSUB:NOM:PLU:MAS\tgenre-specific\tDE,AT,CH",
        "Abwart\tAbwart\tSUB:NOM:SIN:MAS\tregional\tCH",
    ]));
    let ok = ok.expect("gültige Zeilen");
    assert_eq!(ok.rows(), 2);
    assert_eq!(ok.get("Orks")[0].regions, 7);
    assert_eq!(ok.get("Abwart")[0].regions, Region::Ch.bit());
    assert_eq!(reviewed::parse(b"").map(|i| i.rows()), Ok(0));
    assert!(
        reviewed::parse(b"Orks\tOrk\tSUB:NOM:PLU:MAS\tx\tDE").is_err(),
        "fehlendes LF"
    );
    assert!(
        reviewed::parse(b"Orks\tOrk\tSUB\tx\n").is_err(),
        "vier Spalten"
    );
    assert!(
        reviewed::parse(b"Orks\tOrk\tSUB\tx\tXX\n").is_err(),
        "Regionscode"
    );
    assert!(
        reviewed::parse(b"\tOrk\tSUB\tx\t\n").is_err(),
        "leere Oberfläche"
    );
    assert!(
        reviewed::parse(&[0xff, 0x09, 0x0a]).is_err(),
        "ungültiges UTF-8"
    );
}

#[test]
fn initialisierung_meldet_codes_minus_eins_bis_minus_drei() {
    let dict = lexicon_file("german.dict");
    let synth = lexicon_file("german_synth.dict");
    let bad = vec![0u8; 16];
    assert_eq!(
        CoreLexicon::from_buffers(bad.clone(), synth.clone(), Vec::new()).err(),
        Some(-1)
    );
    assert_eq!(
        CoreLexicon::from_buffers(dict.clone(), bad, Vec::new()).err(),
        Some(-2)
    );
    assert_eq!(
        CoreLexicon::from_buffers(dict, synth, b"zeile ohne lf".to_vec()).err(),
        Some(-3)
    );
}

#[test]
fn analyse_bekannter_woerter_wie_js_referenz() {
    let lex = real_lexicon(&[]);
    // Mehrdeutigkeit der Kasus, Reihenfolge der Wörterbuchtreffer (JS morphology.lookup)
    let bank = lex.analyze("Bank", false, Region::De);
    assert_eq!(
        tags(&bank),
        vec![
            "Bank|SUB:AKK:SIN:FEM",
            "Bank|SUB:DAT:SIN:FEM",
            "Bank|SUB:GEN:SIN:FEM",
            "Bank|SUB:NOM:SIN:FEM"
        ]
    );
    assert_eq!(bank.flags, 0);
    assert!(bank
        .candidates
        .iter()
        .all(|c| c.source == Source::Morphology && c.regions == 0 && c.flags == 0));
    // Pronomen mit Mehrdeutigkeit (Person/Kasus/Numerus)
    assert_eq!(lex.analyze("sie", false, Region::De).candidates.len(), 7);
    // Satzanfang: exakte Lesart "Sie" plus kleingeschriebene Lesart; beide ⇒ Großschreibung mehrdeutig
    let sie = lex.analyze("Sie", true, Region::De);
    assert_eq!(sie.candidates.len(), 9);
    assert!(sie
        .candidates
        .iter()
        .all(|c| c.flags & cf::CAPITALISATION_AMBIGUOUS != 0));
    assert_eq!(
        sie.candidates
            .iter()
            .filter(|c| c.flags & cf::FROM_LOWERCASED != 0)
            .count(),
        7
    );
    assert_eq!(sie.flags, 0);
    // Großgeschriebener Artikel ohne exakte Lesart: nur kleingeschriebene Lesart, nicht mehrdeutig
    let the = lex.analyze("Die", true, Region::De);
    assert_eq!(the.candidates.len(), 16);
    assert!(the
        .candidates
        .iter()
        .all(|c| c.flags == cf::FROM_LOWERCASED));
    assert_eq!(the.flags & af::TRUNCATED, 0);
    // Ohne Satzanfang keine Kleinschreibung
    assert!(lex.analyze("Die", false, Region::De).candidates.is_empty());
    // Verb- und Nomenlesart bei Satzanfang
    let laufen = lex.analyze("Laufen", true, Region::De);
    assert_eq!(
        laufen
            .candidates
            .iter()
            .filter(|c| c.flags & cf::FROM_LOWERCASED != 0)
            .count(),
        5
    );
    assert!(laufen
        .candidates
        .iter()
        .any(|c| &*c.tag == "SUB:NOM:SIN:NEU:INF"));
    // Unbekanntes Wort
    let guvuin = lex.analyze("Guvuin", false, Region::De);
    assert!(guvuin.candidates.is_empty());
    assert_eq!(guvuin.flags, af::UNKNOWN_WORD);
    // Leerer Eingabewert
    assert_eq!(lex.analyze("", false, Region::De).flags, af::UNKNOWN_WORD);
}

#[test]
fn seed_wort_orks_liefert_reviewed_kandidaten() {
    // Orks steht im Draftbound-Seed (genre-specific), nicht im Wörterbuch: der Kern liefert den Seed-Kandidaten.
    let lex = real_lexicon(&[
        "Orks\tOrk\tSUB:NOM:PLU:MAS\tgenre-specific\tDE,AT,CH",
        "Ork\tOrk\tSUB:NOM:SIN:MAS\tgenre-specific\tDE,AT,CH",
    ]);
    let orks = lex.analyze("Orks", false, Region::De);
    assert_eq!(tags(&orks), vec!["Ork|SUB:NOM:PLU:MAS"]);
    assert_eq!(orks.candidates[0].source, Source::Reviewed);
    assert_eq!(orks.candidates[0].regions, 7);
    assert_eq!(orks.flags, 0);
}

#[test]
fn regionsfilter_wirkt_nur_auf_belegte_regionen() {
    // Kunstwort ohne Wörterbucheintrag (Wörterbuchtreffer haben keine Regionsmaske und bleiben unberührt).
    let lex = real_lexicon(&["Qwirkfa\tQwirkfa\tSUB:NOM:SIN:MAS\tregional\tCH"]);
    assert!(
        lex.analyze("Qwirkfa", false, Region::De)
            .candidates
            .is_empty(),
        "de-DE ausgeschlossen"
    );
    assert!(
        lex.analyze("Qwirkfa", false, Region::At)
            .candidates
            .is_empty(),
        "de-AT ausgeschlossen"
    );
    let ch = lex.analyze("Qwirkfa", false, Region::Ch);
    assert_eq!(tags(&ch), vec!["Qwirkfa|SUB:NOM:SIN:MAS"]);
    assert_eq!(ch.candidates[0].regions, Region::Ch.bit());
    // Wörterbuchtreffer bleiben in jeder Region erhalten (Regionsmaske 0)
    let abwart = real_lexicon(&["Abwart\tAbwart\tSUB:NOM:SIN:MAS\tregional\tCH"]);
    assert_eq!(
        abwart.analyze("Abwart", false, Region::De).candidates.len(),
        3
    );
}

#[test]
fn zu_lange_und_gekuerzte_analysen() {
    let lex = real_lexicon(&[]);
    let long = "a".repeat(81);
    let a = lex.analyze(&long, false, Region::De);
    assert!(a.candidates.is_empty());
    assert_eq!(a.flags, af::TOO_LONG | af::UNKNOWN_WORD);
    let exactly = "a".repeat(80);
    assert_eq!(
        lex.analyze(&exactly, false, Region::De).flags,
        af::UNKNOWN_WORD,
        "80 Einheiten sind erlaubt"
    );
    // Mehr als 64 Kandidaten: auf 64 gekürzt, TRUNCATED
    let many: Vec<String> = (0..70)
        .map(|i| format!("Xfach\tLemma{i}\tSUB:NOM:SIN:MAS\taccepted\t"))
        .collect();
    let refs: Vec<&str> = many.iter().map(|s| s.as_str()).collect();
    let lex2 = real_lexicon(&refs);
    let t = lex2.analyze("Xfach", false, Region::De);
    assert_eq!(t.candidates.len(), CORE_LIMITS.candidates_per_word);
    assert_eq!(t.flags, af::TRUNCATED);
    assert_eq!(t.candidates[0].lemma.as_ref(), "Lemma0");
    assert_eq!(t.candidates[63].lemma.as_ref(), "Lemma63");
}

#[test]
fn analysecache_begrenzt_nach_eintraegen_und_bytes() {
    // Eintragsgrenze: FIFO-Verdrängung ab 3 Einträgen
    let mut c = AnalysisCache::new();
    let empty = WordAnalysis {
        candidates: Rc::from(Vec::new()),
        flags: 0,
    };
    for i in 0..5u8 {
        assert!(c.insert_with_limits(vec![i], empty.clone(), 3, 1 << 20));
    }
    assert_eq!(c.len(), 3);
    assert!(c.get(&[0]).is_none() && c.get(&[1]).is_none());
    assert!(c.get(&[4]).is_some());
    // Bytegrenze: ein Eintrag über der Grenze wird nicht gespeichert, andere werden verdrängt
    let big = WordAnalysis {
        candidates: Rc::from(vec![Candidate {
            lemma: Rc::from("x".repeat(500)),
            tag: Rc::from("t"),
            source: Source::Morphology,
            regions: 0,
            flags: 0,
        }]),
        flags: 0,
    };
    let size = entry_bytes(1, &big);
    assert!(!c.insert_with_limits(vec![9], big.clone(), 100, size - 1));
    assert!(c.insert_with_limits(vec![9], big.clone(), 100, size * 2));
    assert!(c.bytes() <= size * 2);
}

#[test]
fn analysecache_im_kern_zeigt_verdraengung_bei_bytegrenze() {
    // 6.000 verschiedene Wörter mit je ca. 2 KB Lemma: die Bytegrenze (8 MiB) greift vor der Eintragsgrenze.
    let long = "L".repeat(2000);
    let lines: Vec<String> = (0..6000)
        .map(|i| format!("Wort{i:05}\t{long}\tSUB:NOM:SIN:MAS\taccepted\t"))
        .collect();
    let refs: Vec<&str> = lines.iter().map(|s| s.as_str()).collect();
    let lex = real_lexicon(&refs);
    for i in 0..6000 {
        let _ = lex.analyze(&format!("Wort{i:05}"), false, Region::De);
    }
    let (entries, bytes) = lex.cache_stats();
    assert!(
        bytes <= CORE_LIMITS.lexical_cache_bytes,
        "Bytes {bytes} über Grenze"
    );
    assert!(
        entries < 6000 && entries > 0,
        "Verdrängung erwartet, Einträge {entries}"
    );
    assert!(
        lex.cache.borrow().get(b"Wort00000\x00").is_none(),
        "ältester Eintrag verdrängt"
    );
    // Ergebnis bleibt nach Verdrängung identisch (Cache verändert keine Ergebnisse)
    let again = lex.analyze("Wort00000", false, Region::De);
    assert_eq!(again.candidates.len(), 1);
    assert_eq!(again.candidates[0].lemma.len(), 2000);
}

#[test]
fn analysecache_im_kern_zeigt_eintragsgrenze() {
    let lex = real_lexicon(&[]);
    for i in 0..(CORE_LIMITS.lexical_cache_entries + 5000) {
        let _ = lex.analyze(&format!("zzq{i}"), false, Region::De);
    }
    let (entries, bytes) = lex.cache_stats();
    assert!(
        entries <= CORE_LIMITS.lexical_cache_entries,
        "Einträge {entries}"
    );
    assert!(bytes <= CORE_LIMITS.lexical_cache_bytes);
}

#[test]
fn synthese_wie_js_referenz() {
    let lex = real_lexicon(&[]);
    assert_eq!(
        lex.synthesize("Hund", "SUB:GEN:SIN:MAS"),
        vec!["Hundes".to_string(), "Hunds".to_string()]
    );
    assert_eq!(
        lex.synthesize("Haus", "SUB:GEN:SIN:NEU"),
        vec!["Hauses".to_string()]
    );
    assert_eq!(
        lex.synthesize("Mensch", "SUB:GEN:PLU:MAS"),
        vec!["Menschen".to_string()]
    );
    assert!(lex.synthesize("Gibtesnicht", "SUB:NOM:SIN:MAS").is_empty());
    assert!(lex.synthesize("", "").is_empty());
}

#[test]
fn unicode_lu_table() {
    assert!(unicode_lu::is_lu('A'));
    assert!(unicode_lu::is_lu('Ä'));
    assert!(unicode_lu::is_lu('ẞ'), "U+1E9E ist Lu");
    assert!(!unicode_lu::is_lu('ß'));
    assert!(!unicode_lu::is_lu('1'));
    assert!(
        !unicode_lu::is_lu('\u{2160}'),
        "Römische Ziffer ist Nl, nicht Lu"
    );
    assert_eq!(unicode_lu::LU_CODEPOINT_COUNT, 1886);
    assert_eq!(unicode_lu::LU_RANGES.len(), unicode_lu::LU_RANGE_COUNT);
    // Ausgabe der Kleinschreibung: Ä → ä, ẞ → ß
    assert_eq!('Ä'.to_lowercase().collect::<String>(), "ä");
    assert_eq!('ẞ'.to_lowercase().collect::<String>(), "ß");
}

#[test]
fn merkmale_rust_und_begleitende_beispiele() {
    assert_eq!(features("SUB:NOM:SIN:MAS").pos, "NOUN");
    assert_eq!(
        features("PA2:AKK:SIN:MAS:GRU:DEF:VER").verb_form,
        Some("part2")
    );
    assert_eq!(
        features("PRP:MOD:GEN+DAT").governed_cases,
        Some(vec!["gen", "dat"])
    );
}

/// Paritätslauf (ignoriert, nur mit Umgebungsvariablen): schreibt Rohdaten für den Vollabgleich mit der JS-Referenz.
/// W7_LEXICAL_PARITY_DIR (Ausgabeordner), W7_LEXICAL_REVIEWED (Seed/Delta-Puffer aus JS), optional
/// W7_LEXICAL_DICT und W7_LEXICAL_SYNTH (Standard: lexicon/runtime/morphology-de).
/// Formate: paritaet-morph.bin (je Oberfläche 6 Kombinationen × 12 Byte: h1 u32, h2 u32, n u32, little-endian),
/// paritaet-synth.bin (je Schlüssel 12 Byte), paritaet-merkmale.tsv, paritaet-meta.json.
#[test]
#[ignore]
fn paritaetslauf_rohdaten() {
    let dir = std::env::var("W7_LEXICAL_PARITY_DIR").unwrap_or_default();
    let reviewed_path = std::env::var("W7_LEXICAL_REVIEWED").unwrap_or_default();
    let dict = std::env::var("W7_LEXICAL_DICT")
        .ok()
        .map(|p| std::fs::read(p).unwrap_or_default())
        .unwrap_or_else(|| lexicon_file("german.dict"));
    let synth = std::env::var("W7_LEXICAL_SYNTH")
        .ok()
        .map(|p| std::fs::read(p).unwrap_or_default())
        .unwrap_or_else(|| lexicon_file("german_synth.dict"));
    let reviewed_bytes = std::fs::read(&reviewed_path).unwrap_or_default();
    assert!(
        !dir.is_empty() && !reviewed_bytes.is_empty(),
        "Umgebungsvariablen fehlen"
    );
    let lex =
        CoreLexicon::from_buffers(dict, synth, reviewed_bytes.clone()).expect("Initialisierung");
    let t0 = std::time::Instant::now();

    // Oberflächen: Wörterbuch in Tiefensuchreihenfolge (erstes Auftreten), danach Seed/Delta-Oberflächen in Zeilenreihenfolge.
    let mut seen: HashSet<String> = HashSet::new();
    let mut surfaces: Vec<String> = Vec::new();
    let mut invalid_utf8 = 0usize;
    let mut dict_entries = 0usize;
    let mut tag_set: BTreeSet<String> = BTreeSet::new();
    lex.dict.visit(&[], usize::MAX, &mut |entry: &[u8]| {
        dict_entries += 1;
        let s1 = entry.iter().position(|&b| b == b'_');
        if let Some(s1) = s1 {
            let rest = &entry[s1 + 1..];
            if let Some(s2) = rest.iter().position(|&b| b == b'_') {
                if let Ok(tag) = std::str::from_utf8(&rest[s2 + 1..]) {
                    if !tag_set.contains(tag) {
                        tag_set.insert(tag.to_string());
                    }
                }
            }
            match std::str::from_utf8(&entry[..s1]) {
                Ok(surface) => {
                    if seen.insert(surface.to_string()) {
                        surfaces.push(surface.to_string());
                    }
                }
                Err(_) => invalid_utf8 += 1,
            }
        }
    });
    let dict_surfaces = surfaces.len();
    let reviewed_text = String::from_utf8_lossy(&reviewed_bytes).into_owned();
    for line in reviewed_text.lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        if fields.len() == 5 {
            if !tag_set.contains(fields[2]) {
                tag_set.insert(fields[2].to_string());
            }
            if seen.insert(fields[0].to_string()) {
                surfaces.push(fields[0].to_string());
            }
        }
    }

    // Analysen: je Oberfläche sechs Kombinationen (Satzanfang × Region), Hash über die Kandidatenfolge.
    let mut morph_bin: Vec<u8> = Vec::with_capacity(surfaces.len() * 6 * 12);
    let mut surface_hash_a = FNV_BASIS_STANDARD;
    let mut surface_hash_b = 0x2166_1361u32;
    let mut canon: Vec<u8> = Vec::new();
    for s in &surfaces {
        surface_hash_a = fnv1a32(&[0x1e], fnv1a32(s.as_bytes(), surface_hash_a));
        surface_hash_b = fnv1a32(&[0x1e], fnv1a32(s.as_bytes(), surface_hash_b));
        for si in [false, true] {
            for region in [Region::De, Region::At, Region::Ch] {
                let a = lex.analyze(s, si, region);
                canon.clear();
                for c in a.candidates.iter() {
                    canon.extend_from_slice(c.lemma.as_bytes());
                    canon.push(0x1f);
                    canon.extend_from_slice(c.tag.as_bytes());
                    canon.push(0x1f);
                    canon.push(b'0' + c.source as u8);
                    canon.push(0x1f);
                    canon.extend_from_slice(c.regions.to_string().as_bytes());
                    canon.push(0x1e);
                }
                canon.push(0x1d);
                canon.extend_from_slice(a.candidates.len().to_string().as_bytes());
                let h1 = fnv1a32(&canon, FNV_BASIS_STANDARD);
                let h2 = fnv1a32(&canon, 0x2166_1361);
                morph_bin.extend_from_slice(&h1.to_le_bytes());
                morph_bin.extend_from_slice(&h2.to_le_bytes());
                morph_bin.extend_from_slice(&(a.candidates.len() as u32).to_le_bytes());
            }
        }
    }
    let morph_ms = t0.elapsed().as_millis();

    // Synthese: alle verschiedenen Schlüssel (Wörterbuch-Synthese), Hash über die Formfolge.
    let t1 = std::time::Instant::now();
    let mut synth_bin: Vec<u8> = Vec::new();
    let mut keys = 0usize;
    let mut last_key: Vec<u8> = Vec::new();
    let mut key_hash_a = FNV_BASIS_STANDARD;
    let mut form_total = 0usize;
    // Schlüssel in Reihenfolge des ersten Auftretens; Einträge eines Schlüssels liegen zusammen (gleiches Präfix).
    lex.synth.visit(&[], usize::MAX, &mut |entry: &[u8]| {
        let k: &[u8] = match entry.iter().position(|&b| b == b'_') {
            Some(p) => &entry[..p],
            None => entry,
        };
        if k == last_key.as_slice() {
            return;
        }
        last_key.clear();
        last_key.extend_from_slice(k);
        let key_str = match std::str::from_utf8(k) {
            Ok(s) => s,
            Err(_) => return,
        };
        keys += 1;
        key_hash_a = fnv1a32(&[0x1e], fnv1a32(k, key_hash_a));
        let (lemma, tag) = match key_str.find('|') {
            Some(p) => (&key_str[..p], &key_str[p + 1..]),
            None => (key_str, ""),
        };
        let forms = lex.synthesize(lemma, tag);
        form_total += forms.len();
        canon.clear();
        for f in &forms {
            canon.extend_from_slice(f.as_bytes());
            canon.push(0x1e);
        }
        canon.push(0x1d);
        canon.extend_from_slice(forms.len().to_string().as_bytes());
        synth_bin.extend_from_slice(&fnv1a32(&canon, FNV_BASIS_STANDARD).to_le_bytes());
        synth_bin.extend_from_slice(&fnv1a32(&canon, 0x2166_1361).to_le_bytes());
        synth_bin.extend_from_slice(&(forms.len() as u32).to_le_bytes());
    });
    let synth_ms = t1.elapsed().as_millis();
    let key_hash = key_hash_a;

    // Merkmale: alle Tags des Wörterbuchs und der Seed/Delta-Zeilen.
    // Zeile je Tag: tag TAB pos|case|gender|number|person|tense|mood|verbForm|degree|definite|inflection|pronType|
    // separable|polarity|reflex|predicative|governedCases; "-" = unbekannt, Kasusliste mit "+" verbunden.
    let mut feat = String::new();
    for tag in &tag_set {
        let f = features(tag);
        let gc = match &f.governed_cases {
            Some(v) => v.join("+"),
            None => "-".to_string(),
        };
        let opt = |o: Option<&str>| o.unwrap_or("-").to_string();
        let person = f
            .person
            .map(|p| p.to_string())
            .unwrap_or_else(|| "-".to_string());
        let pos = if f.pos.is_empty() { "-" } else { f.pos };
        feat.push_str(&format!(
            "{}\t{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}\n",
            tag,
            pos,
            opt(f.case),
            opt(f.gender),
            opt(f.number),
            person,
            opt(f.tense),
            opt(f.mood),
            opt(f.verb_form),
            opt(f.degree),
            opt(f.definite),
            opt(f.inflection),
            opt(f.pron_type),
            opt(f.separable),
            opt(f.polarity),
            opt(f.reflex),
            opt(f.predicative),
            gc,
        ));
    }

    // Kleinschreibung aller Großbuchstaben (Lu) als Prüfsumme: je Codepunkt die Kleinschreibung, dann 0x1e.
    let mut lower_a = FNV_BASIS_STANDARD;
    let mut lower_b = 0x2166_1361u32;
    let mut lu_count = 0u32;
    for cp in 0u32..=0x10ffff {
        if let Some(c) = char::from_u32(cp) {
            if unicode_lu::is_lu(c) {
                lu_count += 1;
                let low: String = c.to_lowercase().collect();
                lower_a = fnv1a32(&[0x1e], fnv1a32(low.as_bytes(), lower_a));
                lower_b = fnv1a32(&[0x1e], fnv1a32(low.as_bytes(), lower_b));
            }
        }
    }

    let _ = std::fs::write(format!("{dir}/paritaet-morph.bin"), &morph_bin);
    let _ = std::fs::write(format!("{dir}/paritaet-synth.bin"), &synth_bin);
    let _ = std::fs::write(format!("{dir}/paritaet-merkmale.tsv"), feat.as_bytes());
    let meta = format!(
        "{{\"revision\":\"{}\",\"dictEntries\":{dict_entries},\"dictSurfaces\":{dict_surfaces},\"surfaces\":{},\"invalidUtf8Surfaces\":{invalid_utf8},\"reviewedRows\":{},\"tags\":{},\"synthKeys\":{keys},\"synthForms\":{form_total},\"surfaceHashA\":{surface_hash_a},\"surfaceHashB\":{surface_hash_b},\"keyHash\":{key_hash},\"luCount\":{lu_count},\"lowerHashA\":{lower_a},\"lowerHashB\":{lower_b},\"morphMs\":{morph_ms},\"synthMs\":{synth_ms}}}\n",
        lex.revision(),
        surfaces.len(),
        lex.reviewed_rows(),
        tag_set.len(),
    );
    let _ = std::fs::write(format!("{dir}/paritaet-meta.json"), meta.as_bytes());
}

// GL-C1 (N1, GLE-10): Lexikabfragen über die NFC-Form. Positionen bleiben beim Aufrufer im Originaltext.

#[test]
fn gl_c1_nfd_und_nfc_haben_dieselben_lesarten() {
    let lex = real_lexicon(&[]);
    let pairs = [
        ("Häuser", "Ha\u{308}user"),
        ("Äpfel", "A\u{308}pfel"),
        ("Übung", "U\u{308}bung"),
    ];
    for (nfc, nfd) in pairs {
        for satzanfang in [false, true] {
            let a = lex.analyze(nfc, satzanfang, Region::De);
            let b = lex.analyze(nfd, satzanfang, Region::De);
            assert_eq!(b, a, "{nfd} (Satzanfang {satzanfang}) wie {nfc}");
        }
    }
    let haeuser = lex.analyze("Ha\u{308}user", false, Region::De);
    assert_eq!(
        haeuser.candidates.len(),
        3,
        "Häuser hat drei Lesarten (GL-6b, N1)"
    );
    assert_eq!(haeuser.flags, 0);
}

#[test]
fn gl_c1_seed_zeilen_mit_nfd_oberflaeche_treffen_die_nfc_form() {
    let lex = real_lexicon(&["Zo\u{308}gling\tZögling\tSUB:NOM:SIN:MAS\taccepted\t"]);
    let nfc = lex.analyze("Zögling", false, Region::De);
    let nfd = lex.analyze("Zo\u{308}gling", false, Region::De);
    // Das Wörterbuch kennt „Zögling“ schon; die Seed-Zeile muss zusätzlich über die NFD-Oberfläche treffen.
    let seed: Vec<&Candidate> = nfd
        .candidates
        .iter()
        .filter(|c| c.source == Source::Reviewed)
        .collect();
    assert_eq!(
        seed.len(),
        1,
        "Seed-Zeile mit NFD-Oberfläche trifft die Lexikform"
    );
    assert_eq!(&*seed[0].lemma, "Zögling");
    assert_eq!(nfd, nfc);
}

#[test]
fn gl_c1_text_unter_u0300_ist_nfc_invariant() {
    let mut alles = String::new();
    for cp in 0u32..0x300 {
        if let Some(c) = char::from_u32(cp) {
            let s = c.to_string();
            assert_eq!(
                super::nfc::nfc(&s),
                s,
                "U+{cp:04X} bleibt unter NFC unverändert"
            );
            alles.push(c);
        }
    }
    assert_eq!(
        super::nfc::nfc(&alles),
        alles,
        "Folge aller Zeichen unter U+0300"
    );
    assert!(matches!(lookup_form(&alles), Cow::Borrowed(_)));
}

#[test]
fn gl_c1_laengengrenze_vor_und_nach_nfc() {
    let lex = real_lexicon(&[]);
    // Rohform 82 UTF-16-Einheiten: über der Grenze 80, auch wenn die Lexikform 41 hat (vor NFC).
    let raw = "a\u{308}".repeat(41);
    assert_eq!(
        lex.analyze(&raw, false, Region::De).flags,
        af::TOO_LONG | af::UNKNOWN_WORD
    );
    // Rohform 41, Lexikform 82 (U+0344 zerfällt in U+0308 U+0301): über der Grenze nach NFC.
    let after = "\u{344}".repeat(41);
    assert_eq!(
        lex.analyze(&after, false, Region::De).flags,
        af::TOO_LONG | af::UNKNOWN_WORD
    );
    // Grenzfall: Rohform 80 Einheiten, Lexikform 40: noch analysierbar, nicht als zu lang gemeldet.
    let grenz = "a\u{308}".repeat(40);
    assert_eq!(
        lex.analyze(&grenz, false, Region::De).flags,
        af::UNKNOWN_WORD
    );
}
