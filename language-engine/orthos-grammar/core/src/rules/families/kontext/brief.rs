// W7-GrammatikEngine: Zweig c der Regel KONTEXT-0008 (Briefkontext, Anrede „ihnen“ und „sie“), M5-D11c, vorbehaltlich C0.
// Anker: RW2024 § 65 (Anredepronomen Sie und Ihr werden großgeschrieben). Der Zweig läuft nur, wenn die Zweige (a) und (b)
// in hoeflich.rs keinen Befund für den Satz melden (kein Doppelbefund). Gemeldet wird eine kleingeschriebene Anredeform in
// einem eindeutigen Briefkontext. Beide Merkmale müssen vorliegen:
//   1. Anrede am Satzanfang: ein Vokativ aus Titel und Name vor einem Komma am Satzanfang („Frau Brunner, …“), oder eine
//      förmliche Anredezeile am Absatz- oder Textanfang („Sehr geehrte …“, oder „Liebe …“, „Hallo …“, „Grüß Gott …“ mit
//      Titel) mit Komma oder Ausrufezeichen am Zeilenende. Duzanreden ohne Titel („Liebe Anna,“) zählen nicht;
//   2. im selben Satz ein Vokativ aus Titel und Name, oder im selben Text eine Grußformel (Kontextliste GRUSSFORMELN).
// Gemeldet werden:
//   - „ihnen“ (Dativ: nur Sie oder dritte Person Plural), wenn im Fenster kein Pluralbezug und keine Koordination steht;
//   - „sie“ als Subjekt: ein finites Pluralverb im selben Teilsatz nach dem Pronomen, oder Verbstellung am Satzanfang
//     mit Pluralverb („Haben sie …?“); „sie“ als Objekt: kein finites Verb nach dem Pronomen im Teilsatz.
// Fenster: der vorige Satz und der Satz bis vor dem Pronomen. Ausschluss (Mehrdeutigkeit ergibt keinen Befund):
// Pluralbezug, Koordination (und, oder, sowie, sowohl), bei Objekt jede mögliche Nominalform (auch unbekannte Wörter);
// „sie“ mit finitem Singularverb (dritte Person Singular). Vorausgehende Pronomen „sie“ und „ihnen“ blockieren nicht
// (sie sind keine Bezugswörter). Lücken: Besitzformen (ihr, ihre, ihren, ihrem, ihrer, ihres: Besitzer nicht bestimmbar),
// Anrede in derselben Zeile wie der Satz ohne Vokativ, Duzanreden ohne Titel, Bezug außerhalb des Fensters.
// Konfidenz 830 (Sicherheitsklasse likely, höchstens 850). Komplexität je Pronomen: O(F · K + T) mit F Wörtern im Fenster,
// K Lesarten je Wort (höchstens 64) und T Tokens des Textes (Absatz- und Grußformelsuche nur für Kandidaten).
use super::hoeflich::REGEL_HOEFLICH;
use super::satz::SentenceView;
use super::Fund;
use crate::contract::{
    token_flags, EditSafety, Kind, Lexicon, Region, Replacement, Segmentation, Sentence, TokenKind,
};
use crate::rules::struktur::{form, greeting_im_text, lines_before, naechstes, vokative};
use crate::rules::tags;
use crate::rules::words::{analyze, first_upper, Wd};
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};
// GL-P2 Runde 2: die Briefdetektion liegt in der gemeinsamen Strukturschicht (rules::struktur); hier nur der Re-Export.
pub use crate::rules::struktur::briefkontext_im_text;

/// Konfidenz des Hinweises (Zweig c), Briefkontext: Sicherheitsklasse likely (höchstens 850), fest und nicht geschätzt.
/// GL-P3: Kein Befund, sondern Hinweis (Kind::Hint): ein Pronomen kann sich auf eine Person außerhalb des Fensters beziehen.
pub const KONF_HINWEIS_BRIEF: u16 = 830;

