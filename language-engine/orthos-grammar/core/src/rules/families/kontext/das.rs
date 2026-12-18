// W7-GrammatikEngine: Regeln KONTEXT-0001 (das statt dass) und KONTEXT-0002 (dass statt das), GL-P3 (Präzision), vorbehaltlich C0.
// Paket 3b (K3, Opus-Auftrag 2026-10-20), KONTEXT-0001 Version 2:
//   - Modus P (DIREKTE-REDE-LEITFADEN §2): Rede wird geprüft; die Wörter der Kette stammen aus demselben Redezustand wie „das“.
//   - Nebensatz als Teilsatzkette (teilkette.rs): Relativsatz-, Gedankenstrich- und Koordinationseinschübe zwischen Kommas
//     gehören zum Nebensatz; das Verbletzt-Urteil gilt für das Ende der Kette.
//   - Subjekt nach „das“: Personalpronomen, Artikel-NP, Eigenname (wie bisher), zusätzlich Determinativpronomen im Nominativ
//     (alle, manche, diese, seine) und Substantiv im Nominativ, ggf. nach attributiven Adjektiven. Vorlaufende Adverbien
//     (auch, selbst, nicht …) werden übersprungen. Ohne Artikel-Lesart (Plural, Feminin, Maskulin) ist „das“ kein Artikel.
//   - Bezugswort eines Relativpronomens: Neutrum im Singular (auch unbestimmtes „etwas“, „nichts“) und ein einzelnes
//     neutrales Adjektiv vor dem Komma; unbekannte Wörter konservativ. Plural, Maskulinum, Femininum scheiden aus.
//     „es“ zählt nur direkt vor dem Komma (Hinweis).
//   - Vorwort: ein kleingeschriebenes Wort trägt keine Substantivlesart (Infinitiv „zeigen“ ist kein Nomen). Ohne Komma nur ein
//     Verb als Vorwort (kein Adverb, kein Adjektiv: „dann das Bild“, „persönlich das Banner“), und keine Artikel-NP mit
//     neutralem Kopf (das ist dort die Artikellesart).
//   - Ausschlüsse: zu-Infinitiv am Ende, Modalverb-Vorwort mit mehrdeutiger Schlussform, Verbzweit mit koordinierten finiten
//     Verben im ersten Teilsatz, Pluralform am Ende bei singulärem Subjekt.
//   - Konfidenz: Pronomen 930, Artikel-NP 900 (wie bisher); Determinativ- oder Substantiv-Subjekt 850 (wahrscheinlicher
//     Fehler, E?) bis zur Messung auf Autorentext und den dev-Romanen.
// KONTEXT-0001: „das“ leitet einen Teilsatz ein, dessen Subjekt ein Personalpronomen, ein Nominativ-Artikel-NP oder ein
//   Eigenname ist und dessen letztes Wort eine finite Verbform ohne nominale Lesart ist (Verbletzt). Kein Bezugswort
//   für ein Relativpronomen: vor „das“ steht im ganzen Satz kein neutrales oder unbekanntes Wort (GL-P3: vorher nur im
//   vorangehenden Teilsatz), kein Konjunktions-, Präpositions- oder nominales Vorwort; ohne Komma nur verbales Vorwort.
//   Am Satzanfang nur mit Personalpronomen als Subjekt. Ersatz „dass“ (Epoche 1901: „daß“, Schreibung der Epoche).
//   Fehlt das Komma, ersetzt der kombinierte Ersatz „, dass“ den Zwischenraum und „das“. AcI-Lesarten bleiben ohne Befund.
//   GL-P3: Steht „es“ direkt vor dem Komma und gibt es kein weiteres neutrales Wort vor „das“, sind Relativ- und
//   Konjunktionslesart möglich („Ich sah es, das er nahm.“ / „Ich glaube es, das er kommt.“): Hinweis, kein Befund.
// KONTEXT-0002: „dass“ bzw. „daß“ ohne mögliche Konjunktion: kein finites Verb im Teilsatz außer am Anfang, kein
//   Nominativ und kein unbekanntes Wort im Teilsatz, keine Konjunktion oder Präposition davor, und der Teilsatz endet
//   im letzten Teilsatz des Satzes mit Satzschlusszeichen. Ersatz „das“. Zweige: Demonstrativ in Objekt- oder
//   Subjektposition (kein Subjekt); Artikel vor einem neutralen Substantiv (kein Nominativ danach).
//   GL-P3: Der Artikelzweig ist ohne Komma davor sicher; mit Komma davor (Ellipse oder Artikel) ist er ein Hinweis.
// Konfidenzen (Tausendstel, fest je Befundzweig; certainty_of: ≥ 900 certain, ≥ 800 likely, sonst ambiguous):
//   KONTEXT-0001: Subjekt ist Pronomen 930 (certain); Subjekt ist Nominalphrase 900 (certain, GL-P3); Hinweis „es, das“ 850;
//     P3b: Determinativ- oder Substantiv-Subjekt 850.
//   KONTEXT-0002: Demonstrativ 930 (certain); Artikel ohne Komma 900 (certain, GL-P3); Artikel mit Komma: Hinweis 850.
// Ausschlüsse: AcI-Lesart, Vorwort mit anderem Satzzeichen (Doppelpunkt, Strich, Klammer usw.), Lesarten, die nicht alle den
// Fehler tragen, unbekannte Wörter im Teilsatz, deklarierte und abgeschnittene Wörter, Zitat vor dem Komma (geschlossen).
use super::satz::{
    attributiv, ends_finit_block, finit_verb_form, lesart_any, lesarten_alle, lookahead,
    neutrum_nomen, nominal, nominativ, personal, praep, pronomen_es, unknown, Lookahead,
    SentenceView,
};
use super::Fund;
use crate::contract::{token_flags, Boundary, EditSafety, Kind, Replacement};
use crate::rules::clause::clearly_finite;
use crate::rules::families::teilkette;
use crate::rules::lists;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID „das“ statt „dass“.
pub const REGEL_DAS: &str = "OG-DE-KONTEXT-0001";
/// Regel-ID „dass“ statt „das“.
pub const REGEL_DASS: &str = "OG-DE-KONTEXT-0002";

