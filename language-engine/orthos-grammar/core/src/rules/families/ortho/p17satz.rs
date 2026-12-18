// W7-GrammatikEngine RK24-P17 SATZBAU (RK24-P17-SATZBAU-LEITFADEN, Stufe B), vorbehaltlich C0. Nachgebaut mit eigenen Regeln (G36).
// Tippfehler- und Überarbeitungsreste im Satzbau, jeweils als enges Konstrukt über Lesarten und Nachbarschaft (keine Wortausnahmen):
//   OG-DE-STELLUNG-0020 (E): Vorfeld (Adverb oder Präposition + Nomen) + Subjekt-NP + finites Verb („Am Morgen der Zwerg verließ“).
//   OG-DE-STELLUNG-0021 (E): Subjekt-NP + Zeitadverb + finites Verb am Satzanfang („Der Mann plötzlich rannte“).
//   OG-DE-VERB-0070 (E): trennbares Verb mit angefügtem Präfix in Verbzweitstellung („Die Karawane ankommt“).
//   OG-DE-VERB-0071 (E): Modalverb + zu-Infinitiv ohne weiteres Verb („Wir müssen jetzt zu gehen“).
//   OG-DE-VERB-0072 (E): „wird“ + finite Verbform statt Infinitiv („er wird nicht kommt“).
//   OG-DE-KASUS-0060 (E): Akkusativ-NP am Satzanfang + „wurde“ + Partizip II („Den Schlüssel wurde gestern gefunden“).
//   OG-DE-VERB-0073 (Hinweis): „wurde/wurden“ + Infinitiv am Teilsatzende („Das Fenster wurde gestern reparieren“; Passiv oder „würde“).
//   OG-DE-VERB-0074 (Hinweis): „ist/sind/war/waren“ + Infinitiv am Teilsatzende („Das Tor ist schon schließen“; Zustandspassiv).
// Guards für alle Konstrukte: unbekannte Wörter, Elisionsapostroph und deklarierte/abgeschnittene Analysen im Fenster verhindern den Befund
// (Mundart, Archaik); Satzzeichen im Fenster beenden es; Nebensatzeinleiter und Koordination davor schließen die Verbzweit-Konstrukte aus;
// Großgeschriebene Wörter mitten im Satz sind Nomen. Ausklammerung (Nachfeld) und Verbzweit im Nebensatz werden nicht gemeldet.
use super::{eine_lesart, Fund, Sicht};
use crate::contract::{EditSafety, Kind, Lexicon, Region, Replacement};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Finding, NO_INSERTION};

const KONF_E: u16 = 900;
const KONF_HINWEIS: u16 = 850;

/// Satzzeichen und Klammern: beenden jedes Konstruktfenster.
const GRENZE: &[char] = &[
    '.', ',', ';', ':', '!', '?', '…', '–', '—', '(', ')', '„', '“', '”', '»', '«', '"', '‚', '‘',
    '’', '\'',
];
const SATZSTART_ZEICHEN: &[char] = &['.', '!', '?', '…', ':', '\n'];
const SUBJUNKTION_ETC: &[&str] = &[
    "dass", "daß", "weil", "wenn", "als", "ob", "obwohl", "während", "nachdem", "bevor", "ehe",
    "damit", "sodass", "falls", "sobald", "solange", "seit", "seitdem", "indem", "bis", "wie",
    "wo", "was", "wer", "wen", "wem", "wessen", "wohin", "woher", "warum", "weshalb", "wann",
    "welche", "welcher", "welches", "welchen", "denn", "und", "oder", "aber", "doch", "sondern",
];
const ZEITNOMEN: &[&str] = &[
    "tag",
    "morgen",
    "abend",
    "nacht",
    "woche",
    "monat",
    "jahr",
    "jahre",
    "sommer",
    "winter",
    "herbst",
    "frühling",
    "montag",
    "dienstag",
    "mittwoch",
    "donnerstag",
    "freitag",
    "samstag",
    "sonntag",
    "mal",
    "moment",
    "augenblick",
    "stunde",
    "minute",
    "weile",
    "zeit",
    "vormittag",
    "nachmittag",
    "mittag",
];
const TRENNPRAEFIX: &[&str] = &[
    "an", "auf", "aus", "ein", "mit", "ab", "nach", "her", "hin", "weg", "fest", "los", "zurück",
    "statt", "weiter", "zusammen", "heraus", "hinaus", "herein", "hinein", "fort", "bei", "zu",
    "vor", "empor", "dar", "hervor", "vorbei", "umher", "herum", "herab", "hinab", "herauf",
    "hinauf", "entgegen", "frei", "teil", "wach",
];
const MODAL_LEMMA: &[&str] = &["müssen", "können", "wollen", "sollen", "dürfen", "mögen"];
const AKK_ARTIKEL: &[(&str, &str)] = &[
    ("den", "der"),
    ("einen", "ein"),
    ("meinen", "mein"),
    ("deinen", "dein"),
    ("seinen", "sein"),
    ("ihren", "ihr"),
    ("unseren", "unser"),
    ("diesen", "dieser"),
    ("jeden", "jeder"),
];
const UNBESTIMMT_OBJEKT: &[&str] = &[
    "nichts", "etwas", "viel", "wenig", "was", "alles", "genug", "nix", "keine", "keinen", "kein",
];
const HILFSVERB_LIST: &[&str] = &["sein", "haben", "werden", "lassen", "bleiben"];

