// W7-GrammatikEngine: Regel KONTEXT-0008 (Höflichkeitsgroßschreibung „Sie“), M4-D11, GL-P3 (Präzision), vorbehaltlich C0.
// Anker: RW2024 § 65 (Anredepronomen Sie und das Possessivpronomen Ihr sowie flektierte Formen werden großgeschrieben).
// § 66 (du, ihr, dein, euer, sich bleiben klein) ist Ausschluss: für diese Wörter gibt es hier keinen Befund.
// Gemeldet wird nur eine Anrede, die aus dem Satzbau eindeutig ist (Mehrdeutigkeit ergibt keinen Befund; „sie“ ist
// auch dritte Person Plural):
//   (a) Imperativ: der Satz beginnt nach einem Satzzeichen oder einer öffnenden Anführung mit einer pluralischen
//       Präsensform (bei vorangestelltem „Bitte“ folgt das Verb an Position 1, RK-D-070), direkt danach folgt „sie“
//       kleingeschrieben, das Verb ist das einzige finite Wort des Satzes, und der
//       Satz endet mit „!“ (Befund, Konfidenz 900) oder mit „.“ (GL-P3: Hinweis, Konfidenz 850). Ohne Fragezeichen kann
//       der Satz auch eine Frage über andere Personen sein („Kommen sie morgen.“ ohne „?“); deshalb entscheidet bei „.“
//       die Bedeutung. Ersatz „Sie“ (SingleToken) bzw. Vorschlag (SuggestOnly).
//   (b) Frage in direkter Rede: wie (a), aber der Satz endet mit „?“, Verb und „sie“ stehen in direkter Rede, und im
//       Satz steht in der Mitte eine großgeschriebene Anredeform (Sie, Ihr, Ihre, Ihren, Ihrem, Ihrer, Ihres, Ihnen,
//       Ihrs). GL-P3: Hinweis (Konfidenz 820), denn „sie“ kann auch die dritte Person Plural sein („Haben sie Ihren
//       Schlüssel?“, Ihren als Besitz der angesprochenen Person): die Bedeutung entscheidet.
// Ausschluss: Verb oder „sie“ außerhalb desselben Teilsatzes, unbekannte oder deklarierte Wörter, Lesarten außerhalb der
// geprüften Wortarten. Komplexität je Satz: O(W · K) mit W Wörtern und K Lesarten je Wort.
use super::satz::{lesart_any, lesarten_alle, SentenceView};
use super::Fund;
use crate::contract::{token_flags, EditSafety, Kind, Replacement};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

/// Regel-ID Höflichkeitsgroßschreibung.
pub const REGEL_HOEFLICH: &str = "OG-DE-KONTEXT-0008";
/// Konfidenz Zweig (a), Imperativ mit Anredeform und Ausrufezeichen (GL-P3: eindeutig).
pub const KONF_HOEFLICH_IMPERATIV: u16 = 900;
/// Konfidenz des Hinweises (a) mit Punkt: Aufforderung oder Frage über andere Personen (die Bedeutung entscheidet).
pub const KONF_HINWEIS_HOEFLICH_IMPERATIV: u16 = 850;
/// Konfidenz des Hinweises (b), Frage in direkter Rede mit Anredeform im Satz (die Bedeutung entscheidet).
pub const KONF_HINWEIS_HOEFLICH_FRAGE: u16 = 820;

/// Großgeschriebene Anredeformen, die in der Satzmitte eine Anrede mit Sie belegen.
const ANREDE_MITTE: [&str; 9] = [
    "Sie", "Ihr", "Ihre", "Ihren", "Ihrem", "Ihrer", "Ihres", "Ihnen", "Ihrs",
];

