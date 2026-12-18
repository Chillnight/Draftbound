import { normalizeChapterTitleFormat } from './format-tools.mjs';

/**
 * Drops only direct source typography overrides from imported paragraph blocks.
 * Structural paragraph metadata and semantic run marks remain intact.
 * @param {Array<object>} blocks
 * @returns {Array<object>}
 */
export function useProjectFormatting(blocks) {
  if (!Array.isArray(blocks)) return [];
  return blocks.map((block) => {
    const structure = { ...(block ?? {}) };
    delete structure.align;
    delete structure.indent;
    delete structure.lineHeight;
    return {
      ...structure,
      runs: (Array.isArray(block?.runs) ? block.runs : []).map((run) => {
        const marks = { ...(run ?? {}) };
        delete marks.fontFamily;
        delete marks.fontSize;
        return marks;
      }),
    };
  });
}
const TITLE_RUN_FIELDS = ['fontFamily','fontSize','bold','italic','underline','strike'];

/** Project the visible uniform portion of a DOCX heading onto a chapter title. */
export function projectImportedTitleFormat(runs, align) {
  const text = runs.map(run => run.text).join('');
  const start = text.length - text.trimStart().length, end = text.trimEnd().length;
  const contributing = [];
  let offset = 0;
  for (const run of runs) {
    const next = offset + run.text.length;
    if (next > start && next > offset && offset < end) contributing.push(run);
    offset = next;
  }
  if (!contributing.length) return {};
  const common = { align };
  let mixed = false;
  for (const key of TITLE_RUN_FIELDS) {
    const value = contributing[0][key];
    if (contributing.every(run=>run[key]===value)) common[key]=value;
    else mixed=true;
  }
  mixed ||= contributing.some(run=>run.script!==undefined);
  const titleFormat = normalizeChapterTitleFormat(common);
  return { ...(titleFormat ? { titleFormat } : {}), ...(mixed ? { mixedTitleFormat:true } : {}) };
}

