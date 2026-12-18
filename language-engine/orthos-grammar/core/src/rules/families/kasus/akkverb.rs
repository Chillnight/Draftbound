// W7-GrammatikEngine: Regel OG-DE-KASUS-0002 (Dativobjekt statt Akkusativ nach einem Akkusativverb), vorbehaltlich C0.
// Auslöser: eindeutig finites Verb aus listen::AKK_VERBEN (nur OA-Verben), Subjekt vor dem Verb mit passender Person und
// Zahl, danach nur Adverbien, dann eine Phrase, deren Kasusmenge genau {Dativ} ist (Nominativlesart durch das Subjekt
// ausgeschlossen). Konservativ: kein Befund bei Verbpartikel im Teilsatz (lädt … ein, sieht … zu), bei weiterer
// Akkusativphrase danach (Doppelobjekt), bei Redewendung und bei Mehrdeutigkeit des Kasus (z. B. „euch“).
// Konfidenz (Tausendstel): 900 Phrase mit Determinativ und verlässlichem Genus (Topfen-Regel); 880 Pronomen oder Nomen ohne
// verlässliches Genus. Ersatz: Akkusativform per Synthese.
// A comparison phrase („wie ein Fisch“) is not the object slot of either rule of this file: it is silent when its case fits
// a possible antecedent (vergleich.rs). OG-DE-KASUS-0027 (version 4) therefore never reports a comparison phrase, because
// its nominative always fits the subject.
// Komplexität je Teilsatz: O(w * (Fenster 6 + Analysen 64)) mit w Wörtern.
use super::listen;
use super::np::{self, Kasus};
use crate::contract::{EditSafety, Replacement};
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Nach der Phrase steht eine weitere Akkusativphrase (Doppelobjekt) im Teilsatz.
fn akk_afterwards(ws: &[Wd], from: usize) -> bool {
    let mut pp = false;
    for x in from..ws.len() {
        let Some(w) = ws.get(x) else { break };
        if w.an.iter().any(|a| a.tag.starts_with("PRP")) {
            pp = true;
            continue;
        }
        if np::has_akk_lesart(w) && !pp {
            return true;
        }
        if !np::nominal_word(w) {
            pp = false;
        }
    }
    false
}

/// Kleinschreibung des Wortes ist gleich `ziel` (zeichenweise, ohne Allokation). Für Ziele ohne Σ gilt
/// `wort.to_lowercase() == ziel` genau dann, weil die Σ-Sonderregel nur σ oder ς erzeugt.
fn kleinschreibung_is(word: &str, target: &str) -> bool {
    word.chars().flat_map(char::to_lowercase).eq(target.chars())
}

