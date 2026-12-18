// W7-GrammatikEngine: Regeln KONTEXT-0003 (seit statt seid) und KONTEXT-0004 (seid statt seit), GL-P3 (Präzision), vorbehaltlich C0.
// KONTEXT-0003: „seit“ als Verbform 2. Person Plural (sein) mit Subjekt „ihr“. Zweige: Frage am Satzanfang („Seit ihr
//   bereit?“), Verbzweit („Ihr seit gut.“) und Imperativ Plural mit Ausrufezeichen („Seit leise!“). Ausgeschlossen
//   sind Konjunktion (Teilsatz mit möglicher finiter Verbform 2. Pl.) und Präposition (Ergänzung durch Nomen).
//   GL-P3: Der Imperativzweig verlangt ein Adjektiv in Grundform („leise“, „ruhig“). Flektierte Formen wie „langem“ oder
//   „kurzem“ können Teil einer Präpositionalgruppe sein („seit langem“) und bleiben ohne Befund.
// KONTEXT-0004: „seid“ ohne Subjekt „ihr“ im Teilsatz. Zweige: Zeitangabe direkt danach mit weiterem eindeutig
//   finitem Verb („Seid gestern regnet es.“) und Subjunktion am Teilsatzanfang mit Subjekt und Verbletzt („Seid er
//   weg ist, …“). Ein Imperativ ohne weiteres finites Verb bleibt ohne Befund („Seid heute nett!“).
//   GL-P3: Ein Personalpronomen als Subjekt ist eindeutig (keine Verbform „seid“ mit „er“, „sie“ usw.). Ein Nominal-
//   subjekt („seid die Ersten, die kommen werden“) ist nur dann eindeutig, wenn ein Teilsatz mit Komma davor vorangeht;
//   sonst bleibt die Imperativlesart möglich, und es gibt keinen Befund.
// Konfidenzen (Tausendstel, fest je Befundzweig; certainty_of: ≥ 900 certain, ≥ 800 likely, sonst ambiguous):
//   KONTEXT-0003: Frage 930; Verbzweit 930; Imperativ 900 (GL-P3, Grundform).
//   KONTEXT-0004: Zeitangabe 900; Subjunktion 900 (GL-P3, Personalpronomen oder Nominalsubjekt nach Teilsatz mit Komma).
// Ersatz: geschlossene Formen „seid“, „Seid“, „seit“, „Seit“ (EditSafety SingleToken).
// P9 (RK24-P9-Leitfaden, T-007): KONTEXT-0003 erhält den Zweig Fragewort („Wo seit ihr?“): Fragewort am Teilsatzanfang, danach
//   „seit“ und das Subjekt „ihr“, im Rest des Teilsatzes kein weiteres finites Verb. KONTEXT-0004 erhält den Zweig Satzanfang
//   ohne weiteres finites Verb („Seid gestern.“, „Seid drei Jahren hier.“) mit 850 (wahrscheinlich, E?). Kein Befund, wenn die
//   Äußerung mit „!“ endet oder ein Adjektiv im Teilsatz steht (Imperativ „Seid zehn Minuten leise!“). Die Zeitliste (P4b) nimmt
//   „langem“ auf, bisher nur im JS-Befund DB-DE-ORTHO-0012 (dort nur ohne Orthos-Kern gemeldet). Version 3 beider Regeln.
use super::satz::{
    adjektiv_grundform, certain_finit, ihr_subjekt, kompatibel_finit, lesart_any, lesarten_alle,
    lookahead, nominal, personal, praep, subjekt_faehig, unknown, Lookahead, SentenceView, Wort,
};
use super::Fund;
use crate::contract::{Boundary, EditSafety, Kind, Replacement};
use crate::rules::clause::{seit_clause, SeitClause};
use crate::rules::sicht::SatzView;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID „seit“ statt „seid“.
pub const REGEL_SEIT: &str = "OG-DE-KONTEXT-0003";
/// Regel-ID „seid“ statt „seit“.
pub const REGEL_SEID: &str = "OG-DE-KONTEXT-0004";

