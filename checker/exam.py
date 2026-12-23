# Plant one mistake, run every test of the service on the cut. Only when nothing notices it: plant it in the code before the cut and run the tests of then.
import json,os,re,subprocess,sys,threading,queue,time
C=os.path.abspath('.'); O=os.path.abspath('../old'); S='services/svc-campaigns'
ns={}; exec(open('checker/plants.py').read(),ns); P=ns['P']
FULL={}
def run(root,d):
    rep=f'{root}/{d}/r.json'
    if os.path.exists(rep): os.remove(rep)
    try: r=subprocess.run(f'pnpm exec vitest run --bail=1 --reporter=json --outputFile={rep}',shell=True,cwd=f'{root}/{d}',capture_output=True,text=True,timeout=420)
    except subprocess.TimeoutExpired: return 'TIMEOUT'
    try: j=json.load(open(rep))
    except Exception: return None if False else 'NO REPORT '+r.stderr[-200:].replace('\n',' ')
    if r.returncode==0:
        n=j['numPassedTests']; m=FULL.setdefault(root,n)
        return None if n==m else f'INCOMPLETE {n} of {m}'
    for x in j['testResults']:
        for k in x['assertionResults']:
            if k['status']=='failed': return x['name'].split('/src/')[-1].replace('.test.ts','')+' > '+k['title'][:80]+' > '+re.sub(r'\s+',' ',(k.get('failureMessages') or [''])[0])[:80]
        if x['status']=='failed': return x['name'].split('/src/')[-1]+' (file) '+re.sub(r'\s+',' ',x.get('message') or '')[:120]
    return 'FAILED, names no test'
def plant(s,x,y):
    n=0
    if isinstance(x,tuple): x,n=x
    elif s.count(x)!=1: return None
    parts=s.split(x)
    if len(parts)<n+2: return None
    return x.join(parts[:n+1])+y+x.join(parts[n+1:])
def bad(e): return e and e.split(' ')[0] in('TIMEOUT','NO','INCOMPLETE','FAILED,')
def one(p,i):
    d=f'{S}-w{i}'; ident,what,f,x,y,old=p
    def go(root,x,y):
        q=f'{root}/{d}/src/{f}'; s=open(q).read(); m=plant(s,x,y)
        if m is None: return 'BAD'
        open(q,'w').write(m)
        try:
            e=run(root,d)
            return run(root,d) if bad(e) else e
        finally: open(q,'w').write(s)
    b=go(C,x,y)
    if b=='BAD': return say('BAD   |',ident,'|',what)
    if b: return say('ok    |',ident,'|',what,'|',b)
    if old is False: return say('OPEN  |',ident,'|',what,'| a rule of this change that no test holds')
    a=go(O,*(old or (x,y)))
    if a=='BAD': return say('BADOLD|',ident,'|',what)
    say('LOST  |' if a else 'never |',ident,'|',what,'|',a or 'no test, before or after')
L=threading.Lock()
def say(*a):
    with L: print(time.strftime('%H:%M:%S'),*a,flush=True)
if __name__=='__main__':
    if sys.argv[1]=='check':
        for ident,what,f,x,y,old in P:
            if plant(open(f'{C}/{S}/src/{f}').read(),x,y) is None: print('BAD',ident,what)
            if old is not False and plant(open(f'{O}/{S}/src/{f}').read(),*(old or (x,y))) is None: print('BADOLD',ident,what)
        print(len(P),'plants'); sys.exit()
    k,n=map(int,sys.argv[1].split('/')); W=3
    for i in range(W):
        for root in(C,O): subprocess.run(['cp','-a',f'{root}/{S}',f'{root}/{S}-w{i}'],check=True)
    say('BASE new',run(C,f'{S}-w0'),FULL.get(C),'| old',run(O,f'{S}-w0'),FULL.get(O))
    assert C in FULL and O in FULL
    q=queue.Queue(); [q.put(p) for p in P[k::n]]
    def work(i):
        while True:
            try: p=q.get_nowait()
            except queue.Empty: return
            one(p,i)
    T=[threading.Thread(target=work,args=(i,)) for i in range(W)]; [t.start() for t in T]; [t.join() for t in T]; say('DONE',len(P[k::n]))
