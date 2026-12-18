// W7-GrammatikEngine Paket 7b (K41, OG-DE-KOMMA-0037; Katalog RK-E-048 und RK-E-020), vorbehaltlich C0.
// Fehlendes Komma zwischen zwei gleichrangigen Nominalgruppen in einer Reihung oder Apposition, die nach einem Komma beginnt:
// „…, ein Vorrat ein Lied …“ wird „…, ein Vorrat, ein Lied …“. Muster: Der Teilsatz beginnt mit einer Nominalgruppe mit Artikel
// oder Possessiv (Kopf: Substantiv, kein Eigenname); unmittelbar danach folgt eine zweite Nominalgruppe mit Artikel oder Possessiv
// (Kopf: Substantiv), und beide haben einen gemeinsamen Kasus und Numerus. Befund am Kopf der ersten Nominalgruppe (Komma danach).
// Ausgeschlossen: Eigennamen, Nominalgruppen ohne Artikel (Namen, Titel), Verbformen und Konjunktionen dazwischen (kein Befund),
// Teilsätze ohne Komma davor (keine Reihung im Satzinneren). Relativsätze nach einem Nomen (ein Lächeln das …) gehören nicht hierher.
// Version 2 (QG1): Befund nur bei gleicher Begleiterklasse (bestimmt/bestimmt, unbestimmt/unbestimmt, possessiv/possessiv; § 70);
// „die Stimme eine Herausforderung“ ist eine verblose Zusatzgruppe (§ 72 E3). Partizipialattribut allein erreicht die Präposition.
// Direkte Rede: kein Befund (Komma-Regeln der Familie schweigen dort, vgl. komma::check). Lesen: Teilsätze und Wortlesarten.
use super::hilfe;
use super::{finding_word, Part};
use crate::contract::Boundary;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Regel-ID (Paket 7b).
pub const ID_0037: &str = "OG-DE-KOMMA-0037";
/// Konfidenz: eindeutige Reihung mit gemeinsamem Kasus und Numerus (Art E).
const KONF_0037: u16 = 900;

/// Artikel oder Possessivbegleiter als Beginn einer Nominalgruppe.
fn begleiter(w: &Wd) -> bool {
    hilfe::artikel(w)
}

/// Kopf: Substantiv mit großem Anfangsbuchstaben, kein Eigenname.
fn head(w: &Wd) -> bool {
    hilfe::substantiv(w) && !hilfe::eigenname(w) && w.first_upper()
}

/// Kasus eines Begleiters aus der Wortform, nur für eindeutige Formen ohne Genitivlesart (die, das, ein, eine, den, dem, einem,
/// einen, ihre, ihrem, seine, seinem, keine und Entsprechungen). „der“, „des“, „ihres“, „seiner“ und „eines“ bleiben außen vor:
/// sie sind häufig Genitivattribute („die Stadt der Menschen“, „die Finger seiner Hand“), keine Reihung.
fn kasus_begleiter(w: &Wd) -> Option<&'static [&'static str]> {
    match w.lower().as_ref() {
        "die" | "das" | "ein" | "eine" | "ihre" | "sein" | "seine" | "keine" | "jede" => {
            Some(&["NOM", "AKK"])
        }
        // „den“, „ihren“, „seinen“, „keinen“ und „jeden“ sind auch Dativ im Plural („den Gästen“): nicht eindeutig, nicht aufgeführt.
        "einen" => Some(&["AKK"]),
        "dem" | "einem" | "einer" | "ihrem" | "seinem" | "jedem" => Some(&["DAT"]),
        _ => None,
    }
}

/// Gemeinsamer Kasus zweier Begleiter (Wortform). Fehlt eine eindeutige Form, entsteht keine Reihung.
fn gemeinsam(a: &Wd, b: &Wd) -> bool {
    match (kasus_begleiter(a), kasus_begleiter(b)) {
        (Some(x), Some(y)) => x.iter().any(|k| y.contains(k)),
        _ => false,
    }
}

/// Begleiterklasse einer Nominalgruppe (RW 2024 § 70: nur gleichrangige Glieder bilden eine Reihung). Zwei Gruppen mit
/// verschiedener Klasse („die Stimme eine Herausforderung“: bestimmt, dann unbestimmt) sind keine gleichrangigen Glieder,
/// sondern eine verblose Zusatzgruppe (§ 72 E3): kein Befund.
#[derive(Clone, Copy, PartialEq, Eq)]
enum DeterminerClass {
    Definite,
    Indefinite,
    Possessive,
}

/// Klasse eines Begleiters aus der Wortform (dieselben eindeutigen Formen wie `kasus_begleiter`); `None` bei unbekannter Form.
fn determiner_class(w: &Wd) -> Option<DeterminerClass> {
    match w.lower().as_ref() {
        "der" | "die" | "das" | "den" | "des" | "dem" => Some(DeterminerClass::Definite),
        "ein" | "eine" | "einen" | "einem" | "einer" | "keine" | "jede" | "jedem" => {
            Some(DeterminerClass::Indefinite)
        }
        "ihre" | "sein" | "seine" | "ihrem" | "seinem" => Some(DeterminerClass::Possessive),
        _ => None,
    }
}

