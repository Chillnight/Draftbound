// W7-GrammatikEngine Paket 13 (Ziel B, Lernerkorpora), vorbehaltlich C0. Zwei Lücken aus der LT-only-Liste (P12), nachgebaut mit eigenen
// Regeln und Falllisten (G36):
// OG-DE-KASUS-0026 (RK-G2-002, RK-G1-024): Pluralnomen ohne Begleiter direkt nach einer reinen Dativpräposition, dessen Form im
//   Dativ Plural um „-n“ länger ist („mit Kinder“ → „mit Kindern“, „von Probleme“ → „von Problemen“). Nur Nomen, die in allen Lesarten
//   Plural sind und keine Dativlesart führen; Einzahlnomen („mit Hund“) und Formen mit gleichem Dativ („mit Eltern“) bleiben außen vor.
// OG-DE-KOMMA-0038 (RK-E-016, RW 2024 § 71): fehlendes Komma vor „aber“ zwischen zwei Hauptsätzen („Ich möchte, aber jetzt bin ich
//   müde“). Nur wenn links ein vollständiger Satz mit finitem Verb steht und rechts ein Hauptsatz mit eigenem Subjekt folgt
//   (Pronomen oder Adverb, dann finites Verb); „oder aber“, „und aber“ und direkte Rede sind ausgenommen.
// Verhältnis: melde_k verdrängt unsichere Befunde an derselben Stelle (kein Doppelbefund). Komplexität je Satz O(W).
use super::super::sicht::ViewCell;
use super::super::words::{Wd, TB_KON, TB_PRP};
use super::super::{ev, Ctx};
use super::verb_g3::{replacement, report_k};
use crate::contract::{Segmentation, Sentence};

const ID_KASUS_0026: &str = "OG-DE-KASUS-0026";
const ID_KOMMA_0038: &str = "OG-DE-KOMMA-0038";

/// Präpositionen mit ausschließlichem Dativ, ohne Konjunktions- oder Adverbgebrauch vor einem Nomen.
const DATIV_NUR: &[&str] = &["aus", "bei", "mit", "nach", "seit", "von", "zu", "außer"];

/// Personalpronomen im Nominativ, die einen Hauptsatz nach „aber“ eröffnen.
const SUBJEKT_PRON: &[&str] = &["ich", "du", "er", "sie", "es", "wir", "ihr", "man", "das"];
/// Adverbien, nach denen in der Verbzweitstellung sofort das finite Verb folgt („aber jetzt bin ich“).
const EINLEITER_ADV: &[&str] = &[
    "jetzt",
    "dann",
    "leider",
    "heute",
    "trotzdem",
    "nun",
    "später",
    "manchmal",
    "bald",
    "gestern",
    "morgen",
    "hier",
    "dort",
    "da",
    "also",
    "deshalb",
    "deswegen",
    "außerdem",
];

fn gross_like(input: &str, form: &str) -> String {
    if input.chars().next().is_some_and(|c| c.is_uppercase()) {
        let mut z = form.chars();
        match z.next() {
            Some(e) => e.to_uppercase().collect::<String>() + z.as_str(),
            None => String::new(),
        }
    } else {
        form.to_string()
    }
}

fn word_certain(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.an.is_empty()
}

/// OG-DE-KASUS-0026: Pluralnomen ohne Begleiter nach einer Dativpräposition.
fn plural_without_dativ(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(1) {
        let (p, n) = (&ws[k], &ws[k + 1]);
        if !word_certain(p) || !word_certain(n) || !n.first_upper() || n.komp {
            continue;
        }
        if p.tb() & TB_PRP == 0 || !DATIV_NUR.contains(&p.lower().as_ref()) {
            continue;
        }
        plural_dative_finding(ctx, p, n, ws.get(k + 2));
    }
}

