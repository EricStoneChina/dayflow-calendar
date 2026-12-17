from pathlib import Path
import sys
root=Path(sys.argv[1])
for p in sorted(root.rglob('*'),reverse=True):
 print(('RMDir' if p.is_dir() else 'Delete')+' "$INSTDIR\\'+str(p.relative_to(root)).replace('/','\\')+'"')
