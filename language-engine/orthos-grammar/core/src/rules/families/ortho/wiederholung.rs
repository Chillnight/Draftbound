// W7-GrammatikEngine J-1 (Gruppe B: GERMAN_WORD_REPEAT_RULE), vorbehaltlich C0. Regel OG-DE-ORTHO-0017 (doppeltes Wort).
// Herkunft: LT GermanWordRepeatRule und WordRepeatRule (LGPL-2.1, G30); Umsetzung neu. Auslösung: zwei gleiche Wörter direkt
// hintereinander (ein Leerzeichen dazwischen, ohne Satzzeichen). Geschlossene Wortklasse (Artikel, Pronomen, Konjunktion,
// Präposition, Hilfsverb; geschlossene Liste unten): Befund error (Konfidenz 900), Vorschlag das erste Wort. Inhaltswörter:
// Hinweis (Konfidenz 850), weil Verdopplung als Stilmittel vorkommt. Ausgenommen: Einzelbuchstaben, zwei großgeschriebene Wörter
// (Namen wie „Phi Phi“), Interjektionen und Lautmalerei, feste Wendungen (Fachurteil nach G27, geschlossene Liste).
// F14-K (version 3): behind an opener in the sentence two equal finite forms may end a verb-final clause and open the main clause with the
// comma between them missing (rules/clause.rs doubled_form_behind_opener): one likely error without a value (structure
// `doppelte-verbform`), whatever the class of the word, so that no click deletes a verb and the place is marked while typing.
// Rework 1: whether the rule runs, which pair it reads and the opener before the first form are tests of rules/clause.rs that OG-DE-VERB-0023
// asks too (clause::doubled_verb_form_reported): that rule gives up its report only where this one gives the finding of decision 3.
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, Sentence, Token, TokenKind};
use crate::rules::clause::{
    doubled_word_rule, first_form_behind_opener, pair_read_by_doubled_word,
};
use crate::rules::sicht::SatzView;
use crate::rules::{ev, Ctx, Finding, NO_INSERTION};

/// Konfidenz sicherer Fehler (certain) und Hinweis (unter 900).
const KONF_FEHLER: u16 = 900;
const KONF_HINWEIS: u16 = 850;
/// F14-K: confidence of the doubled verb form behind an opener (error/likely, G34: shown as a likely error, never applied by a click).
const KONF_VERBFORM: u16 = 850;
/// F14-K: the structure of that finding (its own template in explain.mjs).
const DOPPELTE_VERBFORM: &str = "doppelte-verbform";

/// Geschlossene Wortklassen (Artikel, Pronomen, Konjunktionen, Präpositionen, Hilfsverben), Kleinschreibung.
const GESCHLOSSEN: &[&str] = &[
    // Artikel
    "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer", "eines",
    // Pronomen
    "ich", "du", "er", "sie", "es", "wir", "ihr", "mich", "dich", "sich", "mir", "dir", "ihm",
    "ihn", "ihnen", "uns", "euch", "man", "mein", "dein", "sein", "unser", "euer", "dieser",
    "diese", "dieses", "jener", "welcher", "welche", "was", "wer", "wen", "wem", "wessen",
    "jemand", "niemand", "etwas", "nichts", "alle", "keine", "kein", // Konjunktionen
    "und", "oder", "aber", "denn", "sondern", "dass", "weil", "wenn", "ob", "als", "wie", "da",
    "sowie", "obwohl", "damit", "falls", "sodass", // Präpositionen
    "in", "an", "auf", "mit", "von", "zu", "bei", "nach", "aus", "für", "um", "über", "unter",
    "vor", "hinter", "neben", "zwischen", "durch", "gegen", "ohne", "bis", "seit", "während",
    "wegen", "trotz", "statt", "im", "am", "vom", "zum", "zur", // Hilfsverben
    "ist", "sind", "war", "waren", "hat", "haben", "hatte", "hatten", "bin", "bist", "seid", "sei",
    "wird", "werden", "wurde", "wurden", "wäre", "wären", "hätte", "hätten",
];

/// Ausnahmen: Interjektionen und Lautmalerei (Kleinschreibung). Literarische Wiederholung (LITERARISCH) wird nie gemeldet.
const AUSNAHMEN: &[&str] = &[
    "bla", "piep", "wau", "hui", "ha", "ho", "hi", "oh", "ah", "ach", "ja", "hm", "äh", "ähm",
    "na", "ne", "tja", "hallo", "doch", "pst", "tick", "tack", "klick", "klack", "klopf", "rums",
    "bum", "boom", "peng", "zack", "hopp", "tschüs", "tschüss", "ui", "hurra", "hip", "dong",
    "ding", "brr", "pff", "huch", "jaja", "sch", "tschau", "bumm", "rumms", "klingel",
];

