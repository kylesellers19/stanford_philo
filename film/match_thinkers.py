"""Supplemental: films -> thinkers, via specific ideas tied to the SEP section that states them.
usage: match_thinkers.py films_all.json vec_dir sep.db out_dir"""
import json,sys,csv,re,sqlite3,pathlib,itertools,unicodedata,numpy as np
from math import comb
from collections import Counter,defaultdict
from fastembed import TextEmbedding
from common import premise,demask
from thinkers import IDEAS
here=pathlib.Path(__file__).parent
F=json.load(open(sys.argv[1])); vd=pathlib.Path(sys.argv[2]); db=sqlite3.connect(f'file:{sys.argv[3]}?mode=ro',uri=True); out=pathlib.Path(sys.argv[4]); out.mkdir(exist_ok=True,parents=True)
V=np.load(vd/'sep.npy'); R=json.load(open(vd/'sep_rows.json')); V/=np.linalg.norm(V,axis=1,keepdims=True)
seen=set();U=[];G=[]
chunks=lambda t,n=180:[' '.join(w[i:i+n]) for w in [t.split()] for i in range(0,len(w),n) if i==0 or len(w)-i>40][:8]
for f in sorted(F,key=lambda f:-float(f['gross'])):      # identical to match_clean.py so the cached film vectors are reused
    if f['wyear']<2000 or f['wiki'] in seen: continue
    seen.add(f['wiki']); p=demask(premise(f['lede']),f['wiki']); pl=demask(f['plot'],f['wiki'])
    g=(chunks(pl) if len(pl.split())>=100 else [])+([p] if len(p.split())>=12 else [])
    if g: U.append(f);G.append(g)
M=TextEmbedding('BAAI/bge-small-en-v1.5'); norm=lambda E:E/np.linalg.norm(E,axis=1,keepdims=True)
c=vd/'films_clean.npy'; flat=[x for g in G for x in g]
if c.exists() and len(np.load(c))==len(flat): E=np.load(c)
else: E=norm(np.array(list(M.embed(flat,batch_size=64)),dtype='float32')); np.save(c,E)
b=np.cumsum([0]+[len(g) for g in G]); title=dict(db.execute('SELECT id,title FROM entries')); ix=defaultdict(list)
for k,r in enumerate(R): ix[r[0]].append(k)
T=[];missing=[]
for th,ids,idea,d in IDEAS:
    i=next((x for x in ids if x in title and ix[x]),None); (T.append((th,i,idea,d)) if i else missing.append((th,ids)))
print('ideas with no SEP entry in the index (dropped):',missing)
D=norm(np.array(list(M.embed([f'{idea}. {d}' for _,_,idea,d in T])),dtype='float32'))
Dq=norm(np.array(list(M.embed([f'{th}: {idea}' for th,_,idea,_ in T])),dtype='float32'))
SEC=[]                                  # for each idea, the 3 sections of its entry that state it best; first = the one cited
for j,(th,i,idea,d) in enumerate(T):
    k=np.array(ix[i]); s=V[k]@(D[j]+Dq[j]); SEC.append(k[np.argsort(-s)[:3]])
def pool(X,top): return np.array([np.sort(X[b[i]:b[i+1]],0)[-top:].mean(0) for i in range(len(G))])
Sd={t:pool(E@D.T,t) for t in(2,8)}
Ss={t:pool(np.stack([(E@V[k].T).max(1) for k in SEC],1),t) for t in(2,8)}
z=lambda S:(S-S.mean(0))/S.std(0)
row=lambda S:(S-S.mean(1,keepdims=True))/S.std(1,keepdims=True)
names=list(dict.fromkeys(t[0] for t in T)); col={n:[j for j,t in enumerate(T) if t[0]==n] for n in names}
def by_thinker(Z): return np.stack([Z[:,col[n]].max(1) for n in names],1)
nm=lambda s:re.sub(r'[^a-z0-9]','',unicodedata.normalize('NFD',re.sub(r'\\?u([0-9a-f]{4})',lambda m:chr(int(m[1],16)),s)).encode('ascii','ignore').decode().lower())
pos=defaultdict(list)
for i,f in enumerate(U): pos[nm(f['title'])].append(i); pos[nm(re.sub(r' \(.*','',f['wiki']))].append(i)
H=[];nf=[]
for l in open(here/'thinker_test.txt'):
    if l.startswith('#') or not l.strip(): continue
    t,y,a=l.rstrip('\n').split('|'); c=[i for i in dict.fromkeys(pos[nm(t)]) if abs(U[i]['wyear']-int(y))<=1]
    a=[x for x in a.split(';') if x in names]
    if c and a: H.append((c[0],t,a))
    else: nf.append(t)
