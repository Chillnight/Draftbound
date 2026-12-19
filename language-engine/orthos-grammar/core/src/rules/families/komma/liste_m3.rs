// W7-GrammatikEngine: Geschlossene Listen der Teilaufgabe M3-D7 (Familie KOMMA), vorbehaltlich C0. Jede Liste nennt im
// Kopf ihre Grundlage. Grundnorm: Q-N01 RW2024 § 73 E1 (Textauszug Z. 13788–13830: finite Nebensätze mit und ohne
// einleitenden Ausdruck werden mit dem Komma abgegrenzt; Z. 13874–13880: infinite Nebensätze ohne einleitenden Ausdruck
// hängen von Verben, Nomen, Adjektiven oder Korrelaten bzw. Verweiswörtern ab und werden mit Komma abgegrenzt).
// Einträge ohne eigene Fundstelle im Textauszug sind selbst gebildete Klassen; sie stehen im BERICHT (Abschnitt 1).
// Keine Valenz- oder Historikdaten (PM N-9). Komplexität: O(Listenlänge), je Abfrage O(1) über matches!.

/// Einleitende Konjunktionen (Nebensatz mit einleitendem Ausdruck). Grundnorm § 73 E1 (Z. 13788–13830). Die Lesart
/// (Konjunktion, KON:UNT) prüft der Aufrufer am Wort; „damit“ hat daneben die Pronominaladverblesart, die ohne
/// verbletzten Nebensatz nicht trägt (siehe BERICHT). Nicht aufgenommen sind „als“, „bis“, „da“, „seit“ und „während“:
/// ihre Präposition- und Vergleichs- bzw. Lokallesarten erzeugten im Romankorpus Fehlalarme (Vergleich „mehr einer
/// Kirche als einem Tummelplatz … glich“); ihre Nebensätze bleiben Sache der D1-Regeln und sind nicht Teil von M3-D7.
pub fn einleitende_konjunktion(s: &str) -> bool {
    matches!(
        s,
        "bevor"
            | "damit"
            | "dass"
            | "daß"
            | "ehe"
            | "falls"
            | "indem"
            | "nachdem"
            | "ob"
            | "obgleich"
            | "obschon"
            | "obwohl"
            | "seitdem"
            | "sobald"
            | "sodass"
            | "sofern"
            | "solange"
            | "weil"
            | "wenn"
            | "wenngleich"
    )
}

/// Verben des Sagens, Wissens und Fragens (Lemma). Nach ihnen steht ein indirekter Fragesatz mit Fragewort. Eigene
/// Klasse; Grundnorm § 73 E1 (Z. 13788–13830, finiter Nebensatz mit einleitendem Ausdruck). Kein Einzelbeleg im Auszug.
pub fn fragegebend(lemma: &str) -> bool {
    matches!(
        lemma,
        "ahnen"
            | "bedenken"
            | "beschreiben"
            | "berichten"
            | "erfahren"
            | "erklären"
            | "erraten"
            | "erzählen"
            | "fragen"
            | "herausfinden"
            | "klären"
            | "mitteilen"
            | "prüfen"
            | "sagen"
            | "überlegen"
            | "verraten"
            | "verstehen"
            | "wissen"
            | "zeigen"
    )
}

/// F14-K (OG-DE-KOMMA-0004 version 5): verbs before an indirect question beyond `fragegebend` (lemma). Source: the matrix verbs of the
/// rule RK-E-034 (zeichen/e_regeln.rs MATRIX_FRAGE) that `fragegebend` lacks (`sehen`, `merken`, `vergessen`, `entscheiden`, `erinnern`),
/// and `hören`, `bemerken` (the plan of F12). Read only by konjunktion.rs `fragegebend_links_f14`, whose findings carry the conditions of the
/// new branch; `fragegebend` stays as it is.
pub fn fragegebend_added(lemma: &str) -> bool {
    matches!(
        lemma,
        "sehen" | "hören" | "merken" | "bemerken" | "vergessen" | "entscheiden" | "erinnern"
    )
}

