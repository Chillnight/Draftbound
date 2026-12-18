// W7-GrammatikEngine Paket 19 Teil B (Zeichen und Kommas, Lernerkorpora), vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36); die
// Hilfen der D1-Regeln (clause.rs) und die Satzsicht der Familie ZEICHEN sind Vorlage.
// OG-DE-ZEICHEN-0040 (RW 2024 § 69 E1): eine direkte Frage in Satzform endet mit dem Fragezeichen, nicht mit dem Punkt. Erkannt werden
//   (a) die Entscheidungsfrage mit Verb am Satzanfang und dem Subjekt „du“ oder „ihr“ (auch mit Modalverb, das ZEICHEN-0002 ausnimmt) oder mit der
//       Höflichkeitsform „Sie“ nach einem Modalverb („Können Sie bitte …“; ohne Modalverb wäre „Gehen Sie …“ ein Imperativ),
//   (b) die W-Frage: Fragewort, unmittelbar danach (oder nach einem Maßadjektiv wie „hoch“, „weit“, „alt“) das finite Verb.
//   Ausgeschlossen: Rede, Anführungen, Klammern, Kommas, Gedankenstriche, Ausrufe-Idiome und Modalpartikeln, die Aussagen anzeigen.
// OG-DE-ZEICHEN-0041: Akut oder Gravis (´ `) zwischen Buchstaben statt des Apostrophs („geht´s“ → „geht’s“).
// OG-DE-ZEICHEN-0042 (RW 2024 § 73 ff.): Komma unmittelbar vor der schließenden Klammer („(nicht,)“) ist überflüssig.
// OG-DE-KOMMA-0046 (RW 2024 § 70): nach einer vorangestellten Wortgruppe (Präpositionalgruppe, Zeitangabe, Nominalgruppe), die kein finites Verb enthält,
//   steht vor dem finiten Verb des Satzes kein Komma („Letzte Woche, bin ich gefahren“). Verallgemeinerung von KOMMA-0024. Ausgenommen: Anreden, Namen,
//   Interjektionen und Antwortpartikeln, Einschübe (Komma-Paar mit Sprechverb oder Subjekt), Gliederungswörter und alles mit zweitem Komma vor dem Verb.
// Komplexität je Satz: O(T).
use super::e_regeln::{schaltsatz_at, SPRECHVERB};
use super::sicht::{Sicht, AUSSCHLUSS, STRICH};
use crate::contract::{token_flags, EditSafety, Kind, Replacement, Token, TokenKind};
use crate::rules::clause::clearly_finite;
use crate::rules::lists::INTERROGATIVES;
use crate::rules::tags;
use crate::rules::words::{analyze, Wd};
use crate::rules::{epoche_modern, ev, rule_index, Ctx, Finding, NO_INSERTION};

pub const ID_0040: &str = "OG-DE-ZEICHEN-0040";
pub const ID_0041: &str = "OG-DE-ZEICHEN-0041";
pub const ID_0042: &str = "OG-DE-ZEICHEN-0042";
pub const ID_0043: &str = "OG-DE-ZEICHEN-0043";
pub const ID_0044: &str = "OG-DE-ZEICHEN-0044";
pub const ID_K0048: &str = "OG-DE-KOMMA-0048";
pub const ID_K0046: &str = "OG-DE-KOMMA-0046";
pub const ID_K0047: &str = "OG-DE-KOMMA-0047";
pub const ID_C0049: &str = "OG-DE-KONTEXT-0049";

const KONF_SICHER: u16 = 900;
pub(super) const KONF_WAHRSCHEINLICH: u16 = 850;

/// Ausrufe- und Redewendungen in Frageform (ganzer Satz ohne Satzzeichen, kleingeschrieben). Ergänzt die Liste von ZEICHEN-0002.
const IDIOME: &[&str] = &[
    "wer weiß",
    "was weiß ich",
    "was tut das schon",
    "wer hätte das gedacht",
    "was kümmert es mich",
    "was geht dich das an",
    "was sagt man dazu",
    "siehst du wohl",
    "weißt du was",
    "hast du eine ahnung",
    "was weißt du schon",
    "bist du verrückt",
    "hast du töne",
    "bist du wahnsinnig",
    "bist du irre",
    "bist du noch zu retten",
    "wer weiß was",
    "was solls",
    "was soll das",
    "was ist los",
    "wie dem auch sei",
    "wo wir gerade dabei sind",
];

/// Vorgabe D12b (ZEICHEN-0002): Fragen mit anderem Subjekt als du oder ihr bleiben ohne Fehlerbefund. Solange die Vorgabe gilt, meldet die W-Frage nur einen Hinweis;
/// mit `true` wäre sie ein wahrscheinlicher Fehler (Messung im Bericht).
const W_FRAGE_FEHLER: bool = false;

/// Maßadjektive und -adverbien, die zwischen „wie“ und dem finiten Verb einer Frage stehen („Wie hoch ist …“).
const MASS: &[&str] = &[
    "hoch", "weit", "lange", "alt", "oft", "viel", "viele", "spät", "teuer", "lang",
];

/// Wörter, die nach dem Fragewort oder Verb eine Aussage anzeigen (Modalpartikeln).
const AUSSAGE_PARTIKEL: &[&str] = &[
    "schon", "bloß", "ja", "doch", "eben", "halt", "wohl", "nunmal",
];

/// Zeitangaben aus zwei Wörtern („Letzte Woche“, „Heute Abend“): erstes und zweites Wort.
const ZEIT_ERSTES: &[&str] = &[
    "heute",
    "gestern",
    "morgen",
    "vorgestern",
    "übermorgen",
    "letzte",
    "letzten",
    "letztes",
    "nächste",
    "nächsten",
    "nächstes",
    "jede",
    "jeden",
    "jedes",
    "diese",
    "diesen",
    "dieses",
    "vorige",
    "vorigen",
    "vergangene",
    "vergangenen",
];
const ZEIT_ZWEITES: &[&str] = &[
    "woche",
    "monat",
    "jahr",
    "tag",
    "abend",
    "morgen",
    "nacht",
    "mittag",
    "nachmittag",
    "vormittag",
    "sommer",
    "winter",
    "frühling",
    "herbst",
    "wochenende",
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
    "sonntag",
    "mal",
];

/// Interjektionen, Antwortpartikeln und Anredewörter am Satzanfang: das Komma danach ist richtig oder gehört zu anderen Regeln.
const ANFANG_AUSGENOMMEN: &[&str] = &[
    "ja",
    "nein",
    "doch",
    "gut",
    "okay",
    "ok",
    "na",
    "naja",
    "also",
    "nun",
    "tja",
    "ach",
    "oh",
    "ah",
    "hm",
    "hmm",
    "hallo",
    "hi",
    "hey",
    "danke",
    "bitte",
    "gewiss",
    "sicher",
    "sicherlich",
    "klar",
    "genau",
    "stimmt",
    "richtig",
    "eben",
    "halt",
    "wohl",
    "schön",
    "gern",
    "gerne",
    "übrigens",
    "eigentlich",
    "erstens",
    "zweitens",
    "drittens",
    "viertens",
    "einerseits",
    "andererseits",
    "sehr",
    "liebe",
    "lieber",
    "liebes",
    "guten",
    "gute",
    "herr",
    "frau",
    "doktor",
    "natürlich",
    "kurz",
    "ehrlich",
    "wirklich",
    "echt",
    "zunächst",
];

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

