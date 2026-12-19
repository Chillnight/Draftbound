// W7-GrammatikEngine: Familie ORTHO-KONTEXT (Paket GL-3, Glossar-Vollabdeckung), vorbehaltlich C0.
// Regeln OG-DE-ORTHO-0001 bis 0008 (Arbeitsliste GLOSSAR-ABDECKUNG.md, Zeilen mit Paket GL-3):
//   0001 erstes Wort eines selbstständigen Satzes kleingeschrieben (RW2024 § 54 E2)
//   0002 substantivierter Infinitiv nach „beim/zum/vom/im/am …“ oder nach Präposition und Artikel; „Das“ mit Infinitiv als
//        Subjekt vor finitem Verb (RW2024 § 57(2)); „Das“ mit Substantiv, Infinitiv und finitem Verb: Nomen zusammen (§ 37(2))
//   0003 Tageszeit-Substantiv nach „am/vom“ kleingeschrieben; Wochentag als Adverb großgeschrieben (RW2024 § 55(6), § 56)
//   0004 Anredepronomen „sie“/„ihnen“ kleingeschrieben in Frage oder Ausruf mit großgeschriebener Anredeform (RW2024 § 65, § 66)
//   0005 Verbzusatz im Nebensatz bei Endstellung getrennt geschrieben (RW2024 § 34)
//   0006 Verbzusatz vor Infinitiv nach Modalverb getrennt geschrieben (RW2024 § 34); der zu-Infinitiv ist ausgenommen, weil
//        „fing an zu lesen“ und „um zu sehen“ keine sicheren Verbzusatz-Fälle sind
//   0007 Ziffer direkt vor einem Wortteil wie „jährig“ oder „fach“ ohne Bindestrich (RW2024 § 40(3)); Abkürzung in Großbuchstaben
//        mit einem Leerzeichen vor einem Substantiv: „EU Staaten“ wird „EU-Staaten“ (RW2024 § 40(2))
//   0008 „tut mir Leid“: „leid“ als Adjektiv kleingeschrieben (RW2024 § 56)
// Lesen ausschließlich: Segmentation (Tokens, Sätze, Teilsätze, Flags) und Lexicon::analyze über rules::words. Für 0005 und
// 0006 wird die zusammengeschriebene Form nur über Lexicon::analyze geprüft. Keine eigene Tokenisierung, kein Satzschnitt,
// keine Valenz- oder Historikdaten (N-9). Mehrdeutigkeit erzeugt keinen Befund: alle Lesarten des Wortes müssen passen.
// Direkte Rede (IN_SPEECH) bleibt bei 0001, 0002 (Subjektzweig), 0004 ohne Befund. Der Speller wird nicht geändert.
// Schreibung 1996 (Epoche 1) und 1901 (Epoche 2): alle Regeln der Familie schweigen, weil für ältere Normen keine zugelassene
// Quelle vorliegt (Review C0, F2-Nachfrage 2). Regelversion 2 (Epochensperre, Erweiterungen 0002 und 0007).
// Komplexität je Satz: O(T + W · K) mit T Tokens, W Wörtern und K Lesarten je Wort (höchstens 64).
// GL-P2 (Präzision, G24): Sicher (900) sind die Zweige mit eindeutiger Form und Lexik. Hinweise (Kind::Hint, Konfidenz 850)
// sind der Zweig „Das N Infinitiv finites Verb“ (Substantiv oder Infinitiv: Subjekt-Verbindung, § 37 (2)), die Anrede 0004
// (Höflichkeitsform oder dritte Person) und „tut mir Leid“ ohne Subjekt „es“/„das“ (Substantiv oder Adjektiv, RW2024 § 56).
use super::super::sicht::{SatzView, ViewCell};
use super::super::Ctx;
use crate::contract::{
    token_flags, EditSafety, Kind, Lexicon, Region, Replacement, Segmentation, Sentence,
};
use crate::rules::clause::takes_infinitive;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

// GL-P2 (Präzisionsrunde): Tests je Zweig.
#[cfg(test)]
mod glp2_tests;
// GL-7b (Glossarzeilen 03.24, 04.02, 04.16, 04.23, 04.25, 04.29, 04.31): Wortlisten mit Belegen und Regeln OG-DE-ORTHO-0009 bis 0016.
mod gl7b;
mod gl7b_daten;
// B-D1 (Katalog Teil D, Groß- und Kleinschreibung): Regeln OG-DE-ORTHO-0018 bis 0047 (gross_klein.rs).
mod gross_klein;
// F11: OG-DE-ORTHO-0025 at „der einzige, der …“.
mod einzig;
// F5b: the numeral adjectives of § 58 (5), one class for OG-DE-GROSS-0015 and OG-DE-ORTHO-0025; F5c: also read by the
// copula check (quantity predicative of C2, families/copula.rs).
pub(super) mod numeral_adjective;
// J-1 (Gruppe B): Komposita aus der Wortliste (OG-DE-ORTHO-0016, Daten generiert) und doppeltes Wort (OG-DE-ORTHO-0017).
mod komposita;
mod komposita_daten;
mod wiederholung;
// Paket 2a (K9, OG-DE-ORTHO-0048): Verb, Partizip, Adjektiv oder Adverb mitten im Satz großgeschrieben (k9.rs).
mod k9;
// Paket 3a (K16, OG-DE-ORTHO-0049 und OG-DE-ORTHO-0050): Partikel mit Partizip II und „irgend“ (partikel.rs).
mod partikel;
// Paket 7b (K69 und K34, OG-DE-ORTHO-0051 und OG-DE-ORTHO-0052): -weise getrennt und Lexikonkomposita getrennt (paket7b.rs).
mod paket7b;
// Paket 18 Teil B (OG-DE-ORTHO-0053, 0054, OG-DE-GROSS-0001, 0002): feste Fügungen, Verbzusatz + zu + Infinitiv, Superlativ, Textanfang (p18b.rs).
mod p18b;
// Paket 19 Teil B (OG-DE-ORTHO-0055 bis 0057, OG-DE-GROSS-0003/0004): derselbe, Wochentag + Tageszeit, Ortsadjektiv, Bindestrich, Partikel (p19b.rs).
mod p19b;
// P13 SUBST (RK24-P4-P13-LEITFADEN, Abschnitt P13): Substantivierung mit eindeutigem Signal (OG-DE-ORTHO-0060, OG-DE-GROSS-0010 bis 0015; p13subst.rs).
mod p13subst;
// RK24-P5-P11 GROSS-NAMEN (OG-DE-GROSS-0020 bis 0023; p11gross.rs).
mod p11gross;
// P12 WORTBILDUNG (RK24-P7-P12-LEITFADEN, Abschnitt P12): Ziffer-mal, Einzelbuchstabe, Eigennamen, Durchkopplung, feste Adverbien, Verbpaare (OG-DE-ORTHO-0080 bis 0085; p12wort.rs).
mod p12wort;
// P9 WORT-LISTEN (RK24-P9-Leitfaden, Abschnitt P9): Adjektiv auf -isch/-sch aus einem Personennamen (OG-DE-ORTHO-0090, p9.rs).
mod p9;
// RK24-P17 SATZBAU (OG-DE-STELLUNG-0020/-0021, OG-DE-VERB-0070 bis -0074, OG-DE-KASUS-0060; p17satz.rs).
mod p17satz;
// RK24-REST (OG-DE-KONGRUENZ-0061, OG-DE-ORTHO-0091, -0092, OG-DE-KOMMA-0096, OG-DE-VERB-0075; rest.rs).
mod rest;
// Package NAMES (OG-DE-GROSS-0023 v2, OG-DE-GROSS-0024; names.rs, data names_data.rs).
mod names;
mod names_data;
/// Starke Altschreibung-Evidenz auf Dokumentebene (RK24-P13R), für andere Familien.
pub(crate) fn altschreibung_stark(text: &str) -> bool {
    p13subst::altschreibung_stark(text)
}

/// Regel-IDs der Familie (Reihenfolge wie in der Regeltabelle).
pub const REGEL_0001: &str = "OG-DE-ORTHO-0001";
pub const REGEL_0002: &str = "OG-DE-ORTHO-0002";
pub const REGEL_0003: &str = "OG-DE-ORTHO-0003";
pub const REGEL_0004: &str = "OG-DE-ORTHO-0004";
pub const REGEL_0005: &str = "OG-DE-ORTHO-0005";
pub const REGEL_0006: &str = "OG-DE-ORTHO-0006";
pub const REGEL_0007: &str = "OG-DE-ORTHO-0007";
pub const REGEL_0008: &str = "OG-DE-ORTHO-0008";

/// Konfidenz der sicheren Zweige (GL-P2): certain (900). Die Zweige sind über Form und Lexik eindeutig.
const KONF_ORTHO: u16 = 900;
/// Hinweis-Konfidenz (GL-P2): Zweige mit Erkennungs- oder Bedeutungsunsicherheit; Befundart Hinweis, nie als Fehler.
const KONF_HINWEIS_ORTHO: u16 = 850;
/// Konfidenz wahrscheinlicher Fehler (800, Art E?, G34) für die unsicheren Zweige von K16 (Paket 3a).
const KONF_WAHRSCHEINLICH_3A: u16 = 800;
/// Befund mit Befundart (Fehler oder Hinweis), wie die übrigen Familien (GL-P2).
type Fund = (Finding, Kind);

