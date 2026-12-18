// W7-GrammatikEngine: Kongruenzregeln DB-DE-AGREE-0001..0003 (Owner Paket D), vorbehaltlich C0.
// Nachbildung von agreement() in language-engine/german-syntax.mjs. Befundanker ist das Verb (JS push(id, verb, …)),
// Bezug (related) das Subjekt bzw. das erste Verb, Ersatz je Form SingleToken (contract.rs EditSafety).
// Komplexitaet je Teilsatz: O(w * f) mit w Woertern und f Formen je Synthese (<= 16); Schleifen sind durch 5, 6 bzw.
// die Satzlaenge begrenzt.
use super::clause::{clearly_finite, main_clause_len, takes_infinitive};
use super::families::copula::{copula_answer, CopulaAnswer, CopulaClause};
use super::families::verb_g3::gross_like;
use super::morph::{
    archaische_form, conjunct_ok, inflect, np_number, preferred_tense, pron_entry,
    subject_after_verb, PronEntry,
};
use super::tags::{
    any_prefix, determiner_like, finite, personal_subject_ci, subject_pron_ci, ver_inf,
};
use super::words::{fin_list, number_is, person_is, An, Wd};
use super::{ev, Ctx, Finding, NO_INSERTION, R_AGREE1, R_AGREE2, R_AGREE3};
use crate::contract::{Boundary, EditSafety, Kind, Lexicon, Replacement};

/// Konfidenzen der JS-Referenz (Tausendstel): AGREE-0001 Satzanfang 0,9; Koordination 0,82; AGREE-0002 0,88; AGREE-0003 0,84.
/// Die Werte sind Teil der Paritaet mit der JS-Referenz (Sicherheitsklasse wird verglichen) und bleiben unveraendert.
const KONF_AGREE1: u16 = 900;
/// F5c: a likely error at the sentence start (a bare singular predicative behind a numeral-led group, C2).
const KONF_AGREE1_LIKELY: u16 = 850;
/// GLP4-004: Koordination „NP und NP“ mit Singular. Sicherer Teilzweig 900 (koordination_sicher); der Rest ist Hinweis, Konfidenz 820.
const KONF_AGREE1_KOORDINATION: u16 = 820;
// PRUEFLISTE: GLP4-001 (AGREE-0002, Konfidenz 880 unveraendert; Mundart, Praeteritum-Apokope und Gegenfaelle im Roman).
const KONF_AGREE2: u16 = 880;
// PRUEFLISTE: GLP4-002 (AGREE-0003, Konfidenz 840 unveraendert; eigenes Subjekt nach dem zweiten Verb und Nebensatzgrenzen).
const KONF_AGREE3: u16 = 840;

/// Befund mit Ersatz SingleToken am Verbspan (JS: push(id, verb, msg, fix, confidence)).
fn kongruenz(
    ctx: &mut Ctx,
    rule: u16,
    verb: &Wd,
    related: (u32, u32),
    fix: &[String],
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    let replacements = fix
        .iter()
        .map(|v| Replacement {
            value: v.clone(),
            safety: EditSafety::SingleToken,
        })
        .collect();
    ctx.push(Finding {
        rule,
        start: verb.start,
        end: verb.end,
        insertion: NO_INSERTION,
        related: vec![related],
        repl: replacements,
        konfidenz: konf,
        evidence,
    });
}

/// GLP4-004 (Entscheidung 2): Befund wie kongruenz(), jedoch als Hinweis (Kind::Hint). Die Lesart als Einheit ist möglich;
/// nur die Bedeutung entscheidet. Ersatz und Konfidenz bleiben gleich (Paritaet mit der JS-Referenz).
fn kongruenz_hint(
    ctx: &mut Ctx,
    rule: u16,
    verb: &Wd,
    related: (u32, u32),
    fix: &[String],
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    let replacements = fix
        .iter()
        .map(|v| Replacement {
            value: v.clone(),
            safety: EditSafety::SingleToken,
        })
        .collect();
    ctx.push_with_kind(
        Finding {
            rule,
            start: verb.start,
            end: verb.end,
            insertion: NO_INSERTION,
            related: vec![related],
            repl: replacements,
            konfidenz: konf,
            evidence,
        },
        Kind::Hint,
    );
}

/// Runde 2: Zwischen zwei Byte-Positionen steht nur Leerraum (kein Komma, keine Anführung, kein Wort).
fn empty_between(text: &str, from: u32, to: u32) -> bool {
    let (a, b) = if from <= to { (from, to) } else { (to, from) };
    text.get(a as usize..b as usize)
        .is_some_and(|z| z.trim().is_empty())
}

/// Runde 2: Zwischen einem Pronomen und einem Verb steht nur Leerraum (Verb vor oder nach dem Pronomen).
fn between_empty(text: &str, pron: &Wd, verb: &Wd) -> bool {
    empty_between(text, pron.end, verb.start) || empty_between(text, verb.end, pron.start)
}

