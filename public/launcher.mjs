// Local artwork from the approved Draftbound library. No data enters SVG markup.
import {bookMark} from './workspace-icons.mjs';
const canal = `<svg class="art" viewBox="0 0 390 176" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
        <circle cx="266" cy="68" r="44" fill="var(--sun)"/>
        <g fill="currentColor" opacity=".38"><path d="M0 113 40 77 62 81 89 66 137 95 167 88 196 98 220 92 253 104 300 82 314 91 352 67 390 94V130H0Z"/><path d="M38 116V91l10-7 10 7v9h8V87l8-5 6 6v14h9V91l14-10 14 10v17l25-13 12 10h10V80h5v-8l5-25 5 25v8h5v18l12-5 10 6v18ZM300 119V95h9V82l10-8 9 8v9l12-10 11 10V69l9-29 7 28v21l12-9 13 9v35Z"/></g>
        <g fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M162 118c2-29 120-29 131 0M80 118h282M84 94h38m-19-4h39m124 40h45m-26 10h37m-130-9h42m21-6h31m-88 16h72m-42 10h34m-62 7h30m13 7h14M199 49q6-1 9 4 2-7 10-7m-20-10q4-1 7 2 2-4 6-4m90 19q5 0 9 4 2-5 8-5"/></g>
        <path fill="currentColor" d="M0 117Q110 111 157 100Q227 80 298 100Q343 106 390 99V176H297L367 155L337 140L378 121L290 119Q282 88 228 88Q174 88 165 119L99 128 161 141 31 176H0Z" opacity=".55"/>
        <g fill="currentColor"><path d="M352 127V96l-9 5 11-27-6 2 11-30 10 30-5-2 11 24-10-4v24Zm21-12V77l-8 3 12-29-7 4 13-38 10 29v70Z"/><path d="M236 115h17l-3 3h-11Z"/></g>
      </svg>`;
const icons = {
  new:'M12 5v14M5 12h14',
  open:'M3 19V5q0-2 2-2h5l3 3h6q2 0 2 2v2M3 19l3-9h16l-3 10H4Z',
  import:'M12 3v12m-5-5 5 5 5-5M4 13v7h16v-7',
  settings:'M10 3h4l1 3 3 1 2-1 2 4-2 2v2l2 2-2 3-3-1-2 1-1 3h-4l-1-3-2-1-3 1-2-3 2-2v-2l-2-2 2-4 2 1 3-1zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  arrow:'M4 12h16m-7-7 7 7-7 7',
  drive:'M2 14l4-9h12l4 9v5H2Zm0 0h20M6 17h1m3 0h1'
};
const colors = ['#4e8985','#4b8c88','#6888a9','#b27b55','#758c63','#7c788f','#ac6760'];
function glyph(name) {
  const icon = document.createElement('span');
  icon.className = 'glyph';
  icon.innerHTML = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>';
  return icon;
}

export function recentDate(value,locale,today=new Date()) {
  if (!value) return '';
  const day = new Date(value);
  if (!Number.isFinite(day.getTime())) return '';
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate()-1);
  if (day.toDateString()===today.toDateString()) return (locale==='de'?'Heute, ':'Today, ')+
    day.toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit'});
  if (day.toDateString()===yesterday.toDateString()) return locale==='de'?'Gestern':'Yesterday';
  return day.toLocaleDateString(locale,{day:'numeric',month:'short',...(day.getFullYear()!==today.getFullYear()&&{year:'numeric'})});
}

