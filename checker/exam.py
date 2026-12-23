# Which mistakes did the tests that left notice in the old code (eight planted at once, split when noticed)? Each of those, alone, against every test that stays.
import functools,json,os,re,subprocess,sys,threading,queue,time
C=os.path.abspath('.'); O=os.path.abspath('../old'); S='services/svc-campaigns'; W=3
GONE=['competitions.pg','distributions.pg','draws.pg','drops.pg','pools.pg','trial-passes.pg','wire-replay']
ns={}; exec(open('checker/plants.py').read(),ns); P=ns['P']; FULL={}
def run(root,d,tests,limit):
    rep=f'{root}/{d}/r.json'; sel=' '.join(f'src/{t}.test.ts' for t in tests)
    if os.path.exists(rep): os.remove(rep)
    try: r=subprocess.run(f'pnpm exec vitest run {sel} --bail=1 --reporter=json --outputFile={rep}',shell=True,cwd=f'{root}/{d}',capture_output=True,text=True,timeout=limit)
    except subprocess.TimeoutExpired: return 'TIMEOUT'
    try: j=json.load(open(rep))
    except Exception: return 'NO REPORT '+r.stderr[-160:].replace('\n',' ')
    if r.returncode==0:
        n=j['numPassedTests']; return None if n==FULL.setdefault((root,sel),n) else f'INCOMPLETE {n}'
    for x in j['testResults']:
        for k in x['assertionResults']:
            if k['status']=='failed': return x['name'].split('/src/')[-1].replace('.test.ts','')+' > '+k['title'][:80]+' > '+re.sub(r'\s+',' ',(k.get('failureMessages') or [''])[0])[:80]
        if x['status']=='failed': return x['name'].split('/src/')[-1]+' (file) '+re.sub(r'\s+',' ',x.get('message') or '')[:100]
    return 'FAILED, names no test'
@functools.cache
def text(root,f):
    p=f'{root}/{S}/src/{f}'
    return open(p).read() if os.path.exists(p) else ''
@functools.cache
def place(root,p):
    s=text(root,p[2])
    if s.count(p[3])!=1: return None
    a=s.count('\n',0,s.index(p[3]))+p[5][0]; return a,a+p[5][1],p[5][2]
def planted(root,i,ps,tests,limit):
    d=f'{S}-w{i}'; by={}
    for p in ps: by.setdefault(p[2],[]).append(place(root,p))
    try:
        for f,L in by.items():
            q=text(root,f).split('\n')
            for a,b,new in sorted(L,reverse=True): q[a:b]=[new]
            open(f'{root}/{d}/src/{f}','w').write('\n'.join(q))
        return run(root,d,tests,limit)
    finally:
        for f in by: open(f'{root}/{d}/src/{f}','w').write(text(root,f))
def groups(ps):
    # never two on the same lines in one group
    out=[]
    for p in ps:
        f,(a,b,_)=p[2],place(O,p)
        for g in out:
            if len(g)<8 and all(o[2]!=f or place(O,o)[1]<=a or place(O,o)[0]>=b for o in g): g.append(p); break
        else: out.append([p])
    return out
L=threading.Lock(); N={'unseen':0,'runs':0}
def say(*a):
    with L: print(time.strftime('%H:%M:%S'),*a,flush=True)
def work(q,i):
    while True:
        try: ps=q.get_nowait()
        except queue.Empty:
            if busy[0]==0: return
            time.sleep(1); continue
        with L: busy[0]+=1
        try:
            a=planted(O,i,ps,GONE,200); N['runs']+=1
            if a is None:
                with L: N['unseen']+=len(ps)
                continue
            if len(ps)>1:
                m=len(ps)//2; q.put(ps[:m]); q.put(ps[m:]); continue
            p=ps[0]; b=planted(C,i,ps,[],300) if place(C,p) else 'not in the new code'; N['runs']+=1
            if b is None:
                a2=planted(O,i,ps,GONE,200); b2=planted(C,i,ps,[],300)
                if b2 is None: say('LOST  |' if a2 else 'FLAKY |',p[0],'|',p[1],'|',a2 or a); continue
                b=b2
            say('ok    |',p[0],'|',p[1],'|',b)
        finally:
            with L: busy[0]-=1
if __name__=='__main__':
    k,n=map(int,sys.argv[1].split('/')); busy=[0]
    for i in range(W):
        for root in(C,O): subprocess.run(['cp','-a',f'{root}/{S}',f'{root}/{S}-w{i}'],check=True)
    say('BASE new',run(C,f'{S}-w0',[],300),'| old, tests that left',run(O,f'{S}-w0',GONE,300),FULL)
    fit=[p for p in P if place(O,p)]; gs=groups(fit); mine=gs[k::n]
    q=queue.Queue(); [q.put(g) for g in mine]
    T=[threading.Thread(target=work,args=(q,i)) for i in range(W)]; [t.start() for t in T]; [t.join() for t in T]
    say('DONE planted',sum(map(len,mine)),'| never noticed by the tests that left',N['unseen'],'| runs',N['runs'],'| do not fit the old code',len(P)-len(fit))
