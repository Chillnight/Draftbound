// W7-GrammatikEngine: Stilregeln GL-5 Runde 2 (Glossar C-S und Stilanteile), vorbehaltlich C0. Befundart Style (Kind::Style),
// nie ein Fehler, ohne Ersetzung, Sicherheitsklasse 800 (likely). Abschaltbar über die Maske; in den Standardprofilen aus.
// OG-DE-STIL-0019 Personifikation (17.25): menschlich handelndes Verb (Lexik semantik.rs) mit unbelebtem Subjekt (Natur,
//   Gegenstand, Abstraktum). Gleicher Mechanismus wie HINWEIS-0003, aber Verbklasse MenschlichHandelnd (Stil, kein Hinweis).
// OG-DE-STIL-0020 Anglizismus (18.25): kuratierte Liste häufiger Anglizismen mit deutscher Alternative. Keine englische Prüfung (G4b).
// OG-DE-STIL-0021 Inversion als Stilmittel (17.17): mindestens zwei Objekt-Vorfelder mit inversem Subjekt im selben Satz (Das Buch
//   las er ...). Die Häufung über mehrere Sätze eines Absatzes ist nicht schnittinvariant und steht im Stilpfad-Vorschlag.
// OG-DE-STIL-0022 Ellipse (17.18): Satz ohne Verb (vollständig analysiert), mit Komma, Satzschluss, im Erzähltext (Runde 3:
//   nicht in Dialog und Listenzeilen, höchstens ein Befund je Satz).
// OG-DE-STIL-0023 rhetorische Frage (17.28): „Ist das nicht …?“ oder „Wer würde schon …?“ (Muster mit Fragezeichen).
// OG-DE-STIL-0024 Assonanz (17.24): fünf Inhaltswörter mit gleichem ersten Vokal in höchstens sechs aufeinanderfolgenden Wörtern
//   (Runde 3), höchstens ein Befund je Satz.
// OG-DE-STIL-0025 Epipher innerhalb des Satzes (17.20): drei aufeinanderfolgende Teilsätze enden mit denselben zwei Wörtern.
//   Die Epipher über Sätze eines Absatzes ist nicht schnittinvariant und steht im Stilpfad-Vorschlag (vorschlag-author-style.txt).
// Klammerbereiche und unvollständige Sätze bleiben ohne Stilbefund (die Fensterprüfung sieht offene Klammern nur als nicht
// prüfbar). Komplexität je Satz O(w * k) mit den Wortklassen aus klassen.rs. Jede Regel prüft die Maske vor ihrer Arbeit.
use super::super::sicht::{PartView, ViewCell};
use super::super::words::{
    Wd, TB_ADJ, TB_ADV, TB_ARTC, TB_FIN, TB_KON, TB_PRO, TB_PRP, TB_SUB, TB_VER,
};
use super::super::Ctx;
use super::klassen::{Klassen, F_ANGLI, F_FUNKTION};
use super::semantik::{
    finite_verbklasse, nominativ_np, only_verb, subjekt_before, substantiv_belebt, Belebt,
    Verbklasse,
};
use super::stil::excerpt;
use crate::contract::{Kind, Segmentation, Sentence, TokenKind};
use crate::rules::tags;
use crate::rules::{
    ev, Finding, NO_INSERTION, R_STIL_0019, R_STIL_0020, R_STIL_0021, R_STIL_0022, R_STIL_0023,
    R_STIL_0024, R_STIL_0025,
};

/// Konfidenz aller Stilbefunde der Runde 2 (Tausendstel): Stil ist nie sicherer Fehler.
pub const KONF_STIL_R2: u16 = 800;

/// Anglizismen (kleingeschrieben) mit deutscher Alternative (kuratiert, Fachurteil G27; keine englische Prüfung).
pub(super) const ANGLIZISMEN: &[(&str, &str)] = &[
    ("event", "Veranstaltung"),
    ("events", "Veranstaltungen"),
    ("meeting", "Besprechung"),
    ("meetings", "Besprechungen"),
    ("job", "Stelle"),
    ("jobs", "Stellen"),
    ("team", "Gruppe"),
    ("teams", "Gruppen"),
    ("feedback", "Rückmeldung"),
    ("fokus", "Schwerpunkt"),
    ("deal", "Geschäft"),
    ("input", "Eingabe"),
    ("output", "Ergebnis"),
    ("update", "Aktualisierung"),
    ("hobby", "Freizeitbeschäftigung"),
    ("highlight", "Höhepunkt"),
    ("highlights", "Höhepunkte"),
    ("trend", "Entwicklung"),
    ("trends", "Entwicklungen"),
    ("flyer", "Faltblatt"),
    ("sale", "Verkauf"),
    ("facility", "Gebäudebetreuung"),
];

