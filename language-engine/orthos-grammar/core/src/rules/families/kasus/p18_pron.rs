// W7-GrammatikEngine RK24-P18 PRONOMEN und reflexive Verben (Ziel B). Neue Regeln (append-only, IDs ab KASUS-0054; Tabelle in rules/mod.rs,
// Erklärung in explain.mjs, Metadaten in rules-metadata.mjs):
//  OG-DE-KASUS-0054: Reflexivpronomen fehlt bei einem Verb der Liste Q-S02 (nur reflexiv bzw. nur mit dieser Präposition reflexiv):
//    „Der Zauberer kümmerte nicht um die Warnungen“ → „kümmerte sich nicht um …“. Läuft auch in Rede (ein fehlendes Reflexivum ist keine
//    umgangssprachliche Form, G35/G40).
//  OG-DE-KASUS-0055: ihn, ihm, ihr oder ihnen statt „sich“ direkt nach einem nur reflexiven Verb (weigerte ihn → weigerte sich). Auch in Rede.
//  OG-DE-KASUS-0056: allein stehendes Demonstrativpronomen (dieser, diese, jener …) nach einer Präposition mit festem Kasus, dessen Formen den
//    Kasus nicht tragen („von diese hier“, „für dieser“). Nur Erzähltext (Kasus in Rede ist umgangssprachlich).
//  OG-DE-KASUS-0057: „gibt“ oder „gab“ ohne „es“ nach einer Vorfeldangabe (Präpositionalgruppe oder Adverb) und vor einem Mengenwort im
//    Akkusativ („In den Bergen gibt viele Höhlen“). Befundart E? (Konfidenz 850). Nur Erzähltext (Ellipse in Rede).
// Quelle der Liste Q-S02 (Eigenleistung, Duden-Verbwörterbuch und Duden-Grammatik, Reflexive Verben): siehe valenz-eigen.LIZENZ.md Abschnitt 9.
// Konservativ: Verben mit reflexiver und nicht reflexiver Lesart (erinnern, ärgern, waschen, unterhalten, treffen, anpassen, integrieren,
// freuen, interessieren) stehen nicht in der Liste.
use super::sicher;
use crate::contract::{EditSafety, Replacement};
use crate::rules::tags;
use crate::rules::words::{Wd, TB_PRP};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

pub(crate) const ID_0054: &str = "OG-DE-KASUS-0054";
pub(crate) const ID_0055: &str = "OG-DE-KASUS-0055";
pub(crate) const ID_0056: &str = "OG-DE-KASUS-0056";
pub(crate) const ID_0057: &str = "OG-DE-KASUS-0057";

const KONF_SICHER: u16 = 900;
const KONF_WAHRSCHEINLICH: u16 = 850;

/// Q-S02, Teil A: Verben, die nur mit einer bestimmten Präposition reflexiv gebraucht werden (die Präposition schließt die nicht reflexive
/// Lesart aus). Je Eintrag: Lemma, Präpositionen des Reflexivrahmens.
const REFL_MIT_PP: &[(&str, &[&str])] = &[
    ("bewerben", &["um"]), // sich bewerben um; „ein Produkt bewerben“ (Werbung) hat nie „um“
    ("bedanken", &["bei", "für"]), // nur reflexiv
    ("kümmern", &["um"]),  // sich kümmern um; „das kümmert mich“ hat nie „um“
    ("beschweren", &["über", "bei"]), // sich beschweren über/bei; „etwas beschweren“ (beschweren mit Gewicht) hat nie „über“
    ("auseinandersetzen", &["mit"]),  // sich auseinandersetzen mit
    ("erkundigen", &["nach", "bei"]), // nur reflexiv
    ("verlieben", &["in"]),           // nur reflexiv
    ("sehnen", &["nach"]),            // nur reflexiv
    ("bemühen", &["um"]),             // sich bemühen um; „jmdn. bemühen“ hat nie „um“
    ("schämen", &["für", "vor"]),     // nur reflexiv
    ("entschließen", &["zu"]),        // nur reflexiv
    ("weigern", &["zu"]),             // nur reflexiv
    ("orientieren", &["an", "nach"]), // GRAMMATIK-LUECKEN R1: sich orientieren an/nach; „jmdn. orientieren“ hat nie „an“
];

