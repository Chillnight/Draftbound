// W7-GrammatikEngine RK24-P16 RK-PRAEP: Tests und Entwicklungshilfe (Fälle synthetisch, Testcode).
// p16_debug_datei ist ignoriert (nur mit --ignored): Sätze aus der Datei P16_SAETZE (eine Zeile je Satz) laufen durch den Kern;
// Ausgabe je Satz „S“ und je Befund „B“ mit Regel, Befundart, Spanne (Text) und Ersatzvorschlägen.
use crate::contract::{Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::RULES;

fn lexikon() -> CoreLexicon {
    let path = |name: &str| {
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
        std::fs::read(path("german.dict")).unwrap_or_default(),
        std::fs::read(path("german_synth.dict")).unwrap_or_default(),
        rows,
    )
    .expect("Wörterbuch, Synthese und Seed/Delta-Zeilen laden")
}

#[test]
#[ignore]
fn p16_debug_file() {
    let Ok(file) = std::env::var("P16_SAETZE") else {
        return;
    };
    let content = std::fs::read_to_string(file).expect("Datei lesbar");
    let lex = lexikon();
    for z in content.lines().filter(|z| !z.trim().is_empty()) {
        println!("S\t{z}");
        let (_seg, raw) =
            crate::check_text_epoche(z, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
        for b in raw.iter() {
            let Some(r) = RULES.get(b.rule as usize) else {
                continue;
            };
            if r.id.contains("SPELL") {
                continue;
            }
            let span = z.get(b.start as usize..b.end as usize).unwrap_or("?");
            let replacement: Vec<&str> = b.replacements.iter().map(|x| x.value.as_str()).collect();
            println!(
                "B\t{}\t{:?}\t{}\t{}\t{}\t{}",
                r.id,
                b.kind,
                b.start,
                b.end,
                span,
                replacement.join("|")
            );
        }
    }
}

/// Befunde einer Regel (Befundart, markierter Text, erster Ersatz) je Satz.
fn findings_from(text: &str, regel: &str) -> Vec<(Kind, String, String)> {
    let lex = lexikon();
    let (_seg, roh) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    roh.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == regel))
        .map(|b| {
            let marked = text
                .get(b.start as usize..b.end as usize)
                .unwrap_or("?")
                .to_string();
            let ersatz = b
                .replacements
                .first()
                .map(|r| r.value.clone())
                .unwrap_or_default();
            (b.kind, marked, ersatz)
        })
        .collect()
}

fn reports(text: &str, regel: &str, markiert: &str, ersatz: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.iter()
            .any(|(k, m, e)| *k == Kind::Error && m == markiert && e == ersatz),
        "{text}: {regel} auf {markiert:?} -> {ersatz:?} erwartet, gefunden {b:?}"
    );
}

fn silent(text: &str, regel: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.is_empty(),
        "{text}: kein Befund von {regel} erwartet, gefunden {b:?}"
    );
}

fn no_error(text: &str, regel: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.iter().all(|(k, _, _)| *k != Kind::Error),
        "{text}: kein Fehler von {regel} erwartet, gefunden {b:?}"
    );
}

// ---- Bugfix KASUS-0012 gegen Partikelverben ----
#[test]
fn p16_kasus0012_nicht_bei_trennbarem_verb() {
    no_error(
        "Der Erfolg des Projekts hängt auf die Finanzierung ab.",
        "OG-DE-KASUS-0012",
    );
    silent(
        "Der Erfolg hängt auf die Finanzierung ab.",
        "OG-DE-KASUS-0012",
    );
    reports(
        "Das Bild hängt an den Nagel.",
        "OG-DE-KASUS-0012",
        "an den",
        "an dem",
    );
}

// ---- Klammerschluss und trennbare Verben (KASUS-0018) ----
#[test]
fn p16_klammerschluss_trennbar_und_infinitiv() {
    reports(
        "Ich nehme an die Besprechung teil.",
        "OG-DE-KASUS-0018",
        "die Besprechung",
        "der Besprechung",
    );
    reports(
        "Er nahm gestern an das Treffen teil.",
        "OG-DE-KASUS-0018",
        "das Treffen",
        "dem Treffen",
    );
    reports(
        "Er will an das Turnier teilnehmen.",
        "OG-DE-KASUS-0018",
        "das Turnier",
        "dem Turnier",
    );
    reports(
        "Er durfte an das Turnier nicht teilnehmen.",
        "OG-DE-KASUS-0018",
        "das Turnier",
        "dem Turnier",
    );
    silent("Er nahm an dem Treffen teil.", "OG-DE-KASUS-0018");
    silent("Er will an dem Turnier teilnehmen.", "OG-DE-KASUS-0018");
    // Richtungsverb im Teilsatz: keine Meldung
    silent("Er geht an das Tor und nimmt das Seil.", "OG-DE-KASUS-0018");
}

#[test]
fn p16_mittelfeld_luecke_ist_still() {
    // F5a D1: Erkennungslücke, hängt an der Bedeutung. The dative group after a two-way preposition is a possible location
    // adverbial; the hint of the gap path is gone.
    silent("Er denkt oft an dem Plan.", "OG-DE-KASUS-0018");
    silent("Er denkt oft an den Plan.", "OG-DE-KASUS-0018");
}

