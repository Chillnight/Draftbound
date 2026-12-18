// W7-GrammatikEngine: Nominalphrasen der Familie KASUS/VERB (Owner M2-D6), vorbehaltlich C0.
// Eine Nominalphrase ist ein Determinativ, danach attributive Adjektive und ein Nomen, oder ein einzelnes Pronomen.
// M3-D10: genus_verlaesslich (Topfen-Regel) und zeitpp_ende (heuristische Zeit-Präpositionalphrase vor einem Objekt).
// M3-D10b: eindeutiges_subjekt_ausser und postverbal_subjektkandidat (Postverbal-Guard).
// M3-D10d: np_ohne_begleiter (starke Adjektive ohne Begleiter) und nomen_hat_kasus_mit_zahl (Zuständigkeit KONGRUENZ-0004).
// Kasus, Numerus und Genus einer Phrase sind die Schnittmenge der Lesarten aller Wörter der Phrase. Merkmale nur über
// lexical::features, Ersatzformen nur über Lexicon::synthesize (CE-04). Ist eine Lesart unvollständig, bleibt die
// Phrase ohne Lesart (keine Meldung). Komplexität je Phrase: O(k * a) mit k Wörtern (<= 6) und a Analysen (<= 64).
use crate::contract::Lexicon;
use crate::lexical::features;
use crate::rules::tags::{any_prefix, time_measure};
use crate::rules::words::Wd;

/// Kasus einer Lesart (Merkmal aus lexical::features).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kasus {
    Nom,
    Gen,
    Dat,
    Akk,
}

/// Genus einer Lesart; None bei ALG (alle Genera) bzw. unbekannt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Genus {
    Masc,
    Fem,
    Neut,
}

/// Eine Lesart der Phrase: Kasus, Numerus (Plural ja/nein) und Genus.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Lesart {
    pub kasus: Kasus,
    pub plural: bool,
    pub genus: Option<Genus>,
}

/// Nominalphrase im Teilsatz: Wortindizes [start, end); `pron`: einzelnes Pronomen.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Np {
    pub start: usize,
    pub end: usize,
    pub pron: bool,
}

/// Determinativ (Artikel, Possessiv-, Demonstrativ- und Indefinitpronomen mit Begleiterfunktion).
pub fn is_det(tag: &str) -> bool {
    any_prefix(tag, &["ART:", "PRO:POS", "PRO:DEM", "PRO:IND"])
}

/// Attributives Adjektiv oder Partizip (nicht prädikativ).
pub fn is_adj(tag: &str) -> bool {
    (tag.starts_with("ADJ:") || tag.starts_with("PA1:") || tag.starts_with("PA2:"))
        && features(tag).predicative.is_none()
}

/// Nomen (Substantiv oder Eigenname).
pub fn is_nomen(tag: &str) -> bool {
    any_prefix(tag, &["SUB:", "EIG:"])
}

/// Pronomen, das allein eine Nominalphrase bilden kann.
pub fn is_pron(tag: &str) -> bool {
    any_prefix(tag, &["PRO:PER", "PRO:REF", "PRO:DEM", "PRO:IND"])
}

/// Rolle innerhalb einer Nominalphrase vor dem Kopf (Determinativ oder Adjektiv).
fn mod_role(tag: &str) -> bool {
    is_det(tag) || is_adj(tag)
}

fn is_nominal(tag: &str) -> bool {
    is_det(tag) || is_adj(tag) || is_nomen(tag) || is_pron(tag)
}

/// Kasus-, Numerus- und Genusmerkmal eines Analysetags. None, wenn Kasus oder Numerus fehlen.
fn lesart_from(tag: &str) -> Option<Lesart> {
    let f = features(tag);
    let kasus = match f.case? {
        "nom" => Kasus::Nom,
        "gen" => Kasus::Gen,
        "dat" => Kasus::Dat,
        "acc" => Kasus::Akk,
        _ => return None,
    };
    let plural = match f.number? {
        "plur" => true,
        "sing" => false,
        _ => return None,
    };
    let genus = match f.gender {
        Some("masc") => Some(Genus::Masc),
        Some("fem") => Some(Genus::Fem),
        Some("neut") => Some(Genus::Neut),
        _ => None,
    };
    Some(Lesart {
        kasus,
        plural,
        genus,
    })
}

/// Lesarten aller Analysen eines Wortes in einer Rolle. None, wenn eine solche Analyse unvollständig ist.
fn roles_lesarten(w: &Wd, role: fn(&str) -> bool) -> Option<Vec<Lesart>> {
    let mut out: Vec<Lesart> = Vec::new();
    for a in &w.an {
        if role(&a.tag) {
            out.push(lesart_from(&a.tag)?);
        }
    }
    Some(out)
}

/// Passt eine Analyse zu einer Lesart (Kasus, Numerus; Genus nur wenn beide Seiten es kennen).
fn fits(tag: &str, l: &Lesart) -> bool {
    match lesart_from(tag) {
        Some(k) => {
            k.kasus == l.kasus
                && k.plural == l.plural
                && (k.genus.is_none() || l.genus.is_none() || k.genus == l.genus)
        }
        None => false,
    }
}

/// Eine Nominalphrase ab Index `j`: Determinativ, attributive Adjektive, Nomen; oder ein einzelnes Pronomen, dem kein
/// Adjektiv oder Nomen folgt. None, wenn keine der beiden Formen vorliegt.
/// Komplexität: O(k + a) mit k Wörtern der Phrase (<= 6) und a Analysen je Wort (<= 64).
/// PERF-1b (Schritt 3, gemeinsame Satzdaten): Nominalphrasen je Satz einmal. Der Speicher ist nur während der Prüfung eines
/// Satzes durch die Familien aktiv (satz_speicher_beginnen in families::check). Schlüssel: Adresse und Länge der Wortliste
/// sowie die Argumente. Die Wortlisten eines Satzes sind unveränderlich (gemeinsame Wortsicht); eine Kopie (zahlen_der_phrase)
/// ruft lesarten_inner direkt auf und geht am Speicher vorbei.
#[derive(Default)]
struct NpStore {
    at: std::collections::HashMap<(usize, usize, usize), Option<Np>>,
    without: std::collections::HashMap<(usize, usize, usize), Option<Np>>,
    lesarten: std::collections::HashMap<(usize, usize, usize, usize, bool), Vec<Lesart>>,
}

thread_local! {
    static NP_SPEICHER: std::cell::RefCell<Option<NpStore>> = const { std::cell::RefCell::new(None) };
}

/// Schutzobjekt der Satzspeicher-Phase: beim Ablegen werden Speicher geleert und deaktiviert.
pub(crate) struct SatzStore;

impl Drop for SatzStore {
    fn drop(&mut self) {
        NP_SPEICHER.with(|s| *s.borrow_mut() = None);
    }
}