/// Subjektpronomen für die Inversion (kleingeschrieben).
const PRONOMEN: &[&str] = &["er", "sie", "es", "wir", "ich", "du", "ihr"];
/// Konjunktionen am Teilsatzanfang, die vor einer Inversion stehen dürfen.
const KONJUNKTIONEN_VOR: &[&str] = &["und", "aber", "oder", "denn", "sondern"];
/// Modalformen und Partikeln der rhetorischen Frage (kleingeschrieben).
const FRAGE_MODAL: &[&str] = &[
    "würde", "würden", "könnte", "könnten", "sollte", "sollten", "kann", "können", "soll", "sollen",
];
const FRAGE_PARTIKEL: &[&str] = &["schon", "denn", "doch", "überhaupt"];
const FRAGE_W: &[&str] = &["wer", "was", "wie", "wozu", "warum"];

/// Stilbefund mit Befundart Style. Ohne Ersetzung.
fn stil(ctx: &mut Ctx, regel: u16, start: u32, end: u32, evidence: Vec<(String, String)>) {
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: Vec::new(),
            konfidenz: KONF_STIL_R2,
            evidence,
        },
        Kind::Style,
    );
}

/// Regel aktiv? Die Maske wird vor jeder Arbeit der Regel geprüft (abgeschaltete Regeln rechnen nichts).
fn an(ctx: &Ctx, regel: u16) -> bool {
    !ctx.disabled.is_from(regel)
}

/// Erster Vokal eines Wortes (Buchstabe, Umlaute eingeschlossen; „ie“ und „i“ zählen als i; Groß- und Kleinbuchstaben gleich, „Abend“
/// hat a). None, wenn kein Vokal vorkommt. Runde 3: die Fassung Runde 2 übersah Großbuchstaben am Wortanfang.
fn vokal(word: &str) -> Option<char> {
    word.chars().find_map(|c| {
        if c.is_ascii() {
            let l = c.to_ascii_lowercase();
            matches!(l, 'a' | 'e' | 'i' | 'o' | 'u').then_some(l)
        } else {
            c.to_lowercase().find(|l| "aeiouäöü".contains(*l))
        }
    })
}

/// Prüft einen Satz auf die Stilmuster der Runde 2 (Befundart Style). Nie ein Fehler. `kl`: Wortklassen des Satzes.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
    kl: Option<&Klassen>,
) {
    // Maske vor der Arbeit: sind alle Stilregeln der Runde 2 abgeschaltet (Standardprofil), unterbleibt jede Prüfung.
    if ctx
        .disabled
        .range_from(R_STIL_0019 as usize, R_STIL_0025 as usize + 1)
    {
        return;
    }
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    let Some(kl) = kl else { return };
    let text = ctx.text;
    // Klammerbereiche und unvollständige Sätze bleiben ohne Stilbefund. Die Fensterprüfung sieht eine offene Klammer nur als
    // nicht prüfbar, der Einzelaufruf sieht den Satz; beide Wege müssen gleich ausgehen.
    let satztext = excerpt(text, satz.start, satz.end);
    if satz.terminal == 0
        || satztext
            .bytes()
            .any(|b| matches!(b, b'(' | b')' | b'[' | b']'))
    {
        return;
    }
    let ws = &sicht.worte;
    if ws.is_empty() {
        return;
    }
    let parts = &sicht.parts;
    if an(ctx, R_STIL_0019) {
        messe_unter!(
            crate::rules::profil::ST_PERSONIFIKATION,
            personifikation(ctx, ws, parts, text)
        );
    }
    if an(ctx, R_STIL_0020) {
        messe_unter!(
            crate::rules::profil::ST_ANGLIZISMUS,
            anglizismus(ctx, ws, kl, text)
        );
    }
    if an(ctx, R_STIL_0021) {
        messe_unter!(
            crate::rules::profil::ST_INVERSION,
            inversion(ctx, ws, parts, kl, text)
        );
    }
    if an(ctx, R_STIL_0022) {
        messe_unter!(
            crate::rules::profil::ST_ELLIPSE,
            ellipse(ctx, seg, satz, ws, parts, text)
        );
    }
    if an(ctx, R_STIL_0023) {
        messe_unter!(
            crate::rules::profil::ST_RHETFRAGE,
            rhetorische_frage(ctx, satz, ws, kl, text)
        );
    }
    if an(ctx, R_STIL_0024) {
        messe_unter!(
            crate::rules::profil::ST_ASSONANZ,
            assonanz(ctx, ws, kl, text)
        );
    }
    if an(ctx, R_STIL_0025) {
        messe_unter!(
            crate::rules::profil::ST_EPIPHER,
            epipher(ctx, ws, parts, kl, text)
        );
    }
}

