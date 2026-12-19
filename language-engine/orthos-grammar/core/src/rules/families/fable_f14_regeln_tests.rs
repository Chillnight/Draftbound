// F14-K (release F14\FREIGABE-STUFE-A.md; plans F14\STUFE-A3-REGELN.md over STUFE-A2-REGELN.md): five rules that report wrongly today. P2
// OG-DE-ZEICHEN-0023 version 3, P1 OG-DE-ZEICHEN-0020 version 2, P5 OG-DE-KOMMA-0018 version 4 (case B), P4 OG-DE-KONGRUENZ-0025 version
// 4, P3 OG-DE-ORTHO-0017 version 3 and OG-DE-VERB-0023 version 2 (variant V2 with release decision 3). One table per step; every row is a
// row of the plan file plan-f14-regeln-a3.tsv (its id beside it) with the verdicts its column `planned` gives for the places of the step's
// rule, in the notation of the plan (e/c, e/c click, e/l, hint); a place the plan silences gives no entry. P3: the plan's "hint" is the
// finding of release decision 3 (OG-DE-ORTHO-0017 error/likely without a value), written "e/l". Rework 1 (E190) adds rows to the P3 table
// that are no rows of the plan file (ids LD, A121 and RW1: the lead's, the first check's and own) and the test of the spellings and settings
// in which OG-DE-ORTHO-0017 does not run. All sentences are synthetic; the only names are the placeholders „Herr Muster“ and „Frau Muster“.
// Each table is red before its step (the rows the step changes) and green after.
use super::silent_support::{product_findings, Reported};
use crate::contract::{Certainty, Kind, Region};
use crate::lexical::CoreLexicon;
use crate::rules::{SwitchOff, EPOCHE_1901, EPOCHE_1996, EPOCHE_MODERN, RULES};

fn version(id: &str) -> u16 {
    RULES[crate::rules::rule_index(id).expect("rule in the table") as usize].version
}

/// The six rules with a new version.
#[test]
fn f14_versions_of_the_six_rules() {
    assert_eq!(version("OG-DE-ZEICHEN-0023"), 3);
    assert_eq!(version("OG-DE-ZEICHEN-0020"), 2);
    assert_eq!(version("OG-DE-KOMMA-0018"), 4);
    assert_eq!(version("OG-DE-KONGRUENZ-0025"), 4);
    assert_eq!(version("OG-DE-ORTHO-0017"), 3);
    assert_eq!(version("OG-DE-VERB-0023"), 2);
}

/// A row of a step's table: plan id, sentence, the planned verdicts of the step's places.
type Row = (&'static str, &'static str, &'static [&'static str]);

/// The verdict of one finding in the notation of the plan file: the level, and "click" where an error/certain carries a non-empty value.
fn notation(found: &Reported) -> String {
    let level = match (found.kind, found.certainty) {
        (Kind::Error, Certainty::Certain) => "e/c",
        (Kind::Error, Certainty::Likely) => "e/l",
        (Kind::Hint, _) => "hint",
        _ => "other",
    };
    let click = found.kind == Kind::Error
        && found.certainty == Certainty::Certain
        && found.values.first().is_some_and(|value| !value.is_empty());
    if click {
        format!("{level} click")
    } else {
        level.to_string()
    }
}

/// The verdicts of the rules (id, name in the notation; an empty name leaves it out) for the sentence, sorted.
fn verdicts(text: &str, rules: &[(&str, &str)]) -> Vec<String> {
    let mut out: Vec<String> = rules
        .iter()
        .flat_map(|(rule, name)| {
            product_findings(text, rule).into_iter().map(move |found| {
                if name.is_empty() {
                    notation(&found)
                } else {
                    format!("{name} {}", notation(&found))
                }
            })
        })
        .collect();
    out.sort();
    out
}

/// Every row gives the planned verdicts; the failing rows are listed together.
fn assert_rows(rules: &[(&str, &str)], rows: &[Row]) {
    let mut failed = Vec::new();
    for (id, text, planned) in rows {
        let mut wanted: Vec<String> = planned.iter().map(|v| v.to_string()).collect();
        wanted.sort();
        let found = verdicts(text, rules);
        if found != wanted {
            failed.push(format!("{id}: {text}: planned {wanted:?}, found {found:?}"));
        }
    }
    assert!(
        failed.is_empty(),
        "{} rows differ:\n{}",
        failed.len(),
        failed.join("\n")
    );
}

// ---------------------------------------------------------------- P2, OG-DE-ZEICHEN-0023: a blank inside quotation marks

