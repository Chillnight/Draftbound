// W7-GrammatikEngine B-G1b: Nominalflexion, Zahlwörter, Ländernamen und Herr-Titel (Katalog G1.2, G1.4, G1.5; RK-G1-004,
// -006, -021, -024, -030, -043, -055, -062), vorbehaltlich C0. Geschlossene Muster mit Wortlisten und Lexiktags; jede
// Meldung ist sicher (Konfidenz 900, G24/GLE-17). Vorschläge sind nie automatische Ersetzungen (SuggestOnly, GLE-19).
// Epoche 1901: stumm, wo der Katalog es vorschreibt (G11). Direkte Rede wird vom Aufrufer übersprungen.
// OG-DE-KONGRUENZ-0010 (RK-G1-004): alle, sämtliche, beide verlangen nach dem Begleiter die schwache Endung -en; ein
//   Adjektiv mit starker Pluralendung -e vor einem Pluralnomen ist ✗ („alle gute Menschen“ ✗, „alle guten Menschen“ ✓).
// OG-DE-KONGRUENZ-0011 (RK-G1-006): dessen und deren verlangen ein starkes Adjektiv. Vor einem Nomen im Singular
//   Maskulinum oder Neutrum ist die Endung -e nie stark („dessen neue Haus“ ✗, „dessen neues Haus“ ✓).
// OG-DE-KONGRUENZ-0012 (RK-G1-021): Mischtyp mit Genitiv auf -ns nach einem Genitivbegleiter („des Namen“ ✗, „des Namens“ ✓).
// OG-DE-KONGRUENZ-0013 (RK-G1-024): Dativ Plural nach einer Dativpräposition mit Pluralform ohne -n („mit den Kinder“ ✗).
//   Der Ersatz kommt aus der Synthese des Lexikons (Lexicon::synthesize), nicht aus einer Endungsregel.
// OG-DE-KONGRUENZ-0014 (RK-G1-055): Million, Milliarde, Billion nach einer Zahl über eins im Singular („zwei Million“ ✗),
//   Pluralform nach einem Artikel im Singular („eine Millionen“ ✗).
// OG-DE-KONGRUENZ-0015 (RK-G1-062): substantiviertes Adjektiv aus der Liste mit falscher Endung nach dem Begleiter
//   („ein Bekannte“ ✗, „ein Bekannter“ ✓).
// OG-DE-KONGRUENZ-0016 (RK-G1-030): Ländername mit Artikelpflicht nach einer Präposition ohne Artikel („in Schweiz“ ✗).
// OG-DE-KONGRUENZ-0017 (RK-G1-043): Herr vor einem Eigennamen nach einem Kasusauslöser („mit Herr Müller“ ✗).
// Komplexität je Teilsatz: O(w) mit festen Fenstern von höchstens drei Wörtern; Wortlisten sind klein und linear durchsucht.
use super::clause_opener::opener_readings;
use crate::contract::{EditSafety, Kind, Lexicon, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, EPOCHE_1901, NO_INSERTION};

pub(crate) const ID_MENGE: &str = "OG-DE-KONGRUENZ-0010";
pub(crate) const ID_DESSEN: &str = "OG-DE-KONGRUENZ-0011";
pub(crate) const ID_NS: &str = "OG-DE-KONGRUENZ-0012";
pub(crate) const ID_DATPL: &str = "OG-DE-KONGRUENZ-0013";
pub(crate) const ID_GROSSZAHL: &str = "OG-DE-KONGRUENZ-0014";
pub(crate) const ID_SUBST: &str = "OG-DE-KONGRUENZ-0015";
pub(crate) const ID_LAND: &str = "OG-DE-KONGRUENZ-0016";
pub(crate) const ID_HERR: &str = "OG-DE-KONGRUENZ-0017";
/// The title of OG-DE-KONGRUENZ-0017. F5c: OG-DE-KONGRUENZ-0005 (flex.rs) steps back where this title stands directly before a
/// capitalised word, so the title before a name keeps its rule.
pub(crate) const HERR_TITLE: &str = "Herr";

/// Sicherheitsklasse certain (Konfidenz Tausendstel).
const KONF_SICHER: u16 = 900;
const MAX_VORSCHLAEGE: usize = 4;

/// Meldung mit sicherer Klasse. Alle Ersetzungen sind nur Vorschläge (SuggestOnly).
fn report(
    ctx: &mut Ctx,
    regel: &str,
    start: u32,
    end: u32,
    related: Vec<(u32, u32)>,
    suggestions: Vec<String>,
    evidence: Vec<(String, String)>,
) {
    let Some(id) = rule_index(regel) else { return };
    let repl: Vec<Replacement> = suggestions
        .into_iter()
        .take(MAX_VORSCHLAEGE)
        .map(|value| Replacement {
            value,
            safety: EditSafety::SuggestOnly,
        })
        .collect();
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

/// Zwischen zwei aufeinanderfolgenden Wörtern steht nur Leerraum (kein Satzzeichen, keine Klammer).
fn together(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize)
        .is_some_and(|g| !g.is_empty() && g.chars().all(char::is_whitespace))
}

/// Eines der Wörter ist für Regelschlüsse nicht sicher (Deklaration, Abschneidung).
fn uncertain(w: &Wd) -> bool {
    w.declared || w.truncated || w.an.is_empty()
}

/// Tag enthält das Merkmal als eigenes Segment (durch Doppelpunkte getrennt).
fn has_feature(tag: &str, m: &str) -> bool {
    tag.split(':').any(|t| t == m)
}

/// Alle Lesarten sind Substantive ohne Adjektivlesart (SUB:..., nicht SUB:...:ADJ).
fn only_nomen(w: &Wd) -> bool {
    w.an.iter()
        .all(|a| a.tag.starts_with("SUB:") && !has_feature(&a.tag, "ADJ"))
}

/// Mindestens eine Substantivlesart mit dem Numerus.
fn numerus_has(w: &Wd, n: &str) -> bool {
    w.an.iter()
        .any(|a| a.tag.starts_with("SUB:") && has_feature(&a.tag, n))
}

/// Alle Lesarten sind Singularsubstantive mit Genus Maskulinum oder Neutrum (kein Femininum, kein Plural).
fn sing_mas_neu(w: &Wd) -> bool {
    only_nomen(w)
        && w.an.iter().all(|a| {
            has_feature(&a.tag, "SIN") && (has_feature(&a.tag, "MAS") || has_feature(&a.tag, "NEU"))
        })
}

/// Starke Pluralendung eines Adjektivs: mindestens eine Lesart ADJ mit PLU und SOL.
fn adj_plural_stark(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("ADJ:") && has_feature(&a.tag, "PLU") && has_feature(&a.tag, "SOL")
    })
}

/// Endung -e ohne -en (Wortform eines starken oder schwachen Adjektivs).
fn ends_on_e(s: &str) -> bool {
    s.ends_with('e') && !s.ends_with("en")
}

/// Wortstamm ohne die Endung -e (für die Bildung der Endungsvarianten).
fn stem_without_e(s: &str) -> &str {
    s.strip_suffix('e').unwrap_or(s)
}

/// Genus einer Lesart (MAS, FEM oder NEU) aus dem Tag, falls vorhanden.
fn genus_des_tags(tag: &str) -> Option<&'static str> {
    if has_feature(tag, "MAS") {
        Some("MAS")
    } else if has_feature(tag, "FEM") {
        Some("FEM")
    } else if has_feature(tag, "NEU") {
        Some("NEU")
    } else {
        None
    }
}

/// Pluralbegleiter des Dativs, die vor einem Pluralnomen mit -n stehen.
const DAT_PLU_BEGLEITER: &[&str] = &[
    "den", "allen", "diesen", "jenen", "welchen", "manchen", "solchen", "keinen", "meinen",
    "deinen", "seinen", "ihren", "unseren", "euren", "vielen",
];

/// Präpositionen, die den Dativ verlangen (für den Dativ Plural nach einem Begleiter).
const DAT_PRAEP: &[&str] = &[
    "mit",
    "von",
    "bei",
    "aus",
    "nach",
    "zu",
    "seit",
    "samt",
    "nebst",
    "außer",
    "entgegen",
    "gegenüber",
];

/// Wörter, die zwischen einer Präposition und „den“ stehen können, ohne die Rektion zu ändern („bei all den …“, „von nur den …“).
const ZWISCHEN_PRAEP_DEN: &[&str] = &[
    "all",
    "auch",
    "besonders",
    "gerade",
    "nicht",
    "noch",
    "nur",
    "schon",
    "selbst",
    "sogar",
];

/// Koordinatoren, hinter denen eine Nominalgruppe den Kasus der vorigen übernimmt (RK24e R1, Parallelität).
const KOORDINATOREN: &[&str] = &["und", "oder", "sowie", "bzw", "beziehungsweise"];

/// Präpositionen und Artikelformen, nach denen „Herr“ flektiert werden muss (Dativ, Akkusativ oder Genitiv).
const HERR_PRAEP: &[&str] = &[
    "mit", "von", "für", "bei", "zu", "an", "auf", "gegen", "ohne", "durch", "um", "bis", "seit",
    "aus", "nach", "vor", "hinter", "unter", "über", "neben", "zwischen", "wegen", "trotz",
    "während", "statt", "außer", "in",
];
const HERR_ARTIKEL: &[&str] = &["dem", "den", "des", "einem", "einen", "eines", "vom", "zum"];
/// Wörter, die nach „Herr“ kein Name sind (Artikel, Pronomen, Konjunktionen, Hilfsverben).
const HERR_FUNKTION: &[&str] = &[
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines",
    "und", "oder", "ist", "war", "sind", "hat", "hatte", "kam", "ging", "sagte", "er", "sie", "es",
    "ich", "wir", "du", "ihr", "man",
];

