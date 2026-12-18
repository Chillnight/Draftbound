// W7-GrammatikEngine P7a (Paket 7a, Leitfaden PAKET7-LEITFADEN §Paket 7a, Lücken aus der Messung LT-E3), vorbehaltlich C0.
// OG-DE-KASUS-0025 (RK-G2-006, K54): Personalpronomen im Nominativ nach einer Präposition mit festem Kasus („für er“ → „für ihn“).
//   Nur Präpositionen mit einer Kasuslesart (Akkusativ- oder Dativpräposition) und nur Pronomen mit ausschließlich
//   Nominativlesart (er, ich, du, wir); keine Konjunktionslesart (seit, bis, während sind ausgenommen).
// OG-DE-KONGRUENZ-0026 (RK-G6-001, K61): Relativpronomen, dessen Genus oder Numerus nicht zum Bezugsnomen passt („das Haus, der
//   …“ → „das“). Bezugsnomen direkt vor dem Komma mit eindeutigem Genus und Numerus, Relativsatz mit Verbletzt; natürliches
//   Geschlecht (Mädchen, Fräulein, Weib) ausgenommen. Mehrere Ersatzformen (Kasus der Relativform offen): Vorschläge.
// OG-DE-KONGRUENZ-0027 (RK-G7-007, K70): prädikativer Komparativ mit -e nach der Kopula („ist leichtere“ → „ist leichter“), ohne
//   folgendes Nomen; die Form ohne -e muss als prädikativer Komparativ im Lexikon stehen.
// OG-DE-VERB-0025 (RK-G3-020, K57): schwache Partizip-II-Form eines starken Verbs nach haben, sein oder werden („hat gesingt“ →
//   „gesungen“); nur Stämme aus der Stammliste STARKE_VERBEN, nur unbekannte Formen (gewinkt bleibt korrekt).
// Rede (DIREKTE-REDE §2, Modus PA): K57, K61 and K70 also check direct speech; findings there carry confidence 800 (likely).
// K54 (OG-DE-KASUS-0025) stays silent in speech: the case after a preposition has colloquial variants there.
// Verhältnis: melde_k verdrängt unsichere Befunde an derselben Stelle und lässt Fehler stehen (kein Doppelbefund).
// Komplexität je Teilsatz O(W * Lesarten); der Relativsatz (K61) je Relativpronomen O(Länge des Satzes).
use super::super::sicht::ViewCell;
use super::super::words::{An, Wd};
use super::super::{ev, rule_index, Ctx, Finding, NO_INSERTION};
use super::verb_g3::{replacement, report_k, synth, unknown};
use super::verb_g3_daten::STARKE_VERBEN;
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, Sentence};
use crate::rules::tags::finite;

const RK_KASUS_0025: &str = "OG-DE-KASUS-0025";
const RK_KONGRUENZ_0026: &str = "OG-DE-KONGRUENZ-0026";
const RK_KONGRUENZ_0027: &str = "OG-DE-KONGRUENZ-0027";
const RK_VERB_0025: &str = "OG-DE-VERB-0025";

/// Konfidenz: sicher (900) im Erzähltext, wahrscheinlich (800) in der direkten Rede (G34).
fn confidence(rede: bool) -> u16 {
    if rede {
        800
    } else {
        900
    }
}

/// Präpositionen mit festem Akkusativ ohne Konjunktionslesart vor einem Personalpronomen (K54).
const AKKUSATIV_PRAEP: &[&str] = &["durch", "für", "gegen", "ohne", "um", "wider"];
/// Präpositionen mit festem Dativ ohne Konjunktionslesart (K54). „seit“, „bis“, „während“ sind ausgenommen.
const DATIV_PRAEP: &[&str] = &[
    "außer",
    "bei",
    "entgegen",
    "gegenüber",
    "gemäß",
    "mit",
    "mitsamt",
    "nach",
    "nebst",
    "samt",
    "von",
    "zu",
    "zufolge",
];
/// Wörter, die nach dem Pronomen eine gleichrangige Gruppe oder einen Vergleich anzeigen (K54 nicht melden).
const KOORDINATION: &[&str] = &["und", "oder", "sowie", "sondern", "als", "wie", "bzw"];

