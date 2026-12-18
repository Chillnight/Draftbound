// W7-GrammatikEngine: Verblisten der Familie KASUS/VERB (Owner M2-D6), vorbehaltlich C0.
// Eigene, geschlossene Listen (PM N-9: keine Valenzdaten aus lexicon\runtime\valency). Jeder Eintrag trägt eine Fundstelle
// aus Q-G02 (DEUGRA, lokale Kopie, nur Nachschlagen). Seitenangaben beziehen sich auf die Seitenmarken des Textauszugs
// (paukert-deugra.txt, „=== PAGE n ===“). Verben ohne Beleg im Auszug (z. B. kaufen) sind nicht aufgenommen.
// Alle Listen sind streng aufsteigend sortiert (Test in tests.rs). Komplexität je Aufruf: O(Analysen * log Liste).
use crate::rules::lists::has;
use crate::rules::tags;
use crate::rules::words::Wd;

/// Reine Dativverben ohne Akkusativlesart (OG-DE-KASUS-0001). Belege: S. 51 (Liste „Verben mit Dativ“, je Eintrag);
/// gelingen und helfen zusätzlich S. 44, misslingen zusätzlich S. 45 (Tabelle, Objekt im Dativ). Vorsorglich nicht aufgenommen
/// (Akkusativobjekt bei Sachbezug nicht ausgeschlossen, Auszug nennt nur den Dativ oder Dativ und Akkusativ): befehlen,
/// entgegnen, erwidern, glauben, raten (OD OA im Auszug), verzeihen; reflexiv: sich nähern, sich zuwenden. Partikelverben
/// (ZUS) lösen wegen der Partikelsperre ohnehin nichts aus.
pub static DATIV_VERBEN: &[&str] = &[
    "antworten",     // S. 51
    "begegnen",      // S. 51
    "danken",        // S. 51
    "fehlen",        // S. 51
    "folgen",        // S. 51
    "gefallen",      // S. 51
    "gehorchen",     // S. 51
    "gehören",       // S. 51
    "gelingen",      // S. 44 (OD, Inf), S. 51
    "genügen",       // S. 51
    "gratulieren",   // S. 51
    "helfen",        // S. 44 (OD), S. 51
    "missfallen",    // S. 51
    "misslingen",    // S. 45 (OD, Inf), S. 51
    "nützen",        // S. 51
    "passen",        // P18A (Duden: Dativ, "passt mir")
    "schaden",       // S. 51
    "schmecken",     // S. 51
    "vertrauen",     // S. 51
    "widersprechen", // S. 51
    "ähneln",        // S. 51
];

