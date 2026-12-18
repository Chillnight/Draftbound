// W7-GrammatikEngine GL-K: Lesarten-Konsistenzschicht im Context Core (Auftrag GL-K, Entscheidung G26).
// Ein kleiner Bedingungslöser ohne Abhängigkeit und ohne CP-SAT: Variablen sind die Wörter eines Teilsatzes, die Domäne
// einer Variable sind ihre Lesarten aus der Wortsicht. Bedingungen (erste Stufe): Kongruenz in der Nominalphrase (Kasus,
// Genus, Numerus, Deklinationsart), Präpositionsrektion, Subjekt–Finitum (Person, Numerus), ein Subjekt je Teilsatz und
// der Kasusrahmen eines Verbs nur aus belegten Valenzeinträgen (norm und sicher, GL-4Q).
// Verfahren: Unärfilter, Kantenkonsistenz (AC-3), Rückverfolgung mit festem Knotenbudget, Kern über Löschen (klein, nicht
// garantiert minimal bei Budgetende). Ergebnis je Teilsatz: Erfuellbar (verbleibende Lesarten je Wort), Unerfuellbar (Kern
// und Befundorte) oder Unentschieden (Budget erschöpft; Aufrufer behält das bisherige Verhalten).
// Komplexität: O(B · D²) je Kante mit B Bedingungen und D Lesarten je Wort, je Teilsatz durch das Budget begrenzt.
pub mod loeser;
pub mod merkmal;
pub mod struktur;
#[cfg(test)]
mod tests;

pub use merkmal::{Art, Artikel, Dekl, Genus, Kasus, Lesart, Numerus, Rahmen};
pub use struktur::Required;

/// Knotenbudget je Prüfung (Auswertungen von Bedingungen). Erschöpft: Unentschieden. Gewählt nach der Messung in messung.json.
pub const BUDGET: u64 = 200_000;

/// Ein Wort des Teilsatzes mit seinen Lesarten. `inert`: deklariert, unbekannt, Zahl, Elision oder abgeschnitten; inerte
/// Wörter tragen keine Bedingung und unterbrechen Nominalphrasen (keine Schlüsse über sie).
#[derive(Clone, Debug)]
pub struct Wort<'a> {
    pub start: u32,
    pub end: u32,
    pub inert: bool,
    pub lesarten: Vec<Lesart<'a>>,
}

/// Wissen außerhalb der Wortsicht. Liefert nur belegte Valenzeinträge (norm und sicher); alles andere: None.
pub trait Knowledge {
    /// Kasus des Objekts, den ein belegter Verbeintrag als Pflichtergänzung verlangt (z. B. helfen: Dativ).
    fn belegtes_objekt(&self, lemma: &str) -> Option<Kasus>;
}

/// Kein Wissen: keine Valenzbedingungen.
pub struct NoKnowledge;

impl Knowledge for NoKnowledge {
    fn belegtes_objekt(&self, _lemma: &str) -> Option<Kasus> {
        None
    }
}

/// Art einer Bedingung (Kennung in Befunden und Berichten).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BedKind {
    /// Glied einer Nominalkette muss eine nominale Lesart haben (unär, strukturell festgelegt).
    NpMember,
    /// Kopf einer Nominalkette muss ein Nomen oder Eigenname sein (unär, strukturell festgelegt).
    NpHead,
    /// Kasus stimmt zwischen zwei Gliedern einer Nominalphrase überein.
    NpKasus,
    /// Genus stimmt zwischen zwei Gliedern einer Nominalphrase überein.
    NpGenus,
    /// Numerus stimmt zwischen zwei Gliedern einer Nominalphrase überein.
    NpNumerus,
    /// Adjektivdeklination folgt dem Deklinationsrahmen des Begleiters (Rahmen aus merkmal.rs).
    NpDeklination,
    /// Adjektiv ohne Begleiter verlangt die starke Form (unär).
    NpStark,
    /// Attributives Adjektiv vor dem Kopfnomen braucht eine Endung, also einen Kasus in der Lesart (unär; GL-R).
    NpFlex,
    /// Präposition regiert den Kasus des folgenden Kopfes.
    PraepRektion,
    /// Ein Wort unmittelbar vor einer Nominalphrase ist eine Präposition (unär; kein Adverb oder Partikel).
    PraepRequired,
    /// Subjekt steht im Nominativ (unär).
    SubjektNominativ,
    /// Subjekt und finites Verb stimmen in Person und Numerus überein.
    SubjektFinit,
    /// Das eindeutige finite Wort des Teilsatzes mit Subjekt ist eine finite Lesart (unär).
    FinitesVerb,
    /// Zwei unmittelbar aufeinander folgende Nominativglieder ohne Verbindung: höchstens ein Subjekt.
    ASubjekt,
    /// Belegter Verbeintrag verlangt das Objekt im genannten Kasus (unär).
    VerbObjekt,
    /// Das finite Wort braucht ein kongruierendes Nominativglied vor oder nach sich (Marker; Kandidaten in Pflicht).
    SubjektRequired,
    /// Belegter Präpositionalobjekt-Eintrag verlangt den Kasus des Kopfes nach der Präposition (unär; OG-DE-KASUS-0018, B-G2a).
    PraepObjekt,
}

