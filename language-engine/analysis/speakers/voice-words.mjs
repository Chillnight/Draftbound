// Which words a voice profile counts as candidates for its lists (package M3-5, Nacharbeit 1): the one selection that the typical words and the
// places of a typical word share, so that the places of a number are exactly the tokens that were counted (EX-G02). A word is no candidate when
//   - it is a function word (lower case, or capitalised only at the start of a sentence: the rule of the word lists, `function-words.mjs`),
//   - it is a word of the project (a name, an alias or a listed form of a figure, an own term), or
//   - it is the genitive of such a word: the word of the project with an "s" (Annas), with an apostrophe and "s" (Anna's) or, for names that end
//     in a sibilant, the name itself (Hans', which the word pattern reads as Hans). The rule is general: it reads the words of the project,
//     it lists no form of its own.
// Pure functions, no state.

import { EXCLUDE_PROJECT, buildExclusionTable, createWordSelectors } from '../aggregate.mjs';

const GENITIVE = /^([^'’]{3,})['’]?s$/u;

/** Is the folded form a word of the project, or its genitive? */
export function isNameForm(form, projectWords) {
  if (projectWords.has(form)) return true;
  const match = GENITIVE.exec(form);
  return match !== null && projectWords.has(match[1]);
}

/**
 * @param {{size:number, get:(id:number)=>string}} interner
 * @param {{functionWords:Set<string>, projectWords:Set<string>}} sources
 * @returns {{passes:(view:object, i:number)=>boolean, notCandidate:(form:string)=>boolean}}
 */
export function createVoiceWordFilter(interner, sources) {
  const filters = { excludeFunctionWords: true, excludeProjectWords: true };
  const table = buildExclusionTable(interner, filters, sources);
  for (let id = 1; id < interner.size; id++)
    if (isNameForm(interner.get(id), sources.projectWords)) table[id] |= EXCLUDE_PROJECT;
  return {
    passes: createWordSelectors(filters, table).passes,
    notCandidate: (form) => sources.functionWords.has(form) || isNameForm(form, sources.projectWords),
  };
}
