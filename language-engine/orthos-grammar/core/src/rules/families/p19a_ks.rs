// W7-GrammatikEngine Paket 19 Teil A (Ziel B), vorbehaltlich C0. Kasus, Verben, Funktionswörter (families/p19a_ks.rs). Nur im Erzähltext
// (Rede bleibt ohne Befund), nie in der Epoche 1901.
//  - OG-DE-KASUS-0030 (A3 Kasus-Rest): Verb mit Dativ- und Akkusativobjekt (Valenz: Pflichtrahmen „dat,akk“), danach „mich/dich/ihn“ und eine
//    Akkusativphrase („Geben Sie mich mein Geld“): das Personalpronomen ist das Dativobjekt.
//  - OG-DE-KASUS-0031 (A3): Verb mit Akkusativrahmen ohne jedes Dativ-Token (Valenz), Dativpronomen („mir, dir, ihm, ihnen, Ihnen“) als
//    einzige Ergänzung („Kannst du mir besuchen?“; anrufen, fragen, bezahlen, verstehen, erwarten, interessieren ausgenommen: regionale oder umgangssprachliche Dativvarianten, RK24-P18): Akkusativ. Kein Befund, wenn eine weitere Nominalgruppe oder ein Akkusativpronomen im
//    Teilsatz steht (Pertinenz- und Reflexivdativ), bei mehr als einem lexikalischen Verb und bei Verben mit freiem Dativ (Liste).
//  - OG-DE-KASUS-0032 (A6 Funktionswörter): „am“ vor einer Uhrzeit („am 18.00 Uhr“): „um“.
//  - OG-DE-VERB-0027 (A5 Verben): „wurde“ (Präteritum von werden) mit Infinitiv am Teilsatzende ohne Partizip II („Ich wurde mich freuen“):
//    Konjunktiv II „würde“.
//  - OG-DE-VERB-0028 (A5): „um“ + Infinitiv ohne „zu“ („um Brot kaufen“).
use super::super::clause::clearly_finite;
use super::super::sicht::ViewCell;
use super::super::words::Wd;
use super::super::{ev, Ctx};
use super::grammar_gaps::adverbial_accusative::is_adverbial_accusative_noun;
use super::kasus::valenz;
use super::p18a::{report_silent, with_line_break, word_ok};
use super::p19a::{praeposition, pure_verb, smooth};

/// Verbform (auch Partizip mit Adjektivlesart): mindestens eine VER-Lesart, sonst nur Partizip- oder Zerlegungslesarten.
pub(super) fn verbal(w: &Wd) -> bool {
    word_ok(w)
        && w.an.iter().any(|a| a.tag.starts_with("VER:"))
        && w.an.iter().all(|a| {
            a.tag.starts_with("VER:")
                || a.tag.starts_with("PA2")
                || a.tag.starts_with("PA1")
                || &*a.tag == "ZUS"
        })
}
use crate::contract::{EditSafety, Replacement, Segmentation, Sentence};

pub(crate) const ID_KASUS_0030: &str = "OG-DE-KASUS-0030";
pub(crate) const ID_KASUS_0031: &str = "OG-DE-KASUS-0031";
pub(crate) const ID_KASUS_0032: &str = "OG-DE-KASUS-0032";
pub(crate) const ID_VERB_0027: &str = "OG-DE-VERB-0027";
pub(crate) const ID_VERB_0028: &str = "OG-DE-VERB-0028";

/// Hilfs- und Modalverben (keine lexikalischen Verben für die Valenzprüfung).
pub(super) const HILFS: &[&str] = &[
    "haben", "sein", "werden", "können", "müssen", "wollen", "sollen", "dürfen", "mögen",
    "möchten", "lassen",
];

/// Verben mit freiem oder reflexivem Dativ oder festen Wendungen: kein Befund von KASUS-0031.
pub(super) const FREIER_DATIV: &[&str] = &[
    "tun",
    "machen",
    "kosten",
    "nehmen",
    "holen",
    "merken",
    "denken",
    "leisten",
    "gönnen",
    "besorgen",
    "bestellen",
    "wünschen",
    "vorstellen",
    "überlegen",
    "ansehen",
    "anschauen",
    "anhören",
    "zulegen",
    "einbilden",
    "erlauben",
    "verzeihen",
    "glauben",
    "trauen",
    "finden",
    "bringen",
    "stellen",
    "leihen",
    "brauchen",
    "kennen",
    "sehen",
    "hören",
    "spüren",
    "zutrauen",
    "vornehmen",
    "ausmalen",
    "gefallen",
    "reichen",
    "gelingen",
    "gehen",
    "heißen",
    "entgegentreten",
    "bekennen",
    "treten",
    "öffnen",
    "aufmachen",
    "zumachen",
    "fehlen",
    "anrufen",
    "fragen",
    "bezahlen",
    "verstehen",
    "erwarten",
    "interessieren",
];

