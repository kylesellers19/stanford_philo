"""Resolve films to Wikipedia pages and fetch lead + plot text. One request at a time, honours Retry-After.
usage: wiki.py films.csv out.json"""
import csv,gzip,json,os,re,sys,time,urllib.error,urllib.parse,urllib.request
API='https://en.wikipedia.org/w/api.php'
UA='film-lede-research/0.1 (one-off batch script; serial requests)'
PAUSE=float(os.environ.get('PAUSE','0.5')); N=0
def get(**p):
    global N
    p.update(format='json',formatversion=2,maxlag=5,action='query')
    for i in range(12):
        time.sleep(PAUSE); N+=1
        try:
            r=urllib.request.Request(API,data=urllib.parse.urlencode(p).encode(),headers={'User-Agent':UA,'Accept-Encoding':'gzip'})
            with urllib.request.urlopen(r,timeout=90) as h:
                b=h.read(); b=gzip.decompress(b) if h.headers.get('Content-Encoding')=='gzip' else b
            j=json.loads(b)
            if 'error' not in j: return j
            time.sleep(5)
        except urllib.error.HTTPError as e:
            w=int(e.headers.get('Retry-After') or 10)+1; print('HTTP',e.code,'wait',w,flush=True); time.sleep(w)
        except Exception as e: print(type(e).__name__,flush=True); time.sleep(5)
    raise SystemExit('gave up')
def clean(t):
    t=re.sub(r'u(00[0-9a-f]{2}|20[0-9a-f]{2})',lambda m:chr(int(m.group(1),16)),t)   # undo lost backslashes: Misu00e9rables
    t=re.sub(r'\s*\(?\b(19|20)\d\d\)?\s*3D Release$|(?<=\D)(19|20)\d\d\s*(3D|Re-?)\s*-?release$','',t,flags=re.I)
    t=re.sub(r'\(?\b(19|20)\d\d\)?\s*Re-?release.*$|(The Final Cut )?\(?\d{4} re-release\)?.*$|\d+th Anniversary.*$|\s+Re-?release.*$','',t,flags=re.I)
    return t.replace('u2013','–').strip()
def batch(titles,**kw):
    out={}
    for a in range(0,len(titles),50):
        q=get(titles='|'.join(titles[a:a+50]),redirects=1,**kw).get('query',{}); m={}
        for k in('normalized','redirects'):
            for x in q.get(k,[]): m[x['from']]=x['to']
        P={p['title']:p for p in q.get('pages',[]) if not p.get('missing')}
        for t in titles[a:a+50]:
            u=t
            for _ in range(3): u=m.get(u,u)
            if u in P: out[t]=P[u]
        if a//50%20==0: print(' ',a,'/',len(titles),flush=True)
    return out
KIND=re.compile(r'film|movie|documentary|concert|musical',re.I)
def year(p):
    d=p.get('description') or ''
    m=re.search(r'\((\d{4}) [^)]*(film|documentary)\)$',p['title'])   # descriptions drop the year when the title has it
    if m: return int(m.group(1))
    m=re.search(r'\b(19[2-9]\d|20[0-2]\d)\b',d)
    return int(m.group(1)) if m and KIND.search(d) else None
def strip(w):
    import mwparserfromhell as M
    w=re.sub(r'<ref[^>/]*/>|<ref.*?</ref>|<!--.*?-->','',w,flags=re.S)
    w=re.sub(r'\[\[(File|Image):[^\[\]]*(\[\[[^\]]*\]\][^\[\]]*)*\]\]','',w)
    return re.sub(r'[ \t]+',' ',re.sub(r'\n{2,}','\n',M.parse(w).strip_code())).strip()
def split(w):
    w=re.sub(r'<!--.*?-->','',w,flags=re.S)   # comments on the Plot heading line hid the section
    lead=re.split(r'^==[^=]',w,maxsplit=1,flags=re.M)[0]
    m=re.search(r'^==\s*(Plot|Plot summary|Synopsis|Story|Summary|Premise|Overview|Content|Contents|Segments)\s*==\s*$(.*?)(?=^==[^=]|\Z)',w,re.S|re.M|re.I)
    return strip(lead),strip(m.group(2)) if m else ''
def main():
    F=list(csv.DictReader(open(sys.argv[1]))); res={}
    for r in F: r['q']=clean(r['title']); r['year']=int(r['year'])
    def c(r,rnd):
        t,y=r['q'],r['year']
        s=re.sub(r"^(Dr\. Seuss'|Tyler Perry's|Disney's) (.)",lambda m:m.group(2).upper(),t)   # possessive credits
        return [f'{t} ({y} film)',f'{t} (film)',t] if rnd==0 else [f'{t} ({y-1} film)',f'{t} ({y+1} film)',f'{t} ({y-2} film)',f'{t} ({y} American film)',re.sub(r' and ',' & ',t),t.replace(' - ',': '),t.replace(' - ',' – '),re.sub(r':.*','',t)]+([f'{s} ({y} film)',f'{s} (film)',s] if s!=t else [])
    maybe={}   # film pages with no year in title or description: checked against the lead below
    for rnd in(0,1):
        todo=[i for i in range(len(F)) if i not in res]; C={i:[x for x in c(F[i],rnd) if not re.search(r'[|#<>\[\]{}]',x)] for i in todo}
        G=batch(sorted({x for v in C.values() for x in v}),prop='description')
        for i in todo:
            b=None
            for n,x in enumerate(C[i]):
                if x in G and year(G[x]) is None and KIND.search(G[x].get('description') or ''): maybe.setdefault(i,G[x]['title'])
                if x in G and year(G[x]) and -4<=year(G[x])-F[i]['year']<=1:
                    k=(abs(year(G[x])-F[i]['year']),n); b=min(b,(k,G[x]['title'],year(G[x]))) if b else (k,G[x]['title'],year(G[x]))
            if b: res[i]=b[1:]
        print('round',rnd,len(res),'/',len(F),'requests',N,flush=True)
    for i,x in maybe.items(): res.setdefault(i,(x,None))
    T=sorted({v[0] for v in res.values()}); W=batch(T,prop='revisions',rvprop='content',rvslots='main'); S={}
    for t in T:
        try: S[t]=split(W[t]['revisions'][0]['slots']['main']['content'])
        except KeyError: pass
    for i,v in list(res.items()):
        if v[1] is None:
            m=re.search(r'\b(19[2-9]\d|20[0-2]\d)\b',S.get(v[0],('',''))[0]); y=int(m.group(1)) if m else 0
            if -4<=y-F[i]['year']<=1: res[i]=(v[0],y)
            else: del res[i]
    json.dump([dict(F[i],wiki=v[0],wyear=v[1],lede=S[v[0]][0],plot=S[v[0]][1]) for i,v in sorted(res.items()) if v[0] in S],open(sys.argv[2],'w'))
    json.dump([F[i] for i in range(len(F)) if i not in res],open(sys.argv[2]+'.missing','w')); print('done',len(S),'pages',sum(bool(v[1]) for v in S.values()),'plots; requests',N)
if __name__=='__main__': main()
