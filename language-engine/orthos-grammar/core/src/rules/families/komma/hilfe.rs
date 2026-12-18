// W7-GrammatikEngine: Hilfen der Familie KOMMA für M4-D13 (OG-DE-KOMMA-0008 bis 0012), vorbehaltlich C0.
// Arbeitet nur auf Wortsichten (words::Wd) und Tags. Kasus- und Numerusangaben stammen aus allen Lesarten eines Wortes;
// eine Phrase trägt nur die Paare (Kasus, Numerus), die alle ihre Wörter gemeinsam haben. Deklarierte oder abgeschnittene
// Wörter ergeben keine Aussage. Eigene, eigenformulierte Hilfen: keine fremden Familienmodule, keine Valenz- oder Historikdaten.
// Komplexität je Aufruf: O(Wörter der Phrase * Lesarten je Wort), Lesarten höchstens 64.
use crate::contract::{EditSafety, Kind, Replacement, Token};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{rule_index, Ctx, Finding, NO_INSERTION};

/// Kasuskürzel im Tag (ersten drei Teile), z. B. SUB:NOM:SIN:MAS, ART:DEF:DAT:PLU:FEM, EIG:AKK:SIN:FEM.
pub const KASUS: [&str; 4] = ["NOM", "AKK", "DAT", "GEN"];

/// Kasus eines Tags, sonst None.
pub fn kasus_from(tag: &str) -> Option<&'static str> {
    tag.split(':')
        .take(3)
        .find_map(|p| KASUS.iter().copied().find(|k| *k == p))
}

/// Numerus eines Tags (SIN oder PLU, innerhalb der ersten fünf Teile), sonst None.
pub fn numerus_from(tag: &str) -> Option<&'static str> {
    tag.split(':').take(5).find_map(|p| match p {
        "SIN" => Some("SIN"),
        "PLU" => Some("PLU"),
        _ => None,
    })
}

fn push_unique<T: PartialEq>(v: &mut Vec<T>, x: T) {
    if !v.contains(&x) {
        v.push(x);
    }
}

/// Paare (Kasus, Numerus) aller Lesarten eines Wortes. Ohne Numerusangabe gelten beide Numeri.
pub fn pairs(w: &Wd) -> Vec<(&'static str, &'static str)> {
    let mut out: Vec<(&'static str, &'static str)> = Vec::new();
    for a in &w.an {
        let Some(k) = kasus_from(&a.tag) else {
            continue;
        };
        match numerus_from(&a.tag) {
            Some(n) => push_unique(&mut out, (k, n)),
            None => {
                push_unique(&mut out, (k, "SIN"));
                push_unique(&mut out, (k, "PLU"));
            }
        }
    }
    out
}

/// Artikel oder Possessivbegleiter (ART, PRO:POS) in mindestens einer Lesart.
pub fn artikel(w: &Wd) -> bool {
    !w.declared
        && w.an
            .iter()
            .any(|a| a.tag.starts_with("ART:") || a.tag.starts_with("PRO:POS:"))
}

/// Attributives Adjektiv in mindestens einer Lesart.
pub fn adjektiv(w: &Wd) -> bool {
    !w.declared && w.an.iter().any(|a| a.tag.starts_with("ADJ:"))
}

/// Substantiv (SUB) mit Großschreibung in mindestens einer Lesart.
pub fn substantiv(w: &Wd) -> bool {
    !w.declared && w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("SUB:"))
}

/// Eigenname (EIG) mit Großschreibung in mindestens einer Lesart.
pub fn eigenname(w: &Wd) -> bool {
    !w.declared && w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("EIG:"))
}

/// Kopf einer Nominalphrase: Substantiv oder Eigenname.
pub fn head(w: &Wd) -> bool {
    substantiv(w) || eigenname(w)
}

/// Nominalphrase ab Index s: [Artikel]? Adjektiv* Kopf [Eigenname als Nachtrag, z. B. „Herr Berger“].
/// Rückgabe: Endindex (exklusiv), sonst None.
pub fn np_end(ws: &[Wd], s: usize) -> Option<usize> {
    let mut k = s;
    if ws.get(k).is_some_and(artikel) {
        k += 1;
    }
    while ws.get(k).is_some_and(adjektiv) {
        k += 1;
    }
    if !ws.get(k).is_some_and(head) {
        return None;
    }
    k += 1;
    while let Some(w) = ws.get(k) {
        let after_head = k.checked_sub(1).and_then(|p| ws.get(p)).is_some_and(head);
        if eigenname(w) && after_head {
            k += 1;
        } else {
            break;
        }
    }
    Some(k)
}