pub(super) fn lexikalische_lemmata<'a>(w: &'a Wd) -> Vec<&'a str> {
    let lex = |a: &&crate::rules::words::An| {
        a.tag.starts_with("VER:") && !a.tag.starts_with("VER:AUX") && !a.tag.starts_with("VER:MOD")
    };
    let mut v: Vec<&str> = Vec::new();
    // Hat das Wort finite Lesarten, zählen nur deren Lemmata (gehört: gehören, nicht hören).
    let fin =
        w.an.iter()
            .any(|a| lex(&a) && crate::rules::tags::finite(&a.tag).is_some());
    for a in w.an.iter().filter(lex).filter(|a| !a.lemma.contains(' ')) {
        if (!fin || crate::rules::tags::finite(&a.tag).is_some()) && !v.contains(&&*a.lemma) {
            v.push(&a.lemma);
        }
    }
    v
}

/// Das einzige lexikalische Verb des Teilsatzes: (Index, Lemma). Hilfs- und Modalverben zählen nicht; ein zweites lexikalisches Verbwort
/// (reines Verb) oder ein Wort mit „lassen“ lässt das Ergebnis None werden.
pub(super) fn only_verb<'a>(ws: &'a [Wd]) -> Option<(usize, &'a str)> {
    let mut found: Option<(usize, &str)> = None;
    for (i, w) in ws.iter().enumerate() {
        if !(verbal(w)
            || (i == 0
                && w.first_upper()
                && w.an.iter().any(|a| a.tag.starts_with("VER:"))
                && w.an.iter().all(|a| {
                    a.tag.starts_with("VER:")
                        || a.tag.starts_with("SUB:")
                        || a.tag.starts_with("PA")
                })))
        {
            continue;
        }
        if w.first_upper() && i > 0 {
            continue;
        }
        let l = lexikalische_lemmata(w);
        let hilfs =
            w.an.iter()
                .all(|a| a.tag.starts_with("VER:AUX") || a.tag.starts_with("VER:MOD"))
                || l.iter().all(|x| HILFS.contains(x));
        if hilfs || l.is_empty() {
            continue;
        }
        if l.len() != 1 || found.is_some() {
            return None;
        }
        found = Some((i, l[0]));
    }
    found
}

/// Ergänzung zur Valenzliste (Duden, Fachurteil G27): reine Akkusativverben, die in der Valenzliste fehlen.
const AKK_ZUSATZ: &[&str] = &[
    "abholen",
    "besuchen",
    "einladen",
    "begrüßen",
    "unterstützen",
    "vermissen",
    "begleiten",
    "benachrichtigen",
    "informieren",
    "überraschen",
    "kontaktieren",
    "fotografieren",
    "küssen",
    "umarmen",
    "wecken",
    "stören",
    "treffen",
    "lieben",
    "kennenlernen",
    "mitnehmen",
    "einladen",
    "anschauen",
    "beobachten",
    "erreichen",
    "vertreten",
];

/// Ergänzung zur Valenzliste: Verben mit Dativ- und Akkusativobjekt, die in der Valenzliste fehlen.
const DITRANS_ZUSATZ: &[&str] = &[
    "reservieren",
    "buchen",
    "beantworten",
    "vorlesen",
    "empfehlen",
    "anbieten",
    "erklären",
    "erzählen",
    "schenken",
    "verkaufen",
    "leihen",
    "besorgen",
    "mitteilen",
    "schreiben",
    "senden",
    "überweisen",
    "zurückgeben",
    "verbieten",
    "erlauben",
    "vorschlagen",
    "borgen",
    "schulden",
    "versprechen",
    "bestellen",
    "kaufen",
    "holen",
    "mitbringen",
    "bringen",
    "sagen",
    "geben",
    "zeigen",
    "schicken",
    "stellen",
    "beschreiben",
    "verraten",
    "ausrichten",
    "vorstellen",
    "verschreiben",
];

fn frame_required(r: &str) -> &str {
    r.split_once('|').map_or(r, |(p, _)| p)
}

/// Valenzdaten: Verb hat einen Pflichtrahmen mit „dat“ und „akk“.
pub(super) fn ditransitiv(lemma: &str) -> bool {
    DITRANS_ZUSATZ.contains(&lemma)
        || valenz::VERBEN
            .binary_search_by(|e| e.lemma.cmp(lemma))
            .ok()
            .and_then(|i| valenz::VERBEN.get(i))
            .is_some_and(|e| {
                e.sicher
                    && e.rahmen.iter().any(|r| {
                        let p: Vec<&str> = frame_required(r).split(',').collect();
                        p.contains(&"dat") && p.contains(&"akk")
                    })
            })
}

/// Valenzdaten: Verb hat einen Pflichtrahmen mit „akk“ und keinen Rahmen mit „dat“ (auch nicht fakultativ).
pub(super) fn only_akkusativ(lemma: &str) -> bool {
    (AKK_ZUSATZ.contains(&lemma) && !DITRANS_ZUSATZ.contains(&lemma))
        || valenz::VERBEN
            .binary_search_by(|e| e.lemma.cmp(lemma))
            .ok()
            .and_then(|i| valenz::VERBEN.get(i))
            .is_some_and(|e| {
                e.sicher
                    && e.rahmen
                        .iter()
                        .any(|r| frame_required(r).split(',').any(|t| t == "akk"))
                    && !valenz::frame_contains(e.rahmen, "dat")
                    && !valenz::frame_contains(e.rahmen, "refl-dat")
            })
}