/// Konfidenz KONTEXT-0003, Frage „Seit ihr …?“ am Satzanfang.
pub const KONF_SEID_FRAGE: u16 = 930;
/// Konfidenz KONTEXT-0003, Verbzweit „Ihr seit …“.
pub const KONF_SEID_VERBZWEIT: u16 = 930;
/// Konfidenz KONTEXT-0003, Imperativ Plural „Seit leise!“ (GL-P3: nur bei Adjektiv in Grundform).
pub const KONF_SEID_IMPERATIV: u16 = 900;
/// Konfidenz KONTEXT-0004, Zeitangabe nach „seid“ mit weiterem finiten Verb ohne Subjekt „ihr“.
pub const KONF_SEIT_ZEIT: u16 = 900;
/// Konfidenz KONTEXT-0004, Subjunktion „seid“ mit Subjekt und Verbletzt (GL-P3: eindeutig nach Personalpronomen oder
/// nach einem Teilsatz mit Komma).
pub const KONF_SEIT_SUBJUNKTION: u16 = 900;
/// F9-DE K1-1: KONTEXT-0004, subjunction „seid“ before a subject pronoun with a final form that is the infinitive too, in a
/// bounded part (clause::seit_clause): likely error (G34).
pub const KONF_SEIT_SUBJUNKTION_WAHRSCHEINLICH: u16 = 850;
/// Konfidenz KONTEXT-0003, Fragewort vor „seit“ und Subjekt „ihr“ („Wo seit ihr?“, P9).
pub const KONF_SEID_FRAGEWORT: u16 = 930;
/// Konfidenz KONTEXT-0004, Zeitangabe am Satzanfang ohne weiteres finites Verb (P9): wahrscheinlicher Fehler (E?, G34).
pub const KONF_SEIT_ZEIT_OHNE_VERB: u16 = 850;
/// Fragewörter für den Zweig Fragewort (P9, KONTEXT-0003); Vergleich in Kleinschreibung.
const FRAGEWORT: &[&str] = &[
    "wo", "wer", "was", "wann", "wie", "warum", "weshalb", "woher", "wohin", "wieso", "wozu",
    "womit", "woran", "worauf", "wovon", "wofür", "wodurch", "worin", "worum", "wogegen",
];

