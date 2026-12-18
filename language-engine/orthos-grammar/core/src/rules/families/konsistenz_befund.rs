// W7-GrammatikEngine GL-R: Recall-Ausbau mit dem Konsistenzlöser (Entscheidungen G24, G26, G27). Befunde der Familien KASUS und
// KONGRUENZ, die aus dem Lösungsverfahren der Konsistenzschicht (crate::konsistenz) oder aus eigenen Listen entstehen.
// 1. OG-DE-KASUS-0009 und OG-DE-KONGRUENZ-0006: Der Löser meldet den Teilsatz als unerfüllbar, und der Kern liegt in einer
//    vollständigen Nominalkette (mit Begleiter; mit der Präposition davor, wenn ihre Rektion beteiligt ist). Sicherheit 900.
//    Ersatz aus der Synthese: je Ziel (Kasus der Präposition, sonst die Kasus des Begleiters) und je Lesart des Nomens wird die
//    ganze Phrase gebaut. Jede neue Wortform muss im Lexikon mit dem Ziel belegt sein. Den kleinsten Änderungsumfang
//    entscheiden die Kandidaten; genau eine Phrase ist ein automatischer Ersatz, mehrere sind nur Vorschläge (SuggestOnly).
//    Gibt es keinen Kandidaten mit Änderung, entsteht kein Befund.
// 2. OG-DE-KONGRUENZ-0007: Numerus nach Zahlwort („drei Jahr“). Maß- und Mengennomen sind ausgenommen (MASSNOMEN).
// 3. OG-DE-KASUS-0010: reflexives Pronomen im Akkusativ bei belegten Verben („ich würde mir freuen“).
// Ausschlüsse für Präzision (GL-R, Romanprüfung): Gen-Präpositionen mit umgangssprachlichem Dativ, Konjunktionen und Adverbien
// als Präposition, substantivierte Adjektive und Infinitive als Kopf, Quantoren, Fragmente ohne Begleiter, Koordination und
// Kontraktionen davor, Eigennamen mit Adjektiven, Pronomen als Begleiter, feste Wendungen.
// Überlappung: Ein sichtbarer Befund gleicher Stelle hat Vorrang. Unsichtbare Befunde der Familien KASUS und KONGRUENZ an
// derselben Stelle weichen dem sicheren Befund.
use super::super::konsistenz_schicht::AttestedValenz;
use super::super::sicht::ViewCell;
use super::super::words::{An, Wd};
use super::super::{ev, rule_index, Ctx, Finding, NO_INSERTION};
use super::kongruenz::np;
use crate::contract::{
    EditSafety, Kind, Lexicon, RawFinding, Region, Replacement, Segmentation, Sentence,
};
use crate::konsistenz::{self, struktur, Art, BedKind, Ergebnis, Wort};
use crate::lexical::features::features;

pub const ID_KASUS_PRAEP: &str = "OG-DE-KASUS-0009";
pub const ID_KONG_NP: &str = "OG-DE-KONGRUENZ-0006";
pub const ID_KONG_ZAHL: &str = "OG-DE-KONGRUENZ-0007";
pub const ID_KASUS_REFL: &str = "OG-DE-KASUS-0010";
/// Bestehende Regeln mit Paritätsschutz gegenüber dem Löser (GL-R Runde 2).
const ID_KONG_PARITAET: &str = "OG-DE-KONGRUENZ-0001";
const ID_KASUS_PARITAET: &str = "OG-DE-KASUS-0003";

const KONFIDENZ: u16 = 900;
/// Nachrunde (Opus): Konfidenz von Befunden in direkter Rede. Diese sind Hinweise (Art H, Kind::Hint) mit 850, G34.
const KONFIDENZ_REDE: u16 = 850;
const MAX_VORSCHLAEGE: usize = 4;

/// Präpositionen mit fester Rektion Dativ oder Akkusativ. Ausgeschlossen: Präpositionen mit Genitivrektion (sie haben im
/// Umgangsgebrauch den Dativ, GL2B-006-N1/N2), Wörter mit Adverb- oder Konjunktionsgebrauch vor einem Nomen („nahe“, „während“).
const PRAEP_LISTE: &[&str] = &[
    "mit", "von", "für", "bei", "aus", "nach", "gegen", "ohne", "durch", "seit", "bis", "an",
    "auf", "in", "über", "unter", "vor", "hinter", "neben", "zwischen", "samt", "nebst",
];

/// Verschmelzungen aus Präposition und Artikel: sie tragen einen Begleiter, der nicht als Wortform sichtbar ist.
const KONTRAKTIONEN: &[&str] = &[
    "im", "am", "beim", "vom", "zum", "zur", "ins", "ans", "aufs", "ums", "durchs", "fürs",
    "hinterm", "überm", "unterm", "vorm", "übers", "unters", "hinters",
];

/// P6a: unflektierte Mengenangaben, die vor einem Nomen ohne Flexion stehen („ausreichend Taschen“).
const UNFLEKTIERTE_MENGEN: &[&str] = &["ausreichend", "genug", "reichlich", "hinreichend"];

/// Zahlwörter und Mengenangaben, die im Standard einen Plural verlangen (Nomen direkt danach).
const ZAHLWOERTER: &[&str] = &[
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf",
    "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig",
    "hundert", "tausend", "viele", "mehrere", "wenige", "einige",
    // RK24-P4 (GRAM-G1-002): „beide“ verlangt wie ein Zahlwort den Plural („die beiden Zwerge“).
    "beide", "beiden",
];