/// Red before (error/certain): a `“`, `”` or `«` with a blank before it opens when content follows it (anything but white space,
/// `, . ; : ! ? ) ] }`, `“`, `”`); `…` or a dash behind `“` with `„` open before it closes. The blank before an opening mark is not
/// reported (catalogue RK-E-101, typography). Green: the blank before a closing mark and behind `„`; LQ01 to LQ10 silent; the price A2-16.
#[test]
fn f14_p2_mark_before_a_sign_opens() {
    let rows: &[Row] = &[
        ("A2-03", "Er flüsterte “…und dann?” und schwieg.", &[]),
        ("A2-04", "Er murmelte “—nein” und ging hinaus.", &[]),
        (
            "A2-05",
            "Sie wiederholte “‘Ruhe’, rief er” ganz leise.",
            &[],
        ),
        ("A2-06", "Er schrieb “’s ist spät” an die Tafel.", &[]),
        ("A2-08", "Sie las “*Hilfe*” laut vor.", &[]),
        ("A2-10", "Er sagte «…bis bald» und ging.", &[]),
        ("A2-13", "Sie nannte das Boot “…Möwe” und lachte.", &[]),
        ("B2-02", "Sie nannte es “… vielleicht” und ging.", &[]),
        ("B2-05", "Sie las “– Ende –” vor.", &[]),
        (
            "B2-09",
            "Als es dunkel war, flüsterte er “…bleib” und ging.",
            &[],
        ),
        ("B2-10", "Sie lachte und sagte “…ja” leise.", &[]),
        ("C2-R01", "Sie hat “…vielleicht” gesagt.", &[]),
        (
            "C2-R02",
            "Weil er zögerte, schrieb sie “– nichts –” auf den Zettel.",
            &[],
        ),
        ("C2-R03", "Er nickte und las “…und Schluss” vor.", &[]),
        (
            "B2-06",
            "„Er sagte “…nein ” und ging“, erzählte sie.",
            &["e/c", "e/c"],
        ),
        ("A3F5-R03", "Er schrieb “…” an den Rand.", &[]),
        ("A3F5-R04", "Sie malte “–” auf die Seekarte.", &[]),
        (
            "A3F5-R05",
            "Weil es spät war, schrieb er “…weiter” darunter.",
            &[],
        ),
        (
            "A3F5-R06",
            "Er strich “–” durch und schrieb “+” daneben.",
            &[],
        ),
        ("A3F5-R07", "Sie hat “…ach so” gemurmelt.", &[]),
        ("A3F5-R08", "Der Lotse notierte “– Ebbe –” im Logbuch.", &[]),
        ("A2-01", "„Bis morgen “, sagte Herr Muster.", &["e/c"]),
        ("A2-02", "Er rief: „ Halt, warte doch!“", &["e/c"]),
        ("A2-11", "„Wir gehen jetzt “ sagte sie leise.", &["e/c"]),
        ("A2-12", "“Wir gehen jetzt ”, sagte sie.", &["e/c"]),
        ("B2-01", "„Komm her “, sagte sie leise.", &["e/c"]),
        ("B2-03", "Er schrieb » Achtung « auf das Blatt.", &["e/c"]),
        ("B2-04", "Er rief “Halt ”, doch niemand hörte.", &["e/c"]),
        ("B2-08", "Er murmelte » Gute Nacht « und schlief.", &["e/c"]),
        ("C2-E01", "Sie hat „Ja “ gesagt.", &["e/c"]),
        (
            "C2-E02",
            "Als es klingelte, rief er: „Herein “, und wartete.",
            &["e/c"],
        ),
        ("C2-E03", "Er nickte und sagte: „ Gut so.“", &["e/c"]),
        ("C2-E04", "Sie wird „Danke “ sagen.", &["e/c"]),
        (
            "LG1E01",
            "Er sagte: „Komm jetzt endlich “ und ging.",
            &["e/c"],
        ),
        ("A2-07", "Sie sagte “ Hallo” und lachte.", &["e/c"]),
        ("A2-09", "Er sagte « Bonjour » und ging.", &["e/c"]),
        (
            "A2-16",
            "„Er sagte “…nein” und ging“, erzählte sie.",
            &["e/c"],
        ),
        ("K2E01", "„Er nannte den Hund “Rex ”“, sagte sie.", &["e/c"]),
        ("K2E02", "„Sie rief “Hilfe ”“, erzählte er.", &["e/c"]),
        (
            "K2E03",
            "„Auf dem Schild stand “Halt ”“, sagte Herr Muster.",
            &["e/c"],
        ),
        ("K2E04", "Er sagte: „Wir nennen ihn “Bello ”“.", &["e/c"]),
        (
            "K2E05",
            "„Gleich bin ich da “– dann brach sie ab.",
            &["e/c"],
        ),
        ("K2E06", "„Ich weiß nicht “…, murmelte er.", &["e/c"]),
        (
            "A3F5-E01",
            "„Sie nannte die Ziege “Wolke ”“, erzählte er.",
            &["e/c"],
        ),
        (
            "A3F5-E02",
            "„Auf der Tafel stand “Ebbe ”“, sagte der Lotse.",
            &["e/c"],
        ),
        (
            "A3F5-E03",
            "Er sagte: „Wir taufen das Boot “Möwe ”“.",
            &["e/c"],
        ),
        (
            "A3F5-E04",
            "„Gleich legen wir ab “– dann verstummte sie.",
            &["e/c"],
        ),
        (
            "A3F5-E05",
            "„Davon ahnt keiner etwas “…, murmelte der Fährmann.",
            &["e/c"],
        ),
        (
            "A3F5-E06",
            "Als es klingelte, rief sie: „Sofort “– und rannte los.",
            &["e/c"],
        ),
        (
            "A3F5-E07",
            "„Er hat noch gerufen “… und dann nichts mehr.",
            &["e/c"],
        ),
        (
            "A3F5-E08",
            "„Halt “—, rief der Wächter und hob die Lampe.",
            &["e/c"],
        ),
        (
            "LQ01",
            "„Er nannte den Kahn “Möwe” und lachte“, sagte sie.",
            &[],
        ),
        (
            "LQ02",
            "Er sagte: „Wir nennen ihn “Bello” und fertig.“",
            &[],
        ),
        (
            "LQ03",
            "„Das Schild “Zum Anker” hängt schief“, sagte Herr Muster.",
            &[],
        ),
        ("LQ04", "“Komm jetzt”, sagte er. “Wir gehen.”", &[]),
        ("LQ05", "Er nannte den Kahn \"Möwe\" und lachte.", &[]),
        (
            "LQ06",
            "„Komm jetzt“, sagte er. Den Kahn nannte er “Möwe”.",
            &[],
        ),
        ("LQ07", "Sie las “Zum Anker” und “Zur Post” laut vor.", &[]),
        (
            "LQ08",
            "„Er nannte ihn ‚Bello‘ und lachte“, sagte sie.",
            &[],
        ),
        (
            "LQ09",
            "„Sie sagte \"vielleicht\" und ging“, erzählte er.",
            &[],
        ),
        (
            "LQ10",
            "„Er rief “Halt!” und rannte los“, erzählte Frau Muster.",
            &[],
        ),
    ];
    assert_rows(&[("OG-DE-ZEICHEN-0023", "")], rows);
}

// ---------------------------------------------------------------- P1, OG-DE-ZEICHEN-0020: the full stop behind a closing quotation mark

