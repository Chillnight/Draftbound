// W7-GrammatikEngine Paket 19 Teil A (Satzbau, Pronomen, Kasus-Rest, Verben, Funktionswörter): Regressionstests.
// Alle Sätze sind synthetisch. Positivfälle prüfen Regel, Spanne und ersten Vorschlag, Negativfälle, dass keine der neuen Regeln einen Befund liefert.
// Lexikon wie in p18a_tests.rs.
use crate::contract::{RawFinding, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, EPOCHE_MODERN, RULES};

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

fn alle(lex: &CoreLexicon, text: &str) -> Vec<RawFinding> {
    let mut mask = 0u64;
    for id in ["DB-DE-COMMA-0002", "DB-DE-COMMA-0006"] {
        if let Some(i) = rule_index(id) {
            mask |= 1u64 << i;
        }
    }
    crate::check_text_epoche(text, Region::De, lex, mask, EPOCHE_MODERN).1
}

/// Befunde einer Regel: (Spanne, erster Vorschlag).
fn findings(lex: &CoreLexicon, text: &str, id: &str) -> Vec<(String, Option<String>)> {
    alle(lex, text)
        .into_iter()
        .filter(|f| RULES.get(f.rule as usize).map_or("", |r| r.id) == id)
        .map(|f| {
            (
                text.get(f.start as usize..f.end as usize)
                    .unwrap_or("")
                    .to_string(),
                f.replacements.first().map(|r| r.value.clone()),
            )
        })
        .collect()
}