/// Literarische Wiederholung (Paket 5, K11, Leitfaden): Verstärkung und Bekräftigung durch Wiederholung („nein, nein“, „sehr, sehr“,
/// „immer weiter“). Diese Wörter werden nie gemeldet, auch nicht als Hinweis.
const LITERARISCH: &[&str] = &[
    "nein", "sehr", "ganz", "gern", "gerne", "immer", "schon", "nur", "lange", "bald", "weit",
    "hier", "dort", "so", "genau", "eben", "fast", "kaum", "viel", "wenig", "langsam", "schnell",
    "leise", "laut", "endlich", "wirklich", "echt", "total", "nie", "niemals", "gar", "hin", "her",
    "fort", "wieder", "weiter", "bloß", "sogar",
];

/// Feste Wendung mit Wortverdopplung (Fachurteil, Paket 5 K11): „Man kann nicht nicht kommunizieren“. Nur „nicht nicht“ nach
/// einem Modalverb ist die Fügung; sonst bleibt „nicht nicht“ ein Hinweis (Verdopplung als Tippfehler oder Stilmittel).
const MODALVERBEN_VOR_NICHT: &[&str] = &[
    "kann",
    "können",
    "konnte",
    "konnten",
    "könnte",
    "könnten",
    "kannst",
    "könntest",
    "konntest",
];

/// Feste Wendungen mit Wortverdopplung (Anti-Muster LT, Fachurteil): „wer wer“ bleibt ohne Befund.
const FESTE_WENDUNGEN: &[(&str, &str)] = &[("wer", "wer")];

/// Text eines Tokens.
fn tok_text<'t>(text: &'t str, t: &Token) -> &'t str {
    text.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// Wörter direkt vor der Doppelung (bis zwei Wörter), nach denen eine Doppelung aus Pronomen und Artikel korrekt sein kann:
/// Nebensatz- und Relativwörter, Konjunktionen, Kopula und Vergleich („als wäre das das Wichtigste“, „wenn das das Wort ist“,
/// „mit denen sie sie zerschmettern“, „und die die zweite Wohnung“).
const KONTEXT_AUSNAHME: &[&str] = &[
    "wenn", "dass", "daß", "ob", "weil", "als", "wie", "da", "damit", "falls", "obwohl", "bis",
    "während", "sodass", "indem", "nachdem", "bevor", "sobald", "solange", "wo", "denen",
    "welchen", "welche", "und", "oder", "aber", "sondern", "denn", "ist", "sind", "war", "waren",
    "wäre", "wären", "sei", "seien", "bleibt", "blieb", "bleiben", "wird", "wurde", "würde",
    "scheint", "schien", "mir", "dir", "ihm", "uns", "euch", "ihnen",
];

/// Präpositionen vor einem Relativpronomen („in der der Klub“, „mit der der Infanterist“): nur bei der, die, das.
const PRAEPOSITIONEN: &[&str] = &[
    "in", "mit", "von", "zu", "auf", "an", "bei", "aus", "nach", "vor", "hinter", "unter", "über",
    "neben", "zwischen", "durch", "gegen", "für", "ohne", "um", "seit", "wegen", "trotz", "statt",
    "während", "bis",
];

/// Index des letzten Tokens vor k, das kein Leerraum ist.
fn before_without_whitespace(seg: &Segmentation, k: usize) -> Option<usize> {
    (0..k).rev().find(|&j| {
        seg.tokens
            .get(j)
            .is_some_and(|t| t.kind != TokenKind::Space)
    })
}

