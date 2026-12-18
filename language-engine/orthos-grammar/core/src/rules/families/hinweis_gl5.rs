// W7-GrammatikEngine: Hinweisfamilie GL-5 Runde 2 (Glossar A-H), vorbehaltlich C0. Befundart Hint (Kind::Hint), nie Fehler,
// ohne Ersetzung, Sicherheitsklasse 800 (likely). Epochensperre wie HINWEIS-0001 und -0002 (nur EPOCHE_MODERN).
// OG-DE-HINWEIS-0003 Selektionsbeschränkung (16.23): kognitives Verb (Lexik semantik.rs) mit unbelebtem Subjekt (Natur, Gegenstand).
// OG-DE-HINWEIS-0004 Minimalpaar (02.05): gerichtete Paare mit Kontextsignal (leert/lehrt, Gabe/Gabel, Taube/Traube, Bahn/Bann).
// OG-DE-HINWEIS-0005 Homophon, Hinweisteil (16.07): gleich klingende Wörter mit Kontextsignal (Miene/Mine, Lid/Lied, Stil/Stiel,
//   Wal/Wahl). seit/seid bleibt beim KONTEXT-Fehlerteil und ist hier nicht enthalten.
// OG-DE-HINWEIS-0006 Paronym (16.09): ähnliche Wörter mit Kollokation (ausschlagend/ausschlaggebend, effektiv/effizient,
//   Vorwand erheben statt Vorwurf erheben). Scheinbar/anscheinend bleibt ohne verlässliches Signal (siehe BERICHT).
// OG-DE-HINWEIS-0007 gleichrangige Adjektive ohne Komma (14.19): zwei attributive Adjektive ohne Komma, beide Farbe oder beide
//   nicht Farbe (Größe, Bewertung); RW 2024 § 70 E2 (Reihung nach § 71). Mit Artikel davor und Substantiv danach.
// OG-DE-HINWEIS-0008 ungleichrangige Adjektive mit Komma (14.20): Größenadjektiv, Komma, Farbadjektiv vor dem Substantiv.
// OG-DE-HINWEIS-0009 Anakoluth (11.41): Satz mit wer/was-Vordersatz, Komma, dann Artikel, Substantiv, Finitum und Pronomen
//   (Wer das Projekt leitet, die Aufgabe übernimmt er gern). Nur dieses eindeutige Muster; alles andere bleibt ohne Befund.
// Komplexität je Satz O(w * k) mit w Wörtern und k konstanten Listen. Jede Regel prüft die Maske, bevor sie arbeitet.
use super::super::sicht::{PartView, ViewCell};
use super::super::words::{Wd, TB_ARTC, TB_FIN, TB_POS, TB_SUB};
use super::super::Ctx;
use super::gl5index::{pair_bits, pair_candidate_raw, with_klein, PAAR_HOM, PAAR_MIN, PAAR_PAR};
use super::hinweis_phraseme::in_phraseme;
use super::semantik::{
    adjektiv_class, attributiv, finite_verbklasse, subjekt_before, substantiv_belebt, Adjklasse,
    Belebt, Verbklasse,
};
use super::semantik::{equal_klein, klein, nominativ_np, only_verb};
use super::stil::{benachbart, excerpt};
use crate::contract::{Boundary, Kind, Segmentation, Sentence};
use crate::rules::{
    ev, Finding, EPOCHE_MODERN, NO_INSERTION, R_HINWEIS_0003, R_HINWEIS_0004, R_HINWEIS_0005,
    R_HINWEIS_0006, R_HINWEIS_0007, R_HINWEIS_0008, R_HINWEIS_0009,
};

/// Konfidenz der Hinweise der Runde 2 (Tausendstel): Entscheidung bleibt beim Schreibenden.
pub const KONF_HINWEIS_R2: u16 = 800;

/// Gerichteter Verwechslungseintrag: das Wort `falsch` wird gemeldet, wenn im Satz ein Signal des richtigen Wortes
/// (`signal_richtig`) vorkommt und kein Signal des falschen Wortes (`signal_falsch`). Alle Wörter kleingeschrieben.
pub(super) struct Pair {
    pub(super) wrong: &'static str,
    pub(super) correct: &'static str,
    pub(super) signal_correct: &'static [&'static str],
    pub(super) signal_wrong: &'static [&'static str],
}

