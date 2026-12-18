// W7-GrammatikEngine RK24-P14 FLEX (Leitfaden RK24-P9-P14-P15-P19-LEITFADEN.md, Abschnitt P14): Steigerungsformen.
// OG-DE-KONGRUENZ-0050 (G5-001, Katalog RK-G5-001): Superlativ und Komparativ mit falscher Form.
//   „am höchst“ → „am höchsten“, „am nervöser“ → „am nervösesten“ (Komparativ nach „am“ bzw. Superlativ ohne -en),
//   „viel günstig als“ → „viel günstiger als“, „der schönst Tag“ → „der schönste Tag“ (attributiv, bestimmter Artikel).
// OG-DE-KONGRUENZ-0051 (G5-002, Katalog RK-G5-002): unregelmäßige Steigerung nach Tabelle.
//   „guter als“ → „besser als“, „gerner“ → „lieber“, „am gutesten“ → „am besten“, „am nahsten“ → „am nächsten“,
//   „guteres“ → „besseres“, „vieler Gold als die“ → „mehr Gold als die“.
// Formen entstehen über Lexicon::synthesize (Tags ADJ:PRD:KOM und ADJ:PRD:SUP) oder über geschlossene Tabellen.
// Jede Meldung ist sicher (Konfidenz 900) und nur ein Vorschlag (SuggestOnly, GLE-19). Direkte Rede wird wie Erzähltext geprüft:
// Steigerungsfehler sind Standardsprache, keine Umgangsform (G35/G40). Unklare Lesarten bleiben still.
use crate::contract::{EditSafety, Lexicon, Replacement};
use crate::rules::words::{An, Wd};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

pub(crate) const ID_KOMP_AM: &str = "OG-DE-KONGRUENZ-0050";
pub(crate) const ID_KOMP_TAB: &str = "OG-DE-KONGRUENZ-0051";

const KONF_SICHER: u16 = 900;

/// Schreibung vor 1996 (wie komma::p3, Marken wörtlich übernommen): in solchen Texten schweigen die P14-Muster (Gate Romane: 0 neue E).
pub(crate) fn alte_schreibung(text: &str) -> bool {
    crate::rules::document::old_spelling(text)
}

/// Unregelmäßige Superlative mit Stamm, dessen Grundform sich vom Superlativ unterscheidet (höchst → hoch).
const UNREG_SUP: &[(&str, &str)] = &[
    ("höchst", "hoch"),
    ("meist", "viel"),
    ("best", "gut"),
    ("nächst", "nah"),
    ("größt", "groß"),
    ("liebst", "gern"),
];

/// Falsche Formen nach „am“ mit richtigem Superlativ (Katalog RK-G5-002).
const FALSCH_AM_SUP: &[(&str, &str)] = &[
    ("gutesten", "besten"),
    ("nahsten", "nächsten"),
    ("hochsten", "höchsten"),
    ("großsten", "größten"),
    ("gernsten", "liebsten"),
    ("vielsten", "meisten"),
];

/// Falsche Komparativformen (Flexion und Stamm), richtige Form in der Spalte rechts.
const FALSCH_KOMP: &[(&str, &str)] = &[
    ("guteres", "besseres"),
    ("guterer", "besserer"),
    ("gutere", "bessere"),
    ("guteren", "besseren"),
    ("guterem", "besserem"),
];

/// Falsche Komparative ohne Entsprechung in der Flexionsklasse („gerner“ statt „lieber“).
const FALSCH_KOMP_EINZEL: &[(&str, &str)] = &[("gerner", "lieber")];

/// Positivformen von „gut“, die vor „als“ (Vergleich) den Komparativ verlangen.
const GUT_POSITIV: &[&str] = &["guter", "gute", "gutes"];

/// Mengenwörter für den Vergleich mit „als“ (Katalog RK-G5-002): viel, vieler … vor einem Stoffnomen.
const VIEL_FORMEN: &[&str] = &["viel", "vieler", "viele", "vielen", "vieles", "vielem"];