/// Befundpfad: Akkusativverb mit Dativphrase als einzigem Objekt.
pub fn check(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(super::ID_KASUS_0002) else {
        return;
    };
    // Verbpartikel im Teilsatz verändert die Rektion (z. B. „lädt ... ein“, „sieht ... zu“): keine Meldung.
    if ws
        .iter()
        .any(|w| w.an.iter().any(|a| a.tag.starts_with("ZUS")))
    {
        return;
    }
    // Heuristisch (kein Normbeleg im Auszug): „ähnlich“ oder „gleich“ im Teilsatz kennzeichnet die feste Verbindung
    // „jemandem ähnlich sehen“ mit Dativobjekt; dann keine Meldung.
    // M5-A4: Kleinschreibung zeichenweise ohne Allokation (siehe kleinschreibung_ist). Das Ergebnis ist unverändert.
    if ws
        .iter()
        .any(|w| kleinschreibung_is(w.text, "ähnlich") || kleinschreibung_is(w.text, "gleich"))
    {
        return;
    }
    for (k, verb) in ws.iter().enumerate() {
        if (k == 0 && verb.first_upper()) || !listen::finit_in(ws, k, listen::AKK_VERBEN) {
            continue;
        }
        let mut j = k + 1;
        while ws.get(j).is_some_and(super::is_adverb) {
            j += 1;
        }
        let Some(obj) = np::np_at(ws, j) else {
            continue;
        };
        if super::verb_after(ws, obj.end)
            || np::idiom(ws, &obj)
            || akk_afterwards(ws, obj.end)
            || super::vergleich::fits_antecedent(ws, &obj)
        {
            continue;
        }
        let numerus = np::verb_numerus(verb);
        if numerus.is_empty()
            || !np::subjekt_before(ws, k, &numerus, &obj)
            || np::postverbal_subjektkandidat(ws, &obj, &numerus, np::Kasus::Akk)
        {
            continue;
        }
        let ls = np::lesarten(ws, &obj);
        // Ein Akkusativverb regiert kein Genitivobjekt: eine Genitivlesart („der Frau“) ist für dieses Verb nicht möglich.
        let ls_without_gen: Vec<np::Lesart> = ls
            .iter()
            .copied()
            .filter(|l| l.kasus != Kasus::Gen)
            .collect();
        let nom = np::nom_blockiert(ws, &obj);
        let (set, _removed) = np::kasus_set(&ls_without_gen, nom);
        if set.len() != 1 || set.first() != Some(&Kasus::Dat) {
            continue;
        }
        let dat: Vec<np::Lesart> = ls
            .iter()
            .copied()
            .filter(|l| l.kasus == Kasus::Dat)
            .collect();
        let (Some(erstes), Some(letztes)) = (ws.get(obj.start), ws.get(obj.end.saturating_sub(1)))
        else {
            continue;
        };
        let anker = ctx
            .text
            .get(erstes.start as usize..letztes.end as usize)
            .unwrap_or("")
            .to_string();
        let mut replacement = np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &dat, "AKK");
        let wort = ws.get(obj.start).map_or("", |w| w.text);
        // GLP4-011 (Runde 2): Ersatz eines Dativpronomens ohne Synthese aus der festen Pronomentabelle (ihm → ihn, mir → mich, dir → dich).
        if replacement.is_empty() && obj.pron && obj.end == obj.start + 1 {
            replacement.extend(
                super::sicher::pronomen_replacement(wort, false)
                    .iter()
                    .map(|f| f.to_string()),
            );
        }
        let erster = replacement.first().map_or("", |s| s.as_str());
        let certainty = if obj.end - obj.start > 1 {
            EditSafety::MultiToken
        } else {
            EditSafety::SingleToken
        };
        // GLP4-011 (Runde 2): sicher, wenn die Objektstelle genau ein Dativpronomen ohne Nominativlesart (ihm, mir, dir) ist und kein
        // zweites Objekt im Teilsatz folgt (akk_danach oben). Ein Dativpronomen mit Akkusativobjekt danach ist Dativus commodi und
        // bleibt ausgeschlossen. Rest (Dativus commodi möglich, Genus unsicher): 880, Kennung GLP4-011 bleibt bestehen.
        let single_dativ = obj.pron
            && obj.end == obj.start + 1
            && matches!(wort, "ihm" | "mir" | "dir")
            && !replacement.is_empty();
        let confidence = if single_dativ || (!obj.pron && np::genus_verlaesslich(ws, &obj)) {
            900
        } else {
            880
        };
        let evidence = vec![
            ev("verb", verb.text),
            ev("anchor", &anker),
            ev("expected", erster),
        ];
        let repl: Vec<Replacement> = replacement
            .iter()
            .map(|v| Replacement {
                value: v.clone(),
                safety: certainty,
            })
            .collect();
        ctx.push(Finding {
            rule: regel,
            start: erstes.start,
            end: letztes.end,
            insertion: NO_INSERTION,
            related: vec![(verb.start, verb.end)],
            repl,
            konfidenz: confidence,
            evidence,
        });
    }
}