/// Q-S02, Teil B: nur reflexive Verben ohne Präposition (kein nicht reflexiver Gebrauch im heutigen Standard).
const REFL_OHNE_PP: &[&str] = &[
    "beeilen",
    "ereignen",
    "erkälten",
    "verirren",
    "vergewissern",
    "bücken",
];

/// Q-S02, Teil C: nur reflexive Verben, bei denen ein Pronomen der 3. Person statt „sich“ sicher falsch ist (KASUS-0055).
pub(crate) const NUR_REFLEXIV: &[&str] = &[
    "weigern",
    "bedanken",
    "beeilen",
    "verlieben",
    "erkälten",
    "ereignen",
    "sehnen",
    "verirren",
    "vergewissern",
    "bücken",
    "erkundigen",
    "entschließen",
    "schämen",
];

const REFL_PRONOMEN: &[&str] = &["mich", "dich", "sich", "uns", "euch", "mir", "dir"];
const OBJEKT_PRONOMEN: &[&str] = &["ihn", "ihm", "ihr", "ihnen"];
/// GRAMMATIK-LUECKEN R2: auch „sie“ statt „sich“, aber nur mit einem Subjekt (Nomen oder Pronomen) unmittelbar vor dem Verb („Die Männer weigerten sie“).
const OBJECT_PRONOUNS_WITH_SIE: &[&str] = &["ihn", "ihm", "ihr", "ihnen", "sie"];
pub(crate) const KOPULA_FORMEN: &[&str] = &[
    "bin", "bist", "ist", "sind", "seid", "war", "waren", "warst", "wart", "ward", "wird", "wurde",
    "wurden", "werde", "wirst", "werden", "bleibt", "blieb", "bleiben", "sei", "seien", "wäre",
    "wären", "scheint", "schien", "stand", "lag",
];
pub(crate) const HABEN_FORMEN: &[&str] = &[
    "habe", "hast", "hat", "haben", "habt", "hatte", "hatten", "hattest", "hättest", "hätte",
    "hätten",
];
const HILFS_MODAL: &[&str] = &[
    "kann",
    "kannst",
    "können",
    "könnt",
    "konnte",
    "konnten",
    "könnte",
    "könnten",
    "muss",
    "musst",
    "müssen",
    "müsst",
    "musste",
    "mussten",
    "müsste",
    "müssten",
    "will",
    "willst",
    "wollen",
    "wollt",
    "wollte",
    "wollten",
    "soll",
    "sollst",
    "sollen",
    "sollt",
    "sollte",
    "sollten",
    "darf",
    "darfst",
    "dürfen",
    "dürft",
    "durfte",
    "durften",
    "dürfte",
    "mag",
    "möchte",
    "möchten",
    "möchtest",
    "möchtet",
    "wird",
    "werden",
    "wirst",
    "würde",
    "würden",
    "würdest",
    "lässt",
    "lasse",
];
const UNTERORDNUNG: &[&str] = &[
    "dass", "daß", "weil", "wenn", "als", "ob", "obwohl", "damit", "während", "bevor", "nachdem",
    "sobald", "falls", "sodass", "indem", "da", "bis", "seit", "seitdem", "welcher", "welche",
    "welches", "wo", "wie",
];

/// Verbwörter, die ein Reflexivum verlangen, mit Lesart.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Form {
    Finit,
    Infinitiv,
    Partizip,
}

/// Partizip II (Oberfläche) zu den Verben der Listen; das Lexikon führt als Lemma eines Partizips das Partizip selbst.
pub(crate) const PARTIZIPIEN: &[(&str, &str)] = &[
    ("beworben", "bewerben"),
    ("gekümmert", "kümmern"),
    ("beschwert", "beschweren"),
    ("bedankt", "bedanken"),
    ("beeilt", "beeilen"),
    ("verliebt", "verlieben"),
    ("erkältet", "erkälten"),
    ("ereignet", "ereignen"),
    ("erkundigt", "erkundigen"),
    ("entschlossen", "entschließen"),
    ("geweigert", "weigern"),
    ("gesehnt", "sehnen"),
    ("bemüht", "bemühen"),
    ("geschämt", "schämen"),
    ("verirrt", "verirren"),
    ("vergewissert", "vergewissern"),
    ("gebückt", "bücken"),
    ("auseinandergesetzt", "auseinandersetzen"),
    ("orientiert", "orientieren"),
];