/// Streng: handverlesene Akkusativverben oder Valenzeintrag mit genau einem Rahmen „akk|“ (ohne weitere Ergänzung), sicher und normbelegt.
fn strikt_akkusativ(lemma: &str) -> bool {
    (AKK_ZUSATZ.contains(&lemma) && !DITRANS_ZUSATZ.contains(&lemma))
        || valenz::VERBEN
            .binary_search_by(|e| e.lemma.cmp(lemma))
            .ok()
            .and_then(|i| valenz::VERBEN.get(i))
            .is_some_and(|e| e.sicher && e.norm && e.rahmen == ["akk|"])
}

/// Reine Dativverben (Duden und Valenzliste ohne Akkusativ).
pub(super) fn only_dativ_verb(lemma: &str) -> bool {
    const LISTE: &[&str] = &[
        "gehören",
        "misstrauen",
        "helfen",
        "danken",
        "antworten",
        "gefallen",
        "gratulieren",
        "folgen",
        "vertrauen",
        "begegnen",
        "schmecken",
        "passen",
        "raten",
        "drohen",
        "fehlen",
        "schaden",
        "nützen",
        "widersprechen",
        "zuhören",
        "zustimmen",
        "gehorchen",
        "imponieren",
    ];
    LISTE.contains(&lemma)
        || valenz::VERBEN
            .binary_search_by(|e| e.lemma.cmp(lemma))
            .ok()
            .and_then(|i| valenz::VERBEN.get(i))
            .is_some_and(|e| {
                e.sicher
                    && valenz::frame_contains(e.rahmen, "dat")
                    && !valenz::frame_contains(e.rahmen, "akk")
            })
}

/// P20 (KASUS-0039): Der Valenzeintrag des Verbs kennt einen Satzkomplement-Rahmen („dass|“). Ein folgendes Pronomen in Nominativform kann
/// dann das Subjekt dieses Komplementsatzes sein (auch ohne Komma, auch verkürzt: „Ich glaube du auch“), nicht ein Objekt.
pub(super) fn satzkomplement(lemma: &str) -> bool {
    /// Aussage-, Meinungs- und Wunschverben, deren Valenzeintrag den Satzkomplement-Rahmen nicht führt (Ergänzung zur Valenzliste).
    const KOMPLEMENT_ZUSATZ: &[&str] = &[
        "wünschen",
        "hoffen",
        "befürchten",
        "vermuten",
        "behaupten",
        "versprechen",
        "schwören",
        "bezweifeln",
        "zweifeln",
        "träumen",
        "fürchten",
        "schätzen",
        "erzählen",
        "berichten",
        "annehmen",
        "erfahren",
        "überlegen",
        "feststellen",
    ];
    KOMPLEMENT_ZUSATZ.contains(&lemma)
        || valenz::VERBEN
            .binary_search_by(|e| e.lemma.cmp(lemma))
            .ok()
            .and_then(|i| valenz::VERBEN.get(i))
            .is_some_and(|e| valenz::frame_contains(e.rahmen, "dass"))
}

/// P20 (KASUS-0039): Das Verb hat einen Objektrahmen mit Prädikativ („akk,präd“: „findet mich nett“). Dort ist das Pronomen vor einem Adjektiv
/// regelmäßig das Objekt, nicht das Subjekt eines Komplementsatzes.
pub(super) fn objekt_praedikativ(lemma: &str) -> bool {
    valenz::VERBEN
        .binary_search_by(|e| e.lemma.cmp(lemma))
        .ok()
        .and_then(|i| valenz::VERBEN.get(i))
        .is_some_and(|e| {
            e.sicher
                && e.rahmen.iter().any(|r| {
                    let p: Vec<&str> = frame_required(r).split(',').collect();
                    p.contains(&"akk") && p.contains(&"präd")
                })
        })
}

fn tag_kasus(a: &str, k: &str) -> bool {
    a.split(':').any(|t| t == k)
}

/// Akkusativphrase beginnt: Begleiter mit Akkusativlesart ohne Dativ- und Genitivlesart, danach innerhalb dreier Wörter ein Nomen.
/// Nouns of an accusative of time or measure ("das erste Mal", "die ganze Nacht") and of the way ("den ganzen Weg"): adverbials, no second object.
const PATH_NOUNS: &[&str] = &[
    "weg",
    "berg",
    "straße",
    "treppe",
    "strecke",
    "gasse",
    "pfad",
    "allee",
    "hügel",
    "fluss",
    "brücke",
    "rampe",
    "serpentinen",
];
/// Particles of direction after an accusative of the way ("den Berg hinauf").
const DIRECTION_PARTICLES: &[&str] = &[
    "hinauf", "hinunter", "hinab", "hinein", "hinaus", "entlang", "herauf", "herunter", "hinüber",
    "hindurch",
];
/// Verbs with an obligatory dative object and an accusative object: here "den" before a singular noun is an accusative object even with a dative reading
/// of "den" (Er zeigte sie den Weg). Verbs like bringen or schicken take a way as adverbial and are not listed.
const STRICT_DITRANSITIVE: &[&str] = &[
    "geben",
    "zeigen",
    "schenken",
    "erklären",
    "erzählen",
    "anbieten",
    "reichen",
    "leihen",
    "verkaufen",
    "beibringen",
    "vorlesen",
];