/// Beginnt die Speicherphase eines Satzes; das Ende ist das Ablegen des Rückgabewerts.
pub(crate) fn satz_speicher_beginnen() -> SatzStore {
    NP_SPEICHER.with(|s| *s.borrow_mut() = Some(NpStore::default()));
    SatzStore
}

/// Liest aus dem Speicher, sofern er aktiv ist und den Eintrag enthält.
fn speicher_lesen<T>(selection: impl FnOnce(&NpStore) -> Option<T>) -> Option<T> {
    NP_SPEICHER.with(|s| s.borrow().as_ref().and_then(selection))
}

/// Schreibt in den Speicher, sofern er aktiv ist.
fn speicher_schreiben(schreibe: impl FnOnce(&mut NpStore)) {
    NP_SPEICHER.with(|s| {
        if let Some(m) = s.borrow_mut().as_mut() {
            schreibe(m);
        }
    });
}

pub fn np_at(ws: &[Wd], j: usize) -> Option<Np> {
    let k = (ws.as_ptr() as usize, ws.len(), j);
    if let Some(hit) = speicher_lesen(|m| m.at.get(&k).copied()) {
        return hit;
    }
    let result = messe_unter!(crate::rules::profil::NP_BEI, np_at_inner(ws, j));
    speicher_schreiben(|m| {
        m.at.insert(k, result);
    });
    result
}

fn np_at_inner(ws: &[Wd], j: usize) -> Option<Np> {
    let w0 = ws.get(j)?;
    if !super::sicher(w0) {
        return None;
    }
    if w0.an.iter().any(|a| is_det(&a.tag)) {
        let mut e = j + 1;
        while let Some(w) = ws.get(e) {
            if !super::sicher(w) {
                break;
            }
            if w.an.iter().any(|a| is_nomen(&a.tag)) {
                return Some(Np {
                    start: j,
                    end: e + 1,
                    pron: false,
                });
            }
            if w.an.iter().any(|a| is_adj(&a.tag)) {
                e += 1;
            } else {
                break;
            }
        }
    }
    // Ein Pronomen mit Begleiterlesart gilt nur allein: danach darf kein fremdes Wort (Adjektiv, Nomen, unbekanntes Wort,
    // Präposition) folgen, sonst gehört es zu einer größeren Phrase, deren Kasus hier nicht bekannt ist.
    let kann_begleiter = w0.an.iter().any(|a| is_det(&a.tag));
    let fremd_danach = ws
        .get(j + 1)
        .is_some_and(|w| !(super::is_adverb(w) || super::verbish(w)));
    if w0.an.iter().any(|a| is_pron(&a.tag)) && !(kann_begleiter && fremd_danach) {
        return Some(Np {
            start: j,
            end: j + 1,
            pron: true,
        });
    }
    None
}

/// F9-DE: `np_at` without the store of the sentence, for a copy of a word list (the store is keyed by the address of the list,
/// which a copy may share with an earlier, dropped list).
pub fn np_at_uncached(ws: &[Wd], j: usize) -> Option<Np> {
    np_at_inner(ws, j)
}

/// F9-DE: `np_without_begleiter` without the store (see np_at_uncached).
pub fn np_without_begleiter_uncached(ws: &[Wd], j: usize) -> Option<Np> {
    np_without_begleiter_inner(ws, j)
}

/// F9-DE: `lesarten` without the store (see np_at_uncached).
pub fn lesarten_uncached(ws: &[Wd], np: &Np) -> Vec<Lesart> {
    lesarten_inner(ws, np)
}

/// Das Wort steht innerhalb einer Präpositionalphrase (eine Präposition liegt davor, nur Nominalwörter dazwischen).
pub fn in_pp(ws: &[Wd], j: usize) -> bool {
    let mut i = j;
    while i > 0 {
        i -= 1;
        let Some(w) = ws.get(i) else { return false };
        if w.an.iter().any(|a| a.tag.starts_with("PRP")) {
            return true;
        }
        if !w.an.iter().any(|a| is_nominal(&a.tag)) {
            return false;
        }
    }
    false
}

/// Ein Subjekt im Nominativ steht vor dem finiten Verb an Index `k` und stimmt in der Zahl mit ihm überein. Ausgeschlossen
/// sind Wörter innerhalb einer Präpositionalphrase, die expletive Form „es“ und die Phrase selbst. Ohne Subjekt davor
/// (Inversion, Vorfeldobjekt) bleibt die Nominativlesart der Phrase offen; dann gibt es keine Meldung.
/// Komplexität: O(k * a) mit k Wörtern vor dem Verb und a Analysen je Wort (Rückschau bis zum letzten Verb).
pub fn subjekt_before(ws: &[Wd], k: usize, lesarten: &[(u8, bool)], obj: &Np) -> bool {
    // Das Subjekt gehört zum finiten Verb an k: es steht nach dem letzten Verbwort davor (sonst gehört es zu einem
    // anderen Verb). Ein Nomen zählt nur mit Artikel oder Adjektiv davor (sonst kann eine Großschreibung am Satzanfang
    // täuschen, z. B. „Aber“ als Nomen). Person und Numerus müssen zu einer finiten Lesart des Verbs passen; ein Nomen
    // ist dritte Person.
    let beginn = ws
        .get(..k)
        .unwrap_or(&[])
        .iter()
        .rposition(super::verbish)
        .map_or(0, |p| p + 1);
    let passt = |person: Option<u8>, plural: bool| {
        lesarten
            .iter()
            .any(|(p, pl)| *pl == plural && person.is_none_or(|q| q == *p))
    };
    (beginn..k).any(|j| {
        let Some(w) = ws.get(j) else { return false };
        if j >= obj.start || in_pp(ws, j) || w.text.eq_ignore_ascii_case("es") {
            return false;
        }
        w.an.iter().any(|a| {
            let Some(l) = lesart_from(&a.tag) else {
                return false;
            };
            if l.kasus != Kasus::Nom {
                return false;
            }
            if any_prefix(&a.tag, &["PRO:PER", "PRO:IND", "PRO:DEM"]) {
                // Folgt dem Wort ein Adjektiv oder Nomen, ist es ein Begleiter der Phrase und kein Pronomen-Subjekt.
                let begleitet = ws
                    .get(j + 1)
                    .is_some_and(|n| n.an.iter().any(|b| is_adj(&b.tag) || is_nomen(&b.tag)));
                if begleitet {
                    return false;
                }
                // Demonstrativ- und Indefinitpronomen sind dritte Person; bei Personalpronomen ohne Personmerkmal gilt jede Person.
                let person = if any_prefix(&a.tag, &["PRO:IND", "PRO:DEM"]) {
                    Some(3)
                } else {
                    person_des_pronomens(&a.tag)
                };
                return passt(person, l.plural);
            }
            any_prefix(&a.tag, &["SUB:", "EIG:"])
                && np_lesarten_am_head(ws, j)
                    .iter()
                    .any(|n| n.kasus == Kasus::Nom && passt(Some(3), n.plural))
        })
    })
}

