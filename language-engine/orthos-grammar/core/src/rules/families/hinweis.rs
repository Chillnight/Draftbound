// W7-GrammatikEngine: Familie HINWEIS (GL-5, neu), vorbehaltlich C0. Bedeutungsabhängige Schreibung (Glossar A-H) als
// Hinweis, nie als Fehler: Befundart Hint (Kind::Hint), ohne Ersetzung, Sicherheitsklasse 800 (likely), G24.
// OG-DE-HINWEIS-0001 (03.09 Semantisches Prinzip; GL-3-Übergabe 03.25, 04.15): Verbindungen mit „bleiben“ oder „lassen“ als
//   zweitem Bestandteil. Bei übertragener Bedeutung ist auch Zusammenschreibung möglich (RW 2024 § 34 E7, Q-N01 Z. 6089 bis
//   6112). Geschlossene Paare aus E7 und dem Wörterverzeichnis (Z. 20165, 25945, 31477, 38374); jedes Paar ist dort mit beiden
//   Schreibungen belegt. Andere „lassen“-Verbindungen ohne belegte Zusammenschreibung bleiben ohne Befund.
//   Runde 2 (P9): auch getrennte Stellung im Teilsatz („Er ließ den Hund sitzen“): das finite Verb der zweiten Bedeutung steht
//   vor dem Infinitiv der ersten, höchstens sechs Wörter weiter und ohne weiteres finites Verb dazwischen (Teilsatzschicht).
// OG-DE-HINWEIS-0002 (04.17 Wortgruppenlexikalisierung): „recht/Recht haben“ und vier verwandte Wortgruppen. Klein- oder
//   Großschreibung hängt von der Bedeutung ab (RW 2024 § 56 E2; Wörterverzeichnis Z. 35870).
// Kollektivum-Kongruenz (07.41) liegt in agree.rs (DB-DE-AGREE-0001, Hinweiszweig „kollektiv“), nicht hier.
// Die Hinweise der Runde 2 (HINWEIS-0003 bis -0009) liegen in hinweis_gl5.rs.
// Laufzeit (Runde 2): kein Wortklassenaufbau je Satz; die Vergleiche laufen direkt auf den Wörtern und erst nach dem Vorfilter.
// Abschaltung: jede Regel wird vor ihrer Arbeit über die Maske geprüft (abgeschaltete Regeln rechnen nichts).
use super::super::sicht::ViewCell;
use super::super::words::Wd;
use super::super::words::TB_FIN;
use super::super::Ctx;
use super::gl5index::{with_klein, Karte, Prefilter};
use super::semantik::equal_klein;
use super::stil::{benachbart, excerpt, BEGLEITER};
use crate::contract::{Kind, Segmentation, Sentence};
use crate::rules::tags;
use crate::rules::{ev, Finding, NO_INSERTION, R_HINWEIS_0001, R_HINWEIS_0002};
use std::sync::OnceLock;

/// Konfidenz der Hinweise (Tausendstel): Bedeutungsabhängigkeit ist belegt, die Entscheidung bleibt beim Schreibenden.
pub const KONF_HINWEIS: u16 = 800;

/// (erster Bestandteil, zweiter Bestandteil, zusammengeschriebene Form) mit bedeutungsabhängiger Schreibung.
const BLEIBEN_LASSEN: &[(&str, &str, &str)] = &[
    ("sitzen", "bleiben", "sitzenbleiben"),
    ("sitzen", "lassen", "sitzenlassen"),
    ("stehen", "lassen", "stehenlassen"),
    ("liegen", "bleiben", "liegenbleiben"),
    ("kennen", "lernen", "kennenlernen"),
    ("gehen", "lassen", "gehenlassen"),
];

/// Wortgruppen mit „recht“ oder „unrecht“, deren Schreibung (Groß- oder Kleinschreibung) von der Bedeutung abhängt.
const RECHT_GRUPPEN: &[(&str, &str)] = &[
    ("recht", "haben"),
    ("recht", "geben"),
    ("recht", "bekommen"),
    ("unrecht", "haben"),
    ("unrecht", "bekommen"),
    ("unrecht", "geben"),
    ("unrecht", "tun"),
];

/// Zustandsadverbien vor „gehen lassen“, bei denen keine Zusammenschreibung belegt ist (Idiome).
const IDIOM_VORWORT: &[&str] = &["gut", "wohl", "schlecht", "schön", "besser"];

/// Rollen der Wörter in den Listen von HINWEIS-0001 und -0002 als Bits (Runde 3, Vorprüfung je Wort).
const ROLLE_A: u8 = 1;
const ROLLE_B: u8 = 2;
const ROLLE_Z: u8 = 4;
const ROLLE_RA: u8 = 8;
const ROLLE_RB: u8 = 16;