/// Runde 2 (GLP4-001): Präteritum-Apokope. Die Verbform + e ist eine Präteritumform der 1. oder 3. Person Singular des Verbs.
/// Solche Formen (fühlt, wollt, merkt) sind Mundart- oder Archaismusfälle und nie sicher.
fn apokope(lex: &dyn Lexicon, fin: &[&An], form: &str) -> bool {
    // „sein“ hat im Präteritum „war“; „ist“ ist nie eine Apokope (und die Lexik muss dafür keine Abfrage beantworten).
    if fin.iter().any(|a| &*a.lemma == "sein") {
        return false;
    }
    let target = format!("{form}e");
    // Präteritum und Konjunktiv II (müßt → müßte): beide Zeiten können apokopiert sein.
    ["1", "3"].iter().any(|p| {
        ["PRT", "KJ2"]
            .iter()
            .any(|z| inflect(lex, fin, p, "SIN", Some(z)).contains(&target))
    })
}

/// Runde 3 (AGREE-0002): Die Verbform ist die Apokope einer Konjunktiv-II-Form der Person und des Numerus des Pronomens und von
/// der Präteritumform verschieden (müßt → müßte, könnt → könnte). „wollt“ gleicht Präteritum und Konjunktiv II („wollte“); dort
/// bleibt es bei der Präteritum-Apokope (Befund, Prüfliste).
fn kj2_apokope_passt(
    lex: &dyn Lexicon,
    fin: &[&An],
    form: &str,
    person: &str,
    numer: &str,
) -> bool {
    // Nur Modalverben mit Umlaut im Konjunktiv II (müßte, könnte, sollte, dürfte, möchte, müsste) bilden solche Apokopen.
    const MODAL: [&str; 6] = ["müssen", "können", "sollen", "dürfen", "mögen", "wollen"];
    if !fin.iter().any(|a| MODAL.contains(&&*a.lemma)) {
        return false;
    }
    let ziel = format!("{form}e");
    let kj2 = inflect(lex, fin, person, numer, Some("KJ2")).contains(&ziel);
    let prt = inflect(lex, fin, person, numer, Some("PRT")).contains(&ziel);
    kj2 && !prt
}

/// Runde 3 (AGREE-0002): Der Teilsatz beginnt mit einem Imperativ (Anrede an eine oder mehrere Personen), das Verb steht danach
/// („Vergesset …, denket ich …“). Imperative mitten im Teilsatz („er schlaft und bellt“) zählen nicht.
fn imperativ_im_teilsatz(words: &[Wd], verb: usize) -> bool {
    verb != 0
        && words
            .first()
            .is_some_and(|x| !x.an.is_empty() && x.an.iter().all(|a| a.tag.contains("IMP")))
}

/// Runde 3 (AGREE-0003): Eine unterordnende Konjunktion steht vor dem ersten Verb (im Teilsatz oder in früheren Teilsätzen des
/// Satzes). Dann kann das zweite Verb zum übergeordneten Satz gehören („daß wir … anlangten und ließ mich …“, „wenn du …, deine
/// Martha liege … und darfst …“); die Zuordnung zum Subjekt des ersten Verbs ist unsicher. Im selben Teilsatz zählt „da“ nicht
/// (adverbiales „Da blieben Sie stehen und macht Ärger“).
fn unterordnung_vor(earlier: &[&Wd], before: &[Wd]) -> bool {
    const UNTERORDNUNG: [&str; 22] = [
        "daß", "dass", "weil", "wenn", "ob", "als", "da", "obwohl", "obgleich", "damit", "sobald",
        "nachdem", "bevor", "während", "indem", "falls", "sofern", "zumal", "solange", "ehe",
        "sodaß", "sodass",
    ];
    earlier
        .iter()
        .any(|w| UNTERORDNUNG.contains(&w.lower().as_ref()))
        || before
            .iter()
            .any(|w| w.lower() != "da" && UNTERORDNUNG.contains(&w.lower().as_ref()))
}

/// Runde 2 (AGREE-0001): Die Wortfolge beginnt am Satzanfang (vor ihr steht Satzzeichen, Doppelpunkt, Anführung oder Textbeginn),
/// nicht nach einer Präposition oder Konjunktion („… in die Augen traten“).
fn satzbeginn(text: &str, start: u32) -> bool {
    let vor = text.get(..start as usize).unwrap_or("").trim_end();
    vor.is_empty() || vor.ends_with(['.', '!', '?', ':', ';', '–', '—', '"', '„', '“', '(', ','])
}

/// Runde 2 (AGREE-0002): Im Teilsatz steht eine Imperativform oder eine zweite Person Plural (Anrede an mehrere Personen), dann ist
/// ich/du neben einem Verb kein sicherer Subjektfehler („vergesset …, denket ich …“).
fn anrede_im_teilsatz(words: &[Wd], pron: usize, verb: usize) -> bool {
    words.iter().enumerate().any(|(j, x)| {
        j != pron
            && j != verb
            && x.an.iter().any(|a| {
                a.tag.contains("IMP")
                    || finite(&a.tag).is_some_and(|f| f.person == b'2' && f.number == "PLU")
            })
    })
}