fn direct(s: &Sicht, a: usize, b: usize) -> bool {
    match (s.toks.get(a), s.toks.get(b)) {
        (Some(x), Some(y)) => x.end == y.start,
        _ => false,
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
pub(super) fn report(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    wert: &str,
    konf: u16,
    art: Kind,
    evidence: Vec<(String, String)>,
) {
    let Some(rule) = rule_index(id) else { return };
    if ctx.disabled.is_from(rule) {
        return;
    }
    // Keine Doppelbefunde an derselben Stelle (auch nicht mit anderen Regeln, die dasselbe Zeichen ändern).
    if ctx.out.iter().any(|f| {
        f.insertion == NO_INSERTION && f.start == start && f.end == end && f.kind == Kind::Error
    }) {
        return;
    }
    let b = Finding {
        rule,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: vec![Replacement {
            value: wert.to_string(),
            safety: EditSafety::SingleToken,
        }],
        konfidenz: konf,
        evidence,
    };
    ctx.push_with_kind(b, art);
}

/// Prüft einen Satz mit den Regeln dieses Moduls. `nach_zitat`: der Satz folgt direkt auf ein schließendes Anführungszeichen.
/// Wortanalyse des Tokens k. Das erste Wort einer weiteren Zeile im Satz erhält die Lesart des Satzanfangs (die gemeinsame Sicht kennt nur das
/// erste Wort des Satzes als Satzanfang): sonst fehlen ihm die Verblesarten großgeschriebener Wörter („Können“).
fn erstwort<'s>(ctx: &Ctx, s: &Sicht<'s>, k: usize) -> Option<Wd<'s>> {
    let first_word = (0..s.toks.len()).find(|&j| s.toks[j].kind == TokenKind::Word);
    if first_word == Some(k) {
        return s.wort(k).cloned();
    }
    let t = s.toks.get(k)?;
    if t.kind != TokenKind::Word {
        return None;
    }
    // Das Wort wird einzeln analysiert (Offsets 0 bis Länge); nur Text und Lesarten werden gelesen.
    let tok = Token {
        kind: t.kind,
        start: 0,
        end: t.text.len() as u32,
        flags: t.flags,
    };
    analyze(t.text, &tok, true, ctx.lex, ctx.region)
}

pub fn pruefe(ctx: &mut Ctx, s: &Sicht, after_quotation: bool, vers: bool) {
    if !epoche_modern(ctx) {
        return;
    }
    akut_gravis(ctx, s);
    klammer_komma(ctx, s);
    datum_punkt(ctx, s);
    name_genitiv_apostroph(ctx, s);
    rede_start_gross(ctx, s);
    datum_nach_stadt(ctx, s);
    bindestrich_empty(ctx, s);
    // Lernerbriefe und Zeilentexte: jede Zeile (Zeilenumbruch im Satz) beginnt einen eigenen Teil; die Satzgrenzen fehlen dort oft.
    for (i, (lo, hi)) in lines(s).into_iter().enumerate() {
        question_point(ctx, s, lo, hi, after_quotation && i == 0);
        if !vers {
            vorfeld_komma(ctx, s, lo, hi);
            and_komma(ctx, s, lo, hi, after_quotation && i == 0);
            super::focus_comma::check_line(ctx, s, lo, hi);
        }
        das_that(ctx, s, lo, hi);
        datum_ort(ctx, s, lo, hi);
        apposition_closing(ctx, s, lo, hi);
    }
}

/// Zeilenbereiche des Satzes: Token-Bereiche [lo, hi) zwischen Zeilenumbrüchen, ohne führenden und abschließenden Leerraum.
fn lines(s: &Sicht) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut lo = 0usize;
    let n = s.toks.len();
    for k in 0..=n {
        if k == n || matches!(s.toks[k].kind, TokenKind::SoftBreak | TokenKind::BlockBreak) {
            let mut a = lo;
            let mut b = k;
            while a < b && s.toks[a].kind == TokenKind::Space {
                a += 1;
            }
            while b > a && s.toks[b - 1].kind == TokenKind::Space {
                b -= 1;
            }
            if a < b {
                out.push((a, b));
            }
            lo = k + 1;
        }
    }
    out
}

fn has_zeichen_in(s: &Sicht, lo: usize, hi: usize, zeichen: &[&str]) -> bool {
    s.toks[lo..hi]
        .iter()
        .any(|t| t.kind == TokenKind::Punct && zeichen.contains(&t.text))
}

fn words_in(s: &Sicht, lo: usize, hi: usize) -> Vec<usize> {
    (lo..hi)
        .filter(|&k| matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number))
        .collect()
}

/// Finite Lesart des Wortes mit Person und Numerus.
fn verb_person(w: &Wd, person: u8, numerus: &str) -> bool {
    !w.declared
        && w.an.iter().any(|x| {
            tags::finite(&x.tag).is_some_and(|f| f.person == person && f.number == numerus)
        })
}

/// Modalverb oder „würde“-Form (Konjunktiv II von „werden“) in einer finiten Lesart.
fn modal_or_wuerde(w: &Wd) -> bool {
    w.an.iter().any(|x| {
        tags::finite(&x.tag).is_some_and(|f| {
            x.tag.starts_with("VER:MOD:") || (&*x.lemma == "werden" && f.tense == "KJ2")
        })
    })
}

fn wortfolge_in(s: &Sicht, lo: usize, hi: usize) -> String {
    s.toks[lo..hi]
        .iter()
        .filter(|x| matches!(x.kind, TokenKind::Word | TokenKind::Number))
        .map(|x| x.text.to_lowercase())
        .collect::<Vec<String>>()
        .join(" ")
}

