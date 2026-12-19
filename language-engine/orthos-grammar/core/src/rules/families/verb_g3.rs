// W7-GrammatikEngine B-G3 (Katalog G3, Verb und Konjugation, vorbehaltlich C0, G24/G26/G27/G34): neue Regeln der Verbfamilie.
// OG-DE-VERB-0008 (RK-G3-001): schwache Präteritalform eines starken Verbs (Lexikon: unbekanntes Wort; Liste STARKE_VERBEN).
// OG-DE-VERB-0009 (RK-G3-002): Vokalwechsel 2./3. Person Singular Präsens (feste Tabelle, Pronomen davor).
// OG-DE-VERB-0010 (RK-G3-005): Endung -est/-et nach Dental und Konsonantenhäufung (Lexikon bestätigt die Zielform).
// OG-DE-VERB-0011 (RK-G3-007): Imperativ Singular ohne -e bei Dental- und Konsonantenstämmen (nur Satzanfang, „!“).
// OG-DE-VERB-0012 (RK-G3-008): „Sind Sie leise!“ statt „Seien Sie leise!“ (Zustandsadjektiv, Ausrufezeichen).
// OG-DE-VERB-0013 (RK-G3-009): Sonderparadigmen (wissen, mögen, können, werden, wollen, müssen, sollen, dürfen, haben, sein).
// OG-DE-VERB-0014 (RK-G3-033): Konjunktiv-I-Formen „seie“ (sei) und „habte“ (habe oder hatte; nur Vorschlag).
// OG-DE-VERB-0015 (RK-G3-034): „würde“ + Partizip II eines Sein-Verbs (wäre/wären).
// OG-DE-VERB-0016 (RK-G3-036): Perfekt im nachdem-Satz bei Präteritum im Hauptsatz (hat → hatte usw.).
// OG-DE-VERB-0017 (RK-G3-037): Futur: finites Verb nach „werde/wirst/wird/werden/werdet“ (Infinitiv verlangt).
// OG-DE-VERB-0018 (RK-G3-040): „geworden“ nach Passiv-Partizip (worden) bei Sein-Hilfsverb und transitivem Verb.
// OG-DE-VERB-0019 (RK-G3-043): „zu“ zwischen Modalverb und Infinitiv (Modal + Infinitiv ohne zu).
// OG-DE-VERB-0020 (RK-G3-045): „um“ + Infinitiv ohne „zu“ (um zu + Infinitiv).
// OG-DE-VERB-0021 (RK-G3-046): trennbares Verb mit angefügtem Präfix in der Verbzweitstellung (Vorschlag nur als Hinweis).
// OG-DE-VERB-0022 (RK-G3-047): untrennbares Präfix als eigenes Wort vor dem Verb (be sucht → besucht).
// OG-DE-VERB-0023 (RK-G3-049): unmittelbar wiederholtes Hilfs- oder Modalverb (habe habe → habe).
// Gegenfälle: direkte Rede (Mundart, Kinder-, Figurensprache) bleibt für die Regeln 0008 bis 0023 stumm; Elision mit
// Apostroph ist kein Wort des Lexikons und entfällt; Eigennamen und Projektwörter (deklariert) entfallen; Epoche 1901 wird
// nicht geprüft, weil die Listen nur Formen melden, die in allen Epochen falsch sind. Befunde mit Konfidenz 900 sind sicher.
// Komplexität je Teilsatz O(w · (Liste + Analysen)); die Paradigmenliste wird nur für unbekannte Wörter mit Endung te/ten
// durchsucht.
use super::super::sicht::{SatzView, ViewCell};
use super::super::words::Wd;
use super::super::{ev, rule_index, Ctx, Finding, NO_INSERTION};
use super::verb_g3_daten::STARKE_VERBEN;
use crate::contract::{
    Boundary, Certainty, EditSafety, Kind, Lexicon, Replacement, Segmentation, Sentence,
};
use crate::rules::clause::doubled_verb_form_reported;
use crate::rules::tags;

/// Vokalwechsel-Tabelle (falsche Form, richtige Form, Personalpronomen davor): „du“ = 2. Person Singular, „er“ = 3. Person
/// Singular (auch „es“). Nicht aufgenommen: Formen, die als 2. Person Plural oder Imperativ richtig sind (lest, lasst, esst).
const VOKALWECHSEL: &[(&str, &str, &str)] = &[
    ("esst", "isst", "du"),
    ("fahrst", "fährst", "du"),
    ("fahrt", "fährt", "er"),
    ("fallst", "fällst", "du"),
    ("fallt", "fällt", "er"),
    ("gebst", "gibst", "du"),
    ("gebt", "gibt", "er"),
    ("grabst", "gräbst", "du"),
    ("grabt", "gräbt", "er"),
    ("halst", "hältst", "du"),
    ("haltst", "hältst", "du"),
    ("helfst", "hilfst", "du"),
    ("helft", "hilft", "er"),
    ("lasst", "lässt", "er"),
    ("laufst", "läufst", "du"),
    ("lauft", "läuft", "er"),
    ("lest", "liest", "du"),
    ("lest", "liest", "er"),
    ("nehmst", "nimmst", "du"),
    ("nehmt", "nimmt", "er"),
    ("schlafst", "schläfst", "du"),
    ("schlaft", "schläft", "er"),
    ("schlagst", "schlägst", "du"),
    ("schlagt", "schlägt", "er"),
    ("sehst", "siehst", "du"),
    ("seht", "sieht", "er"),
    ("sprechst", "sprichst", "du"),
    ("sprecht", "spricht", "er"),
    ("stehlst", "stiehlst", "du"),
    ("stehlt", "stiehlt", "er"),
    ("sterbst", "stirbst", "du"),
    ("sterbt", "stirbt", "er"),
    ("tragst", "trägst", "du"),
    ("tragt", "trägt", "er"),
    ("treffst", "triffst", "du"),
    ("waschst", "wäschst", "du"),
    ("wascht", "wäscht", "er"),
    ("werfst", "wirfst", "du"),
    ("werft", "wirft", "er"),
];