/// Begleiter, die nur im Genitiv Singular stehen (Maskulinum oder Neutrum), nach denen ein Mischtyp mit -ns verlangt wird.
/// Ausgeschlossen sind dieses, jedes (auch Nominativ und Akkusativ Neutrum: „dieses Herz“) und ihr-/sein-Formen mit
/// Nominativform ohne -es.
const GEN_BEGLEITER: &[&str] = &[
    "des", "eines", "keines", "meines", "deines", "seines", "ihres", "unseres", "eures",
];

/// Mischtyp mit Genitiv auf -ns (Katalog RK-G1-021): (Grundform, falsch gebildeter Genitiv auf -en, richtiger Genitiv).
/// Die Grundform allein ist ebenfalls falsch („des Name“), daher wird sie mit der -en-Form zusammen geprüft.
const MISCHTYP_NS: &[(&str, &str, &str)] = &[
    ("Name", "Namen", "Namens"),
    ("Gedanke", "Gedanken", "Gedankens"),
    ("Buchstabe", "Buchstaben", "Buchstabens"),
    ("Glaube", "Glauben", "Glaubens"),
    ("Wille", "Willen", "Willens"),
    ("Friede", "Frieden", "Friedens"),
    ("Funke", "Funken", "Funkens"),
    ("Same", "Samen", "Samens"),
    ("Haufe", "Haufen", "Haufens"),
    ("Herz", "Herzen", "Herzens"),
];

/// Zahlwörter über eins (Pluralforderung nach Grundzahl, Katalog RK-G1-055).
const ZAHL_MEHR_EINS: &[&str] = &[
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf",
    "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig",
    "hundert", "tausend",
];

/// Großzahlen: (Singular, Plural). Die Form des Plurals ist die Norm nach einer Zahl über eins.
const GROSSZAHLEN: &[(&str, &str)] = &[
    ("Million", "Millionen"),
    ("Milliarde", "Milliarden"),
    ("Billion", "Billionen"),
];

/// Artikelformen, die nach ein- eine Großzahl im Singular verlangen (ein/eine/einen → eine, einer/einem/eines → einer).
const EIN_ARTIKEL: &[&str] = &["ein", "eine", "einer", "einem", "einen", "eines"];

/// Substantivierte Adjektive mit der Form des Femininums bzw. Plurals und des Maskulinums (Katalog RK-G1-062).
/// „Alter“ ist ausgenommen (das Alter, Neutrum). Jeder Eintrag: (Form auf -e, Maskulinum auf -er).
const SUBST_ADJ: &[(&str, &str)] = &[
    ("Bekannte", "Bekannter"),
    ("Angestellte", "Angestellter"),
    ("Beamte", "Beamter"),
    ("Deutsche", "Deutscher"),
    ("Verwandte", "Verwandter"),
    ("Abgeordnete", "Abgeordneter"),
    ("Auszubildende", "Auszubildender"),
    ("Studierende", "Studierender"),
    ("Reisende", "Reisender"),
    ("Vorsitzende", "Vorsitzender"),
    ("Jugendliche", "Jugendlicher"),
    ("Erwachsene", "Erwachsener"),
    ("Kranke", "Kranker"),
    ("Gefangene", "Gefangener"),
    ("Verletzte", "Verletzter"),
    ("Tote", "Toter"),
    ("Verlobte", "Verlobter"),
    ("Vorgesetzte", "Vorgesetzter"),
    ("Angeklagte", "Angeklagter"),
    ("Anwesende", "Anwesender"),
    ("Hinterbliebene", "Hinterbliebener"),
    ("Obdachlose", "Obdachloser"),
    ("Arbeitslose", "Arbeitsloser"),
    ("Blinde", "Blinder"),
    ("Fremde", "Fremder"),
    ("Heilige", "Heiliger"),
    ("Nächste", "Nächster"),
    ("Mitarbeitende", "Mitarbeitender"),
    ("Lehrende", "Lehrender"),
    ("Hilfesuchende", "Hilfesuchender"),
    ("Selbstständige", "Selbstständiger"),
    ("Liebste", "Liebster"),
];

/// Ländernamen mit Artikelpflicht (Katalog RK-G1-030). Keine Länder mit optionalem Artikel (Iran, Irak: Option, nicht gemeldet).
const LAND_FEM: &[&str] = &[
    "Schweiz",
    "Türkei",
    "Slowakei",
    "Ukraine",
    "Mongolei",
    "Elfenbeinküste",
];
const LAND_PL: &[&str] = &["USA", "Niederlande", "Philippinen"];
const LAND_MAS: &[&str] = &["Libanon", "Sudan", "Jemen", "Senegal", "Tschad"];

/// Prüft einen Teilsatz mit allen Mustern dieses Moduls (Aufruf aus der Familie KONGRUENZ, Nicht-Rede-Teilsätze).
pub(crate) fn pruefe(ctx: &mut Ctx, ws: &[Wd], vor: &[Wd]) {
    check_set(ctx, ws);
    pruefe_dessen(ctx, ws);
    check_ns(ctx, ws);
    check_gen_sin_without_s(ctx, ws);
    check_dat_plural(ctx, ws, vor);
    pruefe_grosszahl(ctx, ws);
    check_subst_adj(ctx, ws);
    pruefe_land(ctx, ws);
    pruefe_herr(ctx, ws, vor);
    pruefe_uhr(ctx, ws);
    check_eigen_gen(ctx, ws);
}

/// OG-DE-KONGRUENZ-0010 (RK-G1-004): alle, sämtliche, beide + Adjektiv mit starker Pluralendung -e + Pluralnomen.
fn check_set(ctx: &mut Ctx, ws: &[Wd]) {
    if ctx.epoch == EPOCHE_1901 {
        return;
    }
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(2) {
        let (m, a, n) = (&ws[j], &ws[j + 1], &ws[j + 2]);
        if uncertain(m) || uncertain(a) || uncertain(n) {
            continue;
        }
        let kl = m.lower();
        let mk: &str = &kl;
        // „alle“ ist seit B-G1 durch KONGRUENZ-0002 an derselben Stelle belegt; 0010 meldet nur sämtliche und beide.
        if mk != "sämtliche" && mk != "beide" {
            continue;
        }
        if !together(text, m, a) || !together(text, a, n) {
            continue;
        }
        if !ends_on_e(a.text)
            || !adj_plural_stark(a)
            || a.an.iter().any(|x| x.tag.starts_with("SUB:"))
        {
            continue;
        }
        if !only_nomen(n) || !numerus_has(n, "PLU") {
            continue;
        }
        let suggestion = format!("{}en", stem_without_e(a.text));
        let evidence = vec![
            ev("anchor", a.text),
            ev("expected", &suggestion),
            ev("structure", "mengenwort-schwach"),
            ev("number", "PLU"),
        ];
        // P19A (Opus-Entscheidung 2026-10-24): Nach „beide“ und „sämtliche“ sind schwache und starke Adjektivendung belegt, die schwache ist üblicher:
        // wahrscheinlicher Fehler (likely, 850) statt sicherer Fehler, ein Vorschlag nur als Option.
        let Some(id) = rule_index(ID_MENGE) else {
            continue;
        };
        let repl = vec![Replacement {
            value: suggestion,
            safety: EditSafety::SuggestOnly,
        }];
        ctx.push(Finding {
            rule: id,
            start: a.start,
            end: a.end,
            insertion: NO_INSERTION,
            related: vec![(m.start, m.end), (n.start, n.end)],
            repl,
            konfidenz: 850,
            evidence,
        });
    }
}

/// OG-DE-KONGRUENZ-0011 (RK-G1-006): dessen oder deren + Adjektiv auf -e + Nomen im Singular Maskulinum oder Neutrum.
fn pruefe_dessen(ctx: &mut Ctx, ws: &[Wd]) {
    if ctx.epoch == EPOCHE_1901 {
        return;
    }
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(2) {
        let (d, a, n) = (&ws[j], &ws[j + 1], &ws[j + 2]);
        if uncertain(d) || uncertain(a) || uncertain(n) {
            continue;
        }
        let kl = d.lower();
        let dk: &str = &kl;
        if dk != "dessen" && dk != "deren" {
            continue;
        }
        if !together(text, d, a) || !together(text, a, n) {
            continue;
        }
        if !ends_on_e(a.text)
            || a.an.iter().any(|x| x.tag.starts_with("SUB:"))
            || !a.an.iter().any(|x| x.tag.starts_with("ADJ:"))
        {
            continue;
        }
        if !sing_mas_neu(n) {
            continue;
        }
        let stem = stem_without_e(a.text);
        let neutrum = n.an.iter().all(|x| has_feature(&x.tag, "NEU"));
        let vorschlaege = if neutrum {
            vec![format!("{stem}es"), format!("{stem}en")]
        } else {
            vec![
                format!("{stem}er"),
                format!("{stem}en"),
                format!("{stem}em"),
            ]
        };
        let evidence = vec![
            ev("anchor", a.text),
            ev("structure", "possessor-genitiv"),
            ev("number", "SIN"),
            ev("expected", &vorschlaege[0]),
        ];
        report(
            ctx,
            ID_DESSEN,
            a.start,
            a.end,
            vec![(d.start, d.end), (n.start, n.end)],
            vorschlaege,
            evidence,
        );
    }
}