/// (Satz, Regel, erwartete Spanne, erster Vorschlag)
const POSITIV: &[(&str, &str, &str, &str)] = &[
    (
        "Er sagt, dass er ist müde.",
        "OG-DE-STELLUNG-0003",
        "ist müde",
        "müde ist",
    ),
    (
        "Ich weiß nicht, ob er kommt morgen.",
        "OG-DE-STELLUNG-0003",
        "kommt morgen",
        "morgen kommt",
    ),
    (
        "Er glaubt, dass sie hat das Buch gelesen.",
        "OG-DE-STELLUNG-0003",
        "hat das Buch gelesen",
        "das Buch gelesen hat",
    ),
    (
        "Wenn ich Zeit habe, ich komme vorbei.",
        "OG-DE-STELLUNG-0004",
        "ich komme",
        "komme ich",
    ),
    (
        "Wenn es regnet, wir bleiben zu Hause.",
        "OG-DE-STELLUNG-0004",
        "wir bleiben",
        "bleiben wir",
    ),
    (
        "Deshalb ich bleibe zu Hause.",
        "OG-DE-STELLUNG-0005",
        "ich bleibe",
        "bleibe ich",
    ),
    (
        "Am Montag ich gehe ins Kino.",
        "OG-DE-STELLUNG-0005",
        "ich gehe",
        "gehe ich",
    ),
    (
        "Im Jahr 2020 wir sind nach Wien umgezogen.",
        "OG-DE-STELLUNG-0005",
        "wir sind",
        "sind wir",
    ),
    (
        "Ich bleibe zu Hause, weil dass es regnet.",
        "OG-DE-STELLUNG-0006",
        "weil dass",
        "weil",
    ),
    (
        "Er kam nicht, obwohl aber er es versprochen hatte.",
        "OG-DE-STELLUNG-0006",
        "obwohl aber",
        "obwohl",
    ),
    ("Er zeigt mich das Haus.", "OG-DE-KASUS-0030", "mich", "mir"),
    (
        "Geben Sie mich mein Geld zurück!",
        "OG-DE-KASUS-0030",
        "mich",
        "mir",
    ),
    ("Kannst du mir besuchen?", "OG-DE-KASUS-0031", "mir", "mich"),
    ("Ich besuche ihm morgen.", "OG-DE-KASUS-0031", "ihm", "ihn"),
    (
        "Wir treffen uns am 14 00 Uhr.",
        "OG-DE-KASUS-0032",
        "am",
        "um",
    ),
    ("Er kommt am 7:00 Uhr.", "OG-DE-KASUS-0032", "am", "um"),
    (
        "Ich wurde mich sehr freuen.",
        "OG-DE-VERB-0027",
        "wurde",
        "würde",
    ),
    (
        "Wir wurden gern kommen.",
        "OG-DE-VERB-0027",
        "wurden",
        "würden",
    ),
    (
        "Er geht in die Stadt um Brot kaufen.",
        "OG-DE-VERB-0028",
        "kaufen",
        "zu kaufen",
    ),
    (
        "Sie kam, um Brot kaufen.",
        "OG-DE-VERB-0028",
        "kaufen",
        "zu kaufen",
    ),
    ("Wie geht es du?", "OG-DE-KASUS-0033", "du", "dir"),
    ("Wie geht es Sie?", "OG-DE-KASUS-0033", "Sie", "Ihnen"),
    ("Mich ist kalt.", "OG-DE-KASUS-0034", "Mich", "Mir"),
    ("Ich ist kalt.", "OG-DE-KASUS-0034", "Ich", "Mir"),
    ("Ich bin dich dankbar.", "OG-DE-KASUS-0035", "dich", "dir"),
    ("Er ist ich ähnlich.", "OG-DE-KASUS-0035", "ich", "mir"),
    (
        "Es gibt der Hund im Garten.",
        "OG-DE-KASUS-0036",
        "der",
        "den",
    ),
    (
        "Es gibt keinem Grund zur Sorge.",
        "OG-DE-KASUS-0036",
        "keinem",
        "keinen",
    ),
    ("Mit wen sprichst du?", "OG-DE-KASUS-0037", "wen", "wem"),
    ("Wen hilfst du?", "OG-DE-KASUS-0037", "Wen", "Wem"),
    ("Kannst du hilf mir?", "OG-DE-VERB-0029", "hilf", "helfen"),
    (
        "Ich kann nicht schlafe.",
        "OG-DE-VERB-0029",
        "schlafe",
        "schlafen",
    ),
    (
        "Die Frau, der kommt, ist nett.",
        "OG-DE-KONGRUENZ-0032",
        "der",
        "die",
    ),
    (
        "Die Männer, die dort steht, sind müde.",
        "OG-DE-KONGRUENZ-0033",
        "steht",
        "stehen",
    ),
    ("Ich denke an es.", "OG-DE-KASUS-0038", "an es", "daran"),
    ("Ich sehe er im Garten.", "OG-DE-KASUS-0039", "er", "ihn"),
    (
        "Er ist größer dann ich.",
        "OG-DE-KONTEXT-0050",
        "dann",
        "als",
    ),
    (
        "Weder er oder sie kommt.",
        "OG-DE-KONTEXT-0051",
        "oder",
        "noch",
    ),
    (
        "Sowohl er und sie kommen.",
        "OG-DE-KONTEXT-0051",
        "und",
        "als auch",
    ),
    (
        "Er ist mehr besser als ich.",
        "OG-DE-KONTEXT-0052",
        "mehr besser",
        "besser",
    ),
    (
        "Ich habe nie nichts gesehen.",
        "OG-DE-KONTEXT-0053",
        "nichts",
        "etwas",
    ),
    (
        "Wenn ich gestern in der Stadt war, sah ich Anna.",
        "OG-DE-KONTEXT-0054",
        "Wenn",
        "Als",
    ),
    (
        "Die Frau, dessen Mann ich kenne, ist nett.",
        "OG-DE-KONGRUENZ-0034",
        "dessen",
        "deren",
    ),
    (
        "Der Mann, der ich helfe, ist nett.",
        "OG-DE-KONGRUENZ-0035",
        "der",
        "dem",
    ),
    (
        "Alles, das ich weiß, ist wichtig.",
        "OG-DE-KONGRUENZ-0036",
        "das",
        "was",
    ),
    (
        "Dort sprechen man oft Deutsch.",
        "OG-DE-KONGRUENZ-0037",
        "sprechen",
        "spricht",
    ),
    (
        "Erst essen wir, denn gehen wir spazieren.",
        "OG-DE-KONTEXT-0055",
        "denn",
        "dann",
    ),
    (
        "Der Zug ab fährt um acht Uhr.",
        "OG-DE-VERB-0030",
        "ab fährt um acht Uhr",
        "fährt um acht Uhr ab",
    ),
];

