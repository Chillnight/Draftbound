// W7-GrammatikEngine Paket 19 Teil A (Ziel B), vorbehaltlich C0. Satzbau (STELLUNG-0003 bis -0006). Nachgebaut nach dem Leitfaden PAKET19
// (G33, G36, G39), eigene Falllisten. Alle Regeln: nur im Erzähltext (Rede bleibt ohne Befund), nie in der Epoche 1901.
//  - OG-DE-STELLUNG-0003 (A1 Verbletztstellung): Nebensatz mit unterordnender Konjunktion, unmittelbar danach ein Subjekt (Personalpronomen,
//    Name, Nominalgruppe), danach das einzige eindeutig finite Verb des Nebensatzes, hinter dem noch Wörter folgen („dass wir können unsere
//    Traditionen machen“). Das Finitum gehört ans Ende. Nachfeld mit Präposition, Vergleich, Koordination oder zu-Infinitiv bleibt still.
//    „weil“ und „obwohl“ (Verbzweit gesprochen verbreitet) nur als Hinweis.
//  - OG-DE-STELLUNG-0004 (A1): Hauptsatz nach vorangestelltem Nebensatz („Wenn es regnet, wir bleiben“): das Verb steht vor dem Subjekt.
//  - OG-DE-STELLUNG-0005 (A1): Verbzweit nach Adverb oder Präpositionalgruppe im Vorfeld („Deshalb ich bleibe“): Verb und Pronomen tauschen.
//  - OG-DE-STELLUNG-0006 (A1): doppelte Subjunktion („weil dass“, „obwohl aber“) aus geschlossener Liste.
use super::super::clause::clearly_finite;
use super::super::sicht::ViewCell;
use super::super::words::{number_is, person_is, Wd};
use super::super::{ev, Ctx};
use super::adverb_classes::VORFELD_ADV;
use super::p18a::{
    adverb_word, after_komma, report_hint, report_silent, sentence_start, with_line_break, word_ok,
};
use crate::contract::{Boundary, EditSafety, Replacement, Segmentation, Sentence};

pub(crate) const ID_STELLUNG_0003: &str = "OG-DE-STELLUNG-0003";
pub(crate) const ID_STELLUNG_0004: &str = "OG-DE-STELLUNG-0004";
pub(crate) const ID_STELLUNG_0005: &str = "OG-DE-STELLUNG-0005";
pub(crate) const ID_STELLUNG_0006: &str = "OG-DE-STELLUNG-0006";

/// Unterordnende Konjunktionen mit sicherer Verbletztstellung (Standardsprache).
const SUBJ_STRIKT: &[&str] = &[
    "dass", "wenn", "ob", "falls", "nachdem", "bevor", "sobald", "solange", "indem", "damit",
    "obgleich", "ehe", "sodass",
];
/// Konjunktionen, nach denen Verbzweit gesprochen verbreitet ist: nur Hinweis.
const SUBJ_LOCKER: &[&str] = &["weil", "obwohl"];

/// Personalpronomen im Nominativ (kleingeschrieben).
const SUBJ_PRON: &[&str] = &["ich", "du", "er", "es", "wir", "ihr", "man", "sie"];

/// Wörter, die ein Nachfeld oder eine Koordination einleiten oder einen Infinitiv mit „zu“ anzeigen: der Befund entfällt.
const NACHFELD: &[&str] = &[
    "und", "oder", "sowie", "aber", "sondern", "doch", "denn", "bzw", "als", "wie", "um", "ohne",
    "statt", "anstatt", "so", "dass", "ob", "wenn", "weil", "obwohl", "dann", "sondern",
];

/// Trennbare Partikeln am Ende (Partikelverb mit nachgestelltem Partikel): kein Befund.
const PARTIKELN: &[&str] = &[
    "an", "auf", "ab", "aus", "ein", "mit", "vor", "zu", "weg", "her", "hin", "nach", "zurück",
    "fest", "fort", "los", "um", "dar", "hoch", "heraus", "hinaus", "herein", "hinein", "vorbei",
    "zusammen", "statt", "teil", "bei", "durch", "frei", "voran", "weiter",
];

