// W7-GrammatikEngine B-G2a: Zeitangaben mit Präposition und Kasus (RK-G2-011) und Zahl mit Pluralnomen nach einer Dativpräposition
// (RK-G2-002), vorbehaltlich C0.
// OG-DE-KASUS-0022 (RK-G2-011): temporales „vor“ und „in“ mit einem Akkusativ-Determinativ vor einem Zeitnomen („vor einen Monat“
//   → „vor einem Monat“, „vor eine Woche“ → „vor einer Woche“, „in einen Moment“ → „in einem Moment“). Nur eindeutige Akkusativ-
//   lesarten; „an“ bleibt außen vor (Präpositionalobjekt „denken an den Abend“). Befundart E, Ersatz des Determinativs.
// OG-DE-KASUS-0024 (RK-G2-002): Dativpräposition, Zahlwort, dann ein Pluralnomen im Nominativ oder Akkusativ, das im Dativ Plural
//   anders lautet („seit drei Jahre“ → „seit drei Jahren“). Nur Nomen der Tabelle; Formen mit gleichem Dativ (Wochen, Stunden)
//   bleiben außen vor. Befundart E.
//   Versionen: 2 (Paket 17) = temporales „vor“/„in“ und „ein paar“ (families/p17.rs ein_paar); 3 (Paket 17N) = gemeinsame Vorprüfung
//   dativ_zulaessig() für alle Zahlenpfade: „in“ nur bei sicher temporaler Lesart (kein Akkusativregent im Teilsatz, R1), „bis zu“ als
//   Gradpartikel ohne eigenes Regens (R2).
//   4 (Paket 17R) = Regentenklassen für "in": Einteilung/Verwandlung, Platzierung und sonstige Valenzverben stillen; reine Bewegungsverben
//   (gehen, kommen, fahren, laufen, reisen, fliegen, rennen) nicht. KASUS-0022 Version 3: auch "am Dezember" → "im Dezember".
use super::np;
use crate::contract::{EditSafety, Replacement};
use crate::rules::words::{Wd, TB_PRP};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

pub(crate) const ID_KASUS_0022: &str = "OG-DE-KASUS-0022";
pub(crate) const ID_KASUS_0024: &str = "OG-DE-KASUS-0024";

/// Zeitnomen (Kleinschreibung), maskulin oder neutral, Singular (Monat, Jahr …).
const ZEIT_MASKULIN: [&str; 20] = [
    "monat",
    "jahr",
    "tag",
    "abend",
    "morgen",
    "moment",
    "augenblick",
    "sommer",
    "winter",
    "herbst",
    "frühling",
    "mittag",
    "nachmittag",
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
    "sonntag",
];
/// Zeitnomen, bei denen „in“ mit Akkusativ temporal ist („in einen Moment“). Bei „in einen Tag“ ist Richtung gemeint („in den Tag hinein“).
const IN_ZEIT: [&str; 4] = ["moment", "augenblick", "monat", "jahr"];
/// Zeitnomen, feminin, Singular (Woche, Stunde …).
const ZEIT_FEMININ: [&str; 4] = ["woche", "stunde", "nacht", "zeit"];

/// Dativpräpositionen (Liste KASUS-0003) für die Zahl-Regel.
const DATIV_PRAEP: [&str; 13] = [
    "aus",
    "außer",
    "bei",
    "gemäß",
    "gegenüber",
    "mit",
    "mitsamt",
    "nach",
    "nebst",
    "samt",
    "seit",
    "von",
    "zu",
];
/// Zahlwörter, nach denen im Standard der Dativ Plural steht (ohne „viele“, „wenige“: deren Form ändert sich selbst).
const ZAHLEN: [&str; 16] = [
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf",
    "zwanzig", "dreißig", "hundert", "tausend", "einige",
];
/// Pluralnomen mit abweichendem Dativ Plural: (Nominativ/Akkusativ Plural, Dativ Plural).
const PLURAL_DATIV: [(&str, &str); 17] = [
    ("jahre", "jahren"),
    ("tage", "tagen"),
    ("monate", "monaten"),
    ("abende", "abenden"),
    ("kinder", "kindern"),
    ("freunde", "freunden"),
    ("hunde", "hunden"),
    ("tiere", "tieren"),
    ("häuser", "häusern"),
    ("bücher", "büchern"),
    ("briefe", "briefen"),
    ("filme", "filmen"),
    ("schritte", "schritten"),
    // Paket 17: Zeitnomen und weitere häufige Nomen der Lernertexte.
    ("nächte", "nächten"),
    ("jahrzehnte", "jahrzehnten"),
    ("jahrhunderte", "jahrhunderten"),
    ("länder", "ländern"),
];
/// Paket 17 (Ziel B): temporales „vor“ und „in“ verlangen vor Zahl und Zeitnomen im Plural den Dativ („vor 3 Jahre“ → „vor 3 Jahren“,
/// „in 2 Tage“ → „in 2 Tagen“). Nur diese Zeitnomen (die Form des Dativs weicht ab); „vor“ und „in“ regieren sonst den Akkusativ.
const ZEIT_PLURAL_VOR_IN: [&str; 6] = ["jahre", "tage", "monate", "abende", "nächte", "jahrzehnte"];

