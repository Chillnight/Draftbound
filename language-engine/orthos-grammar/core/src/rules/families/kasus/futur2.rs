// W7-GrammatikEngine RK24-REST (Katalog GRAM-G2-008 und GRAM-G2-009): OG-DE-VERB-0076, vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36).
// Futur ohne Hilfsverb: finites „werden“ (Präsens) als einziges finites Verb, ein Subjekt im Nominativ und eine Akkusativphrase (also kein
// Vorgangspassiv), am Teilsatzende ein Partizip II („Der Hersteller wird das Update im Mai veröffentlicht“, „Bis morgen werde ich den
// Bericht geschrieben“). Ersatz: der Infinitiv (Futur I) oder das Partizip mit „haben“ bzw. „sein“ (Futur II).
// Zweiter Zweig: „wird … abgelaufen haben“ mit einem Verb, das das Perfekt mit „sein“ bildet: Ersatz „sein“.
// Guards: Zeit- und Maßphrasen sind kein Objekt (Passiv mit Zeitangabe), Dativphrasen auch nicht, nach der Objektphrase nur eine
// Präpositionalgruppe oder ein Zeitadverb (Wegangaben wie „die Treppe hinunter“ bleiben still), Partizipien mit Richtungspartikel
// (hin-, her-) bleiben still, kein zweites finites Verb im Teilsatz. Konfidenz 880 (wahrscheinlicher Fehler).
// Komplexität je Teilsatz: O(w * Phrase).
use super::listen;
use super::np;
use crate::contract::{EditSafety, Replacement};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

const ID: &str = "OG-DE-VERB-0076";
/// Verben, deren Perfekt mit „sein“ gebildet wird und die in listen::SEIN_PERFEKT fehlen (nur für diese Regel).
const SEIN_ZUSATZ: &[&str] = &["ablaufen", "entfliehen", "entkommen", "fliehen"];
/// Zeitadverbien, die hinter der Objektphrase stehen dürfen.
const ZEITADVERB: &[&str] = &[
    "bald",
    "bereits",
    "dann",
    "gewiss",
    "hoffentlich",
    "längst",
    "noch",
    "schon",
    "sicher",
    "vermutlich",
    "wohl",
];
const RICHTUNG: &[&str] = &["hin", "her", "empor", "entlang", "vorbei", "nieder"];

fn werden_praesens(w: &Wd) -> bool {
    let fin: Vec<_> =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .collect();
    !w.first_upper()
        && !fin.is_empty()
        && fin.iter().all(|a| &*a.lemma == "werden")
        && fin.iter().any(|a| a.tag.contains(":PRÄ"))
}

fn pa2_clear(w: &Wd) -> bool {
    // Das Partizip II gleicht bei regelmäßigen Verben der Form der 3. Person Singular („veröffentlicht“): finite Nebenlesarten schaden nicht.
    !w.first_upper()
        && !w.declared
        && w.an.iter().any(|a| a.tag.starts_with("VER:PA2"))
        && !w.an.iter().any(|a| tags::ver_inf(&a.tag))
}

fn praeposition(w: &Wd) -> bool {
    w.an.iter().any(|a| a.tag.starts_with("PRP"))
        || matches!(
            w.lower().as_ref(),
            "am" | "im" | "zum" | "zur" | "vom" | "beim" | "ins" | "ans"
        )
}

/// Zwischen Objektphrase (`von`) und Partizip (`bis`, exklusiv): nichts, Zeitadverbien oder eine Präpositionalgruppe.
fn after_objekt_ok(ws: &[Wd], from: usize, to: usize) -> bool {
    let rest = ws.get(from..to).unwrap_or(&[]);
    let mut i = 0;
    while rest
        .get(i)
        .is_some_and(|w| ZEITADVERB.contains(&w.lower().as_ref()))
    {
        i += 1;
    }
    if i >= rest.len() {
        return true;
    }
    praeposition(&rest[i])
        && rest[i..].iter().all(|w| {
            praeposition(w)
                || w.number
                || w.an.is_empty()
                || w.an.iter().any(|a| {
                    ["ART", "ADJ", "SUB", "EIG", "PRO", "ZAL"]
                        .iter()
                        .any(|p| a.tag.starts_with(p))
                })
        })
}

fn has_akk(ws: &[Wd], o: &np::Np) -> bool {
    let ls = np::lesarten(ws, o);
    !ls.is_empty()
        && ls.iter().any(|l| l.kasus == np::Kasus::Akk)
        && !ls.iter().all(|l| l.kasus == np::Kasus::Dat)
}

fn has_nom(ws: &[Wd], o: &np::Np, numerus: &[(u8, bool)]) -> bool {
    np::lesarten(ws, o)
        .iter()
        .any(|l| l.kasus == np::Kasus::Nom && numerus.iter().any(|(_, pl)| *pl == l.plural))
}

