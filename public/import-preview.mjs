import { createImportOutline } from './import-outline.mjs';
import { schemaAfterChapterImport } from './import-chapter-preparation.mjs';

const PAGE_SIZE = 40;

function availableChapterLevels(counts) {
  return [1, 2, 3, 4, 5, 6].filter((level) =>
    Number.isSafeInteger(counts?.[level]) && counts[level] > 0
  );
}

/** H2 remains the default only when it is the sole usable heading level. */
export function requiresChapterLevelChoice(counts) {
  const levels = availableChapterLevels(counts);
  return levels.length !== 1 || levels[0] !== 2;
}

function textOf(block) {
  if (Array.isArray(block?.runs)) return block.runs.map((run) => run?.text ?? '').join('');
  return typeof block?.text === 'string' ? block.text : '';
}

function excerptOf(blocks, limit = 600) {
  let excerpt = '';
  for (const [index, block] of blocks.entries()) {
    if (index && excerpt.length < limit) excerpt = (excerpt + '\n\n').slice(0, limit);
    excerpt += textOf(block).slice(0, Math.max(0, limit - excerpt.length));
    if (excerpt.length >= limit) break;
  }
  return excerpt;
}

/**
 * Render an accessible, bounded import outline editor around the outline draft.
 * The source response is read-only; all selection and boundary changes go through the draft API.
 * @param {object} data import response
 * @param {{english?:boolean,onSelectionChange?:(count:number)=>void}} options
 */