/// Konfidenz KONTEXT-0001 mit Pronomen als Subjekt.
pub const KONF_DAS_PRONOMEN: u16 = 930;
/// Konfidenz KONTEXT-0001 mit Nominalphrase als Subjekt (GL-P3: ohne neutrales Bezugswort vor „das“ eindeutig).
pub const KONF_DAS_NOMINALPHRASE: u16 = 900;
/// Konfidenz KONTEXT-0001 mit Determinativ- oder Substantiv-Subjekt ohne Artikel-Lesart (P3b, wahrscheinlicher Fehler).
pub const KONF_DAS_NEU: u16 = 850;
/// Konfidenz des Hinweises KONTEXT-0001: „es, das“ mit Komma (Relativ- oder Konjunktionslesart möglich).
pub const KONF_HINWEIS_DAS_ES: u16 = 850;
/// Konfidenz KONTEXT-0002, Demonstrativ in Objekt- oder Subjektposition.
pub const KONF_DASS_DEMONSTRATIV: u16 = 930;
/// Konfidenz KONTEXT-0002, Artikel vor einem neutralen Substantiv ohne Komma davor (GL-P3: eindeutig).
pub const KONF_DASS_ARTIKEL: u16 = 900;
/// Konfidenz des Hinweises KONTEXT-0002: Artikel oder Ellipse mit Komma davor (die Bedeutung entscheidet).
pub const KONF_HINWEIS_DASS_ARTIKEL: u16 = 850;