/// Sätze ohne Befund der neuen Regeln (Konstrukte und andere Lesarten).
const NEGATIV: &[&str] = &[
    "Er sagt, dass er müde ist.",
    "Ich weiß nicht, ob er morgen kommt.",
    "Er sagte, dass er kam wie ein Sturm.",
    "Wenn sie überleben wollen, müssen wir kämpfen.",
    "Wenn es regnet, bleiben wir zu Hause.",
    "Wenn es regnet, ich glaube, bleiben wir hier.",
    "Deshalb bleibe ich zu Hause.",
    "Vom Prater aus fuhr ich zu meinem Vater.",
    "Er bleibt, weil sie sagt, dass es regnet.",
    "Er kam, ohne dass jemand es merkte.",
    "Er nennt mich einen Narren.",
    "Das kostet mich einen Euro.",
    "Das hilft mir.",
    "Ich habe mir ein Buch gekauft.",
    "Er stieg mir auf den Fuß.",
    "Er kommt am 7. Mai.",
    "Wir treffen uns am Montag um 18 Uhr.",
    "Dann wurde es dunkel.",
    "Er wurde verlegen.",
    "Wir wollen um das Haus laufen.",
    "Er geht in die Stadt, um Brot zu kaufen.",
    "Wie geht es dir?",
    "Wie geht es ihr?",
    "Mir ist kalt.",
    "Ich bin dir dankbar.",
    "Wäre ich unterlegen?",
    "Es gibt den Hund im Garten.",
    "Es gibt dem Mann viel zu tun.",
    "Mit wem sprichst du?",
    "Wem hilfst du?",
    "Wir können gehen.",
    "Ich muss gehen und er bleibt hier.",
    "Er scheint zu wollen.",
    "Die Frau, die kommt, ist nett.",
    "Der Sohn der Frau, der kommt, ist nett.",
    "Das ist alles, was ich weiß.",
    "Er hat etwas, das ich nicht kenne.",
    "Er ist größer als ich.",
    "Weder er noch sie kommt.",
    "Es sind mehr ältere Menschen da.",
    "Er kann nicht mehr länger warten.",
    "Ich habe nie etwas gesehen.",
    "Wenn ich ein Kind war, spielte ich oft draußen.",
    "Wenn ich letztes Jahr Urlaub hatte, fuhr ich jedes Mal ans Meer.",
    "Der Mann, dessen Frau ich kenne, ist nett.",
    "Der Mann, dem ich helfe, ist nett.",
    "Dort spricht man Deutsch.",
    "Er ging, denn es war spät.",
    "Der Zug fährt um acht Uhr ab.",
    "Und zurück blieb nur der Nebel.",
    "Ich spiele damit nicht.",
];

#[test]
fn positivfaelle_befund_spanne_und_vorschlag() {
    let lex = lexikon();
    for (satz, id, span, suggestion) in POSITIV {
        let b = findings(&lex, satz, id);
        assert!(
            b.iter()
                .any(|(s, v)| s == span && v.as_deref() == Some(*suggestion)),
            "{satz}: erwartet {id} {span:?} -> {suggestion:?}, bekommen {b:?}"
        );
    }
}

#[test]
fn negativfaelle_ohne_befund_der_neuen_regeln() {
    let lex = lexikon();
    // RK24 P1 RED hängt fünf weitere Regeln an (Index 370 bis 374); die dreißig Regeln des Pakets 19 Teil A stehen davor.
    let new: Vec<&str> = RULES[340..370].iter().map(|r| r.id).collect(); // RK24-P4 hängt Regeln ab Index 370 an (p4kas_tests)
    for satz in NEGATIV {
        let b: Vec<String> = alle(&lex, satz)
            .into_iter()
            .filter_map(|f| RULES.get(f.rule as usize).map(|r| r.id))
            .filter(|id| new.contains(id))
            .map(String::from)
            .collect();
        assert!(b.is_empty(), "{satz}: unerwartet {b:?}");
    }
}

