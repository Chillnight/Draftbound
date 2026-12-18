// W7-GrammatikEngine RK24-Pilot P1 RED (direkte Rede und Anrede), vorbehaltlich C0. Gebaut wird das Konstrukt, nicht der Satz (Leitfaden
// RK24-PILOT-P6-P1). Neue Regeln, die in der Satzsicht der Familie ZEICHEN geprüft werden:
//   OG-DE-KOMMA-0050 (ORTH-E-027): Das Fragezeichen einer Frage in Anführung gehört vor das schließende Anführungszeichen.
//       (a) Anführung ohne Satzschlusszeichen, danach Komma und ein finites Verb des Fragens („Kommst du mit“, fragte Lena).
//       (b) Fragezeichen oder Ausrufezeichen hinter dem schließenden Zeichen, danach Komma und Redeverb („Wer ist da“?, fragte er).
//   OG-DE-KOMMA-0051 (CTX-T-002, Hinweis): Öffnendes und schließendes Anführungszeichen eines Paares sind verschiedener Art
//       (»Die Lage ist ernst“): je Absatz mit einem Stapel geprüft.
//   OG-DE-GROSS-0006 (ORTH-D-025): „Sich“ mitten im Satz großgeschrieben (Haben Sie Sich gut erholt); das reflexive „sich“ bleibt auch in
//       der Höflichkeitsform klein (RW 2024 § 66).
//   OG-DE-KONTEXT-0056 (ORTH-D-022, ORTH-D-023): Anredeform (ihr, ihre, ihren, ihrem, ihrer, ihres, ihnen, sie) kleingeschrieben, obwohl die
//       Höflichkeitsform aus dem Satz folgt: ein großgeschriebenes „Sie“ oder eine andere Anredeform mitten im Satz, eine Briefanrede
//       („Sehr geehrte …,“) vor der Form, ein Vokativ aus Herr/Frau und Name am Anfang der Äußerung (nur Besitzformen), eine höfliche
//       Bitte („Bitte nehmen sie Platz“) oder eine Frage mit Bitte und „mir“/„uns“. Befundart: wahrscheinlicher Fehler (E?).
//   OG-DE-KONTEXT-0057 (GRAM-G4-003): „Sie“ mitten im Satz verlangt die Verbform der dritten Person Plural (Sie kommt → Sie kommen).
// Lesen nur die Satzsicht (Tokens, Wortanalysen); keine eigene Tokenisierung. Präzision vor Recall: unklare Lesarten schweigen.
// Komplexität je Satz O(T + W · K).
use super::e2::{is_point, replacement, report};
use super::e_regeln::{OEFFNEND, SPRECHVERB};
use super::sicht::Sicht;
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::tags;
use crate::rules::{epoche_modern, ev, rule_index, Ctx, NO_INSERTION};

pub const ID_K0050: &str = "OG-DE-KOMMA-0050";
pub const ID_K0051: &str = "OG-DE-KOMMA-0051";
pub const ID_G0006: &str = "OG-DE-GROSS-0006";
pub const ID_C0056: &str = "OG-DE-KONTEXT-0056";
pub const ID_C0057: &str = "OG-DE-KONTEXT-0057";

/// Sicherer Fehler (certain).
const KONF_SICHER: u16 = 900;
/// Wahrscheinlicher Fehler (Art E?, G34): Konfidenz 800 bis 899.
const KONF_WAHRSCHEINLICH: u16 = 850;
/// Hinweis (unter 900).
const KONF_HINWEIS: u16 = 850;

/// Zeigt der Text die Schreibung vor 1996 („daß“, „Thür“ …)? Wie p19b::alte_schreibung (Evidenz des Dokuments, rules/document.rs). In älteren Texten gelten
/// die Zeichenregeln der heutigen Schreibung nicht (Fragezeichen der Rede, Großschreibung nach dem Doppelpunkt).
pub(super) fn old_spelling_text(text: &str) -> bool {
    crate::rules::document::old_spelling(text)
}

/// Schließende Zeichen zu einem öffnenden Anführungszeichen.
fn closer(opening: &str) -> &'static [&'static str] {
    match opening {
        "„" => &["“", "”"],
        "»" => &["«"],
        "«" => &["»"],
        "‚" => &["‘", "’"],
        _ => &[],
    }
}

/// Verben des Sagens (Lemma): finite Formen und Partizip II kündigen eine Rede an (RK24 P1, ORTH-E-025, ORTH-E-027). Die Liste ergänzt die
/// Formenliste SPRECHVERB der Familie um Verben, die nur über das Lemma erkannt werden (betonte, brüllte, gesagt …).
const REDE_LEMMA: &[&str] = &[
    "sagen",
    "fragen",
    "rufen",
    "antworten",
    "erwidern",
    "entgegnen",
    "erklären",
    "meinen",
    "flüstern",
    "murmeln",
    "raunen",
    "wispern",
    "zischen",
    "hauchen",
    "brüllen",
    "schreien",
    "brummen",
    "knurren",
    "grollen",
    "seufzen",
    "stöhnen",
    "stammeln",
    "bemerken",
    "betonen",
    "versichern",
    "wiederholen",
    "verkünden",
    "behaupten",
    "mitteilen",
    "warnen",
    "drohen",
    "befehlen",
    "verlangen",
    "bitten",
    "fordern",
    "melden",
    "berichten",
    "schwören",
    "versprechen",
    "ergänzen",
    "gestehen",
    "flehen",
    "jammern",
    "klagen",
    "kommentieren",
    "sprechen",
    "verkündigen",
    "ankündigen",
    "einwenden",
    "fortfahren",
    "hinzufügen",
];