/// Sonderparadigmen (Pronomen, falsche Form, richtige Form). Nur „ich“ und „er“, damit „sie“ (3. Plural) ausgeschlossen ist.
const SONDERPARADIGMA: &[(&str, &str, &str)] = &[
    ("du", "bin", "bist"),
    ("er", "bist", "ist"),
    ("ich", "bist", "bin"),
    ("er", "dürft", "darf"),
    ("er", "habt", "hat"),
    ("ich", "hast", "habe"),
    ("er", "kannst", "kann"),
    ("ich", "kannst", "kann"),
    ("er", "kannt", "kann"),
    ("er", "magst", "mag"),
    ("ich", "magst", "mag"),
    ("er", "musst", "muss"),
    ("ich", "musst", "muss"),
    ("er", "mögt", "mag"),
    ("er", "müsst", "muss"),
    ("er", "seid", "ist"),
    ("er", "sollst", "soll"),
    ("ich", "sollst", "soll"),
    ("er", "sollt", "soll"),
    ("er", "weißt", "weiß"),
    ("ich", "weißt", "weiß"),
    ("er", "willst", "will"),
    ("ich", "willst", "will"),
    ("er", "wirst", "wird"),
    ("ich", "wirst", "werde"),
    ("er", "wollt", "will"),
];

/// Dentalstämme und Konsonantenhäufungen, bei denen die 2. Person auf -est und die 3. auf -et endet.
const DENTAL_ENDUNGEN: &[&str] = &["chn", "dm", "dn", "d", "ffn", "gn", "tm", "tn", "t"];

/// Zustandsadjektive für „Sind Sie … !“ im Imperativsinn (OG-DE-VERB-0012).
const ZUSTANDSADJEKTIVE: &[&str] = &[
    "aufmerksam",
    "bereit",
    "brav",
    "freundlich",
    "geduldig",
    "höflich",
    "leise",
    "pünktlich",
    "ruhig",
    "sachlich",
    "still",
    "vorsichtig",
];

/// Modalverben, auf die ein „zu“ nicht folgt (OG-DE-VERB-0019).
const MODALVERBEN: &[&str] = &["dürfen", "können", "müssen", "sollen", "wollen"];

/// Hilfsverben, deren unmittelbare Wiederholung ein Fehler ist (OG-DE-VERB-0023).
const WIEDERHOLBARE_HILFSVERBEN: &[&str] = &[
    "dürfen", "haben", "können", "mögen", "müssen", "sein", "sollen", "werden", "wollen",
];

/// Partizipien II der Sein-Liste (Lemmata), die mit „wäre“ statt „hätte“ stehen (OG-DE-VERB-0015).
const SEIN_PERFEKT_PA2: &[&str] = &[
    "bleiben",
    "fahren",
    "gehen",
    "geschehen",
    "gelingen",
    "geraten",
    "kommen",
    "laufen",
    "sein",
    "sterben",
    "werden",
];

/// Transitive Verben mit regulärem Passiv (Lemmata; OG-DE-VERB-0018). Auswahl; Verben mit Adjektivgebrauch ausgeschlossen.
const PASSIV_VERBEN: &[&str] = &[
    "ändern",
    "anerkennen",
    "ausführen",
    "ausgeben",
    "ausstellen",
    "bauen",
    "bearbeiten",
    "beobachten",
    "bestellen",
    "beschreiben",
    "besuchen",
    "bezahlen",
    "drucken",
    "einladen",
    "entdecken",
    "entfernen",
    "entwerfen",
    "erfinden",
    "erklären",
    "erledigen",
    "erstellen",
    "finden",
    "gründen",
    "kochen",
    "lesen",
    "lösen",
    "machen",
    "malen",
    "öffnen",
    "prüfen",
    "renovieren",
    "reparieren",
    "schicken",
    "schließen",
    "schreiben",
    "senden",
    "sehen",
    "streichen",
    "übersetzen",
    "überprüfen",
    "unterschreiben",
    "untersuchen",
    "verändern",
    "verbessern",
    "verfassen",
    "verkaufen",
    "verschieben",
    "verteilen",
    "vorlegen",
    "waschen",
    "zerstören",
];

/// Präfixe trennbarer Verben (OG-DE-VERB-0021). Mehrdeutige Präfixe (durch, über, um, unter, wieder) sind ausgeschlossen.
const TRENNBARE_PRAEFIXE: &[&str] = &[
    "an", "auf", "aus", "bei", "dar", "ein", "fest", "fort", "her", "hin", "hinzu", "los", "mit",
    "nach", "vor", "weg", "zu", "zurück", "zusammen",
];

/// Präfixe untrennbarer Verben, die vor dem Verb als eigenes Wort stehen können (OG-DE-VERB-0022).
const UNTRENNBARE_PRAEFIXE: &[&str] = &["be", "emp", "ent", "miss", "ver", "zer"];

/// Hilfsverben, die im Nebensatz das Präteritum-Perfekt bilden (OG-DE-VERB-0016): hat, haben, ist, sind (3. Person).
fn plusquamperfekt_hilfsverb(text: &str) -> Option<&'static str> {
    match text {
        "hat" => Some("hatte"),
        "haben" => Some("hatten"),
        "ist" => Some("war"),
        "sind" => Some("waren"),
        _ => None,
    }
}

/// Wort ist ein unbekanntes Wort des Lexikons (keine Analyse, nicht deklariert, nicht abgeschnitten, keine Zahl).
pub(super) fn unknown(w: &Wd) -> bool {
    w.an.is_empty() && !w.declared && !w.truncated && !w.elided && !w.number
}

/// Wortform mit kleingeschriebenem Anfang (Satzmitte oder kleingeschriebenes Wort); Satzanfang gilt über den Aufrufer.
fn klein(w: &Wd) -> bool {
    !w.first_upper()
}

/// Großschreibung der Vorlage auf die Ersatzform übertragen.
pub(crate) fn gross_like(vorlage: &str, form: &str) -> String {
    if vorlage.chars().next().is_some_and(char::is_uppercase) {
        let mut c = form.chars();
        match c.next() {
            Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
            None => String::new(),
        }
    } else {
        form.to_string()
    }
}

