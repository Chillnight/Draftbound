// W7-GrammatikEngine GL-K: Aufbau der Bedingungen je Teilsatz (rein aus den Lesarten, ohne Entscheidung), Runde 2.
// Strukturentscheidungen fallen allein aus den Domänen. Im Zweifel entsteht keine Bedingung (Sicherheit vor Präzision).
// Runde 2: Deklinationsart nach Begleitertyp (NP-DEKL, NP-STARK) und Subjektpflicht (SUBJ-PFLICHT): ein finites Verb braucht
// ein kongruierendes Nominativglied; Kandidaten stehen vor oder nach dem Verb (Inversion). Ausnahmen: Imperativ, Kopula,
// Koordination im Teilsatz, unpersönliches Passiv (werden + Partizip II).
use super::{Art, BedKind, Condition, Kasus, Knowledge, Lesart, Wort};

/// Nominalphrase: Positionen [s, e) mit dem einzigen Kopfnomen am Ende (e − 1).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Kette {
    pub s: usize,
    pub e: usize,
}

impl Kette {
    /// Position des Kopfes (letztes Glied).
    pub fn kopf(&self) -> usize {
        self.e - 1
    }
}

/// Subjektkandidat der Phrase: Kopfposition und erste Position der Phrase.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Subjekt {
    kopf: usize,
    start: usize,
}

/// Subjektpflicht eines Teilsatzes: das finite Wort `f` braucht mindestens ein Glied aus `kandidaten` (Nominativkopf oder
/// Pronomen, vor oder nach dem Verb), das mit ihm kongruiert. `marke`: Index der Marker-Bedingung (SubjektPflicht).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Required {
    pub f: usize,
    pub candidates: Vec<usize>,
    pub mark: usize,
}