/// Kopulaformen für den prädikativen Komparativ (K70).
const KOPULA: &[&str] = &[
    "ist", "sind", "war", "waren", "bin", "bist", "wird", "werden", "wurde", "wurden", "bleibt",
    "bleiben", "blieb", "blieben", "scheint", "scheinen", "schien", "schienen", "wirkt", "wirken",
    "wirkte", "wirkten", "sei", "seien", "wäre", "wären",
];

/// Nomen mit natürlichem Geschlecht: ihr Relativpronomen richtet sich nach dem Sexus (K61 nicht melden).
const NATUERLICHES_GESCHLECHT: &[&str] = &["mädchen", "fräulein", "weib"];
/// Satzteilgrenzen zwischen zwei Wörtern (K61: Ende des Relativsatzes).
const GRENZEN: &[char] = &[',', ';', ':', '.', '!', '?', '–', '—'];

/// Die Nominativform eines Personalpronomens in die Akkusativ- oder Dativform (K54). Nur er, ich, du, wir.
fn oblique(nom: &str, akkusativ: bool) -> Option<&'static str> {
    Some(match (nom, akkusativ) {
        ("er", true) => "ihn",
        ("er", false) => "ihm",
        ("ich", true) => "mich",
        ("ich", false) => "mir",
        ("du", true) => "dich",
        ("du", false) => "dir",
        ("wir", _) => "uns",
        _ => return None,
    })
}

/// Das Wort hat nur Nominativlesarten eines Personalpronomens (K54).
fn only_nominativ(w: &Wd) -> bool {
    let personal: Vec<&An> =
        w.an.iter()
            .filter(|a| a.tag.starts_with("PRO:PER:"))
            .collect();
    !personal.is_empty() && personal.iter().all(|a| a.tag.starts_with("PRO:PER:NOM:"))
}

/// OG-DE-KASUS-0025: Personalpronomen im Nominativ direkt nach einer Präposition mit festem Kasus. Only called for clauses
/// outside direct speech.
fn pronomen_after_praeposition(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(1) {
        let (praep, w) = (&ws[k], &ws[k + 1]);
        if praep.declared || w.declared || w.elided || w.truncated {
            continue;
        }
        let kleinpraep = praep.lower();
        let akkusativ = if AKKUSATIV_PRAEP.contains(&kleinpraep.as_ref()) {
            true
        } else if DATIV_PRAEP.contains(&kleinpraep.as_ref()) {
            false
        } else {
            continue;
        };
        if !praep.an.iter().any(|a| a.tag.starts_with("PRP")) {
            continue;
        }
        let nom = w.lower();
        if !only_nominativ(w) {
            continue;
        }
        let Some(target) = oblique(nom.as_ref(), akkusativ) else {
            continue;
        };
        if ws
            .get(k + 2)
            .is_some_and(|f| KOORDINATION.contains(&f.lower().as_ref()))
        {
            continue;
        }
        report_k(
            ctx,
            RK_KASUS_0025,
            w.start,
            w.end,
            replacement(target.to_string()),
            vec![ev("anchor", w.text), ev("expected", target)],
            confidence(false),
        );
    }
}

/// OG-DE-VERB-0025 (K57): schwache Form „ge…t“ eines starken Verbs (Infinitivstamm + t), unbekannte Wortform.
fn partizip_stark(ctx: &mut Ctx, ws: &[Wd], rede: bool) {
    #[expect(
        clippy::needless_range_loop,
        reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
    )]
    for k in 1..ws.len() {
        let w = &ws[k];
        if !unknown(w) || w.first_upper() {
            continue;
        }
        let low = w.lower();
        let Some(stem) = low.strip_prefix("ge").and_then(|s| s.strip_suffix('t')) else {
            continue;
        };
        if stem.chars().count() < 3 {
            continue;
        }
        for (lemma, _, _) in STARKE_VERBEN {
            let Some(grund) = lemma.strip_suffix("en") else {
                continue;
            };
            if grund != stem {
                continue;
            }
            let Some(pii) = synth(ctx.lex, lemma, "VER:PA2:NON") else {
                break;
            };
            if pii == w.text {
                break;
            }
            report_k(
                ctx,
                RK_VERB_0025,
                w.start,
                w.end,
                replacement(pii.clone()),
                vec![ev("verb", w.text), ev("lemma", lemma), ev("expected", &pii)],
                confidence(rede),
            );
            break;
        }
    }
}