/// Paket 17: Dativ Plural zu einem Plural im Nominativ/Akkusativ der Tabelle PLURAL_DATIV (Kleinschreibung).
pub(crate) fn dativ_plural_from(klein: &str) -> Option<&'static str> {
    PLURAL_DATIV
        .iter()
        .find(|(nom, _)| *nom == klein)
        .map(|(_, dativ)| *dativ)
}

/// Paket 17N (R1), Paket 17R (Regentenklassen): Verben (Lemma), die „in“ mit dem Akkusativ regieren, in drei Klassen. Vor Zahl und
/// Zeitnomen („in sieben Tage“) bleibt die temporale Lesart (Dativ) nur dann sicher, wenn kein Verb des Teilsatzes zu den Klassen
/// Einteilung/Verwandlung oder Platzierung gehört; reine Bewegungsverben stillen nicht, weil „in drei Tage“ dort kein Ziel sein kann
/// („Der Film läuft in zwei Tage an“ → „Tagen“). Grundverben gelten auch mit Partikel oder Präfix (IN_AKK_PRAEFIXE).
/// Einteilung und Verwandlung: Ergebnis ist eine Anzahl von Zeiteinheiten („Wir teilen die Woche in sieben Tage“).
const IN_AKK_EINTEILUNG: [&str; 13] = [
    "teilen",
    "einteilen",
    "aufteilen",
    "unterteilen",
    "gliedern",
    "zerlegen",
    "schneiden",
    "spalten",
    "verwandeln",
    "umwandeln",
    "umrechnen",
    "übersetzen",
    "wandeln",
];
/// Platzierung in einen Zeitrahmen („Sie legt das Fest in drei Tage“): Akkusativ möglich, die Lesart ist nicht sicher; still.
const IN_AKK_PLATZIERUNG: [&str; 6] = [
    "legen", "stellen", "setzen", "stecken", "packen", "schicken",
];
/// Reine Bewegungs- und Richtungsverben: stillen vor Zahl und Zeitnomen nicht. Verben der Veränderung (steigen, fallen, ziehen) gehören nicht
/// dazu: sie bleiben über die Valenzliste still (Opus-Bestätigung A2-M04, „Die Miete steigt in zwei Monate“).
const IN_AKK_BEWEGUNG: [&str; 7] = [
    "gehen", "kommen", "fahren", "laufen", "reisen", "fliegen", "rennen",
];
/// Trennbare Verben, deren Lemma im Teilsatz nur als Grundverb steht und deren Partikel getrennt am Satzende stehen kann
/// („Wir wandeln die Tage in Stunden um“): (Grundverb, Partikel).
const IN_AKK_TRENNBAR: [(&str, &str); 2] = [("wandeln", "um"), ("rechnen", "um")];
/// Vorsilben und Partikeln, mit denen ein Grundverb der Listen IN_AKK_* dieselbe Rektion behält („hineinlegen“, „abschneiden“).
const IN_AKK_PRAEFIXE: [&str; 30] = [
    "ein", "auf", "aus", "an", "ab", "um", "zu", "hin", "her", "hinein", "herein", "hinaus",
    "heraus", "hinunter", "herunter", "hinauf", "herauf", "zusammen", "weg", "zurück", "vor",
    "nach", "mit", "durch", "über", "unter", "zer", "ver", "fort", "wieder",
];
/// Paket 17N (R1): Verbalnomen zu diesen Verben (Lemma, Kleinschreibung), die „in“ ebenfalls mit dem Akkusativ regieren („die Einteilung in
/// sieben Tage“).
const IN_AKK_NOMEN: [&str; 13] = [
    "teilung",
    "einteilung",
    "aufteilung",
    "unterteilung",
    "gliederung",
    "aufgliederung",
    "zerlegung",
    "spaltung",
    "aufspaltung",
    "umwandlung",
    "verwandlung",
    "umrechnung",
    "übersetzung",
];