/// Präpositionen am Anfang einer Präpositionalgruppe im Vorfeld (Wortart PRP mit weiteren Lesarten wird zugelassen, wenn eine PRP-Lesart besteht).
pub(super) fn praeposition(w: &Wd) -> bool {
    word_ok(w) && w.an.iter().any(|a| a.tag.starts_with("PRP"))
}

pub(super) fn begleiter_or_adj(w: &Wd) -> bool {
    word_ok(w)
        && (w.an.iter().any(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS")
                || a.tag.starts_with("PRO:DEM")
                || a.tag.starts_with("PRO:IND")
        }) || (!w.first_upper() && w.an.iter().all(|a| a.tag.starts_with("ADJ:"))))
}

pub(super) fn nomen(w: &Wd) -> bool {
    word_ok(w)
        && w.first_upper()
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))
}

/// Subjektpronomen an Stelle `i` (kleingeschrieben).
pub(super) fn subj_pron(ws: &[Wd], i: usize) -> bool {
    ws.get(i)
        .is_some_and(|w| word_ok(w) && !w.first_upper() && SUBJ_PRON.contains(&w.lower().as_ref()))
}

/// Ein Verb, das genau in dieser Wortform nur Verb ist (alle Lesarten Verben).
pub(super) fn pure_verb(w: &Wd) -> bool {
    word_ok(w) && w.an.iter().all(|a| a.tag.starts_with("VER:"))
}

/// Das Verb `v` hat eine Lesart in Person und Zahl des Pronomens `p`.
pub(super) fn fits_pronomen(p: &Wd, v: &Wd) -> bool {
    let pairs: &[(u8, &str)] = match p.lower().as_ref() {
        "ich" => &[(b'1', "SIN")],
        "du" => &[(b'2', "SIN")],
        "er" | "es" | "man" => &[(b'3', "SIN")],
        "sie" => &[(b'3', "SIN"), (b'3', "PLU")],
        "wir" => &[(b'1', "PLU")],
        "ihr" => &[(b'2', "PLU")],
        _ => return false,
    };
    v.an.iter().any(|a| {
        pairs
            .iter()
            .any(|(pe, n)| person_is(a, *pe) && number_is(a, n))
    })
}

/// Alle Lesarten des Wortes sind Verbformen (oder die Zerlegungsmarke ZUS).
pub(super) fn verb_word(w: &Wd) -> bool {
    word_ok(w)
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("VER:") || &*a.tag == "ZUS")
}

/// Finites Verb nach einem Subjektpronomen: reine Verbformen mit einer Lesart in Person und Zahl des Pronomens (auch Formen, die zugleich Infinitiv sind).
pub(super) fn fin_after_pronomen(p: &Wd, v: &Wd) -> bool {
    verb_word(v) && v.any_finite() && !v.first_upper() && !v.elided && fits_pronomen(p, v)
}

/// Der Teilsatz ab dem Wort `s` ist ein Nebensatz mit unterordnender Konjunktion (Wortart KON:UNT).
fn subjunktion(ws: &[Wd], s: usize) -> Option<&'static str> {
    let w = ws.get(s)?;
    if !word_ok(w) || !w.an.iter().any(|a| &*a.tag == "KON:UNT") {
        return None;
    }
    let l = w.lower();
    SUBJ_STRIKT
        .iter()
        .chain(SUBJ_LOCKER.iter())
        .find(|k| **k == l.as_ref())
        .copied()
}

/// Das Zeichen zwischen zwei Wörtern enthält nur Leerraum und Bindestrich oder Apostroph (keine Satzzeichen, Klammern, Anführungen).
pub(super) fn smooth(ctx: &Ctx, from: u32, to: u32) -> bool {
    ctx.text.get(from as usize..to as usize).is_some_and(|t| {
        t.chars()
            .all(|c| c.is_alphanumeric() || c == ' ' || c == '-' || c == '\'' || c == '’')
    })
}