/// Accusative phrase begins at `j`: a determiner with an accusative reading and no dative or genitive reading, a noun within three words.
/// `lenient`: a determiner with dative-plural readings ("den") counts before a noun that exists in the singular only. An accusative of time, and
/// (not lenient) of the way, is an adverbial and no object.
fn akk_phrase_ab(ws: &[Wd], j: usize, lenient: bool) -> bool {
    let Some(b) = ws.get(j) else { return false };
    if !word_ok(b) || b.first_upper() {
        return false;
    }
    let beg: Vec<&str> =
        b.an.iter()
            .filter(|a| {
                a.tag.starts_with("ART:")
                    || a.tag.starts_with("PRO:POS")
                    || a.tag.starts_with("PRO:IND")
                    || a.tag.starts_with("PRO:DEM")
            })
            .map(|a| &*a.tag)
            .collect();
    let dative_or_genitive_singular = |t: &&str| {
        (tag_kasus(t, "DAT") || tag_kasus(t, "GEN")) && !(lenient && tag_kasus(t, "PLU"))
    };
    if beg.is_empty()
        || !beg.iter().any(|t| tag_kasus(t, "AKK"))
        || beg.iter().any(dative_or_genitive_singular)
    {
        return false;
    }
    let has_dative_plural = beg
        .iter()
        .any(|t| (tag_kasus(t, "DAT") || tag_kasus(t, "GEN")) && tag_kasus(t, "PLU"));
    let noun = (j + 1..(j + 4).min(ws.len())).find(|&k| {
        ws[k].first_upper()
            && word_ok(&ws[k])
            && ws[k].an.iter().any(|a| a.tag.starts_with("SUB:AKK"))
            && (!has_dative_plural
                || !ws[k]
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB:") && tag_kasus(&a.tag, "PLU")))
    });
    let Some(noun) = noun else { return false };
    let head = ws[noun].lower();
    let next = ws.get(noun + 1).map(|next| next.lower());
    if is_adverbial_accusative_noun(&head, next.as_deref())
        || (!lenient && PATH_NOUNS.contains(&head.as_ref()))
    {
        return false;
    }
    !next.is_some_and(|next| DIRECTION_PARTICLES.contains(&next.as_ref()))
}

pub(super) fn gross_wie(input: &str, form: &str) -> String {
    super::p18a::gross_like(input, form)
}

/// KASUS-0030: Doppelobjektverb mit Akkusativpronomen statt Dativ.
fn ditransitiv_pronomen(ctx: &mut Ctx, ws: &[Wd]) {
    let Some((vi, lemma)) = only_verb(ws) else {
        return;
    };
    if !ditransitiv(lemma)
        || matches!(
            lemma,
            "kosten" | "lehren" | "nennen" | "fragen" | "abfragen" | "bitten"
        )
    {
        return;
    }
    // Akkusativ mit Infinitiv (lassen, sehen, hören …): das Pronomen ist Subjekt des Infinitivs.
    if ws.iter().any(|x| {
        x.an.iter().any(|a| {
            matches!(
                &*a.lemma,
                "lassen" | "sehen" | "hören" | "spüren" | "fühlen" | "helfen"
            )
        })
    }) {
        return;
    }
    for i in 1..ws.len().saturating_sub(1) {
        let w = &ws[i];
        if !word_ok(w) || w.first_upper() {
            continue;
        }
        let target = match w.lower().as_ref() {
            "mich" => "mir",
            "dich" => "dir",
            "ihn" => "ihm",
            // GRAMMATIK-LUECKEN: „sie“ nur mit einem anderen Subjekt im Teilsatz (unten geprüft): „Er zeigte sie den Weg“ → ihr / ihnen.
            "sie" => "ihr",
            _ => continue,
        };
        if i == vi
            || ws[i - 1].an.iter().any(|a| a.tag.starts_with("PRP"))
            || matches!(
                ws[i - 1].lower().as_ref(),
                "und" | "oder" | "als" | "wie" | "sowie"
            )
            || !akk_phrase_ab(ws, i + 1, STRICT_DITRANSITIVE.contains(&lemma))
        {
            continue;
        }
        // Mit Nominativ-Lesart des Begleiters („mich mein Mann“) nur, wenn ein anderes Subjekt im Teilsatz steht.
        let beg_nom = ws[i + 1].an.iter().any(|a| {
            (a.tag.starts_with("ART:") || a.tag.starts_with("PRO:")) && tag_kasus(&a.tag, "NOM")
        });
        // RK24-REST: auch ein Eigenname (bekannt, deklariert oder unbekannt) unmittelbar vor dem Verb ist das Subjekt („Guvuun gab ihn keine Antwort“).
        let name_before = vi > 0
            && ws[vi - 1].first_upper()
            && (ws[vi - 1].declared
                || ws[vi - 1].an.is_empty()
                || ws[vi - 1].an.iter().all(|a| a.tag.starts_with("EIG:")));
        // GRAMMATIK-LUECKEN: ein Imperativ am Satzanfang hat kein Subjektwort („Gib mich das Buch!“).
        let imperativ = vi == 0 && ws[0].an.iter().any(|a| a.tag.starts_with("VER:IMP"));
        let subjekt = imperativ
            || name_before
            || ws.iter().enumerate().any(|(j, x)| {
                j != i
                    && (matches!(
                        x.lower().as_ref(),
                        "ich" | "du" | "er" | "wir" | "ihr" | "man" | "es"
                    ) || x.text == "Sie")
            });
        if (beg_nom || target == "ihr") && !subjekt || (target == "ihr" && imperativ) {
            continue;
        }
        let mut replacements = vec![Replacement {
            value: target.to_string(),
            safety: EditSafety::SingleToken,
        }];
        if target == "ihr" {
            replacements.push(Replacement {
                value: "ihnen".to_string(),
                safety: EditSafety::SingleToken,
            });
        }
        report_silent(
            ctx,
            ID_KASUS_0030,
            w.start,
            w.end,
            replacements,
            vec![
                ev("pronoun", w.text),
                ev("verb", lemma),
                ev("expected", target),
                ev("structure", "doppelobjekt"),
            ],
            900,
        );
        return;
    }
}

/// Determiners of accusative time phrases ("jeden Sonntag"); the nouns come from the class in grammar_gaps/adverbial_accusative.rs.
pub(super) const TIME_DETERMINERS: &[&str] = &[
    "jeden",
    "jede",
    "jedes",
    "diesen",
    "dieses",
    "diese",
    "letzten",
    "nächsten",
    "folgenden",
    "ganzen",
    "ganze",
];
/// Präpositionen mit Artikel (zum, vom, im …), die nach dem Pronomen eine Orts- oder Richtungsangabe einleiten, nicht eine Bindung des Pronomens.
const LOCATION_PREPOSITIONS_AFTER_PRONOUN: &[&str] = &[
    "zum", "zur", "vom", "im", "am", "ins", "beim", "nach", "zu", "in", "an", "auf",
];

/// Wörter, die im Teilsatz eine weitere Nominalgruppe oder ein Akkusativobjekt anzeigen (KASUS-0031 entfällt).
fn further_phrase(ws: &[Wd], pron: usize) -> bool {
    // Wörter innerhalb einer Präpositionalgruppe (Präposition, Begleiter, Adjektive, Nomen) zählen nicht als weiteres Objekt.
    let mut pp = vec![false; ws.len()];
    let mut in_pp = false;
    for (i, w) in ws.iter().enumerate() {
        if i != pron && w.an.iter().any(|a| a.tag.starts_with("PRP")) {
            in_pp = true;
            pp[i] = true;
        } else if in_pp
            && (w.number
                || w.first_upper()
                || w.an.iter().any(|a| {
                    a.tag.starts_with("ART:")
                        || a.tag.starts_with("PRO:POS")
                        || a.tag.starts_with("PRO:IND")
                        || a.tag.starts_with("PRO:DEM")
                })
                || (!w.first_upper() && w.an.iter().all(|a| a.tag.starts_with("ADJ:"))))
        {
            pp[i] = true;
        } else {
            in_pp = false;
        }
    }
    // GRAMMATIK-LUECKEN: eine Zeitangabe („jeden Sonntag“, „diese Woche“) ist keine weitere Ergänzung.
    // Adjectives may stand between the determiner and the noun ("ein gutes Stück weit", "eine halbe Ewigkeit").
    for n in 1..ws.len() {
        let next = ws.get(n + 1).map(|w| w.lower());
        if !ws[n].first_upper() || !is_adverbial_accusative_noun(&ws[n].lower(), next.as_deref()) {
            continue;
        }
        let is_adjective = |w: &Wd| {
            !w.first_upper() && !w.an.is_empty() && w.an.iter().all(|a| a.tag.starts_with("ADJ:"))
        };
        let opens = |w: &Wd| {
            w.number
                || w.an.iter().any(|a| a.tag.starts_with("ZAL"))
                || TIME_DETERMINERS.contains(&w.lower().as_ref())
                || w.an.iter().any(|a| a.tag.starts_with("ART:"))
        };
        let mut start = n;
        while start > 0 && n - start < 3 && is_adjective(&ws[start - 1]) && !opens(&ws[start - 1]) {
            start -= 1;
        }
        if start > 0 && opens(&ws[start - 1]) {
            for flag in pp.iter_mut().take(n + 1).skip(start - 1) {
                *flag = true;
            }
        }
    }
    ws.iter().enumerate().any(|(i, w)| {
        if i == pron || pp[i] {
            return false;
        }
        if w.number || w.text.chars().any(|c| c.is_ascii_digit()) {
            return true;
        }
        let l = w.lower();
        if matches!(
            l.as_ref(),
            "es" | "sie"
                | "ihn"
                | "mich"
                | "dich"
                | "uns"
                | "euch"
                | "sich"
                | "das"
                | "dies"
                | "diese"
                | "dieses"
                | "diesen"
                | "alles"
                | "etwas"
                | "nichts"
                | "was"
                | "wen"
                | "wem"
                | "einander"
                | "jemanden"
                | "niemanden"
                | "viel"
                | "wenig"
                | "man"
        ) && !(i == 0 && matches!(l.as_ref(), "es" | "sie"))
        {
            return true;
        }
        if w.first_upper()
            && i > 0
            && w.text != "Sie"
            && w.an
                .iter()
                .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))
        {
            return true;
        }
        // Begleiter (auch wenn das Wort zugleich eine Verbform sein kann: „eine“, „meine“), Zahlwörter und Adjektive.
        if w.an.iter().any(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS")
                || a.tag.starts_with("PRO:DEM")
                || a.tag.starts_with("PRO:IND")
                || a.tag.starts_with("ZAL")
        }) {
            return true;
        }
        w.an.iter().any(|a| a.tag.starts_with("ADJ:"))
            && !w.an.iter().any(|a| {
                a.tag.starts_with("VER:") || a.tag.starts_with("ADV") || a.tag.starts_with("KON")
            })
    })
}

