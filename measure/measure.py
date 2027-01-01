# Plants each fault alone and says what stops it, as somebody who wrote it would meet it: types, lint, the tests of the app.
import json,os,re,subprocess,sys,time
from pathlib import Path
here=Path(__file__).parent
ns={}; exec((here/'faults.py').read_text(),ns)
F=ns['F']; slot,of=int(os.environ['SLOT']),int(os.environ['OF'])
app=Path('apps/customer'); root=app/'src/next'
def sh(cmd,cwd='.',env=None,t=1500):
    p=subprocess.run(cmd,cwd=cwd,capture_output=True,text=True,timeout=t,env={**os.environ,**(env or {})}); return p.returncode,p.stdout+p.stderr
def tests(report):
    sh(['node_modules/.bin/vitest','run','--reporter=json','--outputFile='+report,'src/next'],app)
    d=json.loads(Path(report).read_text()); bad=[]
    for r in d['testResults']:
        for a in r['assertionResults']:
            if a['status']=='failed': bad.append([r['name'].split('src/next/')[-1],a['fullName'],(a.get('failureMessages') or [''])[0][:160]])
        if r['status']=='failed' and not any(a['status']=='failed' for a in r['assertionResults']): bad.append([r['name'].split('src/next/')[-1],'(file)',(r.get('message')or'')[:160]])
    return bad
def types():
    code,out=sh(['node','../../tooling/scripts/tsc.mjs','--noEmit','--pretty','false'],app)
    return [l[:220] for l in out.splitlines() if re.search(r'error TS(?!6133|6192|6196)',l)]
def lint(files):
    code,out=sh(['node_modules/.bin/oxlint','-c','.oxlintrc.json','--format','json',*files])
    try: ds=json.loads(out[out.index('{'):])['diagnostics']
    except Exception: return ['no json '+out[:200]]
    return [f"{d['code']} {d['filename']}" for d in ds if 'no-unused' not in d.get('code','') and d.get('severity')=='error']
if slot==0:
    print('CLEAN',json.dumps(dict(types=types(),tests=tests('/tmp/clean.json'))),flush=True)
for t in F[slot::of]:
    pr,kind,f=t[:3]; path=root/f; was=path.read_text(); now=was; lost=False
    for i in range(3,len(t),2):
        if now.count(t[i])!=1: lost=True
        now=now.replace(t[i],t[i+1])
    if lost: print('FAULT',json.dumps([pr,kind,f,'no longer fits'])); continue
    path.write_text(now); start=time.time()
    law=root/'laws-source.test.ts'; kept=law.read_text()
    sh(['node_modules/.bin/vitest','run','src/next/laws-source.test.ts'],app,dict(TOLD='renew',TOLD_FILES=f))
    a,b,c=types(),lint([str(path)]),tests('/tmp/r.json')
    path.write_text(was); law.write_text(kept)
    print('FAULT',json.dumps([pr,kind,f,dict(types=a[:3],lint=b[:3],tests=c[:12],n=len(c),s=round(time.time()-start))]),flush=True)