/// Schreibung der Konjunktion in den historischen Epochen 1996 und 1901 (historisch „daß“); modern „dass“. Komplexität O(1).
// GLP3-001 (RA, Entscheidung Opus): Der Ersatz „daß“ gilt für die Schreibungen 1996 und 1901 (Grundlage der Produktregel
// ss-to-eszett im historischen Bestand; Umsetzung über den Epochenschalter, keine Lesung der gesperrten Historikdaten).
pub fn konjunktion(spelling: &str) -> (&str, &str) {
    if spelling == "daß" {
        ("Daß", "daß")
    } else {
        ("Dass", "dass")
    }
}

/// Art des Subjekts nach „das“ (P3b, KONTEXT-0001).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Subjekt {
    Pronomen,
    Nominalphrase,
    Determinativ,
    Substantiv,
}

/// Vorlaufendes Adverb vor dem Subjekt, das übersprungen wird („auch unter Kindern Vielfalt besteht“). O(1).
fn vorlaufendes_adverb(w: &Wd) -> bool {
    !w.declared
        && matches!(
            w.lower().as_ref(),
            "auch"
                | "selbst"
                | "nicht"
                | "nur"
                | "doch"
                | "schon"
                | "eben"
                | "sogar"
                | "gerade"
                | "ebenfalls"
                | "wohl"
        )
}

/// Subjekt am Anfang der Wortfolge nach „das“ (P3b): nach höchstens zwei vorlaufenden Adverbien Pronomen, Artikel-NP oder
/// Eigenname im Nominativ, Determinativpronomen im Nominativ (alle, manche, diese, seine), oder Substantiv im Nominativ
/// nach höchstens drei attributiven Adjektiven. Liefert Art und Index des Subjektwortes. O(W) mit W ≤ 5.
fn subjekt(sub: &[&Wd]) -> Option<(Subjekt, usize)> {
    let mut k = 0;
    while k < 2 && sub.get(k).is_some_and(|x| vorlaufendes_adverb(x)) {
        k += 1;
    }
    let x = *sub.get(k)?;
    if personal(x) {
        return Some((Subjekt::Pronomen, k));
    }
    if lesart_any(x, |t| {
        (t.starts_with("ART") || t.starts_with("EIG")) && t.contains(":NOM")
    }) {
        return Some((Subjekt::Nominalphrase, k));
    }
    if x.declared || x.number {
        return None;
    }
    if lesart_any(x, |t| {
        tags::any_prefix(t, &["PRO:IND", "PRO:DEM", "PRO:POS"]) && t.contains(":NOM")
    }) {
        return Some((Subjekt::Determinativ, k));
    }
    let mut j = k;
    while j < sub.len()
        && j < k + 3
        && attributiv(sub[j])
        && !lesart_any(sub[j], |t| t.starts_with("SUB"))
    {
        j += 1;
    }
    let n = *sub.get(j)?;
    if !n.declared && !n.number && lesart_any(n, |t| t.starts_with("SUB") && t.contains(":NOM")) {
        return Some((Subjekt::Substantiv, j));
    }
    None
}

/// Neutrum im Singular als Bezugswort eines Relativpronomens „das“: Substantiv oder Eigenname im Neutrum, oder ein
/// unpersönliches Pronomen im Neutrum oder unbestimmt im Singular („etwas“, „nichts“). Plural, Maskulinum und Femininum
/// scheiden aus. O(K).
fn neutrum_sg(w: &Wd) -> bool {
    !w.declared
        && !personal(w)
        && lesart_any(w, |t| {
            !t.contains(":PLU")
                && ((t.starts_with("SUB") || t.starts_with("EIG")) && t.contains(":NEU")
                    || (t.starts_with("PRO")
                        && !t.starts_with("PRO:PER")
                        && (t.contains(":NEU") || (t.contains(":SIN") && t.contains(":ALG")))))
        })
}

/// Mögliches Bezugswort für ein Relativpronomen „das“ im Satz vor „das“: Neutrum-Singular oder ein Wort ohne Analyse
/// (konservativ). „es“ ist kein Bezugswort (Platzhalter oder Hinweis direkt vor dem Komma). O(K).
fn bezugswort(w: &Wd) -> bool {
    !w.text.eq_ignore_ascii_case("es")
        && (unknown(w)
            || w.declared
            || w.truncated
            || neutrum_sg(w)
            || lesart_any(w, |t| {
                t.starts_with("ADJ") && t.contains(":NEU") && t.contains(":SIN")
            }))
}

