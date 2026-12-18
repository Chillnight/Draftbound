// W7-GrammatikEngine: Tests der Regelmaske OGM2, der Regeltabelle und der 65. Regel (GL-A1, vorbehaltlich C0).
// Nur Testcode. Prüft die Rückgabecodes −20 bis −23 (SCHNITTSTELLEN.md §2a), n−1/n/n+1 Regeln, Bits über 64 hinaus,
// die Befundweitergabe ab Index 64 über Ctx::push und run_intern und die Bestandsgrenze −4 für mehr als 64 Regeln.
use super::{
    fnv1a64, maske_v2_lesen, rule_count, rule_table_hash, rule_table_text, run_intern, Ctx,
    Finding, SwitchOff,
};
use crate::contract::{mask_code, Lexicon, Region, Segmentation, WordAnalysis, MASKE_V2_MAGIC};
use crate::segment::segment;

struct LeerLexikon;

impl Lexicon for LeerLexikon {
    fn analyze(&self, _word: &str, _sentence_initial: bool, _region: Region) -> WordAnalysis {
        WordAnalysis::default()
    }
    fn synthesize(&self, _lemma: &str, _tag: &str) -> Vec<String> {
        Vec::new()
    }
    fn revision(&self) -> &str {
        "maske-v2-test"
    }
}

/// OGM2-Puffer aus Kopfwerten und rohen u32-Wörtern (little-endian).
fn ogm2_words(anzahl: u32, hash: u64, words: &[u32]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(16 + 4 * words.len());
    buf.extend_from_slice(MASKE_V2_MAGIC);
    buf.extend_from_slice(&anzahl.to_le_bytes());
    buf.extend_from_slice(&hash.to_le_bytes());
    for w in words {
        buf.extend_from_slice(&w.to_le_bytes());
    }
    buf
}

/// OGM2-Puffer für `anzahl` Regeln mit den angegebenen abgeschalteten Indizes (Füllbits bleiben 0).
fn ogm2(anzahl: u32, hash: u64, abgeschaltet: &[usize]) -> Vec<u8> {
    let mut woerter = vec![0u32; (anzahl as usize).div_ceil(32)];
    for &i in abgeschaltet {
        woerter[i / 32] |= 1u32 << (i % 32);
    }
    ogm2_words(anzahl, hash, &woerter)
}

fn testbefund(regel: u16) -> Finding {
    Finding {
        rule: regel,
        start: 0,
        end: 1,
        insertion: u32::MAX,
        related: Vec::new(),
        repl: Vec::new(),
        konfidenz: 900,
        evidence: Vec::new(),
    }
}

/// Die 65. Testregel: meldet einen Befund mit Index 64 über den regulären Weg Ctx::push.
fn testregel_65(ctx: &mut Ctx, _seg: &Segmentation) {
    ctx.push(testbefund(64));
}

#[test]
fn maske_mit_richtiger_anzahl_und_hash_ist_gueltig() {
    let n = rule_count() as u32;
    let h = rule_table_hash();
    let leer = maske_v2_lesen(&ogm2(n, h, &[]), n as usize, h).expect("leere Maske ist gültig");
    assert!(
        (0..n as u16).all(|r| !leer.is_from(r)),
        "leere Maske schaltet nichts ab"
    );
    let with = maske_v2_lesen(&ogm2(n, h, &[0, 31, 32, 53]), n as usize, h)
        .expect("Maske mit Bits ist gültig");
    assert!(with.is_from(0) && with.is_from(31) && with.is_from(32) && with.is_from(53));
    assert!(!with.is_from(1) && !with.is_from(52));
}

#[test]
fn anzahl_n_minus_eins_n_und_n_plus_eins() {
    let n = rule_count() as u32;
    let h = rule_table_hash();
    assert_eq!(
        maske_v2_lesen(&ogm2(n - 1, h, &[]), n as usize, h).unwrap_err(),
        mask_code::RULE_COUNT,
        "n−1 Regeln"
    );
    assert!(
        maske_v2_lesen(&ogm2(n, h, &[]), n as usize, h).is_ok(),
        "n Regeln"
    );
    assert_eq!(
        maske_v2_lesen(&ogm2(n + 1, h, &[]), n as usize, h).unwrap_err(),
        mask_code::RULE_COUNT,
        "n+1 Regeln"
    );
}