fn roles_map() -> &'static Karte<u8> {
    static KARTE: OnceLock<Karte<u8>> = OnceLock::new();
    KARTE.get_or_init(|| {
        let mut k: Karte<u8> = Karte::default();
        for &(a, b, z) in BLEIBEN_LASSEN {
            *k.entry(a).or_insert(0) |= ROLLE_A;
            *k.entry(b).or_insert(0) |= ROLLE_B;
            *k.entry(z).or_insert(0) |= ROLLE_Z;
        }
        for &(a, b) in RECHT_GRUPPEN {
            *k.entry(a).or_insert(0) |= ROLLE_RA;
            *k.entry(b).or_insert(0) |= ROLLE_RB;
        }
        k
    })
}

/// Rollenbits eines Wortes (Kleinform, ohne Kopie); 0 für Wörter ohne Rolle.
fn roles(text: &str) -> u8 {
    static VORFILTER: OnceLock<Prefilter> = OnceLock::new();
    let before = VORFILTER.get_or_init(|| Prefilter::aus(roles_map().keys().copied()));
    // ASCII-Wörter: Länge und Anfangsbyte (klein) genügen für die Vorprüfung, ohne Kopie.
    if text.is_ascii() {
        let length = text.len();
        let Some(&erstes) = text.as_bytes().first() else {
            return 0;
        };
        if !before.fits_byte(erstes.to_ascii_lowercase(), length) {
            return 0;
        }
    }
    with_klein(text, |k| {
        if before.fits(k) {
            roles_map().get(k).copied().unwrap_or(0)
        } else {
            0
        }
    })
    .unwrap_or(0)
}

/// Fügt einen Hinweis (Befundart Hint) hinzu. Ohne Ersetzung.
fn hinweis(ctx: &mut Ctx, regel: u16, start: u32, end: u32, evidence: Vec<(String, String)>) {
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: Vec::new(),
            konfidenz: KONF_HINWEIS,
            evidence,
        },
        Kind::Hint,
    );
}

/// Kleingeschriebenes Wort (Verbform); großgeschriebene Formen wie „Kennenlernen“ sind Substantive mit fester Schreibung.
fn verb_form(w: &Wd) -> bool {
    w.text.chars().next().is_some_and(|c| c.is_lowercase())
}

/// Vorfilter (Runde 3): enthält der Text einen der Stämme lass, bleib, lern, recht, Recht, ließ? Ein Durchlauf über die Bytes; alle
/// Stämme beginnen mit l, b, r oder R (ASCII), also liegen die Treffer auf Zeichengrenzen wie bei str::contains.
fn contains_stem(s: &str) -> bool {
    const STAEMME: [&[u8]; 6] = [
        b"lass",
        b"bleib",
        b"lern",
        b"recht",
        b"Recht",
        "ließ".as_bytes(),
    ];
    let b = s.as_bytes();
    (0..b.len()).any(|i| {
        matches!(b[i], b'l' | b'b' | b'r' | b'R') && STAEMME.iter().any(|st| b[i..].starts_with(st))
    })
}