/// KASUS-0026 for one noun: `p` is the dative preposition, `n` the capitalised noun without a companion directly after it (or as a later
/// conjunct of the same preposition, QG4 P5), `after` the word behind the noun. Reports the missing dative plural -n.
pub(crate) fn plural_dative_finding(ctx: &mut Ctx, p: &Wd, n: &Wd, after: Option<&Wd>) {
    // Alle Lesarten sind Nomen im Plural ohne Zusatzmerkmal; keine Dativlesart (Eltern, Männern ...).
    // Erstarrtes Dativ-e („zu Tische“, „bei Tage“, „zu Pferde“, „zu Hause“): keine Aussage, wenn eine solche Lesart zu den Wendungen gehört.
    if n.an.iter().any(|a| {
        a.tag.starts_with("SUB:DAT:SIN:")
            && ERSTARRT_DATIV_E.contains(&a.lemma.to_lowercase().as_str())
    }) {
        return;
    }
    // Ausnahme: die Dativ-Singular-Lesart auf -e („dem Freunde“, „dem Probleme“) steht nur mit Begleiter; ohne Begleiter ist sie keine Lesart.
    let pure = n.an.iter().all(|a| {
        let t: Vec<&str> = a.tag.split(':').collect();
        let dativ_e = t.len() == 4
            && t[0] == "SUB"
            && t[1] == "DAT"
            && t[2] == "SIN"
            && matches!(t[3], "MAS" | "NEU")
            && n.lower()
                .strip_suffix('e')
                .is_some_and(|s| s == a.lemma.to_lowercase());
        dativ_e
            || (t.len() == 4
                && t[0] == "SUB"
                && t[2] == "PLU"
                && t[1] != "DAT"
                && matches!(t[3], "MAS" | "FEM" | "NEU" | "NOG"))
    }) && n.an.iter().any(|a| a.tag.contains(":PLU:"));
    if !pure {
        return;
    }
    // Die folgende Wortgruppe: kein weiteres großgeschriebenes Wort (Eigenname, Genitivattribut, Zusammensetzung).
    if after.is_some_and(|f| f.first_upper()) {
        return;
    }
    // Dativ Plural aus der Synthese: genau eine Form, und sie ist die Eingabe plus „n“.
    let mut forms: Vec<String> = Vec::new();
    for a in &n.an {
        if a.tag.contains(":SIN:") {
            continue;
        }
        let genus = a.tag.rsplit(':').next().unwrap_or("");
        for f in ctx
            .lex
            .synthesize(&a.lemma, &format!("SUB:DAT:PLU:{genus}"))
        {
            let f = f.to_lowercase();
            if !forms.contains(&f) {
                forms.push(f);
            }
        }
    }
    let target = format!("{}n", n.lower());
    if forms.len() != 1 || forms[0] != target {
        return;
    }
    let neu = gross_like(n.text, &target);
    report_k(
        ctx,
        ID_KASUS_0026,
        n.start,
        n.end,
        replacement(neu.clone()),
        vec![
            ev("conjunction", p.text),
            ev("anchor", n.text),
            ev("expected", &neu),
            ev("structure", "plural-dativ-ohne-begleiter"),
        ],
        900,
    );
}

/// Lücke zwischen zwei Wörtern enthält nur Leerraum.
fn only_whitespace(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|g| !g.is_empty() && g.chars().all(char::is_whitespace))
}

