// W7-GrammatikEngine: Regel OG-DE-ZEICHEN-0002 (fehlendes Fragezeichen), vorbehaltlich C0.
// Norm: Q-N01 RW2024 § 69 E1 (Fragen in Satzform enden mit dem Fragezeichen statt des Punktes; Z. 12358–12478), E4 und E6
// (nicht hier). Nachbesserung M4-D12b nach der Abnahme: Ausgelöst nur bei zwei eindeutigen Formen am großgeschriebenen
// Satzanfang ohne Komma, deren Subjekt „du“ oder „ihr“ ist und deren Verb in der 2. Person Präsens Indikativ steht:
// (a) Entscheidungsfrage: finites Verb am Satzanfang, unmittelbar danach das Subjekt;
// (b) W-Frage: Fragewort, unmittelbar danach das Verb, danach das Subjekt.
// Der frühere Zweig Ob-Satz entfällt. Ausrufe-Idiome in Frageform sind über eine geschlossene Liste ausgenommen
// (HEURISTISCH, ohne Normbeleg, nur unterdrückend). M4-D12c: Diskursmarker aus Verb und du oder ihr (zwei Wörter) und
// die Partikeln schon oder bloß nach dem Verb bleiben ohne Befund. Modale Verben, Rede, Erwähnungen, Klammern, Striche, Doppelpunkte,
// Auslassungspunkte und Begleitsätze nach einer Anführung bleiben ohne Befund. Komplexität O(T + W · K) je Satz.
use super::sicht::{Sicht, AUSSCHLUSS, STRICH};
use crate::contract::{EditSafety, Kind, Replacement, TokenKind};
use crate::rules::lists::INTERROGATIVES;
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Ausrufe-Idiome in Frageform. HEURISTISCH, ohne Normbeleg (GL-P2): Solche Sätze werden nicht als Fehler, sondern als Hinweis
/// gemeldet, weil Frage- oder Ausrufezeichen je nach Bedeutung gemeint sein können. Geschlossene Liste. Verglichen wird der
/// ganze Satz ohne Satzzeichen, kleingeschrieben. Die Liste enthält die Fälle der Abnahme (M4-D12b).
const AUSRUFE_IDIOME: &[&str] = &[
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
    "ob es regnen würde",
    "ob sie ihn je wiedersehen würde",
    "bist du wahnsinnig",
    "bist du irre",
    "bist du noch zu retten",
];

/// Erkannte Frage (GL-P2: hinweis = Ausrufe-Idiom, sonst sichere Frage). `pronomen` ist nur bei der Entscheidungsfrage belegt.
pub struct Frage {
    pub hinweis: bool,
    pub anker: String,
    pub verb: String,
    pub pronomen: String,
}

/// Konfidenz (Tausendstel): Certain (900), GL-P2: § 69 E1 (Frage in Satzform endet mit Fragezeichen); eindeutige Formen mit du/ihr.
const KONF_0002: u16 = 900;
/// Hinweis (GL-P2, Ausrufe-Idiom): Befundart Hinweis, Konfidenz unter 900, nie als Fehler.
const KONF_HINWEIS_0002: u16 = 850;

/// Der ganze Satz ohne Satzzeichen, kleingeschrieben, Wörter durch ein Leerzeichen getrennt.
fn satz_wortfolge(s: &Sicht) -> String {
    s.toks
        .iter()
        .filter(|t| matches!(t.kind, TokenKind::Word | TokenKind::Number))
        .map(|t| t.text.to_lowercase())
        .collect::<Vec<String>>()
        .join(" ")
}

/// Subjekt „du“ (2. Person Singular) oder „ihr“ (2. Person Plural): liefert den Numerus, mit dem das Verb übereinstimmen muss.
fn subjekt_numerus(text: &str) -> Option<&'static str> {
    match text.to_lowercase().as_str() {
        "du" => Some("SIN"),
        "ihr" => Some("PLU"),
        _ => None,
    }
}

/// Lesart des Verbs in der 2. Person Präsens Indikativ mit dem genannten Numerus.
fn verb_fits(w: &Wd, numerus: &str) -> bool {
    w.an.iter().any(|x| {
        tags::finite(&x.tag)
            .is_some_and(|f| f.person == b'2' && f.tense == "PRÄ" && f.number == numerus)
    })
}

