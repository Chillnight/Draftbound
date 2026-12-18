// W7-GrammatikEngine: Tests der Merkmale GL-P1 Runde 2 (Verbstellung, Satzart, Modalpartikel) in den Schichten, vorbehaltlich C0.
use super::clause::{has_finitum, modalpartikel, verbstellung, Verbstellung};
use super::words::{An, Wd};
use super::{Ctx, Finding, SwitchOff, EPOCHE_MODERN};
use crate::contract::{Certainty, Kind, Lexicon, Region, Satzart, Sentence, WordAnalysis};
use std::rc::Rc;

/// Wort mit den genannten Lesarten. Das Lemma ist der Text; für die Merkmale zählen nur die Tags.
fn word<'a>(text: &'a str, tags: &[&str]) -> Wd<'a> {
    let an: Vec<An> = tags
        .iter()
        .map(|t| An {
            lemma: Rc::from(text),
            tag: Rc::from(*t),
        })
        .collect();
    Wd {
        text,
        start: 0,
        end: 0,
        number: false,
        elided: false,
        declared: false,
        truncated: false,
        komp: false,
        tb: std::cell::Cell::new(u32::MAX),
        klein: crate::rules::unicode::klein(text),
        an,
    }
}

/// Satz mit dem genannten Satzschlusszeichen (übrige Felder ohne Bedeutung für die Satzart).
fn satz(schluss: char) -> Sentence {
    Sentence {
        tok_start: 0,
        tok_end: 0,
        start: 0,
        end: 0,
        terminal: u32::from(schluss),
    }
}

#[test]
fn verbstellung_unterscheidet_zweit_erst_und_spaet() {
    let second = [
        word("er", &["PRO:PER:NOM:SIN:MAS"]),
        word("war", &["VER:3:SIN:PRT:SFT"]),
        word("krank", &["ADJ:PRD:GRU"]),
    ];
    assert_eq!(verbstellung(&second), Verbstellung::Zweit);
    let first = [
        word("war", &["VER:3:SIN:PRT:SFT"]),
        word("er", &["PRO:PER:NOM:SIN:MAS"]),
    ];
    assert_eq!(verbstellung(&first), Verbstellung::Erst);
    let spaet = [
        word("a", &["ADV:MOD"]),
        word("b", &["ADV:MOD"]),
        word("c", &["ADV:MOD"]),
        word("war", &["VER:3:SIN:PRT:SFT"]),
    ];
    assert_eq!(verbstellung(&spaet), Verbstellung::Spaet);
}

#[test]
fn homograph_mit_adjektivlesart_ist_kein_klares_verb() {
    // „lange“: finite Form von „langen“ und Adjektiv „lang“ zählt in der Wortsicht nicht als klar finit.
    let lange = [
        word("nicht", &["NEG"]),
        word("lange", &["VER:1:SIN:PRÄ:SFT", "ADJ:AKK:SIN:FEM:GRU:DEF"]),
    ];
    assert_eq!(verbstellung(&lange), Verbstellung::Keine);
    assert!(!has_finitum(&lange));
}

#[test]
fn modalpartikel_nur_mit_adverbiallesart_modal() {
    assert!(modalpartikel(&word("doch", &["ADV:MOD", "KON:NEB"])));
    assert!(!modalpartikel(&word("da", &["ADV:LOK", "KON:UNT"])));
}

#[test]
fn satzart_folgt_dem_satzschlusszeichen() {
    assert_eq!(satz('?').satzart(), Satzart::Frage);
    assert_eq!(satz('!').satzart(), Satzart::Ausruf);
    assert_eq!(satz('.').satzart(), Satzart::Aussage);
    assert_eq!(satz('\0').satzart(), Satzart::Aussage);
}

/// Lexikon ohne Lesarten: die Befundart-Prüfung braucht keine Wörter.
struct LeerLexikon;

impl Lexicon for LeerLexikon {
    fn analyze(&self, _word: &str, _sentence_initial: bool, _region: Region) -> WordAnalysis {
        WordAnalysis::default()
    }
    fn synthesize(&self, _lemma: &str, _tag: &str) -> Vec<String> {
        Vec::new()
    }
    fn revision(&self) -> &str {
        "test"
    }
}

#[test]
fn befundart_fehler_hinweis_option_bleiben_erhalten() {
    // GLP1-013/-016/-026 (Runde 2): Hinweise und Optionen laufen über push_mit_art mit ihrer Art; die Sicherheitsklasse
    // folgt weiter aus der Konfidenz. Der Adapter stellt nur Fehler zu, das prüft der PG-1-Test (verworfenArt).
    let lex = LeerLexikon;
    let mut ctx = Ctx {
        text: "Er bekam morgen zu essen.",
        lex: &lex,
        region: Region::De,
        disabled: SwitchOff::from_u64(0),
        epoch: EPOCHE_MODERN,
        out: Vec::new(),
    };
    let finding = |rule: u16, konf: u16| Finding {
        rule,
        start: 0,
        end: 2,
        insertion: 2,
        related: Vec::new(),
        repl: Vec::new(),
        konfidenz: konf,
        evidence: Vec::new(),
    };
    ctx.push_with_kind(finding(0, 900), Kind::Error);
    ctx.push_with_kind(finding(1, 850), Kind::Hint);
    ctx.push_with_kind(finding(2, 820), Kind::Option);
    let kinds: Vec<Kind> = ctx.out.iter().map(|f| f.kind).collect();
    assert_eq!(kinds, vec![Kind::Error, Kind::Hint, Kind::Option]);
    assert_eq!(ctx.out[0].certainty, Certainty::Certain);
    assert_eq!(ctx.out[1].certainty, Certainty::Likely);
    assert_eq!(ctx.out[2].certainty, Certainty::Likely);
}