/// OG-DE-STIL-0019: menschlich handelndes Verb mit unbelebtem Subjekt im selben Teilsatz.
fn personifikation(ctx: &mut Ctx, ws: &[Wd], teile: &[PartView], text: &str) {
    for t in teile {
        if t.rede {
            continue;
        }
        for v in t.start..t.end.min(ws.len()) {
            if !only_verb(&ws[v])
                || finite_verbklasse(&ws[v]) != Some(Verbklasse::MenschlichHandelnd)
            {
                continue;
            }
            let Some(si) = subjekt_before(ws, v, t.start) else {
                continue;
            };
            if !nominativ_np(ws, si, t.start) {
                continue;
            }
            if !matches!(
                substantiv_belebt(&ws[si]),
                Some(Belebt::Natur) | Some(Belebt::Gegenstand) | Some(Belebt::Abstraktum)
            ) {
                continue;
            }
            let (s, e) = (ws[si].start, ws[v].end);
            stil(
                ctx,
                R_STIL_0019,
                s,
                e,
                vec![
                    ev("anchor", excerpt(text, s, e)),
                    ev("subject", ws[si].text),
                    ev("verb", ws[v].text),
                    ev("structure", "personifikation"),
                ],
            );
        }
    }
}

/// OG-DE-STIL-0020: Anglizismus aus der kuratierten Liste; jedes Vorkommen mit deutscher Alternative.
fn anglizismus(ctx: &mut Ctx, ws: &[Wd], kl: &Klassen, text: &str) {
    #[expect(
        clippy::needless_range_loop,
        reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
    )]
    for i in 0..kl.len() {
        if !kl.has(i, F_ANGLI) {
            continue;
        }
        let wort = kl.wort(i);
        if let Some((_, old)) = ANGLIZISMEN.iter().find(|(a, _)| *a == wort) {
            let (s, e) = (ws[i].start, ws[i].end);
            stil(
                ctx,
                R_STIL_0020,
                s,
                e,
                vec![
                    ev("anchor", excerpt(text, s, e)),
                    ev("expected", old),
                    ev("structure", "anglizismus"),
                ],
            );
        }
    }
}

/// OG-DE-STIL-0021: Objekt-Vorfeld mit inversem Subjekt. Muster A: Partizip II, finites Hilfsverb, Pronomen. Muster B: Artikel,
/// Substantiv, finites Verb, Pronomen. Mindestens zwei Treffer im Satz.
fn inversion(ctx: &mut Ctx, ws: &[Wd], teile: &[PartView], kl: &Klassen, text: &str) {
    let mut hit: Vec<(u32, u32)> = Vec::new();
    for t in teile {
        if t.rede || t.start >= t.end {
            continue;
        }
        let mut k = t.start;
        if KONJUNKTIONEN_VOR.contains(&kl.wort(k)) {
            k += 1;
        }
        // Muster A: Gelesen hat er es.
        if k + 2 < t.end
            && ws[k].an.iter().any(|a| a.tag.starts_with("VER:PA2"))
            && ws[k + 1].an.iter().any(|a| tags::finite(&a.tag).is_some())
            && PRONOMEN.contains(&kl.wort(k + 2))
        {
            hit.push((ws[k].start, ws[k + 2].end));
            continue;
        }
        // Muster B: Das Buch las er.
        if k + 3 < t.end
            && ws[k].an.iter().any(|a| a.tag.starts_with("ART:"))
            && ws[k + 1].an.iter().any(|a| a.tag.starts_with("SUB:"))
            && ws[k + 2].an.iter().any(|a| tags::finite(&a.tag).is_some())
            && PRONOMEN.contains(&kl.wort(k + 3))
        {
            hit.push((ws[k].start, ws[k + 3].end));
        }
    }
    if hit.len() >= 2 {
        let (s, e) = (hit[0].0, hit[hit.len() - 1].1);
        stil(
            ctx,
            R_STIL_0021,
            s,
            e,
            vec![
                ev("anchor", excerpt(text, s, e)),
                ev("structure", "inversion-haeufung-satz"),
            ],
        );
    }
}

