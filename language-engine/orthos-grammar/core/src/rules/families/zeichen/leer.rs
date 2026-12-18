// W7-GrammatikEngine J-1 (Gruppe B, Typografie und Zeichensetzung), vorbehaltlich C0.
// Familie ZEICHEN, satzweise auf Rohtokens und Text (kein Lexikonzugriff):
//   OG-DE-ZEICHEN-0013  doppeltes Leerzeichen innerhalb einer Zeile (error; geschützte Leerzeichen eingeschlossen).
//   OG-DE-ZEICHEN-0014  Leerzeichen vor Komma oder schließender Klammer, nach öffnender Klammer, Komma ohne Leerzeichen
//                       danach zwischen Wörtern (error); Leerzeichen vor Punkt (hint).
//   OG-DE-ZEICHEN-0015  Satzende ohne Leerzeichen vor einem Großbuchstaben (error), doppelter Leerraum nach dem Satzende
//                       (error), Ordnungszahl „1.Kapitel“ (hint).
//   OG-DE-ZEICHEN-0016  zwei Kommas oder zwei Punkte direkt hintereinander hinter einem Wort (error; Initialen hint).
//   OG-DE-ZEICHEN-0018  Bindestrich mit Leerraum vor dem zweiten Kompositumteil („Diäten- Erhöhung“, hint).
// Herkunft je Regel: LT-Regeln DOPPELTES_LEERZEICHEN, COMMA_PARENTHESIS_WHITESPACE, DE_SENTENCE_WHITESPACE,
// DE_DOUBLE_PUNCTUATION, DE_DASH (LGPL-2.1, G30); Umsetzung neu, Fachurteil nach G27 (J-0). Präzision vor Recall (G24):
// Verse, Einrückung, Zeilenenden, Auslassungen mit Leerzeichen („. . .“), Domains und Abkürzungen bleiben ohne Befund.
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, Sentence, Token, TokenKind};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Konfidenz sicherer Fehler (certain).
const KONF_FEHLER: u16 = 900;
/// Konfidenz von Hinweisen (unter 900; sichtbar nur als Hinweis, G24).
const KONF_HINWEIS: u16 = 850;

/// Text eines Tokens (leer, wenn außerhalb).
fn tok_text<'t>(text: &'t str, t: &Token) -> &'t str {
    text.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// Zeilen- oder Absatzumbruch an Position k?
fn umbruch(seg: &Segmentation, k: usize) -> bool {
    matches!(
        seg.tokens.get(k).map(|t| t.kind),
        Some(TokenKind::SoftBreak) | Some(TokenKind::BlockBreak)
    )
}

/// Satzschlusszeichen (Punkt, Ausrufe-, Fragezeichen, Auslassung als ein Zeichen) an Position k?
fn satzende_at(text: &str, seg: &Segmentation, k: usize) -> bool {
    seg.tokens.get(k).is_some_and(|t| {
        t.kind == TokenKind::Punct && matches!(tok_text(text, t), "." | "!" | "?" | "…")
    })
}

/// Leerraumfolgen aus zwei oder mehr Leerzeichen (geschützte eingeschlossen) in einem Leerraumtoken, absolute Byteposition.
/// Ein Tabulator beendet eine Folge (Tabulatorfolgen sind nie Befund).
fn folgen(text: &str, t: &Token) -> Vec<(u32, u32, String)> {
    let s = tok_text(text, t);
    // Ein einzelnes Leerzeichen (der häufige Fall) kann keine Folge sein: ohne Allokation zurückkehren (Laufzeit, J-1).
    if s.len() < 2 {
        return Vec::new();
    }
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut run: Option<(usize, usize)> = None;
    for (off, c) in s.char_indices() {
        if c != '\t' && c.is_whitespace() {
            run = Some(match run {
                Some((a, _)) => (a, off + c.len_utf8()),
                None => (off, off + c.len_utf8()),
            });
        } else if let Some(l) = run.take() {
            runs.push(l);
        }
    }
    if let Some(l) = run {
        runs.push(l);
    }
    runs.into_iter()
        // Genau zwei Leerzeichen sind der Befund; längere Folgen sind fast immer Layout (Briefkopf, Ausrichtung) und bleiben ohne Befund.
        .filter(|(a, b)| s.get(*a..*b).is_some_and(|x| x.chars().count() == 2))
        .map(|(a, b)| (t.start + a as u32, t.start + b as u32, s[a..b].to_string()))
        .collect()
}

