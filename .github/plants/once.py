"""Small changes that the tests of what may leave a wallet have to notice. One that nothing notices is an error."""
import subprocess, os, sys
S = 'services/svc-protocol/'
W = S + 'src/embedded-wallet/what-leaves.ts'
P = [
    ('a part of the savings goes to anybody', "if (isSame(known.shares, coin)) return who.toLowerCase() === wallet ? null : 'lets anybody fetch';", ""),
    ('a right to the savings goes to anybody', "isDollars(coin) || isSame(shares, coin);", "isDollars(coin);"),
    ('savings that are only named', "[...all, ...(shares ? [shares] : [])]", "[...all]"),
    ('a plan for any pool', "return isTheirs && text(", "return text("),
    ('money goes in for anybody', "into.args[1].toLowerCase() === mine.wallet ? undefined : 'lets anybody fetch'", "undefined"),
    ('their own savings are refused', "(isSame(dollars, coin) || isSame(shares, coin))", "isSame(dollars, coin)"),
    ('every number is in millionths', "nonce < IN_MILLIONTHS ? 1_000 : 1_000_000", "1_000_000"),
    ('every number is in thousandths', "nonce < IN_MILLIONTHS ? 1_000 : 1_000_000", "1_000"),
]
def tests(files):
    out = subprocess.run(f'npx vitest run {files}', shell=True, cwd=S, capture_output=True, text=True, env={**os.environ, 'NO_COLOR': '1'})
    return out.returncode, out.stdout + out.stderr
n, of, bad = int(os.environ['MACHINE']), int(os.environ['MACHINES']), 0
if n == 0:
    code, text = tests('src/embedded-wallet src/keeper')
    print('AS IT IS', 'green' if code == 0 else 'RED', [l.strip() for l in text.splitlines() if 'Tests ' in l], flush=True)
    if code: print(text[-9000:])
    sys.exit(1 if code else 0)
for i, (name, a, b) in enumerate(P):
    if i % (of - 1) != n - 1: continue
    was = open(W).read()
    assert was.count(a) == 1, (name, was.count(a))
    open(W, 'w').write(was.replace(a, b))
    code, text = tests('src/embedded-wallet/what-leaves.test.ts')
    fell = [l.strip()[:200] for l in text.splitlines() if l.strip().startswith('FAIL')]
    print('noticed' if code and fell else 'NOT NOTICED', '|', name, '|', fell[:2], flush=True)
    bad += not (code and fell)
    open(W, 'w').write(was)
sys.exit(1 if bad else 0)