/// Paket 17R: Klasse eines Verblemmas für die Rektion von „in“ mit dem Akkusativ.
#[derive(PartialEq, Eq, Debug)]
enum InAkkClass {
    Einteilung,
    Platzierung,
    Bewegung,
    /// Eigene Valenzliste (GL-4) mit Rahmen „präp:in+akk“, keiner der Klassen zugeordnet.
    Valenz,
    Keine,
}

/// Lemma ist ein Verb der Liste oder dasselbe Verb mit Partikel oder Präfix („einlegen“, „hineingehen“, „abschneiden“).
fn in_list(liste: &[&str], lemma: &str) -> bool {
    liste.contains(&lemma)
        || liste.iter().any(|v| {
            lemma
                .strip_suffix(v)
                .is_some_and(|before| IN_AKK_PRAEFIXE.contains(&before))
        })
}

/// Paket 17R: Klasse des Lemmas. Reihenfolge: Einteilung vor Platzierung vor Bewegung vor Valenzliste.
fn lemma_in_akk_class(lemma: &str) -> InAkkClass {
    if in_list(&IN_AKK_EINTEILUNG, lemma) {
        return InAkkClass::Einteilung;
    }
    if in_list(&IN_AKK_PLATZIERUNG, lemma) {
        return InAkkClass::Platzierung;
    }
    if in_list(&IN_AKK_BEWEGUNG, lemma) {
        return InAkkClass::Bewegung;
    }
    let valenz = super::valenz::VERBEN
        .binary_search_by(|e| e.lemma.cmp(lemma))
        .ok()
        .and_then(|i| super::valenz::VERBEN.get(i))
        .is_some_and(|e| super::valenz::frame_contains(e.rahmen, "präp:in+akk"));
    if valenz {
        InAkkClass::Valenz
    } else {
        InAkkClass::Keine
    }
}

/// Paket 17N (R1): „in“ vor Zahl und Zeitnomen ist nur dann sicher temporal (und damit dativisch), wenn der Teilsatz keinen Regenten enthält,
/// der „in“ mit dem Akkusativ verbindet, und der Regent bestimmbar ist. Nicht bestimmbar heißt: kein finites Verb im Teilsatz oder ein
/// unbekanntes kleingeschriebenes Wort (kann ein unerkanntes Verb, etwa ein Infinitiv mit „zu“, sein). Dann bleibt der Befund aus.
/// Geprüft werden alle Verben des Teilsatzes (finit, Partizip II, Infinitiv; Partikel am Satzende) und Verbalnomen.
pub(crate) fn in_is_certain_temporal(ws: &[Wd]) -> bool {
    if !ws.iter().any(|w| w.any_finite()) {
        return false;
    }
    for w in ws {
        if w.an.is_empty() && !w.number && !w.first_upper() && !w.declared {
            return false;
        }
        for a in &w.an {
            let lemma = a.lemma.to_lowercase();
            if a.tag.starts_with("VER:") {
                // Paket 17R: Nur Einteilung/Verwandlung, Platzierung und sonstige Valenzverben mit „in“ + Akkusativ machen die Lesart
                // unsicher; ein reines Bewegungsverb stillt nicht (die temporale Lesart ist bei Zahl und Zeitnomen eindeutig).
                if matches!(
                    lemma_in_akk_class(&lemma),
                    InAkkClass::Einteilung | InAkkClass::Platzierung | InAkkClass::Valenz
                ) {
                    return false;
                }
                if IN_AKK_TRENNBAR.iter().any(|(reason, partikel)| {
                    lemma == *reason && ws.iter().any(|x| x.lower() == *partikel)
                }) {
                    return false;
                }
            } else if a.tag.starts_with("SUB:") && IN_AKK_NOMEN.contains(&lemma.as_str()) {
                return false;
            }
        }
    }
    true
}