/// Red before (error/certain): the full stop behind a closing mark that follows `. ! ? …` is deleted only where the quotation opens its
/// sentence, follows a colon, or is the second part of a speech behind an inserted carrier with a verb of saying; a stop behind a number, a
/// one-letter word or an abbreviation is no sentence end (RW 2024 § 79 E1 (1), (3), (6); § 79 (2); § 82 E1; § 67 E4). A quotation that is a
/// part of its sentence keeps its full stop. The named prices: A1-14 and A3F4-E10 silent, A3F3-R05 error/certain.
#[test]
fn f14_p1_mentioned_expression_keeps_its_full_stop() {
    let rows: &[Row] = &[
        ("LP01", "Auf dem Zettel stand „Bin gleich zurück …“.", &[]),
        ("LP02", "Das Kapitel heißt „Und dann …“.", &[]),
        ("LP03", "Mich nervt sein ewiges „Ich mag nicht mehr!“.", &[]),
        (
            "LP04",
            "Sie liest gerade den Roman „Wohin gehst du, Fremder?“.",
            &[],
        ),
        (
            "A1-08",
            "Am Tor klebte ein Zettel mit „Komme gleich wieder …“.",
            &[],
        ),
        ("A1-09", "Das dritte Lied heißt „Warum nur?“.", &[]),
        ("A1-10", "Mich ärgert ihr ständiges „Gleich fertig!“.", &[]),
        ("A1-12", "Sein Wahlspruch lautet „Nie wieder Montag!“.", &[]),
        ("A1-19", "Auf dem Schild stand nur „Bitte klingeln.“.", &[]),
        ("A1-20", "Das Kapitel trägt den Namen „Und dann …“.", &[]),
        ("A1-22", "Sie lachte über sein „Na und?“.", &[]),
        (
            "B1-05",
            "Über der Tür hing ein Schild mit der Aufschrift „Vorsicht, bissig!“.",
            &[],
        ),
        ("B1-07", "Sie las den Krimi „Wer war es?“.", &[]),
        ("B1-08", "Er hasste das ewige „Gleich, gleich!“.", &[]),
        (
            "C1-R01",
            "Als der Abend kam, hörte er noch immer ihr „Gute Reise!“.",
            &[],
        ),
        (
            "C1-R02",
            "Er las den Zettel und fand nur ein „Bis später!“.",
            &[],
        ),
        ("C1-R04", "Er mochte den Film „Halt!“.", &[]),
        (
            "C1-R05",
            "Das Schild trug die Inschrift „Zutritt verboten!“.",
            &[],
        ),
        (
            "K1R01",
            "Sie empfahl Klassiker wie z. B. „Wer klopft da?“.",
            &[],
        ),
        (
            "K1R02",
            "Gelesen hatte er bisher u. a. „Bleib stehen!“.",
            &[],
        ),
        ("K1R04", "Sie las Kapitel drei, d. h. „Was nun?“.", &[]),
        (
            "A3F4-R01",
            "Sie empfahl Rätselhefte, z. B. „Wer stahl den Kompass?“.",
            &[],
        ),
        (
            "A3F4-R02",
            "Er sammelte alte Lieder, u. a. „Fahr wohl, kleiner Kahn!“.",
            &[],
        ),
        (
            "A3F4-R03",
            "Gemeint ist Kapitel drei, d. h. „Wohin mit dem Anker?“.",
            &[],
        ),
        (
            "A3F4-R04",
            "Er empfahl Seemannsgarn, vgl. „Wer rudert so spät?“.",
            &[],
        ),
        (
            "A3F4-R05",
            "Sie meinte das zweite Lied bzw. „Komm zurück, kleine Möwe!“.",
            &[],
        ),
        (
            "A3F4-R06",
            "Als es dunkel wurde, las er Gedichte, z. B. „Wo bleibt der Mond?“.",
            &[],
        ),
        (
            "A3F4-R07",
            "Er hat Märchen vorgelesen, u. a. „Wer pfeift im Wald?“.",
            &[],
        ),
        (
            "A3F4-R08",
            "Sie kaufte Brot und las Fabeln, z. B. „Was weiß der Igel?“.",
            &[],
        ),
        (
            "A3F4-R09",
            "Er übte Lieder, inkl. „Fahr wohl, alter Kahn!“.",
            &[],
        ),
        (
            "A3F3-R03",
            "Die Bände heißen »Nebelzeit«, glaube ich, »Wer klopft am Kai?«.",
            &[],
        ),
        (
            "A3F3-R04",
            "Auf dem Plakat stand »Achtung«, darunter, kleiner gedruckt, »Wer hat Feuer?«.",
            &[],
        ),
        (
            "A3F3-R06",
            "Er las den Titel laut vor, »Wer rudert so spät?«.",
            &[],
        ),
        (
            "A3F3-R07",
            "Gelesen hatte sie zuletzt, sagte sie, »Wer klopft am Kai?«.",
            &[],
        ),
        (
            "A3F3-R08",
            "Weil es spät war, sang sie nur noch »Schlaf ein, kleiner Kahn!«.",
            &[],
        ),
        ("A1-14", "Er sagte „Bis bald!“.", &[]),
        ("A3F4-E10", "Er zählte bis 3. „Los, ihr Ruderer!“.", &[]),
        (
            "A1-01",
            "Die Wirtin meinte: „Wir warten lieber.“.",
            &["e/c"],
        ),
        (
            "A1-02",
            "Die Wirtin meinte: „Wir warten lieber …“.",
            &["e/c"],
        ),
        (
            "A1-03",
            "Der Kutscher rief: „Spann die Pferde aus!“.",
            &["e/c"],
        ),
        (
            "A1-04",
            "Die Nachbarin fragte: „Bleibt der Ofen heute an?“.",
            &["e/c"],
        ),
        ("A1-05", "„Wir warten lieber.“.", &["e/c"]),
        ("A1-06", "„Bleibt der Ofen heute an?“.", &["e/c"]),
        ("A1-07", "„Vielleicht morgen …“.", &["e/c"]),
        (
            "A1-15",
            "Als es klingelte, rief die Wirtin: „Herein!“.",
            &["e/c"],
        ),
        ("A1-16", "Er stand auf und sagte: „Gute Nacht.“.", &["e/c"]),
        ("A1-17", "»Wir warten lieber.«.", &["e/c"]),
        (
            "A1-18",
            "Die Wirtin meinte: \"Wir warten lieber.\".",
            &["e/c"],
        ),
        (
            "A1-21",
            "Die Wirtin meinte: „Wir warten lieber...“.",
            &["e/c"],
        ),
        ("B1-01", "Die Gäste nickten. „Wir bleiben gern.“.", &["e/c"]),
        (
            "B1-02",
            "„Komm rein!“, rief die Wirtin. „Es zieht.“.",
            &["e/c"],
        ),
        (
            "B1-03",
            "Der Lehrer schrieb an die Tafel: „Morgen keine Probe …“.",
            &["e/c"],
        ),
        (
            "B1-04",
            "Der Kellner fragte: “Noch einen Kaffee?”.",
            &["e/c"],
        ),
        (
            "B1-11",
            "Weil es regnete, sagte sie: „Wir fahren nicht.“.",
            &["e/c"],
        ),
        ("B1-12", "Sie stand auf und rief: „Ab ins Bett!“.", &["e/c"]),
        (
            "C1-E01",
            "Als der Abend kam, sagte sie: „Gute Reise!“.",
            &["e/c"],
        ),
        (
            "C1-E02",
            "Er nickte und fragte: „Kommst du mit?“.",
            &["e/c"],
        ),
        ("C1-E03", "Sie hat gerufen: „Wir sind da!“.", &["e/c"]),
        ("C1-E04", "Sie wird sagen: „Das war es.“.", &["e/c"]),
        ("LP05", "Er sagte: „Ich bleibe noch …“.", &["e/c"]),
        ("LP06", "Er sagte: „Ich bleibe noch.“.", &["e/c"]),
        (
            "K1E05",
            "“Warte kurz,” bat sie, “ich hole nur den Schirm.”.",
            &["e/c"],
        ),
        (
            "K1E06",
            "»Warte kurz«, bat sie, »ich hole nur den Schirm.«.",
            &["e/c"],
        ),
        (
            "K1E07",
            "\"Warte kurz\", bat sie, \"ich hole nur den Schirm.\".",
            &["e/c"],
        ),
        (
            "A3F3-E01",
            "“Halte die Laterne ruhig,” bat die Imkerin, “die Bienen schlafen schon.”.",
            &["e/c"],
        ),
        (
            "A3F3-E02",
            "»Der Kessel pfeift«, rief Herr Muster, »stell bitte zwei Tassen hin.«.",
            &["e/c"],
        ),
        (
            "A3F3-E03",
            "\"Die Fähre wartet\", meinte der Schaffner und gähnte, \"aber nicht mehr lange.\".",
            &["e/c"],
        ),
        (
            "A3F3-E04",
            "»Wann kommst du wieder«, hat sie gefragt, »morgen oder übermorgen?«.",
            &["e/c"],
        ),
        (
            "A3F3-E05",
            "“Erst die Laternen,” sagte der Wächter leise, “danach das schwere Tor!”.",
            &["e/c"],
        ),
        (
            "A3F3-E06",
            "»Na schön«, seufzte die Köchin, »dann eben ohne Zimt …«.",
            &["e/c"],
        ),
        (
            "A3F3-E07",
            "Als der Nebel kam, wurde es still. »Komm«, rief sie, »die Kutsche steht bereit.«.",
            &["e/c"],
        ),
        (
            "A3F3-E08",
            "\"Pack die Karten ein\", flüsterte Frau Muster, \"und lösch das Licht im Flur.\".",
            &["e/c"],
        ),
        (
            "A3F4-E01",
            "Es wurde dunkel. „Wo bleibt der Mond?“.",
            &["e/c"],
        ),
        ("A3F4-E02", "Er nickte. „Fahr wohl, alter Kahn!“.", &["e/c"]),
        (
            "A3F4-E03",
            "Die Fähre legte ab. „Bis bald, ihr Lotsen!“.",
            &["e/c"],
        ),
        (
            "A3F4-E04",
            "Sie las z. B. Fabeln. „Was weiß der Igel?“.",
            &["e/c"],
        ),
        (
            "A3F4-E05",
            "Er hat lange gewartet. „Kommt endlich jemand?“.",
            &["e/c"],
        ),
        (
            "A3F4-E06",
            "Es regnete und er fror. „Wann kommt die Fähre?“.",
            &["e/c"],
        ),
        (
            "A3F4-E07",
            "Als es dunkel wurde, rief sie: „Wo bleibt der Mond?“.",
            &["e/c"],
        ),
        (
            "A3F4-E08",
            "Er seufzte: „Fahr wohl, alter Kahn …“.",
            &["e/c"],
        ),
        ("A3F4-E09", "„Wo bleibt der Mond?“.", &["e/c"]),
        ("A1-13", "Der Titel lautet: „Wohin, mein Herz?“.", &["e/c"]),
        (
            "A3F3-R05",
            "Die Bände heißen »Nebelzeit«, sagte sie, »Wer klopft am Kai?«.",
            &["e/c"],
        ),
        (
            "E-008-01x",
            "Er sagte: „Ich komme.“. Dann ging er.",
            &["e/c"],
        ),
        ("E-008-02x", "„Das ist wahr.“. Sie nickte.", &["e/c"]),
        ("E-008-03x", "„Ich weiß es nicht!“.", &["e/c"]),
        ("E-008-04x", "„Du kommst?“.", &["e/c"]),
        ("E-008-05x", "„Gut …“.", &["e/c"]),
    ];
    assert_rows(&[("OG-DE-ZEICHEN-0020", "")], rows);
}

