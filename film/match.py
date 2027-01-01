"""Match films to SEP entries, thinkers and themes. usage: match.py films.json vec_dir sep.db out_dir"""
import json,sys,csv,re,sqlite3,pathlib,unicodedata,numpy as np
from collections import Counter,defaultdict
from fastembed import TextEmbedding
from common import premise,demask,sents
from themes import THEMES,KEY
F=json.load(open(sys.argv[1])); vd=pathlib.Path(sys.argv[2]); db=sqlite3.connect(f'file:{sys.argv[3]}?mode=ro',uri=True); out=pathlib.Path(sys.argv[4]); out.mkdir(exist_ok=True,parents=True)
V=np.load(vd/'sep.npy'); R=json.load(open(vd/'sep_rows.json')); V/=np.linalg.norm(V,axis=1,keepdims=True)
seen={};films=[]
for f in sorted(F,key=lambda f:-float(f['gross'])):      # one row per film: re-releases fold into the first release
    if f['wyear']<2000: continue
    if f['wiki'] in seen: continue
    seen[f['wiki']]=1; f['p']=demask(premise(f['lede']),f['wiki']); f['pl']=demask(f['plot'],f['wiki']); films.append(f)
print(len(films),'unique films released 2000+;',sum(len(f['p'].split())>=12 for f in films),'with a premise in the lead;',sum(len(f['pl'].split())>=100 for f in films),'with a plot')
M=TextEmbedding('BAAI/bge-small-en-v1.5')
def words(t,n): return ' '.join(t.split()[:n])
def chunks(t,n=180): w=t.split(); return [' '.join(w[i:i+n]) for i in range(0,len(w),n) if i==0 or len(w)-i>40][:8]
def embed(groups):
    flat=[c for g in groups for c in g]; E=np.array(list(M.embed(flat,batch_size=64)),dtype='float32'); E/=np.linalg.norm(E,axis=1,keepdims=True); o=[];k=0
    for g in groups: o.append(E[k:k+len(g)]);k+=len(g)
    return o
ents=sorted({r[0] for r in R}); eix={e:i for i,e in enumerate(ents)}; re_=np.array([eix[r[0]] for r in R]); order=np.argsort(re_,kind='stable'); starts=np.searchsorted(re_[order],np.arange(len(ents)))
def escore(groups):
    """film x entry: mean over text chunks of the entry's best section similarity"""
    S=np.zeros((len(groups),len(ents)),'float32'); B=np.zeros((len(groups),len(ents)),'int32'); Vo=V[order]
    for a in range(0,len(groups)):
        s=(groups[a]@Vo.T).mean(0); S[a]=np.maximum.reduceat(s,starts)
    return S
def z(S):  # remove entries that sit close to everything, then put films on one scale
    Z=(S-S.mean(0))/(S.std(0)+1e-6); return (Z-Z.mean(1,keepdims=True))/(Z.std(1,keepdims=True)+1e-6)*.5+ (S-S.mean(1,keepdims=True))/(S.std(1,keepdims=True)+1e-6)*.5
both=[f for f in films if len(f['p'].split())>=12 and len(f['pl'].split())>=250]
kinds={'one line (first 25 words)':[[words(f['p'],25)] for f in both],'opening summary':[[f['p']] for f in both],
 'plot, first 100 words':[[words(f['pl'],100)] for f in both],'plot, first 200 words':[chunks(words(f['pl'],200)) for f in both],'plot, first 400 words':[chunks(words(f['pl'],400)) for f in both],'full plot':[chunks(f['pl']) for f in both]}
# length test on films with both texts
idx={f['wiki']:i for i,f in enumerate(both)}; rep=[]; tops={}
rng=np.random.default_rng(0); keyed=[w for w in KEY if w in idx]; samp=sorted(set(rng.choice(len(both),min(500,len(both)),replace=False).tolist())|{idx[w] for w in keyed})
def sub(g): return [g[i] for i in samp]
for k,g in kinds.items():
    Z=z(escore(embed(sub(g)))); tops[k]=np.argsort(-Z,1)[:,:10]
pos={i:n for n,i in enumerate(samp)}
lines=[]
for k,T in tops.items():
    hit=[w for w in keyed if any(ents[e].startswith(tuple(KEY[w])) for e in T[pos[idx[w]]])]
    ov=np.mean([len(set(a[:5])&set(b[:5]))/5 for a,b in zip(T,tops['full plot'])])
    n=np.median([len(' '.join(x).split()) for x in sub(kinds[k])])
    lines.append(f'{k}|{n:.0f}|{len(hit)}/{len(keyed)}|{ov:.2f}|missed: {[w for w in keyed if w not in hit]}')
