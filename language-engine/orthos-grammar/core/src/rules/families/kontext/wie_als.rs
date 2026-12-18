// W7-GrammatikEngine Paket 5 (K21, OG-DE-KONTEXT-0044), vorbehaltlich C0.
// Komparativ + „wie“ statt „als“ (Vergleichspartikel): „größer wie ein Hund“, „kurzlebiger wie die Elfen“, „nichts weiter wie Asche“.
// Auslösung: das Wort „wie“ (kleingeschrieben) steht unmittelbar (ein Leerzeichen) hinter einem Komparativ und danach beginnt
// eine Nominalphrase (Artikel, Pronomen, Substantiv, Adjektiv, Eigenname, Zahlwort), die kein finites Verb ist.
// Ausgenommen (keine Vergleichspartikel, sondern Art- oder Zeitangabe): „wie bisher“, „wie zuvor“, „wie erwartet“ usw.
// (ART_NACH_WIE); Komparativ mit Komma davor („größer, wie er war“: Nebensatz, Komma-Einschub); „mehr“ und „eher“
// (Grenzfälle, Paket 5 Frage 4); „anders wie“ (landschaftlich, kein Komparativ).
// Befundart: in Erzähltext Art E (Konfidenz 900 bei Komparativ aus der Liste, sonst 850 als E?); in direkter Rede (IN_SPEECH)
// Hinweis (Art H, Konfidenz 850), weil die Vergleichspartikel dort Umgangssprache der Figur sein kann (Paket 5 §K21, G35-Geist).
// Vorschlag: „als“ (SingleToken in Erzähltext, SuggestOnly in Rede). Komplexität O(W) je Satz.
use super::satz::SentenceView;
use super::Fund;
use crate::contract::{
    token_flags, EditSafety, Kind, Replacement, Segmentation, Sentence, TokenKind,
};
use crate::rules::lists::COPULAS;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub const REGEL: &str = "OG-DE-KONTEXT-0044";
/// Konfidenz: sicherer Komparativ aus der Liste in Erzähltext (Art E), Komparativ aus dem Lexikon (E?), Hinweis in Rede (H).
const KONF_LISTE: u16 = 900;
const KONF_LEXIK: u16 = 850;

/// Komparative mit eindeutiger Vergleichslesart (Paket 5, Beispiele aus dem Korpus-Fallsatz), kleingeschrieben.
const KOMPARATIV_LISTE: &[&str] = &[
    "größer",
    "kleiner",
    "besser",
    "schlechter",
    "weniger",
    "länger",
    "kürzer",
    "früher",
    "später",
    "schneller",
    "langsamer",
    "höher",
    "niedriger",
    "stärker",
    "schwächer",
    "schöner",
    "jünger",
    "älter",
    "lieber",
    "näher",
    "schwerer",
    "leichter",
    "wärmer",
    "kälter",
    "lauter",
    "leiser",
    "dunkler",
    "heller",
    "tiefer",
    "breiter",
    "genauer",
    "gnädiger",
    "kurzlebiger",
    "langlebiger",
    "praktischer",
    "dichter",
    "überzeugender",
    "weiter",
];

/// Komparative, die nicht geprüft werden (Grenzfälle, Paket 5 Frage 4): „mehr wie“ (Umgangssprache), „eher wie“ („eher wie
/// ein Vater“ = ähnlich).
const AUSGENOMMEN: &[&str] = &["mehr", "eher", "wunder"];

/// Wörter nach „wie“, die eine Art- oder Erwartungsangabe einleiten (kein Vergleich), bei jedem Komparativ: „besser wie erwartet“.
const ART_NACH_WIE: &[&str] = &[
    "so",
    "ebenso",
    "immer",
    "gewohnt",
    "gewöhnlich",
    "üblich",
    "üblicherweise",
    "normalerweise",
    "erwartet",
    "erhofft",
    "geplant",
    "befürchtet",
    "vermutet",
    "angekündigt",
    "versprochen",
    "gewünscht",
    "vorgesehen",
    "vereinbart",
    "verabredet",
    "befohlen",
    "beschrieben",
    "angegeben",
    "gesagt",
    "angenommen",
    "vorausgesagt",
    "berechnet",
    "bestimmt",
];

/// Zeitangaben nach „wie“, die nur bei „weiter“ keine Vergleichspartikel sind („weiter wie bisher“ = wie zuvor). Bei anderen
/// Komparativen bleibt „weniger wie zuvor“ ein Vergleich und wird gemeldet.
const ZEIT_NACH_WEITER: &[&str] = &[
    "bisher", "zuvor", "früher", "damals", "vorher", "sonst", "heute", "gestern", "morgen",
    "jetzt", "hier", "dort",
];

/// Vorfilter (ohne Wirkung auf die Befunde): der Satz enthält das Wort „wie“ in Kleinschreibung.
pub fn prefilter(text: &str, seg: &Segmentation, satz: &Sentence) -> bool {
    let Some(ts) = seg
        .tokens
        .get(satz.tok_start as usize..satz.tok_end as usize)
    else {
        return false;
    };
    ts.iter().any(|t| {
        t.kind == TokenKind::Word && text.get(t.start as usize..t.end as usize) == Some("wie")
    })
}