/// Das nächste Nicht-Leerzeichen nach Byte `ende` im Originaltext.
pub(super) fn next_zeichen(text: &str, ende: u32) -> Option<char> {
    text.get(ende as usize..)?.trim_start().chars().next()
}

/// Der Satz endet nach dem Wort mit „!“ (erstes Satzendezeichen nach dem Wort ist ein Ausrufezeichen).
fn satzende_ausruf(text: &str, ende: u32) -> bool {
    let rest = text.get(ende as usize..).unwrap_or("");
    let pos = rest.find(['.', '!', '?']).unwrap_or(rest.len());
    rest[pos..].starts_with('!')
}

/// Ersatzform des Lexikons für ein Lemma und einen exakten Tag (CE-04: Synthese nur über das Lexikon).
pub(super) fn synth(lex: &dyn Lexicon, lemma: &str, tag: &str) -> Option<String> {
    lex.synthesize(lemma, tag).into_iter().next()
}

/// Form eines Lemmas für Person, Numerus und Zeit: zuerst mit der Endung des Analysetags, danach mit SFT und NON (das Lexikon
/// führt je Lemma nur bestimmte Endungen; NEB ist keine Synthesendung).
pub(super) fn synth_target(
    lex: &dyn Lexicon,
    lemma: &str,
    tag: &str,
    person: &str,
    numerus: &str,
    time: &str,
) -> Option<String> {
    let mut kandidaten: Vec<String> = target_tag(tag, person, numerus, time).into_iter().collect();
    kandidaten.push(format!("VER:{person}:{numerus}:{time}:SFT"));
    kandidaten.push(format!("VER:{person}:{numerus}:{time}:NON"));
    kandidaten.iter().find_map(|t| synth(lex, lemma, t))
}

/// Zieltag für die Synthese: Person, Numerus und Zeit werden gesetzt, die Endung des Analysetags (NON, SFT, NEB …) bleibt
/// erhalten (wie bei inflect). Infinitivanalysen (VER:INF:Endung) liefern den Zieltag mit derselben Endung.
pub(super) fn target_tag(tag: &str, person: &str, numerus: &str, zeit: &str) -> Option<String> {
    if let Some(f) = tags::finite(tag) {
        return Some(format!(
            "{}:{}:{}:{}{}",
            &tag[..f.colon],
            person,
            numerus,
            zeit,
            &tag[f.end..]
        ));
    }
    let rest = tag.strip_prefix("VER:INF:")?;
    Some(format!("VER:{}:{}:{}:{}", person, numerus, zeit, rest))
}

/// Meldet einen sicheren Befund der Regel `id` über die Spanne. Ein bereits gemeldeter sicherer Befund an derselben Stelle
/// bleibt; unsichere Befunde der Familien VERB und KONGRUENZ (und DB-DE-AGREE) an derselben Stelle weichen dem sicheren
/// Befund (wie in konsistenz_befund: der sichere Befund ersetzt den unsicheren).
pub(super) fn report(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    repl: Vec<Replacement>,
    evidence: Vec<(String, String)>,
) {
    report_k(ctx, id, start, end, repl, evidence, 900);
}

/// Wie melde(), mit Konfidenz (Abnahme Opus: VERB-0016 als wahrscheinlicher Fehler, 800, bis Belege für E vorliegen).
pub(super) fn report_k(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    repl: Vec<Replacement>,
    evidence: Vec<(String, String)>,
    confidence: u16,
) {
    let Some(regel) = rule_index(id) else { return };
    if ctx.out.iter().any(|f| {
        f.start < end && start < f.end && f.certainty == Certainty::Certain && f.kind == Kind::Error
    }) {
        return;
    }
    // Ein sicherer Fehler an derselben Stelle verdrängt auch Hinweise, Optionen und Stil (GL-5: die Befundarten bleiben getrennt,
    // ein Befund je Stelle wird angezeigt).
    ctx.out.retain(|f| {
        let overlaps = f.start < end && start < f.end;
        let unsicher_verwandt = f.certainty != Certainty::Certain
            && super::super::RULES.get(f.rule as usize).is_some_and(|r| {
                r.id.starts_with("OG-DE-VERB-")
                    || r.id.starts_with("OG-DE-KONGRUENZ-")
                    || r.id.starts_with("DB-DE-AGREE-")
            });
        let no_error = f.kind != Kind::Error;
        !(overlaps && (unsicher_verwandt || no_error))
    });
    ctx.push(Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl,
        konfidenz: confidence,
        evidence,
    });
}

/// Ersatz mit eindeutigem Wort (einzelnes Token).
pub(super) fn replacement(form: String) -> Vec<Replacement> {
    vec![Replacement {
        value: form,
        safety: EditSafety::SingleToken,
    }]
}

