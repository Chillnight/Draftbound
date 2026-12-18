// W7-GrammatikEngine RK24-REST: Regressionstests der Stufe B (synthetische Sätze, keine Textstellen aus Autorentext).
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

/// Befunde einer Regel (Befundart, markierter Text, erster Ersatz).
fn findings_from(text: &str, regel: &str) -> Vec<(Kind, String, String)> {
    let lex = lexikon();
    let (_seg, raw) =
        crate::check_text_epoche(text, Region::De, &lex, 0, crate::rules::EPOCHE_MODERN);
    raw.iter()
        .filter(|b| RULES.get(b.rule as usize).is_some_and(|r| r.id == regel))
        .map(|b| {
            let marked = text
                .get(b.start as usize..b.end as usize)
                .unwrap_or("?")
                .to_string();
            let replacement = b
                .replacements
                .first()
                .map(|r| r.value.clone())
                .unwrap_or_default();
            (b.kind, marked, replacement)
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

fn is_silent(text: &str, regel: &str) {
    let b = findings_from(text, regel);
    assert!(
        b.is_empty(),
        "{text}: {regel} sollte schweigen, gefunden {b:?}"
    );
}

#[test]
fn dativverb_mit_name_und_praepositionalgruppe() {
    reports(
        "Veyra half den alten Mann über den Bach.",
        "OG-DE-KASUS-0001",
        "den alten Mann",
        "dem alten Mann",
    );
    reports(
        "Anna dankte ihn mit einem Lächeln.",
        "OG-DE-KASUS-0001",
        "ihn",
        "ihm",
    );
    reports(
        "Wir danken dich für dein Vertrauen und die gute Zusammenarbeit.",
        "OG-DE-KASUS-0001",
        "dich",
        "dir",
    );
    reports(
        "Der Drache sah ihn an, doch Guvuun gab ihn keine Antwort.",
        "OG-DE-KASUS-0030",
        "ihn",
        "ihm",
    );
    is_silent("Er gab ihn den Hunden.", "OG-DE-KASUS-0001");
    is_silent("Er rief mich mit seinem Handy an.", "OG-DE-KASUS-0001");
    is_silent("Sie vertraute mich ihm an.", "OG-DE-KASUS-0001");
}

#[test]
fn relativpronomen_bei_schwachem_praeteritum() {
    reports(
        "Der Händler, den Guvuun misstraute, folgte ihnen bis zum Pass.",
        "OG-DE-KONGRUENZ-0035",
        "den",
        "dem",
    );
    is_silent("Der Mann, dem Anna vertraute, kam.", "OG-DE-KONGRUENZ-0035");
}

#[test]
fn partizip_with_objekt_and_adverb_in_between() {
    reports(
        "Die Firma hat den Vertrag kündigt.",
        "OG-DE-VERB-0040",
        "kündigt",
        "gekündigt",
    );
    reports(
        "Der Zeuge hat nichts hört, sagte Brandl später.",
        "OG-DE-VERB-0040",
        "hört",
        "gehört",
    );
    reports(
        "Sie hatte die Fensterläden aufmacht und blickte in die Nacht.",
        "OG-DE-VERB-0040",
        "aufmacht",
        "aufgemacht",
    );
    reports(
        "Wir haben lange wartet.",
        "OG-DE-VERB-0040",
        "wartet",
        "gewartet",
    );
    is_silent("Als sie den Brief hatte las sie ihn.", "OG-DE-VERB-0040");
    is_silent("Wenn er Zeit hat den Kindern hilft er.", "OG-DE-VERB-0040");
    is_silent("Er hat den Mann gesehen.", "OG-DE-VERB-0040");
}

#[test]
fn praedikatives_adjektiv_mit_endung() {
    reports(
        "Die Nacht über Duskholm war kalte und still.",
        "OG-DE-KONGRUENZ-0061",
        "kalte",
        "kalt",
    );
    reports(
        "Die Straße ist wegen Glatteis gefährliche.",
        "OG-DE-KONGRUENZ-0061",
        "gefährliche",
        "gefährlich",
    );
    reports(
        "Der Nebel über dem Tal wurde dichte und kalt.",
        "OG-DE-KONGRUENZ-0061",
        "dichte",
        "dicht",
    );
    reports(
        "Die Preise bleiben stabilen.",
        "OG-DE-KONGRUENZ-0061",
        "stabilen",
        "stabil",
    );
    reports(
        "Die Fristen sind abgelaufene.",
        "OG-DE-KONGRUENZ-0061",
        "abgelaufene",
        "abgelaufen",
    );
    for satz in [
        "Das Haus ist eine große.",
        "Es waren schöne Tage.",
        "Er ist ein guter.",
        "Sie sind viele.",
        "Das ist folgendes.",
        "Das Haus ist nahe.",
        "Wir sind solche.",
        "Der Raum ist größer.",
        "Der Zeuge war völlig ahnungsloser.",
    ] {
        is_silent(satz, "OG-DE-KONGRUENZ-0061");
    }
}

#[test]
fn bindestriche_bei_zahl_und_durchkopplung() {
    reports(
        "Im Handschuhfach lag ein 50 Euro Schein.",
        "OG-DE-ORTHO-0091",
        "50 Euro Schein",
        "50-Euro-Schein",
    );
    reports(
        "Der 7 Bit Code wurde genormt.",
        "OG-DE-ORTHO-0091",
        "7 Bit Code",
        "7-Bit-Code",
    );
    is_silent("Er zahlte 5 Euro Gebühr.", "OG-DE-ORTHO-0091");
    is_silent("Der 12 Mai Termin steht fest.", "OG-DE-ORTHO-0091");
    reports(
        "Der Erste-Hilfe Kurs findet statt.",
        "OG-DE-ORTHO-0092",
        "Erste-Hilfe Kurs",
        "Erste-Hilfe-Kurs",
    );
    is_silent("Der Hans-Peter Müller kam.", "OG-DE-ORTHO-0092");
}

#[test]
fn komma_nach_antwortpartikel_und_wenn_konditional() {
    reports(
        "Ja der Termin wurde leider auf Freitag verschoben.",
        "OG-DE-KOMMA-0096",
        "Ja",
        "Ja,",
    );
    is_silent("Ja sicher kommt er.", "OG-DE-KOMMA-0096");
    is_silent("Ja, der Termin steht.", "OG-DE-KOMMA-0096");
    reports(
        "Wenn hätte Guvuun den Weg gekannt, wäre er nie geritten.",
        "OG-DE-VERB-0075",
        "Wenn hätte",
        "Hätte",
    );
    is_silent(
        "Wenn er den Weg gekannt hätte, wäre er nie geritten.",
        "OG-DE-VERB-0075",
    );
}

#[test]
fn schwaches_maskulinum_nur_im_erzaehltext() {
    reports(
        "Brandl zeigte dem Zeuge das Foto aus der Akte.",
        "OG-DE-KASUS-0061",
        "Zeuge",
        "Zeugen",
    );
    is_silent(
        "Brandl zeigte dem Zeugen das Foto aus der Akte.",
        "OG-DE-KASUS-0061",
    );
    is_silent("Der Zeuge sah den Jungen.", "OG-DE-KASUS-0061");
    is_silent("„Ich hab den Junge gesehen“, sagte er.", "OG-DE-KASUS-0061");
}

#[test]
fn imperativ_erweiterungen() {
    reports(
        "Tipp: Vergesse nicht, vor dem Update ein Backup anzulegen.",
        "OG-DE-VERB-0007",
        "Vergesse",
        "Vergiss",
    );
    reports(
        "Auf der Pforte stand eingeritzt: Lese und verstehe.",
        "OG-DE-VERB-0007",
        "Lese",
        "Lies",
    );
    reports(
        "Liebe Kollegen, gibt bitte bis Freitag Rückmeldung!",
        "OG-DE-VERB-0060",
        "gibt",
        "gebt",
    );
    reports(
        "Folgen mir, ihr Leser, in das nebelige Tal von Maerwen.",
        "OG-DE-VERB-0060",
        "Folgen",
        "Folgt",
    );
    reports(
        "Bitte klopf Sie zweimal.",
        "OG-DE-VERB-0060",
        "klopf",
        "klopfen",
    );
    reports(
        "Bitte sendet Sie uns die Erklärung zurück.",
        "OG-DE-VERB-0060",
        "sendet",
        "senden",
    );
    reports(
        "„Nimmt eure Schwerter und folgt mir“, rief Aldrun.",
        "OG-DE-VERB-0060",
        "Nimmt",
        "Nehmt",
    );
    is_silent(
        "Bitte senden Sie uns die Erklärung zurück.",
        "OG-DE-VERB-0060",
    );
    is_silent("Liebe Kollegen, kommt bitte pünktlich!", "OG-DE-VERB-0060");
}

#[test]
fn futur_without_hilfsverb() {
    reports(
        "Der Hersteller wird das Update im Mai veröffentlicht.",
        "OG-DE-VERB-0076",
        "veröffentlicht",
        "veröffentlichen",
    );
    reports(
        "Bis zum Stichtag wird die Frist abgelaufen haben.",
        "OG-DE-VERB-0076",
        "haben",
        "sein",
    );
    reports(
        "Bis zum 15. Mai wird das Paket Sie erreicht.",
        "OG-DE-VERB-0076",
        "erreicht",
        "erreichen",
    );
    reports(
        "„Bis morgen werde ich den Bericht geschrieben“, sagte Wollny.",
        "OG-DE-VERB-0076",
        "geschrieben",
        "schreiben",
    );
    for satz in [
        "Das Fenster wird jeden Tag geputzt.",
        "Der Brief wird dem Mann gebracht.",
        "Der Verletzte wird die Treppe hinuntergetragen.",
        "Das Haus wird von der Stadt gekauft.",
        "Die Suppe wird zehn Minuten gekocht.",
        "Er wird das Buch lesen.",
    ] {
        is_silent(satz, "OG-DE-VERB-0076");
    }
}

#[test]
fn rede_erweiterungen() {
    reports(
        "„Der Fall ist kompliziertes“, sagte Brandl.",
        "OG-DE-KONGRUENZ-0061",
        "kompliziertes",
        "kompliziert",
    );
    reports(
        "„Wir haben lange wartet“, sagte Tom.",
        "OG-DE-VERB-0040",
        "wartet",
        "gewartet",
    );
    reports(
        "„Setz Sie sich bitte, Frau Weidemann“, sagte Brandl.",
        "OG-DE-VERB-0060",
        "Setz",
        "Setzen",
    );
    reports(
        "„Ach das ist wirklich schade“, sagte Oma.",
        "OG-DE-KOMMA-0096",
        "Ach",
        "Ach,",
    );
}

#[test]
fn wortbildung_schweigt_bei_starker_altschreibung() {
    reports(
        "Der Vertrag bleibt in soweit wirksam.",
        "OG-DE-ORTHO-0084",
        "in soweit",
        "insoweit",
    );
    is_silent(
        "Er sagte, daß er es muß. Er wußte, daß es so war. Der Vertrag bleibt in soweit wirksam.",
        "OG-DE-ORTHO-0084",
    );
}