// ---------------------------------------------------------------- P5, OG-DE-KOMMA-0018 case B: the hint before `als`

/// Red before (hint): the hint of case B (delete the comma before a comparison particle without a clause) stays where the comparison part
/// ends at `. ! ? ; : )`, or at a comma that no relative pronoun, question word or noun group follows; a part set off on both sides or a
/// comparative clause whose verb follows an insertion keeps its comma (RW 2024 § 72 E1, E3; § 73 E1). The named prices: A5-12, B5-03,
/// B5-05, K5E09, K5E10 silent; A5-04, C5-R03, B5-06, A3F7-R10 as today.
#[test]
fn f14_p5_hint_only_where_the_comparison_ends() {
    let rows: &[Row] = &[
        (
            "A5-03",
            "Sie war schneller, als ihr Bruder, der Läufer, je gedacht hätte.",
            &[],
        ),
        (
            "B5-02",
            "Er ist kleiner, als sein Bruder, der Bäcker, behauptet.",
            &[],
        ),
        (
            "B5-08",
            "Sie war schneller, als Frau Muster, die Trainerin, es je war.",
            &[],
        ),
        (
            "C5-R04",
            "Es wurde dunkler, als sie, die Wirtin, vermutet hatte.",
            &[],
        ),
        (
            "A3F7-R02",
            "Er rannte schneller, als sie, wie alle wussten, je gerannt war.",
            &[],
        ),
        (
            "A3F7-R03",
            "Der Steg war länger, als wir, die wir müde waren, gedacht hatten.",
            &[],
        ),
        (
            "A3F7-R04",
            "Es dauerte länger, als der Lotse, der die Strömung kannte, befürchtet hatte.",
            &[],
        ),
        (
            "A3F7-R05",
            "Er ruderte weiter, als die Karte, die er gezeichnet hatte, angab.",
            &[],
        ),
        (
            "A3F7-R06",
            "Die Nacht war kälter, als die Fischer, wie sie später sagten, erwartet hatten.",
            &[],
        ),
        (
            "A3F7-R07",
            "Sie blieb länger, als ihr Vater, dem das nicht gefiel, erlaubt hatte.",
            &[],
        ),
        (
            "A3F7-R08",
            "Weil der Wind drehte, kam die Fähre später, als der Plan, den alle kannten, vorsah.",
            &[],
        ),
        (
            "A3F7-R09",
            "Er segelte schneller, als die Möwen, Fischreiher und Kormorane fliegen.",
            &[],
        ),
        ("A5-12", "Sie war jünger, als Frau Muster, ihre Tante.", &[]),
        (
            "B5-03",
            "Der Turm ist höher, als der Baum, den wir pflanzten.",
            &[],
        ),
        ("B5-05", "Er lief schneller, als ein Hase, der flieht.", &[]),
        ("K5E09", "Er war größer, als sein Vater …", &[]),
        ("K5E10", "Er ist schneller, als sein Bruder", &[]),
        ("A5-01", "Er ist älter, als sein Vetter.", &["hint"]),
        ("A5-06", "Sie sang lauter, als je zuvor.", &["hint"]),
        ("A5-07", "Er war größer, wie sein Vater.", &["hint"]),
        ("A5-13", "Er arbeitete länger, als nötig.", &["hint"]),
        ("B5-01", "Er ist kleiner, als sein Bruder.", &["hint"]),
        (
            "B5-04",
            "Er ist älter, als sein Vetter; das wissen alle.",
            &["hint"],
        ),
        (
            "C5-E02",
            "Sie lachte und war lauter, als ihr Bruder.",
            &["hint"],
        ),
        ("C5-E03", "Er wird größer, als sein Vater.", &["hint"]),
        (
            "C5-E04",
            "Die Tochter blieb kleiner, als ihre Tante (die Schneiderin).",
            &["hint"],
        ),
        (
            "C5-E05",
            "Der Weg ist länger, als der Fluss; wir gehen trotzdem.",
            &["hint"],
        ),
        ("LK03", "Er ist älter, als sein Freund.", &["hint"]),
        ("LK05", "Sie sang schöner, als je zuvor.", &["hint"]),
        (
            "K5E01",
            "Er ist älter, als sein Bruder, und das sieht man.",
            &["hint"],
        ),
        (
            "K5E02",
            "Sie war schneller, als ihr Vater, aber nicht ausdauernder.",
            &["hint"],
        ),
        (
            "K5E03",
            "Der Fluss ist breiter, als der Bach, obwohl er langsamer fließt.",
            &["hint"],
        ),
        (
            "K5E06",
            "Er lief schneller, als ich, und gewann.",
            &["hint"],
        ),
        (
            "K5E07",
            "Der Winter war kälter, als im Vorjahr, sagte sie.",
            &["hint"],
        ),
        (
            "K5E08",
            "Sie kam später, als sonst, denn der Bus fiel aus.",
            &["hint"],
        ),
        (
            "K5E11",
            "Er wurde lauter, als je zuvor, und ging.",
            &["hint"],
        ),
        (
            "K5E12",
            "Das Wasser war wärmer, als gestern, also blieben wir.",
            &["hint"],
        ),
        (
            "A3F7-E01",
            "Der Leuchtturm ist höher, als der Kirchturm, und man sieht ihn weit.",
            &["hint"],
        ),
        (
            "A3F7-E02",
            "Die Fähre war langsamer, als das Ruderboot, aber sicherer.",
            &["hint"],
        ),
        (
            "A3F7-E03",
            "Sie kam später, als der Lotse, sagte der Wirt.",
            &["hint"],
        ),
        (
            "A3F7-E04",
            "Das Wasser war kälter, als im Vorjahr, denn der Winter kam früh.",
            &["hint"],
        ),
        (
            "A3F7-E05",
            "Weil es stürmte, war die Fahrt länger, als geplant, und rauer.",
            &["hint"],
        ),
        (
            "A3F7-E06",
            "Er ist älter, als ich, und er hat mehr gesehen.",
            &["hint"],
        ),
        (
            "A3F7-E07",
            "Der Kahn war breiter, als der Steg, oder es schien nur so.",
            &["hint"],
        ),
        (
            "A3F7-E08",
            "Sie lief schneller, als ihr Hund, also gewann sie.",
            &["hint"],
        ),
        (
            "A3F7-E09",
            "Er kam früher, als der Bäcker, obwohl er weiter weg wohnt.",
            &["hint"],
        ),
        (
            "A5-04",
            "Er kam später, als Letzter von allen, ins Ziel.",
            &["hint"],
        ),
        (
            "C5-R03",
            "Er lief weiter, als Letzter der Gruppe, durch den Wald.",
            &["hint"],
        ),
        (
            "B5-06",
            "Sie kam früher, als gestern, nach Hause.",
            &["hint"],
        ),
        (
            "A3F7-R10",
            "Er lief schneller, als sie, glaube ich, je laufen konnte.",
            &["hint"],
        ),
    ];
    assert_rows(&[("OG-DE-KOMMA-0018", "")], rows);
}