/// Erkennt eine direkte Frage in Satzform. None, wenn keine der beiden eindeutigen Formen vorliegt. `nach_zitat`: der Satz
/// folgt direkt auf ein schließendes Anführungszeichen; dann ist er ein Begleitsatz der Rede („…?“ fragte ich.), keine Frage.
pub fn erkenne(s: &Sicht, after_quotation: bool) -> Option<Frage> {
    if after_quotation
        || s.rede_or_mention()
        || s.has_zeichen(AUSSCHLUSS)
        || s.has_zeichen(STRICH)
        || s.has_zeichen(&["-", "\u{2011}", "\u{2010}"])
    {
        return None;
    }
    let idiom = AUSRUFE_IDIOME.contains(&satz_wortfolge(s).as_str());
    let ende = s.last()?;
    // Satzschluss: Punkt ohne vorangehenden Punkt (kein Auslassungspunkt), oder Absatzende ohne Zeichen nach einem Wort.
    let closing_ok = match s.satz.terminal {
        0 => s.toks[ende].kind == TokenKind::Word,
        t if t == u32::from('.') => {
            s.toks[ende].kind == TokenKind::Punct
                && s.toks[ende].text == "."
                && s.before(ende)
                    .is_some_and(|j| s.toks[j].kind == TokenKind::Word)
        }
        _ => false,
    };
    if !closing_ok
        || s.toks
            .iter()
            .any(|t| t.kind == TokenKind::Punct && t.text == ",")
    {
        return None;
    }
    let worte = s.worte();
    // Diskursmarker: nur Verb und Subjekt du oder ihr, ohne weiteres Wort („Siehst du.“, „Weißt du.“): kein Befund (M4-D12c).
    if worte.len() <= 2 {
        return None;
    }
    // Rhetorische Partikel „schon“ oder „bloß“ nach dem Verb, also nach dem Subjekt du oder ihr: kein Befund (M4-D12c).
    if worte
        .iter()
        .skip(1)
        .any(|&k| matches!(s.toks[k].text.to_lowercase().as_str(), "schon" | "bloß"))
    {
        return None;
    }
    let w0 = *worte.first()?;
    let w1 = *worte.get(1)?;
    if s.erstes() != Some(w0) || s.afterwards(w0) != Some(w1) {
        return None;
    }
    let a = s.wort(w0)?;
    // Nur ein großgeschriebener Satzanfang kann eine Frage beginnen (kleingeschriebene Anschlüsse sind Fortsetzungen).
    if !a.first_upper() {
        return None;
    }
    let b = s.wort(w1)?;
    if b.declared {
        return None;
    }
    // (a) Entscheidungsfrage: finites Verb am Satzanfang, unmittelbar danach das Subjekt „du“ oder „ihr“.
    // Eine finite Lesart genügt: ein Substantiv gleicher Schreibung (etwa „Hast“) steht nicht vor einem Personalpronomen.
    if a.any_finite()
        && !a.has_tag(|t| t.starts_with("VER:MOD"))
        && b.has_tag(|t| tags::any_prefix(t, &["PRO:PER"]))
    {
        if let Some(numerus) = subjekt_numerus(b.text) {
            if verb_fits(a, numerus) {
                return Some(Frage {
                    hinweis: idiom,
                    anker: a.text.to_string(),
                    verb: a.text.to_string(),
                    pronomen: b.text.to_string(),
                });
            }
        }
    }
    // (b) W-Frage: Fragewort am Satzanfang, unmittelbar danach das Verb in der 2. Person, danach das Subjekt „du“ oder „ihr“.
    if INTERROGATIVES.contains(&a.lower().as_ref()) && !b.has_tag(|t| t.starts_with("VER:MOD")) {
        let w2 = s.afterwards(w1)?;
        let c = s.wort(w2)?;
        if !c.declared && c.has_tag(|t| tags::any_prefix(t, &["PRO:PER"])) {
            if let Some(numerus) = subjekt_numerus(c.text) {
                if verb_fits(b, numerus) {
                    return Some(Frage {
                        hinweis: idiom,
                        anker: a.text.to_string(),
                        verb: b.text.to_string(),
                        pronomen: String::new(),
                    });
                }
            }
        }
    }
    None
}

/// Meldet die erkannte Frage: fehlender Schlusspunkt wird ergänzt (Absatzende), ein Punkt wird zum Fragezeichen.
pub fn report(ctx: &mut Ctx, s: &Sicht, f: &Frage) {
    let Some(regel) = rule_index("OG-DE-ZEICHEN-0002") else {
        return;
    };
    let Some(ende) = s.last() else { return };
    let (start, end, insertion, repl) = if s.satz.terminal == 0 {
        let pos = s.toks[ende].end;
        (
            pos,
            pos,
            pos,
            Replacement {
                value: "?".to_string(),
                safety: EditSafety::MinimalInsert,
            },
        )
    } else {
        let t = &s.toks[ende];
        (
            t.start,
            t.end,
            NO_INSERTION,
            Replacement {
                value: "?".to_string(),
                safety: EditSafety::SingleToken,
            },
        )
    };
    let mut evidence = vec![
        ev("anchor", &f.anker),
        ev("structure", "frage"),
        ev("expected", "?"),
        ev("verb", &f.verb),
    ];
    if !f.pronomen.is_empty() {
        evidence.push(ev("pronoun", &f.pronomen));
    }
    if f.hinweis {
        evidence.push(ev("bedeutung", "offen"));
        ctx.push_with_kind(
            Finding {
                rule: regel,
                start,
                end,
                insertion,
                related: Vec::new(),
                repl: vec![repl],
                konfidenz: KONF_HINWEIS_0002,
                evidence,
            },
            Kind::Hint,
        );
    } else {
        ctx.push(Finding {
            rule: regel,
            start,
            end,
            insertion,
            related: Vec::new(),
            repl: vec![repl],
            konfidenz: KONF_0002,
            evidence,
        });
    }
}
