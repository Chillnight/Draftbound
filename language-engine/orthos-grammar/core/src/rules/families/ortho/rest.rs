// W7-GrammatikEngine RK24-REST (RK24-REST-LOKAL-LEITFADEN, Stufe B), vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36).
// Kleine Konstrukte aus den lokal baubaren Resten des Katalogs, jeweils über Lesarten und Nachbarschaft, ohne Wortausnahmen:
//   OG-DE-KONGRUENZ-0061 (E): prädikatives Adjektiv mit Flexionsendung nach sein, werden, bleiben, wirken, scheinen, klingen
//        („Die Nacht war kalte“, „Die Preise bleiben stabilen“). Komparative (-er) sind ausgenommen, ebenso Mengen-, Zahl- und
//        Demonstrativwörter; das Wort darf keine Prädikativ-, Adverb- oder Nomenlesart haben, die Grundform muss als Prädikativ
//        im Lexikon stehen, und danach folgt kein Nomen (sonst Ellipse oder Attribut).
//   OG-DE-ORTHO-0091 (E?): Determinativ + Ziffern + Nomen + Nomen ohne Bindestriche („ein 50 Euro Schein“ wird „ein 50-Euro-Schein“).
//   OG-DE-ORTHO-0092 (E?): Determinativ + Bindestrichwort aus großgeschriebenen Teilen + Nomen („der Erste-Hilfe Kurs“ wird „Erste-Hilfe-Kurs“).
//   OG-DE-KOMMA-0096 (E): „Ja“ oder „Nein“ am Satzanfang, danach unmittelbar Personalpronomen oder Artikel: Komma nach der Antwortpartikel.
//   OG-DE-VERB-0075 (E): „Wenn“ + Konjunktiv-II-Hilfs- oder Modalverb am Satzanfang („Wenn hätte er gewusst“): gemeint ist der
//        uneingeleitete Konditionalsatz („Hätte er gewusst“).
// Teilsätze mit direkter Rede: die Rede-Ausnahmen (rede.rs) gelten wie im Modus PA; sonst laufen die Konstrukte in Rede und Erzähltext gleich.
use super::{eine_lesart, Fund, Sicht};
use crate::contract::{token_flags, EditSafety, Kind, Lexicon, Region, Replacement};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

const KONF_E: u16 = 900;
const KONF_WAHRSCHEINLICH: u16 = 880;

