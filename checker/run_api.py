import sys, subprocess, time, importlib.util

sp = importlib.util.spec_from_file_location('p', 'checker/plants_api.py'); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m)


def rust(flt):
    # its own checks passed on this very version, so a failure here comes from the mistake
    o = subprocess.run(f'cargo test -p svc-bank --locked --no-fail-fast -- {flt} 2>&1', shell=True, capture_output=True, text=True).stdout
    if 'error: could not compile' in o or 'error[E' in o: return None, o
    return sorted({l.split()[1] for l in o.splitlines() if l.startswith('test ') and l.rstrip().endswith('FAILED')}), o


for i, f, a, b, w in m.P:
    if i not in sys.argv[1].split(','): continue
    s = open(f).read()
    if s.count(a) != 1: print(f'PLANT {i} | DOES NOT FIT ({s.count(a)}) | {w}', flush=True); continue
    open(f, 'w').write(s.replace(a, b)); t = time.time()
    got, o = rust(m.F[i]); how = 'near tests'
    if got == []: got, o = rust(''); how = 'all tests'
    open(f, 'w').write(s)
    if got is None: print(f'PLANT {i} | DOES NOT BUILD | {w} | ' + ' '.join(l for l in o.splitlines() if l.startswith('error'))[:300], flush=True); continue
    print(f"PLANT {i} | {'caught' if got else 'NOT CAUGHT'} | {w} | {how} {round(time.time()-t)}s | {len(got)} failing: {' ;; '.join(got[:4])[:500]}", flush=True)