fn gap<'t>(text: &'t str, a: &Wd, b: &Wd) -> &'t str {
    text.get(a.end as usize..b.start as usize).unwrap_or("?")
}

/// Zwischen den Wörtern a und b steht ein Satzzeichen (oder der Text ist nicht lesbar).
fn boundary(text: &str, a: &Wd, b: &Wd) -> bool {
    gap(text, a, b)
        .chars()
        .any(|c| GRENZE.contains(&c) || c == '?')
}

fn satzstart(text: &str, s: &Sicht, i: usize) -> bool {
    i == 0
        || gap(text, s.worte[i - 1].wd, s.worte[i].wd)
            .chars()
            .any(|c| SATZSTART_ZEICHEN.contains(&c))
}

fn lower_start(w: &Wd) -> bool {
    w.text.chars().next().is_some_and(|c| c.is_lowercase())
}

fn upper_start(w: &Wd) -> bool {
    w.text.chars().next().is_some_and(|c| c.is_uppercase())
}

fn fin(w: &Wd) -> bool {
    w.an.iter().any(|a| tags::finite(&a.tag).is_some())
}

fn only_verb(w: &Wd) -> bool {
    !w.an.is_empty()
        && w.an
            .iter()
            .all(|a| a.tag.starts_with("VER") || a.tag.starts_with("PA2"))
}

fn inf(w: &Wd) -> bool {
    w.an.iter().any(|a| tags::ver_inf(&a.tag))
}

fn pa2(w: &Wd) -> bool {
    w.an.iter().any(|a| {
        a.tag.starts_with("VER:PA2")
            || a.tag.starts_with("VER:AUX:PA2")
            || a.tag.starts_with("VER:MOD:PA2")
            || a.tag.starts_with("PA2:PRD")
    })
}

fn verb_lesart(w: &Wd) -> bool {
    eine_lesart(w, |t| t.starts_with("VER") || t.starts_with("PA2"))
}

fn nomenartig(w: &Wd) -> bool {
    eine_lesart(w, |t| {
        t.starts_with("SUB")
            || t.starts_with("ADJ")
            || t.starts_with("ADV")
            || t.starts_with("PRP")
            || t.starts_with("PRO")
            || t.starts_with("ART")
    })
}

/// Verb im engeren Sinn: Verb- oder Partizipform ohne nominale/adverbiale Nebenlesart.
fn verb_clear(w: &Wd) -> bool {
    verb_lesart(w) && !nomenartig(w)
}

/// Mundart- und Archaik-Guard: alle Wörter im Bereich sind bekannt (Lesart oder Zahl), ohne Apostroph und ohne abgeschnittene Analyse.
fn sauber(s: &Sicht, a: usize, b: usize) -> bool {
    s.worte[a..=b.min(s.worte.len() - 1)].iter().all(|x| {
        let w = x.wd;
        !w.truncated
            && !w.elided
            && !w.text.contains(['\'', '’', '`'])
            && (w.number || !w.an.is_empty())
    })
}

/// Lesarten der Kleinform eines großgeschriebenen Satzanfangswortes (der Satzanfang trägt bei Wd::an meist schon beide Formen).
fn kleinformen(w: &Wd, lex: &dyn Lexicon, region: Region) -> Vec<String> {
    let mut v: Vec<String> = w.an.iter().map(|a| a.tag.to_string()).collect();
    if w.first_upper() {
        let kl = w.lower();
        v.extend(
            lex.analyze(&kl, false, region)
                .candidates
                .iter()
                .map(|c| c.tag.to_string()),
        );
    }
    v
}

