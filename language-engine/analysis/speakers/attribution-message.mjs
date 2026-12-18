// The message `analysis:speakers` (package M3-1): the request for the attribution of speakers to the spans of speech of the scenes of a
// scope. The host sends what the worker does not know: the characters of the world (a cut of `project.world`), the pronouns the author
// gave and the assignments of the author that belong to the scenes of the scope (the host sends no others; the worker skips those of
// other scenes anyway). The message is additive: `PROTOCOL_VERSION` stays 1, every message that was valid stays valid; a worker of an
// older build answers an unknown type with `E_ANALYSIS_INVALID:type`.
//
// Request:  { epoch, seq?, scope, from?, characters: [{ id, title, aliases, forms }], pronouns, assignments, heuristic? }
//           `from`: the id of the scene to start at (the `next` of the previous answer); the answer is bounded, see `attribution-handler.mjs`.
//           `heuristic` (package M3-2): true asks for the stage "heuristic" as well (spans with `stage: 'heuristic'`); absent or false: the stage
//           "sure" alone, as before (default off). A worker of an older build answers `E_ANALYSIS_INVALID:heuristic`.
//           `seq` is a number of the caller that is echoed (the caller applies only the newest answer of a scene, see
//           `attribution-state.mjs`); `characters` are the world entries of the category `character` as the host holds them.
// The validation is strict (unknown keys, lengths, ranges); the field names of the first fault are in the error, never any text.

import { AnalysisContractError, contractCheck as check, normalizeScope } from '../contracts.mjs';
import { SpeakersFieldError, validateSpeakers } from './schema.mjs';

/**
 * `surfaces` is the limit over ALL characters together: the count of the forms the directory looks up (the title, its parts, every alias, every
 * listed form). The directory is built again for every request (the worker keeps nothing), and the request of one scene must stay far below
 * the 150 ms of a scene update: measured on this machine, 25,000 surfaces take 105 ms and 82 MiB of transient heap, 50,000 take 174 ms and
 * 141 MiB, 200,000 take 0.6 s. A novel has a few hundred characters with a handful of forms each (1,500 surfaces: 9 ms), so 25,000 is more
 * than 15 times that. Above it the request is refused at the boundary, not computed for a long time.
 */
export const SPEAKERS_MESSAGE_LIMITS = Object.freeze({
  surfaces: 25_000,
  characters: 5000,
  title: 500,
  aliases: 4000,
  forms: 100,
  form: 100,
});
const SCENE_ID = /^[^\u0000-\u001f]{1,200}$/u;
const WORLD_ID = /^[\w-]{1,100}$/u;

const ALIAS_SEPARATOR = /[,;\n]+/u;

/** The number of forms of a character that the directory looks up: title, parts of a title of several words, aliases, listed forms. */
function surfacesOf(entry) {
  const words = entry.title.split(/\s+/u).filter(Boolean).length;
  const aliases = entry.aliases.split(ALIAS_SEPARATOR).filter((piece) => piece.trim() !== '').length;
  return (words > 0 ? 1 : 0) + (words > 1 ? words : 0) + aliases + entry.forms.length;
}

function character(value, path) {
  check.object(value, path);
  check.keys(value, ['id', 'title', 'aliases', 'forms'], path);
  const limits = SPEAKERS_MESSAGE_LIMITS;
  return {
    id: check.string(value.id, 100, `${path}.id`, { min: 1, pattern: WORLD_ID }),
    title: check.string(value.title ?? '', limits.title, `${path}.title`),
    aliases: check.string(value.aliases ?? '', limits.aliases, `${path}.aliases`),
    forms: check
      .array(value.forms ?? [], limits.forms, `${path}.forms`)
      .map((form, k) => check.string(form, limits.form, `${path}.forms.${k}`)),
  };
}

function boundedCharacters(value) {
  const characters = check
    .array(value ?? [], SPEAKERS_MESSAGE_LIMITS.characters, 'characters')
    .map((entry, k) => character(entry, `characters.${k}`));
  let surfaces = 0;
  for (const entry of characters) surfaces += surfacesOf(entry);
  if (surfaces > SPEAKERS_MESSAGE_LIMITS.surfaces) throw new AnalysisContractError('characters.surfaces');
  return characters;
}

/**
 * @param {object} p the payload
 * @returns {{epoch:number, seq:number, scope:object, from?:string, characters:object[], pronouns:Record<string,string|null>, assignments:object[],
 *   heuristic?:boolean}}
 */
export function validateSpeakersMessage(p) {
  check.keys(p, ['epoch', 'seq', 'scope', 'from', 'characters', 'pronouns', 'assignments', 'heuristic'], 'payload');
  let field;
  try {
    // The assignments and the pronouns have the shape of the project field; its validator checks them, so the two never differ.
    field = validateSpeakers({
      version: 1,
      nextSeq: 1_000_000_000,
      assignments: p.assignments ?? [],
      pronouns: p.pronouns ?? {},
      phases: [],
    });
  } catch (error) {
    if (error instanceof SpeakersFieldError) throw new AnalysisContractError(error.field);
    throw error;
  }
  return {
    epoch: check.int(p.epoch, 1, Number.MAX_SAFE_INTEGER, 'epoch'),
    seq: p.seq === undefined ? 0 : check.int(p.seq, 0, Number.MAX_SAFE_INTEGER, 'seq'),
    scope: p.scope === undefined ? { kind: 'project' } : normalizeScope(p.scope),
    ...(p.from === undefined ? {} : { from: check.string(p.from, 200, 'from', { min: 1, pattern: SCENE_ID }) }),
    characters: boundedCharacters(p.characters),
    pronouns: field.pronouns,
    assignments: field.assignments,
    ...(p.heuristic === undefined ? {} : { heuristic: check.bool(p.heuristic, 'heuristic') }),
  };
}
