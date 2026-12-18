// W7-GrammatikEngine: Lexik (Owner Paket C), vorbehaltlich C0. Merkmalsabbildung german-pos-dict-Tag → Merkmale
// nach DATENVERTRAG.md §6.2 (Tagset Morphy-Konvention). Werte nach CONTEXT-DATENVERTRAG.md §3 (kurze Formen).
// Grundsatz: nur Merkmale, die der Tag tatsächlich trägt; unbekannte Teile bleiben in tagRaw und werden nie geraten.
// Mehrdeutig ist ein Teil dann, wenn die Tabelle zwei Lesarten nennt (RIN: rel/int; B/S), dort bleibt das Merkmal leer.
// Die JS-Spiegelung (context/lexical.mjs tagFeatures) muss dieselbe Tabelle abbilden; der Abgleich aller Tags des
// Wörterbuchs erfolgt im Paritätslauf (paritaet.json, Abschnitt merkmale).
// Komplexität: O(len(tag)) je Aufruf (eine Zerlegung an ':' und konstante Tabellen).

/// Merkmale eines Tags. Leere Felder (None bzw. pos == "") bedeuten „unbekannt“.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Features {
    /// UD-artige Wortart (NOUN, PROPN, VERB, AUX, MODAL, ADJ, ADV, DET, PRON, ADP, CCONJ, SCONJ, PART, NUM, INTJ, X); "" = unbekannt.
    pub pos: &'static str,
    pub case: Option<&'static str>,
    pub gender: Option<&'static str>,
    pub number: Option<&'static str>,
    pub person: Option<u8>,
    pub tense: Option<&'static str>,
    pub mood: Option<&'static str>,
    pub verb_form: Option<&'static str>,
    pub degree: Option<&'static str>,
    pub definite: Option<&'static str>,
    pub inflection: Option<&'static str>,
    pub pron_type: Option<&'static str>,
    /// "yes" bei Verbzusatz (ZUS).
    pub separable: Option<&'static str>,
    /// "neg" bei NEG.
    pub polarity: Option<&'static str>,
    /// "yes", wenn der Tag Reflexivität trägt; kein Tag der Tabelle liefert das (bleibt leer).
    pub reflex: Option<&'static str>,
    /// "yes" bei prädikativem Adjektiv (ADJ:PRD, PA1:PRD, PA2:PRD).
    pub predicative: Option<&'static str>,
    /// Regierte Kasus einer Präposition (PRP), nur Kasus der Tabelle; None = unbekannt.
    pub governed_cases: Option<Vec<&'static str>>,
}

fn case_of(code: &str) -> Option<&'static str> {
    match code {
        "NOM" => Some("nom"),
        "GEN" => Some("gen"),
        "DAT" => Some("dat"),
        "AKK" => Some("acc"),
        _ => None,
    }
}

fn number_of(code: Option<&&str>) -> Option<&'static str> {
    match code.copied() {
        Some("SIN") => Some("sing"),
        Some("PLU") => Some("plur"),
        _ => None,
    }
}

fn gender_of(code: Option<&&str>) -> Option<&'static str> {
    match code.copied() {
        Some("MAS") => Some("masc"),
        Some("FEM") => Some("fem"),
        Some("NEU") => Some("neut"),
        _ => None, // ALG (alle Genera) und fehlend: unbekannt
    }
}

fn degree_of(code: Option<&&str>) -> Option<&'static str> {
    match code.copied() {
        Some("GRU") => Some("pos"),
        Some("KOM") => Some("cmp"),
        Some("SUP") => Some("sup"),
        _ => None,
    }
}

fn inflection_of(code: Option<&&str>) -> Option<&'static str> {
    match code.copied() {
        Some("DEF") => Some("weak"),
        Some("IND") => Some("mixed"),
        Some("SOL") => Some("strong"),
        _ => None,
    }
}

/// Kasus-Nominal- bzw. Adjektivmerkmale ab Teil `start`: KAS, NUM, GEN (Tabelle §6.2, SUB/EIG/ART/ADJ).
fn nominal(p: &[&str], start: usize, f: &mut Features) {
    f.case = case_of(p.get(start).copied().unwrap_or(""));
    f.number = number_of(p.get(start + 1));
    f.gender = gender_of(p.get(start + 2));
}