fn found_match(
    id: &str,
    start: u32,
    end: u32,
    replacement: Option<(String, EditSafety)>,
    hinweis: bool,
    evidence: Vec<(String, String)>,
) -> Option<Fund> {
    let regel = rule_index(id)?;
    let b = Finding {
        rule: regel,
        start,
        end,
        insertion: NO_INSERTION,
        related: Vec::new(),
        repl: replacement
            .into_iter()
            .map(|(value, safety)| Replacement { value, safety })
            .collect(),
        konfidenz: if hinweis { KONF_HINWEIS } else { KONF_E },
        evidence,
    };
    Some((b, if hinweis { Kind::Hint } else { Kind::Error }))
}

fn already(out: &[Fund], start: u32, end: u32) -> bool {
    out.iter().any(|(b, _)| b.start < end && start < b.end)
}

fn report(
    out: &mut Vec<Fund>,
    id: &str,
    start: u32,
    end: u32,
    ersatz: Option<(String, EditSafety)>,
    hinweis: bool,
    evidence: Vec<(String, String)>,
) {
    if already(out, start, end) {
        return;
    }
    if let Some(f) = found_match(id, start, end, ersatz, hinweis, evidence) {
        out.push(f);
    }
}

/// Nominativ-Eindeutigkeit der Subjekt-NP (Artikel + Nomen) hinter einem vollständigen Vorfeld-Element.
fn nominativ_np(kind: &Wd, n: &Wd) -> bool {
    if !lower_start(kind) || !upper_start(n) || !eine_lesart(n, |t| t.starts_with("SUB")) {
        return false;
    }
    let al: &str = &kind.lower();
    let sub = |t: &str| t.starts_with("SUB");
    match al {
        "der" => {
            n.an.iter()
                .all(|a| !sub(&a.tag) || (a.tag.contains(":SIN:MAS")))
                && eine_lesart(n, |t| t.starts_with("SUB:NOM:SIN:MAS"))
        }
        "die" => {
            eine_lesart(n, |t| {
                t.starts_with("SUB:NOM:SIN:FEM") || t.starts_with("SUB:NOM:PLU")
            }) && !eine_lesart(n, |t| {
                t.starts_with("SUB") && (t.contains(":SIN:MAS") || t.contains(":SIN:NEU"))
            })
        }
        "das" => {
            eine_lesart(n, |t| t.starts_with("SUB:NOM:SIN:NEU"))
                && !eine_lesart(n, |t| {
                    t.starts_with("SUB") && (t.contains("FEM") || t.contains("MAS"))
                })
        }
        "ein" | "eine" => eine_lesart(n, |t| t.starts_with("SUB:NOM:SIN")),
        _ => false,
    }
}

/// Finites Verb der Verbzweitstellung: kleingeschrieben, nur Verblesarten, Infinitiv-Doppeldeutung nur mit 3. Person Singular.
fn finitum_v2(v: &Wd) -> bool {
    lower_start(v)
        && fin(v)
        && only_verb(v)
        && (!inf(v)
            || eine_lesart(v, |t| {
                tags::finite(t).is_some_and(|f| f.person == b'3' && f.number == "SIN")
            }))
}