/// STELLUNG-0003: Finitum nicht am Ende des Nebensatzes.
fn nebensatz_verbletzt(ctx: &mut Ctx, ws: &[Wd]) {
    for s in 0..ws.len() {
        // GRAMMATIK-LUECKEN S2: „als“ am Teilsatzanfang gilt nur für die abgetrennte Partikel am Ende („Als wir kamen an“); sonst bleibt es ohne Prüfung.
        let as_particle_only = s == 0
            && subjunktion(ws, s).is_none()
            && ws[0].lower() == "als"
            && word_ok(&ws[0])
            && ws[0].an.iter().any(|a| &*a.tag == "KON:UNT");
        let Some(konj) = (if as_particle_only {
            Some("als")
        } else {
            subjunktion(ws, s)
        }) else {
            continue;
        };
        // „als ob“, „wie wenn“, „auch wenn“-Gefüge mit eigener Stellung: kein Befund nach „als“ oder „wie“.
        if s > 0 && matches!(ws[s - 1].lower().as_ref(), "als" | "wie" | "so") && konj != "dass" {
            continue;
        }
        let r = &ws[s + 1..];
        if r.len() < 3 {
            continue;
        }
        // Subjekt unmittelbar nach der Konjunktion: Pronomen oder Name oder Nominalgruppe (eine Stelle genügt hier nicht für Nomen).
        let sie_polite = ws.get(s + 1).is_some_and(|w| w.text == "Sie" && word_ok(w));
        let ende = if subj_pron(ws, s + 1) || sie_polite {
            s + 2
        } else if let Some((e, _)) = super::p18a::person_member(ws, s + 1) {
            e
        } else if let Some(sb) = super::p18a::subjekt_ab(ws, s + 1) {
            sb.ende
        } else {
            continue;
        };
        let Some(fin) = ws.get(ende) else { continue };
        let pron_subj = subj_pron(ws, s + 1) || sie_polite;
        let fin_ok = if pron_subj {
            fin_after_pronomen(&ws[s + 1], fin)
        } else {
            clearly_finite(fin)
        };
        if !fin_ok || fin.first_upper() || fin.elided || !word_ok(fin) {
            continue;
        }
        // Ist die Form nicht eindeutig finit (zugleich Infinitiv), muss sie ein Hilfs- oder Modalverb sein; sonst kann das letzte Wort das
        // Finitum sein („wenn sie überleben wollen“).
        if !clearly_finite(fin) {
            let hilfs = fin
                .an
                .iter()
                .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
                .all(|a| {
                    matches!(
                        &*a.lemma,
                        "haben"
                            | "sein"
                            | "werden"
                            | "können"
                            | "müssen"
                            | "wollen"
                            | "sollen"
                            | "dürfen"
                            | "mögen"
                    )
                });
            if !hilfs {
                continue;
            }
        }
        let rest = &ws[ende + 1..];
        let Some(letztes) = rest.last() else { continue };
        // Das Finitum ist das einzige eindeutig finite Wort ab der Konjunktion.
        if ws[s + 1..]
            .iter()
            .enumerate()
            .any(|(i, w)| s + 1 + i != ende && clearly_finite(w))
        {
            continue;
        }
        // GRAMMATIK-LUECKEN S2: eine abgetrennte Verbpartikel am Ende („als wir kamen an“) gehört im Nebensatz an das Verb („ankamen“).
        let ll = letztes.lower();
        if PARTIKELN.contains(&ll.as_ref()) && !letztes.first_upper() && rest.len() == 1 {
            let joined = format!("{}{}", ll, fin.text);
            // Das Verb mit Präfix muss es geben: Partikel + Lemma der finiten Form ist ein bekanntes Verb („an“ + „kommen“).
            let known = fin
                .an
                .iter()
                .filter(|a| {
                    a.tag.starts_with("VER:") && crate::rules::tags::finite(&a.tag).is_some()
                })
                .any(|a| {
                    let prefixed = format!("{}{}", ll, a.lemma);
                    ctx.lex
                        .analyze(&prefixed, false, ctx.region)
                        .candidates
                        .iter()
                        .any(|c| c.tag.starts_with("VER:INF"))
                });
            if known && !SUBJ_LOCKER.contains(&konj) && smooth(ctx, fin.end, letztes.end) {
                let evidence = vec![
                    ev("conjunction", konj),
                    ev("verb", fin.text),
                    ev("expected", &joined),
                    ev("structure", "nebensatz-partikel"),
                ];
                report_silent(
                    ctx,
                    ID_STELLUNG_0003,
                    fin.start,
                    letztes.end,
                    vec![Replacement {
                        value: joined,
                        safety: EditSafety::MultiToken,
                    }],
                    evidence,
                    900,
                );
                return;
            }
            continue;
        }
        if as_particle_only {
            continue;
        }
        // Rest: kein Nachfeld, keine Koordination, keine zweite Konjunktion, kein zu-Infinitiv.
        if rest.iter().any(|w| NACHFELD.contains(&w.lower().as_ref())) || praeposition(&rest[0]) {
            continue;
        }
        // „zu“ vor einem Infinitiv (Infinitivgruppe): kein Befund; „zu spät“ (Adverb) ist ein gewöhnliches Mittelfeldwort.
        if rest.windows(2).any(|p| {
            p[0].lower() == "zu"
                && p[1]
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("VER:INF") || a.tag.starts_with("VER:EIZ"))
        }) || rest.last().is_some_and(|l| l.lower() == "zu")
        {
            continue;
        }
        if rest.iter().any(|w| {
            !word_ok(w)
                || (w
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("KON") || a.tag.starts_with("PRO:REL"))
                    && !w
                        .an
                        .iter()
                        .any(|a| !a.tag.starts_with("KON") && !a.tag.starts_with("PRO:REL")))
        }) {
            continue;
        }
        // Höchstens ein weiteres Verb im Rest, und zwar als letztes Wort; mittlere Wörter sind keine reinen Verben.
        let middle = &rest[..rest.len() - 1];
        if middle.iter().any(|w| !w.first_upper() && pure_verb(w))
            || pure_verb(letztes)
                && !letztes.an.iter().any(|a| {
                    a.tag.starts_with("VER:INF")
                        || a.tag.starts_with("VER:PA2")
                        || a.tag.starts_with("VER:AUX:INF")
                        || a.tag.starts_with("VER:MOD:INF")
                })
        {
            continue;
        }
        let ll = letztes.lower();
        if PARTIKELN.contains(&ll.as_ref()) || letztes.number {
            continue;
        }
        // Zwischen Finitum und Ende nur Wörter (keine Satzzeichen).
        if !smooth(ctx, fin.end, letztes.start) || !smooth(ctx, letztes.start, letztes.end) {
            continue;
        }
        let rest_text = ctx
            .text
            .get(rest[0].start as usize..letztes.end as usize)
            .unwrap_or("")
            .to_string();
        if rest_text.is_empty() {
            continue;
        }
        let new = format!("{} {}", rest_text, fin.text);
        let evidence = vec![
            ev("conjunction", konj),
            ev("verb", fin.text),
            ev("expected", &new),
            ev("structure", "nebensatz-verbletzt"),
        ];
        let repl = vec![Replacement {
            value: new,
            safety: EditSafety::MultiToken,
        }];
        if SUBJ_LOCKER.contains(&konj) {
            report_hint(
                ctx,
                ID_STELLUNG_0003,
                fin.start,
                letztes.end,
                repl,
                evidence,
            );
        } else {
            report_silent(
                ctx,
                ID_STELLUNG_0003,
                fin.start,
                letztes.end,
                repl,
                evidence,
                900,
            );
        }
        return;
    }
}