/// Paket 17R: Monatsnamen (Kleinschreibung); nach einem Zahlwort kein Pluralvorschlag (KONGRUENZ-0007).
const MONATSNAMEN: &[&str] = &[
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

/// Maß- und Mengennomen, die nach Zahlwörtern singularisch bleiben („drei Euro“, „zwei Glas Bier“). Lexikmerkmal, belegt (G27).
const MASSNOMEN: &[&str] = &[
    "euro",
    "cent",
    "mark",
    "dollar",
    "pfund",
    "glas",
    "kilo",
    "kilogramm",
    "gramm",
    "liter",
    "meter",
    "kilometer",
    "zentimeter",
    "millimeter",
    "quadratmeter",
    "kubikmeter",
    "hektar",
    "prozent",
    "grad",
    "stück",
    "paar",
    "dutzend",
    "mal",
    "mann",
    "uhr",
    "tasse",
    "flasche",
    "becher",
    "packung",
    "tonne",
    "zoll",
    "watt",
    "volt",
    "pfennig",
    "schuss",
    "schuß",
    "blatt",
    "perzent",
    "fuß",
    "zeit",
    "platz",
    "schritt",
    "geld",
    "arbeit",
    "mühe",
    // RK24-P4 (GRAM-G1-002): Getränkebezeichnungen in Bestellformeln („zwei Bier, bitte“) stehen elliptisch für Glas oder Tasse.
    "bier",
    "wein",
    "kaffee",
    "tee",
    "saft",
    "schnaps",
    "sekt",
    "whisky",
    "kakao",
    "milch",
    "wasser",
    "met",
    "kognak",
    "cola",
];

/// Quantoren und unflektierbare Mengenwörter in einer Nominalphrase: sie folgen nicht dem Standardmuster der Deklination.
const QUANTOREN: &[&str] = &[
    "viel", "wenig", "mehr", "weniger", "etwas", "genug", "ganz", "all", "jed", "manch", "solch",
    "welch", "einig", "mehrer", "beid",
];

/// Präpositionen mit Genitivrektion oder Sonderrektion, die nicht in PRAEP_LISTE stehen: vor einer Kette ohne Präposition-Aussage.
const GENITIV_VORWOERTER: &[&str] = &[
    "trotz",
    "wegen",
    "während",
    "statt",
    "anstatt",
    "dank",
    "außerhalb",
    "innerhalb",
    "oberhalb",
    "unterhalb",
    "binnen",
    "gemäß",
    "laut",
    "anhand",
    "aufgrund",
    "infolge",
    "hinsichtlich",
    "bezüglich",
    "kraft",
    "mittels",
    "um",
    "zu",
    "gegenüber",
    "entlang",
];

/// Adjektive, die einen Genitiv regieren („seines Namens würdig“): folgt das Adjektiv dem Kopf, ist die Phrase ein Genitiv.
const GENITIV_ADJEKTIVE: &[&str] = &[
    "würdig",
    "fähig",
    "sicher",
    "bewusst",
    "bewußt",
    "gewahr",
    "eingedenk",
    "wert",
    "schuldig",
    "müde",
    "satt",
    "gewiss",
    "gewiß",
];

/// Substantive, deren Pluralformen im Lexikon fehlen oder archaisch sind („Fräulein“, „Kämpe“): keine Aussage über die Form.
const LEXIKLUECKEN: &[&str] = &["fräuleins", "kämpe", "kämpen", "mals"];

/// Gehobene und dichterische Nebenformen der Standardnorm („der Stirne“, „finstrer Nacht“, „dem Einverständnisse“): in einer
/// Nominalkette kein Befund (GL-R Runde 2, Formhinweis-Gruppe).
const VARIANTEN_GEHOBEN: &[&str] = &["stirne", "finstrer", "düstrer", "einverständnisse", "wehre"];

/// Veraltete Formen, die nach heutiger Norm falsch sind („das Bette“, „diesem Entschlüsse“): Fehler in den Epochen modern und
/// 1996, Hinweis in Epoche 1901 (wie GL2C-003).
const ARCHAISCH_FEHLER: &[&str] = &["bette", "entschlüsse"];

/// Postpositionen, die dem Bezugswort folgen („das alter Sitte gemäß“): die Kette davor ist keine Präpositionalphrase.
const POSTPOSITIONEN: &[&str] = &["gemäß", "zufolge", "halber", "entgegen"];

/// Verben mit reflexivem Akkusativ, bei denen „mir“ nach „ich“ und „dir“ nach „du“ falsch ist. Ausgelassen sind Verben, die
/// auch ein Dativ-Reflexiv mit eigenem Akkusativobjekt bilden („sich die Hände waschen“, „sich einen Hut aufsetzen“).
const REFLEXIV_AKK: &[&str] = &[
    "freuen",
    "beeilen",
    "ärgern",
    "kümmern",
    "langweilen",
    "entschuldigen",
    "interessieren",
    "bewerben",
    "verlieben",
    "wundern",
    "schämen",
];

/// Prüft die Teilsätze eines Satzes mit den Befunden der Familie GL-R (nach den Familien KASUS und KONGRUENZ).
pub(super) fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let _ = satz;
    let lex = ctx.lex;
    let text = ctx.text;
    let region = ctx.region;
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    for part in sicht.parts.iter() {
        let w = sicht.word_range(part);
        if w.is_empty() {
            continue;
        }
        // P9 (K53, Modus PA): Zahlwort mit Singular (KONGRUENZ-0007) gilt auch in direkter Rede, mit Rede-Ausnahmen aus
        // rules/rede.rs und wahrscheinlichem Fehler (800). Reflexiv, Löser und Nominalketten bleiben im Erzähltext.
        if part.rede {
            zahlwort(ctx, lex, region, w, true);
            continue;
        }
        reflexiv(ctx, region, w);
        zahlwort(ctx, lex, region, w, false);
        // P9 (Beleg 133): Wörter nach dem Teilsatz, damit ein Relativsatz mit Aufzählungskomma im Subjekt erkannt wird.
        let rest = sicht.worte.get(part.end..).unwrap_or(&[]);
        // Nur Teilsätze mit Nominalphrasen-Fenstern; der Löser läuft nur bei Konfliktverdacht (Laufzeit, GL-R §3).
        let kandidaten = np_window(w);
        if kandidaten.is_empty() {
            continue;
        }
        let window: Vec<(usize, usize)> = kandidaten
            .into_iter()
            .filter(|&(a, b)| {
                konfliktverdacht(
                    &w[a..b],
                    &w[a..b].iter().map(merkmal_mengen).collect::<Vec<_>>(),
                    w[a].an.iter().any(|x| x.tag.starts_with("PRP")),
                )
            })
            .collect();
        if window.is_empty() {
            continue;
        }
        // Lesarten nur für die Wörter der verdächtigen Fenster. Eigennamen sind inert; die Kontextprüfungen sehen den ganzen
        // Teilsatz (Position a im Teilsatz).
        let names = super::super::konsistenz_schicht::names_teilsatz(w);
        // PERF-1b (Schritt 1, GL-R): die Wortobjekte werden je Teilsatz einmal gebildet (Bereich aller Fenster), nicht je Fenster
        // neu. Ein Wortobjekt hängt nur von seinem Wort und dessen Eigennamen-Kennzeichen ab; jedes Fenster erhält denselben
        // Teilbereich wie zuvor (gleiche Länge, gleiche Reihenfolge).
        let lo = window.iter().map(|&(a, _)| a).min().unwrap_or(0);
        let hi = window.iter().map(|&(_, b)| b).max().unwrap_or(0);
        let alle: Vec<Wort> = (lo..hi)
            .map(|i| {
                let mut wo =
                    super::super::konsistenz_schicht::word_teilsatz_nominal(&w[i], names[i]);
                // Nur Lesarten, die in einer Nominalphrase vorkommen können (Laufzeit: Verb- und Adverblesarten bleiben außen vor).
                wo.lesarten.retain(|l| {
                    matches!(
                        l.kind,
                        Art::Adjektiv
                            | Art::Begleiter
                            | Art::Nomen
                            | Art::Eigenname
                            | Art::Praeposition
                            | Art::Pronomen
                    )
                });
                // Ohne nominale Lesart ist das Wort für die Nominalphrase inert (es unterbricht Ketten, wie ein Verb).
                if wo.lesarten.is_empty() {
                    wo.inert = true;
                }
                wo
            })
            .collect();
        for (a, b) in window {
            nominalphrase(
                ctx,
                lex,
                text,
                region,
                &w[a..b],
                &alle[a - lo..b - lo],
                w,
                a,
                rest,
            );
        }
    }
    // F12: behind the solver, which compares the first value of a finding of OG-DE-KONGRUENZ-0001 with its own phrases.
    for part in &sicht.parts {
        super::group_lists::order_lists(ctx, sicht.word_range(part));
    }
}

/// A KONGRUENZ-0001 finding that is only a hint because the document is in the old spelling (kongruenz.rs): for the solver it counts like the
/// uncertain error it was before the G34 calibration, so the certain findings of the solver stay as they were.
fn historical_hint(f: &RawFinding) -> bool {
    f.kind == Kind::Hint
        && f.evidence
            .iter()
            .any(|(key, value)| key == "epoch" && value == super::kongruenz::EPOCH_OLD_SPELLING)
}

/// Platz für einen sicheren Befund: Ein sichtbarer Befund der Stelle bleibt und verhindert den neuen; unsichtbare Befunde der
/// Familien KASUS und KONGRUENZ an derselben Stelle weichen. Liefert false, wenn der neue Befund entfällt.
fn platz_schaffen(ctx: &mut Ctx, start: u32, end: u32) -> bool {
    // Vorhandene Befunde (anderer Regeln, jeder Sicherheitsklasse) bleiben unverändert; an einer belegten Stelle entsteht kein
    // zusätzlicher Befund. So ändern sich Regelzuordnungen und Paritätsfälle der bestehenden Familien nicht.
    !ctx.out.iter().any(|f| f.start < end && start < f.end)
}

/// P7a (K53): Platz für den Zahl-Befund. Hinweise, Optionen und Stil an derselben Stelle weichen dem Befund (wie melde_k);
/// ein Fehlbefund anderer Regeln an dieser Stelle blockiert.
fn platz_schaffen_zahl(ctx: &mut Ctx, start: u32, end: u32) -> bool {
    if ctx
        .out
        .iter()
        .any(|f| f.start < end && start < f.end && f.kind == Kind::Error)
    {
        return false;
    }
    ctx.out.retain(|f| !(f.start < end && start < f.end));
    true
}

/// Paritätsschutz gegenüber dem sicheren Löserbefund (GL-R Runde 2). Überlappt an der Stelle ein Befund der Familien KONGRUENZ-0001
/// oder KASUS-0003, dessen erste Ersatzform der Löser nicht als Phrase kennt (falsche Ersatzform), wird er durch den Löserbefund
/// ersetzt; der Löserbefund behält die Regel des ersetzten Befundes. Ist die erste Ersatzform des Befundes eine Löserphrase, bleibt
/// er unverändert. Andere Befunde an der Stelle blockieren. Rückgabe: None = kein Platz; Some(None) = frei; Some(Some(r)) = Regel r
/// des ersetzten Befundes.
fn platz_schaffen_loeser(
    ctx: &mut Ctx,
    start: u32,
    end: u32,
    phrasen_des_loesers: &[String],
    geregelt: bool,
) -> Option<Option<u16>> {
    let overlaps: Vec<usize> = ctx
        .out
        .iter()
        .enumerate()
        .filter(|(_, f)| f.start < end && start < f.end)
        .map(|(i, _)| i)
        .collect();
    if overlaps.is_empty() {
        return Some(None);
    }
    let rule_from = |f: &RawFinding| {
        crate::rules::RULES
            .get(f.rule as usize)
            .map_or("", |r| r.id)
    };
    // Paket 13: Ein unsicherer Kopfbefund 0001 mit flektiertem Demonstrativ (dies-/jen-) weicht dem sicheren Löserbefund der Präposition
    // (KASUS-0009): „für diese Angebot“ bleibt ein sicherer Kasusfehler. Der Löserbefund trägt seine eigene Regel.
    let demo_unsicher = |f: &RawFinding| {
        rule_from(f) == ID_KONG_PARITAET
            && f.certainty != crate::contract::Certainty::Certain
            && (f.kind == Kind::Error || historical_hint(f))
            && f.evidence.iter().any(|(k, v)| {
                k == "anchor" && {
                    let l = v.to_lowercase();
                    l.starts_with("dies") || l.starts_with("jen")
                }
            })
    };
    if geregelt && overlaps.iter().all(|&i| demo_unsicher(&ctx.out[i])) {
        for i in overlaps.into_iter().rev() {
            ctx.out.remove(i);
        }
        return Some(None);
    }
    let ersetzbar = overlaps.iter().all(|&i| {
        let f = &ctx.out[i];
        let parity = rule_from(f) == ID_KONG_PARITAET || rule_from(f) == ID_KASUS_PARITAET;
        // Groß- und Kleinschreibung am Satzanfang zählt nicht („Das Mann“ → „der Mann“ oder „Der Mann“).
        let known = |v: &str| {
            phrasen_des_loesers
                .iter()
                .any(|p| p.to_lowercase() == v.to_lowercase())
        };
        parity && f.replacements.first().is_none_or(|r| !known(&r.value))
    });
    if !ersetzbar {
        return None;
    }
    let regel = ctx.out[overlaps[0]].rule;
    for i in overlaps.into_iter().rev() {
        ctx.out.remove(i);
    }
    Some(Some(regel))
}

