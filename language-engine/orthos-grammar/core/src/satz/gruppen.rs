// W7.5 Phase 1a: Gruppen (NP, PP) eines Teilsatzes aus der Wortsicht. Wiederverwendet np::lesarten (Kasus, Numerus, Genus als
// Schnittmenge der Lesarten) und die Tagprädikate aus np.rs. Eigenes Umgrenzen der Phrasen, weil np_bei nur Phrasen mit
// Begleiter kennt; hier sind auch Eigennamen und Plural- oder Stoffnomen ohne Begleiter Gruppen. Komplexität O(k · a) je Gruppe.
use super::typen::{maske, GroupsKind, Gruppe};
use crate::contract::Certainty;
use crate::lexical::features;
use crate::rules::families::kasus::np::{self, Np};
use crate::rules::tags;
use crate::rules::words::Wd;

/// Das Wort trägt Analysen und ist nicht deklariert, abgeschnitten oder elidiert.
pub fn known(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.an.is_empty()
}

fn nomen_head(w: &Wd) -> bool {
    known(w) && w.an.iter().any(|a| np::is_nomen(&a.tag))
}

/// Unbekanntes oder deklariertes großgeschriebenes Wort mitten im Satz (Name, Kompositum): Kopf ohne Merkmale.
fn unbekannter_kopf(w: &Wd, anfang: bool) -> bool {
    w.first_upper() && !w.number && !anfang && (w.declared || w.an.is_empty())
}

/// Präposition (nicht nur Verbzusatz).
pub fn is_praep(w: &Wd) -> bool {
    known(w) && w.an.iter().any(|a| a.tag.starts_with("PRP"))
}

/// Maske der von der Präposition regierten Kasus (Vereinigung ihrer Lesarten; 0 = unbekannt).
pub fn praep_kasus(w: &Wd) -> u8 {
    let mut m = 0u8;
    for a in w.an.iter().filter(|a| a.tag.starts_with("PRP")) {
        if let Some(cs) = features(&a.tag).governed_cases {
            for c in cs {
                m |= kasus_bit(c);
            }
        }
    }
    m
}

pub fn kasus_bit(c: &str) -> u8 {
    match c {
        "nom" => maske::NOM,
        "gen" => maske::GEN,
        "dat" => maske::DAT,
        "acc" => maske::AKK,
        _ => 0,
    }
}

/// Personenmaske eines Personalpronomens aus der Form (Bit 0 = 1., Bit 1 = 2., Bit 2 = 3. Person). Die Tags der Lexik tragen die
/// Person nur teilweise (Höflichkeitsform „Sie“ als 2. Person, kleingeschriebenes „sie“ führt diese Lesart mit); maßgeblich ist die Form.
fn person_pron(w: &Wd, anfang: bool) -> u8 {
    match w.text {
        "ich" | "Ich" | "mich" | "mir" | "wir" | "Wir" | "uns" => 1,
        "du" | "Du" | "dich" | "dir" | "euch" | "ihr" | "Ihr" => 2,
        // Höflichkeitsform: „Sie“ und „Ihnen“ verlangen die Verbform der 3. Person (Plural).
        "Sie" | "Ihnen" => {
            let _ = anfang;
            4
        }
        _ => 4,
    }
}