/// Begleiter, die vor einem Vergleichsglied nach „als“ stehen (Artikel und Pronomen; Eigennamen und Berufsnomen nicht).
const VERGLEICH_BEGINN: &[&str] = &[
    "ins", "im", "am", "ans", "aufs", "beim", "zum", "zur", "vom", "der", "die", "das", "dem",
    "den", "des", "sein", "seine", "seiner", "seinem", "seinen", "ihr", "ihre", "ihrer", "ihrem",
    "ihren", "er", "sie", "es", "wir", "ich", "du", "ihn", "ihm", "mich", "dich", "uns", "euch",
];

/// Wörter, nach denen ein Artikel-„gut“ kein Vergleich ist (Begleiter vor der Form).
const BEGLEITER_VOR_FORM: &[&str] = &[
    "ein", "eine", "einer", "einem", "einen", "eines", "der", "die", "das", "dem", "den", "des",
    "mein", "dein", "sein", "ihr", "unser", "euer", "kein", "jeder", "jede", "jedes", "dieser",
    "diese", "dieses", "solcher", "solche", "solches",
];

fn has(tag: &str, m: &str) -> bool {
    tag.split(':').any(|t| t == m)
}

fn uncertain(w: &Wd) -> bool {
    w.declared || w.truncated || w.an.is_empty()
}

/// Zwischen zwei aufeinanderfolgenden Wörtern steht nur Leerraum.
fn together(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|g| !g.is_empty() && g.chars().all(char::is_whitespace))
}

/// Lemma der Lesart mit genau diesem Tag (z. B. ADJ:PRD:KOM).
fn lemma_with(w: &Wd, tag: &str) -> Option<String> {
    w.an.iter()
        .find(|a| &*a.tag == tag)
        .map(|a| a.lemma.to_string())
}

/// Substantivlesarten ohne Infinitiv.
fn subst_lesarten<'a>(w: &'a Wd<'_>) -> Vec<&'a An> {
    w.an.iter()
        .filter(|a| a.tag.starts_with("SUB:") && !a.tag.ends_with(":INF"))
        .collect()
}

/// Ist das Wort ein Nomen mit Lesart im Plural bzw. Singular (ohne Infinitiv und ohne Adjektivlesart)?
fn nomen_with_numerus(w: &Wd, n: &str) -> bool {
    let les = subst_lesarten(w);
    !les.is_empty() && les.iter().any(|a| has(&a.tag, n))
}

/// Stammkandidaten zu einer Form auf -st: unregelmäßige Grundform und Form ohne „st“.
fn stem_candidates(form: &str) -> Vec<String> {
    let mut out = Vec::new();
    if let Some((_, reason)) = UNREG_SUP.iter().find(|(f, _)| *f == form) {
        out.push(reason.to_string());
    }
    // Umlaut der Grundform fehlt im Superlativ (kürz-est → kurz, stärk-st → stark): Stamm auch mit ä/ö/ü → a/o/u.
    for ending in ["est", "st"] {
        if let Some(stem) = form.strip_suffix(ending) {
            if !stem.is_empty() {
                out.push(stem.to_string());
                let ohne_umlaut = stem.replace('ä', "a").replace('ö', "o").replace('ü', "u");
                if ohne_umlaut != stem {
                    out.push(ohne_umlaut);
                }
            }
        }
    }
    out
}

/// Ersatzform einer Form auf -st, die als Superlativ ohne -en vorliegt: liefert die Superlativform auf -en, falls das Lexikon
/// sie zum Stamm bildet („höchst“ → „höchsten“, „niedrigst“ → „niedrigsten“).
fn superlativ_en(lex: &dyn Lexicon, form: &str) -> Option<String> {
    let target = format!("{form}en");
    for lemma in stem_candidates(form) {
        if lex.synthesize(&lemma, "ADJ:PRD:SUP").contains(&target) {
            return Some(target);
        }
    }
    None
}

fn report(
    ctx: &mut Ctx,
    regel: &str,
    start: u32,
    end: u32,
    related: Vec<(u32, u32)>,
    suggestion: String,
    evidence: Vec<(String, String)>,
) {
    let Some(id) = rule_index(regel) else { return };
    let repl = vec![Replacement {
        value: suggestion,
        safety: EditSafety::SuggestOnly,
    }];
    ctx.push(Finding {
        rule: id,
        start,
        end,
        insertion: NO_INSERTION,
        related,
        repl,
        konfidenz: KONF_SICHER,
        evidence,
    });
}