/// Verben, die ein prädikatives Adjektiv (Subjektsprädikativ) nehmen.
const KOPULA: &[&str] = &["bleiben", "klingen", "scheinen", "sein", "werden", "wirken"];
/// Adjektive, die als Mengen-, Zahl-, Demonstrativ- oder Ordnungswort auch mit Endung allein stehen können („Es sind viele“, „ist folgendes“).
const KEIN_PRAEDIKATIV: &[&str] = &[
    "all",
    "ander",
    "beid",
    "einig",
    "etlich",
    "folgend",
    "gleich",
    "jed",
    "manch",
    "mehrer",
    "restlich",
    "sämtlich",
    "selb",
    "solch",
    "übrig",
    "viel",
    "wenig",
    "weiter",
    "ganz",
    "halb",
    "gesamt",
    "erst",
    "letzt",
    "nächst",
    "vorig",
    "jen",
    "dies",
    "welch",
    // Adverbial gebrauchte Formen auf -e („lange“, „gerne“, „stille“, „nahe“, „ferne“, „weite“, „bange“): in prädikativer Stellung meist Adverb.
    "lang",
    "gern",
    "still",
    "nah",
    "fern",
    "weit",
    "bang",
];
/// Wörter, nach denen ein Nebensatz oder eine Koordination beginnt (das Adjektiv steht dann am Teilsatzende).
const KONJ_NACH: &[&str] = &[
    "als", "bevor", "bis", "damit", "dass", "daß", "denn", "ehe", "falls", "indem", "nachdem",
    "ob", "obwohl", "seit", "sobald", "sodass", "solange", "sondern", "während", "weil", "wenn",
    "wie", "aber", "doch",
];
const NEBENORDNEND: &[&str] = &["und", "oder", "sowie", "beziehungsweise", "bzw"];
/// Determinative vor Zahl-Nomen-Verbindungen und Bindestrichwörtern.
const DETERMINATIV: &[&str] = &[
    "ein", "eine", "einen", "einem", "einer", "eines", "der", "die", "das", "dem", "den", "des",
    "kein", "keine", "keinen", "keinem", "keiner", "keines", "dieser", "diese", "dieses", "diesem",
    "diesen", "jeder", "jede", "jedes", "jedem", "jeden", "mein", "meine", "meinen", "meinem",
    "meiner", "dein", "deine", "seine", "sein", "seinen", "seinem", "unser", "unsere", "ihre",
    "ihr", "ihren", "ihrem", "euer",
];
/// Mengenwörter, die mit einer Ziffer eine Mengenangabe bilden („300 Millionen Einwohner“, „20 Stück Zigaretten“).
const MENGENNOMEN: &[&str] = &[
    "Million",
    "Millionen",
    "Milliarde",
    "Milliarden",
    "Billion",
    "Billionen",
    "Tausend",
    "Hundert",
    "Dutzend",
    "Prozent",
    "Paar",
    "Stück",
];
const MONATE: &[&str] = &[
    "Januar",
    "Februar",
    "März",
    "April",
    "Mai",
    "Juni",
    "Juli",
    "August",
    "September",
    "Oktober",
    "November",
    "Dezember",
];
/// Personalpronomen und Artikel, die nach „Ja“ oder „Nein“ einen neuen Satz beginnen („du“ und „ihr“ fehlen: „Ach du meine Güte“, „Oh ihr Götter“ sind Ausrufe).
const NACH_ANTWORT: &[&str] = &[
    "ich", "er", "sie", "es", "wir", "man", "das", "dies", "der", "die", "den", "dem", "ein",
    "eine", "mein", "meine", "dein", "deine", "sein", "seine", "unser", "unsere",
];
/// Artikel und Possessive dahinter (außerhalb der Rede; die Pronomen deckt OG-DE-KOMMA-0026 ab).
const NACH_ARTIKEL: &[&str] = &[
    "der", "die", "den", "dem", "ein", "eine", "mein", "meine", "dein", "deine", "sein", "seine",
    "unser", "unsere",
];
/// Konjunktiv-II-Hilfs- und Modalverben des uneingeleiteten Konditionalsatzes.
const KONDITIONAL_VERBEN: &[&str] = &[
    "hätte", "hätten", "wäre", "wären", "könnte", "könnten", "müsste", "müssten", "dürfte",
    "dürften", "würde", "würden", "wüsste", "wüssten",
];

fn gross_like(original: &str, neu: &str) -> String {
    if original.chars().next().is_some_and(char::is_uppercase) {
        let mut c = neu.chars();
        c.next().map_or_else(String::new, |e| {
            e.to_uppercase().collect::<String>() + c.as_str()
        })
    } else {
        neu.to_string()
    }
}

fn found_match(
    id: &str,
    start: u32,
    end: u32,
    replacement: Option<(String, EditSafety)>,
    insertion: u32,
    konf: u16,
    evidence: Vec<(String, String)>,
) -> Option<Fund> {
    let regel = rule_index(id)?;
    let b = Finding {
        rule: regel,
        start,
        end,
        insertion,
        related: Vec::new(),
        repl: replacement
            .into_iter()
            .map(|(value, safety)| Replacement { value, safety })
            .collect(),
        konfidenz: konf,
        evidence,
    };
    Some((b, Kind::Error))
}

fn already(out: &[Fund], start: u32, end: u32) -> bool {
    out.iter().any(|(b, _)| b.start < end && start < b.end)
}

fn rede_word(s: &Sicht, i: usize) -> bool {
    s.worte[i].flags & token_flags::IN_SPEECH != 0
}

/// Rede-Ausnahme (Modus PA): Elision, Apostroph oder Wort der Rede-Ausnahmeliste.
fn rede_exception(text: &str, w: &Wd) -> bool {
    crate::rules::rede::exception_word(&w.lower()) || crate::rules::rede::apostroph_elision(text, w)
}

fn gap<'t>(text: &'t str, a: &Wd, b: &Wd) -> &'t str {
    text.get(a.end as usize..b.start as usize).unwrap_or("?")
}