/// OG-DE-ZEICHEN-0040: direkte Frage in Satzform mit Punkt am Satzende.
fn question_point(ctx: &mut Ctx, s: &Sicht, lo: usize, hi: usize, nach_zitat: bool) {
    if nach_zitat
        || s.rede_or_mention()
        || has_zeichen_in(s, lo, hi, AUSSCHLUSS)
        || has_zeichen_in(s, lo, hi, STRICH)
        || has_zeichen_in(s, lo, hi, &["-", "‑", "‐", ","])
    {
        return;
    }
    let ende = hi - 1;
    let tok = &s.toks[ende];
    if tok.kind != TokenKind::Punct || tok.text != "." {
        return;
    }
    let Some(vor) = (lo..ende)
        .rev()
        .find(|&k| s.toks[k].kind != TokenKind::Space)
    else {
        return;
    };
    if s.toks[vor].kind != TokenKind::Word
        || s.toks[vor].end != tok.start
        || s.toks[vor].flags & token_flags::ABBREVIATION != 0
    {
        return;
    }
    if s.toks[lo..hi]
        .iter()
        .filter(|x| x.kind == TokenKind::Punct)
        .count()
        != 1
    {
        return;
    }
    let worte = words_in(s, lo, hi);
    let (Some(&w0), Some(&w1)) = (worte.first(), worte.get(1)) else {
        return;
    };
    if worte.iter().any(|&k| s.toks[k].kind == TokenKind::Number) {
        return;
    }
    let a_wd = erstwort(ctx, s, w0);
    let (Some(a), Some(b)) = (a_wd.as_ref(), s.wort(w1)) else {
        return;
    };
    if !a.first_upper() || a.declared || a.number || b.declared {
        return;
    }
    if IDIOME.contains(&wortfolge_in(s, lo, hi).as_str()) {
        return;
    }
    if worte
        .iter()
        .skip(1)
        .any(|&k| AUSSAGE_PARTIKEL.contains(&s.toks[k].text.to_lowercase().as_str()))
    {
        return;
    }
    let mut konf = 0u16;
    let mut verb = String::new();
    let mut form = "";
    let mut art = Kind::Error;
    // (a) Entscheidungsfrage: finites Verb, danach das Subjekt du, ihr oder Sie.
    if a.any_finite() && worte.len() >= 3 && b.has_tag(|x| tags::any_prefix(x, &["PRO:PER"])) {
        match b.lower().as_ref() {
            "du" if verb_person(a, b'2', "SIN") => (konf, form) = (KONF_SICHER, "entscheidung-du"),
            "ihr" if verb_person(a, b'2', "PLU") => {
                (konf, form) = (KONF_SICHER, "entscheidung-ihr")
            }
            "sie" if b.text == "Sie" && verb_person(a, b'3', "PLU") && modal_or_wuerde(a) => {
                (konf, form) = (KONF_WAHRSCHEINLICH, "entscheidung-sie")
            }
            _ => {}
        }
        verb = a.text.to_string();
        // Bitten in Frageform („Kannst du …“, „Würden Sie …“) dürfen mit Punkt enden (Duden): nur Hinweis, nie Fehler.
        if konf != 0
            && a.an.iter().any(|x| {
                tags::finite(&x.tag).is_some_and(|f| {
                    &*x.lemma == "können" || (&*x.lemma == "werden" && f.tense == "KJ2")
                })
            })
        {
            art = Kind::Hint;
            konf = KONF_WAHRSCHEINLICH;
        }
    }
    // (b) W-Frage: Fragewort, danach das finite Verb (unmittelbar oder nach einem Maßadjektiv bei „wie“).
    if konf == 0 && INTERROGATIVES.contains(&a.lower().as_ref()) && worte.len() >= 2 {
        let mut vk = w1;
        if a.lower().as_ref() == "wie" && MASS.contains(&b.lower().as_ref()) {
            if let Some(&w2) = worte.get(2) {
                vk = w2;
            }
        }
        if let Some(v) = s.wort(vk) {
            if !v.declared && clearly_finite(v) && !v.first_upper() {
                konf = KONF_WAHRSCHEINLICH;
                if !W_FRAGE_FEHLER {
                    art = Kind::Hint;
                }
                form = "w-frage";
                verb = v.text.to_string();
            }
        }
    }
    if konf == 0 {
        return;
    }
    // ZEICHEN-0002 meldet dieselbe Stelle schon (nicht doppelt).
    let Some(r0002) = rule_index("OG-DE-ZEICHEN-0002") else {
        return;
    };
    if ctx
        .out
        .iter()
        .any(|f| f.rule == r0002 && f.start == tok.start)
    {
        return;
    }
    let ev_ = vec![
        ev("anchor", a.text),
        ev("verb", &verb),
        ev("structure", form),
        ev("expected", "?"),
    ];
    if art == Kind::Hint {
        let mut ev_ = ev_;
        ev_.push(ev("bedeutung", "offen"));
        report(ctx, ID_0040, tok.start, tok.end, "?", konf, art, ev_);
    } else {
        report(ctx, ID_0040, tok.start, tok.end, "?", konf, art, ev_);
    }
}

/// OG-DE-ZEICHEN-0041: Akut oder Gravis zwischen zwei Buchstaben statt des Apostrophs.
fn akut_gravis(ctx: &mut Ctx, s: &Sicht) {
    if s.rede_or_mention() {
        return;
    }
    for k in 1..s.toks.len().saturating_sub(1) {
        if !is_point(s, k, &["´", "`"])
            || !is_word(s, k - 1)
            || !is_word(s, k + 1)
            || !direct(s, k - 1, k)
            || !direct(s, k, k + 1)
        {
            continue;
        }
        // Namen mit Apostroph („D´Artagnan“, „O´Brien“): einbuchstabiger Namensvorsatz.
        if s.toks[k - 1].text.chars().count() == 1 {
            continue;
        }
        let after = t(s, k + 1);
        let sicher = after == "s" || after == "ne" || after == "n";
        let tok = &s.toks[k];
        let ev_ = vec![
            ev("anchor", &format!("{}{}{}", t(s, k - 1), tok.text, after)),
            ev("expected", "apostrophe"),
        ];
        report_old(
            ctx,
            ID_0041,
            tok.start,
            tok.end,
            &["’", "'"],
            if sicher {
                KONF_SICHER
            } else {
                KONF_WAHRSCHEINLICH
            },
            Kind::Error,
            ev_,
        );
    }
}

/// OG-DE-ZEICHEN-0042: Komma unmittelbar vor der schließenden runden Klammer.
fn klammer_komma(ctx: &mut Ctx, s: &Sicht) {
    for k in 1..s.toks.len().saturating_sub(1) {
        if !is_point(s, k, &[","])
            || !is_point(s, k + 1, &[")"])
            || !is_word(s, k - 1)
            || !direct(s, k, k + 1)
        {
            continue;
        }
        if alte_schreibung(ctx.text) {
            return;
        }
        let tok = &s.toks[k];
        report(
            ctx,
            ID_0042,
            tok.start,
            tok.end,
            "",
            KONF_SICHER,
            Kind::Error,
            vec![
                ev("anchor", t(s, k - 1)),
                ev("expected", "no-comma-before-bracket"),
            ],
        );
    }
    // Punkt vor der schließenden Klammer, wenn der Satz hinter der Klammer mit Punkt endet („(leider zu spät.).“): der innere Punkt entfällt.
    for k in 1..s.toks.len().saturating_sub(2) {
        if !is_point(s, k, &["."])
            || !is_point(s, k + 1, &[")"])
            || !is_point(s, k + 2, &["."])
            || !is_word(s, k - 1)
            || !direct(s, k, k + 1)
            || !direct(s, k + 1, k + 2)
        {
            continue;
        }
        if s.toks[k - 1].flags & token_flags::ABBREVIATION != 0 || alte_schreibung(ctx.text) {
            continue;
        }
        let tok = &s.toks[k];
        report(
            ctx,
            ID_0042,
            tok.start,
            tok.end,
            "",
            KONF_SICHER,
            Kind::Error,
            vec![
                ev("anchor", t(s, k - 1)),
                ev("expected", "no-point-before-bracket"),
            ],
        );
    }
}