/// Prüft einen Teilsatz (Erzähltext oder direkte Rede) mit den Steigerungsregeln P14.
pub(crate) fn check(ctx: &mut Ctx, ws: &[Wd]) {
    let text = ctx.text;
    if alte_schreibung(text) {
        return;
    }
    let lex: &dyn Lexicon = ctx.lex;
    am_komparativ(ctx, text, lex, ws);
    am_superlativ(ctx, text, lex, ws);
    viel_positiv_als(ctx, text, lex, ws);
    superlativ_without_ending(ctx, text, lex, ws);
    tabelle_steigerung(ctx, text, ws);
}

/// OG-DE-KONGRUENZ-0050 (G5-001): „am“ + Komparativform ohne Superlativendung, nur prädikativ (kein Nomen danach).
fn am_komparativ(ctx: &mut Ctx, text: &str, lex: &dyn Lexicon, ws: &[Wd]) {
    for j in 0..ws.len().saturating_sub(1) {
        let (am, x) = (&ws[j], &ws[j + 1]);
        if am.lower() != "am" || uncertain(am) || uncertain(x) || !together(text, am, x) {
            continue;
        }
        let Some(lemma) = lemma_with(x, "ADJ:PRD:KOM") else {
            continue;
        };
        if !lex
            .synthesize(&lemma, "ADJ:PRD:KOM")
            .iter()
            .any(|f| f == x.text)
        {
            continue;
        }
        if ws
            .get(j + 2)
            .is_some_and(|n| n.an.iter().any(|a| a.tag.starts_with("SUB:")))
        {
            continue;
        }
        let Some(sup) = lex.synthesize(&lemma, "ADJ:PRD:SUP").into_iter().next() else {
            continue;
        };
        let vorschlag = format!("am {sup}");
        let evidence = vec![
            ev("anchor", &format!("am {}", x.text)),
            ev("expected", &vorschlag),
            ev("structure", "superlativ-am"),
        ];
        report(
            ctx,
            ID_KOMP_AM,
            am.start,
            x.end,
            vec![(am.start, x.end)],
            vorschlag,
            evidence,
        );
    }
}

/// OG-DE-KONGRUENZ-0050 (G5-001): „am“ + Superlativstamm ohne -en („am höchst“ → „am höchsten“), sowie die Tabelle der
/// falschen Superlative nach „am“ (OG-DE-KONGRUENZ-0051: „am gutesten“ → „am besten“).
fn am_superlativ(ctx: &mut Ctx, text: &str, lex: &dyn Lexicon, ws: &[Wd]) {
    for j in 0..ws.len().saturating_sub(1) {
        let (am, x) = (&ws[j], &ws[j + 1]);
        if am.lower() != "am"
            || uncertain(am)
            || !together(text, am, x)
            || x.declared
            || x.truncated
            || x.first_upper()
        {
            continue;
        }
        let xl = x.lower().into_owned();
        if let Some((_, correct)) = FALSCH_AM_SUP.iter().find(|(f, _)| *f == xl) {
            let vorschlag = format!("am {correct}");
            let evidence = vec![
                ev("anchor", &format!("am {}", x.text)),
                ev("expected", &vorschlag),
                ev("structure", "superlativ-tabelle"),
            ];
            report(
                ctx,
                ID_KOMP_TAB,
                am.start,
                x.end,
                vec![(am.start, x.end)],
                vorschlag,
                evidence,
            );
            continue;
        }
        // RK24e R2 (v2): doppelte Superlativendung unregelmäßiger Superlative („am bestesten“ → „am besten“): Superlativstamm der Liste UNREG_SUP
        // plus „esten“ (best, meist, höchst, nächst, größt, liebst). Ein Konstrukt, keine Wortliste.
        if let Some(stamm) = xl.strip_suffix("esten") {
            if UNREG_SUP.iter().any(|(s, _)| *s == stamm) {
                let vorschlag = format!("am {stamm}en");
                let evidence = vec![
                    ev("anchor", &format!("am {}", x.text)),
                    ev("expected", &vorschlag),
                    ev("structure", "superlativ-doppelt"),
                ];
                report(
                    ctx,
                    ID_KOMP_TAB,
                    am.start,
                    x.end,
                    vec![(am.start, x.end)],
                    vorschlag,
                    evidence,
                );
                continue;
            }
        }
        // Unbekannte Formen auf -st (schönst, niedrigst) haben im Lexikon keine Lesart; ihr Stamm entscheidet.
        if !xl.ends_with("st") || xl.ends_with("sten") {
            continue;
        }
        let Some(ziel) = superlativ_en(lex, &xl) else {
            continue;
        };
        let vorschlag = format!("am {ziel}");
        let evidence = vec![
            ev("anchor", &format!("am {}", x.text)),
            ev("expected", &vorschlag),
            ev("structure", "superlativ-am"),
        ];
        report(
            ctx,
            ID_KOMP_AM,
            am.start,
            x.end,
            vec![(am.start, x.end)],
            vorschlag,
            evidence,
        );
    }
}