/// OG-DE-KONGRUENZ-0012 (RK-G1-021): Mischtyp mit Genitiv auf -ns nach einem Genitivbegleiter („des Namen“ ✗).
fn check_ns(ctx: &mut Ctx, ws: &[Wd]) {
    if ctx.epoch == EPOCHE_1901 {
        return;
    }
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(1) {
        let (d, n) = (&ws[j], &ws[j + 1]);
        if uncertain(d) || uncertain(n) {
            continue;
        }
        let kl = d.lower();
        let dk: &str = &kl;
        if !GEN_BEGLEITER.contains(&dk) || !together(text, d, n) {
            continue;
        }
        for (grund, wrong_en, correct) in MISCHTYP_NS.iter() {
            if n.text != *grund && n.text != *wrong_en {
                continue;
            }
            if !n
                .an
                .iter()
                .any(|x| x.tag.starts_with("SUB:") && &*x.lemma == *grund)
            {
                break;
            }
            let evidence = vec![
                ev("anchor", n.text),
                ev("expected", correct),
                ev("structure", "mischtyp-ns"),
                ev("case", "GEN"),
            ];
            report(
                ctx,
                ID_NS,
                n.start,
                n.end,
                vec![(d.start, d.end)],
                vec![correct.to_string()],
                evidence,
            );
            break;
        }
    }
}

/// Dativpräpositionen für das Zahlwortmuster (P14): ohne „zu“ (bis zu zwei Tage ist Akkusativ) und ohne „seit“ (Zeitangabe).
const ZAHL_PRAEP: &[&str] = &["mit", "von", "bei", "aus", "nach"];

/// Zahlwörter über eins: danach steht das Nomen im Plural (P14, G1-015: „mit mehr als zehn Mitarbeiter“).
const ZAHL_PLURAL: &[&str] = &[
    "zwei",
    "drei",
    "vier",
    "fünf",
    "sechs",
    "sieben",
    "acht",
    "neun",
    "zehn",
    "elf",
    "zwölf",
    "dreizehn",
    "vierzehn",
    "fünfzehn",
    "sechzehn",
    "siebzehn",
    "achtzehn",
    "neunzehn",
    "zwanzig",
    "dreißig",
    "vierzig",
    "fünfzig",
    "sechzig",
    "siebzig",
    "achtzig",
    "neunzig",
    "hundert",
    "tausend",
];

/// Ein Treffer des Musters Dativ Plural (P14, G1-015): Begleiter (det), Nomen (noun), Spanne und Vorschlag.
pub(crate) struct DatPluralHit {
    pub(crate) det: usize,
    pub(crate) noun: usize,
    pub(crate) start: u32,
    pub(crate) end: u32,
    pub(crate) vorschlag: String,
}

/// Wort steht in der Liste (kleingeschrieben verglichen).
fn in_list(w: &Wd, liste: &[&str]) -> bool {
    let kl = w.lower();
    liste.contains(&&*kl)
}

/// Dativ-Plural-Form des Nomens aus dem Lexikon (Synthese). Nur wenn die Oberfläche der Nominativ Plural ist, die Dativform auf -n
/// endet und die Oberfläche nicht schon auf -n oder -s endet.
fn dat_plural_form(lex: &dyn Lexicon, n: &Wd) -> Option<String> {
    let lesart = n.an.iter().find(|x| {
        x.tag.starts_with("SUB:") && has_feature(&x.tag, "PLU") && !x.tag.ends_with(":INF")
    })?;
    let genus = genus_des_tags(&lesart.tag)?;
    let lemma: &str = &lesart.lemma;
    let nom = lex.synthesize(lemma, &format!("SUB:NOM:PLU:{genus}"));
    if !nom.iter().any(|f| f == n.text) {
        return None;
    }
    let formen = lex.synthesize(lemma, &format!("SUB:DAT:PLU:{genus}"));
    // Bevorzugt die Form Nominativ Plural plus -n (Geistern, Zwergen, Kindern); sonst die erste Form auf -n.
    let nom_n = format!("{}n", n.text);
    let dat = formen
        .iter()
        .find(|f| **f == nom_n)
        .or_else(|| formen.iter().find(|f| f.ends_with('n')))?
        .clone();
    (dat != n.text && dat.ends_with('n') && !n.text.ends_with('n') && !n.text.ends_with('s'))
        .then_some(dat)
}

/// Relativ- und Demonstrativformen (RK24e R1): Diese Formen leiten einen Teilsatz ein, ohne Begleiter des folgenden Nomens zu sein.
const REL_DEM_FORMEN: &[&str] = &[
    "der", "die", "das", "dem", "den", "denen", "dessen", "deren",
];

/// Zeichen, die zwischen Bezugswort und Relativpronomen stehen dürfen: Komma und Gedankenstrich (auch der Bindestrich als Strich).
fn ist_trenner_zeichen(c: char) -> bool {
    matches!(c, ',' | '–' | '—' | '-')
}

/// Zwischen den Wörtern liegt nur Leerraum mit mindestens einem Komma oder Gedankenstrich (Teilsatzgrenze vor dem Einleiter).
fn trenner_zwischen(text: &str, a: &Wd, b: &Wd) -> bool {
    text.get(a.end as usize..b.start as usize).is_some_and(|g| {
        g.chars().any(ist_trenner_zeichen)
            && g.chars()
                .all(|c| c.is_whitespace() || ist_trenner_zeichen(c))
    })
}

/// Die Relativform passt zu Genus und Numerus des Bezugsworts (den: nur Maskulinum Singular; denen: nur Plural usw.).
fn rel_fits_zu(form: &str, genus: &str, numerus: &str) -> bool {
    let sin = numerus == "SIN";
    match form {
        "der" => sin && (genus == "MAS" || genus == "FEM"),
        "die" => (sin && genus == "FEM") || numerus == "PLU",
        "das" => sin && genus == "NEU",
        "dem" | "dessen" => sin && (genus == "MAS" || genus == "NEU"),
        "den" => sin && genus == "MAS",
        "denen" => numerus == "PLU",
        "deren" => (sin && genus == "FEM") || numerus == "PLU",
        _ => false,
    }
}

/// Das Wort kann Bezugswort eines Relativsatzes mit der Form `form` sein: Nomen oder Eigenname mit passendem Genus und Numerus,
/// or a pronoun (RK24i, narrow): demonstrative and indefinite pronouns (derjenige, diese, niemand) and, only directly before the comma
/// (`adjacent`), a third-person nominative personal pronoun with matching Genus and Numerus ("Er, den Kinder lieben, ..."). Object forms
/// (sie, ihn, ihr) and the first two persons are no antecedent: "Ich bat sie, den Kinder zu helfen." contains no Relativsatz.
fn bezugswort_passt(form: &str, b: &Wd, adjacent: bool) -> bool {
    if b.declared || b.truncated {
        return false;
    }
    b.an.iter().any(|a| {
        if a.tag.starts_with("PRO:") {
            let personal = a.tag.starts_with("PRO:PER");
            if !(a.tag.starts_with("PRO:DEM") || a.tag.starts_with("PRO:IND") || personal) {
                return false;
            }
            if personal
                && !(adjacent
                    && has_feature(&a.tag, "NOM")
                    && !has_feature(&a.tag, "1")
                    && !has_feature(&a.tag, "2"))
            {
                return false;
            }
            let numerus = if has_feature(&a.tag, "PLU") {
                Some("PLU")
            } else if has_feature(&a.tag, "SIN") {
                Some("SIN")
            } else {
                None
            };
            return match (genus_des_tags(&a.tag), numerus) {
                (Some(g), Some(n)) => rel_fits_zu(form, g, n),
                (None, Some("PLU")) => rel_fits_zu(form, "", "PLU"),
                _ => !personal,
            };
        }
        let eigen = a.tag.starts_with("EIG:");
        if !(a.tag.starts_with("SUB:") || eigen) {
            return false;
        }
        let numerus = if has_feature(&a.tag, "PLU") {
            "PLU"
        } else if has_feature(&a.tag, "SIN") {
            "SIN"
        } else {
            return eigen;
        };
        match genus_des_tags(&a.tag) {
            Some(g) => rel_fits_zu(form, g, numerus),
            None => eigen || numerus == "PLU",
        }
    })
}

/// Wort hat eine Präpositionslesart.
fn is_praeposition(w: &Wd) -> bool {
    w.an.iter().any(|a| a.tag.starts_with("PRP:"))
}

/// RK24e R1: Die Form `ws[j]` leitet einen Relativ- oder Demonstrativsatz ein (allein oder hinter einer Präposition: „, den Kinder
/// besuchen“, „, an den Kinder denken“, „– den Kinder lieben“) und ist damit kein Begleiter des folgenden Nomens. Nachweis nur bei
/// allen vier Bedingungen: (1) Relativ- oder Demonstrativform, (2) davor Komma oder Gedankenstrich hinter einem Bezugswort, (3) im
/// Satz davor steht (höchstens acht Wörter zurück) ein Bezugswort, dessen Genus und Numerus zur Form passen, (4) der Teilsatz ist
/// verbletzt (sein letztes Wort trägt eine Verblesart). Komplexität O(1) für die Bedingungen (1) und (2), sonst O(acht Wörter).
pub(crate) fn relativ_eingeleitet(text: &str, vor: &[Wd], ws: &[Wd], j: usize) -> bool {
    let Some(d) = ws.get(j) else { return false };
    let kl = d.lower();
    let form: &str = &kl;
    if !REL_DEM_FORMEN.contains(&form) {
        return false;
    }
    // Einleiter: die Form allein oder eine Präposition unmittelbar davor („an den“, „mit denen“).
    let i0 = if j >= 1 && is_praeposition(&ws[j - 1]) && together(text, &ws[j - 1], d) {
        j - 1
    } else {
        j
    };
    let erster = &ws[i0];
    let Some(bezug_nah) = (if i0 > 0 { ws.get(i0 - 1) } else { vor.last() }) else {
        return false;
    };
    if !trenner_zwischen(text, bezug_nah, erster) {
        return false;
    }
    // RK24i: directly before the comma stands the head of a noun phrase (noun, proper name, pronoun), not a verb or adverb ("Er sagte, den Kinder helfen.").
    if bezug_nah.declared
        || !bezug_nah.an.iter().any(|x| {
            x.tag.starts_with("SUB:") || x.tag.starts_with("EIG:") || x.tag.starts_with("PRO:")
        })
    {
        return false;
    }
    // Verb-final (RK24i): the Teilsatz has more than the introducer and ends in a finite verb that is not a zu-infinitive
    // ("..., den Kinder zu helfen" is an Infinitivgruppe, not a Relativsatz with the finite verb last).
    let verbletzt = ws.len() > i0 + 1
        && ws.last().is_some_and(|l| {
            l.any_finite() && !(ws.len() >= 2 && ws[ws.len() - 2].text.eq_ignore_ascii_case("zu"))
        });
    if !verbletzt {
        return false;
    }
    // Bezugswort mit passendem Genus und Numerus: bis zu acht Wörter zurück (Bezug über Präpositionalgruppe oder Genitivattribut).
    let davor = &ws[..i0];
    davor
        .iter()
        .rev()
        .chain(vor.iter().rev())
        .take(8)
        .enumerate()
        .any(|(n, b)| bezugswort_passt(form, b, n == 0))
}

