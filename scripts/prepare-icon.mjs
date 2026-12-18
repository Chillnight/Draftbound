// Resize the official, unchanged PNG source, preserving its original motif and alpha.
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {readFile,writeFile} from 'node:fs/promises';
const source=await readFile(new URL('../assets/branding/draftbound-icon.png',import.meta.url));
const mark=await loadImage(source),sizes=[16,24,32,48,64,128,256],images=[];
for(const size of sizes){const canvas=createCanvas(size,size);canvas.getContext('2d').drawImage(mark,0,0,size,size);images.push(canvas.toBuffer('image/png'));}
const header=Buffer.alloc(6+16*sizes.length);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);let offset=header.length;
for(let i=0;i<sizes.length;i++){const pos=6+i*16;header[pos]=sizes[i]===256?0:sizes[i];header[pos+1]=header[pos];header.writeUInt16LE(1,pos+4);header.writeUInt16LE(32,pos+6);header.writeUInt32LE(images[i].length,pos+8);header.writeUInt32LE(offset,pos+12);offset+=images[i].length;}
await writeFile(new URL('../desktop/draftbound.ico',import.meta.url),Buffer.concat([header,...images]));