/// OG-DE-KONGRUENZ-0050 (G5-001): „viel“ + Positivform mit Vergleich „als“ („viel günstig als“ → „viel günstiger als“).
/// Die Form ist nur prädikativ belegt (keine attributive Lesart), damit die Flexion nicht berührt wird.
fn viel_positiv_als(ctx: &mut Ctx, text: &str, lex: &dyn Lexicon, ws: &[Wd]) {
    for j in 0..ws.len().saturating_sub(2) {
        let (v, x, als) = (&ws[j], &ws[j + 1], &ws[j + 2]);
        if v.lower() != "viel"
            || uncertain(v)
            || uncertain(x)
            || !together(text, v, x)
            || !together(text, x, als)
        {
            continue;
        }
        if als.lower() != "als" {
            continue;
        }
        let Some(lemma) = lemma_with(x, "ADJ:PRD:GRU") else {
            continue;
        };
        if x.an
            .iter()
            .any(|a| a.tag.starts_with("ADJ:") && !a.tag.starts_with("ADJ:PRD"))
        {
            continue;
        }
        let Some(kom) = lex.synthesize(&lemma, "ADJ:PRD:KOM").into_iter().next() else {
            continue;
        };
        if kom == x.text {
            continue;
        }
        let vorschlag = format!("viel {kom} als");
        let evidence = vec![
            ev("anchor", &format!("viel {} als", x.text)),
            ev("expected", &vorschlag),
            ev("structure", "komparativ-viel"),
        ];
        report(
            ctx,
            ID_KOMP_AM,
            v.start,
            als.end,
            vec![(v.start, als.end)],
            vorschlag,
            evidence,
        );
    }
}

/// OG-DE-KONGRUENZ-0050 (G5-001): attributiver Superlativ ohne -e nach „der/die/das“ („der schönst Tag“ → „der schönste Tag“).
/// Nur wenn die Form im Lexikon zum Stamm einen Superlativ auf -en bildet und das Genus eindeutig ist; sonst still.
fn superlativ_without_ending(ctx: &mut Ctx, text: &str, lex: &dyn Lexicon, ws: &[Wd]) {
    for j in 0..ws.len().saturating_sub(2) {
        let (d, x, n) = (&ws[j], &ws[j + 1], &ws[j + 2]);
        let dk = d.lower().into_owned();
        if !matches!(dk.as_str(), "der" | "die" | "das")
            || uncertain(d)
            || x.declared
            || x.truncated
            || uncertain(n)
        {
            continue;
        }
        if x.declared
            || x.truncated
            || x.first_upper()
            || !together(text, d, x)
            || !together(text, x, n)
        {
            continue;
        }
        let xl = x.lower().into_owned();
        if !xl.ends_with("st") || xl.ends_with("sten") || xl.ends_with("ste") {
            continue;
        }
        if !n.first_upper() {
            continue;
        }
        let Some(ziel) = superlativ_en(lex, &xl) else {
            continue;
        };
        let les = subst_lesarten(n);
        if les.is_empty() {
            continue;
        }
        let sin_new = les.iter().any(|a| has(&a.tag, "SIN") && has(&a.tag, "NEU"));
        let sin_fem = les.iter().any(|a| has(&a.tag, "SIN") && has(&a.tag, "FEM"));
        let sin_mas = les.iter().any(|a| has(&a.tag, "SIN") && has(&a.tag, "MAS"));
        let plural_only = !les.iter().any(|a| has(&a.tag, "SIN"));
        let endung = match dk.as_str() {
            "der" if sin_mas && !sin_fem => "e",
            "das" if sin_new => "e",
            "die" if sin_fem => "e",
            "die" if plural_only => "en",
            _ => continue,
        };
        let neu = if endung == "e" {
            format!("{}e", ziel.strip_suffix("en").unwrap_or(&ziel))
        } else {
            ziel.clone()
        };
        let vorschlag = format!("{} {} {}", d.text, neu, n.text);
        let evidence = vec![
            ev("anchor", &format!("{} {} {}", d.text, x.text, n.text)),
            ev("expected", &vorschlag),
            ev("structure", "superlativ-attributiv"),
        ];
        report(
            ctx,
            ID_KOMP_AM,
            d.start,
            n.end,
            vec![(d.start, n.end)],
            vorschlag,
            evidence,
        );
    }
}