/// Verschmolzene Artikel-Präposition-Formen, die vor einem Infinitiv ein Nomen bilden.
const VERSCHMOLZEN: &[&str] = &[
    "beim", "zum", "vom", "im", "am", "ans", "aufs", "ins", "fürs", "übers",
];
/// Präpositionen, nach denen „dem/das/des“ + Infinitiv ein Nomen bilden. Bewusst eng: „mit/von/in dem“ lassen auch
/// adjektivische oder verbale Lesarten zu.
// B-D1 (RK-D-047): „über/für/ohne/durch/gegen/unter + das/dem + Infinitiv“ bildet ein Nomen (über das Kochen).
const PRAEP_VOR_ARTIKEL: &[&str] = &[
    "nach", "vor", "bei", "trotz", "wegen", "über", "für", "ohne", "durch", "gegen", "unter",
];
/// Artikelformen (ohne „den“, das oft Pronomen ist).
const ARTIKEL: &[&str] = &["das", "dem", "des"];
/// Tageszeit-Substantive, die nach „am/vom“ großgeschrieben werden.
const TAGESZEIT_NOMEN: &[&str] = &[
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
    "sonnabend",
    "sonntag",
    "morgen",
    "vormittag",
    "mittag",
    "nachmittag",
    "abend",
    "mitternacht",
];
/// Wochentage als Adverb im Genitiv (großgeschrieben mitten im Satz falsch).
const WOCHENTAG_ADVERB: &[&str] = &[
    "Montags",
    "Dienstags",
    "Mittwochs",
    "Donnerstags",
    "Freitags",
    "Samstags",
    "Sonnabends",
    "Sonntags",
];
/// Großgeschriebene Anredeformen (Ihr, Ihnen …), deren Vorkommen mitten im Satz die Anrede anzeigt.
const ANREDE_FORMEN: &[&str] = &["Ihr", "Ihre", "Ihren", "Ihrem", "Ihrer", "Ihres", "Ihnen"];
/// Verbzusätze (trennbare Partikeln), die mit einem folgenden Verb zusammengeschrieben werden.
const VERBZUSATZ: &[&str] = &[
    "an", "auf", "aus", "bei", "ein", "fest", "fort", "her", "hin", "los", "mit", "nach", "vor",
    "weg", "weiter", "zu", "zurück", "zusammen", "dar", "frei", "hoch", "nieder", "ab", "um",
    "vorbei", "wieder", "durch", "statt", "heim",
];
/// Modalverb-Lemmata, nach denen ein Infinitiv ohne „zu“ steht.
const MODAL_LEMMA: &[&str] = &["wollen", "können", "müssen", "sollen", "dürfen", "mögen"];
/// Stämme für Ziffer-Zusammensetzungen (ohne Bindestrich falsch), mit erlaubten Endungen unten.
const ZIFFERN_STAMM: &[&str] = &[
    "jährig",
    "fach",
    "teilig",
    "prozentig",
    "stellig",
    "malig",
    "stündig",
    "tägig",
    "köpfig",
    "seitig",
    "stufig",
    "monatig",
    "wöchig",
];
/// Dativpronomen vor „Leid“ in „es tut mir leid“.
const DATIV_PRONOMEN: &[&str] = &["mir", "dir", "ihm", "ihr", "uns", "euch", "ihnen", "Ihnen"];

/// Wort des Satzes mit Token-Flags: Verweis auf die gemeinsame Wortsicht des Satzes (OPT-1: keine zweite Analyse je Wort).
struct Wort<'s, 't> {
    wd: &'s Wd<'t>,
    flags: u16,
}

/// Satzsicht: Wörter in Reihenfolge und Teilsatzbereiche (Start inklusiv, Ende exklusiv).
struct Sicht<'s, 't> {
    worte: Vec<Wort<'s, 't>>,
    parts: Vec<(usize, usize)>,
}

impl<'s, 't> Sicht<'s, 't> {
    /// Baut die Sicht aus der gemeinsamen Wortsicht des Satzes (SatzSicht::bauen über dieselben Teilsätze): gleiche Wörter in
    /// gleicher Reihenfolge, gleiche Teilsatzbereiche und gleiche Abbruchbedingungen; die Token-Flags kommen aus dem Token.
    /// OPT-1: ohne erneute Analyse der Wörter. None bei ungültigem Satz-Tokenbereich oder ungültigem Token.
    fn from_cell(
        seg: &Segmentation,
        satz: &Sentence,
        base: &'s SatzView<'t>,
    ) -> Option<Sicht<'s, 't>> {
        seg.tokens
            .get(satz.tok_start as usize..satz.tok_end as usize)?;
        let mut worte: Vec<Wort<'s, 't>> = Vec::with_capacity(base.worte.len());
        for (wd, &ti) in base.worte.iter().zip(base.tok.iter()) {
            let t = seg.tokens.get(ti as usize)?;
            worte.push(Wort { wd, flags: t.flags });
        }
        let teile = base.parts.iter().map(|t| (t.start, t.end)).collect();
        Some(Sicht {
            worte,
            parts: teile,
        })
    }
}

/// Prüft einen Satz mit den Regeln der Familie ORTHO-KONTEXT. `teil_idx`: Teilsätze des Satzes in seg.clauses.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    // Schreibung 1996 und 1901: nur der Satzanfang (R1, Nachrunde: 1996 wie modern, 1901 nur der Satzpunkt). Alle übrigen
    // Regeln der Familie schweigen dort (siehe Kopf der Datei).
    if !crate::rules::epoche_modern(ctx) {
        if ctx.epoch == crate::rules::EPOCHE_1996 || ctx.epoch == crate::rules::EPOCHE_1901 {
            let Some(basis) = cell.fetch(ctx, seg, part_idx) else {
                return;
            };
            let Some(sicht) = Sicht::from_cell(seg, satz, basis) else {
                return;
            };
            let mut findings: Vec<Fund> = Vec::new();
            satzanfang(
                ctx.text,
                &sicht,
                ctx.lex,
                ctx.region,
                ctx.epoch,
                &mut findings,
            );
            for (b, kind) in findings {
                ctx.push_with_kind(b, kind);
            }
        }
        return;
    }
    // J-1 (Gruppe B): getrennte Komposita aus der Wortliste (OG-DE-ORTHO-0016) und doppeltes Wort (OG-DE-ORTHO-0017); eigene Module.
    komposita::check(ctx, seg, satz);
    // F14-K: the shared view is fetched before the doubled word (it is built once per sentence), so that the doubled word can read the
    // clause before it (OG-DE-ORTHO-0017 version 3).
    let basis = cell.fetch(ctx, seg, part_idx);
    wiederholung::check(ctx, seg, satz, basis);
    let Some(basis) = basis else {
        return;
    };
    let Some(sicht) = Sicht::from_cell(seg, satz, basis) else {
        return;
    };
    if sicht.worte.is_empty() {
        return;
    }
    let mut befunde: Vec<Fund> = Vec::new();
    satzanfang(
        ctx.text,
        &sicht,
        ctx.lex,
        ctx.region,
        ctx.epoch,
        &mut befunde,
    );
    nominal_infinitiv(ctx.text, &sicht, &mut befunde);
    tageszeit(&sicht, &mut befunde);
    anrede(ctx.text, satz, &sicht, &mut befunde);
    verbzusatz_nebensatz(ctx.lex, ctx.region, &sicht, &mut befunde);
    verbzusatz_infinitiv(ctx.lex, ctx.region, &sicht, &mut befunde);
    partikel::check_partizip(ctx.text, ctx.lex, ctx.region, &sicht, &mut befunde);
    partikel::pruefe_irgend(ctx.text, &sicht, &mut befunde);
    ziffern_bindestrich(ctx.text, ctx.lex, ctx.region, &sicht, &mut befunde);
    tut_mir_leid(&sicht, &mut befunde);
    gl7b::pruefe(ctx.text, satz, &sicht, &mut befunde);
    gross_klein::pruefe(ctx.text, &sicht, ctx.lex, ctx.region, &mut befunde);
    einzig::check(ctx, seg, satz, &sicht, &mut befunde);
    k9::pruefe(ctx.text, &sicht, ctx.lex, ctx.region, &mut befunde);
    paket7b::check_way(ctx.text, &sicht, &mut befunde);
    paket7b::check_kompositum(ctx.text, ctx.lex, ctx.region, &sicht, &mut befunde);
    p18b::check(ctx.text, ctx.lex, ctx.region, satz, &sicht, &mut befunde);
    p19b::check(ctx.text, ctx.lex, ctx.region, &sicht, &mut befunde);
    p13subst::pruefe(ctx.text, &sicht, ctx.lex, ctx.region, &mut befunde);
    p11gross::check(ctx.text, &sicht, &mut befunde);
    p12wort::check(ctx.text, &sicht, &mut befunde);
    p9::pruefe(ctx.text, &sicht, &mut befunde);
    p17satz::check(ctx.text, &sicht, ctx.lex, ctx.region, &mut befunde);
    rest::check(ctx.text, &sicht, ctx.lex, ctx.region, &mut befunde);
    names::check(ctx.text, &sicht, &mut befunde);
    // RK24-REST: KASUS-0061 (schwaches Maskulinum) meldet nicht, wo eine ältere Regel (KONGRUENZ-0005) dieselbe Stelle schon meldet.
    let kasus61 = crate::rules::rule_index("OG-DE-KASUS-0061");
    for (b, art) in befunde {
        if Some(b.rule) == kasus61 && ctx.out.iter().any(|f| f.start < b.end && b.start < f.end) {
            continue;
        }
        ctx.push_with_kind(b, art);
    }
}

/// Großschreibung des ersten Zeichens (Unicode-fähig).
fn gross(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// Kleinschreibung des ersten Zeichens (Unicode-fähig).
fn klein(s: &str) -> String {
    let mut c = s.chars();
    match c.next() {
        Some(f) => f.to_lowercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// Erstes Zeichen ist Kleinbuchstabe.
fn starts_klein(s: &str) -> bool {
    s.chars().next().is_some_and(|c| c.is_lowercase())
}

/// Alle Lesarten des Wortes erfüllen das Prädikat; ohne Lesart: falsch.
fn alle_lesarten(w: &Wd, f: impl Fn(&str) -> bool) -> bool {
    !w.an.is_empty() && w.an.iter().all(|a| f(&a.tag))
}

/// Mindestens eine Lesart erfüllt das Prädikat.
fn eine_lesart(w: &Wd, f: impl Fn(&str) -> bool) -> bool {
    w.an.iter().any(|a| f(&a.tag))
}

/// Sicherer Befund mit einem Ersatz und Merkmalen (GL-P2: Befundart Fehler, Konfidenz KONF_ORTHO).
fn befund(
    regel: u16,
    start: u32,
    end: u32,
    replacement: &str,
    safety: EditSafety,
    evidence: Vec<(String, String)>,
) -> Fund {
    let b = Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: replacement.to_string(),
            safety,
        }],
        konfidenz: KONF_ORTHO,
        evidence,
    };
    (b, Kind::Error)
}