/// Nominaler Teil des Satzgliedes: Wort ohne finite Lesart und ohne Namenslesart.
fn member_word_ok(w: &Wd) -> bool {
    !w.declared && !w.truncated && !clearly_finite(w) && !w.has_tag(|x| x.starts_with("EIG"))
}

/// OG-DE-KOMMA-0046: Komma zwischen einer vorangestellten Wortgruppe ohne Verb und dem finiten Verb des Satzes.
fn vorfeld_komma(ctx: &mut Ctx, s: &Sicht, lo: usize, hi: usize) {
    if s.rede_or_mention()
        || has_zeichen_in(s, lo, hi, AUSSCHLUSS)
        || has_zeichen_in(s, lo, hi, STRICH)
    {
        return;
    }
    let f = lo;
    if !is_word(s, f) {
        return;
    }
    // Das erste Satzzeichen der Zeile muss ein Komma sein; davor nur Wörter und Zahlen.
    let n = hi;
    let Some(c) = (f..n).find(|&k| s.toks[k].kind == TokenKind::Punct) else {
        return;
    };
    if !is_point(s, c, &[","]) || !direct(s, c - 1, c) || !is_word(s, c - 1) {
        return;
    }
    let front: Vec<usize> = (f..c)
        .filter(|&k| matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number))
        .collect();
    if front.is_empty()
        || front.len() > 5
        || (f..c).any(|k| {
            !matches!(
                s.toks[k].kind,
                TokenKind::Word | TokenKind::Number | TokenKind::Space
            )
        })
    {
        return;
    }
    let first_wd = erstwort(ctx, s, front[0]);
    let Some(first) = first_wd.as_ref() else {
        return;
    };
    let first_klein = first.lower();
    if ANFANG_AUSGENOMMEN.contains(&first_klein.as_ref()) {
        return;
    }
    // Das Komma ist das erste Satzzeichen; danach muss das finite Verb folgen (Verbzweitstellung).
    let Some(b) = (c + 1..n).find(|&k| s.toks[k].kind != TokenKind::Space) else {
        return;
    };
    if !is_word(s, b) {
        return;
    }
    let Some(verb) = s.wort(b) else { return };
    // Plural-Homograph des Infinitivs („Im Sommer, fahren wir“): finit, wenn unmittelbar ein Subjektpronomen folgt.
    let subjekt_follows = words_in(s, b + 1, hi)
        .first()
        .and_then(|&k| s.wort(k))
        .is_some_and(|w| {
            !w.first_upper()
                && (SUBJEKT_NOM.contains(&w.lower().as_ref()) || w.lower().as_ref() == "sie")
        });
    let pron_first = front.len() == 1
        && first.first_upper()
        && matches!(
            first_klein.as_ref(),
            "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
        );
    if verb.declared
        || verb.truncated
        || !(clearly_finite(verb) || (verb.any_finite() && (subjekt_follows || pron_first)))
        || SPRECHVERB.contains(&verb.lower().as_ref())
    {
        return;
    }
    // QG2: Schaltsatz mit Kommas auf beiden Seiten („Im Zimmer, meine ich, war es dunkel“): das Komma öffnet den Einschub und steht
    // nicht vor dem Verb des Satzes. Ohne schließendes Komma („Heute, finden wir schön“) bleibt der Befund.
    if schaltsatz_at(s, b) {
        return;
    }
    // Alle Wörter der Wortgruppe: kein finites Verb, kein Name, höchstens eine Zahl.
    for &k in &front {
        let w = if k == front[0] {
            Some(first)
        } else {
            s.wort(k)
        };
        match w {
            Some(w) if member_word_ok(w) => {}
            _ => return,
        }
    }
    // Art der Wortgruppe: Präposition am Anfang, Zeitangabe oder Adverb, attributives Adjektiv + Nomen oder Begleiter + Nomen.
    let letzt = s.wort(*front.last().unwrap_or(&f));
    let Some(letzt) = letzt else { return };
    let pron_start = front.len() == 1
        && first.first_upper()
        && matches!(
            first_klein.as_ref(),
            "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr" | "man"
        );
    let last_ok = pron_start
        || letzt.has_tag(|x| {
            x.starts_with("SUB")
                || x.starts_with("ADV")
                || x.starts_with("PRP")
                || x.starts_with("ADJ")
                || x.starts_with("ZAL")
                || x.starts_with("NUM")
        });
    if !last_ok
        || letzt.has_tag(|x| x.starts_with("KON"))
            && !letzt.has_tag(|x| x.starts_with("SUB") || x.starts_with("ADV"))
    {
        return;
    }
    // In literarischen Texten sind vorangestellte Nominalgruppen, Partizipialgruppen und Absolutkonstruktionen mit Komma oft richtig
    // (Herausstellung, Einschub). Deshalb nur: Präpositionalgruppe, einzelnes Adverb und feste Zeitangabe aus zwei Wörtern.
    let merged = matches!(
        first_klein.as_ref(),
        "am" | "im"
            | "zum"
            | "zur"
            | "vom"
            | "beim"
            | "ans"
            | "ins"
            | "aufs"
            | "fürs"
            | "ums"
            | "übers"
    );
    let praep = first.an.iter().any(|x| x.tag.starts_with("PRP"))
        && !first
            .an
            .iter()
            .any(|x| x.tag.starts_with("KON") || (x.tag.starts_with("ART") && !merged))
        || merged && front.len() >= 2;
    let adv = front.len() == 1
        && !first.an.is_empty()
        && first.an.iter().all(|x| x.tag.starts_with("ADV"));
    let time = front.len() == 2
        && ZEIT_ERSTES.contains(&first_klein.as_ref())
        && s.wort(front[1])
            .is_some_and(|w| ZEIT_ZWEITES.contains(&w.lower().as_ref()));
    // Subjektpronomen am Satzanfang + Komma + Verb mit gleicher Person und Zahl („Wir, gehen nach Hause“).
    let pron = pron_start && {
        let should: &[(u8, &str)] = match first_klein.as_ref() {
            "ich" => &[(b'1', "SIN")],
            "du" => &[(b'2', "SIN")],
            "er" | "es" | "man" => &[(b'3', "SIN")],
            "sie" => &[(b'3', "SIN"), (b'3', "PLU")],
            "wir" => &[(b'1', "PLU")],
            _ => &[(b'2', "PLU")],
        };
        fin_pairs(verb).iter().any(|p| should.contains(p))
    };
    if !(praep || adv || time || pron) {
        return;
    }
    // Partizipien und prädikative Adjektive in der Wortgruppe zeigen eine Partizipial- oder Absolutgruppe an (richtiges Komma).
    for &k in &front {
        if s.wort(k).is_some_and(|w| {
            w.has_tag(|x| {
                x.starts_with("VER:PA")
                    || x.starts_with("PA1")
                    || x.starts_with("PA2")
                    || x.starts_with("ADJ:PRD")
            })
        }) {
            return;
        }
    }
    // Einschub: nach dem Verb folgt innerhalb weniger Wörter ein zweites Komma (Komma-Paar), oder ein Redeverb steht davor.
    let mut gezaehlt = 0usize;
    for k in (b + 1)..n {
        if s.toks[k].kind == TokenKind::Punct {
            if s.toks[k].text == "," && gezaehlt <= 3 {
                return;
            }
            break;
        }
        if matches!(s.toks[k].kind, TokenKind::Word | TokenKind::Number) {
            gezaehlt += 1;
        }
    }
    if alte_schreibung(ctx.text) {
        return;
    }
    let tok = &s.toks[c];
    let ev_ = vec![
        ev("anchor", t(s, c - 1)),
        ev("verb", verb.text),
        ev("structure", "vorfeld"),
        ev("expected", "no-comma-before-verb"),
    ];
    report(
        ctx,
        ID_K0046,
        tok.start,
        tok.end,
        "",
        KONF_WAHRSCHEINLICH,
        Kind::Error,
        ev_,
    );
}