/// Koordinierende Wörter: ein Pluralbezug ist möglich.
const KOORDINATION: &[&str] = &["und", "oder", "sowie", "sowohl"];
/// Pronomen der ersten und zweiten Person sowie großgeschriebene Anredeformen: kein Bezug auf die dritte Person.
/// Die Lexik trägt für „wir“ denselben Tag wie für „sie“, daher entscheidet hier der Wortlaut.
const NICHT_DRITTE_PERSON: &[&str] = &[
    "ich", "mich", "mir", "mein", "meine", "meinen", "meinem", "meiner", "meines", "du", "dich",
    "dir", "dein", "deine", "deinen", "deinem", "deiner", "deines", "wir", "uns", "unser",
    "unsere", "unseren", "unserem", "unserer", "unseres", "ihr", "euch", "euer", "eure", "euren",
    "eurem", "eurer", "eures", "Sie", "Ihnen", "Ihr", "Ihre", "Ihren", "Ihrem", "Ihrer", "Ihres",
    "Ihrs",
];
/// Pronomen der ersten oder zweiten Person, auch am Satzanfang großgeschrieben („Wir …“). Die Großschreibung „Sie“ steht
/// in der Liste selbst; „sie“ bleibt dritte Person. Komplexität O(Länge der Liste).
fn not_third_person(f: &str) -> bool {
    if NICHT_DRITTE_PERSON.contains(&f) {
        return true;
    }
    let mut zeichen = f.chars();
    match zeichen.next() {
        Some(erster) if erster.is_uppercase() => {
            let klein: String = erster.to_lowercase().chain(zeichen).collect();
            NICHT_DRITTE_PERSON.contains(&klein.as_str())
        }
        _ => false,
    }
}

/// Kleingeschriebene Kandidaten-Pronomen: sie sind keine Bezugswörter für ein späteres Pronomen.
const KANDIDATEN_PRONOMEN: &[&str] = &["sie", "ihnen"];
/// Grammatische Form des Pronomens: Dativ (ihnen), Subjekt oder Objekt (sie).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Form {
    Dativ,
    Subjekt,
    Objekt,
}

/// Ergebnis der Satzbauprüfung für sie: Form und das finite Verb des Teilsatzes (leer ohne Verb).
struct Klasse<'a> {
    form: Form,
    verb: &'a str,
}

/// Prüft Zweig (c) für einen Satz. Aufruf nur, wenn die Zweige (a) und (b) keinen Befund gemeldet haben.
/// Komplexität je Pronomen: O(F · K + T), siehe Kopfkommentar.
pub fn check(
    text: &str,
    seg: &Segmentation,
    satz: &Sentence,
    lex: &dyn Lexicon,
    region: Region,
    s: &SentenceView,
    out: &mut Vec<Fund>,
) {
    let Some(regel) = rule_index(REGEL_HOEFLICH) else {
        return;
    };
    let Some(si) = seg
        .sentences
        .iter()
        .position(|x| x.tok_start == satz.tok_start && x.tok_end == satz.tok_end)
    else {
        return;
    };
    let window_from: usize = match si.checked_sub(1).and_then(|j| seg.sentences.get(j)) {
        Some(vorig) => vorig.tok_start as usize,
        None => satz.tok_start as usize,
    };
    for (k, word) in s.worte.iter().enumerate() {
        let Some(class) = klassifiziere(s, k, word.wd.text) else {
            continue;
        };
        let Some(tidx) = token_index(seg, satz, word.wd.start) else {
            continue;
        };
        let lines = lines_before(text, seg, tidx);
        let vok_fenster = vokative(text, seg, window_from, tidx);
        let adressat = |k: usize| {
            vok_fenster
                .iter()
                .any(|v| (v.anfang..=v.namensende).contains(&k))
                || lines
                    .iter()
                    .any(|z| z.formal && (z.erste..=z.letzte).contains(&k))
        };
        // Ausschluss im Fenster: Pluralbezug, Koordination, bei Objekt jedes Nominal. Anredetokens zählen nicht.
        let mut blockiert = false;
        for j in window_from..tidx {
            if adressat(j) {
                continue;
            }
            if plural_reference(text, seg, lex, region, j)
                || koordination(text, seg, j)
                || (class.form == Form::Objekt && nominal_possible(text, seg, lex, region, j))
            {
                blockiert = true;
                break;
            }
        }
        if blockiert {
            continue;
        }
        // Briefkontext: (1) Vokativ am Satzanfang, oder förmliche Anredezeile; (2) Vokativ im selben Satz oder Grußformel.
        let vok_satz = vokative(text, seg, satz.tok_start as usize, tidx);
        let vok_same = vok_satz.first().copied();
        let vok_start = vok_same.filter(|v| {
            (satz.tok_start as usize..v.anfang).all(|j| {
                seg.tokens
                    .get(j)
                    .is_some_and(|t| matches!(t.kind, TokenKind::Punct | TokenKind::Space))
            })
        });
        let anrede = lines
            .iter()
            .rev()
            .find(|z| z.formal && z.letzte < tidx)
            .cloned();
        let brief = vok_start.is_some()
            || (anrede.is_some() && (vok_same.is_some() || greeting_im_text(text, seg)));
        if !brief {
            continue;
        }
        let anker = match (vok_same, &anrede) {
            (Some(v), _) => text_from(text, seg, v.anfang, v.namensende),
            (None, Some(z)) => text_from(text, seg, z.erste, z.last_word),
            (None, None) => continue,
        };
        let replacement = if class.form == Form::Dativ {
            "Ihnen"
        } else {
            "Sie"
        };
        let mut features = vec![
            ev("anchor", anker),
            ev("pronoun", word.wd.text),
            ev("structure", "brief"),
            ev("expected", replacement),
        ];
        if !class.verb.is_empty() {
            features.push(ev("verb", class.verb));
        }
        features.push(ev("bedeutung", "offen"));
        out.push((
            Finding {
                rule: regel,
                start: word.wd.start,
                end: word.wd.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: replacement.to_string(),
                    safety: EditSafety::SuggestOnly,
                }],
                konfidenz: KONF_HINWEIS_BRIEF,
                evidence: features,
            },
            Kind::Hint,
        ));
    }
}

