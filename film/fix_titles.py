"""Pin films whose listed title does not lead to the right Wikipedia page, then merge all lists.
usage: fix_titles.py out.json missing.json list1.json [list2.json ...]   (each list needs its .missing file beside it)"""
import json,re,sys
from wiki import batch,split
PIN={('Once Upon a Time... In Hollywood',2019):'Once Upon a Time in Hollywood',('Angels & Demons',2009):'Angels & Demons (film)',
('Borat: Cultural Learnings of America for Make Benefit Glorious Nation of Kazakhstan',2006):'Borat',('Borat',2006):'Borat',
('Cloudy With a Chance of Meatballs 2',2013):'Cloudy with a Chance of Meatballs 2',('Journey to the Center of the Earth',2008):'Journey to the Center of the Earth (2008 theatrical film)',
('Just Like Heaven',2005):'Just Like Heaven (2005 film)',('Stranger Than Fiction',2006):'Stranger than Fiction (2006 film)',('The Wild Thornberrys',2002):'The Wild Thornberrys Movie',
('Deep Sea',2006):'Deep Sea 3D',('Good Boy',2003):'Good Boy!',('The Widowmaker',2002):'K-19: The Widowmaker',('9',2009):'9 (2009 animated film)',
('The Wedding Date',2005):'The Wedding Date',('Teen Titans GO! To the Movies',2018):'Teen Titans Go! To the Movies',('Under the Sea 3D',2009):'Under the Sea 3D',
('Grindhouse',2007):'Grindhouse (film)',('What Now?',2016):'Kevin Hart: What Now?',('The Big Wedding',2013):'The Big Wedding',('NASCAR: The IMAX Experience',2004):'NASCAR 3D: The IMAX Experience',
('Men in Black³',2012):'Men in Black 3',('GOAT',2026):'Goat (2026 film)',('Magnificent Desolation: Walking on the Moon',2005):'Magnificent Desolation: Walking on the Moon 3D',
('The Amazing Digital Circus: The Last Act',2026):'The Amazing Digital Circus: The Last Act',('Hero',2004):'Hero (2002 film)'}
if __name__=='__main__':
    A=[];M=[]
    for p in sys.argv[3:]:
        A+=json.load(open(p))
        try: M+=json.load(open(p+'.missing'))
        except FileNotFoundError: pass
    key=lambda f:(f['title'],int(f['year'])); rows=[f for f in A+M if key(f) in PIN]
    W=batch(sorted({PIN[key(f)] for f in rows}),prop='revisions',rvprop='content',rvslots='main'); done=set()
    for f in rows:
        p=W.get(PIN[key(f)])
        if not p: print('no page',PIN[key(f)]); continue
        l,pl=split(p['revisions'][0]['slots']['main']['content']); y=re.search(r'\b(19[2-9]\d|20[0-2]\d)\b',l)
        if not y or abs(int(y.group(1))-int(f['year']))>4: print('year check failed',key(f),p['title'],l[:80]); continue
        if f in A: A.remove(f)
        A.append(dict(f,wiki=p['title'],wyear=int(y.group(1)),lede=l,plot=pl)); done.add(key(f)); print(key(f),'->',p['title'],y.group(1),len(pl.split()))
    json.dump(A,open(sys.argv[1],'w')); json.dump([m for m in M if key(m) not in done],open(sys.argv[2],'w')); print(len(A),'films;',len(done),'pinned')
