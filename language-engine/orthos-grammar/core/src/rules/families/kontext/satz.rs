// W7-GrammatikEngine: Satzsicht der Familie KONTEXT (Owner M2-D5), vorbehaltlich C0.
// Baut die Wortsichten je Teilsatz wie rules::sentence::check (Satzanfang nur für das erste Wort des Satzes, Abbruch
// bei ungültigen Views und abgeschnittenen Analysen) und ergänzt Teilsatzgrenzen und Token-Flags. Keine eigene
// Tokenisierung, kein eigener Satzschnitt. Prädikate lesen nur die Lesarten aus Lexicon::analyze (über rules::words).
// Komplexität je Satz: O(T + W · K) mit T Tokens, W Wörtern und K Lesarten je Wort (höchstens 64).
use crate::contract::{Boundary, Segmentation, Sentence};
use crate::rules::clause::clearly_finite;
use crate::rules::sicht::SatzView;
use crate::rules::tags;
use crate::rules::words::Wd;

/// Ein Wort des Satzes mit seiner Lage im Satz. `wd` verweist auf die gemeinsame Wortsicht des Satzes (rules::sicht).
pub struct Wort<'s, 'a> {
    pub wd: &'s Wd<'a>,
    /// Token-Flags aus der Segmentation (token_flags::IN_SPEECH usw.).
    pub flags: u16,
    /// Index des Teilsatzes in Satzsicht::teile.
    pub part: usize,
    /// Position innerhalb des Teilsatzes (0 = erstes Wort).
    pub pos: usize,
}

/// Teilsatz als Bereich in Satzsicht::worte (end exklusiv) mit seiner Endgrenze.
pub struct Teil {
    pub start: usize,
    pub end: usize,
    pub boundary: Boundary,
}

/// Satzsicht: alle Wörter des Satzes in Reihenfolge und ihre Teilsätze.
pub struct SentenceView<'s, 'a> {
    pub worte: Vec<Wort<'s, 'a>>,
    pub teile: Vec<Teil>,
}

/// Trennung zwischen dem Vorwort und dem Wort: Satzanfang, nur Leerraum oder genau ein Komma.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lookahead {
    Anfang,
    Komma,
    Leer,
}

impl<'s, 'a> SentenceView<'s, 'a> {
    /// Baut die Sicht aus der gemeinsamen Wortsicht des Satzes (SatzSicht::bauen über dieselben Teilsätze, Zelle je Satz).
    /// PERF-1b (Schritt 1): keine eigene Analyse mehr; Wörter, Teilsatzbereiche und Abbruchbedingungen sind dieselben wie
    /// bei der bisherigen eigenen Bildung (Satzanfang nur für das erste Wort, Abbruch bei ungültigen Views, Nicht-Wort-Tokens
    /// und abgeschnittenen Analysen). None bei ungültigem Satz-Tokenbereich. Komplexität O(W).
    pub fn from_cell(
        seg: &Segmentation,
        satz: &Sentence,
        base: &'s SatzView<'a>,
    ) -> Option<SentenceView<'s, 'a>> {
        seg.tokens
            .get(satz.tok_start as usize..satz.tok_end as usize)?;
        let mut worte: Vec<Wort<'s, 'a>> = Vec::with_capacity(base.worte.len());
        let mut teile: Vec<Teil> = Vec::with_capacity(base.parts.len());
        for (k, teil) in base.parts.iter().enumerate() {
            for p in teil.start..teil.end {
                let t = seg.tokens.get(*base.tok.get(p)? as usize)?;
                worte.push(Wort {
                    wd: base.worte.get(p)?,
                    flags: t.flags,
                    part: k,
                    pos: p - teil.start,
                });
            }
            teile.push(Teil {
                start: teil.start,
                end: teil.end,
                boundary: teil.boundary,
            });
        }
        Some(SentenceView { worte, teile })
    }

    /// Wörter eines Teilsatzes (leer bei ungültigem Index). Komplexität O(1).
    pub fn teilwoerter(&self, teil: usize) -> &[Wort<'s, 'a>] {
        match self.teile.get(teil) {
            Some(t) => self.worte.get(t.start..t.end).unwrap_or(&[]),
            None => &[],
        }
    }
}

/// Alle Lesarten eines Wortes erfüllen das Prädikat; ohne Lesart: falsch. Komplexität O(K).
pub fn lesarten_alle(w: &Wd, f: impl Fn(&str) -> bool) -> bool {
    !w.an.is_empty() && w.an.iter().all(|a| f(&a.tag))
}

/// Mindestens eine Lesart erfüllt das Prädikat. Komplexität O(K).
pub fn lesart_any(w: &Wd, f: impl Fn(&str) -> bool) -> bool {
    w.an.iter().any(|a| f(&a.tag))
}

/// Nominal: Substantiv, Eigenname, Pronomen, Artikel oder Zahl (auch unbekannte Deklarationen). Komplexität O(K).
pub fn nominal(w: &Wd) -> bool {
    w.number || w.declared || lesart_any(w, |t| tags::any_prefix(t, &["SUB", "EIG", "PRO", "ART"]))
}

/// Attributiv verwendbares Adjektiv (ADJ außer rein prädikativen Lesarten). Komplexität O(K).
pub fn attributiv(w: &Wd) -> bool {
    lesart_any(w, |t| t.starts_with("ADJ") && !t.starts_with("ADJ:PRD"))
}

/// Präposition-Lesart vorhanden. Komplexität O(K).
pub fn praep(w: &Wd) -> bool {
    lesart_any(w, |t| t.starts_with("PRP"))
}

/// Neutrum-Substantiv: jede Lesart ein Substantiv im Neutrum. Komplexität O(K).
pub fn neutrum_nomen(w: &Wd) -> bool {
    !w.declared && lesarten_alle(w, |t| t.starts_with("SUB") && t.contains(":NEU"))
}

