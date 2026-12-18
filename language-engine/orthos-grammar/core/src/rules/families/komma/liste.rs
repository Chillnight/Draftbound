// W7-GrammatikEngine: Geschlossene Listen und Kongruenzregeln der Familie KOMMA (Owner M2-D4, Erweiterung M2-D4b),
// vorbehaltlich C0. Jeder Listeneintrag nennt seinen Normbezug (Q-N01 = Amtliches Regelwerk 2024, Textauszug; Fundstellen
// im BERICHT der Aufgabe M2-D4b). Keine Valenz- oder Historikdaten (PM N-9). Relativpronomen sind im Woerterbuch nicht
// als solche getaggt (nur ART, PRO:DEM, PRO:PER, fuer welch- PRO:RIN); deshalb prueft diese Datei Form und Kongruenz.
// Komplexitaet: O(1) je Form bzw. Verbform, nomen_lesarten O(K) mit K Analysen (K <= 64).
use crate::rules::words::{An, Wd};

/// Relativpronomen-Formen in Kleinschreibung (geschlossene Liste; Kasus bestimmt der Teilsatz, nicht die Form).
/// Normbezug: Q-N01 § 73 E1 (Relativsatz mit Komma, Textauszug Z. 13788–13905).
pub fn is_relativform(s: &str) -> bool {
    matches!(
        s,
        "das"
            | "dem"
            | "den"
            | "denen"
            | "der"
            | "deren"
            | "dessen"
            | "die"
            | "welche"
            | "welchem"
            | "welchen"
            | "welcher"
            | "welches"
    )
}

/// Kongruenz eines Relativpronomens mit Numerus und Genus des Bezugsnomens. Die Paradigmen folgen der
/// Flexion des Relativpronomens (Genus und Numerus, nicht der Kasus). Bei Plural ist das Genus ohne Belang ("-").
pub fn rel_fits(form: &str, num: &str, gen: &str) -> bool {
    let plural = num == "PLU";
    let sin = num == "SIN";
    match form {
        "der" | "welcher" => sin && (gen == "MAS" || gen == "FEM"),
        "die" | "welche" | "deren" => plural || (sin && gen == "FEM"),
        "das" | "welches" => sin && gen == "NEU",
        "dem" | "dessen" | "welchem" => sin && (gen == "MAS" || gen == "NEU"),
        "den" | "welchen" => plural || (sin && gen == "MAS"),
        "denen" => plural,
        _ => false,
    }
}

/// Kongruenzlesarten des Bezugsnomens: Numerus und Genus je Analyse (Plural: Genus "-"). Alle Analysen muessen
/// Substantive mit eindeutigem Numerus sein, im Singular ausserdem mit Genus; sonst None (dann kein Befund).
/// Komplexitaet O(K).
pub fn nomen_lesarten(w: &Wd) -> Option<Vec<(&'static str, &'static str)>> {
    if w.declared || w.elided || w.an.is_empty() {
        return None;
    }
    lesarten_from(&w.an)
}

/// Kongruenzlesarten aus einer Analyseliste (Paket 10, Punkt 5: Bezugsnomen ohne eigene Kleinschreib-Analyse, siehe relativ.rs).
pub fn lesarten_from(an: &[An]) -> Option<Vec<(&'static str, &'static str)>> {
    let mut out: Vec<(&'static str, &'static str)> = Vec::new();
    for a in an {
        let mut parts = a.tag.split(':');
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Bezugsnomen mit Nicht-Substantiv-Lesart ist mehrdeutig; kein eindeutiger Relativbezug.
        if parts.next() != Some("SUB") {
            return None;
        }
        let _kasus = parts.next()?;
        let num: &'static str = match parts.next()? {
            "SIN" => "SIN",
            "PLU" => "PLU",
            _ => return None,
        };
        let gen: &'static str = match (num, parts.next()) {
            ("SIN", Some("MAS")) => "MAS",
            ("SIN", Some("FEM")) => "FEM",
            ("SIN", Some("NEU")) => "NEU",
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Singular ohne eindeutiges Genus: keine sichere Kongruenzlesart.
            ("SIN", _) => return None,
            _ => "-",
        };
        if !out.contains(&(num, gen)) {
            out.push((num, gen));
        }
    }
    Some(out)
}

