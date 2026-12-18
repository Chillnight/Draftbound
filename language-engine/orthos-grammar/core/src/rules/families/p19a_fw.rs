// W7-GrammatikEngine Paket 19 Teil A (Ziel B), vorbehaltlich C0. Relativpronomen, Pronomen-Rest, Funktionswörter (families/p19a_fw.rs).
// Nur im Erzähltext (Rede bleibt ohne Befund), nie in der Epoche 1901.
//  - OG-DE-KONGRUENZ-0032 (A2): Relativpronomen im Nominativ (unmittelbar vor dem Finitum am Ende des Relativsatzes) stimmt in Genus und Numerus
//    nicht mit dem Bezugsnomen überein („die Frau, der kommt“). Bezugsnomen unmittelbar vor dem Komma, ohne Genitiv- oder Präpositionalattribut.
//  - OG-DE-KONGRUENZ-0033 (A2): Finitum im Relativsatz mit „die“ und eindeutigem Bezugsnomen in der anderen Zahl („die Männer, die dort steht“).
//  - OG-DE-KASUS-0038 (A2): Präposition + „es“ (Sachbezug): Pronominaladverb („an es denken“ → „daran“). Nur Hinweis.
//  - OG-DE-KASUS-0039 (A2): Nominativpronomen als Objekt („Ich sehe er“): nach Subjekt und finitem Vollverb steht „er/ich/du/wir“ ohne Verb danach.
//  - OG-DE-KONTEXT-0050 (A6): Komparativ + „dann“ + Pronomen („größer dann ich“): „als“.
//  - OG-DE-KONTEXT-0051 (A6): Paarkonjunktionen („weder … oder“, „entweder … noch“, „sowohl … und“, „nicht nur … aber auch“).
//  - OG-DE-KONTEXT-0052 (A6): doppelte Steigerung („mehr besser“).
//  - OG-DE-KONTEXT-0053 (A6): doppelte Verneinung im Erzähltext („nie nichts“). Nur Hinweis.
//  - OG-DE-KONTEXT-0054 (A6): „wenn“ statt „als“ bei einmaligem Geschehen in der Vergangenheit (Präteritum mit „gestern“ o. Ä.).
use super::super::clause::clearly_finite;
use super::super::morph::{inflect, preferred_tense};
use super::super::sicht::ViewCell;
use super::super::words::{fin_list, number_is, person_is, Wd};
use super::super::{ev, Ctx};
use super::kongruenz::clause_opener::opener_readings;
use super::p18a::{
    fits, gross_like, lz_from_tag, report_hint, report_silent, with_line_break, word_ok, Lz,
};
use super::p19a::{pure_verb, smooth};
use crate::contract::{EditSafety, Replacement, Segmentation, Sentence};

pub(crate) const ID_KONGRUENZ_0032: &str = "OG-DE-KONGRUENZ-0032";
pub(crate) const ID_KONGRUENZ_0033: &str = "OG-DE-KONGRUENZ-0033";
pub(crate) const ID_KONGRUENZ_0034: &str = "OG-DE-KONGRUENZ-0034";
pub(crate) const ID_KONGRUENZ_0035: &str = "OG-DE-KONGRUENZ-0035";
pub(crate) const ID_KONGRUENZ_0036: &str = "OG-DE-KONGRUENZ-0036";
pub(crate) const ID_KONGRUENZ_0037: &str = "OG-DE-KONGRUENZ-0037";
pub(crate) const ID_KONTEXT_0055: &str = "OG-DE-KONTEXT-0055";
pub(crate) const ID_KASUS_0038: &str = "OG-DE-KASUS-0038";
pub(crate) const ID_KASUS_0039: &str = "OG-DE-KASUS-0039";
pub(crate) const ID_KONTEXT_0050: &str = "OG-DE-KONTEXT-0050";
pub(crate) const ID_KONTEXT_0051: &str = "OG-DE-KONTEXT-0051";
pub(crate) const ID_KONTEXT_0052: &str = "OG-DE-KONTEXT-0052";
pub(crate) const ID_KONTEXT_0053: &str = "OG-DE-KONTEXT-0053";
pub(crate) const ID_KONTEXT_0054: &str = "OG-DE-KONTEXT-0054";

fn replacement(
    ctx: &mut Ctx,
    id: &str,
    w: &Wd,
    target: Vec<String>,
    extra: Vec<(String, String)>,
    konf: u16,
) {
    let mut e = vec![ev("word", w.text), ev("expected", &target[0])];
    e.extend(extra);
    let repl: Vec<Replacement> = target
        .iter()
        .map(|z| Replacement {
            value: z.clone(),
            safety: EditSafety::SingleToken,
        })
        .collect();
    if konf >= 900 {
        report_silent(ctx, id, w.start, w.end, repl, e, konf);
    } else {
        report_hint(ctx, id, w.start, w.end, repl, e);
    }
}

// ----------------------------------------------------------------------------------------------------------------------------
// Relativsatz
// ----------------------------------------------------------------------------------------------------------------------------

/// Genus (0 mas, 1 fem, 2 neu) und Zahl (false Singular, true Plural) aus den Nomenlesarten (beliebiger Kasus).
pub(super) fn reference_lesarten(w: &Wd) -> Vec<(u8, bool)> {
    let mut v: Vec<(u8, bool)> = Vec::new();
    for a in &w.an {
        if !a.tag.starts_with("SUB:") {
            continue;
        }
        let t: Vec<&str> = a.tag.split(':').collect();
        let plu = t.contains(&"PLU");
        let g = if t.contains(&"MAS") {
            0
        } else if t.contains(&"FEM") {
            1
        } else if t.contains(&"NEU") {
            2
        } else {
            continue;
        };
        if !v.contains(&(g, plu)) {
            v.push((g, plu));
        }
    }
    v
}

pub(super) fn rel_form(g: u8, plu: bool) -> &'static str {
    if plu {
        "die"
    } else {
        match g {
            0 => "der",
            1 => "die",
            _ => "das",
        }
    }
}

fn is_determiner(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("ART:")
            || a.tag.starts_with("PRO:POS")
            || a.tag.starts_with("PRO:DEM")
            || a.tag.starts_with("PRO:IND")
    })
}

/// Index of the first determiner or lower-case adjective in front of the noun at `noun` (`noun` itself when there is none). None when
/// a quantity word stands among them: the head is uncertain.
fn attributes_start(ws_alle: &[Wd], noun: usize) -> Option<usize> {
    let mut j = noun;
    while j > 0 {
        let v = &ws_alle[j - 1];
        if matches!(
            v.lower().as_ref(),
            "bisschen" | "bißchen" | "bischen" | "paar" | "wenig" | "viel" | "mehr" | "genug"
        ) {
            return None;
        }
        if !is_determiner(v) && (v.first_upper() || !v.an.iter().all(|a| a.tag.starts_with("ADJ:")))
        {
            break;
        }
        j -= 1;
    }
    Some(j)
}