/// Paket 16 (Ziel B): Verben mit Akkusativobjekt, nach denen eine Nominalphrase, die nur im Nominativ lesbar ist, nicht stehen kann
/// („Ich habe ein Hund“ → „einen Hund“). Nur Verben, die ein Akkusativobjekt regieren und kein Prädikativ im Nominativ (keine Kopula).
/// Beleg der Rektion: Q-G02 DEUGRA S. 42 bis 48 (OA-Verben, wie listen::AKK_VERBEN) sowie die Grundverben haben, brauchen, suchen,
/// kaufen, besuchen, bekommen, mögen, lieben, vermissen (Akkusativobjekt, DEUGRA S. 41 bis 47 und Duden-Grammatik, Rektion).
static NOM_OBJEKT_VERBEN: &[&str] = &[
    // Paket 17: nach Bytes sortiert (Binärsuche in listen::has); neu seit Paket 17: bestellen, bezahlen, bringen, buchen, mieten, nehmen, verkaufen, vermieten.
    "bekommen",
    "bestellen",
    "besuchen",
    "bezahlen",
    "brauchen",
    "bringen",
    "buchen",
    "essen",
    "finden",
    "haben",
    "kaufen",
    "kennen",
    "lesen",
    "lieben",
    "mieten",
    "mögen",
    "nehmen",
    "sehen",
    "suchen",
    "trinken",
    "verkaufen",
    "vermieten",
    "vermissen",
];

/// Paket 17: Infinitive (Kleinschreibung der Grundform) transitiver Verben nach einem Modalverb („Du musst ein Bikini mitbringen“, „ich will
/// auch ein Hund haben“). Wie NOM_OBJEKT_VERBEN, zusätzlich mitbringen.
static NOM_OBJEKT_INFINITIVE: &[&str] = &[
    "bekommen",
    "besuchen",
    "brauchen",
    "essen",
    "finden",
    "haben",
    "kaufen",
    "kennen",
    "lesen",
    "mögen",
    "sehen",
    "suchen",
    "trinken",
    "vermissen",
    "bestellen",
    "bezahlen",
    "bringen",
    "buchen",
    "mieten",
    "mitbringen",
    "nehmen",
    "verkaufen",
    "vermieten",
];

/// Nach der Objektphrase folgt nichts, was ein zweites Prädikat oder einen neuen Teilsatz anzeigt: kein finites Verb, kein Infinitiv
/// (Prädikativ „… ein Arzt werden“), höchstens Partizipien II („Ich habe ein Hund gesehen“).
fn rest_ohne_zweites_praedikat(ws: &[Wd], ab: usize) -> bool {
    // Ein Wort mit Funktionswortlesart (Artikel „eine“, „einen“, Pronomen, Präposition, Konjunktion, Adverb) ist kein sicheres Verb.
    let funktionswort = |x: &Wd| {
        x.an.iter().any(|a| {
            ["ART", "PRO", "PRP", "KON", "ADV", "NEG"]
                .iter()
                .any(|p| a.tag.starts_with(p))
        })
    };
    for x in ws.get(ab..).unwrap_or(&[]) {
        // Paket 17: Lernertexte ohne Satzzeichen. Eine nebenordnende Konjunktion („… ein Hund aber …“) oder ein großgeschriebenes
        // Pronomen oder ein großgeschriebener Artikel mitten im Satz („… dein Brief gelesen Ich will …“) beginnt einen neuen Satz;
        // was danach steht, gehört nicht mehr zum Teilsatz der Objektphrase.
        if x.tb() & crate::rules::words::TB_KON != 0
            && matches!(
                x.lower().as_ref(),
                "aber" | "und" | "oder" | "denn" | "sondern" | "doch"
            )
        {
            return true;
        }
        if x.first_upper()
            && (x
                .an
                .iter()
                .any(|a| a.tag.starts_with("PRO:PER") || a.tag.starts_with("ART"))
                || matches!(
                    x.lower().as_ref(),
                    "ich" | "du" | "er" | "sie" | "es" | "wir" | "ihr"
                ))
        {
            return true;
        }
        // Paket 17: Prädikativ mit Kopula („Ich möchte ein Arzt sein“): der Infinitiv von sein, werden oder bleiben ist ein zweites Prädikat, auch wenn das
        // Wort (sein) eine Possessivlesart hat.
        if !x.first_upper() && matches!(x.lower().as_ref(), "sein" | "werden" | "bleiben") {
            return false;
        }
        let ok = x.first_upper()
            || funktionswort(x)
            || (!x.any_finite()
                && !x.an.iter().any(|a| {
                    a.tag.starts_with("VER:INF")
                        || a.tag.starts_with("VER:AUX:INF")
                        || a.tag.starts_with("VER:MOD:INF")
                }));
        if !ok {
            return false;
        }
    }
    true
}