/// Reine Dativverben, die in valenz-eigen.json und in der Liste DATIV_VERBEN (KASUS-0001) fehlen (Ergänzung für die Dativlizenz, sortiert).
/// Kein Befund-Auslöser: Die Verben lizenzieren nur die Dativlesart von „den“ vor einem Plural-Nomen.
const DATIVVERBEN_ERGAENZUNG: &[&str] = &[
    "behagen",
    "beiwohnen",
    "entfliehen",
    "entgegnen",
    "entgehen",
    "entkommen",
    "entsagen",
    "entsprechen",
    "entstammen",
    "erliegen",
    "gönnen",
    "huldigen",
    "leihen",
    "mangeln",
    "misstrauen",
    "nacheifern",
    "obliegen",
    "schmeicheln",
    "schulden",
    "trotzen",
    "unterliegen",
    "verbieten",
    "verdanken",
    "vererben",
    "versagen",
    "verweigern",
    "vorwerfen",
    "widerfahren",
    "widerstehen",
    "zumuten",
    "zutrauen",
    "zürnen",
    "überbringen",
    "übergeben",
    "überreichen",
];

/// Trennbare Verben mit Dativ: (Lemma des Grundverbs, Verbzusatz am Teilsatzende), zum Beispiel „hört den … zu“.
const DATIV_PARTIKELVERBEN: &[(&str, &str)] = &[
    ("beugen", "vor"),
    ("folgen", "nach"),
    ("geben", "nach"),
    ("gehen", "nach"),
    ("hören", "zu"),
    ("jubeln", "zu"),
    ("kommen", "entgegen"),
    ("kommen", "zuvor"),
    ("lächeln", "zu"),
    ("lesen", "vor"),
    ("liegen", "bei"),
    ("nicken", "zu"),
    ("pflichten", "bei"),
    ("setzen", "zu"),
    ("sehen", "zu"),
    ("singen", "vor"),
    ("stehen", "bei"),
    ("stimmen", "zu"),
    ("winken", "zu"),
];

/// Verblemma mit Dativ: ein Rahmen der Valenzliste (valenz-eigen.json) führt „dat“ (pflicht oder fakultativ), oder das Lemma steht in der
/// Liste der reinen Dativverben (KASUS-0001, DATIV_VERBEN) oder in der Ergänzung DATIVVERBEN_ERGAENZUNG.
fn verb_with_dativ(lemma: &str) -> bool {
    let liste = super::super::kasus::valenz::VERBEN;
    let i = liste.partition_point(|e| e.lemma < lemma);
    liste
        .get(i)
        .filter(|e| e.lemma == lemma)
        .is_some_and(|e| super::super::kasus::valenz::frame_contains(e.rahmen, "dat"))
        || crate::rules::lists::has(super::super::kasus::listen::DATIV_VERBEN, lemma)
        || DATIVVERBEN_ERGAENZUNG.binary_search(&lemma).is_ok()
}

/// RK24e R1: Lizenz für die Dativlesart von „den“ ohne Präposition: Der Teilsatz enthält ein Verb, dessen Rahmen in valenz-eigen.json
/// einen Dativ führt. Ohne Dativauslöser bleibt die Rolle von „den“ offen (kein Befund).
fn dativverb_im_teilsatz(ws: &[Wd]) -> bool {
    if ws.iter().any(|w| {
        !w.declared
            && w.an
                .iter()
                .any(|a| a.tag.starts_with("VER:") && verb_with_dativ(&a.lemma))
    }) {
        return true;
    }
    // Trennbares Verb: Grundverb im Teilsatz und der Verbzusatz als letztes Wort des Teilsatzes („Er hört den … zu.“).
    let Some(letztes) = ws.last() else {
        return false;
    };
    let addition = letztes.lower();
    DATIV_PARTIKELVERBEN.iter().any(|(grund, z)| {
        *z == addition.as_ref()
            && ws.iter().any(|w| {
                !w.declared
                    && w.an
                        .iter()
                        .any(|a| a.tag.starts_with("VER:") && &*a.lemma == *grund)
            })
    })
}

/// Präposition mit Dativlesart: Eintrag in valenz-eigen.json mit „dat“ in der Kasusliste (Dativ-, Wechsel- und Genitiv/Dativ-Präpositionen)
/// oder in der Liste der Dativpräpositionen des Musters (a). Akkusativ- und Genitivpräpositionen regieren „den“ anders und lizenzieren nicht.
fn praep_with_dativ(w: &Wd) -> bool {
    let kl = w.lower();
    let lemma: &str = &kl;
    if DAT_PRAEP.contains(&lemma) {
        return true;
    }
    let liste = super::super::kasus::valenz::PRAEPOSITIONEN;
    let i = liste.partition_point(|e| e.lemma < lemma);
    liste
        .get(i)
        .filter(|e| e.lemma == lemma)
        .is_some_and(|e| e.kasus.contains(&"dat"))
}

/// Präposition, die die Gruppe mit „den“ (Index j) regiert: unmittelbar davor oder höchstens zwei Wörter aus ZWISCHEN_PRAEP_DEN davor.
fn praeposition_before<'a>(text: &str, ws: &'a [Wd], j: usize) -> Option<&'a Wd<'a>> {
    for k in 1..=3usize {
        let p = j.checked_sub(k).and_then(|i| ws.get(i))?;
        if is_praeposition(p) && !p.declared {
            // Wörter dazwischen sind erlaubt, ein Wort Abstand zum nächsten ist nur Leerraum.
            let kette = &ws[j - k..=j];
            let lueckenlos = kette.windows(2).all(|w| together(text, &w[0], &w[1]));
            let between_ok = ws[j - k + 1..j]
                .iter()
                .all(|w| ZWISCHEN_PRAEP_DEN.contains(&w.lower().as_ref()));
            return (lueckenlos && between_ok).then_some(p);
        }
    }
    None
}

/// Ein Verb des Teilsatzes verlangt in valenz-eigen.json einen Akkusativ und keinen Dativ: Eine Gruppe mit „den“ kann dann Akkusativobjekt mit
/// falschem Artikel sein („Er sieht den Kinder“), und der Dativ ist nicht gesichert. Unbekannte Verben und Teilsätze ohne Verb konkurrieren nicht:
/// Dort bleibt „den“ vor einem Plural-Nomen ohne Akkusativ-Singular-Lesart eindeutig der Dativ Plural (Paradigma von „den“).
fn akkusativverb_im_teilsatz(ws: &[Wd]) -> bool {
    let liste = super::super::kasus::valenz::VERBEN;
    ws.iter().any(|w| {
        !w.declared
            && w.an.iter().any(|a| {
                a.tag.starts_with("VER:") && {
                    let l: &str = &a.lemma;
                    let i = liste.partition_point(|e| e.lemma < l);
                    liste.get(i).filter(|e| e.lemma == l).is_some_and(|e| {
                        super::super::kasus::valenz::frame_contains(e.rahmen, "akk")
                            && !super::super::kasus::valenz::frame_contains(e.rahmen, "dat")
                    })
                }
            })
    })
}

/// Nachgestellte Präposition mit Dativ (Eintrag vom Typ Postposition in valenz-eigen.json, zum Beispiel gegenüber, entlang, zufolge) direkt hinter
/// dem Nomen der Gruppe mit „den“ (Index j, Nomen j + 1): „Den Innenhöfen gegenüber …“.
fn postposition_after(text: &str, ws: &[Wd], j: usize) -> bool {
    let (Some(n), Some(p)) = (ws.get(j + 1), ws.get(j + 2)) else {
        return false;
    };
    if !is_praeposition(p) || p.declared || !together(text, n, p) {
        return false;
    }
    let kl = p.lower();
    let lemma: &str = &kl;
    let liste = super::super::kasus::valenz::PRAEPOSITIONEN;
    let i = liste.partition_point(|e| e.lemma < lemma);
    liste
        .get(i)
        .filter(|e| e.lemma == lemma)
        .is_some_and(|e| e.ty == "postposition" && e.kasus.contains(&"dat"))
}

/// Adjektiv mit Dativ im Rahmen (valenz-eigen.json, zum Beispiel ähnlich, gleich, treu, dankbar) im Teilsatz.
fn dativadjektiv_im_teilsatz(ws: &[Wd]) -> bool {
    let liste = super::super::kasus::valenz::ADJEKTIVE;
    ws.iter().any(|w| {
        !w.declared
            && w.an.iter().any(|a| {
                a.tag.starts_with("ADJ:") && {
                    let i = liste.partition_point(|e| e.lemma < &*a.lemma);
                    liste
                        .get(i)
                        .filter(|e| e.lemma == &*a.lemma)
                        .is_some_and(|e| {
                            super::super::kasus::valenz::frame_contains(e.rahmen, "dat")
                        })
                }
            })
    })
}

