// W7-GrammatikEngine GL-P2 Runde 2: gemeinsame Strukturschicht (Brief-, Überschrifts-, Listen- und Zeilenstruktur) für die
// Familien ZEICHEN (Schlusszeichen am Absatzende) und KONTEXT (Briefkontext, kontext/brief.rs). Eine Schicht, kein zweiter
// Briefdetektor: Die Helfer stammen unverändert aus kontext/brief.rs (GL-P3), dort wird nur noch re-exportiert und importiert.
// Lesen ausschließlich die Vertragsviews (Segmentation: Tokens, Sätze, Absatzgrenzen über BlockBreak). Keine Wortlisten außer
// den Grußformeln, die schon in kontext/brief.rs standen.
use crate::contract::{analysis_flags, Segmentation, Sentence, Token, TokenKind};
use crate::rules::words::{first_upper, Wd};
use crate::rules::Ctx;

/// Titel, die einen Vokativ eröffnen.
pub(crate) const TITEL: &[&str] = &["Herr", "Herrn", "Frau", "Fräulein"];

/// Weitere Wörter einer förmlichen Anredezeile (zusätzlich zu TITEL).
pub(crate) const ANREDE_TITEL: &[&str] = &["Damen", "Herren", "Dr", "Prof"];

/// Anredewörter, die nur mit Titel förmlich sind („Liebe Anna,“ ist eine Duzanrede).
pub(crate) const ANREDE_MIT_TITEL: &[&str] =
    &["Liebe", "Lieber", "Liebes", "Hallo", "Grüß", "Guten"];

/// Grußformeln als Folgen von Wörtern (Kontextliste für den Briefkontext, ohne Normbezug).
pub(crate) const GRUSSFORMELN: &[&[&str]] = &[
    &["Mit", "freundlichen", "Grüßen"],
    &["Mit", "freundlichen", "Grüssen"],
    &["Mit", "freundlichem", "Gruß"],
    &["Mit", "freundlichen", "Gruß"],
    &["Mit", "lieben", "Grüßen"],
    &["Mit", "besten", "Grüßen"],
    &["Freundliche", "Grüße"],
    &["Freundliche", "Grüsse"],
    &["Herzliche", "Grüße"],
    &["Herzlichen", "Grüßen"],
    &["Herzlichen", "Gruß"],
    &["Herzliche", "Grüsse"],
    &["Liebe", "Grüße"],
    &["Viele", "Grüße"],
    &["Beste", "Grüße"],
    &["Hochachtungsvoll"],
];

/// Vokativ aus Titel und Name: erstes Titeltoken, letztes Namenstoken, Kommatoken (Tokenindizes).
#[derive(Clone, Copy)]
pub(crate) struct Vokativ {
    pub(crate) anfang: usize,
    pub(crate) namensende: usize,
    pub(crate) komma: usize,
}

/// Zeile am Absatz- oder Textanfang (höchstens zwölf Tokens ohne Leerraum bis zum Zeilenende).
#[derive(Clone)]
pub(crate) struct Line {
    pub(crate) erste: usize,
    pub(crate) letzte: usize,
    pub(crate) last_word: usize,
    pub(crate) formal: bool,
}

/// Wortform eines Tokens; leer bei ungültigem Byte-Span. Komplexität O(Länge des Wortes).
pub(crate) fn form<'a>(text: &'a str, t: &Token) -> &'a str {
    text.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// Nächstes Token nach k ohne Leerraum. Komplexität O(Leerraum).
pub(crate) fn naechstes(seg: &Segmentation, k: usize) -> Option<usize> {
    let mut j = k + 1;
    loop {
        let t = seg.tokens.get(j)?;
        if t.kind != TokenKind::Space {
            return Some(j);
        }
        j += 1;
    }
}

/// Ist das Token k ein Satzzeichen mit der angegebenen Form? Komplexität O(1).
pub(crate) fn is_zeichen(text: &str, seg: &Segmentation, k: usize, zeichen: &str) -> bool {
    seg.tokens
        .get(k)
        .is_some_and(|t| t.kind == TokenKind::Punct && form(text, t) == zeichen)
}

