import { editorTextNode } from './editor-text.mjs';
import { registerTranslation } from './i18n.mjs';
import { createWindowedList } from './windowed-list.mjs';

const CHAPTER_SELECTOR = 'section.book-chapter[data-chapter-id]';
const SCENE_SELECTOR = 'section.chapter-scene[data-scene-id]';
const BODY_HEADING_SELECTOR = 'h2,h3,h4,h5,h6';
const EMPTY_TEXT = 'Absätze mit den Überschriftenebenen 2 bis 6 erscheinen hier.';
registerTranslation(EMPTY_TEXT, 'Paragraphs using heading levels 2 through 6 appear here.');
const UNTITLED_CHAPTER = 'Kapitel {number} (ohne Titel)';
registerTranslation(UNTITLED_CHAPTER, 'Chapter {number} (untitled)');
for (let level = 2; level <= 6; level += 1)
  registerTranslation(`Überschrift ${level}`, `Heading ${level}`);

function normalizeText(value) {
  return String(value ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function blockText(block) {
  return (Array.isArray(block?.runs) ? block.runs : []).map((run) => String(run?.text ?? '')).join('');
}

/** Return whether a canonical paragraph is an eligible body heading. */
export function isEligibleBodyHeading(block) {
  return Number.isInteger(block?.heading) && block.heading >= 2 && block.heading <= 6 &&
    !block.list && !block.listLevel && block.kind !== 'quote';
}

/** Flatten canonical runs and normalize whitespace for display and consistency checks. */
export function manuscriptHeadingLabel(block) {
  return normalizeText(blockText(block));
}

function nearestHeadingParent(stack, level) {
  while (stack.length && stack.at(-1).level >= level) stack.pop();
  return stack.at(-1);
}

/**
 * Project canonical headings in reading order with hierarchy scoped to each chapter.
 * @returns {Array<{chapterId: string, sceneId: string, blockIndex: number, level: number, label: string, parentIndex: number|null}>}
 */
export function projectManuscriptHeadings(chapters) {
  const projection = [];
  for (const chapter of chapters || []) {
    const stack = [];
    for (const scene of chapter?.scenes || []) {
      for (const [blockIndex, block] of (scene?.blocks || []).entries()) {
        if (!isEligibleBodyHeading(block)) continue;
        const label = manuscriptHeadingLabel(block);
        if (!label) continue;
        const level = block.heading;
        const parent = nearestHeadingParent(stack, level);
        const entry = {
          chapterId: chapter.id,
          sceneId: scene.id,
          blockIndex,
          level,
          label,
          parentIndex: parent?.projectionIndex ?? null,
        };
        entry.projectionIndex = projection.length;
        projection.push(entry);
        stack.push({ level, projectionIndex: entry.projectionIndex });
      }
    }
  }
  return projection.map(({ projectionIndex, ...entry }) => entry);
}

function editorText(element) {
  const doc = element.ownerDocument;
  const walker = doc.createTreeWalker(element, 5);
  const pieces = [];
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeType === 3) pieces.push(editorTextNode(node).text);
    else if (node.tagName === 'BR') pieces.push('\n');
  }
  return pieces.join('');
}

function closestElement(node, selector) {
  const element = node?.nodeType === 1 ? node : node?.parentElement;
  return element?.closest?.(selector) || null;
}

function chapterById(project, chapterId) {
  return (project?.chapters || []).find((chapter) => chapter.id === chapterId);
}

function sceneById(chapter, sceneId) {
  return (chapter?.scenes || []).find((scene) => scene.id === sceneId);
}

function hasBody(chapter) {
  return chapter.scenes.some((scene) => scene.blocks.some((block) =>
    block.ruleBelow || block.runs.some((run) => run.text.trim() || run.text.includes('\f'))
  ));
}

function isPristineOpening(opening) {
  if (opening?.scenes.length !== 1 || opening.notes || opening.synopsis) return false;
  const [scene] = opening.scenes;
  const [block] = scene.blocks;
  return !scene.notes && !scene.synopsis && scene.blocks.length === 1 &&
    Object.keys(block).every(key => key === 'runs') && block.runs.every(run => run.text === '');
}

/** A pristine opening stub with the next chapter's title needs no sheet of its own. */
export function redundantOpeningChapterId(chapters) {
  const [opening, next] = chapters;
  const title = normalizeText(opening?.title);
  return next && title && !opening.titleFormat && title === normalizeText(next.title) &&
    isPristineOpening(opening) && hasBody(next) ? opening.id : undefined;
}