/// Wörter, die zwischen einem fragegebenden Verb und dem Fragewort stehen dürfen (Reflexiv- und Dativpronomen,
/// Negation, Gradpartikeln). Eigene Liste ohne Belegpflicht: sie lässt nur die Lücke zu, erzeugt keinen Befund.
/// GL-2a (Glossarzeile 12.17): Akkusativpronomen (mich, dich, ihn, es, sie) ergänzt, z. B. „Er fragte mich wo ich wohne.“.
/// Diese Ergänzung ist eine selbst gebildete Klasse ohne Fundstelle im Textauszug (BERICHT, Abschnitt Listen).
pub fn between_fragewort(s: &str) -> bool {
    matches!(
        s,
        "auch"
            | "dich"
            | "doch"
            | "eben"
            | "es"
            | "euch"
            | "gerade"
            | "genau"
            | "ihn"
            | "ihm"
            | "ihnen"
            | "immer"
            | "ja"
            | "mich"
            | "mir"
            | "nicht"
            | "nie"
            | "noch"
            | "nun"
            | "nur"
            | "schon"
            | "sich"
            | "sie"
            | "uns"
            | "dir"
    )
}

/// Verben des Sagens als Trägerverb direkter Rede (Lemma). Grundnorm § 79 E1 (Z. 15870–15940: Trägersätze mit
/// „versicherte“, „rief“, „fragte“ und „sagte“ als Beispiele). Die übrigen Lemmata gehören derselben Klasse an.
pub fn sprechverb(lemma: &str) -> bool {
    matches!(
        lemma,
        "antworten"
            | "befehlen"
            | "bemerken"
            | "bitten"
            | "entgegnen"
            | "ergänzen"
            | "erklären"
            | "erwidern"
            | "fragen"
            | "fügen"
            | "flüstern"
            | "meinen"
            | "murmeln"
            | "rufen"
            | "sagen"
            | "schreien"
            | "seufzen"
            | "sprechen"
            | "versichern"
            | "wiederholen"
    )
}

/// F14-K (OG-DE-KOMMA-0006 version 5): verbs of the voice as the carrier of direct speech (lemma). Closed by its source: the past forms of
/// the dialogue rule DB-DE-DIALOG-0001 (additional-rules.mjs) whose lemma `sprechverb` lacks; all seven are verbs of saying of the product's
/// own list DIALOG_VERBS (analysis/alternatives/dialog-verb-nuances.mjs, groups low and feeling). They keep every condition of a full verb
/// (rede.rs) and report at the level of the list verbs: a choice of level, not of the norm (RW 2024 § 79 (1)).
pub fn voice_verb(lemma: &str) -> bool {
    matches!(
        lemma,
        "raunen" | "stammeln" | "zischen" | "hauchen" | "knurren" | "brummen" | "lachen"
    )
}

/// Verben des Meinens und Sagens, nach denen ein uneingeleiteter Objektsatz mit Verbzweitstellung steht (GL-2a, Glossarzeile
/// 14.09, OG-DE-KOMMA-0011). Grundnorm § 73 E1 (Z. 13846–13854: „Früher dachte man, die Erde sei eine Scheibe.“) und § 70 (3)
/// (Z. 12611–12614: „Sie wird sagen, Anna war an allem schuld.“). Geschlossene, selbst gebildete Klasse.
pub fn objektsatz_verb(lemma: &str) -> bool {
    matches!(
        lemma,
        "behaupten"
            | "befürchten"
            | "denken"
            | "finden"
            | "glauben"
            | "hoffen"
            | "meinen"
            | "sagen"
            | "versichern"
            | "vermuten"
    )
}

/// Verweiswörter (Korrelate) für einen nachfolgenden infiniten Nebensatz. Grundnorm § 73 E1 (Z. 13874–13880: Abhängigkeit
/// von Korrelaten bzw. Verweiswörtern im übergeordneten Satz). „es“ zählt nur mittig im Satz (nicht am Satzanfang).
pub fn verweiswort(s: &str) -> bool {
    matches!(
        s,
        "daran"
            | "darauf"
            | "darin"
            | "dafür"
            | "dagegen"
            | "darüber"
            | "davon"
            | "dazu"
            | "hierauf"
            | "hierzu"
            | "es"
    )
}