/// Prüft einen Satz (Teilsätze ohne direkte Rede) mit allen Regeln der Familie VERB-0008 bis -0023.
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
    for (ti, part) in sicht.parts.iter().enumerate() {
        let ws = sicht.word_range(part);
        if ws.is_empty() || !kandidaten(ws) {
            continue;
        }
        // P7a (K56, DIREKTE-REDE §3.4): falsche starke Präteritalformen („gehte“) sind auch in der Rede Fehler; die übrigen
        // Regeln der Familie bleiben im Erzähltext.
        paradigma_stark(ctx, ws, ti == 0);
        // RK24 P7 (VERB-0024 Version 2, GRAM-G2-027): der Ersatzinfinitiv gilt auch in der Rede (Satzbau, nicht Mundart).
        ersatzinfinitiv_modal(ctx, ws);
        if part.rede {
            continue;
        }
        vokalwechsel(ctx, ws);
        dental(ctx, ws);
        imperativ_e(ctx, ws, ti == 0);
        sind_sie(ctx, ws, ti == 0);
        sonderparadigma(ctx, ws);
        konjunktiv_one(ctx, ws);
        wuerde_partizip(ctx, ws);
        futur_infinitiv(ctx, ws);
        worden(ctx, ws);
        zu_modalverb(ctx, ws);
        um_infinitiv(ctx, ws);
        trennbar_zweitstellung(ctx, ws);
        untrennbar_getrennt(ctx, ws);
        doppelhilfsverb(ctx, seg, ws, (sicht, part.start));
    }
    plusquamperfekt_nachdem(ctx, sicht);
    // Gegenfall Mundart in direkter Rede (Katalog G3-002): die bestehende Regel DB-DE-AGREE-0002 meldet „lauft“ auch in der
    // Rede; in direkter Rede entfällt dieser Befund (Mundart ist kein Fehler der Figur).
    let rede_spans: Vec<(u32, u32)> = sicht
        .parts
        .iter()
        .filter(|t| t.rede && t.end > t.start)
        .map(|t| (sicht.worte[t.start].start, sicht.worte[t.end - 1].end))
        .collect();
    if !rede_spans.is_empty() {
        let text = ctx.text;
        ctx.out.retain(|f| {
            let in_rede = rede_spans.iter().any(|&(s, e)| f.start >= s && f.end <= e);
            let mundart = text.get(f.start as usize..f.end as usize) == Some("lauft");
            !(in_rede
                && mundart
                && super::super::RULES
                    .get(f.rule as usize)
                    .is_some_and(|r| r.id == "DB-DE-AGREE-0002"))
        });
    }
}

/// OG-DE-VERB-0024: Ersatzinfinitiv verlangt den Infinitiv des Modalverbs, nicht das Partizip („habe kommen gemusst“ →
/// „habe kommen müssen“). Version 2 (RK24 P7, GRAM-G2-027): Das finite „haben“ steht irgendwo im Teilsatz („Ich habe ihn nicht töten gewollt“),
/// und der Infinitiv davor darf auch Partizip-Lesart tragen („betreten“, „entlassen“, „vergessen“). Ein zu-Infinitiv („zu gehen gewollt“) bleibt ohne Befund.
fn ersatzinfinitiv_modal(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 1..ws.len() {
        let pa = &ws[k];
        let inf = &ws[k - 1];
        let target = match pa.text {
            "gemusst" => "müssen",
            "gewollt" => "wollen",
            "gekonnt" => "können",
            "gesollt" => "sollen",
            "gedurft" => "dürfen",
            "gemocht" => "mögen",
            _ => continue,
        };
        if pa.declared || inf.declared || !klein(pa) || !klein(inf) {
            continue;
        }
        if !(pure_infinitiv(inf) || inf.has_tag(tags::ver_inf))
            || (k >= 2 && ws[k - 2].text == "zu")
        {
            continue;
        }
        if !ws.iter().any(|h| {
            !h.declared
                && h.an
                    .iter()
                    .any(|a| &*a.lemma == "haben" && tags::finite(&a.tag).is_some())
        }) {
            continue;
        }
        report(
            ctx,
            "OG-DE-VERB-0024",
            pa.start,
            pa.end,
            replacement(target.to_string()),
            vec![
                ev("verb", pa.text),
                ev("verb2", inf.text),
                ev("expected", target),
            ],
        );
    }
}

/// Vorfilter je Teilsatz (Laufzeit): nur wenn ein Wort eine der Regeln auslösen kann, laufen die Regeln. Auslöser sind unbekannte
/// Wörter, Wörter auf -t (Tabellen), Wiederholungen, die Wortliste der Hilfs- und Partizipformen sowie ein Pronomen am Satzanfang.
fn kandidaten(ws: &[Wd]) -> bool {
    if ws.len() >= 3
        && matches!(
            ws[0].lower().as_ref(),
            "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr"
        )
    {
        return true;
    }
    ws.iter().enumerate().any(|(k, w)| {
        if w.an.is_empty() {
            return true;
        }
        let t = w.text;
        // Schnelle Vorprüfung über das erste Zeichen (Laufzeit): nur die Anfangsbuchstaben der Auslöserwörter werden verglichen.
        let erster = t.as_bytes().first().copied().unwrap_or(0);
        let ausloeser = match erster {
            b'z' => t == "zu",
            b'u' => t == "um",
            b'w' => matches!(
                t,
                "würde" | "würden" | "werde" | "wirst" | "wird" | "werdet"
            ),
            b'g' => matches!(
                t,
                "geworden" | "gemusst" | "gewollt" | "gekonnt" | "gesollt" | "gedurft" | "gemocht"
            ),
            b'S' | b's' => matches!(t, "Sind" | "sind" | "Sie" | "Seien" | "Sei"),
            _ => false,
        };
        t.ends_with('t') || (k > 0 && ws[k - 1].text == t) || ausloeser
    })
}

/// OG-DE-VERB-0008: unbekannte Form eines starken Verbs mit schwacher Endung (gehte, singte, gingten).
fn paradigma_stark(ctx: &mut Ctx, ws: &[Wd], satzanfang: bool) {
    for (k, w) in ws.iter().enumerate() {
        if !unknown(w) || (w.first_upper() && !(satzanfang && k == 0)) {
            continue;
        }
        // Vor der Form steht ein Subjekt (Pronomen, Nomen, Eigenname) oder eine Konjunktion/Adverb; nicht Artikel oder Adjektiv.
        let before_ok = k >= 1
            && ws[k - 1].an.iter().any(|a| {
                a.tag.starts_with("PRO:PER")
                    || a.tag.starts_with("SUB:")
                    || a.tag.starts_with("EIG")
                    || a.tag.starts_with("ADV")
                    || a.tag.starts_with("KON")
            });
        if !before_ok {
            continue;
        }
        let low = w.lower();
        let (stem, plural) = if let Some(s) = low.strip_suffix("ten") {
            (s, true)
        } else if let Some(s) = low.strip_suffix("te") {
            (s, false)
        } else {
            continue;
        };
        if stem.len() < 3 {
            continue;
        }
        for (lemma, ps3, ppl) in STARKE_VERBEN {
            let Some(reason) = lemma.strip_suffix("en") else {
                continue;
            };
            // Schwache Bildung nur bei Stämmen ohne t/d (bieten: biete, nicht bietete); die Form -ten gilt bei jedem Stamm.
            let schwach_possible = !reason.ends_with('t') && !reason.ends_with('d');
            if (schwach_possible && stem == reason) || (plural && stem == *ps3) {
                let form = if plural { *ppl } else { *ps3 };
                let replacement_text = gross_like(w.text, form);
                report(
                    ctx,
                    "OG-DE-VERB-0008",
                    w.start,
                    w.end,
                    replacement(replacement_text),
                    vec![ev("verb", w.text), ev("lemma", lemma), ev("expected", form)],
                );
                break;
            }
        }
    }
}

