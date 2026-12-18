// W7-GrammatikEngine: Familie STIL (GL-5, neu), vorbehaltlich C0. Stilhinweise der Glossarzeilen C-S (Abschnitte 04, 07, 09,
// 11, 17) und die Stilmuster aus PM-Auftrag §2 (Passivhäufung, Funktionsverbgefüge, Füllwörter, Modalpartikelhäufung,
// Pleonasmus). Befundart Style (Kind::Style): nie ein Fehler, ohne Ersetzung, abschaltbar über die Regelmaske (Profil).
// OG-DE-STIL-0001, -0003 bis -0005, -0007, -0008 und -0011 bis -0018 (RULES in rules/mod.rs). Nicht belegt: -0002 und -0006
// (Passivhäufung und Pleonasmus stehen schon im Stilpfad author-style.mjs als DB-AUTHOR-STYLE-0003 und -0005), -0009 und -0010
// (Anapher und Epipher: satzübergreifend, nicht schnittinvariant). Sicherheitsklasse aller Stilbefunde: 800 (likely), weil ein
// Stilmuster nie als sicherer Fehler gilt (G24). Wortlisten sind geschlossen und eigenformuliert; sie sind die einzige
// lexikalische Angabe dieser Familie (es gibt keine Stilklasse in der Lexikschicht). Satzübergreifende Muster (Anapher,
// Epipher; Glossar 17.19 und 17.20) sind bewusst nicht enthalten: sie sind nicht schnittinvariant (Kontextfenster des Adapters).
// Runde 2 (Laufzeit): die Wortlisten werden je Satz einmal als Bitfeld geprüft (klassen.rs); jede Regel prüft die Maske vor
// ihrer Arbeit (abgeschaltete Regeln rechnen nichts). Die Regeln der Runde 2 (STIL-0019 bis -0025) stehen in stil_gl5.rs.
use super::super::sicht::{PartView, ViewCell};
use super::super::words::Wd;
use super::super::Ctx;
use super::klassen::{
    Klassen, F_ARCHAISMUS, F_DIALEKT, F_ELATIV_BEG, F_ELATIV_NOMEN, F_FUELL, F_FUNKTION,
    F_FV_START, F_HYPERBEL, F_LITOTES_START, F_MODAL, F_UMGANG, F_WUERDE,
};
use super::semantik::equal_klein;
use crate::contract::{Kind, Segmentation, Sentence, TokenKind};
use crate::rules::{
    ev, rule_index, Finding, NO_INSERTION, R_STIL_0001, R_STIL_0003, R_STIL_0004, R_STIL_0005,
    R_STIL_0007, R_STIL_0008, R_STIL_0011, R_STIL_0012, R_STIL_0013, R_STIL_0014, R_STIL_0015,
    R_STIL_0016, R_STIL_0017, R_STIL_0018,
};

/// Konfidenz aller Stilbefunde (Tausendstel). Stil ist kein sicherer Fehler: Sicherheitsklasse „likely“.
pub const KONF_STIL: u16 = 800;

// J-1 (Gruppe B): Wortwiederholung im Nahbereich (OG-DE-STIL-0026) und gleicher Satzanfang (OG-DE-STIL-0027), Modul stil/wiederholung.rs.
mod wiederholung;

/// Formen des Konjunktivs II von „werden“ (würde-Form).
pub(super) const WUERDE_FORMEN: &[&str] = &["würde", "würden", "würdest", "würdet"];
/// Füllwörter (Adverbien mit Analyse ADV:MOD), geschlossen.
pub(super) const FUELLWOERTER: &[&str] = &[
    "eigentlich",
    "irgendwie",
    "sozusagen",
    "quasi",
    "gewissermaßen",
    "ziemlich",
    "wirklich",
];
/// Modalpartikeln (Analyse ADV:MOD), geschlossen.
pub(super) const MODALPARTIKELN: &[&str] =
    &["ja", "mal", "eben", "wohl", "etwa", "bloß", "schon", "doch"];
