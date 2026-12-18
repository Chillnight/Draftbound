// W7-GrammatikEngine GL-2b: Nominalflexion der Familie KONGRUENZ, vorbehaltlich C0. Nur sichere Befunde (G24).
// OG-DE-KONGRUENZ-0005 (N-Deklination): Schwache Maskulina der Klasse -e, -ant, -ent, -ist (Q-G02 DEUGRA S. 18) stehen ohne
//   Endung nach einem maskulinen Begleiter im obliquen Singular („dem Student“). F5c: the entries are attested data with a
//   source per entry (weak_masculines.rs, generated from language-engine/orthos-grammar/data/weak-masculines.json).
// Die Fälle Genitiv Singular (Q-G02 DEUGRA S. 14, S. 18) und Pluralform nach „die“ (S. 14) sind Begleiter-Nomen-
// Inkongruenz und werden in KONGRUENZ-0001 geführt (GL2B-012, keine eigene Regel mehr). Dort entscheidet
// sicherer_kopf_fall, ob ein Befund sicher ist. Schwache Maskulina sind 0005 vorbehalten; 0001 meldet sie nicht.
use super::super::super::words::{An, Wd};
use super::super::super::{ev, rule_index, Ctx, Finding, NO_INSERTION};
use super::clause_opener::{opener_readings, subject_fits_final_verb};
use super::glb1b::HERR_TITLE;
use super::np;
use super::weak_masculines::weak_masculine;
use crate::contract::{EditSafety, Replacement};

pub(crate) const ID_0005: &str = "OG-DE-KONGRUENZ-0005";

/// Konfidenz (Tausendstel): sichere Befunde (G24).
const KONF_SICHER: u16 = 900;

/// Word classes of a determiner (article, possessive, demonstrative and indefinite pronoun).
const DETERMINER_CLASSES: [&str; 4] = ["ART:", "PRO:POS", "PRO:DEM", "PRO:IND"];

/// The lemma of the demonstrative and relative pronoun „der“.
const PRONOUN_DER: &str = "der";

/// A reading of a determiner that agrees with its noun in case. The pronoun „der“ has none: before a noun its forms are the
/// article, which the dictionary tags as `ART:DEF` („dem“, „den“, „des“), and a form with pronoun readings only („dessen“,
/// „deren“) is a prenominal genitive attribute. Such an attribute stands in its own case and leaves the case of the noun to
/// the context („dessen Herr“ can be a nominative), as a genitive name does („Herrn Musters Kollege“).
fn determiner_reading(reading: &An) -> bool {
    DETERMINER_CLASSES
        .iter()
        .any(|class| reading.tag.starts_with(class))
        && !(reading.tag.starts_with("PRO:") && &*reading.lemma == PRONOUN_DER)
}

/// F5c (OG-DE-KONGRUENZ-0005 version 3, decision 4 of the release of stage A): a determiner with a masculine singular reading
/// in the dative, accusative or genitive („dem“, „seinem“, „keinen“, „diesem“, „des“), in place of the ten forms of the base.
/// None without such a reading; Some(true) with a dative or accusative reading, Some(false) for a genitive only.
fn oblique_masculine(det: &Wd) -> Option<bool> {
    let mut genitive = false;
    let mut dative_or_accusative = false;
    for reading in &det.an {
        if !determiner_reading(reading) {
            continue;
        }
        if reading.tag.contains(":DAT:SIN:MAS") || reading.tag.contains(":AKK:SIN:MAS") {
            dative_or_accusative = true;
        } else if reading.tag.contains(":GEN:SIN:MAS") {
            genitive = true;
        }
    }
    (dative_or_accusative || genitive).then_some(dative_or_accusative)
}

/// Begleiter im Genitiv Singular, maskulin oder neutral (Genitiv auf -s oder -es verlangt).
pub(crate) const GEN_SIN_STARK: [&str; 10] = [
    "des", "eines", "dieses", "jedes", "keines", "meines", "deines", "seines", "unseres", "eures",
];

/// Lemma und Genus eines reinen Substantivs: alle Lesarten sind SUB, haben ein Lemma und dasselbe Genus (MAS oder NEU).
pub(crate) fn pure_nomen<'a>(w: &'a Wd<'_>) -> Option<(&'a str, &'static str)> {
    if w.declared
        || w.truncated
        || w.an.is_empty()
        || w.an.iter().any(|a| !a.tag.starts_with("SUB:"))
    {
        return None;
    }
    let lemma: &str = &w.an[0].lemma;
    if w.an.iter().any(|a| &*a.lemma != lemma) {
        return None;
    }
    let genus = if w.an.iter().all(|a| a.tag.ends_with(":MAS")) {
        "MAS"
    } else if w.an.iter().all(|a| a.tag.ends_with(":NEU")) {
        "NEU"
    } else {
        return None;
    };
    Some((lemma, genus))
}