// --- Minimalpaar (02.05) ---
const LEHR_SIGNAL: &[&str] = &[
    "lehrer",
    "lehrerin",
    "lehrern",
    "lehrkraft",
    "schüler",
    "schülern",
    "lernen",
    "unterricht",
    "klasse",
];
const LEER_SIGNAL: &[&str] = &[
    "papierkorb",
    "müll",
    "tasche",
    "flasche",
    "glas",
    "raum",
    "zimmer",
    "kasten",
    "schrank",
    "tank",
    "becher",
    "teller",
    "kiste",
    "schale",
];
const GABEL_SIGNAL: &[&str] = &[
    "löffel", "messer", "teller", "essen", "gegessen", "tisch", "kuchen", "besteck", "zinken",
];
const GABE_SIGNAL: &[&str] = &[
    "geschenk",
    "geschenke",
    "schenken",
    "schenkte",
    "geschenkt",
    "talent",
    "begabung",
    "begabt",
    "stiftung",
    "spende",
    "spenden",
];
const TRAUBE_SIGNAL: &[&str] = &[
    "wein", "weinlese", "reben", "beeren", "saft", "weinberg", "kelter", "rosine", "rosinen",
];
const TAUBE_SIGNAL: &[&str] = &[
    "vogel",
    "vögel",
    "flügel",
    "gurren",
    "gefieder",
    "federn",
    "flattert",
    "flatterte",
    "fliegt",
    "flog",
];
const BANN_SIGNAL: &[&str] = &[
    "zauber",
    "fluch",
    "bannen",
    "gebannt",
    "gebannten",
    "magie",
    "magisch",
    "hexe",
    "zauberer",
    "unheil",
    "bannt",
    "bannte",
];
const BAHN_SIGNAL: &[&str] = &[
    "zug", "gleis", "gleise", "bahnhof", "fahrt", "fahrplan", "schiene", "schienen", "reise",
    "tram", "bahnen",
];

pub(super) const MINIMALPAARE: &[Pair] = &[
    Pair {
        wrong: "leert",
        correct: "lehrt",
        signal_correct: LEHR_SIGNAL,
        signal_wrong: LEER_SIGNAL,
    },
    Pair {
        wrong: "lehrt",
        correct: "leert",
        signal_correct: LEER_SIGNAL,
        signal_wrong: LEHR_SIGNAL,
    },
    Pair {
        wrong: "gabe",
        correct: "gabel",
        signal_correct: GABEL_SIGNAL,
        signal_wrong: GABE_SIGNAL,
    },
    Pair {
        wrong: "gabel",
        correct: "gabe",
        signal_correct: GABE_SIGNAL,
        signal_wrong: GABEL_SIGNAL,
    },
    Pair {
        wrong: "taube",
        correct: "traube",
        signal_correct: TRAUBE_SIGNAL,
        signal_wrong: TAUBE_SIGNAL,
    },
    Pair {
        wrong: "traube",
        correct: "taube",
        signal_correct: TAUBE_SIGNAL,
        signal_wrong: TRAUBE_SIGNAL,
    },
    Pair {
        wrong: "bahn",
        correct: "bann",
        signal_correct: BANN_SIGNAL,
        signal_wrong: BAHN_SIGNAL,
    },
    Pair {
        wrong: "bann",
        correct: "bahn",
        signal_correct: BAHN_SIGNAL,
        signal_wrong: BANN_SIGNAL,
    },
];