print(len(H),'test films found; not in the data or thinker dropped:',nf)
def acc(TH,hs,k): return float(np.mean([any(names[j] in a for j in np.argsort(-TH[i])[:k]) for i,_,a in hs]))
tune,test=H[::2],H[1::2]; res=[]
for t,a,w in itertools.product((2,8),(0,.3,.5,.7,1),(0,.4)):
    S=a*z(Sd[t])+(1-a)*z(Ss[t]); raw=a*row(Sd[t])+(1-a)*row(Ss[t]); Z=(1-w)*row(S)+w*raw; TH=by_thinker(Z); res.append((acc(TH,tune,1)+acc(TH,tune,3),-len(res),(t,a,w),Z,TH))
best=max(res,key=lambda r:r[:2]); _,_,cfg,Z,TH=best
n=len(names); ch1=np.mean([len(a)/n for _,_,a in test]); ch3=np.mean([1-comb(n-len(a),3)/comb(n,3) for _,_,a in test])
rep=[f'thinkers: {n}; ideas: {len(T)}; test films: {len(H)} ({len(tune)} to choose settings, {len(test)} held out)',
 f'settings (plot chunks pooled, weight on story description vs SEP section text, raw weight): {cfg}',
 f'choosing set: top thinker right {acc(TH,tune,1):.2f}, in top three {acc(TH,tune,3):.2f}',
 f'HELD OUT: top thinker right {acc(TH,test,1):.2f}, in top three {acc(TH,test,3):.2f}; by luck {ch1:.2f} and {ch3:.2f}','held-out score by how much weight the story descriptions get (0 = SEP section text only, 1 = descriptions only), best other settings on the choosing set:']
for a in (0,.3,.5,.7,1):
    r=max((r for r in res if r[2][1]==a),key=lambda r:r[:2]); rep.append(f'  description weight {a}: top {acc(r[4],test,1):.2f}, top three {acc(r[4],test,3):.2f}')
for i,t,a in test:
    o=np.argsort(-TH[i])[:3]
    rep.append(f"  {'hit ' if names[o[0]] in a else 'top3' if any(names[j] in a for j in o) else 'MISS'}: {t}: got {' / '.join(names[j] for j in o)}; accepted {'; '.join(a)}")
open(out/'thinker_test_result.txt','w').write('\n'.join(rep)); print('\n'.join(rep[:10]))
def url(e,anchor): return f'https://plato.stanford.edu/entries/{e}/'+('' if anchor in('preamble','notes') or '.html' in anchor else '#'+anchor.split('~')[0])
meta=[dict(thinker=th,idea=idea,entry_id=i,entry=title[i],section=R[SEC[j][0]][3] or 'Introduction',url=url(i,R[SEC[j][0]][2])) for j,(th,i,idea,d) in enumerate(T)]
with open(out/'thinker_ideas.csv','w',newline='') as h: w=csv.DictWriter(h,meta[0]); w.writeheader(); w.writerows(meta)
test_ix={i for i,_,_ in H}; rows=[]
for i,f in enumerate(U):
    r=dict(title=f['title'],wikipedia=f['wiki'],year=f['wyear'],domestic_gross=int(float(f['gross'])),in_test=int(i in test_ix)); o=np.argsort(-TH[i])[:3]
    for k,t in enumerate(o,1):
        j=max(col[names[t]],key=lambda j:Z[i,j]); r.update({f'thinker{k}':names[t],f'idea{k}':meta[j]['idea'],f'section{k}':meta[j]['section'],f'url{k}':meta[j]['url'],f'score{k}':round(float(TH[i,t]),2)})
    rows.append(r)
with open(out/'films_thinkers.csv','w',newline='') as h: w=csv.DictWriter(h,rows[0]); w.writeheader(); w.writerows(rows)
print(len(rows),'films'); print(Counter(r['thinker1'] for r in rows).most_common()); print('score1 quantiles',np.quantile([r['score1'] for r in rows],[.1,.25,.5,.75,.9]).round(2))