/// Hinweis mit einem Ersatz (GL-P2): Befundart Hinweis, Konfidenz KONF_HINWEIS_ORTHO; das Merkmal „bedeutung“ trägt die Erklärung.
fn hinweis(
    regel: u16,
    start: u32,
    end: u32,
    ersatz: &str,
    safety: EditSafety,
    mut evidence: Vec<(String, String)>,
) -> Fund {
    evidence.push(ev("bedeutung", "offen"));
    let b = Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: ersatz.to_string(),
            safety,
        }],
        konfidenz: KONF_HINWEIS_ORTHO,
        evidence,
    };
    (b, Kind::Hint)
}

/// Zusammengeschriebene Form ist im Lexikon als Verbform mit passendem Lemma belegt (Lemma = Verbzusatz + Grundlemma).
fn together_attested(
    lex: &dyn Lexicon,
    region: Region,
    form: &str,
    verb: &Wd,
    verbzusatz: &str,
    art: impl Fn(&str) -> bool,
) -> bool {
    let wa = lex.analyze(form, false, region);
    verb.an.iter().any(|v| {
        let gesucht = format!("{}{}", verbzusatz, v.lemma);
        wa.candidates
            .iter()
            .any(|c| art(&c.tag) && *c.lemma == *gesucht)
    })
}

/// Regel 0001: das erste Wort eines Satzes ist kleingeschrieben. P1 (R1, Leitfaden Paket 1 §2, Nachrunde): Satzgrenzen sind das Ende
/// eines Satzes mit „.“ (auch mit schließendem Anführungszeichen oder Klammer dazwischen), das Satzende mit „!“ oder „?“ ohne
/// schließendes Anführungszeichen, der Absatzanfang nach einem solchen Satzende und der Redeanfang nach einem Doppelpunkt, wenn
/// die Anführung ein ganzer Satz ist (sie endet mit . ! ? …). Nach „…!“ oder „…?“ mit schließendem Anführungszeichen folgt ein
/// Begleitsatz oder eine Fortsetzung: dort kein Befund (ein fehlendes Komma meldet KOMMA). Epochen: Schreibung 1996 wie modern;
/// Schreibung 1901 meldet nur den Satzpunkt (Kleinschreibung nach Ausruf und Frage war dort üblich).
fn satzanfang(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    epoch: u8,
    out: &mut Vec<Fund>,
) {
    let Some(r) = rule_index(REGEL_0001) else {
        return;
    };
    for (f, w) in s.worte.iter().enumerate() {
        let grenze = if f == 0 {
            sentence_boundary_before(text, w, lex, region)
        } else {
            None
        };
        let art = match grenze {
            Some(Grenze::Punkt) => "satzanfang",
            Some(Grenze::Ausruf) if epoch != crate::rules::EPOCHE_1901 => "satzanfang",
            Some(Grenze::Ausruf) => continue,
            Some(Grenze::Unbekannt) if epoch != crate::rules::EPOCHE_1901 => "satzanfang_unbekannt",
            Some(Grenze::Unbekannt) => continue,
            None => {
                if epoch != crate::rules::EPOCHE_1901
                    && redeanfang_nach_doppelpunkt(text, w.wd.start)
                {
                    "redeanfang"
                } else {
                    continue;
                }
            }
        };
        if !satzanfang_word(w) {
            continue;
        }
        // GENRE: chat style and consistent lower case writing inside a quotation are stylistic devices.
        if lowercase_style(text, w) {
            continue;
        }
        let t = w.wd.text;
        let gross_t = gross(t);
        let struktur = if art == "satzanfang_unbekannt" {
            "satzanfang"
        } else {
            art
        };
        let features = vec![
            ev("anchor", t),
            ev("expected", &gross_t),
            ev("structure", struktur),
        ];
        if art == "satzanfang_unbekannt" {
            out.push(likely_k10(
                r,
                w.wd.start,
                w.wd.end,
                &gross_t,
                EditSafety::SingleToken,
                features,
            ));
        } else {
            out.push(befund(
                r,
                w.wd.start,
                w.wd.end,
                &gross_t,
                EditSafety::SingleToken,
                features,
            ));
        }
    }
}

// GENRE (chat style): a lower case sentence start is a stylistic device, not an error, in chat and SMS lines. Three triggers, all per line
// (line = paragraph, bounded by line breaks): (a) the line is a chat line, as handed over by the caller (rules/chat.rs; the JavaScript speller decides), (b) the word itself is a chat
// abbreviation or a laughing word (lol, ok, haha ...), (c) the word stands in a quotation („...“ or »...«) in which all sentence starts (at least
// two) are lower case: consistent lower case writing. A single lower case sentence start in otherwise normal writing stays a finding.
const CHAT_WORDS: &[&str] = &[
    "lol", "omg", "hdl", "lg", "vg", "mfg", "ok", "haha", "hehe", "hihi", "btw", "rofl", "wtf",
    "thx", "bb",
];
/// Byte bounds (start inclusive, end exclusive) of the line that contains `pos`.
fn line_bounds(text: &str, pos: usize) -> Option<(usize, usize)> {
    let before = text.get(..pos)?;
    let start = before.rfind('\n').map_or(0, |i| i + 1);
    let after = text.get(pos..)?;
    let end = after.find('\n').map_or(text.len(), |i| pos + i);
    Some((start, end))
}

/// Quotation („...“ or »...«) around the position inside the line: (start after the opener, end before the closer).
fn quote_around(line: &str, pos_in_line: usize) -> Option<(usize, usize)> {
    let before = line.get(..pos_in_line)?;
    let (open, closer) = [('„', '“'), ('»', '«')]
        .iter()
        .filter_map(|&(opener, closer)| before.rfind(opener).map(|i| (i, closer)))
        .max_by_key(|&(i, _)| i)?;
    let opener_len = before[open..].chars().next()?.len_utf8();
    if before[open + opener_len..].contains([closer, '”']) {
        return None;
    }
    let rest = line.get(pos_in_line..)?;
    let end = rest
        .find([closer, '”'])
        .map_or(line.len(), |i| pos_in_line + i);
    Some((open + opener_len, end))
}

/// All sentence starts of the quotation are lower case, and there are at least two of them. Ellipsis dots are no sentence boundary:
/// a continuation after a dash or ellipsis in lower case is normal prose, not chat style.
fn all_lowercase_quote(quote: &str) -> bool {
    let mut starts = 0usize;
    let mut fresh = true;
    for c in quote.chars() {
        if fresh && c.is_alphabetic() {
            if c.is_uppercase() {
                return false;
            }
            starts += 1;
            fresh = false;
        } else if matches!(c, '.' | '!' | '?') {
            fresh = true;
        }
    }
    starts >= 2
}

/// GENRE: lower case at the start of the word is a stylistic device here (see above). Shared by ORTHO-0001 and GROSS-0005.
/// `pos` is the byte offset of the word in the text.
pub(crate) fn lowercase_style_text(text: &str, pos: usize, word: &str) -> bool {
    let Some((line_start, line_end)) = line_bounds(text, pos) else {
        return false;
    };
    let Some(line) = text.get(line_start..line_end) else {
        return false;
    };
    if crate::rules::chat::contains(pos) || CHAT_WORDS.contains(&word.to_lowercase().as_str()) {
        return true;
    }
    match quote_around(line, pos - line_start) {
        Some((from, to)) => line.get(from..to).is_some_and(all_lowercase_quote),
        None => utterance_around(line, pos - line_start)
            .is_some_and(|utterance| all_lowercase_quote(utterance) && has_chat_feature(utterance)),
    }
}

/// The unquoted utterance around the position inside the line: from the start of the line or the last colon before the position up to the end of
/// the line. Consistent lower case writing of such a run is a style device only together with an independent chat feature (`has_chat_feature`):
/// narrative prose with two forgotten capital letters stays a finding.
fn utterance_around(line: &str, pos_in_line: usize) -> Option<&str> {
    let before = line.get(..pos_in_line)?;
    let from = before.rfind(": ").map_or(0, |i| i + ": ".len());
    line.get(from..)
}

const EMOTICONS: &[&str] = &[
    ":)", ":(", ":D", ":P", ":-)", ":-(", ";)", ";-)", "xD", "XD", "<3",
];

/// Chat evidence in the utterance that is independent of the lower case itself: a chat abbreviation or laughing word (CHAT_WORDS), an emoticon or emoji,
/// or doubled "!!" / "??". Without such a feature consistent lower case writing may just be a forgotten capital letter.
fn has_chat_feature(utterance: &str) -> bool {
    utterance
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| !word.is_empty() && CHAT_WORDS.contains(&word.to_lowercase().as_str()))
        || EMOTICONS
            .iter()
            .any(|emoticon| utterance.contains(emoticon))
        || utterance.chars().any(|c| {
            ('\u{1F300}'..='\u{1FAFF}').contains(&c) || ('\u{2600}'..='\u{27BF}').contains(&c)
        })
        || utterance.contains("!!")
        || utterance.contains("??")
}

fn lowercase_style(text: &str, w: &Wort) -> bool {
    lowercase_style_text(text, w.wd.start as usize, w.wd.text)
}

/// Art der Satzgrenze vor dem Wort: nach „.“ (Punkt) oder nach „!“ bzw. „?“ (Ausruf) ohne schließendes Anführungszeichen.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Grenze {
    Punkt,
    Ausruf,
    /// Wort vor dem Punkt ist unbekannt oder nur ein Eigenname: Satzende wahrscheinlich (E?, P2a).
    Unbekannt,
}

/// Konfidenz eines wahrscheinlichen Fehlers (G34, 800 bis 899; Art E? in P2a, K10).
const KONF_WAHRSCHEINLICH_K10: u16 = 850;

/// Wahrscheinlicher Fehler (G34, Art E?, Konfidenz 850) für den Satzanfang nach einem unbekannten Wort oder Eigennamen (P2a, K10).
fn likely_k10(
    regel: u16,
    start: u32,
    end: u32,
    ersatz: &str,
    safety: EditSafety,
    evidence: Vec<(String, String)>,
) -> Fund {
    let b = Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: ersatz.to_string(),
            safety,
        }],
        konfidenz: KONF_WAHRSCHEINLICH_K10,
        evidence,
    };
    (b, Kind::Error)
}