/// Ist das Wort ein Begleiter, der eine Nominalphrase eröffnet (Artikel, Possessiv-, Demonstrativ- und Indefinitpronomen)?
fn begleiter_lesart(lex: &dyn Lexicon, w: &Wd, a: &An) -> bool {
    np::begleiter_with_new(&a.tag)
        && (np::begleiter_tag(&a.tag) || np::lesart_valid(lex, w.text, a))
}

/// Hat das Wort irgendeine Begleiterlesart (Artikel, Possessiv-, Demonstrativ- oder Indefinitpronomen mit Begleiterfunktion)?
fn begleiter_lesart_irgend(w: &Wd) -> bool {
    w.an.iter().any(|a| np::begleiter_with_new(&a.tag))
}

/// Ist das Wort ein Begleiter oder eine Koordination, eine Konjunktion oder ein Adverb (Vorwort, das eine Phrase abtrennt)?
fn trennwort(w: &Wd) -> bool {
    // Nur am Tag (ohne Lexikonsynthese), damit die Vorprüfung billig bleibt; die Konfliktprüfung nutzt die volle Lesart.
    w.an.iter().any(|a| {
        np::begleiter_with_new(&a.tag) || matches!(features(&a.tag).pos, "CCONJ" | "SCONJ" | "ADV")
    })
}

/// Kasus, die eine Präposition regiert (nur Tags mit Präpositionsrektion), in der Schreibweise des Nominalkerns.
pub(super) fn praep_kasus(tag: &str) -> Option<Vec<&'static str>> {
    let f = features(tag);
    if f.pos != "ADP" {
        return None;
    }
    let liste: Vec<&'static str> = f
        .governed_cases
        .as_ref()?
        .iter()
        .filter_map(|c| match *c {
            "nom" => Some("NOM"),
            "acc" => Some("AKK"),
            "dat" => Some("DAT"),
            "gen" => Some("GEN"),
            _ => None,
        })
        .collect();
    if liste.is_empty() {
        None
    } else {
        Some(liste)
    }
}

/// Präposition aus der Liste direkt vor Position `i`, mit ihrer Rektion. Mehrdeutige Wörter mit Konjunktions- oder
/// Adverbgebrauch gelten nicht als Präposition.
fn praep_before(w: &[Wd], i: usize, number: bool) -> Option<(String, Vec<&'static str>)> {
    let p = i.checked_sub(1)?;
    let text = w[p].lower();
    if !PRAEP_LISTE.contains(&text.as_ref()) {
        return None;
    }
    // „nach wie vor“ ist ein Adverbgefüge, kein Präpositionalgefüge („nach wie vor ein eifriger Besucher“).
    if text == "vor" && p >= 1 && matches!(w[p - 1].lower().as_ref(), "wie" | "nach") {
        return None;
    }
    // Konjunktionsgebrauch („während“, „bis“) schließt die Präposition aus; ein Adverbgebrauch („auf“) nicht.
    // P7a (K53): vor einem Zahlwort („seit dreißig Jahren“) gilt die Präposition auch bei Konjunktionslesart.
    if !number
        && w[p]
            .an
            .iter()
            .any(|a| matches!(features(&a.tag).pos, "SCONJ" | "CCONJ"))
    {
        return None;
    }
    let kasus = w[p].an.iter().find_map(|a| praep_kasus(&a.tag))?;
    Some((text.into_owned(), kasus))
}

/// P7a (K53): Präposition vor einer Nominalphrase mit Zahlwort („mit diesen drei Völkern“): Begleiter und Adjektive davor werden
/// übersprungen (höchstens drei Wörter).
fn praep_before_np(w: &[Wd], i: usize) -> Option<(String, Vec<&'static str>)> {
    let mut j = i;
    while j > 0
        && i - j < 3
        && w[j - 1]
            .an
            .iter()
            .any(|a| np::begleiter_with_new(&a.tag) || a.tag.starts_with("ADJ:"))
    {
        j -= 1;
    }
    praep_before(w, j, true)
}

/// Ist die Form im Lexikon mit Kasus, Numerus (und, falls angegeben, Genus) belegt? Der Ersatz darf nur aus belegten Formen
/// bestehen, damit eine fehlende Lexikform nicht als Fehler erscheint.
fn attested(
    lex: &dyn Lexicon,
    region: Region,
    form: &str,
    kasus: &str,
    numerus: &str,
    genus: Option<&str>,
) -> bool {
    let k = format!(":{}:", kasus);
    let nu = format!(":{}:", numerus);
    lex.analyze(form, false, region).candidates.iter().any(|c| {
        c.tag.contains(k.as_str())
            && c.tag.contains(nu.as_str())
            && genus.is_none_or(|g| c.tag.contains(g))
    })
}

