// W7-GrammatikEngine Paket 7b (K65 und K66, Leitfaden PAKET7-LEITFADEN, Abschnitt „Paket 7b“; Katalog RK-G8-004 und RK-G8-012), vorbehaltlich C0.
// Nachrunde (Abnahme Opus, 2026-10-21): beide Regeln sind Hinweise (Art H, Konfidenz 850). Die Regel-IDs sind auf die nächsten freien
// Nummern nach OG-DE-KONTEXT-0044 umbenannt (gl-zusammen hat 0044 durch Paket 5 belegt): „wenn“ statt „ob“ ist OG-DE-KONTEXT-0046,
// „nicht“ statt „kein“ bleibt OG-DE-KONTEXT-0045.
// Regeln:
//   OG-DE-KONTEXT-0046: „wenn“ statt „ob“ in der indirekten Frage nach einem Verb des Wissens oder Fragens (wissen, fragen, prüfen,
//                       überlegen). Befund nur, wenn vor „wenn“ ein Komma steht, im Teilsatz ein finites Verb folgt und im Satz danach kein
//                       weiteres finites Verb kommt (sonst ist „wenn“ eine Bedingung). Ausgenommen sind temporale Verwendungen: iterative
//                       Angaben („immer wenn“, „jedes Mal wenn“, „oft“) und Zeitangaben im Nebensatz („… eilf Uhr schlägt“).
//   OG-DE-KONTEXT-0045: „nicht“ statt „kein“ direkt vor einem Substantiv ohne Artikel („hat nicht Zeit“ wird „hat keine Zeit“). Befund
//                       nur, wenn das Substantiv eindeutig Nominativ oder Akkusativ ist, kein Eigenname, kein Gegensatz folgt („sondern“,
//                       „oder“, „und“, „noch“, „weder“, „vielmehr“) und die Form von „kein“ aus Genus und Numerus eindeutig folgt.
//                       Ausgenommen ist ein Satz, dessen Folgesatz eine Betonung oder einen Kontrast trägt („nicht“, „sondern“, „vielmehr“,
//                       „dagegen“, „eher“, „kein“): parallel gebaute Negation ist Stilmittel.
// Befunde: Hinweise (Art H, Konfidenz 850; die Bedeutung entscheidet). Direkte Rede wird geprüft (Modus P). Lesen: Satzsicht (Wörter mit
// Lesarten und Teilsätzen) und der Text des Folgesatzes.
use super::satz::{finit_verb_form, SentenceView};
use super::Fund;
use crate::contract::EditSafety;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index};

const REGEL_0046: &str = "OG-DE-KONTEXT-0046";
const REGEL_0045: &str = "OG-DE-KONTEXT-0045";
/// Konfidenz beider Regeln: Hinweis (850), weil die Bedeutung entscheidet (Bau-Leitfaden §3: Herabstufung E → E? → H). Temporale
/// Verwendungen von „wenn“ und Kontrastfälle sind ausgenommen (Nachrunde 2026-10-21).
const KONF_0046: u16 = 850;
const KONF_0045: u16 = 850;