/// Vokativ aus Titel und Name, der beim Token k beginnt: Titel, optional „Dr.“ oder „Prof.“, ein oder zwei
/// großgeschriebene Namenswörter, Komma. Komplexität O(1).
pub(crate) fn vokativ_at(text: &str, seg: &Segmentation, k: usize) -> Option<Vokativ> {
    let t = seg.tokens.get(k)?;
    if t.kind != TokenKind::Word || !TITEL.contains(&form(text, t)) {
        return None;
    }
    let mut j = naechstes(seg, k)?;
    if seg
        .tokens
        .get(j)
        .is_some_and(|x| x.kind == TokenKind::Word && matches!(form(text, x), "Dr" | "Prof"))
    {
        let p = naechstes(seg, j)?;
        if is_zeichen(text, seg, p, ".") {
            j = naechstes(seg, p)?;
        }
    }
    let mut namensende: Option<usize> = None;
    for _ in 0..2 {
        let nt = seg.tokens.get(j)?;
        if nt.kind != TokenKind::Word || !first_upper(form(text, nt)) {
            break;
        }
        namensende = Some(j);
        j = naechstes(seg, j)?;
    }
    let ende = namensende?;
    if is_zeichen(text, seg, j, ",") {
        Some(Vokativ {
            anfang: k,
            namensende: ende,
            komma: j,
        })
    } else {
        None
    }
}

/// Vokative im Bereich [von, bis) mit dem Komma vor bis. Komplexität O(Bereich · 3).
pub(crate) fn vokative(text: &str, seg: &Segmentation, from: usize, to: usize) -> Vec<Vokativ> {
    (from..to)
        .filter_map(|k| vokativ_at(text, seg, k))
        .filter(|v| v.komma < to)
        .collect()
}

/// Zeile ab dem Absatzanfang p: Tokens bis zum ersten Zeilen- oder Absatzende. Nur wenn das letzte Token ein Komma
/// oder Ausrufezeichen ist. Förmlich: „Sehr geehrte …“, oder ein Anredewort mit Titel. Komplexität O(12).
pub(crate) fn line_ab(text: &str, seg: &Segmentation, p: usize) -> Option<Line> {
    let mut toks: Vec<usize> = Vec::new();
    let mut k = p;
    while let Some(t) = seg.tokens.get(k) {
        match t.kind {
            TokenKind::SoftBreak | TokenKind::BlockBreak => break,
            TokenKind::Space => {}
            _ => {
                toks.push(k);
                if toks.len() > 12 {
                    return None;
                }
            }
        }
        k += 1;
    }
    let letzte = *toks.last()?;
    let endzeichen = seg.tokens.get(letzte)?;
    if endzeichen.kind != TokenKind::Punct || !matches!(form(text, endzeichen), "," | "!") {
        return None;
    }
    let worte: Vec<(usize, &str)> = toks
        .iter()
        .filter_map(|&j| {
            seg.tokens
                .get(j)
                .filter(|t| t.kind == TokenKind::Word)
                .map(|t| (j, form(text, t)))
        })
        .collect();
    if worte.len() < 2 {
        return None;
    }
    let w0 = worte.first().map_or("", |x| x.1);
    let w1 = worte.get(1).map_or("", |x| x.1);
    let sehr = w0 == "Sehr" && (w1.starts_with("geehrt") || w1.starts_with("verehrt"));
    let with_title = ANREDE_MIT_TITEL.contains(&w0)
        && worte
            .iter()
            .any(|x| TITEL.contains(&x.1) || ANREDE_TITEL.contains(&x.1));
    let letztes_wort = worte.last().map_or(p, |x| x.0);
    Some(Line {
        erste: p,
        letzte,
        last_word: letztes_wort,
        formal: sehr || with_title,
    })
}

/// Zeilen an jedem Absatz- oder Textanfang vor dem Tokenindex bis. Komplexität O(bis · 12).
pub(crate) fn lines_before(text: &str, seg: &Segmentation, bis: usize) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::new();
    let mut absatzanfang = true;
    for k in 0..bis.min(seg.tokens.len()) {
        let Some(t) = seg.tokens.get(k) else { break };
        match t.kind {
            TokenKind::BlockBreak => absatzanfang = true,
            TokenKind::Space | TokenKind::SoftBreak => {}
            _ => {
                if absatzanfang {
                    absatzanfang = false;
                    if let Some(z) = line_ab(text, seg, k) {
                        out.push(z);
                    }
                }
            }
        }
    }
    out
}