/// Baut alle Bedingungen eines Teilsatzes und die Subjektpflicht (falls anwendbar).
pub fn build(words: &[Wort], knowledge: &dyn Knowledge) -> (Vec<Condition>, Vec<Required>) {
    let n = words.len();
    let mut out: Vec<Condition> = Vec::new();
    let mut required: Vec<Required> = Vec::new();
    let chains = nominalketten(words);

    // Nominalphrasen: jedes Glied nominal, Kopf Nomen oder Eigenname; Kasus, Genus und Numerus je Gliedpaar.
    for k in &chains {
        out.push(Condition {
            kind: BedKind::NpHead,
            a: k.kopf(),
            b: k.kopf(),
            kasus: None,
        });
        for x in k.s..k.e {
            out.push(Condition {
                kind: BedKind::NpMember,
                a: x,
                b: x,
                kasus: None,
            });
        }
        for x in k.s..k.e {
            for y in (x + 1)..k.e {
                for art in [BedKind::NpKasus, BedKind::NpGenus, BedKind::NpNumerus] {
                    out.push(Condition {
                        kind: art,
                        a: x,
                        b: y,
                        kasus: None,
                    });
                }
            }
        }
    }

    // GL-R: unflektiertes attributives Adjektiv direkt vor dem Kopfnomen („mit freundlich Grüßen“). Nur bei Kopfnomen (kein
    // Eigenname), nur mit Begleiter am Kettenanfang oder mit einer Präposition davor (kein Adverb wie „häufig Anfragen“), und
    // nur für Wörter, deren Lesarten allesamt Adjektive ohne Kasus sind; Ausnahmen mit invariabler Form stehen in UNFLEKTIERT_OK.
    for k in &chains {
        if !has(&words[k.kopf()], |l| l.kind == Art::Nomen) || k.kopf() == k.s {
            continue;
        }
        let with_begleiter = has(&words[k.s], |l| l.kind == Art::Begleiter);
        let with_praep = k.s > 0 && has(&words[k.s - 1], |l| l.kind == Art::Praeposition);
        if !(with_begleiter || with_praep) {
            continue;
        }
        let y = k.kopf() - 1;
        if unflektiert(&words[y]) {
            out.push(Condition {
                kind: BedKind::NpFlex,
                a: y,
                b: y,
                kasus: None,
            });
        }
    }

    // Adjektivdeklination (Runde 2): nach dem ersten Begleiter mit Rahmen richtet sie sich nach dem Rahmen; ohne Begleiter
    // verlangt das Adjektiv die starke Form. Nach einem Adverb („sehr guten“) keine Aussage (Struktur unsicher).
    for k in &chains {
        let begleiter = (k.s..k.e).find(|&j| {
            has(&words[j], |l| {
                l.kind == Art::Begleiter && l.rahmen.is_some()
            })
        });
        match begleiter {
            Some(d) =>
            {
                #[expect(
                    clippy::needless_range_loop,
                    reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
                )]
                for y in (d + 1)..k.e {
                    if has(&words[y], |l| l.kind == Art::Adjektiv) {
                        out.push(Condition {
                            kind: BedKind::NpDeklination,
                            a: d,
                            b: y,
                            kasus: None,
                        });
                    }
                }
            }
            None => {
                let after_adverb = k.s > 0 && only_adverb(&words[k.s - 1]);
                if !after_adverb {
                    #[expect(
                        clippy::needless_range_loop,
                        reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
                    )]
                    for y in k.s..k.e {
                        if has(&words[y], |l| l.kind == Art::Adjektiv) {
                            out.push(Condition {
                                kind: BedKind::NpStark,
                                a: y,
                                b: y,
                                kasus: None,
                            });
                        }
                    }
                }
            }
        }
    }

    // Präpositionsrektion: Präposition vor einer Nominalphrase; der Kopf trägt den regierten Kasus.
    for p in 0..n {
        if words[p].inert
            || !has(&words[p], |l| {
                l.kind == Art::Praeposition && l.rektion.as_ref().is_some_and(|g| !g.is_empty())
            })
        {
            continue;
        }
        if let Some(k) = chains.iter().find(|k| k.s == p + 1) {
            if has(&words[k.kopf()], |l| {
                matches!(l.kind, Art::Nomen | Art::Eigenname) && l.kasus.is_some()
            }) {
                // Unmittelbar vor einer Nominalphrase ist das Wort eine Präposition (kein Adverb oder Partikel „mit“).
                out.push(Condition {
                    kind: BedKind::PraepRequired,
                    a: p,
                    b: p,
                    kasus: None,
                });
                out.push(Condition {
                    kind: BedKind::PraepRektion,
                    a: p,
                    b: k.kopf(),
                    kasus: None,
                });
            }
        }
    }

    // Subjekt und finites Verb (Adjazenz): nur bei eindeutigem Finitum.
    // Kopulasätze („sein“, „werden“ …) haben zwei Nominative (Subjekt und Prädikativ): hier keine Subjektaussage.
    let kopula = |f: usize| {
        words[f]
            .lesarten
            .iter()
            .find(|l| l.finit)
            .is_some_and(|l| KOPULA.contains(&l.lemma))
    };
    if let Some(f) = finites_verb(words).filter(|&f| !kopula(f)) {
        if let Some(s) = subjekt_before(words, &chains, f) {
            // Subjektaussagen nur bei genau einem Kandidaten vor dem finiten Wort.
            if exact_a_candidate(words, &chains, f) {
                out.push(Condition {
                    kind: BedKind::SubjektNominativ,
                    a: s.kopf,
                    b: s.kopf,
                    kasus: Some(Kasus::Nom),
                });
                out.push(Condition {
                    kind: BedKind::SubjektFinit,
                    a: s.kopf,
                    b: f,
                    kasus: None,
                });
                out.push(Condition {
                    kind: BedKind::FinitesVerb,
                    a: f,
                    b: f,
                    kasus: None,
                });
                // Belegter Valenzeintrag: das Objekt direkt nach dem finiten Verb trägt den verlangten Kasus.
                if let Some(lemma) = words[f].lesarten.iter().find(|l| l.finit).map(|l| l.lemma) {
                    if let Some(kasus) = knowledge.belegtes_objekt(lemma) {
                        let mut j = f + 1;
                        while j < n && only_adverb(&words[j]) {
                            j += 1;
                        }
                        if let Some(k) = chains.iter().find(|k| k.s == j) {
                            if has(&words[k.kopf()], |l| {
                                matches!(l.kind, Art::Nomen | Art::Eigenname) && l.kasus.is_some()
                            }) {
                                out.push(Condition {
                                    kind: BedKind::VerbObjekt,
                                    a: k.kopf(),
                                    b: k.kopf(),
                                    kasus: Some(kasus),
                                });
                            }
                        }
                    }
                }
            }
            // Ein Subjekt je Teilsatz: zwei unmittelbar benachbarte, nur nominativische Glieder ohne Verbindung.
            if let Some(before) = s.start.checked_sub(1) {
                if let Some(v) = nachbar_subjekt(words, &chains, before) {
                    if nur_nominale_phrase(words, &chains, s) {
                        out.push(Condition {
                            kind: BedKind::ASubjekt,
                            a: v.kopf,
                            b: s.kopf,
                            kasus: None,
                        });
                    }
                }
            }
        }
    }

    // Subjektpflicht (Runde 2): jeder Teilsatz mit eindeutigem Finitum braucht ein kongruierendes Nominativglied, außer bei
    // Imperativ, Kopula, Koordination im Teilsatz oder unpersönlichem Passiv (werden + Partizip II).
    if let Some(f) = finites_verb(words) {
        if pflicht_anwendbar(words, f) {
            let kandidaten = subjekt_candidates(words, &chains, f);
            let marke = out.len();
            out.push(Condition {
                kind: BedKind::SubjektRequired,
                a: f,
                b: f,
                kasus: None,
            });
            required.push(Required {
                f,
                candidates: kandidaten,
                mark: marke,
            });
        }
    }
    (out, required)
}

