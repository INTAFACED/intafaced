#!/usr/bin/env python3
"""One planted mistake at a time, only the test meant to notice it. Goes by vitest's exit. A clean run must pass first."""
import json, os, re, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.dirname(here)
P = json.load(open(os.path.join(here, 'plants.json')))
def plant(p):
    path = os.path.join(root, p['svc'], p['file']); src = open(path).read(); out = src
    for a, b in p['edits']:
        n = out.count(a); nth = p.get('nth')
        if nth is None:
            if n != 1: raise SystemExit(f"BAD {p['id']}: {n} places for {a[:70]!r}")
            out = out.replace(a, b)
        else:
            parts = out.split(a)
            if len(parts) <= nth + 1: raise SystemExit(f"BAD {p['id']}: place {nth} of {n}")
            out = a.join(parts[:nth + 1]) + b + a.join(parts[nth + 1:])
    return path, src, out
def run(p):
    r = subprocess.run(['node_modules/.bin/vitest', 'run', p['test'], '-t', p['name']], cwd=os.path.join(root, p['svc']), capture_output=True, text=True, timeout=600, env={**os.environ, 'CI': '1', 'NO_COLOR': '1'}); t = r.stdout + r.stderr
    e = re.findall(r'^\s*(?:\w*Error|Unhandled\w*): (.+)$', t, re.M); ran = re.search(r'Tests\s+(.+)', t)
    return r.returncode, (e or [''])[0][:180], ran.group(1).strip() if ran else 'NO TESTS'
if sys.argv[1] == 'check':
    for p in P: plant(p)
    print(len(P), 'fit'); sys.exit()
k, n = map(int, sys.argv[1].split('/')); mine = [p for i, p in enumerate(P) if i % n == k]
for t in {(p['svc'], p['test'], p['name']) for p in mine}:
    r = run(dict(zip(('svc', 'test', 'name'), t))); print('X4', 'CLEAN-OK' if r[0] == 0 else 'CLEAN-FAILS', '|', t[1], '|', r[1], '|', r[2], flush=True)
for p in mine:
    path, src, out = plant(p); open(path, 'w').write(out)
    try: r = run(p)
    finally: open(path, 'w').write(src)
    print('X4', 'NOTICED' if r[0] else 'UNNOTICED', '|', p['id'], '|', r[1], '|', r[2], flush=True)