/// Kasuslesarten der Nominalphrase, deren Kopf (Nomen) an Index `kopf` steht (Determinativ davor, Adjektive dazwischen).
/// Leer, wenn kein Determinativ davor steht.
fn np_lesarten_am_head(ws: &[Wd], head: usize) -> Vec<Lesart> {
    let mut s = head;
    while s > 0
        && ws
            .get(s - 1)
            .is_some_and(|w| w.an.iter().any(|a| is_adj(&a.tag)))
    {
        s -= 1;
    }
    if s == 0 {
        return Vec::new();
    }
    match np_at(ws, s - 1) {
        Some(np) if !np.pron && np.end == head + 1 => lesarten(ws, &np),
        _ => Vec::new(),
    }
}

/// Person eines Personalpronomens aus dem Tag (z. B. „PRO:PER:NOM:PLU:ALG:2:B“); None, wenn der Tag keine Person nennt.
fn person_des_pronomens(tag: &str) -> Option<u8> {
    tag.split(':').find_map(|s| match s {
        "1" => Some(1),
        "2" => Some(2),
        "3" => Some(3),
        _ => None,
    })
}

/// Eine Akkusativphrase ist eine feste Redewendung mit Indefinitpronomen (z. B. „hilft nichts“, „half alles Flehen“).
pub fn idiom(ws: &[Wd], np: &Np) -> bool {
    ws.get(np.start).is_some_and(|w| {
        matches!(
            w.lower().as_ref(),
            "alles" | "nichts" | "etwas" | "viel" | "wenig" | "was"
        )
    })
}

/// Mögliche (Person, Plural) eines finiten Verbs aus allen finiten Lesarten (Person 1 bis 3; Plural = true). Eine Form
/// wie „folgt“ (2. Pl. oder 3. Sg.) nennt beide; Person und Zahl entscheidet dann das Subjekt.
pub fn verb_numerus(w: &Wd) -> Vec<(u8, bool)> {
    let mut out: Vec<(u8, bool)> = Vec::new();
    for a in &w.an {
        if let Some(f) = crate::rules::tags::finite(&a.tag) {
            let entry = (f.person.saturating_sub(b'0'), f.number == "PLU");
            if !out.contains(&entry) {
                out.push(entry);
            }
        }
    }
    out
}

/// Kasuslesarten der Phrase (Schnittmenge über Kopf und Modifikatoren). Leer bei Unvollständigkeit oder Widerspruch.
/// Komplexität: O(k * n * m) mit k Wörtern, n Kopf-Lesarten und m Lesarten je Modifikator (je <= 64).
pub fn lesarten(ws: &[Wd], np: &Np) -> Vec<Lesart> {
    let k = (ws.as_ptr() as usize, ws.len(), np.start, np.end, np.pron);
    if let Some(treffer) = speicher_lesen(|m| m.lesarten.get(&k).cloned()) {
        return treffer;
    }
    let ergebnis = messe_unter!(crate::rules::profil::NP_LESARTEN, lesarten_inner(ws, np));
    speicher_schreiben(|m| {
        m.lesarten.insert(k, ergebnis.clone());
    });
    ergebnis
}

fn lesarten_inner(ws: &[Wd], np: &Np) -> Vec<Lesart> {
    let Some(first) = ws.get(np.start) else {
        return Vec::new();
    };
    if np.pron {
        return roles_lesarten(first, is_pron).unwrap_or_default();
    }
    let Some(kopf) = ws.get(np.end.saturating_sub(1)) else {
        return Vec::new();
    };
    let Some(nomen) = roles_lesarten(kopf, is_nomen) else {
        return Vec::new();
    };
    let mut mods: Vec<Vec<Lesart>> = Vec::new();
    for w in ws.get(np.start..np.end.saturating_sub(1)).unwrap_or(&[]) {
        match roles_lesarten(w, mod_role) {
            Some(l) => mods.push(l),
            None => return Vec::new(),
        }
    }
    let mut out: Vec<Lesart> = Vec::new();
    for n in nomen {
        let mut genus = n.genus;
        let mut ok = true;
        for m in &mods {
            let matching = m.iter().find(|r| {
                r.kasus == n.kasus
                    && r.plural == n.plural
                    && (r.genus.is_none() || n.genus.is_none() || r.genus == n.genus)
            });
            match matching {
                Some(r) => {
                    if genus.is_none() {
                        genus = r.genus;
                    }
                }
                None => {
                    ok = false;
                    break;
                }
            }
        }
        if ok {
            let l = Lesart {
                kasus: n.kasus,
                plural: n.plural,
                genus,
            };
            if !out.contains(&l) {
                out.push(l);
            }
        }
    }
    out
}

/// A reading that can be the subject: a noun, a name or a pronoun in the nominative.
pub fn subjekt_tag(tag: &str) -> bool {
    any_prefix(
        tag,
        &["SUB:", "EIG:", "PRO:PER", "PRO:IND", "PRO:DEM", "PRO:REF"],
    ) && features(tag).case == Some("nom")
}

/// Das Wort steht direkt hinter einer Präposition.
fn prp_before(ws: &[Wd], i: usize) -> bool {
    i.checked_sub(1)
        .and_then(|k| ws.get(k))
        .is_some_and(|w| w.an.iter().any(|a| a.tag.starts_with("PRP")))
}

/// Außerhalb der Phrase steht ein Nominativkandidat (Subjekt) im Teilsatz; dann scheidet die Nominativlesart der
/// Phrase aus (zwei Subjekte im Teilsatz sind ohne Koordination nicht möglich).
pub fn nom_blockiert(ws: &[Wd], np: &Np) -> bool {
    ws.iter().enumerate().any(|(i, w)| {
        (i < np.start || i >= np.end)
            && !prp_before(ws, i)
            && w.an.iter().any(|a| subjekt_tag(&a.tag))
    })
}

/// Ein Subjekt-Kandidat steht irgendwo im Teilsatz (außerhalb von Präpositionalphrasen).
pub fn subjekt_present(ws: &[Wd]) -> bool {
    ws.iter()
        .enumerate()
        .any(|(i, w)| !prp_before(ws, i) && w.an.iter().any(|a| subjekt_tag(&a.tag)))
}

/// Kasusmenge der Phrase nach Ausschluss der Nominativlesart (bei Subjekt im Teilsatz). Zweiter Wert: Nominativlesart
/// wurde entfernt (Konfidenz sinkt).
pub fn kasus_set(ls: &[Lesart], nom_blockiert: bool) -> (Vec<Kasus>, bool) {
    let mut out: Vec<Kasus> = Vec::new();
    let mut removed = false;
    for l in ls {
        if nom_blockiert && l.kasus == Kasus::Nom {
            removed = true;
            continue;
        }
        if !out.contains(&l.kasus) {
            out.push(l.kasus);
        }
    }
    (out, removed)
}

