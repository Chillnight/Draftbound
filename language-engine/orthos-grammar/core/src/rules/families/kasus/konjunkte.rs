// QG4 P5 (novel cross-check): the case of the second and further conjuncts under one preposition.
// OG-DE-KASUS-0003 (case after a preposition) and OG-DE-KASUS-0026 (plural without companion lacks the dative -n) look only at the phrase that
// directly follows the preposition. A conjunct behind "und", "oder" or a comma stands under the same preposition and takes the same case:
// "mit Anna und das Mädchen" -> "dem Mädchen", "von Papier und Blätter" -> "Blättern", "zu Hanna, Ben und das Fenster" -> "dem Fenster".
// Conditions (precision first):
// * closed class of pure prepositions with dative (mit, von, bei, aus, nach, zu) or accusative (für, durch, gegen); no postposition, no
//   conjunction or adverb reading, no further preposition directly after it;
// * a chain with at least one "und"/"oder" (a bare comma pair is an apposition: "mit Anna, der Lehrerin");
// * a member is a phrase with a companion (np_at) or a bare capitalised word; the first member of the chain is not checked here;
// * a member that could be the subject of a clause of its own is left alone: a finite verb behind it that agrees with it in number
//   ("... mit Anna und die Kinder spielten");
// * a genitive chain behind the member ("das Fenster des Hauses") and a member with only genitive readings stay silent.
// Complexity per sentence: O(W) preposition candidates with a chain of at most W members.
use super::np::{self, Kasus};
use crate::contract::EditSafety;
use crate::rules::families::p13::plural_dative_finding;
use crate::rules::sicht::SatzView;
use crate::rules::words::{Wd, TB_PRP};
use crate::rules::{ev, rule_index, Ctx, Finding, NO_INSERTION};

/// Pure prepositions with dative.
const DATIVE: &[&str] = &["mit", "von", "bei", "aus", "nach", "zu"];
/// Pure prepositions with accusative.
const ACCUSATIVE: &[&str] = &["für", "durch", "gegen"];

/// One member of a coordination chain: word range [start, end).
struct Member {
    start: usize,
    end: usize,
}

/// A capitalised word that is neither declared nor truncated can be a name or a noun.
fn bare_word(w: &Wd) -> bool {
    w.first_upper() && !w.declared && !w.truncated && !w.elided
}

/// A capitalised word that is a name (or unknown) and no common noun.
fn name_like(w: &Wd) -> bool {
    bare_word(w)
        && (w.an.is_empty()
            || (w.an.iter().any(|a| a.tag.starts_with("EIG"))
                && !w.an.iter().any(|a| a.tag.starts_with("SUB:"))))
}

/// Extent of the member that starts at word `start`: a phrase with companion, or one bare capitalised word.
fn member_at(ws: &[Wd], start: usize) -> Option<Member> {
    let w = ws.get(start)?;
    if let Some(np) = np::np_at(ws, start).filter(|n| n.start == start && !n.pron) {
        let has_det = w.an.iter().any(|a| np::is_det(&a.tag));
        if has_det || np.end == start + 1 {
            return Some(Member { start, end: np.end });
        }
    }
    bare_word(w).then_some(Member {
        start,
        end: start + 1,
    })
}

/// The chain of conjuncts that starts with the phrase [first, first_end) after a preposition. Returns the members and whether an
/// "und"/"oder" joins them.
fn chain(text: &str, ws: &[Wd], first: Member) -> (Vec<Member>, bool) {
    let mut members = vec![first];
    let mut conjunction = false;
    while let Some(last) = members.last() {
        let (Some(prev), Some(next)) = (
            last.end.checked_sub(1).and_then(|k| ws.get(k)),
            ws.get(last.end),
        ) else {
            break;
        };
        let gap = text
            .get(prev.end as usize..next.start as usize)
            .unwrap_or("x")
            .trim();
        let start = if gap == "," {
            last.end
        } else if gap.is_empty() && matches!(next.lower().as_ref(), "und" | "oder") {
            conjunction = true;
            last.end + 1
        } else {
            break;
        };
        let Some(member) = member_at(ws, start) else {
            break;
        };
        // After a comma only a bare word continues a list; a phrase with a companion starts an apposition or a clause of its own.
        // A comma joins only names ("zu Hanna, Ben und das Fenster"): "zu Fuß, Mann und Weib" is a list that is not governed by the preposition.
        if gap == ","
            && !(member.end == member.start + 1 && name_like(&ws[member.start]) && name_like(prev))
        {
            break;
        }
        members.push(member);
    }
    (members, conjunction)
}

