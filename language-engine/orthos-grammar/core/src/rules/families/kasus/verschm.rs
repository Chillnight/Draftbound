// W7-GrammatikEngine B-G2a: Verschmelzungen Präposition und Artikel (RK-G2-051, -052, -053), vorbehaltlich C0.
// OG-DE-KASUS-0019 (RK-G2-051): adverbiale Superlative nach „an dem“, „in dem“, „zu dem“, „bei dem“, „von dem“ ohne folgendes
//   Nomen („an dem besten“ statt „am besten“). Befundart E; Vorschlag die Verschmelzung (SuggestOnly).
// OG-DE-KASUS-0020 (RK-G2-052): Verschmelzung passt nicht zu Kasus und Genus des folgenden bloßen Nomens („zum Schule“ → „zur
//   Schule“, „ins Garten“ → „in den Garten“). Nur eindeutige Lesarten (ein Genus, Singular). Befundart E; Vorschlag SuggestOnly.
// OG-DE-KASUS-0021 (RK-G2-053): umgangssprachliche Verschmelzung (aufm, unterm, hinterm, übern, untern, vorm, für’n, mit’m)
//   im Erzähltext. Befundart Option (O), Vollform als Vorschlag. In direkter Rede keine Meldung (Teilsatz übersprungen).
use super::np::{self, Genus, Kasus};
use crate::contract::{EditSafety, Kind, Replacement};
use crate::rules::words::{Wd, TB_ART, TB_PRO, TB_PRP};
use crate::rules::{ev, rule_index, Ctx, Finding, EPOCHE_1901, NO_INSERTION};

pub(crate) const ID_KASUS_0019: &str = "OG-DE-KASUS-0019";
pub(crate) const ID_KASUS_0020: &str = "OG-DE-KASUS-0020";
pub(crate) const ID_KASUS_0021: &str = "OG-DE-KASUS-0021";

