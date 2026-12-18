import { appendBlocks } from './editor-dom.mjs';
import { applyChapterTitleStyle, DEFAULT_EDITOR_SETTINGS, textWidthMode } from './format-tools.mjs';

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// Render only verified opening text. The projection deliberately has no editor
// ID, editable descendants, journal, selection owner or link to a save model.
function openingPaper(book) {
  const chapter = book.chapters[0];
  const paper = element('article', 'paper');
  const prose = element('div', 'prose');
  const settings = { ...DEFAULT_EDITOR_SETTINGS, ...book.editorSettings };
  const bookMode = book.writingMode === 'book';
  paper.dataset.writingMode = book.writingMode;
  paper.dataset.openingPage = '';
  paper.inert = true;
  prose.lang = book.language;
  prose.dataset.paragraphMode = settings.paragraphMode;
  paper.style.setProperty('--prose-size', settings.fontSize + 'pt');
  paper.style.setProperty('--prose-line-height', String(settings.lineHeight));
  paper.style.setProperty('--paragraph-space', settings.paragraphSpacing + 'pt');
  paper.style.setProperty('--paragraph-indent', settings.paragraphMode === 'book' ? settings.firstLineIndent + 'mm' : '0mm');
  paper.style.setProperty('--prose-width', textWidthMode(settings) === 'auto' ? '240mm' : settings.textWidth + 'mm');
  if (book.font) paper.style.setProperty('--prose-font', JSON.stringify(book.font) + ', serif');
  const group = bookMode ? element('section','book-chapter') : prose;
  if (bookMode) {
    const title = element('h1','book-chapter-title',chapter.title);
    applyChapterTitleStyle(title,chapter.titleFormat);
    group.append(title);
    prose.append(group);
  } else {
    paper.append(element('div','chapter-title-input',chapter.title));
  }
  for (const [index, scene] of chapter.scenes.entries()) {
    if (index && book.writingMode === 'scenes') break;
    if (index) group.append(element('hr','chapter-scene-break'));
    const part = element('section','chapter-scene');
    appendBlocks(part,scene.blocks);
    group.append(part);
  }
  paper.append(prose);
  return paper;
}

/** Present the actual first text in the existing workspace while the backend
 * checks the rest. Leave the live editor and any previous book entirely alone. */
export function beginManuscriptOpening(desktop, entry, prepareTools) {
  const library = document.querySelector('#library-screen');
  if (!library) return;
  const undo = [];
  let active = true;
  const restore = (committed = false) => {
    if (!active) return;
    active = false;
    for (const release of undo.reverse()) release(committed === true);
  };
  const remember = (object, key, value) => {
    const old = object[key];
    object[key] = value;
    undo.push(committed => {
      if (committed && (key === 'textContent' || key === 'value')) return;
      if (object[key] === value) object[key] = old;
    });
  };
  const owns = () => active && library.isConnected && library.querySelector('.library-actions') === actions;
  const actions = library.querySelector('.library-actions');
  const show = result => {
    const book = result?.project;
    if (!owns() || !book?.chapters?.[0]?.scenes?.length || document.querySelector('#modal[open]')) return;
    const view = document.querySelector('#manuscript-view');
    const viewport = view?.querySelector('.paper-scroll');
    const original = viewport?.querySelector('.paper');
    if (!original || view.hidden) return;
    const page = openingPaper(book);
    const releaseTools = prepareTools?.(result);
    if (releaseTools) undo.push(releaseTools);
    else for (const field of document.querySelectorAll('#scene-select,.scene-count')) {
      remember(field.style,'visibility','hidden');
    }
    const surface = element('div','paper-scroll');
    surface.append(page);
    const position = () => {
      const area = viewport.getBoundingClientRect();
      Object.assign(surface.style,{ position:'fixed', left:area.left+'px', top:area.top+'px',
        width:area.width+'px', height:area.height+'px', overflow:'hidden', pointerEvents:'none' });
    };
    for (const container of document.querySelectorAll('body > main,body > #sidebar')) {
      remember(container.style,'visibility','visible');
    }
    for (const node of document.querySelectorAll('#chapter-list,#manuscript-outline-list,#inspector > *,#chapter-count,#total-count,#save-status')) {
      remember(node.style,'visibility','hidden');
    }
    for (const node of document.querySelectorAll('#project-title,#breadcrumb-project')) remember(node,'textContent',book.title);
    const mode = document.querySelector('#writing-mode');
    if (mode) remember(mode,'value',book.writingMode);
    remember(viewport.style,'visibility','hidden');
    // Take the sibling out of the grid before measuring the live viewport.
    surface.style.position = 'fixed';
    viewport.after(surface);
    position();
    const observer = new ResizeObserver(position);
    observer.observe(viewport);
    undo.push(() => observer.disconnect());
    window.addEventListener('resize',position);
    undo.push(() => { window.removeEventListener('resize',position); surface.remove(); });
    remember(library.style,'display','none');
    performance.clearMarks('draftbound-opening-visible');
    performance.mark('draftbound-opening-visible');
  };
  // Do not change the renderer's model or accept an edit against the old writer.
  const block = event => {
    if (!active || event.target?.closest?.('dialog[open]')) return;
    if (event.key === 'F4' && event.altKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('keydown',block,true);
  undo.push(() => window.removeEventListener('keydown',block,true));
  remember(library,'inert',true);
  // Protect the writer transition even if no preview is available. The library
  // remains visible until either the preview or the actual manuscript takes over.
  if (library.style) remember(library.style,'display','block');
  for (const container of document.querySelectorAll('body > main,body > #sidebar')) {
    remember(container,'inert',true);
  }
  if (desktop?.previewProject && entry?.unified && !entry.pendingSections) {
    void Promise.resolve().then(() => active && desktop.previewProject(entry.id))
      .then(show).catch(() => { /* The full open still owns the switch. */ });
  }
  return restore;
}
