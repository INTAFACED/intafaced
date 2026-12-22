import sys, subprocess, json, os, time, importlib.util, glob

def load(f):
    spec = importlib.util.spec_from_file_location('plants', f); x = importlib.util.module_from_spec(spec); spec.loader.exec_module(x); return x.P


PLANTS = [p for f in ('checker/plants.py', 'checker/plants_bank.py', 'checker/plants_ledger.py') for p in load(f)]
ids = sys.argv[1].split(',')
# Tests that fail on this commit without any planted mistake: the owner's to repair. Their files run on their own, and only a new failure counts.
RED = [l.strip() for l in open('checker/baseline-fail.txt') if l.strip()] if os.path.exists('checker/baseline-fail.txt') else []


def sh(c, cwd='.', t=1500):
    try:
        r = subprocess.run(c, shell=True, cwd=cwd, capture_output=True, text=True, timeout=t); return r.returncode, r.stdout + r.stderr
    except subprocess.TimeoutExpired as e: return 124, 'TIMEOUT ' + str(e.stdout)[-2000:]


def rust(crate):
    rc, o = sh(f'cargo test -p {crate} --locked --no-fail-fast 2>&1')
    if 'error: could not compile' in o or 'error[E' in o: return None, o
    return {l.split()[1] for l in o.splitlines() if l.startswith('test ') and l.rstrip().endswith('FAILED')} | ({'NO TEST RAN'} if 'test result:' not in o else set()), o


def ts(pkg, args):
    rep = os.path.abspath('checker-report.json')
    if os.path.exists(rep): os.remove(rep)
    rc, o = sh(f'pnpm exec vitest {args} --reporter=json --outputFile={rep}', pkg)
    try: r = json.load(open(rep))
    except Exception: return {'NO REPORT ' + o[-400:]}, 0
    short = lambda n: n.split('/' + pkg.split('/')[1] + '/')[-1]
    bad = {short(x['name']) + ' > ' + k['fullName'] for x in r['testResults'] for k in x['assertionResults'] if k['status'] == 'failed'}
    bad |= {short(x['name']) + ' (file)' for x in r['testResults'] if x['status'] == 'failed' and not any(k['status'] == 'failed' for k in x['assertionResults'])}
    return bad, r['numTotalTests']


base = {}
for i, f, a, b, w in PLANTS:
    if i not in ids: continue
    s = open(f).read()
    if s.count(a) != 1: print(f'PLANT {i} | DOES NOT FIT ({s.count(a)}) | {w}', flush=True); continue
    t = time.time(); ran = ''
    if f.startswith('crates/'):
        crate = f.split('/')[1]
        if crate not in base: base[crate] = rust(crate)[0]; print('BASE', crate, None if base[crate] is None else sorted(base[crate]), flush=True)
        if base[crate] is None: print(f'PLANT {i} | NOT RUN: the tests do not build without a mistake either', flush=True); continue
        open(f, 'w').write(s.replace(a, b)); got, o = rust(crate); open(f, 'w').write(s)
        if got is None: print(f'PLANT {i} | DOES NOT BUILD | {w} | ' + ' '.join(l for l in o.splitlines() if l.startswith('error'))[:300], flush=True); continue
        new = got - (base[crate] or set())
    else:
        pkg = '/'.join(f.split('/')[:2]); rel = '/'.join(f.split('/')[2:])
        red = [r for r in RED if os.path.exists(pkg + '/' + r)]; ex = ' '.join(f"--exclude '{r}'" for r in red)
        if red and pkg not in base: base[pkg] = ts(pkg, 'run ' + ' '.join(red))[0]; print('BASE', pkg, sorted(base[pkg]), flush=True)
        open(f, 'w').write(s.replace(a, b)); new, n = ts(pkg, f'related --run {rel} --bail=1 {ex}'); ran = f'{n} tests'
        if not new and red: new = ts(pkg, 'run ' + ' '.join(red))[0] - base[pkg]
        open(f, 'w').write(s)
    print(f"PLANT {i} | {'caught' if new else 'NOT CAUGHT'} | {w} | {round(time.time()-t)}s {ran} | {' ;; '.join(sorted(new)[:4])[:600]}", flush=True)