fn simple_getrennt(text: &str, a: &Wd, b: &Wd) -> bool {
    gap(text, a, b) == " "
}

fn only_adverb(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| a.tag.starts_with("ADV") || a.tag.starts_with("NEG") || a.tag.starts_with("PTK"))
        && w.an.iter().all(|a| {
            a.tag.starts_with("ADV")
                || a.tag.starts_with("NEG")
                || a.tag.starts_with("PTK")
                || a.tag.starts_with("KON:NEB")
        })
}

/// Unbekanntes großgeschriebenes Wort mitten im Satz (Kompositum, Name): wird als Nomen gelesen.
fn unbekanntes_nomen(w: &Wd) -> bool {
    w.first_upper()
        && w.an.is_empty()
        && !w.declared
        && !w.number
        && w.text.chars().all(char::is_alphabetic)
}

fn kopula(w: &Wd) -> bool {
    let fin: Vec<_> =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .collect();
    !fin.is_empty() && fin.iter().all(|a| KOPULA.contains(&&*a.lemma)) && !w.first_upper()
}

/// Grundform des prädikativ gebrauchten Adjektivs, wenn das Wort in allen Lesarten eine gebeugte Adjektiv- oder Partizipform (oder, nach einer
/// Kopula, eine finite Verbform) ist, die Form genau „Grundform + Endung“ lautet und die Grundform als Prädikativ im Lexikon steht.
fn grundform(lex: &dyn Lexicon, region: Region, w: &Wd) -> Option<String> {
    if w.declared || w.truncated || w.elided || w.number || w.first_upper() || w.an.is_empty() {
        return None;
    }
    let low = w.lower().to_string();
    let ending = ["es", "en", "em", "e"]
        .into_iter()
        .find(|e| low.ends_with(e))?;
    let gebeugt = |t: &str| {
        (t.starts_with("ADJ:") && !t.starts_with("ADJ:PRD"))
            || (t.starts_with("PA2:") && !t.starts_with("PA2:PRD"))
    };
    if !w.an.iter().all(|a| {
        gebeugt(&a.tag)
            || (a.tag.starts_with("VER:")
                && (tags::finite(&a.tag).is_some() || a.tag.starts_with("VER:IMP")))
    }) {
        return None;
    }
    let mut lemmas: Vec<&str> =
        w.an.iter()
            .filter(|a| gebeugt(&a.tag))
            .map(|a| &*a.lemma)
            .collect();
    lemmas.sort_unstable();
    lemmas.dedup();
    let [lemma] = lemmas.as_slice() else {
        return None;
    };
    let lemma = *lemma;
    if low != format!("{lemma}{ending}")
        || lemma.chars().count() < 3
        || KEIN_PRAEDIKATIV.contains(&lemma)
    {
        return None;
    }
    let steht_praedikativ = lex
        .analyze(lemma, false, region)
        .candidates
        .iter()
        .any(|c| {
            &*c.lemma == lemma && (c.tag.starts_with("ADJ:PRD") || c.tag.starts_with("PA2:PRD"))
        });
    steht_praedikativ.then(|| lemma.to_string())
}

/// Wort beginnt eine Nominalgruppe (Artikel, Possessiv, gebeugtes Adjektiv, Nomen).
fn np_start(w: &Wd) -> bool {
    (w.first_upper() && eine_lesart(w, |t| t.starts_with("SUB") || t.starts_with("EIG")))
        || eine_lesart(w, |t| {
            t.starts_with("ART")
                || t.starts_with("PRO:POS")
                || t.starts_with("PRO:IND")
                || t.starts_with("PRO:DEM")
                || (t.starts_with("ADJ:") && !t.starts_with("ADJ:PRD"))
                || (t.starts_with("PA2:") && !t.starts_with("PA2:PRD"))
                || t.starts_with("PA1:")
                || t.starts_with("ZAL")
        })
}