function leadingContinuation(chapters) {
  const [first, second] = chapters;
  if (!first || !second || !normalizeText(first.title) || normalizeText(second.title)) return undefined;
  return !hasBody(first) && hasBody(second) ? second.id : undefined;
}

/** Lay out the existing outline continuation directly under its stored title. */
export function openingFlowContinuationId(chapters) {
  return isPristineOpening(chapters[0]) ? leadingContinuation(chapters) : undefined;
}

function isBodyHeading(element) {
  return /^H[2-6]$/u.test(element.tagName) && !element.closest('li,ol,ul,blockquote');
}

function nativeHeadings(sceneElement) {
  return [...sceneElement.querySelectorAll(BODY_HEADING_SELECTOR)].filter(isBodyHeading)
    .map(element => ({ element, level: Number(element.tagName.slice(1)), label: normalizeText(editorText(element)) }))
    .filter(item => item.label);
}

function canonicalHeadings(scene) {
  const headings = [];
  for (const [blockIndex, block] of (scene?.blocks || []).entries()) {
    if (!isEligibleBodyHeading(block)) continue;
    const label = manuscriptHeadingLabel(block);
    if (label) headings.push({ blockIndex, level: block.heading, label });
  }
  return headings;
}

export function mountedOutlineHeading(scene, sceneNode, blockIndex) {
  const ordinal = canonicalHeadings(scene).findIndex(heading => heading.blockIndex === blockIndex);
  return ordinal < 0 || !sceneNode ? undefined : nativeHeadings(sceneNode)[ordinal]?.element;
}

export function matchesLiveOutlineHeading(scene, { sceneId, blockIndex, level, label, element }) {
  const sceneNode = element?.closest(SCENE_SELECTOR);
  const block = scene?.blocks[blockIndex];
  if (!sceneNode || sceneNode.dataset.sceneId !== sceneId || !label || !isEligibleBodyHeading(block) ||
      block.heading !== level || manuscriptHeadingLabel(block) !== label) return false;
  const ordinal = canonicalHeadings(scene).findIndex(heading => heading.blockIndex === blockIndex);
  const current = nativeHeadings(sceneNode)[ordinal];
  return current?.element === element && current.level === level && current.label === label;
}

function sceneSnapshots(project, editor, sceneIds = null) {
  const selected = sceneIds ? new Set(sceneIds) : null;
  const snapshots = new Map();
  const chapterNodes = new Map(
    [...editor.querySelectorAll(CHAPTER_SELECTOR)].map((node) => [node.dataset.chapterId, node])
  );
  for (const chapter of project?.chapters || []) {
    const chapterElement = chapterNodes.get(chapter.id);
    if (!chapterElement) continue;
    const sceneNodes = new Map(
      [...chapterElement.querySelectorAll(SCENE_SELECTOR)].map((node) => [node.dataset.sceneId, node])
    );
    for (const scene of chapter.scenes || []) {
      if (selected && !selected.has(scene.id)) continue;
      const sceneElement = sceneNodes.get(scene.id);
      if (!sceneElement) {
        if (editor.dataset?.continuousBook !== undefined) {
          snapshots.set(scene.id, canonicalHeadings(scene).map(heading =>
            ({ ...heading, type:'heading', chapterId:chapter.id, sceneId:scene.id })));
        }
        continue;
      }
      const expected = canonicalHeadings(scene);
      const actual = nativeHeadings(sceneElement);
      const entries = [];
      const count = Math.min(expected.length, actual.length);
      for (let index = 0; index < count; index += 1) {
        const { element, level, label } = actual[index];
        // A mismatch means a live edit/reconcile is between model and DOM states.
        const source = expected[index];
        if (!label || label !== source.label || level !== source.level) continue;
        entries.push({ type: 'heading', chapterId: chapter.id, sceneId: scene.id, blockIndex: source.blockIndex, level,
          label, element });
      }
      snapshots.set(scene.id, entries);
    }
  }
  return snapshots;
}

function browserWindowedList(host) {
  const win = host.ownerDocument?.defaultView;
  const ElementType = win?.Element || globalThis.Element;
  return (
    typeof ElementType === 'function' &&
    host instanceof ElementType &&
    typeof win?.MutationObserver === 'function' &&
    typeof win?.requestAnimationFrame === 'function' &&
    typeof win?.ResizeObserver === 'function'
  );
}