/// Finite Lesarten (Person, Numerus) eines Wortes.
pub(super) fn fin_pairs(w: &Wd) -> Vec<(u8, &'static str)> {
    w.an.iter()
        .filter_map(|x| tags::finite(&x.tag))
        .map(|f| (f.person, f.number))
        .collect()
}

/// OG-DE-KOMMA-0047 (version 2, QG4 P1): comma before "und" or "oder" when a finite verb without a subject of its own follows and agrees with the
/// finite verb of the clause before ("Ich warte auf Antwort, und bin bereit"): shared subject, no comma. The check lives in and_comma.rs.
fn and_komma(ctx: &mut Ctx, s: &Sicht, lo: usize, hi: usize, after_quote: bool) {
    super::and_comma::check_line(ctx, s, lo, hi, after_quote);
}

/// Nominativ-Subjektpronomen, nach denen „das“ nur die Konjunktion „dass“ sein kann.
pub(super) const SUBJEKT_NOM: &[&str] = &["ich", "du", "er", "wir", "ihr", "man", "es"];
const POSSESSIV_NOM: &[&str] = &[
    "mein", "meine", "dein", "deine", "sein", "seine", "ihre", "unsere", "unser", "eure", "euer",
];

/// OG-DE-KONTEXT-0049: „das“ statt „dass“ vor einem Subjekt (Personalpronomen im Nominativ oder Possessiv + Nomen) ohne Komma und ohne
/// Bezugsnomen davor („Ich finde schön das er kommt“). Mit Nomen davor wäre „das“ ein Relativpronomen („das Buch das ich las“).
fn das_that(ctx: &mut Ctx, s: &Sicht, lo: usize, hi: usize) {
    if s.rede_or_mention() || has_zeichen_in(s, lo, hi, AUSSCHLUSS) {
        return;
    }
    let worte = words_in(s, lo, hi);
    for pos in 1..worte.len().saturating_sub(1) {
        let k = worte[pos];
        if s.toks[k].text != "das" {
            continue;
        }
        // Direkt hinter dem Vorwort, ohne Satzzeichen dazwischen (mit Komma: KONTEXT-0047).
        let vk = worte[pos - 1];
        let nk = worte[pos + 1];
        if (vk + 1..k).any(|j| s.toks[j].kind != TokenKind::Space)
            || (k + 1..nk).any(|j| s.toks[j].kind != TokenKind::Space)
        {
            continue;
        }
        let (Some(vor), Some(nach)) = (s.wort(vk), s.wort(nk)) else {
            continue;
        };
        if vor.declared || nach.declared || vor.truncated || nach.truncated {
            continue;
        }
        if vor.has_tag(|x| x.starts_with("SUB:") || x.starts_with("EIG") || x.starts_with("PRP"))
            || matches!(
                vor.lower().as_ref(),
                "und"
                    | "oder"
                    | "aber"
                    | "dann"
                    | "als"
                    | "wie"
                    | "bis"
                    | "ob"
                    | "dass"
                    | "weil"
                    | "wenn"
            )
        {
            continue;
        }
        // Das Folgewort ist ein Subjekt im Nominativ (kleingeschrieben, damit Namen und Nomen nicht gemeint sind).
        let nl = nach.lower();
        let subjekt = !nach.first_upper()
            && (SUBJEKT_NOM.contains(&nl.as_ref())
                || (POSSESSIV_NOM.contains(&nl.as_ref())
                    && worte
                        .get(pos + 2)
                        .and_then(|&j| s.wort(j))
                        .is_some_and(|w| w.first_upper() && w.has_tag(|x| x.starts_with("SUB:")))));
        if !subjekt {
            continue;
        }
        let tok = &s.toks[k];
        // Dieselbe Stelle melden KONTEXT-0001, -0043 und -0047 schon (Verbletzt, Nomen, Komma davor): kein zweiter Befund.
        let known: Vec<u16> = [
            "OG-DE-KONTEXT-0001",
            "OG-DE-KONTEXT-0043",
            "OG-DE-KONTEXT-0047",
        ]
        .iter()
        .filter_map(|i| rule_index(i))
        .collect();
        if ctx
            .out
            .iter()
            .any(|f| known.contains(&f.rule) && f.start <= tok.end && tok.start <= f.end)
        {
            continue;
        }
        let ev_ = vec![
            ev("anchor", "das"),
            ev("expected", "dass"),
            ev("structure", "das-subjekt"),
        ];
        report(
            ctx,
            ID_C0049,
            tok.start,
            tok.end,
            "dass",
            KONF_WAHRSCHEINLICH,
            Kind::Error,
            ev_,
        );
    }
}

const MONATE: &[&str] = &[
    "januar",
    "februar",
    "märz",
    "april",
    "mai",
    "juni",
    "juli",
    "august",
    "september",
    "oktober",
    "november",
    "dezember",
];
const DATUM_VOR: &[&str] = &[
    "am", "vom", "bis", "von", "ab", "zum", "zur", "seit", "vor", "nach", "den", "dem", "für",
    "zwischen", "um", "des",
];