/// Reflexivpronomen im Dativ („mir“, „dir“) nach „ich“ bzw. „du“, mit einem Verb mit reflexivem Akkusativ im Nahbereich
/// (nur Adverbien dazwischen). Der Befund ersetzt das Pronomen durch den Akkusativ.
fn reflexiv(ctx: &mut Ctx, _region: Region, w: &[Wd]) {
    for i in 0..w.len() {
        // Ohne Zuweisung vorprüfen (Laufzeit): fast alle Wörter sind keine Reflexivform.
        let (subjekt, neu) = if w[i].text.eq_ignore_ascii_case("mir") {
            ("ich", "mich")
        } else if w[i].text.eq_ignore_ascii_case("dir") {
            ("du", "dich")
        } else {
            continue;
        };
        if !(i.saturating_sub(3)..i).any(|k| w[k].text.eq_ignore_ascii_case(subjekt)) {
            continue;
        }
        let Some(j) = (i + 1..(i + 4).min(w.len())).find(|&j| {
            w[j].an
                .iter()
                .any(|a| a.tag.starts_with("VER:") && REFLEXIV_AKK.contains(&&*a.lemma))
        }) else {
            continue;
        };
        if !(i + 1..j).all(|k| w[k].an.iter().any(|a| a.tag.starts_with("ADV"))) {
            continue;
        }
        let lemma = w[j]
            .an
            .iter()
            .find(|a| REFLEXIV_AKK.contains(&&*a.lemma))
            .map_or("", |a| &*a.lemma)
            .to_string();
        let (start, end) = (w[i].start, w[i].end);
        if !platz_schaffen(ctx, start, end) {
            continue;
        }
        let Some(rule) = rule_index(ID_KASUS_REFL) else {
            continue;
        };
        let wert = if w[i].text.chars().next().is_some_and(char::is_uppercase) {
            neu[..1].to_uppercase() + &neu[1..]
        } else {
            neu.to_string()
        };
        ctx.push(Finding {
            rule,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: wert.clone(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONFIDENZ,
            evidence: vec![
                ev("structure", "reflexiv-akkusativ"),
                ev("anchor", w[i].text),
                ev("expected", &wert),
                ev("verb", &lemma),
            ],
        });
    }
}

/// Zahlwort (oder viele, mehrere, …) direkt vor einem Nomen im Singular, das nur singularische Lesarten hat. Der Ersatz ist der
/// Plural, der im Lexikon belegt ist; nach einer Präposition gilt deren Rektion, sonst Nominativ und Akkusativ.
fn zahlwort(ctx: &mut Ctx, lex: &dyn Lexicon, region: Region, w: &[Wd], rede: bool) {
    for i in 0..w.len().saturating_sub(1) {
        if w[i].text.len() > 12
            || !ZAHLWOERTER
                .iter()
                .any(|z| w[i].text.eq_ignore_ascii_case(z))
        {
            continue;
        }
        let zahl = w[i].lower();
        // Nach einem Begleiter („das viele Geld“) ist das Wort ein flektiertes Adjektiv, kein Zahlwort.
        if i > 0
            && matches!(zahl.as_ref(), "viele" | "mehrere" | "wenige" | "einige")
            && w[i - 1]
                .an
                .iter()
                .any(|a| begleiter_lesart(lex, &w[i - 1], a) && a.tag.starts_with("ART:"))
        {
            continue;
        }
        // P9: in direkter Rede keine Befunde bei Rede-Ausnahmen (Elision, Klitika; rules/rede.rs) an Zahlwort oder Nomen.
        if rede && super::super::rede::phrase_exception_text(ctx.text, &w[i..=i + 1]) {
            continue;
        }
        let n = &w[i + 1];
        if n.an.is_empty()
            || !n
                .an
                .iter()
                .all(|a| np::nomen_tag(&a.tag) && !a.tag.ends_with(":ADJ"))
        {
            continue;
        }
        if n.an.iter().any(|a| np::numerus_from(&a.tag) != Some("SIN")) {
            continue;
        }
        let nomen_text = n.lower();
        if MASSNOMEN.contains(&nomen_text.as_ref())
            || n.an
                .iter()
                .any(|a| MASSNOMEN.contains(&a.lemma.to_lowercase().as_str()))
        {
            continue;
        }
        // Paket 17R: Monatsnamen stehen nach einer Zahl im Datum („am drei Mai“ statt „am dritten Mai“); ein Plural („Maie“) wäre keine
        // Korrektur. Der Fehler ist dort die Ordinalzahl, nicht der Numerus des Monats.
        if MONATSNAMEN.contains(&nomen_text.as_ref()) {
            continue;
        }
        let kasus: Vec<&str> = match praep_before_np(w, i) {
            Some((_, k)) => k,
            None => vec!["NOM", "AKK"],
        };
        let mut forms: Vec<String> = Vec::new();
        for a in n.an.iter() {
            for k in &kasus {
                let Some(target) = np::tag_with(&a.tag, k, "PLU", None) else {
                    continue;
                };
                for f in np::forms(lex, &a.lemma, &target) {
                    if f != n.text
                        && !forms.contains(&f)
                        && attested(lex, region, &f, k, "PLU", None)
                    {
                        forms.push(f);
                    }
                }
            }
        }
        if forms.is_empty() {
            continue;
        }
        let (start, end) = (n.start, n.end);
        if !platz_schaffen_zahl(ctx, start, end) {
            continue;
        }
        let Some(rule) = rule_index(ID_KONG_ZAHL) else {
            continue;
        };
        let unambiguous = forms.len() == 1;
        let repl: Vec<Replacement> = forms
            .iter()
            .take(MAX_VORSCHLAEGE)
            .map(|f| Replacement {
                value: f.clone(),
                safety: if unambiguous {
                    EditSafety::SingleToken
                } else {
                    EditSafety::SuggestOnly
                },
            })
            .collect();
        // Nachrunde (Opus): in direkter Rede Hinweis (Art H, Konfidenz 850); im Erzähltext Fehler (900).
        let art = if rede { Kind::Hint } else { Kind::Error };
        ctx.push_with_kind(
            Finding {
                rule,
                start,
                end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl,
                konfidenz: if rede { KONFIDENZ_REDE } else { KONFIDENZ },
                evidence: vec![
                    ev("structure", "zahl-numerus"),
                    ev("anchor", n.text),
                    ev("expected", &forms[0]),
                    ev("zahl", &zahl),
                ],
            },
            art,
        );
    }
}

/// Eine Nominalkette des Teilsatzes, deren Kern der Löser als unerfüllbar meldet. Die Wortart der Glieder entscheidet der Löser
/// (Kasus, Genus, Numerus, Deklination); der Befund entsteht nur für die Konfliktarten dieser Familie.
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn nominalphrase(
    ctx: &mut Ctx,
    lex: &dyn Lexicon,
    text: &str,
    region: Region,
    w: &[Wd],
    woerter: &[Wort],
    teil: &[Wd],
    off: usize,
    rest: &[Wd],
) {
    if w.len() < 2 {
        return;
    }
    let chains = struktur::nominalketten(woerter);
    if !chains.iter().any(|k| k.kopf() > k.s) {
        return;
    }
    let Ergebnis::Unerfuellbar { kern, places: orte } =
        konsistenz::check_teilsatz_full(woerter, &AttestedValenz).0
    else {
        return;
    };
    // Paket 16 (Ziel B): Mischt der Kern Subjekt- oder Verbbedingungen unter, prüft der Löser die Nominalphrasen allein. Trägt allein die
    // Nominalphrase den Konflikt, gilt dieser Kern (mehrere Fehler im Teilsatz, z. B. zusätzlich ein falsches Subjekt-Verb-Paar).
    let (kern, places) = if kern.iter().all(|b| allowed(b.kind)) {
        (kern, orte)
    } else {
        match konsistenz::check_teilsatz_np(woerter, &AttestedValenz) {
            Ergebnis::Unerfuellbar {
                kern: k2,
                places: o2,
            } => (k2, o2),
            _ => return,
        }
    };
    // Ein Konflikt in der Nominalphrase oder die Rektion einer Präposition ist nötig; ein reiner Strukturkonflikt genügt nicht.
    let np_kern = kern.iter().any(|b| np_conflict(b.kind));
    let rektion_kern = kern.iter().any(|b| b.kind == BedKind::PraepRektion);
    if !kern.iter().all(|b| allowed(b.kind)) || !(np_kern || rektion_kern) {
        return;
    }
    let praep_bed = kern
        .iter()
        .find(|b| b.kind == BedKind::PraepRektion)
        .copied();
    if praep_bed.is_none() && kern.iter().any(|b| b.kind == BedKind::PraepRequired) {
        return;
    }
    let idx: Vec<usize> = kern
        .iter()
        .flat_map(|b| [b.a, b.b])
        .chain(places.iter().copied())
        .collect();
    let (Some(&lo), Some(&hi)) = (idx.iter().min(), idx.iter().max()) else {
        return;
    };
    let (k, prep_index) = match praep_bed {
        Some(b) => match chains.iter().find(|k| k.s == b.a + 1 && k.kopf() == b.b) {
            Some(k) => (*k, Some(b.a)),
            None => return,
        },
        None => match chains.iter().find(|k| k.s <= lo && hi < k.e) {
            Some(k) => (*k, None),
            None => return,
        },
    };
    if hi >= k.e || lo < prep_index.unwrap_or(k.s) {
        return;
    }
    if !exclusion_free(lex, text, w, &k) {
        return;
    }
    // P9 (Beleg 133, KASUS-0009): „…, in der kleine Kinder, Hunde und Katzen wohnen …“. „der“ ist hier das Relativpronomen
    // (Präposition „in“ + Relativpronomen), und die Kette mit Aufzählungskomma ist das Subjekt des Relativsatzes. Keine Präpositional-
    // phrase, daher kein Kasusbefund. Die Ausnahme gilt nur bei Aufzählungskomma direkt nach der Kette.
    // Gehobene Nebenformen der Formhinweis-Gruppe („der Stirne“, „finstrer Nacht“): kein Befund für die Kette.
    if w[k.s..=k.kopf()]
        .iter()
        .any(|x| VARIANTEN_GEHOBEN.contains(&x.lower().as_ref()))
    {
        return;
    }
    // Postposition nach dem Kopf („das alter Sitte gemäß“): die Kette gehört nicht zu einer Präposition davor.
    if w.get(k.kopf() + 1)
        .is_some_and(|x| POSTPOSITIONEN.contains(&x.lower().as_ref()))
    {
        return;
    }
    // P6a (Beurteilung KONGRUENZ-0006): unflektierte Mengenangaben („ausreichend Taschen“, „genug Holz“) bilden keine Nominalkette
    // mit Flexionspflicht; kein Befund.
    if w[k.s..=k.kopf()]
        .iter()
        .any(|x| UNFLEKTIERTE_MENGEN.contains(&x.lower().as_ref()))
    {
        return;
    }
    // P6a (Beurteilung KONGRUENZ-0001/-0006): zulässige Weltplurale („die Grenzlande“) und das Pronomen „das“ als Objekt vor einem
    // Prädikatsnomen nach einem Benennungsverb („Menschen nennen das Betrug“) sind keine Nominalkette mit Kongruenzfehler.
    if k.s < k.kopf() {
        let det = w[k.s].lower();
        let weltplural = w[k.kopf()].lower().ends_with("lande")
            && matches!(
                det.as_ref(),
                "die" | "diese" | "jene" | "alle" | "viele" | "einige" | "manche" | "welche"
            );
        let benennung = (off + k.s)
            .checked_sub(1)
            .and_then(|j| teil.get(j))
            .is_some_and(|x| {
                x.an.iter().any(|a| {
                    a.tag.starts_with("VER")
                        && matches!(&*a.lemma, "nennen" | "heißen" | "bezeichnen" | "schimpfen")
                })
            });
        if weltplural || (benennung && det.as_ref() == "das") {
            return;
        }
    }
    // Adjektive nach dem Kopf und ein Nomen dahinter („nach meines Freundes rätselhaftem Ende“): die Kette ist Teil einer größeren
    // Genitivphrase, keine Präpositionalphrase.
    let mut m = k.kopf() + 1;
    while m < w.len() && w[m].an.iter().any(|a| a.tag.starts_with("ADJ:")) {
        m += 1;
    }
    if m > k.kopf() + 1
        && w.get(m)
            .is_some_and(|x| x.an.iter().any(|a| features(&a.tag).pos == "NOUN"))
    {
        return;
    }
    // Präposition vor der Kette: Kasus der Rektion. Ohne Präposition nur mit Begleiter und ohne Trennwort davor. Die Kontextwörter
    // stehen im ganzen Teilsatz (off + k.s), auch wenn das Fenster früher beginnt.
    let kt = off + k.s;
    let before: Option<(String, Vec<&'static str>)> = if kt > 0 {
        praep_before(teil, kt, false)
    } else {
        None
    };
    let vor = match before {
        None if prep_index.is_none()
            && kt >= 2
            && teil[kt - 1].text.eq_ignore_ascii_case("form")
            && teil[kt - 2].text.eq_ignore_ascii_case("in") =>
        {
            // Feste Wendung „in Form“ mit Genitiv („in Form eines Keils“).
            Some(("in Form".to_string(), vec!["GEN"]))
        }
        other => other,
    };
    if prep_index.is_some() && vor.is_none() {
        return;
    }
    if let Some((p, _)) = &vor {
        // Prenominales Genitivattribut („in des Vaters Zimmer“, „nach meines Freundes Ende“): der Begleiter ist nur im Genitiv
        // lesbar, die Kette gehört zu einem Substantiv und nicht zur Präposition.
        if k.s < k.kopf()
            && !w[k.s].an.is_empty()
            && w[k.s].an.iter().all(|a| a.tag.contains(":GEN:"))
        {
            return;
        }
        // „was für ein …“ (keine Rektion); Postposition oder Adverb davor („London aus“, „hier aus“); Genitivattribut oder
        // Eigenname nach dem Kopf („des Kaisers Abrüstungsidee“, „dem Mädchen Tom“).
        if p.as_str() == "für"
            && teil[..kt]
                .iter()
                .any(|x| x.text.eq_ignore_ascii_case("was"))
        {
            return;
        }
        // Postpositionen „aus“ und „nach“ („von hier aus“, „meiner Meinung nach“, „nach und nach“, „dem aus“) stehen hinter
        // dem Bezugswort oder einer Koordination.
        if matches!(p.as_str(), "aus" | "nach")
            && kt >= 2
            && (teil[kt - 2].text.eq_ignore_ascii_case("und")
                || teil[kt - 2]
                    .an
                    .iter()
                    .any(|a| matches!(features(&a.tag).pos, "NOUN" | "PROPN" | "ADV"))
                || teil[kt - 2]
                    .text
                    .chars()
                    .next()
                    .is_some_and(char::is_uppercase)
                || begleiter_lesart_irgend(&teil[kt - 2]))
        {
            return;
        }
        // Genitivattribut: ein großgeschriebenes Wort nach dem Kopf ist ein Nomen (auch unbekannte Wörter wie „Arbeitszimmer“),
        // ein Gen-regierendes Adjektiv („seines Namens würdig“) ebenso.
        if let Some(after) = w.get(k.kopf() + 1) {
            let gross = after.text.chars().next().is_some_and(char::is_uppercase);
            let nomen = after
                .an
                .iter()
                .any(|a| matches!(features(&a.tag).pos, "NOUN" | "PROPN"));
            if (gross && (nomen || after.an.is_empty()))
                || GENITIV_ADJEKTIVE.contains(&after.lower().as_ref())
            {
                return;
            }
        }
    }
    let begleiter_front =
        w[k.s].an.iter().any(|a| np::begleiter_with_new(&a.tag)) && k.s < k.kopf();
    if vor.is_none() {
        if !begleiter_front {
            return;
        }
        // Eine Präposition davor, die nicht in der Liste steht (Genitivpräpositionen wie „wegen“, „trotz“; „um“, „zu“), bindet
        // den Kasus anders: keine Aussage ohne Rektion.
        if kt > 0
            && (teil[kt - 1]
                .an
                .iter()
                .any(|a| features(&a.tag).pos == "ADP")
                || GENITIV_VORWOERTER.contains(&teil[kt - 1].lower().as_ref()))
        {
            return;
        }
        if kt > 0
            && (trennwort(&teil[kt - 1]) || KONTRAKTIONEN.contains(&teil[kt - 1].lower().as_ref()))
        {
            return;
        }
    }
    // Relativsatz nach Komma („…, das hohe silberne Leuchter umgaben“; „…, das Gesinnung heißt“): der Begleiter ist ein Relativpronomen,
    // wenn im Teilsatz danach ein Verb folgt. Eine Aufzählung nach Komma („…, den mächtigen Bär, den stolzen Adler“) bleibt geprüft.
    if vor.is_none() && begleiter_front {
        let beg = w[k.s].lower();
        let after_komma = text
            .get(..w[k.s].start as usize)
            .is_some_and(|t| t.trim_end().ends_with(','));
        let verb_afterwards = teil[kt..]
            .iter()
            .any(|x| x.an.iter().any(|a| a.tag.starts_with("VER")));
        if matches!(beg.as_ref(), "der" | "die" | "das" | "den" | "dem" | "des")
            && after_komma
            && verb_afterwards
        {
            return;
        }
    }
    // P6a (Beurteilung KASUS-0009): Relativsatz mit Präposition vor dem Relativpronomen („…, in der Kinder lauter spielen“;
    // „…, aus der dunkle Wolken quollen“). Die Präposition steht nach dem Komma, das Nomen danach ist Subjekt des Teilsatzes.
    // P9 (Beleg 133): das Verb darf im folgenden Teilsatz stehen (Aufzählungskomma im Subjekt).
    if vor.is_some() && begleiter_front && np::relativ_praep_satz(text, teil, kt, rest) {
        return;
    }
    let geregelt = vor.is_some();
    let kasus_list: Vec<&'static str> = match &vor {
        Some((_, kasus)) => kasus.clone(),
        None => kasus_des_begleiters(lex, &w[k.s]),
    };
    if kasus_list.is_empty() {
        return;
    }
    let rule_id = if kern.iter().any(|b| b.kind == BedKind::NpFlex) {
        ID_KONG_NP
    } else if geregelt {
        ID_KASUS_PRAEP
    } else {
        ID_KONG_NP
    };
    let (s, n) = (k.s, k.kopf());
    // F5c (OG-DE-KONGRUENZ-0006 version 3): a weak masculine without ending directly behind its determiner belongs to
    // OG-DE-KONGRUENZ-0005, which decides it from the attested data (variant or error, suggestion of the weak form); this rule
    // steps back there like OG-DE-KONGRUENZ-0001 (release of stage A, decision 4).
    if rule_id == ID_KONG_NP
        && n == s + 1
        && w.get(s)
            .zip(w.get(n))
            .is_some_and(|(det, noun)| super::kongruenz::flex::schwache_nominalform(det, noun))
    {
        return;
    }
    // B-G1b (Koordinator, Epoche 1901): Nomen mit schwacher Endung außerhalb des Kernbestands melden in 1901 nichts.
    if ctx.epoch == crate::rules::EPOCHE_1901
        && w.get(n)
            .is_some_and(|x| super::kongruenz::flex::ausserhalb_kern_1901(x))
    {
        return;
    }
    // B-G1b (Koordinator, RK-G1-051): „ein Uhr“ ist die Uhrzeit mit Zahlwort „ein“ (um ein Uhr, gegen ein Uhr), kein Kongruenzfehler.
    if w.get(n).is_some_and(|x| x.lower().as_ref() == "uhr")
        && w.get(s).is_some_and(|x| x.lower().as_ref() == "ein")
    {
        return;
    }
    let kandidaten = phrases(lex, region, text, w, s, n, &kasus_list, false);
    let Some(min) = kandidaten.iter().map(|c| c.0).min() else {
        return;
    };
    if min == 0 {
        return;
    }
    let mut suggestions: Vec<String> = Vec::new();
    for (c, p, _) in &kandidaten {
        if *c == min && !suggestions.contains(p) {
            suggestions.push(p.clone());
        }
    }
    // Paket 17R: Ist der Fehler sicher, gibt es aber mehr als eine plausible Minimalkorrektur, stehen alle als Vorschläge da (SuggestOnly, keine
    // Einzelersetzung). Plausibel: (a) reiner Zahlkonflikt zwischen Begleiter/Adjektiven und Nomen („kleinem Kinder“): beste Singular- und beste
    // Pluralphrase; (b) Phrase ohne Begleiter mit Adjektiv („mit kalten Wasser“): zusätzlich die Phrase mit ergänztem Artikel.
    {
        let numbers = |ws: &[Wd]| -> Vec<&'static str> {
            let mut z: Vec<&'static str> = Vec::new();
            for x in ws {
                for a in &x.an {
                    if let Some(nu) = np::numerus_from(&a.tag) {
                        if !z.contains(&nu) {
                            z.push(nu);
                        }
                    }
                }
            }
            z
        };
        let before_numbers = if s < n { numbers(&w[s..n]) } else { Vec::new() };
        let nomen_numbers = numbers(&w[n..=n]);
        let zahlkonflikt = !before_numbers.is_empty()
            && !nomen_numbers.is_empty()
            && !before_numbers.iter().any(|z| nomen_numbers.contains(z));
        if zahlkonflikt {
            for nu in ["SIN", "PLU"] {
                if let Some((_, p, _)) = kandidaten.iter().filter(|c| c.2 == nu).min_by_key(|c| c.0)
                {
                    if !suggestions.contains(p) {
                        suggestions.push(p.clone());
                    }
                }
            }
        }
        let without_begleiter = s < n && !w[s].an.iter().any(|a| np::begleiter_with_new(&a.tag));
        if without_begleiter {
            let art = phrases(lex, region, text, w, s, n, &kasus_list, true);
            if let Some(amin) = art.iter().map(|c| c.0).min() {
                for (c, p, _) in &art {
                    if *c == amin && !suggestions.contains(p) {
                        suggestions.push(p.clone());
                    }
                }
            }
        }
        suggestions.truncate(MAX_VORSCHLAEGE);
    }
    // Paket 17R: Uhrzeit mit "um": "um einer Uhr" ist "um ein Uhr" (Zahlwort "ein" wie RK-G1-051), nicht "um eine Uhr" (Akkusativ des Nomens).
    if s + 1 == n
        && w[n].lower().as_ref() == "uhr"
        && vor.as_ref().is_some_and(|(p, _)| p.as_str() == "um")
        && matches!(
            w[s].lower().as_ref(),
            "einer" | "einem" | "eine" | "einen" | "eines"
        )
    {
        suggestions = vec![format!("{} {}", like_input(w[s].text, "ein"), w[n].text)];
    }
    let (start, end) = (w[s].start, w[n].end);
    let Some(anker) = text.get(start as usize..end as usize) else {
        return;
    };
    let Some(rule_eigen) = rule_index(rule_id) else {
        return;
    };
    let Some(ersetzt) = platz_schaffen_loeser(ctx, start, end, &suggestions, geregelt) else {
        return;
    };
    let rule = ersetzt.unwrap_or(rule_eigen);
    // Veraltete Form (ARCHAISCH_FEHLER) in Epoche 1901: Hinweis ohne automatische Ersetzung (wie GL2C-003).
    let archaisch = w[k.s..=k.kopf()]
        .iter()
        .any(|x| ARCHAISCH_FEHLER.contains(&x.lower().as_ref()));
    let hinweis = archaisch && ctx.epoch == crate::rules::EPOCHE_1901;
    let eindeutig = suggestions.len() == 1 && !hinweis;
    let repl: Vec<Replacement> = suggestions
        .iter()
        .take(MAX_VORSCHLAEGE)
        .map(|v| Replacement {
            value: v.clone(),
            safety: if eindeutig {
                EditSafety::MultiToken
            } else {
                EditSafety::SuggestOnly
            },
        })
        .collect();
    let struktur_kennung = if kern.iter().any(|b| b.kind == BedKind::NpFlex) {
        "np-flexion"
    } else if geregelt {
        "np-praep-kasus"
    } else {
        "np-kongruenz"
    };
    let mut evidence = vec![
        ev("structure", struktur_kennung),
        ev("anchor", anker),
        ev("expected", &suggestions[0]),
        ev("kasus", kasus_list[0]),
    ];
    if let Some((p, _)) = &vor {
        evidence.push(ev("praeposition", p));
    }
    // G34 calibration: a solver finding that takes over the rule KONGRUENZ-0001 is only a hint in a text of the old spelling, like the finding it replaces.
    let historical = rule == rule_index(ID_KONG_PARITAET).unwrap_or(u16::MAX)
        && crate::rules::document::old_spelling(text);
    if historical {
        evidence.push(ev("epoch", super::kongruenz::EPOCH_OLD_SPELLING));
    }
    let art = if hinweis || historical {
        Kind::Hint
    } else {
        Kind::Error
    };
    ctx.push_with_kind(
        Finding {
            rule,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl,
            konfidenz: if historical {
                KONFIDENZ_REDE
            } else {
                KONFIDENZ
            },
            evidence,
        },
        art,
    );
}