/// Ist das Wort an Stelle k ein finites Verb oder ein Partizip II eines Verbs des Sagens (nur über das Lemma, ohne Formenliste)?
pub(super) fn redeverb_lemma(s: &Sicht, k: usize) -> bool {
    s.wort(k).is_some_and(|w| {
        !w.declared
            && !w.first_upper()
            && !w.has_tag(|t| t.starts_with("PRO:POS") || t.starts_with("ART"))
            && w.an.iter().any(|a| {
                (tags::finite(&a.tag).is_some()
                    || a.tag.starts_with("VER:PA2")
                    || a.tag.starts_with("PA2"))
                    && REDE_LEMMA.contains(&&*a.lemma)
            })
    })
}

/// Redeverb in einem Text hinter dem Satz (ohne Wortsicht): Formenliste oder Lemma über die Lexik.
fn redeverb_im_text(ctx: &Ctx, word: &str) -> bool {
    if SPRECHVERB.contains(&word) {
        return true;
    }
    let a = ctx.lex.analyze(word, false, ctx.region);
    a.candidates
        .iter()
        .any(|c| tags::finite(&c.tag).is_some() && REDE_LEMMA.contains(&&*c.lemma))
}

/// Lemma-Formen des Fragens (finites Verb als Begleitsatz einer Frage).
const FRAGE_LEMMA: &[&str] = &[
    "fragen",
    "erkundigen",
    "nachfragen",
    "zurückfragen",
    "rückfragen",
];

/// Steht an der Stelle k ein Wort, das mitten im Satz steht (davor ein Wort, eine Zahl oder ein Komma, kein Doppelpunkt, kein Anführungszeichen)?
fn middle(s: &Sicht, k: usize) -> bool {
    s.before(k).is_some_and(|j| {
        matches!(s.toks[j].kind, TokenKind::Word | TokenKind::Number) || is_point(s, j, &[","])
    })
}

/// Prüft einen Satz mit den P1-Regeln der Familie ZEICHEN (RED). `vers`: Satz gehört zu einem Vers (keine Befunde).
pub fn check(ctx: &mut Ctx, s: &Sicht, vers: bool) {
    if vers || !epoche_modern(ctx) {
        return;
    }
    question_zeichen(ctx, s);
    sich_gross(ctx, s);
    anrede_klein(ctx, s);
    sie_verb_form(ctx, s);
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0050 (ORTH-E-027): Fragezeichen der Rede.

/// Beginnt nach dem Satz im Text ein Komma und danach ein Redeverb (kleingeschrieben verglichen)? Der Satz endet am Frage- oder Ausrufezeichen.
fn komma_redeverb_im_text(ctx: &Ctx, rest: &str) -> bool {
    let Some(r) = rest.strip_prefix(',') else {
        return false;
    };
    let wort: String = r
        .trim_start_matches([' ', '\t'])
        .chars()
        .take_while(|c| c.is_alphabetic())
        .collect();
    !wort.is_empty() && redeverb_im_text(ctx, &wort)
}

fn question_zeichen(ctx: &mut Ctx, s: &Sicht) {
    let Some(erstes) = s.erstes() else { return };
    if !is_point(s, erstes, &["„", "»", "«"]) {
        return;
    }
    let ziele = closer(s.toks[erstes].text);
    let mut c = None;
    for k in erstes + 1..s.toks.len() {
        if s.toks[k].kind != TokenKind::Punct {
            continue;
        }
        if ziele.contains(&s.toks[k].text) {
            c = Some(k);
            break;
        }
        if OEFFNEND.contains(&s.toks[k].text) {
            return;
        }
    }
    let Some(c) = c else { return };
    if !(erstes + 1..c).any(|k| s.toks[k].kind == TokenKind::Word) {
        return;
    }
    // (b) Fragezeichen oder Ausrufezeichen hinter dem schließenden Zeichen, danach Komma und Redeverb.
    if let Some(q) = s.afterwards(c) {
        if is_point(s, q, &["?", "!"]) && s.toks[q].start == s.toks[c].end {
            let follows = match s.afterwards(q) {
                None => komma_redeverb_im_text(
                    ctx,
                    ctx.text.get(s.toks[q].end as usize..).unwrap_or(""),
                ),
                Some(n) => {
                    is_point(s, n, &[","])
                        && s.afterwards(n).is_some_and(|v| {
                            s.toks[v].kind == TokenKind::Word
                                && (SPRECHVERB.contains(&s.toks[v].text) || redeverb_lemma(s, v))
                        })
                }
            };
            if follows {
                let zeichen = format!("{}{}", s.toks[q].text, s.toks[c].text);
                let ev_ = vec![
                    ev("anchor", s.toks[q].text),
                    ev("structure", "zeichen-hinter-anfuehrung"),
                    ev("expected", &zeichen),
                ];
                report(
                    ctx,
                    ID_K0050,
                    s.toks[c].start,
                    s.toks[q].end,
                    replacement(&zeichen, EditSafety::SingleToken),
                    NO_INSERTION,
                    KONF_SICHER,
                    Kind::Error,
                    ev_,
                );
            }
            return;
        }
    }
    // (a) Keine Frage- oder Ausrufezeichen vor dem schließenden Zeichen; danach Komma und ein finites Verb des Fragens.
    let Some(w) = s.before(c) else { return };
    if !matches!(s.toks[w].kind, TokenKind::Word | TokenKind::Number)
        || s.satz.terminal == u32::from('?')
    {
        return;
    }
    let Some(n) = s.afterwards(c) else { return };
    if !is_point(s, n, &[","]) {
        return;
    }
    let Some(v) = s.afterwards(n) else { return };
    if s.toks[v].kind != TokenKind::Word {
        return;
    }
    let fragt = s.wort(v).is_some_and(|x| !x.declared && x.an.iter().any(|a| tags::finite(&a.tag).is_some() && FRAGE_LEMMA.contains(&&*a.lemma)))
        // „wollte … wissen“: Begleitsatz einer Frage („…“, wollte die Hexe wissen)
        || (s.wort(v).is_some_and(|x| !x.declared && x.an.iter().any(|a| tags::finite(&a.tag).is_some() && &*a.lemma == "wollen"))
            && (v + 1..s.toks.len().min(v + 7)).any(|j| s.toks[j].kind == TokenKind::Word && s.toks[j].text == "wissen"));
    if !fragt {
        return;
    }
    // Unterbrochene Rede („…“, fragte sie, „…?“): das Fragezeichen steht am Ende der Fortsetzung.
    if (c + 1..s.toks.len()).any(|k| is_point(s, k, OEFFNEND)) {
        return;
    }
    // Ältere Schreibung (daß, Thür …): Fragen der Rede ohne Fragezeichen vor dem Komma sind dort üblich.
    if old_spelling_text(ctx.text) {
        return;
    }
    let pos = s.toks[w].end;
    let ev_ = vec![
        ev("anchor", s.toks[w].text),
        ev("verb", s.toks[v].text),
        ev("structure", "frage-ohne-fragezeichen"),
        ev("expected", "?"),
    ];
    report(
        ctx,
        ID_K0050,
        pos,
        pos,
        replacement("?", EditSafety::MinimalInsert),
        pos,
        KONF_SICHER,
        Kind::Error,
        ev_,
    );
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KOMMA-0051 (CTX-T-002, Hinweis): uneinheitliches Anführungspaar.

fn tok_text<'t>(text: &'t str, seg: &Segmentation, k: usize) -> &'t str {
    seg.tokens
        .get(k)
        .and_then(|t| text.get(t.start as usize..t.end as usize))
        .unwrap_or("")
}

