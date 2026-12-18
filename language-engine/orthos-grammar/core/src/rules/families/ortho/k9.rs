// W7-GrammatikEngine Paket 4a (K9, Neuanlauf nach dem ersten Versuch Paket 2a, OG-DE-ORTHO-0048, Version 2).
// Ein Verb oder Adjektiv steht mitten im Satz großgeschrieben. Der erste Versuch (Version 1) meldete alle Wörter, deren
// Kleinform nur Verb-, Adjektiv- oder Adverblesarten hat; dabei fielen Substantive, substantivierte Adjektive, Namen und
// Titel und Listen mit Großschreibung in die Regel (54 Fehlalarme auf Autorentext, 712 in den Romanen). Version 2 meldet nur
// zwei eng umrissene Lagen (Leitfaden PAKET4 §1, Ursachenanalyse in BERICHT.txt §1):
//   (V) finites Verb (Indikativ oder Konjunktiv) mit Subjekt davor: ein Personalpronomen im Nominativ (er, sie, ich, du, wir, ihr,
//       es; Person und Numerus des Verbs müssen passen), niemand, jemand, man, wer, ein deklariertes Wort (Projektname) oder ein
//       Eigenname aus dem Lexikon; ferner ein Begleitsatz nach schließender Anführung („…“, sagte Anna) oder ein Satzanfangsadverb
//       („Wieder Glitt“). Beispiele: „Anna Lief“, „Er Lachte“, „„Nein.“, Sagte sie“. Nomen als Subjekt und unbekannte Großwörter
//       zählen nicht (Verse, Lieder, Aufzählungen).
//   (P) prädikatives Adjektiv oder Partizip nach einer Kopula (sein, werden, bleiben, klingen, wirken, scheinen), auch mit einem
//       Pronomen oder ein bis zwei Partikeln dazwischen („ich bin Begeistert“, „war schon immer Anfällig“).
// Ausschlüsse: jede Substantivlesart der Großform (SUB, auch SUB:ADJ für substantivierte Adjektive), Eigennamen (EIG),
// deklarierte Wörter, abgeschnittene Kandidatenlisten, Zahlen, Abkürzungen, Elisionen und Versalien; Satz-, Rede-, Absatzanfang
// und Anfang nach Doppelpunkt, Strich, Klammer oder Anführung; in (P) ein großgeschriebenes Folgewort direkt danach (Namen und
// Titel „Hohe Hammerrat“). Kein Befund bei Artikel, Präposition, Bindewort, Mengenwort oder Adjektiv vor dem Wort (Nominalisierung
// und Attribut), weil dann keine der beiden Lagen vorliegt.
// Befund: Hinweis (Art H, Konfidenz 850; G34: „wahrscheinlicher Fehler“ erst ab 80 % Treffer in der Romanstichprobe), Vorschlag
// Kleinschreibung der Wortform. Ausschluss Vers und Lied: Komma vor einem großgeschriebenen Wort (verslike).
// Lesen: Satzsicht (Wörter mit Lexikonanalysen über lex.analyze) und der Abstand im Text. Keine eigene Tokenisierung.
use super::{klein, Fund, Sicht};
use crate::contract::{
    analysis_flags, token_flags, EditSafety, Kind, Lexicon, Region, Replacement,
};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

const REGEL_0048: &str = "OG-DE-ORTHO-0048";
/// Konfidenz des Hinweises (Art H, Paket 4a). G34 verlangt für „wahrscheinlicher Fehler“ (Art E?) mindestens 80 % Treffer in der
/// Romanstichprobe; die Stichprobe (BERICHT.txt §3) erreicht das nicht. Darum Hinweis: Konfidenz 850, nie als Fehler.
const KONF_HINWEIS_K9: u16 = 850;
/// Schalter der Regel. Paket 4a: eingeschaltet, sobald Version 2 die Abnahme (keine Fehlalarme auf Autorentext) erfüllt.
const AKTIV_K9: bool = true;
/// Paket 11 (Punkt 4, Gruppe D): Schalter der attributiven Lage (Standard aus, siehe Kommentar an der Verwendung).
const AKTIV_D_K9: bool = false;

