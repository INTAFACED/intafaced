"""Small changes that the tests of payments between people have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S = 'services/svc-personal-pay/'
V, R = S + 'src/views.ts', S + 'src/repeats.ts'
P = [
    ('says that it goes by itself', V, "frozen && (why === 'money' || why === 'service')", "false && (why === 'money' || why === 'service')"),
    ('its own page asks nobody', V, "goes && (await pausedNow(app, me)) === FROZEN", "false && (await pausedNow(app, me)) === FROZEN"),
    ('a link is left out of the list', V, "linkOf(app, l, { me, frozen })", "linkOf(app, l, { me })"),
    ('a later time of a repeat is left out', V, "keptFrom(frozen, p, 'service')", "'service'"),
]
def tests():
    out = subprocess.run('npx vitest run test/beside.test.ts test/freeze.test.ts', shell=True, cwd=S, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    return out.returncode, out.stdout + out.stderr
n, bad = int(os.environ['MACHINE']), 0
if n == len(P):
    code, text = tests()
    print('AS IT IS', 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
    if code: print(text[-8000:])
    sys.exit(1 if code else 0)
name, path, a, b = P[n]
was = open(path).read()
assert was.count(a) == 1, (name, was.count(a))
open(path, 'w').write(was.replace(a, b))
code, text = tests()
fell = [l.strip()[:220] for l in text.splitlines() if l.strip().startswith('FAIL')]
print('noticed' if code and fell else 'NOT NOTICED', '|', name, '|', fell[:3], flush=True)
if not fell: print(text[-3000:])
sys.exit(0 if code and fell else 1)