/// OG-DE-KOMMA-0038: fehlendes Komma vor „aber“ zwischen zwei Hauptsätzen.
fn komma_before_but(ctx: &mut Ctx, text: &str, ws: &[Wd], rede: &[bool]) {
    for i in 2..ws.len() {
        let w = &ws[i];
        if w.lower().as_ref() != "aber" || rede[i] || rede[i - 1] {
            continue;
        }
        if !only_whitespace(text, &ws[i - 1], w) {
            continue;
        }
        // Linke Seite: vollständiger Satz mit finitem Verb, ohne Satzzeichen dazwischen, höchstens 14 Wörter.
        let mut lo = i - 1;
        while lo > 0 && i - lo < 14 && only_whitespace(text, &ws[lo - 1], &ws[lo]) && !rede[lo - 1]
        {
            lo -= 1;
        }
        let left = &ws[lo..i];
        if left.len() < 2
            || !left.iter().any(|x| x.any_finite())
            || left.iter().any(|x| !word_certain(x) && !x.declared)
        {
            continue;
        }
        // Das Wort vor „aber“ ist keine Konjunktion, Präposition oder Artikel („und aber“, „oder aber“, „nicht nur … aber“).
        let front = &ws[i - 1];
        if front.tb() & (TB_KON | TB_PRP) != 0 && !front.any_finite()
            || front.an.iter().any(|a| a.tag.starts_with("ART"))
        {
            continue;
        }
        // Rechte Seite: eigener Hauptsatz (Pronomen + finites Verb, oder Adverb + finites Verb), ohne Satzzeichen dazwischen.
        let r1 = ws.get(i + 1);
        let r2 = ws.get(i + 2);
        let hauptsatz = match (r1, r2) {
            (Some(a), Some(b)) if only_whitespace(text, w, a) && only_whitespace(text, a, b) => {
                let pron = SUBJEKT_PRON.contains(&a.lower().as_ref())
                    && a.an
                        .iter()
                        .any(|x| x.tag.starts_with("PRO:PER:NOM") || x.tag.starts_with("PRO:DEM"))
                    && b.any_finite()
                    && !b.first_upper();
                let adv = EINLEITER_ADV.contains(&a.lower().as_ref())
                    && b.any_finite()
                    && !b.first_upper();
                pron || adv
            }
            _ => false,
        };
        if !hauptsatz {
            continue;
        }
        let ziel = format!("{},", front.text);
        report_k(
            ctx,
            ID_KOMMA_0038,
            front.start,
            front.end,
            replacement(ziel.clone()),
            vec![
                ev("anchor", front.text),
                ev("conjunction", w.text),
                ev("expected", &ziel),
            ],
            900,
        );
    }
}

/// Prüft einen Satz mit den Regeln des Pakets 13.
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
    let text = ctx.text;
    let mut rede = vec![false; sicht.worte.len()];
    for part in sicht.parts.iter() {
        for r in rede.iter_mut().take(part.end).skip(part.start) {
            *r = part.rede;
        }
        if !part.rede {
            plural_without_dativ(ctx, sicht.word_range(part));
        }
    }
    komma_before_but(ctx, text, &sicht.worte, &rede);
    briefformeln(ctx, text, &sicht.worte, &rede);
    infinitivgruppe_komma(ctx, text, &sicht.worte, &rede);
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KONGRUENZ-0028 (RK-G1-002, RK-G1-024): feste Briefformeln der Lernertexte. „Mit freundliche(n) Grüße(n)“ verlangt den Dativ
// („Mit freundlichen Grüßen“, singular „Mit freundlichem Gruß“); „Sehr geehrt/geehrter Damen und Herren“ verlangt „geehrte“.
// Nur die Wortfolgen der Formel, nur die Adjektivstämme der Grußformel; Leerraum zwischen den Wörtern ohne Zeilenwechsel.

const ID_KONGRUENZ_0028: &str = "OG-DE-KONGRUENZ-0028";
/// Adjektivstämme der Grußformel.
const GRUSS_STAEMME: &[&str] = &[
    "freundlich",
    "herzlich",
    "lieb",
    "best",
    "viel",
    "kollegial",
    "schön",
    "nett",
    "sonnig",
];
const GRUSS_ENDUNGEN: &[&str] = &["", "e", "en", "er", "es", "em"];

fn equal_line(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|g| !g.is_empty() && g.chars().all(|c| c == ' ' || c == '\u{a0}'))
}