/// Enthält die Phrase eine Akkusativlesart (für das Verbpaar „haben statt sein“: ein Akkusativobjekt macht das Verb transitiv).
pub fn has_akk_lesart(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| is_nominal(&a.tag) && features(&a.tag).case == Some("acc"))
}

/// Das Wort kann Teil einer Nominalphrase sein.
pub fn nominal_word(w: &Wd) -> bool {
    w.an.iter().any(|a| is_nominal(&a.tag))
}

/// Tages- oder Jahreszeit als Zeitnomen (heuristisch, ergänzt den Zeitwortschatz von `time_measure`): „den Morgen“,
/// „diesen Winter“, „die Nacht“. Keine Objektphrase.
fn tageszeit(s: &str) -> bool {
    const BASES: [&str; 7] = [
        "Morgen",
        "Abend",
        "Nacht",
        "Winter",
        "Sommer",
        "Herbst",
        "Frühling",
    ];
    BASES.iter().any(|b| {
        s.strip_prefix(b)
            .is_some_and(|suf| matches!(suf, "" | "e" | "en" | "es" | "s" | "n"))
    })
}

/// Zeitangabe oder Maß („ein Mal“, „eine Stunde“): keine Objektphrase.
pub fn zeitangabe(ws: &[Wd], np: &Np) -> bool {
    ws.get(np.end.saturating_sub(1))
        .is_some_and(|k| time_measure(k.text) || k.text == "Mal" || tageszeit(k.text))
}

/// RP-K (Fachurteil G27): Genitivform eines Zeitadverbials, das nicht über `time_measure` oder `tageszeit` läuft („letzten Endes“).
fn genitiv_zeitadverb(s: &str) -> bool {
    matches!(s, "Endes" | "Mittags" | "Nachmittags")
}

/// RP-K (Fachurteil G27): adverbialer Akkusativ der Zeit und des Maßes („jeden Tag“, „den ganzen Abend“, „einen Moment“,
/// „jedes Mal“) und adverbialer Genitiv der Zeit („eines Tages“, „letzten Endes“). Die Phrase verbraucht keine Rektion und
/// keine Valenz: Sie ist keine Objektphrase, wenn keine Präposition davor steht (`in_pp` leer) und sie nicht nur aus einem
/// Pronomen besteht. Komplexität O(k) mit k Wörtern der Phrase und O(w) für die Präpositionsprüfung.
pub fn time_adverbial(ws: &[Wd], np: &Np) -> bool {
    if np.pron || in_pp(ws, np.start) {
        return false;
    }
    zeitangabe(ws, np)
        || ws
            .get(np.end.saturating_sub(1))
            .is_some_and(|k| genitiv_zeitadverb(k.text))
}

/// QG2: Maß- und Streckennomen (geschlossene Klasse) im adverbialen Akkusativ: „einen Schritt zurück“, „einen Meter weiter“,
/// „ein Stück zurück“.
fn massnomen(s: &str) -> bool {
    matches!(
        s,
        "Schritt"
            | "Schritte"
            | "Meter"
            | "Zentimeter"
            | "Millimeter"
            | "Dezimeter"
            | "Kilometer"
            | "Stück"
    )
}

/// QG2: adverbialer Akkusativ des Maßes („Sie wich einen Schritt zurück“, „Er ging einen Meter weiter“). Die Phrase hat ein
/// Maßnomen als Kern, einen unbestimmten Begleiter oder ein Zahlwort (nicht den bestimmten Artikel) und keine Präposition davor.
/// Sie verbraucht keine Rektion und keine Valenz und ist keine Objektphrase. Komplexität O(k) mit k Wörtern bis zur Präposition.
pub fn measure_adverbial(ws: &[Wd], np: &Np) -> bool {
    if np.pron || in_pp(ws, np.start) {
        return false;
    }
    let (Some(first), Some(head)) = (ws.get(np.start), ws.get(np.end.saturating_sub(1))) else {
        return false;
    };
    massnomen(head.text)
        && !matches!(
            first.lower().as_ref(),
            "der" | "die" | "das" | "den" | "dem" | "des"
        )
}

/// Ersetzt den Kasus (erster Kasusbaustein) eines Analysetags durch `neu`.
fn ersetze_kasus(tag: &str, neu: &str) -> Option<String> {
    let mut parts: Vec<String> = tag.split(':').map(String::from).collect();
    let i = parts
        .iter()
        .position(|s| matches!(s.as_str(), "NOM" | "GEN" | "DAT" | "AKK"))?;
    *parts.get_mut(i)? = neu.to_string();
    Some(parts.join(":"))
}

/// Formen zu einer Analyse im Zielkasus (DAT, AKK oder GEN): Kasus ersetzt, Genus bei ALG über alle drei Genera,
/// Synthese über das Lemma.
fn kasus_forms(lex: &dyn Lexicon, lemma: &str, tag: &str, kasus_target: &str) -> Vec<String> {
    let Some(target) = ersetze_kasus(tag, kasus_target) else {
        return Vec::new();
    };
    let teile: Vec<String> = target.split(':').map(String::from).collect();
    let mut tags_: Vec<String> = Vec::new();
    match teile.iter().position(|s| s == "ALG") {
        Some(i) => {
            for g in ["MAS", "FEM", "NEU"] {
                let mut t = teile.clone();
                if let Some(slot) = t.get_mut(i) {
                    *slot = g.to_string();
                }
                tags_.push(t.join(":"));
            }
        }
        None => tags_.push(target),
    }
    let mut out: Vec<String> = Vec::new();
    for t in &tags_ {
        for f in lex.synthesize(lemma, t) {
            if !out.contains(&f) {
                out.push(f);
            }
        }
    }
    out
}

/// Paket 17R: Die Form eines Pronomens als Begleiter hat denselben Stamm wie die Eingabe: die ersten zwei Buchstaben stimmen überein
/// ("unseren" → "unserem", "euer" → "eurem"; nicht "meinem"). Großschreibung am Anfang wird nicht unterschieden.
fn gleicher_pronomenstamm(input: &str, form: &str) -> bool {
    let mut e = input.chars().flat_map(char::to_lowercase);
    let mut f = form.chars().flat_map(char::to_lowercase);
    (0..2).all(|_| e.next().is_some_and(|x| f.next() == Some(x)))
}

/// F11: adjective declension of a form, as bits: a determiner asks for one, an adjective form belongs to one or more. The forms of a
/// group fit together when they share a bit.
mod declension {
    pub(super) const WEAK: u8 = 1;
    pub(super) const MIXED: u8 = 2;
    pub(super) const STRONG: u8 = 4;
    pub(super) const ANY: u8 = WEAK | MIXED | STRONG;

