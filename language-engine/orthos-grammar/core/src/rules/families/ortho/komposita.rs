// W7-GrammatikEngine J-1 (Gruppe B: DE_COMPOUNDS), vorbehaltlich C0. Regel OG-DE-ORTHO-0016 (getrennt geschriebenes Kompositum).
// Herkunft: LT compounds.txt (LGPL-2.1, G30); Daten in komposita_daten.rs (generiert durch tools/w7-gl-j1/erzeuge-komposita.mjs),
// ohne die Städteliste (CC BY-SA 3.0). Auslösung: zwei bis fünf Wörter direkt hintereinander, durch genau ein Leerzeichen getrennt,
// deren kleingeschriebene Folge einem Eintrag der Liste entspricht (Bindestriche im Eintrag sind Wortgrenzen). Befund: Hinweis
// (Befundart hint, Konfidenz 850) über die ganze Folge, Vorschlag die zusammengeschriebene Form. Bedeutungsabhängig: nie error (G24).
// Abweichung von LT: kein Rechtschreib-Oracle (Vorschläge gegen den Speller) in diesem Schritt; die Liste ist kuratiert (J-0 Zirkularität).
use std::collections::HashMap;
use std::sync::OnceLock;

use super::komposita_daten::KOMPOSITA_DATEN;
use crate::contract::{EditSafety, Kind, Replacement, Segmentation, Sentence, Token, TokenKind};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Konfidenz des Hinweises (unter 900).
const KONF_HINWEIS: u16 = 850;

/// Ein Eintrag der Liste: Wörter in Kleinschreibung, Suffix und Anzeigeform (Bindestrich-Schreibung).
struct Eintrag {
    words: Vec<String>,
    suffix: String,
    display: String,
}

/// Hasher für bereits gehashte Schlüssel (u64): reicht den Wert unverändert durch (Laufzeit, J-1).
#[derive(Default)]
struct DurchreichHasher(u64);

impl std::hash::Hasher for DurchreichHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = self.0.rotate_left(8) ^ u64::from(b);
        }
    }
    fn write_u64(&mut self, v: u64) {
        self.0 = v;
    }
}

/// Die Liste mit dem Index nach den ersten zwei Wörtern.
struct Liste {
    entries: Vec<Eintrag>,
    after_two: HashMap<u64, Vec<usize>, std::hash::BuildHasherDefault<DurchreichHasher>>,
    /// Bitmaske über die 16 niedrigen Bits des Hashs der ersten Wörter (Vorfilter, Laufzeit Runde 2; exakt).
    first: Vec<u64>,
}

static LISTE: OnceLock<Liste> = OnceLock::new();

/// Schlüssel der ersten zwei Wörter (kleingeschrieben). Der Index nach zwei Wörtern vermeidet lange Kandidatenlisten
/// häufiger Anfangswörter (Laufzeit, J-1).
fn schluessel2(a: &str, b: &str) -> u64 {
    hash_klein(a).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ hash_klein(b)
}

/// FNV-1a über die Kleinform eines Wortes, ohne Kopie (J-1, Laufzeit). Gleiche Wörter ergeben gleiche Werte.
fn hash_klein(s: &str) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    if s.is_ascii() {
        // Schneller Pfad für reine ASCII-Wörter (Laufzeit, J-1): dieselben Werte wie der allgemeine Pfad.
        for b in s.bytes() {
            h ^= u64::from(b.to_ascii_lowercase());
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
        return h;
    }
    for c in s.chars().flat_map(|c| c.to_lowercase()) {
        h ^= c as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// Vergleich zweier Wörter ohne Kopie: das erste wird kleingeschrieben verglichen, das zweite ist bereits klein.
fn equal_klein(raw: &str, klein: &str) -> bool {
    if raw.is_ascii() && klein.is_ascii() {
        return raw.eq_ignore_ascii_case(klein);
    }
    let mut a = raw.chars().flat_map(|c| c.to_lowercase());
    let mut b = klein.chars();
    loop {
        match (a.next(), b.next()) {
            (None, None) => return true,
            (Some(x), Some(y)) if x == y => {}
            _ => return false,
        }
    }
}

/// Die Liste, beim ersten Zugriff aus den Daten aufgebaut. Einträge mit weniger als zwei oder mehr als fünf Wörtern entfallen.
fn liste() -> &'static Liste {
    LISTE.get_or_init(|| {
        let mut eintraege: Vec<Eintrag> = Vec::new();
        let mut nach_zwei: HashMap<
            u64,
            Vec<usize>,
            std::hash::BuildHasherDefault<DurchreichHasher>,
        > = HashMap::default();
        let mut erste = vec![0u64; 1024];
        for line in KOMPOSITA_DATEN.lines() {
            let Some((suffix, anzeige)) = line.split_once('\t') else {
                continue;
            };
            let woerter: Vec<String> = anzeige
                .split('-')
                .filter(|w| !w.is_empty())
                .map(|w| w.to_lowercase())
                .collect();
            if !(2..=5).contains(&woerter.len()) {
                continue;
            }
            let idx = eintraege.len();
            let bit = (hash_klein(&woerter[0]) & 0xFFFF) as usize;
            erste[bit >> 6] |= 1u64 << (bit & 63);
            nach_zwei
                .entry(schluessel2(&woerter[0], &woerter[1]))
                .or_default()
                .push(idx);
            eintraege.push(Eintrag {
                words: woerter,
                suffix: suffix.to_string(),
                display: anzeige.to_string(),
            });
        }
        Liste {
            entries: eintraege,
            after_two: nach_zwei,
            first: erste,
        }
    })
}

/// Text eines Tokens.
fn tok_text<'t>(text: &'t str, t: &Token) -> &'t str {
    text.get(t.start as usize..t.end as usize).unwrap_or("")
}