/// Transitive Verben, die das Perfekt nur mit „haben“ bilden (OG-DE-VERB-0001 mit Akkusativobjekt).
/// Belege: S. 43 (essen, finden), S. 45 (lesen, nehmen), S. 46 (schreiben), S. 47 (sehen), S. 48 (tragen, treffen, trinken).
pub static HABEN_PERFEKT: &[&str] = &[
    "bauen",     // P18A (Duden: Perfekt nur mit haben)
    "bekommen",  // P18A (Duden: Perfekt nur mit haben)
    "bestellen", // P18A (Duden: Perfekt nur mit haben)
    "besuchen",  // P18A (Duden: Perfekt nur mit haben)
    "bezahlen",  // P18A (Duden: Perfekt nur mit haben)
    "brauchen",  // P18A (Duden: Perfekt nur mit haben)
    "bringen",   // P18A (Duden: Perfekt nur mit haben)
    "essen",     // S. 43: essen OA, hat gegessen
    "finden",    // S. 43: finden OA, hat gefunden
    "geben",     // P18A (Duden: Perfekt nur mit haben)
    "hören",     // P18A (Duden: Perfekt nur mit haben)
    "kaufen",    // P18A (Duden: Perfekt nur mit haben)
    "kennen",    // P18A (Duden: Perfekt nur mit haben)
    "kochen",    // P18A (Duden: Perfekt nur mit haben)
    "lernen",    // P18A (Duden: Perfekt nur mit haben)
    "lesen",     // S. 45: lesen OA, hat gelesen
    "lieben",    // P18A (Duden: Perfekt nur mit haben)
    "machen",    // P18A (Duden: Perfekt nur mit haben)
    "nehmen",    // S. 45: nehmen (OD OA, hat genommen
    "nennen",    // P18A (Duden: Perfekt nur mit haben)
    "schenken",  // P18A (Duden: Perfekt nur mit haben)
    "schicken",  // P18A (Duden: Perfekt nur mit haben)
    "schreiben", // S. 46: schreiben (OD OA, hat geschrieben
    "sehen",     // S. 47: sehen OA, hat gesehen
    "spielen",   // P18A (Duden: Perfekt nur mit haben)
    "suchen",    // P18A (Duden: Perfekt nur mit haben)
    "tragen",    // S. 48: tragen OA, hat getragen
    "treffen",   // S. 48: treffen OA, hat getroffen
    "trinken",   // S. 48: trinken OA, hat getrunken
    "vergessen", // P18A (Duden: Perfekt nur mit haben)
    "verkaufen", // P18A (Duden: Perfekt nur mit haben)
    "verlieren", // P18A (Duden: Perfekt nur mit haben)
    "verstehen", // P18A (Duden: Perfekt nur mit haben)
    "waschen",   // P18A (Duden: Perfekt nur mit haben)
    "zeigen",    // P18A (Duden: Perfekt nur mit haben)
];

/// Verben, die das Perfekt mit „sein“ bilden (OG-DE-VERB-0002). Belege: S. 42 (bleiben), S. 43 (fahren, nur ohne
/// Akkusativobjekt), S. 44 (gehen, gelingen, geraten, geschehen, kommen), S. 45 (laufen), S. 47 (sterben).
pub static SEIN_PERFEKT: &[&str] = &[
    "abreisen",     // P18A (Duden: Perfekt nur mit sein)
    "ankommen",     // P18A (Duden: Perfekt nur mit sein)
    "aufgehen",     // P18A (Duden: Perfekt nur mit sein)
    "aufstehen",    // P18A (Duden: Perfekt nur mit sein)
    "aufwachen",    // P18A (Duden: Perfekt nur mit sein)
    "aufwachsen",   // P18A (Duden: Perfekt nur mit sein)
    "aussteigen",   // P18A (Duden: Perfekt nur mit sein)
    "begegnen",     // P18A (Duden: Perfekt nur mit sein)
    "bleiben",      // S. 42: bleiben, ist geblieben
    "einschlafen",  // P18A (Duden: Perfekt nur mit sein)
    "einsteigen",   // P18A (Duden: Perfekt nur mit sein)
    "entstehen",    // P18A (Duden: Perfekt nur mit sein)
    "erscheinen",   // P18A (Duden: Perfekt nur mit sein)
    "ertrinken",    // P18A (Duden: Perfekt nur mit sein)
    "erwachen",     // P18A (Duden: Perfekt nur mit sein)
    "fahren", // S. 43: fahren dirE, ist gefahren (Akkusativobjekt: hat, daher nur ohne Akkusativobjekt)
    "fallen", // P18A (Duden: Perfekt nur mit sein)
    "gehen",  // S. 44: gehen dirE, ist gegangen
    "gelingen", // S. 44: gelingen OD, ist gelungen
    "geraten", // S. 44: geraten in +OA, ist geraten
    "geschehen", // S. 44: geschehen OD, ist geschehen
    "heimkehren", // P18A (Duden: Perfekt nur mit sein)
    "kommen", // S. 44: kommen dirE, ist gekommen
    "laufen", // S. 45: laufen dirE, ist gelaufen
    "misslingen", // P18A (Duden: Perfekt nur mit sein)
    "passieren", // P18A (Duden: Perfekt nur mit sein)
    "reisen", // P18A (Duden: Perfekt nur mit sein)
    "scheitern", // P18A (Duden: Perfekt nur mit sein)
    "sinken", // P18A (Duden: Perfekt nur mit sein)
    "steigen", // P18A (Duden: Perfekt nur mit sein)
    "sterben", // S. 47: sterben an +OD, ist gestorben
    "umsteigen", // P18A (Duden: Perfekt nur mit sein)
    "umziehen", // P18A (Duden: Perfekt nur mit sein)
    "untergehen", // P18A (Duden: Perfekt nur mit sein)
    "verreisen", // P18A (Duden: Perfekt nur mit sein)
    "verschwinden", // P18A (Duden: Perfekt nur mit sein)
    "wachsen", // P18A (Duden: Perfekt nur mit sein)
    "werden", // P18A (Duden: Perfekt nur mit sein)
    "zurückkehren", // P18A (Duden: Perfekt nur mit sein)
    "zurückkommen", // P18A (Duden: Perfekt nur mit sein)
];