// --- Homophon, Hinweisteil (16.07) ---
const MINE_SIGNAL: &[&str] = &[
    "sprengstoff",
    "sprengung",
    "erz",
    "bergwerk",
    "bergbau",
    "kohle",
    "schacht",
    "landmine",
    "minen",
    "grube",
    "sprengen",
    "minenfeld",
];
const MIENE_SIGNAL: &[&str] = &[
    "gesicht",
    "blick",
    "lächeln",
    "lächelte",
    "lächelt",
    "ernst",
    "freundlich",
    "verzog",
    "verzogen",
    "augen",
    "stirn",
    "angespannt",
];
const AUGEN_SIGNAL: &[&str] = &[
    "auge",
    "augen",
    "wimpern",
    "wimper",
    "blinzelte",
    "blinzeln",
    "blinzelt",
    "augenlid",
];
const LIED_SIGNAL: &[&str] = &[
    "singen",
    "sang",
    "sangen",
    "gesang",
    "melodie",
    "refrain",
    "strophe",
    "strophen",
    "sänger",
    "sängerin",
    "chor",
    "gesungen",
    "komponist",
];
const PFLANZE_SIGNAL: &[&str] = &[
    "blume", "blumen", "rose", "rosen", "glas", "pilz", "pilze", "löffel", "besen", "blüte",
    "blüten", "kelch", "blatt", "blätter", "griff", "pfanne", "apfel", "kirsche", "stängel",
    "tulpe", "tulpen", "pflanze", "pflanzen",
];
const STIL_SIGNAL: &[&str] = &[
    "schreibstil",
    "erzählstil",
    "sprachstil",
    "epoche",
    "autor",
    "autors",
    "roman",
    "romane",
    "literatur",
    "schriftsteller",
    "dichter",
    "schreibweise",
    "ausdrucksweise",
    "kunst",
    "maler",
    "musik",
    "architektur",
];
const WAHL_SIGNAL: &[&str] = &[
    "stimme",
    "stimmen",
    "kandidat",
    "kandidatin",
    "kandidaten",
    "partei",
    "parteien",
    "wahlkampf",
    "wahlen",
    "abstimmung",
    "urne",
    "urnen",
    "gewählt",
    "wählen",
    "wählte",
    "wählt",
    "wähler",
    "wählerin",
    "wahlberechtigt",
];
const WAL_SIGNAL: &[&str] = &[
    "meer",
    "meeres",
    "ozean",
    "fontäne",
    "walfang",
    "walfänger",
    "tiefsee",
    "schwanz",
    "flosse",
    "flossen",
    "delfin",
    "delfine",
    "harpune",
    "harpunen",
];

pub(super) const HOMOPHONE: &[Pair] = &[
    Pair {
        wrong: "miene",
        correct: "mine",
        signal_correct: MINE_SIGNAL,
        signal_wrong: MIENE_SIGNAL,
    },
    Pair {
        wrong: "mine",
        correct: "miene",
        signal_correct: MIENE_SIGNAL,
        signal_wrong: MINE_SIGNAL,
    },
    Pair {
        wrong: "lied",
        correct: "lid",
        signal_correct: AUGEN_SIGNAL,
        signal_wrong: LIED_SIGNAL,
    },
    Pair {
        wrong: "lid",
        correct: "lied",
        signal_correct: LIED_SIGNAL,
        signal_wrong: AUGEN_SIGNAL,
    },
    Pair {
        wrong: "stil",
        correct: "stiel",
        signal_correct: PFLANZE_SIGNAL,
        signal_wrong: STIL_SIGNAL,
    },
    Pair {
        wrong: "stiel",
        correct: "stil",
        signal_correct: STIL_SIGNAL,
        signal_wrong: PFLANZE_SIGNAL,
    },
    Pair {
        wrong: "wal",
        correct: "wahl",
        signal_correct: WAHL_SIGNAL,
        signal_wrong: WAL_SIGNAL,
    },
    Pair {
        wrong: "wahl",
        correct: "wal",
        signal_correct: WAL_SIGNAL,
        signal_wrong: WAHL_SIGNAL,
    },
];

// --- Paronym (16.09) ---
const AUSSCHLAG_SIGNAL: &[&str] = &[
    "ergebnis",
    "ergebnisse",
    "faktor",
    "faktoren",
    "grund",
    "gründe",
    "argument",
    "rolle",
    "einfluss",
    "entscheidung",
    "moment",
    "punkt",
    "stimme",
    "stimmen",
    "bedeutung",
    "gewicht",
    "kriterium",
    "kriterien",
];
const EFFIZIENZ_SIGNAL: &[&str] = &[
    "verfahren",
    "methode",
    "methoden",
    "arbeitsweise",
    "ressourcen",
    "mitteleinsatz",
    "energie",
    "zeitaufwand",
    "produktion",
    "einsatz",
    "verwaltung",
    "nutzung",
];
const WIRKUNG_SIGNAL: &[&str] = &[
    "wirkung",
    "wirkungen",
    "wirkstoff",
    "wirkstoffe",
    "medikament",
    "medikamente",
    "behandlung",
    "therapie",
    "schutz",
];
const VORWURF_KOLLOKATION: &[&str] = &[
    "erheben",
    "erhob",
    "erhoben",
    "erhebt",
    "äußern",
    "äußerte",
    "gegen",
];

