import {readFile,writeFile} from 'node:fs/promises';import {join} from 'node:path';const windowsRoot='windows',stage='light'
const icns=await readFile(join(windowsRoot,'../macos/Dayflow.icns'))
const pictures=new Map()
for(let i=8;i<icns.length;){
  const size=icns.readUInt32BE(i+4)
  if(size<8 || size+i>icns.length) throw Error('Invalid ICNS')
  const png=icns.subarray(i+8,i+size)
  if(png.readUInt32BE(0)===0x89504e47 && png.readUInt32BE(16)<=256) pictures.set(png.readUInt32BE(16),png)
  i+=size
}
const images=[...pictures].sort((a,b)=>a[0]-b[0])
const directory=Buffer.alloc(6+16*images.length)
directory.writeUInt16LE(1,2)
directory.writeUInt16LE(images.length,4)
let offset=directory.length
images.forEach(([size,png],i)=>{
  const pos=6+16*i
  directory[pos]=directory[pos+1]=size%256
  directory.writeUInt16LE(1,pos+4)
  directory.writeUInt16LE(32,pos+6)
  directory.writeUInt32LE(png.length,pos+8)
  directory.writeUInt32LE(offset,pos+12)
  offset+=png.length
})
await writeFile(join(stage,'Dayflow.ico'),Buffer.concat([directory,...images.map(row=>row[1])]))
