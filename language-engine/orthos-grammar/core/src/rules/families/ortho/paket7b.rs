// W7-GrammatikEngine Paket 7b (Leitfaden PAKET7-LEITFADEN, Abschnitt „Paket 7b“; Katalog RK-B-009 und RK-B-001), vorbehaltlich C0.
// Regeln:
//   OG-DE-ORTHO-0051: „-weise“ nach einem Adjektiv oder Substantiv getrennt geschrieben („möglicher weise“ wird „möglicherweise“).
//                     Befund nur, wenn die zusammengeschriebene Form im Lexikon als Adverb belegt ist. Kein Befund, wenn ein
//                     Artikel oder eine Präposition vor dem Wort steht (dann ist „Weise“ das Substantiv, z. B. „in möglicher Weise“).
//   OG-DE-ORTHO-0052: Lexikonkompositum getrennt geschrieben („Nebel Schleier“ wird „Nebelschleier“). Beide Teile sind Substantive
//                     ohne Eigennamenlesart, die Schreibung wird nur gemeldet, wenn die zusammengeschriebene Form im Lexikon als
//                     Substantiv mit einem Genus des Kopfes belegt ist. Nicht verschärft: zulässige Komposita, die der Speller meldet
//                     (Fable-Befund, auswertung-fable.md §5), bleiben beim Speller; diese Regel verlangt die Lexikonbelegung.
// Befund: Fehler (Art E, Konfidenz 900) wie die übrigen Befunde der Familie. Lesen: Satzsicht (Wörter mit Lexikonanalysen) und
// Lexicon::analyze. Keine eigene Tokenisierung. Direkte Rede wird geprüft (Modus P, DIREKTE-REDE-LEITFADEN §2).
use super::{befund, klein, likely_3a, Fund, Sicht};
use crate::contract::{EditSafety, Lexicon, Region};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index};

const REGEL_0051: &str = "OG-DE-ORTHO-0051";
const REGEL_0052: &str = "OG-DE-ORTHO-0052";

/// Paket 17R: Zahlwörter ab zwei (Kleinschreibung), die vor einem Nomenpaar eine Zahlzusammensetzung oder Maßangabe einleiten.
const ZAHLWOERTER_AB_ZWEI: [&str; 19] = [
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf",
    "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "hundert", "tausend", "mehrere",
];

/// Die beiden Wörter stehen mit genau einem Leerzeichen getrennt im Text (keine Zwischenzeichen, kein Umbruch).
fn trennt_leer(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize) == Some(" ")
}

/// Wort mit einer Substantivlesart und ohne Eigennamenlesart.
fn substantiv_without_eigenname(w: &Wd) -> bool {
    !w.declared
        && w.an.iter().any(|a| a.tag.starts_with("SUB"))
        && !w.an.iter().any(|a| a.tag.starts_with("EIG"))
}

/// Genus-Kennung der Substantivlesarten eines Wortes (letztes Merkmal des Tags, z. B. MAS, FEM, NEU).
fn genera(w: &Wd) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    for a in w.an.iter().filter(|a| a.tag.starts_with("SUB")) {
        let g: &'static str = match a.tag.rsplit(':').next() {
            Some("MAS") => "MAS",
            Some("FEM") => "FEM",
            Some("NEU") => "NEU",
            _ => continue,
        };
        if !out.contains(&g) {
            out.push(g);
        }
    }
    out
}

/// Stämme ohne Adjektivendung, die mit „-weise“ zu einem Adverb werden (Wortliste aus dem Korpus, RK-B-009): teilweise, zwangsweise,
/// vorzugsweise. Die Liste ist klein und belegt; Stämme mit Adjektivendung „-er“ (möglicherweise, normalerweise) brauchen sie nicht.
const WEISE_STAMM_0051: &[&str] = &["teil", "zwangs", "vorzugs"];

/// Adjektivischer Stamm mit der Endung „-er“ (möglicher, vernünftiger, normaler): davor steht ein Adjektiv-Lesart.
fn way_adjektiv_er(a: &Wd) -> bool {
    a.lower().ends_with("er") && a.an.iter().any(|x| x.tag.starts_with("ADJ"))
}