pub(super) const PARONYME: &[Pair] = &[
    Pair {
        wrong: "ausschlagend",
        correct: "ausschlaggebend",
        signal_correct: AUSSCHLAG_SIGNAL,
        signal_wrong: &[],
    },
    Pair {
        wrong: "effektiv",
        correct: "effizient",
        signal_correct: EFFIZIENZ_SIGNAL,
        signal_wrong: WIRKUNG_SIGNAL,
    },
    Pair {
        wrong: "effizient",
        correct: "effektiv",
        signal_correct: WIRKUNG_SIGNAL,
        signal_wrong: EFFIZIENZ_SIGNAL,
    },
    Pair {
        wrong: "vorwand",
        correct: "vorwurf",
        signal_correct: VORWURF_KOLLOKATION,
        signal_wrong: &["unter"],
    },
];

// --- Anakoluth (11.41) ---
const PRONOMEN_ANAKOLUTH: &[&str] = &["er", "sie", "es", "ich", "wir"];

/// Verstärkende Adjektive: „klein winzig“ und „groß riesig“ sind keine Reihung (Bedeutungsverstärkung), kein Komma.
const VERSTAERKUNG: &[&str] = &["winzig", "riesig"];

/// Hinweis mit Befundart Hint. Ohne Ersetzung.
fn hinweis(ctx: &mut Ctx, regel: u16, start: u32, end: u32, evidence: Vec<(String, String)>) {
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: Vec::new(),
            konfidenz: KONF_HINWEIS_R2,
            evidence,
        },
        Kind::Hint,
    );
}

/// Regel aktiv? Die Maske wird vor jeder Arbeit der Regel geprüft (abgeschaltete Regeln rechnen nichts).
fn an(ctx: &Ctx, regel: u16) -> bool {
    !ctx.disabled.is_from(regel)
}

/// Prüft einen Satz auf die Hinweise der Runde 2 (Befundart Hint). Nie ein Fehler. `kl`: Wortklassen des Satzes.
pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    _satz: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    // Maske vor der Arbeit: sind alle Regeln dieser Gruppe abgeschaltet, unterbleibt jede Prüfung (auch die Sichtbildung).
    if ctx.epoch != EPOCHE_MODERN
        || ctx
            .disabled
            .range_from(R_HINWEIS_0003 as usize, R_HINWEIS_0009 as usize + 1)
    {
        return;
    }
    let Some(sicht) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    let text = ctx.text;
    let ws = &sicht.worte;
    if ws.len() < 2 {
        return;
    }
    if an(ctx, R_HINWEIS_0003) {
        messe_unter!(
            crate::rules::profil::HW_SELEKTION,
            selektion(ctx, ws, &sicht.parts, text)
        );
    }
    // Runde 3: die Verwechslungsbits je Wort werden einmal je Satz gebildet (ein Nachschlagen je Wort), nur wenn eine Paarregel aktiv ist.
    if an(ctx, R_HINWEIS_0004) || an(ctx, R_HINWEIS_0005) || an(ctx, R_HINWEIS_0006) {
        let pair: Vec<u8> = messe_unter!(
            crate::rules::profil::HW_PAARE,
            ws.iter().map(|w| word_pair_bits(w.text)).collect()
        );
        if an(ctx, R_HINWEIS_0004) {
            messe_unter!(
                crate::rules::profil::HW_PAARE,
                pairs(
                    ctx,
                    R_HINWEIS_0004,
                    MINIMALPAARE,
                    ws,
                    &pair,
                    PAAR_MIN,
                    text,
                    "minimalpaar",
                    false
                )
            );
        }
        if an(ctx, R_HINWEIS_0005) {
            messe_unter!(
                crate::rules::profil::HW_PAARE,
                pairs(
                    ctx,
                    R_HINWEIS_0005,
                    HOMOPHONE,
                    ws,
                    &pair,
                    PAAR_HOM,
                    text,
                    "homophon",
                    false
                )
            );
        }
        if an(ctx, R_HINWEIS_0006) {
            messe_unter!(
                crate::rules::profil::HW_PAARE,
                pairs(
                    ctx,
                    R_HINWEIS_0006,
                    PARONYME,
                    ws,
                    &pair,
                    PAAR_PAR,
                    text,
                    "paronym",
                    true
                )
            );
        }
    }
    if an(ctx, R_HINWEIS_0007) {
        messe_unter!(
            crate::rules::profil::HW_ADJEKTIV,
            gleichrangig(ctx, ws, text)
        );
    }
    if an(ctx, R_HINWEIS_0008) {
        messe_unter!(
            crate::rules::profil::HW_ADJEKTIV,
            ungleichrangig(ctx, ws, text)
        );
    }
    if an(ctx, R_HINWEIS_0009) {
        messe_unter!(
            crate::rules::profil::HW_ANAKOLUTH,
            anakoluth(ctx, ws, &sicht.parts, text)
        );
    }
}