// ---------------------------------------------------------------- P4, OG-DE-KONGRUENZ-0025: a pronoun inside a comparison

/// Red before (error/certain with a value, or error/likely): behind `als` or `wie` of a comparison in the Vorfeld the pronoun is the
/// compared element and the subject stands behind the verb; no agreement finding there unless a clearly finite word follows the verb
/// (grammis "Adjunktorphrase"). Green: `als`/`wie` opening a clause, agreement errors of a verb-final clause. The named price: K4E03 silent.
#[test]
fn f14_p4_pronoun_inside_a_comparison() {
    let rows: &[Row] = &[
        ("LN01", "Schneller als du läuft hier niemand.", &[]),
        ("LX9R03", "„Besser als du kann das keiner“, sagte sie.", &[]),
        ("A4-01", "Lauter als du singt hier keiner.", &[]),
        ("A4-02", "Besser als ich kocht niemand im Dorf.", &[]),
        ("A4-04", "Anders als du denkt er über Geld.", &[]),
        ("A4-05", "So laut wie du singt hier keiner.", &[]),
        ("A4-06", "Genau wie du hat er keinen Hunger.", &[]),
        (
            "A4-12",
            "„Lauter als du singt hier keiner“, sagte sie.",
            &[],
        ),
        ("A4-14", "Kein anderer als du hat das gesagt.", &[]),
        ("A4-18", "Er rief und lauter als du sang keiner.", &[]),
        ("A4-19", "Älter als du wird hier keiner.", &[]),
        ("B4-01", "Lieber als du spielt hier niemand.", &[]),
        ("B4-02", "Viel schneller als du rennt keiner.", &[]),
        ("B4-03", "Eher als du kommt er bestimmt nicht.", &[]),
        ("B4-08", "So gut wie du kocht hier keiner.", &[]),
        ("B4-09", "Genauso wie du denkt auch sie.", &[]),
        ("B4-10", "Sie sang, und lauter als du sang keiner.", &[]),
        ("B4-12", "Kein anderer als ich hat den Schlüssel.", &[]),
        (
            "C4-R01",
            "Er lachte, denn lauter als du lacht hier keiner.",
            &[],
        ),
        ("C4-R02", "Mehr als du hat er nie verdient.", &[]),
        ("C4-R03", "Größer als wir ist hier keiner.", &[]),
        ("C4-R04", "Jemand wie du hat immer Glück.", &[]),
        ("C4-R05", "Menschen wie du brauchen Ruhe.", &[]),
        ("C4-R06", "Schneller als du ist keiner gelaufen.", &[]),
        ("C4-R07", "Lauter als ich hat keiner gelacht.", &[]),
        ("C4-R08", "Er rief, und lauter als du rief keiner.", &[]),
        ("A3F6-R02", "Schneller als du rudert hier keiner.", &[]),
        ("A3F6-R04", "Genauso wie ich sieht es auch der Lotse.", &[]),
        (
            "A3F6-R05",
            "Anders als du denkt der Fischer nicht nach.",
            &[],
        ),
        ("A3F6-R07", "Lauter als ich singt nur die Amsel.", &[]),
        ("A3F6-R08", "Früher als wir wacht keiner auf.", &[]),
        (
            "A3F6-R09",
            "Geschickter als du hat noch niemand den Knoten gelöst.",
            &[],
        ),
        ("K4E03", "Die Art wie du spricht gefällt mir nicht.", &[]),
        ("A4-09", "Wie du weiß, ist das nicht leicht.", &[]),
        ("C4-E01", "Schneller als er läuft du nie.", &[]),
        ("C4-E06", "Er weiß mehr, als du weiß.", &[]),
        ("A4-08", "Als du kam, war es schon spät.", &["e/c click"]),
        ("A4-10", "Er ist größer, als du ist.", &["e/c click"]),
        ("A4-11", "Er singt lauter als du singt.", &["e/c click"]),
        ("A4-17", "Nachdem du kam, gingen wir.", &["e/c click"]),
        ("B4-04", "Er läuft schneller als du läuft.", &["e/c click"]),
        (
            "B4-05",
            "Er läuft schneller als du läuft und springt.",
            &["e/c click"],
        ),
        ("B4-06", "Als du kommt, sind wir fort.", &["e/c click"]),
        ("B4-07", "Wie du sieht, ist es spät.", &["e/c click"]),
        ("B4-13", "Er sang lauter, als du sang.", &["e/c click"]),
        ("C4-E02", "Er ist so groß, wie du ist.", &["e/c click"]),
        ("C4-E03", "Sie lacht genauso wie du lacht.", &["e/c click"]),
        ("C4-E04", "Als ich kommst, gehst du.", &["e/c click"]),
        ("C4-E05", "Wenn du kommt, essen wir.", &["e/c click"]),
        (
            "K4E01",
            "An dem Abend als du kam regnete es.",
            &["e/c click"],
        ),
        (
            "K4E04",
            "Genau als du kam ging das Licht aus.",
            &["e/c click"],
        ),
        ("K4E06", "Anders als du denkt ist es nicht.", &["e/c click"]),
        (
            "K4E08",
            "Am Tag als ich kamst war alles anders.",
            &["e/c click"],
        ),
        (
            "K4E09",
            "Genau wie du sagte ist es gekommen.",
            &["e/c click"],
        ),
        (
            "K4E11",
            "Zur selben Zeit als wir ankam begann das Fest.",
            &["e/c click"],
        ),
        (
            "K4E12",
            "Im Moment als du ging klingelte es.",
            &["e/c click"],
        ),
        (
            "A3F6-E01",
            "Am Morgen als du aufwachte schien die Sonne.",
            &["e/c click"],
        ),
        (
            "A3F6-E02",
            "Die Art wie du lacht ärgert den Kapitän.",
            &["e/c click"],
        ),
        (
            "A3F6-E03",
            "Genau als ich kamst begann der Regen.",
            &["e/c click"],
        ),
        (
            "A3F6-E04",
            "Gleich als du ging fiel der Strom aus.",
            &["e/c click"],
        ),
        (
            "A3F6-E05",
            "Anders als du glaubt endet die Fahrt.",
            &["e/c click"],
        ),
        (
            "A3F6-E07",
            "Die Weise wie er lachst stört die Gäste.",
            &["e/c click"],
        ),
        (
            "A3F6-E08",
            "Es war Herbst, und genau als wir ankam fing es an zu schneien.",
            &["e/c click"],
        ),
        ("A4-07", "Wie du hat auch er keinen Hunger.", &["e/c click"]),
        (
            "B4-14",
            "Wenn er schneller als du läuft, gewinnt er.",
            &["e/c click"],
        ),
    ];
    assert_rows(&[("OG-DE-KONGRUENZ-0025", "")], rows);
}

