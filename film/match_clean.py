"""Cleaned match: films -> curated SEP topics -> themes and most-cited thinkers.
usage: match_clean.py films_all.json vec_dir sep.db out_dir"""
import json,sys,csv,re,sqlite3,pathlib,itertools,numpy as np
from collections import Counter,defaultdict
from fastembed import TextEmbedding
from common import premise,demask
from topics import TOPICS
F=json.load(open(sys.argv[1])); vd=pathlib.Path(sys.argv[2]); db=sqlite3.connect(f'file:{sys.argv[3]}?mode=ro',uri=True); out=pathlib.Path(sys.argv[4]); out.mkdir(exist_ok=True,parents=True)
V=np.load(vd/'sep.npy'); R=json.load(open(vd/'sep_rows.json')); V/=np.linalg.norm(V,axis=1,keepdims=True)
seen=set();U=[];G=[]
chunks=lambda t,n=180:[' '.join(w[i:i+n]) for w in [t.split()] for i in range(0,len(w),n) if i==0 or len(w)-i>40][:8]
for f in sorted(F,key=lambda f:-float(f['gross'])):
    if f['wyear']<2000 or f['wiki'] in seen: continue
    seen.add(f['wiki']); p=demask(premise(f['lede']),f['wiki']); pl=demask(f['plot'],f['wiki'])
    g=(chunks(pl) if len(pl.split())>=100 else [])+([p] if len(p.split())>=12 else [])
    if g: U.append(f);G.append(g)
M=TextEmbedding('BAAI/bge-small-en-v1.5'); norm=lambda E:E/np.linalg.norm(E,axis=1,keepdims=True)
c=vd/'films_clean.npy'; flat=[x for g in G for x in g]
if c.exists() and len(np.load(c))==len(flat): E=np.load(c)
else: E=norm(np.array(list(M.embed(flat,batch_size=64)),dtype='float32')); np.save(c,E)
b=np.cumsum([0]+[len(g) for g in G]); title=dict(db.execute('SELECT id,title FROM entries'))
T=[];missing=[]
for th,ids,d in TOPICS:
    i=next((x for x in ids if x in title),None); (T if i else missing).append((th,i or ids,d))
print('topics without an SEP entry (dropped):',missing)
D=norm(np.array(list(M.embed([d for _,_,d in T])),dtype='float32')); ix=defaultdict(list)
for k,r in enumerate(R): ix[r[0]].append(k)
def pool(X,top):   # film score from its chunks: mean of the best `top`
    return np.array([np.sort(X[b[i]:b[i+1]],0)[-top:].mean(0) for i in range(len(G))])
Sd={t:pool(E@D.T,t) for t in(2,8)}
Ss=pool(np.stack([(E@V[ix[i]].T).max(1) for _,i,_ in T],1),8)
z=lambda S:(S-S.mean(0))/S.std(0)
row=lambda S:(S-S.mean(1,keepdims=True))/S.std(1,keepdims=True)
names=list(dict.fromkeys(t[0] for t in T)); col={n:[j for j,t in enumerate(T) if t[0]==n] for n in names}
def themes(Z,how): return np.stack([np.sort(Z[:,col[n]],1)[:,-how:].mean(1) for n in names],1)
H=list(csv.DictReader(open(pathlib.Path(__file__).parent/'handcheck.csv'))); pos={f['wiki']:i for i,f in enumerate(U)}; H=[h for h in H if h['wikipedia'] in pos]
def acc(TH,hs,k=1): return np.mean([any(names[j] in h['accept'].split(' | ') for j in np.argsort(-TH[pos[h['wikipedia']]])[:k]) for h in hs])
tune,test=H[::2],H[1::2]; res=[]
for t,a,w,how in itertools.product((2,8),(0,.3,.5,.7,1),(0,.3,.6),(1,2)):
    S=a*z(Sd[t])+(1-a)*z(Ss); raw=a*row(Sd[t])+(1-a)*row(Ss); Z=row((1-w)*S+w*raw); TH=themes(Z,how); res.append((acc(TH,tune)+acc(TH,tune,2),-len(res),(t,a,w,how),Z,TH))
