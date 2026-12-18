// Export-worker only. Transform paragraph text once, then project edits back to
// rich-text runs. Quotes and words may cross run boundaries; formatting survives.
import { typesetGerman } from './language-engine/typography.mjs';
import { hyphenate } from './language-engine/hyphenate.mjs';

export function exportTypographyOptions(source, target, orthos = null) {
  const settings = source?.compileSettings ?? {};
  const german = ['de-DE','de-AT','de-CH'].includes(source?.language);
  return {
    enabled: german && settings.typography === true,
    hyphenation: german && target === 'print' && settings.hyphenation === true,
    region: source?.language,
    quoteStyle: settings.quoteStyle === 'regional' ? undefined : settings.quoteStyle,
    ligatures: target !== 'txt' && settings.ligatureSuppression !== false,
    numbers: { grouping: settings.numberGrouping === 'none' ? 'none' : source?.language === 'de-AT' ? 'thin' : 'dots', minDigits:5 },
    softHyphens: german && target === 'print' && settings.hyphenation === true,
    orthos,
  };
}

export function projectTextEditsToRuns(runs, changes, expectedText) {
  const segments=[]; let length=0;
  for(const run of runs){segments.push({start:length,end:length+run.text.length,run});length+=run.text.length;}
  const original=runs.map(run=>run.text).join(''),out=[];
  const styleKey=run=>JSON.stringify(Object.entries(run).filter(([key])=>key!=='text').sort(([a],[b])=>a.localeCompare(b)));
  let segmentCursor=0,lastStyleKey;
  const append=(text,run)=>{
    if(!text)return;
    const key=styleKey(run);
    if(out.length && lastStyleKey===key)out[out.length-1].text+=text;
    else out.push({...run,text});
    lastStyleKey=key;
  };
  const source=(start,end)=>{
    while(segmentCursor<segments.length && segments[segmentCursor].end<=start)segmentCursor++;
    let i=segmentCursor;
    while(i<segments.length && segments[i].start<end){const s=segments[i];append(original.slice(Math.max(start,s.start),Math.min(end,s.end)),s.run);i++;}
    segmentCursor=Math.max(segmentCursor,i-1);
  };
  let cursor=0;
  for(const edit of refineChanges(changes)){
    const {offset,before,after}=edit;
    if(!Number.isSafeInteger(offset)||offset<cursor||offset>original.length||typeof before!=='string'||typeof after!=='string'||original.slice(offset,offset+before.length)!==before)throw Error('Invalid typography edit');
    source(cursor,offset);
    let styleIndex=segmentCursor;
    while(styleIndex<segments.length&&segments[styleIndex].end<=offset)styleIndex++;
    const style=segments[styleIndex]?.run ?? segments.at(-1)?.run ?? {text:''};
    append(after,style);cursor=offset+before.length;
  }
  source(cursor,original.length);
  if(!out.length)out.push({...runs[0],text:''});
  if(out.map(run=>run.text).join('')!==expectedText)throw Error('Typography projection changed text');
  return out;
}

// Retain every unchanged character's original formatting, including digits in
// a grouped number spanning several differently formatted runs.
function refineChanges(changes){
  return changes.flatMap(edit=>{
    const a=edit.before,b=edit.after;
    if(a.length<2||!b.length||a.length>128||b.length>128)return [edit];
    const width=b.length+1,table=new Uint16Array((a.length+1)*width);
    for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)table[i*width+j]=a[i]===b[j]?1+table[(i+1)*width+j+1]:Math.max(table[(i+1)*width+j],table[i*width+j+1]);
    const out=[];let i=0,j=0,patch;
    const flush=()=>{if(patch){out.push(patch);patch=undefined;}};
    while(i<a.length||j<b.length){
      if(i<a.length&&j<b.length&&a[i]===b[j]){flush();i++;j++;continue;}
      patch??={offset:edit.offset+i,before:'',after:''};
      if(j<b.length&&(i===a.length||table[i*width+j+1]>=table[(i+1)*width+j]))patch.after+=b[j++];
      else patch.before+=a[i++];
    }
    flush();return out;
  });
}

function hyphenationOnly(text, options){
  const changes=[];
  for(const match of text.matchAll(/[\p{L}\u00ad]+/gu)){
    if(match[0].includes('\u00ad'))continue;
    for(const at of hyphenate(match[0],options))changes.push({offset:match.index+at,before:'',after:'\u00ad'});
  }
  let value='',cursor=0;
  for(const edit of changes){value+=text.slice(cursor,edit.offset)+edit.after;cursor=edit.offset;}
  return {text:value+text.slice(cursor),changes};
}

export function prepareTypographyProjection(project, options, target){
  // The input is already the book whitelist projection. Off means no second
  // manuscript-sized clone; renderers only read this projection.
  if(!options.enabled&&!options.hyphenation&&target!=='epub')return {...project,displayTitle:project.title};
  const transform=text=>options.enabled?typesetGerman(text,options):options.hyphenation?hyphenationOnly(text,options):{text,changes:[]};
  const clean=text=>target==='epub'?text.replaceAll('\u00ad',''):text;
  const chapters=project.chapters.map(chapter=>({...chapter,
    title:clean(options.enabled?typesetGerman(chapter.title,{...options,softHyphens:false,ligatures:false}).text:chapter.title),
    blocks:chapter.blocks.map(block=>{
      const original=block.runs.map(run=>run.text).join('');
      const changed=transform(original);
      const runs=changed.changes.length?projectTextEditsToRuns(block.runs,changed.changes,changed.text):block.runs.map(run=>({...run}));
      return {...block,runs:runs.map(run=>({...run,text:clean(run.text)}))};
    })}));
  return {...project,chapters,displayTitle:clean(options.enabled?typesetGerman(project.title,{...options,softHyphens:false,ligatures:false}).text:project.title)};
}
