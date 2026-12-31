"""Small changes that the tests of protected money have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S = 'services/svc-protocol/'
APP = 'apps/customer/'
W = 'src/embedded-wallet/'
SEND = 'src/next/live/moves/sending/'
NODE, STORE, OWNER = S + W + 'node-send.ts', S + W + 'sends.ts', APP + 'src/features/protocol/embedded-wallet/owner-transaction.ts'
ROWS, MOVES, PAGE = APP + SEND + 'rows.ts', APP + SEND + 'send.ts', APP + 'src/next/live/protected/index.ts'
BLOCK = 'packages/contracts/src/in-a-block.ts'
SERVICE = (S, f'{W}node-send.test.ts {W}sends.pg.test.ts {W}while-paused.test.ts src/keeper/sends.test.ts src/keeper/sends.pg.test.ts')
MOVING = (APP, f'{SEND}person.test.ts {SEND}sending.test.ts {SEND}spending.test.ts')
KEYS = (APP, 'src/next/live/protected/key-stays.test.ts src/next/live/protected/tabs.test.ts')
OWNS = (APP, 'src/features/protocol/embedded-wallet/owner-transaction.test.ts')
GROUPS = (SERVICE, MOVING, KEYS, OWNS)
CLOSES = "if (err instanceof EmbeddedWalletRefusedError && err.code !== WALLET_SEND_CLOSED)"
P = [
    ('counts one that does not go', NODE, 'if (!isThere) goesOn(await sends.wouldTake(press, one, isOver));', '', SERVICE),
    ('leaves a refused press open', NODE, CLOSES, 'if (false)', SERVICE),
    ('the table asks about nothing', STORE, "if (against || one.urgent) return against ?? 'handed in';\n", "return against ?? 'handed in';\n", SERVICE),
    ('the table forgets the same thing', STORE, "if (against || one.urgent) return against ?? 'handed in';", "if (one.urgent) return 'handed in';", SERVICE),
    ('one of before lies in the wallet', ROWS, 'count === null && !doubt)', '(count === null || doubt))', MOVING),
    ('one of before was replaced', ROWS, "one.doubt ? 'not known' : one.tx", 'one.tx', MOVING),
    ('sent before lies in the wallet', MOVES, "count: null, ended: 'not known', doubt: true });", "count: null, ended: 'never', doubt: true });", MOVING),
    ('an exchange we left has it', MOVES, "        { ended: 'not known', doubt: true },\n", "        { ended: 'never' },\n", MOVING),
    ('for Spending it stays on its way', MOVES, "      const why = await slow(one, fate);\n      if (why !== null) {\n", "      const why = await slow(one, fate);\n      if (why === 'x') {\n", MOVING),
    ('a stop has no room', PAGE, '(costs * 5n) / 2n', '(costs * 5n) / 4n', KEYS),
    ('a stop has any room', PAGE, '(costs * 5n) / 2n', 'costs * 50n', KEYS),
    ('a press that gives way stays open', OWNER, "    await behind('in_doubt');\n    return left()", '    return left()', OWNS),
]
def tests(of):
    where, files = of
    out = subprocess.run(f'npx vitest run {files}', shell=True, cwd=where, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    text = out.stdout + out.stderr
    return out.returncode, text
def build():
    subprocess.run('pnpm --filter @intafaced/contracts build', shell=True, check=True, capture_output=True)
n, of = int(os.environ['MACHINE']), int(os.environ['MACHINES'])
bad = 0
for group in GROUPS[n::of]:
    code, text = tests(group)
    print('AS IT IS', group[1][:40], 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
    if code: bad += 1; print(text[-6000:])
for i, (name, path, a, b, group) in enumerate(P):
    if i % of != n: continue
    was = open(path).read()
    assert was.count(a) == 1, (name, was.count(a))
    open(path, 'w').write(was.replace(a, b))
    if path == BLOCK: build()
    code, text = tests(group)
    fell = [l.strip()[:200] for l in text.splitlines() if l.strip().startswith('FAIL')]
    print('noticed' if code and fell else 'NOT NOTICED', '|', name, '|', fell[:3], flush=True)
    bad += not (code and fell)
    open(path, 'w').write(was)
    if path == BLOCK: build()
sys.exit(1 if bad else 0)
