// W7-GrammatikEngine GL-K: Löser (Kantenkonsistenz AC-3, Subjektpflicht als Ausbreitung, Rückverfolgung mit Budget, Kern über
// Löschen). Ohne Abhängigkeit. Jede Auswertung zählt gegen das Budget; erschöpft: unentschieden. Unerfüllbar nur nach
// vollständiger Suche. Der Kern entsteht durch Löschen: eine Bedingung fällt weg, wenn die übrigen weiterhin unerfüllbar sind.
// Runde 2: Subjektpflicht (SUBJ-PFLICHT): das finite Wort braucht ein kongruierendes Nominativglied aus den Kandidaten
// (vor oder nach dem Verb). Die Pflicht wirkt in der Kantenkonsistenz (Domäne des finiten Wortes) und in der Rückverfolgung.
use super::{
    Art, BedKind, Condition, Dekl, Ergebnis, Genus, Kasus, Lesart, Numerus, Required, Wort,
};

/// Ausgang einer Lösung über eine Auswahl von Bedingungen.
pub(crate) enum Stand {
    /// Erfüllbar; je Wort die nach AC-3 verbleibenden Lesartenindizes.
    Erfuellbar(Vec<Vec<usize>>),
    /// Vollständig geprüft und unerfüllbar.
    Unsatisfiable,
    /// Budget erschöpft.
    Budget,
}

/// Zählt die Auswertungen; erschöpft meldet Err.
struct Budget {
    uebrig: u64,
}

impl Budget {
    fn consume(&mut self) -> Result<(), ()> {
        if self.uebrig == 0 {
            return Err(());
        }
        self.uebrig -= 1;
        Ok(())
    }
}

/// Glied einer Nominalphrase. Ein Adjektiv ohne Kasus ist prädikativ (ADJ:PRD) und kein attributives Glied.
fn nominal(l: &Lesart) -> bool {
    l.kind.nominalphrasen_glied() && !(l.kind == Art::Adjektiv && l.kasus.is_none())
}

/// Beide Werte bekannt und verschieden.
fn different<T: PartialEq>(a: Option<T>, b: Option<T>) -> bool {
    matches!((a, b), (Some(x), Some(y)) if x != y)
}

