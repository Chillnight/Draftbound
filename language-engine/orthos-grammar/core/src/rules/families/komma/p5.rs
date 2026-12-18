// W7-GrammatikEngine RK24 P5 NEBENSATZ (Katalog GRAM-G3-006, -007, -008, -009, -011, -019, -021, -024, -025), vorbehaltlich C0.
// Grundsatz wie 17R: gebaut wird das Konstrukt, nicht der Satz. Keine Wort- und Satzausnahmen; geschlossene Klassen sind nur Funktionswörter
// (Subjunktionen, Konjunktionen, Pronomen, Fragewörter). Bei unklarer Lesart entsteht höchstens ein wahrscheinlicher Fehler (E?) mit dem
// Vorschlag an der wahrscheinlichsten Stelle, nie ein sicherer. Gesprochene Sprache der Figur (DIREKTE-REDE-LEITFADEN § 3): weil/obwohl mit
// Verbzweit in der Rede, Umgangssprache und Elision (unbekannte oder elidierte Wörter im Teilsatz) lösen keinen Befund aus.
// OG-DE-STELLUNG-0010 (G3-006/-007/-008/-009): Nebensatz mit Subjunktion, das finite Verb steht nicht am Ende (dass, wenn, ob, falls, nachdem, …;
//   weil/obwohl nur im Erzähltext als E?). Erweiterung von STELLUNG-0003 auf Rede, Vorfeldwort nach der Subjunktion („weil draußen regnete es“,
//   „obwohl ihr war zum Weinen zumute“) und Nachfeld mit Präpositionalgruppe (E?).
// OG-DE-STELLUNG-0011 (G3-024): denn-Satz mit Verbletztstellung („denn ich nichts gesehen habe“): denn ordnet bei, das Finitum steht an zweiter Stelle.
// OG-DE-STELLUNG-0012 (G3-019): indirekter Fragesatz mit Verbzweitstellung („ob liebt er sie noch“, „wo waren Sie gestern“): Verbletztstellung (E?).
// OG-DE-STELLUNG-0013 (G3-025): Konzessivsatz am Satzanfang und „aber/doch“ im Hauptsatz („Obwohl es regnet, aber wir gehen“): doppelte Gegensatzmarkierung (E?).
// OG-DE-STELLUNG-0014 (G3-021): damit-Satz ohne finites Verb („damit die Burg zu retten“ → „um … zu“; „damit mich niemand zu stören“ → „stört“).
// OG-DE-STELLUNG-0015 (G3-021): „um“ mit finitem Nebensatz („um du das Tor öffnen kannst“ → „damit“).
// OG-DE-STELLUNG-0016 (G3-021): Infinitivgruppe mit „um“ ohne „zu“ vor dem Modalverb am Ende („um Sie informieren können“ → „informieren zu können“).
// OG-DE-KOMMA-0080 (G3-011): Relativsatz ohne beide Kommas („Der Mann der den Schlüssel hatte ist tot“).
// Komplexität je Teilsatz O(w) bzw. O(w^2) mit kleinen Konstanten.
use super::hilfe;
use super::Part;
use crate::contract::{
    Boundary, EditSafety, Kind, Replacement, Segmentation, Sentence, Token, TokenKind,
};
use crate::rules::clause::clearly_finite;
use crate::rules::families::p19a::{praeposition, pure_verb, verb_word};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

pub const ID_ST_0010: &str = "OG-DE-STELLUNG-0010";
pub const ID_ST_0011: &str = "OG-DE-STELLUNG-0011";
pub const ID_ST_0012: &str = "OG-DE-STELLUNG-0012";
pub const ID_ST_0013: &str = "OG-DE-STELLUNG-0013";
pub const ID_ST_0014: &str = "OG-DE-STELLUNG-0014";
pub const ID_ST_0015: &str = "OG-DE-STELLUNG-0015";
pub const ID_ST_0016: &str = "OG-DE-STELLUNG-0016";
pub const ID_KO_0080: &str = "OG-DE-KOMMA-0080";

/// Sicherheit (Tausendstel): 900 = sicher, 850 = wahrscheinlich (E?).
const SICHER: u16 = 900;
const WAHRSCHEINLICH: u16 = 850;
const AMBIGUOUS_CONFIDENCE: u16 = 780;

/// Subjunktionen mit sicherer Verbletztstellung (kleingeschrieben).
const STRIKT: &[&str] = &[
    "dass",
    "wenn",
    "ob",
    "falls",
    "nachdem",
    "bevor",
    "sobald",
    "solange",
    "indem",
    "obgleich",
    "ehe",
    "sodass",
    "sofern",
    "wenngleich",
    "obschon",
];
/// Subjunktionen, nach denen gesprochen Verbzweit verbreitet ist: nur im Erzähltext, nur wahrscheinlich.
const LOCKER: &[&str] = &["weil", "obwohl"];
/// Wörter, die ein Nachfeld, eine Koordination oder eine zweite Konjunktion anzeigen: kein Befund.
const NACHFELD: &[&str] = &[
    "und", "oder", "sowie", "aber", "sondern", "doch", "denn", "bzw", "als", "wie", "um", "ohne",
    "statt", "anstatt", "dass", "ob", "wenn", "weil", "obwohl", "sodass", "damit", "bis",
    "während", "seit", "da", "falls", "sobald", "solange", "obgleich",
];
/// Konjunktionen, die im Rest einer eingebetteten Frage einen weiteren Satz einleiten (ohne Adverbien wie „so“, „dann“).
const KOORD_R12: &[&str] = &[
    "und", "oder", "sowie", "aber", "sondern", "doch", "denn", "bzw", "dass", "ob", "wenn", "weil",
    "obwohl", "damit", "falls", "sobald", "solange", "obgleich", "nachdem", "bevor",
];
/// Trennbare Partikeln, die ein Verb am Satzende ergänzen können: kein Befund, wenn eine davon das letzte Wort ist.
const PARTIKELN: &[&str] = &[
    "an", "auf", "ab", "aus", "ein", "mit", "vor", "zu", "weg", "her", "hin", "nach", "zurück",
    "fest", "fort", "los", "um", "dar", "hoch", "heraus", "hinaus", "herein", "hinein", "vorbei",
    "zusammen", "statt", "teil", "bei", "durch", "frei", "voran", "weiter", "zu",
];
/// Vorfeldadverbien (geschlossene Klasse der Orts-, Zeit- und Satzadverbien), die in einem Nebensatz vor dem Subjekt stehen können, wenn das Verb zweit steht.
const VORFELD_ADV: &[&str] = &[
    "draußen",
    "drinnen",
    "dort",
    "hier",
    "jetzt",
    "heute",
    "gestern",
    "morgen",
    "dann",
    "deshalb",
    "daher",
    "deswegen",
    "plötzlich",
    "leider",
    "natürlich",
    "nie",
    "immer",
    "oft",
    "manchmal",
    "oben",
    "unten",
    "überall",
    "vorher",
    "nachher",
    "danach",
    "später",
    "zuerst",
    "damals",
    "bald",
    "nun",
    "hoffentlich",
    "vielleicht",
];
/// Dativ- und Akkusativpronomen der Personalpronomen, die als Vorfeldwort vor dem Verb stehen können.
const OBJEKT_PRON: &[&str] = &[
    "mir", "dir", "ihm", "ihr", "uns", "euch", "ihnen", "mich", "dich", "ihn",
];
/// Fragewörter, die einen indirekten Fragesatz einleiten und nicht selbst Subjekt sein können.
const FRAGEWOERTER: &[&str] = &[
    "wo", "wann", "warum", "wie", "wieso", "weshalb", "weswegen", "wohin", "woher", "womit",
    "wodurch", "wozu", "wofür", "wovon", "worauf", "woran", "worüber", "wobei", "wonach", "worin",
    "wogegen",
];
/// Wörter, die ein Subjekt „selbst/beide/alle“ nachstellen (Vorfeldkonstituente aus Pronomen und Ergänzung): kein denn-Verbletzt-Befund.
const NACHGESTELLT: &[&str] = &[
    "selbst",
    "selber",
    "beide",
    "beiden",
    "alle",
    "allein",
    "allesamt",
    "zusammen",
    "gemeinsam",
    "auch",
    "ebenfalls",
    "ebenso",
];