/// STELLUNG-0004: Hauptsatz nach vorangestelltem Nebensatz ohne Inversion.
fn hauptsatz_after_nebensatz(
    ctx: &mut Ctx,
    view_parts: &[(usize, usize, Boundary, bool)],
    worte: &[Wd],
) {
    let (Some(&(a0, a1, b0, r0)), Some(&(b_start, b_end, b1, r1))) =
        (view_parts.first(), view_parts.get(1))
    else {
        return;
    };
    if r0 || r1 || b0 != Boundary::Comma || matches!(b1, Boundary::Comma | Boundary::Semicolon) {
        return;
    }
    let w0 = &worte[a0..a1];
    let w1 = &worte[b_start..b_end];
    if w0.len() < 3 || !sentence_start(ctx, w0) || with_line_break(ctx, w0) {
        return;
    }
    let konj = match subjunktion(w0, 0) {
        Some(k) => k,
        None if w0[0].lower() == "als" && w0[0].an.iter().any(|a| &*a.tag == "KON:UNT") => "als",
        None => return,
    };
    // Der Nebensatz ist vollständig: genau ein eindeutig finites Wort, und zwar das letzte.
    let fin: Vec<usize> = w0
        .iter()
        .enumerate()
        .filter(|(_, w)| clearly_finite(w))
        .map(|(i, _)| i)
        .collect();
    if fin.iter().any(|&i| i + 1 != w0.len())
        || !w0.last().is_some_and(|l| verb_word(l) && l.any_finite())
    {
        return;
    }
    // Hauptsatz: optionales Korrelat, Pronomen, passendes eindeutig finites Verb.
    let k = if w1
        .first()
        .is_some_and(|w| matches!(w.lower().as_ref(), "dann" | "so" | "da") && !w.first_upper())
    {
        1
    } else {
        0
    };
    if !subj_pron(w1, k) {
        return;
    }
    let (Some(p), Some(v)) = (w1.get(k), w1.get(k + 1)) else {
        return;
    };
    if !fin_after_pronomen(p, v) || !word_ok(v) {
        return;
    }
    if !smooth(ctx, p.end, v.start) {
        return;
    }
    let neu = format!("{} {}", v.text, p.text);
    report_silent(
        ctx,
        ID_STELLUNG_0004,
        p.start,
        v.end,
        vec![Replacement {
            value: neu.clone(),
            safety: EditSafety::MultiToken,
        }],
        vec![
            ev("conjunction", konj),
            ev("pronoun", p.text),
            ev("verb", v.text),
            ev("expected", &neu),
            ev("structure", "hauptsatz-nach-nebensatz"),
        ],
        900,
    );
}