/// Erfüllt die Lesartenpaarung (x an a, y an b; bei unären Bedingungen x == y) die Bedingung? Unbekannte Merkmale verletzen nie.
pub(crate) fn erfuellt(b: &Condition, x: &Lesart, y: &Lesart) -> bool {
    match b.kind {
        BedKind::NpMember => nominal(x),
        BedKind::NpHead => matches!(x.kind, Art::Nomen | Art::Eigenname),
        BedKind::NpKasus => !(nominal(x) && nominal(y) && different::<Kasus>(x.kasus, y.kasus)),
        BedKind::NpGenus => {
            !(nominal(x)
                && nominal(y)
                && !x.kongruenz_free
                && !y.kongruenz_free
                && different::<Genus>(x.genus, y.genus))
        }
        BedKind::NpNumerus => {
            !(nominal(x)
                && nominal(y)
                && !x.kongruenz_free
                && !y.kongruenz_free
                && different::<Numerus>(x.numerus, y.numerus))
        }
        // x: Begleiter mit Rahmen (Position vor dem Adjektiv), y: Adjektiv mit Deklinationsart.
        // Ein attributives Adjektiv mit Kasus trägt eine Deklinationsart; fehlt sie, ist die Lesart keine Attributform.
        BedKind::NpDeklination => match (x.kind, x.rahmen, y.kind, y.dekl) {
            (Art::Begleiter, Some(r), Art::Adjektiv, Some(d)) => r.allowed(d),
            // GL-R: ohne Deklinationsart (adjektivisch flektiertes Substantiv, Tag SUB:…:ADJ) keine Aussage zur Deklination.
            (Art::Begleiter, Some(_), Art::Adjektiv, None) => true,
            _ => true,
        },
        // Adjektiv ohne Begleiter: starke Form.
        BedKind::NpStark => match (x.kind, x.dekl) {
            (Art::Adjektiv, Some(d)) => d == Dekl::Stark,
            // GL-R: ohne Deklinationsart keine Aussage (vgl. NpDeklination).
            (Art::Adjektiv, None) => true,
            _ => true,
        },
        // GL-R: ein attributives Adjektiv ohne Endung (kein Kasus in der Lesart) verletzt die Flexion vor dem Kopfnomen.
        BedKind::NpFlex => !(x.kind == Art::Adjektiv && x.kasus.is_none()),
        BedKind::PraepRequired => x.kind == Art::Praeposition,
        BedKind::PraepRektion => match (&x.rektion, x.kind, y.kind, y.kasus) {
            (Some(g), Art::Praeposition, Art::Nomen | Art::Eigenname, Some(k)) => g.contains(&k),
            _ => true,
        },
        BedKind::SubjektNominativ => {
            matches!(x.kind, Art::Nomen | Art::Eigenname | Art::Pronomen)
                && b.kasus.is_none_or(|k| x.kasus.is_none_or(|xk| xk == k))
        }
        // B-G2a (OG-DE-KASUS-0018): belegter Präpositionalobjekt-Eintrag; unbekannter Kasus verletzt nie.
        BedKind::PraepObjekt => match b.kasus {
            Some(k) => x.kasus.is_none_or(|xk| xk == k),
            None => true,
        },
        BedKind::VerbObjekt => match b.kasus {
            Some(k) => x.kasus.is_none_or(|xk| xk == k),
            None => true,
        },
        BedKind::SubjektFinit => {
            if different::<Numerus>(x.numerus, y.numerus) {
                return false;
            }
            match x.kind {
                Art::Pronomen => !different::<u8>(x.person, y.person),
                _ => !matches!(y.person, Some(p) if p != 3),
            }
        }
        BedKind::FinitesVerb => x.finit,
        // Nur angelegt, wenn beide Glieder ausschließlich nominativisch sind: jede Paarung verletzt die Bedingung.
        BedKind::ASubjekt => false,
        // Marker: die Wirkung liegt in der Subjektpflicht (pflicht_stuetzt).
        BedKind::SubjektRequired => true,
    }
}

/// Ist die Lesart r des finiten Wortes mit dem Kandidaten x kongruent und ein Nominativglied? (Subjektpflicht.)
fn kongruiert(x: &Lesart, r: &Lesart) -> bool {
    if !(matches!(x.kind, Art::Nomen | Art::Eigenname | Art::Pronomen)
        && x.kasus == Some(Kasus::Nom))
    {
        return false;
    }
    if !r.finit {
        return false;
    }
    if different::<Numerus>(x.numerus, r.numerus) {
        return false;
    }
    match x.kind {
        Art::Pronomen => !different::<u8>(x.person, r.person),
        _ => !matches!(r.person, Some(p) if p != 3),
    }
}

/// Stützt die Lesart r des finiten Wortes die Subjektpflicht? Zugewiesene Kandidaten zählen mit ihrer Lesart, nicht
/// zugewiesene mit ihrer Domäne. Ohne Kandidat keine Stütze.
fn pflicht_stuetzt(
    words: &[Wort],
    p: &Required,
    dom: &[Vec<usize>],
    zuw: &[Option<usize>],
    r: &Lesart,
) -> bool {
    p.candidates.iter().any(|&c| match zuw[c] {
        Some(rc) => kongruiert(&words[c].lesarten[rc], r),
        None => dom[c].iter().any(|&x| kongruiert(&words[c].lesarten[x], r)),
    })
}

