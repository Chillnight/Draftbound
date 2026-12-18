// W7-GrammatikEngine: Familie KOMMA, Komma nach einem uneingeleiteten Nebensatz OG-DE-KOMMA-0011 (M4-D13), vorbehaltlich C0.
// Normbezug: Q-N01 RW2024 § 73 E1 (Z. 13836–13846: „Finite Nebensätze ohne einleitenden Ausdruck“, Beispiel „Regnet es, bleiben
// wir im Haus.“; Z. 13789–13803: Nebensätze werden mit dem Komma abgegrenzt, mit oder ohne einleitenden Ausdruck).
// Muster (ein Teilsatz ohne Satzzeichen): Der Vordersatz beginnt mit einem finiten Verb (Verberststellung, keine Imperativlesart),
// enthält ein Subjekt und endet vor einem zweiten finiten Verb. Dieses zweite Verb (Verberststellung des Hauptsatzes) hat ein
// Subjektpronomen unmittelbar hinter sich, das mit ihm in Person und Numerus übereinstimmt. Zwischen den beiden Verben steht
// kein finites Wort und keine Konjunktion. Das Komma nach dem letzten Wort des Vordersatzes fehlt. Befund an diesem Wort.
// Beispiele: „Ist der Weg frei gehen wir los.“, „Hätte ich Zeit käme ich.“. Mehrdeutigkeit (kein eindeutiges Verb- oder
// Subjektmuster) führt zu keinem Befund. Komplexität je Teilsatz O(w) mit höchstens zehn betrachteten Positionen.
// GL-2a (Glossarzeile 14.09, Ergänzung): zweites Muster „Objektsatz ohne Einleitung nach einem Verb des Meinens oder Sagens“
// (Verbzweit, z. B. „Er sagt er kommt morgen.“), Befund am Verb des Sagens. Grundnorm Q-N01 RW2024 § 73 E1 (Z. 13846–13854)
// und § 70 (3) (Z. 12611–12614). Die Regel-ID bleibt OG-DE-KOMMA-0011 (keine Umdeutung, Regelversion 1).
use super::hilfe;
use super::liste_m3 as m3;
use super::{finding_word, Part};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub const ID_0011: &str = "OG-DE-KOMMA-0011";
/// Konfidenz (Tausendstel): 900 (GLP1-024, § 73 E1: „Regnet es, bleiben wir im Haus.“; Verberststellung ohne Komma).
const KONF_0011: u16 = 900;
/// Konfidenz des Objektsatzmusters (GLP1-023, § 70 (3): „Sie wird sagen, Anna war an allem schuld.“): 900.
const KONF_OBJEKTSATZ: u16 = 900;
/// Höchstens so viele Wörter zählt der Vordersatz (Vorsicht vor langen Fehlfunden).
const MAX_VORDERSATZ: usize = 8;

/// Prüft jeden Teilsatz (ohne direkte Rede) auf einen verberststellten Vordersatz ohne Komma. O(w) je Teilsatz.
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    for t in parts {
        if t.rede || t.words.len() < 4 {
            continue;
        }
        pruefe(ctx, t.words);
        pruefe_objektsatz(ctx, t.words);
    }
}