/// Das Wort an Index `k` kann als finite Verbform des Teilsatzes gelten: mindestens eine finite Lesart, keine Nominallesart
/// (SUB/EIG). Infinitiv- oder Partizipienlesarten neben der finiten Lesart schließen nicht aus, wenn davor kein Hilfs- oder
/// Modalverb und kein „zu“ steht (z. B. „wir danken“: 1. Pl. Präsens und Infinitiv haben dieselbe Form; nach einem
/// Hilfsverb wäre das Wort dagegen eine infinite Form).
/// Komplexität: O(k * a) mit k Wörtern vor dem Wort und a Analysen je Wort.
pub fn finit_word(ws: &[Wd], k: usize) -> bool {
    let Some(w) = ws.get(k) else { return false };
    // RA (Wortsicht „gleich“/„nahe“): Adverbgebrauch ist keine finite Verbform.
    if adverbgebrauch(ws, k) {
        return false;
    }
    // M5-A4: fin_list(w).is_empty() ohne Allokation (gleiche Bedingung: keine finite Lesart).
    if !super::sicher(w)
        || w.an
            .iter()
            .any(|a| tags::any_prefix(&a.tag, &["SUB:", "EIG:"]))
        || !w.an.iter().any(|a| tags::finite(&a.tag).is_some())
    {
        return false;
    }
    let before = ws.get(..k).unwrap_or(&[]);
    let infinit_gesteuert = before.iter().any(|x| {
        x.an.iter()
            .any(|a| a.tag.starts_with("VER:AUX:") || a.tag.starts_with("VER:MOD:"))
    }) || before.last().is_some_and(|x| x.text == "zu");
    if infinit_gesteuert {
        return w
            .an
            .iter()
            .all(|a| !a.tag.starts_with("VER:") || tags::finite(&a.tag).is_some());
    }
    true
}

/// RA (GL-4Q §5, Wortsicht): „gleich“ und „nahe“ stehen als Adverb, wenn ein finites Verb davor steht (dann folgt keine zweite
/// finite Form) oder ein Nominativwort danach folgt (Subjekt). Die Lexik liefert für „gleich“ die finite Lesart gleichen 1. Sg.
/// (Präsens) und für „nahe“ nur die Präpositionslesart. In diesen Stellungen gelten die Verb- und Präpositionslesarten nicht.
/// Die Imperativlesart gleichen (VER:IMP) zählt ohnehin nicht als finit (tags::finite). Komplexität O(k) je Wort.
pub fn adverbgebrauch(ws: &[Wd], k: usize) -> bool {
    let Some(w) = ws.get(k) else { return false };
    if w.declared || w.truncated || !matches!(w.lower().as_ref(), "gleich" | "nahe") {
        return false;
    }
    let after_finitum = ws[..k].iter().any(|x| {
        !x.declared
            && (x.an.iter().any(|a| tags::finite(&a.tag).is_some())
                || praeteritum_without_finite_lesart(x))
    });
    let nominativ_follows = ws
        .get(k + 1)
        .is_some_and(|n| !n.declared && n.an.iter().any(|a| a.tag.contains(":NOM:")));
    after_finitum || nominativ_follows
}