/// Nebenordnende Konjunktionen, die dem Vorfeld vorangehen dürfen.
const KOORD: &[&str] = &["und", "aber", "oder", "denn", "sondern"];

/// Subjekt im Vorfeld-Fall: Personalpronomen, das großgeschriebene „Ich“ der Lernertexte oder „das“ vor einer Form von sein, haben, werden.
fn vf_subjekt(p: &Wd, v: &Wd) -> bool {
    if p.text == "Ich" {
        return v
            .an
            .iter()
            .any(|a| person_is(a, b'1') && number_is(a, "SIN"))
            && verb_word(v)
            && v.any_finite()
            && !v.first_upper();
    }
    if p.text == "das" {
        return verb_word(v)
            && !v.first_upper()
            && v.an.iter().any(|a| {
                person_is(a, b'3')
                    && number_is(a, "SIN")
                    && matches!(&*a.lemma, "sein" | "haben" | "werden")
            });
    }
    word_ok(p)
        && !p.first_upper()
        && SUBJ_PRON.contains(&p.lower().as_ref())
        && fin_after_pronomen(p, v)
}

/// STELLUNG-0005: Verbzweit nach Adverb oder Präpositionalgruppe im Vorfeld. Der Teilsatz beginnt am Satzanfang oder nach einem Komma; ein
/// Koordinator davor wird übersprungen. Nach einem Komma nur Adverbien, keine Präpositionalgruppen.
fn vorfeld_verbzweit(ctx: &mut Ctx, ws: &[Wd]) {
    let nk = after_komma(ctx, ws);
    if ws.len() < 3 || !(sentence_start(ctx, ws) || nk) || with_line_break(ctx, ws) {
        return;
    }
    let o = if ws
        .first()
        .is_some_and(|w| KOORD.contains(&w.lower().as_ref()) && word_ok(w))
    {
        1
    } else {
        0
    };
    let Some(w0) = ws.get(o) else { return };
    let ende = if word_ok(w0) && VORFELD_ADV.contains(&w0.lower().as_ref()) && adverb_word(w0) {
        o + 1
    } else if praeposition(w0) && !nk {
        let mut e = o + 1;
        loop {
            let Some(w) = ws.get(e) else { return };
            if nomen(w) {
                e += 1;
                // Jahreszahl oder Zahl nach dem Nomen („Im Jahr 2020“).
                while ws.get(e).is_some_and(|x| x.number) {
                    e += 1;
                }
                break;
            }
            if e >= o + 4 || !begleiter_or_adj(w) {
                return;
            }
            e += 1;
        }
        e
    } else {
        return;
    };
    let (Some(p), Some(v)) = (ws.get(ende), ws.get(ende + 1)) else {
        return;
    };
    if !vf_subjekt(p, v)
        || !word_ok(v)
        || !smooth(ctx, p.end, v.start)
        || !smooth(ctx, ws[ende - 1].end, p.start)
    {
        return;
    }
    // Das Verb ist das einzige eindeutig finite Wort vor ihm (kein zweites Finitum im Vorfeld).
    if ws[..ende].iter().any(clearly_finite) {
        return;
    }
    let neu = format!("{} {}", v.text, p.text);
    report_silent(
        ctx,
        ID_STELLUNG_0005,
        p.start,
        v.end,
        vec![Replacement {
            value: neu.clone(),
            safety: EditSafety::MultiToken,
        }],
        vec![
            ev("pronoun", p.text),
            ev("verb", v.text),
            ev("expected", &neu),
            ev("structure", "v2-vorfeld"),
        ],
        900,
    );
}