/// Unmittelbar vor dem Verb an Index `k` steht ein eindeutiges Nominativsubjekt: ein Personalpronomen der Liste oder eine
/// Nominalphrase (Determinativ, Adjektive, Nomen) mit ausschließlich Nominativlesarten.
fn unambiguous_subjekt_before_verb(ws: &[Wd], k: usize) -> bool {
    let Some(v) = k.checked_sub(1).and_then(|i| ws.get(i)) else {
        return false;
    };
    if matches!(v.lower().as_ref(), "ich" | "du" | "er" | "wir" | "ihr")
        && v.an.iter().any(|a| a.tag.starts_with("PRO:PER:NOM"))
    {
        return true;
    }
    for s in (k.saturating_sub(4)..k).rev() {
        if let Some(n) = np::np_at(ws, s) {
            if !n.pron && n.end == k {
                let ls = np::lesarten(ws, &n);
                return !ls.is_empty() && ls.iter().all(|l| l.kasus == Kasus::Nom);
            }
        }
    }
    false
}

/// Paket 17: finites Modalverb (VER:MOD, finit) an Index k.
fn finites_modalverb(w: &Wd) -> bool {
    !w.first_upper()
        && w.an
            .iter()
            .any(|a| a.tag.starts_with("VER:MOD:") && crate::rules::tags::finite(&a.tag).is_some())
}

/// Paket 17: Index des Wortes nach der Objektphrase, die auf das Verb an Index k folgt (Adverbien übersprungen); gleich dem Phrasenende oder usize::MAX.
fn lists_obj_end(ws: &[Wd], k: usize) -> usize {
    let mut j = k + 1;
    while ws.get(j).is_some_and(super::is_adverb) {
        j += 1;
    }
    np::np_at(ws, j)
        .filter(|o| !o.pron && o.start == j)
        .map_or(usize::MAX, |o| o.end)
}

/// Paket 17: Infinitiv eines transitiven Verbs aus NOM_OBJEKT_INFINITIVE an Index k (eindeutig kleingeschriebener Infinitiv).
fn lists_infinitiv(w: &Wd) -> bool {
    !w.first_upper()
        && w.an.iter().any(|a| {
            (a.tag.starts_with("VER:INF") && !a.tag.starts_with("VER:INF:ZU"))
                && NOM_OBJEKT_INFINITIVE.contains(&&*a.lemma)
        })
}

/// Paket 18 (A6+): Das finite Verb an Index k hat in der Valenzliste (sicher) einen Rahmen mit Akkusativobjekt und keinen Rahmen mit
/// Dativ, Genitiv, Prädikativ oder Verbinfinitiv als Pflichtteil (Akkusativrahmen, kein Prädikativrahmen; ein fakultativer Dativ stört nicht). Alle finiten Lesarten haben dasselbe Lemma.
fn akk_verb_valenz(ws: &[Wd], k: usize) -> bool {
    let Some(w) = ws.get(k) else { return false };
    if !super::listen::finit_word(ws, k) {
        return false;
    }
    let mut lemma: Option<&str> = None;
    for a in
        w.an.iter()
            .filter(|a| crate::rules::tags::finite(&a.tag).is_some() && !a.lemma.contains(' '))
    {
        match lemma {
            None => lemma = Some(&a.lemma),
            Some(l) if l == &*a.lemma => {}
            _ => return false,
        }
    }
    let Some(l) = lemma else { return false };
    let Ok(i) = super::valenz::VERBEN.binary_search_by(|e| e.lemma.cmp(l)) else {
        return false;
    };
    let Some(e) = super::valenz::VERBEN.get(i) else {
        return false;
    };
    e.sicher
        && e.norm
        && e.rahmen.iter().any(|r| {
            r.split_once('|')
                .map_or(*r, |(p, _)| p)
                .split(',')
                .any(|t| t == "akk")
        })
        && !e.rahmen.iter().any(|r| {
            r.split_once('|')
                .map_or(*r, |(p, _)| p)
                .split(',')
                .any(|t| matches!(t, "dat" | "gen" | "präd" | "vinf"))
        })
}

