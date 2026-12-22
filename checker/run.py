import sys,subprocess,json,os,time,importlib.util
spec=importlib.util.spec_from_file_location('plants','checker/plants.py'); m=importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
ids=sys.argv[1].split(','); out=[]
base=[l.strip() for l in open('checker/baseline-fail.txt')] if os.path.exists('checker/baseline-fail.txt') else []
def sh(c,cwd='.',t=1500):
    try: r=subprocess.run(c,shell=True,cwd=cwd,capture_output=True,text=True,timeout=t); return r.returncode,r.stdout+r.stderr
    except subprocess.TimeoutExpired as e: return 124,'TIMEOUT '+str(e.stdout)[-2000:]
for i,f,a,b,w in m.P:
    if i not in ids: continue
    s=open(f).read(); assert s.count(a)==1,(i,s.count(a))
    open(f,'w').write(s.replace(a,b)); t=time.time(); names=[]
    if f.startswith('crates/'):
        crate=f.split('/')[1]
        rc,o=sh(f'cargo test -p {crate} --locked --no-fail-fast 2>&1')
        names=[l.split()[1] for l in o.splitlines() if l.startswith('test ') and l.rstrip().endswith('FAILED')]
        built='error: could not compile' not in o
    else:
        pkg='/'.join(f.split('/')[:2]); rel='/'.join(f.split('/')[2:])
        ex=' '.join("--exclude '"+x+"'" for x in base)
        rep=os.path.abspath('checker-report.json')
        if os.path.exists(rep): os.remove(rep)
        rc,o=sh(f"pnpm exec vitest related --run {rel} --bail=2 {ex} --reporter=json --outputFile={rep}",pkg); built=True
        try:
            r=json.load(open(rep)); names=[x['name'].split('/'+pkg.split('/')[1]+'/')[-1]+' > '+k['fullName'] for x in r['testResults'] for k in x['assertionResults'] if k['status']=='failed']+[x['name']+' (file)' for x in r['testResults'] if x['status']=='failed' and not any(k['status']=='failed' for k in x['assertionResults'])]
            ran=r['numTotalTests']
        except Exception as e: names=['NO REPORT '+o[-600:]]
    open(f,'w').write(s)
    v='DOES NOT BUILD' if not built else 'caught' if rc else 'NOT CAUGHT'
    line=f"PLANT {i} | {v} | {w} | {round(time.time()-t)}s | {' ;; '.join(names[:4])[:600]}"
    if not built: line+=' '+' '.join(l for l in o.splitlines() if l.startswith('error'))[:300]
    print(line,flush=True)
