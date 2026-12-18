// W7-GrammatikEngine: Familie KOMMA, Anredekomma OG-DE-KOMMA-0010 (M4-D13), vorbehaltlich C0.
// Normbezug: Q-N01 RW2024 § 72 E2 (Z. 13210–13218: Ausdrücke mit besonderer kommunikativer Funktion, z. B. Anreden und Ausrufe,
// sind Zusätze und werden mit Komma abgegrenzt; Beispiele „Kinder, hört doch mal zu.“ und „Klaus, kommst du mit ins Kino?“).
// Muster am Satzanfang (erster Teilsatz, kein Komma davor):
// A: „Lieber/Liebe/Lieben“ + Eigenname + Subjektpronomen (wir, ich, du, ihr). Befund hinter dem Namen.
// B: Eigenname + Imperativ (Typ „Anna komm her!“). Der Imperativ hat keine Lesart der 3. Person; Befund hinter dem Namen.
// C: „Liebe“ + Substantiv im Plural + Imperativ (Typ „Liebe Kinder hört zu“). Befund hinter dem Substantiv.
// D (GL-2a, Glossarzeile 14.18, Ergänzung): Grußwort (hallo, hi, hey, servus, moin) + Eigenname + Subjektpronomen (Typ „Hallo Tom
// du kommst mit.“). Geschlossene Grußliste; Befund hinter dem Namen. Ergänzung zur Regel A, dieselbe Regel-ID.
// Die Regel verlangt die Anrede am Satzanfang; Anreden am Satzende und Anreden mit Komma davor bleiben ohne Befund.
// Komplexität je Satz O(1) auf den ersten drei Wörtern des ersten Teilsatzes.
use super::hilfe;
use super::lowercase;
use super::{finding_word_related, Part};
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub const ID_0010: &str = "OG-DE-KOMMA-0010";
/// Konfidenz (Tausendstel): Anrede mit eindeutigem Muster, Certain (900).
const KONF_0010: u16 = 900;

/// Prüft den ersten Teilsatz des Satzes auf eine Anrede ohne Komma. O(1).
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    let Some(t) = parts.first() else { return };
    if t.rede {
        return;
    }
    let w = &t.words;
    if let (Some(a), Some(b), Some(c)) = (w.first(), w.get(1), w.get(2)) {
        if ist_lieb(a) && hilfe::eigenname(b) && pronomen_anrede(c) {
            finding(ctx, b, c, "pronoun");
            return;
        }
        if is_greeting(a) && hilfe::eigenname(b) && pronomen_anrede(c) {
            finding(ctx, b, c, "greeting");
            return;
        }
        let plural = hilfe::substantiv(b)
            && b.an
                .iter()
                .any(|x| x.tag.starts_with("SUB:") && hilfe::numerus_from(&x.tag) == Some("PLU"));
        if ist_lieb(a) && plural && hilfe::imperativ(c) && !hilfe::verb_3(c, "PLU") {
            finding(ctx, b, c, "address-noun");
            return;
        }
    }
    // Name + Imperativ. Ein elidiertes Verb („überspring’ ich“) oder ein folgendes Subjektpronomen zeigen ein Vorfeld-Objekt
    // statt einer Anrede; dann bleibt es ohne Befund.
    if let (Some(a), Some(b)) = (w.first(), w.get(1)) {
        let follows_subjekt = w.get(2).is_some_and(hilfe::nominativ_pronomen);
        if hilfe::eigenname(a)
            && hilfe::only_verb(b)
            && hilfe::imperativ(b)
            && !b.elided
            && !follows_subjekt
            && !hilfe::verb_3(b, "SIN")
        {
            finding(ctx, a, b, "imperative");
        }
    }
}

/// Anredeadjektiv „lieb“ mit Großschreibung oder Kleinschreibung (Lesart Adjektiv).
fn ist_lieb(w: &Wd) -> bool {
    !w.declared
        && matches!(
            &*lowercase(w.text),
            "lieber" | "liebe" | "lieben" | "liebes" | "lieb"
        )
        && w.an
            .iter()
            .any(|x| x.tag.starts_with("ADJ") || x.tag.ends_with(":ADJ"))
}

/// Grußwort, das einen Namen als Anrede einleitet (GL-2a, Glossarzeile 14.18). Geschlossene Liste, keine Lesart prüfen.
fn is_greeting(w: &Wd) -> bool {
    !w.declared
        && matches!(
            &*lowercase(w.text),
            "hallo" | "hi" | "hey" | "servus" | "moin"
        )
}

/// Subjektpronomen der Anrede: wir, ich, du, ihr (Nominativlesart).
fn pronomen_anrede(w: &Wd) -> bool {
    !w.declared && matches!(w.text, "wir" | "ich" | "du" | "ihr") && hilfe::nominativ_pronomen(w)
}

/// Befund hinter dem Anredewort (Eigenname oder Substantiv). `trigger` ist das Wort hinter der Anrede (Imperativ oder Pronomen), das die
/// Lesart entscheidet; es steht als verwandte Stelle im Befund (QG5 M2, Version 3), damit ein Rechtschreibbefund auf diesem Wort den
/// Folgefehler auflöst (engine.mjs, resolveFollowUpFindings).
fn finding(ctx: &mut Ctx, anker: &Wd, trigger: &Wd, kind: &str) {
    let evidence = vec![
        ev("anchor", anker.text),
        ev("verb", trigger.text),
        ev("expected", "comma"),
        ev("structure", kind),
    ];
    finding_word_related(ctx, ID_0010, anker, &[trigger], KONF_0010, evidence);
}