/// Ersatz für eine Leerraumfolge: ein Leerzeichen; ein geschütztes Leerzeichen am Anfang bleibt erhalten.
fn replacement_empty(lauf: &str) -> String {
    if lauf.starts_with('\u{00A0}') {
        "\u{00A0}".to_string()
    } else {
        " ".to_string()
    }
}

fn finding(
    regel: u16,
    start: u32,
    end: u32,
    anker: &str,
    replacement: String,
    konf: u16,
    art: &str,
) -> Finding {
    Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: replacement,
            safety: EditSafety::SingleToken,
        }],
        konfidenz: konf,
        evidence: vec![
            ev("anchor", anker),
            ev("structure", art),
            ev("expected", ""),
        ],
    }
}

/// OG-DE-ZEICHEN-0013: doppeltes Leerzeichen. Einrückung nach Umbruch, Leerraum vor Umbruch und Leerraum nach Satzende
/// (Regel 0015) bleiben hier ohne Befund. Verse (Strukturschicht) sind ausgenommen.
pub fn pruefe_doppelleerzeichen(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, vers: bool) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0013") else {
        return;
    };
    if vers || ctx.disabled.is_from(regel) {
        return;
    }
    let from = satz.tok_start as usize;
    let to = (satz.tok_end as usize).min(seg.tokens.len().saturating_sub(1));
    for k in from..=to {
        let Some(t) = seg.tokens.get(k) else { break };
        if t.kind != TokenKind::Space || k == 0 || k + 1 >= seg.tokens.len() {
            continue;
        }
        if umbruch(seg, k - 1) || umbruch(seg, k + 1) || satzende_at(ctx.text, seg, k - 1) {
            continue;
        }
        for (a, b, lauf) in folgen(ctx.text, t) {
            let ersatz = replacement_empty(&lauf);
            // B-E2 (Katalog RK-E-126): doppelter Leerraum zwischen Wörtern ist eine Option mit Vorschlag (O), kein Fehler.
            ctx.push_with_kind(
                finding(regel, a, b, &lauf, ersatz, KONF_FEHLER, "leerraum"),
                Kind::Option,
            );
        }
    }
}