/// Lemma-Lesarten des Wortes aus `liste`: (Lemma, Form). Finite Lesart hat Vorrang; Infinitiv und Partizip II nur ohne finite Lesart gleicher Form.
pub(crate) fn lesarten<'a>(w: &Wd, liste: impl Fn(&str) -> bool + 'a) -> Vec<(String, Form)> {
    let mut out: Vec<(String, Form)> = Vec::new();
    for a in
        w.an.iter()
            .filter(|a| a.tag.starts_with("VER:") || a.tag.starts_with("PA2"))
    {
        let l = a.lemma.to_lowercase();
        if !liste(&l) {
            continue;
        }
        let f = if tags::finite(&a.tag).is_some() {
            Form::Finit
        } else if tags::ver_inf(&a.tag) {
            Form::Infinitiv
        } else if a.tag.starts_with("PA2") {
            Form::Partizip
        } else {
            continue;
        };
        if !out.contains(&(l.clone(), f)) {
            out.push((l, f));
        }
    }
    // Partizip II: das Lexikon führt als Lemma das Partizip selbst, daher die Zuordnung über die Oberfläche.
    if w.an.iter().any(|a| a.tag.starts_with("PA2")) {
        if let Some((_, l)) = PARTIZIPIEN.iter().find(|(p, _)| *p == w.lower().as_ref()) {
            if liste(l) && !out.contains(&(l.to_string(), Form::Partizip)) {
                out.push((l.to_string(), Form::Partizip));
            }
        }
    }
    out
}

pub(crate) fn lw<'a>(w: &'a Wd) -> std::borrow::Cow<'a, str> {
    w.lower()
}

/// Subjektpronomen unmittelbar vor dem Verb (oder mit einem Adverb dazwischen) bestimmt das Reflexivpronomen.
fn reflexiv_zu(ws: &[Wd], i: usize) -> &'static str {
    for k in (i.saturating_sub(2)..i).rev() {
        match lw(&ws[k]).as_ref() {
            "ich" => return "mich",
            "du" => return "dich",
            "wir" => return "uns",
            "ihr" => return "euch",
            _ => {}
        }
    }
    "sich"
}

fn nebensatz(ws: &[Wd]) -> bool {
    ws.first()
        .is_some_and(|w| UNTERORDNUNG.contains(&lw(w).as_ref()))
}