/// Lemma und Genera eines reinen Substantivs: alle Lesarten sind SUB, haben ein Lemma; Genera nur MAS und/oder NEU.
pub(crate) fn lemma_und_genera<'a>(w: &'a Wd<'_>) -> Option<(&'a str, Vec<&'static str>)> {
    if w.declared
        || w.truncated
        || w.an.is_empty()
        || w.an.iter().any(|a| !a.tag.starts_with("SUB:"))
    {
        return None;
    }
    let lemma: &str = &w.an[0].lemma;
    if w.an.iter().any(|a| &*a.lemma != lemma) {
        return None;
    }
    let mut genera: Vec<&'static str> = Vec::new();
    for a in &w.an {
        let g = if a.tag.ends_with(":MAS") {
            "MAS"
        } else if a.tag.ends_with(":NEU") {
            "NEU"
        } else {
            return None;
        };
        if !genera.contains(&g) {
            genera.push(g);
        }
    }
    Some((lemma, genera))
}

/// Erstglied einer Zusammensetzung mit Bindestrich oder Gedankenstrich („die Herbst- und Ebereschentage“).
pub(crate) fn follows_bindestrich(text: &str, w: &Wd) -> bool {
    text.get(w.end as usize..).is_some_and(|r| {
        r.starts_with('-') || r.starts_with('\u{2013}') || r.starts_with('\u{2014}')
    })
}

/// Begleiterlesart (Artikel, Possessiv-, Demonstrativ- oder Indefinitpronomen) am Wort.
pub(crate) fn begleiter(w: &Wd) -> bool {
    w.an.iter().any(|a| np::begleiter_tag(&a.tag))
}

/// Schwaches Maskulinum ohne Endung nach einem maskulinen Begleiter: Fall der Regel 0005 (0001 und, seit F5c, 0006 melden ihn
/// nicht). F5c: entry of the attested data, determiner by its tags (`oblique_masculine`).
pub(crate) fn schwache_nominalform(det: &Wd, noun: &Wd) -> bool {
    weak_masculine(noun.text).is_some() && oblique_masculine(det).is_some()
}

/// Sicherer Fall der Begleiter-Nomen-Inkongruenz (GL2B-012): Genitiv Singular ohne Genitivlesart oder Pluralform nach
/// „die“ bei einem reinen maskulinen oder neutralen Nomen ohne Pluralform. Ein Bindestrich-Erstglied ist nie sicher.
/// Geschärft (GL2B-006/-012, Belege: Romanfundstellen 1826 und 1896, Lexik): nur Grundform des Nomens (keine Zinne/Zinn-
/// Fehlzuordnung), Begleiter ohne Pronomenlesart („eines“ in „für eines Sinn“), kein -nis-Nomen im Plural-Fall
/// (historisch feminine Lesart wie „die Versäumnis“).
pub(crate) fn sicherer_kopf_fall(text: &str, det: &Wd, noun: &Wd) -> bool {
    let Some((lemma, _genera)) = lemma_und_genera(noun) else {
        return false;
    };
    if !begleiter(det) || follows_bindestrich(text, noun) || noun.text != lemma {
        return false;
    }
    let dl = det.lower();
    if GEN_SIN_STARK.contains(&&*dl) {
        let keine_pronomenlesart = !det.an.iter().any(|a| a.tag.starts_with("PRO:"));
        return keine_pronomenlesart && !noun.an.iter().any(|a| a.tag.starts_with("SUB:GEN:SIN:"));
    }
    if dl == "die" {
        return det.an.iter().any(|a| a.tag.starts_with("ART:"))
            && !noun.an.iter().any(|a| a.tag.contains(":PLU:"))
            && !lemma.ends_with("nis");
    }
    false
}

