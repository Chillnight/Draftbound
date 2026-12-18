// W7.5 Phase 1a: Aufbau des Satzgerüsts je Satz (Schattenbetrieb; keine Regel liest das Ergebnis).
// Schritte: Abschnitte (Segmentierung, bei fehlendem Komma geteilt) → Abschnittsrollen → Teilsätze (Einbettung, Aufzählung) →
// Finitum und Verbklammer → Felder → Eltern → Gruppen → Valenzzuordnung (Lesarten) → Löserfilter → Sicherheit → Ausgaben.
// Wiederverwendet: clause.rs (Finitum, Vorfeld), teilkette.rs (Einleiter), np.rs (Gruppen), konsistenz (Löser als Konfliktdetektor).
use super::gruppen::{self, known};
use super::rahmen::{self, Slot};
use super::typen::*;
use super::zuordnung::{self, praep_norm, Eingabe, KindInfo};
use crate::contract::{Boundary, Certainty};
use crate::lexical::features;
use crate::rules::clause::{clearly_finite, constituent};
use crate::rules::families::kasus::np;
use crate::rules::families::teilkette::{koordinator, relativ_einleiter, unterordner};
use crate::rules::lists;
use crate::rules::sicht::SatzView;
use crate::rules::tags;
use crate::rules::words::Wd;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AbsKind {
    Sub,
    Rel,
    Inf,
    Main,
    Rest,
}

#[derive(Clone, Debug)]
struct Abs {
    s: usize,
    e: usize,
    rede: bool,
    bnd: Boundary,
    geteilt: bool,
    einl: Option<usize>,
    koord: Option<usize>,
    art: AbsKind,
}

/// Arbeitsstruktur eines Teilsatzes während des Aufbaus.
struct Tb {
    kind: PartKind,
    art: AbsKind,
    ranges: Vec<(usize, usize)>,
    einl: Option<usize>,
    koord: Option<usize>,
    rede: bool,
    insertion: bool,
    heur: u8,
    tot: bool,
    bnd_vor: Boundary,
    bnd: Boundary,
    // Analyse
    finit: Option<usize>,
    stellung: Stellung,
    klammer: Klammer,
    before: Option<(usize, usize)>,
    finit_certain: bool,
    parents: Option<(usize, FieldName)>,
    eingebettet_in: Option<usize>,
    /// Anzahl der vorangestellten Rest-Spannen (Apposition vor dem Hauptteil) bzw. angehängter Rest-Spannen (rest_hinten).
    rest_front: usize,
    rest_spans: Vec<(usize, usize)>,
}

fn known_word(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.an.is_empty()
}

fn verbish(w: &Wd) -> bool {
    w.an.iter().any(|a| a.tag.starts_with("VER:"))
}

/// Infinite Verbform (INF, PA2, EIZ) ohne Lesart eines Begleiters, Pronomens, einer Präposition oder Konjunktion („einen“).
fn nichtfinit_verb(w: &Wd) -> bool {
    !w.first_upper()
        && w.an.iter().any(|a| {
            a.tag.starts_with("VER:")
                && !a.tag.starts_with("VER:PA1")
                && tags::nonfinite_verb(&a.tag)
        })
        && !w
            .an
            .iter()
            .any(|a| tags::any_prefix(&a.tag, &["ART", "PRO", "PRP", "KON", "ADJ"]))
}

const PARTIKELN: [&str; 19] = [
    "an", "auf", "aus", "ab", "ein", "mit", "vor", "zu", "zurück", "weg", "fest", "los", "hin",
    "her", "um", "nach", "hinaus", "heraus", "herein",
];

pub struct Bauer<'a, 't> {
    w: &'a [Wd<'t>],
    sicht: &'a SatzView<'t>,
    knoten: u32,
}

impl<'a, 't> Bauer<'a, 't> {
    pub fn neu(sicht: &'a SatzView<'t>) -> Self {
        Bauer {
            w: &sicht.worte,
            sicht,
            knoten: 0,
        }
    }

    fn fin_ok(&self, i: usize) -> bool {
        let x = &self.w[i];
        if !(x.any_finite()
            && (!x.first_upper() || self.sicht.anfang.get(i).copied().unwrap_or(false)))
        {
            return false;
        }
        // „danke“, „bitte“ sind außer nach „ich“ Höflichkeitspartikeln, keine Finita.
        !(matches!(x.lower().as_ref(), "danke" | "bitte")
            && !(i > 0 && self.w[i - 1].lower() == "ich"))
    }

    /// Infinitiv unmittelbar hinter „zu“ (auch bei Homographen wie „sein“).
    fn inf_after_zu(&self, j: usize) -> bool {
        j > 0 && self.w[j - 1].lower() == "zu" && self.w[j].has_tag(tags::ver_inf)
    }

    /// Vorfeldpartikel vor einem Imperativ („Bitte schreib …“, „Komm doch …“).
    fn imp_partikel(&self, i: usize) -> bool {
        !self.w[i].declared
            && matches!(
                self.w[i].lower().as_ref(),
                "bitte" | "doch" | "mal" | "nur" | "bloß" | "dann" | "jetzt" | "nun"
            )
    }

    /// Imperativform (VER:IMP), die nur am Teilsatzanfang als Finitum zählt.
    fn imp_ok(&self, i: usize) -> bool {
        let x = &self.w[i];
        !x.declared
            && !x.an.iter().any(|a| tags::clearly_cat(&a.tag))
            && x.an
                .iter()
                .any(|a| a.tag.starts_with("VER:") && features(&a.tag).mood == Some("imp"))
            && (!x.first_upper() || self.sicht.anfang.get(i).copied().unwrap_or(false))
    }

    /// Der Abschnitt [s, e) endet mit einem finiten Verb (Verbletztstellung).
    fn ends_finit(&self, s: usize, e: usize) -> bool {
        let Some(v) = (s..e).rev().find(|&i| verbish(&self.w[i])) else {
            return false;
        };
        if v != e - 1 || !self.fin_ok(v) {
            return false;
        }
        // Ein klar finites Verb, auf das noch infinite Verben folgen („wird … abgelaufen haben“), macht den Abschnitt zum Verbzweitsatz,
        // auch wenn er mit einer Subjunktion-Homographe („Bis“) beginnt.
        !(s..v)
            .any(|j| clearly_finite(&self.w[j]) && (j + 1..=v).any(|q| nichtfinit_verb(&self.w[q])))
    }

    // ---------------------------------------------------------------- Schritt 1: Abschnitte
    fn abschnitte(&self) -> Vec<Abs> {
        let mut out: Vec<Abs> = Vec::new();
        for t in &self.sicht.parts {
            let teile = self.teilen(t.start, t.end);
            let n = teile.len();
            for (k, (s, e)) in teile.into_iter().enumerate() {
                let letzter = k + 1 == n;
                out.push(Abs {
                    s,
                    e,
                    rede: t.rede,
                    bnd: if letzter { t.boundary } else { Boundary::None },
                    geteilt: n > 1 && (k > 0 || !letzter),
                    einl: None,
                    koord: None,
                    art: AbsKind::Rest,
                });
            }
        }
        for i in 0..out.len() {
            self.klassifiziere(&mut out, i);
        }
        out
    }

    /// Teilung eines Abschnitts bei fehlendem Komma: Subjunktor nach einem Finitum oder Koordinator mit neuem Subjekt und Finitum.
    fn teilen(&self, s: usize, e: usize) -> Vec<(usize, usize)> {
        let mut boundaries: Vec<usize> = Vec::new();
        let mut from = s;
        let mut p = s + 1;
        while p < e {
            let x = &self.w[p];
            let before_fin = (from..p).any(|i| self.fin_ok(i));
            let sub = !x.declared
                && matches!(
                    x.lower().as_ref(),
                    "dass"
                        | "daß"
                        | "weil"
                        | "obwohl"
                        | "damit"
                        | "ob"
                        | "falls"
                        | "sobald"
                        | "nachdem"
                        | "bevor"
                        | "sodass"
                )
                && x.has_tag(|t| t.starts_with("KON:UNT"));
            let koord = !x.declared
                && matches!(
                    x.lower().as_ref(),
                    "und" | "oder" | "aber" | "sondern" | "denn"
                )
                && p + 2 < e;
            let split = if sub {
                before_fin && (p + 1..e).any(|i| self.fin_ok(i))
            } else if koord {
                let k = constituent(&self.w[p + 1..e]);
                before_fin
                    && (from..p).any(|i| clearly_finite(&self.w[i]))
                    && k > 0
                    && p + 1 + k < e
                    && clearly_finite(&self.w[p + 1 + k])
            } else {
                false
            };
            if split {
                boundaries.push(p);
                from = p;
            }
            p += 1;
        }
        // Vorangestellter Nebensatz ohne Komma („Wenn es regnet bleiben wir“): Teilung hinter dem ersten Finitum, wenn danach ein Hauptsatz beginnt.
        if boundaries.is_empty()
            && e - s >= 4
            && !self.w[s].declared
            && matches!(
                self.w[s].lower().as_ref(),
                "wenn" | "weil" | "als" | "nachdem" | "bevor" | "falls" | "obwohl" | "sobald"
            )
        {
            if let Some(q1) = (s + 1..e).find(|&i| self.fin_ok(i)) {
                if q1 + 2 < e {
                    let k = constituent(&self.w[q1 + 1..e]);
                    let hauptsatz = (k > 0
                        && q1 + 1 + k < e
                        && clearly_finite(&self.w[q1 + 1 + k]))
                        || (self.fin_ok(q1 + 1) && tags::personal_subject_ci(self.w[q1 + 2].text));
                    if hauptsatz {
                        boundaries.push(q1 + 1);
                    }
                }
            }
        }
        let mut out = Vec::new();
        let mut a = s;
        for g in boundaries {
            out.push((a, g));
            a = g;
        }
        out.push((a, e));
        out
    }