/// Zeigt der Text die Schreibung vor 1996 („daß“, „Thür“ …)? Die Evidenz gilt für das Dokument (rules/document.rs).
fn alte_schreibung(text: &str) -> bool {
    crate::rules::document::old_spelling(text)
}

/// Prüft einen Satz mit den Regeln des Pakets P5. Läuft am Ende aller Familienregeln (Ersatz fremder Hinweise an derselben Stelle möglich).
pub fn check(ctx: &mut Ctx, seg: &Segmentation, _satz: &Sentence, parts: &[Part]) {
    // Texte älterer Schreibung („daß“, „Thür“ …): Satzbau und Zeichensetzung der Zeit gelten, wie bei den Paketen 18/19, RK24-P1 und P3 schweigen die Regeln.
    if ctx.epoch == crate::rules::EPOCHE_1901 || alte_schreibung(ctx.text) {
        return;
    }
    // Verstext (Lied, Gedicht): Stellung und Zeichensetzung folgen dem Vers, wie bei STELLUNG-0001/-0002 kein Befund.
    let anfaenge = parts
        .iter()
        .enumerate()
        .filter(|(i, _)| {
            *i >= 1
                && matches!(
                    parts[*i - 1].boundary,
                    Boundary::Comma | Boundary::Semicolon
                )
        })
        .filter_map(|(_, t)| t.words.first());
    if crate::rules::struktur::verstext(ctx, anfaenge) {
        return;
    }
    for (ti, t) in parts.iter().enumerate() {
        if t.words.len() < 2 || line_break(ctx, t.words) {
            continue;
        }
        nebensatz(ctx, t);
        because_satz(ctx, t);
        indirekte_frage(ctx, seg, parts, ti);
        konzessiv_aber(ctx, parts, ti);
        damit_zu(ctx, t);
        um_finit(ctx, t);
        um_zu_modal(ctx, t);
    }
    relativ_ohne_kommas(ctx, parts);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Hilfen

/// Zwischen dem ersten und dem letzten Wort steht ein Zeilenumbruch (Listen, Stichpunkte): keine Prüfung.
fn line_break(ctx: &Ctx, ws: &[Wd]) -> bool {
    match (ws.first(), ws.last()) {
        (Some(a), Some(b)) => ctx
            .text
            .get(a.start as usize..b.end as usize)
            .is_some_and(|t| t.contains('\n')),
        _ => true,
    }
}

/// Das Wort ist für Regelschlüsse sicher: bekannt (mindestens eine Analyse), keine Deklaration, Abschneidung oder Elision.
fn wk(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.an.is_empty()
}

/// Wort im Rest eines Teilsatzes: bekannt oder großgeschriebener Name (Projektwort, unbekanntes Großwort); Umgangssprache (unbekanntes Kleinwort) nicht.
fn rest_word(w: &Wd) -> bool {
    !w.truncated
        && !w.elided
        && (wk(w)
            || (w.first_upper() && w.text.chars().all(|c| c.is_alphabetic() || c == '-'))
            || w.number)
}

/// Unbekanntes oder deklariertes Großwort (Eigenname, Projektwort): kann Kopf einer Nominalgruppe oder Subjekt sein.
fn name_gross(w: &Wd) -> bool {
    !w.truncated
        && !w.elided
        && w.first_upper()
        && (w.an.is_empty() || w.declared)
        && w.text.chars().count() >= 3
        && w.text.chars().all(|c| c.is_alphabetic())
}

/// Text zwischen zwei Wörtern enthält nur Buchstaben, Leerraum, Bindestrich und Apostroph (kein Satzzeichen).
fn smooth(ctx: &Ctx, from: u32, to: u32) -> bool {
    ctx.text.get(from as usize..to as usize).is_some_and(|t| {
        t.chars()
            .all(|c| c.is_alphanumeric() || c == ' ' || c == '-' || c == '\'' || c == '’')
    })
}

/// Vor dem Wort steht im Quelltext ein Komma.
fn after_komma(ctx: &Ctx, start: u32) -> bool {
    ctx.text
        .get(..start as usize)
        .is_some_and(|v| v.trim_end().ends_with(','))
}

fn koordinator(w: &Wd) -> bool {
    matches!(
        w.lower().as_ref(),
        "und" | "oder" | "aber" | "sondern" | "sowie"
    )
}

/// Kleingeschriebenes Wort mit Infinitivlesart (auch Hilfs- und Modalverben wie „sein“, „werden“): Teil einer Verbgruppe.
fn infinitiv_lesart(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("VER:INF")
            || a.tag.starts_with("VER:AUX:INF")
            || a.tag.starts_with("VER:MOD:INF")
    })
}

/// Modalverb oder Konjunktivform von „werden“ („würde“): verlangt einen Infinitiv als Ergänzung, alle finiten Lesarten stammen von diesen Verben.
fn modal_or_werden(w: &Wd) -> bool {
    let fin: Vec<_> =
        w.an.iter()
            .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
            .collect();
    !fin.is_empty()
        && fin.iter().all(|a| {
            matches!(
                &*a.lemma,
                "können" | "müssen" | "wollen" | "sollen" | "dürfen" | "mögen"
            ) || (&*a.lemma == "werden"
                && crate::rules::tags::finite(&a.tag)
                    .is_some_and(|f| f.tense == "KJ1" || f.tense == "KJ2"))
        })
}

/// Hilfs- oder Modalverb: alle finiten Lesarten stammen von haben, sein, werden oder einem Modalverb.
fn hilfs_modal(w: &Wd) -> bool {
    let fin: Vec<_> =
        w.an.iter()
            .filter(|a| crate::rules::tags::finite(&a.tag).is_some())
            .collect();
    !fin.is_empty()
        && fin.iter().all(|a| {
            matches!(
                &*a.lemma,
                "haben"
                    | "sein"
                    | "werden"
                    | "können"
                    | "müssen"
                    | "wollen"
                    | "sollen"
                    | "dürfen"
                    | "mögen"
            )
        })
}

/// Finites Verb (Wortform ohne fremde Wortart), eindeutig finit oder Hilfs-/Modalverb in einer Form, die auch Infinitiv ist.
fn fin_word(w: &Wd) -> bool {
    wk(w)
        && !w.first_upper()
        && (clearly_finite(w) && (verb_word(w) || pure_verb(w))
            || (verb_word(w) && w.any_finite() && hilfs_modal(w)))
}

/// Verbform mit finiter Lesart, auch wenn sie zugleich Infinitiv ist (steht unmittelbar beim Subjekt, das Subjekt-Verb-Paar entscheidet).
fn fin_lax(w: &Wd) -> bool {
    wk(w) && !w.first_upper() && verb_word(w) && w.any_finite()
}