/// Eine Grußformel aus GRUSSFORMELN steht im Text (Wörter ohne Leerraum dazwischen). Komplexität O(T · L).
pub(crate) fn greeting_im_text(text: &str, seg: &Segmentation) -> bool {
    let nz: Vec<usize> = (0..seg.tokens.len())
        .filter(|&j| {
            seg.tokens
                .get(j)
                .is_some_and(|t| t.kind != TokenKind::Space)
        })
        .collect();
    (0..nz.len()).any(|p| {
        GRUSSFORMELN.iter().any(|g| {
            g.iter().enumerate().all(|(m, word)| {
                nz.get(p + m)
                    .and_then(|&j| seg.tokens.get(j))
                    .is_some_and(|t| t.kind == TokenKind::Word && form(text, t) == *word)
            })
        })
    })
}

/// Briefkontextmerkmal des Textes (M5-A5, Vorfilter des Zweigs c): ein Vokativ aus Titel und Name oder eine förmliche
/// Anredezeile an einem Absatzanfang. Notwendig für jeden Befund des Zweigs: der Vokativ im Satz (vok_start) ist selbst
/// ein Vokativ im Text, und jeder Befund über die Anredezeile setzt eine förmliche Anredezeile im Text voraus. Die
/// Grußformel fehlt hier mit Absicht. Sie wirkt nur zusammen mit einer Anredezeile (brief verlangt beides), daher ergibt
/// sie für das Merkmal nichts, kostet aber einen vollen Textlauf. Die Absatzanfänge folgen zeilen_vor, hier über den
/// ganzen Text. Wird einmal je Prüfung ermittelt. Komplexität O(T · 12).
pub fn briefkontext_im_text(text: &str, seg: &Segmentation) -> bool {
    if (0..seg.tokens.len()).any(|k| vokativ_at(text, seg, k).is_some()) {
        return true;
    }
    let mut absatzanfang = true;
    for (k, t) in seg.tokens.iter().enumerate() {
        match t.kind {
            TokenKind::BlockBreak => absatzanfang = true,
            TokenKind::Space | TokenKind::SoftBreak => {}
            _ => {
                if absatzanfang {
                    absatzanfang = false;
                    if line_ab(text, seg, k).is_some_and(|z| z.formal) {
                        return true;
                    }
                }
            }
        }
    }
    false
}

// ---------------------------------------------------------------- GL-P2 Runde 2: Absatzart und Absatzgrenzen

/// Art des Absatzes (Block zwischen Absatzumbrüchen), in dem ein Satz liegt. Nur Prosa darf ein fehlendes Schlusszeichen melden.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Absatzart {
    /// Fließtext ohne besonderes Zeilenmuster.
    Prosa,
    /// Aufzählung: Ordnungszahl oder Aufzählungszeichen am Absatzanfang.
    Liste,
    /// Briefteil: förmliche Anredezeile, Vokativ, Grußformel, Anschrift, Datum oder Namenszeile.
    Brief,
    /// Dialogzeile: Gedankenstrich oder Anführungszeichen am Absatzanfang.
    Dialog,
    /// Überschrift: kurzer Block ohne Satzzeichen im Innern.
    Ueberschrift,
}

/// Grenzen des Absatzes (Block zwischen BlockBreak-Tokens), der das Token `von` enthält: erstes Token und Endtoken (exklusiv).
pub(crate) fn paragraph_boundaries(seg: &Segmentation, von: usize) -> (usize, usize) {
    let mut start = 0;
    for j in (0..von.min(seg.tokens.len())).rev() {
        if seg.tokens[j].kind == TokenKind::BlockBreak {
            start = j + 1;
            break;
        }
    }
    let ende = (von..seg.tokens.len())
        .find(|&j| seg.tokens[j].kind == TokenKind::BlockBreak)
        .unwrap_or(seg.tokens.len());
    (start, ende)
}