/// Kopulaverben mit zwei Nominativgliedern (Subjekt und Prädikativ), Lemmata wie im Lexikon.
const KOPULA: [&str; 5] = ["sein", "werden", "bleiben", "heißen", "scheinen"];

/// Ist für das finite Wort `f` die Subjektpflicht anwendbar? Nein bei Imperativ, bei Koordination im Teilsatz und beim
/// unpersönlichen Passiv (werden mit Partizip II).
fn pflicht_anwendbar(woerter: &[Wort], f: usize) -> bool {
    // Ein unbekanntes, deklariertes oder zahlenhaftes Wort im Teilsatz könnte das Subjekt sein: dann keine Pflicht.
    if woerter.iter().any(|w| w.inert) {
        return false;
    }
    if woerter[f].lesarten.iter().any(|l| l.imperativ) {
        return false;
    }
    // Zu-Infinitiv („sich in den Sofa zu werfen“): das Verb steht nach „zu“ und trägt kein Subjekt im Teilsatz.
    if f > 0 && woerter[f - 1].lesarten.iter().any(|l| l.lemma == "zu") {
        return false;
    }
    if woerter
        .iter()
        .any(|w| has(w, |l| l.kind == Art::Koordination))
    {
        return false;
    }
    let werden = woerter[f]
        .lesarten
        .iter()
        .any(|l| l.finit && l.lemma == "werden");
    let partizip = woerter.iter().any(|w| has(w, |l| l.partizip));
    !(werden && partizip)
}

/// Kandidaten einer Subjektpflicht: Nominalketten mit nominativischem Kopf (alle Glieder nominativfähig, nicht nach Präposition
/// oder Koordination) und nominativische Pronomen mit Person oder Anrede, vor oder nach dem finiten Wort.
fn subjekt_candidates(woerter: &[Wort], ketten: &[Kette], f: usize) -> Vec<usize> {
    let mut out: Vec<usize> = Vec::new();
    for c in ketten {
        let k = c.kopf();
        if k == f {
            continue;
        }
        let head_nom = has(&woerter[k], |l| {
            matches!(l.kind, Art::Nomen | Art::Eigenname) && l.kasus == Some(Kasus::Nom)
        });
        let members_nom = (c.s..c.e).all(|j| has(&woerter[j], |l| l.kasus == Some(Kasus::Nom)));
        if head_nom && members_nom && !before_no_subjekt(woerter, c.s) {
            out.push(k);
        }
    }
    for k in 0..woerter.len() {
        if k == f || woerter[k].inert || ketten.iter().any(|c| c.kopf() == k) {
            continue;
        }
        if has(&woerter[k], |l| {
            l.kind == Art::Pronomen
                && l.kasus == Some(Kasus::Nom)
                && (l.person.is_some() || l.anrede)
        }) && !before_no_subjekt(woerter, k)
        {
            out.push(k);
        }
    }
    out.sort_unstable();
    out
}

/// Vor einem Subjektkandidaten (Anfang Position `start`) steht eine eindeutige Präposition oder nebenordnende Konjunktion.
fn before_no_subjekt(woerter: &[Wort], start: usize) -> bool {
    // Trennend ist ein Wort mit Präpositions- oder Koordinationslesart, sofern es keine unterordnende Lesart hat:
    // „während“ (Präposition oder unterordnende Konjunktion) schließt kein Subjekt aus.
    start > 0 && {
        let vor = &woerter[start - 1];
        !vor.inert
            && vor
                .lesarten
                .iter()
                .any(|l| matches!(l.kind, Art::Praeposition | Art::Koordination))
            && !vor.lesarten.iter().any(|l| l.kind == Art::Konjunktion)
    }
}