/// F11: the head in front of a genitive attribute („die erste der Frauen“, „einer der Gäste“): its readings of gender and number, where
/// the determiner next to the noun at `noun` has a genitive reading and other words of the same walk stand before it. The words of the
/// head agree in case, number and gender; behind a determiner an adjective counts without its strong readings. Empty without such a head.
pub(super) fn genitive_head(ws_alle: &[Wd], noun: usize) -> Vec<(u8, bool)> {
    let Some(start) = attributes_start(ws_alle, noun) else {
        return Vec::new();
    };
    let Some(inner) = (start..noun).rev().find(|&j| is_determiner(&ws_alle[j])) else {
        return Vec::new();
    };
    if inner == start || !ws_alle[inner].an.iter().any(|a| a.tag.contains(":GEN:")) {
        return Vec::new();
    }
    let head = &ws_alle[start..inner];
    let with_determiner = head.iter().any(is_determiner);
    let mut agreed: Option<Vec<Lz>> = None;
    for w in head {
        let determiner = is_determiner(w);
        let readings: Vec<Lz> =
            w.an.iter()
                .filter(|a| {
                    if determiner {
                        a.tag.starts_with("ART:") || a.tag.starts_with("PRO:")
                    } else {
                        a.tag.starts_with("ADJ:") && !(with_determiner && a.tag.ends_with(":SOL"))
                    }
                })
                .filter_map(|a| lz_from_tag(&a.tag))
                .collect();
        agreed = Some(match agreed {
            None => readings,
            Some(before) => before
                .into_iter()
                .filter(|one| readings.iter().any(|other| fits(one, other)))
                .collect(),
        });
    }
    let mut pairs: Vec<(u8, bool)> = Vec::new();
    for reading in agreed.unwrap_or_default() {
        if !pairs.contains(&(reading.gen, reading.plu)) {
            pairs.push((reading.gen, reading.plu));
        }
    }
    pairs
}

/// F12: the noun right in front of a genitive group as its head („die Mutter der Kinder“): its readings of gender and number. Empty where no
/// capitalised noun stands before the determiner with a genitive reading.
pub(super) fn genitive_head_noun(ws_alle: &[Wd], noun: usize) -> Vec<(u8, bool)> {
    let Some(start) = attributes_start(ws_alle, noun) else {
        return Vec::new();
    };
    let genitive = |w: &Wd| is_determiner(w) && w.an.iter().any(|a| a.tag.contains(":GEN:"));
    if start == 0 || start == noun || !genitive(&ws_alle[start]) {
        return Vec::new();
    }
    let head = &ws_alle[start - 1];
    if head.first_upper() {
        reference_lesarten(head)
    } else {
        Vec::new()
    }
}

/// Bezugsnomen unmittelbar vor dem Komma, das dem Relativsatz vorausgeht: kein Genitiv- oder Präpositionalattribut, keine Koordination.
pub(super) fn reference_nomen<'a>(
    ctx: &Ctx,
    ws_alle: &'a [Wd],
    start: usize,
    rel: &Wd,
) -> Option<&'a Wd<'a>> {
    if start == 0 {
        return None;
    }
    let before = ctx.text.get(..rel.start as usize)?;
    if !before.trim_end().ends_with(',') {
        return None;
    }
    let nom = ws_alle.get(start - 1)?;
    if !word_ok(nom)
        || !nom.first_upper()
        || nom.text.chars().count() < 3
        || !nom.an.iter().all(|a| a.tag.starts_with("SUB:"))
    {
        return None;
    }
    let between = ctx
        .text
        .get(nom.end as usize..rel.start as usize)
        .unwrap_or("");
    if between.trim() != "," {
        return None;
    }
    // Vor dem Nomen nur Begleiter und Adjektive, davor weder Nomen noch Präposition noch „und“.
    let j = attributes_start(ws_alle, start - 1)?;
    if j > 0 {
        let v = &ws_alle[j - 1];
        // Mengenangabe vor dem Nomen („das bisschen Energie, das …“): der Kopf ist unsicher.
        if matches!(
            v.lower().as_ref(),
            "bisschen"
                | "bißchen"
                | "bischen"
                | "paar"
                | "wenig"
                | "viel"
                | "mehr"
                | "genug"
                | "stück"
                | "glas"
                | "art"
                | "sorte"
        ) || v.an.is_empty()
        {
            return None;
        }
        if (v.first_upper()
            && v.an
                .iter()
                .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:")))
            || v.an.iter().any(|a| a.tag.starts_with("PRP"))
            || matches!(
                v.lower().as_ref(),
                "und" | "oder" | "sowie" | "als" | "wie" | "alles" | "etwas" | "nichts" | "vieles"
            )
            || ctx
                .text
                .get(v.end as usize..ws_alle[j].start as usize)
                .is_some_and(|t| t.contains(','))
        {
            return None;
        }
    }
    Some(nom)
}

/// Formen des Relativpronomens für Genus/Numerus-Lesarten im Dativ.
pub(super) fn rel_dativ(g: u8, plu: bool) -> &'static str {
    if plu {
        "denen"
    } else if g == 1 {
        "der"
    } else {
        "dem"
    }
}

pub(super) fn rel_akkusativ(g: u8, plu: bool) -> &'static str {
    if plu {
        "die"
    } else {
        match g {
            0 => "den",
            1 => "die",
            _ => "das",
        }
    }
}

/// RK24-REST: attributive Partizip-II-Lesart (gebeugte Form „vertraute“, „misstraute“); steht das Wort am Ende des Teilsatzes, folgt
/// kein Nomen, und die Lesart ist ausgeschlossen. Die prädikative Form (PA2:PRD, „vertraut“) bleibt eine echte Partizipform.
fn pa2_gebeugt(tag: &str) -> bool {
    tag.starts_with("PA2:") && !tag.starts_with("PA2:PRD")
}

/// RK24-REST: wie `clearly_finite`, aber am Teilsatzende ohne die gebeugten Partizip-Lesarten (schwaches Präteritum gleich Partizipform).
fn finit_am_end(w: &Wd) -> bool {
    w.any_finite()
        && !w.an.iter().any(|a| {
            (super::super::tags::nonfinite_verb(&a.tag) && !pa2_gebeugt(&a.tag))
                || super::super::tags::clearly_cat(&a.tag)
        })
}

/// RK24-REST: wie `reines_verb`, aber am Teilsatzende ohne die gebeugten Partizip-Lesarten.
fn verb_or_pa2_am_end(w: &Wd) -> bool {
    word_ok(w)
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("VER:") || pa2_gebeugt(&a.tag))
}

/// RK24-P18: Zwischen dem Relativpronomen und dem Finitum stehen nur Adverbien, Negation und Präpositionalgruppen; es gibt dort kein eigenes Subjekt.
fn mitte_ohne_nominalgruppe(middle: &[Wd]) -> bool {
    let mut in_pp = false;
    for x in middle {
        if x.number {
            if in_pp {
                continue;
            }
            return false;
        }
        if in_pp && x.first_upper() && !x.any_finite() {
            continue;
        }
        if !word_ok(x) || x.any_finite() && !x.an.iter().any(|a| a.tag.starts_with("ADV")) {
            return false;
        }
        if x.an.iter().any(|a| a.tag.starts_with("PRP")) {
            in_pp = true;
            continue;
        }
        if x.an.iter().all(|a| {
            a.tag.starts_with("ADV") || a.tag.starts_with("NEG") || a.tag.starts_with("PTK")
        }) {
            continue;
        }
        if in_pp
            && x.an.iter().any(|a| {
                a.tag.starts_with("ART:")
                    || a.tag.starts_with("ADJ:")
                    || a.tag.starts_with("SUB:")
                    || a.tag.starts_with("EIG:")
                    || a.tag.starts_with("PRO:POS")
                    || a.tag.starts_with("PRO:DEM")
                    || a.tag.starts_with("PRO:IND")
                    || a.tag.starts_with("ZAL")
            })
        {
            continue;
        }
        return false;
    }
    true
}