// ---------------------------------------------------------------- P3, OG-DE-ORTHO-0017 and OG-DE-VERB-0023: a doubled form behind an opener

/// The structure of the finding of release decision 3.
const DOUBLED_VERB_FORM: &str = "doppelte-verbform";

/// Red before (a click that deletes a verb, or OG-DE-VERB-0023 error/certain): two equal finite forms behind an opener in the sentence (a
/// subjunction, `als` and its family before a subject, a relative pronoun behind a comma or a dash, a question word other than `wie`, `so`
/// before an adjective or adverb) may be the end of a verb-final clause and the verb of the main clause with the comma missing (RW 2024 § 73
/// E1). Release decision 3: one finding of OG-DE-ORTHO-0017, error/likely, without any value, structure `doppelte-verbform`; OG-DE-VERB-0023
/// silent there, and only there (rework 1: where OG-DE-ORTHO-0017 does not read the pair, OG-DE-VERB-0023 reports as before version 2).
/// Green: a doubling without an opener keeps its click. The named price of release section 4 (7): a real doubling behind an opener loses its
/// click and keeps the finding.
#[test]
fn f14_p3_doubled_form_behind_an_opener() {
    let rows: &[Row] = &[
        (
            "A3-01",
            "Was sie versprochen hat hat sie auch gehalten.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-02",
            "Wer früh kommen kann kann gleich helfen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-03",
            "Weil er müde war war er still.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-05",
            "Der Bote, der draußen wartet wartet schon lange.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-06",
            "Der Brief, der gestern angekommen ist ist leider nass.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-09",
            "Ich glaube, dass er dort war war.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-10",
            "Dass er kommt kommt mir seltsam vor.",
            &["ORTHO-0017 e/l"],
        ),
        ("A3-11", "Ob sie bleibt bleibt offen.", &["ORTHO-0017 e/l"]),
        (
            "A3-13",
            "Er lachte, und was er versprochen hat hat er gehalten.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-14",
            "Sie kam, und wer helfen wollte wollte bleiben.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-15",
            "Was er gesagt haben will will keiner hören.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-16",
            "Wer zuerst zahlt zahlt weniger.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3-21",
            "Er hat das Buch, das er gelesen hat hat er verschenkt.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-01",
            "Weil sie krank war war sie zu Hause.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-03",
            "Wer das liest liest auch die Zeitung.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-04",
            "Was du sagst sagst du nur so.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-07",
            "Die Frau, die dort steht steht schon lange.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-08",
            "Die Frau, die gestern gekommen ist ist meine Tante.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-09",
            "Die Frau, mit der er gekommen ist ist meine Tante.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-10",
            "Ich glaube, dass sie da ist ist.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-11",
            "Er sagte, dass er kommen wird wird und blieb.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-12",
            "Wenn sie kommt kommt er auch.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-13",
            "Wenn sie Zeit hat hat sie Glück.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-14",
            "Wer helfen will will auch gefragt werden.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "B3-18",
            "Sie nickte, und wer bleiben wollte wollte essen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "C3-E01",
            "Als es dunkel wurde, ging er, und was er sah sah er nicht gern.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "C3-E02",
            "Was er hätte sagen sollen sollen wir nicht wissen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "LV01",
            "Was er versprochen hat hat er gehalten.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "LV02",
            "Wer hier arbeiten will will früh aufstehen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "LV03",
            "Alles, was möglich ist ist hier erlaubt.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "LV05",
            "Wer das zuerst sieht sieht auch den Fehler.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "LG1F01",
            "Wer zahlen kann kann bleiben.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E01",
            "Wo genau ist ist der Schlüssel?",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E02",
            "Welches Buch hat hat sie gelesen?",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E03",
            "Warum bloß hat hat er das getan?",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E04",
            "Wem genau hat hat sie geschrieben?",
            &["ORTHO-0017 e/l"],
        ),
        ("K3E05", "Wessen Mantel ist ist das?", &["ORTHO-0017 e/l"]),
        (
            "K3E06",
            "Was für ein Lärm war war das!",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E07",
            "Sie weinte, weil sie nicht hat hat kommen dürfen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E08",
            "Das ist der Mann, der das Haus hat hat bauen lassen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E09",
            "Als der Zug angekommen war war es schon dunkel.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E10",
            "Seit der Krieg vorbei ist ist alles anders.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E11",
            "Während das Wasser heiß wird wird der Tisch gedeckt.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E12",
            "Da das Wetter schlecht war war niemand draußen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E13",
            "Bis der Arzt da ist ist Ruhe im Haus.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E14",
            "Wenn er, wie versprochen, gekommen ist ist alles gut.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E15",
            "Wer das Buch, das hier liegt, gelesen hat hat Glück.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E16",
            "Weil er müde war und weil es spät war war er still.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E17",
            "Ohne dass sie es gemerkt hatte hatte er das Licht gelöscht.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E18",
            "Als alle gegangen waren waren wir allein.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E19",
            "Wie das Spiel ausgegangen ist ist mir egal.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E20",
            "Als Herr Muster gegangen war war es still.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "K3E21",
            "Als der Lehrer fragen wollte wollte keiner antworten.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E01",
            "Als der Kahn angelegt hatte hatte der Regen aufgehört.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E02",
            "Seit die Brücke gesperrt ist ist der Weg weit.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E03",
            "So müde sie auch war war sie doch fröhlich.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E04",
            "Erst als der Lotse da war war Ruhe im Hafen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E05",
            "Während die Flut gestiegen ist ist der Steg versunken.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E06",
            "Die Fischer, die gerudert hatten und die gefroren hatten hatten Hunger.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E07",
            "Der Kahn – der lange im Schilf gelegen hatte hatte ein Leck.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E08",
            "Was im Netz und was im Korb war war verdorben.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E09",
            "Wenn Herr Muster, wie er sagt, fertig ist ist alles gut.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E10",
            "Bis alle Laternen brennen werden werden wir warten.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E11",
            "Als die Glocke läuten sollte sollte niemand fehlen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E21",
            "Wohin genau ist ist die Möwe geflogen?",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E22",
            "Welchen Kahn hat hat der Lotse gemietet?",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E23",
            "Warum nur ist ist der Steg so glatt?",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E24",
            "Was für ein Sturm war war das gestern!",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E25",
            "Sie fror, weil sie nicht hat hat rudern dürfen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E26",
            "Das ist die Fähre, die er hat hat streichen lassen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E28",
            "Als es dunkel wurde, hat hat er das Netz geflickt.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E30",
            "Herr Muster schwor, dass er die Reuse hat hat flicken wollen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E41",
            "Als Kind war war er oft krank.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E42",
            "Als Lotse hat hat er viel Erfahrung.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E43",
            "Während der Fahrt hat hat sie geschlafen.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "A3P3-E44",
            "Wie ein Fels hat hat er dagestanden.",
            &["ORTHO-0017 e/l"],
        ),
        (
            "LV04",
            "Er hat hat das Buch schon gelesen.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3-07",
            "Sie hat hat heute frei.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3-08",
            "Wir sind sind sehr müde.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3-22",
            "Er sagte, er hat hat keine Zeit.",
            &["ORTHO-0017 e/c click"],
        ),
        ("B3-05", "Er war war müde.", &["ORTHO-0017 e/c click"]),
        (
            "B3-06",
            "Sie wird wird morgen kommen.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "B3-15",
            "Er hat hat gelacht, weil er müde war.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "B3-17",
            "Als sie in in die Stadt kam, regnete es.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "C3-E03",
            "Er sagte, er sei sei müde.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3P3-E27",
            "Er hat hat das Netz geflickt.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3P3-E29",
            "Er kam spät und hat hat das Netz geflickt.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3P3-E31",
            "Wie lange hat hat die Überfahrt gedauert?",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3P3-E45",
            "Seit Jahren hat hat er Ruhe.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3P3-E46",
            "Bis morgen ist ist alles fertig.",
            &["ORTHO-0017 e/c click"],
        ),
        (
            "A3P3-E47",
            "Da drüben ist ist der Hafen.",
            &["ORTHO-0017 e/c click"],
        ),
        // Rework 1 (E190): OG-DE-ORTHO-0017 reads a pair only with exactly one blank between the two forms; where two or three blanks, a
        // tab or a line break inside the paragraph stand between them, OG-DE-VERB-0023 reports as before version 2 (red on the first
        // candidate: nothing at all). Rows of the lead (LD03, LD04), of the check of the first delivery (A121, its blocking point 1) and
        // own (RW1-01, RW1-02); RW1-03 is the lead's row with one blank, where the finding of release decision 3 stays.
        (
            "LD03",
            "Als sie ankam, war  war es schon dunkel.",
            &["VERB-0023 e/c"],
        ),
        (
            "LD04",
            "Was sie gestern gekauft hat  hat ihm gefallen.",
            &["VERB-0023 e/c"],
        ),
        (
            "A121-B1",
            "Als er kam, hat  hat er gelacht.",
            &["VERB-0023 e/c"],
        ),
        (
            "A121-B2",
            "Als er kam, hat\nhat er gelacht.",
            &["VERB-0023 e/c"],
        ),
        (
            "A121-B3",
            "Was er versprochen hat  hat er gehalten.",
            &["VERB-0023 e/c"],
        ),
        (
            "RW1-01",
            "Nachdem der Regen aufgehört hatte\thatte der Garten neue Farben.",
            &["VERB-0023 e/c"],
        ),
        (
            "RW1-02",
            "Wer den Ofen heizen soll   soll vorher Holz holen.",
            &["VERB-0023 e/c"],
        ),
        (
            "RW1-03",
            "Als sie ankam, war war es schon dunkel.",
            &["ORTHO-0017 e/l"],
        ),
    ];
    assert_rows(
        &[
            ("OG-DE-ORTHO-0017", "ORTHO-0017"),
            ("OG-DE-VERB-0023", "VERB-0023"),
        ],
        rows,
    );
    for (id, text, planned) in rows {
        if planned.contains(&"ORTHO-0017 e/l") {
            let found = product_findings(text, "OG-DE-ORTHO-0017");
            let held = found.len() == 1
                && found[0].values.is_empty()
                && found[0].structure == DOUBLED_VERB_FORM;
            assert!(held, "{id}: {text}: {found:?}");
        }
    }
}

