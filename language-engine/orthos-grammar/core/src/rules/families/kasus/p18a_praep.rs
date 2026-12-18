// W7-GrammatikEngine Paket 18 Teil A (A8): OG-DE-KASUS-0028, falsche Präposition bei festem Präpositionalobjekt.
// Quelle: eigene, belegte Rektionsliste (FALSCH: Opus-Wissen G27, Duden-Rektion) in Verbindung mit der Präpositionalobjekt-Liste des
// Kerns (praepobj_daten.rs, KASUS-0018). Je Kopf (Verb, Nomen, Adjektiv) steht in FALSCH, welche Präpositionen für diesen Kopf
// nirgends belegt sind und im Lernertext verwechselt werden („denken auf“, „stolz über“, „Angst von“). Die richtigen Präpositionen
// kommen aus der Liste des Kerns (alle sicheren Einträge des Kopfes), nie aus der Eingabe.
// Befund nur, wenn alle Bedingungen gelten:
//  1. Der Kopf ist im Teilsatz eindeutig: bei Verben das einzige lexikalische Verb des Teilsatzes (Hilfs- und Modalverben zählen nicht;
//     trennbare Verben mit dem Partikel des Teilsatzes: „hängt … ab“ → abhängen), bei Nomen und Adjektiven das Wort unmittelbar vor
//     der Präposition. Reflexive Einträge verlangen ein Reflexivpronomen im Teilsatz.
//  2. Die gewählte Präposition steht in FALSCH des Kopfes und nicht in der Liste des Kerns oder der Valenzliste dieses Kopfes
//     (auch nicht in anderer Bedeutung: freuen über/auf/für, denken über/an).
//  3. Vor der Präposition steht das Verb selbst, ein Reflexiv- oder Personalpronomen, ein Adverb, eine Konjunktion oder der
//     Teilsatzanfang, nie ein Nomen (sonst kann die Gruppe zu diesem Nomen gehören: „die Frau auf dem Foto“).
//  4. Keine freie Angabe (version 5, angabe.rs): a location reading (dative after a two-way preposition, also inside „am“ and
//     „im“) and a manner group („auf seine Art“) are never reported; „auf“ with any other accusative group is a hint at most.
//     In the remaining branches no local or temporal reading: the head of the group is not a place or time noun, no time adverbial.
//  5. Mindestens eine richtige Präposition mit einem Kasus ergibt eine Ersatzphrase (Präposition + Nominalphrase im verlangten Kasus).
//  6. No correct preposition of the head stands elsewhere in the clause, plain or inside a contraction (then the group is an adverbial).
// Befundart E (Konfidenz 900; nur FH-Zeilen: E?, 850, W7.5 P0). Mehrere richtige Präpositionen: SuggestOnly mit allen. Epoche 1901: keine Meldung.
// Komplexität je Teilsatz: O(w) für den Vorfilter; weitere Arbeit nur an Präpositionen aus FALSCH.
use super::angabe;
use super::np::{self, Kasus};
use super::praepobj::{
    entries_zu, fh_hint_mask, fh_mask, Typ, KONFIDENZ_E, KONFIDENZ_FH, KONFIDENZ_UNSICHER_HINWEIS,
    LOKAL_VERBEN, ORT_ZEIT,
};
use super::valenz;
use crate::contract::{EditSafety, Replacement};
use crate::rules::tags;
use crate::rules::words::{An, Wd, TB_PRP};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

pub(crate) const ID_KASUS_0028: &str = "OG-DE-KASUS-0028";

/// Eintrag der Rektionsliste: Kopf (Lemma in Kleinschreibung), Wortart, Reflexivbedingung und die Präpositionen, die für diesen Kopf
/// nicht belegt sind (Verwechslungen aus Lernertexten). Präpositionen mit regelmäßigem Adjunktgebrauch zum Kopf stehen nicht darin.
struct Wrong {
    lemma: &'static str,
    ty: Typ,
    refl: bool,
    praep: &'static [&'static str],
}