/// OG-DE-STIL-0022: Satz ohne Verb mit mindestens drei Wörtern und einem Komma, Satzschluss (. ! ?), im Erzähltext.
/// Runde 3: nicht in direkter Rede oder ihrem Begleitsatz (Segmentation::dialogues), nicht in Listenzeilen (Aufzählungszeichen
/// oder Nummerierung am Zeilenanfang). Höchstens ein Befund je Satz; eine Absatzgrenze wäre nicht fensterinvariant (Tokengrenze).
/// Überschriften ohne Satzschluss fallen am Satzschluss heraus.
fn ellipse(
    ctx: &mut Ctx,
    seg: &Segmentation,
    satz: &Sentence,
    ws: &[Wd],
    teile: &[PartView],
    text: &str,
) {
    if !matches!(
        char::from_u32(satz.terminal),
        Some('.') | Some('!') | Some('?')
    ) || ws.len() < 3
        || teile.iter().any(|t| t.rede)
    {
        return;
    }
    // Nur vollständig analysierte Sätze: ein unbekanntes Wort (Eigenname, Fremdwort) kann ein Verb sein, das die Lexik nicht führt.
    if ws.iter().any(|w| w.an.is_empty()) {
        return;
    }
    // Ein Wort gilt als Verb, wenn es eine Verblesart hat und keine Lesart einer anderen Wortart (Stille, Wein, Ein sind keine
    // Verben im Satz, auch wenn die Lexik eine Verblesart führt). Runde 3: über die Tag-Bits des Wortes.
    let other = TB_SUB | TB_ARTC | TB_PRO | TB_KON | TB_ADV | TB_ADJ | TB_PRP;
    let has_verb = ws
        .iter()
        .any(|w| w.tb() & TB_VER != 0 && w.tb() & other == 0);
    if has_verb {
        return;
    }
    let satztext = excerpt(text, satz.start, satz.end);
    if !satztext.contains(',') || im_dialog(seg, satz) {
        return;
    }
    if listenpunkt(&text[zeilenanfang(seg, satz)..]) {
        return;
    }
    stil(
        ctx,
        R_STIL_0022,
        satz.start,
        satz.end,
        vec![
            ev("anchor", satztext),
            ev("structure", "ellipse-ohne-finitum"),
        ],
    );
}

/// Satz gehört zu einem Dialogsegment: direkte Rede oder ihr Begleitsatz (Segmentation::dialogues).
fn im_dialog(seg: &Segmentation, satz: &Sentence) -> bool {
    seg.dialogues.iter().any(|d| {
        (satz.start < d.quote_end && d.quote_start < satz.end)
            || (satz.start < d.carrier_end && d.carrier_start < satz.end)
    })
}

/// Anfang der Zeile (Byte), in der der Satz steht: nach dem letzten Zeilenende (SoftBreak oder BlockBreak) davor.
fn zeilenanfang(seg: &Segmentation, satz: &Sentence) -> usize {
    let mut anfang = satz.start as usize;
    for t in seg.tokens[..satz.tok_start as usize].iter().rev() {
        if matches!(t.kind, TokenKind::SoftBreak | TokenKind::BlockBreak) {
            break;
        }
        if t.kind != TokenKind::Space {
            anfang = t.start as usize;
        }
    }
    anfang
}

/// Listenzeile der Strukturschicht: am Zeilenanfang ein Aufzählungszeichen („- “, „– “, „• “, „* “, „+ “) oder eine
/// Nummerierung („1. “, „2) “). Solche Zeilen sind keine Erzählprosa.
fn listenpunkt(line: &str) -> bool {
    let mut zeichen = line.chars();
    match zeichen.next() {
        Some('-' | '–' | '—' | '•' | '*' | '+') => matches!(zeichen.next(), Some(' ' | '\t')),
        Some(c) if c.is_ascii_digit() => {
            let ziffern = line.chars().take_while(|c| c.is_ascii_digit()).count();
            if ziffern > 3 {
                return false;
            }
            let mut rest = line.chars().skip(ziffern);
            matches!(rest.next(), Some('.' | ')')) && matches!(rest.next(), Some(' ' | '\t'))
        }
        _ => false,
    }
}