/// OG-DE-KONGRUENZ-0027 (K70): prädikativer Komparativ mit -e nach einer Kopula (ohne folgendes Nomen).
fn praedikativ_komparativ(ctx: &mut Ctx, text: &str, ws: &[Wd], rede: bool) {
    for k in 0..ws.len().saturating_sub(1) {
        let (kopula, w) = (&ws[k], &ws[k + 1]);
        if !KOPULA.contains(&kopula.lower().as_ref()) || w.declared || w.truncated {
            continue;
        }
        if !w.text.ends_with('e') || w.text.chars().next().is_none_or(char::is_uppercase) {
            continue;
        }
        let form = &w.text[..w.text.len() - 1];
        if !form.ends_with("er") || form.chars().count() < 4 {
            continue;
        }
        if !w.an.iter().any(|a| a.tag.contains(":KOM:")) {
            continue;
        }
        // Nach dem Komparativ folgt kein Nomen oder adjektivisches Attribut (attributive Gruppe ist kein Prädikat).
        // Eine Aufzählung nach Komma („ist leichtere, weicher“) ist prädikativ; ohne Komma folgt ein attributives Nomen oder Adjektiv.
        if let Some(sequence) = ws.get(k + 2) {
            let without_komma = text
                .get(w.end as usize..sequence.start as usize)
                .is_some_and(|g| g.trim().is_empty());
            if without_komma
                && sequence
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("ADJ:"))
            {
                continue;
            }
        }
        // Die Form ohne -e muss als prädikativer Komparativ im Lexikon stehen (leichter: ADJ:PRD:KOM).
        let prae = ctx.lex.analyze(form, false, ctx.region);
        if !prae
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("ADJ:PRD:KOM"))
        {
            continue;
        }
        report_k(
            ctx,
            RK_KONGRUENZ_0027,
            w.start,
            w.end,
            replacement(form.to_string()),
            vec![ev("anchor", w.text), ev("expected", form)],
            confidence(rede),
        );
    }
}

/// Genus und Numerus eines Nomens, wenn alle Lesarten Nomen sind und dasselbe Genus und dieselbe Zahl haben (K61).
fn nomen_genus_numerus(n: &Wd) -> Option<(&'static str, &'static str)> {
    let mut genus: Option<&'static str> = None;
    let mut numerus: Option<&'static str> = None;
    for a in n.an.iter() {
        let parts: Vec<&str> = a.tag.split(':').collect();
        if parts.len() < 4 || parts[0] != "SUB" {
            return None;
        }
        let g: &'static str = match parts[3] {
            "MAS" => "MAS",
            "FEM" => "FEM",
            "NEU" => "NEU",
            _ => return None,
        };
        let z: &'static str = match parts[2] {
            "SIN" => "SIN",
            "PLU" => "PLU",
            _ => return None,
        };
        if genus.is_some_and(|x| x != g) || numerus.is_some_and(|x| x != z) {
            return None;
        }
        genus = Some(g);
        numerus = Some(z);
    }
    Some((genus?, numerus?))
}

/// Relativform für Kasus, Genus und Numerus des Bezugsnomens (K61). Plural: die, denen, deren.
fn relativform(kasus: &str, genus: &str, numerus: &str) -> &'static str {
    if numerus == "PLU" {
        return match kasus {
            "DAT" => "denen",
            "GEN" => "deren",
            _ => "die",
        };
    }
    match (kasus, genus) {
        ("NOM", "MAS") => "der",
        ("AKK", "MAS") => "den",
        ("DAT", "MAS") | ("DAT", "NEU") => "dem",
        ("GEN", "MAS") | ("GEN", "NEU") => "dessen",
        ("NOM", "FEM") | ("AKK", "FEM") => "die",
        ("DAT", "FEM") => "der",
        ("GEN", "FEM") => "deren",
        ("NOM", "NEU") | ("AKK", "NEU") => "das",
        _ => "der",
    }
}