#[test]
fn rede_and_epoche_1901_stay_without_finding() {
    let lex = lexikon();
    // RK24 P1 RED hängt fünf weitere Regeln an (Index 370 bis 374); die dreißig Regeln des Pakets 19 Teil A stehen davor.
    let neu: Vec<&str> = RULES[340..370].iter().map(|r| r.id).collect();
    for satz in [
        "Er sagte: „Er sagt, dass er ist müde.“",
        "Sie rief: „Deshalb ich bleibe zu Hause.“",
        "„Ich wurde mich sehr freuen“, sagte sie.",
    ] {
        let b: Vec<&str> = alle(&lex, satz)
            .into_iter()
            .filter_map(|f| RULES.get(f.rule as usize).map(|r| r.id))
            .filter(|id| neu.contains(id))
            .collect();
        assert!(b.is_empty(), "{satz}: Rede, unerwartet {b:?}");
    }
    let b: Vec<&str> = crate::check_text_epoche(
        "Er sagt, dass er ist müde. Deshalb ich bleibe zu Hause.",
        Region::De,
        &lex,
        0,
        crate::rules::EPOCHE_1901,
    )
    .1
    .iter()
    .filter_map(|f| RULES.get(f.rule as usize).map(|r| r.id))
    .filter(|id| neu.contains(id))
    .collect();
    assert!(b.is_empty(), "Epoche 1901: unerwartet {b:?}");
}

#[test]
fn regelversionen_und_append_only() {
    let version = |id: &str| RULES[rule_index(id).unwrap_or(0) as usize].version;
    for id in [
        "OG-DE-STELLUNG-0003",
        "OG-DE-STELLUNG-0004",
        "OG-DE-STELLUNG-0005",
        "OG-DE-STELLUNG-0006",
        "OG-DE-KASUS-0030",
        "OG-DE-KASUS-0031",
        "OG-DE-KASUS-0032",
        "OG-DE-VERB-0027",
        "OG-DE-VERB-0028",
        "OG-DE-KASUS-0033",
        "OG-DE-KASUS-0034",
        "OG-DE-KASUS-0035",
        "OG-DE-KASUS-0036",
        "OG-DE-KASUS-0037",
        "OG-DE-VERB-0029",
        "OG-DE-KONGRUENZ-0032",
        "OG-DE-KONGRUENZ-0033",
        "OG-DE-KASUS-0038",
        "OG-DE-KASUS-0039",
        "OG-DE-KONTEXT-0050",
        "OG-DE-KONTEXT-0051",
        "OG-DE-KONTEXT-0052",
        "OG-DE-KONTEXT-0053",
        "OG-DE-KONTEXT-0054",
        "OG-DE-KONGRUENZ-0034",
        "OG-DE-KONGRUENZ-0035",
        "OG-DE-KONGRUENZ-0036",
        "OG-DE-KONGRUENZ-0037",
        "OG-DE-KONTEXT-0055",
        "OG-DE-VERB-0030",
    ] {
        // Paket 20: KASUS-0039 ist auf Version 2 (Pronomen-Befund nur bei erkanntem Prädikat und bekanntem Objektrahmen).
        // GRAMMATIK-LUECKEN: KASUS-0030/-0031 und KONGRUENZ-0032 auf Version 3, KONGRUENZ-0035 auf Version 4, STELLUNG-0003 und KONGRUENZ-0033 auf Version 2.
        let expected = match id {
            "OG-DE-KONGRUENZ-0035" => 5, // F5b: article reading after a comma
            "OG-DE-KONGRUENZ-0032" => 4, // F11: the head in front of a genitive attribute
            "OG-DE-KASUS-0036" => 4,     // F11, F12: „es“ as the object of a giving
            "OG-DE-KONGRUENZ-0033" => 3, // F11: the head in front of a genitive attribute
            "OG-DE-KASUS-0030" | "OG-DE-KASUS-0031" => 3,
            "OG-DE-KASUS-0039" | "OG-DE-KONGRUENZ-0034" | "OG-DE-STELLUNG-0003" => 2,
            _ => 1,
        };
        assert_eq!(version(id), expected, "{id}"); // RK24-P18: Liste, Mitte, Begleiterzahl, Dativverb
    }
    let neu: Vec<&str> = RULES[340..370].iter().map(|r| r.id).collect();
    assert_eq!(
        neu.len(),
        30,
        "dreißig neue Regeln hinter den Regeln des Pakets 18"
    );
    assert_eq!(
        RULES[321].id, "OG-DE-KONGRUENZ-0031",
        "append-only: Paket 18 bleibt unverändert"
    );
    assert_eq!(
        RULES[302].id, "OG-DE-KASUS-0027",
        "append-only: KASUS-0027 behält ihren Index"
    );
}