#[test]
fn falscher_tabellen_hash_ergibt_minus_22() {
    let n = rule_count() as u32;
    let h = rule_table_hash();
    assert_eq!(
        maske_v2_lesen(&ogm2(n, h ^ 1, &[]), n as usize, h).unwrap_err(),
        mask_code::TABLE_HASH
    );
}

#[test]
fn gesetzte_fuellbits_ergeben_minus_23_und_gueltige_randbits_nicht() {
    // W7-GrammatikEngine (Integration Opus): unabhängig von der aktuellen Regelanzahl berechnet.
    // B-A1: Ist die Regelanzahl ein Vielfaches von 32, nimmt der Test eine Regel weniger (Füllbits brauchen einen Rest).
    let n = if rule_count().is_multiple_of(32) {
        rule_count() as u32 - 1
    } else {
        rule_count() as u32
    };
    let h = rule_table_hash();
    let rest = n % 32;
    assert!(
        rest != 0,
        "Test setzt eine Regelanzahl voraus, die kein Vielfaches von 32 ist"
    );
    let worte = n.div_ceil(32) as usize;
    let with_bit = |index: u32| -> Vec<u32> {
        let mut w = vec![0u32; worte];
        w[(index / 32) as usize] |= 1 << (index % 32);
        w
    };
    // Erstes Füllbit (Index n) und höchstes Füllbit (letztes Bit des letzten Worts).
    assert_eq!(
        maske_v2_lesen(&ogm2_words(n, h, &with_bit(n)), n as usize, h).unwrap_err(),
        mask_code::FILL_BITS
    );
    assert_eq!(
        maske_v2_lesen(
            &ogm2_words(n, h, &with_bit(worte as u32 * 32 - 1)),
            n as usize,
            h
        )
        .unwrap_err(),
        mask_code::FILL_BITS
    );
    // Letzte gültige Regel (Index n−1) darf gesetzt sein.
    assert!(maske_v2_lesen(&ogm2_words(n, h, &with_bit(n - 1)), n as usize, h).is_ok());
}

#[test]
fn format_fehler_ergeben_minus_20() {
    let n = rule_count() as u32;
    let h = rule_table_hash();
    assert_eq!(
        maske_v2_lesen(&[], n as usize, h).unwrap_err(),
        mask_code::FORMAT,
        "leerer Puffer"
    );
    let mut magie = ogm2(n, h, &[]);
    magie[0] = b'X';
    assert_eq!(
        maske_v2_lesen(&magie, n as usize, h).unwrap_err(),
        mask_code::FORMAT,
        "falsche Magie"
    );
    let mut long = ogm2(n, h, &[]);
    long.push(0);
    assert_eq!(
        maske_v2_lesen(&long, n as usize, h).unwrap_err(),
        mask_code::FORMAT,
        "Länge zu groß"
    );
    let short = ogm2(n, h, &[]);
    assert_eq!(
        maske_v2_lesen(&short[..12], n as usize, h).unwrap_err(),
        mask_code::FORMAT,
        "Kopf unvollständig"
    );
}

#[test]
fn masken_ueber_64_regeln_sind_lesbar_und_pruefen_fuellbits() {
    let h = 0x0123_4567_89ab_cdef_u64;
    for n in [65u32, 128] {
        let buf = ogm2(n, h, &[64]);
        let m = maske_v2_lesen(&buf, n as usize, h).expect("gültige Maske mit Regel 64");
        assert!(m.is_from(64), "Regel 64 ist abgeschaltet (n = {n})");
        assert!(!m.is_from(63), "Regel 63 bleibt an (n = {n})");
    }
    // Bei 65 Regeln ist Index 65 Füllbit (Bit 1 des dritten Worts).
    let fuell = ogm2_words(65, h, &[0, 0, 1 << 1]);
    assert_eq!(
        maske_v2_lesen(&fuell, 65, h).unwrap_err(),
        mask_code::FILL_BITS
    );
}

