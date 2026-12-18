// W7-GrammatikEngine GL-2b: Appositionskasus der Familie KONGRUENZ, vorbehaltlich C0. Nur sichere Befunde (G24).
// OG-DE-KONGRUENZ-0008: Eine Apposition steht im Kasus ihres Bezugsnomens (Q-G02 DEUGRA S. 80: „Kasusgleichheit“).
//   Bezug ist ein Eigenname direkt nach einer Präposition mit festem Kasus (Q-G02 DEUGRA S. 68: Dativ aus, bei, gegenüber,
//   mit, nach, seit, von, zu; Akkusativ bis, durch, für, gegen, ohne, um). Die Apposition beginnt mit „der“ oder „das“ im
//   Nominativ: Befund mit Ersatz „dem“ (Dativ) bzw. „den“ (Akkusativ, nur maskulin). „das“ im Akkusativ ist korrekt.
// Geschlossene Apposition: nach dem Nomen folgt ein Satzzeichen oder das Satzende (sonst könnte „der“ einen Hauptsatz
// einleiten, z. B. „mit Peter, der Lehrer ist krank“).
use super::super::super::words::Wd;
use super::super::super::{ev, rule_index, Ctx, Finding, NO_INSERTION};
use super::flex::pure_nomen;
use crate::contract::{EditSafety, Replacement};

pub(crate) const ID_0008: &str = "OG-DE-KONGRUENZ-0008";

/// Konfidenz (Tausendstel): ausschließlich sichere Befunde (G24).
const KONF_SICHER: u16 = 900;

/// Präpositionen mit Dativ (Q-G02 DEUGRA S. 68).
const DATIV_PRAEP: [&str; 8] = [
    "aus",
    "bei",
    "gegenüber",
    "mit",
    "nach",
    "seit",
    "von",
    "zu",
];
/// Präpositionen mit Akkusativ (Q-G02 DEUGRA S. 68).
const AKK_PRAEP: [&str; 6] = ["bis", "durch", "für", "gegen", "ohne", "um"];

/// Die Apposition ist mit dem Ende des Nomens geschlossen: Satzzeichen oder Satzende folgt.
fn closed(rest: &str) -> bool {
    let t = rest.trim_start();
    t.is_empty()
        || t.starts_with(',')
        || t.starts_with('.')
        || t.starts_with('!')
        || t.starts_with('?')
        || t.starts_with(';')
}

/// OG-DE-KONGRUENZ-0008 für die Wörter eines Teilsatzes (Positionen aus dem Gesamttext `ctx.text`).
pub fn check_apposition(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0008) else {
        return;
    };
    let text = ctx.text;
    for j in 0..ws.len() {
        if j + 3 >= ws.len() {
            break;
        }
        let (p, e, a, n) = (&ws[j], &ws[j + 1], &ws[j + 2], &ws[j + 3]);
        let pl = p.lower();
        let kasus = if DATIV_PRAEP.contains(&&*pl) {
            "DAT"
        } else if AKK_PRAEP.contains(&&*pl) {
            "AKK"
        } else {
            continue;
        };
        if !p.an.iter().any(|x| x.tag.starts_with("PRP")) {
            continue;
        }
        // Bezug: Eigenname direkt nach der Präposition, Komma unmittelbar danach (kein weiteres Wort dazwischen).
        if e.declared || !e.first_upper() || !e.an.iter().any(|x| x.tag.starts_with("EIG:")) {
            continue;
        }
        if text
            .get(e.end as usize..a.start as usize)
            .is_none_or(|between| between.trim() != ",")
        {
            continue;
        }
        // Apposition: Artikel „der“ oder „das“, danach ein Substantiv im Singular mit passendem Genus.
        let artikel = a.lower();
        if (artikel != "der" && artikel != "das") || !a.an.iter().any(|x| x.tag.starts_with("ART:"))
        {
            continue;
        }
        let Some((_, genus)) = pure_nomen(n) else {
            continue;
        };
        if (artikel == "der" && genus != "MAS") || (artikel == "das" && genus != "NEU") {
            continue;
        }
        let replacement = match (kasus, &*artikel) {
            ("DAT", _) => "dem",
            ("AKK", "der") => "den",
            _ => continue,
        };
        if !text.get(n.end as usize..).is_some_and(closed) {
            continue;
        }
        let struktur = if kasus == "DAT" {
            "apposition-dativ"
        } else {
            "apposition-akkusativ"
        };
        ctx.push(Finding {
            rule: regel,
            start: a.start,
            end: n.end,
            insertion: NO_INSERTION,
            related: vec![(p.start, p.end), (e.start, e.end)],
            repl: vec![Replacement {
                value: replacement.to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_SICHER,
            evidence: vec![
                ev("conjunction", p.text),
                ev("subject", e.text),
                ev("anchor", a.text),
                ev("expected", replacement),
                ev("structure", struktur),
            ],
        });
    }
}