/// KASUS-0031: Dativpronomen als einzige Ergänzung eines reinen Akkusativverbs.
fn akk_verb_dativ(ctx: &mut Ctx, ws: &[Wd]) {
    if ws.len() < 3 {
        return;
    }
    let Some((vi, lemma)) = only_verb(ws) else {
        return;
    };
    // GRAMMATIK-LUECKEN: trennbares Verb mit nachgestellter Partikel („Wir laden ihnen zur Feier ein“): Lemma aus Partikel und Verb.
    let combined: Option<String> = ws
        .iter()
        .filter(|x| !x.first_upper() && x.an.iter().any(|a| &*a.tag == "ZUS"))
        .map(|x| format!("{}{}", x.lower(), lemma))
        .find(|c| AKK_ZUSATZ.contains(&c.as_str()));
    let lemma: &str = combined.as_deref().unwrap_or(lemma);
    // GRAMMATIK-LUECKEN: Partizip I oder Partizip II nach einer Kopula ist ein Adjektiv („war ihm störend“, „ist ihm bekannt“).
    let copula = ws.iter().any(|x| {
        matches!(
            x.lower().as_ref(),
            "ist"
                | "war"
                | "wäre"
                | "sei"
                | "wird"
                | "wurde"
                | "bleibt"
                | "blieb"
                | "scheint"
                | "schien"
                | "sind"
                | "waren"
        )
    });
    if copula
        && ws[vi]
            .an
            .iter()
            .any(|a| a.tag.starts_with("PA1") || a.tag.starts_with("PA2"))
        && !ws[vi]
            .an
            .iter()
            .any(|a| a.tag.starts_with("VER:INF") || crate::rules::tags::finite(&a.tag).is_some())
    {
        return;
    }
    if !strikt_akkusativ(lemma) || FREIER_DATIV.contains(&lemma) {
        return;
    }
    // Hilfsverb „lassen“ oder zwei Pronomen: unsicher.
    if ws
        .iter()
        .any(|w| w.lower() == "lassen" || w.lower() == "lässt")
    {
        return;
    }
    let mut hit: Option<(usize, &str)> = None;
    for (i, w) in ws.iter().enumerate() {
        if i == vi || !word_ok(w) {
            continue;
        }
        let ziel = match (w.text, w.lower().as_ref()) {
            ("Ihnen", _) => "Sie",
            (_, "mir") => "mich",
            (_, "dir") => "dich",
            (_, "ihm") => "ihn",
            (_, "ihnen") => "sie",
            _ => continue,
        };
        if hit.is_some() {
            return;
        }
        hit = Some((i, ziel));
    }
    let Some((pi, ziel)) = hit else { return };
    let p = &ws[pi];
    if pi == 0
        || ws[pi - 1].an.iter().any(|a| a.tag.starts_with("PRP"))
        || ws.get(pi + 1).is_some_and(|n| {
            n.an.iter().any(|a| a.tag.starts_with("PRP"))
                && !LOCATION_PREPOSITIONS_AFTER_PRONOUN.contains(&n.lower().as_ref())
        })
        || further_phrase(ws, pi)
    {
        return;
    }
    // Koordination („von Tante und mir“), Vergleich und Reflexivdativ („ich mir“, „du dir“) sowie Verbpartikel außer an/ein/ab/auf/aus/mit: kein Befund.
    let p_l = ws[pi].lower();
    if matches!(
        ws[pi - 1].lower().as_ref(),
        "und" | "oder" | "als" | "wie" | "sowie" | "noch"
    ) || ws
        .iter()
        .any(|x| (p_l == "mir" && x.lower() == "ich") || (p_l == "dir" && x.lower() == "du"))
        || ws.iter().enumerate().any(|(i, x)| {
            i != vi
                && x.an.iter().any(|a| &*a.tag == "ZUS")
                && !x.an.iter().any(|a| {
                    !a.tag.starts_with("ZUS")
                        && !a.tag.starts_with("PRP")
                        && !a.tag.starts_with("ADV")
                })
                && !matches!(
                    x.lower().as_ref(),
                    "an" | "ein" | "ab" | "auf" | "aus" | "mit"
                )
        })
    {
        return;
    }
    // Hinter dem Pronomen folgt kein Nomen oder Begleiter (das ist geprüft); ein Komma, Doppelpunkt oder Zeilenumbruch im Teilsatz schließt aus.
    if !smooth(ctx, ws[0].start, ws[ws.len() - 1].end) {
        return;
    }
    // Zeitpunkt der Verbform: das Verb steht als Infinitiv, Partizip oder finit im Teilsatz; Passiv und Zustand ausgeschlossen (kein „sein“ als Vollverb gezählt).
    let ziel = if p.first_upper() && p.text != "Ihnen" {
        gross_wie(p.text, ziel)
    } else {
        ziel.to_string()
    };
    report_silent(
        ctx,
        ID_KASUS_0031,
        p.start,
        p.end,
        vec![Replacement {
            value: ziel.clone(),
            safety: EditSafety::SingleToken,
        }],
        vec![
            ev("pronoun", p.text),
            ev("verb", lemma),
            ev("expected", &ziel),
            ev("structure", "akkusativverb-dativpronomen"),
        ],
        900,
    );
}