/// Verblose Zusatzgruppe (§ 72 E3): die erste Gruppe hat einen bestimmten oder possessiven Begleiter, die zweite einen
/// unbestimmten („die Stimme eine Herausforderung“). Nur dann kein Befund. Alle anderen Paarungen bleiben gemeldet, auch
/// unbestimmt plus bestimmt („Hemden, eine Feder die Schere“) und die bewusste Grenze „die Stimme die Herausforderung“
/// (bestimmt plus bestimmt, mehrdeutig).
fn is_adjunct_group(a: &Wd, b: &Wd) -> bool {
    matches!(
        (determiner_class(a), determiner_class(b)),
        (
            Some(DeterminerClass::Definite | DeterminerClass::Possessive),
            Some(DeterminerClass::Indefinite)
        )
    )
}

/// Attribut, das nur als Partizip (PA1 oder PA2) getaggt ist („gehobenen“, „zusammengekniffenen“): in der Nominalgruppe
/// ein Adjektivattribut, auch wenn das Lexikon keine ADJ-Lesart führt.
fn participle_attribute(w: &Wd) -> bool {
    !w.declared
        && !w.an.is_empty()
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("PA1") || a.tag.starts_with("PA2"))
}

/// Die Nominalgruppe am Ende der Wortfolge vor dem Komma ist ein Glied der Reihung, also weder ein Ausruf noch eine Präpositional-
/// gruppe („auf die Ratsmitglieder, seine Meinung …“, Fehlalarm auf Autorentext, Befund 2026-10-21).
fn member_before_komma(ws: &[Wd]) -> bool {
    let mut j = ws.len();
    if j == 0 || !hilfe::substantiv(&ws[j - 1]) {
        return false;
    }
    j -= 1;
    while j > 0 && (hilfe::adjektiv(&ws[j - 1]) || participle_attribute(&ws[j - 1])) {
        j -= 1;
    }
    if j > 0 && hilfe::artikel(&ws[j - 1]) {
        j -= 1;
    }
    !(j > 0 && ws[j - 1].has_tag(|t| t.starts_with("PRP")))
}

/// Ein Teilsatz ohne finites Verb (Fragment, Aufzählung).
fn ws_without_finit(ws: &[Wd]) -> bool {
    !ws.iter().any(hilfe::finit)
}

/// Prüft die Teilsätze, die nach einem Komma beginnen, auf zwei unmittelbar aufeinanderfolgende Nominalgruppen gleichen Kasus.
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    for k in 1..parts.len() {
        let (Some(before), Some(part)) = (parts.get(k - 1), parts.get(k)) else {
            continue;
        };
        // Direkte Rede wird geprüft (KOMMA im Modus PA, DIREKTE-REDE-LEITFADEN §2); ausgenommen bleiben Fragmente ohne finites Verb.
        if before.boundary != Boundary::Comma
            || (parts.iter().all(|t| ws_without_finit(t.words)) && (part.rede || before.rede))
        {
            continue;
        }
        if !member_before_komma(before.words) {
            continue;
        }
        let ws = part.words;
        let Some(erstes) = ws.first() else { continue };
        if !begleiter(erstes) {
            continue;
        }
        let Some(e1) = hilfe::np_end(ws, 0) else {
            continue;
        };
        if e1 == 0 || e1 >= ws.len() {
            continue;
        }
        let kopf1 = &ws[e1 - 1];
        if !head(kopf1) {
            continue;
        }
        let second = &ws[e1];
        if !begleiter(second) {
            continue;
        }
        let Some(e2) = hilfe::np_end(ws, e1) else {
            continue;
        };
        if e2 <= e1 + 1 || e2 > ws.len() {
            continue;
        }
        let kopf2 = &ws[e2 - 1];
        if !head(kopf2) {
            continue;
        }
        // Gemeinsamer Kasus und Numerus der beiden Begleiter; Kopf und Begleiter ohne Wortanalyse schließen aus.
        if !gemeinsam(erstes, second) || hilfe::pairs(erstes).is_empty() {
            continue;
        }
        // Gleichrangigkeit (§ 70): bestimmt oder possessiv plus unbestimmt ist eine verblose Zusatzgruppe (§ 72 E3), keine Reihung.
        if is_adjunct_group(erstes, second) {
            continue;
        }
        let evidence = vec![
            ev("anchor", kopf1.text),
            ev("expected", ","),
            ev("structure", "np-reihung"),
        ];
        finding_word(ctx, ID_0037, kopf1, KONF_0037, evidence);
    }
}
