// W7-GrammatikEngine: Familie KOMMA, Infinitivkomma OG-DE-KOMMA-0003 (Komma vor einer erweiterten zu-Infinitivgruppe
// fehlt), vorbehaltlich C0. Grundlagen: Q-N01 RW2024 § 73 E1 (Textauszug Z. 13788–13905; Abhaengigkeit von Verben, Nomen,
// Adjektiven und Verweiswoertern Z. 13874–13880; Beispiele Z. 13883 „verbietet ihrem Sohn, nach draussen zu gehen“,
// Z. 13901 „riet ihm“, Z. 13947 „Es freut mich, von dir zu hoeren“, Z. 13913–13922 Nomen „Glueck“, „Wunsch“, „Plan“,
// Z. 12667–12669 Adjektiv „froh“), E2 (nicht erweiterte Gruppen: Komma fakultativ, kein Befund), E4 und 2.5.5
// (mehrteiliges Praedikat bzw. strukturelle Mehrdeutigkeit: kein Befund; Z. 14050–14112 und 14542–14597).
// Drei Befundzweige (D4b):
//  I1  Hauptverb an Zweitposition, danach eine Gruppe aus Adverbien, Negation und Praepositionalgruppen (kein
//      Pronomen als Objekt, keine Konjunktion, kein Verb), dann zu + Infinitiv; Anker: das Verb.
//  I2  Nomen (Liste nomen_zu) oder Adjektiv (Liste adjektiv_zu) mit erweiterter zu-Gruppe; Anker: Nomen bzw. Adjektiv.
//  I3  Objekt-Verben (raten, verbieten, freuen) mit Pronomen oder Nominalgruppe als Objekt, danach Adverb oder
//      Praepositionalgruppe bis zu + Infinitiv; Anker: letztes Wort des Objekts.
// Objektkontrollverben (bitten, lassen, lehren …) fuer I1 ausgeschlossen. Befund nur bei eindeutiger Lesart.
// RK24i (KOMMA-0003 version 5, KOMMA-0094 version 3): the verb branch (I1, I3, phase and venture verbs) reports again under RW 2024 § 73 E1 (a clause-like
// extended zu-Infinitivgruppe takes a comma). E2 (not extended: free, silent), E4 and the special cases 2.5.5 (multi-part predicate or structural
// ambiguity: never an error) stay silent or give a hint. The switch-off by KOMMA-FA rested on the old § 75 (now the colon) and is withdrawn; see reports/rk24i/NORM-INFINITIV.md.
// Komplexitaet je Teilsatz O(w), je Bezugswort O(w).
use super::super::kasus::valenz;
use super::super::noun_group::group_readings;
use super::super::p18a::{lz_word, Lz};
use super::liste;
use super::lowercase;
use super::Part;
use crate::contract::{Boundary, EditSafety, Kind, Replacement};
use crate::rules::clause::{clearly_finite, constituent};
use crate::rules::tags;
use crate::rules::words::Wd;
use crate::rules::{ev, rule_index, Ctx, Finding};

/// Regel-ID (Index zur Laufzeit ueber rule_index).
pub const ID_0003: &str = "OG-DE-KOMMA-0003";
/// RK24 P7: zweiter Durchlauf des Verbzweigs (I1, Satzklammer) unter eigener Kennung: auch in direkter Rede (Pflichtkomma gilt dort ebenso) und
/// mit Zahlen in der Gruppe („bis 2030 alle Standorte“). Läuft nach allen Regeln; Befunde an einer belegten Einfügestelle entfallen.
pub const ID_0094: &str = "OG-DE-KOMMA-0094";

/// RK24 P7: Verben, die einen zu-Infinitiv regieren und dazu ein Nomen als Objekt haben können („versuchte die Chance sofort zu nutzen“): steht eines
/// vor dem Nomen, kann das Nomen Objekt des Infinitivs sein und nicht dessen Regent (KOMMA-0003 Version 2, KOMMA-0092).
pub(super) const REGENT_ZU: &[&str] = &[
    "anfangen",
    "aufhören",
    "beabsichtigen",
    "beginnen",
    "beschließen",
    "bitten",
    "drohen",
    "empfehlen",
    "erlauben",
    "gelingen",
    "hoffen",
    "lernen",
    "planen",
    "pflegen",
    "raten",
    "scheinen",
    "verbieten",
    "vergessen",
    "vermögen",
    "versprechen",
    "versuchen",
    "vorhaben",
    "wagen",
    "wünschen",
    "zwingen",
    "auffordern",
    "bemühen",
    "weigern",
    "entschließen",
    "bedauern",
    "bereuen",
    "glauben",
    "erwarten",
    "befürchten",
    "ablehnen",
    "verlangen",
];

/// Irgendeine Form (finit, Infinitiv, Partizip) eines Verbs aus REGENT_ZU.
pub(super) fn regent_zu_verb(w: &Wd) -> bool {
    !w.declared
        && w.an.iter().any(|a| {
            (a.tag.starts_with("VER") || a.tag.starts_with("PA2")) && REGENT_ZU.contains(&&*a.lemma)
        })
}