/// Personalpronomen als Subjekt wie „ich“, „er“, „sie“, „es“ (Kleinschreibung ignoriert), nach der Wortform.
/// GL-P3: Die Lexik trägt für „der“ und „die“ eine PRO:PER:NOM-Lesart (Lemma „der“); sie zählt nicht als Personalpronomen,
/// sonst wäre ein Nominativ-Artikel-NP als Pronomen gewertet (Konfidenz 930 statt 850). Komplexität O(1).
pub fn personal(w: &Wd) -> bool {
    tags::personal_subject_ci(w.text)
}

/// Neutrales Personalpronomen „es“ (Lexik: PRO:PER mit Genus NEU). Es kann Bezugswort eines Relativpronomens „das“ sein
/// (Ich sah es, das er nahm); deshalb nur als Hinweis. Komplexität O(K).
pub fn pronomen_es(w: &Wd) -> bool {
    !w.declared
        && w.text.eq_ignore_ascii_case("es")
        && lesart_any(w, |t| t.starts_with("PRO:PER") && t.contains(":NEU"))
}

/// Adjektiv in Grundform: die Wortform ist das Lemma einer ADJ-Lesart (ohne Flexionsendung wie in „langem“ oder „kurzem“).
/// Komplexität O(K).
pub fn adjektiv_grundform(w: &Wd) -> bool {
    !w.declared
        && w.an
            .iter()
            .any(|a| a.tag.starts_with("ADJ") && &*a.lemma == w.text)
}

/// Subjekt des Teilsatzes möglich: Nominativ (Pronomen, Artikel, Eigenname) oder Subjektpronomen. Kein gewöhnliches
/// Substantiv und kein attributives Adjektiv an dieser Stelle (dann könnte „das“ ein Artikel sein). Komplexität O(K).
pub fn subjekt_faehig(w: &Wd) -> bool {
    if w.declared || w.number || lesart_any(w, |t| t.starts_with("SUB")) || attributiv(w) {
        return false;
    }
    let nom = lesart_any(w, |t| {
        tags::prefixed_nom(
            t,
            &["ART", "PRO:PER", "PRO:DEM", "PRO:IND", "PRO:POS", "EIG"],
        )
    });
    nom || tags::personal_subject_ci(w.text)
}

/// Subjekt „ihr“ (2. Person Plural Nominativ). Komplexität O(K).
pub fn ihr_subjekt(w: &Wd) -> bool {
    lesart_any(w, |t| t.starts_with("PRO:PER:NOM:PLU") && t.contains(":2"))
}

/// Finite Lesart, die mit dem Subjekt „ihr“ kongruiert (Person 2, Plural). Komplexität O(K).
pub fn kompatibel_finit(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| tags::finite(&a.tag).is_some_and(|f| f.person == b'2' && f.number == "PLU"))
}

/// Unbekanntes Wort: keine Lesart (auch deklarierte Wörter und Zahlen ohne Analyse). Komplexität O(1).
pub fn unknown(w: &Wd) -> bool {
    w.an.is_empty()
}

/// Finite Verbform ohne nominale, adjektivische, adverbiale, pronominale oder konjunktionale Lesart; so bleibt
/// ein Substantiv mit gleichlautender finiter Lesart (z. B. „Nacht“) außen vor. Komplexität O(K).
pub fn finit_verb_form(w: &Wd) -> bool {
    !w.declared
        && !w.number
        && w.any_finite()
        && !lesart_any(w, |t| {
            tags::any_prefix(
                t,
                &[
                    "SUB", "EIG", "ADJ", "ADV", "ART", "PRO", "PRP", "KON", "NUM",
                ],
            )
        })
}

/// Eine Lesart trägt einen Nominativ (Subjektkandidat). Komplexität O(K).
pub fn nominativ(w: &Wd) -> bool {
    lesart_any(w, |t| t.contains(":NOM"))
}

/// Vorwort-Trennung zwischen Wort f-1 und Wort f. Satzanfang bei f = 0 nur nach Satzgrenze oder Anführungszeichen,
/// sonst None. None auch bei anderem Satzzeichen oder ungültigem Byte-Span. Komplexität O(Länge des Zwischenraums).
pub fn lookahead(text: &str, s: &SentenceView, f: usize) -> Option<Lookahead> {
    let w = s.worte.get(f)?;
    if f == 0 {
        let before = text.get(..w.wd.start as usize)?.trim_end();
        let satzgrenze = before.is_empty()
            || before.ends_with(['.', '!', '?', '…', '„', '“', '"', '»', '«', '‚', '‘']);
        return if satzgrenze {
            Some(Lookahead::Anfang)
        } else {
            None
        };
    }
    let prev = s.worte.get(f - 1)?;
    let between = text.get(prev.wd.end as usize..w.wd.start as usize)?;
    let t = between.trim();
    if t.is_empty() {
        Some(Lookahead::Leer)
    } else if t == "," {
        Some(Lookahead::Komma)
    } else {
        None
    }
}

/// Der Teilsatz endet möglicherweise finit (eine Lesart des letzten Wortes ist finit). Diese Blockade ist bewusst
/// weit gefasst: schon eine Möglichkeit für eine Konjunktion verhindert einen Befund. Komplexität O(K).
pub fn ends_finit_block(sub: &[Wort<'_, '_>]) -> bool {
    sub.last().is_some_and(|x| x.wd.any_finite())
}

/// Klar finit (eindeutige Verbform, keine nichtfinite oder klar nominale Lesart), wie clause::clearly_finite.
/// Komplexität O(K).
pub fn certain_finit(w: &Wd) -> bool {
    clearly_finite(w)
}