/// KASUS-0032: „am“ vor einer Uhrzeit.
fn am_uhrzeit(ctx: &mut Ctx, ws: &[Wd]) {
    for w in ws {
        if !word_ok(w) || w.lower() != "am" {
            continue;
        }
        let Some(rest) = ctx.text.get(w.end as usize..) else {
            continue;
        };
        let b = rest.as_bytes();
        let mut i = 0;
        while i < b.len() && b[i] == b' ' {
            i += 1;
        }
        let s0 = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == s0 || i - s0 > 2 || s0 == 0 {
            continue;
        }
        if i < b.len()
            && matches!(b[i], b'.' | b':' | b' ')
            && b.get(i + 1).is_some_and(u8::is_ascii_digit)
            && b.get(i + 2).is_some_and(u8::is_ascii_digit)
            && !b.get(i + 3).is_some_and(u8::is_ascii_digit)
        {
            i += 3;
        } else if i < b.len() && b[i] == b'.' {
            // „am 10. Uhr“
            i += 1;
        }
        while i < b.len() && b[i] == b' ' {
            i += 1;
        }
        let Some(nach) = rest.get(i..) else { continue };
        if !(nach.starts_with("Uhr")
            && !nach[3..].chars().next().is_some_and(char::is_alphanumeric))
        {
            continue;
        }
        let ziel = gross_wie(w.text, "um");
        report_silent(
            ctx,
            ID_KASUS_0032,
            w.start,
            w.end,
            vec![Replacement {
                value: ziel.clone(),
                safety: EditSafety::SingleToken,
            }],
            vec![
                ev("word", w.text),
                ev("expected", &ziel),
                ev("structure", "am-uhrzeit"),
            ],
            900,
        );
        return;
    }
}

