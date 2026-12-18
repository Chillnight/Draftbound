import { addChapter, deleteChapter, findScene, moveScenes, trashScenes } from './project-tools.mjs';
import { registerTranslation } from './i18n.mjs';
import { matchShortcut } from './shortcut-registry.mjs';

const translations = [
  ['Manuskriptnavigation', 'Manuscript navigation'],
  ['Kapitelnavigation', 'Chapter navigation'],
  ['Öffnen', 'Open'],
  ['Umbenennen', 'Rename'],
  ['Verschieben in Kapitel', 'Move to chapter'],
  ['Ausgewählte Szenen verschieben', 'Move selected scenes'],
  ['Löschen', 'Delete'],
  ['Ausgewählte Szenen löschen', 'Delete selected scenes'],
  ['Neues Kapitel davor', 'New chapter before'],
  ['Neues Kapitel danach', 'New chapter after'],
  ['Kapitel und Szenen löschen', 'Delete chapter and scenes'],
  ['Szene „{title}“ in den Papierkorb verschieben?', 'Move scene “{title}” to trash?'],
  ['{count} Szenen in den Papierkorb verschieben?', 'Move {count} scenes to trash?'],
  [
    'Kapitel „{title}“ und seine {count} Szenen in den Papierkorb verschieben?',
    'Move chapter “{title}” and its {count} scenes to trash?',
  ],
  ['Szene umbenennen', 'Rename scene'],
  ['Kapitel umbenennen', 'Rename chapter'],
];
for (const [de, en] of translations) registerTranslation(de, en);

const NAV_ROW = '[data-manuscript-nav-row="true"]';
const MENU_ITEM = '[data-manuscript-nav-menu-item="true"]';
const DATA_TYPE = 'manuscriptNavType';
const DATA_ID = 'manuscriptNavId';
const DRAG_MIME = 'application/draftbound';
const SELECTED_CLASS = 'manuscript-nav-selected';
const FOCUSED_CLASS = 'manuscript-nav-focused';
const ACTIVE_CLASS = 'manuscript-nav-editor-active';
const DROP_BEFORE_CLASS = 'manuscript-nav-drop-before';
const DROP_AFTER_CLASS = 'manuscript-nav-drop-after';
const DROP_INTO_CLASS = 'manuscript-nav-drop-into';
const EMPTY_PROJECT = { chapters: [] };
const UNINITIALIZED_PROJECT = Symbol('uninitialized project');

const byManuscriptOrder = (project, sceneIds) => {
  const selected = sceneIds instanceof Set ? sceneIds : new Set(sceneIds || []);
  return (project?.chapters || []).flatMap((chapter) =>
    (chapter.scenes || []).filter((scene) => selected.has(scene.id)).map((scene) => scene.id)
  );
};

export function manuscriptSceneRange(project, anchorId, focusId) {
  const ordered = (project?.chapters || []).flatMap((chapter) => (chapter.scenes || []).map((scene) => scene.id));
  const anchor = ordered.indexOf(anchorId);
  const focus = ordered.indexOf(focusId);
  if (anchor < 0 || focus < 0) return [];
  return ordered.slice(Math.min(anchor, focus), Math.max(anchor, focus) + 1);
}

function projectSceneOrder(project) {
  return (project?.chapters || []).flatMap((chapter) =>
    (chapter.scenes || []).map((scene) => ({
      chapterId: chapter.id,
      sceneId: scene.id,
      scene,
      chapter,
    }))
  );
}

function rowType(button) {
  return button?.dataset?.[DATA_TYPE];
}
function rowId(button) {
  return button?.dataset?.[DATA_ID];
}

function safeClosest(target, selector) {
  const element = target?.nodeType === 1 ? target : target?.parentElement;
  return element?.closest?.(selector) || null;
}

function setClass(element, name, active) {
  element?.classList?.toggle(name, !!active);
}

function actionButton(doc, label, action, { targetId, disabled = false, submenu = false } = {}) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'manuscript-nav-menu-item';
  button.setAttribute('role', 'menuitem');
  button.setAttribute('data-manuscript-nav-menu-item', 'true');
  button.setAttribute('data-mnav-action', action);
  if (targetId !== undefined) button.setAttribute('data-mnav-target-id', targetId);
  if (submenu) {
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-expanded', 'false');
    button.append(doc.createTextNode(`${label} `));
    const arrow = doc.createElement('span');
    arrow.className = 'manuscript-nav-menu-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '›';
    button.append(arrow);
  } else button.textContent = label;
  button.disabled = disabled;
  if (disabled) button.setAttribute('aria-disabled', 'true');
  return button;
}

