"""Small changes that the tests of the app wallet have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S, C = 'services/svc-protocol/', 'apps/customer/'
E = 'src/embedded-wallet/'
P = [
    ("anything goes to protected money", S, E + "while-paused.ts", "!(isKeeper && (await deps.tightens(act).catch(() => false)))", "!isKeeper", E + "node-send.test.ts"),
    ("a stop waits for a freeze", S, "src/keeper/while-frozen.ts", "new Set(['alive', 'stop'])", "new Set(['alive'])", E + "node-send.test.ts"),
    ('what gives way stays open', S, E + 'node-send.ts', "(err.code !== WALLET_SEND_CLOSED || said === 'gave way')", "err.code !== WALLET_SEND_CLOSED", E + 'node-send.test.ts'),
    ('the second press stays open in the database', S, E + 'sends.ts', "if (again.count)\n", "if (again.count < 0)\n", E + 'sends.pg.test.ts'),
    ('the second press stays open in memory', S, E + 'sends.ts', "this.shut(this.of(of).filter((it) => it.id === id && it !== row));", "", E + 'sends.pg.test.ts'),
    ('the page leaves its press open', C, 'src/features/protocol/embedded-wallet/owner-transaction.ts', "if (is && !left()) await door.close(chainId, press).catch(() => null);", "", 'src/features/protocol/embedded-wallet/owner-transaction.test.ts'),
]
def tests(where, files):
    out = subprocess.run(f'npx vitest run {files}', shell=True, cwd=where, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    return out.returncode, out.stdout + out.stderr
bad = 0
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