/// VERB-0027: „wurde“ + Infinitiv.
fn wurde_infinitiv(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(last) = ws.last() else { return };
    if ws.len() < 3
        || !word_ok(last)
        || last.first_upper()
        || last.an.iter().any(|a| a.tag.starts_with("ADJ"))
        || !last.an.iter().any(|a| {
            a.tag.starts_with("VER:INF")
                || a.tag.starts_with("VER:AUX:INF")
                || a.tag.starts_with("VER:MOD:INF")
        })
    {
        return;
    }
    if ws.iter().any(|w| {
        w.an.iter()
            .any(|a| a.tag.starts_with("VER:PA2") || a.tag.starts_with("PA2"))
            || w.lower() == "zu"
    }) {
        return;
    }
    for (i, w) in ws.iter().enumerate() {
        if i + 1 == ws.len() || !word_ok(w) {
            continue;
        }
        let ziel = match w.lower().as_ref() {
            "wurde" => "würde",
            "wurden" => "würden",
            "wurdest" => "würdest",
            "wurdet" => "würdet",
            _ => continue,
        };
        // Alle finiten Lesarten sind Präteritum von „werden“; kein weiteres eindeutig finites Wort.
        let fin: Vec<_> =
            w.an.iter()
                .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
                .collect();
        if fin.is_empty() || !fin.iter().all(|a| &*a.lemma == "werden") {
            continue;
        }
        if ws
            .iter()
            .enumerate()
            .any(|(j, x)| j != i && clearly_finite(x))
        {
            continue;
        }
        let z = gross_wie(w.text, ziel);
        report_silent(
            ctx,
            ID_VERB_0027,
            w.start,
            w.end,
            vec![Replacement {
                value: z.clone(),
                safety: EditSafety::SingleToken,
            }],
            vec![
                ev("verb", w.text),
                ev("expected", &z),
                ev("structure", "wurde-infinitiv"),
            ],
            900,
        );
        return;
    }
}