/// GL-2a (Glossarzeile 14.09): Ein Teilsatz beginnt mit dem Subjekt (Pronomen im Nominativ oder Nominalphrase), dann folgt ein
/// finites Verb des Meinens oder Sagens (liste_m3::objektsatz_verb) in Verbzweitstellung. Danach beginnt ein Subjektpronomen im
/// Nominativ, das mit dem nächsten finiten Verb in Person und Numerus übereinstimmt. Der Teilsatz ist ungeteilt (kein Komma).
/// Befund am Verb des Sagens: das Komma hinter dem Verb fehlt. Mehrdeutigkeit (Verbletztstellung, Nominalsubjekt im
/// Objektsatz, Dativ- oder Akkusativobjekt, Verb nicht in der Liste) führt zu keinem Befund. O(w).
fn pruefe_objektsatz(ctx: &mut Ctx, w: &[Wd]) {
    for h in 1..=2 {
        let (Some(verb), Some(subjekt), Some(hauptverb)) = (w.get(h), w.get(h + 1), w.get(h + 2))
        else {
            return;
        };
        if !hilfe::finit(verb)
            || !verb
                .an
                .iter()
                .any(|a| tags::finite(&a.tag).is_some() && m3::objektsatz_verb(&a.lemma))
        {
            continue;
        }
        let vorne_subjekt = hilfe::np_end(w, 0) == Some(h)
            || (h == 1 && w.first().is_some_and(hilfe::nominativ_pronomen));
        if !vorne_subjekt {
            continue;
        }
        let Some(personen) = hilfe::subjektpronomen(subjekt) else {
            continue;
        };
        if !hilfe::nominativ_pronomen(subjekt) || !hilfe::only_verb(hauptverb) {
            continue;
        }
        if !personen
            .iter()
            .any(|(p, n)| hilfe::verb_with(hauptverb, *p, n))
        {
            continue;
        }
        let evidence = vec![
            ev("anchor", verb.text),
            ev("pronoun", subjekt.text),
            ev("verb", hauptverb.text),
            ev("expected", "comma"),
            ev("structure", "objektsatz"),
        ];
        finding_word(ctx, ID_0011, verb, KONF_OBJEKTSATZ, evidence);
        return;
    }
}

fn pruefe(ctx: &mut Ctx, w: &[Wd]) {
    let Some(v0) = w.first() else { return };
    // Ein Imperativ am Anfang ist ausgeschlossen, außer ein Subjektpronomen folgt: dann ist die finite Lesart gemeint.
    let follows_pronomen = w.get(1).is_some_and(hilfe::nominativ_pronomen);
    if !hilfe::finit(v0) || (hilfe::imperativ(v0) && !follows_pronomen) {
        return;
    }
    for k in 2..w.len().saturating_sub(1) {
        if k > MAX_VORDERSATZ + 1 {
            break;
        }
        // w[k-1] gehört zum Vordersatz w[1..k]: kein finites Wort und keine Konjunktion darin.
        let Some(vorletztes) = w.get(k - 1) else {
            break;
        };
        if hilfe::finit(vorletztes) || vorletztes.an.iter().any(|a| a.tag.starts_with("KON")) {
            break;
        }
        let (Some(hauptverb), Some(subjekt)) = (w.get(k), w.get(k + 1)) else {
            break;
        };
        if !hilfe::finit(hauptverb) {
            continue;
        }
        let Some(personen) = hilfe::subjektpronomen(subjekt) else {
            continue;
        };
        if !hilfe::nominativ_pronomen(subjekt) {
            continue;
        }
        if !personen
            .iter()
            .any(|(p, n)| hilfe::verb_with(hauptverb, *p, n))
        {
            continue;
        }
        let Some(vordersatz) = w.get(1..k) else {
            continue;
        };
        if !vordersatz_hat_subjekt(vordersatz) {
            continue;
        }
        // QG3: „Wehe du lachst, …“: Der Nebensatz beginnt mit „wehe“ (eine Drohformel, deren Nebensatz direkt dahinter folgt); das Komma
        // gehört hinter „wehe“, nicht hinter das Pronomen. Der Vorschlag steht deshalb am Wort „wehe“.
        let ziel = if v0.lower() == "wehe" { v0 } else { vorletztes };
        let evidence = vec![
            ev("anchor", ziel.text),
            ev("verb", hauptverb.text),
            ev("pronoun", subjekt.text),
            ev("expected", "comma"),
            ev("structure", "verb-first"),
        ];
        finding_word(ctx, ID_0011, ziel, KONF_0011, evidence);
        return;
    }
}

/// Der Vordersatz hat ein Subjekt: ein Subjektpronomen im Nominativ oder ein Artikel im Nominativ.
fn vordersatz_hat_subjekt(ws: &[Wd]) -> bool {
    ws.iter().any(|x| {
        (hilfe::subjektpronomen(x).is_some() && hilfe::nominativ_pronomen(x))
            || nominativ_artikel(x)
    })
}

/// Artikel oder Possessivbegleiter mit einer Nominativlesart.
fn nominativ_artikel(x: &Wd) -> bool {
    hilfe::artikel(x) && hilfe::pairs(x).iter().any(|(k, _)| *k == "NOM")
}