const fn v(lemma: &'static str, praep: &'static [&'static str]) -> Wrong {
    Wrong {
        lemma,
        ty: Typ::Verb,
        refl: false,
        praep,
    }
}
const fn r(lemma: &'static str, praep: &'static [&'static str]) -> Wrong {
    Wrong {
        lemma,
        ty: Typ::Verb,
        refl: true,
        praep,
    }
}
const fn n(lemma: &'static str, praep: &'static [&'static str]) -> Wrong {
    Wrong {
        lemma,
        ty: Typ::Nomen,
        refl: false,
        praep,
    }
}
const fn a(lemma: &'static str, praep: &'static [&'static str]) -> Wrong {
    Wrong {
        lemma,
        ty: Typ::Adjektiv,
        refl: false,
        praep,
    }
}

/// Rektionsliste (Opus-Wissen G27, Duden): nur Köpfe, deren Präpositionalobjekt feststeht und für die die genannten Präpositionen
/// weder als Objekt noch als übliche Angabe vorkommen.
/// Stand nach Auflage ABNAHME Teil A (2026-10-24): von bei Nomen, für bei Verben, Einzelpositionen und Adjektiv-Reste (von/für) gestrichen.
static FALSCH: &[Wrong] = &[
    // Verben
    v("abhängen", &["an", "auf", "zu", "bei", "über"]),
    v("achten", &["über", "zu"]),
    v("aufpassen", &["über", "zu"]),
    v("danken", &["über", "auf", "zu", "an"]),
    v("bestehen", &["von"]),
    v("denken", &["zu", "um"]),
    v("hoffen", &["an", "über", "um"]),
    v("lachen", &["von", "auf", "an"]),
    v("nachdenken", &["an", "auf", "von", "um", "zu"]),
    v("reagieren", &["zu", "an", "über"]),
    v("teilnehmen", &["zu", "von", "auf"]),
    v("träumen", &["über", "auf", "an"]),
    v("verzichten", &["von", "an", "über", "um"]),
    v("warnen", &["von", "über", "auf"]),
    v("zweifeln", &["auf", "über", "von", "zu"]),
    r("aufregen", &["auf", "an", "von", "um"]),
    r("bedanken", &["auf", "an", "über", "von", "um"]),
    r("beschäftigen", &["von", "an", "über", "zu", "auf", "um"]),
    r("beschweren", &["von", "auf", "an", "um"]),
    r("beteiligen", &["auf", "zu"]),
    r("beziehen", &["an", "über", "zu"]),
    r("bemühen", &["auf", "an", "über", "nach"]),
    r("bewerben", &["zu"]),
    r("einsetzen", &["auf", "an", "zu", "um"]),
    r("entschuldigen", &["von", "auf", "über", "zu", "an"]),
    r("erinnern", &["von", "auf", "über", "zu", "um"]),
    r("freuen", &["um", "von", "zu"]),
    r("fürchten", &["von", "über", "auf", "an"]),
    r("gewöhnen", &["zu", "auf", "mit", "von"]),
    r("interessieren", &["an", "auf", "um", "über", "zu"]),
    r("irren", &["auf", "über", "von"]),
    r("konzentrieren", &["an", "über", "zu", "um"]),
    r("kümmern", &["über", "auf", "an", "von", "zu"]),
    r("schämen", &["von", "auf", "an", "zu", "mit"]),
    r("sehnen", &["auf", "an", "zu", "um", "über"]),
    r("unterhalten", &["an", "auf"]),
    r("verabschieden", &["zu", "an"]),
    r("verlassen", &["an", "über", "zu"]),
    r("verlieben", &["auf", "an", "zu", "mit", "von"]),
    r("vorbereiten", &["an", "zu", "über", "von", "um"]),
    r("wundern", &["auf", "an", "von", "um"]),
    r("ärgern", &["auf", "an", "von", "um"]),
    // Nomen
    n("angst", &["über", "an", "auf", "von"]),
    n("glaube", &["auf", "über"]),
    n("glückwunsch", &["auf", "über"]),
    n("hoffnung", &["an", "über", "zu"]),
    n("interesse", &["auf", "über", "zu", "um"]),
    n("lust", &["für", "über"]),
    n("mangel", &["für", "auf"]),
    n("reaktion", &["zu", "über", "für"]),
    n("sehnsucht", &["auf", "für", "an", "um"]),
    n("verantwortung", &["an", "auf"]),
    n("zweifel", &["auf"]),
    // Adjektive (Partizipien in der Form der Eingabe)
    a("abhängig", &["an", "auf", "zu", "mit", "über"]),
    a("angewiesen", &["an", "zu"]),
    a("befreundet", &["zu", "bei", "an", "für"]),
    a("begeistert", &["mit", "an", "auf"]),
    a("bereit", &["auf", "an"]),
    a("eifersüchtig", &["an", "über", "zu", "mit"]),
    a("enttäuscht", &["mit", "auf", "an"]),
    a("fähig", &["an", "auf"]),
    a("fertig", &["zu", "an"]),
    a("gespannt", &["über", "an"]),
    a("gewöhnt", &["zu", "auf", "mit"]),
    a("glücklich", &["auf", "an", "zu"]),
    a("interessiert", &["auf", "über", "zu"]),
    a("neugierig", &["über", "an", "zu"]),
    a("schuld", &["auf", "über", "zu"]),
    a("stolz", &["über", "an"]),
    a("traurig", &["auf", "an", "zu"]),
    a("typisch", &["an", "zu"]),
    a("verantwortlich", &["über", "an", "auf", "zu"]),
    a("verheiratet", &["zu", "bei", "an", "für"]),
    a("verliebt", &["auf", "an", "zu", "mit", "für"]),
    a("wütend", &["an", "zu"]),
    a("zufrieden", &["an", "zu", "auf"]),
    a("zuständig", &["über", "an", "auf", "zu"]),
    a("überzeugt", &["über", "auf", "an", "zu"]),
    a("überrascht", &["auf", "an", "zu"]),
    a("beeindruckt", &["mit", "auf", "an"]),
];

/// RK24-P16: Zahlwörter vor einem Nomen ohne Begleiter.
const ZAHLWORTE: &[&str] = &[
    "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf",
    "zwanzig", "dreißig", "hundert", "tausend",
];

/// Hilfs- und Modalverben (Lemma): sie sind nie der lexikalische Kopf des Teilsatzes.
const HILFSVERBEN: &[&str] = &[
    "haben", "sein", "werden", "können", "müssen", "sollen", "wollen", "dürfen", "mögen",
];

/// Eigene belegte Ergänzungen (Duden), wo die Präpositionalobjekt-Liste des Kerns keinen Eintrag führt: (Kopf, Wortart, Präposition, Kasus 1 Akk / 2 Dat).
const EIGENE_RICHTIG: &[(&str, Typ, &str, u8)] = &[
    ("warnen", Typ::Verb, "vor", 2),
    ("irren", Typ::Verb, "in", 2),
    ("befreundet", Typ::Adjektiv, "mit", 2),
    ("beeindruckt", Typ::Adjektiv, "von", 2),
    ("bestehen", Typ::Verb, "aus", 2),
];

/// Alle Präpositionen, die in FALSCH vorkommen (Vorfilter).
const ALLE_PRAEP: &[&str] = &[
    "an", "auf", "bei", "für", "in", "mit", "nach", "über", "um", "von", "zu",
];

/// Ergänzung der Ort- und Zeitnomen (Kleinschreibung): Orte und Institutionen, an denen eine Präpositionalphrase eine Ortsangabe sein kann.
const ORT_ERG: &[&str] = &[
    "ausland",
    "arbeit",
    "firma",
    "gruppe",
    "haltestelle",
    "heimat",
    "klasse",
    "kreuzung",
    "tafel",
    "umgebung",
    "zentrum",
    "ecke",
    "grenze",
    "gebiet",
    "region",
    "viertel",
    "gegend",
    "seite",
    "mitte",
    "nähe",
    "ferne",
    "kurve",
    "straßenbahn",
    "u-bahn",
    "schlange",
    "reihe",
];

/// Reflexiv- und Personalpronomen, die vor der Präposition stehen dürfen.
const PRONOMEN_VOR: &[&str] = &[
    "mich", "dich", "sich", "uns", "euch", "mir", "dir", "ich", "du", "er", "sie", "es", "wir",
    "ihr", "man", "ihm", "ihnen",
];

pub(super) fn certain_word(w: &Wd) -> bool {
    !w.declared && !w.truncated && !w.elided && !w.number && !w.an.is_empty()
}

fn nominal_lesart(w: &Wd) -> bool {
    w.an.iter()
        .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))
}

/// RK24-P16: der Verbpartikel eines trennbaren Verbs am Ende des Teilsatzes („hängt … ab“, „nehme … teil“).
pub(in crate::rules::families) fn partikel_am_end<'a, 'b>(ws: &'a [Wd<'b>]) -> Option<&'a Wd<'b>> {
    let last = ws.len().checked_sub(1)?;
    ws.get(last).filter(|w| {
        !w.declared
            && !w.first_upper()
            && w.an.iter().any(|x| &*x.tag == "ZUS")
            && !w.an.iter().any(|x| {
                x.tag.starts_with("SUB:")
                    || x.tag.starts_with("VER:INF")
                    || x.tag.starts_with("VER:PA2")
                    || x.tag.contains(":PLU:")
            })
    })
}

/// Das einzige lexikalische Verb des Teilsatzes (Lemma), mit dem Partikel eines trennbaren Verbs („hängt … ab“ → „abhängen“).
/// Als Verb zählt ein Wort nur, wenn alle seine Lesarten Verb- oder Partizipienlesarten sind (kein Pronomen, Nomen, Adverb);
/// Hilfs- und Modalverben zählen nicht; mehrere verschiedene Lemmata oder ein Wort mit mehreren Lemmata ergeben None.
/// Der Partikel ist das letzte Wort des Teilsatzes mit einer Partikellesart (ZUS).
pub(super) fn only_verb(ws: &[Wd]) -> Option<(String, String)> {
    let letzter = ws.len().checked_sub(1)?;
    let partikel = partikel_am_end(ws);
    let mut lemma: Option<&str> = None;
    for (i, w) in ws.iter().enumerate() {
        if w.declared || w.truncated || w.an.is_empty() || (i == letzter && partikel.is_some()) {
            continue;
        }
        let after_pronomen = i > 0
            && matches!(
                ws[i - 1].lower().as_ref(),
                "ich"
                    | "du"
                    | "er"
                    | "sie"
                    | "es"
                    | "wir"
                    | "ihr"
                    | "man"
                    | "sich"
                    | "mich"
                    | "dich"
                    | "uns"
                    | "euch"
            );
        let verbal = w.an.iter().all(|x| {
            x.tag.starts_with("VER:")
                || x.tag.starts_with("PA2")
                || x.tag.starts_with("PA1")
                || &*x.tag == "ZUS"
                || x.tag.starts_with("ADJ:PRD")
        });
        let adj_homograph = after_pronomen
            && !w.first_upper()
            && w.an
                .iter()
                .all(|x| x.tag.starts_with("VER:") || x.tag.starts_with("ADJ:"))
            && w.an
                .iter()
                .any(|x| crate::rules::tags::finite(&x.tag).is_some());
        if !verbal && !adj_homograph {
            continue;
        }
        // Mehrwortlemmata der Lexik („Rad fahren“) bleiben außer Betracht.
        let va: Vec<&An> =
            w.an.iter()
                .filter(|x| x.tag.starts_with("VER:") && !x.lemma.contains(' '))
                .collect();
        if i == 0
            && w.first_upper()
            && !va
                .iter()
                .any(|x| crate::rules::tags::finite(&x.tag).is_some())
        {
            continue;
        }
        if va.is_empty()
            || va.iter().all(|x| {
                x.tag.starts_with("VER:AUX:")
                    || x.tag.starts_with("VER:MOD:")
                    || HILFSVERBEN.contains(&&*x.lemma)
            })
        {
            continue;
        }
        let l0: &str = &va.first()?.lemma;
        if va.iter().any(|x| &*x.lemma != l0) {
            return None;
        }
        match lemma {
            None => lemma = Some(l0),
            Some(x) if x == l0 => {}
            _ => return None,
        }
    }
    let l = lemma?;
    let total = match partikel {
        Some(p) => format!("{}{}", p.lower(), l.to_lowercase()),
        None => l.to_lowercase(),
    };
    Some((total, l.to_lowercase()))
}

/// Vor dem Adjektiv an Index `h` steht (höchstens über Adverbien, Negation und Pronomen) eine finite Form von sein, werden, bleiben oder scheinen.
fn kopula_before(ws: &[Wd], h: usize) -> bool {
    for j in (h.saturating_sub(3)..h).rev() {
        let w = &ws[j];
        if w.an.iter().any(|a| {
            tags::finite(&a.tag).is_some()
                && matches!(&*a.lemma, "sein" | "werden" | "bleiben" | "scheinen")
        }) {
            return true;
        }
        if !(w
            .an
            .iter()
            .any(|a| a.tag.starts_with("ADV") || a.tag.starts_with("NEG"))
            || PRONOMEN_VOR.contains(&w.lower().as_ref()))
        {
            return false;
        }
    }
    false
}

/// Im Teilsatz steht eine finite Form von sein, werden, bleiben oder scheinen.
fn kopula_im_teilsatz(ws: &[Wd]) -> bool {
    ws.iter().any(|w| {
        w.an.iter().any(|a| {
            tags::finite(&a.tag).is_some()
                && matches!(&*a.lemma, "sein" | "werden" | "bleiben" | "scheinen")
        })
    })
}

/// Verschmelzungen aus Präposition und Artikel: (Wort, Präposition, Artikel).
const KONTRAKTIONEN: &[(&str, &str, &str)] = &[
    ("zum", "zu", "dem"),
    ("zur", "zu", "der"),
    ("am", "an", "dem"),
    ("im", "in", "dem"),
    ("beim", "bei", "dem"),
    ("vom", "von", "dem"),
    ("ans", "an", "das"),
    ("ins", "in", "das"),
    ("aufs", "auf", "das"),
    ("fürs", "für", "das"),
    ("ums", "um", "das"),
];

/// Verschmelzung von Präposition und Artikel („zum“); None, wenn es keine gibt.
fn merging(praep: &str, artikel: &str) -> Option<&'static str> {
    KONTRAKTIONEN
        .iter()
        .find(|(_, p, a)| *p == praep && *a == artikel)
        .map(|(w, _, _)| *w)
}