/// OG-DE-ZEICHEN-0043: Der Punkt der Ordnungszahl in einem Datum fehlt („am 09 Juli“ → „am 09. Juli“). Nur direkt hinter einem Vorwort
/// (am, vom, bis, von, ab, zum, seit, vor, nach, den …), eine Zahl von 1 bis 31 und ein Monatsname danach.
fn datum_punkt(ctx: &mut Ctx, s: &Sicht) {
    if s.rede_or_mention() {
        return;
    }
    let n = s.toks.len();
    for k in 1..n.saturating_sub(2) {
        if s.toks[k].kind != TokenKind::Number
            || s.toks[k + 1].kind != TokenKind::Space
            || !is_word(s, k + 2)
            || s.toks[k].text.chars().count() > 2
        {
            continue;
        }
        let Ok(zahl) = s.toks[k].text.parse::<u32>() else {
            continue;
        };
        if !(1..=31).contains(&zahl)
            || !MONATE.contains(&s.toks[k + 2].text.to_lowercase().as_str())
        {
            continue;
        }
        let Some(vorher) = (0..k).rev().find(|&j| s.toks[j].kind != TokenKind::Space) else {
            continue;
        };
        if !is_word(s, vorher)
            || !DATUM_VOR.contains(&s.toks[vorher].text.to_lowercase().as_str())
            || s.toks[vorher + 1..k]
                .iter()
                .any(|x| x.kind != TokenKind::Space)
        {
            continue;
        }
        // Folgt dem Monatsnamen ein Bindestrich-Kompositum („Mai-Käfer“), ist es ein einziges Wort (Tokenisierung) und wird nicht getroffen.
        let tok = &s.toks[k];
        let wert = format!("{}.", tok.text);
        // Der Hinweis von ZEICHEN-0037 an derselben Zahl bleibt bestehen (Regel unverändert); dieser Befund ist der sichere Fehler dazu.
        let ev_ = vec![
            ev("anchor", &format!("{} {}", tok.text, s.toks[k + 2].text)),
            ev("expected", &wert),
            ev("structure", "datum-ordnungszahl"),
        ];
        report(
            ctx,
            ID_0043,
            tok.start,
            tok.end,
            &wert,
            KONF_SICHER,
            Kind::Error,
            ev_,
        );
    }
}

/// Der Text zeigt die Schreibung vor 1996 („daß“, „muß“, „Thür“ …): Klammer-, Komma- und Zusammenschreibungsregeln der heutigen Schreibung gelten dort nicht.
pub(super) fn alte_schreibung(text: &str) -> bool {
    crate::rules::document::old_spelling(text)
}

/// Befund mit Einfügung eines Kommas hinter dem Wort (Ersatz „Wort,“, MinimalInsert).
fn report_komma_after(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    text: &str,
    konf: u16,
    evidence: Vec<(String, String)>,
) {
    let Some(rule) = rule_index(id) else { return };
    if ctx.disabled.is_from(rule) || ctx.out.iter().any(|f| f.insertion == end) {
        return;
    }
    let b = Finding {
        rule,
        start,
        end,
        insertion: end,
        related: Vec::new(),
        repl: vec![Replacement {
            value: format!("{text},"),
            safety: EditSafety::MinimalInsert,
        }],
        konfidenz: konf,
        evidence,
    };
    ctx.push(b);
}

/// OG-DE-KOMMA-0048: Ort und Datum im Briefkopf („Berlin den 5. Mai 2020“): hinter dem Ort steht ein Komma. Nur am Zeilenanfang, der Ort ist
/// ein Name (ein bis drei großgeschriebene Wörter, das erste mit Namenslesart oder „Stadt“ + Kennbuchstabe), danach „den“ und eine Ordnungszahl mit Punkt.
fn datum_ort(ctx: &mut Ctx, s: &Sicht, lo: usize, hi: usize) {
    if s.rede_or_mention() {
        return;
    }
    let worte = words_in(s, lo, hi);
    let Some(pos_the) = worte.iter().position(|&k| s.toks[k].text == "den") else {
        return;
    };
    if pos_the == 0 || pos_the > 3 || worte[0] != lo {
        return;
    }
    let place: Vec<usize> = worte[..pos_the].to_vec();
    if place.iter().any(|&k| {
        !s.toks[k]
            .text
            .chars()
            .next()
            .is_some_and(|c| c.is_uppercase())
    }) {
        return;
    }
    let erster = s.wort(place[0]);
    let name_ok = erster.is_some_and(|w| {
        !w.declared
            && w.has_tag(|x| x.starts_with("EIG") && x.ends_with(":STD"))
            && !w.has_tag(|x| {
                x.starts_with("EIG")
                    && (x.ends_with(":VOR") || x.ends_with(":NAC") || x.ends_with(":PER"))
            })
    }) || (s.toks[place[0]].text == "Stadt"
        && place.len() == 2
        && s.toks[place[1]].text.chars().count() == 1);
    if !name_ok || (lo..place[place.len() - 1] + 1).any(|k| s.toks[k].kind == TokenKind::Punct) {
        return;
    }
    // Zwischen dem Ort und „den“ nur Leerzeichen; danach Zahl, Punkt, Monatsname.
    let letzt = place[place.len() - 1];
    let after_place = (letzt + 1..worte[pos_the]).all(|k| s.toks[k].kind == TokenKind::Space);
    let Some(zahl) = (worte[pos_the] + 1..hi).find(|&k| s.toks[k].kind != TokenKind::Space) else {
        return;
    };
    if !after_place || s.toks[zahl].kind != TokenKind::Number || !is_point(s, zahl + 1, &["."]) {
        return;
    }
    let Some(monat) = (zahl + 2..hi).find(|&k| s.toks[k].kind != TokenKind::Space) else {
        return;
    };
    if !is_word(s, monat) || !MONATE.contains(&s.toks[monat].text.to_lowercase().as_str()) {
        return;
    }
    let tok = &s.toks[letzt];
    let ev_ = vec![
        ev("anchor", tok.text),
        ev("expected", "comma"),
        ev("structure", "ort-datum"),
    ];
    report_komma_after(
        ctx,
        ID_K0048,
        tok.start,
        tok.end,
        tok.text,
        KONF_SICHER,
        ev_,
    );
}

/// Besitz- und Personennomen, vor denen ein Name auf s, ß, x, z im Genitiv den Apostroph braucht („Hans’ Auto“).
pub(super) const BESITZ_NOMEN: &[&str] = &[
    "Auto",
    "Bruder",
    "Buch",
    "Brille",
    "Fahrrad",
    "Frau",
    "Freund",
    "Freundin",
    "Geburtstag",
    "Haus",
    "Hund",
    "Hut",
    "Idee",
    "Katze",
    "Kind",
    "Mann",
    "Mutter",
    "Oma",
    "Onkel",
    "Opa",
    "Schwester",
    "Sohn",
    "Tante",
    "Tochter",
    "Vater",
    "Eltern",
    "Familie",
    "Wohnung",
    "Zimmer",
    "Tasche",
    "Handy",
    "Freunde",
];

