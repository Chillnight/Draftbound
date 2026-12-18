// W7-GrammatikEngine: Familie KOMMA, paariges Komma bei Apposition und Einschub OG-DE-KOMMA-0008 (M4-D13), vorbehaltlich C0.
// Normbezug: Q-N01 RW2024 § 72 E1 (Z. 13004–13005: ist ein Zusatz eingeschoben, steht links und rechts ein Komma; Z. 13111–13117:
// Zusätze zu Nomen) und § 73 E1 (Z. 13802–13803: eingeschobener Nebensatz steht links und rechts im Komma).
// Muster A (Apposition): Der erste Teilsatz des Satzes ist eine Nominalphrase mit Artikel oder Titel, die im Nominativ
// steht (Subjekt). Der zweite Teilsatz beginnt mit einer Nominalphrase im Nominativ mit demselben Numerus; unmittelbar
// danach folgt ein finites Verb der 3. Person im gleichen Numerus. Das Komma nach der Apposition fehlt. Befund am Kopf der
// Apposition. Eigennamen allein bleiben ohne Befund (Gefahr der Anrede: „Anna, Peter kommt“).
// Muster B (Einschub mit Verb des Sagens): Nach dem Subjekt steht im zweiten Teilsatz ein Verb des Sagens, danach ein
// Personalpronomen und das finite Verb des Hauptsatzes. Das Komma hinter dem Pronomen fehlt. Befund am Pronomen.
// Wo ein Muster passt, entsteht höchstens ein Befund je Satz. Komplexität je Satz O(W) mit W Wörtern der beiden Teilsätze.
use super::hilfe;
use super::liste_m3 as m3;
use super::lowercase;
use super::{finding_word, finding_word_kind, Part};
use crate::contract::{Boundary, Kind};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, Ctx};

/// Regel-ID (Index zur Laufzeit über rule_index).
pub const ID_0008: &str = "OG-DE-KOMMA-0008";
/// Konfidenzen (Tausendstel). GLP1-009 (Apposition, § 72 E1): 900, alle Befunde haben Begleiter oder Eigennamen.
/// GLP1-011 (Einschub mit Verb des Sagens, § 72 E1): sicherer Teilzweig (er/sie, starkes Verb des Sagens) 900, Rest 820 (Kennung).
const KONF_APPOSITION: u16 = 900;
const KONF_EINSCHUB: u16 = 820;
const KONF_EINSCHUB_SICHER: u16 = 900;
/// Relativpronomen-Formen (Kleinschreibung), mit denen ein Relativsatz statt einer Apposition beginnen kann (D13b).
const RELATIV_FORMEN: [&str; 7] = ["der", "die", "das", "dem", "den", "deren", "dessen"];
/// GLP1-010 (erstes Komma bei spezifischer Charakterisierung, § 72 E2, Beispiel „Der dümmste Räuber, Hotzenplotz, stiehlt …“).
/// Opus 2026-10-19 (c): ohne Belege (n = 0) nur Hinweis (H) mit 850, bis Belege vorliegen.
const KONF_ERSTES_KOMMA: u16 = 850;
/// Titel vor dem Kopfnomen: die Phrase bildet mit dem Namen eine Einheit, kein Komma (§ 72 E2). Eigene Liste, Kleinschreibung.
const TITEL: &[&str] = &[
    "bürgermeister",
    "bürgermeisterin",
    "direktor",
    "direktorin",
    "doktor",
    "dr",
    "frau",
    "fürst",
    "fürstin",
    "graf",
    "gräfin",
    "herr",
    "herzog",
    "kaiser",
    "kaiserin",
    "kanzler",
    "kanzlerin",
    "könig",
    "königin",
    "minister",
    "ministerin",
    "papst",
    "präsident",
    "präsidentin",
    "prinz",
    "prinzessin",
    "professor",
    "prof",
    "senator",
    "senatorin",
];
/// Verben des Mitteilens neben den Sprechverben, die im Einschub „so hörte ich“ stehen (GL-2a, Glossarzeile 14.12). Eigene Liste.
const MITTEILUNG: &[&str] = &["erfahren", "hören", "lesen"];