/// Regel OG-DE-ORTHO-0051: „-weise“ getrennt nach einem Adjektiv mit der Endung „-er“ oder nach einem Stamm der Wortliste. Die
/// Fügung ist ein Adverb, deshalb entfällt die Lexikonprüfung der Zusammensetzung (Adverb auf -weise ist produktiv); Artikel und
/// Präposition vor dem Wort schließen aus („in möglicher Weise“ mit dem Substantiv „Weise“).
pub fn check_way(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let Some(r) = rule_index(REGEL_0051) else {
        return;
    };
    for i in 1..s.worte.len() {
        let (a, b) = (s.worte[i - 1].wd, s.worte[i].wd);
        if a.declared || b.declared || b.text != "weise" || !trennt_leer(text, a, b) {
            continue;
        }
        // Artikel oder Präposition vor dem Wort: „in möglicher Weise“ (Substantiv „Weise“), kein Befund dieser Regel.
        if i >= 2
            && s.worte[i - 2]
                .wd
                .an
                .iter()
                .any(|x| x.tag.starts_with("ART") || x.tag.starts_with("PRP"))
        {
            continue;
        }
        let stem = WEISE_STAMM_0051.contains(&a.lower().as_ref()) || way_adjektiv_er(a);
        if !stem {
            continue;
        }
        let form = format!("{}weise", a.text);
        out.push(befund(
            r,
            a.start,
            b.end,
            &form,
            EditSafety::MultiToken,
            vec![
                ev("anchor", &format!("{} {}", a.text, b.text)),
                ev("expected", &form),
                ev("structure", "weise"),
            ],
        ));
    }
}

/// Paket 17: Grundwörter, die nach „Au-pair“ durchgekoppelt werden (Gattungsnamen; Organisationsnamen wie „Au-pair Agentur X“ bleiben außen vor).
const AU_PAIR_GRUNDWOERTER: [&str; 16] = [
    "mädchen",
    "programm",
    "stelle",
    "job",
    "jahr",
    "visum",
    "aufenthalt",
    "familie",
    "vertrag",
    "kind",
    "bewerber",
    "bewerberin",
    "angebot",
    "erfahrung",
    "arbeit",
    "tätigkeit",
];

/// Paket 17: Vor dem ersten Teil (höchstens zwei Adjektive dazwischen) steht ein Artikel oder Pronomen als Begleiter, dessen Genus zum Kopf passt
/// („die Praktikum Stelle“, „eine klein Geburtstag Party“). Ohne Begleiter oder nach einer Präposition („im Ausland Erfahrungen“) sind die beiden
/// Nomen kein Kompositum, sondern getrennte Satzglieder.
fn begleiter_front(s: &Sicht, i: usize, head: &[&str]) -> bool {
    let mut j = i;
    let mut schritte = 0;
    while j > 0 {
        let v = s.worte[j - 1].wd;
        let begleiter = v.an.iter().any(|x| {
            x.tag.starts_with("ART")
                || x.tag.starts_with("PRO:POS")
                || x.tag.starts_with("PRO:DEM")
                || x.tag.starts_with("PRO:IND")
        });
        if begleiter {
            // Nur Singularlesarten des Begleiters; sein Genus passt zum Kopf, aber nicht zum ersten Teil (sonst gehört er zu diesem allein:
            // „der Universität Stadt Y“, „in der Woche Markt“).
            let gen: Vec<&str> =
                v.an.iter()
                    .filter(|x| {
                        (x.tag.starts_with("ART") || x.tag.starts_with("PRO:"))
                            && x.tag.contains(":SIN")
                    })
                    .filter_map(|x| x.tag.rsplit(':').next())
                    .filter(|g| matches!(*g, "MAS" | "FEM" | "NEU"))
                    .collect();
            let a_gen: Vec<&str> = s.worte[i]
                .wd
                .an
                .iter()
                .filter(|x| x.tag.starts_with("SUB"))
                .filter_map(|x| x.tag.rsplit(':').next())
                .filter(|g| matches!(*g, "MAS" | "FEM" | "NEU"))
                .collect();
            return gen.iter().any(|g| head.contains(g)) && !gen.iter().any(|g| a_gen.contains(g));
        }
        let adjektiv = v.an.iter().any(|x| x.tag.starts_with("ADJ"))
            && !v.an.iter().any(|x| x.tag.starts_with("SUB"))
            && !v.first_upper();
        // Ein unflektiertes oder unbekanntes Lernerwort („klein Geburtstag“) zählt als Adjektiv, wenn es klein geschrieben ist und nicht Nomen oder Verb ist.
        let lernerwort = v.an.is_empty() && !v.first_upper() && !v.number;
        if (adjektiv || lernerwort) && schritte < 2 {
            schritte += 1;
            j -= 1;
            continue;
        }
        return false;
    }
    false
}

