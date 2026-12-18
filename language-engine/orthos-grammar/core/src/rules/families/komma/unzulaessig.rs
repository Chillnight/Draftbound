// W7-GrammatikEngine: Familie KOMMA, unzulässiges Komma OG-DE-KOMMA-0012 (M4-D13), vorbehaltlich C0.
// Normbezug: Q-N01 RW2024 § 70 (Z. 12476–12486: das Komma zeigt strukturelle Erweiterungen an; ohne Erweiterung steht kein Komma),
// § 71 E1 (Z. 12822: zwischen den Bestandteilen einer Reihung mit wiederholbarer Konjunktion (Typ und, oder) steht kein Komma).
// Ausnahmen nach § 71 E2 (Z. 12934): vor aber, doch, jedoch, sondern steht das Komma; sie sind hier nie betroffen.
// Teilzweig (a) Subjekt–Prädikat: Der erste Teilsatz ist eine Nominalphrase mit Artikel im Nominativ, danach Komma und das finite
// Verb der 3. Person im gleichen Numerus. Befund am Komma (Löschvorschlag).
// Teilzweig (b) Phrasenreihung: Ein Komma steht vor „und“ oder „oder“, die danach eine reine Nominalphrase ohne finites Verb
// einleiten (kein Satz wird verbunden), und die Phrase vor dem Komma hat kein finites Verb. Befund am Komma (Löschvorschlag).
// Ausgenommen sind Ellipsen und Satzreihungen (finites Verb auf einer Seite), Zusätze wie „und zwar“ und jeder Fall mit
// Mehrdeutigkeit.
// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0: Die Regel gilt nur nach heutiger Schreibung (epoche_modern in check).
// Komplexität je Satz O(W).
use super::hilfe;
use super::liste_m3 as m3;
use super::Part;
use crate::contract::{Boundary, Segmentation};
use crate::rules::tags;
use crate::rules::{epoche_modern, ev, Ctx};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub const ID_0012: &str = "OG-DE-KOMMA-0012";
// GLP1-025 (Subjekt–Prädikat-Komma, § 70 (1)): 900. GLP1-026 (Phrasenreihung, § 71 E1): 900 bei zwei Gliedern, bei mehr als zwei
// Gliedern 820 (Kennung; Erkennung der Reihung nicht sicher, § 71 E3).
// F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0: die Epoche schaltet die Regel in check() ab, nicht die Konfidenz.
const KONF_0012_SUBJEKT: u16 = 900;
const KONF_0012_ZWEI: u16 = 900;
const KONF_0012: u16 = 820;

/// Prüft den Satz auf unzulässige Kommas nach Teilzweig (a) und (b). O(W).
pub fn check(ctx: &mut Ctx, seg: &Segmentation, parts: &[Part]) {
    // F2-10a umgesetzt (Arbeitskopie) – vorbehaltlich C0: außer modern schweigt die Regel vollständig.
    if !epoche_modern(ctx) {
        return;
    }
    subjekt_praedikat(ctx, seg, parts);
    phrasenreihung(ctx, seg, parts);
}

