// W7-GrammatikEngine: Satzsicht der Familie ZEICHEN (Owner M4-D12), vorbehaltlich C0.
// Baut je Satz die Tokensicht aus der Segmentation und die Wortanalysen über rules::words::analyze (Lexicon::analyze).
// Keine eigene Tokenisierung, kein Satzschnitt. Satzanfang: erstes Wort außerhalb der Erwähnungen (wie rules::sentence).
// Komplexität je Satz: O(T + W · K) mit T Tokens, W Wörtern, K Lesarten je Wort (höchstens 64).
use crate::contract::{token_flags, Lexicon, Region, Segmentation, Sentence, TokenKind};
// Hilfsfunktionen zu Absatzumbrüchen: beginnt_fortsetzung, absatz_beginnt_fortsetzung (unten).
// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: gemeinsame Wortsicht je Satz (rules::sicht) als Quelle.
use crate::rules::sicht::SatzView;
use crate::rules::words::{analyze, Wd};

/// Satzzeichen, die einen Satz für die Regeln der Familie ausschließen (Anführung, Klammer, Doppelpunkt, Semikolon,
/// Schrägstrich). Gedankenstriche (STRICH) und Komma/Bindestrich prüft jede Regel gesondert.
pub const AUSSCHLUSS: &[&str] = &[
    "„", "“", "”", "«", "»", "\"", "‚", "‘", "’", "‹", "›", "(", ")", "[", "]", ":", ";", "/",
];

/// Gedankenstriche (Halbgeviert- und Geviertstrich).
pub const STRICH: &[&str] = &["–", "—"];

/// Wortanalyse eines Tokens: aus der gemeinsamen Sicht des Satzes geteilt oder eigen gebildet (Rückfall, wenn das Token dort
/// nicht mit demselben Satzanfangs-Flag vorliegt). F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0.
pub enum WdRef<'a> {
    Geteilt(&'a Wd<'a>),
    Eigen(Wd<'a>),
}

impl<'a> WdRef<'a> {
    /// Die Wortanalyse, unabhängig von ihrer Herkunft.
    pub fn wd(&self) -> &Wd<'a> {
        match self {
            WdRef::Geteilt(w) => w,
            WdRef::Eigen(w) => w,
        }
    }
}

/// Ein Token des Satzes mit Textform und, bei Wörtern und Zahlen außerhalb von Erwähnungen, der Wortsicht.
pub struct Tok<'a> {
    pub kind: TokenKind,
    pub start: u32,
    pub end: u32,
    pub flags: u16,
    pub text: &'a str,
    pub wd: Option<WdRef<'a>>,
}

/// Sicht eines Satzes: alle Tokens in Reihenfolge (Leerraum eingeschlossen).
pub struct Sicht<'a> {
    pub satz: Sentence,
    pub toks: Vec<Tok<'a>>,
}

/// Beginnt der Text ab Token `index` (über Leerraum und Umbrüche hinweg) mit einer Fortsetzung der Zeile: ein Kleinwort oder
/// ein Satzzeichen, das kein Anführungszeichen ist. Im PDF-Text entstehen so Absatzumbrüche mitten im Satz.
pub fn starts_continuation(text: &str, seg: &Segmentation, index: usize) -> bool {
    let Some(t) = seg.tokens.get(index..).and_then(|r| {
        r.iter().find(|t| {
            !matches!(
                t.kind,
                TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak
            )
        })
    }) else {
        return false;
    };
    match t.kind {
        TokenKind::Word => text
            .get(t.start as usize..t.end as usize)
            .and_then(|w| w.chars().next())
            .is_some_and(|c| c.is_lowercase()),
        TokenKind::Punct => matches!(
            text.get(t.start as usize..t.end as usize),
            Some(
                "." | ","
                    | ";"
                    | ":"
                    | "!"
                    | "?"
                    | ")"
                    | "–"
                    | "—"
                    | "“"
                    | "”"
                    | "’"
                    | "»"
                    | "«"
                    | "›"
            )
        ),
        _ => false,
    }
}

