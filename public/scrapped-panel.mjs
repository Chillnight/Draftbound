import {appendBlocks} from './editor-dom.mjs';
import {collectionPage} from './scraps-model.mjs';
import {attachFloatingPanel} from './review-panel.mjs';
import {listenForOtherDock, requestDualDock} from './dual-divider.mjs';

export function installScrappedPanel({getProject, tr, notify, onSetIncorporated, onEditIdea, onPinIdea}) {
  const toolbar = document.querySelector('.editor-toolbar'), host = document.querySelector('#manuscript-view');
  const el = (tag, cls, value) => {
    const node = document.createElement(tag); if (cls) node.className = cls;
    if (value !== undefined) node.textContent = value; return node;
  };
  const button = (cls,label,run) => {
    const node = el('button',cls,label); node.type = 'button'; node.addEventListener('click',run); return node;
  };
  let panel, owner, render, lastBounds, disposeFloating, disposeDock, mode, reveal;
  const collectionTitle = tr('Ideen & Scrapped','Ideas & Scrapped');
  const entry = button('quiet-button',collectionTitle,()=>panel ? close() : open());
  entry.id = 'scrapped-button'; entry.title = tr('Ideen und aufgehobene Textstellen öffnen','Open ideas and saved passages');
  entry.setAttribute('aria-controls','scrapped-panel'); entry.setAttribute('aria-pressed','false');
  toolbar.insertBefore(entry,document.querySelector('#dictionary-button')?.parentNode === toolbar ? document.querySelector('#dictionary-button') : null);
  function close(focus = true) {
    if (!panel) return;
    disposeFloating?.(); disposeDock?.(); disposeFloating = disposeDock = undefined;
    host.classList.remove('scrapped-dual'); panel.remove(); panel = reveal = render = owner = mode = undefined;
    entry.setAttribute('aria-pressed','false'); if (focus) entry.focus();
  }
  function open() {
    if (!getProject() || panel) return;
    owner = getProject();
    panel = el('section','scrapped-panel'); panel.id = 'scrapped-panel'; panel.setAttribute('aria-labelledby','scrapped-title');
    const openingPanel = panel, openingOwner = owner;
    const head = el('header','scrapped-head'), titles = el('div'), title = el('h2','',collectionTitle);
    title.id = 'scrapped-title'; titles.append(title);
    const actions = el('div','scrapped-actions'), dual = button('quiet-button',tr('Dualansicht','Dual view'),()=>setMode(mode === 'dual' ? 'popup' : 'dual'));
    dual.dataset.scrappedDual = ''; const x = button('icon-button','×',()=>close());
    x.setAttribute('aria-label',tr('Schließen','Close')); x.title = x.getAttribute('aria-label');
    actions.append(dual,x); head.append(titles,actions);
    const passageIntro = tr('Gute Zeilen für später. Nur in diesem Projekt, nie im Buchexport.','Keep good lines for later. Only in this project, never in the book export.');
    const intro = el('p','scrapped-intro',passageIntro);
    const tabs = el('div','scrapped-tabs');
    tabs.setAttribute('role','group'); tabs.setAttribute('aria-label',collectionTitle);
    const passages = button('quiet-button',tr('Textstellen','Passages'),()=>selectTab('passages'));
    const ideas = button('quiet-button',tr('Ideen','Ideas'),()=>selectTab('ideas'));
    const create = button('quiet-button',tr('+ Neue Idee','+ New idea'),()=>editIdea());
    passages.dataset.collection = 'passages'; ideas.dataset.collection = 'ideas'; create.dataset.newIdea = '';
    tabs.append(passages,ideas,create);
    const filters = el('div','scrapped-filters'), search = el('input'), counter = el('span','scrapped-count');
    search.type = 'search'; search.dataset.scrappedSearch = '';
    counter.setAttribute('role','status'); filters.append(search,counter);
    const statusFilters = el('div','scrapped-status-filters');
    statusFilters.setAttribute('role','group');
    statusFilters.setAttribute('aria-label',tr('Scrapped-Status filtern','Filter by Scrapped status'));
    const openFilter = button('quiet-button',tr('Offen','Open'),()=>changeFilter(false));
    const incorporatedFilter = button('quiet-button',tr('Eingebaut','Incorporated'),()=>changeFilter(true));
    openFilter.dataset.scrappedStatusFilter = 'open';
    incorporatedFilter.dataset.scrappedStatusFilter = 'incorporated';
    statusFilters.append(openFilter,incorporatedFilter);
    const content = el('div','scrapped-content'), list = el('div','scrapped-list'), detail = el('section','scrapped-detail');
    const scrolling = el('div','scrapped-scroll');
    content.append(list,detail);
    scrolling.append(tabs,intro,statusFilters,filters,content);
    panel.append(head,scrolling);
    host.append(panel);
    entry.setAttribute('aria-pressed','true');
    const states = { ideas: {query:'',visible:30}, passages: {query:'',visible:30,incorporated:false} };
    let tab = 'passages', savingStatus = false, pinning = false;
    const active = () => panel === openingPanel && owner === openingOwner && getProject() === openingOwner;
    const canFocus = () => active() && !host.hidden && !document.querySelector('dialog[open]');
    function editIdea(id, text) {
      if (canFocus()) onEditIdea(openingOwner, id, text);
    }
    function selectTab(next) {
      if (!active()) return;
      tab = next;
      search.value = states[tab].query;
      render();
      list.scrollTop = detail.scrollTop = 0;
    }
    reveal = id => {
      if (!active() || !openingOwner.notes.some(note => note.id === id)) return;
      states.ideas = {query:'',visible:30,id};
      selectTab('ideas');
      if (canFocus()) list.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:'nearest'});
    };
    function changeFilter(incorporated) {
      if (states.passages.incorporated === incorporated) return;
      Object.assign(states.passages,{incorporated,visible:30,id:undefined});
      render();
    }
    async function pin(row, trigger) {
      if (pinning || !canFocus() || !openingOwner.notes.includes(row)) return;
      pinning = true;
      trigger.disabled = true;
      try {
        await onPinIdea(openingOwner,row.id);
      } catch (error) {
        if (active()) notify(error.message || tr('Anheften fehlgeschlagen.','Could not pin the note.'));
      } finally {
        pinning = false;
        if (active()) {
          const pinButton = detail.querySelector('[data-pin-idea]');
          if (pinButton) pinButton.disabled = false;
        }
      }
    }
    async function changeStatus(row, trigger) {
      if (savingStatus || owner !== openingOwner || getProject() !== openingOwner) return;
      savingStatus = true;
      const restoreFocus = document.activeElement === trigger;
      trigger.disabled = true;
      try {
        await onSetIncorporated(openingOwner,row,row.incorporated !== true);
      } catch {
        if (panel === openingPanel && getProject() === openingOwner)
          notify(tr('Der Status konnte nicht bestätigt werden. Der Eintrag bleibt erhalten.',
            'The status could not be confirmed. The passage is still kept.'));
      } finally {
        savingStatus = false;
        if (panel === openingPanel && getProject() === openingOwner) {
          const canRestoreFocus = restoreFocus && [trigger,document.body].includes(document.activeElement);
          render();
          if (canRestoreFocus && canFocus() && tab === 'passages')
            (states.passages.incorporated ? incorporatedFilter : openFilter).focus({preventScroll:true});
        }
      }
    }
    function setMode(next) {
      disposeFloating?.(); disposeFloating = undefined;
      if (next === 'dual') requestDualDock(host,'scrapped');
      mode = next; const docked = next === 'dual';
      panel.dataset.presentation = next; panel.setAttribute('role',docked ? 'region' : 'dialog');
      dual.setAttribute('aria-pressed',String(docked)); dual.title = docked ? tr('Als Fenster anzeigen','Show as a window') : tr('Neben dem Manuskript anzeigen','Dock beside manuscript');
      host.classList.toggle('scrapped-dual',docked);
      if (!docked) {
        const width = Math.min(640,Math.max(350,innerWidth*.5)), height = Math.min(600,innerHeight*.72);
        disposeFloating = attachFloatingPanel(panel,{header:head,isOpen:()=>!!panel && mode === 'popup',
          initialBounds:lastBounds || {x:innerWidth-width-32,y:76,width,height},minWidth:320,minHeight:260,gap:0,
          resizeClass:'scrapped-resize',resizeLabel:tr('Größe von Scrapped ändern','Resize Scrapped'),
          resizeHint:tr('Ziehen oder Pfeiltasten verwenden','Drag or use the arrow keys'),moveHint:tr('Fenster verschieben','Move window'),
          onGeometry:bounds=>{lastBounds=bounds;}});
      }
    }
    function date(date) {
      const language = document.documentElement.lang || 'de-AT';
      return new Intl.DateTimeFormat(language,{dateStyle:'medium'}).format(new Date(date));
    }
    const short = text => text.slice(0,320).trim().replace(/\s+/gu,' ').slice(0,100);
    const source = row => [row.chapterTitle,row.sceneTitle].filter((v,i,a)=>v && a.indexOf(v)===i).join(' · ');
    async function copy(row,display) {
      if (owner !== getProject() || !owner.scraps?.includes(row)) return;
      try {
        try {
          if (!globalThis.ClipboardItem || !navigator.clipboard?.write) throw new Error();
          await navigator.clipboard.write([new ClipboardItem({'text/plain':new Blob([row.text],{type:'text/plain'}),
            'text/html':new Blob([display.innerHTML],{type:'text/html'})})]);
        } catch { await navigator.clipboard.writeText(row.text); }
        notify(tr('Textstelle kopiert. Mit Strg+V kannst du sie wieder einfügen.','Passage copied. Press Ctrl+V to insert it again.'));
      } catch {
        const range = document.createRange(); range.selectNodeContents(display);
        const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
        notify(tr('Textstelle markiert. Drücke Strg+C zum Kopieren.','Passage selected. Press Ctrl+C to copy.'));
      }
    }
    render = () => {
      if (!panel || getProject() !== owner) return close(false);
      const showIdeas = tab === 'ideas', state = states[tab];
      const incorporatedView = states.passages.incorporated;
      passages.setAttribute('aria-pressed',String(!showIdeas));
      ideas.setAttribute('aria-pressed',String(showIdeas));
      statusFilters.hidden = showIdeas;
      create.hidden = !showIdeas;
      intro.textContent = showIdeas ? tr('Ideen sind Projektnotizen. Änderungen sind in beiden Ansichten sichtbar.',
        'Ideas are project notes. Edits appear in both views.') : passageIntro;
      search.placeholder = showIdeas ? tr('Titel oder Idee suchen …','Search titles or ideas …') :
        tr('Text, Kapitel oder Szene suchen …','Search text, chapter or scene …');
      search.setAttribute('aria-label',search.placeholder);
      openFilter.setAttribute('aria-pressed',String(!incorporatedView));
      incorporatedFilter.setAttribute('aria-pressed',String(incorporatedView));
      const q = state.query.trim();
      const {items, row, total, matches} = collectionPage(owner, tab, state);
      state.id = row?.id;
      counter.textContent = q ? matches+' / '+total : String(total);
      list.replaceChildren(); detail.replaceChildren(); content.classList.toggle('is-empty',!row);
      if (!row) {
        const state = el('div','scrapped-empty');
        if (showIdeas) {
          state.append(el('h3','',q ? tr('Keine passende Idee','No matching ideas') : tr('Noch keine Ideen','No ideas yet')),
            el('p','',q ? tr('Versuche einen anderen Suchbegriff.','Try another search term.') :
              tr('Lege eine Idee an oder kopiere markierten Text aus dem Manuskript.',
                'Create an idea or copy selected text from the manuscript.')));
          detail.append(state); return;
        }
        const hasSavedPassages = Boolean(owner.scraps?.length);
        const title = q ? tr('Keine passende Stelle','No matching passages') :
          incorporatedView ? tr('Noch nichts als eingebaut markiert','Nothing marked as incorporated yet') :
          hasSavedPassages ? tr('Keine offenen Textstellen','No open passages') :
          tr('Noch keine aufgehobenen Textstellen','No saved passages yet');
        const hint = q ? tr('Versuche einen anderen Suchbegriff.','Try another search term.') :
          incorporatedView ? tr('Markiere eine verwendete Stelle unter Offen als eingebaut.','Mark a used passage as incorporated under Open.') :
          hasSavedPassages ? tr('Deine verwendeten Textstellen findest du unter Eingebaut.','Find your used passages under Incorporated.') :
          tr('Markiere einen Dialog oder Absatz im Manuskript. Mit Rechtsklick → "Nach Scrapped verschieben" hebst du ihn hier für später auf.',
            'Select a dialogue or paragraph in your manuscript. Right-click → "Move to Scrapped" to save it here for later.');
        state.append(el('h3','',title),el('p','',hint));
        detail.append(state); return;
      }
      for (const item of items) {
        const itemButton = button('scrapped-item',undefined,()=>{
          if (!active()) return;
          state.id=item.id; render(); detail.scrollTop=0; list.querySelector('[aria-pressed="true"]')?.focus();
        });
        if (showIdeas) itemButton.dataset.ideaItem = item.id;
        else itemButton.dataset.scrappedItem = item.id;
        itemButton.setAttribute('aria-pressed',String(item.id === row.id));
        const name = showIdeas ? short(item.title) || tr('Unbenannt','Untitled') : short(item.text);
        const description = showIdeas ? short(item.content) : source(item)||date(item.createdAt);
        itemButton.append(el('span','scrapped-item-title',name),el('small','',description)); list.append(itemButton);
      }
      if (matches > items.length) list.append(button('quiet-button',tr('Mehr anzeigen','Show more'),()=>{
        state.visible+=30; render();
      }));
      if (showIdeas) {
        const actions = el('div','scrapped-passage-actions');
        const edit = button('quiet-button',tr('Bearbeiten','Edit'),()=>editIdea(row.id));
        const pinButton = button('quiet-button',tr('Am Corkboard anheften','Pin to Corkboard'),event=>pin(row,event.currentTarget));
        pinButton.dataset.pinIdea = ''; pinButton.disabled = pinning;
        edit.dataset.editIdea = '';
        actions.append(edit,pinButton);
        // Keep initial layout bounded even for notes near the storage limit.
        const text = el('div','scrapped-passage');
        text.dataset.ideaText = '';
        detail.append(el('h3','idea-title',row.title || tr('Unbenannt','Untitled')),actions,text);
        let length = 0;
        const more = button('quiet-button',tr('Weiterlesen','Read more'),revealText);
        function revealText() {
          length = Math.min(row.content.length,length+12000);
          if (length < row.content.length && /[\uD800-\uDBFF]/.test(row.content[length-1])) length++;
          text.textContent = row.content.slice(0,length);
          if (length < row.content.length) detail.append(more);
          else more.remove();
        }
        revealText();
        return;
      }
      const meta = el('div','scrapped-meta'), from = el('small','',[source(row),date(row.createdAt)].filter(Boolean).join(' · '));
      const display = el('div','scrapped-passage'); display.dataset.scrappedText = ''; appendBlocks(display,row.blocks);
      const copyButton=button('quiet-button',tr('Text kopieren','Copy passage'),()=>copy(row,display)); copyButton.dataset.scrappedCopy='';
      const statusButton = button('quiet-button',row.incorporated === true ? tr('Wieder öffnen','Reopen passage') :
        tr('Als eingebaut markieren','Mark as incorporated'),event=>changeStatus(row,event.currentTarget));
      statusButton.dataset.scrappedStatusAction = '';
      statusButton.disabled = savingStatus;
      const passageActions = el('div','scrapped-passage-actions');
      const copyIdea = button('quiet-button',tr('Als Idee kopieren','Copy as idea'),()=>{
        if (active() && openingOwner.scraps.includes(row)) editIdea(undefined,row.text);
      });
      copyIdea.dataset.copyIdea = '';
      passageActions.append(copyButton,copyIdea,statusButton);
      meta.append(from,passageActions); detail.append(meta,display);
    };
    search.addEventListener('input',()=>{
      Object.assign(states[tab],{query:search.value,visible:30,id:undefined});
      render(); list.scrollTop = detail.scrollTop = 0;
    });
    panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}});
    disposeDock = listenForOtherDock(host,'scrapped',()=>{if(mode==='dual')setMode('popup');});
    setMode('popup'); render(); search.focus({preventScroll:true});
  }
  return { close, refresh:()=>render?.(), revealIdea(id) {
    if (host.hidden || document.querySelector('dialog[open]')) return;
    if (!panel) open();
    reveal?.(id);
  } };
}