fn briefformeln(ctx: &mut Ctx, text: &str, ws: &[Wd], rede: &[bool]) {
    for i in 0..ws.len() {
        let w = &ws[i];
        if rede[i] || w.declared || w.truncated {
            continue;
        }
        let kl = w.lower();
        // Formel A: mit + Adjektiv + Gruß/Grüße/Grüßen
        if kl.as_ref() == "mit"
            && i + 2 < ws.len()
            && equal_line(text, w, &ws[i + 1])
            && equal_line(text, &ws[i + 1], &ws[i + 2])
            && !rede[i + 2]
        {
            let (adj, n) = (&ws[i + 1], &ws[i + 2]);
            let al = adj.lower().to_string();
            let nl = n.lower().to_string();
            let stem = GRUSS_STAEMME
                .iter()
                .find(|s| GRUSS_ENDUNGEN.iter().any(|e| al == format!("{s}{e}")));
            let plural = matches!(nl.as_str(), "grüße" | "grüßen" | "grüsse" | "grüssen");
            let singular = matches!(nl.as_str(), "gruß" | "gruss");
            if let (Some(stamm), true) = (stem, plural || singular) {
                let ss = nl.contains("ss");
                let (adj_target, n_target) = if plural {
                    (format!("{stamm}en"), if ss { "grüssen" } else { "grüßen" })
                } else {
                    (format!("{stamm}em"), if ss { "gruss" } else { "gruß" })
                };
                let gross = |eingabe: &str, form: &str| gross_like(eingabe, form);
                let ziel = format!(
                    "{} {}",
                    gross(adj.text, &adj_target),
                    gross(n.text, n_target)
                );
                // Nur melden, wenn die Formel von der Zielform abweicht (Groß-/Kleinschreibung des Adjektivs ist ORTHO).
                if al != adj_target || nl != n_target {
                    report_k(
                        ctx,
                        ID_KONGRUENZ_0028,
                        adj.start,
                        n.end,
                        replacement(ziel.clone()),
                        vec![
                            ev("anchor", &format!("{} {}", adj.text, n.text)),
                            ev("expected", &ziel),
                            ev("structure", "grussformel"),
                        ],
                        900,
                    );
                }
            }
        }
        // Mit Begleiter davor („Meine sehr geehrten Damen und Herren“) gilt die Anredeform mit Vokativ, nicht die Briefformel.
        let begleiter_before = i > 0
            && (ws[i - 1]
                .an
                .iter()
                .any(|a| a.tag.starts_with("ART") || a.tag.starts_with("PRO:POS"))
                || matches!(
                    ws[i - 1].lower().as_ref(),
                    "meine"
                        | "unsere"
                        | "ihre"
                        | "die"
                        | "liebe"
                        | "werte"
                        | "verehrte"
                        | "geschätzte"
                        | "euere"
                        | "eure"
                ));
        // Formel B: sehr + geehrt* + Damen und Herren / Frau / Herr
        if kl.as_ref() == "sehr"
            && !begleiter_before
            && i + 2 < ws.len()
            && equal_line(text, w, &ws[i + 1])
            && equal_line(text, &ws[i + 1], &ws[i + 2])
            && !rede[i + 2]
        {
            let (g, after) = (&ws[i + 1], &ws[i + 2]);
            let gl = g.lower().to_string();
            let after_l = after.lower().to_string();
            if matches!(
                gl.as_str(),
                "geehrt" | "geehrter" | "geehrtes" | "geehrten" | "geehrtem" | "geehrte"
            ) {
                let ziel = match after_l.as_str() {
                    "damen"
                        if ws.get(i + 3).is_some_and(|u| u.lower().as_ref() == "und")
                            && ws
                                .get(i + 4)
                                .is_some_and(|h| h.lower().as_ref() == "herren") =>
                    {
                        Some("geehrte")
                    }
                    "frau" => Some("geehrte"),
                    "herr" => Some("geehrter"),
                    _ => None,
                };
                if let Some(ziel) = ziel {
                    if gl != ziel {
                        let neu = gross_like(g.text, ziel);
                        report_k(
                            ctx,
                            ID_KONGRUENZ_0028,
                            g.start,
                            g.end,
                            replacement(neu.clone()),
                            vec![
                                ev("anchor", g.text),
                                ev("expected", &neu),
                                ev("structure", "anrede"),
                            ],
                            900,
                        );
                    }
                }
            }
        }
    }
}

/// Maskulina und Neutra mit erstarrtem Dativ-e in festen Wendungen („zu Tische“, „zu Tode“, „bei Tage“, „zu Pferde“, „zu Wege“, „zu Berge“,
/// „zu Werke“, „zu Gebote“, „zu Mittage“, „zu Hause“, „zu Lande“, „zu Grunde“, „zu Munde“, „zu Stande“, „zu Rande“, „zu Hofe“).
const ERSTARRT_DATIV_E: &[&str] = &[
    "tisch", "tod", "tag", "pferd", "weg", "berg", "werk", "gebot", "mittag", "abend", "haus",
    "land", "grund", "mund", "stand", "leib", "rand", "hof", "ort", "fall", "morgen", "ende",
    "sinn", "wort", "fuß", "schutz", "nutz", "bett", "feld", "leben", "recht", "schloss",
    "schluss", "schiff", "stuhl", "sitz", "wasser", "glück",
];

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0039 (RK-E-020, RW 2024 § 73 E1): Der Satz beginnt mit einer Infinitivgruppe mit „um“, „ohne“, „anstatt“ oder
// „statt“ + „zu“-Infinitiv, und direkt hinter dem Infinitiv folgt das finite Verb des Hauptsatzes ohne Komma („Um mein Studium
// abzuschließen muss ich …“). Nur am Satzanfang, nur bei eindeutig finitem Verb nach dem Infinitiv, ohne Komma oder anderes
// Zeichen dazwischen, nicht in direkter Rede.