fn to_komma_or_satzende(text: &str, s: &Sicht, i: usize) -> bool {
    let w = s.worte[i].wd;
    let Some(after) = s.worte.get(i + 1) else {
        // Satzende ohne Folgewort: nur mit Satzzeichen unmittelbar dahinter (kein Zeilen- oder Absatzumbruch mitten im Satz).
        return text.get(w.end as usize..).is_some_and(|r| {
            r.trim_start_matches([' ', '\t']).starts_with([
                '.', '!', '?', '…', ';', ':', ',', '"', '“', '”', ')', '»', '«',
            ])
        });
    };
    let g = gap(text, w, after.wd);
    // Ein Komma vor einem weiteren Attribut oder Nomen setzt die Nominalgruppe fort („kalte, regnerische Tage“).
    if g.contains(',') && np_start(after.wd) {
        return false;
    }
    g.chars().any(|c| ",;:.!?)…\"“”«»‚‘".contains(c))
}

/// Das Teilsatzende hinter dem Adjektiv an Index `i`: Satzzeichen, Nebensatz-/Koordinationswort, finites Verb oder Präposition; kein Nomen.
fn adjektiv_am_end(text: &str, s: &Sicht, i: usize) -> bool {
    if to_komma_or_satzende(text, s, i) {
        return true;
    }
    let Some(n) = s.worte.get(i + 1).map(|x| x.wd) else {
        return false;
    };
    let nl = n.lower();
    if NEBENORDNEND.contains(&nl.as_ref()) {
        return match s.worte.get(i + 2).map(|x| x.wd) {
            None => true,
            Some(m) => !np_start(m),
        };
    }
    if KONJ_NACH.contains(&nl.as_ref()) {
        return true;
    }
    false
}

/// OG-DE-KONGRUENZ-0061.
fn praedikatives_adjektiv(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    out: &mut Vec<Fund>,
) {
    // Dokumente in starker Altschreibung kennen das gebeugte Prädikativ als poetische Form („das Jetzt ist helle“): Epochenerkennung wie in RK24-P13R.
    if super::p13subst::altschreibung_stark(text) {
        return;
    }
    for &(a, b) in &s.parts {
        for i in a..b {
            let w = s.worte[i].wd;
            let Some(base) = grundform(lex, region, w) else {
                continue;
            };
            // Kopula davor: nur Adverbien oder eine Präpositionalgruppe (ohne Artikel-Adjektiv-Fortsetzung) dazwischen.
            let mut j = i;
            let mut kop: Option<usize> = None;
            while j > a && i - j < 7 {
                let v = s.worte[j - 1].wd;
                if kopula(v) {
                    kop = Some(j - 1);
                    break;
                }
                j -= 1;
            }
            let Some(k) = kop else {
                // Koordination mit einem ungebeugten Adjektiv: „sprach leise und deutliche“ (Adverbialadjektiv, kein Nomen dahinter).
                if i >= 3
                    && NEBENORDNEND.contains(&s.worte[i - 1].wd.lower().as_ref())
                    && i - 3 >= a
                {
                    let (g, v) = (s.worte[i - 2].wd, s.worte[i - 3].wd);
                    let ungebeugt = !g.first_upper()
                        && eine_lesart(g, |t| t.starts_with("ADJ:PRD"))
                        && g.an.iter().all(|x| x.tag.starts_with("ADJ"))
                        && g.an.iter().any(|x| g.lower() == x.lemma.to_lowercase());
                    let verb = !v.first_upper()
                        && !v.an.is_empty()
                        && v.an.iter().all(|x| x.tag.starts_with("VER:"))
                        && v.an.iter().any(|x| tags::finite(&x.tag).is_some())
                        && !kopula(v);
                    if ungebeugt
                        && verb
                        && adjektiv_am_end(text, s, i)
                        && !already(out, w.start, w.end)
                        && !(rede_word(s, i) && rede_exception(text, w))
                    {
                        let ersatz = gross_like(w.text, &base);
                        out.extend(found_match(
                            "OG-DE-KONGRUENZ-0061",
                            w.start,
                            w.end,
                            Some((ersatz.clone(), EditSafety::SingleToken)),
                            NO_INSERTION,
                            KONF_WAHRSCHEINLICH,
                            vec![
                                ev("adjective", w.text),
                                ev("verb", v.text),
                                ev("expected", &ersatz),
                            ],
                        ));
                    }
                }
                continue;
            };
            let middle: Vec<&Wd> = s.worte[k + 1..i].iter().map(|x| x.wd).collect();
            let allowed = |x: &&Wd| {
                only_adverb(x)
                    || unbekanntes_nomen(x)
                    || x.number
                    || eine_lesart(x, |t| {
                        t.starts_with("PRP")
                            || t.starts_with("ART")
                            || t.starts_with("SUB")
                            || t.starts_with("EIG")
                            || t.starts_with("PRO")
                            || t.starts_with("ZAL")
                            || (t.starts_with("ADJ:") && !t.starts_with("ADJ:PRD"))
                    })
            };
            if !middle.iter().all(allowed) {
                continue;
            }
            let eigentlich: Vec<&&Wd> = middle.iter().filter(|x| !only_adverb(x)).collect();
            if !eigentlich.is_empty() {
                let has_praep = eigentlich
                    .iter()
                    .any(|x| x.an.iter().all(|a| a.tag.starts_with("PRP")) && !x.an.is_empty());
                // Die Präpositionalgruppe endet auf ein Nomen oder ein Personalpronomen, nie auf einen Artikel („in dem traurigen“, „von den alten“).
                let closing_nomen = eigentlich.last().is_some_and(|x| {
                    !eine_lesart(x, |t| t.starts_with("ART"))
                        && (unbekanntes_nomen(x)
                            || (x.first_upper()
                                && eine_lesart(x, |t| {
                                    t.starts_with("SUB") || t.starts_with("EIG")
                                }))
                            || matches!(
                                &*x.lower(),
                                "mir"
                                    | "dir"
                                    | "ihm"
                                    | "ihr"
                                    | "uns"
                                    | "euch"
                                    | "ihnen"
                                    | "ihn"
                                    | "mich"
                                    | "dich"
                            ))
                });
                if !has_praep || !closing_nomen || eigentlich.len() > 4 {
                    continue;
                }
            }
            // Das Wort davor (nach den Adverbien) darf kein Artikel oder Adjektiv sein (Ellipse „ist eine große“): durch die Prüfung oben gesichert.
            if !adjektiv_am_end(text, s, i) {
                continue;
            }
            // Rede-Ausnahmen (Modus PA).
            if (rede_word(s, i) || rede_word(s, k))
                && (rede_exception(text, w) || rede_exception(text, s.worte[k].wd))
            {
                continue;
            }
            if already(out, w.start, w.end) {
                continue;
            }
            let ersatz = gross_like(w.text, &base);
            out.extend(found_match(
                "OG-DE-KONGRUENZ-0061",
                w.start,
                w.end,
                Some((ersatz.clone(), EditSafety::SingleToken)),
                NO_INSERTION,
                KONF_E,
                vec![
                    ev("adjective", w.text),
                    ev("verb", s.worte[k].wd.text),
                    ev("expected", &ersatz),
                ],
            ));
        }
    }
}