/// RK24-P18: Die Zahl eines Bezugsnomens mit gleicher Singular- und Pluralform (Zauberer, Händler) bestimmt der Begleiter davor (der, ein: Singular).
pub(super) fn number_from_begleiter(
    les: Vec<(u8, bool)>,
    ws_alle: &[Wd],
    rel: usize,
) -> Vec<(u8, bool)> {
    if rel < 2 || les.iter().all(|(_, p)| *p) || les.iter().all(|(_, p)| !*p) {
        return les;
    }
    let b = &ws_alle[rel - 2];
    // Am Satzanfang steht die Nominalgruppe im Nominativ (Subjekt): nur die Nominativlesarten des Begleiters zählen.
    let tags: Vec<&str> =
        b.an.iter()
            .filter(|a| {
                a.tag.starts_with("ART:")
                    || a.tag.starts_with("PRO:POS")
                    || a.tag.starts_with("PRO:DEM")
            })
            .filter(|a| rel != 2 || a.tag.contains(":NOM:"))
            .map(|a| &*a.tag)
            .collect();
    if tags.is_empty() {
        return les;
    }
    let sg = tags.iter().all(|t| t.contains(":SIN:"));
    let pl = tags.iter().all(|t| t.contains(":PLU:"));
    if sg {
        return les.into_iter().filter(|(_, p)| !*p).collect();
    }
    if pl {
        return les.into_iter().filter(|(_, p)| *p).collect();
    }
    les
}