/// Geltungsbereich einer Dativpräposition (RK24e R1): Zwischen einer Präposition mit Dativlesart und „den“ stehen nur Nominalgruppen, Kommas und
/// mindestens ein Koordinator, kein finites Verb, kein weiteres Satzzeichen („zwischen den Mauern ihrer Burg und den Innenhöfe“). Die Präposition
/// regiert die koordinierte Gruppe.
fn praep_regiert_koordination(text: &str, vor: &[Wd], ws: &[Wd], j: usize) -> bool {
    let Some(d) = ws.get(j) else { return false };
    let mut spaeter: &Wd = d;
    let mut koordinator = false;
    for w in ws[..j].iter().rev().chain(vor.iter().rev()).take(12) {
        let Some(g) = text.get(w.end as usize..spaeter.start as usize) else {
            return false;
        };
        if !g.chars().all(|c| c.is_whitespace() || c == ',') || w.declared || w.truncated {
            return false;
        }
        if w.an
            .iter()
            .any(|a| crate::rules::tags::finite(&a.tag).is_some())
        {
            return false;
        }
        if KOORDINATOREN.contains(&w.lower().as_ref()) || g.contains(',') {
            koordinator = true;
        }
        if is_praeposition(w) {
            return koordinator && praep_with_dativ(w);
        }
        spaeter = w;
    }
    false
}

/// Begleiter, die einen Dativ der vorigen Gruppe beweisen (Singular; „den“ beweist ihn nur mit einem Plural-Nomen auf -n).
const BEGLEITER_DATIV_SG: &[&str] = &["dem", "einem", "keinem", "diesem", "jenem", "welchem"];
/// Begleiter, die bei der vorigen Gruppe Nominativ oder Akkusativ (nicht Dativ) belegen.
const BEGLEITER_NICHT_DATIV: &[&str] = &[
    "der", "die", "das", "ein", "eine", "einen", "kein", "keine", "keinen", "diese", "dieser",
    "dieses", "jene", "viele",
];

/// Parallelität (RK24e R1): „den“ steht hinter einem Koordinator (und, oder, sowie) oder einem Komma. Ergebnis: Some(true), wenn die vorige Gruppe
/// eine Dativgruppe ist (dem + Nomen, oder den + Plural-Nomen auf -n: „in den Gärten und den Innenhöfe“); Some(false), wenn ihr Begleiter Nominativ
/// oder Akkusativ belegt („Die Archive und den Innenhöfe“); sonst None. Höchstens zwei Adjektive zwischen Begleiter und Nomen.
fn koordination_kasus(text: &str, vor: &[Wd], ws: &[Wd], j: usize) -> Option<bool> {
    let d = ws.get(j)?;
    let zuvor: Vec<&Wd> = ws[..j]
        .iter()
        .rev()
        .chain(vor.iter().rev())
        .take(8)
        .collect();
    let mut i = 0usize;
    match zuvor.first() {
        Some(k) if KOORDINATOREN.contains(&k.lower().as_ref()) && together(text, k, d) => i = 1,
        Some(k)
            if trenner_zwischen(text, k, d)
                && text
                    .get(k.end as usize..d.start as usize)
                    .is_some_and(|g| g.contains(',')) => {}
        _ => return None,
    }
    let n = zuvor.get(i)?;
    if n.declared || !n.an.iter().any(|a| a.tag.starts_with("SUB:")) {
        return None;
    }
    let plural_n = n.an.iter().any(|a| {
        a.tag.starts_with("SUB:") && has_feature(&a.tag, "PLU") && has_feature(&a.tag, "DAT")
    }) && n.text.ends_with('n');
    let mut k = i + 1;
    let mut adjektive = 0;
    while let Some(w) = zuvor.get(k) {
        let kl = w.lower();
        let wl: &str = &kl;
        if !w.declared && wl == "den" {
            return plural_n.then_some(true);
        }
        if !w.declared && BEGLEITER_DATIV_SG.contains(&wl) {
            return Some(true);
        }
        if !w.declared && BEGLEITER_NICHT_DATIV.contains(&wl) {
            return Some(false);
        }
        if adjektive >= 2 || w.declared || !w.an.iter().any(|a| a.tag.starts_with("ADJ:")) {
            return None;
        }
        adjektive += 1;
        k += 1;
    }
    None
}

/// Der Dativ der Gruppe mit „den“ (Index j) ist gesichert (RK24e R1): durch eine Präposition mit Dativlesart unmittelbar davor (praeposition_vor,
/// praep_mit_dativ: Dativ-, Wechsel- und Genitiv/Dativ-Präpositionen, auch mit „all“ dazwischen) oder, ohne Präposition, durch ein Dativverb oder
/// Dativadjektiv des Teilsatzes, eine nachgestellte Dativpräposition, die Parallelität zu einer Dativgruppe, den Geltungsbereich einer
/// Dativpräposition über koordinierte Gruppen. Fehlt jeder Auslöser, genügt das Paradigma von „den“ (Plural-Nomen ohne Akkusativ-Singular-Lesart),
/// solange weder ein Akkusativverb des Teilsatzes (akkusativverb_im_teilsatz) noch eine nicht-dative vorige Gruppe konkurriert. Steht eine
/// Präposition ohne Dativlesart (Akkusativ, Genitiv) davor, regiert sie die Gruppe: nicht gesichert.
fn dativ_for_the(text: &str, vor: &[Wd], ws: &[Wd], j: usize) -> bool {
    if let Some(p) = praeposition_before(text, ws, j) {
        return praep_with_dativ(p);
    }
    let koordination = koordination_kasus(text, vor, ws, j);
    dativverb_im_teilsatz(ws)
        || dativadjektiv_im_teilsatz(ws)
        || postposition_after(text, ws, j)
        || koordination == Some(true)
        || praep_regiert_koordination(text, vor, ws, j)
        || (koordination.is_none() && !akkusativverb_im_teilsatz(ws))
}

/// Muster Dativ Plural (OG-DE-KONGRUENZ-0013, P14 G1-015, v3 RK24e). Vier Auslöser:
/// (a) Dativpräposition, Pluralbegleiter und Nomen („mit den Kinder“), auch mit Adjektiv auf -en dazwischen;
/// (b) „den“ ohne Präposition vor einem Nomen, das nicht als Akkusativ Singular maskulin lesbar ist („boten den Zwerge“). Seit v3
///     nur mit Nachweis der gemeinsamen Nominalgruppe („den“ leitet keinen Relativsatz ein, relativ_eingeleitet) und gesichertem Dativ
///     (dativ_fuer_den). Sonst ist die Rolle offen und es gibt keinen Befund;
/// (c) Zahlwort über eins nach einer Dativpräposition, auch mit „mehr als“ („mit mehr als zehn Mitarbeiter“).
/// `vor` sind die Wörter des Satzes vor diesem Teilsatz. Der Ersatz ist die Dativ-Plural-Form des Lexikons (Synthese). Ohne
/// Lexikonform bleibt das Muster still.
pub(crate) fn dat_plural_hit(
    lex: &dyn Lexicon,
    ws: &[Wd],
    text: &str,
    vor: &[Wd],
) -> Vec<DatPluralHit> {
    let old = super::p14::alte_schreibung(text);
    let mut out: Vec<DatPluralHit> = Vec::new();
    let hinzu = |out: &mut Vec<DatPluralHit>, t: DatPluralHit| {
        if !out.iter().any(|x| x.det == t.det && x.noun == t.noun) {
            out.push(t);
        }
    };
    for j in 0..ws.len() {
        let d = &ws[j];
        if uncertain(d) {
            continue;
        }
        // (a) mit Pluralbegleiter nach Dativpräposition.
        if j >= 1
            && in_list(&ws[j - 1], DAT_PRAEP)
            && in_list(d, DAT_PLU_BEGLEITER)
            && together(text, &ws[j - 1], d)
        {
            for k in [j + 1, j + 2] {
                let Some(n) = ws.get(k) else { continue };
                if uncertain(n) || !only_nomen(n) || !numerus_has(n, "PLU") {
                    continue;
                }
                if k == j + 1 {
                    if !together(text, d, n) {
                        continue;
                    }
                    if let Some(dat) = dat_plural_form(lex, n) {
                        hinzu(
                            &mut out,
                            DatPluralHit {
                                det: j,
                                noun: k,
                                start: n.start,
                                end: n.end,
                                vorschlag: dat.clone(),
                            },
                        );
                    }
                } else {
                    let Some(a) = ws.get(j + 1) else { continue };
                    if uncertain(a)
                        || !a.an.iter().any(|x| x.tag.starts_with("ADJ:"))
                        || !a.text.ends_with("en")
                    {
                        continue;
                    }
                    if !together(text, d, a) || !together(text, a, n) {
                        continue;
                    }
                    if let Some(dat) = dat_plural_form(lex, n) {
                        hinzu(
                            &mut out,
                            DatPluralHit {
                                det: j,
                                noun: k,
                                start: n.start,
                                end: n.end,
                                vorschlag: dat,
                            },
                        );
                    }
                }
            }
        }
        // (b) „den“ vor einem Nomen ohne Akkusativ-Singular-Maskulinum-Lesart ist Dativ Plural. RK24e R1 (v3): nur mit Nachweis der Nominalgruppe
        // (kein Relativ- oder Demonstrativ-„den“) und gesichertem Dativ (dativ_fuer_den); sonst ist die Rolle offen und es gibt keinen Befund.
        if !old && in_list(d, &["den"]) {
            if let Some(n) = ws.get(j + 1) {
                if !uncertain(n)
                    && only_nomen(n)
                    && numerus_has(n, "PLU")
                    && together(text, d, n)
                    && !n.an.iter().any(|a| {
                        a.tag.starts_with("SUB:")
                            && has_feature(&a.tag, "SIN")
                            && has_feature(&a.tag, "AKK")
                            && has_feature(&a.tag, "MAS")
                    })
                    && !relativ_eingeleitet(text, vor, ws, j)
                    && dativ_for_the(text, vor, ws, j)
                {
                    if let Some(dat) = dat_plural_form(lex, n) {
                        hinzu(
                            &mut out,
                            DatPluralHit {
                                det: j,
                                noun: j + 1,
                                start: n.start,
                                end: n.end,
                                vorschlag: dat.clone(),
                            },
                        );
                    }
                }
            }
        }
        // (c) Zahlwort über eins nach einer Dativpräposition (direkt oder nach „mehr als“ / „weniger als“).
        if !old && in_list(d, ZAHL_PLURAL) {
            let praep = (j >= 1 && in_list(&ws[j - 1], ZAHL_PRAEP))
                || (j >= 3
                    && in_list(&ws[j - 1], &["als"])
                    && in_list(&ws[j - 2], &["mehr", "weniger"])
                    && in_list(&ws[j - 3], ZAHL_PRAEP));
            if praep {
                if let Some(n) = ws.get(j + 1) {
                    if !uncertain(n)
                        && only_nomen(n)
                        && numerus_has(n, "PLU")
                        && together(text, d, n)
                    {
                        if let Some(dat) = dat_plural_form(lex, n) {
                            hinzu(
                                &mut out,
                                DatPluralHit {
                                    det: j,
                                    noun: j + 1,
                                    start: n.start,
                                    end: n.end,
                                    vorschlag: dat.clone(),
                                },
                            );
                        }
                    }
                }
            }
        }
    }
    out
}