/// Umgrenzung einer Nominalphrase ab `i` innerhalb [i, ende): (Ende exklusiv, Kopf, Pronomen). Begleiter, attributive
/// Adjektive, Kopfnomen; sonst Eigenname/Nomen allein (großgeschrieben) oder Pronomen.
pub fn np_umgrenzen(
    ws: &[Wd],
    i: usize,
    ende: usize,
    anfang: &[bool],
) -> Option<(usize, usize, bool)> {
    let w0 = ws.get(i)?;
    let an = |k: usize| anfang.get(k).copied().unwrap_or(false);
    let mod_word = |w: &Wd| known(w) && w.an.iter().any(|a| np::is_adj(&a.tag)) && !w.first_upper();
    // Begleiter oder Adjektive, dann Kopf.
    let zahl = |w: &Wd| w.number || w.an.iter().any(|a| a.tag.starts_with("ZAL"));
    let start_det =
        (known(w0) && w0.an.iter().any(|a| np::is_det(&a.tag))) || (zahl(w0) && i + 1 < ende);
    let start_adj = mod_word(w0);
    if start_det || start_adj {
        let mut j = i + 1;
        while j < ende && mod_word(&ws[j]) && !(nomen_head(&ws[j]) && ws[j].first_upper()) {
            j += 1;
        }
        if j < ende
            && (nomen_head(&ws[j]) || unbekannter_kopf(&ws[j], an(j)))
            && (start_det || ws[j].first_upper())
        {
            // Maßangabe ohne Präposition („zwei Millionen Menschen“, „ein Glas Wasser“): das folgende Nomen gehört zur Gruppe.
            if mass_nomen(ws[j].text)
                && j + 1 < ende
                && nomen_head(&ws[j + 1])
                && ws[j + 1].first_upper()
                && !an(j + 1)
            {
                return Some((j + 2, j + 1, false));
            }
            return Some((j + 1, j, false));
        }
        // Begleiter allein als Pronomen („das“, „dies“, „einige“) ohne folgenden Kopf.
        if start_det
            && w0.an.iter().any(|a| np::is_pron(&a.tag))
            && !(i + 1 < ende && (mod_word(&ws[i + 1]) || nomen_head(&ws[i + 1])))
        {
            return Some((i + 1, i, true));
        }
        if !start_det {
            return None;
        }
    }
    if known(w0) && w0.an.iter().any(|a| np::is_pron(&a.tag)) {
        return Some((i + 1, i, true));
    }
    if (nomen_head(w0)
        && w0.first_upper()
        && !(an(i)
            && !w0
                .an
                .iter()
                .any(|a| a.tag.starts_with("SUB") || a.tag.starts_with("EIG"))))
        || unbekannter_kopf(w0, an(i))
    {
        // Großgeschriebener Nomenkopf; am Satzanfang nur, wenn die Nomenlesart vorliegt.
        return Some((i + 1, i, false));
    }
    None
}

/// Merkmale einer NP über np::lesarten (Kasus-, Numerus-, Genusmasken); leer bei fehlenden oder unbekannten Lesarten.
pub fn np_features(ws: &[Wd], from: usize, to: usize, pron: bool) -> (u8, u8, u8) {
    // Zahlwörter tragen keine Kasusmerkmale: die Merkmale kommen aus dem Rest der Phrase.
    let zahl = ws
        .get(from)
        .is_some_and(|w| w.number || w.an.iter().any(|a| a.tag.starts_with("ZAL")));
    let von = if zahl && from + 1 < to {
        from + 1
    } else {
        from
    };
    let l = np::lesarten(
        ws,
        &Np {
            start: von,
            end: to,
            pron,
        },
    );
    let (mut k, mut n, mut g, mut nn) = (0u8, 0u8, 0u8, 0u8);
    for x in &l {
        if x.kasus == np::Kasus::Nom {
            nn |= if x.plural { maske::PL } else { maske::SG };
        }
        k |= match x.kasus {
            np::Kasus::Nom => maske::NOM,
            np::Kasus::Gen => maske::GEN,
            np::Kasus::Dat => maske::DAT,
            np::Kasus::Akk => maske::AKK,
        };
        n |= if x.plural { maske::PL } else { maske::SG };
        g |= match x.genus {
            Some(np::Genus::Masc) => maske::MAS,
            Some(np::Genus::Fem) => maske::FEM,
            Some(np::Genus::Neut) => maske::NEU,
            None => maske::MAS | maske::FEM | maske::NEU,
        };
    }
    // Hat die Gruppe Nominativlesarten, bestimmt deren Numerus die Kongruenz mit dem Verb.
    if nn != 0 {
        n = nn;
    }
    (k, n, g)
}

