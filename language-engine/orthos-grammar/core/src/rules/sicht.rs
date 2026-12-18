// W7-GrammatikEngine: Gemeinsame Wortsicht je Satz (Paket A), F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
// Die Wortsicht eines Satzes (Teilsätze mit ihren Wörtern und Analysen aus Lexicon::analyze) wird einmal je Satz gebildet
// und von der D1-Prüfung (sentence.rs) und allen Familienregeln geteilt. Die Bildung folgt sentence.rs: Satzanfang nur
// für das erste Wort des Satzes (über alle Teilsätze), leere Teilsätze entfallen, die Token-Flags bleiben je Wort erhalten.
// Abbruch: ungültiger Teilsatzindex, Token, das weder Wort noch Zahl ist, ungültiger Byte-Bereich einer Analyse oder
// abgeschnittene Analyse machen die Sicht ungültig (None). Alle Verbraucher brechen dann ohne Befund ab, wie bisher.
// Die Prüfung des Satz-Tokenbereichs (tok_start..tok_end) bleibt bei den Verbrauchern, die sie bisher vornahmen (D1, Kontext).
// Komplexität je Satz: O(W · K) mit W Wörtern und K Analysen je Wort (höchstens 64); einmal je Satz, nicht je Familie.
use super::words::{analyze_with, Wd};
use super::Ctx;
use crate::contract::{token_flags, Boundary, Lexicon, Region, Segmentation, TokenKind};
use std::cell::OnceCell;

/// Teilsatz der gemeinsamen Sicht: Bereich in SatzSicht::worte (Ende exklusiv), Endgrenze und Kennzeichen direkter Rede.
pub struct PartView {
    pub start: usize,
    pub end: usize,
    pub boundary: Boundary,
    /// Mindestens ein Token des Teilsatzes trägt token_flags::IN_SPEECH (Familien: keine Befunde im Teilsatz).
    pub rede: bool,
    /// Index des Satzzeichen-Tokens, das den Teilsatz beendet (Clause::end_token; KOMMA, M4-D13).
    pub ende: u32,
}

/// Wortsicht eines Satzes: alle Wörter in der Reihenfolge der Teilsätze, je Wort die Token-Flags, je Teilsatz ein Bereich.
pub struct SatzView<'a> {
    pub worte: Vec<Wd<'a>>,
    pub parts: Vec<PartView>,
    /// Index des Tokens je Wort (parallel zu `worte`), damit andere Familien dieselbe Analyse wiederverwenden können.
    pub tok: Vec<u32>,
    /// Satzanfangs-Flag, mit dem das Wort analysiert wurde (parallel zu `worte`). Eine Analyse gilt nur für dieses Flag.
    pub anfang: Vec<bool>,
}

