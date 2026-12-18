import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {NtExecutable,NtExecutableResource} from 'pe-library';
import {createCanvas,loadImage} from '@napi-rs/canvas';
const sizes=[16,24,32,48,64,128,256],hash=b=>createHash('sha256').update(b).digest('hex');
const source=await fs.readFile('assets/branding/draftbound-icon.png'),ico=await fs.readFile('desktop/draftbound.ico'),frames=new Map();
for(let i=0;i<ico.readUInt16LE(4);i++){const at=6+i*16,size=ico[at]||256,length=ico.readUInt32LE(at+8),offset=ico.readUInt32LE(at+12);frames.set(size,ico.subarray(offset,offset+length));}
const result={source:'assets/branding/draftbound-icon.png',sha256:hash(source),sourceUnchanged:hash(source)==='891378b153c3c72e270b23b5e865d81c2eafb477e17d8125acdf71bad65ab1d2',sizes:[...frames.keys()],files:[]};
const mark=await loadImage(source);result.resizedFramesMatchSource=true;
for(const size of sizes){const c=createCanvas(size,size);c.getContext('2d').drawImage(mark,0,0,size,size);const png=c.toBuffer('image/png');if(!frames.get(size)?.equals(png))result.resizedFramesMatchSource=false;}
for(const file of process.argv.slice(2)){try{const bytes=await fs.readFile(file),resource=NtExecutableResource.from(NtExecutable.from(bytes,{ignoreCert:true})),groups=resource.entries.filter(e=>e.type===14),images=resource.entries.filter(e=>e.type===3);let matched=[];for(const group of groups){const data=Buffer.from(group.bin);for(let i=0;i<data.readUInt16LE(4);i++){const at=6+i*14,size=data[at]||256,id=data.readUInt16LE(at+12);const image=images.find(e=>e.id===id&&e.lang===group.lang)||images.find(e=>e.id===id);if(image&&frames.get(size)?.equals(Buffer.from(image.bin)))matched.push(size);}}matched=[...new Set(matched)].sort((a,b)=>a-b);result.files.push({file:path.resolve(file),sizes:matched,passed:sizes.every(s=>matched.includes(s))});}catch(e){result.files.push({file:path.resolve(file),passed:false,error:e.message});}}
result.passed=result.sourceUnchanged&&result.resizedFramesMatchSource&&sizes.every(s=>frames.has(s))&&result.files.every(f=>f.passed);await fs.mkdir('test-output',{recursive:true});await fs.writeFile('test-output/icon-verification-'+JSON.parse(await fs.readFile('package.json','utf8')).version+'.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));if(!result.passed)process.exitCode=1;