/// Verben, nach denen „ob“ in der indirekten Frage steht (Lemma-Liste).
const FRAGE_VERB_0046: &[&str] = &["wissen", "fragen", "prüfen", "überlegen"];
/// Modalverben, die vor dem Frageverb eine Bedingung einleiten („könnte ich wissen, wenn …“).
const MODAL_0046: &[&str] = &[
    "könnte", "könnten", "würde", "würden", "möchte", "möchten", "sollte", "sollten", "dürfte",
    "müsste", "müssten",
];
/// Anreden nach dem Verb („Fragen Sie …“, „Weißt du …“): dann kein Frageverb mit „ob“.
const ANREDE_0046: &[&str] = &["du", "ihr", "sie", "euch"];
/// Konjunktiv-II-Formen im Nebensatz: irreale Bedingung, kein „ob“.
const KONJ2_0046: &[&str] = &[
    "wäre", "wären", "hätte", "hätten", "würde", "würden", "könnte", "könnten", "käme", "kämen",
    "wüsste", "wüssten", "möchte", "sollte", "sollten",
];
/// Iterative Angaben unmittelbar vor „wenn“ („immer wenn“, „jedes Mal wenn“): temporal, nicht „ob“ (Nachrunde 2026-10-21).
const ITERATIV_0046: &[&str] = &[
    "immer",
    "jedes",
    "jeden",
    "jedesmal",
    "jedem",
    "oft",
    "manchmal",
    "stets",
    "regelmäßig",
    "meist",
    "gewöhnlich",
];
/// Zeitangaben im Nebensatz nach „wenn“ („wenn es drüben eilf Uhr schlägt“): temporal, nicht „ob“ (Nachrunde 2026-10-21).
const ZEIT_0046: &[&str] = &[
    "uhr",
    "tag",
    "tage",
    "tagen",
    "jahr",
    "jahre",
    "jahren",
    "stunde",
    "stunden",
    "woche",
    "wochen",
    "monat",
    "monate",
    "zeit",
    "augenblick",
    "moment",
    "morgen",
    "abend",
    "nacht",
    "mittag",
    "heute",
    "gestern",
    "damals",
    "jetzt",
    "sekunde",
    "minute",
    "minuten",
    "sommer",
    "winter",
    "frühling",
    "herbst",
    "frühjahr",
];
/// Wörter, die nach „nicht“ einen Gegensatz oder eine Reihung anzeigen (dann kein Befund von KONTEXT-0045).
const GEGENSATZ_0045: &[&str] = &[
    "sondern", "oder", "und", "noch", "weder", "vielmehr", "aber", "auch", "nur", "bloß",
];
/// Wörter des Folgesatzes, die eine Betonung oder einen Kontrast anzeigen (Nachrunde 2026-10-21): dann kein Befund von KONTEXT-0045.
const KONTRAST_FOLGE_0045: &[&str] = &[
    "nicht", "sondern", "vielmehr", "dagegen", "eher", "kein", "keine", "keinen", "keiner",
    "keinem", "keines",
];

/// Vorfilter der Familie für diesen Satz: „wenn“ oder „nicht“ kommen im Satz vor.
pub fn prefilter(text: &str, satz_start: usize, satz_end: usize) -> bool {
    text.get(satz_start..satz_end)
        .is_some_and(|t| t.contains("wenn") || t.contains("nicht"))
}

/// Der Text des Folgesatzes nach dem Satzende an der Byte-Position `ende`: führende Satzzeichen und Leerraum übersprungen, bis zum
/// nächsten Satzzeichen, Zeilenende oder höchstens 300 Zeichen (Nachrunde 2026-10-21).
pub fn folgesatz(text: &str, ende: usize) -> &str {
    let Some(rest) = text.get(ende..) else {
        return "";
    };
    let rest = rest.trim_start_matches(|c: char| {
        c.is_whitespace()
            || matches!(
                c,
                '.' | '!'
                    | '?'
                    | '…'
                    | '“'
                    | '”'
                    | '"'
                    | '„'
                    | '»'
                    | '«'
                    | '‚'
                    | '‘'
                    | '’'
                    | ')'
                    | ']'
            )
    });
    let mut cut = rest.len();
    for (counter, (i, c)) in rest.char_indices().enumerate() {
        if counter >= 300 || matches!(c, '.' | '!' | '?' | '…' | '\n') {
            cut = i;
            break;
        }
    }
    &rest[..cut]
}

/// Der Folgesatz trägt eine Betonung oder einen Kontrast (Wortliste KONTRAST_FOLGE_0045).
fn folge_betont(sequence: &str) -> bool {
    sequence
        .split(|c: char| !c.is_alphabetic())
        .any(|w| KONTRAST_FOLGE_0045.contains(&w.to_lowercase().as_str()))
}

/// Hat der Text unmittelbar vor der Position ein Komma (Leerraum dazwischen erlaubt)?
fn komma_before(text: &str, pos: usize) -> bool {
    text.get(..pos)
        .is_some_and(|t| t.trim_end_matches([' ', '\u{a0}']).ends_with(','))
}

/// Wort mit einer Lesart des Lemmas aus der Liste: Verb, Partizip oder Adjektiv („überlegt“ ist im Lexikon oft ein Adjektiv).
fn fragev(w: &Wd) -> bool {
    !w.declared
        && w.an.iter().any(|a| {
            (a.tag.starts_with("VER") || a.tag.starts_with("PA2") || a.tag.starts_with("ADJ"))
                && FRAGE_VERB_0046.contains(&a.lemma.as_ref())
        })
}

