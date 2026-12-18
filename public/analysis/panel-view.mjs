// The analysis shell owns presentation, tab focus, and the inline results slot.
import { analysisText } from './analysis-i18n.mjs';
import { requestDualDock, listenForOtherDock } from '../dual-divider.mjs';
import { element, labelled } from './dom-helpers.mjs';
import { SECTIONS } from './layout-store.mjs';

const primaryTabs = ['overview', 'workComparison', 'words', 'rhythm'];
const sectionGroups = [
  ['section.overview', ['overview']], ['section.workComparison', ['workComparison']],
  ['work.group.words', ['words', 'ngrams', 'repetition']], ['work.group.style', ['rhythm', 'style', 'compass']],
  ['work.group.figures', ['names', 'dialogs', 'voices']], ['work.group.review', ['findings']],
];
const minimumWidth = 350;
const minimumHeight = 260;

export function createPanelView({ document: doc, language, layout, mode: initialMode = 'popup', attachPanel, handlers, switchOn, visibleSections }) {
  const t = (key) => analysisText(key, language);
  const tabs = new Map();
  const bodies = new Map();
  const slots = new Map();
  const scrollBySection = new Map();
  const shownListeners = new Set();
  const placesListeners = new Set();
  const disposers = [];
  const editorHost = doc.querySelector('#manuscript-view');
  disposers.push(listenForOtherDock(editorHost, 'analysis', () => { if (mode === 'dual') setMode('popup'); }));
  let section = visibleSections.includes(layout.section) ? layout.section : (visibleSections[0] ?? 'overview');
  let mode;
  let off = switchOn !== true;
  let popupBounds = layout.popupBounds;
  let detachFloating;
  let placesSection = null;
  let placesTrigger;
  let placesVisible = false;

  const title = element(doc, 'h2', { className: 'analysis-title', text: t('panel.title'), attrs: { id: 'analysis-title' } });
  const switchLabel = element(doc, 'label', { className: 'analysis-switch analysis-main-switch', attrs: {title:t('panel.switchHint')} });
  const switchInput = element(doc, 'input', { attrs: { type: 'checkbox', role: 'switch', 'aria-checked': !off } });
  switchInput.checked = !off;
  switchInput.addEventListener('change', () => handlers.onSwitch(switchInput.checked));
  switchLabel.append(switchInput, element(doc, 'span', {text:t('panel.switch')}));
  const dual = element(doc, 'button', {
    className: 'analysis-secondary analysis-mode-toggle',
    attrs: { type: 'button', 'data-analysis-dual': '', 'aria-label': t('panel.dual'), 'aria-pressed': false },
    on: {click: () => setMode(mode === 'dual' ? 'popup' : 'dual')},
  });
  const close = element(doc, 'button', {
    className: 'analysis-icon-button analysis-close',
    text: '×',
    attrs: { type: 'button', title: t('panel.close'), 'aria-label': t('panel.close') },
    on: {click: () => handlers.onClose()},
  });
  const head = element(doc, 'header', {className:'analysis-panel-head'}, [
    title, element(doc,'div',{className:'analysis-window-actions'},[dual,close]),
  ]);

  const status = element(doc, 'p', {className:'analysis-status',attrs:{role:'status','aria-live':'polite'}});
  const retry = element(doc, 'button', {
    className:'analysis-secondary analysis-retry',
    text:t('status.retry'),
    attrs:{type:'button',hidden:true},
    on:{click:() => handlers.onRetry()},
  });
  const context = element(doc, 'p', {className:'analysis-muted analysis-context'});
  const info = element(doc, 'div', {className:'analysis-panel-info'}, [switchLabel, status, context, retry]);
  const tabList = element(doc, 'div', {
    className:'analysis-tabs',
    attrs:{role:'tablist','aria-label':t('panel.sections')},
  });
  const menu = element(doc, 'select', { on: { change: () => handlers.onSection(menu.value) } });
  for (const [label, group] of sectionGroups) {
    const names = group.filter((name) => visibleSections.includes(name));
    if (!names.length) continue;
    menu.append(element(doc, 'optgroup', { attrs: { label: t(label) } },
      names.map((name) => element(doc, 'option', { text: t('section.' + name), attrs: { value: name } }))));
  }
  menu.value = section;
  const navigation = element(doc, 'div', { className: 'analysis-navigation', attrs: { hidden: off } }, [
    labelled(doc, 'analysis-section-menu', t('work.navigation'), menu), tabList,
  ]);
  const body = element(doc, 'div', {
    className:'analysis-body',
    attrs:{role:'tabpanel',id:'analysis-body','aria-labelledby':`analysis-tab-${section}`},
  });
  const disabled = element(doc, 'p', {className:'analysis-off',text:t('panel.off'),attrs:{hidden:!off}});
  body.append(disabled);

  for (const name of SECTIONS) {
    if (!visibleSections.includes(name)) continue;
    const tab = element(doc, 'button', {
      className:'analysis-tab',
      text:t(`section.${name}`),
      attrs:{type:'button',role:'tab',id:`analysis-tab-${name}`,'aria-selected':name===section,'aria-controls':'analysis-body',tabindex:name===section?0:-1},
      on:{click:() => handlers.onSection(name),keydown:event => tabKeys(event,name)},
    });
    tab.hidden = !primaryTabs.includes(name) && name !== section;
    tabs.set(name,tab);
    tabList.append(tab);
    const slot = element(doc, 'div', {className:'analysis-inline-slot'});
    const content = element(doc, 'div', {className:'analysis-section-content'});
    slots.set(name,slot);
    bodies.set(name,content);
    body.append(element(doc,'div',{className:'analysis-section',attrs:{'data-section':name,hidden:off || name!==section}},[slot,content]));
  }

  const dismissPlaces = element(doc, 'button', {
    className:'analysis-secondary analysis-dismiss-places',
    text:t('panel.hidePlaces'),
    attrs:{type:'button'},
    on:{click:() => hidePlaces({restoreFocus:true})},
  });
  const placesContent = element(doc, 'div', {className:'analysis-inline-content'});
  const places = element(doc, 'section', {
    className:'analysis-inline-places',
    attrs:{'aria-label':t('section.occurrences'),tabindex:-1,hidden:true},
  }, [dismissPlaces, placesContent]);
  const marksSlot = element(doc, 'div', {className:'analysis-marks-slot'});
  const scrolling = element(doc, 'div', {className:'analysis-panel-scroll'}, [info, navigation, marksSlot, body]);
  const root = element(doc, 'aside', {
    className:'analysis-panel',
    attrs:{'aria-labelledby':'analysis-title'},
  }, [head, scrolling]);
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    if (placesVisible && places.contains(event.target)) hidePlaces({restoreFocus:true});
    else handlers.onClose();
  });

  function setMode(next) {
    if (mode === next) return;
    detachFloating?.();
    detachFloating = undefined;
    mode = next;
    const isDual = mode === 'dual';
    if (isDual) requestDualDock(editorHost, 'analysis');
    root.setAttribute('data-presentation',mode);
    root.setAttribute('role', isDual ? 'region' : 'dialog');
    dual.textContent = t('panel.dual');
    dual.title = t(isDual ? 'panel.backToWindow' : 'panel.dual');
    dual.setAttribute('aria-pressed', String(isDual));
    editorHost?.classList.toggle('analysis-dual', isDual);
    if (isDual) return;

    const width = doc.defaultView?.innerWidth ?? 1024;
    const height = doc.defaultView?.innerHeight ?? 768;
    const startWidth = Math.min(690, Math.max(minimumWidth, Math.round(width * 0.55)));
    attachPopup(popupBounds ?? {x:width-startWidth-24,y:72,width:startWidth,height:Math.min(720,Math.round(height*0.78))});
  }

  function attachPopup(initialBounds) {
    detachFloating = attachPanel?.(root, {
      header:head,
      isOpen:() => root.parentNode !== null && editorHost?.hidden !== true && mode === 'popup',
      initialBounds, gap:0, minWidth:minimumWidth, minHeight:minimumHeight,
      resizeClass:'analysis-window-resize', resizeLabel:t('panel.resize'), resizeHint:t('panel.resizeHint'), moveHint:t('panel.moveHint'),
      onGeometry:(bounds) => {
        popupBounds = bounds;
        handlers.onGeometry?.(bounds);
      },
    });
  }

  function syncPlaces() {
    const visible = !off && placesSection === section;
    if (visible !== placesVisible) {
      placesVisible = visible;
      places.hidden = !visible;
      for (const listener of placesListeners) listener(visible);
    }
  }

  function hidePlaces({restoreFocus=false}={}) {
    const trigger = placesTrigger;
    placesSection = null;
    placesTrigger = undefined;
    syncPlaces();
    if (restoreFocus) {
      if (trigger && root.contains(trigger) && bodies.get(section)?.contains(trigger)) trigger.focus();
      else tabs.get(section)?.focus();
    }
  }

  function tabKeys(event,name) {
    const names = [...tabs.keys()].filter((name) => !tabs.get(name).hidden);
    const index = names.indexOf(name);
    let target;
    if (event.key === 'Home') target = names[0];
    else if (event.key === 'End') target = names.at(-1);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      target = names[(index + (event.key === 'ArrowRight' ? 1 : names.length-1)) % names.length];
    } else return;
    event.preventDefault();
    handlers.onSection(target);
    tabs.get(target)?.focus();
    tabs.get(target)?.scrollIntoView?.({block:'nearest',inline:'nearest'});
  }

  setMode(initialMode === 'dual' ? 'dual' : 'popup');

  return {
    element:root,
    mount(name,node) { bodies.get(name)?.replaceChildren(node); },
    mountPlaces(node) { placesContent.replaceChildren(node); },
    showPlaces(ownerSection, trigger) {
      const slot = slots.get(ownerSection);
      if (!slot) return;
      placesTrigger = trigger ?? doc.activeElement;
      placesSection = ownerSection;
      if (places.parentNode !== slot) slot.append(places);
      syncPlaces();
      if (placesVisible) {
        const heading = placesContent.querySelector('.analysis-heading') ?? places;
        heading.setAttribute('tabindex','-1');
        heading.focus();
        body.scrollTop = 0;
      }
    },
    hidePlaces,
    get placesSection() { return placesSection; },
    get placesVisible() { return placesVisible; },
    onPlacesVisibility(listener) {
      placesListeners.add(listener);
      return () => placesListeners.delete(listener);
    },
    showSection(name) {
      if (!bodies.has(name)) return;
      if (section !== name) scrollBySection.set(section,body.scrollTop);
      section = name;
      menu.value = section;
      for (const [key, content] of bodies) content.parentNode.hidden = off || key !== section;
      for (const [key,tab] of tabs) {
        tab.hidden = !primaryTabs.includes(key) && key !== section;
        tab.setAttribute('aria-selected',String(key === section));
        tab.tabIndex = key === section ? 0 : -1;
      }
      body.setAttribute('aria-labelledby',`analysis-tab-${section}`);
      body.scrollTop = scrollBySection.get(section) ?? 0;
      syncPlaces();
      for (const listener of shownListeners) listener(name);
    },
    mountMarks(node) { marksSlot.replaceChildren(node); },
    onShow(listener) {
      shownListeners.add(listener);
      return () => shownListeners.delete(listener);
    },
    addDisposer(fn) { disposers.push(fn); },
    setRetry(show) { retry.hidden = !show; },
    setStatus(text) { status.textContent = text; },
    setContext(text) { context.textContent = text; },
    setSwitch(on) {
      switchInput.checked = on === true;
      switchInput.setAttribute('aria-checked', String(switchInput.checked));
    },
    setOff(show) {
      off = show;
      disabled.hidden = !off;
      navigation.hidden = off;
      for (const [key, content] of bodies) content.parentNode.hidden = off || key !== section;
      syncPlaces();
    },
    get mode() { return mode; },
    get section() { return section; },
    focusTab() { (off ? switchInput : tabs.get(section))?.focus(); },
    dispose() {
      for (const fn of disposers.splice(0)) fn();
      detachFloating?.();
      editorHost?.classList.remove('analysis-dual');
      root.remove();
    },
  };
}