/** Build a live, project-scoped navigation list for native H2 paragraphs. */
export function createManuscriptOutline({ editor, host, translate, onJump } = {}) {
  if (!editor?.querySelectorAll || !host?.append || !host?.ownerDocument)
    throw new TypeError('An editor and outline host are required.');
  if (typeof onJump !== 'function') throw new TypeError('onJump must be a function.');

  const doc = host.ownerDocument;
  const win = doc.defaultView || globalThis.window;
  const t = typeof translate === 'function' ? translate : (value) => value;
  const canWindow = browserWindowedList(host);
  let project;
  let enabled = false;
  let disposed = false;
  let observer;
  let frame = 0;
  let keyCounter = 0;
  let keys = new WeakMap();
  let entriesByElement = new WeakMap();
  let entriesByChapter = new Map();
  let continuationId;
  let sceneEntries = new Map();
  let entries = [];
  let currentEntry;
  let pointerScroll;
  let windowed;

  function keyFor(element) {
    let key = keys.get(element);
    if (!key) {
      key = `outline-${++keyCounter}`;
      keys.set(element, key);
    }
    return key;
  }

  function rowLabel(item) {
    if (item.type === 'chapter' && !item.untitled) return `${t('Kapitel')}: ${item.label}`;
    return item.label;
  }

  function makeRow(item) {
    if (item.type === 'empty') {
      const row = doc.createElement('p');
      row.className = 'outline-empty';
      row.textContent = t(EMPTY_TEXT);
      return row;
    }
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = item.type === 'chapter' ? 'outline-row outline-chapter' : 'outline-row outline-heading';
    button.dataset.outlineKey = item.key;
    if (item.type === 'heading') {
      button.dataset.headingLevel = String(item.level);
      button.dataset.headingDepth = String(item.depth);
      if (item.parentKey) button.dataset.outlineParent = item.parentKey;
      button.setAttribute('aria-label', `${item.label} (${t(`Überschrift ${item.level}`)})`);
    }
    button.textContent = item.label;
    if (item.type === 'chapter') button.setAttribute('aria-label', rowLabel(item));
    button.setAttribute('aria-current', currentEntry?.key === item.key ? 'location' : 'false');
    return button;
  }

  function makeItems(nextEntries) {
    const chapters = project?.chapters || [];
    const items = [];
    const headingsByChapter = new Map();
    for (const entry of nextEntries) {
      if (!headingsByChapter.has(entry.chapterId)) headingsByChapter.set(entry.chapterId, []);
      headingsByChapter.get(entry.chapterId).push(entry);
    }
    const chapterNodes = new Map(
      [...editor.querySelectorAll(CHAPTER_SELECTOR)].map((node) => [node.dataset.chapterId, node])
    );
    continuationId = leadingContinuation(chapters);
    for (const [index, chapter] of chapters.entries()) {
      const chapterNode = chapterNodes.get(chapter.id);
      if (chapterNode?.hidden) continue;
      if (chapter.id !== continuationId) {
        const firstScene = chapter.scenes?.[0];
        const title = normalizeText(chapter.title);
        const titleElement = [...(chapterNode?.children || [])].find((node) =>
          node.classList.contains('book-chapter-title')
        );
        if (titleElement && firstScene)
          items.push({
            type: 'chapter',
            chapterId: chapter.id,
            sceneId: firstScene.id,
            element: titleElement,
            key: keyFor(titleElement),
            label: title || t(UNTITLED_CHAPTER).replace('{number}', String(index + 1)),
            untitled: !title,
          });
      }
      const stack = [];
      for (const entry of headingsByChapter.get(chapter.id) || []) {
        const parent = nearestHeadingParent(stack, entry.level);
        const key = editor.dataset?.continuousBook !== undefined
          ? 'body-' + entry.sceneId + '-' + entry.blockIndex : keyFor(entry.element);
        const item = { ...entry, key, parentKey: parent?.key, depth: stack.length };
        items.push(item);
        stack.push(item);
      }
    }
    if (!items.length) items.push({ type: 'empty', key: 'outline-empty' });
    return items;
  }

  function sameItems(left, right) {
    return (
      left.length === right.length &&
      left.every((item, index) => {
        const other = right[index];
        return (
          item.key === other.key &&
          item.label === other.label &&
          item.type === other.type &&
          item.untitled === other.untitled &&
          item.chapterId === other.chapterId &&
          item.sceneId === other.sceneId &&
          item.blockIndex === other.blockIndex &&
          item.level === other.level &&
          item.parentKey === other.parentKey &&
          item.depth === other.depth &&
          item.element === other.element
        );
      })
    );
  }

  function paintCurrent() {
    for (const button of host.querySelectorAll('[data-outline-key]')) {
      button.setAttribute('aria-current', button.dataset.outlineKey === currentEntry?.key ? 'location' : 'false');
    }
  }

  function replaceItems(nextEntries) {
    const next = makeItems(nextEntries);
    if (sameItems(entries, next)) {
      paintCurrent();
      return;
    }
    entries = next;
    entriesByElement = new WeakMap();
    entriesByChapter = new Map();
    for (const item of entries) {
      if (item.element) entriesByElement.set(item.element, item);
      if (item.type === 'chapter') entriesByChapter.set(item.chapterId, item);
    }
    if (windowed) windowed.update(entries);
    else host.replaceChildren(...entries.map(makeRow));
    paintCurrent();
  }

  function refresh(sceneIds = null) {
    if (disposed || !enabled || !project) return;
    if (sceneIds) {
      const next = sceneSnapshots(project, editor, sceneIds);
      for (const sceneId of sceneIds) sceneEntries.delete(sceneId);
      for (const [sceneId, list] of next) sceneEntries.set(sceneId, list);
    } else sceneEntries = sceneSnapshots(project, editor);
    const sceneOrder = new Set(
      (project.chapters || []).flatMap((chapter) => (chapter.scenes || []).map((scene) => scene.id))
    );
    for (const sceneId of sceneEntries.keys()) if (!sceneOrder.has(sceneId)) sceneEntries.delete(sceneId);
    const all = [];
    for (const chapter of project.chapters || [])
      for (const scene of chapter.scenes || []) {
        all.push(...(sceneEntries.get(scene.id) || []));
      }
    replaceItems(all);
  }

  function refreshRowsFromCache() {
    const all = [];
    for (const chapter of project?.chapters || [])
      for (const scene of chapter.scenes || []) {
        all.push(...(sceneEntries.get(scene.id) || []));
      }
    replaceItems(all);
  }

  function scheduleRefresh(sceneIds) {
    if (disposed || !enabled) return;
    if (!frame) {
      const pending = new Set();
      frame = (win.requestAnimationFrame || ((callback) => setTimeout(callback, 0)))(() => {
        frame = 0;
        const rowsOnly = scheduleRefresh.rowsOnly;
        scheduleRefresh.rowsOnly = false;
        if (pending.size) refresh(pending);
        else if (rowsOnly) refreshRowsFromCache();
      });
      scheduleRefresh.pending = pending;
    }
    for (const id of sceneIds) scheduleRefresh.pending.add(id);
  }

  function mutationScenes(records) {
    const affected = new Set();
    let chapterTitleChanged = false;
    for (const record of records) {
      const chapterId = closestElement(record.target, CHAPTER_SELECTOR)?.dataset.chapterId;
      if (chapterId && (chapterId === project?.chapters?.[0]?.id || chapterId === project?.chapters?.[1]?.id) &&
        leadingContinuation(project?.chapters || []) !== continuationId) chapterTitleChanged = true;
      if (record.type === 'characterData') {
        const heading = closestElement(record.target, BODY_HEADING_SELECTOR);
        if (heading && isBodyHeading(heading)) {
          const scene = heading.closest(SCENE_SELECTOR);
          if (scene?.dataset.sceneId) affected.add(scene.dataset.sceneId);
        }
        if (closestElement(record.target, '.book-chapter-title')) chapterTitleChanged = true;
        continue;
      }
      const targetScene = closestElement(record.target, SCENE_SELECTOR);
      let relevant = false;
      for (const node of [...(record.addedNodes || []), ...(record.removedNodes || [])]) {
        if (node.nodeType !== 1) continue;
        const scenes = [node, ...(node.querySelectorAll?.(SCENE_SELECTOR) || [])]
          .map((item) => (item.matches?.(SCENE_SELECTOR) ? item : closestElement(item, SCENE_SELECTOR)))
          .filter(Boolean);
        if (record.target === targetScene || node.matches?.('p,div,blockquote,ul,ol,li') ||
            node.matches?.(BODY_HEADING_SELECTOR) || node.querySelector?.(BODY_HEADING_SELECTOR)) relevant = true;
        for (const scene of scenes) if (scene.dataset.sceneId) affected.add(scene.dataset.sceneId);
      }
      if (closestElement(record.target, BODY_HEADING_SELECTOR)) relevant = true;
      if (relevant && targetScene?.dataset.sceneId) affected.add(targetScene.dataset.sceneId);
      if (closestElement(record.target, '.book-chapter-title')) chapterTitleChanged = true;
    }
    if (chapterTitleChanged) scheduleRefresh.rowsOnly = true;
    return affected;
  }

  function bindObserver() {
    observer?.disconnect();
    observer = undefined;
    if (!enabled || !win?.MutationObserver) return;
    observer = new win.MutationObserver((records) => {
      if (disposed || !enabled) return;
      const affected = mutationScenes(records);
      if (affected.size || scheduleRefresh.rowsOnly) scheduleRefresh(affected);
    });
    observer.observe(editor, { childList: true, characterData: true, subtree: true });
  }

  function valid(item) {
    if (enabled && project && item?.type === 'heading' && editor.dataset?.continuousBook !== undefined) {
      const chapter = chapterById(project, item.chapterId);
      const scene = sceneById(chapter, item.sceneId);
      const block = scene?.blocks?.[item.blockIndex];
      return !!block && isEligibleBodyHeading(block) && block.heading === item.level &&
        manuscriptHeadingLabel(block) === item.label;
    }
    if (
      !enabled ||
      !project ||
      !item ||
      item.type === 'empty' ||
      !item.element?.isConnected ||
      !editor.contains(item.element)
    )
      return false;
    const chapter = chapterById(project, item.chapterId);
    const scene = sceneById(chapter, item.sceneId);
    if (!chapter || !scene) return false;
    const chapterNode = item.element.closest(CHAPTER_SELECTOR);
    if (!chapterNode || chapterNode.dataset.chapterId !== item.chapterId) return false;
    if (item.type === 'heading') return matchesLiveOutlineHeading(scene, item);
    return item.element.classList.contains('book-chapter-title') && chapterNode.contains(item.element);
  }

  function onClick(event) {
    const button = event.target?.closest?.('[data-outline-key]');
    if (!button || !host.contains(button)) return;
    const item = entries.find((entry) => entry.key === button.dataset.outlineKey);
    if (!valid(item)) {
      refresh();
      return;
    }
    const savedScroll = pointerScroll;
    pointerScroll = undefined;
    if (savedScroll !== undefined && host.scrollTop !== savedScroll) host.scrollTop = savedScroll;
    onJump({ chapterId: item.chapterId, sceneId: item.sceneId, blockIndex: item.blockIndex, level: item.level,
      label: item.label, element: item.element });
  }

  function onPointerDown() {
    pointerScroll = host.scrollTop;
  }

  host.addEventListener('click', onClick);
  host.addEventListener('pointerdown', onPointerDown);
  if (canWindow) {
    windowed = createWindowedList({
      container: host,
      items: [],
      keyFor: (item) => item.key,
      estimateHeight: 36,
      threshold: 80,
      scrollElement: host,
      renderItem: makeRow,
    });
  }

  return {
    setContext({ project: nextProject, enabled: nextEnabled } = {}) {
      if (disposed) return;
      const projectChanged = project !== nextProject;
      const wasEnabled = enabled;
      const willEnable = !!nextEnabled && !!nextProject;
      if (!projectChanged && wasEnabled === willEnable) return;
      project = nextProject;
      enabled = willEnable;
      if (projectChanged) {
        keys = new WeakMap();
        keyCounter = 0;
        sceneEntries = new Map();
        currentEntry = undefined;
        entries = [];
        entriesByChapter.clear();
        continuationId = undefined;
      }
      if (!enabled) {
        observer?.disconnect();
        currentEntry = undefined;
        entries = [];
        entriesByChapter.clear();
        if (windowed) windowed.update([]);
        else host.replaceChildren();
        return;
      }
      if (projectChanged || !wasEnabled) bindObserver();
      refresh();
    },
    noteSelection(node) {
      if (disposed || !enabled || !node) {
        currentEntry = undefined;
        paintCurrent();
        return;
      }
      const element = node.nodeType === 1 ? node : node.parentElement;
      const heading = closestElement(element, BODY_HEADING_SELECTOR);
      const chapterTitle = closestElement(element, '.book-chapter-title');
      const target = heading && isBodyHeading(heading) ? heading : chapterTitle;
      const chapterNode = closestElement(node, CHAPTER_SELECTOR);
      currentEntry = (target && entriesByElement.get(target)) || undefined;
      if (!currentEntry && chapterNode) {
        const chapterId = chapterNode.dataset.chapterId;
        currentEntry = entriesByChapter.get(chapterId === continuationId ? project.chapters[0].id : chapterId);
      }
      paintCurrent();
    },
    refresh() {
      refresh();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      if (frame) (win.cancelAnimationFrame || clearTimeout)(frame);
      frame = 0;
      host.removeEventListener('click', onClick);
      host.removeEventListener('pointerdown', onPointerDown);
      windowed?.dispose();
      entries = [];
      currentEntry = undefined;
      keys = new WeakMap();
      entriesByElement = new WeakMap();
      entriesByChapter.clear();
      sceneEntries = new Map();
      host.replaceChildren();
    },
  };
}