    fn klassifiziere(&self, abs: &mut [Abs], i: usize) {
        let (s, e) = (abs[i].s, abs[i].e);
        let mut k = s;
        let mut koord = None;
        if e - s > 1
            && !self.w[s].declared
            && (koordinator(&self.w[s]) || self.w[s].lower() == "denn")
        {
            koord = Some(s);
            k += 1;
        }
        let w0 = &self.w[k];
        let prev_komma = i > 0
            && matches!(
                abs[i - 1].bnd,
                Boundary::Comma
                    | Boundary::Dash
                    | Boundary::Bracket
                    | Boundary::Semicolon
                    | Boundary::Colon
            );
        let only_begleiter = |j: usize| {
            j == s
                && self.w[j]
                    .has_tag(|t| tags::any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "PRO:IND"]))
                && !clearly_finite(&self.w[j])
        };
        let fin_present = (s..e)
            .any(|j| self.fin_ok(j) && !(only_begleiter(j) && !(s + 1..e).any(|q| self.fin_ok(q))))
            || self.imp_ok(k)
            || (k + 1 < e && self.imp_partikel(k) && self.imp_ok(k + 1));
        let zu_inf = (k..e).any(|j| {
            self.w[j].lower() == "zu"
                && self
                    .w
                    .get(j + 1)
                    .is_some_and(|x| j + 1 < e && x.has_tag(tags::ver_inf))
        }) || (k..e).any(|j| self.w[j].has_tag(tags::ver_eiz));
        let verbletzt = self.ends_finit(k, e);
        // zu-Infinitiv: „zu“ vor Infinitiv bzw. EIZ-Form; kein weiteres Finitum außer dem Infinitiv selbst (Homograph).
        let zi = (k..e)
            .find(|&j| self.w[j].has_tag(tags::ver_eiz))
            .or_else(|| {
                (k..e)
                    .find(|&j| {
                        j + 1 < e
                            && self.w[j].lower() == "zu"
                            && self.w[j + 1].has_tag(tags::ver_inf)
                    })
                    .map(|j| j + 1)
            });
        let inf_without_fin = zi.is_some_and(|z| {
            !(k..e).any(|j| {
                j != z && self.fin_ok(j) && !nichtfinit_verb(&self.w[j]) && !self.inf_after_zu(j)
            }) && !(k..e).any(|j| clearly_finite(&self.w[j]))
        });
        let (art, einl) = if matches!(w0.lower().as_ref(), "um" | "ohne" | "statt" | "anstatt")
            && zu_inf
            && !(k..e).any(|j| clearly_finite(&self.w[j]))
        {
            (AbsKind::Inf, Some(k))
        } else if inf_without_fin && (prev_komma || i == 0 || koord.is_some()) {
            (AbsKind::Inf, None)
        } else if e - k >= 2
            && verbletzt
            && relativ_einleiter(w0)
            && !(matches!(
                w0.lower().as_ref(),
                "der" | "die" | "das" | "den" | "dem" | "des"
            ) && k + 1 < e
                && self.w[k + 1].first_upper()
                && self.w[k + 1].has_tag(|t| t.starts_with("SUB")))
            && (!matches!(
                w0.lower().as_ref(),
                "was" | "wo" | "wobei" | "womit" | "woran" | "worauf" | "wovon" | "wodurch"
            ) || (w0.lower() == "was"
                && i > 0
                && matches!(
                    self.w[abs[i - 1].e - 1].lower().as_ref(),
                    "alles"
                        | "nichts"
                        | "etwas"
                        | "vieles"
                        | "das"
                        | "manches"
                        | "einiges"
                        | "folgendes"
                )))
            && prev_komma
        {
            (AbsKind::Rel, Some(k))
        } else if e - k >= 3
            && verbletzt
            && !w0.first_upper()
            && gruppen::is_praep(w0)
            && relativ_einleiter(&self.w[k + 1])
            && prev_komma
        {
            (AbsKind::Rel, Some(k + 1))
        } else if e - k >= 2
            && verbletzt
            && unterordner(w0)
            && (w0.has_tag(|t| t.starts_with("KON:UNT"))
                || lists::has(lists::INTERROGATIVES, w0.lower().as_ref()))
        {
            (AbsKind::Sub, Some(k))
        } else if zu_inf && !fin_present && prev_komma {
            (AbsKind::Inf, None)
        } else if fin_present {
            (AbsKind::Main, None)
        } else {
            (AbsKind::Rest, None)
        };
        abs[i].art = art;
        abs[i].einl = einl;
        abs[i].koord = koord;
    }

    // ---------------------------------------------------------------- Schritt 2: Teilsätze
    fn teilsaetze_bilden(&self, abs: &[Abs]) -> Vec<Tb> {
        let mut tbs: Vec<Tb> = Vec::new();
        for (i, a) in abs.iter().enumerate() {
            let vor = if i > 0 {
                abs[i - 1].bnd
            } else {
                Boundary::None
            };
            let einschub = i > 0
                && matches!(
                    (vor, a.bnd),
                    (Boundary::Dash, Boundary::Dash) | (Boundary::Bracket, Boundary::Bracket)
                );
            let kind = match a.art {
                AbsKind::Sub => PartKind::Neben,
                AbsKind::Rel => PartKind::Relativ,
                AbsKind::Inf => PartKind::Infinitiv,
                _ => PartKind::Haupt,
            };
            tbs.push(Tb {
                kind: if einschub {
                    PartKind::Insertion
                } else if a.rede && (a.art == AbsKind::Main || a.art == AbsKind::Rest) {
                    PartKind::DirekteRede
                } else {
                    kind
                },
                art: a.art,
                ranges: vec![(a.s, a.e)],
                einl: a.einl,
                koord: a.koord,
                rede: a.rede,
                insertion: einschub,
                heur: if a.geteilt { 1 } else { 0 },
                tot: false,
                bnd_vor: vor,
                bnd: a.bnd,
                finit: None,
                stellung: Stellung::Keine,
                klammer: Klammer::default(),
                before: None,
                finit_certain: false,
                parents: None,
                eingebettet_in: None,
                rest_front: 0,
                rest_spans: Vec::new(),
            });
        }
        // Einschub: kurzer Hauptsatzabschnitt mit Rede- oder Kommentarverb („sagte sie“, „so sagte man“, „glaube ich“), der einen Wirtsatz unterbricht
        // (zwischen Kommas oder Strichen, auch ohne Einleiter), zwischen zwei Redeteilen desselben Satzes oder mit „so“ am Anfang.
        let n = tbs.len();
        for i in 0..n {
            let (s, e) = tbs[i].ranges[0];
            if tbs[i].art != AbsKind::Main || tbs[i].rede || e - s > 6 {
                continue;
            }
            let berichtet = (s..e).any(|j| {
                self.fin_ok(j)
                    && (lists::has(lists::REPORTING, self.w[j].lower().as_ref())
                        || self.w[j].an.iter().any(|a| {
                            matches!(
                                &*a.lemma,
                                "sagen"
                                    | "meinen"
                                    | "glauben"
                                    | "denken"
                                    | "flüstern"
                                    | "rufen"
                                    | "behaupten"
                                    | "erklären"
                                    | "erzählen"
                                    | "vermuten"
                                    | "hoffen"
                                    | "fürchten"
                                    | "finden"
                                    | "murmeln"
                                    | "seufzen"
                                    | "antworten"
                                    | "fragen"
                                    | "bemerken"
                                    | "schätzen"
                                    | "scheinen"
                            )
                        }))
            });
            if !berichtet {
                continue;
            }
            let komma_before = i > 0 && matches!(tbs[i].bnd_vor, Boundary::Comma | Boundary::Dash);
            let so_front = self.w[s].lower() == "so";
            let middle = komma_before
                && matches!(tbs[i].bnd, Boundary::Comma | Boundary::Dash)
                && i + 1 < n
                && (tbs[i - 1].art == AbsKind::Rest
                    || (tbs[i + 1].art == AbsKind::Rest && !tbs[i + 1].rede))
                && tbs[i + 1].einl.is_none();
            let between_rede = i + 1 < n
                && (i == 0 || tbs[i - 1].rede)
                && tbs[i + 1].rede
                && !self.w[tbs[i + 1].ranges[0].0].first_upper();
            if (komma_before && so_front) || middle || between_rede {
                tbs[i].kind = PartKind::Insertion;
                tbs[i].insertion = true;
            }
        }
        // Einbettung: P [Kind] Q → ein Teilsatz P+Q mit Kind im Feld.
        let kindlich = |t: &Tb| {
            matches!(
                t.kind,
                PartKind::Relativ | PartKind::Neben | PartKind::Insertion
            ) && matches!(t.bnd, Boundary::Comma | Boundary::Dash | Boundary::Bracket)
                && matches!(
                    t.bnd_vor,
                    Boundary::Comma | Boundary::Dash | Boundary::Bracket
                )
        };
        let mut i = 0;
        while i + 2 < n {
            if tbs[i].tot || !kindlich(&tbs[i + 1]) || tbs[i + 1].tot || false {
                i += 1;
                continue;
            }
            let p_kind = tbs[i].art;
            let q = i + 2;
            if tbs[q].tot {
                i += 1;
                continue;
            }
            let q_kind = tbs[q].art;
            let q_ohne_einl = tbs[q].einl.is_none()
                && !matches!(q_kind, AbsKind::Sub | AbsKind::Rel | AbsKind::Inf);
            let a = matches!(p_kind, AbsKind::Rest)
                && q_kind == AbsKind::Main
                && q_ohne_einl
                && !(tbs[i].rede && !tbs[q].rede);
            let b =
                p_kind == AbsKind::Main && q_kind == AbsKind::Rest && !tbs[q].rede && q_ohne_einl;
            if a || b {
                let (qr, qk) = (tbs[q].ranges.clone(), tbs[q].koord);
                let _ = qk;
                if tbs[i].ranges.len() + qr.len() <= MAX_BEREICHE {
                    tbs[i].ranges.extend(qr);
                    tbs[i].art = AbsKind::Main;
                    tbs[i].kind = if tbs[i].rede {
                        PartKind::DirekteRede
                    } else {
                        PartKind::Haupt
                    };
                    tbs[i].bnd = tbs[q].bnd;
                    tbs[q].tot = true;
                    tbs[i + 1].eingebettet_in = Some(i);
                    // Weitere Kinder desselben Elternteilsatzes: P [K] Q [K2] Q2 …
                    i += 2;
                    // der Elternteilsatz bleibt Anker: die Schleife prüft erneut ab dem Kind-Nachfolger.
                    if i + 2 < n && !tbs[i].tot {
                        // i zeigt auf das nächste Kind; der Elternanker ist i-2.
                        let anchor = i - 2;
                        let mut j = i;
                        while j + 1 < n
                            && !tbs[j].tot
                            && kindlich(&tbs[j])
                            && !tbs[j + 1].tot
                            && tbs[j + 1].einl.is_none()
                            && tbs[j + 1].art == AbsKind::Rest
                            && !tbs[j + 1].rede
                            && tbs[anchor].ranges.len() + tbs[j + 1].ranges.len() <= MAX_BEREICHE
                        {
                            let r = tbs[j + 1].ranges.clone();
                            tbs[anchor].ranges.extend(r);
                            tbs[anchor].bnd = tbs[j + 1].bnd;
                            tbs[j + 1].tot = true;
                            tbs[j].eingebettet_in = Some(anchor);
                            j += 2;
                        }
                        i = j;
                    }
                    continue;
                }
            }
            i += 1;
        }
        // Reste (ohne Finitum und Einleiter) hängen an den Vorgänger bzw. an den Nachfolger; Rede-Reste bleiben eigenständig.
        let mut k = 0;
        let mut open_front: Vec<usize> = Vec::new();
        while k < tbs.len() {
            if tbs[k].tot {
                k += 1;
                continue;
            }
            if tbs[k].art == AbsKind::Rest && !tbs[k].rede && !tbs[k].insertion {
                let vorgaenger = (0..k).rev().find(|&j| {
                    !tbs[j].tot && tbs[j].eingebettet_in.is_none() && tbs[j].art != AbsKind::Rest
                });
                if let Some(j) = vorgaenger {
                    let r = tbs[k].ranges.clone();
                    if tbs[j].ranges.len() + r.len() <= MAX_BEREICHE {
                        tbs[j].rest_spans.extend(r.clone());
                        tbs[j].ranges.extend(r);
                        tbs[j].heur |= 2;
                        tbs[k].tot = true;
                    }
                } else {
                    open_front.push(k);
                }
            }
            k += 1;
        }
        if !open_front.is_empty() {
            if let Some(n_idx) = (0..tbs.len())
                .find(|&j| !tbs[j].tot && !open_front.contains(&j) && tbs[j].art != AbsKind::Rest)
            {
                for &o in open_front.iter().rev() {
                    let mut r = tbs[o].ranges.clone();
                    r.extend(tbs[n_idx].ranges.clone());
                    if r.len() <= MAX_BEREICHE {
                        let eigene = tbs[o].ranges.clone();
                        tbs[n_idx].rest_spans.extend(eigene);
                        tbs[n_idx].ranges = r;
                        tbs[n_idx].heur |= 2;
                        tbs[n_idx].rest_front += 1;
                        tbs[o].tot = true;
                    }
                }
            }
        }
        tbs
    }

    // ---------------------------------------------------------------- Schritt 3: Finitum, Klammer
    fn eigene(tb: &Tb) -> Vec<usize> {
        tb.ranges.iter().flat_map(|&(s, e)| s..e).collect()
    }

    fn analysiere_stellung(&self, tb: &mut Tb) {
        let own = Self::eigene(tb);
        let (s, e) = tb.ranges[0];
        let start = tb.koord.map_or(s, |k| k + 1).max(s);
        match tb.art {
            AbsKind::Sub | AbsKind::Rel => {
                tb.stellung = Stellung::Letzt;
                let Some(v) = own.iter().rev().copied().find(|&i| verbish(&self.w[i])) else {
                    return;
                };
                if !self.fin_ok(v) {
                    return;
                }
                let mut run = vec![v];
                let mut j = v;
                while j > start {
                    let p = j - 1;
                    if own.contains(&p)
                        && (nichtfinit_verb(&self.w[p]) || self.w[p].lower() == "zu")
                        && Some(p) != tb.einl
                    {
                        run.push(p);
                        j = p;
                    } else {
                        break;
                    }
                }
                run.reverse();
                tb.finit = Some(v);
                tb.klammer = Klammer {
                    left: tb.einl.map(|x| x as u16),
                    right: run.into_iter().map(|x| x as u16).collect(),
                };
                tb.finit_certain = true;
            }
            AbsKind::Inf => {
                tb.stellung = Stellung::Letzt;
                let is_v = |i: usize| {
                    nichtfinit_verb(&self.w[i])
                        || self.w[i].has_tag(tags::ver_eiz)
                        || self.inf_after_zu(i)
                };
                if let Some(v) = own.iter().rev().copied().find(|&i| is_v(i)) {
                    let mut run = vec![v];
                    let mut j = v;
                    while j > start {
                        let p = j - 1;
                        if own.contains(&p)
                            && (is_v(p) || self.w[p].lower() == "zu")
                            && Some(p) != tb.einl
                        {
                            run.push(p);
                            j = p;
                        } else {
                            break;
                        }
                    }
                    run.reverse();
                    tb.klammer = Klammer {
                        left: tb.einl.map(|x| x as u16),
                        right: run.into_iter().map(|x| x as u16).collect(),
                    };
                }
            }
            AbsKind::Main => {
                // Verbzweit/Verberst: das erste Finitum der ersten Spanne, die eines enthält (das Vorfeld ist, was davor steht).
                type Found = (usize, Stellung, Option<(usize, usize)>, u8, bool);
                let mut found: Option<Found> = None;
                for (ri, &(rs, re)) in tb.ranges.iter().enumerate() {
                    let rstart = if ri == 0 { start } else { rs };
                    if rstart >= re {
                        continue;
                    }
                    let kand: Vec<usize> = (rstart..re)
                        .filter(|&i| {
                            self.fin_ok(i)
                                || (ri == 0
                                    && (i == rstart
                                        || (i == rstart + 1 && self.imp_partikel(rstart)))
                                    && self.imp_ok(i))
                        })
                        .collect();
                    // Ein Satzanfangswort mit Begleiter-/Pronomen-/Nomenlesart („Meine“, „Mein“) ist nur Finitum, wenn kein anderes bleibt.
                    let p0 = match kand.as_slice() {
                        [] => continue,
                        [a, b, ..]
                            if *a == rstart
                                && self.w[*a].has_tag(|t| {
                                    tags::any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "PRO:IND"])
                                })
                                && !clearly_finite(&self.w[*a])
                                && !self.imp_ok(*a) =>
                        {
                            *b
                        }
                        [a, ..]
                            if *a == rstart
                                && self.w[*a].has_tag(|t| {
                                    tags::any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "PRO:IND"])
                                })
                                && !clearly_finite(&self.w[*a])
                                && !self.imp_ok(*a)
                                && tb
                                    .ranges
                                    .iter()
                                    .skip(ri + 1)
                                    .any(|&(rs2, re2)| (rs2..re2).any(|i| self.fin_ok(i))) =>
                        {
                            continue
                        }
                        _ => {
                            // Kandidat, vor dem genau eine Vorfeldkonstituente steht (oder der am Anfang steht); ein Homograph am Anfang
                            // mit Nomen-, Adjektiv- oder Adverblesart („Wandern ist …“) gilt nur, wenn kein späterer Kandidat passt.
                            let homograph_anfang = |c: usize| {
                                c == rstart
                                    && !clearly_finite(&self.w[c])
                                    && !self.imp_ok(c)
                                    && self.w[c].has_tag(tags::clearly_cat)
                            };
                            kand.iter()
                                .copied()
                                .find(|&c| {
                                    (c == rstart && !homograph_anfang(c))
                                        || (c != rstart && self.vorfeld_simple(rstart, c))
                                })
                                .or_else(|| {
                                    kand.iter().copied().find(|&c| clearly_finite(&self.w[c]))
                                })
                                .unwrap_or(kand[0])
                        }
                    };
                    if p0 == rstart && ri == 0 {
                        let clear = clearly_finite(&self.w[p0]);
                        found = Some((p0, Stellung::Erst, None, if clear { 0 } else { 8 }, clear));
                    } else {
                        let von = if ri == 0 {
                            rstart
                        } else {
                            tb.ranges[0].0.max(start)
                        };
                        let ok =
                            self.vorfeld_simple(von, if ri == 0 { p0 } else { tb.ranges[0].1 });
                        found = Some((
                            p0,
                            Stellung::Zweit,
                            Some((von, p0)),
                            if ok { 0 } else { 4 },
                            ok || clearly_finite(&self.w[p0]),
                        ));
                    }
                    break;
                }
                let Some((f, st, vor, heur, sicher)) = found else {
                    return;
                };
                tb.finit = Some(f);
                tb.stellung = st;
                tb.before = vor;
                tb.heur |= heur;
                tb.finit_certain = sicher;
                // Rechte Klammer: letzter zusammenhängender Verbalkomplex nach dem Finitum (nur VER-Lesarten).
                let after: Vec<usize> = own.iter().copied().filter(|&i| i > f).collect();
                let kand: Vec<usize> = after
                    .iter()
                    .copied()
                    .filter(|&i| nichtfinit_verb(&self.w[i]))
                    .collect();
                let mut right: Vec<usize> = Vec::new();
                if let Some(&letzter) = kand.last() {
                    right.push(letzter);
                    let mut j = letzter;
                    while let Some(&p) = after.iter().rev().find(|&&x| x < j) {
                        let zu = self.w[p].lower() == "zu" && after.contains(&(j)) && j == p + 1;
                        if (nichtfinit_verb(&self.w[p]) && p + 1 == j) || zu {
                            right.push(p);
                            j = p;
                        } else {
                            break;
                        }
                    }
                }
                // Verbzusatz am Ende („kommt morgen an“).
                if let Some(&last) = after.last() {
                    let zus = !self.w[last].first_upper()
                        && (self.w[last].has_tag(|t| t.starts_with("ZUS"))
                            || PARTIKELN.contains(&self.w[last].lower().as_ref()));
                    if zus
                        && !right.contains(&last)
                        && (self.verbzusatz_valid(f, last)
                            || (PARTIKELN.contains(&self.w[last].lower().as_ref())
                                && !self.w[last].has_tag(|t| t.starts_with("ADJ"))
                                && !self.w[f].an.iter().any(|a| {
                                    a.tag.starts_with("VER:AUX") || a.tag.starts_with("VER:MOD")
                                })
                                && !after.is_empty()))
                    {
                        right.push(last);
                    }
                }
                right.sort_unstable();
                right.dedup();
                tb.klammer = Klammer {
                    left: Some(f as u16),
                    right: right.into_iter().map(|x| x as u16).collect(),
                };
            }
            AbsKind::Rest => {}
        }
        let _ = e;
    }

    /// [von, bis) ist genau eine Vorfeldkonstituente: ein Wort, eine NP/PP (mit angehängten Genitiv-/Präpositionalattributen) oder
    /// eine Kette solcher Gruppen mit „und“. Unsicher (false) bei allem anderen, z. B. Adverb + Gruppe.
    fn vorfeld_simple(&self, von: usize, to: usize) -> bool {
        if to <= von {
            return false;
        }
        if to - von == 1 {
            return true;
        }
        let mut i = von;
        while i < to {
            // „bis/ab“ vor einer weiteren Präposition („Bis zum Stichtag“) gehört zur selben Gruppe.
            let stack = matches!(self.w[i].lower().as_ref(), "bis" | "ab")
                && i + 2 < to
                && gruppen::is_praep(&self.w[i])
                && gruppen::is_praep(&self.w[i + 1]);
            let i0 = if stack { i + 1 } else { i };
            let e = if gruppen::is_praep(&self.w[i0]) && i0 + 1 < to {
                gruppen::np_umgrenzen(self.w, i0 + 1, to, &self.sicht.anfang).map(|x| x.0)
            } else {
                gruppen::np_umgrenzen(self.w, i, to, &self.sicht.anfang).map(|x| x.0)
            };
            let Some(e) = e else { return false };
            i = e;
            // „und“ zwischen Gruppen oder ein Attribut (Genitiv-NP, PP) setzt dieselbe Konstituente fort.
            if i < to
                && matches!(self.w[i].lower().as_ref(), "und" | "oder" | "sowie")
                && !self.w[i].declared
            {
                i += 1;
            }
        }
        true
    }

    /// Das Finitum und die Partikel ergeben ein trennbares Verb der Liste (anrufen, ankommen …).
    fn verbzusatz_valid(&self, f: usize, z: usize) -> bool {
        let zus = self.w[z].lower().into_owned();
        self.w[f]
            .an
            .iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .any(|a| rahmen::lemma_index(&format!("{}{}", zus, a.lemma)).is_some())
    }

    fn felder(&self, tb: &Tb, own: &[usize]) -> Felder {
        let (Some(&erst), Some(&letzt)) = (own.first(), own.last()) else {
            return Felder::default();
        };
        let b = |von: usize, bis: usize| {
            if von < bis {
                Some(Bereich {
                    from: von as u16,
                    to: bis as u16,
                })
            } else {
                None
            }
        };
        let Some(f) = tb.finit else {
            return Felder {
                medium: b(erst, letzt + 1),
                ..Felder::default()
            };
        };
        let start = tb.koord.map_or(erst, |k| k + 1).max(erst);
        let r0 = tb.klammer.right.first().map(|&x| x as usize);
        let r1 = tb.klammer.right.last().map(|&x| x as usize);
        match tb.stellung {
            Stellung::Zweit | Stellung::Erst => {
                let vor = tb.before.and_then(|(v, bis)| b(v, bis));
                let medium_from = f + 1;
                let (medium_to, nach) = match (r0, r1) {
                    (Some(a), Some(z)) => (a, b(z + 1, letzt + 1)),
                    _ => (letzt + 1, None),
                };
                Felder {
                    before: vor,
                    medium: b(medium_from, medium_to),
                    after: nach,
                }
            }
            Stellung::Letzt => {
                let l = tb.klammer.left.map_or(start, |x| x as usize + 1);
                let (mittel_bis, nach) = match (r0, r1) {
                    (Some(a), Some(z)) => (a, b(z + 1, letzt + 1)),
                    _ => (letzt + 1, None),
                };
                Felder {
                    before: None,
                    medium: b(l, mittel_bis),
                    after: nach,
                }
            }
            Stellung::Keine => Felder {
                medium: b(erst, letzt + 1),
                ..Felder::default()
            },
        }
    }

    // ---------------------------------------------------------------- Hauptablauf
    pub fn build(&mut self, satz: u32, terminal: u32) -> SatzKontext {
        let n = self.w.len();
        let woerter: Vec<WordPos> = self
            .w
            .iter()
            .map(|x| WordPos {
                start: x.start,
                end: x.end,
            })
            .collect();
        let abs = self.abschnitte();
        let mut tbs = self.teilsaetze_bilden(&abs);
        for tb in tbs.iter_mut().filter(|t| !t.tot) {
            self.analysiere_stellung(tb);
        }
        // Lebende Teilsätze, neu nummeriert.
        let live: Vec<usize> = (0..tbs.len()).filter(|&i| !tbs[i].tot).collect();
        if live.len() > MAX_TEILSAETZE {
            return SatzKontext::leer(satz, Abort::Structure);
        }
        let mut new_id: Vec<Option<usize>> = vec![None; tbs.len()];
        for (k, &i) in live.iter().enumerate() {
            new_id[i] = Some(k);
        }
        // Eltern.
        for (k, &i) in live.iter().enumerate() {
            if let Some(p) = tbs[i].eingebettet_in {
                tbs[i].parents = new_id[p].map(|x| (x, FieldName::Medium));
            }
            let _ = k;
        }
        for (k, &i) in live.iter().enumerate() {
            if tbs[i].parents.is_some() {
                continue;
            }
            let kindlich = matches!(
                tbs[i].kind,
                PartKind::Neben | PartKind::Relativ | PartKind::Infinitiv | PartKind::Insertion
            ) || (tbs[i].kind == PartKind::DirekteRede);
            if !kindlich {
                continue;
            }
            // Vorfeld des folgenden Verberst-Hauptsatzes.
            let wirt_davor = live[..k].iter().any(|&q| {
                tbs[q].finit.is_some()
                    && tbs[q].parents.is_none()
                    && matches!(tbs[q].kind, PartKind::Haupt | PartKind::DirekteRede)
            });
            if let (Some(&j), false) = (live.get(k + 1), wirt_davor) {
                let follows = &tbs[j];
                let begleit = matches!(follows.kind, PartKind::Haupt)
                    && follows.stellung == Stellung::Erst
                    && follows.parents.is_none()
                    && follows.einl.is_none();
                let front_ok = matches!(
                    tbs[i].kind,
                    PartKind::Neben | PartKind::Infinitiv | PartKind::DirekteRede
                ) && !(tbs[i].kind == PartKind::DirekteRede
                    && tbs[i].bnd == Boundary::Colon);
                if begleit && front_ok && tbs[j].before.is_none() {
                    tbs[i].parents = Some((k + 1, FieldName::Vor));
                    continue;
                }
            }
            // Sonst Nachfeld bzw. Mittelfeld des Vorgängers.
            if k > 0 {
                let mut p = k - 1;
                // Koordinierter Nebensatz hängt am gleichen Elternteilsatz wie sein Vorgänger.
                if tbs[i].koord.is_some() && tbs[live[p]].kind == tbs[i].kind {
                    if let Some((pp, _)) = tbs[live[p]].parents {
                        p = pp;
                    }
                }
                tbs[i].parents = Some((p, FieldName::Nach));
            }
        }
        // Verbzweit-Komplement („Er sagt, er sei krank“): Hauptsatz nach Komma hinter einem Verb mit Satzkomplement.
        for (k, &i) in live.iter().enumerate() {
            if k == 0
                || tbs[i].parents.is_some()
                || tbs[i].kind != PartKind::Haupt
                || tbs[i].rede
                || tbs[i].koord.is_some()
                || tbs[i].bnd_vor != Boundary::Comma
            {
                continue;
            }
            let pi = live[k - 1];
            let mutter = &tbs[pi];
            let verb_ok = mutter.kind == PartKind::Haupt
                && mutter.parents.is_none()
                && mutter.finit.is_some_and(|f| {
                    self.w[f].an.iter().any(|a| {
                        tags::finite(&a.tag).is_some()
                            && (lists::has(lists::COMPLEMENT_VERBS, &a.lemma)
                                || lists::has(lists::REPORTING, &a.lemma)
                                || matches!(
                                    &*a.lemma,
                                    "hoffen"
                                        | "antworten"
                                        | "behaupten"
                                        | "erklären"
                                        | "melden"
                                        | "rufen"
                                ))
                    })
                });
            let second = tbs[i].stellung == Stellung::Zweit && tbs[i].before.is_some();
            if verb_ok && second && tbs[i].finit.is_some() {
                tbs[i].parents = Some((k - 1, FieldName::Nach));
                tbs[i].heur |= 128;
            }
        }
        // Verberst-Hauptsatz mit Vorfeld-Kind: Verbzweit.
        for (k, &i) in live.iter().enumerate() {
            if let Some((p, FieldName::Vor)) = tbs[i].parents {
                let pi = live[p];
                if tbs[pi].stellung == Stellung::Erst && tbs[pi].before.is_none() {
                    let hull = (self.hull_start(&tbs[i]), tbs[pi].finit.unwrap_or(0));
                    tbs[pi].stellung = Stellung::Zweit;
                    tbs[pi].before = Some(hull);
                }
            }
            let _ = k;
        }
        // Felder und Feld des Kindes im Elternteilsatz.
        let mut teilsaetze: Vec<Teilsatz> = Vec::new();
        let mut felder_je: Vec<Felder> = Vec::new();
        for &i in &live {
            let own = Self::eigene(&tbs[i]);
            felder_je.push(self.felder(&tbs[i], &own));
        }
        for (k, &i) in live.iter().enumerate() {
            let tb = &tbs[i];
            let eltern = tb.parents.map(|(p, f0)| {
                let field = if f0 == FieldName::Vor {
                    FieldName::Vor
                } else {
                    self.feld_des_kindes(&tbs[live[p]], tb)
                };
                (p as u8, field)
            });
            let bereiche: Vec<Bereich> = tb
                .ranges
                .iter()
                .map(|&(s, e)| Bereich {
                    from: s as u16,
                    to: e as u16,
                })
                .collect();
            teilsaetze.push(Teilsatz {
                id: k as u8,
                kind: tb.kind,
                einleiter: tb.einl.map(|x| x as u16),
                finit: tb.finit.map(|x| x as u16),
                stellung: tb.stellung,
                klammer: tb.klammer.clone(),
                felder: felder_je[k],
                ranges: bereiche,
                parents: eltern,
                lesarten: Vec::new(),
                sicherheit: Certainty::Unknown,
                abort: None,
                truncated: false,
                rede: tb.rede,
                heuristic: tb.heur,
            });
        }
        // Kinder gehören zu dem Feld des Elternteilsatzes, in dem sie stehen: die Felder umfassen die Hülle der Kinder.
        let hullen: Vec<(u16, u16)> = (0..teilsaetze.len())
            .map(|i| Self::huelle(&teilsaetze, i, 0))
            .collect();
        for k in 0..teilsaetze.len() {
            if let Some((p, feld)) = teilsaetze[k].parents {
                let (von, bis) = hullen[k];
                let target = &mut teilsaetze[p as usize].felder;
                let slot = match feld {
                    FieldName::Vor => &mut target.before,
                    FieldName::Medium => &mut target.medium,
                    FieldName::Nach => &mut target.after,
                };
                *slot = Some(match *slot {
                    Some(b) => Bereich {
                        from: b.from.min(von),
                        to: b.to.max(bis),
                    },
                    None => Bereich { from: von, to: bis },
                });
            }
        }
        let mut gruppen: Vec<Gruppe> = Vec::new();
        let mut kongruenz: Vec<Kongruenz> = Vec::new();
        let mut rektion: Vec<Rektion> = Vec::new();
        let without_finit = !live
            .iter()
            .any(|&i| tbs[i].finit.is_some() || tbs[i].art == AbsKind::Inf);
        for (k, &i) in live.iter().enumerate() {
            self.fuelle(
                &tbs[i],
                k,
                without_finit,
                &mut teilsaetze,
                &mut gruppen,
                &mut kongruenz,
                &mut rektion,
            );
        }
        // Tiefe.
        let mut depth = 0u8;
        for t in &teilsaetze {
            let mut d = 0u8;
            let mut cur = t.parents;
            while let Some((p, _)) = cur {
                d += 1;
                if d > MAX_TIEFE + 2 {
                    break;
                }
                cur = teilsaetze[p as usize].parents;
            }
            depth = depth.max(d);
        }
        let mut grenzen = Boundaries {
            depth: depth.min(MAX_TIEFE),
            lesarten_max: teilsaetze
                .iter()
                .map(|t| t.lesarten.len() as u8)
                .max()
                .unwrap_or(0),
            abgeschnitten: teilsaetze.iter().any(|t| t.truncated),
            abort_satz: None,
        };
        if depth > MAX_TIEFE {
            grenzen.abgeschnitten = true;
            for t in teilsaetze.iter_mut() {
                if t.abort.is_none() && t.parents.is_some() {
                    // nur der Satz meldet die Tiefe; Teilsätze bleiben unverändert
                }
            }
        }
        if gruppen.len() > MAX_GRUPPEN {
            gruppen.truncate(MAX_GRUPPEN);
            grenzen.abgeschnitten = true;
        }
        let ty = self.satztyp(&teilsaetze, terminal);
        let marker = self.marker();
        let _ = n;
        SatzKontext {
            satz,
            ty,
            words: woerter,
            teilsaetze,
            gruppen,
            kongruenz,
            rektion,
            marker,
            boundaries: grenzen,
        }
    }

    /// Wortbereich eines Teilsatzes einschließlich aller Kinder (Hülle).
    fn huelle(ts: &[Teilsatz], i: usize, tiefe: u8) -> (u16, u16) {
        let mut von = ts[i].ranges.iter().map(|b| b.from).min().unwrap_or(0);
        let mut bis = ts[i].ranges.iter().map(|b| b.to).max().unwrap_or(0);
        if tiefe < 12 {
            for (j, c) in ts.iter().enumerate() {
                if c.parents.is_some_and(|(p, _)| p as usize == i) && j != i {
                    let (a, b) = Self::huelle(ts, j, tiefe + 1);
                    von = von.min(a);
                    bis = bis.max(b);
                }
            }
        }
        (von, bis)
    }

    fn hull_start(&self, tb: &Tb) -> usize {
        tb.ranges.first().map_or(0, |r| r.0)
    }

    fn feld_des_kindes(&self, eltern: &Tb, kind: &Tb) -> FieldName {
        let c = kind.ranges.first().map_or(0, |r| r.0);
        let own = Self::eigene(eltern);
        let letzt = own.last().copied().unwrap_or(0);
        let f = eltern.finit;
        let r0 = eltern.klammer.right.first().map(|&x| x as usize);
        let r1 = eltern.klammer.right.last().map(|&x| x as usize);
        match (eltern.stellung, f) {
            (Stellung::Zweit | Stellung::Erst, Some(f)) => {
                // Relativsatz und Einschub gehören zu dem Feld, in dem das Wort vor ihnen steht.
                let vorher = own.iter().copied().rfind(|&x| x < c);
                if matches!(kind.kind, PartKind::Relativ | PartKind::Insertion) {
                    if let Some(v) = vorher {
                        return if v < f {
                            FieldName::Vor
                        } else if r1.is_some_and(|z| v > z) {
                            FieldName::Nach
                        } else {
                            FieldName::Medium
                        };
                    }
                }
                if c < f {
                    FieldName::Vor
                } else if r1.is_some_and(|z| c > z) {
                    FieldName::Nach
                } else if r0.is_some_and(|a| c < a) || (r0.is_none() && c <= letzt) {
                    FieldName::Medium
                } else {
                    FieldName::Nach
                }
            }
            (Stellung::Letzt, _) => {
                if r1.is_some_and(|z| c > z) {
                    FieldName::Nach
                } else {
                    FieldName::Medium
                }
            }
            _ => FieldName::Nach,
        }
    }

    // ---------------------------------------------------------------- Gruppen, Lesarten, Sicherheit
    #[expect(
        clippy::too_many_arguments,
        reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
    )]
    fn fuelle(
        &mut self,
        tb: &Tb,
        k: usize,
        ohne_finit: bool,
        ts: &mut [Teilsatz],
        gruppen: &mut Vec<Gruppe>,
        kongruenz: &mut Vec<Kongruenz>,
        rektion: &mut Vec<Rektion>,
    ) {
        let own = Self::eigene(tb);
        let w = self.w;
        let mut forbidden = vec![false; w.len()];
        for &i in &tb.klammer.right {
            forbidden[i as usize] = true;
        }
        if let Some(l) = tb.klammer.left {
            forbidden[l as usize] = true;
        }
        if let Some(e) = tb.einl {
            forbidden[e] = true;
        }
        if let Some(c) = tb.koord {
            forbidden[c] = true;
        }
        if let Some(f) = tb.finit {
            forbidden[f] = true;
        }
        // Wörter fremder Teilsätze sind nie Teil von Gruppen dieses Teilsatzes.
        let mut eigen = vec![false; w.len()];
        for &i in &own {
            eigen[i] = true;
        }
        for i in 0..w.len() {
            if !eigen[i] {
                forbidden[i] = true;
            }
        }
        let g0 = gruppen.len();
        // Relativ-/Interrogativpronomen des Nebensatzes (mit Präposition) als Gruppe am Teilsatzanfang.
        if let (Some(e), true) = (tb.einl, matches!(tb.art, AbsKind::Rel | AbsKind::Sub)) {
            if let Some(gr) = gruppen::einleiter_group(w, e, tb.ranges[0].0, k as u8)
                .filter(|_| !matches!(w[e].lower().as_ref(), "dessen" | "deren" | "wessen"))
            {
                if let Some(p) = gr.praep {
                    forbidden[p as usize] = true;
                }
                gruppen.push(gr);
            }
        }
        // Fragewort im Vorfeld („Wer hat …“, „Was willst du …“): Pronomen als Gruppe (Subjekt oder Objekt), der Teilsatz gilt nicht als Certain.
        let mut question_vorfeld = false;
        if let (Some(f), Some((vs, ve))) = (tb.finit, tb.before) {
            let _ = f;
            if ve == vs + 1 && lists::has(lists::INTERROGATIVES, w[vs].lower().as_ref()) {
                question_vorfeld = true;
                if let Some(gr) = gruppen::einleiter_group(w, vs, vs, k as u8) {
                    forbidden[vs] = true;
                    gruppen.push(gr);
                }
            }
        }
        for &(s, e) in &tb.ranges {
            gruppen::gruppen_bilden(w, s, e, &forbidden, &self.sicht.anfang, k as u8, gruppen);
        }
        let g1 = gruppen.len();
        // Relativpronomen als Subjekt: Numerus und Person kommen vom Bezugsnomen (letzte Gruppe des Elternteilsatzes vor dem Relativsatz).
        if let (AbsKind::Rel, Some(e)) = (tb.art, tb.einl) {
            if let (Some((p, _)), Some(ri)) = (
                ts[k].parents,
                (g0..g1)
                    .find(|&i| gruppen[i].art == GroupsKind::Np && gruppen[i].head as usize == e),
            ) {
                let rel_from = gruppen[ri].von;
                // Nächste Gruppe vor dem Relativsatz; steht sie in einer Präpositionalgruppe („Brücken im Moor, die …“), kommt auch die davorstehende
                // Nominalgruppe als Bezug in Frage (Vereinigung der Numeri). Der Schnitt mit dem eigenen Numerus des Pronomens gilt nur, wenn er nicht leer ist.
                let nahe = (0..g0).rev().find(|&i| {
                    gruppen[i].teilsatz == p
                        && gruppen[i].bis <= rel_from
                        && gruppen[i].art != GroupsKind::Vp
                });
                if let Some(i0) = nahe {
                    let mut n = gruppen[i0].numerus;
                    if gruppen[i0].art == GroupsKind::Pp {
                        let von0 = gruppen[i0].von;
                        n = match (0..i0).rev().find(|&i| {
                            gruppen[i].teilsatz == p
                                && gruppen[i].art == GroupsKind::Np
                                && gruppen[i].bis <= von0
                        }) {
                            Some(i1) if n != 0 && gruppen[i1].numerus != 0 => {
                                n | gruppen[i1].numerus
                            }
                            _ => 0,
                        };
                    }
                    let cut = gruppen[ri].numerus & n;
                    if n != 0 && cut != 0 {
                        gruppen[ri].numerus = cut;
                    }
                }
            }
        }
        // Nicht erklärte Wörter: weder in einer Gruppe, Klammer, Einleiter noch ein Adverb, eine Partikel oder Negation.
        let unerklaert = own.iter().any(|&i| {
            let x = &w[i];
            let in_group = gruppen[g0..g1]
                .iter()
                .any(|g| (g.von as usize..g.bis as usize).contains(&i));
            let role = tb.klammer.right.contains(&(i as u16))
                || tb.klammer.left == Some(i as u16)
                || tb.finit == Some(i)
                || tb.einl == Some(i)
                || tb.koord == Some(i);
            !(in_group
                || role
                || (known_word(x)
                    && x.an.iter().all(|a| {
                        tags::any_prefix(&a.tag, &["ADV", "NEG", "KON", "ZUS", "PTK", "PRP"])
                    }))
                || (known_word(x) && x.an.iter().any(|a| a.tag.starts_with("ADJ:PRD"))))
        });
        // Fehlt das Finitum (Fragment, Rest), bleibt der Teilsatz ohne Lesart.
        let ts_k = &mut ts[k];
        let Some(f) = tb.finit else {
            if tb.art == AbsKind::Rest || tb.art == AbsKind::Inf {
                // Ein Satz ganz ohne Finitum (Überschrift, Anrede, Interjektion, Ellipse) ist ein Fragment: eine feststellbare Eigenschaft, kein Abbruch.
                ts_k.sicherheit = if tb.art == AbsKind::Inf || tb.rede || ohne_finit {
                    Certainty::Likely
                } else {
                    Certainty::Unknown
                };
                ts_k.heuristic |= 16;
                if tb.art == AbsKind::Rest && !tb.rede && !ohne_finit {
                    ts_k.abort = Some(Abort::Structure);
                }
            } else {
                ts_k.abort = Some(Abort::Structure);
            }
            if tb.art == AbsKind::Inf {
                // Infinitivteilsatz: Gruppen vorhanden, keine Valenzzuordnung.
            }
            return;
        };
        // Verbalkomplex: Vollverb, Passiv, Imperativ.
        let (lemmas, passiv, vinf_wort, praed_adj) = self.vollverb(tb, f, &own, g0, g1, gruppen);
        let imp_les = tb.stellung == Stellung::Erst
            && w[f].an.iter().any(|a| features(&a.tag).mood == Some("imp"));
        let imperativ_pure = imp_les && !w[f].any_finite();
        let imperativ = imp_les;
        let kopula = w[f].an.iter().any(|a| {
            tags::finite(&a.tag).is_some()
                && matches!(&*a.lemma, "sein" | "werden" | "bleiben" | "scheinen")
        });
        let kinder: Vec<KindInfo> = ts
            .iter()
            .filter(|c| c.parents.is_some_and(|(p, _)| p as usize == k))
            .filter_map(|c| {
                if c.kind == PartKind::DirekteRede {
                    return Some(KindInfo {
                        id: c.id,
                        slot: None,
                    });
                }
                let slot = match c.kind {
                    PartKind::Infinitiv => Some(Slot::ZuInf),
                    PartKind::Haupt if c.heuristic & 128 != 0 => Some(Slot::Dass),
                    PartKind::Neben => c.einleiter.and_then(|e| {
                        let t = w[e as usize].lower();
                        if matches!(t.as_ref(), "dass" | "daß") {
                            Some(Slot::Dass)
                        } else if t == "ob" {
                            Some(Slot::Ob)
                        } else if lists::has(lists::INTERROGATIVES, t.as_ref()) {
                            Some(Slot::W)
                        } else {
                            None
                        }
                    }),
                    _ => None,
                };
                slot.map(|slot| KindInfo {
                    id: c.id,
                    slot: Some(slot),
                })
            })
            .collect();
        // Certain-Voraussetzungen, die am Teilsatz hängen: kein Einschub (auch angehängte Reste), keine Rede oder Frage im Vorfeld.
        let insertion_or_rest = tb.heur & 2 != 0
            || tb.kind == PartKind::Insertion
            || ts.iter().any(|c| {
                c.kind == PartKind::Insertion && c.parents.is_some_and(|(p, _)| p as usize == k)
            });
        let rede_im_vorfeld = ts.iter().any(|c| {
            matches!(c.parents, Some((p, FieldName::Vor)) if p as usize == k)
                && matches!(c.kind, PartKind::DirekteRede | PartKind::Haupt)
        }) || question_vorfeld;
        let verb_lesarten = np::verb_numerus(&w[f]);
        let local: Vec<Gruppe> = gruppen[g0..g1].to_vec();
        // Apposition: NP in einer Rest-Spanne (zwischen Kommas), die unmittelbar auf eine NP einer anderen Spanne folgt und denselben Kasus zulässt.
        let span_from = |g: &Gruppe| {
            tb.ranges
                .iter()
                .position(|&(s, e)| (g.von as usize) >= s && (g.bis as usize) <= e)
        };
        let apposition: Vec<bool> = (0..local.len())
            .map(|i| {
                i > 0
                    && local[i].art == GroupsKind::Np
                    && local[i - 1].art == GroupsKind::Np
                    && span_from(&local[i])
                        .zip(span_from(&local[i - 1]))
                        .is_some_and(|(a, b)| a != b && tb.rest_spans.contains(&tb.ranges[a]))
                    && local[i].kasus & local[i - 1].kasus != 0
            })
            .collect();
        // Reflexivpronomen: „sich“ stets; „uns/euch/mich/dich/mir/dir“ können reflexiv sein (Reflexiv, Objekt oder Dativ bleiben offen).
        let reflexiv: Vec<bool> = local
            .iter()
            .map(|g| {
                g.art == GroupsKind::Np
                    && g.bis == g.von + 1
                    && !w[g.head as usize].declared
                    && matches!(
                        w[g.head as usize].lower().as_ref(),
                        "sich" | "uns" | "euch" | "mich" | "dich" | "mir" | "dir"
                    )
            })
            .collect();
        let temporal: Vec<bool> = local
            .iter()
            .map(|g| {
                g.art != GroupsKind::Vp && w.get(g.head as usize).is_some_and(gruppen::zeitnomen)
            })
            .collect();
        let input = Eingabe {
            w,
            gr: &local,
            global0: g0,
            finit: f,
            lemmas,
            passiv,
            imperativ,
            kinder,
            praed_adj,
            vinf_wort,
            verb_lesarten: verb_lesarten.clone(),
            finit_certain: tb.finit_certain,
            apposition,
            reflexiv,
            imperativ_pure,
            kopula,
            temporal,
            finit_clear: clearly_finite(&w[f]),
        };
        let ts_k = &mut ts[k];
        match zuordnung::lesarten_bilden(&input, &mut self.knoten) {
            Err(a) => {
                ts_k.abort = Some(a);
                ts_k.sicherheit = Certainty::Unknown;
            }
            Ok((mut lesarten, abgeschnitten)) => {
                ts_k.truncated = abgeschnitten;
                if abgeschnitten {
                    ts_k.abort = Some(Abort::Lesartenzahl);
                }
                if passiv {
                    ts_k.heuristic |= 64;
                }
                // Löser als Konfliktdetektor.
                let for_solver: Vec<usize> = own
                    .iter()
                    .copied()
                    .filter(|&i| Some(i) != tb.einl && Some(i) != tb.koord)
                    .collect();
                if for_solver.len() <= LOESER_MAX_WOERTER && tb.kind != PartKind::Relativ {
                    let kopie: Vec<Wd> = for_solver.iter().map(|&i| w[i].clone()).collect();
                    let wo = crate::rules::konsistenz_schicht::words_teilsatz(&kopie);
                    if let crate::konsistenz::Ergebnis::Unerfuellbar { .. } =
                        crate::konsistenz::check_teilsatz(
                            &wo,
                            &crate::rules::konsistenz_schicht::AttestedValenz,
                        )
                    {
                        ts_k.heuristic |= 32;
                    }
                }
                let groups_certain = gruppen[g0..g1]
                    .iter()
                    .all(|g| g.certainty == Certainty::Certain);
                let n = lesarten.len();
                for l in lesarten.iter_mut() {
                    let frame_open = l
                        .rahmen
                        .and_then(|(v, r)| rahmen::frame_from(v, r))
                        .is_some_and(|r| r.open);
                    // grund-Bit 4: Teilsatz nicht vollständig erklärt (unerklärtes Wort, Einschub/Rest, Rede im Vorfeld).
                    if unerklaert || insertion_or_rest || rede_im_vorfeld {
                        l.reason |= 4;
                    }
                    let hat_subj = l.roles.iter().any(|z| z.role == Role::Subjekt);
                    let open = l.roles.iter().any(|z| z.role == Role::Offen);
                    let wechsel_angabe = l.roles.iter().any(|z| {
                        z.role == Role::Angabe
                            && matches!(z.target, Target::Gruppe(gi) if gruppen.get(gi as usize).is_some_and(|g| g.art == GroupsKind::Pp && g.kasus & maske::AKK != 0 && g.praep.is_some_and(|p| matches!(praep_norm(&w[p as usize].lower()), "an" | "auf" | "hinter" | "in" | "neben" | "über" | "unter" | "vor" | "zwischen"))))
                    });
                    let _ = wechsel_angabe;
                    l.sicherheit = if n == 1
                        && l.konflikte == 0
                        && l.rahmen.is_some()
                        && !frame_open
                        && l.reason & (16 | 32 | 64) == 0
                        && ts_k.heuristic & (1 | 2 | 4 | 8 | 32 | 64 | 128) == 0
                        && groups_certain
                        && (hat_subj || imperativ)
                        && !open
                        && l.reason & 8 != 0
                        && !insertion_or_rest
                        && !rede_im_vorfeld
                        && !unerklaert
                    {
                        Certainty::Certain
                    } else if n == 1 {
                        Certainty::Likely
                    } else {
                        Certainty::Ambiguous
                    };
                }
                ts_k.sicherheit = if lesarten.is_empty() {
                    Certainty::Unknown
                } else if lesarten.len() == 1 {
                    lesarten[0].sicherheit
                } else {
                    Certainty::Ambiguous
                };
                if ts_k.heuristic & 32 != 0 && ts_k.sicherheit == Certainty::Certain {
                    ts_k.sicherheit = Certainty::Likely;
                }
                // Kongruenz und Rektion je Lesart.
                for (li, l) in lesarten.iter().enumerate() {
                    if let Some(z) = l.roles.iter().find(|z| z.role == Role::Subjekt) {
                        if let Target::Gruppe(gi) = z.target {
                            if let Some(g) = gruppen.get(gi as usize) {
                                let result = match (
                                    g.person != 0 && g.numerus != 0,
                                    verb_lesarten.is_empty(),
                                ) {
                                    (true, false) => {
                                        if verb_lesarten.iter().any(|&(p, pl)| {
                                            (1..=3).contains(&p)
                                                && g.person & (1 << (p - 1)) != 0
                                                && g.numerus
                                                    & if pl { maske::PL } else { maske::SG }
                                                    != 0
                                        }) {
                                            Passung::Fits
                                        } else {
                                            Passung::FitsNot
                                        }
                                    }
                                    _ => Passung::Offen,
                                };
                                kongruenz.push(Kongruenz {
                                    teilsatz: k as u8,
                                    lesart: li as u8,
                                    subjekt: gi,
                                    finit: f as u16,
                                    person: g.person,
                                    numerus: g.numerus,
                                    result,
                                    sicherheit: if g.certainty == Certainty::Certain
                                        && result != Passung::Offen
                                    {
                                        l.sicherheit
                                    } else {
                                        Certainty::Unknown
                                    },
                                });
                            }
                        }
                    }
                    if let Some(r) = l.rahmen {
                        for z in &l.roles {
                            if matches!(z.role, Role::Akk | Role::Dat | Role::Gen | Role::Praep) {
                                rektion.push(Rektion {
                                    teilsatz: k as u8,
                                    lesart: li as u8,
                                    kopf: f as u16,
                                    abhaengig: z.target,
                                    expected_kasus: z.expected,
                                    rahmen: r,
                                    sicherheit: l.sicherheit,
                                });
                            }
                        }
                    }
                }
                ts[k].lesarten = lesarten;
            }
        }
    }

    /// Vollverb-Lemmata, Passiv, Infinitiv für vinf, prädikatives Adjektiv.
    fn vollverb(
        &self,
        tb: &Tb,
        f: usize,
        own: &[usize],
        g0: usize,
        g1: usize,
        gruppen: &[Gruppe],
    ) -> (Vec<u16>, bool, Option<usize>, Option<usize>) {
        let w = self.w;
        let mut lemmas: Vec<u16> = Vec::new();
        let mut passiv = false;
        let mut vinf = None;
        let fin_lemmas: Vec<&str> = {
            let mut v: Vec<&str> = Vec::new();
            for a in w[f].an.iter().filter(|a| {
                tags::finite(&a.tag).is_some()
                    || (tb.stellung == Stellung::Erst && a.tag.starts_with("VER:IMP"))
            }) {
                if !v.contains(&&*a.lemma) {
                    v.push(&a.lemma);
                }
            }
            v
        };
        let hilfs = |l: &str| {
            matches!(
                l,
                "haben"
                    | "sein"
                    | "werden"
                    | "können"
                    | "müssen"
                    | "sollen"
                    | "wollen"
                    | "dürfen"
                    | "mögen"
            )
        };
        let rechts: Vec<usize> = tb
            .klammer
            .right
            .iter()
            .map(|&x| x as usize)
            .filter(|&x| x != f)
            .collect();
        let mut full_word = rechts
            .iter()
            .rev()
            .copied()
            .find(|&i| verbish(&w[i]) && w[i].lower() != "zu");
        // Futur II und Perfekt Infinitiv („wird abgelaufen haben“, „muss gegangen sein“): Vollverb ist das Partizip II vor dem Hilfsverb im Infinitiv.
        if let Some(v) = full_word {
            if w[v].an.iter().any(|a| {
                a.tag.starts_with("VER:INF")
                    && hilfs(&a.lemma)
                    && matches!(&*a.lemma, "haben" | "sein")
            }) {
                if let Some(pa2) = rechts
                    .iter()
                    .copied()
                    .filter(|&i| i < v)
                    .rev()
                    .find(|&i| w[i].an.iter().any(|a| a.tag.starts_with("VER:PA2")))
                {
                    full_word = Some(pa2);
                }
            }
        }
        let addition = rechts
            .iter()
            .rev()
            .copied()
            .find(|&i| !verbish(&w[i]) && w[i].lower() != "zu");
        let mut candidates: Vec<String> = Vec::new();
        if let (true, Some(v)) = (fin_lemmas.iter().any(|l| hilfs(l)), full_word) {
            for a in w[v]
                .an
                .iter()
                .filter(|a| a.tag.starts_with("VER:") && tags::nonfinite_verb(&a.tag))
            {
                if !candidates.iter().any(|x| x == &*a.lemma) {
                    candidates.push(a.lemma.to_string());
                }
            }
            passiv = fin_lemmas.contains(&"werden")
                && w[v].an.iter().any(|a| a.tag.starts_with("VER:PA2"));
        }
        if candidates.is_empty() {
            for l in &fin_lemmas {
                candidates.push((*l).to_string());
            }
            if let Some(v) = full_word {
                if w[v].an.iter().any(|a| a.tag.starts_with("VER:INF")) {
                    vinf = Some(v);
                }
            }
        }
        for c in &candidates {
            let mut idx = None;
            if let Some(z) = addition {
                idx = rahmen::lemma_index(&format!("{}{}", w[z].lower(), c));
            }
            if idx.is_none() {
                idx = rahmen::lemma_index(c);
            }
            if let Some(i) = idx {
                if !lemmas.contains(&i) {
                    lemmas.push(i);
                }
            }
        }
        lemmas.truncate(3);
        // Prädikatives Adjektiv: Wort mit ADJ:PRD im Teilsatz außerhalb von Gruppen und Klammer.
        let in_gruppe = |i: usize| {
            gruppen[g0..g1]
                .iter()
                .any(|g| (g.von as usize..g.bis as usize).contains(&i))
        };
        let praed = own.iter().copied().find(|&i| {
            i != f
                && !in_gruppe(i)
                && !tb.klammer.right.contains(&(i as u16))
                && known(&w[i])
                && w[i].an.iter().any(|a| a.tag.starts_with("ADJ:PRD"))
                && !w[i].an.iter().any(|a| a.tag.starts_with("ADV"))
        });
        (lemmas, passiv, vinf, praed)
    }

    fn satztyp(&self, ts: &[Teilsatz], terminal: u32) -> SatzType {
        let haupt = ts
            .iter()
            .find(|t| t.kind == PartKind::Haupt && t.parents.is_none() && !t.rede)
            .or_else(|| ts.iter().find(|t| t.finit.is_some()));
        let has_fin = ts.iter().any(|t| t.finit.is_some());
        let has_inf = ts.iter().any(|t| t.kind == PartKind::Infinitiv);
        if !has_fin && !has_inf {
            return SatzType::Fragment;
        }
        // Rede mit Begleitsatz: der Typ richtet sich nach dem zitierten Satz; ein reiner Imperativ in der Rede macht den Satz zum Imperativ.
        let rede_imp = ts.iter().any(|t| {
            t.kind == PartKind::DirekteRede
                && t.finit.is_some_and(|f| {
                    !self.w[f as usize].any_finite()
                        && self.w[f as usize]
                            .an
                            .iter()
                            .any(|a| features(&a.tag).mood == Some("imp"))
                })
        });
        if rede_imp {
            return SatzType::Imperativ;
        }
        let Some(h) = haupt else {
            return SatzType::Unbekannt;
        };
        // Reiner Imperativ: Imperativform ohne finite Lesart (auch hinter einem Vorfeld-Nebensatz: „Wenn du Zeit hast, ruf mich an“).
        let imp = h.finit.is_some_and(|f| {
            matches!(h.stellung, Stellung::Erst | Stellung::Zweit)
                && !self.w[f as usize].any_finite()
                && self.w[f as usize]
                    .an
                    .iter()
                    .any(|a| features(&a.tag).mood == Some("imp"))
        });
        match char::from_u32(terminal) {
            Some('?') => SatzType::Frage,
            Some('!') => {
                if imp {
                    SatzType::Imperativ
                } else {
                    SatzType::Ausruf
                }
            }
            _ => {
                if imp
                    && !h.finit.is_some_and(|f| {
                        self.w
                            .get(f as usize + 1)
                            .is_some_and(|x| tags::personal_subject_ci(x.text))
                    })
                {
                    SatzType::Imperativ
                } else {
                    SatzType::Aussage
                }
            }
        }
    }

    fn marker(&self) -> Marker {
        let mut m = Marker::default();
        for (i, x) in self.w.iter().enumerate() {
            if x.declared || x.number {
                continue;
            }
            let l = x.lower();
            if tags::negation(l.as_ref()) || x.has_tag(|t| t.starts_with("NEG")) {
                m.negation.push(i as u16);
            }
            let fin: Vec<_> =
                x.an.iter()
                    .filter(|a| tags::finite(&a.tag).is_some())
                    .collect();
            if !fin.is_empty()
                && fin.iter().all(|a| {
                    matches!(
                        tags::finite(&a.tag).map(|f| f.tense),
                        Some("KJ1") | Some("KJ2")
                    )
                })
            {
                m.konjunktiv.push(i as u16);
            }
            if koordinator(x) {
                m.koordination.push(i as u16);
            }
            if matches!(l.as_ref(), "wenn" | "falls" | "sofern")
                || (l == "als"
                    && self
                        .w
                        .get(i + 1)
                        .is_some_and(|y| matches!(y.lower().as_ref(), "ob" | "wenn")))
            {
                m.hypothese.push(i as u16);
            }
        }
        m
    }
}