/// Verben, nach denen ein bloßer Infinitiv stehen kann („um das Haus laufen“ mit Modalverb): VERB-0028 entfällt.
const BLANKER_INF: &[&str] = &[
    "können", "müssen", "wollen", "sollen", "dürfen", "mögen", "möchten", "lassen", "werden",
    "sehen", "hören", "helfen", "scheinen", "heißen",
];
const TRENNBAR: &[&str] = &[
    "an", "auf", "ab", "aus", "ein", "mit", "vor", "weg", "zurück", "fest", "fort", "zusammen",
    "nach", "her", "hin", "los", "um", "hoch", "frei", "weiter", "heraus", "hinaus",
];

/// VERB-0028: „um“ + Infinitiv ohne „zu“.
fn um_without_zu(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(last) = ws.last() else { return };
    if ws.len() < 3
        || !word_ok(last)
        || last.first_upper()
        || !last.an.iter().any(|a| a.tag.starts_with("VER:INF"))
        || !pure_verb(last)
    {
        return;
    }
    if ws
        .iter()
        .any(|w| w.lower() == "zu" || w.lower() == "zum" || w.lower() == "zur")
    {
        return;
    }
    for i in 0..ws.len() - 2 {
        let w = &ws[i];
        if w.lower() != "um" || w.first_upper() || !praeposition(w) {
            continue;
        }
        // Davor ein finites Vollverb (kein Modalverb o. Ä.), zwischen um und Infinitiv eine Phrase ohne Zahl und ohne weiteres Verb.
        let davor = &ws[..i];
        if (i > 0 && !davor.iter().any(|x| x.any_finite() && pure_verb(x)))
            || (i == 0
                && !ctx
                    .text
                    .get(..w.start as usize)
                    .is_some_and(|t| t.trim_end().ends_with(',')))
            || davor.iter().any(|x| {
                x.an.iter()
                    .any(|a| BLANKER_INF.contains(&&*a.lemma) && a.tag.starts_with("VER"))
            })
            || davor.iter().any(|x| {
                matches!(
                    x.lower().as_ref(),
                    "sich" | "mich" | "dich" | "uns" | "euch"
                )
            })
            || matches!(
                last.an
                    .iter()
                    .find(|a| a.tag.starts_with("VER:INF"))
                    .map_or("", |a| &*a.lemma),
                "kümmern"
                    | "bewerben"
                    | "bemühen"
                    | "sorgen"
                    | "kämpfen"
                    | "bitten"
                    | "streiten"
                    | "handeln"
                    | "betteln"
            )
        {
            continue;
        }
        let middle = &ws[i + 1..ws.len() - 1];
        // Eine Präpositionalgruppe zwischen „um“ und Infinitiv oder ein „zu“ hinter dem Teilsatz (Zeilenumbruch): kein Befund.
        if middle.iter().any(|x| {
            x.an.iter().any(|a| a.tag.starts_with("PRP"))
                && !x
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("PRO") || a.tag.starts_with("ART"))
        }) || ctx
            .text
            .get(last.end as usize..)
            .is_some_and(|r| r.trim_start().starts_with("zu "))
        {
            continue;
        }
        if middle
            .iter()
            .filter(|x| {
                x.first_upper()
                    && x.an
                        .iter()
                        .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))
            })
            .count()
            > 1
        {
            continue;
        }
        if middle.iter().any(|x| {
            x.number
                || x.text.chars().any(|c| c.is_ascii_digit())
                || x.any_finite() && clearly_finite(x)
                || x.an
                    .iter()
                    .any(|a| a.tag.starts_with("KON") && !a.tag.starts_with("KON:INF"))
                || x.lower() == "herum"
                || x.lower() == "so"
        }) {
            continue;
        }
        let lm = last.lower();
        let lemma = last
            .an
            .iter()
            .find(|a| a.tag.starts_with("VER:INF"))
            .map(|a| a.lemma.to_string())
            .unwrap_or_default();
        let mut values = vec![format!("zu {}", last.text)];
        if let Some(p) = TRENNBAR
            .iter()
            .find(|p| lm.starts_with(**p) && lm.len() > p.len() + 2 && lemma == lm)
        {
            values = vec![format!(
                "{}zu{}",
                &last.text[..p.len()],
                &last.text[p.len()..]
            )];
        }
        let repl: Vec<Replacement> = values
            .iter()
            .map(|v| Replacement {
                value: v.clone(),
                safety: EditSafety::SingleToken,
            })
            .collect();
        report_silent(
            ctx,
            ID_VERB_0028,
            last.start,
            last.end,
            repl,
            vec![
                ev("verb", last.text),
                ev("expected", &values[0]),
                ev("structure", "um-ohne-zu"),
            ],
            900,
        );
        return;
    }
}

/// Prüft einen Satz mit den Regeln des Pakets 19 Teil A (Kasus, Verben, Funktionswörter).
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
    for part in sicht.parts.iter() {
        if part.rede {
            continue;
        }
        let ws = sicht.word_range(part);
        if ws.len() < 2 || with_line_break(ctx, ws) {
            continue;
        }
        ditransitiv_pronomen(ctx, ws);
        akk_verb_dativ(ctx, ws);
        am_uhrzeit(ctx, ws);
        wurde_infinitiv(ctx, ws);
        um_without_zu(ctx, ws);
    }
}