impl<'a> SatzView<'a> {
    /// Baut die Sicht über die Teilsätze `teil_idx` (Indizes in seg.clauses, in Reihenfolge). None bei ungültigem
    /// Teilsatzindex, Nicht-Wort-Token, ungültigem Byte-Bereich oder abgeschnittener Analyse. F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
    pub fn build(
        text: &'a str,
        seg: &Segmentation,
        part_idx: &[usize],
        lex: &dyn Lexicon,
        region: Region,
    ) -> Option<SatzView<'a>> {
        Self::build_with(text, seg, part_idx, lex, region, false, false)
    }

    /// Wie bauen; mit `komp` erhalten unbekannte Komposita die Nomenlesarten ihres Grundworts (Paket 13, Nominalphrasen-Sicht).
    pub fn build_with(
        text: &'a str,
        seg: &Segmentation,
        teil_idx: &[usize],
        lex: &dyn Lexicon,
        region: Region,
        komp: bool,
        klein: bool,
    ) -> Option<SatzView<'a>> {
        // PERF-1b: Kapazität aus der Wortzahl der Teilsätze (obere Grenze, wie die Schleife sie schreibt); spart das Umkopieren
        // der wachsenden Vektoren je Satz. Die Ergebnisse sind unverändert.
        let wort_obergrenze: usize = teil_idx
            .iter()
            .map(|&ci| seg.clauses.get(ci).map_or(0, |c| c.words.len()))
            .sum();
        let mut worte: Vec<Wd<'a>> = Vec::with_capacity(wort_obergrenze);
        let mut teile: Vec<PartView> = Vec::with_capacity(teil_idx.len());
        let mut tok: Vec<u32> = Vec::with_capacity(wort_obergrenze);
        let mut start_je_word: Vec<bool> = Vec::with_capacity(wort_obergrenze);
        let mut first = true;
        for &ci in teil_idx {
            let c = seg.clauses.get(ci)?;
            if c.words.is_empty() {
                continue;
            }
            let start = worte.len();
            let mut rede = false;
            for &ti in &c.words {
                let t = seg.tokens.get(ti as usize)?;
                if !matches!(t.kind, TokenKind::Word | TokenKind::Number) {
                    return None;
                }
                rede |= t.flags & token_flags::IN_SPEECH != 0;
                let anfang = first;
                let w = analyze_with(text, t, anfang, lex, region, komp, klein)?;
                first = false;
                if w.truncated {
                    return None;
                }
                worte.push(w);
                tok.push(ti);
                start_je_word.push(anfang);
            }
            teile.push(PartView {
                start,
                end: worte.len(),
                boundary: c.end_boundary,
                rede,
                ende: c.end_token,
            });
        }
        if klein {
            klein_adjektive(&mut worte, &start_je_word, lex, region);
        }
        Some(SatzView {
            worte,
            parts: teile,
            tok,
            anfang: start_je_word,
        })
    }

    /// Wörter eines Teilsatzes der Sicht (Bereich, keine Kopie). F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
    pub fn word_range(&self, part: &PartView) -> &[Wd<'a>] {
        self.worte.get(part.start..part.end).unwrap_or(&[])
    }

    /// F5c: the words behind an insertion that two commas or two dashes bound right behind the part `index` („Die Folge
    /// waren, wie erwartet, lange Staus.“): the words of the part that follows the insertion; empty when the part does not
    /// end in such an insertion. Read by the copula check (families/copula.rs); the insertion itself is not handed over.
    pub fn behind_insertion(&self, index: usize) -> &[Wd<'a>] {
        let (Some(part), Some(insertion), Some(after)) = (
            self.parts.get(index),
            self.parts.get(index + 1),
            self.parts.get(index + 2),
        ) else {
            return &[];
        };
        if matches!(part.boundary, Boundary::Comma | Boundary::Dash)
            && insertion.boundary == part.boundary
        {
            self.word_range(after)
        } else {
            &[]
        }
    }

    /// Wortposition je Token des Satzbereichs `tok_start..tok_end` (Index = Token - tok_start; None, wenn das Token kein
    /// Wort der Sicht ist). Komplexität O(W + T). F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
    pub fn positionen(&self, tok_start: usize, tok_end: usize) -> Vec<Option<usize>> {
        let mut out: Vec<Option<usize>> = vec![None; tok_end.saturating_sub(tok_start)];
        for (p, &ti) in self.tok.iter().enumerate() {
            if let Some(slot) = (ti as usize)
                .checked_sub(tok_start)
                .and_then(|k| out.get_mut(k))
            {
                *slot = Some(p);
            }
        }
        out
    }
}

/// Paket 17: (Kasus, Numerus, Genus) eines Lexik-Tags (leere Zeichenkette, wenn das Merkmal fehlt); None ohne Kasus oder Numerus.
fn tag_tripel(tag: &str) -> Option<(&str, &str, &str)> {
    let (mut k, mut n, mut g) = ("", "", "");
    for t in tag.split(':') {
        match t {
            "NOM" | "AKK" | "DAT" | "GEN" => k = t,
            "SIN" | "PLU" => n = t,
            "MAS" | "FEM" | "NEU" => g = t,
            _ => {}
        }
    }
    (!k.is_empty() && !n.is_empty()).then_some((k, n, g))
}