/// Baut die Gruppen (NP, PP) des Wortbereichs [von, bis); `verboten` markiert Wörter außerhalb von Gruppen (Klammer, Einleiter).
pub fn gruppen_bilden(
    ws: &[Wd],
    von: usize,
    bis: usize,
    forbidden: &[bool],
    anfang: &[bool],
    teilsatz: u8,
    out: &mut Vec<Gruppe>,
) {
    let mut i = von;
    while i < bis {
        if forbidden.get(i).copied().unwrap_or(false) {
            i += 1;
            continue;
        }
        // Präpositionalphrase; „bis/ab“ vor einer weiteren Präposition („bis zum Morgen“) bildet mit dieser eine Gruppe, äußere Präposition bis/ab.
        let stack = is_praep(&ws[i])
            && matches!(ws[i].lower().as_ref(), "bis" | "ab")
            && i + 2 < bis
            && is_praep(&ws[i + 1])
            && !forbidden.get(i + 1).copied().unwrap_or(false);
        let pi = if stack { i + 1 } else { i };
        if is_praep(&ws[pi]) && pi + 1 < bis && !forbidden.get(pi + 1).copied().unwrap_or(false) {
            if let Some((e, head, pron)) = np_umgrenzen(ws, pi + 1, bis, anfang) {
                if (pi + 1..e).all(|k| !forbidden.get(k).copied().unwrap_or(false)) {
                    let (mut k, n, g) = np_features(ws, pi + 1, e, pron);
                    let pk = praep_kasus(&ws[pi]);
                    let cut = k & pk;
                    // Verschmelzungen („im“, „zum“) tragen den Kasus in der Präposition; ohne Schnitt gilt die Präpositionsrektion.
                    k = if k == 0 {
                        pk
                    } else if cut != 0 {
                        cut
                    } else {
                        k
                    };
                    let alle_known = (i..e).all(|x| known(&ws[x]));
                    out.push(Gruppe {
                        art: GroupsKind::Pp,
                        teilsatz,
                        von: i as u16,
                        bis: e as u16,
                        head: head as u16,
                        praep: Some(i as u16),
                        kasus: k,
                        numerus: n,
                        genus: g,
                        person: if pron {
                            person_pron(&ws[head], anfang.get(head).copied().unwrap_or(false))
                        } else {
                            4
                        },
                        koordiniert: false,
                        certainty: if alle_known {
                            Certainty::Certain
                        } else {
                            Certainty::Unknown
                        },
                    });
                    i = e;
                    continue;
                }
            }
        }
        if let Some((e, kopf, pron)) = np_umgrenzen(ws, i, bis, anfang) {
            if (i..e).all(|k| !forbidden.get(k).copied().unwrap_or(false)) {
                let unknown = ws[kopf].declared || ws[kopf].an.is_empty();
                let (k, n, g) = if unknown {
                    (0, 0, 0)
                } else {
                    np_features(ws, i, e, pron)
                };
                let alle_bekannt = (i..e).all(|x| known(&ws[x]));
                let merkmal_los = k == 0 && !unknown;
                // Höflichkeitsform „Sie“ mitten im Satz: Verb im Plural; am Satzanfang auch „sie“ (Singular).
                let (n, g) = if pron && ws[kopf].text == "Sie" {
                    (
                        if anfang.get(kopf).copied().unwrap_or(false) {
                            maske::SG | maske::PL
                        } else {
                            maske::PL
                        },
                        g,
                    )
                } else {
                    (n, g)
                };
                // Mengenausdruck mit „von“ oder Genitiv/Plural danach („eine Reihe von …“): Singular und Plural des Verbs gelten (Duden).
                let n = if !pron && menge_ausdruck(ws, kopf, e) {
                    maske::SG | maske::PL
                } else {
                    n
                };
                out.push(Gruppe {
                    art: GroupsKind::Np,
                    teilsatz,
                    von: i as u16,
                    bis: e as u16,
                    head: kopf as u16,
                    praep: None,
                    kasus: k,
                    numerus: n,
                    genus: g,
                    person: if pron {
                        person_pron(&ws[kopf], anfang.get(kopf).copied().unwrap_or(false))
                    } else {
                        4
                    },
                    koordiniert: false,
                    certainty: if alle_bekannt && !merkmal_los {
                        Certainty::Certain
                    } else if alle_bekannt {
                        Certainty::Likely
                    } else {
                        Certainty::Unknown
                    },
                });
                i = e;
                continue;
            }
        }
        i += 1;
    }
    koordination(ws, out, teilsatz);
}