/// Funktionsverbgefüge (Nominalstil) als Wortfolgen mit einem Vollverb als Vorschlag (nur Anzeige).
pub(super) const FUNKTIONSVERBGEFUEGE: &[(&[&str], &str)] = &[
    (&["zur", "anwendung", "kommen"], "anwenden"),
    (&["in", "betracht", "ziehen"], "erwägen"),
    (&["zum", "abschluss", "bringen"], "abschließen"),
    (&["zur", "verfügung", "stellen"], "bereitstellen"),
    (&["in", "erfahrung", "bringen"], "erfahren"),
    (&["unter", "beweis", "stellen"], "beweisen"),
    (&["in", "frage", "stellen"], "bezweifeln"),
    (&["zur", "durchführung", "bringen"], "durchführen"),
    (&["zum", "ausdruck", "bringen"], "ausdrücken"),
    (&["in", "anspruch", "nehmen"], "beanspruchen"),
    (&["zur", "sprache", "bringen"], "ansprechen"),
    (&["in", "kenntnis", "setzen"], "informieren"),
];
/// Possessivbegleiter im Genitiv, die vor „Lebens“ oder „Daseins“ stehen (Elativ, z. B. „meines Lebens“).
pub(super) const ELATIV_BEGLEITER: &[&str] = &[
    "meines", "meiner", "unseres", "unserer", "seines", "seiner", "ihres", "ihrer",
];
pub(super) const ELATIV_NOMEN: &[&str] = &["lebens", "daseins"];
/// Hyperbeln als Einzelwörter, geschlossen.
pub(super) const HYPERBELN: &[&str] = &[
    "tausendmal",
    "millionenmal",
    "hunderttausendmal",
    "zigtausendmal",
    "zigmal",
    "tausendfach",
    "millionenfach",
];
/// Litotes als Wortfolgen (verneinte Untertreibung), geschlossen.
pub(super) const LITOTES: &[&[&str]] = &[
    &["nicht", "übel"],
    &["nicht", "unwichtig"],
    &["nicht", "schlecht"],
    &["nicht", "selten"],
    &["nicht", "wenig"],
    &["nicht", "gering"],
    &["nicht", "unbekannt"],
    &["nicht", "unbegründet"],
    &["nicht", "ohne", "grund"],
];
/// Archaismen als Einzelwörter, geschlossen.
pub(super) const ARCHAISMEN: &[&str] = &[
    "fürwahr",
    "alldieweil",
    "dieweil",
    "sintemal",
    "ehedem",
    "weiland",
    "dergestalt",
    "mithin",
    "allda",
    "alsdann",
    "dortselbst",
    "hierselbst",
    "hinfort",
    "wohlan",
];
/// Dialektwörter im Standardtext als Einzelwörter, geschlossen.
pub(super) const DIALEKTWOERTER: &[&str] = &[
    "net", "ned", "nix", "gsagt", "gmacht", "gsehn", "isch", "dahoam",
];
/// Umgangssprachliche Wörter als Einzelwörter, geschlossen.
pub(super) const UMGANGSSPRACHE: &[&str] = &[
    "krass",
    "geil",
    "zoff",
    "knete",
    "macke",
    "saumäßig",
    "knorke",
    "dufte",
    "cool",
    "abhauen",
];
/// Konjunktionen und Subjunktionen, die keinen Teil einer Parallelreihe eröffnen.
pub(super) const KONJUNKTIONEN: &[&str] = &[
    "und", "oder", "aber", "sondern", "denn", "doch", "dass", "daß", "weil", "wenn", "als", "ob",
    "sowie",
];
/// Funktionswörter für Chiasmus und Alliteration (zählen nicht als Inhaltswörter): Artikel, Pronomen, Hilfs- und
/// Modalverben, Konjunktionen, Präpositionen und Partikeln. Sortiert (binäre Suche beim Bau der Wortklassen).
pub(super) const FUNKTIONSWOERTER: &[&str] = &[
    "aber", "alle", "allen", "als", "also", "am", "an", "auch", "auf", "aus", "bei", "bis", "da",
    "dann", "darf", "das", "dass", "daß", "dein", "deine", "dem", "den", "denn", "der", "des",
    "dich", "die", "diese", "dieser", "dieses", "dir", "doch", "dort", "du", "durch", "dürfen",
    "ein", "eine", "einem", "einen", "einer", "eines", "er", "es", "euch", "euer", "eure", "für",
    "gegen", "habe", "haben", "hat", "hatte", "hier", "ich", "ihm", "ihn", "ihr", "im", "in",
    "ins", "ist", "jene", "jener", "kann", "kein", "keine", "keinen", "konnte", "können", "mag",
    "man", "mein", "meine", "mich", "mir", "mit", "muss", "möchte", "möchten", "mögen", "müssen",
    "nach", "nicht", "noch", "nur", "ob", "oder", "ohne", "schon", "sehr", "sein", "seine", "sich",
    "sie", "sind", "so", "soll", "sollen", "um", "und", "uns", "unser", "unsere", "unter", "viel",
    "viele", "von", "vor", "wann", "war", "waren", "warum", "was", "weil", "welche", "welcher",
    "welches", "wenn", "wer", "werden", "wie", "will", "wir", "wird", "wo", "wollen", "wurde",
    "würde", "würden", "zu", "zum", "zur", "über",
];
/// Artikel, Possessiv- und Demonstrativbegleiter: stehen sie vor „Recht“ oder „Unrecht“, ist das Substantiv eindeutig.
pub(super) const BEGLEITER: &[&str] = &[
    "'s", "’s", "s", "der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem",
    "einer", "eines", "kein", "keine", "keinen", "mein", "meine", "dein", "deine", "sein", "seine",
    "unser", "unsere", "euer", "eure", "ihr", "ihre", "dieser", "diese", "dieses",
];