fn nomen_gross(w: &Wd) -> bool {
    w.first_upper()
        && !w.declared
        && (eine_lesart(w, |t| t.starts_with("SUB")) || w.an.is_empty())
        && w.text.chars().skip(1).all(|c| c.is_alphabetic())
}

/// OG-DE-ORTHO-0091: Determinativ, Ziffern, Nomen, Nomen ohne Bindestriche.
fn number_nomen_nomen(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    for i in 1..s.worte.len().saturating_sub(2) {
        let (d, z, n1, n2) = (
            s.worte[i - 1].wd,
            s.worte[i].wd,
            s.worte[i + 1].wd,
            s.worte[i + 2].wd,
        );
        if !DETERMINATIV.contains(&d.lower().as_ref())
            || !z.number
            || z.text.is_empty()
            || !z.text.chars().all(|c| c.is_ascii_digit())
        {
            continue;
        }
        if z.text.len() == 4
            || z.text.starts_with('0')
            || !simple_getrennt(text, d, z)
            || !simple_getrennt(text, z, n1)
            || !simple_getrennt(text, n1, n2)
        {
            continue;
        }
        if !nomen_gross(n1)
            || !nomen_gross(n2)
            || MONATE.contains(&n1.text)
            || MENGENNOMEN.contains(&n1.text)
            || eine_lesart(n2, |t| t.starts_with("EIG"))
        {
            continue;
        }
        // Mengenangabe vor einem Pluralnomen („300 Millionen Einwohnern“): kein Kompositum.
        if !n2.an.is_empty()
            && n2
                .an
                .iter()
                .filter(|a| a.tag.starts_with("SUB"))
                .all(|a| a.tag.contains(":PLU"))
        {
            continue;
        }
        // Dahinter folgt kein weiteres Nomen (längere Namen oder Reihen).
        if let Some(n3) = s.worte.get(i + 3) {
            if simple_getrennt(text, n2, n3.wd) && n3.wd.first_upper() {
                continue;
            }
        }
        if (rede_word(s, i) || rede_word(s, i + 1))
            && [d, z, n1, n2].iter().any(|x| rede_exception(text, x))
        {
            continue;
        }
        let ersatz = format!("{}-{}-{}", z.text, n1.text, n2.text);
        if already(out, z.start, n2.end) {
            continue;
        }
        out.extend(found_match(
            "OG-DE-ORTHO-0091",
            z.start,
            n2.end,
            Some((ersatz.clone(), EditSafety::MultiToken)),
            NO_INSERTION,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", &text[z.start as usize..n2.end as usize]),
                ev("expected", &ersatz),
                ev("structure", "zahl-nomen-nomen"),
            ],
        ));
    }
}