export function createImportPreview(data, { english = false, onSelectionChange = () => {} } = {}) {
  const tr = (de, en) => (english ? en : de);
  const draft = createImportOutline(data);
  const root = document.createElement('section');
  root.className = 'import-outline';
  root.dataset.testid = 'import-outline';

  const sectionHeading = document.createElement('h3');
  sectionHeading.textContent = tr('Erkannte Kapitel', 'Detected chapters');
  const selectedSummary = document.createElement('p');
  selectedSummary.className = 'helper import-selected-summary';
  selectedSummary.setAttribute('aria-live', 'polite');
  const sections = document.createElement('div');
  sections.className = 'import-preview';
  sections.setAttribute('aria-label', tr('Kapitel auswählen', 'Select chapters'));
  const sectionPanel = document.createElement('section');
  sectionPanel.className = 'import-outline-sections';
  sectionPanel.append(sectionHeading, selectedSummary, sections);

  const editor = document.createElement('section');
  editor.className = 'import-outline-editor';
  editor.setAttribute('aria-labelledby', 'import-outline-editor-title');
  const editorHeading = document.createElement('h3');
  editorHeading.id = 'import-outline-editor-title';
  editorHeading.textContent = tr('Gliederung bearbeiten', 'Edit outline');
  const status = document.createElement('p');
  status.className = 'helper import-outline-status';
  status.setAttribute('role', 'status');
  editor.append(editorHeading, status);
  const editHint = document.createElement('p');
  editHint.className = 'helper';
  editHint.textContent = tr(
    'Der Absatz mit dem gesetzten Kapitelbeginn wird als Kapiteltitel verwendet.',
    'The paragraph where you set a chapter start becomes the chapter title.'
  );
  editor.append(editHint);

  const openingHint = document.createElement('p');
  openingHint.className = 'helper';
  if (data?.outline?.implicitFirstChapter) {
    openingHint.textContent = tr(
      'Der Anfang wurde automatisch als Einstieg erkannt. Setze den Kapitelbeginn beim ersten nichtleeren Titel, damit dieser den allgemeinen Anfangstitel ersetzt.',
      'The opening was detected automatically. Mark the first nonblank title as a chapter start so it replaces the generic opening title.'
    );
    editor.append(openingHint);
  }

  const controls = document.createElement('div');
  controls.className = 'import-outline-controls';
  const chapterLabel = document.createElement('label');
  chapterLabel.className = 'import-outline-field';
  chapterLabel.htmlFor = 'import-outline-chapter';
  chapterLabel.append(document.createElement('span'));
  chapterLabel.firstElementChild.textContent = tr('Ursprüngliches Kapitel', 'Original chapter');
  const chapterSelect = document.createElement('select');
  chapterSelect.id = 'import-outline-chapter';
  chapterSelect.dataset.testid = 'import-outline-chapter';
  chapterSelect.setAttribute('aria-label', tr('Ursprüngliches Kapitel', 'Original chapter'));
  const chapters = Array.isArray(data?.chapters) ? data.chapters : [];
  chapters.forEach((chapter, index) => {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = `${tr('Kapitel', 'Chapter')} ${index + 1} · ${chapter.title || tr('Ohne Titel', 'Untitled')}`;
    chapterSelect.append(option);
  });
  chapterSelect.disabled = chapters.length < 2;
  chapterLabel.append(chapterSelect);

  const pageLabel = document.createElement('label');
  pageLabel.className = 'import-outline-field';
  pageLabel.htmlFor = 'import-outline-page-input';
  pageLabel.append(document.createElement('span'));
  pageLabel.firstElementChild.textContent = tr('Vorschauseite', 'Preview page');
  const pageInput = document.createElement('input');
  pageInput.id = 'import-outline-page-input';
  pageInput.dataset.testid = 'import-outline-page-input';
  pageInput.type = 'number';
  pageInput.min = '1';
  pageInput.step = '1';
  pageInput.value = '1';
  pageInput.inputMode = 'numeric';
  pageLabel.append(pageInput);

  const previous = document.createElement('button');
  previous.type = 'button';
  previous.className = 'quiet-button';
  previous.dataset.testid = 'import-outline-previous';
  previous.textContent = tr('Zurück', 'Previous');
  const next = document.createElement('button');
  next.type = 'button';
  next.className = 'quiet-button';
  next.dataset.testid = 'import-outline-next';
  next.textContent = tr('Weiter', 'Next');
  const pageSummary = document.createElement('span');
  pageSummary.className = 'helper import-outline-page-summary';
  pageSummary.dataset.testid = 'import-outline-page';
  pageSummary.setAttribute('aria-live', 'polite');
  controls.append(chapterLabel, previous, pageLabel, next, pageSummary);
  editor.append(controls);

  const blockList = document.createElement('div');
  blockList.className = 'import-outline-blocks';
  blockList.setAttribute('aria-label', tr('Absätze des ursprünglichen Kapitels', 'Paragraphs from the original chapter'));
  editor.append(blockList);
  const disclosure = document.createElement('details');
  disclosure.className = 'import-outline-disclosure';
  disclosure.dataset.testid = 'import-outline-disclosure';
  const disclosureSummary = document.createElement('summary');
  disclosureSummary.textContent = tr('Gliederung bearbeiten', 'Edit outline');
  disclosure.append(disclosureSummary, editor);
  root.append(sectionPanel, disclosure);

  let chapterIndex = 0;
  let pageIndex = 0;
  let isDisabled = false;
  let selectedCount = 0;
  let mixedTitleCount = 0;

  function currentPageCount() {
    const blocks = chapters[chapterIndex]?.blocks ?? [];
    return Math.max(1, Math.ceil(blocks.length / PAGE_SIZE));
  }

  function updatePager() {
    const pageCount = currentPageCount();
    pageInput.min = '1';
    pageInput.max = String(pageCount);
    pageInput.value = String(pageIndex + 1);
    pageInput.disabled = isDisabled || pageCount < 2;
    previous.disabled = isDisabled || pageIndex === 0;
    next.disabled = isDisabled || pageIndex + 1 >= pageCount;
    pageSummary.textContent = `${tr('Seite', 'Page')} ${pageIndex + 1} ${tr('von', 'of')} ${pageCount} · ${PAGE_SIZE} ${tr('Absätze je Seite', 'paragraphs per page')}`;
  }

  function renderBlocks() {
    blockList.replaceChildren();
    const chapter = chapters[chapterIndex];
    const blocks = chapter?.blocks ?? [];
    const start = pageIndex * PAGE_SIZE;
    const end = Math.min(blocks.length, start + PAGE_SIZE);
    for (let blockIndex = start; blockIndex < end; blockIndex += 1) {
      const block = blocks[blockIndex];
      const content = textOf(block);
      const card = document.createElement('article');
      card.className = 'import-outline-block';
      card.dataset.chapterIndex = String(chapterIndex);
      card.dataset.blockIndex = String(blockIndex);
      card.dataset.testid = 'import-outline-block';

      const heading = document.createElement('div');
      heading.className = 'import-outline-block-heading';
      const label = document.createElement('strong');
      const blockLabel = block.image ? tr('Bild', 'Image') : tr('Absatz', 'Paragraph');
      label.textContent = `${tr('Ursprüngliches Kapitel', 'Original chapter')} ${chapterIndex + 1} · ${blockLabel} ${blockIndex + 1}`;
      if (block.image) {
        const thumbnail = document.createElement('img');
        thumbnail.className = 'import-outline-image-preview';
        thumbnail.dataset.testid = 'import-image-preview';
        thumbnail.src = block.image.src;
        thumbnail.alt = block.image.alt || tr('Importiertes Bild', 'Imported image');
        thumbnail.loading = 'lazy';
        thumbnail.decoding = 'async';
        heading.append(label);
        card.append(heading, thumbnail);
        blockList.append(card);
        continue;
      }
      const marked = draft.hasBoundary(chapterIndex, blockIndex);
      const boundary = document.createElement('button');
      boundary.type = 'button';
      boundary.className = 'quiet-button import-boundary-toggle';
      boundary.dataset.testid = 'import-boundary-toggle';
      boundary.dataset.chapterIndex = String(chapterIndex);
      boundary.dataset.blockIndex = String(blockIndex);
      boundary.setAttribute('aria-pressed', String(marked));
      boundary.setAttribute('aria-label', `${marked
        ? tr('Kapitelbeginn entfernen', 'Remove chapter start')
        : tr('Kapitel ab diesem Absatz beginnen', 'Start a chapter here')}: ${content.trim().slice(0, 100) || tr('leerer Absatz', 'blank paragraph')}`);
      boundary.textContent = marked
        ? tr('Kapitelbeginn entfernen', 'Remove chapter start')
        : tr('Kapitel ab hier beginnen', 'Start chapter here');
      boundary.disabled = isDisabled || !content.trim();
      boundary.addEventListener('click', () => {
        try {
          const nextMarked = draft.toggleBoundary(chapterIndex, blockIndex);
          boundary.setAttribute('aria-pressed', String(nextMarked));
          const action = nextMarked
            ? tr('Kapitelbeginn entfernen', 'Remove chapter start')
            : tr('Kapitel ab diesem Absatz beginnen', 'Start a chapter here');
          boundary.textContent = nextMarked
            ? tr('Kapitelbeginn entfernen', 'Remove chapter start')
            : tr('Kapitel ab hier beginnen', 'Start chapter here');
          boundary.setAttribute('aria-label', `${action}: ${content.trim().slice(0, 100)}`);
          renderSections();
        } catch (error) {
          status.textContent = error?.message || tr('Kapitelbeginn konnte nicht geändert werden.', 'Could not change the chapter start.');
        }
      });
      heading.append(label, boundary);

      const preview = document.createElement('p');
      preview.className = 'import-outline-block-preview';
      preview.textContent = content.length <= 360 ? content : `${content.slice(0, 360)}…`;
      card.append(heading, preview);
      if (content.length > 360) {
        const details = document.createElement('details');
        details.className = 'import-outline-block-details';
        const summary = document.createElement('summary');
        summary.textContent = tr('Vollständigen Absatz anzeigen', 'Show full paragraph');
        const fullText = document.createElement('p');
        fullText.className = 'import-outline-block-full';
        details.addEventListener('toggle', () => {
          if (details.open && !fullText.textContent) fullText.textContent = content;
        });
        details.append(summary, fullText);
        card.append(details);
      }
      blockList.append(card);
    }
    if (!blocks.length) blockList.append(makeMessage(tr('Dieses Kapitel enthält keine Absätze.', 'This chapter has no paragraphs.')));
    updatePager();
  }

  function makeMessage(message) {
    const paragraph = document.createElement('p');
    paragraph.className = 'helper';
    paragraph.textContent = message;
    return paragraph;
  }

  function renderSections() {
    const current = draft.sections();
    sections.replaceChildren();
    selectedCount = current.reduce((count, section) => count + (section.selected ? 1 : 0), 0);
    mixedTitleCount = current.filter(section=>section.selected && section.mixedTitleFormat).length;
    selectedSummary.textContent = `${selectedCount} ${tr('von', 'of')} ${current.length} ${tr('Kapiteln ausgewählt', 'chapters selected')}`;
    for (const section of current) {
      const card = document.createElement('label');
      card.className = 'import-chapter';
      card.dataset.testid = 'import-section-select';
      card.dataset.sectionKey = String(section.key);
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = Boolean(section.selected);
      check.disabled = isDisabled;
      check.setAttribute('aria-label', `${tr('Kapitel auswählen', 'Select chapter')}: ${section.title}`);
      const info = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = section.title;
      const count = document.createElement('small');
      const images = section.blocks.filter((block) => Boolean(block.image)).length;
      const paragraphs = section.blocks.length - images;
      count.textContent = `${paragraphs} ${paragraphs === 1 ? tr('Absatz', 'paragraph') : tr('Absätze', 'paragraphs')}` +
        (images ? ` · ${images} ${images === 1 ? tr('Bild', 'image') : tr('Bilder', 'images')}` : '');
      const excerpt = document.createElement('small');
      excerpt.textContent = excerptOf(section.blocks);
      info.append(title, count, excerpt);
      card.append(check, info);
      check.addEventListener('change', () => {
        draft.setSelected(section.key, check.checked);
        selectedCount += check.checked ? 1 : -1;
        if (section.mixedTitleFormat) mixedTitleCount += check.checked ? 1 : -1;
        selectedSummary.textContent = `${selectedCount} ${tr('von', 'of')} ${current.length} ${tr('Kapiteln ausgewählt', 'chapters selected')}`;
        onSelectionChange(selectedCount,mixedTitleCount);
      });
      sections.append(card);
    }
    onSelectionChange(selectedCount,mixedTitleCount);
  }

  chapterSelect.addEventListener('change', () => {
    chapterIndex = Number(chapterSelect.value) || 0;
    pageIndex = 0;
    renderBlocks();
  });
  previous.addEventListener('click', () => {
    if (pageIndex > 0) {
      pageIndex -= 1;
      renderBlocks();
    }
  });
  next.addEventListener('click', () => {
    if (pageIndex + 1 < currentPageCount()) {
      pageIndex += 1;
      renderBlocks();
    }
  });
  pageInput.addEventListener('change', () => {
    const page = Number(pageInput.value);
    if (!Number.isInteger(page)) return updatePager();
    pageIndex = Math.max(0, Math.min(currentPageCount() - 1, page - 1));
    renderBlocks();
  });

  function setDisabled(disabled) {
    isDisabled = Boolean(disabled);
    chapterSelect.disabled = isDisabled || chapters.length < 2;
    renderBlocks();
    renderSections();
  }

  renderSections();
  renderBlocks();

  return {
    element: root,
    draft,
    selectedChapters: () => draft.selectedChapters(),
    setDisabled,
    refreshSections: renderSections,
  };
}