/// Prüft den Satzanfang auf eine Apposition oder einen Einschub ohne schließendes Komma. O(W).
pub fn check(ctx: &mut Ctx, parts: &[Part]) {
    check_first_komma(ctx, parts);
    let (Some(t1), Some(t2)) = (parts.first(), parts.get(1)) else {
        return;
    };
    if t1.boundary != Boundary::Comma || t1.rede || t2.rede {
        return;
    }
    let np1 = &t1.words;
    // NP1 füllt den ganzen ersten Teilsatz aus und trägt einen Artikel oder einen Titel (Substantiv am Anfang).
    if hilfe::np_end(np1, 0) != Some(np1.len()) {
        return;
    }
    // NP1 mit Artikel oder als Titel + Name („Herr Berger“). Ein einzelnes Substantiv („Dankbarkeit“, „O“) reicht nicht.
    let Some(erstes) = np1.first() else { return };
    let title_name = hilfe::substantiv(erstes) && np1.get(1).is_some_and(hilfe::eigenname);
    if !(hilfe::artikel(erstes) || title_name) {
        return;
    }
    let p1 = hilfe::np_pairs(np1, 0, np1.len());
    let mut nominativ: Vec<&str> = Vec::new();
    for (k, n) in &p1 {
        if *k == "NOM" && !nominativ.contains(n) {
            nominativ.push(*n);
        }
    }
    // Mehrdeutigkeit: genau ein Numerus im Nominativ, sonst kein Befund.
    let [numerus] = nominativ.as_slice() else {
        return;
    };
    let numerus: &str = numerus;
    if !pattern_apposition(ctx, t2, numerus, erstes) {
        pattern_insertion(ctx, t2, numerus);
    }
}

/// Begleiterklasse eines Wortes: bestimmter Artikel (ART:DEF), unbestimmter Artikel (ART:IND) oder keine (None). D13c.
fn begleiter_class(w: &Wd) -> Option<&'static str> {
    if w.declared {
        return None;
    }
    if w.an.iter().any(|a| a.tag.starts_with("ART:DEF")) {
        return Some("bestimmt");
    }
    if w.an.iter().any(|a| a.tag.starts_with("ART:IND")) {
        return Some("unbestimmt");
    }
    None
}

/// Muster A: NP2 im Nominativ mit gleichem Numerus, danach das finite Verb der 3. Person. Befund am Kopf von NP2.
fn pattern_apposition(ctx: &mut Ctx, t2: &Part, numerus: &str, np1_start: &Wd) -> bool {
    // D13d: Die Bezugsphrase (NP1) muss mit einem bestimmten oder unbestimmten Artikel beginnen. Titel + Name („Herr
    // Müller“), Eigennamen und Possessivphrasen („Mein Freund“) können eine Anrede (Vokativ) sein; sie sind als Bezug
    // ausgeschlossen. Bekannter Recall-Verlust (Präzision vor Recall). Muster B bleibt unverändert.
    if begleiter_class(np1_start).is_none() {
        return false;
    }
    let w = &t2.words;
    let Some(e2) = hilfe::np_end(w, 0) else {
        return false;
    };
    let Some(verb) = w.get(e2) else { return false };
    if !hilfe::only_verb(verb) || !hilfe::verb_3(verb, numerus) {
        return false;
    }
    let p2 = hilfe::np_pairs(w, 0, e2);
    if !p2.iter().any(|(k, n)| *k == "NOM" && *n == numerus) {
        return false;
    }
    let Some(head) = e2.checked_sub(1).and_then(|i| w.get(i)) else {
        return false;
    };
    // Eine Apposition hat einen Artikel oder ist ein Eigenname; ein Substantiv ohne Begleiter („Wohlhabenderen“) ist
    // meist ein Glied einer Reihung ohne Komma am Ende und bleibt ohne Befund.
    let with_begleiter = w.first().is_some_and(hilfe::artikel) || hilfe::eigenname(head);
    if !with_begleiter {
        return false;
    }
    // D13c: Beginnen beide Nominalphrasen mit demselben Artikel, beide unbestimmt oder beide bestimmt, kann es eine
    // asyndetische Reihung gleichrangiger Glieder sein („Eine Hand, ein Arm kam zum Vorschein.“, „Der Wind, der Regen
    // peitschte“). Mehrdeutigkeit führt zu keinem Befund.
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): gleiche Begleiterklasse unterdrückt den Befund.
    let class_1 = begleiter_class(np1_start);
    if class_1.is_some() && class_1 == w.first().and_then(begleiter_class) {
        return false;
    }
    // D13b (Fehlalarm bei Relativsatz; Q-N01 § 73 E1, Z. 13789–13803): Steht das finite Verb als letztes Wort des Teilsatzes,
    // schließt ein Komma oder Gedankenstrich danach einen eingeschobenen Relativsatz oder Nebensatz mit Verbletztstellung.
    // Das ist kein Befund. Bei Satzende bleibt ein Befund nur aus, wenn die Phrase mit einem Relativpronomen beginnt.
    let verb_last = e2 + 1 == w.len();
    if verb_last && matches!(t2.boundary, Boundary::Comma | Boundary::Dash) {
        return false;
    }
    let relativ_start = w
        .first()
        .is_some_and(|x| RELATIV_FORMEN.contains(&&*lowercase(x.text)));
    if verb_last && relativ_start {
        return false;
    }
    let evidence = vec![
        ev("anchor", head.text),
        ev("verb", verb.text),
        ev("expected", "comma"),
        ev("structure", "apposition"),
        ev("number", numerus),
    ];
    finding_word(ctx, ID_0008, head, KONF_APPOSITION, evidence);
    true
}