/// Komparativ: Liste (eindeutig) oder Komparativform des Lexikons als Adjektiv oder Adverb. Mehrdeutige Lesarten ohne
/// Komparativ ergeben keinen Befund.
fn komparativ(v: &Wd, preceding: Option<&Wd>, comparison: &Wd, text: &str) -> bool {
    if v.declared {
        return false;
    }
    let l = v.lower();
    if AUSGENOMMEN.contains(&l.as_ref()) {
        return false;
    }
    // Die Liste gilt auch bei abgeschnittener Lesartenliste (Kern: höchstens acht Lesarten); das Lexikon nur bei vollständiger Liste.
    if KOMPARATIV_LISTE.contains(&l.as_ref()) {
        return true;
    }
    // The dictionary records only inflected positive readings for "fremder".
    // A finite copula licenses the predicative comparative. Capitalized nouns
    // ("ein Fremder wie er") and attributive pairs keep their ordinary readings.
    if v.text == "fremder"
        && comparison.has_tag(|t| tags::any_prefix(t, &["ART:", "SUB:", "EIG:", "PRO:PER:"]))
        && !v.truncated
        && preceding.is_some_and(|verb| {
            !verb.declared
                && !verb.truncated
                && text.get(verb.end as usize..v.start as usize) == Some(" ")
                && verb
                    .an
                    .iter()
                    .any(|a| COPULAS.contains(&a.lemma.as_ref()) && tags::finite(&a.tag).is_some())
        })
    {
        return true;
    }
    !v.truncated
        && v.has_tag(|t| tags::has_kom(t) && (t.starts_with("ADJ") || t.starts_with("ADV")))
}

/// Nominalphrasenbeginn nach „wie“: eine Nominal- oder Pronomenlesart. Eine finite Lesart (etwa „meinen“ für „meine“) schließt
/// nur aus, wenn danach kein Nomen oder Adjektiv folgt, das die Nominalphrase bestätigt („wie meine Mutter“). Unbekannte Wörter
/// (ohne Lesart, etwa Fantasie-Adjektive und Eigennamen des Projekts) gelten als Nominalphrase: ein Komparativ vor „wie“ ist fast
/// immer der Vergleich; Art- und Zeitangaben nach „wie“ stehen in ART_NACH_WIE und ZEIT_NACH_WEITER.
fn nominal_start(n: &Wd, sequence: Option<&Wd>) -> bool {
    let nominal = n.an.is_empty()
        || n.has_tag(|t| {
            tags::any_prefix(
                t,
                &[
                    "ART", "SUB", "EIG", "ADJ", "ADV", "PRO:IND", "PRO:DEM", "PRO:PER", "PRO:POS",
                    "ZAL",
                ],
            )
        });
    let np_bestaetigt =
        sequence.is_some_and(|f| f.has_tag(|t| tags::any_prefix(t, &["SUB", "ADJ"])));
    nominal && (!n.any_finite() || np_bestaetigt)
}

/// Prüft die Wortfolge Komparativ + „wie“ + Nominalphrase im Satz (OG-DE-KONTEXT-0044).
pub fn check(text: &str, s: &SentenceView, out: &mut Vec<Fund>) {
    let Some(id) = rule_index(REGEL) else { return };
    for j in 1..s.worte.len() {
        let w = s.worte[j].wd;
        if w.declared || w.truncated || w.text != "wie" {
            continue;
        }
        let v = s.worte[j - 1].wd;
        let Some(n) = s.worte.get(j + 1).map(|x| x.wd) else {
            continue;
        };
        // Require direct adjacency; a comma starts a different construction.
        if text.get(v.end as usize..w.start as usize) != Some(" ")
            || !komparativ(v, j.checked_sub(2).map(|i| s.worte[i].wd), n, text)
        {
            continue;
        }
        let nl = n.lower();
        let time_at_further = v.lower() == "weiter" && ZEIT_NACH_WEITER.contains(&nl.as_ref());
        let folge = s.worte.get(j + 2).map(|x| x.wd);
        if time_at_further || ART_NACH_WIE.contains(&nl.as_ref()) || !nominal_start(n, folge) {
            continue;
        }
        let rede = s.worte[j].flags & token_flags::IN_SPEECH != 0;
        let liste = KOMPARATIV_LISTE.contains(&v.lower().as_ref());
        let confidence = if rede {
            KONF_LEXIK
        } else if liste {
            KONF_LISTE
        } else {
            KONF_LEXIK
        };
        out.push((
            Finding {
                rule: id,
                start: w.start,
                end: w.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: "als".to_string(),
                    safety: if rede {
                        EditSafety::SuggestOnly
                    } else {
                        EditSafety::SingleToken
                    },
                }],
                konfidenz: confidence,
                evidence: vec![
                    ev("anchor", "wie"),
                    ev("structure", "komparativ"),
                    ev("expected", "als"),
                ],
            },
            if rede { Kind::Hint } else { Kind::Error },
        ));
    }
}