fn k1(text: &str, s: &Sicht, lex: &dyn Lexicon, region: Region, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n {
        if !satzstart(text, s, i) {
            continue;
        }
        let a = s.worte[i].wd;
        if a.number || a.declared || !a.text.chars().all(|c| c.is_alphabetic()) {
            continue;
        }
        let kt = kleinformen(a, lex, region);
        let al = a.lower();
        let adv = !kt.is_empty()
            && kt
                .iter()
                .all(|t| t.starts_with("ADV") || t.starts_with("ADJ:PRD:GRU"))
            && kt.iter().any(|t| {
                t.starts_with("ADV")
                    && (t.contains("TMP") || t.contains("LOK") || t.contains("CAU"))
            })
            && &*al != "trotzdem";
        let mut j;
        if adv {
            j = i + 1;
        } else if kt.iter().any(|t| t.starts_with("PRP"))
            && !kt.iter().any(|t| t.starts_with("KON:UNT"))
        {
            j = i + 1;
            if j < n
                && eine_lesart(s.worte[j].wd, |t| {
                    t.starts_with("ART") || t.starts_with("PRO:POS")
                })
            {
                j += 1;
            }
            if !(j < n
                && upper_start(s.worte[j].wd)
                && eine_lesart(s.worte[j].wd, |t| t.starts_with("SUB")))
            {
                continue;
            }
            j += 1;
            if j < n && s.worte[j].wd.number {
                j += 1;
            }
        } else {
            continue;
        }
        if j + 2 >= n {
            continue;
        }
        let (art, nn, v) = (s.worte[j].wd, s.worte[j + 1].wd, s.worte[j + 2].wd);
        if !nominativ_np(art, nn) || !finitum_v2(v) {
            continue;
        }
        if (i..j + 2).any(|k| boundary(text, s.worte[k].wd, s.worte[k + 1].wd))
            || !sauber(s, i, j + 2)
        {
            continue;
        }
        let front = text.get(a.start as usize..art.start as usize).unwrap_or("");
        let ersatz = format!("{}{} {} {}", front, v.text, art.text, nn.text);
        report(
            out,
            "OG-DE-STELLUNG-0020",
            a.start,
            v.end,
            Some((ersatz.clone(), EditSafety::MultiToken)),
            false,
            vec![
                ev("verb", v.text),
                ev("subject", &format!("{} {}", art.text, nn.text)),
                ev("expected", &ersatz),
            ],
        );
    }
}

fn k1b(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n {
        if !satzstart(text, s, i) {
            continue;
        }
        let a = s.worte[i].wd;
        if !upper_start(a) || a.number || !eine_lesart(a, |t| t.starts_with("ART")) || i + 3 >= n {
            continue;
        }
        let nn = s.worte[i + 1].wd;
        if !upper_start(nn) || !eine_lesart(nn, |t| t.starts_with("SUB:NOM")) {
            continue;
        }
        let mut j = i + 2;
        let p = s.worte[j].wd;
        if eine_lesart(p, |t| t.starts_with("PRP"))
            && lower_start(p)
            && &*p.lower() != "im"
            && &*p.lower() != "am"
        {
            let mut m = j + 1;
            if m < n && eine_lesart(s.worte[m].wd, |t| t.starts_with("ART")) {
                m += 1;
            }
            if m < n
                && upper_start(s.worte[m].wd)
                && eine_lesart(s.worte[m].wd, |t| t.starts_with("SUB"))
            {
                j = m + 1;
            } else {
                continue;
            }
        }
        if j + 1 >= n {
            continue;
        }
        let (adv, v) = (s.worte[j].wd, s.worte[j + 1].wd);
        let al: &str = &adv.lower();
        if !lower_start(adv)
            || adv.an.is_empty()
            || !adv
                .an
                .iter()
                .all(|x| x.tag.starts_with("ADV:TMP") || x.tag.starts_with("ADJ:PRD:GRU"))
            || [
                "natürlich",
                "solch",
                "mehr",
                "viel",
                "wenig",
                "gern",
                "gerne",
            ]
            .contains(&al)
        {
            continue;
        }
        if !finitum_v2(v)
            || (i..j + 1).any(|k| boundary(text, s.worte[k].wd, s.worte[k + 1].wd))
            || !sauber(s, i, j + 1)
        {
            continue;
        }
        let vorn = text.get(a.start as usize..adv.start as usize).unwrap_or("");
        let ersatz = format!("{}{} {}", vorn, v.text, adv.text);
        report(
            out,
            "OG-DE-STELLUNG-0021",
            a.start,
            v.end,
            Some((ersatz.clone(), EditSafety::MultiToken)),
            false,
            vec![
                ev("verb", v.text),
                ev("anchor", adv.text),
                ev("expected", &ersatz),
            ],
        );
    }
}