/// Runde 2 (AGREE-0001 Satzanfang): sichere Subjektlage. Kein Komma zwischen Nomen und Verb, kein Komma unmittelbar nach dem
/// Verb (Ellipse oder untergeordnete Fortsetzung), kein großgeschriebenes Wort und keine Elision (’ oder ') im Teilsatz nach dem
/// Verb (vorangestelltes Objekt, späterer Eigenname oder Subjekt wie „s’“), und das Nomen ist keine veraltete Form (archaische_form).
fn satzanfang_certain(ctx: &Ctx, words: &[Wd], n: usize, wn: &Wd, verb: &Wd) -> bool {
    if !empty_between(ctx.text, wn.end, verb.start) {
        return false;
    }
    // Der Abschnitt endet unmittelbar nach dem Verb ohne Satzschlusszeichen (z. B. „Der Direktor sind“ am Absatzende, Fortsetzung im
    // nächsten Absatz): ob ein Subjekt folgt, ist nicht erkennbar; kein sicherer Befund. Mit Satzzeichen („Die Kinder spielt.“) bleibt er.
    let after_verb = ctx.text.get(verb.end as usize..).unwrap_or("").trim_start();
    if words.len() <= n + 2 && !after_verb.starts_with(['.', '!', '?', ';', ':', ',']) {
        return false;
    }
    // Koordinierte Subjekt-NP („Graf Nepomuk und der Fürst traten …“): der Plural ist richtig, kein Befund des Einzel-Nomens.
    if words[..=n]
        .iter()
        .any(|x| matches!(x.text, "und" | "oder" | "sowie"))
    {
        return false;
    }
    // Substantiviertes Adjektiv („Andere traten hinzu“): Die Lexik führt den Numerus nicht eindeutig, kein sicherer Befund.
    if wn.an.iter().any(|a| a.tag.contains("ADJ")) {
        return false;
    }
    let after = ctx.text.get(verb.end as usize..).unwrap_or("");
    if after.trim_start().starts_with(',') {
        return false;
    }
    // Ein großgeschriebenes Wort nach dem Verb ist nur dann bedenklich, wenn es ein Eigenname oder ein Nominativ sein kann (Subjekt);
    // Substantive in Präpositionalphrasen („zum Tor“) bleiben unberührt.
    // Verdacht nur, wenn alle Lesarten Nominativ oder Eigenname sind (eine Dativ- oder Akkusativlesart entlastet das Wort).
    // Ein unbekanntes großgeschriebenes Wort (ohne Lesart) kann ein Eigenname sein und zählt als Verdacht.
    let subjektverdacht = |x: &Wd| {
        x.first_upper()
            && (x.an.is_empty()
                || x.an
                    .iter()
                    .all(|a| a.tag.contains("NOM") || a.tag.starts_with("EIG")))
    };
    if words[n + 2..]
        .iter()
        .any(|x| subjektverdacht(x) || x.elided || x.text.contains(['’', '\'']))
    {
        return false;
    }
    // Personalpronomen nach dem Verb: „Der Direktor sind Sie ja selber“ folgt der Prädikatsattraktion (das Verb richtet sich nach dem
    // Pronomen im Prädikat, Fehlalarm der Messung im Stechlin). Ohne eindeutige Subjektlage kein sicherer Befund.
    if words[n + 2..].iter().any(|x| {
        matches!(
            x.lower().as_ref(),
            "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr"
        )
    }) {
        return false;
    }
    !archaische_form(wn.text)
}

/// Runde 2 (AGREE-0003, GLP4-002): „Er lachte und weinten“. Das erste Verb folgt unmittelbar auf ein Subjektpronomen im Satzanfang
/// (er, ich, du), das zu seiner Person und Zahl passt; das zweite Verb folgt unmittelbar auf „und“; zwischen den Teilen steht
/// nur Leerraum; kein Subjekt folgt dem zweiten Verb.
fn agree3_certain(text: &str, words: &[Wd], i: usize, v1i: usize, v2: &Wd, fin1: &[&An]) -> bool {
    if v1i != 1 || i != 2 || words.len() < 4 {
        return false;
    }
    let s = &words[0];
    let (pers, nu) = match s.lower().as_ref() {
        "er" => (b'3', "SIN"),
        "ich" => (b'1', "SIN"),
        "du" => (b'2', "SIN"),
        _ => return false,
    };
    if !fin1.iter().any(|a| person_is(a, pers) && number_is(a, nu)) {
        return false;
    }
    empty_between(text, s.end, words[1].start)
        && empty_between(text, words[1].end, words[2].start)
        && empty_between(text, words[2].end, v2.start)
        && !subject_after_verb(&words[i + 2..])
}