/// Kantenkonsistenz für eine binäre Bedingung: streicht Lesarten ohne Stütze auf der Gegenseite. Ergebnis: geändert?
fn revidiere(
    woerter: &[Wort],
    b: &Condition,
    dom: &mut [Vec<usize>],
    zb: &mut Budget,
) -> Result<bool, ()> {
    let (a, c) = (b.a, b.b);
    let mut geaendert = false;
    let da = dom[a].clone();
    let dc = dom[c].clone();
    let mut new_a: Vec<usize> = Vec::with_capacity(da.len());
    for &x in &da {
        let mut stuetze = false;
        for &y in &dc {
            zb.consume()?;
            if erfuellt(b, &woerter[a].lesarten[x], &woerter[c].lesarten[y]) {
                stuetze = true;
                break;
            }
        }
        if stuetze {
            new_a.push(x);
        }
    }
    if new_a.len() != da.len() {
        geaendert = true;
        dom[a] = new_a;
    }
    let mut new_c: Vec<usize> = Vec::with_capacity(dc.len());
    for &y in &dc {
        let mut stuetze = false;
        for &x in &dom[a] {
            zb.consume()?;
            if erfuellt(b, &woerter[a].lesarten[x], &woerter[c].lesarten[y]) {
                stuetze = true;
                break;
            }
        }
        if stuetze {
            new_c.push(y);
        }
    }
    if new_c.len() != dc.len() {
        geaendert = true;
        dom[c] = new_c;
    }
    Ok(geaendert)
}

/// Rückverfolgung über die Variablen der Auswahl. `zuw` hält je Position den gewählten Lesartenindex.
#[allow(clippy::too_many_arguments)]
fn search(
    woerter: &[Wort],
    bed: &[Condition],
    selection: &[usize],
    aktiv: &[&Required],
    dom: &[Vec<usize>],
    vars: &[usize],
    k: usize,
    zuw: &mut [Option<usize>],
    zb: &mut Budget,
) -> Result<bool, ()> {
    if k == vars.len() {
        return Ok(true);
    }
    let v = vars[k];
    for &r in &dom[v] {
        zuw[v] = Some(r);
        let mut fits = true;
        for &c in selection {
            let b = &bed[c];
            if b.a != v && b.b != v {
                continue;
            }
            if let (Some(ra), Some(rb)) = (zuw[b.a], zuw[b.b]) {
                zb.consume()?;
                if !erfuellt(b, &woerter[b.a].lesarten[ra], &woerter[b.b].lesarten[rb]) {
                    fits = false;
                    break;
                }
            }
        }
        if fits {
            for p in aktiv {
                if p.f != v && !p.candidates.contains(&v) {
                    continue;
                }
                if let Some(rf) = zuw[p.f] {
                    zb.consume()?;
                    if !pflicht_stuetzt(woerter, p, dom, zuw, &woerter[p.f].lesarten[rf]) {
                        fits = false;
                        break;
                    }
                }
            }
        }
        if fits && search(woerter, bed, selection, aktiv, dom, vars, k + 1, zuw, zb)? {
            return Ok(true);
        }
        zuw[v] = None;
    }
    Ok(false)
}