/// Klassifiziert ein kleingeschriebenes Kandidaten-Pronomen im Satz; None, wenn es kein Kandidat ist. Komplexität O(W · K).
fn klassifiziere<'b>(s: &SentenceView<'_, 'b>, k: usize, wort: &str) -> Option<Klasse<'b>> {
    match wort {
        "ihnen" => Some(Klasse {
            form: Form::Dativ,
            verb: "",
        }),
        "sie" => klassifiziere_sie(s, k),
        _ => None,
    }
}

/// Subjekt oder Objekt für „sie“ im Teilsatz. Ein finites Verb nach dem Pronomen entscheidet: nur Plural ergibt Subjekt.
/// Ohne Verb danach: steht das finite Verb davor am Teilsatzanfang, entscheidet es wie oben (Subjekt nur bei Plural);
/// sonst Objekt. Komplexität O(W · K).
fn klassifiziere_sie<'b>(s: &SentenceView<'_, 'b>, k: usize) -> Option<Klasse<'b>> {
    let part = s.worte.get(k)?.part;
    if let Some(v) = s
        .worte
        .iter()
        .skip(k + 1)
        .take_while(|x| x.part == part)
        .find(|x| x.wd.any_finite())
    {
        return if only_plural(v.wd) {
            Some(Klasse {
                form: Form::Subjekt,
                verb: v.wd.text,
            })
        } else {
            None
        };
    }
    match s
        .worte
        .iter()
        .take(k)
        .rev()
        .take_while(|x| x.part == part)
        .find(|x| x.wd.any_finite())
    {
        Some(v) if v.pos == 0 => {
            if only_plural(v.wd) {
                Some(Klasse {
                    form: Form::Subjekt,
                    verb: v.wd.text,
                })
            } else {
                None
            }
        }
        Some(v) => Some(Klasse {
            form: Form::Objekt,
            verb: v.wd.text,
        }),
        None => Some(Klasse {
            form: Form::Objekt,
            verb: "",
        }),
    }
}

/// Alle finiten Lesarten sind Plural (und mindestens eine vorhanden). Komplexität O(K).
fn only_plural(w: &Wd) -> bool {
    let finite: Vec<_> = w.an.iter().filter_map(|a| tags::finite(&a.tag)).collect();
    !w.declared && !w.truncated && !finite.is_empty() && finite.iter().all(|f| f.number == "PLU")
}

/// Tokenindex des Pronomens im Satz über die Byteposition. Komplexität O(T des Satzes).
fn token_index(seg: &Segmentation, satz: &Sentence, start: u32) -> Option<usize> {
    (satz.tok_start as usize..satz.tok_end as usize).find(|&j| {
        seg.tokens
            .get(j)
            .is_some_and(|t| t.start == start && t.kind == TokenKind::Word)
    })
}

/// Text zwischen zwei Tokens (einschließlich). Leer bei ungültigem Span. Komplexität O(Länge).
fn text_from<'a>(text: &'a str, seg: &Segmentation, from: usize, to: usize) -> &'a str {
    match (seg.tokens.get(from), seg.tokens.get(to)) {
        (Some(a), Some(b)) => text.get(a.start as usize..b.end as usize).unwrap_or(""),
        _ => "",
    }
}