/// JS agreement(words, sentenceStart, previousBoundary, push, isQuestion). Runde 3: `earlier` sind die Wörter früherer Teilsätze
/// desselben Satzes (für die Teilsatzgrenze bei AGREE-0003). F5c: `behind_insertion` are the words behind an insertion right
/// behind this part (copula check of AGREE-0001).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one clause check, as in comma::check_clause; F9-DE K1-2 adds the seit clause"
)]
pub fn agreement(
    ctx: &mut Ctx,
    words: &[Wd],
    earlier: &[&Wd],
    sentence_start: bool,
    prev: Boundary,
    is_question: bool,
    behind_insertion: &[Wd],
    seit_clause: bool,
) {
    if words.is_empty() {
        return;
    }
    if sentence_start || prev == Boundary::Colon || prev == Boundary::Quote {
        // NN-K (AGREE-0001 Regelversion 3): Eine eindeutige Subjunktion hinter dem finiten Verb schließt den Hauptsatz ab, auch ohne
        // Komma („Die Kinder läuft heim weil es regnet“). Der Nebensatz zählt dann nicht als Fortsetzung des Hauptsatzes
        // (Subjekt nach dem Verb, zweites Finitum, Pronomen), wie bei einem gesetzten Komma.
        let main = words.get(..main_clause_len(words)).unwrap_or(words);
        // The insertion follows the main clause only when the main clause is the whole part.
        let behind = if main.len() == words.len() {
            behind_insertion
        } else {
            &[]
        };
        agree1_satzanfang(ctx, main, is_question, behind);
        agree1_koordination(ctx, main, is_question);
    }
    agree2_pronomen(ctx, words, sentence_start, prev, seit_clause);
    agree3_verben(ctx, words, earlier);
}

/// DB-DE-AGREE-0001: [Det] [Adj]* Nomen + finites Verb am Teilsatzanfang.
fn agree1_satzanfang(ctx: &mut Ctx, words: &[Wd], is_question: bool, behind_insertion: &[Wd]) {
    let limit = words.len().saturating_sub(1).min(5);
    for n in 0..limit {
        let Some(wn) = words.get(n) else { break };
        if !wn.first_upper()
            || (n > 0
                && !words[..n].iter().all(|x| {
                    x.has_tag(|t| any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "PRO:IND", "ADJ"]))
                }))
        {
            continue;
        }
        if !wn.has_tag(|t| t.starts_with("SUB:NOM")) {
            continue;
        }
        let np = &words[..=n];
        let Some(verb) = words.get(n + 1) else { break };
        if !clearly_finite(verb) || verb.first_upper() {
            break;
        }
        let number = match np_number(np) {
            Some(x) if !verb.elided => x,
            _ => break,
        };
        let fin = fin_list(verb);
        if !fin.iter().any(|a| person_is(a, b'3')) {
            break;
        }
        if fin
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, number))
        {
            break;
        }
        // F5c (rule version 5): the copula answers first (families/copula.rs). A plural copula with a predicative group in the
        // plural agrees („Der Grund waren hohe Kosten.“, also behind an insertion). The narrow error frame of the singular
        // copula (section 2 (b)) is reported by OG-DE-KONGRUENZ-0029 alone, which runs after this rule and steps back where a
        // finding stands at the verb: so a verdict of the base keeps its rule and its level.
        let copula = copula_answer(&CopulaClause {
            text: ctx.text,
            words,
            verb: n + 1,
            subject_from: 0,
            subject_to: n + 1,
            behind_insertion,
            further_group_behind_verb: false,
        });
        if copula == CopulaAnswer::Agrees {
            break;
        }
        if subject_after_verb(&words[n + 2..]) || is_question {
            break;
        }
        let likely = copula == CopulaAnswer::LikelyAtMost;
        let fix = inflect(ctx.lex, &fin, "3", number, preferred_tense(&fin));
        let Some(erste) = fix.first() else { break };
        let subjekt = np.iter().map(|x| x.text).collect::<Vec<_>>().join(" ");
        let evidence = vec![
            ev("subject", &subjekt),
            ev("verb", verb.text),
            ev("number", number),
            ev("person", "3"),
            ev("expected", erste),
        ];
        // Runde 2 (GLP4-Befund-Bedingung, Gegenfälle und Roman): Der Satzanfangsbefund braucht eine sichere Subjektlage (kein Komma
        // zwischen Subjekt und Verb oder danach, kein großgeschriebenes Wort und keine Elision nach dem Verb, Nomen in Normform).
        // Sonst kein Befund: Die Erkennung ist in diesem Fall unsicher, eine Anzeige entfällt.
        if !satzanfang_certain(ctx, words, n, wn, verb) || !satzbeginn(ctx.text, words[0].start) {
            break;
        }
        // GL-5 (Glossar 07.41, A-H): Kollektiva wie „Mannschaft“ dürfen nach der Sinnkongruenz im Plural stehen. Die Wahl
        // entscheidet die Bedeutung; deshalb ist der Befund ein Hinweis (Art hint, Konfidenz 820), kein sicherer Fehler (G24).
        if KOLLEKTIVA.contains(&wn.lower().as_ref()) {
            let mut kollektiv = evidence;
            kollektiv.push(ev("structure", "kollektiv"));
            kongruenz_hint(
                ctx,
                R_AGREE1,
                verb,
                (words[0].start, wn.end),
                &fix,
                KONF_AGREE1_KOORDINATION,
                kollektiv,
            );
        } else {
            kongruenz(
                ctx,
                R_AGREE1,
                verb,
                (words[0].start, wn.end),
                &fix,
                if likely {
                    KONF_AGREE1_LIKELY
                } else {
                    KONF_AGREE1
                },
                evidence,
            );
        }
        break;
    }
}