res.sort(key=lambda r:r[:2],reverse=True); _,_,cfg,Z,TH=res[0]
chance=np.mean([len(h['accept'].split(' | '))/len(names) for h in test])
rep=[f'labelled films: {len(H)} ({len(tune)} to choose settings, {len(test)} held out)',f'settings (chunks, description weight, raw weight, topics per theme): {cfg}',
 f'choosing set: top theme right {acc(TH,tune):.2f}, in top two {acc(TH,tune,2):.2f}',f'HELD OUT: top theme right {acc(TH,test):.2f}, in top two {acc(TH,test,2):.2f}, chance for top theme {chance:.2f}']
for h in test:
    o=np.argsort(-TH[pos[h['wikipedia']]])[:2]
    if names[o[0]] not in h['accept']: rep.append(f"  miss: {h['title']} ({h['year']}): got {names[o[0]]} / {names[o[1]]}; accepted {h['accept']}")
open(out/'handcheck_result.txt','w').write('\n'.join(rep)); print('\n'.join(rep))
# thinkers: authors cited most in a topic's entry, relative to how widely they are cited across the SEP
auth={};
for e,t in db.execute('SELECT entry_id,text FROM bib ORDER BY entry_id,ord'):
    m=re.match(r"^([A-Z][\w'’\-À-ž]+(?: [A-Z][\w'’\-À-ž]+)?), ([A-Z][\w.\-À-ž]*)(?![\w.\-À-ž]| of )",t.strip())   # not "Augustine, City of God"
    if re.match(r'^[–—-]{2,}',t.strip()): k=auth.get((e,'last'))
    else: k=f'{m.group(1)}, {m.group(2)[0]}.' if m else None; auth[(e,'last')]=k
    if k: auth.setdefault(e,Counter())[k]+=1
full=defaultdict(Counter)
for (t,) in db.execute('SELECT text FROM bib'):
    m=re.match(r"^([A-Z][\w'’\-À-ž]+(?: [A-Z][\w'’\-À-ž]+)?), ([A-Z][\w\-À-ž]{2,}(?: (?:de|von|van|du)(?=[ ,.]))?)",t.strip())   # keep "Simone de"
    if m: full[f'{m.group(1)}, {m.group(2)[0]}.'][m.group(2)+' '+m.group(1)]+=1
C={e:c for e,c in auth.items() if isinstance(e,str)}; df=Counter(k for c in C.values() for k in c); N=len(C)
show=lambda k:full[k].most_common(1)[0][0] if full[k] else k.split(', ')[1]+' '+k.split(', ')[0]
tw=[{k:n*np.log(N/df[k])/5 for k,n in C.get(i,Counter()).items() if n>1} for _,i,_ in T]
tw=[{k:v/(max(w.values()) or 1) for k,v in w.items()} if w else {} for w in tw]
rows=[]
for i,f in enumerate(U):
    o=np.argsort(-Z[i])[:5]; w=Counter()
    for r,j in enumerate(o[:3]):
        for k,v in tw[j].items(): w[k]+=v*(1,.6,.4)[r]
    q=np.argsort(-TH[i])
    rows.append(dict(title=f['title'],wikipedia=f['wiki'],year=f['wyear'],domestic_gross=int(float(f['gross'])),theme1=names[q[0]],theme2=names[q[1]],margin=round(float(TH[i,q[0]]-TH[i,q[1]]),2),
     entries=' | '.join(title[T[j][1]] for j in o),entry_ids=' '.join(T[j][1] for j in o),thinkers=' | '.join(show(k) for k,_ in w.most_common(4)),**{'s_'+n:round(float(x),2) for n,x in zip(names,TH[i])}))
with open(out/'films_philosophy_clean.csv','w',newline='') as h: w=csv.DictWriter(h,rows[0]); w.writeheader(); w.writerows(rows)
with open(out/'topic_thinkers.csv','w',newline='') as h:
    w=csv.writer(h); w.writerow(['theme','entry_id','entry','most cited in entry'])
    for (th,i,_),x in zip(T,tw): w.writerow([th,i,title[i],' | '.join(show(k) for k,_ in Counter(x).most_common(6))])
print(len(rows),'films'); print(Counter(r['theme1'] for r in rows).most_common()); print(Counter(x for r in rows for x in r['entries'].split(' | ')).most_common(30)); print(Counter(x for r in rows for x in r['thinkers'].split(' | ')).most_common(30))