thread_local! {
    static ZWEITER_LAUF: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

fn second_run() -> bool {
    ZWEITER_LAUF.with(|c| c.get())
}

/// RK24 P7 (OG-DE-KOMMA-0094): Verbzweig von KOMMA-0003 für Teilsätze in direkter Rede und Gruppen mit Zahlen. Nomen- und Adjektivzweig (I2)
/// und das Schlusskomma über die Teilgrenze laufen hier nicht; sie gehören zu KOMMA-0092 und -0093 (p7.rs).
pub fn check_p7(ctx: &mut Ctx, parts: &[Part]) {
    ZWEITER_LAUF.with(|c| c.set(true));
    check(ctx, parts);
    ZWEITER_LAUF.with(|c| c.set(false));
}
/// Konfidenz 850: Sicherheitsklasse likely (Vorgabe Katalog §28 Nr. 17, Sicherheit likely).
/// GLP1-013 (I1, RA-Entscheidung nach Fachurteil G27): sicherer Teilzweig (900) für bedauern, bereuen, hoffen, für glauben und
/// suchen (im Sinn von versuchen) ohne Präpositionalobjekt außer „in“, und für versuchen, wagen, beginnen in Verbzweit (dort
/// nicht E4; E4 nur verbfinal). bekommen + zu essen/trinken/sehen/hören ist mehrteiliges Prädikat, kein Befund.
/// GLP1-014 (I2, RA): Nomen mit erweiterter zu-Gruppe ist sicher (900); Adjektive bleiben 850.
/// GLP1-015 (I3): Personalpronomen als Objekt 900 (§ 73 E1, „Sie riet ihm, …“), Nominalgruppe 850 (Kennung).
const KONF_0003: u16 = 850;
const KONF_0003_SICHER: u16 = 900;

/// Prueft die Teilsaetze eines Satzes auf Infinitivkommas. Komplexitaet O(w) je Teilsatz.
pub fn check(ctx: &mut Ctx, teile: &[Part]) {
    for (teil_index, teil) in teile.iter().enumerate() {
        if teil.rede && !second_run() {
            continue;
        }
        let words = &teil.words;
        // RK24i (§ 73 E1): extended group in the Vorfeld of the first Teilsatz.
        if !second_run() && std::ptr::eq(teil, &teile[0]) {
            preposed_group_comma(ctx, words);
        }
        // I1 und I3: Hauptverb an Zweitposition (Verbzweitsatz nach dem Vorfeld).
        let a = constituent(words);
        // RA (Koordinator, Runde 2): geschlossene Satzklammer mit Phasen- oder Wagnisverb und Nachfeldgruppe ist ein sicherer Fehler.
        if a >= 1 {
            phase_wagnis_closed(ctx, words, a);
        }
        if a >= 1 && a + 1 < words.len() {
            if let Some(v) = words.get(a) {
                // RA (Koordinator, Runde 2): Phasen- und Wagnisverb als finites Verb an Zweitposition ist nur Option oder Hinweis.
                if phase_wagnis_lemma_verb(v) {
                    phase_wagnis_open(ctx, words, a);
                } else if hauptverb(v) && !is_es_gibt(v, words, a) {
                    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Objektkontrollverb an Zweitposition (else-Zweig unten): das Objekt kann zur Infinitivgruppe gehoeren; kein I1-Befund.
                    if v.an.iter().any(|x| liste::objekt_zu_verb(&x.lemma)) {
                        if let Some(anker) = objekt_before_zu(words, a) {
                            // GLP1-015: Personalpronomen als Objekt ist eindeutig.
                            let sicher = anker.has_tag(|t| t.starts_with("PRO:PER"));
                            befund(
                                ctx,
                                anker,
                                if sicher { KONF_0003_SICHER } else { KONF_0003 },
                            );
                        }
                    } else if !v.an.iter().any(|x| liste::objektkontrolle(&x.lemma)) {
                        if let Some(z) = zu_position(words, a + 1) {
                            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): festes Gefuege vor zu (steht zu hoffen, Raum machen, zu verstehen geben): kein Komma am Verb.
                            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): glauben, meinen, suchen + Nominalgruppe vor zu: Objektkontrolle oder Verbgruppe, kein Befund.
                            // P6a (Beurteilung KOMMA-0003, „Sie wirken leicht zu täuschen“): steht ein Adjektiv zwischen Verb und zu und folgt
                            // nach dem Infinitiv nichts zur Gruppe, gehört das zu dem Adjektiv; kein Befund am Verb.
                            let adjektiv_before_zu = words[a + 1..z]
                                .iter()
                                .any(|x| x.has_tag(|t| t.starts_with("ADJ")))
                                && words[a + 1..z].iter().all(|x| {
                                    x.has_tag(|t| t.starts_with("ADJ") || t.starts_with("ADV"))
                                })
                                && v.an.iter().any(|x| {
                                    matches!(
                                        &*x.lemma,
                                        "wirken" | "scheinen" | "erscheinen" | "bleiben" | "sein"
                                    )
                                });
                            if !festes_gefuege(v, words, z)
                                && !akk_ambiguous(v, words, a)
                                && !bezug_ohne_erweiterung(words, z)
                                && !mehrteilig_bekommen(v, words, z)
                                && !expletiv_beginnen(v, words, a)
                                && !(adjektiv_before_zu && gruppe_bloss(words, z))
                                && !(second_run() && nomen_in_group(&words[a + 1..z]))
                                && !(!regent_zu_verb(v) && nomen_in_group(&words[a + 1..z]))
                            {
                                // GLP1-013: sicherer Teilzweig (Fachurteil G27, siehe sicher_verb).
                                let sicher = certain_verb(v, words, a, z);
                                // GLP1-013 (Runde 2, E3-Stellung): steht zwischen Verb und zu ein Adverb („morgen“, „bald“), das auch
                                // zur Infinitivgruppe gehören kann, ist die Stelle offen. Bei sicherem Verb bleibt der Befund (900),
                                // die zweite Kommastelle wird als Alternative angeboten (kein automatischer Ersatz). Bei unsicherem Verb: Hinweis.
                                // RK24 P7 (zweiter Durchlauf): Wörter mit Präpositionslesart („bis 2030“, „seit Jahren“) sind Kopf einer Präpositionalgruppe, kein freies Adverb.
                                let between = words[a + 1..z].iter().find(|x| {
                                    !x.declared
                                        && x.has_tag(|t| t.starts_with("ADV"))
                                        && !(second_run() && x.has_tag(|t| t.starts_with("PRP")))
                                });
                                // Im zweiten Durchlauf ist die Kommastelle nur dann offen, wenn das Adverb unmittelbar auf das Verb folgt („plante morgen den Pass zu sichern“);
                                // steht davor schon ein Objekt oder eine Präpositionalgruppe („plante den Pass noch vor dem Winter zu sichern“), steht das Komma eindeutig hinter dem Verb.
                                let zwischen = if second_run() {
                                    between.filter(|adv| {
                                        words.get(a + 1).is_some_and(|e| std::ptr::eq(e, *adv))
                                    })
                                } else {
                                    between
                                };
                                let (konf, art, alternative) = match zwischen {
                                    Some(adv) if sicher => {
                                        (KONF_0003_SICHER, Kind::Error, Some(adv))
                                    }
                                    Some(adv) => (KONF_0003, Kind::Hint, Some(adv)),
                                    None => (
                                        if sicher { KONF_0003_SICHER } else { KONF_0003 },
                                        Kind::Error,
                                        None,
                                    ),
                                };
                                // F5b (Z2): a correlate of the verb between the verb and the group belongs to the main clause; the comma
                                // stands behind it („Er bestand darauf, selbst zu fahren.“). Level and rule stay, only the place moves.
                                match correlate_of_verb(v, &words[a + 1..z]) {
                                    Some(correlate) => finding_for(
                                        ctx,
                                        v,
                                        correlate,
                                        konf,
                                        art,
                                        alternative.filter(|adv| !std::ptr::eq(*adv, correlate)),
                                    ),
                                    None => finding_for(ctx, v, v, konf, art, alternative),
                                }
                            }
                        }
                    }
                }
            }
        }
        // I2: Nomen oder Adjektiv mit erweiterter zu-Gruppe (geschlossene Listen). Ausschluesse (D4b): Nomen im Plural,
        // Nomen nach einer Praeposition oder in „bei der Gelegenheit“, Adjektiv nur unflektiert praedikativ, Vergleich
        // „so ... als/wie moeglich“, Idiom „zu wuenschen uebrig lassen“.
        for (i, w) in words.iter().enumerate() {
            if w.declared || second_run() {
                continue;
            }
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Pluralnomen als Bezugswort ausgeschlossen: Bezug nicht eindeutig, Plural steht oft als Infinitiv-Objekt.
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): nur unflektiert praedikative Adjektive (ADJ:PRD, Grundform) sind Bezugswort, attributive nicht.
            let reference = w.an.iter().any(|x| {
                // M5-A4: Die Listenprüfung vor der Teilzeichenfolge; beide Prüfungen sind rein, das Ergebnis bleibt gleich.
                (x.tag.starts_with("SUB") && liste::nomen_zu(&x.lemma) && x.tag.contains(":SIN"))
                    || (x.tag.starts_with("ADJ")
                        && x.tag.contains(":PRD")
                        && *lowercase(w.text) == *x.lemma
                        && liste::adjektiv_zu(&x.lemma))
            });
            // RK24f/RK24i (aus KOMMA-FA, normneutral): wie KOMMA-0092 (Nomen ohne Begleiter und ohne finites Verb davor, am Teilsatzanfang oder hinter Name oder Zahl).
            if !reference
                || i == 0
                || (!words[..i].iter().any(|x| x.any_finite() && !x.declared)
                    && (words[i - 1].number
                        || (words[i - 1].first_upper()
                            && !words[i - 1]
                                .has_tag(|t| t.starts_with("ART") || t.starts_with("ADJ")))))
            {
                continue;
            }
            // Paket 8a: der passivische Infinitiv gehört nur bei Nomenbezug zur Gruppe; Verb- und Adjektivbezug bleiben wie bisher.
            let nomen_reference = w.an.iter().any(|x| {
                x.tag.starts_with("SUB") && liste::nomen_zu(&x.lemma) && x.tag.contains(":SIN")
            });
            let Some(z) = (if nomen_reference {
                zu_position_passiv(words, i + 1)
            } else {
                zu_position(words, i + 1)
            }) else {
                continue;
            };
            // GLP1-014 (Runde 2): ein modales oder pronominales Adverb (auch, wirklich, einmal, dazu) zwischen Nomen und zu-Gruppe:
            // die Gruppe hängt am Verb bzw. am Objekt der Gruppe, nicht am Nomen (GL2C-0920-P4 „das Angebot noch einmal genau zu
            // prüfen“, „meinen Plan auch wirklich … zu bringen“, „ein Recht dazu zu haben“). Zeitadverbien („Lust heute zu arbeiten“)
            // ändern die Bezugslage nicht.
            if words[i + 1..z]
                .iter()
                .any(|x| x.has_tag(|t| t.starts_with("ADV:MOD") || t.starts_with("ADV:PRO")))
            {
                continue;
            }
            if nomen_ohne_erweiterung(words, i, z) {
                continue;
            }
            // F5b (rule version 7): the part is an infinitive group that a comma already sets off, and the noun group at its start can be
            // the object of the infinitive („Er bat sie, den Plan sofort zu ändern.“): no second comma inside the group.
            if nomen_reference && object_of_separated_group(teile, teil_index, i, z) {
                continue;
            }
            // Paket 8a: bloßes „beobachtet zu werden“ ohne weitere Glieder ist keine erweiterte Gruppe (Komma fakultativ); kein Befund.
            if z == i + 2 && passiv_before_zu(words, i + 1) {
                continue;
            }
            // P6a (Beurteilung KOMMA-0003, „jede wertvolle Fähigkeit fremder Völker zu beobachten“): ein Genitivattribut zwischen
            // Nomen und zu ist kein Objekt des Infinitivs; ist die Gruppe bloß, bleibt das Komma fakultativ.
            if z > i + 1
                && words[i + 1..z]
                    .iter()
                    .all(|x| x.an.iter().any(|a| a.tag.contains(":GEN:")))
                && gruppe_bloss(words, z)
            {
                continue;
            }
            // RA (MERLIN-Zielsatz „…, um das Angebot interessanter zu gestalten“): Steht vor dem Nomen eine Infinitiveinleitung (um,
            // ohne, statt, anstatt, außer) ohne finites Wort dazwischen, gehört die zu-Gruppe zu dieser Einleitung, nicht zum Nomen.
            if words[..i]
                .iter()
                .rev()
                .take_while(|x| !x.any_finite())
                .any(|x| {
                    matches!(
                        &*lowercase(x.text),
                        "um" | "ohne" | "statt" | "anstatt" | "außer"
                    )
                })
            {
                continue;
            }
            // Kein Artikel der Genitiv- oder Dativlesart und keine Praeposition direkt nach dem Bezugswort.
            let erstes = words.get(i + 1);
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Praeposition oder der/des/dem direkt nach dem Bezugswort: Genitiv- oder Dativlesart, kein Bezug.
            // Paket 8a: Die Präpositionalgruppe innerhalb einer passivischen Infinitivgruppe („Gewissheit von jemandem beobachtet zu
            // werden“) gehört zum Infinitiv (Agens-Gruppe), nicht zum Bezugsnomen; sie blockiert den Bezug nicht.
            if erstes.is_some_and(|e| {
                matches!(e.text, "der" | "des" | "dem")
                    || (e.has_tag(|t| t.starts_with("PRP"))
                        && !(z >= 1 && passiv_before_zu(words, z - 1)))
            }) {
                continue;
            }
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Nomen direkt nach Praeposition (nach Moeglichkeit): Adverbialgruppe, der Infinitiv haengt am Verb.
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Vergleichsgefuege mit als/wie (so wenig als moeglich): kein Bezug zum Nomen.
            if i >= 1
                && (words[i - 1].has_tag(|t| t.starts_with("PRP"))
                    || matches!(&*lowercase(words[i - 1].text), "als" | "wie"))
            {
                continue;
            }
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Idiom „bei der Gelegenheit“ ist Adverbialgruppe; der Infinitiv haengt am Verb.
            // Paket 8a: nur das Idiom „bei der Gelegenheit“; bei anderen Nomen hängt die Gruppe am Nomen („bei der Absicht, zu gehen“).
            if i >= 2
                && lowercase(words[i - 2].text) == "bei"
                && lowercase(words[i - 1].text) == "der"
                && nomen_idiom_gelegenheit(w)
            {
                continue;
            }
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Idiom „zu wuenschen uebrig lassen“ ist festes Gefuege; kein Komma nach dem Nomen.
            if words
                .get(z + 2)
                .is_some_and(|n| lowercase(n.text) == "übrig")
            {
                continue;
            }
            // GL2C-0920-P4 (Runde 2): „daran gedacht das Angebot noch einmal genau zu prüfen“: das Verweiswort regiert die zu-Gruppe
            // (KOMMA-0007 nach „gedacht“); das Nomen nach dem Artikel ist nur Objekt im Infinitivgefüge. Kein zweiter Befund.
            if i >= 1
                && words[i - 1].has_tag(|t| t.starts_with("ART"))
                && words[..i - 1]
                    .iter()
                    .any(|x| x.has_tag(|t| t.starts_with("ADV:PRO")))
            {
                continue;
            }
            // RK24 P7 (KOMMA-0003 Version 2): Steht ein Regent mit zu-Infinitiv davor („versuchte die Chance sofort zu nutzen“), ist das Nomen
            // Objekt des Infinitivs; das Komma gehört hinter den Regenten, nicht hinter das Nomen.
            if words[..i].iter().any(regent_zu_verb) {
                continue;
            }
            // GLP1-014 (RA, Fachurteil G27): Nomen aus der Liste nomen_zu mit erweiterter Gruppe ist sicher; Adjektive bleiben 850.
            let nomen = w.an.iter().any(|x| {
                x.tag.starts_with("SUB") && liste::nomen_zu(&x.lemma) && x.tag.contains(":SIN")
            });
            // P6a (Beurteilung KOMMA-0003, „leicht zu betrügen“, „schwer eindeutig zu bestimmen“): bloßes zu + Infinitiv ohne
            // Ergänzung hat keine Kommapflicht. Die Prüfung gilt für Adjektive; Nomen behalten ihre Regel.
            if !nomen
                && words[i + 1..z]
                    .iter()
                    .all(|x| x.has_tag(|t| t.starts_with("ADV") || t.starts_with("ADJ")))
                && gruppe_bloss(words, z)
            {
                continue;
            }
            befund(ctx, w, if nomen { KONF_0003_SICHER } else { KONF_0003 });
            // Paket 8a: Nomenbezug mit erweiterter Gruppe: das schließende Komma hinter dem Infinitiv gehört dazu, wenn direkt
            // danach das finite Verb des übergeordneten Satzes folgt.
            if nomen {
                closing_after_zu(ctx, words, z);
            }
        }
    }
    if !second_run() {
        schluss_ueber_teilgrenze(ctx, teile);
    }
}

