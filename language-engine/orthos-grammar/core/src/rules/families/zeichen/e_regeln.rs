// W7-GrammatikEngine: Katalogteil E (Zeichensetzung), Kernregeln Paket B-E1, vorbehaltlich C0.
// Regeln aus Regelkatalog E-ZEICHENSETZUNG.md, die in der Satzsicht der Familie ZEICHEN geprüft werden: direkte Rede
// (RK-E-007, -008, -095, -097, -098, -099), Satzzeichen (RK-E-010, -013, -120, -125), Anführungszeichen und Leerraum
// (RK-E-101, -092), Apostroph (RK-E-110, -111, -113, -114, -117), Typografie-Optionen (RK-E-083, -084, -122), gehäufte
// Zeichen (RK-E-012), Komma-Lexik (RK-E-026, -038, -041, -043, -045, -056, -064, -065, -071, -034, -037), Vergleich
// (RK-E-040 nicht enthalten, siehe Bericht).
// Befundarten exakt nach Katalog: E (Kind::Error, Konfidenz 900), O (Option), H (Hint), ST (Style).
// Epoche: Regeln ohne Vermerk „E1901 gleich“ schweigen in Epoche 1901 (E-ZEICHENSETZUNG.md, Kopf). Lesen nur über die
// Satzsicht (Tokens, Wortanalysen); keine eigene Tokenisierung, kein eigener Satzschnitt. Präzision vor Recall: wo ein
// Gegenfall nicht sicher ausgeschlossen werden kann, bleibt die Regel stumm.
use super::quote_role::{double_mark_opens, opening_of, stands_opening};
use super::sicht::Sicht;
use crate::contract::{
    token_flags, EditSafety, Kind, Replacement, Segmentation, Sentence, Token, TokenKind,
};
use crate::rules::clause::{clearly_finite, relative_pronoun, CLAUSE_COORDINATORS};
use crate::rules::families::komma::liste_m3::sprechverb;
use crate::rules::lists::INTERROGATIVES;
use crate::rules::tags;
use crate::rules::unicode::CowAsStr;
use crate::rules::words::analyze;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};
use crate::segment::dotted_token;

/// Konfidenz (Tausendstel) für sichere Fehler (certain).
const KONF_SICHER: u16 = 900;
/// Konfidenz für Hinweise und Optionen (unter 900, nie sichtbarer Fehler).
const KONF_HINWEIS: u16 = 850;
/// Wahrscheinlicher Fehler (Katalogart E?, Anordnung G34): Konfidenz im Bereich 800 bis 899 (certainty likely).
const KONF_WAHRSCHEINLICH: u16 = 850;

/// Kennungen (Regelindex über rule_index; Tabelle siehe rules/mod.rs, RULES).
pub const ID_KOMMA_0013: &str = "OG-DE-KOMMA-0013";
pub const ID_KOMMA_0014: &str = "OG-DE-KOMMA-0014";
pub const ID_KOMMA_0015: &str = "OG-DE-KOMMA-0015";
pub const ID_KOMMA_0016: &str = "OG-DE-KOMMA-0016";
pub const ID_KOMMA_0017: &str = "OG-DE-KOMMA-0017";
pub const ID_KOMMA_0018: &str = "OG-DE-KOMMA-0018";
pub const ID_KOMMA_0019: &str = "OG-DE-KOMMA-0019";
pub const ID_KOMMA_0020: &str = "OG-DE-KOMMA-0020";
pub const ID_KOMMA_0021: &str = "OG-DE-KOMMA-0021";
pub const ID_KOMMA_0022: &str = "OG-DE-KOMMA-0022";
pub const ID_KOMMA_0023: &str = "OG-DE-KOMMA-0023";
pub const ID_KOMMA_0024: &str = "OG-DE-KOMMA-0024";
pub const ID_KOMMA_0025: &str = "OG-DE-KOMMA-0025";
pub const ID_KOMMA_0026: &str = "OG-DE-KOMMA-0026";
pub const ID_ZEICHEN_0019: &str = "OG-DE-ZEICHEN-0019";
pub const ID_ZEICHEN_0020: &str = "OG-DE-ZEICHEN-0020";
pub const ID_ZEICHEN_0021: &str = "OG-DE-ZEICHEN-0021";
pub const ID_ZEICHEN_0022: &str = "OG-DE-ZEICHEN-0022";
pub const ID_ZEICHEN_0023: &str = "OG-DE-ZEICHEN-0023";
pub const ID_ZEICHEN_0024: &str = "OG-DE-ZEICHEN-0024";
pub const ID_ZEICHEN_0025: &str = "OG-DE-ZEICHEN-0025";
pub const ID_ZEICHEN_0026: &str = "OG-DE-ZEICHEN-0026";
pub const ID_ZEICHEN_0027: &str = "OG-DE-ZEICHEN-0027";
pub const ID_ZEICHEN_0028: &str = "OG-DE-ZEICHEN-0028";
pub const ID_ZEICHEN_0029: &str = "OG-DE-ZEICHEN-0029";
pub const ID_ZEICHEN_0030: &str = "OG-DE-ZEICHEN-0030";
pub const ID_ZEICHEN_0031: &str = "OG-DE-ZEICHEN-0031";
pub const ID_ZEICHEN_0032: &str = "OG-DE-ZEICHEN-0032";
pub const ID_ZEICHEN_0033: &str = "OG-DE-ZEICHEN-0033";
pub const ID_ZEICHEN_0034: &str = "OG-DE-ZEICHEN-0034";
pub const ID_STIL_0028: &str = "OG-DE-STIL-0028";
pub const ID_HINWEIS_0011: &str = "OG-DE-HINWEIS-0011";
pub const ID_HINWEIS_0012: &str = "OG-DE-HINWEIS-0012";

/// Verben des Meinens, Sagens und Denkens (Lemmata, geschlossene Klasse), die einen eingeschobenen Schaltsatz bilden
/// („Hier, denke ich, ist es schön“). Mit folgendem Subjektpronomen steht das Verb am Anfang des Einschubs; das Komma davor
/// öffnet den Einschub (RW 2024 § 72; QG2).
const SCHALTSATZ_LEMMATA: &[&str] = &[
    "meinen",
    "glauben",
    "denken",
    "finden",
    "fürchten",
    "hoffen",
    "wissen",
    "vermuten",
    "sagen",
    "behaupten",
    "schätzen",
    "dünken",
];

/// Subjektpronomen, die nach dem Verb den Schaltsatz schließen („meine ich“, „sagt sie“).
const SCHALTSATZ_SUBJEKT: &[&str] = &["ich", "du", "er", "sie", "es", "wir", "ihr", "man"];

/// Das Verb an Token `v` bildet einen eingeschobenen Schaltsatz mit Kommas auf beiden Seiten („, meine ich,“, „, glaubt er,“)
/// oder am Satzende („Das war es, meine ich.“): ein finites Verb des Meinens, Sagens oder Denkens, unmittelbar gefolgt von einem
/// Subjektpronomen und einem schließenden Komma, Satzende oder schließenden Anführungszeichen. Das Komma vor dem Verb ist dann das öffnende Komma des Einschubs und kein Komma vor dem Verb des Satzes
/// (RW 2024 § 72). Ohne schließendes Komma („Gestern, wusste er alles“) bleibt es ein überflüssiges Komma (QG2).
pub(super) fn schaltsatz_at(s: &Sicht, v: usize) -> bool {
    let Some(verb) = s.wort(v) else {
        return false;
    };
    let Some(pron) = s.afterwards(v) else {
        return false;
    };
    // Schließende Grenze: Komma, Satzende (. ! ? …, auch ohne Zeichen am Absatzende) oder schließendes Anführungszeichen
    // („Das war falsch, glaube ich“, sagte sie.). Ein Wort danach („Gestern, wusste er alles“) schließt nichts.
    let closing = s.afterwards(pron).is_none_or(|c| {
        s.toks[c].kind == TokenKind::Punct
            && matches!(
                s.toks[c].text,
                "," | "."
                    | "!"
                    | "?"
                    | "…"
                    | "“"
                    | "”"
                    | "\""
                    | "»"
                    | "«"
                    | "’"
                    | "‘"
                    | "›"
                    | "‹"
            )
    });
    closing
        && s.toks[pron].kind == TokenKind::Word
        && verb
            .an
            .iter()
            .any(|a| tags::finite(&a.tag).is_some() && SCHALTSATZ_LEMMATA.contains(&&*a.lemma))
        && s.wort(pron)
            .is_some_and(|f| !f.declared && SCHALTSATZ_SUBJEKT.contains(&f.lower().as_ref()))
}

/// Begleitsatz-Verben (Redeverb, finit, Präteritum und Präsens, 3. Person und Anrede) in kleingeschriebener Form.
pub(super) const SPRECHVERB: &[&str] = &[
    "sagte",
    "sagt",
    "sage",
    "sagst",
    "sagten",
    "fragte",
    "fragt",
    "frage",
    "fragst",
    "fragten",
    "rief",
    "ruft",
    "rufe",
    "riefen",
    "antwortete",
    "antwortet",
    "erwiderte",
    "erwidert",
    "meinte",
    "meint",
    "flüsterte",
    "flüstert",
    "murmelte",
    "murmelt",
    "sprach",
    "spricht",
    "schrie",
    "schreit",
    "bemerkte",
    "bemerkt",
    "erklärte",
    "erklärt",
    "fügte",
    "fügt",
    "versicherte",
    "versichert",
    "seufzte",
    "seufzt",
    "wiederholte",
    "wiederholt",
    "bat",
    "bittet",
    "befahl",
    "befiehlt",
    "drohte",
    "droht",
    "zischte",
    "zischt",
    "hauchte",
    "haucht",
    "stöhnte",
    "stöhnt",
    "brummte",
    "brummt",
    "knurrte",
    "knurrt",
    "stammelte",
    "stammelt",
    "entgegnete",
    "entgegnet",
    "verkündete",
    "verkündet",
];

/// Schließende Anführungszeichen (deutsch und Varianten).
pub(super) const SCHLIESSEND: &[&str] = &["“", "”", "\"", "«"];
/// Öffnendes deutsches Anführungszeichen.
pub(super) const OEFFNEND: &[&str] = &["„", "‚", "»"];

