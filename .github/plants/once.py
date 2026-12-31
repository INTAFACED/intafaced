"""Small changes that the tests of payments between people have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S = 'services/svc-personal-pay/'
W = S + 'src/watch.ts'
P = [
    ('says that nothing was sent', W, "if (tx === null && (await keep()).length === 1) return false;", "if ((await keep()).length === 1) return false;"),
    ('sends it again by itself', W, "return !pause.now && goesOn ? true", "return !pause.now ? true"),
    ('a freeze that never was', W, "if (!isOverdue(pause, due)) return true;", "if (!isOverdue(pause, due) && tx === null) return true;"),
    ('a claim waits for ever', W, "goesOn: l.seen !== null,", "goesOn: false,"),
]
def tests(files, **more):
    out = subprocess.run(f'npx vitest run {files}', shell=True, cwd=S, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1', **more})
    return out.returncode, out.stdout + out.stderr
n = int(os.environ['MACHINE'])
if n >= len(P):
    code, text = tests('--exclude test/beside.test.ts' if n > len(P) else '', **({'BESIDE_MONEY': '1'} if n > len(P) else {}))
    print('AS IT IS', 'beside svc-money' if n > len(P) else 'alone', 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
    if code: print(text[-12000:])
    sys.exit(1 if code else 0)
name, path, a, b = P[n]
was = open(path).read()
assert was.count(a) == 1, (name, was.count(a))
open(path, 'w').write(was.replace(a, b))
code, text = tests('test/freeze.test.ts')
fell = [l.strip()[:220] for l in text.splitlines() if l.strip().startswith('FAIL')]
print('noticed' if code and fell else 'NOT NOTICED', '|', name, '|', fell[:3], flush=True)
if not fell: print(text[-3000:])
sys.exit(0 if code and fell else 1)