/// OG-DE-VERB-0009: Vokalwechsel fehlt in der 2. Person Singular oder 3. Person Singular Präsens.
fn vokalwechsel(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 1..ws.len() {
        let w = &ws[k];
        if w.declared || w.truncated || w.elided || w.number {
            continue;
        }
        let low = w.lower();
        // Alle falschen Formen der Tabelle enden auf -t oder -st (Vorfilter: Laufzeit).
        if !low.ends_with('t') {
            continue;
        }
        let prev = ws[k - 1].lower();
        let anfang = VOKALWECHSEL.partition_point(|e| e.0 < low.as_ref());
        for (wrong, correct, pron) in VOKALWECHSEL[anfang..]
            .iter()
            .take_while(|e| e.0 == low.as_ref())
        {
            if low != *wrong {
                continue;
            }
            let fits = match *pron {
                "du" => prev == "du",
                _ => prev == "er" || prev == "es",
            };
            if fits {
                let form = gross_like(w.text, correct);
                report(
                    ctx,
                    "OG-DE-VERB-0009",
                    w.start,
                    w.end,
                    replacement(form),
                    vec![
                        ev("verb", w.text),
                        ev("pronoun", ws[k - 1].text),
                        ev("expected", correct),
                    ],
                );
                break;
            }
        }
    }
}

/// OG-DE-VERB-0010: „du arbeitst“, „er rechnt“: die Dentalendung -est/-et fehlt. Das Lexikon bestätigt die Zielform.
fn dental(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 1..ws.len() {
        let w = &ws[k];
        if !unknown(w) || w.first_upper() {
            continue;
        }
        let low = w.lower();
        let prev = ws[k - 1].lower();
        let (stamm, ending) = if prev == "du" && low.ends_with("st") {
            (&low[..low.len() - 2], "est")
        } else if (prev == "er" || prev == "es" || prev == "ihr") && low.ends_with('t') {
            (&low[..low.len() - 1], "et")
        } else {
            continue;
        };
        if stamm.chars().count() < 3 || !DENTAL_ENDUNGEN.iter().any(|e| stamm.ends_with(e)) {
            continue;
        }
        let ziel = format!("{stamm}{ending}");
        let lemma = format!("{stamm}en");
        let analysis = ctx.lex.analyze(&ziel, false, ctx.region);
        if !analysis.candidates.iter().any(|c| *c.lemma == *lemma) {
            continue;
        }
        let ersatz_text = gross_like(w.text, &ziel);
        report(
            ctx,
            "OG-DE-VERB-0010",
            w.start,
            w.end,
            replacement(ersatz_text),
            vec![
                ev("verb", w.text),
                ev("pronoun", ws[k - 1].text),
                ev("expected", &ziel),
            ],
        );
    }
}

/// OG-DE-VERB-0011: Imperativ Singular ohne -e bei Dental- und Konsonantenstämmen am Satzanfang („Atm tief durch!“).
fn imperativ_e(ctx: &mut Ctx, ws: &[Wd], satzanfang: bool) {
    let Some(w) = ws.first() else { return };
    if !satzanfang || !unknown(w) || w.text.chars().count() < 3 {
        return;
    }
    let low = w.lower();
    if !DENTAL_ENDUNGEN.iter().any(|e| low.ends_with(e)) || !satzende_ausruf(ctx.text, w.end) {
        return;
    }
    let ziel = format!("{}e", low);
    let lemma = format!("{low}en");
    let analyse = ctx.lex.analyze(&ziel, false, ctx.region);
    if !analyse.candidates.iter().any(|c| *c.lemma == *lemma) {
        return;
    }
    let ersatz_text = gross_like(w.text, &ziel);
    report(
        ctx,
        "OG-DE-VERB-0011",
        w.start,
        w.end,
        replacement(ersatz_text),
        vec![ev("verb", w.text), ev("expected", &ziel)],
    );
}

/// OG-DE-VERB-0012 (Version 2, RK24-P19 G2-021): „Sind Sie leise!“ und „Sind Sie bitte leise!“ sind als Aufforderung falsch; die
/// Höflichkeitsform lautet „Seien Sie leise!“. Auch „Sei Sie leise!“ wird „Seien Sie leise!“. Nur mit „!“ am Satzende (keine Frage).
fn sind_sie(ctx: &mut Ctx, ws: &[Wd], satzanfang: bool) {
    if !satzanfang {
        return;
    }
    let (verb, c) = match ws {
        [a, b, c] if b.text == "Sie" => (a, c),
        [a, b, bitte, c] if b.text == "Sie" && bitte.text == "bitte" => (a, c),
        _ => return,
    };
    if !matches!(verb.text, "Sind" | "Sei")
        || !ZUSTANDSADJEKTIVE.contains(&&*c.lower())
        || c.declared
    {
        return;
    }
    if next_zeichen(ctx.text, c.end) != Some('!') {
        return;
    }
    report(
        ctx,
        "OG-DE-VERB-0012",
        verb.start,
        verb.end,
        replacement("Seien".to_string()),
        vec![
            ev("verb", verb.text),
            ev("pronoun", ws[1].text),
            ev("expected", "Seien"),
        ],
    );
}