/// Verschmelzungen: (Verschmelzung, Präposition, Kasus, zulässige Genera). Quelle: Grammatik der Verschmelzung (G27).
const VERSCHMELZUNGEN: &[(&str, &str, Kasus, &[Genus])] = &[
    ("zum", "zu", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("zur", "zu", Kasus::Dat, &[Genus::Fem]),
    ("am", "an", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("ans", "an", Kasus::Akk, &[Genus::Neut]),
    ("im", "in", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("ins", "in", Kasus::Akk, &[Genus::Neut]),
    ("beim", "bei", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("vom", "von", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("vorm", "vor", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("hinterm", "hinter", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("hinters", "hinter", Kasus::Akk, &[Genus::Neut]),
    ("überm", "über", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("übers", "über", Kasus::Akk, &[Genus::Neut]),
    ("unterm", "unter", Kasus::Dat, &[Genus::Masc, Genus::Neut]),
    ("unters", "unter", Kasus::Akk, &[Genus::Neut]),
    ("aufs", "auf", Kasus::Akk, &[Genus::Neut]),
    ("fürs", "für", Kasus::Akk, &[Genus::Neut]),
    ("ums", "um", Kasus::Akk, &[Genus::Neut]),
    ("durchs", "durch", Kasus::Akk, &[Genus::Neut]),
];

/// Verschmelzung (Kleinschreibung): Präposition, Kasus und zulässige Genera. Verzweigung statt Listensuche (Laufzeit); die Menge
/// entspricht VERSCHMELZUNGEN (dort die Rückrichtung für den Vorschlag).
fn merging(w: &str) -> Option<(&'static str, Kasus, &'static [Genus])> {
    const M: &[Genus] = &[Genus::Masc, Genus::Neut];
    const F: &[Genus] = &[Genus::Fem];
    const N: &[Genus] = &[Genus::Neut];
    Some(match w {
        "zum" => ("zu", Kasus::Dat, M),
        "zur" => ("zu", Kasus::Dat, F),
        "am" => ("an", Kasus::Dat, M),
        "ans" => ("an", Kasus::Akk, N),
        "im" => ("in", Kasus::Dat, M),
        "ins" => ("in", Kasus::Akk, N),
        "beim" => ("bei", Kasus::Dat, M),
        "vom" => ("von", Kasus::Dat, M),
        "vorm" => ("vor", Kasus::Dat, M),
        "hinterm" => ("hinter", Kasus::Dat, M),
        "hinters" => ("hinter", Kasus::Akk, N),
        "überm" => ("über", Kasus::Dat, M),
        "übers" => ("über", Kasus::Akk, N),
        "unterm" => ("unter", Kasus::Dat, M),
        "unters" => ("unter", Kasus::Akk, N),
        "aufs" => ("auf", Kasus::Akk, N),
        "fürs" => ("für", Kasus::Akk, N),
        "ums" => ("um", Kasus::Akk, N),
        "durchs" => ("durch", Kasus::Akk, N),
        _ => return None,
    })
}

/// Feste Wendungen mit Pflichtverschmelzung (RK-G2-051, Koordinator): Präposition, Artikel, Nomen in der nicht verschmolzenen
/// Form (Kleinschreibung) und die Verschmelzung als Vorschlag. Nur am Satzende (Punkt, Ausrufe- oder Fragezeichen oder Textende),
/// damit eine Lage mit Attribut („an dem Ende der Straße“) nicht getroffen wird.
const WENDUNGEN: &[(&str, &str, &str, &str)] = &[
    ("zu", "dem", "beispiel", "zum Beispiel"),
    ("zu", "dem", "glück", "zum Glück"),
    ("in", "dem", "grunde", "im Grunde"),
    ("in", "dem", "allgemeinen", "im Allgemeinen"),
    ("an", "dem", "ende", "am Ende"),
    ("bei", "dem", "essen", "beim Essen"),
];

/// Befundpfad OG-DE-KASUS-0019 (Wendungsliste): die nicht verschmolzene Wendung am Satzende.
pub fn check_phrase(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_KASUS_0019) else {
        return;
    };
    for k in 0..ws.len().saturating_sub(2) {
        let (Some(a), Some(b), Some(c)) = (ws.get(k), ws.get(k + 1), ws.get(k + 2)) else {
            break;
        };
        if !super::sicher(a) || !super::sicher(b) || !super::sicher(c) {
            continue;
        }
        let (al, bl, cl) = (a.lower(), b.lower(), c.lower());
        let Some(&(_, _, _, suggestion)) = WENDUNGEN
            .iter()
            .find(|(p, d, n, _)| *p == al.as_ref() && *d == bl.as_ref() && *n == cl.as_ref())
        else {
            continue;
        };
        let rest = ctx.text.get(c.end as usize..).unwrap_or("").trim_start();
        if !(rest.is_empty() || rest.starts_with(['.', '!', '?'])) {
            continue;
        }
        let phrase = ctx
            .text
            .get(a.start as usize..c.end as usize)
            .unwrap_or("")
            .to_string();
        ctx.push(Finding {
            rule: regel,
            start: a.start,
            end: c.end,
            insertion: NO_INSERTION,
            related: vec![(a.start, a.end)],
            repl: vec![Replacement {
                value: suggestion.to_string(),
                safety: EditSafety::MultiToken,
            }],
            konfidenz: 900,
            evidence: vec![
                ev("conjunction", a.text),
                ev("anchor", &phrase),
                ev("expected", suggestion),
                ev("structure", "verschmelzung-wendung"),
            ],
        });
    }
}

/// Umgangssprachliche Verschmelzung (Kleinschreibung) mit ihrer Vollform (Verzweigung statt Listensuche).
fn umgangsform(w: &str) -> Option<&'static str> {
    Some(match w {
        "aufm" => "auf dem",
        "unterm" => "unter dem",
        "hinterm" => "hinter dem",
        "übern" => "über den",
        "vorm" => "vor dem",
        "für’n" | "für'n" => "für den",
        "mit’m" | "mit'm" => "mit dem",
        _ => return None,
    })
}

/// Artikel zur Vollform: Kasus und Genus (Singular).
fn artikel(kasus: Kasus, genus: Genus) -> Option<&'static str> {
    match (kasus, genus) {
        (Kasus::Dat, Genus::Masc | Genus::Neut) => Some("dem"),
        (Kasus::Dat, Genus::Fem) => Some("der"),
        (Kasus::Akk, Genus::Masc) => Some("den"),
        (Kasus::Akk, Genus::Fem) => Some("die"),
        (Kasus::Akk, Genus::Neut) => Some("das"),
        _ => None,
    }
}

/// Echte Superlative in adverbialer Verwendung („am besten“). Positive Formen auf -sten (ernsten, letzten) sind ausgeschlossen.
const SUPERLATIVE: &[&str] = &[
    "besten",
    "meisten",
    "wenigsten",
    "liebsten",
    "schönsten",
    "größten",
    "höchsten",
    "kleinsten",
    "jüngsten",
    "ältesten",
];

/// Superlativadverbien nach einer Präposition mit „dem“ (Kleinschreibung der Präposition).
const SUPERLATIV_PRAEP: [(&str, &str); 5] = [
    ("an", "am"),
    ("in", "im"),
    ("zu", "zum"),
    ("bei", "beim"),
    ("von", "vom"),
];

/// Befundpfad OG-DE-KASUS-0019: „an dem besten“ ohne folgendes Nomen.
pub fn check_superlativ(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(2) {
        let (Some(p), Some(d), Some(s)) = (ws.get(k), ws.get(k + 1), ws.get(k + 2)) else {
            break;
        };
        if p.tb() & TB_PRP == 0 || !super::sicher(p) || !super::sicher(d) || !super::sicher(s) {
            continue;
        }
        let pl = p.lower();
        let Some((_, together)) = SUPERLATIV_PRAEP.iter().find(|(a, _)| *a == pl.as_ref()) else {
            continue;
        };
        if d.lower() != "dem" || !d.an.iter().any(|a| np::is_det(&a.tag)) {
            continue;
        }
        if !SUPERLATIVE.contains(&s.lower().as_ref())
            || s.text.chars().next().is_none_or(|c| c.is_uppercase())
        {
            continue;
        }
        // Kein Komma nach dem Superlativ: dann ist das Nomen ausgelassen oder folgt in einer Aufzählung.
        if ctx
            .text
            .get(s.end as usize..)
            .unwrap_or("")
            .trim_start()
            .starts_with(',')
        {
            continue;
        }
        if ws.get(k + 3).is_some_and(|n| {
            n.an.iter()
                .any(|a| np::is_nomen(&a.tag) || np::is_adj(&a.tag))
        }) {
            continue;
        }
        let Some(regel) = rule_index(ID_KASUS_0019) else {
            break;
        };
        ctx.push(Finding {
            rule: regel,
            start: p.start,
            end: d.end,
            insertion: NO_INSERTION,
            related: vec![(s.start, s.end)],
            repl: vec![Replacement {
                value: (*together).to_string(),
                safety: EditSafety::MultiToken,
            }],
            konfidenz: 900,
            evidence: vec![
                ev("conjunction", p.text),
                ev("anchor", &format!("{} {}", d.text, s.text)),
                ev("expected", together),
                ev("structure", "verschmelzung-superlativ"),
            ],
        });
    }
}

/// Bloßes Nomen ohne Begleiter an Index `j` (np_ohne_begleiter verlangt ein Adjektiv davor).
fn bare_nomen(ws: &[Wd], j: usize) -> Option<np::Np> {
    let w = ws.get(j)?;
    if !super::sicher(w)
        || !w.an.iter().any(|a| np::is_nomen(&a.tag))
        || w.an.iter().any(|a| np::is_det(&a.tag))
    {
        return None;
    }
    Some(np::Np {
        start: j,
        end: j + 1,
        pron: false,
    })
}

/// Befundpfad OG-DE-KASUS-0020: Verschmelzung, deren Kasus und Genus zum bloßen Nomen danach nicht passen.
pub fn check_kongruenz(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len() {
        let Some(v) = ws.get(k) else { break };
        if v.tb() & (TB_PRP | TB_ART | TB_PRO) == 0 || !super::sicher(v) {
            continue;
        }
        let vl = v.lower();
        let Some((praep, kasus, genera)) = merging(&vl) else {
            continue;
        };
        if !v
            .an
            .iter()
            .any(|a| np::is_det(&a.tag) || a.tag.starts_with("PRP"))
        {
            continue;
        }
        let Some(obj) = np::np_without_begleiter(ws, k + 1).or_else(|| bare_nomen(ws, k + 1))
        else {
            continue;
        };
        if obj.start != k + 1 || obj.pron {
            continue;
        }
        if ws.get(obj.end).is_some_and(|n| {
            n.an.iter()
                .any(|a| np::is_nomen(&a.tag) || np::is_adj(&a.tag))
        }) {
            continue;
        }
        let ls = np::lesarten(ws, &obj);
        // Eindeutig: singularisch mit bekanntem, einheitlichem Genus. Der Kasus der Lesarten ist gleichgültig: die Verschmelzung
        // selbst verlangt den Kasus der Präposition, das Nomen muss nur zum Genus passen.
        if ls.is_empty() || ls.iter().any(|l| l.plural || l.genus.is_none()) {
            continue;
        }
        let Some(genus) = ls.first().and_then(|l| l.genus) else {
            continue;
        };
        if ls.iter().any(|l| l.genus != Some(genus)) || genera.contains(&genus) {
            continue;
        }
        let Some(head) = ws.get(obj.end - 1) else {
            continue;
        };
        // Eigenname, Bindestrich-Kompositum oder Apostroph-Fügung („im Dagmar“, „Im Energie- und …“, „Jeanne d’Arc“): kein bloßes Nomen.
        if head.an.iter().any(|a| a.tag.starts_with("EIG"))
            || head.text.ends_with('-')
            || ctx
                .text
                .get(head.end as usize..)
                .unwrap_or("")
                .starts_with('-')
        {
            continue;
        }
        if ws
            .get(obj.end)
            .is_some_and(|n| n.text.starts_with("d’") || n.text.starts_with("d'"))
        {
            continue;
        }
        // Vorschlag: die passende Verschmelzung zu Präposition, Kasus und Genus, sonst Präposition mit Artikel.
        let suggestion_praep = VERSCHMELZUNGEN
            .iter()
            .find(|(_, p, kas, gen)| *p == praep && *kas == kasus && gen.contains(&genus))
            .map(|(w, _, _, _)| (*w).to_string())
            .or_else(|| artikel(kasus, genus).map(|a| format!("{praep} {a}")));
        let Some(vorschlag_praep) = suggestion_praep else {
            continue;
        };
        let phrase = ctx
            .text
            .get(v.start as usize..head.end as usize)
            .unwrap_or("")
            .to_string();
        let Some(regel) = rule_index(ID_KASUS_0020) else {
            break;
        };
        ctx.push(Finding {
            rule: regel,
            start: v.start,
            end: head.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: format!("{vorschlag_praep} {}", head.text),
                safety: EditSafety::SuggestOnly,
            }],
            konfidenz: 900,
            evidence: vec![
                ev("conjunction", praep),
                ev("anchor", &phrase),
                ev("expected", &vorschlag_praep),
                ev("structure", "verschmelzung-kongruenz"),
            ],
        });
    }
}

/// Befundpfad OG-DE-KASUS-0021: umgangssprachliche Verschmelzung im Erzähltext (nie in Rede; der Aufrufer prüft das).
pub fn pruefe_umgangssprache(ctx: &mut Ctx, ws: &[Wd]) {
    // Koordinator: Optionen schweigen in der Schreibung 1901.
    if ctx.epoch == EPOCHE_1901 {
        return;
    }
    for w in ws {
        // Umgangsformen haben oft keine Analyse im Lexikon: nur abgeschnittene oder elidierte Wörter sind ausgeschlossen.
        if w.truncated || w.elided {
            continue;
        }
        let wl = w.lower();
        let Some(vollform) = umgangsform(&wl) else {
            continue;
        };
        let Some(regel) = rule_index(ID_KASUS_0021) else {
            break;
        };
        ctx.push_with_kind(
            Finding {
                rule: regel,
                start: w.start,
                end: w.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: (*vollform).to_string(),
                    safety: EditSafety::SuggestOnly,
                }],
                konfidenz: 900,
                evidence: vec![
                    ev("anchor", w.text),
                    ev("expected", vollform),
                    ev("structure", "verschmelzung-umgangssprache"),
                ],
            },
            Kind::Option,
        );
    }
}