/// Paket 17N (R2): Regens einer Gradpartikel „bis zu“ vor Zahl oder „ein paar“ (nicht „zu“, sondern eine unmittelbar vorangehende Präposition).
#[derive(PartialEq, Eq, Debug)]
enum BisZuRegens {
    Dativ,
    Akkusativ,
    Keines,
}

/// Paket 17N (R2): Regens vor „bis zu“; `k` ist der Index von „zu“, davor steht „bis“.
fn bis_zu_regens(ws: &[Wd], k: usize) -> BisZuRegens {
    let Some(regens) = k.checked_sub(2).and_then(|i| ws.get(i)) else {
        return BisZuRegens::Keines;
    };
    match regens.lower().as_ref() {
        "mit" | "von" | "aus" | "bei" | "nach" | "seit" | "zu" | "gegenüber" => BisZuRegens::Dativ,
        "für" | "durch" | "um" | "ohne" | "gegen" => BisZuRegens::Akkusativ,
        _ => BisZuRegens::Keines,
    }
}

/// Paket 17N: Gemeinsame Vorprüfung aller drei Zahlenpfade (ausgeschriebene Zahl, Ziffer, „ein paar“): Darf nach dem Wort `ws[k]` (Präposition
/// unmittelbar vor Zahl oder „ein paar“) ein Pluralnomen (Kleinschreibung) im Dativ verlangt werden?
///  - „bis zu“ ist Gradpartikel; „zu“ regiert dort nicht. Dativ nur, wenn eine unmittelbar vorangehende Dativpräposition das Regens ist
///    („mit bis zu drei Kindern“); Akkusativpräposition oder kein Regens: kein Befund (R2).
///  - „vor“ bei Zeitnomen: immer Dativ.
///  - „in“ bei Zeitnomen: nur bei sicher temporaler Lesart (in_ist_sicher_temporal, R1).
///  - sonst reine Dativpräposition (DATIV_PRAEP).
pub(crate) fn dativ_zulaessig(ws: &[Wd], k: usize, nomen_klein: &str) -> bool {
    let Some(p) = ws.get(k) else { return false };
    let pl = p.lower();
    if pl.as_ref() == "zu" && k > 0 && ws.get(k - 1).is_some_and(|b| b.lower().as_ref() == "bis") {
        return bis_zu_regens(ws, k) == BisZuRegens::Dativ;
    }
    match pl.as_ref() {
        "vor" => ZEIT_PLURAL_VOR_IN.contains(&nomen_klein),
        "in" => ZEIT_PLURAL_VOR_IN.contains(&nomen_klein) && in_is_certain_temporal(ws),
        other => DATIV_PRAEP.contains(&other),
    }
}

/// Paket 17N: Folgt dem Pluralnomen `ws[idx]` ein Nomen, das den Befund sperrt? Bei Zeiteinheiten (ZEIT_PLURAL_VOR_IN) ist ein folgendes
/// Nomen eine Maßapposition („mit ein paar Tage Arbeit“, der Dativ bleibt verlangt) und sperrt nicht. Bei anderen Pluralnomen kann es der
/// zweite Teil eines getrennt geschriebenen Kompositums oder ein Attribut sein; dann bleibt der Befund aus. `nur_gross`: nur ein
/// großgeschriebenes Wort zählt (Pfad „ein paar“); sonst genügt eine Nomenlesart (Pfad Zahl, wie vor Paket 17N).
pub(crate) fn nomen_folgt_sperrt(
    ws: &[Wd],
    idx: usize,
    nomen_klein: &str,
    only_gross: bool,
) -> bool {
    if ZEIT_PLURAL_VOR_IN.contains(&nomen_klein) {
        return false;
    }
    ws.get(idx + 1).is_some_and(|m| {
        (!only_gross || (m.first_upper() && !m.number)) && m.an.iter().any(|a| np::is_nomen(&a.tag))
    })
}