/// OG-DE-ZEICHEN-0044 (version 2, QG4 P4): genitive of a name without apostrophe; the check lives in name_genitive.rs.
fn name_genitiv_apostroph(ctx: &mut Ctx, s: &Sicht) {
    super::name_genitive::check(ctx, s);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Ergänzungen nach den Blindfällen B (Paket 19): mehrere Vorschläge, Rede am Satzanfang, Apposition und Einschub, Bindestrich mit Leerzeichen.

pub const ID_G0005: &str = "OG-DE-GROSS-0005";
pub const ID_K0049: &str = "OG-DE-KOMMA-0049";
pub const ID_0045: &str = "OG-DE-ZEICHEN-0045";

/// Wie `melde`, mit mehreren Ersatzvorschlägen (der erste ist der bevorzugte).
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
pub(super) fn report_old(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    values: &[&str],
    konf: u16,
    art: Kind,
    evidence: Vec<(String, String)>,
) {
    let Some(rule) = rule_index(id) else { return };
    if ctx.disabled.is_from(rule) {
        return;
    }
    if ctx.out.iter().any(|f| {
        f.insertion == NO_INSERTION && f.start == start && f.end == end && f.kind == Kind::Error
    }) {
        return;
    }
    let repl = values
        .iter()
        .map(|w| Replacement {
            value: (*w).to_string(),
            safety: EditSafety::SingleToken,
        })
        .collect();
    ctx.push_with_kind(
        Finding {
            rule,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl,
            konfidenz: konf,
            evidence,
        },
        art,
    );
}

/// OG-DE-GROSS-0005: Eine wörtliche Rede am Satzanfang beginnt großgeschrieben („komm hierher“, sagte er → „Komm hierher“, sagte er).
/// Nur wenn die Anführung eine Rede ist: sie endet auf . ! ? vor dem schließenden Zeichen oder wird vom Komma und einem Redeverb gefolgt.
fn rede_start_gross(ctx: &mut Ctx, s: &Sicht) {
    let Some(f) = s.erstes() else { return };
    if s.toks[f].kind != TokenKind::Punct || s.toks[f].text != "„" {
        return;
    }
    let Some(w) = (f + 1..s.toks.len()).find(|&k| s.toks[k].kind != TokenKind::Space) else {
        return;
    };
    if !is_word(s, w) || !direct(s, f, w) {
        return;
    }
    if s.toks[w]
        .text
        .chars()
        .next()
        .is_none_or(|c| !c.is_lowercase())
    {
        return;
    }
    // Der Satz beginnt nach einer Satzgrenze (Textanfang, Zeilenumbruch, Satzschlusszeichen, Anführungszeichen), nicht nach Komma oder Doppelpunkt.
    let davor = ctx
        .text
        .get(..s.toks[f].start as usize)
        .unwrap_or("")
        .trim_end_matches([' ', '\t']);
    match davor.chars().last() {
        None | Some('\n') | Some('.') | Some('!') | Some('?') => {}
        _ => return,
    }
    // Die Rede: schließendes Anführungszeichen suchen.
    let Some(c) = (w..s.toks.len())
        .find(|&k| s.toks[k].kind == TokenKind::Punct && matches!(s.toks[k].text, "“" | "”"))
    else {
        return;
    };
    let content: usize = (w..c)
        .filter(|&k| s.toks[k].kind == TokenKind::Word)
        .count();
    let before_closing = (w..c).rev().find(|&k| s.toks[k].kind != TokenKind::Space);
    let satzzeichen = before_closing.is_some_and(|k| {
        s.toks[k].kind == TokenKind::Punct && matches!(s.toks[k].text, "." | "!" | "?" | "…")
    });
    let begleit = is_point(s, c + 1, &[","])
        && (c + 2..s.toks.len())
            .find(|&k| s.toks[k].kind != TokenKind::Space)
            .is_some_and(|k| {
                is_word(s, k) && SPRECHVERB.contains(&s.toks[k].text.to_lowercase().as_str())
            });
    if content < 2 || !(satzzeichen || begleit) {
        return;
    }
    let tok = &s.toks[w];
    // GENRE: chat style and consistent lower case writing are stylistic devices (shared check with ORTHO-0001).
    if crate::rules::families::ortho::lowercase_style_text(ctx.text, tok.start as usize, tok.text) {
        return;
    }
    let mut zeichen = tok.text.chars();
    let Some(erster) = zeichen.next() else { return };
    let gross: String = erster.to_uppercase().chain(zeichen).collect();
    let ev_ = vec![
        ev("anchor", tok.text),
        ev("expected", &gross),
        ev("structure", "rede-anfang"),
    ];
    report(
        ctx,
        ID_G0005,
        tok.start,
        tok.end,
        &gross,
        KONF_WAHRSCHEINLICH,
        Kind::Error,
        ev_,
    );
}

/// OG-DE-KOMMA-0049: Das schließende Komma einer nachgestellten Apposition oder eines Einschubs fehlt:
/// a) „Mein Bruder Peter, der Lehrer kommt morgen“ (Possessiv/Artikel + Nomen + Name, Komma, Apposition mit Artikel, danach unmittelbar das finite Verb),
/// b) „Viele Städte, z. B. Paris sind schön“ (Einschub mit z. B. oder d. h. aus einem Wort, danach unmittelbar das finite Verb).
fn apposition_closing(ctx: &mut Ctx, s: &Sicht, lo: usize, hi: usize) {
    if s.rede_or_mention()
        || has_zeichen_in(s, lo, hi, AUSSCHLUSS)
        || has_zeichen_in(s, lo, hi, STRICH)
    {
        return;
    }
    let Some(c) = (lo..hi).find(|&k| is_point(s, k, &[","])) else {
        return;
    };
    let nach: Vec<usize> = words_in(s, c + 1, hi);
    let vor: Vec<usize> = words_in(s, lo, c);
    if vor.is_empty() || nach.len() < 3 {
        return;
    }
    // b) Einschub „z. B. X Verb“
    let b_insertion = nach.len() >= 4
        && matches!(s.toks[nach[0]].text.to_lowercase().as_str(), "z" | "d")
        && is_point(s, nach[0] + 1, &["."])
        && matches!(s.toks[nach[1]].text.to_lowercase().as_str(), "b" | "h")
        && is_point(s, nach[1] + 1, &["."]);
    if b_insertion {
        let (Some(x), Some(v)) = (s.wort(nach[2]), s.wort(nach[3])) else {
            return;
        };
        if x.declared
            || x.truncated
            || !x.first_upper()
            || !x.has_tag(|t| t.starts_with("SUB:") || t.starts_with("EIG"))
            || v.declared
            || !clearly_finite(v)
            || (nach[2] + 1..nach[3]).any(|k| s.toks[k].kind != TokenKind::Space)
        {
            return;
        }
        if alte_schreibung(ctx.text) {
            return;
        }
        let tok = &s.toks[nach[2]];
        let ev_ = vec![
            ev("anchor", tok.text),
            ev("verb", v.text),
            ev("structure", "einschub-zb"),
            ev("expected", "comma"),
        ];
        report_komma_after(
            ctx,
            ID_K0049,
            tok.start,
            tok.end,
            tok.text,
            KONF_WAHRSCHEINLICH,
            ev_,
        );
        return;
    }
    // a) Apposition: vor dem Komma Begleiter + Nomen + Name, danach Artikel + Nomen und das finite Verb
    if vor.len() < 3 || (lo..hi).filter(|&k| is_point(s, k, &[","])).count() != 1 {
        return;
    }
    let (Some(erst), Some(name)) = (s.wort(vor[0]), s.wort(*vor.last().unwrap_or(&vor[0]))) else {
        return;
    };
    if !erst.first_upper()
        || !erst.has_tag(|t| t.starts_with("PRO:POS") || t.starts_with("ART:"))
        || !name.first_upper()
        || !name.has_tag(|t| t.starts_with("EIG"))
    {
        return;
    }
    let (Some(art), Some(nom), Some(v)) = (s.wort(nach[0]), s.wort(nach[1]), s.wort(nach[2]))
    else {
        return;
    };
    if !matches!(art.lower().as_ref(), "der" | "die" | "das" | "ein" | "eine")
        || !nom.first_upper()
        || !nom.has_tag(|t| t.starts_with("SUB:"))
        || nom.has_tag(|t| t.starts_with("VER:"))
    {
        return;
    }
    if v.declared
        || !clearly_finite(v)
        || v.first_upper()
        || (nach[1] + 1..nach[2]).any(|k| s.toks[k].kind != TokenKind::Space)
        || (nach[0] + 1..nach[1]).any(|k| s.toks[k].kind != TokenKind::Space)
    {
        return;
    }
    if alte_schreibung(ctx.text) {
        return;
    }
    let tok = &s.toks[nach[1]];
    let ev_ = vec![
        ev("anchor", tok.text),
        ev("verb", v.text),
        ev("structure", "apposition"),
        ev("expected", "comma"),
    ];
    report_komma_after(
        ctx,
        ID_K0049,
        tok.start,
        tok.end,
        tok.text,
        KONF_WAHRSCHEINLICH,
        ev_,
    );
}

/// OG-DE-ZEICHEN-0045: Der Bindestrich steht ohne Leerzeichen („West - Ost“ → „West-Ost“): Bindestrich mit Leerzeichen zwischen zwei
/// großgeschriebenen Einzelwörtern (Nomen oder Namen), ohne weiteren Strich im Satz.
fn bindestrich_empty(ctx: &mut Ctx, s: &Sicht) {
    if s.rede_or_mention() {
        return;
    }
    for k in 2..s.toks.len().saturating_sub(2) {
        if !is_point(s, k, &["-"])
            || s.toks[k - 1].kind != TokenKind::Space
            || s.toks[k + 1].kind != TokenKind::Space
        {
            continue;
        }
        let (a, b) = (k - 2, k + 2);
        if !is_word(s, a) || !is_word(s, b) {
            continue;
        }
        let (Some(wa), Some(wb)) = (s.wort(a), s.wort(b)) else {
            continue;
        };
        let nomen = |w: &Wd| {
            w.first_upper()
                && !w.declared
                && w.has_tag(|t| t.starts_with("SUB:") || t.starts_with("EIG"))
        };
        let satzanfang_word = |w: &Wd| {
            matches!(
                w.lower().as_ref(),
                "ich"
                    | "du"
                    | "er"
                    | "sie"
                    | "es"
                    | "wir"
                    | "ihr"
                    | "man"
                    | "das"
                    | "der"
                    | "die"
                    | "dies"
                    | "dann"
                    | "und"
                    | "aber"
                    | "doch"
                    | "so"
                    | "wenn"
                    | "als"
                    | "was"
                    | "wer"
                    | "wie"
                    | "wo"
            )
        };
        if !nomen(wa)
            || !nomen(wb)
            || wa.has_tag(|t| t.starts_with("VER:"))
            || wb.has_tag(|t| t.starts_with("VER:"))
            || satzanfang_word(wa)
            || satzanfang_word(wb)
        {
            continue;
        }
        // Ein Satz mit weiteren Satzzeichen (Doppelpunkt, Komma, Aufzählung) trägt eher einen Gedankenstrich: ZEICHEN-0001 bleibt.
        let ende = s.last().unwrap_or(0);
        if s.toks.iter().enumerate().any(|(j, x)| {
            x.kind == TokenKind::Punct
                && j != k
                && !(j == ende && matches!(x.text, "." | "!" | "?"))
        }) {
            continue;
        }
        if s.toks
            .iter()
            .filter(|x| x.kind == TokenKind::Punct && matches!(x.text, "-" | "–" | "—"))
            .count()
            != 1
        {
            continue;
        }
        let replacement = format!("{}-{}", s.toks[a].text, s.toks[b].text);
        if let Some(r1) = rule_index("OG-DE-ZEICHEN-0001") {
            let h = s.toks[k].start;
            ctx.out.retain(|f| !(f.rule == r1 && f.start == h));
        }
        let Some(rule) = rule_index(ID_0045) else {
            return;
        };
        if ctx.disabled.is_from(rule) {
            return;
        }
        let ev_ = vec![
            ev(
                "anchor",
                &format!("{} - {}", s.toks[a].text, s.toks[b].text),
            ),
            ev("expected", &replacement),
            ev("structure", "bindestrich-leer"),
        ];
        ctx.push(Finding {
            rule,
            start: s.toks[a].start,
            end: s.toks[b].end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: replacement,
                safety: EditSafety::MultiToken,
            }],
            konfidenz: KONF_WAHRSCHEINLICH,
            evidence: ev_,
        });
    }
}