/// OG-DE-KASUS-0054.
fn reflexiv_fehlt(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0054) else {
        return;
    };
    if ws.len() < 2 {
        return;
    }
    // Ein Reflexiv- oder Objektpronomen im Teilsatz (auch „uns“, „mir“): keine Meldung.
    if ws.iter().any(|w| {
        REFL_PRONOMEN.contains(&lw(w).as_ref())
            || (OBJEKT_PRONOMEN.contains(&lw(w).as_ref()) && !w.first_upper())
    }) {
        return;
    }
    let kopula = ws.iter().any(|w| KOPULA_FORMEN.contains(&lw(w).as_ref()));
    let haben = ws.iter().any(|w| HABEN_FORMEN.contains(&lw(w).as_ref()));
    let hilfs = ws.iter().any(|w| HILFS_MODAL.contains(&lw(w).as_ref()));
    for (i, w) in ws.iter().enumerate() {
        if !sicher(w) || (w.first_upper() && i > 0) {
            continue;
        }
        let ls = lesarten(w, |l| {
            REFL_MIT_PP.iter().any(|(x, _)| *x == l) || REFL_OHNE_PP.contains(&l)
        });
        if ls.is_empty() {
            continue;
        }
        let has_pa2 = w.an.iter().any(|a| a.tag.starts_with("PA2"));
        let hat_pa2_prd = w.an.iter().any(|a| a.tag.starts_with("PA2:PRD"));
        for (lemma, form) in ls {
            let ok = match form {
                // Formen, die zugleich Partizip II sind (verliebt, bedankt, bemüht, erkältet), können adjektivisch stehen („verliebt in …“): nur als Perfekt mit haben.
                Form::Finit => !hat_pa2_prd,
                Form::Infinitiv => hilfs,
                Form::Partizip => haben && !kopula,
            };
            if !ok || (i == 0 && has_pa2) {
                continue;
            }
            // Präposition des Reflexivrahmens nach dem Verb (Verben ohne Präposition: nicht nötig).
            if let Some((_, preps)) = REFL_MIT_PP.iter().find(|(x, _)| *x == lemma.as_str()) {
                // GRAMMATIK-LUECKEN R1: beim Partizip (Perfekt) steht die Präposition auch vor dem Verb („haben um die Kinder gekümmert“).
                let search_from = if form == Form::Partizip { 0 } else { i + 1 };
                let hit = ws
                    .iter()
                    .enumerate()
                    .skip(search_from)
                    .filter(|(k, _)| *k != i)
                    .any(|(k, p)| {
                        let pl = lw(p);
                        preps.contains(&pl.as_ref())
                            && (pl == "zu" || p.tb() & TB_PRP != 0)
                            && !(pl == "um" && ws.get(k + 1).is_some_and(|n| lw(n) == "zu"))
                    });
                if !hit {
                    continue;
                }
            }
            let pron = reflexiv_zu(ws, i);
            let v2 = form == Form::Finit && !(has_pa2 && haben) && !nebensatz(ws) && i <= 2;
            let a = if v2 {
                format!("{} {}", w.text, pron)
            } else {
                format!("{} {}", pron, w.text)
            };
            let b = if v2 {
                format!("{} {}", pron, w.text)
            } else {
                format!("{} {}", w.text, pron)
            };
            ctx.push(Finding {
                rule: regel,
                start: w.start,
                end: w.end,
                insertion: NO_INSERTION,
                related: Vec::new(),
                repl: vec![
                    Replacement {
                        value: a,
                        safety: EditSafety::SuggestOnly,
                    },
                    Replacement {
                        value: b,
                        safety: EditSafety::SuggestOnly,
                    },
                ],
                konfidenz: KONF_SICHER,
                evidence: vec![
                    ev("verb", &lemma),
                    ev("anchor", w.text),
                    ev("expected", pron),
                    ev("structure", "reflexiv-fehlt"),
                ],
            });
            break;
        }
    }
}

/// OG-DE-KASUS-0055.
fn pronomen_instead_sich(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0055) else {
        return;
    };
    if ws.len() < 2 || ws.iter().any(|w| lw(w) == "sich") {
        return;
    }
    for i in 0..ws.len().saturating_sub(1) {
        let v = &ws[i];
        let p = &ws[i + 1];
        if !sicher(v)
            || !sicher(p)
            || p.first_upper()
            || !OBJECT_PRONOUNS_WITH_SIE.contains(&lw(p).as_ref())
        {
            continue;
        }
        // „sie“ ist zugleich Subjekt: nur wenn unmittelbar vor dem Verb ein anderes Subjekt steht (Nomen oder Personalpronomen der 3. Person).
        if lw(p) == "sie"
            && !(i > 0
                && (ws[i - 1]
                    .an
                    .iter()
                    .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("EIG:"))
                    && ws[i - 1].first_upper()
                    || matches!(lw(&ws[i - 1]).as_ref(), "er" | "es" | "man")))
        {
            continue;
        }
        // Finite Form eines nur reflexiven Verbs; Subjekt nicht ich, du, wir (andere Fehlerart).
        let ls = lesarten(v, |l| NUR_REFLEXIV.contains(&l));
        let Some((lemma, _)) = ls.iter().find(|(_, f)| *f == Form::Finit) else {
            continue;
        };
        if v.an.iter().any(|a| a.tag.starts_with("PA2"))
            && ws.iter().any(|w| KOPULA_FORMEN.contains(&lw(w).as_ref()))
        {
            continue;
        }
        if i > 0 && matches!(lw(&ws[i - 1]).as_ref(), "ich" | "du" | "wir") {
            continue;
        }
        // „ihr“ als Possessivbegleiter vor einem Nomen: andere Lesart.
        if lw(p) == "ihr"
            && ws.get(i + 2).is_some_and(|n| {
                n.an.iter()
                    .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("ADJ:"))
            })
        {
            continue;
        }
        ctx.push(Finding {
            rule: regel,
            start: p.start,
            end: p.end,
            insertion: NO_INSERTION,
            related: vec![(v.start, v.end)],
            repl: vec![Replacement {
                value: "sich".to_string(),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_SICHER,
            evidence: vec![
                ev("verb", lemma),
                ev("anchor", p.text),
                ev("expected", "sich"),
                ev("structure", "pronomen-statt-sich"),
            ],
        });
    }
}