/// Hat der Absatz des Satzes vor diesem Satz mindestens einen weiteren Satz mit Schlusszeichen? Dann besteht der Absatz aus mehreren Sätzen.
pub(crate) fn paragraph_has_several_saetze(seg: &Segmentation, satz: &Sentence) -> bool {
    let (start, _) = paragraph_boundaries(seg, satz.tok_start as usize);
    seg.sentences.iter().any(|x| {
        (x.tok_start as usize) >= start
            && (x.tok_end as usize) <= satz.tok_start as usize
            && x.terminal != 0
    })
}

/// Enthält der Bereich [von, bis) eine Grußformel aus GRUSSFORMELN (Wörter ohne Leerraum dazwischen)? Wie gruss_im_text, nur im Absatz.
fn greeting_im_range(text: &str, seg: &Segmentation, von: usize, bis: usize) -> bool {
    let nz: Vec<usize> = (von..bis)
        .filter(|&j| {
            seg.tokens
                .get(j)
                .is_some_and(|t| !matches!(t.kind, TokenKind::Space | TokenKind::SoftBreak))
        })
        .collect();
    (0..nz.len()).any(|p| {
        GRUSSFORMELN.iter().any(|g| {
            g.iter().enumerate().all(|(m, wort)| {
                nz.get(p + m)
                    .and_then(|&j| seg.tokens.get(j))
                    .is_some_and(|t| t.kind == TokenKind::Word && form(text, t) == *wort)
            })
        })
    })
}

/// Art des Absatzes, in dem der Satz liegt. Reihenfolge: Liste, Brief, Dialog, Überschrift, sonst Prosa.
pub(crate) fn absatzart(text: &str, seg: &Segmentation, satz: &Sentence) -> Absatzart {
    let (start, ende) = paragraph_boundaries(seg, satz.tok_start as usize);
    let toks: Vec<usize> = (start..ende)
        .filter(|&j| {
            seg.tokens
                .get(j)
                .is_some_and(|t| !matches!(t.kind, TokenKind::Space | TokenKind::SoftBreak))
        })
        .collect();
    let Some(&erstes) = toks.first() else {
        return Absatzart::Prosa;
    };
    let Some(t0) = seg.tokens.get(erstes) else {
        return Absatzart::Prosa;
    };
    let t1 = toks.get(1).and_then(|&j| seg.tokens.get(j));
    let ordnungszahl = t0.kind == TokenKind::Number
        && t1.is_some_and(|t| t.kind == TokenKind::Punct && matches!(form(text, t), "." | ")"));
    let aufzaehlungszeichen =
        t0.kind == TokenKind::Punct && matches!(form(text, t0), "-" | "•" | "*" | "–");
    if ordnungszahl || aufzaehlungszeichen {
        return Absatzart::Liste;
    }
    let anrede = line_ab(text, seg, erstes).is_some_and(|z| z.formal);
    let vokativ = !vokative(text, seg, start, ende).is_empty();
    let greeting = greeting_im_range(text, seg, start, ende);
    let number = toks.iter().any(|&j| {
        seg.tokens
            .get(j)
            .is_some_and(|t| t.kind == TokenKind::Number)
    });
    let point = toks.iter().any(|&j| {
        seg.tokens
            .get(j)
            .is_some_and(|t| t.kind == TokenKind::Punct && form(text, t) == ".")
    });
    let namenszeile = toks.len() <= 4
        && toks.iter().all(|&j| {
            seg.tokens
                .get(j)
                .is_some_and(|t| t.kind == TokenKind::Word && first_upper(form(text, t)))
        });
    if anrede || vokativ || greeting || (number && point) || namenszeile {
        return Absatzart::Brief;
    }
    if t0.kind == TokenKind::Punct && matches!(form(text, t0), "–" | "—" | "„" | "»" | "\"")
    {
        return Absatzart::Dialog;
    }
    let satzzeichen = toks.iter().any(|&j| {
        seg.tokens.get(j).is_some_and(|t| {
            t.kind == TokenKind::Punct && matches!(form(text, t), "," | ";" | ":" | "!" | "?")
        })
    });
    if toks.len() <= 7 && !satzzeichen {
        return Absatzart::Ueberschrift;
    }
    Absatzart::Prosa
}

// ---------------------------------------------------------------- RA Runde 3: Aufzählungsstrich und Versmerkmal (eine Quelle)