/// F5b: the part `teile[teil_index]` is an infinitive group that the comma before it already sets off, and the noun group with
/// its head at `noun` can be an object of the infinitive behind `zu`. RW 2024 § 73 E1: the infinite clause is set off as a whole
/// by one comma, its object stands inside it without a comma („Sie riet ihm, Kontakt mit seinem Kontrahenten aufzunehmen.“).
/// All of these hold: a comma closes the part before; the noun group opens the part; the part has no finite verb of its own (with
/// one the group can be its subject: „…, den Plan sofort zu ändern war nötig“); the group has an accusative or dative reading and
/// one frame of the infinitive in the valence data has a free slot for that case, next to the other objects of the group
/// (frame_takes). A verb that the data do not list decides nothing: the finding stays.
fn object_of_separated_group(teile: &[Part], teil_index: usize, noun: usize, zu: usize) -> bool {
    let Some(words) = teile.get(teil_index).map(|teil| teil.words) else {
        return false;
    };
    let after_comma = teil_index
        .checked_sub(1)
        .and_then(|before| teile.get(before))
        .is_some_and(|before| before.boundary == Boundary::Comma);
    if !after_comma || words.iter().any(clearly_finite) {
        return false;
    }
    let Some((start, readings)) = group_readings(words, noun, 0) else {
        return false;
    };
    if start != 0 {
        return false;
    }
    let Some(infinitive) = words.get(zu + 1) else {
        return false;
    };
    let noun_slots = case_slots(&readings);
    let others = other_objects(words, noun + 1, zu);
    infinitive.an.iter().any(|a| {
        tags::ver_inf(&a.tag)
            && valenz::verb(&a.lemma).is_some_and(|entry| {
                entry
                    .rahmen
                    .iter()
                    .any(|frame| frame_takes(frame, noun_slots, &others))
            })
    })
}