    /// Behind „der“ and „dieser“ the adjective is weak, behind „ein“, „kein“ and the possessives mixed. The indefinite pronouns tell the
    /// two apart by the dictionary: „kein“ only accompanies a noun (tag end BEG), „jeder“ and „mancher“ also stand alone (B/S) and
    /// take the weak form („jedes alte Tor“). F12: the plural quantity words take the strong form („mehrere alte Bücher“,
    /// „etliche neue Gesetze“).
    pub(super) fn of_reading(lemma: &str, tag: &str) -> u8 {
        if tag.starts_with("ART:DEF") || tag.starts_with("PRO:DEM") {
            WEAK
        } else if tag.starts_with("ART:IND") || tag.starts_with("PRO:POS") {
            MIXED
        } else if tag.starts_with("PRO:IND") {
            if crate::rules::families::kongruenz::np::plural_quantity(lemma) || lemma == "etlich" {
                STRONG
            } else if tag.ends_with(":B/S") {
                WEAK
            } else {
                MIXED
            }
        } else {
            // an adjective or participle form
            tag.split(':')
                .find_map(|part| match part {
                    "DEF" => Some(WEAK),
                    "IND" => Some(MIXED),
                    "SOL" => Some(STRONG),
                    _ => None,
                })
                .unwrap_or(ANY)
        }
    }
}

/// A determiner reading that accompanies a noun: an article, or a pronoun that is no stand-alone form (tag end STV).
fn accompanies_noun(tag: &str) -> bool {
    tag.starts_with("ART:") || tag.ends_with(":BEG") || tag.ends_with(":B/S")
}

/// Dativoptionen eines Wortes für eine Lesart, je Form mit ihrer Deklination (`declension`). Beim Kopf bleibt die Oberfläche erhalten,
/// wenn sie eine Dativform ist. Starke Adjektivformen (SOL) scheiden aus, wenn schwache oder gemischte Formen vorliegen.
/// F11 (`agreeing`): beside a reading that accompanies the noun a stand-alone reading („eines“, „keines“) gives no form.
#[allow(clippy::too_many_arguments)]
fn wort_optionen(
    lex: &dyn Lexicon,
    w: &Wd,
    l: &Lesart,
    rolle: fn(&str) -> bool,
    kopf: bool,
    kasus_ziel: &str,
    only_stark: bool,
    agreeing: bool,
) -> Vec<(String, u8)> {
    let mut forms: Vec<(String, u8)> = Vec::new();
    let mut stark: Vec<(String, u8)> = Vec::new();
    let only_accompanying = agreeing
        && !kopf
        && w.an
            .iter()
            .any(|a| rolle(&a.tag) && fits(&a.tag, l) && accompanies_noun(&a.tag));
    for a in &w.an {
        if rolle(&a.tag) && fits(&a.tag, l) {
            if only_accompanying && a.tag.ends_with(":STV") {
                continue;
            }
            let is_stark = a.tag.ends_with(":SOL");
            // Ohne Begleiter ist nur die starke Adjektivform möglich: schwache und gemischte Formen zählen dann nicht.
            if only_stark && !kopf && !is_stark {
                continue;
            }
            let ziel = if is_stark { &mut stark } else { &mut forms };
            // Paket 17R: Bei einem Possessiv-, Demonstrativ- oder Indefinitpronomen als Begleiter bleibt der Stamm der Eingabe („unseren“ →
            // „unserem“, nicht „meinem“); die Synthese des Lemmas liefert sonst auch andere Pronomen und Kurzformen.
            let pronomen_begleiter = !kopf && a.tag.starts_with("PRO:");
            for f in kasus_forms(lex, &a.lemma, &a.tag, kasus_ziel) {
                if pronomen_begleiter && !gleicher_pronomenstamm(w.text, &f) {
                    continue;
                }
                let class = if agreeing && !kopf {
                    declension::of_reading(&a.lemma, &a.tag)
                } else {
                    declension::ANY
                };
                match ziel.iter_mut().find(|(form, _)| *form == f) {
                    Some((_, classes)) => *classes |= class,
                    None => ziel.push((f, class)),
                }
            }
        }
    }
    // F12: the declension of the determiner decides where the values agree; else strong forms count only without the others.
    if forms.is_empty() || (agreeing && !kopf) {
        forms.extend(stark);
    }
    if kopf && forms.iter().any(|(form, _)| form.as_str() == w.text) {
        return vec![(w.text.to_string(), declension::ANY)];
    }
    forms
}

/// Ersatzformen der Phrase im Zielkasus `kasus_ziel` (höchstens vier Werte), gebildet aus den Lesarten `akk` der Phrase.
/// Mehrwortphrasen: Kombinationen je Wort, Trennzeichen aus dem Originaltext. Pronomen: nur eine eindeutige Form.
/// Komplexität: O(L * k * o) mit L Lesarten, k Phrasenwörtern und o Optionen je Wort (Kombinationen <= 4).
/// F11: the words of a value agree (no stand-alone determiner form, the adjective in the declension of its determiner). Where no value
/// is left so, the values without that condition stay.
pub fn replacement_kasus(
    lex: &dyn Lexicon,
    text: &str,
    ws: &[Wd],
    np: &Np,
    akk: &[Lesart],
    kasus_ziel: &str,
) -> Vec<String> {
    let values = replacement_values(lex, text, ws, np, akk, kasus_ziel, true);
    if values.is_empty() {
        return replacement_values(lex, text, ws, np, akk, kasus_ziel, false);
    }
    values
}

