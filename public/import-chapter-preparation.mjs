import { projectPayloadBytes } from './project-format.mjs';
import { normalizeChapterTitleFormat } from './format-tools.mjs';
import { useProjectFormatting } from './import-format.mjs';
import {
  MAX_MANUSCRIPT_IMAGE_DATA_CHARS,
  manuscriptImageDataChars,
  normalizeManuscriptImage,
  requiredManuscriptImageSchema,
} from './manuscript-image-model.mjs';
import { syncChapterFromScenes } from './project-tools.mjs';


const MAX_CHAPTERS = 2_000;

/** Reuse the image schema already supported by the installed project format. Never downgrade. */
export function schemaAfterChapterImport(project, chapters) {
  const required = requiredManuscriptImageSchema({ chapters });
  return required ? Math.max(project.schemaVersion ?? 0, required) : project.schemaVersion;
}

/**
 * Prepare chapter copies off the UI thread. A refused batch leaves the open project untouched.
 * @param {object} project Existing project, including its durable image usage.
 * @param {object[]} selected Chapters returned by the import outline.
 * @param {'project' | 'source'} formatMode
 */
export function prepareImportedChapters(project, selected, formatMode) {
  if (project.chapters.length + selected.length > MAX_CHAPTERS) throw Error('Maximal 2.000 Kapitel pro Roman.');
  const chosen = selected.map((source) => {
    const { titleFormat: sourceTitleFormat, mixedTitleFormat: _mixedTitleFormat, ...fields } = source;
    const blocks = formatMode === 'project' ? useProjectFormatting(source.blocks) : source.blocks.slice();
    const normalized = blocks.map((block) =>
      block.image === undefined
        ? block
        : {
            ...block,
            image: normalizeManuscriptImage(block.image),
          }
    );
    const chapter = { ...fields, blocks: normalized, id: crypto.randomUUID() };
    chapter.scenes = [
      {
        ...structuredClone(chapter),
        id: crypto.randomUUID(),
        title: 'Szene 1',
        tags: '',
        pov: '',
        place: '',
        storyline: '',
      },
    ];
    const titleFormat = formatMode === 'source' ? normalizeChapterTitleFormat(sourceTitleFormat) : undefined;
    if (titleFormat) chapter.titleFormat = titleFormat;
    syncChapterFromScenes(chapter);
    return chapter;
  });
  const incomingImageChars = manuscriptImageDataChars({ chapters: chosen });
  if (incomingImageChars && manuscriptImageDataChars(project) + incomingImageChars > MAX_MANUSCRIPT_IMAGE_DATA_CHARS) {
    throw Error(
      'Das Speicherlimit für Manuskriptbilder ist erreicht. Wähle weniger Kapitel oder entferne zuerst andere Bilder.'
    );
  }
  const candidate = {
    ...project,
    schemaVersion: schemaAfterChapterImport(project, chosen),
    chapters: [...project.chapters, ...chosen],
  };
  // Verify that the imported project can still be serialized by this runtime.
  projectPayloadBytes({ project: candidate });
  return chosen;
}