/// Teilzweig (a): Komma zwischen einer Subjekt-Nominalphrase mit Artikel und dem finiten Verb der 3. Person.
fn subjekt_praedikat(ctx: &mut Ctx, seg: &Segmentation, teile: &[Part]) {
    let (Some(t1), Some(t2)) = (teile.first(), teile.get(1)) else {
        return;
    };
    if t1.boundary != Boundary::Comma || t1.rede || t2.rede {
        return;
    }
    let np = &t1.words;
    if hilfe::np_end(np, 0) != Some(np.len()) {
        return;
    }
    let Some(erstes) = np.first() else { return };
    if !hilfe::artikel(erstes) {
        return;
    }
    let mut nominativ: Vec<&str> = Vec::new();
    for (k, n) in hilfe::np_pairs(np, 0, np.len()) {
        if k == "NOM" && !nominativ.contains(&n) {
            nominativ.push(n);
        }
    }
    // Mehrdeutigkeit: genau ein Numerus im Nominativ.
    let [numerus] = nominativ.as_slice() else {
        return;
    };
    let numerus: &str = numerus;
    let Some(verb) = t2.words.first() else { return };
    if !hilfe::only_verb(verb) || !hilfe::verb_3(verb, numerus) {
        return;
    }
    // Einschub mit Verb des Sagens („Der Mann, sagte er kommt“): das Komma vor dem Einschub ist richtig (Befund 0008).
    let insertion = t2.words.get(1).is_some_and(hilfe::nominativ_pronomen)
        || verb
            .an
            .iter()
            .any(|a| m3::sprechverb(&a.lemma) && tags::finite(&a.tag).is_some());
    if insertion {
        return;
    }
    let Some(komma) = seg.tokens.get(t1.ende as usize) else {
        return;
    };
    let Some(head) = np.last() else { return };
    let evidence = vec![
        ev("anchor", head.text),
        ev("verb", verb.text),
        ev("expected", "none"),
        ev("structure", "subject-predicate"),
        ev("number", numerus),
    ];
    hilfe::finding_remove(ctx, ID_0012, komma, KONF_0012_SUBJEKT, evidence);
}

/// Teilzweig (b): Komma vor „und“ oder „oder“ in einer Reihung von Wortgruppen ohne finites Verb.
fn phrasenreihung(ctx: &mut Ctx, seg: &Segmentation, teile: &[Part]) {
    for k in 0..teile.len().saturating_sub(1) {
        let (Some(a), Some(b)) = (teile.get(k), teile.get(k + 1)) else {
            continue;
        };
        // Teilzweig (b) wie bisher: nur die Reihung am Satzende. Die Reihung im Satzinneren wurde gemessen und verworfen: von 31 Befunden
        // auf den Romanen waren rund 24 Hauptsatzreihungen mit richtigem Komma (Befund 2026-10-21).
        if a.boundary != Boundary::Comma || a.rede || b.rede || b.boundary != Boundary::SentenceEnd
        {
            continue;
        }
        let bw = &b.words;
        let Some(konj) = bw.first() else { continue };
        if !(konj.text == "und" || konj.text == "oder")
            || !konj.an.iter().any(|x| x.tag.starts_with("KON:NEB"))
        {
            continue;
        }
        // Nach der Konjunktion nur eine Nominalphrase (ohne Zusatzwörter wie „zwar“) und kein finites Verb.
        if hilfe::np_end(bw, 1) != Some(bw.len()) || bw.iter().skip(1).any(hilfe::finit) {
            continue;
        }
        // Vor dem Komma eine Phrase ohne finites Verb (keine Satzreihung und keine Ellipse).
        if a.words.is_empty() || a.words.iter().any(hilfe::finit) {
            continue;
        }
        let Some(komma) = seg.tokens.get(a.ende as usize) else {
            continue;
        };
        let Some(anker) = a.words.last() else {
            continue;
        };
        let evidence = vec![
            ev("anchor", anker.text),
            ev("conjunction", konj.text),
            ev("expected", "none"),
            ev("structure", "phrase-coordination"),
        ];
        // GLP1-026: zwei Glieder (kein weiteres Komma davor) = eindeutige Reihung.
        let two = !(k >= 1
            && teile
                .get(k - 1)
                .is_some_and(|v| v.boundary == Boundary::Comma));
        if two {
            hilfe::finding_remove(ctx, ID_0012, komma, KONF_0012_ZWEI, evidence);
        } else {
            // GLP1-026 (Runde 2): bei mehr als zwei Gliedern ist die Reihung nicht sicher erkannt (§ 71 E3): Option, kein Fehler.
            hilfe::finding_remove_kind(
                ctx,
                ID_0012,
                komma,
                KONF_0012,
                evidence,
                crate::contract::Kind::Option,
            );
        }
    }
}
