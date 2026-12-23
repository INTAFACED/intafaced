import sys,subprocess,json,os,time,importlib.util
s=importlib.util.spec_from_file_location('p','checker/plants_t.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
PK='services/svc-token'
def t(args):
    rep=os.path.abspath('checker-report.json')
    if os.path.exists(rep): os.remove(rep)
    r=subprocess.run(f'pnpm exec vitest {args} --reporter=json --outputFile={rep}',shell=True,cwd=PK,capture_output=True,text=True,timeout=1200)
    try: j=json.load(open(rep))
    except Exception: return {'NO REPORT '+(r.stdout+r.stderr)[-500:]},0
    sh=lambda n:n.split('/src/')[-1]
    bad={sh(x['name'])+' > '+k['title'] for x in j['testResults'] for k in x['assertionResults'] if k['status']=='failed'}
    bad|={sh(x['name'])+' (file)' for x in j['testResults'] if x['status']=='failed' and not any(k['status']=='failed' for k in x['assertionResults'])}
    return bad,j['numTotalTests']
base,n=t('run'); print('BASE',n,'tests, failing',sorted(base),flush=True)
for i,f,a,b,w in m.P:
    if i not in sys.argv[1].split(','): continue
    x=open(f).read()
    if x.count(a)!=1: print(f'PLANT {i} | DOES NOT FIT | {w}',flush=True); continue
    k=time.time(); open(f,'w').write(x.replace(a,b)); g,n=t('run'); open(f,'w').write(x)
    new=g-base; print(f"PLANT {i} | {'caught' if new else 'NOT CAUGHT'} | {w} | {round(time.time()-k)}s {n} tests | {' ;; '.join(sorted(new)[:4])[:500]}",flush=True)