/// Subjunktionen, nach denen ein Komma unzulässig ist, wenn ein Subjekt folgt (RK-E-041).
const SUBJUNKTION_NACH_KOMMA: &[&str] = &[
    "weil", "dass", "ob", "wenn", "falls", "obwohl", "obgleich", "als", "bevor", "nachdem",
    "sodass", "ehe", "während", "sobald", "solange", "sofern", "soweit", "indem",
];
/// Subjekte nach der Subjunktion (Pronomen, Artikel, Possessiva); Eigennamen werden gesondert geprüft.
const SUBJEKT_NACH_KOMMA: &[&str] = &[
    "er", "sie", "es", "ich", "du", "wir", "ihr", "man", "jemand", "niemand",
];
/// Subjunktionen, die nach einem Semikolon einen Nebensatz einleiten (RK-E-071); Präpositionen wie „bis“ fehlen.
const SUBJ_NACH_SEMIKOLON: &[&str] = &[
    "weil", "dass", "obwohl", "obgleich", "damit", "nachdem", "bevor", "falls", "sodass", "indem",
    "sobald", "solange", "sofern", "soweit", "weshalb", "weswegen", "ehe",
];
/// Konjunktionen für RK-E-037 (Komma vor „und“ zwischen gleichrangigen Nebensätzen).
const SUBJ_NACH_UND: &[&str] = &[
    "dass", "weil", "wenn", "ob", "obwohl", "obgleich", "als", "damit", "nachdem", "bevor",
    "während", "falls", "wie", "bis", "wo", "sodass", "indem", "sobald", "solange", "sofern",
    "soweit",
];
/// Fragewörter für den indirekten Fragesatz (RK-E-034) und das Fragezeichen (RK-E-010).
pub(super) const FRAGEWORT: &[&str] = &[
    "wer", "wen", "wem", "wessen", "was", "wie", "wo", "wann", "warum", "weshalb", "weswegen",
    "wieso", "woher", "wohin", "wozu", "welche", "welcher", "welches", "welchen", "welchem",
    "wodurch", "womit", "worauf", "worüber", "wofür", "woran",
];
/// Matrixverben für den indirekten Fragesatz ohne Komma (RK-E-034), als Lemmata.
pub(super) const MATRIX_FRAGE: &[&str] = &[
    "fragen",
    "wissen",
    "überlegen",
    "erfahren",
    "verstehen",
    "herausfinden",
    "prüfen",
    "klären",
    "ahnen",
    "zeigen",
    "erklären",
    "beschreiben",
    "sehen",
    "merken",
    "vergessen",
    "entscheiden",
    "bedenken",
    "erinnern",
];
/// Wörter, die zwischen Matrixverb und Fragewort stehen dürfen (Pronomen, Partikeln).
const ZWISCHEN_MATRIX: &[&str] = &[
    "mich",
    "dich",
    "sich",
    "mir",
    "dir",
    "uns",
    "euch",
    "ihm",
    "ihr",
    "nicht",
    "auch",
    "noch",
    "selbst",
    "eigentlich",
    "gern",
    "nur",
    "schon",
    "doch",
    "wohl",
    "mal",
];
/// Nomen, nach denen eine Infinitivgruppe mit „zu“ durch Komma abzutrennen ist (RK-E-043, GLP1-014).
const NOMEN_INFINITIV: &[&str] = &[
    "absicht",
    "plan",
    "wunsch",
    "versuch",
    "gelegenheit",
    "mut",
    "lust",
    "recht",
    "pflicht",
    "angst",
    "bereitschaft",
    "vorschlag",
    "versprechen",
    "aussicht",
    "hoffnung",
    "befehl",
    "auftrag",
    "entschluss",
    "gefahr",
    "bitte",
    "erlaubnis",
];
/// Verben, vor denen kein Komma zu „zu“ stehen darf (kohärente Verbgruppe, RK-E-045).
const KOHAERENT_VERB: &[&str] = &[
    "scheinen",
    "scheint",
    "schien",
    "schienen",
    "pflegen",
    "pflegt",
    "pflegte",
    "pflegten",
    "brauchen",
    "braucht",
    "brauchte",
    "brauchten",
    "vermögen",
    "vermag",
    "vermochte",
];
/// Vorfeld-Adverbien, nach denen ein Komma vor dem finiten Verb unzulässig ist (RK-E-065).
const VORFELD_ADVERB: &[&str] = &[
    "leider",
    "gestern",
    "heute",
    "morgen",
    "bald",
    "dann",
    "deshalb",
    "damals",
    "jetzt",
    "hier",
    "dort",
    "zuerst",
    "endlich",
    "schließlich",
    "vielleicht",
    "vermutlich",
    "zuletzt",
    "plötzlich",
    "sofort",
    "oft",
    "nie",
    "immer",
];
/// Interjektionen und Antwortpartikel, die ein Komma verlangen, wenn ein Satz folgt (RK-E-056).
const INTERJEKTION: &[&str] = &[
    "ja", "nein", "ach", "oh", "ah", "hallo", "hm", "na", "ei", "pst",
];
/// Satzanfänge nach einer Interjektion, die auf Satzbeginn hindeuten (RK-E-056).
const NACH_INTERJEKTION: &[&str] = &[
    "ich", "du", "er", "sie", "es", "wir", "ihr", "das", "dies", "danke", "bitte",
];
/// Artikel und Possessiva vor einem Adjektiv und Nomen (RK-E-064).
const ARTIKEL_ADJ: &[&str] = &[
    "ein", "eine", "einen", "einem", "einer", "eines", "der", "die", "das", "den", "dem", "des",
    "mein", "meine", "meinen", "dein", "deine", "sein", "seine", "ihr", "ihre", "unser", "unsere",
    "euer", "eure", "dieser", "diese", "dieses", "kein", "keine",
];
/// Gegenartikel vor „’s“ bei Appellativen im Genitiv (RK-E-111).
const GENITIV_ARTIKEL: &[&str] = &[
    "des", "eines", "meines", "deines", "seines", "ihres", "unseres", "eures", "dieses", "jenes",
    "welches", "jedes", "keines",
];
/// Pluralartikel und Mengenwörter vor Pluralformen auf „’s“ (RK-E-110).
const PLURAL_ARTIKEL: &[&str] = &[
    "die", "alle", "viele", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun",
    "zehn", "keine", "mehrere", "beide", "meine", "deine", "seine", "ihre", "unsere", "eure",
    "diese", "jene", "solche",
];

/// Verschmelzungen aus Präposition und Artikel mit Apostroph (RK-E-114): (Form mit Apostroph, Ersatz ohne).
/// F11 (rule version 2): „unter’m“, „über’m“, „vor’m“ and „hinter’m“ are not listed. RW 2024 § 80(4) names „auf’m Berg“ as a right
/// apostrophe for omitted letters, and the word list marks no form of this class as wrong.
const VERSCHMELZUNG: &[(&str, &str)] = &[
    ("in’s", "ins"),
    ("in's", "ins"),
    ("an’s", "ans"),
    ("an's", "ans"),
    ("auf’s", "aufs"),
    ("auf's", "aufs"),
    ("durch’s", "durchs"),
    ("durch's", "durchs"),
    ("für’s", "fürs"),
    ("für's", "fürs"),
    ("hinter’s", "hinters"),
    ("hinter's", "hinters"),
    ("über’s", "übers"),
    ("über's", "übers"),
    ("um’s", "ums"),
    ("um's", "ums"),
    ("unter’s", "unters"),
    ("unter's", "unters"),
    ("in’m", "im"),
    ("in'm", "im"),
    ("an’m", "am"),
    ("an'm", "am"),
    ("bei’m", "beim"),
    ("bei'm", "beim"),
    ("von’m", "vom"),
    ("von'm", "vom"),
    ("zu’m", "zum"),
    ("zu'm", "zum"),
    ("zu’r", "zur"),
    ("zu'r", "zur"),
];

/// Hilfsfunktionen.
fn t<'a>(s: &Sicht<'a>, k: usize) -> &'a str {
    s.toks.get(k).map_or("", |x| x.text)
}

fn is_point(s: &Sicht, k: usize, zeichen: &[&str]) -> bool {
    s.toks
        .get(k)
        .is_some_and(|x| x.kind == TokenKind::Punct && zeichen.contains(&x.text))
}

fn is_word(s: &Sicht, k: usize) -> bool {
    s.toks.get(k).is_some_and(|x| x.kind == TokenKind::Word)
}

/// Token k und k+1 liegen ohne Leerraum aneinander.
fn direct(s: &Sicht, k: usize) -> bool {
    match (s.toks.get(k), s.toks.get(k + 1)) {
        (Some(a), Some(b)) => a.end == b.start,
        _ => false,
    }
}

/// Nächstes Token ohne Leerraum (Index) nach k.
fn nach(s: &Sicht, k: usize) -> Option<usize> {
    s.afterwards(k)
}

/// Der Satz beginnt mit Token f (erstes Nicht-Leerraum-Token im Satz).
fn first(s: &Sicht) -> Option<usize> {
    s.erstes()
}

/// Kleingeschriebene Form des Wortes k (leer, wenn kein Wort). PERF-1b: ohne Kopie, wenn das Wort keine Großbuchstaben ändert.
fn klein<'a>(s: &Sicht<'a>, k: usize) -> std::borrow::Cow<'a, str> {
    crate::rules::unicode::klein(t(s, k))
}

/// Erster Buchstabe des Wortes k großgeschrieben?
fn gross(s: &Sicht, k: usize) -> bool {
    t(s, k).chars().next().is_some_and(|c| c.is_uppercase())
}

#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn report(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    repl: Vec<Replacement>,
    insertion: u32,
    konf: u16,
    art: Kind,
    evidence: Vec<(String, String)>,
) {
    report_related(
        ctx,
        id,
        (start, end),
        repl,
        insertion,
        konf,
        art,
        evidence,
        Vec::new(),
    );
}

/// Wie `report`, mit verwandten Stellen (QG5 M2: die entscheidenden Wörter der Lesart; Feld `related` bleibt im Format unverändert).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn report_related(
    ctx: &mut Ctx,
    id: &str,
    (start, end): (u32, u32),
    repl: Vec<Replacement>,
    insertion: u32,
    konf: u16,
    art: Kind,
    evidence: Vec<(String, String)>,
    related: Vec<(u32, u32)>,
) {
    let Some(rule) = rule_index(id) else { return };
    if ctx.disabled.is_from(rule) {
        return;
    }
    // Keine Doppelbefunde: an einer Einfügeposition steht höchstens ein Befund. B-E2: ein wahrscheinlicher Vorbefund weicht
    // dieser Regel (Vorrang nach Sicherheit, Opus-Entscheidung 3); sichere Befunde bleiben.
    if insertion != NO_INSERTION && !super::e2::vorrang_einfuegung(ctx, insertion, konf) {
        return;
    }
    let b = Finding {
        rule,
        start,
        end,
        insertion,
        related,
        repl,
        konfidenz: konf,
        evidence,
    };
    ctx.push_with_kind(b, art);
}

fn replacement(value: &str, safety: EditSafety) -> Vec<Replacement> {
    vec![Replacement {
        value: value.to_string(),
        safety,
    }]
}

/// Befund auf Token k mit Löschung (leerer Ersatz).
fn loesche(
    ctx: &mut Ctx,
    s: &Sicht,
    k: usize,
    id: &str,
    art: Kind,
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    let Some(tok) = s.toks.get(k) else { return };
    report(
        ctx,
        id,
        tok.start,
        tok.end,
        replacement("", EditSafety::SingleToken),
        NO_INSERTION,
        konf,
        art,
        evidence,
    );
}