/// OG-DE-VERB-0013: Sonderparadigmen (wissen, mögen, können, werden, wollen, müssen, sollen, dürfen, haben, sein).
fn sonderparadigma(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 1..ws.len() {
        let w = &ws[k];
        if w.declared || w.number {
            continue;
        }
        let low = w.lower();
        // Alle falschen Formen der Tabelle enden auf -t (Vorfilter: Laufzeit).
        if !low.ends_with('t') {
            continue;
        }
        let prev = ws[k - 1].lower();
        let anfang = SONDERPARADIGMA.partition_point(|e| e.1 < low.as_ref());
        for (pron, falsch, richtig) in SONDERPARADIGMA[anfang..]
            .iter()
            .take_while(|e| e.1 == low.as_ref())
        {
            if low == *falsch && prev == *pron {
                let form = gross_like(w.text, richtig);
                report(
                    ctx,
                    "OG-DE-VERB-0013",
                    w.start,
                    w.end,
                    replacement(form),
                    vec![
                        ev("verb", w.text),
                        ev("pronoun", ws[k - 1].text),
                        ev("expected", richtig),
                    ],
                );
                break;
            }
        }
    }
}

/// OG-DE-VERB-0014: Konjunktiv I „seie“ (richtig „sei“); „habte“ ist keine Form des Konjunktivs I (Vorschlag „habe“ oder „hatte“).
fn konjunktiv_one(ctx: &mut Ctx, ws: &[Wd]) {
    // Epoche 1901: die älteren Formen (seie) sind dort zulässig; die Regel schweigt.
    if ctx.epoch == super::super::EPOCHE_1901 {
        return;
    }
    for w in ws {
        if !unknown(w) || w.first_upper() {
            continue;
        }
        match &*w.lower() {
            "seie" => report(
                ctx,
                "OG-DE-VERB-0014",
                w.start,
                w.end,
                replacement("sei".to_string()),
                vec![ev("verb", w.text), ev("expected", "sei")],
            ),
            "habte" => {
                let repl = vec![
                    Replacement {
                        value: "habe".to_string(),
                        safety: EditSafety::SuggestOnly,
                    },
                    Replacement {
                        value: "hatte".to_string(),
                        safety: EditSafety::SuggestOnly,
                    },
                ];
                report(
                    ctx,
                    "OG-DE-VERB-0014",
                    w.start,
                    w.end,
                    repl,
                    vec![ev("verb", w.text), ev("expected", "habe")],
                );
            }
            _ => {}
        }
    }
}

/// OG-DE-VERB-0015: „würde“ + Partizip II eines Sein-Verbs („ich würde gekommen“ → „ich wäre gekommen“).
fn wuerde_partizip(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(1) {
        let w = &ws[k];
        let (form, ziel) = match w.text {
            "würde" => ("würde", "wäre"),
            "würden" => ("würden", "wären"),
            _ => continue,
        };
        if w.declared || w.number || w.first_upper() {
            continue;
        }
        let pa = &ws[k + 1];
        if pa.declared
            || !pa.an.iter().any(|a| {
                a.tag.starts_with("VER:")
                    && a.tag.contains("PA2")
                    && SEIN_PERFEKT_PA2.contains(&&*a.lemma)
            })
        {
            continue;
        }
        report(
            ctx,
            "OG-DE-VERB-0015",
            w.start,
            w.end,
            replacement(ziel.to_string()),
            vec![ev("verb", form), ev("verb2", pa.text), ev("expected", ziel)],
        );
    }
}

/// OG-DE-VERB-0017: „ich werde kommt“ → „ich werde kommen“ (nach einer Futurform steht der Infinitiv).
fn futur_infinitiv(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(1) {
        let w = &ws[k];
        if !matches!(w.text, "werde" | "wirst" | "wird" | "werdet") || w.declared {
            continue;
        }
        if !w.an.iter().any(|a| {
            &*a.lemma == "werden" && tags::finite(&a.tag).is_some_and(|f| f.tense == "PRÄ")
        }) {
            continue;
        }
        // Passiv: „gelassen wird“ ist kein Futur (das Partizip II steht davor).
        if k > 0
            && ws[k - 1]
                .an
                .iter()
                .any(|a| a.tag.starts_with("VER:") && a.tag.contains("PA2"))
        {
            continue;
        }
        // Abnahme Opus (Reddit-Stichprobe): nur „Pronomen + werden + Verb“; sonst ist „wird“ meist verbletzt vor fehlendem Komma
        // („Wenn es so wird kann er …“), und Partikeln oder Einschübe („wird halt“, „wird glaube ich“) sind keine Verben.
        if k == 0
            || !matches!(
                &*ws[k - 1].lower(),
                "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
            )
        {
            continue;
        }
        let v = &ws[k + 1];
        if matches!(
            &*v.lower(),
            "halt" | "mal" | "eben" | "stand" | "glaube" | "denke" | "schätze" | "meine" | "bitte"
        ) || ws.get(k + 2).is_some_and(|n| {
            matches!(
                &*n.lower(),
                "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
            )
        }) {
            continue;
        }
        if v.declared || v.first_upper() || v.lower() == "zu" || !only_verbal(v) {
            continue;
        }
        let finite: Vec<&str> =
            v.an.iter()
                .filter(|a| tags::finite(&a.tag).is_some() && !a.tag.contains("PA2"))
                .map(|a| &*a.lemma)
                .collect();
        let Some(lemma) = finite.first().copied() else {
            continue;
        };
        // Die Infinitivform selbst (z. B. „kommen“) ist auch eine Pluralform: dann liegt kein Fehler vor.
        if lemma == "werden" || v.text == lemma || !finite.iter().all(|l| *l == lemma) {
            continue;
        }
        report(
            ctx,
            "OG-DE-VERB-0017",
            v.start,
            v.end,
            replacement(lemma.to_string()),
            vec![
                ev("verb", w.text),
                ev("verb2", v.text),
                ev("expected", lemma),
            ],
        );
    }
}

