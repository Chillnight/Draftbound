// The stage "heuristic" of the attribution of speakers (package M3-2, guide §4.4, definition `speaker-heuristic-3`): it reads the spans that the
// stage "sure" left `unknown` with two rules, each only with a rule and an evidence, and says "vermutlich" (stage `heuristic`) for the ones
// it can read. A span that is already sure is never touched. When two rules name different characters for one span the result is `unknown`.
//
//   P `heuristic-pronoun`    the tag has a pronoun and the sentence directly in front of the speech begins with one bare name that fits it; the
//                            sentence and the tag have no sign of a second person (`heuristic-pronoun.mjs`, `person-signs.mjs`);
//   W `heuristic-alternation` an exchange of two characters between two sure attributions, without tags and without a third person around it
//                            (`heuristic-alternation.mjs`).
//
// Heuristic results never enter the profile of a character or any other profile (guide §4.4): `PROFILE_STAGES` names the only stage that does.
// Pure and deterministic; the same input gives the same result.

import { findMentions } from './mentions.mjs';
import { readPronounSpan } from './heuristic-pronoun.mjs';
import { proposeAlternation } from './heuristic-alternation.mjs';

export const SPEAKER_HEURISTIC_VERSION = 'speaker-heuristic-3';
/** The stages whose attributions count in the profiles of the characters (voices, distribution): defined once in `profile-stages.mjs`. */
export { PROFILE_STAGES } from './profile-stages.mjs';

/**
 * Puts the proposals of the rules on one span that is still unknown. Two rules that name different characters give no answer: `unknown`
 * with the rule `heuristic-conflict` and the characters as `candidates`; the same character twice is one reading (the first rule).
 * @param {object} result the unknown result of the stage "sure"
 * @param {{rule:string, speakerId:string, evidence:object}[]} found at least one proposal, in the order of the rules
 */
export function resolveProposals(result, found) {
  const speakers = [...new Set(found.map((proposal) => proposal.speakerId))].sort();
  if (speakers.length > 1) return { ...result, rule: 'heuristic-conflict', evidence: null, candidates: speakers };
  const [first] = found;
  return { ...result, speakerId: first.speakerId, stage: 'heuristic', rule: first.rule, evidence: first.evidence };
}

/**
 * @param {{text:string, regions:{start:number,end:number,state:string}[], context:object}} scene
 *   `regions`: the regions of `classifySpeechRegions` (speech and undecidable quotations)
 * @param {object[]} results the results of the stage "sure" in the order of the text (not changed)
 * @param {(index:number)=>object|undefined} tagOf the dialog tag of the span with this index
 * @returns {object[]} the results with the heuristic readings put in
 */
export function applyHeuristics(scene, results, tagOf) {
  const wantsPronoun = results.some((result) => result.stage === 'unknown' && result.rule === 'tag-pronoun');
  const wantsAlternation = results.some((result) => result.stage === 'unknown' && result.rule === 'no-tag');
  if (!wantsPronoun && !wantsAlternation) return results;
  // The mentions are found when a rule asks for them first (most scenes have spans without a tag but no sequence that could be read), once.
  let found = null;
  const env = {
    ...scene,
    get mentions() {
      found ??= findMentions(scene.context.directory, scene.context.mentionIndex, scene.text);
      return found;
    },
  };
  const proposals = new Map();
  const propose = (index, rule, speakerId, evidence) => {
    if (!proposals.has(index)) proposals.set(index, []);
    proposals.get(index).push({ rule, speakerId, evidence });
  };
  if (wantsPronoun) {
    for (const result of results) {
      if (result.stage !== 'unknown' || result.rule !== 'tag-pronoun') continue;
      const reading = readPronounSpan(env, result, tagOf(result.index));
      if (reading.speakerId !== null) propose(result.index, 'heuristic-pronoun', reading.speakerId, reading.evidence);
    }
  }
  if (wantsAlternation) {
    for (const [index, proposal] of proposeAlternation(env, results))
      propose(index, 'heuristic-alternation', proposal.speakerId, proposal.evidence);
  }
  if (proposals.size === 0) return results;
  return results.map((result) => {
    const found = proposals.get(result.index);
    return found === undefined || result.stage !== 'unknown' ? result : resolveProposals(result, found);
  });
}