/// Adjektiv ab Teil `start`: `PRD:<GRA>` (prädikativ) oder `<KAS>:<NUM>:<GEN>:<GRA>[:DEF|IND|SOL]`.
fn adjective(p: &[&str], start: usize, f: &mut Features) {
    if p.get(start).copied() == Some("PRD") {
        f.predicative = Some("yes");
        f.degree = degree_of(p.get(start + 1));
        return;
    }
    nominal(p, start, f);
    f.degree = degree_of(p.get(start + 3));
    f.inflection = inflection_of(p.get(start + 4));
}

/// Verb: optional AUX/MOD, dann Person-Form (VER:<P>:<NUM>:<TMP>), IMP, INF, EIZ, PA1, PA2 (Tabelle §6.2).
fn verb(p: &[&str], f: &mut Features) {
    f.pos = "VERB";
    let mut i = 1usize;
    match p.get(1).copied() {
        Some("AUX") => {
            f.pos = "AUX";
            i = 2;
        }
        Some("MOD") => {
            f.pos = "MODAL";
            i = 2;
        }
        _ => {}
    }
    match p.get(i).copied().unwrap_or("") {
        "1" => f.person = Some(1),
        "2" => f.person = Some(2),
        "3" => f.person = Some(3),
        "IMP" => {
            f.mood = Some("imp");
            f.number = number_of(p.get(i + 1));
            return;
        }
        "INF" => {
            f.verb_form = Some("inf");
            return;
        }
        "EIZ" => {
            f.verb_form = Some("infzu");
            return;
        }
        "PA1" => {
            f.verb_form = Some("part1");
            return;
        }
        "PA2" => {
            f.verb_form = Some("part2");
            return;
        }
        _ => return,
    }
    f.number = number_of(p.get(i + 1));
    match p.get(i + 2).copied().unwrap_or("") {
        "PRÄ" => {
            f.tense = Some("pres");
            f.mood = Some("ind");
        }
        "PRT" => {
            f.tense = Some("past");
            f.mood = Some("ind");
        }
        "KJ1" => f.mood = Some("subj1"),
        "KJ2" => f.mood = Some("subj2"),
        _ => {}
    }
}

/// Pronomen (Tabelle §6.2): TYP, dann KAS:NUM:GEN; Suffixe BEG (Begleiter → DET), STV, B/S, A/B, Person bei PER.
fn pronoun(p: &[&str], f: &mut Features) {
    let ty = p.get(1).copied().unwrap_or("");
    let has_beg = p.iter().skip(5).any(|s| *s == "BEG");
    f.pos = if has_beg { "DET" } else { "PRON" };
    f.pron_type = match ty {
        "PER" => Some("prs"),
        "REF" => Some("rfl"),
        "POS" => Some("poss"),
        "DEM" => Some("dem"),
        "IND" => Some("ind"),
        // RIN: relativisch oder interrogativ (rel/int) – die Tabelle nennt beide, daher unbekannt.
        _ => None,
    };
    nominal(p, 2, f);
    if ty == "PER" {
        f.person = p.iter().skip(5).find_map(|s| match *s {
            "1" => Some(1),
            "2" => Some(2),
            "3" => Some(3),
            _ => None,
        });
    }
}

/// Präposition: PRP:<Teil>[:<Teil>…]; Kasus sind die Teile (auch mit '+' verknüpft), semantische Teile (LOK, TMP …)
/// sind keine Kasus und bleiben unberücksichtigt. Kein Kasus erkennbar → governed_cases bleibt unbekannt.
fn preposition(p: &[&str], f: &mut Features) {
    f.pos = "ADP";
    let mut cases: Vec<&'static str> = Vec::new();
    for part in p.iter().skip(1) {
        for sub in part.split('+') {
            if let Some(c) = case_of(sub) {
                if !cases.contains(&c) {
                    cases.push(c);
                }
            }
        }
    }
    if !cases.is_empty() {
        f.governed_cases = Some(cases);
    }
}