/// OG-DE-ZEICHEN-0014: Leerraum bei Satz- und Klammerzeichen. Ohne Befund in Versen.
pub fn check_satzzeichen_empty(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, vers: bool) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0014") else {
        return;
    };
    if vers || ctx.disabled.is_from(regel) {
        return;
    }
    let text = ctx.text;
    let von = satz.tok_start as usize;
    let bis = (satz.tok_end as usize).min(seg.tokens.len());
    for k in von..bis {
        let Some(t) = seg.tokens.get(k) else { break };
        let sequence = seg.tokens.get(k + 1);
        let after = seg.tokens.get(k + 2);
        match t.kind {
            TokenKind::Punct if tok_text(text, t) == "(" => {
                // Leerraum nach öffnender Klammer (Typ 1): nicht vor Umbruch oder Klammer zu.
                if let (Some(s), Some(n)) = (sequence, after) {
                    let im_satz_closed = (k + 2..bis).any(|j| {
                        seg.tokens
                            .get(j)
                            .is_some_and(|v| v.kind == TokenKind::Punct && tok_text(text, v) == ")")
                    });
                    if im_satz_closed
                        && s.kind == TokenKind::Space
                        && !umbruch(seg, k + 2)
                        && !(n.kind == TokenKind::Punct && tok_text(text, n) == ")")
                    {
                        let lauf = tok_text(text, s).to_string();
                        ctx.push(finding(
                            regel,
                            s.start,
                            s.end,
                            &lauf,
                            String::new(),
                            KONF_FEHLER,
                            "klammer-leerraum",
                        ));
                    }
                }
            }
            TokenKind::Space => {
                let Some(s) = sequence else { continue };
                if k == 0 || umbruch(seg, k - 1) {
                    continue;
                }
                let s_text = tok_text(text, s);
                let before = seg.tokens.get(k - 1);
                if s.kind == TokenKind::Punct && s_text == ")" {
                    // Leerraum vor schließender Klammer (Typ 4). Die Klammer muss im selben Satz geöffnet sein: Klammerbereiche
                    // über Satzgrenzen sind im Adapter nicht schnittinvariant prüfbar (offener Klammerbereich, PL-08).
                    let im_satz_geoeffnet = (von..k).any(|j| {
                        seg.tokens
                            .get(j)
                            .is_some_and(|v| v.kind == TokenKind::Punct && tok_text(text, v) == "(")
                    });
                    if im_satz_geoeffnet
                        && !before
                            .is_some_and(|v| v.kind == TokenKind::Punct && tok_text(text, v) == "(")
                    {
                        let lauf = tok_text(text, t).to_string();
                        ctx.push(finding(
                            regel,
                            t.start,
                            s.end,
                            &lauf,
                            ")".to_string(),
                            KONF_FEHLER,
                            "klammer-leerraum",
                        ));
                    }
                } else if s.kind == TokenKind::Punct && s_text == "," {
                    // Leerraum vor Komma (Typ 5); „,,“ bleibt unberührt.
                    // Historische Anführung mit Komma („in ,Waldmeisters Brautfahrt‘“): das Komma steht am Wortanfang, und der Satz
                    // enthält ein schließendes einfaches Anführungszeichen. Dieses Muster bleibt ohne Befund.
                    let komma_as_anfuehrung =
                        after.is_some_and(|n| n.kind == TokenKind::Word && n.start == s.end);
                    if !komma_as_anfuehrung
                        && !after
                            .is_some_and(|n| n.kind == TokenKind::Punct && tok_text(text, n) == ",")
                    {
                        let anker = format!("{} {}", tok_text(text, t), s_text);
                        ctx.push(finding(
                            regel,
                            t.start,
                            s.end,
                            &anker,
                            ",".to_string(),
                            KONF_FEHLER,
                            "komma-leerraum",
                        ));
                    }
                } else if s.kind == TokenKind::Punct
                    && s_text == "."
                    && !before
                        .is_some_and(|v| v.kind == TokenKind::Punct && tok_text(text, v) == ".")
                {
                    // Leerraum vor Punkt (Typ 6): nur Hinweis; Ziffern, Domains und Dateiendungen bleiben ohne Befund.
                    // Paket 14 (K93): das Wort nach dem Punkt steht hinter dem Leerzeichen, das nach einem Punkt der Regelfall ist.
                    // Bisher prüfte die Regel dieses Leerzeichen und unterdrückte so jeden Befund („Wort . Nächstes“).
                    let after_word = match after {
                        Some(n) if n.kind == TokenKind::Space => seg.tokens.get(k + 3),
                        other => other,
                    };
                    let follows_number_or_point = after_word.is_none_or(|n| {
                        matches!(
                            n.kind,
                            TokenKind::Number
                                | TokenKind::Punct
                                | TokenKind::SoftBreak
                                | TokenKind::BlockBreak
                                | TokenKind::Space
                        )
                    });
                    let folgt_kleinwort = after_word.is_some_and(|n| {
                        n.kind == TokenKind::Word
                            && tok_text(text, n)
                                .chars()
                                .next()
                                .is_some_and(|c| c.is_lowercase())
                    });
                    if !follows_number_or_point && !folgt_kleinwort {
                        let anker = format!("{} {}", tok_text(text, t), s_text);
                        ctx.push_with_kind(
                            finding(
                                regel,
                                t.start,
                                s.end,
                                &anker,
                                ".".to_string(),
                                KONF_HINWEIS,
                                "punkt-leerraum",
                            ),
                            Kind::Hint,
                        );
                    }
                }
            }
            TokenKind::Punct if tok_text(text, t) == "," => {
                // Komma ohne Leerzeichen danach zwischen Wörtern (Typ 3): Ziffern und doppelte Kommas bleiben unberührt.
                let Some(n) = sequence else { continue };
                if n.kind != TokenKind::Word || n.start != t.end {
                    continue;
                }
                let vor = if k >= 1 { seg.tokens.get(k - 1) } else { None };
                if !vor.is_some_and(|v| v.kind == TokenKind::Word && v.end == t.start) {
                    continue;
                }
                let word = tok_text(text, n);
                if word.contains('@') || word.contains('/') {
                    continue;
                }
                let anker = format!(",{word}");
                ctx.push(finding(
                    regel,
                    t.start,
                    n.end,
                    &anker,
                    format!(", {word}"),
                    KONF_FEHLER,
                    "komma-folgeleerraum",
                ));
            }
            _ => {}
        }
    }
}

