"""Small changes that the tests of payments between people have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S = 'services/svc-personal-pay/'
V = S + 'src/promises.ts'
P = [
    ('says nothing of when a payment was signed', V, "({ ...termsOfPayment(p), signedAt: signedAt(p) })", "({ ...termsOfPayment(p) })"),
    ('says nothing of when a link was signed', V, "({ ...termsOfLink(l, vault), signedAt: signedAt(l) })", "({ ...termsOfLink(l, vault) })"),
]
def tests(files):
    out = subprocess.run(f'npx vitest run {files}', shell=True, cwd=S, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    return out.returncode, out.stdout + out.stderr
n = int(os.environ['MACHINE'])
if n == len(P):
    code, text = tests('')
    print('AS IT IS', 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
    if code: print(text[-9000:])
    sys.exit(1 if code else 0)
name, path, a, b = P[n]
was = open(path).read()
assert was.count(a) == 1, (name, was.count(a))
open(path, 'w').write(was.replace(a, b))
code, text = tests('test/beside.test.ts')
fell = [l.strip()[:220] for l in text.splitlines() if l.strip().startswith('FAIL')]
print('noticed' if code and fell else 'NOT NOTICED', '|', name, '|', fell[:3], flush=True)
if not fell: print(text[-3000:])
sys.exit(0 if code and fell else 1)