#[test]
fn befund_ab_index_64_wird_nicht_still_verworfen() {
    let lex = LeerLexikon;
    let mut ctx = Ctx {
        text: "",
        lex: &lex,
        region: Region::De,
        disabled: SwitchOff::no(),
        epoch: 0,
        out: Vec::new(),
    };
    ctx.push(testbefund(63));
    ctx.push(testbefund(64));
    ctx.push(testbefund(65));
    let rules: Vec<u16> = ctx.out.iter().map(|f| f.rule).collect();
    assert_eq!(
        rules,
        vec![63, 64, 65],
        "keine Regel ab Index 64 wird verworfen"
    );
}

#[test]
fn abschaltung_ab_index_64_wirkt_nur_auf_diese_regel() {
    let lex = LeerLexikon;
    // Bit 64 gesetzt: Wort 2, Bit 0.
    let mut ctx = Ctx {
        text: "",
        lex: &lex,
        region: Region::De,
        disabled: SwitchOff::aus_woertern(vec![0, 0, 1]),
        epoch: 0,
        out: Vec::new(),
    };
    ctx.push(testbefund(63));
    ctx.push(testbefund(64));
    ctx.push(testbefund(65));
    let regeln: Vec<u16> = ctx.out.iter().map(|f| f.rule).collect();
    assert_eq!(
        regeln,
        vec![63, 65],
        "nur die abgeschaltete Regel 64 meldet nichts"
    );
}

#[test]
fn fuenfundsechzigste_testregel_liefert_ihren_befund_ueber_die_pipeline() {
    let lex = LeerLexikon;
    let text = "Das ist ein Satz.";
    let seg = segment(text);
    let an = run_intern(
        text,
        &seg,
        &lex,
        Region::De,
        &SwitchOff::no(),
        0,
        Some(testregel_65),
    );
    assert_eq!(
        an.iter().filter(|f| f.rule == 64).count(),
        1,
        "Befund der 65. Testregel über run_intern"
    );
    let from = run_intern(
        text,
        &seg,
        &lex,
        Region::De,
        &SwitchOff::aus_woertern(vec![0, 0, 1]),
        0,
        Some(testregel_65),
    );
    assert_eq!(
        from.iter().filter(|f| f.rule == 64).count(),
        0,
        "abgeschaltete 65. Testregel meldet nichts"
    );
}

#[test]
fn bestandsgrenze_ergibt_minus_4_ab_65_regeln() {
    assert_eq!(
        crate::bestand_check_code(64),
        None,
        "64 Regeln: Bestandsexport bleibt gültig"
    );
    assert_eq!(
        crate::bestand_check_code(65),
        Some(-4),
        "65 Regeln: check liefert −4"
    );
    // GL-2b: die produktive Tabelle hat mehr als 64 Regeln; der Bestandsexport liefert dann −4 (Host: check_v2, OGM2).
    assert_eq!(
        crate::bestand_check_code(rule_count()),
        Some(-4),
        "produktive Regelanzahl liegt über 64 (OGM2)"
    );
}

#[test]
fn bestandsmaske_entspricht_den_64_bits_des_alten_exports() {
    for k in [0u16, 1, 31, 32, 63] {
        let m = SwitchOff::from_u64(1u64 << k);
        for r in 0u16..64 {
            assert_eq!(m.is_from(r), r == k, "Bit {r} bei Maske 1 << {k}");
        }
    }
    assert!(SwitchOff::from_u64(u64::MAX << 9).range_from(9, 64));
    assert!(!SwitchOff::from_u64(u64::MAX << 10).range_from(9, 64));
}

#[test]
fn fnv1a64_referenzwerte_und_regeltabelle() {
    assert_eq!(fnv1a64(b""), 0xcbf2_9ce4_8422_2325);
    assert_eq!(fnv1a64(b"a"), 0xaf63_dc4c_8601_ec8c);
    let text = rule_table_text();
    assert_eq!(
        text.split('\n').count(),
        rule_count(),
        "eine Zeile je Regel"
    );
    assert!(!text.ends_with('\n'), "kein abschließendes LF");
    assert_eq!(rule_table_hash(), fnv1a64(text.as_bytes()));
}