/// KONTEXT-0003: „seit“ mit allen Lesarten als Konjunktion oder Präposition, aber nach Lage des Satzes eine
/// Verbform 2. Pl. (sein). Komplexität O(W · L) mit L Länge des Teilsatzes.
pub fn check_since(text: &str, s: &SentenceView, terminal: u32, out: &mut Vec<Fund>) {
    let Some(regel) = rule_index(REGEL_SEIT) else {
        return;
    };
    for (f, w) in s.worte.iter().enumerate() {
        let t = w.wd.text;
        let satzanfang = f == 0 && t == "Seit";
        if !(t == "seit" || satzanfang) {
            continue;
        }
        if !lesarten_alle(w.wd, |x| x.starts_with("KON:UNT") || x.starts_with("PRP")) {
            continue;
        }
        let Some(teil) = s.teile.get(w.part) else {
            continue;
        };
        let target = if satzanfang { "Seid" } else { "seid" };
        // Zweig Frage: „Seit ihr …“ am Satzanfang. Konjunktion ausgeschlossen, wenn kein Teilsatz mit einer zu „ihr“
        // passenden finiten Form folgt; Präposition ausgeschlossen, wenn kein Nomen als Ergänzung folgt.
        if satzanfang {
            if let Some(n) = s
                .worte
                .get(f + 1)
                .filter(|n| n.part == w.part && n.pos == 1 && ihr_subjekt(n.wd))
            {
                let rest = s.worte.get(f + 2..teil.end).unwrap_or(&[]);
                let no_verb_form = rest
                    .iter()
                    .all(|x| !kompatibel_finit(x.wd) && !unknown(x.wd));
                // Ohne Nomen im Rest ist keine Präpositionalergänzung möglich (Adjektive wie „müde“ zählen nicht).
                let no_supplement = rest.iter().all(|x| !nominal(x.wd));
                if no_verb_form
                    && no_supplement
                    && lookahead(text, s, f + 1) == Some(Lookahead::Leer)
                {
                    out.push(finding(
                        regel,
                        w,
                        target,
                        KONF_SEID_FRAGE,
                        vec![
                            ev("conjunction", t),
                            ev("subject", n.wd.text),
                            ev("expected", target),
                            ev("structure", "frage"),
                        ],
                    ));
                    continue;
                }
            }
        }
        // Zweig Verbzweit: „Ihr seit …“, das Subjekt steht am Teilsatzanfang, und kein weiteres Wort des Teilsatzes
        // kann ein finites Verb mit „ihr“ sein.
        if w.pos == 1 {
            if let Some(p) = f.checked_sub(1).and_then(|k| s.worte.get(k)) {
                let other_verb_form =
                    s.teilwoerter(w.part).iter().enumerate().any(|(k, x)| {
                        k != 0 && k != 1 && (kompatibel_finit(x.wd) || unknown(x.wd))
                    });
                if p.pos == 0
                    && ihr_subjekt(p.wd)
                    && !other_verb_form
                    && lookahead(text, s, f) == Some(Lookahead::Leer)
                {
                    out.push(finding(
                        regel,
                        w,
                        "seid",
                        KONF_SEID_VERBZWEIT,
                        vec![
                            ev("conjunction", t),
                            ev("subject", p.wd.text),
                            ev("expected", "seid"),
                            ev("structure", "verbzweit"),
                        ],
                    ));
                    continue;
                }
            }
        }
        // Zweig Fragewort (P9, T-007): „Wo seit ihr?“. Fragewort am Teilsatzanfang, danach „seit“ und das Subjekt „ihr“; im Rest des
        // Teilsatzes kein weiteres finites Verb. Nach einem Fragewort ist „seit“ vor „ihr“ keine Präposition und keine Konjunktion.
        if w.pos == 1 && t == "seit" {
            let fragewort = f
                .checked_sub(1)
                .and_then(|k| s.worte.get(k))
                .filter(|p| p.pos == 0 && FRAGEWORT.contains(&&*p.wd.lower()));
            if let (Some(_), Some(n)) = (fragewort, s.worte.get(f + 1)) {
                let rest = s.worte.get(f + 2..teil.end).unwrap_or(&[]);
                let no_other_verb_form = rest
                    .iter()
                    .all(|x| !kompatibel_finit(x.wd) && !unknown(x.wd));
                if n.part == w.part
                    && n.pos == 2
                    && ihr_subjekt(n.wd)
                    && no_other_verb_form
                    && lookahead(text, s, f) == Some(Lookahead::Leer)
                {
                    out.push(finding(
                        regel,
                        w,
                        "seid",
                        KONF_SEID_FRAGEWORT,
                        vec![
                            ev("conjunction", t),
                            ev("subject", n.wd.text),
                            ev("expected", "seid"),
                            ev("structure", "fragewort"),
                        ],
                    ));
                    continue;
                }
            }
        }
        // Zweig Imperativ Plural: „Seit leise!“ als einziger Satz aus zwei Wörtern mit Ausrufezeichen. GL-P3: das Adjektiv
        // muss in Grundform stehen; „seit langem“ (Präpositionalgruppe mit flektiertem Adjektiv) bleibt ohne Befund.
        if satzanfang && terminal == u32::from('!') && s.worte.len() == 2 {
            if let Some(n) = s.worte.get(1) {
                if n.part == w.part
                    && lookahead(text, s, 1) == Some(Lookahead::Leer)
                    && adjektiv_grundform(n.wd)
                    && !nominal(n.wd)
                    && !praep(n.wd)
                {
                    out.push(finding(
                        regel,
                        w,
                        "Seid",
                        KONF_SEID_IMPERATIV,
                        vec![
                            ev("conjunction", t),
                            ev("expected", "Seid"),
                            ev("structure", "imperativ"),
                        ],
                    ));
                }
            }
        }
    }
}