/// KONGRUENZ-0032/-0033/-0034/-0035: Relativpronomen in Genus, Numerus und Kasus.
/// GRAMMATIK-LUECKEN: In Rede (`rede`) läuft nur die Prüfung von Genus und Numerus des Pronomens (Zweig a, KONGRUENZ-0032): sie hat keine
/// umgangssprachliche Variante; Kasus und Verbzahl bleiben dort still.
fn relativsatz(ctx: &mut Ctx, ws_alle: &[Wd], part: &[Wd], start: usize, rede: bool) {
    // `teil` ist der Teilsatz ab dem Relativpronomen, `start` der Index des ersten Worts in ws_alle; das Bezugsnomen steht davor.
    let (Some(rel), Some(letztes)) = (part.first(), part.last()) else {
        return;
    };
    if part.len() < 2 || part.len() > 7 || start == 0 || !word_ok(rel) || rel.first_upper() {
        return;
    }
    let rl = rel.lower();
    // „das“ ist zugleich Demonstrativpronomen („…, das heißt …“, „…, das ist …“): bei „das“ nur die Kasusprüfung mit Subjektpronomen.
    if !matches!(
        rl.as_ref(),
        "der" | "die" | "das" | "den" | "dem" | "dessen" | "deren"
    ) {
        return;
    }
    let Some(nom) = reference_nomen(ctx, ws_alle, start, rel) else {
        return;
    };
    let les = number_from_begleiter(reference_lesarten(nom), ws_alle, start);
    if les.is_empty() {
        return;
    }
    let plural = les.iter().all(|(_, p)| *p);
    let singular = les.iter().all(|(_, p)| !*p);

    // (c) Genitiv: „die Frau, dessen Mann“ - dessen für Maskulinum und Neutrum, deren für Femininum und Plural.
    if matches!(rl.as_ref(), "dessen" | "deren") {
        if rede {
            return;
        }
        if !(plural || singular)
            || !part.get(1).is_some_and(|x| {
                word_ok(x)
                    && x.first_upper()
                    && x.an
                        .iter()
                        .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))
            })
        {
            return;
        }
        let ziel = if plural || les.iter().all(|(g, _)| *g == 1) {
            "deren"
        } else if les.iter().all(|(g, _)| *g != 1) {
            "dessen"
        } else {
            return;
        };
        if rl != ziel {
            replacement(
                ctx,
                ID_KONGRUENZ_0034,
                rel,
                vec![gross_like(rel.text, ziel)],
                vec![ev("noun", nom.text), ev("structure", "dessen-deren")],
                900,
            );
        }
        return;
    }

    // (b) Kasus nach der Funktion im Relativsatz: Nominativpronomen als Subjekt, Verb am Ende, Dativ- oder Akkusativverb.
    // GRAMMATIK-LUECKEN L2: Perfekt im Relativsatz („die ich gestern geantwortet habe“): das Dativverb steht als Partizip vor dem Hilfsverb.
    let participle = if part.len() >= 4
        && matches!(
            letztes.lower().as_ref(),
            "habe" | "hast" | "hat" | "haben" | "habt" | "hatte" | "hatten"
        ) {
        dative_participle(ctx, &part[part.len() - 2])
    } else {
        None
    };
    if !rede
        && part.len() >= 3
        && word_ok(&part[1])
        && !part[1].first_upper()
        && matches!(part[1].lower().as_ref(), "ich" | "du" | "er" | "wir")
        && (finit_am_end(letztes) || participle.is_some() && letztes.any_finite())
        && verb_or_pa2_am_end(letztes)
        && !letztes.first_upper()
    {
        let lem = super::p19a_ks::lexikalische_lemmata(letztes);
        let lemma_owned: String = match (&participle, lem.as_slice()) {
            (Some(l), _) => l.clone(),
            (None, [l]) => (*l).to_string(),
            _ => return,
        };
        let lemma = &lemma_owned;
        let dat = super::p19a_ks::only_dativ_verb(lemma);
        let akk = super::p19a_ks::only_akkusativ(lemma) && !super::p19a_ks::ditransitiv(lemma);
        let middle_end = if participle.is_some() {
            part.len() - 2
        } else {
            part.len() - 1
        };
        if dat == akk
            || part[2..middle_end].iter().any(|x| {
                !x.an.iter().all(|a| {
                    a.tag.starts_with("ADV") || a.tag.starts_with("NEG") || a.tag.starts_with("PTK")
                })
            })
        {
            return;
        }
        let mut allowed: Vec<&str> = les
            .iter()
            .map(|(g, p)| {
                if dat {
                    rel_dativ(*g, *p)
                } else {
                    rel_akkusativ(*g, *p)
                }
            })
            .collect();
        allowed.sort_unstable();
        allowed.dedup();
        if !allowed.contains(&rl.as_ref()) && smooth(ctx, rel.start, letztes.end) {
            let ziel: Vec<String> = allowed.iter().map(|x| gross_like(rel.text, x)).collect();
            replacement(
                ctx,
                ID_KONGRUENZ_0035,
                rel,
                ziel,
                vec![
                    ev("noun", nom.text),
                    ev("verb", lemma),
                    ev("structure", "relativpronomen-kasus"),
                ],
                900,
            );
        }
        return;
    }

    // (b2) RK24-P18: Verb am Ende nur mit Dativ (kein Akkusativ), Relativpronomen weder Nominativ noch Dativ des Bezugsnomens
    // („der Händler, den Guvuun misstraute“): Akkusativ ist ausgeschlossen, Subjekt kann „den“ nicht sein.
    if !rede
        && part.len() >= 3
        && finit_am_end(letztes)
        && verb_or_pa2_am_end(letztes)
        && !letztes.first_upper()
        && matches!(rl.as_ref(), "den" | "die" | "das" | "der" | "dem")
    {
        let lem = super::p19a_ks::lexikalische_lemmata(letztes);
        if let [lemma] = lem.as_slice() {
            let only_dat = super::p19a_ks::only_dativ_verb(lemma)
                && !super::p19a_ks::only_akkusativ(lemma)
                && !super::p19a_ks::ditransitiv(lemma);
            if only_dat
                && !part[1..part.len() - 1]
                    .iter()
                    .any(|x| x.any_finite() && !x.an.iter().any(|a| a.tag.starts_with("ADV")))
            {
                let mut erlaubt: Vec<&str> = les
                    .iter()
                    .flat_map(|(g, p)| [rel_form(*g, *p), rel_dativ(*g, *p)])
                    .collect();
                erlaubt.sort_unstable();
                erlaubt.dedup();
                if !erlaubt.contains(&rl.as_ref()) && smooth(ctx, rel.start, letztes.end) {
                    // F5b (rule version 5): the form can be the article of the noun behind it (end of an enumeration, new main
                    // clause); then the relative reading is not certain and nothing is reported for this part.
                    if opener_readings(ctx.text, &ws_alle[..start], part, 0).article {
                        return;
                    }
                    let ziel: Vec<String> = les
                        .iter()
                        .map(|(g, p)| rel_dativ(*g, *p))
                        .collect::<std::collections::BTreeSet<_>>()
                        .into_iter()
                        .map(|x| gross_like(rel.text, x))
                        .collect();
                    replacement(
                        ctx,
                        ID_KONGRUENZ_0035,
                        rel,
                        ziel,
                        vec![
                            ev("noun", nom.text),
                            ev("verb", lemma),
                            ev("structure", "relativpronomen-kasus"),
                        ],
                        900,
                    );
                    return;
                }
            }
        }
    }

    // RK24-P18: natürliches Geschlecht: „das Weib, die …“ (weibliche Person) und Personenbezeichnungen mit beliebigem Geschlecht („das Kind, der …“).
    if nom
        .an
        .iter()
        .any(|a| match a.lemma.to_lowercase().as_str() {
            "weib" | "mädchen" | "fräulein" | "weiblein" | "frauenzimmer" => rl == "die",
            "männlein" => rl == "der",
            "kind" | "mensch" | "opfer" | "mitglied" | "individuum" | "geschöpf" | "wesen"
            | "genie" | "oberhaupt" => true,
            _ => false,
        })
    {
        return;
    }
    // (a) Nominativ: das Finitum steht unmittelbar nach dem Pronomen oder als letztes Wort (dazwischen nur Adverbien und Negation).
    if !matches!(rl.as_ref(), "der" | "die") {
        return;
    }
    // GRAMMATIK-LUECKEN L7: Eine Form, die zugleich Infinitiv ist („die Kinder, die singen“), ist im Relativsatz ohne weiteres Verb finit, wenn das Pronomen
    // allein vor ihr steht oder ein maskulines „der“ (eindeutig Nominativ) ein Objekt zwischen sich und das Verb nimmt („der Junge, der Äpfel verkaufen“).
    let masc_nominative = rl == "der"
        && singular
        && les.iter().any(|(g, _)| *g == 0)
        && !les.iter().any(|(g, _)| *g == 1);
    let only_verbs_last = |letztes: &Wd| {
        letztes.any_finite()
            && pure_verb(letztes)
            && !letztes.first_upper()
            && word_ok(letztes)
            && part[1..part.len() - 1].iter().all(|x| {
                !x.an
                    .iter()
                    .any(|a| a.tag.starts_with("VER:") || a.tag.starts_with("PA2"))
            })
    };
    let bare_finite = |letztes: &Wd| {
        !clearly_finite(letztes) && only_verbs_last(letztes) && (part.len() == 2 || masc_nominative)
    };
    // GRAMMATIK-LUECKEN: In Rede ist „..., der setzt gut ein“ ein Demonstrativpronomen mit Verbzweit. Als Relativsatz zählt dort nur das Pronomen mit
    // dem Verb allein oder der Satz mit dem Verb am Ende.
    if rede {
        let verb_only = part.len() == 2;
        let verb_final = part.len() > 2
            && finit_am_end(letztes)
            && !part
                .get(1)
                .is_some_and(|x| x.any_finite() && !x.an.iter().any(|a| a.tag.starts_with("ADV")));
        if !(verb_only || verb_final) {
            return;
        }
    }
    let sofort = part.get(1).is_some_and(|x| {
        (clearly_finite(x) || (part.len() == 2 && bare_finite(x)))
            && pure_verb(x)
            && !x.first_upper()
            && word_ok(x)
    });
    let letztes = if sofort { &part[1] } else { letztes };
    if !(clearly_finite(letztes) || bare_finite(letztes))
        || letztes.first_upper()
        || !word_ok(letztes)
        || !pure_verb(letztes)
    {
        return;
    }
    if sofort
        && part[2..]
            .iter()
            .any(|x| x.any_finite() && clearly_finite(x))
    {
        return;
    }
    // RK24-P18: zwischen Pronomen und Finitum auch Präpositionalgruppen („die Hexe, der im Turm von Isenwald lebte“); das Pronomen ist dann das Subjekt.
    if !sofort && !masc_nominative && !mitte_ohne_nominalgruppe(&part[1..part.len() - 1]) {
        return;
    }
    if !smooth(ctx, rel.start, letztes.end) {
        return;
    }
    let erlaubt: Vec<&str> = {
        let mut e: Vec<&str> = les.iter().map(|(g, p)| rel_form(*g, *p)).collect();
        e.sort_unstable();
        e.dedup();
        e
    };
    // F11 (grammis, Systematische Grammatik, "Relativ-Elemente"): behind a group with a genitive attribute the relative clause can belong
    // to the head of the group as well as to the attribute.
    let head = genitive_head(ws_alle, start - 1);
    if !erlaubt.contains(&rl.as_ref()) {
        if head.iter().any(|&(g, p)| rel_form(g, p) == rl) {
            return;
        }
        let ziel: Vec<String> = erlaubt.iter().map(|x| gross_like(rel.text, x)).collect();
        replacement(
            ctx,
            ID_KONGRUENZ_0032,
            rel,
            ziel,
            vec![
                ev("noun", nom.text),
                ev("structure", "relativpronomen-bezug"),
            ],
            900,
        );
        return;
    }
    if rede {
        return;
    }
    // Das Pronomen stimmt; das Finitum muss zur Zahl des Bezugsnomens passen (eindeutige Zahl).
    if !(plural || singular) || rl == "der" && plural {
        return;
    }
    let fin = fin_list(letztes);
    if fin.is_empty()
        || fin
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, if plural { "PLU" } else { "SIN" }))
    {
        return;
    }
    if head.iter().any(|&(g, p)| {
        rel_form(g, p) == rl
            && fin
                .iter()
                .any(|a| person_is(a, b'3') && number_is(a, if p { "PLU" } else { "SIN" }))
    }) {
        return;
    }
    let fin: Vec<&crate::rules::words::An> = fin
        .into_iter()
        .filter(|a| !a.lemma.contains(' ') && person_is(a, b'3'))
        .collect();
    if fin.is_empty() {
        return;
    }
    let zahl = if plural { "PLU" } else { "SIN" };
    let fix = inflect(ctx.lex, &fin, "3", zahl, preferred_tense(&fin));
    if fix.is_empty() {
        return;
    }
    let ziel: Vec<String> = fix.iter().map(|f| gross_like(letztes.text, f)).collect();
    replacement(
        ctx,
        ID_KONGRUENZ_0033,
        letztes,
        ziel,
        vec![ev("noun", nom.text), ev("structure", "relativsatz-verb")],
        900,
    );
}