// ---- Eintragsergänzungen (KASUS-0028) ----
#[test]
fn p16_bestehen_von_und_guards() {
    reports(
        "Die Bande besteht von vier Männern.",
        "OG-DE-KASUS-0028",
        "von vier Männern",
        "aus vier Männern",
    );
    reports(
        "Der Ausschuss besteht von sieben Mitgliedern.",
        "OG-DE-KASUS-0028",
        "von sieben Mitgliedern",
        "aus sieben Mitgliedern",
    );
    silent("Der Unterschied besteht von Anfang an.", "OG-DE-KASUS-0028");
    silent("Das Bestehen von Gesetzen ist wichtig.", "OG-DE-KASUS-0028");
    silent(
        "Die Gruppe besteht von elf bis fünf Uhr.",
        "OG-DE-KASUS-0028",
    );
    silent("Das Haus besteht aus Stein.", "OG-DE-KASUS-0028");
}

#[test]
fn p16_teilnehmen_auf_und_angst_von() {
    // F5a D1: Erkennungslücke, hängt an der Bedeutung. „auf dem Wettbewerb“ is a possible location adverbial; the error is
    // silent since OG-DE-KASUS-0028 version 5.
    silent("Er nahm auf dem Wettbewerb teil.", "OG-DE-KASUS-0028");
    silent(
        "Er nahm auf dem Podium an dem Treffen teil.",
        "OG-DE-KASUS-0028",
    );
    reports(
        "Er hat Angst von Spinnen.",
        "OG-DE-KASUS-0028",
        "von Spinnen",
        "um Spinnen",
    );
    silent("Die Angst von Kindern ist groß.", "OG-DE-KASUS-0028");
    silent(
        "Er trug die Angst von der Dunkelheit mit sich.",
        "OG-DE-KASUS-0028",
    );
}

#[test]
fn p16_gestrichene_eintraege_bleiben_still() {
    // abhängen (umgangssprachlich „herumhängen“), verlassen (Passiv), unterhalten, lachen, träumen, irren: keine Rektionsmeldung.
    for s in [
        "Er hängt mit Freunden in der Stadt ab.",
        "Wir hängen für ein paar Stunden ab.",
        "Er hängt auf dem Sofa ab.",
        "Er wurde von allen verlassen.",
        "Sie unterhielt Beziehungen zu den Ministerien.",
        "Sie lachte von Herzen.",
        "Er träumte auf dem Sofa.",
        "Sie freut sich von Herzen.",
        "Sie freut sich schon in Gedanken auf die Reise.",
    ] {
        silent(s, "OG-DE-KASUS-0028");
        no_error(s, "OG-DE-KASUS-0018");
    }
}

// ---- Nomen direkt vor „vor“ (ORT_ZEIT-Ausnahme) ----
#[test]
fn p16_angst_vor_akkusativ_auch_bei_ortsnomen() {
    reports(
        "Sie hatte Angst vor das Haus.",
        "OG-DE-KASUS-0018",
        "das Haus",
        "dem Haus",
    );
    silent("Sie hatte Angst vor dem Haus.", "OG-DE-KASUS-0018");
    // Ortsnomen sonst weiter ausgenommen
    no_error("Er wartet auf dem Bahnsteig.", "OG-DE-KASUS-0018");
}

// ---- ohne + eindeutiges Dativpronomen (KASUS-0003) ----
#[test]
fn p16_ohne_dativpronomen() {
    reports(
        "Ich gehe nicht ohne dir.",
        "OG-DE-KASUS-0003",
        "dir",
        "dich",
    );
    // F5a (K-25): in direct speech the case after a preposition is silent (colloquial variant, G35/G40).
    silent("„Ich gehe nicht ohne dir“, sagte er.", "OG-DE-KASUS-0003");
    reports("Er kommt ohne ihm.", "OG-DE-KASUS-0003", "ihm", "ihn");
    silent("Er ging, ohne ihm zu antworten.", "OG-DE-KASUS-0003");
    silent("Er ging, ohne ihm adieu zu sagen.", "OG-DE-KASUS-0003");
    silent(
        "Er wartete ohne mir den Brief zu bringen.",
        "OG-DE-KASUS-0003",
    );
    silent("Ich gehe nicht ohne dich.", "OG-DE-KASUS-0003");
    silent("Ohne dich geht es nicht.", "OG-DE-KASUS-0003");
}

// ---- Lehren der Gates (Romane, MERLIN) ----
#[test]
fn p16_partizip_und_perfekt_bleiben_unberuehrt() {
    // Zustandspassiv/Partizip: kein Klammerschluss (Romanprüfung 28.10.)
    no_error(
        "Rings um die Simmerau waren alle Halden verwandelt in ihrer Form.",
        "OG-DE-KASUS-0018",
    );
    no_error(
        "Er war auf einem Berggipfel angekommen.",
        "OG-DE-KASUS-0018",
    );
    silent(
        "Er gewahrte sie ganz in der Ferne wandelnd.",
        "OG-DE-KASUS-0018",
    );
    // Perfekt mit haben ist kein Passiv: „von“ bleibt prüfbar (MERLIN)
    reports(
        "Ich habe sehr gefreut von euch zu horen.",
        "OG-DE-KASUS-0028",
        "von euch",
        "auf euch",
    );
}