/// A recognised subject: end index (exclusive), person/number pairs and a flag.
type SubjectMatch = (usize, Vec<(u8, &'static str)>, bool);

/// Person/Zahl-Paare des Subjekts ab Index `i` und Ende (exklusiv): Pronomen, „man“, „niemand/jemand“, Nominalgruppe im Nominativ, Eigenname, Projektname.
fn subjekt(ws: &[Wd], i: usize) -> Option<SubjectMatch> {
    let w = ws.get(i)?;
    if w.declared && !w.first_upper() {
        return None;
    }
    // „ihr“ ist Pronomen (2. Person Plural) oder Possessivbegleiter („ihr Bruder“): steht ein Nomen oder Adjektiv dahinter, gilt zuerst die Nominalgruppe.
    if w.text == "ihr"
        && ws
            .get(i + 1)
            .is_some_and(|n| hilfe::head(n) || name_gross(n) || hilfe::adjektiv(n))
    {
        if let Some(r) = subjekt_np(ws, i) {
            return Some(r);
        }
    }
    if !w.first_upper() || w.text == "Sie" {
        if w.text == "Sie" && wk(w) {
            return Some((i + 1, vec![(b'3', "PLU")], true));
        }
        if let Some(p) = hilfe::subjektpronomen(w) {
            return Some((i + 1, p.to_vec(), true));
        }
        match w.text {
            "man" => return Some((i + 1, vec![(b'3', "SIN")], true)),
            "niemand" | "jemand" => return Some((i + 1, vec![(b'3', "SIN")], true)),
            _ => {}
        }
    }
    if name_gross(w)
        && !w
            .an
            .iter()
            .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("VER"))
    {
        return Some((i + 1, vec![(b'3', "SIN"), (b'3', "PLU")], false));
    }
    subjekt_np(ws, i)
}

/// Begleiter einer Nominalgruppe: Artikel, Possessiv-, Demonstrativ- oder Indefinitpronomen mit Kasusangabe.
fn begleiter(w: &Wd) -> bool {
    !w.declared
        && w.an.iter().any(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS:")
                || a.tag.starts_with("PRO:DEM:")
                || a.tag.starts_with("PRO:IND:")
        })
}

/// Das Wort kann ein Genitivattribut einleiten (Begleiter mit Genitivlesart: der, des, einer, dieser …).
fn gen_start(w: &Wd) -> bool {
    begleiter(w)
        && w.an
            .iter()
            .any(|a| a.tag.split(':').take(5).any(|p| p == "GEN"))
}

/// Nominalgruppe im Nominativ: [Begleiter]? Adjektiv* Kopf (Substantiv, Eigenname oder unbekanntes Großwort).
fn subjekt_np(ws: &[Wd], i: usize) -> Option<SubjectMatch> {
    let mut k = i;
    if ws.get(k).is_some_and(begleiter) {
        k += 1;
    }
    while ws.get(k).is_some_and(|x| {
        hilfe::adjektiv(x)
            && !x.first_upper()
            && !x
                .an
                .iter()
                .any(|a| a.tag.starts_with("VER") || a.tag.starts_with("SUB:"))
    }) {
        k += 1;
    }
    let kopf = ws.get(k)?;
    if !(hilfe::head(kopf) || name_gross(kopf)) {
        return None;
    }
    let ende = k + 1;
    // Genitivattribut oder weiteres Nomen unmittelbar danach: unklare Grenze.
    if ws
        .get(ende)
        .is_some_and(|f| f.first_upper() && (hilfe::head(f) || name_gross(f)))
    {
        return None;
    }
    if hilfe::head(kopf) {
        let nom: Vec<&'static str> = hilfe::np_pairs(ws, i, ende)
            .into_iter()
            .filter(|(k, _)| *k == "NOM")
            .map(|(_, n)| n)
            .collect();
        if nom.is_empty() {
            return None;
        }
        return Some((ende, nom.into_iter().map(|n| (b'3', n)).collect(), false));
    }
    // unbekannter Kopf: Begleiter muss eine Nominativlesart haben
    if k > i && !hilfe::pairs(&ws[i]).iter().any(|(kk, _)| *kk == "NOM") {
        return None;
    }
    Some((ende, vec![(b'3', "SIN"), (b'3', "PLU")], false))
}

/// Finitum bei bereits geprüftem Subjekt: irgendeine finite Lesart, auch mit Adjektiv- oder Partizip-Homograph („liebe“, „weiß“, „verfolgte“).
fn fin_beim_subjekt(w: &Wd) -> bool {
    wk(w) && !w.first_upper() && w.any_finite() && w.an.iter().any(|a| a.tag.starts_with("VER:"))
}

/// Das Wort `ws[k]` kann das letzte Verb eines Relativsatzes sein: eindeutig finit (keine Infinitiv- oder Partizip-Lesart) oder ein Hilfs-/Modalverb hinter einem
/// Partizip/Infinitiv des Relativsatzes („entwickelt haben“); nie nach „zu“. Verbgruppen aus Infinitiv/Partizip und finitem Hilfsverb im Hauptsatz
/// („erzählt wurden“, „zu hören war“) sind kein Relativsatzende.
fn rel_end(ws: &[Wd], k: usize) -> bool {
    let w = &ws[k];
    if !wk(w)
        || w.first_upper()
        || !w.any_finite()
        || !w.an.iter().any(|a| a.tag.starts_with("VER:"))
    {
        return false;
    }
    if k > 0 && ws[k - 1].lower() == "zu" {
        return false;
    }
    if finit_clear(w) {
        // Adjektivhomograph („bereit“, „doppelt“) nur, wenn eine Präteritumform vorliegt („stand“, „trug“).
        return !w.an.iter().any(|a| a.tag.starts_with("ADJ"))
            || w.an
                .iter()
                .any(|a| crate::rules::tags::finite(&a.tag).is_some_and(|f| f.tense == "PRT"));
    }
    hilfs_modal(w)
        && k > 0
        && ws[k - 1].an.iter().any(|a| {
            a.tag.starts_with("VER:PA2") || a.tag.starts_with("PA2") || a.tag.starts_with("VER:INF")
        })
        && !ws[k - 1].first_upper()
}

/// Eindeutig finit, wobei die Adjektivhomographie (brach, stand) und die Verbzusatzlesart nicht zählen (wie in P3).
fn finit_clear(w: &Wd) -> bool {
    use crate::rules::tags;
    w.any_finite()
        && !w.an.iter().any(|a| {
            tags::nonfinite_verb(&a.tag)
                || (tags::clearly_cat(&a.tag)
                    && !a.tag.starts_with("ZUS")
                    && !a.tag.starts_with("ADJ:PRD"))
        })
}

/// Das Verb stimmt mit einem der Person/Zahl-Paare überein.
fn fits(v: &Wd, p: &[(u8, &str)]) -> bool {
    p.iter().any(|(pe, n)| hilfe::verb_with(v, *pe, n))
}

/// Befund: ersetzt [start, end) durch `ersatz`. Fremde Hinweise (Kind::Hint) an derselben Stelle werden entfernt, andere Befunde verhindern die Meldung.
fn report(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    replacement: String,
    evidence: Vec<(String, String)>,
    konf: u16,
) -> bool {
    report_with_kind(
        ctx,
        id,
        Report {
            start,
            end,
            replacements: vec![Replacement {
                value: replacement,
                safety: EditSafety::MultiToken,
            }],
            evidence,
            konf,
            kind: Kind::Error,
        },
    )
}

/// Mehrdeutiger Befund ohne automatische Ersetzung.
fn report_hint(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    evidence: Vec<(String, String)>,
    konf: u16,
) -> bool {
    report_with_kind(
        ctx,
        id,
        Report {
            start,
            end,
            replacements: Vec::new(),
            evidence,
            konf,
            kind: Kind::Hint,
        },
    )
}

/// One finding of this module before it is written: span, replacements, evidence, confidence and kind.
struct Report {
    start: u32,
    end: u32,
    replacements: Vec<Replacement>,
    evidence: Vec<(String, String)>,
    konf: u16,
    kind: Kind,
}

fn report_with_kind(ctx: &mut Ctx, id: &str, report: Report) -> bool {
    let Report {
        start,
        end,
        replacements,
        evidence,
        konf,
        kind,
    } = report;
    let Some(regel) = rule_index(id) else {
        return false;
    };
    let hint_0003 = rule_index("OG-DE-STELLUNG-0003");
    if ctx.out.iter().any(|f| {
        !(f.kind == Kind::Hint && Some(f.rule) == hint_0003) && f.start < end && start < f.end
    }) {
        return false;
    }
    // Nur der Hinweis von STELLUNG-0003 (weil/obwohl mit Verbzweit) wird durch den wahrscheinlichen Fehler ersetzt.
    ctx.out.retain(|f| {
        !(f.kind == Kind::Hint && Some(f.rule) == hint_0003 && f.start < end && start < f.end)
    });
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: replacements,
            konfidenz: konf,
            evidence,
        },
        kind,
    );
    true
}