/// OG-DE-ORTHO-0092: Determinativ, Bindestrichwort aus großgeschriebenen Teilen, Nomen mit Leerzeichen.
fn bindestrich_durchkopplung(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    out: &mut Vec<Fund>,
) {
    for i in 1..s.worte.len().saturating_sub(1) {
        let (d, h, n) = (s.worte[i - 1].wd, s.worte[i].wd, s.worte[i + 1].wd);
        if !DETERMINATIV.contains(&d.lower().as_ref())
            || !simple_getrennt(text, d, h)
            || !simple_getrennt(text, h, n)
        {
            continue;
        }
        if h.declared || h.number || eine_lesart(h, |t| t.starts_with("EIG")) {
            continue;
        }
        let parts: Vec<&str> = h.text.split('-').collect();
        if parts.len() < 2
            || !parts.iter().all(|t| {
                t.chars().count() >= 2
                    && t.chars().next().is_some_and(char::is_uppercase)
                    && t.chars().all(char::is_alphabetic)
            })
        {
            continue;
        }
        // Das Folgenomen ist ein bekanntes Nomen (kein Name), und das Bindestrichwort endet nicht auf einen Herkunftsadjektiv-, Genitiv- oder Namensteil.
        if !nomen_gross(n) || n.an.is_empty() || eine_lesart(n, |t| t.starts_with("EIG")) {
            continue;
        }
        let letzter = parts.last().copied().unwrap_or("");
        let ll = letzter.to_lowercase();
        if ll.ends_with("er")
            || ll.ends_with("sche")
            || ll.ends_with("schen")
            || ll.ends_with("scher")
            || ll.ends_with("sches")
            || ll.ends_with('s')
        {
            continue;
        }
        if !lex
            .analyze(letzter, false, region)
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("SUB"))
        {
            continue;
        }
        // Dahinter folgt kein weiterer großgeschriebener Name- oder Titelbestandteil.
        if let Some(n3) = s.worte.get(i + 2) {
            if simple_getrennt(text, n, n3.wd) && n3.wd.first_upper() {
                continue;
            }
        }
        if (rede_word(s, i) || rede_word(s, i + 1))
            && [d, h, n].iter().any(|x| rede_exception(text, x))
        {
            continue;
        }
        let ersatz = format!("{}-{}", h.text, n.text);
        if already(out, h.start, n.end) {
            continue;
        }
        out.extend(found_match(
            "OG-DE-ORTHO-0092",
            h.start,
            n.end,
            Some((ersatz.clone(), EditSafety::MultiToken)),
            NO_INSERTION,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("anchor", &text[h.start as usize..n.end as usize]),
                ev("expected", &ersatz),
                ev("structure", "bindestrich-durchkopplung"),
            ],
        ));
    }
}

/// Satzanfang: vor dem Wort steht nichts oder ein Satzende-, Doppelpunkt- oder öffnendes Zeichen.
fn satzanfang_text(text: &str, start: u32) -> bool {
    let before = text.get(..start as usize).unwrap_or("x").trim_end_matches([
        ' ', '\t', '"', '„', '“', '»', '«', '‚', '‘', '–', '—', '\n', '\r',
    ]);
    before.is_empty() || before.ends_with(['.', '!', '?', ':', '…'])
}