/// Das Token j kann ein Pluralbezug für die dritte Person sein: Substantiv, Eigenname oder Pronomen im Plural, Zahlwort,
/// Zahl oder unbekanntes großgeschriebenes Wort. Verben, Artikel und Adjektive zählen nicht. Komplexität O(K).
fn plural_reference(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    j: usize,
) -> bool {
    let Some(t) = seg.tokens.get(j) else {
        return false;
    };
    match t.kind {
        TokenKind::Number => return true,
        TokenKind::Word => {}
        _ => return false,
    }
    let f = form(text, t);
    if not_third_person(f) || KANDIDATEN_PRONOMEN.contains(&f) {
        return false;
    }
    let Some(wd) = analyze(
        text,
        t,
        t.flags & token_flags::SENTENCE_INITIAL != 0,
        lex,
        region,
    ) else {
        return true;
    };
    if wd.truncated {
        return true;
    }
    if wd.declared || wd.an.is_empty() {
        return first_upper(f);
    }
    // Nominale Lesarten im Plural (Substantiv und Eigenname nur großgeschrieben, Pronomen auch klein) und Zahlwörter.
    // Adjektive und Verben zählen nicht; eine kleingeschriebene Form ist kein Substantiv (deutsche Rechtschreibung).
    let gross = first_upper(f);
    let plural: Vec<&str> = wd
        .an
        .iter()
        .map(|a| -> &str { &a.tag })
        .filter(|t| {
            t.starts_with("ZAL")
                || (t.contains(":PLU")
                    && (t.starts_with("PRO") || (gross && tags::any_prefix(t, &["SUB", "EIG"]))))
        })
        .collect();
    if plural.is_empty() {
        return false;
    }
    // Indefinitpronomen als Begleiter eines Substantivs im Singular („vielen Dank“): dann bestimmt das Substantiv die Zahl.
    let only_begleiter = plural.iter().all(|t| t.starts_with("PRO:IND"));
    !(only_begleiter && folgt_singularnomen(text, seg, lex, region, j))
}

/// Das nächste Wort ohne Leerraum nach j ist ein Substantiv und nur im Singular lesbar. Komplexität O(K).
fn folgt_singularnomen(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    j: usize,
) -> bool {
    let Some(n) = naechstes(seg, j) else {
        return false;
    };
    let Some(t) = seg.tokens.get(n) else {
        return false;
    };
    if t.kind != TokenKind::Word {
        return false;
    }
    if !first_upper(text.get(t.start as usize..t.end as usize).unwrap_or("")) {
        return false;
    }
    let Some(wd) = analyze(
        text,
        t,
        t.flags & token_flags::SENTENCE_INITIAL != 0,
        lex,
        region,
    ) else {
        return false;
    };
    if wd.truncated || wd.declared {
        return false;
    }
    let substantive: Vec<_> = wd.an.iter().filter(|a| a.tag.starts_with("SUB")).collect();
    !substantive.is_empty() && substantive.iter().all(|a| !a.tag.contains(":PLU"))
}

/// Das Token j kann eine Nominalform sein (Substantiv, Eigenname, Artikel, Pronomen, Adjektiv, Partizip, Zahlwort) oder ist
/// unbekannt. Komplexität O(K).
fn nominal_possible(
    text: &str,
    seg: &Segmentation,
    lex: &dyn Lexicon,
    region: Region,
    j: usize,
) -> bool {
    let Some(t) = seg.tokens.get(j) else {
        return false;
    };
    match t.kind {
        TokenKind::Number => return true,
        TokenKind::Word => {}
        _ => return false,
    }
    let f = form(text, t);
    if not_third_person(f) {
        return false;
    }
    let Some(wd) = analyze(
        text,
        t,
        t.flags & token_flags::SENTENCE_INITIAL != 0,
        lex,
        region,
    ) else {
        return true;
    };
    if wd.truncated || wd.declared || wd.an.is_empty() {
        return true;
    }
    let gross = first_upper(f);
    wd.an.iter().any(|a| {
        tags::any_prefix(&a.tag, &["ART", "PRO", "ADJ", "PA1", "PA2", "ZAL", "NUM"])
            || (gross && tags::any_prefix(&a.tag, &["SUB", "EIG"]))
    })
}

/// Das Token j ist ein koordinierendes Wort. Komplexität O(1).
fn koordination(text: &str, seg: &Segmentation, j: usize) -> bool {
    seg.tokens
        .get(j)
        .is_some_and(|t| t.kind == TokenKind::Word && KOORDINATION.contains(&form(text, t)))
}
