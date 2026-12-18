// W7-GrammatikEngine Paket 18 Teil B (Schreibung, Lernerkorpora), vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36).
// OG-DE-ORTHO-0053 (RW 2024 § 39, § 36, Wörterverzeichnis): feste Fügungen, die zusammen- oder getrennt gehören:
//   a) „wieviel“/„wieviele“ werden getrennt geschrieben („wie viel“, „wie viele“); „wievielte“ bleibt.
//   b) Präposition + „einander“ wird zusammengeschrieben („mit einander“ wird „miteinander“).
//   c) Zahlwort + kleingeschriebenes „mal“ getrennt: „zwei mal“ ist weder „zweimal“ noch „zwei Mal“ (beide Schreibungen als Vorschläge).
// OG-DE-ORTHO-0054 (RW 2024 § 34, Verbzusatz): Verbzusatz + Infinitiv nach einem Modalverb im Teilsatz wird zusammengeschrieben („Ich will früh auf stehen“ wird
//   „aufstehen“) und „zu“ + Partizip II nach „haben“/„sein“ („zu gemacht“ wird „zugemacht“), wenn das Lexikon die Form mit dem Lemma Zusatz + Verb kennt.
//   Verbzusatz + „zu“ + Infinitiv („teil zu nehmen“) meldet VERB-0005.
// OG-DE-GROSS-0001 (RW 2024 § 57): „das“ + Superlativ am Teilsatzende nach Verben des Wünschens, Hoffens und Gebens ist substantiviert („Ich wünsche dir das
//   Beste“): Großschreibung (wahrscheinlicher Fehler; Ellipse „Welches Auto? Das beste.“ bleibt still).
// OG-DE-GROSS-0002 (RW 2024 § 54): das erste Wort eines Prüftextes ist kleingeschrieben, steht aber am Satzanfang (Pronomen oder Artikel + Nomen), wenn der
//   Satz mit . ! ? endet. Der Kern kennt Abschnittsgrenzen nicht von Textanfängen; deshalb nur wahrscheinlicher Fehler.
// Komplexität je Satz: O(W) mit wenigen Lexikonaufrufen an Kandidatenstellen.
use super::{gross, starts_klein, Fund, Sicht};
use crate::contract::{EditSafety, Kind, Lexicon, Region, Replacement, Sentence};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

const ID_0053: &str = "OG-DE-ORTHO-0053";
const ID_0054: &str = "OG-DE-ORTHO-0054";
const ID_GROSS_0001: &str = "OG-DE-GROSS-0001";
const ID_GROSS_0002: &str = "OG-DE-GROSS-0002";

fn match_kind(
    id: &str,
    start: u32,
    end: u32,
    replacement: &[(&str, EditSafety)],
    konf: u16,
    evidence: Vec<(String, String)>,
    kind: Kind,
) -> Option<Fund> {
    let regel = rule_index(id)?;
    let repl = replacement
        .iter()
        .map(|(v, s)| Replacement {
            value: (*v).to_string(),
            safety: *s,
        })
        .collect();
    Some((
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl,
            konfidenz: konf,
            evidence,
        },
        kind,
    ))
}

fn found_match(
    id: &str,
    start: u32,
    end: u32,
    ersatz: &[(&str, EditSafety)],
    konf: u16,
    evidence: Vec<(String, String)>,
) -> Option<Fund> {
    match_kind(id, start, end, ersatz, konf, evidence, Kind::Error)
}

fn one_liner(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize) == Some(" ")
}

/// Einschlägige Präpositionen für „…einander“.
const EINANDER_PRP: &[&str] = &[
    "an", "auf", "aus", "bei", "durch", "für", "gegen", "hinter", "in", "mit", "nach", "neben",
    "über", "um", "unter", "von", "vor", "zu", "zwischen",
];
const ZAHLWORT_MAL: &[&str] = &[
    "ein", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf",
    "zwölf", "hundert", "tausend",
];
/// Verben, nach denen „das“ + Superlativ substantiviert ist.
const WUNSCH_LEMMA: &[&str] = &[
    "wünschen",
    "hoffen",
    "erhoffen",
    "erwarten",
    "geben",
    "tun",
    "versuchen",
    "bieten",
    "wollen",
];

/// Der Prüfabschnitt zeigt die Schreibung vor 1996 ("daß", "muß", "Thür" …): dort sind "an einander", "wieviel" und "zwei mal" zulässig. O(Abschnitt).
fn old_spelling(text: &str) -> bool {
    crate::rules::document::old_spelling_lowercase(text)
}

