// W7-GrammatikEngine: Regel OG-DE-KASUS-0001 (Akkusativobjekt statt Dativ nach einem reinen Dativverb), vorbehaltlich C0.
// Auslöser: eindeutig finites Verb aus der Dativliste (listen::DATIV_VERBEN). Drei Satzbaufälle, je Verb höchstens ein Befund:
//  (A) klassisch: Subjekt vor dem Verb, danach nur Adverbien (eine Zeitangabe ist erlaubt), dann die Objektphrase;
//  (B) Inversion: Subjekt direkt nach dem Verb (z. B. „Heute helfe ich …“), danach die Objektphrase;
//  (C) Vorfeldobjekt: Objektphrase direkt vor dem Verb, danach das Subjekt (z. B. „Den Mann helfe ich nicht.“).
//      Kann die Vorfeldphrase selbst Subjekt sein (Nominativlesart), braucht es ein eindeutiges Subjekt im Teilsatz,
//      das in Person und Zahl zum Verb passt (z. B. „Die Vase gehört ihr.“ hat keinen Befund). Zeitangaben sind keine
//      Objekte (Fälle B und C); ein zweites Dativobjekt nach dem Verb (Doppelobjekt) scheidet im Fall C aus (heuristisch).
// Die Kasuslesarten der Phrase müssen nach Ausschluss der Nominativlesart (bei Subjekt im Teilsatz) genau {Akkusativ} sein.
// Ausschlüsse: Präpositionalphrase zwischen Verb und Phrase (die Phrase folgt dem Verb direkt), weiteres Verbwort nach der
// Phrase im Teilsatz, Redewendungen mit Indefinitpronomen, Mehrdeutigkeit, Zeitangaben als Objekt, Teilsatz mit „es“,
// direkte Rede (vorgelagert im Teilsatzaufbau). Ersatz: Dativform der Phrase per Synthese (höchstens vier Werte).
// M3-D10: Fall A überspringt zusätzlich eine Zeit-Präpositionalphrase („am Sonntag“, heuristisch, np::zeitpp_ende).
// Konfidenz (Tausendstel): 900 Phrase mit Determinativ ohne Nominativlesart und verlässlichem Genus (Topfen-Regel); 880 Pronomen, durch Subjekt
// ausgeschlossene Nominativlesart oder Inversions- und Vorfeldfall (B, C; heuristische Satzbaufälle).
// Version 5: a comparison phrase („Er antwortete wie eine Maschine.“) is not the object slot. It is silent when its case
// fits a possible antecedent (vergleich.rs); otherwise the cases below report it as before.
// Komplexität je Teilsatz: O(V * (Fenster 6 + Phrase + Lesarten)) mit V Verbkandidaten im Teilsatz.
use super::listen;
use super::np;
use crate::contract::{EditSafety, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Erster Index hinter den Adverbien ab `j` (Adverbien und Negation werden übersprungen).
fn hinter_adverbien(ws: &[Wd], mut j: usize) -> usize {
    while ws.get(j).is_some_and(super::is_adverb) {
        j += 1;
    }
    j
}

/// Eine Nominalphrase ab `j` ist ein Nominativsubjekt mit einer zum Verb passenden Zahl. Gibt das Ende der Phrase zurück.
fn subjekt_ab(ws: &[Wd], j: usize, numerus: &[(u8, bool)]) -> Option<usize> {
    let s = np::np_at(ws, j)?;
    // Heuristisch: Redewendungen („nichts“, „alles“) sind kein Subjekt der Inversion.
    if np::idiom(ws, &s) {
        return None;
    }
    let ls = np::lesarten(ws, &s);
    let fits = ls
        .iter()
        .any(|l| l.kasus == np::Kasus::Nom && numerus.iter().any(|(_, pl)| *pl == l.plural));
    if fits {
        Some(s.end)
    } else {
        None
    }
}

/// Die Phrase hat nur die Kasuslesart Akkusativ (nach Ausschluss der Nominativlesart bei Subjekt im Teilsatz).
/// Gibt die Lesarten zurück und ob eine Nominativlesart entfernt wurde (Konfidenz sinkt).
fn only_akkusativ(ws: &[Wd], obj: &np::Np) -> Option<(Vec<np::Lesart>, bool)> {
    let ls = np::lesarten(ws, obj);
    let nom = np::nom_blockiert(ws, obj);
    let (set, removed) = np::kasus_set(&ls, nom);
    if set.len() == 1 && set.first() == Some(&np::Kasus::Akk) {
        Some((ls, removed))
    } else {
        None
    }
}

/// Schreibt den Befund zur Objektphrase (Ersatz im Dativ, Mehrwortphrase: MultiToken).
fn finding_objekt(
    ctx: &mut Ctx,
    regel: u16,
    ws: &[Wd],
    verb: &Wd,
    obj: &np::Np,
    ls: &[np::Lesart],
    confidence: u16,
) {
    let (Some(erstes), Some(last)) = (ws.get(obj.start), ws.get(obj.end.saturating_sub(1))) else {
        return;
    };
    let akk: Vec<np::Lesart> = ls
        .iter()
        .copied()
        .filter(|l| l.kasus == np::Kasus::Akk)
        .collect();
    let mut replacement = np::replacement_dativ(ctx.lex, ctx.text, ws, obj, &akk);
    // GLP4-026 (Runde 2): Ohne Synthese (mich → mir, dich → dir) liefert die feste Pronomentabelle die Dativform.
    if replacement.is_empty() && obj.pron && obj.end == obj.start + 1 {
        replacement.extend(
            super::sicher::pronomen_replacement(ws.get(obj.start).map_or("", |w| w.text), true)
                .iter()
                .map(|f| f.to_string()),
        );
        // P19A: Satzanfang („Mich gefällt das Bild“): Tabelle in Kleinschreibung, Ergebnis mit großem Anfangsbuchstaben.
        if replacement.is_empty() {
            if let Some(w) = ws
                .get(obj.start)
                .filter(|w| w.first_upper() && obj.start == 0)
            {
                replacement.extend(
                    super::sicher::pronomen_replacement(&w.lower(), true)
                        .iter()
                        .map(|f| {
                            let mut c = f.chars();
                            c.next().map_or_else(String::new, |e| {
                                e.to_uppercase().collect::<String>() + c.as_str()
                            })
                        }),
                );
            }
        }
    }
    // GLP4-026: Ein Pronomen mit Konfidenz 900 braucht einen Ersatz; ohne Ersatz bleibt der Zweig 880 (Kennung GLP4-008).
    let konfidenz = if confidence == 900 && obj.pron && replacement.is_empty() {
        880
    } else {
        confidence
    };
    let anker = ctx
        .text
        .get(erstes.start as usize..last.end as usize)
        .unwrap_or("")
        .to_string();
    let certainty = if obj.end - obj.start > 1 {
        EditSafety::MultiToken
    } else {
        EditSafety::SingleToken
    };
    let first_replacement = replacement.first().map_or("", |s| s.as_str());
    let evidence = vec![
        ev("verb", verb.text),
        ev("anchor", &anker),
        ev("expected", first_replacement),
    ];
    let repl: Vec<Replacement> = replacement
        .iter()
        .map(|v| Replacement {
            value: v.clone(),
            safety: certainty,
        })
        .collect();
    ctx.push(Finding {
        rule: regel,
        start: erstes.start,
        end: last.end,
        insertion: NO_INSERTION,
        related: vec![(verb.start, verb.end)],
        repl,
        konfidenz,
        evidence,
    });
}

/// Im Teilsatz nach dem Verb steht eine Dativphrase (Doppelobjekt, z. B. „Die Hilfe danke ich dir.“): heuristisch kein
/// Befund für ein Vorfeldobjekt (Fall C).
fn dativ_after_verb(ws: &[Wd], k: usize) -> bool {
    (k + 1..ws.len()).any(|j| {
        np::np_at(ws, j).is_some_and(|s| {
            !np::in_pp(ws, j) && {
                let ls = np::lesarten(ws, &s);
                !ls.is_empty() && ls.iter().all(|l| l.kasus == np::Kasus::Dat)
            }
        })
    })
}

/// GLP4-026 (Entscheidung 1): Personalpronomen mit nur einer Kasuslesart im Akkusativ (ihn, mich, dich) sind eindeutig.
/// Nicht erfasst: sie, es, uns, euch (mehrdeutig zwischen Akkusativ und Dativ oder Nominativ).
fn unambiguous_akk_pronomen(ws: &[Wd], obj: &np::Np) -> bool {
    obj.pron
        && obj.end == obj.start + 1
        && ws
            .get(obj.start)
            .is_some_and(|w| matches!(w.lower().as_ref(), "ihn" | "mich" | "dich"))
}

/// RK24-REST: Wort `i` hat neben der Partikellesart eine Präpositionslesart und steht vor einer Nominalphrase.
fn praeposition_before_phrase(ws: &[Wd], i: usize) -> bool {
    // Mit dem Artikel verschmolzene Formen (zum, zur, im, am, vom, beim, ins, ans) blieben bisher Partikel: unverändert.
    ws.get(i).is_some_and(|w| {
        !matches!(
            &*w.lower(),
            "zum" | "zur" | "im" | "am" | "vom" | "beim" | "ins" | "ans" | "aufs"
        ) && !w.first_upper()
            && w.an.iter().any(|a| a.tag.starts_with("PRP"))
    }) && np::np_at(ws, i + 1).is_some()
}

/// RK24-REST: wie `verb_nach`, aber ein großgeschriebenes Nomen mit Verblesart (substantivierter Infinitiv: „für dein Vertrauen“,
/// „mit einem Lächeln“) ist kein Verbwort (ohne Imperativlesart; „Erfolg“ mit Imperativlesart bleibt Verbwort).
fn verb_after_without_nomen(ws: &[Wd], from: usize) -> bool {
    ws.get(from..).is_some_and(|rest| {
        rest.iter().any(|w| {
            w.an.iter().any(|a| a.tag.starts_with("VER:"))
                && !(w.first_upper()
                    && w.an.iter().any(|a| a.tag.starts_with("SUB:"))
                    && !w.an.iter().any(|a| a.tag.starts_with("VER:IMP")))
        })
    })
}

/// RK24-REST: Ein einzelner Eigenname (oder unbekanntes großgeschriebenes Wort) unmittelbar vor dem finiten Verb
/// ist das Subjekt in der dritten Person Singular („Anna dankte ihn“, „Veyra half den Mann“).
fn name_as_subjekt(ws: &[Wd], k: usize, numerus: &[(u8, bool)]) -> bool {
    let Some(name) = k.checked_sub(1).and_then(|i| ws.get(i)) else {
        return false;
    };
    let before_np = k >= 2
        && ws.get(k - 2).is_some_and(|w| {
            w.an.iter().any(|a| {
                a.tag.starts_with("PRP")
                    || a.tag.starts_with("ART")
                    || a.tag.starts_with("PRO:POS")
                    || a.tag.starts_with("ADJ")
            })
        });
    numerus.iter().any(|(p, pl)| *p == 3 && !*pl)
        && !before_np
        && name.first_upper()
        && (name.declared
            || name.an.is_empty()
            || name.an.iter().all(|a| a.tag.starts_with("EIG:")))
}

/// Befundpfad: Akkusativobjekt nach Dativverb (Fälle A, B, C siehe Kopfkommentar).
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(super::ID_KASUS_0001) else {
        return;
    };
    // Expletives „es“ im Teilsatz: das Verb kann unpersönlich mit nachgestelltem Nominativsubjekt stehen (keine Meldung).
    if ws.iter().any(|w| w.text.eq_ignore_ascii_case("es")) {
        return;
    }
    // Heuristisch: eine Verbpartikel im Teilsatz verändert die Rektion („vertraute mich ihm an“): keine Meldung.
    // RK24-REST: ein Wort mit Partikel- und Präpositionslesart („mit“, „auf“, „über“, „bei“) vor einer Nominalphrase ist eine
    // Präposition („Er hilft ihn bei der Arbeit“), keine Verbpartikel; nur am Teilsatzende oder vor einer Nichtphrase bleibt es Partikel.
    if ws.iter().enumerate().any(|(i, w)| {
        w.an.iter().any(|a| a.tag.starts_with("ZUS")) && !praeposition_before_phrase(ws, i)
    }) {
        return;
    }
    // RK24-REST: Wörter mit Partikel- und Präpositionslesart wurden als Präposition gelesen: dann nur sichere Befunde (Konfidenz 900).
    let praep_gelesen = ws
        .iter()
        .any(|w| w.an.iter().any(|a| a.tag.starts_with("ZUS")));
    for (k, verb) in ws.iter().enumerate() {
        if (k == 0 && verb.first_upper()) || !listen::finit_in(ws, k, listen::DATIV_VERBEN) {
            continue;
        }
        let numerus = np::verb_numerus(verb);
        if numerus.is_empty() {
            continue;
        }
        // (A) klassisch: Subjekt vor dem Verb; zwischen Verb und Objekt nur Adverbien oder eine Zeitangabe.
        let j = hinter_adverbien(ws, k + 1);
        let j_obj = match np::time_np_end(ws, j).or_else(|| np::zeitpp_ende(ws, j)) {
            Some(e) => hinter_adverbien(ws, e),
            None => j,
        };
        if let Some(obj) = np::np_at(ws, j_obj) {
            if !verb_after_without_nomen(ws, obj.end)
                && !np::idiom(ws, &obj)
                && (np::subjekt_before(ws, k, &numerus, &obj) || name_as_subjekt(ws, k, &numerus))
                && !np::postverbal_subjektkandidat(ws, &obj, &numerus, np::Kasus::Dat)
                && !super::vergleich::fits_antecedent(ws, &obj)
            {
                if let Some((ls, entfernt)) = only_akkusativ(ws, &obj) {
                    // GLP4-008 (Runde 2): sicher sind Akkusativpronomen ihn, mich, dich (GLP4-026) und „sie“ nach einem Subjektpronomen
                    // unmittelbar vor dem Verb (das Subjekt ist dann sicher bestimmt, „sie“ ist Akkusativ). Rest bleibt 880 (Kennung GLP4-008).
                    let sicheres_sie = obj.pron
                        && obj.end == obj.start + 1
                        && ws.get(obj.start).is_some_and(|w| w.text == "sie")
                        && k >= 1
                        && ws.get(k - 1).is_some_and(super::sicher::subjekt_pronomen);
                    let konfidenz = if unambiguous_akk_pronomen(ws, &obj) || sicheres_sie {
                        900
                    } else if obj.pron || entfernt || !np::genus_verlaesslich(ws, &obj) {
                        880
                    } else {
                        900
                    };
                    if praep_gelesen
                        && konfidenz < 900
                        && !(obj.pron && ws.get(obj.start).is_some_and(|w| w.text == "Sie"))
                    {
                        continue;
                    }
                    finding_objekt(ctx, regel, ws, verb, &obj, &ls, konfidenz);
                    continue;
                }
            }
        }
        // (B) Inversion (heuristisch): Subjekt direkt nach dem Verb, danach die Objektphrase.
        // GLP4-009 (Runde 2): sicher, wenn die Objektphrase ein Akkusativ ohne Nominativlesart mit verlässlichem Genus ist (kein
        // Pronomen außer ihn, mich, dich) und nicht durch Subjektausschluss entfernt wurde. Rest bleibt 880 (Kennung GLP4-009).
        if let Some(s_end) = subjekt_ab(ws, j, &numerus) {
            let j_inv = hinter_adverbien(ws, s_end);
            if let Some(obj) = np::np_at(ws, j_inv) {
                if !verb_after_without_nomen(ws, obj.end)
                    && !np::idiom(ws, &obj)
                    && !np::zeitangabe(ws, &obj)
                    && !np::postverbal_subjektkandidat(ws, &obj, &numerus, np::Kasus::Dat)
                    && !super::vergleich::fits_antecedent(ws, &obj)
                {
                    if let Some((ls, entfernt)) = only_akkusativ(ws, &obj) {
                        let konfidenz = if unambiguous_akk_pronomen(ws, &obj)
                            || (!obj.pron && !entfernt && np::genus_verlaesslich(ws, &obj))
                        {
                            900
                        } else {
                            880
                        };
                        if praep_gelesen
                            && konfidenz < 900
                            && !(obj.pron && ws.get(obj.start).is_some_and(|w| w.text == "Sie"))
                        {
                            continue;
                        }
                        finding_objekt(ctx, regel, ws, verb, &obj, &ls, konfidenz);
                        continue;
                    }
                }
            }
        }
        // (C) Vorfeldobjekt (heuristisch): Objektphrase direkt vor dem Verb, danach das Subjekt; nur ein Verb im Teilsatz.
        // GLP4-010 (Runde 2): sicher, wenn die Vorfeldphrase keine Nominativlesart hat (z. B. „Den Mann“) und das Genus verlässlich ist
        // (oder ein eindeutiges Akkusativpronomen). Rest bleibt 880 (Kennung GLP4-010).
        // Hat die Vorfeldphrase eine Nominativlesart, muss im Teilsatz ein eindeutiges Subjekt zum Verb passen (im Zweifel
        // kein Befund). Ohne Nominativlesart genügt das Subjekt nach dem Verb.
        let s0 = hinter_adverbien(ws, 0);
        if s0 < k {
            if let Some(obj) = np::np_at(ws, s0) {
                let nom_possible = np::lesarten(ws, &obj)
                    .iter()
                    .any(|l| l.kasus == np::Kasus::Nom);
                if obj.end == k
                    && !super::verb_after(ws, k + 1)
                    && !np::idiom(ws, &obj)
                    && np::subjekt_after(ws, k, &numerus, ws.len())
                    && (!nom_possible || np::unambiguous_subjekt_after(ws, k, &numerus, ws.len()))
                    && !np::zeitangabe(ws, &obj)
                    && !dativ_after_verb(ws, k)
                    && !super::vergleich::fits_antecedent(ws, &obj)
                {
                    if let Some((ls, _)) = only_akkusativ(ws, &obj) {
                        let konfidenz = if unambiguous_akk_pronomen(ws, &obj)
                            || (!obj.pron && !nom_possible && np::genus_verlaesslich(ws, &obj))
                        {
                            900
                        } else {
                            880
                        };
                        if praep_gelesen
                            && konfidenz < 900
                            && !(obj.pron && ws.get(obj.start).is_some_and(|w| w.text == "Sie"))
                        {
                            continue;
                        }
                        finding_objekt(ctx, regel, ws, verb, &obj, &ls, konfidenz);
                    }
                }
            }
        }
    }
}