fn k3(text: &str, s: &Sicht, lex: &dyn Lexicon, region: Region, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 1..n {
        let w = s.worte[i].wd;
        if w.number || !lower_start(w) || w.text.chars().count() < 6 || w.declared {
            continue;
        }
        // Teilsatzanfang: Satzanfang höchstens fünf Wörter davor, ohne Satzzeichen dazwischen.
        let mut s0 = i;
        while s0 > 0 && !satzstart(text, s, s0) {
            s0 -= 1;
        }
        if i - s0 > 4
            || i - s0 < 1
            || (s0..i).any(|k| boundary(text, s.worte[k].wd, s.worte[k + 1].wd))
        {
            continue;
        }
        // Erstes Wort des Satzes ist der Kopf des Subjekts (Artikel, Personalpronomen, Name, Nomen), keine Präposition, kein Adverb, keine Einleitung eines Nebensatzes:
        // sonst Nebensatz oder Partizipialgruppe („Dort angelangt“, „An dem unser Regiment teilnimmt“).
        let erstes = s.worte[s0].wd;
        if !(eine_lesart(erstes, |t| {
            t.starts_with("ART")
                || t.starts_with("PRO:PER:NOM")
                || t.starts_with("EIG")
                || t.starts_with("SUB")
        }) || upper_start(erstes))
            || eine_lesart(erstes, |t| {
                t.starts_with("PRP")
                    || t.starts_with("KON")
                    || t.starts_with("ADV")
                    || t.contains("REL")
                    || t.contains("INT")
            })
        {
            continue;
        }
        // Verbform des Wortes: nur finite Lesarten, kein Partizip II, kein Infinitiv („angelangt“, „abgestattet“).
        if pa2(w) || inf(w) || eine_lesart(w, |t| t.starts_with("PA2") || t.starts_with("PA1")) {
            continue;
        }
        let mut abort = false;
        for q in s0..i {
            let x = s.worte[q].wd;
            let xl: &str = &x.lower();
            if SUBJUNKTION_ETC.contains(&xl) && !["der", "die", "das"].contains(&xl) {
                abort = true;
            }
            if verb_lesart(x)
                && !eine_lesart(x, |t| {
                    t.starts_with("SUB")
                        || t.starts_with("PRO")
                        || t.starts_with("ART")
                        || t.starts_with("ADV")
                        || t.starts_with("ADJ")
                        || t.starts_with("PRP")
                })
            {
                abort = true;
            }
        }
        if abort {
            continue;
        }
        // Steht das Wort am Ende des Teilsatzes, ist es oft ein Nebensatz mit Endstellung („…, der Aufstand ausbricht,“): still.
        if i + 1 >= n || boundary(text, w, s.worte[i + 1].wd) {
            continue;
        }
        let subj = s.worte[i - 1].wd;
        if !(eine_lesart(subj, |t| {
            t.starts_with("PRO:PER:NOM") || t.starts_with("SUB") || t.starts_with("EIG")
        }) || upper_start(subj))
        {
            continue;
        }
        if eine_lesart(w, |t| {
            t.starts_with("SUB")
                || t.starts_with("ADJ")
                || t.starts_with("ADV")
                || t.starts_with("PRP")
                || t.starts_with("PRO")
                || t.starts_with("ART")
        }) && !eine_lesart(w, |t| t.starts_with("VER"))
        {
            continue;
        }
        let low = w.lower();
        let low: &str = &low;
        if !(low.ends_with('t') || low.ends_with("te")) {
            continue;
        }
        for p in TRENNPRAEFIX {
            let Some(rest) = low.strip_prefix(p) else {
                continue;
            };
            if rest.chars().count() < 3 || rest.contains("zu") {
                continue;
            }
            let rest_lesarten = lex.analyze(rest, false, region).candidates;
            if rest_lesarten.iter().any(|c| {
                c.tag.starts_with("ADJ")
                    || c.tag.starts_with("ADV")
                    || c.tag.starts_with("SUB")
                    || c.tag.starts_with("PRP")
                    || c.tag.starts_with("PTK")
            }) {
                continue;
            }
            let ok = rest_lesarten.iter().any(|c| {
                tags::finite(&c.tag).is_some_and(|f| {
                    (f.person == b'1' || f.person == b'3') && (f.tense == "PRÄ" || f.tense == "PRT")
                })
            });
            if !ok || !sauber(s, s0, i) {
                continue;
            }
            // Vorschlag: Stammform vorn, Präfix ans Teilsatzende.
            let rest_text = text.get(w.end as usize..).unwrap_or("");
            let end_rel = rest_text
                .find(|c: char| GRENZE.contains(&c))
                .unwrap_or(rest_text.len());
            let middle = rest_text[..end_rel].trim_end();
            let rest_orig = &w.text[p.len()..];
            let ersatz = format!("{}{} {}", rest_orig, middle, p);
            let end = w.end + middle.len() as u32;
            // R1-5: a coordination behind the object ("... den Arm und nahm ...") would put the particle behind the second clause and change the
            // meaning: no replacement, only a hint.
            let coordinated = middle
                .split(|c: char| !c.is_alphabetic())
                .any(|t| matches!(t, "und" | "oder" | "aber" | "sowie" | "sondern"));
            report(
                out,
                "OG-DE-VERB-0070",
                w.start,
                w.end,
                (!coordinated).then_some((ersatz, EditSafety::SuggestOnly)),
                coordinated,
                vec![
                    ev("verb", w.text),
                    ev("particle", p),
                    ev("expected", rest_orig),
                ],
            );
            let _ = end;
            break;
        }
    }
}