/// Kollektiva (Sammelbegriffe) für den Hinweis bei Kongruenz mit Singular oder Plural (GL-5, Glossar 07.41), kleingeschrieben.
const KOLLEKTIVA: &[&str] = &[
    "belegschaft",
    "bevölkerung",
    "elternschaft",
    "familie",
    "firma",
    "gefolgschaft",
    "gemeinde",
    "gesellschaft",
    "gruppe",
    "kommission",
    "kundschaft",
    "lehrerschaft",
    "menge",
    "mannschaft",
    "mehrheit",
    "minderheit",
    "partei",
    "polizei",
    "regierung",
    "schar",
    "studentenschaft",
    "truppe",
    "herde",
    "klasse",
    "armee",
    "jugend",
];

/// DB-DE-AGREE-0001 (koordiniertes Subjekt "NP und NP" mit 3. Person Singular -> Plural). Nicht bei jed-/kein-/manch-.
fn agree1_koordination(ctx: &mut Ctx, words: &[Wd], is_question: bool) {
    let Some(and) = (1..words.len().min(5)).find(|&k| words[k].text == "und") else {
        return;
    };
    let hi = words.len().saturating_sub(1).min(and + 6);
    for end in (and + 2)..hi {
        let verb = &words[end];
        if !clearly_finite(verb) || verb.first_upper() {
            continue;
        }
        if !conjunct_ok(words, 0, and)
            || !conjunct_ok(words, and + 1, end)
            || is_question
            || verb.elided
        {
            break;
        }
        let fin = fin_list(verb);
        let any_3sin = fin
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, "SIN"));
        let all_3sin = fin
            .iter()
            .all(|a| person_is(a, b'3') && number_is(a, "SIN"));
        if !all_3sin && !any_3sin {
            break;
        }
        if fin
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, "PLU"))
            || subject_after_verb(&words[end + 1..])
        {
            break;
        }
        let fix = inflect(ctx.lex, &fin, "3", "PLU", preferred_tense(&fin));
        if !fix.is_empty() {
            let related = (words[0].start, words[end - 1].end);
            let evidence = vec![
                ev("conjunction", "und"),
                ev("verb", verb.text),
                ev("number", "PLU"),
                ev("person", "3"),
                ev("expected", &fix[0]),
            ];
            if koordination_certain(ctx.text, words, and, end, &fin) {
                kongruenz(ctx, R_AGREE1, verb, related, &fix, KONF_AGREE1, evidence);
            } else {
                kongruenz_hint(
                    ctx,
                    R_AGREE1,
                    verb,
                    related,
                    &fix,
                    KONF_AGREE1_KOORDINATION,
                    evidence,
                );
            }
        }
        break;
    }
}

/// GLP4-004 (Runde 2, sicherer Teilzweig, 900): „Der Mann und die Frau kommt“. Jedes Konjunkt hat einen eigenen Artikel
/// (zwei Bezugsgrößen), sein Kopf ist ein Nomen im Nominativ Singular mit genau einem Genus, die Genera sind verschieden,
/// zwischen den Teilen steht nur Leerraum (kein Komma), und das Verb ist nur 3. Person Singular. Einheitslesarten ohne
/// zweiten Artikel („Sorge und Bangen“, „Sein Haar und Bart“) bleiben beim Hinweis (820, Kennung GLP4-004).
fn koordination_certain(text: &str, words: &[Wd], und: usize, end: usize, fin: &[&An]) -> bool {
    let erster = &words[..und];
    let second = &words[und + 1..end];
    if erster.len() < 2 || second.len() < 2 {
        return false;
    }
    let artikel = |part: &[Wd]| {
        part.first()
            .is_some_and(|x| x.has_tag(|t| t.starts_with("ART:")))
    };
    if !artikel(erster) || !artikel(second) {
        return false;
    }
    let (Some(kopf1), Some(kopf2)) = (erster.last(), second.last()) else {
        return false;
    };
    let genus = |head: &Wd| -> Option<String> {
        if head.declared || head.has_tag(|t| any_prefix(t, &["ADJ", "EIG", "VER"])) {
            return None;
        }
        let mut gen: Vec<String> = head
            .an
            .iter()
            .filter(|a| any_prefix(&a.tag, &["SUB:NOM:SIN:"]))
            .map(|a| a.tag.split(':').nth(3).unwrap_or("").to_string())
            .collect();
        gen.sort();
        gen.dedup();
        match gen.as_slice() {
            [g] if matches!(g.as_str(), "MAS" | "FEM" | "NEU") => Some(g.clone()),
            _ => None,
        }
    };
    let (Some(g1), Some(g2)) = (genus(kopf1), genus(kopf2)) else {
        return false;
    };
    let and_word = &words[und];
    g1 != g2
        && empty_between(text, kopf1.end, and_word.start)
        && empty_between(text, and_word.end, second[0].start)
        && fin
            .iter()
            .any(|a| person_is(a, b'3') && number_is(a, "SIN"))
}