/// OG-DE-VERB-0018: „ist gebaut geworden“ → „ist gebaut worden“ (Passiv-Perfekt mit „worden“).
fn worden(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 2..ws.len() {
        let w = &ws[k];
        if w.text != "geworden"
            || w.declared
            || !w
                .an
                .iter()
                .any(|a| &*a.lemma == "werden" && a.tag.contains("PA2"))
        {
            continue;
        }
        let pa = &ws[k - 1];
        let hilf = &ws[k - 2];
        if !matches!(
            hilf.lower().as_ref(),
            "ist" | "sind" | "war" | "waren" | "bin" | "bist" | "seid"
        ) || pa.declared
        {
            continue;
        }
        if !pa.an.iter().any(|a| {
            a.tag.starts_with("VER:") && a.tag.contains("PA2") && PASSIV_VERBEN.contains(&&*a.lemma)
        }) {
            continue;
        }
        report(
            ctx,
            "OG-DE-VERB-0018",
            w.start,
            w.end,
            replacement("worden".to_string()),
            vec![
                ev("verb", pa.text),
                ev("verb2", w.text),
                ev("expected", "worden"),
            ],
        );
    }
}

/// OG-DE-VERB-0019: „ich muss zu gehen“ → „ich muss gehen“ (Modalverb verlangt den Infinitiv ohne „zu“).
fn zu_modalverb(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(2) {
        let m = &ws[k];
        let z = &ws[k + 1];
        let i = &ws[k + 2];
        if z.text != "zu" || m.declared || !klein(m) || i.declared || !klein(i) {
            continue;
        }
        if !m
            .an
            .iter()
            .any(|a| tags::finite(&a.tag).is_some() && MODALVERBEN.contains(&&*a.lemma))
        {
            continue;
        }
        if !pure_infinitiv(i) {
            continue;
        }
        report(
            ctx,
            "OG-DE-VERB-0019",
            z.start,
            i.end,
            vec![Replacement {
                value: i.text.to_string(),
                safety: EditSafety::MultiToken,
            }],
            vec![
                ev("verb", m.text),
                ev("verb2", i.text),
                ev("expected", i.text),
            ],
        );
    }
}

/// OG-DE-VERB-0020: „um essen“ → „um zu essen“ (Infinitiv mit „um“ verlangt „zu“).
fn um_infinitiv(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(1) {
        let um = &ws[k];
        let i = &ws[k + 1];
        if um.text != "um"
            || i.declared
            || !klein(i)
            || i.lower() == "zu"
            || ws.get(k + 2).is_some_and(|z| z.lower() == "zu")
        {
            continue;
        }
        if !pure_infinitiv(i) {
            continue;
        }
        let ziel = format!("zu {}", i.text);
        report(
            ctx,
            "OG-DE-VERB-0020",
            i.start,
            i.end,
            vec![Replacement {
                value: ziel.clone(),
                safety: EditSafety::MultiToken,
            }],
            vec![ev("verb", i.text), ev("expected", &ziel)],
        );
    }
}

/// OG-DE-VERB-0021: „ich anrufe dich“ → das Präfix wandert ans Satzende („ich rufe dich an“). Nur Hauptsatz mit Pronomen davor.
fn trennbar_zweitstellung(ctx: &mut Ctx, ws: &[Wd]) {
    if ws.len() < 3 {
        return;
    }
    let (subj, verb) = (&ws[0], &ws[1]);
    if subj.declared
        || verb.declared
        || !klein(verb)
        || verb.elided
        || !start_free(ctx.text, subj.start)
    {
        return;
    }
    if !matches!(
        subj.lower().as_ref(),
        "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr"
    ) {
        return;
    }
    let Some(f) = verb.an.iter().find_map(|a| {
        tags::finite(&a.tag)
            .filter(|f| f.tense == "PRÄ" || f.tense == "PRT")
            .map(|f| (a, f))
    }) else {
        return;
    };
    let (analyse, fin) = f;
    let lemma: &str = &analyse.lemma;
    let Some(praefix) = TRENNBARE_PRAEFIXE
        .iter()
        .find(|p| verb.text.starts_with(*p) && lemma.starts_with(*p))
    else {
        return;
    };
    let base = &lemma[praefix.len()..];
    if base.len() < 4 || !base.ends_with("en") || !verb.text.starts_with(praefix) {
        return;
    }
    let reason_attested = ctx
        .lex
        .analyze(base, false, ctx.region)
        .candidates
        .iter()
        .any(|c| &*c.lemma == base);
    if !reason_attested {
        return;
    }
    let person = (fin.person as char).to_string();
    let Some(stamm) = synth_target(ctx.lex, base, &analyse.tag, &person, fin.number, fin.tense)
    else {
        return;
    };
    let hinweis = format!("{stamm} … {praefix}");
    report(
        ctx,
        "OG-DE-VERB-0021",
        verb.start,
        verb.end,
        vec![Replacement {
            value: hinweis.clone(),
            safety: EditSafety::SuggestOnly,
        }],
        vec![
            ev("verb", verb.text),
            ev("particle", praefix),
            ev("expected", &hinweis),
        ],
    );
}

/// OG-DE-VERB-0022: „er be sucht“ → „er besucht“ (untrennbares Präfix als eigenes Wort vor der finiten Form).
fn untrennbar_getrennt(ctx: &mut Ctx, ws: &[Wd]) {
    for k in 0..ws.len().saturating_sub(1) {
        let p = &ws[k];
        let v = &ws[k + 1];
        // RK24-P15 (Version 2): die Verbform darf dem Lexikon unbekannt sein („be stätigen“ wird „bestätigen“); entscheidend ist,
        // dass die Verbindung aus Präfix und Form eine finite Verbform des Lexikons ist (unten).
        if !unknown(p) || p.first_upper() || v.declared || v.elided || v.number || !klein(v) {
            continue;
        }
        if !UNTRENNBARE_PRAEFIXE.contains(&&*p.lower()) {
            continue;
        }
        let verbunden = format!("{}{}", p.text, v.text);
        let analyse = ctx.lex.analyze(&verbunden, false, ctx.region);
        let passt = analyse
            .candidates
            .iter()
            .any(|c| tags::finite(&c.tag).is_some() && c.lemma.starts_with(p.text));
        if !passt {
            continue;
        }
        report(
            ctx,
            "OG-DE-VERB-0022",
            p.start,
            v.end,
            replacement(verbunden.clone()),
            vec![
                ev("verb", v.text),
                ev("particle", p.text),
                ev("expected", &verbunden),
            ],
        );
    }
}