/// OG-DE-HINWEIS-0003: kognitives Verb (finit) mit unbelebtem Subjekt (Natur oder Gegenstand) im selben Teilsatz.
fn selektion(ctx: &mut Ctx, ws: &[Wd], parts: &[PartView], text: &str) {
    for t in parts {
        if t.rede {
            continue;
        }
        for v in t.start..t.end.min(ws.len()) {
            if !only_verb(&ws[v]) || finite_verbklasse(&ws[v]) != Some(Verbklasse::Kognitiv) {
                continue;
            }
            let Some(si) = subjekt_before(ws, v, t.start) else {
                continue;
            };
            // Nur eine Nominativphrase zählt: Genitiv-, Akkusativ- und Präpositionalphrasen sind Attribut oder Objekt.
            if !nominativ_np(ws, si, t.start) {
                continue;
            }
            let klasse = match substantiv_belebt(&ws[si]) {
                Some(Belebt::Natur) => "natur",
                Some(Belebt::Gegenstand) => "gegenstand",
                _ => continue,
            };
            let (s, e) = (ws[si].start, ws[v].end);
            hinweis(
                ctx,
                R_HINWEIS_0003,
                s,
                e,
                vec![
                    ev("anchor", excerpt(text, s, e)),
                    ev("subject", ws[si].text),
                    ev("verb", ws[v].text),
                    ev("class", klasse),
                    ev("structure", "selektion-kognitiv"),
                ],
            );
        }
    }
}

/// Flexionsendung eines Adjektivs oder Partizips (ohne Beachtung der Groß- und Kleinschreibung): leer, e, en, em, er, es.
/// Nomen werden exakt verglichen (kein flexiv).
fn flexion_passt(word: &str, stem: &str) -> bool {
    let n = stem.len();
    if word.len() < n || !word.is_char_boundary(n) || !equal_klein(&word[..n], stem) {
        return false;
    }
    let rest = &word[n..];
    rest.is_empty()
        || ["e", "en", "em", "er", "es"]
            .iter()
            .any(|s| rest.eq_ignore_ascii_case(s))
}

/// Gerichtete Verwechslungspaare (Minimalpaar, Homophon, Paronym): das falsche Wort mit Signal des richtigen Wortes.
/// `flektiert`: das Stammwort darf eine Flexionsendung tragen (nur Paronyme mit Adjektiven und Partizipien).
/// Laufzeit (Runde 3): `paar[i]` sind die Verwechslungsbits des Wortes i (gl5index::paar_bits); ein Wort ohne das Bit `bit`
/// wird übersprungen, ohne die Tabelle zu durchlaufen. Die Prüfung je Eintrag bleibt unverändert.
#[expect(
    clippy::too_many_arguments,
    reason = "the arguments are the data of one rule check; a parameter struct comes with the module split, not with the lint cleanup"
)]
fn pairs(
    ctx: &mut Ctx,
    regel: u16,
    table: &[Pair],
    ws: &[Wd],
    paar: &[u8],
    bit: u8,
    text: &str,
    struktur: &str,
    inflected: bool,
) {
    for (w, &bits) in ws.iter().zip(paar.iter()) {
        if bits & bit == 0 {
            continue;
        }
        let kleinform = klein(w.text);
        let wort: &str = kleinform.as_ref();
        for p in table.iter().filter(|p| {
            if inflected {
                flexion_passt(wort, p.wrong)
            } else {
                wort == p.wrong
            }
        }) {
            if !contains_word(ws, p.signal_correct) || contains_word(ws, p.signal_wrong) {
                continue;
            }
            let (s, e) = (w.start, w.end);
            hinweis(
                ctx,
                regel,
                s,
                e,
                vec![
                    ev("anchor", excerpt(text, s, e)),
                    ev("expected", p.correct),
                    ev("structure", struktur),
                ],
            );
        }
    }
}