/// The preposition phrase belongs to a verb: the first word to the left that is neither an adverb nor a personal pronoun is a verb and no noun
/// or name ("Er ging mit ...", "Sie sah ihn nur bei ..."). A noun in front ("Spielstunden mit den Kindern und keine ...") makes the phrase an
/// attribute and the coordination one of larger parts.
fn verb_to_the_left(ws: &[Wd], j: usize) -> bool {
    let mut k = j;
    let mut skipped = 0;
    while k > 0 {
        k -= 1;
        let w = &ws[k];
        let verb = w.an.iter().any(|a| a.tag.starts_with("VER:"));
        let noun = w.first_upper() || w.an.iter().any(|a| np::is_nomen(&a.tag));
        if verb && !noun {
            return true;
        }
        let light = super::is_adverb(w) || w.an.iter().any(|a| a.tag.starts_with("PRO:PER"));
        skipped += 1;
        if !light || skipped > 2 {
            return false;
        }
    }
    false
}

/// A verb reading (finite, infinitive or participle) in lower case behind the member: the member is the object or subject of that verb.
fn verb_to_the_right(ws: &[Wd], from: usize) -> bool {
    ws.get(from..).is_some_and(|rest| {
        rest.iter()
            .any(|w| !w.first_upper() && w.an.iter().any(|a| a.tag.starts_with("VER:")))
    })
}

/// A finite verb behind the member that agrees with it in number: the member is the subject of a clause of its own.
fn possible_subject(ws: &[Wd], member: &Member, plural: Option<bool>) -> bool {
    let Some(verb) = ws.get(member.end).filter(|w| w.any_finite()) else {
        return false;
    };
    let Some(plural) = plural else {
        return true;
    };
    let wanted = if plural { "PLU" } else { "SIN" };
    verb.an
        .iter()
        .filter_map(|a| crate::rules::tags::finite(&a.tag))
        .any(|f| f.number == wanted)
}

