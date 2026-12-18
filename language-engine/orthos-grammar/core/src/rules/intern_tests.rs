// W7-GrammatikEngine: Innere Tests der Regeln (nur Testcode), vorbehaltlich C0.
// Prueft Tag- und Wortpraedikate gegen die JS-Regex-Semantik, Listen, Unicode-Klassen, Sicherheitstabelle, Befundgrenzen
// und die Bogus-Schluessel der Pronomentabelle. Diese Tests nutzen innere Module und laufen nicht im Negativnachweis.
use super::lists;
use super::morph::{pron_entry, PronEntry};
use super::tags::{
    any_prefix, determiner_like, finite, has_kom, jed_kein_manch, measure_noun, negation,
    number_word, personal_subject_ci, prefixed_nom, subject_at_tag, subject_pron_ci, time_measure,
    time_word,
};
use super::unicode::{is_letter, is_upper};
use super::{certainty_of, Ctx, Finding, SwitchOff, MAX_EVIDENCE, MAX_ISSUES, RULES};
use crate::contract::{Candidate, Certainty, Lexicon, RawFinding, Region, Source, WordAnalysis};
use std::rc::Rc;

struct EmptyLexikon;

impl Lexicon for EmptyLexikon {
    fn analyze(&self, _word: &str, _sentence_initial: bool, _region: Region) -> WordAnalysis {
        WordAnalysis::default()
    }
    fn synthesize(&self, _lemma: &str, _tag: &str) -> Vec<String> {
        Vec::new()
    }
    fn revision(&self) -> &str {
        "leer"
    }
}

#[test]
fn sicherheitsklasse_folgt_der_festen_tabelle() {
    assert_eq!(certainty_of(900), Certainty::Certain);
    assert_eq!(certainty_of(950), Certainty::Certain);
    assert_eq!(certainty_of(899), Certainty::Likely);
    assert_eq!(certainty_of(800), Certainty::Likely);
    assert_eq!(certainty_of(799), Certainty::Ambiguous);
    assert_eq!(certainty_of(780), Certainty::Ambiguous);
}

#[test]
fn befundgrenze_und_merkmalsgrenze_wirken() {
    let mut ctx = Ctx {
        text: "",
        lex: &EmptyLexikon,
        region: Region::De,
        disabled: SwitchOff::no(),
        epoch: 0,
        out: Vec::new(),
    };
    for _ in 0..(MAX_ISSUES + 5) {
        ctx.push(Finding {
            rule: 0,
            start: 0,
            end: 1,
            insertion: u32::MAX,
            related: Vec::new(),
            repl: Vec::new(),
            konfidenz: 900,
            evidence: (0..20)
                .map(|i| (format!("k{}", i), "v".to_string()))
                .collect(),
        });
    }
    assert_eq!(ctx.out.len(), MAX_ISSUES);
    assert_eq!(ctx.out[0].evidence.len(), MAX_EVIDENCE);
}

#[test]
fn abgeschaltete_regel_erzeugt_keinen_befund() {
    let mut ctx = Ctx {
        text: "",
        lex: &EmptyLexikon,
        region: Region::De,
        disabled: SwitchOff::from_u64(1 << 3),
        epoch: 0,
        out: Vec::new(),
    };
    ctx.push(Finding {
        rule: 3,
        start: 0,
        end: 1,
        insertion: u32::MAX,
        related: Vec::new(),
        repl: Vec::new(),
        konfidenz: 900,
        evidence: Vec::new(),
    });
    ctx.push(Finding {
        rule: 4,
        start: 0,
        end: 1,
        insertion: u32::MAX,
        related: Vec::new(),
        repl: Vec::new(),
        konfidenz: 900,
        evidence: Vec::new(),
    });
    assert_eq!(ctx.out.len(), 1);
    let RawFinding { rule, .. } = ctx.out[0].clone();
    assert_eq!(rule, 4);
    assert!(RULES.len() >= super::D1_RULE_COUNT); // Gerüst Stufe 2: Familienbloecke folgen den D1-Regeln
}

#[test]
fn finite_zerlegt_praesens_und_praeteritum() {
    let f = finite("VER:3:SIN:PRÄ").expect("finit");
    assert_eq!((f.person, f.number, f.tense), (b'3', "SIN", "PRÄ"));
    let g = finite("VER:AUX:1:PLU:PRT:SFT").expect("finit");
    assert_eq!((g.person, g.number, g.tense), (b'1', "PLU", "PRT"));
    assert!(finite("VER:INF").is_none());
    assert!(finite("VER:2:SIN:FUT").is_none());
    assert!(finite("VER:4:SIN:PRÄ").is_none());
    assert!(finite("SUB:NOM:SIN:MAS").is_none());
}

#[test]
fn tagpraedikate_entsprechen_den_regeln() {
    assert!(has_kom("KON:UNT:KOM"));
    assert!(has_kom("ADV:KOM:GRU"));
    assert!(!has_kom("VER:KOMMT"));
    assert!(prefixed_nom("ART:DEF:NOM:SIN:MAS", &["ART"]));
    assert!(prefixed_nom("ART:NOM:SIN:MAS", &["ART"]));
    assert!(!prefixed_nom("ART:DEF:GEN:SIN:MAS", &["ART"]));
    assert!(subject_at_tag("ART:NOM:SIN:MAS") && subject_at_tag("PRO:POS:NOM"));
    assert!(!subject_at_tag("PRO:PER:AKK"));
    assert!(any_prefix("SUB:NOM:SIN:MAS", &["SUB:NOM"]));
}