/// GL-2a (Glossarzeile 14.17, Ergänzung): das erste Komma fehlt bei charakterisierendem Bezug. Der erste Teilsatz (ohne Komma)
/// beginnt mit einer Nominalphrase mit Artikel, mindestens einem Adjektiv im Superlativ und einem Substantivkopf; danach folgt ein
/// Eigenname (Apposition) und unmittelbar darauf ein finites Verb der 3. Person im Numerus der Nominalphrase. Die spezifische
/// Charakterisierung macht den Eigennamen zum Zusatz, der Komma verlangt (§ 72 E2, Textauszug Z. 13349–13390). Positive Adjektive
/// („die arme Tante Marie“) lassen nach § 72 E2 beide Lesarten zu („in manchen Fällen“) und bleiben ohne Befund. Titel vor dem Kopf
/// bleiben ohne Befund. Befund hinter dem Kopfnomen (erstes Komma); das zweite Komma meldet Muster A, sobald das erste gesetzt ist. O(W).
pub fn check_first_komma(ctx: &mut Ctx, teile: &[Part]) {
    let Some(t1) = teile.first() else { return };
    let w = &t1.words;
    if t1.rede || w.len() < 4 {
        return;
    }
    // Kopf: Artikel, dann mindestens ein Adjektiv, dann das Substantiv (der Eigenname folgt direkt darauf).
    if !w.first().is_some_and(hilfe::artikel) {
        return;
    }
    let mut head_idx = 1;
    while w.get(head_idx).is_some_and(hilfe::adjektiv) {
        head_idx += 1;
    }
    if head_idx < 2 {
        return;
    }
    // Spezifische Charakterisierung (§ 72 E2): mindestens ein Adjektiv im Superlativ. Positive Adjektive bleiben ohne Befund.
    if !w[1..head_idx].iter().any(superlativ) {
        return;
    }
    let e1 = head_idx + 1;
    let (Some(kopf), Some(name), Some(verb)) = (w.get(head_idx), w.get(e1), w.get(e1 + 1)) else {
        return;
    };
    if !hilfe::substantiv(kopf) || TITEL.contains(&kopf.lower().as_ref()) {
        return;
    }
    if !hilfe::eigenname(name) || !hilfe::only_verb(verb) {
        return;
    }
    // Genitivattribut („der südlichste Punkt Europas“): ein Name im Genitiv direkt nach dem Kopfnomen ist keine Apposition
    // (Opus 2026-10-19, Punkt 4). Nur eindeutige Genitivlesart schließt den Befund aus.
    let genitiv = name
        .an
        .iter()
        .any(|a| hilfe::kasus_from(&a.tag) == Some("GEN"));
    let other_kasus = name.an.iter().any(|a| {
        matches!(
            hilfe::kasus_from(&a.tag),
            Some("NOM") | Some("AKK") | Some("DAT")
        )
    });
    if genitiv && !other_kasus {
        return;
    }
    let p1 = hilfe::np_pairs(w, 0, e1);
    let mut nominativ: Vec<&str> = Vec::new();
    for (k, n) in &p1 {
        if *k == "NOM" && !nominativ.contains(n) {
            nominativ.push(*n);
        }
    }
    let [numerus] = nominativ.as_slice() else {
        return;
    };
    let numerus: &str = numerus;
    if !hilfe::verb_3(verb, numerus) {
        return;
    }
    let evidence = vec![
        ev("anchor", kopf.text),
        ev("verb", verb.text),
        ev("expected", "comma"),
        ev("structure", "apposition-restrictive"),
        ev("number", numerus),
    ];
    // Opus 2026-10-19 (c): der Teilpfad „Erstes Komma“ ist ohne Belege (n = 0) ein Hinweis (H).
    finding_word_kind(ctx, ID_0008, kopf, KONF_ERSTES_KOMMA, evidence, Kind::Hint);
}