/// Befundpfad OG-DE-VERB-0076 je Teilsatz.
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID) else { return };
    let n = ws.len();
    if n < 4 {
        return;
    }
    let Some(k) = (0..n).find(|&i| werden_praesens(&ws[i])) else {
        return;
    };
    // Kein weiteres finites Verb im Teilsatz (Nebensatz, Koordination).
    if (0..n - 1).any(|i| {
        i != k
            && !ws[i].first_upper()
            && ws[i].an.iter().any(|a| tags::finite(&a.tag).is_some())
            && !ws[i].an.iter().any(|a| {
                a.tag.starts_with("ADJ") || a.tag.starts_with("ADV") || a.tag.starts_with("SUB")
            })
    }) {
        return;
    }
    let last = &ws[n - 1];
    // Zweig 2: „wird … abgelaufen haben“ mit Sein-Verb.
    if last.lower() == "haben" {
        let pa = &ws[n - 2];
        let sein_verb = pa.an.iter().any(|a| {
            a.tag.starts_with("VER:PA2")
                && (SEIN_ZUSATZ.contains(&&*a.lemma) || listen::SEIN_PERFEKT.contains(&&*a.lemma))
        });
        if k + 2 < n && sein_verb && pa2_clear(pa) {
            // Mit Akkusativobjekt vor dem Partizip bildet das Verb das Perfekt mit „haben“: still.
            let mut j = k + 1;
            while ws.get(j).is_some_and(super::is_adverb) {
                j += 1;
            }
            let objekt_akk = np::np_at(ws, j).is_some_and(|o| {
                o.end < n - 2
                    && !np::zeitangabe(ws, &o)
                    && has_akk(ws, &o)
                    && !np::lesarten(ws, &o)
                        .iter()
                        .any(|l| l.kasus == np::Kasus::Nom)
            });
            if !objekt_akk {
                let evidence = vec![
                    ev("verb", ws[k].text),
                    ev("verb2", pa.text),
                    ev("expected", "sein"),
                ];
                let repl = vec![Replacement {
                    value: "sein".to_string(),
                    safety: EditSafety::SingleToken,
                }];
                ctx.push(Finding {
                    rule: regel,
                    start: last.start,
                    end: last.end,
                    insertion: NO_INSERTION,
                    related: vec![(pa.start, pa.end)],
                    repl,
                    konfidenz: 880,
                    evidence,
                });
            }
        }
        return;
    }
    if !pa2_clear(last) {
        return;
    }
    let lower = last.lower();
    if RICHTUNG.iter().any(|p| lower.starts_with(p))
        || ws.get(n - 2).is_some_and(|w| w.lower() == "zu")
    {
        return;
    }
    let numerus = np::verb_numerus(&ws[k]);
    if numerus.is_empty() {
        return;
    }
    let mut j = k + 1;
    while ws.get(j).is_some_and(super::is_adverb) {
        j += 1;
    }
    // Ein einzelner Eigenname (ohne Begleiter) ist eine Nominativphrase.
    let name = |i: usize| {
        ws.get(i).is_some_and(|w| {
            w.first_upper()
                && (w.declared || w.an.is_empty() || w.an.iter().all(|a| a.tag.starts_with("EIG:")))
        })
    };
    let Some(erste) = np::np_at(ws, j).or_else(|| {
        name(j).then_some(np::Np {
            start: j,
            end: j + 1,
            pron: false,
        })
    }) else {
        return;
    };
    let first_name = name(erste.start) && erste.end == erste.start + 1;
    // Aufbau A (Subjekt vor „werden“): hinter dem Verb nur die Objektphrase; Aufbau B (Subjekt hinter „werden“): erst Subjekt, dann Objekt.
    let obj = if np::subjekt_before(ws, k, &numerus, &erste) {
        erste
    } else if first_name
        || has_nom(ws, &erste, &numerus)
        || (erste.pron
            && ws
                .get(erste.start)
                .is_some_and(|w| matches!(&*w.lower(), "ich" | "du" | "er" | "wir" | "ihr")))
    {
        let mut m = erste.end;
        while ws.get(m).is_some_and(super::is_adverb) {
            m += 1;
        }
        match np::np_at(ws, m) {
            Some(zweite) => zweite,
            None => return,
        }
    } else {
        return;
    };
    if obj.end >= n || np::zeitangabe(ws, &obj) || np::idiom(ws, &obj) || !has_akk(ws, &obj) {
        return;
    }
    // Ein Dativpronomen allein (mir, dir, ihm) ist kein Akkusativ.
    if obj.pron
        && ws
            .get(obj.start)
            .is_some_and(|w| matches!(&*w.lower(), "mir" | "dir" | "ihm" | "ihnen"))
    {
        return;
    }
    if !after_objekt_ok(ws, obj.end, n - 1) {
        return;
    }
    let lemmas: Vec<&str> = last
        .an
        .iter()
        .filter(|a| a.tag.starts_with("VER:PA2"))
        .map(|a| &*a.lemma)
        .collect();
    let Some(&lemma) = lemmas.first() else {
        return;
    };
    if lemmas.iter().any(|l| *l != lemma) || lemma.contains(' ') {
        return;
    }
    let hilfs = if SEIN_ZUSATZ.contains(&lemma) || listen::SEIN_PERFEKT.contains(&lemma) {
        "sein"
    } else {
        "haben"
    };
    let repl = vec![
        Replacement {
            value: lemma.to_string(),
            safety: EditSafety::SingleToken,
        },
        Replacement {
            value: format!("{} {}", last.text, hilfs),
            safety: EditSafety::SingleToken,
        },
    ];
    let evidence = vec![
        ev("verb", ws[k].text),
        ev("verb2", last.text),
        ev("expected", lemma),
    ];
    ctx.push(Finding {
        rule: regel,
        start: last.start,
        end: last.end,
        insertion: NO_INSERTION,
        related: vec![(ws[k].start, ws[k].end)],
        repl,
        konfidenz: 880,
        evidence,
    });
}