/** Mount the import form and keep parsing, preview edits, and commit work scoped to this dialog. */
export function mountImportDialog({ body, dialog, background, getProject, getGeneration, changed, refresh, toast, english = false }) {
  const tr = (de, en) => (english ? en : de);
  const create = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  body.append(create('p', 'helper', tr(
    'Word: DOCX · LibreOffice: ODT · PDF mit Text · TXT · Markdown (.md). Lade Google-Docs-Texte dort als Microsoft Word (.docx) herunter und wähle diese Datei. Deine vorhandenen Kapitel, Notizen und Welteinträge bleiben erhalten.',
    'Word: DOCX · LibreOffice: ODT · text-based PDF · TXT · Markdown (.md). Download Google Docs text as Microsoft Word (.docx), then choose that file. Your existing chapters, notes, and world entries remain unchanged.'
  )));

  const input = create('input');
  input.type = 'file';
  input.accept = '.docx,.odt,.pdf,.txt,.md';
  input.setAttribute('aria-label', tr('Dokument auswählen', 'Choose a document'));
  input.dataset.testid = 'import-file';
  const inputLabel = create('label', 'import-field');
  inputLabel.append(create('span', '', tr('Quelldokument', 'Source document')), input);
  const inputGroup = create('div', 'import-field-group import-file-group');
  inputGroup.append(inputLabel);

  const formatLabel = create('label', 'import-field');
  formatLabel.append(create('span', '', tr('Formatierung', 'Formatting')));
  const format = create('select');
  format.dataset.testid = 'import-format';
  format.setAttribute('aria-label', tr('Formatierung für importierte Kapitel', 'Formatting for imported chapters'));
  for (const [value, label] of [
    ['source', tr('Formatierung aus Quelldokument übernehmen', 'Keep formatting from the source document')],
    ['project', tr('Projektformat verwenden', 'Use project formatting')],
  ]) {
    const option = create('option', '', label);
    option.value = value;
    format.append(option);
  }
  formatLabel.append(format);
  const formatNote = create('p', 'helper', tr(
    'Bei DOCX und ODT wählst du zwischen unterstützter Quellformatierung und dem Format dieses Romans.',
    'For DOCX and ODT, choose supported source formatting or the format of this novel.'
  ));
  const initialFormatNote = formatNote.textContent;
  const formatGroup = create('div', 'import-field-group import-format-group');
  const mixedTitleWarning = create('p','import-warning',tr(
    'Einige ausgewählte DOCX-Kapiteltitel sind innerhalb des Titels unterschiedlich formatiert. Draftbound übernimmt die Formatierung, die für den gesamten jeweiligen Titel gilt.',
    'Some selected DOCX chapter titles have mixed formatting. Draftbound keeps formatting that applies to each entire title.'
  ));
  mixedTitleWarning.hidden = true;
  formatGroup.append(formatLabel, formatNote, mixedTitleWarning);

  const levelLabel = create('label', 'import-field');
  levelLabel.append(create('span', '', tr('Kapitelebene', 'Chapter level')));
  const level = create('select');
  level.dataset.testid = 'import-chapter-level';
  level.setAttribute('aria-label', tr('Kapitelebene für erkannte Überschriften', 'Chapter level for detected headings'));
  const levelHint = create('p', 'helper import-level-hint', tr(
    'Automatisch behält die bisherige Erkennung. Manuell verwendet nur Kapitelgrenzen, die du in der Vorschau setzt.',
    'Automatic keeps the existing detection. Manual uses only chapter starts that you mark in the preview.'
  ));
  levelHint.id = 'import-level-hint';
  level.setAttribute('aria-describedby', levelHint.id);
  const levelResetHint = create('p', 'helper import-level-reset', tr(
    'Ein Wechsel der Kapitelebene liest das Dokument neu ein und setzt manuelle Kapitelgrenzen sowie die Kapitelauswahl zurück.',
    'Changing the chapter level reparses the document and resets manual chapter starts and chapter selections.'
  ));
  const levelGroup = create('div', 'import-field-group import-level-group');
  function resetLevelOptions() {
    level.replaceChildren();
    const choose = create('option', '', tr('Kapitelebene wählen', 'Choose chapter level'));
    choose.value = '';
    choose.disabled = true;
    const automatic = create('option', '', tr('Automatisch erkennen', 'Detect automatically'));
    automatic.value = 'auto';
    const manual = create(
      'option',
      '',
      tr('Ein Dokument / Nur manuelle Kapitelgrenzen', 'One document / Manual chapter starts only')
    );
    manual.value = 'manual';
    level.append(choose, automatic, manual);
  }
  resetLevelOptions();
  level.disabled = true;
  levelLabel.append(level);
  levelGroup.append(levelLabel, levelHint, levelResetHint);

  const status = create('p', 'helper import-status', tr(
    'Bis zu 20 MB. Gescannte PDFs benötigen vorher eine Texterkennung (OCR).',
    'Up to 20 MB. Scanned PDFs need optical character recognition (OCR) first.'
  ));
  status.setAttribute('role', 'status');
  const warningList = create('div', 'import-warnings');
  const previewHost = create('div', 'import-preview-host');
  const add = create('button', 'primary-button', tr('Ausgewählte Kapitel hinzufügen', 'Add selected chapters'));
  add.type = 'button';
  add.dataset.testid = 'import-submit';
  add.disabled = true;
  const form = create('div', 'import-form');
  form.append(inputGroup, formatGroup, levelGroup);
  body.append(form, status, warningList, previewHost, add);

  const initialStatus = status.textContent;
  const initialLevelHint = levelHint.textContent;
  const active = () => dialog?.open && input.isConnected && body.contains(input);
  let imported,
    outlinePreview,
    currentFile,
    parseController,
    prepareController,
    committing = false,
    parsing = false,
    selectedCount = 0,
    mixedTitleCount = 0,
    hasLevelOptions = false,
    requiresLevelChoice = false,
    lastSuccessfulLevel = '2',
    serial = 0;

  function updateAddButton() {
    add.disabled = committing || parsing || requiresLevelChoice || selectedCount === 0;
    mixedTitleWarning.hidden = !imported || parsing || format.value !== 'source' || mixedTitleCount === 0;
  }
  format.addEventListener('change',updateAddButton);

  function cancelPendingWork() {
    serial += 1;
    parseController?.abort();
    parseController = undefined;
    prepareController?.abort();
    prepareController = undefined;
  }

  function updateHeadingOptions(counts, selectedLevel, choiceRequired) {
    if (!hasLevelOptions) {
      resetLevelOptions();
      for (const headingLevel of availableChapterLevels(counts)) {
        const count = counts[headingLevel];
        const option = create(
          'option',
          '',
          tr(
            'H' + headingLevel + ' als Kapitelbeginn verwenden (' + count + (count === 1 ? ' Überschrift)' : ' Überschriften)'),
            'Use H' + headingLevel + ' as chapter starts (' + count + (count === 1 ? ' heading)' : ' headings)')
          )
        );
        option.value = String(headingLevel);
        level.append(option);
      }
      hasLevelOptions = true;
    }
    const selectedLevelCount = Number(counts?.[String(selectedLevel)] ?? 0);
    const selectionAvailable =
      selectedLevel === 'auto' ||
      selectedLevel === 'manual' ||
      (Number.isSafeInteger(selectedLevelCount) && selectedLevelCount > 0);
    level.value = !choiceRequired && selectionAvailable ? selectedLevel : '';
    level.disabled = committing || !currentFile;
    const levels = availableChapterLevels(counts);
    if (choiceRequired && levels.length > 1) {
      const labels = levels.map((value) => 'H' + value).join(', ');
      levelHint.textContent = tr(
        'Mehrere Überschriftenebenen erkannt (' + labels + '). Wähle die Ebene deiner Kapiteltitel. Die Vorschau ist vorläufig.',
        'Multiple heading levels detected (' + labels + '). Choose the level of your chapter titles. The preview is provisional.'
      );
    } else if (choiceRequired && levels.length === 1) {
      levelHint.textContent = tr(
        'H' + levels[0] + ' erkannt. Wähle diese Ebene für deine Kapiteltitel oder entscheide dich für Automatisch oder Manuell.',
        'H' + levels[0] + ' detected. Select this level for chapter titles or choose Automatic or Manual.'
      );
    } else if (choiceRequired) {
      levelHint.textContent = tr(
        'Keine Überschriftenebenen erkannt. Wähle „Automatisch erkennen“ für Kapitelzeilen oder setze die Kapitelgrenzen manuell.',
        'No heading levels detected. Choose Automatic to detect chapter labels or mark chapter starts manually.'
      );
    } else if (selectedLevel !== 'manual' && selectedLevel !== 'auto') {
      levelHint.textContent = tr(
        'H' + selectedLevel + ' beginnt jeweils ein Kapitel. Prüfe unten die Kapiteltitel und die Aufteilung.',
        'Each H' + selectedLevel + ' starts a chapter. Review the titles and chapter boundaries below.'
      );
    } else {
      levelHint.textContent = tr(
        'Manuell verwendet nur die Kapitelgrenzen, die du in der Vorschau setzt.',
        'Manual uses only chapter starts that you mark in the preview.'
      );
    }
  }

  async function parseFile(file, chapterLevel, newFile = false) {
    if (!active() || committing) return;
    cancelPendingWork();
    const current = serial;
    const controller = new AbortController();
    parseController = controller;
    currentFile = file;
    parsing = true;
    level.disabled = true;
    if (newFile) {
      hasLevelOptions = false;
      resetLevelOptions();
      lastSuccessfulLevel = '2';
      requiresLevelChoice = false;
      formatNote.textContent = initialFormatNote;
      levelHint.textContent = initialLevelHint;
      previewHost.replaceChildren();
      warningList.replaceChildren();
      imported = null;
      outlinePreview = undefined;
      selectedCount = 0;
    } else if (outlinePreview) {
      outlinePreview.setDisabled(true);
    }
    updateAddButton();
    if (!file) {
      currentFile = undefined;
      status.textContent = initialStatus;
      formatNote.textContent = initialFormatNote;
      levelHint.textContent = initialLevelHint;
      warningList.replaceChildren();
      parsing = false;
      requiresLevelChoice = false;
      level.disabled = true;
      parseController = undefined;
      updateAddButton();
      return;
    }
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error(tr('Die Datei ist größer als 20 MB.', 'The file is larger than 20 MB.'));
      status.textContent = newFile
        ? tr('Dokument wird lokal gelesen …', 'Reading document locally …')
        : tr(
            'Die Gliederung wird neu aufgebaut. Die letzte gültige Vorschau bleibt bis zum Ergebnis erhalten.',
            'The outline is being rebuilt. The last valid preview remains until the result is ready.'
          );
      const query = new URLSearchParams({ filename: file.name });
      if (chapterLevel !== 'auto') query.set('chapterLevel', chapterLevel);
      const bytes = await file.arrayBuffer();
      if (controller.signal.aborted || current !== serial || !active()) return;
      const response = await fetch('/api/import?' + query.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: bytes,
        signal: controller.signal,
      });
      const responseText = await response.text();
      if (controller.signal.aborted || current !== serial || !active()) return;
      const data = await background.run('parse', responseText, { signal: controller.signal });
      if (!response.ok) throw new Error(data.error || tr('Import fehlgeschlagen.', 'Import failed.'));
      if (controller.signal.aborted || current !== serial || !active()) return;

      const hasSourceTypography = data.sourceFormat === 'docx' || data.sourceFormat === 'odt';
      let nextFormatNote = hasSourceTypography
        ? tr(
            'Bei DOCX und ODT übernimmt die Quellformatierung unterstützte Absatz- und Schriftangaben. Das Projektformat verwendet dafür die Einstellungen des Romans. Beide behalten Überschriften, Absätze, Zeilenumbrüche, Hervorhebungen und unterstützte Listen.',
            'For DOCX and ODT, source formatting preserves supported paragraph and font settings. Project formatting uses the novel’s settings. Both keep headings, paragraphs, line breaks, emphasis and supported lists.'
          )
        : data.sourceFormat === 'pdf'
          ? tr(
              'PDF: Text und unterstützte Bildausschnitte werden im Projektformat eingefügt. Prüfe Absätze und Listen. Ein als Kapitel erkanntes Titelblatt kannst du abwählen.',
              'PDF: Text and supported image regions use project formatting. Check paragraphs and lists. Deselect the cover if it appears as a separate chapter.',
            )
          : data.sourceFormat === 'markdown'
            ? tr(
                'Markdown: Wähle die Ebene deiner Kapiteltitel. Zeichen für Hervorhebungen wie **Fett** bleiben als Text erhalten.',
                'Markdown: Choose your chapter title level. Emphasis markers such as **bold** remain literal text.'
              )
            : tr(
                'TXT: Automatisch erkennt Kapitelzeilen wie „Kapitel 1“. Bei freien Titeln kannst du die Kapitelgrenzen manuell setzen.',
                'TXT: Automatic recognizes labels such as “Chapter 1”. You can mark chapter starts manually for free-form titles.'
              );
      if (hasSourceTypography && data.chapters.some(chapter => chapter.blocks.some(block => block.listStart !== undefined))) {
        nextFormatNote += tr(
          ' Nach einer Unterbrechung zählt die Liste ab dem importierten Startwert weiter. Wenn du davor Einträge änderst, bleibt dieser Startwert gleich.',
          ' After a break, numbering resumes at the imported start value. Editing earlier items does not change this value.'
        );
      }
      if (data.sourceFormat === 'docx') {
        nextFormatNote += tr(
          ' Bei einem DOCX aus Draftbound stehen die Kapiteltitel auf H1. Jedes importierte Kapitel erhält eine Szene.',
          ' A DOCX exported by Draftbound uses H1 for chapter titles. Each imported chapter has one scene.'
        );
      }
      const chapterStatus = tr(
        data.chapters.length + ' Kapitel erkannt · ' + data.sourceFormat + '. Prüfe die Gliederung und wähle die Kapitel aus.',
        data.chapters.length + ' chapters detected · ' + data.sourceFormat + '. Review the outline and select chapters.'
      );
      // The decoder cannot enumerate every unsupported image. A visible result count makes
      // omissions inspectable even when the file provides no precise omission diagnostics.
      const nextStatus = data.sourceFormat === 'pdf'
        ? chapterStatus + ' ' + tr('Bilder zur Übernahme: ', 'Images available to import: ') +
          data.chapters.reduce((total, chapter) => total + chapter.blocks.filter((block) => Boolean(block.image)).length, 0) + '.'
        : chapterStatus;
      const nextWarnings = document.createDocumentFragment();
      for (const warning of data.warnings || []) {
        const message = typeof warning === 'string' ? warning : (english ? warning.englishMessage : null) || warning.message;
        nextWarnings.append(create('p', 'import-warning', message || String(warning)));
      }
      const chapterCandidateCounts =
        data.outline?.chapterCandidateCounts ?? data.outline?.headingCounts ?? {};
      const nextRequiresLevelChoice = newFile && requiresChapterLevelChoice(chapterCandidateCounts);
      const nextPreview = createImportPreview(data, {
        english,
        onSelectionChange: (count, mixedTitles) => {
          selectedCount = count;
          mixedTitleCount = mixedTitles;
          updateAddButton();
        },
      });
      imported = data;
      outlinePreview = nextPreview;
      formatNote.textContent = nextFormatNote;
      status.textContent = nextStatus;
      warningList.replaceChildren(nextWarnings);
      previewHost.replaceChildren(outlinePreview.element);
      requiresLevelChoice = nextRequiresLevelChoice;
      updateHeadingOptions(chapterCandidateCounts, chapterLevel, requiresLevelChoice);
      lastSuccessfulLevel = chapterLevel;
      updateAddButton();
    } catch (error) {
      if (current === serial && active() && error?.name !== 'AbortError') {
        const hadPreviousOutline = !newFile && imported && outlinePreview;
        level.value = requiresLevelChoice ? '' : lastSuccessfulLevel;
        if (hadPreviousOutline) {
          const previousLevel = lastSuccessfulLevel === 'auto'
            ? tr('Automatik', 'Automatic')
            : lastSuccessfulLevel === 'manual'
              ? tr('Manuell', 'Manual')
              : 'H' + lastSuccessfulLevel;
          status.textContent = tr(
            'Die Neuberechnung ist fehlgeschlagen. Die letzte gültige Gliederung (' + previousLevel + ') bleibt angezeigt. ' + error.message,
            'Reprocessing failed. The last valid outline (' + previousLevel + ') is still shown. ' + error.message
          );
          outlinePreview.setDisabled(requiresLevelChoice);
          updateAddButton();
        } else {
          status.textContent = error.message;
        }
      }
    } finally {
      if (current === serial && parseController === controller) {
        parseController = undefined;
        parsing = false;
        level.disabled = committing || !currentFile || !hasLevelOptions;
        if (outlinePreview && !committing) {
          if (outlinePreview.element.isConnected) outlinePreview.setDisabled(requiresLevelChoice);
          updateAddButton();
        }
      }
    }
  }

  input.addEventListener('change', () => {
    if (!active() || committing) return;
    const file = input.files[0];
    currentFile = file;
    void parseFile(file, '2', true);
  });
  level.addEventListener('change', () => {
    if (!active() || committing || !currentFile || level.disabled || !level.value) return;
    void parseFile(currentFile, level.value);
  });
  function onDialogClose() {
    if (!input.isConnected || !body.contains(input) || !dialog?.open) {
      cancelPendingWork();
      dialog?.removeEventListener('close', onDialogClose);
    }
  }
  dialog?.addEventListener('close', onDialogClose);

  add.addEventListener('click', async () => {
    if (!active() || committing || parsing || add.disabled || !imported || !outlinePreview) return;
    const selected = outlinePreview.selectedChapters();
    const project = getProject();
    const snapshot = getGeneration();
    const formatMode = format.value === 'project' ? 'project' : 'source';
    if (!selected.length) return;
    committing = true;
    add.disabled = true;
    input.disabled = true;
    format.disabled = true;
    level.disabled = true;
    outlinePreview.setDisabled(true);
    const selectionVersion = serial;
    const controller = new AbortController();
    prepareController = controller;
    try {
      const chosen = await background.run('import-prepare', { project, chapters: selected, formatMode }, { signal: controller.signal });
      if (controller.signal.aborted || selectionVersion !== serial || !active()) return;
      if (project !== getProject() || snapshot !== getGeneration())
        throw Error(tr('Das Projekt wurde während des Imports geändert. Versuche es erneut.', 'The project changed during import. Please try again.'));
      project.schemaVersion = schemaAfterChapterImport(project, chosen);
      project.chapters.push(...chosen);
      changed();
      refresh(chosen[0].id);
      dialog.close();
      toast(tr(
        chosen.length + ' Kapitel importiert. Prüfe danach Absatzumbrüche und Überschriften.',
        chosen.length + ' chapters imported. Review paragraph breaks and headings afterward.'
      ));
    } catch (error) {
      if (selectionVersion === serial && active() && error?.name !== 'AbortError') toast(error.message);
    } finally {
      if (prepareController === controller) prepareController = undefined;
      committing = false;
      if (active()) {
        input.disabled = false;
        format.disabled = false;
        level.disabled = !hasLevelOptions || !currentFile;
        outlinePreview.setDisabled(false);
        updateAddButton();
      }
    }
  });
}