/// Verwechslungsbits eines Wortes für vorausgehende Prüfung von `paare`: Kleinform mit 3 bis 16 Bytes, sonst 0.
fn word_pair_bits(text: &str) -> u8 {
    if !pair_candidate_raw(text) {
        return 0;
    }
    with_klein(text, |wort| {
        if (3..=16).contains(&wort.len()) {
            pair_bits(wort, true)
        } else {
            0
        }
    })
    .unwrap_or(0)
}

/// Enthält der Satz ein Wort aus der Liste (ohne Beachtung der Groß- und Kleinschreibung)? Nur nach einem Treffer aufgerufen.
fn contains_word(ws: &[Wd], liste: &[&str]) -> bool {
    ws.iter().any(|w| {
        let kleinform = klein(w.text);
        liste.contains(&kleinform.as_ref())
    })
}

/// Hat das Wort vor dem Adjektiv einen Artikel oder Possessivbegleiter (NP-Anfang)?
fn begleiter_before(w: &Wd) -> bool {
    w.tb() & (TB_ARTC | TB_POS) != 0
}

/// Hat das Wort eine Analyse mit dem genannten Lemma (kleingeschrieben)? Verstärkung wird über das Lemma erkannt (winzige → winzig).
pub(super) fn lemma_is(w: &Wd, lemma: &str) -> bool {
    w.an.iter().any(|a| equal_klein(&a.lemma, lemma))
}

/// Ist das Wort ein Substantiv (Analyse SUB)?
fn substantiv(w: &Wd) -> bool {
    w.tb() & TB_SUB != 0
}

/// OG-DE-HINWEIS-0007: zwei attributive Adjektive ohne Komma, direkt nebeneinander, vor dem Substantiv; beide Farbadjektive
/// oder beide nicht Farbe (Größe, Bewertung). Gleichrangige Adjektive verlangen das Komma (RW 2024 § 70 E2).
fn gleichrangig(ctx: &mut Ctx, ws: &[Wd], text: &str) {
    let n = ws.len();
    for i in 1..n.saturating_sub(2) {
        let (a, b) = (&ws[i], &ws[i + 1]);
        if !(attributiv(a) && attributiv(b)) || !benachbart(text, a, b) {
            continue;
        }
        if !begleiter_before(&ws[i - 1]) || !substantiv(&ws[i + 2]) {
            continue;
        }
        if VERSTAERKUNG
            .iter()
            .any(|x| lemma_is(a, x) || lemma_is(b, x))
        {
            continue;
        }
        // QG5 R1-5 (Version 2): a fixed two-adjective chain that a source lists as a phraseme is no coordinate pair ("den lieben langen Tag").
        if in_phraseme(a, b, &ws[i + 2]) {
            continue;
        }
        let (ka, kb) = (adjektiv_class(a), adjektiv_class(b));
        let colour = |k: Option<Adjklasse>| k == Some(Adjklasse::Colour);
        let qualitativ = |k: Option<Adjklasse>| {
            matches!(k, Some(Adjklasse::Groesse) | Some(Adjklasse::Bewertung))
        };
        if !((colour(ka) && colour(kb)) || (qualitativ(ka) && qualitativ(kb))) {
            continue;
        }
        let (s, e) = (a.start, b.end);
        let klasse = if colour(ka) { "farbe" } else { "qualitativ" };
        hinweis(
            ctx,
            R_HINWEIS_0007,
            s,
            e,
            vec![
                ev("anchor", excerpt(text, s, e)),
                ev("class", klasse),
                ev("structure", "gleichrangig-ohne-komma"),
            ],
        );
    }
}

/// OG-DE-HINWEIS-0008: Größenadjektiv, Komma, Farbadjektiv, Substantiv; nach RW 2024 § 70 E2 steht hier kein Komma, weil das
/// Farbadjektiv das Substantiv näher bestimmt (ein kleines rotes Haus).
fn ungleichrangig(ctx: &mut Ctx, ws: &[Wd], text: &str) {
    let n = ws.len();
    for i in 2..n.saturating_sub(1) {
        let (a, b) = (&ws[i - 1], &ws[i]);
        if !(attributiv(a) && attributiv(b)) {
            continue;
        }
        if adjektiv_class(a) != Some(Adjklasse::Groesse)
            || adjektiv_class(b) != Some(Adjklasse::Colour)
        {
            continue;
        }
        if excerpt(text, a.end, b.start).trim() != "," {
            continue;
        }
        if !begleiter_before(&ws[i - 2]) || !substantiv(&ws[i + 1]) {
            continue;
        }
        let (s, e) = (a.start, b.end);
        hinweis(
            ctx,
            R_HINWEIS_0008,
            s,
            e,
            vec![
                ev("anchor", excerpt(text, s, e)),
                ev("class", "groesse-farbe"),
                ev("structure", "ungleichrangig-mit-komma"),
            ],
        );
    }
}