/// KONTEXT-0004: „seid“ ohne Subjekt „ihr“. Komplexität O(W · L) mit L Länge des Teilsatzes.
/// F9-DE K1-1: `base` is the shared word view the sentence view is built from (clause::seit_clause reads it).
pub fn check_seid(
    text: &str,
    s: &SentenceView,
    base: &SatzView,
    terminal: u32,
    out: &mut Vec<Fund>,
) {
    let Some(regel) = rule_index(REGEL_SEID) else {
        return;
    };
    for (f, w) in s.worte.iter().enumerate() {
        let t = w.wd.text;
        let satzanfang = f == 0 && t == "Seid";
        if !(t == "seid" || satzanfang) {
            continue;
        }
        if !lesarten_alle(w.wd, |x| x.starts_with("VER")) {
            continue;
        }
        let Some(teil) = s.teile.get(w.part) else {
            continue;
        };
        let teilwoerter = s.teilwoerter(w.part);
        // Ein Subjekt „ihr“ im Teilsatz macht „seid“ zur richtigen Verbform.
        if teilwoerter.iter().any(|x| ihr_subjekt(x.wd)) {
            continue;
        }
        let ziel = if satzanfang { "Seit" } else { "seit" };
        // P4b (K12): „seid“ mitten im Teilsatz vor einer Zeitangabe („seid Jahrzehnten“, „seid dem“) ist „seit“.
        // P9: „wann“ als Zeitangabe nur in der direkten Rede (außerhalb meldet OG-DE-KONTEXT-0048 „Seid wann“, Doppelbefund-Vermeidung).
        let in_rede = w.flags & crate::contract::token_flags::IN_SPEECH != 0;
        let zeitfolge = s
            .worte
            .get(f + 1)
            .filter(|n| n.part == w.part)
            .is_some_and(|n| zeitangabe(n.wd) || (in_rede && wann_zeit(n.wd)));
        if w.pos != 0 && !zeitfolge {
            continue;
        }
        // P9 (Lücke aus dem e4-Lauf): Ein unbekanntes Wort im Teilsatz sperrt nur die übrigen Zweige (Satzanfang, Subjunktion),
        // nicht die Zeitfolge mitten im Teilsatz („… und Quarkzwerg wohnen hier seid drei Jahren“ ist „seit“).
        if !(w.pos != 0 && zeitfolge) && teilwoerter.iter().any(|x| unknown(x.wd)) {
            continue;
        }
        // Zweig Zeitangabe: „Seid gestern …“ mit einem weiteren, eindeutig finiten Verb im Teilsatz (Satzanfang); sonst (P4b)
        // eine Zeitangabe direkt nach „seid“ mitten im Teilsatz.
        if let Some(n) = s.worte.get(f + 1).filter(|n| n.part == w.part) {
            let time = (lesart_any(n.wd, |x| x.starts_with("ADV:TMP")) && !nominal(n.wd))
                || zeitangabe(n.wd)
                || (in_rede && wann_zeit(n.wd));
            let weiteres = w.pos != 0
                || teilwoerter
                    .iter()
                    .any(|x| x.pos != 0 && certain_finit(x.wd));
            // P9 (T-007): Satzanfang ohne weiteres finites Verb („Seid gestern.“, „Seid drei Jahren hier.“). Eindeutig nur ohne
            // Imperativlesart: kein „!“ am Satzende und kein Adjektiv oder unsicheres Wort im Teilsatz („Seid zehn Minuten leise!“).
            let rest = s.worte.get(f + 1..teil.end).unwrap_or(&[]);
            let without_verb = w.pos == 0
                && terminal != u32::from('!')
                && rest.iter().all(|x| {
                    !kompatibel_finit(x.wd)
                        && !unknown(x.wd)
                        && !lesart_any(x.wd, |y| y.starts_with("ADJ"))
                });
            let konf = if weiteres {
                KONF_SEIT_ZEIT
            } else {
                KONF_SEIT_ZEIT_OHNE_VERB
            };
            if time
                && (weiteres || without_verb)
                && lookahead(text, s, f + 1) == Some(Lookahead::Leer)
            {
                out.push(finding(
                    regel,
                    w,
                    ziel,
                    konf,
                    vec![
                        ev("conjunction", t),
                        ev("expected", ziel),
                        ev("structure", "zeit"),
                    ],
                ));
                continue;
            }
        }
        // Zweig Subjunktion: „Seid er … ist“, Teilsatzanfang mit Subjekt und eindeutig finitem Verb am Ende.
        if w.pos != 0 {
            continue;
        }
        if let Some(sub) = s.worte.get(f + 1..teil.end) {
            if let (Some(erstes), Some(letztes)) = (sub.first(), sub.last()) {
                if sub.len() >= 2 && subjekt_faehig(erstes.wd) && certain_finit(letztes.wd) {
                    // GL-P3: Ein Personalpronomen als Subjekt ist mit „seid“ nie als Verbform vereinbar. Bei einem anderen
                    // Subjekt bleibt die Imperativlesart („Seid die Ersten, die kommen werden.“) nur ausgeschlossen, wenn vor
                    // dem Teilsatz ein Teilsatz mit Komma steht.
                    let after_komma = w.part > 0
                        && s.teile
                            .get(w.part - 1)
                            .is_some_and(|v| v.boundary == Boundary::Comma);
                    if personal(erstes.wd) || after_komma {
                        out.push(finding(
                            regel,
                            w,
                            ziel,
                            KONF_SEIT_SUBJUNKTION,
                            vec![
                                ev("conjunction", t),
                                ev("subject", erstes.wd.text),
                                ev("verb", letztes.wd.text),
                                ev("expected", ziel),
                                ev("structure", "subjunktion"),
                            ],
                        ));
                    }
                } else if seit_clause(base, w.part, char::from_u32(terminal) == Some('?'))
                    == SeitClause::Likely
                {
                    // F9-DE K1-1: a final form that is the infinitive too („wohnen“) at the end of a bounded part: the
                    // conjunction is likely; a verb-first clause of „sein“ with a bare infinitive stays possible. One
                    // predicate with DB-DE-AGREE-0002, OG-DE-VERB-0060 and OG-DE-VERB-0040 (clause::seit_clause).
                    out.push(finding(
                        regel,
                        w,
                        ziel,
                        KONF_SEIT_SUBJUNKTION_WAHRSCHEINLICH,
                        vec![
                            ev("conjunction", t),
                            ev("subject", erstes.wd.text),
                            ev("verb", letztes.wd.text),
                            ev("expected", ziel),
                            ev("structure", "subjunktion"),
                        ],
                    ));
                }
            }
        }
    }
}