const ID_KOMMA_0039: &str = "OG-DE-KOMMA-0039";

/// Einwort-Infinitiv mit „zu“ („abzuschließen“, „anzufangen“, „kennenzulernen“).
fn zu_infinitiv_einwort(w: &Wd) -> bool {
    let k = w.lower();
    if w.first_upper() || !k.ends_with('n') || k.chars().count() < 8 {
        return false;
    }
    // Präfix + „zu“ + Verbstamm: „zu“ steht nicht am Wortanfang und nicht am Wortende.
    k.match_indices("zu")
        .any(|(i, _)| i >= 2 && k.len() - i >= 6 && !k.starts_with("zu"))
        && !w.any_finite()
}

fn infinitivgruppe_komma(ctx: &mut Ctx, text: &str, ws: &[Wd], rede: &[bool]) {
    let Some(erst) = ws.first() else { return };
    // Paket 17R: auch „außer … zu“ (RW 2024 § 73 E1: erweiterter Infinitiv mit außer, anstatt, statt, ohne, um, als: Komma verpflichtend).
    if !matches!(
        erst.lower().as_ref(),
        "um" | "ohne" | "anstatt" | "statt" | "außer"
    ) || rede.iter().any(|&r| r)
    {
        return;
    }
    // Der Satz muss mit dem ersten Wort beginnen (kein Wort davor im Satz): ws ist die Sicht des Satzes.
    for j in 1..ws.len().min(13) {
        let w = &ws[j];
        // Kein Satzzeichen zwischen den Wörtern der Gruppe.
        if !nur_leerraum_beliebig(text, &ws[j - 1], w) {
            return;
        }
        if !w.an.is_empty()
            && w.an
                .iter()
                .all(|a| crate::rules::tags::finite(&a.tag).is_some())
        {
            return;
        }
        let inf = if w.lower().as_ref() == "zu"
            && ws.get(j + 1).is_some_and(|v| {
                !v.first_upper() && v.an.iter().any(|a| a.tag.starts_with("VER:INF"))
            }) {
            Some(j + 1)
        } else if zu_infinitiv_einwort(w) {
            Some(j)
        } else {
            None
        };
        let Some(i) = inf else { continue };
        let (Some(vorn), Some(nach)) = (ws.get(i), ws.get(i + 1)) else {
            return;
        };
        if !nur_leerraum_beliebig(text, vorn, nach) || nach.first_upper() {
            return;
        }
        // Das Verb nach dem Infinitiv ist eindeutig finit (kein Infinitiv/Partizip daneben) und kein Hilfswort der Gruppe.
        let fin_unambiguous = nach.any_finite()
            && nach
                .an
                .iter()
                .all(|a| !a.tag.starts_with("VER:INF") && !a.tag.starts_with("VER:PA"));
        if !fin_unambiguous || !word_certain(vorn) && !zu_infinitiv_einwort(vorn) {
            return;
        }
        let ziel = format!("{},", vorn.text);
        report_k(
            ctx,
            ID_KOMMA_0039,
            vorn.start,
            vorn.end,
            replacement(ziel.clone()),
            vec![
                ev("anchor", vorn.text),
                ev("conjunction", erst.text),
                ev("expected", &ziel),
            ],
            900,
        );
        return;
    }
}

/// Lücke zwischen zwei Wörtern enthält nur Leerraum (auch Zeilenwechsel).
fn nur_leerraum_beliebig(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|g| !g.is_empty() && g.chars().all(char::is_whitespace))
}
