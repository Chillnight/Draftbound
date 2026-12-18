import {
  decodeManuscriptImage, insertManuscriptImageBlocks, MANUSCRIPT_IMAGE_ACCEPT, MANUSCRIPT_IMAGE_CLIPBOARD_TYPE,
  manuscriptImageFiles, moveManuscriptImageBlock, readManuscriptImageClipboard,
} from './manuscript-image-input.mjs';
import { installManuscriptImageDrag } from './manuscript-image-drag.mjs';
import { IMAGE_FIGURE_SELECTOR, normalizeManuscriptImage, sameManuscriptImage } from './manuscript-image-model.mjs';

export function installManuscriptImageControls({
  memory, memoryMessage,
  editor, toolbar, tr, getSelectionRange, captureTarget, captureFigure, publish, notify, openOptions, closeOptions, commitDrag, mayFreePlace, visibleDropPages,
}) {
  const doc = editor.ownerDocument;
  const input = doc.createElement('input');
  const insertButton = doc.createElement('button');
  const stylesheet = doc.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./manuscript-images.css', import.meta.url).href;
  doc.head.append(stylesheet);
  input.type = 'file';
  input.accept = MANUSCRIPT_IMAGE_ACCEPT;
  input.multiple = true;
  input.hidden = true;
  insertButton.type = 'button';
  insertButton.className = 'quiet-button manuscript-insert-image';
  toolbar.append(insertButton, input);
  let picking, nextRequest = 0;
  let dropLeave;

  function localize() {
    insertButton.textContent = tr('Bild einfügen', 'Insert image');
    insertButton.title = tr('Bild einfügen (PNG, JPG, WebP oder BMP)', 'Insert image (PNG, JPG, WebP or BMP)');
    for (const figure of editor.querySelectorAll(IMAGE_FIGURE_SELECTOR)) labelFigure(figure);
  }

  function labelFigure(figure) {
    figure.title = tr('Linksklick zum Auswählen, Rechtsklick für Bildoptionen. Zum Versetzen ziehen, mit Alt frei platzieren.',
      'Left-click to select, right-click for image options. Drag to move, Alt-drag to place freely.');
    const alt = figure.querySelector('img')?.alt;
    const label = tr('Bildoptionen öffnen', 'Open image options');
    figure.setAttribute('aria-label', alt ? label + ': ' + alt : label);
  }

  const candidates = new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.matches?.(IMAGE_FIGURE_SELECTOR)) labelFigure(node);
      for (const child of node.querySelectorAll?.(IMAGE_FIGURE_SELECTOR) || []) labelFigure(child);
    }
  });
  candidates.observe(editor, { subtree: true, childList: true });
  localize();

  function stale() {
    notify(tr('Die Einfügeposition hat sich geändert. Das Bild wurde nicht eingefügt.',
      'The insertion position changed. The image was not inserted.'));
    return false;
  }

  function insertImages(images, target, request) {
    if (!target || !target.current() || request !== nextRequest) return stale();
    const required = images.reduce((sum, image) => sum + image.src.length * 4 + image.widthPx * image.heightPx * 4, 0);
    if (memory && required > memory.current().operationBytes) { notify(memoryMessage()); return false; }
    const result = insertManuscriptImageBlocks(target.blocks, target.index, images, target.before);
    if (!result) return stale();
    return publish(target, result.blocks, result.landing, 'insert-image');
  }

  function unreadableImage() {
    notify(tr('Dieses Bild kann nicht gelesen werden. Unterstützt sind PNG, JPG, WebP und BMP.',
      'This image could not be read. PNG, JPG, WebP and BMP are supported.'));
  }

  async function insert(files, target, request) {
    if (!target) return stale();
    if (files.length > 12) {
      notify(tr('Wähle höchstens 12 Bilder auf einmal.', 'Choose at most 12 images at a time.'));
      return false;
    }
    try {
      const images = [];
      let held = 0;
      for (const file of files) {
        const image = await decodeManuscriptImage(file, doc, () => (memory?.current().operationBytes ?? Infinity) - held);
        if (request !== nextRequest || !target.current()) return stale();
        images.push(image);
        held += image.src.length * 2;
      }
      return insertImages(images, target, request);
    } catch (error) {
      if (request !== nextRequest || !target.current()) return stale();
      if (error.code === 'E_EDITOR_MEMORY') notify(memoryMessage());
      else if (error.code === 'size') {
        notify(tr('Dieses Bild ist zu groß. Verkleinere es vor dem Einfügen.', 'This image is too large. Resize it before inserting.'));
      } else unreadableImage();
      return false;
    }
  }

  // With a mouse click keep the current caret, just like writing-toolbar buttons.
  insertButton.addEventListener('mousedown', event => event.preventDefault());
  insertButton.addEventListener('click', () => {
    const target = captureTarget(getSelectionRange(), { method: 'picker' });
    if (!target) return stale();
    picking = { target, request: ++nextRequest };
    input.value = '';
    input.click();
  });
  input.addEventListener('change', () => {
    const requested = picking;
    picking = null;
    const files = [...input.files];
    if (files.length && requested) void insert(files, requested.target, requested.request);
  });

  function selectedFigure(range) {
    if (!range || range.startContainer !== range.endContainer || range.endOffset !== range.startOffset + 1) return null;
    const figure = range.startContainer.childNodes[range.startOffset];
    return figure?.matches?.(IMAGE_FIGURE_SELECTOR) && editor.contains(figure) ? figure : null;
  }

  editor.addEventListener('copy', event => {
    const selection = doc.getSelection();
    const figure = selectedFigure(selection?.rangeCount ? selection.getRangeAt(0) : null);
    if (!figure || !event.clipboardData) return;
    const target = captureFigure(figure);
    const image = target?.blocks[target.index]?.image;
    if (!image) return;
    event.clipboardData.setData(MANUSCRIPT_IMAGE_CLIPBOARD_TYPE, JSON.stringify(image));
    const bitmap = doc.createElement('img');
    bitmap.src = image.src;
    bitmap.alt = image.alt;
    event.clipboardData.setData('text/html', bitmap.outerHTML);
    event.preventDefault();
  });

  function paste(transfer, range) {
    if (transfer.types.includes(MANUSCRIPT_IMAGE_CLIPBOARD_TYPE)) {
      const raw = transfer.getData(MANUSCRIPT_IMAGE_CLIPBOARD_TYPE);
      if (memory && raw.length * 4 > memory.current().operationBytes) { notify(memoryMessage()); return true; }
      const image = readManuscriptImageClipboard(raw);
      if (!image) unreadableImage();
      else {
        const figure = selectedFigure(range);
        const target = figure ? captureFigure(figure, { method: 'paste', range }) : captureTarget(range, { method: 'paste' });
        insertImages([image], target, ++nextRequest);
      }
      return true;
    }
    const files = manuscriptImageFiles(transfer);
    if (!files.length) return false;
    const target = captureTarget(range, { method: 'paste' });
    void insert(files, target, ++nextRequest);
    return true;
  }

  editor.addEventListener('dragover', event => {
    if (![...(event.dataTransfer?.types || [])].some(type => type === 'Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    editor.classList.add('manuscript-image-drop-target');
    clearTimeout(dropLeave);
    dropLeave = setTimeout(() => editor.classList.remove('manuscript-image-drop-target'), 180);
  });
  editor.addEventListener('drop', event => {
    event.preventDefault();
    editor.classList.remove('manuscript-image-drop-target');
    clearTimeout(dropLeave);
    const files = manuscriptImageFiles(event.dataTransfer);
    if (!files.length) return;
    const range = doc.caretRangeFromPoint?.(event.clientX, event.clientY);
    const target = captureTarget(range, { method: 'drop', dropY: event.clientY });
    void insert(files, target, ++nextRequest);
  });

  function showFigureOptions(figure) {
    const target = captureFigure(figure);
    if (!target) return;
    const image = target.blocks[target.index]?.image;
    if (!image) return;
    figure.focus({ preventScroll: true });
    const body = openOptions(tr('Bildoptionen', 'Image options'));
    const form = doc.createElement('form');
    form.className = 'manuscript-image-options';
    const field = (label, control) => {
      const wrapper = doc.createElement('label');
      const caption = doc.createElement('span');
      caption.textContent = label;
      wrapper.append(caption, control);
      form.append(wrapper);
      return control;
    };
    const select = (label, current, options) => {
      const control = doc.createElement('select');
      for (const [value, text] of options) {
        const option = doc.createElement('option');
        option.value = value;
        option.textContent = text;
        control.append(option);
      }
      control.value = current;
      return field(label, control);
    };
    const layout = select(tr('Textumfluss', 'Text wrapping'), image.layout, [
      ['block', tr('Eigene Zeile', 'Own line')],
      ['wrap-left', tr('Bild links, Text rechts', 'Image left, text right')],
      ['wrap-right', tr('Bild rechts, Text links', 'Image right, text left')],
    ]);
    const align = select(tr('Ausrichtung', 'Alignment'), image.align, [
      ['left', tr('Links', 'Left')], ['center', tr('Mittig', 'Center')], ['right', tr('Rechts', 'Right')],
    ]);
    const width = field(tr('Breite in % des Textbereichs', 'Width as % of the text area'), doc.createElement('input'));
    width.type = 'number';
    width.min = '10';
    width.value = String(image.widthPct);
    width.step = '1';
    width.required = true;
    const syncLayout = () => {
      align.disabled = layout.value !== 'block';
      width.max = layout.value === 'block' ? '100' : '80';
      if (Number(width.value) > Number(width.max)) width.value = width.max;
    };
    syncLayout();
    layout.addEventListener('change', syncLayout);
    const alt = field(tr('Alternativtext (optional)', 'Alternative text (optional)'), doc.createElement('input'));
    alt.type = 'text';
    alt.maxLength = 500;
    alt.value = image.alt;
    const free = field(tr('Freie Position (vor dem Text)', 'Free position (in front of text)'), doc.createElement('input'));
    free.type = 'checkbox';
    free.checked = !!image.position;
    const hint = doc.createElement('small');
    hint.textContent = tr('Mit der Maus ziehen. In der Seitenansicht und beim Export gilt der eingestellte Textumfluss am Absatzanker.',
      'Drag with the mouse. Page view and exports use the selected text wrapping at the paragraph anchor.');
    form.append(hint);
    const motion = doc.createElement('div');
    motion.className = 'manuscript-image-position-actions';
    form.append(motion);
    const addButton = (parent, text, action, className = 'quiet-button', type = 'button') => {
      const button = doc.createElement('button');
      button.type = type;
      button.className = className;
      button.textContent = text;
      if (action) button.addEventListener('click', action);
      parent.append(button);
      return button;
    };
    const move = direction => {
      if (!target.current() || !form.reportValidity()) return;
      const moved = moveManuscriptImageBlock(target.blocks, target.index, readOptions(), direction);
      if (moved && publish(target, moved.blocks, moved.landing, 'move-image')) closeOptions();
    };
    const up = addButton(motion, tr('Absatz nach oben', 'Move up one paragraph'), () => move(-1));
    const down = addButton(motion, tr('Absatz nach unten', 'Move down one paragraph'), () => move(1));
    up.disabled = target.index === 0;
    down.disabled = target.index + 1 >= target.blocks.length ||
      target.index + 2 === target.blocks.length && target.blocks.at(-1).runs.every(run => !run.text) && !target.blocks.at(-1).image;
    const row = doc.createElement('div');
    row.className = 'modal-actions';
    addButton(row, tr('Entfernen', 'Remove'), () => {
      if (!target.current()) return;
      const blocks = target.blocks.slice();
      blocks.splice(target.index, 1);
      if (!blocks.length || blocks.at(-1)?.image) blocks.push({ runs: [{ text: '' }] });
      if (publish(target, blocks, Math.min(target.index, blocks.length - 1), 'remove-image')) closeOptions();
    }, 'danger-text');
    addButton(row, tr('Abbrechen', 'Cancel'), closeOptions);
    addButton(row, tr('Übernehmen', 'Apply'), undefined, 'primary-button', 'submit');
    form.append(row);
    function readOptions() {
      return normalizeManuscriptImage({ ...image, widthPct: Number(width.value), layout: layout.value,
        align: align.value, alt: alt.value, position: free.checked ? image.position ?? { x: 5000, y: 0 } : undefined });
    }
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!target.current()) return;
      const next = readOptions();
      if (sameManuscriptImage(next, image)) return closeOptions();
      const blocks = target.blocks.slice();
      blocks[target.index] = { runs: [{ text: '' }], image: next };
      if (publish(target, blocks, Math.min(target.index + 1, blocks.length - 1), 'format-image')) closeOptions();
    });
    body.append(form);
    layout.focus();
    return true;
  }

  editor.addEventListener('click', event => {
    const figure = event.target.closest?.(IMAGE_FIGURE_SELECTOR);
    if (!figure || event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    // Assistive technology can activate the figure's button role without a pointer.
    if (event.detail === 0) return showFigureOptions(figure);
    const selection = doc.getSelection();
    const range = doc.createRange();
    range.selectNode(figure);
    selection.removeAllRanges();
    selection.addRange(range);
    figure.focus({ preventScroll: true });
  });
  // Claim image menus before the editor's bubbling text-context handler.
  editor.addEventListener('contextmenu', event => {
    const figure = event.target.closest?.(IMAGE_FIGURE_SELECTOR);
    if (!figure || !showFigureOptions(figure)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  editor.addEventListener('keydown', event => {
    if (!event.target.matches?.(IMAGE_FIGURE_SELECTOR) || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    showFigureOptions(event.target);
  });
  installManuscriptImageDrag({ editor, captureFigure, commitDrag, mayFreePlace, visibleDropPages,
    onPageRefused: () => notify(tr('Auf dieser Seite ist hier kein Absatzanker verfügbar. Ziehe das Bild an einen Absatzanfang oder ein Absatzende.',
      'This page has no paragraph anchor here. Drag the image to the beginning or end of a paragraph.')),
  });
  return { paste, localize };
}
