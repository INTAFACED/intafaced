# Mistakes in the lines of the promotions service that stay. Step A: do the tests that left (or changed) notice it in the old code?
# Step B, only then: do the tests that stay notice it in the cut? A mistake seen by A and not by B is LOST.
import json,os,re,shutil,subprocess,sys,threading,queue
C=os.path.abspath('.'); O=os.path.abspath('../today'); S='services/svc-campaigns'
GONE=['competitions.pg','distributions.pg','draws.pg','drops.pg','pools.pg','trial-passes.pg','wire-replay']
R=[(' === ',' !== '),(' !== ',' === '),(' && ',' || '),(' || ',' && '),(' >= ',' > '),(' <= ',' < '),(' > ',' >= '),(' < ',' <= '),(' > ',' < '),(' < ',' > '),(' ?? ',' && '),
('true','false'),('false','true'),("'active'","'paused'"),("'scheduled'","'draft'"),("'paused'","'ended'"),("'ended'","'active'"),("'qualified'","'held'"),("'owed'","'qualified'"),("'paid'","'locked'"),("'posting'","'owed'"),("'failed'","'owed'"),("'approve'","'submit'"),("'activate'","'archive'"),("'resume'","'archive'"),('if (!','if ('),(' FOR UPDATE',''),(' FOR SHARE',''),(' ON CONFLICT DO NOTHING',''),(' + ',' - '),(' - ',' + '),(' * ',' + '),(' AND ',' OR '),(' = ${',' <> ${'),("'campaigns:ops'","'campaigns:read'"),("'campaigns:write'","'campaigns:read'"),('.toLowerCase()',''),('throw new','void new')]
NUM=re.compile(r'(?<![\w.$\[])(\d[\d_]*)n?(?![\w.\]])')
def files():
    d=f'{C}/{S}/src'; out=[]
    for r,_,fs in os.walk(d):
        for f in sorted(fs):
            if f.endswith('.ts') and not f.endswith('.test.ts') and f not in('test-chain.ts',): out.append(os.path.relpath(os.path.join(r,f),d))
    return sorted(out)
def oldname(f): return 'competition-fills.ts' if f=='venue-fills.ts' else f
def covered():
    p=f'{O}/{S}/coverage/coverage-final.json'
    if not os.path.exists(p): return None
    out={}
    for path,c in json.load(open(p)).items():
        L=set()
        for k,m in c['statementMap'].items():
            if c['s'][k]: L.update(range(m['start']['line'],m['end']['line']+1) if m['end']['line']-m['start']['line']<40 else [m['start']['line']])
        for k,b in c['branchMap'].items():
            for i,l in enumerate(b['locations']):
                if c['b'][k][i] and l['start'].get('line') : L.add(l['start']['line'])
        out[path.split('/src/',1)[1]]=L
    return out
def muts():
    cov=covered(); out=[]; seen=0
    for f in files():
        a=open(f'{C}/{S}/src/{f}').read().split('\n')
        op=f'{O}/{S}/src/{oldname(f)}'
        if f=='campaigns.ts': extra=open(f'{O}/{S}/src/drops.ts').read().split('\n')
        else: extra=[]
        if not os.path.exists(op): continue
        b=open(op).read().split('\n')
        import difflib
        pair={}
        for t,i1,i2,j1,j2 in difflib.SequenceMatcher(None,b,a,autojunk=False).get_opcodes():
            if t=='equal':
                for k in range(i2-i1): pair[j1+k]=(oldname(f),i1+k)
        for n,l in enumerate(a):
            if n not in pair and l in extra and len(l.strip())>25: pair[n]=('drops.ts',extra.index(l))
        for n,l in enumerate(a):
            t=l.strip()
            if n not in pair or not t or t.startswith(('//','*','import','export type','export interface','type ','interface ','}')): continue
            if re.match(r'^(readonly )?\w+\??: [^,(]*;$',t): continue
            of,on=pair[n]; seen+=1
            if cov is not None and (on+1) not in cov.get(of,()): continue
            got=set()
            for x,y in R:
                i=l.find(x)
                if i<0 or (x in(' < ',' > ',' >= ') and '=>' in l and x!=' >= '): continue
                new=l[:i]+y+l[i+len(x):]
                if new not in got: got.add(new); out.append((f,n,of,on,l,new))
            for m in list(NUM.finditer(l))[:2]:
                if l[:m.start()].count("'")%2: continue
                v=int(m[1].replace('_','')); new=l[:m.start(1)]+str(v+1)+l[m.end(1):]
                if new not in got: got.add(new); out.append((f,n,of,on,l,new))
    return out,seen
