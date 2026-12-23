#!/usr/bin/env python3
"""One planted mistake at a time: first the new test alone, then every test that reads the changed file. Goes by vitest's exit."""
import json, os, re, subprocess, sys, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import list as plants
def plant(p):
    path = os.path.join(root, p['svc'], p['file']); src = open(path).read(); out = src
    for a, b in p['edits']:
        n = out.count(a); nth = p['nth']
        if nth is None:
            if n != 1: raise SystemExit(f"BAD {p['id']}: {n} places for {a[:70]!r}")
            out = out.replace(a, b)
        elif nth == 'all':
            if n < 1: raise SystemExit(f"BAD {p['id']}: 0 places")
            out = out.replace(a, b)
        else:
            parts = out.split(a)
            if len(parts) <= nth + 1: raise SystemExit(f"BAD {p['id']}: place {nth} of {n}")
            out = a.join(parts[:nth + 1]) + b + a.join(parts[nth + 1:])
    return path, src, out
def run(svc, *args):
    t = time.time(); r = subprocess.run(['node_modules/.bin/vitest', *args], cwd=os.path.join(root, svc), capture_output=True, text=True, timeout=900, env={**os.environ, 'CI': '1', 'NO_COLOR': '1'}); text = r.stdout + r.stderr
    failed = re.findall(r'^\s*(?:FAIL|×)\s+(.+)$', text, re.M); errs = re.findall(r'^\s*(?:\w*Error|Unhandled\w*): (.+)$', text, re.M); ran = re.search(r'Tests\s+(.+)', text)
    return r.returncode, (failed or ['?'])[0][:170], (errs or [''])[0][:170], (ran.group(1).strip() if ran else 'NO TESTS'), round(time.time() - t)
if __name__ == '__main__':
    todo = plants.L
    if sys.argv[1] == 'check':
        for p in todo: plant(p)
        print(len(todo), 'plants fit'); sys.exit()
    k, n = map(int, sys.argv[1].split('/'))
    for p in [p for i, p in enumerate(todo) if i % n == k or p['id'].startswith('control')]:
        path, src, out = plant(p); open(path, 'w').write(out); r2 = None
        try:
            r1 = run(p['svc'], 'run', p['test'], *(['-t', p['name']] if p['name'] else [])) if p['test'] else None
            if r1 is None or r1[0] == 0: r2 = run(p['svc'], 'related', p['file'], '--run')
        finally: open(path, 'w').write(src)
        verdict = 'NEW TEST' if r1 and r1[0] else 'OTHER TEST' if r2[0] else 'UNNOTICED'
        print(json.dumps({'v': verdict, 'id': p['id'], 'new': r1, 'related': r2}), flush=True)