/// OG-DE-KONGRUENZ-0013 (RK-G1-024, P14 G1-015): Dativ Plural ohne -n in Erzähltext und direkter Rede (Standardform, kein Hinweis).
pub(crate) fn check_dat_plural(ctx: &mut Ctx, ws: &[Wd], vor: &[Wd]) {
    let text = ctx.text;
    let lex: &dyn Lexicon = ctx.lex;
    for t in dat_plural_hit(lex, ws, text, vor) {
        let d = &ws[t.det];
        let n = &ws[t.noun];
        let evidence = vec![
            ev("anchor", n.text),
            ev("expected", &t.vorschlag),
            ev("structure", "dativ-plural"),
            ev("case", "DAT"),
            ev("number", "PLU"),
        ];
        report(
            ctx,
            ID_DATPL,
            t.start,
            t.end,
            vec![(d.start, d.end)],
            vec![t.vorschlag],
            evidence,
        );
    }
}

/// Der Teilsatz hat an dieser Stelle einen Dativ-Plural-Befund (Begleiter `det`, Nomen `noun`); die Begleiter-Regel 0001 schweigt
/// dann, damit kein zweiter Befund entsteht (P14).
pub(crate) fn dat_plural_attested(
    lex: &dyn Lexicon,
    ws: &[Wd],
    text: &str,
    vor: &[Wd],
    det: usize,
    noun: usize,
) -> bool {
    if super::p14::alte_schreibung(text) {
        return false;
    }
    dat_plural_hit(lex, ws, text, vor)
        .iter()
        .any(|t| t.det == det && t.noun == noun)
}

// OG-DE-KONGRUENZ-0014 (RK-G1-055): Großzahl nach einer Zahl über eins im Singular; Pluralform nach ein- im Singular.
fn pruefe_grosszahl(ctx: &mut Ctx, ws: &[Wd]) {
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(1) {
        let (z, g) = (&ws[j], &ws[j + 1]);
        // Zahlen (Ziffern) haben keine Lesarten; ausgeschlossen werden nur deklarierte oder abgeschnittene Wörter.
        if z.declared || z.truncated || uncertain(g) || !together(text, z, g) {
            continue;
        }
        let gk_cow = g.lower();
        let gk: &str = &gk_cow;
        let Some(&(_, plur)) = GROSSZAHLEN.iter().find(|(s, _)| s.eq_ignore_ascii_case(gk)) else {
            continue;
        };
        if !g
            .an
            .iter()
            .any(|x| x.tag.starts_with("SUB:") && has_feature(&x.tag, "SIN"))
        {
            continue;
        }
        let zk_cow = z.lower();
        let zk: &str = &zk_cow;
        let number_over_one = ZAHL_MEHR_EINS.contains(&zk)
            || (z.number
                && !z.text.is_empty()
                && z.text.chars().all(|c| c.is_ascii_digit())
                && z.text != "1");
        if !number_over_one {
            continue;
        }
        let vorschlag = if g.text.chars().next().is_some_and(char::is_uppercase) {
            plur.to_string()
        } else {
            plur.to_lowercase()
        };
        let evidence = vec![
            ev("anchor", g.text),
            ev("expected", &vorschlag),
            ev("structure", "grundzahl-plural"),
            ev("number", "PLU"),
        ];
        report(
            ctx,
            ID_GROSSZAHL,
            g.start,
            g.end,
            vec![(z.start, z.end)],
            vec![vorschlag],
            evidence,
        );
    }
    for j in 0..ws.len().saturating_sub(1) {
        let (d, g) = (&ws[j], &ws[j + 1]);
        if uncertain(d) || uncertain(g) || !together(text, d, g) {
            continue;
        }
        let dk_cow = d.lower();
        let dk: &str = &dk_cow;
        if !EIN_ARTIKEL.contains(&dk) {
            continue;
        }
        let gk_cow = g.lower();
        let gk: &str = &gk_cow;
        let Some(&(sing, _)) = GROSSZAHLEN.iter().find(|(_, p)| p.eq_ignore_ascii_case(gk)) else {
            continue;
        };
        if !g.an.iter().any(|x| x.tag.starts_with("SUB:")) {
            continue;
        }
        // Großzahl im Singular verlangt die Form des Femininums: ein, eine, einen → eine; einer, einem, eines → einer.
        let new_kind = if matches!(dk, "einer" | "einem" | "eines") {
            "einer"
        } else {
            "eine"
        };
        let neu_art = if d.text.chars().next().is_some_and(char::is_uppercase) {
            new_kind.replacen('e', "E", 1)
        } else {
            new_kind.to_string()
        };
        let grossgeschrieben = g.text.chars().next().is_some_and(char::is_uppercase);
        let nomen = if grossgeschrieben {
            sing.to_string()
        } else {
            sing.to_lowercase()
        };
        let vorschlag = format!("{neu_art} {nomen}");
        let evidence = vec![
            ev("anchor", g.text),
            ev("expected", &vorschlag),
            ev("structure", "einzahl-grosszahl"),
            ev("number", "SIN"),
        ];
        report(
            ctx,
            ID_GROSSZAHL,
            d.start,
            g.end,
            vec![(g.start, g.end)],
            vec![vorschlag],
            evidence,
        );
    }
}

/// OG-DE-KONGRUENZ-0015 (RK-G1-062): substantiviertes Adjektiv aus der Liste mit falscher Endung nach dem Begleiter.
fn check_subst_adj(ctx: &mut Ctx, ws: &[Wd]) {
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(1) {
        let (d, n) = (&ws[j], &ws[j + 1]);
        if !n.first_upper() {
            continue;
        }
        // Deklarierte oder abgeschnittene Wörter bleiben ausgenommen. Die Lexikonanalyse ist für die Liste nicht nötig: die
        // Form steht als Substantiv (großgeschrieben) fest; Maskulinformen auf -er haben oft keine Lexikonanalyse.
        if d.declared || d.truncated || n.declared || n.truncated || !together(text, d, n) {
            continue;
        }
        let dk_cow = d.lower();
        let dk: &str = &dk_cow;
        for (fem_form, masc_form) in SUBST_ADJ.iter() {
            // Form auf -e nach einem unbestimmten Begleiter des Maskulinums (ein, einen, einem, eines): falsch.
            // Die Form ist Substantiv (Lesart SUB), wenn das Lexikon sie kennt; Adjektivlesarten allein genügen nicht.
            if n.text == *fem_form
                && matches!(dk, "ein" | "einen" | "einem" | "eines")
                && n.an.iter().any(|x| x.tag.starts_with("SUB:"))
            {
                let stamm = stem_without_e(fem_form);
                let vorschlag = if dk == "ein" {
                    (*masc_form).to_string()
                } else {
                    format!("{stamm}en")
                };
                let evidence = vec![
                    ev("anchor", n.text),
                    ev("expected", &vorschlag),
                    ev("structure", "substantiviert-adjektiv"),
                    ev("case", "MAS"),
                ];
                report(
                    ctx,
                    ID_SUBST,
                    n.start,
                    n.end,
                    vec![(d.start, d.end)],
                    vec![vorschlag],
                    evidence,
                );
                break;
            }
            // Maskulinform auf -er nach einem bestimmten Begleiter: falsch (schwache Endung -e oder -en verlangt).
            if n.text == *masc_form && matches!(dk, "der" | "den" | "dem" | "des") {
                let stamm = stem_without_e(fem_form);
                let vorschlag = if dk == "der" {
                    format!("{stamm}e")
                } else {
                    format!("{stamm}en")
                };
                let evidence = vec![
                    ev("anchor", n.text),
                    ev("expected", &vorschlag),
                    ev("structure", "substantiviert-adjektiv"),
                    ev("case", "MAS"),
                ];
                report(
                    ctx,
                    ID_SUBST,
                    n.start,
                    n.end,
                    vec![(d.start, d.end)],
                    vec![vorschlag],
                    evidence,
                );
                break;
            }
        }
    }
}

