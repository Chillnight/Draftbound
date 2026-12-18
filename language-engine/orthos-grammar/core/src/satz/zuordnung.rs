// W7.5 Phase 1a: Valenzzuordnung eines Teilsatzes. Je (Rahmen, Subjektwahl, Zuordnung der übrigen Gruppen) entsteht eine
// Lesart; gleiche Rollenabbildungen werden zusammengefasst, Rahmen mit nicht erfüllter Pflicht entfallen, wenn ein vollständig
// erfüllter existiert. Kasusunverträglichkeit schließt eine Zuordnung nicht aus, sondern wird als `konflikt` festgehalten
// (nur wenn keine verträgliche Zuordnung der Gruppe möglich ist). Rückverfolgung mit Knotenbudget je Satz.
use super::gruppen::zeitnomen;
use super::rahmen::{self, Slot};
use super::typen::*;
use crate::contract::Certainty;
use crate::rules::words::Wd;

/// Einfluss eines Kind-Teilsatzes auf die Ergänzungsplätze (Komplementsatz).
#[derive(Clone, Copy, Debug)]
pub struct KindInfo {
    pub id: u8,
    /// Ergänzungsplatz des Komplementsatzes; None bei direkter Rede (Redeverb, kein Rahmenplatz).
    pub slot: Option<Slot>,
}

pub struct Eingabe<'x, 't> {
    pub w: &'x [Wd<'t>],
    /// Gruppen des Teilsatzes (lokale Indizes; `global0` ist der Index der ersten im globalen Gruppenvektor).
    pub gr: &'x [Gruppe],
    pub global0: usize,
    pub finit: usize,
    pub lemmas: Vec<u16>,
    pub passiv: bool,
    pub imperativ: bool,
    pub kinder: Vec<KindInfo>,
    /// Prädikatives Adjektiv im Mittelfeld (Wortindex), falls vorhanden.
    pub praed_adj: Option<usize>,
    /// Infinitiv in der rechten Klammer (Wortindex) für Rahmen mit vinf.
    pub vinf_wort: Option<usize>,
    /// Mögliche (Person, Plural) des Finitums.
    pub verb_lesarten: Vec<(u8, bool)>,
    pub finit_certain: bool,
    /// Gruppen, die als Apposition an die vorige Gruppe anschließen (Rest-Spanne zwischen Kommas), je lokalem Index.
    pub apposition: Vec<bool>,
    /// Reflexivpronomen (sich, mich …) je lokaler Gruppe.
    pub reflexiv: Vec<bool>,
    /// Reiner Imperativ (keine finite Lesart): kein Subjekt.
    pub imperativ_pure: bool,
    /// Lemma ist ein Kopulaverb (sein, werden, bleiben, scheinen): prädikatives Adjektiv zulässig.
    pub kopula: bool,
    /// Gruppe (lokaler Index) ist eine temporale Angabe (Zeitnomen als Kopf).
    pub temporal: Vec<bool>,
    /// Das Finitum ist klar finit (keine Infinitiv-/Partizip-Lesart): grund-Bit 128.
    pub finit_clear: bool,
}

#[derive(Clone)]
struct Kandidat {
    lesart: Lesart,
    missing: u8,
    offen: u8,
    frame_open: bool,
}

struct St {
    rollen: Vec<Zuordnung>,
    used: u32,
    konflikte: u8,
}

struct Rec<'x, 't> {
    e: &'x Eingabe<'x, 't>,
    cand: Vec<usize>,
    sl: Vec<(Slot, bool)>,
    rahmen: Option<(u16, u8)>,
    rahmen_offen: bool,
    out: Vec<Kandidat>,
    knoten: &'x mut u32,
    subj_passt: Option<bool>,
    attr_possible: &'x [bool],
    zeit_bar: Vec<bool>,
}

fn fit(g: &Gruppe, lesarten: &[(u8, bool)]) -> Option<bool> {
    if g.person == 0 || g.numerus == 0 || lesarten.is_empty() {
        return None;
    }
    Some(lesarten.iter().any(|&(p, pl)| {
        (1..=3).contains(&p)
            && g.person & (1 << (p - 1)) != 0
            && g.numerus & if pl { maske::PL } else { maske::SG } != 0
    }))
}

