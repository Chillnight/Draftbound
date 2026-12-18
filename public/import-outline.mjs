import { projectImportedTitleFormat } from './import-format.mjs';

const maximumChapters = 2000;
const maximumTitleLength = 500;
const emptyBlock = () => ({ runs: [{ text: '' }] });
const blockText = block => block.runs.map(run => run.text).join('');

/** Draft boundaries refer to original paragraph indices throughout editing. */
export function createImportOutline({ chapters, outline, sourceFormat }) {
  const cuts = chapters.map(() => []);
  const excluded = new Set();
  const implicitTitleIndex = outline?.implicitFirstChapter
    ? chapters[0]?.blocks.findIndex(block => block.runs.some(run => run.text.trim()))
    : -1;
  const keyFor = (chapterIndex, start) =>
    chapterIndex + ':' + (start === null || (chapterIndex === 0 && start === implicitTitleIndex) ? 'base' : start);
  let count = chapters.length;

  function toggleBoundary(chapterIndex, index) {
    const block = chapters[chapterIndex]?.blocks[index];
    if (!Number.isInteger(index) || !block || !block.runs.some(run => run.text.trim())) {
      throw Error('Wähle einen Absatz mit Text.');
    }
    const starts = cuts[chapterIndex];
    const existing = starts.indexOf(index);
    const replacesTitle = chapterIndex === 0 && index === implicitTitleIndex;
    const key = keyFor(chapterIndex, index);
    if (existing >= 0) {
      starts.splice(existing, 1);
      if (!replacesTitle) {
        excluded.delete(key);
        count--;
      }
      return false;
    }
    if (!replacesTitle && count >= maximumChapters) throw Error('Maximal 2.000 Kapitel pro Import.');
    let position = starts.findIndex(start => start > index);
    if (position < 0) position = starts.length;
    const owner = keyFor(chapterIndex, starts[position - 1] ?? null);
    if (excluded.has(owner)) excluded.add(key);
    starts.splice(position, 0, index);
    if (!replacesTitle) count++;
    return true;
  }

  function sections() {
    const result = [];
    for (const [chapterIndex, chapter] of chapters.entries()) {
      const manual = cuts[chapterIndex];
      const replacesTitle = chapterIndex === 0 && manual.length > 0 && manual[0] === implicitTitleIndex;
      const starts = replacesTitle ? manual : [null, ...manual];
      for (const [position, start] of starts.entries()) {
        const key = keyFor(chapterIndex, start);
        const end = starts[position + 1] ?? chapter.blocks.length;
        let title = chapter.title;
        let blocks = chapter.blocks;
        let format = {
          ...(chapter.titleFormat ? {titleFormat:chapter.titleFormat} : {}),
          ...(chapter.mixedTitleFormat ? {mixedTitleFormat:true} : {}),
        };
        if (start !== null) {
          const block = chapter.blocks[start];
          const text = blockText(block).trim();
          const useAsTitle = text.length <= maximumTitleLength;
          title = useAsTitle ? text : 'Importiertes Kapitel';
          format = sourceFormat==='docx' && useAsTitle ? projectImportedTitleFormat(block.runs,block.align) : {};
          blocks = chapter.blocks.slice(useAsTitle ? start + 1 : start, end);
          if (replacesTitle && position === 0 && start > 0) blocks = chapter.blocks.slice(0, start).concat(blocks);
        } else if (manual.length) {
          blocks = chapter.blocks.slice(0, end);
        }
        result.push({ key, chapterIndex, start, title, blocks: blocks.length ? blocks : [emptyBlock()], selected: !excluded.has(key), ...format });
      }
    }
    return result;
  }

  return {
    sections,
    toggleBoundary,
    hasBoundary: (chapterIndex, index) => cuts[chapterIndex]?.includes(index) ?? false,
    setSelected(key, selected) {
      if (selected) excluded.delete(key);
      else excluded.add(key);
    },
    selectedChapters() {
      return sections().filter(section => section.selected).map(({ chapterIndex, title, blocks, titleFormat, mixedTitleFormat }) => {
        const chapter = { ...chapters[chapterIndex], title, blocks };
        if (titleFormat) chapter.titleFormat=titleFormat;
        else delete chapter.titleFormat;
        if (mixedTitleFormat) chapter.mixedTitleFormat=true;
        else delete chapter.mixedTitleFormat;
        return chapter;
      });
    },
  };
}