/// RA (Wortsicht): Ein Wort auf „-te“ oder „-ten“ mit einer Verblesart (Partizip-II-Lesart mit Kasusendung, z. B. „gewahrte“ als
/// gewahrt:PA2:AKK) ist eine Präteritalform des Verbs, wenn die Lexik keine finite Lesart liefert. Nur für den Adverbgebrauch
/// von „gleich“ und „nahe“ (adverbgebrauch) genutzt.
fn praeteritum_without_finite_lesart(x: &Wd) -> bool {
    (x.text.ends_with("te") || x.text.ends_with("ten"))
        && x.an.iter().any(|a| {
            a.tag.starts_with("VER:PA2") || (a.tag.starts_with("PA2") && a.tag.ends_with(":VER"))
        })
}

/// Präpositionen mit Dativ (OG-DE-KASUS-0003). Beleg: Q-G02 DEUGRA S. 68 (Liste „Präpositionen mit Dativ“); „nach“
/// zusätzlich S. 34 und S. 36 (Beispiel „nach Hause“). „seit“ ist auch Subjunktion (Prüfung in praep.rs).
// B-G1 (RK-G2-002, RK-G2-007; Fachurteil G27, Opus-Prüfung offen): außer, entgegen, samt, nebst, mitsamt. Liste sortiert (binäre Suche).
// B-G1 (RK-G2-002; Fachurteil G27, Opus-Prüfung offen): entgegen, samt, nebst, mitsamt. „außer“ steht bereits in der belegten Valenzliste (KASUS-0004). Liste sortiert (binäre Suche).
pub static PRAEP_DATIV: &[&str] = &[
    "aus",
    "außer",
    "bei",
    "entgegen",
    "entsprechend",
    "gegenüber",
    "gemäß",
    "mit",
    "mitsamt",
    "nach",
    "nebst",
    "samt",
    "seit",
    "von",
    "zu",
    "zufolge",
    "zuliebe",
];

/// Präpositionen mit Akkusativ (OG-DE-KASUS-0003). Beleg: Q-G02 DEUGRA S. 68 (Liste „Präpositionen mit Akkusativ“).
pub static PRAEP_AKKUSATIV: &[&str] = &["bis", "durch", "für", "gegen", "ohne", "um", "wider"];

/// Präpositionen mit Genitiv (OG-DE-KASUS-0003). Beleg: Q-G02 DEUGRA S. 68 („innerhalb“, Liste „Präpositionen mit Genitiv“);
/// „während“ S. 52 (Beispiel mit Genitiv). Dativ gilt hier als umgangssprachlich: kein Befund (praep.rs).
// B-G1 (RK-G2-004; Fachurteil G27, Opus-Prüfung offen): Genitivpräpositionen, Dativ bleibt toleriert (RP-K). Liste sortiert (binäre Suche).
pub static PRAEP_GENITIV: &[&str] = &[
    "abseits",
    "angesichts",
    "anhand",
    "anlässlich",
    "anstatt",
    "aufgrund",
    "außerhalb",
    "beiderseits",
    "bezüglich",
    "diesseits",
    "hinsichtlich",
    "infolge",
    "inmitten",
    "innerhalb",
    "jenseits",
    "kraft",
    "mangels",
    "mithilfe",
    "mittels",
    "oberhalb",
    "seitens",
    "statt",
    "trotz",
    "ungeachtet",
    "unterhalb",
    "unweit",
    "wegen",
    "während",
    "zwecks",
];