/// Präpositionen mit festem Dativ bzw. Akkusativ (nur eindeutige Fälle).
const DAT_PRAEP: &[&str] = &[
    "mit",
    "von",
    "bei",
    "aus",
    "nach",
    "zu",
    "seit",
    "außer",
    "gegenüber",
];
// „um“ und „ohne“ fehlen mit Absicht: sie leiten zu-Infinitive ein („um jenem dort … zu geben“).
const AKK_PRAEP: &[&str] = &["für", "durch", "gegen"];

/// Formen des Demonstrativpronomens im verlangten Kasus (Stamm dies/jen).
fn the_forms(stem: &str, dativ: bool) -> Vec<String> {
    if dativ {
        vec![
            format!("{stem}em"),
            format!("{stem}er"),
            format!("{stem}en"),
        ]
    } else {
        vec![format!("{stem}en"), format!("{stem}e"), format!("{stem}es")]
    }
}

/// OG-DE-KASUS-0056.
fn demonstrativ_allein(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0056) else {
        return;
    };
    for k in 0..ws.len().saturating_sub(1) {
        let p = &ws[k];
        let d = &ws[k + 1];
        let pl = lw(p);
        let dativ = DAT_PRAEP.contains(&pl.as_ref());
        if !(dativ || AKK_PRAEP.contains(&pl.as_ref()))
            || p.tb() & TB_PRP == 0
            || !sicher(p)
            || !sicher(d)
            || d.first_upper()
        {
            continue;
        }
        let dl = lw(d);
        let stamm = if dl.starts_with("dies") {
            "dies"
        } else if dl.starts_with("jen") {
            "jen"
        } else {
            continue;
        };
        if !matches!(
            dl.as_ref(),
            "dieser"
                | "diese"
                | "dieses"
                | "diesen"
                | "diesem"
                | "jener"
                | "jene"
                | "jenes"
                | "jenen"
                | "jenem"
        ) {
            continue;
        }
        // Allein stehend: danach kein Nomen, Adjektiv, Zahl oder weiteres Pronomen/Begleiter (sonst gehört das Wort zu einer Nominalgruppe).
        if let Some(n) = ws.get(k + 2) {
            if n.number
                || n.an.iter().any(|a| {
                    a.tag.starts_with("SUB:")
                        || a.tag.starts_with("ADJ:")
                        || a.tag.starts_with("ART:")
                        || a.tag.starts_with("PRO:")
                        || a.tag.starts_with("ZAL")
                }) && !n.an.iter().any(|a| {
                    a.tag.starts_with("ADV")
                        || a.tag.starts_with("KON")
                        || a.tag.starts_with("PRP")
                        || a.tag.starts_with("VER:")
                })
            {
                continue;
            }
        }
        // Kasus der Form des Pronomens: trägt eine Lesart den verlangten Kasus, keine Meldung.
        let mark = if dativ { ":DAT:" } else { ":AKK:" };
        if d.an.iter().any(|a| {
            (a.tag.starts_with("PRO:DEM") || a.tag.starts_with("ART:")) && a.tag.contains(mark)
        }) {
            continue;
        }
        if !d
            .an
            .iter()
            .any(|a| a.tag.starts_with("PRO:DEM") || a.tag.starts_with("ART:"))
        {
            continue;
        }
        let repl: Vec<Replacement> = the_forms(stamm, dativ)
            .into_iter()
            .map(|value| Replacement {
                value,
                safety: EditSafety::SuggestOnly,
            })
            .collect();
        ctx.push(Finding {
            rule: regel,
            start: d.start,
            end: d.end,
            insertion: NO_INSERTION,
            related: vec![(p.start, p.end)],
            repl,
            konfidenz: KONF_SICHER,
            evidence: vec![
                ev("conjunction", p.text),
                ev("anchor", d.text),
                ev("expected", &the_forms(stamm, dativ)[0]),
                ev(
                    "structure",
                    if dativ {
                        "demonstrativ-dativ"
                    } else {
                        "demonstrativ-akkusativ"
                    },
                ),
            ],
        });
    }
}