/// OG-DE-ZEICHEN-0015: Satzgrenze ohne Leerzeichen (error), doppelter Leerraum nach dem Satzende (error) und
/// Ordnungszahl „1.Kapitel“ (hint). Abkürzungen und Zahlen beenden keinen Satz im Satzschnitt und bleiben hier ohne Befund.
pub fn pruefe_satzgrenze(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, vers: bool) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0015") else {
        return;
    };
    if vers || satz.tok_end == 0 || ctx.disabled.is_from(regel) {
        return;
    }
    let text = ctx.text;
    let last = satz.tok_end as usize - 1;
    // Die Auslassung „…“ endet keinen Satz im Sinne der Regel („…Und all das erwogen“ ist literarischer Stil).
    if satzende_at(text, seg, last) && tok_text(text, &seg.tokens[last]) != "…" {
        // A: Satzende ohne Leerzeichen, danach ein großgeschriebenes Wort (Satzgrenze des Satzschnitts).
        let n = satz.tok_end as usize;
        if let Some(nt) = seg.tokens.get(n) {
            let wort = tok_text(text, nt);
            let gross = wort.chars().next().is_some_and(|c| c.is_uppercase());
            let domain = seg
                .tokens
                .get(n + 1)
                .is_some_and(|x| x.kind == TokenKind::Punct && tok_text(text, x) == ".");
            let www = last >= 1
                && seg
                    .tokens
                    .get(last - 1)
                    .is_some_and(|v| tok_text(text, v).eq_ignore_ascii_case("www"));
            if nt.kind == TokenKind::Word && gross && !domain && !www {
                let anker = format!("{}{}", tok_text(text, &seg.tokens[last]), wort);
                ctx.push(finding(
                    regel,
                    nt.start,
                    nt.end,
                    &anker,
                    format!(" {wort}"),
                    KONF_FEHLER,
                    "satzgrenze",
                ));
            }
        }
        // B: doppelter Leerraum direkt nach dem Satzende, danach Text (Typ 1 und 2).
        if let Some(sp) = seg.tokens.get(n) {
            if sp.kind == TokenKind::Space && n + 1 < seg.tokens.len() && !umbruch(seg, n + 1) {
                for (a, b, lauf) in folgen(text, sp) {
                    let ersatz = replacement_empty(&lauf);
                    ctx.push(finding(
                        regel,
                        a,
                        b,
                        &lauf,
                        ersatz,
                        KONF_FEHLER,
                        "satzende-leerraum",
                    ));
                }
            }
        }
    }
    // C: Ordnungszahl und folgendes Wort ohne Leerzeichen (hint).
    let von = satz.tok_start as usize;
    let bis = (satz.tok_end as usize).min(seg.tokens.len());
    for k in von..bis.saturating_sub(2) {
        // Nur Zahlen können eine Ordnungszahl beginnen (frühe Prüfung, Laufzeit J-1).
        if seg
            .tokens
            .get(k)
            .is_none_or(|t| t.kind != TokenKind::Number)
        {
            continue;
        }
        let (Some(z), Some(p), Some(w)) = (
            seg.tokens.get(k),
            seg.tokens.get(k + 1),
            seg.tokens.get(k + 2),
        ) else {
            break;
        };
        if z.kind == TokenKind::Number
            && p.kind == TokenKind::Punct
            && tok_text(text, p) == "."
            && p.start == z.end
            && w.kind == TokenKind::Word
            && w.start == p.end
        {
            let anker = format!("{}.{}", tok_text(text, z), tok_text(text, w));
            ctx.push_with_kind(
                finding(
                    regel,
                    z.start,
                    w.end,
                    &anker,
                    format!("{}. {}", tok_text(text, z), tok_text(text, w)),
                    KONF_HINWEIS,
                    "ordnungszahl",
                ),
                Kind::Hint,
            );
        }
    }
}

