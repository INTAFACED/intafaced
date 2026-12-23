import json,os,re,subprocess,sys,time
root=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); app=os.path.join(root,'apps/customer'); sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import plants
def plant(f,e):
    p=os.path.join(app,f); s=o=open(p).read()
    for a,b in e:
        if o.count(a)!=1: raise SystemExit(f'BAD {f}: {o.count(a)} places for {a[:80]!r}')
        o=o.replace(a,b)
    return p,s,o
def run(f):
    t=time.time(); r=subprocess.run(['node_modules/.bin/vitest','run','src/features/trade/place-reviewed.test.ts','src/features/trade/screen/desk/lost-order.render.test.tsx'],cwd=app,capture_output=True,text=True,timeout=1200,env={**os.environ,'CI':'1','NO_COLOR':'1'}); x=r.stdout+r.stderr
    bad=re.findall(r'^\s*(?:FAIL|×)\s+(.+)$',x,re.M); n=re.search(r'Tests\s+(.+)',x)
    return r.returncode,sorted({b.split(' ')[0].split('/')[-1] for b in bad if '.test.' in b})[:5],(bad or [''])[0][:200],n.group(1) if n else 'NO TESTS',round(time.time()-t)
if sys.argv[1]=='check':
    for i,f,e in plants.L: plant(f,e)
    print(len(plants.L),'plants fit'); sys.exit()
k,n=map(int,sys.argv[1].split('/'))
for x,(i,f,e) in enumerate(plants.L):
    if x%n!=k: continue
    p,s,o=plant(f,e); open(p,'w').write(o)
    try: r=run(f)
    finally: open(p,'w').write(s)
    print('RESULT',json.dumps({'v':'NOTICED' if r[0] else 'UNNOTICED','id':i,'r':r}),flush=True)