/// Prüft einen Satz mit den Regeln dieses Moduls. `vers`: Satz gehört zu einem Vers (Strukturschicht).
pub fn pruefe(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, s: &Sicht, vers: bool) {
    let modern = epoche_modern(ctx);
    let rede = s.rede_or_mention();
    // Anführungszeichen: Schlusszeichen und Komma an der Anführung, Begleitsatz (RK-E-007, -008, -095, -097, -098, -099).
    for k in 0..s.toks.len() {
        if is_point(s, k, SCHLIESSEND) {
            let g = satz.tok_start as usize + k;
            // Zitat im Zitat (zwei öffnende Anführungen davor) bleibt ungeprüft (Fixture M02; RK-E-093 ist eigene Regel).
            let verschachtelt = (0..k).filter(|&m| is_point(s, m, &["„"])).count() >= 2;
            closing_rede(ctx, seg, g, modern && !verschachtelt);
            komma_in_anfuehrung(ctx, seg, g, modern && !verschachtelt);
            closing_rede_h(ctx, s, k, modern);
        }
    }
    // Satzzeichenkombinationen, Auslassung und Typografie (RK-E-013, -083, -084, -092, -101, -117, -120, -122).
    kombinationen(ctx, s, modern);
    // Apostroph (RK-E-110, -111, -113, -114) und gehäufte Zeichen (RK-E-012, Stil).
    apostroph(ctx, s, modern);
    if modern {
        gehaeufte_zeichen(ctx, s, rede);
    }
    // Absatzanfang mit Satzzeichen (RK-E-125); in Versen nicht geprüft.
    if !vers && modern {
        absatzanfang(ctx, seg, satz, s);
    }
    // Satzart und Komma-Lexik (RK-E-010, -026, -034, -037, -038, -041, -043, -045, -056, -064, -065, -071).
    fragezeichen_indirekt(ctx, s, modern, rede);
    komma_lexik(ctx, s, modern, rede);
}

/// Globale Hilfsfunktionen über alle Tokens des Textes. Anführung und Begleitsatz dürfen über Satzgrenzen hinweg liegen
/// (`„Ich komme.“, sagte er.` wird vom Satzschnitt am Punkt geteilt), daher prüfen die Rede-Regeln den ganzen Token-Strom.
fn gtext<'a>(text: &'a str, seg: &Segmentation, i: usize) -> &'a str {
    seg.tokens
        .get(i)
        .and_then(|x| text.get(x.start as usize..x.end as usize))
        .unwrap_or("")
}

fn gpunkt(text: &str, seg: &Segmentation, i: usize, zeichen: &[&str]) -> bool {
    seg.tokens
        .get(i)
        .is_some_and(|x| x.kind == TokenKind::Punct && zeichen.contains(&gtext(text, seg, i)))
}

fn gwort(seg: &Segmentation, i: usize) -> bool {
    seg.tokens.get(i).is_some_and(|x| x.kind == TokenKind::Word)
}

fn gnext(seg: &Segmentation, i: usize) -> Option<usize> {
    (i + 1..seg.tokens.len()).find(|&j| seg.tokens[j].kind != TokenKind::Space)
}

fn gdirekt(seg: &Segmentation, i: usize) -> bool {
    match (seg.tokens.get(i), seg.tokens.get(i + 1)) {
        (Some(a), Some(b)) => a.end == b.start,
        _ => false,
    }
}

fn gbeginnt_gross(text: &str, seg: &Segmentation, i: usize) -> bool {
    gtext(text, seg, i)
        .chars()
        .next()
        .is_some_and(|c| c.is_uppercase())
}

/// Befund auf globalem Token i mit Löschung (leerer Ersatz).
fn gloesche(
    ctx: &mut Ctx,
    seg: &Segmentation,
    i: usize,
    id: &str,
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    let Some(tok) = seg.tokens.get(i) else { return };
    report(
        ctx,
        id,
        tok.start,
        tok.end,
        replacement("", EditSafety::SingleToken),
        NO_INSERTION,
        konf,
        Kind::Error,
        evidence,
    );
}

/// Schlusszeichen an der schließenden Anführung g (globaler Tokenindex): RK-E-007 (Punkt vor Begleitsatz) und
/// RK-E-008 (doppeltes Schlusszeichen). Der Begleitsatz kann im folgenden Satz beginnen.
fn closing_rede(ctx: &mut Ctx, seg: &Segmentation, g: usize, modern: bool) {
    let _ = modern;
    let text = ctx.text;
    if g == 0 {
        return;
    }
    let vor = g - 1;
    // RK-E-008: doppeltes Schlusszeichen `„Ich komme.“.` – das zweite Zeichen entfällt (moderne Schreibung).
    // F14-K (OG-DE-ZEICHEN-0020 version 2): only where the quotation ends the whole sentence (quotation_ends_sentence).
    if modern
        && gdirekt(seg, g)
        && gpunkt(text, seg, g + 1, &["."])
        && gpunkt(text, seg, vor, &[".", "!", "?", "…"])
        && gdirekt(seg, vor)
        && quotation_ends_sentence(ctx, seg, g)
    {
        let ev_ = vec![
            ev("anchor", gtext(text, seg, g + 1)),
            ev("expected", "single-terminal"),
        ];
        gloesche(ctx, seg, g + 1, ID_ZEICHEN_0020, KONF_SICHER, ev_);
    }
    // RK-E-007: Schlusspunkt vor dem Begleitsatz `„Ich komme.“, sagte er.` – der Punkt entfällt (in allen Epochen).
    // Paket 4a (K22): Ist die wörtliche Rede eine sichere Frage, ist der Punkt ein falsches Fragezeichen; der Vorschlag ist „?“.
    // P6a (Beurteilung ZEICHEN-0019): drei Auslassungspunkte vor der schließenden Anführung („Huhopal...“) sind kein Schlusspunkt;
    // ein Punkt, dem unmittelbar ein weiterer Punkt vorausgeht, gehört zur Auslassung.
    let auslassung = vor >= 1 && gpunkt(text, seg, vor - 1, &["."]) && gdirekt(seg, vor - 1);
    // P6 (E-039): Der Punkt gehört zu einer konventionellen Kürzung („usw.“, „u. a.“) und bleibt stehen.
    let kuerzung = vor >= 1
        && gwort(seg, vor - 1)
        && (super::abkuerzung::ist_kuerzung(gtext(text, seg, vor - 1))
            || (gtext(text, seg, vor - 1) == "a"
                && vor >= 3
                && gpunkt(text, seg, vor - 2, &["."])
                && gtext(text, seg, vor - 3) == "u"));
    if !auslassung
        && !kuerzung
        && gpunkt(text, seg, vor, &["."])
        && gdirekt(seg, vor)
        && gpunkt(text, seg, g + 1, &[","])
        && gdirekt(seg, g)
    {
        if let Some(n) = gnext(seg, g + 1) {
            if gwort(seg, n) && SPRECHVERB.contains(&gtext(text, seg, n).to_lowercase().as_str()) {
                let verb = gtext(text, seg, n);
                if question_in_anfuehrung(ctx, seg, g) {
                    let ev_ = vec![
                        ev("anchor", "."),
                        ev("verb", verb),
                        ev("structure", "carrier-after-quote"),
                        ev("expected", "?"),
                    ];
                    let t = &seg.tokens[vor];
                    report(
                        ctx,
                        ID_ZEICHEN_0019,
                        t.start,
                        t.end,
                        replacement("?", EditSafety::SingleToken),
                        NO_INSERTION,
                        KONF_SICHER,
                        Kind::Error,
                        ev_,
                    );
                } else {
                    let ev_ = vec![
                        ev("anchor", "."),
                        ev("verb", verb),
                        ev("structure", "carrier-after-quote"),
                    ];
                    gloesche(ctx, seg, vor, ID_ZEICHEN_0019, KONF_SICHER, ev_);
                }
            }
        }
    }
}

/// Quotation marks of every form, double and single: a mark directly behind an end mark ends a quotation that ends its sentence.
const QUOTATION_MARKS: &[&str] = &["„", "“", "”", "\"", "«", "»", "‚", "‘", "’", "'", "‹", "›"];

/// F14-K (OG-DE-ZEICHEN-0020 version 2): the quotation that the closing mark at token g ends also ends the whole sentence, so the full stop
/// behind its closing mark is one too many (RW 2024 § 79 E1 (1), (6)). Read by what stands before its opening mark (quote_role::opening_of)
/// in the paragraph, blanks and line breaks passed over: nothing or a colon (a speech behind its carrier); `!`, `?`, `…`, or a quotation
/// mark directly behind one of `. ! ? …` (the quotation is a sentence of its own); `.` unless directly behind a number, a single letter
/// or an abbreviation (segment::dotted_token: such a stop shows no sentence end, § 82 E1, § 67 E4); or the comma that closes a carrier
/// inserted between two parts of a speech (inserted_carrier, § 79 E1 (3)). A word, another comma, a dash or a bracket before it makes the
/// quotation a part of its sentence, which keeps its own full stop (§ 79 (2)); without an opening mark the place stays silent. O(g).
fn quotation_ends_sentence(ctx: &Ctx, seg: &Segmentation, g: usize) -> bool {
    let text = ctx.text;
    let Some(opening) = opening_of(text, seg, g) else {
        return false;
    };
    let Some(p) = (0..opening)
        .rev()
        .find(|&j| !matches!(seg.tokens[j].kind, TokenKind::Space | TokenKind::SoftBreak))
    else {
        return true;
    };
    match seg.tokens[p].kind {
        TokenKind::BlockBreak => return true,
        TokenKind::Punct => {}
        _ => return false,
    }
    let ends = |i: usize| gpunkt(text, seg, i, &[".", "!", "?", "…"]);
    match gtext(text, seg, p) {
        ":" | "!" | "?" | "…" => true,
        "." => {
            !(p >= 1
                && gdirekt(seg, p - 1)
                && dotted_token(&seg.tokens[p - 1], gtext(text, seg, p - 1)).is_some())
        }
        "," => inserted_carrier(ctx, seg, p),
        mark if QUOTATION_MARKS.contains(&mark) => p >= 1 && gdirekt(seg, p - 1) && ends(p - 1),
        _ => false,
    }
}

/// F14-K (OG-DE-ZEICHEN-0020 version 2): the comma at token p closes a carrier inserted between two parts of a speech (RW 2024 § 79 E1 (3)):
/// back from p only words and blanks, at least one word with a reading of a verb of saying (komma::liste_m3::sprechverb) that is finite or
/// a participle II, and then a comma directly behind a closing quotation mark or a closing quotation mark directly behind a comma (a double
/// mark that does not open, quote_role::double_mark_opens). O(p).
fn inserted_carrier(ctx: &Ctx, seg: &Segmentation, p: usize) -> bool {
    let text = ctx.text;
    let mut saying = false;
    let mut j = p;
    let other = loop {
        let Some(prev) = j.checked_sub(1) else {
            return false;
        };
        j = prev;
        let t = &seg.tokens[j];
        match t.kind {
            TokenKind::Space => {}
            TokenKind::Word => {
                saying = saying
                    || analyze(text, t, false, ctx.lex, ctx.region).is_some_and(|w| {
                        w.an.iter().any(|a| {
                            sprechverb(&a.lemma)
                                && (tags::finite(&a.tag).is_some() || a.tag.starts_with("VER:PA2"))
                        })
                    });
            }
            _ => break j,
        }
    };
    let closing = |i: usize| double_mark_opens(text, seg, i) == Some(false);
    saying
        && other >= 1
        && gdirekt(seg, other - 1)
        && ((gpunkt(text, seg, other, &[","]) && closing(other - 1))
            || (closing(other) && gpunkt(text, seg, other - 1, &[","])))
}

/// Öffnende Anführung („ oder »), zu der die schließende Anführung g gehört: die nächste öffnende im selben Absatz; steht vorher
/// eine schließende Anführung, gehört g zu keiner Rede dieses Absatzes.
fn anfuehrung_opener(text: &str, seg: &Segmentation, g: usize) -> Option<usize> {
    for j in (0..g).rev().take(120) {
        let t = &seg.tokens[j];
        if t.kind == TokenKind::BlockBreak {
            return None;
        }
        if t.kind == TokenKind::Punct {
            match gtext(text, seg, j) {
                "„" | "»" => return Some(j),
                "“" | "”" | "«" => return None,
                _ => {}
            }
        }
    }
    None
}