fn tok_text<'a>(ctx: &'a Ctx, t: &Token) -> &'a str {
    ctx.text.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// Satzschlusszeichen des Teilsatzes (. ? !), ein schließendes Anführungszeichen wird übersprungen; None, wenn der Teilsatz anders endet.
fn schlusszeichen(ctx: &Ctx, seg: &Segmentation, t: &Part) -> Option<char> {
    if t.ende == u32::MAX {
        return None;
    }
    let tok = *seg.tokens.get(t.ende as usize)?;
    if tok.kind != TokenKind::Punct {
        return None;
    }
    let s = tok_text(ctx, &tok);
    match s {
        "." => Some('.'),
        "?" => Some('?'),
        "!" => Some('!'),
        _ => {
            // vor dem Anführungszeichen steht das Zeichen
            let mut j = t.ende as usize;
            while j > 0 {
                j -= 1;
                let v = seg.tokens.get(j)?;
                if v.kind == TokenKind::Space {
                    continue;
                }
                let x = tok_text(ctx, v);
                return match x {
                    "." => Some('.'),
                    "?" => Some('?'),
                    "!" => Some('!'),
                    _ => None,
                };
            }
            None
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// STELLUNG-0010

fn nebensatz(ctx: &mut Ctx, t: &Part) {
    let ws = t.words;
    for s in 0..ws.len() {
        let w = &ws[s];
        if !wk(w) || !w.an.iter().any(|a| &*a.tag == "KON:UNT") {
            continue;
        }
        let l = w.lower().to_string();
        let strikt = STRIKT.contains(&l.as_str());
        let loose = LOCKER.contains(&l.as_str());
        if !strikt && !loose {
            continue;
        }
        if s > 0 && !(after_komma(ctx, w.start) || (s == 1 && koordinator(&ws[0]))) {
            continue;
        }
        if loose && t.rede {
            continue;
        }
        // Teilsatz ab der Subjunktion: alle Wörter bekannt; sonst Umgangssprache oder Elision, kein Befund.
        if ws[s..].iter().any(|x| !rest_word(x)) {
            continue;
        }
        if prufe_nebensatz(ctx, ws, s, &l, loose) {
            return;
        }
    }
}

/// Prüft den Nebensatz ab der Subjunktion `ws[s]`; meldet höchstens einen Befund.
fn prufe_nebensatz(ctx: &mut Ctx, ws: &[Wd], s: usize, konj: &str, locker: bool) -> bool {
    // Fall 1: Subjekt unmittelbar nach der Subjunktion, danach das Finitum; Fall 2: Vorfeldwort (Adverb, Objektpronomen), Finitum, Subjekt.
    if let Some((e, pers, pron)) = subjekt(ws, s + 1) {
        if let Some(fin) = ws.get(e) {
            if (fin_word(fin) || (pron && fin_lax(fin))) && fits(fin, &pers) {
                return finitum_before_rest(ctx, ws, s, e, konj, locker);
            }
        }
    }
    let Some(x) = ws.get(s + 1) else { return false };
    let xl = x.lower().to_string();
    let adverb = wk(x) && !x.first_upper() && VORFELD_ADV.contains(&xl.as_str());
    let objekt = wk(x) && !x.first_upper() && OBJEKT_PRON.contains(&xl.as_str());
    if !(adverb || objekt) {
        return false;
    }
    let Some(fin) = ws.get(s + 2) else {
        return false;
    };
    if !fin_word(fin) || !smooth(ctx, x.end, fin.start) {
        return false;
    }
    let rest = &ws[s + 3..];
    if rest.is_empty() || !rest_ok(ctx, rest) {
        return false;
    }
    // Subjekt hinter dem Finitum: Pronomen im Nominativ mit passendem Verb („weil draußen regnete es“).
    let hat_subj = hilfe::subjektpronomen(&rest[0]).is_some_and(|p| fits(fin, p));
    // Nominalgruppe als Subjekt hinter dem Finitum („weil heute Sonntag ist“): die Reihenfolge bleibt, das Finitum rückt ans Ende.
    let has_np =
        !hat_subj && adverb && subjekt(rest, 0).is_some_and(|(_, p, pr)| !pr && fits(fin, &p));
    if adverb && !hat_subj && !has_np {
        return false;
    }
    if objekt && hat_subj {
        return false;
    }
    // Zweites Finitum im Rest: keine klare Verbletztfrage.
    if rest.iter().any(|w| clearly_finite(w)) {
        return false;
    }
    let letztes = rest.last().unwrap_or(fin);
    if PARTIKELN.contains(&letztes.lower().as_ref())
        || letztes.number
        || !smooth(ctx, fin.end, letztes.end)
    {
        return false;
    }
    let (subj_text, rest_text) = if hat_subj {
        let tail = if rest.len() > 1 {
            ctx.text
                .get(rest[1].start as usize..letztes.end as usize)
                .unwrap_or("")
                .to_string()
        } else {
            String::new()
        };
        (rest[0].text.to_string(), tail)
    } else {
        (
            String::new(),
            ctx.text
                .get(rest[0].start as usize..letztes.end as usize)
                .unwrap_or("")
                .to_string(),
        )
    };
    // Verb am Ende der Wortgruppe: nur wenn kein weiteres Verb (außer dem Finitum) im Rest steht.
    if rest
        .iter()
        .skip(if hat_subj { 1 } else { 0 })
        .any(|w| !w.first_upper() && pure_verb(w))
        && !has_np
    {
        return false;
    }
    let mut parts_new: Vec<&str> = Vec::new();
    if hat_subj {
        parts_new.push(&subj_text);
        parts_new.push(x.text);
    } else {
        parts_new.push(x.text);
    }
    if !rest_text.is_empty() {
        parts_new.push(&rest_text);
    }
    parts_new.push(fin.text);
    let neu = parts_new.join(" ");
    let evidence = vec![
        ev("conjunction", konj),
        ev("verb", fin.text),
        ev("expected", &neu),
        ev("structure", "nebensatz-verbletzt-vorfeld"),
    ];
    report(
        ctx,
        ID_ST_0010,
        x.start,
        letztes.end,
        neu,
        evidence,
        WAHRSCHEINLICH,
    )
}

/// Der Rest hinter dem Finitum ist ein glatter Mittelfeldrest: bekannte Wörter, keine Konjunktion, kein Relativ-/Fragepronomen, kein zu-Infinitiv.
fn rest_ok(ctx: &Ctx, rest: &[Wd]) -> bool {
    let _ = ctx;
    if rest.iter().any(|w| NACHFELD.contains(&w.lower().as_ref())) {
        return false;
    }
    if rest.iter().any(|w| !rest_word(w)) {
        return false;
    }
    if rest.iter().any(|w| {
        w.an.iter().any(|a| {
            a.tag.starts_with("KON") || a.tag.starts_with("PRO:REL") || a.tag.starts_with("PRO:RIN")
        }) && !w.an.iter().any(|a| {
            !a.tag.starts_with("KON")
                && !a.tag.starts_with("PRO:REL")
                && !a.tag.starts_with("PRO:RIN")
        })
    }) {
        return false;
    }
    // zu vor einem Infinitiv (Infinitivgruppe) oder „zu“ am Ende
    if rest.windows(2).any(|p| {
        p[0].lower() == "zu"
            && p[1]
                .an
                .iter()
                .any(|a| a.tag.starts_with("VER:INF") || a.tag.starts_with("VER:EIZ"))
    }) || rest.last().is_some_and(|l| l.lower() == "zu")
    {
        return false;
    }
    true
}

/// Fall 1: Subjekt `ws[s+1..e]`, Finitum `ws[e]`, Rest dahinter.
fn finitum_before_rest(
    ctx: &mut Ctx,
    ws: &[Wd],
    s: usize,
    e: usize,
    konj: &str,
    locker: bool,
) -> bool {
    let fin = &ws[e];
    let rest = &ws[e + 1..];
    let Some(letztes) = rest.last() else {
        return false;
    };
    if !rest_ok(ctx, rest) {
        return false;
    }
    // Das Finitum ist das einzige eindeutig finite Wort ab der Subjunktion.
    if ws[s + 1..]
        .iter()
        .enumerate()
        .any(|(i, w)| s + 1 + i != e && clearly_finite(w))
    {
        return false;
    }
    // Ein Nominativpronomen im Rest deutet auf einen eigenen Hauptsatz („wenn nötig rufe ich an“ ohne Komma).
    if rest
        .iter()
        .any(|w| nominativ_unambiguous(w).is_some_and(|p| fits(fin, &p)))
    {
        return false;
    }
    let pp = praeposition(&rest[0]) && !rest[0].first_upper();
    // Höchstens ein weiteres Verb im Rest, und zwar als letztes Wort (Infinitiv oder Partizip II); sonst Ersatzinfinitiv oder offene Lesart.
    let middle = &rest[..rest.len() - 1];
    if middle
        .iter()
        .any(|w| !w.first_upper() && (pure_verb(w) || infinitiv_lesart(w)))
    {
        return false;
    }
    let last_verb = pure_verb(letztes);
    if last_verb
        && !letztes.an.iter().any(|a| {
            a.tag.starts_with("VER:INF")
                || a.tag.starts_with("VER:PA2")
                || a.tag.starts_with("VER:AUX:INF")
                || a.tag.starts_with("VER:MOD:INF")
        })
    {
        return false;
    }
    if pp && last_verb {
        return false;
    }
    let ll = letztes.lower();
    if PARTIKELN.contains(&ll.as_ref()) || letztes.number || !smooth(ctx, fin.end, letztes.end) {
        return false;
    }
    // Eine Infinitivform als letztes Wort neben einem Finitum „kommt/geht“: nur mit Hilfs-/Modalverb (sonst ist das letzte Wort selbst das Finitum).
    if !clearly_finite(fin) && !hilfs_modal(fin) {
        return false;
    }
    let rest_text = ctx
        .text
        .get(rest[0].start as usize..letztes.end as usize)
        .unwrap_or("")
        .to_string();
    if rest_text.is_empty() {
        return false;
    }
    let neu = format!("{} {}", rest_text, fin.text);
    let konf = if locker || pp { WAHRSCHEINLICH } else { SICHER };
    let evidence = vec![
        ev("conjunction", konj),
        ev("verb", fin.text),
        ev("expected", &neu),
        ev("structure", "nebensatz-verbletzt"),
    ];
    report(ctx, ID_ST_0010, fin.start, letztes.end, neu, evidence, konf)
}

// ---------------------------------------------------------------------------------------------------------------------------
// STELLUNG-0011: denn-Satz mit Verbletztstellung

fn because_satz(ctx: &mut Ctx, t: &Part) {
    let ws = t.words;
    let Some(d) = ws.first() else { return };
    if !(wk(d) && d.text.eq_ignore_ascii_case("denn") && d.an.iter().any(|a| &*a.tag == "KON:NEB"))
    {
        return;
    }
    if ws.len() < 4 || ws.iter().any(|x| !rest_word(x)) {
        return;
    }
    let Some((e, pers, pron)) = subjekt(ws, 1) else {
        return;
    };
    let tail = &ws[e..];
    if tail.len() < 2 {
        return;
    }
    let letztes = &ws[ws.len() - 1];
    if !fin_beim_subjekt(letztes) || !fits(letztes, &pers) {
        return;
    }
    // Das Finitum steht nicht unmittelbar nach dem Subjekt (sonst Verbzweit) und es gibt kein zweites Finitum.
    if fin_lax(&ws[e]) || ws[e..ws.len() - 1].iter().any(|w| clearly_finite(w)) {
        return;
    }
    // Nachgestelltes Subjektattribut („er selbst“, „sie beide“) oder Begleiter bilden mit dem Subjekt eine Vorfeldkonstituente.
    let n = &ws[e];
    // Genitivattribut („die Männer der Stadt“) gehört zum Subjekt: unklare Grenze.
    if gen_start(n) {
        return;
    }
    if NACHGESTELLT.contains(&n.lower().as_ref()) || n.number {
        return;
    }
    // Präpositionalgruppe oder Genitivattribut hinter dem Subjekt kann zur Vorfeldkonstituente gehören („die Brücke unter ihm“): unklare Grenze, kein Befund.
    if (!pron
        && praeposition(n)
        && !(n.lower() == "zu"
            && ws.get(e + 1).is_some_and(|a| {
                a.an.iter()
                    .any(|x| x.tag.starts_with("ADJ") || x.tag.starts_with("ADV"))
            })))
        || (!pron && n.first_upper())
    {
        return;
    }
    if tail[..tail.len() - 1].iter().any(|w| {
        NACHFELD.contains(&w.lower().as_ref())
            || w.an.iter().any(|a| {
                a.tag.starts_with("KON")
                    || a.tag.starts_with("PRO:REL")
                    || a.tag.starts_with("PRO:RIN")
            }) && !w.an.iter().any(|a| {
                !a.tag.starts_with("KON")
                    && !a.tag.starts_with("PRO:REL")
                    && !a.tag.starts_with("PRO:RIN")
            })
    }) {
        return;
    }
    // Zwischen Subjekt und Finitum nur Wörter ohne Verb außer einem Partizip/Infinitiv unmittelbar vor dem Finitum.
    let mitte = &ws[e..ws.len() - 1];
    let verben: Vec<usize> = mitte
        .iter()
        .enumerate()
        .filter(|(_, w)| !w.first_upper() && pure_verb(w))
        .map(|(i, _)| i)
        .collect();
    if verben.len() > 1 || verben.first().is_some_and(|&i| i + 1 != mitte.len()) {
        return;
    }
    if let Some(&i) = verben.first() {
        let v = &mitte[i];
        if !v.an.iter().any(|a| {
            a.tag.starts_with("VER:INF")
                || a.tag.starts_with("VER:PA2")
                || a.tag.starts_with("VER:AUX:INF")
                || a.tag.starts_with("VER:MOD:INF")
        }) {
            return;
        }
    }
    if !smooth(ctx, ws[1].start, letztes.end) {
        return;
    }
    let subj_text = ctx
        .text
        .get(ws[1].start as usize..ws[e - 1].end as usize)
        .unwrap_or("")
        .to_string();
    let middle_text = ctx
        .text
        .get(ws[e].start as usize..ws[ws.len() - 2].end as usize)
        .unwrap_or("")
        .to_string();
    let neu = format!("{} {} {}", subj_text, letztes.text, middle_text);
    let evidence = vec![
        ev("conjunction", "denn"),
        ev("verb", letztes.text),
        ev("expected", &neu),
        ev("structure", "denn-verbletzt"),
    ];
    report(
        ctx,
        ID_ST_0011,
        ws[1].start,
        letztes.end,
        neu,
        evidence,
        SICHER,
    );
}

// ---------------------------------------------------------------------------------------------------------------------------
// STELLUNG-0012: indirekter Fragesatz mit Verbzweit

fn indirekte_frage(ctx: &mut Ctx, seg: &Segmentation, teile: &[Part], ti: usize) {
    let t = &teile[ti];
    let ws = t.words;
    // GRAMMATIK-LUECKEN S6: auch dreiwortige Fragen („wo wohnt sie“, „was ist das“); das Subjekt bleibt ein Pronomen (unten geprüft).
    if ti == 0 || ws.len() < 3 {
        return;
    }
    let w0 = &ws[0];
    if !wk(w0) || w0.first_upper() {
        return;
    }
    let l0 = w0.lower().to_string();
    let ob = l0 == "ob" && w0.an.iter().any(|a| &*a.tag == "KON:UNT");
    // GRAMMATIK-LUECKEN S6: „was“ und „wer“ nur in der kurzen Kopulafrage „was ist das“ (sonst Pronomen mit offener Stellung).
    let short_copula_question = ws.len() == 3
        && matches!(l0.as_str(), "was" | "wer")
        && matches!(ws[1].lower().as_ref(), "ist" | "sind" | "war" | "waren")
        && matches!(ws[2].lower().as_ref(), "das" | "dies" | "dieses");
    let frage = FRAGEWOERTER.contains(&l0.as_str()) || short_copula_question;
    if !(ob || frage) || !after_komma(ctx, w0.start) {
        return;
    }
    if ws.iter().any(|x| !rest_word(x)) {
        return;
    }
    // Ein vorangehender deklarativer Hauptsatz leitet die Frage ein (kein Verberst-Satz, keine direkte Frage danach).
    let prev = teile[ti - 1].words;
    let Some(p0) = prev.first() else { return };
    if (pure_verb(p0) && !p0.first_upper() && (hilfe::finit(p0) || hilfe::imperativ(p0)))
        || !prev.iter().any(|x| x.any_finite())
    {
        return;
    }
    if prev
        .iter()
        .any(|x| FRAGEWOERTER.contains(&x.lower().as_ref()) && !x.first_upper())
        && !ob
    {
        return;
    }
    // Eine direkte Frage endet mit Fragezeichen (oder Ausrufezeichen): kein Befund.
    if matches!(schlusszeichen(ctx, seg, t), Some('?') | Some('!')) {
        return;
    }
    if !matches!(
        t.boundary,
        Boundary::SentenceEnd | Boundary::Quote | Boundary::Other | Boundary::None
    ) {
        return;
    }
    let fin = &ws[1];
    if !fin_lax(fin) {
        return;
    }
    // Reflexivpronomen darf vor oder hinter dem Subjekt stehen.
    let (j, refl_before) = if ws.get(2).is_some_and(|x| x.text == "sich") {
        (3, true)
    } else {
        (2, false)
    };
    // GRAMMATIK-LUECKEN S6: „was ist das“, „wer ist das“: das Demonstrativpronomen ist hier das Subjekt der Kopula.
    let demonstrative = ws.len() == 3
        && matches!(fin.lower().as_ref(), "ist" | "sind" | "war" | "waren")
        && matches!(ws[2].lower().as_ref(), "das" | "dies" | "dieses");
    let Some((e, pers, pron)) = (if demonstrative {
        Some((3, vec![(b'3', "SIN"), (b'3', "PLU")], true))
    } else {
        subjekt(ws, j)
    }) else {
        return;
    };
    if !fits(fin, &pers) {
        return;
    }
    let (ende, _refl_after) = if !refl_before && pron && ws.get(e).is_some_and(|x| x.text == "sich")
    {
        (e + 1, true)
    } else {
        (e, false)
    };
    let rest = &ws[ende..];
    if rest.iter().any(|w| {
        clearly_finite(w)
            || KOORD_R12.contains(&w.lower().as_ref())
            || w.an
                .iter()
                .any(|a| a.tag.starts_with("KON") || a.tag.starts_with("PRO:REL"))
                && !w
                    .an
                    .iter()
                    .any(|a| !a.tag.starts_with("KON") && !a.tag.starts_with("PRO:REL"))
    }) {
        return;
    }
    // Kein weiteres Verb außer einem Partizip/Infinitiv als letztem Wort oder einer Partikel; bei Partikel am Ende Verbzusatz anfügen.
    let letztes = ws.last().unwrap_or(fin);
    let mut fin_text = fin.text.to_string();
    let mut bis = letztes.end;
    let mut partikel_away = false;
    let middle_rest = if rest.is_empty() {
        rest
    } else {
        &rest[..rest.len() - 1]
    };
    if middle_rest.iter().any(|w| !w.first_upper() && pure_verb(w))
        || rest.last().is_some_and(|w| {
            !w.first_upper()
                && pure_verb(w)
                && !w.an.iter().any(|a| {
                    a.tag.starts_with("VER:INF")
                        || a.tag.starts_with("VER:PA2")
                        || a.tag.starts_with("VER:AUX:INF")
                        || a.tag.starts_with("VER:MOD:INF")
                })
        })
    {
        return;
    }
    if !rest.is_empty()
        && PARTIKELN.contains(&letztes.lower().as_ref())
        && !letztes.first_upper()
        && ende < ws.len()
    {
        let joined = format!("{}{}", letztes.lower(), fin.text);
        let known = ctx
            .lex
            .analyze(&joined, false, ctx.region)
            .candidates
            .iter()
            .any(|c| c.tag.starts_with("VER:") && crate::rules::tags::finite(&c.tag).is_some());
        if known {
            fin_text = joined;
            partikel_away = true;
        } else {
            return;
        }
    }
    if partikel_away {
        bis = ws[ws.len() - 2].end;
    }
    let von = ws[j - if refl_before { 1 } else { 0 }].start;
    if !smooth(ctx, w0.end, letztes.end) {
        return;
    }
    let medium = ctx
        .text
        .get(von as usize..bis as usize)
        .unwrap_or("")
        .to_string();
    if medium.is_empty() {
        return;
    }
    let neu = format!("{} {} {}", w0.text, medium, fin_text);
    let evidence = vec![
        ev("conjunction", &l0),
        ev("verb", fin.text),
        ev("expected", &neu),
        ev("structure", "indirekte-frage-verbzweit"),
    ];
    report(
        ctx,
        ID_ST_0012,
        w0.start,
        letztes.end,
        neu,
        evidence,
        WAHRSCHEINLICH,
    );
}

// ---------------------------------------------------------------------------------------------------------------------------
// STELLUNG-0013: Konzessivsatz am Satzanfang und „aber/doch“ im Hauptsatz

fn konzessiv_aber(ctx: &mut Ctx, teile: &[Part], ti: usize) {
    if ti != 1 {
        return;
    }
    let (a, b) = (&teile[0], &teile[1]);
    if a.boundary != Boundary::Comma {
        return;
    }
    let (Some(k), Some(x)) = (a.words.first(), b.words.first()) else {
        return;
    };
    if !(wk(k)
        && matches!(
            k.lower().as_ref(),
            "obwohl" | "obgleich" | "obschon" | "wenngleich"
        )
        && k.an.iter().any(|t| &*t.tag == "KON:UNT"))
    {
        return;
    }
    if !(wk(x)
        && !x.first_upper()
        && matches!(x.lower().as_ref(), "aber" | "doch")
        && x.an.iter().any(|t| &*t.tag == "KON:NEB"))
    {
        return;
    }
    // Der Konzessivsatz ist vollständig (Finitum) und alle Wörter sind bekannt.
    if !a.words.iter().any(clearly_finite) && !a.words.last().is_some_and(fin_beim_subjekt) {
        return;
    }
    if a.words.iter().chain(b.words.iter()).any(|w| !rest_word(w)) {
        return;
    }
    // Hauptsatz mit Subjekt vor dem Finitum (keine Inversion): aber + Subjekt + Finitum.
    let Some((e, pers, _)) = subjekt(b.words, 1) else {
        return;
    };
    let Some(fin) = b.words.get(e) else { return };
    if !fin_beim_subjekt(fin) || !fits(fin, &pers) || !smooth(ctx, x.end, fin.end) {
        return;
    }
    let subj_text = ctx
        .text
        .get(b.words[1].start as usize..b.words[e - 1].end as usize)
        .unwrap_or("")
        .to_string();
    let neu = format!("{} {}", fin.text, subj_text);
    let evidence = vec![
        ev("conjunction", k.text),
        ev("particle", x.text),
        ev("expected", &neu),
        ev("structure", "konzessiv-aber"),
    ];
    report(
        ctx,
        ID_ST_0013,
        x.start,
        fin.end,
        neu,
        evidence,
        WAHRSCHEINLICH,
    );
}

// ---------------------------------------------------------------------------------------------------------------------------
// STELLUNG-0014: damit-Satz ohne finites Verb; STELLUNG-0015: um mit finitem Nebensatz

/// Eindeutiges Nominativpronomen (Personalpronomen, das nicht zugleich Akkusativ ist) und die Person/Zahl-Paare.
fn nominativ_unambiguous(w: &Wd) -> Option<Vec<(u8, &'static str)>> {
    if !wk(w) || w.first_upper() {
        return None;
    }
    match w.text {
        "ich" => Some(vec![(b'1', "SIN")]),
        "du" => Some(vec![(b'2', "SIN")]),
        "er" => Some(vec![(b'3', "SIN")]),
        "wir" => Some(vec![(b'1', "PLU")]),
        "man" | "niemand" | "jemand" => Some(vec![(b'3', "SIN")]),
        _ => None,
    }
}

fn damit_zu(ctx: &mut Ctx, t: &Part) {
    let ws = t.words;
    let Some(d) = ws.first() else { return };
    if !(wk(d) && d.text.eq_ignore_ascii_case("damit") && d.an.iter().any(|a| &*a.tag == "KON:UNT"))
        || ws.len() < 4
    {
        return;
    }
    if !(after_komma(ctx, d.start) || true) || ws.iter().any(|x| !rest_word(x)) {
        return;
    }
    let n = ws.len();
    let (zu, inf) = (&ws[n - 2], &ws[n - 1]);
    if zu.lower() != "zu"
        || inf.first_upper()
        || !inf.an.iter().any(|a| a.tag.starts_with("VER:INF"))
        || ws.iter().any(clearly_finite)
    {
        return;
    }
    // Zwischen damit und zu steht mindestens eine Nominalgruppe; kein weiteres Verb, keine Konjunktion.
    let mitte = &ws[1..n - 2];
    if mitte.is_empty()
        || mitte
            .iter()
            .any(|w| (pure_verb(w) && !w.first_upper()) || NACHFELD.contains(&w.lower().as_ref()))
    {
        return;
    }
    if !smooth(ctx, d.end, inf.end) {
        return;
    }
    let subj = mitte
        .iter()
        .enumerate()
        .find_map(|(i, w)| nominativ_unambiguous(w).map(|p| (i, p)));
    match subj {
        None => {
            // Without an unambiguous nominative, the local sequence cannot
            // distinguish a pronominal-adverb complement from a purpose clause.
            let nom_possible = mitte.iter().any(|w| hilfe::subjektpronomen(w).is_some())
                && !mitte.iter().any(|w| hilfe::head(w) || name_gross(w));
            if nom_possible {
                return;
            }
            let evidence = vec![
                ev("conjunction", "damit"),
                ev("structure", "damit-zu-infinitiv"),
                ev("roleResolution", "ambiguous"),
            ];
            report_hint(
                ctx,
                ID_ST_0014,
                d.start,
                d.end,
                evidence,
                AMBIGUOUS_CONFIDENCE,
            );
        }
        Some((_, pers)) => {
            // Subjekt im Nominativ vorhanden: damit verlangt ein finites Verb; Vorschlag: finite Form des Infinitivs.
            let Some(form) = finite_form(ctx, inf, &pers) else {
                let evidence = vec![
                    ev("conjunction", "damit"),
                    ev("verb", inf.text),
                    ev("structure", "damit-zu-infinitiv"),
                ];
                report(
                    ctx,
                    ID_ST_0014,
                    zu.start,
                    inf.end,
                    inf.text.to_string(),
                    evidence,
                    SICHER,
                );
                return;
            };
            let evidence = vec![
                ev("conjunction", "damit"),
                ev("verb", inf.text),
                ev("expected", &form),
                ev("structure", "damit-finit"),
            ];
            report(ctx, ID_ST_0014, zu.start, inf.end, form, evidence, SICHER);
        }
    }
}

/// Finite Form eines Infinitivs für Person und Zahl (Gegenwart Indikativ), aus der Synthese des Lexikons.
fn finite_form(ctx: &Ctx, inf: &Wd, pers: &[(u8, &str)]) -> Option<String> {
    let (p, n) = *pers.first()?;
    let a = inf.an.iter().find(|a| a.tag.starts_with("VER:INF"))?;
    let lemma = &*a.lemma;
    // Tag der finiten Gegenwart der Person/Zahl aus einer vorhandenen finiten Lesart des Infinitivs ableiten (3. Person Plural).
    let base = inf.an.iter().find(|x| {
        crate::rules::tags::finite(&x.tag)
            .is_some_and(|f| f.person == b'3' && f.number == "PLU" && f.tense == "PRÄ")
    })?;
    let tag = base
        .tag
        .replacen(":3:PLU:", &format!(":{}:{}:", p as char, n), 1);
    let forms = ctx.lex.synthesize(lemma, &tag);
    forms.into_iter().next()
}

fn um_finit(ctx: &mut Ctx, t: &Part) {
    let ws = t.words;
    let Some(u) = ws.first() else { return };
    if !(wk(u) && u.text.eq_ignore_ascii_case("um"))
        || ws.len() < 4
        || ws.iter().any(|x| !rest_word(x))
    {
        return;
    }
    // „ihr“ ist hier nur Pronomen, wenn kein Nomen oder Adjektiv folgt (sonst Possessivbegleiter: „um ihr Haus“).
    let ihr = ws[1].text == "ihr"
        && wk(&ws[1])
        && !ws
            .get(2)
            .is_some_and(|n| hilfe::head(n) || name_gross(n) || hilfe::adjektiv(n));
    let Some(pers) = (if ihr {
        Some(vec![(b'2', "PLU")])
    } else {
        nominativ_unambiguous(&ws[1])
    }) else {
        return;
    };
    let letztes = &ws[ws.len() - 1];
    if !fin_beim_subjekt(letztes)
        || !fits(letztes, &pers)
        || ws[2..ws.len() - 1]
            .iter()
            .any(|w| clearly_finite(w) || w.lower() == "zu")
    {
        return;
    }
    if ws[2..ws.len() - 1]
        .iter()
        .any(|w| NACHFELD.contains(&w.lower().as_ref()))
    {
        return;
    }
    // Das Nebensatzende ist ein einzelnes Finitum oder ein Verbkomplex (Infinitiv + Modalverb).
    if let Some(v) = ws.get(ws.len().wrapping_sub(2)) {
        if ws.len() > 3
            && !v.first_upper()
            && pure_verb(v)
            && !v
                .an
                .iter()
                .any(|a| a.tag.starts_with("VER:INF") || a.tag.starts_with("VER:PA2"))
        {
            return;
        }
    }
    // Der Befund ersetzt „um“ durch „damit“; die Meldung zur Pronomenform anderer Regeln (um + Pronomen im Akkusativ) entfällt.
    let pr = &ws[1];
    ctx.out
        .retain(|f| !(f.start == pr.start && f.end == pr.end && f.kind == Kind::Error));
    let evidence = vec![
        ev("conjunction", "um"),
        ev("pronoun", pr.text),
        ev("expected", "damit"),
        ev("structure", "um-finit"),
    ];
    report(
        ctx,
        ID_ST_0015,
        u.start,
        u.end,
        "damit".to_string(),
        evidence,
        SICHER,
    );
}

/// STELLUNG-0016: Infinitivgruppe mit „um“ ohne „zu“ vor dem Modalverb oder Hilfsverb am Ende („um Sie informieren können“ → „informieren zu können“).
fn um_zu_modal(ctx: &mut Ctx, t: &Part) {
    let ws = t.words;
    let n = ws.len();
    let Some(u) = ws.first() else { return };
    if n < 4
        || !(wk(u)
            && !u.first_upper()
            && u.text == "um"
            && u.an
                .iter()
                .any(|a| a.tag.starts_with("PRP") || a.tag.starts_with("KON:INF")))
        || !after_komma(ctx, u.start)
    {
        return;
    }
    if ws.iter().any(|x| !rest_word(x))
        || !matches!(
            t.boundary,
            Boundary::SentenceEnd | Boundary::Quote | Boundary::Other | Boundary::None
        )
    {
        return;
    }
    let (p, l) = (&ws[n - 2], &ws[n - 1]);
    // Das letzte Wort ist ein Modalverb im Infinitiv; davor steht ein Infinitiv oder Partizip II (Verbgruppe).
    if l.first_upper()
        || !l.an.iter().any(|a| a.tag.starts_with("VER:MOD:INF"))
        || p.first_upper()
        || !pure_verb(p)
        || !p
            .an
            .iter()
            .any(|a| a.tag.starts_with("VER:INF") || a.tag.starts_with("VER:PA2"))
    {
        return;
    }
    let mitte = &ws[1..n - 2];
    if mitte.is_empty()
        || mitte.iter().any(|w| {
            w.lower() == "zu"
                || clearly_finite(w)
                || hilfe::subjektpronomen(w).is_some()
                || NACHFELD.contains(&w.lower().as_ref())
                || (pure_verb(w) && !w.first_upper())
        })
    {
        return;
    }
    if !smooth(ctx, p.start, l.end) {
        return;
    }
    let neu = format!("{} zu {}", p.text, l.text);
    let evidence = vec![
        ev("conjunction", "um"),
        ev("verb", l.text),
        ev("expected", &neu),
        ev("structure", "um-ohne-zu-modal"),
    ];
    report(ctx, ID_ST_0016, p.start, l.end, neu, evidence, SICHER);
}

// ---------------------------------------------------------------------------------------------------------------------------
// KOMMA-0080: Relativsatz ohne beide Kommas

fn relativ_ohne_kommas(ctx: &mut Ctx, teile: &[Part]) {
    for t in teile {
        let ws = t.words;
        if ws.len() < 6 || ws.iter().any(|x| !rest_word(x)) {
            continue;
        }
        for r in 1..ws.len().saturating_sub(4) {
            let rel = &ws[r];
            if !matches!(
                rel.text,
                "der" | "die" | "das" | "den" | "dem" | "dessen" | "deren"
            ) || !rel
                .an
                .iter()
                .any(|a| a.tag.starts_with("PRO:") || a.tag.starts_with("ART:"))
            {
                continue;
            }
            // Folgt unmittelbar ein Adjektiv oder ein Substantiv, ist „der/die/das“ Artikel dieser Nominalgruppe, kein Relativpronomen.
            if ws.get(r + 1).is_some_and(|n| {
                (hilfe::adjektiv(n)
                    && !n.first_upper()
                    && !n.an.iter().any(|a| a.tag.starts_with("VER")))
                    || (hilfe::substantiv(n) && !hilfe::eigenname(n))
            }) {
                continue;
            }
            // Das Wort davor ist das Bezugsnomen; kein Komma dazwischen.
            let bez = &ws[r - 1];
            if !(hilfe::substantiv(bez) || name_gross(bez)) || !smooth(ctx, bez.end, rel.start) {
                continue;
            }
            // Zwei finite Verben unmittelbar hintereinander schließen den Relativsatz: Verb 1 am Ende des Relativsatzes, Verb 2 im Hauptsatz.
            let mut f1 = None;
            for k in (r + 2..ws.len() - 1).rev() {
                if rel_end(ws, k)
                    && finit_clear(&ws[k + 1])
                    && wk(&ws[k + 1])
                    && !ws[k + 1].first_upper()
                    && !modal_or_werden(&ws[k + 1])
                    && wk(&ws[k + 1])
                    && !ws[k + 1].first_upper()
                    && smooth(ctx, ws[k].end, ws[k + 1].start)
                {
                    f1 = Some(k);
                    break;
                }
            }
            let Some(k) = f1 else { continue };
            // Zwischen Pronomen und erstem Verb kein weiteres Finitum, keine Konjunktion, kein Fragewort.
            if ws[r + 1..k].iter().any(|w| {
                clearly_finite(w)
                    || NACHFELD.contains(&w.lower().as_ref())
                    || w.an
                        .iter()
                        .any(|a| a.tag.starts_with("KON") || a.tag.starts_with("PRO:REL"))
                        && !w
                            .an
                            .iter()
                            .any(|a| !a.tag.starts_with("KON") && !a.tag.starts_with("PRO:REL"))
            }) {
                continue;
            }
            // Das Bezugsnomen steht nicht in einer Präpositionalgruppe mit Verb dahinter („vor dem Mann der … hatte ist“ bleibt eine Nominalgruppe: kein Befund bei Präposition davor und unklarer Grenze).
            // Das Pronomen passt in Genus/Zahl zum Bezugsnomen oder ist unmarkiert (Genus unbekannt): wir verlangen keine weitere Prüfung, nur eindeutige Verbletztstruktur.
            if ctx
                .text
                .get(ws[k].end as usize..ws[k + 1].start as usize)
                .is_some_and(|z| z.contains(','))
            {
                continue;
            }
            let (von, bis) = (bez.start, ws[k + 1].end);
            let a = ctx.text.get(von as usize..bez.end as usize).unwrap_or("");
            let b = ctx
                .text
                .get(rel.start as usize..ws[k].end as usize)
                .unwrap_or("");
            let neu = format!("{}, {}, {}", a, b, ws[k + 1].text);
            let evidence = vec![
                ev("anchor", bez.text),
                ev("pronoun", rel.text),
                ev("verb", ws[k].text),
                ev("expected", &neu),
                ev("structure", "relativ-ohne-kommas"),
            ];
            let Some(regel) = rule_index(ID_KO_0080) else {
                return;
            };
            // Die Einzelbefunde der Kommaregeln im Bereich bleiben bestehen (additiv); der gemeinsame Befund bietet die Korrektur beider Kommas in einem Schritt.
            if ctx.out.iter().any(|f| {
                f.start < bis
                    && von < f.end
                    && !(matches!(
                        crate::rules::RULES.get(f.rule as usize).map(|r| r.id),
                        Some(
                            "OG-DE-KOMMA-0001"
                                | "OG-DE-KOMMA-0002"
                                | "OG-DE-KOMMA-0063"
                                | "OG-DE-KOMMA-0064"
                        )
                    ))
            }) {
                continue;
            }
            // Auflage P5 (Entscheidung Opus, RK24-Integration §3): melden KOMMA-0001 oder KOMMA-0002 an derselben Kommastelle
            // (Ende des Bezugsnomens oder Ende des ersten Verbs), unterbleibt dieser Befund; der ältere Befund bleibt unverändert.
            // Die Prüfung nutzt die Einfügepositionen der bereits gemeldeten Befunde (dieselbe Stelle wie die Komma-Dedup-Logik).
            let kommastellen = [bez.end, ws[k].end];
            if ctx.out.iter().any(|f| {
                kommastellen.contains(&f.insertion)
                    && matches!(
                        crate::rules::RULES.get(f.rule as usize).map(|r| r.id),
                        Some("OG-DE-KOMMA-0001" | "OG-DE-KOMMA-0002")
                    )
            }) {
                continue;
            }
            ctx.push(Finding {
                rule: regel,
                start: von,
                end: bis,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![Replacement {
                    value: neu,
                    safety: EditSafety::MultiToken,
                }],
                konfidenz: SICHER,
                evidence,
            });
            break;
        }
    }
}