/// Paare unverträglicher Einleiter: (erster, zweiter).
const DOPPELT: &[(&str, &str)] = &[
    ("weil", "dass"),
    ("obwohl", "aber"),
    ("obwohl", "trotzdem"),
    ("wenn", "dass"),
    ("ob", "dass"),
    ("damit", "dass"),
    ("nachdem", "dass"),
    ("bevor", "dass"),
    ("falls", "dass"),
    ("sobald", "dass"),
    ("solange", "dass"),
    ("weil", "denn"),
    ("obwohl", "dass"),
    ("weil", "weil"),
];

/// STELLUNG-0006: doppelte Subjunktion.
fn doppelte_subjunktion(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len().saturating_sub(1) {
        let (a, b) = (&ws[i], &ws[i + 1]);
        if !word_ok(a) || !word_ok(b) {
            continue;
        }
        let (la, lb) = (a.lower(), b.lower());
        if !DOPPELT
            .iter()
            .any(|(x, y)| *x == la.as_ref() && *y == lb.as_ref())
            || la == lb
        {
            continue;
        }
        if !smooth(ctx, a.end, b.start) {
            continue;
        }
        // „weil dass Wetter schlecht ist“: folgt auf „dass“ ein Nomen ohne Begleiter, ist „dass“ wohl „das“ (Tippfehler), keine doppelte Subjunktion.
        if lb == "dass"
            && ws
                .get(i + 2)
                .is_some_and(|n| n.first_upper() && n.an.iter().any(|x| x.tag.starts_with("SUB:")))
        {
            continue;
        }
        report_silent(
            ctx,
            ID_STELLUNG_0006,
            a.start,
            b.end,
            vec![Replacement {
                value: a.text.to_string(),
                safety: EditSafety::MultiToken,
            }],
            vec![
                ev("first", a.text),
                ev("second", b.text),
                ev("expected", a.text),
                ev("structure", "doppelte-subjunktion"),
            ],
            900,
        );
        return;
    }
}

/// Prüft einen Satz mit den Regeln des Pakets 19 Teil A (Satzbau).
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    _satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    if ctx.epoch == crate::rules::EPOCHE_1901 {
        return;
    }
    let parts: Vec<(usize, usize, Boundary, bool)> = sicht
        .parts
        .iter()
        .map(|t| (t.start, t.end, t.boundary, t.rede))
        .collect();
    for (ti, part) in sicht.parts.iter().enumerate() {
        if part.rede {
            continue;
        }
        let ws = sicht.word_range(part);
        if ws.len() < 2 || with_line_break(ctx, ws) {
            continue;
        }
        doppelte_subjunktion(ctx, ws);
        nebensatz_verbletzt(ctx, ws);
        if ti == 0 {
            vorfeld_verbzweit(ctx, ws);
        }
    }
    if sicht.parts.len() >= 2 {
        hauptsatz_after_nebensatz(ctx, &parts, &sicht.worte);
    }
}