/// P4b (K12): Zeitangabe nach „seit“/„seid“: Zeitnomen, Zahlwort oder der Artikel „dem“. Komplexität O(K).
fn zeitangabe(w: &Wd) -> bool {
    const ZEIT: &[&str] = &[
        "tage",
        "tagen",
        "tag",
        "jahre",
        "jahren",
        "jahr",
        "jahrzehnte",
        "jahrzehnten",
        "jahrhunderte",
        "jahrhunderten",
        "monate",
        "monaten",
        "monat",
        "wochen",
        "woche",
        "stunden",
        "stunde",
        "minuten",
        "zeit",
        "kindheit",
        "zwei",
        "drei",
        "vier",
        "fünf",
        "sechs",
        "sieben",
        "acht",
        "neun",
        "zehn",
        "elf",
        "zwölf",
        "zwanzig",
        "dreißig",
        "vierzig",
        "fünfzig",
        "hundert",
        "tausend",
        "langem",
        "sekunden",
        "einige",
        "vielen",
        "mehreren",
        "wenigen",
    ];
    if w.declared {
        return false;
    }
    let k = w.lower();
    ZEIT.contains(&&*k) || (&*k == "dem" && lesart_any(w, |x| x.starts_with("ART")))
}

/// P9: „wann“ als Zeitangabe („Seid wann wohnt er hier?“). Nur in der direkten Rede angewendet (siehe pruefe_seid). Komplexität O(1).
fn wann_zeit(w: &Wd) -> bool {
    !w.declared && &*w.lower() == "wann"
}

/// Baut einen Befund mit einem einzelnen Ersatzwort über dem Wort (Befundart Fehler). Komplexität O(1).
fn finding(
    regel: u16,
    w: &Wort<'_, '_>,
    replacement: &str,
    konf: u16,
    evidence: Vec<(String, String)>,
) -> Fund {
    (
        Finding {
            rule: regel,
            start: w.wd.start,
            end: w.wd.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: replacement.to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: konf,
            evidence,
        },
        Kind::Error,
    )
}