/// Die wörtliche Rede vor der schließenden Anführung g ist eine sichere Frage (Paket 4a, K22). Zwei Muster mit Lexikonanalyse:
/// (a) Entscheidungsfrage: finites Verb am Anfang, danach ein Pronomen, Indefinitpronomen, Artikel, Nomen oder Eigenname
/// („Weißt du …“, „Ist jemand …“, „Würde ich …“); (b) Fragewort, danach ein finites Verb, danach ein Subjekt („Was glaubst du“,
/// „Wann brechen wir“). Ohne öffnende Anführung oder ohne Lexikonlesart: keine Frage (Präzision vor Recall).
fn question_in_anfuehrung(ctx: &Ctx, seg: &Segmentation, g: usize) -> bool {
    let text = ctx.text;
    let Some(o) = anfuehrung_opener(text, seg, g) else {
        return false;
    };
    let Some(w0) = gnext(seg, o) else {
        return false;
    };
    let Some(w1) = gnext(seg, w0) else {
        return false;
    };
    let Some(w2) = gnext(seg, w1) else {
        return false;
    };
    if !(gwort(seg, w0) && gwort(seg, w1)) {
        return false;
    }
    let finit = |k: usize, satzanfang: bool| {
        ctx.lex
            .analyze(gtext(text, seg, k), satzanfang, ctx.region)
            .candidates
            .iter()
            .any(|c| tags::finite(&c.tag).is_some())
    };
    let subjekt = |k: usize| {
        ctx.lex
            .analyze(gtext(text, seg, k), false, ctx.region)
            .candidates
            .iter()
            .any(|c| {
                c.tag.starts_with("PRO:PER")
                    || c.tag.starts_with("PRO:IND")
                    || c.tag.starts_with("ART")
                    || c.tag.starts_with("SUB")
                    || c.tag.starts_with("EIG")
            })
    };
    // Entscheidungsfrage: das finite Verb am Anfang passt in Person und Numerus zum folgenden Personal- oder Indefinitpronomen
    // (du/ihr, ich/wir, er/es/jemand/niemand, sie). Ein Artikel- oder Nomensubjekt genügt hier nicht („Schließ die Tür.“).
    let partikel_follows = matches!(
        gtext(text, seg, w2).to_lowercase().as_str(),
        "auch" | "nicht" | "doch" | "ja" | "wohl"
    );
    let fits_pronomen = |k: usize, pron: usize| {
        let (person, numbers): (u8, &[&str]) = match gtext(text, seg, pron).to_lowercase().as_str()
        {
            "du" => (b'2', &["SIN"]),
            "ihr" => (b'2', &["PLU"]),
            "ich" => (b'1', &["SIN"]),
            "wir" => (b'1', &["PLU"]),
            "er" | "es" | "jemand" | "niemand" => (b'3', &["SIN"]),
            "sie" => (b'3', &["SIN", "PLU"]),
            _ => return false,
        };
        // Aussage mit vorangestelltem Verb und Partikel nach dem Subjekt („Sind wir auch nicht.“): keine Frage. Bei du, ihr,
        // jemand und niemand gilt das nicht.
        let aussage = partikel_follows
            && !matches!(
                gtext(text, seg, pron).to_lowercase().as_str(),
                "du" | "ihr" | "jemand" | "niemand"
            );
        !aussage
            && ctx
                .lex
                .analyze(gtext(text, seg, k), true, ctx.region)
                .candidates
                .iter()
                .any(|c| {
                    tags::finite(&c.tag)
                        .is_some_and(|f| f.person == person && numbers.contains(&f.number))
                })
    };
    if fits_pronomen(w0, w1) {
        return true;
    }
    INTERROGATIVES.contains(&gtext(text, seg, w0).to_lowercase().as_str())
        && finit(w1, false)
        && subjekt(w2)
}

/// Komma an der schließenden Anführung g (globaler Tokenindex): RK-E-095 (Komma innerhalb des Schlusszeichens vor
/// Begleitsatz), RK-E-097 (Begleitsatz nach Rede klein) und RK-E-098 (Handlungssatz nach Komma, H). Nur moderne Schreibung.
fn komma_in_anfuehrung(ctx: &mut Ctx, seg: &Segmentation, g: usize, modern: bool) {
    if !modern || g == 0 {
        return;
    }
    let text = ctx.text;
    // RK-E-095: `„Das ist gut,“ sagte sie.` – das Komma gehört hinter das Anführungszeichen. Einwortzitate („Ja,“) sind mehrdeutig (Fixture M3-0006-M02).
    if gpunkt(text, seg, g - 1, &[","]) && gdirekt(seg, g - 1) && quotation_words(text, seg, g) >= 2
    {
        if let Some(n) = gnext(seg, g) {
            if gwort(seg, n) && SPRECHVERB.contains(&gtext(text, seg, n).to_lowercase().as_str()) {
                let tok_komma = seg.tokens[g - 1];
                let tok_quote = seg.tokens[g];
                let repl = format!("{}{}", gtext(text, seg, g), gtext(text, seg, g - 1));
                let ev_ = vec![
                    ev("anchor", gtext(text, seg, g - 1)),
                    ev("verb", gtext(text, seg, n)),
                    ev("expected", "comma-after-quote"),
                    ev("structure", "carrier-after-quote"),
                ];
                report(
                    ctx,
                    ID_KOMMA_0013,
                    tok_komma.start,
                    tok_quote.end,
                    replacement(&repl, EditSafety::SingleToken),
                    NO_INSERTION,
                    KONF_SICHER,
                    Kind::Error,
                    ev_,
                );
            }
        }
    }
    // Komma direkt nach der Anführung, danach ein großgeschriebener Begleitsatz (RK-E-097) oder Handlungssatz (RK-E-098).
    if gdirekt(seg, g) && gpunkt(text, seg, g + 1, &[","]) {
        if let Some(n) = gnext(seg, g + 1) {
            if gwort(seg, n) && gbeginnt_gross(text, seg, n) {
                let wort = gtext(text, seg, n).to_lowercase();
                if SPRECHVERB.contains(&wort.as_str()) {
                    let tok = seg.tokens[n];
                    let klein_word = lowercase_first(gtext(text, seg, n));
                    let ev_ = vec![
                        ev("anchor", gtext(text, seg, n)),
                        ev("verb", gtext(text, seg, n)),
                        ev("expected", "lowercase-carrier"),
                    ];
                    report(
                        ctx,
                        ID_KOMMA_0014,
                        tok.start,
                        tok.end,
                        replacement(&klein_word, EditSafety::SingleToken),
                        NO_INSERTION,
                        KONF_SICHER,
                        Kind::Error,
                        ev_,
                    );
                } else if ["sie", "er", "es", "ich", "wir", "du", "ihr", "man"]
                    .contains(&wort.as_str())
                {
                    // RK-E-098 (H): `„Komm!“, Sie lachte.` – der Handlungssatz beginnt groß; Hinweis, kein Fehler.
                    let tok = seg.tokens[n];
                    let ev_ = vec![
                        ev("anchor", gtext(text, seg, n)),
                        ev("structure", "new-sentence-after-quote"),
                    ];
                    report(
                        ctx,
                        ID_HINWEIS_0011,
                        tok.start,
                        tok.end,
                        Vec::new(),
                        NO_INSERTION,
                        KONF_HINWEIS,
                        Kind::Hint,
                        ev_,
                    );
                }
            }
        }
    }
}

/// Wortzitat mit Schlusspunkt im Zitat (RK-E-099, H), satzlokal: der Punkt steht vor der schließenden Anführung k.
fn closing_rede_h(ctx: &mut Ctx, s: &Sicht, k: usize, modern: bool) {
    if !modern || k == 0 {
        return;
    }
    if is_point(s, k - 1, &["."]) && direct(s, k - 1) && wortzitat_eingebettet(s, k) {
        let tok = &s.toks[k - 1];
        let ev_ = vec![ev("anchor", "."), ev("structure", "quote-inside-sentence")];
        report(
            ctx,
            ID_HINWEIS_0012,
            tok.start,
            tok.end,
            Vec::new(),
            NO_INSERTION,
            KONF_HINWEIS,
            Kind::Hint,
            ev_,
        );
    }
}

/// Wortzitat: das Zitat (von der öffnenden Anführung bis k) steht im Satz nach einem Wort, hat höchstens drei Wörter
/// und kein finites Verb (RK-E-099).
fn wortzitat_eingebettet(s: &Sicht, k: usize) -> bool {
    let mut j = k;
    let mut woerter = 0usize;
    let mut finit = false;
    while j > 0 {
        j -= 1;
        let x = &s.toks[j];
        if x.kind == TokenKind::BlockBreak {
            return false;
        }
        if x.kind == TokenKind::Punct && OEFFNEND.contains(&x.text) {
            // P6a (Beurteilung HINWEIS-0012): nur die öffnende Anführung derselben Art gehört zum schließenden Zeichen k; ein inneres
            // Einzelzitat („‚Dorf‘“) innerhalb einer doppelten Rede ist kein Wortzitat zum Schlusspunkt davor.
            let closing = s.toks.get(k).map_or("", |t| t.text);
            let fits = match closing {
                "“" | "”" | "\"" => matches!(x.text, "„" | "»"),
                "’" | "‘" => x.text == "‚",
                _ => true,
            };
            if !fits {
                continue;
            }
            let Some(vor) = (0..j).rev().find(|&m| s.toks[m].kind != TokenKind::Space) else {
                return false;
            };
            return is_word(s, vor) && (1..=3).contains(&woerter) && !finit;
        }
        if x.kind == TokenKind::Word {
            woerter += 1;
            if s.wort(j).is_some_and(|w| clearly_finite(w)) {
                finit = true;
            }
        }
    }
    false
}

/// Anzahl der Wörter zwischen der öffnenden Anführung und dem schließenden Zeichen g (höchstens 20 Tokens rückwärts).
fn quotation_words(text: &str, seg: &Segmentation, g: usize) -> usize {
    let mut woerter = 0usize;
    for j in (g.saturating_sub(20)..g).rev() {
        if gpunkt(text, seg, j, &["„"]) {
            break;
        }
        if gwort(seg, j) {
            woerter += 1;
        }
    }
    woerter
}