/// OG-DE-KOMMA-0096: Komma nach „Ja“ oder „Nein“ vor einem neuen Satz.
fn antwortpartikel(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    // Dokumente in starker Altschreibung setzen das Komma nach Ja, Nein und Ach nach altem Brauch oft nicht (Epochenerkennung wie in RK24-P13R).
    if super::p13subst::altschreibung_stark(text) {
        return;
    }
    for i in 0..s.worte.len().saturating_sub(1) {
        let w = s.worte[i].wd;
        if !matches!(w.text, "Ja" | "Nein" | "Ach" | "Oh") || !satzanfang_text(text, w.start) {
            continue;
        }
        let n = s.worte[i + 1].wd;
        // Außerhalb der Rede deckt OG-DE-KOMMA-0026 (Hinweis, Pronomen und „das“) die Fälle ab; hier nur der Artikel dahinter („Ja der Termin …“).
        // In der Rede läuft KOMMA-0026 nicht; dort gelten auch die Pronomen.
        let nl = n.lower();
        let list_ok = if rede_word(s, i) {
            NACH_ANTWORT.contains(&nl.as_ref())
        } else {
            NACH_ARTIKEL.contains(&nl.as_ref())
        };
        if !simple_getrennt(text, w, n) || !list_ok || n.declared || n.truncated {
            continue;
        }
        // Mindestens ein finites Verb im Rest des Teilsatzes (ein neuer Satz beginnt), sonst Fragment („Ja der Mann“).
        let rest_has_verb = s.worte[i + 1..]
            .iter()
            .take(8)
            .any(|x| !x.wd.first_upper() && x.wd.an.iter().any(|a| tags::finite(&a.tag).is_some()));
        if !rest_has_verb
            || (rede_word(s, i) && rede_exception(text, n))
            || out.iter().any(|(b, _)| b.insertion == w.end)
        {
            continue;
        }
        out.extend(found_match(
            "OG-DE-KOMMA-0096",
            w.start,
            w.end,
            Some((format!("{},", w.text), EditSafety::MinimalInsert)),
            w.end,
            KONF_E,
            vec![ev("anchor", w.text), ev("structure", "antwortpartikel")],
        ));
    }
}

/// OG-DE-VERB-0075: „Wenn“ + Konjunktiv-II-Hilfs- oder Modalverb am Satzanfang (V1-Konditional mit überflüssigem „Wenn“).
fn if_konjunktiv(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    for i in 0..s.worte.len().saturating_sub(1) {
        let (w, v) = (s.worte[i].wd, s.worte[i + 1].wd);
        if w.text != "Wenn" || !satzanfang_text(text, w.start) || !simple_getrennt(text, w, v) {
            continue;
        }
        let vl = v.lower();
        if !KONDITIONAL_VERBEN.contains(&vl.as_ref()) || v.first_upper() || v.declared {
            continue;
        }
        // Ein Subjekt folgt dem Verb (Pronomen, Artikel oder Name): die V1-Stellung ist gemeint.
        let Some(n) = s.worte.get(i + 2).map(|x| x.wd) else {
            continue;
        };
        let subjekt = n.first_upper() || NACH_ANTWORT.contains(&n.lower().as_ref());
        if !subjekt
            || gap(text, v, n).chars().any(|c| ",;:.!?".contains(c))
            || already(out, w.start, v.end)
        {
            continue;
        }
        let ersatz = gross_like("A", &vl);
        out.extend(found_match(
            "OG-DE-VERB-0075",
            w.start,
            v.end,
            Some((ersatz.clone(), EditSafety::MultiToken)),
            NO_INSERTION,
            KONF_E,
            vec![
                ev("anchor", &text[w.start as usize..v.end as usize]),
                ev("expected", &ersatz),
                ev("structure", "wenn-v1"),
            ],
        ));
    }
}