/// GRAMMATIK-LUECKEN L2: lemma of a participle II that belongs to exactly one verb, and that verb takes only a dative. A form that belongs to
/// several verbs (gehört: gehören and hören; genützt: nützen and nutzen) decides nothing.
fn dative_participle(ctx: &Ctx, word: &Wd) -> Option<String> {
    let mut lemmas: Vec<String> = Vec::new();
    for reading in word.an.iter().filter(|a| a.tag.starts_with("VER:PA2")) {
        let lemma = reading.lemma.to_lowercase();
        if !lemmas.contains(&lemma) {
            lemmas.push(lemma);
        }
    }
    match lemmas.as_slice() {
        // A lemma with an umlaut whose plain-vowel variant is a verb as well (nützen / nutzen) shares its participle with an accusative verb.
        [only]
            if super::p19a_ks::only_dativ_verb(only)
                && !has_plain_vowel_verb_variant(ctx, only) =>
        {
            Some(only.clone())
        }
        _ => None,
    }
}

/// The infinitive with a, o, u for ä, ö, ü is a verb too (nützen: nutzen).
fn has_plain_vowel_verb_variant(ctx: &Ctx, lemma: &str) -> bool {
    let plain: String = lemma
        .chars()
        .map(|c| match c {
            'ä' => 'a',
            'ö' => 'o',
            'ü' => 'u',
            other => other,
        })
        .collect();
    plain != lemma
        && ctx
            .lex
            .analyze(&plain, false, ctx.region)
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("VER:INF"))
}

/// KONGRUENZ-0036: „Alles, das ich weiß“ - nach alles, nichts, etwas, vieles steht im Relativsatz „was“.
fn alles_das(ctx: &mut Ctx, ws_alle: &[Wd], teil: &[Wd], start: usize) {
    let (Some(d), Some(letztes)) = (teil.first(), teil.last()) else {
        return;
    };
    if start == 0 || teil.len() < 2 || !word_ok(d) || d.lower() != "das" || d.first_upper() {
        return;
    }
    let b = &ws_alle[start - 1];
    // Nur „alles“: nach „etwas“ und „nichts“ steht „das“ ebenso in der Standardsprache („etwas, das ich nicht kenne“).
    if b.lower() != "alles"
        || !ctx
            .text
            .get(b.end as usize..d.start as usize)
            .is_some_and(|t| t.trim() == ",")
    {
        return;
    }
    // Relativsatz mit Verb am Ende: das Finitum ist das letzte Wort, danach nichts.
    // „weiß“, „kenne“: das letzte Wort ist ein Finitum, das zum Subjektpronomen passt, oder eindeutig finit.
    let fin_ok = clearly_finite(letztes)
        || (teil.len() >= 3
            && super::p19a::subj_pron(teil, 1)
            && letztes.any_finite()
            && !letztes.first_upper()
            && super::p19a::fits_pronomen(&teil[1], letztes));
    if !fin_ok
        || teil.len() > 6
        || teil[1..teil.len() - 1].iter().any(clearly_finite)
        || !smooth(ctx, d.start, letztes.end)
    {
        return;
    }
    replacement(
        ctx,
        ID_KONGRUENZ_0036,
        d,
        vec![gross_like(d.text, "was")],
        vec![ev("antecedent", b.text), ev("structure", "alles-was")],
        900,
    );
}

// ----------------------------------------------------------------------------------------------------------------------------
// Pronominaladverb und Nominativpronomen als Objekt
// ----------------------------------------------------------------------------------------------------------------------------

fn da_form(praep: &str) -> Option<&'static str> {
    Some(match praep {
        "an" => "daran",
        "auf" => "darauf",
        "aus" => "daraus",
        "bei" => "dabei",
        "durch" => "dadurch",
        "für" => "dafür",
        "gegen" => "dagegen",
        "in" => "darin",
        "mit" => "damit",
        "nach" => "danach",
        "über" => "darüber",
        "unter" => "darunter",
        "von" => "davon",
        "vor" => "davor",
        "zu" => "dazu",
        "um" => "darum",
        "hinter" => "dahinter",
        "neben" => "daneben",
        "zwischen" => "dazwischen",
        _ => return None,
    })
}

/// KASUS-0038: Präposition + „es“ (Hinweis; bei Bezug auf ein Neutrum mit Personenbezug möglich: „mit es“).
fn praep_es(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 1..ws.len() {
        let (p, e) = (&ws[i - 1], &ws[i]);
        if !word_ok(e)
            || e.lower() != "es"
            || e.first_upper()
            || !p.an.iter().any(|a| a.tag.starts_with("PRP"))
        {
            continue;
        }
        let pl = p.lower();
        let Some(da) = da_form(&pl) else { continue };
        // „um es zu …“, „ohne es zu …“: Infinitivgruppe mit „es“ als Objekt; „es“ danach als Anfang eines Nebensatzes („bis es“, „seit es“): ausgeschlossen.
        if matches!(pl.as_ref(), "um" | "zu")
            || ws.get(i + 1).is_some_and(|n| n.lower() == "zu")
            || ws[i + 1..].iter().any(|n| n.lower() == "zu")
        {
            continue;
        }
        // Vor der Präposition steht kein Nomen (Attribut) und danach kein Nebensatzverb direkt (die Präposition ist keine Subjunktion).
        if i >= 2
            && ws[i - 2].first_upper()
            && ws[i - 2].an.iter().any(|a| a.tag.starts_with("SUB:"))
            && i == 1
        {
            continue;
        }
        if ws.get(i + 1).is_some_and(|n| clearly_finite(n)) {
            continue;
        }
        let z = gross_like(p.text, da);
        let repl = vec![Replacement {
            value: z.clone(),
            safety: EditSafety::MultiToken,
        }];
        report_hint(
            ctx,
            ID_KASUS_0038,
            p.start,
            e.end,
            repl,
            vec![
                ev("word", &format!("{} {}", p.text, e.text)),
                ev("expected", &z),
                ev("structure", "pronominaladverb"),
            ],
        );
        return;
    }
}