/// Befundpfad OG-DE-KASUS-0027 (Paket 16): Akkusativverb mit Subjekt davor, danach eine Phrase, die in allen Lesarten Nominativ ist.
pub fn check_nominativ(ctx: &mut Ctx, ws: &[Wd]) {
    let Some(regel) = rule_index(super::ID_KASUS_0027) else {
        return;
    };
    // Eine abgetrennte Verbpartikel am Ende des Teilsatzes („Ich lade dich ein“, „Ich sehe ihn mir an“) verändert die Rektion.
    if ws
        .last()
        .is_some_and(|w| !w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("ZUS")))
    {
        return;
    }
    for (k, verb) in ws.iter().enumerate() {
        // Paket 17: auch Modalverb + Objekt + Infinitiv eines transitiven Verbs („Du musst ein Bikini mitbringen“).
        let direct =
            k > 0 && (listen::finit_in(ws, k, NOM_OBJEKT_VERBEN) || akk_verb_valenz(ws, k));
        let modal = k > 0
            && finites_modalverb(verb)
            && (!direct || ws.get(lists_obj_end(ws, k)).is_some_and(lists_infinitiv));
        if k == 0 || (!direct && !modal) {
            continue;
        }
        let mut j = k + 1;
        while ws.get(j).is_some_and(super::is_adverb) {
            j += 1;
        }
        let Some(obj) = np::np_at(ws, j) else {
            continue;
        };
        if obj.pron || obj.start != j || super::vergleich::fits_antecedent(ws, &obj) {
            continue;
        }
        if modal && !ws.get(obj.end).is_some_and(lists_infinitiv) {
            continue;
        }
        let numerus = np::verb_numerus(verb);
        if numerus.is_empty() || !np::subjekt_before(ws, k, &numerus, &obj) {
            continue;
        }
        // Das Subjekt steht unmittelbar vor dem Verb und ist eindeutig Nominativ: ein Personalpronomen (ich, du, er, wir, ihr) oder
        // eine Nominalphrase, die nur als Nominativ lesbar ist. Eine Phrase, die auch Akkusativ sein kann („Die Bemerkung hatte mein
        // Freund …“), kann ein Vorfeldobjekt sein; dann ist die Phrase nach dem Verb das Subjekt.
        if !unambiguous_subjekt_before_verb(ws, k) {
            continue;
        }
        if np::idiom(ws, &obj) || np::zeitangabe(ws, &obj) {
            continue;
        }
        // Nach der Phrase kein zweites Prädikat (Teilsatzgrenze ohne Komma, Prädikativ mit Infinitiv).
        if !rest_ohne_zweites_praedikat(ws, if modal { obj.end + 1 } else { obj.end }) {
            continue;
        }
        let ls = np::lesarten(ws, &obj);
        if ls.is_empty() || ls.iter().any(|l| l.kasus != Kasus::Nom) {
            continue;
        }
        // Das Nomen im Kopf der Phrase kennt eine Akkusativlesart (Lexikon vollständig); sonst ist die Form unsicher.
        let Some(head) = ws.get(obj.end.saturating_sub(1)) else {
            continue;
        };
        if !head
            .an
            .iter()
            .any(|a| np::is_nomen(&a.tag) && a.tag.contains(":AKK:"))
        {
            continue;
        }
        let (Some(erstes), Some(letztes)) = (ws.get(obj.start), ws.get(obj.end.saturating_sub(1)))
        else {
            continue;
        };
        let anker = ctx
            .text
            .get(erstes.start as usize..letztes.end as usize)
            .unwrap_or("")
            .to_string();
        let ersatz = np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &ls, "AKK");
        if ersatz.is_empty() {
            continue;
        }
        let erster = ersatz.first().map_or("", |s| s.as_str()).to_string();
        let konfidenz = if np::genus_verlaesslich(ws, &obj) {
            900
        } else {
            880
        };
        let evidence = vec![
            ev("verb", verb.text),
            ev("anchor", &anker),
            ev("expected", &erster),
        ];
        let repl: Vec<Replacement> = ersatz
            .iter()
            .map(|v| Replacement {
                value: v.clone(),
                safety: EditSafety::MultiToken,
            })
            .collect();
        ctx.push(Finding {
            rule: regel,
            start: erstes.start,
            end: letztes.end,
            insertion: NO_INSERTION,
            related: vec![(verb.start, verb.end)],
            repl,
            konfidenz,
            evidence,
        });
    }
}