/// Zitierte Wörter vor „das“ (P3b): Steht „das“ in direkter Rede (das öffnende Anführungszeichen ist ungeschlossen), sind die
/// Wörter der Rede im Satz sichtbar und kein Zitat-Bezug. Sonst kann ein geschlossenes Zitat Bezugswort sein. O(L).
fn quotation_before(pre: &str) -> bool {
    let open = pre.rfind(['„', '»', '‚']);
    let zu = pre.rfind(['“', '«', '‘']);
    if open.is_some_and(|o| zu.is_none_or(|z| o > z)) {
        return false;
    }
    pre.contains(['„', '“', '”', '‚', '‘', '»', '«', '"'])
}

/// Verbales Vorwort (P3b): Verb-, Adverb-, Adjektiv-, Negations- oder Partizipienlesart, ohne Pronomen, Artikel, Präposition,
/// Konjunktion und Fragewort. Ein kleingeschriebenes Wort trägt hier keine Substantivlesart (Infinitiv „zeigen“ ist kein
/// Nomen). O(K).
fn verbal_klein(w: &Wd) -> bool {
    let gross = w.text.chars().next().is_some_and(char::is_uppercase);
    !w.declared
        && !w.number
        && lesart_any(w, |t| {
            tags::any_prefix(t, &["VER", "ADV", "ADJ", "NEG", "PA1", "PA2"])
        })
        && !lesart_any(w, |t| tags::any_prefix(t, &["PRO", "ART", "PRP", "KON"]))
        && !matches!(
            w.lower().as_ref(),
            "wo" | "wie"
                | "wann"
                | "warum"
                | "wohin"
                | "woher"
                | "wodurch"
                | "womit"
                | "wobei"
                | "was"
                | "wer"
        )
        && (!gross || !lesart_any(w, |t| tags::any_prefix(t, &["SUB", "EIG"])))
}