/// KASUS-0039: Nominativpronomen als Objekt („Ich sehe er“): Subjekt, finites Vollverb (Akkusativ- oder Dativverb), Nominativpronomen, danach kein Verb.
fn nominativ_objekt(ctx: &mut Ctx, ws: &[Wd]) {
    if ws.len() < 3 {
        return;
    }
    let Some((vi, lemma)) = super::p19a_ks::only_verb(ws) else {
        return;
    };
    if vi == 0
        || !(clearly_finite(&ws[vi]) || super::p19a::fits_pronomen(&ws[vi - 1], &ws[vi]))
        || matches!(
            lemma,
            "sein" | "werden" | "bleiben" | "heißen" | "scheinen" | "aussehen"
        )
    {
        return;
    }
    // Subjekt unmittelbar vor dem Verb: Pronomen im Nominativ; das Objektpronomen unmittelbar danach.
    let (s, o) = (&ws[vi - 1], ws.get(vi + 1));
    let Some(o) = o else { return };
    if !matches!(
        s.lower().as_ref(),
        "ich" | "du" | "er" | "wir" | "ihr" | "sie" | "es" | "man"
    ) || s.first_upper() && vi > 1
    {
        return;
    }
    let target_akk = match o.lower().as_ref() {
        "er" => ("ihn", "ihm"),
        "ich" => ("mich", "mir"),
        "du" => ("dich", "dir"),
        "wir" => ("uns", "uns"),
        _ => return,
    };
    if o.first_upper() || !word_ok(o) || o.lower() == s.lower() {
        return;
    }
    // Danach nichts Verbales oder Koordinierendes: das Pronomen schließt die Phrase ab (Adverb, Präpositionalgruppe, Ende).
    // P20: im ganzen Rest des Teilsatzes, nicht nur am nächsten Wort (ein zweites Prädikat macht das Pronomen zum Subjekt).
    if ws[vi + 2..].iter().any(|n| {
        n.any_finite()
            || n.an
                .iter()
                .any(|a| a.tag.starts_with("VER:") || a.tag.starts_with("KON"))
    }) {
        return;
    }
    // P20 (Leitfaden 20, P1): Ein Kasusbefund auf einem Pronomen in Nominativform ist nur zulässig, wenn das regierende Verb eindeutig erkannt ist und
    // das Pronomen sicher nicht Subjekt eines (auch kommalosen) Teilsatzes sein kann. Sonst keine sichere Ersetzung (hier: still).
    // 1. Ein kleingeschriebenes Wort des Teilsatzes ist unbekannt, deklariert oder verkürzt: es kann das eigentliche Prädikat sein
    //    („du gehts“ = „du gehst“ oder „geht’s“); das erkannte Verb ist dann nicht das einzige Prädikat.
    if ws
        .iter()
        .enumerate()
        .any(|(j, x)| j != vi + 1 && !x.number && !x.first_upper() && !word_ok(x))
    {
        return;
    }
    // 2. Zwischen Subjekt, Verb und Pronomen steht nur Leerraum (kein Doppelpunkt, Gedankenstrich, Anführungszeichen: dort beginnt neue Rede).
    let only_empty = |a: u32, b: u32| {
        ctx.text
            .get(a as usize..b as usize)
            .is_some_and(|t| t.trim().is_empty())
    };
    if !only_empty(s.end, ws[vi].start) || !only_empty(ws[vi].end, o.start) {
        return;
    }
    // 2b. Nach dem Pronomen beginnt Neues (Doppelpunkt, Gedankenstrich, Auslassung, Klammer, Anführung): kein Objekt des Verbs.
    if ctx.text.get(o.end as usize..).is_some_and(|r| {
        r.trim_start().starts_with([
            ':', ';', '–', '—', '…', '(', '„', '"', '»', '«', '“', '”', '‚',
        ])
    }) {
        return;
    }
    // 3. Verben mit Satzkomplement („dass|“ im Rahmen: hoffen, glauben, wissen, meinen, sagen): das Pronomen kann Subjekt des Komplementsatzes sein,
    //    auch verkürzt („Ich glaube du auch“). Ausnahme: Objektrahmen mit Prädikativ vor einem Adjektiv („findet mich nett“).
    if super::p19a_ks::satzkomplement(lemma) {
        let adj_follows = ws.get(vi + 2).is_some_and(|n| {
            word_ok(n)
                && !n.first_upper()
                && n.an.iter().any(|a| a.tag.starts_with("ADJ"))
                && n.an.iter().all(|a| a.tag.starts_with("ADJ"))
        });
        if !(super::p19a_ks::objekt_praedikativ(lemma) && adj_follows) {
            return;
        }
    }
    // 4. Rahmen des Verbs: nur Verben mit bekanntem Objektrahmen (reines Dativ-, reines Akkusativ- oder Doppelobjektverb). Ohne bekannten Rahmen
    //    ist offen, ob ein Objekt folgt; kein Vorschlag „dich/dir“ zu einem Verb, das keines von beiden verlangt („es geht dir“, „ich hoffe“).
    let dat = super::p19a_ks::only_dativ_verb(lemma);
    // Reine Akkusativverben, die in der Valenzliste fehlen (nur für diese Regel; „rufe … an“ ist das trennbare „anrufen“, „warnen“ nimmt Akkusativ).
    let akk = super::p19a_ks::only_akkusativ(lemma) || matches!(lemma, "rufen" | "warnen");
    let ditrans = super::p19a_ks::ditransitiv(lemma);
    if !(dat || akk || ditrans) {
        return;
    }
    let akk_form = target_akk.0.to_string();
    let dat_form = target_akk.1.to_string();
    let ziel: Vec<String> = if target_akk.0 == target_akk.1 {
        vec![akk_form]
    } else if dat && !akk && !ditrans {
        vec![dat_form]
    } else if akk && !dat && !ditrans {
        vec![akk_form]
    } else if ditrans
        && !dat
        && !akk
        && ws.get(vi + 2).is_some_and(|n| {
            n.first_upper()
                || n.an
                    .iter()
                    .any(|a| a.tag.starts_with("ART") || a.tag.starts_with("PRO:POS"))
        })
    {
        // Doppelobjektverb mit folgender Nominalgruppe: das Pronomen ist das Dativobjekt.
        vec![dat_form]
    } else {
        // Doppelobjektverb ohne weitere Ergänzung oder gemischte Rahmen: beide Formen (alle Lesarten), die erste ist die Akkusativform.
        vec![akk_form, dat_form]
    };
    replacement(
        ctx,
        ID_KASUS_0039,
        o,
        ziel,
        vec![ev("verb", lemma), ev("structure", "nominativ-als-objekt")],
        900,
    );
}

// ----------------------------------------------------------------------------------------------------------------------------
// Funktionswörter
// ----------------------------------------------------------------------------------------------------------------------------