/// Case slots of an infinitive as bits: accusative object, dative object.
const SLOT_ACCUSATIVE: u8 = 1;
const SLOT_DATIVE: u8 = 2;

/// Word classes of a pronoun that fills an object slot on its own („ihm“, „sie“, „sich“).
const OBJECT_PRONOUN_CLASSES: [&str; 2] = ["PRO:PER", "PRO:REF"];

/// The object slots the readings can fill. Case codes of a reading: 2 dative, 3 accusative.
fn case_slots(readings: &[Lz]) -> u8 {
    readings.iter().fold(0, |slots, reading| match reading.kas {
        3 => slots | SLOT_ACCUSATIVE,
        2 => slots | SLOT_DATIVE,
        _ => slots,
    })
}

/// The object slots of the other groups in `from..zu`: noun groups and personal or reflexive pronouns with an accusative or
/// dative reading. A group behind a preposition is no object, and a time measure is an adverbial („nächste Woche“).
fn other_objects(words: &[Wd], from: usize, zu: usize) -> Vec<u8> {
    let end = zu.min(words.len());
    let mut found: Vec<u8> = Vec::new();
    let mut add = |start: usize, readings: &[Lz]| {
        let after_preposition =
            start > 0 && words[start - 1].an.iter().any(|a| a.tag.starts_with("PRP"));
        let slots = case_slots(readings);
        if !after_preposition && slots != 0 {
            found.push(slots);
        }
    };
    // Noun groups first: their determiners are no pronouns („den Kollegen“; „den“ has a pronoun reading too).
    let mut in_group = vec![false; end];
    for at in from..end {
        if !words[at].first_upper() {
            continue;
        }
        if let Some((start, readings)) = group_readings(words, at, from) {
            for covered in &mut in_group[start..=at] {
                *covered = true;
            }
            if !tags::time_measure(words[at].text) {
                add(start, &readings);
            }
        }
    }
    for at in from..end {
        if !in_group[at] && !words[at].first_upper() {
            add(at, &lz_word(&words[at], &OBJECT_PRONOUN_CLASSES));
        }
    }
    found
}

/// One frame of the infinitive („pflicht|fakultativ“) takes the noun group as an object next to the other objects of the
/// group: every object gets a slot of its own. With another group in the only slot the noun could fill, the infinitive has
/// its object already and the noun governs the group („die Absicht das Haus zu verkaufen“).
fn frame_takes(frame: &'static str, noun_slots: u8, others: &[u8]) -> bool {
    let (required, optional) = valenz::frame_tokens(frame);
    let frame_slots = required
        .iter()
        .chain(&optional)
        .fold(0, |slots, token| match *token {
            "akk" => slots | SLOT_ACCUSATIVE,
            "dat" => slots | SLOT_DATIVE,
            _ => slots,
        });
    let noun = noun_slots & frame_slots;
    if noun == 0 {
        return false;
    }
    let rivals: Vec<u8> = others
        .iter()
        .map(|slots| slots & frame_slots)
        .filter(|slots| *slots != 0)
        .collect();
    match rivals.as_slice() {
        [] => true,
        [other] => {
            (noun & SLOT_ACCUSATIVE != 0 && other & SLOT_DATIVE != 0)
                || (noun & SLOT_DATIVE != 0 && other & SLOT_ACCUSATIVE != 0)
        }
        _ => false,
    }
}

/// RK24i (§ 73 E1, preposed group): an extended zu-Infinitivgruppe in the Vorfeld of the first Teilsatz takes its closing comma after the
/// infinitive ("Den Weg über die Berge zu nehmen, beschloss er"). A bare zu + infinitive is free (E2), so at least two words must precede zu.
/// Stays silent when the group is the subject of a copula clause ("Ihr Ziel zu erreichen war schwer": reading open) or when a noun directly
/// before zu governs the group itself ("Die Chance zu entkommen war gering": E2).
fn preposed_group_comma(ctx: &mut Ctx, words: &[Wd]) {
    let Some(z) = zu_position(words, 0) else {
        return;
    };
    let copula = words.get(z + 2).is_some_and(|v| {
        v.an.iter().any(|x| {
            matches!(
                &*x.lemma,
                "sein" | "werden" | "bleiben" | "haben" | "scheinen" | "heißen" | "gelten"
            )
        })
    });
    let governed_by_noun = words[z - 1].an.iter().any(|x| {
        x.tag.starts_with("SUB")
            && (liste::bezugsnomen(&x.lemma) || noun_takes_bare_infinitive(&x.lemma))
    });
    if z >= 2 && !copula && words.len() > z + 3 && !governed_by_noun {
        closing_after_zu(ctx, words, z);
    }
}

/// RK24i: nouns that carry a bare zu-infinitive as attribute ("in seiner Art zu reden", "die Kunst zu leben"). The noun before zu governs
/// the group (E2) and is not its object, so the preposed-group rule stays silent.
fn noun_takes_bare_infinitive(lemma: &str) -> bool {
    matches!(
        lemma,
        "Art"
            | "Weise"
            | "Kunst"
            | "Angst"
            | "Freude"
            | "Mühe"
            | "Spaß"
            | "Kraft"
            | "Aussicht"
            | "Gefahr"
            | "Furcht"
            | "Sorge"
            | "Verlangen"
            | "Drang"
            | "Neigung"
            | "Möglichkeiten"
    )
}

/// RK24i (§ 73 E4): "es gibt" with zu-infinitive ("Es gibt viel im Garten zu tun") forms a multi-part predicate: no comma, no finding.
fn is_es_gibt(v: &Wd, words: &[Wd], a: usize) -> bool {
    v.an.iter().any(|x| &*x.lemma == "geben")
        && ((a >= 1 && words[a - 1].text.eq_ignore_ascii_case("es"))
            || words
                .get(a + 1)
                .is_some_and(|n| n.text.eq_ignore_ascii_case("es")))
}

/// RK24i (§ 73 E1): verbs that require the comma when the extended group stands in the Nachfeld of a closed Satzklammer ("Er hat beschlossen
/// sein Haus zu verkaufen"). They form no multi-part predicate (E4) and are not structurally ambiguous (2.5.5).
fn closed_bracket_e1_verb(lemma: &str) -> bool {
    matches!(
        lemma,
        "beschließen"
            | "beschliessen"
            | "planen"
            | "hoffen"
            | "bedauern"
            | "bereuen"
            | "ablehnen"
            | "befürchten"
    )
}

/// Verbs that may construct as a multi-part predicate ("plante das Haus zu verkaufen" with the zu-Infinitiv in the middle field).
/// RW 2024 § 73 requires the comma for an infinite subordinate clause (E1); only E2, E4 and the verbs that 2.5.5 names as structurally ambiguous leave
/// the comma open. 2.5.5 lists its verbs with "z. B." (versuchen, erlauben, beabsichtigen, versprechen, gestatten, probieren, wagen); planen and vorhaben
/// are not named there, so a hint (by analogy, precision before recall) replaces the error. hoffen and beschließen are shown with the comma in the
/// source itself and stay errors (O-2026-11-02d, corrected).
fn optional_coherent(v: &Wd) -> bool {
    v.an.iter()
        .any(|x| matches!(&*x.lemma, "planen" | "vorhaben"))
}

/// RK24i: the group begins with a non-negating adverb or predicative adjective ("pünktlich zu kommen").
fn starts_with_adverbial(group: &[Wd]) -> bool {
    group.first().is_some_and(|x| {
        !x.declared
            && x.has_tag(|t| t.starts_with("ADV") || (t.starts_with("ADJ") && t.contains(":PRD")))
            && !tags::negation(&lowercase(x.text))
    })
}