/// Öffnende Stellung eines symmetrischen Zeichens (» «): Anfang, nach Leerraum, Umbruch oder öffnendem Zeichen.
fn offene_stellung(text: &str, seg: &Segmentation, k: usize) -> bool {
    match k.checked_sub(1).and_then(|j| seg.tokens.get(j)) {
        None => true,
        Some(v) => match v.kind {
            TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak => true,
            TokenKind::Punct => matches!(
                tok_text(text, seg, k - 1),
                "(" | "["
                    | "„"
                    | "‚"
                    | "»"
                    | "«"
                    | "\""
                    | "'"
                    | "‹"
                    | "›"
                    | "—"
                    | "–"
                    | "-"
                    | ":"
            ),
            _ => false,
        },
    }
}

/// Prüft die Anführungszeichen des Absatzes ab Token `start`: ein Öffner » oder « wird von „“ oder ” geschlossen, ein Öffner „ von » oder «.
pub fn check_paragraph(ctx: &mut Ctx, seg: &Segmentation, start: usize) {
    if !epoche_modern(ctx) {
        return;
    }
    let text = ctx.text;
    let ende = (start..seg.tokens.len())
        .find(|&j| seg.tokens[j].kind == TokenKind::BlockBreak)
        .unwrap_or(seg.tokens.len());
    let mut stack: Vec<&str> = Vec::new();
    for k in start..ende {
        if seg.tokens[k].kind != TokenKind::Punct {
            continue;
        }
        let z = tok_text(text, seg, k);
        match z {
            "„" => stack.push("„"),
            "»" | "«" => {
                // Freistehendes Guillemet (Leerraum davor und danach) ist kein Anführungszeichen.
                let free = seg
                    .tokens
                    .get(k.wrapping_sub(1))
                    .is_some_and(|v| v.kind == TokenKind::Space)
                    && seg
                        .tokens
                        .get(k + 1)
                        .is_some_and(|n| n.kind == TokenKind::Space);
                if free {
                    continue;
                }
                let oeffnet = offene_stellung(text, seg, k);
                let schliesst = stack.last().is_some_and(|o| closer(o).contains(&z));
                if schliesst && !(oeffnet && stack.last().is_some_and(|o| *o == z)) {
                    stack.pop();
                } else if oeffnet {
                    stack.push(if z == "»" { "»" } else { "«" });
                } else if let Some(&o) = stack.last() {
                    // Schließendes Guillemet bei offenem „ (Öffner und Schließer verschiedener Art).
                    if o == "„" {
                        report_pair(ctx, seg, k, o);
                        stack.pop();
                    }
                }
            }
            "“" | "”" => {
                if let Some(&o) = stack.last() {
                    if o == "»" || o == "«" {
                        report_pair(ctx, seg, k, o);
                    }
                    stack.pop();
                }
            }
            _ => {}
        }
    }
}