/// Rework 1: the lexicon of the test below, loaded as silent_support.rs loads it; product_findings takes neither an epoch nor a mask beyond
/// bit 63, which that test needs.
fn load_lexicon() -> CoreLexicon {
    let read = |relative: &str| {
        std::fs::read(format!(
            "{}/../../../{relative}",
            env!("CARGO_MANIFEST_DIR")
        ))
        .expect("lexicon file readable")
    };
    CoreLexicon::from_buffers(
        read("lexicon/runtime/morphology-de/german.dict"),
        read("lexicon/runtime/morphology-de/german_synth.dict"),
        read("tests/fixtures/w7-ge/zeichen-reviewed.tsv"),
    )
    .expect("load lexicon")
}

thread_local! {
    /// One lexicon per test thread.
    static LEXICON: CoreLexicon = load_lexicon();
}

/// Rework 1: the verdicts of OG-DE-ORTHO-0017 and OG-DE-VERB-0023 for `text` (de-DE) with the rules of `switched_off` off, in the spelling
/// `epoch`, in the notation of the plan, sorted.
fn doubled_verdicts(text: &str, switched_off: &SwitchOff, epoch: u8) -> Vec<String> {
    LEXICON.with(|lexicon| {
        let (_segmentation, findings) =
            crate::check_text_with(text, Region::De, lexicon, switched_off, epoch);
        let mut out: Vec<String> = findings
            .iter()
            .filter_map(|finding| {
                let id = RULES[finding.rule as usize].id;
                matches!(id, "OG-DE-ORTHO-0017" | "OG-DE-VERB-0023").then(|| {
                    let reported = Reported {
                        kind: finding.kind,
                        certainty: finding.certainty,
                        marked: text[finding.start as usize..finding.end as usize].to_string(),
                        values: finding
                            .replacements
                            .iter()
                            .map(|replacement| replacement.value.clone())
                            .collect(),
                        structure: String::new(),
                    };
                    format!("{id} {}", notation(&reported))
                })
            })
            .collect();
        out.sort();
        out
    })
}