/// Paket 8a: schließendes Komma nach einer eingeschobenen, erweiterten Infinitivgruppe mit Nomenbezug. Die Gruppe endet mit dem
/// Infinitiv an Position z+1; folgt unmittelbar ein finites Verb (kein Komma, keine Konjunktion), fehlt das Komma dazwischen.
/// Befund mit Ersatz „Infinitiv,“ (Einfügung hinter dem Infinitiv, MinimalInsert).
fn closing_after_zu(ctx: &mut Ctx, words: &[Wd], z: usize) {
    let (Some(inf), Some(verb)) = (words.get(z + 1), words.get(z + 2)) else {
        return;
    };
    if inf.declared || verb.declared || !verb.any_finite() || verb.has_tag(|t| t.starts_with("KON"))
    {
        return;
    }
    finding_closing(ctx, inf, KONF_0003_SICHER, verb);
}

/// Paket 8a: schließendes Komma über eine Teilsatzgrenze hinweg. Das Bezugsnomen steht am Ende des vorangehenden Teilsatzes und
/// ist durch ein Komma abgetrennt (das öffnende Komma ist gesetzt); die erweiterte Gruppe beginnt im folgenden Teilsatz.
/// Beispiel: „Die Gewissheit, von jemandem beobachtet zu werden ließ ihn erstarren.“ (Komma hinter „werden“ fehlt).
fn schluss_ueber_teilgrenze(ctx: &mut Ctx, teile: &[Part]) {
    for pair in teile.windows(2) {
        let (vor, nach) = (&pair[0], &pair[1]);
        if vor.rede || nach.rede || vor.boundary != Boundary::Comma {
            continue;
        }
        let Some(bezug) = vor.words.last() else {
            continue;
        };
        if bezug.declared
            || !bezug.an.iter().any(|x| {
                x.tag.starts_with("SUB") && liste::nomen_zu(&x.lemma) && x.tag.contains(":SIN")
            })
        {
            continue;
        }
        let words = nach.words;
        let Some(z) = zu_position_passiv(words, 0) else {
            continue;
        };
        // Bloßes „beobachtet zu werden“ ist nicht erweitert (siehe oben).
        if z == 1 && passiv_before_zu(words, 0) {
            continue;
        }
        closing_after_zu(ctx, words, z);
    }
}

/// P6a: bloßes zu + Infinitiv (keine Ergänzung nach dem Infinitiv). Nach dem Infinitiv folgt nichts, das zu ihm gehört: Satzende,
/// Konjunktion, ein weiteres zu, ein finites Wort.
fn gruppe_bloss(words: &[Wd], z: usize) -> bool {
    match words.get(z + 2) {
        None => true,
        Some(f) => {
            !f.declared
                && (f.any_finite()
                    || lowercase(f.text) == "zu"
                    || f.an
                        .iter()
                        .any(|x| x.tag.starts_with("KON") && !x.tag.starts_with("KON:INF")))
        }
    }
}

/// Bezugsnomen ohne Erweiterung (D4c): das Wort direkt vor „zu“ ist ein Bezugsnomen (liste::bezugsnomen) und nach dem
/// Infinitiv folgt nichts, das zu ihm gehoert (Satzende, Konjunktion oder finites Verb). Dann ist das Komma fakultativ
/// (Q-N01 § 73, Textauszug Z. 13990–14002: nicht-erweiterter zu-Infinitiv als Wortgruppe oder infiniter Nebensatz),
/// kein Befund. Ein Objekt zwischen Nomen und zu („das Haus zu verkaufen“) ist Erweiterung und bleibt Befund. O(1).
/// Für den Verbzweig (I1) gilt diese Prüfung unverändert, auch mit einem Adverb vor dem Bezugsnomen („kaum Zeit zu schlafen“).
fn bezug_ohne_erweiterung(words: &[Wd], z: usize) -> bool {
    let Some(n) = z.checked_sub(1).and_then(|k| words.get(k)) else {
        return false;
    };
    if n.declared
        || !n
            .an
            .iter()
            .any(|x| x.tag.starts_with("SUB") && liste::bezugsnomen(&x.lemma))
    {
        return false;
    }
    match words.get(z + 2) {
        None => true,
        Some(f) => {
            !f.declared
                && (f.any_finite()
                    || f.an
                        .iter()
                        .any(|x| x.tag.starts_with("KON") && !x.tag.starts_with("KON:INF")))
        }
    }
}

/// Nomenzweig (I2, M3-D7): wie bezug_ohne_erweiterung, aber nur, wenn das Bezugsnomen w[i] unmittelbar vor „zu“ steht
/// (z == i + 1). Ein Objekt dazwischen („die Idee ein Angebot zu prüfen“) erweitert die Gruppe und bleibt Befund. O(1).
fn nomen_ohne_erweiterung(words: &[Wd], i: usize, z: usize) -> bool {
    z == i + 1 && bezug_ohne_erweiterung(words, z)
}

/// Festes Gefuege ohne Komma vor dem zu-Infinitiv (Vorgabe M2-D4b, konservativ; kein Normbeleg im Textauszug).
fn festes_gefuege(v: &Wd, words: &[Wd], z: usize) -> bool {
    let Some(inf) = words.get(z + 1) else {
        return false;
    };
    v.an.iter().any(|x| {
        inf.an
            .iter()
            .any(|y| liste::festes_gefuege(&x.lemma, &y.lemma))
    })
}

/// Verb mit moeglichem Akkusativobjekt vor dem zu-Infinitiv: folgt nach dem Verb (ohne Adverbien und Negation) eine
/// Nominal- oder Pronominalgruppe, ist Objektkontrolle oder Verbgruppe nicht eindeutig (kein Befund). O(w).
fn akk_ambiguous(v: &Wd, words: &[Wd], a: usize) -> bool {
    if !v.an.iter().any(|x| liste::akk_ambiguous(&x.lemma)) {
        return false;
    }
    let mut k = a + 1;
    while let Some(w) = words.get(k) {
        if w.declared {
            return false;
        }
        if w.has_tag(|t| t.starts_with("ADV")) || tags::negation(&lowercase(w.text)) {
            k += 1;
            continue;
        }
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Nominal- oder Pronominalgruppe nach glauben, meinen, suchen: Objektkontrolle, Komma fakultativ.
        return w.has_tag(|t| {
            tags::any_prefix(
                t,
                &[
                    "ART",
                    "PRO:POS",
                    "PRO:DEM",
                    "PRO:IND",
                    "PRO:PER:AKK",
                    "PRO:PER:DAT",
                    "SUB",
                    "EIG",
                ],
            )
        }) || w.has_tag(|t| t.starts_with("ADJ") && !t.contains(":PRD"));
    }
    false
}

/// RA (GLP1-013, Fachurteil G27): sicherer Teilzweig für den zu-Infinitiv nach dem Verb v. bedauern, bereuen, hoffen sind sicher
/// (§ 73 E1-Beispiele). versuchen, wagen, beginnen sind nur verbfinal E4 (mehrteilig); in Verbzweit braucht die erweiterte
/// Gruppe das Komma, also sicher. glauben und suchen (im Sinn von versuchen) sind sicher, solange die Gruppe vor dem zu-Infinitiv
/// kein Präpositionalobjekt enthält; „in“ (suchte in die Weite zu dringen) zählt als Lokaladverbial. O(w) je Gruppe.
fn certain_verb(v: &Wd, words: &[Wd], a: usize, z: usize) -> bool {
    // RA (Koordinator, Runde 2): Phasen- und Wagnisverben (beginnen, wagen, versuchen, suchen) gehören nicht mehr hierher, siehe phase_wagnis_offen.
    if v.an
        .iter()
        .any(|x| matches!(&*x.lemma, "bedauern" | "bereuen" | "hoffen"))
    {
        return true;
    }
    let gruppe = &words[a + 1..z];
    v.an.iter().any(|x| &*x.lemma == "glauben")
        && gruppe
            .iter()
            .filter(|x| x.has_tag(|t| t.starts_with("PRP")))
            .all(|x| &*lowercase(x.text) == "in")
}

/// RA (Gegenfall AT-D-28, offene Entscheidung für Opus): unpersönliches Phasenverb mit Subjekt „es“ („Es beginnt bald zu schneien.“)
/// bleibt wie bisher E4 und ohne Komma-Befund; die Fachurteil-Ausnahme für beginnen gilt nur mit persönlichem Subjekt.
fn expletiv_beginnen(v: &Wd, words: &[Wd], a: usize) -> bool {
    v.an.iter().any(|x| &*x.lemma == "beginnen")
        && a >= 1
        && words[a - 1].text.eq_ignore_ascii_case("es")
}

