// W7-GrammatikEngine B-G1: Kernregeln der Nominalgruppe und Rektion nach dem Regelkatalog (G1, G2), vorbehaltlich C0.
// Geschlossene Muster ohne Valenz- oder Lexikonannahme; jede Meldung ist sicher (Konfidenz 900, GLE-17/G24), weil keine
// Lesart des Wortes das verlangte Muster trägt. Vorschläge sind nie automatische Ersetzungen (SuggestOnly).
// OG-DE-KASUS-0012 (RK-G2-010): Lageverb (liegen, stehen, sitzen, wohnen) mit Wechselpräposition und akkusativischem
//   Determinativ direkt danach („liegt auf den Tisch“). Akkusativ nach Wechselpräposition nur bei Richtung; die Lage
//   verlangt den Dativ.
// OG-DE-KASUS-0013 (RK-G2-050): Verschmelzung (zum, am, im, beim, …) vor Possessiv-, Demonstrativ- oder Indefinitbegleiter
//   („am diesen Tag“, „im einem Haus“). Verschmelzung und Begleiter schließen sich aus.
// OG-DE-KASUS-0014 (RK-G2-036): Kopula (sein, werden, bleiben) mit einbezogener Akkusativ- oder Dativphrase („ist einen guten
//   Mann“) statt Prädikativ im Nominativ. Ausgenommen: Phrasen mit folgendem Verb (Dativobjekte, Partizipialkonstruktionen).
// OG-DE-KASUS-0015 (RK-G2-037): „es gibt“ mit „ein/kein“ und einem Adjektiv in der Nominativendung -er („es gibt ein guter
//   Grund“). Die Akkusativform verlangt die Endung -en. Ausgenommen: unflektierbare Adjektive (Ortsadjektive, lila).
// OG-DE-KASUS-0016 (RK-G2-042): Reflexivpronomen „sich“ bei 1. oder 2. Person des Subjekts direkt nach dem finiten Verb
//   („Ich freue sich“, „Wir treffen sich“). Das Subjekt steht im Satzanfang, die Phrase ist V2.
// OG-DE-KONGRUENZ-0009 (RK-G1-009): Zwei Begleiter in Folge (Artikel plus Possessiv- oder Demonstrativbegleiter) („der mein
//   Freund“, „ein dieser Fälle“). Ausgenommen: Relativpronomen (Bezugsnomen davor), substantivierte Possessiva (großgeschrieben),
//   freie Relativsätze am Satz- oder Redeanfang (Paket 15: „Die ihr Geld verlor, ging zur Bank.“, „Die ihr hier wartet, …“).
// Komplexität je Teilsatz: O(w) mit w Wörtern (feste Fenster von höchstens vier Wörtern).
use crate::contract::{EditSafety, Kind, Replacement};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

use super::super::group_lists::determiner_repaired;
use super::np;

pub const ID_KASUS_0012: &str = "OG-DE-KASUS-0012";
pub const ID_KASUS_0013: &str = "OG-DE-KASUS-0013";
pub const ID_KASUS_0014: &str = "OG-DE-KASUS-0014";
pub const ID_KASUS_0015: &str = "OG-DE-KASUS-0015";
pub const ID_KASUS_0016: &str = "OG-DE-KASUS-0016";
pub const ID_KONG_0009: &str = "OG-DE-KONGRUENZ-0009";
pub const ID_KASUS_0017: &str = "OG-DE-KASUS-0017";

/// Sicherheitsklasse certain (Konfidenz Tausendstel).
const KONF_SICHER: u16 = 900;

/// Lageverben ohne Akkusativobjekt (nur intransitive Lesart, keine Partikelverben).
pub(in crate::rules::families) const LAGE: [&str; 6] =
    ["liegen", "stehen", "sitzen", "wohnen", "hängen", "stecken"];
/// Wechselpräpositionen mit Lageverb (über ist ausgenommen: „über die Straße wohnen“ ist regional).
const WECHSEL_LAGE: [&str; 8] = [
    "in", "an", "auf", "neben", "unter", "vor", "hinter", "zwischen",
];
/// Determinative, die nach einer Präposition nur akkusativisch sein können.
const AKK_DET: [&str; 5] = ["die", "das", "ein", "eine", "einen"];

// Verschmelzungen Präposition + Artikel (Duden-Liste der Verschmelzungen mit Artikel).
// Possessiv-, Demonstrativ- und Indefinitbegleiter, die nach einer Verschmelzung nicht stehen dürfen.

/// Erster Begleiter eines Doppelbegleiters (Artikel).
const ERSTER_BEGLEITER: [&str; 12] = [
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines",
];
/// Zweiter Begleiter (Possessiv- oder Demonstrativbegleiter, kleingeschrieben).
/// Paket 14 (K104): Possessive der 2. Person Plural und der 3. Person Singular Femininum (ihr, euer) ergänzt.
const ZWEITER_BEGLEITER: [&str; 42] = [
    "mein", "meine", "meinen", "meinem", "meiner", "meines", "dein", "deine", "deinen", "deinem",
    "deiner", "deines", "sein", "seine", "seinen", "seinem", "seiner", "seines", "unser", "unsere",
    "unseren", "unserem", "unserer", "dieser", "diese", "dieses", "diesen", "diesem", "jener",
    "jene", "ihr", "ihre", "ihren", "ihrem", "ihrer", "ihres", "euer", "eure", "euren", "eurem",
    "eurer", "eures",
];