/// Erster Buchstabe kleingeschrieben (für Begleitsatz-Verben nach Komma, RK-E-097).
fn lowercase_first(w: &str) -> String {
    let mut c = w.chars();
    match c.next() {
        Some(f) => f.to_lowercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// Erster Buchstabe großgeschrieben (Verschmelzungen am Satzanfang, RK-E-114).
fn uppercase_first(w: &str) -> String {
    let mut c = w.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => String::new(),
    }
}

/// Satzzeichenkombinationen, Auslassung und Typografie, token-basiert (je Token eine Prüfung).
fn kombinationen(ctx: &mut Ctx, s: &Sicht, modern: bool) {
    let n = s.toks.len();
    let mut k = 0usize;
    while k < n {
        // RK-E-120: vier und mehr Punkte ohne Leerraum (`....`) → genau eine Auslassung `…`; drei Punkte: RK-E-122 (O).
        if is_point(s, k, &["."]) {
            let mut e = k;
            while is_point(s, e + 1, &["."]) && direct(s, e) {
                e += 1;
            }
            let length = e - k + 1;
            if length >= 4 && modern {
                let ev_ = vec![
                    ev("anchor", &".".repeat(length)),
                    ev("expected", "ellipsis"),
                ];
                // P6 (E-034): Eine direkt an ein Wort angeschlossene Auslassung wird mit Leerraum abgesetzt („Wort …“).
                let direct_word =
                    k >= 1 && is_word(s, k - 1) && s.toks[k - 1].end == s.toks[k].start;
                let mut two = replacement("…", EditSafety::SingleToken);
                if direct_word {
                    two.push(Replacement {
                        value: " …".to_string(),
                        safety: EditSafety::SingleToken,
                    });
                }
                two.push(Replacement {
                    value: "...".to_string(),
                    safety: EditSafety::SingleToken,
                });
                report(
                    ctx,
                    ID_ZEICHEN_0024,
                    s.toks[k].start,
                    s.toks[e].end,
                    two,
                    NO_INSERTION,
                    KONF_SICHER,
                    Kind::Error,
                    ev_,
                );
            } else if length == 3 && modern {
                // RK-E-122 (O): drei Punkte sind zulässig, „…“ ist die Empfehlung. Wortteil davor (RK-E-121, M) entfällt.
                let before_word =
                    k >= 1 && is_word(s, k - 1) && s.toks[k - 1].end == s.toks[k].start;
                if !before_word {
                    let ev_ = vec![ev("anchor", "..."), ev("expected", "ellipsis-char")];
                    report(
                        ctx,
                        ID_ZEICHEN_0031,
                        s.toks[k].start,
                        s.toks[e].end,
                        replacement("…", EditSafety::SingleToken),
                        NO_INSERTION,
                        KONF_HINWEIS,
                        Kind::Option,
                        ev_,
                    );
                }
            }
            if length >= 2 {
                k = e + 1;
                continue;
            }
        }
        // RK-E-120: `….` – Auslassung mit Satzpunkt → genau eine Auslassung.
        if t(s, k) == "…"
            && s.toks[k].kind == TokenKind::Punct
            && direct(s, k)
            && is_point(s, k + 1, &["."])
            && modern
        {
            let ev_ = vec![ev("anchor", "…."), ev("expected", "ellipsis-only")];
            report(
                ctx,
                ID_ZEICHEN_0024,
                s.toks[k].start,
                s.toks[k + 1].end,
                replacement("…", EditSafety::SingleToken),
                NO_INSERTION,
                KONF_SICHER,
                Kind::Error,
                ev_,
            );
            k += 2;
            continue;
        }
        // RK-E-013: unzulässige Satzzeichenkombinationen (`.?`, `,.`, `;.`, `:.`, `?.`, `!.`, `;,`); `.,` nur ohne Abkürzung.
        if s.toks[k].kind == TokenKind::Punct
            && direct(s, k)
            && is_point(s, k + 1, &[".", "?", ",", ";", ":", "!"])
            && modern
        {
            let (a, b) = (t(s, k), t(s, k + 1));
            let abkuerzung = a == "."
                && k >= 1
                && ((s.toks[k - 1].kind == TokenKind::Word
                    && (s.toks[k - 1].flags & token_flags::ABBREVIATION) != 0)
                    || s.toks[k - 1].kind == TokenKind::Number);
            let forbidden = matches!(
                (a, b),
                (".", "?")
                    | (",", ".")
                    | (";", ".")
                    | (":", ".")
                    | ("?", ".")
                    | ("!", ".")
                    | (";", ",")
            ) && !abkuerzung;
            if forbidden || (a == "." && b == "," && !abkuerzung) {
                let ev_ = vec![ev("anchor", &format!("{a}{b}")), ev("expected", "one-mark")];
                report(
                    ctx,
                    ID_ZEICHEN_0022,
                    s.toks[k].start,
                    s.toks[k + 1].end,
                    replacement(b, EditSafety::SingleToken),
                    NO_INSERTION,
                    KONF_SICHER,
                    Kind::Error,
                    ev_,
                );
                k += 2;
                continue;
            }
        }
        // RK-E-084 (O): Geviertstrich im deutschen Text → Halbgeviertstrich.
        // Abbruch-Gedankenstrich an einer Anführung oder am Satzende ist übliche Typografie (kein Befund).
        let abort = k + 1 >= n
            || is_point(s, k + 1, &["“", "”", "»", "›", ".", "!", "?", ","])
            || (k >= 1 && is_point(s, k - 1, &["„", "»", "‚"]));
        if t(s, k) == "—" && s.toks[k].kind == TokenKind::Punct && modern && !abort {
            let ev_ = vec![ev("anchor", "—"), ev("expected", "en-dash")];
            report(
                ctx,
                ID_ZEICHEN_0032,
                s.toks[k].start,
                s.toks[k].end,
                replacement("–", EditSafety::SingleToken),
                NO_INSERTION,
                KONF_HINWEIS,
                Kind::Option,
                ev_,
            );
        }
        // RK-E-083 (O): Bindestrich zwischen zwei Zahlen ohne Leerraum als Streckenstrich (`10-12`).
        if s.toks[k].kind == TokenKind::Number
            && modern
            && direct(s, k)
            && is_point(s, k + 1, &["-"])
            && direct(s, k + 1)
            && s.toks
                .get(k + 2)
                .is_some_and(|x| x.kind == TokenKind::Number)
        {
            let vor_wort = k >= 1 && is_word(s, k - 1) && s.toks[k - 1].end == s.toks[k].start;
            let sequence_word = s
                .toks
                .get(k + 3)
                .is_some_and(|x| x.kind == TokenKind::Word && x.start == s.toks[k + 2].end);
            let sequence_dash = is_point(s, k + 3, &["-", "/"]) && direct(s, k + 2);
            let chain = k >= 2 && is_point(s, k - 1, &["-"]) && direct(s, k - 1);
            if !vor_wort && !sequence_word && !sequence_dash && !chain {
                let ev_ = vec![ev("anchor", "-"), ev("expected", "en-dash-range")];
                report(
                    ctx,
                    ID_ZEICHEN_0033,
                    s.toks[k + 1].start,
                    s.toks[k + 1].end,
                    replacement("–", EditSafety::SingleToken),
                    NO_INSERTION,
                    KONF_HINWEIS,
                    Kind::Option,
                    ev_,
                );
            }
        }
        // RK-E-092 (O): gerades Anführungszeichen im deutschen Text → „…“ bzw. “.
        if t(s, k) == "\"" && s.toks[k].kind == TokenKind::Punct && modern {
            let zoll = k >= 1 && s.toks[k - 1].kind == TokenKind::Number && direct(s, k - 1);
            let opening = (k == 0
                || matches!(
                    s.toks[k - 1].kind,
                    TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak
                ))
                && direct(s, k)
                && s.toks.get(k + 1).is_some_and(|x| x.kind == TokenKind::Word);
            if !zoll {
                let repl = if opening { "„" } else { "“" };
                let ev_ = vec![ev("anchor", "\""), ev("expected", "german-quote")];
                report(
                    ctx,
                    ID_ZEICHEN_0030,
                    s.toks[k].start,
                    s.toks[k].end,
                    replacement(repl, EditSafety::SingleToken),
                    NO_INSERTION,
                    KONF_HINWEIS,
                    Kind::Option,
                    ev_,
                );
            }
        }
        // RK-E-101 (E): Leerraum innen bei der Anführung: nach „ oder vor dem schließenden Zeichen.
        if modern
            && t(s, k) == "„"
            && s.toks[k].kind == TokenKind::Punct
            && s.toks
                .get(k + 1)
                .is_some_and(|x| x.kind == TokenKind::Space)
        {
            let ev_ = vec![ev("anchor", "„ "), ev("expected", "no-space-inside-quote")];
            report(
                ctx,
                ID_ZEICHEN_0023,
                s.toks[k + 1].start,
                s.toks[k + 1].end,
                replacement("", EditSafety::SingleToken),
                NO_INSERTION,
                KONF_SICHER,
                Kind::Error,
                ev_,
            );
        }
        // F5c (version 2): a mark in opening position (white space before it, a word, a number or an opening mark directly
        // behind it) opens a quotation, so the space before it is the ordinary space between words (RW 2024 § 79).
        if modern
            && ["“", "”", "«"].contains(&t(s, k))
            && s.toks[k].kind == TokenKind::Punct
            && k >= 1
            && s.toks[k - 1].kind == TokenKind::Space
            && !stands_opening(ctx.text, s, k)
        {
            let ev_ = vec![ev("anchor", " “"), ev("expected", "no-space-inside-quote")];
            report(
                ctx,
                ID_ZEICHEN_0023,
                s.toks[k - 1].start,
                s.toks[k - 1].end,
                replacement("", EditSafety::SingleToken),
                NO_INSERTION,
                KONF_SICHER,
                Kind::Error,
                ev_,
            );
        }
        // RK-E-117 (O): gerader Apostroph nach einem Wort (`Hans'`, `hab'`) als Satzzeichen-Token; typografisch ist ’.
        if modern
            && t(s, k) == "'"
            && s.toks[k].kind == TokenKind::Punct
            && k >= 1
            && s.toks[k - 1].kind == TokenKind::Word
            && direct(s, k - 1)
        {
            let ev_ = vec![ev("anchor", "'"), ev("expected", "typographic-apostrophe")];
            report(
                ctx,
                ID_ZEICHEN_0034,
                s.toks[k].start,
                s.toks[k].end,
                replacement("’", EditSafety::SingleToken),
                NO_INSERTION,
                KONF_HINWEIS,
                Kind::Option,
                ev_,
            );
        }
        k += 1;
    }
}

/// Apostroph bei Genitiv, Plural und Verschmelzung (RK-E-110, -111, -113, -114). Nur moderne Schreibung.
fn apostroph(ctx: &mut Ctx, s: &Sicht, modern: bool) {
    if !modern {
        return;
    }
    for k in 0..s.toks.len() {
        if !is_word(s, k) {
            continue;
        }
        let txt = t(s, k);
        if !txt.contains('’') && !txt.contains('\'') {
            continue;
        }
        let klein_txt = txt.to_lowercase();
        // RK-E-114: Verschmelzung aus Präposition und Artikel mit Apostroph (`in’s`, `unter’m`).
        if let Some((_, form)) = VERSCHMELZUNG.iter().find(|(f, _)| *f == klein_txt) {
            if s.rede_or_mention() {
                continue;
            }
            let replacement_form = if gross(s, k) {
                uppercase_first(form)
            } else {
                form.to_string()
            };
            let ev_ = vec![
                ev("anchor", txt),
                ev("expected", form),
                ev("structure", "contraction"),
            ];
            report(
                ctx,
                ID_ZEICHEN_0028,
                s.toks[k].start,
                s.toks[k].end,
                replacement(&replacement_form, EditSafety::SingleToken),
                NO_INSERTION,
                KONF_SICHER,
                Kind::Error,
                ev_,
            );
            continue;
        }
        let Some(stem) = genitiv_stem(txt) else {
            continue;
        };
        let Some(erster) = stem.chars().next() else {
            continue;
        };
        let ends_s = stem.ends_with(['s', 'ß', 'x', 'z']);
        let laenge = stem.chars().count();
        // RK-E-113: Genitiv von Namen auf s, ß, x, z verlangt den Apostroph nach dem Namen (`Hans’`, `Marx’`).
        if erster.is_uppercase()
            && ends_s
            && laenge >= 2
            && !stem_is_nomen(ctx, s.toks[k].start, stem.len())
        {
            let ev_ = vec![
                ev("anchor", txt),
                ev("expected", "name-apostrophe"),
                ev("structure", "genitive-name"),
            ];
            report(
                ctx,
                ID_ZEICHEN_0027,
                s.toks[k].start,
                s.toks[k].end,
                replacement(&format!("{stem}’"), EditSafety::SingleToken),
                NO_INSERTION,
                KONF_SICHER,
                Kind::Error,
                ev_,
            );
            continue;
        }
        if ends_s || laenge < 2 || stem_no_nomen(ctx, s.toks[k].start, stem.len()) {
            continue;
        }
        let Some(vor) = s.before(k) else { continue };
        if !is_word(s, vor) {
            continue;
        }
        let before_klein = klein(s, vor);
        // RK-E-111: Genitiv-s bei Appellativen nach Genitivartikel (`des Auto’s`) – kein Apostroph.
        if erster.is_uppercase() && GENITIV_ARTIKEL.contains(&before_klein.as_str()) {
            let ev_ = vec![
                ev("anchor", txt),
                ev("expected", "no-apostrophe"),
                ev("structure", "genitive-appellative"),
            ];
            report(
                ctx,
                ID_ZEICHEN_0026,
                s.toks[k].start,
                s.toks[k].end,
                replacement(&format!("{stem}s"), EditSafety::SingleToken),
                NO_INSERTION,
                KONF_SICHER,
                Kind::Error,
                ev_,
            );
            continue;
        }
        // RK-E-110: Plural-s bei Fremdwörtern nach Pluralartikel oder Mengenwort (`die Auto’s`, `die CD’s`).
        if PLURAL_ARTIKEL.contains(&before_klein.as_str()) {
            let ev_ = vec![
                ev("anchor", txt),
                ev("expected", "no-apostrophe"),
                ev("structure", "plural-loanword"),
            ];
            report(
                ctx,
                ID_ZEICHEN_0029,
                s.toks[k].start,
                s.toks[k].end,
                replacement(&format!("{stem}s"), EditSafety::SingleToken),
                NO_INSERTION,
                KONF_HINWEIS,
                Kind::Hint,
                ev_,
            );
        }
    }
}

/// Hat der Stamm (Anfang des Wortes, `len` Bytes) eine Nomenlesart im Lexikon? Dann ist es ein Appellativ, kein Name (RK-E-113).
fn stem_is_nomen(ctx: &Ctx, start: u32, len: usize) -> bool {
    let tok = Token {
        kind: TokenKind::Word,
        start,
        end: start + len as u32,
        flags: 0,
    };
    match analyze(ctx.text, &tok, false, ctx.lex, ctx.region) {
        Some(w) => !w.declared && w.an.iter().any(|a| a.tag.starts_with("SUB")),
        None => false,
    }
}

/// Ist der Stamm im Lexikon bekannt und hat keine Nomenlesart (z. B. „hat’s“, „wird’s“)? Dann keine Apostrophregel.
fn stem_no_nomen(ctx: &Ctx, start: u32, len: usize) -> bool {
    let tok = Token {
        kind: TokenKind::Word,
        start,
        end: start + len as u32,
        flags: 0,
    };
    match analyze(ctx.text, &tok, false, ctx.lex, ctx.region) {
        Some(w) => {
            !w.an.is_empty()
                && !w
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB") || a.tag.starts_with("EIG"))
        }
        None => false,
    }
}

/// Stamm eines Wortes mit Genitiv- oder Pluralapostroph („Hans’s“ → „Hans“, „Auto’s“ → „Auto“); nur ’s und 's.
fn genitiv_stem(text: &str) -> Option<&str> {
    let stamm = text
        .strip_suffix("’s")
        .or_else(|| text.strip_suffix("'s"))?;
    if stamm.is_empty() || stamm.contains('’') || stamm.contains('\'') {
        return None;
    }
    Some(stamm)
}

/// Gehäufte Satzzeichen `!!!`, `???`, `?!?` außerhalb der Rede (RK-E-012, Stil).
fn gehaeufte_zeichen(ctx: &mut Ctx, s: &Sicht, rede: bool) {
    if rede {
        return;
    }
    let mut k = 0usize;
    while k < s.toks.len() {
        if is_point(s, k, &["!", "?"]) {
            let mut e = k;
            while is_point(s, e + 1, &["!", "?"]) && direct(s, e) {
                e += 1;
            }
            let laenge = e - k + 1;
            if laenge >= 3 {
                let ev_ = vec![
                    ev("anchor", &t(s, k).repeat(laenge)),
                    ev("expected", "single-mark"),
                ];
                report(
                    ctx,
                    ID_STIL_0028,
                    s.toks[k].start,
                    s.toks[e].end,
                    replacement(t(s, k), EditSafety::SingleToken),
                    NO_INSERTION,
                    KONF_HINWEIS,
                    Kind::Style,
                    ev_,
                );
            }
            k = e + 1;
            continue;
        }
        k += 1;
    }
}

/// Satzzeichen am Absatzanfang (RK-E-125): das Zeichen gehört an das Ende der vorigen Zeile (nur Vorschlag).
fn absatzanfang(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, s: &Sicht) {
    let Some(f) = first(s) else { return };
    if !is_point(s, f, &[",", ";", ":", "."]) {
        return;
    }
    let tok_start = satz.tok_start as usize;
    let davor = (0..tok_start)
        .rev()
        .find(|&j| seg.tokens[j].kind != TokenKind::Space);
    let paragraph = match davor {
        None => true,
        Some(j) => seg.tokens[j].kind == TokenKind::BlockBreak,
    };
    if !paragraph {
        return;
    }
    let ev_ = vec![ev("anchor", t(s, f)), ev("expected", "previous-line")];
    report(
        ctx,
        ID_ZEICHEN_0025,
        s.toks[f].start,
        s.toks[f].end,
        replacement("", EditSafety::SuggestOnly),
        NO_INSERTION,
        KONF_HINWEIS,
        Kind::Hint,
        ev_,
    );
}

/// Indirekter Fragesatz mit Fragezeichen in einem Aussagesatz (RK-E-010, außerhalb der Rede). Ein Satz, der mit einem
/// Fragewort oder finiten Verb beginnt, ist eine Frage im Ganzen und bleibt ohne Befund.
fn fragezeichen_indirekt(ctx: &mut Ctx, s: &Sicht, modern: bool, rede: bool) {
    if !modern || rede {
        return;
    }
    let Some(f) = first(s) else { return };
    let Some(ende) = s.last() else { return };
    if !is_point(s, ende, &["?"]) || !is_word(s, f) {
        return;
    }
    // Verberst („Wissen Sie, wer …?“, „Weiß er, wo …?“) und Verbzweit mit „du/ihr“ („Du weißt, wie …?“) sind Fragen im
    // Ganzen; der Katalog nennt diesen Fall als Ausnahme („Weißt du, ob …?“, RK-E-010). Kein Befund.
    let verberst = s
        .wort(f)
        .is_some_and(|w| w.any_finite() && w.has_tag(|t| t.starts_with("VER")));
    if FRAGEWORT.contains(&klein(s, f).as_str())
        || klein(s, f) == "ob"
        || verberst
        || s.wort(f).is_none_or(|w| clearly_finite(w))
    {
        return;
    }
    // Ein finites Matrixverb des Fragens oder Wissens muss vorausgehen (sonst ist der Satz eine Frage im Ganzen).
    let Some(m) = (f..ende).find(|&m| {
        is_word(s, m)
            && s.wort(m).is_some_and(|w| {
                w.any_finite()
                    && w.an
                        .iter()
                        .any(|a| a.tag.starts_with("VER") && MATRIX_FRAGE.contains(&&*a.lemma))
            })
    }) else {
        return;
    };
    // Umgekehrte Frageform nach dem Matrixverb („oder wissen Sie noch, wie …?“) bzw. Anrede mit du/ihr: Frage im Ganzen.
    if s.afterwards(m)
        .is_some_and(|n| ["sie", "du", "ihr", "wir"].contains(&klein(s, n).as_str()))
        || ["du", "ihr"].contains(&klein(s, f).as_str())
    {
        return;
    }
    for k in f + 1..ende {
        if !is_word(s, k) || !(klein(s, k) == "ob" || FRAGEWORT.contains(&klein(s, k).as_str())) {
            continue;
        }
        if !s.before(k).is_some_and(|v| is_point(s, v, &[","])) {
            continue;
        }
        let last_word = (k..ende).rev().find(|&m| is_word(s, m));
        let verbfinal =
            last_word.is_some_and(|m| s.wort(m).is_some_and(|w| clearly_finite(w) && !w.declared));
        if !verbfinal {
            return;
        }
        let ev_ = vec![
            ev("anchor", t(s, k)),
            ev("expected", "period"),
            ev("structure", "indirect-question"),
        ];
        // B-E2 (Gate, Katalog RK-E-010 Ausnahmen): Zusatzprosa-Präzision unter 80 % -> Hinweis (H); außerhalb der Rede kein Fehler.
        report(
            ctx,
            ID_ZEICHEN_0021,
            s.toks[ende].start,
            s.toks[ende].end,
            replacement(".", EditSafety::SingleToken),
            NO_INSERTION,
            KONF_HINWEIS,
            Kind::Hint,
            ev_,
        );
        return;
    }
}

/// Beginnt der Teilsatz vor dem Komma k mit einer Subjunktion (Nebensatz, RK-E-037)? Rückwärts bis zum vorigen Satzzeichen.
fn teilsatz_starts_with_subjunktion(s: &Sicht, k: usize) -> bool {
    let mut j = k;
    let mut anfang: Option<usize> = None;
    while j > 0 {
        j -= 1;
        if is_point(s, j, &[",", ";", ".", "!", "?", ":"]) {
            break;
        }
        if is_word(s, j) {
            anfang = Some(j);
        }
    }
    anfang.is_some_and(|a| SUBJ_NACH_UND.contains(&klein(s, a).as_str()))
}

/// Komma-Lexik (RK-E-026, -034, -037, -038, -041, -043, -045, -056, -064, -065, -071), satzweise. Nur moderne Schreibung,
/// außer RK-E-034 und RK-E-041 (E1901 gleich laut Katalog), die auch in Epoche 1901 gelten. RK-E-071 ist im Katalog nicht
/// markiert und schweigt in 1901 (Opus 2026-10-19, Punkt 9).
fn komma_lexik(ctx: &mut Ctx, s: &Sicht, modern: bool, rede: bool) {
    if rede {
        return;
    }
    let n = s.toks.len();
    let Some(f) = first(s) else { return };
    for k in 0..n {
        // RK-E-038: Fügung als Ganzes ohne Komma (`als, ob`, `als, wenn`, `ohne, dass`, `statt, dass`, `außer, dass`).
        if modern && is_word(s, k) && direct(s, k) && is_point(s, k + 1, &[","]) {
            let w = klein(s, k);
            if let Some(b) = nach(s, k + 1) {
                let fuegung = (w == "als" && matches!(klein(s, b).as_str(), "ob" | "wenn"))
                    || (matches!(w.as_str(), "ohne" | "anstatt" | "statt" | "außer")
                        && klein(s, b) == "dass");
                if fuegung && is_word(s, b) {
                    let ev_ = vec![
                        ev("anchor", &format!("{w}, {}", klein(s, b))),
                        ev("expected", "no-comma-inside"),
                    ];
                    loesche(ctx, s, k + 1, ID_KOMMA_0015, Kind::Error, KONF_SICHER, ev_);
                }
            }
        }
        // RK-E-041: Komma nach der Subjunktion, wenn ein Subjekt folgt (`weil, er kam`).
        if is_word(s, k)
            && direct(s, k)
            && is_point(s, k + 1, &[","])
            && !gross(s, k)
            && SUBJUNKTION_NACH_KOMMA.contains(&klein(s, k).as_str())
            && k != f
        {
            if let Some(b) = nach(s, k + 1) {
                let word_b = klein(s, b);
                let eigenname = gross(s, b)
                    && s.wort(b)
                        .is_some_and(|w| w.has_tag(|x| x.starts_with("EIG")));
                if is_word(s, b) && (SUBJEKT_NACH_KOMMA.contains(&word_b.as_str()) || eigenname) {
                    let ev_ = vec![
                        ev("anchor", t(s, k)),
                        ev("expected", "no-comma-after-subjunction"),
                    ];
                    loesche(ctx, s, k + 1, ID_KOMMA_0016, Kind::Error, KONF_SICHER, ev_);
                }
            }
        }
        // RK-E-071: Semikolon vor einem Nebensatz, wenn die Gruppe davor kein Komma enthält (sonst Untergruppen).
        if modern && is_point(s, k, &[";"]) {
            if let Some(b) = nach(s, k) {
                if is_word(s, b)
                    && !gross(s, b)
                    && SUBJ_NACH_SEMIKOLON.contains(&klein(s, b).as_str())
                {
                    let mut j = k;
                    let mut komma_before = false;
                    while j > 0 {
                        j -= 1;
                        if is_point(s, j, &[";", ".", "!", "?", ":"]) {
                            break;
                        }
                        if is_point(s, j, &[","]) {
                            komma_before = true;
                        }
                    }
                    if !komma_before {
                        let ev_ = vec![
                            ev("anchor", ";"),
                            ev("expected", "comma"),
                            ev("conjunction", t(s, b)),
                        ];
                        report(
                            ctx,
                            ID_KOMMA_0017,
                            s.toks[k].start,
                            s.toks[k].end,
                            replacement(",", EditSafety::SingleToken),
                            NO_INSERTION,
                            KONF_WAHRSCHEINLICH,
                            Kind::Error,
                            ev_,
                        );
                    }
                }
            }
        }
        // RK-E-040: Vergleich mit als/wie (Komma je nach finitem Verb im Teilsatz).
        if modern {
            comparison(ctx, s, k);
        }
        // RK-E-026: kein Komma vor „usw.“ oder „etc.“ am Reihenende.
        if modern && is_point(s, k, &[","]) {
            if let Some(b) = nach(s, k) {
                if is_word(s, b)
                    && matches!(klein(s, b).as_str(), "usw" | "etc")
                    && direct(s, b)
                    && is_point(s, b + 1, &["."])
                {
                    let ev_ = vec![ev("anchor", t(s, b)), ev("expected", "no-comma-before-usw")];
                    loesche(ctx, s, k, ID_KOMMA_0025, Kind::Error, KONF_SICHER, ev_);
                }
            }
        }
        // RK-E-064: kein Komma zwischen Artikel + Adjektiv und Nomen (`ein schönes, Haus`).
        if modern && is_point(s, k, &[","]) && k >= 2 && direct(s, k - 1) {
            if let Some(b) = nach(s, k) {
                let adjektiv = is_word(s, k - 1)
                    && !gross(s, k - 1)
                    && s.wort(k - 1)
                        .is_some_and(|w| w.has_tag(|x| x.starts_with("ADJ")) && !w.declared);
                let after_artikel = s
                    .before(k - 1)
                    .is_some_and(|v| is_word(s, v) && ARTIKEL_ADJ.contains(&klein(s, v).as_str()));
                let pronomen =
                    ["Ich", "Du", "Er", "Sie", "Es", "Wir", "Ihr", "Man"].contains(&t(s, b));
                let nomen = is_word(s, b)
                    && gross(s, b)
                    && !pronomen
                    && s.wort(b)
                        .is_some_and(|w| w.has_tag(|x| x.starts_with("SUB")) && !w.declared);
                if adjektiv && after_artikel && nomen {
                    let ev_ = vec![
                        ev("anchor", t(s, k - 1)),
                        ev("expected", "no-comma-before-noun"),
                    ];
                    loesche(
                        ctx,
                        s,
                        k,
                        ID_KOMMA_0023,
                        Kind::Error,
                        KONF_WAHRSCHEINLICH,
                        ev_,
                    );
                }
            }
        }
        // RK-E-045: kein Komma bei kohärenten Verben (`scheint, zu schlafen`).
        if modern
            && is_word(s, k)
            && direct(s, k)
            && is_point(s, k + 1, &[","])
            && KOHAERENT_VERB.contains(&klein(s, k).as_str())
        {
            if let Some(b) = nach(s, k + 1) {
                if is_word(s, b) && klein(s, b) == "zu" {
                    let ev_ = vec![
                        ev("anchor", t(s, k)),
                        ev("expected", "no-comma-coherent-verb"),
                    ];
                    loesche(ctx, s, k + 1, ID_KOMMA_0022, Kind::Error, KONF_SICHER, ev_);
                }
            }
        }
        // RK-E-043: Komma vor „zu“ nach einem Nomen aus der Liste (`die Absicht, zu gehen`).
        if modern && is_word(s, k) && gross(s, k) && NOMEN_INFINITIV.contains(&klein(s, k).as_str())
        {
            let before_forbidden = s.before(k).is_some_and(|v| {
                is_word(s, v)
                    && [
                        "keine", "keinen", "keiner", "keinem", "kein", "genug", "nicht", "viel",
                        "wenig",
                    ]
                    .contains(&klein(s, v).as_str())
            });
            if let Some(z) = nach(s, k) {
                if is_word(s, z) && klein(s, z) == "zu" && !before_forbidden {
                    if let Some(inf) = nach(s, z) {
                        let infinitiv = is_word(s, inf)
                            && s.wort(inf)
                                .is_some_and(|w| w.has_tag(crate::rules::tags::ver_inf));
                        // Funktionsverbgefüge mit haben (den Mut haben zu …) und Partizipkonstruktionen davor sind kein Befund (Katalog, Gegenfall; Fixture D4B-I2-N1, M3-0007).
                        let funktionsgefuege = (0..k).any(|m| {
                            is_word(s, m)
                                && s.wort(m).is_some_and(|w| {
                                    w.an.iter()
                                        .any(|a| &*a.lemma == "haben" || a.tag.starts_with("PA2"))
                                })
                        });
                        // Vorfeld am Satzanfang („Die Angst zu scheitern …“) ist kein Befund (Stichprobe: Fehlalarme).
                        let vorfeld = s.erstes().is_some_and(|f| k <= f + 2);
                        // Paket 17R: Steht vor dem Nomen im selben Teilsatz (ohne Satzzeichen dazwischen) eine Einleitung der Infinitivgruppe
                        // (um, ohne, statt, anstatt, außer), ist das Nomen Objekt dieser Infinitivgruppe („ohne einen Plan zu haben“) und kein
                        // Bezugsnomen eines Attributs mit zu-Infinitiv; dann kein Hinweis auf ein Komma nach dem Nomen.
                        let eingeleitet = (0..k)
                            .rev()
                            .take_while(|&m| {
                                s.toks.get(m).is_some_and(|x| x.kind != TokenKind::Punct)
                            })
                            .any(|m| {
                                is_word(s, m)
                                    && matches!(
                                        klein(s, m).as_ref(),
                                        "um" | "ohne" | "statt" | "anstatt" | "außer"
                                    )
                            });
                        if infinitiv && !funktionsgefuege && !vorfeld && !eingeleitet {
                            let tok = &s.toks[k];
                            let repl = format!("{},", t(s, k));
                            let ev_ =
                                vec![ev("anchor", t(s, k)), ev("expected", "comma-before-zu")];
                            report(
                                ctx,
                                ID_KOMMA_0021,
                                tok.start,
                                tok.end,
                                replacement(&repl, EditSafety::MinimalInsert),
                                tok.end,
                                KONF_HINWEIS,
                                Kind::Hint,
                                ev_,
                            );
                        }
                    }
                }
            }
        }
        // RK-E-065: kein Komma nach dem satzeinleitenden Vorfeldadverb (`Leider, ist er krank`).
        if modern
            && k == f
            && VORFELD_ADVERB.contains(&klein(s, k).as_str())
            && direct(s, k)
            && is_point(s, k + 1, &[","])
        {
            if let Some(b) = nach(s, k + 1) {
                // QG2: Ein Schaltsatz („Hier, denke ich, ist es schön“) beginnt nach diesem Komma; es ist das öffnende Komma des Einschubs.
                let schaltsatz = schaltsatz_at(s, b);
                if is_word(s, b)
                    && s.wort(b).is_some_and(|w| clearly_finite(w) && !w.declared)
                    && !SPRECHVERB.contains(&klein(s, b).as_str())
                    && !schaltsatz
                {
                    let ev_ = vec![
                        ev("anchor", t(s, k)),
                        ev("verb", t(s, b)),
                        ev("expected", "no-comma-after-adverb"),
                    ];
                    loesche(ctx, s, k + 1, ID_KOMMA_0024, Kind::Error, KONF_SICHER, ev_);
                }
            }
        }
        // RK-E-056: Interjektion am Satzanfang ohne Komma (`Ja ich komme.`, `Nein danke.`).
        if modern && k == f && is_word(s, k) && INTERJEKTION.contains(&klein(s, k).as_str()) {
            if let Some(b) = nach(s, k) {
                if s.toks[k + 1..b].iter().all(|x| x.kind == TokenKind::Space)
                    && is_word(s, b)
                    && NACH_INTERJEKTION.contains(&klein(s, b).as_str())
                {
                    let tok = &s.toks[k];
                    let repl = format!("{},", t(s, k));
                    let ev_ = vec![
                        ev("anchor", t(s, k)),
                        ev("expected", "comma-after-interjection"),
                    ];
                    report(
                        ctx,
                        ID_KOMMA_0026,
                        tok.start,
                        tok.end,
                        replacement(&repl, EditSafety::MinimalInsert),
                        tok.end,
                        KONF_HINWEIS,
                        Kind::Hint,
                        ev_,
                    );
                }
            }
        }
        // RK-E-037: kein Komma vor „und“/„oder“ + Subjunktion zwischen gleichrangigen Nebensätzen.
        if modern
            && is_point(s, k, &[","])
            && k >= 1
            && s.wort(k - 1)
                .is_some_and(|w| clearly_finite(w) && !w.declared)
        {
            if let Some(u) = nach(s, k) {
                if is_word(s, u) && matches!(klein(s, u).as_str(), "und" | "oder") {
                    if let Some(j) = nach(s, u) {
                        if is_word(s, j)
                            && SUBJ_NACH_UND.contains(&klein(s, j).as_str())
                            && teilsatz_starts_with_subjunktion(s, k)
                        {
                            let ev_ = vec![
                                ev("anchor", t(s, k - 1)),
                                ev("expected", "no-comma-before-conjunction"),
                                ev("conjunction", t(s, j)),
                            ];
                            loesche(
                                ctx,
                                s,
                                k,
                                ID_KOMMA_0020,
                                Kind::Error,
                                KONF_WAHRSCHEINLICH,
                                ev_,
                            );
                        }
                    }
                }
            }
        }
        // RK-E-034: Komma vor dem indirekten Fragesatz (`Ich frage mich wer das war`) nach einem Matrixverb.
        let sequence_fragewort = (k + 1..(k + 6).min(n))
            .any(|m| is_word(s, m) && (t(s, m).starts_with('w') || t(s, m) == "ob"));
        if sequence_fragewort
            && is_word(s, k)
            && !gross(s, k)
            && t(s, k).len() <= 14
            && s.wort(k).is_some_and(|w| {
                !w.declared
                    && w.any_finite()
                    && w.an
                        .iter()
                        .any(|a| a.tag.starts_with("VER") && MATRIX_FRAGE.contains(&&*a.lemma))
            })
        {
            let mut j = k + 1;
            while j < n
                && (s.toks[j].kind == TokenKind::Space
                    || (is_word(s, j) && ZWISCHEN_MATRIX.contains(&klein(s, j).as_str())))
            {
                j += 1;
            }
            if j < n && is_word(s, j) && FRAGEWORT.contains(&klein(s, j).as_str()) && !gross(s, j) {
                let ende = (j..n)
                    .find(|&m| {
                        s.toks[m].kind == TokenKind::Punct
                            && matches!(
                                s.toks[m].text,
                                "." | "!" | "?" | ";" | ":" | "," | "“" | "”" | "„"
                            )
                    })
                    .unwrap_or(n);
                let letztes_wort = (j..ende).rev().find(|&m| is_word(s, m));
                let verbfinal = letztes_wort
                    .is_some_and(|m| s.wort(m).is_some_and(|w| clearly_finite(w) && !w.declared));
                // Koordination nach dem Fragewort („… oder ob …“) ist mehrdeutig und bleibt ungeprüft (Fixture M04).
                let koordination = (j..ende).any(|m| {
                    is_word(s, m) && matches!(klein(s, m).as_str(), "oder" | "und" | "sowie")
                });
                if verbfinal && !koordination && letztes_wort.is_some_and(|m| m > j) {
                    if let Some(vor) = s.before(j) {
                        if is_word(s, vor) {
                            let tok = &s.toks[vor];
                            let repl = format!("{},", t(s, vor));
                            let ev_ = vec![
                                ev("anchor", t(s, vor)),
                                ev("expected", "comma-before-question-word"),
                                ev("conjunction", t(s, j)),
                            ];
                            report(
                                ctx,
                                ID_KOMMA_0019,
                                tok.start,
                                tok.end,
                                replacement(&repl, EditSafety::MinimalInsert),
                                tok.end,
                                KONF_SICHER,
                                Kind::Error,
                                ev_,
                            );
                        }
                    }
                }
            }
        }
    }
}

/// Komparativ-Vergleich (RK-E-040). Fall A: Komparativ, danach als/wie ohne Komma und ein Teilsatz mit finitem Verb,
/// das Komma fehlt (Befund Komma davor). Fall B: Komparativ, Komma, danach als/wie ohne finites Verb, das Komma steht
/// falsch (Befund Komma löschen).
fn comparison(ctx: &mut Ctx, s: &Sicht, k: usize) {
    const KOMPARATIV: &[&str] = &[
        "größer",
        "kleiner",
        "besser",
        "schlechter",
        "mehr",
        "weniger",
        "länger",
        "kürzer",
        "früher",
        "später",
        "schneller",
        "langsamer",
        "höher",
        "niedriger",
        "stärker",
        "schwächer",
        "schöner",
        "jünger",
        "älter",
        "lieber",
        "eher",
        "weiter",
        "näher",
        "schwerer",
        "leichter",
        "wärmer",
        "kälter",
        "lauter",
        "leiser",
        "dunkler",
        "heller",
        "tiefer",
        "breiter",
    ];
    if !is_word(s, k) || gross(s, k) || t(s, k).len() > 14 || !KOMPARATIV.contains(&t(s, k)) {
        return;
    }
    // Fall A: direkt danach als/wie (nur Leerraum dazwischen).
    if let Some(a) = nach(s, k) {
        if is_word(s, a)
            && matches!(klein(s, a).as_str(), "als" | "wie")
            && s.toks[k + 1..a].iter().all(|x| x.kind == TokenKind::Space)
        {
            let ende = (a + 1..s.toks.len())
                .find(|&m| {
                    s.toks[m].kind == TokenKind::Punct
                        && matches!(
                            s.toks[m].text,
                            "." | "!" | "?" | ";" | ":" | "," | "“" | "”" | "„" | ")"
                        )
                })
                .unwrap_or(s.toks.len());
            let first_word = (a + 1..ende).find(|&m| is_word(s, m));
            let finit = (a + 1..ende).any(|m| {
                is_word(s, m) && s.wort(m).is_some_and(|w| clearly_finite(w) && !w.declared)
            });
            // Vergleichsteil mit Personalpronomen oder Eigenname als Subjekt (sicherer Nebensatz, RK-E-040).
            let subjekt = first_word.is_some_and(|m| {
                ["ich", "du", "er", "sie", "es", "wir", "ihr", "man"]
                    .contains(&klein(s, m).as_str())
                    || (gross(s, m)
                        && s.wort(m)
                            .is_some_and(|w| w.has_tag(|x| x.starts_with("EIG"))))
            });
            if finit && subjekt {
                let tok = &s.toks[k];
                let repl = format!("{},", t(s, k));
                let ev_ = vec![
                    ev("anchor", t(s, k)),
                    ev("conjunction", t(s, a)),
                    ev("expected", "comma-before-clause"),
                ];
                report(
                    ctx,
                    ID_KOMMA_0018,
                    tok.start,
                    tok.end,
                    replacement(&repl, EditSafety::MinimalInsert),
                    tok.end,
                    KONF_WAHRSCHEINLICH,
                    Kind::Error,
                    ev_,
                );
                return;
            }
        }
    }
    // Fall B: Komma direkt nach dem Komparativ, danach als/wie, und kein finites Verb im Vergleichsteil.
    // P6a (Beurteilung KOMMA-0018, „lauter, schneller, wie ein Feuer“): steht vor dem Komparativ bereits ein Komma, ist das
    // Komma nach dem Komparativ Teil einer Reihung von Adjektiven; kein Befund.
    let reihung = (0..k)
        .rev()
        .find(|&m| s.toks[m].kind != TokenKind::Space)
        .is_some_and(|m| is_point(s, m, &[","]));
    if !reihung && direct(s, k) && is_point(s, k + 1, &[","]) {
        if let Some(a) = nach(s, k + 1) {
            if is_word(s, a) && matches!(klein(s, a).as_str(), "als" | "wie") {
                let ende = (a + 1..s.toks.len())
                    .find(|&m| {
                        s.toks[m].kind == TokenKind::Punct
                            && matches!(
                                s.toks[m].text,
                                "." | "!" | "?" | ";" | ":" | "," | "“" | "”" | "„" | ")"
                            )
                    })
                    .unwrap_or(s.toks.len());
                // Ohne Komma nur, wenn keine finite Lesart im Vergleichsteil vorliegt (auch mehrdeutige Formen zählen).
                let finit = (a + 1..ende).any(|m| {
                    is_word(s, m) && s.wort(m).is_some_and(|w| w.any_finite() && !w.declared)
                });
                if !finit && comparison_part_ends(s, ende) {
                    let ev_ = vec![
                        ev("anchor", t(s, k)),
                        ev("conjunction", t(s, a)),
                        ev("expected", "no-comma-without-clause"),
                    ];
                    // QG5 M2 (Version 2): Die Aussage „kein finites Verb im Vergleichsteil“ hängt an Wörtern, die ein Verb verdecken können:
                    // großgeschrieben mitten im Satz (ein großgeschriebenes Verb liest sich als Nomen) oder ohne Lesart (Tippfehler).
                    // Sie stehen als verwandte Stellen im Befund; trägt eines einen Rechtschreibbefund, ist das Komma ein Folgefehler.
                    let related: Vec<(u32, u32)> = (a + 1..ende)
                        .filter(|&m| is_word(s, m))
                        .filter_map(|m| s.wort(m))
                        .filter(|w| w.first_upper() || w.an.is_empty())
                        .take(4)
                        .map(|w| (w.start, w.end))
                        .collect();
                    // QG5 R1-1: the verdict rests on the reading of these words (evidence key "reading").
                    let mut ev_ = ev_;
                    if !related.is_empty() {
                        ev_.push(ev("reading", "related"));
                    }
                    if let Some(tok) = s.toks.get(k + 1) {
                        report_related(
                            ctx,
                            ID_KOMMA_0018,
                            (tok.start, tok.end),
                            replacement("", EditSafety::SingleToken),
                            NO_INSERTION,
                            KONF_HINWEIS,
                            Kind::Hint,
                            ev_,
                            related,
                        );
                    }
                }
            }
        }
    }
}

/// F14-K (OG-DE-KOMMA-0018 version 4, case B): the comparison part ends at token `ende` of the view where the hint may stand: at `.`, `!`,
/// `?`, `;`, `:` or `)`, or at a comma that no relative pronoun, question word or noun group follows (group_behind_comma). There the part is
/// a group set off on both sides, or a comparative clause follows whose verb stands behind an insertion, and the comma is right (RW 2024
/// § 72 E1, E3; § 73 E1). At a quotation mark and where the view ends without a mark: no hint. O(1).
fn comparison_part_ends(s: &Sicht, ende: usize) -> bool {
    match s.toks.get(ende).map(|x| x.text) {
        Some("." | "!" | "?" | ";" | ":" | ")") => true,
        Some(",") => !nach(s, ende).is_some_and(|m| group_behind_comma(s, m)),
        _ => false,
    }
}

/// F14-K: the word at token m behind the closing comma of a comparison part opens a relative clause (der, die, das, dem, den, deren,
/// dessen, denen, welch-), a question-word clause (FRAGEWORT) or a noun group (a reading ART, PRO:DEM, PRO:IND, PRO:POS, SUB or EIG, or a
/// capitalised word), and it is no coordinator and has no finite reading (an inserted remark such as „glaube ich“ keeps the hint). O(K).
fn group_behind_comma(s: &Sicht, m: usize) -> bool {
    if !is_word(s, m) {
        return false;
    }
    let lower = klein(s, m);
    let word = s.wort(m);
    if CLAUSE_COORDINATORS.contains(&lower.as_str()) || word.is_some_and(|w| w.any_finite()) {
        return false;
    }
    relative_pronoun(&lower)
        || FRAGEWORT.contains(&lower.as_str())
        || word.is_some_and(|w| {
            w.has_tag(|t| {
                tags::any_prefix(t, &["ART", "PRO:DEM", "PRO:IND", "PRO:POS", "SUB", "EIG"])
            })
        })
        || gross(s, m)
}