/// Kopulaformen (Kopula sein, werden, bleiben und Verben des Scheinens): davor steht ein prädikatives Adjektiv oder Partizip.
const KOPULA_K9: &[&str] = &[
    "ist", "bin", "bist", "sind", "seid", "sei", "seien", "war", "waren", "warst", "wäre", "wären",
    "wird", "werde", "wirst", "werden", "wurde", "wurden", "bleibt", "bleibe", "bleibst",
    "bleiben", "blieb", "blieben", "klingt", "klang", "klangen", "klingen", "wirkt", "wirkte",
    "wirken", "scheint", "schien", "scheinen",
];
/// Partikeln zwischen Kopula und Prädikat („war schon immer anfällig“, „ist nicht ganz frisch“). Höchstens zwei.
const PARTIKEL_K9: &[&str] = &[
    "nicht", "ganz", "sehr", "so", "immer", "schon", "auch", "noch", "doch", "wohl", "recht",
    "wirklich", "eher", "nur", "zu",
];
/// Indefinitpronomen, die als Subjekt vor einem finiten Verb stehen („niemand Sagt“). Andere Indefinita sind Determinative.
const SUBJEKT_INDEF_K9: &[&str] = &["niemand", "jemand", "man", "wer"];

/// Person und Numerus eines Subjektpronomens mit eindeutiger Form (Verb muss in beiden übereinstimmen).
fn pronomen_person(word: &str) -> Option<(u8, &'static [&'static str])> {
    match word {
        "du" => Some((b'2', &["SIN"])),
        "ihr" => Some((b'2', &["PLU"])),
        "ich" => Some((b'1', &["SIN"])),
        "wir" => Some((b'1', &["PLU"])),
        "er" | "es" | "jemand" | "niemand" => Some((b'3', &["SIN"])),
        "sie" => Some((b'3', &["SIN", "PLU"])),
        _ => None,
    }
}
/// Namensteile, die vor einem Eigennamen stehen und keine Adjektive im Satz sind („Sankt Martin“).
const NAMENSTEIL_K9: &[&str] = &["sankt"];

/// Lesarten, die neben einer finiten Lesart eines Verbs zulässig sind: Imperativ (sagt, reicht), prädikatives Adjektiv,
/// Adverb und Zusammensetzung (Homographen wie „brach“).
fn neben_finit_zulaessig(tag: &str) -> bool {
    (tag.starts_with("VER:") && (tag.contains(":IMP") || tag.contains(":INF")))
        || tag.starts_with("ADJ:PRD")
        || tag.starts_with("ADV")
        || tag.starts_with("ZUS")
}

/// Adjektivische Lesart (attributiv, prädikativ oder partizipial).
fn adjektivisch(tag: &str) -> bool {
    tag.starts_with("ADJ") || tag.starts_with("PA1") || tag.starts_with("PA2")
}

fn in_list(liste: &[&str], wort: &str) -> bool {
    liste.contains(&wort)
}

/// Das Wort beginnt einen Satz, eine Rede oder eine Äußerung (Satzzeichen, Anführung, Absatzwechsel davor).
fn satzbeginn(text: &str, pos: u32) -> bool {
    let before = text
        .get(..pos as usize)
        .unwrap_or("")
        .trim_end_matches([' ', '\t', '\u{a0}']);
    match before.chars().next_back() {
        None => true,
        Some(c) => matches!(
            c,
            '.' | '!'
                | '?'
                | ':'
                | '…'
                | '„'
                | '‚'
                | '‘'
                | '“'
                | '”'
                | '"'
                | '»'
                | '«'
                | '('
                | '['
                | '–'
                | '—'
                | '\n'
                | '\r'
        ),
    }
}

/// Zwischen a und b steht nur Leerraum (das Wort folgt unmittelbar auf das andere).
fn direct(text: &str, a: &Wd, b: &Wd) -> bool {
    let zw = text.get(a.end as usize..b.start as usize).unwrap_or("x");
    !zw.is_empty() && zw.chars().all(|c| c == ' ' || c == '\u{a0}')
}

/// Vor dem Wort steht ein Komma unmittelbar nach einer schließenden Anführung: Begleitsatz, z. B. „…“, sagte Anna. Ein Komma
/// zwischen Gliedern (Aufzählung, Vers) genügt nicht.
fn komma_after_anfuehrung(text: &str, pos: u32) -> bool {
    let davor = text
        .get(..pos as usize)
        .unwrap_or("")
        .trim_end_matches([' ', '\t', '\u{a0}']);
    match davor.strip_suffix(',') {
        Some(vor) => matches!(
            vor.chars().next_back(),
            Some('“' | '”' | '»' | '«' | '"' | '‘' | '’' | '\'')
        ),
        None => false,
    }
}

