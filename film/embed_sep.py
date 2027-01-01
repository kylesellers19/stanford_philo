"""Embed SEP section openings from the local index. Output stays on this machine. usage: embed_sep.py sep.db out_dir"""
import sqlite3,sys,numpy as np,json,time,pathlib
from fastembed import TextEmbedding
db=sqlite3.connect(f'file:{sys.argv[1]}?mode=ro',uri=True); out=pathlib.Path(sys.argv[2]); out.mkdir(exist_ok=True,parents=True)
rows=db.execute("""SELECT s.entry_id,e.title,s.anchor,s.path,s.ord,substr(s.text,1,1100) FROM sections s JOIN entries e ON e.id=s.entry_id
 WHERE s.kind='body' AND length(s.text)>300 AND lower(coalesce(s.heading,'')) NOT GLOB '*bibliograph*' ORDER BY s.entry_id,s.ord""").fetchall()
print(len(rows),'sections from',len({r[0] for r in rows}),'entries',flush=True)
m=TextEmbedding('BAAI/bge-small-en-v1.5'); t=time.time(); V=[]
for i,v in enumerate(m.embed([f'{r[1]}. {r[3] or ""}. {r[5]}' for r in rows],batch_size=64)):
    V.append(v)
    if i%2000==0: print(i,round(time.time()-t),'s',flush=True)
np.save(out/'sep.npy',np.array(V,dtype='float32')); json.dump([r[:5] for r in rows],open(out/'sep_rows.json','w')); print('done',round(time.time()-t))