export function mountLauncher({host,root,info,desktop,language,actions,open,toast,liveChapter,isOpening}) {
  const node = (tag,cls,label) => {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (label!==undefined) element.textContent = label;
    return element;
  };
  const button = (label,action,cls='',icon='') => {
    const control = node('button',cls);
    control.type='button';
    if (icon) control.append(glyph(icon));
    if (label) control.append(node('span','',label));
    control.addEventListener('click',async event=>{
      if (isOpening() || !control.isConnected || nav.getAttribute('aria-busy')==='true') return;
      try { await action(event); } catch(error) { toast(error.message); }
    });
    return control;
  };
  const label = (de,en) => language==='en'?en:de;
  host.classList.add('with-launcher');
  root.id='draftbound-library';
  root.lang=language;
  root.setAttribute('aria-label',label('Projektbibliothek','Project library'));
  const header=node('header'), brand=node('div','brand'), logo=node('span');
  logo.innerHTML=bookMark;
  brand.append(logo,node('span','','Draftbound'));
  const nav=node('nav','library-actions');
  nav.setAttribute('aria-label',label('Projektaktionen','Project actions'));
  const settings=button('',actions.settings,'settings','settings');
  settings.title=label('Einstellungen','Settings');
  settings.setAttribute('aria-label',settings.title);
  nav.append(button(label('Neu','New'),actions.new,'','new'),button(label('Öffnen','Open'),actions.open,'','open'),
    button(label('Importieren','Import'),actions.import,'','import'),settings);
  header.append(brand,nav);
  const main=node('main'), feature=node('div','focusbook'), image=node('span','art-host');
  image.innerHTML=canal;
  const details=node('div','bookinfo'), eyebrow=node('div','eyebrow'), title=node('h1'), meta=node('div','meta');
  details.setAttribute('aria-live','polite');
  details.append(eyebrow,title,meta);
  const resume=node('div','resume');
  const primary=button('',()=>selected ? launch(selected) : actions.new(),'write');
  const secondary=button(label('Abschnittsweise schreiben','Write in sections'),()=>launch(selected,true),'library-sections');
  resume.append(primary,secondary);
  feature.append(image,details,resume);
  const heading=node('div','heading');
  heading.append(node('h2','',label('Weitere Projekte','Other projects')),node('span','',label('Zuletzt bearbeitet','Last edited')));
  const shelf=node('div','shelf'), retry=node('div','retry'), status=node('span'), footer=node('footer');
  status.setAttribute('role','status');
  const again=button(label('Erneut prüfen','Check again'),()=>refresh(true));
  retry.append(status,again);
  if(actions.updates)footer.append(button(label('Updates','Updates'),actions.updates,'','settings'));
  footer.append(button(label('Speicher und Sicherungen','Storage and backups'),actions.storage,'','drive'),
    button(label('Lizenzen und Quellen','Licenses and sources'),actions.notices));
  main.append(feature,retry,heading,shelf,footer);
  root.append(header,main);
  if (actions.back) {
    const bar=node('div','library-navigation');
    const back=button(label('← Zurück','← Back'),actions.back), forward=button(label('Vorwärts →','Forward →'),actions.forward);
    back.dataset.historyDirection='back';
    forward.dataset.historyDirection='forward';
    bar.append(back,forward,button(label('Zum offenen Projekt · Esc','Return to project · Esc'),actions.return),
      button(label('Projekt schließen','Close project'),actions.close));
    header.append(bar);
  }
  let failureCount=0,nextRetry=0;
  let selected,revision=0,disposed=false,unsubscribe,inFlight=false,queued=false,lastCapacity=0,failed=false,observer;
  const rows=new Map(),swatches=new Map();
  const active=()=>!disposed&&root.isConnected&&document.body.classList.contains('library-open');
  const pending=()=>info.projects.some(item=>item.memoryDeferred);
  const selectedHistory=entry=>{
    const last=info.lastOpenedBook;
    return last?.schema===1 && last.root===info.root && last.id===entry.id && !!entry.projectId && last.projectId===entry.projectId;
  };
  const condition=entry=>entry.memoryDeferred?label('Titel zurückgestellt','Title deferred'):
    entry.conversionKind==='future'?label('Neuere Version erforderlich','Newer version required'):
    entry.loadError?label('Wiederherstellung öffnen','Open recovery'):
    entry.pendingSections?label('Abschnitt wiederherstellen','Recover section'):
    entry.paged?label('Großes Manuskript','Large manuscript'):entry.folderOnly?label('Projektordner','Project folder'):'';
  async function launch(entry,section=false) {
    if (!active() || !entry || isOpening()) return;
    if (desktop.currentBook && !await desktop.currentBook(info.listing,entry.id,entry.projectId)) {
      if (active()) {
        toast(label('Die Bibliothek hat sich geändert. Bitte erneut auswählen.','Library changed. Select the book again.'));
        await actions.reload();
      }
      return;
    }
    if (active() && !isOpening() && info.projects.includes(entry)) {
      try { await open(entry,section||entry.paged||entry.requiresSectionEditor); }
      finally { if (active() && pending()) void desktop.memory.current().then(sample).catch(()=>{}); }
    }
  }
  function promote() {
    const entry=selected, current=++revision;
    const hint=entry && condition(entry);
    eyebrow.textContent=!entry?'Draftbound':selectedHistory(entry)?label('Zuletzt geöffnet','Last opened'):
      label('Ausgewähltes Projekt','Selected project');
    title.textContent=entry?.title || label('Deine Bibliothek','Your library');
    title.title=entry ? entry.title+' · '+entry.directory : info.root;
    meta.textContent=entry ? hint||liveChapter(entry)||recentDate(entry.updatedAt,language) :
      label('Erstelle dein erstes Projekt oder öffne einen vorhandenen Ordner.','Create your first project or open an existing folder.');
    const text=!entry?label('Neues Projekt','New project'):entry.loadError||entry.conversionKind==='future'?hint:
      entry.pendingSections?hint:label('Weiterschreiben','Continue writing');
    primary.replaceChildren(node('span','',text),glyph('arrow'));
    primary.title=entry?.directory||info.root;
    primary.setAttribute('aria-label',text+(entry?' · '+entry.title:''));
    secondary.hidden=!(desktop.openPaged&&entry?.unified&&entry.sectional&&!entry.requiresSectionEditor&&!entry.loadError);
    if (entry?.projectId && !hint && !liveChapter(entry) && desktop.bookChapter) {
      void desktop.bookChapter(info.listing,entry.id).then(first=>{
        if (first && active() && current===revision) meta.textContent=/^(Kapitel|Chapter)\s+1\b/i.test(first)?first:label('Erstes Kapitel · ','First chapter · ')+first;
      }).catch(()=>{});
    }
  }
  function paint() {
    const ordered=[...info.projects].sort((a,b)=>(b.updatedAt||'').localeCompare(a.updatedAt||'')||a.id.localeCompare(b.id));
    const counts=new Map();
    for(const item of ordered)counts.set(item.title,(counts.get(item.title)||0)+1);
    const previous=selected, last=info.lastOpenedBook;
    const deferredLast=last?.schema===1 && last.root===info.root
      ? ordered.find(item=>item.memoryDeferred && item.id===last.id) : null;
    selected=ordered.find(item=>item.id===previous?.id && (!previous.projectId||previous.projectId===item.projectId))||
      ordered.find(selectedHistory)||deferredLast||ordered[0];
    const visible=new Set(ordered.filter(item=>item!==selected).map(item=>item.id));
    for (const [key,row] of rows) if (!visible.has(key)) {row.control.remove();rows.delete(key);}
    let position=0;
    for (const entry of ordered) {
      if (!swatches.has(entry.id)) swatches.set(entry.id,colors[swatches.size%colors.length]);
      if (entry===selected) continue;
      let row=rows.get(entry.id);
      if (!row) {
        const spine=node('span','spine'), name=node('span','title user-content'), date=node('time');
        spine.style.setProperty('--book',swatches.get(entry.id));
        spine.setAttribute('aria-hidden','true');
        const control=button('',event=>{
          if (event.ctrlKey || event.metaKey) return launch(row.entry);
          selected=row.entry;
          paint();
          primary.focus({preventScroll:true});
          if (host.scrollTop>feature.offsetTop) host.scrollTop=0;
        });
        control.title=label('Strg + Klick oder Strg + Eingabe zum direkten Öffnen','Ctrl + click or Ctrl + Enter to open directly');
        control.addEventListener('keydown',event=>{
          if (event.ctrlKey && event.key==='Enter') {
            event.preventDefault();
            void launch(row.entry).catch(error=>toast(error.message));
          }
        });
        control.replaceChildren(spine,name,date);
        row={control,name,date};rows.set(entry.id,row);
      }
      row.entry=entry;
      row.name.textContent=entry.title;
      row.name.title=entry.title+' · '+entry.directory;
      const hint=condition(entry);
      if ((hint && !entry.memoryDeferred) || counts.get(entry.title)>1)
        row.name.append(node('span','hint',hint||entry.id));
      row.date.textContent=recentDate(entry.updatedAt,language);
      if (entry.updatedAt) row.date.dateTime=entry.updatedAt;
      if (shelf.children[position]!==row.control) shelf.insertBefore(row.control,shelf.children[position]||null);
      position++;
    }
    heading.hidden=!visible.size;
    shelf.hidden=!visible.size;
    retry.hidden=!pending()&&!failed;
    status.textContent=failed ? label('Titel konnten nicht aktualisiert werden.','Could not refresh titles.') :
      label('Bei wenig freiem Speicher werden Titel später nachgeladen.','Titles will refresh as memory becomes available.');
    promote();
  }

  function dispose() {
    disposed=true;
    unsubscribe?.();
    observer?.disconnect();
  }
  function sample(budget={}) {
    const availableBytes=budget.catalogHeadroom ?? budget.availableBytes ?? 0;
    if (!active()) return dispose();
    if (availableBytes<=32*1024*1024) {lastCapacity=0;return;}
    const retryDue = failed && failureCount<=3 && Date.now()>=nextRetry;
    if (info.retryAt && availableBytes<info.retryAt) { lastCapacity=0;return; }
    if (lastCapacity && availableBytes<=lastCapacity && !retryDue) return;
    if (failed && !retryDue && lastCapacity) return;
    lastCapacity=availableBytes;
    void refresh(false);
  }
  async function refresh(manual) {
    if (!active()) return;
    if (isOpening()) { lastCapacity=0;return; }
    if (inFlight) { queued=true;return; }
    inFlight=true;
    again.setAttribute('aria-busy','true');
    try {
      const result=await desktop.retryLibrary(info.listing);
      if (!active() || isOpening()) { lastCapacity=0;return; }
      if (!result) {await actions.reload();return;}
      const focus=document.activeElement, top=host.scrollTop;
      info.projects=result.projects;
      info.retryAt=result.retryAt;
      failed=false;
      failureCount=0;
      paint();
      if (!pending()) { unsubscribe?.(); unsubscribe=undefined;observer?.disconnect(); }
      if ((focus===again && retry.hidden) || (focus && !focus.isConnected)) primary.focus({preventScroll:true});
      else if (focus?.isConnected && focus!==document.activeElement) focus.focus({preventScroll:true});
      host.scrollTop=top;
    } catch (error) {
      if (active()) {
        failed=true;
        nextRetry=Date.now()+1800 * 2 ** Math.min(failureCount++,2);
        paint();
        if(manual)toast(error.message);
      }
    } finally {
      again.removeAttribute('aria-busy');
      inFlight=false;
      if (queued && active() && pending()) {queued=false;void refresh(false);}
    }
  }
  paint();
  if (pending() && desktop.memory && desktop.retryLibrary) {
    unsubscribe=desktop.memory.subscribe(sample);
    observer=new MutationObserver(()=>{if(!active())dispose();});
    observer.observe(document.body,{attributes:true,attributeFilter:['class']});
    void desktop.memory.current().then(sample).catch(()=>{});
  }
  return dispose;
}