/// Preposition of a word (lower case): the word itself or the preposition inside a contraction („zum“ → „zu“).
fn praeposition_of(lower: &str) -> &str {
    KONTRAKTIONEN
        .iter()
        .find(|(w, _, _)| *w == lower)
        .map_or(lower, |(_, p, _)| *p)
}

/// RK24-P16 (G1): a correct preposition of the head (lemma, word class) stands elsewhere in the clause, plain or inside a
/// contraction; the group at `pi` is then an adverbial („auf dem Podium“ next to „an dem Treffen“, „zum Schluss“ next to „bei ihr“).
fn correct_praeposition_present(ws: &[Wd], pi: usize, lemma: &str, ty: Typ) -> bool {
    let attested = entries_zu(lemma);
    ws.iter().enumerate().any(|(i, w)| {
        i != pi && w.tb() & TB_PRP != 0 && {
            let lower = w.lower();
            let praep = praeposition_of(lower.as_ref());
            attested.iter().any(|b| b.typ == ty && b.praep == praep)
                || EIGENE_RICHTIG
                    .iter()
                    .any(|(l, t, p, _)| *l == lemma && *t == ty && *p == praep)
        }
    })
}

/// Verschmolzene Präposition („zum Wetter“, „vom Wetter“) bei einem Verb mit festem Präpositionalobjekt: der Artikel steckt in der Verschmelzung.
fn pruefe_kontraktion(ctx: &mut Ctx, ws: &[Wd], pi: usize, gesamt: &str, simple: &str) {
    let Some(p) = ws.get(pi) else { return };
    let pl = p.lower();
    let Some((_, wrong, art)) = KONTRAKTIONEN.iter().find(|(w, _, _)| *w == pl.as_ref()) else {
        return;
    };
    let Some(n) = ws.get(pi + 1) else { return };
    if !certain_word(n)
        || !n.first_upper()
        || !n.an.iter().all(|x| x.tag.starts_with("SUB:"))
        || ws
            .get(pi + 2)
            .is_some_and(|f| f.first_upper() && f.an.iter().any(|x| x.tag.starts_with("SUB:")))
    {
        return;
    }
    let (lemma, e) = if let Some(e) = FALSCH
        .iter()
        .find(|x| x.ty == Typ::Verb && x.lemma == gesamt)
    {
        (gesamt, e)
    } else if let Some(e) = FALSCH
        .iter()
        .find(|x| x.ty == Typ::Verb && x.lemma == simple)
    {
        (simple, e)
    } else {
        return;
    };
    if !e.praep.contains(wrong)
        || (e.refl
            && !ws.iter().any(|w| {
                matches!(
                    w.lower().as_ref(),
                    "mich" | "dich" | "sich" | "uns" | "euch" | "mir" | "dir"
                )
            }))
    {
        return;
    }
    let attested = entries_zu(lemma);
    if attested
        .iter()
        .any(|b| b.typ == Typ::Verb && b.praep == *wrong)
    {
        return;
    }
    if let Ok(i) = valenz::VERBEN.binary_search_by(|x| x.lemma.cmp(lemma)) {
        if valenz::VERBEN
            .get(i)
            .is_some_and(|ve| valenz::praep_contains(ve.rahmen, wrong))
        {
            return;
        }
    }
    // The article inside the contraction fixes the case of the group: „am“, „im“, „zum“ … are dative, „ans“, „aufs“ … accusative.
    let cases: &[Kasus] = if matches!(*art, "dem" | "der") {
        &[Kasus::Dat]
    } else {
        &[Kasus::Akk]
    };
    // Location reading („am Tresen“): silent, decided in one place and before any noun list.
    if angabe::is_lage(wrong, cases) {
        return;
    }
    if correct_praeposition_present(ws, pi, lemma, Typ::Verb) {
        return;
    }
    if local_nomen(n) || LOKAL_VERBEN.contains(&e.lemma) {
        return;
    }
    // Genus und Kasus des Nomens zum Artikel: dem (Dativ maskulin oder neutral), der (Dativ feminin), das (Akkusativ neutral).
    let nl = lz_nomen(n);
    let fits = |kas: &str, gen: &str| {
        nl.iter()
            .any(|t| t.contains(kas) && t.contains(":SIN:") && t.ends_with(gen))
    };
    let nomen_gen = match *art {
        "dem" if fits(":DAT:", ":MAS") => "MAS",
        "dem" if fits(":DAT:", ":NEU") => "NEU",
        "der" if fits(":DAT:", ":FEM") => "FEM",
        "das" if fits(":AKK:", ":NEU") => "NEU",
        _ => return,
    };
    let mut repl: Vec<Replacement> = Vec::new();
    let mut correct: Vec<&str> = Vec::new();
    let candidates: Vec<(&str, u8)> = attested
        .iter()
        .filter(|b| b.typ == Typ::Verb && b.sicher && (b.kasus == 1 || b.kasus == 2))
        .map(|b| (b.praep, b.kasus))
        .collect();
    let mut fh_beteiligt = false;
    let mut certain_candidate = false;
    for (r, k) in candidates {
        if correct.contains(&r) {
            continue;
        }
        correct.push(r);
        let artikel = match (k, nomen_gen) {
            (2, "FEM") => "der",
            (2, _) => "dem",
            (_, "MAS") => "den",
            (_, "FEM") => "die",
            _ => "das",
        };
        let text = match merging(r, artikel) {
            Some(v) => format!("{} {}", v, n.text),
            None => format!("{} {} {}", r, artikel, n.text),
        };
        repl.push(Replacement {
            value: text,
            safety: EditSafety::MultiToken,
        });
        fh_beteiligt |= fh_mask(lemma, Typ::Verb, r) & k != 0;
        certain_candidate |= fh_hint_mask(lemma, Typ::Verb, r) & k == 0;
    }
    if repl.is_empty() {
        return;
    }
    repl.truncate(4);
    if repl.len() > 1 {
        for x in repl.iter_mut() {
            x.safety = EditSafety::SuggestOnly;
        }
    }
    let erste = repl[0].value.clone();
    let anker = ctx
        .text
        .get(p.start as usize..n.end as usize)
        .unwrap_or("")
        .to_string();
    // „aufs“ with an accusative group is too often a free group: a hint at most.
    if !certain_candidate || angabe::is_auf_akkusativ(wrong, cases) {
        report_uncertain(
            ctx,
            ID_KASUS_0028,
            p.start,
            n.end,
            repl,
            vec![
                ev("verb", e.lemma),
                ev("conjunction", p.text),
                ev("anchor", &anker),
                ev("expected", &erste),
                ev("structure", "falsche-praeposition-verschmolzen"),
            ],
        );
        return;
    }
    crate::rules::families::verb_g3::report_k(
        ctx,
        ID_KASUS_0028,
        p.start,
        n.end,
        repl,
        vec![
            ev("verb", e.lemma),
            ev("conjunction", p.text),
            ev("anchor", &anker),
            ev("expected", &erste),
            ev("structure", "falsche-praeposition-verschmolzen"),
        ],
        if fh_beteiligt {
            KONFIDENZ_FH
        } else {
            KONFIDENZ_E
        },
    );
}