/// Billige Vorprüfung auf Tags (ohne Lesartenaufbau): ein Begleiter oder Adjektiv, dem über Adjektive ein Nomen folgt. Ohne dieses
/// Muster kann keine Nominalphrase des Lösers entstehen; der Löser läuft dann nicht (Laufzeit, GL-R §3).
fn np_window(w: &[Wd]) -> Vec<(usize, usize)> {
    // Wortmerkmale einmal je Wort (Laufzeit): Adjektiv (Präfix ADJ: bzw. Suffix :ADJ), Vorwort (Artikel, Demonstrativ-, Possessiv-,
    // Indefinitpronomen), Nomen (SUB:, EIG:), Verb, Präposition.
    const ADJ_P: u8 = 1;
    const ADJ_S: u8 = 2;
    const VOR: u8 = 4;
    const SUB: u8 = 8;
    const EIG: u8 = 16;
    const VER: u8 = 32;
    const PRP: u8 = 64;
    let fl: Vec<u8> = w
        .iter()
        .map(|x| {
            let mut f = 0u8;
            for a in &x.an {
                let t: &str = &a.tag;
                // Nach dem ersten Zeichen unterscheiden (Laufzeit); die Präfixe sind unverändert.
                match t.as_bytes().first() {
                    Some(b'A') => {
                        if t.starts_with("ADJ:") {
                            f |= ADJ_P;
                        } else if t.starts_with("ART:") {
                            f |= VOR;
                        }
                    }
                    Some(b'P') => {
                        if t.starts_with("PRO:DEM")
                            || t.starts_with("PRO:POS")
                            || t.starts_with("PRO:IND")
                        {
                            f |= VOR;
                        } else if t.starts_with("PRP") {
                            f |= PRP;
                        }
                    }
                    Some(b'S') if t.starts_with("SUB:") => f |= SUB,
                    Some(b'E') if t.starts_with("EIG:") => f |= EIG,
                    Some(b'V') if t.starts_with("VER") => f |= VER,
                    _ => {}
                }
                if t.ends_with(":ADJ") {
                    f |= ADJ_S;
                }
            }
            f
        })
        .collect();
    let adj = |i: usize| fl[i] & (ADJ_P | ADJ_S) != 0;
    let preface = |i: usize| fl[i] & (ADJ_P | ADJ_S | VOR) != 0;
    let head = |i: usize| fl[i] & (SUB | EIG) != 0;
    let mut out: Vec<(usize, usize)> = Vec::new();
    // Mehrere Vorwörter führen zum selben Kopf (Adjektive vor einem Nomen): das erste Fenster umfasst die übrigen, es genügt.
    let mut last_head: Option<usize> = None;
    for i in 0..w.len() {
        if !preface(i) {
            continue;
        }
        if let Some(j) = (i + 1..w.len().min(i + 5)).find(|&j| head(j) && (i + 1..j).all(adj)) {
            if last_head == Some(j) {
                continue;
            }
            last_head = Some(j);
            // Fenster: die Präposition direkt davor (sie gehört zur Rektion des Lösers), sonst der Begleiter; bis zum Kopf. Ein Wort
            // darüber hinaus nur für Gen-regierende Adjektive und für Adjektive mit Nomen dahinter. Die Kontextprüfungen (nach und
            // nach, nach wie vor, vom Throne aus, Relativpronomen nach Komma) lesen den ganzen Teilsatz (nominalphrase).
            let mut beginn = i;
            if i >= 1 && fl[i - 1] & PRP != 0 {
                beginn = i - 1;
            } else if i >= 2 && fl[i - 2] & PRP != 0 && fl[i - 1] & VER == 0 {
                beginn = i - 2;
            }
            let mut ende = j + 1;
            // Ein nominales Folgewort (Adjektiv, Nomen) gehört zum Fenster, damit der Löser eine zweite Nominalphrase erkennt
            // („seines Vaters Tod“: kein Kettenkonflikt, wenn „Tod“ fehlt).
            if ende < w.len() && fl[ende] & (ADJ_P | SUB | EIG) != 0 {
                ende += 1;
            }
            // Adjektive nach dem Kopf und ein Nomen dahinter („meines Freundes rätselhaftem Ende“): das Fenster reicht bis zum Nomen.
            let mut m = j + 1;
            while m < w.len() && fl[m] & ADJ_P != 0 {
                m += 1;
            }
            if m > j + 1 && m < w.len() && fl[m] & SUB != 0 {
                ende = ende.max(m + 1);
            }
            // Gen-regierendes Adjektiv nach dem Kopf („seines Namens würdig“) gehört zum Fenster, auch wenn es als Verb analysiert ist.
            if j + 1 < w.len()
                && GENITIV_ADJEKTIVE
                    .iter()
                    .any(|g| w[j + 1].text.eq_ignore_ascii_case(g))
            {
                ende = ende.max(j + 2);
            }
            out.push((beginn, ende.min(w.len())));
        }
    }
    out
}