/// Unmittelbar nach dem Wort folgt ein Komma: Glied einer Aufzählung („Sport, Spiel, Ballet, …“), kein Verb.
fn komma_afterwards(text: &str, wd: &Wd) -> bool {
    text.get(wd.end as usize..)
        .unwrap_or("")
        .trim_start_matches([' ', '\u{a0}'])
        .starts_with(',')
}

/// Das Wort kann ein Subjekt vor einem finiten Verb sein: ein Personalpronomen im Nominativ (er, sie, es, ich, du, wir), niemand,
/// jemand, man, wer, ein deklariertes Wort (Projektname) oder ein Eigenname aus dem Lexikon. Nomen und unbekannte Großwörter
/// (Verse und Lieder in Romanen: „Wald Zwitschert“) zählen nicht. Artikel-, Possessiv- und Determinativlesarten schließen aus
/// („die Esse“, „jenes Verließ“, „ihr Kies“).
fn subjekt_before(w: &Wd) -> bool {
    if w.has_tag(|t| {
        t.starts_with("ART")
            || t.starts_with("PRO:POS")
            || t.starts_with("PRO:DEM")
            || t.starts_with("PRO:REL")
    }) {
        return false;
    }
    if w.has_tag(|t| t.starts_with("PRO:PER:NOM"))
        || (w.has_tag(|t| t.starts_with("PRO:IND")) && in_list(SUBJEKT_INDEF_K9, &w.lower()))
    {
        return true;
    }
    w.first_upper() && (w.declared || w.has_tag(|t| t.starts_with("EIG")))
}

/// Vers- oder Liedzeile: vor dem Wort steht ein Komma (kein Begleitsatz nach einer Anführung), danach folgen höchstens fünf
/// Wörter, deren erstes großgeschrieben ist („…, Am trauten Feuerherde Saß …“). Im Prosasatz beginnt so kein Teilsatz.
fn verslike(text: &str, pos: u32) -> bool {
    let davor = text
        .get(..pos as usize)
        .unwrap_or("")
        .trim_end_matches([' ', '\t', '\u{a0}']);
    if komma_after_anfuehrung(text, pos) {
        return false;
    }
    let Some(p) = davor.rfind(',') else {
        return false;
    };
    let between = davor[p + 1..].trim();
    if between.is_empty() || between.split_whitespace().count() > 5 {
        return false;
    }
    between.chars().next().is_some_and(|c| c.is_uppercase())
}

/// Eine Kopula steht unmittelbar vor dem Wort, ggf. mit höchstens zwei Partikeln und einem Personalpronomen dazwischen
/// („bin ich Heimlich“, „war schon immer Anfällig“). `hilfsverb`: auch ein Hilfsverb (VER:AUX) zählt („habe ich Gelernt“,
/// „ist Geprägt“) – für Partizipien, nicht für Adjektive.
fn kopula_before(text: &str, s: &Sicht, i: usize, hilfsverb: bool) -> bool {
    let mut j = i;
    let mut partikeln = 0u8;
    let mut pronomen = false;
    loop {
        if j == 0 {
            return false;
        }
        let vor = s.worte[j - 1].wd;
        if !direct(text, vor, s.worte[j].wd) {
            return false;
        }
        let k = vor.lower();
        if in_list(KOPULA_K9, &k) || (hilfsverb && vor.has_tag(|t| t.starts_with("VER:AUX"))) {
            return true;
        }
        if !pronomen
            && partikeln == 0
            && vor.has_tag(|t| t.starts_with("PRO:PER:NOM"))
            && !vor.has_tag(|t| t.starts_with("ART"))
        {
            pronomen = true;
        } else if in_list(PARTIKEL_K9, &k) && partikeln < 2 {
            partikeln += 1;
        } else {
            return false;
        }
        j -= 1;
    }
}