/// Rework 1 (E190): OG-DE-VERB-0023 gives up its report only where OG-DE-ORTHO-0017 gives the very pair the finding of release decision 3,
/// and OG-DE-ORTHO-0017 runs only in modern spelling (ortho.rs) and where the settings do not switch it off. In the spellings 1996 and 1901
/// and with OG-DE-ORTHO-0017 switched off, a doubled auxiliary or modal verb behind an opener with one blank keeps the finding of
/// OG-DE-VERB-0023 as before version 2 (red on the first candidate: nothing at all); modern spelling with every rule on keeps the finding
/// of release decision 3 and no finding of OG-DE-VERB-0023.
#[test]
fn f14_p3_verb_0023_where_ortho_0017_does_not_run() {
    let ortho = crate::rules::rule_index("OG-DE-ORTHO-0017").expect("rule in the table") as usize;
    let mut words = vec![0u32; ortho / 32 + 1];
    words[ortho / 32] |= 1 << (ortho % 32);
    let ortho_off = SwitchOff::aus_woertern(words);
    let every_rule_on = SwitchOff::no();
    for (id, text) in [
        ("RW1-03", "Als sie ankam, war war es schon dunkel."),
        ("RW1-04", "Wer den Ofen heizen soll soll vorher Holz holen."),
    ] {
        assert_eq!(
            doubled_verdicts(text, &every_rule_on, EPOCHE_MODERN),
            ["OG-DE-ORTHO-0017 e/l"],
            "{id}: modern spelling"
        );
        for epoch in [EPOCHE_1996, EPOCHE_1901] {
            assert_eq!(
                doubled_verdicts(text, &every_rule_on, epoch),
                ["OG-DE-VERB-0023 e/c"],
                "{id}: spelling {epoch}"
            );
        }
        assert_eq!(
            doubled_verdicts(text, &ortho_off, EPOCHE_MODERN),
            ["OG-DE-VERB-0023 e/c"],
            "{id}: OG-DE-ORTHO-0017 switched off"
        );
    }
}