/// Verben, die mit einem zu-Infinitiv ein mehrteiliges Praedikat bilden (Q-N01 § 73 E4, Textauszug Z. 14050–14112):
/// kein Komma. Die Beispiele des Auszugs nennen brauchen, scheinen, pflegen, gelten (gilt es zu) und wissen.
/// drohen steht in der Aufgabenvorgabe M2-D4 §4, ohne Fundstelle im Textauszug; konservativ ausgeschlossen.
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): drohen + zu (Er droht zu fallen) ist mehrteiliges Praedikat; ein Komma wuerde es trennen.
// RA (Fachurteil G27, Liste verbgruppe E4 je Verb): haben, sein, verstehen ergänzt; bekommen nur mit essen/trinken/sehen/hören
// (siehe infinitiv.rs, mehrteilig_bekommen). versuchen, wagen, beginnen sind nur verbfinal E4 und stehen daher nicht hier.
pub fn mehrteilig_e4(lemma: &str) -> bool {
    matches!(
        lemma,
        "brauchen"
            | "drohen"
            | "gelten"
            | "haben"
            | "pflegen"
            | "scheinen"
            | "sein"
            | "verstehen"
            | "wissen"
    )
}

/// Kopula nach dem Pronomen („das war“, „der ist“): Demonstrativpraedikat statt Relativsatz (Vorgabe M2-D4; der
/// Auszug enthaelt keine Fundstelle, die Regel ist eine konservative Mehrdeutigkeitsregel).
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Kopula direkt nach dem Pronomen (das war) ist Demonstrativpraedikat, kein Relativsatz.
pub fn kopula(lemma: &str) -> bool {
    matches!(lemma, "bleiben" | "sein" | "werden")
}

/// Verben, die einen Infinitiv ohne zu regieren (Verbgruppe mit dem Relativverb). Vorgabe M2-D4, konservativ.
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Verbgruppenverb (hoeren, lassen): ein Infinitiv davor gehoert zur Verbgruppe, nicht zum Relativverb.
pub fn verbgruppe(lemma: &str) -> bool {
    matches!(
        lemma,
        "helfen" | "hoeren" | "hören" | "lassen" | "lernen" | "sehen"
    )
}

/// Funktionsverbgefuege („Miene machen“, „Raum machen“): der Infinitiv ist Teil des Gefuges, das Komma ist nicht
/// verbindlich; kein Befund. Vorgabe M2-D4 (keine Fundstelle im Textauszug).
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Funktionsgefuege (Raum machen): der Infinitiv gehoert zum Gefuege, Komma nicht verbindlich.
pub fn funktionsverb(lemma: &str) -> bool {
    matches!(lemma, "machen")
}

/// Verben mit struktureller Mehrdeutigkeit (Q-N01 2.5.5, Textauszug Z. 14542–14597): Ob ein Komma steht, ist nicht
/// entscheidbar; kein Befund. Die Liste des Auszugs ist mit „z. B.“ offen; hier steht nur der genannte Bestand.
pub fn ambiguous_2_5_5(lemma: &str) -> bool {
    // RA: versuchen und wagen sind in Verbzweit nicht E4 (nur verbfinal); siehe infinitiv.rs, sicher_verb.
    matches!(
        lemma,
        "beabsichtigen" | "erlauben" | "gestatten" | "probieren" | "versprechen"
    )
}