/// Regel aktiv? Die Maske wird vor jeder Arbeit der Regel geprüft (abgeschaltete Regeln rechnen nichts).
fn an(ctx: &Ctx, regel: u16) -> bool {
    !ctx.disabled.is_from(regel)
}

/// Fügt einen Stilbefund (Befundart Style) hinzu. Ohne Ersetzung: ein Stilhinweis ist nie anwendbar (DATENVERTRAG §2.6).
fn stil(ctx: &mut Ctx, id: &str, start: u32, end: u32, evidence: Vec<(String, String)>) {
    let Some(regel) = rule_index(id) else { return };
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: Vec::new(),
            konfidenz: KONF_STIL,
            evidence,
        },
        Kind::Style,
    );
}

/// Text eines Byte-Bereichs; leer bei ungültigem Bereich.
pub(super) fn excerpt(text: &str, start: u32, end: u32) -> &str {
    text.get(start as usize..end as usize).unwrap_or("")
}

/// Zwei Wörter stehen direkt nebeneinander: zwischen ihnen nur Leerraum, kein Satzzeichen.
pub(super) fn benachbart(text: &str, a: &Wd, b: &Wd) -> bool {
    a.end <= b.start
        && excerpt(text, a.end, b.start)
            .chars()
            .all(|c| c == ' ' || c == '\u{a0}')
}

/// OG-DE-STIL-0011 (Parallelismus, 17.21): drei oder mehr aufeinanderfolgende Teile des Satzes (getrennt an Komma oder
/// Semikolon) beginnen mit demselben Wort; Konjunktionen zählen nicht. Laufzeit (Runde 3): die Teile sind Byte-Spannen im Text,
/// ohne Kopie und ohne Zeichenketten je Teil.
fn parallelismus(ctx: &mut Ctx, satz: &Sentence) {
    let text = ctx.text;
    let Some(satztext) = text.get(satz.start as usize..satz.end as usize) else {
        return;
    };
    // Mindestens drei Teile brauchen zwei Trennzeichen: ohne sie gibt es keinen Befund.
    if satztext
        .bytes()
        .filter(|&b| b == b',' || b == b';')
        .take(2)
        .count()
        < 2
    {
        return;
    }
    let mut parts: Vec<(usize, usize)> = Vec::new();
    let mut beginn = satz.start as usize;
    for (i, c) in satztext.char_indices() {
        if c == ',' || c == ';' {
            first_word(text, beginn, satz.start as usize + i, &mut parts);
            beginn = satz.start as usize + i + c.len_utf8();
        }
    }
    first_word(text, beginn, satz.end as usize, &mut parts);
    let mut run = 0usize;
    for k in 0..parts.len() {
        let (s_k, e_k) = parts[k];
        let word = &text[s_k..e_k];
        let equal_before = k > 0 && {
            let (s_p, e_p) = parts[k - 1];
            equal_kleinform(word, &text[s_p..e_p])
        };
        if equal_before && !KONJUNKTIONEN.iter().any(|x| equal_klein(word, x)) {
            run += 1;
        } else {
            run = 1;
        }
        if run == 3 {
            let (s, e) = (parts[k - 2].0 as u32, parts[k].1 as u32);
            stil(
                ctx,
                "OG-DE-STIL-0011",
                s,
                e,
                vec![
                    ev("anchor", excerpt(text, s, e)),
                    ev("structure", "parallelismus"),
                ],
            );
        }
    }
}