/// Hint (Kind::Hint, 800) instead of an error: every attested preposition comes from FH rows rated uncertain (FH-Vollprüfung),
/// or the group is „auf“ with an accusative, which is too often a free adverbial.
fn report_uncertain(
    ctx: &mut Ctx,
    id: &str,
    start: u32,
    end: u32,
    repl: Vec<Replacement>,
    evidence: Vec<(String, String)>,
) {
    let Some(regel) = rule_index(id) else { return };
    ctx.push_with_kind(
        Finding {
            rule: regel,
            start,
            end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl,
            konfidenz: KONFIDENZ_UNSICHER_HINWEIS,
            evidence,
        },
        crate::contract::Kind::Hint,
    );
}

/// Lesarten des Nomens als Tags (SUB:...).
fn lz_nomen(n: &Wd) -> Vec<String> {
    n.an.iter()
        .filter(|x| x.tag.starts_with("SUB:"))
        .map(|x| x.tag.to_string())
        .collect()
}

/// Vor der Präposition steht das Verb selbst, ein Pronomen, ein Adverb, eine Konjunktion oder der Teilsatzanfang.
pub(super) fn vorgaenger_ok(ws: &[Wd], pi: usize) -> bool {
    if pi == 0 {
        return true;
    }
    let Some(v) = ws.get(pi - 1) else {
        return false;
    };
    if v.number || nominal_lesart(v) && v.first_upper() {
        return false;
    }
    v.an.iter().any(|x| x.tag.starts_with("VER:"))
        || PRONOMEN_VOR.contains(&v.lower().as_ref())
        || v.an.iter().any(|x| {
            x.tag.starts_with("ADV") || x.tag.starts_with("NEG") || x.tag.starts_with("KON")
        })
}