/// DB-DE-AGREE-0002: ich/du/er/wir/ihr direkt vor oder nach einem eindeutig finiten Verb. Der Objektprototyp-Schluessel
/// ("constructor", "__proto__") ist in JS truthy, liefert aber keine Person; er erzeugt keinen Befund (PronEntry::Bogus).
/// F9-DE K1-2: `seit_clause` (clause::seit_clause): the part opens with „seid“ before the pronoun as a seit clause, which
/// OG-DE-KONTEXT-0004 reports; the pair „verb at 0, pronoun at 1“ gives no finding then.
fn agree2_pronomen(
    ctx: &mut Ctx,
    words: &[Wd],
    sentence_start: bool,
    prev: Boundary,
    seit_clause: bool,
) {
    for i in 0..words.len() {
        let w = &words[i];
        if w.declared {
            continue;
        }
        let lw = w.lower();
        let (pers, numer) = match pron_entry(&lw) {
            Some(PronEntry::Spec(p, n)) => (p, n),
            Some(PronEntry::Bogus) | None => continue,
        };
        // "ihr" ist auch Possessiv und Dativpronomen: nur satzinitial vor einem kleingeschriebenen Verb.
        if lw == "ihr"
            && (i != 0
                || words.get(1).is_none_or(|x| x.first_upper())
                || words
                    .iter()
                    .skip(2)
                    .take(2)
                    .any(|x| subject_pron_ci(x.text)))
        {
            continue;
        }
        // Koordinierte Subjekte ("du und Maria", "ich oder er") nehmen andere Verbformen.
        let koordiniert_afterwards = matches!(
            words.get(i + 1).map(|x| x.text),
            Some("und" | "oder" | "sowie")
        );
        let koordiniert_before = i >= 1
            && matches!(
                words.get(i - 1).map(|x| x.text),
                Some("und" | "oder" | "sowie")
            );
        if koordiniert_afterwards || koordiniert_before {
            continue;
        }
        let mut candidates: Vec<usize> = Vec::new();
        if i == 0
            && (sentence_start
                || matches!(
                    prev,
                    Boundary::Comma | Boundary::Semicolon | Boundary::Colon | Boundary::Quote
                ))
            && words.len() > 1
        {
            candidates.push(1);
        }
        if i == 1 || (i >= 1 && clearly_finite(&words[i - 1]) && i - 1 <= 2) {
            candidates.push(i - 1);
        }
        for vi in candidates {
            let Some(verb) = words.get(vi) else { continue };
            if seit_clause && i == 1 && vi == 0 {
                continue;
            }
            if verb.elided || !clearly_finite(verb) || (verb.first_upper() && vi != 0) {
                continue;
            }
            let fin = fin_list(verb);
            // "Ihr wurde/gefiel …" mit dritter Person ist das Dativpronomen "ihr".
            if lw == "ihr" && i == 0 && fin.iter().any(|a| person_is(a, b'3')) {
                continue;
            }
            // Pronomen nach einem Verb, das selbst Subjekt eines Satzes ist, oder Imperativinversion ist kein Fehler.
            if vi + 1 == i {
                let prev_personal = i >= 2
                    && (personal_subject_ci(words[i - 2].text) || words[i - 2].lower() == "das");
                let zweite_nach_erster = pers == b'2' && fin.iter().any(|a| person_is(a, b'1'));
                // Runde 3: Imperativinversion („denket ich …“ nach einem Imperativ): kein Befund.
                let imperativ_inversion =
                    !verb.an.is_empty() && verb.an.iter().all(|a| a.tag.contains("IMP"));
                if prev_personal || zweite_nach_erster || imperativ_inversion {
                    continue;
                }
            }
            if fin
                .iter()
                .any(|a| person_is(a, pers) && number_is(a, numer))
            {
                continue;
            }
            let person = (pers as char).to_string();
            // Runde 3 (AGREE-0002): Konjunktiv-II-Apokope mit passender Person („verruckt müßt er sein“, „Da müßt ich ja“) ist kein
            // Kongruenzfehler. Imperativ oder Anrede im Teilsatz („vergesset …, denket ich …“): kein Befund.
            if kj2_apokope_passt(ctx.lex, &fin, verb.text, &person, numer)
                || imperativ_im_teilsatz(words, vi)
            {
                continue;
            }
            let fix = inflect(ctx.lex, &fin, &person, numer, preferred_tense(&fin));
            let Some(erste) = fix.first() else { continue };
            let evidence = vec![
                ev("pronoun", w.text),
                ev("verb", verb.text),
                ev("person", &person),
                ev("number", numer),
                ev("expected", erste),
            ];
            // Runde 2 (GLP4-001): ich oder du im Singular unmittelbar neben dem Verb, ohne Komma dazwischen, und keine
            // Präteritum-Apokope (die Form + e ist eine Präteritumform des Verbs, z. B. „fühlt“ → „fühlte“) → sicher (900).
            let sicher = matches!(lw.as_ref(), "ich" | "du")
                && numer == "SIN"
                && between_empty(ctx.text, w, verb)
                && !apokope(ctx.lex, &fin, verb.text)
                && !anrede_im_teilsatz(words, i, vi);
            // GL-K (G24, Abnahme GL-P4 Punkt d): „du“ im Singular neben einer Verbform, die nur im Plural steht („hättet du“):
            // das Pronomen ist eindeutig, das Verb trägt keine Singularlesart. Der Löser bestätigt dies (Kern: Subjekt–Finitum).
            // Keine Anredeprüfung: eine weitere Pluralform im Teilsatz („warten“) ändert das Pronomen „du“ nicht.
            let du_plural = lw == "du"
                && numer == "SIN"
                && !fin.is_empty()
                && fin.iter().all(|a| number_is(a, "PLU"))
                && between_empty(ctx.text, w, verb);
            let konf = if sicher || du_plural {
                900
            } else {
                KONF_AGREE2
            };
            // F9-DE K1-3: a capitalised form (at the clause start) is offered with the capital; the evidence keeps the
            // lower-case form of the lexicon.
            let fix: Vec<String> = if verb.first_upper() {
                fix.iter().map(|form| gross_like(verb.text, form)).collect()
            } else {
                fix
            };
            kongruenz(ctx, R_AGREE2, verb, (w.start, w.end), &fix, konf, evidence);
        }
    }
}

