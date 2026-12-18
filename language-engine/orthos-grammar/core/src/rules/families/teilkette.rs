// W7-GrammatikEngine: Teilsatzkette eines Nebensatzes (Paket 3b, K3/K4), vorbehaltlich C0.
// Ein Nebensatz zerfällt in der Segmentierung bei jedem Komma und Gedankenstrich. Die Kette fügt die Wörter
// zusammen, die zum selben Nebensatz gehören: (a) ein Relativsatz zwischen Komma (oder Gedankenstrich) und Komma
// (Einschub, wird übersprungen), (b) ein Gedankenstrich-Einschub zwischen zwei Strichen (übersprungen), (c) eine
// Koordination nach Komma (und, oder, aber, sondern, sowie, zwar), solange der Nebensatz noch nicht mit einem
// eindeutig finiten Verb geschlossen ist. Ein Einschub setzt sich nur fort, wenn danach kein neuer Nebensatz, keine
// Koordination und kein Relativsatz beginnt. Die Kette endet an der ersten Grenze ohne Fortsetzung. Keine Regel-ID:
// Die Familien KOMMA (OG-DE-KOMMA-0004) und KONTEXT (OG-DE-KONTEXT-0001) prüfen auf der Kette ihre Verbletzt-Bedingung.
// Komplexität je Kette O(W · T) mit W Wörtern und T Teilsätzen (T höchstens MAX_TEILE).
use crate::contract::Boundary;
use crate::rules::clause::clearly_finite;
use crate::rules::lists;
use crate::rules::words::Wd;

/// Höchstzahl zusammengefügter Teilsätze je Kette (Schutz gegen lange Aufzählungen).
pub const MAX_TEILE: usize = 6;

/// Ein Teilsatz der Segmentierung: seine Wörter (ohne Kopie) und die Endgrenze.
pub type Member<'a, 'b> = (Vec<&'a Wd<'b>>, Boundary);

/// Kette eines Nebensatzes: Wörter ohne Einschübe, benutzte Teilsatzindizes, Länge des ersten Teilsatzes (bis zur ersten
/// Grenze), ob ein Einschub übersprungen wurde.
pub struct Kette<'a, 'b> {
    pub woerter: Vec<&'a Wd<'b>>,
    pub part_idx: Vec<usize>,
    pub first_len: usize,
    pub insertion: bool,
}

/// Relativpronomen am Anfang eines Einschubs („der“, „den“, „dessen“, „was“ …), nicht deklariert. Komplexität O(1).
pub fn relativ_einleiter(w: &Wd) -> bool {
    !w.declared
        && matches!(
            w.lower().as_ref(),
            "der"
                | "die"
                | "das"
                | "den"
                | "dem"
                | "des"
                | "dessen"
                | "deren"
                | "denen"
                | "welcher"
                | "welche"
                | "welches"
                | "welchen"
                | "welchem"
                | "was"
                | "wo"
                | "wobei"
                | "womit"
                | "woran"
                | "worauf"
                | "wovon"
                | "wodurch"
        )
}

/// Koordinator, der eine Fortsetzung des Nebensatzes einleitet („und“, „oder“, „aber“, „sondern“, „sowie“, „zwar“). O(1).
pub fn koordinator(w: &Wd) -> bool {
    !w.declared
        && matches!(
            w.lower().as_ref(),
            "und" | "oder" | "aber" | "sondern" | "sowie" | "zwar"
        )
}

/// Unterordnende Konjunktion oder Fragewort: beginnt einen eigenen Nebensatz. O(1).
pub fn unterordner(w: &Wd) -> bool {
    !w.declared
        && (w.has_tag(|t| t.starts_with("KON:UNT") || t.starts_with("KON:VGL"))
            || lists::has(lists::INTERROGATIVES, w.lower().as_ref()))
}

/// Wort, mit dem ein neuer Abschnitt beginnt (Koordinator, Unterordnung oder Relativum): setzt eine Kette nach einem
/// Einschub nicht fort. O(1).
fn fortsetzer(w: &Wd) -> bool {
    koordinator(w) || unterordner(w) || relativ_einleiter(w) || w.has_tag(|t| t.starts_with("PRP"))
}

/// Baut die Kette des Nebensatzes, der im Teilsatz `ci` ab Wortindex `start` beginnt. None bei ungültigen Indizes.
/// Eine Fortsetzung nach einer Grenze gilt nur, solange die bisherige Kette nicht mit einer klar finiten Form endet
/// (ein Komma vor „und“ nach einem abgeschlossenen Nebensatz leitet einen Hauptsatz ein, RK-E-036).
pub fn build<'a, 'b>(members: &[Member<'a, 'b>], ci: usize, start: usize) -> Option<Kette<'a, 'b>> {
    let (erste, _) = members.get(ci)?;
    let mut woerter: Vec<&'a Wd<'b>> = erste.get(start..)?.to_vec();
    let erster_len = woerter.len();
    let mut teil_idx = vec![ci];
    let mut einschub = false;
    let mut c = ci;
    while teil_idx.len() < MAX_TEILE {
        let bnd = members[c].1;
        if !matches!(bnd, Boundary::Comma | Boundary::Dash) {
            break;
        }
        if woerter.last().is_some_and(|w| clearly_finite(w)) {
            break;
        }
        let Some((naechst, nbnd)) = members.get(c + 1) else {
            break;
        };
        let Some(erstes) = naechst.first() else { break };
        // (a) Relativsatz als Einschub: Komma oder Strich davor und danach; die Fortsetzung folgt im nächsten Teilsatz.
        if relativ_einleiter(erstes)
            && matches!(*nbnd, Boundary::Comma | Boundary::Dash)
            && naechst.last().is_some_and(|w| w.any_finite())
        {
            match members.get(c + 2) {
                Some((fort, _)) if fort.first().is_some_and(|w| !fortsetzer(w)) => {
                    woerter.extend(fort.iter().copied());
                    teil_idx.extend([c + 1, c + 2]);
                    einschub = true;
                    c += 2;
                    continue;
                }
                _ => break,
            }
        }
        // (b) Gedankenstrich-Einschub: Strich davor und Strich danach.
        if bnd == Boundary::Dash && *nbnd == Boundary::Dash {
            match members.get(c + 2) {
                Some((fort, _)) if fort.first().is_some_and(|w| !fortsetzer(w)) => {
                    woerter.extend(fort.iter().copied());
                    teil_idx.extend([c + 1, c + 2]);
                    einschub = true;
                    c += 2;
                    continue;
                }
                _ => break,
            }
        }
        // (c) Koordination: der nächste Teilsatz setzt den Nebensatz fort.
        if koordinator(erstes) {
            woerter.extend(naechst.iter().copied());
            teil_idx.push(c + 1);
            c += 1;
            continue;
        }
        break;
    }
    Some(Kette {
        woerter,
        part_idx: teil_idx,
        first_len: erster_len,
        insertion: einschub,
    })
}
