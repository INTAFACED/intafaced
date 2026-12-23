import sys,subprocess,importlib.util,time
s=importlib.util.spec_from_file_location('p','checker/plants_j.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
def t():
    r=subprocess.run('cargo test -p svc-matching --locked --no-fail-fast --test it -- journal wire triggers_doors boot 2>&1',shell=True,capture_output=True,text=True,timeout=1500);o=r.stdout
    if 'error: could not compile' in o or 'error[E' in o: return None,o
    return {l.split()[1] for l in o.splitlines() if l.startswith('test ') and l.rstrip().endswith('FAILED')}|(set() if 'test result:' in o else {'NO TEST RAN'}),o
base,o=t(); print('BASE',base,[l for l in o.splitlines() if l.startswith('test result')],flush=True)
if base is None: print(o[-3000:]); sys.exit(1)
for i,f,a,b,w in m.P:
    if i not in sys.argv[1].split(','): continue
    x=open(f).read()
    if x.count(a)!=1: print(f'PLANT {i} | DOES NOT FIT | {w}',flush=True); continue
    k=time.time(); open(f,'w').write(x.replace(a,b)); g,o=t(); open(f,'w').write(x)
    if g is None: print(f'PLANT {i} | DOES NOT BUILD | {w} | '+' '.join(l for l in o.splitlines() if l.startswith('error'))[:300],flush=True); continue
    n=g-base; print(f"PLANT {i} | {'caught' if n else 'NOT CAUGHT'} | {w} | {round(time.time()-k)}s | {' ;; '.join(sorted(n)[:4])}",flush=True)