/// Erstes Wort des Teils [s, e) als Byte-Spanne (ohne führenden Leerraum); nur wenn der Teil mit einem Wort beginnt.
fn first_word(text: &str, s: usize, e: usize, teile: &mut Vec<(usize, usize)>) {
    let part = excerpt(text, s as u32, e as u32);
    let getrimmt = part.trim_start();
    let anfang = s + (part.len() - getrimmt.len());
    let length: usize = getrimmt
        .chars()
        .take_while(|c| c.is_alphabetic())
        .map(char::len_utf8)
        .sum();
    if length > 0 {
        teile.push((anfang, anfang + length));
    }
}

/// Gleiche Kleinform zweier Wörter; mit Endsigma-Sonderfall wie str::to_lowercase.
fn equal_kleinform(a: &str, b: &str) -> bool {
    if a.contains('Σ') || b.contains('Σ') {
        return a.to_lowercase() == b.to_lowercase();
    }
    equal_klein(a, b)
}

/// OG-DE-STIL-0008 (Aposiopese, 11.42): die Äußerung bricht mit Auslassungszeichen oder Gedankenstrich nach mindestens drei
/// Wörtern ab. Gemeldet wird nur ein Abbruch am Schluss der Äußerung: vor einem schließenden Anführungszeichen oder am
/// Absatzende. Ein „…“ mitten im Erzählfluss ist eine Pause, keine Aposiopese (Segmentierung trennt dort, die Regel nicht).
/// Mindestzahl der Wörter vor dem Abbruch (Runde 3, Romanlauf: 685 Befunde bei drei Wörtern).
const APOSIOPESE_MIN_WOERTER: usize = 3;

fn aposiopese(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence, ws: &[Wd]) {
    let text = ctx.text;
    let Some(satztext) = text.get(satz.start as usize..satz.end as usize) else {
        return;
    };
    // Schließende Anführungszeichen (deutsch „…“ und französisch »…«, dazu einfache und gerade Zeichen).
    const SCHLIESSEND: &[char] = &['\u{201C}', '\u{201D}', '\u{2019}', '»', '«', '"', '\''];
    let full = satztext.trim_end();
    let without_quotation = full.trim_end_matches(SCHLIESSEND).trim_end();
    let quotation_closed = without_quotation.len() < full.len();
    let Some(letzter) = without_quotation.chars().last() else {
        return;
    };
    if !matches!(letzter, '…' | '–' | '—') || ws.len() < APOSIOPESE_MIN_WOERTER {
        return;
    }
    // Absatzende: nach dem Satz folgen nur Leerraum und einfache Zeilenumbrüche bis zu einer Leerzeile (BlockBreak) oder bis zum Textende.
    let absatzende = seg
        .tokens
        .get(satz.tok_end as usize..)
        .unwrap_or(&[])
        .iter()
        .find(|t| !matches!(t.kind, TokenKind::Space | TokenKind::SoftBreak))
        .is_none_or(|t| t.kind == TokenKind::BlockBreak);
    if !(quotation_closed || absatzende) {
        return;
    }
    let Some(ende) = ws.last() else { return };
    let s = ws[ws.len().saturating_sub(3)].start;
    stil(
        ctx,
        "OG-DE-STIL-0008",
        s,
        ende.end,
        vec![
            ev("anchor", excerpt(text, s, ende.end)),
            ev("structure", "aposiopese"),
        ],
    );
}

/// Wort i der Wortsicht liegt in einem Teilsatz direkter Rede (TeilSicht::rede).
fn word_in_rede(teile: &[PartView], i: usize) -> bool {
    teile.iter().any(|t| t.rede && t.start <= i && i < t.end)
}