/// Gemeinsame Paare (Kasus, Numerus) der Phrase ws[s..e]. Ein Eigenname nach einem Kopf (Titel + Name) trägt keine eigene
/// Festlegung. Ein deklariertes oder abgeschnittenes Wort oder ein Wort ohne Kasus macht die Phrase unbestimmt (leer).
pub fn np_pairs(ws: &[Wd], s: usize, e: usize) -> Vec<(&'static str, &'static str)> {
    let Some(part) = ws.get(s..e) else {
        return Vec::new();
    };
    let mut gemeinsam: Option<Vec<(&'static str, &'static str)>> = None;
    for (i, w) in part.iter().enumerate() {
        if w.declared || w.truncated {
            return Vec::new();
        }
        let title_name = i > 0 && eigenname(w) && part.get(i - 1).is_some_and(head);
        if title_name {
            continue;
        }
        let p = pairs(w);
        if p.is_empty() {
            return Vec::new();
        }
        gemeinsam = Some(match gemeinsam {
            None => p,
            Some(g) => g.into_iter().filter(|x| p.contains(x)).collect(),
        });
    }
    gemeinsam.unwrap_or_default()
}

/// Finite Lesart irgendeiner Person und Zahl, keine deklarierten oder abgeschnittenen Wörter.
pub fn finit(w: &Wd) -> bool {
    !w.declared && !w.truncated && w.an.iter().any(|a| tags::finite(&a.tag).is_some())
}

/// Nur Verblesarten (VER:…): jede Lesart des Wortes ist ein Verb. Ein Wort mit einer Adjektiv- oder Partizipienlesart
/// (vertieft, heitere) ist mehrdeutig und trägt keine Verbaussage (Mehrdeutigkeit ⇒ kein Befund).
pub fn only_verb(w: &Wd) -> bool {
    !w.declared
        && !w.truncated
        && !w.an.is_empty()
        && w.an.iter().all(|a| a.tag.starts_with("VER:"))
}

/// Finite Lesart der 3. Person mit dem gegebenen Numerus.
pub fn verb_3(w: &Wd, numerus: &str) -> bool {
    verb_with(w, b'3', numerus)
}

/// Finite Lesart mit Person und Numerus (Kongruenz mit einem Subjekt).
pub fn verb_with(w: &Wd, person: u8, numerus: &str) -> bool {
    !w.declared
        && !w.truncated
        && w.an.iter().any(|a| {
            tags::finite(&a.tag).is_some_and(|f| f.person == person && f.number == numerus)
        })
}

/// Imperativlesart (VER:IMP).
pub fn imperativ(w: &Wd) -> bool {
    !w.declared && w.an.iter().any(|a| a.tag.starts_with("VER:IMP"))
}

/// Subjektpronomen in Kleinschreibung mit Person und Numerus. Er, es und sie (3. Person) sind die häufigsten Formen;
/// „sie“ ist sowohl 3. Person Singular als auch Plural.
pub fn subjektpronomen(w: &Wd) -> Option<&'static [(u8, &'static str)]> {
    if w.declared {
        return None;
    }
    match w.text {
        "ich" => Some(&[(b'1', "SIN")]),
        "du" => Some(&[(b'2', "SIN")]),
        "er" | "es" => Some(&[(b'3', "SIN")]),
        "sie" => Some(&[(b'3', "SIN"), (b'3', "PLU")]),
        "wir" => Some(&[(b'1', "PLU")]),
        "ihr" => Some(&[(b'2', "PLU")]),
        _ => None,
    }
}

/// Nominativlesart eines Personalpronomens (PRO:PER:NOM).
pub fn nominativ_pronomen(w: &Wd) -> bool {
    !w.declared && w.an.iter().any(|a| a.tag.starts_with("PRO:PER:NOM"))
}

/// Befund „Komma entfernen“ (unzulässiges Komma): keine Einfügeposition, Ersatz leer und nur als Vorschlag
/// (SuggestOnly). Kein Befund, wenn an dieser Stelle schon ein Befund liegt (keine Doppelbefunde).
pub fn finding_remove(
    ctx: &mut Ctx,
    id: &str,
    komma: &Token,
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    finding_remove_kind(ctx, id, komma, konf, evidence, Kind::Error);
}

/// Wie befund_entfernen, mit wählbarer Befundart (GLP1-026, Runde 2: Option bei mehr als zwei Gliedern).
pub fn finding_remove_kind(
    ctx: &mut Ctx,
    id: &str,
    komma: &Token,
    konf: u16,
    evidence: Vec<(String, String)>,
    kind: Kind,
) {
    let Some(rule) = rule_index(id) else { return };
    if ctx.text.get(komma.start as usize..komma.end as usize) != Some(",") {
        return;
    }
    if ctx
        .out
        .iter()
        .any(|f| f.insertion == komma.start || (f.start < komma.end && f.end > komma.start))
    {
        return;
    }
    ctx.push_with_kind(
        Finding {
            rule,
            start: komma.start,
            end: komma.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: String::new(),
                safety: EditSafety::SuggestOnly,
            }],
            konfidenz: konf,
            evidence,
        },
        kind,
    );
}