/// Attributgenitiv: NP im reinen Genitiv unmittelbar hinter einer anderen Gruppe (erzwungen); trägt die NP außer dem Genitiv weitere
/// Kasus („der Stadt“: Genitiv oder Dativ), ist das Attribut eine zusätzliche Möglichkeit neben der Ergänzung.
fn attribute(gr: &[Gruppe], w: &[Wd]) -> (Vec<bool>, Vec<bool>) {
    let nah = |i: usize| {
        i > 0
            && gr[i].art == GroupsKind::Np
            && gr[i - 1].bis == gr[i].von
            && gr[i - 1].art != GroupsKind::Vp
    };
    let voller = |i: usize| {
        gr[i].von > 0
            && w.get(gr[i].von as usize - 1)
                .is_some_and(|x| x.lower() == "voller")
    };
    let fixed: Vec<bool> = (0..gr.len())
        .map(|i| (nah(i) && gr[i].kasus == maske::GEN) || voller(i))
        .collect();
    let possible: Vec<bool> = (0..gr.len())
        .map(|i| {
            nah(i)
                && gr[i].kasus != maske::GEN
                && gr[i].kasus & maske::GEN != 0
                && !gr[i - 1].koordiniert
        })
        .collect();
    (fixed, possible)
}

/// Präposition ohne Verschmelzung („im“ → „in“, „zum“ → „zu“).
pub fn praep_norm(p: &str) -> &str {
    match p {
        "im" | "ins" => "in",
        "am" | "ans" => "an",
        "zum" | "zur" => "zu",
        "vom" => "von",
        "beim" => "bei",
        "aufs" => "auf",
        "übers" => "über",
        "ums" => "um",
        "fürs" => "für",
        "durchs" => "durch",
        "unters" => "unter",
        "hinters" => "hinter",
        "vors" => "vor",
        _ => p,
    }
}