/// Kleinschreibung des Wortes (Vergleich der Wortformen).
fn klein<'a>(w: &'a Wd<'_>) -> std::borrow::Cow<'a, str> {
    w.lower()
}

/// Das Wort an Byteposition `start` steht am Satzanfang (vor ihm nur Satzende oder Textanfang).
/// Paket 14 (K104): Satzanfang vor dem Wort, auch nach einem öffnenden Anführungszeichen, das eine Rede eröffnet (Redeanfang „Der …“).
/// Eine Rede nach Komma oder innerhalb eines Satzes (`fragte ich, „den …`) beginnt keinen Satz.
fn satzanfang_rede(text: &str, start: u32) -> bool {
    let before = text.get(..start as usize).unwrap_or("").trim_end();
    let ohne_oeffnung = match before.chars().next_back() {
        Some(c) if matches!(c, '„' | '»' | '‚' | '‘' | '«') => {
            before[..before.len() - c.len_utf8()].trim_end()
        }
        _ => before,
    };
    ohne_oeffnung.is_empty() || ohne_oeffnung.ends_with(['.', '!', '?', ':', '\n', '“', '”', '…'])
}

/// Paket 14 (K104): erster Buchstabe großgeschrieben (Vorschlag am Satzanfang).
fn gross_first(s: &str) -> String {
    let mut zeichen = s.chars();
    match zeichen.next() {
        Some(erster) => erster.to_uppercase().collect::<String>() + zeichen.as_str(),
        None => String::new(),
    }
}

/// Nach Byteposition `end` folgt das Satzende (Punkt, Ausrufe- oder Fragezeichen, oder Textende).
fn satzende_after(text: &str, end: u32) -> bool {
    let rest = text.get(end as usize..).unwrap_or("");
    let t = rest.trim_start();
    t.is_empty() || t.starts_with(['.', '!', '?'])
}

/// Ein Analysetag des Wortes erfüllt die Prüfung.
fn hat_tag(w: &Wd, f: fn(&str) -> bool) -> bool {
    w.an.iter().any(|a| f(&a.tag))
}

/// Das Wort hat eine finite Lesart und alle finiten Lesarten gehören zur Liste der Lemmata.
fn finit_from(w: &Wd, lemmas: &[&str]) -> bool {
    let finite: Vec<_> =
        w.an.iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .collect();
    !finite.is_empty() && finite.iter().all(|a| lemmas.contains(&&*a.lemma))
}

/// Das Wort hat keine Verblesart (Schutz gegen Mehrdeutigkeit mit Verben).
fn without_verb(w: &Wd) -> bool {
    !w.an.iter().any(|a| a.tag.starts_with("VER:"))
}

/// Meldung mit sicherer Klasse; Vorschläge nur als Hinweis.
fn report(
    ctx: &mut Ctx,
    regel: &str,
    start: u32,
    end: u32,
    evidence: Vec<(String, String)>,
    replacement: Vec<String>,
) {
    let Some(id) = rule_index(regel) else { return };
    let repl: Vec<Replacement> = replacement
        .into_iter()
        .take(4)
        .map(|value| Replacement {
            value,
            safety: EditSafety::SuggestOnly,
        })
        .collect();
    ctx.push(Finding {
        rule: id,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl,
        konfidenz: KONF_SICHER,
        evidence,
    });
}

/// Meldung als Hinweis (Art H, Konfidenz 850) mit Ersatz als Vorschlag.
fn report_hint(
    ctx: &mut Ctx,
    regel: &str,
    start: u32,
    end: u32,
    evidence: Vec<(String, String)>,
    ersatz: Vec<String>,
) {
    let Some(id) = rule_index(regel) else { return };
    let repl: Vec<Replacement> = ersatz
        .into_iter()
        .take(4)
        .map(|value| Replacement {
            value,
            safety: EditSafety::SuggestOnly,
        })
        .collect();
    ctx.push_with_kind(
        Finding {
            rule: id,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl,
            konfidenz: 850,
            evidence,
        },
        Kind::Hint,
    );
}

/// Verschmelzung (Kleinschreibung) wie VERSCHMOLZEN; als Vergleich mit Verzweigung statt linearer Liste (Laufzeit, B-G2a).
fn is_merged(w: &str) -> bool {
    matches!(
        w,
        "zum"
            | "zur"
            | "am"
            | "im"
            | "beim"
            | "vom"
            | "ins"
            | "ans"
            | "aufs"
            | "fürs"
            | "ums"
            | "durchs"
            | "übers"
            | "vorm"
            | "hinterm"
            | "überm"
            | "unterm"
            | "unters"
            | "hinters"
    )
}

/// Begleiter nach einer Verschmelzung wie NACH_VERSCHMELZUNG (Kleinschreibung).
fn is_after_merging(w: &str) -> bool {
    matches!(
        w,
        "mein"
            | "meine"
            | "meinen"
            | "meinem"
            | "meiner"
            | "meines"
            | "dein"
            | "deine"
            | "deinen"
            | "deinem"
            | "deiner"
            | "deines"
            | "sein"
            | "seine"
            | "seinen"
            | "seinem"
            | "seiner"
            | "seines"
            | "unser"
            | "unsere"
            | "unseren"
            | "unserem"
            | "unserer"
            | "dieser"
            | "diese"
            | "dieses"
            | "diesen"
            | "diesem"
            | "einem"
            | "keinem"
            | "ihr"
            | "ihre"
            | "ihrem"
            | "ihren"
            | "ihrer"
            | "ihres"
            | "euer"
            | "eure"
            | "eurem"
            | "euren"
            | "eurer"
            | "eures"
            | "jedem"
            | "jeder"
            | "jede"
            | "manchem"
            | "mancher"
            | "manche"
            | "welchem"
            | "welcher"
            | "welche"
            | "welches"
            | "jenem"
            | "jener"
            | "jene"
            | "jenes"
            | "einer"
            | "eine"
    )
}