/// „NP und NP“ (benachbart, ohne Satzzeichen dazwischen) wird zu einer koordinierten Gruppe; „und/sowie“: Plural, „oder“:
/// Numerus offen. Die Person ist die niedrigste beteiligte (1 vor 2 vor 3).
fn koordination(ws: &[Wd], gr: &mut Vec<Gruppe>, teilsatz: u8) {
    let mut k = 0;
    while k + 1 < gr.len() {
        let (a, b) = (&gr[k], &gr[k + 1]);
        let verbindet = a.teilsatz == teilsatz
            && b.teilsatz == teilsatz
            && a.art == GroupsKind::Np
            && b.art == GroupsKind::Np
            && b.von == a.bis + 1
            && ws.get(a.bis as usize).is_some_and(|w| {
                !w.declared && matches!(w.lower().as_ref(), "und" | "sowie" | "oder")
            });
        if !verbindet {
            k += 1;
            continue;
        }
        let or = ws[a.bis as usize].lower() == "oder";
        let kasus = if a.kasus & b.kasus != 0 {
            a.kasus & b.kasus
        } else {
            a.kasus | b.kasus
        };
        let person = if (a.person | b.person) & 1 != 0 {
            1
        } else if (a.person | b.person) & 2 != 0 {
            2
        } else {
            4
        };
        let sicher = if a.certainty == Certainty::Certain && b.certainty == Certainty::Certain {
            Certainty::Likely
        } else {
            Certainty::Unknown
        };
        let new = Gruppe {
            art: GroupsKind::Np,
            teilsatz,
            von: a.von,
            bis: b.bis,
            head: b.head,
            praep: None,
            kasus,
            numerus: if or { maske::SG | maske::PL } else { maske::PL },
            genus: a.genus | b.genus,
            person,
            koordiniert: true,
            certainty: sicher,
        };
        gr[k] = new;
        gr.remove(k + 1);
    }
}

/// Zeitangabe im Akkusativ oder Genitiv („jeden Tag“, „letzte Woche“, „am Abend“ nicht): Kopf ist ein Zeitnomen.
/// Maß- und Mengennomen, denen ein Nomen ohne Präposition folgen kann („zwei Millionen Menschen“, „ein Dutzend Eier“, „eine Tasse Tee“).
pub fn mass_nomen(t: &str) -> bool {
    matches!(
        t,
        "Million"
            | "Millionen"
            | "Milliarde"
            | "Milliarden"
            | "Billion"
            | "Billionen"
            | "Dutzend"
            | "Paar"
            | "Glas"
            | "Gläser"
            | "Tasse"
            | "Tassen"
            | "Becher"
            | "Flasche"
            | "Flaschen"
            | "Liter"
            | "Kilo"
            | "Gramm"
            | "Meter"
            | "Stück"
            | "Schluck"
            | "Prise"
            | "Tropfen"
            | "Löffel"
            | "Eimer"
            | "Sack"
            | "Säcke"
            | "Kiste"
            | "Kisten"
            | "Korb"
            | "Körbe"
            | "Haufen"
            | "Berg"
            | "Scheibe"
            | "Scheiben"
            | "Teller"
            | "Packung"
            | "Packungen"
    )
}