open(out/'length_test.txt','w').write(f'n={len(samp)} films\nkind|median words|known-topic films hit in top 10|share of top 5 shared with full plot\n'+'\n'.join(lines)); print('\n'.join(lines),flush=True)
# main run: plot + premise where present
G=[];U=[]
for f in films:
    g=(chunks(f['pl']) if len(f['pl'].split())>=100 else [])+([f['p']] if len(f['p'].split())>=12 else [])
    if g: G.append(g);U.append(f)
E=embed(G); S=escore(E); Z=z(S); T=np.argsort(-Z,1)
title=dict(db.execute('SELECT id,title FROM entries'))
# thinkers: people with their own SEP entry, counted in the film's best-matching sections
# keep case: lowercasing made surnames such as Prior, Broad and Green match ordinary words
nm=lambda s:unicodedata.normalize('NFD',s).encode('ascii','ignore').decode()
cat=dict(db.execute('SELECT id,title FROM catalog')); people={}
for i,t in cat.items():
    m=re.match(r"^([A-Z][\w'’\- ]+), ([A-Z][\w.'’\- ]+)$",t)
    if m and i in title and not re.search(r'\b(and|of|in|the|for)\b',t): people[i]=nm(m.group(1)).strip()
mono={'plato':'plato','aristotle':'aristotle','socrates':'socrates','augustine':'augustine','aquinas':'aquinas','epicurus':'epicurus','confucius':'confucius','laozi':'laozi','descartes':'descartes','kant':'kant'}
for i,s in mono.items():
    if i in title: people[i]=s.capitalize()
cnt=Counter(people.values()); people={i:s for i,s in people.items() if cnt[s]==1 and len(s)>3}
print(len(people),'thinkers; e.g.',list(people.items())[:12])
pat=re.compile(r"\b("+"|".join(sorted(map(re.escape,people.values()),key=len,reverse=True))+r")\b"); inv={s:i for i,s in people.items()}
full={(e,o):t for e,o,t in db.execute("SELECT entry_id,ord,text FROM sections WHERE kind='body'")}
secp=[Counter(x for x in set(pat.findall(nm(full.get((r[0],r[4]),'')))) if inv[x]!=r[0] or 1) for r in R]
df=Counter(x for c in secp for x in c); N=len(R); Vm=(lambda A:A.mean(0))(np.concatenate([(e@V.T).mean(0)[None] for e in E]))
rows=[];TH=np.zeros((len(U),len(THEMES))); miss={}
for j,(t,a) in enumerate(THEMES.items()):
    ok=[x for x in a if x in eix]; miss[t]=[x for x in a if x not in eix]
    # each anchor standardised over films; theme = mean of its two best anchors
    A=Z[:,[eix[x] for x in ok]]; A=(A-A.mean(0))/A.std(0); TH[:,j]=np.sort(A,1)[:,-2:].mean(1)
TH=(TH-TH.mean(0))/TH.std(0); print('missing anchors',{k:v for k,v in miss.items() if v})
names=list(THEMES)
for i,f in enumerate(U):
    s=(E[i]@V.T).mean(0)-Vm; tp=np.argsort(-s)[:25]; w=Counter()
    for r,k in enumerate(tp):
        for x in secp[k]: w[x]+=np.log(N/df[x])/(1+r*.15)
    th=[title[inv[x]] for x,_ in w.most_common(3)]; o=np.argsort(-TH[i])
    rows.append(dict(title=f['title'],wikipedia=f['wiki'],year=f['wyear'],domestic_gross=int(float(f['gross'])),words=sum(len(c.split()) for c in G[i]),
      theme1=names[o[0]],theme2=names[o[1]],margin=round(float(TH[i,o[0]]-TH[i,o[1]]),2),entries=' | '.join(title[ents[e]] for e in T[i,:5]),entry_ids=' '.join(ents[e] for e in T[i,:5]),thinkers=' | '.join(th),**{'s_'+n:round(float(x),2) for n,x in zip(names,TH[i])}))
with open(out/'films_philosophy.csv','w',newline='') as h: w=csv.DictWriter(h,rows[0]); w.writeheader(); w.writerows(rows)
print(len(rows),'films scored'); print(Counter(r['theme1'] for r in rows).most_common())
print('most common entries',Counter(x for r in rows for x in r['entries'].split(' | ')).most_common(25)); print('thinkers',Counter(x for r in rows for x in r['thinkers'].split(' | ')).most_common(25))