fn komparativ(w: &Wd) -> bool {
    word_ok(w)
        && !w.first_upper()
        && w.an.iter().any(|a| a.tag.ends_with(":KOM"))
        && w.lower().ends_with("er")
}

/// KONTEXT-0050: Komparativ + „dann“ + Pronomen oder Begleiter („größer dann ich“).
fn komparativ_dann(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 1..ws.len().saturating_sub(1) {
        let (k, d, n) = (&ws[i - 1], &ws[i], &ws[i + 1]);
        if d.lower() != "dann" || !komparativ(k) || !word_ok(n) {
            continue;
        }
        let pron = matches!(
            n.lower().as_ref(),
            "ich"
                | "du"
                | "er"
                | "sie"
                | "es"
                | "wir"
                | "ihr"
                | "mir"
                | "dir"
                | "ihm"
                | "mich"
                | "dich"
                | "ihn"
                | "uns"
                | "euch"
        );
        let beg = n.an.iter().any(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS")
                || a.tag.starts_with("PRO:DEM")
        });
        if !(pron || beg) || !smooth(ctx, k.end, d.start) {
            continue;
        }
        replacement(
            ctx,
            ID_KONTEXT_0050,
            d,
            vec![gross_like(d.text, "als")],
            vec![ev("structure", "komparativ-dann")],
            900,
        );
        return;
    }
}

/// KONTEXT-0051: Paarkonjunktionen im Teilsatz.
fn paarkonjunktion(ctx: &mut Ctx, ws: &[Wd]) {
    let pos = |w: &str, from: usize, bis: usize| {
        ws.iter()
            .enumerate()
            .skip(from)
            .take(bis.saturating_sub(from))
            .find(|(_, x)| word_ok(x) && x.lower() == w)
            .map(|(i, _)| i)
    };
    // weder … oder → noch
    for (a, b, ziel, d) in [
        ("weder", "oder", "noch", 8usize),
        ("entweder", "noch", "oder", 8),
    ] {
        if let Some(i) = pos(a, 0, ws.len()) {
            if let Some(j) = pos(b, i + 1, (i + d).min(ws.len())) {
                // „noch“ in „weder … noch“ und „oder“ in „entweder … oder“ fehlen im Teilsatz; sonst ist die Paarung vollständig.
                if pos(ziel, i + 1, ws.len()).is_none() && smooth(ctx, ws[i].start, ws[j].end) {
                    replacement(
                        ctx,
                        ID_KONTEXT_0051,
                        &ws[j],
                        vec![gross_like(ws[j].text, ziel)],
                        vec![ev("first", ws[i].text), ev("structure", "paarkonjunktion")],
                        900,
                    );
                    return;
                }
            }
        }
    }
    // sowohl … und → als auch / wie auch
    if let Some(i) = pos("sowohl", 0, ws.len()) {
        if let Some(j) = pos("und", i + 1, (i + 8).min(ws.len())) {
            if pos("auch", i + 1, ws.len()).is_none()
                && pos("wie", i + 1, j).is_none()
                && pos("als", i + 1, j).is_none()
                && pos("vielmehr", i, ws.len()).is_none()
                && (i == 0 || ws[i - 1].lower() != "nicht")
                && smooth(ctx, ws[i].start, ws[j].end)
            {
                replacement(
                    ctx,
                    ID_KONTEXT_0051,
                    &ws[j],
                    vec!["als auch".to_string(), "wie auch".to_string()],
                    vec![ev("first", ws[i].text), ev("structure", "paarkonjunktion")],
                    900,
                );
            }
        }
    }
}

/// KONTEXT-0052: doppelte Steigerung („mehr besser“).
fn doppelte_steigerung(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len().saturating_sub(1) {
        let (m, k) = (&ws[i], &ws[i + 1]);
        if m.lower() != "mehr" || !word_ok(m) || !komparativ(k) || k.lower() == "mehr" {
            continue;
        }
        // „nicht mehr länger“, „immer mehr“: nur nach einem finiten Verb („Er ist mehr besser“) oder am Teilsatzanfang.
        if i > 0
            && !(ws[i - 1].any_finite()
                && !ws[i - 1].first_upper()
                && ws[i - 1].an.iter().all(|a| a.tag.starts_with("VER:")))
        {
            continue;
        }
        // Prädikativ oder adverbial: kein Nomen dahinter (attributiv: „mehr ältere Menschen“).
        if ws
            .get(i + 2)
            .is_some_and(|n| n.first_upper() && n.an.iter().any(|a| a.tag.starts_with("SUB:")))
            || !smooth(ctx, m.end, k.start)
        {
            continue;
        }
        // Nur Komparative auf -er ohne Kasusendung als eindeutige Lesart (prädikativ): „besser“, „schneller“.
        if !k.an.iter().any(|a| a.tag.starts_with("ADJ:PRD"))
            || k.an.iter().any(|a| a.tag.starts_with("SUB:"))
        {
            continue;
        }
        let repl = vec![Replacement {
            value: k.text.to_string(),
            safety: EditSafety::MultiToken,
        }];
        report_silent(
            ctx,
            ID_KONTEXT_0052,
            m.start,
            k.end,
            repl,
            vec![
                ev("word", m.text),
                ev("expected", k.text),
                ev("structure", "mehr-komparativ"),
            ],
            900,
        );
        return;
    }
}

const NEG_ERSTE: &[&str] = &["nie", "niemals", "niemand", "niemanden", "niemandem"];
const NEG_ZWEITE: &[&str] = &[
    "nichts",
    "niemand",
    "niemanden",
    "niemandem",
    "kein",
    "keine",
    "keinen",
    "keinem",
    "keiner",
    "keines",
];

/// KONTEXT-0053: doppelte Verneinung (Hinweis).
fn doppelte_verneinung(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 0..ws.len().saturating_sub(1) {
        let (a, b) = (&ws[i], &ws[i + 1]);
        if !word_ok(a)
            || !word_ok(b)
            || !NEG_ERSTE.contains(&a.lower().as_ref())
            || !NEG_ZWEITE.contains(&b.lower().as_ref())
            || !smooth(ctx, a.end, b.start)
        {
            continue;
        }
        let ziel = match b.lower().as_ref() {
            "nichts" => "etwas",
            "niemand" => "jemand",
            "niemanden" => "jemanden",
            "niemandem" => "jemandem",
            "kein" => "ein",
            "keine" => "eine",
            "keinen" => "einen",
            "keinem" => "einem",
            "keiner" => "einer",
            _ => "eines",
        };
        let z = gross_like(b.text, ziel);
        let repl = vec![Replacement {
            value: z.clone(),
            safety: EditSafety::SingleToken,
        }];
        report_hint(
            ctx,
            ID_KONTEXT_0053,
            b.start,
            b.end,
            repl,
            vec![
                ev("first", a.text),
                ev("word", b.text),
                ev("expected", &z),
                ev("structure", "doppelte-verneinung"),
            ],
        );
        return;
    }
}