/// Erzeugt die Lesarten des Teilsatzes. Err(Budget), wenn das Knotenbudget des Satzes erschöpft ist.
pub fn lesarten_bilden(e: &Eingabe, knoten: &mut u32) -> Result<(Vec<Lesart>, bool), Abort> {
    let (mut attr, attr_moeglich) = attribute(e.gr, e.w);
    for (i, a) in e.apposition.iter().enumerate() {
        if *a && i < attr.len() {
            attr[i] = true;
        }
    }
    // Subjektkandidaten: NP mit Nominativlesart; Passung zum Finitum bevorzugt, sonst alle.
    let zeit_bar = |i: usize| {
        e.gr[i].art == GroupsKind::Np
            && e.gr[i].bis == e.gr[i].von + 1
            && e.w.get(e.gr[i].head as usize).is_some_and(zeitnomen)
    };
    let mut candidates: Vec<usize> = (0..e.gr.len())
        .filter(|&i| {
            e.gr[i].art == GroupsKind::Np
                && e.gr[i].kasus & maske::NOM != 0
                && !attr[i]
                && !zeit_bar(i)
        })
        .collect();
    if candidates.is_empty() {
        candidates = (0..e.gr.len())
            .filter(|&i| {
                e.gr[i].art == GroupsKind::Np
                    && e.gr[i].kasus == 0
                    && e.gr[i].certainty != Certainty::Certain
                    && !attr[i]
            })
            .collect();
    }
    let matching: Vec<usize> = candidates
        .iter()
        .copied()
        .filter(|&i| fit(&e.gr[i], &e.verb_lesarten) == Some(true))
        .collect();
    let subj_opts: Vec<Option<usize>> = {
        let base: Vec<usize> = if matching.is_empty() {
            candidates.clone()
        } else {
            matching
                .iter()
                .copied()
                .chain(
                    candidates
                        .iter()
                        .copied()
                        .filter(|&i| e.gr[i].kasus == maske::NOM && !matching.contains(&i)),
                )
                .collect()
        };
        let mut v: Vec<Option<usize>> = if e.imperativ_pure {
            Vec::new()
        } else {
            base.iter().map(|&i| Some(i)).collect()
        };
        if v.is_empty() || e.imperativ {
            v.push(None);
        }
        v
    };
    // Rahmenliste: je Lemma alle Rahmen; ohne Eintrag ein Lesart ohne Rahmen.
    let mut frame_list: Vec<Option<(u16, u8)>> = Vec::new();
    for &l in &e.lemmas {
        if let Some(v) = rahmen::VERBEN.get(l as usize) {
            for r in 0..v.rahmen.len() {
                frame_list.push(Some((l, r as u8)));
            }
        }
    }
    if frame_list.is_empty() {
        frame_list.push(None);
    }
    let mut alle: Vec<Kandidat> = Vec::new();
    for rahmen in frame_list {
        let (mut sl, offen): (Vec<(Slot, bool)>, bool) =
            match rahmen.and_then(|(v, r)| rahmen::frame_from(v, r)) {
                Some(r) => {
                    let (p, f) = rahmen::slots(r);
                    (
                        p.into_iter()
                            .map(|s| (s, true))
                            .chain(f.into_iter().map(|s| (s, false)))
                            .collect(),
                        r.open,
                    )
                }
                None => (Vec::new(), false),
            };
        if sl.len() > 16 {
            sl.truncate(16);
        }
        if e.passiv {
            if let Some(p) = sl.iter().position(|&(s, pf)| s == Slot::Akk && pf) {
                sl.remove(p);
            }
        }
        for &subj in &subj_opts {
            let mut rec = Rec {
                e,
                cand: (0..e.gr.len())
                    .filter(|&i| Some(i) != subj && !attr[i])
                    .collect(),
                sl: sl.clone(),
                rahmen,
                rahmen_offen: offen,
                out: Vec::new(),
                knoten,
                subj_passt: subj.and_then(|s| fit(&e.gr[s], &e.verb_lesarten)),
                attr_possible: &attr_moeglich,
                zeit_bar: (0..e.gr.len()).map(&zeit_bar).collect(),
            };
            let mut st = St {
                rollen: Vec::new(),
                used: 0,
                konflikte: 0,
            };
            if let Some(s) = subj {
                st.rollen.push(Zuordnung {
                    target: Target::Gruppe((e.global0 + s) as u16),
                    role: Role::Subjekt,
                    expected: maske::NOM,
                    conflict: false,
                });
            }
            for (i, a) in attr.iter().enumerate() {
                if *a {
                    st.rollen.push(Zuordnung {
                        target: Target::Gruppe((e.global0 + i) as u16),
                        role: Role::Attribut,
                        expected: 0,
                        conflict: false,
                    });
                }
            }
            // Komplementsätze, Infinitiv und prädikatives Adjektiv füllen ihre Plätze deterministisch.
            for k in &e.kinder {
                let Some(kslot) = k.slot else {
                    st.rollen.push(Zuordnung {
                        target: Target::Teilsatz(k.id),
                        role: Role::Komp(Komplement::Rede),
                        expected: 0,
                        conflict: false,
                    });
                    continue;
                };
                if let Some(p) = rec
                    .sl
                    .iter()
                    .enumerate()
                    .position(|(i, &(s, _))| st.used & (1 << i) == 0 && s == kslot)
                {
                    st.used |= 1 << p;
                    let kompl = match kslot {
                        Slot::Dass => Komplement::Dass,
                        Slot::Ob => Komplement::Ob,
                        Slot::W => Komplement::W,
                        _ => Komplement::ZuInf,
                    };
                    st.rollen.push(Zuordnung {
                        target: Target::Teilsatz(k.id),
                        role: Role::Komp(kompl),
                        expected: 0,
                        conflict: false,
                    });
                }
            }
            if let Some(vw) = e.vinf_wort {
                if let Some(p) = rec.sl.iter().position(|&(s, _)| s == Slot::VInf) {
                    st.used |= 1 << p;
                    st.rollen.push(Zuordnung {
                        target: Target::Wort(vw as u16),
                        role: Role::Komp(Komplement::VInf),
                        expected: 0,
                        conflict: false,
                    });
                }
            }
            if let Some(pw) = e.praed_adj.filter(|_| e.kopula) {
                if let Some(p) = rec.sl.iter().position(|&(s, _)| s == Slot::Praed) {
                    st.used |= 1 << p;
                    st.rollen.push(Zuordnung {
                        target: Target::Wort(pw as u16),
                        role: Role::Praed,
                        expected: 0,
                        conflict: false,
                    });
                }
            }
            for k in &e.kinder {
                if !st.rollen.iter().any(|z| z.target == Target::Teilsatz(k.id)) {
                    st.rollen.push(Zuordnung {
                        target: Target::Teilsatz(k.id),
                        role: Role::Offen,
                        expected: 0,
                        conflict: false,
                    });
                }
            }
            if !rec.rec(0, &mut st) {
                return Err(Abort::Budget);
            }
            alle.extend(rec.out);
        }
    }
    // Rahmen mit unerfüllter Pflicht entfallen, wenn ein vollständig erfüllter Rahmen existiert.
    if alle.iter().any(|k| k.missing == 0) {
        alle.retain(|k| k.missing == 0);
    } else if let Some(min) = alle.iter().map(|k| k.missing).min() {
        alle.retain(|k| k.missing == min);
    }
    // Lesarten, die mehr Gruppen unzugeordnet lassen als nötig, entfallen (eine Zuordnung, die alle Gruppen erklärt, existiert).
    if let Some(min) = alle.iter().map(|k| k.offen).min() {
        alle.retain(|k| k.offen == min);
    }
    // Zusammenfassen gleicher Rollenabbildungen (die erste, am besten bewertete bleibt).
    alle.sort_by_key(|k| {
        (
            k.lesart.konflikte,
            k.offen,
            k.frame_open as u8,
            k.lesart
                .rahmen
                .map_or(u32::MAX, |(v, r)| (v as u32) << 8 | r as u32),
        )
    });
    let mut unambiguous: Vec<Kandidat> = Vec::new();
    for k in alle {
        if !unambiguous
            .iter()
            .any(|x| x.lesart.roles == k.lesart.roles && x.lesart.finit == k.lesart.finit)
        {
            unambiguous.push(k);
        }
    }
    let truncated = unambiguous.len() > MAX_LESARTEN;
    unambiguous.truncate(MAX_LESARTEN);
    Ok((
        unambiguous.into_iter().map(|k| k.lesart).collect(),
        truncated,
    ))
}