fn replacement_values(
    lex: &dyn Lexicon,
    text: &str,
    ws: &[Wd],
    np: &Np,
    akk: &[Lesart],
    kasus_ziel: &str,
    agreeing: bool,
) -> Vec<String> {
    let mut values: Vec<String> = Vec::new();
    let without_begleiter = !ws
        .get(np.start)
        .is_some_and(|w| w.an.iter().any(|a| is_det(&a.tag)));
    if np.pron {
        let Some(w) = ws.get(np.start) else {
            return values;
        };
        let mut formen: Vec<String> = Vec::new();
        for l in akk {
            for a in &w.an {
                if is_pron(&a.tag) && fits(&a.tag, l) {
                    for f in kasus_forms(lex, &a.lemma, &a.tag, kasus_ziel) {
                        if !formen.contains(&f) {
                            formen.push(f);
                        }
                    }
                }
            }
        }
        if formen.len() == 1 {
            values.extend(formen);
        }
        return values;
    }
    for l in akk {
        let mut kombis: Vec<(String, u8)> = vec![(String::new(), declension::ANY)];
        for idx in np.start..np.end {
            let Some(w) = ws.get(idx) else { return values };
            let kopf = idx + 1 == np.end;
            let rolle: fn(&str) -> bool = if kopf { is_nomen } else { mod_role };
            let optionen = wort_optionen(
                lex,
                w,
                l,
                rolle,
                kopf,
                kasus_ziel,
                without_begleiter,
                agreeing,
            );
            if optionen.is_empty() {
                kombis.clear();
                break;
            }
            let trenn: String = if idx > np.start {
                ws.get(idx - 1)
                    .and_then(|v| text.get(v.end as usize..w.start as usize))
                    .unwrap_or(" ")
                    .to_string()
            } else {
                String::new()
            };
            let mut neu: Vec<(String, u8)> = Vec::new();
            for (k, classes) in &kombis {
                for (o, class) in &optionen {
                    let shared = classes & class;
                    if shared == 0 {
                        continue;
                    }
                    let mut s = String::with_capacity(k.len() + trenn.len() + o.len());
                    s.push_str(k);
                    s.push_str(&trenn);
                    s.push_str(o);
                    match neu.iter_mut().find(|(value, _)| *value == s) {
                        Some((_, known)) => *known |= shared,
                        None => neu.push((s, shared)),
                    }
                    if neu.len() >= 4 {
                        break;
                    }
                }
                if neu.len() >= 4 {
                    break;
                }
            }
            kombis = neu;
        }
        // Paket 17R: Ein schwaches Maskulinum (N-Deklination) steht im Singular außerhalb des Nominativs mit der Endung -(e)n; die Oberfläche
        // des Nominativs („dem Nachbar“) ist dort keine Dativform. Der Kopf wird dann durch die Form der Tabelle ersetzt.
        let head_word = ws.get(np.end.saturating_sub(1));
        // F5c: the table of weak masculines is attested data with one access (kongruenz/weak_masculines.rs).
        let weak = head_word.and_then(|h| {
            super::super::kongruenz::weak_masculines::weak_masculine(h.text)
                .map(|e| (h.text, e.weak))
        });
        for (k, _) in kombis {
            let k = match weak {
                Some((raw, form)) if !l.plural && kasus_ziel != "NOM" && k.ends_with(raw) => {
                    format!("{}{}", &k[..k.len() - raw.len()], form)
                }
                _ => k,
            };
            if values.len() < 4 && !values.contains(&k) {
                values.push(k);
            }
        }
    }
    values
}

/// Dativersatz (KASUS-0001 und VERB-Umfeld): Wrapper um `ersatz_kasus` mit Zielkasus Dativ.
pub fn replacement_dativ(
    lex: &dyn Lexicon,
    text: &str,
    ws: &[Wd],
    np: &Np,
    akk: &[Lesart],
) -> Vec<String> {
    replacement_kasus(lex, text, ws, np, akk, "DAT")
}

/// Subjekt-Kandidat zwischen Verb `k` und Objekt `obj_start` (Inversion nach dem Verb, z. B. „Heute helfe ich …“):
/// gleiche Regeln wie `subjekt_vor`, Person und Zahl müssen zu einer finiten Lesart des Verbs passen.
pub fn subjekt_after(ws: &[Wd], k: usize, lesarten: &[(u8, bool)], obj_start: usize) -> bool {
    let passt = |person: Option<u8>, plural: bool| {
        lesarten
            .iter()
            .any(|(p, pl)| *pl == plural && person.is_none_or(|q| q == *p))
    };
    (k + 1..obj_start).any(|j| {
        let Some(w) = ws.get(j) else { return false };
        // Heuristisch: Indefinitpronomen in Redewendungen („das hilft nichts“) sind kein Subjekt dieser Konstruktion.
        if in_pp(ws, j)
            || w.text.eq_ignore_ascii_case("es")
            || matches!(
                w.lower().as_ref(),
                "nichts" | "alles" | "etwas" | "viel" | "wenig" | "was"
            )
        {
            return false;
        }
        w.an.iter().any(|a| {
            let Some(l) = lesart_from(&a.tag) else {
                return false;
            };
            if l.kasus != Kasus::Nom {
                return false;
            }
            if any_prefix(&a.tag, &["PRO:PER", "PRO:IND", "PRO:DEM"]) {
                let begleitet = ws
                    .get(j + 1)
                    .is_some_and(|n| n.an.iter().any(|b| is_adj(&b.tag) || is_nomen(&b.tag)));
                let person = if any_prefix(&a.tag, &["PRO:IND", "PRO:DEM"]) {
                    Some(3)
                } else {
                    person_des_pronomens(&a.tag)
                };
                return !begleitet && passt(person, l.plural);
            }
            any_prefix(&a.tag, &["SUB:", "EIG:"])
                && np_lesarten_am_head(ws, j)
                    .iter()
                    .any(|n| n.kasus == Kasus::Nom && passt(Some(3), n.plural))
        })
    })
}

/// Ein eindeutiges Subjekt steht nach dem Verb an `k` (heuristisch, für ein Vorfeldobjekt mit Nominativlesart): eine
/// Phrase, deren Kasuslesarten ausschließlich Nominativ sind und deren Nominativanalysen in Person und Zahl zu einer
/// finiten Lesart des Verbs passen. Mehrdeutige Kandidaten zählen nicht (z. B. „ihr“ als Dativ oder als Nominativ
/// 2. Pl.); im Zweifel steht kein eindeutiges Subjekt.
/// Komplexität: O(k * a) mit k Wörtern nach dem Verb und a Analysen je Wort.
pub fn unambiguous_subjekt_after(
    ws: &[Wd],
    k: usize,
    lesarten_verb: &[(u8, bool)],
    obj_start: usize,
) -> bool {
    let fits_verb = |person: Option<u8>, plural: bool| {
        lesarten_verb
            .iter()
            .any(|(p, pl)| *pl == plural && person.is_none_or(|q| q == *p))
    };
    (k + 1..obj_start).any(|j| {
        let (Some(w), Some(s)) = (ws.get(j), np_at(ws, j)) else {
            return false;
        };
        if in_pp(ws, j) || w.text.eq_ignore_ascii_case("es") || idiom(ws, &s) {
            return false;
        }
        let ls = lesarten(ws, &s);
        if ls.is_empty() || ls.iter().any(|l| l.kasus != Kasus::Nom) {
            return false;
        }
        if s.pron {
            // Pronomen: jede Nominativanalyse des Pronomens muss in Person und Zahl zum Verb passen.
            w.an.iter().all(|a| {
                if !is_pron(&a.tag) {
                    return true;
                }
                match lesart_from(&a.tag) {
                    Some(l) if l.kasus == Kasus::Nom => {
                        let person = if any_prefix(&a.tag, &["PRO:IND", "PRO:DEM"]) {
                            Some(3)
                        } else {
                            person_des_pronomens(&a.tag)
                        };
                        fits_verb(person, l.plural)
                    }
                    _ => true,
                }
            })
        } else {
            // Nomenphrase: dritte Person; alle Lesarten müssen zum Verb passen.
            ls.iter().all(|l| fits_verb(Some(3), l.plural))
        }
    })
}

