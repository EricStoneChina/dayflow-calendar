import zipfile,struct,hashlib,zlib
from pathlib import Path
sha=lambda x:hashlib.sha256(x).digest()
for arch,machine in [('x64',0x8664),('arm64',0xaa64)]:
 base='../Dayflow-1.2.4-WebView2-'+arch
 data=Path(base+'-Setup.exe').read_bytes()
 num=lambda i:struct.unpack_from('<I',data,i)[0]
 pos=data.index(bytes.fromhex('efbeadde4e756c6c736f6674496e7374'))-4
 assert pos>0 and pos+num(pos+24)==len(data) and zlib.crc32(data[512:-4])==num(len(data)-4)
 i=pos+28
 blocks=set()
 while i<len(data)-4:
  field=num(i);n=field&0x7fffffff
  chunk=data[i+4:i+4+n]
  blocks.add(sha(zlib.decompress(chunk,-15) if field>>31 else chunk))
  i+=4+n
 assert i==len(data)-4
 with zipfile.ZipFile(base+'-Portable.zip') as z:
  assert z.testzip()==None
  for f in z.namelist():
   if f.endswith('/'):continue
   assert sha(z.read(f)) in blocks,f
   assert not any(x in f.lower() for x in ['electron','chrome_','app.asar'])
  for name in ['resources/DayflowMCP.exe','WebView2Loader.dll']:
   pe=z.read('Dayflow/'+name)
   assert struct.unpack_from('<H',pe,struct.unpack_from('<I',pe,60)[0]+4)[0]==machine
  assert b'Microsoft.Web.WebView2' in z.read('Dayflow/Dayflow.exe')
  print(arch,len(data),'bytes, verified',len(z.namelist()),'entries')