/// P6 (E-039): Der Einzelbuchstabe an Stelle `i` ist der zweite Teil einer Mehrwortkürzung „u. a.“ oder „z. B.“ (Leerraum zulässig).
fn mehrwort_initiale(text: &str, seg: &Segmentation, i: usize) -> bool {
    let davor = |j: usize| {
        (0..j)
            .rev()
            .find(|&m| seg.tokens[m].kind != TokenKind::Space)
    };
    let Some(p1) = davor(i) else { return false };
    if !(seg.tokens[p1].kind == TokenKind::Punct && tok_text(text, &seg.tokens[p1]) == ".") {
        return false;
    }
    let Some(p2) = davor(p1) else { return false };
    let head = tok_text(text, &seg.tokens[i]);
    let first = tok_text(text, &seg.tokens[p2]);
    (head == "a" && first == "u") || (head == "B" && first == "z")
}

/// P6 (E-034): Das nächste Wort nach dem Zeichenpaar ist kleingeschrieben (Auslassung mitten im Satz).
fn folgt_kleinwort(text: &str, seg: &Segmentation, e: usize) -> bool {
    let Some(n) = (e + 1..seg.tokens.len()).find(|&j| seg.tokens[j].kind != TokenKind::Space)
    else {
        return false;
    };
    let t = &seg.tokens[n];
    t.kind == TokenKind::Word
        && tok_text(text, t)
            .chars()
            .next()
            .is_some_and(|c| c.is_lowercase())
}

/// OG-DE-ZEICHEN-0016: zwei Kommas oder zwei Punkte direkt hintereinander. Ein Punktpaar hinter einem Einzelbuchstaben
/// (Initiale) ist nur Hinweis; Pfade mit „/“ oder „\“ und Auslassungen (drei Punkte, „…“) bleiben ohne Befund.
pub fn pruefe_doppelzeichen(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0016") else {
        return;
    };
    if ctx.disabled.is_from(regel) {
        return;
    }
    let text = ctx.text;
    let von = satz.tok_start as usize;
    let bis = (satz.tok_end as usize).min(seg.tokens.len());
    let mut k = von;
    while k < bis {
        let Some(t) = seg.tokens.get(k) else { break };
        let zeichen = if t.kind == TokenKind::Punct {
            tok_text(text, t)
        } else {
            ""
        };
        // B-E2 (Katalog RK-E-124): doppelte Semikola und Doppelpunkte sind ebenso doppelte Satzzeichen (Fehler).
        if zeichen != "." && zeichen != "," && zeichen != ";" && zeichen != ":" {
            k += 1;
            continue;
        }
        // Lauf gleicher Zeichen ohne Leerraum.
        let mut e = k;
        while e + 1 < seg.tokens.len()
            && seg.tokens[e + 1].kind == TokenKind::Punct
            && seg.tokens[e + 1].start == seg.tokens[e].end
            && tok_text(text, &seg.tokens[e + 1]) == zeichen
        {
            e += 1;
        }
        let length = e - k + 1;
        let schluss = seg.tokens.get(e + 1).map(|x| tok_text(text, x));
        let vor = if k >= 1 { seg.tokens.get(k - 1) } else { None };
        let path = matches!(schluss, Some("/") | Some("\\"))
            || vor.is_some_and(|v| {
                v.kind == TokenKind::Punct && matches!(tok_text(text, v), "/" | "\\")
            });
        if length == 2 && !path {
            let erstes = &seg.tokens[k];
            let letztes = &seg.tokens[e];
            let anker = format!("{zeichen}{zeichen}");
            if zeichen == "," {
                ctx.push(finding(
                    regel,
                    erstes.start,
                    letztes.end,
                    &anker,
                    ",".to_string(),
                    KONF_FEHLER,
                    "doppelzeichen",
                ));
            } else if zeichen == ";" || zeichen == ":" {
                // B-E2 (Katalog RK-E-124): doppeltes Semikolon oder Doppelpunkt wird auf ein Zeichen verkürzt (Fehler).
                ctx.push(finding(
                    regel,
                    erstes.start,
                    letztes.end,
                    &anker,
                    zeichen.to_string(),
                    KONF_FEHLER,
                    "doppelzeichen",
                ));
            } else if let Some(v) =
                vor.filter(|v| v.kind == TokenKind::Word && v.end == erstes.start)
            {
                let single = tok_text(text, v).chars().count() == 1;
                // P6 (E-039): „u. a..“ ist die Abkürzung „u. a.“ mit einem Punkt zu viel, keine Initiale.
                let u_a = mehrwort_initiale(text, seg, k - 1);
                if single && !u_a {
                    ctx.push_with_kind(
                        finding(
                            regel,
                            erstes.start,
                            letztes.end,
                            &anker,
                            ".".to_string(),
                            KONF_HINWEIS,
                            "initiale",
                        ),
                        Kind::Hint,
                    );
                } else if !u_a
                    && !super::abkuerzung::ist_kuerzung(tok_text(text, v))
                    && folgt_kleinwort(text, seg, e)
                {
                    // P6 (E-034): Zwei Punkte hinter einem Wort mitten im Satz sind eine Auslassung: „Wort …“ mit Leerraum.
                    ctx.push(finding(
                        regel,
                        erstes.start,
                        letztes.end,
                        &anker,
                        " …".to_string(),
                        KONF_FEHLER,
                        "auslassung",
                    ));
                } else {
                    ctx.push(finding(
                        regel,
                        erstes.start,
                        letztes.end,
                        &anker,
                        ".".to_string(),
                        KONF_FEHLER,
                        "doppelzeichen",
                    ));
                }
            }
        }
        k = e + 1;
    }
}

