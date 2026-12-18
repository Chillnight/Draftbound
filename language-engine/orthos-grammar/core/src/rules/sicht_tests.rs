// W7-GrammatikEngine: Tests der gemeinsamen Wortsicht je Satz und der Befundart (Paket A, M3-A), vorbehaltlich C0.
// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0
use super::sicht::{SatzView, ViewCell};
use super::{Ctx, Finding, SwitchOff, MAX_ISSUES};
use crate::contract::{
    analysis_flags, token_flags, Candidate, Kind, Lexicon, Region, Segmentation, Source,
    WordAnalysis,
};
use crate::segment::segment;
use std::cell::{Cell, RefCell};
use std::rc::Rc;

/// Lexikon für die Sichttests: jedes Wort hat genau eine Lesart. Zählt die Aufrufe und merkt sich das Satzanfang-Flag.
/// `abgeschnitten`: dieses Wort liefert eine abgeschnittene Analyse (TRUNCATED).
struct SampleLexikon {
    aufrufe: Cell<usize>,
    satzanfaenge: RefCell<Vec<(String, bool)>>,
    truncated: Option<&'static str>,
}

impl SampleLexikon {
    fn neu(truncated: Option<&'static str>) -> Self {
        SampleLexikon {
            aufrufe: Cell::new(0),
            satzanfaenge: RefCell::new(Vec::new()),
            truncated,
        }
    }
}

impl Lexicon for SampleLexikon {
    fn analyze(&self, word: &str, sentence_initial: bool, _region: Region) -> WordAnalysis {
        self.aufrufe.set(self.aufrufe.get() + 1);
        self.satzanfaenge
            .borrow_mut()
            .push((word.to_string(), sentence_initial));
        let flags = if self.truncated == Some(word) {
            analysis_flags::TRUNCATED
        } else {
            0
        };
        WordAnalysis {
            candidates: Rc::from(vec![Candidate {
                lemma: Rc::from(word),
                tag: Rc::from("SUB:NOM:SIN:NEU"),
                source: Source::Morphology,
                regions: 0,
                flags: 0,
            }]),
            flags,
        }
    }
    fn synthesize(&self, _lemma: &str, _tag: &str) -> Vec<String> {
        Vec::new()
    }
    fn revision(&self) -> &str {
        "probe"
    }
}

/// Teilsätze eines Satzes in seg.clauses (Reihenfolge der Segmentation).
fn teilindizes(seg: &Segmentation, satz: usize) -> Vec<usize> {
    seg.clauses
        .iter()
        .enumerate()
        .filter(|(_, c)| c.sentence as usize == satz)
        .map(|(i, _)| i)
        .collect()
}

/// Anzahl der Wörter in den nichtleeren Teilsätzen einer Indexliste.
fn wortzahl(seg: &Segmentation, idx: &[usize]) -> usize {
    idx.iter()
        .filter_map(|&ci| seg.clauses.get(ci))
        .map(|c| c.words.len())
        .sum()
}

const TEXT_ZWEI_TEILE: &str = "Der Hund bellt, die Katze schläft.";
const TEXT_REDE: &str = "Sie sagte: „Hallo, Welt.“ Dann ging er.";