/// Paket 14 (K104, Modus PA nach DIREKTE-REDE-LEITFADEN §2): der doppelte Begleiter (OG-DE-KONGRUENZ-0009) prüft auch Redeteilsätze;
/// Artikel plus Possessiv sind in der Rede genauso ausgeschlossen wie im Erzähltext. Aufruf aus kasus::check für Rede-Teilsätze.
pub fn check_rede(ctx: &mut Ctx, ws: &[Wd]) {
    doppelbegleiter(ctx, ws, true);
}

/// Familie KASUS (B-G1): je Teilsatz alle Muster der Kernregeln. Aufruf aus kasus::check (nur Nicht-Rede-Teilsätze).
pub fn pruefe(ctx: &mut Ctx, ws: &[Wd]) {
    position_akkusativ(ctx, ws);
    merging(ctx, ws);
    doppelbegleiter(ctx, ws, false);
    kopula_praedikativ(ctx, ws);
    es_gibt(ctx, ws);
    reflexiv_person(ctx, ws);
    gedenken_objekt(ctx, ws);
}

/// OG-DE-KASUS-0012: Lageverb unmittelbar gefolgt von Wechselpräposition und akkusativischem Determinativ.
fn position_akkusativ(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len() {
        let (Some(verb), Some(praep), Some(det)) = (ws.get(i), ws.get(i + 1), ws.get(i + 2)) else {
            break;
        };
        if !finit_from(verb, &LAGE) || !praep.an.iter().any(|a| a.tag.starts_with("PRP")) {
            continue;
        }
        if !WECHSEL_LAGE.contains(&klein(praep).as_ref()) || !hat_tag(det, np::is_det) {
            continue;
        }
        // RK24-P16: Ein trennbares Verb („hängt … auf die Finanzierung ab“, Partikel am Teilsatzende) ist kein Lageverb; die Gruppe ist ein
        // Präpositionalobjekt (KASUS-0018/-0028).
        if super::p18a_praep::partikel_am_end(ws).is_some_and(|p| p.start > det.start) {
            continue;
        }
        // B-G2a: „den“ nur bei eindeutiger Akkusativphrase (Singular; „den Tischen“ wäre Dativ Plural). Sonst wie bisher AKK_DET.
        if !AKK_DET.contains(&klein(det).as_ref()) {
            if klein(det) != "den" {
                continue;
            }
            let Some(obj) = np::np_at(ws, i + 2) else {
                continue;
            };
            if obj.start != i + 2 {
                continue;
            }
            let ls = np::lesarten(ws, &obj);
            if ls.is_empty() || ls.iter().any(|l| l.kasus != np::Kasus::Akk || l.plural) {
                continue;
            }
        }
        // F12 (rule version 4): OG-DE-KONGRUENZ-0002 repairs this determiner with its group.
        if !without_verb(praep) || determiner_repaired(ctx, det) {
            continue;
        }
        report(
            ctx,
            ID_KASUS_0012,
            praep.start,
            det.end,
            vec![
                ev("kasus", "akk"),
                ev("erwartet", "dat"),
                ev("verb", &klein(verb)),
                ev("praep", &klein(praep)),
            ],
            position_replacement(ws, i, praep, det),
        );
    }
}

/// Vorschlag zu KASUS-0012 (RK24-P10): Präposition mit dem Dativ des Artikels, nur bei eindeutiger Singularphrase aus Artikel und
/// Nomen ohne Adjektiv (das Nomen bleibt unverändert). Sonst kein Vorschlag (Plural, Adjektiv oder unklares Genus).
fn position_replacement(ws: &[Wd], i: usize, praep: &Wd, det: &Wd) -> Vec<String> {
    let Some(phrase) = np::np_at(ws, i + 2) else {
        return Vec::new();
    };
    if phrase.pron || phrase.start != i + 2 || phrase.end != i + 4 {
        return Vec::new();
    }
    let ls = np::lesarten(ws, &phrase);
    if ls.is_empty() || ls.iter().any(|l| l.plural) {
        return Vec::new();
    }
    let genus = ls[0].genus;
    if ls.iter().any(|l| l.genus != genus) {
        return Vec::new();
    }
    let artikel = klein(det);
    let dat = match (artikel.as_ref(), genus) {
        ("die", Some(np::Genus::Fem)) => "der",
        ("eine", Some(np::Genus::Fem)) => "einer",
        ("den", Some(np::Genus::Masc)) => "dem",
        ("einen", Some(np::Genus::Masc)) => "einem",
        ("das", Some(np::Genus::Neut)) => "dem",
        ("ein", Some(np::Genus::Neut)) => "einem",
        _ => return Vec::new(),
    };
    vec![format!("{} {}", praep.text, dat)]
}