/// Ersatzform in der Schreibung der Eingabe (Großanfang bleibt erhalten).
fn gross_like(input: &str, form: &str) -> String {
    if input.chars().next().is_some_and(|c| c.is_uppercase()) {
        let mut zeichen = form.chars();
        match zeichen.next() {
            Some(first) => first.to_uppercase().collect::<String>() + zeichen.as_str(),
            None => String::new(),
        }
    } else {
        form.to_string()
    }
}

/// Paket 17R: Zeitnomen im Singular (Kleinschreibung), nach temporalem „vor“ und „in“ im Dativ ("vor einer Woche", "in einem Monat").
pub(crate) fn is_zeitnomen_sg(klein: &str) -> bool {
    matches!(
        klein,
        "woche"
            | "stunde"
            | "nacht"
            | "monat"
            | "jahr"
            | "tag"
            | "moment"
            | "augenblick"
            | "abend"
            | "minute"
            | "sekunde"
    )
}

/// Paket 16 (Ziel B): Monatsnamen (Großschreibung) ohne Artikel nach „in“: „in Mai“ → „im Mai“.
const MONATE: [&str; 12] = [
    "januar",
    "februar",
    "märz",
    "april",
    "mai",
    "juni",
    "juli",
    "august",
    "september",
    "oktober",
    "november",
    "dezember",
];

/// Paket 16 (Ziel B), Erweiterung von OG-DE-KASUS-0022 (Version 2): Zeitangaben mit falscher Verschmelzung oder fehlendem Artikel.
///  - „in Mai“, „In April“ → „im Mai“, „Im April“ (Monatsname ohne Artikel nach „in“; nicht in Fügungen wie „in Mai-Tagen“);
///  - Paket 17R: „am Dezember“ → „im Dezember“ (Version 3);
///  - „im 14 Uhr“, „im 17:30“ → „um 14 Uhr“, „um 17:30“ (Uhrzeit nach „im“).
///    Nur nach einer Präposition mit Analyse und nur mit Leerraum zwischen den Wörtern.
fn pruefe_monat_uhrzeit(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(1) {
        let (Some(p), Some(d)) = (ws.get(k), ws.get(k + 1)) else {
            break;
        };
        // Zahlen tragen keine Analyse (sicher() verlangt eine); für sie genügt: nicht deklariert, nicht abgeschnitten.
        let d_ok = if d.number {
            !d.declared && !d.truncated && !d.elided
        } else {
            super::sicher(d)
        };
        if !super::sicher(p) || !d_ok || p.tb() & TB_PRP == 0 {
            continue;
        }
        let pl = p.lower();
        let luecke_leer = ctx
            .text
            .get(p.end as usize..d.start as usize)
            .is_some_and(|g| !g.is_empty() && g.chars().all(|c| c == ' ' || c == '\u{a0}'));
        if !luecke_leer {
            continue;
        }
        let after_d = ctx.text.get(d.end as usize..).unwrap_or("");
        let (new_p, with_word, struktur) = if matches!(pl.as_ref(), "in" | "am")
            && d.first_upper()
            && MONATE.contains(&d.lower().as_ref())
            && !after_d.starts_with(['-', '–', '\u{2011}', '\u{2010}'])
        {
            // Folgt direkt ein großgeschriebenes Nomen („in Mai Tagen“), ist der Monatsname Teil eines Namens.
            if ws.get(k + 2).is_some_and(|f| {
                f.first_upper() && !f.number && f.an.iter().any(|a| a.tag.starts_with("SUB:"))
            }) {
                continue;
            }
            // Paket 17R: auch „am Dezember“ (Verschmelzung mit Artikel statt „im“): „am“ verlangt einen Tag davor („am 3. Dezember“), der Monat steht mit „im“.
            (
                "im",
                true,
                if pl.as_ref() == "am" {
                    "monat-am"
                } else {
                    "monat-ohne-artikel"
                },
            )
        } else if pl.as_ref() == "im" && d.number {
            let uhr_wort = ws.get(k + 2).is_some_and(|u| u.lower().as_ref() == "uhr");
            // Uhrzeit in Ziffern („17:30“): ein oder zwei Ziffern, Doppelpunkt, zwei Ziffern, danach kein weiteres Zeichen einer Zahl.
            let rest = ctx.text.get(d.start as usize..).unwrap_or("").as_bytes();
            let stunden = rest.iter().take_while(|c| c.is_ascii_digit()).count();
            let uhr_form = (1..=2).contains(&stunden)
                && rest.get(stunden) == Some(&b':')
                && rest.get(stunden + 1).is_some_and(|c| c.is_ascii_digit())
                && rest.get(stunden + 2).is_some_and(|c| c.is_ascii_digit())
                && !rest
                    .get(stunden + 3)
                    .is_some_and(|c| c.is_ascii_alphanumeric());
            let nur_ziffern = d.text.chars().all(|c| c.is_ascii_digit()) && d.text.len() <= 2;
            if !(uhr_form || (uhr_wort && nur_ziffern)) {
                continue;
            }
            ("um", false, "uhrzeit-im")
        } else {
            continue;
        };
        let Some(regel) = rule_index(ID_KASUS_0022) else {
            break;
        };
        let neu = gross_like(p.text, new_p);
        let (ende, replacement_text) = if with_word {
            (d.end, format!("{} {}", neu, d.text))
        } else {
            (p.end, neu.clone())
        };
        let anker = ctx
            .text
            .get(p.start as usize..ende as usize)
            .unwrap_or("")
            .to_string();
        ctx.push(Finding {
            rule: regel,
            start: p.start,
            end: ende,
            insertion: NO_INSERTION,
            related: vec![(d.start, d.end)],
            repl: vec![Replacement {
                value: replacement_text.clone(),
                safety: if with_word {
                    EditSafety::MultiToken
                } else {
                    EditSafety::SingleToken
                },
            }],
            // "am Mai" kann auch "am 1. Mai" mit fehlender Tageszahl sein: nur wahrscheinlicher Fehler (880), "in Mai" und "im 14 Uhr" sicher.
            konfidenz: if struktur == "monat-am" { 880 } else { 900 },
            evidence: vec![
                ev("conjunction", p.text),
                ev("anchor", &anker),
                ev("expected", &replacement_text),
                ev("structure", struktur),
            ],
        });
    }
}