/** Add delegated multi-selection, keyboard, context-menu and scene/chapter drag behaviour. */
export function createManuscriptNavigation({
  container,
  getProject,
  getActive,
  open,
  commit,
  beforeMutation,
  confirm,
  rename,
  translate,
  scrollToRow,
} = {}) {
  if (!container?.addEventListener || !container?.ownerDocument)
    throw new TypeError('A manuscript navigation container is required.');
  for (const [name, fn] of Object.entries({ getProject, getActive, open, commit, beforeMutation, confirm, rename })) {
    if (typeof fn !== 'function') throw new TypeError(`${name} must be a function.`);
  }

  const doc = container.ownerDocument;
  const win = doc.defaultView || globalThis.window;
  const body = doc.body || container;
  const t = typeof translate === 'function' ? translate : (value) => value;
  const selected = new Set();
  let anchorSceneId;
  let focusType;
  let focusId;
  let dragState;
  let dropTarget;
  let menuState;
  let disposed = false;
  let navigationEpoch = 0;
  let knownProjectIdentity = UNINITIALIZED_PROJECT;

  container.setAttribute('role', 'tree');
  container.setAttribute('aria-label', t('Manuskriptnavigation'));
  container.tabIndex = 0;

  function project() {
    return getProject() || EMPTY_PROJECT;
  }
  function projectIdentity(value = project()) {
    return value?.id ?? value;
  }
  function sameProject(identity) {
    return Object.is(projectIdentity(), identity);
  }
  function invalidatePendingNavigation() {
    navigationEpoch += 1;
  }
  function resetForProjectChange() {
    const identity = projectIdentity();
    if (knownProjectIdentity === UNINITIALIZED_PROJECT) {
      knownProjectIdentity = identity;
      return;
    }
    if (Object.is(identity, knownProjectIdentity)) return;
    knownProjectIdentity = identity;
    selected.clear();
    anchorSceneId = undefined;
    focusType = undefined;
    focusId = undefined;
    dragState = undefined;
    dropTarget = undefined;
    closeMenu();
  }
  function active() {
    try {
      return getActive() || {};
    } catch {
      return {};
    }
  }
  function orderedSelection() {
    return byManuscriptOrder(project(), selected);
  }
  function findChapter(chapterId) {
    return project().chapters?.find((chapter) => chapter.id === chapterId);
  }
  function locateRow(type, id) {
    return [...(container.querySelectorAll?.(NAV_ROW) || [])].find(
      (button) => rowType(button) === type && rowId(button) === id
    );
  }
  function allVisibleRows() {
    return [...(container.querySelectorAll?.(NAV_ROW) || [])];
  }
  function activeSceneInfo() {
    const current = active();
    const found = current.sceneId ? findScene(project(), current.sceneId) : undefined;
    if (found) return { type: 'scene', id: found.scene.id, chapterId: found.chapter.id };
    const chapter = project().chapters?.find((item) => item.id === current.chapterId);
    if (chapter) return { type: 'chapter', id: chapter.id, chapterId: chapter.id };
    const first = projectSceneOrder(project())[0];
    return first ? { type: 'scene', id: first.sceneId, chapterId: first.chapterId } : undefined;
  }

  function refreshRow(button) {
    const type = rowType(button);
    const id = rowId(button);
    const isSelected = type === 'scene' && selected.has(id);
    const current = active();
    const isEditorActive = type === 'scene' ? current.sceneId === id : current.chapterId === id;
    setClass(button, SELECTED_CLASS, isSelected);
    setClass(button, ACTIVE_CLASS, isEditorActive);
    setClass(button, FOCUSED_CLASS, focusType === type && focusId === id);
    button.setAttribute('aria-selected', String(isSelected));
    button.setAttribute('aria-current', isEditorActive ? 'location' : 'false');
    button.tabIndex = focusType === type && focusId === id ? 0 : -1;
    if (type === 'chapter') button.setAttribute('aria-expanded', 'true');
    setClass(
      button,
      DROP_BEFORE_CLASS,
      dropTarget?.type === type && dropTarget.id === id && dropTarget.position === 'before'
    );
    setClass(
      button,
      DROP_AFTER_CLASS,
      dropTarget?.type === type && dropTarget.id === id && dropTarget.position === 'after'
    );
    setClass(
      button,
      DROP_INTO_CLASS,
      dropTarget?.type === type && dropTarget.id === id && dropTarget.position === 'into'
    );
  }

  function refresh() {
    if (disposed) return;
    resetForProjectChange();
    const currentIds = new Set(projectSceneOrder(project()).map((item) => item.sceneId));
    for (const id of selected) if (!currentIds.has(id)) selected.delete(id);
    if (anchorSceneId && !currentIds.has(anchorSceneId)) anchorSceneId = undefined;
    const focusExists =
      focusType === 'scene'
        ? currentIds.has(focusId)
        : focusType === 'chapter' && project().chapters?.some((chapter) => chapter.id === focusId);
    if (focusId && !focusExists) {
      const fallback = activeSceneInfo();
      focusType = fallback?.type;
      focusId = fallback?.id;
    }
    for (const button of allVisibleRows()) refreshRow(button);
  }

  function decorate(button, { chapterId, sceneId } = {}) {
    if (!button?.setAttribute) throw new TypeError('decorate requires a navigation button.');
    const type = sceneId ? 'scene' : 'chapter';
    const id = sceneId || chapterId;
    button.dataset.chapter = chapterId;
    if (sceneId) button.dataset.scene = sceneId;
    else delete button.dataset.scene;
    button.dataset[DATA_TYPE] = type;
    button.dataset[DATA_ID] = id;
    button.setAttribute('data-manuscript-nav-row', 'true');
    button.setAttribute('role', 'treeitem');
    button.setAttribute('aria-level', type === 'scene' ? '2' : '1');
    button.setAttribute(
      'aria-label',
      button.getAttribute('aria-label') || button.textContent?.trim() || t(type === 'scene' ? 'Szene' : 'Kapitel')
    );
    button.classList.add('manuscript-nav-row');
    button.draggable = true;
    if (!focusId) {
      const first = activeSceneInfo();
      focusType = first?.type;
      focusId = first?.id;
    }
    refreshRow(button);
    return button;
  }

  function setSelection(ids, { anchor = anchorSceneId, focus = ids.at(-1) } = {}) {
    selected.clear();
    for (const id of ids) selected.add(id);
    anchorSceneId = anchor;
    if (focus) {
      focusType = 'scene';
      focusId = focus;
    }
    refresh();
  }

  function focusRow(type, id, { scroll = true } = {}) {
    if (!id) return;
    focusType = type;
    focusId = id;
    refresh();
    const owner = projectIdentity();
    const navigation = navigationEpoch;
    const button = locateRow(type, id);
    const previousFocus = doc.activeElement;
    if (!button && scroll) {
      if (typeof scrollToRow === 'function') scrollToRow(id);
      else {
        const rows =
          project().chapters?.flatMap((chapter) => [
            { type: 'chapter', id: chapter.id, height: 54 },
            ...(chapter.scenes || []).map((scene) => ({ type: 'scene', id: scene.id, height: 40 })),
          ]) || [];
        const rowIndex = rows.findIndex((row) => row.type === type && row.id === id);
        if (rowIndex >= 0) {
          const estimatedTop = rows.slice(0, rowIndex).reduce((sum, row) => sum + row.height, 0);
          const row = rows[rowIndex];
          const viewport = container.clientHeight || 500;
          const top = Math.max(0, estimatedTop - Math.max(0, (viewport - row.height) / 2));
          if (Number.isFinite(top)) container.scrollTop = top;
        }
      }
    }
    const focusAfterRender = () => {
      if (disposed || !sameProject(owner) || navigationEpoch !== navigation || focusType !== type || focusId !== id)
        return;
      const current = locateRow(type, id);
      const focused = doc.activeElement;
      if (!current || focused === current) return;
      if (focused && focused !== doc.body && focused !== doc.documentElement && focused !== button) {
        // Virtualization may replace the row and reinstate the old focus descriptor.
        // A newly chosen control or another still-mounted row belongs to the user.
        const restoredPrevious = current !== button && container.contains(focused)
          && (focused === container || (rowId(focused) && rowId(focused) === rowId(previousFocus)
            && rowType(focused) === rowType(previousFocus)));
        if (!restoredPrevious) return;
      }
      current.focus?.({ preventScroll: true });
    };
    if (button) button.focus?.({ preventScroll: true });
    if (win?.requestAnimationFrame) win.requestAnimationFrame(() => win.requestAnimationFrame(focusAfterRender));
    else setTimeout(focusAfterRender, 0);
  }

  async function prepareMutation(owner = projectIdentity()) {
    return (await beforeMutation()) !== false && sameProject(owner);
  }

  function resolveCommitTarget(saved = active()) {
    const found = saved.sceneId ? findScene(project(), saved.sceneId) : undefined;
    if (found) return { chapterId: found.chapter.id, sceneId: found.scene.id };
    const chapter = project().chapters?.find((item) => item.id === saved.chapterId);
    if (chapter) return { chapterId: chapter.id, sceneId: chapter.scenes?.[0]?.id };
    const first = projectSceneOrder(project())[0];
    return first
      ? { chapterId: first.chapterId, sceneId: first.sceneId }
      : { chapterId: undefined, sceneId: undefined };
  }

  async function finishStructuralChange(saved = active(), owner = projectIdentity()) {
    if (!sameProject(owner)) {
      refresh();
      return;
    }
    const target = resolveCommitTarget(saved);
    await commit({ ...target, structural: true });
    refresh();
  }

  function emitError(error) {
    const EventType = win?.CustomEvent;
    if (EventType)
      container.dispatchEvent(new EventType('manuscript-navigation-error', { detail: error, bubbles: true }));
  }

  async function run(work) {
    try {
      return await work();
    } catch (error) {
      emitError(error);
      return undefined;
    }
  }

  async function openScene(chapterId, sceneId) {
    const operation = ++navigationEpoch;
    const owner = projectIdentity();
    if (!(await prepareMutation(owner)) || !sameProject(owner) || operation !== navigationEpoch) return;
    const current = project();
    const chapter = current.chapters?.find((item) => item.id === chapterId);
    if (!chapter || (sceneId && !chapter.scenes?.some((scene) => scene.id === sceneId))) return;
    await open(chapterId, sceneId);
    if (!sameProject(owner)) {
      refresh();
      return;
    }
    if (operation !== navigationEpoch) return;
    if (sceneId && findScene(project(), sceneId)) focusRow('scene', sceneId);
    else if (!sceneId && findChapter(chapterId)) focusRow('chapter', chapterId);
    else refresh();
  }

  async function requestRename(type, id) {
    const owner = projectIdentity();
    const item = resolveRenameItem(type, id);
    if (!item) return;
    const title = await rename({ type, id, title: item.title || '' });
    if (!sameProject(owner)) return;
    if (title === null || title === undefined) return;
    const next = String(title).trim().slice(0, 500);
    const currentItem = resolveRenameItem(type, id);
    if (!currentItem || !next || next === currentItem.title) return;
    if (!(await prepareMutation(owner)) || !sameProject(owner)) return;
    const validatedItem = resolveRenameItem(type, id);
    if (!validatedItem) return;
    validatedItem.title = next;
    await finishStructuralChange(active(), owner);
  }

  function resolveRenameItem(type, id) {
    if (type === 'chapter') return findChapter(id);
    return findScene(project(), id)?.scene;
  }

  async function deleteSceneGroup(sceneIds) {
    const owner = projectIdentity();
    const ids = byManuscriptOrder(project(), new Set(sceneIds));
    if (!ids.length) return;
    const message =
      ids.length === 1
        ? t('Szene „{title}“ in den Papierkorb verschieben?').replace(
            '{title}',
            findScene(project(), ids[0])?.scene.title || ''
          )
        : t('{count} Szenen in den Papierkorb verschieben?').replace('{count}', String(ids.length));
    if (!(await confirm(message))) return;
    if (!sameProject(owner)) return;
    const currentIds = byManuscriptOrder(project(), new Set(ids));
    if (currentIds.length !== ids.length) return;
    const saved = { ...active() };
    if (!(await prepareMutation(owner)) || !sameProject(owner)) return;
    const validatedIds = byManuscriptOrder(project(), new Set(ids));
    if (validatedIds.length !== ids.length) return;
    trashScenes(project(), validatedIds);
    for (const id of validatedIds) selected.delete(id);
    if (anchorSceneId && validatedIds.includes(anchorSceneId)) anchorSceneId = undefined;
    await finishStructuralChange(saved, owner);
  }

  async function deleteChapterById(chapterId) {
    const owner = projectIdentity();
    const chapter = findChapter(chapterId);
    if (!chapter) return;
    const confirmedTitle = chapter.title || t('Unbenannt');
    const confirmedSceneIds = (chapter.scenes || []).map((scene) => scene.id);
    const count = chapter.scenes?.length || 0;
    const message = t('Kapitel „{title}“ und seine {count} Szenen in den Papierkorb verschieben?')
      .replace('{title}', confirmedTitle)
      .replace('{count}', String(count));
    if (!(await confirm(message))) return;
    if (!sameProject(owner)) return;
    const currentProject = project();
    const currentChapter = currentProject.chapters?.find((item) => item.id === chapterId);
    if (!currentChapter) return;
    const currentSceneIds = (currentChapter.scenes || []).map((scene) => scene.id);
    if (
      (currentChapter.title || t('Unbenannt')) !== confirmedTitle ||
      currentSceneIds.length !== confirmedSceneIds.length ||
      currentSceneIds.some((id, index) => id !== confirmedSceneIds[index])
    )
      return;
    const saved = { ...active() };
    if (!(await prepareMutation(owner)) || !sameProject(owner)) return;
    const validatedProject = project();
    const validatedChapter = validatedProject.chapters?.find((item) => item.id === chapterId);
    if (!validatedChapter) return;
    const validatedSceneIds = (validatedChapter.scenes || []).map((scene) => scene.id);
    if (
      (validatedChapter.title || t('Unbenannt')) !== confirmedTitle ||
      validatedSceneIds.length !== confirmedSceneIds.length ||
      validatedSceneIds.some((id, index) => id !== confirmedSceneIds[index])
    )
      return;
    const index = validatedProject.chapters.indexOf(validatedChapter);
    deleteChapter(validatedProject, chapterId);
    for (const sceneId of validatedSceneIds) selected.delete(sceneId);
    if (anchorSceneId && !projectSceneOrder(project()).some((item) => item.sceneId === anchorSceneId))
      anchorSceneId = undefined;
    if (!validatedProject.chapters?.some((item) => item.id === saved.chapterId)) {
      const next = validatedProject.chapters?.[Math.min(index, validatedProject.chapters.length - 1)];
      saved.chapterId = next?.id;
      saved.sceneId = next?.scenes?.[0]?.id;
    }
    await finishStructuralChange(saved, owner);
  }

  async function moveSelectionToChapter(targetChapterId) {
    const owner = projectIdentity();
    const ids = orderedSelection();
    if (!ids.length || !findChapter(targetChapterId)) return;
    const saved = { ...active() };
    if (!(await prepareMutation(owner)) || !sameProject(owner)) return;
    const currentProject = project();
    const validatedIds = byManuscriptOrder(currentProject, new Set(ids));
    const currentTarget = currentProject.chapters?.find((chapter) => chapter.id === targetChapterId);
    if (validatedIds.length !== ids.length || !currentTarget) return;
    const result = moveScenes(currentProject, validatedIds, targetChapterId, currentTarget.scenes.length);
    if (!result.changed) return;
    await finishStructuralChange(saved, owner);
  }

  async function addChapterBeside(chapterId, after) {
    const owner = projectIdentity();
    const existing = findChapter(chapterId);
    if (!existing) return;
    const saved = { ...active() };
    if (!(await prepareMutation(owner)) || !sameProject(owner)) return;
    const currentProject = project();
    const currentExisting = currentProject.chapters?.find((chapter) => chapter.id === chapterId);
    if (!currentExisting) return;
    const chapter = addChapter(currentProject);
    const from = currentProject.chapters.indexOf(chapter);
    const target = currentProject.chapters.indexOf(currentExisting) + (after ? 1 : 0);
    currentProject.chapters.splice(target, 0, currentProject.chapters.splice(from, 1)[0]);
    await finishStructuralChange(saved, owner);
  }

  async function reorderChapter(sourceId, targetId, position) {
    const sourceProject = project();
    const owner = projectIdentity(sourceProject);
    let chapters = sourceProject.chapters || [];
    const from = chapters.findIndex((chapter) => chapter.id === sourceId);
    const to = chapters.findIndex((chapter) => chapter.id === targetId);
    if (from < 0 || to < 0) return;
    const insertion = to + (position === 'after' ? 1 : 0);
    const destination = insertion - (from < insertion ? 1 : 0);
    if (destination === from) return;
    const saved = { ...active() };
    if (!(await prepareMutation(owner)) || disposed || project() !== sourceProject || !sameProject(owner)) return;
    chapters = sourceProject.chapters || [];
    const currentFrom = chapters.findIndex((chapter) => chapter.id === sourceId);
    const currentTo = chapters.findIndex((chapter) => chapter.id === targetId);
    if (currentFrom < 0 || currentTo < 0) return;
    const currentInsertion = currentTo + (position === 'after' ? 1 : 0);
    const currentDestination = currentInsertion - (currentFrom < currentInsertion ? 1 : 0);
    if (currentDestination === currentFrom) return;
    const [chapter] = chapters.splice(currentFrom, 1);
    chapters.splice(Math.max(0, Math.min(currentDestination, chapters.length)), 0, chapter);
    await finishStructuralChange(saved, owner);
  }

  function closeMenu({ restoreFocus = false } = {}) {
    if (!menuState) return;
    const previous = menuState.returnFocus;
    for (const menu of menuState.menus) menu.remove();
    menuState = undefined;
    if (restoreFocus && previous) focusRow(previous.type, previous.id);
  }

  function viewportSize() {
    return {
      width: Math.max(1, win?.innerWidth || doc.documentElement?.clientWidth || 1024),
      height: Math.max(1, win?.innerHeight || doc.documentElement?.clientHeight || 768),
    };
  }

  function positionMenu(menu, requestedX, requestedY, preferredSide = 'right') {
    const { width, height } = viewportSize();
    menu.style.position = 'fixed';
    menu.style.visibility = 'hidden';
    menu.style.left = '0px';
    menu.style.top = '0px';
    menu.style.maxHeight = `${Math.max(1, height - 16)}px`;
    menu.style.overflowY = 'auto';
    menu.style.maxWidth = `${Math.max(1, width - 16)}px`;
    menu.hidden = false;
    const rect = menu.getBoundingClientRect();
    const menuWidth = rect.width || 220;
    const menuHeight = rect.height || 160;
    let x = requestedX;
    if (preferredSide === 'right' && x + menuWidth > width - 8) x = requestedX - menuWidth - 8;
    x = Math.max(8, Math.min(x, width - menuWidth - 8));
    const y = Math.max(8, Math.min(requestedY, height - Math.min(menuHeight, height - 16) - 8));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.style.visibility = 'visible';
  }

  function visibleMenuItems(menu) {
    return [...(menu.querySelectorAll?.(MENU_ITEM) || [])].filter((button) => !button.disabled && !button.hidden);
  }

  function focusFirst(menu) {
    visibleMenuItems(menu)[0]?.focus?.();
  }

  function showSubmenu(trigger) {
    const submenu = menuState?.submenuByTrigger.get(trigger);
    if (!submenu) return;
    for (const [otherTrigger, otherMenu] of menuState.submenuByTrigger) {
      if (otherMenu === submenu) continue;
      otherMenu.hidden = true;
      otherTrigger.setAttribute('aria-expanded', 'false');
    }
    submenu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    const rect = trigger.getBoundingClientRect();
    positionMenu(submenu, rect.right + 3, rect.top, 'right');
    menuState.currentMenu = submenu;
  }

  function makeMenuRoot(label, kind) {
    const menu = doc.createElement('div');
    menu.className = 'manuscript-nav-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', label);
    menu.setAttribute('data-manuscript-nav-menu', 'true');
    menu.setAttribute('data-mnav-menu-kind', kind);
    body.append(menu);
    menuState.menus.push(menu);
    return menu;
  }

  function addSubmenu(parent, label, kind, entries) {
    const trigger = actionButton(doc, label, 'submenu', { submenu: true });
    const submenu = doc.createElement('div');
    submenu.className = 'manuscript-nav-menu manuscript-nav-submenu';
    submenu.hidden = true;
    submenu.setAttribute('role', 'menu');
    submenu.setAttribute('aria-label', label);
    submenu.setAttribute('data-manuscript-nav-menu', 'true');
    submenu.setAttribute('data-mnav-menu-kind', kind);
    const submenuId = `manuscript-nav-submenu-${menuState.menus.length}`;
    submenu.id = submenuId;
    trigger.setAttribute('aria-controls', submenuId);
    for (const item of entries)
      submenu.append(actionButton(doc, item.label, item.action, { targetId: item.id, disabled: item.disabled }));
    body.append(submenu);
    parent.append(trigger);
    menuState.menus.push(submenu);
    menuState.submenuByTrigger.set(trigger, submenu);
  }

  function openSceneMenu(button, event) {
    invalidatePendingNavigation();
    const id = rowId(button);
    if (!selected.has(id)) setSelection([id], { anchor: id, focus: id });
    else {
      focusType = 'scene';
      focusId = id;
      refresh();
    }
    const ids = orderedSelection();
    menuState = {
      menus: [],
      submenuByTrigger: new Map(),
      returnFocus: { type: 'scene', id },
      currentMenu: undefined,
      selection: ids,
      context: { type: 'scene', id },
    };
    const many = ids.length > 1;
    const menu = makeMenuRoot(t('Manuskriptnavigation'), 'scene');
    if (!many) menu.append(actionButton(doc, t('Öffnen'), 'open-scene'));
    if (!many) menu.append(actionButton(doc, t('Umbenennen'), 'rename-scene'));
    const chapters = (project().chapters || []).map((chapter) => ({
      label: chapter.title || t('Unbenannt'),
      id: chapter.id,
    }));
    addSubmenu(
      menu,
      t(many ? 'Ausgewählte Szenen verschieben' : 'Verschieben in Kapitel'),
      'move',
      chapters.map((chapter) => ({ ...chapter, action: 'move-scenes' }))
    );
    menu.append(actionButton(doc, t(many ? 'Ausgewählte Szenen löschen' : 'Löschen'), 'delete-scenes'));
    positionMenu(menu, event.clientX, event.clientY, 'right');
    menuState.currentMenu = menu;
    focusFirst(menu);
  }

  function openChapterMenu(button, event) {
    invalidatePendingNavigation();
    const id = rowId(button);
    focusType = 'chapter';
    focusId = id;
    refresh();
    menuState = {
      menus: [],
      submenuByTrigger: new Map(),
      returnFocus: { type: 'chapter', id },
      currentMenu: undefined,
      selection: [],
      context: { type: 'chapter', id },
    };
    const menu = makeMenuRoot(t('Kapitelnavigation'), 'chapter');
    menu.append(actionButton(doc, t('Öffnen'), 'open-chapter'));
    menu.append(actionButton(doc, t('Umbenennen'), 'rename-chapter'));
    menu.append(actionButton(doc, t('Neues Kapitel davor'), 'chapter-before'));
    menu.append(actionButton(doc, t('Neues Kapitel danach'), 'chapter-after'));
    menu.append(actionButton(doc, t('Kapitel und Szenen löschen'), 'delete-chapter'));
    positionMenu(menu, event.clientX, event.clientY, 'right');
    menuState.currentMenu = menu;
    focusFirst(menu);
  }

  async function handleMenuAction(button) {
    invalidatePendingNavigation();
    const action = button.dataset.mnavAction;
    if (action === 'submenu') {
      showSubmenu(button);
      focusFirst(menuState.submenuByTrigger.get(button));
      return;
    }
    const context = menuState?.context;
    const targetId = button.getAttribute('data-mnav-target-id');
    const selectedIds = [...(menuState?.selection || [])];
    closeMenu();
    if (!context) return;
    switch (action) {
      case 'open-scene': {
        const found = findScene(project(), context.id);
        if (found) await openScene(found.chapter.id, found.scene.id);
        break;
      }
      case 'rename-scene':
        await requestRename('scene', context.id);
        break;
      case 'move-scenes':
        await moveSelectionToChapter(targetId);
        break;
      case 'delete-scenes':
        await deleteSceneGroup(selectedIds);
        break;
      case 'open-chapter':
        await openScene(context.id, undefined);
        break;
      case 'rename-chapter':
        await requestRename('chapter', context.id);
        break;
      case 'chapter-before':
        await addChapterBeside(context.id, false);
        break;
      case 'chapter-after':
        await addChapterBeside(context.id, true);
        break;
      case 'delete-chapter':
        await deleteChapterById(context.id);
        break;
      default:
        break;
    }
  }

  function menuKeydown(event) {
    if (!menuState) return;
    const menu = safeClosest(event.target, '[data-manuscript-nav-menu="true"]');
    if (!menu) return;
    invalidatePendingNavigation();
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu({ restoreFocus: true });
      return;
    }
    const items = visibleMenuItems(menu);
    const currentIndex = items.indexOf(safeClosest(event.target, MENU_ITEM));
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      items[(currentIndex + delta + items.length) % items.length]?.focus?.();
    } else if (event.key === 'ArrowRight') {
      const trigger = safeClosest(event.target, MENU_ITEM);
      if (menuState.submenuByTrigger.has(trigger)) {
        event.preventDefault();
        event.stopPropagation();
        showSubmenu(trigger);
        focusFirst(menuState.submenuByTrigger.get(trigger));
      }
    } else if (event.key === 'ArrowLeft') {
      const pair = [...menuState.submenuByTrigger].find(([, submenu]) => submenu === menu);
      if (pair) {
        event.preventDefault();
        event.stopPropagation();
        menu.hidden = true;
        pair[0].setAttribute('aria-expanded', 'false');
        menuState.currentMenu = menuState.menus[0];
        pair[0].focus?.();
      }
    }
  }

  function closeSubmenus() {
    if (!menuState) return;
    for (const [trigger, submenu] of menuState.submenuByTrigger) {
      submenu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    }
    menuState.currentMenu = menuState.menus[0];
  }

  function pointerRow(event) {
    const row = safeClosest(event.target, NAV_ROW);
    return row && container.contains(row) ? row : null;
  }

  async function handleClick(event) {
    if (safeClosest(event.target, '[data-manuscript-nav-menu="true"]')) {
      const item = safeClosest(event.target, MENU_ITEM);
      if (!item || item.disabled) return;
      event.preventDefault();
      await handleMenuAction(item);
      return;
    }
    const button = pointerRow(event);
    if (!button) return;
    invalidatePendingNavigation();
    const type = rowType(button),
      id = rowId(button);
    focusType = type;
    focusId = id;
    if (type === 'chapter') {
      refresh();
      await run(() => openScene(id, undefined));
      return;
    }
    if (event.shiftKey) {
      const anchor =
        anchorSceneId && projectSceneOrder(project()).some((item) => item.sceneId === anchorSceneId)
          ? anchorSceneId
          : id;
      const range = manuscriptSceneRange(project(), anchor, id);
      setSelection(event.ctrlKey || event.metaKey ? [...selected, ...range] : range, { anchor, focus: id });
    } else if (event.ctrlKey || event.metaKey) {
      if (selected.has(id)) selected.delete(id);
      else selected.add(id);
      anchorSceneId = id;
      refresh();
    } else {
      setSelection([id], { anchor: id, focus: id });
      await run(() => openScene(button.dataset.chapter, id));
      return;
    }
    refresh();
  }

  function handleContextMenu(event) {
    const button = pointerRow(event);
    if (!button) return;
    invalidatePendingNavigation();
    event.preventDefault();
    closeMenu();
    if (rowType(button) === 'scene') openSceneMenu(button, event);
    else openChapterMenu(button, event);
  }

  function clearDropTarget() {
    dropTarget = undefined;
    for (const button of allVisibleRows()) {
      setClass(button, DROP_BEFORE_CLASS, false);
      setClass(button, DROP_AFTER_CLASS, false);
      setClass(button, DROP_INTO_CLASS, false);
    }
  }

  function startTransfer(event, state, data) {
    // Virtual rows may disappear before dragend bubbles. Bind the transfer to
    // this gesture without retaining an unloaded manuscript or exposing its session.
    const payload = JSON.stringify({ ...data, navigationDragId: crypto.randomUUID() });
    dragState = { ...state, owner: new WeakRef(project()), payload };
    event.dataTransfer?.setData(DRAG_MIME, payload);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  function handleDragStart(event) {
    const button = pointerRow(event);
    if (!button) return;
    if (dropTarget) clearDropTarget();
    invalidatePendingNavigation();
    const type = rowType(button),
      id = rowId(button);
    if (type === 'scene') {
      if (!selected.has(id)) setSelection([id], { anchor: id, focus: id });
      focusType = 'scene';
      focusId = id;
      const scenes = orderedSelection();
      startTransfer(
        event,
        { type: 'scenes', ids: scenes, sourceId: id },
        { type: 'scenes', sceneIds: scenes, chapterId: button.dataset.chapter, sceneId: id }
      );
      refresh();
    } else {
      startTransfer(event, { type: 'chapter', id }, { type: 'chapter', chapterId: id });
    }
  }

  function readDragState(event) {
    const transfer = event.dataTransfer;
    if (dragState && dragState.owner.deref() !== project()) return;
    if (!transfer?.types?.includes(DRAG_MIME)) return;
    // During dragover only data types are readable. Verify the payload on drop.
    if (dragState && event.type === 'dragover') return dragState;
    try {
      const payload = transfer?.getData(DRAG_MIME);
      if (dragState) return payload === dragState.payload ? dragState : undefined;
      const data = JSON.parse(payload || '{}');
      if (data.navigationDragId !== undefined) return;
      if (Array.isArray(data.sceneIds) && data.sceneIds.length)
        return { type: 'scenes', ids: data.sceneIds, sourceId: data.sceneId };
      if (data.sceneId) return { type: 'scenes', ids: [data.sceneId], sourceId: data.sceneId };
      if (data.type === 'chapter' && data.chapterId) return { type: 'chapter', id: data.chapterId };
      if (data.chapterId) return { type: 'chapter', id: data.chapterId };
    } catch {
      /* Ignore unrelated drag payloads. */
    }
    return undefined;
  }

  function handleDragOver(event) {
    const state = readDragState(event);
    const button = pointerRow(event);
    if (!state || !button || (state.type === 'chapter' && rowType(button) !== 'chapter')) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const type = rowType(button),
      id = rowId(button);
    let position = 'into';
    if (type === 'scene') {
      const rect = button.getBoundingClientRect();
      position = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    } else if (state.type === 'chapter' && type === 'chapter') {
      const rect = button.getBoundingClientRect();
      position = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
    }
    dropTarget = { type, id, position };
    refresh();
  }

  async function handleDrop(event) {
    const sourceProject = project();
    const owner = projectIdentity(sourceProject);
    const state = readDragState(event);
    const button = pointerRow(event);
    const target = dropTarget;
    handleDragEnd();
    if (!state || !button || (state.type === 'chapter' && rowType(button) !== 'chapter')) return;
    event.preventDefault();
    const type = rowType(button),
      id = rowId(button),
      position = target?.id === id ? target.position : 'into';
    const saved = { ...active() };
    if (state.type === 'chapter') {
      // Re-rendering may have put another row under the pointer since dragover.
      if (state.owner && (target?.type !== 'chapter' || target.id !== id)) return;
      await run(() => reorderChapter(state.id, id, position === 'after' ? 'after' : 'before'));
      return;
    }
    const targetChapterId = type === 'chapter' ? id : button.dataset.chapter;
    const targetChapter = findChapter(targetChapterId);
    if (!targetChapter) return;
    if (!(await prepareMutation(owner)) || disposed || project() !== sourceProject || !sameProject(owner)) return;
    const currentProject = project();
    const currentTarget = currentProject.chapters?.find((chapter) => chapter.id === targetChapterId);
    const currentIds = byManuscriptOrder(currentProject, new Set(state.ids));
    if (!currentTarget || currentIds.length !== new Set(state.ids).size) return;
    let targetIndex = currentTarget.scenes.length;
    if (type === 'scene') {
      const sceneIndex = currentTarget.scenes.findIndex((scene) => scene.id === id);
      if (sceneIndex < 0) return;
      targetIndex = sceneIndex + (position === 'after' ? 1 : 0);
    }
    const result = moveScenes(currentProject, currentIds, targetChapterId, targetIndex);
    if (result.changed) await finishStructuralChange(saved, owner);
  }

  function handleDragEnd() {
    dragState = undefined;
    clearDropTarget();
  }

  function rowAtEvent(event) {
    const direct = pointerRow(event);
    if (direct) return direct;
    return focusType && focusId ? locateRow(focusType, focusId) : null;
  }

  async function handleKeyboardAction(event, entry) {
    invalidatePendingNavigation();
    const button = rowAtEvent(event);
    const type = button ? rowType(button) : focusType;
    const id = button ? rowId(button) : focusId;
    const scenes = projectSceneOrder(project());
    const navRows = (project().chapters || []).flatMap((chapter) => [
      { type: 'chapter', id: chapter.id, chapterId: chapter.id },
      ...(chapter.scenes || []).map((scene) => ({ type: 'scene', id: scene.id, chapterId: chapter.id })),
    ]);
    let currentRowIndex = navRows.findIndex((row) => row.type === type && row.id === id);
    if (currentRowIndex < 0) {
      const current = activeSceneInfo();
      currentRowIndex = navRows.findIndex((row) => row.type === current?.type && row.id === current?.id);
    }
    const selectedIds = orderedSelection();
    const activeItem = activeSceneInfo();
    event.preventDefault();
    switch (entry.id) {
      case 'nav.up':
      case 'nav.down':
      case 'nav.rangeUp':
      case 'nav.rangeDown': {
        const backwards = entry.id === 'nav.up' || entry.id === 'nav.rangeUp';
        const isRange = entry.id.startsWith('nav.range');
        const next = navRows[currentRowIndex + (backwards ? -1 : 1)];
        if (!next) return;
        if (next.type === 'chapter') {
          if (!isRange) {
            selected.clear();
            anchorSceneId = undefined;
            focusType = 'chapter';
            focusId = next.id;
            refresh();
            await run(() => openScene(next.chapterId, undefined));
            return;
          }
          focusRow('chapter', next.id);
        } else {
          if (isRange) {
            const anchor = anchorSceneId || (type === 'scene' ? id : activeItem?.id) || next.id;
            const range = manuscriptSceneRange(project(), anchor, next.id);
            setSelection(event.ctrlKey || event.metaKey ? [...selected, ...range] : range, { anchor, focus: next.id });
          } else {
            setSelection([next.id], { anchor: next.id, focus: next.id });
            await run(() => openScene(next.chapterId, next.id));
            return;
          }
          focusRow('scene', next.id);
        }
        break;
      }
      case 'nav.delete':
        await run(() => deleteSceneGroup(selectedIds.length ? selectedIds : type === 'scene' && id ? [id] : []));
        break;
      case 'nav.rename':
        if (selectedIds.length > 1) return;
        if (type === 'chapter' && id) await run(() => requestRename('chapter', id));
        else {
          const sceneId = selectedIds[0] || (type === 'scene' ? id : undefined);
          if (sceneId) await run(() => requestRename('scene', sceneId));
        }
        break;
      case 'nav.open':
        if (type === 'chapter' && id) await run(() => openScene(id, undefined));
        else {
          const scene = scenes.find((item) => item.sceneId === (type === 'scene' ? id : active().sceneId));
          if (scene) await run(() => openScene(scene.chapterId, scene.sceneId));
        }
        break;
      case 'nav.escape':
        if (selectedIds.length > 1) {
          const preferred =
            activeItem?.type === 'scene' && selected.has(activeItem.id) ? activeItem.id : selectedIds.at(-1);
          setSelection([preferred], { anchor: preferred, focus: preferred });
          focusRow('scene', preferred, { scroll: false });
        } else if (type === 'scene' && id) {
          setSelection([id], { anchor: id, focus: id });
        }
        break;
      default:
        break;
    }
  }

  function handleKeydown(event) {
    if (event.defaultPrevented || safeClosest(event.target, '[data-manuscript-nav-menu="true"]')) return;
    const entry = matchShortcut(event, 'navigation');
    if (!entry) return;
    void handleKeyboardAction(event, entry);
  }

  function handleBodyClick(event) {
    const item = safeClosest(event.target, MENU_ITEM);
    if (item && menuState && body.contains(item)) {
      void run(() => handleMenuAction(item));
      return;
    }
    if (menuState && !safeClosest(event.target, '[data-manuscript-nav-menu="true"]')) closeMenu();
  }

  function handleBodyPointerDown(event) {
    invalidatePendingNavigation();
    if (menuState && !safeClosest(event.target, '[data-manuscript-nav-menu="true"]')) closeMenu();
  }

  function handleBodyPointerOver(event) {
    const item = safeClosest(event.target, MENU_ITEM);
    if (menuState && item && menuState.submenuByTrigger.has(item)) showSubmenu(item);
    else if (menuState && safeClosest(event.target, '[data-manuscript-nav-menu="true"]') === menuState.menus[0])
      closeSubmenus();
  }

  function handleBodyKeydown(event) {
    menuKeydown(event);
  }

  function handleContainerClick(event) {
    void run(() => handleClick(event));
  }
  function handleContainerContextMenu(event) {
    handleContextMenu(event);
  }
  function handleContainerDragStart(event) {
    handleDragStart(event);
  }
  function handleContainerDragOver(event) {
    handleDragOver(event);
  }
  function handleContainerDrop(event) {
    void run(() => handleDrop(event));
  }
  function handleContainerDragEnd() {
    handleDragEnd();
  }

  container.addEventListener('click', handleContainerClick);
  container.addEventListener('contextmenu', handleContainerContextMenu);
  container.addEventListener('keydown', handleKeydown);
  container.addEventListener('dragstart', handleContainerDragStart);
  container.addEventListener('dragover', handleContainerDragOver);
  container.addEventListener('drop', handleContainerDrop);
  container.addEventListener('dragend', handleContainerDragEnd);
  body.addEventListener?.('click', handleBodyClick);
  body.addEventListener?.('pointerdown', handleBodyPointerDown);
  body.addEventListener?.('pointerover', handleBodyPointerOver);
  body.addEventListener?.('keydown', handleBodyKeydown);

  const api = {
    decorate,
    refresh,
    dispose,
    getSelection: () => orderedSelection(),
    get selection() {
      return orderedSelection();
    },
  };

  function dispose() {
    if (disposed) return;
    disposed = true;
    closeMenu();
    container.removeEventListener('click', handleContainerClick);
    container.removeEventListener('contextmenu', handleContainerContextMenu);
    container.removeEventListener('keydown', handleKeydown);
    container.removeEventListener('dragstart', handleContainerDragStart);
    container.removeEventListener('dragover', handleContainerDragOver);
    container.removeEventListener('drop', handleContainerDrop);
    container.removeEventListener('dragend', handleContainerDragEnd);
    body.removeEventListener?.('click', handleBodyClick);
    body.removeEventListener?.('pointerdown', handleBodyPointerDown);
    body.removeEventListener?.('pointerover', handleBodyPointerOver);
    body.removeEventListener?.('keydown', handleBodyKeydown);
    selected.clear();
    for (const button of allVisibleRows())
      button.classList.remove(
        SELECTED_CLASS,
        FOCUSED_CLASS,
        ACTIVE_CLASS,
        DROP_BEFORE_CLASS,
        DROP_AFTER_CLASS,
        DROP_INTO_CLASS
      );
  }

  refresh();
  return api;
}