/// OG-DE-KASUS-0013: Verschmelzung vor Possessiv-, Demonstrativ- oder Indefinitbegleiter.
fn merging(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len().saturating_sub(1) {
        let (Some(vor), Some(beg)) = (ws.get(i), ws.get(i + 1)) else {
            break;
        };
        // Paket 16 (Ziel B): auch der bestimmte Artikel (kleingeschrieben) schließt sich mit einer Verschmelzung aus („am die Silvesternacht“,
        // „am der Universität“): die Verschmelzung enthält den Artikel bereits.
        let artikel_double = !beg.first_upper()
            && matches!(
                klein(beg).as_ref(),
                "der" | "die" | "das" | "dem" | "den" | "des"
            );
        if !is_merged(&klein(vor)) || !(is_after_merging(&klein(beg)) || artikel_double) {
            continue;
        }
        if !hat_tag(beg, np::is_det) || !without_verb(vor) {
            continue;
        }
        // P19A: Vorschlag ohne Verschmelzung („zum meinem Freund“ → „zu meinem Freund“); der Artikel bleibt bei doppeltem Artikel, die Verschmelzung entfällt.
        let without = match klein(vor).as_ref() {
            "zum" | "zur" => "zu",
            "am" => "an",
            "im" => "in",
            "beim" => "bei",
            "vom" => "von",
            "ins" => "in",
            "ans" => "an",
            "aufs" => "auf",
            "fürs" => "für",
            "ums" => "um",
            "durchs" => "durch",
            "übers" => "über",
            "vorm" => "vor",
            "hinterm" => "hinter",
            "überm" => "über",
            "unterm" => "unter",
            "unters" => "unter",
            _ => "hinter",
        };
        let without_gross: String = if vor.first_upper() {
            let mut c = without.chars();
            c.next().map_or_else(String::new, |e| {
                e.to_uppercase().collect::<String>() + c.as_str()
            })
        } else {
            without.to_string()
        };
        let ersatz = if artikel_double || klein(vor) == "ins" {
            Vec::new()
        } else {
            vec![format!("{} {}", without_gross, beg.text)]
        };
        report(
            ctx,
            ID_KASUS_0013,
            vor.start,
            beg.end,
            vec![
                ev("verschmelzung", &klein(vor)),
                ev("begleiter", &klein(beg)),
            ],
            ersatz,
        );
    }
}

/// Paket 15 (K104): keine Funktionswortlesart (Artikel, Pronomen, Präposition, Konjunktion, Adverb, Negation): „eine“ (Artikel und
/// „einen“) oder „sein“ (Possessiv) sind keine sicheren Verben.
fn ohne_funktionswort(an: &[crate::rules::words::An]) -> bool {
    !an.iter().any(|a| {
        ["ART", "PRO", "PRP", "KON", "ADV", "NEG"]
            .iter()
            .any(|p| a.tag.starts_with(p))
    })
}

/// Paket 15 (K104): finites Verb, kleingeschrieben und ohne Funktionswortlesart (ein großgeschriebenes Wort mitten im Satz ist ein Nomen).
fn finit_klein(w: &Wd) -> bool {
    !w.first_upper() && w.any_finite() && ohne_funktionswort(&w.an)
}

/// Paket 15 (K104): kleingeschrieben und eindeutig finit (keine Infinitiv- oder Partizipienlesart: „verlor“, „ging“, „braucht“,
/// nicht „haben“, „bellen“, „verloren“).
fn unambiguous_finit(w: &Wd) -> bool {
    let nichtfinit = |tag: &str| {
        tag.starts_with("PA1")
            || tag.starts_with("PA2")
            || [
                "VER:INF",
                "VER:AUX:INF",
                "VER:MOD:INF",
                "VER:PA1",
                "VER:PA2",
            ]
            .iter()
            .any(|p| tag.starts_with(p))
    };
    finit_klein(w) && !w.an.iter().any(|a| nichtfinit(&a.tag))
}

/// Paket 15 (K104): auf „ihr“ folgt eine Nominalgruppe (großgeschriebenes Nomen oder attributives Adjektiv ohne Verb-/Adverblesart).
/// Sonst ist „ihr“ das Personalpronomen der 2. Person Plural („die ihr hier wartet“).
fn nominalgruppe_folgt(n: Option<&Wd>) -> bool {
    let Some(n) = n else { return false };
    if n.number {
        return false;
    }
    if n.first_upper() {
        return true;
    }
    n.has_tag(np::is_adj)
        && !n.any_finite()
        && !n.an.iter().any(|a| {
            a.tag.starts_with("ADV")
                || a.tag.starts_with("NEG")
                || a.tag.starts_with("VER:")
                || a.tag.starts_with("PRO:IND")
        })
}

/// Paket 15 (K104): finites Hilfs- oder Modalverb (haben, sein, werden, können, …).
fn ist_hilfs_oder_modalverb(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        (a.tag.starts_with("VER:AUX:") || a.tag.starts_with("VER:MOD:"))
            && tags::finite(&a.tag).is_some()
    })
}

/// Paket 15 (K104): Partizip oder Infinitiv (Verbletzt-Gruppe „losgeworden ist“, „verloren haben“, „lesen können“).
fn hat_infinites_verb(w: &Wd) -> bool {
    !w.first_upper()
        && w.an.iter().any(|a| {
            [
                "PA1",
                "PA2",
                "VER:PA1",
                "VER:PA2",
                "VER:INF",
                "VER:AUX:INF",
                "VER:MOD:INF",
            ]
            .iter()
            .any(|p| a.tag.starts_with(p))
        })
}