/// OG-DE-HINWEIS-0009: Anakoluth nach einem wer/was-Vordersatz. Der erste Teilsatz beginnt mit „wer“ oder „was“, hat ein
/// Finitum und endet mit einem Komma; der zweite Teilsatz beginnt mit Artikel, Substantiv, Finitum und Pronomen.
fn anakoluth(ctx: &mut Ctx, ws: &[Wd], teile: &[PartView], text: &str) {
    if teile.len() < 2 {
        return;
    }
    let (t0, t1) = (&teile[0], &teile[1]);
    if t0.rede || t1.rede || !matches!(t0.boundary, Boundary::Comma) {
        return;
    }
    if t0.start >= t0.end || t1.end < t1.start + 4 {
        return;
    }
    let first = ws[t0.start].text;
    if !equal_klein(first, "wer") && !equal_klein(first, "was") {
        return;
    }
    if !(t0.start..t0.end).any(|k| ws[k].tb() & TB_FIN != 0) {
        return;
    }
    let (p0, p1, p2, p3) = (t1.start, t1.start + 1, t1.start + 2, t1.start + 3);
    let artikel = ws[p0].tb() & TB_ARTC != 0;
    let finit = ws[p2].tb() & TB_FIN != 0;
    let pronomen = PRONOMEN_ANAKOLUTH
        .iter()
        .any(|x| equal_klein(ws[p3].text, x));
    if !(artikel && substantiv(&ws[p1]) && finit && pronomen) {
        return;
    }
    let (s, e) = (ws[t0.start].start, ws[p3].end);
    hinweis(
        ctx,
        R_HINWEIS_0009,
        s,
        e,
        vec![
            ev("anchor", excerpt(text, s, e)),
            ev("structure", "wer-vordersatz-nachtrag"),
        ],
    );
}

#[cfg(test)]
mod tests {
    use crate::rules::{
        rule_index, RULES, R_HINWEIS_0001, R_HINWEIS_0002, R_HINWEIS_0003, R_HINWEIS_0004,
        R_HINWEIS_0005, R_HINWEIS_0006, R_HINWEIS_0007, R_HINWEIS_0008, R_HINWEIS_0009,
        R_STIL_0001, R_STIL_0018, R_STIL_0019, R_STIL_0025,
    };