/// Merkmalsmengen eines Wortes aus den Tags (Bitmasken): Kasus (NOM 1, AKK 2, DAT 4, GEN 8), Numerus (SIN 1, PLU 2), Genus (MAS 1,
/// FEM 2, NEU 4). Ein Merkmal ohne Angabe bleibt 0 und zählt nicht.
fn merkmal_mengen(w: &Wd) -> (u8, u8, u8) {
    let (mut k, mut n, mut g) = (0u8, 0u8, 0u8);
    for a in &w.an {
        // OPT-1: Teile über Bytes (Trenner ':' und '+' sind ASCII); dieselben Teile wie split(|c| c == ':' || c == '+').
        for t in a.tag.as_bytes().split(|&b| b == b':' || b == b'+') {
            if t == b"NOM" {
                k |= 1;
            } else if t == b"AKK" {
                k |= 2;
            } else if t == b"DAT" {
                k |= 4;
            } else if t == b"GEN" {
                k |= 8;
            } else if t == b"SIN" {
                n |= 1;
            } else if t == b"PLU" {
                n |= 2;
            } else if t == b"MAS" {
                g |= 1;
            } else if t == b"FEM" {
                g |= 2;
            } else if t == b"NEU" {
                g |= 4;
            }
        }
    }
    (k, n, g)
}

/// Notwendige Bedingung für einen Konflikt im Fenster: Die Merkmalsmengen der Wörter (Kasus, Numerus, Genus) haben keinen
/// gemeinsamen Wert, oder ein Wort ist nur als unflektiertes Adjektiv analysiert, oder eine Präposition regiert einen Kasus, den
/// der Rest nicht trägt. Ohne Verdacht bleibt der (teure) Löser aus.
fn konfliktverdacht(w: &[Wd], masken: &[(u8, u8, u8)], praep_front: bool) -> bool {
    let (mut k, mut n, mut g) = (0xFFu8, 0xFFu8, 0xFFu8);
    let (mut k_any, mut n_any, mut g_any) = (false, false, false);
    for (x, &(wk, wn, wg)) in w.iter().zip(masken) {
        // Ein Wort ohne jede Kasuslesart, aber mit prädikativer Adjektivlesart (ADJ:PRD): unflektiert (NP-FLEX-Verdacht).
        if wk == 0 && x.an.iter().any(|a| a.tag.contains("PRD")) {
            return true;
        }
        if wk != 0 {
            k &= wk;
            k_any = true;
        }
        if wn != 0 {
            n &= wn;
            n_any = true;
        }
        if wg != 0 {
            g &= wg;
            g_any = true;
        }
        if (k_any && k == 0) || (n_any && n == 0) || (g_any && g == 0) {
            return true;
        }
    }
    // Bei einer Präposition am Fensteranfang: die Kombinationen (Kasus, Numerus, Genus) je Lesart. „von meinen Freund“ hat keine
    // gemeinsame Lesart (Dativ-Plural gegen Singular), obwohl jede Einzelmenge einen Wert teilt.
    if praep_front {
        let mut acc = 0x00FF_FFFFu32;
        for x in w {
            let m = kombi_menge(x);
            if m == 0 {
                continue;
            }
            acc &= m;
            if acc == 0 {
                return true;
            }
        }
    }
    false
}