/// Das finite Wort des Teilsatzes. Bevorzugt das einzige Wort, dessen alle Lesarten finit sind (z. B. „hättet“); sonst das
/// einzige Wort, dessen Lesarten alle Verben sind und eine finite Lesart haben (z. B. „gehen“). Mehrdeutig: None.
fn finites_verb(woerter: &[Wort]) -> Option<usize> {
    let sicher: Vec<usize> = (0..woerter.len())
        .filter(|&i| !woerter[i].inert && woerter[i].lesarten.iter().all(|l| l.finit))
        .collect();
    if sicher.len() == 1 {
        return Some(sicher[0]);
    }
    if !sicher.is_empty() {
        return None;
    }
    let possible: Vec<usize> = (0..woerter.len())
        .filter(|&i| {
            !woerter[i].inert
                && woerter[i].lesarten.iter().any(|l| l.finit)
                && woerter[i].lesarten.iter().all(|l| l.kind == Art::Verb)
        })
        .collect();
    if possible.len() == 1 {
        Some(possible[0])
    } else {
        None
    }
}

/// Nominalketten: maximal zusammenhängende Gruppen nominaler Glieder. Ein weiterer Begleiter beginnt eine neue Phrase.
/// Die Kette endet am einzigen Kopf; nachgestellte Adjektiv- oder Partizipwörter gehören nicht zur Phrase.
pub fn nominalketten(woerter: &[Wort]) -> Vec<Kette> {
    let n = woerter.len();
    let mut ketten = Vec::new();
    let mut i = 0;
    while i < n {
        if !has(&woerter[i], |l| l.kind.nominalphrasen_glied()) {
            i += 1;
            continue;
        }
        let s = i;
        while i < n
            && has(&woerter[i], |l| l.kind.nominalphrasen_glied())
            && !(i > s && has(&woerter[i], |l| l.kind == Art::Begleiter))
        {
            i += 1;
        }
        let e = i;
        let kopfe: Vec<usize> = (s..e)
            .filter(|&j| has(&woerter[j], |l| l.kind.head()))
            .collect();
        if kopfe.len() == 1 {
            ketten.push(Kette { s, e: kopfe[0] + 1 });
        }
    }
    ketten
}

/// Nächster Subjektkandidat links von `f`, nur über Adverbien erreichbar. None bei Konjunktion, Verb oder Präposition dazwischen.
fn subjekt_before(woerter: &[Wort], ketten: &[Kette], f: usize) -> Option<Subjekt> {
    let mut k = f;
    while k > 0 {
        k -= 1;
        let w = &woerter[k];
        if w.inert {
            return None;
        }
        if let Some(c) = ketten.iter().find(|c| c.kopf() == k) {
            let kopf_nom = has(w, |l| {
                matches!(l.kind, Art::Nomen | Art::Eigenname) && l.kasus == Some(Kasus::Nom)
            });
            let glieder_nom = (c.s..c.e).all(|j| has(&woerter[j], |l| l.kasus == Some(Kasus::Nom)));
            let before_praep = before_no_subjekt(woerter, c.s);
            if kopf_nom && glieder_nom && !before_praep {
                return Some(Subjekt {
                    kopf: k,
                    start: c.s,
                });
            }
            return None;
        }
        if has(w, |l| {
            l.kind == Art::Pronomen
                && l.kasus == Some(Kasus::Nom)
                && (l.person.is_some() || l.anrede)
        }) {
            let davor_praep = before_no_subjekt(woerter, k);
            if !davor_praep {
                return Some(Subjekt { kopf: k, start: k });
            }
            return None;
        }
        if neutral(w) {
            continue;
        }
        return None;
    }
    None
}

/// Neutrales Wort zwischen Subjekt und Verb: mindestens eine Adverblesart und keine nominale, pronominale, verbale oder
/// präpositionale Lesart („da“ als Adverb, nicht als Nomen oder Verb).
fn neutral(w: &Wort) -> bool {
    !w.inert
        && w.lesarten.iter().any(|l| l.kind == Art::Adverb)
        && !w.lesarten.iter().any(|l| {
            matches!(
                l.kind,
                Art::Nomen
                    | Art::Eigenname
                    | Art::Begleiter
                    | Art::Adjektiv
                    | Art::Pronomen
                    | Art::Verb
                    | Art::Praeposition
            )
        })
}