/// Eindeutiges Subjekt außerhalb der Phrase `obj`, im ganzen Teilsatz (vor und nach dem Verb): eine Kandidatenphrase mit einer
/// Nominativlesart, die in Person und Zahl zu einer finiten Lesart des Verbs passt, und ohne Lesart im Objektkasus des Verbs
/// (Akkusativ bei Akkusativverben, Dativ bei Dativverben). Eine solche Phrase könnte selbst das Objekt sein und ist dann kein
/// eindeutiges Subjekt. „es“, Präpositionalphrasen und Redewendungen zählen nicht.
/// Komplexität: O(n * a) mit n Wörtern des Teilsatzes und a Analysen je Wort.
pub fn eindeutiges_subjekt_ausser(
    ws: &[Wd],
    lesarten_verb: &[(u8, bool)],
    obj: &Np,
    objekt_kasus: Kasus,
) -> bool {
    let passt_verb = |person: Option<u8>, plural: bool| {
        lesarten_verb
            .iter()
            .any(|(p, pl)| *pl == plural && person.is_none_or(|q| q == *p))
    };
    (0..ws.len()).any(|j| {
        let (Some(w), Some(s)) = (ws.get(j), np_at(ws, j)) else {
            return false;
        };
        if s.start < obj.end && obj.start < s.end {
            return false;
        }
        if in_pp(ws, j) || w.text.eq_ignore_ascii_case("es") || idiom(ws, &s) {
            return false;
        }
        let ls = lesarten(ws, &s);
        if ls.is_empty()
            || ls.iter().any(|l| l.kasus == objekt_kasus)
            || !ls.iter().any(|l| l.kasus == Kasus::Nom)
        {
            return false;
        }
        if s.pron {
            w.an.iter().any(|a| {
                is_pron(&a.tag)
                    && lesart_from(&a.tag).is_some_and(|l| {
                        let person = if any_prefix(&a.tag, &["PRO:IND", "PRO:DEM"]) {
                            Some(3)
                        } else {
                            person_des_pronomens(&a.tag)
                        };
                        l.kasus == Kasus::Nom && passt_verb(person, l.plural)
                    })
            })
        } else {
            ls.iter()
                .any(|l| l.kasus == Kasus::Nom && passt_verb(Some(3), l.plural))
        }
    })
}

/// Postverbaler Subjektkandidat (Guard, M3-D10b, analog zur D6c-Regel im Vorfeld): Die Phrase hinter dem Verb hat eine
/// Nominativlesart, die in Person und Zahl zum Verb passt. Ohne ein anderes eindeutiges Subjekt im Teilsatz (siehe
/// `eindeutiges_subjekt_ausser`) gilt sie nicht als Objekt. Eine Nominativlesart ohne Kongruenz (z. B. Plural nach einem Verb
/// im Singular oder mit 2. Person Plural) löst den Guard nicht aus. Komplexität: O(n * a).
pub fn postverbal_subjektkandidat(
    ws: &[Wd],
    obj: &Np,
    numerus: &[(u8, bool)],
    objekt_kasus: Kasus,
) -> bool {
    let kongruent = if obj.pron {
        ws.get(obj.start).is_some_and(|w| {
            w.an.iter().any(|a| {
                is_pron(&a.tag)
                    && lesart_from(&a.tag).is_some_and(|l| {
                        let person = if any_prefix(&a.tag, &["PRO:IND", "PRO:DEM"]) {
                            Some(3)
                        } else {
                            person_des_pronomens(&a.tag)
                        };
                        l.kasus == Kasus::Nom
                            && numerus
                                .iter()
                                .any(|(p, pl)| *pl == l.plural && person.is_none_or(|q| q == *p))
                    })
            })
        })
    } else {
        lesarten(ws, obj).iter().any(|l| {
            l.kasus == Kasus::Nom && numerus.iter().any(|(p, pl)| *p == 3 && *pl == l.plural)
        })
    };
    kongruent && !eindeutiges_subjekt_ausser(ws, numerus, obj, objekt_kasus)
}

/// Zeitangabe (Zeit- oder Maßphrase) an Index `j`: liefert den Endindex der Phrase, sonst None.
pub fn time_np_end(ws: &[Wd], j: usize) -> Option<usize> {
    if let Some(np) = np_at(ws, j) {
        return if zeitangabe(ws, &np) {
            Some(np.end)
        } else {
            None
        };
    }
    // Heuristisch: Adjektive ohne Begleiter vor einem Zeitnomen („letzte Woche“, „vergangene Nacht“).
    let mut e = j;
    while ws
        .get(e)
        .is_some_and(|w| super::sicher(w) && w.an.iter().any(|a| is_adj(&a.tag)))
    {
        e += 1;
    }
    if e == j {
        return None;
    }
    let nomen = ws.get(e)?;
    let zeitnomen = super::sicher(nomen)
        && nomen.an.iter().any(|a| is_nomen(&a.tag))
        && (time_measure(nomen.text) || nomen.text == "Mal");
    if zeitnomen {
        Some(e + 1)
    } else {
        None
    }
}

/// Verlässliches Genus (Topfen-Regel): eine Nomenanalyse des Kopfwortes, die zu einer Lesart der Phrase passt (Kasus und
/// Numerus), trägt ein festes Genus (MAS, FEM, NEU) und ist keine nominalisierte Infinitivlesart (Tag mit „:INF“). Fehlt
/// es (ALG oder nur nominalisierte Infinitive wie „Lesen“), erreicht ein Kasusbefund höchstens die Konfidenz 880.
/// Pronomen gelten als verlässlich (ihr Befund ist ohnehin 880). Komplexität: O(a * l) mit a Analysen und l Lesarten.
pub fn genus_verlaesslich(ws: &[Wd], np: &Np) -> bool {
    if np.pron {
        return true;
    }
    let Some(kopf) = ws.get(np.end.saturating_sub(1)) else {
        return false;
    };
    let ls = lesarten(ws, np);
    kopf.an.iter().any(|a| {
        is_nomen(&a.tag)
            && !a.tag.contains(":INF")
            && lesart_from(&a.tag).is_some_and(|k| {
                k.genus.is_some()
                    && ls
                        .iter()
                        .any(|l| l.kasus == k.kasus && l.plural == k.plural)
            })
    })
}

/// Nominalphrase ohne Begleiter (heuristisch, nur für die Präpositionsrektion): ein bis drei attributive Adjektive, die eine
/// starke Form haben (ohne Artikel ist nur die starke Form möglich), danach ein Nomen. Komplexität: O(k * a) mit k <= 4.
pub fn np_without_begleiter(ws: &[Wd], j: usize) -> Option<Np> {
    let k = (ws.as_ptr() as usize, ws.len(), j);
    if let Some(treffer) = speicher_lesen(|m| m.without.get(&k).copied()) {
        return treffer;
    }
    let ergebnis = messe_unter!(
        crate::rules::profil::NP_OHNE_BEGLEITER,
        np_without_begleiter_inner(ws, j)
    );
    speicher_schreiben(|m| {
        m.without.insert(k, ergebnis);
    });
    ergebnis
}