/// KONTEXT-0001: Befund für „das“ (lowercase, „Das“ nur am Satzanfang) vor einem Verbletzt-Teilsatz mit Subjekt.
/// `schreibung`: „dass“ bzw. „daß“ (Epoche). P3b: Der Nebensatz ist eine Teilsatzkette (teilkette.rs); Komplexität O(W · (L + W)).
pub fn check_das(text: &str, s: &SentenceView, schreibung: &str, out: &mut Vec<Fund>) {
    let Some(regel) = rule_index(REGEL_DAS) else {
        return;
    };
    let (gross, klein) = konjunktion(schreibung);
    let members: Vec<teilkette::Member<'_, '_>> = s
        .teile
        .iter()
        .map(|t| {
            (
                s.worte
                    .get(t.start..t.end)
                    .unwrap_or(&[])
                    .iter()
                    .map(|x| x.wd)
                    .collect(),
                t.boundary,
            )
        })
        .collect();
    for (f, w) in s.worte.iter().enumerate() {
        let t = w.wd.text;
        let satzanfang = f == 0 && t == "Das";
        if !(t == "das" || satzanfang) {
            continue;
        }
        // Alle Lesarten sind Artikel oder Pronomen; „das“ kann hier nie Konjunktion sein.
        if !lesarten_alle(w.wd, |x| x.starts_with("ART") || x.starts_with("PRO")) {
            continue;
        }
        let rede = w.flags & token_flags::IN_SPEECH != 0;
        let Some(chain) = teilkette::build(&members, w.part, w.pos + 1) else {
            continue;
        };
        let sub = &chain.woerter;
        let n = sub.len();
        if n < 2 {
            continue;
        }
        // Verbletzt: das letzte Wort der Kette hat eine finite Verbform ohne nominale Lesart.
        let Some(letztes) = sub.last() else { continue };
        if !finit_verb_form(letztes) {
            continue;
        }
        let Some((kind, sub_idx)) = subjekt(sub) else {
            continue;
        };
        let erstes = sub[0];
        // Verbzweit mit koordinierten finiten Verben im ersten Teilsatz („das Hütlein schwang und jodelte und schrie“):
        // ein Hauptsatz mit Artikel, kein Nebensatz.
        // Ausnahme für Modalverb und Hilfsverb nach Pronomen oder „man“ („das man soll … probieren“): Infinitivgruppe im Nebensatz.
        let modal_ok = kind == Subjekt::Pronomen || sub[sub_idx].lower().as_ref() == "man";
        if (sub_idx + 1..chain.first_len.saturating_sub(1)).any(|k| {
            clearly_finite(sub[k])
                && !(modal_ok
                    && sub[k].has_tag(|t| t.starts_with("VER:MOD") || t.starts_with("VER:AUX")))
        }) {
            continue;
        }
        // Zu-Infinitiv am Ende („das Schwert zu führen“): Artikel-NP mit Infinitivgruppe.
        if !clearly_finite(letztes) && sub[n - 2].lower().as_ref() == "zu" {
            continue;
        }
        // Mehrdeutige Pluralform am Ende bei singulärem Subjekt („das kleine Preußen jemals siegen können“): Infinitiv.
        if !clearly_finite(letztes) {
            let finit: Vec<_> = letztes
                .an
                .iter()
                .filter_map(|a| tags::finite(&a.tag))
                .collect();
            let only_plural = !finit.is_empty() && finit.iter().all(|f| f.number == "PLU");
            let head = sub
                .iter()
                .take(4)
                .find(|x| lesart_any(x, |t| t.starts_with("SUB") || t.starts_with("EIG")));
            if only_plural
                && head.is_some_and(|x| {
                    !lesart_any(x, |t| t.contains(":PLU")) && lesart_any(x, |t| t.contains(":SIN"))
                })
            {
                continue;
            }
        }
        // Redezustand: alle Wörter der Kette (ohne die Wörter vor „das“ im eigenen Teilsatz) gehören zu demselben Zustand.
        let einheitlich = chain.part_idx.iter().all(|&k| {
            s.worte
                .iter()
                .enumerate()
                .filter(|(i, x)| x.part == k && !(k == w.part && *i <= f))
                .all(|(_, x)| (x.flags & token_flags::IN_SPEECH != 0) == rede)
        });
        if !einheitlich {
            continue;
        }
        let Some(before) = lookahead(text, s, f) else {
            continue;
        };
        let preface = f.checked_sub(1).and_then(|k| s.worte.get(k));
        // Satzanfang nur mit Personalpronomen als Subjekt (sonst ist „Das …“ oft Artikel-NP oder Demonstrativ).
        if before == Lookahead::Anfang && kind != Subjekt::Pronomen {
            continue;
        }
        // AcI-Lesart: nach einem Wahrnehmungs- oder Kausativverb kann „das ihn kommen“ einen Akkusativ-Infinitiv bilden.
        let aci = lesart_any(erstes, |x| x.contains(":AKK"))
            && preface.is_some_and(|v| {
                v.wd.an
                    .iter()
                    .any(|a| lists::has(lists::BARE_INFINITIVE_VERBS, &a.lemma))
            });
        if aci {
            continue;
        }
        // Modalverb als Vorwort mit mehrdeutiger Schlussform („könnte das die Kälte abwehren“): Infinitivgruppe, kein Nebensatz.
        let modal = preface.is_some_and(|v| v.wd.has_tag(|t| t.starts_with("VER:MOD")));
        if modal && !clearly_finite(letztes) {
            continue;
        }
        let mut hinweis = false;
        // Paket 8a: Konsekutivsatz ohne Komma (Leer-Zweig mit „so“ + Adjektiv); Merkmal für die Erklärung.
        let mut konsekutiv = false;
        match before {
            Lookahead::Anfang => {}
            Lookahead::Komma => {
                // Relativpronomen „das“ braucht ein Bezugswort vor sich im Satz. Geprüft wird der ganze Satz vor „das“.
                let satzbeginn = s.worte.first().map_or(w.wd.start, |v| v.wd.start);
                let quotation = text
                    .get(satzbeginn as usize..w.wd.start as usize)
                    .is_none_or(quotation_before);
                if quotation {
                    continue;
                }
                // P3b: Bezugsbereich ist der Nominalbereich unmittelbar vor dem Komma: höchstens vier Wörter nach dem letzten
                // finiten Verb. Ein Neutrum in einer Präpositionalgruppe davor („Für das Verständnis …“) bezieht sich nicht.
                let davor = s.worte.get(..f).unwrap_or(&[]);
                let bezugsbereich = davor
                    .iter()
                    .rev()
                    .enumerate()
                    .take_while(|(i, x)| *i == 0 || !clearly_finite(x.wd))
                    .take(8)
                    .map(|(_, x)| x);
                if bezugsbereich.clone().any(|x| bezugswort(x.wd)) {
                    continue;
                }
                let Some(v) = preface else { continue };
                // Neutrum-Artikel-NP nach dem Komma („…, das Buch nicht kenne“): Konjunktionssatz nur nach einem Verb des Sagens oder
                // Denkens (Matrixverb-Liste) oder nach „so“ (Konsekutivsatz); sonst bleibt die Artikellesart.
                let head_neutrum = sub
                    .iter()
                    .take(4)
                    .find(|x| lesart_any(x, |t| t.starts_with("SUB") || t.starts_with("EIG")))
                    .is_some_and(|x| {
                        lesart_any(x, |t| {
                            (t.starts_with("SUB") || t.starts_with("EIG"))
                                && t.contains(":NEU")
                                && t.contains(":SIN")
                        })
                    });
                let sagend = v.wd.an.iter().any(|a| {
                    lists::has(lists::COMPLEMENT_VERBS, &a.lemma)
                        || lists::has(lists::REPORTING, &a.lemma)
                });
                let so_before = f
                    .checked_sub(2)
                    .and_then(|k| s.worte.get(k))
                    .is_some_and(|x| x.wd.lower().as_ref() == "so");
                let konsekutiv = so_before
                    && v.wd
                        .has_tag(|t| t.starts_with("ADJ") || t.starts_with("PA2"));
                if head_neutrum && !pronomen_es(v.wd) && !sagend && !konsekutiv {
                    continue;
                }
                // Einzelnes neutrales Adjektiv als Bezugswort („Papa hat einzelnes, das er erzählt“).
                if lesart_any(v.wd, |x| {
                    x.starts_with("ADJ") && x.contains(":NEU") && x.contains(":SIN")
                }) {
                    continue;
                }
                if pronomen_es(v.wd) {
                    // Einziges Bezugswort ist „es“ direkt vor dem Komma (kein Neutrum im ganzen Satz davor): Relativ- und Konjunktionslesart bleiben möglich.
                    if davor.iter().any(|x| bezugswort(x.wd)) {
                        continue;
                    }
                    hinweis = true;
                } else if !verbal_klein(v.wd)
                    && (neutrum_sg(v.wd)
                        || lesart_any(v.wd, |x| x.starts_with("KON"))
                        || praep(v.wd))
                {
                    // Vorwort: nominal (Neutrum-Bezugswort), konjunktional oder präpositional.
                    continue;
                }
            }
            Lookahead::Leer => {
                // Ohne Komma nur ein Verb als Vorwort (kein Adverb oder Adjektiv: „dann das Bild“, „persönlich das Banner“).
                let Some(v) = preface else { continue };
                let verb_before = f
                    .checked_sub(2)
                    .and_then(|k| s.worte.get(k))
                    .is_some_and(|x| x.wd.has_tag(|t| t.starts_with("VER")));
                let verbvorwort = v.wd.has_tag(|x| x.starts_with("VER"))
                    || (v.wd.has_tag(|x| x.starts_with("NEG")) && verb_before);
                // Paket 8a: Konsekutivsatz ohne Komma („so klein das alle über ihn lachten“): „so“ + Adjektiv + „das“ und Verbletzt;
                // das Komma wird im kombinierten Ersatz „, dass“ ergänzt. Adverbien („so sehr das …“) sind konzessiv mehrdeutig und bleiben
                // ausgenommen. Ohne „so“ bleibt die Verbvorwort-Regel.
                let so_konsekutiv = f
                    .checked_sub(2)
                    .and_then(|k| s.worte.get(k))
                    .is_some_and(|x| x.wd.lower().as_ref() == "so")
                    && v.wd.has_tag(|t| t.starts_with("ADJ"));
                if !so_konsekutiv
                    && (!verbal_klein(v.wd) || !(verbvorwort || kind == Subjekt::Pronomen))
                {
                    continue;
                }
                konsekutiv = so_konsekutiv;
                // Artikel-NP mit neutralem Substantiv im Vorfeld des Teilsatzes: „das“ ist dort der Artikel.
                let kopf = sub
                    .iter()
                    .take(4)
                    .find(|x| lesart_any(x, |t| t.starts_with("SUB") || t.starts_with("EIG")));
                if kopf.is_some_and(|x| {
                    lesart_any(x, |t| {
                        (t.starts_with("SUB") || t.starts_with("EIG"))
                            && t.contains(":NEU")
                            && t.contains(":SIN")
                    })
                }) {
                    continue;
                }
            }
        }
        let target = if satzanfang { gross } else { klein };
        let (start, end, replacement, certainty) = match (before, preface) {
            (Lookahead::Anfang, _) => (w.wd.start, w.wd.end, target, EditSafety::SingleToken),
            (Lookahead::Komma, _) => (w.wd.start, w.wd.end, klein, EditSafety::SingleToken),
            (Lookahead::Leer, Some(v)) => (
                v.wd.end,
                w.wd.end,
                if schreibung == "daß" {
                    ", daß"
                } else {
                    ", dass"
                },
                EditSafety::MultiToken,
            ),
            _ => continue,
        };
        let anker = preface.map_or("", |v| v.wd.text);
        let mut features = vec![
            ev("anchor", anker),
            ev("conjunction", t),
            ev("verb", letztes.text),
            ev("subject", sub[sub_idx].text),
            ev("expected", target),
        ];
        if chain.insertion {
            features.push(ev("kette", "einschub"));
        }
        if konsekutiv {
            features.push(ev("structure", "konsekutiv"));
        }
        let (konf, kind_finding, sicherheit) = if hinweis {
            features.push(ev("bedeutung", "offen"));
            (KONF_HINWEIS_DAS_ES, Kind::Hint, EditSafety::SuggestOnly)
        } else {
            let konf = match kind {
                Subjekt::Pronomen => KONF_DAS_PRONOMEN,
                Subjekt::Nominalphrase => KONF_DAS_NOMINALPHRASE,
                Subjekt::Determinativ | Subjekt::Substantiv => KONF_DAS_NEU,
            };
            (konf, Kind::Error, certainty)
        };
        out.push((
            Finding {
                rule: regel,
                start,
                end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: replacement.to_string(),
                    safety: sicherheit,
                }],
                konfidenz: konf,
                evidence: features,
            },
            kind_finding,
        ));
    }
}

