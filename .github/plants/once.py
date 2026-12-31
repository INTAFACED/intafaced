"""Small changes that the tests of the app wallet have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S, C = 'services/svc-protocol/', 'apps/customer/'
E = 'src/embedded-wallet/'
P = [
    ('the page leaves its press open', C, 'src/features/protocol/embedded-wallet/owner-transaction.ts', "if (is && !left()) void door.close(chainId, press).catch(() => null);", "", 'src/features/protocol/embedded-wallet/owner-transaction.test.ts'),
    ('an answer waits for its press to be closed', C, 'src/features/protocol/embedded-wallet/owner-transaction.ts', "if (is && !left()) void door.close(", "if (is && !left()) await door.close(", 'src/features/protocol/embedded-wallet/owner-stories.test.ts'),
]
def tests(where, files):
    out = subprocess.run(f'npx vitest run {files}', shell=True, cwd=where, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    return out.returncode, out.stdout + out.stderr
bad = 0
M = int(os.environ['MACHINE'])
if M >= len(P):
    os.environ.update(SEED=str(100_000 + M * 10_000), STORIES='1500')
    code, text = tests(C, 'src/features/protocol/embedded-wallet/owner-stories.test.ts')
    print('AS IT IS stories from', os.environ['SEED'], 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
    if code: print(text[-9000:])
    sys.exit(code)
where, path, a, b, files = P[int(os.environ['MACHINE'])][1:]
name = P[int(os.environ['MACHINE'])][0]
code, text = tests(where, files)
print('AS IT IS', files, 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
if code: bad = 1; print(text[-6000:])
was = open(where + path).read()
assert was.count(a) == 1, (name, was.count(a))
open(where + path, 'w').write(was.replace(a, b))
code, text = tests(where, files)
fell = [l.strip()[:220] for l in text.splitlines() if l.strip().startswith('FAIL')]
print('noticed' if code and fell else 'NOT NOTICED', '|', name, '|', fell[:3], flush=True)
sys.exit(1 if bad or not (code and fell) else 0)