fn np_without_begleiter_inner(ws: &[Wd], j: usize) -> Option<Np> {
    let mut e = j;
    while e < j + 3 {
        let w = ws.get(e)?;
        if !super::sicher(w) {
            return None;
        }
        if w.an.iter().any(|a| is_nomen(&a.tag)) {
            return if e > j {
                Some(Np {
                    start: j,
                    end: e + 1,
                    pron: false,
                })
            } else {
                None
            };
        }
        if !adjektiv_without_begleiter(w) {
            return None;
        }
        e += 1;
    }
    None
}

/// Adjektivwort ohne Begleiter (heuristisch): alle Analysen sind ADJ-Lesarten ohne Dativ- oder Genitivform, mindestens eine
/// starke Form liegt vor. Partizipien und Formen mit Dativ- oder Genitivlesart sind ausgeschlossen, weil deren Paradigma im
/// Lexikon lückenhaft sein kann. Komplexität: O(a) mit a Analysen.
fn adjektiv_without_begleiter(w: &Wd) -> bool {
    w.an.iter()
        .all(|a| a.tag.starts_with("ADJ:") && !a.tag.contains(":DAT:") && !a.tag.contains(":GEN:"))
        && w.an.iter().any(|a| a.tag.split(':').any(|p| p == "SOL"))
}

/// Das Kopfnomen einer Phrase ohne Begleiter hat eine Nominallesart im regierten Kasus, die zu einer Zahl der Phrase passt
/// (Plural „Kinder“ hat keine Dativlesart im Plural). Dann liegt der Fehler beim Adjektiv (OG-DE-KONGRUENZ-0004), und
/// KASUS-0003 schweigt. Bei Genitiv-Gruppen gilt die Dativtoleranz (`dat_toleriert`). Infinitivlesarten zählen nicht.
/// Komplexität: O(a * l) mit a Analysen des Kopfes und l Lesarten der Phrase.
pub fn nomen_has_kasus_with_number(ws: &[Wd], np: &Np, kasus: Kasus, dat_toleriert: bool) -> bool {
    let Some(kopf) = ws.get(np.end.saturating_sub(1)) else {
        return false;
    };
    let numbers = numbers_the_phrase(ws, np, kasus, dat_toleriert);
    kopf.an.iter().any(|a| {
        is_nomen(&a.tag)
            && !a.tag.contains(":INF")
            && lesart_from(&a.tag).is_some_and(|n| {
                (n.kasus == kasus || (dat_toleriert && n.kasus == Kasus::Dat))
                    && numbers.contains(&n.plural)
            })
    })
}

/// Zahlen (Plural ja/nein) der Phrase für die Prüfung „Kopfnomen im regierten Kasus mit passender Zahl“ (M3-D10e). Maßgeblich
/// sind die Numerus-Flags der Phrasenlesarten. Hat die Phrase keine Lesart (das Adjektiv trägt den regierten Kasus nicht),
/// gelten die Zahlen der Nomenlesarten im regierten Kasus. Komplexität: O(a * l) mit a Analysen und l Lesarten.
pub fn numbers_the_phrase(ws: &[Wd], np: &Np, kasus: Kasus, dat_toleriert: bool) -> Vec<bool> {
    // Infinitivlesarten des Kopfnomens (z. B. „Freunden“ als nominalisierter Infinitiv im Singular) erzeugen Scheinzahlen: ausgeblendet.
    let mut part: Vec<Wd> = ws.to_vec();
    if let Some(kopf) = part.get_mut(np.end.saturating_sub(1)) {
        kopf.an.retain(|a| !a.tag.contains(":INF"));
    }
    // PERF-1b: Kopie (teil) am Satzspeicher vorbei; lesarten_inner statt lesarten, damit keine Adresse einer Kopie als Schlüssel dient.
    let mut zahlen: Vec<bool> = lesarten_inner(&part, np).iter().map(|l| l.plural).collect();
    if zahlen.is_empty() {
        if let Some(kopf) = ws.get(np.end.saturating_sub(1)) {
            for a in kopf
                .an
                .iter()
                .filter(|a| is_nomen(&a.tag) && !a.tag.contains(":INF"))
            {
                if let Some(n) = lesart_from(&a.tag) {
                    if (n.kasus == kasus || (dat_toleriert && n.kasus == Kasus::Dat))
                        && !zahlen.contains(&n.plural)
                    {
                        zahlen.push(n.plural);
                    }
                }
            }
        }
    }
    zahlen
}

/// Wochentag oder Monat als Zeitnomen (heuristisch, geschlossene Liste).
fn zeitnomen_kalender(s: &str) -> bool {
    matches!(
        s,
        "Montag"
            | "Dienstag"
            | "Mittwoch"
            | "Donnerstag"
            | "Freitag"
            | "Samstag"
            | "Sonnabend"
            | "Sonntag"
            | "Januar"
            | "Februar"
            | "März"
            | "April"
            | "Mai"
            | "Juni"
            | "Juli"
            | "August"
            | "September"
            | "Oktober"
            | "November"
            | "Dezember"
    )
}

/// Zeitangabe als Präpositionalphrase vor dem Objekt („am Sonntag“, „im Sommer“, „in diesem Jahr“; heuristisch): eine
/// Präposition aus fester Liste, optionale Begleiter oder Adjektive, dann ein Zeitnomen. Liefert den Endindex der Phrase.
/// Komplexität: O(k) mit k <= 4 Wörtern.
pub fn zeitpp_ende(ws: &[Wd], j: usize) -> Option<usize> {
    let praep = ws.get(j)?;
    if !super::sicher(praep)
        || !praep.an.iter().any(|a| a.tag.starts_with("PRP"))
        || !matches!(
            praep.lower().as_ref(),
            "am" | "im" | "in" | "um" | "vor" | "nach" | "seit" | "bis" | "an"
        )
    {
        return None;
    }
    let mut e = j + 1;
    while e < j + 4
        && ws.get(e).is_some_and(|w| {
            super::sicher(w) && w.an.iter().any(|a| is_det(&a.tag) || is_adj(&a.tag))
        })
    {
        e += 1;
    }
    let kopf = ws.get(e)?;
    let time = super::sicher(kopf)
        && kopf.an.iter().any(|a| is_nomen(&a.tag))
        && (time_measure(kopf.text) || tageszeit(kopf.text) || zeitnomen_kalender(kopf.text));
    if time {
        Some(e + 1)
    } else {
        None
    }
}