/// Merkmale eines Tags. Unbekannte Tags ergeben pos "" und keine Merkmale (tagRaw bleibt beim Aufrufer).
pub fn features(tag: &str) -> Features {
    // OPT-1: Die Teile des Tags liegen in einem Stapelpuffer (ohne Heap-Kopie); ab 32 Teilen wie bisher über ein Vec.
    let mut buffer: [&str; 32] = [""; 32];
    let mut n = 0usize;
    for teil in tag.split(':') {
        if n == buffer.len() {
            let long: Vec<&str> = tag.split(':').collect();
            return features_from(&long);
        }
        buffer[n] = teil;
        n += 1;
    }
    features_from(&buffer[..n])
}

fn features_from(p: &[&str]) -> Features {
    let mut f = Features::default();
    match p.first().copied().unwrap_or("") {
        "SUB" => {
            f.pos = "NOUN";
            nominal(p, 1, &mut f);
        }
        "EIG" => {
            f.pos = "PROPN";
            nominal(p, 1, &mut f);
        }
        "ADJ" => {
            f.pos = "ADJ";
            adjective(p, 1, &mut f);
        }
        "PA1" => {
            f.pos = "ADJ";
            f.verb_form = Some("part1");
            adjective(p, 1, &mut f);
        }
        "PA2" => {
            f.pos = "ADJ";
            f.verb_form = Some("part2");
            adjective(p, 1, &mut f);
        }
        "ART" => {
            f.pos = "DET";
            f.definite = match p.get(1).copied().unwrap_or("") {
                "DEF" => Some("def"),
                "IND" => Some("ind"),
                _ => None,
            };
            nominal(p, 2, &mut f);
        }
        "PRO" => pronoun(p, &mut f),
        "PRP" => preposition(p, &mut f),
        "KON" => {
            f.pos = match p.get(1).copied().unwrap_or("") {
                "UNT" => "SCONJ",
                "NEB" => "CCONJ",
                "VGL" => "CCONJ",
                "PRI" => "PART",
                _ => "",
            };
        }
        "ADV" => f.pos = "ADV",
        "VER" => verb(p, &mut f),
        "ZUS" => {
            f.pos = "PART";
            f.separable = Some("yes");
        }
        "NEG" => {
            f.pos = "PART";
            f.polarity = Some("neg");
        }
        "ZAL" => f.pos = "NUM",
        "INJ" => f.pos = "INTJ",
        "ABK" => f.pos = "X",
        _ => {}
    }
    f
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nomen_and_eigenname() {
        let f = features("SUB:NOM:SIN:MAS");
        assert_eq!(
            (f.pos, f.case, f.number, f.gender),
            ("NOUN", Some("nom"), Some("sing"), Some("masc"))
        );
        let e = features("EIG:GEN:SIN:FEM:ART:VOR");
        assert_eq!(
            (e.pos, e.case, e.gender),
            ("PROPN", Some("gen"), Some("fem"))
        );
        // ALG: alle Genera = unbekannt, nie geraten
        assert_eq!(features("SUB:DAT:PLU:ALG").gender, None);
    }

    #[test]
    fn verben_finit_und_hilfsverben() {
        let f = features("VER:3:SIN:PRÄ:SFT");
        assert_eq!(
            (f.pos, f.person, f.number, f.tense, f.mood),
            ("VERB", Some(3), Some("sing"), Some("pres"), Some("ind"))
        );
        let p = features("VER:1:PLU:PRT:NON");
        assert_eq!(
            (p.person, p.number, p.tense),
            (Some(1), Some("plur"), Some("past"))
        );
        let k = features("VER:3:PLU:KJ1:SFT:NEB");
        assert_eq!((k.mood, k.tense), (Some("subj1"), None));
        let a = features("VER:AUX:3:SIN:PRÄ:SFT");
        assert_eq!((a.pos, a.person, a.tense), ("AUX", Some(3), Some("pres")));
        let m = features("VER:MOD:2:PLU:PRT");
        assert_eq!((m.pos, m.person, m.tense), ("MODAL", Some(2), Some("past")));
        // Verschiebung nach AUX/MOD: Modalverb-Infinitiv
        assert_eq!(features("VER:MOD:INF").verb_form, Some("inf"));
    }

    #[test]
    fn verben_nichtfinit_und_imperativ() {
        assert_eq!(features("VER:INF:NON").verb_form, Some("inf"));
        assert_eq!(features("VER:EIZ:SFT").verb_form, Some("infzu"));
        assert_eq!(features("VER:PA1:SFT").verb_form, Some("part1"));
        assert_eq!(features("VER:PA2").verb_form, Some("part2"));
        let i = features("VER:IMP:PLU:SFT");
        assert_eq!((i.mood, i.number), (Some("imp"), Some("plur")));
    }

    #[test]
    fn adjektiv_und_partizip_adjektivisch() {
        let a = features("ADJ:AKK:PLU:FEM:GRU:SOL");
        assert_eq!(
            (a.pos, a.case, a.number, a.gender, a.degree, a.inflection),
            (
                "ADJ",
                Some("acc"),
                Some("plur"),
                Some("fem"),
                Some("pos"),
                Some("strong")
            )
        );
        let p = features("ADJ:PRD:SUP");
        assert_eq!(
            (p.pos, p.predicative, p.degree),
            ("ADJ", Some("yes"), Some("sup"))
        );
        let pa = features("PA2:AKK:SIN:MAS:GRU:DEF:VER");
        assert_eq!(
            (pa.pos, pa.verb_form, pa.inflection, pa.degree),
            ("ADJ", Some("part2"), Some("weak"), Some("pos"))
        );
        let pp = features("PA1:PRD:KOM:VER");
        assert_eq!(
            (pp.pos, pp.verb_form, pp.predicative, pp.degree),
            ("ADJ", Some("part1"), Some("yes"), Some("cmp"))
        );
    }

    #[test]
    fn artikel_pronomen_und_mehrdeutigkeit() {
        let kind = features("ART:DEF:AKK:PLU:FEM");
        assert_eq!(
            (kind.pos, kind.definite, kind.case, kind.number, kind.gender),
            ("DET", Some("def"), Some("acc"), Some("plur"), Some("fem"))
        );
        let per = features("PRO:PER:AKK:PLU:ALG:2:A");
        assert_eq!(
            (per.pos, per.pron_type, per.person, per.gender),
            ("PRON", Some("prs"), Some(2), None)
        );
        assert_eq!(features("PRO:PER:NOM:SIN:FEM").person, None);
        let rin = features("PRO:RIN:NOM:SIN:MAS");
        assert_eq!((rin.pos, rin.pron_type), ("PRON", None));
        assert_eq!(features("PRO:POS:NOM:SIN:NEU:BEG").pos, "DET");
        assert_eq!(features("PRO:POS:NOM:SIN:NEU:STV").pos, "PRON");
        assert_eq!(features("PRO:IND:AKK:PLU:FEM:B/S").pron_type, Some("ind"));
        assert_eq!(features("PRO:REF:DAT:SIN:ALG").pron_type, Some("rfl"));
    }

    #[test]
    fn partikeln_konjunktionen_and_further() {
        assert_eq!(features("ZUS").separable, Some("yes"));
        assert_eq!(features("NEG").polarity, Some("neg"));
        assert_eq!(features("ZAL").pos, "NUM");
        assert_eq!(features("INJ").pos, "INTJ");
        assert_eq!(features("ABK:Doktor:SUB").pos, "X");
        assert_eq!(features("KON:UNT").pos, "SCONJ");
        assert_eq!(features("KON:NEB").pos, "CCONJ");
        assert_eq!(features("KON:VGL").pos, "CCONJ");
        assert_eq!(features("KON:PRI").pos, "PART");
        assert_eq!(features("KON:INF").pos, "");
        assert_eq!(features("ADV:TMP").pos, "ADV");
    }

    #[test]
    fn praepositionen_kasus_nur_aus_kasusteilen() {
        assert_eq!(features("PRP:DAT").governed_cases, Some(vec!["dat"]));
        assert_eq!(
            features("PRP:MOD:GEN+DAT").governed_cases,
            Some(vec!["gen", "dat"])
        );
        assert_eq!(
            features("PRP:LOK+TMP+MOD+CAU:DAT").governed_cases,
            Some(vec!["dat"])
        );
        // Semantische Teile allein sind keine Kasus: unbekannt
        assert_eq!(features("PRP:LOK+TMP").governed_cases, None);
        assert_eq!(features("PRP:LOK+TMP").pos, "ADP");
    }

    #[test]
    fn unknown_stays_empty() {
        let f = features("XYZ:1:2");
        assert_eq!(f, Features::default());
        assert_eq!(features("IG:AKK:SIN:NEU:ART:STD").pos, "");
        assert_eq!(features("").pos, "");
    }
}
