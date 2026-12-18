// Paket P7 KOMMA-INF (RK24): Regressionstests der Regeln OG-DE-KOMMA-0090 bis 0095 und OG-DE-VERB-0031 (Fehlerfälle und Gegenfälle).
// Alle Sätze sind synthetisch; keine Sätze aus Nutzertexten.
use crate::contract::{Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{rule_index, RULES};

fn path(relativ: &str) -> String {
    format!("{}/../../../{}", env!("CARGO_MANIFEST_DIR"), relativ)
}

fn lexikon() -> CoreLexicon {
    let dict = std::fs::read(path("lexicon/runtime/morphology-de/german.dict"))
        .expect("Wörterbuch lesbar");
    let synth = std::fs::read(path("lexicon/runtime/morphology-de/german_synth.dict"))
        .expect("Synthese lesbar");
    let reviewed = std::fs::read(path("tests/fixtures/w7-ge/zeichen-reviewed.tsv"))
        .expect("Seed/Delta-Zeilen lesbar");
    CoreLexicon::from_buffers(dict, synth, reviewed).expect("Lexik laden")
}

/// Alle Befunde des Kerns mit Regel, Befundart, markiertem Text und erstem Vorschlag.
fn alle_with(lex: &CoreLexicon, text: &str) -> Vec<(&'static str, Kind, String, String)> {
    let maske: u64 = (1..=6)
        .filter_map(|n| rule_index(&format!("DB-DE-COMMA-000{n}")))
        .fold(0u64, |m, i| m | (1u64 << i));
    let (_seg, raw) = crate::check_text(text, Region::De, lex, maske);
    raw.iter()
        .filter_map(|b| {
            let id = RULES.get(b.rule as usize)?.id;
            Some((
                id,
                b.kind,
                text.get(b.start as usize..b.end as usize)
                    .unwrap_or("?")
                    .to_string(),
                b.replacements
                    .first()
                    .map(|r| r.value.clone())
                    .unwrap_or_default(),
            ))
        })
        .collect()
}

fn alle(text: &str) -> Vec<(&'static str, Kind, String, String)> {
    alle_with(&lexikon(), text)
}

fn meldet(text: &str, id: &str, marked: &str, suggestion: &str) {
    let b = alle(text);
    assert!(
        b.iter()
            .any(|(i, k, m, v)| *i == id && *k == Kind::Error && m == marked && v == suggestion),
        "{text}: {id} auf {marked:?} -> {suggestion:?} erwartet, gefunden {b:?}"
    );
}

/// Wie meldet, aber eine der Regeln genügt (die ältere Regel meldet dieselbe Stelle zuerst; Einfügebefunde an derselben Stelle werden nicht doppelt gemeldet).
fn reports_or(text: &str, ids: &[&str], markiert: &str, vorschlag: &str) {
    let b = alle(text);
    assert!(
        b.iter().any(|(i, k, m, v)| ids.contains(i)
            && *k == Kind::Error
            && m == markiert
            && v == vorschlag),
        "{text}: eine von {ids:?} auf {markiert:?} -> {vorschlag:?} erwartet, gefunden {b:?}"
    );
}

/// Keine Fehlermeldung der Regel (Option und Hinweis zählen nicht).
fn no_error(text: &str, id: &str) {
    let b = alle(text);
    assert!(
        b.iter().all(|(i, k, _, _)| *i != id || *k != Kind::Error),
        "{text}: kein Fehler von {id} erwartet, gefunden {b:?}"
    );
}

fn silent(text: &str, id: &str) {
    let b = alle(text);
    assert!(
        b.iter().all(|(i, _, _, _)| *i != id),
        "{text}: keine Meldung von {id} erwartet, gefunden {b:?}"
    );
}

/// Entwicklungshilfe: Sätze aus der Datei in P7_SAETZE (eine je Zeile) mit allen Befunden ausgeben (Zeilen „S“ und „B“ mit Tabulator). Nicht Teil der Pflichtmenge.
#[test]
#[ignore]
fn p7_debug_file() {
    let Ok(file) = std::env::var("P7_SAETZE") else {
        return;
    };
    let content = std::fs::read_to_string(file).expect("Datei lesbar");
    let lex = lexikon();
    let maske: u64 = (1..=6)
        .filter_map(|n| rule_index(&format!("DB-DE-COMMA-000{n}")))
        .fold(0u64, |m, i| m | (1u64 << i));
    for z in content.lines().filter(|z| !z.trim().is_empty()) {
        println!("S	{z}");
        let region = match std::env::var("P7_REGION").as_deref() {
            Ok("at") => Region::At,
            Ok("ch") => Region::Ch,
            _ => Region::De,
        };
        let (_seg, roh) = crate::check_text(z, region, &lex, maske);
        for b in roh.iter() {
            let Some(r) = RULES.get(b.rule as usize) else {
                continue;
            };
            if r.id.contains("SPELL") {
                continue;
            }
            println!(
                "B	{}	{:?}	{}	{}	{}",
                r.id,
                b.kind,
                b.start,
                b.end,
                b.replacements
                    .first()
                    .map(|x| x.value.clone())
                    .unwrap_or_default()
            );
        }
    }
}

#[test]
fn p7_regeltabelle_und_versionen() {
    let new = [
        "OG-DE-KOMMA-0090",
        "OG-DE-KOMMA-0091",
        "OG-DE-KOMMA-0092",
        "OG-DE-KOMMA-0093",
        "OG-DE-KOMMA-0094",
        "OG-DE-KOMMA-0095",
    ];
    let mut indices: Vec<u16> = new
        .iter()
        .map(|id| rule_index(id).unwrap_or_else(|| panic!("{id} fehlt in der Tabelle")))
        .collect();
    indices.sort_unstable();
    assert_eq!(indices, (421..427).collect::<Vec<u16>>(), "append-only: die sechs P7-Regeln stehen lückenlos hinter den P5-, P11-Regeln (Index 421 bis 426)");
    for id in new {
        // KOMMA-FA: KOMMA-0090 and KOMMA-0092 are version 2; RK24i: KOMMA-0094 is version 3 (verb branch on again, § 73).
        let should = if id == "OG-DE-KOMMA-0090" || id == "OG-DE-KOMMA-0092" {
            2
        } else if id == "OG-DE-KOMMA-0094" {
            5 // F5b: comma behind a correlate of the verb
        } else {
            1
        };
        assert_eq!(
            RULES[rule_index(id).unwrap_or(0) as usize].version,
            should,
            "{id}"
        );
    }
    // Geänderte Altregeln: KOMMA-0003 Version 3 (Regent davor), KOMMA-0042 Version 2 (Nomen vor „zu“).
    assert_eq!(
        RULES[rule_index("OG-DE-KOMMA-0003").unwrap_or(0) as usize].version,
        7
    );
    assert_eq!(
        RULES[rule_index("OG-DE-KOMMA-0042").unwrap_or(0) as usize].version,
        2
    );
    assert_eq!(
        RULES[rule_index("OG-DE-VERB-0024").unwrap_or(0) as usize].version,
        2
    );
    assert_eq!(RULES.len(), 472); // QG2 hängt ZEICHEN-0049, QG3 ORTHO-0093, QG4 KOMMA-0097 an
}

#[test]
fn p7_einleiter_nachfeld_0090() {
    reports_or(
        "Der Bote ritt die ganze Nacht um Hadrevik vor dem Sturm zu erreichen.",
        &["OG-DE-KOMMA-0090", "OG-DE-KOMMA-0042"],
        "Nacht",
        "Nacht,",
    );
    meldet(
        "„Ich gehe früher los um den Bus nicht zu verpassen“, sagte Lisa.",
        "OG-DE-KOMMA-0090",
        "los",
        "los,",
    );
    meldet(
        "Ich schreibe Ihnen heute um mich für die Einladung zu bedanken.",
        "OG-DE-KOMMA-0090",
        "heute",
        "heute,",
    );
    meldet(
        "Die Regierung erhöhte die Steuern um das Defizit zu verringern.",
        "OG-DE-KOMMA-0090",
        "Steuern",
        "Steuern,",
    );
    meldet(
        "Er blieb im Keller statt das Haus zu verlassen.",
        "OG-DE-KOMMA-0090",
        "Keller",
        "Keller,",
    );
    meldet(
        "„Er ging ohne sich umzudrehen“, flüsterte Lea.",
        "OG-DE-KOMMA-0090",
        "ging",
        "ging,",
    );
    reports_or(
        "Der Hacker drang in das System ein ohne Alarm auszulösen.",
        &["OG-DE-KOMMA-0090", "OG-DE-KOMMA-0042"],
        "ein",
        "ein,",
    );
    silent(
        "Der Bote ritt die ganze Nacht, um Hadrevik vor dem Sturm zu erreichen.",
        "OG-DE-KOMMA-0090",
    );
    silent("Er legte den Schal um den Hals.", "OG-DE-KOMMA-0090");
    silent("Der Zug kommt um 8 Uhr an.", "OG-DE-KOMMA-0090");
    silent("Sie bat um Erlaubnis zu gehen.", "OG-DE-KOMMA-0090");
    silent("Sie bat um Erlaubnis zu gehen.", "OG-DE-KOMMA-0042");
    silent("Es geht um das Recht zu schweigen.", "OG-DE-KOMMA-0090");
    silent("Er kam ohne Mantel und ohne Schirm.", "OG-DE-KOMMA-0090");
    silent("Tag um Tag verging.", "OG-DE-KOMMA-0090");
    silent("Er tat es, nur um zu gewinnen.", "OG-DE-KOMMA-0090");
}

#[test]
fn p7_einleiter_vorfeld_0091() {
    meldet(
        "„Statt zu helfen schaust du nur zu“, schimpfte Opa.",
        "OG-DE-KOMMA-0091",
        "helfen",
        "helfen,",
    );
    meldet(
        "„Statt zu streiten hören wir einander zu“, sagte Lea.",
        "OG-DE-KOMMA-0091",
        "streiten",
        "streiten,",
    );
    reports_or(
        "Ohne zu zögern öffnete sie die Tür.",
        &["OG-DE-KOMMA-0091", "OG-DE-KOMMA-0039"],
        "zögern",
        "zögern,",
    );
    reports_or(
        "Statt zu fliehen stellte sich der Agent dem Gegner.",
        &["OG-DE-KOMMA-0091", "OG-DE-KOMMA-0039"],
        "fliehen",
        "fliehen,",
    );
    silent("Ohne zu zögern, öffnete sie die Tür.", "OG-DE-KOMMA-0091");
    silent("Statt Tee trank er Wasser.", "OG-DE-KOMMA-0091");
    silent("Ohne Geld kommt man nicht weit.", "OG-DE-KOMMA-0091");
    silent(
        "Ohne den Schlüssel zu finden, gab er auf.",
        "OG-DE-KOMMA-0091",
    );
}

#[test]
fn p7_nomen_0092() {
    reports_or(
        "Er verspürte den Wunsch ihr leise ins Ohr zu flüstern.",
        &["OG-DE-KOMMA-0092", "OG-DE-KOMMA-0003"],
        "Wunsch",
        "Wunsch,",
    );
    meldet(
        "Der Verdächtige hatte keine Lust mit uns zu sprechen.",
        "OG-DE-KOMMA-0092",
        "Lust",
        "Lust,",
    );
    meldet(
        "„Wir haben nur eine Chance den Zug noch zu erreichen“, sagte Max.",
        "OG-DE-KOMMA-0092",
        "Chance",
        "Chance,",
    );
    reports_or(
        "Er hatte die Absicht ihrem Vater zu helfen.",
        &["OG-DE-KOMMA-0092", "OG-DE-KOMMA-0003"],
        "Absicht",
        "Absicht,",
    );
    meldet(
        "Die Möglichkeit, die Daten online abzurufen besteht seit Montag.",
        "OG-DE-KOMMA-0092",
        "abzurufen",
        "abzurufen,",
    );
    // Gate-Fehlalarme (Nomen als Objekt des Infinitivs in einer durch Komma abgetrennten Gruppe; Genitivattribut vor dem Infinitiv): synthetische Nachbildungen.
    silent("Die Gilde besaß die Neigung, jede seltene Fertigkeit fremder Zünfte zu studieren und zu übernehmen.", "OG-DE-KOMMA-0092");
    silent(
        "Er neigte dazu, die eigene Kraft im Wettkampf falsch einzuschätzen.",
        "OG-DE-KOMMA-0092",
    );
    silent("Er hatte den Mut zu widersprechen.", "OG-DE-KOMMA-0092");
    silent("Sie hatte keine Lust zu streiten.", "OG-DE-KOMMA-0092");
    silent("Die Chance zu entkommen war gering.", "OG-DE-KOMMA-0092");
    silent("Er hatte große Angst vor dem Hund.", "OG-DE-KOMMA-0092");
    silent(
        "Die Königin fasste den Plan, die Grenze von Nebelmark zu schließen.",
        "OG-DE-KOMMA-0092",
    );
    silent(
        "Er versuchte die Chance sofort zu nutzen.",
        "OG-DE-KOMMA-0092",
    );
    no_error(
        "Er versuchte die Chance sofort zu nutzen.",
        "OG-DE-KOMMA-0003",
    );
    silent(
        "Die Möglichkeit, das Passwort online zurückzusetzen, besteht seit Montag.",
        "OG-DE-KOMMA-0092",
    );
    silent(
        "Der Verdächtige war bereit gegen eine Zusage alles zu gestehen.",
        "OG-DE-KOMMA-0092",
    );
}

#[test]
fn p7_adjektiv_0093() {
    meldet(
        "Skarn war froh im Schutz der Mauern von Ostwacht zu bleiben.",
        "OG-DE-KOMMA-0093",
        "froh",
        "froh,",
    );
    meldet(
        "„Wir sind bereit den Täter noch heute zu vernehmen“, sagte Lenzen.",
        "OG-DE-KOMMA-0093",
        "bereit",
        "bereit,",
    );
    meldet(
        "Die Zeugin war nicht gewillt dem Kommissar alles zu erzählen.",
        "OG-DE-KOMMA-0093",
        "gewillt",
        "gewillt,",
    );
    meldet(
        "Der Verdächtige war bereit gegen eine Zusage alles zu gestehen.",
        "OG-DE-KOMMA-0093",
        "bereit",
        "bereit,",
    );
    meldet(
        "Sie war neugierig die verschlossene Kammer im Turm zu öffnen.",
        "OG-DE-KOMMA-0093",
        "neugierig",
        "neugierig,",
    );
    reports_or(
        "Es ist schwer die Spur im Schnee bis zur Hütte zu verfolgen.",
        &["OG-DE-KOMMA-0093", "OG-DE-KOMMA-0003"],
        "schwer",
        "schwer,",
    );
    silent("Sie war bereit zu gehen.", "OG-DE-KOMMA-0093");
    silent("Es ist wichtig zu schlafen.", "OG-DE-KOMMA-0093");
    silent(
        "Die Aufgabe ist in einer Stunde leicht zu lösen.",
        "OG-DE-KOMMA-0093",
    );
    silent(
        "Das Buch ist schwer in einem Tag zu lesen.",
        "OG-DE-KOMMA-0093",
    );
    silent("Der Weg ist bei Nebel kaum zu finden.", "OG-DE-KOMMA-0093");
    silent("Er war stolz auf seinen Sohn.", "OG-DE-KOMMA-0093");
    silent(
        "Mia war froh, die Prüfung endlich hinter sich zu haben.",
        "OG-DE-KOMMA-0093",
    );
}

#[test]
fn p7_verb_0094() {
    // RK24i (RW 2024 § 73 E1): extended Infinitivgruppen depending on a verb require the comma; the verb branch reports again.
    // RK24i: versuchen is structurally ambiguous under 2.5.5 (never an error).
    // FEHLALARM-RK24N (O-2026-11-02d, corrected): beschließen and hoffen are shown with the comma in the source (RW 2024 § 73) and stay errors;
    // planen and vorhaben are not named in 2.5.5, a hint replaces the error by analogy (KOMMA-0094 reports errors only, so it stays silent there).
    meldet(
        "„Ich habe beschlossen den Schlüssel unter der Matte zu suchen“, murmelte Ben.",
        "OG-DE-KOMMA-0094",
        "beschlossen",
        "beschlossen,",
    );
    silent(
        "„Ich habe versucht den Schlüssel unter der Matte zu finden“, murmelte Ben.",
        "OG-DE-KOMMA-0094",
    );
    silent(
        "Das Unternehmen plant bis 2030 alle Standorte auf Ökostrom umzustellen.",
        "OG-DE-KOMMA-0094",
    );
    meldet(
        "Der Kommissar hoffte den Verdächtigen noch am selben Abend zu überführen.",
        "OG-DE-KOMMA-0094",
        "hoffte",
        "hoffte,",
    );
    silent(
        "Die Königin plante den Pass von Eisenfeld noch vor dem Winter zu sichern.",
        "OG-DE-KOMMA-0094",
    );
    silent("Sie hoffte ihn zu sehen.", "OG-DE-KOMMA-0094");
    silent("Er hat die Tür zu schließen vergessen.", "OG-DE-KOMMA-0094");
    silent(
        "Die Königin plante, den Pass von Eisenfeld noch vor dem Winter zu sichern.",
        "OG-DE-KOMMA-0094",
    );
    silent(
        "Sie fasste den Entschluss das Haus noch vor Mitternacht zu verlassen.",
        "OG-DE-KOMMA-0094",
    );
    // Phasen- und Wagnisverben in Verbzweitstellung bleiben eine Option (kein Fehler).
    silent(
        "Der Agent versuchte den Umschlag vor dem Treffen zu öffnen.",
        "OG-DE-KOMMA-0094",
    );
}

#[test]
fn p7_praedikatsverband_0095() {
    meldet(
        "Der Nebel schien, den Hof von Ravenholt zu verschlucken.",
        "OG-DE-KOMMA-0095",
        ",",
        "",
    );
    meldet(
        "„Er pflegt, früh aufzustehen“, sagte Brodersen.",
        "OG-DE-KOMMA-0095",
        ",",
        "",
    );
    meldet(
        "Sie brauchen, nicht zu antworten.",
        "OG-DE-KOMMA-0095",
        ",",
        "",
    );
    meldet(
        "„Die Wachen scheinen, alles gewusst zu haben“, sagte Orlan.",
        "OG-DE-KOMMA-0095",
        ",",
        "",
    );
    meldet(
        "Die alten Eichen gilt es, zu schützen.",
        "OG-DE-KOMMA-0095",
        ",",
        "",
    );
    meldet(
        "Die Burg von Hallgrim gilt es, zu halten.",
        "OG-DE-KOMMA-0095",
        ",",
        "",
    );
    silent(
        "Der Nebel schien den Hof von Ravenholt zu verschlucken.",
        "OG-DE-KOMMA-0095",
    );
    silent(
        "Die Direktorin versuchte, den Vorstand zu überzeugen.",
        "OG-DE-KOMMA-0095",
    );
    silent("Wir brauchen, um zu überleben, Wasser.", "OG-DE-KOMMA-0095");
    // Gate-Fehlalarm: scheint hinter einem Relativsatz, danach eine eigene Zweckgruppe mit um … zu (synthetische Nachbildung).
    silent("Er erzählte jene Geschichte, die nicht wahr genug scheint, um geglaubt zu werden, bis jemand sie bewies.", "OG-DE-KOMMA-0095");
    silent("Sie scheint, wie gesagt, müde zu sein.", "OG-DE-KOMMA-0095");
    silent(
        "Er pflegt, wenn er Zeit hat, früh aufzustehen.",
        "OG-DE-KOMMA-0095",
    );
    silent("Es gilt, den Plan zu verwirklichen.", "OG-DE-KOMMA-0095");
    silent("Dabei gilt es, die Eichen zu schützen.", "OG-DE-KOMMA-0095");
    silent("Hier gilt es, zu helfen.", "OG-DE-KOMMA-0095");
    // Verben nach § 73 Abschnitt 2.5.5 und drohen/versprechen: ob ein Komma steht, ist Lesart; kein Befund.
    silent(
        "Das Projekt verspricht, spannend zu werden.",
        "OG-DE-KOMMA-0095",
    );
    silent(
        "Der Wagen drohte, von der Brücke zu stürzen.",
        "OG-DE-KOMMA-0095",
    );
}

#[test]
fn p7_ersatzinfinitiv_modalpartizip() {
    meldet(
        "„Ich habe ihn nicht töten gewollt“, sagte der Täter.",
        "OG-DE-VERB-0024",
        "gewollt",
        "wollen",
    );
    meldet(
        "Die Firma hat zwanzig Stellen streichen gemusst.",
        "OG-DE-VERB-0024",
        "gemusst",
        "müssen",
    );
    meldet(
        "Sie hat ihn nie vergessen gekonnt.",
        "OG-DE-VERB-0024",
        "gekonnt",
        "können",
    );
    meldet(
        "Brückner hat die Spur nicht verfolgen gedurft.",
        "OG-DE-VERB-0024",
        "gedurft",
        "dürfen",
    );
    meldet(
        "Jule hätte ihm helfen gesollt.",
        "OG-DE-VERB-0024",
        "gesollt",
        "sollen",
    );
    silent(
        "Sie hatte Draugmoor nie erreichen wollen und war trotzdem dort gelandet.",
        "OG-DE-VERB-0024",
    );
    silent(
        "Er hat nach Hause gemusst, weil seine Mutter angerufen hatte.",
        "OG-DE-VERB-0024",
    );
    silent(
        "Ich hab gar nich gewollt, dass er das sieht.",
        "OG-DE-VERB-0024",
    );
    silent("Er hat gut schlafen können.", "OG-DE-VERB-0024");
    silent("Sie hat schwimmen gelernt.", "OG-DE-VERB-0024");
}
