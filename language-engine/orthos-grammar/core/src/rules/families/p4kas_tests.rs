// W7-GrammatikEngine RK24-P4 (Paket P4 KASUS): Regressionstests der Regeln KASUS-0040 bis -0045 und KONGRUENZ-0038 bis -0040.
// Alle Sätze sind synthetisch. Positivfälle prüfen Regel, Spanne und ersten Vorschlag, Negativfälle, dass die Regel keinen Befund liefert.
// Lexikon wie in p18a_tests.rs. Der ignorierte Test p4_debug druckt alle Befunde der Sätze aus der Datei in P4_DEBUG.
use crate::contract::{RawFinding, Region};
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

fn alle(lex: &CoreLexicon, text: &str) -> Vec<RawFinding> {
    let mut mask = 0u64;
    for id in ["DB-DE-COMMA-0002", "DB-DE-COMMA-0006"] {
        if let Some(i) = crate::rules::rule_index(id) {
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
    ("Mich bin heute so müde.", "OG-DE-KASUS-0040", "Mich", "Ich"),
    ("Dich bist heute so müde.", "OG-DE-KASUS-0040", "Dich", "Du"),
    ("Dem Antragsteller erhält danach einen Bescheid.", "OG-DE-KASUS-0040", "Dem Antragsteller", "Der Antragsteller"),
    ("Mich bestätige den Eingang Ihres Schreibens.", "OG-DE-KASUS-0040", "Mich", "Ich"),
    ("Die Königin bedurfte dringend die Hilfe der Zwerge.", "OG-DE-KASUS-0041", "die Hilfe", "der Hilfe"),
    ("Die Zeugin beschuldigte den Nachbarn die Tat, als Brandl nachfragte.", "OG-DE-KASUS-0041", "die Tat", "der Tat"),
    ("Aldrun begrüßte den König, ein mächtiger Herrscher über sieben Täler, mit einer Verbeugung.", "OG-DE-KASUS-0042", "ein mächtiger Herrscher", "einen mächtigen Herrscher"),
    ("Gib deinen Bruder das Messer.", "OG-DE-KASUS-0043", "deinen Bruder", "deinem Bruder"),
    ("Der Wirt reichte die Fremde einen Krug Met.", "OG-DE-KASUS-0043", "die Fremde", "der Fremden"),
    ("Ich habe der Täter gesehen.", "OG-DE-KASUS-0044", "der Täter", "den Täter"),
    ("Wir bitten Sie, der Vertrag bis Freitag zu unterschreiben.", "OG-DE-KASUS-0044", "der Vertrag", "den Vertrag"),
    ("Du kannst es mit einem Glas heißes Wasser versuchen.", "OG-DE-KASUS-0045", "heißes", "heißem"),
    ("Im Kofferraum lagen drei Kilo Äpfeln und ein Sack Kartoffeln.", "OG-DE-KASUS-0045", "Äpfeln", "Äpfel"),
    ("Die Ergebnisse der Studie zeigt einen klaren Trend.", "OG-DE-KONGRUENZ-0038", "zeigt", "zeigen"),
    ("Die Wächter von Isenwald schläft, während der Mond aufgeht.", "OG-DE-KONGRUENZ-0038", "schläft", "schlafen"),
    ("Wenn du die Datei öffnet, erscheint sofort eine Fehlermeldung.", "OG-DE-KONGRUENZ-0040", "öffnet", "öffnest"),
];

/// (Satz, Regel): kein Befund dieser Regel.
const NEGATIV: &[(&str, &str)] = &[
    ("Mich friert schon die ganze Zeit.", "OG-DE-KASUS-0040"),
    ("Mir war unsäglich übel.", "OG-DE-KASUS-0040"),
    ("Mir wurde gleich ganz wohl zumute.", "OG-DE-KASUS-0040"),
    ("Mich schien er wenig zu beachten.", "OG-DE-KASUS-0040"),
    ("Als er den Mönch betrachtete, sah er das Dorf. Dem Fürsten kam, als er näher trat, ein Gedanke.", "OG-DE-KASUS-0040"),
    ("Das Dach der Hütte, auf dem Kamin, ein letzter Rest der Habe, schlug zehn.", "OG-DE-KASUS-0042"),
    ("Keine Antwort, kein Laut zu hören.", "OG-DE-KASUS-0044"),
    ("Und das hat der Kriegsminister verfügt?", "OG-DE-KASUS-0044"),
    ("Eure Feste hat der Feind verbrannt.", "OG-DE-KASUS-0044"),
    ("Mich dünkt, der Plan sei zu gewagt.", "OG-DE-KASUS-0040"),
    ("Dem Kind war übel, und es wollte nach Hause.", "OG-DE-KASUS-0040"),
    ("Den Mann kannte niemand im Dorf.", "OG-DE-KASUS-0040"),
    ("Mich habe ich geärgert.", "OG-DE-KASUS-0040"),
    ("Dem Kind wurde geholfen.", "OG-DE-KASUS-0040"),
    ("Dem Zauberer gefiel der Anblick der Burg nicht.", "OG-DE-KASUS-0040"),
    ("Die Barden gedachten der Gefallenen mit einem alten Lied.", "OG-DE-KASUS-0041"),
    ("Der Verein bedarf der Zustimmung der Mitgliederversammlung.", "OG-DE-KASUS-0041"),
    ("Er wurde des Mordes verdächtigt.", "OG-DE-KASUS-0041"),
    ("Heute gedenkt die Stadt der Opfer.", "OG-DE-KASUS-0041"),
    ("Aldrun traf Velkar, den Herrscher der Täler, an der Furt.", "OG-DE-KASUS-0042"),
    ("Er verließ die Sitzung ohne ein Wort, ein klarer Affront.", "OG-DE-KASUS-0042"),
    ("Am Montag, dem dritten Mai, tritt die Regelung in Kraft.", "OG-DE-KASUS-0042"),
    ("Der Film, ein Krimi von Nolan, lief im Kino.", "OG-DE-KASUS-0042"),
    ("Thessaly zeigte dem Fremden die Karte.", "OG-DE-KASUS-0043"),
    ("Die Lehrerin lehrte die Kinder das Lesen.", "OG-DE-KASUS-0043"),
    ("Er brachte den Hund die Treppe hinauf.", "OG-DE-KASUS-0043"),
    ("Ich habe den Täter gesehen.", "OG-DE-KASUS-0044"),
    ("Ich möchte ein guter Vater sein.", "OG-DE-KASUS-0044"),
    ("Sie trank ein Glas guten Weines und sah zur Tür.", "OG-DE-KASUS-0045"),
    ("Er wärmte sich mit zwei Tassen heißem Kaffee auf.", "OG-DE-KASUS-0045"),
    ("Sie kam mit drei Kilo Äpfeln zurück.", "OG-DE-KASUS-0045"),
    ("Zwei Millionen Menschen leben in der Region.", "OG-DE-KASUS-0045"),
    ("Eine Reihe von Studien belegen den Effekt.", "OG-DE-KONGRUENZ-0038"),
    ("Die Mehrheit der Wähler hat sich entschieden.", "OG-DE-KONGRUENZ-0038"),
    ("Das Volk von Isenwald zog in den Krieg.", "OG-DE-KONGRUENZ-0038"),
    ("Der Koch und der Kellner arbeiten in der Küche.", "OG-DE-KONGRUENZ-0039"),
    ("Jeder Mann und jede Frau ist willkommen.", "OG-DE-KONGRUENZ-0039"),
    ("Wenn du die Datei öffnest, erscheint eine Meldung.", "OG-DE-KONGRUENZ-0040"),
    ("Wenn ich du wäre, würde ich gehen.", "OG-DE-KONGRUENZ-0040"),
];

#[test]
fn p4kas_positivfaelle_mit_regel_spanne_und_vorschlag() {
    let lex = lexikon();
    let mut error: Vec<String> = Vec::new();
    for (satz, regel, span, suggestion) in POSITIV {
        let b = findings(&lex, satz, regel);
        if !b
            .iter()
            .any(|(s, v)| s == span && v.as_deref() == Some(*suggestion))
        {
            error.push(format!(
                "{satz}: erwartet {regel} {span:?} -> {suggestion:?}, bekommen {b:?}"
            ));
        }
    }
    assert!(
        error.is_empty(),
        "{} Abweichungen:\n{}",
        error.len(),
        error.join("\n")
    );
}

#[test]
fn p4kas_negativfaelle_ohne_befund() {
    let lex = lexikon();
    let mut fehler: Vec<String> = Vec::new();
    for (satz, regel) in NEGATIV {
        let b = findings(&lex, satz, regel);
        if !b.is_empty() {
            fehler.push(format!("{satz}: {regel} meldet {b:?}"));
        }
    }
    assert!(
        fehler.is_empty(),
        "{} Fehlalarme:\n{}",
        fehler.len(),
        fehler.join("\n")
    );
}

#[test]
fn p4kas_regeltabelle_angehaengt() {
    let neu: Vec<&str> = RULES[378..387].iter().map(|r| r.id).collect();
    assert_eq!(
        neu,
        [
            "OG-DE-KASUS-0040",
            "OG-DE-KASUS-0041",
            "OG-DE-KASUS-0042",
            "OG-DE-KASUS-0043",
            "OG-DE-KASUS-0044",
            "OG-DE-KASUS-0045",
            "OG-DE-KONGRUENZ-0038",
            "OG-DE-KONGRUENZ-0039",
            "OG-DE-KONGRUENZ-0040"
        ]
    );
    // F5c: OG-DE-KONGRUENZ-0038 and -0039 have version 2 (narrow frame of the singular copula); F11, F12: OG-DE-KASUS-0040 has version 3
    // (replacement lists); the others version 1.
    assert!(RULES[378..387].iter().all(|r| r.version
        == match r.id {
            "OG-DE-KASUS-0040" => 3,
            "OG-DE-KONGRUENZ-0038" | "OG-DE-KONGRUENZ-0039" => 2,
            _ => 1,
        }));
}

/// Hilfsprüfung (ignoriert): alle Befunde der Sätze aus der Datei P4_DEBUG, eine Zeile je Satz.
#[test]
#[ignore]
fn p4_debug() {
    let lex = lexikon();
    let path = std::env::var("P4_DEBUG").expect("P4_DEBUG");
    for satz in std::fs::read_to_string(path)
        .unwrap()
        .lines()
        .filter(|z| !z.is_empty())
    {
        let b: Vec<String> = alle(&lex, satz)
            .into_iter()
            .map(|f| {
                format!(
                    "{}[{}..{}:{:?}:{:?}]->{:?}",
                    RULES[f.rule as usize].id.trim_start_matches("OG-DE-"),
                    f.start,
                    f.end,
                    f.kind,
                    f.certainty,
                    f.replacements
                        .iter()
                        .take(2)
                        .map(|r| r.value.clone())
                        .collect::<Vec<_>>()
                )
            })
            .collect();
        println!("{satz}\n    {}", b.join("\n    "));
    }
}