/// Regel OG-DE-KONTEXT-0046: „wenn“ nach Komma in der indirekten Frage nach einem Frageverb, Nebensatz mit finitem Verb, kein
/// Hauptsatz danach, keine temporale Verwendung.
pub fn check_ob_if(text: &str, s: &SentenceView, out: &mut Vec<Fund>) {
    let Some(r) = rule_index(REGEL_0046) else {
        return;
    };
    for i in 0..s.worte.len() {
        let w = s.worte[i].wd;
        if w.declared
            || w.lower().as_ref() != "wenn"
            || !w.an.iter().any(|a| a.tag.starts_with("KON"))
        {
            continue;
        }
        if !komma_before(text, w.start as usize) {
            continue;
        }
        // „wenn“ direkt vor einem finiten Verb (Verbzweit: „wenn sahst du …“) gehört zu KONTEXT-0007, nicht hierher (Doppelbefund).
        if s.worte.get(i + 1).is_some_and(|x| finit_verb_form(x.wd)) {
            continue;
        }
        // Das nächste Verb vor „wenn“ ist das Frageverb (kein Imperativ), und dazwischen steht weder eine Unterordnung noch ein
        // finites Verb: „wenn“ hängt dann vom Frageverb ab (Befund 2026-10-21).
        let from = i.saturating_sub(8);
        let Some(k) =
            (from..i).rev().find(|&k| {
                s.worte[k].wd.an.iter().any(|a| {
                    a.tag.starts_with("VER") || FRAGE_VERB_0046.contains(&a.lemma.as_ref())
                })
            })
        else {
            continue;
        };
        // Ausschlüsse: Verb am Satzanfang (Imperativ, Frage); Modalverb davor (irreale Bedingung); Anrede direkt nach dem Verb („Fragen
        // Sie … , wenn“, „Weißt du noch, wenn“); Konjunktiv II im Nebensatz (Bedingung).
        if k == 0 || (k >= 1 && MODAL_0046.contains(&s.worte[k - 1].wd.lower().as_ref())) {
            continue;
        }
        if s.worte.get(k + 1..k + 2).is_some_and(|f| {
            f.iter()
                .any(|x| ANREDE_0046.contains(&x.wd.lower().as_ref()))
        }) {
            continue;
        }
        let t = s.worte[i].part;
        if s.worte[i + 1..]
            .iter()
            .take_while(|x| x.part == t)
            .any(|x| KONJ2_0046.contains(&x.wd.lower().as_ref()))
        {
            continue;
        }
        // Temporale Verwendung (Nachrunde 2026-10-21): iterative Angabe unmittelbar vor „wenn“ („immer wenn“, „jedes Mal wenn“,
        // „jeden Tag, wenn“) oder Zeitangabe im Nebensatz. Ein Adverb vor dem Frageverb („manchmal frage ich mich, wenn …“) schließt
        // nicht aus, weil „wenn“ dort die indirekte Frage einleitet.
        if s.worte[i.saturating_sub(2)..i]
            .iter()
            .any(|x| ITERATIV_0046.contains(&x.wd.lower().as_ref()))
            || s.worte[i + 1..]
                .iter()
                .take_while(|x| x.part == t)
                .any(|x| ZEIT_0046.contains(&x.wd.lower().as_ref()))
        {
            continue;
        }
        // Nur reine Imperative schließen aus („Frage nicht nach Eltern, wenn …“); „fragt“ hat auch eine Indikativlesart.
        let only_imperativ = s.worte[k]
            .wd
            .an
            .iter()
            .filter(|a| a.tag.starts_with("VER"))
            .all(|a| a.tag.contains(":IMP"));
        if !fragev(s.worte[k].wd) || only_imperativ {
            continue;
        }
        if s.worte[k + 1..i].iter().any(|x| {
            finit_verb_form(x.wd)
                || x.wd
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("KON") && !a.tag.starts_with("KON:NEB"))
        }) {
            continue;
        }
        // Der Nebensatz ab „wenn“ hat ein finites Verb, und nach ihm folgt im Satz kein weiteres finites Verb (kein Hauptsatz; sonst
        // ist „wenn“ eine Bedingung). Aufzählungen des Nebensatzes („…, kämpft, dient oder …“) bleiben so erfasst.
        if s.teile.get(t).is_none() {
            continue;
        }
        let folge = &s.worte[i + 1..];
        if !folge
            .iter()
            .take_while(|x| x.part == t)
            .any(|x| finit_verb_form(x.wd))
        {
            continue;
        }
        if s.worte.iter().any(|x| x.part > t && finit_verb_form(x.wd)) {
            continue;
        }
        out.push((
            crate::rules::Finding {
                rule: r,
                start: w.start,
                end: w.end,
                insertion: crate::rules::NO_INSERTION,
                related: Vec::new(),
                repl: vec![crate::contract::Replacement {
                    value: "ob".to_string(),
                    safety: EditSafety::SingleToken,
                }],
                konfidenz: KONF_0046,
                evidence: vec![
                    ev("anchor", w.text),
                    ev("expected", "ob"),
                    ev("structure", "indirekte-frage"),
                    ev("bedeutung", "offen"),
                ],
            },
            crate::contract::Kind::Hint,
        ));
    }
}