fn k4(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n {
        let m = s.worte[i].wd;
        if m.number
            || !lower_start(m)
            || m.declared
            || !m.an.iter().any(|a| {
                a.tag.starts_with("VER:MOD:")
                    && tags::finite(&a.tag).is_some()
                    && MODAL_LEMMA.contains(&&*a.lemma)
            })
        {
            continue;
        }
        // Partizip oder Infinitiv bzw. sein/werden kurz davor im selben Teilsatz: das zu-Infinitiv hängt dort („gestattet sein mag zu wiederholen“).
        let mut before = false;
        let mut q = i;
        let mut c = 0;
        while q > 0 && c < 4 && !boundary(text, s.worte[q - 1].wd, s.worte[q].wd) {
            q -= 1;
            c += 1;
            let x = s.worte[q].wd;
            let xl: &str = &x.lower();
            if (lower_start(x) && inf(x) && verb_clear(x))
                || pa2(x)
                || xl == "sein"
                || xl == "werden"
            {
                before = true;
            }
        }
        if before {
            continue;
        }
        let mut j = i + 1;
        let mut k = 0;
        while j < n && k < 7 {
            if boundary(text, s.worte[j - 1].wd, s.worte[j].wd) {
                break;
            }
            let w = s.worte[j].wd;
            let wl: &str = &w.lower();
            if wl == "zu" && lower_start(w) && j + 1 < n && !boundary(text, w, s.worte[j + 1].wd) {
                // „auf zu stehen“: Verbzusatz vor zu gehört zu OG-DE-VERB-0005 (zu steht vor statt in der Verbpartikel).
                if j > i + 1 && TRENNPRAEFIX.contains(&&*s.worte[j - 1].wd.lower()) {
                    break;
                }
                let x = s.worte[j + 1].wd;
                // „zu losgehen“: zu vor einem Verb mit Verbzusatz gehört zu OG-DE-VERB-0005 (loszugehen).
                if TRENNPRAEFIX.iter().any(|p| {
                    x.lower().starts_with(p) && x.lower().chars().count() > p.chars().count() + 2
                }) {
                    break;
                }
                if lower_start(x) && inf(x) && !nomenartig(x) {
                    let after = s.worte.get(j + 2).map(|y| y.wd);
                    if let Some(nach) = after {
                        let nl: &str = &nach.lower();
                        if !boundary(text, x, nach)
                            && (HILFSVERB_LIST.contains(&nl) || verb_clear(nach))
                        {
                            break;
                        }
                    }
                    if s.worte[i + 1..j]
                        .iter()
                        .any(|y| UNBESTIMMT_OBJEKT.contains(&&*y.wd.lower()))
                        || !sauber(s, i, j + 1)
                    {
                        break;
                    }
                    let vorn = text.get(m.start as usize..w.start as usize).unwrap_or("");
                    let ersatz = format!("{}{}", vorn, x.text);
                    report(
                        out,
                        "OG-DE-VERB-0071",
                        m.start,
                        x.end,
                        Some((ersatz.clone(), EditSafety::MultiToken)),
                        false,
                        vec![
                            ev("verb", m.text),
                            ev("verb2", x.text),
                            ev("expected", &ersatz),
                        ],
                    );
                }
                break;
            }
            if verb_clear(w)
                || [
                    "sein",
                    "haben",
                    "werden",
                    "lassen",
                    "gestattet",
                    "erlaubt",
                    "verboten",
                ]
                .contains(&wl)
            {
                break;
            }
            if eine_lesart(w, |t| {
                t.starts_with("KON") || t.starts_with("PRP") || t.starts_with("PTK")
            }) && [
                "und", "oder", "dass", "weil", "wenn", "um", "ohne", "statt", "anstatt",
            ]
            .contains(&wl)
            {
                break;
            }
            j += 1;
            k += 1;
        }
    }
}