/// Passt die Relativform zu Genus und Numerus? Sonst die Ersatzformen (je Kasus der Relativform); None bei Passung.
fn relativ_replacement(form: &str, genus: &str, numerus: &str) -> Option<Vec<&'static str>> {
    // Fälle, die die Relativform tragen kann: (Kasus, Genus oder None für jedes Genus, Numerus).
    let cases: &[(&str, Option<&str>, &str)] = match form {
        "der" => &[
            ("NOM", Some("MAS"), "SIN"),
            ("DAT", Some("FEM"), "SIN"),
            ("GEN", Some("FEM"), "SIN"),
        ],
        "die" => &[
            ("NOM", Some("FEM"), "SIN"),
            ("AKK", Some("FEM"), "SIN"),
            ("NOM", None, "PLU"),
            ("AKK", None, "PLU"),
        ],
        "das" => &[("NOM", Some("NEU"), "SIN"), ("AKK", Some("NEU"), "SIN")],
        "den" => &[("AKK", Some("MAS"), "SIN")],
        "dem" => &[("DAT", Some("MAS"), "SIN"), ("DAT", Some("NEU"), "SIN")],
        "dessen" => &[("GEN", Some("MAS"), "SIN"), ("GEN", Some("NEU"), "SIN")],
        "deren" => &[("GEN", Some("FEM"), "SIN"), ("GEN", None, "PLU")],
        "denen" => &[("DAT", None, "PLU")],
        _ => return None,
    };
    if cases
        .iter()
        .any(|(_, g, z)| *z == numerus && g.is_none_or(|x| x == genus))
    {
        return None;
    }
    let mut out: Vec<&'static str> = Vec::new();
    for (kasus, _, _) in cases.iter() {
        let f = relativform(kasus, genus, numerus);
        if !out.contains(&f) {
            out.push(f);
        }
    }
    Some(out)
}

/// Bezugsnomen für K61: am Satzanfang oder direkt hinter einem Begleiter (ggf. mit einem Adjektiv dazwischen), der nicht im
/// Genitiv steht. Nomen in einer Präpositionalgruppe oder in einem Genitivattribut sind kein sicherer Bezug („aus altem Holz,
/// die“, „Medaillon ihrer Mutter, das“): dort lieferte die Regel in der Messung nur Fehlalarme.
fn reference_ok(text: &str, ws: &[Wd], n: usize) -> bool {
    let begleiter = |w: &Wd| {
        w.an.iter().any(|a| {
            (a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS")
                || a.tag.starts_with("PRO:DEM")
                || a.tag.starts_with("PRO:IND"))
                && !a.tag.contains(":GEN")
        })
    };
    // Strenger Bezug (Messung dev-Romane: 27 Fehlalarme bei freierer Fassung): der Begleiter steht am Satzanfang oder hinter
    // einer Konjunktion bzw. einem Satzzeichen; davor kein Wort (keine Präposition, kein Nomen, kein Komma).
    let anfang = |d: usize| -> bool {
        if d == 0 {
            return true;
        }
        let before = &ws[d - 1];
        let between = text
            .get(before.end as usize..ws[d].start as usize)
            .unwrap_or("");
        between.contains(['.', '!', '?', ':', ';'])
            || matches!(
                before.lower().as_ref(),
                "und" | "oder" | "aber" | "denn" | "sondern" | "doch"
            )
    };
    if n == 0 {
        return true;
    }
    if begleiter(&ws[n - 1]) {
        return anfang(n - 1);
    }
    let adjektiv =
        !ws[n - 1].an.is_empty() && ws[n - 1].an.iter().all(|a| a.tag.starts_with("ADJ:"));
    adjektiv && n >= 2 && begleiter(&ws[n - 2]) && anfang(n - 2)
}

/// Zeichen zwischen zwei Wörtern des Satzes (Originaltext, ohne Leerraum).
fn trennzeichen(text: &str, a: &Wd, b: &Wd) -> String {
    text.get(a.end as usize..b.start as usize)
        .unwrap_or("")
        .trim()
        .to_string()
}