/// Form von „kein“ für ein Substantiv ohne Artikel, nur bei eindeutigem Nominativ oder Akkusativ.
fn no_form(w: &Wd) -> Option<&'static str> {
    let mut forms: Vec<&'static str> = Vec::new();
    for a in w.an.iter().filter(|a| a.tag.starts_with("SUB")) {
        let parts: Vec<&str> = a.tag.split(':').collect();
        let case = parts.get(1).copied()?;
        let numerus = parts.get(2).copied().unwrap_or("");
        let genus = parts.get(3).copied().unwrap_or("");
        // Lesarten mit Dativ oder Genitiv bleiben außen vor (der Satz verlangt hier Nominativ oder Akkusativ).
        let form: &'static str = match (case, numerus, genus) {
            (_, "PLU", _) if case == "NOM" || case == "AKK" => "keine",
            ("NOM" | "AKK", "SIN", "FEM") => "keine",
            ("NOM" | "AKK", "SIN", "NEU") => "kein",
            ("NOM", "SIN", "MAS") => "kein",
            ("AKK", "SIN", "MAS") => "keinen",
            _ => continue,
        };
        if !forms.contains(&form) {
            forms.push(form);
        }
    }
    if forms.len() == 1 {
        Some(forms[0])
    } else {
        None
    }
}

/// Regel OG-DE-KONTEXT-0045: „nicht“ direkt vor einem Substantiv ohne Artikel nach einer finiten Verbform oder Kopula. `folge`: Text
/// des Folgesatzes (Betonung oder Kontrast dort: kein Befund, Nachrunde 2026-10-21).
pub fn check_not_no(text: &str, folge: &str, s: &SentenceView, out: &mut Vec<Fund>) {
    let Some(r) = rule_index(REGEL_0045) else {
        return;
    };
    if folge_betont(folge) {
        return;
    }
    for i in 1..s.worte.len().saturating_sub(1) {
        let (n, nomen) = (s.worte[i].wd, s.worte[i + 1].wd);
        if n.declared || n.lower().as_ref() != "nicht" || nomen.declared || !nomen.first_upper() {
            continue;
        }
        // „nicht, Herr …“ (Komma dazwischen, Anrede) und „nicht genug …“ (Gradangabe) sind keine Nominalgruppe nach „nicht“.
        if text.get(n.end as usize..nomen.start as usize) != Some(" ")
            || s.worte
                .get(i + 2)
                .is_some_and(|x| x.wd.lower().as_ref() == "genug")
        {
            continue;
        }
        if !nomen.an.iter().any(|a| a.tag.starts_with("SUB"))
            || nomen.an.iter().any(|a| a.tag.starts_with("EIG"))
        {
            continue;
        }
        // Vor „nicht“ eine finite Verbform oder die Kopula; keine Nominalgruppe davor (kein Artikel zwischen Verb und „nicht“).
        if !finit_verb_form(s.worte[i - 1].wd) {
            continue;
        }
        // Nach dem Nomen kein Gegensatz oder keine Reihung.
        if s.worte[i + 2..]
            .iter()
            .take(4)
            .any(|x| GEGENSATZ_0045.contains(&x.wd.lower().as_ref()))
        {
            continue;
        }
        // Idiom „nicht Recht haben“ (Adverb „recht“ in Großschreibung): kein Befund.
        if nomen.text == "Recht" {
            continue;
        }
        let Some(form) = no_form(nomen) else {
            continue;
        };
        out.push((
            crate::rules::Finding {
                rule: r,
                start: n.start,
                end: n.end,
                insertion: crate::rules::NO_INSERTION,
                related: Vec::new(),
                repl: vec![crate::contract::Replacement {
                    value: form.to_string(),
                    safety: EditSafety::SingleToken,
                }],
                konfidenz: KONF_0045,
                evidence: vec![
                    ev("anchor", n.text),
                    ev("expected", form),
                    ev("structure", "kein-nomen"),
                    ev("bedeutung", "offen"),
                ],
            },
            crate::contract::Kind::Hint,
        ));
    }
}