/// OG-DE-STIL-0023: rhetorische Frage. Muster A: Finitum am Anfang, „nicht“ direkt danach („Ist das nicht …?“).
/// Muster B: W-Wort, Modalform und Partikel („Wer würde schon …?“). Der Satz endet mit einem Fragezeichen.
fn rhetorische_frage(ctx: &mut Ctx, satz: &Sentence, ws: &[Wd], kl: &Klassen, text: &str) {
    let satztext = excerpt(text, satz.start, satz.end).trim_end();
    if !satztext.ends_with('?') || ws.len() < 3 {
        return;
    }
    let verb_zuerst = ws[0].tb() & TB_FIN != 0;
    let nicht_nah = (1..3.min(kl.len())).any(|i| kl.wort(i) == "nicht");
    let pattern_a = verb_zuerst && nicht_nah;
    let pattern_b =
        FRAGE_W.contains(&kl.wort(0)) && kl.enthaelt(FRAGE_MODAL) && kl.enthaelt(FRAGE_PARTIKEL);
    if pattern_a || pattern_b {
        let struktur = if pattern_a {
            "frage-nicht"
        } else {
            "frage-w-modal-partikel"
        };
        stil(
            ctx,
            R_STIL_0023,
            satz.start,
            satz.end,
            vec![ev("anchor", satztext), ev("structure", struktur)],
        );
    }
}

/// OG-DE-STIL-0024: Assonanz. Fünf Inhaltswörter mit gleichem ersten Vokal (Näherung der Betonung) innerhalb von höchstens
/// sechs aufeinanderfolgenden Wörtern; Inhaltswort: mindestens drei Buchstaben, kein Funktionswort. Runde 3: höchstens ein Befund
/// je Satz (Absatzgrenze nicht fensterinvariant). Im Roman-Lauf: vier gleiche Vokale in sechs Wörtern 2.116 Befunde (293 je
/// 100.000 Wörter), fünf gleiche 223 (31 je 100.000 Wörter); Runde 2 (vier von fünf unmittelbar aufeinanderfolgenden
/// Inhaltswörtern) 460 vor dem Vokal-Fix.
/// Laufzeit: Vorprüfung auf fünf Inhaltswörter; die Zählung im Fenster läuft ohne Hilfsvektor.
fn assonanz(ctx: &mut Ctx, ws: &[Wd], kl: &Klassen, text: &str) {
    const FENSTER: usize = 6;
    const SCHWELLE: usize = 5;
    let n = ws.len();
    let vok: Vec<Option<char>> = (0..n)
        .map(|j| {
            if kl.wort(j).chars().nth(2).is_some() && !kl.has(j, F_FUNKTION) {
                vokal(kl.wort(j))
            } else {
                None
            }
        })
        .collect();
    // Vorprüfung: ein Treffer braucht fünf Inhaltswörter mit Vokal; darunter gibt es keinen Befund.
    if vok.iter().filter(|v| v.is_some()).count() < SCHWELLE {
        return;
    }
    for k in 0..n {
        let Some(v) = vok[k] else { continue };
        let ende = (k + FENSTER).min(n);
        let mut anzahl = 0usize;
        let mut last = k;
        #[expect(
            clippy::needless_range_loop,
            reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
        )]
        for m in k..ende {
            if vok[m] == Some(v) {
                anzahl += 1;
                last = m;
            }
        }
        if anzahl >= SCHWELLE {
            let (s, e) = (ws[k].start, ws[last].end);
            stil(
                ctx,
                R_STIL_0024,
                s,
                e,
                vec![
                    ev("anchor", excerpt(text, s, e)),
                    ev("vowel", &v.to_string()),
                    ev("structure", "assonanz"),
                ],
            );
            return;
        }
    }
}

/// OG-DE-STIL-0025: drei aufeinanderfolgende Teilsätze des Satzes enden mit denselben zwei Wörtern. Ein Treffer je Lauf.
fn epipher(ctx: &mut Ctx, ws: &[Wd], teile: &[PartView], kl: &Klassen, text: &str) {
    // Drei Teilsätze brauchen drei Einträge; darunter entsteht kein Befund (und keine Liste der Enden).
    if teile.len() < 3 {
        return;
    }
    let enden: Vec<((&str, &str), u32, u32)> = teile
        .iter()
        .filter(|t| !t.rede && t.end >= t.start + 2 && t.end <= ws.len())
        .map(|t| {
            (
                (kl.wort(t.end - 2), kl.wort(t.end - 1)),
                ws[t.end - 2].start,
                ws[t.end - 1].end,
            )
        })
        .collect();
    let mut run = 1usize;
    for k in 1..enden.len() {
        if enden[k].0 == enden[k - 1].0 {
            run += 1;
            if run == 3 {
                let (s, e) = (enden[k - 2].1, enden[k].2);
                stil(
                    ctx,
                    R_STIL_0025,
                    s,
                    e,
                    vec![
                        ev("anchor", excerpt(text, s, e)),
                        ev("structure", "epipher-satz"),
                    ],
                );
            }
        } else {
            run = 1;
        }
    }
}