pub(super) fn check(ctx: &mut Ctx, sicht: &SatzView) {
    let ws = sicht.worte.as_slice();
    let Some(rule) = rule_index(super::ID_KASUS_0003) else {
        return;
    };
    let mut rede = vec![false; ws.len()];
    for part in &sicht.parts {
        for r in rede.iter_mut().take(part.end).skip(part.start) {
            *r = part.rede;
        }
    }
    for (j, prep) in ws.iter().enumerate() {
        let lower = prep.lower();
        let dative = DATIVE.contains(&lower.as_ref());
        if rede[j]
            || !(dative || ACCUSATIVE.contains(&lower.as_ref()))
            || !super::sicher(prep)
            || prep.tb() & TB_PRP == 0
            || prep.an.iter().any(|a| a.tag.starts_with("KON"))
        {
            continue;
        }
        // No postposition ("dem Gesetz nach") and no further preposition directly after it.
        if j > 0
            && ws.get(j - 1).is_some_and(|v| {
                np::nominal_word(v)
                    // a noun with a nominative or accusative reading carries the phrase as an attribute ("das Rascheln von Papier")
                    && !v.an.iter().any(|a| {
                        np::is_nomen(&a.tag) && (a.tag.contains(":NOM:") || a.tag.contains(":AKK:"))
                    })
                    && v.an
                        .iter()
                        .any(|a| a.tag.contains(":DAT:") || a.tag.contains(":GEN:"))
            })
        {
            continue;
        }
        if ws.get(j + 1).is_none_or(|n| n.tb() & TB_PRP != 0) {
            continue;
        }
        let Some(first) = member_at(ws, j + 1) else {
            continue;
        };
        let (members, conjunction) = chain(ctx.text, ws, first);
        if !conjunction
            || members.len() < 2
            || (j + 1..ws.len()).any(|k| rede[k] && k < members[members.len() - 1].end)
        {
            continue;
        }
        let (required, target) = if dative {
            (Kasus::Dat, "DAT")
        } else {
            (Kasus::Akk, "AKK")
        };
        for member in &members[1..] {
            let head = &ws[member.start];
            let has_det = head.an.iter().any(|a| np::is_det(&a.tag));
            if has_det {
                let Some(obj) = np::np_at(ws, member.start).filter(|n| n.end == member.end) else {
                    continue;
                };
                let readings = np::lesarten(ws, &obj);
                if readings.is_empty()
                    || readings.iter().any(|l| l.kasus == required)
                    || readings.iter().all(|l| l.kasus == Kasus::Gen)
                {
                    continue;
                }
                let plural = if readings.iter().all(|l| l.plural) {
                    Some(true)
                } else if readings.iter().all(|l| !l.plural) {
                    Some(false)
                } else {
                    None
                };
                if !verb_to_the_left(ws, j)
                    || verb_to_the_right(ws, member.end)
                    || possible_subject(ws, member, plural)
                    || ws
                        .get(member.end)
                        .is_some_and(|n| n.an.iter().any(|a| np::is_nomen(&a.tag)))
                {
                    continue;
                }
                let (Some(first_word), Some(last_word)) =
                    (ws.get(member.start), ws.get(member.end - 1))
                else {
                    continue;
                };
                let replacement =
                    np::replacement_kasus(ctx.lex, ctx.text, ws, &obj, &readings, target);
                if replacement.is_empty()
                    || ctx
                        .out
                        .iter()
                        .any(|f| f.start == first_word.start && f.end == last_word.end)
                {
                    continue;
                }
                let phrase = ctx
                    .text
                    .get(first_word.start as usize..last_word.end as usize)
                    .unwrap_or("")
                    .to_string();
                let best = replacement[0].clone();
                let safety = if replacement.len() > 1 {
                    EditSafety::SuggestOnly
                } else if member.end - member.start > 1 {
                    EditSafety::MultiToken
                } else {
                    EditSafety::SingleToken
                };
                let confidence = if np::genus_verlaesslich(ws, &obj) {
                    900
                } else {
                    880
                };
                ctx.push(Finding {
                    rule,
                    start: first_word.start,
                    end: last_word.end,
                    insertion: NO_INSERTION,
                    related: vec![(prep.start, prep.end)],
                    repl: replacement
                        .iter()
                        .map(|v| crate::contract::Replacement {
                            value: v.clone(),
                            safety,
                        })
                        .collect(),
                    konfidenz: confidence,
                    evidence: vec![
                        ev("conjunction", prep.text),
                        ev("anchor", &phrase),
                        ev("expected", &best),
                        ev(
                            "structure",
                            if dative { "den Dativ" } else { "den Akkusativ" },
                        ),
                        ev("coordination", "weiteres-konjunkt"),
                    ],
                });
            } else if dative && member.end == member.start + 1 && sicher_noun(head) {
                // A bare plural noun after a bare first member ("von Papier und Blätter") belongs to the same phrase even behind a noun.
                let all_bare = members.iter().all(|m| {
                    m.end == m.start + 1 && !ws[m.start].an.iter().any(|a| np::is_det(&a.tag))
                });
                if (verb_to_the_left(ws, j) || all_bare)
                    && !possible_subject(ws, member, Some(true))
                {
                    plural_dative_finding(ctx, prep, head, ws.get(member.end));
                }
            }
        }
    }
}

/// A noun with certain analysis (no unknown or declared word), capitalised, no compound reading.
fn sicher_noun(w: &Wd) -> bool {
    super::sicher(w) && w.first_upper() && !w.komp
}