#[test]
fn wortpraedikate_entsprechen_den_regeln() {
    assert!(personal_subject_ci("Sie") && personal_subject_ci("ICH") && personal_subject_ci("ſie"));
    assert!(!personal_subject_ci("Siebe"));
    assert!(subject_pron_ci("man") && !subject_pron_ci("ihr"));
    assert!(jed_kein_manch("keinen") && jed_kein_manch("manche") && !jed_kein_manch("zeinen"));
    assert!(determiner_like("einige") && determiner_like("meiner") && determiner_like("zwölf"));
    assert!(!determiner_like("einig-e"));
    assert!(negation("nie") && negation("weder") && !negation("niemals!"));
    assert!(time_measure("Stunden") && time_measure("Weile") && !time_measure("Stundenplan"));
    assert!(time_word("Uhr") && !time_word("uhren"));
    assert!(number_word("zwanzig") && !number_word("Zwanzig"));
    assert!(measure_noun("Monatn") && measure_noun("Punkte") && !measure_noun("Monaten!"));
}

#[test]
fn unicode_klassen_sind_buchstabengleich() {
    assert!(is_upper('Ä') && is_upper('Z'));
    assert!(!is_upper('ä') && !is_upper('-'));
    assert!(
        !is_upper('\u{2160}'),
        "roemische Ziffer ist kein Grossbuchstabe (\\p{{Lu}})"
    );
    assert!(is_letter('ß') && is_letter('ö'));
    assert!(!is_letter('-') && !is_letter('\u{0308}') && !is_letter('7'));
}

#[test]
fn listen_sind_sortiert_und_frei_von_dubletten() {
    let listen: &[(&str, &[&str])] = &[
        ("INTERROGATIVES", lists::INTERROGATIVES),
        ("REPORTING", lists::REPORTING),
        ("SAFE_SUBJUNCTIONS", lists::SAFE_SUBJUNCTIONS),
        ("LEADING_SUBJUNCTIONS", lists::LEADING_SUBJUNCTIONS),
        (
            "NO_COMMA_BEFORE_SUBJUNCTION",
            lists::NO_COMMA_BEFORE_SUBJUNCTION,
        ),
        ("INFINITIVE_INTRODUCERS", lists::INFINITIVE_INTRODUCERS),
        ("BARE_INFINITIVE_VERBS", lists::BARE_INFINITIVE_VERBS),
        ("TEMPORAL_SUBJUNCTIONS", lists::TEMPORAL_SUBJUNCTIONS),
        ("GUARDED_SUBJUNCTIONS", lists::GUARDED_SUBJUNCTIONS),
        ("INDIRECT_QUESTION_WORDS", lists::INDIRECT_QUESTION_WORDS),
        ("CLAUSE_END_REQUIRED", lists::CLAUSE_END_REQUIRED),
        ("TIME_ADVERBS", lists::TIME_ADVERBS),
        ("REFLEXIVES", lists::REFLEXIVES),
        ("PREP_UM_NOUNS", lists::PREP_UM_NOUNS),
        ("ZU_GOVERNORS", lists::ZU_GOVERNORS),
        ("MAIN_CLAUSE_FOCUS", lists::MAIN_CLAUSE_FOCUS),
        ("COMPLEMENT_FOCUS", lists::COMPLEMENT_FOCUS),
        ("COMPLEMENT_VERBS", lists::COMPLEMENT_VERBS),
        ("COPULAS", lists::COPULAS),
        ("TWO_WORD_INTRODUCERS", lists::TWO_WORD_INTRODUCERS),
    ];
    for (name, liste) in listen {
        assert!(
            liste.windows(2).all(|p| p[0] < p[1]),
            "{} nicht streng aufsteigend",
            name
        );
        assert!(
            lists::has(liste, liste[0]),
            "{}: binaere Suche findet erstes Element nicht",
            name
        );
    }
}

#[test]
fn bogus_schluessel_der_pronomentabelle() {
    assert_eq!(pron_entry("constructor"), Some(PronEntry::Bogus));
    assert_eq!(pron_entry("__proto__"), Some(PronEntry::Bogus));
    assert_eq!(pron_entry("wir"), Some(PronEntry::Spec(b'1', "PLU")));
    assert_eq!(pron_entry("Ihr"), None);
}

#[test]
fn kandidat_struktur_ist_nutzbar() {
    let k = Candidate {
        lemma: Rc::from("Haus"),
        tag: Rc::from("SUB:NOM:SIN:NEU"),
        source: Source::Morphology,
        regions: 0,
        flags: 0,
    };
    assert_eq!(&*k.tag, "SUB:NOM:SIN:NEU");
    assert!(any_prefix(&k.tag, &["SUB:NOM:SIN:"]));
}