/// Paket 15 (K104): nach dem Ende `ende` (Byteposition) des Teilsatzes setzt sich der Satz so fort, wie es ein freier Relativsatz
/// verlangt: Komma oder Gedankenstrich und danach ein finites Verb oder ein hinweisendes d-Pronomen („, ging zur Bank“, „, dem droht
/// Gefahr“), oder ein schließendes Anführungszeichen, hinter dem die Rede im selben Satz weitergeht („Die ihr Geld verlor“, sagte
/// er, „ging zur Bank.“). Ein Punkt, Fragezeichen oder Ausrufezeichen beendet die Möglichkeit.
fn relativsatz_setzt_sich_fort(ctx: &Ctx, ende: u32, verbletzt_group: bool) -> bool {
    let rest = ctx.text.get(ende as usize..).unwrap_or("").trim_start();
    let mut zeichen = rest.chars();
    let Some(erstes) = zeichen.next() else {
        return false;
    };
    match erstes {
        ',' | '–' | '—' | '-' => {
            let afterwards = zeichen.as_str();
            if erstes == '-' && !afterwards.starts_with(char::is_whitespace) {
                return false;
            }
            let danach = afterwards.trim_start();
            let word: String = danach
                .chars()
                .take_while(|c| crate::rules::unicode::is_letter(*c))
                .collect();
            // Partizip oder Infinitiv vor finitem Hilfs-/Modalverb am Teilsatzende („… losgeworden ist,“) ist die Verbletzt-Stellung eines
            // Nebensatzes; jede Satzfortsetzung genügt („…, aber sie gemeistert hat“).
            if verbletzt_group {
                return !word.is_empty();
            }
            if word.is_empty() || word.chars().next().is_some_and(char::is_uppercase) {
                return false;
            }
            if [
                "der", "die", "das", "dem", "den", "dessen", "deren", "denen",
            ]
            .contains(&word.as_str())
            {
                return true;
            }
            let analysis = ctx.lex.analyze(&word, false, ctx.region);
            analysis
                .candidates
                .iter()
                .any(|c| tags::finite(&c.tag).is_some())
                && !analysis.candidates.iter().any(|c| {
                    ["ART", "PRO", "PRP", "KON", "ADV", "NEG"]
                        .iter()
                        .any(|p| c.tag.starts_with(p))
                })
        }
        '“' | '”' | '«' | '»' | '‘' | '’' | '"' => {
            let danach = zeichen.as_str();
            let to_satzende = danach.split(['.', '!', '?', '\n']).next().unwrap_or("");
            let wieder_auf = |c: char| matches!(c, '„' | '»' | '‚') || (erstes == '”' && c == '“');
            to_satzende.chars().any(wieder_auf)
        }
        _ => false,
    }
}

/// Paket 15 (K104): am Satz- oder Redeanfang ist eine Relativlesart des ersten Wortes („die/der/das …“ als Relativpronomen eines
/// freien Relativsatzes) plausibel. Dann ist das Paar keine Doppelbegleiter-Folge, und die Regel schweigt. Drei Muster, jeweils ab dem
/// Paar (`j` = erster Begleiter, `j + 1` = zweiter Begleiter) im selben Teilsatz:
/// 1. Das Teilsatzende ist ein finites Verb (auch Partizip oder Infinitiv mit finitem Hilfsverb am Ende), danach folgt Komma oder
///    Gedankenstrich und ein finites Verb bzw. d-Pronomen, oder das Redeende mit wiederaufgenommener Rede („Die ihr Geld verlor, ging …“).
///    Steht am Ende Partizip/Infinitiv plus finites Hilfs-/Modalverb („… losgeworden ist,“), genügt jede Satzfortsetzung nach dem Komma.
/// 2. Ohne Komma (Lernertext): zwei finite Verben unmittelbar hintereinander, das zweite eindeutig finit („Die ihr Geld verlor ging …“).
/// 3. „ihr“ ist das Personalpronomen (kein Nomen folgt): „Die ihr hier wartet, kommt herein.“
///    Eindeutige V2-Sätze mit einem finiten Verb („Die ihr Finger ruhte auf dem Tisch.“) bleiben Befunde.
fn relativlesart_moeglich(ctx: &Ctx, ws: &[Wd], j: usize) -> bool {
    let Some(second) = ws.get(j + 1) else {
        return false;
    };
    if second.text == "ihr" && !nominalgruppe_folgt(ws.get(j + 2)) {
        return true;
    }
    let after = ws.get(j + 2..).unwrap_or(&[]);
    if after
        .windows(2)
        .any(|p| finit_klein(&p[0]) && unambiguous_finit(&p[1]))
    {
        return true;
    }
    match ws.last() {
        Some(letzter) if ws.len() > j + 2 && finit_klein(letzter) => {
            let group = ws.len() > j + 3
                && ist_hilfs_oder_modalverb(letzter)
                && ws.get(ws.len() - 2).is_some_and(hat_infinites_verb);
            relativsatz_setzt_sich_fort(ctx, letzter.end, group)
        }
        _ => false,
    }
}