/// Mengenausdruck als Kopf einer Subjektgruppe, gefolgt von „von“, einem Genitiv oder einem Plural („eine Reihe von Studien“, „ein Drittel der Befragten“).
pub fn menge_ausdruck(ws: &[Wd], kopf: usize, ende: usize) -> bool {
    // Maßangabe direkt vor dem Kopf („zwei Millionen Menschen“, „ein Glas Wasser“): Numerus des Verbs nicht festgelegt.
    if kopf > 0 && mass_nomen(ws[kopf - 1].text) && ws[kopf].first_upper() {
        return true;
    }
    const MENGE: [&str; 21] = [
        "Reihe",
        "Menge",
        "Zahl",
        "Teil",
        "Hälfte",
        "Drittel",
        "Viertel",
        "Paar",
        "Gruppe",
        "Familie",
        "Mehrheit",
        "Rest",
        "Anzahl",
        "Unmenge",
        "Vielzahl",
        "Fülle",
        "Masse",
        "Haufen",
        "Dutzend",
        "Million",
        "Millionen",
    ];
    if !MENGE.contains(&ws[kopf].text) {
        return false;
    }
    ws.get(ende).is_some_and(|n| {
        n.lower() == "von"
            || n.has_tag(|t| t.starts_with("ART:GEN"))
            || (n.first_upper() && n.has_tag(|t| t.starts_with("SUB:") && t.contains(":PLU")))
    })
}

/// Zeitnomen (Kopf einer Zeitangabe).
pub fn zeitnomen(w: &Wd) -> bool {
    tags::time_measure(w.text)
        || matches!(
            w.text,
            "Morgen"
                | "Vormittag"
                | "Mittag"
                | "Nachmittag"
                | "Abend"
                | "Nacht"
                | "Montag"
                | "Dienstag"
                | "Mittwoch"
                | "Donnerstag"
                | "Freitag"
                | "Samstag"
                | "Sonntag"
                | "Frühling"
                | "Sommer"
                | "Herbst"
                | "Winter"
                | "Mal"
                | "Zeit"
                | "Uhr"
                | "Wochenende"
                | "Weihnachten"
                | "Ostern"
                | "Pfingsten"
                | "Januar"
                | "Februar"
                | "März"
                | "April"
                | "Mai"
                | "Juni"
                | "Juli"
                | "August"
                | "September"
                | "Oktober"
                | "November"
                | "Dezember"
                | "Mitternacht"
                | "Dämmerung"
                | "Sonnenuntergang"
                | "Sonnenaufgang"
        )
}

/// Relativ- oder Interrogativpronomen am Anfang eines Nebensatzes („der“, „wer“, „dem“ …) als eigene Gruppe: NP, bei vorangehender
/// Präposition („mit dem“) eine PP. Konjunktionen („dass“, „ob“) und Adverbien („wo“, „wann“) haben keine Pronomenlesart: keine Gruppe.
pub fn einleiter_group(ws: &[Wd], e: usize, von: usize, teilsatz: u8) -> Option<Gruppe> {
    let x = ws.get(e)?;
    if x.declared || x.truncated {
        return None;
    }
    let (mut k, mut n, mut g) = (0u8, 0u8, 0u8);
    let mut found = false;
    for a in
        x.an.iter()
            .filter(|a| a.tag.starts_with("PRO") || a.tag.starts_with("ART:"))
    {
        if a.tag.starts_with("PRO:POS") && !a.tag.contains("SUB") {
            continue;
        }
        found = true;
        let f = features(&a.tag);
        k |= f.case.map_or(0, kasus_bit);
        n |= match f.number {
            Some("sing") => maske::SG,
            Some("plur") => maske::PL,
            _ => maske::SG | maske::PL,
        };
        g |= match f.gender {
            Some("masc") => maske::MAS,
            Some("fem") => maske::FEM,
            Some("neut") => maske::NEU,
            _ => maske::MAS | maske::FEM | maske::NEU,
        };
    }
    if !found {
        return None;
    }
    let praep = (e > von && is_praep(&ws[e - 1])).then(|| e - 1);
    if let Some(p) = praep {
        let pk = praep_kasus(&ws[p]);
        let s = k & pk;
        k = if s != 0 {
            s
        } else if k == 0 {
            pk
        } else {
            k
        };
    }
    Some(Gruppe {
        art: if praep.is_some() {
            GroupsKind::Pp
        } else {
            GroupsKind::Np
        },
        teilsatz,
        von: praep.unwrap_or(e) as u16,
        bis: (e + 1) as u16,
        head: e as u16,
        praep: praep.map(|p| p as u16),
        kasus: k,
        numerus: n,
        genus: g,
        person: 4,
        koordiniert: false,
        certainty: Certainty::Likely,
    })
}
