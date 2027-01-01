"""Shared text cleaning. Strips credits and names so matching is on premise, not on who is in it."""
import re
ABB=re.compile(r'\b(Dr|Mr|Mrs|Ms|Jr|Sr|St|Lt|Col|Gen|Capt|Sgt|Prof|vs|U\.S|[A-Z])\.$')
def sents(t):
    out=[];cur=''
    for p in re.split(r'(?<=[.!?])["”\']?\s+(?=[A-Z"“\'])',t):
        cur=(cur+' '+p).strip()
        if not ABB.search(cur): out.append(cur);cur=''
    return out+([cur] if cur else [])
PREM=re.compile(r'\b(follow|tell|depict|center|centre|revolve|concern|focus|portray|chronicle|explore|stars? .{0,60} as|plot|story|set in|in the film,|protagonist|must|discover|struggle|attempt|tries|trying|document|examine|about)\w*',re.I)
PROD=re.compile(r'\b(box office|gross(ed|ing)|million|critics|critical|reviews?|release[ds]?|premiered|distributed|Rotten|Metacritic|Academy Award|Golden Globe|nominat\w+|award\w*|soundtrack|sequel|prequel|remake|installment|franchise|filming|photography|produced|screenplay|written by|directed by|directorial|budget|theatrical\w*|home media|DVD|Blu-ray|starring|cast|MPAA|score|composed|festival|rated|producers?|studio\w*|shot in|version|series)\b',re.I)
def premise(lede):
    """Sentences of the lead that describe the story."""
    S=sents(lede.replace('\n',' ')); keep=[]
    for i,s in enumerate(S):
        if i==0:   # "X is a 2009 American drama film directed by Y about/that follows ..." keep only the tail
            m=re.search(r'\b(about|in which|that follows|which follows|depicting|chronicling|following|based on the life of|based on the true story of)\b.*',s)
            if m and len(m.group(0).split())>4: keep.append(m.group(0))
            continue
        if PREM.search(s) and len(PROD.findall(s))<1: keep.append(s)
        elif PREM.search(s):
            m=re.search(r'\b(the (film|story|plot)|it) (follows|tells|depicts|cent(er|re)s|revolves|concerns|focuses|portrays|chronicles|explores)\b.*',s,re.I)
            if m: keep.append(m.group(0))
    return ' '.join(keep)
KEEP=set('God Christ Jesus Christian Christianity Bible Islam Muslim Buddhist Jewish Jews Judaism Nazi Nazis Holocaust America American Americans African Black White Africa Iraq Vietnam Earth Mars AI I English French German Russian Soviet Hell Heaven Satan Devil Catholic Church Hindu Communist Congress President War World Civil Supreme Court Christmas'.split())
def demask(t,title=''):
    """Replace proper names with neutral words; drop parenthesised actor names."""
    t=re.sub(r'\([^()]*\)','',t)
    if title: t=t.replace(re.sub(r' \(.*','',title),'the film')
    lower=set(re.findall(r'\b[a-z]{3,}\b',t)); out=[]
    for s in sents(t):
        w=s.split(); r=[]
        for i,x in enumerate(w):
            k=re.sub(r"[^\w'-]|'s$",'',x); cap=k[:1].isupper()
            if cap and k not in KEEP and not (i==0 and (k.lower() in lower or k.lower() in COMMON)):
                if r and r[-1]=='someone': continue
                r.append('someone')
            else: r.append(x)
        out.append(' '.join(r))
    return re.sub(r'(someone[ ,]*){2,}','someone ',' '.join(out))
COMMON=set('the a an in on at when after while as he she they it his her their during before however with by for from one two three years later set following upon meanwhile although despite once if this that these there each now soon eventually back both all some many several using having seeing realizing unable but and or so to'.split())