/// RA (GLP1-013, Fachurteil G27): bekommen mit zu essen, zu trinken, zu sehen, zu hören ist mehrteiliges Prädikat (E4): kein Komma,
/// kein Befund. Andere Infinitive nach bekommen bleiben bei der allgemeinen Regel.
fn mehrteilig_bekommen(v: &Wd, words: &[Wd], z: usize) -> bool {
    v.an.iter().any(|x| &*x.lemma == "bekommen")
        && words.get(z + 1).is_some_and(|inf| {
            matches!(inf.text, "essen" | "trinken" | "sehen" | "hören" | "hoeren")
        })
}

/// Ein Befund mit Ersatz "Anker," (Einfuegung hinter dem Anker, MinimalInsert).
fn befund(ctx: &mut Ctx, anker: &Wd, konf: u16) {
    finding_kind(ctx, anker, konf, Kind::Error, None);
}

/// Befund mit wählbarer Art. `alternativ`: Wort, hinter dem das Komma ebenso stehen könnte (§ 73 E3, Zuordnung offen).
/// Dann kein automatischer Ersatz (SuggestOnly); die Alternative steht in den Erklärungsmerkmalen und im Bezug.
fn finding_kind(ctx: &mut Ctx, anker: &Wd, konf: u16, art: Kind, alternativ: Option<&Wd>) {
    finding_for(ctx, anker, anker, konf, art, alternativ);
}

/// F5b (Z2): the pronominal adverb among `between` (the words between the verb and „zu“) that is a correlate of the verb: its
/// preposition is one the verb governs by the valence data („bestehen auf“: „darauf“; „denken an“: „daran“). RW 2024 § 73 E1:
/// the infinite clause depends on the correlate in the main clause and is set off behind it („Er hatte darauf gehofft, die Wahl
/// zu gewinnen.“). A pronominal adverb that the verb does not govern can belong to the infinitive („Er versuchte, darauf zu
/// achten.“) and decides nothing.
fn correlate_of_verb<'w, 'a>(verb: &Wd, between: &'w [Wd<'a>]) -> Option<&'w Wd<'a>> {
    between.iter().find(|word| {
        let lower = word.lower();
        // „dar“ before a vowel („darauf“), „da“ before a consonant („dazu“).
        let Some(preposition) = lower
            .strip_prefix("dar")
            .filter(|rest| rest.starts_with(['a', 'e', 'i', 'o', 'u', 'ü']))
            .or_else(|| lower.strip_prefix("da"))
        else {
            return false;
        };
        !word.declared
            && valenz::praeposition(preposition).is_some()
            && verb.an.iter().any(|a| {
                a.tag.starts_with("VER")
                    && valenz::verb(&a.lemma)
                        .is_some_and(|entry| valenz::praep_contains(entry.rahmen, preposition))
            })
    })
}

/// Like finding_kind, with the governing word `regent` given apart from the anchor: the level follows the regent, the comma
/// stands behind the anchor.
fn finding_for(
    ctx: &mut Ctx,
    regent: &Wd,
    anker: &Wd,
    konf: u16,
    art: Kind,
    alternativ: Option<&Wd>,
) {
    // Optionally coherent subject-control verbs: the missing comma is only a hint (the comma shows the reading, RW 2024 § 73 E4 and 2.5.5).
    let art = if art == Kind::Error && optional_coherent(regent) {
        Kind::Hint
    } else {
        art
    };
    let Some(rule) = rule_index(if second_run() { ID_0094 } else { ID_0003 }) else {
        return;
    };
    // Zweiter Durchlauf: Befunde an einer Einfügestelle, die schon ein Befund belegt, entfallen (keine Doppelbefunde mit KOMMA-0003 und den Paketregeln).
    if second_run() {
        if art != Kind::Error {
            return;
        }
        // Ein Hinweis von KOMMA-0003 an derselben Stelle („Adverb könnte zur Gruppe gehören“) wird durch den eindeutigen Befund ersetzt; jeder
        // andere Befund an der Stelle bleibt, der neue entfällt.
        let alt = rule_index(ID_0003);
        if ctx
            .out
            .iter()
            .any(|f| f.insertion == anker.end && !(Some(f.rule) == alt && f.kind == Kind::Hint))
        {
            return;
        }
        ctx.out
            .retain(|f| !(f.insertion == anker.end && Some(f.rule) == alt && f.kind == Kind::Hint));
    }
    let mut evidence = vec![
        ev("anchor", anker.text),
        ev("conjunction", "zu"),
        ev("expected", "comma"),
        ev("structure", "infinitive"),
    ];
    let (safety, related) = match alternativ {
        Some(a) => {
            evidence.push(ev("alternative", a.text));
            (EditSafety::SuggestOnly, vec![(a.start, a.end)])
        }
        None => (EditSafety::MinimalInsert, Vec::new()),
    };
    ctx.push_with_kind(
        Finding {
            rule,
            start: anker.start,
            end: anker.end,
            insertion: anker.end,
            related,
            repl: vec![Replacement {
                value: format!("{},", anker.text),
                safety,
            }],
            konfidenz: konf,
            evidence,
        },
        art,
    );
}

/// Paket 8a: Befund für das schließende Komma hinter dem Infinitiv (Anker). `verb`: finites Verb des übergeordneten Satzes, das die
/// eingeschobene Gruppe fortsetzt. Liegt an der Einfügeposition schon ein Befund, entfällt er (keine Doppelbefunde).
fn finding_closing(ctx: &mut Ctx, anker: &Wd, konf: u16, verb: &Wd) {
    let Some(rule) = rule_index(ID_0003) else {
        return;
    };
    if ctx.out.iter().any(|f| f.insertion == anker.end) {
        return;
    }
    let evidence = vec![
        ev("anchor", anker.text),
        ev("conjunction", "zu"),
        ev("verb", verb.text),
        ev("expected", "comma"),
        ev("structure", "infinitive-closing"),
    ];
    ctx.push_with_kind(
        Finding {
            rule,
            start: anker.start,
            end: anker.end,
            insertion: anker.end,
            related: Vec::new(),
            repl: vec![Replacement {
                value: format!("{},", anker.text),
                safety: EditSafety::MinimalInsert,
            }],
            konfidenz: konf,
            evidence,
        },
        Kind::Error,
    );
}

/// RK24 P7: In der Gruppe steht ein Nomen mit Infinitivergänzung („fasste den Entschluss ihre Wohnung zu kündigen“): der Regent der Gruppe ist das Nomen
/// (KOMMA-0092), nicht das Verb davor; der Verbzweig meldet im zweiten Durchlauf nicht.
fn nomen_in_group(gruppe: &[Wd]) -> bool {
    gruppe
        .iter()
        .any(|x| x.first_upper() && !x.declared && super::p7::nomen_class(x))
}

/// Hauptverb: finit lesbares Vollverb (alle Analysen VER, ohne Hilfs- und Modalverblesart), nicht in den Listen
/// E4, 2.5.5, Funktionsverb und ohne Beleg ausgeschlossen. Mehrdeutige finite Formen sind an Zweitposition finit.
fn hauptverb(v: &Wd) -> bool {
    finites_vollverb(v)
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Verbausschluss-Liste (Phasenverben, E4, 2.5.5, Funktionsverb, vermoegen); siehe liste.rs.
        && !v.an.iter().any(|x| liste::verb_excluded(&x.lemma))
}