def run(root,d,tests=None):
    rep=f'{root}/{d}/r.json'
    if os.path.exists(rep): os.remove(rep)
    sel=' '.join(f'src/{t}.test.ts' for t in tests) if tests else ''
    try: rc=subprocess.run(f'pnpm exec vitest run {sel} --bail=1 --reporter=json --outputFile={rep}',shell=True,cwd=f'{root}/{d}',capture_output=True,text=True,timeout=420).returncode
    except subprocess.TimeoutExpired: return 'timeout'
    if rc==0: return None
    try: j=json.load(open(rep))
    except Exception: return 'no report'
    for x in j['testResults']:
        for k in x['assertionResults']:
            if k['status']=='failed': return x['name'].split('/src/')[-1].replace('.test.ts','')+' > '+k['title'][:70]+' > '+re.sub(r'\s+',' ',(k.get('failureMessages') or [''])[0])[:90]
        if x['status']=='failed': return x['name'].split('/src/')[-1]+' (file) '+re.sub(r'\s+',' ',x.get('message') or '')[:90]
    return 'failed, the report names no test'
def named():
    ns={}; exec(open('checker/named.py').read(),ns); return ns['P']
def copy(i):
    for root in (C,O):
        d=f'{root}/{S}-w{i}'
        if not os.path.exists(d): subprocess.run(['cp','-a',f'{root}/{S}',d],check=True)
    return f'{S}-w{i}'
def write(p,s): open(p,'w').write(s)
def auto(work,i):
    d=copy(i)
    while True:
        try: f,n,of,on,l,new=work.get_nowait()
        except queue.Empty: return
        p=f'{O}/{d}/src/{of}'; s=open(p).read(); q=s.split('\n'); assert q[on]==l,(of,on); q[on]=new; write(p,'\n'.join(q)); a=run(O,d,GONE); write(p,s)
        if a is None: say('unseen before |',f,n+1,'|',new.strip()[:120]); continue
        p=f'{C}/{d}/src/{f}'; s=open(p).read(); q=s.split('\n'); assert q[n]==l; q[n]=new; write(p,'\n'.join(q)); b=run(C,d); write(p,s)
        say('ok   |' if b else 'LOST |',f,n+1,'|',new.strip()[:130],'| before:',a[:190],'| now:',(b or 'nothing')[:120])
def names(work,i):
    d=copy(i)
    while True:
        try: f,x,y=work.get_nowait()
        except queue.Empty: return
        p=f'{C}/{d}/src/{f}'; s=open(p).read()
        if s.count(x)!=1: say('BAD  |',f,s.count(x),'|',x[:100]); continue
        write(p,s.replace(x,y)); b=run(C,d); write(p,s)
        if b: say('ok   |',f,'|',y[:120].replace('\n',' '),'|',b[:150]); continue
        p=f'{O}/{d}/src/{oldname(f)}'
        if f=='campaigns.ts' and x in open(f'{O}/{d}/src/drops.ts').read(): p=f'{O}/{d}/src/drops.ts'
        s=open(p).read()
        if s.count(x)!=1: say('MISS |',f,'|',y[:120].replace('\n',' '),'| not in the old file under this form'); continue
        write(p,s.replace(x,y)); a=run(O,d); write(p,s)
        say('LOST |' if a else 'never|',f,'|',y[:140].replace('\n',' '),'|',(a or 'no test, before or after')[:170])
L=threading.Lock()
def say(*a):
    with L: print(*a,flush=True)
if __name__=='__main__':
    kind,part=sys.argv[1].split(' '); k,n=map(int,part.split('/')); W=int(os.environ.get('W','3'))
    d=copy(0); say('BASE cut',run(C,d),'| base old, tests that left',run(O,d,GONE))
    if kind=='auto': M,seen=muts(); say('lines that stay',seen,'| mistakes in lines the tests that left run',len(M),'| here',len(M[k::n]))
    else: M=named(); say('chosen',len(M),'| here',len(M[k::n]))
    done=set(l.rstrip('\n') for l in open('checker/done.txt'))
    if kind=='auto': M=[m for m in M if f'{m[0]}|{m[1]+1}|{m[5].strip()[:100].strip()}' not in done]
    else: M=[M[int(i)] for i in open('checker/again.txt').read().split()]
    say('again',len(M),'| here',len(M[k::n]))
    q=queue.Queue(); [q.put(m) for m in M[k::n]]
    T=[threading.Thread(target=auto if kind=='auto' else names,args=(q,i)) for i in range(W)]
    [t.start() for t in T]; [t.join() for t in T]; say('DONE')