/// Prüft einen Satz mit OG-DE-ORTHO-0048 (K9, Version 2). Aufruf aus ortho::check, dort nur in der modernen Schreibung.
pub(super) fn pruefe(
    text: &str,
    s: &Sicht,
    lex: &dyn Lexicon,
    region: Region,
    out: &mut Vec<Fund>,
) {
    if !AKTIV_K9 {
        return;
    }
    let Some(r) = rule_index(REGEL_0048) else {
        return;
    };
    let n = s.worte.len();
    for i in 0..n {
        let w = &s.worte[i];
        let cur = w.wd;
        // Kandidat: großgeschriebenes Wort aus Buchstaben (kein Versal), keine Zahl, Abkürzung, Elision, Projektwort.
        let Some(first) = cur.text.chars().next() else {
            continue;
        };
        if !first.is_uppercase()
            || cur.text.chars().count() < 2
            || !cur.text.chars().skip(1).all(|c| c.is_lowercase())
        {
            continue;
        }
        if cur.declared
            || cur.truncated
            || cur.number
            || cur.elided
            || (w.flags & token_flags::ABBREVIATION) != 0
        {
            continue;
        }
        if satzbeginn(text, cur.start) {
            continue;
        }
        // Eigennamen (EIG) schließen aus. Eine Substantivlesart der Großform (SUB, auch SUB:ADJ) schließt aus, außer nach einem
        // Personalpronomen im Nominativ oder Indefinitpronomen (er Gehen, wir Wissen): dort kann kein Nomen stehen.
        if cur.has_tag(|t| t.starts_with("EIG")) {
            continue;
        }
        let nomen = cur.has_tag(|t| t.starts_with("SUB"));
        // Kleinform: nicht deklariert, nicht abgeschnitten, nicht unbekannt; mindestens eine Lesart ist Verb, Adjektiv oder Adverb.
        let klein_form = klein(cur.text);
        // Namensteil („Sankt Moses“): kein Adjektiv im Satz.
        if in_list(NAMENSTEIL_K9, &klein_form) {
            continue;
        }
        let lk = lex.analyze(&klein_form, false, region);
        if (lk.flags
            & (analysis_flags::UNKNOWN_WORD | analysis_flags::DECLARED | analysis_flags::TRUNCATED))
            != 0
            || lk.candidates.is_empty()
        {
            continue;
        }
        // Eine Substantivlesart der Großform gilt nur dann nicht als Nomen, wenn direkt davor ein Subjektpronomen am Satzanfang
        // steht (ohne Possessivlesart) und das Wort eine finite Indikativform in Person und Numerus dieses Pronomens hat („Er Gehen“,
        // „Ich Glaube“, „Sie Griff“). Nacktes Nomen nach „es“, „du“ oder in Nebensätzen (Objekt vor dem Verb: „weil ich Ruhe liebe“)
        // bleibt ausgeschlossen.
        // Paket 11 (Punkt 4, Gruppe D): ein attributives Adjektiv nach Artikel oder Possessivartikel direkt vor einem Substantiv („die Hohen
        // Fenster“) ist eine Adjektivform, auch wenn die Großform eine Substantivlesart trägt. Die Regel meldet dann nur die Kleinschreibung.
        // Paket 11 (Punkt 4, Gruppe D): Standard AUS. Romangate nicht bestanden (S: 33 von 33 neuen Hinweisen Fehlalarme; dev: 100 neue
        // Hinweise, überwiegend Eigennamen, Titel und Nominalisierungen). Schalter an: AKTIV_D_K9 = true (nur für Messläufe).
        let attr = AKTIV_D_K9
            && i > 0
            && i + 1 < n
            && direct(text, s.worte[i - 1].wd, cur)
            && direct(text, cur, s.worte[i + 1].wd)
            && s.worte[i - 1]
                .wd
                .has_tag(|t| t.starts_with("ART") || t.starts_with("PRO:POS"))
            && s.worte[i + 1].wd.has_tag(|t| t.starts_with("SUB"))
            && !s.worte[i + 1].wd.declared
            && lk
                .candidates
                .iter()
                .any(|c| c.tag.starts_with("ADJ") && !c.tag.contains(":PRD"));
        if nomen && !attr {
            let allowed = i > 0 && direct(text, s.worte[i - 1].wd, cur) && {
                let vor = s.worte[i - 1].wd;
                let kl = vor.lower();
                let subjekt = (vor.has_tag(|t| t.starts_with("PRO:PER:NOM"))
                    || (vor.has_tag(|t| t.starts_with("PRO:IND"))
                        && in_list(SUBJEKT_INDEF_K9, &kl)))
                    && !vor.has_tag(|t| t.starts_with("PRO:POS"))
                    && satzbeginn(text, vor.start);
                match pronomen_person(&kl) {
                    Some((person, numbers)) if subjekt => lk.candidates.iter().any(|c| {
                        tags::finite(&c.tag).is_some_and(|f| {
                            matches!(f.tense, "PRÄ" | "PRT")
                                && f.person == person
                                && numbers.contains(&f.number)
                        })
                    }),
                    _ => false,
                }
            };
            if !allowed {
                continue;
            }
        }
        let finit = lk.candidates.iter().any(|c| tags::finite(&c.tag).is_some());
        // Vers- oder Liedzeilen (Großschreibung am Zeilenanfang) sind keine Fehler dieser Regel.
        if verslike(text, cur.start) {
            continue;
        }
        let lage = if attr {
            Some("attributiv")
        } else if finit
            && lk
                .candidates
                .iter()
                .all(|c| tags::finite(&c.tag).is_some() || neben_finit_zulaessig(&c.tag))
        {
            // (V) finites Verb mit Subjekt davor, nach einem Begleitsatz-Komma oder nach einem Satzanfangsadverb („Wieder Glitt“);
            // kein Befund in einer Aufzählung (Komma danach).
            let satzanfangs_adverb = i > 0
                && s.worte[i - 1].wd.has_tag(|t| t.starts_with("ADV"))
                && satzbeginn(text, s.worte[i - 1].wd.start);
            let subjekt = (komma_after_anfuehrung(text, cur.start) && !komma_afterwards(text, cur))
                || (i > 0
                    && direct(text, s.worte[i - 1].wd, cur)
                    && (subjekt_before(s.worte[i - 1].wd) || satzanfangs_adverb));
            // QG3: Folgt unmittelbar ein weiteres großgeschriebenes Wort, das weder Nomen noch bekannter Eigenname ist („Blue Moon“,
            // „Green Day“), ist das Wort Teil eines mehrteiligen Namens oder einer Marke und kein Verb („Flüsterte Anna“ bleibt ein Befund).
            let folgt_name = i + 1 < n
                && direct(text, cur, s.worte[i + 1].wd)
                && s.worte[i + 1].wd.first_upper()
                && !s.worte[i + 1]
                    .wd
                    .has_tag(|t| t.starts_with("SUB") || t.starts_with("EIG"));
            if subjekt && !folgt_name {
                Some("finites-verb")
            } else {
                None
            }
        } else if !nomen
            && lk
                .candidates
                .iter()
                .any(|c| c.tag.contains(":PRD") && adjektivisch(&c.tag))
            && lk.candidates.iter().all(|c| {
                adjektivisch(&c.tag)
                    || c.tag.starts_with("VER")
                    || c.tag.starts_with("ADV")
                    || c.tag.starts_with("ZUS")
            })
        {
            // (P) prädikative Form (ADJ:PRD, PA:PRD) nach einer Kopula, bei Partizipien auch nach einem Hilfsverb („habe ich Gelernt“);
            // ein großgeschriebenes Folgewort direkt danach (Name, Titel) schließt aus. Lesarten wie Präposition, Konjunktion oder
            // Pronomen (unter, so) sind keine Prädikate.
            let partizip = lk.candidates.iter().any(|c| c.tag.starts_with("PA"));
            let follows_gross = i + 1 < n
                && direct(text, cur, s.worte[i + 1].wd)
                && s.worte[i + 1].wd.first_upper();
            if kopula_before(text, s, i, partizip) && !follows_gross {
                Some("praedikativ")
            } else {
                None
            }
        } else {
            None
        };
        let Some(lage) = lage else { continue };
        out.push(hinweis(
            r,
            cur.start,
            cur.end,
            &klein_form,
            EditSafety::SingleToken,
            vec![
                ev("anchor", cur.text),
                ev("expected", &klein_form),
                ev("structure", lage),
            ],
        ));
    }
}

/// Hinweis (Art H, Konfidenz 850): Kleinschreibung als Vorschlag, nie als Fehler und nie automatisch angewendet.
fn hinweis(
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
        konfidenz: KONF_HINWEIS_K9,
        evidence,
    };
    (b, Kind::Hint)
}