/// Prüft einen Satz auf doppelte Wörter direkt hintereinander (OG-DE-ORTHO-0017). F14-K: `view` is the shared word view of the sentence
/// (None where it is invalid: every place reads as before).
pub fn check(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, view: Option<&SatzView<'_>>) {
    // Rework 1: modern spelling and not switched off (shared with OG-DE-VERB-0023; ortho.rs calls this check only in modern spelling).
    let Some(regel) = doubled_word_rule(ctx) else {
        return;
    };
    let text = ctx.text;
    let from = satz.tok_start as usize;
    let to = (satz.tok_end as usize).min(seg.tokens.len());
    for k in from..to.saturating_sub(2) {
        let (Some(a), Some(b)) = (seg.tokens.get(k), seg.tokens.get(k + 2)) else {
            break;
        };
        // Rework 1: two word tokens with exactly one blank between them (the pair test shared with OG-DE-VERB-0023).
        if !pair_read_by_doubled_word(text, seg, k) {
            continue;
        }
        let (wa, wb) = (tok_text(text, a), tok_text(text, b));
        // Vorprüfung ohne Kopie: nur identische Schreibung ist eine Doppelung (Groß- gegen Kleinschreibung ist keine, siehe unten).
        // Ungleiche Wörter enden hier ohne Kleinschreibung (Laufzeit, Runde 2; gleiches Ergebnis).
        if wa != wb {
            continue;
        }
        let klein = wa.to_lowercase();
        if wa.chars().count() < 2
            || AUSNAHMEN.contains(&klein.as_str())
            || LITERARISCH.contains(&klein.as_str())
        {
            continue;
        }
        if FESTE_WENDUNGEN
            .iter()
            .any(|(x, y)| *x == klein && *y == klein)
        {
            continue;
        }
        // P5 (K11): „nicht nicht“ ist nur nach einem Modalverb die Fügung („Man kann nicht nicht kommunizieren“); sonst Hinweis.
        if klein == "nicht" {
            let modal = before_without_whitespace(seg, k)
                .map(|j| tok_text(text, &seg.tokens[j]).to_lowercase())
                .into_iter()
                .chain(
                    before_without_whitespace(seg, k)
                        .and_then(|j| before_without_whitespace(seg, j))
                        .map(|j| tok_text(text, &seg.tokens[j]).to_lowercase()),
                )
                .any(|v| MODALVERBEN_VOR_NICHT.contains(&v.as_str()));
            if modal {
                continue;
            }
        }
        // P6a (Beurteilung ORTHO-0017): Pronomenpaare mit zwei verschiedenen Satzfunktionen („sehen sie sie für feige“) sind keine
        // Doppelung.
        if klein == "sie" {
            continue;
        }
        // Zwei großgeschriebene Wörter sind ein Name (Phi Phi, Li Li, Wagga Wagga) und bleiben ohne Befund.
        if wa.chars().next().is_some_and(|c| c.is_uppercase())
            && wb.chars().next().is_some_and(|c| c.is_uppercase())
        {
            continue;
        }
        // Anrede mit Objektpronomen („Waschen Sie sie“, „Können Sie sie“): Groß- und Kleinschreibung unterscheiden die Wörter.
        if klein == "sie" && wa != wb {
            continue;
        }
        // Relativkonstruktion („die Schals, die die Koban strickt“) und Prädikat nach Kopula oder „als“ („als wäre das das Wichtigste“):
        // die Doppelung ist dort korrekt.
        let before_1 = before_without_whitespace(seg, k);
        let before = before_1.map(|j| tok_text(text, &seg.tokens[j]).to_lowercase());
        let before_2 = before_1
            .and_then(|j| before_without_whitespace(seg, j))
            .map(|j| tok_text(text, &seg.tokens[j]).to_lowercase());
        // Groß- gegen Kleinschreibung (Nomen und Verb: „Waren waren“) ist keine Doppelung.
        if wa != wb {
            continue;
        }
        // Relativkonstruktion nach Komma oder nach einer Präposition („in der der Klub“), Nebensatz- oder Vergleichswort
        // („wenn das das richtige Wort ist“, „daß sie sie dreimal“), Kopula („wäre das das Erwünschteste“): korrekt.
        if matches!(
            klein.as_str(),
            "der" | "die" | "das" | "den" | "dem" | "des" | "sie" | "er" | "ihr"
        ) {
            let kontext =
                |w: &Option<String>| w.as_deref().is_some_and(|v| KONTEXT_AUSNAHME.contains(&v));
            let relativ_after_praeposition = matches!(klein.as_str(), "der" | "die" | "das")
                && before
                    .as_deref()
                    .is_some_and(|v| PRAEPOSITIONEN.contains(&v));
            if before.as_deref() == Some(",")
                || kontext(&before)
                || kontext(&before_2)
                || relativ_after_praeposition
            {
                continue;
            }
        }
        let anker = format!("{wa} {wb}");
        // F14-K (version 3): the first form may end a verb-final clause behind an opener (doubled_form_behind_opener on its word in the
        // view; the test is shared with OG-DE-VERB-0023): one likely error without a value instead of today's finding (release decision 3).
        if view.is_some_and(|view| first_form_behind_opener(view, k)) {
            ctx.push(Finding {
                rule: regel,
                start: a.start,
                end: b.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: Vec::new(),
                konfidenz: KONF_VERBFORM,
                evidence: vec![ev("anchor", &anker), ev("structure", DOPPELTE_VERBFORM)],
            });
            continue;
        }
        // Mehrdeutig: „sie sie“ und „er er“ (Subjekt und Objekt) und „ihr ihr“ (Dativ und Possessiv) sind grammatisch möglich;
        // die Befundart ist dann nur ein Hinweis (G24).
        let ambiguous = matches!(klein.as_str(), "sie" | "er" | "ihr");
        let closed = GESCHLOSSEN.contains(&klein.as_str()) && !ambiguous;
        let b_finding = Finding {
            rule: regel,
            start: a.start,
            end: b.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: wa.to_string(),
                safety: if closed {
                    EditSafety::MultiToken
                } else {
                    EditSafety::SuggestOnly
                },
            }],
            konfidenz: if closed { KONF_FEHLER } else { KONF_HINWEIS },
            evidence: vec![
                ev("anchor", &anker),
                ev(
                    "structure",
                    if closed {
                        "geschlossene-klasse"
                    } else {
                        "inhaltswort"
                    },
                ),
                ev("expected", wa),
            ],
        };
        if closed {
            ctx.push(b_finding);
        } else {
            ctx.push_with_kind(b_finding, Kind::Hint);
        }
    }
}