impl Rec<'_, '_> {
    fn schritt(&mut self) -> bool {
        *self.knoten += 1;
        *self.knoten <= BUDGET_KNOTEN
    }

    fn rec(&mut self, i: usize, st: &mut St) -> bool {
        if !self.schritt() {
            return false;
        }
        if i == self.cand.len() {
            self.abschluss(st);
            return true;
        }
        let gi = self.cand[i];
        let g = &self.e.gr[gi];
        let ziel = Target::Gruppe((self.e.global0 + gi) as u16);
        // Optionen: (Rolle, Slot, Konflikt, erwarteter Kasus)
        let mut opt: Vec<(Role, Option<usize>, bool, u8)> = Vec::new();
        let free = |st: &St, p: usize| st.used & (1 << p) == 0;
        match g.art {
            GroupsKind::Np
                if self.e.reflexiv.get(gi).copied().unwrap_or(false)
                    && self
                        .rahmen
                        .and_then(|(v, r)| rahmen::frame_from(v, r))
                        .is_none_or(|r| r.refl == 1) =>
            {
                opt.push((Role::Reflexiv, None, false, 0));
            }
            GroupsKind::Np => {
                for (p, &(s, _)) in self.sl.iter().enumerate() {
                    if !free(st, p) {
                        continue;
                    }
                    let (rolle, k) = match s {
                        Slot::Akk => (Role::Akk, maske::AKK),
                        Slot::Dat => (Role::Dat, maske::DAT),
                        Slot::Gen => (Role::Gen, maske::GEN),
                        Slot::Praed => (Role::Praed, maske::NOM),
                        _ => continue,
                    };
                    if g.kasus & k != 0 || g.kasus == 0 {
                        opt.push((rolle, Some(p), g.kasus == 0, k));
                    }
                }
                // Reflexivpronomen eines nur unecht reflexiven Verbs: auch als reines Reflexivum lesbar.
                if self.e.reflexiv.get(gi).copied().unwrap_or(false)
                    && self
                        .rahmen
                        .and_then(|(v, r)| rahmen::frame_from(v, r))
                        .is_some_and(|r| r.refl != 1)
                {
                    // Das Reflexivum besetzt (wie das Objekt) den ersten freien Akkusativ-/Dativplatz, sonst keinen.
                    let place = self
                        .sl
                        .iter()
                        .enumerate()
                        .find(|&(p, &(s, _))| free(st, p) && matches!(s, Slot::Akk | Slot::Dat))
                        .map(|(p, _)| p);
                    opt.push((Role::Reflexiv, place, false, 0));
                }
                // Zeitangaben im Akkusativ oder Genitiv sind stets auch freie Angabe; ein Zeitnomen ohne Begleiter ist nur Angabe.
                let zeitlich = self.e.w.get(g.head as usize).is_some_and(zeitnomen)
                    && g.kasus & (maske::AKK | maske::GEN) != 0;
                if zeitlich {
                    if self.zeit_bar.get(gi).copied().unwrap_or(false) {
                        opt.clear();
                    }
                    opt.push((Role::Angabe, None, false, 0));
                }
                if self.attr_possible.get(gi).copied().unwrap_or(false) {
                    opt.push((Role::Attribut, None, false, 0));
                }
                if opt.is_empty() {
                    // Keine verträgliche Zuordnung: Konfliktlesart auf den ersten freien Objektplatz (Pflicht zuerst).
                    let freie = self
                        .sl
                        .iter()
                        .enumerate()
                        .filter(|&(p, &(s, _))| {
                            free(st, p) && matches!(s, Slot::Akk | Slot::Dat | Slot::Gen)
                        })
                        .min_by_key(|&(_, &(_, pf))| !pf);
                    if let Some((p, &(s, _))) = freie {
                        let (rolle, k) = match s {
                            Slot::Akk => (Role::Akk, maske::AKK),
                            Slot::Dat => (Role::Dat, maske::DAT),
                            _ => (Role::Gen, maske::GEN),
                        };
                        opt.push((rolle, Some(p), true, k));
                    } else if self.e.w.get(g.head as usize).is_some_and(zeitnomen)
                        && g.kasus & (maske::AKK | maske::GEN) != 0
                    {
                        opt.push((Role::Angabe, None, false, 0));
                    } else {
                        opt.push((Role::Offen, None, false, 0));
                    }
                }
            }
            GroupsKind::Pp => {
                let prep_raw = g
                    .praep
                    .and_then(|p| self.e.w.get(p as usize))
                    .map(|w| w.lower().into_owned())
                    .unwrap_or_default();
                let prep = praep_norm(&prep_raw).to_string();
                let mut equal_prep = false;
                for (p, &(s, required)) in self.sl.iter().enumerate() {
                    if !free(st, p) {
                        continue;
                    }
                    if let Slot::Praep(sp, k) = s {
                        if sp == prep {
                            equal_prep = true;
                            if g.kasus & k != 0 || g.kasus == 0 {
                                opt.push((Role::Praep, Some(p), g.kasus == 0, k));
                                if !required {
                                    opt.push((Role::Angabe, None, false, 0));
                                }
                            }
                        }
                    }
                }
                if opt.is_empty() {
                    if equal_prep {
                        // Gleiche Präposition, anderer Kasus (Ort gegen Richtung): Konfliktlesart und Angabe bleiben offen.
                        if let Some((p, &(Slot::Praep(_, k), _))) =
                            self.sl.iter().enumerate().find(|&(p, &(s, _))| {
                                free(st, p) && matches!(s, Slot::Praep(sp, _) if sp == prep)
                            })
                        {
                            opt.push((Role::Praep, Some(p), true, k));
                        }
                    }
                    opt.push((Role::Angabe, None, false, 0));
                }
            }
            GroupsKind::Vp => opt.push((Role::Offen, None, false, 0)),
        }
        // Ohne Rahmen bleibt alles außer dem Subjekt offen.
        if self.rahmen.is_none() {
            opt.clear();
            opt.push((Role::Offen, None, false, 0));
        }
        for (rolle, slot, konflikt, erw) in opt {
            if let Some(p) = slot {
                st.used |= 1 << p;
            }
            if konflikt && slot.is_some() && g.kasus != 0 {
                st.konflikte += 1;
            }
            st.rollen.push(Zuordnung {
                target: ziel,
                role: rolle,
                expected: erw,
                conflict: konflikt && g.kasus != 0,
            });
            let ok = self.rec(i + 1, st);
            st.rollen.pop();
            if konflikt && slot.is_some() && g.kasus != 0 {
                st.konflikte -= 1;
            }
            if let Some(p) = slot {
                st.used &= !(1 << p);
            }
            if !ok {
                return false;
            }
        }
        true
    }