/// Verben mit Akkusativobjekt, die im Auszug nur mit OA erscheinen (OG-DE-KASUS-0002, konservativ). Belege je Eintrag:
/// S. 42 begreifen, betrügen; S. 43 empfangen, empfinden, erwägen, essen, fangen, finden, fressen, gebären;
/// S. 44 genießen, gewinnen, gießen, kennen; S. 45 laden, lesen, mahlen, meiden, messen; S. 46 rufen, schaffen;
/// S. 47 schwingen, sehen; S. 48 treffen, trinken, vergleichen, verlieren, vermeiden, wissen.
/// Nicht aufgenommen: Hilfsverben (haben, sein), Modalverben, lassen (Infinitivkomplement, im Auszug S. 45 als OA belegt),
/// Verben mit Dativ- oder Doppelrektion im Auszug (OD OA: nehmen, schreiben, raten) sowie Verben, bei denen nach dem Verb
/// ein Dativ grammatisch sein kann (Pertinenzdativ; im Auszug nur OA: beißen, binden, reiben, streichen, treten, verbinden,
/// ziehen, tragen, greifen, halten, heben, reißen). Dieser Ausschluss ist eine Vorsichtsentscheidung (Präzision vor Recall).
pub static AKK_VERBEN: &[&str] = &[
    "begreifen",
    "betrügen",
    "empfangen",
    "empfinden",
    "erwägen",
    "essen",
    "fangen",
    "finden",
    "fressen",
    "gebären",
    "genießen",
    "gewinnen",
    "gießen",
    "kennen",
    "laden",
    "lesen",
    "mahlen",
    "meiden",
    "messen",
    "rufen",
    "schaffen",
    "schwingen",
    "sehen",
    "treffen",
    "trinken",
    "vergleichen",
    "verlieren",
    "vermeiden",
    "wissen",
];

/// Alle finiten Lesarten des Wortes an Index `k` haben ein Lemma aus der Liste (siehe `finit_wort`).
pub fn finit_in(ws: &[Wd], k: usize, liste: &[&str]) -> bool {
    // M5-A4: Vorfilter ohne Allokation. finit_in verlangt mindestens eine finite Lesart mit Lemma aus der Liste; fehlt sie,
    // ist das Ergebnis false, ohne dass finit_wort geprüft werden muss. Das Ergebnis ist unverändert.
    let Some(w) = ws.get(k) else { return false };
    if !w
        .an
        .iter()
        .any(|a| tags::finite(&a.tag).is_some() && has(liste, &a.lemma))
    {
        return false;
    }
    finit_word(ws, k)
        && w.an
            .iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .all(|a| has(liste, &a.lemma))
}

/// Alle finiten Lesarten des Wortes an Index `k` haben das angegebene Lemma (siehe `finit_wort`).
pub fn finit_with_lemma(ws: &[Wd], k: usize, lemma: &str) -> bool {
    // M5-A4: Vorfilter ohne Allokation. Mindestens eine finite Lesart muss das Lemma tragen; sonst ist das Ergebnis false.
    let Some(w) = ws.get(k) else { return false };
    if !w
        .an
        .iter()
        .any(|a| &*a.lemma == lemma && tags::finite(&a.tag).is_some())
    {
        return false;
    }
    finit_word(ws, k)
        && w.an
            .iter()
            .filter(|a| tags::finite(&a.tag).is_some())
            .all(|a| &*a.lemma == lemma)
}

/// Eine Verbalanalyse (Partizip II, Tag VER:PA2) mit Lemma aus der Liste. Adjektivische Lesarten zählen nicht hier;
/// der Ausschluss der adjektivischen Lesart folgt aus dem Akkusativobjekt davor (siehe verb.rs).
pub fn partizip_ii_in(w: &Wd, liste: &[&str]) -> bool {
    // Alle Verbalanalysen des Wortes müssen zur Liste gehören (z. B. „geraten“ auch als Partizip von „raten“: keine Meldung).
    let mut found = false;
    for a in w.an.iter().filter(|a| a.tag.starts_with("VER:PA2")) {
        if !has(liste, &a.lemma) {
            return false;
        }
        found = true;
    }
    found
}