fn finding(regel: u16) -> Finding {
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

#[test]
fn sicht_baut_teile_und_satzanfang_nur_am_ersten_wort() {
    let seg = segment(TEXT_ZWEI_TEILE);
    let idx = teilindizes(&seg, 0);
    let lex = SampleLexikon::neu(None);
    let sicht =
        SatzView::build(TEXT_ZWEI_TEILE, &seg, &idx, &lex, Region::De).expect("Sicht ist gueltig");
    assert_eq!(sicht.worte.len(), wortzahl(&seg, &idx));
    assert_eq!(sicht.tok.len(), sicht.worte.len());
    assert_eq!(sicht.anfang.len(), sicht.worte.len());
    assert_eq!(
        sicht.parts.len(),
        idx.iter()
            .filter(|&&ci| seg.clauses.get(ci).is_some_and(|c| !c.words.is_empty()))
            .count()
    );
    // Satzanfang: nur das erste Wort des Satzes trägt das Kennzeichen, über alle Teilsätze hinweg.
    let anfaenge = lex.satzanfaenge.borrow();
    assert_eq!(anfaenge.first(), Some(&("Der".to_string(), true)));
    assert!(anfaenge.iter().skip(1).all(|(_, s)| !*s));
    // Bereiche sind lückenlos, in Reihenfolge und decken alle Wörter ab.
    let mut expected_start = 0;
    for (t, part) in sicht.parts.iter().enumerate() {
        assert_eq!(part.start, expected_start, "Teilsatz {t} beginnt lückenlos");
        expected_start = part.end;
        let ci = idx
            .iter()
            .copied()
            .filter(|&ci| seg.clauses.get(ci).is_some_and(|c| !c.words.is_empty()))
            .nth(t)
            .expect("Teilsatz vorhanden");
        assert_eq!(part.boundary, seg.clauses[ci].end_boundary);
    }
    assert_eq!(expected_start, sicht.worte.len());
}

#[test]
fn zelle_analysiert_jedes_wort_nur_einmal_und_teilt_die_sicht() {
    let seg = segment(TEXT_ZWEI_TEILE);
    let idx = teilindizes(&seg, 0);
    let lex = SampleLexikon::neu(None);
    let ctx = Ctx {
        text: TEXT_ZWEI_TEILE,
        lex: &lex,
        region: Region::De,
        disabled: SwitchOff::no(),
        epoch: 0,
        out: Vec::new(),
    };
    let zelle = ViewCell::neu();
    let a = zelle.fetch(&ctx, &seg, &idx).expect("Sicht ist gueltig") as *const SatzView;
    let b = zelle.fetch(&ctx, &seg, &idx).expect("Sicht ist gueltig") as *const SatzView;
    assert!(std::ptr::eq(a, b), "zweiter Zugriff liefert dieselbe Sicht");
    assert_eq!(
        lex.aufrufe.get(),
        wortzahl(&seg, &idx),
        "jedes Wort wird genau einmal analysiert"
    );
}

#[test]
fn abgeschnittene_analyse_macht_die_sicht_ungueltig_und_bleibt_gespeichert() {
    let seg = segment(TEXT_ZWEI_TEILE);
    let idx = teilindizes(&seg, 0);
    let lex = SampleLexikon::neu(Some("Katze"));
    assert!(SatzView::build(TEXT_ZWEI_TEILE, &seg, &idx, &lex, Region::De).is_none());
    let ctx = Ctx {
        text: TEXT_ZWEI_TEILE,
        lex: &lex,
        region: Region::De,
        disabled: SwitchOff::no(),
        epoch: 0,
        out: Vec::new(),
    };
    let zelle = ViewCell::neu();
    assert!(zelle.fetch(&ctx, &seg, &idx).is_none());
    let nach_erstem = lex.aufrufe.get();
    assert!(
        zelle.fetch(&ctx, &seg, &idx).is_none(),
        "ungueltige Sicht bleibt ungueltig"
    );
    assert_eq!(
        lex.aufrufe.get(),
        nach_erstem,
        "kein zweiter Bildungsversuch"
    );
}

#[test]
fn ungueltiger_teilsatzindex_macht_die_sicht_ungueltig() {
    let seg = segment(TEXT_ZWEI_TEILE);
    let mut idx = teilindizes(&seg, 0);
    idx.push(usize::MAX);
    let lex = SampleLexikon::neu(None);
    assert!(SatzView::build(TEXT_ZWEI_TEILE, &seg, &idx, &lex, Region::De).is_none());
}

#[test]
fn rede_kennzeichen_je_teilsatz_folgt_den_tokenflags() {
    let seg = segment(TEXT_REDE);
    let lex = SampleLexikon::neu(None);
    let mut rede_gesehen = false;
    for satz in 0..seg.sentences.len() {
        let idx = teilindizes(&seg, satz);
        let Some(sicht) = SatzView::build(TEXT_REDE, &seg, &idx, &lex, Region::De) else {
            continue;
        };
        let nichtleer: Vec<usize> = idx
            .iter()
            .copied()
            .filter(|&ci| seg.clauses.get(ci).is_some_and(|c| !c.words.is_empty()))
            .collect();
        for (t, &ci) in nichtleer.iter().enumerate() {
            let Some(teil) = sicht.parts.get(t) else {
                panic!("Teilsatz fehlt")
            };
            let expected = seg.clauses[ci]
                .words
                .iter()
                .any(|&ti| seg.tokens[ti as usize].flags & token_flags::IN_SPEECH != 0);
            assert_eq!(teil.rede, expected, "rede-Kennzeichen von Teilsatz {ci}");
            rede_gesehen |= expected;
        }
    }
    assert!(rede_gesehen, "der Beispieltext enthält direkte Rede");
}

#[test]
fn push_mit_art_uebernimmt_alle_vier_befundarten() {
    let lex = SampleLexikon::neu(None);
    let mut ctx = Ctx {
        text: "",
        lex: &lex,
        region: Region::De,
        disabled: SwitchOff::no(),
        epoch: 0,
        out: Vec::new(),
    };
    for art in [Kind::Error, Kind::Option, Kind::Hint, Kind::Style] {
        ctx.push_with_kind(finding(0), art);
    }
    let kinds: Vec<Kind> = ctx.out.iter().map(|f| f.kind).collect();
    assert_eq!(
        kinds,
        vec![Kind::Error, Kind::Option, Kind::Hint, Kind::Style]
    );
}

#[test]
fn push_bleibt_error_und_abschaltung_und_grenze_wirken_fuer_jede_art() {
    let lex = SampleLexikon::neu(None);
    let mut ctx = Ctx {
        text: "",
        lex: &lex,
        region: Region::De,
        disabled: SwitchOff::from_u64(1 << 3),
        epoch: 0,
        out: Vec::new(),
    };
    ctx.push(finding(0));
    ctx.push_with_kind(finding(3), Kind::Hint);
    assert_eq!(
        ctx.out.len(),
        1,
        "abgeschaltete Regel meldet nichts, auch mit anderer Art"
    );
    assert_eq!(ctx.out[0].kind, Kind::Error, "push() bleibt Kind::Error");
    for _ in 0..(MAX_ISSUES + 5) {
        ctx.push_with_kind(finding(1), Kind::Style);
    }
    assert_eq!(
        ctx.out.len(),
        MAX_ISSUES,
        "Befundgrenze gilt auch für push_mit_art"
    );
    assert_eq!(ctx.out.last().map(|f| f.kind), Some(Kind::Style));
}