const MENGENWORT: &[&str] = &[
    "viele",
    "vieles",
    "keine",
    "keinen",
    "kein",
    "einen",
    "ein",
    "eine",
    "genug",
    "kaum",
    "wenig",
    "wenige",
    "einige",
    "mehrere",
    "zahlreiche",
];
const VORFELD_ADVERB: &[&str] = &[
    "hier", "dort", "leider", "heute", "gestern", "dann", "da", "draußen", "drinnen", "oben",
    "unten", "überall", "manchmal", "zurzeit",
];

/// OG-DE-KASUS-0057.
fn gibt_without_es(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(ID_0057) else {
        return;
    };
    if ws.len() < 3
        || ws.iter().any(|w| {
            matches!(
                lw(w).as_ref(),
                "es" | "man" | "er" | "sie" | "wir" | "ich" | "du" | "ihr"
            )
        })
        || ws.iter().any(|w| {
            w.an.iter().any(|a| &*a.tag == "ZUS") && !w.an.iter().any(|a| a.tag.starts_with("PRP"))
        })
    {
        return;
    }
    for i in 1..ws.len().saturating_sub(1) {
        let g = &ws[i];
        if !matches!(lw(g).as_ref(), "gibt" | "gab")
            || !sicher(g)
            || !MENGENWORT.contains(&lw(&ws[i + 1]).as_ref())
        {
            continue;
        }
        let before = &ws[..i];
        // Vorfeld: ein Adverb der Liste oder eine Präpositionalgruppe (Präposition, Begleiter, Adjektive, Nomen); kein weiteres Subjekt.
        let adverb = before.len() == 1 && VORFELD_ADVERB.contains(&lw(&before[0]).as_ref());
        let pp = before.first().is_some_and(|f| f.tb() & TB_PRP != 0)
            && before.iter().skip(1).all(|x| {
                x.number
                    || x.first_upper()
                    || x.an.iter().any(|a| {
                        a.tag.starts_with("ART:")
                            || a.tag.starts_with("ADJ:")
                            || a.tag.starts_with("SUB:")
                            || a.tag.starts_with("EIG:")
                            || a.tag.starts_with("PRP")
                            || a.tag.starts_with("PRO:POS")
                            || a.tag.starts_with("PRO:DEM")
                            || a.tag.starts_with("PRO:IND")
                            || a.tag.starts_with("ZAL")
                    })
            })
            && before.last().is_some_and(|l| {
                l.first_upper()
                    || l.an
                        .iter()
                        .any(|a| a.tag.starts_with("SUB:") || a.tag.starts_with("ADJ:"))
            });
        let adverb_leider = before.len() == 1 && lw(&before[0]) == "leider";
        if !(adverb || pp || adverb_leider) {
            continue;
        }
        let es = if g.first_upper() {
            "Es gibt"
        } else {
            "es gibt"
        };
        ctx.push(Finding {
            rule: regel,
            start: g.start,
            end: g.end,
            insertion: NO_INSERTION,
            related: Vec::new(),
            repl: vec![Replacement {
                value: format!("{} {}", g.text, "es"),
                safety: EditSafety::SingleToken,
            }],
            konfidenz: KONF_WAHRSCHEINLICH,
            evidence: vec![
                ev("anchor", g.text),
                ev("expected", es),
                ev("structure", "gibt-ohne-es"),
            ],
        });
    }
}

/// Aufruf für Erzähltext-Teilsätze.
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    reflexiv_fehlt(ctx, ws);
    pronomen_instead_sich(ctx, ws);
    demonstrativ_allein(ctx, ws);
    gibt_without_es(ctx, ws);
}

/// Aufruf für Rede-Teilsätze (Modus PA): nur die Reflexivregeln.
pub fn check_rede(ctx: &mut Ctx, ws: &[Wd]) {
    reflexiv_fehlt(ctx, ws);
    pronomen_instead_sich(ctx, ws);
}