/// OG-DE-KONGRUENZ-0051 (G5-002): Tabelle und Vergleich mit „als“.
fn tabelle_steigerung(ctx: &mut Ctx, text: &str, ws: &[Wd]) {
    for j in 0..ws.len() {
        let w = &ws[j];
        if w.declared || w.truncated {
            continue;
        }
        let wl = w.lower().into_owned();
        // Einzelformen: gerner → lieber, guteres → besseres.
        if let Some((_, richtig)) = FALSCH_KOMP_EINZEL
            .iter()
            .chain(FALSCH_KOMP.iter())
            .find(|(f, _)| *f == wl)
        {
            let evidence = vec![
                ev("anchor", w.text),
                ev("expected", richtig),
                ev("structure", "komparativ-tabelle"),
            ];
            report(
                ctx,
                ID_KOMP_TAB,
                w.start,
                w.end,
                vec![(w.start, w.end)],
                richtig.to_string(),
                evidence,
            );
            continue;
        }
        // guter/gute/gutes vor „als“ mit folgendem Vergleichsglied: besser als.
        if GUT_POSITIV.contains(&wl.as_str()) && j + 2 < ws.len() {
            let als = &ws[j + 1];
            let next = &ws[j + 2];
            let before_begleiter = begleiter_before(ws, j);
            if !before_begleiter
                && als.lower() == "als"
                && together(text, w, als)
                && vergleichsglied(next)
                && together(text, als, next)
            {
                let vorschlag = "besser als".to_string();
                let evidence = vec![
                    ev("anchor", &format!("{} als", w.text)),
                    ev("expected", &vorschlag),
                    ev("structure", "komparativ-gut"),
                ];
                report(
                    ctx,
                    ID_KOMP_TAB,
                    w.start,
                    als.end,
                    vec![(w.start, als.end)],
                    vorschlag,
                    evidence,
                );
                continue;
            }
        }
        // viel/vieler … + Stoffnomen + als + Vergleichsglied: mehr N als.
        if VIEL_FORMEN.contains(&wl.as_str()) && j + 3 < ws.len() {
            let n = &ws[j + 1];
            let als = &ws[j + 2];
            let next = &ws[j + 3];
            if uncertain(n)
                || !n.first_upper()
                || !nomen_with_numerus(n, "SIN") && !nomen_with_numerus(n, "PLU")
            {
                continue;
            }
            if als.lower() == "als"
                && together(text, w, n)
                && together(text, n, als)
                && vergleichsglied(next)
                && together(text, als, next)
            {
                let vorschlag = format!("mehr {}", n.text);
                let evidence = vec![
                    ev("anchor", &format!("{} {}", w.text, n.text)),
                    ev("expected", &vorschlag),
                    ev("structure", "mehr-als"),
                ];
                report(
                    ctx,
                    ID_KOMP_TAB,
                    w.start,
                    n.end,
                    vec![(w.start, n.end)],
                    vorschlag,
                    evidence,
                );
            }
        }
    }
}

/// Vergleichsglied nach „als“: Artikel oder Pronomen (kein Eigenname, kein Berufsnomen, keine Rollenangabe mit „ein“).
fn vergleichsglied(w: &Wd) -> bool {
    let kl = w.lower();
    !w.declared && !w.truncated && VERGLEICH_BEGINN.contains(&&*kl)
}

/// Erstes Wort vor dem Wort ist ein Begleiter (Artikel, Possessiv, Demonstrativ), kleingeschrieben verglichen.
fn begleiter_before(ws: &[Wd], j: usize) -> bool {
    j >= 1 && {
        let before = ws[j - 1].lower();
        BEGLEITER_VOR_FORM.contains(&&*before)
    }
}