/// Paket 17R: Possessivform in Kasus, Numerus und Genus des Artikels. None: Streichen des Artikels genügt (der Possessivbegleiter passt zum
/// Nomen, der Artikel passt nicht zum Nomen oder ist nicht eindeutig oblique). Some(Some(form)): Possessivbegleiter in der Form des Artikels. Some(None): der Artikel
/// passt zum Nomen, die Form des Possessivbegleiters ist aber nicht bestimmbar.
fn angepasste_possessivform(ctx: &Ctx, ws: &[Wd], j: usize) -> Option<Option<String>> {
    use crate::rules::families::kongruenz::np as knp;
    let (erst, zweit) = (ws.get(j)?, ws.get(j + 1)?);
    let nomen = ws
        .get(j + 2..)?
        .iter()
        .take(3)
        .find(|w| w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("SUB:")))?;
    let artikel: Vec<_> = erst
        .an
        .iter()
        .filter(|a| a.tag.starts_with("ART:"))
        .flat_map(|a| knp::tag_features(&a.tag))
        .collect();
    let pos_an: Vec<_> = zweit
        .an
        .iter()
        .filter(|a| a.tag.starts_with("PRO:POS"))
        .collect();
    let pos: Vec<_> = pos_an
        .iter()
        .flat_map(|a| knp::tag_features(&a.tag))
        .collect();
    let nom: Vec<_> = nomen
        .an
        .iter()
        .filter(|a| a.tag.starts_with("SUB:"))
        .flat_map(|a| knp::tag_features(&a.tag))
        .collect();
    // Nur ein eindeutig obliquer Artikel (Dativ oder Genitiv, mit dem Nomen verträglich) bestimmt die Form; Nominativ und Akkusativ lassen die
    // Streichung des Artikels genügen ("Die ihr Finger ruhte" → "Ihr Finger").
    let matching: Vec<_> = artikel.iter().filter(|m| nom.contains(m)).collect();
    if matching.is_empty() || matching.iter().any(|m| m.0 != "DAT" && m.0 != "GEN") {
        return None;
    }
    let target = matching[0];
    if pos.contains(target) {
        return None;
    }
    for a in &pos_an {
        let Some(tag) = knp::tag_with(&a.tag, target.0, target.1, Some(target.2)) else {
            continue;
        };
        for f in knp::forms(ctx.lex, &a.lemma, &tag) {
            if knp::stem_fits(zweit.text, &a.lemma, &f) && f != zweit.text {
                return Some(Some(f));
            }
        }
    }
    Some(None)
}

/// Paket 17R: Das Paar ws[j], ws[j + 1] steht mitten im Satz und ist sicher ein Doppelbegleiter: unmittelbar davor (ohne Satzzeichen) ein
/// finites Verb, danach eine Nominalgruppe und kein weiteres eindeutig finites Verb im Teilsatz. Nur Possessivbegleiter als zweiter Begleiter.
fn mitten_doppelbegleiter(ctx: &Ctx, ws: &[Wd], j: usize) -> bool {
    let Some(vor) = j.checked_sub(1).and_then(|k| ws.get(k)) else {
        return false;
    };
    let (Some(erst), Some(zweit)) = (ws.get(j), ws.get(j + 1)) else {
        return false;
    };
    // Demonstrativa ("die diese Woche gesehen", "den dieser Tage") sind mitten im Satz oft Pronomen mit Zeitangabe: nur Possessivbegleiter.
    if zweit.text.starts_with("dies") || zweit.text.starts_with("jen") {
        return false;
    }
    let luecke_leer = ctx
        .text
        .get(vor.end as usize..erst.start as usize)
        .is_some_and(|g| !g.is_empty() && g.chars().all(char::is_whitespace));
    // Nach einer Kopula ist "das" das Pronomen und die Possessivgruppe das Prädikativ ("ist das euer Haus", "wäre das mein Tod").
    let kopula = vor.an.iter().any(|a| {
        matches!(
            &*a.lemma,
            "sein" | "werden" | "bleiben" | "scheinen" | "heißen"
        )
    });
    // Die Nominalgruppe muss ein großgeschriebenes Nomen enthalten (höchstens ein Adjektiv davor): "die unseren reihenweise" ist kein Befund.
    let nomen_follows = ws.get(j + 2).is_some_and(|n| n.first_upper() && !n.number)
        || (ws
            .get(j + 2)
            .is_some_and(|a| !a.first_upper() && a.has_tag(np::is_adj))
            && ws.get(j + 3).is_some_and(|n| n.first_upper() && !n.number));
    luecke_leer
        && !kopula
        && finit_klein(vor)
        && nomen_follows
        && nominalgruppe_folgt(ws.get(j + 2))
        && !ws.get(j + 2..).unwrap_or(&[]).iter().any(unambiguous_finit)
}