/// OG-DE-KOMMA-0048, zweiter Zweig: eine Stadt unmittelbar vor einem vollständigen Datum im Satz („Stempel Hamburg 3. Mai 2025“): hinter der Stadt steht ein Komma.
fn datum_nach_stadt(ctx: &mut Ctx, s: &Sicht) {
    if s.rede_or_mention() {
        return;
    }
    let n = s.toks.len();
    for k in 0..n.saturating_sub(8) {
        let Some(a) = s.wort(k) else { continue };
        if !is_word(s, k)
            || a.declared
            || !a.first_upper()
            || !a.has_tag(|t| t.starts_with("EIG") && t.ends_with(":STD"))
            || a.has_tag(|t| t.starts_with("SUB:"))
        {
            continue;
        }
        let ok = s.toks[k + 1].kind == TokenKind::Space
            && s.toks[k + 2].kind == TokenKind::Number
            && is_point(s, k + 3, &["."])
            && s.toks[k + 4].kind == TokenKind::Space
            && is_word(s, k + 5)
            && MONATE.contains(&s.toks[k + 5].text.to_lowercase().as_str())
            && s.toks[k + 6].kind == TokenKind::Space
            && s.toks[k + 7].kind == TokenKind::Number
            && s.toks[k + 7].text.chars().count() == 4;
        if !ok
            || s.toks[k + 2]
                .text
                .parse::<u32>()
                .map_or(true, |z| !(1..=31).contains(&z))
        {
            continue;
        }
        let tok = &s.toks[k];
        let ev_ = vec![
            ev("anchor", tok.text),
            ev("expected", "comma"),
            ev("structure", "stadt-datum"),
        ];
        report_komma_after(
            ctx,
            ID_K0048,
            tok.start,
            tok.end,
            tok.text,
            KONF_SICHER,
            ev_,
        );
    }
}