#[cfg(test)]
mod tests {
    // RK24-P14 (G1-013, G1-015, G1-018, G1-019, G1-021, G5-001, G5-002, G5-004): Konstrukttests. Die Sätze sind synthetisch.
    use crate::contract::{Kind, Lexicon, Region};
    use crate::lexical::CoreLexicon;
    use crate::rules::{EPOCHE_MODERN, RULES};

    fn lexikon() -> CoreLexicon {
        let path_lex = |name: &str| {
            format!(
                "{}/../../../lexicon/runtime/morphology-de/{}",
                env!("CARGO_MANIFEST_DIR"),
                name
            )
        };
        let rows = std::fs::read(format!(
            "{}/../../../tests/fixtures/w7-ge/verb-m4-reviewed.txt",
            env!("CARGO_MANIFEST_DIR")
        ))
        .unwrap_or_default();
        CoreLexicon::from_buffers(
            std::fs::read(path_lex("german.dict")).unwrap_or_default(),
            std::fs::read(path_lex("german_synth.dict")).unwrap_or_default(),
            rows,
        )
        .expect("Wörterbuch, Synthese und Seed/Delta-Zeilen laden")
    }

    /// Anzahl der Befunde einer Regel mit der Befundart Fehler.
    fn error(text: &str, regel: &str) -> usize {
        let lex = lexikon();
        let (_seg, findings) =
            crate::check_text_epoche(text, Region::De, &lex as &dyn Lexicon, 0, EPOCHE_MODERN);
        findings
            .iter()
            .filter(|b| {
                RULES.get(b.rule as usize).is_some_and(|r| r.id == regel) && b.kind == Kind::Error
            })
            .count()
    }

    #[test]
    fn kongruenz_0050_am_komparativ_and_superlativ() {
        assert_eq!(
            error(
                "Von allen Verdächtigen war Reuter am nervöser.",
                "OG-DE-KONGRUENZ-0050"
            ),
            1,
            "am + Komparativ"
        );
        assert_eq!(
            error(
                "Die Preise sind in diesem Jahr am niedrigst gewesen.",
                "OG-DE-KONGRUENZ-0050"
            ),
            1,
            "am + Stamm ohne -en"
        );
        assert_eq!(
            error(
                "Von allen Türmen war der von Duskholm am höchst.",
                "OG-DE-KONGRUENZ-0050"
            ),
            1,
            "am höchst"
        );
        assert_eq!(
            error(
                "Von allen Türmen war der von Duskholm am höchsten.",
                "OG-DE-KONGRUENZ-0050"
            ),
            0,
            "korrekter Superlativ"
        );
        assert_eq!(
            error(
                "Die Ergebnisse sind im Süden am besten.",
                "OG-DE-KONGRUENZ-0050"
            ),
            0,
            "korrekter Superlativ"
        );
    }

    #[test]
    fn kongruenz_0050_viel_positiv_als_und_attributiv() {
        assert_eq!(
            error(
                "Das Angebot ist viel günstig als das der Konkurrenz.",
                "OG-DE-KONGRUENZ-0050"
            ),
            1,
            "viel + Positiv + als"
        );
        assert_eq!(
            error(
                "Das Angebot ist viel günstiger als das der Konkurrenz.",
                "OG-DE-KONGRUENZ-0050"
            ),
            0,
            "Komparativ korrekt"
        );
        assert_eq!(
            error(
                "„Das ist der schönst Tag meines Lebens“, sagte Marta.",
                "OG-DE-KONGRUENZ-0050"
            ),
            1,
            "der schönst Tag"
        );
        assert_eq!(
            error(
                "Das ist der schönste Tag meines Lebens.",
                "OG-DE-KONGRUENZ-0050"
            ),
            0,
            "der schönste Tag"
        );
        assert_eq!(
            error(
                "Das ist die schnellst Verbindung nach Köln.",
                "OG-DE-KONGRUENZ-0050"
            ),
            1,
            "die schnellst Verbindung"
        );
    }