/// Satzanfänge, die im Erzähltext einen neuen Absatz eröffnen (geschlossene Liste, kleingeschrieben verglichen).
const SATZANFAENGE: &[&str] = &[
    "der", "die", "das", "ein", "eine", "einen", "einem", "einer", "er", "sie", "es", "ich", "wir",
    "man", "und", "aber", "doch", "dann", "nun", "so", "als", "wenn", "auch", "jetzt", "hier",
    "dort", "da", "wo", "ob", "weil", "dass", "daß", "wie", "mein", "dein", "sein", "ihr", "unser",
    "euer", "nur", "noch",
];

/// Großgeschriebene Funktionswörter, die mitten im Satz nur in Versen oder Titelzeilen vorkommen.
pub const GROSS_FUNKTION: &[&str] = &[
    "und", "oder", "die", "der", "das", "ein", "eine", "er", "sie", "es", "ich", "wir", "nicht",
    "aber", "doch", "so", "als", "wenn", "dass", "daß", "ob", "wie", "man",
];

/// Beginnt der folgende Absatz nach Index `index` mit einem großgeschriebenen Satzanfang aus der Liste, und kommt in seinen
/// ersten Wörtern kein großgeschriebenes Funktionswort mitten im Satz vor (Vers)? Gibt es keinen folgenden Absatz
/// (Textende), gilt das als erfüllt.
pub fn follows_satzanfang(text: &str, seg: &Segmentation, index: usize) -> bool {
    let Some(rest) = seg.tokens.get(index..) else {
        return true;
    };
    let Some(off) = rest.iter().position(|t| {
        !matches!(
            t.kind,
            TokenKind::Space | TokenKind::SoftBreak | TokenKind::BlockBreak
        )
    }) else {
        return true;
    };
    let Some(t) = rest.get(off) else { return true };
    if t.kind != TokenKind::Word {
        return false;
    }
    let Some(word) = text.get(t.start as usize..t.end as usize) else {
        return false;
    };
    if !(word.chars().next().is_some_and(|c| c.is_uppercase())
        && SATZANFAENGE.contains(&word.to_lowercase().as_str()))
    {
        return false;
    }
    // Die ersten Wörter des Absatzes: ein großgeschriebenes Funktionswort mitten darin spricht für einen Vers.
    let middle = rest[off + 1..]
        .iter()
        .take_while(|t| t.kind != TokenKind::BlockBreak)
        .filter(|t| t.kind == TokenKind::Word)
        .take(10);
    !middle.into_iter().any(|t| {
        text.get(t.start as usize..t.end as usize).is_some_and(|w| {
            w.chars().next().is_some_and(|c| c.is_uppercase())
                && GROSS_FUNKTION.contains(&w.to_lowercase().as_str())
        })
    })
}

/// Beginnt der Absatz (Block zwischen Absatzumbrüchen), der Token `index` enthält, mit einer Fortsetzung?
pub fn paragraph_starts_continuation(text: &str, seg: &Segmentation, index: usize) -> bool {
    let mut j = index.min(seg.tokens.len());
    while j > 0 {
        j -= 1;
        if seg.tokens[j].kind == TokenKind::BlockBreak {
            return starts_continuation(text, seg, j + 1);
        }
    }
    starts_continuation(text, seg, 0)
}