/// Öffnendes Anführungszeichen? „, ‚ und ‹ öffnen immer. », « und das gerade Zeichen öffnen nur am Wortanfang (nach
/// Leerraum, am Textanfang oder nach einem Doppelpunkt), sonst schließen sie. `vor`: das Zeichen vor dem Anführungszeichen.
fn r1_oeffnet(c: char, vor: Option<char>) -> bool {
    match c {
        '„' | '‚' | '‹' => true,
        '»' | '«' | '"' => vor.is_none_or(|p| p.is_whitespace() || p == ':' || p == '('),
        _ => false,
    }
}

/// Schließende Anführungszeichen und Klammern, die zwischen Satzschlusszeichen und Satzanfang stehen dürfen.
fn r1_closing(c: char) -> bool {
    matches!(
        c,
        '“' | '”' | '"' | '»' | '«' | '‘' | '’' | '›' | '‹' | ')' | ']'
    )
}

/// Schließende Anführungszeichen (ohne Klammern): nach ihnen beginnt bei Redeende ein Begleitsatz.
fn r1_quotation_closing(c: char) -> bool {
    matches!(c, '“' | '”' | '"' | '»' | '«' | '‘' | '’' | '›' | '‹')
}

/// Schließende Zeichen zu einem öffnenden Anführungszeichen (leer, wenn das Zeichen nicht öffnet).
fn r1_closer(opening: char) -> &'static [char] {
    match opening {
        '„' => &['“', '”'],
        '»' => &['«'],
        '«' => &['»'],
        '‚' => &['‘', '’'],
        '‹' => &['›'],
        '"' => &['"'],
        _ => &[],
    }
}

/// Abkürzungen (kleingeschrieben), nach denen ein Punkt keinen Satz beendet. Grundlage: Abkürzungsliste des Segmentierers
/// (segment/lists.rs) und übliche Abkürzungen des Deutschen; Erweiterungen sind im Bericht als Liste genannt.
const ABKUERZUNG_R1: &[&str] = &[
    "z", "b", "u", "a", "d", "h", "bzw", "ca", "etc", "usw", "dr", "prof", "nr", "str", "vgl",
    "ggf", "evtl", "inkl", "bspw", "sog", "o", "ä", "s", "f", "ff", "hr", "fr", "st", "jh", "mio",
    "mrd", "abs", "art", "kap", "hl", "bd", "abb", "anm", "hrsg", "std", "min", "sek", "bzgl",
    "dt", "engl", "frz", "geb", "gest", "vs", "tel", "pkt", "abt", "ebd", "jan", "feb", "mär",
    "apr", "jun", "jul", "aug", "sept", "okt", "nov", "dez", "med", "phil", "jur", "ing", "dipl",
    "techn", "rer", "nat", "hist", "theol", "kfm", "kath", "evang", "mag", "hrn", "frl", "mlle",
    "mme", "dgl", "gem", "ges", "kl", "gr", "bhf", "hbf", "ztg", "pf", "sen", "jr", "sr", "tsd",
    "eur", "kfz", "bsp", "fam", "lt", "rd", "ev", "ggü", "mtl", "ludw", "joh", "wilh", "friedr",
    "chr", "gottl", "preuß", "österr", "bayr", "sächs", "württ", "franz", "engl", "ital", "span",
    "russ", "geogr", "naturw", "philos", "mus", "wiss", "univ", "germ", "reb", "gest", "lib",
    "rer", "resp", "meteorol", "univers", "sub", "rerum", "ebd", "ib", "ibid", "lat", "griech",
    "alex",
];

/// Wort, das als erstes Wort eines Satzes oder nach Redeanfang groß sein muss. Nur einfache Buchstabenfolgen mit
/// kleinem Anfangsbuchstaben; deklarierte Wörter, Abkürzungs- und Elisionstoken sowie reine Eigennamenlesarten sind ausgenommen.
fn satzanfang_word(w: &Wort) -> bool {
    let t = w.wd.text;
    if w.flags & (token_flags::ABBREVIATION | token_flags::ELIDED) != 0
        || w.wd.number
        || w.wd.declared
        || w.wd.truncated
        || ABKUERZUNG_R1.contains(&w.wd.text.to_lowercase().as_str())
    {
        return false;
    }
    if !starts_klein(t)
        || t == "daß"
        || t.chars().count() < 2
        || !t.chars().all(|c| c.is_alphabetic())
        || !t.chars().skip(1).all(|c| c.is_lowercase())
    {
        return false;
    }
    w.wd.an.is_empty() || w.wd.an.iter().any(|a| !a.tag.starts_with("EIG"))
}

/// Liegt vor dem Wort eine Satzgrenze? Ein Satzschlusszeichen „!“/„?“ ohne schließendes Anführungszeichen (Ausruf) oder ein
/// Satzpunkt (mit schließenden Anführungszeichen und Klammern dazwischen). Am Textanfang, nach einem Absatz ohne Satzschluss
/// (Überschrift, Anrede mit Komma), bei Auslassungspunkten, Zahlen und Abkürzungen vor dem Punkt gibt es keine Satzgrenze.
/// Nach einem schließenden Anführungszeichen mit finitem Verb des Sagens (Begleitsatz) gibt es ebenfalls keine Satzgrenze.
fn sentence_boundary_before(
    text: &str,
    w: &Wort,
    lex: &dyn Lexicon,
    region: Region,
) -> Option<Grenze> {
    let mut without = text
        .get(..w.wd.start as usize)
        .unwrap_or("")
        .trim_end_matches(char::is_whitespace);
    // Öffnende Anführungszeichen unmittelbar vor dem Wort gehören nicht zur Satzgrenze (Redeanfang, siehe unten).
    let mut opener_removed = 0usize;
    while let Some(c) = without.chars().next_back() {
        let vor = without[..without.len() - c.len_utf8()].chars().next_back();
        if !r1_oeffnet(c, vor) {
            break;
        }
        without = without[..without.len() - c.len_utf8()].trim_end_matches(char::is_whitespace);
        opener_removed += 1;
    }
    let rest = without;
    // Am Textanfang ist keine Satzgrenze: Ein Textausschnitt kann mitten im Satz beginnen (Fragmente, Korpussätze).
    // Paket 14 (K73, Redeanfang am Fensteranfang): steht vor dem Wort nur ein öffnendes Anführungszeichen, beginnt dort eine Rede;
    // ihr erstes Wort ist ein Satzanfang (DIREKTE-REDE-LEITFADEN §2, RK-D-006). Ohne jedes Zeichen davor bleibt es beim Textanfang.
    if rest.is_empty() {
        let vor_oeffnung = text.get(..w.wd.start as usize).unwrap_or("").trim();
        return if vor_oeffnung.is_empty() {
            None
        } else {
            Some(Grenze::Punkt)
        };
    }
    // Schließende Anführungszeichen und Klammern hinter dem Satzschlusszeichen.
    let e = rest.trim_end_matches(r1_closing);
    let quotation_closed = rest[e.len()..].chars().any(r1_quotation_closing);
    let begleitsatz = quotation_closed && w.wd.an.iter().any(|a| tags::finite(&a.tag).is_some());
    match e.chars().next_back() {
        Some('!') | Some('?') => {
            if quotation_closed {
                // RK24 P1 (ORTH-D-001, Version 6): Eine neue Äußerung, die unmittelbar mit einem öffnenden Anführungszeichen hinter dem
                // geschlossenen Zitat beginnt („Ich war nicht dort!“ „doch, Sie waren dort“), ist ein Satzanfang; ohne öffnendes
                // Zeichen folgt ein Begleitsatz oder eine Fortsetzung.
                if opener_removed > 0 {
                    Some(Grenze::Ausruf)
                } else {
                    None
                }
            } else {
                Some(Grenze::Ausruf)
            }
        }
        Some('.') => {
            if begleitsatz {
                return None;
            }
            let vor = &e[..e.len() - 1];
            // Auslassungspunkte („...“) sind kein Satzende; ebenso Zahl- und Ordinalpunkte.
            if vor.ends_with('.') || vor.ends_with(|c: char| c.is_ascii_digit()) {
                return None;
            }
            let wort: String = vor
                .chars()
                .rev()
                .take_while(|c| c.is_alphabetic())
                .collect::<Vec<char>>()
                .into_iter()
                .rev()
                .collect();
            if wort.is_empty() {
                return Some(Grenze::Punkt);
            }
            // F4 (version 9): a noun of the abbreviation list written with a capital („Art“, „Kap“, „Sog“; segment/lists.rs,
            // NOUN_HOMOGRAPHS) is the noun where the segmentation ended the sentence at its stop; the word behind it then starts a
            // sentence, and the stop is a sentence end as behind any word („Er spürte den Sog. dann ließ er los.“).
            if crate::segment::noun_homograph(&wort) && w.flags & token_flags::SENTENCE_INITIAL != 0
            {
                return Some(Grenze::Punkt);
            }
            // Einzelbuchstabe (Initiale), römische Ziffer und Abkürzung sind kein Satzende; also a word that the caller has proven to be an
            // abbreviation (set_abbreviation_spans).
            if wort.chars().count() == 1
                || wort.chars().all(|c| "IVXLCDM".contains(c))
                || ABKUERZUNG_R1.contains(&wort.to_lowercase().as_str())
                || crate::rules::abbreviation::contains(vor.len() - wort.len())
            {
                return None;
            }
            // P2a (K10): Ein Wort vor dem Punkt ist Satzende, wenn die Lexik es als Nicht-Eigenname kennt oder wenn es mindestens
            // drei Buchstaben hat und keine Versalien ist. Unbekannte Wörter und Eigennamen (Figurennamen, Komposita wie „Hartkäse“
            // oder „Mondlicht“) beenden den Satz also ebenfalls. Abkürzungen stehen oben in der Liste, Versalien (USA) bleiben aus.
            let gross = lex.analyze(&wort, false, region);
            let lower = if gross.candidates.is_empty() {
                Some(lex.analyze(&wort.to_lowercase(), false, region))
            } else {
                None
            };
            let known = if gross.candidates.iter().any(|k| !k.tag.starts_with("EIG")) {
                true
            } else if !gross.candidates.is_empty() {
                false
            } else {
                lower
                    .as_ref()
                    .is_some_and(|k| k.candidates.iter().any(|c| !c.tag.starts_with("EIG")))
            };
            let versalien = wort.chars().all(|c| c.is_uppercase());
            // Unknown to the lexicon in both cases (neither as a name nor in lower case) and shaped like an abbreviation.
            let unknown = lower.as_ref().is_some_and(|k| k.candidates.is_empty());
            let result = if versalien || (unknown && abbreviation_shape(&wort)) {
                None
            } else if known {
                Some(Grenze::Punkt)
            } else if wort.chars().count() >= 3
                && (wort.chars().next().is_some_and(|c| c.is_uppercase())
                    || wort.chars().count() >= 8)
            {
                Some(Grenze::Unbekannt)
            } else {
                None
            };
            // RK24 P1 (ORTH-X-003, Version 6): Das Pronomen der ersten Person „ich“ beginnt einen Satz; hinter einer Abkürzung steht es nie
            // (Abkürzungen und Initialen sind oben ausgeschlossen). Nach jedem anderen Wort mit Punkt ist das Satzende wahrscheinlich
            // („Ok. ich komme gleich“).
            if result.is_none() && w.wd.text == "ich" {
                Some(Grenze::Unbekannt)
            } else {
                result
            }
        }
        _ => None,
    }
}