/// Modalitaetsverb-Verhalten ohne Normbeleg (Abnahme M2-D4, Punkt 2): „vermögen“ verhaelt sich wie ein Modalverb
/// (mehrteiliges Praedikat). Im Textauszug Q-N01 gibt es keine Fundstelle (Stichwortsuche „vermög“: 0 Treffer);
/// deshalb konservativ ausgeschlossen, bis ein Normbeleg vorliegt.
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): vermoegen + zu verhaelt sich wie ein Modalverb (Er vermag den Weg zu finden).
pub fn ohne_beleg_ausgeschlossen(lemma: &str) -> bool {
    matches!(lemma, "vermögen" | "vermoegen")
}

/// Verben, die einen Objekt-Bezug mit zu-Infinitiv herstellen (Objektkontrolle oder Akkusativ-Objekt): kein Befund
/// fuer eine Infinitivgruppe direkt nach dem Verb, weil das Objekt zur Infinitivgruppe gehoeren kann (E2 moeglich).
/// Kein Normbeleg im Textauszug; konservativ ausgeschlossen (Vorgabe M2-D4b).
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Objektkontrollverb (bitten, lassen): das Objekt vor zu kann zur Infinitivgruppe gehoeren.
pub fn objektkontrolle(lemma: &str) -> bool {
    matches!(
        lemma,
        "auffordern"
            | "bitten"
            | "befehlen"
            | "ermahnen"
            | "ermutigen"
            | "lassen"
            | "lehren"
            | "helfen"
            | "hören"
            | "hoeren"
            | "sehen"
            | "lernen"
            | "veranlassen"
            | "zwingen"
    )
}

/// Verben mit Dativ- oder Akkusativ-Pronomen vor dem zu-Infinitiv, bei denen das Komma nach dem Objekt steht
/// (Normbeleg Q-N01 § 73 E1, Textauszug): raten („Sie riet ihm, Kontakt … aufzunehmen“, Z. 13901), verbieten
/// („Maria verbietet ihrem Sohn, nach draußen zu gehen“, Z. 13883), freuen („Es freut mich, von dir zu hören“, Z. 13947).
pub fn objekt_zu_verb(lemma: &str) -> bool {
    matches!(lemma, "freuen" | "raten" | "verbieten")
}

/// Nomen mit zu-Infinitiv-Bezug (Q-N01 § 73 E1, Textauszug Z. 13874–13880: infinite Nebensaetze ohne einleitenden
/// Ausdruck sind von Nomen abhaengig; Beispiele Z. 13913–13922: „das Glueck“, „der Wunsch“, „der Plan“).
/// Die Liste ist geschlossen; jeder Eintrag faellt unter die allgemeine Nomen-Regel des Textauszugs.
pub fn nomen_zu(lemma: &str) -> bool {
    // M3-D7 (Teilaufgabe 3): Angebot, Anweisung, Auftrag, Aufgabe, Bemühen, Bestreben, Erlaubnis, Idee, Verpflichtung und
    // Vorschlag gehören derselben Klasse an (Nomen mit Bezug auf den Infinitiv, Q-N01 § 73 E1, Z. 13874–13880). Kein
    // Einzelbeleg im Textauszug; Befund nur bei erweiterter Gruppe (BERICHT, Abschnitt 1).
    matches!(
        lemma,
        "Absicht" | "Angebot" | "Anweisung" | "Auftrag" | "Aufgabe" | "Bemühen" | "Bereitschaft" | "Bestreben" | "Chance"
            | "Entschluss" | "Erlaubnis" | "Fähigkeit" | "Gelegenheit" | "Glück" | "Idee" | "Lust" | "Möglichkeit" | "Mut"
            | "Pflicht" | "Plan" | "Recht" | "Verpflichtung" | "Versuch" | "Vorhaben" | "Vorschlag" | "Wunsch"
            // Paket 8a: Nomen des Wissens und Vorstellens (Gewissheit, Vorstellung, Erwartung, Befürchtung) nehmen einen erweiterten
            // Inhaltsinfinitiv wie „die Idee, …“; Klassenentscheidung, keine Einzelregel (siehe BERICHT, Normfrage).
            | "Befürchtung" | "Erwartung" | "Gewissheit" | "Vorstellung"
    )
}