/// OG-DE-ZEICHEN-0018: Bindestrich mit Leerraum vor dem zweiten Kompositumteil („Diäten- Erhöhung“), nur Hinweis.
/// Ausgenommen sind die Gruppen UND, ODER, BZW (Aufzählung „Nord- und Südkorea“) und Großschreibung der ersten Wortes.
pub fn check_bindestrich_empty(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0018") else {
        return;
    };
    if ctx.disabled.is_from(regel) {
        return;
    }
    let text = ctx.text;
    let von = (satz.tok_start as usize).max(1);
    let bis = (satz.tok_end as usize).min(seg.tokens.len());
    for k in von..bis.saturating_sub(2) {
        // Nur Satzzeichen kommen als Bindestrich in Frage (frühe Prüfung, Laufzeit J-1).
        if seg.tokens.get(k).is_none_or(|t| t.kind != TokenKind::Punct) {
            continue;
        }
        let (Some(dash), Some(vor), Some(leer), Some(folge)) = (
            seg.tokens.get(k),
            seg.tokens.get(k - 1),
            seg.tokens.get(k + 1),
            seg.tokens.get(k + 2),
        ) else {
            break;
        };
        if dash.kind != TokenKind::Punct
            || !matches!(tok_text(text, dash), "-" | "\u{2010}" | "\u{2011}")
        {
            continue;
        }
        // Ein oder mehrere Leerzeichen (ohne Tabulator) nach dem Bindestrich; Wort davor ohne Leerraum.
        if vor.kind != TokenKind::Word
            || vor.end != dash.start
            || leer.kind != TokenKind::Space
            || tok_text(text, leer).contains('\t')
        {
            continue;
        }
        if folge.kind != TokenKind::Word
            || !tok_text(text, folge)
                .chars()
                .next()
                .is_some_and(|c| c.is_uppercase())
        {
            continue;
        }
        let second = tok_text(text, folge);
        if matches!(second, "UND" | "ODER" | "BZW") {
            continue;
        }
        let erstes = tok_text(text, vor);
        let anker = format!("{erstes}- {second}");
        ctx.push_with_kind(
            finding(
                regel,
                vor.start,
                folge.end,
                &anker,
                format!("{erstes}-{second}"),
                KONF_HINWEIS,
                "bindestrich-leerraum",
            ),
            Kind::Hint,
        );
    }
}