/// A word that the lexicon does not know at all and that ends in a consonant is shaped like an abbreviation (Hptm, Kdt, Uffz, Oberstlt) when it has
/// no vowel, or a short word with an unpronounceable consonant cluster of four at its end. Followed by a full stop it does not end a sentence.
/// Names and compounds that the lexicon lacks (Mirel, Orvel, words ending in -cht or -rst) stay sentence ends; abbreviations with vowels (Insp, Vors)
/// need dictionary evidence from the caller.
fn abbreviation_shape(word: &str) -> bool {
    const VOWELS: &str = "aeiouäöüyAEIOUÄÖÜY";
    let letters: Vec<char> = word.chars().collect();
    let Some(&last) = letters.last() else {
        return false;
    };
    if !last.is_alphabetic() || VOWELS.contains(last) {
        return false;
    }
    let cluster = letters
        .iter()
        .rev()
        .take_while(|c| c.is_alphabetic() && !VOWELS.contains(**c))
        .count();
    !letters.iter().any(|c| VOWELS.contains(*c)) || (letters.len() <= 8 && cluster >= 4)
}

/// Redeanfang: das Wort steht unmittelbar nach einem öffnenden Anführungszeichen, das auf einen Doppelpunkt folgt
/// (`Er rief: „komm!“`). Nur wenn die Anführung ein ganzer Satz ist (der Inhalt bis zum schließenden Anführungszeichen endet mit
/// . ! ? …), gilt das Wort als Satzanfang; zitierte Satzteile (`sagte: „so was schaffe bloß Konfusion“`) bleiben klein.
fn redeanfang_nach_doppelpunkt(text: &str, start: u32) -> bool {
    let davor = text
        .get(..start as usize)
        .unwrap_or("")
        .trim_end_matches(char::is_whitespace);
    let Some(c) = davor.chars().next_back() else {
        return false;
    };
    let vor = davor[..davor.len() - c.len_utf8()].chars().next_back();
    if !r1_oeffnet(c, vor) {
        return false;
    }
    if !davor[..davor.len() - c.len_utf8()]
        .trim_end_matches(char::is_whitespace)
        .ends_with(':')
    {
        return false;
    }
    let schluss = r1_closer(c);
    if schluss.is_empty() {
        return false;
    }
    let rest = text.get(start as usize..).unwrap_or("");
    let Some(pos) = rest.find(|ch: char| schluss.contains(&ch)) else {
        return false;
    };
    let content = &rest[..pos];
    if content.contains("\n\n") {
        return false;
    }
    content.trim_end().ends_with(['.', '!', '?', '…'])
}

/// Befund (sicher) oder Hinweis (GL-P2) je nach Schalter, mit denselben Angaben. Schalter: „wieder“ als Verbzusatz ist Adverb oder Partikel.
fn bef_or_hint(
    sicher: bool,
    regel: u16,
    start: u32,
    end: u32,
    ersatz: &str,
    safety: EditSafety,
    evidence: Vec<(String, String)>,
) -> Fund {
    if sicher {
        befund(regel, start, end, ersatz, safety, evidence)
    } else {
        hinweis(regel, start, end, ersatz, safety, evidence)
    }
}

/// Ist ein kleingeschriebener Infinitiv ohne nominale, adjektivische, adverbiale oder pronominale Lesart?
fn infinitiv_klein(w: &Wd) -> bool {
    !w.declared
        && !w.number
        && starts_klein(w.text)
        && alle_lesarten(w, |t| t.starts_with("VER"))
        && eine_lesart(w, tags::ver_inf)
}

/// Regel 0002: substantivierter Infinitiv nach verschmolzenem Artikel, nach Präposition und Artikel, oder „Das“ als Subjekt.
fn nominal_infinitiv(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = &s.worte[i];
        // Paket 7b (K37, Version 3): die Rede wird geprüft (Modus P, DIREKTE-REDE-LEITFADEN §2). Eine verschmolzene Form am
        // Satzanfang („Im“) zählt; nach einer verschmolzenen Artikelform genügt ein Infinitiv mit weiterer Lesart (verhalten), weil
        // Artikel und Präposition die Nominalisierung anzeigen.
        if w.wd.declared || w.wd.number || !starts_klein(w.wd.text) {
            continue;
        }
        let vor = s.worte[i - 1].wd.text;
        let before_klein = vor.to_lowercase();
        let merged = VERSCHMOLZEN.contains(&before_klein.as_str());
        let artikel =
            ARTIKEL.contains(&vor) && i >= 2 && PRAEP_VOR_ARTIKEL.contains(&s.worte[i - 2].wd.text);
        // Nur reine Infinitive: Wörter mit Adjektivlesart („im stillen“, „im gleichen Augenblick“) bleiben Adjektive (Fehlalarme in
        // den Romanen, Befund 2026-10-21). Das Nomen „verhalten“ (K37) bleibt damit ungemeldet.
        if !((merged || artikel) && infinitiv_klein(w.wd)) {
            continue;
        }
        // Der Infinitiv steht unmittelbar nach der Artikelform (nur Leerraum dazwischen); eine Anführung oder ein Wort dazwischen macht ihn verbal.
        let direct = text
            .get(s.worte[i - 1].wd.end as usize..w.wd.start as usize)
            .is_some_and(|z| z.trim().is_empty());
        if !direct {
            continue;
        }
        // Folgt ein Nomen, ist das Wort ein attributives Adjektiv („im wachen Zustande“), kein Infinitiv.
        if s.worte.get(i + 1).is_some_and(|x| {
            x.wd.text.chars().next().is_some_and(|c| c.is_uppercase())
                && eine_lesart(x.wd, |t| t.starts_with("SUB"))
        }) {
            continue;
        }
        // Pronomen „das“ mit Korrelat („für das begeistern, was ihnen …“): kein Artikel, der Infinitiv ist ein Verb (Befund
        // 2026-10-21, Fehlalarm in einem Roman). Folgt unmittelbar danach „was“ oder ein „wo“-Relativadverb, bleibt die Stelle ungemeldet.
        if before_klein == "das"
            && s.worte[i + 1..].iter().take(2).any(|x| {
                let t = x.wd.text.to_lowercase();
                matches!(
                    t.as_str(),
                    "was"
                        | "wo"
                        | "wobei"
                        | "wodurch"
                        | "wofür"
                        | "womit"
                        | "worauf"
                        | "worüber"
                        | "wovon"
                        | "wozu"
                        | "wonach"
                        | "woran"
                        | "worin"
                        | "wogegen"
                )
            })
        {
            continue;
        }
        let Some(r) = rule_index(REGEL_0002) else {
            return;
        };
        out.push(befund(
            r,
            w.wd.start,
            w.wd.end,
            &gross(w.wd.text),
            EditSafety::SingleToken,
            vec![
                ev("anchor", vor),
                ev("verb", w.wd.text),
                ev("expected", &gross(w.wd.text)),
                ev("structure", "nominalisiert"),
            ],
        ));
    }
    // „Das“ am Satzanfang mit Infinitiv und darauf folgendem finitem Verb (Subjekt-Infinitiv), ohne Pronomen danach.
    if n >= 3 {
        let d = &s.worte[0];
        let inf = &s.worte[1];
        let fin = &s.worte[2];
        let fin_verb = fin.wd.any_finite()
            && !fin.wd.declared
            && !eine_lesart(fin.wd, |t| {
                tags::any_prefix(t, &["PRO", "KON", "PRP", "ART", "SUB"])
            })
            && !eine_lesart(fin.wd, tags::ver_inf);
        if d.wd.text == "Das"
            && d.flags & token_flags::IN_SPEECH == 0
            && inf.flags & token_flags::IN_SPEECH == 0
            && infinitiv_klein(inf.wd)
            && fin_verb
            && fin.flags & token_flags::IN_SPEECH == 0
        {
            if let Some(r) = rule_index(REGEL_0002) {
                out.push(befund(
                    r,
                    inf.wd.start,
                    inf.wd.end,
                    &gross(inf.wd.text),
                    EditSafety::SingleToken,
                    vec![
                        ev("anchor", "Das"),
                        ev("verb", inf.wd.text),
                        ev("expected", &gross(inf.wd.text)),
                        ev("structure", "nominalisiert"),
                    ],
                ));
            }
        }
    }
    // Verbindung aus Substantiv und Infinitiv als Nomen (RW2024 § 37(2)): „Das Auto fahren kostet Zeit“ wird „Das Autofahren kostet Zeit“.
    if n >= 4 {
        let d = &s.worte[0];
        let nomen = &s.worte[1];
        let inf = &s.worte[2];
        let fin = &s.worte[3];
        let fin_verb = fin.wd.any_finite()
            && !fin.wd.declared
            && !eine_lesart(fin.wd, |t| {
                tags::any_prefix(t, &["PRO", "KON", "PRP", "ART", "SUB", "ADV", "ADJ"])
            })
            && !eine_lesart(fin.wd, tags::ver_inf);
        if d.wd.text == "Das"
            && [d, nomen, inf, fin]
                .iter()
                .all(|w| w.flags & token_flags::IN_SPEECH == 0)
            && !nomen.wd.declared
            && nomen.wd.first_upper()
            && eine_lesart(nomen.wd, |t| t.starts_with("SUB"))
            && infinitiv_klein(inf.wd)
            && fin_verb
        {
            let verbindung = format!("{}{}", nomen.wd.text, inf.wd.text);
            // GL-P2 Runde 2 (G27, Fachurteil): Ohne Hilfs- oder Modalverb und ohne Verb mit Infinitiv-Ergänzung ist die Verbindung das Nomen.
            let certain_nominal = !fin
                .wd
                .an
                .iter()
                .any(|a| a.tag.starts_with("VER:AUX") || a.tag.starts_with("VER:MOD"))
                && !takes_infinitive(fin.wd);
            if let Some(r) = rule_index(REGEL_0002) {
                out.push(bef_or_hint(
                    certain_nominal,
                    r,
                    nomen.wd.start,
                    inf.wd.end,
                    &verbindung,
                    EditSafety::MultiToken,
                    vec![
                        ev("anchor", nomen.wd.text),
                        ev("verb", inf.wd.text),
                        ev("expected", &verbindung),
                        ev("structure", "nominalverbindung"),
                    ],
                ));
            }
        }
    }
}