/// Zusammenschreibung eines Eintrags: erstes Wort unverändert, die folgenden klein („Call-Center“ → „Callcenter“, „Play-back“ →
/// „Playback“); Abkürzungen in Großbuchstaben und Zahlen bleiben unverändert.
fn together_klein(anzeige: &str) -> String {
    let mut aus = String::with_capacity(anzeige.len());
    for (i, w) in anzeige.split('-').filter(|w| !w.is_empty()).enumerate() {
        let abkuerzung = w.chars().count() > 1
            && w.chars()
                .filter(|c| c.is_alphabetic())
                .all(|c| c.is_uppercase());
        if i == 0 || abkuerzung || !w.chars().next().is_some_and(|c| c.is_alphabetic()) {
            aus.push_str(w);
        } else {
            aus.extend(w.chars().flat_map(|c| c.to_lowercase()));
        }
    }
    aus
}

/// Vorschläge nach der Schreibart des Eintrags (Suffix der Quelle): „*“ nur Bindestrichschreibung („Au-pair-Mädchen“, „T-Shirt“),
/// „+“ und „?“ nur Zusammenschreibung mit kleingeschriebenem Folgewort („Bachelorstudiengang“), „“ und „$“ Zusammen- und
/// Bindestrichschreibung. Paket 17R: vorher wurde jeder Eintrag ohne Bindestriche mit Großbuchstaben zusammengesetzt
/// („AupairMädchen“, „CallCenter“), was in keiner Schreibart richtig ist.
fn suggestions(e: &Eintrag) -> Vec<String> {
    let together = together_klein(&e.display);
    match e.suffix.as_str() {
        "*" => vec![e.display.clone()],
        "+" | "?" => vec![together],
        "-" => vec![e.display.clone(), together],
        _ => {
            if together == e.display {
                vec![together]
            } else {
                vec![together, e.display.clone()]
            }
        }
    }
}

/// Prüft einen Satz auf getrennt geschriebene Komposita aus der Liste (OG-DE-ORTHO-0016).
pub fn check(ctx: &mut Ctx, seg: &Segmentation, satz: &Sentence) {
    let Some(regel) = rule_index("OG-DE-ORTHO-0016") else {
        return;
    };
    // Abgeschaltete Regel (Profil STANDARD: nur STRICT und CUSTOM) rechnet nichts.
    if ctx.disabled.is_from(regel) {
        return;
    }
    let l = liste();
    let text = ctx.text;
    let von = satz.tok_start as usize;
    let to = (satz.tok_end as usize).min(seg.tokens.len());
    let mut k = von;
    while k < to {
        let Some(t) = seg.tokens.get(k) else { break };
        if t.kind != TokenKind::Word {
            k += 1;
            continue;
        }
        // Zweiwort-Schlüssel: Wort, ein Leerzeichen, Wort (jeder Eintrag hat mindestens zwei Wörter).
        let (Some(sp), Some(w2)) = (seg.tokens.get(k + 1), seg.tokens.get(k + 2)) else {
            k += 1;
            continue;
        };
        if sp.kind != TokenKind::Space || tok_text(text, sp) != " " || w2.kind != TokenKind::Word {
            k += 1;
            continue;
        }
        let roh = tok_text(text, t);
        // Vorfilter (exakt): ein Eintrag passt nur, wenn sein erstes Wort denselben Kleinschreibungs-Hash hat (Laufzeit, Runde 2).
        let bit = (hash_klein(roh) & 0xFFFF) as usize;
        if l.first[bit >> 6] & (1u64 << (bit & 63)) == 0 {
            k += 1;
            continue;
        }
        let Some(candidates) = l.after_two.get(&schluessel2(roh, tok_text(text, w2))) else {
            k += 1;
            continue;
        };
        // Längste Übereinstimmung: Wort, ein Leerzeichen, Wort ... (kein anderer Leerraum, kein Satzzeichen dazwischen).
        let mut bestes: Option<(usize, usize)> = None;
        for &ei in candidates {
            let e = &l.entries[ei];
            // Gleicher Hash, aber anderes Wort: verworfen (Hash-Kollision).
            if !equal_klein(roh, &e.words[0]) {
                continue;
            }
            let mut pos = k;
            let mut fits = true;
            for word in e.words.iter().skip(1) {
                let (Some(sp), Some(wd)) = (seg.tokens.get(pos + 1), seg.tokens.get(pos + 2))
                else {
                    fits = false;
                    break;
                };
                if sp.kind != TokenKind::Space
                    || tok_text(text, sp) != " "
                    || wd.kind != TokenKind::Word
                    || !equal_klein(tok_text(text, wd), word)
                {
                    fits = false;
                    break;
                }
                pos += 2;
            }
            if fits && bestes.is_none_or(|(_, p)| pos > p) {
                bestes = Some((ei, pos));
            }
        }
        let Some((ei, ende)) = bestes else {
            k += 1;
            continue;
        };
        let e = &l.entries[ei];
        let start = t.start;
        let end = seg.tokens[ende].end;
        let anker = text
            .get(start as usize..end as usize)
            .unwrap_or("")
            .to_string();
        let mut b = Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: suggestions(e)
                .into_iter()
                .map(|value| Replacement {
                    value,
                    safety: EditSafety::SuggestOnly,
                })
                .collect(),
            konfidenz: KONF_HINWEIS,
            evidence: vec![
                ev("anchor", &anker),
                ev("structure", "kompositum-liste"),
                ev("expected", &e.display),
                ev("suffix", &e.suffix),
            ],
        };
        b.evidence.truncate(crate::rules::MAX_EVIDENCE);
        ctx.push_with_kind(b, Kind::Hint);
        k = ende + 1;
    }
}