/// OG-DE-KONGRUENZ-0016 (RK-G1-030): Ländername mit Artikelpflicht nach einer Präposition ohne Artikel („in Schweiz“).
fn pruefe_land(ctx: &mut Ctx, ws: &[Wd]) {
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(1) {
        let (p, n) = (&ws[j], &ws[j + 1]);
        if uncertain(p) || !together(text, p, n) {
            continue;
        }
        let pk_cow = p.lower();
        let pk: &str = &pk_cow;
        if !matches!(pk, "in" | "aus" | "von" | "durch") {
            continue;
        }
        let vorschlaege: Vec<String> = if LAND_FEM.contains(&n.text) {
            match pk {
                "in" => vec![
                    format!("{} der {}", p.text, n.text),
                    format!("{} die {}", p.text, n.text),
                ],
                "aus" => vec![format!("{} der {}", p.text, n.text)],
                "von" => vec![format!("{} der {}", p.text, n.text)],
                _ => vec![format!("{} die {}", p.text, n.text)],
            }
        } else if LAND_PL.contains(&n.text) {
            // Dativ Plural: „den Niederlanden“ (Endung -n); USA und Philippinen bleiben unverändert.
            let dat = if n.text == "Niederlande" {
                "Niederlanden"
            } else {
                n.text
            };
            match pk {
                "in" => vec![format!("{} den {}", p.text, dat)],
                "durch" => vec![format!("{} die {}", p.text, n.text)],
                _ => vec![format!("{} den {}", p.text, dat)],
            }
        } else if LAND_MAS.contains(&n.text) {
            match pk {
                "in" => vec![format!("{} dem {}", p.text, n.text)],
                "durch" => vec![format!("{} den {}", p.text, n.text)],
                _ => vec![format!("{} dem {}", p.text, n.text)],
            }
        } else {
            continue;
        };
        let evidence = vec![
            ev("anchor", n.text),
            ev("expected", &vorschlaege[0]),
            ev("structure", "laendername-artikel"),
        ];
        report(
            ctx,
            ID_LAND,
            p.start,
            n.end,
            vec![(n.start, n.end)],
            vorschlaege,
            evidence,
        );
    }
}

/// OG-DE-KONGRUENZ-0017 (RK-G1-043): „Herr“ vor einem Eigennamen nach einem Kasusauslöser („mit Herr Müller“ ✗).
fn pruefe_herr(ctx: &mut Ctx, ws: &[Wd], vor: &[Wd]) {
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(2) {
        let (p, h, n) = (&ws[j], &ws[j + 1], &ws[j + 2]);
        if h.text != HERR_TITLE || uncertain(p) || uncertain(h) || n.truncated {
            continue;
        }
        let pk_cow = p.lower();
        let pk: &str = &pk_cow;
        if !HERR_PRAEP.contains(&pk) && !HERR_ARTIKEL.contains(&pk) {
            continue;
        }
        if h.text != HERR_TITLE || !together(text, p, h) || !together(text, h, n) {
            continue;
        }
        // F5b (rule version 2): the form before „Herr“ can be a relative pronoun; „Herr“ and the name are then the subject of the
        // relative clause in the nominative („…, den Herr Muster traf“).
        if opener_readings(text, vor, ws, j).relative {
            continue;
        }
        // Unbekannte und deklarierte Namen zählen ebenfalls (Fantasienamen); ausgenommen sind Funktionswörter.
        let nk_cow = n.lower();
        let nk: &str = &nk_cow;
        if !n.first_upper() || HERR_FUNKTION.contains(&nk) {
            continue;
        }
        let evidence = vec![
            ev("anchor", h.text),
            ev("expected", "Herrn"),
            ev("structure", "herr-titel"),
            ev("case", "OBL"),
        ];
        report(
            ctx,
            ID_HERR,
            h.start,
            h.end,
            vec![(n.start, n.end)],
            vec!["Herrn".to_string()],
            evidence,
        );
    }
}

/// OG-DE-KONGRUENZ-0005 (RK-G1-020, B-G1b): ein Nomen mit Neutrumlesart ist kein sicherer schwacher Maskulinfall
/// (das Erbe, das Junge). Mischformen mit Femininum (die Heide, die Kunde) bleiben zulässig, weil ihr Begleiter im
/// obliquen Singular maskulin ist.
pub(crate) fn no_neutrum(w: &Wd) -> bool {
    !w.an.iter().any(|a| has_feature(&a.tag, "NEU"))
}

// ---- B-G1b Nachtrag (Koordinator): RK-G1-051 (Uhrzeit), RK-G1-029 (Option), RK-G1-024 (Plural -s in direkter Rede) ----

pub(crate) const ID_UHR: &str = "OG-DE-KONGRUENZ-0018";
pub(crate) const ID_EIGEN_O: &str = "OG-DE-KONGRUENZ-0019";
pub(crate) const ID_REDE_HINT: &str = "OG-DE-KONGRUENZ-0020";

/// Begleiter im Genitiv Singular vor einem Eigennamen mit Adjektiv (RK-G1-029).
const GEN_EIGEN_BEGLEITER: &[&str] = &[
    "des", "eines", "meines", "deines", "seines", "ihres", "unseres", "eures",
];

/// Meldung mit einer Befundart (Fehler, Option oder Hinweis). Ersetzungen sind nur Vorschläge (SuggestOnly).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn report_kind(
    ctx: &mut Ctx,
    regel: &str,
    start: u32,
    end: u32,
    related: Vec<(u32, u32)>,
    vorschlaege: Vec<String>,
    evidence: Vec<(String, String)>,
    kind: Kind,
) {
    let Some(id) = rule_index(regel) else { return };
    let repl: Vec<Replacement> = vorschlaege
        .into_iter()
        .take(MAX_VORSCHLAEGE)
        .map(|value| Replacement {
            value,
            safety: EditSafety::SuggestOnly,
        })
        .collect();
    ctx.push_with_kind(
        Finding {
            rule: id,
            start,
            end,
            insertion: NO_INSERTION,
            related,
            repl,
            konfidenz: KONF_SICHER,
            evidence,
        },
        kind,
    );
}

/// OG-DE-KONGRUENZ-0018 (RK-G1-051): „um ein“ ohne folgendes „Uhr“ (Uhrzeit: nach „ein“ folgen Satzzeichen oder Satzende) wird „um eins“.
/// „um ein Uhr“, „ein Uhr“ und „gegen ein Uhr“ sind korrekt und werden nicht gemeldet.
fn pruefe_uhr(ctx: &mut Ctx, ws: &[Wd]) {
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(1) {
        let (um, ein) = (&ws[j], &ws[j + 1]);
        if uncertain(um) || ein.declared || ein.truncated || !together(text, um, ein) {
            continue;
        }
        let uk = um.lower();
        if &*uk != "um" {
            continue;
        }
        let ek = ein.lower();
        if &*ek != "ein" {
            continue;
        }
        let rest = text.get(ein.end as usize..).unwrap_or("").trim_start();
        if !(rest.is_empty() || rest.starts_with([',', '.', ';', ':', '!', '?'])) {
            continue;
        }
        let evidence = vec![
            ev("anchor", ein.text),
            ev("expected", "eins"),
            ev("structure", "uhrzeit-zahlwort"),
            ev("number", "SIN"),
        ];
        report_kind(
            ctx,
            ID_UHR,
            ein.start,
            ein.end,
            vec![(um.start, um.end)],
            vec!["eins".to_string()],
            evidence,
            Kind::Error,
        );
    }
}

/// OG-DE-KONGRUENZ-0019 (RK-G1-029, Option): Genitiv auf -s bei einem Eigennamen nach Begleiter und Adjektiv.
/// „des jungen Goethes“ ist eine zulässige Option; empfohlen wird „des jungen Goethe“. Kein Fehler.
fn check_eigen_gen(ctx: &mut Ctx, ws: &[Wd]) {
    let text = ctx.text;
    for j in 0..ws.len().saturating_sub(2) {
        let (d, a, n) = (&ws[j], &ws[j + 1], &ws[j + 2]);
        if uncertain(d) || uncertain(a) || uncertain(n) {
            continue;
        }
        let dk = d.lower();
        if !GEN_EIGEN_BEGLEITER.contains(&&*dk) || !together(text, d, a) || !together(text, a, n) {
            continue;
        }
        if !a.an.iter().any(|x| x.tag.starts_with("ADJ:")) || !n.first_upper() {
            continue;
        }
        let Some(stamm) = n.text.strip_suffix('s') else {
            continue;
        };
        // Nur Personennamen (Tag PER), die im Lexikon ausschließlich als Eigenname erscheinen; Stamm ohne -s, -x, -z, -ß.
        if stamm.is_empty()
            || stamm.ends_with(['s', 'x', 'z', 'ß'])
            || !n.an.iter().all(|x| x.tag.starts_with("EIG:"))
            || !n.an.iter().any(|x| {
                x.tag.starts_with("EIG:")
                    && has_feature(&x.tag, "GEN")
                    && has_feature(&x.tag, "SIN")
                    && has_feature(&x.tag, "PER")
                    && &*x.lemma == stamm
            })
        {
            continue;
        }
        let evidence = vec![
            ev("anchor", n.text),
            ev("expected", stamm),
            ev("structure", "eigenname-genitiv-option"),
            ev("case", "GEN"),
        ];
        report_kind(
            ctx,
            ID_EIGEN_O,
            n.start,
            n.end,
            vec![(d.start, d.end)],
            vec![stamm.to_string()],
            evidence,
            Kind::Option,
        );
    }
}