/// Befundpfad OG-DE-KASUS-0022 (temporal „vor“ und „in“ mit Akkusativ).
pub fn check_time(ctx: &mut Ctx, ws: &[Wd]) {
    pruefe_monat_uhrzeit(ctx, ws);
    for k in 0..ws.len() {
        let (Some(p), Some(d)) = (ws.get(k), ws.get(k + 1)) else {
            break;
        };
        if p.tb() & TB_PRP == 0 || !super::sicher(p) || !super::sicher(d) {
            continue;
        }
        let pl = p.lower();
        let dl = d.lower();
        let temporal_akk = matches!(
            (pl.as_ref(), dl.as_ref()),
            ("vor", "einen" | "den") | ("in", "einen") | ("vor", "eine")
        );
        if !temporal_akk {
            continue;
        }
        let Some(obj) = np::np_at(ws, k + 1) else {
            continue;
        };
        if obj.start != k + 1 || obj.pron {
            continue;
        }
        let Some(head) = ws.get(obj.end - 1) else {
            continue;
        };
        let kl = head.lower();
        let fits = if dl.as_ref() == "eine" {
            ZEIT_FEMININ.contains(&kl.as_ref())
        } else {
            ZEIT_MASKULIN.contains(&kl.as_ref())
        };
        if !fits
            || (pl.as_ref() == "in" && (dl.as_ref() != "einen" || !IN_ZEIT.contains(&kl.as_ref())))
        {
            continue;
        }
        if ws
            .get(obj.end)
            .is_some_and(|n| n.an.iter().any(|a| np::is_nomen(&a.tag)))
            || super::verb_after(ws, obj.end)
        {
            continue;
        }
        let ls = np::lesarten(ws, &obj);
        // Nur eindeutige Akkusativlesarten (Singular); „den“ kann Dativ Plural sein, das schließt die Lesart aus.
        // Nominativlesarten zählen nicht: eine Präpositionalphrase ist nie Subjekt („vor eine Woche“ hat die Nominativlesart „eine Woche“).
        let rel: Vec<&np::Lesart> = ls.iter().filter(|l| l.kasus != np::Kasus::Nom).collect();
        if rel.is_empty() || rel.iter().any(|l| l.kasus != np::Kasus::Akk || l.plural) {
            continue;
        }
        let neu = match dl.as_ref() {
            "einen" => "einem",
            "eine" => "einer",
            _ => "dem",
        };
        let Some(regel) = rule_index(ID_KASUS_0022) else {
            break;
        };
        ctx.push(Finding {
            rule: regel,
            start: d.start,
            end: d.end,
            insertion: NO_INSERTION,
            related: vec![(p.start, p.end)],
            repl: vec![Replacement {
                value: neu.to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: 900,
            evidence: vec![
                ev("conjunction", p.text),
                ev("anchor", d.text),
                ev("expected", neu),
                ev("structure", "zeit-akkusativ-statt-dativ"),
            ],
        });
    }
}

/// P12 (E1): Ziffernzahl von 2 bis 9999 ohne führende Null („2“, „12“). „1“ bleibt außen vor (Singular bei „1 Jahr“).
fn ist_ziffernzahl(text: &str) -> bool {
    let b = text.as_bytes();
    (1..=4).contains(&b.len())
        && b.iter().all(|c| c.is_ascii_digit())
        && b[0] != b'0'
        && text != "1"
}

/// Befundpfad OG-DE-KASUS-0024 (Zahl mit Pluralnomen im Nominativ oder Akkusativ nach einer Dativpräposition).
pub fn check_number(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len() {
        let (Some(p), Some(z), Some(n)) = (ws.get(k), ws.get(k + 1), ws.get(k + 2)) else {
            break;
        };
        // P12 (E1): Ziffernzahl („seit 2 Jahre“) hat keine Morphologieanalyse; sie gilt als sicher, wenn sie nicht
        // deklariert, abgeschnitten oder elidiert ist (Tokenfeld number).
        let digit = z.number && ist_ziffernzahl(z.text);
        let z_certain = if digit {
            !z.declared && !z.truncated && !z.elided
        } else {
            super::sicher(z)
        };
        if p.tb() & TB_PRP == 0 || !super::sicher(p) || !z_certain || !super::sicher(n) {
            continue;
        }
        let nl = n.lower();
        // Paket 17N: gemeinsame Vorprüfung aller Zahlenpfade (dativ_zulaessig): „bis zu“ ist Gradpartikel (R2, IDS grammis, Präpositionen/299300,
        // Rektion c: „Ich bleibe bis zu zwei Jahre hier.“ ist korrekt; Dativ nur bei unmittelbar davor stehendem Dativregens, etwa „mit bis zu
        // drei Kindern“); „vor“ bei Zeitnomen immer Dativ; „in“ nur bei sicher temporaler Lesart (R1: nicht bei Einteilung/Verwandlung/Richtung).
        if !dativ_zulaessig(ws, k, nl.as_ref()) {
            continue;
        }
        let zl = z.lower();
        if !(ZAHLEN.contains(&zl.as_ref()) || digit)
            || z.text.chars().next().is_none_or(|c| c.is_uppercase())
        {
            continue;
        }
        let Some((_, dativ)) = PLURAL_DATIV.iter().find(|(nom, _)| *nom == nl.as_ref()) else {
            continue;
        };
        if !n.an.iter().any(|a| np::is_nomen(&a.tag)) {
            continue;
        }
        if nomen_folgt_sperrt(ws, k + 2, nl.as_ref(), false) {
            continue;
        }
        let Some(regel) = rule_index(ID_KASUS_0024) else {
            break;
        };
        ctx.push(Finding {
            rule: regel,
            start: n.start,
            end: n.end,
            insertion: NO_INSERTION,
            related: vec![(z.start, z.end), (p.start, p.end)],
            repl: vec![Replacement {
                value: gross_like(n.text, dativ),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: 900,
            evidence: vec![
                ev("conjunction", p.text),
                ev("anchor", n.text),
                ev("expected", dativ),
                ev("structure", "zahl-dativ-plural"),
            ],
        });
    }
}