/// Ein Nomen ohne Begleiter (Massen- oder Pluralnomen, Eigenname): „Musik“, „Kindern“, „Anna“. Großgeschrieben, nur Nomenlesarten.
fn nomen_allein(ws: &[Wd], j: usize) -> Option<np::Np> {
    let w = ws.get(j)?;
    if !certain_word(w)
        || !w.first_upper()
        || !w
            .an
            .iter()
            .all(|x| x.tag.starts_with("SUB:") || x.tag.starts_with("EIG:"))
    {
        return None;
    }
    Some(np::Np {
        start: j,
        end: j + 1,
        pron: false,
    })
}

fn local_nomen(w: &Wd) -> bool {
    let l = w.lower();
    ORT_ZEIT.contains(&l.as_ref()) || ORT_ERG.contains(&l.as_ref())
}

/// Befund einer Präposition: Kopf-Eintrag `e` mit Kopflemma `lemma` (für die Liste des Kerns) und Wortart `typ`.
fn check_praep(ctx: &mut Ctx, ws: &[Wd], pi: usize, lemma: &str, e: &Wrong) {
    let Some(p) = ws.get(pi) else { return };
    let pk = p.lower();
    if !e.praep.contains(&pk.as_ref()) {
        return;
    }
    // Belegte Präpositionen des Kopfes (gleiche Wortart): nie ein Befund; auch nicht aus der Valenzliste.
    let belegt = entries_zu(lemma);
    let eigene: Vec<(&str, u8)> = EIGENE_RICHTIG
        .iter()
        .filter(|(l, t, _, _)| *l == lemma && *t == e.ty)
        .map(|(_, _, p, k)| (*p, *k))
        .collect();
    if belegt
        .iter()
        .any(|b| b.typ == e.ty && b.praep == pk.as_ref())
    {
        return;
    }
    if e.ty == Typ::Verb {
        if let Ok(i) = valenz::VERBEN.binary_search_by(|x| x.lemma.cmp(lemma)) {
            if let Some(ve) = valenz::VERBEN.get(i) {
                if valenz::praep_contains(ve.rahmen, pk.as_ref()) {
                    return;
                }
            }
        }
    }
    let j = pi + 1;
    // RK24-P16: Zahlwort plus Nomen („von vier Männern“): die Phrase ist das Nomen allein, der Text der Phrase beginnt beim Zahlwort.
    let zahl = ws
        .get(j)
        .is_some_and(|w| ZAHLWORTE.contains(&w.lower().as_ref()))
        && ws
            .get(j + 1)
            .is_some_and(|n| nomen_allein(ws, j + 1).is_some() && n.first_upper());
    let start_i = if zahl { j + 1 } else { j };
    let Some(obj) = (if zahl {
        nomen_allein(ws, start_i)
    } else {
        np::np_at(ws, j)
            .or_else(|| np::np_without_begleiter(ws, j))
            .or_else(|| nomen_allein(ws, j))
    }) else {
        return;
    };
    if obj.start != start_i {
        return;
    }
    let head = obj.end - 1;
    let (Some(erstes), Some(letztes)) = (ws.get(j), ws.get(head)) else {
        return;
    };
    // Free adverbials: a location reading and a manner group are silent, decided in one place and before any noun list.
    let ls = np::lesarten(ws, &obj);
    let cases = angabe::governed_cases(&pk, &ls);
    if angabe::is_lage(&pk, &cases) || angabe::is_manner(&pk, &cases, letztes.lower().as_ref()) {
        return;
    }
    if local_nomen(letztes) || np::time_adverbial(ws, &obj) || np::zeitangabe(ws, &obj) {
        return;
    }
    // RK24-P16 (G1): Steht schon eine richtige Präposition des Kopfes im Teilsatz, ist die Gruppe eine Angabe („auf dem Podium“ neben „an dem Treffen“).
    if correct_praeposition_present(ws, pi, lemma, e.ty) {
        return;
    }
    // RK24-P16 (G2): „von“ kann Passiv-Agens („von allen verlassen“), Zeitspanne („von neun bis fünf“, „von Anfang an“) oder feste Wendung
    // („von Herzen“, „von Seiten“) sein.
    if pk == "von" {
        let pa2 = ws.iter().any(|w| {
            w.an.iter().any(|a| a.tag.starts_with("PA2"))
                && !w.an.iter().any(|a| tags::finite(&a.tag).is_some())
        });
        let passiv = pa2
            && ws.iter().any(|w| {
                w.an.iter().any(|a| {
                    matches!(&*a.lemma, "werden" | "sein") && tags::finite(&a.tag).is_some()
                })
            });
        let fixed_afterwards = ws.get(obj.end).is_some_and(|w| {
            matches!(
                w.lower().as_ref(),
                "an" | "aus" | "bis" | "ab" | "her" | "hin" | "weg" | "wegen" | "seiten"
            )
        }) || ws
            .get(obj.end..)
            .unwrap_or(&[])
            .iter()
            .any(|w| w.lower() == "bis");
        let fixed_head = matches!(
            letztes.lower().as_ref(),
            "anfang"
                | "herzen"
                | "natur"
                | "haus"
                | "hause"
                | "jeher"
                | "seiten"
                | "grund"
                | "amts"
                | "ort"
                | "neuem"
                | "vorn"
                | "oben"
                | "unten"
                | "rechts"
                | "links"
                | "klein"
                | "kind"
                | "kindheit"
                | "geburt"
                | "morgens"
        );
        if passiv || fixed_afterwards || fixed_head || np::zeitangabe(ws, &obj) {
            return;
        }
    }
    // RK24-P16 (G3): „zu“ bildet feste Wendungen und Angaben („zu Hause“, „zu Fuß“, „zu Recht“, „zu Ende“, „zu Ostern“, „zum Spaß“).
    if pk == "zu"
        && matches!(
            letztes.lower().as_ref(),
            "hause"
                | "fuß"
                | "recht"
                | "unrecht"
                | "ende"
                | "beginn"
                | "anfang"
                | "glück"
                | "boden"
                | "hilfe"
                | "grunde"
                | "gunsten"
                | "lasten"
                | "zweit"
                | "dritt"
                | "viert"
                | "ostern"
                | "pfingsten"
                | "weihnachten"
                | "gesicht"
                | "tisch"
                | "bett"
                | "rate"
                | "wasser"
                | "land"
                | "pferd"
                | "schiff"
                | "teil"
                | "zweck"
                | "spaß"
                | "ehren"
                | "schaden"
                | "tode"
        )
    {
        return;
    }
    // RK24-P16: „Angst von“ gilt nur im Funktionsverbgefüge („Angst haben von“); „die Angst von Kindern“ ist ein Attribut.
    if lemma == "angst"
        && pk == "von"
        && !ws.iter().any(|w| {
            w.an.iter().any(|a| {
                a.tag.starts_with("VER:")
                    && matches!(
                        &*a.lemma,
                        "haben"
                            | "bekommen"
                            | "kriegen"
                            | "verspüren"
                            | "spüren"
                            | "empfinden"
                            | "fühlen"
                    )
            })
        })
    {
        return;
    }
    // Ein Pronomen mit Begleiterlesart oder ein Nomen direkt danach: Phrase unklar.
    if obj.pron
        && erstes.an.iter().any(|x| np::is_det(&x.tag))
        && !matches!(
            erstes.lower().as_ref(),
            "mich" | "dich" | "ihn" | "uns" | "euch" | "ihm" | "ihr" | "ihnen" | "mir" | "dir"
        )
    {
        return;
    }
    if ws
        .get(obj.end)
        .is_some_and(|x| nominal_lesart(x) && x.first_upper())
    {
        return;
    }
    // Lage- und Bewegungsverben des Teilsatzes bei Nomen als Kopf: die Gruppe kann eine Ortsangabe sein.
    if e.ty == Typ::Nomen && super::praepobj::local_verb_im_teilsatz(ws) {
        return;
    }
    if e.ty == Typ::Verb && LOKAL_VERBEN.contains(&e.lemma) {
        return;
    }
    if ls.is_empty() {
        return;
    }
    let phrase_text = ctx
        .text
        .get(erstes.start as usize..letztes.end as usize)
        .unwrap_or("")
        .to_string();
    // Richtige Präpositionen des Kopfes mit genau einem Kasus.
    let mut repl: Vec<Replacement> = Vec::new();
    let mut richtig: Vec<&str> = Vec::new();
    let kandidaten: Vec<(&str, u8, bool)> = belegt
        .iter()
        .filter(|b| b.typ == e.ty && b.sicher && (b.kasus == 1 || b.kasus == 2))
        .map(|b| {
            (
                b.praep,
                b.kasus,
                fh_mask(lemma, e.ty, b.praep) & b.kasus != 0,
            )
        })
        .collect();
    let kandidaten: Vec<(&str, u8, bool)> = eigene
        .into_iter()
        .map(|(p, k)| (p, k, false))
        .chain(kandidaten)
        .collect();
    let mut fh_beteiligt = false;
    let mut sicher_kandidat = false;
    for (b_praep, b_kasus, fh) in kandidaten {
        if richtig.contains(&b_praep) {
            continue;
        }
        richtig.push(b_praep);
        let (target, target_text) = if b_kasus == 1 {
            (Kasus::Akk, "AKK")
        } else {
            (Kasus::Dat, "DAT")
        };
        let mut forms: Vec<String> = Vec::new();
        if ls.iter().any(|l| l.kasus == target) {
            forms.push(phrase_text.clone());
        } else {
            forms = np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &ls, target_text);
            if zahl {
                for f in forms.iter_mut() {
                    *f = format!("{} {}", erstes.text, f);
                }
            }
            if forms.is_empty() && obj.pron && obj.end == obj.start + 1 {
                forms.extend(
                    super::sicher::pronomen_replacement(erstes.text, target == Kasus::Dat)
                        .iter()
                        .map(|f| f.to_string()),
                );
            }
        }
        for f in forms.into_iter().take(2) {
            repl.push(Replacement {
                value: format!("{} {}", b_praep, f),
                safety: EditSafety::MultiToken,
            });
            fh_beteiligt |= fh;
            sicher_kandidat |= fh_hint_mask(lemma, e.ty, b_praep) & b_kasus == 0;
        }
    }
    if repl.is_empty() {
        return;
    }
    repl.truncate(4);
    if repl.len() > 1 {
        for x in repl.iter_mut() {
            x.safety = EditSafety::SuggestOnly;
        }
    }
    let erste = repl.first().map(|x| x.value.clone()).unwrap_or_default();
    let art = match e.ty {
        Typ::Verb => "verb",
        Typ::Nomen => "noun",
        Typ::Adjektiv => "adjective",
    };
    let anker = format!("{} {}", p.text, phrase_text);
    // „auf“ with an accusative group is too often a free group („auf den ersten Blick“): a hint at most.
    if !sicher_kandidat || angabe::is_auf_akkusativ(&pk, &cases) {
        report_uncertain(
            ctx,
            ID_KASUS_0028,
            p.start,
            letztes.end,
            repl,
            vec![
                ev(art, e.lemma),
                ev("conjunction", p.text),
                ev("anchor", &anker),
                ev("expected", &erste),
                ev("structure", "falsche-praeposition"),
            ],
        );
        return;
    }
    crate::rules::families::verb_g3::report_k(
        ctx,
        ID_KASUS_0028,
        p.start,
        letztes.end,
        repl,
        vec![
            ev(art, e.lemma),
            ev("conjunction", p.text),
            ev("anchor", &anker),
            ev("expected", &erste),
            ev("structure", "falsche-praeposition"),
        ],
        if fh_beteiligt {
            KONFIDENZ_FH
        } else {
            KONFIDENZ_E
        },
    );
}

