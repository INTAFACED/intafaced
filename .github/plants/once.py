"""Small changes that the tests of what may leave a wallet have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S, APP = 'services/svc-protocol/', 'apps/customer/'
W, SEND = S + 'src/embedded-wallet/what-leaves.ts', APP + 'src/next/live/moves/sending/send.ts'
RULE, MOVES = (S, 'src/embedded-wallet'), (APP, 'src/next/live/moves/sending src/next/ui/rooms/limits src/next/live/you')
P = [
    ('an unknown call goes', W, "endsOrders(wallet, data) ? null : 'lets fetch'", "endsOrders(wallet, data) ? null : null", RULE),
    ('an unknown word of an exchange goes', W, "WITHIN_EXCHANGE.test(primaryType) ? null : 'lets anybody fetch'", "WITHIN_EXCHANGE.test(primaryType) ? null : null", RULE),
    ('any other word goes', W, "direction === 'withdraw') ? null : 'lets fetch'", "direction === 'withdraw') ? null : null", RULE),
    ('the key goes', W, "if (act.is === 'key') return 'lets fetch';", "if (act.is === 'key') return null;", RULE),
    ('Spending counts as a payment', W, "pays.uncounted || intoSpending(userId, pays) ||", "pays.uncounted ||", RULE),
    ('money that comes home waits', W, 'if (another !== undefined && (another !== null || own === 0n)) return another;', 'if (another) return another;', RULE),
    ('coins beside money that comes home go', W, '(another !== null || own === 0n)', 'true', RULE),
    ('a swap back goes', W, "return !isOthers ? 'lets fetch'", "return !isOthers ? null", RULE),
    ('ending an order waits', W, "data === '0x' || endsOrders(wallet, data)", "data === '0x'", RULE),
    ('an order account may act as another', W, "one.value === 0n && !one.isDelegateCall && ", "one.value === 0n && ", RULE),
    ('coins go home to anybody', W, "coin?.functionName === 'transfer' && coin.args[0].toLowerCase() === wallet", "coin?.functionName === 'transfer'", RULE),
    ('any contract is the keeper', W, "keeper !== undefined && there === keeper.toLowerCase()", "keeper !== undefined", RULE),
    ('our own short name is unknown', W, '/^INTAFACED( |$)/', '/^INTAFACED /', RULE),
    ('whoever starts like us is us', W, '/^INTAFACED( |$)/', '/^INTAFACED/', RULE),
    ('the page says nothing about Spending', SEND, "if (stopped !== null) return no('next.limit', stopped);", "void stopped;", MOVES),
    ('out of trading it says nothing', SEND, "to === null && !till ? null", "to === null ? null", MOVES),
]
def tests(of):
    where, files = of
    out = subprocess.run(f'npx vitest run {files}', shell=True, cwd=where, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    return out.returncode, out.stdout + out.stderr
n, of, bad = int(os.environ['MACHINE']), int(os.environ['MACHINES']), 0
for g, group in enumerate((RULE, MOVES)):
    if g != n: continue
    code, text = tests(group)
    print('AS IT IS', group[1][:40], 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
    if code: bad += 1; print(text[-9000:])
for i, (name, path, a, b, group) in enumerate(P):
    if i % of != n: continue
    was = open(path).read()
    assert was.count(a) == 1, (name, was.count(a))
    open(path, 'w').write(was.replace(a, b))
    code, text = tests(group)
    fell = [l.strip()[:200] for l in text.splitlines() if l.strip().startswith('FAIL')]
    print('noticed' if code and fell else 'NOT NOTICED', '|', name, '|', fell[:2], flush=True)
    bad += not (code and fell)
    open(path, 'w').write(was)
sys.exit(1 if bad else 0)
