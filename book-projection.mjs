import { randomUUID } from 'node:crypto';
import { normalizeEditorSettings } from './project.mjs';
import { includedBookParts } from './public/project-tools.mjs';
import { isParagraphLineHeight, normalizeChapterTitleFormat, orderedListProperties, styleRun } from './public/format-tools.mjs';
import { normalizeManuscriptImage } from './public/manuscript-image-model.mjs';

// The only gateway from author storage into normal book output. Never spread
// project/chapter/scene objects: future working fields are excluded by default.
function publishedBlock(b) {
  if (b.image !== undefined) {
    const { src, widthPx, heightPx, widthPct, layout, align, alt } = normalizeManuscriptImage(b.image);
    return { image: { src, widthPx, heightPx, widthPct, layout, align, alt }, runs: [{ text: '' }] };
  }
  return { ...(b.heading === undefined ? {} : { heading: b.heading }),
    ...(b.kind === 'quote' ? { kind: 'quote' } : {}),
    ...(b.list === undefined ? {} : { list: b.list }),
    ...(b.listLevel === undefined ? {} : { listLevel: b.listLevel }),
    ...orderedListProperties(b),
    ...(b.indent === undefined ? {} : { indent: b.indent }),
    ...(b.align === undefined ? {} : { align: b.align }),
    ...(isParagraphLineHeight(b.lineHeight) ? { lineHeight: b.lineHeight } : {}),
    ...(b.ruleBelow === true ? { ruleBelow: true } : {}),
    runs: b.runs.map(r => styleRun(r)) };
}
export function publishedChapters(project) {
  const separator = project.compileSettings?.sceneSeparator ?? '◇';
  const published = [];
  for (const chapter of project.chapters) {
    const parts = includedBookParts(chapter);
    if (!parts.length) continue;
    const blocks = [];
    for (const part of parts) {
      const followsScene = blocks.length > 0;
      if (followsScene) blocks.push({ runs: [{ text: separator }] });
      for (const [index, source] of part.blocks.entries()) {
        const block = publishedBlock(source);
        // A scene boundary is not interchangeable with an authored blank line.
        if (followsScene && index === 0 && !block.heading && !block.kind && !block.list && !block.image) {
          block.sceneOpening = true;
        }
        blocks.push(block);
      }
    }
    const titleFormat = normalizeChapterTitleFormat(chapter.titleFormat);
    published.push({ title: chapter.title, ...(titleFormat ? { titleFormat } : {}), blocks });
  }
  return published;
}
export function bookProjection(project) {
  return { id: randomUUID(), title: project.title, author: project.author, language: project.language, font: project.font, trim: project.trim,
    editorSettings: normalizeEditorSettings(project.editorSettings),
    compileSettings: { titlePage: project.compileSettings?.titlePage !== false, chapterHeadings: project.compileSettings?.chapterHeadings !== false,
      pageBreaks: project.compileSettings?.pageBreaks !== false, sceneSeparator: project.compileSettings?.sceneSeparator ?? '◇' },
    chapters: publishedChapters(project) };
}

// An immutable, already validated server revision feeds one job at a time.
// A batch is an I/O target, never a project limit. Keep a contiguous list
// together so nested item numbering and explicit starts survive boundaries.

function* textBlocks(parts, separator) {
  let any = false;
  for (const part of parts) {
    if (any) yield {runs:[{text:separator}]};
    for (const block of part.blocks) {
      any = true;
      yield block;
    }
  }
}

function* batches(blocks, target) {
  let group = [], bytes = 0;
  for (const block of blocks) {
    if (bytes >= target && !(group.at(-1)?.list && block.list)) {
      yield { blocks:group, bytes };
      group = [];
      bytes = 0;
    }
    // Images don't yield text, but they still terminate a list.
    if (block.image) {
      group.push({image:true,runs:[{text:''}]});
      bytes += 64;
    } else {
      group.push(block);
      bytes += 128;
      for (const run of block.runs) bytes += 128 + Buffer.byteLength(run.text);
    }
  }
  // Only an empty chapter needs an empty batch to render its heading.
  yield {blocks:group, bytes};
}

/** Render the same separators as the whole-book TXT exporter, including
 * whitespace-only chapters and empty paragraphs, under stream backpressure. */
export async function* textExport(project, run, {target = 512 * 1024, admit, signal} = {}) {
  const {title, author, language, compileSettings = {}} = project;
  let previous = false, first = true;
  for (const source of project.chapters) {
    signal?.throwIfAborted();
    const parts = includedBookParts(source);
    if (!parts.length) continue;
    const blocks = textBlocks(parts, compileSettings.sceneSeparator ?? '◇');
    let started = false, emitted = false, prefix = '', paragraphs = false;
    for (const batch of batches(blocks, target)) {
      signal?.throwIfAborted();
      admit?.(batch.bytes);
      const result = await run({language,compileSettings,title:first ? title : '',
        chapterTitle:started ? '' : source.title,
        blocks:batch.blocks.map(block => block.image ? block : publishedBlock(block))});
      if (first && compileSettings.titlePage !== false) {
        for (const heading of [result.displayTitle,author]) {
          if (!heading) continue;
          yield (previous ? '\n\n\n' : '') + heading;
          previous = true;
        }
      }
      first = false;
      if (!started && compileSettings.chapterHeadings !== false) prefix += result.heading + '\n\n';
      started = true;
      if (result.hasTextBlocks) {
        if (paragraphs) prefix += '\n\n';
        paragraphs = true;
      }
      if (!prefix && !result.text) continue;
      yield (!emitted && previous ? '\n\n\n' : '') + prefix + result.text;
      emitted = previous = true;
      prefix = '';
    }
  }
  if (first) throw new Error('Wähle mindestens ein Kapitel für den Export aus.');
}