/// Finites Vollverb an Zweitposition: kein Hilfs- oder Modalverb. Für die Verben der Fachurteile (Phasen- und Wagnisverben, bedauern,
/// bereuen, hoffen, glauben) zählen Partizip-II-Lesarten nicht als Gegenlesart, denn an Zweitposition ist nur die finite Lesart
/// möglich („versuchte“, „bedauerte“). Bei anderen Verben bleibt die bisherige Prüfung unverändert (keine neuen Befunde ohne Beleg).
/// RA, Lexikgrenze d (Koordinator, Runde 2).
fn finites_vollverb(v: &Wd) -> bool {
    let fachurteil_verb = v.an.iter().any(|x| {
        wagnis_lemma(&x.lemma) || matches!(&*x.lemma, "bedauern" | "bereuen" | "hoffen" | "glauben")
    });
    !v.declared
        && v.any_finite()
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Hilfs- oder Modalverb an Zweitposition ist kein Hauptverb des Infinitivbefunds.
        && v.an.iter().filter(|x| !(fachurteil_verb && x.tag.starts_with("PA2"))).all(|x| x.tag.starts_with("VER:") && !x.tag.starts_with("VER:AUX") && !x.tag.starts_with("VER:MOD"))
}

/// Phasen- und Wagnisverben (Koordinator, Runde 2): beginnen, anfangen, fangen, aufhören, fortfahren, wagen, versuchen, wünschen
/// und suchen im Sinn von versuchen (nur ohne Präpositionalobjekt außer „in“).
fn wagnis_lemma(lemma: &str) -> bool {
    matches!(
        lemma,
        "beginnen"
            | "anfangen"
            | "fangen"
            | "aufhören"
            | "aufhoeren"
            | "fortfahren"
            | "wagen"
            | "versuchen"
            | "wünschen"
            | "wuenschen"
            | "suchen"
    )
}

/// Finites Phasen- oder Wagnisverb an Zweitposition.
fn phase_wagnis_lemma_verb(v: &Wd) -> bool {
    v.an.iter().any(|x| wagnis_lemma(&x.lemma)) && finites_vollverb(v)
}

/// Die erweiterte Gruppe nach einem Wagnis- oder Phasenverb: bei suchen nur ohne Präpositionalobjekt außer „in“.
fn wagnis_group_fits(v: &Wd, words: &[Wd], k: usize, z: usize) -> bool {
    if !v.an.iter().any(|x| &*x.lemma == "suchen") {
        return true;
    }
    words[k + 1..z]
        .iter()
        .filter(|x| x.has_tag(|t| t.starts_with("PRP")))
        .all(|x| &*lowercase(x.text) == "in")
}

/// Die Gruppe besteht nur aus Negationen (bedeutungsabhängig: „er wagte nicht zu sprechen“, Koordinator c).
fn group_only_negation(gruppe: &[Wd]) -> bool {
    !gruppe.is_empty()
        && gruppe.iter().all(|x| {
            !x.declared
                && (x.has_tag(|t| t.starts_with("NEG")) || tags::negation(&lowercase(x.text)))
        })
}

/// Verbzweit mit Phasen- oder Wagnisverb als finitem Vollverb („Er begann das Buch zu lesen“): die Gruppe kann im Mittelfeld stehen,
/// das Komma ist also möglich, aber nicht verlangt. Option „Komma möglich“; nur Negation als Gruppe ergibt einen neutralen Hinweis.
/// Keine Meldung bei Akkusativ-Mehrdeutigkeit (glauben, meinen, suchen) oder unpersönlichem „es beginnt“.
fn phase_wagnis_open(ctx: &mut Ctx, words: &[Wd], a: usize) {
    let Some(v) = words.get(a) else { return };
    if akk_ambiguous(v, words, a) || expletiv_beginnen(v, words, a) {
        return;
    }
    let Some(z) = zu_position(words, a + 1) else {
        return;
    };
    if !wagnis_group_fits(v, words, a, z) {
        return;
    }
    if group_only_negation(&words[a + 1..z]) {
        finding_kind(ctx, v, KONF_0003, Kind::Hint, None);
    } else {
        finding_kind(ctx, v, KONF_0003, Kind::Option, None);
    }
}

/// Geschlossene Satzklammer: Hilfs- oder Modalverb an Zweitposition, danach das Phasen- oder Wagnisverb als zweiter Klammerteil
/// (Partizip II oder Infinitiv) und die erweiterte zu-Gruppe im Nachfeld. RK24i: for verbs without structural ambiguity (closed_bracket_e1_verb,
/// "Er hat beschlossen sein Haus zu verkaufen") this is a certain error (§ 73 E1); for phase and venture verbs (2.5.5) only the option
/// "comma possible". A group consisting only of a negation stays a hint.
/// Zwischen Hilfsverb und Klammerverb darf kein Verweiswort stehen; dafür meldet OG-DE-KOMMA-0007.
fn phase_wagnis_closed(ctx: &mut Ctx, words: &[Wd], a: usize) {
    let Some(h) = words.get(a) else { return };
    if h.declared
        || !h.any_finite()
        || !h
            .an
            .iter()
            .any(|x| x.tag.starts_with("VER:AUX") || x.tag.starts_with("VER:MOD"))
    {
        return;
    }
    let Some(k) = (a + 1..words.len().min(a + 5)).find(|&k| {
        words[k]
            .an
            .iter()
            .any(|x| x.tag.starts_with("VER:") || x.tag.starts_with("PA2"))
    }) else {
        return;
    };
    let Some(klammer) = words.get(k) else { return };
    if klammer.declared
        || words[a + 1..k]
            .iter()
            .any(|x| super::liste_m3::verweiswort(&lowercase(x.text)))
    {
        return;
    }
    let is_e1_verb = klammer.an.iter().any(|x| {
        closed_bracket_e1_verb(&x.lemma)
            && (x.tag.starts_with("PA2") || x.tag.starts_with("VER:PA2") || tags::ver_inf(&x.tag))
    });
    if !klammer.an.iter().any(|x| {
        (wagnis_lemma(&x.lemma) || closed_bracket_e1_verb(&x.lemma))
            && (x.tag.starts_with("PA2") || x.tag.starts_with("VER:PA2") || tags::ver_inf(&x.tag))
    }) {
        return;
    }
    let Some(z) = zu_position(words, k + 1) else {
        return;
    };
    if !wagnis_group_fits(klammer, words, k, z) {
        return;
    }
    let gruppe = &words[k + 1..z];
    if group_only_negation(gruppe) {
        finding_kind(ctx, klammer, KONF_0003, Kind::Hint, None);
    } else if !is_e1_verb || starts_with_adverbial(gruppe) {
        // RK24i (§ 73 E4, 2.5.5): phase and venture verbs (beginnen, versuchen, wagen ...) are structurally ambiguous; the comma shows the reading, never an error (option).
        // A group that begins with an adverb ("pünktlich zu kommen") is not clearly in the Nachfeld either: option.
        finding_kind(ctx, klammer, KONF_0003, Kind::Option, None);
    } else {
        befund(ctx, klammer, KONF_0003_SICHER);
    }
}

/// Position des zu-Infinitivs (zu + Infinitiv) hinter einer nicht leeren Gruppe von Erweiterungswoertern ab start.
/// Die Gruppe darf Adverbien, Negation, Praepositionalgruppen und Nominalgruppen enthalten, aber keine Verben,
/// Konjunktionen, Infinitiv-Einleitungen und Pronomen ausserhalb einer Praepositionalgruppe. None sonst. O(w).
fn zu_position(words: &[Wd], start: usize) -> Option<usize> {
    zu_search(words, start, false)
}

/// Paket 8a: Position des zu-Infinitivs bei Nomenbezug. Das Partizip II vor „zu werden“ gehört dann zur Gruppe (Verbzweit-
/// und Adjektivbezug nutzen zu_position ohne diese Erweiterung, siehe Befundzweig I1 und I3).
fn zu_position_passiv(words: &[Wd], start: usize) -> Option<usize> {
    zu_search(words, start, true)
}