/// KONTEXT-0002: Befund für „dass“/„daß“, das keine Konjunktion sein kann. Komplexität O(L) je Kandidat;
/// insgesamt O(W · L).
pub fn check_that(text: &str, s: &SentenceView, out: &mut Vec<Fund>) {
    let Some(regel) = rule_index(REGEL_DASS) else {
        return;
    };
    let part_count = s.teile.len();
    for (f, w) in s.worte.iter().enumerate() {
        let t = w.wd.text;
        let satzanfang = f == 0 && (t == "Dass" || t == "Daß");
        if !(matches!(t, "dass" | "daß") || satzanfang) || w.flags & token_flags::IN_SPEECH != 0 {
            continue;
        }
        if !lesarten_alle(w.wd, |x| x.starts_with("KON:UNT")) {
            continue;
        }
        let Some(part) = s.teile.get(w.part) else {
            continue;
        };
        let Some(sub) = s.worte.get(f + 1..part.end) else {
            continue;
        };
        let Some(erstes) = sub.first() else { continue };
        // Konjunktion möglich: der Teilsatz endet (auch nur eventuell) finit. Dann kein Befund.
        if ends_finit_block(sub) {
            continue;
        }
        // Ein finites Verb mitten im Teilsatz (Nachtrag nach dem Verb) spricht für einen Konjunktionssatz.
        if sub
            .iter()
            .enumerate()
            .any(|(k, x)| k >= 1 && x.wd.any_finite())
        {
            continue;
        }
        // Unbekannte Wörter und Nominative im Teilsatz: Konjunktionssatz mit Subjekt oder unsichere Lesart.
        if sub
            .iter()
            .any(|x| x.flags & token_flags::IN_SPEECH != 0 || unknown(x.wd))
        {
            continue;
        }
        // Nur im letzten Teilsatz des Satzes und nur bei echtem Satzschlusszeichen am Ende; ohne Satzzeichen (etwa vor
        // einem Absatzumbruch) ist ein Anschluss an den folgenden Text nicht ausgeschlossen.
        let letzter = w.part + 1 == part_count && part.boundary == Boundary::SentenceEnd;
        let Some(vor) = lookahead(text, s, f) else {
            continue;
        };
        if !letzter {
            continue;
        }
        let vorwort = f.checked_sub(1).and_then(|k| s.worte.get(k));
        // Nach Nomen, Präposition oder Konjunktion ist „das“ als Demonstrativ nicht eindeutig: kein Befund.
        if let Some(v) = vorwort {
            if nominal(v.wd) || praep(v.wd) || lesart_any(v.wd, |x| x.starts_with("KON")) {
                continue;
            }
        }
        let ziel = if t.starts_with('D') { "Das" } else { "das" };
        let rest = sub.get(1..).unwrap_or(&[]);
        let (konf, zweig, art) =
            if neutrum_nomen(erstes.wd) && !rest.iter().any(|x| nominativ(x.wd)) {
                // GL-P3: Artikel ohne Komma davor ist eindeutig (ein Konjunktionssatz braucht nach „dass“ ein finites Verb, nach
                // Komma steht er trotzdem mit der Ellipse eines Verbs möglich): mit Komma nur Hinweis.
                if vor == Lookahead::Komma {
                    (KONF_HINWEIS_DASS_ARTIKEL, "artikel", Kind::Hint)
                } else {
                    (KONF_DASS_ARTIKEL, "artikel", Kind::Error)
                }
            } else if erstes.wd.declared
                || lesart_any(erstes.wd, |x| {
                    x.starts_with("SUB") || x.starts_with("EIG") || x.starts_with("ART")
                })
                || attributiv(erstes.wd)
                || personal(erstes.wd)
                || sub.iter().any(|x| nominativ(x.wd))
            {
                // Substantiv, Eigenname, Artikel, Subjekt oder attributives Adjektiv: Konjunktionssatz oder unklar, kein Befund.
                continue;
            } else {
                (KONF_DASS_DEMONSTRATIV, "demonstrativ", Kind::Error)
            };
        let anker = vorwort.map_or("", |v| v.wd.text);
        let mut merkmale = vec![
            ev("anchor", anker),
            ev("conjunction", t),
            ev("subject", erstes.wd.text),
            ev("expected", ziel),
            ev("structure", zweig),
        ];
        let sicherheit = if art == Kind::Hint {
            merkmale.push(ev("bedeutung", "offen"));
            EditSafety::SuggestOnly
        } else {
            EditSafety::SingleToken
        };
        out.push((
            Finding {
                rule: regel,
                start: w.wd.start,
                end: w.wd.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: ziel.to_string(),
                    safety: sicherheit,
                }],
                konfidenz: konf,
                evidence: merkmale,
            },
            art,
        ));
    }
}