/// Prüft einen Satz auf bedeutungsabhängige Schreibung (Befundart Hint). Nie ein Fehler.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    // Maske vor der Arbeit: sind beide Regeln abgeschaltet, unterbleibt jede Prüfung (auch die Lexikabfrage der Sicht).
    if ctx
        .disabled
        .range_from(R_HINWEIS_0001 as usize, R_HINWEIS_0002 as usize + 1)
    {
        return;
    }
    // Epochensperre: die Schreibungsregeln sind die heutige Norm (RW 2024); in den historischen Epochen 1996 und 1901 schweigt die
    // Familie, wie ORTHO (kein Beleg für ältere Schreibung in der Quelle). Stil ist keine Norm und bleibt unberührt.
    if ctx.epoch != crate::rules::EPOCHE_MODERN {
        return;
    }
    // Vorfilter ohne Wirkung auf die Befunde: jeder Treffer enthält einen dieser Stämme (auch zusammengeschrieben oder finit).
    let Some(satztext) = ctx.text.get(satz.start as usize..satz.end as usize) else {
        return;
    };
    if !messe_unter!(
        crate::rules::profil::HW_R1_VORFILTER,
        contains_stem(satztext)
    ) {
        return;
    }
    let hw1 = !ctx.disabled.is_from(R_HINWEIS_0001);
    let hw2 = !ctx.disabled.is_from(R_HINWEIS_0002);
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    let text = ctx.text;
    let ws = &sicht.worte;
    let n = ws.len();
    let roles_je_word: Vec<u8> = ws.iter().map(|w| roles(w.text)).collect();
    for i in 0..n {
        if ws[i].truncated {
            continue;
        }
        // OG-DE-HINWEIS-0001 und -0002: getrenntes Paar („sitzen bleiben“, „recht haben“) direkt nebeneinander.
        // Ein Paar liefert nur mit beiden Rollen (erster und zweiter Bestandteil); sonst entfällt die Prüfung der Paarlisten.
        if i + 1 < n
            && !ws[i + 1].truncated
            && roles_je_word[i] & (ROLLE_A | ROLLE_RA) != 0
            && roles_je_word[i + 1] & (ROLLE_B | ROLLE_RB) != 0
            && benachbart(text, &ws[i], &ws[i + 1])
        {
            // Idiome mit einem Zustandsadverb davor („es sich gut gehen lassen“) haben keine belegte Zusammenschreibung.
            let idiom = i > 0 && IDIOM_VORWORT.iter().any(|x| equal_klein(ws[i - 1].text, x));
            if hw1 {
                if let Some((_, _, together)) = BLEIBEN_LASSEN
                    .iter()
                    .find(|(a, b, _)| equal_klein(ws[i].text, a) && equal_klein(ws[i + 1].text, b))
                    .filter(|_| verb_form(&ws[i]) && !idiom)
                {
                    let (s, e) = (ws[i].start, ws[i + 1].end);
                    hinweis(
                        ctx,
                        R_HINWEIS_0001,
                        s,
                        e,
                        vec![
                            ev("anchor", excerpt(text, s, e)),
                            ev("verb", ws[i].text),
                            ev("verb2", ws[i + 1].text),
                            ev("expected", together),
                            ev("structure", "bleiben-lassen"),
                        ],
                    );
                }
            }
            if hw2 {
                // „Recht/recht haben“ und verwandte Wortgruppen, unabhängig von der Schreibung des ersten Wortes.
                // Großgeschrieben und mit Artikel oder Begleiter davor ist „Recht“ eindeutig ein Substantiv: kein Hinweis.
                if RECHT_GRUPPEN
                    .iter()
                    .any(|(a, b)| equal_klein(ws[i].text, a) && equal_klein(ws[i + 1].text, b))
                {
                    let substantiv = ws[i].text.chars().next().is_some_and(|c| c.is_uppercase())
                        && i > 0
                        && BEGLEITER.iter().any(|x| equal_klein(ws[i - 1].text, x));
                    if !substantiv {
                        let (s, e) = (ws[i].start, ws[i + 1].end);
                        hinweis(
                            ctx,
                            R_HINWEIS_0002,
                            s,
                            e,
                            vec![
                                ev("anchor", excerpt(text, s, e)),
                                ev("verb", ws[i + 1].text),
                                ev("structure", "recht-gruppe"),
                            ],
                        );
                    }
                }
            }
        }
        // OG-DE-HINWEIS-0001: zusammengeschriebene Form („sitzenbleiben“) als einzelnes Wort; Vergleich ist die getrennte Form.
        if hw1 && roles_je_word[i] & ROLLE_Z != 0 {
            if let Some((a, b, _)) = BLEIBEN_LASSEN
                .iter()
                .find(|(_, _, z)| equal_klein(ws[i].text, z))
                .filter(|_| verb_form(&ws[i]))
            {
                let (s, e) = (ws[i].start, ws[i].end);
                let getrennt = format!("{a} {b}");
                hinweis(
                    ctx,
                    R_HINWEIS_0001,
                    s,
                    e,
                    vec![
                        ev("anchor", excerpt(text, s, e)),
                        ev("verb", a),
                        ev("verb2", b),
                        ev("expected", &getrennt),
                        ev("structure", "zusammen"),
                    ],
                );
            }
        }
    }
    // OG-DE-HINWEIS-0001 (Runde 2, P9): getrennte Stellung im Teilsatz. Das finite Verb der zweiten Bedeutung („ließ“ mit dem
    // Lemma lassen) steht vor dem Infinitiv der ersten („sitzen“), höchstens sechs Wörter weiter, ohne weiteres finites Verb.
    if hw1 {
        for t in &sicht.parts {
            if t.rede {
                continue;
            }
            for v in t.start..t.end.min(n) {
                // Runde 3: ohne finite Analyse (Tag-Bit) entfällt die Suche nach dem Lemma.
                if ws[v].tb() & TB_FIN == 0 {
                    continue;
                }
                let Some(fin) = ws[v]
                    .an
                    .iter()
                    .find(|a| tags::finite(&a.tag).is_some())
                    .map(|a| &*a.lemma)
                else {
                    continue;
                };
                if roles(fin) & ROLLE_B == 0 {
                    continue;
                }
                for &(a, b, zusammen) in BLEIBEN_LASSEN {
                    if !equal_klein(fin, b) {
                        continue;
                    }
                    for k in v + 1..(v + 7).min(t.end).min(n) {
                        // Zuerst der Infinitiv: „sitzen“ hat auch finite Lesarten (wir sitzen) und ist dann trotzdem gesucht.
                        let infinitiv = equal_klein(ws[k].text, a)
                            && ws[k].an.iter().any(|x| tags::ver_inf(&x.tag));
                        if !infinitiv && ws[k].tb() & TB_FIN != 0 {
                            break;
                        }
                        if infinitiv {
                            let (s, e) = (ws[v].start, ws[k].end);
                            hinweis(
                                ctx,
                                R_HINWEIS_0001,
                                s,
                                e,
                                vec![
                                    ev("anchor", excerpt(text, s, e)),
                                    ev("verb", ws[v].text),
                                    ev("verb2", ws[k].text),
                                    ev("expected", zusammen),
                                    ev("structure", "bleiben-lassen-klammer"),
                                ],
                            );
                            break;
                        }
                    }
                }
            }
        }
    }
}