fn report_pair(ctx: &mut Ctx, seg: &Segmentation, k: usize, opener: &str) {
    let t = &seg.tokens[k];
    let erwartet = closer(opener).first().copied().unwrap_or("“");
    let is = tok_text(ctx.text, seg, k);
    let ev_ = vec![
        ev("anchor", is),
        ev("phrase", opener),
        ev("structure", "anfuehrung-uneinheitlich"),
        ev("expected", erwartet),
    ];
    report(
        ctx,
        ID_K0051,
        t.start,
        t.end,
        replacement(erwartet, EditSafety::SingleToken),
        NO_INSERTION,
        KONF_HINWEIS,
        Kind::Hint,
        ev_,
    );
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-GROSS-0006 (ORTH-D-025): „Sich“ mitten im Satz.

fn sich_gross(ctx: &mut Ctx, s: &Sicht) {
    for k in 0..s.toks.len() {
        let t = &s.toks[k];
        if t.kind != TokenKind::Word || t.text != "Sich" || !middle(s, k) {
            continue;
        }
        // Nach der Anrede „Sie“ ist das Reflexivpronomen eindeutig. Sonst muss das Wort davor kleingeschrieben sein und danach ein
        // kleingeschriebenes Wort oder ein Satzzeichen folgen (Titelzeilen schreiben jedes Wort groß).
        let after_sie = s.before(k).is_some_and(|v| s.toks[v].text == "Sie");
        let after_klein = s.afterwards(k).is_none_or(|n| {
            s.toks[n].kind != TokenKind::Word
                || s.toks[n]
                    .text
                    .chars()
                    .next()
                    .is_none_or(|c| !c.is_uppercase())
        });
        let before_klein = s.before(k).is_some_and(|v| {
            s.toks[v].kind == TokenKind::Word
                && s.toks[v]
                    .text
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_lowercase())
        });
        if !(after_sie || (after_klein && before_klein)) {
            continue;
        }
        let ev_ = vec![
            ev("anchor", t.text),
            ev("structure", "sich-gross"),
            ev("expected", "sich"),
        ];
        report(
            ctx,
            ID_G0006,
            t.start,
            t.end,
            replacement("sich", EditSafety::SingleToken),
            NO_INSERTION,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
    }
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KONTEXT-0056 (ORTH-D-022, ORTH-D-023): Anredeform kleingeschrieben.

// Das großgeschriebene „Ihr“ steht nicht in der Liste (anrede_marker): es ist auch die Anrede der zweiten Person Plural („Ihr seid …“), mit der kleingeschriebene
// Besitzformen der dritten Person nebeneinander stehen.
const ANREDE_GROSS: &[&str] = &["Sie", "Ihre", "Ihren", "Ihrem", "Ihrer", "Ihres", "Ihnen"];

/// Kleinschreibung einer Anredeform und ihre Großschreibung (nur Besitzformen und „ihnen“).
fn gross_form(klein: &str) -> Option<&'static str> {
    Some(match klein {
        "ihnen" => "Ihnen",
        "ihr" => "Ihr",
        "ihre" => "Ihre",
        "ihren" => "Ihren",
        "ihrem" => "Ihrem",
        "ihrer" => "Ihrer",
        "ihres" => "Ihres",
        _ => return None,
    })
}

/// Großgeschriebene Anredeform mitten im Satz (Sie, Ihre …): belegt die Höflichkeitsform.
fn anrede_marker(s: &Sicht, k: usize, only_possession: bool) -> bool {
    if s.toks[k].kind != TokenKind::Word || !middle(s, k) {
        return false;
    }
    // Für „ihnen“ zählen nur Besitzformen der Höflichkeitsform: ist „Sie“ das Subjekt, kann ein „ihnen“ im selben Abschnitt nicht dieselbe Person meinen
    // (dann stünde „sich“); es meint andere Personen.
    if ANREDE_GROSS.contains(&s.toks[k].text) {
        return !only_possession || !matches!(s.toks[k].text, "Sie" | "Ihnen");
    }
    // „Ihr“ vor einem großgeschriebenen Nomen ist die Besitzform der Höflichkeitsform (Ihr Vertrauen); als Pronomen vor dem Verb (Ihr seid)
    // ist es die Anrede der zweiten Person Plural und belegt nichts.
    s.toks[k].text == "Ihr"
        && s.afterwards(k).is_some_and(|n| {
            gross_nomen(s, n)
                && s.wort(n)
                    .is_some_and(|w| w.has_tag(|t| t.starts_with("SUB:")))
        })
}

/// Satzzeichen, die einen Abschnitt für die Anredeprüfung begrenzen (Komma, Strich, Satzende, Anführung).
fn section_boundary(s: &Sicht, j: usize) -> bool {
    s.toks[j].kind == TokenKind::Punct
        && matches!(
            s.toks[j].text,
            "," | ";"
                | ":"
                | "."
                | "!"
                | "?"
                | "–"
                | "—"
                | "„"
                | "“"
                | "”"
                | "«"
                | "»"
                | "\""
                | "("
                | ")"
        )
}

/// Grenzen (Anfang inklusive, Ende exklusive) des Abschnitts um das Token k.
fn section(s: &Sicht, k: usize) -> (usize, usize) {
    let von = (0..k)
        .rev()
        .find(|&j| section_boundary(s, j))
        .map_or(0, |j| j + 1);
    let to = (k + 1..s.toks.len())
        .find(|&j| section_boundary(s, j))
        .unwrap_or(s.toks.len());
    (von, to)
}

/// Großgeschriebenes Nomen oder Name (Lesart SUB/EIG oder unbekannt) an der Stelle j, nicht am Satzanfang.
fn gross_nomen(s: &Sicht, j: usize) -> bool {
    s.toks[j].kind == TokenKind::Word
        && s.wort(j).is_some_and(|w| {
            w.first_upper()
                && !w.number
                && !w.declared
                && (w.an.is_empty() || w.has_tag(|t| t.starts_with("SUB:") || t.starts_with("EIG")))
        })
}

/// Steht das Nomen an der Stelle j in einer Präpositionalgruppe (davor nur Begleiter und Adjektive, dann eine Präposition)?
fn in_praep_group(s: &Sicht, j: usize) -> bool {
    let mut p = j;
    while let Some(v) = s.before(p) {
        if s.toks[v].kind != TokenKind::Word {
            return false;
        }
        let w = match s.wort(v) {
            Some(w) => w,
            None => return false,
        };
        if w.has_tag(|t| t.starts_with("PRP")) {
            return true;
        }
        if w.has_tag(|t| {
            t.starts_with("ART")
                || t.starts_with("PRO:POS")
                || t.starts_with("PRO:DEM")
                || t.starts_with("PRO:IND")
                || t.starts_with("ADJ")
        }) {
            p = v;
            continue;
        }
        return false;
    }
    false
}

/// Pronomen „sie“ als Subjekt oder Besitzform in der Satzsicht.
fn has_lesart(s: &Sicht, k: usize, praefix: &str) -> bool {
    s.wort(k)
        .is_some_and(|w| !w.declared && w.an.iter().any(|a| a.tag.starts_with(praefix)))
}

/// Pluralisch im Präsens, keine Lesart im Singular (Verbform der Anrede, wie in KONTEXT-0008).
fn plural_praesens(w: &crate::rules::words::Wd) -> bool {
    !w.declared
        && !w.number
        && w.an.iter().any(|a| {
            tags::finite(&a.tag)
                .is_some_and(|f| f.number == "PLU" && (f.tense == "PRÄ" || f.tense == "KJ2"))
        })
        && !w.an.iter().any(|a| {
            tags::finite(&a.tag)
                .is_some_and(|f| f.number == "SIN" && (f.tense == "PRÄ" || f.tense == "PRT"))
        })
}

fn anrede_klein(ctx: &mut Ctx, s: &Sicht) {
    // Vorprüfung: eine kleingeschriebene Anredeform oder „sie“ im Satz.
    let has_candidate = s
        .toks
        .iter()
        .any(|t| t.kind == TokenKind::Word && (gross_form(t.text).is_some() || t.text == "sie"));
    if !has_candidate {
        return;
    }
    let Some(first_word) = s.toks.iter().position(|t| t.kind == TokenKind::Word) else {
        return;
    };
    // Briefanrede („Sehr geehrte Frau X, …“): Komma hinter der Anrede.
    let mut letter_komma: Option<usize> = None;
    for k in 0..s.toks.len() {
        if s.toks[k].kind == TokenKind::Word && s.toks[k].text.eq_ignore_ascii_case("sehr") {
            if let Some(g) = s.afterwards(k) {
                if s.toks[g].kind == TokenKind::Word
                    && s.toks[g].text.to_lowercase().starts_with("geehrt")
                {
                    letter_komma =
                        (g + 1..s.toks.len().min(g + 14)).find(|&j| is_point(s, j, &[","]));
                    break;
                }
            }
        }
    }
    // Vokativ aus Herr/Frau und Name am Anfang der Äußerung: erstes Wort Herr/Frau, danach ein großgeschriebenes Wort und ein Komma.
    let mut voc_komma: Option<usize> = None;
    if matches!(s.toks[first_word].text, "Herr" | "Frau") {
        if let Some(n) = s.afterwards(first_word) {
            if s.toks[n].kind == TokenKind::Word
                && s.toks[n]
                    .text
                    .chars()
                    .next()
                    .is_some_and(|c| c.is_uppercase())
            {
                if let Some(j) = s.afterwards(n) {
                    if is_point(s, j, &[","]) {
                        voc_komma = Some(j);
                    }
                }
            }
        }
    }
    for k in 0..s.toks.len() {
        let t = &s.toks[k];
        if t.kind != TokenKind::Word || k == first_word {
            continue;
        }
        // (1) Besitzform oder „ihnen“ im Sie-Kontext.
        if let Some(gross) = gross_form(t.text) {
            let possession = t.text != "ihnen";
            if possession {
                // Besitzform: das Bezugswort (Nomen) folgt, großgeschrieben; „ihr“ sonst auch Pronomen der zweiten Person Plural.
                let Some(n) = s.afterwards(k) else { continue };
                if s.toks[n].kind != TokenKind::Word
                    || !s.toks[n]
                        .text
                        .chars()
                        .next()
                        .is_some_and(|c| c.is_uppercase())
                {
                    continue;
                }
                if !has_lesart(s, k, "PRO:POS")
                    || !s.wort(n).is_some_and(|w| {
                        w.an.iter().any(|a| a.tag.starts_with("SUB:"))
                            || (w.an.is_empty() && !w.declared)
                    })
                {
                    continue;
                }
            } else if !has_lesart(s, k, "PRO:PER:DAT") {
                continue;
            }
            // Marker: eine großgeschriebene Anredeform mitten im Abschnitt des Wortes (zwischen den Satzzeichen), ohne ein kleingeschriebenes „sie“
            // davor, das ein anderes Bezugswort sein könnte.
            let (von, bis) = section(s, k);
            // Zwischen Marker und Wort steht kein weiteres Nomen oder Name (mögliches anderes Bezugswort); das Bezugswort der Besitzform zählt nicht.
            let marker = (von..bis).any(|j| {
                if j == k || !anrede_marker(s, j, !possession) {
                    return false;
                }
                let (lo, hi) = if j < k { (j + 1, k) } else { (k + 1, j) };
                !(lo..hi).any(|m| {
                    gross_nomen(s, m) && !(possession && j > k && Some(m) == s.afterwards(k))
                })
            }) && !(von..k)
                .any(|j| s.toks[j].kind == TokenKind::Word && s.toks[j].text == "sie");
            let brief = letter_komma.is_some_and(|b| b < k);
            // Vokativ: hinter dem Namen folgt ein finites Verb am Satzanfang (Frage oder Aufforderung an die angesprochene Person);
            // „Frau Otto, ihre Tochter kommt“ bleibt offen (Apposition oder Anrede).
            let vokativ = possession
                && voc_komma.is_some_and(|v| {
                    v < k
                        && s.afterwards(v).is_some_and(|n| {
                            s.toks[n].kind == TokenKind::Word
                                && s.wort(n).is_some_and(|w| w.any_finite() && !w.number)
                        })
                });
            if !(marker || brief || vokativ) {
                continue;
            }
            // Mit einem zweiten Bezugswort aus Herr/Frau + Name hinter der Anrede bleibt die Lesart offen.
            let ab_anrede = voc_komma.or(letter_komma).unwrap_or(0);
            let further_person = (ab_anrede + 1..s.toks.len()).any(|j| {
                matches!(s.toks[j].text, "Herr" | "Frau") && s.toks[j].kind == TokenKind::Word
            });
            if (brief || vokativ) && !marker && further_person {
                continue;
            }
            let struktur = if marker {
                "sie-kontext"
            } else if brief {
                "briefanrede"
            } else {
                "vokativ"
            };
            // „ihnen“ allein hinter einer Briefanrede bleibt ein Hinweis (GL-P3, brief.rs): das Pronomen kann eine dritte Person meinen.
            let art = if !possession && !marker {
                Kind::Hint
            } else {
                Kind::Error
            };
            report_anrede(ctx, t.text, gross, t.start, t.end, struktur, art);
            continue;
        }
        // (2) „sie“ als Subjekt der höflichen Bitte.
        if t.text == "sie" && has_lesart(s, k, "PRO:PER:NOM") {
            let Some(v) = s.before(k) else { continue };
            if s.toks[v].kind != TokenKind::Word {
                continue;
            }
            let Some(vw) = s.wort(v) else { continue };
            if !plural_praesens(vw) {
                continue;
            }
            // Das Verb steht am Anfang der Äußerung oder hinter „bitte“: Imperativ der Höflichkeitsform.
            let bitte_k = s.before(v).filter(|&b| {
                s.toks[b].kind == TokenKind::Word && s.toks[b].text.eq_ignore_ascii_case("bitte")
            });
            let satzspitze = |j: usize| {
                s.before(j).is_none_or(|p| {
                    !matches!(s.toks[p].kind, TokenKind::Word | TokenKind::Number)
                        && !is_point(s, p, &[","])
                })
            };
            // Nur hinter einem Doppelpunkt („… stand: Bitte melden sie sich“): am Satzanfang meldet KONTEXT-0008 (Punkt: Hinweis, Ausrufezeichen: Fehler).
            let bitte_imperativ =
                bitte_k.is_some_and(|b| s.before(b).is_some_and(|p| is_point(s, p, &[":"])));
            // Frage mit Bitte und „mir“, „uns“ oder „mich“: eine Bitte an die angesprochene Person.
            let frage_bitte = satzspitze(v)
                && (v..s.toks.len()).any(|j| is_point(s, j, &["?"]))
                && s.toks
                    .iter()
                    .any(|x| x.kind == TokenKind::Word && x.text.eq_ignore_ascii_case("bitte"))
                && s.toks
                    .iter()
                    .any(|x| x.kind == TokenKind::Word && matches!(x.text, "mir" | "uns" | "mich"));
            if !(bitte_imperativ || frage_bitte) {
                continue;
            }
            // Das Verb ist das einzige finite Wort der Äußerung außer „bitte“ (kein Nebensatz mit eigenem Subjekt).
            let ab = bitte_k.filter(|_| bitte_imperativ).unwrap_or(v);
            let further_finite = (ab..s.toks.len()).any(|j| {
                j != v
                    && s.toks[j].kind == TokenKind::Word
                    && s.wort(j).is_some_and(|w| clearly_finite(w))
                    && !s.toks[j].text.eq_ignore_ascii_case("bitte")
            });
            if further_finite {
                continue;
            }
            let struktur = if bitte_imperativ {
                "bitte-imperativ"
            } else {
                "bitte-frage"
            };
            report_anrede(ctx, t.text, "Sie", t.start, t.end, struktur, Kind::Error);
        }
    }
}

fn report_anrede(
    ctx: &mut Ctx,
    ist: &str,
    should: &str,
    start: u32,
    end: u32,
    struktur: &str,
    art: Kind,
) {
    // Ein Hinweis anderer Anrederegeln an derselben Stelle (ORTHO-0004, KONTEXT-0008) entfällt zugunsten dieses Befundes.
    let old: Vec<u16> = ["OG-DE-ORTHO-0004", "OG-DE-KONTEXT-0008"]
        .iter()
        .filter_map(|i| rule_index(i))
        .collect();
    if ctx
        .out
        .iter()
        .any(|f| f.start == start && f.end == end && f.kind == Kind::Error && old.contains(&f.rule))
    {
        return;
    }
    if art == Kind::Hint {
        if ctx
            .out
            .iter()
            .any(|f| f.start == start && f.end == end && old.contains(&f.rule))
        {
            return;
        }
    } else {
        ctx.out.retain(|f| {
            !(f.start == start && f.end == end && f.kind == Kind::Hint && old.contains(&f.rule))
        });
    }
    let ev_ = vec![
        ev("anchor", ist),
        ev("expected", should),
        ev("structure", struktur),
    ];
    let konf = if art == Kind::Hint {
        KONF_HINWEIS
    } else {
        KONF_WAHRSCHEINLICH
    };
    report(
        ctx,
        ID_C0056,
        start,
        end,
        vec![Replacement {
            value: should.to_string(),
            safety: if art == Kind::Hint {
                EditSafety::SuggestOnly
            } else {
                EditSafety::SingleToken
            },
        }],
        NO_INSERTION,
        konf,
        art,
        ev_,
    );
}

// ---------------------------------------------------------------------------------------------------------------------------
// OG-DE-KONTEXT-0057 (GRAM-G4-003): „Sie“ mit einer Verbform, die nicht zur dritten Person Plural passt.

/// Hat das Wort eine finite Lesart, nur Verblesarten (finit, Infinitiv, Partizip) und keine Lesart als finites Verb der dritten Person Plural?
/// Das Partizip II darf mitgelesen werden (gehorcht): ohne Hilfsverb im Teilsatz ist die finite Lesart die einzige mögliche.
fn only_other_person(w: &crate::rules::words::Wd) -> bool {
    w.any_finite()
        && !w.declared
        && !w.number
        && !w.an.iter().any(|a| tags::clearly_cat(&a.tag))
        && !w
            .an
            .iter()
            .any(|a| tags::finite(&a.tag).is_some_and(|f| f.person == b'3' && f.number == "PLU"))
}

/// Unterordnende Konjunktionen und Fragewörter, nach denen „Sie“ das Subjekt des Nebensatzes ist (geschlossene Klasse; „was“ und „wer“ fehlen
/// bewusst: dahinter steht „Sie“ oft als Objekt).
pub(super) const SUBJUNKTION: &[&str] = &[
    "wenn", "ob", "dass", "daß", "weil", "falls", "obwohl", "obgleich", "nachdem", "bevor",
    "sobald", "solange", "damit", "sodass", "indem", "sofern", "ehe", "soweit", "während", "wann",
    "warum", "weshalb", "wieso", "wohin", "woher", "wo",
];
/// Nebenordnende Konjunktionen.
const NEBENORDNUNG: &[&str] = &["und", "oder", "aber", "sondern", "doch", "denn"];

/// Kann das Nomen (oder der Name) Subjekt zum finiten Verb sein? Ein Nomen im Nominativ mit der Zahl einer finiten Lesart in der dritten Person; ohne
/// Kasus- oder Zahlangabe (unbekannte Wörter, Namen) gilt die Möglichkeit als offen.
fn nomen_koennte_subjekt(nomen: &crate::rules::words::Wd, verb: &crate::rules::words::Wd) -> bool {
    let mut numbers: Vec<&str> = Vec::new();
    for a in &nomen.an {
        let parts: Vec<&str> = a.tag.split(':').collect();
        if !(a.tag.starts_with("SUB:") || a.tag.starts_with("EIG")) {
            continue;
        }
        if parts.contains(&"NOM") || !parts.iter().any(|t| matches!(*t, "AKK" | "DAT" | "GEN")) {
            if parts.contains(&"PLU") {
                numbers.push("PLU");
            }
            if parts.contains(&"SIN") || !parts.contains(&"PLU") {
                numbers.push("SIN");
            }
        }
    }
    if nomen.an.is_empty() {
        return true;
    }
    verb.an.iter().any(|a| {
        tags::finite(&a.tag).is_some_and(|f| f.person == b'3' && numbers.contains(&f.number))
    })
}

fn sie_verb_form(ctx: &mut Ctx, s: &Sicht) {
    for k in 0..s.toks.len() {
        let t = &s.toks[k];
        if t.kind != TokenKind::Word || t.text != "Sie" || !middle(s, k) {
            continue;
        }
        // Sie steht als Subjekt: nach einem Komma, einer Subjunktion oder einer nebenordnenden Konjunktion (nicht hinter Präpositionen, „wie“, „als“).
        let subjekt = s.before(k).is_some_and(|p| {
            is_point(s, p, &[","])
                || (s.toks[p].kind == TokenKind::Word && {
                    let kl = s.toks[p].text.to_lowercase();
                    SUBJUNKTION.contains(&kl.as_str()) || NEBENORDNUNG.contains(&kl.as_str())
                })
        });
        if !subjekt {
            continue;
        }
        // Die großgeschriebene Form hat in der Lexik nur die Höflichkeitslesart.
        if !s
            .wort(k)
            .is_some_and(|w| !w.declared && w.an.iter().any(|a| a.tag.contains(":2:B")))
        {
            continue;
        }
        let (beginn, ende) = section(s, k);
        let erstes = (beginn..k).find(|&j| s.toks[j].kind == TokenKind::Word);
        // Fall 1: das finite Verb folgt unmittelbar. Fall 2: Nebensatz mit Verbendstellung; das letzte Wort des Teilsatzes ist das Verb.
        let mut verb: Option<usize> = None;
        if let Some(n) = s.afterwards(k) {
            if n < ende
                && s.toks[n].kind == TokenKind::Word
                && s.wort(n).is_some_and(only_other_person)
            {
                verb = Some(n);
            }
        }
        if verb.is_none() {
            let einleiter = erstes
                .is_some_and(|e| SUBJUNKTION.contains(&s.toks[e].text.to_lowercase().as_str()));
            if einleiter {
                if let Some(l) = (k + 1..ende)
                    .rev()
                    .find(|&j| s.toks[j].kind == TokenKind::Word)
                {
                    if s.wort(l).is_some_and(only_other_person) {
                        verb = Some(l);
                    }
                }
            }
        }
        let Some(v) = verb else { continue };
        let Some(vw) = s.wort(v) else { continue };
        // Das Verb ist das einzige Wort mit finiter Lesart im Abschnitt (kein Hilfsverb: sonst ist die Form ein Partizip), und es gibt kein
        // anderes Subjekt: kein Pronomen im Nominativ, kein Nomen im Nominativ, das zum Verb passt (außerhalb von Präpositionalgruppen).
        // Wörter mit finiter Lesart und Partizip-II-Lesart (belogen) zählen als Partizip, wenn ein Hilfsverb im Abschnitt steht.
        let weiteres_finit = (beginn..ende).any(|j| {
            j != v
                && j != k
                && s.toks[j].kind == TokenKind::Word
                && s.wort(j).is_some_and(|w| {
                    w.any_finite()
                        && !w.first_upper()
                        && !w
                            .an
                            .iter()
                            .any(|a| a.tag.starts_with("VER:PA2") || a.tag.starts_with("PA2"))
                })
        });
        // Pronomen, die nur Nominativ sein können (ich, du, er, wir, man …); „es“ und „sie“ sind auch Akkusativ und blockieren nicht.
        let anderes_pronomen = (beginn..ende).any(|j| {
            j != k
                && s.toks[j].kind == TokenKind::Word
                && s.wort(j).is_some_and(|w| {
                    !w.an.is_empty()
                        && w.an.iter().all(|a| {
                            a.tag.starts_with("PRO:PER:NOM")
                                || a.tag.starts_with("PRO:IND:NOM")
                                || a.tag.starts_with("PRO:REL")
                        })
                })
        });
        let anderes_nomen = (beginn..ende).any(|j| {
            Some(j) != erstes
                && gross_nomen(s, j)
                && !in_praep_group(s, j)
                && s.wort(j).is_some_and(|w| nomen_koennte_subjekt(w, vw))
        });
        if weiteres_finit || anderes_pronomen || anderes_nomen {
            continue;
        }
        // Ersatz: dieselbe Zeit und derselbe Modus in der dritten Person Plural (Synthese aus dem Lemma).
        let mut forms: Vec<String> = Vec::new();
        let mut lemmas: Vec<&str> = Vec::new();
        for a in &vw.an {
            let Some(f) = tags::finite(&a.tag) else {
                continue;
            };
            let neu = format!(
                "{}3:PLU:{}{}",
                &a.tag[..f.colon + 1],
                f.tense,
                &a.tag[f.end..]
            );
            if !lemmas.contains(&&*a.lemma) {
                lemmas.push(&a.lemma);
            }
            for x in ctx.lex.synthesize(&a.lemma, &neu) {
                if !forms.contains(&x) && x.chars().next().is_some_and(|c| c.is_lowercase()) {
                    forms.push(x);
                }
            }
        }
        if lemmas.len() != 1 || forms.is_empty() {
            continue;
        }
        let tv = &s.toks[v];
        let ev_ = vec![
            ev("anchor", t.text),
            ev("verb", tv.text),
            ev("structure", "sie-verbform"),
            ev("expected", &forms[0]),
        ];
        let repl: Vec<Replacement> = forms
            .iter()
            .take(2)
            .map(|f| Replacement {
                value: f.clone(),
                safety: EditSafety::SingleToken,
            })
            .collect();
        report(
            ctx,
            ID_C0057,
            tv.start,
            tv.end,
            repl,
            NO_INSERTION,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
    }
}