/// Superlativ eines attributiven Adjektivs (spezifische Charakterisierung, § 72 E2). Erkennung an der Oberflächenform: Stamm mit
/// „st“ und Endung („älteste“, „dümmsten“), bei ß-Stämmen mit „t“ („größte“). Positivformen mit „st“ im Stamm („feste“, „ernste“)
/// und Ordinalzahlen („erste“) zählen nicht: ihre Grundform endet auf „st“. Ohne Grundform im Lexikon kein Superlativ.
fn superlativ(w: &Wd) -> bool {
    if !hilfe::adjektiv(w) {
        return false;
    }
    let form = lowercase(w.text);
    let stem: &str = ["e", "en", "em", "er", "es"]
        .into_iter()
        .find_map(|e| form.strip_suffix(e))
        .unwrap_or(&*form);
    if !(stem.ends_with("st") || stem.ends_with("ßt")) {
        return false;
    }
    let adjektive: Vec<_> = w.an.iter().filter(|a| a.tag.starts_with("ADJ:")).collect();
    !adjektive.is_empty()
        && adjektive
            .iter()
            .all(|a| !a.lemma.is_empty() && !a.lemma.to_lowercase().ends_with("st"))
}

/// Muster B: Verb des Sagens, Personalpronomen im Nominativ, danach finites Verb der 3. Person mit dem Numerus von NP1.
/// Befund am Pronomen (Komma hinter dem eingeschobenen Pronomen fehlt).
fn pattern_insertion(ctx: &mut Ctx, t2: &Part, numerus: &str) {
    let w = &t2.words;
    // GL-2a (Glossarzeile 14.12, Ergänzung): ein vorangestelltes „so“ gehört zum Einschub („so hörte ich“, § 72 E1).
    let versatz = usize::from(w.first().is_some_and(|x| lowercase(x.text) == "so"));
    let (Some(sagen), Some(pronomen), Some(verb)) =
        (w.get(versatz), w.get(versatz + 1), w.get(versatz + 2))
    else {
        return;
    };
    if !hilfe::finit(sagen)
        || !sagen.an.iter().any(|a| {
            tags::finite(&a.tag).is_some()
                && (m3::sprechverb(&a.lemma) || MITTEILUNG.contains(&&*a.lemma))
        })
    {
        return;
    }
    if hilfe::subjektpronomen(pronomen).is_none() || !hilfe::nominativ_pronomen(pronomen) {
        return;
    }
    if !hilfe::only_verb(verb) || !hilfe::verb_3(verb, numerus) {
        return;
    }
    let evidence = vec![
        ev("anchor", pronomen.text),
        ev("verb", sagen.text),
        ev("verb2", verb.text),
        ev("expected", "comma"),
        ev("structure", "parenthesis"),
        ev("number", numerus),
    ];
    // GLP1-011: sicherer Teilzweig = Pronomen er/sie und starkes Verb des Sagens; Rest (z. B. „hörte ich“) bleibt bei 820.
    let sicher = matches!(pronomen.lower().as_ref(), "er" | "sie")
        && sagen.an.iter().any(|a| {
            matches!(
                &*a.lemma,
                "sagen"
                    | "meinen"
                    | "rufen"
                    | "fragen"
                    | "erklären"
                    | "antworten"
                    | "versichern"
                    | "behaupten"
            )
        });
    let konf = if sicher {
        KONF_EINSCHUB_SICHER
    } else {
        KONF_EINSCHUB
    };
    finding_word(ctx, ID_0008, pronomen, konf, evidence);
}