/// OG-DE-KONGRUENZ-0026 (K61): Relativpronomen mit Genus oder Numerus, die nicht zum Bezugsnomen passen (satzweit).
fn relativpronomen_genus(
    ctx: &mut Ctx,
    text: &str,
    worte: &[Wd],
    _parts: &[crate::rules::sicht::PartView],
) {
    for k in 1..worte.len() {
        let r = &worte[k];
        let form = r.text;
        if !matches!(
            form,
            "der" | "die" | "das" | "den" | "dem" | "dessen" | "deren" | "denen"
        ) || r.declared
            || r.elided
        {
            continue;
        }
        let n = &worte[k - 1];
        if trennzeichen(text, n, r) != "," || n.declared {
            continue;
        }
        if NATUERLICHES_GESCHLECHT.contains(&n.lower().as_ref()) {
            continue;
        }
        if !reference_ok(text, worte, k - 1) {
            continue;
        }
        let Some((genus, numerus)) = nomen_genus_numerus(n) else {
            continue;
        };
        // Ein Begleiter („der Stolz“) statt Relativpronomen: das folgende Wort ist ein Nomen oder Adjektiv.
        if let Some(folge) = worte.get(k + 1) {
            if !folge.an.is_empty()
                && folge
                    .an
                    .iter()
                    .all(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("ADJ:"))
            {
                continue;
            }
        }
        // Verbletzt: der Relativsatz reicht bis zum nächsten Satzteilzeichen und endet auf ein Verb, darin eine finite Form.
        let mut j = k + 1;
        while j < worte.len()
            && (j == k + 1
                || !GRENZEN
                    .iter()
                    .any(|c| trennzeichen(text, &worte[j - 1], &worte[j]).contains(*c)))
        {
            j += 1;
        }
        if j < k + 2 {
            continue;
        }
        // Verbletzt im engen Sinn: der Relativsatz endet auf eine finite Form oder auf einen Infinitiv bzw. Partizip direkt
        // hinter einer finiten Form (Verbklammer). Hauptsätze mit Modalverb an zweiter Stelle („das muß Ihnen … geben“) fallen heraus.
        let last = &worte[j - 1];
        let finit = |x: &Wd| x.an.iter().any(|a| finite(&a.tag).is_some());
        let klammer = j >= 2 && finit(&worte[j - 2]);
        if !last.an.iter().any(|a| a.tag.starts_with("VER:"))
            || !(finit(last) || klammer)
            || !worte[k + 1..j].iter().any(finit)
        {
            continue;
        }
        // Nachrunde (Opus): ein demonstratives „die/das/der“ vor einem finiten Verb (V2, Hauptsatz) ist kein Relativpronomen.
        // Ein Relativsatz mit dem Pronomen als Subjekt endet dagegen auf die finite Form und bleibt erhalten.
        if worte.get(k + 1).is_some_and(&finit) && !finit(last) {
            continue;
        }
        let Some(ziele) = relativ_replacement(form, genus, numerus) else {
            continue;
        };

        let unambiguous = ziele.len() == 1;
        let repl: Vec<Replacement> = ziele
            .iter()
            .take(4)
            .map(|z| Replacement {
                value: (*z).to_string(),
                safety: if unambiguous {
                    EditSafety::SingleToken
                } else {
                    EditSafety::SuggestOnly
                },
            })
            .collect();
        // Nachrunde (Opus): Art H (Hinweis), Konfidenz 850; kein Fehlerbefund.
        if let Some(regel) = rule_index(RK_KONGRUENZ_0026) {
            ctx.push_with_kind(
                Finding {
                    rule: regel,
                    start: r.start,
                    end: r.end,
                    insertion: NO_INSERTION,
                    related: Vec::new(),
                    repl,
                    konfidenz: 850,
                    evidence: vec![
                        ev("anchor", r.text),
                        ev("expected", ziele[0]),
                        ev("noun", n.text),
                    ],
                },
                Kind::Hint,
            );
        }
    }
}

/// Prüft einen Satz mit den Regeln P7a (K54, K57, K61, K70). Teilsätze mit direkter Rede werden mitgeprüft (Modus PA).
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    _satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let text = ctx.text;
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    for part in sicht.parts.iter() {
        let ws = sicht.word_range(part);
        if ws.is_empty() {
            continue;
        }
        if !part.rede {
            pronomen_after_praeposition(ctx, ws);
        }
        partizip_stark(ctx, ws, part.rede);
        praedikativ_komparativ(ctx, text, ws, part.rede);
    }
    relativpronomen_genus(ctx, text, &sicht.worte, &sicht.parts);
}