/// Kombinationen (Kasus, Numerus, Genus) eines Wortes als Bitmenge (24 Bit): Bit k·6 + n·3 + g mit k in NOM, AKK, DAT, GEN, n in
/// SIN, PLU, g in MAS, FEM, NEU. Je Lesart die Merkmale, die der Tag angibt; fehlende Merkmale umfassen alle Werte. Nur nominale
/// Lesarten (Begleiter, Pronomen, Nomen, Adjektiv, Präposition) zählen.
fn kombi_menge(w: &Wd) -> u32 {
    let mut out = 0u32;
    for a in &w.an {
        if !(["ART:", "PRO:", "SUB:", "EIG:", "ADJ:", "PRP"]
            .iter()
            .any(|p| a.tag.starts_with(p))
            || a.tag.ends_with(":ADJ"))
        {
            continue;
        }
        let (mut ks, mut ns, mut gs) = (0u32, 0u32, 0u32);
        // OPT-1: Teile über Bytes wie in merkmal_mengen (gleiche Teile, gleiche Bits).
        for t in a.tag.as_bytes().split(|&b| b == b':' || b == b'+') {
            if t == b"NOM" {
                ks |= 1;
            } else if t == b"AKK" {
                ks |= 2;
            } else if t == b"DAT" {
                ks |= 4;
            } else if t == b"GEN" {
                ks |= 8;
            } else if t == b"SIN" {
                ns |= 1;
            } else if t == b"PLU" {
                ns |= 2;
            } else if t == b"MAS" {
                gs |= 1;
            } else if t == b"FEM" {
                gs |= 2;
            } else if t == b"NEU" {
                gs |= 4;
            }
        }
        let ks = if ks == 0 { 0b1111 } else { ks };
        let ns = if ns == 0 { 0b11 } else { ns };
        let gs = if gs == 0 { 0b111 } else { gs };
        for k in 0..4u32 {
            if ks & (1 << k) == 0 {
                continue;
            }
            for n in 0..2u32 {
                if ns & (1 << n) == 0 {
                    continue;
                }
                for g in 0..3u32 {
                    if gs & (1 << g) != 0 {
                        out |= 1 << (k * 6 + n * 3 + g);
                    }
                }
            }
        }
    }
    out
}

/// Präzisionsausschlüsse einer Kette: Kopf mit adjektivischer Lesart (substantiviert), Quantoren, Pronomen als Begleiter,
/// adjektivische Glieder mit Großbuchstaben (Eigennamen), feste Wendungen.
fn exclusion_free(_lex: &dyn Lexicon, text: &str, w: &[Wd], k: &struktur::Kette) -> bool {
    let kopf = &w[k.kopf()];
    // Substantiviertes Adjektiv oder substantivierter Infinitiv („das Kollern“, „das Auslugen“) als Kopf: kein Nomen im Sinne der
    // Kongruenz, die Lesart ist mehrdeutig.
    if kopf.an.iter().any(|a| a.tag.ends_with(":ADJ"))
        || kopf.an.iter().all(|a| a.tag.ends_with(":INF"))
    {
        return false;
    }
    // Grammatik-eigene Lexikergänzung (Fachurteil G27, Freigabe durch Opus offen): „das Kollern“ ist ein substantivierter
    // Infinitiv im Neutrum. Bis zur Freigabe im Lexikon keine Aussage über diese Form; ebenso Lexiklücken der Pluralformen.
    if LEXIKLUECKEN.contains(&kopf.lower().as_ref()) {
        return false;
    }
    // Ohne Genus im Lexikon keine Kongruenzaussage (Regel „Nomen ohne Genus“ bleibt höchstens wahrscheinlich).
    if kopf.an.iter().all(|a| np::genus_from(&a.tag).is_none()) {
        return false;
    }
    // Abkürzungen in Großbuchstaben („IT“) haben kein Genus im Lexikon; keine Kongruenzaussage.
    if kopf.text.len() > 1 && kopf.text.chars().all(|c| !c.is_lowercase()) {
        return false;
    }
    // Lexiklücke: ein nur als Plural analysiertes Wort auf -en mit singularischem Begleiter ist häufig ein nominalisierter
    // Infinitiv („dem Auslugen“). Dann keine Aussage über den Numerus.
    let head_only_plural =
        kopf.an.iter().all(|a| a.tag.contains(":PLU:")) && kopf.text.ends_with("en");
    let singular_front = (k.s..k.kopf()).any(|j| {
        w[j].an.iter().any(|a| a.tag.contains(":SIN:"))
            && !w[j].an.iter().any(|a| a.tag.contains(":PLU:"))
    });
    if head_only_plural && singular_front {
        return false;
    }
    #[expect(
        clippy::needless_range_loop,
        reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
    )]
    for j in k.s..=k.kopf() {
        if w[j]
            .an
            .iter()
            .any(|a| QUANTOREN.contains(&a.lemma.to_lowercase().as_str()))
        {
            return false;
        }
    }
    // „ihr“ und „ihre“ sind zugleich Personalpronomen („bereitet ihr Freude“): dann keine Kettenaussage.
    if matches!(w[k.s].lower().as_ref(), "ihr" | "ihre")
        && w[k.s].an.iter().any(|a| a.tag.starts_with("PRO:PER"))
    {
        return false;
    }
    #[expect(
        clippy::needless_range_loop,
        reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
    )]
    for j in (k.s + 1)..k.kopf() {
        if w[j].text.chars().next().is_some_and(char::is_uppercase) {
            return false;
        }
    }
    // Eigenname als Kopf; Bindestrich-Koordination („Buch- und Kunsthandlung“); „kein“ (Pluralformen fehlen im Lexikon).
    if kopf.an.iter().any(|a| a.tag.starts_with("EIG")) {
        return false;
    }
    #[expect(
        clippy::needless_range_loop,
        reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
    )]
    for j in k.s..=k.kopf() {
        if text
            .get(w[j].end as usize..)
            .is_some_and(|r| r.starts_with('-'))
        {
            return false;
        }
        if w[j].lower().starts_with("kein") {
            return false;
        }
    }
    // Feste Wendungen und Rahmen: „um … willen“, „zu … tragen“, „über die Maßen“, „in aller Bequemlichkeit“.
    let from = k.s.saturating_sub(2);
    let to = (k.kopf() + 2).min(w.len() - 1);
    let umfeld = text
        .get(w[from].start as usize..w[to].end as usize)
        .unwrap_or("")
        .to_lowercase();
    if [
        "über die maßen",
        "in aller bequemlichkeit",
        "sorge tragen",
        "bei weitem",
        "von weitem",
        "auf gut glück",
    ]
    .iter()
    .any(|f| umfeld.contains(f))
    {
        return false;
    }
    if w.get(k.kopf() + 1)
        .is_some_and(|x| x.text.eq_ignore_ascii_case("willen"))
    {
        return false;
    }
    true
}

/// Kasus des Begleiters einer Kette (ohne Präposition): die Kasus seiner Lesarten, in der Reihenfolge NOM, AKK, DAT, GEN.
fn kasus_des_begleiters(lex: &dyn Lexicon, beg: &Wd) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    for a in beg.an.iter().filter(|a| begleiter_lesart(lex, beg, a)) {
        if let Some(k) = np::kasus_from(&a.tag) {
            let k: &'static str = match k {
                "NOM" => "NOM",
                "AKK" => "AKK",
                "DAT" => "DAT",
                "GEN" => "GEN",
                _ => continue,
            };
            if !out.contains(&k) {
                out.push(k);
            }
        }
    }
    out.sort_by_key(|k| {
        ["NOM", "AKK", "DAT", "GEN"]
            .iter()
            .position(|x| x == k)
            .unwrap_or(4)
    });
    out
}

/// Endung der Adjektive nach einer Begleiterlesart: schwach nach bestimmten Artikeln und Demonstrativa, gemischt nach
/// Ein-Wörtern und Possessiva, stark nach unflektierten Pluralbegleitern. None: unbekannte Begleiterklasse (kein Befund).
fn ending_begleiter(b: &An) -> Option<&'static str> {
    match np::class_begleiter(b) {
        Some(np::Klasse::Schwach) => Some("DEF"),
        Some(np::Klasse::Gemischt) => Some("IND"),
        Some(np::Klasse::Stark) => Some("SOL"),
        None if b.tag.starts_with("PRO:DEM:") => Some("DEF"),
        None => None,
    }
}