/// DB-DE-AGREE-0003: V1 … und/oder V2 ohne eigenes Subjekt mit abweichender Person oder Zahl. Runde 3: `earlier` sind die Wörter
/// früherer Teilsätze des Satzes (Teilsatzgrenze).
fn agree3_verben(ctx: &mut Ctx, words: &[Wd], earlier: &[&Wd]) {
    for i in 1..words.len().saturating_sub(1) {
        if !(words[i].text == "und" || words[i].text == "oder") {
            continue;
        }
        let v2 = &words[i + 1];
        // Infinitivdeutiges V2 zaehlt nur, wenn links nichts einen Infinitiv regieren kann und das Wort davor kein Infinitiv ist.
        let v2ok = clearly_finite(v2)
            || (v2.any_finite()
                && !v2.first_upper()
                && !words[..i]
                    .iter()
                    .any(|x| x.any_finite() && takes_infinitive(x))
                && !words[i - 1].has_tag(ver_inf));
        if !v2ok {
            continue;
        }
        let eigenes_subjekt = words.get(i + 2).is_some_and(|x| {
            x.has_tag(|t| {
                super::tags::prefixed_nom(t, &["ART", "PRO:PER", "PRO:DEM", "PRO:IND", "PRO:POS"])
            })
        });
        let modal_afterwards = words
            .get(i + 2)
            .is_some_and(|x| x.has_tag(|t| any_prefix(t, &["VER:AUX:", "VER:MOD:"])));
        // Runde 3 (AGREE-0003): Ein nachgestelltes Subjekt nach dem zweiten Verb („… und ist nach … die Maiengemeinde abgehalten
        // worden“) oder ein unterordnender Teilsatz vor dem ersten Verb („daß wir … anlangten und ließ mich …“): kein Befund.
        // Nur Nominativphrasen mit Begleiter oder attributivem Adjektiv zählen (nicht nackte Nomen wie „macht Ärger“).
        let subjekt_afterwards = words[i + 2..].iter().any(|x| {
            x.has_tag(|t| {
                any_prefix(
                    t,
                    &[
                        "ART:NOM",
                        "PRO:POS:NOM",
                        "PRO:DEM:NOM",
                        "PRO:IND:NOM",
                        "ADJ:NOM",
                    ],
                )
            })
        });
        // Runde 3: Eine Ellipse („…“) zwischen den Verben trennt die Teilsätze; die Zuordnung ist unklar.
        let ellipse = ctx
            .text
            .get(words[i - 1].end as usize..v2.start as usize)
            .is_some_and(|z| z.contains('…') || z.contains("..."));
        // Runde 3: Elision (Apostroph, „hab’“, „g’macht“) im Satz vor dem zweiten Verb: Dialogform, das Subjekt ist unsicher.
        let elision = ctx
            .text
            .get(words[0].start as usize..v2.start as usize)
            .is_some_and(|z| z.contains(['’', '\'']));
        if determiner_like(&v2.lower())
            || v2.has_tag(|t| any_prefix(t, &["ADJ", "ADV", "PA2", "PRP", "KON", "PRO"]))
            || eigenes_subjekt
            || modal_afterwards
            || subjekt_afterwards
            || ellipse
            || elision
            // Runde 3: Nach einem Partizip (Perfekt) ist das finite erste Verb ein anderes Wort („hast … g’macht und hast …“).
            || words[i - 1].has_tag(|t| t.starts_with("PA2"))
            || unterordnung_vor(earlier, &words[..i])
            || (i >= 1 && words[i - 1].text == "gang")
        {
            continue;
        }
        // Erstes finites Verb links ohne Adjektiv- oder Adverbablesung.
        let mut v1i: Option<usize> = None;
        for k in (0..i).rev() {
            if clearly_finite(&words[k]) && !words[k].has_tag(|t| any_prefix(t, &["ADJ", "ADV"])) {
                v1i = Some(k);
                break;
            }
        }
        let Some(v1i) = v1i else { continue };
        let v1 = &words[v1i];
        if words[v1i + 1..i]
            .iter()
            .any(|x| x.has_tag(|t| t.starts_with("KON:UNT")))
        {
            continue;
        }
        if words.get(i + 2).is_none() && v1.an.iter().any(|a| &*a.lemma == "sein") {
            continue;
        }
        let fin1 = fin_list(v1);
        let fin2 = fin_list(v2);
        let mut p1: Vec<(u8, &str)> = Vec::new();
        for a in &fin1 {
            if let Some(f) = super::tags::finite(&a.tag) {
                if !p1.contains(&(f.person, f.number)) {
                    p1.push((f.person, f.number));
                }
            }
        }
        let p2_trifft = fin2.iter().any(|a| {
            super::tags::finite(&a.tag).is_some_and(|f| p1.contains(&(f.person, f.number)))
        });
        if p2_trifft {
            continue;
        }
        let mut numbers: Vec<&str> = Vec::new();
        for &(_, nu) in &p1 {
            if !numbers.contains(&nu) {
                numbers.push(nu);
            }
        }
        let &[number] = numbers.as_slice() else {
            continue;
        };
        // Mehrdeutige Personen: ein Personalpronomen direkt neben dem Verb legt die Person fest.
        let mut persons: Vec<u8> = Vec::new();
        for (pe, _) in &p1 {
            if !persons.contains(pe) {
                persons.push(*pe);
            }
        }
        let neighbour = [
            v1i.checked_sub(1).and_then(|k| words.get(k)),
            words.get(v1i + 1),
        ]
        .into_iter()
        .flatten()
        .find_map(|x| pron_entry(&x.lower()));
        if let Some(PronEntry::Spec(pe, nu)) = neighbour {
            if nu == number && persons.contains(&pe) {
                persons = vec![pe];
            }
        }
        let t1 = preferred_tense(&fin1);
        let t2 = preferred_tense(&fin2);
        let lex = ctx.lex;
        let fix_for = |person: u8| -> Vec<String> {
            let person_str = (person as char).to_string();
            let mut v = inflect(lex, &fin2, &person_str, number, t2);
            if t1 != t2 {
                for f in inflect(lex, &fin2, &person_str, number, t1) {
                    if !v.contains(&f) {
                        v.push(f);
                    }
                }
            }
            v
        };
        // Mehrere mögliche Personen (z. B. "lachte" 1. oder 3. Sg.) sind nur bei identischen Formen zulaessig.
        let varianten: Vec<Vec<String>> = persons
            .iter()
            .filter(|&&pe| pe != b'2')
            .map(|&pe| fix_for(pe))
            .collect();
        let Some(fix) = varianten.first().cloned() else {
            continue;
        };
        if varianten.iter().any(|v| *v != fix) || fix.is_empty() || fix.len() > 4 {
            continue;
        }
        let v1_text = v1.text;
        let evidence = vec![
            ev("conjunction", words[i].text),
            ev("verb", v1_text),
            ev("verb2", v2.text),
            ev("number", number),
            ev("expected", &fix[0]),
        ];
        // Runde 2 (GLP4-002): „Er lachte und weinten“: sicher, wenn das erste Verb unmittelbar auf ein Subjektpronomen im Satzanfang folgt,
        // das zu ihm passt, das zweite Verb unmittelbar auf „und“ folgt, zwischen den Teilen nur Leerraum steht und kein Subjekt danach kommt.
        let konf = if agree3_certain(ctx.text, words, i, v1i, v2, &fin1) {
            900
        } else {
            KONF_AGREE3
        };
        kongruenz(ctx, R_AGREE3, v2, (v1.start, v1.end), &fix, konf, evidence);
    }
}