/// OG-DE-KONGRUENZ-0020 (RK-G1-024, Hinweis in direkter Rede): Plural auf -s nach Dativpräposition und Begleiter, wo der
/// Dativ Plural auf -n endet („mit den Doktors“). In direkter Rede nur ein Hinweis, kein Fehler (Umgangssprache).
/// Aufruf nur für Rede-Teilsätze (kongruenz::check).
pub(crate) fn check_rede(ctx: &mut Ctx, ws: &[Wd]) {
    let text = ctx.text;
    let lex: &dyn Lexicon = ctx.lex;
    for j in 1..ws.len().saturating_sub(1) {
        let (p, d, n) = (&ws[j - 1], &ws[j], &ws[j + 1]);
        if uncertain(p) || uncertain(d) || n.declared || n.truncated {
            continue;
        }
        let pk = p.lower();
        if !DAT_PRAEP.contains(&&*pk) {
            continue;
        }
        let dk = d.lower();
        if !DAT_PLU_BEGLEITER.contains(&&*dk)
            || !together(text, p, d)
            || !together(text, d, n)
            || !n.text.ends_with('s')
        {
            continue;
        }
        let stem_s = n.text.strip_suffix('s').unwrap_or("");
        let Some(lesart) = n.an.iter().find(|x| {
            x.tag.starts_with("SUB:") && &*x.lemma == stem_s && genus_des_tags(&x.tag).is_some()
        }) else {
            continue;
        };
        let Some(genus) = genus_des_tags(&lesart.tag) else {
            continue;
        };
        let lemma: &str = &lesart.lemma;
        let dat_forms = lex.synthesize(lemma, &format!("SUB:DAT:PLU:{genus}"));
        let Some(dat) = dat_forms.first() else {
            continue;
        };
        if dat == n.text || !dat.ends_with('n') {
            continue;
        }
        // Vorschlag nur, wenn die Lexikonform Stamm+n oder Stamm+en ist (Lexikon liefert für „Doktor“ z. B. „Doktoranden“).
        let stem_form = n.text.strip_suffix('s').unwrap_or(n.text);
        let vorschlag: Vec<String> = if dat.as_str() == format!("{stem_form}n")
            || dat.as_str() == format!("{stem_form}en")
        {
            vec![dat.clone()]
        } else {
            Vec::new()
        };
        let erwartet = vorschlag
            .first()
            .cloned()
            .unwrap_or_else(|| "-".to_string());
        let evidence = vec![
            ev("anchor", n.text),
            ev("expected", &erwartet),
            ev("structure", "plural-s-rede"),
            ev("case", "DAT"),
            ev("number", "PLU"),
        ];
        report_kind(
            ctx,
            ID_REDE_HINT,
            n.start,
            n.end,
            vec![(d.start, d.end)],
            vorschlag,
            evidence,
            Kind::Hint,
        );
    }
}

/// Treffer des Musters Genitiv Singular ohne -s (P14, G1-013): Begleiter (det), Nomen (noun), Spanne und Vorschlag.
pub(crate) struct GenSinHit {
    pub(crate) det: usize,
    pub(crate) noun: usize,
    pub(crate) start: u32,
    pub(crate) end: u32,
    pub(crate) vorschlag: String,
}

/// Begleiter, die nur im Genitiv stehen (P14): dieses und jedes sind auch Nominativ/Akkusativ und fallen weg.
const GEN_NUR_GENITIV: &[&str] = &[
    "des", "eines", "keines", "meines", "deines", "seines", "unseres", "eures",
];

/// Muster Genitiv Singular ohne -s (OG-DE-KONGRUENZ-0012, P14 G1-013). Die Oberfläche ist nur Nominativ Singular und Genitiv Plural
/// (gleiche Form); das Lexikon bildet den Genitiv Singular mit -s oder -es („des Verfahren“ → „des Verfahrens“). Die Begleiter-Regel
/// 0001 erfasst diesen Fall nicht, weil für die Oberfläche keine Genitiv-Singular-Lesart existiert. Mischtypen (MISCHTYP_NS) prüft das Muster oben.
pub(crate) fn gen_sin_hit(lex: &dyn Lexicon, ws: &[Wd], text: &str) -> Vec<GenSinHit> {
    if super::p14::alte_schreibung(text) {
        return Vec::new();
    }
    let mut out: Vec<GenSinHit> = Vec::new();
    for j in 0..ws.len().saturating_sub(1) {
        let (d, n) = (&ws[j], &ws[j + 1]);
        if uncertain(d) || uncertain(n) || !together(text, d, n) || !in_list(d, GEN_NUR_GENITIV) {
            continue;
        }
        if MISCHTYP_NS
            .iter()
            .any(|(g, f, _)| n.text == *g || n.text == *f)
            || !n.an.iter().any(|a| a.tag.starts_with("SUB:"))
        {
            continue;
        }
        if n.an.iter().any(|a| a.tag.starts_with("SUB:GEN:SIN"))
            || !n.an.iter().any(|a| a.tag.starts_with("SUB:GEN:PLU"))
        {
            continue;
        }
        for a in
            n.an.iter()
                .filter(|a| a.tag.starts_with("SUB:NOM:SIN:") && !a.tag.ends_with(":INF"))
        {
            let genus = if has_feature(&a.tag, "MAS") {
                "MAS"
            } else if has_feature(&a.tag, "NEU") {
                "NEU"
            } else {
                continue;
            };
            let lemma: &str = &a.lemma;
            if !lex
                .synthesize(lemma, &format!("SUB:NOM:SIN:{genus}"))
                .iter()
                .any(|f| f == n.text)
            {
                continue;
            }
            let Some(gen) = lex
                .synthesize(lemma, &format!("SUB:GEN:SIN:{genus}"))
                .into_iter()
                .find(|f| f.ends_with('s'))
            else {
                continue;
            };
            out.push(GenSinHit {
                det: j,
                noun: j + 1,
                start: d.start,
                end: n.end,
                vorschlag: format!("{} {gen}", d.text),
            });
            break;
        }
    }
    out
}

/// OG-DE-KONGRUENZ-0012 (P14, G1-013) im Erzähltext: Fehler mit Vorschlag.
pub(crate) fn check_gen_sin_without_s(ctx: &mut Ctx, ws: &[Wd]) {
    if ctx.epoch == EPOCHE_1901 {
        return;
    }
    let text = ctx.text;
    let lex: &dyn Lexicon = ctx.lex;
    for t in gen_sin_hit(lex, ws, text) {
        let d = &ws[t.det];
        let n = &ws[t.noun];
        let evidence = vec![
            ev("anchor", &format!("{} {}", d.text, n.text)),
            ev("expected", &t.vorschlag),
            ev("structure", "genitiv-s-ohne-endung"),
            ev("case", "GEN"),
            ev("number", "SIN"),
        ];
        report(
            ctx,
            "OG-DE-KONGRUENZ-0001",
            t.start,
            t.end,
            vec![(d.start, d.end)],
            vec![t.vorschlag],
            evidence,
        );
    }
}

/// Der Teilsatz hat an dieser Stelle den Genitivbefund (Begleiter `det`, Nomen `noun`); die Begleiter-Regel 0001 schweigt dann.
pub(crate) fn gen_sin_attested(
    lex: &dyn Lexicon,
    ws: &[Wd],
    text: &str,
    det: usize,
    noun: usize,
) -> bool {
    gen_sin_hit(lex, ws, text)
        .iter()
        .any(|t| t.det == det && t.noun == noun)
}

/// OG-DE-KONGRUENZ-0013 (P14, G1-015) in direkter Rede: nur ein Hinweis (Art H, Konfidenz 850), wie die Begleiter-Regel in der Rede
/// (P9-Umstellung, G35/G40: Dativ-Plural ohne -n in der Rede kann Umgangssprache sein).
pub(crate) fn check_dat_plural_rede(ctx: &mut Ctx, ws: &[Wd], vor: &[Wd]) {
    let Some(id) = rule_index("OG-DE-KONGRUENZ-0001") else {
        return;
    };
    if super::p14::alte_schreibung(ctx.text) {
        return;
    }
    let text = ctx.text;
    let lex: &dyn Lexicon = ctx.lex;
    for t in dat_plural_hit(lex, ws, text, vor) {
        let d = &ws[t.det];
        let n = &ws[t.noun];
        let evidence = vec![
            ev("anchor", n.text),
            ev("expected", &t.vorschlag),
            ev("structure", "dativ-plural"),
            ev("case", "DAT"),
            ev("number", "PLU"),
        ];
        let repl = vec![Replacement {
            value: t.vorschlag.clone(),
            safety: EditSafety::SuggestOnly,
        }];
        ctx.push_with_kind(
            Finding {
                rule: id,
                start: t.start,
                end: t.end,
                insertion: NO_INSERTION,
                related: vec![(d.start, d.end)],
                repl,
                konfidenz: 850,
                evidence,
            },
            Kind::Hint,
        );
    }
}

#[cfg(test)]
mod rk24e_listen_tests {
    use super::*;

    #[test]
    fn dativverben_ergaenzung_ist_sortiert_und_eindeutig() {
        assert!(
            DATIVVERBEN_ERGAENZUNG.windows(2).all(|p| p[0] < p[1]),
            "streng aufsteigend sortiert (binary_search)"
        );
        for v in DATIVVERBEN_ERGAENZUNG {
            assert!(
                super::super::super::kasus::valenz::VERBEN
                    .binary_search_by(|e| e.lemma.cmp(v))
                    .is_err()
                    || verb_with_dativ(v),
                "{v}"
            );
        }
    }

    #[test]
    fn partikelverben_sind_eindeutig() {
        for (i, a) in DATIV_PARTIKELVERBEN.iter().enumerate() {
            assert!(
                DATIV_PARTIKELVERBEN.iter().skip(i + 1).all(|b| a != b),
                "{a:?}"
            );
        }
    }
}