/// Prüft „sie“ an Position 1 des Satzes (Verb an Position 0) oder, nach einem „bitte“ am Satzanfang, an Position 2
/// („Bitte nehmen sie Platz!“, Verb an Position 1). Komplexität O(W · K).
pub fn check(text: &str, s: &SentenceView, satzzeichen: u32, out: &mut Vec<Fund>) {
    let Some(regel) = rule_index(REGEL_HOEFLICH) else {
        return;
    };
    // „bitte“ vor dem Verb ist Aufforderungspartikel (RK-D-070, Imperativ mit „sie“): das Verb folgt an Position 1.
    let bitte = s.worte.first().is_some_and(|w| w.wd.lower() == "bitte");
    let vi = usize::from(bitte);
    let (Some(verb), Some(sie)) = (s.worte.get(vi), s.worte.get(vi + 1)) else {
        return;
    };
    if sie.wd.text != "sie" || !lesart_any(sie.wd, |x| x.starts_with("PRO:PER:NOM")) {
        return;
    }
    // Verb und „sie“ stehen im selben Teilsatz (kein Komma dazwischen); das Verb ist pluralisch im Präsens.
    if verb.part != sie.part || !pluralisch_praesens(verb.wd) {
        return;
    }
    // Das Verb ist das einzige finite Wort des Satzes. Konditionalsätze ohne „wenn“ („Sind sie zu stark, so …“) und
    // Nebensätze haben eine zweite finite Verbform und scheiden aus. Zählt werden nur Wörter, deren Lesarten alle Verben
    // sind; „bitte“ ist Adverb und zugleich 1. Person Singular von „bitten“ und bleibt deshalb außen vor.
    if s.worte
        .iter()
        .enumerate()
        .any(|(k, x)| k != vi && x.wd.any_finite() && lesarten_alle(x.wd, |t| t.starts_with("VER")))
    {
        return;
    }
    // Der Satz beginnt nach einem Satzzeichen oder einer öffnenden Anführung, nicht nach einer schließenden
    // Anführung (Sprechersatz „…“, sagten sie). Der Satzanfang ist das erste Wort des Satzes (bei „bitte“ also „bitte“).
    let head = s.worte.first().map_or(verb.wd.start, |w| w.wd.start);
    let before = text.get(..head as usize).unwrap_or("").trim_end();
    if !(before.is_empty() || before.ends_with(['.', '!', '?', '…', '„'])) {
        return;
    }
    if satzzeichen == u32::from('!') {
        out.push(finding(
            regel,
            sie,
            verb,
            KONF_HOEFLICH_IMPERATIV,
            "imperativ",
            Kind::Error,
        ));
        return;
    }
    if satzzeichen == u32::from('.') {
        out.push(finding(
            regel,
            sie,
            verb,
            KONF_HINWEIS_HOEFLICH_IMPERATIV,
            "imperativ",
            Kind::Hint,
        ));
        return;
    }
    // Frage: nur in direkter Rede, mit einer Anredeform in der Satzmitte.
    if satzzeichen != u32::from('?')
        || verb.flags & token_flags::IN_SPEECH == 0
        || sie.flags & token_flags::IN_SPEECH == 0
    {
        return;
    }
    let anrede = s
        .worte
        .iter()
        .enumerate()
        .any(|(k, x)| k >= 2 && ANREDE_MITTE.contains(&x.wd.text));
    if anrede {
        out.push(finding(
            regel,
            sie,
            verb,
            KONF_HINWEIS_HOEFLICH_FRAGE,
            "frage",
            Kind::Hint,
        ));
    }
}

/// Pluralisch im Präsens: mindestens eine finite Lesart im Plural und Präsens, und keine finite Indikativlesart im
/// Singular (Verbform der Anrede). Konjunktivformen ohne Präsens (wären, sollten) scheiden aus. Komplexität O(K).
fn pluralisch_praesens(w: &Wd) -> bool {
    !w.declared
        && !w.number
        && lesart_any(w, |t| {
            tags::finite(t).is_some_and(|f| f.number == "PLU" && f.tense == "PRÄ")
        })
        && !lesart_any(w, |t| {
            tags::finite(t)
                .is_some_and(|f| f.number == "SIN" && (f.tense == "PRÄ" || f.tense == "PRT"))
        })
}

/// Baut den Befund für „sie“ mit dem Ersatz „Sie“. Hinweise tragen das Merkmal „bedeutung“ und nur Vorschläge. Komplexität O(1).
fn finding(
    regel: u16,
    sie: &super::satz::Wort<'_, '_>,
    verb: &super::satz::Wort<'_, '_>,
    confidence: u16,
    struktur: &str,
    kind: Kind,
) -> Fund {
    let hinweis = kind == Kind::Hint;
    let mut features = vec![
        ev("anchor", verb.wd.text),
        ev("pronoun", sie.wd.text),
        ev("verb", verb.wd.text),
        ev("structure", struktur),
        ev("expected", "Sie"),
    ];
    if hinweis {
        features.push(ev("bedeutung", "offen"));
    }
    (
        Finding {
            rule: regel,
            start: sie.wd.start,
            end: sie.wd.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: "Sie".to_string(),
                safety: if hinweis {
                    EditSafety::SuggestOnly
                } else {
                    EditSafety::SingleToken
                },
            }],
            konfidenz: confidence,
            evidence: features,
        },
        kind,
    )
}