/// Regel OG-DE-ORTHO-0052: zwei Substantive mit Leerzeichen, deren zusammengeschriebene Form im Lexikon als Substantiv mit dem
/// Genus des zweiten Teils belegt ist („Nebel Schleier“ → „Nebelschleier“).
pub fn check_kompositum(
    text: &str,
    lex: &dyn Lexicon,
    region: Region,
    s: &Sicht,
    out: &mut Vec<Fund>,
) {
    let Some(r) = rule_index(REGEL_0052) else {
        return;
    };
    for i in 0..s.worte.len().saturating_sub(1) {
        let (a, b) = (s.worte[i].wd, s.worte[i + 1].wd);
        // Paket 17 (Ziel B): „Au-pair“ + Substantiv mit Leerzeichen ist ein Fehler der Durchkopplung („Au-pair Mädchen“ → „Au-pair-Mädchen“, Duden:
        // Zusammensetzung mit einem Bindestrichwort wird durchgekoppelt, RW 2024 § 45). Wahrscheinlicher Fehler (800); Eigennamen (Au-pair Hannah) bleiben außen vor.
        if a.text.eq_ignore_ascii_case("au-pair")
            && b.first_upper()
            && trennt_leer(text, a, b)
            && substantiv_without_eigenname(b)
            && !a.declared
            && AU_PAIR_GRUNDWOERTER.contains(&b.lower().as_ref())
        {
            let after_bindestrich = text
                .get(b.end as usize..)
                .is_some_and(|r| r.starts_with(['-', '–', '‑']));
            if !after_bindestrich {
                let form = format!("{}-{}", a.text, b.text);
                let evidence = vec![
                    ev("anchor", &format!("{} {}", a.text, b.text)),
                    ev("expected", &form),
                    ev("structure", "durchkopplung-au-pair"),
                ];
                out.push(likely_3a(
                    r,
                    a.start,
                    b.end,
                    &form,
                    EditSafety::MultiToken,
                    evidence,
                ));
                continue;
            }
        }
        if !a.first_upper() || !b.first_upper() || !trennt_leer(text, a, b) {
            continue;
        }
        if !substantiv_without_eigenname(a) || !substantiv_without_eigenname(b) {
            continue;
        }
        // Paket 17R: Steht eine Ziffer oder ein Zahlwort ab zwei unmittelbar vor dem Paar, ist es Teil einer Zahlzusammensetzung („3 Zimmer
        // Wohnung“). Die Zusammenschreibung der beiden Nomen allein wäre falsch („3 Zimmerwohnung“); der Befund erfasst dann die ganze Folge und
        // schlägt die Durchkopplung vor („3-Zimmer-Wohnung“, bei Zahlwort „Dreizimmerwohnung“). Maßapposition („drei Tage Arbeit“) bleibt ohne
        // Befund: Zeitnomen im Plural als erstes Glied sind ausgenommen.
        let number_before: Option<&Wd> = if i >= 1 {
            let before = s.worte[i - 1].wd;
            (before.number || ZAHLWOERTER_AB_ZWEI.contains(&before.lower().as_ref()))
                .then_some(before)
        } else {
            None
        };
        if number_before.is_some()
            && matches!(
                a.lower().as_ref(),
                "tage"
                    | "jahre"
                    | "monate"
                    | "wochen"
                    | "stunden"
                    | "minuten"
                    | "abende"
                    | "nächte"
            )
        {
            continue;
        }
        let kopf = genera(b);
        if kopf.is_empty() {
            continue;
        }
        let genera_der_form = |wa: &crate::contract::WordAnalysis| -> Vec<&'static str> {
            let mut g: Vec<&'static str> = Vec::new();
            for c in wa.candidates.iter().filter(|c| c.tag.starts_with("SUB")) {
                let x: &'static str = match c.tag.rsplit(':').next() {
                    Some("MAS") => "MAS",
                    Some("FEM") => "FEM",
                    Some("NEU") => "NEU",
                    _ => continue,
                };
                if !g.contains(&x) {
                    g.push(x);
                }
            }
            g
        };
        let mut form = format!("{}{}", a.text, klein(b.text));
        let mut wa = lex.analyze(&form, false, region);
        // Genus des zusammengeschriebenen Lexikoneintrags (das Welterbe: neutrum), nicht des Kopfes allein („die Erbe“ ist feminin).
        let mut genus_form: Vec<&str> = genera_der_form(&wa);
        let mut attested = genus_form.iter().any(|g| kopf.contains(g));
        if !attested {
            // Paket 17 (Ziel B, Lernertexte): Das Fugenelement fehlt („Praktikum Stelle“ für „Praktikumsstelle“). Nur wenn die Form mit Fugenelement ein
            // gesichertes Alltagskompositum ist (kuratierte Liste), gilt die getrennte Schreibung als Fehler.
            for fuge in ["s", "es", "en", "n", "e"] {
                if !begleiter_front(s, i, kopf.as_slice()) {
                    break;
                }
                let f2 = format!("{}{}{}", a.text, fuge, klein(b.text));
                let w2 = lex.analyze(&f2, false, region);
                if !w2.candidates.iter().any(|c| lex.lemma_secured(&c.lemma)) {
                    continue;
                }
                let g2 = genera_der_form(&w2);
                if g2.iter().any(|g| kopf.contains(g)) {
                    form = f2;
                    wa = w2;
                    genus_form = g2;
                    attested = true;
                    break;
                }
            }
        }
        if !attested {
            continue;
        }
        // Ein Artikel vor dem ersten Teil muss zum Genus des Kompositums passen („der Nebel Schleier“); „die Welt Erbe“ mit
        // femininem Artikel ist eine Apposition, kein Kompositum (Fehlalarm auf Autorentext, Befund 2026-10-21).
        // Bei Zahlzusammensetzung (zahl_vor) gilt die Artikelprüfung nicht: der Artikel steht vor der Zahl und gehört zum ganzen Kompositum ("einen zwei Zimmer Wohnung").
        if i >= 1 && number_before.is_none() {
            let vor = s.worte[i - 1].wd;
            if vor.an.iter().any(|x| x.tag.starts_with("ART")) {
                let fits = vor.an.iter().filter(|x| x.tag.starts_with("ART")).any(|x| {
                    x.tag
                        .rsplit(':')
                        .next()
                        .is_some_and(|g| genus_form.contains(&g))
                });
                if !fits {
                    continue;
                }
            }
        }
        // Paket 7b (Befund 2026-10-21): nur Hinweis (Art H, 850). Präzision auf der Romanstichprobe 3 von 4 (unter 80 %, G34):
        // „die Welt Erbe“ auf Autorentext bleibt ein Fehlalarm; die Bedeutung entscheidet.
        // Paket 17 (Ziel B, Lernertexte): Ist das zusammengeschriebene Wort ein gesichertes Alltagskompositum (kuratierte Liste, ergaenzung.rs),
        // ist die getrennte Schreibung („Kinder Zimmer“, „Deutsch Kurs“) ein wahrscheinlicher Fehler (800). Sonst bleibt es ein Hinweis (850).
        let secured = wa.candidates.iter().any(|c| lex.lemma_secured(&c.lemma));
        let evidence = vec![
            ev("anchor", &format!("{} {}", a.text, b.text)),
            ev("expected", &form),
            ev(
                "structure",
                if secured {
                    "kompositum-gesichert"
                } else {
                    "kompositum"
                },
            ),
        ];
        if let Some(z) = number_before {
            // Durchkopplung: Ziffer mit Bindestrichen, Zahlwort zusammengeschrieben (erstes Wort groß).
            let through = if z.number {
                format!("{}-{}-{}", z.text, a.text, b.text)
            } else {
                let mut zeichen = z.text.chars();
                let kopf: String = zeichen
                    .next()
                    .map(|c| c.to_uppercase().collect::<String>())
                    .unwrap_or_default()
                    + zeichen.as_str();
                format!("{}{}", kopf, form.to_lowercase())
            };
            let evidence = vec![
                ev("anchor", &format!("{} {} {}", z.text, a.text, b.text)),
                ev("expected", &through),
                ev("structure", "durchkopplung-zahl"),
            ];
            if secured {
                out.push(likely_3a(
                    r,
                    z.start,
                    b.end,
                    &through,
                    EditSafety::MultiToken,
                    evidence,
                ));
            } else {
                out.push(super::hinweis(
                    r,
                    z.start,
                    b.end,
                    &through,
                    EditSafety::MultiToken,
                    evidence,
                ));
            }
            continue;
        }
        if secured {
            out.push(likely_3a(
                r,
                a.start,
                b.end,
                &form,
                EditSafety::MultiToken,
                evidence,
            ));
        } else {
            out.push(super::hinweis(
                r,
                a.start,
                b.end,
                &form,
                EditSafety::MultiToken,
                evidence,
            ));
        }
    }
}
