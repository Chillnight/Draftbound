// W7-GrammatikEngine P9 WORT-LISTEN (RK24-P9-P14-P15-P19-LEITFADEN, Abschnitt P9), vorbehaltlich C0.
// OG-DE-ORTHO-0090 (Katalog ORTH-D-018, RW 2024 Teil D § 62): Adjektiv auf -isch/-sch aus einem Personennamen. Klein
// („die darwinsche Evolutionstheorie“, „goethische Dramen“) oder mit Apostroph groß („Darwin’sche Evolutionstheorie“).
// Gemeldet wird nur die großgeschriebene Form ohne Apostroph mitten im Satz vor einem großgeschriebenen Folgewort, als
// wahrscheinlicher Fehler (E?, Konfidenz 850) mit beiden zulässigen Vorschlägen (klein; mit Apostroph groß).
// Feste Namen als Komposita („Schillerstraße“, „Goethe-Institut“) sind keine Einzelwörter dieser Regel und bleiben still.
// Duden-Varianten (klein ohne Apostroph wie „goetheschen“) werden nie gemeldet. Die Wortliste PERSONENNAMEN ist eng; ein
// Name außerhalb der Liste bleibt still. Der Speller-Altfehler „Halleysche“ (P11) wird hier nicht gelöst, nur vermerkt.
// Lesen: Satzsicht (Wörter) und der Rohtext zwischen den Wörtern. Keine Lexikonanalyse, keine Valenz- oder Historikdaten (N-9).
// Epochensperre: diese Datei läuft nur aus ortho::check, dort schweigt die Familie in den Schreibungen 1996 und 1901.
use super::{Fund, Sicht};
use crate::contract::{EditSafety, Kind, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID (P9, ORTH-D-018).
const REGEL: &str = "OG-DE-ORTHO-0090";
/// Konfidenz wahrscheinlicher Fehler (G34, Art E?).
const KONF_WAHRSCHEINLICH: u16 = 850;

/// Wortliste der Personennamen (P9). Grundform wie im Satz großgeschrieben. Adjektive auf -isch/-sch werden davon gebildet.
const PERSONENNAMEN: &[&str] = &[
    "Beethoven",
    "Bernoulli",
    "Bismarck",
    "Brecht",
    "Büchner",
    "Darwin",
    "Dostojewski",
    "Einstein",
    "Euler",
    "Fontane",
    "Galilei",
    "Goethe",
    "Hegel",
    "Heine",
    "Hölderlin",
    "Homer",
    "Humboldt",
    "Kant",
    "Kepler",
    "Kleist",
    "Leibniz",
    "Lessing",
    "Luther",
    "Mozart",
    "Newton",
    "Platon",
    "Rilke",
    "Schiller",
    "Schopenhauer",
    "Shakespeare",
    "Tolstoi",
    "Wagner",
];

/// Suffixe der Adjektivbildung (längste zuerst). Der Apostrophvorschlag nimmt „sch…“ ohne „i“ (Darwin’sche, Goethe’schen).
const SUFFIXE: &[&str] = &[
    "ischen", "ischer", "isches", "ischem", "ische", "isch", "schen", "scher", "sches", "schem",
    "sche", "sch",
];

/// ORTH-D-018: großgeschriebenes Adjektiv auf -isch/-sch aus einer Personenname-Grundform mitten im Satz vor einem Nomen.
/// Komplexität O(W · S) mit S Suffixe und N Namen je Wort.
pub(super) fn pruefe(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = rule_index(REGEL) else { return };
    for i in 0..s.worte.len().saturating_sub(1) {
        let (Some(cur), Some(after)) = (
            s.worte.get(i).map(|x| x.wd),
            s.worte.get(i + 1).map(|x| x.wd),
        ) else {
            continue;
        };
        if !cur.first_upper()
            || !cur.text.chars().all(char::is_alphabetic)
            || satzbeginn(text, cur.start)
        {
            continue;
        }
        if !direct(text, cur, after) || !after.first_upper() {
            continue;
        }
        let Some((name, suffix)) = namensadjektiv(cur.text) else {
            continue;
        };
        let klein = klein_first(cur.text);
        let apostroph_suffix = match suffix.strip_prefix("isch") {
            Some(rest) => format!("sch{rest}"),
            None => suffix.to_string(),
        };
        let apostroph = format!("{name}’{apostroph_suffix}");
        out.push(found_match(
            r,
            cur.start,
            cur.end,
            [klein.clone(), apostroph],
            vec![
                ev("anchor", cur.text),
                ev("expected", &klein),
                ev("structure", "adjektiv-eigenname"),
            ],
        ));
    }
}

/// Zerlegt ein Wort in Namensgrundform und Suffix. Ein Stamm darf auch ohne Endungs-e der Grundform passen (Goethe → Goeth-).
fn namensadjektiv(word: &str) -> Option<(&'static str, &'static str)> {
    for &suffix in SUFFIXE {
        let Some(stem) = word.strip_suffix(suffix) else {
            continue;
        };
        if stem.is_empty() {
            continue;
        }
        for &name in PERSONENNAMEN {
            if stem == name || name.strip_suffix('e') == Some(stem) {
                return Some((name, suffix));
            }
        }
    }
    None
}

/// Erster Buchstabe klein, Rest unverändert (Darwinsche → darwinsche).
fn klein_first(wort: &str) -> String {
    let mut zeichen = wort.chars();
    match zeichen.next() {
        Some(first) => first.to_lowercase().chain(zeichen).collect(),
        None => String::new(),
    }
}

/// Zwischen den Wörtern a und b liegen nur Leerzeichen (keine Satzzeichen).
fn direct(text: &str, a: &Wd, b: &Wd) -> bool {
    let zw = text.get(a.end as usize..b.start as usize).unwrap_or("x");
    !zw.is_empty() && zw.chars().all(|c| c == ' ' || c == '\u{a0}')
}

/// Das Wort beginnt einen Satz oder eine Äußerung (Satzanfang, nach Satzzeichen, Anführung oder Zeilenwechsel).
fn satzbeginn(text: &str, pos: u32) -> bool {
    match text
        .get(..pos as usize)
        .unwrap_or("")
        .trim_end_matches([' ', '\t'])
        .chars()
        .last()
    {
        None => true,
        Some(c) => matches!(
            c,
            '.' | '!'
                | '?'
                | ':'
                | ';'
                | '„'
                | '"'
                | '“'
                | '«'
                | '»'
                | '('
                | '['
                | '–'
                | '—'
                | '\n'
                | '‚'
                | '‘'
                | '\''
        ),
    }
}

/// Befund mit zwei zulässigen Ersatzformen (beide SingleToken), Befundart Fehler, Konfidenz 850 (E?). Komplexität O(1).
fn found_match(
    regel: u16,
    start: u32,
    end: u32,
    replacement: [String; 2],
    evidence: Vec<(String, String)>,
) -> Fund {
    let [klein, apostroph] = replacement;
    (
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![
                Replacement {
                    value: klein,
                    safety: EditSafety::SingleToken,
                },
                Replacement {
                    value: apostroph,
                    safety: EditSafety::SingleToken,
                },
            ],
            konfidenz: KONF_WAHRSCHEINLICH,
            evidence,
        },
        Kind::Error,
    )
}

#[cfg(test)]
mod tests {
    use super::{klein_first, namensadjektiv};

    #[test]
    fn namensadjektive_werden_zerlegt() {
        assert_eq!(namensadjektiv("Darwinsche"), Some(("Darwin", "sche")));
        assert_eq!(namensadjektiv("Goethischen"), Some(("Goethe", "ischen")));
        assert_eq!(namensadjektiv("Homerischen"), Some(("Homer", "ischen")));
        assert_eq!(namensadjektiv("Mozartschen"), Some(("Mozart", "schen")));
        assert_eq!(namensadjektiv("Bernoullische"), Some(("Bernoulli", "sche")));
        // Keine Namensgrundform, Komposita oder andere Suffixe: kein Treffer.
        assert_eq!(namensadjektiv("Darwinistische"), None);
        assert_eq!(namensadjektiv("Kafkaeske"), None);
        assert_eq!(namensadjektiv("Schillerstraße"), None);
        assert_eq!(namensadjektiv("Tschechisches"), None);
    }

    #[test]
    fn klein_erst_senkt_nur_den_ersten_buchstaben() {
        assert_eq!(klein_first("Darwinsche"), "darwinsche");
        assert_eq!(klein_first("Ölsche"), "ölsche");
    }
}