/// Stilmuster im Satz über die Wortklassen (Bitfelder) und die Wortsicht. Jede Regel nur, wenn sie aktiv ist.
fn satzmuster(ctx: &mut Ctx, ws: &[Wd], teile: &[PartView], kl: &Klassen) {
    let text = ctx.text;
    let n = ws.len();
    // OG-DE-STIL-0001 (würde-Häufung, 09.06): drei oder mehr Konjunktiv-II-Formen von „werden“ im Satz.
    if an(ctx, R_STIL_0001) {
        let wuerde: Vec<usize> = (0..n)
            .filter(|&i| {
                kl.has(i, F_WUERDE)
                    && ws[i]
                        .an
                        .iter()
                        .any(|a| &*a.lemma == "werden" && a.tag.contains(":KJ2"))
            })
            .collect();
        if wuerde.len() >= 3 {
            let (a, b) = (ws[wuerde[0]].start, ws[wuerde[wuerde.len() - 1]].end);
            stil(
                ctx,
                "OG-DE-STIL-0001",
                a,
                b,
                vec![
                    ev("anchor", excerpt(text, a, b)),
                    ev("verb", "würde"),
                    ev("structure", "wuerde-haeufung"),
                ],
            );
        }
    }
    // OG-DE-STIL-0003 (Funktionsverbgefüge, Nominalstil, 04.20): feste Wortfolge aus Präposition, Nomen und Funktionsverb.
    if an(ctx, R_STIL_0003) {
        // Runde 3: die Startpositionen des Satzes einmal sammeln; ohne Startwort entfällt die Folgenprüfung.
        let starts: Vec<usize> = (0..n).filter(|&i| kl.has(i, F_FV_START)).collect();
        for (sequence, suggestion) in FUNKTIONSVERBGEFUEGE {
            for &i in &starts {
                if i + sequence.len() > n
                    || !sequence
                        .iter()
                        .enumerate()
                        .all(|(k, f)| kl.wort(i + k) == *f)
                    || !(0..sequence.len() - 1)
                        .all(|k| benachbart(text, &ws[i + k], &ws[i + k + 1]))
                {
                    continue;
                }
                let (a, b) = (ws[i].start, ws[i + sequence.len() - 1].end);
                stil(
                    ctx,
                    "OG-DE-STIL-0003",
                    a,
                    b,
                    vec![
                        ev("anchor", excerpt(text, a, b)),
                        ev("expected", suggestion),
                        ev("structure", "funktionsverbgefuege"),
                    ],
                );
            }
        }
    }
    // OG-DE-STIL-0004 (Füllwörter): zwei oder mehr Füllwörter im Satz (Adverbanalyse ADV:MOD).
    if an(ctx, R_STIL_0004) {
        let fuell: Vec<usize> = (0..n)
            .filter(|&i| {
                kl.has(i, F_FUELL) && ws[i].an.iter().any(|a| a.tag.starts_with("ADV:MOD"))
            })
            .collect();
        if fuell.len() >= 2 {
            let (a, b) = (ws[fuell[0]].start, ws[fuell[fuell.len() - 1]].end);
            stil(
                ctx,
                "OG-DE-STIL-0004",
                a,
                b,
                vec![
                    ev("anchor", excerpt(text, a, b)),
                    ev("structure", "fuellwoerter"),
                ],
            );
        }
    }
    // OG-DE-STIL-0005 (Modalpartikelhäufung): drei oder mehr Modalpartikeln im Satz (Adverbanalyse ADV:MOD).
    if an(ctx, R_STIL_0005) {
        let partikel: Vec<usize> = (0..n)
            .filter(|&i| {
                kl.has(i, F_MODAL) && ws[i].an.iter().any(|a| a.tag.starts_with("ADV:MOD"))
            })
            .collect();
        if partikel.len() >= 3 {
            let (a, b) = (ws[partikel[0]].start, ws[partikel[partikel.len() - 1]].end);
            stil(
                ctx,
                "OG-DE-STIL-0005",
                a,
                b,
                vec![
                    ev("anchor", excerpt(text, a, b)),
                    ev("structure", "modalpartikel-haeufung"),
                ],
            );
        }
    }
    // OG-DE-STIL-0007 (Elativ, 07.48): Superlativ, Nomen, Possessivbegleiter im Genitiv und „Lebens“ oder „Daseins“.
    if an(ctx, R_STIL_0007) {
        for i in 0..n.saturating_sub(3) {
            // Runde 3: die Klassenbits zuerst (billig); die Tag-Prüfungen nur bei Treffer der Bits.
            if !(kl.has(i + 2, F_ELATIV_BEG) && kl.has(i + 3, F_ELATIV_NOMEN)) {
                continue;
            }
            let sup = ws[i]
                .an
                .iter()
                .any(|a| a.tag.starts_with("ADJ:") && a.tag.contains(":SUP"));
            let nomen = ws[i + 1].an.iter().any(|a| a.tag.starts_with("SUB:"));
            if sup && nomen && (0..3).all(|k| benachbart(text, &ws[i + k], &ws[i + k + 1])) {
                let (a, b) = (ws[i].start, ws[i + 3].end);
                stil(
                    ctx,
                    "OG-DE-STIL-0007",
                    a,
                    b,
                    vec![ev("anchor", excerpt(text, a, b)), ev("structure", "elativ")],
                );
            }
        }
    }
    // Funktionswörter je Wort einmal aus den Klassen (Chiasmus und Alliteration prüfen sie mehrfach).
    if an(ctx, R_STIL_0012) || an(ctx, R_STIL_0013) {
        let stop: Vec<bool> = (0..n).map(|i| kl.has(i, F_FUNKTION)).collect();
        // OG-DE-STIL-0012 (Chiasmus, 17.22): Inhaltswörter A B B A (ohne Funktionswörter), zwei mittlere gleich.
        if an(ctx, R_STIL_0012) {
            let content: Vec<usize> = (0..n)
                .filter(|&i| kl.wort(i).chars().nth(2).is_some() && !stop[i])
                .collect();
            for k in 1..content.len().saturating_sub(2) {
                let (i, j, m, l) = (content[k - 1], content[k], content[k + 1], content[k + 2]);
                if kl.wort(j) == kl.wort(m)
                    && kl.wort(i) == kl.wort(l)
                    && kl.wort(i) != kl.wort(j)
                    && (l - i) <= 12
                {
                    let (a, b) = (ws[i].start, ws[l].end);
                    stil(
                        ctx,
                        "OG-DE-STIL-0012",
                        a,
                        b,
                        vec![
                            ev("anchor", excerpt(text, a, b)),
                            ev("structure", "chiasmus"),
                        ],
                    );
                }
            }
        }
        // OG-DE-STIL-0013 (Alliteration, 17.23): drei oder mehr aufeinanderfolgende Inhaltswörter (mindestens vier Buchstaben)
        // mit demselben Anfangsbuchstaben.
        if an(ctx, R_STIL_0013) {
            let mut lauf = 1usize;
            for w in 1..n {
                let equal = kl.wort(w).chars().next() == kl.wort(w - 1).chars().next()
                    && kl.wort(w).chars().nth(3).is_some()
                    && kl.wort(w - 1).chars().nth(3).is_some()
                    && !stop[w]
                    && !stop[w - 1];
                if equal {
                    lauf += 1;
                    if lauf == 3 {
                        let (a, b) = (ws[w - 2].start, ws[w].end);
                        stil(
                            ctx,
                            "OG-DE-STIL-0013",
                            a,
                            b,
                            vec![
                                ev("anchor", excerpt(text, a, b)),
                                ev("structure", "alliteration"),
                            ],
                        );
                    }
                } else {
                    lauf = 1;
                }
            }
        }
    }
    // OG-DE-STIL-0014 (Hyperbel, 17.26), OG-DE-STIL-0016 (Archaismus, 17.29), -0017 (Dialektismus, 17.30),
    // OG-DE-STIL-0018 (Umgangssprache, 17.31): einzelne Wörter aus geschlossenen Listen.
    let single: [(&str, u16, u32, &str); 4] = [
        ("OG-DE-STIL-0014", R_STIL_0014, F_HYPERBEL, "hyperbel"),
        ("OG-DE-STIL-0016", R_STIL_0016, F_ARCHAISMUS, "archaismus"),
        ("OG-DE-STIL-0017", R_STIL_0017, F_DIALEKT, "dialektwort"),
        ("OG-DE-STIL-0018", R_STIL_0018, F_UMGANG, "umgangssprache"),
    ];
    for (id, regel, merkmal, struktur) in single {
        if !an(ctx, regel) {
            continue;
        }
        // Runde 3: Dialekt- und Umgangswörter gehören in direkter Rede zur Figur (Ganghofer, Der laufende Berg: 792 von 815
        // Befunden standen in der Rede); gemeldet wird nur der Erzähltext.
        let nur_erzaehltext = regel == R_STIL_0017 || regel == R_STIL_0018;
        #[expect(
            clippy::needless_range_loop,
            reason = "rewriting as an iterator would change the bounds behaviour on inverted ranges (a slice panics, a range loop is empty); rewrite with tests later"
        )]
        for i in 0..n {
            if kl.has(i, merkmal) && !(nur_erzaehltext && word_in_rede(teile, i)) {
                let (a, b) = (ws[i].start, ws[i].end);
                stil(
                    ctx,
                    id,
                    a,
                    b,
                    vec![ev("anchor", excerpt(text, a, b)), ev("structure", struktur)],
                );
            }
        }
    }
    // OG-DE-STIL-0015 (Litotes, 17.27): verneinte Untertreibung aus einer geschlossenen Wortfolge.
    if an(ctx, R_STIL_0015) {
        // Runde 3: die Startpositionen des Satzes einmal sammeln.
        let starts: Vec<usize> = (0..n).filter(|&i| kl.has(i, F_LITOTES_START)).collect();
        for folge in LITOTES {
            for &i in &starts {
                if i + folge.len() <= n
                    && folge.iter().enumerate().all(|(k, f)| kl.wort(i + k) == *f)
                    && (0..folge.len() - 1).all(|k| benachbart(text, &ws[i + k], &ws[i + k + 1]))
                {
                    let (a, b) = (ws[i].start, ws[i + folge.len() - 1].end);
                    stil(
                        ctx,
                        "OG-DE-STIL-0015",
                        a,
                        b,
                        vec![
                            ev("anchor", excerpt(text, a, b)),
                            ev("structure", "litotes"),
                        ],
                    );
                }
            }
        }
    }
}

