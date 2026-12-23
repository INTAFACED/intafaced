#!/usr/bin/env python3
"""One planted mistake at a time: first the new test alone, then every test that reads the changed file. Goes by vitest's exit."""
import json, os, re, subprocess, sys, time
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import list2 as plants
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
    failed = re.findall(r'^\s*(?:FAIL)\s+(.+)$', text, re.M); errs = re.findall(r'^\s*(?:\w*Error|Unhandled\w*): (.+)$', text, re.M); ran = re.search(r'Tests\s+(.+)', text)
    return r.returncode, sorted({re.sub(r'\s+\d+ms$', '', f) for f in failed}), (errs or [''])[0][:170], (ran.group(1).strip() if ran else 'NO TESTS'), round(time.time() - t)
if __name__ == '__main__':
    todo = plants.L
    if sys.argv[1] == 'check':
        for p in todo: plant(p)
        print(len(todo), 'plants fit'); sys.exit()
    k, n = map(int, sys.argv[1].split('/'))
    for p in [p for i, p in enumerate(todo) if i % n == k or p['id'].startswith('control')]:
        path, src, out = plant(p); open(path, 'w').write(out)
        try: r = run(p['svc'], 'related', p['file'], '--run')
        finally: open(path, 'w').write(src)
        real, noise = [], []
        if r[0]:
            files = sorted({m.group(0) for f in r[1] for m in [re.search(r'src/[\w./-]+\.test\.ts', f)] if m}); again = run(p['svc'], 'run', *files) if files else (0, [], '', '', 0)
            noise = again[1]; real = [f for f in r[1] if f not in noise]
        print(json.dumps({'v': 'NOTICED' if real else 'UNNOTICED', 'id': p['id'], 'by': [f[:200] for f in real[:4]], 'n': len(real), 'noise': len(noise), 'ran': r[3], 's': r[4], 'exit': r[0], 'err': r[2]}), flush=True)