/// Adjektive mit zu-Infinitiv-Bezug (Q-N01 § 73 E1, Textauszug Z. 13874–13880: Adjektive als Bezugswort; Beispiel
/// „Er war froh, im Bett liegen bleiben zu können“, Z. 12667–12669).
pub fn adjektiv_zu(lemma: &str) -> bool {
    matches!(
        lemma,
        "angenehm"
            | "bereit"
            | "froh"
            | "leicht"
            | "möglich"
            | "nötig"
            | "notwendig"
            | "schwer"
            | "schwierig"
            | "unmöglich"
            | "wichtig"
    )
}

/// Verben, die im Teilsatz nicht als Hauptverb fuer die Infinitivregel dienen (Mehrteiliges Praedikat, strukturelle
/// Mehrdeutigkeit, Funktionsverbgefuege, Modalitaetsverhalten ohne Beleg).
pub fn verb_excluded(lemma: &str) -> bool {
    mehrteilig_e4(lemma)
        || ambiguous_2_5_5(lemma)
        || funktionsverb(lemma)
        || ohne_beleg_ausgeschlossen(lemma)
        || phasenverb(lemma)
}

/// Phasenverben (beginnen, anfangen, fangen, aufhören, fortfahren) bilden mit dem zu-Infinitiv ein mehrteiliges
/// Praedikat nach dem E4-Prinzip (Q-N01 § 73 E4, Textauszug Z. 14050–14112). Der Auszug nennt kein Phasenverb als
/// Beispiel; die Ausschluss-Regel ist deshalb konservativ und vermerkt (D4b Fix B).
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Phasenverb + zu (Er begann den Weg zu suchen) ist mehrteiliges Praedikat; kein Komma nach dem Phasenverb.
pub fn phasenverb(lemma: &str) -> bool {
    // RA: beginnen ist nur verbfinal E4 (Fachurteil G27); in Verbzweit braucht die erweiterte Gruppe das Komma.
    matches!(
        lemma,
        "anfangen" | "aufhören" | "aufhoeren" | "fangen" | "fortfahren"
    )
}

/// Verben mit moeglichem Akkusativobjekt vor dem zu-Infinitiv (Objektkontrolle oder Verbgruppe, Komma fakultativ wie bei
/// versuchen). Vorgabe M2-D4b, konservativ; kein Normbeleg im Textauszug. Fehlalarm-Vorrang vor Recall.
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): glauben, meinen, suchen + Nominalgruppe vor zu: Objektkontrolle oder Verbgruppe, Komma fakultativ.
pub fn akk_ambiguous(lemma: &str) -> bool {
    matches!(lemma, "glauben" | "meinen" | "suchen")
}

/// Festes Gefuege mit zu-Infinitiv ohne Komma (Vorgabe M2-D4b, konservativ; kein Normbeleg im Textauszug):
/// „es steht zu hoffen“ (Idiom mit Satzadverb), „Raum machen“ (Funktionsverb), „zu verstehen geben“ (Idiom).
// HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): festes Gefuege (es steht zu hoffen, Raum machen, zu verstehen geben): Infinitiv gehoert zum Idiom.
pub fn festes_gefuege(verb: &str, inf: &str) -> bool {
    verb == "stehen" || funktionsverb(inf) || (verb == "geben" && inf == "verstehen")
}

/// Bezugsnomen des zu-Infinitivs: Nomen aus nomen_zu sowie Zeit, Grund und Hoffnung (kaum Zeit zu schlafen).
/// Ein Bezugsnomen direkt vor zu ohne Erweiterung ist kein Befund (siehe bezug_ohne_erweiterung in infinitiv.rs).
pub fn bezugsnomen(lemma: &str) -> bool {
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Zeit, Grund, Hoffnung regieren einen zu-Infinitiv; kein Textbeleg, konservativ.
    nomen_zu(lemma) || matches!(lemma, "Zeit" | "Grund" | "Hoffnung")
}