/// Herkunft des vorherigen Nicht-Leerraum-Tokens beim Aufzählungsstrich.
enum Vorher {
    Umbruch,
    Doppelpunkt,
    Otherwise,
}

/// RA (Koordinator, Runde 3): Der Bindestrich an der absoluten Tokenposition k ist ein Listenzeichen oder gehört zu einer Aufzählung.
/// Listenzeichen sind Bindestriche am Absatzanfang, nach einem Zeilenumbruch oder direkt hinter einem Doppelpunkt („Anlagen: - Lebenslauf“).
/// Ab dem ersten Listenzeichen im Absatz sind alle weiteren Bindestriche Trennstriche der Liste; sie sind keine Gedankenstriche.
/// Komplexität O(Absatzlänge).
pub(crate) fn in_aufzaehlung(text: &str, seg: &Segmentation, k: usize) -> bool {
    let (start, _) = paragraph_boundaries(seg, k);
    let mut before: Option<Vorher> = None;
    for j in start..=k.min(seg.tokens.len().saturating_sub(1)) {
        let Some(t) = seg.tokens.get(j) else { break };
        match t.kind {
            TokenKind::Space => continue,
            TokenKind::SoftBreak | TokenKind::BlockBreak => {
                before = Some(Vorher::Umbruch);
                continue;
            }
            _ => {}
        }
        let dash =
            t.kind == TokenKind::Punct && matches!(form(text, t), "-" | "\u{2010}" | "\u{2011}");
        if dash
            && matches!(
                before,
                None | Some(Vorher::Umbruch) | Some(Vorher::Doppelpunkt)
            )
        {
            return true;
        }
        before = Some(if t.kind == TokenKind::Punct && form(text, t) == ":" {
            Vorher::Doppelpunkt
        } else {
            Vorher::Otherwise
        });
    }
    false
}

/// RA (Runde 2, Koordinator Punkt e; Runde 3 als Merkmal der Strukturschicht): Versmerkmal eines Wortes. Ein großgeschriebenes
/// Nicht-Nomen (kein „Sie“, kein Adjektiv), dessen Kleinschreibform im Lexikon belegt ist und das keine Nomen- oder Eigennamenlesart hat
/// („Daß dir der Tag …“, „Denn wer …“). Adjektive scheiden aus, sonst wären Aufzählungen wie „Deutsch -, Englisch - und …“ Verse.
/// Die Lexik fragt die Kleinschreibform, weil die großgeschriebene Form oft keine Analyse liefert. Komplexität O(K).
pub(super) fn versmerkmal(ctx: &Ctx, w: &Wd) -> bool {
    if w.declared
        || w.truncated
        || w.text == "Sie"
        || !w.text.chars().next().is_some_and(char::is_uppercase)
    {
        return false;
    }
    // Die großgeschriebene Form entscheidet über Nomen und Eigennamen („Abgaben“ ist ein Nomen, „abgaben“ nur eine Verbform).
    let gross = ctx.lex.analyze(w.text, false, ctx.region);
    if gross
        .candidates
        .iter()
        .any(|c| c.tag.starts_with("SUB") || c.tag.starts_with("EIG"))
    {
        return false;
    }
    let belege = ctx.lex.analyze(&w.lower(), false, ctx.region);
    if belege.flags & analysis_flags::TRUNCATED != 0 {
        return false;
    }
    !belege.candidates.is_empty()
        && belege.candidates.iter().all(|c| {
            !c.tag.starts_with("SUB") && !c.tag.starts_with("EIG") && !c.tag.starts_with("ADJ")
        })
}

/// RA (Koordinator, Runde 3): Verstext. Trägt der Anfang eines Teilsatzes nach Komma oder Semikolon das Versmerkmal, gehört der Satz zu einem
/// Vers oder Lied. Stellungs- und Zeichenregeln fragen diese eine Funktion ab. Die Strukturschicht sieht keinen Zeilenumbruch, weil
/// Gedichte im Quelltext in einem Absatz stehen. Komplexität O(Teilsätze · K).
pub(super) fn verstext<'a, 't: 'a>(
    ctx: &Ctx,
    teilanfaenge: impl IntoIterator<Item = &'a Wd<'t>>,
) -> bool {
    teilanfaenge.into_iter().any(|w| versmerkmal(ctx, w))
}