/// OG-DE-KONGRUENZ-0009: Artikel und Possessiv- oder Demonstrativbegleiter unmittelbar hintereinander.
/// Relativpronomen (Bezugsnomen davor) sind ausgenommen. Paket 15: ebenso freie Relativsätze am Satz- oder Redeanfang
/// („Die ihr Geld verlor, ging zur Bank.“), siehe relativlesart_moeglich.
fn doppelbegleiter(ctx: &mut Ctx, ws: &[Wd], rede: bool) {
    for j in 0..ws.len().saturating_sub(1) {
        let (Some(erst), Some(zweit)) = (ws.get(j), ws.get(j + 1)) else {
            break;
        };
        if !ERSTER_BEGLEITER.contains(&klein(erst).as_ref())
            || !ZWEITER_BEGLEITER.contains(&zweit.text)
        {
            continue;
        }
        if !hat_tag(erst, np::is_det)
            || !hat_tag(zweit, np::is_det)
            || erst.an.iter().any(|a| a.tag.starts_with("PRO:REL"))
        {
            continue;
        }
        // Partitivkonstruktionen („einer meiner Lieben“, „eine jener Dummheiten“) sind korrekt: nie melden.
        let first_klein = klein(erst);
        if ["einer", "eine", "eines", "einen", "einem"].contains(&first_klein.as_ref()) {
            continue;
        }
        // Possessivdativ in der Rede („dem Peter sein Auto“, DIREKTE-REDE-LEITFADEN §3 Nr. 2): Umgangssprache der Figur, kein Befund.
        if rede && first_klein == "dem" {
            continue;
        }
        // Bestimmte Artikel können Relativpronomen sein („den meine Mutter liebt“): nur am Satzanfang melden.
        let bestimmt = !["ein"].contains(&first_klein.as_ref());
        // Paket 14 (K104): ein Redeanfang („Der euer Vater …“) ist ein Satzanfang.
        // Paket 17R: Mitten im Satz kann ein bestimmter Artikel nur dann kein Relativpronomen sein, wenn unmittelbar davor ein finites Verb
        // steht (ein Relativpronomen folgt einem Bezugswort oder einem Komma), nach dem Paar eine Nominalgruppe folgt und der Teilsatz kein
        // weiteres eindeutig finites Verb enthält (sonst Nebensatz oder „das“ als Konjunktion): „Ich habe die meine Tasche verloren.“
        let am_start = satzanfang_rede(ctx.text, erst.start);
        let middle = bestimmt && !am_start && mitten_doppelbegleiter(ctx, ws, j);
        if bestimmt && !am_start && !middle {
            continue;
        }
        // Paket 15 (K104): am Satz- oder Redeanfang kann „der/die/das …“ ein freies Relativpronomen sein („Die ihr Geld verlor, ging
        // zur Bank.“). Ist eine Relativlesart plausibel, schweigt die Regel vollständig (kein Befund, keine Ersetzung).
        if bestimmt && relativlesart_moeglich(ctx, ws, j) {
            continue;
        }
        if zweit.text.chars().next().is_none_or(|c| c.is_uppercase()) {
            continue;
        }
        // Bei „ein dieser Fälle“ ist der Vorschlag die Partitivform „einer dieser Fälle“; sie wird nicht automatisch angeboten.
        // Paket 14 (K104): bestimmter Artikel am Satzanfang → Vorschlag großgeschrieben („Der sein Blick“ → „Sein Blick“).
        let suggestion = if middle {
            zweit.text.to_string()
        } else if bestimmt {
            gross_first(zweit.text)
        } else {
            String::new()
        };
        // Paket 17R: Passt der Artikel zum folgenden Nomen, der Possessivbegleiter aber nicht zu diesem Kasus/Genus („dem ihr Kind“), ist der
        // Ersatz der Possessivbegleiter in der Form des Artikels („ihrem Kind“); ist sie nicht synthetisierbar, gibt es keinen Ersatz.
        // Nur mitten im Satz (Hinweis): am Satzanfang steht ein Subjekt, der Artikel ist der überzählige Begleiter ("Der ihre Hand glitt" → "Ihre").
        let angepasst = if middle {
            angepasste_possessivform(ctx, ws, j)
        } else {
            None
        };
        let vorschlag = match angepasst {
            None => suggestion,
            Some(Some(form)) => form,
            Some(None) => String::new(),
        };
        let suggestions = if vorschlag.is_empty() {
            Vec::new()
        } else {
            vec![vorschlag]
        };
        // Paket 17R: Mitten im Satz nur als Hinweis (Art H): historische Prosa kennt "die unsere Herzen", und "das" kann dort Pronomen sein.
        if middle {
            report_hint(
                ctx,
                ID_KONG_0009,
                erst.start,
                zweit.end,
                vec![ev("erster", &klein(erst)), ev("zweiter", zweit.text)],
                suggestions,
            );
            continue;
        }
        report(
            ctx,
            ID_KONG_0009,
            erst.start,
            zweit.end,
            vec![ev("erster", &klein(erst)), ev("zweiter", zweit.text)],
            suggestions,
        );
    }
}

/// OG-DE-KASUS-0014: Kopula mit einbezogener Akkusativ- oder Dativphrase (einen/einem + Adjektiv + Nomen) ohne weiteres Verb.
fn kopula_praedikativ(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len() {
        let Some(kop) = ws.get(i) else { break };
        if !finit_from(kop, &["sein", "werden", "bleiben"]) {
            continue;
        }
        let (Some(det), Some(adj), Some(nomen)) = (ws.get(i + 1), ws.get(i + 2), ws.get(i + 3))
        else {
            continue;
        };
        if !["einen", "einem"].contains(&klein(det).as_ref()) || !hat_tag(det, np::is_det) {
            continue;
        }
        if !hat_tag(adj, np::is_adj)
            || !hat_tag(nomen, np::is_nomen)
            || adj.text.chars().next().is_none_or(|c| c.is_uppercase())
        {
            continue;
        }
        if ws.get(i + 4..).is_some_and(|rest| {
            rest.iter()
                .any(|w| w.an.iter().any(|a| a.tag.starts_with("VER:")))
        }) {
            continue;
        }
        // Nur am Satzende: Passiv und Appositionen („wurde einem Jäger, …, übertragen“) setzen die Phrase fort.
        if !satzende_after(ctx.text, nomen.end) {
            continue;
        }
        report(
            ctx,
            ID_KASUS_0014,
            det.start,
            nomen.end,
            vec![
                ev("kasus", "akk-dat"),
                ev("erwartet", "nom"),
                ev("kopula", &klein(kop)),
            ],
            Vec::new(),
        );
    }
}