/// OG-DE-VERB-0023: unmittelbar wiederholtes Hilfs- oder Modalverb („habe habe“): das zweite Wort entfällt.
/// F14-K (version 2): no finding where OG-DE-ORTHO-0017 gives this very pair the finding of release decision 3 (the first form behind an
/// opener; clause::doubled_verb_form_reported on the view `sicht`, whose word `offset` opens the part `ws`): that is the one finding of the
/// place. Rework 1: only there; where OG-DE-ORTHO-0017 does not give it (anything but exactly one blank between the forms, the spellings
/// 1996 and 1901, OG-DE-ORTHO-0017 switched off), this rule reports as before version 2, so that a doubled verb never falls silent.
fn doppelhilfsverb(
    ctx: &mut Ctx,
    seg: &Segmentation,
    ws: &[Wd],
    (sicht, offset): (&SatzView<'_>, usize),
) {
    for k in 0..ws.len().saturating_sub(1) {
        let a = &ws[k];
        let b = &ws[k + 1];
        if a.declared || b.declared || a.text != b.text || !klein(a) || !klein(b) {
            continue;
        }
        if doubled_verb_form_reported(ctx, seg, sicht, offset + k) {
            continue;
        }
        // Lemmaprüfung: „habe“ hat das Lemma „haben“; nur finite Lesarten mit Hilfs- oder Modallemma zählen.
        let hilf = |w: &Wd| {
            w.an.iter().any(|x| {
                tags::finite(&x.tag).is_some() && WIEDERHOLBARE_HILFSVERBEN.contains(&&*x.lemma)
            })
        };
        if !hilf(a) || !hilf(b) {
            continue;
        }
        report(
            ctx,
            "OG-DE-VERB-0023",
            a.end,
            b.end,
            vec![Replacement {
                value: String::new(),
                safety: EditSafety::SingleToken,
            }],
            vec![ev("verb", a.text), ev("verb2", b.text)],
        );
    }
}

/// OG-DE-VERB-0016: Im nachdem-Satz steht das Perfekt, im folgenden Hauptsatz das Präteritum: das Hilfsverb wird Plusquamperfekt.
fn plusquamperfekt_nachdem(ctx: &mut Ctx, sicht: &crate::rules::sicht::SatzView<'_>) {
    let parts = &sicht.parts;
    for ti in 0..parts.len().saturating_sub(1) {
        let a = &parts[ti];
        let b = &parts[ti + 1];
        if a.rede || b.rede || a.boundary != Boundary::Comma {
            continue;
        }
        let wa = sicht.word_range(a);
        let wb = sicht.word_range(b);
        if wa.len() < 3 || wb.len() < 2 || wa[0].lower() != "nachdem" {
            continue;
        }
        let Some(hilf) = wa.last() else { continue };
        let Some(pa) = wa.get(wa.len() - 2) else {
            continue;
        };
        if hilf.declared
            || !hilf
                .an
                .iter()
                .any(|x| tags::finite(&x.tag).is_some_and(|f| f.tense == "PRÄ"))
        {
            continue;
        }
        if !pa
            .an
            .iter()
            .any(|x| x.tag.starts_with("VER:") && x.tag.contains("PA2"))
        {
            continue;
        }
        let Some(ziel) = plusquamperfekt_hilfsverb(hilf.text) else {
            continue;
        };
        // Hauptsatz: das erste finite Verb (Verbzweitstellung) steht im Präteritum.
        let erstes = wb
            .iter()
            .find(|x| x.an.iter().any(|y| tags::finite(&y.tag).is_some()));
        let Some(erstes) = erstes else { continue };
        if !erstes
            .an
            .iter()
            .any(|y| tags::finite(&y.tag).is_some_and(|f| f.tense == "PRT"))
        {
            continue;
        }
        report_k(
            ctx,
            "OG-DE-VERB-0016",
            hilf.start,
            hilf.end,
            replacement(ziel.to_string()),
            vec![
                ev("verb", hilf.text),
                ev("verb2", erstes.text),
                ev("expected", ziel),
            ],
            800,
        );
    }
}

/// Das Wort ist ausschließlich ein Infinitiv: alle Lesarten sind verbal und eine davon ist Infinitiv. Verhindert Fehlzuordnungen
/// wie „einen“ (Infinitiv von einen und Determinativ).
pub(super) fn pure_infinitiv(w: &Wd) -> bool {
    only_verbal(w) && w.an.iter().any(|a| tags::ver_inf(&a.tag))
}

/// Das Wort trägt keine Lesart als Begleiter, Pronomen, Präposition, Konjunktion, Adverb, Adjektiv, Zahlwort oder Substantiv;
/// nur Verblesarten (auch Zusatzlesarten wie ZUS) zählen. Verhindert Verwechslungen wie „einen“ (Verb) mit „einen“ (Artikel).
pub(super) fn only_verbal(w: &Wd) -> bool {
    !w.an.is_empty()
        && !w.an.iter().any(|a| {
            [
                "PRO", "ART", "PRP", "KON", "ADV", "ADJ", "SUB", "NUM", "ZAL", "PA2:",
            ]
            .iter()
            .any(|p| a.tag.starts_with(p))
        })
}

/// Der Satz beginnt mit dem Wort: davor steht nichts oder ein Satzzeichen (keine Elision, keine Verbindung zum Vorlauf).
pub(super) fn start_free(text: &str, start: u32) -> bool {
    let raw = text.get(..start as usize).unwrap_or("");
    // R2-3: a paragraph change (blank line) starts a sentence, also behind a paragraph without final mark ("Kapitel 3"): Live (paragraph alone) and
    // F7 (window with the preceding paragraphs) give the same result, as in QG2/QG3.
    let gap = &raw[raw.trim_end().len()..];
    if gap.matches('\n').count() >= 2 {
        return true;
    }
    let before = raw.trim_end();
    match before.chars().next_back() {
        None => true,
        Some(c) => ".!?;:,–-„“\"(»«".contains(c),
    }
}