/// Familienregel OG-DE-KASUS-0028 für einen Teilsatz (Aufruf aus kasus::check, nur Teilsätze ohne direkte Rede).
pub fn pruefe(ctx: &mut Ctx, ws: &[Wd]) {
    if ctx.epoch == crate::rules::EPOCHE_1901 || ws.len() < 3 {
        return;
    }
    // Vorfilter: eine Präposition aus ALLE_PRAEP im Teilsatz (nicht am Ende).
    if !ws.iter().enumerate().any(|(i, w)| {
        i + 1 < ws.len()
            && w.tb() & TB_PRP != 0
            && (ALLE_PRAEP.contains(&w.lower().as_ref())
                || KONTRAKTIONEN
                    .iter()
                    .any(|(k, _, _)| *k == w.lower().as_ref()))
    }) {
        return;
    }
    let verb = only_verb(ws);
    let refl = ws.iter().any(|w| {
        matches!(
            w.lower().as_ref(),
            "mich" | "dich" | "sich" | "uns" | "euch" | "mir" | "dir"
        )
    });
    for pi in 1..ws.len().saturating_sub(1) {
        if let Some((gesamt, einfach)) = &verb {
            if vorgaenger_ok(ws, pi) {
                pruefe_kontraktion(ctx, ws, pi, gesamt, einfach);
            }
        }
    }
    for pi in 0..ws.len().saturating_sub(1) {
        let Some(p) = ws.get(pi) else { break };
        if pi == 0
            || p.tb() & TB_PRP == 0
            || !certain_word(p)
            || !ALLE_PRAEP.contains(&p.lower().as_ref())
            || p.first_upper()
        {
            continue;
        }
        if p.an.iter().any(|x| x.tag.starts_with("KON"))
            && !p.an.iter().any(|x| x.tag.starts_with("PRP"))
        {
            continue;
        }
        // Verb als Kopf.
        if let Some((gesamt, einfach)) = &verb {
            if vorgaenger_ok(ws, pi) {
                for lemma in [gesamt.as_str(), einfach.as_str()] {
                    if let Some(e) = FALSCH
                        .iter()
                        .find(|x| x.ty == Typ::Verb && x.lemma == lemma)
                    {
                        if !e.refl || refl {
                            check_praep(ctx, ws, pi, lemma, e);
                        }
                        break;
                    }
                }
            }
        }
        // Adjektiv nach der Gruppe („ist er an Anna verheiratet“): Kopula im Teilsatz, die Gruppe zwischen Kopula und Adjektiv.
        if kopula_im_teilsatz(ws) && vorgaenger_ok(ws, pi) {
            if let Some(obj) = np::np_at(ws, pi + 1)
                .or_else(|| np::np_without_begleiter(ws, pi + 1))
                .or_else(|| nomen_allein(ws, pi + 1))
            {
                if obj.start == pi + 1 {
                    if let Some(h2) = ws.get(obj.end).filter(|h| {
                        certain_word(h)
                            && !h.first_upper()
                            && h.an.iter().any(|x| {
                                x.tag.starts_with("ADJ:")
                                    || x.tag.starts_with("PA2")
                                    || x.tag.starts_with("PA1")
                            })
                    }) {
                        let hl = h2.lower();
                        let lm: String = h2
                            .an
                            .iter()
                            .find(|x| x.tag.starts_with("ADJ:"))
                            .map(|x| x.lemma.to_lowercase())
                            .unwrap_or_else(|| hl.to_string());
                        for kk in [lm.as_str(), hl.as_ref()] {
                            if let Some(e) = FALSCH
                                .iter()
                                .find(|f| f.ty == Typ::Adjektiv && f.lemma == kk)
                            {
                                check_praep(ctx, ws, pi, kk, e);
                                break;
                            }
                        }
                    }
                }
            }
        }
        // Nomen oder Adjektiv als Kopf unmittelbar vor der Präposition; ein lexikalisches Verb im Teilsatz (außer wenigen Stützverben) kann die
        // Präpositionalgruppe regieren („Angst von mir gewichen“).
        let stuetz = verb.as_ref().is_none_or(|(g, _)| {
            matches!(
                g.as_str(),
                "machen"
                    | "bekommen"
                    | "geben"
                    | "zeigen"
                    | "empfinden"
                    | "verspüren"
                    | "fühlen"
                    | "spüren"
            )
        });
        if pi > 0 {
            let Some(h) = ws.get(pi - 1) else { break };
            if !certain_word(h) {
                continue;
            }
            let hl = h.lower();
            if stuetz
                && (h.first_upper() || pi == 1)
                && h.an.iter().any(|x| x.tag.starts_with("SUB:"))
            {
                for x in h.an.iter().filter(|x| x.tag.starts_with("SUB:")) {
                    let lm = x.lemma.to_lowercase();
                    if let Some(e) = FALSCH.iter().find(|f| f.ty == Typ::Nomen && f.lemma == lm) {
                        check_praep(ctx, ws, pi, &lm, e);
                        break;
                    }
                }
            } else if h.an.iter().any(|x| {
                x.tag.starts_with("ADJ:") || x.tag.starts_with("PA2") || x.tag.starts_with("PA1")
            }) {
                let lm: String =
                    h.an.iter()
                        .find(|x| x.tag.starts_with("ADJ:"))
                        .map(|x| x.lemma.to_lowercase())
                        .unwrap_or_else(|| hl.to_string());
                let kandidaten = [lm.as_str(), hl.as_ref()];
                for k in kandidaten {
                    if let Some(e) = FALSCH
                        .iter()
                        .find(|f| f.ty == Typ::Adjektiv && f.lemma == k)
                    {
                        // Prädikativ oder nachgestellt: davor ein Verb (Kopula) oder Adverb, nie ein Artikel oder Nomen.
                        if kopula_before(ws, pi - 1) {
                            check_praep(ctx, ws, pi, k, e);
                        }
                        break;
                    }
                }
            }
        }
    }
}