fn zu_search(words: &[Wd], start: usize, passiv: bool) -> Option<usize> {
    let mut k = start;
    let mut after_praep = false;
    loop {
        let w = words.get(k)?;
        // RK24 P7 (zweiter Durchlauf): Verb mit eingebettetem „zu“ („umzustellen“). Das Wort davor gilt als „zu“-Stelle, damit die Positionen hinter
        // dem Infinitiv (z + 2) und der Infinitiv (z + 1) wie beim getrennten „zu“ stimmen; eine Gruppe ohne weiteres Wort davor ist nicht erweitert.
        if second_run() && !w.declared && !w.first_upper() && w.has_tag(tags::ver_eiz) {
            return if k > start + 1 { Some(k - 1) } else { None };
        }
        if w.text == "zu" && !w.declared {
            let inf = words.get(k + 1)?;
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): zu nach Praeposition (zu dem Haus) oder ohne folgenden Infinitiv: kein zu-Infinitiv.
            if k == start
                || after_praep
                || inf.declared
                || !inf.has_tag(|t| t.starts_with("VER:INF"))
            {
                return None;
            }
            // „zu engen Mantel“: ein Nomen direkt nach dem Infinitiv macht eine attributive Lesart „zu + Adjektiv“ wahrscheinlich.
            // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): zu + Adjektiv + Nomen (zu engen Mantel) ist attributiv, kein zu-Infinitiv.
            if words
                .get(k + 2)
                .is_some_and(|n| !n.declared && n.has_tag(|t| t.starts_with("SUB")))
            {
                return None;
            }
            return Some(k);
        }
        // Paket 8a: Partizip II vor „zu werden“ (passivischer Infinitiv „beobachtet zu werden“) gehört zur Gruppe (nur mit passiv).
        if passiv && passiv_before_zu(words, k) {
            after_praep = false;
            k += 1;
            continue;
        }
        if !gruppenwort(w, after_praep) {
            return None;
        }
        after_praep = w.has_tag(|t| t.starts_with("PRP"));
        k += 1;
    }
}

/// Paket 8a: Das Nomen des Idioms „bei der Gelegenheit“ (Adverbialgruppe, der Infinitiv hängt am Verb).
fn nomen_idiom_gelegenheit(w: &Wd) -> bool {
    w.an.iter().any(|x| &*x.lemma == "Gelegenheit")
}

/// Paket 8a: Partizip II direkt vor „zu“, danach der Infinitiv „werden“ (passivisches Infinitivgefüge „beobachtet zu werden“).
/// Das Partizip gehört zur Infinitivgruppe; das Komma steht erst hinter „werden“ (RW 2024 § 73 E1: eingeschobener infiniter Nebensatz,
/// links und rechts ein Komma).
fn passiv_before_zu(words: &[Wd], k: usize) -> bool {
    let (Some(p), Some(zu), Some(inf)) = (words.get(k), words.get(k + 1), words.get(k + 2)) else {
        return false;
    };
    !p.declared
        && !zu.declared
        && zu.text == "zu"
        && p.has_tag(|t| t.starts_with("PA2") || t.starts_with("VER:PA"))
        && !inf.declared
        && inf
            .an
            .iter()
            .any(|x| x.tag.starts_with("VER:INF") && &*x.lemma == "werden")
}

/// Wort einer Erweiterungsgruppe vor zu. Pronomen nur innerhalb einer Praepositionalgruppe, Verben und Konjunktionen
/// nie. Infinitiv-Einleitungen (um, ohne, statt, anstatt, ausser, als) sind keine Erweiterung der Gruppe. O(K).
fn gruppenwort(w: &Wd, nach_praep: bool) -> bool {
    if w.declared {
        return false;
    }
    // RK24 P7 (zweiter Durchlauf): eine Zahl gehört zur Gruppe („bis 2030 alle Standorte umzustellen“), ebenso ein dem Lexikon unbekanntes
    // kleingeschriebenes Wort (fehlende Flexionsform eines Adjektivs: „am selben Abend“).
    if second_run() && (w.number || (w.an.is_empty() && !w.first_upper())) {
        return true;
    }
    // Unbekanntes großgeschriebenes Wort nach einer Praeposition: Eigenname (z. B. „nach Graz“).
    if w.an.is_empty() {
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): unbekanntes Wort ausserhalb einer Praepositionalgruppe bricht die Gruppe.
        return nach_praep && w.first_upper();
    }
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Infinitiv-Einleitungen (um, ohne, statt, anstatt, ausser) und als/wie brechen die Gruppe.
    if matches!(
        &*lowercase(w.text),
        "um" | "ohne" | "statt" | "anstatt" | "außer" | "als" | "wie"
    ) {
        return false;
    }
    // Nur reine Konjunktionen brechen die Gruppe („am“ hat auch eine Praepositionslesart).
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): reine Konjunktion beginnt einen neuen Satzteil und bricht die Gruppe.
    if w.an.iter().all(|a| a.tag.starts_with("KON")) {
        return false;
    }
    // Nominale Lesarten zuerst: „den“, „dem“ und „einen“ tragen auch Pronomen- oder Verblesarten, sind aber Artikel.
    if w.has_tag(|t| {
        tags::any_prefix(
            t,
            &[
                "ADV", "ART", "ADJ", "PRP", "SUB", "EIG", "PRO:POS", "PRO:DEM", "PRO:IND", "NEG",
            ],
        )
    }) {
        return true;
    }
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): finites Verb oder Partizip bricht die Gruppe (Verbgruppe, keine Erweiterung).
    if w.any_finite() || w.has_tag(|t| t.starts_with("PA2") || t.starts_with("VER:PA")) {
        return false;
    }
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Personal- oder Reflexivpronomen nur innerhalb einer Praepositionalgruppe (I3-Grenze).
    if w.has_tag(|t| t.starts_with("PRO:PER") || t.starts_with("PRO:REF")) {
        return nach_praep;
    }
    tags::negation(&lowercase(w.text))
}

/// I3: Objekt vor dem zu-Infinitiv bei raten, verbieten, freuen. Objekt ist ein Personalpronomen (Dativ oder Akkusativ)
/// oder eine Nominalgruppe (Artikel, Possessiv- oder Demonstrativwort, Adjektive, Substantiv). Danach muss eine Gruppe
/// mit Adverb, Negation oder Praepositionalgruppe bis zu + Infinitiv folgen (sonst ist das Objekt mehrdeutig, etwa bei
/// „verbot ihm den Weg zu gehen“). Anker: letztes Wort des Objekts. O(w).
fn objekt_before_zu<'a, 'b>(words: &'a [Wd<'b>], a: usize) -> Option<&'a Wd<'b>> {
    let i = a + 1;
    let w1 = words.get(i)?;
    // Reines Personalpronomen (ohne Artikel- oder Determinierer-Lesart) als Objekt.
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Personalpronomen als I3-Objekt nur ohne Artikel-, Possessiv- oder Demonstrativlesart.
    let ende = if !w1.declared
        && w1.has_tag(|t| t.starts_with("PRO:PER:AKK") || t.starts_with("PRO:PER:DAT"))
        && !w1.has_tag(|t| tags::any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "PRO:IND"]))
    {
        i + 1
    } else {
        let mut k = i;
        while k - i < 3 {
            match words.get(k) {
                Some(w)
                    if !w.declared
                        && w.has_tag(|t| {
                            tags::any_prefix(t, &["ART", "PRO:POS", "PRO:DEM", "ADJ"])
                        }) =>
                {
                    k += 1
                }
                _ => break,
            }
        }
        let head = words.get(k)?;
        // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): Objekt muss als Nominalgruppe mit Substantiv enden, sonst kein Objekt vor zu.
        if head.declared || !head.has_tag(|t| t.starts_with("SUB")) {
            return None;
        }
        k + 1
    };
    let erstes = words.get(ende)?;
    // Adverbial gebrauchte Adjektive („früh“) zaehlen wie Adverbien.
    // HEURISTISCH (ohne Normbeleg, nur unterdrückend; Regel bleibt likely): nach dem Objekt muss Adverb, Adjektiv, Praeposition oder Negation folgen (sonst mehrdeutig).
    if erstes.declared
        || !(erstes.has_tag(|t| tags::any_prefix(t, &["ADV", "ADJ", "PRP"]))
            || tags::negation(&lowercase(erstes.text)))
    {
        return None;
    }
    zu_position(words, ende)?;
    words.get(ende - 1)
}