/// KONTEXT-0054: „wenn“ am Teilsatzanfang mit Präteritum und einmaligem Zeitsignal („Wenn ich gestern in der Stadt war“): „als“.
fn if_as(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(w) = ws.first() else { return };
    if !word_ok(w) || w.lower() != "wenn" || ws.len() < 4 {
        return;
    }
    // Einmaliges Zeitsignal (nicht „damals“: wiederholtes Geschehen möglich) und genau ein finites Wort im Präteritum.
    let signal = ws.iter().any(|x| {
        jahreszahl(x)
            || matches!(x.lower().as_ref(), "gestern" | "vorgestern")
            || (matches!(
                x.lower().as_ref(),
                "letzte" | "letzten" | "letztes" | "letzter"
            ) && !x.first_upper())
    });
    if !signal {
        return;
    }
    let fin: Vec<&Wd> = ws.iter().filter(|x| clearly_finite(x)).collect();
    let [f] = fin.as_slice() else { return };
    if !f
        .an
        .iter()
        .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
        .all(|a| a.tag.contains(":PRT"))
    {
        return;
    }
    // „jedes Mal“, „immer“, „oft“, „manchmal“, „jeden“: wiederholtes Geschehen, dann bleibt „wenn“.
    if ws.iter().any(|x| {
        matches!(
            x.lower().as_ref(),
            "immer"
                | "oft"
                | "manchmal"
                | "jedes"
                | "jeden"
                | "jede"
                | "jedem"
                | "stets"
                | "meistens"
                | "häufig"
                | "jedesmal"
        )
    }) {
        return;
    }
    // Wiederholungssignal im folgenden Hauptsatz („…, fuhr ich jedes Mal ans Meer“).
    let after: String = ctx
        .text
        .get(ws[0].start as usize..)
        .unwrap_or("")
        .chars()
        .take(200)
        .collect::<String>()
        .to_lowercase();
    if [
        "jedes mal",
        "jedesmal",
        " immer ",
        " oft ",
        " stets ",
        " manchmal ",
        " jeden ",
        " jede ",
        " meistens ",
        " häufig ",
    ]
    .iter()
    .any(|k| after.contains(k))
    {
        return;
    }
    replacement(
        ctx,
        ID_KONTEXT_0054,
        w,
        vec![gross_like(w.text, "als")],
        vec![ev("structure", "wenn-einmalig-vergangen")],
        900,
    );
}

/// KONGRUENZ-0037: „man“ mit Verb im Plural in der Inversion („Dort sprechen man oft Deutsch“): das Verb steht unmittelbar vor „man“.
fn man_plural_invers(ctx: &mut Ctx, ws: &[Wd]) {
    for i in 1..ws.len() {
        let (v, m) = (&ws[i - 1], &ws[i]);
        if !word_ok(m)
            || m.text != "man"
            || !word_ok(v)
            || v.first_upper()
            || !super::p19a::verb_word(v)
            || !v.any_finite()
        {
            continue;
        }
        let fin = fin_list(v);
        if fin
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, "SIN"))
            || !fin
                .iter()
                .any(|a| person_is(a, b'3') && number_is(a, "PLU"))
        {
            continue;
        }
        // Vor dem Verb steht ein Adverb oder eine Präpositionalgruppe (Inversion), kein anderes Subjekt.
        if i < 2
            || ws[..i - 1].iter().any(|x| {
                clearly_finite(x)
                    || matches!(
                        x.lower().as_ref(),
                        "ich" | "du" | "er" | "wir" | "ihr" | "sie" | "es"
                    )
            })
        {
            continue;
        }
        let fin: Vec<&crate::rules::words::An> = fin
            .into_iter()
            .filter(|a| !a.lemma.contains(' ') && person_is(a, b'3'))
            .collect();
        let fix = inflect(ctx.lex, &fin, "3", "SIN", preferred_tense(&fin));
        if fix.is_empty() {
            continue;
        }
        let ziel: Vec<String> = fix.iter().map(|f| gross_like(v.text, f)).collect();
        replacement(
            ctx,
            ID_KONGRUENZ_0037,
            v,
            ziel,
            vec![
                ev("subject", "man"),
                ev("structure", "man-plural-inversion"),
            ],
            900,
        );
        return;
    }
}

/// KONTEXT-0055: „denn“ mit Verb an erster Stelle (Inversion) statt „dann“ („Erst essen wir, denn gehen wir spazieren“).
fn denn_statt_dann(ctx: &mut Ctx, ws: &[Wd]) {
    let (Some(d), Some(v), Some(p)) = (ws.first(), ws.get(1), ws.get(2)) else {
        return;
    };
    if !word_ok(d)
        || d.lower() != "denn"
        || d.first_upper()
        || !word_ok(v)
        || v.first_upper()
        || !v.any_finite()
        || !super::p19a::verb_word(v)
    {
        return;
    }
    // Literarisches „denn“ + Konjunktiv oder „… auch“ (konzessiv: „denn trieb sie auch ihr Herz“): kein Befund.
    let fins: Vec<_> =
        v.an.iter()
            .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
            .collect();
    if (!fins.is_empty() && fins.iter().all(|a| a.tag.contains(":KJ")))
        || ws.iter().any(|x| x.lower() == "auch")
    {
        return;
    }
    if !super::p19a::subj_pron(ws, 2)
        || !super::p19a::fits_pronomen(p, v)
        || !ctx
            .text
            .get(..d.start as usize)
            .is_some_and(|t| t.trim_end().ends_with(','))
    {
        return;
    }
    replacement(
        ctx,
        ID_KONTEXT_0055,
        d,
        vec![gross_like(d.text, "dann")],
        vec![ev("structure", "denn-invers")],
        900,
    );
}

/// Jahreszahl als Zeitsignal (1800 bis 2099).
fn jahreszahl(w: &Wd) -> bool {
    w.text.len() == 4
        && w.text.chars().all(|c| c.is_ascii_digit())
        && (w.text.starts_with("18") || w.text.starts_with("19") || w.text.starts_with("20"))
}

/// Prüft einen Satz mit den Regeln des Pakets 19 Teil A (Relativsatz, Pronomen, Funktionswörter).
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    _satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    if ctx.epoch == crate::rules::EPOCHE_1901 {
        return;
    }
    for teil in sicht.parts.iter() {
        if teil.rede {
            // GRAMMATIK-LUECKEN: Genus und Numerus des Relativpronomens gelten auch in Rede.
            let ws = sicht.word_range(teil);
            if ws.len() >= 2 && !with_line_break(ctx, ws) {
                relativsatz(ctx, &sicht.worte, ws, teil.start, true);
            }
            continue;
        }
        let ws = sicht.word_range(teil);
        if ws.len() < 2 || with_line_break(ctx, ws) {
            continue;
        }
        relativsatz(ctx, &sicht.worte, ws, teil.start, false);
        alles_das(ctx, &sicht.worte, ws, teil.start);
        man_plural_invers(ctx, ws);
        denn_statt_dann(ctx, ws);
        praep_es(ctx, ws);
        nominativ_objekt(ctx, ws);
        komparativ_dann(ctx, ws);
        paarkonjunktion(ctx, ws);
        doppelte_steigerung(ctx, ws);
        doppelte_verneinung(ctx, ws);
        if_as(ctx, ws);
    }
}