    // Die festen Indizes der GL-5-Regeln stimmen mit der Regeltabelle überein (Reihenfolge ist append-only).
    #[test]
    fn gl5_indizes_stimmen() {
        let should: [(&str, u16); 25] = [
            ("OG-DE-HINWEIS-0001", R_HINWEIS_0001),
            ("OG-DE-HINWEIS-0002", R_HINWEIS_0002),
            ("OG-DE-STIL-0001", R_STIL_0001),
            ("OG-DE-STIL-0018", R_STIL_0018),
            ("OG-DE-HINWEIS-0003", R_HINWEIS_0003),
            ("OG-DE-HINWEIS-0004", R_HINWEIS_0004),
            ("OG-DE-HINWEIS-0005", R_HINWEIS_0005),
            ("OG-DE-HINWEIS-0006", R_HINWEIS_0006),
            ("OG-DE-HINWEIS-0007", R_HINWEIS_0007),
            ("OG-DE-HINWEIS-0008", R_HINWEIS_0008),
            ("OG-DE-HINWEIS-0009", R_HINWEIS_0009),
            ("OG-DE-STIL-0019", R_STIL_0019),
            ("OG-DE-STIL-0025", R_STIL_0025),
            ("OG-DE-STIL-0003", 86),
            ("OG-DE-STIL-0004", 87),
            ("OG-DE-STIL-0005", 88),
            ("OG-DE-STIL-0007", 89),
            ("OG-DE-STIL-0008", 90),
            ("OG-DE-STIL-0011", 91),
            ("OG-DE-STIL-0012", 92),
            ("OG-DE-STIL-0013", 93),
            ("OG-DE-STIL-0014", 94),
            ("OG-DE-STIL-0015", 95),
            ("OG-DE-STIL-0016", 96),
            ("OG-DE-STIL-0017", 97),
        ];
        for (id, r) in should {
            assert_eq!(rule_index(id), Some(r), "Index von {id}");
        }
        // RP-K: OG-DE-KASUS-0011 nur angehängt (Index 113); J-1: zehn Regeln nur angehängt (Indizes 114 bis 123);
        // die GL-5-Indizes bleiben unverändert.
        // B-G1: sechs Regeln nur angehängt (Indizes 124 bis 129: KASUS-0012 bis -0016, KONGRUENZ-0009).
        // B-E1: 33 Regeln nach B-G1 angehängt (Opus-Zusammenführung 2026-10-19).
        // B-G1b: acht Regeln nach B-E1 angehängt (KONGRUENZ-0010 bis -0017, Indizes 164 bis 171).
        // B-E2 (16), B-G2a (6) und B-D1 (30) nach B-G1b angehängt (Opus-Zusammenführung 2026-10-19).
        // B-G3: 21 Regeln nach B-D1 angehängt (OG-DE-VERB-0008 bis -0024, OG-DE-KONGRUENZ-0021 bis -0024; Indizes 227 bis 247).
        // B-A1: 34 Verwechslungsregeln OG-DE-KONTEXT-0009 bis -0042 nach B-G3 angehängt (Indizes 248 bis 281).
        // P1 (R3): OG-DE-KONTEXT-0043 als Index 282 angehängt; R2 folgt als KONGRUENZ-0025 (Index 283).
        assert_eq!(RULES.len(), 472, "Regelanzahl (QG2 hängt ZEICHEN-0049, QG3 ORTHO-0093, QG4 KOMMA-0097 an) (RK24g: P17 SATZBAU acht Regeln (444 bis 451, hinter den P18-Regeln KASUS-0054 bis -0057, 440 bis 443); RK24-P13R GROSS-0016 (439, angehängt hinter der Schattenregel); W7.5 P1b KONGRUENZ-0060 (438, Schattenregel, in ORTHOS_MODUS_AUS); RK24-P9 WORT-LISTEN ORTHO-0090 (436); RK24-P19 VERB-MODUS VERB-0060 (437); RK24-P14 FLEX KONGRUENZ-0050/-0051 (433/434); RK24-P15 VERB-PART VERB-0040 (435); RK24-P10: KASUS-0050 bis -0053 angehängt; RK24-P5 NEBENSATZ 409 bis 416; RK24-P11 GROSS 417 bis 420; RK24-P7 KOMMA-INF 421 bis 426; RK24-P12 WORTBILDUNG 427 bis 432) nach GL-5 Runde 2, RP-K, J-1, B-G1, B-E1, B-G1b, B-E2, B-G2a, B-D1, B-G3, B-A1, P1 (R3, R2), P2a (K9), P3a (K16: ORTHO-0049, 0050), P5 (K21: KONTEXT-0044) und P7a (K54: KASUS-0025; K57: VERB-0025; K61: KONGRUENZ-0026; K70: KONGRUENZ-0027) und Paket 7b (ORTHO-0051, ORTHO-0052, ZEICHEN-0038, KONTEXT-0045, KONTEXT-0046, KOMMA-0037), Paket 13 (KASUS-0026, KOMMA-0038, KONGRUENZ-0028, KOMMA-0039) und Paket 16 (KASUS-0027) und Paket 18 Teil B (KOMMA-0040 bis 0045, KONTEXT-0047, KONTEXT-0048, ZEICHEN-0039, ORTHO-0053, ORTHO-0054, GROSS-0001, GROSS-0002) und Paket 18 Teil A (KASUS-0028, KASUS-0029, KONGRUENZ-0029, VERB-0026, KONGRUENZ-0030, KONGRUENZ-0031) und Paket 19 Teil B (ZEICHEN-0040 bis 0045, KOMMA-0046 bis 0049, KONTEXT-0049, ORTHO-0055 bis 0058, GROSS-0003 bis 0005) und RK24-P6 (ZEICHEN-0046 bis 0048) und RK24-P1 RED (KOMMA-0050, KOMMA-0051, GROSS-0006, KONTEXT-0056, KONTEXT-0057); RK24-P4 KASUS-0040 bis -0045, KONGRUENZ-0038 bis -0040; RK24-P13 GROSS-0010 bis -0015, ORTHO-0060");
        assert_eq!(rule_index("OG-DE-STIL-0020"), Some(107));
        assert_eq!(rule_index("OG-DE-STIL-0024"), Some(111));
    }
}