    fn abschluss(&mut self, st: &St) {
        let mut fehlend = 0u8;
        for (p, &(s, pflicht)) in self.sl.iter().enumerate() {
            if pflicht
                && st.used & (1 << p) == 0
                && !matches!(s, Slot::Praed if self.e.praed_adj.is_some() && self.e.kopula)
            {
                fehlend += 1;
            }
        }
        // Echt reflexive Rahmen verlangen ein Reflexivpronomen im Teilsatz.
        if self
            .rahmen
            .and_then(|(v, r)| rahmen::frame_from(v, r))
            .is_some_and(|r| r.refl == 1)
            && !st.rollen.iter().any(|z| z.role == Role::Reflexiv)
        {
            fehlend += 1;
        }
        let has_subjekt = st.rollen.iter().any(|z| z.role == Role::Subjekt);
        if !has_subjekt && !self.e.imperativ && self.rahmen.is_some() {
            fehlend += 1;
        }
        let offen = st.rollen.iter().filter(|z| z.role == Role::Offen).count() as u8;
        let mut grund = 0u8;
        if self.rahmen.is_some() {
            grund |= 1;
        }
        if self.subj_passt == Some(true) {
            grund |= 2;
        }
        if self.e.finit_certain {
            grund |= 8;
        }
        if self.e.finit_clear {
            grund |= 128;
        }
        // 16: Pflichtplatz unbesetzt; 32: Reflexivpronomen im Teilsatz (Reflexiv, Objekt oder Dativ offen); 64: Angabe, die keine temporale ist
        // (eine Ergänzung bleibt denkbar, solange der Rahmen unvollständig sein kann).
        if fehlend > 0 {
            grund |= 16;
        }
        let echt_refl = self
            .rahmen
            .and_then(|(v, r)| rahmen::frame_from(v, r))
            .is_some_and(|r| r.refl == 1);
        if self.e.reflexiv.iter().any(|b| *b) && !echt_refl {
            grund |= 32;
        }
        if st.rollen.iter().any(|z| z.role == Role::Angabe && matches!(z.target, Target::Gruppe(gi) if !self.e.temporal.get((gi as usize).wrapping_sub(self.e.global0)).copied().unwrap_or(false))) {
            grund |= 64;
        }
        self.out.push(Kandidat {
            lesart: Lesart {
                sicherheit: Certainty::Unknown,
                finit: self.e.finit as u16,
                rahmen: self.rahmen,
                roles: st.rollen.clone(),
                konflikte: st.konflikte,
                reason: grund,
            },
            missing: fehlend,
            offen,
            frame_open: self.rahmen_offen,
        });
    }
}