/// Prüft einen Satz auf Stilmuster (Befundart Style). Nie ein Fehler. Maske vor jeder Arbeit: abgeschaltete Regeln rechnen nichts.
/// `kl`: Wortklassen des Satzes (None, wenn die Wortsicht ungültig ist; die Parallelreihe läuft dann trotzdem über den Text).
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
    kl: Option<&Klassen>,
) {
    // J-1 (Gruppe B): Wortwiederholung im Nahbereich (OG-DE-STIL-0026) und gleicher Satzanfang (OG-DE-STIL-0027).
    wiederholung::pruefe_wiederholung(ctx, seg, satz);
    wiederholung::check_satzanfang(ctx, seg, satz);
    if ctx
        .disabled
        .range_from(R_STIL_0001 as usize, R_STIL_0018 as usize + 1)
    {
        return;
    }
    if an(ctx, R_STIL_0011) {
        messe_unter!(
            crate::rules::profil::ST_PARALLELISMUS,
            parallelismus(ctx, satz)
        );
    }
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    let ws = &sicht.worte;
    if an(ctx, R_STIL_0008) {
        messe_unter!(
            crate::rules::profil::ST_APOSIOPESE,
            aposiopese(ctx, seg, satz, ws)
        );
    }
    let satzmuster_aktiv = [
        R_STIL_0001,
        R_STIL_0003,
        R_STIL_0004,
        R_STIL_0005,
        R_STIL_0007,
        R_STIL_0012,
        R_STIL_0013,
        R_STIL_0014,
        R_STIL_0015,
        R_STIL_0016,
        R_STIL_0017,
        R_STIL_0018,
    ]
    .iter()
    .any(|&r| an(ctx, r));
    if let (true, Some(kl)) = (satzmuster_aktiv, kl) {
        messe_unter!(
            crate::rules::profil::ST_SATZMUSTER,
            satzmuster(ctx, ws, &sicht.parts, kl)
        );
    }
}

#[cfg(test)]
mod tests {
    use super::FUNKTIONSWOERTER;

    #[test]
    fn funktionswoerter_sind_sortiert_und_eindeutig() {
        assert!(
            FUNKTIONSWOERTER.windows(2).all(|p| p[0] < p[1]),
            "FUNKTIONSWOERTER sortiert und ohne Dubletten"
        );
    }
}