/// Löst die Auswahl `auswahl` (Indizes in `bed`) mit dem Budget `budget`. Aktiv sind die Subjektpflichten, deren Marker in
/// der Auswahl steht.
pub(crate) fn loese(
    woerter: &[Wort],
    bed: &[Condition],
    required: &[Required],
    auswahl: &[usize],
    budget: u64,
) -> Stand {
    let mut zb = Budget { uebrig: budget };
    let mut dom: Vec<Vec<usize>> = woerter
        .iter()
        .map(|w| (0..w.lesarten.len()).collect())
        .collect();
    // Unäre Bedingungen filtern die Domäne vorab.
    for &c in auswahl {
        let b = &bed[c];
        if b.a != b.b || woerter[b.a].inert {
            continue;
        }
        let mut neu: Vec<usize> = Vec::new();
        for &r in &dom[b.a] {
            if zb.consume().is_err() {
                return Stand::Budget;
            }
            if erfuellt(b, &woerter[b.a].lesarten[r], &woerter[b.a].lesarten[r]) {
                neu.push(r);
            }
        }
        if neu.is_empty() {
            return Stand::Unsatisfiable;
        }
        dom[b.a] = neu;
    }
    let aktiv: Vec<&Required> = required
        .iter()
        .filter(|p| auswahl.contains(&p.mark))
        .collect();
    let binaer: Vec<usize> = auswahl
        .iter()
        .copied()
        .filter(|&c| bed[c].a != bed[c].b && !woerter[bed[c].a].inert && !woerter[bed[c].b].inert)
        .collect();
    let keine_zuweisung: Vec<Option<usize>> = vec![None; woerter.len()];
    // Kantenkonsistenz und Subjektpflicht bis zum Fixpunkt.
    let mut geaendert = true;
    while geaendert {
        geaendert = false;
        for &c in &binaer {
            match revidiere(woerter, &bed[c], &mut dom, &mut zb) {
                Err(()) => return Stand::Budget,
                Ok(true) => {
                    geaendert = true;
                    if dom[bed[c].a].is_empty() || dom[bed[c].b].is_empty() {
                        return Stand::Unsatisfiable;
                    }
                }
                Ok(false) => {}
            }
        }
        for p in &aktiv {
            let mut neu: Vec<usize> = Vec::new();
            for &r in &dom[p.f] {
                if zb.consume().is_err() {
                    return Stand::Budget;
                }
                if pflicht_stuetzt(
                    woerter,
                    p,
                    &dom,
                    &keine_zuweisung,
                    &woerter[p.f].lesarten[r],
                ) {
                    neu.push(r);
                }
            }
            if neu.len() != dom[p.f].len() {
                geaendert = true;
                dom[p.f] = neu;
                if dom[p.f].is_empty() {
                    return Stand::Unsatisfiable;
                }
            }
        }
    }
    // Rückverfolgung über die beteiligten Positionen (inkl. Pflichtkandidaten), kleinste Domäne zuerst.
    let mut vars: Vec<usize> = auswahl
        .iter()
        .flat_map(|&c| [bed[c].a, bed[c].b])
        .filter(|&v| !woerter[v].inert)
        .collect();
    for p in &aktiv {
        vars.push(p.f);
        vars.extend(p.candidates.iter().copied());
    }
    vars.sort_unstable();
    vars.dedup();
    vars.sort_by_key(|&v| dom[v].len());
    let mut zuw: Vec<Option<usize>> = vec![None; woerter.len()];
    match search(
        woerter, bed, auswahl, &aktiv, &dom, &vars, 0, &mut zuw, &mut zb,
    ) {
        Ok(true) => Stand::Erfuellbar(dom),
        Ok(false) => Stand::Unsatisfiable,
        Err(()) => Stand::Budget,
    }
}

/// Prüft die Bedingungen und bildet das Ergebnis. Kern über Löschen, nur bei vollständig geprüfter Unerfüllbarkeit.
pub fn check(
    woerter: &[Wort],
    conditions: &[Condition],
    pflichten: &[Required],
    budget: u64,
) -> Ergebnis {
    let alle: Vec<usize> = (0..conditions.len()).collect();
    match loese(woerter, conditions, pflichten, &alle, budget) {
        Stand::Erfuellbar(mut dom) => {
            // Unbeteiligte Positionen behalten alle Lesarten.
            for (i, d) in dom.iter_mut().enumerate() {
                if d.is_empty() && !woerter[i].inert {
                    *d = (0..woerter[i].lesarten.len()).collect();
                }
            }
            Ergebnis::Erfuellbar { rest: dom }
        }
        Stand::Budget => Ergebnis::Unentschieden,
        Stand::Unsatisfiable => {
            let mut kern: Vec<usize> = alle;
            let mut i = 0;
            while i < kern.len() {
                let sample: Vec<usize> = kern
                    .iter()
                    .enumerate()
                    .filter(|(j, _)| *j != i)
                    .map(|(_, &c)| c)
                    .collect();
                match loese(woerter, conditions, pflichten, &sample, budget) {
                    Stand::Unsatisfiable => kern = sample,
                    _ => i += 1,
                }
            }
            let kern_bed: Vec<Condition> = kern.iter().map(|&c| conditions[c]).collect();
            let mut places: Vec<usize> = kern_bed.iter().flat_map(|b| [b.a, b.b]).collect();
            // Zur Subjektpflicht im Kern gehören ihre Kandidaten (Befundort des fehlenden Subjekts).
            for p in pflichten.iter().filter(|p| kern.contains(&p.mark)) {
                places.extend(p.candidates.iter().copied());
            }
            places.sort_unstable();
            places.dedup();
            Ergebnis::Unerfuellbar {
                kern: kern_bed,
                places,
            }
        }
    }
}
