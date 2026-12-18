// KONGRUENZ-ABSTAND: subject-verb agreement across an inserted element or an attribute.
//  - OG-DE-KONGRUENZ-0064 (frame.rs): a noun phrase in the nominative opens the clause alone in its part, one to three inserted parts follow
//    (relative clause, subordinate clause, apposition, short parenthesis, all delimited by the same punctuation) and the finite verb follows
//    the insertion ("Die Kinder, die im Garten spielten, ist müde."). Main clause: the verb opens the part after the insertion. Subordinate
//    clause: the subjunction opens the part with the noun phrase and the finite verb closes the part after the insertion
//    ("Ich weiß, dass die Kinder, die hier waren, nicht kommt.").
//  - OG-DE-KONGRUENZ-0065 (attribute.rs): a singular noun phrase with a prepositional or genitive attribute and a plural verb ("Der Lehrer von den
//    Kindern sind streng"). The plural subject with a singular verb is KONGRUENZ-0038.
// A report needs all readings to contradict: the noun phrase has one number, no finite reading of the verb has this number in the third person,
// and no other nominative candidate stands in the verb's part (an object in the prefield: "..., sieht der Lehrer nicht"). The guards are shared
// with OG-DE-KONGRUENZ-0029 (agreement_guards.rs). The sentence scaffold (satz/) is not used: its subject choice is weak; these rules decide
// the subject themselves. Both rules also run in direct speech (G35/G40: a missing agreement has no attested colloquial variant); never in 1901.
mod attribute;
mod frame;
mod insertion;
mod opening;
#[cfg(test)]
mod tests;

use crate::contract::{Segmentation, Sentence};
use crate::rules::sicht::ViewCell;
use crate::rules::Ctx;

pub(crate) const ID_INSERTION: &str = "OG-DE-KONGRUENZ-0064";
pub(crate) const ID_ATTRIBUTE: &str = "OG-DE-KONGRUENZ-0065";
/// Error of the "likely" tier (E?). A promotion to E needs an independent measurement on a sealed set (G45).
const CONFIDENCE: u16 = 880;

pub fn check<'t>(
    ctx: &mut Ctx<'t, '_>,
    seg: &Segmentation,
    _sentence: &Sentence,
    part_idx: &[usize],
    cell: &ViewCell<'t>,
) {
    let Some(view) = cell.fetch(ctx, seg, part_idx) else {
        return;
    };
    if ctx.epoch == crate::rules::EPOCHE_1901 {
        return;
    }
    for part in &view.parts {
        attribute::check(ctx, view.word_range(part));
    }
    frame::check(ctx, view);
}