/// OG-DE-KONGRUENZ-0005: schwache Maskulina ohne Endung im obliquen Singular nach einem Begleiter.
/// `before` holds the words of the sentence before this clause part (antecedent of a relative pronoun).
/// F5c (rule version 3): entries from the attested data; the determiner by its tags; an attested strong singular form is a
/// variant behind a dative or accusative determiner and stays an error behind a genitive one (both declensions take an
/// ending there); the relative reading needs a subject in the number of the final verb.
pub fn pruefe_n_deklination(ctx: &mut Ctx, ws: &[Wd], before: &[Wd]) {
    let Some(regel) = rule_index(ID_0005) else {
        return;
    };
    for j in 1..ws.len() {
        let (w, det) = (&ws[j], &ws[j - 1]);
        let Some(entry) = weak_masculine(w.text) else {
            continue;
        };
        let (lemma, form) = (entry.lemma, entry.weak);
        // B-G1b (Koordinator): Epoche 1901 meldet nur den Kernbestand; übrige Einträge sind dort stumm (historische Schwankung).
        if ctx.epoch == crate::rules::EPOCHE_1901 && !KERN_1901.contains(&lemma) {
            continue;
        }
        if w.declared
            || w.truncated
            || !w
                .an
                .iter()
                .any(|a| a.tag.starts_with("SUB:") && &*a.lemma == lemma)
        {
            continue;
        }
        // B-G1b: Nomen mit einer Neutrumlesart (das Erbe, das Junge) ist kein sicherer Maskulinfall.
        if !super::glb1b::no_neutrum(w) {
            continue;
        }
        let Some(dative_or_accusative) = oblique_masculine(det) else {
            continue;
        };
        // F5c: with an attested strong singular form the form without ending is a variant behind a dative or accusative
        // determiner („dem Nachbar“, „den Magnet“); behind a genitive one both declensions need an ending („des Nachbar“).
        if entry.strong_singular && dative_or_accusative {
            continue;
        }
        // F5c: „Herr“ directly before a capitalised word is the title of OG-DE-KONGRUENZ-0017 (glb1b.rs: „dem Herr Muster“,
        // „seinem Herr Vater“); that rule keeps the title, as on the base.
        if lemma == HERR_TITLE
            && ws.get(j + 1).is_some_and(|next| {
                next.first_upper()
                    && ctx
                        .text
                        .get(w.end as usize..next.start as usize)
                        .is_some_and(|gap| !gap.is_empty() && gap.chars().all(char::is_whitespace))
            })
        {
            continue;
        }
        // F5b (rule version 2): the form before the noun can be a relative pronoun; the noun is then the subject of the
        // relative clause in the nominative („…, den Kollege Muster empfahl“). F5c: only if the noun fits the number of the
        // verb at the end („…, den Präsident sehen.“ is no relative clause). Where the plural of the entry differs from its weak
        // form („Herr“: „Herrn“, „Herren“) the suggestion would hold in one reading only, so that case stays silent.
        if opener_readings(ctx.text, before, ws, j - 1).relative
            && (subject_fits_final_verb(ws, j - 1) || entry.plural != entry.weak)
        {
            continue;
        }
        let evidence = vec![
            ev("anchor", w.text),
            ev("expected", form),
            ev("structure", "n-deklination"),
            ev("number", "SIN"),
        ];
        ctx.push(Finding {
            rule: regel,
            start: w.start,
            end: w.end,
            insertion: NO_INSERTION,
            related: vec![(det.start, det.end)],
            repl: vec![Replacement {
                value: form.to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_SICHER,
            evidence,
        });
    }
}

/// OG-DE-KONGRUENZ-0005 has reported the noun: its finding stands on the noun alone and takes the case of the group from the
/// determiner („dem Herr“ → „Herrn“). Asked by a case rule that would report the determiner of the same group in another
/// case (OG-DE-KASUS-0036); this rule runs before the case rules of the sentence.
pub(crate) fn reports_noun(ctx: &Ctx, noun: &Wd) -> bool {
    rule_index(ID_0005).is_some_and(|rule| {
        ctx.out
            .iter()
            .any(|f| f.rule == rule && f.start == noun.start && f.end == noun.end)
    })
}

/// B-G1b (Koordinator, Epoche 1901): Kernbestand der schwachen Maskulina; nur diese Einträge melden in 1901.
const KERN_1901: &[&str] = &[
    "Mensch", "Junge", "Knabe", "Held", "Prinz", "Bär", "Nachbar", "Bauer", "Kunde", "Zeuge",
    "Affe", "Löwe", "Hase", "Ochse", "Graf", "Fürst",
];

/// B-G1b (Koordinator, Epoche 1901): Nomen mit schwacher Endung außerhalb des Kernbestands (Konsistenzregeln still).
pub(crate) fn ausserhalb_kern_1901(w: &Wd) -> bool {
    weak_masculine(w.text).is_some() && !KERN_1901.contains(&w.text)
}