pub fn check(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    satz: &Sentence,
    s: &Sicht,
    out: &mut Vec<Fund>,
) {
    let n = s.worte.len();
    let mut old: Option<bool> = None;
    for i in 0..n {
        let w = s.worte[i].wd;
        if w.declared || w.truncated || w.number {
            continue;
        }
        let kl = w.lower();
        // a) wieviel / wieviele
        if matches!(kl.as_ref(), "wieviel" | "wieviele") {
            if *old.get_or_insert_with(|| old_spelling(text)) {
                continue;
            }
            let target = if kl.as_ref() == "wieviel" {
                "wie viel"
            } else {
                "wie viele"
            };
            let ersatz = if w.first_upper() {
                gross(target)
            } else {
                target.to_string()
            };
            // "wieviel" ist in der Schreibung nach 1996 (Duden) als Variante belegt; Hinweis, nie Fehler.
            if let Some(f) = match_kind(
                ID_0053,
                w.start,
                w.end,
                &[(&ersatz, EditSafety::MultiToken)],
                850,
                vec![
                    ev("anchor", w.text),
                    ev("expected", &ersatz),
                    ev("structure", "wie-viel"),
                ],
                Kind::Hint,
            ) {
                out.push(f);
            }
            continue;
        }
        let Some(nx) = s.worte.get(i + 1).map(|x| x.wd) else {
            continue;
        };
        if nx.declared || nx.truncated || !one_liner(text, w, nx) {
            continue;
        }
        // b) Präposition + einander
        if EINANDER_PRP.contains(&kl.as_ref())
            && nx.text == "einander"
            && !w.first_upper()
            && !*old.get_or_insert_with(|| old_spelling(text))
        {
            let ziel = format!("{}einander", kl);
            if let Some(f) = found_match(
                ID_0053,
                w.start,
                nx.end,
                &[(&ziel, EditSafety::MultiToken)],
                900,
                vec![
                    ev("anchor", &format!("{} {}", w.text, nx.text)),
                    ev("expected", &ziel),
                    ev("structure", "einander"),
                ],
            ) {
                out.push(f);
            }
            continue;
        }
        // c) Zahlwort + mal
        if ZAHLWORT_MAL.contains(&kl.as_ref())
            && nx.text == "mal"
            && i > 0
            && !*old.get_or_insert_with(|| old_spelling(text))
        {
            let zus = format!("{}mal", kl);
            let ersatz = if w.first_upper() { gross(&zus) } else { zus };
            let getr = format!("{} Mal", w.text);
            if let Some(f) = found_match(
                ID_0053,
                w.start,
                nx.end,
                &[
                    (&ersatz, EditSafety::MultiToken),
                    (&getr, EditSafety::SuggestOnly),
                ],
                850,
                vec![
                    ev("anchor", &format!("{} {}", w.text, nx.text)),
                    ev("expected", &ersatz),
                    ev("structure", "zahl-mal"),
                ],
            ) {
                out.push(f);
            }
            continue;
        }
    }
    gross_superlativ(s, out);
    textanfang_klein(text, satz, out);
    addition_modal_partizip(text, lex, region, s, out);
}

/// OG-DE-ORTHO-0054, zweiter Zweig: Verbzusatz + Infinitiv nach einem Modalverb im Teilsatz („Ich will früh auf stehen“) und "zu" + Partizip II nach
/// "haben"/"sein" („Sie hat das Fenster zu gemacht") werden zusammengeschrieben, wenn das Lexikon die zusammengeschriebene Form mit dem Lemma Zusatz + Verb kennt.
fn addition_modal_partizip(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
) {
    const ZUSATZ: &[&str] = &[
        "ab", "an", "auf", "aus", "bei", "ein", "fort", "mit", "nach", "vor", "weg", "zurück",
        "teil", "heim", "raus", "rein", "rauf", "runter", "zu",
    ];
    for &(a, b) in &s.parts {
        for i in a..b.saturating_sub(1) {
            let w = s.worte[i].wd;
            let n = s.worte[i + 1].wd;
            let kl = w.lower();
            if w.declared
                || n.declared
                || w.first_upper()
                || n.first_upper()
                || !ZUSATZ.contains(&kl.as_ref())
                || !one_liner(text, w, n)
            {
                continue;
            }
            // "von unten an dienen", "von da an", "ab jetzt an": der Zusatz gehört zu einer Orts- oder Zeitangabe, nicht zum Verb.
            if i > a
                && (matches!(
                    &*s.worte[i - 1].wd.lower(),
                    "unten"
                        | "oben"
                        | "vorn"
                        | "vorne"
                        | "hinten"
                        | "innen"
                        | "außen"
                        | "heute"
                        | "jetzt"
                        | "dort"
                        | "hier"
                        | "da"
                        | "nun"
                        | "dann"
                        | "ab"
                        | "von"
                        | "bis"
                ) || s.worte[i - 1].wd.has_tag(|t| t.starts_with("PRP")))
            {
                continue;
            }
            let hilf = s.worte[a..i].iter().any(|x| {
                x.wd.an.iter().any(|y| {
                    matches!(&*y.lemma, "haben" | "sein")
                        && tags::finite(&y.tag).is_some()
                        && !x.wd.first_upper()
                })
            });
            let modal = s.worte[a..i].iter().any(|x| {
                x.wd.an
                    .iter()
                    .any(|y| y.tag.starts_with("VER:MOD:") && tags::finite(&y.tag).is_some())
            });
            let (ok, ziel) = if kl.as_ref() == "zu" {
                (
                    hilf && n.has_tag(|t| t.starts_with("PA2") || t.starts_with("VER:PA2")),
                    format!("zu{}", n.lower()),
                )
            } else {
                (
                    modal && n.has_tag(tags::ver_inf),
                    format!("{}{}", kl, n.lower()),
                )
            };
            if !ok {
                continue;
            }
            // Das Lexikon kennt die Form mit passendem Lemma (Zusatz + Verb).
            let wa = lex.analyze(&ziel, false, region);
            let attested = n.an.iter().any(|v| {
                let gesucht = format!("{}{}", kl, v.lemma);
                wa.candidates
                    .iter()
                    .any(|c| c.tag.starts_with("VER") || c.tag.starts_with("PA2"))
                    && wa.candidates.iter().any(|c| *c.lemma == *gesucht)
            });
            if !attested {
                continue;
            }
            if out.iter().any(|(b, _)| b.start < n.end && w.start < b.end) {
                continue;
            }
            if let Some(f) = found_match(
                ID_0054,
                w.start,
                n.end,
                &[(&ziel, EditSafety::MultiToken)],
                850,
                vec![
                    ev("anchor", &format!("{} {}", w.text, n.text)),
                    ev("expected", &ziel),
                    ev("structure", "zusatz-modal-partizip"),
                ],
            ) {
                out.push(f);
            }
        }
    }
}

