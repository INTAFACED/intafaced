"""Small changes that the tests of protected money have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S = 'services/svc-protocol/'
APP = 'apps/customer/'
NUM, NOTES, DOOR = S + 'src/numbers-over.ts', S + 'src/keeper/sends.ts', S + 'src/embedded-wallet/while-paused.ts'
BLOCK, PAGE = 'packages/contracts/src/in-a-block.ts', APP + 'src/next/live/protected/index.ts'
KEEPER = (S, 'src/keeper/sends.test.ts src/keeper/sends.pg.test.ts src/keeper/hand-in.test.ts src/keeper/while-frozen.test.ts src/keeper/which-wallet.test.ts')
SIGNS = (S, 'src/embedded-wallet/while-paused.test.ts')
TABS = (APP, 'src/next/live/protected/tabs.test.ts')
P = [
    ('one that was turned down counts at once', NUM, "at.is === 'done' || at.is === 'failed'", "at.is !== 'unseen'", KEEPER),
    ('the blocks above are not looked at', NUM, ' || !(await isUnder(ask, at.height, at.hash))', '', KEEPER),
    ('a number that something else used never counts', NUM, 'used = count;', '', KEEPER),
    ('turned down is over at once', BLOCK, '(await isUnder(ask, height, receipt.blockHash))', 'true', KEEPER),
    ('forgets one that came twice', NOTES, ' AND tries = 1', '', KEEPER),
    ('does not count the tries', NOTES, 'SET tries = tries + 1', 'SET tries = tries', KEEPER),
    ('a ticket is enough', DOOR, '!isOpen && ', 'false && ', SIGNS),
    ('the pause is not needed', DOOR, "(known !== null && signIn !== 'unanswered')", "signIn !== 'unanswered'", SIGNS),
    ('the sign-in is not needed', DOOR, "(known !== null && signIn !== 'unanswered')", 'known !== null', SIGNS),
    ('no answer tightens', DOOR, '.catch(() => false))) return', '.catch(() => true))) return', SIGNS),
    ('one that was refused stays on the device', PAGE, 'flyBack(flight, had);\n        return', 'if (had) flyBack(flight, had);\n        return', TABS),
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
for group in (KEEPER, SIGNS, TABS):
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