/// Form eines attributiven Adjektivs für das Ziel (Kasus, Numerus, Genus) mit der Endungsklasse. Anders als
/// np::adjektiv_ziel genügt jede Adjektivlesart des Wortes, also auch die unflektierte (ohne Flexionsmerkmal) und die
/// adjektivisch flektierte Nomenlesart (Tag SUB:…:ADJ). Die Schreibweise folgt der Eingabe.
fn adj_form(
    lex: &dyn Lexicon,
    region: Region,
    w: &Wd,
    ziel: (&'static str, &'static str, &'static str),
    ending: &str,
) -> Option<String> {
    // Superlativ-Verdacht („bestes Automat“): eine Ersatzform aus dem Grundstufenlemma („guter“) änderte die Steigerungsstufe.
    let t = w.lower();
    // Paket 16 (Ziel B): Die Ordnungszahl „erste“ und „nächste“ (Lemma „erst“, „nächst“) ist kein Superlativ einer Grundstufe.
    let ordnungszahl = t.starts_with("erst") || t.starts_with("nächst");
    if !ordnungszahl
        && (t.starts_with("best")
            || ["ste", "sten", "stes", "stem", "ster"]
                .iter()
                .any(|e| t.ends_with(e)))
    {
        return None;
    }
    for a in
        w.an.iter()
            .filter(|a| np::adjektiv_tag(&a.tag) || a.tag.ends_with(":ADJ"))
    {
        let degree = np::degree(&a.tag);
        let tag = format!("ADJ:{}:{}:{}:{degree}:{ending}", ziel.0, ziel.1, ziel.2);
        let lemma = a.lemma.to_lowercase();
        for f in np::forms(lex, &lemma, &tag) {
            let f = like_input(w.text, &f);
            if attested(lex, region, &f, ziel.0, ziel.1, None) {
                return Some(f);
            }
        }
    }
    None
}

/// Schreibung der Eingabe übernehmen: Großanfang nur, wenn die Eingabe großgeschrieben ist.
fn like_input(input: &str, form: &str) -> String {
    if input.chars().next().is_some_and(char::is_uppercase) {
        let mut zeichen = form.chars();
        match zeichen.next() {
            Some(c) => c.to_uppercase().chain(zeichen).collect(),
            None => String::new(),
        }
    } else {
        form.to_string()
    }
}

/// Bedingungsarten, die dieser Befund benutzt: Nominalphrasen-Konflikte, die strukturellen Glieder der Kette und die
/// Präpositionsrektion. Die Glieder sind innerhalb der Kette ohnehin nominal; ihr Konflikt wird nur mit einem Kasus-,
/// Genus-, Numerus- oder Flexionskonflikt oder mit der Rektion gemeldet (siehe nominalphrase).
fn allowed(art: BedKind) -> bool {
    matches!(
        art,
        BedKind::NpKasus
            | BedKind::NpGenus
            | BedKind::NpNumerus
            | BedKind::NpDeklination
            | BedKind::NpStark
            | BedKind::NpFlex
            | BedKind::NpMember
            | BedKind::NpHead
            | BedKind::PraepRektion
            | BedKind::PraepRequired
    )
}

/// Konfliktarten innerhalb der Nominalphrase (ohne Präpositionsrektion allein).
fn np_conflict(art: BedKind) -> bool {
    matches!(
        art,
        BedKind::NpKasus
            | BedKind::NpGenus
            | BedKind::NpNumerus
            | BedKind::NpDeklination
            | BedKind::NpStark
            | BedKind::NpFlex
    )
}

/// Paket 17R: Rückgabe zusätzlich mit dem Numerus der Phrase; `mit_artikel` bildet für eine Phrase ohne Begleiter mit Adjektiv die Variante mit
/// ergänztem bestimmtem Artikel und schwacher Adjektivendung („mit kalten Wasser“ → „mit dem kalten Wasser“).
/// Ganze Phrasen aus den Kasus-Zielen: je Kombination aus Nomenlesart, Numerus, Kasus und Begleiterlesart die Wörter, die sich
/// ändern müssen (Nomen, Begleiter, Adjektive). Jede neue Form ist im Lexikon mit dem Ziel belegt. Rückgabe: (Zahl geänderter
/// Wörter, Phrasentext).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn phrases(
    lex: &dyn Lexicon,
    region: Region,
    text: &str,
    w: &[Wd],
    s: usize,
    n: usize,
    kasus: &[&'static str],
    with_artikel: bool,
) -> Vec<(usize, String, &'static str)> {
    let mut out: Vec<(usize, String, &'static str)> = Vec::new();
    let kopf = &w[n];
    let beg_present = s < n && w[s].an.iter().any(|a| begleiter_lesart(lex, &w[s], a));
    let adj_start = if beg_present { s + 1 } else { s };
    for nom in kopf
        .an
        .iter()
        .filter(|a| np::nomen_tag(&a.tag) && !a.tag.ends_with(":ADJ"))
    {
        let Some(genus) = np::genus_from(&nom.tag) else {
            continue;
        };
        for &k in kasus {
            for nu in ["SIN", "PLU"] {
                let Some(ntag) = np::tag_with(&nom.tag, k, nu, Some(genus)) else {
                    continue;
                };
                let nformen: Vec<String> = np::forms(lex, &nom.lemma, &ntag)
                    .into_iter()
                    .filter(|f| attested(lex, region, f, k, nu, Some(genus)))
                    .collect();
                // Dativ-e („dem Manne“, „mit guten Freunde“) ist eine gehobene Nebenform. Hat der Dativ Singular eine Form ohne -e,
                // ist nur sie Ersatz; sonst bliebe „gutem Freunde“ mit einer Änderung als kleinster Ersatz.
                let nformen: Vec<String> =
                    if k == "DAT" && nu == "SIN" && nformen.iter().any(|f| !f.ends_with('e')) {
                        nformen.into_iter().filter(|f| !f.ends_with('e')).collect()
                    } else {
                        nformen
                    };
                // Paket 17R: Ein schwaches Maskulinum (N-Deklination, Tabelle KONGRUENZ-0005) hat im Singular außerhalb des Nominativs die Endung
                // -(e)n; die Nominativform bleibt dort kein Ersatz (sonst "unserem Nachbar" als kleinster Ersatz für "unseren Nachbar").
                // F5c: one access to the attested table (kongruenz/weak_masculines.rs). Where the plural of the entry differs from its
                // weak form („Herr“: „Herrn“, plural „Herren“), the plural form is no suggestion for the oblique singular either,
                // although the dictionary also reads „Herren“ as a singular („den alten Herr“ → „den alten Herrn“).
                let nformen: Vec<String> =
                    match super::kongruenz::weak_masculines::weak_masculine(&nom.lemma)
                        .map(|entry| (entry.lemma, entry.weak, entry.plural))
                    {
                        Some((grund, schwach, plural)) if nu == "SIN" && k != "NOM" => {
                            let mut v: Vec<String> = nformen
                                .into_iter()
                                .filter(|f| f != grund && (plural == schwach || f != plural))
                                .collect();
                            if v.is_empty() {
                                v.push(schwach.to_string());
                            }
                            v
                        }
                        _ => nformen,
                    };
                if nformen.is_empty() {
                    continue;
                }
                // Begleiterlesarten mit ihrer Endung je Ziel; ohne Begleiter gilt die starke Endung.
                let mut beg: Vec<(String, &'static str)> = Vec::new();
                if beg_present {
                    for b in w[s].an.iter().filter(|b| begleiter_lesart(lex, &w[s], b)) {
                        let Some(endung) = ending_begleiter(b) else {
                            continue;
                        };
                        let Some(btag) = np::tag_with(&b.tag, k, nu, Some(genus)) else {
                            continue;
                        };
                        for f in np::forms(lex, &b.lemma, &btag) {
                            // Pronomen nur mit dem Stamm der Eingabe (sonst fremde Stämme wie „Ihrem“ zu „meinen“); die
                            // unflektierte Stammform „dies“ ist keine attributive Form.
                            if !b.tag.starts_with("ART:") && !np::stem_fits(w[s].text, &b.lemma, &f)
                            {
                                continue;
                            }
                            if b.tag.starts_with("PRO:DEM:") && f == "dies" {
                                continue;
                            }
                            if !attested(lex, region, &f, k, nu, Some(genus)) {
                                continue;
                            }
                            // Schreibung der Eingabe (Großanfang am Satzanfang: „Dem Kind“).
                            let f = like_input(w[s].text, &f);
                            if !beg.iter().any(|(x, _)| *x == f) {
                                beg.push((f, endung));
                            }
                        }
                    }
                    if beg.is_empty() {
                        continue;
                    }
                } else if with_artikel {
                    if adj_start >= n {
                        continue;
                    }
                    for af in np::forms(lex, "der", &format!("ART:DEF:{k}:{nu}:{genus}")) {
                        if attested(lex, region, &af, k, nu, Some(genus))
                            && !beg.iter().any(|(x, _)| *x == af)
                        {
                            beg.push((af, "DEF"));
                        }
                    }
                    if beg.is_empty() {
                        continue;
                    }
                } else {
                    beg.push((String::new(), "SOL"));
                }
                for nf in &nformen {
                    for (bf, endung) in &beg {
                        let mut replacement: Vec<(usize, String)> = Vec::new();
                        if *nf != kopf.text {
                            replacement.push((n, nf.clone()));
                        }
                        if beg_present && *bf != w[s].text {
                            replacement.push((s, bf.clone()));
                        }
                        let mut ok = true;
                        #[expect(
                            clippy::needless_range_loop,
                            reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
                        )]
                        for j in adj_start..n {
                            match adj_form(lex, region, &w[j], (k, nu, genus), endung) {
                                Some(f) => {
                                    if with_artikel && j == adj_start {
                                        replacement.push((j, format!("{} {}", bf, f)));
                                    } else if f != w[j].text {
                                        replacement.push((j, f));
                                    }
                                }
                                None => {
                                    ok = false;
                                    break;
                                }
                            }
                        }
                        if !ok {
                            continue;
                        }
                        if let Some(p) = np::phrase_ersetzt(text, w, s, n, &replacement) {
                            out.push((replacement.len(), p, nu));
                        }
                    }
                }
            }
        }
    }
    out
}
