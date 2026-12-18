// W7-GrammatikEngine RK24-P18 PRONOMEN: Tests und Entwicklungshilfe (Fälle synthetisch, Testcode).
// p18_debug_datei ist ignoriert (nur mit --ignored): Sätze aus der Datei P18_SAETZE (eine Zeile je Satz) laufen durch den Kern;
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
fn p18_debug_file() {
    let Ok(file) = std::env::var("P18_SAETZE") else {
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

// ---- KASUS-0054: Reflexivpronomen fehlt ----
#[test]
fn p18_reflexiv_fehlt_mit_praeposition() {
    reports(
        "Der Zauberer kümmerte nicht um die Warnungen der Ältesten.",
        "OG-DE-KASUS-0054",
        "kümmerte",
        "kümmerte sich",
    );
    reports(
        "Der Kunde beschwerte über die lange Lieferzeit.",
        "OG-DE-KASUS-0054",
        "beschwerte",
        "beschwerte sich",
    );
    reports(
        "Ich bewerbe um diese Stelle.",
        "OG-DE-KASUS-0054",
        "bewerbe",
        "bewerbe mich",
    );
    reports(
        "Er beeilte nicht.",
        "OG-DE-KASUS-0054",
        "beeilte",
        "beeilte sich",
    );
    reports(
        "Ich habe bedankt bei Ihnen für die Hilfe.",
        "OG-DE-KASUS-0054",
        "bedankt",
        "mich bedankt",
    );
    // Rede: ein fehlendes Reflexivum ist keine umgangssprachliche Form
    reports(
        "„Ich kümmere um die Kinder“, sagte sie.",
        "OG-DE-KASUS-0054",
        "kümmere",
        "kümmere mich",
    );
}

#[test]
fn p18_reflexiv_fehlt_bleibt_still() {
    for s in [
        "Sie kümmert sich um die Kinder.",
        "Das kümmert mich nicht.",
        "Er war verliebt in sie.",
        "Er hat sich beworben um die Stelle.",
        "Das Produkt wird beworben um jeden Preis.",
        "Er, verliebt in sie, schrieb einen Brief.",
        "Sie erinnert ihn an sein Versprechen.",
        "Der Chef ärgert die Mitarbeiter.",
        "Wir treffen Freunde am Samstag.",
        "Er bewirbt das neue Produkt mit großem Aufwand.",
        "Sie bedankte sich bei ihm für die Hilfe.",
        "Die Firma orientiert ihre Preise am Markt.",
        "Die Firma orientiert sich am Markt.",
    ] {
        silent(s, "OG-DE-KASUS-0054");
    }
}

// ---- KASUS-0055: ihn/ihm/ihr statt sich ----
#[test]
fn p18_pronomen_instead_sich() {
    reports(
        "Der Wächter weigerte ihn, das Tor zu öffnen.",
        "OG-DE-KASUS-0055",
        "ihn",
        "sich",
    );
    reports(
        "Das Unternehmen weigert ihm, die Daten herauszugeben.",
        "OG-DE-KASUS-0055",
        "ihm",
        "sich",
    );
    reports(
        "„Sie bedankte ihr und ging“, sagte der Zeuge.",
        "OG-DE-KASUS-0055",
        "ihr",
        "sich",
    );
    // Höflichkeitsform Ihnen: nicht „sich“; das Reflexivum fehlt (KASUS-0054)
    silent("Ich bedanke Ihnen für die Hilfe.", "OG-DE-KASUS-0055");
    reports(
        "Ich bedanke Ihnen für die Hilfe.",
        "OG-DE-KASUS-0054",
        "bedanke",
        "bedanke mich",
    );
    silent("Er weigerte sich, das Tor zu öffnen.", "OG-DE-KASUS-0055");
    silent("Das freut ihn sehr.", "OG-DE-KASUS-0055");
    silent("Sie sah ihr Kind an.", "OG-DE-KASUS-0055");
}

// ---- KASUS-0056: Demonstrativ allein nach Präposition ----
#[test]
fn p18_demonstrativ_allein() {
    reports(
        "Von diese hier sind zwei kaputt.",
        "OG-DE-KASUS-0056",
        "diese",
        "diesem",
    );
    reports(
        "Der Magier entschied sich für dieser mit dem blauen Stein.",
        "OG-DE-KASUS-0056",
        "dieser",
        "diesen",
    );
    reports(
        "Brandl verglich die Spuren, und mit diese stimmte das Profil überein.",
        "OG-DE-KASUS-0056",
        "diese",
        "diesem",
    );
    silent("Mit dieser Frau spreche ich.", "OG-DE-KASUS-0056");
    silent("Von diesen hier sind zwei kaputt.", "OG-DE-KASUS-0056");
    silent("Für diesen Mann arbeite ich.", "OG-DE-KASUS-0056");
    silent("Er sprach mit dieser.", "OG-DE-KASUS-0056");
    // Rede: Kasus ist umgangssprachlich, still
    silent(
        "„Von diese hier sind zwei kaputt“, sagte Reuter.",
        "OG-DE-KASUS-0056",
    );
}

// ---- KASUS-0057: gibt ohne es ----
#[test]
fn p18_gibt_without_es() {
    reports(
        "In den Bergen von Maerwen gibt viele Höhlen.",
        "OG-DE-KASUS-0057",
        "gibt",
        "gibt es",
    );
    reports(
        "Leider gibt keine Möglichkeit, den Termin zu verschieben.",
        "OG-DE-KASUS-0057",
        "gibt",
        "gibt es",
    );
    silent("Hier gibt es keinen Empfang.", "OG-DE-KASUS-0057");
    silent("Gott gibt viele Gaben.", "OG-DE-KASUS-0057");
    silent("Er gibt keine Antwort.", "OG-DE-KASUS-0057");
    silent(
        "„Hier gibt keinen Empfang“, sagte Reuter.",
        "OG-DE-KASUS-0057",
    );
}

// ---- Relativpronomen ----
#[test]
fn p18_relativpronomen() {
    reports(
        "Die Hexe, der im Turm von Isenwald lebte, hatte keine Freunde.",
        "OG-DE-KONGRUENZ-0032",
        "der",
        "die",
    );
    reports(
        "Der Zauberer, deren Turm im Moor versank, floh nach Norden.",
        "OG-DE-KONGRUENZ-0034",
        "deren",
        "dessen",
    );
    silent(
        "Die Schmiedin, der Veyra das Schwert anvertraute, schwieg.",
        "OG-DE-KONGRUENZ-0032",
    );
    silent(
        "Die Frau, die im Haus wohnt, kennt mich.",
        "OG-DE-KONGRUENZ-0032",
    );
    silent(
        "Der Mann, der im Garten arbeitete, grüßte uns.",
        "OG-DE-KONGRUENZ-0032",
    );
}

// ---- KASUS-0031: Duden-Varianten bleiben still ----
#[test]
fn p18_akkusativverb_dativvarianten_still() {
    reports("Kannst du mir besuchen?", "OG-DE-KASUS-0031", "mir", "mich");
    for s in [
        "Kannst du mir anrufen?",
        "Ich werde ihm anrufen.",
        "Ich frage dir nichts.",
        "Ich verstehe dir nicht.",
    ] {
        silent(s, "OG-DE-KASUS-0031");
    }
}