/// Regel 0003: Tageszeit-Substantiv nach „am/vom“ großschreiben; Wochentag als Adverb mitten im Satz kleinschreiben.
fn tageszeit(s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = &s.worte[i];
        if w.flags & token_flags::IN_SPEECH != 0 || w.wd.declared || w.wd.number {
            continue;
        }
        let t = w.wd.text;
        let vor = s.worte[i - 1].wd.text;
        if (vor == "am" || vor == "vom") && TAGESZEIT_NOMEN.contains(&t) {
            let Some(r) = rule_index(REGEL_0003) else {
                return;
            };
            out.push(befund(
                r,
                w.wd.start,
                w.wd.end,
                &gross(t),
                EditSafety::SingleToken,
                vec![
                    ev("anchor", vor),
                    ev("expected", &gross(t)),
                    ev("structure", "tageszeit-nomen"),
                ],
            ));
        } else if WOCHENTAG_ADVERB.contains(&t) {
            let davor = &s.worte[i - 1].wd;
            // Nur nach einem finiten Verb ist der Wochentag Adverb („Ich fahre Montags“); nach Artikel oder Pronomen ist er Nomen.
            let verbal = davor.any_finite() && alle_lesarten(davor, |t| t.starts_with("VER"));
            if !verbal {
                continue;
            }
            let Some(r) = rule_index(REGEL_0003) else {
                return;
            };
            out.push(befund(
                r,
                w.wd.start,
                w.wd.end,
                &klein(t),
                EditSafety::SingleToken,
                vec![
                    ev("anchor", davor.text),
                    ev("expected", &klein(t)),
                    ev("structure", "tageszeit-adverb"),
                ],
            ));
        }
    }
}

/// Regel 0004: „sie“/„ihnen“ kleingeschrieben in einer Frage oder einem Ausruf, wenn mitten im Satz eine Anredeform steht
/// oder „Herr/Frau“ nach Komma als Anrede folgt. Ziel nie am Satzanfang (dort greift 0001).
fn anrede(text: &str, satz: &Sentence, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    let mut ausloeser = false;
    for i in 1..n {
        let w = &s.worte[i];
        if w.flags & token_flags::IN_SPEECH != 0 {
            continue;
        }
        let t = w.wd.text;
        if ANREDE_FORMEN.contains(&t) {
            ausloeser = true;
            break;
        }
        if (t == "Herr" || t == "Frau") && i + 1 < n && s.worte[i + 1].wd.first_upper() {
            let between = text
                .get(s.worte[i - 1].wd.end as usize..w.wd.start as usize)
                .unwrap_or("");
            if between.trim() == "," {
                ausloeser = true;
                break;
            }
        }
    }
    if !ausloeser {
        return;
    }
    let Some(letztes) = s.worte.last() else {
        return;
    };
    let rest = text
        .get(letztes.wd.end as usize..satz.end as usize)
        .unwrap_or("")
        .trim_start();
    if !(rest.starts_with('?') || rest.starts_with('!')) {
        return;
    }
    for i in 1..n {
        let w = &s.worte[i];
        if w.flags & token_flags::IN_SPEECH != 0 || w.wd.declared || w.wd.number {
            continue;
        }
        let ersatz = match w.wd.text {
            "sie" => "Sie",
            "ihnen" => "Ihnen",
            _ => continue,
        };
        if !eine_lesart(w.wd, |t| t.starts_with("PRO")) {
            continue;
        }
        let Some(r) = rule_index(REGEL_0004) else {
            return;
        };
        out.push(hinweis(
            r,
            w.wd.start,
            w.wd.end,
            ersatz,
            EditSafety::SingleToken,
            vec![
                ev("pronoun", w.wd.text),
                ev("expected", ersatz),
                ev("structure", "anrede"),
            ],
        ));
    }
}

/// Einleiter eines Teilsatzes mit Verbendstellung (K16, Paket 3a): Konjunktionen, Relativ- und Fragewörter. Vergleich in
/// Kleinschreibung, damit der Satzanfang („Ob“, „Wenn“, „Als“) gleich behandelt wird.
const EINLEITER_3A: &[&str] = &[
    "dass",
    "daß",
    "weil",
    "wenn",
    "ob",
    "obwohl",
    "obgleich",
    "obschon",
    "wenngleich",
    "als",
    "während",
    "nachdem",
    "bevor",
    "damit",
    "falls",
    "sobald",
    "indem",
    "sodass",
    "solange",
    "sofern",
    "da",
    "seit",
    "seitdem",
    "ehe",
    "wie",
    "wo",
    "was",
    "wer",
    "der",
    "die",
    "das",
    "den",
    "dem",
    "des",
    "denen",
    "dessen",
    "deren",
    "welche",
    "welcher",
    "welches",
    "welchen",
    "welchem",
    "wem",
    "wen",
    "wessen",
];
/// Konjunktionen und Gradpartikeln vor einem Einleiter („und während sie …“, „nur weil …“, „auch wenn …“; K16, Paket 3a).
const VOR_EINLEITER_3A: &[&str] = &[
    "und", "aber", "oder", "sondern", "doch", "sowie", "nur", "auch", "gerade", "selbst", "eben",
    "erst",
];
/// Unterordnende Konjunktionen ohne Relativwörter, die nach einer Partikel einen Teilsatz mit Verbendstellung einleiten.
const SUBORDINATION_3A: &[&str] = &[
    "dass",
    "daß",
    "weil",
    "wenn",
    "ob",
    "obwohl",
    "obgleich",
    "obschon",
    "wenngleich",
    "als",
    "während",
    "nachdem",
    "bevor",
    "damit",
    "falls",
    "sobald",
    "indem",
    "sodass",
    "solange",
    "sofern",
    "da",
    "seit",
    "seitdem",
    "ehe",
    "wie",
];
/// Präpositionen vor einem Relativpronomen mit Kasus („in denen“, „aus dessen“, „mit deren“; K16, Paket 3a).
const PRAEP_RELATIV_3A: &[&str] = &[
    "in", "an", "auf", "aus", "bei", "mit", "von", "zu", "nach", "vor", "über", "unter", "für",
    "durch", "gegen", "um", "ohne", "hinter", "neben", "zwischen",
];
/// Relativpronomen mit Kasus nach einer Präposition (nicht der Artikel, der dort einen Nominalteil einleitet).
const RELATIV_KASUS_3A: &[&str] = &[
    "denen", "dessen", "deren", "welchem", "welcher", "welchen", "welche", "welches",
];
/// Modal- und Hilfsverben, nach denen ein Infinitiv ohne „zu“ steht (K16, Paket 3a): außer den Modalverben das Hilfsverb werden
/// (Futur und Konditional) und die Verben lassen, sehen, hören, helfen (wie im Paket B-BC1).
const MODAL_3A: &[&str] = &[
    "wollen", "können", "müssen", "sollen", "dürfen", "mögen", "werden", "lassen", "sehen",
    "hören", "helfen",
];
/// Nebenordnende Konjunktionen innerhalb eines Teilsatzes: nach ihnen kann ein weiterer Verbletzt-Teil stehen („… ab stellte und
/// ihn vergaß“).
const KOORDINATION_3A: &[&str] = &["und", "oder", "sowie", "aber", "sondern", "beziehungsweise"];

/// Sicher finites Verb (K16, Paket 3a): nur Verblesarten und kein Homograph wie „Blick“ (Nomen) oder „ihr“ (Possessivum).
fn certain_finit(w: &Wd) -> bool {
    !w.declared && w.any_finite() && alle_lesarten(w, |t| t.starts_with("VER"))
}

/// Subjekt „sie“, „Sie“ oder „wir“ als einziges Nominal zwischen Einleiter und „zu“ (K16, Paket 3a: „als sie zu geben“ wird „als
/// sie zugeben“). Dazwischen dürfen nur Adverbien stehen. Andere Nomen, Pronomen oder Präpositionen machen das „zu“ zu einem
/// Infinitiv mit Objekt („ernste Dinge zu sprechen“), der hier nicht gemeint ist.
fn sie_subjekt(s: &Sicht, von: usize, bis: usize) -> bool {
    if bis <= von {
        return false;
    }
    let mut found = false;
    for x in &s.worte[von..bis] {
        let w = x.wd;
        if w.declared {
            return false;
        }
        if matches!(w.text, "sie" | "Sie" | "wir") {
            found = true;
        } else if !(w.an.iter().any(|a| a.tag.starts_with("ADV"))
            || matches!(
                w.text,
                "selbst"
                    | "gern"
                    | "überhaupt"
                    | "nicht"
                    | "auch"
                    | "immer"
                    | "noch"
                    | "nur"
                    | "schon"
            ))
        {
            return false;
        }
    }
    found
}