    #[test]
    fn kongruenz_0051_table_and_comparison() {
        assert_eq!(
            error(
                "Dieses Brot schmeckt guter als das von gestern.",
                "OG-DE-KONGRUENZ-0051"
            ),
            1,
            "guter als"
        );
        assert_eq!(
            error(
                "Brandl ist besser im Verhör als Wollny.",
                "OG-DE-KONGRUENZ-0051"
            ),
            0,
            "besser als"
        );
        assert_eq!(
            error("Er gilt als guter Lehrer.", "OG-DE-KONGRUENZ-0051"),
            0,
            "gut als Attribut"
        );
        assert_eq!(
            error(
                "Ich geh gerner ins Kino als ins Theater.",
                "OG-DE-KONGRUENZ-0051"
            ),
            1,
            "gerner"
        );
        assert_eq!(
            error(
                "Wir hoffen, Ihnen bald ein guteres Angebot machen zu können.",
                "OG-DE-KONGRUENZ-0051"
            ),
            1,
            "guteres"
        );
        assert_eq!(
            error(
                "Die Ergebnisse waren im Süden am gutesten.",
                "OG-DE-KONGRUENZ-0051"
            ),
            1,
            "am gutesten"
        );
        assert_eq!(
            error(
                "Die Gilde von Maerwen hatte vieler Gold als die Händler von Thalmar.",
                "OG-DE-KONGRUENZ-0051"
            ),
            1,
            "vieler Gold als die"
        );
    }

    #[test]
    fn kongruenz_0013_dativ_plural_without_praeposition_and_with_number() {
        assert_eq!(
            error(
                "Die Händler boten den Zwerge Silber und Salz an.",
                "OG-DE-KONGRUENZ-0013"
            ),
            1,
            "den Zwerge"
        );
        assert_eq!(
            error(
                "Betriebe mit mehr als zehn Mitarbeiter bekommen Kredite.",
                "OG-DE-KONGRUENZ-0013"
            ),
            1,
            "mit mehr als zehn"
        );
        assert_eq!(
            error(
                "„Sprich nicht mit den Geister“, flüsterte Anna.",
                "OG-DE-KONGRUENZ-0013"
            ),
            0,
            "Rede: nur Hinweis (P9)"
        );
        assert_eq!(
            error(
                "Die Gäste kamen mit den Autos, den Bussen und den Bahnen der Stadt.",
                "OG-DE-KONGRUENZ-0013"
            ),
            0,
            "-s und -n korrekt"
        );
        assert_eq!(
            error("Er sah den Lehrer am Tor.", "OG-DE-KONGRUENZ-0013"),
            0,
            "Akkusativ Singular"
        );
    }

    #[test]
    fn kongruenz_0001_rede_genitiv_und_unbestimmter_artikel() {
        assert_eq!(
            error(
                "„Das ist die Tür des Haus“, sagte Brandl.",
                "OG-DE-KONGRUENZ-0001"
            ),
            0,
            "Rede: nur Hinweis (P9)"
        );
        assert_eq!(
            error(
                "Das ist ein Frau, die ich nie vergessen werde.",
                "OG-DE-KONGRUENZ-0001"
            ),
            1,
            "Erzähltext: Fehler"
        );
        assert_eq!(
            error(
                "„Das ist die Tür des Hauses“, sagte Brandl.",
                "OG-DE-KONGRUENZ-0001"
            ),
            0,
            "Rede: korrekt"
        );
    }

    #[test]
    fn kongruenz_0001_genitiv_without_s_only_gen_plural_lesart() {
        assert_eq!(
            error(
                "Die Kosten des Verfahren trägt der Antragsteller.",
                "OG-DE-KONGRUENZ-0001"
            ),
            1,
            "des Verfahren"
        );
        assert_eq!(
            error(
                "Die Kosten des Verfahrens trägt der Antragsteller.",
                "OG-DE-KONGRUENZ-0001"
            ),
            0,
            "korrekter Genitiv"
        );
    }

    #[test]
    fn kongruenz_0004_rede_praeposition_adjektiv() {
        assert_eq!(
            error(
                "„Er schrieb mit blaue Tinte“, sagte der Gutachter.",
                "OG-DE-KONGRUENZ-0004"
            ),
            0,
            "Rede: nur Hinweis (Opus-Entscheidung)"
        );
        assert_eq!(
            error(
                "„Er schrieb mit blauer Tinte“, sagte der Gutachter.",
                "OG-DE-KONGRUENZ-0004"
            ),
            0,
            "Rede: korrekt"
        );
    }
}