/// Schwache Maskulina auf -e (n-Deklination, geschlossene Klasse nach Duden Grammatik): im Singular außer dem Nominativ mit -n.
const SCHWACH_MASKULIN: &[&str] = &[
    "Affe",
    "Bote",
    "Bube",
    "Chinese",
    "Däne",
    "Erbe",
    "Experte",
    "Franzose",
    "Gatte",
    "Gefährte",
    "Genosse",
    "Geselle",
    "Hase",
    "Insasse",
    "Junge",
    "Knabe",
    "Kollege",
    "Komplize",
    "Laie",
    "Löwe",
    "Matrose",
    "Neffe",
    "Pate",
    "Riese",
    "Russe",
    "Schwede",
    "Sklave",
    "Vorfahre",
    "Zeuge",
];
/// Maskuline Determinative im Dativ oder Akkusativ Singular (auf -m/-n); vor dem schwachen Maskulinum ohne -n steht dann ein Fehler.
const DET_DAT_AKK: &[&str] = &[
    "dem", "den", "einem", "einen", "diesem", "diesen", "jedem", "jeden", "keinem", "keinen",
    "meinem", "meinen", "deinem", "deinen", "seinem", "seinen", "ihrem", "ihren", "unserem",
    "unseren", "eurem", "euren", "welchem", "welchen", "manchem", "manchen", "solchem", "solchen",
];

/// OG-DE-KASUS-0061: schwaches Maskulinum ohne -n nach Dativ- oder Akkusativbegleiter („dem Zeuge“ wird „dem Zeugen“). Nur im Erzähltext.
fn schwaches_maskulinum(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    for i in 1..s.worte.len() {
        let n = s.worte[i].wd;
        if rede_word(s, i) || !n.first_upper() || n.declared || n.number {
            continue;
        }
        let is_schwach = SCHWACH_MASKULIN.contains(&n.text)
            || [
                "Augenzeuge",
                "Tatzeuge",
                "Ohrenzeuge",
                "Schuljunge",
                "Hilfskollege",
            ]
            .contains(&n.text);
        if !is_schwach {
            continue;
        }
        // Begleiter davor: unmittelbar, oder mit einem gebeugten Adjektiv dazwischen („dem alten Zeuge“).
        let d = s.worte[i - 1].wd;
        let adj_in_between = i >= 2
            && !d.first_upper()
            && eine_lesart(d, |t| t.starts_with("ADJ:") && !t.starts_with("ADJ:PRD"))
            && (d.lower().ends_with("en") || d.lower().ends_with("em"));
        let det = if adj_in_between { s.worte[i - 2].wd } else { d };
        if !DET_DAT_AKK.contains(&det.lower().as_ref()) {
            continue;
        }
        if !(simple_getrennt(text, d, n)
            && (!adj_in_between || simple_getrennt(text, s.worte[i - 2].wd, d)))
        {
            continue;
        }
        // Dahinter folgt kein weiteres Nomen (Kompositum, Namenreihe) und kein Bindestrich.
        if let Some(x) = s.worte.get(i + 1) {
            if gap(text, n, x.wd) == " "
                && x.wd.first_upper()
                && eine_lesart(x.wd, |t| t.starts_with("SUB") || t.starts_with("EIG"))
                && !eine_lesart(x.wd, |t| t.starts_with("VER"))
            {
                continue;
            }
        }
        if text
            .get(n.end as usize..)
            .is_some_and(|r| r.starts_with(['-', '’', '\'']))
            || already(out, n.start, n.end)
        {
            continue;
        }
        let ersatz = format!("{}n", n.text);
        out.extend(found_match(
            "OG-DE-KASUS-0061",
            n.start,
            n.end,
            Some((ersatz.clone(), EditSafety::SingleToken)),
            NO_INSERTION,
            KONF_WAHRSCHEINLICH,
            vec![
                ev("noun", n.text),
                ev("determiner", det.text),
                ev("expected", &ersatz),
            ],
        ));
    }
}

/// RK24-REST: alle Konstrukte eines Satzes.
pub(super) fn check(text: &str, s: &Sicht, lex: &dyn Lexicon, region: Region, out: &mut Vec<Fund>) {
    if s.worte.len() < 2 {
        return;
    }
    praedikatives_adjektiv(text, s, lex, region, out);
    number_nomen_nomen(text, s, out);
    bindestrich_durchkopplung(text, s, lex, region, out);
    antwortpartikel(text, s, out);
    if_konjunktiv(text, s, out);
    schwaches_maskulinum(text, s, out);
}