/// Ausschlüsse für Verbzusatz-Paare (K16, Paket 3a; wie im Paket B-BC1): Koordination („auf und ab schritten“, „hin und her
/// fliegen“), „von … an“ („von unten an dienen“), „hinter … her“ und „außen vor“ sind feste Verbindungen mit eigener Lesart.
/// `i` ist die Stelle der Partikel im Satz.
fn verbzusatz_excluded(s: &Sicht, i: usize) -> bool {
    let w = &s.worte;
    let text = w[i].wd.text;
    if i > 0
        && matches!(
            w[i - 1].wd.lower().as_ref(),
            "und" | "oder" | "bis" | "sowie"
        )
    {
        return true;
    }
    if w.get(i + 1)
        .is_some_and(|x| matches!(x.wd.lower().as_ref(), "und" | "oder"))
    {
        return true;
    }
    // „von … an“, „von … ab“, „von … aus“ (feste Verbindung mit Adverb, „von unten an dienen“).
    if matches!(text, "an" | "ab" | "aus")
        && w[i.saturating_sub(6)..i]
            .iter()
            .any(|x| matches!(x.wd.lower().as_ref(), "von" | "vom"))
    {
        return true;
    }
    if matches!(text, "her" | "hin")
        && w[i.saturating_sub(3)..i]
            .iter()
            .any(|x| x.wd.lower().as_ref() == "hinter")
    {
        return true;
    }
    if i > 0 && w[i - 1].wd.lower().as_ref() == "außen" && text == "vor" {
        return true;
    }
    // „nichts weiter sagen“, „viel weiter kommen“: „weiter“ ist hier ein Gradadverb, kein Verbzusatz.
    if text == "weiter" && i > 0 && matches!(w[i - 1].wd.lower().as_ref(), "nichts" | "viel") {
        return true;
    }
    // „hin“ und „her“ als Adverbpaar im selben Satzteil („daß die Hausthür hin geht und der Stadel her“).
    if matches!(text, "her" | "hin") {
        let von = i.saturating_sub(8);
        let bis = (i + 8).min(w.len());
        if (von..bis).any(|k| k != i && matches!(w[k].wd.text, "hin" | "her")) {
            return true;
        }
    }
    false
}

/// „zu“ als Richtungsadverb nach einer Präpositionalgruppe („gegen das Tal zu ging“, „auf ihn zu gehen“): kein Verbzusatz.
fn richtungs_zu(s: &Sicht, i: usize) -> bool {
    s.worte[i.saturating_sub(4)..i].iter().any(|x| {
        matches!(
            x.wd.lower().as_ref(),
            "gegen" | "auf" | "nach" | "an" | "bis"
        )
    })
}

/// Verbzusatz vor Infinitiv nach Modal- oder Hilfsverb (ORTHO-0006). „weiter“ ist Gradadverb oder Verbzusatz („ob ich weiter arbeiten
/// kann“): deshalb wahrscheinlicher Fehler (800), bis Belege für Art E vorliegen (Entscheidung Opus, Nachrunde Paket 3a, N-1).
/// Zweifelhafte Partikeln sind Hinweise; die übrigen Befunde sind Fehler.
fn finding_modal_3a(
    partikel: &str,
    regel: u16,
    start: u32,
    end: u32,
    ersatz: &str,
    evidence: Vec<(String, String)>,
) -> Fund {
    if partikel == "weiter" {
        likely_3a(regel, start, end, ersatz, EditSafety::MultiToken, evidence)
    } else {
        bef_or_hint(
            !zweifelhafte_partikel(partikel),
            regel,
            start,
            end,
            ersatz,
            EditSafety::MultiToken,
            evidence,
        )
    }
}

/// Zweifelhafte Partikeln mit einer Adverblesart („wieder“, „zusammen“, „hin“, „her“, „frei“, „hoch“, „fest“): nur ein Hinweis, weil die
/// Bedeutung entscheidet („zusammen arbeiten“ gemeinsam, „zusammenarbeiten“ kooperieren; Katalog B-002). K16 zählt Hinweise mit.
fn zweifelhafte_partikel(text: &str) -> bool {
    matches!(
        text,
        "wieder" | "zusammen" | "hin" | "her" | "frei" | "hoch" | "fest"
    )
}

/// Befund mit der Konfidenz wahrscheinlich (800, Art E?): für Zweige, deren Eindeutigkeit nicht sicher ist (K16, Paket 3a).
fn likely_3a(
    regel: u16,
    start: u32,
    end: u32,
    ersatz: &str,
    safety: EditSafety,
    evidence: Vec<(String, String)>,
) -> Fund {
    let b = Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: ersatz.to_string(),
            safety,
        }],
        konfidenz: KONF_WAHRSCHEINLICH_3A,
        evidence,
    };
    (b, Kind::Error)
}

/// Verbzusatz am Ende eines Teilsatzes (oder vor einer nebenordnenden Konjunktion, Ende `e` exklusiv), Regel 0005 (K16, Paket 3a):
/// das Verb steht am Ende, es ist das einzige sichere finite Verb des Teilsatzes davor. Zusätzlich „zu“ vor einer finiten Form
/// („solange ein Ältester zu hört“ wird „zuhört“) und vor einem Infinitiv nach einem Pluralsubjekt („als sie zu geben“ wird
/// „zugeben“). Direkte Rede wird geprüft (Modus P).
fn verbzusatz_nebensatz_end(
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    start: usize,
    e: usize,
    out: &mut Vec<Fund>,
) {
    if e < start + 3 {
        return;
    }
    let part = &s.worte[e - 2];
    let fin = &s.worte[e - 1];
    if part.wd.declared || part.wd.number || !VERBZUSATZ.contains(&part.wd.text) {
        return;
    }
    if fin.wd.declared || !alle_lesarten(fin.wd, |t| t.starts_with("VER")) {
        return;
    }
    let finit_form = fin.wd.any_finite();
    let inf_form = eine_lesart(fin.wd, tags::ver_inf);
    if !(finit_form || inf_form) {
        return;
    }
    // GL-P2: Ein Modalverb nimmt kein trennbares Verbzusatz-Paar an („dass er fort müsse“ bleibt getrennt).
    if fin.wd.an.iter().any(|a| MODAL_LEMMA.contains(&&*a.lemma)) {
        return;
    }
    // Vor dem Verbzusatz darf kein weiteres sicheres finites Verb stehen (Homographen wie „Blick“ oder „ihr“ zählen nicht).
    if s.worte[start..e - 2].iter().any(|x| certain_finit(x.wd)) {
        return;
    }
    if verbzusatz_excluded(s, e - 2) {
        return;
    }
    // „sog.“ ist die Abkürzung für „sogenannt“, kein Verb (auf sog. Object-Storage-Servern).
    if fin.wd.lower().as_ref() == "sog" {
        return;
    }
    let verb_form = format!("{}{}", part.wd.text, fin.wd.text);
    let zu = part.wd.text == "zu";
    // „zu“ mit finiter Form nach einer Richtungsangabe („gegen das Tal zu ging“) ist kein Verbzusatz.
    if zu && richtungs_zu(s, e - 2) {
        return;
    }
    // Infinitivzweig („als sie zu geben“): wahrscheinlicher Fehler, weil das „zu“ auch zu einem Infinitiv mit Objekt gehören kann.
    let infinitiv_zweig = zu && !(finit_form && !inf_form);
    let ok = if !zu {
        finit_form
            && together_attested(lex, region, &verb_form, fin.wd, part.wd.text, |t| {
                tags::finite(t).is_some()
            })
    } else if !infinitiv_zweig {
        together_attested(lex, region, &verb_form, fin.wd, part.wd.text, |t| {
            tags::finite(t).is_some()
        })
    } else {
        sie_subjekt(s, start + 1, e - 2)
            && together_attested(lex, region, &verb_form, fin.wd, part.wd.text, |t| {
                tags::finite(t).is_some_and(|f| f.number == "PLU")
            })
    };
    if !ok {
        return;
    }
    let Some(r) = rule_index(REGEL_0005) else {
        return;
    };
    let evidence = vec![
        ev("conjunction", s.worte[start].wd.text),
        ev("anchor", part.wd.text),
        ev("verb", fin.wd.text),
        ev("expected", &verb_form),
        ev("structure", "nebensatz"),
    ];
    if infinitiv_zweig {
        out.push(likely_3a(
            r,
            part.wd.start,
            fin.wd.end,
            &verb_form,
            EditSafety::MultiToken,
            evidence,
        ));
    } else {
        // GL-P2: „wieder“, „hin“, „her“ und die übrigen zweifelhaften Partikeln sind Adverb oder Partikel; nur Hinweis.
        out.push(bef_or_hint(
            !zweifelhafte_partikel(part.wd.text),
            r,
            part.wd.start,
            fin.wd.end,
            &verb_form,
            EditSafety::MultiToken,
            evidence,
        ));
    }
}

/// Regel 0005: Verbzusatz im Nebensatz bei Endstellung des finiten Verbs: „dass er an kommt“ wird „dass er ankommt“.
/// Paket 3a (K16): Einleiter in Kleinschreibung und mit Relativwörtern; sichere finite Verben statt jedes Wortes mit finiter
/// Lesart; nebenordnende Konjunktion im Teilsatz; „zu“ mit finiter Form oder Pluralinfinitiv; direkte Rede wird geprüft.
fn verbzusatz_nebensatz(lex: &dyn Lexicon, region: Region, s: &Sicht, out: &mut Vec<Fund>) {
    for &(start, end) in &s.parts {
        if end < start + 3 {
            continue;
        }
        // Vor dem Einleiter darf eine Konjunktion oder Gradpartikel stehen („und während sie …“, „nur weil …“, „auch wenn …“),
        // und eine Präposition vor einem Relativpronomen mit Kasus („in denen …“, K16 Paket 3a).
        let first = s.worte[start].wd.lower();
        let einleiter = if (start + 1 < end
            && VOR_EINLEITER_3A.contains(&first.as_ref())
            && SUBORDINATION_3A.contains(&s.worte[start + 1].wd.lower().as_ref()))
            || (start + 1 < end
                && PRAEP_RELATIV_3A.contains(&first.as_ref())
                && RELATIV_KASUS_3A.contains(&s.worte[start + 1].wd.lower().as_ref()))
        {
            start + 1
        } else {
            start
        };
        if !EINLEITER_3A.contains(&s.worte[einleiter].wd.lower().as_ref()) {
            continue;
        }
        verbzusatz_nebensatz_end(lex, region, s, start, end, out);
        for k in start + 3..end {
            if KOORDINATION_3A.contains(&s.worte[k].wd.lower().as_ref()) {
                verbzusatz_nebensatz_end(lex, region, s, start, k, out);
            }
        }
    }
}