/// Genau ein Subjektkandidat (nominativische Kette oder Pronomen) steht vor dem finiten Wort `f`.
fn exact_a_candidate(woerter: &[Wort], ketten: &[Kette], f: usize) -> bool {
    let mut number = 0usize;
    for k in 0..f {
        if let Some(c) = ketten.iter().find(|c| c.kopf() == k) {
            let kopf_nom = has(&woerter[k], |l| {
                matches!(l.kind, Art::Nomen | Art::Eigenname) && l.kasus == Some(Kasus::Nom)
            });
            let glieder_nom = (c.s..c.e).all(|j| has(&woerter[j], |l| l.kasus == Some(Kasus::Nom)));
            if kopf_nom && glieder_nom && !before_no_subjekt(woerter, c.s) {
                number += 1;
            }
        } else if has(&woerter[k], |l| {
            l.kind == Art::Pronomen
                && l.kasus == Some(Kasus::Nom)
                && (l.person.is_some() || l.anrede)
        }) && !before_no_subjekt(woerter, k)
        {
            number += 1;
        }
    }
    number == 1
}

/// Nominativglied an Position `k`, das an eine Phrase anschließt.
fn nachbar_subjekt(woerter: &[Wort], ketten: &[Kette], k: usize) -> Option<Subjekt> {
    if let Some(c) = ketten.iter().find(|c| c.kopf() == k) {
        let only_nom = (c.s..c.e).all(|j| only_nominativ(&woerter[j]));
        return if only_nom {
            Some(Subjekt {
                kopf: k,
                start: c.s,
            })
        } else {
            None
        };
    }
    if only_nominativ(&woerter[k]) && has(&woerter[k], |l| l.kind == Art::Pronomen) {
        return Some(Subjekt { kopf: k, start: k });
    }
    None
}

/// Die Phrase des Subjektkandidaten besteht nur aus nominativischen Gliedern.
fn nur_nominale_phrase(woerter: &[Wort], ketten: &[Kette], s: Subjekt) -> bool {
    match ketten.iter().find(|c| c.kopf() == s.kopf) {
        Some(c) => (c.s..c.e).all(|j| only_nominativ(&woerter[j])),
        None => only_nominativ(&woerter[s.kopf]),
    }
}

/// Alle Lesarten eines Wortes sind nominativisch (nominale oder pronominale Arten).
fn only_nominativ(w: &Wort) -> bool {
    !w.inert
        && !w.lesarten.is_empty()
        && w.lesarten.iter().all(|l| {
            matches!(
                l.kind,
                Art::Nomen | Art::Eigenname | Art::Begleiter | Art::Adjektiv | Art::Pronomen
            ) && l.kasus == Some(Kasus::Nom)
        })
}

/// Alle Lesarten sind Adverbien (neutrale Wörter zwischen Subjekt, Verb und Objekt).
fn only_adverb(w: &Wort) -> bool {
    !w.inert && !w.lesarten.is_empty() && w.lesarten.iter().all(|l| l.kind == Art::Adverb)
}

/// Adjektive mit invariabler attributiver Form (Quantoren, Farbadjektive, Lehnadjektive): keine Flexionsbedingung. Die Liste
/// ist eng und deckt nur Fälle, deren unflektierte Form im Standard zulässig ist (GL-R, Fachurteil G27).
const UNFLEKTIERT_OK: [&str; 17] = [
    "viel", "wenig", "mehr", "weniger", "etwas", "genug", "ganz", "lila", "rosa", "orange",
    "beige", "prima", "super", "pink", "creme", "khaki", "oliv",
];

/// Alle Lesarten sind Adjektive ohne Kasus (unflektierte Form), keine Ausnahmeform.
fn unflektiert(w: &Wort) -> bool {
    !w.inert
        && !w.lesarten.is_empty()
        && w.lesarten
            .iter()
            .all(|l| l.kind == Art::Adjektiv && l.kasus.is_none())
        && !w.lesarten.iter().any(|l| UNFLEKTIERT_OK.contains(&l.lemma))
}

/// Mindestens eine Lesart erfüllt das Prädikat.
fn has(w: &Wort, f: impl Fn(&Lesart) -> bool) -> bool {
    !w.inert && w.lesarten.iter().any(f)
}