/// OG-DE-GROSS-0001: „das“ + Superlativ am Teilsatzende nach einem Wunsch- oder Gebeverb.
fn gross_superlativ(s: &Sicht, out: &mut Vec<Fund>) {
    for &(a, b) in &s.parts {
        if b < a + 3 {
            continue;
        }
        let w = s.worte[b - 1].wd;
        let d = s.worte[b - 2].wd;
        if w.declared
            || w.number
            || !starts_klein(w.text)
            || d.text != "das"
            || !w.an.iter().any(|x| x.tag.contains(":SUP"))
            || w.an.iter().any(|x| x.tag.starts_with("VER"))
        {
            continue;
        }
        if !w.an.iter().all(|x| x.tag.starts_with("ADJ")) {
            continue;
        }
        // Verb des Wünschens, Hoffens, Gebens im Teilsatz vor „das“; Ellipse ohne Verb („Das beste.“) bleibt still.
        let verb = s.worte[a..b - 2].iter().any(|x| {
            !x.wd.declared
                && x.wd
                    .an
                    .iter()
                    .any(|y| WUNSCH_LEMMA.contains(&&*y.lemma) && tags::finite(&y.tag).is_some())
        });
        if !verb {
            continue;
        }
        let ersatz = gross(w.text);
        if let Some(f) = found_match(
            ID_GROSS_0001,
            w.start,
            w.end,
            &[(&ersatz, EditSafety::SingleToken)],
            850,
            vec![
                ev("anchor", w.text),
                ev("expected", &ersatz),
                ev("structure", "das-superlativ"),
            ],
        ) {
            out.push(f);
        }
    }
}

/// OG-DE-GROSS-0002: kleingeschriebenes erstes Wort des Prüftextes (Personalpronomen oder Artikel vor Nomen), Satz mit Satzschlusszeichen. Text-basiert, weil kurze
/// Anführungen („ich komme später“) in der Wortsicht fehlen.
fn textanfang_klein(text: &str, satz: &Sentence, out: &mut Vec<Fund>) {
    let start = satz.start as usize;
    let Some(s) = text.get(start..satz.end as usize) else {
        return;
    };
    if !text[..start].chars().all(char::is_whitespace)
        || !matches!(char::from_u32(satz.terminal), Some('.' | '!' | '?'))
    {
        return;
    }
    let lead = s.len() - s.trim_start_matches(['„', '»', '"', '‚', '‹', ' ']).len();
    let rest = &s[lead..];
    let word: String = rest.chars().take_while(|c| c.is_alphabetic()).collect();
    if word.is_empty() || !word.chars().next().is_some_and(char::is_lowercase) {
        return;
    }
    let after = rest[word.len()..].trim_start();
    let sequence: String = after.chars().take_while(|c| c.is_alphabetic()).collect();
    let pron =
        matches!(word.as_str(), "ich" | "wir" | "du" | "er" | "es" | "man") && !sequence.is_empty();
    let art = matches!(word.as_str(), "der" | "die" | "das" | "ein" | "eine")
        && sequence.chars().next().is_some_and(char::is_uppercase);
    if !(pron || art) || !rest[word.len()..].contains(char::is_alphabetic) {
        return;
    }
    // Chat lines and consistent lower case writing are a style device (same exemption as OG-DE-ORTHO-0001).
    if super::lowercase_style_text(text, start + lead, &word) {
        return;
    }
    let ersatz = gross(&word);
    let from = (start + lead) as u32;
    if let Some(f) = found_match(
        ID_GROSS_0002,
        from,
        from + word.len() as u32,
        &[(&ersatz, EditSafety::SingleToken)],
        850,
        vec![
            ev("anchor", &word),
            ev("expected", &ersatz),
            ev("structure", "textanfang"),
        ],
    ) {
        out.push(f);
    }
}