/// Verbzusatz + Infinitiv + Modalverb am Teilsatzende (K16, Paket 3a): „bevor sie nach fragen konnte“ wird „nachfragen konnte“.
/// Liefert true, wenn der Teilsatz diese Form hat (auch ohne Befund, weil die Zusammenschreibung nicht belegt ist).
fn modal_am_end(
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    start: usize,
    end: usize,
    out: &mut Vec<Fund>,
) -> bool {
    if end < start + 3 {
        return false;
    }
    let modal = &s.worte[end - 1];
    let inf = &s.worte[end - 2];
    let part = &s.worte[end - 3];
    let m = &modal.wd;
    if m.declared || !alle_lesarten(m, |t| t.starts_with("VER")) || !m.any_finite() {
        return false;
    }
    if !m.an.iter().any(|a| MODAL_3A.contains(&&*a.lemma)) || !infinitiv_klein(inf.wd) {
        return false;
    }
    if part.wd.declared
        || part.wd.number
        || part.wd.text == "zu"
        || !VERBZUSATZ.contains(&part.wd.text)
    {
        return false;
    }
    if s.worte[start..end - 3].iter().any(|x| certain_finit(x.wd)) {
        return false;
    }
    if verbzusatz_excluded(s, end - 3) {
        return false;
    }
    let verbform = format!("{}{}", part.wd.text, inf.wd.text);
    if !together_attested(lex, region, &verbform, inf.wd, part.wd.text, tags::ver_inf) {
        return true;
    }
    if let Some(r) = rule_index(REGEL_0006) {
        out.push(finding_modal_3a(
            part.wd.text,
            r,
            part.wd.start,
            inf.wd.end,
            &verbform,
            vec![
                ev("anchor", m.text),
                ev("verb", inf.wd.text),
                ev("expected", &verbform),
                ev("structure", "infinitiv"),
            ],
        ));
    }
    true
}

/// Regel 0006: Verbzusatz vor Infinitiv nach Modalverb oder Hilfsverb getrennt geschrieben: „will zurück fahren“ wird „will
/// zurückfahren“. Paket 3a (K16): Hilfsverb werden und die Verben lassen, sehen, hören, helfen; der Infinitiv darf von
/// Nicht-Verbwörtern gefolgt sein („… ab schütteln wie alten Staub“); Modalverb am Teilsatzende („nach fragen konnte“);
/// direkte Rede wird geprüft.
fn verbzusatz_infinitiv(lex: &dyn Lexicon, region: Region, s: &Sicht, out: &mut Vec<Fund>) {
    for &(start, end) in &s.parts {
        if end < start + 3 || modal_am_end(lex, region, s, start, end, out) {
            continue;
        }
        // Rechtester Infinitiv des Teilsatzes; danach darf kein Wort mit finiter Lesart mehr stehen.
        let Some(k) = (start + 2..end)
            .rev()
            .find(|&k| infinitiv_klein(s.worte[k].wd))
        else {
            continue;
        };
        if s.worte[k + 1..end].iter().any(|x| certain_finit(x.wd)) {
            continue;
        }
        let part = &s.worte[k - 1];
        // „zu“ vor dem Infinitiv gehört zur Infinitivform und ist keine Partikel („früh heim zu gehen“).
        if part.wd.declared
            || part.wd.number
            || part.wd.text == "zu"
            || !VERBZUSATZ.contains(&part.wd.text)
        {
            continue;
        }
        if verbzusatz_excluded(s, k - 1) {
            continue;
        }
        // Das nächste finite Wort davor muss ein Modal- oder Hilfsverb sein.
        let Some(j) = (start..k - 1).rev().find(|&j| certain_finit(s.worte[j].wd)) else {
            continue;
        };
        let m = &s.worte[j].wd;
        if !(m.an.iter().any(|a| MODAL_3A.contains(&&*a.lemma)) && m.any_finite()) {
            continue;
        }
        let inf = &s.worte[k].wd;
        let verbform = format!("{}{}", part.wd.text, inf.text);
        if together_attested(lex, region, &verbform, inf, part.wd.text, tags::ver_inf) {
            if let Some(r) = rule_index(REGEL_0006) {
                // GL-P2: „wieder“ ist Adverb oder Partikel („wieder sagen“); nur Hinweis. „weiter“ bleibt wahrscheinlich (N-1).
                out.push(finding_modal_3a(
                    part.wd.text,
                    r,
                    part.wd.start,
                    inf.end,
                    &verbform,
                    vec![
                        ev("anchor", m.text),
                        ev("verb", inf.text),
                        ev("expected", &verbform),
                        ev("structure", "infinitiv"),
                    ],
                ));
            }
        }
    }
}

/// Regel 0007: Ziffer direkt vor einem Wortteil ohne Bindestrich: „30jährig“ wird „30-jährig“ (RW2024 § 40(3)). Dazu eine
/// Abkürzung in Großbuchstaben mit einem Leerzeichen vor einem Substantiv: „EU Staaten“ wird „EU-Staaten“ (RW2024 § 40(2)).
fn ziffern_bindestrich(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
) {
    let n = s.worte.len();
    for i in 0..n.saturating_sub(1) {
        let a = &s.worte[i];
        let b = &s.worte[i + 1];
        if a.flags & token_flags::IN_SPEECH != 0 || b.flags & token_flags::IN_SPEECH != 0 {
            continue;
        }
        if !a.wd.number || a.wd.text.is_empty() || !a.wd.text.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if b.wd.number || b.wd.start != a.wd.end || b.wd.declared {
            continue;
        }
        let wort = b.wd.text;
        let fits = ZIFFERN_STAMM.iter().any(|st| {
            wort.strip_prefix(st)
                .is_some_and(|rest| matches!(rest, "" | "e" | "en" | "er" | "em" | "es"))
        });
        if !fits {
            continue;
        }
        let Some(r) = rule_index(REGEL_0007) else {
            return;
        };
        let ersatz = format!("{}-{}", a.wd.text, wort);
        out.push(befund(
            r,
            a.wd.start,
            b.wd.end,
            &ersatz,
            EditSafety::SingleToken,
            vec![
                ev("anchor", a.wd.text),
                ev("verb", wort),
                ev("expected", &ersatz),
                ev("structure", "ziffernwort"),
            ],
        ));
    }
    // Abkürzung in Großbuchstaben (ohne gewöhnliche Lesart) mit genau einem Leerzeichen vor einem großgeschriebenen Substantiv.
    for i in 0..n.saturating_sub(1) {
        let a = &s.worte[i];
        let b = &s.worte[i + 1];
        if a.flags & token_flags::IN_SPEECH != 0
            || b.flags & token_flags::IN_SPEECH != 0
            || a.wd.declared
            || b.wd.declared
        {
            continue;
        }
        let short = a.wd.text;
        if !(2..=5).contains(&short.chars().count())
            || !short.chars().all(|c| c.is_ascii_uppercase())
        {
            continue;
        }
        // Ein Kürzel mit einer Lesart als Verb, Adjektiv, Adverb, Konjunktion, Präposition, Artikel, Pronomen, Interjektion oder
        // Zahl ist kein Kürzel (z. B. „ACHTUNG“ als Interjektion). Substantive, Eigennamen und unbekannte Kürzel bleiben erlaubt.
        let lesarten = lex.analyze(short, false, region).candidates;
        if lesarten.iter().any(|c| {
            tags::any_prefix(
                &c.tag,
                &[
                    "VER", "ADJ", "ADV", "KON", "PRP", "ART", "PRO", "INJ", "NEG", "NUM",
                ],
            )
        }) {
            continue;
        }
        if text.get(a.wd.end as usize..b.wd.start as usize) != Some(" ") {
            continue;
        }
        let nomen = b.wd.text;
        let gross_word = b.wd.first_upper()
            && nomen.chars().count() >= 3
            && nomen.chars().skip(1).all(|c| c.is_lowercase());
        if !gross_word || !eine_lesart(b.wd, |t| t.starts_with("SUB")) {
            continue;
        }
        let Some(r) = rule_index(REGEL_0007) else {
            return;
        };
        let ersatz = format!("{}-{}", short, nomen);
        out.push(befund(
            r,
            a.wd.start,
            b.wd.end,
            &ersatz,
            EditSafety::MultiToken,
            vec![
                ev("anchor", short),
                ev("verb", nomen),
                ev("expected", &ersatz),
                ev("structure", "abkuerzung"),
            ],
        ));
    }
}

/// Regel 0008: „tut mir Leid“ mit großgeschriebenem „Leid“ als Adjektiv: „tut mir leid“.
fn tut_mir_leid(s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 2..n {
        let w = &s.worte[i];
        if w.flags & token_flags::IN_SPEECH != 0 || w.wd.text != "Leid" {
            continue;
        }
        let pron = s.worte[i - 1].wd.text;
        let verb = s.worte[i - 2].wd.text;
        if !DATIV_PRONOMEN.contains(&pron) || !matches!(verb, "tut" | "tat" | "tun") {
            continue;
        }
        let Some(r) = rule_index(REGEL_0008) else {
            return;
        };
        // GL-P2: „es tut mir leid“ mit „es“ oder „das“ als Subjekt ist das Adjektiv. Ohne dieses Subjekt kann „Leid“ das Substantiv
        // der Wendung „Leid tun“ sein (Hinweis).
        let subjekt_pronomen =
            i >= 3 && matches!(s.worte[i - 3].wd.text, "es" | "Es" | "das" | "Das");
        let merkmale = vec![
            ev("anchor", verb),
            ev("pronoun", pron),
            ev("expected", "leid"),
            ev("structure", "feste-wendung"),
        ];
        if subjekt_pronomen {
            out.push(befund(
                r,
                w.wd.start,
                w.wd.end,
                "leid",
                EditSafety::SingleToken,
                merkmale,
            ));
        } else {
            out.push(hinweis(
                r,
                w.wd.start,
                w.wd.end,
                "leid",
                EditSafety::SingleToken,
                merkmale,
            ));
        }
    }
}