fn k5(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n {
        let w = s.worte[i].wd;
        let wl: &str = &w.lower();
        // GENRE: also "würde" and "würdest" (Konjunktiv II): "als würde es ihn ruft" should be "als würde es ihn rufen".
        let conditional_aux = wl == "würde" || wl == "würdest";
        if w.number
            || !lower_start(w)
            || !(wl == "wird" || wl == "wirst" || conditional_aux)
            || !eine_lesart(w, |t| {
                t.starts_with("VER:AUX:") && tags::finite(t).is_some()
            })
        {
            continue;
        }
        // Teilsatz davor ohne Nebensatzeinleiter.
        let mut q = i;
        let mut c = 0;
        let mut sub = false;
        while q > 0 && c < 8 && !boundary(text, s.worte[q - 1].wd, s.worte[q].wd) {
            q -= 1;
            c += 1;
            let ql: &str = &s.worte[q].wd.lower();
            // "als würde" (unreal comparison) has verb-second order like a main clause; there "als" does not introduce a verb-final clause.
            if conditional_aux && ql == "als" && q + 1 == i {
                continue;
            }
            if SUBJUNKTION_ETC.contains(&ql)
                && !["der", "die", "das", "und", "oder", "aber", "doch", "denn"].contains(&ql)
            {
                sub = true;
            }
        }
        // GENRE: for "würde" the verb-final order is no exclusion; VERB-0040 has reported there so far (an infinitive follows "würde").
        if sub && !conditional_aux {
            continue;
        }
        let mut j = i + 1;
        let mut k = 0;
        while j < n && k < 5 {
            if boundary(text, s.worte[j - 1].wd, s.worte[j].wd) {
                break;
            }
            let x = s.worte[j].wd;
            let xl: &str = &x.lower();
            if verb_lesart(x) {
                let person = if wl == "wird" || wl == "würde" {
                    b'3'
                } else {
                    b'2'
                };
                // GENRE: for "würde" (first and third person are equal) the first person fits as well ("ich würde sage").
                let sin_praes = |t: &str| {
                    tags::finite(t).is_some_and(|f| {
                        (f.person == person || (wl == "würde" && f.person == b'1'))
                            && f.number == "SIN"
                            && f.tense == "PRÄ"
                    })
                };
                if lower_start(x)
                    && only_verb(x)
                    && eine_lesart(x, sin_praes)
                    && !inf(x)
                    && !pa2(x)
                    && sauber(s, i, j)
                {
                    let lemma =
                        x.an.iter()
                            .find(|a| sin_praes(&a.tag))
                            .map(|a| a.lemma.to_string())
                            .unwrap_or_default();
                    if lemma.is_empty() {
                        break;
                    }
                    let vorn = text.get(w.start as usize..x.start as usize).unwrap_or("");
                    let ersatz = format!("{}{}", vorn, lemma);
                    report(
                        out,
                        "OG-DE-VERB-0072",
                        w.start,
                        x.end,
                        Some((ersatz.clone(), EditSafety::MultiToken)),
                        false,
                        vec![
                            ev("verb", w.text),
                            ev("verb2", x.text),
                            ev("expected", &lemma),
                        ],
                    );
                }
                break;
            }
            if eine_lesart(x, |t| t.starts_with("KON"))
                || ["dass", "weil", "wenn", "als", "ob"].contains(&xl)
            {
                break;
            }
            j += 1;
            k += 1;
        }
    }
}

fn k7(text: &str, s: &Sicht, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n {
        if !satzstart(text, s, i) || i + 3 >= n {
            continue;
        }
        let a = s.worte[i].wd;
        let al: &str = &a.lower();
        let Some((_, nom)) = AKK_ARTIKEL.iter().find(|(f, _)| *f == al) else {
            continue;
        };
        let nn = s.worte[i + 1].wd;
        let nl: &str = &nn.lower();
        if !upper_start(nn)
            || !eine_lesart(nn, |t| t.starts_with("SUB:AKK:SIN:MAS"))
            || eine_lesart(nn, |t| t.starts_with("SUB:DAT:PLU"))
            || ZEITNOMEN.contains(&nl)
        {
            continue;
        }
        let w = s.worte[i + 2].wd;
        if &*w.lower() != "wurde" || !lower_start(w) {
            continue;
        }
        let mut j = i + 3;
        let mut c = 0;
        let mut found = false;
        while j < n && c < 4 {
            if boundary(text, s.worte[j - 1].wd, s.worte[j].wd) {
                break;
            }
            let x = s.worte[j].wd;
            if pa2(x) && lower_start(x) {
                found = true;
                break;
            }
            if eine_lesart(x, |t| t.starts_with("VER")) {
                break;
            }
            j += 1;
            c += 1;
        }
        if !found
            || (i..i + 2).any(|k| boundary(text, s.worte[k].wd, s.worte[k + 1].wd))
            || !sauber(s, i, j)
        {
            continue;
        }
        let ersatz = format!(
            "{} {}",
            if a.first_upper() {
                super::gross(nom)
            } else {
                nom.to_string()
            },
            nn.text
        );
        report(
            out,
            "OG-DE-KASUS-0060",
            a.start,
            nn.end,
            Some((ersatz.clone(), EditSafety::MultiToken)),
            false,
            vec![
                ev("subject", &format!("{} {}", a.text, nn.text)),
                ev("verb", w.text),
                ev("expected", &ersatz),
            ],
        );
    }
}