/// Paket 17 (Kleinschreibsicht): Ein mitten im Satz großgeschriebenes Adjektiv zwischen Begleiter und großgeschriebenem Nomen („in der
/// Technische Universität“, „mit den Englische Sprache“) trägt in der Lexik nur Lesarten als substantiviertes Adjektiv. Es erhält die
/// attributiven Adjektivlesarten seiner Kleinschreibung; die Wörter tragen komp = true als Marke.
fn klein_adjektive(worte: &mut [Wd<'_>], anfang: &[bool], lex: &dyn Lexicon, region: Region) {
    for i in 1..worte.len().saturating_sub(1) {
        let (before, middle, after) = (&worte[i - 1], &worte[i], &worte[i + 1]);
        if anfang.get(i).copied().unwrap_or(true)
            || middle.number
            || middle.declared
            || !middle.first_upper()
            || middle.an.is_empty()
        {
            continue;
        }
        if !middle
            .an
            .iter()
            .all(|a| a.tag.starts_with("SUB:") && a.tag.ends_with(":ADJ"))
        {
            continue;
        }
        let before_begleiter = before.an.iter().any(|a| {
            a.tag.starts_with("ART:")
                || a.tag.starts_with("PRO:POS")
                || a.tag.starts_with("PRO:DEM")
                || a.tag.starts_with("PRO:IND")
        });
        // Passt das Wort als substantiviertes Adjektiv zum Begleiter (gemeinsames Merkmalstripel), ist es ein Nomen („des Kleinen Geburtstag“,
        // „unter den Verwundeten Geschenke“, „das Erste Zeitalter“): dann bleibt es bei der Standardsicht.
        let fits_as_nomen = before
            .an
            .iter()
            .filter(|a| a.tag.starts_with("ART:") || a.tag.starts_with("PRO:"))
            .filter_map(|a| tag_tripel(&a.tag))
            .any(|(vk, vn, vg)| {
                middle
                    .an
                    .iter()
                    .filter_map(|b| tag_tripel(&b.tag))
                    .any(|(k, n, g)| {
                        k == vk
                            && n == vn
                            && (n == "PLU" || g == vg || g.is_empty() || vg.is_empty())
                    })
            });
        if fits_as_nomen {
            continue;
        }
        let after_nomen = after.first_upper()
            && !after.number
            && !after.declared
            && after
                .an
                .iter()
                .any(|a| a.tag.starts_with("SUB:") && !a.tag.ends_with(":ADJ"));
        if !before_begleiter || !after_nomen {
            continue;
        }
        let klein_word: String = middle.text.chars().flat_map(char::to_lowercase).collect();
        let adj: Vec<super::words::An> = lex
            .analyze(&klein_word, false, region)
            .candidates
            .iter()
            .filter(|c| c.tag.starts_with("ADJ:") && !c.tag.starts_with("ADJ:PRD"))
            .map(|c| super::words::An {
                lemma: std::rc::Rc::clone(&c.lemma),
                tag: std::rc::Rc::clone(&c.tag),
            })
            .collect();
        if adj.is_empty() {
            continue;
        }
        let m = &mut worte[i];
        m.an = adj;
        m.komp = true;
        m.tb.set(u32::MAX);
    }
}

/// Zelle der Wortsicht eines Satzes: wird beim ersten Zugriff gebildet und danach von allen Verbrauchern des Satzes
/// geteilt (D1 und Familien). Ein Fehlschlag bleibt gespeichert, damit die Sicht nicht erneut gebildet wird.
/// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
pub struct ViewCell<'a> {
    zelle: OnceCell<Option<SatzView<'a>>>,
    /// P13: Nominalphrasen-Sicht mit Kompositum-Lesarten.
    komp: bool,
    /// P17: Kleinschreibsicht (großgeschriebene Begleiter und Adjektive mitten im Satz).
    klein: bool,
}

impl<'a> ViewCell<'a> {
    /// Leere Zelle für einen Satz. F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
    pub fn neu() -> ViewCell<'a> {
        ViewCell {
            zelle: OnceCell::new(),
            komp: false,
            klein: false,
        }
    }

    /// Paket 13: Zelle der Nominalphrasen-Sicht (unbekannte Komposita tragen die Nomenlesarten ihres Grundworts).
    pub fn new_komp() -> ViewCell<'a> {
        ViewCell {
            zelle: OnceCell::new(),
            komp: true,
            klein: false,
        }
    }

    /// Paket 17: Zelle der Kleinschreibsicht (großgeschriebene Begleiter und Adjektive mitten im Satz tragen die Lesarten der Kleinschreibung).
    pub fn new_klein() -> ViewCell<'a> {
        ViewCell {
            zelle: OnceCell::new(),
            komp: false,
            klein: true,
        }
    }

    /// Wörter der Sicht mit Kompositum-Lesarten (Bereiche im Text).
    pub fn komp_spans(&self) -> Vec<(u32, u32)> {
        self.zelle
            .get()
            .and_then(|z| z.as_ref())
            .map(|s| {
                s.worte
                    .iter()
                    .filter(|w| w.komp)
                    .map(|w| (w.start, w.end))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Wortsicht des Satzes (Bildung beim ersten Zugriff); None, wenn die Sicht ungültig ist. Komplexität O(1) nach der Bildung.
    /// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
    pub fn fetch(
        &self,
        ctx: &Ctx<'a, '_>,
        seg: &Segmentation,
        teil_idx: &[usize],
    ) -> Option<&SatzView<'a>> {
        self.zelle
            .get_or_init(|| {
                messe!(
                    crate::rules::profil::SICHT,
                    SatzView::build_with(
                        ctx.text, seg, teil_idx, ctx.lex, ctx.region, self.komp, self.klein
                    )
                )
            })
            .as_ref()
    }
}