/// OG-DE-KASUS-0015: „es gibt“ mit ein/kein und einem Adjektiv auf -er (Nominativform) und folgendem Nomen.
fn es_gibt(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 1..ws.len() {
        let (Some(es), Some(gibt), Some(det), Some(adj), Some(nomen)) = (
            ws.get(i - 1),
            ws.get(i),
            ws.get(i + 1),
            ws.get(i + 2),
            ws.get(i + 3),
        ) else {
            break;
        };
        if klein(es) != "es" || !finit_from(gibt, &["geben"]) || klein(gibt) != "gibt" {
            continue;
        }
        if !["ein", "kein"].contains(&klein(det).as_ref()) || !hat_tag(det, np::is_det) {
            continue;
        }
        let t = adj.text;
        if !t.ends_with("er")
            || t.chars().next().is_none_or(|c| c.is_uppercase())
            || !hat_tag(adj, np::is_adj)
        {
            continue;
        }
        if !hat_tag(nomen, np::is_nomen) {
            continue;
        }
        report(
            ctx,
            ID_KASUS_0015,
            det.start,
            adj.end,
            vec![ev("kasus", "akk"), ev("erwartet", "nom-er")],
            Vec::new(),
        );
    }
}

/// OG-DE-KASUS-0016: „ich/wir/du/ihr“ am Satzanfang, finites Verb, dann „sich“ (Person passt nicht).
fn reflexiv_person(ctx: &mut Ctx, ws: &[Wd]) {
    let (Some(subj), Some(verb), Some(sich)) = (ws.first(), ws.get(1), ws.get(2)) else {
        return;
    };
    let ersatz = match klein(subj).as_ref() {
        "ich" => "mich",
        "wir" => "uns",
        "du" => "dich",
        "ihr" => "euch",
        _ => return,
    };
    if !verb.an.iter().any(|a| tags::finite(&a.tag).is_some()) {
        return;
    }
    if klein(sich) != "sich" {
        return;
    }
    report(
        ctx,
        ID_KASUS_0016,
        sich.start,
        sich.end,
        vec![ev("subjekt", &klein(subj)), ev("erwartet", ersatz)],
        vec![ersatz.to_string()],
    );
}

/// OG-DE-KASUS-0017 (RK-G2-035, Runde 2): „gedenken“ verlangt den Genitiv. Eine Dativ- oder Akkusativphrase direkt nach dem
/// finiten Verb ist ein Fehler („Wir gedenken den Opfern“). Ausgenommen: Phrasen mit „an“ (gedenken an + Akkusativ) und
/// Genitivformen (der, des). Die Determinative sind eindeutig: den, dem, die, das, ein, eine, einen, einem haben keinen Genitiv.
fn gedenken_objekt(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len() {
        let (Some(verb), Some(det)) = (ws.get(i), ws.get(i + 1)) else {
            break;
        };
        // Formen des Verbs gedenken (Wortsicht kennt das Verb nicht immer); die Phrase danach entscheidet.
        if !["gedenke", "gedenkst", "gedenkt", "gedenken"].contains(&klein(verb).as_ref()) {
            continue;
        }
        if !["den", "dem", "die", "das", "ein", "eine", "einen", "einem"]
            .contains(&klein(det).as_ref())
            || !hat_tag(det, np::is_det)
        {
            continue;
        }
        // Phrase: Determinativ, dann Nomen (großgeschrieben) oder Adjektiv und Nomen. Das Nomen wird über die Großschreibung erkannt.
        let gross = |w: &Wd| w.text.starts_with(|c: char| c.is_uppercase());
        let Some(a) = ws.get(i + 2) else { continue };
        let ende = if gross(a) && !hat_tag(a, np::is_det) {
            a
        } else {
            match ws.get(i + 3) {
                Some(b) if !gross(a) && hat_tag(a, np::is_adj) && gross(b) => b,
                _ => continue,
            }
        };
        // Folgt im Teilsatz nach der Phrase ein Verb oder „zu“, gehört die Phrase zu einem Infinitiv oder Nebensatz
        // („gedachten den Grafen … zu ziehen“): keine Meldung.
        let nach = if std::ptr::eq(ende, a) { i + 3 } else { i + 4 };
        if ws.get(nach..).is_some_and(|r| {
            r.iter()
                .any(|w| w.text == "zu" || w.an.iter().any(|x| x.tag.starts_with("VER:")))
        }) {
            continue;
        }
        // Zeitangaben im adverbialen Akkusativ sind kein Fehler (RK-G1-065): „den ganzen Abend“, „den Tag“.
        if [
            "abend",
            "morgen",
            "tag",
            "nacht",
            "nachmittag",
            "vormittag",
            "woche",
            "monat",
            "jahr",
            "sommer",
            "winter",
            "herbst",
            "frühling",
            "augenblick",
            "moment",
            "stunde",
            "minute",
            "zeit",
        ]
        .contains(&klein(ende).as_ref())
        {
            continue;
        }
        report(
            ctx,
            ID_KASUS_0017,
            det.start,
            ende.end,
            vec![
                ev("verb", "gedenken"),
                ev("kasus", "dat-akk"),
                ev("erwartet", "gen"),
            ],
            Vec::new(),
        );
    }
}