fn passiv_inf(text: &str, s: &Sicht, forms: &[&str], id: &str, out: &mut Vec<Fund>) {
    let n = s.worte.len();
    for i in 0..n {
        let w = s.worte[i].wd;
        let wl: &str = &w.lower();
        if w.number || !forms.contains(&wl) || (!lower_start(w) && i != 0 && !satzstart(text, s, i))
        {
            continue;
        }
        let mut q = i;
        let mut c = 0;
        let mut sub = false;
        while q > 0 && c < 8 && !boundary(text, s.worte[q - 1].wd, s.worte[q].wd) {
            q -= 1;
            c += 1;
            let ql: &str = &s.worte[q].wd.lower();
            if SUBJUNKTION_ETC.contains(&ql)
                && !["der", "die", "das", "und", "oder", "aber", "doch", "denn"].contains(&ql)
            {
                sub = true;
            }
        }
        if sub {
            continue;
        }
        // Personalpronomen als Subjekt vor „wurde“: Konjunktiv II „würde“ (OG-DE-VERB-0027 ist zuständig).
        // Vorgangspassiv mit Nomen als Subjekt direkt davor („Das Fenster wurde gestern reparieren“); alle anderen Fälle gehören OG-DE-VERB-0027 (würde).
        if wl.starts_with("wurd")
            && !(i > 0
                && !boundary(text, s.worte[i - 1].wd, w)
                && upper_start(s.worte[i - 1].wd)
                && eine_lesart(s.worte[i - 1].wd, |t| t.starts_with("SUB"))
                && !eine_lesart(s.worte[i - 1].wd, |t| t.starts_with("PRO")))
        {
            continue;
        }
        let mut j = i + 1;
        let mut k = 0;
        while j < n && k < 5 {
            if boundary(text, s.worte[j - 1].wd, s.worte[j].wd) {
                break;
            }
            let x = s.worte[j].wd;
            let xl: &str = &x.lower();
            if verb_clear(x) || (verb_lesart(x) && !nomenartig(x)) {
                let ende = j + 1 >= n || boundary(text, x, s.worte[j + 1].wd);
                if ende
                    && j > i + 1
                    && lower_start(x)
                    && only_verb(x)
                    && inf(x)
                    && !pa2(x)
                    && s.worte[j - 1].wd.lower() != "zu"
                    && sauber(s, i, j)
                {
                    report(
                        out,
                        id,
                        w.start,
                        x.end,
                        None,
                        true,
                        vec![ev("verb", w.text), ev("verb2", x.text)],
                    );
                }
                break;
            }
            if [
                "zu", "um", "und", "oder", "als", "wie", "leicht", "schwer", "zum", "zur", "nicht",
                "sehr",
            ]
            .contains(&xl)
                || eine_lesart(x, |t| t.starts_with("KON"))
            {
                break;
            }
            j += 1;
            k += 1;
        }
    }
}

/// RK24-P17: alle Satzbau-Konstrukte eines Satzes.
pub(super) fn check(text: &str, s: &Sicht, lex: &dyn Lexicon, region: Region, out: &mut Vec<Fund>) {
    if s.worte.len() < 3 {
        return;
    }
    k1(text, s, lex, region, out);
    k1b(text, s, out);
    k3(text, s, lex, region, out);
    k4(text, s, out);
    k5(text, s, out);
    k7(text, s, out);
    passiv_inf(text, s, &["wurde", "wurden"], "OG-DE-VERB-0073", out);
    passiv_inf(
        text,
        s,
        &["ist", "sind", "war", "waren"],
        "OG-DE-VERB-0074",
        out,
    );
}