impl<'a> Sicht<'a> {
    /// None bei ungültigen Views, Teilsätzen außerhalb des Textes oder abgeschnittenen Analysen (dann kein Befund).
    /// F2-07/F2-08 Vormerkung Vertragsfassung 2 – vorbehaltlich C0: `quelle` ist die gemeinsame Wortsicht des Satzes (oder None).
    /// Eine Analyse wird nur übernommen, wenn das Token dort mit demselben Satzanfangs-Flag analysiert wurde; sonst wird wie
    /// bisher analysiert. Das Ergebnis ist damit dasselbe wie ohne Quelle.
    pub fn build(
        text: &'a str,
        seg: &Segmentation,
        satz: &Sentence,
        lex: &dyn Lexicon,
        region: Region,
        source: Option<&'a SatzView<'a>>,
    ) -> Option<Sicht<'a>> {
        let slice = seg
            .tokens
            .get(satz.tok_start as usize..satz.tok_end as usize)?;
        let positionen =
            source.map(|q| q.positionen(satz.tok_start as usize, satz.tok_end as usize));
        let mut toks: Vec<Tok<'a>> = Vec::with_capacity(slice.len());
        let mut first = true;
        for (k, t) in slice.iter().enumerate() {
            let txt = text.get(t.start as usize..t.end as usize)?;
            let mut wd: Option<WdRef<'a>> = None;
            if matches!(t.kind, TokenKind::Word | TokenKind::Number)
                && t.flags & token_flags::MENTION == 0
            {
                let geteilt = match (source, positionen.as_ref()) {
                    (Some(q), Some(pos)) => pos
                        .get(k)
                        .copied()
                        .flatten()
                        .filter(|&p| q.anfang.get(p) == Some(&first))
                        .and_then(|p| q.worte.get(p)),
                    _ => None,
                };
                let entry = match geteilt {
                    Some(w) => WdRef::Geteilt(w),
                    None => WdRef::Eigen(analyze(text, t, first, lex, region)?),
                };
                if entry.wd().truncated {
                    return None;
                }
                first = false;
                wd = Some(entry);
            }
            toks.push(Tok {
                kind: t.kind,
                start: t.start,
                end: t.end,
                flags: t.flags,
                text: txt,
                wd,
            });
        }
        Some(Sicht { satz: *satz, toks })
    }

    /// Index des ersten Tokens ohne Leerraum.
    pub fn erstes(&self) -> Option<usize> {
        self.toks.iter().position(|t| t.kind != TokenKind::Space)
    }

    /// Index des letzten Tokens ohne Leerraum.
    pub fn last(&self) -> Option<usize> {
        self.toks.iter().rposition(|t| t.kind != TokenKind::Space)
    }

    /// Index des vorherigen Tokens ohne Leerraum vor k.
    pub fn before(&self, k: usize) -> Option<usize> {
        (0..k.min(self.toks.len()))
            .rev()
            .find(|&j| self.toks[j].kind != TokenKind::Space)
    }

    /// Index des nächsten Tokens ohne Leerraum nach k.
    pub fn afterwards(&self, k: usize) -> Option<usize> {
        let from = k.checked_add(1)?;
        (from..self.toks.len()).find(|&j| self.toks[j].kind != TokenKind::Space)
    }

    /// Wortsicht des Tokens k, falls vorhanden.
    pub fn wort(&self, k: usize) -> Option<&Wd<'a>> {
        self.toks.get(k)?.wd.as_ref().map(|r| r.wd())
    }

    /// Indizes aller Wort- und Zahltokens in Reihenfolge.
    pub fn worte(&self) -> Vec<usize> {
        (0..self.toks.len())
            .filter(|&k| matches!(self.toks[k].kind, TokenKind::Word | TokenKind::Number))
            .collect()
    }

    /// Enthält der Satz ein Satzzeichen-Token mit einem der genannten Zeichen?
    pub fn has_zeichen(&self, zeichen: &[&str]) -> bool {
        self.toks
            .iter()
            .any(|t| t.kind == TokenKind::Punct && zeichen.contains(&t.text))
    }

    /// Enthält der Satz direkte Rede oder eine Erwähnung?
    pub fn rede_or_mention(&self) -> bool {
        self.toks
            .iter()
            .any(|t| t.flags & (token_flags::IN_SPEECH | token_flags::MENTION) != 0)
    }
}