impl BedKind {
    /// Kennung für Berichte und Befunde.
    pub fn kennung(self) -> &'static str {
        match self {
            BedKind::NpMember => "NP-GLIED",
            BedKind::NpHead => "NP-KOPF",
            BedKind::NpKasus => "NP-KASUS",
            BedKind::NpGenus => "NP-GENUS",
            BedKind::NpNumerus => "NP-NUMERUS",
            BedKind::NpDeklination => "NP-DEKL",
            BedKind::NpStark => "NP-STARK",
            BedKind::NpFlex => "NP-FLEX",
            BedKind::SubjektRequired => "SUBJ-PFLICHT",
            BedKind::PraepObjekt => "PRAEP-OBJEKT",
            BedKind::PraepRektion => "PRAEP-REKTION",
            BedKind::PraepRequired => "PRAEP-PFLICHT",
            BedKind::SubjektNominativ => "SUBJ-NOM",
            BedKind::SubjektFinit => "SUBJ-FINIT",
            BedKind::FinitesVerb => "VERB-FINIT",
            BedKind::ASubjekt => "EIN-SUBJEKT",
            BedKind::VerbObjekt => "VERB-OBJEKT",
        }
    }
}

/// Eine Bedingung auf den Wörtern a und b (a == b: unär). `kasus` nur für SubjektNominativ und VerbObjekt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Condition {
    pub kind: BedKind,
    pub a: usize,
    pub b: usize,
    pub kasus: Option<Kasus>,
}

/// Ergebnis je Teilsatz.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Ergebnis {
    /// Es gibt eine Lesartenwahl, die alle Bedingungen erfüllt. `rest`: je Wort die verbleibenden Lesartenindizes.
    Erfuellbar { rest: Vec<Vec<usize>> },
    /// Keine Lesartenwahl erfüllt alle Bedingungen. `kern`: widersprüchliche Bedingungen; `orte`: Wortpositionen im Kern.
    Unerfuellbar {
        kern: Vec<Condition>,
        places: Vec<usize>,
    },
    /// Budget erschöpft: keine Aussage. Der Aufrufer behält das bisherige Verhalten.
    Unentschieden,
}

/// Prüft einen Teilsatz. Bedingungen entstehen aus den Wörtern (struktur.rs); der Löser entscheidet (loeser.rs).
pub fn check_teilsatz(words: &[Wort], knowledge: &dyn Knowledge) -> Ergebnis {
    let (conditions, required) = struktur::build(words, knowledge);
    loeser::check(words, &conditions, &required, BUDGET)
}

/// Paket 16 (Ziel B): Prüft den Teilsatz nur mit den Bedingungen der Nominalphrasen und der Präpositionsrektion (Kasus, Genus, Numerus,
/// Deklination, Flexion, Glied, Kopf, Präposition). Subjekt-, Verb- und Valenzbedingungen entfallen. Ist der Teilsatz mit allen Bedingungen
/// unerfüllbar und der Kern mischt Subjekt- oder Verbbedingungen unter („Friedrich und ich haben auch ein tolle Silvesternacht gehabt“),
/// zeigt diese Prüfung, ob die Nominalphrasen allein den Konflikt tragen. Eine Teilmenge der Bedingungen kann nur dann unerfüllbar sein, wenn
/// es auch die Gesamtmenge ist.
pub fn check_teilsatz_np(woerter: &[Wort], wissen: &dyn Knowledge) -> Ergebnis {
    let (bedingungen, _required) = struktur::build(woerter, wissen);
    let np: Vec<Condition> = bedingungen
        .into_iter()
        .filter(|b| {
            matches!(
                b.kind,
                BedKind::NpMember
                    | BedKind::NpHead
                    | BedKind::NpKasus
                    | BedKind::NpGenus
                    | BedKind::NpNumerus
                    | BedKind::NpDeklination
                    | BedKind::NpStark
                    | BedKind::NpFlex
                    | BedKind::PraepRektion
                    | BedKind::PraepRequired
            )
        })
        .collect();
    loeser::check(woerter, &np, &[], BUDGET)
}

/// Wie pruefe_teilsatz, zusätzlich die Arten der gebildeten Bedingungen (ohne Dopplung, sortiert nach Kennung). Für die
/// Abgleichmatrix: ob ein Teilsatz eine Bedingung einer Regel überhaupt enthält.
pub fn check_teilsatz_kinds(woerter: &[Wort], wissen: &dyn Knowledge) -> (Ergebnis, Vec<BedKind>) {
    let (result, kinds, _bedeckt) = check_teilsatz_full(woerter, wissen);
    (result, kinds)
}

/// Wie pruefe_teilsatz_arten, zusätzlich je Wort, ob es in einer Bedingung oder Subjektpflicht vorkommt (`bedeckt`). Ein
/// unbedecktes Wort ist für den Löser ohne Aussage (Gate, Phase B).
pub fn check_teilsatz_full(
    woerter: &[Wort],
    wissen: &dyn Knowledge,
) -> (Ergebnis, Vec<BedKind>, Vec<bool>) {
    let (bedingungen, pflichten) = struktur::build(woerter, wissen);
    let mut arten: Vec<BedKind> = bedingungen.iter().map(|b| b.kind).collect();
    arten.sort_by_key(|a| a.kennung());
    arten.dedup();
    let mut bedeckt = vec![false; woerter.len()];
    for b in &bedingungen {
        bedeckt[b.a] = true;
        bedeckt[b.b] = true;
    }
    for p in &pflichten {
        bedeckt[p.f] = true;
        for &c in &p.candidates {
            bedeckt[c] = true;
        }
    }
    (
        loeser::check(woerter, &bedingungen, &pflichten, BUDGET),
        arten,
        bedeckt,
    )
}
